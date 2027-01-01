import { afterEach, describe, expect, it, vi } from "vitest";
import { GoogleAuthError } from "../../bridges/oauth/googleAuthErrors";
import type {
  GoogleAuthBridge,
  GoogleAuthSession,
} from "../../bridges/oauth/types";
import { createDiagnosticLogger } from "../../diagnostics/diagnosticLogger";
import { CloudBackupError } from "./cloudBackupErrors";
import { COVER_PACK_HARD_MAX_BYTES } from "./coverPackFormat";
import type {
  UploadCoverManifestFileInput,
  UploadCoverPackFileInput,
} from "./coverPackTypes";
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

  it("listBackupsがexLibrisType='backup'クエリ条件を付与して表紙ファイルと完全分離すること (AC-BK-06)", async () => {
    const fetchFn = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ files: [] }), { status: 200 }),
      );
    const client = new GoogleDriveAppDataClient({
      authBridge: makeAuthBridge(),
      fetchFn,
    });

    await client.listBackups();
    const calledUrl = String(fetchFn.mock.calls[0]?.[0] ?? "");
    expect(calledUrl).toContain(
      "q=trashed%3Dfalse%20and%20appProperties%20has%20%7B%20key%3D'exLibrisType'%20and%20value%3D'backup'%20%7D",
    );
  });

  it("listCoverFilesが種別・バケット別クエリ分離・ページング上限・破損個別スキップ・タイムスタンプ降順ソートを行うこと (AC-BK-06, AC-BK-10)", async () => {
    const logger = createDiagnosticLogger(30);
    const manifestJson = (overrides: Record<string, unknown> = {}) => ({
      id: "cm-1",
      name: "ex-libris-cover-manifest-b0-3000-abcd1234.json.gz",
      size: "512",
      appProperties: {
        exLibrisType: "cover-manifest",
        schemaVersion: "1",
        bucket: "b0",
        updatedAt: "3000",
        entryCount: "40",
        packCount: "2",
        totalPackBytes: "2048000",
        contentHash: HASH_A,
      },
      ...overrides,
    });
    const packJson = (overrides: Record<string, unknown> = {}) => ({
      id: "cp-1",
      name: "ex-libris-cover-pack-b0-rep-p1.bin",
      size: "1024000",
      appProperties: {
        exLibrisType: "cover-pack",
        schemaVersion: "1",
        bucket: "b0",
        tier: "rep",
        packId: "p1",
        createdAt: "3000",
        entryCount: "20",
        sha256: HASH_B,
      },
      ...overrides,
    });

    const fetchFn = vi
      .fn<typeof fetch>()
      // 1. フィルタなし（2ページ）
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            nextPageToken: "cp-page-2",
            files: [
              null,
              {
                id: "backup-ignore",
                name: "b.gz",
                appProperties: { exLibrisType: "backup" },
              },
              manifestJson({ id: "cm-corrupt", size: "bad" }),
              packJson({
                id: "cp-corrupt",
                appProperties: {
                  ...(packJson().appProperties as Record<string, string>),
                  tier: "invalid-tier",
                },
              }),
              manifestJson({ id: "cm-1" }),
            ],
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            files: [
              packJson({ id: "cp-2" }),
              packJson({ id: "cm-0" }),
              packJson({ id: "cp-2" }),
              packJson({
                id: "cp-0",
                appProperties: {
                  ...(packJson().appProperties as Record<string, string>),
                  createdAt: "1000",
                  bucket: "b1",
                },
              }),
            ],
          }),
          { status: 200 },
        ),
      )
      // 2. type=cover-manifest, bucket=b1
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            files: [
              manifestJson({ id: "cm-b0-mismatch" }),
              packJson({ id: "cp-type-mismatch" }),
              manifestJson({
                id: "cm-b1",
                appProperties: {
                  ...(manifestJson().appProperties as Record<string, string>),
                  bucket: "b1",
                },
              }),
            ],
          }),
          { status: 200 },
        ),
      )
      // 3. type=cover-pack のみ
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ files: [packJson({ id: "cp-only" })] }), {
          status: 200,
        }),
      )
      // 4. 非オブジェクト応答 -> NETWORK_ERROR
      .mockResolvedValueOnce(
        new Response(JSON.stringify("not-object"), { status: 200 }),
      )
      // 5. files 非配列 -> []
      .mockResolvedValueOnce(new Response(JSON.stringify({}), { status: 200 }));

    const client = new GoogleDriveAppDataClient({
      authBridge: makeAuthBridge(),
      fetchFn,
      logger,
    });

    const all = await client.listCoverFiles();
    expect(all.map((f) => f.fileId)).toEqual([
      "cp-2",
      "cp-2",
      "cm-1",
      "cm-0",
      "cp-0",
    ]);
    expect(all[0]).toMatchObject({
      type: "cover-pack",
      fileId: "cp-2",
      bucket: "b0",
      tier: "rep",
      packId: "p1",
      createdAt: 3000,
      byteSize: 1024000,
      entryCount: 20,
      sha256: HASH_B,
    });
    expect(all[2]).toMatchObject({
      type: "cover-manifest",
      fileId: "cm-1",
      bucket: "b0",
      updatedAt: 3000,
      entryCount: 40,
      packCount: 2,
      totalPackBytes: 2048000,
      contentHash: HASH_A,
    });

    const allUrl = String(fetchFn.mock.calls[0]?.[0] ?? "");
    expect(decodeURIComponent(allUrl)).toContain(
      "q=trashed=false and (appProperties has { key='exLibrisType' and value='cover-manifest' } or appProperties has { key='exLibrisType' and value='cover-pack' })",
    );
    expect(String(fetchFn.mock.calls[1]?.[0] ?? "")).toContain(
      "pageToken=cp-page-2",
    );

    const warns = logger.getEntries().filter((e) => e.level === "warn");
    expect(warns).toHaveLength(2);
    expect(JSON.stringify(warns)).not.toMatch(
      /b0|b1|cm-corrupt|cp-corrupt|secret/i,
    );

    const filtered = await client.listCoverFiles({
      type: "cover-manifest",
      bucket: "b1",
    });
    expect(filtered.map((f) => f.fileId)).toEqual(["cm-b1"]);
    const filteredUrl = decodeURIComponent(
      String(fetchFn.mock.calls[2]?.[0] ?? ""),
    );
    expect(filteredUrl).toContain(
      "q=trashed=false and appProperties has { key='exLibrisType' and value='cover-manifest' } and appProperties has { key='bucket' and value='b1' }",
    );

    const packOnly = await client.listCoverFiles({ type: "cover-pack" });
    expect(packOnly.map((f) => f.fileId)).toEqual(["cp-only"]);
    expect(
      decodeURIComponent(String(fetchFn.mock.calls[3]?.[0] ?? "")),
    ).toContain(
      "q=trashed=false and appProperties has { key='exLibrisType' and value='cover-pack' }",
    );

    await expect(client.listCoverFiles()).rejects.toMatchObject({
      code: "NETWORK_ERROR",
    });
    expect(await client.listCoverFiles()).toEqual([]);

    // maxCoverListPages 上限でページングが打ち切られること
    const infiniteFetch = vi.fn<typeof fetch>().mockImplementation(
      async () =>
        new Response(
          JSON.stringify({
            nextPageToken: "next",
            files: [packJson({ id: "p-inf" })],
          }),
          { status: 200 },
        ),
    );
    const pagedClient = new GoogleDriveAppDataClient({
      authBridge: makeAuthBridge(),
      fetchFn: infiniteFetch,
      maxCoverListPages: 2,
    });
    expect(await pagedClient.listCoverFiles()).toHaveLength(2);
    expect(infiniteFetch).toHaveBeenCalledTimes(2);
  });

  it("uploadCoverFileがcover-manifest(20MiB上限)およびcover-pack(5MiB上限)をバイナリ安全multipart/relatedと非機密8キーappPropertiesで送信すること (AC-BK-06, AC-BK-10)", async () => {
    const logger = createDiagnosticLogger(20);
    const manifestInput: UploadCoverManifestFileInput = {
      type: "cover-manifest",
      fileName: "ex-libris-cover-manifest-b1-5000-11223344.json.gz",
      bytes: new Uint8Array([0x1f, 0x8b, 0x08, 0x00, 0xfe, 0xff]),
      schemaVersion: 1,
      bucket: "b1",
      updatedAt: 5000,
      entryCount: 12,
      packCount: 1,
      totalPackBytes: 65536,
      contentHash: HASH_A,
    };
    const packInput: UploadCoverPackFileInput = {
      type: "cover-pack",
      fileName: "ex-libris-cover-pack-b0-rep-pack001.bin",
      bytes: new Uint8Array([0x45, 0x4c, 0x43, 0x50, 0x00, 0x01, 0x80, 0xff]),
      schemaVersion: 1,
      bucket: "b0",
      tier: "rep",
      packId: "pack001",
      createdAt: 6000,
      entryCount: 12,
      sha256: HASH_B,
    };

    const fetchFn = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            id: "uploaded-manifest-1",
            name: manifestInput.fileName,
            size: String(manifestInput.bytes.byteLength),
            appProperties: {
              exLibrisType: "cover-manifest",
              schemaVersion: "1",
              bucket: "b1",
              updatedAt: "5000",
              entryCount: "12",
              packCount: "1",
              totalPackBytes: "65536",
              contentHash: HASH_A,
            },
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            id: "uploaded-pack-1",
            name: packInput.fileName,
            size: String(packInput.bytes.byteLength),
            appProperties: {
              exLibrisType: "cover-pack",
              schemaVersion: "1",
              bucket: "b0",
              tier: "rep",
              packId: "pack001",
              createdAt: "6000",
              entryCount: "12",
              sha256: HASH_B,
            },
          }),
          { status: 200 },
        ),
      )
      // 応答メタ種別不一致・appProperties欠落・非表紙種別・不正manifest contentHash -> NETWORK_ERROR
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            id: "wrong-type",
            name: packInput.fileName,
            size: "8",
            appProperties: {
              exLibrisType: "cover-manifest",
              schemaVersion: "1",
              bucket: "b0",
              updatedAt: "6000",
              entryCount: "1",
              packCount: "1",
              totalPackBytes: "8",
              contentHash: HASH_A,
            },
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ id: "no-props" }), { status: 200 }),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            id: "backup-type",
            name: "b.gz",
            size: "8",
            appProperties: { exLibrisType: "backup" },
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            id: "bad-manifest-hash",
            name: manifestInput.fileName,
            size: "6",
            appProperties: {
              exLibrisType: "cover-manifest",
              schemaVersion: "1",
              bucket: "b1",
              updatedAt: "5000",
              entryCount: "1",
              packCount: "1",
              totalPackBytes: "10",
              contentHash: "not-a-hash",
            },
          }),
          { status: 200 },
        ),
      );

    const client = new GoogleDriveAppDataClient({
      authBridge: makeAuthBridge(),
      fetchFn,
      logger,
      boundaryGenerator: () => "cover-boundary",
    });

    const uploadedManifest = await client.uploadCoverFile(manifestInput);
    expect(uploadedManifest).toMatchObject({
      type: "cover-manifest",
      fileId: "uploaded-manifest-1",
      bucket: "b1",
      packCount: 1,
    });

    const manifestBody = fetchFn.mock.calls[0]?.[1]?.body as Uint8Array;
    expect(findSubarray(manifestBody, manifestInput.bytes)).toBeGreaterThan(0);
    const manifestText = new TextDecoder("latin1").decode(manifestBody);
    expect(manifestText).toContain("Content-Type: application/gzip\r\n\r\n");
    expect(manifestText.toLowerCase()).not.toContain("secret");

    const uploadedPack = await client.uploadCoverFile(packInput);
    expect(uploadedPack).toMatchObject({
      type: "cover-pack",
      fileId: "uploaded-pack-1",
      bucket: "b0",
      tier: "rep",
      packId: "pack001",
    });

    const packBody = fetchFn.mock.calls[1]?.[1]?.body as Uint8Array;
    expect(findSubarray(packBody, packInput.bytes)).toBeGreaterThan(0);
    const packText = new TextDecoder("latin1").decode(packBody);
    expect(packText).toContain(
      "Content-Type: application/octet-stream\r\n\r\n",
    );
    const packJsonStart = packText.indexOf("{");
    const packJsonEnd = packText.indexOf(
      "\r\n--cover-boundary\r\nContent-Type: application/octet-stream",
    );
    const packMetaPart = JSON.parse(
      packText.slice(packJsonStart, packJsonEnd),
    ) as {
      parents: string[];
      mimeType: string;
      appProperties: Record<string, string>;
    };
    expect(packMetaPart.parents).toEqual(["appDataFolder"]);
    expect(packMetaPart.mimeType).toBe("application/octet-stream");
    expect(Object.keys(packMetaPart.appProperties).sort()).toEqual([
      "bucket",
      "createdAt",
      "entryCount",
      "exLibrisType",
      "packId",
      "schemaVersion",
      "sha256",
      "tier",
    ]);

    // 送信前サイズ上限ガード（cover-pack > 5 MiB, cover-manifest > 20 MiB）
    await expect(
      client.uploadCoverFile({
        ...packInput,
        bytes: new Uint8Array(COVER_PACK_HARD_MAX_BYTES + 1),
      }),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof CloudBackupError && err.code === "PAYLOAD_INVALID",
    );
    await expect(
      client.uploadCoverFile({
        ...manifestInput,
        bytes: new Uint8Array(BACKUP_MAX_COMPRESSED_BYTES + 1),
      }),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof CloudBackupError && err.code === "PAYLOAD_INVALID",
    );
    expect(fetchFn).toHaveBeenCalledTimes(2);

    // 応答メタ種別不一致・欠落・不正種別・不正マニフェストハッシュ -> NETWORK_ERROR
    await expect(client.uploadCoverFile(packInput)).rejects.toMatchObject({
      code: "NETWORK_ERROR",
    });
    await expect(client.uploadCoverFile(packInput)).rejects.toMatchObject({
      code: "NETWORK_ERROR",
    });
    await expect(client.uploadCoverFile(packInput)).rejects.toMatchObject({
      code: "NETWORK_ERROR",
    });
    await expect(client.uploadCoverFile(manifestInput)).rejects.toMatchObject({
      code: "NETWORK_ERROR",
    });
  });

  it("downloadCoverFileとdeleteCoverFileが逐次maxBytes上限遮断・404 NOT_FOUND/冪等削除・AbortSignalを満たすこと (AC-BK-06)", async () => {
    const cancelSpy = vi.fn().mockResolvedValue(undefined);
    let pullCount = 0;
    const overflowStream = new ReadableStream<Uint8Array>({
      pull(controller) {
        pullCount += 1;
        controller.enqueue(new Uint8Array([1, 2, 3]));
        if (pullCount >= 3) {
          controller.close();
        }
      },
      cancel: cancelSpy,
    });

    const fetchFn = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        new Response(new Uint8Array([0x45, 0x4c, 0x43, 0x50]), {
          status: 200,
          headers: { "content-length": "4" },
        }),
      )
      .mockResolvedValueOnce(new Response(overflowStream, { status: 200 }))
      .mockResolvedValueOnce(new Response("", { status: 404 }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
      .mockResolvedValueOnce(new Response(null, { status: 404 }));

    const client = new GoogleDriveAppDataClient({
      authBridge: makeAuthBridge(),
      fetchFn,
    });

    // 不正な maxBytes は通信前に PAYLOAD_INVALID
    await expect(
      client.downloadCoverFile("cf-1", { maxBytes: 0 }),
    ).rejects.toMatchObject({ code: "PAYLOAD_INVALID" });
    await expect(
      client.downloadCoverFile("cf-1", { maxBytes: 1.5 }),
    ).rejects.toMatchObject({ code: "PAYLOAD_INVALID" });
    expect(fetchFn).not.toHaveBeenCalled();

    expect(await client.downloadCoverFile("cf/1", { maxBytes: 16 })).toEqual(
      new Uint8Array([0x45, 0x4c, 0x43, 0x50]),
    );
    expect(fetchFn.mock.calls[0]?.[0]).toBe(
      "https://www.googleapis.com/drive/v3/files/cf%2F1?alt=media",
    );

    // maxBytes=5 をストリーム逐次超過 -> reader.cancel() & PAYLOAD_INVALID
    await expect(
      client.downloadCoverFile("cf-overflow", { maxBytes: 5 }),
    ).rejects.toMatchObject({ code: "PAYLOAD_INVALID" });
    expect(cancelSpy).toHaveBeenCalledTimes(1);

    // 404 -> NOT_FOUND
    await expect(
      client.downloadCoverFile("cf-missing", { maxBytes: 1024 }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });

    // deleteCoverFile: 204 & 404 冪等成功
    await expect(client.deleteCoverFile("cf/del")).resolves.toBeUndefined();
    await expect(client.deleteCoverFile("cf/404")).resolves.toBeUndefined();
    expect(fetchFn.mock.calls[3]?.[0]).toBe(
      "https://www.googleapis.com/drive/v3/files/cf%2Fdel",
    );
    expect(fetchFn.mock.calls[3]?.[1]?.method).toBe("DELETE");
  });
});
