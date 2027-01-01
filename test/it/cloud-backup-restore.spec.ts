import { createHash } from "node:crypto";
import { expect, test, type Page } from "@playwright/test";
import { gunzipSync, gzipSync } from "fflate";
import type { MockAppBridge } from "../../src/bridges/app/mockAppBridge";
import type {
  CloudBackupMetadata,
  CloudBackupPayloadV1,
} from "../../src/providers/sync/types";
import { serializeSmartFilterJson } from "../../src/shared/bookshelf/collectionFilterCodec";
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
  readSyncMetaValue,
  resetTestDatabase,
  trackPageErrors,
  waitForServicesReady,
} from "./helpers";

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

interface ExLibrisFullDbSnapshot {
  readonly driveSyncRoots: readonly DriveSyncRootRecord[];
  readonly series: readonly SeriesRecord[];
  readonly volumes: readonly InspectableVolumeRow[];
  readonly readingProgress: readonly ReadingProgressRecord[];
  readonly bookmarks: readonly BookmarkRecord[];
  readonly collections: readonly CollectionRecord[];
  readonly seriesCollections: readonly SeriesCollectionRecord[];
  readonly zipIndexCacheKeys: readonly string[];
  readonly syncMeta: Readonly<Record<string, string | null>>;
}

interface StoredMockBackupSnapshot {
  readonly metadata: CloudBackupMetadata;
  readonly gzipBytes: number[];
}

const SYNC_META_KEYS = [
  "defaultReaderSettingsJson",
  "metadataSettingsJson",
  "cloudBackupSettingsJson",
  "driveStartPageToken",
  "lastDriveSyncAt",
  "syncedRootFolderIds",
  "syncedFolderIds",
] as const;

const BASE_TIME = Date.parse("2026-12-20T09:00:00.000Z");

function sha256Hex(input: string): string {
  return createHash("sha256").update(input, "utf8").digest("hex");
}

function gzipJson(value: unknown): Uint8Array {
  return gzipSync(new TextEncoder().encode(JSON.stringify(value)));
}

function buildMinimalSyntheticBackup(overrides?: {
  readonly fileId?: string;
  readonly kind?: "auto" | "manual";
  readonly schemaVersion?: number;
  readonly appVersion?: string;
  readonly createdAt?: number;
  readonly counts?: CloudBackupMetadata["counts"];
}): {
  readonly metadata: CloudBackupMetadata;
  readonly gzipBytes: Uint8Array;
} {
  const fileId = overrides?.fileId ?? "synthetic-backup-001";
  const kind = overrides?.kind ?? "manual";
  const schemaVersion = overrides?.schemaVersion ?? 1;
  const appVersion = overrides?.appVersion ?? "0.7.0";
  const createdAt = overrides?.createdAt ?? BASE_TIME;
  const data: CloudBackupPayloadV1["data"] = {
    driveSyncRoots: [],
    series: [],
    volumes: [],
    readingProgress: [],
    collections: [],
    seriesCollections: [],
    bookmarks: [],
    defaultReaderSettingsJson: null,
  };
  const contentHash = sha256Hex(
    JSON.stringify({ includesSecretWings: true, data }),
  );
  const payload = {
    format: "ex-libris-backup",
    schemaVersion,
    appVersion,
    kind,
    createdAt,
    includesSecretWings: true,
    contentHash,
    data,
  };
  const gzipBytes = gzipJson(payload);
  const metadata: CloudBackupMetadata = {
    fileId,
    name: `ex-libris-backup-${kind}-${createdAt}-${fileId.slice(-8)}.json.gz`,
    kind,
    schemaVersion,
    appVersion,
    createdAt,
    byteSize: gzipBytes.byteLength,
    contentHash,
    counts: overrides?.counts ?? {
      roots: 0,
      series: 0,
      volumes: 0,
      progress: 0,
      collections: 0,
      seriesCollections: 0,
      bookmarks: 0,
    },
  };
  return { metadata, gzipBytes };
}

function makeRoot(
  folderId: string,
  folderName: string,
  overrides: Partial<DriveSyncRootRecord> = {},
): DriveSyncRootRecord {
  return {
    folderId,
    folderName,
    displayName: null,
    iconPreset: "manga",
    themePreset: "amber",
    enabled: 1,
    metadataFetchEnabled: 0,
    isSecret: 0,
    addedAt: BASE_TIME,
    updatedAt: BASE_TIME,
    deletedAt: null,
    ...overrides,
  };
}

function makeSeries(
  id: string,
  title: string,
  overrides: Partial<SeriesRecord> = {},
): SeriesRecord {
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
    addedAt: BASE_TIME,
    updatedAt: BASE_TIME,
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
    driveModifiedTime: BASE_TIME,
    coverBlob: null,
    coverStatus: "ready",
    coverCropMode: "auto",
    coverPageIndex: 0,
    coverUpdatedAt: BASE_TIME,
    isTrashed: 0,
    addedAt: BASE_TIME,
    updatedAt: BASE_TIME,
    ...overrides,
  };
}

async function seedMockBackup(
  page: Page,
  metadata: CloudBackupMetadata,
  gzipBytes: Uint8Array,
): Promise<void> {
  await page.evaluate(
    ({ meta, bytes }) => {
      const client = window.__exLibrisServices?.mockDriveAppDataClient;
      if (!client) {
        throw new Error("mockDriveAppDataClient is not available");
      }
      client.seedBackup(meta, new Uint8Array(bytes));
    },
    { meta: metadata, bytes: Array.from(gzipBytes) },
  );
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

async function putDbRecords(
  page: Page,
  input: {
    readonly driveSyncRoots?: readonly DriveSyncRootRecord[];
    readonly series?: readonly SeriesRecord[];
    readonly volumes?: readonly VolumeRecord[];
    readonly readingProgress?: readonly ReadingProgressRecord[];
    readonly bookmarks?: readonly BookmarkRecord[];
    readonly collections?: readonly CollectionRecord[];
    readonly seriesCollections?: readonly SeriesCollectionRecord[];
    readonly zipIndexCache?: readonly {
      readonly cacheKey: string;
      readonly pageCount: number;
      readonly cachedAt: number;
      readonly entries: readonly {
        readonly entryName: string;
        readonly localHeaderOffset: number;
        readonly compressedSize: number;
        readonly uncompressedSize: number;
        readonly compressionMethod: 0 | 8;
        readonly crc32: number;
        readonly flags: number;
      }[];
    }[];
    readonly syncMeta?: readonly {
      readonly key: string;
      readonly value: string;
    }[];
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

async function clearBusinessTables(page: Page): Promise<void> {
  await page.evaluate(async () => {
    await new Promise<void>((resolve, reject) => {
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
        const tx = idb.transaction([...storeNames], "readwrite");
        for (const storeName of storeNames) {
          tx.objectStore(storeName).clear();
        }
        tx.oncomplete = () => {
          idb.close();
          resolve();
        };
        tx.onerror = () => {
          idb.close();
          reject(tx.error ?? new Error("Failed to clear business tables"));
        };
      };
    });
  });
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

async function readFullDbSnapshot(page: Page): Promise<ExLibrisFullDbSnapshot> {
  return page.evaluate(async (metaKeys) => {
    return await new Promise<ExLibrisFullDbSnapshot>((resolve, reject) => {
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
          "zipIndexCache",
          "syncMeta",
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
          readAll<{ cacheKey: string }>("zipIndexCache"),
          readAll<{ key: string; value: string }>("syncMeta"),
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
              zipCache,
              metaRows,
            ]) => {
              idb.close();
              const byKey = <T>(
                rows: readonly T[],
                keyOf: (row: T) => string,
              ): T[] =>
                [...rows].sort((a, b) => keyOf(a).localeCompare(keyOf(b)));
              const metaMap = new Map(metaRows.map((m) => [m.key, m.value]));
              const syncMeta: Record<string, string | null> = {};
              for (const key of metaKeys) {
                syncMeta[key] = metaMap.get(key) ?? null;
              }
              resolve({
                driveSyncRoots: byKey(roots, (r) => r.folderId),
                series: byKey(series, (s) => s.id),
                volumes: byKey(volumes, (v) => v.id).map((v) => ({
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
                zipIndexCacheKeys: zipCache
                  .map((z) => z.cacheKey)
                  .sort((a, b) => a.localeCompare(b)),
                syncMeta,
              });
            },
          )
          .catch((error: unknown) => {
            idb.close();
            reject(error);
          });
      };
    });
  }, SYNC_META_KEYS);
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

async function signInOnSettings(page: Page): Promise<void> {
  await page.getByTestId("google-signin-button").click();
  await expect(page.getByTestId("google-auth-status-badge")).toHaveText(
    "連携済み",
  );
}

async function triggerHardwareBack(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const bridge = window.__exLibrisServices?.appBridge as
      MockAppBridge | undefined;
    if (!bridge || typeof bridge.triggerBackButton !== "function") {
      throw new Error("MockAppBridge.triggerBackButton is not available");
    }
    await bridge.triggerBackButton(true);
  });
}

async function waitForAnimationFrames(page: Page): Promise<void> {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => {
          requestAnimationFrame(() => resolve());
        });
      }),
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

async function seedIncompatibleV10Db(page: Page): Promise<void> {
  const bootstrapPath = "/__it-db-bootstrap__";
  const bootstrapRoutePattern = "**/__it-db-bootstrap__";
  const fulfillBootstrapHtml = async (
    route: Parameters<Parameters<Page["route"]>[1]>[0],
  ) => {
    await route.fulfill({
      status: 200,
      contentType: "text/html; charset=utf-8",
      body: "<!doctype html><html><body></body></html>",
    });
  };
  await page.route(bootstrapRoutePattern, fulfillBootstrapHtml);
  await page.goto(bootstrapPath);
  await page.evaluate(async () => {
    await new Promise<void>((resolve, reject) => {
      const delReq = indexedDB.deleteDatabase("ExLibrisDB");
      delReq.onblocked = () =>
        reject(new Error("deleteDatabase(ExLibrisDB) was blocked"));
      delReq.onerror = () =>
        reject(delReq.error ?? new Error("Failed to delete ExLibrisDB"));
      delReq.onsuccess = () => resolve();
    });
    await new Promise<void>((resolve, reject) => {
      const req = indexedDB.open("ExLibrisDB", 10);
      req.onblocked = () => reject(new Error("IndexedDB open v10 was blocked"));
      req.onerror = () =>
        reject(req.error ?? new Error("Failed to create incompatible v10 DB"));
      req.onupgradeneeded = () => {
        const idb = req.result;
        idb.createObjectStore("syncMeta", {
          keyPath: "incompatibleKey",
        });
      };
      req.onsuccess = () => {
        req.result.close();
        resolve();
      };
    });
  });
  await page.unroute(bootstrapRoutePattern, fulfillBootstrapHtml);
}

async function deleteExLibrisDbSafely(page: Page): Promise<void> {
  if (page.isClosed()) {
    return;
  }
  const bootstrapPath = "/__it-db-bootstrap__";
  const bootstrapRoutePattern = "**/__it-db-bootstrap__";
  const fulfillBootstrapHtml = async (
    route: Parameters<Parameters<Page["route"]>[1]>[0],
  ) => {
    await route.fulfill({
      status: 200,
      contentType: "text/html; charset=utf-8",
      body: "<!doctype html><html><body></body></html>",
    });
  };
  try {
    await page.route(bootstrapRoutePattern, fulfillBootstrapHtml);
    await page.goto(bootstrapPath);
    await page.evaluate(async () => {
      await new Promise<void>((resolve, reject) => {
        const deleteReq = indexedDB.deleteDatabase("ExLibrisDB");
        deleteReq.onerror = () =>
          reject(
            deleteReq.error ?? new Error("Failed to delete v10 ExLibrisDB"),
          );
        deleteReq.onsuccess = () => resolve();
        deleteReq.onblocked = () => resolve();
      });
    });
    await page.unroute(bootstrapRoutePattern, fulfillBootstrapHtml);
  } catch {
    // クリーンアップ失敗で元のテストエラーをマスクしない
  }
}

test.describe("SCN-20: Google Drive appDataFolder クラウドバックアップ復元・復旧誘導結合検証", () => {
  test.use({ viewport: { width: 375, height: 667 } });

  test("(1) SCR-01 復旧誘導バナー（蔵書あり/シークレット館のみ非照会・empty-while-linked＆新規ログイン表示・「あとで」・TR-03自動スクロール）＆ SCR-04 上部ジャンプ案内", async ({
    page,
  }) => {
    const pageErrors = trackPageErrors(page);
    const sampleBackup = buildMinimalSyntheticBackup({
      fileId: "recovery-backup-001",
      kind: "manual",
      appVersion: "0.7.0",
      createdAt: BASE_TIME,
      counts: {
        roots: 1,
        series: 2,
        volumes: 4,
        progress: 2,
        collections: 1,
        seriesCollections: 2,
        bookmarks: 1,
      },
    });

    await page.goto("/");
    await waitForServicesReady(page);
    await resetTestDatabase(page);

    // 0. 空 DB ＋スコープ未許可（キャンセル・見送り後含む）時は listBackups / uploadBackup 呼出 0 件（R1-06）
    await page.evaluate(() => {
      const adapter = window.__exLibrisServices?.mockGoogleAuthAdapter;
      if (!adapter) {
        throw new Error("mockGoogleAuthAdapter is not available");
      }
      adapter.setAppDataScopeGranted(false);
    });
    await page.getByTestId("header-settings-button").click();
    await expect(page).toHaveURL(/\/settings$/);
    await signInOnSettings(page);
    await expect(page.getByTestId("settings-backup-status-badge")).toHaveText(
      "権限未許可",
    );
    expect(await getMockBackupCallCounts(page)).toEqual({
      listBackups: 0,
      uploadBackup: 0,
    });
    await page.evaluate(() => {
      window.__exLibrisServices?.mockGoogleAuthAdapter?.queueNextAppDataScopeCancelled();
    });
    await page.getByTestId("settings-backup-authorize-button").click();
    await expect(page.getByTestId("settings-backup-status-badge")).toHaveText(
      "権限未許可",
    );
    expect(await getMockBackupCallCounts(page)).toEqual({
      listBackups: 0,
      uploadBackup: 0,
    });
    await page.evaluate(() => {
      window.__exLibrisServices?.mockGoogleAuthAdapter?.queueNextAppDataScopeDenied();
    });
    await page.getByTestId("settings-backup-authorize-button").click();
    await expect(page.getByTestId("settings-backup-status-badge")).toHaveText(
      "権限未許可",
    );
    expect(await getMockBackupCallCounts(page)).toEqual({
      listBackups: 0,
      uploadBackup: 0,
    });
    await page.getByTestId("settings-back-button").click();
    await expect(page).toHaveURL(/\/$/);
    await waitForAnimationFrames(page);
    await expect(page.getByTestId("cloud-backup-recovery-banner")).toHaveCount(
      0,
    );
    expect(await getMockBackupCallCounts(page)).toEqual({
      listBackups: 0,
      uploadBackup: 0,
    });
    await page.getByTestId("header-settings-button").click();
    await expect(page).toHaveURL(/\/settings$/);
    await page.getByTestId("google-signout-button").click();
    await expect(page.getByTestId("google-auth-status-badge")).toHaveText(
      "未連携",
    );
    await page.evaluate(() => {
      window.__exLibrisServices?.mockGoogleAuthAdapter?.setAppDataScopeGranted(
        true,
      );
    });
    await page.getByTestId("settings-back-button").click();
    await expect(page).toHaveURL(/\/$/);

    // 1. 蔵書あり時は appDataFolder への照会ゼロ（NFR-03）＆バナー非表示
    await putDbRecords(page, {
      driveSyncRoots: [makeRoot("root-normal", "通常書庫")],
      series: [makeSeries("series-normal", "通常作品")],
      volumes: [makeVolume("vol-normal", "series-normal", "root-normal", 1)],
    });
    await page.getByTestId("header-settings-button").click();
    await expect(page).toHaveURL(/\/settings$/);
    await signInOnSettings(page);
    await seedMockBackup(page, sampleBackup.metadata, sampleBackup.gzipBytes);
    const callsBeforeLibraryReturn = await getMockBackupCallCounts(page);
    await page.getByTestId("settings-back-button").click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByTestId("library-entrance-view")).toBeVisible();
    await waitForAnimationFrames(page);
    await expect(page.getByTestId("cloud-backup-recovery-banner")).toHaveCount(
      0,
    );
    expect(await getMockBackupCallCounts(page)).toEqual(
      callsBeforeLibraryReturn,
    );

    // 2. シークレット館のみ登録・表示 OFF 時も非照会／非表示（AC-BS-38 厳守）
    await clearBusinessTables(page);
    await putDbRecords(page, {
      driveSyncRoots: [
        makeRoot("root-secret-only", "秘密書庫", { isSecret: 1 }),
      ],
      series: [makeSeries("series-secret-only", "秘密作品")],
      volumes: [
        makeVolume(
          "vol-secret-only",
          "series-secret-only",
          "root-secret-only",
          1,
        ),
      ],
    });
    await page.getByTestId("header-settings-button").click();
    await expect(page).toHaveURL(/\/settings$/);
    await expect(
      page.getByTestId("settings-backup-restore-jump-banner"),
    ).toHaveCount(0);
    const callsBeforeSecretOnlyReturn = await getMockBackupCallCounts(page);
    await page.getByTestId("settings-back-button").click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByTestId("bookshelf-empty")).toBeVisible();
    await waitForAnimationFrames(page);
    await expect(page.getByTestId("cloud-backup-recovery-banner")).toHaveCount(
      0,
    );
    expect(await getMockBackupCallCounts(page)).toEqual(
      callsBeforeSecretOnlyReturn,
    );

    // 3. empty-while-linked 状態：SCR-04 上部ジャンプ案内＆ SCR-01 復旧バナー表示＆「あとで」セッション内非表示
    await clearBusinessTables(page);
    await page.goto("/settings");
    await waitForServicesReady(page);
    await expect(page.getByTestId("google-auth-status-badge")).toHaveText(
      "連携済み",
    );
    await expect(page.getByTestId("settings-storage-health-badge")).toHaveText(
      "要確認（DB空）",
    );
    await seedMockBackup(page, sampleBackup.metadata, sampleBackup.gzipBytes);
    await page.getByTestId("settings-backup-refresh-list-button").click();
    await expect(page.getByTestId("settings-backup-list-item")).toHaveCount(1);

    const jumpBanner = page.getByTestId("settings-backup-restore-jump-banner");
    await expect(jumpBanner).toBeVisible();
    await expect(jumpBanner).toContainText("1 件見つかりました");
    await page.getByTestId("settings-backup-restore-jump-button").click();
    await expect(page.getByTestId("cloud-backup-section")).toBeFocused();
    await expect
      .poll(async () => page.evaluate(() => window.scrollY))
      .toBeGreaterThan(0);

    // TR-09 で SCR-01 へ戻ると復旧誘導バナーが DriveSetupBanner 直上に表示される
    await page.getByTestId("settings-back-button").click();
    await expect(page).toHaveURL(/\/$/);
    const recoveryBanner = page.getByTestId("cloud-backup-recovery-banner");
    await expect(recoveryBanner).toBeVisible();
    await expect(recoveryBanner).toContainText(
      "復元できるバックアップが 1 件見つかりました",
    );
    await expect(recoveryBanner).toContainText("作品 2 件・巻 4 冊");

    const bannerOrder = await page.evaluate(() => {
      const recovery = document.querySelector(
        '[data-testid="cloud-backup-recovery-banner"]',
      );
      const setup = document.querySelector(
        '[data-testid="drive-setup-banner"]',
      );
      if (!recovery || !setup) {
        return null;
      }
      return Boolean(
        recovery.compareDocumentPosition(setup) &
        Node.DOCUMENT_POSITION_FOLLOWING,
      );
    });
    expect(bannerOrder).toBe(true);

    // 「あとで」で現セッション中のみ非表示（画面遷移往復しても非表示維持）
    await page.getByTestId("cloud-backup-recovery-dismiss-button").click();
    await expect(recoveryBanner).toHaveCount(0);
    await page.getByTestId("header-settings-button").click();
    await expect(page).toHaveURL(/\/settings$/);
    await page.getByTestId("settings-back-button").click();
    await expect(page).toHaveURL(/\/$/);
    await expect(recoveryBanner).toHaveCount(0);

    // 4. 再インストール直後相当の新規ログイン後：バナー再表示 → CTA 押下で TR-03 → SCR-04 自動スクロール（意図消費済み）
    await page.getByTestId("header-settings-button").click();
    await expect(page).toHaveURL(/\/settings$/);
    await page.getByTestId("google-signout-button").click();
    await expect(page.getByTestId("google-auth-status-badge")).toHaveText(
      "未連携",
    );
    await expect(
      page.getByTestId("settings-backup-restore-jump-banner"),
    ).toHaveCount(0);

    await seedMockBackup(page, sampleBackup.metadata, sampleBackup.gzipBytes);
    await signInOnSettings(page);
    await expect(
      page.getByTestId("settings-backup-restore-jump-banner"),
    ).toBeVisible();
    await page.getByTestId("settings-back-button").click();
    await expect(page).toHaveURL(/\/$/);

    // 遅延解決する listBackups() 下でも cloud-backup-section フォーカスが document.body へ脱落せず維持されること (R1-20)
    await page.evaluate(() => {
      const client = window.__exLibrisServices?.mockDriveAppDataClient;
      if (!client) {
        throw new Error("mockDriveAppDataClient missing");
      }
      const w = window as unknown as {
        __scn20ListEntered?: boolean;
        __scn20ReleaseListBackups?: () => void;
      };
      w.__scn20ListEntered = false;
      const original = client.listBackups.bind(client);
      let release: (() => void) | null = null;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      w.__scn20ReleaseListBackups = () => {
        release?.();
        client.listBackups = original;
      };
      client.listBackups = async (...args) => {
        w.__scn20ListEntered = true;
        await gate;
        return await original(...args);
      };
    });

    await expect(recoveryBanner).toBeVisible();
    try {
      await page.getByTestId("cloud-backup-recovery-restore-button").click();
      await expect(page).toHaveURL(/\/settings$/);
      await expect
        .poll(() =>
          page.evaluate(
            () =>
              (window as unknown as { __scn20ListEntered?: boolean })
                .__scn20ListEntered === true,
          ),
        )
        .toBe(true);
      await expect(page.getByTestId("cloud-backup-section")).toBeFocused();
      await expect
        .poll(() => page.evaluate(() => document.activeElement?.tagName))
        .not.toBe("BODY");
    } finally {
      await page.evaluate(() => {
        (
          window as unknown as { __scn20ReleaseListBackups?: () => void }
        ).__scn20ReleaseListBackups?.();
      });
    }
    await expect(page.getByTestId("settings-backup-list-item")).toHaveCount(1);
    await expect(page.getByTestId("cloud-backup-section")).toBeFocused();
    await expect
      .poll(() => page.evaluate(() => document.activeElement?.tagName))
      .not.toBe("BODY");
    await expect
      .poll(async () => page.evaluate(() => window.scrollY))
      .toBeGreaterThan(0);

    // ワンショット意図は消費済みのため、通常の TR-03 遷移では再フォーカス・自動スクロールしない
    await page.getByTestId("settings-back-button").click();
    await expect(page).toHaveURL(/\/$/);
    await page.getByTestId("header-settings-button").click();
    await expect(page).toHaveURL(/\/settings$/);
    await expect(page.getByTestId("cloud-backup-section")).toBeVisible();
    await expect(
      page.getByTestId("settings-backup-refresh-list-button"),
    ).toBeVisible();
    await waitForAnimationFrames(page);
    await expect(page.getByTestId("cloud-backup-section")).not.toBeFocused();
    expect(await page.evaluate(() => window.scrollY)).toBe(0);

    expect(pageErrors).toEqual([]);
  });

  test("(2) スナップショット一覧・未知 schemaVersion 非活性・手動削除不在・モーダル優先度 2 ＆ 上書き警告・migration-error 復元停止", async ({
    page,
  }) => {
    const pageErrors = trackPageErrors(page);

    try {
      await page.goto("/");
      await waitForServicesReady(page);
      await resetTestDatabase(page);

      // 非空 DB を投入（上書き警告確認用）
      await putDbRecords(page, {
        driveSyncRoots: [makeRoot("root-current", "現在書庫")],
        series: [makeSeries("series-current", "現在作品")],
        volumes: [
          makeVolume("vol-current", "series-current", "root-current", 1),
        ],
      });

      const supportedBackup = buildMinimalSyntheticBackup({
        fileId: "list-manual-v1",
        kind: "manual",
        schemaVersion: 1,
        appVersion: "0.7.0",
        createdAt: BASE_TIME + 10_000,
        counts: {
          roots: 2,
          series: 5,
          volumes: 12,
          progress: 6,
          collections: 3,
          seriesCollections: 4,
          bookmarks: 7,
        },
      });
      const unsupportedBackup = buildMinimalSyntheticBackup({
        fileId: "list-auto-v2",
        kind: "auto",
        schemaVersion: 2,
        appVersion: "0.9.0",
        createdAt: BASE_TIME,
        counts: {
          roots: 1,
          series: 1,
          volumes: 2,
          progress: 1,
          collections: 0,
          seriesCollections: 0,
          bookmarks: 0,
        },
      });

      await page.getByTestId("header-settings-button").click();
      await expect(page).toHaveURL(/\/settings$/);
      await seedMockBackup(
        page,
        unsupportedBackup.metadata,
        unsupportedBackup.gzipBytes,
      );
      await seedMockBackup(
        page,
        supportedBackup.metadata,
        supportedBackup.gzipBytes,
      );
      await signInOnSettings(page);

      // 一覧表示（createdAt 降順・全 7 件数・includesSecretWings 非表示・手動削除ボタン不在）
      const items = page.getByTestId("settings-backup-list-item");
      await expect(items).toHaveCount(2);

      const firstItem = items.nth(0);
      await expect(firstItem).toHaveAttribute(
        "data-backup-id",
        "list-manual-v1",
      );
      await expect(firstItem).toContainText("手動");
      await expect(firstItem).toContainText(/\d{4}\/\d{2}\/\d{2} \d{2}:\d{2}/);
      await expect(firstItem).toContainText("v0.7.0");
      await expect(firstItem).toContainText(/\d+(\.\d+)?\s(B|KB|MB|GB)/);
      await expect(firstItem).toContainText("登録フォルダ 2 件");
      await expect(firstItem).toContainText("作品 5 件");
      await expect(firstItem).toContainText("巻 12 冊");
      await expect(firstItem).toContainText("進捗 6 件");
      await expect(firstItem).toContainText("棚 3 件");
      await expect(firstItem).toContainText("棚所属 4 件");
      await expect(firstItem).toContainText("しおり 7 件");
      await expect(
        firstItem.getByTestId("settings-backup-unsupported-badge"),
      ).toHaveCount(0);
      await expect(
        firstItem.getByTestId("settings-backup-restore-button"),
      ).toBeEnabled();

      const secondItem = items.nth(1);
      await expect(secondItem).toHaveAttribute(
        "data-backup-id",
        "list-auto-v2",
      );
      await expect(secondItem).toContainText("自動");
      await expect(secondItem).toContainText("v0.9.0");
      await expect(
        secondItem.getByTestId("settings-backup-unsupported-badge"),
      ).toHaveText("未対応バージョン（v2）");
      await expect(
        secondItem.getByTestId("settings-backup-restore-button"),
      ).toBeDisabled();

      const listPanel = page.getByTestId("settings-backup-list-panel");
      const listPanelText = (await listPanel.textContent()) ?? "";
      expect(listPanelText).not.toContain("includesSecretWings");
      expect(listPanelText).not.toContain("isSecret");
      expect(listPanelText).not.toContain("削除");

      // CloudBackupRestoreModal：非空 DB 上書き警告 & 優先度 2（Escape / Android 戻る / バックドロップ）
      const restoreBtn = firstItem.getByTestId(
        "settings-backup-restore-button",
      );
      await restoreBtn.focus();
      await restoreBtn.click();
      const modal = page.getByTestId("cloud-backup-restore-modal");
      await expect(modal).toBeVisible();
      await expect(page.getByTestId("settings-main-content")).toHaveAttribute(
        "inert",
        "",
      );
      const overwriteWarning = page.getByTestId(
        "cloud-backup-restore-overwrite-warning",
      );
      await expect(overwriteWarning).toBeVisible();
      await expect(overwriteWarning).toContainText(
        "登録フォルダ 1 件 / 作品 1 件 / 巻 1 冊",
      );
      await expect(modal).toContainText("置換されるもの");
      await expect(modal).toContainText("保持されるもの");
      await expect(modal).toContainText("Drive 同期カーソル");
      await expect(modal).toContainText("シークレット館表示 OFF");

      await page.keyboard.press("Escape");
      await expect(modal).toHaveCount(0);
      await expect(page).toHaveURL(/\/settings$/);
      await expect(
        page.getByTestId("settings-main-content"),
      ).not.toHaveAttribute("inert");
      await expect(restoreBtn).toBeFocused();

      await restoreBtn.click();
      await expect(modal).toBeVisible();
      await triggerHardwareBack(page);
      await expect(modal).toHaveCount(0);
      await expect(page).toHaveURL(/\/settings$/);
      await expect(restoreBtn).toBeFocused();

      await restoreBtn.click();
      await expect(modal).toBeVisible();
      await page
        .getByTestId("cloud-backup-restore-backdrop")
        .click({ position: { x: 4, y: 4 } });
      await expect(modal).toHaveCount(0);
      await expect(page).toHaveURL(/\/settings$/);
      await expect(restoreBtn).toBeFocused();

      // migration-error（実 Dexie UpgradeError）時は「DB障害のため停止」かつ復元ボタン非活性
      // （db-error 分類は src/ 改変不要のため既存 UT：CloudBackupSection.test.tsx / SettingsPage.test.tsx / cloudBackupRestore.test.ts で担保）
      await seedIncompatibleV10Db(page);
      await page.goto("/settings");
      await waitForServicesReady(page);
      await expect(
        page.getByTestId("settings-storage-health-badge"),
      ).toHaveText("移行エラー");
      await expect(page.getByTestId("settings-backup-status-badge")).toHaveText(
        "DB障害のため停止",
      );
      await seedMockBackup(
        page,
        supportedBackup.metadata,
        supportedBackup.gzipBytes,
      );
      await page.getByTestId("settings-backup-refresh-list-button").click();
      await expect(page.getByTestId("settings-backup-list-item")).toHaveCount(
        1,
      );
      await expect(
        page.getByTestId("settings-backup-restore-button"),
      ).toBeDisabled();
      await expect(
        page.getByTestId("settings-backup-restore-jump-banner"),
      ).toHaveCount(0);

      expect(pageErrors).toEqual([]);
    } finally {
      await deleteExLibrisDbSafely(page);
    }
  });

  test("(3) 単一 rw 原子的復元 E2E（優先度 1 ブロック・表紙 pending 初期化・カーソル 4 キー削除・端末固有 4 種保持・Drive 同期非起動・empty-while-linked 復帰・重複抑止ベースライン・シークレット初期 OFF・TR-09 復帰）", async ({
    context,
    page,
  }) => {
    test.setTimeout(60_000);
    const pageErrors = trackPageErrors(page);
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);

    const secretApiKey = "AIzaSyRESTORE_KEEP_API_KEY_555";
    const secretOAuthToken = "ya29.restore-secret-oauth-token-666";
    const normalTitle = "復元対象通常サーガ";
    const secretTitle = "復元対象秘密サーガ";
    const normalNote = "復元しおりメモ通常";
    const secretNote = "復元しおりメモ秘密";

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
    await signInOnSettings(page);

    // 複数館（シークレット館含む）・作品・巻メタ・進捗・コレクション・シリーズ所属・しおり・リーダー既定設定を準備
    await putDbRecords(page, {
      driveSyncRoots: [
        makeRoot("root-normal", "通常書庫", { displayName: "第1書庫" }),
        makeRoot("root-secret", "秘密書庫フォルダ", { isSecret: 1 }),
      ],
      series: [
        makeSeries("series-normal", normalTitle, {
          authors: ["著者A"],
          tags: ["ファンタジー"],
          lastReadAt: BASE_TIME + 2_000,
        }),
        makeSeries("series-secret", secretTitle, {
          lastReadAt: BASE_TIME + 3_000,
        }),
      ],
      volumes: [
        makeVolume("vol-normal", "series-normal", "root-normal", 1, {
          coverCropMode: "left-half",
          coverPageIndex: 1,
        }),
        makeVolume("vol-secret", "series-secret", "root-secret", 1),
      ],
      readingProgress: [
        {
          targetKey: "vol:vol-normal",
          volumeId: "vol-normal",
          currentPageIndex: 3,
          totalPageCount: 20,
          readStatus: "reading",
          spreadPageOffset: 1,
          lastReadAt: BASE_TIME + 2_000,
          updatedAt: BASE_TIME + 2_000,
        },
        {
          targetKey: "vol:vol-secret",
          volumeId: "vol-secret",
          currentPageIndex: 1,
          totalPageCount: 10,
          readStatus: "reading",
          spreadPageOffset: 0,
          lastReadAt: BASE_TIME + 3_000,
          updatedAt: BASE_TIME + 3_000,
        },
      ],
      bookmarks: [
        {
          id: "bm-normal",
          volumeId: "vol-normal",
          pageIndex: 3,
          note: normalNote,
          createdAt: BASE_TIME,
          updatedAt: BASE_TIME,
          deletedAt: null,
        },
        {
          id: "bm-secret",
          volumeId: "vol-secret",
          pageIndex: 1,
          note: secretNote,
          createdAt: BASE_TIME + 1_000,
          updatedAt: BASE_TIME + 1_000,
          deletedAt: null,
        },
      ],
      collections: [
        {
          id: "col-manual-1",
          name: "復元手動棚",
          kind: "manual",
          smartFilterJson: null,
          sortOrder: 1,
          createdAt: BASE_TIME,
          updatedAt: BASE_TIME,
          deletedAt: null,
        },
        {
          id: "col-smart-1",
          name: "復元スマート棚",
          kind: "smart",
          smartFilterJson: serializeSmartFilterJson({
            query: "",
            rootFolderId: "root-normal",
            readStatus: "all",
            tags: [],
          }),
          sortOrder: 2,
          createdAt: BASE_TIME,
          updatedAt: BASE_TIME,
          deletedAt: null,
        },
      ],
      seriesCollections: [
        {
          id: "col-manual-1:series-normal",
          collectionId: "col-manual-1",
          seriesId: "series-normal",
          addedAt: BASE_TIME,
          updatedAt: BASE_TIME,
          deletedAt: null,
        },
      ],
    });
    await seedCoverBlobOnVolume(page, "vol-normal", BASE_TIME + 500);
    await seedCoverBlobOnVolume(page, "vol-secret", BASE_TIME + 600);

    // リーダー既定設定を ltr へ変更保存してバックアップに含める
    await expect(page.getByTestId("settings-reader-save-button")).toBeEnabled();
    await page.getByTestId("settings-reader-direction-ltr").click();
    await page.getByTestId("settings-reader-save-button").click();
    await expect(page.getByTestId("reader-settings-feedback")).toBeVisible();

    await page.reload();
    await waitForServicesReady(page);
    await expect(
      page.getByTestId("settings-backup-run-now-button"),
    ).toBeEnabled();
    await page.getByTestId("settings-backup-run-now-button").click();
    await expect(page.getByTestId("cloud-backup-feedback")).toHaveText(
      "手動バックアップを Google Drive に保存しました。",
    );

    const producedBackups = await listMockBackups(page);
    expect(producedBackups).toHaveLength(1);
    const rawBackupBytes = new Uint8Array(producedBackups[0]!.gzipBytes);
    const backdatedCreatedAt = Date.now() - 20 * 60 * 1_000;
    const restoredTargetMetadata: CloudBackupMetadata = {
      ...producedBackups[0]!.metadata,
      createdAt: backdatedCreatedAt,
    };
    const expectedBackupReaderSettings = await readSyncMetaValue(
      page,
      "defaultReaderSettingsJson",
    );
    expect(expectedBackupReaderSettings).toContain('"readingDirection":"ltr"');
    const preClearDb = await readFullDbSnapshot(page);

    // ローカル業務 DB を空化し、端末ローカル固有 4 種＋Drive 同期カーソル 4 キー＋異なるリーダー設定を投入
    await clearBusinessTables(page);
    const keptLocalProgress: ReadingProgressRecord = {
      targetKey: "local:keep-local-archive.cbz:9876",
      volumeId: null,
      currentPageIndex: 5,
      totalPageCount: 25,
      readStatus: "reading",
      spreadPageOffset: 0,
      lastReadAt: BASE_TIME + 9_000,
      updatedAt: BASE_TIME + 9_000,
    };
    const keptMetadataSettingsJson = JSON.stringify({
      version: 1,
      googleBooksApiKey: secretApiKey,
    });
    const keptCloudBackupSettingsJson = JSON.stringify({
      version: 1,
      autoBackupEnabled: true,
      includeSecretWings: true,
      lastSuccessAt: null,
      lastSuccessKind: null,
      lastSuccessByteSize: null,
      lastSuccessContentHash: null,
      lastSuccessCounts: null,
    });
    await putDbRecords(page, {
      readingProgress: [keptLocalProgress],
      zipIndexCache: [
        {
          cacheKey: "gdrive:drive-vol-normal:md5-vol-normal",
          pageCount: 1,
          cachedAt: BASE_TIME + 8_000,
          entries: [
            {
              entryName: "001.png",
              localHeaderOffset: 0,
              compressedSize: 100,
              uncompressedSize: 100,
              compressionMethod: 0,
              crc32: 12345,
              flags: 0,
            },
          ],
        },
      ],
      syncMeta: [
        { key: "metadataSettingsJson", value: keptMetadataSettingsJson },
        { key: "cloudBackupSettingsJson", value: keptCloudBackupSettingsJson },
        { key: "driveStartPageToken", value: "cursor-token-must-be-deleted" },
        { key: "lastDriveSyncAt", value: String(BASE_TIME) },
        { key: "syncedRootFolderIds", value: JSON.stringify(["root-normal"]) },
        { key: "syncedFolderIds", value: JSON.stringify(["sub-folder-1"]) },
        {
          key: "defaultReaderSettingsJson",
          value: JSON.stringify({
            version: 3,
            readingDirection: "rtl",
            spreadMode: "auto",
            splitSpreadPages: false,
            autoCrop: false,
            shader: {
              sharpness: 0,
              whitePoint: 1,
              blackPoint: 0,
              gamma: 1,
            },
            input: {
              tapPreset: "standard",
              customTapGrid: [
                "next",
                "next",
                "next",
                "prev",
                "toggle-hud",
                "next",
                "prev",
                "toggle-hud",
                "next",
              ],
              volumeKeyPagingMode: "off",
            },
          }),
        },
      ],
    });

    // empty-while-linked 状態で SCR-04 を再ロード
    await page.goto("/settings");
    await waitForServicesReady(page);
    await expect(page.getByTestId("settings-storage-health-badge")).toHaveText(
      "要確認（DB空）",
    );
    await seedMockBackup(page, restoredTargetMetadata, rawBackupBytes);
    await page.getByTestId("settings-backup-refresh-list-button").click();
    await expect(page.getByTestId("settings-backup-list-item")).toHaveCount(1);

    // downloadBackup を遅延させ、Drive 同期 API と uploadBackup の呼び出し回数を監視
    await page.evaluate(() => {
      const appData = window.__exLibrisServices?.mockDriveAppDataClient;
      const syncClient = window.__exLibrisServices?.mockDriveSyncClient;
      if (!appData || !syncClient) {
        throw new Error("Mock clients missing");
      }
      const w = window as unknown as {
        __scn20ReleaseDownload?: () => void;
        __scn20DriveSyncCalls?: number;
        __scn20UploadCalls?: number;
      };
      w.__scn20DriveSyncCalls = 0;
      w.__scn20UploadCalls = 0;

      const origDownload = appData.downloadBackup.bind(appData);
      let release: (() => void) | null = null;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      w.__scn20ReleaseDownload = () => {
        release?.();
        appData.downloadBackup = origDownload;
      };
      appData.downloadBackup = async (...args) => {
        await gate;
        return await origDownload(...args);
      };

      const origUpload = appData.uploadBackup.bind(appData);
      appData.uploadBackup = async (...args) => {
        w.__scn20UploadCalls = (w.__scn20UploadCalls ?? 0) + 1;
        return await origUpload(...args);
      };

      const countSync = <T extends (...a: never[]) => Promise<unknown>>(
        fn: T,
      ): T =>
        (async (...a: never[]) => {
          w.__scn20DriveSyncCalls = (w.__scn20DriveSyncCalls ?? 0) + 1;
          return await fn(...a);
        }) as T;

      syncClient.getStartPageToken = countSync(
        syncClient.getStartPageToken.bind(syncClient),
      );
      syncClient.listItemsInParents = countSync(
        syncClient.listItemsInParents.bind(syncClient),
      );
      syncClient.getFileMetadata = countSync(
        syncClient.getFileMetadata.bind(syncClient),
      );
      syncClient.listChanges = countSync(
        syncClient.listChanges.bind(syncClient),
      );
    });

    // 復元開始 → 優先度 1 戻るブロック検証
    await page.getByTestId("settings-backup-restore-button").click();
    const modal = page.getByTestId("cloud-backup-restore-modal");
    await expect(modal).toBeVisible();
    await expect(
      page.getByTestId("cloud-backup-restore-overwrite-warning"),
    ).toHaveCount(0);
    await page.getByTestId("confirm-restore-cloud-backup-button").click();

    await expect(page.getByTestId("settings-backup-status-badge")).toHaveText(
      "復元中",
    );
    await expect(page.getByTestId("settings-back-button")).toBeDisabled();
    await expect(
      page.getByTestId("confirm-restore-cloud-backup-button"),
    ).toBeDisabled();
    await expect(
      page.getByTestId("confirm-restore-cloud-backup-button"),
    ).toHaveText("復元中...");
    await expect(
      page.getByTestId("cancel-restore-cloud-backup-button"),
    ).toBeDisabled();

    await page.keyboard.press("Escape");
    await triggerHardwareBack(page);
    await page.goBack();
    await expect(page).toHaveURL(/\/settings$/);
    await expect(modal).toBeVisible();

    // ゲート解放 → 完了検証
    await page.evaluate(() => {
      (
        window as unknown as { __scn20ReleaseDownload?: () => void }
      ).__scn20ReleaseDownload?.();
    });

    await expect(modal).toHaveCount(0);
    const feedback = page.getByTestId("cloud-backup-feedback");
    await expect(feedback).toHaveAttribute("role", "status");
    await expect(feedback).toContainText(
      "バックアップを復元しました（登録フォルダ 2 件 / 作品 2 件 / 巻 2 冊 / 進捗 2 件 / 棚 2 件 / 棚所属 1 件 / しおり 2 件）。本棚へ戻るか、必要に応じて Google Drive 蔵書同期を実行してください（クラウドに表紙バックアップがある場合は裏で表紙を順次復元します）。",
    );
    await expect(page.getByTestId("settings-storage-health-badge")).toHaveText(
      "正常",
    );
    // Path 1: 即解決する listBackups() 下では React 19 が loading 遷移をコアレスして元トリガーボタンが維持されるため、
    // settings-backup-restore-button へフォーカス復帰すること（遅延切断時は下記再復元の Path 2 で fallbackFocusRefs 復帰を検証）
    await expect(
      page.getByTestId("settings-backup-restore-button"),
    ).toBeFocused();
    await expect
      .poll(() => page.evaluate(() => document.activeElement?.tagName))
      .not.toBe("BODY");
    await expect(
      page.getByTestId("settings-backup-restore-jump-banner"),
    ).toHaveCount(0);
    await expect(page.getByTestId("toggle-secret-mode-button")).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    await expect(
      page.getByTestId("settings-reader-direction-ltr"),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByTestId("sync-root-item")).toHaveCount(2);

    // IndexedDB 整合検証
    const postRestoreDb = await readFullDbSnapshot(page);
    expect(postRestoreDb.driveSyncRoots).toEqual(preClearDb.driveSyncRoots);
    expect(postRestoreDb.series).toEqual(preClearDb.series);
    expect(postRestoreDb.collections).toEqual(preClearDb.collections);
    expect(postRestoreDb.seriesCollections).toEqual(
      preClearDb.seriesCollections,
    );
    expect(postRestoreDb.bookmarks).toEqual(preClearDb.bookmarks);
    expect(postRestoreDb.volumes).toEqual(
      preClearDb.volumes.map((v) => ({
        ...v,
        hasCoverBlob: false,
        coverStatus: "pending",
        coverUpdatedAt: null,
      })),
    );
    expect(postRestoreDb.readingProgress).toEqual(
      [...preClearDb.readingProgress, keptLocalProgress].sort((a, b) =>
        a.targetKey.localeCompare(b.targetKey),
      ),
    );
    expect(postRestoreDb.zipIndexCacheKeys).toEqual([
      "gdrive:drive-vol-normal:md5-vol-normal",
    ]);
    expect(postRestoreDb.syncMeta.defaultReaderSettingsJson).toBe(
      expectedBackupReaderSettings,
    );
    expect(postRestoreDb.syncMeta.metadataSettingsJson).toBe(
      keptMetadataSettingsJson,
    );
    expect(postRestoreDb.syncMeta.driveStartPageToken).toBeNull();
    expect(postRestoreDb.syncMeta.lastDriveSyncAt).toBeNull();
    expect(postRestoreDb.syncMeta.syncedRootFolderIds).toBeNull();
    expect(postRestoreDb.syncMeta.syncedFolderIds).toBeNull();

    const parsedBackupSettings = JSON.parse(
      postRestoreDb.syncMeta.cloudBackupSettingsJson ?? "{}",
    ) as Record<string, unknown>;
    expect(parsedBackupSettings.autoBackupEnabled).toBe(true);
    expect(parsedBackupSettings.includeSecretWings).toBe(true);
    expect(parsedBackupSettings.lastSuccessContentHash).toBe(
      restoredTargetMetadata.contentHash,
    );
    expect(parsedBackupSettings.lastSuccessAt).toBe(
      restoredTargetMetadata.createdAt,
    );
    expect(parsedBackupSettings.lastSuccessKind).toBe("manual");

    // Drive 同期 API が自動起動されていないこと（NFR-03）
    const driveSyncCalls = await page.evaluate(
      () =>
        (window as unknown as { __scn20DriveSyncCalls?: number })
          .__scn20DriveSyncCalls ?? 0,
    );
    expect(driveSyncCalls).toBe(0);

    // 重複自動バックアップ抑止ベースライン検証（20分前基準 + visibilitychange + 5sデバウンスで skipped-unchanged & upload=0）
    await setCloudBackupAutoRun(page, true);
    await page.evaluate(() => {
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await expect
      .poll(() => copyDiagnosticsReportOnSettings(page), {
        timeout: 10_000,
        intervals: [500, 1_000],
      })
      .toContain("reason=skipped-unchanged");
    const uploadCalls = await page.evaluate(
      () =>
        (window as unknown as { __scn20UploadCalls?: number })
          .__scn20UploadCalls ?? 0,
    );
    expect(uploadCalls).toBe(0);
    expect(await listMockBackups(page)).toHaveLength(1);
    await setCloudBackupAutoRun(page, false);

    // シークレット表示 ON + autoBackupEnabled OFF + 別ダミー館存在下で再復元しても
    // シークレット初期 OFF へ戻り、autoBackupEnabled=OFF は保持されること
    await page.getByTestId("settings-backup-auto-toggle").click();
    await expect(
      page.getByTestId("settings-backup-auto-toggle"),
    ).toHaveAttribute("aria-pressed", "false");
    await page.getByTestId("toggle-secret-mode-button").click();
    await expect(page.getByTestId("toggle-secret-mode-button")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await putDbRecords(page, {
      driveSyncRoots: [makeRoot("root-temp-extra", "一時追加館")],
    });
    // 復元後一覧再取得中に元トリガーボタンがアンマウントされた場合、fallbackFocusRefs で
    // settings-backup-refresh-list-button へフォーカス復帰すること (R1-14)
    await page.evaluate(() => {
      const appData = window.__exLibrisServices?.mockDriveAppDataClient;
      if (!appData) {
        throw new Error("mockDriveAppDataClient missing");
      }
      const w = window as unknown as {
        __scn20ReleasePostRestoreList?: () => void;
      };
      const origList = appData.listBackups.bind(appData);
      let release: (() => void) | null = null;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      w.__scn20ReleasePostRestoreList = () => {
        release?.();
        appData.listBackups = origList;
      };
      appData.listBackups = async (...args) => {
        await gate;
        return await origList(...args);
      };
    });
    await page.getByTestId("settings-backup-restore-button").click();
    try {
      await page.getByTestId("confirm-restore-cloud-backup-button").click();
      await expect(
        page.getByTestId("settings-backup-list-loading"),
      ).toBeVisible();
    } finally {
      await page.evaluate(() => {
        (
          window as unknown as { __scn20ReleasePostRestoreList?: () => void }
        ).__scn20ReleasePostRestoreList?.();
      });
    }
    await expect(modal).toHaveCount(0);
    await expect(
      page.getByTestId("settings-backup-refresh-list-button"),
    ).toBeFocused();
    await expect
      .poll(() => page.evaluate(() => document.activeElement?.tagName))
      .not.toBe("BODY");
    await expect(page.getByTestId("toggle-secret-mode-button")).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    await expect(
      page.getByTestId("settings-backup-auto-toggle"),
    ).toHaveAttribute("aria-pressed", "false");
    const afterSecondRestore = await readFullDbSnapshot(page);
    expect(afterSecondRestore.driveSyncRoots.map((r) => r.folderId)).toEqual([
      "root-normal",
      "root-secret",
    ]);

    // 診断ログに復元成功記録があり、機密情報が一切含まれないこと
    const finalReport = await copyDiagnosticsReportOnSettings(page);
    const backupLogLines = finalReport
      .split("\n")
      .filter((line) => line.includes("[backup]"));
    expect(backupLogLines.join("\n")).toContain("Backup restore started");
    expect(backupLogLines.join("\n")).toContain("Backup restored");
    for (const sensitive of [
      normalTitle,
      secretTitle,
      normalNote,
      secretNote,
      secretApiKey,
      secretOAuthToken,
      "秘密書庫フォルダ",
      "isSecret",
      "includesSecretWings",
    ]) {
      expect(finalReport).not.toContain(sensitive);
    }

    // TR-09 で SCR-01 へ戻った際に通常館作品が表示され、シークレット館が露出しないこと
    await page.getByTestId("settings-back-button").click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByTestId("library-entrance-view")).toBeVisible();
    await expect(
      page.locator(
        '[data-testid="library-wing-gate-card"][data-root-folder-id="root-normal"]',
      ),
    ).toBeVisible();
    await expect(
      page.locator(
        '[data-testid="library-wing-gate-card"][data-root-folder-id="root-secret"]',
      ),
    ).toHaveCount(0);
    await expect(page.getByTestId("secret-mode-banner")).toHaveCount(0);
    await expect(page.getByTestId("library-wing-gate-card")).toHaveCount(1);

    expect(pageErrors).toEqual([]);
  });

  test("(4) 異常系ロールバック（破損 gzip / SHA-256 不一致 / driveFileId 重複 / 未知 schemaVersion / downloadBackup 404）＆ 非機密 [backup] ログ検証", async ({
    context,
    page,
  }) => {
    const pageErrors = trackPageErrors(page);
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);

    const protectedTitle = "ローカル既存保護作品XYZ";
    const protectedFolderName = "隠し既存フォルダSECRET";
    const protectedNote = "既存秘密しおりメモ999";
    const secretApiKey = "AIzaSyLOCAL_PROTECTED_KEY_999";
    const secretOAuthToken = "ya29.local-secret-oauth-token-777";

    await page.goto("/");
    await waitForServicesReady(page);
    await resetTestDatabase(page);

    await page.evaluate((token) => {
      window.__exLibrisServices?.mockGoogleAuthAdapter?.setNextIssuedToken(
        token,
      );
    }, secretOAuthToken);

    await putDbRecords(page, {
      driveSyncRoots: [
        makeRoot("root-local-keep", "通常既存フォルダ"),
        makeRoot("root-local-secret", protectedFolderName, { isSecret: 1 }),
      ],
      series: [makeSeries("series-local-keep", protectedTitle)],
      volumes: [
        makeVolume("vol-local-keep", "series-local-keep", "root-local-keep", 1),
      ],
      bookmarks: [
        {
          id: "bm-local-keep",
          volumeId: "vol-local-keep",
          pageIndex: 0,
          note: protectedNote,
          createdAt: BASE_TIME,
          updatedAt: BASE_TIME,
          deletedAt: null,
        },
      ],
      syncMeta: [
        {
          key: "metadataSettingsJson",
          value: JSON.stringify({
            version: 1,
            googleBooksApiKey: secretApiKey,
          }),
        },
      ],
    });

    await page.getByTestId("header-settings-button").click();
    await expect(page).toHaveURL(/\/settings$/);
    await signInOnSettings(page);

    // 正常バックアップを一度生成して正規エンベロープ構造を取得
    await expect(
      page.getByTestId("settings-backup-run-now-button"),
    ).toBeEnabled();
    await page.getByTestId("settings-backup-run-now-button").click();
    await expect(page.getByTestId("cloud-backup-feedback")).toHaveText(
      "手動バックアップを Google Drive に保存しました。",
    );
    const validList = await listMockBackups(page);
    expect(validList).toHaveLength(1);
    const validPayload = JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(
        gunzipSync(new Uint8Array(validList[0]!.gzipBytes)),
      ),
    ) as CloudBackupPayloadV1;

    // 異常系 5 ケースをモック appDataFolder に投入
    const corruptGzipBytes = new Uint8Array([
      0x1f, 0x8b, 0xff, 0x00, 0xaa, 0xbb,
    ]);
    const tamperedHashPayload = {
      ...validPayload,
      data: {
        ...validPayload.data,
        series: validPayload.data.series.map((s) => ({
          ...s,
          title: "改ざんタイトル",
        })),
      },
    };
    const tamperedHashBytes = gzipJson(tamperedHashPayload);

    const dupVolumes = [
      validPayload.data.volumes[0]!,
      { ...validPayload.data.volumes[0]!, id: "vol-dup-id" },
    ].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    const dupData = {
      ...validPayload.data,
      volumes: dupVolumes,
    };
    const dupContentHash = sha256Hex(
      JSON.stringify({
        includesSecretWings: validPayload.includesSecretWings,
        data: dupData,
      }),
    );
    const dupBytes = gzipJson({
      ...validPayload,
      contentHash: dupContentHash,
      data: dupData,
    });

    const unknownSchemaBytes = gzipJson({
      ...validPayload,
      schemaVersion: 2,
    });

    const makeMeta = (
      fileId: string,
      createdAt: number,
      byteSize: number,
      contentHash = validPayload.contentHash,
    ): CloudBackupMetadata => ({
      ...validList[0]!.metadata,
      fileId,
      name: `ex-libris-backup-manual-${createdAt}-${fileId}.json.gz`,
      schemaVersion: 1,
      createdAt,
      byteSize,
      contentHash,
    });

    const errorCases: readonly {
      readonly fileId: string;
      readonly expectedMessage: string;
      readonly expectedCode: string;
    }[] = [
      {
        fileId: "err-corrupt-gzip",
        expectedMessage: "バックアップデータが破損しているか上限を超えています",
        expectedCode: "PAYLOAD_INVALID",
      },
      {
        fileId: "err-sha-mismatch",
        expectedMessage: "バックアップデータが破損しているか上限を超えています",
        expectedCode: "PAYLOAD_INVALID",
      },
      {
        fileId: "err-dup-drive-id",
        expectedMessage: "バックアップデータが破損しているか上限を超えています",
        expectedCode: "PAYLOAD_INVALID",
      },
      {
        fileId: "err-unknown-schema",
        expectedMessage: "未対応のバックアップ形式バージョンです",
        expectedCode: "UNSUPPORTED_SCHEMA",
      },
      {
        fileId: "err-not-found-404",
        expectedMessage: "バックアップファイルが見つかりません",
        expectedCode: "NOT_FOUND",
      },
    ];

    await seedMockBackup(
      page,
      makeMeta(
        "err-corrupt-gzip",
        BASE_TIME + 50_000,
        corruptGzipBytes.byteLength,
      ),
      corruptGzipBytes,
    );
    await seedMockBackup(
      page,
      makeMeta(
        "err-sha-mismatch",
        BASE_TIME + 40_000,
        tamperedHashBytes.byteLength,
      ),
      tamperedHashBytes,
    );
    await seedMockBackup(
      page,
      makeMeta(
        "err-dup-drive-id",
        BASE_TIME + 30_000,
        dupBytes.byteLength,
        dupContentHash,
      ),
      dupBytes,
    );
    await seedMockBackup(
      page,
      makeMeta(
        "err-unknown-schema",
        BASE_TIME + 20_000,
        unknownSchemaBytes.byteLength,
      ),
      unknownSchemaBytes,
    );
    await seedMockBackup(
      page,
      makeMeta(
        "err-not-found-404",
        BASE_TIME + 10_000,
        validList[0]!.gzipBytes.length,
      ),
      new Uint8Array(validList[0]!.gzipBytes),
    );

    const baselineDb = await readFullDbSnapshot(page);
    await page.getByTestId("settings-backup-refresh-list-button").click();
    await expect(page.getByTestId("settings-backup-list-item")).toHaveCount(6);

    // 404 ケース用に一覧取得後にサーバー側エントリを削除して実 NOT_FOUND を発生させる
    await page.evaluate(async () => {
      await window.__exLibrisServices?.mockDriveAppDataClient?.deleteBackup(
        "err-not-found-404",
      );
    });

    for (const tc of errorCases) {
      const row = page.locator(
        `[data-testid="settings-backup-list-item"][data-backup-id="${tc.fileId}"]`,
      );
      await expect(row).toBeVisible();
      await row.getByTestId("settings-backup-restore-button").click();
      const modal = page.getByTestId("cloud-backup-restore-modal");
      await expect(modal).toBeVisible();
      await page.getByTestId("confirm-restore-cloud-backup-button").click();

      await expect(modal).toHaveCount(0);
      const alert = page.getByTestId("cloud-backup-error");
      await expect(alert).toHaveAttribute("role", "alert");
      await expect(alert).toHaveText(tc.expectedMessage);

      // 既存ローカルデータが 100% 保持されていること
      expect(await readFullDbSnapshot(page)).toEqual(baselineDb);
    }

    // [backup] 診断ログに固定エラーコードのみが全 5 ケース分・実行順で記録され、機密情報が一切出力されないこと
    const report = await copyDiagnosticsReportOnSettings(page);
    const backupLogLines = report
      .split("\n")
      .filter((line) => line.includes("[backup]"));
    const startedLines = backupLogLines.filter((line) =>
      line.includes("Backup restore started"),
    );
    const failedLines = backupLogLines.filter(
      (line) =>
        line.includes("[ERROR]") && line.includes("Backup restore failed"),
    );
    expect(startedLines).toHaveLength(errorCases.length);
    expect(failedLines).toHaveLength(errorCases.length);
    const recordedErrorCodes = failedLines.map((line) => {
      const match = /errorCode=([A-Z_]+)/.exec(line);
      return match?.[1] ?? null;
    });
    expect(recordedErrorCodes).toEqual(errorCases.map((tc) => tc.expectedCode));

    for (const sensitive of [
      protectedTitle,
      protectedFolderName,
      "通常既存フォルダ",
      protectedNote,
      secretApiKey,
      secretOAuthToken,
      "改ざんタイトル",
      "isSecret",
      "includesSecretWings",
    ]) {
      expect(report).not.toContain(sensitive);
    }

    expect(pageErrors).toEqual([]);
  });

  test("(5) 非空 DB で /settings 初期評価中（storagePhase=initializing）に空DB誤表示・手動実行誤活性・復旧誘導誤表示を抑止すること (R1-11)", async ({
    page,
  }) => {
    const pageErrors = trackPageErrors(page);

    await page.addInitScript(() => {
      const storage = navigator.storage;
      if (!storage || typeof storage.estimate !== "function") {
        return;
      }
      const originalEstimate = storage.estimate.bind(storage);
      let releaseGate: (() => void) | null = null;
      let gatePromise: Promise<void> | null = null;
      const w = window as unknown as {
        __itStorageEstimateHeld?: boolean;
        __itReleaseStorageEstimate?: () => void;
      };
      w.__itStorageEstimateHeld = false;
      w.__itReleaseStorageEstimate = () => {
        window.sessionStorage.removeItem("__itHoldStorageEstimate");
        const release = releaseGate;
        releaseGate = null;
        gatePromise = null;
        w.__itStorageEstimateHeld = false;
        release?.();
      };
      storage.estimate = async () => {
        if (window.sessionStorage.getItem("__itHoldStorageEstimate") === "1") {
          w.__itStorageEstimateHeld = true;
          if (gatePromise === null) {
            gatePromise = new Promise<void>((resolve) => {
              releaseGate = resolve;
            });
          }
          await gatePromise;
        }
        return await originalEstimate();
      };
    });

    await page.goto("/");
    await waitForServicesReady(page);
    await resetTestDatabase(page);

    await putDbRecords(page, {
      driveSyncRoots: [makeRoot("root-init-check", "初期化確認書庫")],
      series: [makeSeries("series-init-check", "初期化確認作品")],
      volumes: [
        makeVolume("vol-init-check", "series-init-check", "root-init-check", 1),
      ],
    });
    await page.getByTestId("header-settings-button").click();
    await expect(page).toHaveURL(/\/settings$/);
    await signInOnSettings(page);
    await expect(
      page.getByTestId("settings-backup-run-now-button"),
    ).toBeEnabled();

    const sampleBackup = buildMinimalSyntheticBackup({
      fileId: "init-check-backup-001",
      kind: "manual",
      createdAt: BASE_TIME,
      counts: {
        roots: 1,
        series: 1,
        volumes: 1,
        progress: 0,
        collections: 0,
        seriesCollections: 0,
        bookmarks: 0,
      },
    });

    await page.evaluate(() => {
      window.sessionStorage.setItem("__itHoldStorageEstimate", "1");
    });
    try {
      await page.reload();
      await waitForServicesReady(page);
      await expect
        .poll(() =>
          page.evaluate(
            () =>
              (window as unknown as { __itStorageEstimateHeld?: boolean })
                .__itStorageEstimateHeld === true,
          ),
        )
        .toBe(true);

      await seedMockBackup(page, sampleBackup.metadata, sampleBackup.gzipBytes);
      await page.getByTestId("settings-backup-refresh-list-button").click();
      await expect(page.getByTestId("settings-backup-list-item")).toHaveCount(
        1,
      );

      await expect(page.getByTestId("google-auth-status-badge")).toHaveText(
        "連携済み",
      );
      await expect(page.getByTestId("settings-backup-status-badge")).toHaveText(
        "待機中",
      );
      await expect(
        page.getByTestId("settings-backup-run-now-button"),
      ).toBeDisabled();
      await expect(
        page.getByTestId("settings-backup-restore-jump-banner"),
      ).toHaveCount(0);
    } finally {
      await page.evaluate(() => {
        (
          window as unknown as { __itReleaseStorageEstimate?: () => void }
        ).__itReleaseStorageEstimate?.();
      });
    }

    await expect(page.getByTestId("settings-storage-health-badge")).toHaveText(
      "正常",
    );
    await expect(
      page.getByTestId("settings-backup-run-now-button"),
    ).toBeEnabled();
    await expect(
      page.getByTestId("settings-backup-restore-jump-banner"),
    ).toHaveCount(0);
    expect(pageErrors).toEqual([]);
  });
});
