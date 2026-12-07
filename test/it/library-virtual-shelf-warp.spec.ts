import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import type { MockAppBridge } from "../../src/bridges/app/mockAppBridge";
import type {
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
  resetTestDatabase,
  trackPageErrors,
  waitForServicesReady,
} from "./helpers";

interface SeedCatalogPayload {
  readonly roots: readonly DriveSyncRootRecord[];
  readonly series: readonly SeriesRecord[];
  readonly volumes: readonly VolumeRecord[];
  readonly progress?: readonly ReadingProgressRecord[];
  readonly collections?: readonly CollectionRecord[];
  readonly seriesCollections?: readonly SeriesCollectionRecord[];
}

interface ObjectUrlMetricsSnapshot {
  readonly createdCount: number;
  readonly revokedCount: number;
  readonly activeCount: number;
  readonly peakActiveCount: number;
}

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Authorization, Range",
  "Access-Control-Expose-Headers":
    "Content-Range, Content-Length, Accept-Ranges",
};

/** 最小 1×1 VP8L ロスレス WebP バイナリ（ブラウザで正常デコード可能） */
const MINIMAL_WEBP_BYTES = [
  0x52, 0x49, 0x46, 0x46, 0x1a, 0x00, 0x00, 0x00, 0x57, 0x45, 0x42, 0x50, 0x56,
  0x50, 0x38, 0x4c, 0x0d, 0x00, 0x00, 0x00, 0x2f, 0x00, 0x00, 0x00, 0x10, 0x07,
  0x10, 0x11, 0x11, 0x88, 0x88, 0xfe, 0x07, 0x00,
];

function trackConsoleErrors(page: Page): string[] {
  const errors: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error") {
      errors.push(msg.text());
    }
  });
  return errors;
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
  readStatus: "unread" | "reading" | "completed",
  overrides: Partial<ReadingProgressRecord> = {},
): ReadingProgressRecord {
  const now = 1_760_000_000_000;
  return {
    targetKey: `vol:${volumeId}`,
    volumeId,
    currentPageIndex: readStatus === "completed" ? 9 : 1,
    totalPageCount: 10,
    readStatus,
    spreadPageOffset: 0,
    lastReadAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function makeCollection(
  id: string,
  name: string,
  sortOrder: number,
  overrides: Partial<CollectionRecord> = {},
): CollectionRecord {
  const now = 1_760_000_000_000;
  return {
    id,
    name,
    kind: "manual",
    smartFilterJson: null,
    sortOrder,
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
            "collections",
            "seriesCollections",
          ],
          "readwrite",
        );
        const rootsStore = tx.objectStore("driveSyncRoots");
        const seriesStore = tx.objectStore("series");
        const volumesStore = tx.objectStore("volumes");
        const progressStore = tx.objectStore("readingProgress");
        const collectionsStore = tx.objectStore("collections");
        const membershipsStore = tx.objectStore("seriesCollections");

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
        for (const c of seed.collections ?? []) {
          collectionsStore.put(c);
        }
        for (const m of seed.seriesCollections ?? []) {
          membershipsStore.put(m);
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

async function triggerHardwareBack(page: Page): Promise<number> {
  return page.evaluate(async () => {
    const bridge = window.__exLibrisServices?.appBridge as
      MockAppBridge | undefined;
    if (!bridge) {
      throw new Error("MockAppBridge is not available");
    }
    await bridge.triggerBackButton();
    return bridge.getMinimizeAppCallCount();
  });
}

async function readFirstTierGridInfo(
  page: Page,
): Promise<{ readonly columns: number; readonly tileCount: number }> {
  return page.evaluate(() => {
    const firstTier = document.querySelector<HTMLElement>(
      '[data-testid="shelf-tier"]',
    );
    if (!firstTier) {
      return { columns: 0, tileCount: 0 };
    }
    const grid = firstTier.firstElementChild as HTMLElement | null;
    const rawCols = grid ? getComputedStyle(grid).gridTemplateColumns : "";
    const columns =
      rawCols.trim().length > 0 ? rawCols.trim().split(/\s+/).length : 0;
    const tileCount = firstTier.querySelectorAll(
      '[data-testid="shelf-book-tile"]',
    ).length;
    return { columns, tileCount };
  });
}

test.describe("SCN-12: 木製棚板平置き＆レスポンシブ列数・本引き抜きプレビュー・検索「棚へ →」ワープ・HO-15 5,000冊仮想化ベンチマーク", () => {
  test("(1) 木製棚板平置き・レスポンシブ列数（375px 3列 / 768px 4列）・本引き抜きプレビュー＆優先度2戻る・TR-02b/TR-01往復スクロール復元", async ({
    page,
    context,
  }) => {
    const pageErrors = trackPageErrors(page);
    const consoleErrors = trackConsoleErrors(page);
    await page.setViewportSize({ width: 375, height: 667 });
    await page.emulateMedia({ reducedMotion: "reduce" });

    const archiveBytes = buildSyntheticThreePageArchive();
    await installDriveMediaRangeRoute(
      context,
      new Map([["drive-v-shelf-05-1", archiveBytes]]),
    );

    await page.goto("/");
    await waitForServicesReady(page);
    await resetTestDatabase(page);
    await signInMockGoogle(page);

    const now = 1_760_000_000_000;
    const seriesList: SeriesRecord[] = [
      makeSeries("s-shelf-01", "完走ファンタジー戦記", {
        titleReading: "かんそうふぁんたじーせんき",
        authors: ["完走作家"],
        tags: ["ファンタジー"],
        lastReadAt: now + 20_000,
      }),
      makeSeries("s-shelf-02", "連載アドベンチャー紀行", {
        titleReading: "れんさいあどべんちゃーきこう",
        authors: ["冒険作家A", "作画担当B"],
        tags: ["ファンタジー", "冒険", "バトル", "第4タグ"],
        lastReadAt: now + 19_000,
      }),
    ];
    const volumeList: VolumeRecord[] = [
      makeVolume("v-shelf-01-1", "s-shelf-01", "root-shelf", 1),
      makeVolume("v-shelf-01-2", "s-shelf-01", "root-shelf", 2),
      makeVolume("v-shelf-01-3", "s-shelf-01", "root-shelf", 3),
      makeVolume("v-shelf-02-1", "s-shelf-02", "root-shelf", 1),
      makeVolume("v-shelf-02-2", "s-shelf-02", "root-shelf", 2),
    ];
    const progressList: ReadingProgressRecord[] = [
      makeProgress("v-shelf-01-1", "completed"),
      makeProgress("v-shelf-01-2", "completed"),
      makeProgress("v-shelf-01-3", "completed"),
      makeProgress("v-shelf-02-1", "reading", {
        currentPageIndex: 1,
        totalPageCount: 4,
      }),
    ];

    for (let i = 3; i <= 12; i += 1) {
      const padded = String(i).padStart(2, "0");
      const seriesId = `s-shelf-${padded}`;
      const volumeId = `v-shelf-${padded}-1`;
      seriesList.push(
        makeSeries(seriesId, `木製棚板作品 ${padded}`, {
          titleReading: `もくせいたないたさくひん ${padded}`,
          authors: [`作家${padded}`],
          tags: ["ファンタジー"],
          lastReadAt: now + (20 - i) * 1_000,
        }),
      );
      volumeList.push(
        makeVolume(volumeId, seriesId, "root-shelf", 1, {
          ...(i === 5
            ? {
                driveFileId: "drive-v-shelf-05-1",
                fileSize: archiveBytes.byteLength,
              }
            : {}),
        }),
      );
    }

    await seedIndexedDbCatalog(page, {
      roots: [
        makeRoot("root-shelf", "ShelfWing", {
          displayName: "木製書庫",
          iconPreset: "manga",
          themePreset: "amber",
        }),
      ],
      series: seriesList,
      volumes: volumeList,
      progress: progressList,
    });

    await page.reload();
    await waitForServicesReady(page);
    await enterWingFromEntrance(page, "root-shelf");

    // 1. スマホ縦 375×667：木製棚板 .shelf-plank 付き 3 列描画と平置き表紙タイル要素を検証
    await expect(page.getByTestId("virtual-book-shelf")).toBeVisible();
    await expect
      .poll(() => readFirstTierGridInfo(page))
      .toEqual({
        columns: 3,
        tileCount: 3,
      });
    const plankCount375 = await page
      .locator('[data-testid="virtual-book-shelf"] .shelf-plank')
      .count();
    expect(plankCount375).toBeGreaterThanOrEqual(2);

    // 完走タイル (s-shelf-01): 全3巻・済・タイトル・100% 進捗バー
    const completedTile = page.locator(
      '[data-testid="shelf-book-tile"][data-series-id="s-shelf-01"]',
    );
    await expect(
      completedTile.getByTestId("shelf-book-volume-count"),
    ).toHaveText("全3巻");
    await expect(
      completedTile.getByTestId("shelf-book-completed-badge"),
    ).toHaveText("済");
    await expect(completedTile).toContainText("完走ファンタジー戦記");
    await expect(
      completedTile.getByTestId("shelf-book-progress-fill"),
    ).toHaveAttribute("style", /width:\s*100%/);

    // 読書中タイル (s-shelf-02): 全2巻・済なし・50% 進捗バー
    const readingTile = page.locator(
      '[data-testid="shelf-book-tile"][data-series-id="s-shelf-02"]',
    );
    await expect(readingTile.getByTestId("shelf-book-volume-count")).toHaveText(
      "全2巻",
    );
    await expect(
      readingTile.getByTestId("shelf-book-completed-badge"),
    ).toHaveCount(0);
    await expect(
      readingTile.getByTestId("shelf-book-progress-fill"),
    ).toHaveAttribute("style", /width:\s*50%/);

    // 未読タイル (s-shelf-03): 全1巻・済なし・進捗バーなし
    const unreadTile = page.locator(
      '[data-testid="shelf-book-tile"][data-series-id="s-shelf-03"]',
    );
    await expect(unreadTile.getByTestId("shelf-book-volume-count")).toHaveText(
      "全1巻",
    );
    await expect(
      unreadTile.getByTestId("shelf-book-completed-badge"),
    ).toHaveCount(0);
    await expect(unreadTile.getByTestId("shelf-book-progress-bar")).toHaveCount(
      0,
    );

    // 2. タブレット縦 768×1024：ResizeObserver 連動で 4 列へ自動切替・最下段マーカー表示
    await page.setViewportSize({ width: 768, height: 1024 });
    await expect
      .poll(() => readFirstTierGridInfo(page))
      .toEqual({
        columns: 4,
        tileCount: 4,
      });
    await expect(page.getByTestId("shelf-bottom-marker")).toHaveText(
      "— 棚の最下段 —",
    );

    // 375×667 へ戻してプレビュー・スクロール復元を検証
    await page.setViewportSize({ width: 375, height: 667 });
    await expect
      .poll(() => readFirstTierGridInfo(page))
      .toEqual({
        columns: 3,
        tileCount: 3,
      });

    // 3. タイルタップで BookPulloutPreviewModal 起動・背面 inert・3 経路閉鎖＆トリガータイルフォーカス復帰
    const mainContent = page.getByTestId("bookshelf-main-content");
    const previewModal = page.getByTestId("book-pullout-preview-modal");

    // (a) Escape 閉鎖
    await readingTile.click();
    await expect(previewModal).toBeVisible();
    await expect(previewModal).toHaveAttribute("data-series-id", "s-shelf-02");
    await expect(mainContent).toHaveAttribute("inert", "");
    await expect(
      page.getByTestId("book-pullout-preview-meta-header"),
    ).toContainText("木製書庫");
    await expect(
      page.getByTestId("book-pullout-preview-meta-header"),
    ).toContainText("#ファンタジー");
    await expect(
      page.getByTestId("book-pullout-preview-meta-header"),
    ).toContainText("#冒険");
    await expect(
      page.getByTestId("book-pullout-preview-meta-header"),
    ).toContainText("#バトル");
    await expect(
      page.getByTestId("book-pullout-preview-meta-header"),
    ).not.toContainText("#第4タグ");
    await expect(page.getByTestId("book-pullout-preview-title")).toHaveText(
      "連載アドベンチャー紀行",
    );
    await expect(page.getByTestId("book-pullout-preview-authors")).toHaveText(
      "冒険作家A / 作画担当B",
    );
    const previewBadges = page.getByTestId("book-pullout-preview-badges");
    await expect(previewBadges.locator(":scope > span").nth(0)).toHaveText(
      "全 2 巻",
    );
    await expect(previewBadges.locator(":scope > span").nth(1)).toHaveText(
      "読書中 (0/2巻・第1巻 50%)",
    );
    await expect(previewBadges).toHaveText("全 2 巻読書中 (0/2巻・第1巻 50%)");
    await expect(
      page.getByTestId("book-pullout-preview-quick-read"),
    ).toHaveText("▶ 続きを読む (第1巻)");

    await page.keyboard.press("Escape");
    await expect(previewModal).toHaveCount(0);
    await expect(mainContent).not.toHaveAttribute("inert", "");
    await expect(readingTile).toBeFocused();

    // (b) バックドロップクリック閉鎖
    await readingTile.click();
    await expect(previewModal).toBeVisible();
    await page
      .getByTestId("book-pullout-preview-backdrop")
      .click({ position: { x: 8, y: 8 } });
    await expect(previewModal).toHaveCount(0);
    await expect(readingTile).toBeFocused();

    // (c) Android ハードウェア戻る優先度 2 閉鎖（画面遷移・最小化せずモーダルのみ閉じる）
    await readingTile.click();
    await expect(previewModal).toBeVisible();
    expect(await triggerHardwareBack(page)).toBe(0);
    await expect(previewModal).toHaveCount(0);
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByTestId("library-kinetic-stage")).toBeVisible();
    await expect(readingTile).toBeFocused();

    // 4. 棚内スクロール後、プレビューから TR-02b（クイック起動）および TR-01（詳細）往復で popstate 含むプレビュー閉鎖＆深部スクロール復元
    const shelfScroll = page.getByTestId("library-active-shelf-scroll");
    const targetScrollTop = await shelfScroll.evaluate((el) => {
      const maxScroll = Math.max(0, el.scrollHeight - el.clientHeight);
      const next = Math.min(200, maxScroll);
      el.scrollTop = next;
      el.dispatchEvent(new Event("scroll", { bubbles: false }));
      return next;
    });
    expect(targetScrollTop).toBeGreaterThan(80);

    const tile05 = page.locator(
      '[data-testid="shelf-book-tile"][data-series-id="s-shelf-05"]',
    );
    await expect(tile05).toBeVisible();

    // TR-02b → popstate (goBack -> goForward -> goBack) 往復
    await tile05.dispatchEvent("click");
    await expect(previewModal).toBeVisible();
    await page.getByTestId("book-pullout-preview-quick-read").click();
    await expect(page).toHaveURL(/\/read\/volume\/v-shelf-05-1$/);
    await expect(page.getByTestId("reader-canvas")).toHaveAttribute(
      "data-rendered-page",
      "0",
      { timeout: 15_000 },
    );
    await page.goBack();
    await expect(page).toHaveURL(/\/$/);
    await expect(previewModal).toHaveCount(0);
    await expect
      .poll(async () => shelfScroll.evaluate((el) => Math.round(el.scrollTop)))
      .toBeGreaterThanOrEqual(targetScrollTop - 15);

    await page.goForward();
    await expect(page).toHaveURL(/\/read\/volume\/v-shelf-05-1$/);
    await expect(page.getByTestId("reader-canvas")).toHaveAttribute(
      "data-rendered-page",
      "0",
      { timeout: 15_000 },
    );
    await page.goBack();
    await expect(page).toHaveURL(/\/$/);
    await expect(previewModal).toHaveCount(0);
    await expect
      .poll(async () => shelfScroll.evaluate((el) => Math.round(el.scrollTop)))
      .toBeGreaterThanOrEqual(targetScrollTop - 15);

    // TR-01 → popstate (goBack -> goForward -> goBack) 往復
    await tile05.dispatchEvent("click");
    await expect(previewModal).toBeVisible();
    await page.getByTestId("book-pullout-preview-open-detail").click();
    await expect(page).toHaveURL(/\/series\/s-shelf-05$/);
    await page.goBack();
    await expect(page).toHaveURL(/\/$/);
    await expect(previewModal).toHaveCount(0);
    await expect
      .poll(async () => shelfScroll.evaluate((el) => Math.round(el.scrollTop)))
      .toBeGreaterThanOrEqual(targetScrollTop - 15);

    await page.goForward();
    await expect(page).toHaveURL(/\/series\/s-shelf-05$/);
    await page.goBack();
    await expect(page).toHaveURL(/\/$/);
    await expect(previewModal).toHaveCount(0);
    await expect
      .poll(async () => shelfScroll.evaluate((el) => Math.round(el.scrollTop)))
      .toBeGreaterThanOrEqual(targetScrollTop - 15);

    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });

  test("(2) 検索ダイアログからの「棚へ →」ワープ（タグ一致・先頭タグ・タグ未設定五十音・2館跨ぎ）＆決定論ハイライト解除・スマート棚編集時非表示", async ({
    page,
  }) => {
    const pageErrors = trackPageErrors(page);
    const consoleErrors = trackConsoleErrors(page);
    await page.setViewportSize({ width: 375, height: 667 });
    await page.emulateMedia({ reducedMotion: "reduce" });

    await page.goto("/");
    await waitForServicesReady(page);
    await resetTestDatabase(page);

    const now = 1_760_000_000_000;
    const seriesList: SeriesRecord[] = [];
    const volumeList: VolumeRecord[] = [];

    // SF 棚を深部スクロール可能にするため 15 作品を先頭に配置（lastReadDesc で上位）
    for (let i = 1; i <= 15; i += 1) {
      const padded = String(i).padStart(2, "0");
      const seriesId = `s-sf-pad-${padded}`;
      seriesList.push(
        makeSeries(seriesId, `SFダミー作品 ${padded}`, {
          titleReading: `えすえふだみーさくひん ${padded}`,
          tags: ["SF"],
          lastReadAt: now + (100 - i) * 1_000,
        }),
      );
      volumeList.push(
        makeVolume(`v-sf-pad-${padded}`, seriesId, "root-main", 1),
      );
    }

    // 複数タグ作品（lastReadAt を低くして SF 棚の末尾付近へ配置 → 自動スクロール検証）
    seriesList.push(
      makeSeries("s-warp-multi", "蒼穹の戦記", {
        titleReading: "そうきゅうのせんき",
        tags: ["アクション", "SF"],
        lastReadAt: now + 1_000,
      }),
    );
    volumeList.push(makeVolume("v-warp-multi", "s-warp-multi", "root-main", 1));

    // タグ未設定作品（か行）
    seriesList.push(
      makeSeries("s-warp-untagged", "カゼノタビ", {
        titleReading: "かぜのたび",
        tags: [],
        lastReadAt: now + 2_000,
      }),
    );
    volumeList.push(
      makeVolume("v-warp-untagged", "s-warp-untagged", "root-main", 1),
    );

    // 別館作品
    seriesList.push(
      makeSeries("s-warp-annex", "銀河の果て", {
        titleReading: "ぎんがのはて",
        tags: ["ミステリー"],
        lastReadAt: now + 3_000,
      }),
    );
    volumeList.push(
      makeVolume("v-warp-annex", "s-warp-annex", "root-annex", 1),
    );

    await seedIndexedDbCatalog(page, {
      roots: [
        makeRoot("root-main", "MainWing", {
          displayName: "マンガ館",
          iconPreset: "manga",
          themePreset: "amber",
          addedAt: now + 1_000,
        }),
        makeRoot("root-annex", "AnnexWing", {
          displayName: "別館ノベル",
          iconPreset: "novel",
          themePreset: "sapphire",
          addedAt: now + 2_000,
        }),
      ],
      series: seriesList,
      volumes: volumeList,
      collections: [
        makeCollection("col-smart-edit", "スマート編集確認棚", 0, {
          kind: "smart",
          smartFilterJson: JSON.stringify({
            version: 1,
            criteria: {
              query: "蒼穹",
              readStatus: "all",
              tags: [],
              rootFolderId: null,
            },
          }),
        }),
      ],
    });

    await page.reload();
    await waitForServicesReady(page);

    const stage = page.getByTestId("library-kinetic-stage");
    const breadcrumb = page.getByTestId("library-breadcrumb-bar");
    const searchModal = page.getByTestId("bookshelf-search-modal");
    const searchInput = page.getByTestId("bookshelf-search-input");

    // 1. L0 エントランスから 🔍 検索起動 → 配架ロケーション表示 ＆ 375px 3 ボタン折り返し安全確認
    await page.getByTestId("header-search-button").click();
    await expect(searchModal).toBeVisible();

    const annexRow = page.locator(
      '[data-testid="bookshelf-search-result-item"][data-series-id="s-warp-annex"]',
    );
    await expect(
      annexRow.getByTestId("bookshelf-search-result-location"),
    ).toHaveText("📖 別館ノベル › ジャンル書架 › ミステリー");

    // 375px 幅でアクション 3 ボタンがモーダル内へ収まること（右端はみ出しゼロ）
    const buttonsFitInModal = await page.evaluate(() => {
      const modal = document.querySelector<HTMLElement>(
        '[data-testid="bookshelf-search-modal"]',
      );
      const row = document.querySelector<HTMLElement>(
        '[data-testid="bookshelf-search-result-item"][data-series-id="s-warp-annex"]',
      );
      if (!modal || !row) {
        return false;
      }
      const modalRect = modal.getBoundingClientRect();
      const buttons = row.querySelectorAll("button");
      if (buttons.length !== 3) {
        return false;
      }
      return Array.from(buttons).every((btn) => {
        const rect = btn.getBoundingClientRect();
        return rect.left >= modalRect.left && rect.right <= modalRect.right + 1;
      });
    });
    expect(buttonsFitInModal).toBe(true);

    // 2. パターン①：タグ検索一致時（#SF 選択）→ 作品先頭タグ(アクション)ではなく一致タグ L2 genre:SF へワープ＆深部自動スクロール
    await page
      .locator('[data-testid="bookshelf-search-tag-chip"][data-tag="SF"]')
      .click();
    const multiTagRow = page.locator(
      '[data-testid="bookshelf-search-result-item"][data-series-id="s-warp-multi"]',
    );
    await expect(
      multiTagRow.getByTestId("bookshelf-search-result-location"),
    ).toHaveText("📚 マンガ館 › ジャンル書架 › SF");
    await multiTagRow.getByTestId("bookshelf-search-warp-shelf").click();

    await expect(searchModal).toHaveCount(0);
    await expect(stage).toHaveAttribute("data-layer-depth", "2");
    await expect(stage).toHaveAttribute("data-active-stack-id", "genre:SF");
    await expect(breadcrumb).toContainText("マンガ館");
    await expect(breadcrumb).toContainText("SF");
    await expect(page.getByTestId("bookshelf-wing-status-strip")).toHaveCount(
      0,
    );

    const multiTile = page.locator(
      '[data-testid="shelf-book-tile"][data-series-id="s-warp-multi"]',
    );
    await expect(multiTile).toBeVisible();
    await expect(multiTile).toHaveAttribute("data-warp-highlighted", "true");
    await expect(multiTile).toBeFocused();
    const sfScrollTop = await page
      .getByTestId("library-active-shelf-scroll")
      .evaluate((el) => Math.round(el.scrollTop));
    expect(sfScrollTop).toBeGreaterThan(0);

    // 決定論ハイライト解除（次操作：作品タップでプレビュー起動時に解除）
    await multiTile.click();
    await expect(page.getByTestId("book-pullout-preview-modal")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("book-pullout-preview-modal")).toHaveCount(0);
    await expect(multiTile).not.toHaveAttribute(
      "data-warp-highlighted",
      "true",
    );

    // 3. 館内でフィルタを適用した状態から 🔍 を再起動し、パターン②：通常キーワード検索（先頭タグ アクション）ワープで appliedFilter がクリアされること
    await page.getByTestId("header-search-button").click();
    await searchInput.fill("蒼穹");
    await page.getByTestId("bookshelf-search-apply-button").click();
    await expect(page.getByTestId("bookshelf-wing-status-strip")).toBeVisible();

    await page.getByTestId("header-search-button").click();
    await expect(searchModal).toBeVisible();
    await expect(
      multiTagRow.getByTestId("bookshelf-search-result-location"),
    ).toHaveText("📚 マンガ館 › ジャンル書架 › アクション");
    await multiTagRow.getByTestId("bookshelf-search-warp-shelf").click();

    await expect(searchModal).toHaveCount(0);
    await expect(page.getByTestId("bookshelf-wing-status-strip")).toHaveCount(
      0,
    );
    await expect(stage).toHaveAttribute("data-layer-depth", "2");
    await expect(stage).toHaveAttribute(
      "data-active-stack-id",
      "genre:アクション",
    );
    await expect(multiTile).toHaveAttribute("data-warp-highlighted", "true");
    await expect(multiTile).toBeFocused();

    // 決定論ハイライト解除（次操作：階層浮上→再ダイブで解除されていること）
    await page.getByTestId("breadcrumb-up-level-button").click();
    await expect(stage).toHaveAttribute("data-layer-depth", "1");
    await page
      .locator(
        '[data-testid="library-sub-bay-card"][data-l2-stack-id="genre:アクション"]',
      )
      .click();
    await expect(multiTile).not.toHaveAttribute(
      "data-warp-highlighted",
      "true",
    );

    // 4. パターン③：タグ未設定作品 → L2 タイトル五十音書架（kana:ka か行）ワープ
    await page.getByTestId("header-search-button").click();
    await searchInput.fill("カゼノタビ");
    const untaggedRow = page.locator(
      '[data-testid="bookshelf-search-result-item"][data-series-id="s-warp-untagged"]',
    );
    await expect(
      untaggedRow.getByTestId("bookshelf-search-result-location"),
    ).toHaveText("📚 マンガ館 › タイトル五十音書架 › か行");
    await untaggedRow.getByTestId("bookshelf-search-warp-shelf").click();

    await expect(stage).toHaveAttribute("data-layer-depth", "2");
    await expect(stage).toHaveAttribute("data-active-stack-id", "kana:ka");
    const untaggedTile = page.locator(
      '[data-testid="shelf-book-tile"][data-series-id="s-warp-untagged"]',
    );
    await expect(untaggedTile).toHaveAttribute("data-warp-highlighted", "true");
    await expect(untaggedTile).toBeFocused();

    // 決定論ハイライト解除（次操作：同階層書架切替→元書架復帰で解除されていること）
    await page.getByTestId("neighbor-nav-prev").click();
    await expect(stage).toHaveAttribute("data-layer-depth", "2");
    await expect(stage).toHaveAttribute("data-active-stack-id", "kana:a");
    await page.getByTestId("neighbor-nav-next").click();
    await expect(stage).toHaveAttribute("data-active-stack-id", "kana:ka");
    await expect(untaggedTile).not.toHaveAttribute(
      "data-warp-highlighted",
      "true",
    );

    // 5. パターン④：2 館跨ぎワープ（マンガ館から全館検索 → 別館ノベル › ジャンル書架 › ミステリー）
    await page.getByTestId("header-search-button").click();
    await page.getByTestId("bookshelf-search-wing-chip-all").click();
    await searchInput.fill("銀河の果て");
    await expect(
      annexRow.getByTestId("bookshelf-search-result-location"),
    ).toHaveText("📖 別館ノベル › ジャンル書架 › ミステリー");
    await annexRow.getByTestId("bookshelf-search-warp-shelf").click();

    await expect(stage).toHaveAttribute("data-layer-depth", "2");
    await expect(stage).toHaveAttribute(
      "data-active-stack-id",
      "genre:ミステリー",
    );
    await expect(breadcrumb).toContainText("別館ノベル");
    await expect(breadcrumb).toContainText("ミステリー");
    const annexTile = page.locator(
      '[data-testid="shelf-book-tile"][data-series-id="s-warp-annex"]',
    );
    await expect(annexTile).toHaveAttribute("data-warp-highlighted", "true");
    await expect(annexTile).toBeFocused();

    // L0 復帰後、root-annex -> genre -> genre:ミステリー 再入室時にハイライトが解除されていること
    await page.getByTestId("header-entrance-button").click();
    await expect(page.getByTestId("library-entrance-view")).toBeVisible();
    await enterWingFromEntrance(page, "root-annex");
    await page
      .locator('[data-testid="quick-rail-item"][data-stack-id="genre"]')
      .click();
    await page
      .locator(
        '[data-testid="library-sub-bay-card"][data-l2-stack-id="genre:ミステリー"]',
      )
      .click();
    await expect(stage).toHaveAttribute("data-layer-depth", "2");
    await expect(stage).toHaveAttribute(
      "data-active-stack-id",
      "genre:ミステリー",
    );
    await expect(annexTile).not.toHaveAttribute(
      "data-warp-highlighted",
      "true",
    );
    await page.getByTestId("header-entrance-button").click();
    await expect(page.getByTestId("library-entrance-view")).toBeVisible();

    // 6. スマート棚編集モード時は配架ロケーションは表示しつつ「棚へ →」ボタンを非表示とすること
    await enterWingFromEntrance(page, "root-main");
    await page
      .locator('[data-testid="quick-rail-item"][data-stack-id="my-shelves"]')
      .click();
    await page.getByTestId("bookshelf-manage-collections-button").click();
    await expect(page.getByTestId("collection-manager-modal")).toBeVisible();
    await page
      .locator(
        '[data-testid="collection-manager-item"][data-collection-id="col-smart-edit"]',
      )
      .getByTestId("collection-edit-filter-button")
      .click();

    await expect(searchModal).toBeVisible();
    await expect(
      page.getByTestId("bookshelf-search-editing-banner"),
    ).toBeVisible();
    await expect(
      page.getByTestId("bookshelf-search-result-location").first(),
    ).toBeVisible();
    await expect(page.getByTestId("bookshelf-search-warp-shelf")).toHaveCount(
      0,
    );
    await page.keyboard.press("Escape");

    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });

  test("(3) HO-15 (NFR-03) 1,000シリーズ×5巻=5,000冊規模 仮想化・ObjectURL非リーク・viewport-high昇格・高速図書館ベンチマーク", async ({
    page,
  }) => {
    const pageErrors = trackPageErrors(page);
    const consoleErrors = trackConsoleErrors(page);

    // URL.createObjectURL / URL.revokeObjectURL の呼び出しを計測する initScript
    await page.addInitScript(() => {
      const originalCreate = URL.createObjectURL.bind(URL);
      const originalRevoke = URL.revokeObjectURL.bind(URL);
      let createdCount = 0;
      let revokedCount = 0;
      let peakActiveCount = 0;
      const activeUrls = new Set<string>();

      URL.createObjectURL = (obj: Blob | MediaSource): string => {
        const url = originalCreate(obj);
        createdCount += 1;
        activeUrls.add(url);
        if (activeUrls.size > peakActiveCount) {
          peakActiveCount = activeUrls.size;
        }
        return url;
      };

      URL.revokeObjectURL = (url: string): void => {
        if (activeUrls.delete(url)) {
          revokedCount += 1;
        }
        originalRevoke(url);
      };

      (
        window as unknown as {
          __exLibrisObjectUrlMetrics?: {
            getStats: () => ObjectUrlMetricsSnapshot;
          };
        }
      ).__exLibrisObjectUrlMetrics = {
        getStats: () => ({
          createdCount,
          revokedCount,
          activeCount: activeUrls.size,
          peakActiveCount,
        }),
      };
    });

    await page.setViewportSize({ width: 375, height: 667 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/");
    await waitForServicesReady(page);
    await resetTestDatabase(page);

    // 1,000 シリーズ × 5 巻 = 5,000 冊（メイン館に全 1,000 作品配架＋一部巻を第 2 館へ跨がせた決定論データ）
    await page.evaluate(async (webpBytes) => {
      const baseTime = 1_760_000_000_000;
      const tagPool = [
        "ファンタジー",
        "SF",
        "アクション",
        "ミステリー",
        "コメディ",
        "学園",
        "冒険",
        "グルメ",
      ];
      const readingPrefixes = [
        "あ",
        "か",
        "さ",
        "た",
        "な",
        "は",
        "ま",
        "や",
        "ら",
        "わ",
      ];
      const webpBlob = new Blob([new Uint8Array(webpBytes)], {
        type: "image/webp",
      });

      const roots = [
        {
          folderId: "bench-wing-main",
          folderName: "MainLibrary",
          displayName: "メイン大書庫",
          iconPreset: "manga",
          themePreset: "amber",
          enabled: 1,
          metadataFetchEnabled: 0,
          isSecret: 0,
          addedAt: baseTime,
          updatedAt: baseTime,
          deletedAt: null,
        },
        {
          folderId: "bench-wing-annex",
          folderName: "AnnexLibrary",
          displayName: "別館書庫",
          iconPreset: "novel",
          themePreset: "sapphire",
          enabled: 1,
          metadataFetchEnabled: 0,
          isSecret: 0,
          addedAt: baseTime + 1_000,
          updatedAt: baseTime + 1_000,
          deletedAt: null,
        },
      ];

      await new Promise<void>((resolve, reject) => {
        const req = indexedDB.open("ExLibrisDB");
        req.onerror = () => reject(req.error);
        req.onsuccess = () => {
          const database = req.result;
          const tx = database.transaction(
            ["driveSyncRoots", "series", "volumes"],
            "readwrite",
          );
          const rootsStore = tx.objectStore("driveSyncRoots");
          const seriesStore = tx.objectStore("series");
          const volumesStore = tx.objectStore("volumes");

          for (const root of roots) {
            rootsStore.put(root);
          }

          for (let i = 0; i < 1_000; i += 1) {
            const padded = String(i).padStart(4, "0");
            const seriesId = `bench-series-${padded}`;
            const prefix = readingPrefixes[i % readingPrefixes.length]!;
            // 950 番目付近を genre:ファンタジー 内の深部作品として配置（i % 4 === 2 で 250 作品所属、950 も該当）
            const primaryTag =
              i % 4 === 2 ? "ファンタジー" : tagPool[i % tagPool.length]!;
            const isHeadBlob = i < 30;
            const isMiddleBlob = i >= 490 && i < 520;
            const isTailBlob = i >= 970 && i < 995;
            const isTailPending = i >= 995;

            seriesStore.put({
              id: seriesId,
              title:
                i === 950
                  ? "深部ワープ対象 0950"
                  : `${prefix}蔵書シリーズ ${padded}`,
              titleReading:
                i === 950
                  ? "しんぶわーぷたいしょう 0950"
                  : `${prefix}ぞうしょしりーず ${padded}`,
              authors: [`著者 ${String((i % 200) + 1).padStart(3, "0")}`],
              publisher: "ベンチマーク出版",
              label: `レーベル ${(i % 20) + 1}`,
              tags: [primaryTag],
              synopsis: "",
              publicationStatus: "unknown",
              knownTotalVolumes: null,
              externalIds: {},
              metadataStatus: "resolved",
              sourceTitleKeys: [seriesId],
              metadataLocked: false,
              representativeVolumeId: `${seriesId}-v01`,
              readerPresetJson: null,
              // lastReadDesc で 0000 → 0999 の昇順決定論配置
              lastReadAt: baseTime + (1_000 - i) * 1_000,
              addedAt: baseTime + (1_000 - i) * 1_000,
              updatedAt: baseTime,
              deletedAt: null,
            });

            for (let v = 1; v <= 5; v += 1) {
              const volumeId = `${seriesId}-v0${v}`;
              // 全 1,000 作品の 1〜4 巻はメイン館、5 の倍数作品の 5 巻は別館へ跨がせる
              const rootFolderId =
                v === 5 && i % 5 === 0 ? "bench-wing-annex" : "bench-wing-main";
              const attachBlob =
                v === 1 && (isHeadBlob || isMiddleBlob || isTailBlob);
              const isPending = v === 1 && isTailPending;
              volumesStore.put({
                id: volumeId,
                seriesId,
                volumeNumber: v,
                volumeLabel: `第${v}巻`,
                rawFileName: `${volumeId}.cbz`,
                driveFileId: `drive-${volumeId}`,
                parentFolderId: rootFolderId,
                rootFolderId,
                fileSize: 2048,
                md5Checksum: `md5-${volumeId}`,
                driveModifiedTime: baseTime,
                coverBlob: attachBlob ? webpBlob : null,
                coverStatus: isPending ? "pending" : "ready",
                coverCropMode: "auto",
                coverPageIndex: 0,
                coverUpdatedAt: isPending ? null : baseTime,
                isTrashed: 0,
                addedAt: baseTime + (1_000 - i) * 1_000 + v,
                updatedAt: baseTime,
              });
            }
          }

          tx.oncomplete = () => {
            database.close();
            resolve();
          };
          tx.onerror = () => {
            database.close();
            reject(tx.error);
          };
        };
      });
    }, MINIMAL_WEBP_BYTES);

    await page.reload();
    await waitForServicesReady(page);
    await expect(page.getByTestId("library-entrance-total-badge")).toHaveText(
      "全 1000 作品 / 5000 冊",
      { timeout: 20_000 },
    );

    // viewport-high 昇格（setViewportVolumeIds 呼出）を通信ゼロのまま記録するスパイを接続
    await page.evaluate(() => {
      const scheduler = window.__exLibrisServices?.coverExtractionScheduler;
      if (!scheduler) {
        throw new Error("coverExtractionScheduler is not available");
      }
      const promotedHistory: string[][] = [];
      const originalSetViewport =
        scheduler.setViewportVolumeIds.bind(scheduler);
      scheduler.setViewportVolumeIds = (screenKey, volumeIds) => {
        if (screenKey === "bookshelf") {
          promotedHistory.push(Array.from(volumeIds));
        }
        originalSetViewport(screenKey, volumeIds);
      };
      (
        window as unknown as {
          __exLibrisViewportPromotions?: string[][];
        }
      ).__exLibrisViewportPromotions = promotedHistory;
    });

    // ここから館入室・仮想スクロール・書架切替・検索ワープ中の全ネットワーク通信（blob:/data: インメモリ読込除く）0 件を厳格監視
    const observedRequests: string[] = [];
    const onRequest = (request: { url: () => string }) => {
      const url = request.url();
      if (!url.startsWith("blob:") && !url.startsWith("data:")) {
        observedRequests.push(url);
      }
    };
    page.on("request", onRequest);

    try {
      // 1. メイン大書庫（1,000 作品）入館 → 閲覧デスク初期マウント DOM 上限 <= 60 ＆ ObjectURL 有界確認
      await enterWingFromEntrance(page, "bench-wing-main");
      await expect(page.getByTestId("virtual-book-shelf")).toBeVisible();
      await expect(
        page.locator(
          '[data-testid="shelf-book-tile"][data-series-id="bench-series-0000"]',
        ),
      ).toBeVisible();

      const headTileDomCount = await page
        .getByTestId("shelf-book-tile")
        .count();
      expect(headTileDomCount).toBeGreaterThan(0);
      expect(headTileDomCount).toBeLessThanOrEqual(60);

      const headUrlStats = await page.evaluate(() => {
        const metrics = (
          window as unknown as {
            __exLibrisObjectUrlMetrics?: {
              getStats: () => ObjectUrlMetricsSnapshot;
            };
          }
        ).__exLibrisObjectUrlMetrics;
        return metrics!.getStats();
      });
      expect(headUrlStats.createdCount).toBeGreaterThan(0);
      expect(headUrlStats.activeCount).toBeLessThanOrEqual(60);

      // 2. ベンチマーク①：1,000 作品仮想化スクロール（先頭 → 末尾）計測・DOM 上限・ObjectURL revoke・pending viewport-high 昇格
      const shelfScroll = page.getByTestId("library-active-shelf-scroll");
      const scrollStartMs = await page.evaluate(() => performance.now());
      await shelfScroll.evaluate((el) => {
        el.scrollTop = Math.max(0, el.scrollHeight - el.clientHeight);
        el.dispatchEvent(new Event("scroll", { bubbles: false }));
      });
      const tailTile = page.locator(
        '[data-testid="shelf-book-tile"][data-series-id="bench-series-0999"]',
      );
      await expect(tailTile).toBeVisible();
      const scrollElapsedMs = await page.evaluate(
        (start) => performance.now() - start,
        scrollStartMs,
      );

      const tailTileDomCount = await page
        .getByTestId("shelf-book-tile")
        .count();
      expect(tailTileDomCount).toBeGreaterThan(0);
      expect(tailTileDomCount).toBeLessThanOrEqual(60);

      // 画面外退避分の URL.revokeObjectURL が実行され、アクティブ ObjectURL 数が有界であること
      const tailUrlStats = await page.evaluate(() => {
        const metrics = (
          window as unknown as {
            __exLibrisObjectUrlMetrics?: {
              getStats: () => ObjectUrlMetricsSnapshot;
            };
          }
        ).__exLibrisObjectUrlMetrics;
        return metrics!.getStats();
      });
      expect(tailUrlStats.revokedCount).toBeGreaterThan(0);
      expect(tailUrlStats.activeCount).toBeLessThanOrEqual(60);

      // スクロール後の新規可視 pending 巻 (bench-series-0999-v01) が data-cover-volume-id 付与＆viewport-high 昇格すること
      await expect(tailTile).toHaveAttribute(
        "data-cover-volume-id",
        "bench-series-0999-v01",
      );
      await expect
        .poll(async () =>
          page.evaluate(() => {
            const history = (
              window as unknown as {
                __exLibrisViewportPromotions?: string[][];
              }
            ).__exLibrisViewportPromotions;
            const latest = history?.[history.length - 1] ?? [];
            return latest.includes("bench-series-0999-v01");
          }),
        )
        .toBe(true);

      // 3. ベンチマーク②：書架切替（閲覧デスク → 200 著者 L2 を持つ著者別書架）計測＆ディレクトリ仮想化 DOM 上限 <= 60
      const switchStartMs = await page.evaluate(() => performance.now());
      await page
        .locator('[data-testid="quick-rail-item"][data-stack-id="author"]')
        .click();
      await expect(page.getByTestId("library-kinetic-stage")).toHaveAttribute(
        "data-active-stack-id",
        "author",
      );
      await expect(
        page.getByTestId("library-sub-bay-card").first(),
      ).toBeVisible();
      const switchElapsedMs = await page.evaluate(
        (start) => performance.now() - start,
        switchStartMs,
      );

      const authorBayDomCount = await page
        .getByTestId("library-sub-bay-card")
        .count();
      expect(authorBayDomCount).toBeGreaterThan(0);
      expect(authorBayDomCount).toBeLessThanOrEqual(60);

      // R1-12: 200 著者の L1「著者別書架」から L2 へダイブした際の library-stack-unit DOM 個数が有界 (<= 9) であること
      await page.getByTestId("library-sub-bay-card").first().click();
      await expect(page.getByTestId("library-kinetic-stage")).toHaveAttribute(
        "data-layer-depth",
        "2",
      );
      const authorL2HeadUnitCount = await page
        .getByTestId("library-stack-unit")
        .count();
      expect(authorL2HeadUnitCount).toBeGreaterThan(0);
      expect(authorL2HeadUnitCount).toBeLessThanOrEqual(9);

      const midQuickRailItem = page.getByTestId("quick-rail-item").nth(100);
      const midStackId = await midQuickRailItem.getAttribute("data-stack-id");
      expect(midStackId).toBeTruthy();
      await midQuickRailItem.click();
      await expect(midQuickRailItem).toHaveAttribute("aria-current", "true");
      if (midStackId) {
        await expect(page.getByTestId("library-kinetic-stage")).toHaveAttribute(
          "data-active-stack-id",
          midStackId,
        );
      }
      await expect
        .poll(() =>
          page.evaluate(() => {
            const stage = document.querySelector(
              '[data-testid="library-kinetic-stage"]',
            );
            if (!stage || typeof stage.getAnimations !== "function") {
              return 0;
            }
            return stage
              .getAnimations({ subtree: true })
              .filter((anim) => anim.playState === "running").length;
          }),
        )
        .toBe(0);
      const authorL2MidUnitCount = await page
        .getByTestId("library-stack-unit")
        .count();
      expect(authorL2MidUnitCount).toBeGreaterThan(5);
      expect(authorL2MidUnitCount).toBeLessThanOrEqual(9);

      // 4. ベンチマーク③：950 番目付近の深部作品への検索「棚へ →」ワープ計測
      await page.getByTestId("header-search-button").click();
      await expect(page.getByTestId("bookshelf-search-modal")).toBeVisible();
      await page
        .getByTestId("bookshelf-search-input")
        .fill("深部ワープ対象 0950");
      const targetSearchRow = page.locator(
        '[data-testid="bookshelf-search-result-item"][data-series-id="bench-series-0950"]',
      );
      await expect(targetSearchRow).toBeVisible();

      const warpStartMs = await page.evaluate(() => performance.now());
      await targetSearchRow.getByTestId("bookshelf-search-warp-shelf").click();
      const warpedTile = page.locator(
        '[data-testid="shelf-book-tile"][data-series-id="bench-series-0950"]',
      );
      await expect(warpedTile).toBeVisible();
      await expect(warpedTile).toHaveAttribute("data-warp-highlighted", "true");
      await expect(warpedTile).toBeFocused();
      const warpElapsedMs = await page.evaluate(
        (start) => performance.now() - start,
        warpStartMs,
      );

      const warpedScrollTop = await shelfScroll.evaluate((el) =>
        Math.round(el.scrollTop),
      );
      expect(warpedScrollTop).toBeGreaterThan(0);
      const warpedTileDomCount = await page
        .getByTestId("shelf-book-tile")
        .count();
      expect(warpedTileDomCount).toBeLessThanOrEqual(60);

      const maxDomTileCount = Math.max(
        headTileDomCount,
        tailTileDomCount,
        authorBayDomCount,
        warpedTileDomCount,
      );

      test.info().annotations.push(
        {
          type: "ho-15-virtual-scroll-ms",
          description: `${scrollElapsedMs.toFixed(1)}ms (1,000 series head->tail)`,
        },
        {
          type: "ho-15-shelf-switch-ms",
          description: `${switchElapsedMs.toFixed(1)}ms (reading-desk->author 200 bays)`,
        },
        {
          type: "ho-15-deep-warp-ms",
          description: `${warpElapsedMs.toFixed(1)}ms (search warp -> #950 deep tier, scrollTop=${warpedScrollTop})`,
        },
        {
          type: "ho-15-dom-and-object-url",
          description: `maxDomTiles=${maxDomTileCount} (<=60), created=${tailUrlStats.createdCount}, revoked=${tailUrlStats.revokedCount}, active=${tailUrlStats.activeCount}, peak=${tailUrlStats.peakActiveCount}`,
        },
      );

      // CI 健全性上限 (< 500ms) アサート
      expect(scrollElapsedMs).toBeLessThan(500);
      expect(switchElapsedMs).toBeLessThan(500);
      expect(warpElapsedMs).toBeLessThan(500);

      // ネットワーク通信ゼロ厳格アサート
      expect(observedRequests).toEqual([]);
    } finally {
      page.off("request", onRequest);
    }

    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });

  test("(4) スマホ横向き狭高左サイドバー併用時(844×390/800×360で5列、667×375で4列)とスマホ縦(375×667で3列)の列数追従切替 (AC-BS-32, AC-BS-37 / HO-25)", async ({
    page,
  }) => {
    const pageErrors = trackPageErrors(page);
    const consoleErrors = trackConsoleErrors(page);
    await page.setViewportSize({ width: 375, height: 667 });
    await page.emulateMedia({ reducedMotion: "reduce" });

    await page.goto("/");
    await waitForServicesReady(page);
    await resetTestDatabase(page);

    const now = 1_760_000_000_000;
    const seriesList: SeriesRecord[] = [];
    const volumeList: VolumeRecord[] = [];
    for (let i = 1; i <= 7; i += 1) {
      const padded = String(i).padStart(2, "0");
      const seriesId = `s-land5-${padded}`;
      seriesList.push(
        makeSeries(seriesId, `横向き5列作品 ${padded}`, {
          titleReading: `よこむきごれつさくひん ${padded}`,
          tags: ["ファンタジー"],
          lastReadAt: now + (20 - i) * 1_000,
        }),
      );
      volumeList.push(
        makeVolume(`v-land5-${padded}`, seriesId, "root-land5", 1),
      );
    }

    await seedIndexedDbCatalog(page, {
      roots: [
        makeRoot("root-land5", "Land5Wing", {
          displayName: "横向き5列書庫",
          iconPreset: "manga",
          themePreset: "amber",
        }),
      ],
      series: seriesList,
      volumes: volumeList,
    });

    await page.reload();
    await waitForServicesReady(page);
    await enterWingFromEntrance(page, "root-land5");

    const sidebar = page.getByTestId("library-landscape-sidebar");
    const readTierZeroInfo = async (): Promise<{
      readonly columns: number;
      readonly tileCount: number;
    }> =>
      page.evaluate(() => {
        const tier0 = document.querySelector<HTMLElement>(
          '[data-testid="shelf-tier"][data-tier-index="0"]',
        );
        if (!tier0) {
          return { columns: 0, tileCount: 0 };
        }
        const grid = tier0.firstElementChild as HTMLElement | null;
        const rawCols = grid ? getComputedStyle(grid).gridTemplateColumns : "";
        const columns =
          rawCols.trim().length > 0 ? rawCols.trim().split(/\s+/).length : 0;
        const tileCount = tier0.querySelectorAll(
          '[data-testid="shelf-book-tile"]',
        ).length;
        return { columns, tileCount };
      });

    // 初期縦画面 (375×667): 左サイドバー非表示・1段目に 3 タイル（3 列）
    await expect(page.getByTestId("virtual-book-shelf")).toBeVisible();
    await expect(sidebar).toHaveCount(0);
    await expect.poll(readTierZeroInfo).toEqual({ columns: 3, tileCount: 3 });

    // スマホ横向き (844×390): 左サイドバー表示＋1段目に 5 タイル（5 列）
    await page.setViewportSize({ width: 844, height: 390 });
    await expect(sidebar).toBeVisible();
    await expect.poll(readTierZeroInfo).toEqual({ columns: 5, tileCount: 5 });

    // スマホ横向き (800×360): 左サイドバー表示＋1段目に 5 タイル（5 列）
    await page.setViewportSize({ width: 800, height: 360 });
    await expect(sidebar).toBeVisible();
    await expect.poll(readTierZeroInfo).toEqual({ columns: 5, tileCount: 5 });

    // スマホ横向き (667×375): 左サイドバー表示＋1段目に 4 タイル（4 列）
    await page.setViewportSize({ width: 667, height: 375 });
    await expect(sidebar).toBeVisible();
    await expect.poll(readTierZeroInfo).toEqual({ columns: 4, tileCount: 4 });

    // 縦画面 (375×667) へ復帰: 左サイドバー非表示・1段目に 3 タイル（3 列）
    await page.setViewportSize({ width: 375, height: 667 });
    await expect(sidebar).toHaveCount(0);
    await expect.poll(readTierZeroInfo).toEqual({ columns: 3, tileCount: 3 });

    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });
});
