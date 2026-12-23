import { describe, expect, it, vi } from "vitest";
import { GoogleAuthError } from "../../bridges/oauth/googleAuthErrors";
import type { GoogleAuthSession } from "../../bridges/oauth/types";
import { CloudBackupError } from "./cloudBackupErrors";
import {
  type MockDriveAppDataAuthSource,
  MockDriveAppDataClient,
} from "./mockDriveAppDataClient";
import {
  BACKUP_MAX_COMPRESSED_BYTES,
  BACKUP_SCHEMA_VERSION,
  type UploadBackupInput,
} from "./types";

function makeSession(
  overrides: Partial<GoogleAuthSession> = {},
): GoogleAuthSession {
  return {
    email: "user@example.com",
    accessToken: "ya29.mock-token",
    expiresAt: Date.now() + 60_000,
    hasAppDataScope: true,
    ...overrides,
  };
}

function makeAuthBridge(
  cached: GoogleAuthSession | null,
  getSessionImpl: () => Promise<GoogleAuthSession | null> = async () => cached,
): MockDriveAppDataAuthSource {
  return {
    getCachedSession: vi.fn(() => cached),
    getSession: vi.fn(getSessionImpl),
  };
}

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

  it("R1-06: authBridge注入時に全4公開メソッドでセッション・スコープ検証とgetSession例外正規化を行うこと (AC-BK-06, AC-BK-11)", async () => {
    const nullAuth = makeAuthBridge(null, async () => null);
    const unauthClient = new MockDriveAppDataClient({ authBridge: nullAuth });
    for (const invoke of [
      () => unauthClient.listBackups(),
      () => unauthClient.uploadBackup(makeInput()),
      () => unauthClient.downloadBackup("id"),
      () => unauthClient.deleteBackup("id"),
    ]) {
      await expect(invoke()).rejects.toSatisfy(
        (err: unknown) =>
          err instanceof CloudBackupError && err.code === "UNAUTHORIZED",
      );
    }
    expect(nullAuth.getSession).toHaveBeenCalledTimes(4);
    expect(unauthClient.getCallCounts()).toEqual({
      listBackups: 1,
      uploadBackup: 1,
    });

    // 上限超過 uploadBackup は AbortSignal 中断・認証確認前に PAYLOAD_INVALID を返すこと（実クライアント契約整合）
    const preAbortedController = new AbortController();
    preAbortedController.abort();
    await expect(
      unauthClient.uploadBackup(
        makeInput({
          gzipBytes: new Uint8Array(BACKUP_MAX_COMPRESSED_BYTES + 1),
        }),
        preAbortedController.signal,
      ),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof CloudBackupError && err.code === "PAYLOAD_INVALID",
    );
    expect(unauthClient.getCallCounts()).toEqual({
      listBackups: 1,
      uploadBackup: 1,
    });

    // キャッシュ未保持時に getSession() が hasAppDataScope: false を返すと SCOPE_REQUIRED
    const asyncNoScopeAuth = makeAuthBridge(null, async () =>
      makeSession({ hasAppDataScope: false }),
    );
    const asyncNoScopeClient = new MockDriveAppDataClient({
      authBridge: asyncNoScopeAuth,
    });
    for (const invoke of [
      () => asyncNoScopeClient.listBackups(),
      () => asyncNoScopeClient.uploadBackup(makeInput()),
      () => asyncNoScopeClient.downloadBackup("id"),
      () => asyncNoScopeClient.deleteBackup("id"),
    ]) {
      await expect(invoke()).rejects.toSatisfy(
        (err: unknown) =>
          err instanceof CloudBackupError && err.code === "SCOPE_REQUIRED",
      );
    }

    // キャッシュ保持時は getSession() を呼ばずスコープ判定すること
    const cachedNoScopeAuth = makeAuthBridge(
      makeSession({ hasAppDataScope: false }),
    );
    const cachedNoScopeClient = new MockDriveAppDataClient({
      authBridge: cachedNoScopeAuth,
    });
    await expect(cachedNoScopeClient.listBackups()).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof CloudBackupError && err.code === "SCOPE_REQUIRED",
    );
    expect(cachedNoScopeAuth.getSession).not.toHaveBeenCalled();

    // getSession() reject 時の CloudBackupError 正規化（cause 保持）
    const rejectCases: readonly {
      readonly error: unknown;
      readonly expectedCode:
        "AUTH_CANCELLED" | "NETWORK_ERROR" | "UNAUTHORIZED";
    }[] = [
      {
        error: new GoogleAuthError("AUTH_CANCELLED", "cancelled"),
        expectedCode: "AUTH_CANCELLED",
      },
      {
        error: new GoogleAuthError("AUTH_NETWORK_ERROR", "offline"),
        expectedCode: "NETWORK_ERROR",
      },
      {
        error: new Error("unexpected"),
        expectedCode: "UNAUTHORIZED",
      },
    ];
    for (const tc of rejectCases) {
      const rejectingClient = new MockDriveAppDataClient({
        authBridge: makeAuthBridge(null, async () => {
          throw tc.error;
        }),
      });
      await expect(rejectingClient.listBackups()).rejects.toSatisfy(
        (err: unknown) =>
          err instanceof CloudBackupError &&
          err.code === tc.expectedCode &&
          err.cause === tc.error,
      );
    }

    // getSession() 完了後に AbortSignal が中断されていた場合は AbortError を送出
    const abortController = new AbortController();
    const abortAfterAuthClient = new MockDriveAppDataClient({
      authBridge: makeAuthBridge(null, async () => {
        abortController.abort();
        return makeSession({ hasAppDataScope: true });
      }),
    });
    await expect(
      abortAfterAuthClient.listBackups(abortController.signal),
    ).rejects.toMatchObject({ name: "AbortError" });

    // キャッシュ済み許可セッション時は getSession() を呼ばずに全操作成功
    const okAuth = makeAuthBridge(makeSession({ hasAppDataScope: true }));
    const okClient = new MockDriveAppDataClient({ authBridge: okAuth });
    const uploaded = await okClient.uploadBackup(makeInput());
    expect(await okClient.listBackups()).toHaveLength(1);
    expect(await okClient.downloadBackup(uploaded.fileId)).toEqual(
      new Uint8Array([1, 2, 3, 4]),
    );
    await okClient.deleteBackup(uploaded.fileId);
    expect(okAuth.getSession).not.toHaveBeenCalled();
  });

  it("R1-06: getStoredEntriesが認証・呼出カウンタ非依存で降順防御コピーを返しreset()でカウンタ初期化すること (AC-BK-11)", async () => {
    const unauthBridge = makeAuthBridge(null, async () => null);
    const client = new MockDriveAppDataClient({ authBridge: unauthBridge });
    const raw1 = new Uint8Array([1, 2, 3]);
    const raw2 = new Uint8Array([4, 5, 6]);
    const meta1 = {
      fileId: "seed-a",
      name: "backup-a.json.gz",
      kind: "auto" as const,
      schemaVersion: BACKUP_SCHEMA_VERSION,
      appVersion: "0.7.0",
      createdAt: 1000,
      byteSize: raw1.byteLength,
      contentHash: "a".repeat(64),
      counts: makeInput().counts,
    };
    const meta2 = {
      ...meta1,
      fileId: "seed-b",
      name: "backup-b.json.gz",
      createdAt: 2000,
    };
    client.seedBackup(meta1, raw1);
    client.seedBackup(meta2, raw2);

    const entries = client.getStoredEntries();
    expect(entries.map((e) => e.metadata.fileId)).toEqual(["seed-b", "seed-a"]);
    expect(unauthBridge.getSession).not.toHaveBeenCalled();
    expect(client.getCallCounts()).toEqual({
      listBackups: 0,
      uploadBackup: 0,
    });

    // 返却値の破壊的変更が内部ストアに影響しないこと
    entries[0]!.gzipBytes[0] = 99;
    expect(client.getStoredEntries()[0]?.gzipBytes).toEqual(
      new Uint8Array([4, 5, 6]),
    );

    await expect(client.listBackups()).rejects.toMatchObject({
      code: "UNAUTHORIZED",
    });
    expect(client.getCallCounts()).toEqual({
      listBackups: 1,
      uploadBackup: 0,
    });

    client.reset();
    expect(client.getStoredEntries()).toEqual([]);
    expect(client.getCallCounts()).toEqual({
      listBackups: 0,
      uploadBackup: 0,
    });
  });
});
