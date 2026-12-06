import {
  expect,
  test,
  type BrowserContext,
  type Locator,
  type Page,
} from "@playwright/test";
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
  openDetailFromShelfTile,
  quickReadFromShelfTile,
  resetTestDatabase,
  trackPageErrors,
  waitForServicesReady,
} from "./helpers";

async function openAllWingsView(page: Page): Promise<void> {
  await expect(page.getByTestId("library-entrance-view")).toBeVisible();
  await page.getByTestId("header-search-button").click();
  await page.getByTestId("bookshelf-search-apply-button").click();
  await expect(page.getByTestId("library-breadcrumb-bar")).toBeVisible();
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

function getCollectionPillCountBadge(pill: Locator): Locator {
  return pill.locator(":scope > span").nth(2);
}

interface SeedCollectionsCatalogPayload {
  readonly roots: readonly DriveSyncRootRecord[];
  readonly series: readonly SeriesRecord[];
  readonly volumes: readonly VolumeRecord[];
  readonly progress?: readonly ReadingProgressRecord[];
  readonly collections?: readonly CollectionRecord[];
  readonly seriesCollections?: readonly SeriesCollectionRecord[];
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

function makeCollection(
  id: string,
  name: string,
  kind: CollectionRecord["kind"],
  sortOrder: number,
  overrides: Partial<CollectionRecord> = {},
): CollectionRecord {
  const now = 1_760_000_000_000;
  return {
    id,
    name,
    kind,
    smartFilterJson: null,
    sortOrder,
    createdAt: now + sortOrder * 1_000,
    updatedAt: now + sortOrder * 1_000,
    deletedAt: null,
    ...overrides,
  };
}

async function seedIndexedDbCatalog(
  page: Page,
  payload: SeedCollectionsCatalogPayload,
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

async function readAllIndexedDbRecords<T>(
  page: Page,
  storeName: "collections" | "seriesCollections",
): Promise<T[]> {
  return page.evaluate(async (name) => {
    return await new Promise<T[]>((resolve, reject) => {
      const request = indexedDB.open("ExLibrisDB");
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const database = request.result;
        const tx = database.transaction(name, "readonly");
        const getAllReq = tx.objectStore(name).getAll();
        getAllReq.onerror = () => {
          database.close();
          reject(getAllReq.error);
        };
        getAllReq.onsuccess = () => {
          const rows = (getAllReq.result as T[]) ?? [];
          database.close();
          resolve(rows);
        };
      };
    });
  }, storeName);
}

async function getSeriesCardIds(page: Page): Promise<string[]> {
  return page
    .getByTestId("series-card")
    .evaluateAll((elements) =>
      elements.map((el) => el.getAttribute("data-series-id") ?? ""),
    );
}

async function getShelfBookTileIds(page: Page): Promise<string[]> {
  return page
    .getByTestId("shelf-book-tile")
    .evaluateAll((elements) =>
      elements.map((el) => el.getAttribute("data-series-id") ?? ""),
    );
}

async function getManagerItemNames(page: Page): Promise<string[]> {
  return page
    .getByTestId("collection-manager-item")
    .evaluateAll((elements) =>
      elements.map((el) => el.querySelectorAll("span")[1]?.textContent ?? ""),
    );
}

test.describe("SCN-09: カスタム / スマートコレクション基盤・SCR-02所属設定・AND併用・破損耐性・5,000冊回帰結合検証", () => {
  test("(1) SCR-01 CollectionManagerModal での手動コレクション CRUD・正規化重複拒否・↑/↓並び替え・選択中削除時の自動復帰・Tombstone 永続化", async ({
    page,
  }) => {
    test.setTimeout(60_000);
    const pageErrors = trackPageErrors(page);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/");
    await waitForServicesReady(page);
    await resetTestDatabase(page);

    await seedIndexedDbCatalog(page, {
      roots: [makeRoot("root-crud", "CRUD検証本棚")],
      series: [
        makeSeries("s-crud-1", "サンプル作品A"),
        makeSeries("s-crud-2", "サンプル作品B"),
      ],
      volumes: [
        makeVolume("v-crud-1", "s-crud-1", "root-crud", 1),
        makeVolume("v-crud-2", "s-crud-2", "root-crud", 1),
      ],
    });
    await page.reload();
    await waitForServicesReady(page);
    await enterWingFromEntrance(page);
    await expect(page.getByTestId("bookshelf-series-count")).toHaveText(
      "2 作品",
    );

    const openMyShelvesL1 = async (): Promise<void> => {
      await page
        .locator('[data-testid="quick-rail-item"][data-stack-id="my-shelves"]')
        .click();
      await expect(page.getByTestId("library-kinetic-stage")).toHaveAttribute(
        "data-active-stack-id",
        "my-shelves",
      );
      await page
        .locator(
          '[data-testid="library-stack-unit"][data-stack-id="my-shelves"]',
        )
        .evaluate((el) =>
          Promise.all(
            el
              .getAnimations()
              .map((animation) => animation.finished.catch(() => undefined)),
          ),
        );
    };
    const getSubBayTitles = (): Promise<string[]> =>
      page
        .getByTestId("library-sub-bay-card")
        .evaluateAll((nodes) =>
          nodes.map(
            (node) =>
              node.querySelector(".font-bold")?.textContent?.trim() ?? "",
          ),
        );

    await openMyShelvesL1();

    // 1. 「棚を管理」を開く（初期 0 件）
    await page.getByTestId("bookshelf-manage-collections-button").click();
    await expect(page.getByTestId("collection-manager-modal")).toBeVisible();
    await expect(page.getByTestId("collection-manager-empty")).toBeVisible();

    // 2. 手動コレクションを複数作成
    const createInput = page.getByTestId("collection-create-name-input");
    const createSubmit = page.getByTestId("collection-create-submit-button");

    await createInput.fill("Favorite Shelf");
    await createSubmit.click();
    await expect(page.getByTestId("collection-manager-item")).toHaveCount(1);

    await createInput.fill("積読リスト");
    await createSubmit.click();
    await expect(page.getByTestId("collection-manager-item")).toHaveCount(2);

    await createInput.fill("週末イッキ読み");
    await createSubmit.click();
    await expect(page.getByTestId("collection-manager-item")).toHaveCount(3);
    expect(await getManagerItemNames(page)).toEqual([
      "Favorite Shelf",
      "積読リスト",
      "週末イッキ読み",
    ]);

    // 3. アクティブ同名重複拒否（NFKC・連続空白圧縮・大文字小文字正規化一致）
    await createInput.fill("　ｆａｖｏｒｉｔｅ   ｓｈｅｌｆ ");
    await createSubmit.click();
    await expect(page.getByTestId("collection-manager-error")).toBeVisible();
    await expect(page.getByTestId("collection-manager-item")).toHaveCount(3);

    // 4. インラインリネーム（「積読リスト」→「あとで読む」）
    const secondItem = page.getByTestId("collection-manager-item").nth(1);
    await secondItem.getByTestId("collection-rename-button").click();
    const renameInput = page.getByTestId("collection-rename-input");
    await renameInput.fill("あとで読む");
    await page.getByTestId("collection-rename-save-button").click();
    await expect(page.getByTestId("collection-rename-input")).toHaveCount(0);
    expect(await getManagerItemNames(page)).toEqual([
      "Favorite Shelf",
      "あとで読む",
      "週末イッキ読み",
    ]);

    // 5. ↑/↓ 並び替え（「週末イッキ読み」を 2 回上へ移動して先頭へ）
    const thirdItem = page.getByTestId("collection-manager-item").nth(2);
    await thirdItem.getByTestId("collection-move-up-button").click();
    await expect
      .poll(() => getManagerItemNames(page))
      .toEqual(["Favorite Shelf", "週末イッキ読み", "あとで読む"]);

    const movedItem = page.getByTestId("collection-manager-item").nth(1);
    await movedItem.getByTestId("collection-move-up-button").click();
    await expect
      .poll(() => getManagerItemNames(page))
      .toEqual(["週末イッキ読み", "Favorite Shelf", "あとで読む"]);

    await page.getByTestId("collection-manager-close-button").click();
    await expect(page.getByTestId("collection-manager-modal")).toHaveCount(0);
    expect(await getSubBayTitles()).toEqual([
      "週末イッキ読み",
      "Favorite Shelf",
      "あとで読む",
    ]);

    // 6. リロード後の永続化確認
    await page.reload();
    await waitForServicesReady(page);
    await enterWingFromEntrance(page);
    await openMyShelvesL1();
    await expect(page.getByTestId("library-sub-bay-card")).toHaveCount(3);
    expect(await getSubBayTitles()).toEqual([
      "週末イッキ読み",
      "Favorite Shelf",
      "あとで読む",
    ]);

    // 7. 「あとで読む」に所属データを紐付けた上で L2 ダイブし、インライン確認付き論理削除を実行
    const targetSubBay = page
      .getByTestId("library-sub-bay-card")
      .filter({ hasText: "あとで読む" });
    const targetL2StackId =
      (await targetSubBay.getAttribute("data-l2-stack-id")) ?? "";
    const targetCollectionId = targetL2StackId.replace(/^collection:/, "");
    expect(targetCollectionId.length).toBeGreaterThan(0);

    await page.evaluate(async (collectionId) => {
      const repo = window.__exLibrisServices?.collectionsRepo;
      if (!repo) {
        throw new Error("collectionsRepo is not available");
      }
      await repo.setSeriesCollections("s-crud-1", [collectionId]);
    }, targetCollectionId);
    await page.reload();
    await waitForServicesReady(page);
    await enterWingFromEntrance(page);
    await openMyShelvesL1();

    const reloadedTargetSubBay = page.locator(
      `[data-testid="library-sub-bay-card"][data-l2-stack-id="collection:${targetCollectionId}"]`,
    );
    await reloadedTargetSubBay.click();
    await expect(page.getByTestId("library-kinetic-stage")).toHaveAttribute(
      "data-layer-depth",
      "2",
    );
    await expect(page.getByTestId("bookshelf-series-count")).toHaveText(
      "1 作品",
    );
    expect(await getShelfBookTileIds(page)).toEqual(["s-crud-1"]);

    // all-filtered ビューへ切替し、削除対象ピルを選択 (aria-pressed="true") した状態からインライン確認付き論理削除を実行 (AC-BS-19)
    await page.getByTestId("header-entrance-button").click();
    await openAllWingsView(page);
    const targetPill = page.locator(
      `[data-testid="collection-pill"][data-collection-id="${targetCollectionId}"]`,
    );
    await targetPill.click();
    await expect(targetPill).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByTestId("bookshelf-series-count")).toHaveText(
      "絞り込み中: 1 / 全 2 作品（1 / 2 冊）",
    );
    expect(await getSeriesCardIds(page)).toEqual(["s-crud-1"]);

    await page.getByTestId("bookshelf-manage-collections-button").click();
    const deleteTargetRow = page.locator(
      `[data-testid="collection-manager-item"][data-collection-id="${targetCollectionId}"]`,
    );
    await deleteTargetRow.getByTestId("collection-delete-button").click();
    await expect(
      deleteTargetRow.getByTestId("collection-confirm-delete-button"),
    ).toBeVisible();
    await deleteTargetRow
      .getByTestId("collection-confirm-delete-button")
      .click();

    await expect(page.getByTestId("collection-manager-item")).toHaveCount(2);
    await page.getByTestId("collection-manager-close-button").click();
    await expect(page.getByTestId("collection-manager-modal")).toHaveCount(0);

    // 選択中コレクション削除後は collection-pill-all が自動選択状態へ復帰し、全作品表示へ戻る
    await expect(page.getByTestId("collection-pill-all")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await expect(page.getByTestId("bookshelf-series-count")).toHaveText(
      "全 2 作品 / 2 冊",
    );
    expect(await getSeriesCardIds(page)).toEqual(["s-crud-1", "s-crud-2"]);

    // 館内マイ書架 L1 でも削除済み棚が除外されていること
    await page.getByTestId("header-entrance-button").click();
    await enterWingFromEntrance(page);
    await openMyShelvesL1();
    await expect(page.getByTestId("library-sub-bay-card")).toHaveCount(2);
    expect(await getSubBayTitles()).toEqual([
      "週末イッキ読み",
      "Favorite Shelf",
    ]);

    // Tombstone 検証（collections & seriesCollections の双方に deletedAt !== null が残る）
    const allCollections = await readAllIndexedDbRecords<CollectionRecord>(
      page,
      "collections",
    );
    const deletedCollection = allCollections.find(
      (c) => c.id === targetCollectionId,
    );
    expect(deletedCollection).toBeDefined();
    expect(deletedCollection?.deletedAt).not.toBeNull();

    const allMemberships =
      await readAllIndexedDbRecords<SeriesCollectionRecord>(
        page,
        "seriesCollections",
      );
    const deletedMembership = allMemberships.find(
      (m) => m.collectionId === targetCollectionId && m.seriesId === "s-crud-1",
    );
    expect(deletedMembership).toBeDefined();
    expect(deletedMembership?.deletedAt).not.toBeNull();

    // リロード後も削除状態が永続化
    await page.reload();
    await waitForServicesReady(page);
    await enterWingFromEntrance(page);
    await openMyShelvesL1();
    await expect(page.getByTestId("library-sub-bay-card")).toHaveCount(2);
    expect(await getSubBayTitles()).toEqual([
      "週末イッキ読み",
      "Favorite Shelf",
    ]);

    expect(pageErrors).toEqual([]);
  });

  test("(2) SCR-02 SeriesCollectionsModal での複数手動棚所属・その場新規作成・解除 ＆ SCR-01 マイ書架 L1/L2 連動・TR-01/05/02b/08/03/09 往復 ＆ popstate 復元", async ({
    page,
    context,
  }) => {
    const pageErrors = trackPageErrors(page);
    await page.setViewportSize({ width: 1280, height: 800 });

    const archiveBytes = buildSyntheticThreePageArchive();
    await installDriveMediaRangeRoute(
      context,
      new Map([["drive-v-sd-1", archiveBytes]]),
    );

    await page.goto("/");
    await waitForServicesReady(page);
    await resetTestDatabase(page);

    // TR-02b クイック起動で Drive 巻を開くためモック Google ログイン
    await signInMockGoogle(page);

    await seedIndexedDbCatalog(page, {
      roots: [makeRoot("root-sd", "詳細連動本棚")],
      series: [
        makeSeries("s-sd-1", "名作シリーズ1", { titleReading: "めいさく1" }),
        makeSeries("s-sd-2", "名作シリーズ2", { titleReading: "めいさく2" }),
        makeSeries("s-sd-3", "名作シリーズ3", { titleReading: "めいさく3" }),
      ],
      volumes: [
        makeVolume("v-sd-1", "s-sd-1", "root-sd", 1, {
          driveFileId: "drive-v-sd-1",
          fileSize: archiveBytes.byteLength,
        }),
        makeVolume("v-sd-2", "s-sd-2", "root-sd", 1),
        makeVolume("v-sd-3", "s-sd-3", "root-sd", 1),
      ],
      collections: [makeCollection("col-masterpiece", "名作棚", "manual", 0)],
    });
    await page.reload();
    await waitForServicesReady(page);
    await enterWingFromEntrance(page);

    // 1. SCR-01 -> SCR-02 (TR-01)
    await openDetailFromShelfTile(
      page,
      page.locator('[data-testid="shelf-book-tile"][data-series-id="s-sd-1"]'),
    );
    await expect(page).toHaveURL(/\/series\/s-sd-1$/);
    await expect(page.getByTestId("series-detail-collections")).toHaveCount(0);

    // 2. 「コレクション設定」を開き、既存手動棚チェック＋その場新規手動棚作成（自動チェック ON）→ 保存
    await page.getByTestId("series-open-collections-button").click();
    const modal = page.getByRole("dialog", { name: "コレクション設定" });
    await expect(modal).toBeVisible();

    const existingCheckbox = page.locator(
      '[data-testid="series-collections-checkbox"][data-collection-id="col-masterpiece"]',
    );
    await existingCheckbox.check();
    await expect(existingCheckbox).toBeChecked();

    await page
      .getByTestId("series-collections-quick-create-input")
      .fill("殿堂入り");
    await page.getByTestId("series-collections-quick-create-button").click();

    await expect(page.getByTestId("series-collections-checkbox")).toHaveCount(
      2,
    );
    // 新規作成された「殿堂入り」が自動チェックされていること
    const quickCreatedCheckbox = page
      .getByTestId("series-collections-checkbox")
      .nth(1);
    await expect(quickCreatedCheckbox).toBeChecked();

    await page.getByTestId("series-collections-save-button").click();
    await expect(modal).toHaveCount(0);

    // 3. SeriesSummaryCard に両所属チップが表示され、リロード後も永続化される
    const chipsList = page.getByTestId("series-detail-collections");
    await expect(chipsList).toBeVisible();
    await expect(chipsList).toContainText("名作棚");
    await expect(chipsList).toContainText("殿堂入り");

    await page.reload();
    await waitForServicesReady(page);
    await expect(page.getByTestId("series-detail-collections")).toContainText(
      "名作棚",
    );
    await expect(page.getByTestId("series-detail-collections")).toContainText(
      "殿堂入り",
    );

    // 4. 解除操作：「名作棚」のチェックを外して保存 → 「殿堂入り」のみ残る
    await page.getByTestId("series-open-collections-button").click();
    await expect(modal).toBeVisible();
    await page
      .locator(
        '[data-testid="series-collections-checkbox"][data-collection-id="col-masterpiece"]',
      )
      .uncheck();
    await page.getByTestId("series-collections-save-button").click();
    await expect(modal).toHaveCount(0);

    await expect(
      page.getByTestId("series-detail-collections"),
    ).not.toContainText("名作棚");
    await expect(page.getByTestId("series-detail-collections")).toContainText(
      "殿堂入り",
    );

    // 5. SCR-01 へ復帰（TR-05）→ マイ書架 L1 件数完全一致検証 ＆ L2 ダイブ
    await page.getByTestId("series-detail-back-button").click();
    await expect(page).toHaveURL(/\/$/);
    await enterWingFromEntrance(page);
    await page
      .locator('[data-testid="quick-rail-item"][data-stack-id="my-shelves"]')
      .click();

    const masterpieceSubBay = page.locator(
      '[data-testid="library-sub-bay-card"][data-l2-stack-id="collection:col-masterpiece"]',
    );
    await expect(masterpieceSubBay).toContainText("名作棚");
    await expect(masterpieceSubBay).toContainText("0 作品");

    const hallOfFameSubBay = page
      .getByTestId("library-sub-bay-card")
      .filter({ hasText: "殿堂入り" });
    await expect(hallOfFameSubBay).toContainText("1 作品");
    await hallOfFameSubBay.click();

    await expect(page.getByTestId("library-kinetic-stage")).toHaveAttribute(
      "data-layer-depth",
      "2",
    );
    await expect(page.getByTestId("library-breadcrumb-bar")).toContainText(
      "殿堂入り",
    );
    await expect(page.getByTestId("bookshelf-series-count")).toHaveText(
      "1 作品",
    );
    expect(await getShelfBookTileIds(page)).toEqual(["s-sd-1"]);

    // 6. TR-01 -> TR-05 往復 ＆ ブラウザ履歴 popstate (goForward/goBack) で L2 選択棚が復元される（R1-23）
    await openDetailFromShelfTile(
      page,
      page.locator('[data-testid="shelf-book-tile"][data-series-id="s-sd-1"]'),
    );
    await expect(page).toHaveURL(/\/series\/s-sd-1$/);
    await page.getByTestId("series-detail-back-button").click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByTestId("library-kinetic-stage")).toHaveAttribute(
      "data-layer-depth",
      "2",
    );
    await expect(page.getByTestId("library-breadcrumb-bar")).toContainText(
      "殿堂入り",
    );
    await expect(page.getByTestId("bookshelf-series-count")).toHaveText(
      "1 作品",
    );
    expect(await getShelfBookTileIds(page)).toEqual(["s-sd-1"]);

    await page.goForward();
    await expect(page).toHaveURL(/\/series\/s-sd-1$/);
    await page.goBack();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByTestId("library-kinetic-stage")).toHaveAttribute(
      "data-layer-depth",
      "2",
    );
    await expect(page.getByTestId("library-breadcrumb-bar")).toContainText(
      "殿堂入り",
    );
    await expect(page.getByTestId("bookshelf-series-count")).toHaveText(
      "1 作品",
    );
    expect(await getShelfBookTileIds(page)).toEqual(["s-sd-1"]);

    // 7. R1-10: コレクション L2 からの SCR-03 クイック起動（TR-02b）→ TR-08 復帰で L2 棚＆件数が復元される
    await quickReadFromShelfTile(
      page,
      page.locator('[data-testid="shelf-book-tile"][data-series-id="s-sd-1"]'),
    );
    await expect(page).toHaveURL(/\/read\/volume\/v-sd-1$/);
    await expect(page.getByTestId("reader-canvas")).toHaveAttribute(
      "data-rendered-page",
      "0",
      { timeout: 15_000 },
    );
    await page.keyboard.press("Escape");
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByTestId("library-kinetic-stage")).toHaveAttribute(
      "data-layer-depth",
      "2",
    );
    await expect(page.getByTestId("library-breadcrumb-bar")).toContainText(
      "殿堂入り",
    );
    await expect(page.getByTestId("bookshelf-series-count")).toHaveText(
      "1 作品",
    );
    expect(await getShelfBookTileIds(page)).toEqual(["s-sd-1"]);

    // 8. TR-03 -> TR-09 往復でも L2 選択棚が復元される
    await page.getByTestId("header-settings-button").click();
    await expect(page).toHaveURL(/\/settings$/);
    await page.getByTestId("settings-back-button").click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByTestId("library-kinetic-stage")).toHaveAttribute(
      "data-layer-depth",
      "2",
    );
    await expect(page.getByTestId("library-breadcrumb-bar")).toContainText(
      "殿堂入り",
    );
    await expect(page.getByTestId("bookshelf-series-count")).toHaveText(
      "1 作品",
    );
    expect(await getShelfBookTileIds(page)).toEqual(["s-sd-1"]);

    expect(pageErrors).toEqual([]);
  });

  test("(3) スマート棚保存・管理モーダル条件編集・AND 併用・破損/プロトタイプ汚染フォールバック＆修復・失効 rootFolderId 0件評価＆再有効化復活", async ({
    page,
  }) => {
    const pageErrors = trackPageErrors(page);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/");
    await waitForServicesReady(page);
    await resetTestDatabase(page);

    await seedIndexedDbCatalog(page, {
      roots: [makeRoot("root-a", "第一書庫"), makeRoot("root-b", "第二書庫")],
      series: [
        makeSeries("s-frieren", "葬送のフリーレン", {
          titleReading: "そうそうのふりーれん",
          publisher: "小学館",
          tags: ["ファンタジー", "冒険"],
        }),
        makeSeries("s-dungeon", "ダンジョン飯", {
          titleReading: "だんじょんめし",
          publisher: "KADOKAWA",
          tags: ["ファンタジー", "グルメ"],
        }),
        makeSeries("s-akira", "AKIRA", {
          titleReading: "あきら",
          publisher: "講談社",
          tags: ["SF", "アクション"],
        }),
      ],
      volumes: [
        makeVolume("v-frieren-1", "s-frieren", "root-a", 1),
        makeVolume("v-dungeon-1", "s-dungeon", "root-a", 1),
        makeVolume("v-akira-1", "s-akira", "root-b", 1),
      ],
      progress: [
        makeProgress("v-frieren-1", "reading"),
        makeProgress("v-dungeon-1", "reading"),
        makeProgress("v-akira-1", "completed"),
      ],
      collections: [makeCollection("col-existing", "既存棚", "manual", 0)],
    });
    await page.reload();
    await waitForServicesReady(page);
    await openAllWingsView(page);

    // 1. BookshelfSearchModal: 空条件時は「スマート棚として保存」が disabled
    await page.getByTestId("header-search-button").click();
    await expect(page.getByTestId("bookshelf-search-modal")).toBeVisible();
    await expect(
      page.getByTestId("bookshelf-search-save-smart-button"),
    ).toBeDisabled();

    // 2. 複合条件（タグ「ファンタジー」＋読書中）を指定 → 同名重複エラー時の入力値維持確認 → 正常保存
    await page
      .locator(
        '[data-testid="bookshelf-search-tag-chip"][data-tag="ファンタジー"]',
      )
      .click();
    await page.getByTestId("bookshelf-search-status-reading").click();
    await expect(
      page.getByTestId("bookshelf-search-save-smart-button"),
    ).toBeEnabled();

    await page.getByTestId("bookshelf-search-save-smart-button").click();
    const smartNameInput = page.getByTestId(
      "bookshelf-search-smart-name-input",
    );
    await smartNameInput.fill("既存棚");
    await page
      .getByTestId("bookshelf-search-smart-save-confirm-button")
      .click();
    await expect(
      page.getByTestId("bookshelf-search-smart-error"),
    ).toBeVisible();
    // エラー後もフォーム入力値が消失せず維持されること
    await expect(smartNameInput).toHaveValue("既存棚");

    await smartNameInput.fill("読書中ファンタジー");
    await page
      .getByTestId("bookshelf-search-smart-save-confirm-button")
      .click();
    await expect(page.getByTestId("bookshelf-search-modal")).toHaveCount(0);

    // ピルバーへ即時反映＆絞り込み表示
    const smartPill = page
      .getByTestId("collection-pill")
      .filter({ hasText: "読書中ファンタジー" });
    await expect(smartPill).toBeVisible();
    await expect(smartPill).toHaveAttribute("data-collection-kind", "smart");
    await expect(getCollectionPillCountBadge(smartPill)).toHaveText("2");

    await smartPill.click();
    await expect(page.getByTestId("bookshelf-series-count")).toHaveText(
      "絞り込み中: 2 / 全 3 作品（2 / 3 冊）",
    );
    expect(await getSeriesCardIds(page)).toEqual(
      expect.arrayContaining(["s-frieren", "s-dungeon"]),
    );

    // 3. AND 併用絞り込み（スマート棚 × appliedFilter）＆「絞り込み解除」時にコレクション選択が維持される
    await page.getByTestId("header-search-button").click();
    await page.getByTestId("bookshelf-search-reset-button").click();
    await page.getByTestId("bookshelf-search-input").fill("フリーレン");
    await page.getByTestId("bookshelf-search-apply-button").click();

    await expect(page.getByTestId("bookshelf-series-count")).toHaveText(
      "絞り込み中: 1 / 全 3 作品（1 / 3 冊）",
    );
    expect(await getSeriesCardIds(page)).toEqual(["s-frieren"]);

    // ツールバー「絞り込み解除」→ appliedFilter のみ解除され、スマート棚選択は維持
    await page.getByTestId("bookshelf-clear-filter-button").click();
    await expect(smartPill).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByTestId("bookshelf-series-count")).toHaveText(
      "絞り込み中: 2 / 全 3 作品（2 / 3 冊）",
    );

    // 4. 管理モーダル「条件を編集」→ 単一モーダルで編集モード表示＆条件上書き更新
    await page.getByTestId("bookshelf-manage-collections-button").click();
    await expect(page.getByTestId("collection-manager-modal")).toBeVisible();
    const smartManagerRow = page
      .getByTestId("collection-manager-item")
      .filter({ hasText: "読書中ファンタジー" });
    await smartManagerRow.getByTestId("collection-edit-filter-button").click();

    // 管理モーダルが閉じて単一モーダル化、編集バナー表示、「本棚に適用」「スマート棚として保存」非表示
    await expect(page.getByTestId("collection-manager-modal")).toHaveCount(0);
    await expect(page.getByTestId("bookshelf-search-modal")).toBeVisible();
    await expect(
      page.getByTestId("bookshelf-search-editing-banner"),
    ).toContainText("読書中ファンタジー");
    await expect(page.getByTestId("bookshelf-search-apply-button")).toHaveCount(
      0,
    );
    await expect(
      page.getByTestId("bookshelf-search-save-smart-button"),
    ).toHaveCount(0);
    await expect(
      page.getByTestId("bookshelf-search-update-smart-button"),
    ).toBeVisible();

    // 条件を「SF」へ上書き更新
    await page.getByTestId("bookshelf-search-reset-button").click();
    await page
      .locator('[data-testid="bookshelf-search-tag-chip"][data-tag="SF"]')
      .click();
    await page.getByTestId("bookshelf-search-update-smart-button").click();
    await expect(page.getByTestId("bookshelf-search-modal")).toHaveCount(0);

    await expect(getCollectionPillCountBadge(smartPill)).toHaveText("1");
    await expect(page.getByTestId("bookshelf-series-count")).toHaveText(
      "絞り込み中: 1 / 全 3 作品（1 / 3 冊）",
    );
    expect(await getSeriesCardIds(page)).toEqual(["s-akira"]);

    // 5. プロトタイプ汚染ペイロード＆破損 JSON スマート棚の安全フォールバック＆編集修復
    await seedIndexedDbCatalog(page, {
      roots: [],
      series: [],
      volumes: [],
      collections: [
        makeCollection("col-proto", "汚染ペイロード棚", "smart", 10, {
          smartFilterJson: '{"__proto__":{"polluted":true}}',
        }),
        makeCollection("col-corrupt", "破損JSON棚", "smart", 11, {
          smartFilterJson: "{broken-json",
        }),
        makeCollection("col-root-b", "第二書庫棚", "smart", 12, {
          smartFilterJson: JSON.stringify({
            version: 1,
            criteria: {
              query: "",
              rootFolderId: "root-b",
              readStatus: "all",
              tags: [],
            },
          }),
        }),
      ],
    });
    await page.reload();
    await waitForServicesReady(page);
    await openAllWingsView(page);

    // Object.prototype が汚染されていないこと
    const isPolluted = await page.evaluate(
      () => (({}) as Record<string, unknown>).polluted !== undefined,
    );
    expect(isPolluted).toBe(false);

    // 両破損棚に broken バッジが表示され、0 件＆破損案内（「条件を編集」付き）へ安全フォールバック
    const protoPill = page.locator(
      '[data-testid="collection-pill"][data-collection-id="col-proto"]',
    );
    const corruptPill = page.locator(
      '[data-testid="collection-pill"][data-collection-id="col-corrupt"]',
    );
    await expect(
      protoPill.getByTestId("collection-pill-broken-badge"),
    ).toBeVisible();
    await expect(
      corruptPill.getByTestId("collection-pill-broken-badge"),
    ).toBeVisible();

    await protoPill.click();
    await expect(
      page.getByTestId("bookshelf-filter-empty-state"),
    ).toBeVisible();
    await expect(
      page.getByTestId("bookshelf-broken-collection-edit-button"),
    ).toBeVisible();

    // 破損案内の「条件を編集」から正常条件へ修復
    await page.getByTestId("bookshelf-broken-collection-edit-button").click();
    await expect(page.getByTestId("bookshelf-search-modal")).toBeVisible();
    await page
      .locator('[data-testid="bookshelf-search-tag-chip"][data-tag="グルメ"]')
      .click();
    await page.getByTestId("bookshelf-search-update-smart-button").click();
    await expect(page.getByTestId("bookshelf-search-modal")).toHaveCount(0);

    await expect(
      protoPill.getByTestId("collection-pill-broken-badge"),
    ).toHaveCount(0);
    await expect(getCollectionPillCountBadge(protoPill)).toHaveText("1");
    expect(await getSeriesCardIds(page)).toEqual(["s-dungeon"]);

    // 6. 失効 rootFolderId を参照するスマート棚：条件書き換えなしで 0 件評価 → ルート再有効化で自動復活
    const rootBPill = page.locator(
      '[data-testid="collection-pill"][data-collection-id="col-root-b"]',
    );
    await expect(getCollectionPillCountBadge(rootBPill)).toHaveText("1");
    await rootBPill.click();
    expect(await getSeriesCardIds(page)).toEqual(["s-akira"]);

    // SCR-04 で root-b を無効化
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
              const db = req.result;
              const tx = db.transaction("driveSyncRoots", "readonly");
              const getReq = tx.objectStore("driveSyncRoots").get("root-b");
              getReq.onsuccess = () => {
                db.close();
                resolve(
                  (getReq.result as { enabled?: number } | undefined)
                    ?.enabled ?? null,
                );
              };
              getReq.onerror = () => {
                db.close();
                reject(getReq.error);
              };
            };
          });
        }),
      )
      .toBe(0);

    await page.getByTestId("settings-back-button").click();
    await expect(page).toHaveURL(/\/$/);
    await expect(getCollectionPillCountBadge(rootBPill)).toHaveText("0");
    await expect(
      page.getByTestId("bookshelf-filter-empty-state"),
    ).toBeVisible();

    // DB 上のスマート条件（rootFolderId: "root-b"）が勝手に書き換えられていないこと
    const storedAfterDisable = (
      await readAllIndexedDbRecords<CollectionRecord>(page, "collections")
    ).find((c) => c.id === "col-root-b");
    expect(storedAfterDisable?.smartFilterJson).toContain('"root-b"');

    // SCR-04 で root-b を再有効化 → TR-09 復帰で自動復活
    await page.getByTestId("header-settings-button").click();
    await expect(page).toHaveURL(/\/settings$/);
    await rootBRow.getByTestId("toggle-sync-root-button").click();
    await expect(rootBRow.getByTestId("toggle-sync-root-button")).toHaveText(
      "同期: 有効",
    );
    await expect
      .poll(() =>
        page.evaluate(async () => {
          return new Promise<number | null>((resolve, reject) => {
            const req = indexedDB.open("ExLibrisDB");
            req.onerror = () => reject(req.error);
            req.onsuccess = () => {
              const db = req.result;
              const tx = db.transaction("driveSyncRoots", "readonly");
              const getReq = tx.objectStore("driveSyncRoots").get("root-b");
              getReq.onsuccess = () => {
                db.close();
                resolve(
                  (getReq.result as { enabled?: number } | undefined)
                    ?.enabled ?? null,
                );
              };
              getReq.onerror = () => {
                db.close();
                reject(getReq.error);
              };
            };
          });
        }),
      )
      .toBe(1);

    await page.getByTestId("settings-back-button").click();
    await expect(page).toHaveURL(/\/$/);
    await expect(getCollectionPillCountBadge(rootBPill)).toHaveText("1");
    expect(await getSeriesCardIds(page)).toEqual(["s-akira"]);

    expect(pageErrors).toEqual([]);
  });

  test("(4) モーダル優先度 1（保存中・popstateブロック）・優先度 2（Escape / バックドロップ / Android 戻る閉鎖・フォーカス復帰）・優先度 5 minimizeApp()", async ({
    page,
  }) => {
    const pageErrors = trackPageErrors(page);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/");
    await waitForServicesReady(page);
    await resetTestDatabase(page);

    await seedIndexedDbCatalog(page, {
      roots: [makeRoot("root-back", "戻る制御本棚")],
      series: [makeSeries("s-back-1", "戻る制御作品", { tags: ["SF"] })],
      volumes: [makeVolume("v-back-1", "s-back-1", "root-back", 1)],
      collections: [
        makeCollection("col-back-manual", "手動棚A", "manual", 0),
        makeCollection("col-back-smart", "スマート棚A", "smart", 1, {
          smartFilterJson: JSON.stringify({
            version: 1,
            criteria: {
              query: "",
              rootFolderId: null,
              readStatus: "all",
              tags: ["SF"],
            },
          }),
        }),
      ],
    });
    await page.reload();
    await waitForServicesReady(page);
    await enterWingFromEntrance(page);
    await page
      .locator('[data-testid="quick-rail-item"][data-stack-id="my-shelves"]')
      .click();
    await expect(page.getByTestId("library-kinetic-stage")).toHaveAttribute(
      "data-active-stack-id",
      "my-shelves",
    );

    const bookshelfMain = page.getByTestId("bookshelf-main-content");
    const manageBtn = page.getByTestId("bookshelf-manage-collections-button");
    const managerModal = page.getByTestId("collection-manager-modal");
    const searchModal = page.getByTestId("bookshelf-search-modal");

    // A) SCR-01 CollectionManagerModal: inert + Escape / バックドロップ / ハードウェア戻る優先度 2 + フォーカス復帰 (R1-23)
    await manageBtn.click();
    await expect(managerModal).toBeVisible();
    await expect(bookshelfMain).toHaveAttribute("inert", "");
    await page.keyboard.press("Escape");
    await expect(managerModal).toHaveCount(0);
    await expect(bookshelfMain).not.toHaveAttribute("inert", "");
    await expect(manageBtn).toBeFocused();

    await manageBtn.click();
    await expect(managerModal).toBeVisible();
    await page
      .getByTestId("collection-manager-backdrop")
      .click({ position: { x: 8, y: 8 } });
    await expect(managerModal).toHaveCount(0);
    await expect(manageBtn).toBeFocused();

    await manageBtn.click();
    await expect(managerModal).toBeVisible();
    const minimizeAfterManagerBack = await page.evaluate(async () => {
      const bridge = window.__exLibrisServices?.appBridge as
        MockAppBridge | undefined;
      if (!bridge) {
        throw new Error("MockAppBridge is not available");
      }
      await bridge.triggerBackButton();
      return bridge.getMinimizeAppCallCount();
    });
    await expect(managerModal).toHaveCount(0);
    expect(minimizeAfterManagerBack).toBe(0);
    await expect(manageBtn).toBeFocused();

    // B) SCR-01 CollectionManagerModal: 保存中優先度 1 ブロック（ブラウザ popstate 抑止含む）
    await page.evaluate(() => {
      window.history.replaceState(null, "", "/settings");
      window.history.pushState(null, "", "/");
    });

    await manageBtn.click();
    await expect(managerModal).toBeVisible();

    await page.evaluate(() => {
      const repo = window.__exLibrisServices?.collectionsRepo;
      if (!repo) {
        throw new Error("collectionsRepo is not available");
      }
      const originalCreate = repo.createManualCollection.bind(repo);
      let releaseGate: (() => void) | null = null;
      const gatePromise = new Promise<void>((resolve) => {
        releaseGate = resolve;
      });
      (
        window as unknown as { __releaseCreateGate?: () => void }
      ).__releaseCreateGate = () => {
        releaseGate?.();
      };
      repo.createManualCollection = async (name) => {
        await gatePromise;
        repo.createManualCollection = originalCreate;
        return originalCreate(name);
      };
    });

    await page.getByTestId("collection-create-name-input").fill("保存中検証棚");
    await page.getByTestId("collection-create-submit-button").click();
    await expect(
      page.getByTestId("collection-manager-close-button"),
    ).toBeDisabled();

    await page.keyboard.press("Escape");
    await page
      .getByTestId("collection-manager-backdrop")
      .click({ position: { x: 8, y: 8 }, force: true });
    await page.evaluate(async () => {
      const bridge = window.__exLibrisServices?.appBridge as
        MockAppBridge | undefined;
      await bridge?.triggerBackButton();
    });
    await page.goBack();
    await expect(managerModal).toBeVisible();
    await expect(page).toHaveURL(/\/$/);

    await page.evaluate(() => {
      (
        window as unknown as { __releaseCreateGate?: () => void }
      ).__releaseCreateGate?.();
    });
    await expect(
      page.getByTestId("collection-manager-close-button"),
    ).toBeEnabled();
    await expect(page.getByTestId("collection-manager-item")).toHaveCount(3);

    // C) SCR-01 BookshelfSearchModal（編集モード）: inert + 優先度 2 + 保存中優先度 1 (popstate含む) + フォーカス復帰
    await page
      .locator(
        '[data-testid="collection-manager-item"][data-collection-id="col-back-smart"]',
      )
      .getByTestId("collection-edit-filter-button")
      .click();
    await expect(managerModal).toHaveCount(0);
    await expect(searchModal).toBeVisible();
    await expect(bookshelfMain).toHaveAttribute("inert", "");

    // 保存中優先度 1 ブロック（updateSmartCollectionFilter）
    await page.evaluate(() => {
      const repo = window.__exLibrisServices?.collectionsRepo;
      if (!repo) {
        throw new Error("collectionsRepo is not available");
      }
      const originalUpdate = repo.updateSmartCollectionFilter.bind(repo);
      let releaseGate: (() => void) | null = null;
      const gatePromise = new Promise<void>((resolve) => {
        releaseGate = resolve;
      });
      (
        window as unknown as { __releaseUpdateGate?: () => void }
      ).__releaseUpdateGate = () => {
        releaseGate?.();
      };
      repo.updateSmartCollectionFilter = async (id, criteria) => {
        await gatePromise;
        repo.updateSmartCollectionFilter = originalUpdate;
        return originalUpdate(id, criteria);
      };
    });

    await page.getByTestId("bookshelf-search-update-smart-button").click();
    await expect(
      page.getByTestId("bookshelf-search-close-button"),
    ).toBeDisabled();

    await page.keyboard.press("Escape");
    await page
      .getByTestId("bookshelf-search-backdrop")
      .click({ position: { x: 8, y: 8 }, force: true });
    await page.evaluate(async () => {
      const bridge = window.__exLibrisServices?.appBridge as
        MockAppBridge | undefined;
      await bridge?.triggerBackButton();
    });
    await page.goBack();
    await expect(searchModal).toBeVisible();
    await expect(page).toHaveURL(/\/$/);

    await page.evaluate(() => {
      (
        window as unknown as { __releaseUpdateGate?: () => void }
      ).__releaseUpdateGate?.();
    });
    await expect(searchModal).toHaveCount(0);
    await expect(bookshelfMain).not.toHaveAttribute("inert", "");
    await expect(manageBtn).toBeFocused();

    // 編集モードの Escape / ハードウェア戻る優先度 2 閉鎖 ＆ manageBtn へのフォーカス復帰 (R1-23)
    await manageBtn.click();
    await page
      .locator(
        '[data-testid="collection-manager-item"][data-collection-id="col-back-smart"]',
      )
      .getByTestId("collection-edit-filter-button")
      .click();
    await expect(searchModal).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(searchModal).toHaveCount(0);
    await expect(manageBtn).toBeFocused();

    await manageBtn.click();
    await page
      .locator(
        '[data-testid="collection-manager-item"][data-collection-id="col-back-smart"]',
      )
      .getByTestId("collection-edit-filter-button")
      .click();
    await expect(searchModal).toBeVisible();
    const minimizeAfterEditModalBack = await page.evaluate(async () => {
      const bridge = window.__exLibrisServices?.appBridge as
        MockAppBridge | undefined;
      if (!bridge) {
        throw new Error("MockAppBridge is not available");
      }
      await bridge.triggerBackButton();
      return bridge.getMinimizeAppCallCount();
    });
    await expect(searchModal).toHaveCount(0);
    expect(minimizeAfterEditModalBack).toBe(0);
    await expect(manageBtn).toBeFocused();

    // モーダル閉鎖後の SCR-01 再戻る → 優先度 4.5 で L0 エントランスへ復帰（minimizeApp 未呼出）、L0 での再戻るで優先度 5 minimizeApp()
    const minimizeAfterLayerBack = await page.evaluate(async () => {
      const bridge = window.__exLibrisServices?.appBridge as
        MockAppBridge | undefined;
      if (!bridge) {
        throw new Error("MockAppBridge is not available");
      }
      await bridge.triggerBackButton();
      return bridge.getMinimizeAppCallCount();
    });
    expect(minimizeAfterLayerBack).toBe(0);
    await expect(page.getByTestId("library-entrance-view")).toBeVisible();

    const minimizeAfterAllClosed = await page.evaluate(async () => {
      const bridge = window.__exLibrisServices?.appBridge as
        MockAppBridge | undefined;
      if (!bridge) {
        throw new Error("MockAppBridge is not available");
      }
      await bridge.triggerBackButton();
      return bridge.getMinimizeAppCallCount();
    });
    expect(minimizeAfterAllClosed).toBe(1);

    // D) SCR-02 SeriesCollectionsModal: inert + Escape / バックドロップ / ハードウェア戻る優先度 2 + フォーカス復帰 + 保存中優先度 1 (popstate含む)
    await enterWingFromEntrance(page);
    await openDetailFromShelfTile(
      page,
      page.locator(
        '[data-testid="shelf-book-tile"][data-series-id="s-back-1"]',
      ),
    );
    await expect(page).toHaveURL(/\/series\/s-back-1$/);

    const detailMain = page.getByTestId("series-detail-main-content");
    const openCollectionsBtn = page.getByTestId(
      "series-open-collections-button",
    );
    const seriesCollectionsDialog = page.getByRole("dialog", {
      name: "コレクション設定",
    });

    await openCollectionsBtn.click();
    await expect(seriesCollectionsDialog).toBeVisible();
    await expect(detailMain).toHaveAttribute("inert", "");
    await page.keyboard.press("Escape");
    await expect(seriesCollectionsDialog).toHaveCount(0);
    await expect(detailMain).not.toHaveAttribute("inert", "");
    await expect(openCollectionsBtn).toBeFocused();

    await openCollectionsBtn.click();
    await expect(seriesCollectionsDialog).toBeVisible();
    await page
      .getByTestId("series-collections-backdrop")
      .click({ position: { x: 8, y: 8 } });
    await expect(seriesCollectionsDialog).toHaveCount(0);
    await expect(openCollectionsBtn).toBeFocused();

    await openCollectionsBtn.click();
    await expect(seriesCollectionsDialog).toBeVisible();
    await page.evaluate(async () => {
      const bridge = window.__exLibrisServices?.appBridge as
        MockAppBridge | undefined;
      await bridge?.triggerBackButton();
    });
    await expect(seriesCollectionsDialog).toHaveCount(0);
    await expect(page).toHaveURL(/\/series\/s-back-1$/);
    await expect(openCollectionsBtn).toBeFocused();

    // 保存中優先度 1 ブロック（setSeriesCollections + popstate 抑止）
    await openCollectionsBtn.click();
    await expect(seriesCollectionsDialog).toBeVisible();
    await page
      .locator(
        '[data-testid="series-collections-checkbox"][data-collection-id="col-back-manual"]',
      )
      .check();

    await page.evaluate(() => {
      const repo = window.__exLibrisServices?.collectionsRepo;
      if (!repo) {
        throw new Error("collectionsRepo is not available");
      }
      const originalSet = repo.setSeriesCollections.bind(repo);
      let releaseGate: (() => void) | null = null;
      const gatePromise = new Promise<void>((resolve) => {
        releaseGate = resolve;
      });
      (
        window as unknown as { __releaseSetGate?: () => void }
      ).__releaseSetGate = () => {
        releaseGate?.();
      };
      repo.setSeriesCollections = async (seriesId, ids) => {
        await gatePromise;
        repo.setSeriesCollections = originalSet;
        return originalSet(seriesId, ids);
      };
    });

    await page.getByTestId("series-collections-save-button").click();
    await expect(
      page.getByTestId("series-collections-close-button"),
    ).toBeDisabled();
    await expect(page.getByTestId("series-detail-back-button")).toBeDisabled();

    await page.keyboard.press("Escape");
    await page
      .getByTestId("series-collections-backdrop")
      .click({ position: { x: 8, y: 8 }, force: true });
    await page.evaluate(async () => {
      const bridge = window.__exLibrisServices?.appBridge as
        MockAppBridge | undefined;
      await bridge?.triggerBackButton();
    });
    await page.goBack();
    await expect(seriesCollectionsDialog).toBeVisible();
    await expect(page).toHaveURL(/\/series\/s-back-1$/);

    await page.evaluate(() => {
      (
        window as unknown as { __releaseSetGate?: () => void }
      ).__releaseSetGate?.();
    });
    await expect(seriesCollectionsDialog).toHaveCount(0);
    await expect(page.getByTestId("series-detail-back-button")).toBeEnabled();
    await expect(openCollectionsBtn).toBeFocused();
    await expect(page.getByTestId("series-detail-collections")).toContainText(
      "手動棚A",
    );

    expect(pageErrors).toEqual([]);
  });

  test("(5) NFR-03 5,000冊（500シリーズ×10巻）コレクション評価 ＆ AND 併用回帰ベンチマーク：ネットワーク通信ゼロ ＆ 応答計測", async ({
    page,
  }) => {
    const pageErrors = trackPageErrors(page);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/");
    await waitForServicesReady(page);
    await resetTestDatabase(page);

    // 500 シリーズ × 10 巻 = 5,000 冊 + 手動/スマートコレクション群を IndexedDB へ投入
    await page.evaluate(async () => {
      const publishers = ["小学館", "講談社", "集英社", "KADOKAWA", "白泉社"];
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
      ];

      await new Promise<void>((resolve, reject) => {
        const req = indexedDB.open("ExLibrisDB");
        req.onerror = () => reject(req.error);
        req.onsuccess = () => {
          const database = req.result;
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

          for (const root of roots) {
            rootsStore.put(root);
          }

          collectionsStore.put({
            id: "bench-manual-1",
            name: "ベンチ手動棚",
            kind: "manual",
            smartFilterJson: null,
            sortOrder: 0,
            createdAt: baseTime,
            updatedAt: baseTime,
            deletedAt: null,
          });
          collectionsStore.put({
            id: "bench-smart-1",
            name: "ベンチスマート棚",
            kind: "smart",
            smartFilterJson: JSON.stringify({
              version: 1,
              criteria: {
                query: "",
                rootFolderId: "bench-root-1",
                readStatus: "reading",
                tags: ["ファンタジー"],
              },
            }),
            sortOrder: 1,
            createdAt: baseTime + 1_000,
            updatedAt: baseTime + 1_000,
            deletedAt: null,
          });

          for (let i = 0; i < 500; i += 1) {
            const publisher = publishers[i % publishers.length]!;
            const tagA = tagPool[i % tagPool.length]!;
            const tagB = tagPool[(i + 2) % tagPool.length]!;
            const seriesId = `bench-col-series-${String(i).padStart(4, "0")}`;
            const rootFolderId = i % 2 === 0 ? "bench-root-1" : "bench-root-2";

            seriesStore.put({
              id: seriesId,
              title: `蔵書作品 第${i + 1}シリーズ`,
              titleReading: `ぞうしょさくひん ${i + 1}`,
              authors: [`著者${(i % 25) + 1}`],
              publisher,
              label: "テストレーベル",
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

            // 1/2 を読書中状態にする
            if (i % 2 === 0) {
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

            // 5 件に 1 件（計 100 シリーズ）を手動棚へ所属
            if (i % 5 === 0) {
              membershipsStore.put({
                id: `bench-manual-1:${seriesId}`,
                seriesId,
                collectionId: "bench-manual-1",
                addedAt: baseTime,
                updatedAt: baseTime,
                deletedAt: null,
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
    await openAllWingsView(page);
    await expect(page.getByTestId("bookshelf-series-count")).toHaveText(
      "全 500 作品 / 5000 冊",
      { timeout: 15_000 },
    );

    const observedRequests: string[] = [];
    const onRequest = (request: { url: () => string }) => {
      observedRequests.push(request.url());
    };
    page.on("request", onRequest);

    try {
      // 1. 手動棚切替（100 作品 / 1,000 冊）応答計測
      const manualSwitchMs = await page.evaluate(async () => {
        const pill = document.querySelector<HTMLButtonElement>(
          '[data-testid="collection-pill"][data-collection-id="bench-manual-1"]',
        );
        if (!pill) {
          throw new Error("bench-manual-1 pill not found");
        }
        const start = performance.now();
        pill.click();

        await new Promise<void>((resolve, reject) => {
          const check = () => {
            const countText = document.querySelector(
              '[data-testid="bookshelf-series-count"]',
            )?.textContent;
            if (
              countText === "絞り込み中: 100 / 全 500 作品（1000 / 5000 冊）"
            ) {
              resolve();
              return;
            }
            if (performance.now() - start > 5_000) {
              reject(new Error("Timed out waiting for manual collection DOM"));
              return;
            }
            requestAnimationFrame(check);
          };
          requestAnimationFrame(check);
        });
        return performance.now() - start;
      });

      await expect(page.getByTestId("bookshelf-series-count")).toHaveText(
        "絞り込み中: 100 / 全 500 作品（1000 / 5000 冊）",
      );

      // 2. スマート棚切替（root-1 + reading + ファンタジー: i%8===0 [63件] ∪ i%8===6 [62件] = 125 作品 / 1,250 冊）応答計測
      const { smartSwitchMs, smartCountText } = await page.evaluate(
        async () => {
          const pill = document.querySelector<HTMLButtonElement>(
            '[data-testid="collection-pill"][data-collection-id="bench-smart-1"]',
          );
          if (!pill) {
            throw new Error("bench-smart-1 pill not found");
          }
          const beforeText =
            document.querySelector('[data-testid="bookshelf-series-count"]')
              ?.textContent ?? "";
          const start = performance.now();
          pill.click();

          await new Promise<void>((resolve, reject) => {
            const check = () => {
              const pressed = pill.getAttribute("aria-pressed");
              const afterText =
                document.querySelector('[data-testid="bookshelf-series-count"]')
                  ?.textContent ?? "";
              if (pressed === "true" && afterText !== beforeText) {
                resolve();
                return;
              }
              if (performance.now() - start > 5_000) {
                reject(new Error("Timed out waiting for smart collection DOM"));
                return;
              }
              requestAnimationFrame(check);
            };
            requestAnimationFrame(check);
          });
          return {
            smartSwitchMs: performance.now() - start,
            smartCountText:
              document.querySelector('[data-testid="bookshelf-series-count"]')
                ?.textContent ?? "",
          };
        },
      );
      expect(smartCountText).toBe(
        "絞り込み中: 125 / 全 500 作品（1250 / 5000 冊）",
      );

      // 3. 選択中スマート棚 × 検索フィルタ（「小学館」i%5===0: i%40===0 [13件] ∪ i%40===30 [12件] = 25 作品 / 250 冊）AND 併用応答計測
      await page.getByTestId("header-search-button").click();
      await expect(page.getByTestId("bookshelf-search-modal")).toBeVisible();
      await page.getByTestId("bookshelf-search-input").fill("小学館");

      const { andFilterApplyMs, andCountText } = await page.evaluate(
        async () => {
          const applyBtn = document.querySelector<HTMLButtonElement>(
            '[data-testid="bookshelf-search-apply-button"]',
          );
          if (!applyBtn) {
            throw new Error("bookshelf-search-apply-button not found");
          }
          const beforeText =
            document.querySelector('[data-testid="bookshelf-series-count"]')
              ?.textContent ?? "";
          const start = performance.now();
          applyBtn.click();

          await new Promise<void>((resolve, reject) => {
            const check = () => {
              const modalExists =
                document.querySelector(
                  '[data-testid="bookshelf-search-modal"]',
                ) !== null;
              const afterText =
                document.querySelector('[data-testid="bookshelf-series-count"]')
                  ?.textContent ?? "";
              if (!modalExists && afterText !== beforeText) {
                resolve();
                return;
              }
              if (performance.now() - start > 5_000) {
                reject(new Error("Timed out waiting for AND filter apply DOM"));
                return;
              }
              requestAnimationFrame(check);
            };
            requestAnimationFrame(check);
          });
          return {
            andFilterApplyMs: performance.now() - start,
            andCountText:
              document.querySelector('[data-testid="bookshelf-series-count"]')
                ?.textContent ?? "",
          };
        },
      );
      expect(andCountText).toBe(
        "絞り込み中: 25 / 全 500 作品（250 / 5000 冊）",
      );
      expect(await getSeriesCardIds(page)).toHaveLength(25);

      // 実測値を test.info().annotations へ記録
      test.info().annotations.push(
        {
          type: "scn09-manual-collection-switch-ms",
          description: `${manualSwitchMs.toFixed(1)}ms (500 series / 5,000 volumes -> manual collection 100 hits)`,
        },
        {
          type: "scn09-smart-collection-switch-ms",
          description: `${smartSwitchMs.toFixed(1)}ms (500 series / 5,000 volumes -> smart collection: ${smartCountText})`,
        },
        {
          type: "scn09-collection-and-search-ms",
          description: `${andFilterApplyMs.toFixed(1)}ms (smart collection AND search filter '小学館': ${andCountText})`,
        },
      );

      // NFR-03: ネットワーク通信ゼロ（0 リクエスト）
      expect(observedRequests).toEqual([]);

      // CI 健全性上限（< 500ms）
      expect(manualSwitchMs).toBeLessThan(500);
      expect(smartSwitchMs).toBeLessThan(500);
      expect(andFilterApplyMs).toBeLessThan(500);
    } finally {
      page.off("request", onRequest);
    }

    expect(pageErrors).toEqual([]);
  });
});
