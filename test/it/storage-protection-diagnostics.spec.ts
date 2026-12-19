import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import type { MockAppBridge } from "../../src/bridges/app/mockAppBridge";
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
  buildCorruptZipBytes,
  buildSyntheticThreePageArchive,
  enterWingFromEntrance,
  readSyncMetaValue,
  readZipIndexCacheRecord,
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
  readonly coverBlobType: string | null;
  readonly coverBlobSize: number;
  readonly coverStatus: VolumeRecord["coverStatus"];
  readonly coverCropMode: VolumeRecord["coverCropMode"];
  readonly coverPageIndex: number;
  readonly coverUpdatedAt: number | null;
  readonly isTrashed: 0 | 1;
  readonly addedAt: number;
  readonly updatedAt: number;
}

interface ExLibrisDbSnapshot {
  readonly driveSyncRoots: readonly DriveSyncRootRecord[];
  readonly series: readonly SeriesRecord[];
  readonly volumes: readonly InspectableVolumeRow[];
  readonly readingProgress: readonly ReadingProgressRecord[];
  readonly bookmarks: readonly BookmarkRecord[];
  readonly collections: readonly CollectionRecord[];
  readonly seriesCollections: readonly SeriesCollectionRecord[];
  readonly zipIndexCacheKeys: readonly string[];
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

async function setCoverExtractionAutoRun(
  page: Page,
  enabled: boolean,
): Promise<void> {
  await page.evaluate((flag) => {
    const toggle = window.__exLibrisServices?.setTestCoverExtractionAutoRun;
    if (typeof toggle !== "function") {
      throw new Error(
        "window.__exLibrisServices.setTestCoverExtractionAutoRun is not available",
      );
    }
    toggle(flag);
  }, enabled);
}

async function signInAndRegisterRoot(
  page: Page,
  folderId: string,
): Promise<void> {
  await page.getByTestId("header-settings-button").click();
  await expect(page).toHaveURL(/\/settings$/);
  await page.getByTestId("google-signin-button").click();
  await expect(page.getByTestId("google-auth-status-badge")).toHaveText(
    "連携済み",
  );
  await page.getByTestId("folder-input").fill(folderId);
  await page.getByTestId("add-folder-by-input-button").click();
  await expect(page.getByTestId("sync-root-item")).toHaveCount(1);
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

async function readExLibrisDbSnapshot(page: Page): Promise<ExLibrisDbSnapshot> {
  return page.evaluate(async () => {
    return await new Promise<ExLibrisDbSnapshot>((resolve, reject) => {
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
                  coverBlobType: v.coverBlob?.type ?? null,
                  coverBlobSize: v.coverBlob?.size ?? 0,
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
                  .map((entry) => entry.cacheKey)
                  .sort((a, b) => a.localeCompare(b)),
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

async function putReadingProgressRecord(
  page: Page,
  record: ReadingProgressRecord,
): Promise<void> {
  await page.evaluate(async (row) => {
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open("ExLibrisDB");
      request.onerror = () =>
        reject(request.error ?? new Error("Failed to open ExLibrisDB"));
      request.onsuccess = () => {
        const idb = request.result;
        const tx = idb.transaction("readingProgress", "readwrite");
        tx.objectStore("readingProgress").put(row);
        tx.oncomplete = () => {
          idb.close();
          resolve();
        };
        tx.onerror = () => {
          idb.close();
          reject(tx.error ?? new Error("Failed to put readingProgress"));
        };
      };
    });
  }, record);
}

async function clearAllIndexedDbStoresPreservingSession(
  page: Page,
): Promise<void> {
  await page.evaluate(async () => {
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open("ExLibrisDB");
      request.onerror = () =>
        reject(request.error ?? new Error("Failed to open ExLibrisDB"));
      request.onsuccess = () => {
        const idb = request.result;
        const storeNames = Array.from(idb.objectStoreNames);
        if (storeNames.length === 0) {
          idb.close();
          resolve();
          return;
        }
        const tx = idb.transaction(storeNames, "readwrite");
        for (const name of storeNames) {
          tx.objectStore(name).clear();
        }
        tx.oncomplete = () => {
          idb.close();
          resolve();
        };
        tx.onerror = () => {
          idb.close();
          reject(tx.error ?? new Error("Failed to clear ExLibrisDB stores"));
        };
      };
    });
  });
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

test.describe("SCN-18: ストレージ保護・破損可視化・DB障害バナー・手動キャッシュクリア・起動時空DB検知結合検証", () => {
  test.use({ viewport: { width: 375, height: 667 } });

  test("(1) SCR-04 ストレージ保護・診断表示 ＆ 手動キャッシュクリア（coverBlob・zipIndexCache のみ解放／蔵書・進捗・しおり・コレクション・リーダー設定・updatedAt・error巻保持／fallbackFocusRefs フォーカス復帰／表紙自動再抽出）", async ({
    context,
    page,
  }) => {
    const pageErrors = trackPageErrors(page);
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);

    const validZip = buildSyntheticThreePageArchive();
    const corruptZip = buildCorruptZipBytes();
    const baseTime = Date.parse("2026-12-01T09:00:00.000Z");

    await installDriveMediaRangeRoute(
      context,
      new Map([
        ["spd-valid-1", validZip],
        ["spd-error-1", corruptZip],
      ]),
    );

    await page.goto("/");
    await waitForServicesReady(page);
    await resetTestDatabase(page);

    await signInAndRegisterRoot(page, "mock-folder-manga");
    await seedCleanMangaRootFiles(page, [
      {
        id: "spd-valid-1",
        name: "[作者P] 保護検証サーガ 第01巻.cbz",
        parents: ["mock-folder-weekly"],
        size: validZip.byteLength,
        md5Checksum: "md5-spd-valid-1",
        modifiedTime: baseTime + 1_000,
      },
      {
        id: "spd-error-1",
        name: "[作者P] 保護検証サーガ 第02巻.cbz",
        parents: ["mock-folder-weekly"],
        size: corruptZip.byteLength,
        md5Checksum: "md5-spd-error-1",
        modifiedTime: baseTime + 2_000,
      },
    ]);

    // 自動表紙抽出を有効にして同期実行（1巻 ready＋zipIndexCache 保存、1巻 error）
    await setCoverExtractionAutoRun(page, true);
    await page.getByTestId("settings-sync-incremental-button").click();
    await expect(page.getByTestId("settings-sync-status-badge")).toHaveText(
      "同期完了",
    );

    await expect
      .poll(
        () =>
          page.evaluate(() => {
            const snap =
              window.__exLibrisServices?.coverExtractionScheduler?.getSnapshot();
            return snap
              ? {
                  total: snap.totalCount,
                  ready: snap.readyCount,
                  pending: snap.pendingCount,
                  error: snap.errorCount,
                }
              : null;
          }),
        { timeout: 15_000 },
      )
      .toEqual({ total: 2, ready: 1, pending: 0, error: 1 });

    // キャッシュクリア直後の 0 件状態と disabled 化・fallbackFocusRefs を決定論的に検証するため自動抽出を一時停止
    await setCoverExtractionAutoRun(page, false);

    const cachedIndex = await readZipIndexCacheRecord(
      page,
      "gdrive:spd-valid-1:md5-spd-valid-1",
    );
    expect(cachedIndex).not.toBeNull();
    expect(cachedIndex?.pageCount).toBe(3);

    // 読書進捗・しおり・手動コレクション・リーダー既定設定を保存
    const seededIds = await page.evaluate(async () => {
      const volumes =
        (await window.__exLibrisServices?.volumesRepo?.listVisibleByEnabledRoots(
          new Set(["mock-folder-manga"]),
        )) ?? [];
      const validVol = volumes.find((v) => v.driveFileId === "spd-valid-1");
      if (!validVol) {
        throw new Error("spd-valid-1 volume not found");
      }
      await window.__exLibrisServices?.bookmarksRepo?.upsertBookmark({
        volumeId: validVol.id,
        pageIndex: 1,
        note: "クリア後も保持されるしおりメモ",
      });
      const collection =
        await window.__exLibrisServices?.collectionsRepo?.createManualCollection(
          "保護検証手動棚",
        );
      if (!collection) {
        throw new Error("Failed to create manual collection");
      }
      await window.__exLibrisServices?.collectionsRepo?.setSeriesCollections(
        validVol.seriesId,
        [collection.id],
      );
      return { volumeId: validVol.id, seriesId: validVol.seriesId };
    });

    await putReadingProgressRecord(page, {
      targetKey: `vol:${seededIds.volumeId}`,
      volumeId: seededIds.volumeId,
      currentPageIndex: 1,
      totalPageCount: 3,
      readStatus: "reading",
      spreadPageOffset: 0,
      lastReadAt: baseTime + 5_000,
      updatedAt: baseTime + 5_000,
    });

    // リーダー既定設定を UI から保存（初回水和完了待機後に変更・保存）
    await expect(page.getByTestId("settings-reader-save-button")).toBeEnabled();
    await page.getByTestId("settings-reader-direction-ltr").click();
    await page.getByTestId("settings-reader-save-button").click();
    await expect(page.getByTestId("reader-settings-feedback")).toBeVisible();

    const preClearReaderSettings = await readSyncMetaValue(
      page,
      "defaultReaderSettingsJson",
    );
    expect(preClearReaderSettings).not.toBeNull();
    expect(preClearReaderSettings).toContain('"readingDirection":"ltr"');

    const preClearSnapshot = await readExLibrisDbSnapshot(page);
    expect(preClearSnapshot.driveSyncRoots).toHaveLength(1);
    expect(preClearSnapshot.series).toHaveLength(1);
    expect(preClearSnapshot.volumes).toHaveLength(2);
    expect(preClearSnapshot.readingProgress).toHaveLength(1);
    expect(preClearSnapshot.bookmarks).toHaveLength(1);
    expect(preClearSnapshot.collections).toHaveLength(1);
    expect(preClearSnapshot.seriesCollections).toHaveLength(1);
    expect(preClearSnapshot.zipIndexCacheKeys).toEqual([
      "gdrive:spd-valid-1:md5-spd-valid-1",
    ]);

    // SCR-04 StorageDiagnosticsSection の表示内容を厳密検証
    await page.getByTestId("settings-storage-refresh-button").click();
    await expect(
      page.getByTestId("settings-storage-refresh-button"),
    ).toHaveText("状態を更新");
    await expect(page.getByTestId("settings-storage-health-badge")).toHaveText(
      "正常",
    );
    await expect(page.getByTestId("settings-storage-db-version")).toHaveText(
      "v5",
    );
    await expect(page.getByTestId("settings-storage-persistence")).toHaveText(
      /^(永続化許可 \(persisted=true\)|ベストエフォート \(persisted=false\)|未対応)$/,
    );
    await expect(page.getByTestId("settings-storage-estimate")).toHaveText(
      /^(\d+(\.\d+)?\s(B|KB|MB|GB)\s\/\s\d+(\.\d+)?\s(B|KB|MB|GB)(\s\(\d+\.\d%\))?|取得不可)$/,
    );
    await expect(
      page.getByTestId("settings-storage-counts").locator("span"),
    ).toHaveText([
      "登録フォルダ 1 件",
      "作品 1 件",
      "巻 2 冊",
      "キャッシュ済表紙 1 冊",
      "ZIP 目次キャッシュ 1 件",
    ]);

    const clearButton = page.getByTestId("settings-storage-clear-cache-button");
    const refreshButton = page.getByTestId("settings-storage-refresh-button");
    await expect(clearButton).toBeEnabled();

    // 「キャッシュをクリア」→ モーダル表示 → 優先度 2（Escape）で閉鎖・起動ボタンへフォーカス復帰
    await clearButton.focus();
    await clearButton.click();
    const clearModal = page.getByTestId("storage-cache-clear-modal");
    await expect(clearModal).toBeVisible();
    await expect(clearModal).toContainText(
      "表紙サムネイルキャッシュ（現在 1 冊）",
    );
    await expect(clearModal).toContainText("ZIP 目次キャッシュ（現在 1 件）");
    await expect(page.getByTestId("settings-main-content")).toHaveAttribute(
      "inert",
      "",
    );

    await page.keyboard.press("Escape");
    await expect(clearModal).toHaveCount(0);
    await expect(page).toHaveURL(/\/settings$/);
    await expect(page.getByTestId("settings-main-content")).not.toHaveAttribute(
      "inert",
    );
    await expect(clearButton).toBeFocused();

    // 優先度 2（Android ハードウェア戻るボタン: AppShell ↔ SettingsPage onRegisterModalBack 結線）でも
    // /settings 離脱せずモーダルのみ閉じて起動ボタンへフォーカス復帰すること
    await clearButton.click();
    await expect(clearModal).toBeVisible();
    await expect(page.getByTestId("settings-main-content")).toHaveAttribute(
      "inert",
      "",
    );
    await page.evaluate(async () => {
      const bridge = window.__exLibrisServices?.appBridge as
        MockAppBridge | undefined;
      if (!bridge || typeof bridge.triggerBackButton !== "function") {
        throw new Error("MockAppBridge.triggerBackButton is not available");
      }
      await bridge.triggerBackButton(true);
    });
    await expect(clearModal).toHaveCount(0);
    await expect(page).toHaveURL(/\/settings$/);
    await expect(page.getByTestId("settings-main-content")).not.toHaveAttribute(
      "inert",
    );
    await expect(clearButton).toBeFocused();

    // 再オープンして確定 → フィードバック・キャッシュ 0 件・disabled 化・fallbackFocusRefs で更新ボタンへフォーカス復帰
    await clearButton.click();
    await expect(clearModal).toBeVisible();
    await page.getByTestId("confirm-clear-storage-cache-button").click();

    await expect(clearModal).toHaveCount(0);
    await expect(page.getByTestId("storage-diagnostics-feedback")).toHaveText(
      "キャッシュをクリアしました（表紙 1 冊 / ZIP 目次 1 件）。",
    );
    await expect(
      page.getByTestId("settings-storage-counts").locator("span"),
    ).toHaveText([
      "登録フォルダ 1 件",
      "作品 1 件",
      "巻 2 冊",
      "キャッシュ済表紙 0 冊",
      "ZIP 目次キャッシュ 0 件",
    ]);
    await expect(clearButton).toBeDisabled();
    await expect(refreshButton).toBeFocused();
    const activeTagAfterClear = await page.evaluate(
      () => document.activeElement?.tagName ?? null,
    );
    expect(activeTagAfterClear).not.toBe("BODY");

    // 診断ログに非機密のキャッシュ解放完了ログが記録されていること
    const cacheClearedReport = await copyDiagnosticsReportOnSettings(page);
    expect(cacheClearedReport).toContain(
      "[INFO] [storage] Storage cache cleared (covers=1, zipCache=1)",
    );
    expect(cacheClearedReport).not.toContain("保護検証サーガ");
    expect(cacheClearedReport).not.toContain("保護検証手動棚");
    expect(cacheClearedReport).not.toContain("クリア後も保持されるしおりメモ");

    // IndexedDB 直接検証：キャッシュのみ解放・その他全データ＆updatedAt＆error巻を 100% 保持
    const postClearSnapshot = await readExLibrisDbSnapshot(page);
    const postClearReaderSettings = await readSyncMetaValue(
      page,
      "defaultReaderSettingsJson",
    );

    expect(postClearSnapshot.driveSyncRoots).toEqual(
      preClearSnapshot.driveSyncRoots,
    );
    expect(postClearSnapshot.series).toEqual(preClearSnapshot.series);
    expect(postClearSnapshot.readingProgress).toEqual(
      preClearSnapshot.readingProgress,
    );
    expect(postClearSnapshot.bookmarks).toEqual(preClearSnapshot.bookmarks);
    expect(postClearSnapshot.collections).toEqual(preClearSnapshot.collections);
    expect(postClearSnapshot.seriesCollections).toEqual(
      preClearSnapshot.seriesCollections,
    );
    expect(postClearReaderSettings).toBe(preClearReaderSettings);
    expect(postClearSnapshot.zipIndexCacheKeys).toEqual([]);

    const preValidVol = preClearSnapshot.volumes.find(
      (v) => v.driveFileId === "spd-valid-1",
    )!;
    const postValidVol = postClearSnapshot.volumes.find(
      (v) => v.driveFileId === "spd-valid-1",
    )!;
    expect(postValidVol).toEqual({
      ...preValidVol,
      hasCoverBlob: false,
      coverBlobType: null,
      coverBlobSize: 0,
      coverStatus: "pending",
      coverUpdatedAt: null,
    });

    const preErrorVol = preClearSnapshot.volumes.find(
      (v) => v.driveFileId === "spd-error-1",
    )!;
    const postErrorVol = postClearSnapshot.volumes.find(
      (v) => v.driveFileId === "spd-error-1",
    )!;
    expect(postErrorVol).toEqual(preErrorVol);
    expect(postErrorVol.coverStatus).toBe("error");

    // 再度自動抽出を有効にして SCR-01 へ戻り、対象巻の表紙が自動再抽出・再表示されることを確認
    await setCoverExtractionAutoRun(page, true);
    await page.getByTestId("settings-back-button").click();
    await expect(page).toHaveURL(/\/$/);
    await enterWingFromEntrance(page, "mock-folder-manga");

    const coverImage = page.getByTestId("cover-thumbnail-image").first();
    await expect(coverImage).toBeVisible({ timeout: 15_000 });
    await expect(coverImage).toHaveAttribute("src", /^blob:/);

    await expect
      .poll(
        () =>
          page.evaluate(() => {
            const snap =
              window.__exLibrisServices?.coverExtractionScheduler?.getSnapshot();
            return snap
              ? {
                  ready: snap.readyCount,
                  pending: snap.pendingCount,
                  error: snap.errorCount,
                }
              : null;
          }),
        { timeout: 15_000 },
      )
      .toEqual({ ready: 1, pending: 0, error: 1 });

    // 表紙再抽出時に zipIndexCache も再生成されていること
    await expect
      .poll(() =>
        readZipIndexCacheRecord(page, "gdrive:spd-valid-1:md5-spd-valid-1"),
      )
      .not.toBeNull();

    expect(pageErrors).toEqual([]);
  });

  test("(2) ゴミ箱化（markTrashed）およびルート登録解除（removeRoot）連動の coverBlob 自動解放と診断件数自動最新化", async ({
    context,
    page,
  }) => {
    const pageErrors = trackPageErrors(page);
    const archive1 = buildSyntheticThreePageArchive();
    const archive2 = buildSyntheticThreePageArchive();
    const baseTime = Date.parse("2026-12-01T10:00:00.000Z");

    await installDriveMediaRangeRoute(
      context,
      new Map([
        ["rel-vol-1", archive1],
        ["rel-vol-2", archive2],
      ]),
    );

    await page.goto("/");
    await waitForServicesReady(page);
    await resetTestDatabase(page);

    await signInAndRegisterRoot(page, "mock-folder-manga");
    await seedCleanMangaRootFiles(page, [
      {
        id: "rel-vol-1",
        name: "[作者R] 解放検証コミック 第01巻.cbz",
        parents: ["mock-folder-weekly"],
        size: archive1.byteLength,
        md5Checksum: "md5-rel-vol-1",
        modifiedTime: baseTime + 1_000,
      },
      {
        id: "rel-vol-2",
        name: "[作者R] 解放検証コミック 第02巻.cbz",
        parents: ["mock-folder-weekly"],
        size: archive2.byteLength,
        md5Checksum: "md5-rel-vol-2",
        modifiedTime: baseTime + 2_000,
      },
    ]);

    await setCoverExtractionAutoRun(page, true);
    await page.getByTestId("settings-sync-incremental-button").click();
    await expect(page.getByTestId("settings-sync-status-badge")).toHaveText(
      "同期完了",
    );

    await expect
      .poll(
        () =>
          page.evaluate(
            () =>
              window.__exLibrisServices?.coverExtractionScheduler?.getSnapshot()
                .readyCount ?? 0,
          ),
        { timeout: 15_000 },
      )
      .toBe(2);

    await page.getByTestId("settings-storage-refresh-button").click();
    await expect(
      page.getByTestId("settings-storage-counts").locator("span"),
    ).toHaveText([
      "登録フォルダ 1 件",
      "作品 1 件",
      "巻 2 冊",
      "キャッシュ済表紙 2 冊",
      "ZIP 目次キャッシュ 2 件",
    ]);

    const preMutationSnapshot = await readExLibrisDbSnapshot(page);
    const preVol1 = preMutationSnapshot.volumes.find(
      (v) => v.driveFileId === "rel-vol-1",
    )!;
    const preVol2 = preMutationSnapshot.volumes.find(
      (v) => v.driveFileId === "rel-vol-2",
    )!;

    // 1巻目を Drive 側でゴミ箱化し、増分同期で markTrashed 連動解放＋診断件数自動更新を検証
    await page.evaluate(() => {
      const client = window.__exLibrisServices?.mockDriveSyncClient;
      if (!client) {
        throw new Error("mockDriveSyncClient is not available");
      }
      client.trashItem("rel-vol-1", true);
    });

    await page.getByTestId("settings-sync-incremental-button").click();
    await expect(
      page.getByTestId("settings-sync-result-summary"),
    ).toContainText("差分同期");
    await expect(
      page.getByTestId("settings-sync-result-summary"),
    ).toContainText("除外 1 冊");

    // 手動リフレッシュなしで同期完了連動の件数自動最新化を検証
    await expect(
      page.getByTestId("settings-storage-counts").locator("span"),
    ).toHaveText([
      "登録フォルダ 1 件",
      "作品 1 件",
      "巻 1 冊",
      "キャッシュ済表紙 1 冊",
      "ZIP 目次キャッシュ 2 件",
    ]);

    const postTrashSnapshot = await readExLibrisDbSnapshot(page);
    const postTrashVol1 = postTrashSnapshot.volumes.find(
      (v) => v.driveFileId === "rel-vol-1",
    )!;
    const postTrashVol2 = postTrashSnapshot.volumes.find(
      (v) => v.driveFileId === "rel-vol-2",
    )!;
    expect(postTrashVol1).toEqual({
      ...preVol1,
      isTrashed: 1,
      hasCoverBlob: false,
      coverBlobType: null,
      coverBlobSize: 0,
      coverStatus: "pending",
      coverUpdatedAt: null,
    });
    expect(postTrashVol2).toEqual(preVol2);

    // SCR-04 でルートを登録解除 → 残巻のメタ＆updatedAt 保持のまま coverBlob 自動解放＋件数自動更新＋健全性「正常」維持
    await page
      .getByTestId("sync-root-item")
      .first()
      .getByTestId("remove-sync-root-button")
      .click();
    await expect(page.getByTestId("sync-root-item")).toHaveCount(0);

    await expect(
      page.getByTestId("settings-storage-counts").locator("span"),
    ).toHaveText([
      "登録フォルダ 0 件",
      "作品 1 件",
      "巻 1 冊",
      "キャッシュ済表紙 0 冊",
      "ZIP 目次キャッシュ 2 件",
    ]);
    await expect(page.getByTestId("settings-storage-health-badge")).toHaveText(
      "正常",
    );
    await expect(
      page.getByTestId("settings-storage-empty-linked-notice"),
    ).toHaveCount(0);

    const postRemoveSnapshot = await readExLibrisDbSnapshot(page);
    const postRemoveVol2 = postRemoveSnapshot.volumes.find(
      (v) => v.driveFileId === "rel-vol-2",
    )!;
    expect(postRemoveVol2).toEqual({
      ...preVol2,
      hasCoverBlob: false,
      coverBlobType: null,
      coverBlobSize: 0,
      coverStatus: "pending",
      coverUpdatedAt: null,
    });

    expect(pageErrors).toEqual([]);
  });

  test("(3) 破損レコード検出時の自動削除／非破壊スキップ＋非機密 [storage] warn 診断ログ記録（プライバシー・機密非出力）", async ({
    context,
    page,
  }) => {
    const pageErrors = trackPageErrors(page);
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);

    await page.goto("/");
    await waitForServicesReady(page);
    await resetTestDatabase(page);

    const secretRootName = "極秘テスト館名SECRET-WING";
    const secretSeriesTitle = "極秘作品タイトルSECRET-TITLE";
    const secretBookmarkNote = "極秘しおりメモSECRET-NOTE-9876";
    const secretSmartName = "極秘スマート棚名SECRET-SMART";
    const baseTime = 1_760_000_000_000;

    // 実ブラウザ IndexedDB へ正常レコードと 3 種の破損レコードを直接投入
    await page.evaluate(
      async ({
        root,
        series,
        volume,
        validBookmark,
        corruptBookmark,
        corruptSmartCollection,
      }) => {
        await new Promise<void>((resolve, reject) => {
          const request = indexedDB.open("ExLibrisDB");
          request.onerror = () =>
            reject(request.error ?? new Error("Failed to open ExLibrisDB"));
          request.onsuccess = () => {
            const idb = request.result;
            const tx = idb.transaction(
              [
                "driveSyncRoots",
                "series",
                "volumes",
                "bookmarks",
                "collections",
              ],
              "readwrite",
            );
            tx.objectStore("driveSyncRoots").put(root);
            tx.objectStore("series").put(series);
            tx.objectStore("volumes").put(volume);
            tx.objectStore("bookmarks").put(validBookmark);
            tx.objectStore("bookmarks").put(corruptBookmark);
            tx.objectStore("collections").put(corruptSmartCollection);
            tx.oncomplete = () => {
              idb.close();
              resolve();
            };
            tx.onerror = () => {
              idb.close();
              reject(tx.error ?? new Error("Failed to seed corrupt records"));
            };
          };
        });
      },
      {
        root: makeRoot("root-corrupt-case", "CorruptFolder", {
          displayName: secretRootName,
          addedAt: baseTime,
          updatedAt: baseTime,
        }),
        series: makeSeries("series-corrupt-preset", secretSeriesTitle, {
          readerPresetJson: "{broken-reader-preset-json",
          addedAt: baseTime,
          updatedAt: baseTime,
        }),
        volume: makeVolume(
          "vol-corrupt-1",
          "series-corrupt-preset",
          "root-corrupt-case",
          1,
          { addedAt: baseTime, updatedAt: baseTime },
        ),
        validBookmark: {
          id: "bm-valid-1",
          volumeId: "vol-corrupt-1",
          pageIndex: 0,
          note: "正常しおりメモ",
          createdAt: baseTime,
          updatedAt: baseTime,
          deletedAt: null,
        },
        corruptBookmark: {
          id: "bm-corrupt-secret-id",
          volumeId: "vol-corrupt-1",
          pageIndex: -1,
          note: secretBookmarkNote,
          createdAt: baseTime,
          updatedAt: baseTime,
          deletedAt: null,
        },
        corruptSmartCollection: {
          id: "col-corrupt-smart-id",
          name: secretSmartName,
          kind: "smart",
          smartFilterJson: "{invalid-smart-filter-json",
          sortOrder: 0,
          createdAt: baseTime,
          updatedAt: baseTime,
          deletedAt: null,
        },
      },
    );

    // リロードして SCR-01 読込（bookmarks 破損削除・series readerPresetJson スキップ・スマート棚破損検出を発火）
    await page.reload();
    await waitForServicesReady(page);
    await expect(page.getByTestId("library-entrance-view")).toBeVisible();
    await expect(page.getByTestId("library-bookmark-card")).toHaveCount(1);

    // SCR-04 へ遷移して診断ログ一覧・ストレージ診断 UI およびクリップボードレポートを検証
    await page.getByTestId("header-settings-button").click();
    await expect(page).toHaveURL(/\/settings$/);
    await expect(page.getByTestId("diagnostics-log-list")).toBeVisible();

    const storageSectionText =
      (await page.getByTestId("storage-diagnostics-section").textContent()) ??
      "";
    const logListText =
      (await page.getByTestId("diagnostics-log-list").textContent()) ?? "";
    const copiedReport = await copyDiagnosticsReportOnSettings(page);

    for (const surface of [logListText, copiedReport]) {
      expect(surface).toContain(
        "Storage corruption detected (table=bookmarks, count=1, reason=invalid-record, action=deleted)",
      );
      expect(surface).toContain(
        "Storage corruption detected (table=series, count=1, reason=invalid-json, action=skipped)",
      );
      expect(surface).toContain(
        "破損したスマートコレクションを検出しました（0件として安全表示します）",
      );
      expect(surface).toContain("count=1, reason=invalid-smart-filter-json");
    }

    // ストレージ診断 UI・診断ログ一覧・クリップボードレポートのすべてにプライバシー／機密文字列が含まれないこと
    for (const surface of [storageSectionText, logListText, copiedReport]) {
      expect(surface).not.toContain(secretBookmarkNote);
      expect(surface).not.toContain(secretSmartName);
      expect(surface).not.toContain(secretSeriesTitle);
      expect(surface).not.toContain(secretRootName);
      expect(surface).not.toContain("bm-corrupt-secret-id");
      expect(surface).not.toContain("series-corrupt-preset");
      expect(surface).not.toContain("col-corrupt-smart-id");
    }

    expect(copiedReport).toContain(
      "[WARN] [storage] Storage corruption detected (table=bookmarks, count=1, reason=invalid-record, action=deleted)",
    );
    expect(copiedReport).toContain(
      "[WARN] [storage] Storage corruption detected (table=series, count=1, reason=invalid-json, action=skipped)",
    );
    expect(copiedReport).toContain(
      "[WARN] [bookshelf] 破損したスマートコレクションを検出しました（0件として安全表示します）",
    );

    // IndexedDB 直接確認：破損 bookmarks 行のみ自動削除され、正常 bookmarks・series・collections 行本体は維持
    const dbSnapshot = await readExLibrisDbSnapshot(page);
    expect(dbSnapshot.bookmarks.map((b) => b.id)).toEqual(["bm-valid-1"]);
    expect(dbSnapshot.series.map((s) => s.id)).toEqual([
      "series-corrupt-preset",
    ]);
    expect(dbSnapshot.series[0].title).toBe(secretSeriesTitle);
    expect(dbSnapshot.collections.map((c) => c.id)).toEqual([
      "col-corrupt-smart-id",
    ]);
    expect(dbSnapshot.collections[0].name).toBe(secretSmartName);

    expect(pageErrors).toEqual([]);
  });

  test("(4) 起動時 Google 連携済み＋空 DB（empty-while-linked）検知・シークレット館のみ登録時の非誤検知（AC-BS-38）・signOut 解除・ルート追加自動復帰", async ({
    context,
    page,
  }) => {
    const pageErrors = trackPageErrors(page);
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);

    await page.goto("/");
    await waitForServicesReady(page);
    await resetTestDatabase(page);

    // Part A: シークレット館のみ登録＆シークレット表示 OFF リロード時の非誤検知（AC-BS-38）
    await signInAndRegisterRoot(page, "mock-folder-manga");
    const secretWingDisplayName = "非公開シークレット館名SECRET-HALL";
    const rootRow = page.getByTestId("sync-root-item").first();
    await rootRow.getByTestId("edit-wing-settings-button").click();
    await page
      .getByTestId("wing-display-name-input")
      .fill(secretWingDisplayName);
    await page.getByTestId("save-wing-settings-button").click();
    await expect(page.getByTestId("wing-settings-editor")).toHaveCount(0);

    await rootRow.getByTestId("toggle-secret-root-button").click();
    await expect(rootRow.getByTestId("toggle-secret-root-button")).toHaveText(
      "シークレット: ON",
    );

    await page.getByTestId("settings-back-button").click();
    await expect(page).toHaveURL(/\/$/);
    await page.reload();
    await waitForServicesReady(page);

    // 通常本棚上は 0 件表示（シークレット非露出）だが、DB 生件数 roots=1 のため SCR-04 は「正常」
    await expect(page.getByTestId("bookshelf-empty")).toBeVisible();
    await expect(page.getByTestId("secret-mode-banner")).toHaveCount(0);
    await expect(page.getByTestId("bookshelf-storage-error")).toHaveCount(0);

    await page.getByTestId("header-settings-button").click();
    await expect(page).toHaveURL(/\/settings$/);
    await expect(page.getByTestId("settings-storage-health-badge")).toHaveText(
      "正常",
    );
    await expect(
      page.getByTestId("settings-storage-empty-linked-notice"),
    ).toHaveCount(0);
    await expect(
      page.getByTestId("settings-storage-counts").locator("span"),
    ).toHaveText([
      "登録フォルダ 1 件",
      "作品 0 件",
      "巻 0 冊",
      "キャッシュ済表紙 0 冊",
      "ZIP 目次キャッシュ 0 件",
    ]);

    const secretOnlyReport = await copyDiagnosticsReportOnSettings(page);
    expect(secretOnlyReport).not.toContain(
      "Storage appears empty while Google account is linked",
    );
    expect(secretOnlyReport).not.toContain(secretWingDisplayName);
    expect(secretOnlyReport).not.toContain("mock-folder-manga");

    // Part B: 連携済みセッションを維持したまま DB を空（roots=0, series=0）にして起動時リロード
    await clearAllIndexedDbStoresPreservingSession(page);
    await page.goto("/");
    await waitForServicesReady(page);

    await page.getByTestId("header-settings-button").click();
    await expect(page).toHaveURL(/\/settings$/);
    await expect(page.getByTestId("settings-storage-health-badge")).toHaveText(
      "要確認（DB空）",
    );
    await expect(
      page.getByTestId("settings-storage-empty-linked-notice"),
    ).toBeVisible();
    await expect(
      page.getByTestId("settings-storage-counts").locator("span"),
    ).toHaveText([
      "登録フォルダ 0 件",
      "作品 0 件",
      "巻 0 冊",
      "キャッシュ済表紙 0 冊",
      "ZIP 目次キャッシュ 0 件",
    ]);

    // empty-while-linked 確定状態で TR-09 により SCR-01 へ戻り、#301 接続前のため
    // bookshelf-storage-error が表示されず drive-setup-banner が表示されることを確実に検証する
    await page.getByTestId("settings-back-button").click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByTestId("bookshelf-storage-error")).toHaveCount(0);
    await expect(page.getByTestId("drive-setup-banner")).toBeVisible();

    // 再度 TR-03 で SCR-04 へ戻り、手動「状態を更新」が実際に 1 回完走しても
    // 警告がセッション内 1 回のみ（重複記録なし）であることを決定論的に検証する
    await page.getByTestId("header-settings-button").click();
    await expect(page).toHaveURL(/\/settings$/);
    const refreshButton = page.getByTestId("settings-storage-refresh-button");
    await expect(refreshButton).toBeEnabled();
    await expect(refreshButton).toHaveText("状態を更新");
    await expect(page.getByTestId("settings-storage-health-badge")).toHaveText(
      "要確認（DB空）",
    );

    await page.evaluate(() => {
      const storage = navigator.storage;
      const originalEstimate = storage.estimate.bind(storage);
      let callCount = 0;
      let releaseGate: (() => void) | null = null;
      const gatePromise = new Promise<void>((resolve) => {
        releaseGate = resolve;
      });
      const host = window as unknown as {
        __testStorageEstimateCalls?: () => number;
        __releaseTestStorageEstimate?: () => void;
      };
      const restore = () => {
        Object.defineProperty(storage, "estimate", {
          configurable: true,
          writable: true,
          value: originalEstimate,
        });
      };
      Object.defineProperty(storage, "estimate", {
        configurable: true,
        writable: true,
        value: async () => {
          callCount += 1;
          await gatePromise;
          return originalEstimate();
        },
      });
      host.__testStorageEstimateCalls = () => callCount;
      host.__releaseTestStorageEstimate = () => {
        restore();
        releaseGate?.();
      };
    });

    try {
      await refreshButton.click();
      await expect
        .poll(() =>
          page.evaluate(() => {
            const host = window as unknown as {
              __testStorageEstimateCalls?: () => number;
            };
            return host.__testStorageEstimateCalls?.() ?? 0;
          }),
        )
        .toBeGreaterThanOrEqual(1);
      await expect(refreshButton).toBeDisabled();
      await expect(refreshButton).toHaveText("更新中...");
    } finally {
      await page.evaluate(() => {
        const host = window as unknown as {
          __releaseTestStorageEstimate?: () => void;
        };
        host.__releaseTestStorageEstimate?.();
      });
    }

    await expect(refreshButton).toBeEnabled();
    await expect(refreshButton).toHaveText("状態を更新");
    await expect(page.getByTestId("settings-storage-health-badge")).toHaveText(
      "要確認（DB空）",
    );
    const emptyLinkedReport = await copyDiagnosticsReportOnSettings(page);
    const emptyWarningMatches = emptyLinkedReport.match(
      /\[WARN\] \[storage\] Storage appears empty while Google account is linked/g,
    );
    expect(emptyWarningMatches).toHaveLength(1);

    // ログアウト（連携解除）で即座に「正常」へ自動解除されること
    await page.getByTestId("google-signout-button").click();
    await expect(page.getByTestId("google-auth-status-badge")).toHaveText(
      "未連携",
    );
    await expect(page.getByTestId("settings-storage-health-badge")).toHaveText(
      "正常",
    );
    await expect(
      page.getByTestId("settings-storage-empty-linked-notice"),
    ).toHaveCount(0);

    // Part C: 再度連携済み＋空 DB でリロード → 「要確認（DB空）」 → ルート 1 件登録で「正常」自動復帰
    await page.getByTestId("google-signin-button").click();
    await expect(page.getByTestId("google-auth-status-badge")).toHaveText(
      "連携済み",
    );
    // セッション中の新規ログイン直後は empty-while-linked へ誤突入しないこと
    await expect(page.getByTestId("settings-storage-health-badge")).toHaveText(
      "正常",
    );

    await page.reload();
    await waitForServicesReady(page);
    await expect(page).toHaveURL(/\/settings$/);
    await expect(page.getByTestId("settings-storage-health-badge")).toHaveText(
      "要確認（DB空）",
    );

    await page.getByTestId("folder-input").fill("mock-folder-comics");
    await page.getByTestId("add-folder-by-input-button").click();
    await expect(page.getByTestId("sync-root-item")).toHaveCount(1);
    await expect(page.getByTestId("settings-storage-health-badge")).toHaveText(
      "正常",
    );
    await expect(
      page.getByTestId("settings-storage-empty-linked-notice"),
    ).toHaveCount(0);
    await expect(
      page.getByTestId("settings-storage-counts").locator("span"),
    ).toHaveText([
      "登録フォルダ 1 件",
      "作品 0 件",
      "巻 0 冊",
      "キャッシュ済表紙 0 冊",
      "ZIP 目次キャッシュ 0 件",
    ]);

    // 同一セッション中に最後のルートを手動削除して真に 0/0 へ戻しても empty-while-linked へ誤突入しないこと
    await page
      .getByTestId("sync-root-item")
      .first()
      .getByTestId("remove-sync-root-button")
      .click();
    await expect(page.getByTestId("sync-root-item")).toHaveCount(0);
    await expect(
      page.getByTestId("settings-storage-counts").locator("span"),
    ).toHaveText([
      "登録フォルダ 0 件",
      "作品 0 件",
      "巻 0 冊",
      "キャッシュ済表紙 0 冊",
      "ZIP 目次キャッシュ 0 件",
    ]);
    await expect(page.getByTestId("settings-storage-health-badge")).toHaveText(
      "正常",
    );
    await expect(
      page.getByTestId("settings-storage-empty-linked-notice"),
    ).toHaveCount(0);

    expect(pageErrors).toEqual([]);
  });

  test("(5) 実ブラウザ IndexedDB スキーマ移行障害（UpgradeError）による migration-error 検知・SCR-01 障害バナー・空状態抑止・TR-03 設定遷移・自動 db.delete() 非実行（AC-BS-42）", async ({
    context,
    page,
  }) => {
    const pageErrors = trackPageErrors(page);
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);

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
      // Dexie 未接続の同一オリジン軽量ページ上で非互換な v1（native version 10）DB と保全データ入りストアを事前構築する
      // （Dexie 4 は上位バージョンへの VersionError を無バージョン再オープンで透過回避する設計のため、
      //   実ブラウザで Dexie の真の移行エラー UpgradeError を発生させる主キー非互換ストアを投入し、
      //   起動時 Dexie 非同期処理との競合をゼロにする）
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
          req.onblocked = () =>
            reject(new Error("IndexedDB open v10 was blocked"));
          req.onerror = () =>
            reject(
              req.error ?? new Error("Failed to create incompatible v10 DB"),
            );
          req.onupgradeneeded = () => {
            const idb = req.result;
            // ExLibrisDatabase の syncMeta 主キー "key" と非互換な keyPath を定義し、v1→v5 移行で実 UpgradeError を誘発する
            const incompatibleSyncMeta = idb.createObjectStore("syncMeta", {
              keyPath: "incompatibleKey",
            });
            incompatibleSyncMeta.put({
              incompatibleKey: "sentinel-meta",
              value: "must-not-be-deleted",
            });
            const preservedStore = idb.createObjectStore(
              "migrationPreservedStore",
              { keyPath: "id" },
            );
            preservedStore.put({
              id: "preserve-sentinel",
              payload: "existing-db-data-must-survive",
            });
          };
          req.onsuccess = () => {
            const idb = req.result;
            idb.close();
            resolve();
          };
        });
      });

      await page.unroute(bootstrapRoutePattern, fulfillBootstrapHtml);

      // 非互換 v10 DB 事前構築後にアプリ本体を起動し、実ブラウザ Dexie v1→v5 移行障害（UpgradeError → migration-error）を発生させる
      await page.goto("/");
      await waitForServicesReady(page);

      // SCR-01 <main> 最上部にストレージ障害エラーバナー表示、空状態・セットアップバナー抑止、ローカル書庫カードのみ表示
      const errorBanner = page.getByTestId("bookshelf-storage-error");
      await expect(errorBanner).toBeVisible();
      await expect(errorBanner).toHaveAttribute("role", "alert");
      await expect(errorBanner).toContainText(
        "ローカルデータベースの移行エラーが発生しました",
      );
      await expect(errorBanner).toContainText(
        "既存データは自動削除されていません",
      );
      await expect(page.getByTestId("bookshelf-storage-error-code")).toHaveText(
        "UpgradeError",
      );
      const firstMainChildTestId = await page.evaluate(
        () =>
          document
            .querySelector("main")
            ?.firstElementChild?.getAttribute("data-testid") ?? null,
      );
      expect(firstMainChildTestId).toBe("bookshelf-storage-error");

      await expect(page.getByTestId("drive-setup-banner")).toHaveCount(0);
      await expect(page.getByTestId("drive-sync-empty-state")).toHaveCount(0);
      await expect(page.getByTestId("bookshelf-empty")).toHaveCount(0);
      await expect(
        page.getByTestId("library-local-archive-card"),
      ).toBeVisible();

      // TR-03: 「設定で診断ログを確認」で /settings へ遷移
      await page.getByTestId("bookshelf-storage-error-settings-button").click();
      await expect(page).toHaveURL(/\/settings$/);

      await expect(
        page.getByTestId("settings-storage-health-badge"),
      ).toHaveText("移行エラー");
      await expect(
        page.getByTestId("settings-storage-health-error-detail"),
      ).toBeVisible();
      await expect(
        page.getByTestId("settings-storage-health-error-detail"),
      ).toContainText("既存データは自動削除されていません");
      await expect(
        page.getByTestId("settings-storage-health-error-code"),
      ).toHaveText("エラーコード: UpgradeError");
      await expect(
        page.getByTestId("settings-storage-clear-cache-button"),
      ).toBeDisabled();

      // DiagnosticsSection 初期表示および「状態を更新」ボタン完了確認
      const refreshButton = page.getByTestId("settings-storage-refresh-button");
      await expect(refreshButton).toBeEnabled();
      await expect(refreshButton).toHaveText("状態を更新");
      await expect(page.getByTestId("diagnostics-log-list")).toBeVisible();

      const targetErrorMessage =
        "IndexedDB open failed (kind=migration-error, code=UpgradeError, db=v5)";
      const countUpgradeErrorLogs = async (): Promise<number> => {
        const text =
          (await page.getByTestId("diagnostics-log-list").textContent()) ?? "";
        return text.split(targetErrorMessage).length - 1;
      };
      const beforeErrorCount = await countUpgradeErrorLogs();
      expect(beforeErrorCount).toBeGreaterThanOrEqual(1);

      // 「状態を更新」再試行で openDatabaseSafely() が再実行されエラーログ件数が増加した上で
      // 障害分類・キャッシュクリア無効化が維持され、自動削除されないことを検証
      await refreshButton.click();
      await expect
        .poll(() => countUpgradeErrorLogs())
        .toBeGreaterThanOrEqual(beforeErrorCount + 1);
      await expect(refreshButton).toBeEnabled();
      await expect(refreshButton).toHaveText("状態を更新");
      await expect(
        page.getByTestId("settings-storage-health-badge"),
      ).toHaveText("移行エラー");
      await expect(
        page.getByTestId("settings-storage-health-error-code"),
      ).toHaveText("エラーコード: UpgradeError");
      await expect(
        page.getByTestId("settings-storage-clear-cache-button"),
      ).toBeDisabled();

      const errorReport = await copyDiagnosticsReportOnSettings(page);
      expect(errorReport).toContain(`[ERROR] [storage] ${targetErrorMessage}`);

      // 自動 db.delete() が実行されず、version 10 と事前保全データが完全に保護されていること
      const preservedCheck = await page.evaluate(async () => {
        const databases =
          typeof indexedDB.databases === "function"
            ? await indexedDB.databases()
            : null;
        const listedEntry =
          databases?.find((entry) => entry.name === "ExLibrisDB") ?? null;

        const record = await new Promise<{
          readonly version: number;
          readonly payload: string | null;
          readonly syncMetaValue: string | null;
        }>((resolve, reject) => {
          const req = indexedDB.open("ExLibrisDB");
          req.onerror = () =>
            reject(req.error ?? new Error("Failed to reopen v10 ExLibrisDB"));
          req.onsuccess = () => {
            const idb = req.result;
            const version = idb.version;
            if (
              !idb.objectStoreNames.contains("migrationPreservedStore") ||
              !idb.objectStoreNames.contains("syncMeta")
            ) {
              idb.close();
              resolve({ version, payload: null, syncMetaValue: null });
              return;
            }
            const tx = idb.transaction(
              ["migrationPreservedStore", "syncMeta"],
              "readonly",
            );
            const getPreserved = tx
              .objectStore("migrationPreservedStore")
              .get("preserve-sentinel");
            const getMeta = tx.objectStore("syncMeta").get("sentinel-meta");
            let payload: string | null = null;
            let syncMetaValue: string | null = null;
            getPreserved.onsuccess = () => {
              const found = getPreserved.result as
                { id: string; payload: string } | undefined;
              payload = found?.payload ?? null;
            };
            getMeta.onsuccess = () => {
              const found = getMeta.result as
                { incompatibleKey: string; value: string } | undefined;
              syncMetaValue = found?.value ?? null;
            };
            tx.oncomplete = () => {
              idb.close();
              resolve({ version, payload, syncMetaValue });
            };
            tx.onerror = () => {
              idb.close();
              reject(tx.error ?? new Error("Failed to read preserved stores"));
            };
          };
        });

        return {
          listedVersion: listedEntry?.version ?? null,
          openedVersion: record.version,
          payload: record.payload,
          syncMetaValue: record.syncMetaValue,
        };
      });

      expect(preservedCheck.listedVersion).toBe(10);
      expect(preservedCheck.openedVersion).toBe(10);
      expect(preservedCheck.payload).toBe("existing-db-data-must-survive");
      expect(preservedCheck.syncMetaValue).toBe("must-not-be-deleted");

      expect(pageErrors).toEqual([]);
    } finally {
      // テスト隔離：ページ未閉鎖時のみ Dexie 非接続ページへ退避して ExLibrisDB を安全削除し、
      // 異常終了時に元のテストエラーをマスクしないようにする
      if (!page.isClosed()) {
        try {
          await page.route(bootstrapRoutePattern, fulfillBootstrapHtml);
          await page.goto(bootstrapPath);
          await page.evaluate(async () => {
            await new Promise<void>((resolve, reject) => {
              const deleteReq = indexedDB.deleteDatabase("ExLibrisDB");
              deleteReq.onerror = () =>
                reject(
                  deleteReq.error ??
                    new Error("Failed to delete v10 ExLibrisDB"),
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
    }
  });
});
