import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import type { MockAppBridge } from "../../src/bridges/app/mockAppBridge";
import type { DriveSyncFileItem } from "../../src/providers/gdrive/types";
import type {
  MetadataBlockingCooldownSummary,
  MetadataProviderCooldownState,
  MetadataProviderId,
} from "../../src/providers/metadata/types";
import type { SeriesRecord } from "../../src/storage/types";
import {
  buildSyntheticThreePageArchive,
  createFileDataTransfer,
  enterWingFromEntrance,
  openDetailFromShelfTile,
  quickReadFromShelfTile,
  resetTestDatabase,
  trackPageErrors,
  waitForServicesReady,
} from "./helpers";

interface SeedDriveFileSpec {
  readonly id: string;
  readonly name: string;
  readonly parents: readonly string[];
  readonly size: number;
  readonly md5Checksum: string;
  readonly modifiedTime: number;
}

interface MockMetadataCatalogEntry {
  readonly ndlXml?: string;
  readonly ndlStatus?: number;
  readonly ndlHeaders?: Readonly<Record<string, string>>;
  readonly anilistJson?: string;
  readonly anilistStatus?: number;
  readonly anilistHeaders?: Readonly<Record<string, string>>;
  readonly googleBooksJson?: string;
  readonly googleBooksStatus?: number;
  readonly googleBooksHeaders?: Readonly<Record<string, string>>;
  readonly delayMs?: number;
}

type MockMetadataCatalog = Record<string, MockMetadataCatalogEntry>;

const NDL_EMPTY_XML = `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>empty</title></channel></rss>`;
const ANILIST_EMPTY_JSON = JSON.stringify({ data: { Page: { media: [] } } });
const GOOGLE_BOOKS_EMPTY_JSON = JSON.stringify({
  kind: "books#volumes",
  totalItems: 0,
});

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
      const method = request.method();
      if (method === "OPTIONS") {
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

function buildNdlXml(options: {
  readonly bibId: string;
  readonly title: string;
  readonly titleTranscription: string;
  readonly creators: readonly string[];
  readonly publisher: string;
  readonly seriesTitle: string;
}): string {
  const creatorElements = options.creators
    .map((creator) => `<dc:creator>${creator}</dc:creator>`)
    .join("");
  return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0"
  xmlns:dc="http://purl.org/dc/elements/1.1/"
  xmlns:dcndl="http://ndl.go.jp/dcndl/terms/"
  xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
  <channel>
    <title>${options.title}</title>
    <item>
      <title>${options.title} 1</title>
      <dc:title>${options.title} 1</dc:title>
      <dcndl:titleTranscription>${options.titleTranscription} 1</dcndl:titleTranscription>
      ${creatorElements}
      <dc:publisher>${options.publisher}</dc:publisher>
      <dcndl:seriesTitle>${options.seriesTitle} ; 1</dcndl:seriesTitle>
      <dc:identifier xsi:type="dcndl:NDLBibID">${options.bibId}</dc:identifier>
    </item>
  </channel>
</rss>`;
}

function buildAnilistJson(options: {
  readonly id: number;
  readonly nativeTitle: string;
  readonly status: "RELEASING" | "FINISHED" | "NOT_YET_RELEASED";
  readonly volumes: number | null;
  readonly genres: readonly string[];
  readonly tags: readonly { readonly name: string; readonly rank: number }[];
  readonly authors: readonly string[];
}): string {
  return JSON.stringify({
    data: {
      Page: {
        media: [
          {
            id: options.id,
            title: {
              native: options.nativeTitle,
              romaji: null,
              english: null,
            },
            status: options.status,
            volumes: options.volumes,
            genres: [...options.genres],
            tags: options.tags.map((tag) => ({
              name: tag.name,
              rank: tag.rank,
              isMediaSpoiler: false,
            })),
            staff: {
              edges: options.authors.map((name) => ({
                role: "Story",
                node: { name: { native: name, full: name } },
              })),
            },
          },
        ],
      },
    },
  });
}

function buildGoogleBooksJson(options: {
  readonly id: string;
  readonly title: string;
  readonly authors: readonly string[];
  readonly publisher: string;
  readonly descriptionHtml: string;
}): string {
  return JSON.stringify({
    kind: "books#volumes",
    totalItems: 1,
    items: [
      {
        id: options.id,
        volumeInfo: {
          title: options.title,
          authors: [...options.authors],
          publisher: options.publisher,
          description: options.descriptionHtml,
          industryIdentifiers: [
            { type: "ISBN_13", identifier: "978-4-09-850180-9" },
          ],
        },
      },
    ],
  });
}

async function setMetadataEnrichmentAutoRun(
  page: Page,
  enabled: boolean,
): Promise<void> {
  await page.evaluate((flag) => {
    const toggle = window.__exLibrisServices?.setTestMetadataEnrichmentAutoRun;
    if (typeof toggle !== "function") {
      throw new Error(
        "window.__exLibrisServices.setTestMetadataEnrichmentAutoRun is not available",
      );
    }
    toggle(flag);
  }, enabled);
}

async function installMockMetadataCatalog(
  page: Page,
  catalog: MockMetadataCatalog,
): Promise<void> {
  await page.evaluate(
    ({ entries, emptyNdlXml, emptyAnilistJson, emptyGoogleBooksJson }) => {
      const client = window.__exLibrisServices?.mockMetadataHttpClient;
      if (!client) {
        throw new Error("mockMetadataHttpClient is not available");
      }

      const findEntry = (rawQuery: string): MockMetadataCatalogEntry | null => {
        for (const [key, entry] of Object.entries(entries)) {
          if (rawQuery.includes(key)) {
            return entry;
          }
        }
        return null;
      };

      client.setResponse(
        /^https:\/\/ndlsearch\.ndl\.go\.jp\/api\/opensearch/,
        (req) => {
          const title = new URL(req.url).searchParams.get("title") ?? "";
          const entry = findEntry(title);
          if (entry === null) {
            return { status: 200, bodyText: emptyNdlXml };
          }
          if (
            entry.ndlStatus !== undefined &&
            (entry.ndlStatus < 200 || entry.ndlStatus >= 300)
          ) {
            return {
              status: entry.ndlStatus,
              ...(entry.ndlHeaders !== undefined
                ? { headers: entry.ndlHeaders }
                : {}),
              bodyText: "",
            };
          }
          return {
            status: entry.ndlStatus ?? 200,
            ...(entry.ndlHeaders !== undefined
              ? { headers: entry.ndlHeaders }
              : {}),
            bodyText: entry.ndlXml ?? emptyNdlXml,
            ...(entry.delayMs !== undefined ? { delayMs: entry.delayMs } : {}),
          };
        },
      );

      client.setResponse("https://graphql.anilist.co", (req) => {
        const parsed = JSON.parse(req.body ?? "{}") as {
          variables?: { search?: string };
        };
        const title = parsed.variables?.search ?? "";
        const entry = findEntry(title);
        if (entry === null) {
          return { status: 200, bodyText: emptyAnilistJson };
        }
        if (
          entry.anilistStatus !== undefined &&
          (entry.anilistStatus < 200 || entry.anilistStatus >= 300)
        ) {
          return {
            status: entry.anilistStatus,
            ...(entry.anilistHeaders !== undefined
              ? { headers: entry.anilistHeaders }
              : {}),
            bodyText: "{}",
          };
        }
        return {
          status: entry.anilistStatus ?? 200,
          ...(entry.anilistHeaders !== undefined
            ? { headers: entry.anilistHeaders }
            : {}),
          bodyText: entry.anilistJson ?? emptyAnilistJson,
          ...(entry.delayMs !== undefined ? { delayMs: entry.delayMs } : {}),
        };
      });

      client.setResponse(
        /^https:\/\/www\.googleapis\.com\/books\/v1\/volumes/,
        (req) => {
          const q = new URL(req.url).searchParams.get("q") ?? "";
          const entry = findEntry(q);
          if (entry === null) {
            return { status: 200, bodyText: emptyGoogleBooksJson };
          }
          if (
            entry.googleBooksStatus !== undefined &&
            (entry.googleBooksStatus < 200 || entry.googleBooksStatus >= 300)
          ) {
            return {
              status: entry.googleBooksStatus,
              ...(entry.googleBooksHeaders !== undefined
                ? { headers: entry.googleBooksHeaders }
                : {}),
              bodyText: "{}",
            };
          }
          return {
            status: entry.googleBooksStatus ?? 200,
            ...(entry.googleBooksHeaders !== undefined
              ? { headers: entry.googleBooksHeaders }
              : {}),
            bodyText: entry.googleBooksJson ?? emptyGoogleBooksJson,
            ...(entry.delayMs !== undefined ? { delayMs: entry.delayMs } : {}),
          };
        },
      );
    },
    {
      entries: catalog,
      emptyNdlXml: NDL_EMPTY_XML,
      emptyAnilistJson: ANILIST_EMPTY_JSON,
      emptyGoogleBooksJson: GOOGLE_BOOKS_EMPTY_JSON,
    },
  );
}

async function signInAndRegisterRoots(
  page: Page,
  folderIds: readonly string[],
): Promise<void> {
  await page.getByTestId("header-settings-button").click();
  await expect(page).toHaveURL(/\/settings$/);
  await page.getByTestId("google-signin-button").click();
  await expect(page.getByTestId("google-auth-status-badge")).toHaveText(
    "連携済み",
  );
  for (let i = 0; i < folderIds.length; i += 1) {
    await page.getByTestId("folder-input").fill(folderIds[i]);
    await page.getByTestId("add-folder-by-input-button").click();
    await expect(page.getByTestId("sync-root-item")).toHaveCount(i + 1);
  }
}

async function seedCleanDriveFiles(
  page: Page,
  files: readonly SeedDriveFileSpec[],
): Promise<void> {
  await page.evaluate((specs) => {
    const client = window.__exLibrisServices?.mockDriveSyncClient;
    if (!client) {
      throw new Error("mockDriveSyncClient is not available");
    }
    const baseTime = Date.parse("2026-11-25T09:00:00.000Z");
    const items: DriveSyncFileItem[] = [
      {
        id: "mock-folder-comics",
        name: "Comics",
        mimeType: "application/vnd.google-apps.folder",
        parents: ["root"],
        size: null,
        md5Checksum: null,
        modifiedTime: baseTime,
        trashed: false,
      },
      {
        id: "mock-folder-manga",
        name: "自炊マンガ",
        mimeType: "application/vnd.google-apps.folder",
        parents: ["root"],
        size: null,
        md5Checksum: null,
        modifiedTime: baseTime,
        trashed: false,
      },
      ...specs.map((file) => ({
        id: file.id,
        name: file.name,
        mimeType: "application/zip",
        parents: [...file.parents],
        size: file.size,
        md5Checksum: file.md5Checksum,
        modifiedTime: file.modifiedTime,
        trashed: false,
      })),
    ];
    client.setItems(items);
  }, files);
}

async function readAllActiveSeries(
  page: Page,
): Promise<readonly SeriesRecord[]> {
  return page.evaluate(async () => {
    const repo = window.__exLibrisServices?.seriesRepo;
    if (!repo) {
      throw new Error("seriesRepo is not available");
    }
    return repo.listActive();
  });
}

async function readProviderCooldownState(
  page: Page,
  providerId: MetadataProviderId,
): Promise<MetadataProviderCooldownState> {
  return page.evaluate((id) => {
    const controller = window.__exLibrisServices?.metadataRequestController;
    if (!controller) {
      throw new Error("metadataRequestController is not available");
    }
    return controller.getProviderCooldownState(id);
  }, providerId);
}

async function readBlockingCooldownSummary(
  page: Page,
): Promise<MetadataBlockingCooldownSummary> {
  return page.evaluate(() => {
    const controller = window.__exLibrisServices?.metadataRequestController;
    if (!controller) {
      throw new Error("metadataRequestController is not available");
    }
    return controller.getBlockingCooldownSummary();
  });
}

async function copyDiagnosticsReport(page: Page): Promise<string> {
  await page.evaluate(async () => {
    await navigator.clipboard.writeText("");
  });
  await page.getByTestId("settings-copy-diagnostics-button").click();
  await expect(page.getByTestId("settings-copy-diagnostics-status")).toHaveText(
    "診断ログをコピーしました",
  );
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toContain("# ExLibris Diagnostic Report");
  return page.evaluate(() => navigator.clipboard.readText());
}

const ALLOWED_METADATA_SANITIZED_URLS = new Set<string>([
  "https://ndlsearch.ndl.go.jp/api/opensearch",
  "https://graphql.anilist.co/",
  "https://graphql.anilist.co",
  "https://www.googleapis.com/books/v1/volumes",
]);

function assertMetadataHttpLinesUseOriginPathnameOnly(
  lines: readonly string[],
): void {
  expect(lines.length).toBeGreaterThan(0);
  for (const line of lines) {
    const urls = line.match(/https?:\/\/[^\s|]+/g) ?? [];
    expect(urls.length).toBeGreaterThan(0);
    for (const url of urls) {
      expect(url).not.toContain("?");
      expect(url).not.toContain("#");
      expect(ALLOWED_METADATA_SANITIZED_URLS.has(url)).toBe(true);
    }
  }
}

function assertTextFreeOfForbiddenTokens(
  text: string,
  forbiddenTokens: readonly string[],
): void {
  for (const token of forbiddenTokens) {
    expect(token.length).toBeGreaterThan(0);
    expect(text).not.toContain(token);
  }
}

test.describe("SCN-07: 書誌自動名寄せ・SCR-02候補再検索/手動編集/ロック・sourceTitleKeys・戻る/プリエンプション結合検証", () => {
  test("(1) 書誌連携ONルートのみ3API優先マージ自動補完(title非変更・updatedAt非汚染)、OFFルートスキップと後日ON切替自動補完", async ({
    page,
  }) => {
    const pageErrors = trackPageErrors(page);
    const baseTime = Date.parse("2026-11-28T09:00:00.000Z");

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/");
    await waitForServicesReady(page);
    await resetTestDatabase(page);

    // Comics = 書誌連携 ON、自炊マンガ = 書誌連携 OFF
    await signInAndRegisterRoots(page, [
      "mock-folder-comics",
      "mock-folder-manga",
    ]);
    await page
      .getByRole("button", { name: "自炊マンガ の書誌自動取得をOFFにする" })
      .click();
    await expect(
      page.getByRole("button", { name: "自炊マンガ の書誌自動取得をONにする" }),
    ).toHaveAttribute("aria-pressed", "false");

    await seedCleanDriveFiles(page, [
      {
        id: "enr-on-vol1",
        name: "[山田鐘人] 葬送のフリーレン: 旅立ち編 第01巻.cbz",
        parents: ["mock-folder-comics"],
        size: 10_000,
        md5Checksum: "md5-enr-on-1",
        modifiedTime: baseTime + 1_000,
      },
      {
        id: "enr-off-vol1",
        name: "[つるまいかだ] メダリスト 第01巻.cbz",
        parents: ["mock-folder-manga"],
        size: 12_000,
        md5Checksum: "md5-enr-off-1",
        modifiedTime: baseTime + 2_000,
      },
    ]);

    // まず autoRun OFF のまま手動同期し、初期 updatedAt / title スナップショットを取得
    await page.getByTestId("settings-sync-incremental-button").click();
    await expect(page.getByTestId("settings-sync-status-badge")).toHaveText(
      "同期完了",
    );

    const preSeriesList = await readAllActiveSeries(page);
    expect(preSeriesList).toHaveLength(2);
    const preOnSeries = preSeriesList.find((s) =>
      s.title.includes("葬送のフリーレン"),
    )!;
    const preOffSeries = preSeriesList.find((s) =>
      s.title.includes("メダリスト"),
    )!;
    expect(preOnSeries.title).toBe("葬送のフリーレン: 旅立ち編");
    expect(preOnSeries.metadataStatus).toBe("pending");
    expect(preOffSeries.metadataStatus).toBe("pending");

    // 3 API モック応答を両作品分あらかじめ登録（OFF ルート作品にも応答可能にしてスキップを厳格証明）
    await installMockMetadataCatalog(page, {
      葬送のフリーレン: {
        ndlXml: buildNdlXml({
          bibId: "ndl-frieren-001",
          title: "葬送のフリーレン",
          titleTranscription: "ソウソウ ノ フリーレン",
          creators: ["山田, 鐘人, 1985- 原作", "アベツカサ 画"],
          publisher: "小学館",
          seriesTitle: "少年サンデーコミックス",
        }),
        anilistJson: buildAnilistJson({
          id: 118586,
          nativeTitle: "葬送のフリーレン",
          status: "RELEASING",
          volumes: 13,
          genres: ["Adventure", "Fantasy"],
          tags: [{ name: "Magic", rank: 88 }],
          authors: ["山田鐘人"],
        }),
        googleBooksJson: buildGoogleBooksJson({
          id: "gb-frieren-001",
          title: "葬送のフリーレン",
          authors: ["山田鐘人"],
          publisher: "小学館(別名義)",
          descriptionHtml:
            "<p>魔王を倒した勇者一行の<b>その後</b>を描く旅の物語。</p>",
        }),
      },
      メダリスト: {
        ndlXml: buildNdlXml({
          bibId: "ndl-medalist-001",
          title: "メダリスト",
          titleTranscription: "メダリスト",
          creators: ["つるまいかだ 著"],
          publisher: "講談社",
          seriesTitle: "アフタヌーンKC",
        }),
        anilistJson: buildAnilistJson({
          id: 120001,
          nativeTitle: "メダリスト",
          status: "RELEASING",
          volumes: 11,
          genres: ["Drama", "Sports"],
          tags: [],
          authors: ["Tsurumaikada"],
        }),
        googleBooksJson: buildGoogleBooksJson({
          id: "gb-medalist-001",
          title: "メダリスト",
          authors: ["つるまいかだ"],
          publisher: "講談社",
          descriptionHtml: "<p>氷上の熱きフィギュアスケート物語。</p>",
        }),
      },
    });

    // SCR-01 へ戻り全館一覧を表示して autoRun を有効化 -> ON ルート作品のみ自動補完され、カードもインプレース更新される
    await page.getByTestId("settings-back-button").click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByTestId("library-entrance-view")).toBeVisible();
    await page.getByTestId("header-search-button").click();
    await page.getByTestId("bookshelf-search-apply-button").click();
    await expect(page.getByTestId("series-card")).toHaveCount(2);

    await setMetadataEnrichmentAutoRun(page, true);

    const onCard = page
      .getByTestId("series-card")
      .filter({ hasText: "葬送のフリーレン: 旅立ち編" });
    await expect(onCard.getByTestId("series-card-authors")).toHaveText(
      "山田 鐘人 / アベツカサ",
      { timeout: 15_000 },
    );

    await expect
      .poll(
        async () =>
          (await readAllActiveSeries(page)).find((s) => s.id === preOnSeries.id)
            ?.metadataStatus,
        { timeout: 15_000 },
      )
      .toBe("resolved");

    // 3 API 優先マージ・title 非変更・updatedAt 非汚染・OFF ルート作品スキップを IndexedDB 直接検証
    const midSeriesList = await readAllActiveSeries(page);
    const enrichedOnSeries = midSeriesList.find(
      (s) => s.id === preOnSeries.id,
    )!;
    const skippedOffSeries = midSeriesList.find(
      (s) => s.id === preOffSeries.id,
    )!;

    expect(enrichedOnSeries.title).toBe("葬送のフリーレン: 旅立ち編");
    expect(enrichedOnSeries.updatedAt).toBe(preOnSeries.updatedAt);
    expect(enrichedOnSeries.titleReading).toBe("そうそう の ふりーれん");
    expect(enrichedOnSeries.authors).toEqual(["山田 鐘人", "アベツカサ"]);
    expect(enrichedOnSeries.publisher).toBe("小学館");
    expect(enrichedOnSeries.label).toBe("少年サンデーコミックス");
    expect(enrichedOnSeries.tags).toEqual(["冒険", "ファンタジー", "魔法"]);
    expect(enrichedOnSeries.publicationStatus).toBe("ongoing");
    expect(enrichedOnSeries.knownTotalVolumes).toBe(13);
    expect(enrichedOnSeries.synopsis).toBe(
      "魔王を倒した勇者一行のその後を描く旅の物語。",
    );
    expect(enrichedOnSeries.externalIds).toEqual({
      ndlId: "ndl-frieren-001",
      anilistId: "118586",
      googleBooksId: "gb-frieren-001",
    });

    expect(skippedOffSeries.metadataStatus).toBe("pending");
    expect(skippedOffSeries.externalIds).toEqual({});
    const requestedUrlsBeforeToggle = await page.evaluate(
      () =>
        window.__exLibrisServices?.mockMetadataHttpClient
          ?.getRequests()
          .map((r) => `${r.url} ${r.body ?? ""}`) ?? [],
    );
    expect(
      requestedUrlsBeforeToggle.some((entry) => entry.includes("メダリスト")),
    ).toBe(false);

    // SCR-04 へ遷移し、OFF ルートを ON に切り替えると自動補完が起動して完了すること
    await page.getByTestId("header-settings-button").click();
    await expect(page).toHaveURL(/\/settings$/);
    await expect(
      page.getByTestId("settings-metadata-enrichment-counts"),
    ).toContainText("取得済み 1 / 1 作品");

    await page
      .getByRole("button", { name: "自炊マンガ の書誌自動取得をONにする" })
      .click();
    await expect(
      page.getByRole("button", {
        name: "自炊マンガ の書誌自動取得をOFFにする",
      }),
    ).toHaveAttribute("aria-pressed", "true");

    await expect(
      page.getByTestId("settings-metadata-enrichment-status-badge"),
    ).toHaveText("完了", { timeout: 15_000 });
    await expect(
      page.getByTestId("settings-metadata-enrichment-counts"),
    ).toContainText("取得済み 2 / 2 作品");

    const finalOffSeries = (await readAllActiveSeries(page)).find(
      (s) => s.id === preOffSeries.id,
    )!;
    expect(finalOffSeries.metadataStatus).toBe("resolved");
    expect(finalOffSeries.updatedAt).toBe(preOffSeries.updatedAt);
    expect(finalOffSeries.title).toBe("メダリスト");
    expect(finalOffSeries.titleReading).toBe("めだりすと");
    expect(finalOffSeries.publisher).toBe("講談社");
    expect(finalOffSeries.label).toBe("アフタヌーンKC");
    expect(finalOffSeries.tags).toEqual(["ドラマ", "スポーツ"]);
    expect(finalOffSeries.knownTotalVolumes).toBe(11);

    expect(pageErrors).toEqual([]);
  });

  test("(2) 公開書誌0件時のnot_found収束・リロード後再照会抑止・SCR-04進捗表示と「該当なし作品を再照会」回復", async ({
    page,
  }) => {
    const pageErrors = trackPageErrors(page);
    const baseTime = Date.parse("2026-11-28T09:00:00.000Z");

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/");
    await waitForServicesReady(page);
    await resetTestDatabase(page);

    await signInAndRegisterRoots(page, ["mock-folder-comics"]);
    await seedCleanDriveFiles(page, [
      {
        id: "nf-vol1",
        name: "[謎の作者] 公開書誌未登録作品 第01巻.cbz",
        parents: ["mock-folder-comics"],
        size: 8_000,
        md5Checksum: "md5-nf-1",
        modifiedTime: baseTime + 1_000,
      },
    ]);

    // 全 API が 0 件を返す状態で autoRun 有効化 & 同期実行
    await installMockMetadataCatalog(page, {});
    await setMetadataEnrichmentAutoRun(page, true);
    await page.getByTestId("settings-sync-incremental-button").click();
    await expect(page.getByTestId("settings-sync-status-badge")).toHaveText(
      "同期完了",
    );

    await expect(
      page.getByTestId("settings-metadata-enrichment-status-badge"),
    ).toHaveText("該当なしあり", { timeout: 15_000 });
    await expect(
      page.getByTestId("settings-metadata-enrichment-counts"),
    ).toContainText("取得済み 0 / 1 作品");
    await expect(
      page.getByTestId("settings-metadata-enrichment-counts"),
    ).toContainText("待機 0 作品");
    await expect(
      page.getByTestId("settings-metadata-enrichment-counts"),
    ).toContainText("該当なし 1 作品");
    await expect(
      page.getByTestId("settings-metadata-enrichment-counts"),
    ).toContainText("ロック 0 作品");
    await expect(
      page.getByTestId("settings-retry-not-found-metadata-button"),
    ).toBeEnabled();

    const seriesAfterNotFound = (await readAllActiveSeries(page))[0]!;
    expect(seriesAfterNotFound.metadataStatus).toBe("not_found");
    expect(seriesAfterNotFound.updatedAt).toBe(seriesAfterNotFound.addedAt);

    // リロード後も not_found シリーズが再照会されないこと（HTTP リクエスト 0 件）
    await page.reload();
    await waitForServicesReady(page);
    await expect(page).toHaveURL(/\/settings$/);
    await expect(
      page.getByTestId("settings-metadata-enrichment-status-badge"),
    ).toHaveText("該当なしあり");
    const requestsAfterReload = await page.evaluate(
      () =>
        window.__exLibrisServices?.mockMetadataHttpClient?.getRequests()
          .length ?? 0,
    );
    expect(requestsAfterReload).toBe(0);

    // モック応答を追加した上で「該当なし作品を再照会」を押下 -> 補完完了へ遷移
    await installMockMetadataCatalog(page, {
      公開書誌未登録作品: {
        ndlXml: buildNdlXml({
          bibId: "ndl-nf-found-1",
          title: "公開書誌未登録作品",
          titleTranscription: "コウカイショシミトウロクサクヒン",
          creators: ["謎の作者 著"],
          publisher: "テスト出版",
          seriesTitle: "テストコミックス",
        }),
        anilistJson: buildAnilistJson({
          id: 900123,
          nativeTitle: "公開書誌未登録作品",
          status: "FINISHED",
          volumes: 4,
          genres: ["Mystery"],
          tags: [],
          authors: ["謎の作者"],
        }),
        googleBooksJson: buildGoogleBooksJson({
          id: "gb-nf-found-1",
          title: "公開書誌未登録作品",
          authors: ["謎の作者"],
          publisher: "テスト出版",
          descriptionHtml: "<p>再照会で見つかったあらすじです。</p>",
        }),
      },
    });

    await page.getByTestId("settings-retry-not-found-metadata-button").click();

    await expect(
      page.getByTestId("settings-metadata-enrichment-status-badge"),
    ).toHaveText("完了", { timeout: 15_000 });
    await expect(
      page.getByTestId("settings-metadata-enrichment-counts"),
    ).toContainText("取得済み 1 / 1 作品");
    await expect(
      page.getByTestId("settings-metadata-enrichment-counts"),
    ).toContainText("該当なし 0 作品");
    await expect(
      page.getByTestId("settings-retry-not-found-metadata-button"),
    ).toBeDisabled();

    const seriesAfterRetry = (await readAllActiveSeries(page))[0]!;
    expect(seriesAfterRetry.metadataStatus).toBe("resolved");
    expect(seriesAfterRetry.publisher).toBe("テスト出版");
    expect(seriesAfterRetry.knownTotalVolumes).toBe(4);
    expect(seriesAfterRetry.synopsis).toBe("再照会で見つかったあらすじです。");

    expect(pageErrors).toEqual([]);
  });

  test("(3) SCR-02書誌表示(120文字超折りたたみ・ソースバッジ)・MetadataSearchModal部分エラー警告・候補適用の一括置換/自動ロック/リロード永続化", async ({
    page,
  }) => {
    const pageErrors = trackPageErrors(page);
    const baseTime = Date.parse("2026-11-28T09:00:00.000Z");
    const longSynopsis =
      "あいうえおかきくけこさしすせそたちつてとなにぬねのはひふへほまみむめもやゆよらりるれろわをん。" +
      "これは120文字を超える長いあらすじのテスト文章です。折りたたみ表示と続きを読むボタンおよび閉じるボタンの開閉動作を確認するための十分な長さを確保しています。";
    expect(longSynopsis.length).toBeGreaterThan(120);

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/");
    await waitForServicesReady(page);
    await resetTestDatabase(page);

    await signInAndRegisterRoots(page, ["mock-folder-comics"]);
    await seedCleanDriveFiles(page, [
      {
        id: "scr02-vol1",
        name: "[初期著者] テストシリーズ甲 第01巻.cbz",
        parents: ["mock-folder-comics"],
        size: 9_000,
        md5Checksum: "md5-scr02-1",
        modifiedTime: baseTime + 1_000,
      },
    ]);

    // 初回自動補完で 3 API すべてのメタデータと 120 文字超あらすじを付与
    await installMockMetadataCatalog(page, {
      テストシリーズ甲: {
        ndlXml: buildNdlXml({
          bibId: "ndl-old-01",
          title: "テストシリーズ甲",
          titleTranscription: "テストシリーズコウ",
          creators: ["初期著者 著"],
          publisher: "旧出版社",
          seriesTitle: "旧レーベル",
        }),
        anilistJson: buildAnilistJson({
          id: 777001,
          nativeTitle: "テストシリーズ甲",
          status: "FINISHED",
          volumes: 99,
          genres: ["Comedy"],
          tags: [{ name: "Parody", rank: 80 }],
          authors: ["初期著者"],
        }),
        googleBooksJson: buildGoogleBooksJson({
          id: "gb-old-01",
          title: "テストシリーズ甲",
          authors: ["初期著者"],
          publisher: "旧出版社",
          descriptionHtml: `<p>${longSynopsis}</p>`,
        }),
      },
    });
    await setMetadataEnrichmentAutoRun(page, true);
    await page.getByTestId("settings-sync-incremental-button").click();
    await expect(page.getByTestId("settings-sync-status-badge")).toHaveText(
      "同期完了",
    );
    await expect(
      page.getByTestId("settings-metadata-enrichment-status-badge"),
    ).toHaveText("完了", { timeout: 15_000 });

    // SCR-01 -> SCR-02 (TR-01)
    await page.getByTestId("settings-back-button").click();
    await expect(page).toHaveURL(/\/$/);
    await enterWingFromEntrance(page);
    await openDetailFromShelfTile(
      page,
      page.getByTestId("shelf-book-tile").first(),
    );
    await expect(page).toHaveURL(/\/series\/.+/);

    // SCR-02 書誌表示検証
    await expect(page.getByTestId("series-detail-title")).toHaveText(
      "テストシリーズ甲",
    );
    await expect(page.getByTestId("series-detail-reading")).toHaveText(
      "てすとしりーずこう",
    );
    await expect(page.getByTestId("series-detail-authors")).toHaveText(
      "初期著者",
    );
    await expect(page.getByTestId("series-detail-publisher-label")).toHaveText(
      "旧出版社 / 旧レーベル",
    );
    await expect(
      page.getByTestId("series-publication-status-badge"),
    ).toHaveText("完結");
    await expect(
      page.getByTestId("series-known-total-volumes-badge"),
    ).toHaveText("既刊 99 巻");
    await expect(page.getByTestId("series-detail-tags")).toContainText(
      "コメディ",
    );
    await expect(page.getByTestId("series-detail-tags")).toContainText(
      "パロディ",
    );
    await expect(
      page.getByTestId("series-detail-external-sources"),
    ).toContainText("NDL");
    await expect(
      page.getByTestId("series-detail-external-sources"),
    ).toContainText("AniList");
    await expect(
      page.getByTestId("series-detail-external-sources"),
    ).toContainText("Google Books");
    await expect(page.getByTestId("series-metadata-locked-badge")).toHaveCount(
      0,
    );

    // 120文字超あらすじ折りたたみトグル検証
    const synopsisEl = page.getByTestId("series-detail-synopsis");
    const synopsisToggle = page.getByTestId("series-synopsis-toggle-button");
    await expect(synopsisToggle).toHaveText("続きを読む");
    await expect(synopsisToggle).toHaveAttribute("aria-expanded", "false");
    expect((await synopsisEl.innerText()).endsWith("…")).toBe(true);

    await synopsisToggle.click();
    await expect(synopsisToggle).toHaveText("閉じる");
    await expect(synopsisToggle).toHaveAttribute("aria-expanded", "true");
    await expect(synopsisEl).toHaveText(longSynopsis);

    await synopsisToggle.click();
    await expect(synopsisToggle).toHaveText("続きを読む");

    const preApplySeries = (await readAllActiveSeries(page))[0]!;

    // 候補再検索モーダル用に、AniList 失敗 (HTTP 400)・NDL & Google Books 成功の検索応答を登録
    await installMockMetadataCatalog(page, {
      完全置換タイトル: {
        ndlXml: buildNdlXml({
          bibId: "ndl-new-999",
          title: "完全置換タイトル",
          titleTranscription: "カンゼンチカンタイトル",
          creators: ["新著者 著"],
          publisher: "新出版社",
          seriesTitle: "新レーベル",
        }),
        anilistStatus: 400,
        googleBooksJson: buildGoogleBooksJson({
          id: "gb-new-999",
          title: "完全置換タイトル",
          authors: ["新著者"],
          publisher: "新出版社",
          descriptionHtml: "<p>一括置換された新しいあらすじです。</p>",
        }),
      },
    });

    await page.getByTestId("series-open-metadata-search-button").click();
    await expect(page.getByTestId("metadata-search-modal")).toBeVisible();

    await page
      .getByTestId("metadata-search-title-input")
      .fill("完全置換タイトル");
    await page.getByTestId("metadata-search-author-input").fill("新著者");
    await page.getByTestId("metadata-search-submit-button").click();

    // 一部プロバイダ失敗警告と統合候補カード表示
    await expect(
      page.getByTestId("metadata-search-partial-warning"),
    ).toBeVisible({ timeout: 15_000 });
    await expect(
      page.getByTestId("metadata-search-partial-warning"),
    ).toContainText("AniList");
    const candidateItem = page.getByTestId("metadata-search-candidate-item");
    await expect(candidateItem).toHaveCount(1);
    await expect(candidateItem).toContainText("NDL");
    await expect(candidateItem).toContainText("Google Books");
    await expect(candidateItem).toContainText("完全置換タイトル");

    // 候補適用 -> 旧残骸（AniList タグ/完結/既刊99巻/anilistId）が残らず一括置換 & 自動ロック
    await candidateItem.getByTestId("metadata-search-apply-button").click();
    await expect(page.getByTestId("metadata-search-modal")).toHaveCount(0);

    await expect(page.getByTestId("series-detail-title")).toHaveText(
      "完全置換タイトル",
    );
    await expect(page.getByTestId("series-detail-reading")).toHaveText(
      "かんぜんちかんたいとる",
    );
    await expect(page.getByTestId("series-detail-authors")).toHaveText(
      "新著者",
    );
    await expect(page.getByTestId("series-detail-publisher-label")).toHaveText(
      "新出版社 / 新レーベル",
    );
    await expect(page.getByTestId("series-detail-synopsis")).toHaveText(
      "一括置換された新しいあらすじです。",
    );
    await expect(page.getByTestId("series-detail-tags")).toHaveCount(0);
    await expect(
      page.getByTestId("series-publication-status-badge"),
    ).toHaveCount(0);
    await expect(
      page.getByTestId("series-known-total-volumes-badge"),
    ).toHaveCount(0);
    await expect(
      page.getByTestId("series-detail-external-sources"),
    ).toContainText("NDL");
    await expect(
      page.getByTestId("series-detail-external-sources"),
    ).toContainText("Google Books");
    await expect(
      page.getByTestId("series-detail-external-sources"),
    ).not.toContainText("AniList");
    await expect(page.getByTestId("series-metadata-locked-badge")).toHaveText(
      "書誌ロック中",
    );
    await expect(
      page.getByTestId("series-toggle-metadata-lock-button"),
    ).toHaveAttribute("aria-pressed", "true");

    const appliedSeries = (await readAllActiveSeries(page))[0]!;
    expect(appliedSeries.metadataLocked).toBe(true);
    expect(appliedSeries.updatedAt).toBeGreaterThanOrEqual(
      preApplySeries.updatedAt,
    );
    expect(appliedSeries.tags).toEqual([]);
    expect(appliedSeries.publicationStatus).toBe("unknown");
    expect(appliedSeries.knownTotalVolumes).toBeNull();
    expect(appliedSeries.externalIds).toEqual({
      ndlId: "ndl-new-999",
      googleBooksId: "gb-new-999",
    });

    // リロード後も永続化され、自動補完がロック済み書誌を上書きしないこと
    await page.reload();
    await waitForServicesReady(page);
    await expect(page).toHaveURL(/\/series\/.+/);
    await installMockMetadataCatalog(page, {
      完全置換タイトル: {
        ndlXml: buildNdlXml({
          bibId: "ndl-overwrite-attempt",
          title: "完全置換タイトル",
          titleTranscription: "ウワガキサレテハイケナイ",
          creators: ["別著者 著"],
          publisher: "別出版社",
          seriesTitle: "別レーベル",
        }),
      },
    });
    await page.evaluate(async () => {
      await window.__exLibrisServices?.metadataEnrichmentScheduler?.syncQueue();
    });

    await expect(page.getByTestId("series-detail-title")).toHaveText(
      "完全置換タイトル",
    );
    await expect(page.getByTestId("series-detail-authors")).toHaveText(
      "新著者",
    );
    await expect(page.getByTestId("series-metadata-locked-badge")).toHaveText(
      "書誌ロック中",
    );
    expect((await readAllActiveSeries(page))[0]!.externalIds).toEqual({
      ndlId: "ndl-new-999",
      googleBooksId: "gb-new-999",
    });

    expect(pageErrors).toEqual([]);
  });

  test("(4) SCR-02手動編集モーダル(カタカナ→ひらがな正規化)・ロック解除/再設定・タイトル変更後Drive増分同期でのsourceTitleKeys合流(分裂防止)", async ({
    page,
  }) => {
    const pageErrors = trackPageErrors(page);
    const baseTime = Date.parse("2026-11-28T09:00:00.000Z");

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/");
    await waitForServicesReady(page);
    await resetTestDatabase(page);

    await signInAndRegisterRoots(page, ["mock-folder-comics"]);
    await seedCleanDriveFiles(page, [
      {
        id: "split-vol1",
        name: "[初期作者] 元のシリーズ名 第01巻.cbz",
        parents: ["mock-folder-comics"],
        size: 11_000,
        md5Checksum: "md5-split-1",
        modifiedTime: baseTime + 1_000,
      },
    ]);

    await page.getByTestId("settings-sync-incremental-button").click();
    await expect(page.getByTestId("settings-sync-status-badge")).toHaveText(
      "同期完了",
    );
    await page.getByTestId("settings-back-button").click();
    await expect(page).toHaveURL(/\/$/);
    await enterWingFromEntrance(page);
    await openDetailFromShelfTile(
      page,
      page.getByTestId("shelf-book-tile").first(),
    );
    await expect(page).toHaveURL(/\/series\/.+/);

    // 手動編集モーダルを開き、バリデーションエラー表示 → 正常入力保存
    await page.getByTestId("series-open-metadata-edit-button").click();
    await expect(page.getByTestId("series-metadata-edit-modal")).toBeVisible();
    await expect(page.getByTestId("metadata-edit-lock-checkbox")).toBeChecked();

    await page.getByTestId("metadata-edit-title-input").fill("   ");
    await page.getByTestId("metadata-edit-submit-button").click();
    await expect(page.getByTestId("metadata-edit-error")).toHaveAttribute(
      "role",
      "alert",
    );

    await page.getByTestId("metadata-edit-title-input").fill("改訂版タイトル");
    const readingInput = page.getByTestId("metadata-edit-reading-input");
    await readingInput.fill("カイテイバン タイトル");
    await readingInput.blur();
    await expect(readingInput).toHaveValue("かいていばん たいとる");

    await page
      .getByTestId("metadata-edit-authors-input")
      .fill("編集著者A、編集著者B");
    await page.getByTestId("metadata-edit-publisher-input").fill("手動出版社");
    await page.getByTestId("metadata-edit-label-input").fill("手動レーベル");
    await page
      .getByTestId("metadata-edit-status-select")
      .selectOption("completed");
    await page.getByTestId("metadata-edit-known-volumes-input").fill("15");
    await page.getByTestId("metadata-edit-tags-input").fill("SF, 歴史");
    await page
      .getByTestId("metadata-edit-synopsis-input")
      .fill("手動編集されたあらすじテキスト");
    await page.getByTestId("metadata-edit-submit-button").click();

    await expect(page.getByTestId("series-metadata-edit-modal")).toHaveCount(0);
    await expect(page.getByTestId("series-detail-title")).toHaveText(
      "改訂版タイトル",
    );
    await expect(page.getByTestId("series-detail-reading")).toHaveText(
      "かいていばん たいとる",
    );
    await expect(page.getByTestId("series-detail-authors")).toHaveText(
      "編集著者A / 編集著者B",
    );
    await expect(page.getByTestId("series-detail-publisher-label")).toHaveText(
      "手動出版社 / 手動レーベル",
    );
    await expect(
      page.getByTestId("series-publication-status-badge"),
    ).toHaveText("完結");
    await expect(
      page.getByTestId("series-known-total-volumes-badge"),
    ).toHaveText("既刊 15 巻");
    await expect(page.getByTestId("series-detail-tags")).toContainText("SF");
    await expect(page.getByTestId("series-detail-tags")).toContainText("歴史");
    await expect(page.getByTestId("series-detail-synopsis")).toHaveText(
      "手動編集されたあらすじテキスト",
    );
    await expect(page.getByTestId("series-metadata-locked-badge")).toHaveText(
      "書誌ロック中",
    );

    // リロード永続化
    await page.reload();
    await waitForServicesReady(page);
    await expect(page.getByTestId("series-detail-title")).toHaveText(
      "改訂版タイトル",
    );
    await expect(page.getByTestId("series-detail-reading")).toHaveText(
      "かいていばん たいとる",
    );
    await expect(page.getByTestId("series-metadata-locked-badge")).toHaveText(
      "書誌ロック中",
    );

    // ロック解除トグル -> 再ロックトグル
    const lockToggle = page.getByTestId("series-toggle-metadata-lock-button");
    await expect(lockToggle).toHaveAttribute("aria-pressed", "true");
    await lockToggle.click();
    await expect(lockToggle).toHaveAttribute("aria-pressed", "false");
    await expect(lockToggle).toHaveText("自動更新をロック");
    await expect(page.getByTestId("series-metadata-locked-badge")).toHaveCount(
      0,
    );
    await expect
      .poll(async () => (await readAllActiveSeries(page))[0]?.metadataLocked)
      .toBe(false);

    await lockToggle.click();
    await expect(lockToggle).toHaveAttribute("aria-pressed", "true");
    await expect(lockToggle).toHaveText("ロック中（解除）");
    await expect(page.getByTestId("series-metadata-locked-badge")).toHaveText(
      "書誌ロック中",
    );
    await expect
      .poll(async () => (await readAllActiveSeries(page))[0]?.metadataLocked)
      .toBe(true);

    // 元のファイル名由来タイトルの第2巻を増分同期 -> sourceTitleKeys 照合で同一シリーズに合流（分裂しない）
    await page.evaluate((modifiedTime) => {
      window.__exLibrisServices?.mockDriveSyncClient?.upsertItem(
        {
          id: "split-vol2",
          name: "[初期作者] 元のシリーズ名 第02巻.cbz",
          mimeType: "application/zip",
          parents: ["mock-folder-comics"],
          size: 12_500,
          md5Checksum: "md5-split-2",
          modifiedTime,
          trashed: false,
        },
        true,
      );
    }, baseTime + 2_000);

    await page.getByTestId("series-detail-back-button").click();
    await expect(page).toHaveURL(/\/$/);
    await enterWingFromEntrance(page);
    await page.getByTestId("header-sync-drive-button").click();
    await expect(page.getByTestId("bookshelf-series-count")).toHaveText(
      "1 作品",
      { timeout: 15_000 },
    );
    await expect(page.getByTestId("shelf-book-tile")).toHaveCount(1);
    await expect(page.getByTestId("shelf-book-tile").first()).toContainText(
      "全2巻",
      { timeout: 15_000 },
    );

    await openDetailFromShelfTile(
      page,
      page.getByTestId("shelf-book-tile").first(),
    );
    await expect(page).toHaveURL(/\/series\/.+/);
    await expect(page.getByTestId("series-detail-title")).toHaveText(
      "改訂版タイトル",
    );
    await expect(page.getByTestId("series-volume-item")).toHaveCount(2);

    const mergedSeries = await readAllActiveSeries(page);
    expect(mergedSeries).toHaveLength(1);
    expect(mergedSeries[0]!.sourceTitleKeys).toEqual(
      expect.arrayContaining(["元のシリーズ名", "改訂版タイトル"]),
    );

    expect(pageErrors).toEqual([]);
  });

  test("(5) モーダル戻る優先度2(Escape/バックドロップ/HW戻る)・保存中優先度1ブロック(popstate含む)・SCR-03遷移(TR-04/TR-02b/popstate/TR-02a)時自動補完プリエンプションと復帰再開", async ({
    context,
    page,
  }) => {
    const pageErrors = trackPageErrors(page);
    const threePageZip = buildSyntheticThreePageArchive();
    const baseTime = Date.parse("2026-11-28T09:00:00.000Z");

    await installDriveMediaRangeRoute(
      context,
      new Map([["preempt-md-vol1", threePageZip]]),
    );

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/");
    await waitForServicesReady(page);
    await resetTestDatabase(page);

    await signInAndRegisterRoots(page, ["mock-folder-comics"]);
    await seedCleanDriveFiles(page, [
      {
        id: "preempt-md-vol1",
        name: "[作者A] 閲覧対象シリーズ 第01巻.cbz",
        parents: ["mock-folder-comics"],
        size: threePageZip.byteLength,
        md5Checksum: "md5-preempt-md-1",
        modifiedTime: baseTime + 1_000,
      },
      {
        id: "preempt-md-vol2",
        name: "[作者B] 裏方補完シリーズ 第01巻.cbz",
        parents: ["mock-folder-comics"],
        size: 10_000,
        md5Checksum: "md5-preempt-md-2",
        modifiedTime: baseTime + 2_000,
      },
    ]);

    await page.getByTestId("settings-sync-incremental-button").click();
    await expect(page.getByTestId("settings-sync-status-badge")).toHaveText(
      "同期完了",
    );

    // この時点では autoRun 無効のままシリーズ ID を取得し、前半 A/B でモーダル閉鎖・C で候補適用中ロックと優先度 1 ブロックを検証した後に D で setTestMetadataEnrichmentAutoRun(true) を有効化してプリエンプションを検証する
    const initialSeries = await readAllActiveSeries(page);
    const readerSeries = initialSeries.find((s) =>
      s.title.includes("閲覧対象シリーズ"),
    )!;
    const bgSeries = initialSeries.find((s) =>
      s.title.includes("裏方補完シリーズ"),
    )!;

    await page.getByTestId("settings-back-button").click();
    await expect(page).toHaveURL(/\/$/);
    await enterWingFromEntrance(page);
    await openDetailFromShelfTile(
      page,
      page
        .getByTestId("shelf-book-tile")
        .filter({ hasText: "閲覧対象シリーズ" }),
    );
    await expect(page).toHaveURL(new RegExp(`/series/${readerSeries.id}$`));

    // A) 優先度 2: MetadataSearchModal 閉鎖 (Escape / バックドロップ / ハードウェア戻る)
    const openSearchBtn = page.getByTestId(
      "series-open-metadata-search-button",
    );
    await openSearchBtn.click();
    await expect(page.getByTestId("metadata-search-modal")).toBeVisible();
    await expect(
      page.getByTestId("series-detail-main-content"),
    ).toHaveAttribute("inert", "");
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("metadata-search-modal")).toHaveCount(0);
    await expect(page).toHaveURL(new RegExp(`/series/${readerSeries.id}$`));
    await expect(openSearchBtn).toBeFocused();

    await openSearchBtn.click();
    await expect(page.getByTestId("metadata-search-modal")).toBeVisible();
    await page
      .getByTestId("metadata-search-backdrop")
      .click({ position: { x: 8, y: 8 } });
    await expect(page.getByTestId("metadata-search-modal")).toHaveCount(0);
    await expect(page).toHaveURL(new RegExp(`/series/${readerSeries.id}$`));
    await expect(openSearchBtn).toBeFocused();

    await openSearchBtn.click();
    await expect(page.getByTestId("metadata-search-modal")).toBeVisible();
    await page.evaluate(async () => {
      const bridge = window.__exLibrisServices?.appBridge as
        MockAppBridge | undefined;
      await bridge?.triggerBackButton();
    });
    await expect(page.getByTestId("metadata-search-modal")).toHaveCount(0);
    await expect(page).toHaveURL(new RegExp(`/series/${readerSeries.id}$`));
    await expect(openSearchBtn).toBeFocused();

    // B) 優先度 2: SeriesMetadataEditModal 閉鎖 (Escape / バックドロップ / ハードウェア戻る)
    const openEditBtn = page.getByTestId("series-open-metadata-edit-button");
    await openEditBtn.click();
    await expect(page.getByTestId("series-metadata-edit-modal")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("series-metadata-edit-modal")).toHaveCount(0);
    await expect(openEditBtn).toBeFocused();

    await openEditBtn.click();
    await expect(page.getByTestId("series-metadata-edit-modal")).toBeVisible();
    await page
      .getByTestId("metadata-edit-backdrop")
      .click({ position: { x: 8, y: 8 } });
    await expect(page.getByTestId("series-metadata-edit-modal")).toHaveCount(0);
    await expect(openEditBtn).toBeFocused();

    await openEditBtn.click();
    await expect(page.getByTestId("series-metadata-edit-modal")).toBeVisible();
    await page.evaluate(async () => {
      const bridge = window.__exLibrisServices?.appBridge as
        MockAppBridge | undefined;
      await bridge?.triggerBackButton();
    });
    await expect(page.getByTestId("series-metadata-edit-modal")).toHaveCount(0);
    await expect(openEditBtn).toBeFocused();

    // C) 優先度 1: 候補適用中 (isApplying) の戻る・モーダル閉鎖・ブラウザ popstate ブロック
    await installMockMetadataCatalog(page, {
      閲覧対象シリーズ: {
        ndlXml: buildNdlXml({
          bibId: "ndl-priority1",
          title: "閲覧対象シリーズ",
          titleTranscription: "エツランタイショウシリーズ",
          creators: ["作者A 著"],
          publisher: "ブロック出版",
          seriesTitle: "ブロックレーベル",
        }),
      },
    });

    await openSearchBtn.click();
    await page.getByTestId("metadata-search-submit-button").click();
    await expect(
      page.getByTestId("metadata-search-candidate-item"),
    ).toHaveCount(1, { timeout: 15_000 });

    await page.evaluate(() => {
      const repo = window.__exLibrisServices?.seriesRepo;
      if (!repo) {
        throw new Error("seriesRepo is not available");
      }
      const originalApply = repo.applyMetadataCandidate.bind(repo);
      let releaseGate: (() => void) | null = null;
      const gatePromise = new Promise<void>((resolve) => {
        releaseGate = resolve;
      });
      (
        window as unknown as { __releaseApplyGate?: () => void }
      ).__releaseApplyGate = () => {
        releaseGate?.();
      };
      repo.applyMetadataCandidate = async (seriesId, candidate) => {
        await gatePromise;
        repo.applyMetadataCandidate = originalApply;
        return originalApply(seriesId, candidate);
      };
    });

    await page.getByTestId("metadata-search-apply-button").click();
    await expect(
      page.getByTestId("close-metadata-search-button"),
    ).toBeDisabled();
    await expect(page.getByTestId("series-detail-back-button")).toBeDisabled();

    await page.keyboard.press("Escape");
    await page
      .getByTestId("metadata-search-backdrop")
      .click({ position: { x: 8, y: 8 }, force: true });
    await page.evaluate(async () => {
      const bridge = window.__exLibrisServices?.appBridge as
        MockAppBridge | undefined;
      await bridge?.triggerBackButton();
    });
    // R1-22: 優先度 1 保存中（isBackBlocked = true）のブラウザ履歴 page.goBack() (popstate) 抑止
    await page.goBack();
    await expect(page.getByTestId("metadata-search-modal")).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`/series/${readerSeries.id}$`));

    await page.evaluate(() => {
      (
        window as unknown as { __releaseApplyGate?: () => void }
      ).__releaseApplyGate?.();
    });
    await expect(page.getByTestId("metadata-search-modal")).toHaveCount(0);
    await expect(page.getByTestId("series-detail-back-button")).toBeEnabled();
    await expect(page.getByTestId("series-metadata-locked-badge")).toHaveText(
      "書誌ロック中",
    );

    // D) SCR-03 遷移（TR-04 / TR-02b / popstate / TR-02a）の書誌自動補完プリエンプション pause("reader") -> 復帰再開
    // 残る pending シリーズ（裏方補完シリーズ）の応答を遅延させ、各遷移で進行中リクエスト即時 abort を検証
    const bgCatalogDelayed: MockMetadataCatalog = {
      裏方補完シリーズ: {
        ndlXml: buildNdlXml({
          bibId: "ndl-bg-002",
          title: "裏方補完シリーズ",
          titleTranscription: "ウラカタホカンシリーズ",
          creators: ["作者B 著"],
          publisher: "再開出版",
          seriesTitle: "再開レーベル",
        }),
        anilistJson: buildAnilistJson({
          id: 888002,
          nativeTitle: "裏方補完シリーズ",
          status: "RELEASING",
          volumes: 7,
          genres: ["Action"],
          tags: [],
          authors: ["作者B"],
        }),
        googleBooksJson: buildGoogleBooksJson({
          id: "gb-bg-002",
          title: "裏方補完シリーズ",
          authors: ["作者B"],
          publisher: "再開出版",
          descriptionHtml: "<p>TR-08 復帰後に再開補完されたあらすじ。</p>",
        }),
        delayMs: 5_000,
      },
    };
    await installMockMetadataCatalog(page, bgCatalogDelayed);

    await page.evaluate(() => {
      const client = window.__exLibrisServices?.mockMetadataHttpClient;
      if (!client) {
        throw new Error("mockMetadataHttpClient is not available");
      }
      const win = window as unknown as {
        __enrichmentStartedCount?: number;
        __enrichmentAbortedCount?: number;
      };
      win.__enrichmentStartedCount = 0;
      win.__enrichmentAbortedCount = 0;
      const originalRequest = client.request.bind(client);
      client.request = async (options) => {
        if (options.url.includes("ndlsearch")) {
          win.__enrichmentStartedCount =
            (win.__enrichmentStartedCount ?? 0) + 1;
        }
        try {
          return await originalRequest(options);
        } catch (err) {
          if (err instanceof Error && err.message.includes("中断されました")) {
            win.__enrichmentAbortedCount =
              (win.__enrichmentAbortedCount ?? 0) + 1;
          }
          throw err;
        }
      };
    });

    const resetCounters = async () => {
      await page.evaluate(() => {
        const win = window as unknown as {
          __enrichmentStartedCount?: number;
          __enrichmentAbortedCount?: number;
        };
        win.__enrichmentStartedCount = 0;
        win.__enrichmentAbortedCount = 0;
      });
    };

    const waitEnrichmentStarted = async () => {
      await expect
        .poll(
          () =>
            page.evaluate(
              () =>
                (window as unknown as { __enrichmentStartedCount?: number })
                  .__enrichmentStartedCount ?? 0,
            ),
          { timeout: 15_000 },
        )
        .toBeGreaterThanOrEqual(1);
    };

    const assertReaderPreempted = async () => {
      await expect
        .poll(() =>
          page.evaluate(
            () =>
              window.__exLibrisServices?.metadataEnrichmentScheduler?.getSnapshot()
                .pauseReasons ?? [],
          ),
        )
        .toContain("reader");
      await expect
        .poll(() =>
          page.evaluate(
            () =>
              window.__exLibrisServices?.metadataRequestController?.isPaused() ??
              false,
          ),
        )
        .toBe(true);
      await expect
        .poll(() =>
          page.evaluate(
            () =>
              (window as unknown as { __enrichmentAbortedCount?: number })
                .__enrichmentAbortedCount ?? 0,
          ),
        )
        .toBeGreaterThanOrEqual(1);

      const readerCanvas = page.getByTestId("reader-canvas");
      await expect(readerCanvas).toHaveAttribute("data-webgl-status", "ready", {
        timeout: 15_000,
      });
      await expect(readerCanvas).toHaveAttribute("data-rendered-page", "0");

      const bgWhileReading = (await readAllActiveSeries(page)).find(
        (s) => s.id === bgSeries.id,
      )!;
      expect(bgWhileReading.metadataStatus).toBe("pending");
      const reqCountA = await page.evaluate(
        () =>
          window.__exLibrisServices?.mockMetadataHttpClient?.getRequests()
            .length ?? 0,
      );
      const reqCountB = await page.evaluate(
        () =>
          window.__exLibrisServices?.mockMetadataHttpClient?.getRequests()
            .length ?? 0,
      );
      expect(reqCountB).toBe(reqCountA);
    };

    const assertReaderResumed = async () => {
      await expect
        .poll(() =>
          page.evaluate(
            () =>
              window.__exLibrisServices?.metadataEnrichmentScheduler?.getSnapshot()
                .pauseReasons ?? [],
          ),
        )
        .not.toContain("reader");
      await expect
        .poll(() =>
          page.evaluate(
            () =>
              window.__exLibrisServices?.metadataRequestController?.isPaused() ??
              true,
          ),
        )
        .toBe(false);
    };

    // D-1) TR-04 (SCR-02 -> SCR-03 /read/volume/:volumeId) -> TR-07 復帰
    await setMetadataEnrichmentAutoRun(page, true);
    await waitEnrichmentStarted();

    await page.getByTestId("series-detail-primary-read-button").click();
    await expect(page).toHaveURL(/\/read\/volume\/.+/);
    await assertReaderPreempted();

    await resetCounters();
    await page.keyboard.press("Escape");
    await expect(page).toHaveURL(new RegExp(`/series/${readerSeries.id}$`));
    await assertReaderResumed();

    // D-2) SCR-01 -> TR-02b (/read/volume/:volumeId) -> page.goBack() (popstate再開) -> page.goForward() (popstateプリエンプション) -> TR-08 復帰
    await page.getByTestId("series-detail-back-button").click();
    await expect(page).toHaveURL(/\/$/);
    await waitEnrichmentStarted();

    await quickReadFromShelfTile(
      page,
      page
        .getByTestId("shelf-book-tile")
        .filter({ hasText: "閲覧対象シリーズ" }),
    );
    await expect(page).toHaveURL(/\/read\/volume\/.+/);
    await assertReaderPreempted();

    // ブラウザ履歴 page.goBack() で SCR-01 へ復帰（resume("reader") 再開）
    await resetCounters();
    await page.goBack();
    await expect(page).toHaveURL(/\/$/);
    await assertReaderResumed();
    await waitEnrichmentStarted();

    // UI クリックを介さないブラウザ履歴 page.goForward() (popstate) で AppShell useLayoutEffect 同期 pause("reader") ＆ abort()
    await page.goForward();
    await expect(page).toHaveURL(/\/read\/volume\/.+/);
    await assertReaderPreempted();

    // TR-08 (Escape) で SCR-01 へ復帰
    await resetCounters();
    await page.keyboard.press("Escape");
    await expect(page).toHaveURL(/\/$/);
    await assertReaderResumed();

    // D-3) SCR-01 -> TR-02a (/read/local) -> TR-08 復帰後に補完完了
    await waitEnrichmentStarted();
    const localZipTransfer = await createFileDataTransfer(page, {
      name: "local-metadata-preempt.cbz",
      mimeType: "application/octet-stream",
      bytes: threePageZip,
    });
    await page
      .locator("main")
      .dispatchEvent("drop", { dataTransfer: localZipTransfer });
    await expect(page).toHaveURL(/\/read\/local$/);
    await assertReaderPreempted();

    // 再開後の遅延を解除し、TR-08 で SCR-01 へ復帰すると自動補完が再開して完了すること
    await installMockMetadataCatalog(page, {
      裏方補完シリーズ: {
        ndlXml: bgCatalogDelayed.裏方補完シリーズ!.ndlXml,
        anilistJson: bgCatalogDelayed.裏方補完シリーズ!.anilistJson,
        googleBooksJson: bgCatalogDelayed.裏方補完シリーズ!.googleBooksJson,
      },
    });

    await page.keyboard.press("Escape");
    await expect(page).toHaveURL(/\/$/);
    await assertReaderResumed();

    await expect
      .poll(
        async () =>
          (await readAllActiveSeries(page)).find((s) => s.id === bgSeries.id)
            ?.metadataStatus,
        { timeout: 15_000 },
      )
      .toBe("resolved");

    const resumedBgSeries = (await readAllActiveSeries(page)).find(
      (s) => s.id === bgSeries.id,
    )!;
    expect(resumedBgSeries.publisher).toBe("再開出版");
    expect(resumedBgSeries.knownTotalVolumes).toBe(7);
    expect(resumedBgSeries.synopsis).toBe(
      "TR-08 復帰後に再開補完されたあらすじ。",
    );

    expect(pageErrors).toEqual([]);
  });

  test("(6) キーレス Google Books 429 時の NDL/AniList 非ブロッキング resolved 保存、および一過性障害 (503 / retryable 429) 時の pending 維持・backoff 中 online 復帰自動回復", async ({
    page,
  }) => {
    const pageErrors = trackPageErrors(page);
    const baseTime = Date.parse("2026-11-28T09:00:00.000Z");

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/");
    await waitForServicesReady(page);
    await resetTestDatabase(page);

    await signInAndRegisterRoots(page, ["mock-folder-comics"]);
    await seedCleanDriveFiles(page, [
      {
        id: "gb429-vol1",
        name: "[著者K] キーレス制限作品 第01巻.cbz",
        parents: ["mock-folder-comics"],
        size: 10_000,
        md5Checksum: "md5-gb429-1",
        modifiedTime: baseTime + 1_000,
      },
    ]);

    // A) キーレス Google Books 429 (isRetryable: false) でも NDL + AniList 一致で resolved 保存され、Google Books はリトライされないこと
    await installMockMetadataCatalog(page, {
      キーレス制限作品: {
        ndlXml: buildNdlXml({
          bibId: "ndl-keyless-001",
          title: "キーレス制限作品",
          titleTranscription: "キーレスセイゲンサクヒン",
          creators: ["著者K 著"],
          publisher: "キーレス出版",
          seriesTitle: "キーレスコミックス",
        }),
        anilistJson: buildAnilistJson({
          id: 555001,
          nativeTitle: "キーレス制限作品",
          status: "FINISHED",
          volumes: 6,
          genres: ["Mystery"],
          tags: [],
          authors: ["著者K"],
        }),
        googleBooksStatus: 429,
      },
    });

    await setMetadataEnrichmentAutoRun(page, true);
    await page.getByTestId("settings-sync-incremental-button").click();
    await expect(page.getByTestId("settings-sync-status-badge")).toHaveText(
      "同期完了",
    );
    await expect(
      page.getByTestId("settings-metadata-enrichment-status-badge"),
    ).toHaveText("完了", { timeout: 15_000 });

    const keylessSeries = (await readAllActiveSeries(page)).find((s) =>
      s.title.includes("キーレス制限作品"),
    )!;
    expect(keylessSeries.metadataStatus).toBe("resolved");
    expect(keylessSeries.publisher).toBe("キーレス出版");
    expect(keylessSeries.knownTotalVolumes).toBe(6);
    expect(keylessSeries.externalIds).toEqual({
      ndlId: "ndl-keyless-001",
      anilistId: "555001",
    });

    // キーレス 429 は isRetryable: false のため Google Books へのリクエストはリトライされず 1 回のみ
    const gbRequestsForKeyless = await page.evaluate(
      () =>
        window.__exLibrisServices?.mockMetadataHttpClient
          ?.getRequests()
          .filter(
            (r) =>
              r.url.includes("googleapis.com/books/v1/volumes") &&
              decodeURIComponent(r.url).includes("キーレス制限作品"),
          ).length ?? 0,
    );
    expect(gbRequestsForKeyless).toBe(1);

    // B) 一過性障害 (NDL 503 / AniList retryable 429 / Google Books 503) 時に not_found へ汚染せず pending を維持し、
    // backoff 待機中の online 復帰 (R1-19) で即時再同期・自動回復すること
    // （A のキーレス 429 で入った 15 分非ブロッキングクールダウンは独立シナリオのため事前解除）
    await page.evaluate(() => {
      window.__exLibrisServices?.metadataRequestController?.clearCooldown(
        "google-books",
      );
    });
    await installMockMetadataCatalog(page, {
      一過性障害回復作品: {
        ndlStatus: 503,
        anilistStatus: 429,
        googleBooksStatus: 503,
      },
    });

    // phase === "backoff" 到達を購読フックで決定論的に捕捉し、その瞬間の pending 維持を検証
    await page.evaluate(() => {
      const scheduler = window.__exLibrisServices?.metadataEnrichmentScheduler;
      if (!scheduler) {
        throw new Error("metadataEnrichmentScheduler is not available");
      }
      const win = window as unknown as {
        __observedBackoff?: boolean;
        __unsubscribeBackoffObserver?: () => void;
      };
      win.__observedBackoff = false;
      win.__unsubscribeBackoffObserver?.();
      win.__unsubscribeBackoffObserver = scheduler.subscribeProgress((snap) => {
        if (snap.phase === "backoff") {
          win.__observedBackoff = true;
        }
      });
    });

    await page.evaluate((modifiedTime) => {
      window.__exLibrisServices?.mockDriveSyncClient?.upsertItem(
        {
          id: "transient-vol1",
          name: "[著者T] 一過性障害回復作品 第01巻.cbz",
          mimeType: "application/zip",
          parents: ["mock-folder-comics"],
          size: 11_000,
          md5Checksum: "md5-transient-1",
          modifiedTime,
          trashed: false,
        },
        true,
      );
    }, baseTime + 2_000);

    await page.getByTestId("settings-sync-incremental-button").click();
    await expect(page.getByTestId("settings-sync-status-badge")).toHaveText(
      "同期完了",
    );

    // 一過性障害により backoff フェーズへ入るまで待機
    await expect
      .poll(
        () =>
          page.evaluate(
            () =>
              (window as unknown as { __observedBackoff?: boolean })
                .__observedBackoff ?? false,
          ),
        { timeout: 15_000 },
      )
      .toBe(true);

    // 一過性障害時は not_found で汚染されず pending を維持していること
    const transientWhileFailed = (await readAllActiveSeries(page)).find((s) =>
      s.title.includes("一過性障害回復作品"),
    )!;
    expect(transientWhileFailed.metadataStatus).toBe("pending");

    // 正常応答へ切り替えた上で online イベント発火 -> backoff 中断＆即時自動回復 (R1-19)
    await installMockMetadataCatalog(page, {
      一過性障害回復作品: {
        ndlXml: buildNdlXml({
          bibId: "ndl-transient-001",
          title: "一過性障害回復作品",
          titleTranscription: "イッカセイショウガイカイフクサクヒン",
          creators: ["著者T 著"],
          publisher: "回復出版",
          seriesTitle: "回復レーベル",
        }),
        anilistJson: buildAnilistJson({
          id: 555002,
          nativeTitle: "一過性障害回復作品",
          status: "RELEASING",
          volumes: 9,
          genres: ["Drama"],
          tags: [],
          authors: ["著者T"],
        }),
        googleBooksJson: buildGoogleBooksJson({
          id: "gb-transient-001",
          title: "一過性障害回復作品",
          authors: ["著者T"],
          publisher: "回復出版",
          descriptionHtml: "<p>一過性障害から自動回復したあらすじ。</p>",
        }),
      },
    });

    await page.evaluate(() => {
      window.dispatchEvent(new Event("online"));
    });

    await expect
      .poll(
        async () =>
          (await readAllActiveSeries(page)).find((s) =>
            s.title.includes("一過性障害回復作品"),
          )?.metadataStatus,
        { timeout: 15_000 },
      )
      .toBe("resolved");

    const recoveredSeries = (await readAllActiveSeries(page)).find((s) =>
      s.title.includes("一過性障害回復作品"),
    )!;
    expect(recoveredSeries.publisher).toBe("回復出版");
    expect(recoveredSeries.knownTotalVolumes).toBe(9);
    expect(recoveredSeries.synopsis).toBe(
      "一過性障害から自動回復したあらすじ。",
    );
    expect(recoveredSeries.externalIds).toEqual({
      ndlId: "ndl-transient-001",
      anilistId: "555002",
      googleBooksId: "gb-transient-001",
    });

    await page.evaluate(() => {
      (
        window as unknown as { __unsubscribeBackoffObserver?: () => void }
      ).__unsubscribeBackoffObserver?.();
    });

    expect(pageErrors).toEqual([]);
  });

  test("(7) 副題付きタイトル自動補完の副題除去フォールバック（ASCII 1文字縮退抑止含む）および SCR-02 手動検索の副題除去自動再検索 (#151)", async ({
    page,
  }) => {
    test.setTimeout(60_000);
    const pageErrors = trackPageErrors(page);
    const baseTime = Date.parse("2026-12-04T09:00:00.000Z");

    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/");
    await waitForServicesReady(page);
    await resetTestDatabase(page);

    await signInAndRegisterRoots(page, ["mock-folder-comics"]);
    await seedCleanDriveFiles(page, [
      {
        id: "subfb-kingdom-vol1",
        name: "[原泰久] キングダム -KINGDOM- 第01巻.cbz",
        parents: ["mock-folder-comics"],
        size: 10_000,
        md5Checksum: "md5-subfb-kingdom-1",
        modifiedTime: baseTime + 1_000,
      },
      {
        id: "subfb-xmen-vol1",
        name: "[Stan Lee] X-MEN 第01巻.cbz",
        parents: ["mock-folder-comics"],
        size: 11_000,
        md5Checksum: "md5-subfb-xmen-1",
        modifiedTime: baseTime + 2_000,
      },
    ]);

    // まず autoRun OFF のまま Drive 同期し、初期 updatedAt を記録
    await page.getByTestId("settings-sync-incremental-button").click();
    await expect(page.getByTestId("settings-sync-status-badge")).toHaveText(
      "同期完了",
    );

    const preSeriesList = await readAllActiveSeries(page);
    expect(preSeriesList).toHaveLength(2);
    const preKingdom = preSeriesList.find(
      (s) => s.title === "キングダム -KINGDOM-",
    )!;
    const preXmen = preSeriesList.find((s) => s.title === "X-MEN")!;
    expect(preKingdom).toBeDefined();
    expect(preXmen).toBeDefined();

    // 初回副題付きクエリは 0 件、副題除去クエリ「キングダム」のみ NDL 応答を返すカタログを登録
    await installMockMetadataCatalog(page, {
      "キングダム -KINGDOM-": {},
      キングダム: {
        ndlXml: buildNdlXml({
          bibId: "ndl-kingdom-001",
          title: "キングダム",
          titleTranscription: "キングダム",
          creators: ["原, 泰久 著"],
          publisher: "集英社",
          seriesTitle: "ヤングジャンプ・コミックス",
        }),
      },
      "X-MEN": {},
    });

    await setMetadataEnrichmentAutoRun(page, true);

    // キングダムは副題除去フォールバックで resolved、X-MEN は ASCII 1 文字縮退抑止でフォールバックせず not_found へ収束
    await expect(
      page.getByTestId("settings-metadata-enrichment-status-badge"),
    ).toHaveText("該当なしあり", { timeout: 25_000 });
    await expect(
      page.getByTestId("settings-metadata-enrichment-counts"),
    ).toContainText("取得済み 1 / 2 作品");
    await expect(
      page.getByTestId("settings-metadata-enrichment-counts"),
    ).toContainText("該当なし 1 作品");

    const postAutoSeriesList = await readAllActiveSeries(page);
    const postKingdom = postAutoSeriesList.find((s) => s.id === preKingdom.id)!;
    const postXmen = postAutoSeriesList.find((s) => s.id === preXmen.id)!;

    expect(postKingdom.metadataStatus).toBe("resolved");
    expect(postKingdom.title).toBe("キングダム -KINGDOM-");
    expect(postKingdom.updatedAt).toBe(preKingdom.updatedAt);
    expect(postKingdom.titleReading).toBe("きんぐだむ");
    expect(postKingdom.publisher).toBe("集英社");
    expect(postKingdom.label).toBe("ヤングジャンプ・コミックス");
    expect(postKingdom.externalIds).toEqual({ ndlId: "ndl-kingdom-001" });

    expect(postXmen.metadataStatus).toBe("not_found");
    expect(postXmen.updatedAt).toBe(preXmen.updatedAt);

    // NDL リクエスト履歴: キングダムは初回+副題除去の2回、X-MEN は初回1回のみで "X" への縮退フォールバックが発生していないこと
    const autoNdlTitles = await page.evaluate(() =>
      (window.__exLibrisServices?.mockMetadataHttpClient?.getRequests() ?? [])
        .filter((r) => r.url.includes("ndlsearch.ndl.go.jp/api/opensearch"))
        .map((r) => new URL(r.url).searchParams.get("title") ?? ""),
    );
    expect(autoNdlTitles).toContain("キングダム -KINGDOM-");
    expect(autoNdlTitles).toContain("キングダム");
    expect(autoNdlTitles).toContain("X-MEN");
    expect(autoNdlTitles).not.toContain("X");

    // B) SCR-02 手動「書誌を再検索」モーダルでの副題除去自動再検索
    await page.getByTestId("settings-back-button").click();
    await expect(page).toHaveURL(/\/$/);
    await enterWingFromEntrance(page);
    await openDetailFromShelfTile(
      page,
      page
        .getByTestId("shelf-book-tile")
        .filter({ hasText: "キングダム -KINGDOM-" }),
    );
    await expect(page).toHaveURL(new RegExp(`/series/${preKingdom.id}$`));

    await installMockMetadataCatalog(page, {
      "進撃の巨人 -Attack on Titan-": {},
      進撃の巨人: {
        ndlXml: buildNdlXml({
          bibId: "ndl-aot-001",
          title: "進撃の巨人",
          titleTranscription: "シンゲキ ノ キョジン",
          creators: ["諫山, 創 著"],
          publisher: "講談社",
          seriesTitle: "講談社コミックス",
        }),
        googleBooksJson: buildGoogleBooksJson({
          id: "gb-aot-001",
          title: "進撃の巨人",
          authors: ["諫山創"],
          publisher: "講談社",
          descriptionHtml: "<p>巨人が支配する世界を描く物語。</p>",
        }),
      },
    });

    await page.getByTestId("series-open-metadata-search-button").click();
    await expect(page.getByTestId("metadata-search-modal")).toBeVisible();

    await page
      .getByTestId("metadata-search-title-input")
      .fill("進撃の巨人 -Attack on Titan-");
    await page.getByTestId("metadata-search-author-input").fill("諫山創");
    await page.getByTestId("metadata-search-submit-button").click();

    const candidateItem = page.getByTestId("metadata-search-candidate-item");
    await expect(candidateItem).toHaveCount(1, { timeout: 25_000 });
    await expect(candidateItem).toContainText("進撃の巨人");
    await expect(candidateItem).toContainText("NDL");
    await expect(candidateItem).toContainText("Google Books");
    await expect(candidateItem).toContainText("講談社");

    // 手動検索でも初回副題付きクエリ 0 件の後に副題除去クエリ「進撃の巨人」が発行されたことを検証
    const manualNdlTitles = await page.evaluate(() =>
      (window.__exLibrisServices?.mockMetadataHttpClient?.getRequests() ?? [])
        .filter((r) => r.url.includes("ndlsearch.ndl.go.jp/api/opensearch"))
        .map((r) => new URL(r.url).searchParams.get("title") ?? ""),
    );
    expect(manualNdlTitles).toContain("進撃の巨人 -Attack on Titan-");
    expect(manualNdlTitles).toContain("進撃の巨人");

    expect(pageErrors).toEqual([]);
  });

  test("(8) 主要プロバイダ段階的クールダウン待機・不完全resolved保護・SCR-02手動検索バイパス＆成功時解除・APIキー保存時キーレス解除・診断ログ集約＆作品名/著者名/APIキー非露出 (AC-MD-06 / AC-MD-11 / AC-MD-12 / AC-MD-16)", async ({
    context,
    page,
  }) => {
    test.setTimeout(60_000);
    const pageErrors = trackPageErrors(page);
    const baseTime = Date.parse("2026-12-31T09:00:00.000Z");
    const secretTitle = "秘匿検証コミック+特別編";
    const secretAuthor = "秘匿著者 太郎";
    const secretApiKey = "AIzaSyItBackoffSecretGuard123456";
    const encodedTitleUri = encodeURIComponent(secretTitle);
    const encodedTitleParams = new URLSearchParams({
      t: secretTitle,
    })
      .toString()
      .slice(2);
    const encodedAuthorUri = encodeURIComponent(secretAuthor);
    const encodedAuthorParams = new URLSearchParams({
      a: secretAuthor,
    })
      .toString()
      .slice(2);
    const forbiddenTokens = [
      secretTitle,
      encodedTitleUri,
      encodedTitleParams,
      secretAuthor,
      encodedAuthorUri,
      encodedAuthorParams,
      secretApiKey,
      "?title=",
      "creator=",
      "?q=",
      "key=",
    ] as const;

    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/");
    await waitForServicesReady(page);
    await resetTestDatabase(page);

    // 1. 書誌連携 ON ルートに日本語タイトル・著者名（URL エンコード対象文字含む）の作品を配置し、autoRun OFF で同期
    await signInAndRegisterRoots(page, ["mock-folder-comics"]);
    await seedCleanDriveFiles(page, [
      {
        id: "cooldown-vol1",
        name: `[${secretAuthor}] ${secretTitle} 第01巻.cbz`,
        parents: ["mock-folder-comics"],
        size: 10_000,
        md5Checksum: "md5-cooldown-1",
        modifiedTime: baseTime + 1_000,
      },
    ]);

    await page.getByTestId("settings-sync-incremental-button").click();
    await expect(page.getByTestId("settings-sync-status-badge")).toHaveText(
      "同期完了",
    );

    const preSeriesList = await readAllActiveSeries(page);
    expect(preSeriesList).toHaveLength(1);
    const preSeries = preSeriesList[0]!;
    expect(preSeries.title).toBe(secretTitle);
    expect(preSeries.authors).toEqual([secretAuthor]);
    expect(preSeries.metadataStatus).toBe("pending");

    // SCR-01 へ戻った上で、NDL: 429 + Retry-After: 120（>30s のためリクエスト内リトライなし・即 Stage 1 クールダウン突入）、
    // AniList: 一致候補、Google Books: キーレス 429（即 15 分非ブロッキングクールダウン）を設定して自動補完を起動
    await page.getByTestId("settings-back-button").click();
    await expect(page).toHaveURL(/\/$/);

    const anilistMatchedJson = buildAnilistJson({
      id: 661001,
      nativeTitle: secretTitle,
      status: "RELEASING",
      volumes: 8,
      genres: ["Action", "Fantasy"],
      tags: [],
      authors: [secretAuthor],
    });
    await installMockMetadataCatalog(page, {
      [secretTitle]: {
        ndlStatus: 429,
        ndlHeaders: { "Retry-After": "120" },
        anilistJson: anilistMatchedJson,
        googleBooksStatus: 429,
      },
    });

    await setMetadataEnrichmentAutoRun(page, true);

    // 2. スケジューラが backoff 待機へ移行し、AniList が一致していても不完全 resolved にされず pending のまま保護されること
    await expect
      .poll(
        () =>
          page.evaluate(
            () =>
              window.__exLibrisServices?.metadataEnrichmentScheduler?.getSnapshot()
                .phase,
          ),
        { timeout: 15_000 },
      )
      .toBe("backoff");

    const protectedSeries = (await readAllActiveSeries(page))[0]!;
    expect(protectedSeries.metadataStatus).toBe("pending");
    expect(protectedSeries.externalIds).toEqual({});
    expect(protectedSeries.tags).toEqual([]);
    expect(protectedSeries.updatedAt).toBe(preSeries.updatedAt);

    // NDL は Stage 1 ブロッキングクールダウン（120s）、Google Books は 15 分非ブロッキングクールダウン、AniList はクールダウンなし
    const ndlCooldown = await readProviderCooldownState(page, "ndl");
    expect(ndlCooldown.stage).toBe(1);
    expect(ndlCooldown.consecutiveFailures).toBe(1);
    expect(ndlCooldown.cooldownUntil).not.toBeNull();
    expect(ndlCooldown.remainingMs).toBeGreaterThan(60_000);
    expect(ndlCooldown.remainingMs).toBeLessThanOrEqual(120_000);
    expect(ndlCooldown.nonBlocking).toBe(false);
    expect(ndlCooldown.exhausted).toBe(false);

    const blockingSummary = await readBlockingCooldownSummary(page);
    expect(blockingSummary.hasActiveBlockingCooldown).toBe(true);
    expect(blockingSummary.blockedProviders).toEqual(["ndl"]);
    expect(blockingSummary.exhausted).toBe(false);
    expect(blockingSummary.exhaustedProviders).toEqual([]);

    const gbKeylessCooldown = await readProviderCooldownState(
      page,
      "google-books",
    );
    expect(gbKeylessCooldown.stage).toBe(1);
    expect(gbKeylessCooldown.consecutiveFailures).toBe(1);
    expect(gbKeylessCooldown.cooldownUntil).not.toBeNull();
    expect(gbKeylessCooldown.remainingMs).toBeGreaterThan(800_000);
    expect(gbKeylessCooldown.remainingMs).toBeLessThanOrEqual(900_000);
    expect(gbKeylessCooldown.nonBlocking).toBe(true);
    expect(gbKeylessCooldown.exhausted).toBe(false);

    const anilistCooldown = await readProviderCooldownState(page, "anilist");
    expect(anilistCooldown).toEqual({
      providerId: "anilist",
      consecutiveFailures: 0,
      stage: 0,
      cooldownUntil: null,
      remainingMs: 0,
      nonBlocking: false,
      exhausted: false,
    });

    // 実際に作品名・著者名の URL エンコードクエリが送信された上、リトライ連打なく各 1 回（計 3 回）で完了したこと
    const initialRequests = await page.evaluate(
      () =>
        window.__exLibrisServices?.mockMetadataHttpClient
          ?.getRequests()
          .map((r) => r.url) ?? [],
    );
    expect(initialRequests).toHaveLength(3);
    const ndlRequestUrl = initialRequests.find((url) =>
      url.includes("ndlsearch.ndl.go.jp/api/opensearch"),
    )!;
    const gbRequestUrl = initialRequests.find((url) =>
      url.includes("googleapis.com/books/v1/volumes"),
    )!;
    expect(ndlRequestUrl).toContain(`title=${encodedTitleParams}`);
    expect(ndlRequestUrl).toContain(`creator=${encodedAuthorParams}`);
    expect(gbRequestUrl).toContain("q=");

    // クールダウン待機中に syncQueue() が呼ばれても追加リクエスト・重複ログが発生せず backoff を維持すること
    await page.evaluate(async () => {
      await window.__exLibrisServices?.metadataEnrichmentScheduler?.syncQueue();
    });
    await expect
      .poll(() =>
        page.evaluate(
          () =>
            window.__exLibrisServices?.metadataEnrichmentScheduler?.getSnapshot()
              .phase,
        ),
      )
      .toBe("backoff");
    const requestCountAfterSyncInCooldown = await page.evaluate(
      () =>
        window.__exLibrisServices?.mockMetadataHttpClient?.getRequests()
          .length ?? 0,
    );
    expect(requestCountAfterSyncInCooldown).toBe(3);

    // 3. SCR-04 へ遷移し、バッジ「バックオフ待機」と DiagnosticsSection / コピー診断レポートを検証
    await page.getByTestId("header-settings-button").click();
    await expect(page).toHaveURL(/\/settings$/);
    await expect(
      page.getByTestId("settings-metadata-enrichment-status-badge"),
    ).toHaveText("バックオフ待機");
    await expect(
      page.getByTestId("settings-metadata-enrichment-counts"),
    ).toContainText("取得済み 0 / 1 作品");
    await expect(
      page.getByTestId("settings-metadata-enrichment-counts"),
    ).toContainText("待機 1 作品");

    const diagnosticsSection = page.getByTestId("diagnostics-section");
    const metadataHttpDomItems = diagnosticsSection
      .getByTestId("diagnostics-log-item")
      .filter({ hasText: "[metadata-http]" });
    await expect(metadataHttpDomItems).toHaveCount(2);
    const diagnosticsDomText = await diagnosticsSection.innerText();
    expect(diagnosticsDomText).toContain(
      "https://ndlsearch.ndl.go.jp/api/opensearch",
    );
    expect(diagnosticsDomText).toContain(
      "https://www.googleapis.com/books/v1/volumes",
    );
    assertTextFreeOfForbiddenTokens(diagnosticsDomText, forbiddenTokens);

    const reportInBackoff = await copyDiagnosticsReport(page);
    const metadataHttpLinesInBackoff = reportInBackoff
      .split("\n")
      .filter((line) => line.includes("[metadata-http]"));
    expect(metadataHttpLinesInBackoff).toHaveLength(2);
    assertMetadataHttpLinesUseOriginPathnameOnly(metadataHttpLinesInBackoff);
    assertTextFreeOfForbiddenTokens(reportInBackoff, forbiddenTokens);

    // 4. SCR-02 へ遷移し、(4a) クールダウン中の連続失敗ログ抑止 と (4b) 手動検索バイパス＆成功時クールダウン即時解除 を検証
    await page.getByTestId("settings-back-button").click();
    await expect(page).toHaveURL(/\/$/);
    await enterWingFromEntrance(page);
    await openDetailFromShelfTile(
      page,
      page.getByTestId("shelf-book-tile").filter({ hasText: secretTitle }),
    );
    await expect(page).toHaveURL(new RegExp(`/series/${preSeries.id}$`));

    await page.getByTestId("series-open-metadata-search-button").click();
    await expect(page.getByTestId("metadata-search-modal")).toBeVisible();

    // (4a) NDL が 429 (Retry-After: 120) のまま手動再検索を実行 -> バイパス試行で 2 回目失敗するがログは抑止されクールダウン維持
    await page.getByTestId("metadata-search-submit-button").click();
    const partialWarning = page.getByTestId("metadata-search-partial-warning");
    await expect(partialWarning).toBeVisible({ timeout: 15_000 });
    await expect(partialWarning).toContainText("NDL");
    await expect(partialWarning).toContainText("Google Books");
    const candidateItem = page.getByTestId("metadata-search-candidate-item");
    await expect(candidateItem).toHaveCount(1);
    await expect(candidateItem).toContainText("AniList");
    await expect(candidateItem).not.toContainText("NDL");

    const ndlCooldownAfterSecond429 = await readProviderCooldownState(
      page,
      "ndl",
    );
    expect(ndlCooldownAfterSecond429.stage).toBe(1);
    expect(ndlCooldownAfterSecond429.consecutiveFailures).toBe(2);
    expect(ndlCooldownAfterSecond429.cooldownUntil).not.toBeNull();
    expect(ndlCooldownAfterSecond429.remainingMs).toBeGreaterThan(0);

    // (4b) NDL モックを厳格一致 XML へ切り替え（Google Books はキーレス 429 を維持）して手動検索を再実行
    await installMockMetadataCatalog(page, {
      [secretTitle]: {
        ndlXml: buildNdlXml({
          bibId: "ndl-bypass-001",
          title: secretTitle,
          titleTranscription: "ヒトクケンショウコミック トクベツヘン",
          creators: [`${secretAuthor} 著`],
          publisher: "バイパス出版",
          seriesTitle: "バイパスコミックス",
        }),
        anilistJson: anilistMatchedJson,
        googleBooksStatus: 429,
      },
    });

    await page.getByTestId("metadata-search-submit-button").click();
    await expect(candidateItem).toHaveCount(1, { timeout: 15_000 });
    await expect(candidateItem).toContainText("NDL", { timeout: 15_000 });
    await expect(candidateItem).toContainText("AniList");
    await expect(candidateItem).toContainText("バイパス出版");
    await expect(candidateItem).toContainText("バイパスコミックス");
    await expect(partialWarning).toContainText("Google Books");
    await expect(partialWarning).not.toContainText("NDL");

    // 手動バイパス成功により NDL クールダウンが即時解除され、Google Books キーレス 15 分クールダウンは維持されていること
    expect(await readProviderCooldownState(page, "ndl")).toEqual({
      providerId: "ndl",
      consecutiveFailures: 0,
      stage: 0,
      cooldownUntil: null,
      remainingMs: 0,
      nonBlocking: false,
      exhausted: false,
    });
    expect(await readBlockingCooldownSummary(page)).toEqual({
      hasActiveBlockingCooldown: false,
      remainingMs: 0,
      exhausted: false,
      blockedProviders: [],
      exhaustedProviders: [],
    });

    const gbCooldownBeforeKeySave = await readProviderCooldownState(
      page,
      "google-books",
    );
    expect(gbCooldownBeforeKeySave.nonBlocking).toBe(true);
    expect(gbCooldownBeforeKeySave.stage).toBe(1);
    expect(gbCooldownBeforeKeySave.cooldownUntil).not.toBeNull();
    expect(gbCooldownBeforeKeySave.remainingMs).toBeGreaterThan(800_000);

    // 5. SCR-04 へ戻り、NDL 連続エラー集約＋復帰サマリログと、Google Books API キー保存によるキーレスクールダウン即時解除＆非露出を検証
    await page.getByTestId("close-metadata-search-button").click();
    await expect(page.getByTestId("metadata-search-modal")).toHaveCount(0);
    await page.getByTestId("series-detail-back-button").click();
    await expect(page).toHaveURL(/\/$/);
    await page.getByTestId("header-settings-button").click();
    await expect(page).toHaveURL(/\/settings$/);

    const reportAfterNdlRecovery = await copyDiagnosticsReport(page);
    const ndlHttpLines = reportAfterNdlRecovery
      .split("\n")
      .filter(
        (line) => line.includes("[metadata-http]") && line.includes("(ndl"),
      );
    const ndlWarnLines = ndlHttpLines.filter((line) => line.includes("[WARN]"));
    const ndlInfoLines = ndlHttpLines.filter((line) => line.includes("[INFO]"));
    // 2 回目の NDL 429 は抑止されたため WARN は初回クールダウン開始の 1 行のみ、復帰サマリ INFO が suppressed=1, clearedStage=1 で 1 行
    expect(ndlWarnLines).toHaveLength(1);
    expect(ndlInfoLines).toHaveLength(1);
    expect(ndlInfoLines[0]).toContain(
      "書誌 API 通信復帰 (ndl): https://ndlsearch.ndl.go.jp/api/opensearch",
    );
    expect(ndlInfoLines[0]).toContain("suppressed=1, clearedStage=1");
    assertMetadataHttpLinesUseOriginPathnameOnly(
      reportAfterNdlRecovery
        .split("\n")
        .filter((line) => line.includes("[metadata-http]")),
    );
    assertTextFreeOfForbiddenTokens(reportAfterNdlRecovery, forbiddenTokens);

    // Google Books API キー保存 -> キーレス 15 分クールダウンが即時解除され、API キーが DOM/診断ログへ一切露出しないこと
    const apiKeyInput = page.getByTestId("google-books-api-key-input");
    await apiKeyInput.fill(secretApiKey);
    await page.getByTestId("save-google-books-api-key-button").click();
    await expect(page.getByTestId("google-books-api-key-status")).toHaveText(
      "設定済み（マスク保護）",
    );
    await expect(apiKeyInput).toHaveValue("");
    await expect(page.getByTestId("metadata-settings-feedback")).toContainText(
      "保存しました",
    );

    expect(await readProviderCooldownState(page, "google-books")).toEqual({
      providerId: "google-books",
      consecutiveFailures: 0,
      stage: 0,
      cooldownUntil: null,
      remainingMs: 0,
      nonBlocking: false,
      exhausted: false,
    });

    const settingsBodyText = await page.evaluate(() => document.body.innerText);
    expect(settingsBodyText).not.toContain(secretApiKey);
    await expect(
      page.getByTestId("metadata-provider-section"),
    ).not.toContainText(secretApiKey);
    await expect(diagnosticsSection).not.toContainText(secretApiKey);

    // 保存した API キー付与リクエストがエラー終了しても、[metadata-http] 診断ログは origin+pathname のみでキー・作品名・著者名を一切露出しないこと
    await installMockMetadataCatalog(page, {
      [secretTitle]: {
        googleBooksStatus: 400,
      },
    });
    const keyedFailureCheck = await page.evaluate(
      async ({ title, author }) => {
        const services = window.__exLibrisServices;
        if (
          !services?.googleBooksMetadataClient ||
          !services.mockMetadataHttpClient
        ) {
          throw new Error("metadata services are not available");
        }
        const beforeCount =
          services.mockMetadataHttpClient.getRequests().length;
        let errorUrl = "";
        let errorMessage = "";
        try {
          await services.googleBooksMetadataClient.search({
            title,
            authors: [author],
          });
        } catch (error) {
          if (error instanceof Error) {
            errorMessage = error.message;
            errorUrl =
              "url" in error && typeof error.url === "string" ? error.url : "";
          }
        }
        const newUrls = services.mockMetadataHttpClient
          .getRequests()
          .slice(beforeCount)
          .map((req) => req.url);
        return { newUrls, errorUrl, errorMessage };
      },
      { title: secretTitle, author: secretAuthor },
    );
    expect(keyedFailureCheck.newUrls).toHaveLength(1);
    expect(keyedFailureCheck.newUrls[0]).toContain(`key=${secretApiKey}`);
    expect(keyedFailureCheck.newUrls[0]).toContain("q=");
    expect(keyedFailureCheck.errorUrl).toBe(
      "https://www.googleapis.com/books/v1/volumes",
    );
    assertTextFreeOfForbiddenTokens(
      keyedFailureCheck.errorMessage,
      forbiddenTokens,
    );

    const finalReport = await copyDiagnosticsReport(page);
    const finalMetadataHttpLines = finalReport
      .split("\n")
      .filter((line) => line.includes("[metadata-http]"));
    expect(
      finalMetadataHttpLines.some(
        (line) =>
          line.includes(
            "書誌 API リクエスト失敗 (google-books / CLIENT_ERROR): https://www.googleapis.com/books/v1/volumes",
          ) && line.includes("status=400"),
      ),
    ).toBe(true);
    assertMetadataHttpLinesUseOriginPathnameOnly(finalMetadataHttpLines);
    assertTextFreeOfForbiddenTokens(finalReport, forbiddenTokens);

    expect(pageErrors).toEqual([]);
  });

  test('(9) オフライン連動 pause("offline") / resume("offline")・オフライン時自動補完0通信＆SCR-02手動検索の即時失敗(クールダウン非汚染)・オンライン復帰自動完遂 (AC-MD-14 / AC-MD-17)', async ({
    context,
    page,
  }) => {
    test.setTimeout(60_000);
    const pageErrors = trackPageErrors(page);
    const baseTime = Date.parse("2026-12-31T09:00:00.000Z");

    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/");
    await waitForServicesReady(page);
    await resetTestDatabase(page);

    try {
      // 1. オンライン状態で書誌連携 ON ルート登録と pending 作品を同期し、正常 3 API カタログを事前登録
      await signInAndRegisterRoots(page, ["mock-folder-comics"]);
      await seedCleanDriveFiles(page, [
        {
          id: "offline-enr-vol1",
          name: "[オフライン著者] オフライン検証作品 第01巻.cbz",
          parents: ["mock-folder-comics"],
          size: 10_000,
          md5Checksum: "md5-offline-enr-1",
          modifiedTime: baseTime + 1_000,
        },
      ]);

      await page.getByTestId("settings-sync-incremental-button").click();
      await expect(page.getByTestId("settings-sync-status-badge")).toHaveText(
        "同期完了",
      );

      const preSeriesList = await readAllActiveSeries(page);
      expect(preSeriesList).toHaveLength(1);
      const preSeries = preSeriesList[0]!;
      expect(preSeries.title).toBe("オフライン検証作品");
      expect(preSeries.metadataStatus).toBe("pending");

      await installMockMetadataCatalog(page, {
        オフライン検証作品: {
          ndlXml: buildNdlXml({
            bibId: "ndl-offline-001",
            title: "オフライン検証作品",
            titleTranscription: "オフラインケンショウサクヒン",
            creators: ["オフライン著者 著"],
            publisher: "復帰出版",
            seriesTitle: "復帰コミックス",
          }),
          anilistJson: buildAnilistJson({
            id: 771001,
            nativeTitle: "オフライン検証作品",
            status: "RELEASING",
            volumes: 5,
            genres: ["Adventure"],
            tags: [],
            authors: ["オフライン著者"],
          }),
          googleBooksJson: buildGoogleBooksJson({
            id: "gb-offline-001",
            title: "オフライン検証作品",
            authors: ["オフライン著者"],
            publisher: "復帰出版",
            descriptionHtml:
              "<p>オンライン復帰後に自動補完されたあらすじ。</p>",
          }),
        },
      });

      // 2. ブラウザコンテキストをオフライン化して自動補完を有効化 -> 一時停止中（pauseReasons: ["offline"]）・外部 HTTP 0 件
      await context.setOffline(true);
      await expect
        .poll(() => page.evaluate(() => navigator.onLine))
        .toBe(false);
      await expect
        .poll(() =>
          page.evaluate(
            () =>
              window.__exLibrisServices?.metadataEnrichmentScheduler?.getSnapshot()
                .pauseReasons ?? [],
          ),
        )
        .toContain("offline");

      await setMetadataEnrichmentAutoRun(page, true);

      await expect(
        page.getByTestId("settings-metadata-enrichment-status-badge"),
      ).toHaveText("一時停止中");
      await expect(
        page.getByTestId("settings-metadata-enrichment-counts"),
      ).toContainText("取得済み 0 / 1 作品");
      await expect(
        page.getByTestId("settings-metadata-enrichment-counts"),
      ).toContainText("待機 1 作品");

      const offlineSnapshot = await page.evaluate(() =>
        window.__exLibrisServices?.metadataEnrichmentScheduler?.getSnapshot(),
      );
      expect(offlineSnapshot?.phase).toBe("paused");
      expect(offlineSnapshot?.pauseReasons).toEqual(["offline"]);

      await page.evaluate(async () => {
        await window.__exLibrisServices?.metadataEnrichmentScheduler?.syncQueue();
      });
      const requestsWhileOfflineAuto = await page.evaluate(
        () =>
          window.__exLibrisServices?.mockMetadataHttpClient?.getRequests()
            .length ?? -1,
      );
      expect(requestsWhileOfflineAuto).toBe(0);
      expect((await readAllActiveSeries(page))[0]!.metadataStatus).toBe(
        "pending",
      );

      // 3. オフライン状態のまま SCR-02 から手動再検索 -> 外部 HTTP 0 件で即時失敗し、全 3 プロバイダのクールダウンを誤計上しないこと
      await page.getByTestId("settings-back-button").click();
      await expect(page).toHaveURL(/\/$/);
      await enterWingFromEntrance(page);
      await openDetailFromShelfTile(
        page,
        page
          .getByTestId("shelf-book-tile")
          .filter({ hasText: "オフライン検証作品" }),
      );
      await expect(page).toHaveURL(new RegExp(`/series/${preSeries.id}$`));

      await page.getByTestId("series-open-metadata-search-button").click();
      await expect(page.getByTestId("metadata-search-modal")).toBeVisible();
      await page.getByTestId("metadata-search-submit-button").click();

      // 全 3 プロバイダがオフライン即 NETWORK_ERROR となるため、検索エラーアラートが即表示され候補は 0 件
      const searchError = page.getByTestId("metadata-search-error");
      await expect(searchError).toBeVisible({ timeout: 5_000 });
      await expect(searchError).toHaveAttribute("role", "alert");
      await expect(
        page.getByTestId("metadata-search-candidate-item"),
      ).toHaveCount(0);

      const requestsAfterOfflineManual = await page.evaluate(
        () =>
          window.__exLibrisServices?.mockMetadataHttpClient?.getRequests()
            .length ?? -1,
      );
      expect(requestsAfterOfflineManual).toBe(0);

      for (const providerId of ["ndl", "anilist", "google-books"] as const) {
        expect(await readProviderCooldownState(page, providerId)).toEqual({
          providerId,
          consecutiveFailures: 0,
          stage: 0,
          cooldownUntil: null,
          remainingMs: 0,
          nonBlocking: false,
          exhausted: false,
        });
      }
      expect(await readBlockingCooldownSummary(page)).toEqual({
        hasActiveBlockingCooldown: false,
        remainingMs: 0,
        exhausted: false,
        blockedProviders: [],
        exhaustedProviders: [],
      });

      // SCR-04 へ戻り、オフラインスキップログが origin+pathname のみで作品名/著者名非露出であることを確認
      await page.getByTestId("close-metadata-search-button").click();
      await expect(page.getByTestId("metadata-search-modal")).toHaveCount(0);
      await page.getByTestId("series-detail-back-button").click();
      await expect(page).toHaveURL(/\/$/);
      await page.getByTestId("header-settings-button").click();
      await expect(page).toHaveURL(/\/settings$/);
      await expect(
        page.getByTestId("settings-metadata-enrichment-status-badge"),
      ).toHaveText("一時停止中");

      const offlineReport = await copyDiagnosticsReport(page);
      const offlineMetadataHttpLines = offlineReport
        .split("\n")
        .filter((line) => line.includes("[metadata-http]"));
      expect(offlineMetadataHttpLines).toHaveLength(3);
      assertMetadataHttpLinesUseOriginPathnameOnly(offlineMetadataHttpLines);
      assertTextFreeOfForbiddenTokens(offlineReport, [
        "オフライン検証作品",
        encodeURIComponent("オフライン検証作品"),
        "オフライン著者",
        encodeURIComponent("オフライン著者"),
        "?title=",
        "creator=",
        "?q=",
      ]);

      // 4. オンライン復帰 (context.setOffline(false)) -> pause("offline") 解除＆自動補完再開で resolved / 完了へ到達
      await context.setOffline(false);
      await expect.poll(() => page.evaluate(() => navigator.onLine)).toBe(true);
      await expect
        .poll(() =>
          page.evaluate(
            () =>
              window.__exLibrisServices?.metadataEnrichmentScheduler?.getSnapshot()
                .pauseReasons ?? ["offline"],
          ),
        )
        .toEqual([]);

      await expect(
        page.getByTestId("settings-metadata-enrichment-status-badge"),
      ).toHaveText("完了", { timeout: 15_000 });
      await expect(
        page.getByTestId("settings-metadata-enrichment-counts"),
      ).toContainText("取得済み 1 / 1 作品");
      await expect(
        page.getByTestId("settings-metadata-enrichment-counts"),
      ).toContainText("待機 0 作品");

      const resolvedSeries = (await readAllActiveSeries(page))[0]!;
      expect(resolvedSeries.metadataStatus).toBe("resolved");
      expect(resolvedSeries.updatedAt).toBe(preSeries.updatedAt);
      expect(resolvedSeries.titleReading).toBe("おふらいんけんしょうさくひん");
      expect(resolvedSeries.publisher).toBe("復帰出版");
      expect(resolvedSeries.label).toBe("復帰コミックス");
      expect(resolvedSeries.tags).toEqual(["冒険"]);
      expect(resolvedSeries.knownTotalVolumes).toBe(5);
      expect(resolvedSeries.synopsis).toBe(
        "オンライン復帰後に自動補完されたあらすじ。",
      );
      expect(resolvedSeries.externalIds).toEqual({
        ndlId: "ndl-offline-001",
        anilistId: "771001",
        googleBooksId: "gb-offline-001",
      });

      const requestsAfterOnline = await page.evaluate(
        () =>
          window.__exLibrisServices?.mockMetadataHttpClient?.getRequests()
            .length ?? 0,
      );
      expect(requestsAfterOnline).toBe(3);

      expect(pageErrors).toEqual([]);
    } finally {
      await context.setOffline(false).catch(() => {});
    }
  });
});
