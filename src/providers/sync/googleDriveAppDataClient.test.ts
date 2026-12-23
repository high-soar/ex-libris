import { afterEach, describe, expect, it, vi } from "vitest";
import { GoogleAuthError } from "../../bridges/oauth/googleAuthErrors";
import type {
  GoogleAuthBridge,
  GoogleAuthSession,
} from "../../bridges/oauth/types";
import { createDiagnosticLogger } from "../../diagnostics/diagnosticLogger";
import { CloudBackupError } from "./cloudBackupErrors";
import { GoogleDriveAppDataClient } from "./googleDriveAppDataClient";
import {
  BACKUP_MAX_COMPRESSED_BYTES,
  BACKUP_SCHEMA_VERSION,
  type UploadBackupInput,
} from "./types";

const HASH_A = "a".repeat(64);
const HASH_B = "b".repeat(64);

function makeSession(
  overrides: Partial<GoogleAuthSession> = {},
): GoogleAuthSession {
  return {
    email: "user@example.com",
    accessToken: "ya29.initial-secret-token",
    expiresAt: Date.now() + 3_600_000,
    hasAppDataScope: true,
    ...overrides,
  };
}

function makeAuthBridge(
  overrides: Partial<GoogleAuthBridge> = {},
): GoogleAuthBridge {
  const session = makeSession();
  return {
    getCachedSession: vi.fn().mockReturnValue(session),
    getSession: vi.fn().mockResolvedValue(session),
    signIn: vi.fn(),
    authorizeAppDataScope: vi.fn(),
    signOut: vi.fn().mockResolvedValue(undefined),
    getValidAccessToken: vi.fn().mockResolvedValue("ya29.initial-secret-token"),
    subscribeSession: vi.fn().mockReturnValue(() => undefined),
    ...overrides,
  };
}

function makeDriveFileJson(
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    id: "file-1",
    name: "ex-libris-backup-manual-1000-a1b2c3d4.json.gz",
    size: "256",
    createdTime: "2026-12-20T00:00:00.000Z",
    modifiedTime: "2026-12-20T00:00:00.000Z",
    appProperties: {
      exLibrisType: "backup",
      schemaVersion: "1",
      kind: "manual",
      createdAt: "1000",
      appVersion: "0.7.0",
      contentHash: HASH_A,
      rootCount: "1",
      seriesCount: "2",
      volumeCount: "3",
      progressCount: "4",
      collectionCount: "5",
      seriesCollectionCount: "6",
      bookmarkCount: "7",
    },
    ...overrides,
  };
}

function makeUploadInput(
  overrides: Partial<UploadBackupInput> = {},
): UploadBackupInput {
  return {
    fileName: "ex-libris-backup-manual-1000-a1b2c3d4.json.gz",
    gzipBytes: new Uint8Array([0x1f, 0x8b, 0x08, 0x00, 0xff, 0xfe, 0x00, 0x80]),
    kind: "manual",
    schemaVersion: BACKUP_SCHEMA_VERSION,
    appVersion: "0.7.0",
    createdAt: 1000,
    contentHash: HASH_A,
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

function findSubarray(haystack: Uint8Array, needle: Uint8Array): number {
  for (let i = 0; i <= haystack.byteLength - needle.byteLength; i += 1) {
    let matched = true;
    for (let j = 0; j < needle.byteLength; j += 1) {
      if (haystack[i + j] !== needle[j]) {
        matched = false;
        break;
      }
    }
    if (matched) {
      return i;
    }
  }
  return -1;
}

describe("GoogleDriveAppDataClient", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("listBackupsがページング・size文字列数値化・破損appProperties個別スキップ・降順ソートを行うこと (AC-BK-06)", async () => {
    const logger = createDiagnosticLogger(20);
    const fetchFn = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            nextPageToken: "page-2",
            files: [
              { id: "other", name: "other.txt", appProperties: {} },
              null,
              makeDriveFileJson({
                id: "corrupt-size",
                size: "not-a-number",
              }),
              makeDriveFileJson({
                id: "corrupt-hash",
                appProperties: {
                  ...(makeDriveFileJson().appProperties as Record<
                    string,
                    string
                  >),
                  contentHash: "bad",
                },
              }),
              makeDriveFileJson({
                id: "b-1",
                size: "512",
                appProperties: {
                  ...(makeDriveFileJson().appProperties as Record<
                    string,
                    string
                  >),
                  createdAt: "2000",
                },
              }),
            ],
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            files: [
              makeDriveFileJson({
                id: "b-2",
                size: "1024",
                appProperties: {
                  ...(makeDriveFileJson().appProperties as Record<
                    string,
                    string
                  >),
                  createdAt: "2000",
                  contentHash: HASH_B,
                },
              }),
              makeDriveFileJson({
                id: "b-3",
                size: "128",
                appProperties: {
                  ...(makeDriveFileJson().appProperties as Record<
                    string,
                    string
                  >),
                  createdAt: "3000",
                },
              }),
            ],
          }),
          { status: 200 },
        ),
      );

    const client = new GoogleDriveAppDataClient({
      authBridge: makeAuthBridge(),
      fetchFn,
      logger,
    });

    const backups = await client.listBackups();
    expect(backups.map((b) => b.fileId)).toEqual(["b-3", "b-2", "b-1"]);
    expect(backups[0]?.byteSize).toBe(128);
    expect(backups[1]?.byteSize).toBe(1024);
    expect(backups[2]?.byteSize).toBe(512);
    expect(backups[0]?.counts.seriesCollections).toBe(6);

    const warnLogs = logger.getEntries().filter((e) => e.level === "warn");
    expect(warnLogs).toHaveLength(2);
    expect(fetchFn.mock.calls[1]?.[0]).toContain("pageToken=page-2");
    expect(fetchFn.mock.calls[0]?.[0]).toContain("spaces=appDataFolder");
  });

  it("listBackupsがmaxListPages上限で停止し不正JSON応答をNETWORK_ERRORへ変換すること (AC-BK-06)", async () => {
    const fetchFn = vi.fn<typeof fetch>().mockImplementation(
      async () =>
        new Response(
          JSON.stringify({
            nextPageToken: "infinite",
            files: [makeDriveFileJson({ id: "f" })],
          }),
          { status: 200 },
        ),
    );
    const client = new GoogleDriveAppDataClient({
      authBridge: makeAuthBridge(),
      fetchFn,
      maxListPages: 2,
    });
    const result = await client.listBackups();
    expect(fetchFn).toHaveBeenCalledTimes(2);
    expect(result).toHaveLength(2);

    const badJsonClient = new GoogleDriveAppDataClient({
      authBridge: makeAuthBridge(),
      fetchFn: vi.fn().mockResolvedValue(new Response("{bad", { status: 200 })),
    });
    await expect(badJsonClient.listBackups()).rejects.toMatchObject({
      code: "NETWORK_ERROR",
    });

    const nonArrayClient = new GoogleDriveAppDataClient({
      authBridge: makeAuthBridge(),
      fetchFn: vi
        .fn()
        .mockResolvedValue(new Response(JSON.stringify({}), { status: 200 })),
    });
    expect(await nonArrayClient.listBackups()).toEqual([]);
  });

  it("uploadBackupがバイナリ安全CRLF multipart/relatedと13キー非機密appPropertiesを送信し20MiB超過を送信前拒否すること (AC-BK-06, AC-BK-10)", async () => {
    const logger = createDiagnosticLogger(20);
    const input = makeUploadInput();
    const fetchFn = vi.fn<typeof fetch>().mockResolvedValueOnce(
      new Response(JSON.stringify(makeDriveFileJson({ id: "uploaded-1" })), {
        status: 200,
      }),
    );

    const client = new GoogleDriveAppDataClient({
      authBridge: makeAuthBridge(),
      fetchFn,
      logger,
      boundaryGenerator: () => "test-boundary-123",
    });

    const meta = await client.uploadBackup(input);
    expect(meta.fileId).toBe("uploaded-1");

    const [url, init] = fetchFn.mock.calls[0]!;
    expect(url).toContain(
      "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart",
    );
    expect(init?.method).toBe("POST");
    const headers = init?.headers as Record<string, string>;
    expect(headers["Content-Type"]).toBe(
      "multipart/related; boundary=test-boundary-123",
    );

    const bodyBytes = init?.body as Uint8Array;
    expect(bodyBytes).toBeInstanceOf(Uint8Array);
    // 非 UTF-8 生バイナリが 1 バイトも損なわれず含まれていること
    expect(findSubarray(bodyBytes, input.gzipBytes)).toBeGreaterThan(0);

    const textPrefix = new TextDecoder("latin1").decode(bodyBytes);
    expect(textPrefix).toContain("--test-boundary-123\r\n");
    expect(textPrefix).toContain("\r\n--test-boundary-123--\r\n");

    const jsonStart = textPrefix.indexOf("{");
    const jsonEnd = textPrefix.indexOf(
      "\r\n--test-boundary-123\r\nContent-Type: application/gzip",
    );
    const metaPart = JSON.parse(textPrefix.slice(jsonStart, jsonEnd)) as {
      parents: string[];
      mimeType: string;
      appProperties: Record<string, string>;
    };
    expect(metaPart.parents).toEqual(["appDataFolder"]);
    expect(metaPart.mimeType).toBe("application/gzip");
    expect(Object.keys(metaPart.appProperties).sort()).toEqual([
      "appVersion",
      "bookmarkCount",
      "collectionCount",
      "contentHash",
      "createdAt",
      "exLibrisType",
      "kind",
      "progressCount",
      "rootCount",
      "schemaVersion",
      "seriesCollectionCount",
      "seriesCount",
      "volumeCount",
    ]);
    expect(metaPart.appProperties.includesSecretWings).toBeUndefined();
    expect(metaPart.appProperties.isSecret).toBeUndefined();

    // 20 MiB 超過は通信前に PAYLOAD_INVALID
    await expect(
      client.uploadBackup(
        makeUploadInput({
          gzipBytes: new Uint8Array(BACKUP_MAX_COMPRESSED_BYTES + 1),
        }),
      ),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof CloudBackupError && err.code === "PAYLOAD_INVALID",
    );
    expect(fetchFn).toHaveBeenCalledTimes(1);

    // 応答メタデータ破損時は NETWORK_ERROR
    fetchFn.mockResolvedValueOnce(
      new Response(JSON.stringify({ id: "bad" }), { status: 200 }),
    );
    await expect(client.uploadBackup(input)).rejects.toMatchObject({
      code: "NETWORK_ERROR",
    });
  });

  it("deleteBackupが204および404を冪等成功として扱うこと (AC-BK-06)", async () => {
    const fetchFn = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(new Response(null, { status: 404 }));

    const client = new GoogleDriveAppDataClient({
      authBridge: makeAuthBridge(),
      fetchFn,
    });

    await expect(client.deleteBackup("file/1")).resolves.toBeUndefined();
    await expect(client.deleteBackup("missing-id")).resolves.toBeUndefined();
    expect(fetchFn.mock.calls[0]?.[0]).toBe(
      "https://www.googleapis.com/drive/v3/files/file%2F1",
    );
    expect(fetchFn.mock.calls[0]?.[1]?.method).toBe("DELETE");
  });

  it("事前セッション・スコープ検査でsession=nullはUNAUTHORIZED・hasAppDataScope=falseはSCOPE_REQUIREDを通信前に返すこと (AC-BK-06)", async () => {
    const fetchFn = vi.fn<typeof fetch>();

    const unauthClient = new GoogleDriveAppDataClient({
      authBridge: makeAuthBridge({
        getCachedSession: vi.fn().mockReturnValue(null),
        getSession: vi.fn().mockResolvedValue(null),
      }),
      fetchFn,
    });
    await expect(unauthClient.listBackups()).rejects.toMatchObject({
      code: "UNAUTHORIZED",
    });

    const missingScopeClient = new GoogleDriveAppDataClient({
      authBridge: makeAuthBridge({
        getCachedSession: vi.fn().mockReturnValue(null),
        getSession: vi
          .fn()
          .mockResolvedValue(makeSession({ hasAppDataScope: false })),
      }),
      fetchFn,
    });
    await expect(missingScopeClient.listBackups()).rejects.toMatchObject({
      code: "SCOPE_REQUIRED",
    });
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it("401時にCompare-and-Refreshと再取得後スコープ再検証を行い1回のみ透過リトライすること (AC-BK-06)", async () => {
    const refreshedSession = makeSession({
      accessToken: "ya29.refreshed-token",
      hasAppDataScope: true,
    });
    const getCachedSession = vi
      .fn()
      .mockReturnValueOnce(makeSession())
      .mockReturnValueOnce(makeSession())
      .mockReturnValueOnce(refreshedSession);
    const getValidAccessToken = vi
      .fn<GoogleAuthBridge["getValidAccessToken"]>()
      .mockResolvedValueOnce("ya29.expired-token")
      .mockResolvedValueOnce("ya29.refreshed-token");
    const fetchFn = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(new Response("unauthorized", { status: 401 }))
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ files: [] }), { status: 200 }),
      );

    const client = new GoogleDriveAppDataClient({
      authBridge: makeAuthBridge({ getCachedSession, getValidAccessToken }),
      fetchFn,
    });

    expect(await client.listBackups()).toEqual([]);
    expect(getValidAccessToken).toHaveBeenNthCalledWith(2, {
      forceRefresh: true,
      failedToken: "ya29.expired-token",
    });

    // 初回トークン取得直後に hasAppDataScope=false となった場合は通信前に SCOPE_REQUIRED
    const initialLostScopeFetch = vi.fn();
    const initialLostScopeClient = new GoogleDriveAppDataClient({
      authBridge: makeAuthBridge({
        getCachedSession: vi
          .fn()
          .mockReturnValueOnce(makeSession())
          .mockReturnValueOnce(makeSession({ hasAppDataScope: false })),
      }),
      fetchFn: initialLostScopeFetch,
    });
    await expect(initialLostScopeClient.listBackups()).rejects.toMatchObject({
      code: "SCOPE_REQUIRED",
    });
    expect(initialLostScopeFetch).not.toHaveBeenCalled();

    // 再取得後 hasAppDataScope=false の場合は SCOPE_REQUIRED で停止
    const lostScopeClient = new GoogleDriveAppDataClient({
      authBridge: makeAuthBridge({
        getCachedSession: vi
          .fn()
          .mockReturnValueOnce(makeSession())
          .mockReturnValueOnce(makeSession())
          .mockReturnValueOnce(makeSession({ hasAppDataScope: false })),
      }),
      fetchFn: vi.fn().mockResolvedValueOnce(new Response("", { status: 401 })),
    });
    await expect(lostScopeClient.listBackups()).rejects.toMatchObject({
      code: "SCOPE_REQUIRED",
    });

    // 再取得後 session=null の場合は UNAUTHORIZED で停止
    const lostSessionClient = new GoogleDriveAppDataClient({
      authBridge: makeAuthBridge({
        getCachedSession: vi
          .fn()
          .mockReturnValueOnce(makeSession())
          .mockReturnValueOnce(makeSession())
          .mockReturnValueOnce(null),
        getSession: vi.fn().mockResolvedValue(null),
      }),
      fetchFn: vi.fn().mockResolvedValueOnce(new Response("", { status: 401 })),
    });
    await expect(lostSessionClient.listBackups()).rejects.toMatchObject({
      code: "UNAUTHORIZED",
    });

    // リトライ後も 401 なら UNAUTHORIZED
    const double401Client = new GoogleDriveAppDataClient({
      authBridge: makeAuthBridge(),
      fetchFn: vi
        .fn()
        .mockResolvedValueOnce(new Response("", { status: 401 }))
        .mockResolvedValueOnce(new Response("", { status: 401 })),
    });
    await expect(double401Client.listBackups()).rejects.toMatchObject({
      code: "UNAUTHORIZED",
    });

    // GoogleAuthError マッピング
    const cancelClient = new GoogleDriveAppDataClient({
      authBridge: makeAuthBridge({
        getValidAccessToken: vi
          .fn()
          .mockRejectedValue(new GoogleAuthError("AUTH_CANCELLED", "cancel")),
      }),
      fetchFn: vi.fn(),
    });
    await expect(cancelClient.listBackups()).rejects.toMatchObject({
      code: "AUTH_CANCELLED",
    });

    const netAuthClient = new GoogleDriveAppDataClient({
      authBridge: makeAuthBridge({
        getValidAccessToken: vi
          .fn()
          .mockRejectedValue(new GoogleAuthError("AUTH_NETWORK_ERROR", "net")),
      }),
      fetchFn: vi.fn(),
    });
    await expect(netAuthClient.listBackups()).rejects.toMatchObject({
      code: "NETWORK_ERROR",
    });

    const reqAuthClient = new GoogleDriveAppDataClient({
      authBridge: makeAuthBridge({
        getValidAccessToken: vi
          .fn()
          .mockRejectedValue(new Error("unexpected auth error")),
      }),
      fetchFn: vi.fn(),
    });
    await expect(reqAuthClient.listBackups()).rejects.toMatchObject({
      code: "UNAUTHORIZED",
    });
  });

  it("403・429・5xxのエラー分類と指数バックオフリトライおよび診断ログ非機密性を保証すること (AC-BK-06, AC-BK-10)", async () => {
    const logger = createDiagnosticLogger(50);
    const sleepFn = vi.fn().mockResolvedValue(undefined);

    // 403 insufficientPermissions -> SCOPE_REQUIRED (リトライなし)
    const scopeFetch = vi.fn().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          error: {
            message: "Request had insufficient authentication scopes.",
            errors: [{ reason: "insufficientPermissions" }],
          },
        }),
        { status: 403 },
      ),
    );
    await expect(
      new GoogleDriveAppDataClient({
        authBridge: makeAuthBridge(),
        fetchFn: scopeFetch,
        logger,
        sleepFn,
      }).listBackups(),
    ).rejects.toMatchObject({ code: "SCOPE_REQUIRED" });
    expect(scopeFetch).toHaveBeenCalledTimes(1);
    expect(sleepFn).not.toHaveBeenCalled();

    // 403 その他 -> FORBIDDEN (リトライなし)
    const forbiddenFetch = vi
      .fn()
      .mockResolvedValueOnce(new Response("forbidden", { status: 403 }));
    await expect(
      new GoogleDriveAppDataClient({
        authBridge: makeAuthBridge(),
        fetchFn: forbiddenFetch,
        logger,
        sleepFn,
      }).listBackups(),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(forbiddenFetch).toHaveBeenCalledTimes(1);

    // 429 -> 500 -> 1000 -> 2000 指数バックオフで最大 3 回リトライして失敗
    const retryFetch = vi
      .fn()
      .mockResolvedValueOnce(new Response("", { status: 429 }))
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            error: { errors: [{ reason: "rateLimitExceeded" }] },
          }),
          { status: 403 },
        ),
      )
      .mockResolvedValueOnce(new Response("", { status: 503 }))
      .mockResolvedValueOnce(new Response("", { status: 500 }));
    await expect(
      new GoogleDriveAppDataClient({
        authBridge: makeAuthBridge(),
        fetchFn: retryFetch,
        logger,
        sleepFn,
      }).listBackups(),
    ).rejects.toMatchObject({ code: "NETWORK_ERROR" });
    expect(retryFetch).toHaveBeenCalledTimes(4);
    expect(sleepFn.mock.calls.map((c) => c[0])).toEqual([500, 1000, 2000]);

    // 404 (listBackups) -> NOT_FOUND
    await expect(
      new GoogleDriveAppDataClient({
        authBridge: makeAuthBridge(),
        fetchFn: vi
          .fn()
          .mockResolvedValueOnce(new Response("", { status: 404 })),
        logger,
      }).listBackups(),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });

    // 400 -> NETWORK_ERROR (非リトライ)
    await expect(
      new GoogleDriveAppDataClient({
        authBridge: makeAuthBridge(),
        fetchFn: vi
          .fn()
          .mockResolvedValueOnce(new Response("", { status: 400 })),
        logger,
      }).listBackups(),
    ).rejects.toMatchObject({ code: "NETWORK_ERROR" });

    // fetch 拒否 (ネットワーク断)
    await expect(
      new GoogleDriveAppDataClient({
        authBridge: makeAuthBridge(),
        fetchFn: vi
          .fn()
          .mockRejectedValueOnce(new TypeError("Failed to fetch")),
        logger,
      }).listBackups(),
    ).rejects.toMatchObject({ code: "NETWORK_ERROR" });

    // AbortError は非ログで再送出
    const beforeAbortCount = logger.getEntries().length;
    const controller = new AbortController();
    await expect(
      new GoogleDriveAppDataClient({
        authBridge: makeAuthBridge(),
        fetchFn: vi
          .fn()
          .mockRejectedValueOnce(new DOMException("Aborted", "AbortError")),
        logger,
      }).listBackups(controller.signal),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(logger.getEntries().length).toBe(beforeAbortCount);

    // 診断ログにトークン・作品名・シークレット有無が含まれないこと
    const report = logger.formatReport();
    expect(report).not.toContain("ya29.initial-secret-token");
    expect(report).not.toContain("isSecret");
    expect(report).not.toContain("includesSecretWings");
  });

  it("既定fetch・sleep(完了/中断)・boundary生成・非オブジェクトlist応答・JSON解析中Abort・不正exLibrisTypeを適切に扱うこと", async () => {
    vi.useFakeTimers();
    try {
      const globalFetchSpy = vi
        .spyOn(globalThis, "fetch")
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ files: [] }), { status: 200 }),
        )
        .mockResolvedValueOnce(
          new Response(JSON.stringify(makeDriveFileJson({ id: "u-def" })), {
            status: 200,
          }),
        )
        .mockResolvedValueOnce(new Response("", { status: 429 }))
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ files: [] }), { status: 200 }),
        )
        .mockResolvedValueOnce(new Response("", { status: 429 }));

      const defaultClient = new GoogleDriveAppDataClient({
        authBridge: makeAuthBridge(),
      });
      expect(await defaultClient.listBackups()).toEqual([]);
      expect((await defaultClient.uploadBackup(makeUploadInput())).fileId).toBe(
        "u-def",
      );

      // defaultSleep 正常完了による 429 リトライ成功 (signal あり)
      const activeSignal = new AbortController().signal;
      const retryPromise = defaultClient.listBackups(activeSignal);
      await vi.advanceTimersByTimeAsync(500);
      expect(await retryPromise).toEqual([]);

      // defaultSleep 中の AbortSignal 発火
      const sleepAbort = new AbortController();
      const abortRetryPromise = defaultClient.listBackups(sleepAbort.signal);
      abortRetryPromise.catch(() => undefined);
      await vi.advanceTimersByTimeAsync(100);
      sleepAbort.abort();
      await expect(abortRetryPromise).rejects.toMatchObject({
        name: "AbortError",
      });

      // 非オブジェクト list 応答 / 非 string size / unsafe integer size / 非 backup exLibrisType / tie-break 全分岐
      const weirdClient = new GoogleDriveAppDataClient({
        authBridge: makeAuthBridge(),
        fetchFn: vi
          .fn()
          .mockResolvedValueOnce(
            new Response(JSON.stringify("not-object"), { status: 200 }),
          )
          .mockResolvedValueOnce(
            new Response(JSON.stringify({ id: "x", appProperties: {} }), {
              status: 200,
            }),
          )
          .mockResolvedValueOnce(
            new Response(
              JSON.stringify(makeDriveFileJson({ id: "num-size", size: 123 })),
              { status: 200 },
            ),
          )
          .mockResolvedValueOnce(
            new Response(
              JSON.stringify(
                makeDriveFileJson({
                  id: "unsafe-size",
                  size: "99999999999999999999",
                }),
              ),
              { status: 200 },
            ),
          )
          .mockResolvedValueOnce(
            new Response(
              JSON.stringify({
                files: [
                  makeDriveFileJson({
                    id: "dup-a",
                    appProperties: {
                      ...(makeDriveFileJson().appProperties as Record<
                        string,
                        string
                      >),
                      createdAt: "100",
                    },
                  }),
                  makeDriveFileJson({
                    id: "dup-b",
                    appProperties: {
                      ...(makeDriveFileJson().appProperties as Record<
                        string,
                        string
                      >),
                      createdAt: "100",
                    },
                  }),
                  makeDriveFileJson({
                    id: "dup-a",
                    appProperties: {
                      ...(makeDriveFileJson().appProperties as Record<
                        string,
                        string
                      >),
                      createdAt: "100",
                    },
                  }),
                ],
              }),
              { status: 200 },
            ),
          ),
      });
      await expect(weirdClient.listBackups()).rejects.toMatchObject({
        code: "NETWORK_ERROR",
      });
      await expect(
        weirdClient.uploadBackup(makeUploadInput()),
      ).rejects.toMatchObject({ code: "NETWORK_ERROR" });
      await expect(
        weirdClient.uploadBackup(makeUploadInput()),
      ).rejects.toMatchObject({ code: "NETWORK_ERROR" });
      await expect(
        weirdClient.uploadBackup(makeUploadInput()),
      ).rejects.toMatchObject({ code: "NETWORK_ERROR" });
      expect((await weirdClient.listBackups()).map((b) => b.fileId)).toEqual([
        "dup-b",
        "dup-a",
        "dup-a",
      ]);

      // response.json() 中の AbortError 再送出 (成功応答 & エラー応答)
      const abortResponse = {
        ok: true,
        status: 200,
        body: null,
        json: vi
          .fn()
          .mockRejectedValue(new DOMException("Aborted", "AbortError")),
      } as unknown as Response;
      const abortErrorResponse = {
        ok: false,
        status: 500,
        body: null,
        json: vi
          .fn()
          .mockRejectedValue(new DOMException("Aborted", "AbortError")),
      } as unknown as Response;
      const abortJsonClient = new GoogleDriveAppDataClient({
        authBridge: makeAuthBridge(),
        fetchFn: vi
          .fn()
          .mockResolvedValueOnce(abortResponse)
          .mockResolvedValueOnce(abortErrorResponse),
      });
      await expect(abortJsonClient.listBackups()).rejects.toMatchObject({
        name: "AbortError",
      });
      await expect(abortJsonClient.listBackups()).rejects.toMatchObject({
        name: "AbortError",
      });

      expect(globalFetchSpy).toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("downloadBackupが?alt=media取得・URLエンコード・404→NOT_FOUND・Content-Length/ストリーム逐次20MiB上限遮断・body===nullフォールバックを満たすこと (AC-BK-06)", async () => {
    const cancelSpy = vi.fn().mockResolvedValue(undefined);
    const overflowContentLengthStream = new ReadableStream<Uint8Array>({
      start() {},
      cancel: cancelSpy,
    });
    const unsafeIntCancelSpy = vi.fn().mockResolvedValue(undefined);
    const unsafeIntContentLengthStream = new ReadableStream<Uint8Array>({
      start() {},
      cancel: unsafeIntCancelSpy,
    });
    const streamCancelSpy = vi.fn().mockResolvedValue(undefined);
    const chunkA = new Uint8Array([1, 2, 3, 4]);
    const chunkB = new Uint8Array([5, 6, 7]);
    const normalStream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(chunkA);
        controller.enqueue(chunkB);
        controller.close();
      },
    });
    let overflowChunkCount = 0;
    const overflowStream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (overflowChunkCount === 0) {
          overflowChunkCount += 1;
          controller.enqueue(new Uint8Array(BACKUP_MAX_COMPRESSED_BYTES));
        } else {
          controller.enqueue(new Uint8Array([0x01]));
        }
      },
      cancel: streamCancelSpy,
    });

    const nullBodyValid = {
      ok: true,
      status: 200,
      headers: new Headers({ "content-length": "not-an-int" }),
      body: null,
      arrayBuffer: vi
        .fn()
        .mockResolvedValue(new Uint8Array([9, 8, 7]).buffer.slice(0)),
    } as unknown as Response;

    const nullBodyOverflow = {
      ok: true,
      status: 200,
      headers: new Headers(),
      body: null,
      arrayBuffer: vi
        .fn()
        .mockResolvedValue(
          new Uint8Array(BACKUP_MAX_COMPRESSED_BYTES + 1).buffer,
        ),
    } as unknown as Response;

    const fetchFn = vi
      .fn<typeof fetch>()
      // 1. 正常マルチチャンクストリーム（Content-Length 上限以内）
      .mockResolvedValueOnce(
        new Response(normalStream, {
          status: 200,
          headers: { "content-length": "7" },
        }),
      )
      // 2. 404 Not Found -> NOT_FOUND
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            error: { message: "File not found", errors: [] },
          }),
          { status: 404 },
        ),
      )
      // 3. Content-Length 超過 -> 即キャンセル & PAYLOAD_INVALID
      .mockResolvedValueOnce(
        new Response(overflowContentLengthStream, {
          status: 200,
          headers: {
            "content-length": String(BACKUP_MAX_COMPRESSED_BYTES + 1),
          },
        }),
      )
      // 4. Content-Length 安全整数超過 -> 即キャンセル & PAYLOAD_INVALID
      .mockResolvedValueOnce(
        new Response(unsafeIntContentLengthStream, {
          status: 200,
          headers: {
            "content-length": "99999999999999999999",
          },
        }),
      )
      // 5. ストリーム逐次超過 -> reader.cancel() & PAYLOAD_INVALID
      .mockResolvedValueOnce(new Response(overflowStream, { status: 200 }))
      // 6. body === null かつ非整数 Content-Length -> arrayBuffer フォールバック成功
      .mockResolvedValueOnce(nullBodyValid)
      // 7. body === null 上限超過 -> PAYLOAD_INVALID
      .mockResolvedValueOnce(nullBodyOverflow);

    const logger = createDiagnosticLogger(20);
    const client = new GoogleDriveAppDataClient({
      authBridge: makeAuthBridge(),
      fetchFn,
      logger,
    });

    const bytes = await client.downloadBackup("file/with spaces");
    expect(bytes).toEqual(new Uint8Array([1, 2, 3, 4, 5, 6, 7]));
    expect(fetchFn).toHaveBeenNthCalledWith(
      1,
      "https://www.googleapis.com/drive/v3/files/file%2Fwith%20spaces?alt=media",
      expect.objectContaining({ method: "GET" }),
    );

    await expect(client.downloadBackup("missing-id")).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof CloudBackupError && err.code === "NOT_FOUND",
    );

    await expect(client.downloadBackup("too-big-header")).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof CloudBackupError && err.code === "PAYLOAD_INVALID",
    );
    expect(cancelSpy).toHaveBeenCalledTimes(1);

    await expect(client.downloadBackup("unsafe-int-header")).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof CloudBackupError && err.code === "PAYLOAD_INVALID",
    );
    expect(unsafeIntCancelSpy).toHaveBeenCalledTimes(1);

    await expect(client.downloadBackup("too-big-stream")).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof CloudBackupError && err.code === "PAYLOAD_INVALID",
    );
    expect(streamCancelSpy).toHaveBeenCalledTimes(1);

    expect(await client.downloadBackup("null-body-ok")).toEqual(
      new Uint8Array([9, 8, 7]),
    );
    await expect(client.downloadBackup("null-body-big")).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof CloudBackupError && err.code === "PAYLOAD_INVALID",
    );
  });

  it("downloadBackupが401更新1回リトライ・403 SCOPE_REQUIRED非リトライ・429/5xxバックオフ・AbortError非ログ再送出・通信障害ラップを行うこと (AC-BK-06)", async () => {
    const logger = createDiagnosticLogger(50);
    const authBridge = makeAuthBridge({
      getValidAccessToken: vi
        .fn()
        .mockResolvedValueOnce("ya29.old-token")
        .mockResolvedValueOnce("ya29.refreshed-token")
        .mockResolvedValue("ya29.refreshed-token"),
    });
    const sleepFn = vi.fn().mockResolvedValue(undefined);

    const streamErrorReader = new ReadableStream<Uint8Array>({
      pull() {
        throw new Error("socket closed");
      },
    });
    const streamAbortCancel = vi.fn().mockResolvedValue(undefined);
    const streamAbortReader = new ReadableStream<Uint8Array>({
      pull() {
        throw new DOMException("Aborted", "AbortError");
      },
      cancel: streamAbortCancel,
    });
    const nullBodyAbort = {
      ok: true,
      status: 200,
      headers: new Headers(),
      body: null,
      arrayBuffer: vi
        .fn()
        .mockRejectedValue(new DOMException("Aborted", "AbortError")),
    } as unknown as Response;
    const nullBodyErr = {
      ok: true,
      status: 200,
      headers: new Headers(),
      body: null,
      arrayBuffer: vi.fn().mockRejectedValue(new Error("read error")),
    } as unknown as Response;

    const fetchFn = vi
      .fn<typeof fetch>()
      // 401 -> refresh -> 200
      .mockResolvedValueOnce(new Response("", { status: 401 }))
      .mockResolvedValueOnce(
        new Response(new Uint8Array([42]), { status: 200 }),
      )
      // 403 insufficientPermissions -> SCOPE_REQUIRED 非リトライ
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            error: {
              message: "Insufficient permissions",
              errors: [{ reason: "insufficientPermissions" }],
            },
          }),
          { status: 403 },
        ),
      )
      // 429 -> 500 -> 200
      .mockResolvedValueOnce(new Response("", { status: 429 }))
      .mockResolvedValueOnce(new Response("", { status: 500 }))
      .mockResolvedValueOnce(
        new Response(new Uint8Array([77]), { status: 200 }),
      )
      // stream error -> NETWORK_ERROR
      .mockResolvedValueOnce(new Response(streamErrorReader, { status: 200 }))
      // stream AbortError -> rethrow
      .mockResolvedValueOnce(new Response(streamAbortReader, { status: 200 }))
      // body===null AbortError -> rethrow
      .mockResolvedValueOnce(nullBodyAbort)
      // body===null Error -> NETWORK_ERROR
      .mockResolvedValueOnce(nullBodyErr);

    const client = new GoogleDriveAppDataClient({
      authBridge,
      fetchFn,
      logger,
      sleepFn,
    });

    expect(await client.downloadBackup("bk-retry")).toEqual(
      new Uint8Array([42]),
    );
    expect(authBridge.getValidAccessToken).toHaveBeenNthCalledWith(2, {
      forceRefresh: true,
      failedToken: "ya29.old-token",
    });

    await expect(client.downloadBackup("bk-scope")).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof CloudBackupError && err.code === "SCOPE_REQUIRED",
    );
    expect(sleepFn).not.toHaveBeenCalled();

    expect(await client.downloadBackup("bk-backoff")).toEqual(
      new Uint8Array([77]),
    );
    expect(sleepFn).toHaveBeenNthCalledWith(1, 500, undefined);
    expect(sleepFn).toHaveBeenNthCalledWith(2, 1000, undefined);

    const warnErrorBeforeStream = logger.getEntries().length;
    await expect(client.downloadBackup("bk-stream-err")).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof CloudBackupError && err.code === "NETWORK_ERROR",
    );
    expect(logger.getEntries().length).toBeGreaterThan(warnErrorBeforeStream);

    const logCountBeforeAbort = logger.getEntries().length;
    await expect(
      client.downloadBackup("bk-stream-abort"),
    ).rejects.toMatchObject({ name: "AbortError" });
    await expect(
      client.downloadBackup("bk-null-body-abort"),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(logger.getEntries().length).toBe(logCountBeforeAbort);

    await expect(client.downloadBackup("bk-null-body-err")).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof CloudBackupError && err.code === "NETWORK_ERROR",
    );

    // 事前 Abort 済み signal
    const preAborted = new AbortController();
    preAborted.abort();
    await expect(
      client.downloadBackup("bk-pre-abort", preAborted.signal),
    ).rejects.toMatchObject({ name: "AbortError" });

    // ログに Bearer トークンが一切出力されないこと
    expect(JSON.stringify(logger.getEntries())).not.toMatch(/ya29\./);
  });

  it("キャッシュ未保持時にgetSession()がrejectした場合もCloudBackupErrorへ正規化し通信しないこと (AC-BK-06, R1-18)", async () => {
    const fetchFn = vi.fn<typeof fetch>();
    const cases: readonly {
      readonly error: unknown;
      readonly expectedCode: string;
    }[] = [
      {
        error: new GoogleAuthError("AUTH_NETWORK_ERROR", "network down"),
        expectedCode: "NETWORK_ERROR",
      },
      {
        error: new GoogleAuthError("AUTH_CANCELLED", "cancelled"),
        expectedCode: "AUTH_CANCELLED",
      },
      {
        error: new Error("unexpected getSession failure"),
        expectedCode: "UNAUTHORIZED",
      },
    ];

    for (const testCase of cases) {
      const client = new GoogleDriveAppDataClient({
        authBridge: makeAuthBridge({
          getCachedSession: vi.fn().mockReturnValue(null),
          getSession: vi.fn().mockRejectedValue(testCase.error),
        }),
        fetchFn,
      });

      await expect(client.listBackups()).rejects.toSatisfy(
        (err: unknown) =>
          err instanceof CloudBackupError &&
          err.code === testCase.expectedCode &&
          err.cause === testCase.error,
      );
    }
    expect(fetchFn).not.toHaveBeenCalled();
  });
});
