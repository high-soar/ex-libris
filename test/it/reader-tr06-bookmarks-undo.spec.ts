import {
  expect,
  test,
  type BrowserContext,
  type Locator,
  type Page,
} from "@playwright/test";
import type { MockAppBridge } from "../../src/bridges/app/mockAppBridge";
import { buildSyntheticZip } from "../../src/engine/zip/__fixtures__/zipBuilder";
import type {
  BookmarkRecord,
  DriveSyncRootRecord,
  ReadingProgressRecord,
  SeriesRecord,
  VolumeRecord,
} from "../../src/storage/types";
import {
  buildFramedMixedSpreadAndSplitArchive,
  buildSyntheticSevenPageArchive,
  buildSyntheticThreePageArchive,
  copyDiagnosticsViaSettings,
  createFramedLandscapeSpreadPng,
  createSyntheticPng,
  enterWingFromEntrance,
  openDetailFromShelfTile,
  quickReadFromShelfTile,
  readPngCenterPixel,
  readReadingProgressRecord,
  readSyncMetaValue,
  resetTestDatabase,
  trackPageErrors,
  waitForServicesReady,
} from "./helpers";

interface RecordedDriveMediaRequest {
  readonly fileId: string;
  readonly status: number;
}

interface DriveMediaRouteController {
  readonly requests: RecordedDriveMediaRequest[];
  readonly arrivedFileIds: string[];
  readonly clearRequests: () => void;
  readonly holdFileOnce: (fileId: string) => {
    readonly arrived: Promise<void>;
    readonly release: () => void;
  };
  readonly releaseAllHolds: () => void;
}

interface SeedCatalogPayload {
  readonly roots: readonly DriveSyncRootRecord[];
  readonly series: readonly SeriesRecord[];
  readonly volumes: readonly VolumeRecord[];
  readonly progress?: readonly ReadingProgressRecord[];
  readonly bookmarks?: readonly BookmarkRecord[];
}

interface ParsedDefaultSettingsBundleV3 {
  readonly version: number;
  readonly readingDirection: string;
  readonly spreadMode: string;
  readonly splitSpreadPages: boolean;
  readonly autoCrop: boolean;
  readonly shader: {
    readonly sharpness: number;
    readonly whitePoint: number;
    readonly blackPoint: number;
    readonly gamma: number;
  };
  readonly input: {
    readonly tapPreset: string;
    readonly customTapGrid: readonly string[];
    readonly volumeKeyPagingMode: string;
  };
}

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Authorization, Range",
  "Access-Control-Expose-Headers":
    "Content-Range, Content-Length, Accept-Ranges",
};

function trackConsoleErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") {
      errors.push(msg.text());
    }
  });
  return errors;
}

function trackUnexpectedExternalRequests(page: Page): {
  readonly urls: string[];
  readonly dispose: () => void;
} {
  const urls: string[] = [];
  const onRequest = (request: { url: () => string }) => {
    const url = request.url();
    if (
      !url.startsWith("http://127.0.0.1") &&
      !url.startsWith("http://localhost") &&
      !url.startsWith("https://www.googleapis.com/drive/v3/files/") &&
      !url.startsWith("blob:") &&
      !url.startsWith("data:")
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
  const arrivedFileIds: string[] = [];
  const activeReleases = new Set<() => void>();
  const holdOnceByFileId = new Map<
    string,
    {
      resolveArrived: () => void;
      gatePromise: Promise<void>;
      release: () => void;
    }
  >();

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
      arrivedFileIds.push(fileId);

      const pendingHold = holdOnceByFileId.get(fileId);
      if (pendingHold) {
        holdOnceByFileId.delete(fileId);
        pendingHold.resolveArrived();
        await pendingHold.gatePromise;
      }

      const archive = archivesByFileId.get(fileId);
      if (!archive) {
        requests.push({ fileId, status: 404 });
        await route
          .fulfill({
            status: 404,
            headers: CORS_HEADERS,
            body: "Not Found",
          })
          .catch(() => {});
        return;
      }

      const headers = await request.allHeaders();
      const parsedRange = parseRangeHeader(
        headers["range"] ?? null,
        archive.byteLength,
      );
      if (!parsedRange) {
        requests.push({ fileId, status: 416 });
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
      requests.push({ fileId, status: 206 });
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
    arrivedFileIds,
    clearRequests: () => {
      requests.length = 0;
      arrivedFileIds.length = 0;
    },
    holdFileOnce: (fileId: string) => {
      let resolveArrived!: () => void;
      const arrived = new Promise<void>((resolve) => {
        resolveArrived = resolve;
      });
      let releaseGate!: () => void;
      const gatePromise = new Promise<void>((resolve) => {
        releaseGate = resolve;
      });
      const release = () => {
        holdOnceByFileId.delete(fileId);
        activeReleases.delete(release);
        releaseGate();
      };
      activeReleases.add(release);
      holdOnceByFileId.set(fileId, { resolveArrived, gatePromise, release });
      return { arrived, release };
    },
    releaseAllHolds: () => {
      for (const release of [...activeReleases]) {
        release();
      }
      holdOnceByFileId.clear();
    },
  };
}

function buildSolidColorArchive(
  pageColors: readonly (readonly [number, number, number, number])[],
  options?: {
    readonly width?: number;
    readonly height?: number;
    readonly trailingLandscape?: {
      readonly leftRgba: readonly [number, number, number, number];
      readonly rightRgba: readonly [number, number, number, number];
    };
  },
): Uint8Array {
  const width = options?.width ?? 200;
  const height = options?.height ?? 250;
  const entries = pageColors.map((rgba, index) => ({
    name: `${String(index + 1).padStart(3, "0")}.png`,
    data: createSyntheticPng(rgba, width, height),
    compressionMethod: 0 as const,
  }));
  if (options?.trailingLandscape !== undefined) {
    entries.push({
      name: `${String(pageColors.length + 1).padStart(3, "0")}.png`,
      data: createFramedLandscapeSpreadPng({
        leftBodyRgba: options.trailingLandscape.leftRgba,
        rightBodyRgba: options.trailingLandscape.rightRgba,
      }),
      compressionMethod: 0 as const,
    });
  }
  return buildSyntheticZip({ entries });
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

function makeProgress(
  volumeId: string,
  readStatus: ReadingProgressRecord["readStatus"],
  overrides: Partial<ReadingProgressRecord> = {},
): ReadingProgressRecord {
  const now = 1_760_000_000_000;
  return {
    targetKey: `vol:${volumeId}`,
    volumeId,
    currentPageIndex: 0,
    totalPageCount: 5,
    readStatus,
    spreadPageOffset: 0,
    lastReadAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function makeBookmark(
  id: string,
  volumeId: string,
  pageIndex: number,
  note: string,
  overrides: Partial<BookmarkRecord> = {},
): BookmarkRecord {
  const now = 1_760_000_000_000;
  return {
    id,
    volumeId,
    pageIndex,
    note,
    createdAt: now,
    updatedAt: now,
    deletedAt: null,
    ...overrides,
  };
}

async function seedIndexedDbCatalog(
  page: Page,
  payload: SeedCatalogPayload,
): Promise<void> {
  await page.evaluate(async (seed) => {
    await new Promise<void>((resolve, reject) => {
      const request = indexedDB.open("ExLibrisDB");
      request.onerror = () =>
        reject(request.error ?? new Error("Failed to open ExLibrisDB"));
      request.onsuccess = () => {
        const database = request.result;
        const tx = database.transaction(
          [
            "driveSyncRoots",
            "series",
            "volumes",
            "readingProgress",
            "bookmarks",
          ],
          "readwrite",
        );
        const rootsStore = tx.objectStore("driveSyncRoots");
        const seriesStore = tx.objectStore("series");
        const volumesStore = tx.objectStore("volumes");
        const progressStore = tx.objectStore("readingProgress");
        const bookmarksStore = tx.objectStore("bookmarks");

        for (const root of seed.roots) {
          rootsStore.put(root);
        }
        for (const s of seed.series) {
          seriesStore.put(s);
        }
        for (const v of seed.volumes) {
          volumesStore.put(v);
        }
        for (const p of seed.progress ?? []) {
          progressStore.put(p);
        }
        for (const b of seed.bookmarks ?? []) {
          bookmarksStore.put(b);
        }

        tx.oncomplete = () => {
          database.close();
          resolve();
        };
        tx.onerror = () => {
          database.close();
          reject(tx.error ?? new Error("Failed to seed ExLibrisDB"));
        };
      };
    });
  }, payload);
}

async function readAllBookmarksFromIdb(
  page: Page,
): Promise<readonly BookmarkRecord[]> {
  return page.evaluate(async () => {
    return await new Promise<BookmarkRecord[]>((resolve, reject) => {
      const request = indexedDB.open("ExLibrisDB");
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const idb = request.result;
        const tx = idb.transaction("bookmarks", "readonly");
        const req = tx.objectStore("bookmarks").getAll();
        req.onerror = () => {
          idb.close();
          reject(req.error);
        };
        req.onsuccess = () => {
          idb.close();
          resolve(req.result as BookmarkRecord[]);
        };
      };
    });
  });
}

async function readSeriesFromIdb(
  page: Page,
  seriesId: string,
): Promise<SeriesRecord | null> {
  return page.evaluate(async (id) => {
    const series = await window.__exLibrisServices?.seriesRepo?.getById(id);
    return series ?? null;
  }, seriesId);
}

async function readVolumeFromIdb(
  page: Page,
  volumeId: string,
): Promise<VolumeRecord | null> {
  return page.evaluate(async (id) => {
    const vol = await window.__exLibrisServices?.volumesRepo?.getById(id);
    return vol ?? null;
  }, volumeId);
}

async function readDefaultSettingsV3(
  page: Page,
): Promise<ParsedDefaultSettingsBundleV3> {
  const raw = await readSyncMetaValue(page, "defaultReaderSettingsJson");
  expect(raw).not.toBeNull();
  return JSON.parse(raw!) as ParsedDefaultSettingsBundleV3;
}

async function signInMockGoogle(page: Page): Promise<void> {
  await page.getByTestId("header-settings-button").click();
  await expect(page).toHaveURL(/\/settings$/);
  await page.getByTestId("google-signin-button").click();
  await expect(page.getByTestId("google-auth-status-badge")).toHaveText(
    "連携済み",
  );
  await page.getByTestId("settings-back-button").click();
  await expect(page).toHaveURL(/\/$/);
}

async function openLocalArchive(
  page: Page,
  archiveBytes: Uint8Array,
  fileName: string,
): Promise<Locator> {
  await expect(page.getByTestId("local-zip-file-input")).toBeAttached();
  await page.getByTestId("local-zip-file-input").setInputFiles({
    name: fileName,
    mimeType: "application/x-cbz",
    buffer: Buffer.from(archiveBytes),
  });
  await expect(page).toHaveURL(/\/read\/local$/);
  const canvas = page.getByTestId("reader-canvas");
  await expect(canvas).toBeVisible();
  await expect(canvas).toHaveAttribute("data-webgl-status", "ready");
  await expect(canvas).toHaveAttribute("data-rendered-page", /^\d+$/);
  await expect(page.getByTestId("reader-loading")).toHaveCount(0);
  return canvas;
}

async function getSurfaceBox(page: Page): Promise<{
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}> {
  const box = await page
    .getByTestId("reader-interaction-surface")
    .boundingBox();
  expect(box).not.toBeNull();
  return box!;
}

async function tapSurfaceRatio(
  page: Page,
  xRatio: number,
  yRatio: number,
): Promise<number> {
  const box = await getSurfaceBox(page);
  await page.mouse.click(
    box.x + box.width * xRatio,
    box.y + box.height * yRatio,
  );
  return page.evaluate(() => performance.now());
}

async function ensureHudOpen(page: Page): Promise<void> {
  const hudTop = page.getByTestId("reader-hud-top");
  if ((await hudTop.count()) === 0 || !(await hudTop.isVisible())) {
    await tapSurfaceRatio(page, 0.5, 0.5);
    await expect(hudTop).toBeVisible();
  }
}

async function ensureHudClosed(page: Page): Promise<void> {
  const hudTop = page.getByTestId("reader-hud-top");
  if ((await hudTop.count()) > 0 && (await hudTop.isVisible())) {
    await tapSurfaceRatio(page, 0.5, 0.5);
    await expect(hudTop).toHaveCount(0);
  }
}

async function waitAtLeastFrom(
  page: Page,
  startPerfMs: number,
  delayMs: number,
): Promise<void> {
  await expect
    .poll(async () => page.evaluate(() => performance.now()), {
      timeout: Math.max(2_000, delayMs + 1_500),
      intervals: [30, 30, 40, 60],
    })
    .toBeGreaterThanOrEqual(startPerfMs + delayMs);
}

async function doubleTapCenterZoom2x(
  page: Page,
  canvas: Locator,
): Promise<void> {
  await expect(canvas).toHaveAttribute("data-zoom", "1.00");
  const box = await getSurfaceBox(page);
  const tapX = box.x + box.width * 0.5;
  const tapY = box.y + box.height * 0.5;

  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      }),
  );

  await page.evaluate(
    async ({ x, y }) => {
      const surface = document.querySelector(
        '[data-testid="reader-interaction-surface"]',
      );
      if (!surface) {
        throw new Error("reader-interaction-surface not found");
      }
      const dispatchPointer = (
        eventType: "pointerdown" | "pointerup",
      ): void => {
        surface.dispatchEvent(
          new PointerEvent(eventType, {
            bubbles: true,
            cancelable: true,
            pointerId: 1,
            pointerType: "touch",
            isPrimary: true,
            clientX: x,
            clientY: y,
          }),
        );
      };
      dispatchPointer("pointerdown");
      dispatchPointer("pointerup");
      await new Promise<void>((resolve) => {
        window.setTimeout(resolve, 20);
      });
      dispatchPointer("pointerdown");
      dispatchPointer("pointerup");
    },
    { x: tapX, y: tapY },
  );

  await expect(canvas).toHaveAttribute("data-zoom", "2.00");
  await expect(page.getByTestId("reader-zoom-reset-pill")).toBeVisible();
}

async function triggerHardwareBackButton(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const bridge = window.__exLibrisServices?.appBridge as
      MockAppBridge | undefined;
    if (!bridge || typeof bridge.triggerBackButton !== "function") {
      throw new Error("MockAppBridge.triggerBackButton is not available");
    }
    await bridge.triggerBackButton(false);
  });
}

async function isVolumeKeyCaptureEnabled(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    const bridge = window.__exLibrisServices?.mockVolumeKeyBridge;
    if (!bridge) {
      throw new Error("mockVolumeKeyBridge is not available");
    }
    return bridge.isCaptureEnabled();
  });
}

async function emitMockVolumeKey(
  page: Page,
  direction: "up" | "down",
): Promise<boolean> {
  return page.evaluate((dir) => {
    const bridge = window.__exLibrisServices?.mockVolumeKeyBridge;
    if (!bridge) {
      throw new Error("mockVolumeKeyBridge is not available");
    }
    return bridge.emitVolumeKey(dir);
  }, direction);
}

async function longPressBrandTrigger(
  page: Page,
  expectedVisible: boolean,
): Promise<void> {
  const trigger = page.getByTestId("header-brand-trigger");
  await expect(trigger).toBeVisible();
  const box = await trigger.boundingBox();
  if (!box) {
    throw new Error("header-brand-trigger boundingBox is not available");
  }
  const cx = box.x + box.width / 2;
  const cy = box.y + box.height / 2;
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  try {
    if (expectedVisible) {
      await expect(page.getByTestId("secret-mode-banner")).toBeVisible();
    } else {
      await expect(page.getByTestId("secret-mode-banner")).toHaveCount(0);
    }
  } finally {
    await page.mouse.up();
  }
}

async function dispatchVisibilityHidden(page: Page): Promise<void> {
  await page.evaluate(() => {
    const hadOwnDescriptor = Object.prototype.hasOwnProperty.call(
      document,
      "visibilityState",
    );
    const prevDescriptor = Object.getOwnPropertyDescriptor(
      document,
      "visibilityState",
    );
    try {
      Object.defineProperty(document, "visibilityState", {
        configurable: true,
        get: () => "hidden",
      });
      document.dispatchEvent(new Event("visibilitychange"));
    } finally {
      if (hadOwnDescriptor && prevDescriptor) {
        Object.defineProperty(document, "visibilityState", prevDescriptor);
      } else {
        delete (document as unknown as { visibilityState?: unknown })
          .visibilityState;
      }
    }
  });
}

async function emitAppBridgeBackground(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const bridge = window.__exLibrisServices?.appBridge as
      MockAppBridge | undefined;
    if (!bridge || typeof bridge.emitAppStateChange !== "function") {
      throw new Error("MockAppBridge.emitAppStateChange is not available");
    }
    await bridge.emitAppStateChange(false);
  });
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

async function dragSeekbarToValue(
  page: Page,
  targetIndex: number,
  maxIndex: number,
  direction: "rtl" | "ltr",
): Promise<void> {
  const seekbar = page.getByTestId("reader-seekbar");
  const barBox = await seekbar.boundingBox();
  expect(barBox).not.toBeNull();
  const rect = barBox!;
  const centerY = rect.y + rect.height / 2;
  const currentVal = Number(await seekbar.inputValue());
  const startRatio =
    direction === "rtl" ? 1 - currentVal / maxIndex : currentVal / maxIndex;
  const startX = Math.min(
    rect.x + rect.width - 4,
    Math.max(rect.x + 4, rect.x + rect.width * startRatio),
  );
  await page.mouse.move(startX, centerY);
  await page.mouse.down();

  const targetRatio =
    direction === "rtl" ? 1 - targetIndex / maxIndex : targetIndex / maxIndex;
  let currentX = Math.min(
    rect.x + rect.width - 4,
    Math.max(rect.x + 4, rect.x + rect.width * targetRatio),
  );
  await page.mouse.move(currentX, centerY, { steps: 6 });

  for (let step = 0; step < 40; step += 1) {
    const val = Number(await seekbar.inputValue());
    if (val === targetIndex) {
      break;
    }
    const moveSign =
      direction === "rtl"
        ? val < targetIndex
          ? -1
          : 1
        : val < targetIndex
          ? 1
          : -1;
    currentX = Math.min(
      rect.x + rect.width - 2,
      Math.max(rect.x + 2, currentX + moveSign * 6),
    );
    await page.mouse.move(currentX, centerY, { steps: 2 });
  }
  expect(Number(await seekbar.inputValue())).toBe(targetIndex);
  await page.mouse.up();
}

async function installSlideOffsetObserver(page: Page): Promise<void> {
  await page.evaluate(() => {
    const win = window as unknown as {
      __scn17SlideHistory?: number[];
      __scn17SlideObserver?: MutationObserver;
    };
    win.__scn17SlideObserver?.disconnect();
    const history: number[] = [];
    win.__scn17SlideHistory = history;
    const canvas = document.querySelector<HTMLElement>(
      '[data-testid="reader-canvas"]',
    );
    if (!canvas) {
      throw new Error("reader-canvas not found");
    }
    const observer = new MutationObserver(() => {
      const raw = canvas.getAttribute("data-slide-offset-px");
      if (raw !== null) {
        history.push(Number(raw));
      }
    });
    observer.observe(canvas, {
      attributes: true,
      attributeFilter: ["data-slide-offset-px"],
    });
    win.__scn17SlideObserver = observer;
  });
}

async function resetSlideOffsetHistory(page: Page): Promise<void> {
  await page.evaluate(() => {
    const win = window as unknown as { __scn17SlideHistory?: number[] };
    if (win.__scn17SlideHistory) {
      win.__scn17SlideHistory.length = 0;
    }
  });
}

async function readSlideOffsetHistory(page: Page): Promise<readonly number[]> {
  return page.evaluate(() => {
    const win = window as unknown as { __scn17SlideHistory?: number[] };
    return [...(win.__scn17SlideHistory ?? [])];
  });
}

test.describe("SCN-17: 次巻・前巻遷移(TR-06)・一言メモ付きしおり(L0隔離)・Undo Jump結合検証", () => {
  test("SCN-17 ①: SCR-04 3×3巻移動設定永続化・ReaderShaderSheet整合・/read/local無操作保護・TR-06全導線(自動バー/HUD/カスタムタップ)・TR-07/TR-08帰還を検証 (AC-RD-32, AC-ST-16)", async ({
    context,
    page,
  }) => {
    test.setTimeout(90_000);
    const pageErrors = trackPageErrors(page);
    const consoleErrors = trackConsoleErrors(page);
    const externalTracker = trackUnexpectedExternalRequests(page);

    const vol1Archive = buildSolidColorArchive([
      [255, 0, 0, 255], // 0: 赤
      [0, 255, 0, 255], // 1: 緑
      [0, 0, 255, 255], // 2: 青
      [255, 255, 0, 255], // 3: 黄
      [0, 255, 255, 255], // 4: シアン
    ]);
    const vol2Archive = buildSolidColorArchive(
      [
        [255, 0, 255, 255], // 0: マゼンタ
        [255, 140, 0, 255], // 1: オレンジ
        [120, 40, 240, 255], // 2: パープル
      ],
      {
        trailingLandscape: {
          leftRgba: [40, 190, 210, 255],
          rightRgba: [230, 140, 30, 255],
        }, // 3: 見開き横長最終頁
      },
    );
    const vol3Archive = buildSolidColorArchive([
      [245, 245, 245, 255], // 0: 白
      [60, 160, 240, 255], // 1: スカイ
      [180, 220, 60, 255], // 2: ライム
    ]);

    await installDriveMediaRangeRoute(
      context,
      new Map([
        ["drive-v-tr06-1", vol1Archive],
        ["drive-v-tr06-2", vol2Archive],
        ["drive-v-tr06-3", vol3Archive],
      ]),
    );

    try {
      await page.setViewportSize({ width: 375, height: 667 });
      await page.goto("/");
      await waitForServicesReady(page);
      await resetTestDatabase(page);

      // 1. SCR-04 で Google サインイン ＋ 3×3 タップ設定に next-volume / prev-volume を保存＆リロード永続化
      await page.getByTestId("header-settings-button").click();
      await expect(page).toHaveURL(/\/settings$/);
      await page.getByTestId("google-signin-button").click();
      await expect(page.getByTestId("google-auth-status-badge")).toHaveText(
        "連携済み",
      );

      // セル0 (0.15, 0.15): next -> prev -> toggle-hud -> toggle-temp-spread -> next-volume (4回)
      for (let i = 0; i < 4; i += 1) {
        await page.getByTestId("tap-zone-cell-0").click();
      }
      await expect(page.getByTestId("tap-zone-cell-0")).toHaveAttribute(
        "data-cell-action",
        "next-volume",
      );
      await expect(page.getByTestId("tap-zone-cell-0")).toContainText("次の巻");

      // セル2 (0.85, 0.15): prev -> toggle-hud -> toggle-temp-spread -> next-volume -> prev-volume (4回)
      for (let i = 0; i < 4; i += 1) {
        await page.getByTestId("tap-zone-cell-2").click();
      }
      await expect(page.getByTestId("tap-zone-cell-2")).toHaveAttribute(
        "data-cell-action",
        "prev-volume",
      );
      await expect(page.getByTestId("tap-zone-cell-2")).toContainText("前の巻");

      await page.getByTestId("settings-reader-save-button").click();
      await expect(page.getByTestId("reader-settings-feedback")).toContainText(
        "リーダー既定設定を保存しました。",
      );

      const savedV3 = await readDefaultSettingsV3(page);
      expect(savedV3.version).toBe(3);
      expect(savedV3.input.tapPreset).toBe("custom");
      expect(savedV3.input.customTapGrid[0]).toBe("next-volume");
      expect(savedV3.input.customTapGrid[2]).toBe("prev-volume");

      await page.reload();
      await waitForServicesReady(page);
      await expect(
        page.getByTestId("settings-reader-tap-preset-custom"),
      ).toHaveAttribute("aria-pressed", "true");
      await expect(page.getByTestId("tap-zone-cell-0")).toHaveAttribute(
        "data-cell-action",
        "next-volume",
      );
      await expect(page.getByTestId("tap-zone-cell-2")).toHaveAttribute(
        "data-cell-action",
        "prev-volume",
      );

      // Drive 複数巻 + ゴミ箱巻 + 秘匿巻シード
      const baseTime = 1_760_000_000_000;
      await seedIndexedDbCatalog(page, {
        roots: [
          makeRoot("root-tr06", "ContinuousWing", {
            displayName: "連続閲覧館",
            isSecret: 0,
            addedAt: baseTime + 1_000,
          }),
          makeRoot("root-tr06-secret", "HiddenWing", {
            displayName: "隔離館",
            isSecret: 1,
            addedAt: baseTime + 2_000,
          }),
        ],
        series: [makeSeries("s-tr06", "連続読書シリーズ")],
        volumes: [
          makeVolume("v-tr06-1", "s-tr06", "root-tr06", 1, {
            driveFileId: "drive-v-tr06-1",
            fileSize: vol1Archive.byteLength,
          }),
          makeVolume("v-tr06-2", "s-tr06", "root-tr06", 2, {
            driveFileId: "drive-v-tr06-2",
            fileSize: vol2Archive.byteLength,
          }),
          makeVolume("v-tr06-3", "s-tr06", "root-tr06", 3, {
            driveFileId: "drive-v-tr06-3",
            fileSize: vol3Archive.byteLength,
          }),
          makeVolume("v-tr06-4-trashed", "s-tr06", "root-tr06", 4, {
            isTrashed: 1,
          }),
          makeVolume("v-tr06-5-secret", "s-tr06", "root-tr06-secret", 5),
        ],
        // Vol2 は既読 (completed) 状態で開始し、TR-06 next で P.1 に着地することを検証
        progress: [
          makeProgress("v-tr06-2", "completed", {
            currentPageIndex: 3,
            totalPageCount: 4,
            lastReadAt: baseTime + 500,
          }),
        ],
      });

      await page.getByTestId("settings-back-button").click();
      await expect(page).toHaveURL(/\/$/);
      await page.reload();
      await waitForServicesReady(page);

      // 2. /read/local での非表示・無操作安全保護 ＆ ReaderShaderSheet 操作ブロック整合
      const localCanvas = await openLocalArchive(
        page,
        buildSyntheticThreePageArchive(),
        "scn17-local-safe.cbz",
      );
      await ensureHudOpen(page);
      await expect(page.getByTestId("reader-bookmark-button")).toHaveCount(0);
      await expect(page.getByTestId("reader-hud-volume-row")).toHaveCount(0);

      // ReaderShaderSheet の操作ブロックで customTapGrid (next-volume / prev-volume) が整合していること
      await page.getByTestId("reader-shader-button").click();
      await expect(page.getByTestId("reader-shader-sheet")).toBeVisible();
      const sheetDiagram = page
        .getByTestId("reader-sheet-input-settings-section")
        .getByTestId("reader-tap-zone-diagram");
      await expect(sheetDiagram).toHaveAttribute("data-tap-preset", "custom");
      await expect(sheetDiagram.getByTestId("tap-zone-cell-0")).toHaveAttribute(
        "data-cell-action",
        "next-volume",
      );
      await expect(sheetDiagram.getByTestId("tap-zone-cell-2")).toHaveAttribute(
        "data-cell-action",
        "prev-volume",
      );
      await page.getByTestId("shader-sheet-close-button").click();
      await expect(page.getByTestId("reader-shader-sheet")).toHaveCount(0);

      // ローカル最終頁到達時も ReaderNextVolumeBar は非表示であり、next-volume / prev-volume タップが安全に無操作であること
      await page.keyboard.press("ArrowLeft");
      await page.keyboard.press("ArrowLeft");
      await expect(localCanvas).toHaveAttribute("data-rendered-page", "2");
      await expect(page.getByTestId("reader-next-volume-bar")).toHaveCount(0);

      const localNextTapMs = await tapSurfaceRatio(page, 0.15, 0.15);
      await waitAtLeastFrom(page, localNextTapMs, 420);
      await expect(page).toHaveURL(/\/read\/local$/);
      await expect(localCanvas).toHaveAttribute("data-rendered-page", "2");
      await expect(page.getByTestId("reader-hud-top")).toHaveCount(0);

      const localPrevTapMs = await tapSurfaceRatio(page, 0.85, 0.15);
      await waitAtLeastFrom(page, localPrevTapMs, 420);
      await expect(page).toHaveURL(/\/read\/local$/);
      await expect(localCanvas).toHaveAttribute("data-rendered-page", "2");
      await expect(page.getByTestId("reader-hud-top")).toHaveCount(0);

      await page.keyboard.press("Escape");
      await expect(page).toHaveURL(/\/$/);

      // 3. SCR-01 -> SCR-02 (TR-01) -> Vol1 起動 (TR-04)
      await enterWingFromEntrance(page, "root-tr06");
      await openDetailFromShelfTile(
        page,
        page.locator(
          '[data-testid="shelf-book-tile"][data-series-id="s-tr06"]',
        ),
      );
      await expect(page).toHaveURL(/\/series\/s-tr06$/);

      await page
        .locator(
          '[data-testid="series-volume-item"][data-volume-id="v-tr06-1"]',
        )
        .getByTestId("open-volume-reader-button")
        .click();
      await expect(page).toHaveURL(/\/read\/volume\/v-tr06-1$/);

      const canvas = page.getByTestId("reader-canvas");
      await expect(canvas).toHaveAttribute("data-webgl-status", "ready");
      await expect(canvas).toHaveAttribute("data-rendered-page", "0");
      await expect(page.getByTestId("reader-loading")).toHaveCount(0);
      const vol1P1Pixel = readPngCenterPixel(await canvas.screenshot());
      expect(vol1P1Pixel.r).toBeGreaterThan(200);
      expect(vol1P1Pixel.g).toBeLessThan(30);
      expect(vol1P1Pixel.b).toBeLessThan(30);

      // 4. ① 最終頁到達時 ReaderNextVolumeBar 自動出現 -> × 却下 -> 離脱リセット -> 再到達再出現 -> CTA 遷移
      // まず P.1 -> P.5 へシークバーで飛び undoJumpTarget を設定した状態で TR-06 クリアも同時に証明
      await ensureHudOpen(page);
      await expect(
        page.getByTestId("reader-hud-prev-volume-button"),
      ).toBeDisabled();
      await expect(
        page.getByTestId("reader-hud-prev-volume-button"),
      ).toHaveText("前の巻なし →");
      await expect(
        page.getByTestId("reader-hud-next-volume-button"),
      ).toBeEnabled();
      await expect(
        page.getByTestId("reader-hud-next-volume-button"),
      ).toHaveText("← 次の巻 (第2巻)");

      await dragSeekbarToValue(page, 4, 4, "rtl");
      await expect(canvas).toHaveAttribute("data-rendered-page", "4");
      await expect(page.getByTestId("reader-undo-jump-button")).toHaveText(
        "↩ P.1 へ戻る",
      );
      await ensureHudClosed(page);

      const nextBar = page.getByTestId("reader-next-volume-bar");
      await expect(nextBar).toBeVisible();
      await expect(page.getByTestId("reader-next-volume-cta")).toHaveText(
        "次の巻へ：第2巻",
      );

      // × で一時非表示
      await page.getByTestId("reader-next-volume-dismiss").click();
      await expect(nextBar).toHaveCount(0);

      // 最終ページを離脱 (rtl で ArrowRight = prev -> P.4) → 再到達 (ArrowLeft = next -> P.5) で再出現
      await page.keyboard.press("ArrowRight");
      await expect(canvas).toHaveAttribute("data-rendered-page", "3");
      await expect(nextBar).toHaveCount(0);

      await page.keyboard.press("ArrowLeft");
      await expect(canvas).toHaveAttribute("data-rendered-page", "4");
      await expect(nextBar).toBeVisible();

      // CTA クリックで Vol1 -> Vol2 遷移
      await page.getByTestId("reader-next-volume-cta").click();
      await expect(page).toHaveURL(/\/read\/volume\/v-tr06-2$/);
      await expect(canvas).toHaveAttribute("data-webgl-status", "ready");
      await expect(canvas).toHaveAttribute("data-rendered-page", "0");
      await expect(page.getByTestId("reader-loading")).toHaveCount(0);

      // Vol1 が completed & series.lastReadAt 保存、Vol2 (completed 既読) が P.1 着地、新巻描画、undoJumpTarget クリア
      await expect
        .poll(async () => readReadingProgressRecord(page, "vol:v-tr06-1"))
        .toMatchObject({
          targetKey: "vol:v-tr06-1",
          currentPageIndex: 4,
          readStatus: "completed",
        });
      await expect
        .poll(async () => (await readSeriesFromIdb(page, "s-tr06"))?.lastReadAt)
        .not.toBeNull();

      const vol2P1Pixel = readPngCenterPixel(await canvas.screenshot());
      expect(vol2P1Pixel.r).toBeGreaterThan(200);
      expect(vol2P1Pixel.g).toBeLessThan(30);
      expect(vol2P1Pixel.b).toBeGreaterThan(200);

      // 5. ② HUD reader-hud-volume-row（rtl/ltr 左右配置反転含む）と Vol2 半裁最終頁での ReaderNextVolumeBar
      await ensureHudOpen(page);
      await expect(page.getByTestId("reader-hud-undo-jump-row")).toHaveCount(0);
      const nextBtnRtlBox = await page
        .getByTestId("reader-hud-next-volume-button")
        .boundingBox();
      const prevBtnRtlBox = await page
        .getByTestId("reader-hud-prev-volume-button")
        .boundingBox();
      expect(nextBtnRtlBox).not.toBeNull();
      expect(prevBtnRtlBox).not.toBeNull();
      expect(nextBtnRtlBox!.x).toBeLessThan(prevBtnRtlBox!.x);
      await expect(
        page.getByTestId("reader-hud-next-volume-button"),
      ).toHaveText("← 次の巻 (第3巻)");
      await expect(
        page.getByTestId("reader-hud-prev-volume-button"),
      ).toHaveText("前の巻 (第1巻) →");

      // LTR 反転
      await page.getByTestId("reader-direction-button").click();
      await expect(page.getByTestId("reader-direction-button")).toHaveAttribute(
        "data-reading-direction",
        "ltr",
      );
      const nextBtnLtrBox = await page
        .getByTestId("reader-hud-next-volume-button")
        .boundingBox();
      const prevBtnLtrBox = await page
        .getByTestId("reader-hud-prev-volume-button")
        .boundingBox();
      expect(prevBtnLtrBox!.x).toBeLessThan(nextBtnLtrBox!.x);
      await expect(
        page.getByTestId("reader-hud-prev-volume-button"),
      ).toHaveText("← 前の巻 (第1巻)");
      await expect(
        page.getByTestId("reader-hud-next-volume-button"),
      ).toHaveText("次の巻 (第3巻) →");

      // HUD「前の巻」で Vol2 -> Vol1 へ戻り、Vol1 の保存進捗 (P.5) が復元されること
      await page.getByTestId("reader-hud-prev-volume-button").click();
      await expect(page).toHaveURL(/\/read\/volume\/v-tr06-1$/);
      await expect(canvas).toHaveAttribute("data-rendered-page", "4");
      await expect(page.getByTestId("reader-loading")).toHaveCount(0);

      // 6. ③ 3×3 カスタムタップ領域 (zoom > 1.0 で抑止 / zoom === 1.0 で TR-06) ＆ 半裁最終頁検証
      await doubleTapCenterZoom2x(page, canvas);
      const zoomedVolTapMs = await tapSurfaceRatio(page, 0.15, 0.15);
      await waitAtLeastFrom(page, zoomedVolTapMs, 420);
      await expect(page).toHaveURL(/\/read\/volume\/v-tr06-1$/);
      await expect(page.getByTestId("reader-hud-top")).toBeVisible();
      await page.getByTestId("reader-zoom-reset-pill").click();
      await expect(canvas).toHaveAttribute("data-zoom", "1.00");
      await ensureHudClosed(page);

      // Vol1 を P.3 (reading) に戻してからカスタムタップ「次の巻」(セル0) で Vol2 へ
      await page.keyboard.press("ArrowRight");
      await expect(canvas).toHaveAttribute("data-rendered-page", "3");
      await page.keyboard.press("ArrowRight");
      await expect(canvas).toHaveAttribute("data-rendered-page", "2");

      await tapSurfaceRatio(page, 0.15, 0.15);
      await expect(page).toHaveURL(/\/read\/volume\/v-tr06-2$/);
      await expect(canvas).toHaveAttribute("data-rendered-page", "0");
      await expect(page.getByTestId("reader-loading")).toHaveCount(0);
      await expect
        .poll(async () => readReadingProgressRecord(page, "vol:v-tr06-1"))
        .toMatchObject({ currentPageIndex: 2, readStatus: "reading" });

      // Vol2 で半裁 ON にして見開き最終頁 (4 (1/2) -> 4 (2/2)) での ReaderNextVolumeBar 出現タイミングを検証
      await ensureHudOpen(page);
      await page.getByTestId("reader-shader-button").click();
      await page.getByTestId("reader-sheet-split-spread-toggle").click();
      await expect(
        page.getByTestId("reader-sheet-split-spread-toggle"),
      ).toHaveAttribute("aria-pressed", "true");
      await page.getByTestId("shader-sheet-close-button").click();

      // P.2 へ進めて途中進捗を記憶しつつ最終半裁へ
      await page.keyboard.press("ArrowLeft");
      await expect(canvas).toHaveAttribute("data-rendered-page", "1");
      await page.keyboard.press("ArrowLeft");
      await expect(canvas).toHaveAttribute("data-rendered-page", "2");
      await page.keyboard.press("ArrowLeft");
      await expect(canvas).toHaveAttribute("data-rendered-page", "3");
      // 4 (1/2) / 4 の時点では ReaderNextVolumeBar は出ない
      await expect(nextBar).toHaveCount(0);
      // 4 (2/2) / 4 へ進むと自動出現
      await page.keyboard.press("ArrowLeft");
      await expect(nextBar).toBeVisible();

      // 再度 P.2 (reading) へ戻ってからカスタムタップで Vol3 へ移動
      await ensureHudOpen(page);
      await dragSeekbarToValue(page, 1, 3, "rtl");
      await expect(canvas).toHaveAttribute("data-rendered-page", "1");
      await ensureHudClosed(page);

      await tapSurfaceRatio(page, 0.15, 0.15);
      await expect(page).toHaveURL(/\/read\/volume\/v-tr06-3$/);
      await expect(canvas).toHaveAttribute("data-rendered-page", "0");
      await expect(page.getByTestId("reader-loading")).toHaveCount(0);
      await expect
        .poll(async () => readReadingProgressRecord(page, "vol:v-tr06-2"))
        .toMatchObject({ currentPageIndex: 1, readStatus: "reading" });

      // Vol3 は末尾有効巻（v-tr06-4-trashed と v-tr06-5-secret は除外）→ 次巻ボタン disabled・最終頁でもバー非表示
      await ensureHudOpen(page);
      await expect(
        page.getByTestId("reader-hud-next-volume-button"),
      ).toBeDisabled();
      await expect(
        page.getByTestId("reader-hud-next-volume-button"),
      ).toHaveText("← 次の巻なし");
      await ensureHudClosed(page);

      await page.keyboard.press("ArrowLeft");
      await page.keyboard.press("ArrowLeft");
      await expect(canvas).toHaveAttribute("data-rendered-page", "2");
      await expect(nextBar).toHaveCount(0);
      const endNoOpTapMs = await tapSurfaceRatio(page, 0.15, 0.15);
      await waitAtLeastFrom(page, endNoOpTapMs, 420);
      await expect(page).toHaveURL(/\/read\/volume\/v-tr06-3$/);

      // カスタムタップ「前の巻」(セル2: 0.85, 0.15) で Vol3 -> Vol2 (P.2 再開) -> Vol1 (P.3 再開)
      await tapSurfaceRatio(page, 0.85, 0.15);
      await expect(page).toHaveURL(/\/read\/volume\/v-tr06-2$/);
      await expect(canvas).toHaveAttribute("data-rendered-page", "1");
      await expect(page.getByTestId("reader-loading")).toHaveCount(0);
      const vol2P2Pixel = readPngCenterPixel(await canvas.screenshot());
      expect(vol2P2Pixel.r).toBeGreaterThan(200);
      expect(vol2P2Pixel.g).toBeGreaterThan(100);
      expect(vol2P2Pixel.b).toBeLessThan(30);

      await tapSurfaceRatio(page, 0.85, 0.15);
      await expect(page).toHaveURL(/\/read\/volume\/v-tr06-1$/);
      await expect(canvas).toHaveAttribute("data-rendered-page", "2");
      await expect(page.getByTestId("reader-loading")).toHaveCount(0);

      // Vol1 -> Vol2 (Vol2 が reading なら途中位置 P.2 で再開すること)
      await tapSurfaceRatio(page, 0.15, 0.15);
      await expect(page).toHaveURL(/\/read\/volume\/v-tr06-2$/);
      await expect(canvas).toHaveAttribute("data-rendered-page", "1");
      await expect(page.getByTestId("reader-loading")).toHaveCount(0);

      // 複数回 TR-06 遷移後でも Escape / 戻るで元の起点 SCR-02 (/series/s-tr06, TR-07) へ直接帰還すること
      await page.keyboard.press("Escape");
      await expect(page).toHaveURL(/\/series\/s-tr06$/);
      await expect(page.getByTestId("series-detail-title")).toHaveText(
        "連続読書シリーズ",
      );

      // 本棚起動起点 (TR-02b) + TR-06 遷移後のリーダー終了 (戻るボタン / ハードウェア戻る) で TR-08 (/) へ帰還すること
      await page.getByTestId("series-detail-back-button").click();
      await expect(page).toHaveURL(/\/$/);
      await expect(page.getByTestId("bookshelf-page")).toHaveAttribute(
        "data-wing-mode",
        "wing",
      );

      await quickReadFromShelfTile(
        page,
        page.locator(
          '[data-testid="shelf-book-tile"][data-series-id="s-tr06"]',
        ),
      );
      await expect(page).toHaveURL(/\/read\/volume\/v-tr06-2$/);
      await expect(canvas).toHaveAttribute("data-rendered-page", "1");
      await tapSurfaceRatio(page, 0.15, 0.15);
      await expect(page).toHaveURL(/\/read\/volume\/v-tr06-3$/);
      await expect(canvas).toHaveAttribute("data-rendered-page", "0");

      await ensureHudOpen(page);
      await page.getByTestId("reader-back-button").click();
      await expect(page).toHaveURL(/\/$/);
      await expect(page.getByTestId("bookshelf-page")).toHaveAttribute(
        "data-wing-mode",
        "wing",
      );

      // ハードウェア戻るボタン経路も確認（直前に v-tr06-3 まで読み進めたため「続きを読む」は v-tr06-3 から再開する）
      await quickReadFromShelfTile(
        page,
        page.locator(
          '[data-testid="shelf-book-tile"][data-series-id="s-tr06"]',
        ),
      );
      await expect(page).toHaveURL(/\/read\/volume\/v-tr06-3$/);
      await tapSurfaceRatio(page, 0.85, 0.15);
      await expect(page).toHaveURL(/\/read\/volume\/v-tr06-2$/);
      await triggerHardwareBackButton(page);
      await expect(page).toHaveURL(/\/$/);
    } finally {
      externalTracker.dispose();
    }

    expect(externalTracker.urls).toEqual([]);
    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });

  test("SCN-17 ②: ReaderBookmarkSheet ＆ Dexie version(5) しおり永続化（相互排他・音量キー捕捉連動・優先度1/2戻る・正規化/100文字/空メモ・1件上書き/Tombstone復活・リロード維持）を検証 (AC-RD-33)", async ({
    context,
    page,
  }) => {
    test.setTimeout(90_000);
    const pageErrors = trackPageErrors(page);
    const consoleErrors = trackConsoleErrors(page);
    const externalTracker = trackUnexpectedExternalRequests(page);

    const archiveBytes = buildSolidColorArchive([
      [255, 0, 0, 255],
      [0, 255, 0, 255],
      [0, 0, 255, 255],
      [255, 255, 0, 255],
      [0, 255, 255, 255],
      [255, 0, 255, 255],
    ]);
    await installDriveMediaRangeRoute(
      context,
      new Map([["drive-v-bm-1", archiveBytes]]),
    );

    try {
      await page.setViewportSize({ width: 375, height: 667 });
      await page.goto("/");
      await waitForServicesReady(page);
      await resetTestDatabase(page);

      // SCR-04 で音量ボタン standard + Google サインイン設定
      await page.getByTestId("header-settings-button").click();
      await expect(page).toHaveURL(/\/settings$/);
      await page.getByTestId("google-signin-button").click();
      await expect(page.getByTestId("google-auth-status-badge")).toHaveText(
        "連携済み",
      );
      await page.getByTestId("settings-reader-volume-key-standard").click();
      await page.getByTestId("settings-reader-save-button").click();
      await expect(page.getByTestId("reader-settings-feedback")).toContainText(
        "リーダー既定設定を保存しました。",
      );

      const baseTime = 1_760_000_000_000;
      await seedIndexedDbCatalog(page, {
        roots: [
          makeRoot("root-bm", "BookmarkWing", {
            displayName: "しおり検証館",
            addedAt: baseTime,
          }),
        ],
        series: [makeSeries("s-bm", "しおり検証シリーズ")],
        volumes: [
          makeVolume("v-bm-1", "s-bm", "root-bm", 1, {
            driveFileId: "drive-v-bm-1",
            fileSize: archiveBytes.byteLength,
          }),
        ],
      });

      await page.getByTestId("settings-back-button").click();
      await expect(page).toHaveURL(/\/$/);
      await page.reload();
      await waitForServicesReady(page);

      await enterWingFromEntrance(page, "root-bm");
      await quickReadFromShelfTile(
        page,
        page.locator('[data-testid="shelf-book-tile"][data-series-id="s-bm"]'),
      );
      await expect(page).toHaveURL(/\/read\/volume\/v-bm-1$/);

      const canvas = page.getByTestId("reader-canvas");
      await expect(canvas).toHaveAttribute("data-webgl-status", "ready");
      await expect(canvas).toHaveAttribute("data-rendered-page", "0");
      await expect(page.getByTestId("reader-loading")).toHaveCount(0);

      // 初期状態: 音量ボタン捕捉有効・しおり未登録
      await expect.poll(() => isVolumeKeyCaptureEnabled(page)).toBe(true);
      await ensureHudOpen(page);
      const bookmarkButton = page.getByTestId("reader-bookmark-button");
      await expect(bookmarkButton).toBeVisible();
      await expect(bookmarkButton).toHaveAttribute("data-bookmarked", "false");
      await expect(bookmarkButton).toHaveAttribute("aria-pressed", "false");

      // ReaderShaderSheet との相互排他（Shader -> 閉 -> Bookmark -> 閉 -> Shader）
      await page.getByTestId("reader-shader-button").click();
      await expect(page.getByTestId("reader-shader-sheet")).toBeVisible();
      await expect(page.getByTestId("reader-bookmark-sheet")).toHaveCount(0);
      await expect.poll(() => isVolumeKeyCaptureEnabled(page)).toBe(false);
      await page.keyboard.press("Escape");
      await expect(page.getByTestId("reader-shader-sheet")).toHaveCount(0);
      await expect.poll(() => isVolumeKeyCaptureEnabled(page)).toBe(true);

      // しおりボタンから ReaderBookmarkSheet を開く → HUD閉・Shader非表示・音量キー捕捉無効
      await ensureHudOpen(page);
      await bookmarkButton.click();
      const bmSheet = page.getByTestId("reader-bookmark-sheet");
      await expect(bmSheet).toBeVisible();
      await expect(page.getByTestId("reader-shader-sheet")).toHaveCount(0);
      await expect(page.getByTestId("reader-hud-top")).toHaveCount(0);
      await expect(page.getByTestId("reader-bookmark-empty")).toBeVisible();
      await expect.poll(() => isVolumeKeyCaptureEnabled(page)).toBe(false);
      expect(await emitMockVolumeKey(page, "down")).toBe(false);
      await page.keyboard.press("ArrowLeft");
      await expect(canvas).toHaveAttribute("data-rendered-page", "0");

      // 優先度 2 閉鎖: バックドロップタップ / Escape / ハードウェア backButton
      await page
        .getByTestId("reader-bookmark-backdrop")
        .click({ position: { x: 20, y: 20 } });
      await expect(bmSheet).toHaveCount(0);
      await expect.poll(() => isVolumeKeyCaptureEnabled(page)).toBe(true);

      await ensureHudOpen(page);
      await bookmarkButton.click();
      await expect(bmSheet).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(bmSheet).toHaveCount(0);
      await expect.poll(() => isVolumeKeyCaptureEnabled(page)).toBe(true);

      await ensureHudOpen(page);
      await bookmarkButton.click();
      await expect(bmSheet).toBeVisible();
      await triggerHardwareBackButton(page);
      await expect(bmSheet).toHaveCount(0);
      await expect(page).toHaveURL(/\/read\/volume\/v-bm-1$/);
      await expect.poll(() => isVolumeKeyCaptureEnabled(page)).toBe(true);

      // 優先度 1 ブロック確認 + 空メモ "" 1 タップ登録
      await page.evaluate(() => {
        const repo = window.__exLibrisServices?.bookmarksRepo;
        if (!repo) {
          throw new Error("bookmarksRepo not available");
        }
        const origUpsert = repo.upsertBookmark.bind(repo);
        let release!: () => void;
        const gate = new Promise<void>((resolve) => {
          release = resolve;
        });
        (
          window as unknown as { __releaseBookmarkSave?: () => void }
        ).__releaseBookmarkSave = () => {
          repo.upsertBookmark = origUpsert;
          release();
        };
        repo.upsertBookmark = async (input) => {
          await gate;
          return origUpsert(input);
        };
      });

      await ensureHudOpen(page);
      await bookmarkButton.click();
      await expect(bmSheet).toBeVisible();
      await page.getByTestId("reader-bookmark-save-button").click();

      // 保存中は全ボタン/入力 disabled ＆ Escape / backButton / バックドロップ / ブラウザ戻る(popstate) 抑止
      const urlBeforeSaveBlock = page.url();
      await expect(
        page.getByTestId("reader-bookmark-note-input"),
      ).toBeDisabled();
      await expect(
        page.getByTestId("bookmark-sheet-close-button"),
      ).toBeDisabled();
      await page.keyboard.press("Escape");
      await triggerHardwareBackButton(page);
      await page
        .getByTestId("reader-bookmark-backdrop")
        .click({ position: { x: 20, y: 20 } });
      await page.goBack();
      await expect(page).toHaveURL(urlBeforeSaveBlock);
      await expect(bmSheet).toBeVisible();

      await page.evaluate(() => {
        (
          window as unknown as { __releaseBookmarkSave?: () => void }
        ).__releaseBookmarkSave?.();
      });

      await expect(page.getByTestId("reader-bookmark-status")).toHaveText(
        "しおりを保存しました",
      );
      await expect(page.getByTestId("reader-bookmark-item")).toHaveCount(1);
      await expect(
        page.getByTestId("reader-bookmark-item").first(),
      ).toContainText("P.1");
      await expect(
        page.getByTestId("reader-bookmark-item").first(),
      ).toContainText("現在地");
      await expect(
        page.getByTestId("reader-bookmark-item").first(),
      ).toContainText("（メモなし）");
      await expect(page.getByTestId("reader-bookmark-save-button")).toHaveText(
        "メモを更新",
      );
      await expect(
        page.getByTestId("reader-bookmark-delete-current-button"),
      ).toBeVisible();

      // 閉じて HUD の data-bookmarked="true" 強調点灯を確認
      await page.getByTestId("bookmark-sheet-close-button").click();
      await expect(bmSheet).toHaveCount(0);
      await ensureHudOpen(page);
      await expect(bookmarkButton).toHaveAttribute("data-bookmarked", "true");
      await expect(bookmarkButton).toHaveAttribute("aria-pressed", "true");

      const firstSavedRows = await readAllBookmarksFromIdb(page);
      expect(firstSavedRows).toHaveLength(1);
      const initialBmId = firstSavedRows[0]!.id;
      const initialBmCreatedAt = firstSavedRows[0]!.createdAt;

      // 100 文字上限制御（maxLength="100" で 101 文字入力が 100 文字へ制限され、100 文字ちょうど保存可）＋ 空白/タブ正規化・前後トリム ＋ 同一 (volumeId, pageIndex) 1 件上書き
      await bookmarkButton.click();
      await expect(bmSheet).toBeVisible();

      const noteInput = page.getByTestId("reader-bookmark-note-input");
      await expect(noteInput).toHaveAttribute("maxLength", "100");
      await noteInput.fill("あ".repeat(101));
      await expect(noteInput).toHaveValue("あ".repeat(100));
      await expect(page.getByTestId("reader-bookmark-note-count")).toHaveText(
        "100 / 100",
      );
      await page.getByTestId("reader-bookmark-save-button").click();
      await expect(page.getByTestId("reader-bookmark-status")).toHaveText(
        "しおりを保存しました",
      );
      const after100CharRows = await readAllBookmarksFromIdb(page);
      expect(after100CharRows).toHaveLength(1);
      expect(after100CharRows[0]!.note).toBe("あ".repeat(100));

      // 改行・タブ・連続空白・前後空白の正規化更新（textarea 経由）
      await noteInput.fill("  \n第1話\r\n\t山場シーン\r\n  ");
      await page.getByTestId("reader-bookmark-save-button").click();
      await expect(page.getByTestId("reader-bookmark-status")).toHaveText(
        "しおりを保存しました",
      );
      await expect(
        page.getByTestId("reader-bookmark-item").first(),
      ).toContainText("第1話 山場シーン");

      const afterUpdateRows = await readAllBookmarksFromIdb(page);
      expect(afterUpdateRows).toHaveLength(1);
      expect(afterUpdateRows[0]!.id).toBe(initialBmId);
      expect(afterUpdateRows[0]!.createdAt).toBe(initialBmCreatedAt);
      expect(afterUpdateRows[0]!.note).toBe("第1話 山場シーン");
      expect(afterUpdateRows[0]!.deletedAt).toBeNull();

      // 削除 → Tombstone 確認 → 同頁再登録で Tombstone 復活 (同一 id / createdAt)
      await page.getByTestId("reader-bookmark-delete-current-button").click();
      await expect(page.getByTestId("reader-bookmark-status")).toHaveText(
        "しおりを削除しました",
      );
      await expect(page.getByTestId("reader-bookmark-empty")).toBeVisible();

      const afterDeleteRows = await readAllBookmarksFromIdb(page);
      expect(afterDeleteRows).toHaveLength(1);
      expect(afterDeleteRows[0]!.id).toBe(initialBmId);
      expect(afterDeleteRows[0]!.deletedAt).not.toBeNull();

      await noteInput.fill("Tombstone復活メモ");
      await page.getByTestId("reader-bookmark-save-button").click();
      await expect(page.getByTestId("reader-bookmark-status")).toHaveText(
        "しおりを保存しました",
      );

      const afterReviveRows = await readAllBookmarksFromIdb(page);
      expect(afterReviveRows).toHaveLength(1);
      expect(afterReviveRows[0]!.id).toBe(initialBmId);
      expect(afterReviveRows[0]!.createdAt).toBe(initialBmCreatedAt);
      expect(afterReviveRows[0]!.deletedAt).toBeNull();
      expect(afterReviveRows[0]!.note).toBe("Tombstone復活メモ");

      // P.4 (pageIndex=3) を先に登録し、続けて P.2 (pageIndex=1) を登録（作成順は P.1 -> P.4 -> P.2）
      await page.getByTestId("bookmark-sheet-close-button").click();
      await expect(bmSheet).toHaveCount(0);
      await ensureHudOpen(page);
      await dragSeekbarToValue(page, 3, 5, "rtl");
      await expect(canvas).toHaveAttribute("data-rendered-page", "3");
      await expect(bookmarkButton).toHaveAttribute("data-bookmarked", "false");
      await bookmarkButton.click();
      await expect(bmSheet).toBeVisible();
      await noteInput.fill("  4頁目のメモ  ");
      await page.getByTestId("reader-bookmark-save-button").click();
      await expect(page.getByTestId("reader-bookmark-item")).toHaveCount(2);

      await page.getByTestId("bookmark-sheet-close-button").click();
      await expect(bmSheet).toHaveCount(0);
      await ensureHudOpen(page);
      await dragSeekbarToValue(page, 1, 5, "rtl");
      await expect(canvas).toHaveAttribute("data-rendered-page", "1");
      await expect(bookmarkButton).toHaveAttribute("data-bookmarked", "false");
      await bookmarkButton.click();
      await expect(bmSheet).toBeVisible();
      await noteInput.fill("  2頁目のメモ  ");
      await page.getByTestId("reader-bookmark-save-button").click();
      await expect(page.getByTestId("reader-bookmark-item")).toHaveCount(3);

      const beforeReloadRows = await readAllBookmarksFromIdb(page);
      const p4RowBeforeReload = beforeReloadRows.find((r) => r.pageIndex === 3);
      const p2RowBeforeReload = beforeReloadRows.find((r) => r.pageIndex === 1);
      expect(p4RowBeforeReload).toBeDefined();
      expect(p2RowBeforeReload).toBeDefined();
      expect(p2RowBeforeReload!.createdAt).toBeGreaterThanOrEqual(
        p4RowBeforeReload!.createdAt,
      );

      // リロード後も IndexedDB bookmarks が保持され、登録順ではなく pageIndex 昇順 (P.1 -> P.2 -> P.4) で並ぶこと
      await page.reload();
      await waitForServicesReady(page);
      await expect(canvas).toHaveAttribute("data-webgl-status", "ready");
      await expect(canvas).toHaveAttribute("data-rendered-page", "1");
      await ensureHudOpen(page);
      await expect(bookmarkButton).toHaveAttribute("data-bookmarked", "true");
      await bookmarkButton.click();
      await expect(bmSheet).toBeVisible();
      const reloadedItems = page.getByTestId("reader-bookmark-item");
      await expect(reloadedItems).toHaveCount(3);
      await expect(reloadedItems.nth(0)).toContainText("P.1");
      await expect(reloadedItems.nth(0)).toContainText("Tombstone復活メモ");
      await expect(reloadedItems.nth(1)).toContainText("P.2");
      await expect(reloadedItems.nth(1)).toContainText("現在地");
      await expect(reloadedItems.nth(1)).toContainText("2頁目のメモ");
      await expect(reloadedItems.nth(2)).toContainText("P.4");
      await expect(reloadedItems.nth(2)).toContainText("4頁目のメモ");

      // 一覧行の削除ボタン (reader-bookmark-delete-button) で他頁 P.4 を論理削除できること
      await reloadedItems
        .nth(2)
        .getByTestId("reader-bookmark-delete-button")
        .click();
      await expect(page.getByTestId("reader-bookmark-status")).toHaveText(
        "しおりを削除しました",
      );
      await expect(reloadedItems).toHaveCount(2);
      await expect(reloadedItems.nth(0)).toContainText("P.1");
      await expect(reloadedItems.nth(1)).toContainText("P.2");
      await page.getByTestId("bookmark-sheet-close-button").click();
      await expect(bmSheet).toHaveCount(0);
      await ensureHudOpen(page);
      await expect(bookmarkButton).toHaveAttribute("data-bookmarked", "true");
      const rowsAfterRowDelete = await readAllBookmarksFromIdb(page);
      expect(
        rowsAfterRowDelete.find((r) => r.pageIndex === 3)?.deletedAt,
      ).not.toBeNull();
      expect(
        rowsAfterRowDelete
          .filter((r) => r.deletedAt === null)
          .map((r) => r.pageIndex)
          .sort((a, b) => a - b),
      ).toEqual([0, 1]);
    } finally {
      externalTracker.dispose();
    }

    expect(externalTracker.urls).toEqual([]);
    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });

  test("SCN-17 ③: SCR-01 L0先頭 LibraryBookmarkShelfSection ＆ シークレット館完全隔離（ソート順・5件/展開・表紙抽出連携・1タップ削除・bookmark-jump/非上書き・長押しON/背景自動OFF退避・診断ログ非露出）を検証 (AC-BS-38, AC-BS-41)", async ({
    context,
    page,
  }) => {
    test.setTimeout(90_000);
    const pageErrors = trackPageErrors(page);
    const consoleErrors = trackConsoleErrors(page);
    const externalTracker = trackUnexpectedExternalRequests(page);

    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    const fivePageZip = buildSolidColorArchive([
      [220, 40, 40, 255],
      [40, 180, 60, 255],
      [40, 90, 220, 255],
      [220, 180, 40, 255],
      [180, 40, 200, 255],
    ]);
    const secretZip = buildSyntheticThreePageArchive();

    const routeController = await installDriveMediaRangeRoute(
      context,
      new Map([
        ["drive-v-a1", fivePageZip],
        ["drive-v-b1", fivePageZip],
        ["drive-v-b2", fivePageZip],
        ["drive-v-c1", fivePageZip],
        ["drive-v-d1", fivePageZip],
        ["drive-v-e1", fivePageZip],
        ["drive-v-sec1", secretZip],
      ]),
    );

    const secretSeriesTitle = "極秘しおり作品タイトル";
    const secretFileName = "top_secret_bookmark_file_01.cbz";
    const secretSeededNote = "極秘しおり初期メモ文字列";
    const secretAddedNote = "機密しおり追記メモ文字列";

    try {
      await page.setViewportSize({ width: 768, height: 1024 });
      await page.goto("/");
      await waitForServicesReady(page);
      await resetTestDatabase(page);
      await signInMockGoogle(page);

      const base = 1_760_000_000_000;
      await seedIndexedDbCatalog(page, {
        roots: [
          makeRoot("root-n1", "GeneralWing", {
            displayName: "一般館",
            isSecret: 0,
            addedAt: base + 1_000,
          }),
          makeRoot("root-n2", "YouthWing", {
            displayName: "青年館",
            isSecret: 0,
            addedAt: base + 2_000,
          }),
          makeRoot("root-sec", "SecretWing", {
            displayName: "秘密の館",
            isSecret: 1,
            themePreset: "violet",
            addedAt: base + 3_000,
          }),
        ],
        series: [
          makeSeries("s-a", "アルファ戦記", { lastReadAt: base + 50_000 }),
          makeSeries("s-b", "ベータ物語", { lastReadAt: null }),
          makeSeries("s-c", "ガンマ冒険録", { lastReadAt: base + 30_000 }),
          makeSeries("s-e", "イプシロン記録", { lastReadAt: base + 28_000 }),
          makeSeries("s-d", "デルタ外伝", { lastReadAt: base + 25_000 }),
          makeSeries("s-sec", secretSeriesTitle, {
            lastReadAt: base + 95_000,
          }),
        ],
        volumes: [
          makeVolume("v-a1", "s-a", "root-n1", 1, {
            driveFileId: "drive-v-a1",
            fileSize: fivePageZip.byteLength,
            coverStatus: "pending",
            coverUpdatedAt: null,
            updatedAt: base + 100,
          }),
          makeVolume("v-b1", "s-b", "root-n2", 1, {
            driveFileId: "drive-v-b1",
            fileSize: fivePageZip.byteLength,
            coverStatus: "pending",
            coverUpdatedAt: null,
            updatedAt: base + 200,
          }),
          makeVolume("v-b2", "s-b", "root-n2", 2, {
            driveFileId: "drive-v-b2",
            fileSize: fivePageZip.byteLength,
            coverStatus: "pending",
            coverUpdatedAt: null,
            updatedAt: base + 300,
          }),
          makeVolume("v-c1", "s-c", "root-n1", 1, {
            driveFileId: "drive-v-c1",
            fileSize: fivePageZip.byteLength,
            coverStatus: "pending",
            coverUpdatedAt: null,
            updatedAt: base + 400,
          }),
          makeVolume("v-e1", "s-e", "root-n1", 1, {
            driveFileId: "drive-v-e1",
            fileSize: fivePageZip.byteLength,
            coverStatus: "pending",
            coverUpdatedAt: null,
            updatedAt: base + 500,
          }),
          // s-d は root-n1 で lastReadAt 4 番目なので館ゲート top3 に含まれず、折りたたみ時は未表示
          makeVolume("v-d1", "s-d", "root-n1", 1, {
            driveFileId: "drive-v-d1",
            fileSize: fivePageZip.byteLength,
            coverStatus: "pending",
            coverUpdatedAt: null,
            updatedAt: base + 600,
          }),
          makeVolume("v-sec1", "s-sec", "root-sec", 1, {
            driveFileId: "drive-v-sec1",
            rawFileName: secretFileName,
            fileSize: secretZip.byteLength,
            coverStatus: "ready",
          }),
        ],
        progress: [
          makeProgress("v-a1", "reading", {
            currentPageIndex: 1,
            totalPageCount: 5,
            lastReadAt: base + 50_000,
          }),
          makeProgress("v-c1", "reading", {
            currentPageIndex: 0,
            totalPageCount: 5,
            lastReadAt: base + 30_000,
          }),
          makeProgress("v-e1", "completed", {
            currentPageIndex: 4,
            totalPageCount: 5,
            lastReadAt: base + 28_000,
          }),
          makeProgress("v-d1", "completed", {
            currentPageIndex: 4,
            totalPageCount: 5,
            lastReadAt: base + 25_000,
          }),
          makeProgress("v-sec1", "reading", {
            currentPageIndex: 0,
            totalPageCount: 3,
            lastReadAt: base + 95_000,
          }),
        ],
        bookmarks: [
          makeBookmark("bm-1", "v-a1", 4, "最終戦", {
            updatedAt: base + 10_000,
          }),
          makeBookmark("bm-2", "v-a1", 2, "中盤山場", {
            updatedAt: base + 20_000,
          }),
          makeBookmark("bm-3", "v-b1", 1, "初登場", {
            updatedAt: base + 40_000,
          }),
          makeBookmark("bm-4", "v-b2", 0, "", { updatedAt: base + 35_000 }),
          makeBookmark("bm-5", "v-c1", 2, "エピローグ", {
            updatedAt: base + 5_000,
          }),
          makeBookmark("bm-6", "v-e1", 1, "資料回", {
            updatedAt: base + 4_000,
          }),
          makeBookmark("bm-7", "v-d1", 3, "隠しページ", {
            updatedAt: base + 3_000,
          }),
          makeBookmark("bm-sec", "v-sec1", 1, secretSeededNote, {
            updatedAt: base + 95_000,
          }),
        ],
      });

      await page.reload();
      await waitForServicesReady(page);

      // 1. L0 最上部 (LibraryQuickResumeBar 直上) 配置・シークレット隔離・ソート順・初期5件+展開トグル
      const bmSection = page.getByTestId("library-bookmark-section");
      const quickResume = page.getByTestId("library-quick-resume-bar");
      await expect(bmSection).toBeVisible();
      await expect(quickResume).toBeVisible();

      const bmBox = await bmSection.boundingBox();
      const resumeBox = await quickResume.boundingBox();
      expect(bmBox).not.toBeNull();
      expect(resumeBox).not.toBeNull();
      expect(bmBox!.y).toBeLessThan(resumeBox!.y);

      // シークレット館所属 bm-sec は件数・トグル・カードから 100% 除外
      await expect(bmSection).toContainText("7 件");
      await expect(page.getByTestId("library-bookmark-card")).toHaveCount(5);
      await expect(bmSection).not.toContainText(secretSeriesTitle);
      await expect(bmSection).not.toContainText(secretSeededNote);
      await expect(
        page.locator(
          '[data-testid="library-bookmark-card"][data-bookmark-id="bm-sec"]',
        ),
      ).toHaveCount(0);

      const readVisibleBookmarkIds = async () =>
        page
          .getByTestId("library-bookmark-card")
          .evaluateAll((nodes) =>
            nodes.map((node) => node.getAttribute("data-bookmark-id") ?? ""),
          );

      // (series.lastReadAt ?? bookmark.updatedAt) 降順ソート
      expect(await readVisibleBookmarkIds()).toEqual([
        "bm-2",
        "bm-1",
        "bm-3",
        "bm-4",
        "bm-5",
      ]);

      const expandToggle = page.getByTestId("library-bookmark-toggle-expand");
      await expect(expandToggle).toHaveText("すべてのしおりを表示（他 2 件）");
      await expandToggle.click();

      await expect(page.getByTestId("library-bookmark-card")).toHaveCount(7);
      await expect(expandToggle).toHaveText("折りたたむ");
      expect(await readVisibleBookmarkIds()).toEqual([
        "bm-2",
        "bm-1",
        "bm-3",
        "bm-4",
        "bm-5",
        "bm-6",
        "bm-7",
      ]);

      // 2. ミニ CoverThumbnail の表紙露出・抽出連携（展開後カード v-d1 含む・ソート順＆updatedAt非変更）
      await setCoverExtractionAutoRun(page, true);
      const bm7Card = page.locator(
        '[data-testid="library-bookmark-card"][data-bookmark-id="bm-7"]',
      );
      await bm7Card.scrollIntoViewIfNeeded();
      await expect(
        page
          .locator(
            '[data-testid="library-bookmark-card"][data-bookmark-id="bm-2"]',
          )
          .getByTestId("cover-thumbnail-image"),
      ).toHaveAttribute("src", /^blob:/, { timeout: 15_000 });
      await expect(
        bm7Card.getByTestId("cover-thumbnail-image"),
      ).toHaveAttribute("src", /^blob:/, { timeout: 15_000 });
      expect(await readVisibleBookmarkIds()).toEqual([
        "bm-2",
        "bm-1",
        "bm-3",
        "bm-4",
        "bm-5",
        "bm-6",
        "bm-7",
      ]);
      expect((await readVolumeFromIdb(page, "v-d1"))?.updatedAt).toBe(
        base + 600,
      );
      await setCoverExtractionAutoRun(page, false);

      // 折りたたみに戻す
      await expandToggle.click();
      await expect(page.getByTestId("library-bookmark-card")).toHaveCount(5);
      await expect(expandToggle).toHaveText("すべてのしおりを表示（他 2 件）");

      // 3. カード内 1 タップ削除 ＆ 永続反映
      await page
        .locator(
          '[data-testid="library-bookmark-card"][data-bookmark-id="bm-4"]',
        )
        .getByTestId("library-bookmark-delete-button")
        .click();
      await expect(bmSection).toContainText("6 件");
      await expect(expandToggle).toHaveText("すべてのしおりを表示（他 1 件）");
      expect(await readVisibleBookmarkIds()).toEqual([
        "bm-2",
        "bm-1",
        "bm-3",
        "bm-5",
        "bm-6",
      ]);

      await page
        .locator(
          '[data-testid="library-bookmark-card"][data-bookmark-id="bm-6"]',
        )
        .getByTestId("library-bookmark-delete-button")
        .click();
      await expect(bmSection).toContainText("5 件");
      await expect(expandToggle).toHaveCount(0);

      await page.reload();
      await waitForServicesReady(page);
      await expect(bmSection).toContainText("5 件");
      await expect(page.getByTestId("library-bookmark-card")).toHaveCount(5);

      // 4. カード 1 タップ直接ジャンプ (bookmark-jump) ＆ SCR-01 側で readingProgress 非書き換え検証
      // v-c1 は現在 currentPageIndex: 0。bm-5 は pageIndex: 2。Range 応答を一時停止して SCR-01 離脱直後の DB 値を検査
      const holdVolC = routeController.holdFileOnce("drive-v-c1");
      await page
        .locator(
          '[data-testid="library-bookmark-card"][data-bookmark-id="bm-5"]',
        )
        .getByTestId("library-bookmark-open-button")
        .click();
      await expect(page).toHaveURL(/\/read\/volume\/v-c1$/);
      await holdVolC.arrived;

      // ReaderPage の openArchive 完了前（= SCR-01 遷移のみ実施済みの瞬間）では readingProgress は P.1 (0) のまま
      const progressBeforeOpen = await readReadingProgressRecord(
        page,
        "vol:v-c1",
      );
      expect(progressBeforeOpen?.currentPageIndex).toBe(0);

      holdVolC.release();
      const canvas = page.getByTestId("reader-canvas");
      await expect(canvas).toHaveAttribute("data-webgl-status", "ready");
      await expect(canvas).toHaveAttribute("data-rendered-page", "2");
      await expect(page.getByTestId("reader-loading")).toHaveCount(0);

      // bookmark-jump による Undo Jump ボタンが元の P.1 (0) を保持していることでも非汚染を確認
      await ensureHudOpen(page);
      await expect(page.getByTestId("reader-undo-jump-button")).toHaveText(
        "↩ P.1 へ戻る",
      );
      await page.getByTestId("reader-back-button").click();
      await expect(page).toHaveURL(/\/$/);
      await expect(page.getByTestId("library-entrance-view")).toBeVisible();

      // 5. ロゴ 800ms 長押しでシークレット表示 ON → シークレットしおりが露出（bm-5 は直前ジャンプにより s-c.lastReadAt が最新化されているため先頭、次いで bm-sec）
      await longPressBrandTrigger(page, true);
      await expect(page.getByTestId("secret-mode-banner")).toBeVisible();
      await expect(bmSection).toContainText("6 件");
      const visibleIdsWithSecret = await readVisibleBookmarkIds();
      expect(visibleIdsWithSecret).toEqual([
        "bm-5",
        "bm-sec",
        "bm-2",
        "bm-1",
        "bm-3",
      ]);
      const secretCard = page.locator(
        '[data-testid="library-bookmark-card"][data-bookmark-id="bm-sec"]',
      );
      await expect(secretCard).toContainText(secretSeriesTitle);
      await expect(secretCard).toContainText(secretSeededNote);

      // シークレットしおりカードから開いてメモ更新した上で visibilitychange(hidden) → 即時 L0 退避＆再隔離
      await secretCard.getByTestId("library-bookmark-open-button").click();
      await expect(page).toHaveURL(/\/read\/volume\/v-sec1$/);
      await expect(canvas).toHaveAttribute("data-rendered-page", "1");
      await ensureHudOpen(page);
      await page.getByTestId("reader-bookmark-button").click();
      await expect(page.getByTestId("reader-bookmark-sheet")).toBeVisible();
      await page
        .getByTestId("reader-bookmark-note-input")
        .fill(secretAddedNote);
      await page.getByTestId("reader-bookmark-save-button").click();
      await expect(page.getByTestId("reader-bookmark-status")).toHaveText(
        "しおりを保存しました",
      );
      await page.getByTestId("bookmark-sheet-close-button").click();

      await dispatchVisibilityHidden(page);
      await expect(page).toHaveURL(/\/$/);
      await expect(page.getByTestId("library-entrance-view")).toBeVisible();
      await expect(page.getByTestId("secret-mode-banner")).toHaveCount(0);
      await expect(bmSection).toContainText("5 件");
      await expect(secretCard).toHaveCount(0);
      await expect(bmSection).not.toContainText(secretSeriesTitle);
      await expect(bmSection).not.toContainText(secretAddedNote);

      // L0 上で長押し ON → MockAppBridge.emitAppStateChange(false) でも即座に再隔離されること
      await longPressBrandTrigger(page, true);
      await expect(secretCard).toBeVisible();
      await emitAppBridgeBackground(page);
      await expect(page.getByTestId("secret-mode-banner")).toHaveCount(0);
      await expect(secretCard).toHaveCount(0);
      await expect(bmSection).toContainText("5 件");
      await expect
        .poll(
          () =>
            page.getByTestId("cover-thumbnail-image").evaluateAll((images) => {
              const visibleImages = images.filter(
                (img): img is HTMLImageElement => {
                  if (!(img instanceof HTMLImageElement)) {
                    return false;
                  }
                  const rect = img.getBoundingClientRect();
                  return (
                    rect.width > 0 &&
                    rect.height > 0 &&
                    rect.bottom > 0 &&
                    rect.top < window.innerHeight
                  );
                },
              );
              return (
                visibleImages.length > 0 &&
                visibleImages.every(
                  (img) => img.complete && img.naturalWidth > 0,
                )
              );
            }),
          { timeout: 10_000 },
        )
        .toBe(true);

      // 診断ログにシークレット作品タイトル・ファイル名・しおりメモが一切露出していないこと
      const diagnosticReport = await copyDiagnosticsViaSettings(page);
      expect(diagnosticReport).not.toContain(secretSeriesTitle);
      expect(diagnosticReport).not.toContain(secretFileName);
      expect(diagnosticReport).not.toContain(secretSeededNote);
      expect(diagnosticReport).not.toContain(secretAddedNote);
    } finally {
      externalTracker.dispose();
    }

    expect(externalTracker.urls).toEqual([]);
    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });

  test("SCN-17 ④: Undo Jump 3経路(シークバー確定[/read/local+Drive]・しおり一覧・SCR-01しおりカード)・保持・上書き・0ms復元+拡大リセット・TR-06/離脱クリアを検証 (AC-RD-34)", async ({
    context,
    page,
  }) => {
    test.setTimeout(90_000);
    const pageErrors = trackPageErrors(page);
    const consoleErrors = trackConsoleErrors(page);
    const externalTracker = trackUnexpectedExternalRequests(page);

    const vol1Archive = buildSyntheticSevenPageArchive();
    const vol2Archive = buildSolidColorArchive([
      [255, 0, 255, 255],
      [40, 180, 120, 255],
      [80, 140, 240, 255],
    ]);

    await installDriveMediaRangeRoute(
      context,
      new Map([
        ["drive-v-undo-1", vol1Archive],
        ["drive-v-undo-2", vol2Archive],
      ]),
    );

    try {
      await page.setViewportSize({ width: 375, height: 667 });
      await page.goto("/");
      await waitForServicesReady(page);
      await resetTestDatabase(page);
      await signInMockGoogle(page);

      // 1. 経路① (/read/local) シークバー確定 + めくり/HUD/ズーム/パン維持 + 0ms復元 + 拡大リセット + 半裁ステップ復元
      const localCanvas = await openLocalArchive(
        page,
        buildFramedMixedSpreadAndSplitArchive(),
        "scn17-undo-local.cbz",
      );
      await installSlideOffsetObserver(page);

      // P.1 (0) -> シークバー確定で P.5 (4) へジャンプ
      await ensureHudOpen(page);
      await expect(page.getByTestId("reader-hud-undo-jump-row")).toHaveCount(0);
      await dragSeekbarToValue(page, 4, 6, "rtl");
      await expect(localCanvas).toHaveAttribute("data-rendered-page", "4");

      const undoRow = page.getByTestId("reader-hud-undo-jump-row");
      const seekRow = page.getByTestId("reader-hud-seek-row");
      const undoButton = page.getByTestId("reader-undo-jump-button");
      await expect(undoRow).toBeVisible();
      await expect(undoButton).toHaveText("↩ P.1 へ戻る");
      const undoRowBox = await undoRow.boundingBox();
      const seekRowBox = await seekRow.boundingBox();
      expect(undoRowBox).not.toBeNull();
      expect(seekRowBox).not.toBeNull();
      expect(undoRowBox!.y).toBeLessThan(seekRowBox!.y);

      // 通常の前後ページめくり・HUD開閉・ズーム/パン後も保持されること
      await ensureHudClosed(page);
      await page.keyboard.press("ArrowLeft");
      await expect(localCanvas).toHaveAttribute("data-rendered-page", "5");
      await page.keyboard.press("ArrowRight");
      await expect(localCanvas).toHaveAttribute("data-rendered-page", "4");

      await doubleTapCenterZoom2x(page, localCanvas);
      // ズーム中にパン移動
      const box = await getSurfaceBox(page);
      await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.5);
      await page.mouse.down();
      await page.mouse.move(
        box.x + box.width * 0.65,
        box.y + box.height * 0.6,
        {
          steps: 4,
        },
      );
      await page.mouse.up();
      await expect(localCanvas).toHaveAttribute("data-zoom", "2.00");

      // ズーム中のタップで HUD 開閉 → Undo ボタン維持確認
      await tapSurfaceRatio(page, 0.5, 0.5);
      await expect(page.getByTestId("reader-hud-top")).toBeVisible();
      await expect(undoButton).toHaveText("↩ P.1 へ戻る");

      // 1 タップで 0ms 原位置復元 (slideOffsetPx 変化なし) + 拡大解除 (zoom=1.00) + Undo 消去
      await resetSlideOffsetHistory(page);
      await undoButton.click();
      await expect(localCanvas).toHaveAttribute("data-rendered-page", "0");
      await expect(localCanvas).toHaveAttribute("data-zoom", "1.00");
      await expect(page.getByTestId("reader-zoom-reset-pill")).toHaveCount(0);
      await expect(undoRow).toHaveCount(0);
      expect((await readSlideOffsetHistory(page)).every((v) => v === 0)).toBe(
        true,
      );

      // 半裁 (7 (2/2) / 7) からのシークバー確定ジャンプでも Undo で splitHalfStep が復元されること
      await page.getByTestId("reader-shader-button").click();
      await page.getByTestId("reader-sheet-split-spread-toggle").click();
      await page.getByTestId("shader-sheet-close-button").click();
      await ensureHudOpen(page);
      await dragSeekbarToValue(page, 6, 6, "rtl");
      await expect(page.getByTestId("reader-page-indicator")).toHaveText(
        "7 (1/2) / 7",
      );
      await ensureHudClosed(page);
      await page.keyboard.press("ArrowLeft");
      await ensureHudOpen(page);
      await expect(page.getByTestId("reader-page-indicator")).toHaveText(
        "7 (2/2) / 7",
      );
      await dragSeekbarToValue(page, 1, 6, "rtl");
      await expect(page.getByTestId("reader-page-indicator")).toHaveText(
        "2 / 7",
      );
      await expect(undoButton).toHaveText("↩ P.7 へ戻る");
      await undoButton.click();
      await expect(page.getByTestId("reader-page-indicator")).toHaveText(
        "7 (2/2) / 7",
      );
      await expect(undoRow).toHaveCount(0);

      await page.getByTestId("reader-back-button").click();
      await expect(page).toHaveURL(/\/$/);

      // 2. Drive 巻での経路① (シークバー) / 経路② (しおり一覧) / 上書き / 経路③ (SCR-01 しおり起動) / TR-06・離脱クリア
      const base = 1_760_000_000_000;
      await seedIndexedDbCatalog(page, {
        roots: [
          makeRoot("root-undo", "UndoWing", {
            displayName: "復帰検証館",
            addedAt: base,
          }),
        ],
        series: [makeSeries("s-undo", "Undo検証作品", { lastReadAt: base })],
        volumes: [
          makeVolume("v-undo-1", "s-undo", "root-undo", 1, {
            driveFileId: "drive-v-undo-1",
            fileSize: vol1Archive.byteLength,
          }),
          makeVolume("v-undo-2", "s-undo", "root-undo", 2, {
            driveFileId: "drive-v-undo-2",
            fileSize: vol2Archive.byteLength,
          }),
        ],
        progress: [
          makeProgress("v-undo-1", "reading", {
            currentPageIndex: 1,
            totalPageCount: 7,
            lastReadAt: base,
          }),
        ],
        bookmarks: [
          makeBookmark("bm-u1", "v-undo-1", 5, "しおり6P", {
            updatedAt: base + 1_000,
          }),
          makeBookmark("bm-u2", "v-undo-1", 1, "しおり2P", {
            updatedAt: base + 500,
          }),
        ],
      });

      await page.reload();
      await waitForServicesReady(page);

      // SCR-02 から v-undo-1 (P.2 保存進捗) を開く
      await enterWingFromEntrance(page, "root-undo");
      await openDetailFromShelfTile(
        page,
        page.locator(
          '[data-testid="shelf-book-tile"][data-series-id="s-undo"]',
        ),
      );
      await expect(page).toHaveURL(/\/series\/s-undo$/);
      await page
        .locator(
          '[data-testid="series-volume-item"][data-volume-id="v-undo-1"]',
        )
        .getByTestId("open-volume-reader-button")
        .click();
      await expect(page).toHaveURL(/\/read\/volume\/v-undo-1$/);

      const driveCanvas = page.getByTestId("reader-canvas");
      await expect(driveCanvas).toHaveAttribute("data-rendered-page", "1");
      await expect(page.getByTestId("reader-loading")).toHaveCount(0);
      await installSlideOffsetObserver(page);

      // 経路① (Drive シークバー): P.2 (1) -> P.4 (3)
      await ensureHudOpen(page);
      await dragSeekbarToValue(page, 3, 6, "rtl");
      await expect(driveCanvas).toHaveAttribute("data-rendered-page", "3");
      await expect(undoButton).toHaveText("↩ P.2 へ戻る");

      // 通常めくり (P.4 -> P.5) 後も保持され、別ジャンプ (経路② ReaderBookmarkSheet P.5 -> P.6) で上書きされること
      await ensureHudClosed(page);
      await page.keyboard.press("ArrowLeft");
      await expect(driveCanvas).toHaveAttribute("data-rendered-page", "4");
      const p5CenterPixel = readPngCenterPixel(await driveCanvas.screenshot());

      await ensureHudOpen(page);
      await expect(undoButton).toHaveText("↩ P.2 へ戻る");
      await page.getByTestId("reader-bookmark-button").click();
      await expect(page.getByTestId("reader-bookmark-sheet")).toBeVisible();

      await page
        .locator(
          '[data-testid="reader-bookmark-item"][data-bookmark-id="bm-u1"]',
        )
        .getByTestId("reader-bookmark-jump-button")
        .click();
      await expect(page.getByTestId("reader-bookmark-sheet")).toHaveCount(0);
      await expect(driveCanvas).toHaveAttribute("data-rendered-page", "5");
      const p6CenterPixel = readPngCenterPixel(await driveCanvas.screenshot());
      expect(p6CenterPixel).not.toEqual(p5CenterPixel);

      // 上書き確認: P.5 からジャンプしたため ↩ P.5 へ戻る へ更新
      await ensureHudOpen(page);
      await expect(undoButton).toHaveText("↩ P.5 へ戻る");

      // 現在ページと同じしおり (P.6) をタップしてもシートが閉じるだけで Undo ターゲットは維持されること
      await page.getByTestId("reader-bookmark-button").click();
      await expect(page.getByTestId("reader-bookmark-sheet")).toBeVisible();
      await page
        .locator(
          '[data-testid="reader-bookmark-item"][data-bookmark-id="bm-u1"]',
        )
        .getByTestId("reader-bookmark-jump-button")
        .click();
      await expect(page.getByTestId("reader-bookmark-sheet")).toHaveCount(0);
      await ensureHudOpen(page);
      await expect(undoButton).toHaveText("↩ P.5 へ戻る");

      // 0ms 原位置復元 (P.6 -> P.5) ＆ 実ピクセル一致検証
      await resetSlideOffsetHistory(page);
      await undoButton.click();
      await expect(driveCanvas).toHaveAttribute("data-rendered-page", "4");
      await expect(undoRow).toHaveCount(0);
      expect((await readSlideOffsetHistory(page)).every((v) => v === 0)).toBe(
        true,
      );
      await ensureHudClosed(page);
      expect(readPngCenterPixel(await driveCanvas.screenshot())).toEqual(
        p5CenterPixel,
      );
      await ensureHudOpen(page);

      // TR-06 巻遷移時のクリア検証: P.5 -> P.3 (↩ P.5 へ戻る) の状態で次巻へ遷移
      await dragSeekbarToValue(page, 2, 6, "rtl");
      await expect(driveCanvas).toHaveAttribute("data-rendered-page", "2");
      await expect(undoButton).toHaveText("↩ P.5 へ戻る");
      await page.getByTestId("reader-hud-next-volume-button").click();
      await expect(page).toHaveURL(/\/read\/volume\/v-undo-2$/);
      await expect(driveCanvas).toHaveAttribute("data-rendered-page", "0");
      await ensureHudOpen(page);
      await expect(undoRow).toHaveCount(0);

      // TR-07 離脱 -> SCR-01 エントランスへ戻る
      await page.getByTestId("reader-back-button").click();
      await expect(page).toHaveURL(/\/series\/s-undo$/);
      await page.getByTestId("series-detail-back-button").click();
      await expect(page).toHaveURL(/\/$/);
      await page.getByTestId("header-entrance-button").click();
      await expect(page.getByTestId("library-entrance-view")).toBeVisible();

      // 経路③ (SCR-01 しおりカード直接起動): v-undo-1 の保存進捗 P.3 (2) ≠ bm-u1 P.6 (5)
      await page
        .locator(
          '[data-testid="library-bookmark-card"][data-bookmark-id="bm-u1"]',
        )
        .getByTestId("library-bookmark-open-button")
        .click();
      await expect(page).toHaveURL(/\/read\/volume\/v-undo-1$/);
      await expect(driveCanvas).toHaveAttribute("data-rendered-page", "5");
      await ensureHudOpen(page);
      await expect(undoButton).toHaveText("↩ P.3 へ戻る");

      // リーダー終了離脱時に Undo がクリアされること（再オープン時は出ない）
      await page.getByTestId("reader-back-button").click();
      await expect(page).toHaveURL(/\/$/);
      await expect(page.getByTestId("library-entrance-view")).toBeVisible();

      await page.getByTestId("library-quick-resume-bar").click();
      await expect(page).toHaveURL(/\/read\/volume\/v-undo-1$/);
      await expect(driveCanvas).toHaveAttribute("data-rendered-page", "5");
      await ensureHudOpen(page);
      await expect(undoRow).toHaveCount(0);

      // 保存進捗 (P.6) === 目標頁 (bm-u1 P.6) の SCR-01 しおり起動では Undo が出ないこと
      await page.getByTestId("reader-back-button").click();
      await expect(page).toHaveURL(/\/$/);
      await page
        .locator(
          '[data-testid="library-bookmark-card"][data-bookmark-id="bm-u1"]',
        )
        .getByTestId("library-bookmark-open-button")
        .click();
      await expect(page).toHaveURL(/\/read\/volume\/v-undo-1$/);
      await expect(driveCanvas).toHaveAttribute("data-rendered-page", "5");
      await ensureHudOpen(page);
      await expect(undoRow).toHaveCount(0);
    } finally {
      externalTracker.dispose();
    }

    expect(externalTracker.urls).toEqual([]);
    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });

  test("SCN-17 ⑤: L0折りたたみ状態で先頭しおりを削除した際、6件目（館ゲート・QuickResume外の別シリーズpending巻）が5枠目へ繰り上がりIntersectionObserver再走査で背景キューより先にviewport-high最優先抽出されること (R1-04, AC-BS-41)", async ({
    context,
    page,
  }) => {
    test.setTimeout(60_000);
    const pageErrors = trackPageErrors(page);
    const consoleErrors = trackConsoleErrors(page);
    const externalTracker = trackUnexpectedExternalRequests(page);

    const fivePageZip = buildSolidColorArchive([
      [220, 40, 40, 255],
      [40, 180, 60, 255],
      [40, 90, 220, 255],
      [220, 180, 40, 255],
      [180, 40, 200, 255],
    ]);

    const routeController = await installDriveMediaRangeRoute(
      context,
      new Map([
        ["drive-v-r104-bg1", fivePageZip],
        ["drive-v-r104-bg2", fivePageZip],
        ["drive-v-r104-bg3", fivePageZip],
        ["drive-v-r104-bg4", fivePageZip],
        ["drive-v-r104-bg5", fivePageZip],
        ["drive-v-r104-6th", fivePageZip],
      ]),
    );

    try {
      await page.setViewportSize({ width: 768, height: 1024 });
      await page.goto("/");
      await waitForServicesReady(page);
      await resetTestDatabase(page);
      await signInMockGoogle(page);

      const base = 1_760_000_000_000;
      await seedIndexedDbCatalog(page, {
        roots: [
          makeRoot("root-r104", "R104Wing", {
            displayName: "繰り上がり検証館",
            isSecret: 0,
            addedAt: base + 1_000,
          }),
        ],
        series: [
          makeSeries("s-r104-1", "一位作品", { lastReadAt: base + 90_000 }),
          makeSeries("s-r104-2", "二位作品", { lastReadAt: base + 80_000 }),
          makeSeries("s-r104-3", "三位作品", { lastReadAt: base + 70_000 }),
          makeSeries("s-r104-bg1", "背景候補一", {
            lastReadAt: base + 60_000,
          }),
          makeSeries("s-r104-bg2", "背景候補二", {
            lastReadAt: base + 50_000,
          }),
          makeSeries("s-r104-bg3", "背景候補三", {
            lastReadAt: base + 40_000,
          }),
          makeSeries("s-r104-bg4", "背景候補四", {
            lastReadAt: base + 30_000,
          }),
          makeSeries("s-r104-bg5", "背景候補五", {
            lastReadAt: base + 20_000,
          }),
          makeSeries("s-r104-6th", "六番目しおり作品", {
            lastReadAt: base + 10_000,
          }),
          makeSeries("s-r104-7th", "七番目しおり作品", {
            lastReadAt: base + 5_000,
          }),
        ],
        volumes: [
          makeVolume("v-r104-1", "s-r104-1", "root-r104", 1, {
            coverStatus: "ready",
          }),
          makeVolume("v-r104-2", "s-r104-2", "root-r104", 1, {
            coverStatus: "ready",
          }),
          makeVolume("v-r104-3", "s-r104-3", "root-r104", 1, {
            coverStatus: "ready",
          }),
          makeVolume("v-r104-bg1", "s-r104-bg1", "root-r104", 1, {
            driveFileId: "drive-v-r104-bg1",
            fileSize: fivePageZip.byteLength,
            coverStatus: "pending",
            coverUpdatedAt: null,
            updatedAt: base + 100,
          }),
          makeVolume("v-r104-bg2", "s-r104-bg2", "root-r104", 1, {
            driveFileId: "drive-v-r104-bg2",
            fileSize: fivePageZip.byteLength,
            coverStatus: "pending",
            coverUpdatedAt: null,
            updatedAt: base + 200,
          }),
          makeVolume("v-r104-bg3", "s-r104-bg3", "root-r104", 1, {
            driveFileId: "drive-v-r104-bg3",
            fileSize: fivePageZip.byteLength,
            coverStatus: "pending",
            coverUpdatedAt: null,
            updatedAt: base + 300,
          }),
          makeVolume("v-r104-bg4", "s-r104-bg4", "root-r104", 1, {
            driveFileId: "drive-v-r104-bg4",
            fileSize: fivePageZip.byteLength,
            coverStatus: "pending",
            coverUpdatedAt: null,
            updatedAt: base + 340,
          }),
          makeVolume("v-r104-bg5", "s-r104-bg5", "root-r104", 1, {
            driveFileId: "drive-v-r104-bg5",
            fileSize: fivePageZip.byteLength,
            coverStatus: "pending",
            coverUpdatedAt: null,
            updatedAt: base + 360,
          }),
          makeVolume("v-r104-6th", "s-r104-6th", "root-r104", 1, {
            driveFileId: "drive-v-r104-6th",
            fileSize: fivePageZip.byteLength,
            coverStatus: "pending",
            coverUpdatedAt: null,
            updatedAt: base + 400,
          }),
          makeVolume("v-r104-7th", "s-r104-7th", "root-r104", 1, {
            coverStatus: "ready",
          }),
        ],
        progress: [
          makeProgress("v-r104-1", "reading", {
            currentPageIndex: 1,
            totalPageCount: 5,
            lastReadAt: base + 90_000,
          }),
          makeProgress("v-r104-2", "completed", {
            currentPageIndex: 4,
            totalPageCount: 5,
            lastReadAt: base + 80_000,
          }),
          makeProgress("v-r104-3", "completed", {
            currentPageIndex: 4,
            totalPageCount: 5,
            lastReadAt: base + 70_000,
          }),
        ],
        bookmarks: [
          makeBookmark("bm-r1", "v-r104-1", 0, "先頭しおり", {
            updatedAt: base + 50_000,
          }),
          makeBookmark("bm-r2", "v-r104-1", 1, "2番目しおり", {
            updatedAt: base + 40_000,
          }),
          makeBookmark("bm-r3", "v-r104-2", 0, "3番目しおり", {
            updatedAt: base + 30_000,
          }),
          makeBookmark("bm-r4", "v-r104-2", 1, "4番目しおり", {
            updatedAt: base + 20_000,
          }),
          makeBookmark("bm-r5", "v-r104-3", 0, "5番目しおり", {
            updatedAt: base + 10_000,
          }),
          makeBookmark("bm-r6", "v-r104-6th", 0, "6番目繰り上がり", {
            updatedAt: base + 5_000,
          }),
          makeBookmark("bm-r7", "v-r104-7th", 0, "7番目待機", {
            updatedAt: base + 1_000,
          }),
        ],
      });

      await page.reload();
      await waitForServicesReady(page);

      const bmSection = page.getByTestId("library-bookmark-section");
      const quickResume = page.getByTestId("library-quick-resume-bar");
      const expandToggle = page.getByTestId("library-bookmark-toggle-expand");
      await expect(bmSection).toBeVisible();
      await expect(bmSection).toContainText("7 件");
      await expect(expandToggle).toHaveText("すべてのしおりを表示（他 2 件）");
      await expect(quickResume).toContainText("一位作品");

      const readVisibleBookmarkIds = async () =>
        page
          .getByTestId("library-bookmark-card")
          .evaluateAll((nodes) =>
            nodes.map((node) => node.getAttribute("data-bookmark-id") ?? ""),
          );

      expect(await readVisibleBookmarkIds()).toEqual([
        "bm-r1",
        "bm-r2",
        "bm-r3",
        "bm-r4",
        "bm-r5",
      ]);

      // 初期折りたたみ状態の L0 DOM には pending 巻が存在しない（館ゲート top3・QuickResume とも別巻のため）
      await expect(page.locator("[data-cover-volume-id]")).toHaveCount(0);

      // 最大並列 3 スロットすべて（背景キュー先頭 3 冊 v-r104-bg1 / bg2 / bg3）を Route ゲートで保持した状態で自動抽出を開始
      const holdBg1 = routeController.holdFileOnce("drive-v-r104-bg1");
      const holdBg2 = routeController.holdFileOnce("drive-v-r104-bg2");
      const holdBg3 = routeController.holdFileOnce("drive-v-r104-bg3");
      await setCoverExtractionAutoRun(page, true);
      await Promise.all([holdBg1.arrived, holdBg2.arrived, holdBg3.arrived]);

      // 待機キュー先頭の次候補 v-r104-bg4 を事前にゲート保持し、6件目が後続背景キューより先に完了することを決定論的に証明
      const holdBg4 = routeController.holdFileOnce("drive-v-r104-bg4");

      // 折りたたみ状態のまま先頭しおり bm-r1 を削除 -> bm-r6 (v-r104-6th) が 5 枠目へ繰り上がる
      await page
        .locator(
          '[data-testid="library-bookmark-card"][data-bookmark-id="bm-r1"]',
        )
        .getByTestId("library-bookmark-delete-button")
        .click();

      await expect(bmSection).toContainText("6 件");
      await expect(expandToggle).toHaveText("すべてのしおりを表示（他 1 件）");
      expect(await readVisibleBookmarkIds()).toEqual([
        "bm-r2",
        "bm-r3",
        "bm-r4",
        "bm-r5",
        "bm-r6",
      ]);

      const bm6Card = page.locator(
        '[data-testid="library-bookmark-card"][data-bookmark-id="bm-r6"]',
      );
      await expect(bm6Card).toBeVisible();
      await expect(
        bm6Card.locator('[data-cover-volume-id="v-r104-6th"]'),
      ).toBeAttached();

      // DOM 更新後の IntersectionObserver 再走査フレームを確定させてから 1 スロットのみ (v-r104-bg1) 解放
      await page.evaluate(
        () =>
          new Promise<void>((resolve) => {
            requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
          }),
      );
      holdBg1.release();

      // bg2/bg3/bg4 を遮断したまま、v-r104-6th が viewport-high 最優先で blob: 抽出完了すること
      await expect(
        bm6Card.getByTestId("cover-thumbnail-image"),
      ).toHaveAttribute("src", /^blob:/, { timeout: 15_000 });
      expect((await readVolumeFromIdb(page, "v-r104-6th"))?.coverStatus).toBe(
        "ready",
      );
      expect((await readVolumeFromIdb(page, "v-r104-6th"))?.updatedAt).toBe(
        base + 400,
      );
      expect((await readVolumeFromIdb(page, "v-r104-bg4"))?.coverStatus).toBe(
        "pending",
      );
      expect((await readVolumeFromIdb(page, "v-r104-bg5"))?.coverStatus).toBe(
        "pending",
      );

      // 背景キューの次順 v-r104-bg4 到達を確認してから残りゲートを解放し、全件完了を確認
      await holdBg4.arrived;
      holdBg2.release();
      holdBg3.release();
      holdBg4.release();

      await expect
        .poll(
          () =>
            page.evaluate(
              () =>
                window.__exLibrisServices?.coverExtractionScheduler?.getSnapshot()
                  .pendingCount ?? -1,
            ),
          { timeout: 15_000 },
        )
        .toBe(0);

      const firstArrivedOrder: string[] = [];
      for (const fileId of routeController.arrivedFileIds) {
        if (!firstArrivedOrder.includes(fileId)) {
          firstArrivedOrder.push(fileId);
        }
      }
      expect(firstArrivedOrder).toEqual([
        "drive-v-r104-bg1",
        "drive-v-r104-bg2",
        "drive-v-r104-bg3",
        "drive-v-r104-6th",
        "drive-v-r104-bg4",
        "drive-v-r104-bg5",
      ]);
    } finally {
      routeController.releaseAllHolds();
      await setCoverExtractionAutoRun(page, false).catch(() => {});
      externalTracker.dispose();
    }

    expect(externalTracker.urls).toEqual([]);
    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });
});
