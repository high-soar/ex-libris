import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import type { MockAppBridge } from "../../src/bridges/app/mockAppBridge";
import type {
  DriveSyncRootRecord,
  ReadingProgressRecord,
  SeriesRecord,
  VolumeRecord,
} from "../../src/storage/types";
import {
  buildSyntheticThreePageArchive,
  enterWingFromEntrance,
  openDetailFromShelfTile,
  quickReadFromShelfTile,
  resetTestDatabase,
  trackPageErrors,
  waitForServicesReady,
} from "./helpers";

interface SeedCatalogPayload {
  readonly roots: readonly DriveSyncRootRecord[];
  readonly series: readonly SeriesRecord[];
  readonly volumes: readonly VolumeRecord[];
  readonly progress?: readonly ReadingProgressRecord[];
}

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Authorization, Range",
  "Access-Control-Expose-Headers":
    "Content-Range, Content-Length, Accept-Ranges",
};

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
  readStatus: ReadingProgressRecord["readStatus"],
  overrides: Partial<ReadingProgressRecord> = {},
): ReadingProgressRecord {
  const now = 1_760_000_000_000;
  return {
    targetKey: `vol:${volumeId}`,
    volumeId,
    currentPageIndex: readStatus === "completed" ? 2 : 1,
    totalPageCount: 3,
    readStatus,
    spreadPageOffset: 0,
    lastReadAt: now,
    updatedAt: now,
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
          ["driveSyncRoots", "series", "volumes", "readingProgress"],
          "readwrite",
        );
        const rootsStore = tx.objectStore("driveSyncRoots");
        const seriesStore = tx.objectStore("series");
        const volumesStore = tx.objectStore("volumes");
        const progressStore = tx.objectStore("readingProgress");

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

async function getShelfBookTileIds(page: Page): Promise<string[]> {
  return page
    .getByTestId("shelf-book-tile")
    .evaluateAll((elements) =>
      elements.map((el) => el.getAttribute("data-series-id") ?? ""),
    );
}

async function getSearchResultIds(page: Page): Promise<string[]> {
  return page
    .getByTestId("bookshelf-search-result-item")
    .evaluateAll((elements) =>
      elements.map((el) => el.getAttribute("data-series-id") ?? ""),
    );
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

test.describe("SCN-08: 五十音/多軸ソート・複合検索ダイアログ・HO-14 5,000冊ベンチマーク結合検証", () => {
  test.beforeEach(() => {
    test.setTimeout(60_000);
  });

  test("(1) 6軸五十音/多軸ソート（清音・濁音・半濁音・小書き仮名・数値自然順・著者未設定末尾）の即時切替", async ({
    page,
  }) => {
    const pageErrors = trackPageErrors(page);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/");
    await waitForServicesReady(page);
    await resetTestDatabase(page);

    const baseTime = 1_760_000_000_000;
    const root = makeRoot("root-sort", "ソート検証本棚");

    const series: SeriesRecord[] = [
      makeSeries("s-ha10", "はな 10", {
        titleReading: "はな 10",
        authors: ["さとう"],
        lastReadAt: baseTime + 200_000,
        addedAt: baseTime + 100_000,
      }),
      makeSeries("s-ba", "ばなな", {
        titleReading: "ばなな",
        authors: ["あおき"],
        lastReadAt: null,
        addedAt: baseTime + 500_000,
      }),
      makeSeries("s-pa", "ぱんだ", {
        titleReading: "ぱんだ",
        authors: [],
        lastReadAt: baseTime + 300_000,
        addedAt: baseTime + 200_000,
      }),
      makeSeries("s-ha2", "はな 2", {
        titleReading: "はな 2",
        authors: ["おおた"],
        lastReadAt: null,
        addedAt: baseTime + 400_000,
      }),
      makeSeries("s-kya", "きゃんぷ", {
        titleReading: "きゃんぷ",
        authors: ["きむら"],
        lastReadAt: baseTime + 100_000,
        addedAt: baseTime + 300_000,
      }),
      makeSeries("s-kiya", "きや", {
        titleReading: "きや",
        authors: ["ぎょうだ"],
        lastReadAt: null,
        addedAt: baseTime + 600_000,
      }),
    ];

    const volumes: VolumeRecord[] = [
      makeVolume("v-ha10-1", "s-ha10", "root-sort", 1, {
        addedAt: baseTime + 100_000,
      }),
      makeVolume("v-ba-1", "s-ba", "root-sort", 1, {
        addedAt: baseTime + 500_000,
      }),
      makeVolume("v-ba-2", "s-ba", "root-sort", 2, {
        addedAt: baseTime + 501_000,
      }),
      makeVolume("v-ba-3", "s-ba", "root-sort", 3, {
        addedAt: baseTime + 502_000,
      }),
      makeVolume("v-pa-1", "s-pa", "root-sort", 1, {
        addedAt: baseTime + 200_000,
      }),
      makeVolume("v-pa-2", "s-pa", "root-sort", 2, {
        addedAt: baseTime + 201_000,
      }),
      makeVolume("v-ha2-1", "s-ha2", "root-sort", 1, {
        addedAt: baseTime + 400_000,
      }),
      makeVolume("v-ha2-2", "s-ha2", "root-sort", 2, {
        addedAt: baseTime + 401_000,
      }),
      makeVolume("v-ha2-3", "s-ha2", "root-sort", 3, {
        addedAt: baseTime + 402_000,
      }),
      makeVolume("v-ha2-4", "s-ha2", "root-sort", 4, {
        addedAt: baseTime + 403_000,
      }),
      makeVolume("v-kya-1", "s-kya", "root-sort", 1, {
        addedAt: baseTime + 300_000,
      }),
      makeVolume("v-kiya-1", "s-kiya", "root-sort", 1, {
        addedAt: baseTime + 600_000,
      }),
      makeVolume("v-kiya-2", "s-kiya", "root-sort", 2, {
        addedAt: baseTime + 601_000,
      }),
    ];

    await seedIndexedDbCatalog(page, { roots: [root], series, volumes });
    await page.reload();
    await waitForServicesReady(page);
    await enterWingFromEntrance(page);
    await expect(page.getByTestId("bookshelf-series-count")).toHaveText(
      "6 作品",
    );

    const sortSelect = page.getByTestId("bookshelf-sort-select");

    // 1. 初期値 lastReadDesc（既読降順 → 未読は最新巻 addedAt 降順）
    await expect(sortSelect).toHaveValue("lastReadDesc");
    expect(await getShelfBookTileIds(page)).toEqual([
      "s-pa",
      "s-ha10",
      "s-kya",
      "s-kiya",
      "s-ba",
      "s-ha2",
    ]);

    // 2. addedDesc（最新巻 addedAt 降順）
    await sortSelect.selectOption("addedDesc");
    expect(await getShelfBookTileIds(page)).toEqual([
      "s-kiya",
      "s-ba",
      "s-ha2",
      "s-kya",
      "s-pa",
      "s-ha10",
    ]);

    // 3. titleAsc（五十音順：小書き仮名・清音/濁音/半濁音・数値自然順 2 < 10）
    await sortSelect.selectOption("titleAsc");
    expect(await getShelfBookTileIds(page)).toEqual([
      "s-kiya",
      "s-kya",
      "s-ha2",
      "s-ha10",
      "s-ba",
      "s-pa",
    ]);

    // 4. titleDesc（五十音逆順）
    await sortSelect.selectOption("titleDesc");
    expect(await getShelfBookTileIds(page)).toEqual([
      "s-pa",
      "s-ba",
      "s-ha10",
      "s-ha2",
      "s-kya",
      "s-kiya",
    ]);

    // 5. authorAsc（著者五十音順・著者未設定 s-pa は必ず末尾）
    await sortSelect.selectOption("authorAsc");
    expect(await getShelfBookTileIds(page)).toEqual([
      "s-ba", // あおき
      "s-ha2", // おおた
      "s-kya", // きむら
      "s-kiya", // ぎょうだ
      "s-ha10", // さとう
      "s-pa", // 未設定（末尾）
    ]);

    // 6. volumeCountDesc（巻数降順、同巻数は titleAsc タイブレーク）
    await sortSelect.selectOption("volumeCountDesc");
    expect(await getShelfBookTileIds(page)).toEqual([
      "s-ha2", // 4巻
      "s-ba", // 3巻
      "s-kiya", // 2巻 (きや)
      "s-pa", // 2巻 (ぱんだ)
      "s-kya", // 1巻 (きゃんぷ)
      "s-ha10", // 1巻 (はな 10)
    ]);

    expect(pageErrors).toEqual([]);
  });

  test("(2) ヘッダー 🔍 検索ダイアログの複合検索（正規化・AND・ルート・状態・タグ・0件/リセット）と直接詳細遷移（TR-01）・クイック起動（TR-02b）", async ({
    page,
    context,
  }) => {
    const pageErrors = trackPageErrors(page);
    await page.setViewportSize({ width: 1280, height: 800 });

    const archiveBytes = buildSyntheticThreePageArchive();
    await installDriveMediaRangeRoute(
      context,
      new Map([["drive-v-frieren-1", archiveBytes]]),
    );

    await page.goto("/");
    await waitForServicesReady(page);
    await resetTestDatabase(page);

    // 蔵書 0 件時はヘッダー検索ボタンが disabled
    await expect(page.getByTestId("header-search-button")).toBeDisabled();

    // クイック起動（TR-02b）で Drive 巻を開くためモック Google ログイン
    await signInMockGoogle(page);

    const baseTime = 1_760_000_000_000;
    const roots = [
      makeRoot("root-comics", "マンガ本棚"),
      makeRoot("root-scifi", "SF書庫"),
    ];

    const series: SeriesRecord[] = [
      makeSeries("s-frieren", "葬送のフリーレン", {
        titleReading: "そうそうのふりーれん",
        authors: ["山田鐘人", "アベツカサ"],
        publisher: "小学館",
        label: "少年サンデー",
        tags: ["ファンタジー", "冒険"],
        lastReadAt: baseTime + 500_000,
      }),
      makeSeries("s-akira", "AKIRA", {
        titleReading: "あきら",
        authors: ["大友克洋"],
        publisher: "講談社",
        label: "ヤングマガジン",
        tags: ["SF", "アクション"],
        lastReadAt: baseTime + 400_000,
      }),
      makeSeries("s-dungeon", "ダンジョン飯", {
        titleReading: "だんじょんめし",
        authors: ["九井諒子"],
        publisher: "KADOKAWA",
        label: "ハルタ",
        tags: ["ファンタジー", "グルメ"],
        lastReadAt: null,
      }),
      makeSeries("s-cross", "クロスワールド", {
        titleReading: "くろすわーるど",
        authors: ["星野"],
        publisher: "小学館",
        label: "ビッグコミック",
        tags: ["SF", "ファンタジー", "冒険"],
        lastReadAt: baseTime + 100_000,
      }),
    ];

    const volumes: VolumeRecord[] = [
      makeVolume("v-frieren-1", "s-frieren", "root-comics", 1, {
        driveFileId: "drive-v-frieren-1",
        fileSize: archiveBytes.byteLength,
      }),
      makeVolume("v-frieren-2", "s-frieren", "root-comics", 2),
      makeVolume("v-akira-1", "s-akira", "root-scifi", 1),
      makeVolume("v-dungeon-1", "s-dungeon", "root-comics", 1),
      // 複数ルート跨ぎシリーズ
      makeVolume("v-cross-1", "s-cross", "root-comics", 1),
      makeVolume("v-cross-2", "s-cross", "root-scifi", 2),
    ];

    const progress: ReadingProgressRecord[] = [
      // s-frieren: 1巻読書中 → reading
      makeProgress("v-frieren-1", "reading", { currentPageIndex: 0 }),
      // s-akira: 全巻読了 → completed
      makeProgress("v-akira-1", "completed"),
      // s-cross: 全巻読了 → completed
      makeProgress("v-cross-1", "completed"),
      makeProgress("v-cross-2", "completed"),
    ];

    await seedIndexedDbCatalog(page, { roots, series, volumes, progress });
    await page.reload();
    await waitForServicesReady(page);

    const searchBtn = page.getByTestId("header-search-button");
    await expect(searchBtn).toBeEnabled();
    await searchBtn.click();
    await expect(page.getByTestId("bookshelf-search-modal")).toBeVisible();
    await expect(page.getByTestId("bookshelf-search-result-count")).toHaveText(
      "検索結果: 4 / 全 4 作品",
    );

    // 1. ひらがな/カタカナ・全半角・スペース区切り AND 検索（タイトル読み + 出版社）
    const input = page.getByTestId("bookshelf-search-input");
    await input.fill("フリーレン　小学館");
    expect(await getSearchResultIds(page)).toEqual(["s-frieren"]);

    // 全角英字 → 半角小文字正規化
    await input.fill("ＡＫＩＲＡ 講談社");
    expect(await getSearchResultIds(page)).toEqual(["s-akira"]);

    // 入力クリアボタン
    await page.getByTestId("bookshelf-search-clear-query-button").click();
    await expect(input).toHaveValue("");
    await expect(page.getByTestId("bookshelf-search-result-count")).toHaveText(
      "検索結果: 4 / 全 4 作品",
    );

    // 2. 館スコープチップ切替（複数ルート跨ぎ s-cross が root-scifi でも一致）
    await page
      .locator(
        '[data-testid="bookshelf-search-wing-chip"][data-root-folder-id="root-scifi"]',
      )
      .click();
    expect(await getSearchResultIds(page)).toEqual(["s-akira", "s-cross"]);

    // 3. 読書状態フィルタ（読了）
    await page.getByTestId("bookshelf-search-status-completed").click();
    await expect(
      page.getByTestId("bookshelf-search-status-completed"),
    ).toHaveAttribute("aria-pressed", "true");
    expect(await getSearchResultIds(page)).toEqual(["s-akira", "s-cross"]);

    // 4. タグ複数選択 AND（SF + 冒険 → s-cross のみ）
    await page
      .locator('[data-testid="bookshelf-search-tag-chip"][data-tag="SF"]')
      .click();
    await page
      .locator('[data-testid="bookshelf-search-tag-chip"][data-tag="冒険"]')
      .click();
    expect(await getSearchResultIds(page)).toEqual(["s-cross"]);

    // 5. 0 件表示 → 条件をリセット
    await input.fill("存在しないキーワード");
    await expect(page.getByTestId("bookshelf-search-empty")).toBeVisible();
    await expect(page.getByTestId("bookshelf-search-result-count")).toHaveText(
      "検索結果: 0 / 全 4 作品",
    );

    await page.getByTestId("bookshelf-search-reset-button").click();
    await expect(page.getByTestId("bookshelf-search-result-count")).toHaveText(
      "検索結果: 4 / 全 4 作品",
    );
    await expect(
      page.getByTestId("bookshelf-search-reset-button"),
    ).toBeDisabled();

    // 6. ダイアログ結果行から直接シリーズ詳細遷移（TR-01）
    await input.fill("だんじょんめし");
    expect(await getSearchResultIds(page)).toEqual(["s-dungeon"]);
    await page
      .locator(
        '[data-testid="bookshelf-search-result-item"][data-series-id="s-dungeon"]',
      )
      .getByTestId("bookshelf-search-open-detail")
      .click();
    await expect(page).toHaveURL(/\/series\/s-dungeon$/);
    await expect(page.getByTestId("series-detail-page")).toBeVisible();

    // SCR-01 へ戻るとダイアログは閉じた状態であり、下書き検索条件は保持されている
    await page.getByTestId("series-detail-back-button").click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByTestId("bookshelf-search-modal")).toHaveCount(0);

    // 7. ダイアログ結果行からクイックリーダー起動（TR-02b）→ TR-08 復帰
    await page.getByTestId("header-search-button").click();
    await expect(input).toHaveValue("だんじょんめし");
    await input.fill("フリーレン");
    expect(await getSearchResultIds(page)).toEqual(["s-frieren"]);

    await page
      .locator(
        '[data-testid="bookshelf-search-result-item"][data-series-id="s-frieren"]',
      )
      .getByTestId("bookshelf-search-quick-read")
      .click();
    await expect(page).toHaveURL(/\/read\/volume\/v-frieren-1$/);
    await expect(page.getByTestId("reader-canvas")).toHaveAttribute(
      "data-rendered-page",
      "0",
      { timeout: 15_000 },
    );

    // HUD を開いて戻る（TR-08）→ SCR-01 復帰
    const canvas = page.getByTestId("reader-canvas");
    const box = await canvas.boundingBox();
    if (!box) {
      throw new Error("reader-canvas bounding box is null");
    }
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await page.getByTestId("reader-back-button").click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByTestId("bookshelf-search-modal")).toHaveCount(0);

    expect(pageErrors).toEqual([]);
  });

  test("(3) 「本棚に適用」絞り込み・ツールバー条件チップ・フィルタ0件案内＆解除・SCR-02/SCR-03/SCR-04往復＆popstate復元・失効rootFolderId自動リセット", async ({
    page,
    context,
  }) => {
    const pageErrors = trackPageErrors(page);
    await page.setViewportSize({ width: 1280, height: 600 });

    const archiveBytes = buildSyntheticThreePageArchive();
    await installDriveMediaRangeRoute(
      context,
      new Map([["drive-v-b-5", archiveBytes]]),
    );

    await page.goto("/");
    await waitForServicesReady(page);
    await resetTestDatabase(page);

    // TR-02b クイック起動で Drive 巻を開くためモック Google ログイン
    await signInMockGoogle(page);

    const roots = [
      makeRoot("root-a", "第一書庫"),
      makeRoot("root-b", "第二書庫"),
    ];

    const series: SeriesRecord[] = [];
    const volumes: VolumeRecord[] = [];
    const progress: ReadingProgressRecord[] = [];

    // root-a: 4作品、root-b: 14作品（スクロール可能な高さを確保）
    for (let i = 1; i <= 4; i += 1) {
      const id = `s-a-${String(i).padStart(2, "0")}`;
      series.push(
        makeSeries(id, `アルファ作品 ${i}`, {
          titleReading: `あるふぁさくひん ${i}`,
          authors: ["著者A"],
          tags: i <= 2 ? ["ファンタジー", "冒険"] : ["SF"],
        }),
      );
      volumes.push(makeVolume(`v-a-${i}`, id, "root-a", 1));
      if (i === 1) {
        progress.push(makeProgress(`v-a-${i}`, "reading"));
      }
    }

    for (let i = 1; i <= 14; i += 1) {
      const id = `s-b-${String(i).padStart(2, "0")}`;
      series.push(
        makeSeries(id, `ベータ作品 ${i}`, {
          titleReading: `べーたさくひん ${i}`,
          authors: ["著者B"],
          tags: ["ファンタジー"],
        }),
      );
      volumes.push(
        makeVolume(`v-b-${i}`, id, "root-b", 1, {
          ...(i === 5
            ? {
                driveFileId: "drive-v-b-5",
                fileSize: archiveBytes.byteLength,
              }
            : {}),
        }),
      );
    }

    await seedIndexedDbCatalog(page, { roots, series, volumes, progress });
    await page.reload();
    await waitForServicesReady(page);
    await expect(page.getByTestId("library-entrance-total-badge")).toHaveText(
      "全 18 作品 / 18 冊",
    );

    // 1. 複合フィルタを「本棚に適用」→ 対象館へ入館・パンくず＆ツールバー条件チップ＆絞り込み件数確認
    await page.getByTestId("header-search-button").click();
    await page.getByTestId("bookshelf-search-input").fill("アルファ");
    await page
      .locator(
        '[data-testid="bookshelf-search-wing-chip"][data-root-folder-id="root-a"]',
      )
      .click();
    await page.getByTestId("bookshelf-search-status-reading").click();
    await page
      .locator('[data-testid="bookshelf-search-tag-chip"][data-tag="冒険"]')
      .click();
    await page.getByTestId("bookshelf-search-apply-button").click();

    await expect(page.getByTestId("bookshelf-search-modal")).toHaveCount(0);
    await expect(page.getByTestId("library-breadcrumb-bar")).toContainText(
      "第一書庫",
    );
    await expect(page.getByTestId("bookshelf-series-count")).toHaveText(
      "1 作品",
    );
    const activeFilters = page.getByTestId("bookshelf-active-filters");
    await expect(activeFilters).toContainText("キーワード: アルファ");
    await expect(activeFilters).toContainText("状態: 読書中");
    await expect(activeFilters).toContainText("#冒険");
    expect(await getShelfBookTileIds(page)).toEqual(["s-a-01"]);

    // ソートを五十音順へ変更
    await page.getByTestId("bookshelf-sort-select").selectOption("titleAsc");

    // 2. フィルタ 0 件を「本棚に適用」→ フィルタ 0 件案内表示 → 解除ボタンで双方リセット
    await page.getByTestId("header-search-button").click();
    await page.getByTestId("bookshelf-search-input").fill("一致しない作品名");
    await page.getByTestId("bookshelf-search-apply-button").click();

    await expect(
      page.getByTestId("bookshelf-filter-empty-state"),
    ).toBeVisible();
    await expect(page.getByTestId("virtual-book-shelf")).toHaveCount(0);
    await page.getByTestId("bookshelf-filter-empty-clear-button").click();

    await expect(page.getByTestId("bookshelf-series-count")).toHaveText(
      "4 作品",
    );
    await expect(page.getByTestId("bookshelf-active-filters")).toHaveCount(0);

    // 解除直後に館内から 🔍 を開き直しても旧キーワードは復活せず、現在館(root-a)が初期選択されていること
    await page.getByTestId("header-search-button").click();
    await expect(page.getByTestId("bookshelf-search-input")).toHaveValue("");
    await expect(
      page.locator(
        '[data-testid="bookshelf-search-wing-chip"][data-root-folder-id="root-a"]',
      ),
    ).toHaveAttribute("aria-pressed", "true");

    // 3. 第二書庫（14作品）＋タグ「ファンタジー」を本棚に適用して棚内スクロール → SCR-02 / SCR-03 / SCR-04 往復 ＆ popstate 復元
    await page
      .locator(
        '[data-testid="bookshelf-search-wing-chip"][data-root-folder-id="root-b"]',
      )
      .click();
    await page
      .locator(
        '[data-testid="bookshelf-search-tag-chip"][data-tag="ファンタジー"]',
      )
      .click();
    await page.getByTestId("bookshelf-search-apply-button").click();
    await expect(page.getByTestId("library-breadcrumb-bar")).toContainText(
      "第二書庫",
    );
    await expect(page.getByTestId("bookshelf-series-count")).toHaveText(
      "14 作品",
    );

    // 棚内独立スクロール位置を移動
    const getShelfScrollTop = () =>
      page
        .getByTestId("library-active-shelf-scroll")
        .evaluate((el) => Math.round(el.scrollTop));
    await page.getByTestId("library-active-shelf-scroll").evaluate((el) => {
      el.scrollTop = 240;
      el.dispatchEvent(new Event("scroll"));
    });
    await expect.poll(getShelfScrollTop).toBeGreaterThanOrEqual(200);
    const savedScrollBeforeDetail = await getShelfScrollTop();

    // SCR-02 へ遷移（TR-01）→ 戻る（TR-05）で入館状態・ソート・フィルタ・棚内スクロール復元
    await openDetailFromShelfTile(
      page,
      page.locator('[data-testid="shelf-book-tile"][data-series-id="s-b-05"]'),
      { dispatchClick: true },
    );
    await expect(page).toHaveURL(/\/series\/s-b-05$/);
    await page.getByTestId("series-detail-back-button").click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByTestId("library-breadcrumb-bar")).toContainText(
      "第二書庫",
    );
    await expect(page.getByTestId("bookshelf-sort-select")).toHaveValue(
      "titleAsc",
    );
    await expect(page.getByTestId("bookshelf-series-count")).toHaveText(
      "14 作品",
    );
    await expect
      .poll(getShelfScrollTop)
      .toBeGreaterThanOrEqual(savedScrollBeforeDetail - 20);

    // R1-23: ブラウザ履歴 popstate（page.goForward() -> page.goBack()）でも入館状態・ソート・適用フィルタ・棚内スクロール復元
    await page.goForward();
    await expect(page).toHaveURL(/\/series\/s-b-05$/);
    await page.goBack();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByTestId("library-breadcrumb-bar")).toContainText(
      "第二書庫",
    );
    await expect(page.getByTestId("bookshelf-sort-select")).toHaveValue(
      "titleAsc",
    );
    await expect(page.getByTestId("bookshelf-series-count")).toHaveText(
      "14 作品",
    );
    await expect(page.getByTestId("bookshelf-active-filters")).toContainText(
      "#ファンタジー",
    );
    await expect
      .poll(getShelfScrollTop)
      .toBeGreaterThanOrEqual(savedScrollBeforeDetail - 20);

    // R1-10 補強: appliedFilter 適用状態からの SCR-03 クイック起動（TR-02b）→ TR-08 復帰復元
    await quickReadFromShelfTile(
      page,
      page.locator('[data-testid="shelf-book-tile"][data-series-id="s-b-05"]'),
      { dispatchClick: true },
    );
    await expect(page).toHaveURL(/\/read\/volume\/v-b-5$/);
    await expect(page.getByTestId("reader-canvas")).toHaveAttribute(
      "data-rendered-page",
      "0",
      { timeout: 15_000 },
    );
    await page.keyboard.press("Escape");
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByTestId("library-breadcrumb-bar")).toContainText(
      "第二書庫",
    );
    await expect(page.getByTestId("bookshelf-sort-select")).toHaveValue(
      "titleAsc",
    );
    await expect(page.getByTestId("bookshelf-series-count")).toHaveText(
      "14 作品",
    );
    await expect(page.getByTestId("bookshelf-active-filters")).toContainText(
      "#ファンタジー",
    );
    await expect
      .poll(getShelfScrollTop)
      .toBeGreaterThanOrEqual(savedScrollBeforeDetail - 20);

    // SCR-04 へ遷移（TR-03）→ 変更せず戻る（TR-09）で入館状態・ソート・フィルタ・棚内スクロール復元
    await page.getByTestId("header-settings-button").click();
    await expect(page).toHaveURL(/\/settings$/);
    await page.getByTestId("settings-back-button").click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByTestId("library-breadcrumb-bar")).toContainText(
      "第二書庫",
    );
    await expect(page.getByTestId("bookshelf-sort-select")).toHaveValue(
      "titleAsc",
    );
    await expect(page.getByTestId("bookshelf-series-count")).toHaveText(
      "14 作品",
    );
    await expect
      .poll(getShelfScrollTop)
      .toBeGreaterThanOrEqual(savedScrollBeforeDetail - 20);

    // 4. SCR-04 で入館中ルート root-b を無効化 → TR-09 復帰時に L0 エントランスへ安全フォールバックすること
    await page.getByTestId("header-settings-button").click();
    await expect(page).toHaveURL(/\/settings$/);
    const rootBRow = page
      .getByTestId("sync-root-item")
      .filter({ hasText: "第二書庫" });
    await rootBRow.getByTestId("toggle-sync-root-button").click();
    await expect(rootBRow.getByTestId("toggle-sync-root-button")).toHaveText(
      "同期: 無効",
    );
    await expect
      .poll(() =>
        page.evaluate(async () => {
          return new Promise<number | null>((resolve, reject) => {
            const req = indexedDB.open("ExLibrisDB");
            req.onerror = () => reject(req.error);
            req.onsuccess = () => {
              const database = req.result;
              const tx = database.transaction("driveSyncRoots", "readonly");
              const getReq = tx.objectStore("driveSyncRoots").get("root-b");
              getReq.onsuccess = () => {
                database.close();
                const record = getReq.result as
                  { enabled?: number } | undefined;
                resolve(record?.enabled ?? null);
              };
              getReq.onerror = () => {
                database.close();
                reject(getReq.error);
              };
            };
          });
        }),
      )
      .toBe(0);

    await page.getByTestId("settings-back-button").click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByTestId("library-entrance-view")).toBeVisible();
    await expect(page.getByTestId("library-wing-gate-card")).toHaveCount(1);
    await expect(page.getByTestId("library-entrance-total-badge")).toHaveText(
      "全 4 作品 / 4 冊",
    );

    expect(pageErrors).toEqual([]);
  });

  test("(4) モーダル表示中の Escape / バックドロップ / Android ハードウェア戻る優先度 2 閉鎖・フォーカス復帰・保存中優先度 1 (popstate含む)・優先度 5 minimizeApp()", async ({
    page,
  }) => {
    const pageErrors = trackPageErrors(page);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/");
    await waitForServicesReady(page);
    await resetTestDatabase(page);

    await seedIndexedDbCatalog(page, {
      roots: [makeRoot("root-modal", "戻る検証本棚")],
      series: [makeSeries("s-modal-1", "戻る検証作品")],
      volumes: [makeVolume("v-modal-1", "s-modal-1", "root-modal", 1)],
    });
    await page.reload();
    await waitForServicesReady(page);

    const searchBtn = page.getByTestId("header-search-button");
    const mainContent = page.getByTestId("bookshelf-main-content");
    const modal = page.getByTestId("bookshelf-search-modal");

    // 1. Escape キーで閉鎖（背面 inert 付与→解除 ＆ トリガー要素へフォーカス復帰）
    await searchBtn.click();
    await expect(modal).toBeVisible();
    await expect(mainContent).toHaveAttribute("inert", "");
    await page.keyboard.press("Escape");
    await expect(modal).toHaveCount(0);
    await expect(mainContent).not.toHaveAttribute("inert", "");
    await expect(searchBtn).toBeFocused();

    // 2. バックドロップクリックで閉鎖 ＆ トリガー要素へフォーカス復帰
    await searchBtn.click();
    await expect(modal).toBeVisible();
    await page
      .getByTestId("bookshelf-search-backdrop")
      .click({ position: { x: 8, y: 8 } });
    await expect(modal).toHaveCount(0);
    await expect(searchBtn).toBeFocused();

    // 3. Android ハードウェア戻る優先度 2（ダイアログのみ閉鎖・フォーカス復帰・minimizeApp 未呼出）→ 優先度 5（minimizeApp 呼出）
    await searchBtn.click();
    await expect(modal).toBeVisible();

    const minimizeAfterModalBack = await page.evaluate(async () => {
      const bridge = window.__exLibrisServices?.appBridge as
        MockAppBridge | undefined;
      if (!bridge) {
        throw new Error("MockAppBridge is not available");
      }
      await bridge.triggerBackButton();
      return bridge.getMinimizeAppCallCount();
    });

    await expect(modal).toHaveCount(0);
    expect(minimizeAfterModalBack).toBe(0);
    await expect(page).toHaveURL(/\/$/);
    await expect(searchBtn).toBeFocused();

    const minimizeAfterClosedBack = await page.evaluate(async () => {
      const bridge = window.__exLibrisServices?.appBridge as
        MockAppBridge | undefined;
      if (!bridge) {
        throw new Error("MockAppBridge is not available");
      }
      await bridge.triggerBackButton();
      return bridge.getMinimizeAppCallCount();
    });
    expect(minimizeAfterClosedBack).toBe(1);

    // 4. R1-23: スマート棚保存中（優先度 1 isBackBlocked = true）のブラウザ履歴 page.goBack() (popstate) 抑止 ＆ 完了後フォーカス復帰
    await page.evaluate(() => {
      window.history.replaceState(null, "", "/settings");
      window.history.pushState(null, "", "/");
    });

    await searchBtn.click();
    await expect(modal).toBeVisible();
    await page.getByTestId("bookshelf-search-input").fill("戻る");
    await page.getByTestId("bookshelf-search-save-smart-button").click();
    await page
      .getByTestId("bookshelf-search-smart-name-input")
      .fill("保存中抑止テスト棚");

    await page.evaluate(() => {
      const repo = window.__exLibrisServices?.collectionsRepo;
      if (!repo) {
        throw new Error("collectionsRepo is not available");
      }
      const originalCreateSmart = repo.createSmartCollection.bind(repo);
      let releaseGate: (() => void) | null = null;
      const gatePromise = new Promise<void>((resolve) => {
        releaseGate = resolve;
      });
      (
        window as unknown as { __releaseSearchSmartSaveGate?: () => void }
      ).__releaseSearchSmartSaveGate = () => {
        releaseGate?.();
      };
      repo.createSmartCollection = async (name, criteria) => {
        await gatePromise;
        repo.createSmartCollection = originalCreateSmart;
        return originalCreateSmart(name, criteria);
      };
    });

    await page
      .getByTestId("bookshelf-search-smart-save-confirm-button")
      .click();
    await expect(
      page.getByTestId("bookshelf-search-close-button"),
    ).toBeDisabled();

    await page.goBack();
    await expect(modal).toBeVisible();
    await expect(page).toHaveURL(/\/$/);

    await page.evaluate(() => {
      (
        window as unknown as { __releaseSearchSmartSaveGate?: () => void }
      ).__releaseSearchSmartSaveGate?.();
    });
    await expect(modal).toHaveCount(0);
    await expect(searchBtn).toBeFocused();

    expect(pageErrors).toEqual([]);
  });

  test("(5) HO-14 (NFR-03) 5,000冊規模（500シリーズ×10巻）ベンチマーク：ネットワーク通信ゼロ ＆ 検索・上位50件プレビュー・五十音ソート計測", async ({
    page,
  }) => {
    const pageErrors = trackPageErrors(page);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/");
    await waitForServicesReady(page);
    await resetTestDatabase(page);

    // 500 シリーズ × 10 巻 = 5,000 冊の決定論合成蔵書データを IndexedDB へ直接投入
    await page.evaluate(async () => {
      const publishers = ["小学館", "講談社", "集英社", "KADOKAWA", "白泉社"];
      const labels = [
        "少年サンデー",
        "ヤングマガジン",
        "ジャンプコミックス",
        "ハルタ",
        "花とゆめ",
      ];
      const tagPool = [
        "ファンタジー",
        "SF",
        "冒険",
        "ミステリー",
        "グルメ",
        "コメディ",
        "学園",
        "アクション",
      ];
      const readingPrefixes = [
        "あ",
        "か",
        "が",
        "さ",
        "た",
        "な",
        "は",
        "ば",
        "ぱ",
        "ま",
      ];
      const baseTime = 1_760_000_000_000;

      const roots = [
        {
          folderId: "bench-root-1",
          folderName: "第一書庫",
          enabled: 1,
          metadataFetchEnabled: 0,
          isSecret: 0,
          addedAt: baseTime,
          updatedAt: baseTime,
          deletedAt: null,
        },
        {
          folderId: "bench-root-2",
          folderName: "第二書庫",
          enabled: 1,
          metadataFetchEnabled: 0,
          isSecret: 0,
          addedAt: baseTime,
          updatedAt: baseTime,
          deletedAt: null,
        },
        {
          folderId: "bench-root-3",
          folderName: "第三書庫",
          enabled: 1,
          metadataFetchEnabled: 0,
          isSecret: 0,
          addedAt: baseTime,
          updatedAt: baseTime,
          deletedAt: null,
        },
      ];

      await new Promise<void>((resolve, reject) => {
        const req = indexedDB.open("ExLibrisDB");
        req.onerror = () => reject(req.error);
        req.onsuccess = () => {
          const database = req.result;
          const tx = database.transaction(
            ["driveSyncRoots", "series", "volumes", "readingProgress"],
            "readwrite",
          );
          const rootsStore = tx.objectStore("driveSyncRoots");
          const seriesStore = tx.objectStore("series");
          const volumesStore = tx.objectStore("volumes");
          const progressStore = tx.objectStore("readingProgress");

          for (const root of roots) {
            rootsStore.put(root);
          }

          for (let i = 0; i < 500; i += 1) {
            const prefix = readingPrefixes[i % readingPrefixes.length]!;
            const publisher = publishers[i % publishers.length]!;
            const label = labels[i % labels.length]!;
            const tagA = tagPool[i % tagPool.length]!;
            const tagB = tagPool[(i + 2) % tagPool.length]!;
            const seriesId = `bench-series-${String(i).padStart(4, "0")}`;
            const rootForSeries =
              i % 3 === 0
                ? "bench-root-1"
                : i % 3 === 1
                  ? "bench-root-2"
                  : "bench-root-3";

            seriesStore.put({
              id: seriesId,
              title: `${prefix}テスト作品 第${i + 1}シリーズ`,
              titleReading: `${prefix}てすとさくひん ${i + 1}`,
              authors: i % 10 === 0 ? [] : [`${prefix}著者${(i % 40) + 1}`],
              publisher,
              label,
              tags: [tagA, tagB],
              synopsis: "",
              publicationStatus: "unknown",
              knownTotalVolumes: null,
              externalIds: {},
              metadataStatus: "resolved",
              sourceTitleKeys: [seriesId],
              metadataLocked: false,
              representativeVolumeId: `${seriesId}-v01`,
              readerPresetJson: null,
              lastReadAt: i % 4 === 0 ? null : baseTime + i * 1_000,
              addedAt: baseTime + (500 - i) * 500,
              updatedAt: baseTime,
              deletedAt: null,
            });

            for (let v = 1; v <= 10; v += 1) {
              const volumeId = `${seriesId}-v${String(v).padStart(2, "0")}`;
              const rootFolderId =
                i % 3 === 0 && v === 10 ? "bench-root-2" : rootForSeries;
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
                coverBlob: null,
                coverStatus: "ready",
                coverCropMode: "auto",
                coverPageIndex: 0,
                coverUpdatedAt: baseTime,
                isTrashed: 0,
                addedAt: baseTime + (500 - i) * 500 + v,
                updatedAt: baseTime,
              });
            }

            // 1/3 を読書中状態にする
            if (i % 3 === 1) {
              progressStore.put({
                targetKey: `vol:${seriesId}-v01`,
                volumeId: `${seriesId}-v01`,
                currentPageIndex: 1,
                totalPageCount: 10,
                readStatus: "reading",
                spreadPageOffset: 0,
                lastReadAt: baseTime + i * 1_000,
                updatedAt: baseTime + i * 1_000,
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
    });

    await page.reload();
    await waitForServicesReady(page);
    await expect(page.getByTestId("library-entrance-total-badge")).toHaveText(
      "全 500 作品 / 5000 冊",
      { timeout: 15_000 },
    );
    await page.getByTestId("header-search-button").click();
    await page.getByTestId("bookshelf-search-apply-button").click();
    await expect(page.getByTestId("bookshelf-series-count")).toHaveText(
      "全 500 作品 / 5000 冊",
      { timeout: 15_000 },
    );

    // ここから本棚操作中のすべてのネットワークリクエスト（外部通信含む）を監視
    const observedRequests: string[] = [];
    const onRequest = (request: { url: () => string }) => {
      observedRequests.push(request.url());
    };
    page.on("request", onRequest);

    try {
      // 1. 検索ダイアログ起動 → キーワード入力（「小学館」100件ヒット → 上位50件プレビュー＋「他 50 件」案内）応答計測
      await page.getByTestId("header-search-button").click();
      await expect(page.getByTestId("bookshelf-search-modal")).toBeVisible();

      const searchPreviewMs = await page.evaluate(async () => {
        const input = document.querySelector<HTMLInputElement>(
          '[data-testid="bookshelf-search-input"]',
        );
        if (!input) {
          throw new Error("bookshelf-search-input not found");
        }
        const valueSetter = Object.getOwnPropertyDescriptor(
          HTMLInputElement.prototype,
          "value",
        )?.set;
        if (!valueSetter) {
          throw new Error("HTMLInputElement value setter not found");
        }

        const start = performance.now();
        valueSetter.call(input, "小学館");
        input.dispatchEvent(new Event("input", { bubbles: true }));

        await new Promise<void>((resolve, reject) => {
          const check = () => {
            const countText = document.querySelector(
              '[data-testid="bookshelf-search-result-count"]',
            )?.textContent;
            const itemCount = document.querySelectorAll(
              '[data-testid="bookshelf-search-result-item"]',
            ).length;
            const overflowText = document.querySelector(
              '[data-testid="bookshelf-search-overflow-notice"]',
            )?.textContent;
            if (
              countText === "検索結果: 100 / 全 500 作品" &&
              itemCount === 50 &&
              overflowText?.includes("他 50 件の結果があります")
            ) {
              resolve();
              return;
            }
            if (performance.now() - start > 5_000) {
              reject(new Error("Timed out waiting for search preview DOM"));
              return;
            }
            requestAnimationFrame(check);
          };
          requestAnimationFrame(check);
        });
        return performance.now() - start;
      });

      await expect(
        page.getByTestId("bookshelf-search-result-count"),
      ).toHaveText("検索結果: 100 / 全 500 作品");
      await expect(
        page.getByTestId("bookshelf-search-result-item"),
      ).toHaveCount(50);
      await expect(
        page.getByTestId("bookshelf-search-overflow-notice"),
      ).toHaveText(
        "他 50 件の結果があります。「本棚に適用」で全件確認できます",
      );

      // 2. 複合フィルタ（キーワード + 館 + 読書状態 + タグ複数 AND）最終条件確定時の応答計測
      await page
        .locator(
          '[data-testid="bookshelf-search-wing-chip"][data-root-folder-id="bench-root-2"]',
        )
        .click();
      await page.getByTestId("bookshelf-search-status-reading").click();
      await page
        .locator(
          '[data-testid="bookshelf-search-tag-chip"][data-tag="ファンタジー"]',
        )
        .click();

      const { compositeMs, compositeMatchedCount } = await page.evaluate(
        async () => {
          const countEl = document.querySelector(
            '[data-testid="bookshelf-search-result-count"]',
          );
          const beforeText = countEl?.textContent ?? "";
          const tagButton = document.querySelector<HTMLButtonElement>(
            '[data-testid="bookshelf-search-tag-chip"][data-tag="冒険"]',
          );
          if (!tagButton) {
            throw new Error("tag chip 冒険 not found");
          }

          const start = performance.now();
          tagButton.click();

          await new Promise<void>((resolve, reject) => {
            const check = () => {
              const pressed = tagButton.getAttribute("aria-pressed");
              const afterText =
                document.querySelector(
                  '[data-testid="bookshelf-search-result-count"]',
                )?.textContent ?? "";
              if (pressed === "true" && afterText !== beforeText) {
                resolve();
                return;
              }
              if (performance.now() - start > 5_000) {
                reject(new Error("Timed out waiting for composite search DOM"));
                return;
              }
              requestAnimationFrame(check);
            };
            requestAnimationFrame(check);
          });

          const elapsed = performance.now() - start;
          const matchedCount = document.querySelectorAll(
            '[data-testid="bookshelf-search-result-item"]',
          ).length;
          return {
            compositeMs: elapsed,
            compositeMatchedCount: matchedCount,
          };
        },
      );
      expect(compositeMatchedCount).toBe(4);
      await expect(
        page.getByTestId("bookshelf-search-result-count"),
      ).toHaveText("検索結果: 4 / 全 500 作品");

      // ダイアログを閉じる
      await page.getByTestId("bookshelf-search-close-button").click();
      await expect(page.getByTestId("bookshelf-search-modal")).toHaveCount(0);

      // 3. 五十音ソート切替（500シリーズ / 5,000冊）応答計測
      const sortTitleAscMs = await page.evaluate(async () => {
        const select = document.querySelector<HTMLSelectElement>(
          '[data-testid="bookshelf-sort-select"]',
        );
        if (!select) {
          throw new Error("bookshelf-sort-select not found");
        }
        const valueSetter = Object.getOwnPropertyDescriptor(
          HTMLSelectElement.prototype,
          "value",
        )?.set;
        if (!valueSetter) {
          throw new Error("HTMLSelectElement value setter not found");
        }

        const start = performance.now();
        valueSetter.call(select, "titleAsc");
        select.dispatchEvent(new Event("change", { bubbles: true }));

        await new Promise<void>((resolve, reject) => {
          const check = () => {
            const firstId = document
              .querySelector('[data-testid="series-card"]')
              ?.getAttribute("data-series-id");
            if (firstId === "bench-series-0000") {
              resolve();
              return;
            }
            if (performance.now() - start > 5_000) {
              reject(new Error("Timed out waiting for titleAsc sort DOM"));
              return;
            }
            requestAnimationFrame(check);
          };
          requestAnimationFrame(check);
        });
        return performance.now() - start;
      });

      await expect(page.getByTestId("series-card").first()).toHaveAttribute(
        "data-series-id",
        "bench-series-0000",
      );

      // 実測値を test.info().annotations へ記録
      test.info().annotations.push(
        {
          type: "ho14-search-preview-ms",
          description: `${searchPreviewMs.toFixed(1)}ms (500 series / 5,000 volumes, 100 hits -> top 50 preview + overflow notice)`,
        },
        {
          type: "ho14-composite-search-ms",
          description: `${compositeMs.toFixed(1)}ms (query + root + status + 2 tags AND, ${compositeMatchedCount} hits)`,
        },
        {
          type: "ho14-sort-title-asc-ms",
          description: `${sortTitleAscMs.toFixed(1)}ms (500 series / 5,000 volumes -> titleAsc)`,
        },
      );

      // NFR-03: ネットワーク通信ゼロ（0 リクエスト）
      expect(observedRequests).toEqual([]);

      // CI 健全性上限（< 500ms）
      expect(searchPreviewMs).toBeLessThan(500);
      expect(compositeMs).toBeLessThan(500);
      expect(sortTitleAscMs).toBeLessThan(500);
    } finally {
      page.off("request", onRequest);
    }

    expect(pageErrors).toEqual([]);
  });
});
