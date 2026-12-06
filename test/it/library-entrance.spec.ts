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

interface SeedEntranceCatalogPayload {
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

async function seedIndexedDbCatalog(
  page: Page,
  payload: SeedEntranceCatalogPayload,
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

test.describe("SCN-10: 第 0 層「書庫エントランス」・館メタ設定・1タップ再開・階層戻る・検索スコープチップ連動結合検証", () => {
  test("(1) 単一/複数有効ルート（0冊追加館含む）での L0 初期表示 ＆ SCR-04 館メタ設定（保存中優先度1ブロック・Tombstone再登録維持・リロード永続化）と各 UI 即時連動", async ({
    page,
  }) => {
    const pageErrors = trackPageErrors(page);
    const consoleErrors = trackConsoleErrors(page);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/");
    await waitForServicesReady(page);
    await resetTestDatabase(page);

    // 1. 単一有効ルートでも第 0 層「書庫エントランス」を初期表示すること
    await seedIndexedDbCatalog(page, {
      roots: [makeRoot("root-single", "単一書庫")],
      series: [makeSeries("s-single-1", "単一館タイトル")],
      volumes: [makeVolume("v-single-1", "s-single-1", "root-single", 1)],
    });
    await page.reload();
    await waitForServicesReady(page);

    const bookshelfPage = page.getByTestId("bookshelf-page");
    await expect(page.getByTestId("library-entrance-view")).toBeVisible();
    await expect(bookshelfPage).toHaveAttribute("data-wing-mode", "entrance");
    await expect(bookshelfPage).toHaveAttribute("data-wing-theme", "amber");
    await expect(page.getByTestId("header-entrance-button")).toHaveCount(0);
    await expect(page.getByTestId("library-wing-gate-card")).toHaveCount(1);
    await expect(page.getByTestId("library-entrance-total-badge")).toHaveText(
      "全 1 作品 / 1 冊",
    );

    // 2. 複数有効ルート（同期済み館 2 つ ＋ 未同期 0 冊の追加館 1 つ）で再初期化
    await resetTestDatabase(page);
    await signInMockGoogle(page);

    const baseTime = 1_760_000_000_000;
    await seedIndexedDbCatalog(page, {
      roots: [
        makeRoot("root-manga", "Comics", { addedAt: baseTime + 1_000 }),
        makeRoot("root-novel", "Novels", { addedAt: baseTime + 2_000 }),
        makeRoot("root-art", "Artbooks", { addedAt: baseTime + 3_000 }),
      ],
      series: [
        makeSeries("s-manga-1", "王道ファンタジー", {
          titleReading: "おうどうふぁんたじー",
        }),
        makeSeries("s-manga-2", "サイバーパンク紀行", {
          titleReading: "さいばーぱんくきこう",
        }),
        makeSeries("s-novel-1", "星海年代記", {
          titleReading: "せいかいねんだいき",
        }),
      ],
      volumes: [
        makeVolume("v-manga-1-1", "s-manga-1", "root-manga", 1),
        makeVolume("v-manga-1-2", "s-manga-1", "root-manga", 2),
        makeVolume("v-manga-2-1", "s-manga-2", "root-manga", 1),
        makeVolume("v-novel-1-1", "s-novel-1", "root-novel", 1),
      ],
    });

    await page.reload();
    await waitForServicesReady(page);

    // Tombstone 再登録検証用にモック Drive フォルダノードを設定
    await page.evaluate(() => {
      window.__exLibrisServices?.mockDriveFolderClient?.setNodes([
        { id: "root-manga", name: "Comics", parentId: "root" },
        { id: "root-novel", name: "Novels", parentId: "root" },
        { id: "root-art", name: "Artbooks", parentId: "root" },
      ]);
    });

    await expect(page.getByTestId("library-entrance-view")).toBeVisible();
    await expect(bookshelfPage).toHaveAttribute("data-wing-mode", "entrance");
    await expect(bookshelfPage).toHaveAttribute("data-wing-theme", "amber");
    await expect(page.getByTestId("library-wing-gate-card")).toHaveCount(3);
    await expect(page.getByTestId("library-entrance-total-badge")).toHaveText(
      "全 3 作品 / 4 冊",
    );

    const mangaGate = page.locator(
      '[data-testid="library-wing-gate-card"][data-root-folder-id="root-manga"]',
    );
    const novelGate = page.locator(
      '[data-testid="library-wing-gate-card"][data-root-folder-id="root-novel"]',
    );
    const artGate = page.locator(
      '[data-testid="library-wing-gate-card"][data-root-folder-id="root-art"]',
    );
    await expect(mangaGate).toContainText("📚 Comics");
    await expect(mangaGate).toContainText("2 作品 / 3 冊");
    await expect(novelGate).toContainText("📚 Novels");
    await expect(novelGate).toContainText("1 作品 / 1 冊");
    await expect(artGate).toContainText("📚 Artbooks");
    await expect(artGate).toContainText("0 作品 / 0 冊");
    await expect(
      artGate.getByTestId("library-wing-gate-empty-preview"),
    ).toHaveText("0冊");

    // ここから SCR-04 編集〜Tombstone 再登録までのネットワーク通信ゼロを確認
    const observedRequests: string[] = [];
    const onRequest = (request: { url: () => string }) => {
      observedRequests.push(request.url());
    };
    page.on("request", onRequest);

    try {
      // 3. SCR-04 で Novels の館メタ設定（表示名・アイコン・照明プリセット）を編集し、保存中優先度 1 ブロックを検証
      await page.getByTestId("header-settings-button").click();
      await expect(page).toHaveURL(/\/settings$/);

      const novelRow = page
        .getByTestId("sync-root-item")
        .filter({ hasText: "root-novel" });
      await novelRow.getByTestId("edit-wing-settings-button").click();
      await expect(
        novelRow.getByTestId("edit-wing-settings-button"),
      ).toHaveAttribute("aria-expanded", "true");

      const editor = novelRow.getByTestId("wing-settings-editor");
      await expect(editor).toBeVisible();
      await editor.getByTestId("wing-display-name-input").fill("ノベル書庫");
      await editor
        .locator(
          '[data-testid="wing-icon-preset-button"][data-icon-preset="novel"]',
        )
        .click();
      await editor
        .locator(
          '[data-testid="wing-theme-preset-button"][data-theme-preset="emerald"]',
        )
        .click();

      // IndexedDB readwrite トランザクションロックで updateWingSettings の保存中状態を決定論的に保持
      await page.evaluate(async () => {
        const win = window as unknown as { __releaseWingSaveLock?: boolean };
        win.__releaseWingSaveLock = false;
        await new Promise<void>((resolve, reject) => {
          const openReq = indexedDB.open("ExLibrisDB");
          openReq.onerror = () => reject(openReq.error);
          openReq.onsuccess = () => {
            const db = openReq.result;
            const tx = db.transaction("driveSyncRoots", "readwrite");
            const store = tx.objectStore("driveSyncRoots");
            let started = false;
            const pump = () => {
              if (!started) {
                started = true;
                resolve();
              }
              if (win.__releaseWingSaveLock) {
                return;
              }
              const req = store.get("__wing_save_lock__");
              req.onsuccess = () => {
                pump();
              };
            };
            tx.oncomplete = () => db.close();
            tx.onabort = () => db.close();
            pump();
          };
        });
      });

      await editor.getByTestId("save-wing-settings-button").click();

      // 保存中は優先度 1 ブロック（戻るボタン・編集ボタン群 disabled、ハードウェア戻る & popstate 無視）
      await expect(editor.getByTestId("save-wing-settings-button")).toHaveText(
        "保存中...",
      );
      await expect(
        editor.getByTestId("save-wing-settings-button"),
      ).toBeDisabled();
      await expect(
        editor.getByTestId("cancel-wing-settings-button"),
      ).toBeDisabled();
      await expect(page.getByTestId("settings-back-button")).toBeDisabled();

      await page.evaluate(async () => {
        const bridge = window.__exLibrisServices?.appBridge as
          MockAppBridge | undefined;
        await bridge?.triggerBackButton();
      });
      await expect(page).toHaveURL(/\/settings$/);

      await page.goBack();
      await expect(page).toHaveURL(/\/settings$/);

      // ロック解除 → 保存完了
      await page.evaluate(() => {
        (
          window as unknown as { __releaseWingSaveLock?: boolean }
        ).__releaseWingSaveLock = true;
      });

      await expect(page.getByTestId("wing-settings-editor")).toHaveCount(0);
      await expect(page.getByTestId("settings-back-button")).toBeEnabled();
      await expect(novelRow).toContainText("📖");
      await expect(novelRow).toContainText("ノベル書庫");
      await expect(novelRow).toContainText("フォルダ: Novels");

      // Artbooks も館メタ設定を編集
      const artRow = page
        .getByTestId("sync-root-item")
        .filter({ hasText: "root-art" });
      await artRow.getByTestId("edit-wing-settings-button").click();
      const artEditor = artRow.getByTestId("wing-settings-editor");
      await artEditor
        .getByTestId("wing-display-name-input")
        .fill("画集ギャラリー");
      await artEditor
        .locator(
          '[data-testid="wing-icon-preset-button"][data-icon-preset="art"]',
        )
        .click();
      await artEditor
        .locator(
          '[data-testid="wing-theme-preset-button"][data-theme-preset="rose"]',
        )
        .click();
      await artEditor.getByTestId("save-wing-settings-button").click();
      await expect(page.getByTestId("wing-settings-editor")).toHaveCount(0);
      await expect(artRow).toContainText("🎨");
      await expect(artRow).toContainText("画集ギャラリー");

      // 4. Tombstone 論理削除 → 同一 ID 再登録時に館メタ設定が維持されること
      await novelRow.getByTestId("remove-sync-root-button").click();
      await expect(page.getByTestId("sync-root-item")).toHaveCount(2);

      await page.getByTestId("folder-input").fill("root-novel");
      await page.getByTestId("add-folder-by-input-button").click();
      await expect(page.getByTestId("sync-root-item")).toHaveCount(3);

      const restoredNovelRow = page
        .getByTestId("sync-root-item")
        .filter({ hasText: "root-novel" });
      await expect(restoredNovelRow).toContainText("📖");
      await expect(restoredNovelRow).toContainText("ノベル書庫");
      await expect(restoredNovelRow).toContainText("フォルダ: Novels");
      await expect(
        restoredNovelRow.getByTestId("sync-root-theme-dot"),
      ).toHaveCSS("background-color", "rgb(124, 196, 155)");

      expect(observedRequests).toEqual([]);
    } finally {
      page.off("request", onRequest);
    }

    // 5. リロード永続化確認
    await page.reload();
    await waitForServicesReady(page);
    await expect(page).toHaveURL(/\/settings$/);
    const persistedNovelRow = page
      .getByTestId("sync-root-item")
      .filter({ hasText: "root-novel" });
    await expect(persistedNovelRow).toContainText("📖");
    await expect(persistedNovelRow).toContainText("ノベル書庫");
    await expect(persistedNovelRow).toContainText("フォルダ: Novels");

    // 6. SCR-01 へ戻り、L0 ゲートカード・館内照明テーマ・パンくず・検索スコープチップ即時連動を検証（通信ゼロ）
    const postReloadRequests: string[] = [];
    const onPostReloadRequest = (request: { url: () => string }) => {
      postReloadRequests.push(request.url());
    };
    page.on("request", onPostReloadRequest);

    try {
      await page.getByTestId("settings-back-button").click();
      await expect(page).toHaveURL(/\/$/);
      await expect(page.getByTestId("library-entrance-view")).toBeVisible();

      await expect(novelGate).toContainText("NOVELS WING");
      await expect(novelGate).toContainText("📖 ノベル書庫");
      await expect(novelGate).toContainText("Root: Novels");
      await expect(artGate).toContainText("ARTWORKS WING");
      await expect(artGate).toContainText("🎨 画集ギャラリー");
      await expect(artGate).toContainText("Root: Artbooks");

      // 検索スコープチップへの即時連動
      await page.getByTestId("header-search-button").click();
      await expect(
        page.locator(
          '[data-testid="bookshelf-search-wing-chip"][data-root-folder-id="root-novel"]',
        ),
      ).toHaveText("📖 ノベル書庫");
      await expect(
        page.locator(
          '[data-testid="bookshelf-search-wing-chip"][data-root-folder-id="root-art"]',
        ),
      ).toHaveText("🎨 画集ギャラリー");
      await page.keyboard.press("Escape");
      await expect(page.getByTestId("bookshelf-search-modal")).toHaveCount(0);

      // 入館時の館内照明テーマ（data-wing-theme="emerald"）＆パンくず連動
      await novelGate.click();
      await expect(bookshelfPage).toHaveAttribute("data-wing-mode", "wing");
      await expect(bookshelfPage).toHaveAttribute("data-wing-theme", "emerald");
      await expect(page.getByTestId("library-breadcrumb-bar")).toContainText(
        "📖 ノベル書庫",
      );

      expect(postReloadRequests).toEqual([]);
    } finally {
      page.off("request", onPostReloadRequest);
    }

    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });

  test("(2) L0 最上部「さっき読んでいた本（1タップ再開）」バーの非表示→途中閲覧表示＆TR-02bレジューム→次巻自動切替→全巻読了非表示", async ({
    page,
    context,
  }) => {
    const pageErrors = trackPageErrors(page);
    const consoleErrors = trackConsoleErrors(page);
    // スマホ縦画面（単ページ自動切替）で 3 ページアーカイブの途中（67%）と読了（100%）を決定論的に踏む
    await page.setViewportSize({ width: 375, height: 667 });

    const archiveBytes = buildSyntheticThreePageArchive();
    await installDriveMediaRangeRoute(
      context,
      new Map([
        ["drive-v-resume-1", archiveBytes],
        ["drive-v-resume-2", archiveBytes],
      ]),
    );

    const unexpectedExternalRequests: string[] = [];
    const onRequest = (request: { url: () => string }) => {
      const url = request.url();
      if (
        !url.startsWith("http://127.0.0.1") &&
        !url.startsWith("http://localhost") &&
        !url.startsWith("https://www.googleapis.com/drive/v3/files/") &&
        !url.startsWith("blob:") &&
        !url.startsWith("data:")
      ) {
        unexpectedExternalRequests.push(url);
      }
    };
    page.on("request", onRequest);

    try {
      await page.goto("/");
      await waitForServicesReady(page);
      await resetTestDatabase(page);
      await signInMockGoogle(page);

      await seedIndexedDbCatalog(page, {
        roots: [
          makeRoot("root-resume", "ResumeFolder", {
            displayName: "読書室",
            iconPreset: "hall",
            themePreset: "amber",
          }),
        ],
        series: [makeSeries("s-resume", "星降る図書館")],
        volumes: [
          makeVolume("v-resume-1", "s-resume", "root-resume", 1, {
            driveFileId: "drive-v-resume-1",
            fileSize: archiveBytes.byteLength,
          }),
          makeVolume("v-resume-2", "s-resume", "root-resume", 2, {
            driveFileId: "drive-v-resume-2",
            fileSize: archiveBytes.byteLength,
          }),
        ],
      });

      await page.reload();
      await waitForServicesReady(page);

      // 1. 全巻未読時はクイック再開バー非表示
      await expect(page.getByTestId("library-entrance-view")).toBeVisible();
      await expect(page.getByTestId("library-quick-resume-bar")).toHaveCount(0);

      // 2. 第1巻を途中（ページ 1 / 3 = 進捗 67%）まで閲覧して L0 へ戻る
      await enterWingFromEntrance(page, "root-resume");
      await quickReadFromShelfTile(
        page,
        page.locator(
          '[data-testid="shelf-book-tile"][data-series-id="s-resume"]',
        ),
      );
      await expect(page).toHaveURL(/\/read\/volume\/v-resume-1$/);
      const canvas = page.getByTestId("reader-canvas");
      await expect(canvas).toHaveAttribute("data-rendered-page", "0", {
        timeout: 15_000,
      });

      // rtl 右開きのため ArrowLeft で 2 ページ目（index=1）へ進む
      await page.keyboard.press("ArrowLeft");
      await expect(canvas).toHaveAttribute("data-rendered-page", "1", {
        timeout: 10_000,
      });

      await page.keyboard.press("Escape");
      await expect(page).toHaveURL(/\/$/);
      await page.getByTestId("header-entrance-button").click();
      await expect(page.getByTestId("library-entrance-view")).toBeVisible();

      // クイック再開バーが進捗 67% ＋ ▶ 続き で表示されること
      const resumeBar = page.getByTestId("library-quick-resume-bar");
      await expect(resumeBar).toBeVisible();
      await expect(resumeBar).toContainText(
        "さっき読んでいた本（1タップ再開）",
      );
      await expect(resumeBar).toContainText("星降る図書館 第1巻");
      await expect(resumeBar).toContainText("読書室 ・ 進捗 67%");
      await expect(resumeBar).toContainText("▶ 続き");

      // 3. 1 タップ TR-02b リーダー直接レジューム（保存済みページ index=1 から再開）
      await resumeBar.click();
      await expect(page).toHaveURL(/\/read\/volume\/v-resume-1$/);
      await expect(canvas).toHaveAttribute("data-rendered-page", "1", {
        timeout: 15_000,
      });

      // 最終ページ（index=2）へ進んで第 1 巻を読了 → TR-08 で L0 へ復帰
      await page.keyboard.press("ArrowLeft");
      await expect(canvas).toHaveAttribute("data-rendered-page", "2", {
        timeout: 10_000,
      });
      await page.keyboard.press("Escape");
      await expect(page).toHaveURL(/\/$/);
      await expect(page.getByTestId("library-entrance-view")).toBeVisible();

      // 4. 巻読了後は「未読の次巻（第2巻・▶ 次巻）」へ自動切替
      await expect(resumeBar).toBeVisible();
      await expect(resumeBar).toContainText("星降る図書館 第2巻");
      await expect(resumeBar).toContainText("読書室 ・ 前巻読了 ・ 次巻");
      await expect(resumeBar).toContainText("▶ 次巻");

      // 5. 第 2 巻を 1 タップ起動して最終ページまで読了 → 全巻読了後は非表示化
      await resumeBar.click();
      await expect(page).toHaveURL(/\/read\/volume\/v-resume-2$/);
      await expect(canvas).toHaveAttribute("data-rendered-page", "0", {
        timeout: 15_000,
      });
      await page.keyboard.press("ArrowLeft");
      await expect(canvas).toHaveAttribute("data-rendered-page", "1", {
        timeout: 10_000,
      });
      await page.keyboard.press("ArrowLeft");
      await expect(canvas).toHaveAttribute("data-rendered-page", "2", {
        timeout: 10_000,
      });
      await page.keyboard.press("Escape");
      await expect(page).toHaveURL(/\/$/);
      await expect(page.getByTestId("library-entrance-view")).toBeVisible();
      await expect(page.getByTestId("library-quick-resume-bar")).toHaveCount(0);
    } finally {
      page.off("request", onRequest);
    }

    expect(unexpectedExternalRequests).toEqual([]);
    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });

  test("(3) 館ゲート入館（照明・0冊館案内）・SCR-02/03/04往復スクロール復元・入館中ルート無効化L0フォールバック・4経路階層戻る（優先度4.5→優先度5）", async ({
    page,
    context,
  }) => {
    const pageErrors = trackPageErrors(page);
    const consoleErrors = trackConsoleErrors(page);
    await page.setViewportSize({ width: 1280, height: 600 });

    const archiveBytes = buildSyntheticThreePageArchive();
    await installDriveMediaRangeRoute(
      context,
      new Map([["drive-v-m-05", archiveBytes]]),
    );

    const unexpectedExternalRequests: string[] = [];
    const onRequest = (request: { url: () => string }) => {
      const url = request.url();
      if (
        !url.startsWith("http://127.0.0.1") &&
        !url.startsWith("http://localhost") &&
        !url.startsWith("https://www.googleapis.com/drive/v3/files/") &&
        !url.startsWith("blob:") &&
        !url.startsWith("data:")
      ) {
        unexpectedExternalRequests.push(url);
      }
    };
    page.on("request", onRequest);

    try {
      await page.goto("/");
      await waitForServicesReady(page);
      await resetTestDatabase(page);
      await signInMockGoogle(page);

      const baseTime = 1_760_000_000_000;
      const roots: DriveSyncRootRecord[] = [
        makeRoot("root-manga", "MangaFolder", {
          displayName: "マンガ館",
          iconPreset: "manga",
          themePreset: "sapphire",
          addedAt: baseTime + 1_000,
        }),
        makeRoot("root-novel", "NovelFolder", {
          displayName: "ノベル館",
          iconPreset: "novel",
          themePreset: "violet",
          addedAt: baseTime + 2_000,
        }),
        makeRoot("root-empty", "ArtFolder", {
          displayName: "未同期画集館",
          iconPreset: "art",
          themePreset: "rose",
          addedAt: baseTime + 3_000,
        }),
      ];

      const series: SeriesRecord[] = [];
      const volumes: VolumeRecord[] = [];

      for (let i = 1; i <= 12; i += 1) {
        const id = `s-m-${String(i).padStart(2, "0")}`;
        const volId = `v-m-${String(i).padStart(2, "0")}`;
        series.push(
          makeSeries(id, `マンガ館作品 ${i}`, {
            titleReading: `まんがかんさくひん ${i}`,
          }),
        );
        volumes.push(
          makeVolume(volId, id, "root-manga", 1, {
            ...(i === 5
              ? {
                  driveFileId: "drive-v-m-05",
                  fileSize: archiveBytes.byteLength,
                }
              : {}),
          }),
        );
      }

      for (let i = 1; i <= 2; i += 1) {
        const id = `s-n-${String(i).padStart(2, "0")}`;
        series.push(
          makeSeries(id, `ノベル館作品 ${i}`, {
            titleReading: `のべるかんさくひん ${i}`,
          }),
        );
        volumes.push(makeVolume(`v-n-${i}`, id, "root-novel", 1));
      }

      await seedIndexedDbCatalog(page, { roots, series, volumes });
      await page.reload();
      await waitForServicesReady(page);

      const bookshelfPage = page.getByTestId("bookshelf-page");
      await expect(page.getByTestId("library-entrance-view")).toBeVisible();
      await expect(bookshelfPage).toHaveAttribute("data-wing-mode", "entrance");
      await expect(bookshelfPage).toHaveAttribute("data-wing-theme", "amber");

      // 1. 0 冊追加館への入館 → 館内照明（rose）＆ drive-sync-empty-state 表示 → パンくずで L0 復帰
      await enterWingFromEntrance(page, "root-empty");
      await expect(bookshelfPage).toHaveAttribute("data-wing-mode", "wing");
      await expect(bookshelfPage).toHaveAttribute("data-wing-theme", "rose");
      await expect(page.getByTestId("library-breadcrumb-bar")).toContainText(
        "🎨 未同期画集館",
      );
      await expect(page.getByTestId("drive-sync-empty-state")).toBeVisible();
      await expect(page.getByTestId("shelf-book-tile")).toHaveCount(0);

      await page.getByTestId("breadcrumb-entrance-button").click();
      await expect(page.getByTestId("library-entrance-view")).toBeVisible();
      await expect(bookshelfPage).toHaveAttribute("data-wing-mode", "entrance");
      await expect(bookshelfPage).toHaveAttribute("data-wing-theme", "amber");

      // 2. マンガ館入館（当該館シリーズのみ表示）→ ヘッダー ⌂ エントランスで L0 復帰
      await enterWingFromEntrance(page, "root-manga");
      await expect(bookshelfPage).toHaveAttribute("data-wing-mode", "wing");
      await expect(bookshelfPage).toHaveAttribute(
        "data-wing-theme",
        "sapphire",
      );
      await expect(page.getByTestId("bookshelf-series-count")).toHaveText(
        "12 作品",
      );
      const mangaCardIds = await getShelfBookTileIds(page);
      expect(mangaCardIds).toHaveLength(12);
      expect(mangaCardIds.every((id) => id.startsWith("s-m-"))).toBe(true);

      await page.getByTestId("header-entrance-button").click();
      await expect(page.getByTestId("library-entrance-view")).toBeVisible();
      await expect(bookshelfPage).toHaveAttribute("data-wing-mode", "entrance");

      // R1-11: L0 エントランス縦スクロール (window.scrollY > 0) → ゲート入館 → ⌂ エントランス復帰で実ブラウザ window.scrollY が復元されること
      await page.setViewportSize({ width: 375, height: 480 });
      await expect
        .poll(() =>
          page.evaluate(
            () => document.documentElement.scrollHeight - window.innerHeight,
          ),
        )
        .toBeGreaterThan(100);
      await page.evaluate(() => window.scrollTo(0, 140));
      await expect
        .poll(() => page.evaluate(() => Math.round(window.scrollY)))
        .toBeGreaterThanOrEqual(100);
      const savedEntranceScrollY = await page.evaluate(() =>
        Math.round(window.scrollY),
      );

      await enterWingFromEntrance(page, "root-manga");
      await expect
        .poll(() => page.evaluate(() => Math.round(window.scrollY)))
        .toBe(0);

      await page.getByTestId("header-entrance-button").click();
      await expect(page.getByTestId("library-entrance-view")).toBeVisible();
      await expect(bookshelfPage).toHaveAttribute("data-wing-mode", "entrance");
      await expect
        .poll(() => page.evaluate(() => Math.round(window.scrollY)))
        .toBe(savedEntranceScrollY);
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.setViewportSize({ width: 1280, height: 600 });

      // 3. ノベル館入館 → Escape キーで L0 復帰
      await enterWingFromEntrance(page, "root-novel");
      await expect(bookshelfPage).toHaveAttribute("data-wing-theme", "violet");
      await expect(page.getByTestId("bookshelf-series-count")).toHaveText(
        "2 作品",
      );
      await page.keyboard.press("Escape");
      await expect(page.getByTestId("library-entrance-view")).toBeVisible();
      await expect(bookshelfPage).toHaveAttribute("data-wing-mode", "entrance");

      // 4. ノベル館再入館 → Android ハードウェア戻る優先度 4.5（L0 復帰・minimizeApp 未呼出）→ 再戻る優先度 5（minimizeApp 呼出）
      await enterWingFromEntrance(page, "root-novel");
      const minimizeAfterWingBack = await page.evaluate(async () => {
        const bridge = window.__exLibrisServices?.appBridge as
          MockAppBridge | undefined;
        if (!bridge) {
          throw new Error("MockAppBridge is not available");
        }
        await bridge.triggerBackButton();
        return bridge.getMinimizeAppCallCount();
      });
      await expect(page.getByTestId("library-entrance-view")).toBeVisible();
      await expect(bookshelfPage).toHaveAttribute("data-wing-mode", "entrance");
      expect(minimizeAfterWingBack).toBe(0);

      const minimizeAfterEntranceBack = await page.evaluate(async () => {
        const bridge = window.__exLibrisServices?.appBridge as
          MockAppBridge | undefined;
        if (!bridge) {
          throw new Error("MockAppBridge is not available");
        }
        await bridge.triggerBackButton();
        return bridge.getMinimizeAppCallCount();
      });
      expect(minimizeAfterEntranceBack).toBe(1);

      // 5. マンガ館入館＆棚内スクロール → SCR-02 (TR-05) / SCR-03 (TR-08) / SCR-04 (TR-09) 往復で入館状態・照明・棚内スクロール位置復元
      await enterWingFromEntrance(page, "root-manga");
      await expect(bookshelfPage).toHaveAttribute(
        "data-wing-theme",
        "sapphire",
      );
      const getShelfScrollTop = () =>
        page
          .getByTestId("library-active-shelf-scroll")
          .evaluate((el) => Math.round(el.scrollTop));
      await page.getByTestId("library-active-shelf-scroll").evaluate((el) => {
        el.scrollTop = 260;
        el.dispatchEvent(new Event("scroll"));
      });
      await expect.poll(getShelfScrollTop).toBeGreaterThanOrEqual(200);
      const savedWingScrollTop = await getShelfScrollTop();

      // SCR-02 往復 (TR-01 -> TR-05)
      await openDetailFromShelfTile(
        page,
        page.locator(
          '[data-testid="shelf-book-tile"][data-series-id="s-m-05"]',
        ),
        { dispatchClick: true },
      );
      await expect(page).toHaveURL(/\/series\/s-m-05$/);
      await page.getByTestId("series-detail-back-button").click();
      await expect(page).toHaveURL(/\/$/);
      await expect(bookshelfPage).toHaveAttribute("data-wing-mode", "wing");
      await expect(bookshelfPage).toHaveAttribute(
        "data-wing-theme",
        "sapphire",
      );
      await expect(page.getByTestId("library-breadcrumb-bar")).toContainText(
        "マンガ館",
      );
      await expect
        .poll(getShelfScrollTop)
        .toBeGreaterThanOrEqual(savedWingScrollTop - 20);

      // SCR-03 往復 (TR-02b -> TR-08)
      await quickReadFromShelfTile(
        page,
        page.locator(
          '[data-testid="shelf-book-tile"][data-series-id="s-m-05"]',
        ),
        { dispatchClick: true },
      );
      await expect(page).toHaveURL(/\/read\/volume\/v-m-05$/);
      await expect(page.getByTestId("reader-canvas")).toHaveAttribute(
        "data-rendered-page",
        "0",
        { timeout: 15_000 },
      );
      await page.keyboard.press("Escape");
      await expect(page).toHaveURL(/\/$/);
      await expect(bookshelfPage).toHaveAttribute("data-wing-mode", "wing");
      await expect(bookshelfPage).toHaveAttribute(
        "data-wing-theme",
        "sapphire",
      );
      await expect(page.getByTestId("library-breadcrumb-bar")).toContainText(
        "マンガ館",
      );
      await expect
        .poll(getShelfScrollTop)
        .toBeGreaterThanOrEqual(savedWingScrollTop - 20);

      // SCR-04 往復 (TR-03 -> TR-09)
      await page.getByTestId("header-settings-button").click();
      await expect(page).toHaveURL(/\/settings$/);
      await page.getByTestId("settings-back-button").click();
      await expect(page).toHaveURL(/\/$/);
      await expect(bookshelfPage).toHaveAttribute("data-wing-mode", "wing");
      await expect(bookshelfPage).toHaveAttribute(
        "data-wing-theme",
        "sapphire",
      );
      await expect(page.getByTestId("library-breadcrumb-bar")).toContainText(
        "マンガ館",
      );
      await expect
        .poll(getShelfScrollTop)
        .toBeGreaterThanOrEqual(savedWingScrollTop - 20);

      // 6. SCR-04 で入館中ルート（root-manga）を無効化 → TR-09 復帰時に L0 エントランスへ安全フォールバック
      await page.getByTestId("header-settings-button").click();
      await expect(page).toHaveURL(/\/settings$/);
      const mangaRow = page
        .getByTestId("sync-root-item")
        .filter({ hasText: "root-manga" });
      await mangaRow.getByTestId("toggle-sync-root-button").click();
      await expect(mangaRow.getByTestId("toggle-sync-root-button")).toHaveText(
        "同期: 無効",
      );

      await page.getByTestId("settings-back-button").click();
      await expect(page).toHaveURL(/\/$/);
      await expect(page.getByTestId("library-entrance-view")).toBeVisible();
      await expect(bookshelfPage).toHaveAttribute("data-wing-mode", "entrance");
      await expect(bookshelfPage).toHaveAttribute("data-wing-theme", "amber");
      await expect(page.getByTestId("library-wing-gate-card")).toHaveCount(2);
      await expect(page.getByTestId("library-entrance-total-badge")).toHaveText(
        "全 2 作品 / 2 冊",
      );
    } finally {
      page.off("request", onRequest);
    }

    expect(unexpectedExternalRequests).toEqual([]);
    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });

  test("(4) 検索ダイアログの館スコープチップ連動（L0全館→all-filtered→L0復帰／館内未適用閉鎖後の追従／他館入館）＆ L0ローカルZIPオープン・履歴表示（館内非表示）", async ({
    page,
  }) => {
    const pageErrors = trackPageErrors(page);
    const consoleErrors = trackConsoleErrors(page);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/");
    await waitForServicesReady(page);
    await resetTestDatabase(page);

    const baseTime = 1_760_000_000_000;
    await seedIndexedDbCatalog(page, {
      roots: [
        makeRoot("root-manga", "MangaFolder", {
          displayName: "マンガ館",
          iconPreset: "manga",
          themePreset: "amber",
          addedAt: baseTime + 1_000,
        }),
        makeRoot("root-novel", "NovelFolder", {
          displayName: "ノベル館",
          iconPreset: "novel",
          themePreset: "emerald",
          addedAt: baseTime + 2_000,
        }),
      ],
      series: [
        makeSeries("s-manga-1", "少年アドベンチャー", {
          titleReading: "しょうねんあどべんちゃー",
          tags: ["冒険"],
        }),
        makeSeries("s-manga-2", "日常コメディ", {
          titleReading: "にちじょうこめでぃ",
          tags: ["コメディ"],
        }),
        makeSeries("s-novel-1", "異世界アドベンチャー", {
          titleReading: "いせかいあどべんちゃー",
          tags: ["冒険"],
        }),
      ],
      volumes: [
        makeVolume("v-manga-1", "s-manga-1", "root-manga", 1),
        makeVolume("v-manga-2", "s-manga-2", "root-manga", 1),
        makeVolume("v-novel-1", "s-novel-1", "root-novel", 1),
      ],
    });

    await page.reload();
    await waitForServicesReady(page);

    const observedRequests: string[] = [];
    const onRequest = (request: { url: () => string }) => {
      const url = request.url();
      if (!url.startsWith("blob:") && !url.startsWith("data:")) {
        observedRequests.push(url);
      }
    };
    page.on("request", onRequest);

    try {
      const bookshelfPage = page.getByTestId("bookshelf-page");
      await expect(page.getByTestId("library-entrance-view")).toBeVisible();

      // 1. L0 起動時：初期スコープ「全館」→「本棚に適用」で all-filtered →「絞り込み解除」で L0 自動復帰
      await page.getByTestId("header-search-button").click();
      await expect(
        page.getByTestId("bookshelf-search-wing-chip-all"),
      ).toHaveAttribute("aria-pressed", "true");
      await page.getByTestId("bookshelf-search-input").fill("アドベンチャー");
      expect(await getSearchResultIds(page)).toEqual([
        "s-novel-1",
        "s-manga-1",
      ]);

      await page.getByTestId("bookshelf-search-apply-button").click();
      await expect(bookshelfPage).toHaveAttribute(
        "data-wing-mode",
        "all-filtered",
      );
      await expect(bookshelfPage).toHaveAttribute("data-wing-theme", "amber");
      await expect(page.getByTestId("library-breadcrumb-bar")).toContainText(
        "🔍 全館絞り込み",
      );
      await expect(page.getByTestId("bookshelf-series-count")).toHaveText(
        "絞り込み中: 2 / 全 3 作品（2 / 3 冊）",
      );

      await page.getByTestId("bookshelf-clear-filter-button").click();
      await expect(page.getByTestId("library-entrance-view")).toBeVisible();
      await expect(bookshelfPage).toHaveAttribute("data-wing-mode", "entrance");
      await expect(
        page.getByTestId("header-search-active-indicator"),
      ).toHaveCount(0);

      // 2. 館内起動時：初期スコープ「現在の館」→ 適用せず閉じて L0・別館へ移動した際に旧館固着しないこと
      await enterWingFromEntrance(page, "root-manga");
      await page.getByTestId("header-search-button").click();
      await expect(
        page.locator(
          '[data-testid="bookshelf-search-wing-chip"][data-root-folder-id="root-manga"]',
        ),
      ).toHaveAttribute("aria-pressed", "true");
      await page.keyboard.press("Escape");
      await expect(page.getByTestId("bookshelf-search-modal")).toHaveCount(0);

      // L0 へ戻って検索を開くと「全館」へ追従
      await page.getByTestId("header-entrance-button").click();
      await expect(page.getByTestId("library-entrance-view")).toBeVisible();
      await page.getByTestId("header-search-button").click();
      await expect(
        page.getByTestId("bookshelf-search-wing-chip-all"),
      ).toHaveAttribute("aria-pressed", "true");
      await page.keyboard.press("Escape");

      // 別館（ノベル館）へ入って検索を開くと「ノベル館」へ追従
      await enterWingFromEntrance(page, "root-novel");
      await page.getByTestId("header-search-button").click();
      await expect(
        page.locator(
          '[data-testid="bookshelf-search-wing-chip"][data-root-folder-id="root-novel"]',
        ),
      ).toHaveAttribute("aria-pressed", "true");

      // 3. 他館チップ（マンガ館）を選択して「本棚に適用」→ 対象館へフィルタ未適用状態で入館
      await page
        .locator(
          '[data-testid="bookshelf-search-wing-chip"][data-root-folder-id="root-manga"]',
        )
        .click();
      await page.getByTestId("bookshelf-search-apply-button").click();

      await expect(bookshelfPage).toHaveAttribute("data-wing-mode", "wing");
      await expect(page.getByTestId("library-breadcrumb-bar")).toContainText(
        "📚 マンガ館",
      );
      await expect(page.getByTestId("bookshelf-active-filters")).toHaveCount(0);
      await expect(
        page.getByTestId("header-search-active-indicator"),
      ).toHaveCount(0);
      await expect(page.getByTestId("bookshelf-series-count")).toHaveText(
        "2 作品",
      );

      // 本棚・検索操作フェーズ中はローカルアセット含め完全通信ゼロ
      expect(observedRequests).toEqual([]);

      // 4. L0 下部カード（library-local-archive-card）からのローカル .zip オープン ＆ ローカル履歴表示（館内では非表示）
      await page.getByTestId("header-entrance-button").click();
      await expect(page.getByTestId("library-entrance-view")).toBeVisible();
      const localCard = page.getByTestId("library-local-archive-card");
      await expect(localCard).toBeVisible();
      await expect(
        page.getByTestId("recent-local-history-section"),
      ).toHaveCount(0);

      const [fileChooser] = await Promise.all([
        page.waitForEvent("filechooser"),
        localCard.getByTestId("open-local-zip-button").click(),
      ]);
      await fileChooser.setFiles({
        name: "local-entrance-test.zip",
        mimeType: "application/zip",
        buffer: Buffer.from(buildSyntheticThreePageArchive()),
      });

      await expect(page).toHaveURL(/\/read\/local$/);
      await expect(page.getByTestId("reader-canvas")).toHaveAttribute(
        "data-rendered-page",
        "0",
        { timeout: 15_000 },
      );

      await page.keyboard.press("Escape");
      await expect(page).toHaveURL(/\/$/);
      await expect(page.getByTestId("library-entrance-view")).toBeVisible();
      await expect(
        page.getByTestId("recent-local-history-section"),
      ).toBeVisible();
      await expect(
        page.getByTestId("recent-local-history-section"),
      ).toContainText("local-entrance-test.zip");

      // 館内へ入館するとローカル履歴セクションおよびローカル書庫カードは非表示であること
      await enterWingFromEntrance(page, "root-manga");
      await expect(
        page.getByTestId("recent-local-history-section"),
      ).toHaveCount(0);
      await expect(page.getByTestId("library-local-archive-card")).toHaveCount(
        0,
      );

      // L0 へ戻ると再表示されること
      await page.getByTestId("header-entrance-button").click();
      await expect(
        page.getByTestId("recent-local-history-section"),
      ).toBeVisible();
      await expect(
        page.getByTestId("library-local-archive-card"),
      ).toBeVisible();
    } finally {
      page.off("request", onRequest);
    }

    // ローカル ZIP 閲覧時の外部ネットワーク通信ゼロ（ローカル Worker バンドル読込のみ許可）
    const externalRequests = observedRequests.filter(
      (url) =>
        !url.startsWith("http://127.0.0.1") &&
        !url.startsWith("http://localhost"),
    );
    expect(externalRequests).toEqual([]);
    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });
});
