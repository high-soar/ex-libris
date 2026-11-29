import { describe, expect, it } from "vitest";
import type { ReadStatus } from "../../storage/types";
import {
  buildSeriesSearchIndex,
  collectAvailableTags,
  EMPTY_BOOKSHELF_FILTER_CRITERIA,
  hasActiveBookshelfFilter,
  normalizeSearchText,
  searchAndSortSeries,
  tokenizeSearchQuery,
  type BookshelfFilterCriteria,
  type SearchableSeriesItem,
} from "./bookshelfSearchEngine";
import type { BookshelfSortOrder } from "./seriesOrdering";

function makeSearchableSeries(
  overrides: Partial<SearchableSeriesItem> & { readonly seriesId: string },
): SearchableSeriesItem {
  return {
    title: `作品 ${overrides.seriesId}`,
    titleReading: `さくひん ${overrides.seriesId}`,
    authors: [],
    publisher: "",
    label: "",
    tags: [],
    readStatus: "unread",
    rootFolderIds: ["root-1"],
    volumeCount: 1,
    lastReadAt: null,
    latestVolumeAddedAt: 1_000,
    seriesAddedAt: 1_000,
    ...overrides,
  };
}

describe("bookshelfSearchEngine (AC-BS-14, AC-BS-17, HO-14)", () => {
  it("EMPTY_BOOKSHELF_FILTER_CRITERIAとhasActiveBookshelfFilterが各条件の有効有無を正確に判定すること (AC-BS-14)", () => {
    expect(EMPTY_BOOKSHELF_FILTER_CRITERIA).toEqual({
      query: "",
      rootFolderId: null,
      readStatus: "all",
      tags: [],
    });

    expect(hasActiveBookshelfFilter(EMPTY_BOOKSHELF_FILTER_CRITERIA)).toBe(
      false,
    );
    expect(
      hasActiveBookshelfFilter({
        ...EMPTY_BOOKSHELF_FILTER_CRITERIA,
        query: "  　\t ",
      }),
    ).toBe(false);
    expect(
      hasActiveBookshelfFilter({
        ...EMPTY_BOOKSHELF_FILTER_CRITERIA,
        query: "フリーレン",
      }),
    ).toBe(true);
    expect(
      hasActiveBookshelfFilter({
        ...EMPTY_BOOKSHELF_FILTER_CRITERIA,
        rootFolderId: "root-1",
      }),
    ).toBe(true);
    expect(
      hasActiveBookshelfFilter({
        ...EMPTY_BOOKSHELF_FILTER_CRITERIA,
        readStatus: "reading",
      }),
    ).toBe(true);
    expect(
      hasActiveBookshelfFilter({
        ...EMPTY_BOOKSHELF_FILTER_CRITERIA,
        tags: ["ファンタジー"],
      }),
    ).toBe(true);
  });

  it("normalizeSearchTextとtokenizeSearchQueryがNFKC・カタカナひらがな統一・小文字化・スペース区切りを行うこと (AC-BS-14)", () => {
    expect(normalizeSearchText("　ＳＰＹ×ＦＡＭＩＬＹ　ﾏﾝｶﾞ　")).toBe(
      "spy×family まんが",
    );
    expect(normalizeSearchText("フリーレン　冒険")).toBe("ふりーれん 冒険");
    expect(normalizeSearchText("   　\t ")).toBe("");

    expect(tokenizeSearchQuery("")).toEqual([]);
    expect(tokenizeSearchQuery("  　\n\t ")).toEqual([]);
    expect(tokenizeSearchQuery("  フリーレン　小学館\tＳＦ  ")).toEqual([
      "ふりーれん",
      "小学館",
      "sf",
    ]);
  });

  it("searchAndSortSeriesがタイトル・読み・著者・出版社・レーベル・タグのスペースAND検索と構造化フィルタ・ソートを結合実行すること (AC-BS-14)", () => {
    const frieren = makeSearchableSeries({
      seriesId: "s-frieren",
      title: "葬送のフリーレン",
      titleReading: "そうそうのふりーれん",
      authors: ["山田鐘人", "アベツカサ"],
      publisher: "小学館",
      label: "少年サンデーコミックス",
      tags: ["ファンタジー", "冒険"],
      readStatus: "reading",
      rootFolderIds: ["root-1", "root-2"],
      volumeCount: 12,
      lastReadAt: 5_000,
    });
    const dungeon = makeSearchableSeries({
      seriesId: "s-dungeon",
      title: "ダンジョン飯",
      titleReading: "だんじょんめし",
      authors: ["九井諒子"],
      publisher: "KADOKAWA",
      label: "ハルタコミックス",
      tags: ["ファンタジー", "グルメ"],
      readStatus: "unread",
      rootFolderIds: ["root-1"],
      volumeCount: 14,
      lastReadAt: null,
    });
    const akira = makeSearchableSeries({
      seriesId: "s-akira",
      title: "AKIRA",
      titleReading: "あきら",
      authors: ["大友克洋"],
      publisher: "講談社",
      label: "KCデラックス",
      tags: ["SF", "アクション"],
      readStatus: "completed",
      rootFolderIds: ["root-2"],
      volumeCount: 6,
      lastReadAt: 3_000,
    });

    const index = buildSeriesSearchIndex([frieren, dungeon, akira]);

    // 条件なし -> 全件を指定ソート順で返却
    expect(
      searchAndSortSeries(
        index,
        EMPTY_BOOKSHELF_FILTER_CRITERIA,
        "titleAsc",
      ).map((item) => item.seriesId),
    ).toEqual(["s-akira", "s-frieren", "s-dungeon"]);

    // カタカナ/ひらがな/半角/全角/英字大小無視 + 複数フィールド跨ぎ AND（読み + 出版社 + 著者）
    expect(
      searchAndSortSeries(
        index,
        {
          ...EMPTY_BOOKSHELF_FILTER_CRITERIA,
          query: "ふりーれん 小学館 ｱﾍﾞﾂｶｻ",
        },
        "lastReadDesc",
      ).map((item) => item.seriesId),
    ).toEqual(["s-frieren"]);

    // レーベル名・全角英字による検索
    expect(
      searchAndSortSeries(
        index,
        {
          ...EMPTY_BOOKSHELF_FILTER_CRITERIA,
          query: "ｋｃデラックス ａｋｉｒａ",
        },
        "lastReadDesc",
      ).map((item) => item.seriesId),
    ).toEqual(["s-akira"]);

    // ルートフォルダフィルタ（複数ルート跨ぎシリーズは指定ルートに有効巻があれば一致）
    expect(
      searchAndSortSeries(
        index,
        {
          ...EMPTY_BOOKSHELF_FILTER_CRITERIA,
          rootFolderId: "root-2",
        },
        "titleAsc",
      ).map((item) => item.seriesId),
    ).toEqual(["s-akira", "s-frieren"]);

    // 読書状態フィルタ
    expect(
      searchAndSortSeries(
        index,
        {
          ...EMPTY_BOOKSHELF_FILTER_CRITERIA,
          readStatus: "unread",
        },
        "titleAsc",
      ).map((item) => item.seriesId),
    ).toEqual(["s-dungeon"]);

    // タグ複数選択 AND 結合
    expect(
      searchAndSortSeries(
        index,
        {
          ...EMPTY_BOOKSHELF_FILTER_CRITERIA,
          tags: ["ファンタジー", "冒険"],
        },
        "titleAsc",
      ).map((item) => item.seriesId),
    ).toEqual(["s-frieren"]);

    // 複合フィルタ（キーワード + ルート + 状態 + 複数タグ）で不一致時 0 件
    expect(
      searchAndSortSeries(
        index,
        {
          query: "ふぁんたじー",
          rootFolderId: "root-2",
          readStatus: "completed",
          tags: ["ファンタジー"],
        },
        "titleAsc",
      ),
    ).toEqual([]);
  });

  it("collectAvailableTagsが重複排除・空白タグ除外の上で五十音昇順のタグ一覧を返すこと (AC-BS-14)", () => {
    expect(collectAvailableTags([])).toEqual([]);

    const items = [
      makeSearchableSeries({
        seriesId: "s-1",
        tags: ["冒険", "ファンタジー", " ", ""],
      }),
      makeSearchableSeries({
        seriesId: "s-2",
        tags: ["SF", "ファンタジー", "グルメ"],
      }),
      makeSearchableSeries({
        seriesId: "s-3",
        tags: ["アクション", "SF"],
      }),
    ];

    expect(collectAvailableTags(items)).toEqual([
      "SF",
      "アクション",
      "グルメ",
      "ファンタジー",
      "冒険",
    ]);
  });

  it("HO-14 ベンチマーク: 500シリーズ×10巻=5,000冊規模で複合検索および全6軸ソートが50ms未満で完了すること (AC-BS-17, HO-14)", () => {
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
    const statuses: readonly ReadStatus[] = ["unread", "reading", "completed"];

    const series500: SearchableSeriesItem[] = Array.from(
      { length: 500 },
      (_, i) => {
        const prefix = readingPrefixes[i % readingPrefixes.length]!;
        const publisher = publishers[i % publishers.length]!;
        const label = labels[i % labels.length]!;
        const tagA = tagPool[i % tagPool.length]!;
        const tagB = tagPool[(i + 2) % tagPool.length]!;
        const rootIds =
          i % 3 === 0
            ? ["root-1", "root-2"]
            : i % 3 === 1
              ? ["root-2"]
              : ["root-3"];
        return makeSearchableSeries({
          seriesId: `bench-series-${String(i).padStart(4, "0")}`,
          title: `${prefix}テスト作品 第${i + 1}シリーズ`,
          titleReading: `${prefix}てすとさくひん ${i + 1}`,
          authors: i % 10 === 0 ? [] : [`${prefix}著者${(i % 40) + 1}`],
          publisher,
          label,
          tags: [tagA, tagB],
          readStatus: statuses[i % statuses.length]!,
          rootFolderIds: rootIds,
          volumeCount: 10, // 500 × 10 = 5,000 冊
          lastReadAt: i % 4 === 0 ? null : 1_700_000_000_000 + i * 1_000,
          latestVolumeAddedAt: 1_700_000_000_000 + (500 - i) * 500,
          seriesAddedAt: 1_699_000_000_000 + i * 100,
        });
      },
    );

    const totalVolumes = series500.reduce(
      (sum, item) => sum + item.volumeCount,
      0,
    );
    expect(totalVolumes).toBe(5_000);

    const index = buildSeriesSearchIndex(series500);

    const compositeCriteria: BookshelfFilterCriteria = {
      query: "テスト 小学館",
      rootFolderId: "root-2",
      readStatus: "reading",
      tags: ["ファンタジー", "冒険"],
    };

    // ウォームアップ（JIT 初期コンパイルの影響を除外しない最小限ではなく初回実行自体を計測しても十分高速）
    const compositeStart = performance.now();
    const compositeResult = searchAndSortSeries(
      index,
      compositeCriteria,
      "titleAsc",
    );
    const compositeMs = performance.now() - compositeStart;

    expect(compositeResult.length).toBeGreaterThan(0);
    expect(compositeMs).toBeLessThan(50);

    const sortOrders: readonly BookshelfSortOrder[] = [
      "lastReadDesc",
      "addedDesc",
      "titleAsc",
      "titleDesc",
      "authorAsc",
      "volumeCountDesc",
    ];

    const timings: Record<string, number> = {
      compositeSearchTitleAsc: Number(compositeMs.toFixed(3)),
    };

    for (const sortOrder of sortOrders) {
      const start = performance.now();
      const sorted = searchAndSortSeries(
        index,
        EMPTY_BOOKSHELF_FILTER_CRITERIA,
        sortOrder,
      );
      const elapsedMs = performance.now() - start;
      timings[sortOrder] = Number(elapsedMs.toFixed(3));
      expect(sorted).toHaveLength(500);
      expect(elapsedMs).toBeLessThan(50);
    }

    console.info(
      `[HO-14 Benchmark] 500 series / 5,000 volumes timings (ms): ${JSON.stringify(timings)}`,
    );
  });
});
