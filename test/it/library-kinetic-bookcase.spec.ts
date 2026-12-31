import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import type { MockAppBridge } from "../../src/bridges/app/mockAppBridge";
import type {
  CollectionRecord,
  DriveSyncRootRecord,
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

interface SeedKineticCatalogPayload {
  readonly roots: readonly DriveSyncRootRecord[];
  readonly series: readonly SeriesRecord[];
  readonly volumes: readonly VolumeRecord[];
  readonly collections?: readonly CollectionRecord[];
  readonly seriesCollections?: readonly SeriesCollectionRecord[];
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

interface RecordedDriveMediaRequest {
  readonly seq: number;
  readonly fileId: string;
}

interface HoldGate {
  readonly arrived: Promise<void>;
  readonly release: () => void;
}

interface DriveMediaRouteController {
  readonly requests: RecordedDriveMediaRequest[];
  readonly arrivedFileIds: string[];
  readonly holdFile: (fileId: string) => HoldGate;
  readonly releaseAllHolds: () => void;
}

async function installDriveMediaRangeRoute(
  context: BrowserContext,
  archivesByFileId: ReadonlyMap<string, Uint8Array>,
): Promise<DriveMediaRouteController> {
  const requests: RecordedDriveMediaRequest[] = [];
  const arrivedFileIds: string[] = [];
  let seqCounter = 0;
  const holdsByFileId = new Map<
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

      const hold = holdsByFileId.get(fileId);
      if (hold) {
        hold.resolveArrived();
        await hold.gatePromise;
      }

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

      seqCounter += 1;
      requests.push({ seq: seqCounter, fileId });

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

  return {
    requests,
    arrivedFileIds,
    holdFile: (fileId: string): HoldGate => {
      let resolveArrived!: () => void;
      const arrived = new Promise<void>((resolve) => {
        resolveArrived = resolve;
      });
      let resolveGate!: () => void;
      const gatePromise = new Promise<void>((resolve) => {
        resolveGate = resolve;
      });
      const release = () => {
        holdsByFileId.delete(fileId);
        resolveGate();
      };
      holdsByFileId.set(fileId, { resolveArrived, gatePromise, release });
      return { arrived, release };
    },
    releaseAllHolds: () => {
      for (const [, hold] of holdsByFileId) {
        hold.release();
      }
      holdsByFileId.clear();
    },
  };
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
  payload: SeedKineticCatalogPayload,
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
            "collections",
            "seriesCollections",
          ],
          "readwrite",
        );
        const rootsStore = tx.objectStore("driveSyncRoots");
        const seriesStore = tx.objectStore("series");
        const volumesStore = tx.objectStore("volumes");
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

async function getQuickRailStackIds(page: Page): Promise<string[]> {
  return page
    .getByTestId("quick-rail-item")
    .evaluateAll((elements) =>
      elements.map((el) => el.getAttribute("data-stack-id") ?? ""),
    );
}

async function getSubBayIds(page: Page): Promise<string[]> {
  return page
    .getByTestId("library-sub-bay-card")
    .evaluateAll((elements) =>
      elements.map((el) => el.getAttribute("data-l2-stack-id") ?? ""),
    );
}

async function dispatchHorizontalSwipeOnElement(
  page: Page,
  selector: string,
  deltaX: number,
  deltaY = 0,
): Promise<void> {
  await page.evaluate(
    ({ sel, dx, dy }) => {
      const target = document.querySelector<HTMLElement>(sel);
      if (!target) {
        throw new Error(`Swipe target not found: ${sel}`);
      }
      const rect = target.getBoundingClientRect();
      const startX = rect.left + rect.width / 2;
      const startY = rect.top + rect.height / 2;

      const startTouch = new Touch({
        identifier: 1,
        target,
        clientX: startX,
        clientY: startY,
        pageX: startX,
        pageY: startY,
      });
      const midTouch = new Touch({
        identifier: 1,
        target,
        clientX: startX + dx * 0.4,
        clientY: startY + dy * 0.4,
        pageX: startX + dx * 0.4,
        pageY: startY + dy * 0.4,
      });
      const endTouch = new Touch({
        identifier: 1,
        target,
        clientX: startX + dx,
        clientY: startY + dy,
        pageX: startX + dx,
        pageY: startY + dy,
      });

      target.dispatchEvent(
        new TouchEvent("touchstart", {
          bubbles: true,
          cancelable: true,
          touches: [startTouch],
          targetTouches: [startTouch],
          changedTouches: [startTouch],
        }),
      );
      const moveEvent = new TouchEvent("touchmove", {
        bubbles: true,
        cancelable: true,
        touches: [midTouch],
        targetTouches: [midTouch],
        changedTouches: [midTouch],
      });
      target.dispatchEvent(moveEvent);
      if (!moveEvent.defaultPrevented) {
        throw new Error(
          `Expected horizontal touchmove to call preventDefault() on ${sel}`,
        );
      }
      target.dispatchEvent(
        new TouchEvent("touchend", {
          bubbles: true,
          cancelable: true,
          touches: [],
          targetTouches: [],
          changedTouches: [endTouch],
        }),
      );
      // ドラッグ成立直後のブラウザ合成 click を発火して誤タップ抑止を検証
      target.dispatchEvent(
        new MouseEvent("click", {
          bubbles: true,
          cancelable: true,
          detail: 1,
          clientX: startX + dx,
          clientY: startY + dy,
        }),
      );
    },
    { sel: selector, dx: deltaX, dy: deltaY },
  );
}

async function setCoverExtractionAutoRun(
  page: Page,
  enabled: boolean,
): Promise<void> {
  await page.evaluate(async (flag) => {
    const toggle = window.__exLibrisServices?.setTestCoverExtractionAutoRun;
    if (typeof toggle !== "function") {
      throw new Error(
        "window.__exLibrisServices.setTestCoverExtractionAutoRun is not available",
      );
    }
    await toggle(flag);
  }, enabled);
}

async function waitForStageAnimationsSettled(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const stage = document.querySelector(
      '[data-testid="library-kinetic-stage"]',
    );
    if (!stage || typeof stage.getAnimations !== "function") {
      return;
    }
    for (let pass = 0; pass < 5; pass += 1) {
      const running = stage
        .getAnimations({ subtree: true })
        .filter((anim) => anim.playState === "running");
      if (running.length === 0) {
        return;
      }
      await Promise.all(
        running.map((anim) => anim.finished.catch(() => undefined)),
      );
    }
  });
  await expect
    .poll(
      async () =>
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
      { timeout: 15_000, intervals: [250, 500, 500] },
    )
    .toBe(0);
}

test.describe("SCN-11: 90°回転集密書架・左右 2 分割ナビ・階層ダイブ（L1 ↔ L2）・往復復元・正面書架限定表紙抽出結合検証", () => {
  test.beforeEach(() => {
    test.setTimeout(60_000);
  });

  test("(1) 館入室時の 6 種 L1 大書架生成（メタデータ 0 件館での 3 書架自動非表示＆マイ書架 0 件案内、メタデータあり館での全 6 書架表示＆L2 並び順）", async ({
    page,
  }) => {
    const pageErrors = trackPageErrors(page);
    const consoleErrors = trackConsoleErrors(page);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/");
    await waitForServicesReady(page);
    await resetTestDatabase(page);

    const now = 1_760_000_000_000;
    await seedIndexedDbCatalog(page, {
      roots: [
        makeRoot("root-plain", "PlainFolder", {
          displayName: "無分類書庫",
          themePreset: "amber",
          addedAt: now + 1_000,
        }),
        makeRoot("root-rich", "RichFolder", {
          displayName: "中央図書館",
          themePreset: "sapphire",
          addedAt: now + 2_000,
        }),
      ],
      series: [
        // メタデータ 0 件館（tags/authors/label/publisher すべて空）
        makeSeries("s-plain-1", "アオハル紀行", {
          titleReading: "あおはるきこう",
        }),
        makeSeries("s-plain-2", "Z-File", {
          titleReading: "Z-File",
        }),
        // メタデータあり館
        makeSeries("s-rich-1", "アークナイツ戦記", {
          titleReading: "あーくないつせんき",
          authors: ["佐藤太郎"],
          label: "ジャンプコミックス",
          publisher: "集英社",
          tags: ["ファンタジー", "アクション"],
          lastReadAt: now + 3_000,
        }),
        makeSeries("s-rich-2", "風の谷の冒険", {
          titleReading: "かぜのたにのぼうけん",
          authors: ["佐藤太郎", "鈴木花子"],
          label: "",
          publisher: "講談社",
          tags: ["ファンタジー"],
          lastReadAt: now + 2_000,
        }),
        makeSeries("s-rich-3", "銀河鉄道の夜明け", {
          titleReading: "ぎんがてつどうのよあけ",
          authors: ["高橋健"],
          label: "サンデーコミックス",
          publisher: "小学館",
          tags: ["SF"],
          lastReadAt: now + 1_000,
        }),
      ],
      volumes: [
        makeVolume("v-plain-1", "s-plain-1", "root-plain", 1),
        makeVolume("v-plain-2", "s-plain-2", "root-plain", 1),
        makeVolume("v-rich-1", "s-rich-1", "root-rich", 1),
        makeVolume("v-rich-2", "s-rich-2", "root-rich", 1),
        makeVolume("v-rich-3", "s-rich-3", "root-rich", 1),
      ],
    });

    await page.reload();
    await waitForServicesReady(page);

    // 1. メタデータ 0 件館に入館：ジャンル・著者別・レーベルは自動非表示、常時 3 書架のみ表示
    await enterWingFromEntrance(page, "root-plain");
    const stage = page.getByTestId("library-kinetic-stage");
    await expect(stage).toBeVisible();
    await expect(stage).toHaveAttribute("data-layer-depth", "1");
    await expect(stage).toHaveAttribute("data-active-stack-id", "reading-desk");
    expect(await getQuickRailStackIds(page)).toEqual([
      "reading-desk",
      "title-kana",
      "my-shelves",
    ]);

    // マイ書架へ切替 → コレクション 0 件でも作成案内＋「棚を管理」ボタンが表示される
    await page
      .locator('[data-testid="quick-rail-item"][data-stack-id="my-shelves"]')
      .click();
    await expect(stage).toHaveAttribute("data-active-stack-id", "my-shelves");
    await expect(
      page.getByTestId("library-directory-empty-state"),
    ).toContainText("まだマイ書架（コレクション）がありません");
    await expect(
      page.getByTestId("bookshelf-manage-collections-button"),
    ).toBeVisible();

    // 2. L0 へ戻りメタデータあり館へ入館：全 6 書架表示
    await page.getByTestId("header-entrance-button").click();
    await enterWingFromEntrance(page, "root-rich");
    await expect(stage).toHaveAttribute("data-layer-depth", "1");
    await expect(stage).toHaveAttribute("data-active-stack-id", "reading-desk");
    expect(await getQuickRailStackIds(page)).toEqual([
      "reading-desk",
      "title-kana",
      "genre",
      "author",
      "label",
      "my-shelves",
    ]);

    // ジャンル書架：作品数降順（ファンタジー 2件 → 五十音順で SF / アクション 各1件）
    await page
      .locator('[data-testid="quick-rail-item"][data-stack-id="genre"]')
      .click();
    await expect(stage).toHaveAttribute("data-active-stack-id", "genre");
    expect(await getSubBayIds(page)).toEqual([
      "genre:ファンタジー",
      "genre:SF",
      "genre:アクション",
    ]);

    // レーベル書架：label 空時は publisher（「講談社」）フォールバックされる
    await page
      .locator('[data-testid="quick-rail-item"][data-stack-id="label"]')
      .click();
    await expect(stage).toHaveAttribute("data-active-stack-id", "label");
    const labelBayIds = await getSubBayIds(page);
    expect(labelBayIds).toContain("label:講談社");
    expect(labelBayIds).toContain("label:ジャンプコミックス");
    expect(labelBayIds).toContain("label:サンデーコミックス");

    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });

  test("(2) 同階層切替の全導線（左右 2 分割ナビ・側面タップ・カード<button>起点横スワイプ＆誤タップ抑止・下部レール・ArrowLeft/ArrowRight・フローティング矢印のタブレット表示/モバイル非表示）と prefers-reduced-motion: reduce", async ({
    page,
  }) => {
    const pageErrors = trackPageErrors(page);
    const consoleErrors = trackConsoleErrors(page);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/");
    await waitForServicesReady(page);
    await resetTestDatabase(page);

    await seedIndexedDbCatalog(page, {
      roots: [
        makeRoot("root-nav", "NavWing", {
          displayName: "回廊テスト館",
          themePreset: "emerald",
        }),
      ],
      series: [
        makeSeries("s-nav-1", "アリス冒険譚", {
          titleReading: "ありすぼうけんたん",
          authors: ["作家A"],
          label: "レーベルA",
          tags: ["ファンタジー"],
        }),
        makeSeries("s-nav-2", "イカロス戦記", {
          titleReading: "いかろすせんき",
          authors: ["作家B"],
          label: "レーベルB",
          tags: ["SF"],
        }),
      ],
      volumes: [
        makeVolume("v-nav-1", "s-nav-1", "root-nav", 1),
        makeVolume("v-nav-2", "s-nav-2", "root-nav", 1),
      ],
    });

    await page.reload();
    await waitForServicesReady(page);
    await enterWingFromEntrance(page, "root-nav");

    const stage = page.getByTestId("library-kinetic-stage");
    const prevNav = page.getByTestId("neighbor-nav-prev");
    const nextNav = page.getByTestId("neighbor-nav-next");
    const stagePrev = page.getByTestId("stage-nav-prev");
    const stageNext = page.getByTestId("stage-nav-next");

    // 初期状態（左端 reading-desk）
    await expect(stage).toHaveAttribute("data-active-stack-id", "reading-desk");
    await expect(prevNav).toBeDisabled();
    await expect(prevNav).toContainText("— 左端 —");
    await expect(nextNav).toBeEnabled();
    await expect(nextNav).toContainText("タイトル五十音書架");

    // タブレット幅（1280px）ではフローティング矢印が表示される
    await expect(stagePrev).toBeVisible();
    await expect(stagePrev).toBeDisabled();
    await expect(stageNext).toBeVisible();
    await expect(stageNext).toBeEnabled();

    // 導線1: タブレット幅フローティング矢印 › で次書架（title-kana）へ
    await stageNext.click();
    await expect(stage).toHaveAttribute("data-active-stack-id", "title-kana");

    // 導線2: 上部左右 2 分割ナビで次書架（genre）へ
    await nextNav.click();
    await expect(stage).toHaveAttribute("data-active-stack-id", "genre");
    await waitForStageAnimationsSettled(page);

    // 導線3: 待機書架の側面プレートタップで右隣 author へ（3D回転静止後に中央書架とステージ右端の間の露出領域をタップ）
    const authorSidePanel = page.locator(
      '[data-testid="library-stack-side-panel"][data-stack-id="author"]',
    );
    await expect(authorSidePanel).toBeVisible();
    const centerUnitBox = await page
      .locator('[data-testid="library-stack-unit"][data-rel="center"]')
      .boundingBox();
    const stageBox = await stage.boundingBox();
    expect(centerUnitBox).not.toBeNull();
    expect(stageBox).not.toBeNull();
    if (centerUnitBox !== null && stageBox !== null) {
      const clickX =
        (centerUnitBox.x +
          centerUnitBox.width +
          (stageBox.x + stageBox.width - 48)) /
        2;
      const clickY = stageBox.y + stageBox.height / 2;
      const hitTag = await page.evaluate(
        ({ x, y }) => {
          const el = document.elementFromPoint(x, y);
          return el
            ? `${el.tagName} testid=${el.getAttribute("data-testid")} stack=${el.getAttribute("data-stack-id")} cls=${el.className}`
            : "null";
        },
        { x: clickX, y: clickY },
      );
      expect(hitTag).toContain("library-stack-side-panel");
      await page.mouse.click(clickX, clickY);
    }
    await expect(stage).toHaveAttribute("data-active-stack-id", "author");

    // 導線4: 下部クイック書架レールで右端 my-shelves へ直接移動＆aria-current 検証
    const myShelvesRailBtn = page.locator(
      '[data-testid="quick-rail-item"][data-stack-id="my-shelves"]',
    );
    await myShelvesRailBtn.click();
    await expect(stage).toHaveAttribute("data-active-stack-id", "my-shelves");
    await expect(myShelvesRailBtn).toHaveAttribute("aria-current", "true");
    await expect(nextNav).toBeDisabled();
    await expect(nextNav).toContainText("— 右端 —");

    // 導線5: キーボード ArrowLeft / ArrowRight
    await page.keyboard.press("ArrowLeft");
    await expect(stage).toHaveAttribute("data-active-stack-id", "label");
    await page.keyboard.press("ArrowRight");
    await expect(stage).toHaveAttribute("data-active-stack-id", "my-shelves");

    // 先頭 reading-desk へ戻す
    await page
      .locator('[data-testid="quick-rail-item"][data-stack-id="reading-desk"]')
      .click();
    await expect(stage).toHaveAttribute("data-active-stack-id", "reading-desk");

    // 導線6: 平置き表紙タイル <button> 起点の横スワイプ（左スワイプ dx=-120）＋ 誤タップ抑止（プレビュー未起動・SCR-02 へ遷移しないこと）
    await dispatchHorizontalSwipeOnElement(
      page,
      '[data-testid="shelf-book-tile"][data-series-id="s-nav-1"]',
      -120,
      0,
    );
    await expect(stage).toHaveAttribute("data-active-stack-id", "title-kana");
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByTestId("book-pullout-preview-modal")).toHaveCount(0);

    // 右スワイプ（dx=+120）で reading-desk へ復帰
    await dispatchHorizontalSwipeOnElement(
      page,
      '[data-testid="library-sub-bay-card"][data-l2-stack-id="kana:a"]',
      120,
      0,
    );
    await expect(stage).toHaveAttribute("data-active-stack-id", "reading-desk");
    await expect(stage).toHaveAttribute("data-layer-depth", "1");

    // モバイル縦幅（375×667）ではフローティング矢印が非表示になること
    await page.setViewportSize({ width: 375, height: 667 });
    await expect(stagePrev).toBeHidden();
    await expect(stageNext).toBeHidden();

    // prefers-reduced-motion: reduce 時の即時切替確認
    await page.emulateMedia({ reducedMotion: "reduce" });
    await expect(stage).toHaveAttribute("data-reduced-motion", "true");
    const transitionDuration = await page
      .locator('[data-testid="library-stack-unit"][data-rel="center"]')
      .evaluate((el) => getComputedStyle(el).transitionDuration);
    expect(transitionDuration).toBe("0s");

    // reduced-motion 下でも回転・L2 ダイブが正常動作すること
    await nextNav.click();
    await expect(stage).toHaveAttribute("data-active-stack-id", "title-kana");
    await nextNav.click();
    await expect(stage).toHaveAttribute("data-active-stack-id", "genre");
    await page
      .locator(
        '[data-testid="library-sub-bay-card"][data-l2-stack-id="genre:SF"]',
      )
      .click();
    await expect(stage).toHaveAttribute("data-layer-depth", "2");
    await expect(stage).toHaveAttribute("data-active-stack-id", "genre:SF");

    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });

  test("(3) L1→L2 階層ダイブ（全 5 ディレクトリ書架）・L2 兄弟切替・パンくず（↑ 上へ / 親L1 / 館ルート）・⌂ エントランス 1 タップ復帰・優先度 4.5（L2→親L1→L0→minimizeApp）＆ Escape 段階復帰", async ({
    page,
  }) => {
    const pageErrors = trackPageErrors(page);
    const consoleErrors = trackConsoleErrors(page);
    await page.setViewportSize({ width: 375, height: 667 });
    // Test (2) で 3D トランジション実描画を検証済みのため、7 回の階層往復を行う Test (3) は reducedMotion で SwiftShader 描画負荷を抑えタイムアウトを防止
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/");
    await waitForServicesReady(page);
    await resetTestDatabase(page);

    await seedIndexedDbCatalog(page, {
      roots: [
        makeRoot("root-dive", "DiveWing", {
          displayName: "階層書庫",
          iconPreset: "hall",
          themePreset: "violet",
        }),
      ],
      series: [
        makeSeries("s-dive-1", "アオの物語", {
          titleReading: "あおのものがたり",
          authors: ["著者あ"],
          label: "レーベルX",
          tags: ["ファンタジー", "バトル"],
        }),
        makeSeries("s-dive-2", "カゼの物語", {
          titleReading: "かぜのものがたり",
          authors: ["著者か"],
          label: "レーベルY",
          tags: ["ファンタジー"],
        }),
      ],
      volumes: [
        makeVolume("v-dive-1", "s-dive-1", "root-dive", 1),
        makeVolume("v-dive-2", "s-dive-2", "root-dive", 1),
      ],
      collections: [makeCollection("col-fav", "お気に入り棚", 0)],
      seriesCollections: [
        {
          id: "col-fav::s-dive-1",
          collectionId: "col-fav",
          seriesId: "s-dive-1",
          addedAt: 1_760_000_000_000,
          updatedAt: 1_760_000_000_000,
          deletedAt: null,
        },
      ],
    });

    await page.reload();
    await waitForServicesReady(page);
    await enterWingFromEntrance(page, "root-dive");

    const stage = page.getByTestId("library-kinetic-stage");
    const breadcrumb = page.getByTestId("library-breadcrumb-bar");

    // 1. ジャンル書架 → L2 ダイブ＆L2 兄弟切替
    await page
      .locator('[data-testid="quick-rail-item"][data-stack-id="genre"]')
      .click();
    await waitForStageAnimationsSettled(page);
    await page
      .locator(
        '[data-testid="library-sub-bay-card"][data-l2-stack-id="genre:ファンタジー"]',
      )
      .click();

    await expect(stage).toHaveAttribute("data-layer-depth", "2");
    await expect(stage).toHaveAttribute(
      "data-active-stack-id",
      "genre:ファンタジー",
    );
    await expect(breadcrumb).toContainText("🏛️ 階層書庫");
    await expect(breadcrumb).toContainText("ジャンル書架");
    await expect(breadcrumb).toContainText("ファンタジー");
    await expect(page.getByTestId("breadcrumb-up-level-button")).toBeVisible();

    // L2 同階層での左右 90°回転移動（兄弟 L2 棚「バトル」へ）
    await page.getByTestId("neighbor-nav-next").click();
    await expect(stage).toHaveAttribute("data-layer-depth", "2");
    await expect(stage).toHaveAttribute("data-active-stack-id", "genre:バトル");
    await expect(breadcrumb).toContainText("バトル");

    // ↑ 上へ ボタンで親 L1（genre）へ浮上
    await page.getByTestId("breadcrumb-up-level-button").click();
    await expect(stage).toHaveAttribute("data-layer-depth", "1");
    await expect(stage).toHaveAttribute("data-active-stack-id", "genre");
    await expect(page.getByTestId("breadcrumb-up-level-button")).toHaveCount(0);

    // 2. タイトル五十音・著者別・レーベル・マイ書架それぞれの L2 ダイブ＆パンくず館ルート復帰
    await page
      .locator('[data-testid="quick-rail-item"][data-stack-id="title-kana"]')
      .click();
    await waitForStageAnimationsSettled(page);
    await page
      .locator(
        '[data-testid="library-sub-bay-card"][data-l2-stack-id="kana:a"]',
      )
      .click();
    await expect(stage).toHaveAttribute("data-layer-depth", "2");
    await expect(stage).toHaveAttribute("data-active-stack-id", "kana:a");
    // パンくずの館ルートボタンで L1 先頭（reading-desk）へ復帰
    await page.getByTestId("breadcrumb-wing-root-button").click();
    await expect(stage).toHaveAttribute("data-layer-depth", "1");
    await expect(stage).toHaveAttribute("data-active-stack-id", "reading-desk");

    await page
      .locator('[data-testid="quick-rail-item"][data-stack-id="author"]')
      .click();
    await waitForStageAnimationsSettled(page);
    await page
      .locator(
        '[data-testid="library-sub-bay-card"][data-l2-stack-id="author:著者あ"]',
      )
      .click();
    await expect(stage).toHaveAttribute("data-layer-depth", "2");
    await page.getByTestId("breadcrumb-parent-stack-button").click();
    await expect(stage).toHaveAttribute("data-layer-depth", "1");
    await expect(stage).toHaveAttribute("data-active-stack-id", "author");

    await page
      .locator('[data-testid="quick-rail-item"][data-stack-id="label"]')
      .click();
    await waitForStageAnimationsSettled(page);
    await page
      .locator(
        '[data-testid="library-sub-bay-card"][data-l2-stack-id="label:レーベルX"]',
      )
      .click();
    await expect(stage).toHaveAttribute("data-layer-depth", "2");
    await page.getByTestId("breadcrumb-up-level-button").click();
    await expect(stage).toHaveAttribute("data-layer-depth", "1");

    await page
      .locator('[data-testid="quick-rail-item"][data-stack-id="my-shelves"]')
      .click();
    await waitForStageAnimationsSettled(page);
    await page
      .locator(
        '[data-testid="library-sub-bay-card"][data-l2-stack-id="collection:col-fav"]',
      )
      .click();
    await expect(stage).toHaveAttribute("data-layer-depth", "2");
    await expect(stage).toHaveAttribute(
      "data-active-stack-id",
      "collection:col-fav",
    );

    // 3. L2 からヘッダー ⌂ エントランスで 1 タップ L0 復帰
    await page.getByTestId("header-entrance-button").click();
    await expect(page.getByTestId("library-entrance-view")).toBeVisible();

    // 4. Escape キー段階復帰（L2 → 親 L1 → L0）
    await enterWingFromEntrance(page, "root-dive");
    await page
      .locator('[data-testid="quick-rail-item"][data-stack-id="genre"]')
      .click();
    await waitForStageAnimationsSettled(page);
    await page
      .locator(
        '[data-testid="library-sub-bay-card"][data-l2-stack-id="genre:ファンタジー"]',
      )
      .click();
    await expect(stage).toHaveAttribute("data-layer-depth", "2");

    await page.keyboard.press("Escape");
    await expect(stage).toHaveAttribute("data-layer-depth", "1");
    await expect(stage).toHaveAttribute("data-active-stack-id", "genre");

    await page.keyboard.press("Escape");
    await expect(page.getByTestId("library-entrance-view")).toBeVisible();

    // 5. Android ハードウェア戻る優先度 4.5（L2 → 親 L1 → L0 → minimizeApp）
    await enterWingFromEntrance(page, "root-dive");
    await page
      .locator('[data-testid="quick-rail-item"][data-stack-id="genre"]')
      .click();
    await waitForStageAnimationsSettled(page);
    await page
      .locator(
        '[data-testid="library-sub-bay-card"][data-l2-stack-id="genre:ファンタジー"]',
      )
      .click();
    await expect(stage).toHaveAttribute("data-layer-depth", "2");

    const triggerHardwareBack = async (): Promise<number> =>
      page.evaluate(async () => {
        const bridge = window.__exLibrisServices?.appBridge as
          MockAppBridge | undefined;
        if (!bridge) {
          throw new Error("MockAppBridge is not available");
        }
        await bridge.triggerBackButton();
        return bridge.getMinimizeAppCallCount();
      });

    // 1回目: L2 → 親 L1
    expect(await triggerHardwareBack()).toBe(0);
    await expect(stage).toHaveAttribute("data-layer-depth", "1");
    await expect(stage).toHaveAttribute("data-active-stack-id", "genre");

    // 2回目: 親 L1 → L0
    expect(await triggerHardwareBack()).toBe(0);
    await expect(page.getByTestId("library-entrance-view")).toBeVisible();

    // 3回目: L0 → minimizeApp()（優先度 5）
    expect(await triggerHardwareBack()).toBe(1);

    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });

  test("(4) 棚内独立スクロールの SCR-02/03/04 往復復元・L0 再入館リセット・館内検索フィルタ適用＆消失 L2/L1 安全フォールバック・破損スマート棚編集モーダル閉鎖時の toBeFocused() 復帰", async ({
    page,
    context,
  }) => {
    const pageErrors = trackPageErrors(page);
    const consoleErrors = trackConsoleErrors(page);
    // スマホ縦画面（単ページ自動切替 ＋ 棚内縦スクロールを確実に発生させる）
    await page.setViewportSize({ width: 375, height: 667 });

    const archiveBytes = buildSyntheticThreePageArchive();
    await installDriveMediaRangeRoute(
      context,
      new Map([["drive-v-fan-05", archiveBytes]]),
    );

    await page.goto("/");
    await waitForServicesReady(page);
    await resetTestDatabase(page);
    await signInMockGoogle(page);

    const now = 1_760_000_000_000;
    const seriesList: SeriesRecord[] = [];
    const volumeList: VolumeRecord[] = [];

    // ファンタジー棚に 12 作品配置して独立縦スクロールを確保
    for (let i = 1; i <= 12; i += 1) {
      const padded = String(i).padStart(2, "0");
      const seriesId = `s-fan-${padded}`;
      const volumeId = `v-fan-${padded}`;
      seriesList.push(
        makeSeries(seriesId, `ファンタジー戦記 ${padded}`, {
          titleReading: `ふぁんたじーせんき ${padded}`,
          tags: ["ファンタジー"],
          authors: ["ファンタジー作家"],
          label: "",
          lastReadAt: now + (20 - i) * 1_000,
        }),
      );
      volumeList.push(
        makeVolume(volumeId, seriesId, "root-scroll", 1, {
          driveFileId: `drive-${volumeId}`,
          fileSize: archiveBytes.byteLength,
        }),
      );
    }

    // SF 単独作品（消失 L2 / 消失親 L1 フォールバック検証用：唯一の SF タグ＆唯一のレーベル）
    seriesList.push(
      makeSeries("s-sf-only", "スペースオデッセイ", {
        titleReading: "すぺーすおでっせい",
        tags: ["SF"],
        authors: ["SF作家"],
        label: "SFレーベル",
      }),
    );
    volumeList.push(
      makeVolume("v-sf-only", "s-sf-only", "root-scroll", 1, {
        fileSize: archiveBytes.byteLength,
      }),
    );

    // タグ無し作品（検索絞り込みによる L1 自動非表示検証用）
    seriesList.push(
      makeSeries("s-untagged-only", "タグなし特別編", {
        titleReading: "たぐなしとくべつへん",
        tags: [],
      }),
    );
    volumeList.push(
      makeVolume("v-untagged-only", "s-untagged-only", "root-scroll", 1, {
        fileSize: archiveBytes.byteLength,
      }),
    );

    await seedIndexedDbCatalog(page, {
      roots: [
        makeRoot("root-scroll", "ScrollWing", {
          displayName: "大閲覧館",
          themePreset: "amber",
        }),
      ],
      series: seriesList,
      volumes: volumeList,
      collections: [
        makeCollection("col-broken-smart", "破損スマート棚", 0, {
          kind: "smart",
          smartFilterJson: "{invalid-json",
        }),
      ],
    });

    await page.reload();
    await waitForServicesReady(page);
    await enterWingFromEntrance(page, "root-scroll");

    const stage = page.getByTestId("library-kinetic-stage");

    // 1. ジャンル → ファンタジー L2 へダイブして棚内独立縦スクロール
    await page
      .locator('[data-testid="quick-rail-item"][data-stack-id="genre"]')
      .click();
    await waitForStageAnimationsSettled(page);
    await page
      .locator(
        '[data-testid="library-sub-bay-card"][data-l2-stack-id="genre:ファンタジー"]',
      )
      .click();
    await expect(stage).toHaveAttribute("data-layer-depth", "2");
    await expect(stage).toHaveAttribute(
      "data-active-stack-id",
      "genre:ファンタジー",
    );

    const shelfScroll = page.getByTestId("library-active-shelf-scroll");
    const targetScrollTop = await shelfScroll.evaluate((el) => {
      const maxScroll = Math.max(0, el.scrollHeight - el.clientHeight);
      const next = Math.min(260, maxScroll);
      el.scrollTop = next;
      el.dispatchEvent(new Event("scroll", { bubbles: false }));
      return next;
    });
    expect(targetScrollTop).toBeGreaterThan(100);

    // 2. TR-01 (SCR-02) → TR-05 戻り（ボタン＆popstate）で L1/L2 パス＆棚内スクロール復元（スクロール位置を保持したまま s-fan-05 を選択）
    await openDetailFromShelfTile(
      page,
      page.locator(
        '[data-testid="shelf-book-tile"][data-series-id="s-fan-05"]',
      ),
      { dispatchClick: true },
    );
    await expect(page).toHaveURL(/\/series\/s-fan-05$/);
    await page.getByTestId("series-detail-back-button").click();
    await expect(page).toHaveURL(/\/$/);
    await expect(stage).toHaveAttribute("data-layer-depth", "2");
    await expect(stage).toHaveAttribute(
      "data-active-stack-id",
      "genre:ファンタジー",
    );
    await expect
      .poll(async () => shelfScroll.evaluate((el) => Math.round(el.scrollTop)))
      .toBeGreaterThanOrEqual(targetScrollTop - 10);

    await page.goForward();
    await expect(page).toHaveURL(/\/series\/s-fan-05$/);
    await page.goBack();
    await expect(page).toHaveURL(/\/$/);
    await expect(stage).toHaveAttribute("data-layer-depth", "2");
    await expect(stage).toHaveAttribute(
      "data-active-stack-id",
      "genre:ファンタジー",
    );
    await expect
      .poll(async () => shelfScroll.evaluate((el) => Math.round(el.scrollTop)))
      .toBeGreaterThanOrEqual(targetScrollTop - 10);

    // 3. TR-02b (SCR-03) → TR-08 戻り（Escape＆popstate）で L1/L2 パス＆棚内スクロール復元
    await quickReadFromShelfTile(
      page,
      page.locator(
        '[data-testid="shelf-book-tile"][data-series-id="s-fan-05"]',
      ),
      { dispatchClick: true },
    );
    await expect(page).toHaveURL(/\/read\/volume\/v-fan-05$/);
    await expect(page.getByTestId("reader-canvas")).toHaveAttribute(
      "data-rendered-page",
      "0",
      { timeout: 15_000 },
    );
    await page.keyboard.press("Escape");
    await expect(page).toHaveURL(/\/$/);
    await expect(stage).toHaveAttribute("data-layer-depth", "2");
    await expect(stage).toHaveAttribute(
      "data-active-stack-id",
      "genre:ファンタジー",
    );
    await expect
      .poll(async () => shelfScroll.evaluate((el) => Math.round(el.scrollTop)))
      .toBeGreaterThanOrEqual(targetScrollTop - 10);

    await page.goForward();
    await expect(page).toHaveURL(/\/read\/volume\/v-fan-05$/);
    await expect(page.getByTestId("reader-canvas")).toHaveAttribute(
      "data-rendered-page",
      "0",
      { timeout: 15_000 },
    );
    await page.goBack();
    await expect(page).toHaveURL(/\/$/);
    await expect(stage).toHaveAttribute("data-layer-depth", "2");
    await expect(stage).toHaveAttribute(
      "data-active-stack-id",
      "genre:ファンタジー",
    );
    await expect
      .poll(async () => shelfScroll.evaluate((el) => Math.round(el.scrollTop)))
      .toBeGreaterThanOrEqual(targetScrollTop - 10);

    // 4. TR-03 (SCR-04) → TR-09 戻り（ボタン＆popstate）で L1/L2 パス＆棚内スクロール復元
    await page.getByTestId("header-settings-button").click();
    await expect(page).toHaveURL(/\/settings$/);
    await page.getByTestId("settings-back-button").click();
    await expect(page).toHaveURL(/\/$/);
    await expect(stage).toHaveAttribute("data-layer-depth", "2");
    await expect(stage).toHaveAttribute(
      "data-active-stack-id",
      "genre:ファンタジー",
    );
    await expect
      .poll(async () => shelfScroll.evaluate((el) => Math.round(el.scrollTop)))
      .toBeGreaterThanOrEqual(targetScrollTop - 10);

    await page.goForward();
    await expect(page).toHaveURL(/\/settings$/);
    await page.goBack();
    await expect(page).toHaveURL(/\/$/);
    await expect(stage).toHaveAttribute("data-layer-depth", "2");
    await expect(stage).toHaveAttribute(
      "data-active-stack-id",
      "genre:ファンタジー",
    );
    await expect
      .poll(async () => shelfScroll.evaluate((el) => Math.round(el.scrollTop)))
      .toBeGreaterThanOrEqual(targetScrollTop - 10);

    // 5. L0 へ戻って再入館 → L1 先頭 reading-desk・depth=1・scrollTop=0 へリセット
    await page.getByTestId("header-entrance-button").click();
    await expect(page.getByTestId("library-entrance-view")).toBeVisible();
    await enterWingFromEntrance(page, "root-scroll");
    await expect(stage).toHaveAttribute("data-layer-depth", "1");
    await expect(stage).toHaveAttribute("data-active-stack-id", "reading-desk");
    await expect
      .poll(async () => shelfScroll.evaluate((el) => Math.round(el.scrollTop)))
      .toBe(0);

    // 6. 館内検索フィルタ適用＋BookshelfWingStatusStrip 表示＆解除
    await page.getByTestId("header-search-button").click();
    await page.getByTestId("bookshelf-search-input").fill("タグなし特別編");
    await page.getByTestId("bookshelf-search-apply-button").click();

    await expect(page.getByTestId("bookshelf-wing-status-strip")).toBeVisible();
    await expect(page.getByTestId("bookshelf-active-filters")).toContainText(
      "キーワード: タグなし特別編",
    );
    await expect(stage).toHaveAttribute("data-layer-depth", "1");
    await expect(stage).toHaveAttribute("data-active-stack-id", "reading-desk");
    expect(await getQuickRailStackIds(page)).toEqual([
      "reading-desk",
      "title-kana",
      "my-shelves",
    ]);

    // 絞り込み解除 → BookshelfWingStatusStrip が自動非表示へ戻る
    await page.getByTestId("bookshelf-clear-filter-button").click();
    await expect(page.getByTestId("bookshelf-wing-status-strip")).toHaveCount(
      0,
    );

    // 7. 滞在先 L2 消失 → 親 L1 安全浮上 ＆ 親 L1 消失 → reading-desk 安全フォールバック
    // (a) genre:SF L2 に滞在 → SCR-02 で SF タグを除去して TR-05 復帰 → genre:SF 消失・親 L1 (genre) へ安全浮上
    await page
      .locator('[data-testid="quick-rail-item"][data-stack-id="genre"]')
      .click();
    await waitForStageAnimationsSettled(page);
    await page
      .locator(
        '[data-testid="library-sub-bay-card"][data-l2-stack-id="genre:SF"]',
      )
      .click();
    await expect(stage).toHaveAttribute("data-layer-depth", "2");
    await expect(stage).toHaveAttribute("data-active-stack-id", "genre:SF");

    await openDetailFromShelfTile(
      page,
      page.locator(
        '[data-testid="shelf-book-tile"][data-series-id="s-sf-only"]',
      ),
    );
    await expect(page).toHaveURL(/\/series\/s-sf-only$/);
    await page.getByTestId("series-open-metadata-edit-button").click();
    await expect(page.getByTestId("series-metadata-edit-modal")).toBeVisible();
    await page.getByTestId("metadata-edit-tags-input").fill("");
    await page.getByTestId("metadata-edit-submit-button").click();
    await expect(page.getByTestId("series-metadata-edit-modal")).toHaveCount(0);
    await page.getByTestId("series-detail-back-button").click();
    await expect(page).toHaveURL(/\/$/);
    await expect(stage).toHaveAttribute("data-layer-depth", "1");
    await expect(stage).toHaveAttribute("data-active-stack-id", "genre");

    // (b) label:SFレーベル L2 に滞在 → SCR-02 でレーベルを除去して TR-05 復帰 → 親 L1 (label) 自体消失 → reading-desk へ安全フォールバック
    await page
      .locator('[data-testid="quick-rail-item"][data-stack-id="label"]')
      .click();
    await waitForStageAnimationsSettled(page);
    await page
      .locator(
        '[data-testid="library-sub-bay-card"][data-l2-stack-id="label:SFレーベル"]',
      )
      .click();
    await expect(stage).toHaveAttribute("data-layer-depth", "2");
    await expect(stage).toHaveAttribute(
      "data-active-stack-id",
      "label:SFレーベル",
    );

    await openDetailFromShelfTile(
      page,
      page.locator(
        '[data-testid="shelf-book-tile"][data-series-id="s-sf-only"]',
      ),
    );
    await expect(page).toHaveURL(/\/series\/s-sf-only$/);
    await page.getByTestId("series-open-metadata-edit-button").click();
    await expect(page.getByTestId("series-metadata-edit-modal")).toBeVisible();
    await page.getByTestId("metadata-edit-label-input").fill("");
    await page.getByTestId("metadata-edit-submit-button").click();
    await expect(page.getByTestId("series-metadata-edit-modal")).toHaveCount(0);
    await page.getByTestId("series-detail-back-button").click();
    await expect(page).toHaveURL(/\/$/);
    await expect(stage).toHaveAttribute("data-layer-depth", "1");
    await expect(stage).toHaveAttribute("data-active-stack-id", "reading-desk");

    // 8. 破損スマート棚編集モーダル閉鎖時の toBeFocused() 復帰検証
    await page
      .locator('[data-testid="quick-rail-item"][data-stack-id="my-shelves"]')
      .click();
    await waitForStageAnimationsSettled(page);
    await page
      .locator(
        '[data-testid="library-sub-bay-card"][data-l2-stack-id="collection:col-broken-smart"]',
      )
      .click();
    await expect(stage).toHaveAttribute("data-layer-depth", "2");
    await expect(stage).toHaveAttribute(
      "data-active-stack-id",
      "collection:col-broken-smart",
    );

    const brokenEditBtn = page.getByTestId(
      "bookshelf-broken-collection-edit-button",
    );
    await expect(brokenEditBtn).toBeVisible();

    // (a) キャンセル閉鎖時（ボタンが DOM に残存）：brokenEditBtn へフォーカス復帰
    await brokenEditBtn.click();
    await expect(page.getByTestId("bookshelf-search-modal")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("bookshelf-search-modal")).toHaveCount(0);
    await expect(brokenEditBtn).toBeFocused();

    // (b) 修復保存成功時（ボタンが DOM から消失）：breadcrumb-up-level-button へ安全フォーカス復帰
    await brokenEditBtn.click();
    await expect(page.getByTestId("bookshelf-search-modal")).toBeVisible();
    await page.getByTestId("bookshelf-search-input").fill("スペースオデッセイ");
    await page.getByTestId("bookshelf-search-update-smart-button").click();
    await expect(page.getByTestId("bookshelf-search-modal")).toHaveCount(0);
    await expect(brokenEditBtn).toHaveCount(0);
    await expect(
      page.locator(
        '[data-testid="shelf-book-tile"][data-series-id="s-sf-only"]',
      ),
    ).toBeVisible();
    await expect(page.getByTestId("breadcrumb-up-level-button")).toBeFocused();

    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });

  test("(5) 正面アクティブ書架限定の表紙優先抽出監視（待機書架の data-cover-volume-id 除外 ＋ 書架切替時の再走査＆viewport-high 昇格抽出）", async ({
    page,
    context,
  }) => {
    const pageErrors = trackPageErrors(page);
    const consoleErrors = trackConsoleErrors(page);
    await page.setViewportSize({ width: 1280, height: 800 });

    const archiveBytes = buildSyntheticThreePageArchive();
    const routeController = await installDriveMediaRangeRoute(
      context,
      new Map([
        ["drive-v-cov-action", archiveBytes],
        ["drive-v-cov-bg1", archiveBytes],
        ["drive-v-cov-bg2", archiveBytes],
        ["drive-v-cov-mystery", archiveBytes],
        ["drive-v-cov-sf", archiveBytes],
      ]),
    );

    try {
      await page.goto("/");
      await waitForServicesReady(page);
      await resetTestDatabase(page);
      await signInMockGoogle(page);

      const now = 1_760_000_000_000;
      await seedIndexedDbCatalog(page, {
        roots: [
          makeRoot("root-cov", "CoverWing", {
            displayName: "表紙監視館",
            themePreset: "amber",
          }),
        ],
        series: [
          makeSeries("s-cov-action", "アクション作品", {
            titleReading: "あくしょんさくひん",
            tags: ["アクション"],
            lastReadAt: now + 5_000,
          }),
          makeSeries("s-cov-bg1", "コメディ作品", {
            titleReading: "こめでぃさくひん",
            tags: ["コメディ"],
            lastReadAt: now + 4_000,
          }),
          makeSeries("s-cov-bg2", "ファンタジー作品", {
            titleReading: "ふぁんたじーさくひん",
            tags: ["ファンタジー"],
            lastReadAt: now + 3_000,
          }),
          makeSeries("s-cov-mystery", "ミステリー作品", {
            titleReading: "みすてりーさくひん",
            tags: ["ミステリー"],
            lastReadAt: now + 2_000,
          }),
          makeSeries("s-cov-sf", "エスエフ作品", {
            titleReading: "えすえふさくひん",
            tags: ["SF"],
            lastReadAt: now + 1_000,
          }),
        ],
        volumes: [
          makeVolume("v-cov-action", "s-cov-action", "root-cov", 1, {
            driveFileId: "drive-v-cov-action",
            fileSize: archiveBytes.byteLength,
            coverStatus: "pending",
            coverUpdatedAt: null,
          }),
          makeVolume("v-cov-bg1", "s-cov-bg1", "root-cov", 1, {
            driveFileId: "drive-v-cov-bg1",
            fileSize: archiveBytes.byteLength,
            coverStatus: "pending",
            coverUpdatedAt: null,
          }),
          makeVolume("v-cov-bg2", "s-cov-bg2", "root-cov", 1, {
            driveFileId: "drive-v-cov-bg2",
            fileSize: archiveBytes.byteLength,
            coverStatus: "pending",
            coverUpdatedAt: null,
          }),
          makeVolume("v-cov-mystery", "s-cov-mystery", "root-cov", 1, {
            driveFileId: "drive-v-cov-mystery",
            fileSize: archiveBytes.byteLength,
            coverStatus: "pending",
            coverUpdatedAt: null,
          }),
          makeVolume("v-cov-sf", "s-cov-sf", "root-cov", 1, {
            driveFileId: "drive-v-cov-sf",
            fileSize: archiveBytes.byteLength,
            coverStatus: "pending",
            coverUpdatedAt: null,
          }),
        ],
      });

      await page.reload();
      await waitForServicesReady(page);

      // IntersectionObserver による viewport-high 昇格完了を決定論的に確認するため setViewportVolumeIds をフック
      await page.evaluate(() => {
        const scheduler = window.__exLibrisServices?.coverExtractionScheduler;
        if (!scheduler) {
          throw new Error("coverExtractionScheduler is not available");
        }
        let latestBookshelfViewportIds: string[] = [];
        const originalSetViewport =
          scheduler.setViewportVolumeIds.bind(scheduler);
        scheduler.setViewportVolumeIds = (screenKey, volumeIds) => {
          if (screenKey === "bookshelf") {
            latestBookshelfViewportIds = Array.from(volumeIds);
          }
          originalSetViewport(screenKey, volumeIds);
        };
        (
          window as unknown as {
            __getLatestBookshelfViewportIds?: () => string[];
          }
        ).__getLatestBookshelfViewportIds = () => latestBookshelfViewportIds;
      });

      // 既定の test-harness 停止中に genre:アクション L2 へ移動して DOM 監視対象を検証
      await enterWingFromEntrance(page, "root-cov");
      await page
        .locator('[data-testid="quick-rail-item"][data-stack-id="genre"]')
        .click();
      await waitForStageAnimationsSettled(page);
      await page
        .locator(
          '[data-testid="library-sub-bay-card"][data-l2-stack-id="genre:アクション"]',
        )
        .click();

      const stage = page.getByTestId("library-kinetic-stage");
      await expect(stage).toHaveAttribute("data-layer-depth", "2");
      await expect(stage).toHaveAttribute(
        "data-active-stack-id",
        "genre:アクション",
      );
      await waitForStageAnimationsSettled(page);

      // 正面書架 (genre:アクション) のみ data-cover-volume-id が付与され、待機書架 (コメディ / ファンタジー / ミステリー / SF) は一切付与されないこと
      const activeObservedIds = await page.evaluate(() =>
        Array.from(document.querySelectorAll("[data-cover-volume-id]")).map(
          (el) => el.getAttribute("data-cover-volume-id"),
        ),
      );
      expect(activeObservedIds).toEqual(["v-cov-action"]);
      await expect
        .poll(() =>
          page.evaluate(
            () =>
              (
                window as unknown as {
                  __getLatestBookshelfViewportIds?: () => string[];
                }
              ).__getLatestBookshelfViewportIds?.() ?? [],
          ),
        )
        .toEqual(["v-cov-action"]);

      // 最大並列 3 スロットすべて（正面 v-cov-action ＋ 先行背景 2 冊 v-cov-bg1 / v-cov-bg2）をホールドして占有し、
      // 待機キューに v-cov-mystery と v-cov-sf が控えた状態で自動抽出を有効化する
      const actionHold = routeController.holdFile("drive-v-cov-action");
      const bg1Hold = routeController.holdFile("drive-v-cov-bg1");
      const bg2Hold = routeController.holdFile("drive-v-cov-bg2");
      await setCoverExtractionAutoRun(page, true);
      await Promise.all([actionHold.arrived, bg1Hold.arrived, bg2Hold.arrived]);

      // この時点で待機書架の v-cov-sf へ直接切替（ミステリーをスキップ）→ scanKey 変更による再走査で DOM 監視対象と viewport-high 昇格が v-cov-sf のみへ切替わる
      await page
        .locator('[data-testid="quick-rail-item"][data-stack-id="genre:SF"]')
        .click();
      await expect(stage).toHaveAttribute("data-active-stack-id", "genre:SF");
      await waitForStageAnimationsSettled(page);
      const switchedObservedIds = await page.evaluate(() =>
        Array.from(document.querySelectorAll("[data-cover-volume-id]")).map(
          (el) => el.getAttribute("data-cover-volume-id"),
        ),
      );
      expect(switchedObservedIds).toEqual(["v-cov-sf"]);
      await expect
        .poll(() =>
          page.evaluate(
            () =>
              (
                window as unknown as {
                  __getLatestBookshelfViewportIds?: () => string[];
                }
              ).__getLatestBookshelfViewportIds?.() ?? [],
          ),
        )
        .toEqual(["v-cov-sf"]);

      // 1 スロットのみ解放（actionHold）→ v-cov-action 完了直後に、新正面書架の v-cov-sf が待機書架 v-cov-mystery より先に抽出・描画されること
      actionHold.release();

      const sfCardImg = page
        .locator('[data-testid="shelf-book-tile"][data-series-id="s-cov-sf"]')
        .locator('img[src^="blob:"]');
      await expect(sfCardImg).toBeVisible({ timeout: 30_000 });

      // 残り 2 スロットを解放して全件完了を確認し、到着順（リクエスト開始順）で
      // drive-v-cov-action → drive-v-cov-sf が drive-v-cov-mystery より先に開始されたことを検証
      bg1Hold.release();
      bg2Hold.release();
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

      const firstArrivalOrder: string[] = [];
      for (const fileId of routeController.arrivedFileIds) {
        if (!firstArrivalOrder.includes(fileId)) {
          firstArrivalOrder.push(fileId);
        }
      }
      const actionIdx = firstArrivalOrder.indexOf("drive-v-cov-action");
      const sfIdx = firstArrivalOrder.indexOf("drive-v-cov-sf");
      const mysteryIdx = firstArrivalOrder.indexOf("drive-v-cov-mystery");
      expect(actionIdx).toBeGreaterThanOrEqual(0);
      expect(sfIdx).toBeGreaterThan(actionIdx);
      expect(mysteryIdx).toBeGreaterThan(sfIdx);
    } finally {
      routeController.releaseAllHolds();
      await setCoverExtractionAutoRun(page, false).catch(() => {});
    }

    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });

  test("(6) 2 館構成の館内「マイ書架」で他館専用手動棚・他館固定スマート棚を非表示とし、空の手動棚・全館スマート棚・自館固定スマート棚・自館所属手動棚を表示すること", async ({
    page,
  }) => {
    const pageErrors = trackPageErrors(page);
    const consoleErrors = trackConsoleErrors(page);
    await page.setViewportSize({ width: 390, height: 844 });

    await page.goto("/");
    await waitForServicesReady(page);
    await resetTestDatabase(page);

    const now = 1_760_000_000_000;
    const makeSmartJson = (rootFolderId: string | null) =>
      JSON.stringify({
        version: 1,
        criteria: {
          query: "",
          readStatus: "all",
          tags: [],
          rootFolderId,
        },
      });

    await seedIndexedDbCatalog(page, {
      roots: [
        makeRoot("root-wing-a", "WingA", {
          displayName: "本館コミック",
          themePreset: "amber",
        }),
        makeRoot("root-wing-b", "WingB", {
          displayName: "別館ライトノベル",
          themePreset: "sapphire",
        }),
      ],
      series: [
        makeSeries("s-wing-a-1", "本館タイトル", {
          titleReading: "ほんかんたいとる",
          tags: ["ファンタジー"],
        }),
        makeSeries("s-wing-b-1", "別館タイトル", {
          titleReading: "べっかんたいとる",
          tags: ["ファンタジー"],
        }),
      ],
      volumes: [
        makeVolume("v-wing-a-1", "s-wing-a-1", "root-wing-a", 1),
        makeVolume("v-wing-b-1", "s-wing-b-1", "root-wing-b", 1),
      ],
      collections: [
        makeCollection("col-empty-manual", "空の手動棚", 0),
        makeCollection("col-wing-a-manual", "本館専用手動棚", 1),
        makeCollection("col-wing-b-manual", "別館専用手動棚", 2),
        makeCollection("col-all-smart", "全館ファンタジー棚", 3, {
          kind: "smart",
          smartFilterJson: JSON.stringify({
            version: 1,
            criteria: {
              query: "",
              readStatus: "all",
              tags: ["ファンタジー"],
              rootFolderId: null,
            },
          }),
        }),
        makeCollection("col-wing-a-smart", "本館固定スマート棚", 4, {
          kind: "smart",
          smartFilterJson: makeSmartJson("root-wing-a"),
        }),
        makeCollection("col-wing-b-smart", "別館固定スマート棚", 5, {
          kind: "smart",
          smartFilterJson: makeSmartJson("root-wing-b"),
        }),
      ],
      seriesCollections: [
        {
          id: "col-wing-a-manual:s-wing-a-1",
          collectionId: "col-wing-a-manual",
          seriesId: "s-wing-a-1",
          addedAt: now,
          updatedAt: now,
          deletedAt: null,
        },
        {
          id: "col-wing-b-manual:s-wing-b-1",
          collectionId: "col-wing-b-manual",
          seriesId: "s-wing-b-1",
          addedAt: now,
          updatedAt: now,
          deletedAt: null,
        },
      ],
    });

    await page.reload();
    await waitForServicesReady(page);

    // 1. 本館 (root-wing-a) へ入館 → マイ書架に別館専用手動棚・別館固定スマート棚が出ないこと
    await enterWingFromEntrance(page, "root-wing-a");
    await page
      .locator('[data-testid="quick-rail-item"][data-stack-id="my-shelves"]')
      .click();
    await waitForStageAnimationsSettled(page);

    const wingACards = page.locator('[data-testid="library-sub-bay-card"]');
    await expect(wingACards).toHaveCount(4);
    const wingACardIds = await wingACards.evaluateAll((els) =>
      els.map((el) => el.getAttribute("data-l2-stack-id")),
    );
    expect(wingACardIds).toEqual([
      "collection:col-empty-manual",
      "collection:col-wing-a-manual",
      "collection:col-all-smart",
      "collection:col-wing-a-smart",
    ]);

    // 2. L0 へ戻り別館 (root-wing-b) へ入館 → マイ書架に本館専用手動棚・本館固定スマート棚が出ず、別館側が出ること
    await page.getByTestId("header-entrance-button").click();
    await expect(page.getByTestId("library-entrance-view")).toBeVisible();
    await enterWingFromEntrance(page, "root-wing-b");
    await page
      .locator('[data-testid="quick-rail-item"][data-stack-id="my-shelves"]')
      .click();
    await waitForStageAnimationsSettled(page);

    const wingBCards = page.locator('[data-testid="library-sub-bay-card"]');
    await expect(wingBCards).toHaveCount(4);
    const wingBCardIds = await wingBCards.evaluateAll((els) =>
      els.map((el) => el.getAttribute("data-l2-stack-id")),
    );
    expect(wingBCardIds).toEqual([
      "collection:col-empty-manual",
      "collection:col-wing-b-manual",
      "collection:col-all-smart",
      "collection:col-wing-b-smart",
    ]);

    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });

  test("(7) 館内4ボタン全表示時の375×667ヘッダー1行非折り返し ＆ スマホ横向き狭高(844×390/800×360/667×375)左情報サイドバー2ペイン化・棚高さ70%以上・操作・L2ダイブ・L0復帰・縦復帰・1280×600非干渉 (AC-BS-05, AC-BS-37 / HO-25)", async ({
    page,
  }) => {
    const pageErrors = trackPageErrors(page);
    const consoleErrors = trackConsoleErrors(page);
    await page.setViewportSize({ width: 375, height: 667 });
    await page.goto("/");
    await waitForServicesReady(page);
    await resetTestDatabase(page);
    await signInMockGoogle(page);

    const now = 1_760_000_000_000;
    await seedIndexedDbCatalog(page, {
      roots: [
        makeRoot("root-landscape", "LandscapeWing", {
          displayName: "横向き検証館",
          iconPreset: "manga",
          themePreset: "amber",
        }),
      ],
      series: [
        makeSeries("s-land-1", "アオハル戦記", {
          titleReading: "あおはるせんき",
          authors: ["作家A"],
          label: "レーベルA",
          tags: ["ファンタジー"],
          lastReadAt: now + 6_000,
        }),
        makeSeries("s-land-2", "イカロスの翼", {
          titleReading: "いかろすのつばさ",
          authors: ["作家B"],
          label: "レーベルB",
          tags: ["SF"],
          lastReadAt: now + 5_000,
        }),
        makeSeries("s-land-3", "ウラシマ紀行", {
          titleReading: "うらしまきこう",
          authors: ["作家C"],
          label: "レーベルC",
          tags: ["アクション"],
          lastReadAt: now + 4_000,
        }),
        makeSeries("s-land-4", "エメラルド年代記", {
          titleReading: "えめらるどねんだいき",
          authors: ["作家A"],
          label: "レーベルA",
          tags: [],
          lastReadAt: now + 3_000,
        }),
        makeSeries("s-land-5", "オデッセイ外伝", {
          titleReading: "おでっせいがいでん",
          authors: ["作家B"],
          label: "レーベルB",
          tags: [],
          lastReadAt: now + 2_000,
        }),
        makeSeries("s-land-6", "カレイド幻想曲", {
          titleReading: "かれいどげんそうきょく",
          authors: ["作家C"],
          label: "レーベルC",
          tags: [],
          lastReadAt: now + 1_000,
        }),
      ],
      volumes: [
        makeVolume("v-land-1", "s-land-1", "root-landscape", 1),
        makeVolume("v-land-2", "s-land-2", "root-landscape", 1),
        makeVolume("v-land-3", "s-land-3", "root-landscape", 1),
        makeVolume("v-land-4", "s-land-4", "root-landscape", 1),
        makeVolume("v-land-5", "s-land-5", "root-landscape", 1),
        makeVolume("v-land-6", "s-land-6", "root-landscape", 1),
      ],
    });

    await page.reload();
    await waitForServicesReady(page);
    await enterWingFromEntrance(page, "root-landscape");

    const stage = page.getByTestId("library-kinetic-stage");
    const header = page.locator("header.bookshelf-header");
    const headerTitle = header.locator("h1");
    const entranceBtn = page.getByTestId("header-entrance-button");
    const settingsBtn = page.getByTestId("header-settings-button");
    const breadcrumbBar = page.getByTestId("library-breadcrumb-bar");
    const neighborNav = page.getByTestId("library-neighbor-nav");
    const floatingNavs = page.locator(".stage-floating-nav");
    const sidebar = page.getByTestId("library-landscape-sidebar");
    const activeSubtitle = page.locator(
      '[data-testid="library-stack-unit"][data-rel="center"] .active-stack-subtitle',
    );
    const shelfScroll = page.getByTestId("library-active-shelf-scroll");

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

    const assertCompactLandscapeLayout = async (
      viewportHeight: number,
      minShelfHeightPx: number,
    ): Promise<void> => {
      await expect(sidebar).toHaveCount(1);
      await expect(sidebar).toBeVisible();
      await expect(header).toHaveCount(0);
      await expect(breadcrumbBar).toHaveCount(0);
      await expect(neighborNav).toHaveCount(0);
      await expect(activeSubtitle).toBeHidden();
      const floatingCount = await floatingNavs.count();
      for (let i = 0; i < floatingCount; i += 1) {
        await expect(floatingNavs.nth(i)).toBeHidden();
      }

      const sidebarBox = await sidebar.boundingBox();
      expect(sidebarBox).not.toBeNull();
      if (sidebarBox) {
        expect(sidebarBox.width).toBeGreaterThanOrEqual(148);
        expect(sidebarBox.width).toBeLessThanOrEqual(156);
      }

      await expect
        .poll(async () => (await shelfScroll.boundingBox())?.height ?? 0)
        .toBeGreaterThanOrEqual(minShelfHeightPx);
      const shelfBox = await shelfScroll.boundingBox();
      expect(shelfBox).not.toBeNull();
      if (shelfBox) {
        expect(shelfBox.height).toBeGreaterThanOrEqual(
          Math.floor(viewportHeight * 0.7),
        );
      }
    };

    // 1. スマホ縦 (375×667): 4ボタン全表示状態でヘッダー1行非折り返し・ナビ/サブタイトル表示・左サイドバー非表示・3列段組
    await expect(sidebar).toHaveCount(0);
    await expect(entranceBtn).toBeVisible();
    await expect(entranceBtn).toContainText("エントランス");
    await expect(page.getByTestId("header-search-button")).toBeVisible();
    await expect(page.getByTestId("header-sync-drive-button")).toBeVisible();
    await expect(settingsBtn).toBeVisible();
    await expect(neighborNav).toBeVisible();
    await expect(activeSubtitle).toBeVisible();
    await expect.poll(readTierZeroInfo).toEqual({ columns: 3, tileCount: 3 });

    const portraitHeaderBox = await header.boundingBox();
    const portraitTitleBox = await headerTitle.boundingBox();
    const portraitSettingsBox = await settingsBtn.boundingBox();
    expect(portraitHeaderBox).not.toBeNull();
    expect(portraitTitleBox).not.toBeNull();
    expect(portraitSettingsBox).not.toBeNull();
    if (portraitHeaderBox && portraitTitleBox && portraitSettingsBox) {
      expect(portraitHeaderBox.height).toBeLessThanOrEqual(64);
      const titleCenterY = portraitTitleBox.y + portraitTitleBox.height / 2;
      const settingsCenterY =
        portraitSettingsBox.y + portraitSettingsBox.height / 2;
      expect(Math.abs(titleCenterY - settingsCenterY)).toBeLessThanOrEqual(12);
    }

    // 2. スマホ横向き (844×390): 左情報サイドバー単独マウント・上部クローム/フローティング矢印/サブタイトル非表示・棚高さ >= 70% (>= 273px)・5列段組
    await page.setViewportSize({ width: 844, height: 390 });
    await assertCompactLandscapeLayout(390, 273);
    await expect.poll(readTierZeroInfo).toEqual({ columns: 5, tileCount: 5 });

    // サイドバー内縦型 quick-rail-item は棚コードなし・件数バッジ付きであること
    const readingDeskRailItem = sidebar.locator(
      '[data-testid="quick-rail-item"][data-stack-id="reading-desk"]',
    );
    await expect(readingDeskRailItem).toBeVisible();
    await expect(readingDeskRailItem).not.toContainText("DESK-01");
    await expect(
      readingDeskRailItem.getByTestId("quick-rail-item-badge"),
    ).toHaveText("6");

    // 3. 横向き状態 (844×390) での書架切替 3 導線（横スワイプ・側面プレートタップ・サイドバー縦型リストタップ）
    await expect(stage).toHaveAttribute("data-active-stack-id", "reading-desk");

    // 3a. 横スワイプ（左スワイプで reading-desk -> title-kana）
    await dispatchHorizontalSwipeOnElement(
      page,
      '[data-testid="shelf-book-tile"][data-series-id="s-land-1"]',
      -120,
      0,
    );
    await expect(stage).toHaveAttribute("data-active-stack-id", "title-kana");
    await waitForStageAnimationsSettled(page);

    // 3b. 待機書架側面プレートタップ（title-kana -> genre）
    const genreSidePanel = page.locator(
      '[data-testid="library-stack-side-panel"][data-stack-id="genre"]',
    );
    await expect(genreSidePanel).toBeVisible();
    const centerUnitBox = await page
      .locator('[data-testid="library-stack-unit"][data-rel="center"]')
      .boundingBox();
    const stageBox = await stage.boundingBox();
    expect(centerUnitBox).not.toBeNull();
    expect(stageBox).not.toBeNull();
    if (centerUnitBox !== null && stageBox !== null) {
      const clickX =
        (centerUnitBox.x +
          centerUnitBox.width +
          (stageBox.x + stageBox.width - 8)) /
        2;
      const clickY = stageBox.y + stageBox.height / 2;
      const hitSidePanelStackId = await page.evaluate(
        ({ x, y }) => {
          const el = document.elementFromPoint(x, y);
          const sidePanel = el?.closest<HTMLElement>(
            '[data-testid="library-stack-side-panel"]',
          );
          return sidePanel?.getAttribute("data-stack-id") ?? null;
        },
        { x: clickX, y: clickY },
      );
      expect(hitSidePanelStackId).toBe("genre");
      await page.mouse.click(clickX, clickY);
    }
    await expect(stage).toHaveAttribute("data-active-stack-id", "genre");
    await waitForStageAnimationsSettled(page);

    // 3c. サイドバー内縦型 quick-rail-item タップ（genre -> reading-desk -> genre）
    await sidebar
      .locator('[data-testid="quick-rail-item"][data-stack-id="reading-desk"]')
      .click();
    await expect(stage).toHaveAttribute("data-active-stack-id", "reading-desk");
    await sidebar
      .locator('[data-testid="quick-rail-item"][data-stack-id="genre"]')
      .click();
    await expect(stage).toHaveAttribute("data-active-stack-id", "genre");
    await waitForStageAnimationsSettled(page);

    // 4. 横向き状態での L2 詳細棚ダイブ＆サイドバー L2 パンくず・縦型リスト連動・「↑ 上へ」復帰
    await page
      .locator(
        '[data-testid="library-sub-bay-card"][data-l2-stack-id="genre:ファンタジー"]',
      )
      .click();
    await expect(stage).toHaveAttribute("data-layer-depth", "2");
    await expect(stage).toHaveAttribute(
      "data-active-stack-id",
      "genre:ファンタジー",
    );
    await expect(
      sidebar.getByTestId("breadcrumb-wing-root-button"),
    ).toBeVisible();
    await expect(sidebar.getByTestId("landscape-sidebar-parent-l1")).toHaveText(
      "ジャンル書架",
    );
    const upLevelBtn = sidebar.getByTestId("breadcrumb-up-level-button");
    await expect(upLevelBtn).toBeVisible();
    await expect(upLevelBtn).toHaveText("↑ 上へ");

    // 縦型リストが L2 サブ棚一覧へ連動切替していること
    const l2RailIds = await sidebar
      .getByTestId("quick-rail-item")
      .evaluateAll((els) =>
        els.map((el) => el.getAttribute("data-stack-id") ?? ""),
      );
    expect(l2RailIds).toEqual([
      "genre:SF",
      "genre:アクション",
      "genre:ファンタジー",
    ]);

    // 「↑ 上へ」ボタンで L1 (genre) へ復帰
    await upLevelBtn.click();
    await expect(stage).toHaveAttribute("data-layer-depth", "1");
    await expect(stage).toHaveAttribute("data-active-stack-id", "genre");
    await expect(sidebar.getByTestId("breadcrumb-up-level-button")).toHaveCount(
      0,
    );
    await expect(
      sidebar.getByTestId("landscape-sidebar-wing-label"),
    ).toBeVisible();

    // 5. 横向き状態でサイドバーの header-entrance-button から L0 エントランス復帰 → 1 行トップヘッダー切替 → 再入館で左サイドバー＆5列復帰
    await sidebar.getByTestId("header-entrance-button").click();
    await expect(page.getByTestId("library-entrance-view")).toBeVisible();
    await expect(sidebar).toHaveCount(0);
    await expect(header).toBeVisible();
    const entranceHeaderBox = await header.boundingBox();
    expect(entranceHeaderBox).not.toBeNull();
    if (entranceHeaderBox) {
      expect(entranceHeaderBox.height).toBeLessThanOrEqual(56);
    }

    await enterWingFromEntrance(page, "root-landscape");
    await assertCompactLandscapeLayout(390, 273);
    await expect.poll(readTierZeroInfo).toEqual({ columns: 5, tileCount: 5 });

    // 6. スマホ横向き (800×360): 左サイドバー表示・棚高さ >= 70% (>= 252px)・5列段組
    await page.setViewportSize({ width: 800, height: 360 });
    await assertCompactLandscapeLayout(360, 252);
    await expect.poll(readTierZeroInfo).toEqual({ columns: 5, tileCount: 5 });

    // 7. スマホ横向き (667×375): 左サイドバー表示・棚高さ >= 70% (>= 262px)・4列段組
    await page.setViewportSize({ width: 667, height: 375 });
    await assertCompactLandscapeLayout(375, 262);
    await expect.poll(readTierZeroInfo).toEqual({ columns: 4, tileCount: 4 });

    // 8. 縦画面 (375×667) へリサイズ復帰: 左サイドバー非表示、ヘッダー・LibraryNeighborNavBar・.active-stack-subtitle 再表示・3列段組復帰
    await page.setViewportSize({ width: 375, height: 667 });
    await expect(sidebar).toHaveCount(0);
    await expect(header).toBeVisible();
    await expect(neighborNav).toBeVisible();
    await expect(activeSubtitle).toBeVisible();
    await expect.poll(readTierZeroInfo).toEqual({ columns: 3, tileCount: 3 });

    // 9. デスクトップ横長 (1280×600): コンパクト横向きが誤発火せず、左サイドバー非表示・LibraryNeighborNavBar と .active-stack-subtitle 表示維持
    await page.setViewportSize({ width: 1280, height: 600 });
    await expect(sidebar).toHaveCount(0);
    await expect(header).toBeVisible();
    await expect(neighborNav).toBeVisible();
    await expect(activeSubtitle).toBeVisible();

    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });
});
