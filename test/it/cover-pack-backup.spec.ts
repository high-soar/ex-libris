import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import type { MockAppBridge } from "../../src/bridges/app/mockAppBridge";
import { buildSyntheticZip } from "../../src/engine/zip/__fixtures__/zipBuilder";
import {
  buildCoverKey,
  decompressAndParseCoverManifest,
  extractVerifiedCoverPackEntries,
} from "../../src/providers/sync/coverPackFormat";
import type {
  CloudCoverFileMetadata,
  CloudCoverManifestFileMetadata,
  CloudCoverPackFileMetadata,
} from "../../src/providers/sync/coverPackTypes";
import type {
  DriveSyncRootRecord,
  SeriesRecord,
  VolumeRecord,
} from "../../src/storage/types";
import {
  buildSyntheticThreePageArchive,
  createSyntheticPng,
  enterWingFromEntrance,
  openDetailFromShelfTile,
  quickReadFromShelfTile,
  readSyncMetaValue,
  resetTestDatabase,
  trackPageErrors,
  waitForServicesReady,
} from "./helpers";

const BASE_TIME = Date.parse("2026-12-28T09:00:00.000Z");

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Authorization, Range",
  "Access-Control-Expose-Headers":
    "Content-Range, Content-Length, Accept-Ranges",
};

interface StoredCoverFileSnapshot {
  readonly metadata: CloudCoverFileMetadata;
  readonly bytes: number[];
}

interface RecordedDriveMediaRequest {
  readonly seq: number;
  readonly fileId: string;
  readonly status: number;
}

interface DriveMediaRouteController {
  readonly requests: RecordedDriveMediaRequest[];
  readonly clearRequests: () => void;
}

interface InspectableVolumeRow {
  readonly id: string;
  readonly seriesId: string;
  readonly driveFileId: string;
  readonly rootFolderId: string;
  readonly coverStatus: VolumeRecord["coverStatus"];
  readonly hasCoverBlob: boolean;
  readonly coverBlobType: string | null;
  readonly coverBlobSize: number;
  readonly updatedAt: number;
  readonly isTrashed: 0 | 1;
}

function trackConsoleErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") {
      errors.push(msg.text());
    }
  });
  return errors;
}

function trackUnexpectedExternalRequests(
  page: Page,
  options: { readonly allowDriveMediaRoute?: boolean } = {},
): {
  readonly urls: string[];
  readonly dispose: () => void;
} {
  const allowDriveMediaRoute = options.allowDriveMediaRoute ?? false;
  const urls: string[] = [];
  const onRequest = (request: { url: () => string }) => {
    const url = request.url();
    if (
      !url.startsWith("http://127.0.0.1") &&
      !url.startsWith("http://localhost") &&
      !url.startsWith("blob:") &&
      !url.startsWith("data:") &&
      !(
        allowDriveMediaRoute &&
        url.startsWith("https://www.googleapis.com/drive/v3/files/")
      )
    ) {
      urls.push(url);
    }
  };
  page.on("request", onRequest);
  return {
    urls,
    dispose: () => {
      page.off("request", onRequest);
    },
  };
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
): Promise<DriveMediaRouteController> {
  const requests: RecordedDriveMediaRequest[] = [];
  let seq = 0;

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

      const currentSeq = ++seq;
      const parsedUrl = new URL(request.url());
      const segments = parsedUrl.pathname.split("/").filter(Boolean);
      const fileId = decodeURIComponent(segments[segments.length - 1] ?? "");
      const headers = await request.allHeaders();
      const rangeHeader = headers["range"] ?? null;

      const archive = archivesByFileId.get(fileId);
      if (!archive) {
        requests.push({ seq: currentSeq, fileId, status: 404 });
        await route
          .fulfill({ status: 404, headers: CORS_HEADERS, body: "Not Found" })
          .catch(() => {});
        return;
      }

      const parsedRange = parseRangeHeader(rangeHeader, archive.byteLength);
      if (!parsedRange) {
        requests.push({ seq: currentSeq, fileId, status: 416 });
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
      requests.push({ seq: currentSeq, fileId, status: 206 });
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

  return {
    requests,
    clearRequests: () => {
      requests.length = 0;
    },
  };
}

function buildColoredCoverArchive(
  rgba: readonly [number, number, number, number],
): Uint8Array {
  const coverPng = createSyntheticPng(rgba, 80, 120);
  const page2Png = createSyntheticPng([0, 200, 100, 255], 64, 96);
  return buildSyntheticZip({
    entries: [
      { name: "001.png", data: coverPng, compressionMethod: 0 },
      { name: "002.png", data: page2Png, compressionMethod: 8 },
    ],
  });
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
    coverStatus: "pending",
    coverCropMode: "auto",
    coverPageIndex: 0,
    coverUpdatedAt: null,
    isTrashed: 0,
    addedAt: BASE_TIME,
    updatedAt: BASE_TIME,
    ...overrides,
  };
}

async function createRealWebpBytes(
  page: Page,
  rgba: readonly [number, number, number, number],
  width = 80,
  height = 120,
): Promise<Uint8Array> {
  const raw = await page.evaluate(
    async ({ color, w, h }) => {
      const canvas = new OffscreenCanvas(w, h);
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        throw new Error("OffscreenCanvas 2d context is unavailable");
      }
      ctx.fillStyle = `rgba(${color[0]}, ${color[1]}, ${color[2]}, ${color[3] / 255})`;
      ctx.fillRect(0, 0, w, h);
      ctx.fillStyle = `rgba(${(color[0] + 60) % 255}, ${(color[1] + 90) % 255}, ${(color[2] + 120) % 255}, 1)`;
      ctx.fillRect(8, 8, Math.max(8, w - 16), Math.max(8, Math.floor(h / 3)));
      const blob = await canvas.convertToBlob({
        type: "image/webp",
        quality: 0.8,
      });
      return Array.from(new Uint8Array(await blob.arrayBuffer()));
    },
    { color: rgba, w: width, h: height },
  );
  return new Uint8Array(raw);
}

async function putDbRecords(
  page: Page,
  input: {
    readonly driveSyncRoots?: readonly DriveSyncRootRecord[];
    readonly series?: readonly SeriesRecord[];
    readonly volumes?: readonly {
      readonly record: VolumeRecord;
      readonly coverWebpBytes?: Uint8Array | null;
    }[];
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
  },
): Promise<void> {
  const serializedVolumes = input.volumes?.map((item) => ({
    record: { ...item.record, coverBlob: null },
    coverBytes:
      item.coverWebpBytes !== undefined && item.coverWebpBytes !== null
        ? Array.from(item.coverWebpBytes)
        : null,
  }));

  await page.evaluate(
    async ({ roots, series, volumes, zipCache }) => {
      await new Promise<void>((resolve, reject) => {
        const request = indexedDB.open("ExLibrisDB");
        request.onerror = () =>
          reject(request.error ?? new Error("Failed to open ExLibrisDB"));
        request.onsuccess = () => {
          const idb = request.result;
          const stores: string[] = [];
          if (roots && roots.length > 0) stores.push("driveSyncRoots");
          if (series && series.length > 0) stores.push("series");
          if (volumes && volumes.length > 0) stores.push("volumes");
          if (zipCache && zipCache.length > 0) stores.push("zipIndexCache");
          if (stores.length === 0) {
            idb.close();
            resolve();
            return;
          }
          const tx = idb.transaction(stores, "readwrite");
          if (roots && roots.length > 0) {
            const store = tx.objectStore("driveSyncRoots");
            for (const row of roots) {
              store.put(row);
            }
          }
          if (series && series.length > 0) {
            const store = tx.objectStore("series");
            for (const row of series) {
              store.put(row);
            }
          }
          if (volumes && volumes.length > 0) {
            const store = tx.objectStore("volumes");
            for (const item of volumes) {
              const coverBlob =
                item.coverBytes !== null
                  ? new Blob([new Uint8Array(item.coverBytes)], {
                      type: "image/webp",
                    })
                  : null;
              store.put({
                ...item.record,
                coverBlob,
              });
            }
          }
          if (zipCache && zipCache.length > 0) {
            const store = tx.objectStore("zipIndexCache");
            for (const row of zipCache) {
              store.put(row);
            }
          }
          tx.oncomplete = () => {
            idb.close();
            resolve();
          };
          tx.onerror = () => {
            idb.close();
            reject(tx.error ?? new Error("Failed to seed IndexedDB"));
          };
        };
      });
    },
    {
      roots: input.driveSyncRoots,
      series: input.series,
      volumes: serializedVolumes,
      zipCache: input.zipIndexCache,
    },
  );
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
        for (const name of storeNames) {
          tx.objectStore(name).clear();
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

async function readInspectableVolumes(
  page: Page,
): Promise<readonly InspectableVolumeRow[]> {
  return page.evaluate(async () => {
    return await new Promise<readonly InspectableVolumeRow[]>(
      (resolve, reject) => {
        const request = indexedDB.open("ExLibrisDB");
        request.onerror = () =>
          reject(request.error ?? new Error("Failed to open ExLibrisDB"));
        request.onsuccess = () => {
          const idb = request.result;
          const tx = idb.transaction("volumes", "readonly");
          const req = tx.objectStore("volumes").getAll();
          req.onerror = () => {
            idb.close();
            reject(req.error ?? new Error("Failed to read volumes"));
          };
          req.onsuccess = () => {
            const rows = (req.result as VolumeRecord[])
              .slice()
              .sort((a, b) => a.id.localeCompare(b.id))
              .map((v) => ({
                id: v.id,
                seriesId: v.seriesId,
                driveFileId: v.driveFileId,
                rootFolderId: v.rootFolderId,
                coverStatus: v.coverStatus,
                hasCoverBlob: v.coverBlob !== null,
                coverBlobType: v.coverBlob?.type ?? null,
                coverBlobSize: v.coverBlob?.size ?? 0,
                updatedAt: v.updatedAt,
                isTrashed: v.isTrashed,
              }));
            idb.close();
            resolve(rows);
          };
        };
      },
    );
  });
}

async function readSeriesUpdatedAtMap(
  page: Page,
): Promise<Record<string, number>> {
  return page.evaluate(async () => {
    const list =
      (await window.__exLibrisServices?.seriesRepo?.listActive()) ?? [];
    return Object.fromEntries(list.map((s) => [s.id, s.updatedAt]));
  });
}

async function signInOnSettings(page: Page): Promise<void> {
  await page.getByTestId("google-signin-button").click();
  await expect(page.getByTestId("google-auth-status-badge")).toHaveText(
    "連携済み",
  );
}

async function setCoverBackupAutoRun(
  page: Page,
  enabled: boolean,
): Promise<void> {
  await page.evaluate((flag) => {
    const toggle = window.__exLibrisServices?.setTestCoverBackupAutoRun;
    if (typeof toggle !== "function") {
      throw new Error(
        "window.__exLibrisServices.setTestCoverBackupAutoRun is not available",
      );
    }
    toggle(flag);
  }, enabled);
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

async function waitForCoverBackupIdle(page: Page): Promise<void> {
  await page.evaluate(async () => {
    await window.__exLibrisServices?.coverBackupScheduler?.waitForIdle();
  });
}

async function getStoredCoverFiles(
  page: Page,
  options?: {
    readonly type?: "cover-manifest" | "cover-pack";
    readonly bucket?: "b0" | "b1";
  },
): Promise<readonly StoredCoverFileSnapshot[]> {
  return page.evaluate((opts) => {
    const client = window.__exLibrisServices?.mockDriveAppDataClient;
    if (!client) {
      throw new Error("mockDriveAppDataClient is not available");
    }
    return client.getStoredCoverFiles(opts).map((entry) => ({
      metadata: entry.metadata,
      bytes: Array.from(entry.bytes),
    }));
  }, options);
}

async function seedStoredCoverFiles(
  page: Page,
  files: readonly StoredCoverFileSnapshot[],
): Promise<void> {
  await page.evaluate((entries) => {
    const client = window.__exLibrisServices?.mockDriveAppDataClient;
    if (!client) {
      throw new Error("mockDriveAppDataClient is not available");
    }
    for (const entry of entries) {
      client.seedCoverFile(entry.metadata, new Uint8Array(entry.bytes));
    }
  }, files);
}

async function getCoverCallCounts(page: Page): Promise<{
  readonly listCoverFiles: number;
  readonly uploadCoverFile: number;
  readonly downloadCoverFile: number;
  readonly deleteCoverFile: number;
}> {
  return page.evaluate(() => {
    const client = window.__exLibrisServices?.mockDriveAppDataClient;
    if (!client) {
      throw new Error("mockDriveAppDataClient is not available");
    }
    return client.getCoverCallCounts();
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

function isWebpBytes(bytes: Uint8Array): boolean {
  return (
    bytes.byteLength >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  );
}

test.describe("SCN-21: 表紙 WebP 差分パックバックアップ・2 段階 GC・動的優先段階復元・手動削除結合検証", () => {
  test.use({ viewport: { width: 375, height: 667 } });

  test("(1) 表紙差分パック自動＆非ブロッキング手動アップロード・ELCP v1/b0・b1分離・メタ一覧非混入・0 RTT差分スキップ・includeSecretWings ON→OFF即時b1パージ・非機密UI＆診断ログ", async ({
    context,
    page,
  }) => {
    test.setTimeout(60_000);
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    const pageErrors = trackPageErrors(page);
    const consoleErrors = trackConsoleErrors(page);
    const externalTracker = trackUnexpectedExternalRequests(page);

    try {
      await page.goto("/");
      await waitForServicesReady(page);
      await resetTestDatabase(page);

      // 未連携状態でも表紙の自動バックアップトグルを変更・永続化できること (AC-ST-25)
      await page.getByTestId("header-settings-button").click();
      await expect(page).toHaveURL(/\/settings$/);
      const coverToggle = page.getByTestId("settings-cover-backup-toggle");
      await expect(coverToggle).toHaveAttribute("aria-pressed", "true");
      await coverToggle.click();
      await expect(coverToggle).toHaveAttribute("aria-pressed", "false");
      await page.reload();
      await waitForServicesReady(page);
      await expect(coverToggle).toHaveAttribute("aria-pressed", "false");
      await coverToggle.click();
      await expect(coverToggle).toHaveAttribute("aria-pressed", "true");

      // Google ログイン & 通常館＋シークレット館の抽出済み WebP 表紙を投入
      await signInOnSettings(page);

      const webpNormA1 = await createRealWebpBytes(page, [220, 40, 40, 255]);
      const webpNormA2 = await createRealWebpBytes(page, [40, 180, 70, 255]);
      const webpNormB1 = await createRealWebpBytes(page, [40, 90, 220, 255]);
      const webpSec1 = await createRealWebpBytes(page, [180, 40, 200, 255]);
      const webpNormB2 = await createRealWebpBytes(page, [230, 170, 30, 255]);

      const rootNormal = makeRoot("root-normal", "通常書庫", { isSecret: 0 });
      const rootSecret = makeRoot("root-secret", "極秘秘密書庫", {
        isSecret: 1,
      });
      const seriesNormA = makeSeries("series-norm-a", "通常作品アルファ", {
        lastReadAt: BASE_TIME + 2_000,
      });
      const seriesNormB = makeSeries("series-norm-b", "通常作品ベータ", {
        lastReadAt: BASE_TIME + 1_000,
      });
      const seriesSec = makeSeries("series-sec-1", "極秘シークレット作品", {
        lastReadAt: BASE_TIME + 3_000,
      });
      const volNormA1 = makeVolume(
        "vol-norm-a-1",
        "series-norm-a",
        "root-normal",
        1,
        {
          driveFileId: "drive-norm-a-1",
          coverStatus: "ready",
          coverUpdatedAt: BASE_TIME + 100,
          updatedAt: BASE_TIME + 111,
        },
      );
      const volNormA2 = makeVolume(
        "vol-norm-a-2",
        "series-norm-a",
        "root-normal",
        2,
        {
          driveFileId: "drive-norm-a-2",
          coverStatus: "ready",
          coverUpdatedAt: BASE_TIME + 200,
          updatedAt: BASE_TIME + 222,
        },
      );
      const volNormB1 = makeVolume(
        "vol-norm-b-1",
        "series-norm-b",
        "root-normal",
        1,
        {
          driveFileId: "drive-norm-b-1",
          coverStatus: "ready",
          coverUpdatedAt: BASE_TIME + 300,
          updatedAt: BASE_TIME + 333,
        },
      );
      const volSec1 = makeVolume(
        "vol-sec-1",
        "series-sec-1",
        "root-secret",
        1,
        {
          driveFileId: "drive-sec-1",
          coverStatus: "ready",
          coverUpdatedAt: BASE_TIME + 400,
          updatedAt: BASE_TIME + 444,
        },
      );

      await putDbRecords(page, {
        driveSyncRoots: [rootNormal, rootSecret],
        series: [seriesNormA, seriesNormB, seriesSec],
        volumes: [
          { record: volNormA1, coverWebpBytes: webpNormA1 },
          { record: volNormA2, coverWebpBytes: webpNormA2 },
          { record: volNormB1, coverWebpBytes: webpNormB1 },
          { record: volSec1, coverWebpBytes: webpSec1 },
        ],
      });

      // SCR-01 ↔ SCR-04 往復で SettingsPage のルート一覧・ストレージ診断を再水和
      await page.getByTestId("settings-back-button").click();
      await expect(page).toHaveURL(/\/$/);
      await page.getByTestId("header-settings-button").click();
      await expect(page).toHaveURL(/\/settings$/);
      await expect(
        page.getByTestId("settings-storage-health-badge"),
      ).toHaveText("正常");
      await expect(
        page.getByTestId("settings-backup-include-secret-toggle"),
      ).toHaveAttribute("aria-pressed", "true");

      const preSeriesUpdatedAt = await readSeriesUpdatedAtMap(page);
      const preVolumesUpdatedAt = Object.fromEntries(
        (await readInspectableVolumes(page)).map((v) => [v.id, v.updatedAt]),
      );

      // まずメタバックアップを 1 件作成し、表紙ファイルが listBackups() へ混入しない基準を作る
      await page.getByTestId("settings-backup-run-now-button").click();
      await expect(page.getByTestId("cloud-backup-feedback")).toContainText(
        "手動バックアップを Google Drive に保存しました。",
      );
      await expect(page.getByTestId("settings-backup-list-item")).toHaveCount(
        1,
      );

      // 1. 自動表紙差分パックバックアップ（remainderDebounceMs=10s 経過後に b0/b1 自動生成）
      await setCoverBackupAutoRun(page, true);
      await page.evaluate(() => {
        window.__exLibrisServices?.coverBackupScheduler?.notifyCoversChanged();
      });

      await expect
        .poll(
          async () =>
            page.evaluate(
              () =>
                window.__exLibrisServices?.coverBackupScheduler?.getSnapshot()
                  .lastSuccessAt !== null,
            ),
          { timeout: 20_000 },
        )
        .toBe(true);
      await waitForCoverBackupIdle(page);

      // b0/b1 不透明バケット分離・ELCP v1 バイナリ検証・生 WebP 検証・listBackups() 非混入検証
      const storedAfterAuto = await getStoredCoverFiles(page);
      const b0Manifests = storedAfterAuto.filter(
        (
          f,
        ): f is { metadata: CloudCoverManifestFileMetadata; bytes: number[] } =>
          f.metadata.type === "cover-manifest" && f.metadata.bucket === "b0",
      );
      const b1Manifests = storedAfterAuto.filter(
        (
          f,
        ): f is { metadata: CloudCoverManifestFileMetadata; bytes: number[] } =>
          f.metadata.type === "cover-manifest" && f.metadata.bucket === "b1",
      );
      const b0Packs = storedAfterAuto.filter(
        (f): f is { metadata: CloudCoverPackFileMetadata; bytes: number[] } =>
          f.metadata.type === "cover-pack" && f.metadata.bucket === "b0",
      );
      const b1Packs = storedAfterAuto.filter(
        (f): f is { metadata: CloudCoverPackFileMetadata; bytes: number[] } =>
          f.metadata.type === "cover-pack" && f.metadata.bucket === "b1",
      );

      expect(b0Manifests).toHaveLength(1);
      expect(b1Manifests).toHaveLength(1);
      expect(b0Packs).toHaveLength(2); // rep (vol-norm-a-1, vol-norm-b-1) + other (vol-norm-a-2)
      expect(b1Packs).toHaveLength(1); // rep (vol-sec-1)

      const b0RepPack = b0Packs.find((p) => p.metadata.tier === "rep");
      const b0OtherPack = b0Packs.find((p) => p.metadata.tier === "other");
      expect(b0RepPack?.metadata.entryCount).toBe(2);
      expect(b0OtherPack?.metadata.entryCount).toBe(1);
      expect(b1Packs[0]?.metadata.tier).toBe("rep");
      expect(b1Packs[0]?.metadata.entryCount).toBe(1);

      // 全パックが ELCP v1 バイナリかつ無圧縮生 WebP・SHA-256 検証通過であること
      for (const packEntry of [...b0Packs, ...b1Packs]) {
        const raw = new Uint8Array(packEntry.bytes);
        expect(String.fromCharCode(raw[0], raw[1], raw[2], raw[3])).toBe(
          "ELCP",
        );
        const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
        expect(view.getUint16(4, false)).toBe(1);
        expect(view.getUint16(6, false)).toBe(0);
        const extracted = await extractVerifiedCoverPackEntries(raw);
        expect(extracted.skippedCorruptCount).toBe(0);
        expect(extracted.entries).toHaveLength(packEntry.metadata.entryCount);
        for (const item of extracted.entries) {
          expect(isWebpBytes(item.bytes)).toBe(true);
        }
      }

      // マニフェスト展開検証＆ファイル名・メタデータへ機密語句・driveFileId 非混入
      const parsedB0Manifest = await decompressAndParseCoverManifest(
        new Uint8Array(b0Manifests[0]!.bytes),
      );
      const parsedB1Manifest = await decompressAndParseCoverManifest(
        new Uint8Array(b1Manifests[0]!.bytes),
      );
      expect(parsedB0Manifest.entries.map((e) => e.coverKey).sort()).toEqual(
        [
          buildCoverKey(volNormA1),
          buildCoverKey(volNormA2),
          buildCoverKey(volNormB1),
        ].sort(),
      );
      expect(parsedB1Manifest.entries.map((e) => e.coverKey)).toEqual([
        buildCoverKey(volSec1),
      ]);
      for (const file of storedAfterAuto) {
        const metaJson = JSON.stringify(file.metadata);
        expect(metaJson).not.toMatch(/secret|シークレット|極秘/i);
        expect(metaJson).not.toContain("drive-norm-a-1");
        expect(metaJson).not.toContain("drive-sec-1");
      }

      // listBackups() に表紙ファイルが一切混入していないこと (AC-BK-06)
      await page.getByTestId("settings-backup-refresh-list-button").click();
      await expect(page.getByTestId("settings-backup-list-item")).toHaveCount(
        1,
      );
      const metaBackupCount = await page.evaluate(
        () =>
          window.__exLibrisServices?.mockDriveAppDataClient?.getStoredEntries()
            .length ?? -1,
      );
      expect(metaBackupCount).toBe(1);

      // SCR-04 表紙サブパネルに合算冊数・サイズのみ表示され、バケット内訳やシークレット語句が一切ないこと (AC-BS-38)
      await expect(
        page.getByTestId("settings-cover-backup-status-badge"),
      ).toHaveText("同期済み");
      await expect(
        page.getByTestId("settings-cover-backup-summary"),
      ).toContainText("4 冊 /");
      const subpanelTextBeforePurge = await page
        .getByTestId("settings-cover-backup-subpanel")
        .innerText();
      expect(subpanelTextBeforePurge).not.toMatch(/\bb0\b|\bb1\b/i);
      expect(subpanelTextBeforePurge).not.toMatch(/secret|シークレット|極秘/i);
      expect(subpanelTextBeforePurge).not.toContain("通常作品アルファ");

      // 2. 無変更時の自動 0 RTT 差分スキップ検証 (AC-BK-18)
      const callsBeforeZeroRtt = await getCoverCallCounts(page);
      await page.evaluate(() => {
        window.__exLibrisServices?.coverBackupScheduler?.notifyCoversChanged();
      });
      await expect
        .poll(
          async () => {
            await page.getByTestId("settings-copy-diagnostics-button").click();
            return page.evaluate(() => navigator.clipboard.readText());
          },
          { timeout: 10_000, intervals: [300, 500, 500] },
        )
        .toContain("Auto cover backup skipped (unchanged)");
      await waitForCoverBackupIdle(page);
      expect(await getCoverCallCounts(page)).toEqual(callsBeforeZeroRtt);

      // 3. 新規 1 冊追加後の非ブロッキング手動差分アップロード＆TR-09 本棚帰還継続検証 (AC-ST-26)
      const volNormB2 = makeVolume(
        "vol-norm-b-2",
        "series-norm-b",
        "root-normal",
        2,
        {
          driveFileId: "drive-norm-b-2",
          coverStatus: "ready",
          coverUpdatedAt: BASE_TIME + 500,
          updatedAt: BASE_TIME + 555,
        },
      );
      await putDbRecords(page, {
        volumes: [{ record: volNormB2, coverWebpBytes: webpNormB2 }],
      });

      // uploadCoverFile の最初の 1 回をゲート保持して非ブロッキング実行と TR-09 遷移継続を検証
      await page.evaluate(() => {
        const client = window.__exLibrisServices?.mockDriveAppDataClient;
        if (!client) {
          throw new Error("mockDriveAppDataClient is not available");
        }
        const w = window as unknown as {
          __scn21UploadArrived?: boolean;
          __scn21ReleaseUpload?: () => void;
        };
        w.__scn21UploadArrived = false;
        const origUpload = client.uploadCoverFile.bind(client);
        let gatedOnce = false;
        client.uploadCoverFile = async (input, signal) => {
          if (!gatedOnce && input.type === "cover-pack") {
            gatedOnce = true;
            w.__scn21UploadArrived = true;
            await new Promise<void>((resolve, reject) => {
              const onAbort = () => {
                reject(new DOMException("Aborted", "AbortError"));
              };
              if (signal?.aborted) {
                onAbort();
                return;
              }
              signal?.addEventListener("abort", onAbort, { once: true });
              w.__scn21ReleaseUpload = () => {
                signal?.removeEventListener("abort", onAbort);
                resolve();
              };
            });
          }
          return await origUpload(input, signal);
        };
      });

      await page.getByTestId("settings-cover-backup-upload-button").click();
      await expect
        .poll(() =>
          page.evaluate(
            () =>
              (window as unknown as { __scn21UploadArrived?: boolean })
                .__scn21UploadArrived === true,
          ),
        )
        .toBe(true);

      // 非ブロッキング確認: 進行中も戻るボタン活性、中止ボタン・進捗バー表示
      await expect(
        page.getByTestId("settings-cover-backup-status-badge"),
      ).toHaveText("表紙をバックアップ中");
      await expect(
        page.getByTestId("settings-cover-backup-progress"),
      ).toBeVisible();
      await expect(
        page.getByTestId("settings-cover-backup-cancel-button"),
      ).toHaveText("バックアップを中止");
      await expect(page.getByTestId("settings-back-button")).toBeEnabled();

      // TR-09 で SCR-01 へ戻った後も裏で安全継続すること
      await page.getByTestId("settings-back-button").click();
      await expect(page).toHaveURL(/\/$/);
      await page.evaluate(() => {
        (
          window as unknown as { __scn21ReleaseUpload?: () => void }
        ).__scn21ReleaseUpload?.();
      });
      await expect
        .poll(
          () =>
            page.evaluate(
              () =>
                window.__exLibrisServices?.coverBackupScheduler?.getSnapshot()
                  .syncedCoverCount ?? 0,
            ),
          { timeout: 15_000 },
        )
        .toBe(5);
      await waitForCoverBackupIdle(page);

      // SCR-04 へ戻り、合算 5 冊になっていることを確認
      await page.getByTestId("header-settings-button").click();
      await expect(page).toHaveURL(/\/settings$/);
      await expect(
        page.getByTestId("settings-cover-backup-status-badge"),
      ).toHaveText("同期済み");
      await expect(
        page.getByTestId("settings-cover-backup-summary"),
      ).toContainText("5 冊 /");

      // 4. includeSecretWings ON → OFF 切替による即時 b1 自動パージ＆ローカルシークレット表紙保持 (AC-BK-19, AC-ST-28)
      await page.getByTestId("settings-backup-include-secret-toggle").click();
      await expect(
        page.getByTestId("settings-backup-include-secret-toggle"),
      ).toHaveAttribute("aria-pressed", "false");

      await expect
        .poll(
          async () =>
            (await getStoredCoverFiles(page, { bucket: "b1" })).length,
          { timeout: 10_000 },
        )
        .toBe(0);
      await waitForCoverBackupIdle(page);

      // b0 のマニフェスト・パックは完全保持され、b1 のみ削除されていること
      const remainingB0 = await getStoredCoverFiles(page, { bucket: "b0" });
      expect(
        remainingB0.filter((f) => f.metadata.type === "cover-manifest"),
      ).toHaveLength(1);
      expect(
        remainingB0.filter((f) => f.metadata.type === "cover-pack"),
      ).toHaveLength(3);
      await expect(
        page.getByTestId("settings-cover-backup-summary"),
      ).toContainText("4 冊 /");

      // ローカル IndexedDB のシークレット館表紙は完全保持され、全巻/全シリーズの updatedAt も非汚染
      const postVolumes = await readInspectableVolumes(page);
      const secVolumeRow = postVolumes.find((v) => v.id === "vol-sec-1");
      expect(secVolumeRow?.coverStatus).toBe("ready");
      expect(secVolumeRow?.hasCoverBlob).toBe(true);
      expect(secVolumeRow?.coverBlobType).toBe("image/webp");
      expect(secVolumeRow?.coverBlobSize).toBeGreaterThan(0);

      for (const [volId, expectedUpdatedAt] of Object.entries(
        preVolumesUpdatedAt,
      )) {
        const row = postVolumes.find((v) => v.id === volId);
        expect(row?.updatedAt).toBe(expectedUpdatedAt);
      }
      expect(postVolumes.find((v) => v.id === "vol-norm-b-2")?.updatedAt).toBe(
        BASE_TIME + 555,
      );
      expect(await readSeriesUpdatedAtMap(page)).toEqual(preSeriesUpdatedAt);

      // 5. 診断ログ（クリップボードレポート＆UI 一覧）の非機密検証 (AC-BK-10)
      const diagReport = await copyDiagnosticsReportOnSettings(page);
      expect(diagReport).toContain("[backup] Cover backup completed");
      expect(diagReport).toContain(
        "mode=auto uploadedPacks=0 uploadedCovers=0 compactedPacks=0 deletedPacks=2",
      );
      expect(diagReport).toContain(
        "[backup] Auto cover backup skipped (unchanged)",
      );
      for (const forbidden of [
        "通常作品アルファ",
        "通常作品ベータ",
        "極秘シークレット作品",
        "通常書庫",
        "極秘秘密書庫",
        "drive-norm-a-1",
        "drive-norm-a-2",
        "drive-norm-b-1",
        "drive-norm-b-2",
        "drive-sec-1",
        "includesSecretWings",
      ]) {
        expect(diagReport).not.toContain(forbidden);
      }
      expect(diagReport).not.toMatch(/secret|シークレット|極秘/i);
      expect(diagReport).not.toMatch(/\bb0\b|\bb1\b/i);

      expect(externalTracker.urls).toEqual([]);
      expect(pageErrors).toEqual([]);
      expect(consoleErrors).toEqual([]);
    } finally {
      externalTracker.dispose();
    }
  });

  test("(2) 2 段階自動 GC（参照 0 孤立＆未参照パック即時削除 ＋ 有効エントリ率 < 50% 劣化パック再パック ＋ 極小パック 3 件結合）", async ({
    context,
    page,
  }) => {
    test.setTimeout(60_000);
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    const pageErrors = trackPageErrors(page);
    const consoleErrors = trackConsoleErrors(page);
    const externalTracker = trackUnexpectedExternalRequests(page);

    try {
      await page.goto("/");
      await waitForServicesReady(page);
      await resetTestDatabase(page);

      await page.getByTestId("header-settings-button").click();
      await expect(page).toHaveURL(/\/settings$/);
      await signInOnSettings(page);

      const webp1 = await createRealWebpBytes(page, [210, 50, 50, 255]);
      const webp2 = await createRealWebpBytes(page, [50, 210, 50, 255]);
      const webp3 = await createRealWebpBytes(page, [50, 50, 210, 255]);
      const webp4 = await createRealWebpBytes(page, [210, 210, 50, 255]);
      const webpDead = await createRealWebpBytes(page, [120, 120, 120, 255]);
      const webpTiny2 = await createRealWebpBytes(page, [200, 90, 180, 255]);
      const webpTiny3 = await createRealWebpBytes(page, [60, 200, 200, 255]);

      const rootGc = makeRoot("root-gc", "GC検証書庫");
      const s1 = makeSeries("series-gc-1", "GC作品1");
      const s2 = makeSeries("series-gc-2", "GC作品2");
      const s3 = makeSeries("series-gc-3", "GC作品3");
      const s4 = makeSeries("series-gc-4", "GC作品4");
      const sDead = makeSeries("series-gc-dead", "GC削除作品");
      const v1 = makeVolume("vol-gc-1", "series-gc-1", "root-gc", 1, {
        driveFileId: "drive-gc-1",
        coverStatus: "ready",
        coverUpdatedAt: BASE_TIME + 100,
        updatedAt: BASE_TIME + 101,
      });
      const v2 = makeVolume("vol-gc-2", "series-gc-2", "root-gc", 1, {
        driveFileId: "drive-gc-2",
        coverStatus: "ready",
        coverUpdatedAt: BASE_TIME + 100,
      });
      const v3 = makeVolume("vol-gc-3", "series-gc-3", "root-gc", 1, {
        driveFileId: "drive-gc-3",
        coverStatus: "ready",
        coverUpdatedAt: BASE_TIME + 100,
      });
      const v4 = makeVolume("vol-gc-4", "series-gc-4", "root-gc", 1, {
        driveFileId: "drive-gc-4",
        coverStatus: "ready",
        coverUpdatedAt: BASE_TIME + 100,
      });
      const vDead = makeVolume("vol-gc-dead", "series-gc-dead", "root-gc", 1, {
        driveFileId: "drive-gc-dead",
        coverStatus: "ready",
        coverUpdatedAt: BASE_TIME + 100,
      });

      // Step 1: 4 巻を最初のパック (packA: 4 冊) にバックアップ
      await putDbRecords(page, {
        driveSyncRoots: [rootGc],
        series: [s1, s2, s3, s4],
        volumes: [
          { record: v1, coverWebpBytes: webp1 },
          { record: v2, coverWebpBytes: webp2 },
          { record: v3, coverWebpBytes: webp3 },
          { record: v4, coverWebpBytes: webp4 },
        ],
      });
      await page.getByTestId("settings-storage-refresh-button").click();
      await expect(page.getByTestId("settings-storage-counts")).toContainText(
        "巻 4",
      );

      await page.getByTestId("settings-cover-backup-upload-button").click();
      await expect(
        page.getByTestId("settings-cover-backup-summary"),
      ).toContainText("4 冊 /");
      await waitForCoverBackupIdle(page);

      const initialPacks = await getStoredCoverFiles(page, {
        bucket: "b0",
        type: "cover-pack",
      });
      expect(initialPacks).toHaveLength(1);
      const packAFileId = initialPacks[0]!.metadata.fileId;

      // Step 2: 削除用 1 巻を追加バックアップし、別パック (packDead: 1 冊) を生成
      await putDbRecords(page, {
        series: [sDead],
        volumes: [{ record: vDead, coverWebpBytes: webpDead }],
      });
      await page.getByTestId("settings-cover-backup-upload-button").click();
      await expect(
        page.getByTestId("settings-cover-backup-summary"),
      ).toContainText("5 冊 /");
      await waitForCoverBackupIdle(page);

      const packsAfterDeadAdd = await getStoredCoverFiles(page, {
        bucket: "b0",
        type: "cover-pack",
      });
      expect(packsAfterDeadAdd).toHaveLength(2);
      const packDeadFileId = packsAfterDeadAdd.find(
        (p) => p.metadata.fileId !== packAFileId,
      )!.metadata.fileId;

      // Step 3: 未参照のリモート孤立パックを直接 Drive へ投入
      const orphanFileId = "orphan-remote-pack-001";
      await page.evaluate(
        ({ fileId, createdAt }) => {
          const client = window.__exLibrisServices?.mockDriveAppDataClient;
          if (!client) {
            throw new Error("mockDriveAppDataClient is not available");
          }
          client.seedCoverFile(
            {
              type: "cover-pack",
              fileId,
              name: "ex-libris-cover-pack-b0-rep-orphan0000000001.bin",
              schemaVersion: 1,
              bucket: "b0",
              tier: "rep",
              packId: "orphan0000000001",
              createdAt,
              byteSize: 16,
              entryCount: 1,
              sha256: "a".repeat(64),
            },
            new Uint8Array(16),
          );
        },
        { fileId: orphanFileId, createdAt: BASE_TIME },
      );

      // Step 4: vDead をゴミ箱化（packDead は参照 0 -> Stage 1 削除）＋
      // v2, v3, v4 をゴミ箱化（packA は有効 1/4 = 25% < 50% -> Stage 2a 再パック＆旧 packA 削除）
      await putDbRecords(page, {
        volumes: [
          { record: { ...v2, isTrashed: 1 }, coverWebpBytes: null },
          { record: { ...v3, isTrashed: 1 }, coverWebpBytes: null },
          { record: { ...v4, isTrashed: 1 }, coverWebpBytes: null },
          { record: { ...vDead, isTrashed: 1 }, coverWebpBytes: null },
        ],
      });

      await page.getByTestId("settings-cover-backup-upload-button").click();
      await expect(
        page.getByTestId("settings-cover-backup-summary"),
      ).toContainText("1 冊 /");
      await waitForCoverBackupIdle(page);

      // 孤立パック・参照 0 パック・旧劣化パックが全削除され、新規再パック 1 件のみ残ること
      const packsAfterGc = await getStoredCoverFiles(page, {
        bucket: "b0",
        type: "cover-pack",
      });
      expect(packsAfterGc).toHaveLength(1);
      const repacked = packsAfterGc[0]!;
      expect(repacked.metadata.fileId).not.toBe(packAFileId);
      expect(repacked.metadata.fileId).not.toBe(packDeadFileId);
      expect(repacked.metadata.fileId).not.toBe(orphanFileId);
      expect(repacked.metadata.type).toBe("cover-pack");
      if (repacked.metadata.type === "cover-pack") {
        expect(repacked.metadata.entryCount).toBe(1);
        expect(repacked.metadata.tier).toBe("rep");
      }

      const extractedRepacked = await extractVerifiedCoverPackEntries(
        new Uint8Array(repacked.bytes),
      );
      expect(extractedRepacked.entries).toHaveLength(1);
      expect(extractedRepacked.entries[0]?.coverKey).toBe(buildCoverKey(v1));
      expect(Array.from(extractedRepacked.entries[0]!.bytes)).toEqual(
        Array.from(webp1),
      );

      const manifestsAfterGc = await getStoredCoverFiles(page, {
        bucket: "b0",
        type: "cover-manifest",
      });
      expect(manifestsAfterGc).toHaveLength(1);
      const parsedManifestAfterGc = await decompressAndParseCoverManifest(
        new Uint8Array(manifestsAfterGc[0]!.bytes),
      );
      expect(parsedManifestAfterGc.packs).toHaveLength(1);
      expect(parsedManifestAfterGc.packs[0]?.fileId).toBe(
        repacked.metadata.fileId,
      );
      expect(parsedManifestAfterGc.entries.map((e) => e.coverKey)).toEqual([
        buildCoverKey(v1),
      ]);

      // v1 の updatedAt が汚染されていないこと
      const v1Post = (await readInspectableVolumes(page)).find(
        (v) => v.id === "vol-gc-1",
      );
      expect(v1Post?.updatedAt).toBe(BASE_TIME + 101);

      // 診断ログに Stage 1 + Stage 2 実行結果（compactedPacks=1 deletedPacks=3）が記録されること
      const diagAfterDegradedGc = await copyDiagnosticsReportOnSettings(page);
      expect(diagAfterDegradedGc).toContain("compactedPacks=1 deletedPacks=3");

      // Step 5: Stage 2b 極小パック結合（< 512 KiB の rep パックが 3 個揃った瞬間に 1 パックへ自動結合）
      const sTiny2 = makeSeries("series-gc-tiny-2", "極小作品2");
      const sTiny3 = makeSeries("series-gc-tiny-3", "極小作品3");
      const vTiny2 = makeVolume(
        "vol-gc-tiny-2",
        "series-gc-tiny-2",
        "root-gc",
        1,
        {
          driveFileId: "drive-gc-tiny-2",
          coverStatus: "ready",
          coverUpdatedAt: BASE_TIME + 200,
        },
      );
      const vTiny3 = makeVolume(
        "vol-gc-tiny-3",
        "series-gc-tiny-3",
        "root-gc",
        1,
        {
          driveFileId: "drive-gc-tiny-3",
          coverStatus: "ready",
          coverUpdatedAt: BASE_TIME + 300,
        },
      );

      await putDbRecords(page, {
        series: [sTiny2],
        volumes: [{ record: vTiny2, coverWebpBytes: webpTiny2 }],
      });
      await page.getByTestId("settings-cover-backup-upload-button").click();
      await expect(
        page.getByTestId("settings-cover-backup-summary"),
      ).toContainText("2 冊 /");
      await waitForCoverBackupIdle(page);
      expect(
        await getStoredCoverFiles(page, { bucket: "b0", type: "cover-pack" }),
      ).toHaveLength(2);

      await putDbRecords(page, {
        series: [sTiny3],
        volumes: [{ record: vTiny3, coverWebpBytes: webpTiny3 }],
      });
      await page.getByTestId("settings-cover-backup-upload-button").click();
      await expect(
        page.getByTestId("settings-cover-backup-summary"),
      ).toContainText("3 冊 /");
      await waitForCoverBackupIdle(page);

      const packsAfterCoalesce = await getStoredCoverFiles(page, {
        bucket: "b0",
        type: "cover-pack",
      });
      expect(packsAfterCoalesce).toHaveLength(1);
      if (packsAfterCoalesce[0]!.metadata.type === "cover-pack") {
        expect(packsAfterCoalesce[0]!.metadata.entryCount).toBe(3);
      }

      expect(externalTracker.urls).toEqual([]);
      expect(pageErrors).toEqual([]);
      expect(consoleErrors).toEqual([]);
    } finally {
      externalTracker.dispose();
    }
  });

  test("(3) メタ復元直後の自動段階表紙復元・SCR-04/SCR-01「クラウドから表紙を復元中」進捗＆AC-BS-38非漏洩・可視巻パック最優先DL・cover-restore排他→未保存巻Drive抽出フォールバック・updatedAt非汚染", async ({
    context,
    page,
  }) => {
    test.setTimeout(60_000);
    const pageErrors = trackPageErrors(page);
    const consoleErrors = trackConsoleErrors(page);
    const externalTracker = trackUnexpectedExternalRequests(page, {
      allowDriveMediaRoute: true,
    });

    const zipA1 = buildColoredCoverArchive([220, 40, 40, 255]);
    const zipB1 = buildColoredCoverArchive([40, 190, 60, 255]);
    const zipC1Fallback = buildColoredCoverArchive([230, 180, 30, 255]);
    const zipC2 = buildColoredCoverArchive([50, 90, 230, 255]);
    const zipSec1 = buildColoredCoverArchive([190, 50, 210, 255]);

    const routeController = await installDriveMediaRangeRoute(
      context,
      new Map<string, Uint8Array>([
        ["drive-st-a-1", zipA1],
        ["drive-st-b-1", zipB1],
        ["drive-st-c-1", zipC1Fallback],
        ["drive-st-c-2", zipC2],
        ["drive-st-sec-1", zipSec1],
      ]),
    );

    try {
      await page.goto("/");
      await waitForServicesReady(page);
      await resetTestDatabase(page);

      await page.getByTestId("header-settings-button").click();
      await expect(page).toHaveURL(/\/settings$/);
      await signInOnSettings(page);

      const webpA1 = await createRealWebpBytes(page, [220, 40, 40, 255]);
      const webpB1 = await createRealWebpBytes(page, [40, 190, 60, 255]);
      const webpC2 = await createRealWebpBytes(page, [50, 90, 230, 255]);
      const webpSec1 = await createRealWebpBytes(page, [190, 50, 210, 255]);

      const rootNorm = makeRoot("root-st-norm", "通常書庫");
      const rootSec = makeRoot("root-st-sec", "秘密書庫", { isSecret: 1 });
      const seriesA = makeSeries("series-st-a", "あ作品", {
        lastReadAt: BASE_TIME + 1_000,
      });
      const seriesB = makeSeries("series-st-b", "い作品", {
        lastReadAt: BASE_TIME + 2_000,
      });
      const seriesC = makeSeries("series-st-c", "う作品", {
        lastReadAt: BASE_TIME + 3_000,
      });
      const seriesSec = makeSeries("series-st-sec", "秘密作品", {
        lastReadAt: BASE_TIME + 4_000,
      });

      const volA1 = makeVolume("vol-st-a-1", "series-st-a", "root-st-norm", 1, {
        driveFileId: "drive-st-a-1",
        fileSize: zipA1.byteLength,
        coverStatus: "ready",
        coverUpdatedAt: BASE_TIME + 100,
        updatedAt: BASE_TIME + 1_001,
      });
      const volB1 = makeVolume("vol-st-b-1", "series-st-b", "root-st-norm", 1, {
        driveFileId: "drive-st-b-1",
        fileSize: zipB1.byteLength,
        coverStatus: "ready",
        coverUpdatedAt: BASE_TIME + 200,
        updatedAt: BASE_TIME + 1_002,
      });
      // vol-st-c-1 は意図的に coverStatus="pending" のままにして表紙パック未保存巻（Drive 抽出フォールバック対象）とする
      const volC1Missing = makeVolume(
        "vol-st-c-1",
        "series-st-c",
        "root-st-norm",
        1,
        {
          driveFileId: "drive-st-c-1",
          fileSize: zipC1Fallback.byteLength,
          coverStatus: "pending",
          coverUpdatedAt: null,
          updatedAt: BASE_TIME + 1_003,
        },
      );
      // vol-st-c-2 は other ティアの独立パックへ格納し、SCR-02 可視時の動的優先 DL（other なのに rep の packB より先に DL）を検証
      const volC2Viewed = makeVolume(
        "vol-st-c-2",
        "series-st-c",
        "root-st-norm",
        2,
        {
          driveFileId: "drive-st-c-2",
          fileSize: zipC2.byteLength,
          coverStatus: "ready",
          coverUpdatedAt: BASE_TIME + 300,
          updatedAt: BASE_TIME + 1_004,
        },
      );
      const volSec1 = makeVolume(
        "vol-st-sec-1",
        "series-st-sec",
        "root-st-sec",
        1,
        {
          driveFileId: "drive-st-sec-1",
          fileSize: zipSec1.byteLength,
          coverStatus: "ready",
          coverUpdatedAt: BASE_TIME + 400,
          updatedAt: BASE_TIME + 1_005,
        },
      );

      // パック 1: packA (b0, rep, 最古 createdAt)
      await putDbRecords(page, {
        driveSyncRoots: [rootNorm, rootSec],
        series: [seriesA],
        volumes: [{ record: volA1, coverWebpBytes: webpA1 }],
      });
      await page.getByTestId("settings-storage-refresh-button").click();
      await expect(page.getByTestId("settings-storage-counts")).toContainText(
        "巻 1",
      );
      await page.getByTestId("settings-cover-backup-upload-button").click();
      await expect(
        page.getByTestId("settings-cover-backup-summary"),
      ).toContainText("1 冊 /");
      await waitForCoverBackupIdle(page);
      const packAFileId = (
        await getStoredCoverFiles(page, { bucket: "b0", type: "cover-pack" })
      )[0]!.metadata.fileId;

      // パック 2: packB (b0, rep, packA より新しい createdAt)
      await putDbRecords(page, {
        series: [seriesB],
        volumes: [{ record: volB1, coverWebpBytes: webpB1 }],
      });
      await page.getByTestId("settings-cover-backup-upload-button").click();
      await expect(
        page.getByTestId("settings-cover-backup-summary"),
      ).toContainText("2 冊 /");
      await waitForCoverBackupIdle(page);
      const packBFileId = (
        await getStoredCoverFiles(page, { bucket: "b0", type: "cover-pack" })
      ).find((f) => f.metadata.fileId !== packAFileId)!.metadata.fileId;

      // パック 3 & 4: packC2 (b0, other) + packSec (b1, rep)（volC1Missing は pending のためパック対象外）
      await putDbRecords(page, {
        series: [seriesC, seriesSec],
        volumes: [
          { record: volC1Missing, coverWebpBytes: null },
          { record: volC2Viewed, coverWebpBytes: webpC2 },
          { record: volSec1, coverWebpBytes: webpSec1 },
        ],
      });
      await page.getByTestId("settings-cover-backup-upload-button").click();
      await expect(
        page.getByTestId("settings-cover-backup-summary"),
      ).toContainText("4 冊 /");
      await waitForCoverBackupIdle(page);

      const allPacks = await getStoredCoverFiles(page, { type: "cover-pack" });
      expect(allPacks).toHaveLength(4);
      const packC2FileId = allPacks.find(
        (f) =>
          f.metadata.type === "cover-pack" &&
          f.metadata.bucket === "b0" &&
          f.metadata.tier === "other",
      )!.metadata.fileId;
      const packSecFileId = allPacks.find(
        (f) => f.metadata.type === "cover-pack" && f.metadata.bucket === "b1",
      )!.metadata.fileId;

      // メタバックアップを作成（全 5 巻のメタ情報を保存）
      await page.getByTestId("settings-storage-refresh-button").click();
      await expect(page.getByTestId("settings-storage-counts")).toContainText(
        "巻 5",
      );
      await page.getByTestId("settings-backup-run-now-button").click();
      await expect(page.getByTestId("cloud-backup-feedback")).toContainText(
        "手動バックアップを Google Drive に保存しました。",
      );
      await expect(page.getByTestId("settings-backup-list-item")).toHaveCount(
        1,
      );

      // ローカル DB を空化（再インストール直後相当）してストレージ診断更新
      await clearBusinessTables(page);
      await page.getByTestId("settings-storage-refresh-button").click();
      await expect(page.getByTestId("settings-storage-counts")).toContainText(
        "巻 0",
      );

      // 表紙抽出・表紙パック復元の双方を自動稼働モードにし、packA DL をゲート保持＋全パック DL 順を記録
      await setCoverExtractionAutoRun(page, true);
      await setCoverBackupAutoRun(page, true);
      routeController.clearRequests();

      await page.evaluate((targetHoldId) => {
        const client = window.__exLibrisServices?.mockDriveAppDataClient;
        if (!client) {
          throw new Error("mockDriveAppDataClient is not available");
        }
        const w = window as unknown as {
          __scn21PackDownloadOrder?: string[];
          __scn21HeldPackFileId?: string | null;
          __scn21ReleaseHeldPack?: () => void;
        };
        w.__scn21PackDownloadOrder = [];
        w.__scn21HeldPackFileId = null;
        const origDownload = client.downloadCoverFile.bind(client);
        client.downloadCoverFile = async (fileId, options, signal) => {
          const isPack = client
            .getStoredCoverFiles({ type: "cover-pack" })
            .some((f) => f.metadata.fileId === fileId);
          if (isPack) {
            w.__scn21PackDownloadOrder?.push(fileId);
          }
          if (fileId === targetHoldId) {
            w.__scn21HeldPackFileId = fileId;
            await new Promise<void>((resolve, reject) => {
              const onAbort = () => {
                reject(new DOMException("Aborted", "AbortError"));
              };
              if (signal?.aborted) {
                onAbort();
                return;
              }
              signal?.addEventListener("abort", onAbort, { once: true });
              w.__scn21ReleaseHeldPack = () => {
                signal?.removeEventListener("abort", onAbort);
                resolve();
              };
            });
          }
          return await origDownload(fileId, options, signal);
        };
      }, packAFileId);

      // メタ復元を実行 → 裏で自動表紙段階復元が起動して packA でゲート停止
      await page.getByTestId("settings-backup-restore-button").click();
      await expect(
        page.getByTestId("cloud-backup-restore-modal"),
      ).toBeVisible();
      await page.getByTestId("confirm-restore-cloud-backup-button").click();
      await expect(page.getByTestId("cloud-backup-restore-modal")).toHaveCount(
        0,
      );

      await expect
        .poll(() =>
          page.evaluate(
            () =>
              (window as unknown as { __scn21HeldPackFileId?: string | null })
                .__scn21HeldPackFileId,
          ),
        )
        .toBe(packAFileId);

      // 1. SCR-04 表示確認: CoverExtractionSection が「クラウド復元中」、CloudBackupSection が「表紙を復元中」、戻るボタンは非ブロック
      await expect(page.getByTestId("settings-cover-status-badge")).toHaveText(
        "クラウド復元中",
      );
      await expect(page.getByTestId("settings-cover-counts")).toContainText(
        "クラウドから表紙を復元中: 0 / 5 冊",
      );
      await expect(
        page.getByTestId("settings-cover-backup-status-badge"),
      ).toHaveText("表紙を復元中");
      await expect(
        page.getByTestId("settings-cover-backup-progress"),
      ).toContainText("表紙を復元中: 0 / 4 冊");
      await expect(page.getByTestId("settings-back-button")).toBeEnabled();

      // cover-restore 排他が効いて Drive ZIP 再抽出が 0 件であること (AC-COV-13)
      const pauseReasonsDuringRestore = await page.evaluate(
        () =>
          window.__exLibrisServices?.coverExtractionScheduler?.getSnapshot()
            .pauseReasons ?? [],
      );
      expect(pauseReasonsDuringRestore).toContain("cover-restore");
      expect(routeController.requests).toEqual([]);

      // 2. 非ブロッキング TR-09 で SCR-01 へ復帰 → BookshelfWingStatusStrip & BookshelfToolbar に AC-BS-38 準拠（シークレット除外 4 冊）進捗表示
      await page.getByTestId("settings-back-button").click();
      await expect(page).toHaveURL(/\/$/);
      await enterWingFromEntrance(page, "root-st-norm");
      await expect(page.getByTestId("bookshelf-cover-status")).toHaveText(
        "クラウドから表紙を復元中: 0 / 4 冊",
      );

      // 全館横断絞り込みビュー (BookshelfToolbar) でも AC-BS-38 準拠の可視 4 冊のみ表示されること (AC-BS-44)
      await page.getByTestId("header-search-button").click();
      await expect(page.getByTestId("bookshelf-search-modal")).toBeVisible();
      await page.getByTestId("bookshelf-search-wing-chip-all").click();
      await page.getByTestId("bookshelf-search-input").fill("作品");
      await page.getByTestId("bookshelf-search-apply-button").click();
      await expect(page.getByTestId("bookshelf-toolbar")).toBeVisible();
      await expect(
        page
          .getByTestId("bookshelf-toolbar")
          .getByTestId("bookshelf-cover-status"),
      ).toHaveText("クラウドから表紙を復元中: 0 / 4 冊");
      await page.getByTestId("bookshelf-clear-filter-button").click();
      await page.getByTestId("header-entrance-button").click();
      await enterWingFromEntrance(page, "root-st-norm");

      // 3. SCR-02「う作品」を開き vol-st-c-2 (other ティア) を可視化 → packA 解放後に packB (rep) より先に packC2 が優先 DL されること
      await page.evaluate(() => {
        const scheduler = window.__exLibrisServices?.coverBackupScheduler;
        if (!scheduler) {
          throw new Error("coverBackupScheduler is not available");
        }
        const w = window as unknown as {
          __scn21ViewportByScreen?: Record<string, string[]>;
        };
        w.__scn21ViewportByScreen = {};
        const origSetViewport = scheduler.setViewportVolumeIds.bind(scheduler);
        scheduler.setViewportVolumeIds = (screen, volumeIds) => {
          w.__scn21ViewportByScreen = {
            ...(w.__scn21ViewportByScreen ?? {}),
            [screen]: [...volumeIds],
          };
          origSetViewport(screen, volumeIds);
        };
      });

      const seriesCTile = page
        .getByTestId("shelf-book-tile")
        .filter({ hasText: "う作品" });
      await openDetailFromShelfTile(page, seriesCTile);
      await expect(page).toHaveURL(/\/series\/series-st-c$/);
      await expect(page.getByTestId("series-volume-item")).toHaveCount(2);
      await expect
        .poll(() =>
          page.evaluate(
            () =>
              (
                window as unknown as {
                  __scn21ViewportByScreen?: Record<string, string[]>;
                }
              ).__scn21ViewportByScreen?.["series-detail"] ?? [],
          ),
        )
        .toContain("vol-st-c-2");

      // packA 解放 → 残りパックが可視優先 (packC2 -> packB / packSec) で完了
      await page.evaluate(() => {
        (
          window as unknown as { __scn21ReleaseHeldPack?: () => void }
        ).__scn21ReleaseHeldPack?.();
      });

      await expect
        .poll(
          async () =>
            (await readSyncMetaValue(page, "pendingCoverRestoreJson")) === null,
          { timeout: 15_000 },
        )
        .toBe(true);
      await waitForCoverBackupIdle(page);

      // 動的優先 DL 順の検証: packA (1番目) -> 可視巻 vol-st-c-2 を含む other ティア packC2 が、非可視の rep ティア packB・packSec より先に DL されたこと
      const downloadOrder = await page.evaluate(
        () =>
          (window as unknown as { __scn21PackDownloadOrder?: string[] })
            .__scn21PackDownloadOrder ?? [],
      );
      expect(downloadOrder).toHaveLength(4);
      expect(downloadOrder[0]).toBe(packAFileId);
      expect(downloadOrder[1]).toBe(packC2FileId);
      expect(downloadOrder.indexOf(packC2FileId)).toBeLessThan(
        downloadOrder.indexOf(packBFileId),
      );
      expect(downloadOrder.indexOf(packC2FileId)).toBeLessThan(
        downloadOrder.indexOf(packSecFileId),
      );

      // SCR-02 上で packC2 から復元された第2巻がリアルタイムに blob: 描画されていること (AC-COV-14)
      const vol2Img = page
        .getByTestId("series-volume-item")
        .filter({ hasText: "第2巻" })
        .getByTestId("cover-thumbnail-image");
      await expect(vol2Img).toBeVisible({ timeout: 10_000 });
      await expect(vol2Img).toHaveAttribute("src", /^blob:/);
      expect(
        await vol2Img.evaluate((el) => (el as HTMLImageElement).naturalWidth),
      ).toBeGreaterThan(0);

      // 4. cover-restore 解除後、パック未保存の vol-st-c-1 のみ Drive Range 抽出へフォールバックして全 5 巻 ready 到達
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
        .toBe(5);

      // パックに含まれる 4 巻 (a-1, b-1, c-2, sec-1) は Drive Range リクエスト 0 回、未保存巻 c-1 のみ 206 取得
      const fetchedFileIds = new Set(
        routeController.requests
          .filter((r) => r.status === 206)
          .map((r) => r.fileId),
      );
      expect([...fetchedFileIds]).toEqual(["drive-st-c-1"]);

      // 全 5 巻が ready かつ image/webp、volumes.updatedAt が復元直後のまま非汚染であること (AC-COV-15)
      const finalVolumes = await readInspectableVolumes(page);
      expect(finalVolumes).toHaveLength(5);
      const expectedUpdatedAt: Readonly<Record<string, number>> = {
        "vol-st-a-1": BASE_TIME + 1_001,
        "vol-st-b-1": BASE_TIME + 1_002,
        "vol-st-c-1": BASE_TIME + 1_003,
        "vol-st-c-2": BASE_TIME + 1_004,
        "vol-st-sec-1": BASE_TIME + 1_005,
      };
      for (const vol of finalVolumes) {
        expect(vol.coverStatus).toBe("ready");
        expect(vol.hasCoverBlob).toBe(true);
        expect(vol.coverBlobType).toBe("image/webp");
        expect(vol.coverBlobSize).toBeGreaterThan(0);
        expect(vol.updatedAt).toBe(expectedUpdatedAt[vol.id]);
      }

      // TR-05 で SCR-01 へ戻ると復元済みサムネイルが blob: 描画され、進捗バーは非表示になっていること
      await page.getByTestId("series-detail-back-button").click();
      await expect(page).toHaveURL(/\/$/);
      await expect(page.getByTestId("bookshelf-cover-status")).toHaveCount(0);
      await expect(page.getByTestId("cover-thumbnail-image")).toHaveCount(3);
      for (const img of await page.getByTestId("cover-thumbnail-image").all()) {
        await expect(img).toHaveAttribute("src", /^blob:/);
      }

      expect(externalTracker.urls).toEqual([]);
      expect(pageErrors).toEqual([]);
      expect(consoleErrors).toEqual([]);
    } finally {
      externalTracker.dispose();
    }
  });

  test("(4) 段階復元中の SCR-03 プリエンプション・リロード後 pendingCoverRestoreJson 自動レジューム（既復元パック非再DL）・SCR-04 スキップによる Drive 抽出即時フォールバック", async ({
    context,
    page,
  }) => {
    test.setTimeout(60_000);
    const pageErrors = trackPageErrors(page);
    const consoleErrors = trackConsoleErrors(page);
    const externalTracker = trackUnexpectedExternalRequests(page, {
      allowDriveMediaRoute: true,
    });

    const threePageZip = buildSyntheticThreePageArchive();
    const zipR2 = buildColoredCoverArchive([60, 190, 90, 255]);
    const zipR3 = buildColoredCoverArchive([60, 90, 220, 255]);
    const zipR4 = buildColoredCoverArchive([220, 160, 40, 255]);

    const routeController = await installDriveMediaRangeRoute(
      context,
      new Map<string, Uint8Array>([
        ["drive-res-1", threePageZip],
        ["drive-res-2", zipR2],
        ["drive-res-3", zipR3],
        ["drive-res-4", zipR4],
      ]),
    );

    try {
      await page.goto("/");
      await waitForServicesReady(page);
      await resetTestDatabase(page);

      await page.getByTestId("header-settings-button").click();
      await expect(page).toHaveURL(/\/settings$/);
      await signInOnSettings(page);

      const webp1 = await createRealWebpBytes(page, [220, 40, 40, 255]);
      const webp2 = await createRealWebpBytes(page, [60, 190, 90, 255]);
      const webp3 = await createRealWebpBytes(page, [60, 90, 220, 255]);

      const rootRes = makeRoot("root-res", "レジューム書庫");
      const s1 = makeSeries("series-res-1", "レジューム作品1", {
        lastReadAt: BASE_TIME + 2_000,
      });
      const s2 = makeSeries("series-res-2", "レジューム作品2", {
        lastReadAt: BASE_TIME + 1_000,
      });
      const v1 = makeVolume("vol-res-1", "series-res-1", "root-res", 1, {
        driveFileId: "drive-res-1",
        fileSize: threePageZip.byteLength,
        coverStatus: "ready",
        coverUpdatedAt: BASE_TIME + 100,
      });
      const v2 = makeVolume("vol-res-2", "series-res-2", "root-res", 1, {
        driveFileId: "drive-res-2",
        fileSize: zipR2.byteLength,
        coverStatus: "ready",
        coverUpdatedAt: BASE_TIME + 200,
      });
      const v3 = makeVolume("vol-res-3", "series-res-1", "root-res", 2, {
        driveFileId: "drive-res-3",
        fileSize: zipR3.byteLength,
        coverStatus: "ready",
        coverUpdatedAt: BASE_TIME + 300,
      });
      // v4 はパック未保存巻（スキップ後に v3 と共に Drive 抽出へフォールバック）
      const v4 = makeVolume("vol-res-4", "series-res-2", "root-res", 2, {
        driveFileId: "drive-res-4",
        fileSize: zipR4.byteLength,
        coverStatus: "pending",
        coverUpdatedAt: null,
      });

      // pack1 (rep: v1), pack2 (rep: v2), pack3 (other: v3) を 3 パックに分離アップロード
      await putDbRecords(page, {
        driveSyncRoots: [rootRes],
        series: [s1],
        volumes: [{ record: v1, coverWebpBytes: webp1 }],
      });
      await page.getByTestId("settings-storage-refresh-button").click();
      await page.getByTestId("settings-cover-backup-upload-button").click();
      await expect(
        page.getByTestId("settings-cover-backup-summary"),
      ).toContainText("1 冊 /");
      await waitForCoverBackupIdle(page);
      const pack1FileId = (
        await getStoredCoverFiles(page, { bucket: "b0", type: "cover-pack" })
      )[0]!.metadata.fileId;

      await putDbRecords(page, {
        series: [s2],
        volumes: [{ record: v2, coverWebpBytes: webp2 }],
      });
      await page.getByTestId("settings-cover-backup-upload-button").click();
      await expect(
        page.getByTestId("settings-cover-backup-summary"),
      ).toContainText("2 冊 /");
      await waitForCoverBackupIdle(page);
      const pack2FileId = (
        await getStoredCoverFiles(page, { bucket: "b0", type: "cover-pack" })
      ).find((f) => f.metadata.fileId !== pack1FileId)!.metadata.fileId;

      await putDbRecords(page, {
        volumes: [
          { record: v3, coverWebpBytes: webp3 },
          { record: v4, coverWebpBytes: null },
        ],
      });
      await page.getByTestId("settings-cover-backup-upload-button").click();
      await expect(
        page.getByTestId("settings-cover-backup-summary"),
      ).toContainText("3 冊 /");
      await waitForCoverBackupIdle(page);
      const pack3FileId = (
        await getStoredCoverFiles(page, { bucket: "b0", type: "cover-pack" })
      ).find(
        (f) => f.metadata.type === "cover-pack" && f.metadata.tier === "other",
      )!.metadata.fileId;

      // メタバックアップを作成してローカルを空化
      await page.getByTestId("settings-storage-refresh-button").click();
      await page.getByTestId("settings-backup-run-now-button").click();
      await expect(page.getByTestId("cloud-backup-feedback")).toContainText(
        "手動バックアップを Google Drive に保存しました。",
      );

      await clearBusinessTables(page);
      await page.getByTestId("settings-storage-refresh-button").click();

      await setCoverExtractionAutoRun(page, true);
      await setCoverBackupAutoRun(page, true);
      routeController.clearRequests();

      // pack1 完了後、pack2 の DL をゲート保持するインタセプタを設置
      const installDownloadGate = async (targetHoldFileId: string) => {
        await page.evaluate((holdId) => {
          const client = window.__exLibrisServices?.mockDriveAppDataClient;
          if (!client) {
            throw new Error("mockDriveAppDataClient is not available");
          }
          const w = window as unknown as {
            __scn21DlOrder?: string[];
            __scn21AbortedDlIds?: string[];
            __scn21HoldTarget?: string | null;
            __scn21HoldArrivedCount?: number;
            __scn21ReleaseHold?: () => void;
          };
          w.__scn21DlOrder = [];
          w.__scn21AbortedDlIds = [];
          w.__scn21HoldTarget = holdId;
          w.__scn21HoldArrivedCount = 0;
          const origDownload = client.downloadCoverFile.bind(client);
          client.downloadCoverFile = async (fileId, options, signal) => {
            const isPack = client
              .getStoredCoverFiles({ type: "cover-pack" })
              .some((f) => f.metadata.fileId === fileId);
            if (isPack) {
              w.__scn21DlOrder?.push(fileId);
            }
            if (w.__scn21HoldTarget === fileId) {
              w.__scn21HoldArrivedCount = (w.__scn21HoldArrivedCount ?? 0) + 1;
              await new Promise<void>((resolve, reject) => {
                const onAbort = () => {
                  w.__scn21AbortedDlIds?.push(fileId);
                  reject(new DOMException("Aborted", "AbortError"));
                };
                if (signal?.aborted) {
                  onAbort();
                  return;
                }
                signal?.addEventListener("abort", onAbort, { once: true });
                w.__scn21ReleaseHold = () => {
                  signal?.removeEventListener("abort", onAbort);
                  resolve();
                };
              });
            }
            return await origDownload(fileId, options, signal);
          };
        }, targetHoldFileId);
      };

      await installDownloadGate(pack2FileId);

      // メタ復元確定 → pack1 完了 (v1 ready) → pack2 でゲート待機
      await page.getByTestId("settings-backup-restore-button").click();
      await page.getByTestId("confirm-restore-cloud-backup-button").click();
      await expect(page.getByTestId("cloud-backup-restore-modal")).toHaveCount(
        0,
      );

      await expect
        .poll(() =>
          page.evaluate(
            () =>
              (window as unknown as { __scn21HoldArrivedCount?: number })
                .__scn21HoldArrivedCount ?? 0,
          ),
        )
        .toBe(1);
      expect(
        (await readInspectableVolumes(page)).find((v) => v.id === "vol-res-1")
          ?.coverStatus,
      ).toBe("ready");
      expect(
        await readSyncMetaValue(page, "pendingCoverRestoreJson"),
      ).not.toBeNull();

      // 1. SCR-03 遷移プリエンプション (AC-BK-24, NFR-04): TR-02b でリーダーへ遷移すると pack2 DL が即時 abort & pause("reader")
      await page.getByTestId("settings-back-button").click();
      await expect(page).toHaveURL(/\/$/);
      await enterWingFromEntrance(page, "root-res");
      const tile1 = page
        .getByTestId("shelf-book-tile")
        .filter({ hasText: "レジューム作品1" });
      await quickReadFromShelfTile(page, tile1);
      await expect(page).toHaveURL(/\/read\/volume\/vol-res-1$/);

      await expect
        .poll(() =>
          page.evaluate(() => {
            const snap =
              window.__exLibrisServices?.coverBackupScheduler?.getSnapshot();
            return snap
              ? {
                  phase: snap.phase,
                  pendingRestore: snap.pendingRestore,
                  hasReaderPause: snap.pauseReasons.includes("reader"),
                }
              : null;
          }),
        )
        .toEqual({
          phase: "paused",
          pendingRestore: true,
          hasReaderPause: true,
        });

      await expect
        .poll(() =>
          page.evaluate(
            () =>
              (window as unknown as { __scn21AbortedDlIds?: string[] })
                .__scn21AbortedDlIds ?? [],
          ),
        )
        .toContain(pack2FileId);

      // リーダー描画成功＆閲覧中は他巻の Drive Range 通信ゼロ
      const canvas = page.getByTestId("reader-canvas");
      await expect(canvas).toHaveAttribute("data-webgl-status", "ready", {
        timeout: 15_000,
      });
      expect(
        routeController.requests.filter((r) => r.fileId !== "drive-res-1"),
      ).toEqual([]);

      // TR-08 復帰で resume("reader") が走り、pack2 の DL が自動再開して再度ゲートへ到達すること
      await page.keyboard.press("Escape");
      await expect(page).toHaveURL(/\/$/);
      await expect
        .poll(() =>
          page.evaluate(
            () =>
              (window as unknown as { __scn21HoldArrivedCount?: number })
                .__scn21HoldArrivedCount ?? 0,
          ),
        )
        .toBe(2);

      // 2. リロード後 pendingCoverRestoreJson による自動レジューム検証 (AC-BK-22, AC-COV-13)
      // 実 Google Drive 永続化を模擬するためリロード前にクラウド表紙群を退避し、coverExtractionAutoRun=true のままリロード
      const persistedCloudCovers = await getStoredCoverFiles(page);
      await setCoverBackupAutoRun(page, false);
      await waitForCoverBackupIdle(page);
      routeController.clearRequests();

      await page.reload();
      await waitForServicesReady(page);

      // リロード直後（hydrateAndResume 完了後）に pendingCoverRestoreJson により pendingRestore=true & cover-restore 排他が先行確立され、
      // Drive Range 抽出が 1 件も漏洩せず vol-res-2..4 が pending を維持していること
      expect(
        await readSyncMetaValue(page, "pendingCoverRestoreJson"),
      ).not.toBeNull();
      await expect
        .poll(() =>
          page.evaluate(() => {
            const coverBackup =
              window.__exLibrisServices?.coverBackupScheduler?.getSnapshot();
            const coverExtract =
              window.__exLibrisServices?.coverExtractionScheduler?.getSnapshot();
            return {
              pendingRestore: coverBackup?.pendingRestore ?? false,
              hasCoverRestorePause:
                coverExtract?.pauseReasons.includes("cover-restore") ?? false,
              hasUnauthenticatedPause:
                coverExtract?.pauseReasons.includes("unauthenticated") ?? true,
            };
          }),
        )
        .toEqual({
          pendingRestore: true,
          hasCoverRestorePause: true,
          hasUnauthenticatedPause: false,
        });
      expect(routeController.requests).toEqual([]);
      const volumesAfterReload = await readInspectableVolumes(page);
      expect(
        volumesAfterReload.find((v) => v.id === "vol-res-1")?.coverStatus,
      ).toBe("ready");
      for (const pendingId of ["vol-res-2", "vol-res-3", "vol-res-4"]) {
        const row = volumesAfterReload.find((v) => v.id === pendingId);
        expect(row?.coverStatus).toBe("pending");
        expect(row?.hasCoverBlob).toBe(false);
      }

      // SCR-04 で待機中バナー＆「クラウド復元中」＆スキップボタンが表示されること
      await page.getByTestId("header-settings-button").click();
      await expect(page).toHaveURL(/\/settings$/);
      await expect(
        page.getByTestId("settings-cover-backup-pending-restore-notice"),
      ).toBeVisible();
      await expect(page.getByTestId("settings-cover-status-badge")).toHaveText(
        "クラウド復元中",
      );
      await expect(
        page.getByTestId("settings-cover-backup-cancel-button"),
      ).toHaveText("復元をスキップ");

      // リロード後の新 MockDriveAppDataClient へクラウド表紙を復元し、pack3 をゲート保持した上で自動レジューム発火
      await seedStoredCoverFiles(page, persistedCloudCovers);
      await installDownloadGate(pack3FileId);

      await setCoverBackupAutoRun(page, true);

      // pack2 のみ自動レジューム DL → v2 が ready 化 → pack3 でゲート待機（既復元の pack1 は再 DL しないこと）
      await expect
        .poll(() =>
          page.evaluate(
            () =>
              (window as unknown as { __scn21HoldArrivedCount?: number })
                .__scn21HoldArrivedCount ?? 0,
          ),
        )
        .toBe(1);
      const dlOrderAfterReload = await page.evaluate(
        () =>
          (window as unknown as { __scn21DlOrder?: string[] }).__scn21DlOrder ??
          [],
      );
      expect(dlOrderAfterReload).not.toContain(pack1FileId);
      expect(dlOrderAfterReload).toEqual([pack2FileId, pack3FileId]);
      expect(
        (await readInspectableVolumes(page)).find((v) => v.id === "vol-res-2")
          ?.coverStatus,
      ).toBe("ready");
      expect(routeController.requests).toEqual([]);

      // 3. SCR-04「復元をスキップ」操作で pendingCoverRestoreJson 消去＆即時 Drive 抽出フォールバック (AC-ST-26, AC-BK-21)
      await page.getByTestId("settings-cover-backup-cancel-button").click();
      await expect(page.getByTestId("cover-backup-feedback")).toContainText(
        "クラウド表紙復元をスキップしました",
      );
      expect(
        await readSyncMetaValue(page, "pendingCoverRestoreJson"),
      ).toBeNull();
      await expect
        .poll(() =>
          page.evaluate(
            () =>
              window.__exLibrisServices?.coverExtractionScheduler
                ?.getSnapshot()
                .pauseReasons.includes("cover-restore") ?? true,
          ),
        )
        .toBe(false);

      // 未復元だった v3・v4 のみ Drive Range 抽出へ即時フォールバックして全 4 巻完了すること（パック復元済み v1・v2 は再抽出されない）
      await expect(page.getByTestId("settings-cover-status-badge")).toHaveText(
        "完了",
        { timeout: 15_000 },
      );
      await expect(page.getByTestId("settings-cover-counts")).toContainText(
        "抽出済み 4 / 4 冊",
      );

      const fallbackDriveFileIds = new Set(
        routeController.requests
          .filter((r) => r.status === 206)
          .map((r) => r.fileId),
      );
      expect([...fallbackDriveFileIds].sort()).toEqual([
        "drive-res-3",
        "drive-res-4",
      ]);

      expect(externalTracker.urls).toEqual([]);
      expect(pageErrors).toEqual([]);
      expect(consoleErrors).toEqual([]);
    } finally {
      externalTracker.dispose();
    }
  });

  test("(5) クラウド表紙データ手動削除（CoverBackupDeleteModal：Esc閉鎖・既定ONリセット・削除中優先度1ブロック・メタ＆ローカル表紙保持・自動OFF永続化）＆ StorageCacheClearModal 確定時の clearPendingRestore 整合", async ({
    page,
  }) => {
    test.setTimeout(60_000);
    const pageErrors = trackPageErrors(page);
    const consoleErrors = trackConsoleErrors(page);
    const externalTracker = trackUnexpectedExternalRequests(page);

    try {
      await page.goto("/");
      await waitForServicesReady(page);
      await resetTestDatabase(page);

      await page.getByTestId("header-settings-button").click();
      await expect(page).toHaveURL(/\/settings$/);
      await signInOnSettings(page);

      const webp1 = await createRealWebpBytes(page, [200, 60, 60, 255]);
      const webp2 = await createRealWebpBytes(page, [60, 200, 60, 255]);
      const webpSec = await createRealWebpBytes(page, [140, 60, 220, 255]);

      const rootDel = makeRoot("root-del", "削除検証書庫");
      const rootDelSec = makeRoot("root-del-sec", "秘密削除検証書庫", {
        isSecret: 1,
      });
      const seriesDel = makeSeries("series-del-1", "削除検証作品");
      const seriesDelSec = makeSeries("series-del-sec", "秘密削除検証作品");
      const vol1 = makeVolume("vol-del-1", "series-del-1", "root-del", 1, {
        driveFileId: "drive-del-1",
        coverStatus: "ready",
        coverUpdatedAt: BASE_TIME + 100,
      });
      const vol2 = makeVolume("vol-del-2", "series-del-1", "root-del", 2, {
        driveFileId: "drive-del-2",
        coverStatus: "ready",
        coverUpdatedAt: BASE_TIME + 200,
      });
      const volSec = makeVolume(
        "vol-del-sec-1",
        "series-del-sec",
        "root-del-sec",
        1,
        {
          driveFileId: "drive-del-sec-1",
          coverStatus: "ready",
          coverUpdatedAt: BASE_TIME + 300,
        },
      );

      await putDbRecords(page, {
        driveSyncRoots: [rootDel, rootDelSec],
        series: [seriesDel, seriesDelSec],
        volumes: [
          { record: vol1, coverWebpBytes: webp1 },
          { record: vol2, coverWebpBytes: webp2 },
          { record: volSec, coverWebpBytes: webpSec },
        ],
        zipIndexCache: [
          {
            cacheKey: "gdrive:drive-del-1:md5-vol-del-1",
            pageCount: 1,
            cachedAt: BASE_TIME,
            entries: [
              {
                entryName: "001.png",
                localHeaderOffset: 0,
                compressedSize: 10,
                uncompressedSize: 10,
                compressionMethod: 0,
                crc32: 0,
                flags: 0,
              },
            ],
          },
        ],
      });

      // SCR-01 ↔ SCR-04 往復でルート＆診断を水和
      await page.getByTestId("settings-back-button").click();
      await expect(page).toHaveURL(/\/$/);
      await page.getByTestId("header-settings-button").click();
      await expect(page).toHaveURL(/\/settings$/);

      // メタバックアップ 1 件 ＋ 表紙バックアップ（b0/b1 双方）を作成
      await page.getByTestId("settings-backup-run-now-button").click();
      await expect(page.getByTestId("cloud-backup-feedback")).toContainText(
        "手動バックアップを Google Drive に保存しました。",
      );
      await page.getByTestId("settings-cover-backup-upload-button").click();
      await expect(
        page.getByTestId("settings-cover-backup-summary"),
      ).toContainText("3 冊 /");
      await waitForCoverBackupIdle(page);

      const storedCoversBeforeDelete = await getStoredCoverFiles(page);
      expect(storedCoversBeforeDelete.length).toBe(5); // b0 manifest + rep + other, b1 manifest + rep

      // 通常稼働状態（test-harness 解除）下で削除完了後に OFF バッジへ収束し自動再アップロードされないことも検証
      await setCoverBackupAutoRun(page, true);

      // 1. CoverBackupDeleteModal: Esc（優先度 2）閉鎖 → 再展開でチェックボックス既定 ON リセット → ハードウェア戻る優先度 2 閉鎖
      const openDeleteBtn = page.getByTestId(
        "settings-cover-backup-delete-button",
      );
      const deleteModal = page.getByTestId("cover-backup-delete-modal");
      const disableAutoCheckbox = page.getByTestId(
        "cover-backup-delete-disable-auto-checkbox",
      );

      await openDeleteBtn.click();
      await expect(deleteModal).toBeVisible();
      await expect(page.getByTestId("settings-main-content")).toHaveAttribute(
        "inert",
        "",
      );
      await expect(disableAutoCheckbox).toBeChecked();

      // チェックを外して Esc 閉鎖 → フォーカス復帰 → 再展開で既定 ON へリセットされること
      await disableAutoCheckbox.uncheck();
      await expect(disableAutoCheckbox).not.toBeChecked();
      await page.keyboard.press("Escape");
      await expect(deleteModal).toHaveCount(0);
      await expect(page).toHaveURL(/\/settings$/);
      await expect(openDeleteBtn).toBeFocused();

      await openDeleteBtn.click();
      await expect(deleteModal).toBeVisible();
      await expect(disableAutoCheckbox).toBeChecked();

      // ハードウェア戻る（優先度 2）閉鎖
      await triggerHardwareBack(page);
      await expect(deleteModal).toHaveCount(0);
      await expect(page).toHaveURL(/\/settings$/);
      await expect(openDeleteBtn).toBeFocused();

      // 2. 削除実行中の Priority 1 ブロック検証（戻る無効・Esc/背景/popstate/ハードウェア戻る全抑止）
      await page.evaluate(() => {
        const client = window.__exLibrisServices?.mockDriveAppDataClient;
        if (!client) {
          throw new Error("mockDriveAppDataClient is not available");
        }
        const w = window as unknown as {
          __scn21DeleteArrived?: boolean;
          __scn21ReleaseDelete?: () => void;
        };
        w.__scn21DeleteArrived = false;
        const origDelete = client.deleteCoverFile.bind(client);
        let gatedOnce = false;
        client.deleteCoverFile = async (fileId, signal) => {
          if (!gatedOnce) {
            gatedOnce = true;
            w.__scn21DeleteArrived = true;
            await new Promise<void>((resolve, reject) => {
              const onAbort = () => {
                reject(new DOMException("Aborted", "AbortError"));
              };
              if (signal?.aborted) {
                onAbort();
                return;
              }
              signal?.addEventListener("abort", onAbort, { once: true });
              w.__scn21ReleaseDelete = () => {
                signal?.removeEventListener("abort", onAbort);
                resolve();
              };
            });
          }
          return await origDelete(fileId, signal);
        };
      });

      await openDeleteBtn.click();
      await expect(deleteModal).toBeVisible();
      await page.getByTestId("confirm-delete-cover-backup-button").click();

      await expect
        .poll(() =>
          page.evaluate(
            () =>
              (window as unknown as { __scn21DeleteArrived?: boolean })
                .__scn21DeleteArrived === true,
          ),
        )
        .toBe(true);

      await expect(page.getByTestId("settings-back-button")).toBeDisabled();
      await expect(
        page.getByTestId("confirm-delete-cover-backup-button"),
      ).toBeDisabled();
      await expect(
        page.getByTestId("confirm-delete-cover-backup-button"),
      ).toHaveText("削除中...");
      await expect(
        page.getByTestId("cancel-delete-cover-backup-button"),
      ).toBeDisabled();
      await expect(disableAutoCheckbox).toBeDisabled();
      await expect(
        page.getByTestId("settings-cover-backup-status-badge"),
      ).toHaveText("削除中");

      // Priority 1 ブロック: Esc / 背景タップ / ハードウェア戻る / ブラウザ popstate すべて抑止
      await page.keyboard.press("Escape");
      await page
        .getByTestId("cover-backup-delete-backdrop")
        .click({ force: true });
      await triggerHardwareBack(page);
      await page.goBack();
      await expect(page).toHaveURL(/\/settings$/);
      await expect(deleteModal).toBeVisible();

      // ゲート解放 → 削除完了検証 (AC-BK-23, AC-ST-27)
      await page.evaluate(() => {
        (
          window as unknown as { __scn21ReleaseDelete?: () => void }
        ).__scn21ReleaseDelete?.();
      });
      await expect(deleteModal).toHaveCount(0);
      await expect(page.getByTestId("cover-backup-feedback")).toContainText(
        "クラウド上の表紙データを削除しました（5 ファイル）。",
      );

      // Drive 上の表紙ファイルは全削除・メタバックアップ .json.gz は完全保持・ローカル coverBlob 完全保持
      expect(await getStoredCoverFiles(page)).toEqual([]);
      const remainingMetaBackups = await page.evaluate(
        () =>
          window.__exLibrisServices?.mockDriveAppDataClient?.getStoredEntries()
            .length ?? 0,
      );
      expect(remainingMetaBackups).toBe(1);

      const volumesAfterCloudDelete = await readInspectableVolumes(page);
      expect(volumesAfterCloudDelete).toHaveLength(3);
      for (const vol of volumesAfterCloudDelete) {
        expect(vol.coverStatus).toBe("ready");
        expect(vol.hasCoverBlob).toBe(true);
        expect(vol.coverBlobSize).toBeGreaterThan(0);
      }

      // coverBackupEnabled === false が永続化されリロード後も維持されること
      await expect(
        page.getByTestId("settings-cover-backup-toggle"),
      ).toHaveAttribute("aria-pressed", "false");
      await expect(
        page.getByTestId("settings-cover-backup-status-badge"),
      ).toHaveText("OFF");
      await expect(
        page.getByTestId("settings-cover-backup-summary"),
      ).toContainText("未実行");

      await page.reload();
      await waitForServicesReady(page);
      await expect(
        page.getByTestId("settings-cover-backup-toggle"),
      ).toHaveAttribute("aria-pressed", "false");
      const persistedCoverEnabled = await page.evaluate(async () => {
        const settings =
          await window.__exLibrisServices?.cloudBackupSettingsRepo?.getSettings();
        return settings?.coverBackupEnabled;
      });
      expect(persistedCoverEnabled).toBe(false);

      // 3. 未完了復元待機中の StorageCacheClearModal 実行による clearPendingRestore 整合検証 (AC-BK-25, AC-ST-18)
      // クラウド表紙パックが存在する状態で pendingCoverRestore を設定（test-harness 停止下で待機中）
      await setCoverBackupAutoRun(page, false);
      await seedStoredCoverFiles(page, storedCoversBeforeDelete);
      await page.getByTestId("settings-cover-backup-toggle").click();
      await expect(
        page.getByTestId("settings-cover-backup-toggle"),
      ).toHaveAttribute("aria-pressed", "true");

      await page.evaluate(async () => {
        await window.__exLibrisServices?.coverBackupScheduler?.schedulePostMetaRestore(
          { includeSecretBucket: true },
        );
      });
      expect(
        await readSyncMetaValue(page, "pendingCoverRestoreJson"),
      ).not.toBeNull();
      await expect(
        page.getByTestId("settings-cover-backup-pending-restore-notice"),
      ).toBeVisible();
      const pauseBeforeClear = await page.evaluate(
        () =>
          window.__exLibrisServices?.coverExtractionScheduler?.getSnapshot()
            .pauseReasons ?? [],
      );
      expect(pauseBeforeClear).toContain("cover-restore");

      const callsBeforeCacheClear = await getCoverCallCounts(page);

      // キャッシュクリア確認モーダル確定
      await page.getByTestId("settings-storage-clear-cache-button").click();
      await expect(page.getByTestId("storage-cache-clear-modal")).toBeVisible();
      await page.getByTestId("confirm-clear-storage-cache-button").click();
      await expect(page.getByTestId("storage-cache-clear-modal")).toHaveCount(
        0,
      );
      await expect(
        page.getByTestId("storage-diagnostics-feedback"),
      ).toContainText("キャッシュをクリアしました");

      // pendingCoverRestoreJson 消去・cover-restore ポーズ解除・ローカル表紙クリア・クラウド表紙パック完全保持
      expect(
        await readSyncMetaValue(page, "pendingCoverRestoreJson"),
      ).toBeNull();
      await expect(
        page.getByTestId("settings-cover-backup-pending-restore-notice"),
      ).toHaveCount(0);
      const stateAfterCacheClear = await page.evaluate(() => ({
        pendingRestore:
          window.__exLibrisServices?.coverBackupScheduler?.getSnapshot()
            .pendingRestore ?? true,
        extractPauseReasons:
          window.__exLibrisServices?.coverExtractionScheduler?.getSnapshot()
            .pauseReasons ?? [],
      }));
      expect(stateAfterCacheClear.pendingRestore).toBe(false);
      expect(stateAfterCacheClear.extractPauseReasons).not.toContain(
        "cover-restore",
      );
      expect(stateAfterCacheClear.extractPauseReasons).not.toContain(
        "storage-maintenance",
      );

      for (const vol of await readInspectableVolumes(page)) {
        expect(vol.coverStatus).toBe("pending");
        expect(vol.hasCoverBlob).toBe(false);
      }

      // クラウド表紙パックが一切削除されていないこと
      expect(await getStoredCoverFiles(page)).toHaveLength(
        storedCoversBeforeDelete.length,
      );

      // 自動稼働を再開してもキャッシュクリア直後に自動パック復元が暴発しないこと (AC-BK-25)
      await setCoverBackupAutoRun(page, true);
      await waitForCoverBackupIdle(page);
      await waitForAnimationFrames(page);
      const callsAfterAutoResume = await getCoverCallCounts(page);
      expect(callsAfterAutoResume.deleteCoverFile).toBe(
        callsBeforeCacheClear.deleteCoverFile,
      );
      expect(callsAfterAutoResume.downloadCoverFile).toBe(
        callsBeforeCacheClear.downloadCoverFile,
      );

      // 一方、ユーザーが明示的に「クラウドから表紙を復元」を押せば保持済みクラウドパックから正常復元できること
      await page.getByTestId("settings-cover-backup-restore-button").click();
      await expect
        .poll(
          async () =>
            (await readInspectableVolumes(page)).every(
              (v) => v.coverStatus === "ready" && v.hasCoverBlob,
            ),
          { timeout: 15_000 },
        )
        .toBe(true);
      await waitForCoverBackupIdle(page);

      expect(externalTracker.urls).toEqual([]);
      expect(pageErrors).toEqual([]);
      expect(consoleErrors).toEqual([]);
    } finally {
      externalTracker.dispose();
    }
  });
});
