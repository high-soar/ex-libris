import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { gunzipSync } from "fflate";
import type { MockAppBridge } from "../../src/bridges/app/mockAppBridge";
import { serializeSmartFilterJson } from "../../src/shared/bookshelf/collectionFilterCodec";
import type {
  CloudBackupMetadata,
  CloudBackupPayloadV1,
} from "../../src/providers/sync/types";
import type {
  BookmarkRecord,
  CollectionRecord,
  DriveSyncRootRecord,
  ReadingProgressRecord,
  SeriesCollectionRecord,
  SeriesRecord,
  VolumeRecord,
} from "../../src/storage/types";
import {
  buildSyntheticThreePageArchive,
  enterWingFromEntrance,
  quickReadFromShelfTile,
  readSyncMetaValue,
  resetTestDatabase,
  trackPageErrors,
  waitForServicesReady,
} from "./helpers";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Authorization, Range",
  "Access-Control-Expose-Headers":
    "Content-Range, Content-Length, Accept-Ranges",
};

interface SeedDriveFileSpec {
  readonly id: string;
  readonly name: string;
  readonly parents: readonly string[];
  readonly size: number;
  readonly md5Checksum: string;
  readonly modifiedTime: number;
}

interface InspectableVolumeRow {
  readonly id: string;
  readonly seriesId: string;
  readonly volumeNumber: number | null;
  readonly volumeLabel: string;
  readonly rawFileName: string;
  readonly driveFileId: string;
  readonly parentFolderId: string | null;
  readonly rootFolderId: string;
  readonly fileSize: number;
  readonly md5Checksum: string | null;
  readonly driveModifiedTime: number;
  readonly hasCoverBlob: boolean;
  readonly coverStatus: VolumeRecord["coverStatus"];
  readonly coverCropMode: VolumeRecord["coverCropMode"];
  readonly coverPageIndex: number;
  readonly coverUpdatedAt: number | null;
  readonly isTrashed: 0 | 1;
  readonly addedAt: number;
  readonly updatedAt: number;
}

interface ExLibrisBusinessDbSnapshot {
  readonly driveSyncRoots: readonly DriveSyncRootRecord[];
  readonly series: readonly SeriesRecord[];
  readonly volumes: readonly InspectableVolumeRow[];
  readonly readingProgress: readonly ReadingProgressRecord[];
  readonly bookmarks: readonly BookmarkRecord[];
  readonly collections: readonly CollectionRecord[];
  readonly seriesCollections: readonly SeriesCollectionRecord[];
}

interface StoredMockBackupSnapshot {
  readonly metadata: CloudBackupMetadata;
  readonly gzipBytes: number[];
}

function parseRangeHeader(
  rangeHeader: string | null,
  totalLength: number,
): { readonly start: number; readonly end: number } | null {
  if (!rangeHeader) {
    return null;
  }
  const match = /^bytes=(\d+)-(\d*)$/.exec(rangeHeader.trim());
  if (!match) {
    return null;
  }
  const start = Number(match[1]);
  const end = match[2] === "" ? totalLength - 1 : Number(match[2]);
  if (
    !Number.isFinite(start) ||
    !Number.isFinite(end) ||
    start < 0 ||
    end < start ||
    end >= totalLength
  ) {
    return null;
  }
  return { start, end };
}

async function installDriveMediaRangeRoute(
  context: BrowserContext,
  archivesByFileId: ReadonlyMap<string, Uint8Array>,
): Promise<void> {
  await context.route(
    "https://www.googleapis.com/drive/v3/files/**",
    async (route) => {
      const request = route.request();
      if (request.method() === "OPTIONS") {
        await route
          .fulfill({ status: 204, headers: CORS_HEADERS })
          .catch(() => {});
        return;
      }

      const parsedUrl = new URL(request.url());
      const segments = parsedUrl.pathname.split("/").filter(Boolean);
      const fileId = decodeURIComponent(segments[segments.length - 1] ?? "");
      const headers = await request.allHeaders();
      const rangeHeader = headers["range"] ?? null;

      const archive = archivesByFileId.get(fileId);
      if (!archive) {
        await route
          .fulfill({ status: 404, headers: CORS_HEADERS, body: "Not Found" })
          .catch(() => {});
        return;
      }

      const parsedRange = parseRangeHeader(rangeHeader, archive.byteLength);
      if (!parsedRange) {
        await route
          .fulfill({
            status: 416,
            headers: {
              ...CORS_HEADERS,
              "Content-Range": `bytes */${archive.byteLength}`,
            },
          })
          .catch(() => {});
        return;
      }

      const slice = archive.subarray(parsedRange.start, parsedRange.end + 1);
      await route
        .fulfill({
          status: 206,
          headers: {
            ...CORS_HEADERS,
            "Content-Type": "application/octet-stream",
            "Accept-Ranges": "bytes",
            "Content-Range": `bytes ${parsedRange.start}-${parsedRange.end}/${archive.byteLength}`,
            "Content-Length": String(slice.byteLength),
          },
          body: Buffer.from(slice),
        })
        .catch(() => {});
    },
  );
}

async function setCloudBackupAutoRun(
  page: Page,
  enabled: boolean,
): Promise<void> {
  await page.evaluate((flag) => {
    const toggle = window.__exLibrisServices?.setTestCloudBackupAutoRun;
    if (typeof toggle !== "function") {
      throw new Error(
        "window.__exLibrisServices.setTestCloudBackupAutoRun is not available",
      );
    }
    toggle(flag);
  }, enabled);
}

async function seedCleanMangaRootFiles(
  page: Page,
  files: readonly SeedDriveFileSpec[],
): Promise<void> {
  await page.evaluate((specs) => {
    const client = window.__exLibrisServices?.mockDriveSyncClient;
    if (!client) {
      throw new Error("mockDriveSyncClient is not available");
    }
    client.upsertItem(
      {
        id: "mock-file-manga-1",
        name: "[荒木飛呂彦] ジョジョの奇妙な冒険 第01巻.cbz",
        mimeType: "application/zip",
        parents: ["mock-folder-weekly"],
        size: 1024,
        md5Checksum: "md5-jojo-01",
        modifiedTime: Date.parse("2026-11-25T09:00:00.000Z"),
        trashed: true,
      },
      false,
    );
    for (const file of specs) {
      client.upsertItem(
        {
          id: file.id,
          name: file.name,
          mimeType: "application/octet-stream",
          parents: [...file.parents],
          size: file.size,
          md5Checksum: file.md5Checksum,
          modifiedTime: file.modifiedTime,
          trashed: false,
        },
        false,
      );
    }
  }, files);
}

async function waitForCloudBackupIdle(page: Page): Promise<void> {
  await page.evaluate(async () => {
    await window.__exLibrisServices?.cloudBackupScheduler?.waitForIdle();
  });
}

async function getMockBackupCallCounts(page: Page): Promise<{
  readonly listBackups: number;
  readonly uploadBackup: number;
}> {
  return page.evaluate(() => {
    const client = window.__exLibrisServices?.mockDriveAppDataClient;
    if (!client) {
      throw new Error("mockDriveAppDataClient is not available");
    }
    return client.getCallCounts();
  });
}

async function listMockBackups(
  page: Page,
): Promise<readonly StoredMockBackupSnapshot[]> {
  return page.evaluate(() => {
    const client = window.__exLibrisServices?.mockDriveAppDataClient;
    if (!client) {
      throw new Error("mockDriveAppDataClient is not available");
    }
    return client.getStoredEntries().map((entry) => ({
      metadata: entry.metadata,
      gzipBytes: Array.from(entry.gzipBytes),
    }));
  });
}

function decodeBackupPayload(snapshot: StoredMockBackupSnapshot): {
  readonly rawJson: string;
  readonly payload: CloudBackupPayloadV1;
} {
  const bytes = new Uint8Array(snapshot.gzipBytes);
  expect(bytes[0]).toBe(0x1f);
  expect(bytes[1]).toBe(0x8b);
  const decompressed = gunzipSync(bytes);
  const rawJson = new TextDecoder("utf-8", { fatal: true }).decode(
    decompressed,
  );
  return {
    rawJson,
    payload: JSON.parse(rawJson) as CloudBackupPayloadV1,
  };
}

function assertNonSecretAppPropertiesEquivalent(
  metadata: CloudBackupMetadata,
  payload: CloudBackupPayloadV1,
): void {
  expect(Object.keys(metadata).sort()).toEqual([
    "appVersion",
    "byteSize",
    "contentHash",
    "counts",
    "createdAt",
    "fileId",
    "kind",
    "name",
    "schemaVersion",
  ]);
  expect(Object.keys(metadata.counts).sort()).toEqual([
    "bookmarks",
    "collections",
    "progress",
    "roots",
    "series",
    "seriesCollections",
    "volumes",
  ]);
  expect(metadata.counts).toEqual({
    roots: payload.data.driveSyncRoots.length,
    series: payload.data.series.length,
    volumes: payload.data.volumes.length,
    progress: payload.data.readingProgress.length,
    collections: payload.data.collections.length,
    seriesCollections: payload.data.seriesCollections.length,
    bookmarks: payload.data.bookmarks.length,
  });
  expect(metadata.schemaVersion).toBe(1);
  expect(metadata.kind).toBe(payload.kind);
  expect(metadata.contentHash).toBe(payload.contentHash);
  expect(metadata.contentHash).toMatch(/^[0-9a-f]{64}$/);
  expect(metadata.byteSize).toBeGreaterThan(0);

  // GoogleDriveAppDataClient が multipart/related へ積む非機密 13 キー appProperties と 1 対 1 整合
  // （実 REST multipart/related ワイヤ形式は googleDriveAppDataClient.test.ts で担保）
  const appProperties: Record<string, string> = {
    exLibrisType: "backup",
    schemaVersion: String(metadata.schemaVersion),
    kind: metadata.kind,
    createdAt: String(metadata.createdAt),
    appVersion: metadata.appVersion,
    contentHash: metadata.contentHash,
    rootCount: String(metadata.counts.roots),
    seriesCount: String(metadata.counts.series),
    volumeCount: String(metadata.counts.volumes),
    progressCount: String(metadata.counts.progress),
    collectionCount: String(metadata.counts.collections),
    seriesCollectionCount: String(metadata.counts.seriesCollections),
    bookmarkCount: String(metadata.counts.bookmarks),
  };
  expect(Object.keys(appProperties)).toHaveLength(13);
  expect(appProperties.seriesCollectionCount).toBe(
    String(payload.data.seriesCollections.length),
  );
  expect(JSON.stringify(metadata)).not.toContain("includesSecretWings");
  expect(JSON.stringify(metadata)).not.toContain("isSecret");
}

async function readBusinessDbSnapshot(
  page: Page,
): Promise<ExLibrisBusinessDbSnapshot> {
  return page.evaluate(async () => {
    return await new Promise<ExLibrisBusinessDbSnapshot>((resolve, reject) => {
      const request = indexedDB.open("ExLibrisDB");
      request.onerror = () =>
        reject(request.error ?? new Error("Failed to open ExLibrisDB"));
      request.onsuccess = () => {
        const idb = request.result;
        const storeNames = [
          "driveSyncRoots",
          "series",
          "volumes",
          "readingProgress",
          "bookmarks",
          "collections",
          "seriesCollections",
        ] as const;
        const tx = idb.transaction([...storeNames], "readonly");
        const readAll = <T>(storeName: string): Promise<T[]> =>
          new Promise<T[]>((res, rej) => {
            const req = tx.objectStore(storeName).getAll();
            req.onerror = () =>
              rej(req.error ?? new Error(`Failed to read ${storeName}`));
            req.onsuccess = () => res(req.result as T[]);
          });

        void Promise.all([
          readAll<DriveSyncRootRecord>("driveSyncRoots"),
          readAll<SeriesRecord>("series"),
          readAll<VolumeRecord>("volumes"),
          readAll<ReadingProgressRecord>("readingProgress"),
          readAll<BookmarkRecord>("bookmarks"),
          readAll<CollectionRecord>("collections"),
          readAll<SeriesCollectionRecord>("seriesCollections"),
        ])
          .then(
            ([
              roots,
              series,
              volumes,
              progress,
              bookmarks,
              collections,
              seriesCollections,
            ]) => {
              idb.close();
              const byKey = <T>(
                rows: readonly T[],
                keyOf: (row: T) => string,
              ): T[] =>
                [...rows].sort((a, b) => keyOf(a).localeCompare(keyOf(b)));

              resolve({
                driveSyncRoots: byKey(roots, (r) => r.folderId),
                series: byKey(series, (s) => s.id),
                volumes: byKey(volumes, (v) => v.driveFileId).map((v) => ({
                  id: v.id,
                  seriesId: v.seriesId,
                  volumeNumber: v.volumeNumber,
                  volumeLabel: v.volumeLabel,
                  rawFileName: v.rawFileName,
                  driveFileId: v.driveFileId,
                  parentFolderId: v.parentFolderId,
                  rootFolderId: v.rootFolderId,
                  fileSize: v.fileSize,
                  md5Checksum: v.md5Checksum,
                  driveModifiedTime: v.driveModifiedTime,
                  hasCoverBlob: v.coverBlob !== null,
                  coverStatus: v.coverStatus,
                  coverCropMode: v.coverCropMode,
                  coverPageIndex: v.coverPageIndex,
                  coverUpdatedAt: v.coverUpdatedAt,
                  isTrashed: v.isTrashed,
                  addedAt: v.addedAt,
                  updatedAt: v.updatedAt,
                })),
                readingProgress: byKey(progress, (p) => p.targetKey),
                bookmarks: byKey(bookmarks, (b) => b.id),
                collections: byKey(collections, (c) => c.id),
                seriesCollections: byKey(seriesCollections, (m) => m.id),
              });
            },
          )
          .catch((error: unknown) => {
            idb.close();
            reject(error);
          });
      };
    });
  });
}

async function putRecords(
  page: Page,
  input: {
    readonly driveSyncRoots?: readonly DriveSyncRootRecord[];
    readonly series?: readonly SeriesRecord[];
    readonly volumes?: readonly VolumeRecord[];
    readonly readingProgress?: readonly ReadingProgressRecord[];
    readonly bookmarks?: readonly BookmarkRecord[];
    readonly collections?: readonly CollectionRecord[];
    readonly seriesCollections?: readonly SeriesCollectionRecord[];
  },
): Promise<void> {
  await page.evaluate(async (rows) => {
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open("ExLibrisDB");
      request.onerror = () =>
        reject(request.error ?? new Error("Failed to open ExLibrisDB"));
      request.onsuccess = () => {
        const idb = request.result;
        const entries: Array<[string, readonly unknown[]]> = [];
        for (const [name, list] of Object.entries(rows) as Array<
          [string, readonly unknown[] | undefined]
        >) {
          if (Array.isArray(list) && list.length > 0) {
            entries.push([name, list]);
          }
        }
        if (entries.length === 0) {
          idb.close();
          resolve();
          return;
        }
        const tx = idb.transaction(
          entries.map(([name]) => name),
          "readwrite",
        );
        for (const [storeName, items] of entries) {
          const store = tx.objectStore(storeName);
          for (const item of items) {
            store.put(item);
          }
        }
        tx.oncomplete = () => {
          idb.close();
          resolve();
        };
        tx.onerror = () => {
          idb.close();
          reject(tx.error ?? new Error("Failed to seed IndexedDB records"));
        };
      };
    });
  }, input);
}

async function seedCoverBlobOnVolume(
  page: Page,
  volumeId: string,
  coverUpdatedAt: number,
): Promise<void> {
  await page.evaluate(
    async ({ id, updatedAt }) => {
      await new Promise<void>((resolve, reject) => {
        const request = indexedDB.open("ExLibrisDB");
        request.onerror = () =>
          reject(request.error ?? new Error("Failed to open ExLibrisDB"));
        request.onsuccess = () => {
          const idb = request.result;
          const tx = idb.transaction("volumes", "readwrite");
          const store = tx.objectStore("volumes");
          const getReq = store.get(id);
          getReq.onerror = () => {
            idb.close();
            reject(getReq.error ?? new Error("Failed to read volume"));
          };
          getReq.onsuccess = () => {
            const record = getReq.result as VolumeRecord | undefined;
            if (!record) {
              idb.close();
              reject(new Error(`Volume ${id} not found`));
              return;
            }
            store.put({
              ...record,
              coverBlob: new Blob([new Uint8Array([0x52, 0x49, 0x46, 0x46])], {
                type: "image/webp",
              }),
              coverStatus: "ready",
              coverUpdatedAt: updatedAt,
            });
          };
          tx.oncomplete = () => {
            idb.close();
            resolve();
          };
          tx.onerror = () => {
            idb.close();
            reject(tx.error ?? new Error("Failed to update volume coverBlob"));
          };
        };
      });
    },
    { id: volumeId, updatedAt: coverUpdatedAt },
  );
}

async function copyDiagnosticsReportOnSettings(page: Page): Promise<string> {
  await page.getByTestId("settings-copy-diagnostics-button").click();
  await expect(page.getByTestId("settings-copy-diagnostics-status")).toHaveText(
    "診断ログをコピーしました",
  );
  await expect
    .poll(async () => page.evaluate(() => navigator.clipboard.readText()))
    .toContain("# ExLibris Diagnostic Report");
  return page.evaluate(() => navigator.clipboard.readText());
}

function makeRoot(
  folderId: string,
  folderName: string,
  overrides: Partial<DriveSyncRootRecord> = {},
): DriveSyncRootRecord {
  const now = 1_760_000_000_000;
  return {
    folderId,
    folderName,
    displayName: null,
    iconPreset: "manga",
    themePreset: "amber",
    enabled: 1,
    metadataFetchEnabled: 0,
    isSecret: 0,
    addedAt: now,
    updatedAt: now,
    deletedAt: null,
    ...overrides,
  };
}

function makeSeries(
  id: string,
  title: string,
  overrides: Partial<SeriesRecord> = {},
): SeriesRecord {
  const now = 1_760_000_000_000;
  return {
    id,
    title,
    titleReading: title,
    authors: [],
    publisher: "",
    label: "",
    tags: [],
    synopsis: "",
    publicationStatus: "unknown",
    knownTotalVolumes: null,
    externalIds: {},
    metadataStatus: "resolved",
    sourceTitleKeys: [title],
    metadataLocked: false,
    representativeVolumeId: null,
    readerPresetJson: null,
    lastReadAt: null,
    addedAt: now,
    updatedAt: now,
    deletedAt: null,
    ...overrides,
  };
}

function makeVolume(
  id: string,
  seriesId: string,
  rootFolderId: string,
  volumeNumber: number,
  overrides: Partial<VolumeRecord> = {},
): VolumeRecord {
  const now = 1_760_000_000_000;
  return {
    id,
    seriesId,
    volumeNumber,
    volumeLabel: `第${volumeNumber}巻`,
    rawFileName: `${seriesId}_vol${String(volumeNumber).padStart(2, "0")}.cbz`,
    driveFileId: `drive-${id}`,
    parentFolderId: rootFolderId,
    rootFolderId,
    fileSize: 1024,
    md5Checksum: `md5-${id}`,
    driveModifiedTime: now,
    coverBlob: null,
    coverStatus: "ready",
    coverCropMode: "auto",
    coverPageIndex: 0,
    coverUpdatedAt: now,
    isTrashed: 0,
    addedAt: now,
    updatedAt: now,
    ...overrides,
  };
}

test.describe("SCN-19: Google Drive appDataFolder クラウドバックアップ保存基盤結合検証", () => {
  test.use({ viewport: { width: 375, height: 667 } });

  test("(1) 既存 drive.readonly のみユーザー透過フォールバック ＆ 増分認可フロー（キャンセル・個別同意見送り・許可完了）", async ({
    page,
  }) => {
    const pageErrors = trackPageErrors(page);

    await page.goto("/");
    await waitForServicesReady(page);
    await resetTestDatabase(page);

    await page.evaluate(() => {
      const adapter = window.__exLibrisServices?.mockGoogleAuthAdapter;
      if (!adapter) {
        throw new Error("mockGoogleAuthAdapter is not available");
      }
      adapter.setAppDataScopeGranted(false);
    });

    await page.getByTestId("header-settings-button").click();
    await expect(page).toHaveURL(/\/settings$/);
    await page.getByTestId("google-signin-button").click();

    await expect(page.getByTestId("google-auth-status-badge")).toHaveText(
      "連携済み",
    );
    await expect(page.getByTestId("settings-backup-status-badge")).toHaveText(
      "権限未許可",
    );
    await expect(
      page.getByTestId("settings-backup-authorize-button"),
    ).toBeEnabled();
    await expect(
      page.getByTestId("settings-backup-run-now-button"),
    ).toBeDisabled();
    expect(await getMockBackupCallCounts(page)).toEqual({
      listBackups: 0,
      uploadBackup: 0,
    });

    // 既存 drive.readonly のみでもルート追加・Drive 同期が正常に動作する
    await page.getByTestId("folder-input").fill("mock-folder-manga");
    await page.getByTestId("add-folder-by-input-button").click();
    await expect(page.getByTestId("sync-root-item")).toHaveCount(1);
    await page.getByTestId("settings-sync-incremental-button").click();
    await expect(page.getByTestId("settings-sync-status-badge")).toHaveText(
      "同期完了",
    );

    // リロード後も透過フォールバックで連携状態・権限未許可表示が維持される
    await page.reload();
    await waitForServicesReady(page);
    await expect(page.getByTestId("google-auth-status-badge")).toHaveText(
      "連携済み",
    );
    await expect(page.getByTestId("settings-backup-status-badge")).toHaveText(
      "権限未許可",
    );
    await expect(
      page.getByTestId("settings-backup-authorize-button"),
    ).toBeVisible();

    // キャンセル時：既存閲覧・同期セッション非破壊、破壊的エラーなし
    await page.evaluate(() => {
      window.__exLibrisServices?.mockGoogleAuthAdapter?.queueNextAppDataScopeCancelled();
    });
    await page.getByTestId("settings-backup-authorize-button").click();
    await expect(page.getByTestId("google-auth-status-badge")).toHaveText(
      "連携済み",
    );
    await expect(page.getByTestId("settings-backup-status-badge")).toHaveText(
      "権限未許可",
    );
    await expect(page.getByTestId("google-auth-error")).toHaveCount(0);
    await expect(page.getByTestId("cloud-backup-error")).toHaveCount(0);
    await expect(page.getByTestId("cloud-backup-feedback")).toHaveCount(0);
    await expect(
      page.getByTestId("settings-sync-incremental-button"),
    ).toBeEnabled();
    expect(await getMockBackupCallCounts(page)).toEqual({
      listBackups: 0,
      uploadBackup: 0,
    });

    // 個別同意見送り（RESULT_OK + hasAppDataScope: false）：権限未許可維持・虚偽成功なし
    await page.evaluate(() => {
      window.__exLibrisServices?.mockGoogleAuthAdapter?.queueNextAppDataScopeDenied();
    });
    await page.getByTestId("settings-backup-authorize-button").click();
    await expect(page.getByTestId("cloud-backup-feedback")).toHaveText(
      "バックアップ権限は許可されませんでした。既存の閲覧・同期は継続できます。",
    );
    await expect(page.getByTestId("cloud-backup-error")).toHaveCount(0);
    await expect(page.getByTestId("google-auth-status-badge")).toHaveText(
      "連携済み",
    );
    await expect(page.getByTestId("settings-backup-status-badge")).toHaveText(
      "権限未許可",
    );
    await expect(
      page.getByTestId("settings-backup-run-now-button"),
    ).toBeDisabled();
    expect(await getMockBackupCallCounts(page)).toEqual({
      listBackups: 0,
      uploadBackup: 0,
    });

    // 増分認可完了：hasAppDataScope=true へ遷移し待機中・手動バックアップ活性化
    await page.evaluate(() => {
      window.__exLibrisServices?.mockGoogleAuthAdapter?.setAppDataScopeGranted(
        true,
      );
    });
    await page.getByTestId("settings-backup-authorize-button").click();
    await expect(page.getByTestId("cloud-backup-feedback")).toHaveText(
      "バックアップ権限を許可しました。",
    );
    await expect(page.getByTestId("settings-backup-status-badge")).toHaveText(
      "待機中",
    );
    await expect(
      page.getByTestId("settings-backup-authorize-button"),
    ).toHaveCount(0);
    await expect(
      page.getByTestId("settings-backup-run-now-button"),
    ).toBeEnabled();

    const authState = await page.evaluate(() => {
      const state =
        window.__exLibrisServices?.mockGoogleAuthAdapter?.getLinkedState();
      const persistedRaw = window.sessionStorage.getItem(
        "exLibris:test:mockGoogleAuthSession",
      );
      return {
        linked: state?.linked ?? false,
        hasAppDataScope: state?.hasAppDataScope ?? false,
        persisted: persistedRaw ? JSON.parse(persistedRaw) : null,
      };
    });
    expect(authState.linked).toBe(true);
    expect(authState.hasAppDataScope).toBe(true);
    expect(authState.persisted?.hasAppDataScope).toBe(true);
    expect(pageErrors).toEqual([]);
  });

  test("(2) 手動バックアップ保存・gzip ペイロード展開検証・機密/キャッシュ除外・updatedAt 非汚染・isBackBlocked・リロード保持", async ({
    page,
  }) => {
    const pageErrors = trackPageErrors(page);
    const secretApiKey = "AIzaSySECRET_TEST_KEY_12345";
    const secretOAuthToken = "ya29.secret-backup-oauth-token";
    const baseTime = Date.parse("2026-12-10T09:00:00.000Z");

    await page.goto("/");
    await waitForServicesReady(page);
    await resetTestDatabase(page);

    await page.evaluate((token) => {
      const adapter = window.__exLibrisServices?.mockGoogleAuthAdapter;
      if (!adapter) {
        throw new Error("mockGoogleAuthAdapter is not available");
      }
      adapter.setNextIssuedToken(token);
    }, secretOAuthToken);

    await page.getByTestId("header-settings-button").click();
    await expect(page).toHaveURL(/\/settings$/);
    await page.getByTestId("google-signin-button").click();
    await expect(page.getByTestId("google-auth-status-badge")).toHaveText(
      "連携済み",
    );

    await page.getByTestId("folder-input").fill("mock-folder-manga");
    await page.getByTestId("add-folder-by-input-button").click();
    await expect(page.getByTestId("sync-root-item")).toHaveCount(1);
    await seedCleanMangaRootFiles(page, [
      {
        id: "cb-manual-1",
        name: "[著者A] バックアップ検証サーガ 第01巻.cbz",
        parents: ["mock-folder-weekly"],
        size: 2048,
        md5Checksum: "md5-cb-manual-1",
        modifiedTime: baseTime,
      },
    ]);
    await page.getByTestId("settings-sync-incremental-button").click();
    await expect(page.getByTestId("settings-sync-status-badge")).toHaveText(
      "同期完了",
    );

    // しおり・コレクション・vol:* 進捗・local:* 進捗・coverBlob を投入
    const seededMeta = await page.evaluate(async (ts) => {
      const volumes =
        (await window.__exLibrisServices?.volumesRepo?.listVisibleByEnabledRoots(
          new Set(["mock-folder-manga"]),
        )) ?? [];
      const vol = volumes.find((v) => v.driveFileId === "cb-manual-1");
      if (!vol) {
        throw new Error("cb-manual-1 volume not found");
      }
      await window.__exLibrisServices?.bookmarksRepo?.upsertBookmark({
        volumeId: vol.id,
        pageIndex: 2,
        note: "手動バックアップ検証しおり",
      });
      const collection =
        await window.__exLibrisServices?.collectionsRepo?.createManualCollection(
          "検証手動棚",
        );
      if (!collection) {
        throw new Error("Failed to create manual collection");
      }
      await window.__exLibrisServices?.collectionsRepo?.setSeriesCollections(
        vol.seriesId,
        [collection.id],
      );
      return {
        volumeId: vol.id,
        seriesId: vol.seriesId,
        collectionId: collection.id,
        timestamp: ts,
      };
    }, baseTime);

    await seedCoverBlobOnVolume(page, seededMeta.volumeId, baseTime + 1_000);
    await putRecords(page, {
      readingProgress: [
        {
          targetKey: `vol:${seededMeta.volumeId}`,
          volumeId: seededMeta.volumeId,
          currentPageIndex: 1,
          totalPageCount: 10,
          readStatus: "reading",
          spreadPageOffset: 0,
          lastReadAt: baseTime + 2_000,
          updatedAt: baseTime + 2_000,
        },
        {
          targetKey: "local:temp-local.cbz:12345",
          volumeId: null,
          currentPageIndex: 3,
          totalPageCount: 20,
          readStatus: "reading",
          spreadPageOffset: 0,
          lastReadAt: baseTime + 3_000,
          updatedAt: baseTime + 3_000,
        },
      ],
    });

    // Google Books API キー & リーダー既定設定を UI から保存
    await page.getByTestId("google-books-api-key-input").fill(secretApiKey);
    await page.getByTestId("save-google-books-api-key-button").click();
    await expect(page.getByTestId("metadata-settings-feedback")).toBeVisible();

    await expect(page.getByTestId("settings-reader-save-button")).toBeEnabled();
    await page.getByTestId("settings-reader-direction-ltr").click();
    await page.getByTestId("settings-reader-save-button").click();
    await expect(page.getByTestId("reader-settings-feedback")).toBeVisible();

    // 自動バックアップ設定トグルを OFF へ切り替えてリロード保持検証に使う
    await page.getByTestId("settings-backup-auto-toggle").click();
    await expect(
      page.getByTestId("settings-backup-auto-toggle"),
    ).toHaveAttribute("aria-pressed", "false");

    const preBackupDb = await readBusinessDbSnapshot(page);
    expect(preBackupDb.volumes[0]?.hasCoverBlob).toBe(true);
    expect(await readSyncMetaValue(page, "metadataSettingsJson")).toContain(
      secretApiKey,
    );
    expect(await readSyncMetaValue(page, "driveStartPageToken")).not.toBeNull();
    expect(
      await readSyncMetaValue(page, "cloudBackupSettingsJson"),
    ).not.toBeNull();

    // 手動バックアップ実行中の優先度 1 戻るブロック・ボタン disabled 化を検証
    await page.evaluate(() => {
      const client = window.__exLibrisServices?.mockDriveAppDataClient;
      if (!client) {
        throw new Error("mockDriveAppDataClient missing");
      }
      const original = client.uploadBackup.bind(client);
      let release: (() => void) | null = null;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      (
        window as unknown as {
          __scn19ReleaseUpload?: () => void;
        }
      ).__scn19ReleaseUpload = () => {
        release?.();
        client.uploadBackup = original;
      };
      client.uploadBackup = async (...args) => {
        await gate;
        return await original(...args);
      };
    });

    await page.getByTestId("settings-backup-run-now-button").click();
    await expect(page.getByTestId("settings-backup-status-badge")).toHaveText(
      "バックアップ中",
    );
    await expect(
      page.getByTestId("settings-backup-run-now-button"),
    ).toBeDisabled();
    await expect(page.getByTestId("settings-back-button")).toBeDisabled();
    await expect(page.getByTestId("google-signout-button")).toBeDisabled();
    await expect(
      page.getByTestId("settings-backup-auto-toggle"),
    ).toBeDisabled();
    await expect(page.getByTestId("toggle-sync-root-button")).toBeDisabled();

    await page.evaluate(async () => {
      const bridge = window.__exLibrisServices?.appBridge as
        MockAppBridge | undefined;
      if (!bridge || typeof bridge.triggerBackButton !== "function") {
        throw new Error("MockAppBridge.triggerBackButton is not available");
      }
      await bridge.triggerBackButton(true);
    });
    await page.goBack();
    await expect(page).toHaveURL(/\/settings$/);

    await page.evaluate(() => {
      (
        window as unknown as { __scn19ReleaseUpload?: () => void }
      ).__scn19ReleaseUpload?.();
    });

    await expect(page.getByTestId("cloud-backup-feedback")).toHaveText(
      "手動バックアップを Google Drive に保存しました。",
    );
    await expect(page.getByTestId("settings-backup-status-badge")).toHaveText(
      "保存済み",
    );
    await expect(page.getByTestId("settings-back-button")).toBeEnabled();

    const summary = page.getByTestId("settings-backup-last-summary");
    await expect(summary).toContainText(
      /\d{4}\/\d{2}\/\d{2} \d{2}:\d{2}（手動 \/ .+）/,
    );
    await expect(summary.locator("div").nth(1).locator("span")).toHaveText([
      "登録フォルダ 1 件",
      "作品 1 件",
      "巻 1 冊",
      "進捗 1 件",
      "棚 1 件",
      "棚所属 1 件",
      "しおり 1 件",
    ]);

    // mockDriveAppDataClient の .json.gz 展開検証・13 キー appProperties 整合・機密除外確認
    const backups = await listMockBackups(page);
    expect(backups).toHaveLength(1);
    const { rawJson, payload } = decodeBackupPayload(backups[0]!);
    expect(payload.format).toBe("ex-libris-backup");
    expect(payload.schemaVersion).toBe(1);
    expect(payload.kind).toBe("manual");
    expect(payload.includesSecretWings).toBe(true);
    assertNonSecretAppPropertiesEquivalent(backups[0]!.metadata, payload);

    expect(payload.data.driveSyncRoots).toHaveLength(1);
    expect(payload.data.series).toHaveLength(1);
    expect(payload.data.volumes).toHaveLength(1);
    expect(payload.data.readingProgress.map((p) => p.targetKey)).toEqual([
      `vol:${seededMeta.volumeId}`,
    ]);
    expect(payload.data.collections).toHaveLength(1);
    expect(payload.data.seriesCollections).toHaveLength(1);
    expect(payload.data.bookmarks).toHaveLength(1);
    expect(payload.data.defaultReaderSettingsJson).toContain(
      '"readingDirection":"ltr"',
    );

    const backupVol = payload.data.volumes[0] as unknown as Record<
      string,
      unknown
    >;
    expect("coverBlob" in backupVol).toBe(false);
    expect("coverStatus" in backupVol).toBe(false);
    expect("coverUpdatedAt" in backupVol).toBe(false);

    for (const forbidden of [
      secretApiKey,
      secretOAuthToken,
      "metadataSettingsJson",
      "driveStartPageToken",
      "lastDriveSyncAt",
      "syncedRootFolderIds",
      "syncedFolderIds",
      "cloudBackupSettingsJson",
      "local:temp-local.cbz:12345",
    ]) {
      expect(rawJson).not.toContain(forbidden);
    }

    // IndexedDB 全業務テーブルの updatedAt / deletedAt・coverBlob 非汚染確認
    const postBackupDb = await readBusinessDbSnapshot(page);
    expect(postBackupDb).toEqual(preBackupDb);

    // リロード後もトグル設定・最新バックアップサマリが保持されること
    // （インメモリ MockDriveAppDataClient はリロードで初期化されるため、実 Drive 上の永続化を再現して /settings を開く）
    await page.goto("/");
    await waitForServicesReady(page);
    await page.evaluate((snapshot) => {
      const client = window.__exLibrisServices?.mockDriveAppDataClient;
      if (!client) {
        throw new Error("mockDriveAppDataClient is not available");
      }
      client.seedBackup(snapshot.metadata, new Uint8Array(snapshot.gzipBytes));
    }, backups[0]!);
    await page.getByTestId("header-settings-button").click();
    await expect(page).toHaveURL(/\/settings$/);
    await expect(
      page.getByTestId("settings-backup-auto-toggle"),
    ).toHaveAttribute("aria-pressed", "false");
    await expect(page.getByTestId("settings-backup-status-badge")).toHaveText(
      "保存済み",
    );
    await expect(
      page.getByTestId("settings-backup-last-summary"),
    ).toContainText(/\d{4}\/\d{2}\/\d{2} \d{2}:\d{2}（手動 \/ .+）/);
    await expect(
      page
        .getByTestId("settings-backup-last-summary")
        .locator("div")
        .nth(1)
        .locator("span"),
    ).toHaveText([
      "登録フォルダ 1 件",
      "作品 1 件",
      "巻 1 冊",
      "進捗 1 件",
      "棚 1 件",
      "棚所属 1 件",
      "しおり 1 件",
    ]);
    expect(pageErrors).toEqual([]);
  });

  test("(3) シークレット館完全隔離（AC-BS-38 / AC-BK-02）・混在代表巻正規化・破損スマート棚除外・診断ログ非露出", async ({
    context,
    page,
  }) => {
    const pageErrors = trackPageErrors(page);
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);

    const secretApiKey = "AIzaSyDIAG_SECRET_KEY_777";
    const secretOAuthToken = "ya29.diag-secret-token-888";
    const secretTitle = "秘密作品XYZ999";
    const normalTitle = "通常タイトル検証111";
    const mixedTitle = "混在シリーズ検証222";
    const secretNote = "秘密しおりメモABC888";
    const normalNote = "通常しおりメモDEF333";
    const secretRootId = "mock-folder-comics";
    const secretRootName = "隠し保管庫FOLDER";
    const baseTime = Date.parse("2026-12-10T10:00:00.000Z");

    await page.goto("/");
    await waitForServicesReady(page);
    await resetTestDatabase(page);

    await page.evaluate((token) => {
      window.__exLibrisServices?.mockGoogleAuthAdapter?.setNextIssuedToken(
        token,
      );
    }, secretOAuthToken);

    await page.getByTestId("header-settings-button").click();
    await expect(page).toHaveURL(/\/settings$/);
    await page.getByTestId("google-signin-button").click();
    await expect(page.getByTestId("google-auth-status-badge")).toHaveText(
      "連携済み",
    );

    // シークレット館 0 件時はトグル非表示
    await page.getByTestId("folder-input").fill("mock-folder-manga");
    await page.getByTestId("add-folder-by-input-button").click();
    await expect(page.getByTestId("sync-root-item")).toHaveCount(1);
    await expect(
      page.getByTestId("settings-backup-include-secret-toggle"),
    ).toHaveCount(0);

    // Google Books API キーを登録（診断ログ非露出チェック用）
    await page.getByTestId("google-books-api-key-input").fill(secretApiKey);
    await page.getByTestId("save-google-books-api-key-button").click();
    await expect(page.getByTestId("metadata-settings-feedback")).toBeVisible();

    // 通常館・シークレット館・混在シリーズ・スマート棚・破損スマート棚を投入
    await putRecords(page, {
      driveSyncRoots: [makeRoot(secretRootId, secretRootName, { isSecret: 1 })],
      series: [
        makeSeries("series-normal", normalTitle),
        makeSeries("series-secret-only", secretTitle),
        makeSeries("series-mixed", mixedTitle, {
          representativeVolumeId: "vol-mix-secret",
        }),
      ],
      volumes: [
        makeVolume("vol-normal", "series-normal", "mock-folder-manga", 1),
        makeVolume("vol-secret", "series-secret-only", secretRootId, 1),
        makeVolume("vol-mix-normal", "series-mixed", "mock-folder-manga", 1),
        makeVolume("vol-mix-secret", "series-mixed", secretRootId, 2),
      ],
      readingProgress: [
        {
          targetKey: "vol:vol-normal",
          volumeId: "vol-normal",
          currentPageIndex: 1,
          totalPageCount: 5,
          readStatus: "reading",
          spreadPageOffset: 0,
          lastReadAt: baseTime,
          updatedAt: baseTime,
        },
        {
          targetKey: "vol:vol-secret",
          volumeId: "vol-secret",
          currentPageIndex: 2,
          totalPageCount: 5,
          readStatus: "reading",
          spreadPageOffset: 0,
          lastReadAt: baseTime + 1_000,
          updatedAt: baseTime + 1_000,
        },
      ],
      bookmarks: [
        {
          id: "bm-normal",
          volumeId: "vol-normal",
          pageIndex: 1,
          note: normalNote,
          createdAt: baseTime,
          updatedAt: baseTime,
          deletedAt: null,
        },
        {
          id: "bm-secret",
          volumeId: "vol-secret",
          pageIndex: 2,
          note: secretNote,
          createdAt: baseTime + 1_000,
          updatedAt: baseTime + 1_000,
          deletedAt: null,
        },
      ],
      collections: [
        {
          id: "col-manual-normal",
          name: "通常手動棚",
          kind: "manual",
          smartFilterJson: null,
          sortOrder: 1,
          createdAt: baseTime,
          updatedAt: baseTime,
          deletedAt: null,
        },
        {
          id: "col-smart-normal",
          name: "通常館スマート棚",
          kind: "smart",
          smartFilterJson: serializeSmartFilterJson({
            query: "",
            rootFolderId: "mock-folder-manga",
            readStatus: "all",
            tags: [],
          }),
          sortOrder: 2,
          createdAt: baseTime,
          updatedAt: baseTime,
          deletedAt: null,
        },
        {
          id: "col-smart-secret",
          name: "秘密館スマート棚",
          kind: "smart",
          smartFilterJson: serializeSmartFilterJson({
            query: "",
            rootFolderId: secretRootId,
            readStatus: "all",
            tags: [],
          }),
          sortOrder: 3,
          createdAt: baseTime,
          updatedAt: baseTime,
          deletedAt: null,
        },
        {
          id: "col-smart-corrupt",
          name: "破損スマート棚",
          kind: "smart",
          smartFilterJson: "{not-valid-json",
          sortOrder: 4,
          createdAt: baseTime,
          updatedAt: baseTime,
          deletedAt: null,
        },
      ],
      seriesCollections: [
        {
          id: "col-manual-normal:series-normal",
          collectionId: "col-manual-normal",
          seriesId: "series-normal",
          addedAt: baseTime,
          updatedAt: baseTime,
          deletedAt: null,
        },
        {
          id: "col-manual-normal:series-secret-only",
          collectionId: "col-manual-normal",
          seriesId: "series-secret-only",
          addedAt: baseTime,
          updatedAt: baseTime,
          deletedAt: null,
        },
      ],
    });

    await page.reload();
    await waitForServicesReady(page);

    // シークレット館ありでトグル表示（既定 ON）→ OFF 切替
    const secretToggle = page.getByTestId(
      "settings-backup-include-secret-toggle",
    );
    await expect(secretToggle).toBeVisible();
    await expect(secretToggle).toHaveAttribute("aria-pressed", "true");
    await secretToggle.click();
    await expect(secretToggle).toHaveAttribute("aria-pressed", "false");

    const preBackupDb = await readBusinessDbSnapshot(page);
    await page.getByTestId("settings-backup-run-now-button").click();
    await expect(page.getByTestId("cloud-backup-feedback")).toHaveText(
      "手動バックアップを Google Drive に保存しました。",
    );

    const backups = await listMockBackups(page);
    expect(backups).toHaveLength(1);
    const { rawJson, payload } = decodeBackupPayload(backups[0]!);
    expect(payload.includesSecretWings).toBe(false);
    assertNonSecretAppPropertiesEquivalent(backups[0]!.metadata, payload);

    expect(payload.data.driveSyncRoots.map((r) => r.folderId)).toEqual([
      "mock-folder-manga",
    ]);
    expect(payload.data.volumes.map((v) => v.id)).toEqual([
      "vol-mix-normal",
      "vol-normal",
    ]);
    expect(payload.data.readingProgress.map((p) => p.targetKey)).toEqual([
      "vol:vol-normal",
    ]);
    expect(payload.data.bookmarks.map((b) => b.id)).toEqual(["bm-normal"]);
    expect(payload.data.series.map((s) => s.id)).toEqual([
      "series-mixed",
      "series-normal",
    ]);
    const mixedInBackup = payload.data.series.find(
      (s) => s.id === "series-mixed",
    );
    expect(mixedInBackup?.representativeVolumeId).toBeNull();
    expect(payload.data.seriesCollections.map((sc) => sc.id)).toEqual([
      "col-manual-normal:series-normal",
    ]);
    expect(payload.data.collections.map((c) => c.id)).toEqual([
      "col-manual-normal",
      "col-smart-normal",
    ]);
    for (const secretValue of [
      secretRootId,
      secretRootName,
      secretTitle,
      secretNote,
      "秘密館スマート棚",
      "破損スマート棚",
      secretApiKey,
      secretOAuthToken,
    ]) {
      expect(rawJson).not.toContain(secretValue);
    }

    // ローカル DB の混在シリーズ代表巻 ID やシークレット館データは変更されていないこと
    const postBackupDb = await readBusinessDbSnapshot(page);
    expect(postBackupDb).toEqual(preBackupDb);
    expect(
      postBackupDb.series.find((s) => s.id === "series-mixed")
        ?.representativeVolumeId,
    ).toBe("vol-mix-secret");

    // 診断ログ一覧・クリップボードコピー出力・appProperties 互換メタデータに機密情報が一切露出しないこと
    const report = await copyDiagnosticsReportOnSettings(page);
    const backupLogLines = report
      .split("\n")
      .filter((line) => line.includes("[backup]"));
    expect(backupLogLines.length).toBeGreaterThanOrEqual(1);
    expect(backupLogLines.join("\n")).toContain("Backup completed");

    const metadataJson = JSON.stringify(backups[0]!.metadata);
    for (const sensitive of [
      secretTitle,
      normalTitle,
      mixedTitle,
      secretNote,
      normalNote,
      secretApiKey,
      secretOAuthToken,
      secretRootName,
      "isSecret",
      "includesSecretWings",
      "秘密館スマート棚",
      "破損スマート棚",
    ]) {
      expect(report).not.toContain(sensitive);
      expect(metadataJson).not.toContain(sensitive);
    }
    expect(pageErrors).toEqual([]);
  });

  test("(4) 自動バックアップ全契機（同期完了・変更通知・reader-volume 離脱／reader-local 除外）・重複スキップ・別枠ローテーション（自動3/手動2）・空DBガード", async ({
    context,
    page,
  }) => {
    test.setTimeout(60_000);
    const pageErrors = trackPageErrors(page);
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);

    const archive = buildSyntheticThreePageArchive();
    const baseTime = Date.parse("2026-12-15T09:00:00.000Z");

    await installDriveMediaRangeRoute(
      context,
      new Map([
        ["cb-auto-1", archive],
        ["cb-auto-2", archive],
      ]),
    );

    await page.clock.install({ time: baseTime });
    await page.goto("/");
    await waitForServicesReady(page);
    await resetTestDatabase(page);

    await page.getByTestId("header-settings-button").click();
    await expect(page).toHaveURL(/\/settings$/);
    await page.getByTestId("google-signin-button").click();
    await expect(page.getByTestId("google-auth-status-badge")).toHaveText(
      "連携済み",
    );

    // 1. 空 DB ガード（連携済み・0 ルート / 0 シリーズ）
    await expect(page.getByTestId("settings-backup-status-badge")).toHaveText(
      "空DB（スキップ）",
    );
    await expect(
      page.getByTestId("settings-backup-run-now-button"),
    ).toBeDisabled();
    const emptyResult = await page.evaluate(async () =>
      window.__exLibrisServices?.cloudBackupScheduler?.runManualBackup(),
    );
    expect(emptyResult).toEqual({
      status: "skipped-empty-db",
      errorCode: "EMPTY_DB_SKIPPED",
    });
    await waitForCloudBackupIdle(page);
    expect(await listMockBackups(page)).toHaveLength(0);

    // 2. 自動バックアップ有効化 + ルート登録・同期（auto #1）
    await setCloudBackupAutoRun(page, true);
    await page.clock.fastForward(5_500);
    await waitForCloudBackupIdle(page);
    expect(await listMockBackups(page)).toHaveLength(0);

    await page.getByTestId("folder-input").fill("mock-folder-manga");
    await page.getByTestId("add-folder-by-input-button").click();
    await expect(page.getByTestId("sync-root-item")).toHaveCount(1);
    await seedCleanMangaRootFiles(page, [
      {
        id: "cb-auto-1",
        name: "[作者T] 自動保存サーガ 第01巻.cbz",
        parents: ["mock-folder-weekly"],
        size: archive.byteLength,
        md5Checksum: "md5-cb-auto-1",
        modifiedTime: baseTime,
      },
    ]);
    await page.getByTestId("settings-sync-incremental-button").click();
    await expect(page.getByTestId("settings-sync-status-badge")).toHaveText(
      "同期完了",
    );

    await page.clock.fastForward(5_500);
    await expect.poll(async () => (await listMockBackups(page)).length).toBe(1);
    await waitForCloudBackupIdle(page);
    const auto1Id = (await listMockBackups(page))[0]!.metadata.fileId;
    expect((await listMockBackups(page))[0]!.metadata.kind).toBe("auto");

    const extractBackupCompletedLines = (report: string): string[] =>
      report
        .split("\n")
        .filter(
          (line) =>
            line.includes("[backup]") && line.includes("Backup completed"),
        );

    // 3. 15 分経過後・無変更時の重複 contentHash スキップ（通信・アップロード数不変）
    await page.clock.fastForward(15 * 60 * 1_000);
    await page.evaluate(() => {
      window.__exLibrisServices?.cloudBackupScheduler?.notifyDataChanged();
    });
    await page.clock.fastForward(5_500);
    await expect
      .poll(() => copyDiagnosticsReportOnSettings(page))
      .toContain("reason=skipped-unchanged");
    expect(await listMockBackups(page)).toHaveLength(1);
    const completedAfterAuto1 = extractBackupCompletedLines(
      await copyDiagnosticsReportOnSettings(page),
    );
    expect(completedAfterAuto1).toHaveLength(1);

    // 4. Drive 同期完了契機（auto #2）
    await page.evaluate(
      ({ size, modifiedTime }) => {
        window.__exLibrisServices?.mockDriveSyncClient?.upsertItem(
          {
            id: "cb-auto-2",
            name: "[作者T] 自動保存サーガ 第02巻.cbz",
            mimeType: "application/octet-stream",
            parents: ["mock-folder-weekly"],
            size,
            md5Checksum: "md5-cb-auto-2",
            modifiedTime,
            trashed: false,
          },
          true,
        );
      },
      { size: archive.byteLength, modifiedTime: baseTime + 10_000 },
    );
    await page.getByTestId("settings-sync-incremental-button").click();
    await expect(page.getByTestId("settings-sync-status-badge")).toHaveText(
      "同期完了",
    );
    await page.clock.fastForward(5_500);
    await expect.poll(async () => (await listMockBackups(page)).length).toBe(2);
    await waitForCloudBackupIdle(page);
    const afterAuto2 = await listMockBackups(page);
    const auto2Id = afterAuto2.find((b) => b.metadata.fileId !== auto1Id)!
      .metadata.fileId;
    const completedAfterAuto2 = extractBackupCompletedLines(
      await copyDiagnosticsReportOnSettings(page),
    );
    expect(completedAfterAuto2).toHaveLength(completedAfterAuto1.length + 1);
    expect(completedAfterAuto2[completedAfterAuto2.length - 1]).toContain(
      "trigger=drive-sync-completed",
    );

    // 5. 変更通知契機（館設定保存 → auto #3）
    await page.clock.fastForward(15 * 60 * 1_000);
    await page.getByTestId("edit-wing-settings-button").click();
    await page.getByTestId("wing-display-name-input").fill("自動変更検証館");
    await page.getByTestId("save-wing-settings-button").click();
    await expect(page.getByTestId("wing-settings-editor")).toHaveCount(0);
    await page.clock.fastForward(5_500);
    await expect.poll(async () => (await listMockBackups(page)).length).toBe(3);
    await waitForCloudBackupIdle(page);
    const completedAfterAuto3 = extractBackupCompletedLines(
      await copyDiagnosticsReportOnSettings(page),
    );
    expect(completedAfterAuto3).toHaveLength(completedAfterAuto2.length + 1);
    expect(completedAfterAuto3[completedAfterAuto3.length - 1]).toContain(
      "trigger=data-changed",
    );

    // 6. reader-local 離脱では自動バックアップが発火しないこと（直接 DB 更新あり・notify なし）
    await page.evaluate(async (ts) => {
      const vol =
        await window.__exLibrisServices?.volumesRepo?.getByDriveFileId(
          "cb-auto-1",
        );
      if (!vol) {
        throw new Error("cb-auto-1 not found");
      }
      await window.__exLibrisServices?.bookmarksRepo?.upsertBookmark({
        volumeId: vol.id,
        pageIndex: 0,
        note: `reader-exit-diff-${ts}`,
      });
    }, baseTime);
    await page.getByTestId("settings-back-button").click();
    await expect(page).toHaveURL(/\/$/);

    await page.getByTestId("local-zip-file-input").setInputFiles({
      name: "local-no-backup.cbz",
      mimeType: "application/zip",
      buffer: Buffer.from(archive),
    });
    const localCanvas = page.getByTestId("reader-canvas");
    await expect(localCanvas).toBeVisible();
    await expect(localCanvas).toHaveAttribute("data-webgl-status", "ready");
    await expect(page.getByTestId("reader-loading")).toHaveCount(0);
    const localSurface = page.getByTestId("reader-interaction-surface");
    const localBox = (await localSurface.boundingBox())!;
    await page.mouse.click(
      localBox.x + localBox.width * 0.5,
      localBox.y + localBox.height * 0.45,
    );
    await expect(page.getByTestId("reader-hud-top")).toBeVisible();
    await page.getByTestId("reader-back-button").click();
    await expect(page).toHaveURL(/\/$/);

    await page.clock.fastForward(15 * 60 * 1_000 + 5_500);
    await waitForCloudBackupIdle(page);
    const afterLocalExit = await listMockBackups(page);
    expect(afterLocalExit).toHaveLength(3);
    expect(afterLocalExit.some((b) => b.metadata.fileId === auto1Id)).toBe(
      true,
    );
    expect(afterLocalExit.some((b) => b.metadata.fileId === auto2Id)).toBe(
      true,
    );

    await page.getByTestId("header-settings-button").click();
    await expect(page).toHaveURL(/\/settings$/);
    const completedAfterLocalExit = extractBackupCompletedLines(
      await copyDiagnosticsReportOnSettings(page),
    );
    expect(completedAfterLocalExit).toHaveLength(completedAfterAuto3.length);
    await page.getByTestId("settings-back-button").click();
    await expect(page).toHaveURL(/\/$/);
    expect(
      (await listMockBackups(page)).some((b) => b.metadata.fileId === auto1Id),
    ).toBe(true);

    // 7. reader-volume 離脱で自動バックアップ発火（auto #4 → 最古 auto #1 のみ削除し auto #2 残存・3 世代維持）
    await enterWingFromEntrance(page, "mock-folder-manga");
    await quickReadFromShelfTile(
      page,
      page.getByTestId("shelf-book-tile").first(),
    );
    const volCanvas = page.getByTestId("reader-canvas");
    await expect(volCanvas).toBeVisible();
    await expect(volCanvas).toHaveAttribute("data-webgl-status", "ready");
    await expect(page.getByTestId("reader-loading")).toHaveCount(0);
    const volSurface = page.getByTestId("reader-interaction-surface");
    const volBox = (await volSurface.boundingBox())!;
    await page.mouse.click(
      volBox.x + volBox.width * 0.5,
      volBox.y + volBox.height * 0.45,
    );
    await expect(page.getByTestId("reader-hud-top")).toBeVisible();
    await page.getByTestId("reader-back-button").click();
    await expect(page).toHaveURL(/\/$/);

    await page.clock.fastForward(5_500);
    await expect
      .poll(async () => {
        const items = await listMockBackups(page);
        return items.filter((b) => b.metadata.fileId === auto1Id).length;
      })
      .toBe(0);
    await waitForCloudBackupIdle(page);
    const afterAuto4 = await listMockBackups(page);
    expect(afterAuto4).toHaveLength(3);
    expect(afterAuto4.every((b) => b.metadata.kind === "auto")).toBe(true);
    expect(afterAuto4.some((b) => b.metadata.fileId === auto2Id)).toBe(true);
    const keptAutoIds = afterAuto4.map((b) => b.metadata.fileId);

    // 8. 手動バックアップ 3 回実行 → 手動最新 2 世代 + 自動最新 3 世代（計 5 件）の別枠ローテーション
    await page.getByTestId("header-settings-button").click();
    await expect(page).toHaveURL(/\/settings$/);
    const completedAfterAuto4 = extractBackupCompletedLines(
      await copyDiagnosticsReportOnSettings(page),
    );
    expect(completedAfterAuto4).toHaveLength(completedAfterAuto3.length + 1);
    expect(completedAfterAuto4[completedAfterAuto4.length - 1]).toContain(
      "trigger=reader-exit",
    );

    const manualIds: string[] = [];
    for (let i = 0; i < 3; i += 1) {
      await page.clock.fastForward(1_000);
      await page.getByTestId("settings-backup-run-now-button").click();
      let createdManualId: string | null = null;
      await expect
        .poll(async () => {
          const current = await listMockBackups(page);
          const newestManual = current.find(
            (b) =>
              b.metadata.kind === "manual" &&
              !manualIds.includes(b.metadata.fileId),
          );
          if (newestManual) {
            createdManualId = newestManual.metadata.fileId;
            return createdManualId;
          }
          return null;
        })
        .not.toBeNull();
      await expect(page.getByTestId("cloud-backup-feedback")).toHaveText(
        "手動バックアップを Google Drive に保存しました。",
      );
      if (!createdManualId) {
        throw new Error(`Manual backup #${i + 1} missing`);
      }
      manualIds.push(createdManualId);
    }

    const rotatedBackups = await listMockBackups(page);
    expect(rotatedBackups).toHaveLength(5);
    expect(
      rotatedBackups
        .filter((b) => b.metadata.kind === "auto")
        .map((b) => b.metadata.fileId),
    ).toEqual(keptAutoIds);
    expect(
      rotatedBackups
        .filter((b) => b.metadata.kind === "manual")
        .map((b) => b.metadata.fileId),
    ).toEqual([manualIds[2], manualIds[1]]);

    // 9. シークレット館のみ登録＋「シークレット館を含める」OFF 時の手動実行で中立文言表示
    await resetTestDatabase(page);
    await page.reload();
    await waitForServicesReady(page);
    await page.getByTestId("google-signin-button").click();
    await expect(page.getByTestId("google-auth-status-badge")).toHaveText(
      "連携済み",
    );
    await page.getByTestId("folder-input").fill("mock-folder-manga");
    await page.getByTestId("add-folder-by-input-button").click();
    await expect(page.getByTestId("sync-root-item")).toHaveCount(1);
    await page.getByTestId("toggle-secret-root-button").click();
    await expect(page.getByTestId("toggle-secret-root-button")).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    const secretOnlyToggle = page.getByTestId(
      "settings-backup-include-secret-toggle",
    );
    await expect(secretOnlyToggle).toBeVisible();
    await secretOnlyToggle.click();
    await expect(secretOnlyToggle).toHaveAttribute("aria-pressed", "false");
    await expect(page.getByTestId("settings-backup-status-badge")).toHaveText(
      "待機中",
    );
    await expect(
      page.getByTestId("settings-backup-run-now-button"),
    ).toBeEnabled();

    await page.getByTestId("settings-backup-run-now-button").click();
    await expect(page.getByTestId("cloud-backup-error")).toHaveText(
      "バックアップ対象データがありません",
    );
    expect(await listMockBackups(page)).toHaveLength(0);
    expect(pageErrors).toEqual([]);
  });
});
