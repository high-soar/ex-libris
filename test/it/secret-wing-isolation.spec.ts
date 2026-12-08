import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import type { MockAppBridge } from "../../src/bridges/app/mockAppBridge";
import { serializeSmartFilterJson } from "../../src/shared/bookshelf/collectionFilterCodec";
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
  copyDiagnosticsViaSettings,
  deleteReadingProgressRecord,
  enterWingFromEntrance,
  openDetailFromShelfTile,
  quickReadFromShelfTile,
  readReadingProgressRecord,
  resetTestDatabase,
  trackPageErrors,
  waitForServicesReady,
} from "./helpers";

interface SeedSecretWingCatalogPayload {
  readonly roots: readonly DriveSyncRootRecord[];
  readonly series: readonly SeriesRecord[];
  readonly volumes: readonly VolumeRecord[];
  readonly progress?: readonly ReadingProgressRecord[];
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
  payload: SeedSecretWingCatalogPayload,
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

async function emitAppBridgeForeground(page: Page): Promise<void> {
  await page.evaluate(async () => {
    const bridge = window.__exLibrisServices?.appBridge as
      MockAppBridge | undefined;
    if (!bridge || typeof bridge.emitAppStateChange !== "function") {
      throw new Error("MockAppBridge.emitAppStateChange is not available");
    }
    await bridge.emitAppStateChange(true);
  });
}

async function readScreenPrivacyEnabled(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    const bridge = window.__exLibrisServices?.appBridge as
      MockAppBridge | undefined;
    if (!bridge || typeof bridge.isScreenPrivacyEnabled !== "boolean") {
      throw new Error("MockAppBridge.isScreenPrivacyEnabled is not available");
    }
    return bridge.isScreenPrivacyEnabled;
  });
}

async function openMyShelvesL1(page: Page): Promise<void> {
  await page
    .locator('[data-testid="quick-rail-item"][data-stack-id="my-shelves"]')
    .click();
  await expect(page.getByTestId("library-kinetic-stage")).toHaveAttribute(
    "data-active-stack-id",
    "my-shelves",
  );
  await page
    .locator('[data-testid="library-stack-unit"][data-stack-id="my-shelves"]')
    .evaluate((el) =>
      Promise.all(
        el
          .getAnimations()
          .map((animation) => animation.finished.catch(() => undefined)),
      ),
    );
}

async function getSubBayTitles(page: Page): Promise<string[]> {
  return page
    .getByTestId("library-sub-bay-card")
    .evaluateAll((nodes) =>
      nodes.map(
        (node) =>
          node
            .querySelector("div.truncate.text-sm.font-bold")
            ?.textContent?.trim() ?? "",
      ),
    );
}

async function getManagerItemNames(page: Page): Promise<string[]> {
  return page
    .getByTestId("collection-manager-item")
    .evaluateAll((elements) =>
      elements.map((el) => el.querySelectorAll("span")[1]?.textContent ?? ""),
    );
}

test.describe("SCN-13: シークレット館隔離表示・ロゴ長押しステルス切替・バックグラウンド自動OFF安全退避結合検証", () => {
  test.use({ viewport: { width: 1280, height: 800 } });

  test("(1) SCR-04 でシークレット設定 ON 時の書誌連携自動 OFF 連動・バッジ/表示切替トグル出現・リロード永続化・手動書誌連携 ON 復帰", async ({
    page,
  }) => {
    const pageErrors = trackPageErrors(page);
    const consoleErrors = trackConsoleErrors(page);

    await page.goto("/");
    await waitForServicesReady(page);
    await resetTestDatabase(page);

    const baseTime = 1_760_000_000_000;
    await seedIndexedDbCatalog(page, {
      roots: [
        makeRoot("root-normal", "NormalManga", {
          displayName: "通常マンガ館",
          metadataFetchEnabled: 1,
          isSecret: 0,
          addedAt: baseTime + 1_000,
        }),
        makeRoot("root-secret", "SecretArchive", {
          displayName: "秘密の書庫",
          metadataFetchEnabled: 1,
          isSecret: 0,
          addedAt: baseTime + 2_000,
        }),
      ],
      series: [
        makeSeries("s-normal-1", "通常作品"),
        makeSeries("s-secret-1", "秘密対象作品"),
      ],
      volumes: [
        makeVolume("v-normal-1", "s-normal-1", "root-normal", 1),
        makeVolume("v-secret-1", "s-secret-1", "root-secret", 1),
      ],
    });

    await page.reload();
    await waitForServicesReady(page);

    // SCR-04 へ遷移
    await page.getByTestId("header-settings-button").click();
    await expect(page).toHaveURL(/\/settings$/);

    // 初期状態：シークレット館 0 件のためセクション上部トグルは非表示
    await expect(page.getByTestId("toggle-secret-mode-button")).toHaveCount(0);

    const normalRow = page
      .getByTestId("sync-root-item")
      .filter({ hasText: "root-normal" });
    const secretRow = page
      .getByTestId("sync-root-item")
      .filter({ hasText: "root-secret" });

    await expect(secretRow.getByTestId("toggle-secret-root-button")).toHaveText(
      "シークレット: OFF",
    );
    await expect(
      secretRow.getByTestId("toggle-metadata-fetch-button"),
    ).toHaveText("書誌連携: ON");
    await expect(secretRow.getByTestId("sync-root-secret-badge")).toHaveCount(
      0,
    );

    // シークレット: ON へ切替 → 書誌連携が自動で OFF 連動し、バッジ・上部表示切替トグルが出現
    await secretRow.getByTestId("toggle-secret-root-button").click();

    await expect(secretRow.getByTestId("toggle-secret-root-button")).toHaveText(
      "シークレット: ON",
    );
    await expect(
      secretRow.getByTestId("toggle-secret-root-button"),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(
      secretRow.getByTestId("toggle-metadata-fetch-button"),
    ).toHaveText("書誌連携: OFF");
    await expect(
      secretRow.getByTestId("toggle-metadata-fetch-button"),
    ).toHaveAttribute("aria-pressed", "false");
    await expect(secretRow.getByTestId("sync-root-secret-badge")).toBeVisible();
    await expect(page.getByTestId("toggle-secret-mode-button")).toBeVisible();
    await expect(page.getByTestId("toggle-secret-mode-button")).toHaveText(
      "シークレット館の表示: OFF",
    );

    // 通常館は影響を受けないこと
    await expect(normalRow.getByTestId("toggle-secret-root-button")).toHaveText(
      "シークレット: OFF",
    );
    await expect(
      normalRow.getByTestId("toggle-metadata-fetch-button"),
    ).toHaveText("書誌連携: ON");

    // リロード後も シークレット: ON / 書誌連携: OFF が永続化されていること
    await page.reload();
    await waitForServicesReady(page);
    await expect(page).toHaveURL(/\/settings$/);

    const reloadedSecretRow = page
      .getByTestId("sync-root-item")
      .filter({ hasText: "root-secret" });
    await expect(
      reloadedSecretRow.getByTestId("toggle-secret-root-button"),
    ).toHaveText("シークレット: ON");
    await expect(
      reloadedSecretRow.getByTestId("toggle-metadata-fetch-button"),
    ).toHaveText("書誌連携: OFF");
    await expect(
      reloadedSecretRow.getByTestId("sync-root-secret-badge"),
    ).toBeVisible();
    await expect(page.getByTestId("toggle-secret-mode-button")).toHaveText(
      "シークレット館の表示: OFF",
    );

    // 後から手動で 書誌連携: ON に戻せること（リロード永続化含む）
    await reloadedSecretRow.getByTestId("toggle-metadata-fetch-button").click();
    await expect(
      reloadedSecretRow.getByTestId("toggle-metadata-fetch-button"),
    ).toHaveText("書誌連携: ON");
    await expect(
      reloadedSecretRow.getByTestId("toggle-secret-root-button"),
    ).toHaveText("シークレット: ON");

    await page.reload();
    await waitForServicesReady(page);
    const persistedSecretRow = page
      .getByTestId("sync-root-item")
      .filter({ hasText: "root-secret" });
    await expect(
      persistedSecretRow.getByTestId("toggle-secret-root-button"),
    ).toHaveText("シークレット: ON");
    await expect(
      persistedSecretRow.getByTestId("toggle-metadata-fetch-button"),
    ).toHaveText("書誌連携: ON");

    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });

  test("(2) 通常時 OFF の完全隔離（L0・再開バー・全体検索・マイ書架/棚管理の棚名隔離・URL直指定・通常館0件時空状態）", async ({
    page,
  }) => {
    const pageErrors = trackPageErrors(page);
    const consoleErrors = trackConsoleErrors(page);

    await page.goto("/");
    await waitForServicesReady(page);
    await resetTestDatabase(page);
    await signInMockGoogle(page);

    const baseTime = 1_760_000_000_000;
    await seedIndexedDbCatalog(page, {
      roots: [
        makeRoot("root-normal", "NormalWing", {
          displayName: "通常マンガ館",
          isSecret: 0,
          addedAt: baseTime + 1_000,
        }),
        makeRoot("root-secret", "SecretWing", {
          displayName: "極秘アーカイブ館",
          isSecret: 1,
          addedAt: baseTime + 2_000,
        }),
      ],
      series: [
        makeSeries("s-normal", "青空の物語", {
          titleReading: "あおぞらのものがたり",
          lastReadAt: baseTime + 10_000,
        }),
        makeSeries("s-secret", "極秘アーカイブ作品", {
          titleReading: "ごくひあーかいぶさくひん",
          lastReadAt: baseTime + 50_000,
        }),
      ],
      volumes: [
        makeVolume("v-normal-1", "s-normal", "root-normal", 1),
        makeVolume("v-secret-1", "s-secret", "root-secret", 1),
      ],
      progress: [
        makeProgress("v-normal-1", "reading", {
          currentPageIndex: 1,
          totalPageCount: 3,
          lastReadAt: baseTime + 10_000,
        }),
        makeProgress("v-secret-1", "reading", {
          currentPageIndex: 1,
          totalPageCount: 3,
          lastReadAt: baseTime + 50_000,
        }),
      ],
      collections: [
        makeCollection("col-secret-only", "秘密専用手動棚", "manual", 0),
        makeCollection("col-mixed", "通常含む手動棚", "manual", 1),
        makeCollection("col-empty", "空の手動棚", "manual", 2),
        makeCollection("col-secret-smart", "秘密館指定スマート棚", "smart", 3, {
          smartFilterJson: serializeSmartFilterJson({
            query: "",
            rootFolderId: "root-secret",
            readStatus: "all",
            tags: [],
          }),
        }),
        makeCollection("col-normal-smart", "通常館指定スマート棚", "smart", 4, {
          smartFilterJson: serializeSmartFilterJson({
            query: "",
            rootFolderId: "root-normal",
            readStatus: "all",
            tags: [],
          }),
        }),
      ],
      seriesCollections: [
        {
          id: "col-secret-only:s-secret",
          seriesId: "s-secret",
          collectionId: "col-secret-only",
          addedAt: baseTime + 1_000,
          updatedAt: baseTime + 1_000,
          deletedAt: null,
        },
        {
          id: "col-mixed:s-normal",
          seriesId: "s-normal",
          collectionId: "col-mixed",
          addedAt: baseTime + 2_000,
          updatedAt: baseTime + 2_000,
          deletedAt: null,
        },
        {
          id: "col-mixed:s-secret",
          seriesId: "s-secret",
          collectionId: "col-mixed",
          addedAt: baseTime + 2_500,
          updatedAt: baseTime + 2_500,
          deletedAt: null,
        },
      ],
    });

    await page.reload();
    await waitForServicesReady(page);

    // 1. L0 エントランスに通常館カードのみ表示され、総作品/冊数も通常館のみ集計
    await expect(page.getByTestId("library-entrance-view")).toBeVisible();
    await expect(page.getByTestId("secret-mode-banner")).toHaveCount(0);
    await expect(page.getByTestId("library-wing-gate-card")).toHaveCount(1);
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
    await expect(page.getByTestId("library-entrance-total-badge")).toHaveText(
      "全 1 作品 / 1 冊",
    );

    // 2. シークレット作品の方が新しく読まれていても再開バーには通常館作品のみ表示
    const resumeBar = page.getByTestId("library-quick-resume-bar");
    await expect(resumeBar).toBeVisible();
    await expect(resumeBar).toContainText("青空の物語");
    await expect(resumeBar).not.toContainText("極秘アーカイブ作品");

    // 3. 全体横断検索モーダルでシークレット館チップ非表示・シークレット作品検索 0 件
    await page.getByTestId("header-search-button").click();
    await expect(page.getByTestId("bookshelf-search-modal")).toBeVisible();
    await expect(
      page.locator(
        '[data-testid="bookshelf-search-wing-chip"][data-root-folder-id="root-normal"]',
      ),
    ).toBeVisible();
    await expect(
      page.locator(
        '[data-testid="bookshelf-search-wing-chip"][data-root-folder-id="root-secret"]',
      ),
    ).toHaveCount(0);
    await page.getByTestId("bookshelf-search-input").fill("極秘アーカイブ");
    await expect(page.getByTestId("bookshelf-search-result-item")).toHaveCount(
      0,
    );
    await expect(page.getByTestId("bookshelf-search-empty")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("bookshelf-search-modal")).toHaveCount(0);

    // 4. マイ書架・CollectionManagerModal の棚名隔離
    await enterWingFromEntrance(page, "root-normal");
    await openMyShelvesL1(page);

    const visibleSubBayTitles = await getSubBayTitles(page);
    expect(visibleSubBayTitles).toEqual([
      "通常含む手動棚",
      "空の手動棚",
      "通常館指定スマート棚",
    ]);
    expect(visibleSubBayTitles).not.toContain("秘密専用手動棚");
    expect(visibleSubBayTitles).not.toContain("秘密館指定スマート棚");

    await page.getByTestId("bookshelf-manage-collections-button").click();
    await expect(page.getByTestId("collection-manager-modal")).toBeVisible();
    const visibleManagerNames = await getManagerItemNames(page);
    expect(visibleManagerNames).toEqual([
      "通常含む手動棚",
      "空の手動棚",
      "通常館指定スマート棚",
    ]);
    expect(visibleManagerNames).not.toContain("秘密専用手動棚");
    expect(visibleManagerNames).not.toContain("秘密館指定スマート棚");
    await page.getByTestId("collection-manager-close-button").click();
    await expect(page.getByTestId("collection-manager-modal")).toHaveCount(0);

    // 5. URL 直指定の完全隔離（SCR-02 / SCR-03）
    await page.goto("/series/s-secret");
    await waitForServicesReady(page);
    await expect(page.getByTestId("series-detail-empty")).toBeVisible();
    await expect(page.getByTestId("series-detail-empty")).toContainText(
      "シリーズを表示できません",
    );
    await page.getByTestId("series-detail-empty-back-button").click();
    await expect(page).toHaveURL(/\/$/);

    await page.goto("/read/volume/v-secret-1");
    await waitForServicesReady(page);
    await expect(page.getByTestId("reader-error-view")).toBeVisible();
    await expect(page.getByTestId("reader-error-code")).toContainText(
      "VOLUME_UNAVAILABLE",
    );
    await page.getByTestId("reader-error-back-button").click();
    await expect(page).toHaveURL(/\/$/);

    // 6. 通常館を無効化（有効ルートがシークレット館のみ＆OFF）→ LocalArchiveEmptyState ＆ 同期ボタン disabled
    await page.getByTestId("header-settings-button").click();
    await expect(page).toHaveURL(/\/settings$/);
    const normalRow = page
      .getByTestId("sync-root-item")
      .filter({ hasText: "root-normal" });
    await normalRow.getByTestId("toggle-sync-root-button").click();
    await expect(normalRow.getByTestId("toggle-sync-root-button")).toHaveText(
      "同期: 無効",
    );
    await page.getByTestId("settings-back-button").click();
    await expect(page).toHaveURL(/\/$/);

    await expect(page.getByTestId("bookshelf-empty")).toBeVisible();
    await expect(page.getByTestId("library-entrance-view")).toHaveCount(0);
    await expect(page.getByTestId("header-sync-drive-button")).toBeDisabled();

    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });

  test("(3) ヘッダーロゴ 800ms 長押しステルス切替・ON 中統合表示・シークレット館詳細/リーダー閲覧・診断ログ非露出", async ({
    page,
    context,
  }) => {
    const pageErrors = trackPageErrors(page);
    const consoleErrors = trackConsoleErrors(page);

    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    const archiveBytes = buildSyntheticThreePageArchive();
    await installDriveMediaRangeRoute(
      context,
      new Map([["drive-v-secret-1", archiveBytes]]),
    );

    await page.goto("/");
    await waitForServicesReady(page);
    await resetTestDatabase(page);
    await signInMockGoogle(page);

    const secretSeriesTitle = "秘匿コミックス極秘タイトル";
    const secretRawFileName = "top_secret_hidden_archive_vol01.cbz";
    const baseTime = 1_760_000_000_000;
    await seedIndexedDbCatalog(page, {
      roots: [
        makeRoot("root-normal", "NormalWing", {
          displayName: "通常マンガ館",
          isSecret: 0,
          addedAt: baseTime + 1_000,
        }),
        makeRoot("root-secret", "SecretWing", {
          displayName: "秘密の書庫",
          isSecret: 1,
          themePreset: "violet",
          addedAt: baseTime + 2_000,
        }),
      ],
      series: [
        makeSeries("s-normal", "通常タイトル", {
          lastReadAt: baseTime + 10_000,
        }),
        makeSeries("s-secret", secretSeriesTitle, {
          lastReadAt: baseTime + 50_000,
        }),
      ],
      volumes: [
        makeVolume("v-normal-1", "s-normal", "root-normal", 1),
        makeVolume("v-secret-1", "s-secret", "root-secret", 1, {
          driveFileId: "drive-v-secret-1",
          rawFileName: secretRawFileName,
          fileSize: archiveBytes.byteLength,
        }),
      ],
      progress: [
        makeProgress("v-normal-1", "reading", {
          currentPageIndex: 1,
          totalPageCount: 3,
          lastReadAt: baseTime + 10_000,
        }),
        makeProgress("v-secret-1", "reading", {
          currentPageIndex: 0,
          totalPageCount: 3,
          lastReadAt: baseTime + 50_000,
        }),
      ],
      collections: [
        makeCollection("col-secret-only", "秘密専用手動棚", "manual", 0),
        makeCollection("col-secret-smart", "秘密館スマート棚", "smart", 1, {
          smartFilterJson: serializeSmartFilterJson({
            query: "",
            rootFolderId: "root-secret",
            readStatus: "all",
            tags: [],
          }),
        }),
      ],
      seriesCollections: [
        {
          id: "col-secret-only:s-secret",
          seriesId: "s-secret",
          collectionId: "col-secret-only",
          addedAt: baseTime + 1_000,
          updatedAt: baseTime + 1_000,
          deletedAt: null,
        },
      ],
    });

    await page.reload();
    await waitForServicesReady(page);

    // 初期状態 OFF
    await expect(page.getByTestId("library-wing-gate-card")).toHaveCount(1);
    await expect(page.getByTestId("secret-mode-banner")).toHaveCount(0);

    // ヘッダーロゴ 800ms 長押しでシークレット表示 ON
    await longPressBrandTrigger(page, true);

    await expect(page.getByTestId("secret-mode-banner")).toBeVisible();
    await expect(page.getByTestId("secret-mode-banner")).toContainText(
      "シークレット表示中",
    );
    await expect(page.getByTestId("secret-mode-hide-button")).toBeVisible();

    // 通常館＋シークレット館が L0 へ統合表示され、鍵バッジが付与されること
    await expect(page.getByTestId("library-wing-gate-card")).toHaveCount(2);
    const secretGate = page.locator(
      '[data-testid="library-wing-gate-card"][data-root-folder-id="root-secret"]',
    );
    await expect(secretGate).toBeVisible();
    await expect(
      secretGate.getByTestId("library-wing-secret-badge"),
    ).toBeVisible();
    await expect(page.getByTestId("library-entrance-total-badge")).toHaveText(
      "全 2 作品 / 2 冊",
    );

    // 再開バーにも最新のシークレット作品が表示されること
    await expect(page.getByTestId("library-quick-resume-bar")).toContainText(
      secretSeriesTitle,
    );

    // 全体横断検索モーダルにもシークレット館チップ・シークレット作品が出ること
    await page.getByTestId("header-search-button").click();
    await expect(
      page.locator(
        '[data-testid="bookshelf-search-wing-chip"][data-root-folder-id="root-secret"]',
      ),
    ).toBeVisible();
    await page.getByTestId("bookshelf-search-input").fill(secretSeriesTitle);
    await expect(page.getByTestId("bookshelf-search-result-item")).toHaveCount(
      1,
    );
    await expect(
      page.getByTestId("bookshelf-search-result-item").first(),
    ).toHaveAttribute("data-series-id", "s-secret");
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("bookshelf-search-modal")).toHaveCount(0);

    // シークレット館へ入館 → マイ書架で秘密棚が表示されることを確認 → 詳細 → リーダー閲覧
    await enterWingFromEntrance(page, "root-secret");
    await openMyShelvesL1(page);
    expect(await getSubBayTitles(page)).toEqual([
      "秘密専用手動棚",
      "秘密館スマート棚",
    ]);

    // 閲覧デスクへ戻って詳細へ遷移
    await page
      .locator('[data-testid="quick-rail-item"][data-stack-id="reading-desk"]')
      .click();
    await expect(page.getByTestId("library-kinetic-stage")).toHaveAttribute(
      "data-active-stack-id",
      "reading-desk",
    );
    await openDetailFromShelfTile(
      page,
      page.locator(
        '[data-testid="shelf-book-tile"][data-series-id="s-secret"]',
      ),
    );
    await expect(page).toHaveURL(/\/series\/s-secret$/);
    await expect(page.getByTestId("series-detail-title")).toHaveText(
      secretSeriesTitle,
    );

    // SCR-02 からリーダー（SCR-03）を起動して正常に描画されること
    await page.getByTestId("series-detail-primary-read-button").click();
    await expect(page).toHaveURL(/\/read\/volume\/v-secret-1$/);
    const canvas = page.getByTestId("reader-canvas");
    await expect(canvas).toHaveAttribute("data-rendered-page", "0", {
      timeout: 15_000,
    });

    // SCR-03 → SCR-02 → SCR-01 → SCR-04 で診断ログを確認し、シークレット作品タイトル・ファイル名が露出していないこと
    await page.keyboard.press("Escape");
    await expect(page).toHaveURL(/\/series\/s-secret$/);
    await page.getByTestId("series-detail-back-button").click();
    await expect(page).toHaveURL(/\/$/);

    const diagnosticReport = await copyDiagnosticsViaSettings(page);
    expect(diagnosticReport).not.toContain(secretSeriesTitle);
    expect(diagnosticReport).not.toContain(secretRawFileName);

    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });

  test("(4) バックグラウンド遷移 visibilitychange(hidden) による SCR-03/SCR-02/SCR-01 からの即時自動 OFF ＆ 進捗保存・L0 退避、「隠す」ボタン・リロード初期 OFF", async ({
    page,
    context,
  }) => {
    test.setTimeout(60_000);
    const pageErrors = trackPageErrors(page);
    const consoleErrors = trackConsoleErrors(page);

    // スマホ縦画面（単ページ自動切替）で 3 ページアーカイブのページ進行を決定論的に検証
    await page.setViewportSize({ width: 375, height: 667 });

    const archiveBytes = buildSyntheticThreePageArchive();
    await installDriveMediaRangeRoute(
      context,
      new Map([["drive-v-secret-1", archiveBytes]]),
    );

    await page.goto("/");
    await waitForServicesReady(page);
    await resetTestDatabase(page);
    await signInMockGoogle(page);

    const baseTime = 1_760_000_000_000;
    await seedIndexedDbCatalog(page, {
      roots: [
        makeRoot("root-normal", "NormalWing", {
          displayName: "通常マンガ館",
          isSecret: 0,
          addedAt: baseTime + 1_000,
        }),
        makeRoot("root-secret", "SecretWing", {
          displayName: "秘密の書庫",
          isSecret: 1,
          addedAt: baseTime + 2_000,
        }),
      ],
      series: [
        makeSeries("s-normal", "通常作品"),
        makeSeries("s-secret", "極秘リーダー検証作品"),
      ],
      volumes: [
        makeVolume("v-normal-1", "s-normal", "root-normal", 1),
        makeVolume("v-secret-1", "s-secret", "root-secret", 1, {
          driveFileId: "drive-v-secret-1",
          fileSize: archiveBytes.byteLength,
        }),
      ],
    });

    await page.reload();
    await waitForServicesReady(page);

    // 1. SCR-03 シークレット巻閲覧中に visibilitychange(hidden) → 進捗保存＆即時 / (L0) 退避・完全隔離
    await longPressBrandTrigger(page, true);
    await expect(page.getByTestId("secret-mode-banner")).toBeVisible();
    await enterWingFromEntrance(page, "root-secret");
    await quickReadFromShelfTile(
      page,
      page.locator(
        '[data-testid="shelf-book-tile"][data-series-id="s-secret"]',
      ),
    );
    await expect(page).toHaveURL(/\/read\/volume\/v-secret-1$/);

    const canvas = page.getByTestId("reader-canvas");
    await expect(canvas).toHaveAttribute("data-rendered-page", "0", {
      timeout: 15_000,
    });
    // rtl 右開きのため ArrowLeft で 2 ページ目（index=1）へ進む
    await page.keyboard.press("ArrowLeft");
    await expect(canvas).toHaveAttribute("data-rendered-page", "1", {
      timeout: 10_000,
    });

    // 進捗レコードを一旦削除し、visibilitychange(hidden) による同期フラッシュ保存を決定論的に証明
    await deleteReadingProgressRecord(page, "vol:v-secret-1");
    expect(await readReadingProgressRecord(page, "vol:v-secret-1")).toBeNull();

    await dispatchVisibilityHidden(page);

    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByTestId("library-entrance-view")).toBeVisible();
    await expect(page.getByTestId("secret-mode-banner")).toHaveCount(0);
    await expect(page.getByTestId("library-wing-gate-card")).toHaveCount(1);
    await expect(
      page.locator(
        '[data-testid="library-wing-gate-card"][data-root-folder-id="root-normal"]',
      ),
    ).toBeVisible();

    await expect
      .poll(async () => readReadingProgressRecord(page, "vol:v-secret-1"))
      .toMatchObject({
        targetKey: "vol:v-secret-1",
        volumeId: "v-secret-1",
        currentPageIndex: 1,
        totalPageCount: 3,
        readStatus: "reading",
      });

    // 2. SCR-02 シークレット専属シリーズ詳細表示中に visibilitychange(hidden) → 即時 / (L0) 退避
    await longPressBrandTrigger(page, true);
    await expect(page.getByTestId("secret-mode-banner")).toBeVisible();
    await enterWingFromEntrance(page, "root-secret");
    await openDetailFromShelfTile(
      page,
      page.locator(
        '[data-testid="shelf-book-tile"][data-series-id="s-secret"]',
      ),
    );
    await expect(page).toHaveURL(/\/series\/s-secret$/);
    await expect(page.getByTestId("series-detail-title")).toHaveText(
      "極秘リーダー検証作品",
    );

    await dispatchVisibilityHidden(page);

    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByTestId("library-entrance-view")).toBeVisible();
    await expect(page.getByTestId("secret-mode-banner")).toHaveCount(0);
    await expect(page.getByTestId("library-wing-gate-card")).toHaveCount(1);

    // 3. SCR-01 シークレット館内表示中（本引き抜きプレビューモーダル表示中）に visibilitychange(hidden) → モーダル即時閉鎖＆ L0 復帰（AC-BS-40）
    await longPressBrandTrigger(page, true);
    await expect(page.getByTestId("secret-mode-banner")).toBeVisible();
    await enterWingFromEntrance(page, "root-secret");
    await expect(page.getByTestId("bookshelf-page")).toHaveAttribute(
      "data-wing-mode",
      "wing",
    );
    await page
      .locator('[data-testid="shelf-book-tile"][data-series-id="s-secret"]')
      .click();
    await expect(page.getByTestId("book-pullout-preview-modal")).toBeVisible();

    await dispatchVisibilityHidden(page);

    await expect(page.getByTestId("book-pullout-preview-modal")).toHaveCount(0);
    await expect(page.getByTestId("library-entrance-view")).toBeVisible();
    await expect(page.getByTestId("bookshelf-page")).toHaveAttribute(
      "data-wing-mode",
      "entrance",
    );
    await expect(page.getByTestId("secret-mode-banner")).toHaveCount(0);
    await expect(page.getByTestId("library-wing-gate-card")).toHaveCount(1);

    // 4. secret-mode-hide-button（1 タップ「隠す」）で即時 OFF
    await longPressBrandTrigger(page, true);
    await expect(page.getByTestId("secret-mode-banner")).toBeVisible();
    await expect(page.getByTestId("library-wing-gate-card")).toHaveCount(2);

    await page.getByTestId("secret-mode-hide-button").click();
    await expect(page.getByTestId("secret-mode-banner")).toHaveCount(0);
    await expect(page.getByTestId("library-wing-gate-card")).toHaveCount(1);

    // 5. ON 中にページリロードすると常に OFF で起動すること
    await longPressBrandTrigger(page, true);
    await expect(page.getByTestId("secret-mode-banner")).toBeVisible();
    await expect(page.getByTestId("library-wing-gate-card")).toHaveCount(2);

    await page.reload();
    await waitForServicesReady(page);
    await expect(page.getByTestId("library-entrance-view")).toBeVisible();
    await expect(page.getByTestId("secret-mode-banner")).toHaveCount(0);
    await expect(page.getByTestId("library-wing-gate-card")).toHaveCount(1);

    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });

  test("(5) スマホ横向き狭高(844×390)の館内3D書架表示時に左サイドバー内ロゴ長押し800msでシークレット表示ON/OFF切替・サイドバー内バナー表示・「隠す」安全退避が動作すること (AC-BS-37, AC-BS-39, AC-BS-40 / HO-25)", async ({
    page,
  }) => {
    const pageErrors = trackPageErrors(page);
    const consoleErrors = trackConsoleErrors(page);

    await page.setViewportSize({ width: 844, height: 390 });
    await page.goto("/");
    await waitForServicesReady(page);
    await resetTestDatabase(page);

    const baseTime = 1_760_000_000_000;
    await seedIndexedDbCatalog(page, {
      roots: [
        makeRoot("root-normal", "NormalWing", {
          displayName: "通常マンガ館",
          isSecret: 0,
          addedAt: baseTime + 1_000,
        }),
        makeRoot("root-secret", "SecretWing", {
          displayName: "秘密の書庫",
          isSecret: 1,
          themePreset: "violet",
          addedAt: baseTime + 2_000,
        }),
      ],
      series: [
        makeSeries("s-normal", "通常作品", { lastReadAt: baseTime + 10_000 }),
        makeSeries("s-secret", "横向き極秘作品", {
          lastReadAt: baseTime + 20_000,
        }),
      ],
      volumes: [
        makeVolume("v-normal-1", "s-normal", "root-normal", 1),
        makeVolume("v-secret-1", "s-secret", "root-secret", 1),
      ],
    });

    await page.reload();
    await waitForServicesReady(page);

    // 通常館へ入館 → スマホ横向き左サイドバー単独マウント
    await enterWingFromEntrance(page, "root-normal");
    const sidebar = page.getByTestId("library-landscape-sidebar");
    await expect(sidebar).toBeVisible();
    await expect(page.locator("header.bookshelf-header")).toHaveCount(0);
    await expect(sidebar.getByTestId("secret-mode-banner")).toHaveCount(0);

    // 1. 左サイドバー内 header-brand-trigger を約 800ms 長押し → シークレット表示 ON＆サイドバー内にバナー表示
    await expect(sidebar.getByTestId("header-brand-trigger")).toBeVisible();
    await longPressBrandTrigger(page, true);
    await expect(sidebar.getByTestId("secret-mode-banner")).toBeVisible();
    await expect(sidebar.getByTestId("secret-mode-hide-button")).toBeVisible();

    // 2. 左サイドバー内 header-brand-trigger を再度約 800ms 長押し → シークレット表示 OFF
    await longPressBrandTrigger(page, false);
    await expect(sidebar.getByTestId("secret-mode-banner")).toHaveCount(0);

    // 3. 再度 ON にして L0 → シークレット館へ入館 → サイドバー内「隠す」ボタンで L0 へ安全退避
    await longPressBrandTrigger(page, true);
    await expect(sidebar.getByTestId("secret-mode-banner")).toBeVisible();

    await sidebar.getByTestId("header-entrance-button").click();
    await expect(page.getByTestId("library-entrance-view")).toBeVisible();
    await expect(page.getByTestId("library-wing-gate-card")).toHaveCount(2);

    await enterWingFromEntrance(page, "root-secret");
    await expect(sidebar).toBeVisible();
    await expect(sidebar.getByTestId("secret-mode-banner")).toBeVisible();

    await sidebar.getByTestId("secret-mode-hide-button").click();
    await expect(page.getByTestId("library-entrance-view")).toBeVisible();
    await expect(sidebar).toHaveCount(0);
    await expect(page.getByTestId("secret-mode-banner")).toHaveCount(0);
    await expect(page.getByTestId("library-wing-gate-card")).toHaveCount(1);
    await expect(
      page.locator(
        '[data-testid="library-wing-gate-card"][data-root-folder-id="root-normal"]',
      ),
    ).toBeVisible();

    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });

  test("(6) OFF時の全館絞り込み・混在手動棚中身・SeriesCollectionsModal隔離、SCR-04トグルON/OFF切替＆検索下書きゼロ化(R1-07)、MockAppBridge(appStateChange)自動OFFモーダル即閉鎖＆replace退避 (AC-BS-38, AC-BS-40, AC-SD-20, AC-ST-14)", async ({
    page,
  }) => {
    test.setTimeout(60_000);
    const pageErrors = trackPageErrors(page);
    const consoleErrors = trackConsoleErrors(page);

    await page.goto("/");
    await waitForServicesReady(page);
    await resetTestDatabase(page);
    await signInMockGoogle(page);

    const baseTime = 1_760_000_000_000;
    await seedIndexedDbCatalog(page, {
      roots: [
        makeRoot("root-normal", "NormalWing", {
          displayName: "通常マンガ館",
          isSecret: 0,
          addedAt: baseTime + 1_000,
        }),
        makeRoot("root-secret", "SecretWing", {
          displayName: "秘密の書庫",
          isSecret: 1,
          themePreset: "violet",
          addedAt: baseTime + 2_000,
        }),
      ],
      series: [
        makeSeries("s-normal", "通常冒険記", {
          titleReading: "つうじょうぼうけんき",
          lastReadAt: baseTime + 10_000,
        }),
        makeSeries("s-secret", "極秘秘匿作品", {
          titleReading: "ごくひひとくさくひん",
          lastReadAt: baseTime + 50_000,
        }),
      ],
      volumes: [
        makeVolume("v-normal-1", "s-normal", "root-normal", 1),
        makeVolume("v-secret-1", "s-secret", "root-secret", 1),
      ],
      collections: [
        makeCollection("col-secret-only", "秘密専用手動棚", "manual", 0),
        makeCollection("col-mixed", "混在手動棚", "manual", 1),
        makeCollection("col-empty", "空の手動棚", "manual", 2),
      ],
      seriesCollections: [
        {
          id: "col-secret-only:s-secret",
          seriesId: "s-secret",
          collectionId: "col-secret-only",
          addedAt: baseTime + 1_000,
          updatedAt: baseTime + 1_000,
          deletedAt: null,
        },
        {
          id: "col-mixed:s-normal",
          seriesId: "s-normal",
          collectionId: "col-mixed",
          addedAt: baseTime + 2_000,
          updatedAt: baseTime + 2_000,
          deletedAt: null,
        },
        {
          id: "col-mixed:s-secret",
          seriesId: "s-secret",
          collectionId: "col-mixed",
          addedAt: baseTime + 2_500,
          updatedAt: baseTime + 2_500,
          deletedAt: null,
        },
      ],
    });

    await page.reload();
    await waitForServicesReady(page);

    // 1. OFF時の全館絞り込み（all-filtered）でシークレット作品が除外されること
    await page.getByTestId("header-search-button").click();
    await expect(page.getByTestId("bookshelf-search-modal")).toBeVisible();
    await page.getByTestId("bookshelf-search-apply-button").click();
    await expect(page.getByTestId("bookshelf-search-modal")).toHaveCount(0);
    await expect(page.getByTestId("bookshelf-page")).toHaveAttribute(
      "data-wing-mode",
      "all-filtered",
    );
    await expect(page.getByTestId("series-card")).toHaveCount(1);
    await expect(page.getByTestId("series-card").first()).toContainText(
      "通常冒険記",
    );

    // 2. OFF時の混在手動棚（col-mixed）の中身からシークレット作品が除外されること
    await page.getByTestId("header-entrance-button").click();
    await expect(page.getByTestId("library-entrance-view")).toBeVisible();
    await enterWingFromEntrance(page, "root-normal");
    await openMyShelvesL1(page);
    await page
      .locator(
        '[data-testid="library-sub-bay-card"][data-l2-stack-id="collection:col-mixed"]',
      )
      .click();
    await expect(page.getByTestId("library-kinetic-stage")).toHaveAttribute(
      "data-layer-depth",
      "2",
    );
    await expect(page.getByTestId("library-kinetic-stage")).toHaveAttribute(
      "data-active-stack-id",
      "collection:col-mixed",
    );
    await expect(
      page.locator(
        '[data-testid="shelf-book-tile"][data-series-id="s-normal"]',
      ),
    ).toBeVisible();
    await expect(
      page.locator(
        '[data-testid="shelf-book-tile"][data-series-id="s-secret"]',
      ),
    ).toHaveCount(0);

    // 3. OFF時の SeriesCollectionsModal（SCR-02）からシークレット専用手動棚が除外されること (AC-SD-20)
    await openDetailFromShelfTile(
      page,
      page.locator(
        '[data-testid="shelf-book-tile"][data-series-id="s-normal"]',
      ),
    );
    await expect(page).toHaveURL(/\/series\/s-normal$/);
    await page.getByTestId("series-open-collections-button").click();
    const collectionsDialog = page.getByRole("dialog", {
      name: "コレクション設定",
    });
    await expect(collectionsDialog).toBeVisible();
    await expect(
      page.locator(
        '[data-testid="series-collections-checkbox"][data-collection-id="col-mixed"]',
      ),
    ).toBeVisible();
    await expect(
      page.locator(
        '[data-testid="series-collections-checkbox"][data-collection-id="col-empty"]',
      ),
    ).toBeVisible();
    await expect(
      page.locator(
        '[data-testid="series-collections-checkbox"][data-collection-id="col-secret-only"]',
      ),
    ).toHaveCount(0);
    await page.getByTestId("series-collections-close-button").click();
    await expect(collectionsDialog).toHaveCount(0);
    await page.getByTestId("series-detail-back-button").click();
    await expect(page).toHaveURL(/\/$/);

    // 4. SCR-04 toggle-secret-mode-button の実クリック ON/OFF 切替 (AC-ST-14) ＆ ON中 all-filtered/検索下書き→SCR-04 OFF 復帰時の L0 退避・検索残骸ゼロ確認 (R1-07)
    await page.getByTestId("header-settings-button").click();
    await expect(page).toHaveURL(/\/settings$/);
    const secretModeToggle = page.getByTestId("toggle-secret-mode-button");
    await expect(secretModeToggle).toHaveText("シークレット館の表示: OFF");
    await expect(secretModeToggle).toHaveAttribute("aria-pressed", "false");

    await secretModeToggle.click();
    await expect(secretModeToggle).toHaveText("シークレット館の表示: ON");
    await expect(secretModeToggle).toHaveAttribute("aria-pressed", "true");

    await page.getByTestId("settings-back-button").click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByTestId("secret-mode-banner")).toBeVisible();

    // L0 エントランスへ戻してから全館絞り込み（all-filtered）へ入り検索クエリ適用
    await page.getByTestId("header-entrance-button").click();
    await expect(page.getByTestId("library-entrance-view")).toBeVisible();
    await page.getByTestId("header-search-button").click();
    await expect(page.getByTestId("bookshelf-search-modal")).toBeVisible();
    await page.getByTestId("bookshelf-search-input").fill("極秘");
    await page.getByTestId("bookshelf-search-apply-button").click();
    await expect(page.getByTestId("bookshelf-page")).toHaveAttribute(
      "data-wing-mode",
      "all-filtered",
    );
    await expect(page.getByTestId("series-card")).toHaveCount(1);
    await expect(page.getByTestId("series-card").first()).toContainText(
      "極秘秘匿作品",
    );

    // SCR-04 でトグル OFF に切替 → `/` 復帰時に L0 へ戻り検索クエリ・下書き残骸が残らないこと (R1-07)
    await page.getByTestId("header-settings-button").click();
    await expect(page).toHaveURL(/\/settings$/);
    await expect(secretModeToggle).toHaveText("シークレット館の表示: ON");
    await secretModeToggle.click();
    await expect(secretModeToggle).toHaveText("シークレット館の表示: OFF");
    await expect(secretModeToggle).toHaveAttribute("aria-pressed", "false");

    await page.getByTestId("settings-back-button").click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByTestId("bookshelf-page")).toHaveAttribute(
      "data-wing-mode",
      "entrance",
    );
    await expect(page.getByTestId("library-entrance-view")).toBeVisible();
    await expect(page.getByTestId("secret-mode-banner")).toHaveCount(0);
    await expect(page.getByTestId("library-wing-gate-card")).toHaveCount(1);
    await page.getByTestId("header-search-button").click();
    await expect(page.getByTestId("bookshelf-search-input")).toHaveValue("");
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("bookshelf-search-modal")).toHaveCount(0);

    // 5. MockAppBridge.emitAppStateChange(false)（Capacitor実機バックグラウンド経路相当）による
    //    検索モーダル即時クローズ（＋下書きクリア）＆ FLAG_SECURE 相当の保護維持・フォアグラウンド復帰後解除
    expect(await readScreenPrivacyEnabled(page)).toBe(false);
    await longPressBrandTrigger(page, true);
    await expect(page.getByTestId("secret-mode-banner")).toBeVisible();
    expect(await readScreenPrivacyEnabled(page)).toBe(true);
    await page.getByTestId("header-search-button").click();
    await expect(page.getByTestId("bookshelf-search-modal")).toBeVisible();
    await page.getByTestId("bookshelf-search-input").fill("秘匿下書きクエリ");

    await emitAppBridgeBackground(page);

    await expect(page.getByTestId("bookshelf-search-modal")).toHaveCount(0);
    await expect(page.getByTestId("secret-mode-banner")).toHaveCount(0);
    await expect(page.getByTestId("library-entrance-view")).toBeVisible();
    // OS タスクスイッチャー撮影保護のためバックグラウンド中は true を維持し、復帰後に false 解除
    expect(await readScreenPrivacyEnabled(page)).toBe(true);
    await emitAppBridgeForeground(page);
    expect(await readScreenPrivacyEnabled(page)).toBe(false);

    await page.getByTestId("header-search-button").click();
    await expect(page.getByTestId("bookshelf-search-input")).toHaveValue("");
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("bookshelf-search-modal")).toHaveCount(0);

    // 6. MockAppBridge.emitAppStateChange(false) による CollectionManagerModal 即時クローズ＆ L0 退避
    await longPressBrandTrigger(page, true);
    await expect(page.getByTestId("secret-mode-banner")).toBeVisible();
    expect(await readScreenPrivacyEnabled(page)).toBe(true);
    await enterWingFromEntrance(page, "root-secret");
    await openMyShelvesL1(page);
    await page.getByTestId("bookshelf-manage-collections-button").click();
    await expect(page.getByTestId("collection-manager-modal")).toBeVisible();

    await emitAppBridgeBackground(page);

    await expect(page.getByTestId("collection-manager-modal")).toHaveCount(0);
    await expect(page.getByTestId("secret-mode-banner")).toHaveCount(0);
    await expect(page.getByTestId("library-entrance-view")).toBeVisible();
    expect(await readScreenPrivacyEnabled(page)).toBe(true);
    await emitAppBridgeForeground(page);
    expect(await readScreenPrivacyEnabled(page)).toBe(false);

    // 7. MockAppBridge.emitAppStateChange(false) によるシークレット詳細からの退避が replace であり
    //    page.goBack() でシークレット URL に戻らないこと
    await longPressBrandTrigger(page, true);
    await expect(page.getByTestId("secret-mode-banner")).toBeVisible();
    expect(await readScreenPrivacyEnabled(page)).toBe(true);
    await enterWingFromEntrance(page, "root-secret");
    await openDetailFromShelfTile(
      page,
      page.locator(
        '[data-testid="shelf-book-tile"][data-series-id="s-secret"]',
      ),
    );
    await expect(page).toHaveURL(/\/series\/s-secret$/);

    await emitAppBridgeBackground(page);

    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByTestId("library-entrance-view")).toBeVisible();
    await expect(page.getByTestId("secret-mode-banner")).toHaveCount(0);
    expect(await readScreenPrivacyEnabled(page)).toBe(true);
    await emitAppBridgeForeground(page);
    expect(await readScreenPrivacyEnabled(page)).toBe(false);

    await page.goBack();
    await expect(page).not.toHaveURL(/\/series\/s-secret/);
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByTestId("library-wing-gate-card")).toHaveCount(1);

    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });

  test("(7) ヘッダーロゴ短タップ(300ms)非発火 ＆ 800ms以上長押し発火を page.clock で決定論的に検証 (AC-BS-39)", async ({
    page,
  }) => {
    const pageErrors = trackPageErrors(page);
    const consoleErrors = trackConsoleErrors(page);

    await page.goto("/");
    await waitForServicesReady(page);
    await resetTestDatabase(page);

    const baseTime = 1_760_000_000_000;
    await seedIndexedDbCatalog(page, {
      roots: [
        makeRoot("root-normal", "NormalWing", {
          displayName: "通常マンガ館",
          isSecret: 0,
          addedAt: baseTime + 1_000,
        }),
        makeRoot("root-secret", "SecretWing", {
          displayName: "秘密の書庫",
          isSecret: 1,
          addedAt: baseTime + 2_000,
        }),
      ],
      series: [
        makeSeries("s-normal", "通常作品"),
        makeSeries("s-secret", "秘密作品"),
      ],
      volumes: [
        makeVolume("v-normal-1", "s-normal", "root-normal", 1),
        makeVolume("v-secret-1", "s-secret", "root-secret", 1),
      ],
    });

    await page.reload();
    await waitForServicesReady(page);
    await expect(page.getByTestId("library-entrance-view")).toBeVisible();
    await expect(page.getByTestId("secret-mode-banner")).toHaveCount(0);

    // 仮想クロックをインストールして一時停止し、タイマー進行を 100% 決定論的に制御（waitForTimeout 不使用）
    await page.clock.install();
    await page.clock.pauseAt(Date.now() + 1_000);
    const trigger = page.getByTestId("header-brand-trigger");
    const box = await trigger.boundingBox();
    if (!box) {
      throw new Error("header-brand-trigger boundingBox is not available");
    }
    const cx = box.x + box.width / 2;
    const cy = box.y + box.height / 2;

    // 1. 300ms 短タップで離す → さらに 1000ms 経過してもシークレット表示は ON にならないこと
    await page.mouse.move(cx, cy);
    await page.mouse.down();
    await page.clock.runFor(300);
    await page.mouse.up();
    await page.clock.runFor(1000);
    await expect(page.getByTestId("secret-mode-banner")).toHaveCount(0);
    await expect(page.getByTestId("library-wing-gate-card")).toHaveCount(1);

    // 2. 799ms 時点では未発火、800ms 到達でシークレット表示 ON に切り替わること
    await page.mouse.down();
    await page.clock.runFor(799);
    await expect(page.getByTestId("secret-mode-banner")).toHaveCount(0);
    await page.clock.runFor(1);
    await page.mouse.up();
    await expect(page.getByTestId("secret-mode-banner")).toBeVisible();
    await expect(page.getByTestId("library-wing-gate-card")).toHaveCount(2);

    expect(pageErrors).toEqual([]);
    expect(consoleErrors).toEqual([]);
  });
});
