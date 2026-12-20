import { gzipSync } from "fflate";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  BACKUP_MAX_COMPRESSED_BYTES,
  BACKUP_MAX_DECOMPRESSED_BYTES,
  compressBackupBytes,
  compressBackupText,
  decompressBackupBytes,
  decompressBackupText,
} from "./backupCompression";
import { CloudBackupError } from "./cloudBackupErrors";

describe("backupCompression", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("圧縮・展開サイズ上限定数が20MiB/50MiBであること (AC-BK-03)", () => {
    expect(BACKUP_MAX_COMPRESSED_BYTES).toBe(20_971_520);
    expect(BACKUP_MAX_DECOMPRESSED_BYTES).toBe(52_428_800);
  });

  it("Web Streams API(CompressionStream/DecompressionStream)でバイト列およびUTF-8テキストを往復できること (AC-BK-03)", async () => {
    const sampleText = JSON.stringify({
      title: "テスト漫画",
      emoji: "📚",
      repeat: "あいうえお".repeat(200),
    });
    const compressed = await compressBackupText(sampleText);
    expect(compressed[0]).toBe(0x1f);
    expect(compressed[1]).toBe(0x8b);
    expect(compressed[2]).toBe(0x08);

    const restored = await decompressBackupText(compressed);
    expect(restored).toBe(sampleText);

    const rawBytes = new Uint8Array([0, 1, 2, 3, 250, 254, 255]);
    const compressedBytes = await compressBackupBytes(rawBytes);
    const restoredBytes = await decompressBackupBytes(compressedBytes);
    expect(restoredBytes).toEqual(rawBytes);
  });

  it("fflateフォールバック(gzipSync/ストリーミングGunzip)でチャンク境界を跨ぐ往復ができること (AC-BK-03)", async () => {
    vi.stubGlobal("CompressionStream", undefined);
    vi.stubGlobal("DecompressionStream", undefined);

    const sampleText = "ExLibrisバックアップ検証文字列".repeat(300);
    const compressed = await compressBackupText(sampleText);
    const restored = await decompressBackupText(compressed, {
      fallbackChunkSize: 16,
    });
    expect(restored).toBe(sampleText);

    // Web Streams 側で圧縮したデータを fflate 側で展開しても一致すること
    vi.unstubAllGlobals();
    const streamCompressed = await compressBackupText(sampleText);
    vi.stubGlobal("DecompressionStream", undefined);
    expect(
      await decompressBackupText(streamCompressed, { fallbackChunkSize: 32 }),
    ).toBe(sampleText);
  });

  it("展開開始前に圧縮サイズ上限超過を検出してPAYLOAD_INVALIDで即時拒否すること (AC-BK-03)", async () => {
    const oversized = new Uint8Array(64);
    await expect(
      decompressBackupBytes(oversized, { maxCompressedBytes: 32 }),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof CloudBackupError && err.code === "PAYLOAD_INVALID",
    );

    vi.stubGlobal("DecompressionStream", undefined);
    await expect(
      decompressBackupBytes(oversized, { maxCompressedBytes: 32 }),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof CloudBackupError && err.code === "PAYLOAD_INVALID",
    );
  });

  it("圧縮後サイズが上限を超過した場合にWeb Streams・fflate双方でPAYLOAD_INVALIDを送出すること (AC-BK-03)", async () => {
    const payload = new Uint8Array(1024);
    for (let i = 0; i < payload.length; i += 1) {
      payload[i] = (i * 73 + 19) & 0xff;
    }
    await expect(
      compressBackupBytes(payload, { maxCompressedBytes: 10 }),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof CloudBackupError && err.code === "PAYLOAD_INVALID",
    );

    vi.stubGlobal("CompressionStream", undefined);
    await expect(
      compressBackupBytes(payload, { maxCompressedBytes: 10 }),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof CloudBackupError && err.code === "PAYLOAD_INVALID",
    );
  });

  it("zip bomb相当の高圧縮データを逐次累積上限で即時中断してPAYLOAD_INVALIDを送出すること(Web Streams/fflate双方) (AC-BK-03)", async () => {
    // 256 KiB のゼロバイトは非常に小さく圧縮されるため 64 KiB 上限で逐次中断を検証可能
    const bombSource = new Uint8Array(256 * 1024);
    const bombGzip = gzipSync(bombSource);
    expect(bombGzip.byteLength).toBeLessThan(2_048);

    await expect(
      decompressBackupBytes(bombGzip, { maxDecompressedBytes: 64 * 1024 }),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof CloudBackupError && err.code === "PAYLOAD_INVALID",
    );

    vi.stubGlobal("DecompressionStream", undefined);
    await expect(
      decompressBackupBytes(bombGzip, {
        maxDecompressedBytes: 64 * 1024,
        fallbackChunkSize: 4096,
      }),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof CloudBackupError && err.code === "PAYLOAD_INVALID",
    );

    // 単一チャンク内の連結 gzip メンバーも ondata の即時 throw で打ち切られること
    const member = gzipSync(new Uint8Array(64));
    const concatenated = new Uint8Array(member.byteLength * 2);
    concatenated.set(member, 0);
    concatenated.set(member, member.byteLength);
    await expect(
      decompressBackupBytes(concatenated, {
        maxDecompressedBytes: 100,
        fallbackChunkSize: concatenated.byteLength,
      }),
    ).rejects.toMatchObject({ code: "PAYLOAD_INVALID" });

    // 不正な fallbackChunkSize (0 / 負数 / 小数) は既定チャンクサイズへフォールバックすること
    expect(
      await decompressBackupBytes(member, { fallbackChunkSize: 0 }),
    ).toHaveLength(64);
    expect(
      await decompressBackupBytes(member, { fallbackChunkSize: -1 }),
    ).toHaveLength(64);
    expect(
      await decompressBackupBytes(member, { fallbackChunkSize: 1.5 }),
    ).toHaveLength(64);
  });

  it("破損・空・非gzipデータおよび不正UTF-8バイト列をPAYLOAD_INVALIDで拒否すること (AC-BK-03)", async () => {
    const garbage = new Uint8Array([0x01, 0x02, 0x03, 0x04]);
    const badDeflate = new Uint8Array([
      0x1f, 0x8b, 0x08, 0, 0, 0, 0, 0, 0, 0, 0xff, 0xff, 0xff, 0xff, 0, 0, 0, 0,
      0, 0,
    ]);
    const invalidUtf8 = gzipSync(new Uint8Array([0xff, 0xfe, 0xfd]));

    // Web Streams 経路
    await expect(decompressBackupBytes(garbage)).rejects.toMatchObject({
      code: "PAYLOAD_INVALID",
    });
    await expect(decompressBackupBytes(badDeflate)).rejects.toMatchObject({
      code: "PAYLOAD_INVALID",
    });
    await expect(decompressBackupText(invalidUtf8)).rejects.toMatchObject({
      code: "PAYLOAD_INVALID",
    });

    // fflate フォールバック経路
    vi.stubGlobal("DecompressionStream", undefined);
    await expect(
      decompressBackupBytes(new Uint8Array(0)),
    ).rejects.toMatchObject({
      code: "PAYLOAD_INVALID",
    });
    await expect(decompressBackupBytes(garbage)).rejects.toMatchObject({
      code: "PAYLOAD_INVALID",
    });
    await expect(decompressBackupBytes(badDeflate)).rejects.toMatchObject({
      code: "PAYLOAD_INVALID",
    });
    await expect(decompressBackupText(invalidUtf8)).rejects.toMatchObject({
      code: "PAYLOAD_INVALID",
    });
  });

  it("CompressionStreamのwrite側でエラーが発生した場合にPAYLOAD_INVALIDへ変換すること", async () => {
    const brokenStream = {
      readable: new ReadableStream<Uint8Array>({
        start(controller) {
          controller.error(new Error("broken compression stream"));
        },
      }),
      writable: new WritableStream<Uint8Array>({
        write() {
          throw new Error("write failed");
        },
      }),
    };
    vi.stubGlobal(
      "CompressionStream",
      class MockCompressionStream {
        readonly readable = brokenStream.readable;
        readonly writable = brokenStream.writable;
      },
    );

    await expect(
      compressBackupBytes(new Uint8Array([1, 2, 3])),
    ).rejects.toMatchObject({ code: "PAYLOAD_INVALID" });
  });
});
