import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { buildSyntheticZip } from "../../src/engine/zip/__fixtures__/zipBuilder";
import {
  buildCorruptZipBytes,
  buildSyntheticThreePageArchive,
  copyDiagnosticsViaSettings,
  createFileDataTransfer,
  createSplitColorPng,
  createSyntheticPng,
  enterWingFromEntrance,
  openDetailFromShelfTile,
  quickReadFromShelfTile,
  readPngCenterPixel,
  readZipIndexCacheRecord,
  resetTestDatabase,
  trackPageErrors,
  waitForServicesReady,
} from "./helpers";

interface RecordedCoverMediaRequest {
  readonly seq: number;
  readonly url: string;
  readonly fileId: string;
  readonly start: number | null;
  readonly end: number | null;
  readonly status: number;
  readonly receivedAt: number;
  readonly completedAt: number;
}

interface QueuedRouteFault {
  readonly status: 429 | 403;
  readonly body: unknown;
}

interface HoldGate {
  readonly arrived: Promise<void>;
  readonly release: () => void;
}

interface MultiFileHoldGate {
  readonly waitForCount: (count: number) => Promise<readonly string[]>;
  readonly release: () => void;
}

interface CoverDriveMediaRouteController {
  readonly requests: RecordedCoverMediaRequest[];
  readonly getLatestSeq: () => number;
  readonly clearRequests: () => void;
  readonly setArchive: (fileId: string, bytes: Uint8Array | null) => void;
  readonly queueFault: (fileId: string, fault: QueuedRouteFault) => void;
  readonly holdFile: (fileId: string) => HoldGate;
  readonly holdAllFiles: (
    excludeFileIds?: ReadonlySet<string>,
  ) => MultiFileHoldGate;
  readonly releaseAllHolds: () => void;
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

function buildLargeCoverArchive(
  rgba: readonly [number, number, number, number],
): Uint8Array {
  const coverPng = createSyntheticPng(rgba, 500, 700);
  const page2Png = createSyntheticPng([0, 255, 0, 255], 64, 96);
  const page3Png = createSyntheticPng([0, 0, 255, 255], 64, 96);
  return buildSyntheticZip({
    entries: [
      { name: "001.png", data: coverPng, compressionMethod: 8 },
      { name: "002.png", data: page2Png, compressionMethod: 0 },
      { name: "003.png", data: page3Png, compressionMethod: 8 },
    ],
  });
}

function buildSmallCoverArchive(
  rgba: readonly [number, number, number, number],
): Uint8Array {
  const smallCoverPng = createSyntheticPng(rgba, 80, 120);
  const page2Png = createSyntheticPng([0, 255, 0, 255], 64, 96);
  return buildSyntheticZip({
    entries: [
      { name: "001.png", data: smallCoverPng, compressionMethod: 0 },
      { name: "002.png", data: page2Png, compressionMethod: 8 },
    ],
  });
}

async function installCoverDriveMediaRoute(
  context: BrowserContext,
  initialArchives: ReadonlyMap<string, Uint8Array>,
): Promise<CoverDriveMediaRouteController> {
  const archives = new Map<string, Uint8Array>(initialArchives);
  const faultsByFileId = new Map<string, QueuedRouteFault[]>();
  const holdsByFileId = new Map<
    string,
    {
      resolveArrived: () => void;
      gatePromise: Promise<void>;
      release: () => void;
    }
  >();
  let pendingMultiHold: {
    readonly excludeFileIds: ReadonlySet<string>;
    readonly heldFileIds: Set<string>;
    readonly waiters: {
      readonly targetCount: number;
      readonly resolve: (fileIds: readonly string[]) => void;
    }[];
    gatePromise: Promise<void>;
    release: () => void;
  } | null = null;
  const requests: RecordedCoverMediaRequest[] = [];
  let requestSeq = 0;

  await context.route(
    "https://www.googleapis.com/drive/v3/files/**",
    async (route) => {
      const request = route.request();
      const method = request.method();
      const url = request.url();

      if (method === "OPTIONS") {
        await route
          .fulfill({ status: 204, headers: CORS_HEADERS })
          .catch(() => {
            // ブラウザ中断時は無視
          });
        return;
      }

      const seq = ++requestSeq;
      const receivedAt = Date.now();
      const parsedUrl = new URL(url);
      const segments = parsedUrl.pathname.split("/").filter(Boolean);
      const fileId = decodeURIComponent(segments[segments.length - 1] ?? "");
      const headers = await request.allHeaders();
      const rangeHeader = headers["range"] ?? null;

      if (
        pendingMultiHold !== null &&
        !pendingMultiHold.excludeFileIds.has(fileId)
      ) {
        const hold = pendingMultiHold;
        hold.heldFileIds.add(fileId);
        for (let i = hold.waiters.length - 1; i >= 0; i -= 1) {
          if (hold.heldFileIds.size >= hold.waiters[i].targetCount) {
            const waiter = hold.waiters[i];
            hold.waiters.splice(i, 1);
            waiter.resolve([...hold.heldFileIds]);
          }
        }
        await hold.gatePromise;
      }

      const activeHold = holdsByFileId.get(fileId);
      if (activeHold) {
        activeHold.resolveArrived();
        await activeHold.gatePromise;
      }

      const queuedFaults = faultsByFileId.get(fileId);
      if (queuedFaults && queuedFaults.length > 0) {
        const fault = queuedFaults.shift()!;
        requests.push({
          seq,
          url,
          fileId,
          start: null,
          end: null,
          status: fault.status,
          receivedAt,
          completedAt: Date.now(),
        });
        await route
          .fulfill({
            status: fault.status,
            headers: {
              ...CORS_HEADERS,
              "Content-Type": "application/json",
            },
            body: JSON.stringify(fault.body),
          })
          .catch(() => {
            // ブラウザ中断時は無視
          });
        return;
      }

      const archive = archives.get(fileId);
      if (!archive) {
        requests.push({
          seq,
          url,
          fileId,
          start: null,
          end: null,
          status: 404,
          receivedAt,
          completedAt: Date.now(),
        });
        await route
          .fulfill({
            status: 404,
            headers: CORS_HEADERS,
            body: "Not Found",
          })
          .catch(() => {
            // ブラウザ中断時は無視
          });
        return;
      }

      const parsedRange = parseRangeHeader(rangeHeader, archive.byteLength);
      if (!parsedRange) {
        requests.push({
          seq,
          url,
          fileId,
          start: null,
          end: null,
          status: 416,
          receivedAt,
          completedAt: Date.now(),
        });
        await route
          .fulfill({
            status: 416,
            headers: {
              ...CORS_HEADERS,
              "Content-Range": `bytes */${archive.byteLength}`,
            },
          })
          .catch(() => {
            // ブラウザ中断時は無視
          });
        return;
      }

      const slice = archive.subarray(parsedRange.start, parsedRange.end + 1);
      requests.push({
        seq,
        url,
        fileId,
        start: parsedRange.start,
        end: parsedRange.end,
        status: 206,
        receivedAt,
        completedAt: Date.now(),
      });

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
        .catch(() => {
          // ブラウザ中断時は無視
        });
    },
  );

  return {
    requests,
    getLatestSeq: () => requestSeq,
    clearRequests: () => {
      requests.length = 0;
    },
    setArchive: (fileId: string, bytes: Uint8Array | null) => {
      if (bytes === null) {
        archives.delete(fileId);
      } else {
        archives.set(fileId, bytes);
      }
    },
    queueFault: (fileId: string, fault: QueuedRouteFault) => {
      const existing = faultsByFileId.get(fileId) ?? [];
      existing.push(fault);
      faultsByFileId.set(fileId, existing);
    },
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
    holdAllFiles: (
      excludeFileIds: ReadonlySet<string> = new Set(),
    ): MultiFileHoldGate => {
      let resolveGate!: () => void;
      const gatePromise = new Promise<void>((resolve) => {
        resolveGate = resolve;
      });
      const holdObj = {
        excludeFileIds,
        heldFileIds: new Set<string>(),
        waiters: [] as {
          readonly targetCount: number;
          readonly resolve: (fileIds: readonly string[]) => void;
        }[],
        gatePromise,
        release: () => {
          if (pendingMultiHold === holdObj) {
            pendingMultiHold = null;
          }
          resolveGate();
        },
      };
      pendingMultiHold = holdObj;
      return {
        waitForCount: (count: number) => {
          if (holdObj.heldFileIds.size >= count) {
            return Promise.resolve([...holdObj.heldFileIds]);
          }
          return new Promise<readonly string[]>((resolve) => {
            holdObj.waiters.push({ targetCount: count, resolve });
          });
        },
        release: holdObj.release,
      };
    },
    releaseAllHolds: () => {
      for (const [, hold] of holdsByFileId) {
        hold.release();
      }
      holdsByFileId.clear();
      pendingMultiHold?.release();
    },
  };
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

interface SeedDriveFileSpec {
  readonly id: string;
  readonly name: string;
  readonly parents: readonly string[];
  readonly size: number;
  readonly md5Checksum: string;
  readonly modifiedTime: number;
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
    // デフォルトの mock-file-manga-1 をゴミ箱化してテスト専用ファイル群のみを同期対象とする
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

test.describe("SCN-06: 2段優先度・表紙WebP自動抽出＆閲覧優先プリエンプション結合検証", () => {
  test("(1) viewport-high最優先・background-low(最大6冊/秒・最大3並列)・350px WebP生成・リロード自動再開・updatedAt非汚染", async ({
    context,
    page,
  }) => {
    const pageErrors = trackPageErrors(page);
    const largeZip = buildLargeCoverArchive([220, 40, 40, 255]);
    const smallZip = buildSmallCoverArchive([40, 180, 90, 255]);
    const baseTime = Date.parse("2026-11-26T09:00:00.000Z");

    // 10シリーズ（375x667 の 2列グリッドで titleAsc 時は A,B が画面内最上段、G〜J が rootMargin 200px 外の画面外）
    const seriesSpecs: readonly SeedDriveFileSpec[] = [
      {
        id: "cov-a-1",
        name: "[作者A] Aタイトル 第01巻.cbz",
        parents: ["mock-folder-weekly"],
        size: largeZip.byteLength,
        md5Checksum: "md5-cov-a-1",
        modifiedTime: baseTime + 1_000,
      },
      {
        id: "cov-b-1",
        name: "[作者B] Bタイトル 第01巻.cbz",
        parents: ["mock-folder-weekly"],
        size: smallZip.byteLength,
        md5Checksum: "md5-cov-b-1",
        modifiedTime: baseTime + 2_000,
      },
      {
        id: "cov-c-1",
        name: "[作者C] Cタイトル 第01巻.cbz",
        parents: ["mock-folder-weekly"],
        size: largeZip.byteLength,
        md5Checksum: "md5-cov-c-1",
        modifiedTime: baseTime + 3_000,
      },
      {
        id: "cov-d-1",
        name: "[作者D] Dタイトル 第01巻.cbz",
        parents: ["mock-folder-weekly"],
        size: largeZip.byteLength,
        md5Checksum: "md5-cov-d-1",
        modifiedTime: baseTime + 4_000,
      },
      {
        id: "cov-e-1",
        name: "[作者E] Eタイトル 第01巻.cbz",
        parents: ["mock-folder-weekly"],
        size: largeZip.byteLength,
        md5Checksum: "md5-cov-e-1",
        modifiedTime: baseTime + 5_000,
      },
      {
        id: "cov-f-1",
        name: "[作者F] Fタイトル 第01巻.cbz",
        parents: ["mock-folder-weekly"],
        size: largeZip.byteLength,
        md5Checksum: "md5-cov-f-1",
        modifiedTime: baseTime + 6_000,
      },
      {
        id: "cov-g-1",
        name: "[作者G] Gタイトル 第01巻.cbz",
        parents: ["mock-folder-weekly"],
        size: largeZip.byteLength,
        md5Checksum: "md5-cov-g-1",
        modifiedTime: baseTime + 7_000,
      },
      {
        id: "cov-h-1",
        name: "[作者H] Hタイトル 第01巻.cbz",
        parents: ["mock-folder-weekly"],
        size: largeZip.byteLength,
        md5Checksum: "md5-cov-h-1",
        modifiedTime: baseTime + 8_000,
      },
      {
        id: "cov-i-1",
        name: "[作者I] Iタイトル 第01巻.cbz",
        parents: ["mock-folder-weekly"],
        size: largeZip.byteLength,
        md5Checksum: "md5-cov-i-1",
        modifiedTime: baseTime + 9_000,
      },
      {
        id: "cov-j-1",
        name: "[作者J] Jタイトル 第01巻.cbz",
        parents: ["mock-folder-weekly"],
        size: largeZip.byteLength,
        md5Checksum: "md5-cov-j-1",
        modifiedTime: baseTime + 10_000,
      },
    ];

    const archiveMap = new Map<string, Uint8Array>();
    for (const spec of seriesSpecs) {
      archiveMap.set(spec.id, spec.id === "cov-b-1" ? smallZip : largeZip);
    }
    const routeController = await installCoverDriveMediaRoute(
      context,
      archiveMap,
    );

    // 375x667 を明示指定して画面内カード（上部）と画面外カード（下部）を明確に分離
    await page.setViewportSize({ width: 375, height: 667 });
    await page.goto("/");
    await waitForServicesReady(page);
    await resetTestDatabase(page);

    await signInAndRegisterRoot(page, "mock-folder-manga");
    await seedCleanMangaRootFiles(page, seriesSpecs);

    // SCR-01 へ戻り、まず同期を実行して全10巻を pending として登録（autoRun まだ OFF で updatedAt 基準値を確定）
    await page.getByTestId("settings-back-button").click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByTestId("drive-sync-empty-state")).toBeVisible();
    await page.getByTestId("empty-state-sync-drive-button").click();
    await enterWingFromEntrance(page);
    await expect(page.getByTestId("shelf-book-tile")).toHaveCount(10);

    // 並び順をタイトル昇順（A〜F が画面内、G〜J が画面外）へ変更し、
    // IntersectionObserver がソート後レイアウトの可視判定を配信するまで 2 フレーム待機する
    await page.getByTestId("bookshelf-sort-select").selectOption("titleAsc");
    await expect(page.getByTestId("shelf-book-tile").first()).toContainText(
      "Aタイトル",
    );
    await page.evaluate(
      () =>
        new Promise<void>((resolve) => {
          requestAnimationFrame(() => {
            requestAnimationFrame(() => resolve());
          });
        }),
    );

    // 抽出開始前の volumes.updatedAt / series.updatedAt をスナップショット記録
    const preTimestamps = await page.evaluate(async () => {
      const series =
        (await window.__exLibrisServices?.seriesRepo?.listActive()) ?? [];
      const volumes =
        (await window.__exLibrisServices?.volumesRepo?.listVisibleByEnabledRoots(
          new Set(["mock-folder-manga"]),
        )) ?? [];
      return {
        series: Object.fromEntries(series.map((s) => [s.id, s.updatedAt])),
        volumes: Object.fromEntries(volumes.map((v) => [v.id, v.updatedAt])),
      };
    });
    expect(Object.keys(preTimestamps.volumes)).toHaveLength(10);

    // リロード後の残 pending 自動再開を検証するため、画面外（background-low）の cov-g-1 をゲート保持
    const reloadGate = routeController.holdFile("cov-g-1");

    // 自動抽出を有効化（IntersectionObserver で可視の A, B が viewport-high 最優先になる）
    await setCoverExtractionAutoRun(page, true);

    // 画面内タイル（Aタイトル・Bタイトル）に blob: URL の表紙画像が反映されることを確認
    const cardA = page
      .getByTestId("shelf-book-tile")
      .filter({ hasText: "Aタイトル" });
    const cardB = page
      .getByTestId("shelf-book-tile")
      .filter({ hasText: "Bタイトル" });
    await expect(cardA.getByTestId("cover-thumbnail-image")).toBeVisible({
      timeout: 15_000,
    });
    await expect(cardB.getByTestId("cover-thumbnail-image")).toBeVisible({
      timeout: 15_000,
    });
    await expect(cardA.getByTestId("cover-thumbnail-image")).toHaveAttribute(
      "src",
      /^blob:/,
    );
    await expect(cardB.getByTestId("cover-thumbnail-image")).toHaveAttribute(
      "src",
      /^blob:/,
    );

    // 画面外 background-low の cov-g-1 到達を待ってから page.reload() で途中中断→自動再開を検証
    await reloadGate.arrived;

    // リロード前に、画面内の cov-a-1 / cov-b-1 が画面外の cov-j-1 / cov-i-1 / cov-h-1 より先に開始されたことを検証
    const firstSeenOrder: string[] = [];
    for (const req of routeController.requests) {
      if (!firstSeenOrder.includes(req.fileId)) {
        firstSeenOrder.push(req.fileId);
      }
    }
    const indexA = firstSeenOrder.indexOf("cov-a-1");
    const indexB = firstSeenOrder.indexOf("cov-b-1");
    const indexI = firstSeenOrder.indexOf("cov-i-1");
    const indexJ = firstSeenOrder.indexOf("cov-j-1");
    expect(indexA).toBeGreaterThanOrEqual(0);
    expect(indexB).toBeGreaterThanOrEqual(0);
    expect(indexI).toBeGreaterThan(indexA);
    expect(indexI).toBeGreaterThan(indexB);
    expect(indexJ).toBeGreaterThan(indexA);
    expect(indexJ).toBeGreaterThan(indexB);

    // 残 pending がある状態でリロードし、sessionStorage 経由で自動再開されることを確認
    // （リロード前の同一セッション内リクエスト境界 seq を記録し、スロットル連続遷移検証へ使用）
    const seqBeforeReload = routeController.getLatestSeq();
    reloadGate.release();
    await page.reload();
    await waitForServicesReady(page);
    await enterWingFromEntrance(page);
    await expect(page.getByTestId("shelf-book-tile")).toHaveCount(10);

    // 全10巻が自動で ready に到達し、ツールバーの表紙ステータス行が非表示になること
    await expect
      .poll(
        () =>
          page.evaluate(
            () =>
              window.__exLibrisServices?.coverExtractionScheduler?.getSnapshot()
                .readyCount ?? 0,
          ),
        { timeout: 20_000 },
      )
      .toBe(10);
    await expect(page.getByTestId("bookshelf-cover-status")).toHaveCount(0);

    // R1-12 / #324 (AC-COV-03): 同一セッション内（リロード前 seq <= seqBeforeReload）の background-low 連続開始が
    // 最大 6 冊/秒（開始間隔 167ms、ネットワーク/タイマ揺らぎ考慮で各ペア 100ms 以上・全体スパン平均 140ms 以上）に制御されていること
    const bgFileIds = ["cov-j-1", "cov-i-1", "cov-h-1", "cov-g-1"];
    const bgWindowByFile = new Map<
      string,
      { firstReceivedAt: number; lastCompletedAt: number }
    >();
    for (const req of routeController.requests) {
      if (
        req.seq > seqBeforeReload ||
        !bgFileIds.includes(req.fileId) ||
        req.status !== 206
      ) {
        continue;
      }
      const prev = bgWindowByFile.get(req.fileId);
      if (!prev) {
        bgWindowByFile.set(req.fileId, {
          firstReceivedAt: req.receivedAt,
          lastCompletedAt: req.completedAt,
        });
      } else {
        bgWindowByFile.set(req.fileId, {
          firstReceivedAt: Math.min(prev.firstReceivedAt, req.receivedAt),
          lastCompletedAt: Math.max(prev.lastCompletedAt, req.completedAt),
        });
      }
    }
    const orderedBgWindows = [...bgWindowByFile.values()].sort(
      (a, b) => a.firstReceivedAt - b.firstReceivedAt,
    );
    expect(orderedBgWindows.length).toBeGreaterThanOrEqual(3);
    for (let i = 1; i < orderedBgWindows.length; i += 1) {
      const startGapMs =
        orderedBgWindows[i].firstReceivedAt -
        orderedBgWindows[i - 1].firstReceivedAt;
      expect(startGapMs).toBeGreaterThanOrEqual(100);
    }
    const totalStartSpanMs =
      orderedBgWindows[orderedBgWindows.length - 1].firstReceivedAt -
      orderedBgWindows[0].firstReceivedAt;
    expect(totalStartSpanMs).toBeGreaterThanOrEqual(
      (orderedBgWindows.length - 1) * 140,
    );

    // IndexedDB 上の WebP Blob 形式・サイズ・実デコード寸法（長辺<=350px・短小画像非拡大）と updatedAt 非汚染を厳密検証
    const postCheck = await page.evaluate(async () => {
      const series =
        (await window.__exLibrisServices?.seriesRepo?.listActive()) ?? [];
      const volumes =
        (await window.__exLibrisServices?.volumesRepo?.listVisibleByEnabledRoots(
          new Set(["mock-folder-manga"]),
        )) ?? [];
      const volumeReports = [];
      for (const vol of volumes) {
        let decodedWidth = 0;
        let decodedHeight = 0;
        if (vol.coverBlob) {
          const bitmap = await createImageBitmap(vol.coverBlob);
          try {
            decodedWidth = bitmap.width;
            decodedHeight = bitmap.height;
          } finally {
            bitmap.close();
          }
        }
        volumeReports.push({
          id: vol.id,
          driveFileId: vol.driveFileId,
          coverStatus: vol.coverStatus,
          blobType: vol.coverBlob?.type ?? null,
          blobSize: vol.coverBlob?.size ?? 0,
          decodedWidth,
          decodedHeight,
          updatedAt: vol.updatedAt,
        });
      }
      return {
        seriesUpdatedAt: Object.fromEntries(
          series.map((s) => [s.id, s.updatedAt]),
        ),
        volumeReports,
      };
    });

    expect(postCheck.seriesUpdatedAt).toEqual(preTimestamps.series);
    for (const report of postCheck.volumeReports) {
      expect(report.coverStatus).toBe("ready");
      expect(report.blobType).toBe("image/webp");
      expect(report.blobSize).toBeGreaterThan(0);
      expect(
        Math.max(report.decodedWidth, report.decodedHeight),
      ).toBeLessThanOrEqual(350);
      if (report.driveFileId === "cov-a-1") {
        expect(report.decodedWidth).toBe(250);
        expect(report.decodedHeight).toBe(350);
      }
      if (report.driveFileId === "cov-b-1") {
        // 80x120 の短小画像は拡大されず等倍維持されること
        expect(report.decodedWidth).toBe(80);
        expect(report.decodedHeight).toBe(120);
      }
      expect(report.updatedAt).toBe(preTimestamps.volumes[report.id]);
    }

    expect(pageErrors).toEqual([]);
  });

  test("(2) 表紙抽出完了済み巻の SCR-03 初回オープンが zipIndexCache により Central Directory Range 通信ゼロ (0RTT / fromIndexCache=true) になる", async ({
    context,
    page,
  }) => {
    const pageErrors = trackPageErrors(page);
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    const threePageZip = buildSyntheticThreePageArchive();
    const baseTime = Date.parse("2026-11-26T09:00:00.000Z");

    const routeController = await installCoverDriveMediaRoute(
      context,
      new Map([["cov-0rtt-vol1", threePageZip]]),
    );

    await page.setViewportSize({ width: 375, height: 667 });
    await page.goto("/");
    await waitForServicesReady(page);
    await resetTestDatabase(page);

    await signInAndRegisterRoot(page, "mock-folder-manga");
    await seedCleanMangaRootFiles(page, [
      {
        id: "cov-0rtt-vol1",
        name: "[尾田栄一郎] ONE PIECE 第01巻.cbz",
        parents: ["mock-folder-weekly"],
        size: threePageZip.byteLength,
        md5Checksum: "md5-0rtt-vol1",
        modifiedTime: baseTime + 1_000,
      },
    ]);

    // 自動抽出 ON で手動同期を実行し、表紙抽出完了＋zipIndexCache 保存を待機
    await setCoverExtractionAutoRun(page, true);
    await page.getByTestId("settings-sync-incremental-button").click();
    await expect(page.getByTestId("settings-sync-status-badge")).toHaveText(
      "同期完了",
    );
    await page.getByTestId("settings-back-button").click();
    await expect(page).toHaveURL(/\/$/);
    await enterWingFromEntrance(page);

    await expect(page.getByTestId("cover-thumbnail-image")).toBeVisible({
      timeout: 15_000,
    });
    const cacheKey = "gdrive:cov-0rtt-vol1:md5-0rtt-vol1";
    await expect
      .poll(async () => readZipIndexCacheRecord(page, cacheKey))
      .not.toBeNull();

    // 初回リーダーオープン前に通信ログをクリア
    routeController.clearRequests();

    // SCR-01 から初回オープン (TR-02b)
    await quickReadFromShelfTile(
      page,
      page.getByTestId("shelf-book-tile").first(),
    );
    await expect(page).toHaveURL(/\/read\/volume\/.+/);

    const canvas = page.getByTestId("reader-canvas");
    await expect(canvas).toHaveAttribute("data-webgl-status", "ready", {
      timeout: 15_000,
    });
    await expect(canvas).toHaveAttribute("data-rendered-page", "0");
    const centerPixel = readPngCenterPixel(await canvas.screenshot());
    expect(centerPixel.r).toBeGreaterThan(200);
    expect(centerPixel.g).toBeLessThan(30);
    expect(centerPixel.b).toBeLessThan(30);

    // 末尾 EOCD / Central Directory Range 通信が発生していないこと（0 RTT）
    const readerRequests = routeController.requests.filter(
      (req) => req.fileId === "cov-0rtt-vol1" && req.status === 206,
    );
    expect(readerRequests.length).toBeGreaterThan(0);
    expect(
      readerRequests.some((req) => req.end === threePageZip.byteLength - 1),
    ).toBe(false);

    // TR-08 復帰後に診断ログで fromIndexCache=true を確認
    await page.keyboard.press("Escape");
    await expect(page).toHaveURL(/\/$/);
    const diagText = await copyDiagnosticsViaSettings(page);
    expect(diagText).toContain(
      `目次キャッシュからアーカイブを開きました (0RTT) | ${cacheKey} (pages=3, fromIndexCache=true)`,
    );

    expect(pageErrors).toEqual([]);
  });

  test("(3) 表紙抽出進行中の SCR-03 遷移（TR-02b / TR-04 / TR-02a）で進行中通信が即時プリエンプション停止し、TR-07 / TR-08 復帰後に自動再開する", async ({
    context,
    page,
  }) => {
    const pageErrors = trackPageErrors(page);
    const threePageZip = buildSyntheticThreePageArchive();
    const baseTime = Date.parse("2026-11-26T09:00:00.000Z");

    const files: readonly SeedDriveFileSpec[] = [
      {
        id: "preempt-op-1",
        name: "[尾田栄一郎] ONE PIECE 第01巻.cbz",
        parents: ["mock-folder-weekly"],
        size: threePageZip.byteLength,
        md5Checksum: "md5-preempt-op-1",
        modifiedTime: baseTime + 5_000,
      },
      {
        id: "preempt-op-2",
        name: "[尾田栄一郎] ONE PIECE 第02巻.cbz",
        parents: ["mock-folder-weekly"],
        size: threePageZip.byteLength,
        md5Checksum: "md5-preempt-op-2",
        modifiedTime: baseTime + 4_000,
      },
      {
        id: "preempt-akira-1",
        name: "[大友克洋] AKIRA 第01巻.cbz",
        parents: ["mock-folder-weekly"],
        size: threePageZip.byteLength,
        md5Checksum: "md5-preempt-akira-1",
        modifiedTime: baseTime + 3_000,
      },
      {
        id: "preempt-jojo-1",
        name: "[荒木飛呂彦] ジョジョ 第01巻.cbz",
        parents: ["mock-folder-weekly"],
        size: threePageZip.byteLength,
        md5Checksum: "md5-preempt-jojo-1",
        modifiedTime: baseTime + 2_000,
      },
    ];

    const archiveMap = new Map<string, Uint8Array>(
      files.map((f) => [f.id, threePageZip]),
    );
    const routeController = await installCoverDriveMediaRoute(
      context,
      archiveMap,
    );

    const abortedFileIds: string[] = [];
    page.on("requestfailed", (req) => {
      if (
        req.url().includes("googleapis.com/drive/v3/files/") &&
        req.failure()?.errorText === "net::ERR_ABORTED"
      ) {
        const segments = new URL(req.url()).pathname.split("/").filter(Boolean);
        abortedFileIds.push(
          decodeURIComponent(segments[segments.length - 1] ?? ""),
        );
      }
    });

    await page.setViewportSize({ width: 375, height: 667 });
    await page.goto("/");
    await waitForServicesReady(page);
    await resetTestDatabase(page);

    await signInAndRegisterRoot(page, "mock-folder-manga");
    await seedCleanMangaRootFiles(page, files);

    await page.getByTestId("settings-sync-incremental-button").click();
    await expect(page.getByTestId("settings-sync-status-badge")).toHaveText(
      "同期完了",
    );
    await page.getByTestId("settings-back-button").click();
    await expect(page).toHaveURL(/\/$/);
    await enterWingFromEntrance(page);
    await expect(page.getByTestId("shelf-book-tile")).toHaveCount(3);

    // 並列進行中（最大3並列）の全非リーダー表紙通信を確実に捕捉するため、読込対象巻 (preempt-op-1) 以外の全通信をゲート保持
    const readerExclude = new Set(["preempt-op-1"]);
    const holdTr02b = routeController.holdAllFiles(readerExclude);
    await setCoverExtractionAutoRun(page, true);
    const heldFilesA = await holdTr02b.waitForCount(3);

    // A) SCR-01 -> SCR-03 (/read/volume/:volumeId) (TR-02b): 進行中の全並列表紙通信が即時 abort され pause("reader") になること
    const seqBeforeTr02b = routeController.getLatestSeq();
    routeController.clearRequests();
    const onePieceTile = page
      .getByTestId("shelf-book-tile")
      .filter({ hasText: "ONE PIECE" });
    await quickReadFromShelfTile(page, onePieceTile);
    await expect(page).toHaveURL(/\/read\/volume\/.+/);

    await expect
      .poll(() =>
        page.evaluate(
          () =>
            window.__exLibrisServices?.coverExtractionScheduler?.getSnapshot()
              .pauseReasons ?? [],
        ),
      )
      .toContain("reader");
    await expect
      .poll(() => heldFilesA.every((id) => abortedFileIds.includes(id)))
      .toBe(true);
    holdTr02b.release();

    const canvas = page.getByTestId("reader-canvas");
    await expect(canvas).toHaveAttribute("data-webgl-status", "ready", {
      timeout: 15_000,
    });
    await expect(canvas).toHaveAttribute("data-rendered-page", "0");

    // リーダー閲覧中に他巻の表紙 Range リクエストが新規発火していないこと
    const nonReaderRequestsDuringTr02b = routeController.requests.filter(
      (req) => req.seq > seqBeforeTr02b && req.fileId !== "preempt-op-1",
    );
    expect(nonReaderRequestsDuringTr02b).toEqual([]);

    // R1-24: page.goBack() で SCR-01 へ復帰（再開確認）したのち、UI クリックを介さない
    // page.goForward() (popstate) で AppShell useLayoutEffect 単体の同期プリエンプション (AC-COV-07) を検証
    abortedFileIds.length = 0;
    const holdPopstate = routeController.holdAllFiles(readerExclude);
    await page.goBack();
    await expect(page).toHaveURL(/\/$/);

    await expect
      .poll(() =>
        page.evaluate(
          () =>
            window.__exLibrisServices?.coverExtractionScheduler?.getSnapshot()
              .pauseReasons ?? [],
        ),
      )
      .not.toContain("reader");
    const heldFilesPopstate = await holdPopstate.waitForCount(3);

    // A2) popstate (page.goForward()): 遷移ハンドラを経由せず AppShell useLayoutEffect 単体で同期 pause("reader") されること
    const seqBeforePopstate = routeController.getLatestSeq();
    routeController.clearRequests();
    await page.goForward();
    await expect(page).toHaveURL(/\/read\/volume\/.+/);

    await expect
      .poll(() =>
        page.evaluate(
          () =>
            window.__exLibrisServices?.coverExtractionScheduler?.getSnapshot()
              .pauseReasons ?? [],
        ),
      )
      .toContain("reader");
    await expect
      .poll(() => heldFilesPopstate.every((id) => abortedFileIds.includes(id)))
      .toBe(true);
    holdPopstate.release();

    await expect(canvas).toHaveAttribute("data-webgl-status", "ready", {
      timeout: 15_000,
    });
    await expect(canvas).toHaveAttribute("data-rendered-page", "0");
    expect(
      routeController.requests.filter(
        (req) => req.seq > seqBeforePopstate && req.fileId !== "preempt-op-1",
      ),
    ).toEqual([]);

    // 非リーダー (SCR-01) へ page.goBack() で復帰すると表紙抽出が自動再開することを確認し、B) TR-04 へ継続
    abortedFileIds.length = 0;
    const holdTr04 = routeController.holdAllFiles(readerExclude);
    await page.goBack();
    await expect(page).toHaveURL(/\/$/);

    await expect
      .poll(() =>
        page.evaluate(
          () =>
            window.__exLibrisServices?.coverExtractionScheduler?.getSnapshot()
              .pauseReasons ?? [],
        ),
      )
      .not.toContain("reader");
    const heldFilesB = await holdTr04.waitForCount(3);

    // B) SCR-01 -> SCR-02 -> SCR-03 (/read/volume/:volumeId) (TR-04): シリーズ詳細からも即時プリエンプションされること
    await openDetailFromShelfTile(page, onePieceTile);
    await expect(page).toHaveURL(/\/series\/.+/);
    const seqBeforeTr04 = routeController.getLatestSeq();
    routeController.clearRequests();

    await page
      .getByTestId("series-volume-item")
      .filter({ hasText: "第01巻" })
      .getByTestId("open-volume-reader-button")
      .click();
    await expect(page).toHaveURL(/\/read\/volume\/.+/);
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            window.__exLibrisServices?.coverExtractionScheduler?.getSnapshot()
              .pauseReasons ?? [],
        ),
      )
      .toContain("reader");
    await expect
      .poll(() => heldFilesB.every((id) => abortedFileIds.includes(id)))
      .toBe(true);
    holdTr04.release();

    await expect(canvas).toHaveAttribute("data-webgl-status", "ready", {
      timeout: 15_000,
    });
    expect(
      routeController.requests.filter(
        (req) => req.seq > seqBeforeTr04 && req.fileId !== "preempt-op-1",
      ),
    ).toEqual([]);

    // TR-07 で SCR-02 へ復帰し、さらに SCR-01 へ戻ってローカル ZIP (TR-02a) のプリエンプションを検証
    abortedFileIds.length = 0;
    const holdTr02a = routeController.holdAllFiles(readerExclude);
    await page.keyboard.press("Escape");
    await expect(page).toHaveURL(/\/series\/.+/);
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            window.__exLibrisServices?.coverExtractionScheduler?.getSnapshot()
              .pauseReasons ?? [],
        ),
      )
      .not.toContain("reader");

    await page.getByTestId("series-detail-back-button").click();
    await expect(page).toHaveURL(/\/$/);
    const heldFilesC = await holdTr02a.waitForCount(3);

    // C) SCR-01 -> SCR-03 (/read/local) (TR-02a): ローカル ZIP 閲覧でもプリエンプションされること
    const seqBeforeTr02a = routeController.getLatestSeq();
    routeController.clearRequests();
    const localZipTransfer = await createFileDataTransfer(page, {
      name: "local-preempt-check.cbz",
      mimeType: "application/octet-stream",
      bytes: threePageZip,
    });
    await page
      .locator("main")
      .dispatchEvent("drop", { dataTransfer: localZipTransfer });
    await expect(page).toHaveURL(/\/read\/local$/);

    await expect
      .poll(() =>
        page.evaluate(
          () =>
            window.__exLibrisServices?.coverExtractionScheduler?.getSnapshot()
              .pauseReasons ?? [],
        ),
      )
      .toContain("reader");
    await expect
      .poll(() => heldFilesC.every((id) => abortedFileIds.includes(id)))
      .toBe(true);
    holdTr02a.release();

    await expect(canvas).toHaveAttribute("data-webgl-status", "ready", {
      timeout: 15_000,
    });
    await expect(canvas).toHaveAttribute("data-rendered-page", "0");
    // ローカル閲覧中は Drive への新規 Range リクエストが一切発生しないこと
    expect(
      routeController.requests.filter((req) => req.seq > seqBeforeTr02a),
    ).toEqual([]);

    // TR-08 で SCR-01 へ復帰後、残りの全 pending 巻が自動再開して完了すること
    await page.keyboard.press("Escape");
    await expect(page).toHaveURL(/\/$/);
    await expect
      .poll(
        () =>
          page.evaluate(
            () =>
              window.__exLibrisServices?.coverExtractionScheduler?.getSnapshot()
                .readyCount ?? 0,
          ),
        { timeout: 20_000 },
      )
      .toBe(4);
    await expect(page.getByTestId("bookshelf-cover-status")).toHaveCount(0);

    expect(pageErrors).toEqual([]);
  });

  test("(4) 429/403 Rate Limit 適応クールダウン自動回復と、破損ZIP/404エラーからの SCR-02/SCR-01/SCR-04 再試行回復", async ({
    context,
    page,
  }) => {
    test.setTimeout(60_000);
    const pageErrors = trackPageErrors(page);
    const validZip = buildSmallCoverArchive([60, 140, 240, 255]);
    const corruptZip = buildCorruptZipBytes();
    const baseTime = Date.parse("2026-11-26T09:00:00.000Z");

    const files: readonly SeedDriveFileSpec[] = [
      {
        id: "rl-429-vol",
        name: "[作者1] レート制限429作品 第01巻.cbz",
        parents: ["mock-folder-weekly"],
        size: validZip.byteLength,
        md5Checksum: "md5-rl-429",
        modifiedTime: baseTime + 5_000,
      },
      {
        id: "rl-403-vol",
        name: "[作者2] レート制限403作品 第01巻.cbz",
        parents: ["mock-folder-weekly"],
        size: validZip.byteLength,
        md5Checksum: "md5-rl-403",
        modifiedTime: baseTime + 4_000,
      },
      {
        id: "err-series-vol",
        name: "[作者3] 詳細再試行作品 第01巻.cbz",
        parents: ["mock-folder-weekly"],
        size: validZip.byteLength,
        md5Checksum: "md5-err-series",
        modifiedTime: baseTime + 3_000,
      },
      {
        id: "err-bookshelf-vol",
        name: "[作者4] 本棚再試行作品 第01巻.cbz",
        parents: ["mock-folder-weekly"],
        size: validZip.byteLength,
        md5Checksum: "md5-err-bookshelf",
        modifiedTime: baseTime + 2_000,
      },
      {
        id: "err-settings-vol",
        name: "[作者5] 設定再試行作品 第01巻.cbz",
        parents: ["mock-folder-weekly"],
        size: validZip.byteLength,
        md5Checksum: "md5-err-settings",
        modifiedTime: baseTime + 1_000,
      },
    ];

    // 初期状態:
    // - rl-429-vol: 初回 429 -> 適応クールダウン(5s〜)後に正常 206 回復
    // - rl-403-vol: 初回 403 (userRateLimitExceeded) -> 適応クールダウン(5s〜)後に正常 206 回復
    // - err-series-vol: 破損 ZIP -> coverStatus = "error"
    // - err-bookshelf-vol: 404 (archiveMap 未登録) -> coverStatus = "error"
    // - err-settings-vol: 404 (archiveMap 未登録) -> coverStatus = "error"
    const routeController = await installCoverDriveMediaRoute(
      context,
      new Map<string, Uint8Array>([
        ["rl-429-vol", validZip],
        ["rl-403-vol", validZip],
        ["err-series-vol", corruptZip],
      ]),
    );
    routeController.queueFault("rl-429-vol", {
      status: 429,
      body: { error: { code: 429, message: "Too Many Requests" } },
    });
    routeController.queueFault("rl-403-vol", {
      status: 403,
      body: {
        error: {
          code: 403,
          message: "User rate limit exceeded",
          errors: [{ reason: "userRateLimitExceeded" }],
        },
      },
    });

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/");
    await waitForServicesReady(page);
    await resetTestDatabase(page);

    await signInAndRegisterRoot(page, "mock-folder-manga");
    await seedCleanMangaRootFiles(page, files);

    await setCoverExtractionAutoRun(page, true);
    await page.getByTestId("settings-sync-incremental-button").click();
    await expect(page.getByTestId("settings-sync-status-badge")).toHaveText(
      "同期完了",
    );
    await page.getByTestId("settings-back-button").click();
    await expect(page).toHaveURL(/\/$/);
    await enterWingFromEntrance(page);
    await expect(page.getByTestId("shelf-book-tile")).toHaveCount(5);

    // 初期パス完了を待機: Rate Limit 2件は適応クールダウン後に自動回復(ready)、破損/404 3件は error で停止
    await expect
      .poll(
        () =>
          page.evaluate(() => {
            const snap =
              window.__exLibrisServices?.coverExtractionScheduler?.getSnapshot();
            return snap
              ? {
                  readyCount: snap.readyCount,
                  pendingCount: snap.pendingCount,
                  errorCount: snap.errorCount,
                }
              : null;
          }),
        { timeout: 30_000 },
      )
      .toEqual({ readyCount: 2, pendingCount: 0, errorCount: 3 });

    // 429 と 403 Rate Limit が実際に応答され、指数バックオフを経て自動回復したことを検証
    expect(
      routeController.requests.some(
        (req) => req.fileId === "rl-429-vol" && req.status === 429,
      ),
    ).toBe(true);
    expect(
      routeController.requests.some(
        (req) => req.fileId === "rl-403-vol" && req.status === 403,
      ),
    ).toBe(true);
    await expect(
      page
        .getByTestId("shelf-book-tile")
        .filter({ hasText: "レート制限429作品" })
        .getByTestId("cover-thumbnail-image"),
    ).toBeVisible();
    await expect(
      page
        .getByTestId("shelf-book-tile")
        .filter({ hasText: "レート制限403作品" })
        .getByTestId("cover-thumbnail-image"),
    ).toBeVisible();

    // SCR-01: エラータイルに「取得失敗」バッジとツールバー再試行ボタンが表示されること
    await expect(page.getByTestId("cover-thumbnail-error-badge")).toHaveCount(
      3,
    );
    await expect(page.getByTestId("bookshelf-cover-status")).toContainText(
      "表紙未取得: 3 冊",
    );
    await expect(
      page.getByTestId("bookshelf-retry-failed-covers-button"),
    ).toBeEnabled();

    // 1) SCR-02 シリーズ限定「表紙を再試行」: 詳細再試行作品のみを正常化＆再試行
    const seriesRetryTile = page
      .getByTestId("shelf-book-tile")
      .filter({ hasText: "詳細再試行作品" });
    await openDetailFromShelfTile(page, seriesRetryTile);
    await expect(page).toHaveURL(/\/series\/.+/);
    await expect(page.getByTestId("series-cover-error-banner")).toBeVisible();
    await expect(
      page.getByTestId("cover-thumbnail-error-badge").first(),
    ).toHaveText("取得失敗");

    routeController.setArchive("err-series-vol", validZip);
    await page.getByTestId("series-retry-failed-covers-button").click();

    await expect(
      page
        .getByTestId("series-volume-item")
        .getByTestId("cover-thumbnail-image"),
    ).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId("series-cover-error-banner")).toHaveCount(0);

    // 2) SCR-01 本棚ツールバー「再試行」: 本棚再試行作品のみ正常化し、設定再試行作品は 404 のまま残す
    await page.getByTestId("series-detail-back-button").click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByTestId("bookshelf-cover-status")).toContainText(
      "表紙未取得: 2 冊",
    );

    routeController.setArchive("err-bookshelf-vol", validZip);
    await page.getByTestId("bookshelf-retry-failed-covers-button").click();

    await expect(
      page
        .getByTestId("shelf-book-tile")
        .filter({ hasText: "本棚再試行作品" })
        .getByTestId("cover-thumbnail-image"),
    ).toBeVisible({ timeout: 15_000 });
    await expect
      .poll(
        () =>
          page.evaluate(() => {
            const snap =
              window.__exLibrisServices?.coverExtractionScheduler?.getSnapshot();
            return snap
              ? {
                  readyCount: snap.readyCount,
                  pendingCount: snap.pendingCount,
                  errorCount: snap.errorCount,
                }
              : null;
          }),
        { timeout: 15_000 },
      )
      .toEqual({ readyCount: 4, pendingCount: 0, errorCount: 1 });

    // 3) SCR-04 CoverExtractionSection「エラー分を再試行」: 残り1件を正常化して完了へ
    await page.getByTestId("header-settings-button").click();
    await expect(page).toHaveURL(/\/settings$/);
    await expect(page.getByTestId("settings-cover-status-badge")).toHaveText(
      "要再試行",
    );
    await expect(page.getByTestId("settings-cover-counts")).toContainText(
      "エラー 1 冊",
    );
    await expect(
      page.getByTestId("settings-retry-failed-covers-button"),
    ).toBeEnabled();

    routeController.setArchive("err-settings-vol", validZip);
    await page.getByTestId("settings-retry-failed-covers-button").click();

    await expect(page.getByTestId("settings-cover-status-badge")).toHaveText(
      "完了",
      { timeout: 15_000 },
    );
    await expect(page.getByTestId("settings-cover-counts")).toContainText(
      "抽出済み 5 / 5 冊",
    );
    await expect(page.getByTestId("settings-cover-counts")).toContainText(
      "エラー 0 冊",
    );
    await expect(
      page.getByTestId("settings-retry-failed-covers-button"),
    ).toBeDisabled();

    // SCR-01 復帰で全5作品に表紙が表示され、ツールバーステータス行が非表示であること
    await page.getByTestId("settings-back-button").click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByTestId("cover-thumbnail-image")).toHaveCount(5);
    await expect(page.getByTestId("bookshelf-cover-status")).toHaveCount(0);

    expect(pageErrors).toEqual([]);
  });

  test("(5) 見開きカバー自動左半分クロップ・手動クロップ/ページ変更・シリーズ全巻一括適用(updatedAt更新)・作品単位すべて再抽出(updatedAt非変更)", async ({
    context,
    page,
  }) => {
    test.setTimeout(60_000);
    const pageErrors = trackPageErrors(page);

    // 1P: 400x200 横長見開き（アスペクト比 2.0 >= 1.2、左半分=赤 / 右半分=青）
    // 2P: 120x180 縦長（緑）
    // 3P: 140x200 縦長（黄）
    const spreadCoverArchive = buildSyntheticZip({
      entries: [
        {
          name: "001.png",
          data: createSplitColorPng(
            [255, 0, 0, 255],
            [0, 0, 255, 255],
            400,
            200,
          ),
          compressionMethod: 8,
        },
        {
          name: "002.png",
          data: createSyntheticPng([0, 255, 0, 255], 120, 180),
          compressionMethod: 0,
        },
        {
          name: "003.png",
          data: createSyntheticPng([255, 255, 0, 255], 140, 200),
          compressionMethod: 8,
        },
      ],
    });

    const baseTime = Date.parse("2026-11-26T09:00:00.000Z");
    const files: readonly SeedDriveFileSpec[] = [
      {
        id: "spread-vol-1",
        name: "[見開き作者] 見開きカバー作品 第01巻.cbz",
        parents: ["mock-folder-weekly"],
        size: spreadCoverArchive.byteLength,
        md5Checksum: "md5-spread-vol-1",
        modifiedTime: baseTime + 1_000,
      },
      {
        id: "spread-vol-2",
        name: "[見開き作者] 見開きカバー作品 第02巻.cbz",
        parents: ["mock-folder-weekly"],
        size: spreadCoverArchive.byteLength,
        md5Checksum: "md5-spread-vol-2",
        modifiedTime: baseTime + 2_000,
      },
    ];

    const routeController = await installCoverDriveMediaRoute(
      context,
      new Map<string, Uint8Array>([
        ["spread-vol-1", spreadCoverArchive],
        ["spread-vol-2", spreadCoverArchive],
      ]),
    );

    interface DecodedCoverReport {
      readonly coverStatus: string;
      readonly coverCropMode: string;
      readonly coverPageIndex: number;
      readonly coverUpdatedAt: number | null;
      readonly updatedAt: number;
      readonly blobType: string | null;
      readonly width: number;
      readonly height: number;
      readonly leftRgb: readonly [number, number, number];
      readonly centerRgb: readonly [number, number, number];
      readonly rightRgb: readonly [number, number, number];
    }

    const inspectVolumeCover = async (
      driveFileId: string,
    ): Promise<DecodedCoverReport | null> =>
      page.evaluate(async (targetFileId) => {
        const vol =
          await window.__exLibrisServices?.volumesRepo?.getByDriveFileId(
            targetFileId,
          );
        if (!vol) {
          return null;
        }
        if (!vol.coverBlob) {
          return {
            coverStatus: vol.coverStatus,
            coverCropMode: vol.coverCropMode,
            coverPageIndex: vol.coverPageIndex,
            coverUpdatedAt: vol.coverUpdatedAt,
            updatedAt: vol.updatedAt,
            blobType: null,
            width: 0,
            height: 0,
            leftRgb: [0, 0, 0] as const,
            centerRgb: [0, 0, 0] as const,
            rightRgb: [0, 0, 0] as const,
          };
        }
        const bitmap = await createImageBitmap(vol.coverBlob);
        try {
          const width = bitmap.width;
          const height = bitmap.height;
          const canvas = document.createElement("canvas");
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext("2d");
          if (!ctx) {
            throw new Error("2d context unavailable");
          }
          ctx.drawImage(bitmap, 0, 0);
          const sample = (
            x: number,
            y: number,
          ): readonly [number, number, number] => {
            const d = ctx.getImageData(
              Math.min(width - 1, Math.max(0, Math.floor(x))),
              Math.min(height - 1, Math.max(0, Math.floor(y))),
              1,
              1,
            ).data;
            return [d[0], d[1], d[2]] as const;
          };
          return {
            coverStatus: vol.coverStatus,
            coverCropMode: vol.coverCropMode,
            coverPageIndex: vol.coverPageIndex,
            coverUpdatedAt: vol.coverUpdatedAt,
            updatedAt: vol.updatedAt,
            blobType: vol.coverBlob.type,
            width,
            height,
            leftRgb: sample(width * 0.25, height * 0.5),
            centerRgb: sample(width * 0.5, height * 0.5),
            rightRgb: sample(width * 0.75, height * 0.5),
          };
        } finally {
          bitmap.close();
        }
      }, driveFileId);

    const waitVolumeReady = async (
      driveFileId: string,
      expectedCropMode: string,
      expectedPageIndex: number,
    ): Promise<DecodedCoverReport> => {
      await expect
        .poll(
          async () => {
            const report = await inspectVolumeCover(driveFileId);
            return report !== null &&
              report.coverStatus === "ready" &&
              report.coverCropMode === expectedCropMode &&
              report.coverPageIndex === expectedPageIndex &&
              report.width > 0
              ? true
              : false;
          },
          { timeout: 15_000 },
        )
        .toBe(true);
      const finalReport = await inspectVolumeCover(driveFileId);
      expect(finalReport).not.toBeNull();
      return finalReport!;
    };

    await page.setViewportSize({ width: 375, height: 667 });
    await page.goto("/");
    await waitForServicesReady(page);
    await resetTestDatabase(page);

    await signInAndRegisterRoot(page, "mock-folder-manga");
    await seedCleanMangaRootFiles(page, files);

    await setCoverExtractionAutoRun(page, true);
    await page.getByTestId("settings-sync-incremental-button").click();
    await expect(page.getByTestId("settings-sync-status-badge")).toHaveText(
      "同期完了",
    );
    await page.getByTestId("settings-back-button").click();
    await expect(page).toHaveURL(/\/$/);
    await enterWingFromEntrance(page);

    const seriesTile = page
      .getByTestId("shelf-book-tile")
      .filter({ hasText: "見開きカバー作品" });
    await openDetailFromShelfTile(page, seriesTile);
    await expect(page).toHaveURL(/\/series\/.+/);

    // 1. 既定 coverCropMode="auto" で横長見開き（400x200, ratio=2.0 >= 1.2）の左半分（赤・200x200）が自動切り抜きされること
    const autoVol1 = await waitVolumeReady("spread-vol-1", "auto", 0);
    await waitVolumeReady("spread-vol-2", "auto", 0);
    expect(autoVol1.blobType).toBe("image/webp");
    expect(autoVol1.width).toBe(200);
    expect(autoVol1.height).toBe(200);
    expect(autoVol1.width / autoVol1.height).toBe(1);
    expect(autoVol1.leftRgb[0]).toBeGreaterThan(200);
    expect(autoVol1.leftRgb[2]).toBeLessThan(40);
    expect(autoVol1.rightRgb[0]).toBeGreaterThan(200);
    expect(autoVol1.rightRgb[2]).toBeLessThan(40);

    // 表紙調整モードを ON
    await page.getByTestId("series-cover-edit-mode-button").click();
    await expect(page.getByTestId("series-cover-edit-banner")).toBeVisible();

    const vol1Tile = page
      .getByTestId("series-volume-item")
      .filter({ hasText: "第01巻" });
    const vol2Tile = page
      .getByTestId("series-volume-item")
      .filter({ hasText: "第02巻" });
    const coverModal = page.getByRole("dialog", { name: "表紙設定" });

    // 2. 手動クロップ "full" へ変更 -> 350x175 (ratio=2.0, 左=赤・右=青) へ即時再抽出
    await vol1Tile.getByTestId("edit-volume-cover-button").click();
    await expect(coverModal).toBeVisible();
    // zipIndexCache から総ページ数 3P が解決され 4P/5P が無効化されることも検証
    await expect(coverModal).toContainText("全 3 ページ");
    await expect(page.getByTestId("cover-page-preset-4")).toBeDisabled();
    await expect(page.getByTestId("cover-page-preset-5")).toBeDisabled();
    await page.getByTestId("cover-crop-mode-full").click();
    await page.getByTestId("volume-cover-settings-save-button").click();
    await expect(coverModal).toHaveCount(0);

    const fullVol1 = await waitVolumeReady("spread-vol-1", "full", 0);
    expect(fullVol1.width).toBe(350);
    expect(fullVol1.height).toBe(175);
    expect(fullVol1.width / fullVol1.height).toBe(2);
    expect(fullVol1.leftRgb[0]).toBeGreaterThan(200);
    expect(fullVol1.leftRgb[2]).toBeLessThan(40);
    expect(fullVol1.rightRgb[0]).toBeLessThan(40);
    expect(fullVol1.rightRgb[2]).toBeGreaterThan(200);
    await expect(vol1Tile.getByTestId("volume-cover-custom-badge")).toHaveText(
      "全体",
    );

    // 3. 手動クロップ "right-half" へ変更 -> 200x200 (ratio=1.0, 青) へ即時再抽出
    await vol1Tile.getByTestId("edit-volume-cover-button").click();
    await expect(coverModal).toBeVisible();
    await page.getByTestId("cover-crop-mode-right-half").click();
    await page.getByTestId("volume-cover-settings-save-button").click();
    await expect(coverModal).toHaveCount(0);

    const rightHalfVol1 = await waitVolumeReady(
      "spread-vol-1",
      "right-half",
      0,
    );
    expect(rightHalfVol1.width).toBe(200);
    expect(rightHalfVol1.height).toBe(200);
    expect(rightHalfVol1.width / rightHalfVol1.height).toBe(1);
    expect(rightHalfVol1.leftRgb[2]).toBeGreaterThan(200);
    expect(rightHalfVol1.leftRgb[0]).toBeLessThan(40);
    expect(rightHalfVol1.rightRgb[2]).toBeGreaterThan(200);
    expect(rightHalfVol1.rightRgb[0]).toBeLessThan(40);
    await expect(vol1Tile.getByTestId("volume-cover-custom-badge")).toHaveText(
      "右半",
    );

    // 4. 表紙ページ番号変更: 2P (120x180 緑) -> 3P (140x200 黄)
    await vol1Tile.getByTestId("edit-volume-cover-button").click();
    await expect(coverModal).toBeVisible();
    await page.getByTestId("cover-crop-mode-auto").click();
    await page.getByTestId("cover-page-preset-2").click();
    await page.getByTestId("volume-cover-settings-save-button").click();
    await expect(coverModal).toHaveCount(0);

    const page2Vol1 = await waitVolumeReady("spread-vol-1", "auto", 1);
    expect(page2Vol1.width).toBe(120);
    expect(page2Vol1.height).toBe(180);
    expect(page2Vol1.centerRgb[1]).toBeGreaterThan(200);
    expect(page2Vol1.centerRgb[0]).toBeLessThan(40);
    expect(page2Vol1.centerRgb[2]).toBeLessThan(40);
    await expect(vol1Tile.getByTestId("volume-cover-custom-badge")).toHaveText(
      "2P",
    );

    await vol1Tile.getByTestId("edit-volume-cover-button").click();
    await expect(coverModal).toBeVisible();
    await page.getByTestId("cover-page-preset-3").click();
    await page.getByTestId("volume-cover-settings-save-button").click();
    await expect(coverModal).toHaveCount(0);

    const page3Vol1 = await waitVolumeReady("spread-vol-1", "auto", 2);
    expect(page3Vol1.width).toBe(140);
    expect(page3Vol1.height).toBe(200);
    expect(page3Vol1.centerRgb[0]).toBeGreaterThan(200);
    expect(page3Vol1.centerRgb[1]).toBeGreaterThan(200);
    expect(page3Vol1.centerRgb[2]).toBeLessThan(40);
    await expect(vol1Tile.getByTestId("volume-cover-custom-badge")).toHaveText(
      "3P",
    );

    // 5. シリーズ全巻一括適用（right-half + 2P + applyToSeries ON）で全巻の設定と updatedAt が更新され再抽出されること
    const preSeriesApplyVol1 = await inspectVolumeCover("spread-vol-1");
    const preSeriesApplyVol2 = await inspectVolumeCover("spread-vol-2");
    expect(preSeriesApplyVol1).not.toBeNull();
    expect(preSeriesApplyVol2).not.toBeNull();

    await vol1Tile.getByTestId("edit-volume-cover-button").click();
    await expect(coverModal).toBeVisible();
    await page.getByTestId("cover-crop-mode-right-half").click();
    await page.getByTestId("cover-page-preset-2").click();
    await page.getByTestId("cover-apply-to-series-checkbox").check();
    await page.getByTestId("volume-cover-settings-save-button").click();
    await expect(coverModal).toHaveCount(0);

    const bulkVol1 = await waitVolumeReady("spread-vol-1", "right-half", 1);
    const bulkVol2 = await waitVolumeReady("spread-vol-2", "right-half", 1);
    expect(bulkVol1.updatedAt).toBeGreaterThan(preSeriesApplyVol1!.updatedAt);
    expect(bulkVol2.updatedAt).toBeGreaterThan(preSeriesApplyVol2!.updatedAt);
    // 2P (120x180 緑) の right-half -> 60x180 緑
    expect(bulkVol1.width).toBe(60);
    expect(bulkVol1.height).toBe(180);
    expect(bulkVol1.centerRgb[1]).toBeGreaterThan(200);
    expect(bulkVol2.width).toBe(60);
    expect(bulkVol2.height).toBe(180);
    expect(bulkVol2.centerRgb[1]).toBeGreaterThan(200);
    await expect(vol1Tile.getByTestId("volume-cover-custom-badge")).toHaveText(
      "2P・右半",
    );
    await expect(vol2Tile.getByTestId("volume-cover-custom-badge")).toHaveText(
      "2P・右半",
    );

    // 6. 表紙調整モードバナー「この作品の表紙をすべて再抽出」で全巻再抽出され、かつ volumes.updatedAt が非更新であること
    const preReextractVol1 = await inspectVolumeCover("spread-vol-1");
    const preReextractVol2 = await inspectVolumeCover("spread-vol-2");
    expect(preReextractVol1).not.toBeNull();
    expect(preReextractVol2).not.toBeNull();
    routeController.clearRequests();

    await page.getByTestId("series-reextract-all-covers-button").click();

    await expect
      .poll(
        () => {
          const hit1 = routeController.requests.some(
            (r) => r.fileId === "spread-vol-1" && r.status === 206,
          );
          const hit2 = routeController.requests.some(
            (r) => r.fileId === "spread-vol-2" && r.status === 206,
          );
          return hit1 && hit2;
        },
        { timeout: 15_000 },
      )
      .toBe(true);

    const postReextractVol1 = await waitVolumeReady(
      "spread-vol-1",
      "right-half",
      1,
    );
    const postReextractVol2 = await waitVolumeReady(
      "spread-vol-2",
      "right-half",
      1,
    );
    expect(postReextractVol1.updatedAt).toBe(preReextractVol1!.updatedAt);
    expect(postReextractVol2.updatedAt).toBe(preReextractVol2!.updatedAt);
    expect(postReextractVol1.width).toBe(60);
    expect(postReextractVol1.height).toBe(180);
    expect(postReextractVol2.width).toBe(60);
    expect(postReextractVol2.height).toBe(180);

    expect(pageErrors).toEqual([]);
  });
});
