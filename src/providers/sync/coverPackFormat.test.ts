import { describe, expect, it } from "vitest";
import { createDiagnosticLogger } from "../../diagnostics/diagnosticLogger";
import { compressBackupText } from "./backupCompression";
import { CloudBackupError } from "./cloudBackupErrors";
import {
  COVER_MANIFEST_FORMAT_ID,
  COVER_MANIFEST_SCHEMA_VERSION,
  COVER_PACK_COMPACT_LIVE_RATIO,
  COVER_PACK_COMPACT_MAX_PER_RUN,
  COVER_PACK_FORMAT_ID,
  COVER_PACK_FORMAT_VERSION,
  COVER_PACK_HARD_MAX_BYTES,
  COVER_PACK_MAGIC,
  COVER_PACK_MAX_ENTRIES_PER_PACK,
  COVER_PACK_MAX_HEADER_BYTES,
  COVER_PACK_MAX_SINGLE_ENTRY_BYTES,
  COVER_PACK_TARGET_MAX_BYTES,
  COVER_PACK_TINY_COALESCE_MIN_COUNT,
  COVER_PACK_TINY_MAX_BYTES,
  buildCoverFileFingerprint,
  buildCoverKey,
  buildCoverManifestFileName,
  buildCoverPack,
  buildCoverPackFileName,
  buildCoverPackId,
  computeCoverManifestContentHash,
  computeSha256Hex,
  decompressAndParseCoverManifest,
  encodeCoverManifest,
  extractVerifiedCoverPackEntries,
  normalizeCoverManifest,
  packCoverEntriesIntoPacks,
  parseCoverManifest,
  parseCoverPack,
  planCoverBackupGc,
  selectNextCoverPackBatch,
  validateCoverManifestPacksAndEntries,
} from "./coverPackFormat";
import type {
  CloudCoverPackFileMetadata,
  CoverManifestEntryRecord,
  CoverManifestPackRecord,
  CoverManifestPayloadV1,
} from "./coverPackTypes";

const HASH_1 = "1".repeat(64);
const HASH_2 = "2".repeat(64);
const HASH_3 = "3".repeat(64);

function makeWebpBytes(seed: number, length = 32): Uint8Array {
  const bytes = new Uint8Array(length);
  // RIFF....WEBP 風ヘッダ + 非 UTF-8 バイナリバイト
  bytes[0] = 0x52;
  bytes[1] = 0x49;
  bytes[2] = 0x46;
  bytes[3] = 0x46;
  for (let i = 4; i < length; i += 1) {
    bytes[i] = (seed * 31 + i * 17 + 0x80) & 0xff;
  }
  return bytes;
}

function encodeRawElcpPacket(
  headerObj: unknown,
  payload: Uint8Array,
  options: {
    readonly magic?: string;
    readonly version?: number;
    readonly flags?: number;
    readonly headerBytesOverride?: Uint8Array;
    readonly declaredHeaderLength?: number;
  } = {},
): Uint8Array {
  const headerBytes =
    options.headerBytesOverride ??
    new TextEncoder().encode(JSON.stringify(headerObj));
  const out = new Uint8Array(12 + headerBytes.byteLength + payload.byteLength);
  const magic = options.magic ?? COVER_PACK_MAGIC;
  for (let i = 0; i < 4; i += 1) {
    out[i] = magic.charCodeAt(i);
  }
  const view = new DataView(out.buffer, out.byteOffset, out.byteLength);
  view.setUint16(4, options.version ?? COVER_PACK_FORMAT_VERSION, false);
  view.setUint16(6, options.flags ?? 0, false);
  view.setUint32(
    8,
    options.declaredHeaderLength ?? headerBytes.byteLength,
    false,
  );
  out.set(headerBytes, 12);
  out.set(payload, 12 + headerBytes.byteLength);
  return out;
}

function makePackRecord(
  overrides: Partial<CoverManifestPackRecord> = {},
): CoverManifestPackRecord {
  return {
    packId: "pack-1",
    fileId: "file-pack-1",
    tier: "rep",
    byteSize: 1_000_000,
    totalEntryCount: 10,
    sha256: HASH_1,
    createdAt: 1_000,
    ...overrides,
  };
}

function makeEntryRecord(
  overrides: Partial<CoverManifestEntryRecord> = {},
): CoverManifestEntryRecord {
  return {
    coverKey: "fileA|md5:abc|auto|0",
    packId: "pack-1",
    byteSize: 20_000,
    sha256: HASH_2,
    ...overrides,
  };
}

function makeManifest(
  overrides: Partial<CoverManifestPayloadV1> = {},
): CoverManifestPayloadV1 {
  return {
    format: COVER_MANIFEST_FORMAT_ID,
    schemaVersion: COVER_MANIFEST_SCHEMA_VERSION,
    bucket: "b0",
    updatedAt: 5_000,
    packs: [makePackRecord()],
    entries: [makeEntryRecord()],
    ...overrides,
  };
}

describe("coverPackFormat", () => {
  describe("coverKey・ファイル名・SHA-256 ユーティリティ", () => {
    it("UUID非依存のbuildCoverFileFingerprintおよびbuildCoverKeyを仕様通りに生成すること (AC-BK-17)", () => {
      expect(buildCoverFileFingerprint("  deadbeef01  ", 1024)).toBe(
        "md5:deadbeef01",
      );
      expect(buildCoverFileFingerprint(null, 2048)).toBe("size:2048");
      expect(buildCoverFileFingerprint("   ", 4096)).toBe("size:4096");

      expect(
        buildCoverKey({
          driveFileId: "drive|id/with spaces&日本語",
          md5Checksum: "abc123",
          fileSize: 9999,
          coverCropMode: "left-half",
          coverPageIndex: 2,
        }),
      ).toBe(
        `${encodeURIComponent("drive|id/with spaces&日本語")}|md5:abc123|left-half|2`,
      );

      // 異なる coverCropMode / coverPageIndex / md5 変化で別キーになること
      const base = buildCoverKey({
        driveFileId: "file-1",
        md5Checksum: null,
        fileSize: 500,
        coverCropMode: "auto",
        coverPageIndex: 0,
      });
      const cropped = buildCoverKey({
        driveFileId: "file-1",
        md5Checksum: null,
        fileSize: 500,
        coverCropMode: "right-half",
        coverPageIndex: 0,
      });
      const paged = buildCoverKey({
        driveFileId: "file-1",
        md5Checksum: null,
        fileSize: 500,
        coverCropMode: "auto",
        coverPageIndex: 1,
      });
      expect(base).toBe("file-1|size:500|auto|0");
      expect(cropped).not.toBe(base);
      expect(paged).not.toBe(base);
    });

    it("ファイル名・パックID生成が不透明バケット規約に従いsecret文字列を含まないこと (AC-BK-10, AC-BK-17)", () => {
      const packIdFromSeed = buildCoverPackId("A1b2-C3d4-E5f6-7890-extra");
      expect(packIdFromSeed).toBe("a1b2c3d4e5f67890");
      expect(buildCoverPackId("---")).toBe("00000000");
      expect(buildCoverPackId()).toMatch(/^[0-9a-f]{16}$/);

      const packName0 = buildCoverPackFileName("b0", "rep", "p001");
      const packName1 = buildCoverPackFileName("b1", "other", "p002");
      expect(packName0).toBe("ex-libris-cover-pack-b0-rep-p001.bin");
      expect(packName1).toBe("ex-libris-cover-pack-b1-other-p002.bin");
      expect(packName1.toLowerCase()).not.toContain("secret");

      const manifestName = buildCoverManifestFileName(
        "b1",
        1766200000000,
        "AbCd-1234-5678",
      );
      expect(manifestName).toBe(
        "ex-libris-cover-manifest-b1-1766200000000-abcd1234.json.gz",
      );
      expect(manifestName.toLowerCase()).not.toContain("secret");

      expect(buildCoverManifestFileName("b0", 123, "!!!")).toBe(
        "ex-libris-cover-manifest-b0-123-00000000.json.gz",
      );
      expect(buildCoverManifestFileName("b0", 456)).toMatch(
        /^ex-libris-cover-manifest-b0-456-[a-z0-9]{8}\.json\.gz$/,
      );
    });

    it("computeSha256Hexが非ゼロbyteOffsetのsubarrayに対しても対象スライスのみを正確にハッシュすること (AC-BK-17)", async () => {
      const full = new Uint8Array([0xaa, 0xbb, 1, 2, 3, 4, 0xcc, 0xdd]);
      const slice = full.subarray(2, 6);
      const direct = new Uint8Array([1, 2, 3, 4]);
      const [sliceHash, directHash] = await Promise.all([
        computeSha256Hex(slice),
        computeSha256Hex(direct),
      ]);
      expect(sliceHash).toMatch(/^[0-9a-f]{64}$/);
      expect(sliceHash).toBe(directHash);
    });
  });

  describe("ELCP v1 バイナリパック梱包・軽量バッチ選択・展開検証", () => {
    it("無圧縮・Base64非経由でELCP v1バイナリパックを往復しコピーレスsubarray抽出とSHA-256検証を行うこと (AC-BK-17)", async () => {
      const webp1 = makeWebpBytes(1, 64);
      const webp2 = makeWebpBytes(2, 128);
      const built = await buildCoverPack({
        packId: "pack0001",
        tier: "rep",
        createdAt: 10_000,
        entries: [
          { coverKey: "f1|md5:a|auto|0", bytes: webp1 },
          { coverKey: "f2|size:200|full|1", bytes: webp2 },
        ],
      });

      expect(built.packId).toBe("pack0001");
      expect(built.tier).toBe("rep");
      expect(built.byteSize).toBe(built.bytes.byteLength);
      expect(built.sha256).toBe(await computeSha256Hex(built.bytes));
      expect(built.skippedCount).toBe(0);
      expect(built.entries).toHaveLength(2);

      // 先頭 12 バイトの Big-Endian バイナリヘッダを直接確認
      expect(new TextDecoder().decode(built.bytes.subarray(0, 4))).toBe("ELCP");
      const view = new DataView(
        built.bytes.buffer,
        built.bytes.byteOffset,
        built.bytes.byteLength,
      );
      expect(view.getUint16(4, false)).toBe(1);
      expect(view.getUint16(6, false)).toBe(0);
      const headerLen = view.getUint32(8, false);
      expect(12 + headerLen + webp1.byteLength + webp2.byteLength).toBe(
        built.byteSize,
      );

      // 展開して生バイト一致およびコピーレス（同一 ArrayBuffer 参照）を確認
      const extracted = await extractVerifiedCoverPackEntries(built.bytes);
      expect(extracted.skippedCorruptCount).toBe(0);
      expect(extracted.header.format).toBe(COVER_PACK_FORMAT_ID);
      expect(extracted.header.packId).toBe("pack0001");
      expect(extracted.entries).toHaveLength(2);
      expect(extracted.entries[0]?.coverKey).toBe("f1|md5:a|auto|0");
      expect(extracted.entries[0]?.bytes).toEqual(webp1);
      expect(extracted.entries[0]?.bytes.buffer).toBe(built.bytes.buffer);
      expect(extracted.entries[1]?.coverKey).toBe("f2|size:200|full|1");
      expect(extracted.entries[1]?.bytes).toEqual(webp2);
      expect(extracted.entries[1]?.bytes.buffer).toBe(built.bytes.buffer);
    });

    it("梱包時に0バイト・2MiB超過の単一表紙を非機密warnログ付きで安全スキップし、全件不正やハード上限超過・重複キーをPAYLOAD_INVALIDで拒否すること (AC-BK-10, AC-BK-17)", async () => {
      const logger = createDiagnosticLogger(20);
      const validBytes = makeWebpBytes(3, 40);
      const oversizedBytes = new Uint8Array(
        COVER_PACK_MAX_SINGLE_ENTRY_BYTES + 1,
      );

      const built = await buildCoverPack(
        {
          packId: "pack-skip",
          tier: "other",
          createdAt: 20_000,
          entries: [
            {
              coverKey: "secret-drive-id-empty|size:0|auto|0",
              bytes: new Uint8Array(0),
            },
            { coverKey: "valid-id|md5:v1|auto|0", bytes: validBytes },
            {
              coverKey: "secret-drive-id-big|size:999|auto|0",
              bytes: oversizedBytes,
            },
          ],
        },
        { logger },
      );

      expect(built.skippedCount).toBe(2);
      expect(built.entries).toHaveLength(1);
      expect(built.entries[0]?.coverKey).toBe("valid-id|md5:v1|auto|0");

      const warns = logger.getEntries().filter((e) => e.level === "warn");
      expect(warns).toHaveLength(2);
      expect(warns.every((w) => w.scope === "backup")).toBe(true);
      const serializedLogs = JSON.stringify(warns);
      expect(serializedLogs).not.toContain("secret-drive-id");

      // 全エントリ無効時は PAYLOAD_INVALID
      await expect(
        buildCoverPack({
          packId: "empty-pack",
          tier: "rep",
          createdAt: 1,
          entries: [{ coverKey: "k1", bytes: new Uint8Array(0) }],
        }),
      ).rejects.toSatisfy(
        (err: unknown) =>
          err instanceof CloudBackupError && err.code === "PAYLOAD_INVALID",
      );

      // 重複 coverKey は PAYLOAD_INVALID
      await expect(
        buildCoverPack({
          packId: "dup-pack",
          tier: "rep",
          createdAt: 1,
          entries: [
            { coverKey: "same-key", bytes: validBytes },
            { coverKey: "same-key", bytes: validBytes },
          ],
        }),
      ).rejects.toSatisfy(
        (err: unknown) =>
          err instanceof CloudBackupError && err.code === "PAYLOAD_INVALID",
      );

      // ハード上限（maxPackBytes）超過は PAYLOAD_INVALID
      await expect(
        buildCoverPack({
          packId: "over-max",
          tier: "rep",
          createdAt: 1,
          maxPackBytes: 256,
          entries: [{ coverKey: "k1", bytes: makeWebpBytes(5, 300) }],
        }),
      ).rejects.toSatisfy(
        (err: unknown) =>
          err instanceof CloudBackupError && err.code === "PAYLOAD_INVALID",
      );

      // 不正な packId / createdAt / 空 coverKey は PAYLOAD_INVALID
      await expect(
        buildCoverPack({
          packId: "   ",
          tier: "rep",
          createdAt: 1,
          entries: [{ coverKey: "k1", bytes: validBytes }],
        }),
      ).rejects.toMatchObject({ code: "PAYLOAD_INVALID" });

      await expect(
        buildCoverPack({
          packId: "ok",
          tier: "rep",
          createdAt: -1,
          entries: [{ coverKey: "k1", bytes: validBytes }],
        }),
      ).rejects.toMatchObject({ code: "PAYLOAD_INVALID" });

      await expect(
        buildCoverPack({
          packId: "ok",
          tier: "rep",
          createdAt: 1,
          entries: [{ coverKey: "   ", bytes: validBytes }],
        }),
      ).rejects.toMatchObject({ code: "PAYLOAD_INVALID" });
    });

    it("packCoverEntriesIntoPacksとselectNextCoverPackBatchが目標サイズ上限直前で正確にパック分割すること (AC-BK-17)", async () => {
      const logger = createDiagnosticLogger(20);
      // targetMaxBytes を小さく指定して境界分割を決定論的に検証
      const entryA = {
        coverKey: "f1|size:1|auto|0",
        bytes: makeWebpBytes(1, 200),
      };
      const entryB = {
        coverKey: "f2|size:2|auto|0",
        bytes: makeWebpBytes(2, 200),
      };
      const entryC = {
        coverKey: "f3|size:3|auto|0",
        bytes: makeWebpBytes(3, 200),
      };
      const entryBad = {
        coverKey: "bad|size:0|auto|0",
        bytes: new Uint8Array(0),
      };

      const result = await packCoverEntriesIntoPacks(
        {
          tier: "rep",
          createdAt: 5000,
          targetMaxBytes: 700,
          entries: [entryBad, entryA, entryB, entryC],
          packIdGenerator: (idx) => `p-${idx + 1}`,
        },
        { logger },
      );

      expect(result.skippedCount).toBe(1);
      expect(result.packs.length).toBeGreaterThanOrEqual(2);
      for (const pack of result.packs) {
        expect(pack.byteSize).toBeLessThanOrEqual(700);
      }
      const allKeys = result.packs.flatMap((p) =>
        p.entries.map((e) => e.coverKey),
      );
      expect(allKeys).toEqual([
        "f1|size:1|auto|0",
        "f2|size:2|auto|0",
        "f3|size:3|auto|0",
      ]);

      // 全件無効時は空配列を返す
      const emptyResult = await packCoverEntriesIntoPacks({
        tier: "other",
        createdAt: 5000,
        entries: [{ coverKey: "zero", bytes: new Uint8Array(0) }],
      });
      expect(emptyResult.packs).toEqual([]);
      expect(emptyResult.skippedCount).toBe(1);

      // maxEntriesPerPack = 1 での分割も検証
      const byCount = await packCoverEntriesIntoPacks({
        tier: "other",
        createdAt: 5000,
        maxEntriesPerPack: 1,
        entries: [entryA, entryB],
      });
      expect(byCount.packs).toHaveLength(2);

      // selectNextCoverPackBatch が Blob 展開前の軽量メタのみで 4 MiB / maxEntries 上限に従って選択すること
      const candidates = [
        { id: "v0", coverKey: "k0", byteSize: 0 },
        {
          id: "v1",
          coverKey: "k1",
          byteSize: COVER_PACK_MAX_SINGLE_ENTRY_BYTES + 1,
        },
        { id: "v2", coverKey: "k2", byteSize: 200 },
        { id: "v3", coverKey: "k3", byteSize: 200 },
        { id: "v4", coverKey: "k4", byteSize: 200 },
      ];
      const batch = selectNextCoverPackBatch(candidates, {
        tier: "rep",
        targetMaxBytes: 700,
      });
      expect(batch.skippedInvalidCount).toBe(2);
      expect(batch.selected.length).toBeGreaterThanOrEqual(1);
      expect(batch.selected.length + batch.remaining.length).toBe(3);
      expect(batch.estimatedPackBytes).toBeLessThanOrEqual(700);
      expect(batch.estimatedPackBytes).toBeGreaterThan(200);

      // デフォルト引数での 4 MiB 分割（2 MiB x 2 + ヘッダで 4 MiB 超 → 1 件目と 2 件目が分割される）
      const largeBatch = selectNextCoverPackBatch([
        {
          id: "l1",
          coverKey: "k-large-1",
          byteSize: COVER_PACK_MAX_SINGLE_ENTRY_BYTES,
        },
        {
          id: "l2",
          coverKey: "k-large-2",
          byteSize: COVER_PACK_MAX_SINGLE_ENTRY_BYTES,
        },
      ]);
      expect(largeBatch.selected.map((c) => c.id)).toEqual(["l1"]);
      expect(largeBatch.remaining.map((c) => c.id)).toEqual(["l2"]);
      expect(largeBatch.estimatedPackBytes).toBeLessThanOrEqual(
        COVER_PACK_TARGET_MAX_BYTES,
      );
    });

    it("展開時に個別エントリのSHA-256不一致および0バイト破損のみを非機密warn付きで安全スキップし他正常巻を継続復元すること (AC-BK-10, AC-BK-17)", async () => {
      const logger = createDiagnosticLogger(20);
      const good1 = makeWebpBytes(10, 48);
      const good2 = makeWebpBytes(20, 64);
      const badPayload = makeWebpBytes(30, 32);
      const [h1, h2] = await Promise.all([
        computeSha256Hex(good1),
        computeSha256Hex(good2),
      ]);

      const combinedPayload = new Uint8Array(
        good1.byteLength + badPayload.byteLength + good2.byteLength,
      );
      combinedPayload.set(good1, 0);
      combinedPayload.set(badPayload, good1.byteLength);
      combinedPayload.set(good2, good1.byteLength + badPayload.byteLength);

      const packet = encodeRawElcpPacket(
        {
          format: COVER_PACK_FORMAT_ID,
          schemaVersion: 1,
          packId: "mixed-corrupt",
          tier: "rep",
          createdAt: 1000,
          entries: [
            {
              coverKey: "good-1|md5:1|auto|0",
              byteOffset: 0,
              byteLength: good1.byteLength,
              sha256: h1,
            },
            {
              coverKey: "corrupt-hash-secret-file|md5:2|auto|0",
              byteOffset: good1.byteLength,
              byteLength: badPayload.byteLength,
              sha256: "f".repeat(64), // 不一致
            },
            {
              coverKey: "corrupt-zero-secret-file|md5:3|auto|0",
              byteOffset: good1.byteLength + badPayload.byteLength,
              byteLength: 0,
              sha256: HASH_1,
            },
            {
              coverKey: "good-2|md5:4|auto|0",
              byteOffset: good1.byteLength + badPayload.byteLength,
              byteLength: good2.byteLength,
              sha256: h2,
            },
          ],
        },
        combinedPayload,
      );

      const extracted = await extractVerifiedCoverPackEntries(packet, {
        logger,
      });
      expect(extracted.skippedCorruptCount).toBe(2);
      expect(extracted.entries.map((e) => e.coverKey)).toEqual([
        "good-1|md5:1|auto|0",
        "good-2|md5:4|auto|0",
      ]);
      expect(extracted.entries[0]?.bytes).toEqual(good1);
      expect(extracted.entries[1]?.bytes).toEqual(good2);

      const warns = logger.getEntries().filter((e) => e.level === "warn");
      expect(warns).toHaveLength(2);
      for (const w of warns) {
        expect(w.scope).toBe("backup");
        expect(w.detail).toContain("reason=entry-hash-mismatch");
      }
      expect(JSON.stringify(warns)).not.toContain("corrupt-hash-secret-file");
      expect(JSON.stringify(warns)).not.toContain("corrupt-zero-secret-file");
    });

    it("parseCoverPackがマジック・バージョン・予約フラグ・ヘッダ長・Prototype Pollution・境界超過・オフセット重複・5MiB超過を厳格拒否すること (AC-BK-17)", () => {
      const payload = makeWebpBytes(1, 32);
      const validHeader = {
        format: COVER_PACK_FORMAT_ID,
        schemaVersion: 1,
        packId: "p1",
        tier: "rep",
        createdAt: 1000,
        entries: [
          {
            coverKey: "k1",
            byteOffset: 0,
            byteLength: 16,
            sha256: HASH_1,
          },
        ],
      };

      // 12 バイト未満
      expect(() => parseCoverPack(new Uint8Array(11))).toThrow(
        CloudBackupError,
      );
      // 5 MiB 超過
      expect(() =>
        parseCoverPack(new Uint8Array(COVER_PACK_HARD_MAX_BYTES + 1)),
      ).toThrow(CloudBackupError);

      // マジック不一致
      expect(() =>
        parseCoverPack(
          encodeRawElcpPacket(validHeader, payload, { magic: "NOPE" }),
        ),
      ).toThrow(CloudBackupError);

      // バイナリバージョン 0 -> PAYLOAD_INVALID
      try {
        parseCoverPack(
          encodeRawElcpPacket(validHeader, payload, { version: 0 }),
        );
        expect.unreachable();
      } catch (err) {
        expect(err).toBeInstanceOf(CloudBackupError);
        expect((err as CloudBackupError).code).toBe("PAYLOAD_INVALID");
      }

      // バイナリバージョン 2 -> UNSUPPORTED_SCHEMA
      try {
        parseCoverPack(
          encodeRawElcpPacket(validHeader, payload, { version: 2 }),
        );
        expect.unreachable();
      } catch (err) {
        expect(err).toBeInstanceOf(CloudBackupError);
        expect((err as CloudBackupError).code).toBe("UNSUPPORTED_SCHEMA");
      }

      // 予約フラグ非 0 -> PAYLOAD_INVALID
      expect(() =>
        parseCoverPack(encodeRawElcpPacket(validHeader, payload, { flags: 1 })),
      ).toThrow(CloudBackupError);

      // headerByteLength = 0 / 超過 / 1 MiB 超過 -> PAYLOAD_INVALID
      expect(() =>
        parseCoverPack(
          encodeRawElcpPacket(validHeader, payload, {
            declaredHeaderLength: 0,
          }),
        ),
      ).toThrow(CloudBackupError);
      expect(() =>
        parseCoverPack(
          encodeRawElcpPacket(validHeader, payload, {
            declaredHeaderLength: 999_999,
          }),
        ),
      ).toThrow(CloudBackupError);
      expect(() =>
        parseCoverPack(
          encodeRawElcpPacket(validHeader, payload, {
            declaredHeaderLength: COVER_PACK_MAX_HEADER_BYTES + 1,
          }),
        ),
      ).toThrow(CloudBackupError);

      // 不正 UTF-8 ヘッダ
      expect(() =>
        parseCoverPack(
          encodeRawElcpPacket(validHeader, payload, {
            headerBytesOverride: new Uint8Array([0xff, 0xfe, 0xfd]),
          }),
        ),
      ).toThrow(CloudBackupError);

      // Prototype Pollution (__proto__, constructor, prototype)
      for (const forbidden of ["__proto__", "constructor", "prototype"]) {
        const rawJson = `{"format":"ex-libris-cover-pack","schemaVersion":1,"packId":"p1","tier":"rep","createdAt":1,"${forbidden}":{"polluted":true},"entries":[]}`;
        expect(() =>
          parseCoverPack(
            encodeRawElcpPacket(validHeader, payload, {
              headerBytesOverride: new TextEncoder().encode(rawJson),
            }),
          ),
        ).toThrow(CloudBackupError);
      }

      // ヘッダ JSON schemaVersion 未知バージョン -> UNSUPPORTED_SCHEMA
      try {
        parseCoverPack(
          encodeRawElcpPacket({ ...validHeader, schemaVersion: 2 }, payload),
        );
        expect.unreachable();
      } catch (err) {
        expect((err as CloudBackupError).code).toBe("UNSUPPORTED_SCHEMA");
      }

      // ヘッダ JSON schemaVersion 不正 -> PAYLOAD_INVALID
      expect(() =>
        parseCoverPack(
          encodeRawElcpPacket({ ...validHeader, schemaVersion: 0 }, payload),
        ),
      ).toThrow(CloudBackupError);

      // 不正 format / tier / 空 entries / オフセット重複 / 境界超過 / 重複 coverKey
      const invalidHeaders: readonly unknown[] = [
        [],
        { ...validHeader, format: "other" },
        { ...validHeader, packId: "" },
        { ...validHeader, tier: "invalid" },
        { ...validHeader, createdAt: -1 },
        { ...validHeader, entries: "not-array" },
        { ...validHeader, entries: [] },
        {
          ...validHeader,
          entries: [
            { coverKey: "k1", byteOffset: 0, byteLength: 20, sha256: HASH_1 },
            { coverKey: "k2", byteOffset: 10, byteLength: 10, sha256: HASH_2 }, // 重複区間
          ],
        },
        {
          ...validHeader,
          entries: [
            { coverKey: "k1", byteOffset: 20, byteLength: 20, sha256: HASH_1 }, // payload(32) 超過
          ],
        },
        {
          ...validHeader,
          entries: [
            { coverKey: "k1", byteOffset: 0, byteLength: 10, sha256: HASH_1 },
            { coverKey: "k1", byteOffset: 10, byteLength: 10, sha256: HASH_2 }, // 重複キー
          ],
        },
        {
          ...validHeader,
          entries: [
            { coverKey: "k1", byteOffset: 0, byteLength: 10, sha256: "bad" },
          ],
        },
        {
          ...validHeader,
          entries: [
            {
              coverKey: "k1",
              byteOffset: -1,
              byteLength: 10,
              sha256: HASH_1,
            },
          ],
        },
        {
          ...validHeader,
          entries: [
            {
              coverKey: "k1",
              byteOffset: 0,
              byteLength: COVER_PACK_MAX_SINGLE_ENTRY_BYTES + 1,
              sha256: HASH_1,
            },
          ],
        },
      ];
      for (const badHeader of invalidHeaders) {
        expect(() =>
          parseCoverPack(encodeRawElcpPacket(badHeader, payload)),
        ).toThrow(CloudBackupError);
      }

      // エントリ上限超過（> COVER_PACK_MAX_ENTRIES_PER_PACK）
      const tooManyEntries = Array.from(
        { length: COVER_PACK_MAX_ENTRIES_PER_PACK + 1 },
        (_, i) => ({
          coverKey: `k-${i}`,
          byteOffset: 0,
          byteLength: 0,
          sha256: HASH_1,
        }),
      );
      expect(() =>
        parseCoverPack(
          encodeRawElcpPacket(
            { ...validHeader, entries: tooManyEntries },
            payload,
          ),
        ),
      ).toThrow(CloudBackupError);
    });
  });

  describe("表紙マニフェスト（gzip JSON・b0/b1 不透明バケット）", () => {
    it("マニフェストの正規化・決定的contentHash・gzip往復・Prototype Pollution遮断・未知schemaVersion拒否を行うこと (AC-BK-17)", async () => {
      const m1 = makeManifest({
        bucket: "b1",
        updatedAt: 10_000,
        packs: [
          makePackRecord({ packId: "p-b", fileId: "f-b", byteSize: 300 }),
          makePackRecord({ packId: "p-a", fileId: "f-a", byteSize: 200 }),
        ],
        entries: [
          makeEntryRecord({ coverKey: "k-z", packId: "p-b" }),
          makeEntryRecord({ coverKey: "k-a", packId: "p-a" }),
        ],
      });
      const m2 = makeManifest({
        bucket: "b1",
        updatedAt: 99_999, // updatedAt が異なっても contentHash は一致
        packs: [...m1.packs].reverse(),
        entries: [...m1.entries].reverse(),
      });

      const [hash1, hash2] = await Promise.all([
        computeCoverManifestContentHash(m1),
        computeCoverManifestContentHash(m2),
      ]);
      expect(hash1).toMatch(/^[0-9a-f]{64}$/);
      expect(hash1).toBe(hash2);

      const normalized = normalizeCoverManifest(m1);
      expect(normalized.packs.map((p) => p.packId)).toEqual(["p-a", "p-b"]);
      expect(normalized.entries.map((e) => e.coverKey)).toEqual(["k-a", "k-z"]);

      const encoded = await encodeCoverManifest(m1, { idSeed: "abcd1234" });
      expect(encoded.fileName).toBe(
        "ex-libris-cover-manifest-b1-10000-abcd1234.json.gz",
      );
      expect(encoded.packCount).toBe(2);
      expect(encoded.entryCount).toBe(2);
      expect(encoded.totalPackBytes).toBe(500);
      expect(encoded.contentHash).toBe(hash1);

      const decoded = await decompressAndParseCoverManifest(encoded.gzipBytes);
      expect(decoded).toEqual(normalized);

      // 空マニフェスト（0 パック / 0 エントリ）も正当に往復可能
      const emptyEncoded = await encodeCoverManifest(
        makeManifest({ packs: [], entries: [] }),
      );
      expect(emptyEncoded.packCount).toBe(0);
      expect(emptyEncoded.entryCount).toBe(0);
      expect(emptyEncoded.totalPackBytes).toBe(0);
      expect(
        await decompressAndParseCoverManifest(emptyEncoded.gzipBytes),
      ).toEqual(makeManifest({ packs: [], entries: [] }));

      // Prototype Pollution 拒否
      const pollutedGzip = await compressBackupText(
        JSON.stringify(makeManifest()).replace(
          '"bucket"',
          '"__proto__":{"polluted":1},"bucket"',
        ),
      );
      await expect(
        decompressAndParseCoverManifest(pollutedGzip),
      ).rejects.toMatchObject({ code: "PAYLOAD_INVALID" });

      // 未知 schemaVersion -> UNSUPPORTED_SCHEMA
      const futureJson = JSON.stringify({
        ...makeManifest(),
        schemaVersion: 2,
      });
      try {
        parseCoverManifest(futureJson);
        expect.unreachable();
      } catch (err) {
        expect(err).toBeInstanceOf(CloudBackupError);
        expect((err as CloudBackupError).code).toBe("UNSUPPORTED_SCHEMA");
      }

      // 各種不正マニフェスト -> PAYLOAD_INVALID
      const invalidJsons: readonly string[] = [
        "{broken",
        "[]",
        JSON.stringify({ ...makeManifest(), format: "wrong" }),
        JSON.stringify({ ...makeManifest(), schemaVersion: 0 }),
        JSON.stringify({ ...makeManifest(), bucket: "secret" }),
        JSON.stringify({ ...makeManifest(), updatedAt: -1 }),
        JSON.stringify({ ...makeManifest(), packs: "bad" }),
        JSON.stringify({
          ...makeManifest(),
          packs: [
            makePackRecord({ packId: "dup" }),
            makePackRecord({ packId: "dup" }),
          ],
        }),
        JSON.stringify({
          ...makeManifest(),
          entries: [makeEntryRecord({ packId: "non-existent-pack" })],
        }),
        JSON.stringify({
          ...makeManifest(),
          entries: [
            makeEntryRecord({ coverKey: "dup-k" }),
            makeEntryRecord({ coverKey: "dup-k" }),
          ],
        }),
      ];
      for (const raw of invalidJsons) {
        expect(() => parseCoverManifest(raw)).toThrow(CloudBackupError);
      }

      // validateCoverManifestPacksAndEntries の直接境界チェック
      expect(validateCoverManifestPacksAndEntries("bad", [])).toBeNull();
      expect(validateCoverManifestPacksAndEntries([], "bad")).toBeNull();
      expect(
        validateCoverManifestPacksAndEntries(
          [makePackRecord({ byteSize: COVER_PACK_HARD_MAX_BYTES + 1 })],
          [],
        ),
      ).toBeNull();
      expect(
        validateCoverManifestPacksAndEntries(
          [makePackRecord()],
          [
            makeEntryRecord({
              byteSize: COVER_PACK_MAX_SINGLE_ENTRY_BYTES + 1,
            }),
          ],
        ),
      ).toBeNull();
    });
  });

  describe("2 段階自動 GC プランナー (planCoverBackupGc)", () => {
    it("Stage 1 で参照 0 の孤立パックおよび Drive 残留未参照パックを検出し削除リストを算出すること (AC-BK-20)", () => {
      const deadPack = makePackRecord({
        packId: "p-dead",
        fileId: "file-dead",
        totalEntryCount: 2,
      });
      const livePack = makePackRecord({
        packId: "p-live",
        fileId: "file-live",
        totalEntryCount: 2,
      });
      const manifest = makeManifest({
        bucket: "b0",
        packs: [deadPack, livePack],
        entries: [
          makeEntryRecord({ coverKey: "dead-1", packId: "p-dead" }),
          makeEntryRecord({ coverKey: "dead-2", packId: "p-dead" }),
          makeEntryRecord({ coverKey: "live-1", packId: "p-live" }),
          makeEntryRecord({ coverKey: "live-2", packId: "p-live" }),
        ],
      });
      const remotePackFiles: readonly CloudCoverPackFileMetadata[] = [
        {
          type: "cover-pack",
          fileId: "file-live",
          name: "ex-libris-cover-pack-b0-rep-p-live.bin",
          schemaVersion: 1,
          bucket: "b0",
          tier: "rep",
          packId: "p-live",
          createdAt: 1000,
          byteSize: 1_000_000,
          entryCount: 2,
          sha256: HASH_1,
        },
        {
          type: "cover-pack",
          fileId: "file-dead",
          name: "ex-libris-cover-pack-b0-rep-p-dead.bin",
          schemaVersion: 1,
          bucket: "b0",
          tier: "rep",
          packId: "p-dead",
          createdAt: 1000,
          byteSize: 1_000_000,
          entryCount: 2,
          sha256: HASH_1,
        },
        {
          type: "cover-pack",
          fileId: "file-orphan-remote",
          name: "ex-libris-cover-pack-b0-rep-p-orphan.bin",
          schemaVersion: 1,
          bucket: "b0",
          tier: "rep",
          packId: "p-orphan",
          createdAt: 500,
          byteSize: 500_000,
          entryCount: 1,
          sha256: HASH_3,
        },
        // 別バケットのパックは対象外として無視されること
        {
          type: "cover-pack",
          fileId: "file-other-bucket",
          name: "ex-libris-cover-pack-b1-rep-p-b1.bin",
          schemaVersion: 1,
          bucket: "b1",
          tier: "rep",
          packId: "p-b1",
          createdAt: 500,
          byteSize: 500_000,
          entryCount: 1,
          sha256: HASH_3,
        },
      ];

      const plan = planCoverBackupGc({
        manifest,
        activeCoverKeys: new Set(["live-1", "live-2"]),
        remotePackFiles,
      });

      expect(plan.needsManifestUpdate).toBe(true);
      expect(plan.prunedEntryCount).toBe(2);
      expect(plan.survivingPacks.map((p) => p.packId)).toEqual(["p-live"]);
      expect(plan.survivingEntries.map((e) => e.coverKey)).toEqual([
        "live-1",
        "live-2",
      ]);
      expect(plan.stage1DeadPacks.map((p) => p.fileId)).toEqual(["file-dead"]);
      expect(plan.orphanRemotePackFileIds).toEqual(["file-orphan-remote"]);
      expect(plan.stage1DeletePackFileIds).toEqual([
        "file-dead",
        "file-orphan-remote",
      ]);
      expect(plan.stage2CompactionTasks).toEqual([]);
    });

    it("Stage 2 で有効率50%未満の劣化パックを最悪有効率優先で1同期あたり上限2パックまで計画すること (AC-BK-20)", () => {
      // p-border: 5/10 = 0.50 (ちょうど 50% は劣化対象外)
      // p-deg-1: 4/10 = 0.40 (劣化)
      // p-deg-2: 1/10 = 0.10 (最悪劣化 -> 1 番目)
      // p-deg-3: 2/10 = 0.20 (2 番目劣化 -> 2 番目)
      const packs: CoverManifestPackRecord[] = [
        makePackRecord({
          packId: "p-border",
          fileId: "f-border",
          totalEntryCount: 10,
        }),
        makePackRecord({
          packId: "p-deg-1",
          fileId: "f-deg-1",
          totalEntryCount: 10,
        }),
        makePackRecord({
          packId: "p-deg-2",
          fileId: "f-deg-2",
          totalEntryCount: 10,
        }),
        makePackRecord({
          packId: "p-deg-3",
          fileId: "f-deg-3",
          totalEntryCount: 10,
        }),
      ];
      const entries: CoverManifestEntryRecord[] = [
        ...Array.from({ length: 5 }, (_, i) =>
          makeEntryRecord({ coverKey: `border-${i}`, packId: "p-border" }),
        ),
        ...Array.from({ length: 4 }, (_, i) =>
          makeEntryRecord({ coverKey: `deg1-${i}`, packId: "p-deg-1" }),
        ),
        makeEntryRecord({ coverKey: "deg2-0", packId: "p-deg-2" }),
        makeEntryRecord({ coverKey: "deg3-0", packId: "p-deg-3" }),
        makeEntryRecord({ coverKey: "deg3-1", packId: "p-deg-3" }),
      ];

      const plan = planCoverBackupGc({
        manifest: makeManifest({ packs, entries }),
        activeCoverKeys: new Set(entries.map((e) => e.coverKey)),
      });

      expect(COVER_PACK_COMPACT_LIVE_RATIO).toBe(0.5);
      expect(COVER_PACK_COMPACT_MAX_PER_RUN).toBe(2);
      expect(plan.stage2CompactionTasks).toHaveLength(2);
      expect(plan.stage2CompactionTasks[0]?.reason).toBe("degraded");
      expect(
        plan.stage2CompactionTasks[0]?.sourcePacks.map((p) => p.packId),
      ).toEqual(["p-deg-2"]);
      expect(plan.stage2CompactionTasks[1]?.reason).toBe("degraded");
      expect(
        plan.stage2CompactionTasks[1]?.sourcePacks.map((p) => p.packId),
      ).toEqual(["p-deg-3"]);
    });

    it("Stage 2 で512KiB未満が同ティア3個以上の極小パック群を4MiB上限・1同期あたり上限2タスクで結合計画すること (AC-BK-20)", () => {
      expect(COVER_PACK_TINY_MAX_BYTES).toBe(524_288);
      expect(COVER_PACK_TINY_COALESCE_MIN_COUNT).toBe(3);

      // rep: 2 個の極小パック -> 3 個未満なので結合対象外
      // other: 4 個の極小パック (各 100 KiB) -> 結合対象 (1 タスク)
      // plus 512 KiB ちょうどは極小ではない (対象外)
      const packs: CoverManifestPackRecord[] = [
        makePackRecord({
          packId: "rep-tiny-1",
          fileId: "f-rt1",
          tier: "rep",
          byteSize: 100_000,
          totalEntryCount: 1,
          createdAt: 100,
        }),
        makePackRecord({
          packId: "rep-tiny-2",
          fileId: "f-rt2",
          tier: "rep",
          byteSize: 100_000,
          totalEntryCount: 1,
          createdAt: 200,
        }),
        makePackRecord({
          packId: "rep-exact-512k",
          fileId: "f-r512",
          tier: "rep",
          byteSize: COVER_PACK_TINY_MAX_BYTES,
          totalEntryCount: 1,
          createdAt: 300,
        }),
        ...Array.from({ length: 4 }, (_, i) =>
          makePackRecord({
            packId: `other-tiny-${i}`,
            fileId: `f-ot-${i}`,
            tier: "other",
            byteSize: 100_000,
            totalEntryCount: 1,
            createdAt: 1000 + i,
          }),
        ),
      ];
      const entries = packs.map((p) =>
        makeEntryRecord({
          coverKey: `key-${p.packId}`,
          packId: p.packId,
          byteSize: 90_000,
        }),
      );

      const plan = planCoverBackupGc({
        manifest: makeManifest({ packs, entries }),
        activeCoverKeys: new Set(entries.map((e) => e.coverKey)),
      });

      expect(plan.needsManifestUpdate).toBe(false);
      expect(plan.stage2CompactionTasks).toHaveLength(1);
      expect(plan.stage2CompactionTasks[0]).toMatchObject({
        reason: "tiny-coalesce",
        bucket: "b0",
        tier: "other",
      });
      expect(
        plan.stage2CompactionTasks[0]?.sourcePacks.map((p) => p.packId),
      ).toEqual([
        "other-tiny-0",
        "other-tiny-1",
        "other-tiny-2",
        "other-tiny-3",
      ]);

      // 劣化パック 1 件 + 極小グループ 1 件 + 別ティア極小グループ 1 件 -> 合計 2 タスク上限で打ち切り
      const combinedPacks: CoverManifestPackRecord[] = [
        makePackRecord({
          packId: "deg-1",
          fileId: "f-d1",
          tier: "rep",
          byteSize: 2_000_000,
          totalEntryCount: 10,
          createdAt: 100,
        }),
        ...Array.from({ length: 3 }, (_, i) =>
          makePackRecord({
            packId: `rep-t-${i}`,
            fileId: `f-rt-${i}`,
            tier: "rep",
            byteSize: 100_000,
            totalEntryCount: 1,
            createdAt: 200 + i,
          }),
        ),
        ...Array.from({ length: 3 }, (_, i) =>
          makePackRecord({
            packId: `other-t-${i}`,
            fileId: `f-ot-${i}`,
            tier: "other",
            byteSize: 100_000,
            totalEntryCount: 1,
            createdAt: 300 + i,
          }),
        ),
      ];
      const combinedEntries = combinedPacks.map((p) =>
        makeEntryRecord({
          coverKey: `ck-${p.packId}`,
          packId: p.packId,
          byteSize: 50_000,
        }),
      );
      const cappedPlan = planCoverBackupGc({
        manifest: makeManifest({
          packs: combinedPacks,
          entries: combinedEntries,
        }),
        activeCoverKeys: new Set(combinedEntries.map((e) => e.coverKey)),
      });
      expect(cappedPlan.stage2CompactionTasks).toHaveLength(2);
      expect(cappedPlan.stage2CompactionTasks[0]?.reason).toBe("degraded");
      expect(cappedPlan.stage2CompactionTasks[1]?.reason).toBe("tiny-coalesce");
      expect(cappedPlan.stage2CompactionTasks[1]?.tier).toBe("rep");

      // 4 MiB 上限で極小パック群が 2 バッチに分割される境界テスト（500 KiB × 12 = 6 MiB）
      const manyTinyPacks: CoverManifestPackRecord[] = Array.from(
        { length: 12 },
        (_, i) =>
          makePackRecord({
            packId: `many-${String(i).padStart(2, "0")}`,
            fileId: `f-many-${i}`,
            tier: "other",
            byteSize: 500_000,
            totalEntryCount: 1,
            createdAt: 100 + i,
          }),
      );
      const manyTinyEntries = manyTinyPacks.map((p) =>
        makeEntryRecord({
          coverKey: `mk-${p.packId}`,
          packId: p.packId,
          byteSize: 490_000,
        }),
      );
      const splitPlan = planCoverBackupGc({
        manifest: makeManifest({
          packs: manyTinyPacks,
          entries: manyTinyEntries,
        }),
        activeCoverKeys: new Set(manyTinyEntries.map((e) => e.coverKey)),
      });
      expect(splitPlan.stage2CompactionTasks).toHaveLength(2);
      expect(
        splitPlan.stage2CompactionTasks[0]!.sourcePacks.length,
      ).toBeLessThan(12);
      expect(
        splitPlan.stage2CompactionTasks[0]!.sourcePacks.length,
      ).toBeGreaterThanOrEqual(2);
      expect(
        splitPlan.stage2CompactionTasks[1]!.sourcePacks.length,
      ).toBeGreaterThanOrEqual(2);
    });

    it("ヘッダ長上限・必須キー欠落・GC同率タイブレーク・極小2個未満結合停止の境界条件を網羅すること (AC-BK-17, AC-BK-20)", async () => {
      const sampleBytes = makeWebpBytes(7, 32);

      // buildCoverPack の maxHeaderBytes 超過
      await expect(
        buildCoverPack({
          packId: "hdr-limit",
          tier: "rep",
          createdAt: 1,
          maxHeaderBytes: 10,
          entries: [{ coverKey: "k1", bytes: sampleBytes }],
        }),
      ).rejects.toMatchObject({ code: "PAYLOAD_INVALID" });

      // packCoverEntriesIntoPacks: 複数エントリを 1 パックにまとめる経路＋maxHeaderBytes での分割経路
      const multiInOne = await packCoverEntriesIntoPacks({
        tier: "rep",
        createdAt: 1,
        targetMaxBytes: 10_000,
        entries: [
          { coverKey: "m1", bytes: sampleBytes },
          { coverKey: "m2", bytes: sampleBytes },
        ],
      });
      expect(multiInOne.packs).toHaveLength(1);
      expect(multiInOne.packs[0]?.entries).toHaveLength(2);

      const splitByHeader = await packCoverEntriesIntoPacks({
        tier: "rep",
        createdAt: 1,
        targetMaxBytes: 100_000,
        maxHeaderBytes: 300,
        packIdGenerator: (i) => `h-${i}`,
        entries: [
          { coverKey: "long-key-1-" + "a".repeat(40), bytes: sampleBytes },
          { coverKey: "long-key-2-" + "b".repeat(40), bytes: sampleBytes },
        ],
      });
      expect(splitByHeader.packs).toHaveLength(2);

      // selectNextCoverPackBatch: maxEntriesPerPack と maxHeaderBytes 境界
      const byCount = selectNextCoverPackBatch(
        [
          { coverKey: "c1", byteSize: 32 },
          { coverKey: "c2", byteSize: 32 },
        ],
        { maxEntriesPerPack: 1 },
      );
      expect(byCount.selected).toHaveLength(1);
      expect(byCount.remaining).toHaveLength(1);

      const byHeader = selectNextCoverPackBatch(
        [
          { coverKey: "hdr-1-" + "x".repeat(40), byteSize: 32 },
          { coverKey: "hdr-2-" + "y".repeat(40), byteSize: 32 },
        ],
        { maxHeaderBytes: 300 },
      );
      expect(byHeader.selected).toHaveLength(1);
      expect(byHeader.remaining).toHaveLength(1);

      // parseCoverPack: 必須ルートキー欠落・非オブジェクトエントリ・エントリ必須キー欠落
      expect(() =>
        parseCoverPack(
          encodeRawElcpPacket({ format: COVER_PACK_FORMAT_ID }, sampleBytes),
        ),
      ).toThrow(CloudBackupError);
      expect(() =>
        parseCoverPack(
          encodeRawElcpPacket(
            {
              format: COVER_PACK_FORMAT_ID,
              schemaVersion: 1,
              packId: "p1",
              tier: "rep",
              createdAt: 1,
              entries: [null],
            },
            sampleBytes,
          ),
        ),
      ).toThrow(CloudBackupError);
      expect(() =>
        parseCoverPack(
          encodeRawElcpPacket(
            {
              format: COVER_PACK_FORMAT_ID,
              schemaVersion: 1,
              packId: "p1",
              tier: "rep",
              createdAt: 1,
              entries: [{ coverKey: "k1" }],
            },
            sampleBytes,
          ),
        ),
      ).toThrow(CloudBackupError);

      // parseCoverManifest: packs / entries キー欠落、validateCoverManifestPacksAndEntries: 非オブジェクト・キー欠落
      expect(() =>
        parseCoverManifest(
          JSON.stringify({
            format: COVER_MANIFEST_FORMAT_ID,
            schemaVersion: 1,
            bucket: "b0",
            updatedAt: 1,
          }),
        ),
      ).toThrow(CloudBackupError);
      expect(() =>
        parseCoverManifest(
          JSON.stringify({
            format: COVER_MANIFEST_FORMAT_ID,
            schemaVersion: 1,
            bucket: "b0",
            updatedAt: 1,
            packs: [],
          }),
        ),
      ).toThrow(CloudBackupError);
      expect(validateCoverManifestPacksAndEntries([null], [])).toBeNull();
      expect(
        validateCoverManifestPacksAndEntries([{ packId: "p1" }], []),
      ).toBeNull();
      expect(
        validateCoverManifestPacksAndEntries([makePackRecord()], [null]),
      ).toBeNull();
      expect(
        validateCoverManifestPacksAndEntries(
          [makePackRecord()],
          [{ coverKey: "k1" }],
        ),
      ).toBeNull();

      // normalizeCoverManifest: 同一キー比較（compareStringsAsc の 0 返却経路）
      const sameKeyNormalized = normalizeCoverManifest(
        makeManifest({
          packs: [
            makePackRecord({ packId: "same" }),
            makePackRecord({ packId: "same" }),
          ],
          entries: [
            makeEntryRecord({ coverKey: "same-k", packId: "same" }),
            makeEntryRecord({ coverKey: "same-k", packId: "same" }),
          ],
        }),
      );
      expect(sameKeyNormalized.packs).toHaveLength(2);
      expect(sameKeyNormalized.entries).toHaveLength(2);

      // planCoverBackupGc Stage 2a 同率有効率タイブレーク（rep 優先 -> createdAt 昇順 -> packId 昇順）
      const tiedDegradedPacks: CoverManifestPackRecord[] = [
        makePackRecord({
          packId: "p-other-old",
          fileId: "f-oo",
          tier: "other",
          totalEntryCount: 10,
          createdAt: 100,
        }),
        makePackRecord({
          packId: "p-rep-b",
          fileId: "f-rb",
          tier: "rep",
          totalEntryCount: 10,
          createdAt: 200,
        }),
        makePackRecord({
          packId: "p-rep-a",
          fileId: "f-ra",
          tier: "rep",
          totalEntryCount: 10,
          createdAt: 200,
        }),
        makePackRecord({
          packId: "p-rep-earlier",
          fileId: "f-re",
          tier: "rep",
          totalEntryCount: 10,
          createdAt: 150,
        }),
        makePackRecord({
          packId: "p-other-newer",
          fileId: "f-on",
          tier: "other",
          totalEntryCount: 10,
          createdAt: 250,
        }),
      ];
      const tiedEntries = tiedDegradedPacks.map((p) =>
        makeEntryRecord({ coverKey: `k-${p.packId}`, packId: p.packId }),
      );
      const tiePlan = planCoverBackupGc({
        manifest: makeManifest({
          packs: tiedDegradedPacks,
          entries: tiedEntries,
        }),
        activeCoverKeys: new Set(tiedEntries.map((e) => e.coverKey)),
        maxCompactPacksPerRun: 5,
      });
      expect(
        tiePlan.stage2CompactionTasks.map((t) => t.sourcePacks[0]?.packId),
      ).toEqual([
        "p-rep-earlier",
        "p-rep-a",
        "p-rep-b",
        "p-other-old",
        "p-other-newer",
      ]);

      // planCoverBackupGc Stage 2b 同 createdAt タイブレーク（packId 昇順）と targetPackMaxBytes 極小時の 2 パック未満停止
      const sameTimeTinyPacks: CoverManifestPackRecord[] = [
        makePackRecord({
          packId: "tiny-c",
          fileId: "ft-c",
          tier: "rep",
          byteSize: 100_000,
          totalEntryCount: 1,
          createdAt: 500,
        }),
        makePackRecord({
          packId: "tiny-a",
          fileId: "ft-a",
          tier: "rep",
          byteSize: 100_000,
          totalEntryCount: 1,
          createdAt: 500,
        }),
        makePackRecord({
          packId: "tiny-b",
          fileId: "ft-b",
          tier: "rep",
          byteSize: 100_000,
          totalEntryCount: 1,
          createdAt: 500,
        }),
      ];
      const sameTimeTinyEntries = sameTimeTinyPacks.map((p) =>
        makeEntryRecord({
          coverKey: `tk-${p.packId}`,
          packId: p.packId,
          byteSize: 50_000,
        }),
      );
      const sameTimePlan = planCoverBackupGc({
        manifest: makeManifest({
          packs: sameTimeTinyPacks,
          entries: sameTimeTinyEntries,
        }),
        activeCoverKeys: new Set(sameTimeTinyEntries.map((e) => e.coverKey)),
      });
      expect(
        sameTimePlan.stage2CompactionTasks[0]?.sourcePacks.map((p) => p.packId),
      ).toEqual(["tiny-a", "tiny-b", "tiny-c"]);

      const cannotCoalescePlan = planCoverBackupGc({
        manifest: makeManifest({
          packs: sameTimeTinyPacks,
          entries: sameTimeTinyEntries,
        }),
        activeCoverKeys: new Set(sameTimeTinyEntries.map((e) => e.coverKey)),
        targetPackMaxBytes: 60_000, // 2 パック入らないため結合タスクを出さない
      });
      expect(cannotCoalescePlan.stage2CompactionTasks).toEqual([]);
    });
  });
});
