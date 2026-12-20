import { describe, expect, it } from "vitest";
import { CloudBackupError } from "./cloudBackupErrors";
import { MockDriveAppDataClient } from "./mockDriveAppDataClient";
import {
  BACKUP_MAX_COMPRESSED_BYTES,
  BACKUP_SCHEMA_VERSION,
  type UploadBackupInput,
} from "./types";

function makeInput(
  overrides: Partial<UploadBackupInput> = {},
): UploadBackupInput {
  return {
    fileName: "ex-libris-backup-auto-1000-11223344.json.gz",
    gzipBytes: new Uint8Array([1, 2, 3, 4]),
    kind: "auto",
    schemaVersion: BACKUP_SCHEMA_VERSION,
    appVersion: "0.7.0",
    createdAt: 1000,
    contentHash: "a".repeat(64),
    counts: {
      roots: 1,
      series: 2,
      volumes: 3,
      progress: 4,
      collections: 5,
      seriesCollections: 6,
      bookmarks: 7,
    },
    ...overrides,
  };
}

describe("MockDriveAppDataClient", () => {
  it("インメモリで保存・一覧(降順)・生バイト防御コピー・404冪等削除・seed・resetを行えること (AC-BK-11)", async () => {
    const client = new MockDriveAppDataClient();
    expect(await client.listBackups()).toEqual([]);

    const sourceBytes = new Uint8Array([10, 20, 30]);
    const first = await client.uploadBackup(
      makeInput({ createdAt: 1000, gzipBytes: sourceBytes }),
    );
    sourceBytes[0] = 99;
    expect(client.getRawBytes(first.fileId)).toEqual(
      new Uint8Array([10, 20, 30]),
    );
    expect(client.getRawBytes("missing")).toBeNull();

    const second = await client.uploadBackup(
      makeInput({ createdAt: 2000, kind: "manual" }),
    );
    const third = await client.uploadBackup(makeInput({ createdAt: 2000 }));
    expect((await client.listBackups()).map((b) => b.fileId)).toEqual([
      third.fileId,
      second.fileId,
      first.fileId,
    ]);

    client.seedBackup(
      {
        ...first,
        fileId: "seeded-1",
        createdAt: 5000,
      },
      new Uint8Array([7, 8, 9]),
    );
    client.seedBackup(
      {
        ...first,
        fileId: "seeded-2",
        createdAt: 5000,
      },
      new Uint8Array([7, 8, 9]),
    );
    client.seedBackup(
      {
        ...first,
        fileId: "seeded-0",
        createdAt: 5000,
      },
      new Uint8Array([7, 8, 9]),
    );
    expect((await client.listBackups())[0]?.fileId).toBe("seeded-2");

    await client.deleteBackup("seeded-1");
    await client.deleteBackup("seeded-2");
    await client.deleteBackup("seeded-0");
    await expect(client.deleteBackup("not-found")).resolves.toBeUndefined();
    expect(client.getRawBytes("seeded-1")).toBeNull();

    await expect(
      client.uploadBackup(
        makeInput({
          gzipBytes: new Uint8Array(BACKUP_MAX_COMPRESSED_BYTES + 1),
        }),
      ),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof CloudBackupError && err.code === "PAYLOAD_INVALID",
    );

    client.reset();
    expect(await client.listBackups()).toEqual([]);
  });

  it("操作別・共通のエラー注入およびAbortSignal中断を再現できること (AC-BK-11)", async () => {
    const client = new MockDriveAppDataClient();

    client.queueNextListError(new CloudBackupError("RATE_LIMITED", "rl"));
    await expect(client.listBackups()).rejects.toMatchObject({
      code: "RATE_LIMITED",
    });

    client.queueNextUploadError(new CloudBackupError("SCOPE_REQUIRED", "sc"));
    await expect(client.uploadBackup(makeInput())).rejects.toMatchObject({
      code: "SCOPE_REQUIRED",
    });

    client.queueNextDeleteError(new CloudBackupError("NETWORK_ERROR", "net"));
    await expect(client.deleteBackup("x")).rejects.toMatchObject({
      code: "NETWORK_ERROR",
    });

    client.queueNextError(new CloudBackupError("UNAUTHORIZED", "unauth"));
    await expect(client.listBackups()).rejects.toMatchObject({
      code: "UNAUTHORIZED",
    });

    const controller = new AbortController();
    controller.abort();
    await expect(client.listBackups(controller.signal)).rejects.toMatchObject({
      name: "AbortError",
    });
  });

  it("downloadBackupが防御コピー返却・NOT_FOUND・queueNextDownloadError・nextError・AbortSignal・resetに対応すること (AC-BK-11)", async () => {
    const client = new MockDriveAppDataClient();

    await expect(client.downloadBackup("missing-id")).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof CloudBackupError && err.code === "NOT_FOUND",
    );

    const uploaded = await client.uploadBackup(
      makeInput({ gzipBytes: new Uint8Array([31, 139, 8, 0]) }),
    );
    const downloaded = await client.downloadBackup(uploaded.fileId);
    expect(downloaded).toEqual(new Uint8Array([31, 139, 8, 0]));
    downloaded[0] = 0;
    expect(await client.downloadBackup(uploaded.fileId)).toEqual(
      new Uint8Array([31, 139, 8, 0]),
    );

    client.queueNextDownloadError(
      new CloudBackupError("NETWORK_ERROR", "download failed"),
    );
    await expect(client.downloadBackup(uploaded.fileId)).rejects.toMatchObject({
      code: "NETWORK_ERROR",
    });
    // 1 回消費後は通常通りダウンロード成功
    expect(await client.downloadBackup(uploaded.fileId)).toEqual(
      new Uint8Array([31, 139, 8, 0]),
    );

    client.queueNextError(new CloudBackupError("UNAUTHORIZED", "unauth"));
    await expect(client.downloadBackup(uploaded.fileId)).rejects.toMatchObject({
      code: "UNAUTHORIZED",
    });

    // reset() で nextDownloadError がクリアされること
    client.queueNextDownloadError(
      new CloudBackupError("RATE_LIMITED", "rate limit"),
    );
    client.reset();
    await expect(client.downloadBackup(uploaded.fileId)).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof CloudBackupError && err.code === "NOT_FOUND",
    );

    const controller = new AbortController();
    controller.abort();
    await expect(
      client.downloadBackup(uploaded.fileId, controller.signal),
    ).rejects.toMatchObject({ name: "AbortError" });
  });
});
