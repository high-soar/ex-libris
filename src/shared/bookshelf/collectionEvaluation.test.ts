import { describe, expect, it } from "vitest";
import type {
  CollectionRecord,
  ReadStatus,
  SeriesCollectionRecord,
} from "../../storage/types";
import {
  EMPTY_BOOKSHELF_FILTER_CRITERIA,
  buildSeriesSearchIndex,
  type BookshelfFilterCriteria,
  type SearchableSeriesItem,
} from "./bookshelfSearchEngine";
import {
  buildMembershipSeriesMap,
  evaluateCollectionItem,
  filterSeriesByCollectionAndCriteria,
} from "./collectionEvaluation";
import { serializeSmartFilterJson } from "./collectionFilterCodec";

function makeSearchableSeries(
  overrides: Partial<SearchableSeriesItem> & { readonly seriesId: string },
): SearchableSeriesItem {
  return {
    title: overrides.seriesId,
    titleReading: overrides.seriesId,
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

function makeCollection(
  overrides: Partial<CollectionRecord> & {
    readonly id: string;
    readonly kind: "manual" | "smart";
  },
): CollectionRecord {
  return {
    name: overrides.id,
    smartFilterJson: null,
    sortOrder: 0,
    createdAt: 1_000,
    updatedAt: 1_000,
    deletedAt: null,
    ...overrides,
  };
}

function makeMembership(
  collectionId: string,
  seriesId: string,
  deletedAt: number | null = null,
): SeriesCollectionRecord {
  return {
    id: `${collectionId}:${seriesId}`,
    collectionId,
    seriesId,
    addedAt: 1_000,
    updatedAt: 1_000,
    deletedAt,
  };
}

describe("collectionEvaluation", () => {
  it("buildMembershipSeriesMapがdeletedAt===nullの有効所属のみをcollectionId単位で集約すること (AC-BS-18)", () => {
    const map = buildMembershipSeriesMap([
      makeMembership("col-1", "s-1", null),
      makeMembership("col-1", "s-2", null),
      makeMembership("col-1", "s-3", 2_000),
      makeMembership("col-2", "s-2", null),
      makeMembership("col-3", "s-9", 3_000),
    ]);

    expect(Array.from(map.get("col-1") ?? [])).toEqual(["s-1", "s-2"]);
    expect(Array.from(map.get("col-2") ?? [])).toEqual(["s-2"]);
    expect(map.has("col-3")).toBe(false);
  });

  it("evaluateCollectionItemが手動棚・有効スマート棚・破損スマート棚・失効ルート棚を正しく評価し有効表示シリーズ数のみ算出すること (AC-BS-18, AC-BS-19, AC-BS-21)", () => {
    const items: SearchableSeriesItem[] = [
      makeSearchableSeries({
        seriesId: "s-frieren",
        title: "葬送のフリーレン",
        titleReading: "そうそうのふりーれん",
        tags: ["ファンタジー", "冒険"],
        readStatus: "reading",
        rootFolderIds: ["root-1"],
      }),
      makeSearchableSeries({
        seriesId: "s-dungeon",
        title: "ダンジョン飯",
        titleReading: "だんじょんめし",
        tags: ["ファンタジー", "グルメ"],
        readStatus: "unread",
        rootFolderIds: ["root-2"],
      }),
    ];
    const index = buildSeriesSearchIndex(items);
    // s-hidden は index に存在しない（有効巻0冊・論理削除済み等）
    const membershipMap = buildMembershipSeriesMap([
      makeMembership("col-manual", "s-frieren"),
      makeMembership("col-manual", "s-hidden"),
    ]);

    const manualCol = makeCollection({
      id: "col-manual",
      name: "お気に入り",
      kind: "manual",
    });
    expect(evaluateCollectionItem(index, manualCol, membershipMap)).toEqual({
      collection: manualCol,
      isBrokenSmartFilter: false,
      parsedCriteria: null,
      seriesCount: 1,
    });

    const emptyManualCol = makeCollection({
      id: "col-empty-manual",
      name: "空棚",
      kind: "manual",
    });
    expect(
      evaluateCollectionItem(index, emptyManualCol, membershipMap),
    ).toEqual({
      collection: emptyManualCol,
      isBrokenSmartFilter: false,
      parsedCriteria: null,
      seriesCount: 0,
    });

    const smartCriteria: BookshelfFilterCriteria = {
      query: "",
      rootFolderId: null,
      readStatus: "all",
      tags: ["ファンタジー"],
    };
    const smartCol = makeCollection({
      id: "col-smart",
      name: "ファンタジー棚",
      kind: "smart",
      smartFilterJson: serializeSmartFilterJson(smartCriteria),
    });
    expect(evaluateCollectionItem(index, smartCol, membershipMap)).toEqual({
      collection: smartCol,
      isBrokenSmartFilter: false,
      parsedCriteria: smartCriteria,
      seriesCount: 2,
    });

    // 破損スマート棚は 0 件＋isBrokenSmartFilter=true
    const brokenSmartCol = makeCollection({
      id: "col-broken",
      name: "破損棚",
      kind: "smart",
      smartFilterJson: '{"__proto__":{"polluted":true}}',
    });
    expect(
      evaluateCollectionItem(index, brokenSmartCol, membershipMap),
    ).toEqual({
      collection: brokenSmartCol,
      isBrokenSmartFilter: true,
      parsedCriteria: null,
      seriesCount: 0,
    });

    // 失効 rootFolderId を参照するスマート棚は条件を書き換えず 0 件評価
    const staleRootCriteria: BookshelfFilterCriteria = {
      query: "",
      rootFolderId: "root-deleted",
      readStatus: "all",
      tags: [],
    };
    const staleRootCol = makeCollection({
      id: "col-stale-root",
      name: "旧ルート棚",
      kind: "smart",
      smartFilterJson: serializeSmartFilterJson(staleRootCriteria),
    });
    expect(evaluateCollectionItem(index, staleRootCol, membershipMap)).toEqual({
      collection: staleRootCol,
      isBrokenSmartFilter: false,
      parsedCriteria: staleRootCriteria,
      seriesCount: 0,
    });
  });

  it("filterSeriesByCollectionAndCriteriaが未選択・手動棚・スマート棚・破損棚とappliedFilterのAND併用を正しく絞り込みソートすること (AC-BS-18, AC-BS-19, AC-BS-20, AC-BS-21)", () => {
    const items: SearchableSeriesItem[] = [
      makeSearchableSeries({
        seriesId: "s-1",
        title: "あいうえお",
        titleReading: "あいうえお",
        tags: ["ファンタジー", "冒険"],
        readStatus: "reading",
        rootFolderIds: ["root-1"],
      }),
      makeSearchableSeries({
        seriesId: "s-2",
        title: "かきくけこ",
        titleReading: "かきくけこ",
        tags: ["ファンタジー", "グルメ"],
        readStatus: "unread",
        rootFolderIds: ["root-1"],
      }),
      makeSearchableSeries({
        seriesId: "s-3",
        title: "さしすせそ",
        titleReading: "さしすせそ",
        tags: ["SF"],
        readStatus: "completed",
        rootFolderIds: ["root-2"],
      }),
    ];
    const index = buildSeriesSearchIndex(items);
    const membershipMap = buildMembershipSeriesMap([
      makeMembership("col-manual", "s-1"),
      makeMembership("col-manual", "s-2"),
    ]);

    // 未選択（すべて）
    expect(
      filterSeriesByCollectionAndCriteria(
        index,
        null,
        membershipMap,
        {
          ...EMPTY_BOOKSHELF_FILTER_CRITERIA,
          tags: ["ファンタジー"],
        },
        "titleDesc",
      ).map((item) => item.seriesId),
    ).toEqual(["s-2", "s-1"]);

    // 手動棚 × appliedFilter（AND 併用）
    const manualCol = makeCollection({
      id: "col-manual",
      kind: "manual",
    });
    expect(
      filterSeriesByCollectionAndCriteria(
        index,
        manualCol,
        membershipMap,
        {
          ...EMPTY_BOOKSHELF_FILTER_CRITERIA,
          readStatus: "unread",
        },
        "titleAsc",
      ).map((item) => item.seriesId),
    ).toEqual(["s-2"]);

    // メンバー 0 件の手動棚
    const emptyManualCol = makeCollection({
      id: "col-empty",
      kind: "manual",
    });
    expect(
      filterSeriesByCollectionAndCriteria(
        index,
        emptyManualCol,
        membershipMap,
        EMPTY_BOOKSHELF_FILTER_CRITERIA,
        "titleAsc",
      ),
    ).toEqual([]);

    // スマート棚 × appliedFilter（AND 併用）
    const smartCol = makeCollection({
      id: "col-smart",
      kind: "smart",
      smartFilterJson: serializeSmartFilterJson({
        ...EMPTY_BOOKSHELF_FILTER_CRITERIA,
        tags: ["ファンタジー"],
      }),
    });
    expect(
      filterSeriesByCollectionAndCriteria(
        index,
        smartCol,
        membershipMap,
        {
          ...EMPTY_BOOKSHELF_FILTER_CRITERIA,
          query: "あいう",
        },
        "titleAsc",
      ).map((item) => item.seriesId),
    ).toEqual(["s-1"]);

    // 破損スマート棚は即座に []
    const brokenCol = makeCollection({
      id: "col-broken",
      kind: "smart",
      smartFilterJson: "{invalid",
    });
    expect(
      filterSeriesByCollectionAndCriteria(
        index,
        brokenCol,
        membershipMap,
        EMPTY_BOOKSHELF_FILTER_CRITERIA,
        "titleAsc",
      ),
    ).toEqual([]);
  });

  it("NFR-03 回帰ベンチマーク: 500シリーズ×10巻=5,000冊規模で手動棚・スマート棚AND併用評価およびピルバー全件カウント算出が50ms未満であること (NFR-03, AC-BS-20)", () => {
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
    const statuses: readonly ReadStatus[] = ["unread", "reading", "completed"];

    const series500: SearchableSeriesItem[] = Array.from(
      { length: 500 },
      (_, i) => ({
        seriesId: `bench-col-series-${String(i).padStart(4, "0")}`,
        title: `コレクション作品 第${i + 1}シリーズ`,
        titleReading: `これくしょんさくひん ${i + 1}`,
        authors: [`著者${(i % 40) + 1}`],
        publisher: publishers[i % publishers.length]!,
        label: "テストレーベル",
        tags: [
          tagPool[i % tagPool.length]!,
          tagPool[(i + 2) % tagPool.length]!,
        ],
        readStatus: statuses[i % statuses.length]!,
        rootFolderIds: i % 2 === 0 ? ["root-1", "root-2"] : ["root-2"],
        volumeCount: 10,
        lastReadAt: i % 3 === 0 ? null : 1_700_000_000_000 + i * 1_000,
        latestVolumeAddedAt: 1_700_000_000_000 + (500 - i) * 500,
        seriesAddedAt: 1_699_000_000_000 + i * 100,
      }),
    );

    expect(series500.reduce((sum, s) => sum + s.volumeCount, 0)).toBe(5_000);
    const index = buildSeriesSearchIndex(series500);

    const memberships: SeriesCollectionRecord[] = [];
    for (let c = 0; c < 5; c += 1) {
      for (let i = c; i < 500; i += 5) {
        memberships.push(
          makeMembership(
            `manual-${c}`,
            `bench-col-series-${String(i).padStart(4, "0")}`,
          ),
        );
      }
    }
    const membershipMap = buildMembershipSeriesMap(memberships);

    const collections: CollectionRecord[] = [
      ...Array.from({ length: 5 }, (_, c) =>
        makeCollection({
          id: `manual-${c}`,
          name: `手動棚${c + 1}`,
          kind: "manual",
          sortOrder: c,
        }),
      ),
      ...Array.from({ length: 5 }, (_, c) =>
        makeCollection({
          id: `smart-${c}`,
          name: `スマート棚${c + 1}`,
          kind: "smart",
          smartFilterJson: serializeSmartFilterJson({
            query: publishers[c % publishers.length]!,
            rootFolderId: c % 2 === 0 ? "root-1" : null,
            readStatus: statuses[c % statuses.length]!,
            tags: [tagPool[c % tagPool.length]!],
          }),
          sortOrder: 5 + c,
        }),
      ),
    ];

    const appliedFilter: BookshelfFilterCriteria = {
      query: "コレクション",
      rootFolderId: "root-2",
      readStatus: "all",
      tags: ["ファンタジー"],
    };

    // 1. 手動棚 × appliedFilter AND 併用
    const manualStart = performance.now();
    const manualMatched = filterSeriesByCollectionAndCriteria(
      index,
      collections[0]!,
      membershipMap,
      appliedFilter,
      "titleAsc",
    );
    const manualMs = performance.now() - manualStart;
    expect(manualMatched.length).toBeGreaterThan(0);
    expect(manualMs).toBeLessThan(50);

    // 2. スマート棚 × appliedFilter AND 併用
    const smartStart = performance.now();
    const smartMatched = filterSeriesByCollectionAndCriteria(
      index,
      collections[5]!,
      membershipMap,
      appliedFilter,
      "lastReadDesc",
    );
    const smartMs = performance.now() - smartStart;
    expect(smartMatched.length).toBeGreaterThan(0);
    expect(smartMs).toBeLessThan(50);

    // 3. ピルバー全10件カウント算出
    const pillStart = performance.now();
    const evaluated = collections.map((collection) =>
      evaluateCollectionItem(index, collection, membershipMap),
    );
    const pillMs = performance.now() - pillStart;
    expect(evaluated).toHaveLength(10);
    expect(evaluated[0]?.seriesCount).toBe(100);
    expect(pillMs).toBeLessThan(50);

    console.info(
      `[NFR-03 Collections Benchmark] 500 series / 5,000 volumes timings (ms): ${JSON.stringify(
        {
          manualAndFilterMs: Number(manualMs.toFixed(3)),
          smartAndFilterMs: Number(smartMs.toFixed(3)),
          pillCounts10Ms: Number(pillMs.toFixed(3)),
        },
      )}`,
    );
  });
});
