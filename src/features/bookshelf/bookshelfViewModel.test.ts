import { describe, expect, it } from "vitest";
import type {
  BookmarkRecord,
  ReadingProgressRecord,
  SeriesRecord,
  VolumeRecord,
} from "../../storage/types";
import {
  buildBookshelfSeriesItems,
  buildEntranceBookmarkItems,
  buildLibraryWingGateItems,
  buildSeriesDetailViewModel,
  compareEntranceBookmarkItems,
  computeProgressPercent,
  ENTRANCE_BOOKMARK_DEFAULT_LIMIT,
  formatByteSize,
  formatSyncTimestamp,
  isOmnibusVolume,
  resolveEntranceQuickResume,
  resolveQuickLaunchVolume,
  resolveRepresentativeVolume,
  sortBookshelfSeriesItems,
  type BookshelfRootOption,
} from "./bookshelfViewModel";

function createSeries(
  id: string,
  overrides: Partial<SeriesRecord> = {},
): SeriesRecord {
  return {
    id,
    title: `作品 ${id}`,
    titleReading: `さくひん ${id}`,
    authors: ["著者A"],
    publisher: "",
    label: "",
    tags: [],
    synopsis: "",
    publicationStatus: "unknown",
    knownTotalVolumes: null,
    externalIds: {},
    metadataStatus: "pending",
    sourceTitleKeys: [`作品 ${id}`],
    metadataLocked: false,
    representativeVolumeId: null,
    readerPresetJson: null,
    lastReadAt: null,
    addedAt: 1_000,
    updatedAt: 1_000,
    deletedAt: null,
    ...overrides,
  };
}

function createVolume(
  id: string,
  seriesId: string,
  overrides: Partial<VolumeRecord> = {},
): VolumeRecord {
  return {
    id,
    seriesId,
    volumeNumber: 1,
    volumeLabel: "第01巻",
    rawFileName: `${seriesId}_${id}.cbz`,
    driveFileId: `drive-${id}`,
    parentFolderId: "root-1",
    rootFolderId: "root-1",
    fileSize: 1024 * 500,
    md5Checksum: "md5-1",
    driveModifiedTime: 1_000,
    coverBlob: null,
    coverStatus: "pending",
    coverCropMode: "auto",
    coverPageIndex: 0,
    coverUpdatedAt: null,
    isTrashed: 0,
    addedAt: 1_000,
    updatedAt: 1_000,
    ...overrides,
  };
}

function createProgress(
  volumeId: string,
  overrides: Partial<ReadingProgressRecord> = {},
): ReadingProgressRecord {
  return {
    targetKey: `vol:${volumeId}`,
    volumeId,
    currentPageIndex: 0,
    totalPageCount: 20,
    readStatus: "reading",
    spreadPageOffset: 0,
    lastReadAt: 2_000,
    updatedAt: 2_000,
    ...overrides,
  };
}

describe("bookshelfViewModel", () => {
  it("isOmnibusVolumeが合本ラベルを判定すること (AC-SD-02)", () => {
    expect(isOmnibusVolume({ volumeLabel: "第01-05巻 合本" })).toBe(true);
    expect(isOmnibusVolume({ volumeLabel: "第01巻" })).toBe(false);
    expect(isOmnibusVolume({ volumeLabel: "単巻" })).toBe(false);
  });

  it("resolveRepresentativeVolumeがrepresentativeVolumeId優先・不在時は先頭巻・空配列時はnullを返すこと (AC-BS-12)", () => {
    const v1 = createVolume("v1", "s1", { volumeNumber: 1 });
    const v2 = createVolume("v2", "s1", { volumeNumber: 2 });

    expect(
      resolveRepresentativeVolume({ representativeVolumeId: null }, []),
    ).toBeNull();
    expect(
      resolveRepresentativeVolume({ representativeVolumeId: "v2" }, [v1, v2]),
    ).toBe(v2);
    expect(
      resolveRepresentativeVolume({ representativeVolumeId: "v-missing" }, [
        v1,
        v2,
      ]),
    ).toBe(v1);
    expect(
      resolveRepresentativeVolume({ representativeVolumeId: null }, [v1, v2]),
    ).toBe(v1);
  });

  it("resolveQuickLaunchVolumeが①最新reading(同値先頭)→②最小未読了(0冊/1冊以上)→③全読了先頭巻を決定論的に選ぶこと (AC-BS-11, AC-SD-03)", () => {
    const v1 = createVolume("v1", "s1", {
      volumeNumber: 1,
      volumeLabel: "第01巻",
    });
    const v2 = createVolume("v2", "s1", {
      volumeNumber: 2,
      volumeLabel: "第02巻",
    });
    const v3 = createVolume("v3", "s1", {
      volumeNumber: 3,
      volumeLabel: "第03巻",
    });

    // 空配列は null
    expect(resolveQuickLaunchVolume([], new Map())).toBeNull();

    // 全未読（進捗なし / unread） -> 先頭巻「読む」「読み始める」
    const allUnread = resolveQuickLaunchVolume(
      [v1, v2],
      new Map([["v1", createProgress("v1", { readStatus: "unread" })]]),
    );
    expect(allUnread).toEqual({
      volume: v1,
      kind: "start",
      bookshelfLabel: "読む (第01巻)",
      seriesDetailLabel: "読み始める（第01巻）",
    });

    // 1巻読了・2巻未読 -> 「次を読む」
    const nextUnread = resolveQuickLaunchVolume(
      [v1, v2, v3],
      new Map([["v1", createProgress("v1", { readStatus: "completed" })]]),
    );
    expect(nextUnread).toEqual({
      volume: v2,
      kind: "next",
      bookshelfLabel: "次を読む (第02巻)",
      seriesDetailLabel: "次を読む（第02巻）",
    });

    // 複数 reading -> lastReadAt 最大の巻を選択
    const latestReading = resolveQuickLaunchVolume(
      [v1, v2, v3],
      new Map([
        [
          "v1",
          createProgress("v1", { readStatus: "reading", lastReadAt: 5_000 }),
        ],
        [
          "v2",
          createProgress("v2", { readStatus: "reading", lastReadAt: 9_000 }),
        ],
      ]),
    );
    expect(latestReading).toEqual({
      volume: v2,
      kind: "continue",
      bookshelfLabel: "続きを読む (第02巻)",
      seriesDetailLabel: "続きを読む（第02巻）",
    });

    // 複数 reading の lastReadAt 同値時は巻順先頭を優先
    const tiedReading = resolveQuickLaunchVolume(
      [v1, v2],
      new Map([
        [
          "v1",
          createProgress("v1", { readStatus: "reading", lastReadAt: 7_000 }),
        ],
        [
          "v2",
          createProgress("v2", { readStatus: "reading", lastReadAt: 7_000 }),
        ],
      ]),
    );
    expect(tiedReading?.volume).toBe(v1);

    // 全巻 completed -> 先頭巻「最初から読む」
    const allCompleted = resolveQuickLaunchVolume(
      [v1, v2],
      new Map([
        ["v1", createProgress("v1", { readStatus: "completed" })],
        ["v2", createProgress("v2", { readStatus: "completed" })],
      ]),
    );
    expect(allCompleted).toEqual({
      volume: v1,
      kind: "reread",
      bookshelfLabel: "最初から読む",
      seriesDetailLabel: "最初から読む（第01巻）",
    });
  });

  it("computeProgressPercentがcompleted時100%、それ以外は0〜100%へ丸めて返すこと", () => {
    expect(
      computeProgressPercent({
        readStatus: "completed",
        currentPageIndex: 0,
        totalPageCount: 10,
      }),
    ).toBe(100);
    expect(
      computeProgressPercent({
        readStatus: "reading",
        currentPageIndex: 4,
        totalPageCount: 20,
      }),
    ).toBe(25);
    expect(
      computeProgressPercent({
        readStatus: "reading",
        currentPageIndex: 19,
        totalPageCount: 20,
      }),
    ).toBe(100);
  });

  it("buildBookshelfSeriesItemsがTombstone・空シリーズ・ゴミ箱巻を除外し、シリーズ状態・代表表紙・クイック起動を集約すること (AC-BS-09, AC-BS-11)", () => {
    const activeUnread = createSeries("s-unread", {
      title: "未読作品",
      titleReading: "みどくさくひん",
      publisher: "小学館",
      label: "サンデー",
      tags: ["ファンタジー", "冒険"],
      addedAt: 1_000,
    });
    const activeReading = createSeries("s-reading", {
      title: "読書中作品",
      titleReading: "どくしょちゅう",
      publisher: "講談社",
      label: "KC",
      tags: ["SF"],
      representativeVolumeId: "v-r2",
      lastReadAt: 8_000,
      addedAt: 2_000,
    });
    const activeCompleted = createSeries("s-done", {
      title: "読了作品",
      titleReading: "どくりょう",
      lastReadAt: 9_000,
      addedAt: 3_000,
    });
    const activeInProgressOnly = createSeries("s-in-progress", {
      title: "途中読書作品",
      titleReading: "とちゅう",
      lastReadAt: 7_500,
      addedAt: 2_800,
    });
    const emptySeries = createSeries("s-empty");
    const tombstonedSeries = createSeries("s-deleted", { deletedAt: 5_000 });

    const visibleVolumes: VolumeRecord[] = [
      createVolume("v-u1", "s-unread", {
        volumeNumber: 1,
        volumeLabel: "第01巻",
        rootFolderId: "root-1",
        addedAt: 1_500,
      }),
      // 意図的に逆順・複数ルート跨ぎで渡して内部ソートと重複排除を検証
      createVolume("v-r2", "s-reading", {
        volumeNumber: 2,
        volumeLabel: "第02巻",
        rootFolderId: "root-2",
        addedAt: 2_500,
      }),
      createVolume("v-r1", "s-reading", {
        volumeNumber: 1,
        volumeLabel: "第01巻",
        rootFolderId: "root-1",
        addedAt: 2_100,
      }),
      createVolume("v-r3", "s-reading", {
        volumeNumber: 3,
        volumeLabel: "第03巻",
        rootFolderId: "root-1",
        addedAt: 2_200,
      }),
      createVolume("v-trashed", "s-unread", {
        volumeNumber: 2,
        rootFolderId: "root-trashed",
        isTrashed: 1,
      }),
      createVolume("v-d1", "s-done", {
        volumeNumber: 1,
        volumeLabel: "単巻",
        rootFolderId: "root-1",
        addedAt: 3_100,
      }),
      createVolume("v-p1", "s-in-progress", {
        volumeNumber: 1,
        volumeLabel: "第01巻",
        rootFolderId: "root-1",
        addedAt: 2_900,
      }),
      createVolume("v-del1", "s-deleted", {
        volumeNumber: 1,
      }),
    ];

    const progress = new Map<string, ReadingProgressRecord>([
      ["v-r1", createProgress("v-r1", { readStatus: "completed" })],
      ["v-d1", createProgress("v-d1", { readStatus: "completed" })],
      [
        "v-p1",
        createProgress("v-p1", {
          readStatus: "reading",
          currentPageIndex: 4,
          totalPageCount: 20,
        }),
      ],
    ]);

    const items = buildBookshelfSeriesItems({
      seriesList: [
        activeUnread,
        activeReading,
        activeCompleted,
        activeInProgressOnly,
        emptySeries,
        tombstonedSeries,
      ],
      visibleVolumes,
      progressByVolumeId: progress,
    });

    expect(items.map((item) => item.seriesId)).toEqual([
      "s-unread",
      "s-reading",
      "s-done",
      "s-in-progress",
    ]);

    expect(items[0]).toMatchObject({
      seriesId: "s-unread",
      publisher: "小学館",
      label: "サンデー",
      tags: ["ファンタジー", "冒険"],
      rootFolderIds: ["root-1"],
      volumeCount: 1,
      completedCount: 0,
      readStatus: "unread",
      latestVolumeAddedAt: 1_500,
      quickLaunchVolumeId: "v-u1",
      quickLaunchKind: "start",
      quickLaunchProgressPercent: null,
      quickLaunchLabel: "読む (第01巻)",
      volumeCountByRootFolderId: { "root-1": 1 },
    });
    expect(items[0]?.quickLaunchVolume.id).toBe("v-u1");

    expect(items[1]).toMatchObject({
      seriesId: "s-reading",
      publisher: "講談社",
      label: "KC",
      tags: ["SF"],
      rootFolderIds: ["root-1", "root-2"],
      volumeCount: 3,
      completedCount: 1,
      readStatus: "reading",
      latestVolumeAddedAt: 2_500,
      quickLaunchVolumeId: "v-r2",
      quickLaunchKind: "next",
      quickLaunchProgressPercent: null,
      quickLaunchLabel: "次を読む (第02巻)",
      volumeCountByRootFolderId: { "root-1": 2, "root-2": 1 },
    });
    expect(items[1]?.representativeVolume.id).toBe("v-r2");
    expect(items[1]?.quickLaunchVolume.id).toBe("v-r2");

    expect(items[2]).toMatchObject({
      seriesId: "s-done",
      publisher: "",
      label: "",
      tags: [],
      rootFolderIds: ["root-1"],
      volumeCount: 1,
      completedCount: 1,
      readStatus: "completed",
      quickLaunchVolumeId: "v-d1",
      quickLaunchKind: "reread",
      quickLaunchProgressPercent: null,
      quickLaunchLabel: "最初から読む",
      volumeCountByRootFolderId: { "root-1": 1 },
    });
    expect(items[2]?.quickLaunchVolume.id).toBe("v-d1");

    expect(items[3]).toMatchObject({
      seriesId: "s-in-progress",
      rootFolderIds: ["root-1"],
      volumeCount: 1,
      completedCount: 0,
      readStatus: "reading",
      quickLaunchVolumeId: "v-p1",
      quickLaunchKind: "continue",
      quickLaunchProgressPercent: 25,
      quickLaunchLabel: "続きを読む (第01巻)",
      volumeCountByRootFolderId: { "root-1": 1 },
    });
    expect(items[3]?.quickLaunchVolume.id).toBe("v-p1");

    // continue でも totalPageCount <= 0 の場合は quickLaunchProgressPercent を null にフォールバックすること
    const zeroTotalItems = buildBookshelfSeriesItems({
      seriesList: [activeInProgressOnly],
      visibleVolumes: [
        createVolume("v-p1", "s-in-progress", {
          volumeNumber: 1,
          volumeLabel: "第01巻",
          rootFolderId: "root-1",
        }),
      ],
      progressByVolumeId: new Map([
        [
          "v-p1",
          createProgress("v-p1", {
            readStatus: "reading",
            currentPageIndex: 0,
            totalPageCount: 0,
          }),
        ],
      ]),
    });
    expect(zeroTotalItems[0]?.quickLaunchKind).toBe("continue");
    expect(zeroTotalItems[0]?.quickLaunchProgressPercent).toBeNull();
  });

  it("sortBookshelfSeriesItemsが6軸すべてで入力配列を破壊せず決定論的タイブレーク付きでソートすること (AC-BS-10)", () => {
    const vBase = createVolume("v0", "s0");
    const makeItem = (
      id: string,
      overrides: Partial<
        ReturnType<typeof buildBookshelfSeriesItems>[number]
      > = {},
    ) => ({
      seriesId: id,
      title: `作品${id}`,
      titleReading: `さくひん${id}`,
      authors: [],
      publisher: "",
      label: "",
      tags: [],
      rootFolderIds: ["root-1"],
      volumeCount: 1,
      completedCount: 0,
      readStatus: "unread" as const,
      lastReadAt: null,
      latestVolumeAddedAt: 1_000,
      seriesAddedAt: 1_000,
      representativeVolume: vBase,
      quickLaunchVolume: vBase,
      quickLaunchVolumeId: "v0",
      quickLaunchKind: "start" as const,
      quickLaunchProgressPercent: null,
      quickLaunchLabel: "読む (第01巻)",
      volumeCountByRootFolderId: { "root-1": 1 },
      ...overrides,
    });

    const a = makeItem("s-a", {
      title: "Bタイトル",
      titleReading: "あ",
      authors: ["さとう"],
      volumeCount: 2,
      lastReadAt: 5_000,
      latestVolumeAddedAt: 1_000,
      seriesAddedAt: 1_000,
    });
    const b = makeItem("s-b", {
      title: "Aタイトル",
      titleReading: "あ",
      authors: ["あだち"],
      volumeCount: 5,
      lastReadAt: 9_000,
      latestVolumeAddedAt: 2_000,
      seriesAddedAt: 1_500,
    });
    const c = makeItem("s-c", {
      title: "Cタイトル",
      titleReading: "い",
      authors: [],
      volumeCount: 5,
      lastReadAt: null,
      latestVolumeAddedAt: 4_000,
      seriesAddedAt: 1_000,
    });
    const d = makeItem("s-d", {
      title: "Dタイトル",
      titleReading: "い",
      authors: ["かとう"],
      volumeCount: 2,
      lastReadAt: null,
      latestVolumeAddedAt: 4_000,
      seriesAddedAt: 3_000,
    });
    const e1 = makeItem("s-e2", {
      title: "同タイトル",
      titleReading: "う",
      authors: [],
      volumeCount: 1,
      lastReadAt: 5_000,
      latestVolumeAddedAt: 1_000,
      seriesAddedAt: 1_000,
    });
    const e2 = makeItem("s-e1", {
      title: "同タイトル",
      titleReading: "う",
      authors: [],
      volumeCount: 1,
      lastReadAt: 5_000,
      latestVolumeAddedAt: 1_000,
      seriesAddedAt: 1_000,
    });

    const input = [a, b, c, d, e1, e2];

    // 1. lastReadDesc: lastReadAt 非null降順 -> 同値時は addedDesc -> title -> id、null は末尾で addedDesc
    expect(
      sortBookshelfSeriesItems(input, "lastReadDesc").map((i) => i.seriesId),
    ).toEqual(["s-b", "s-a", "s-e1", "s-e2", "s-d", "s-c"]);

    // 2. addedDesc: latestVolumeAddedAt 降順 -> seriesAddedAt 降順 -> titleReading -> title -> id
    expect(
      sortBookshelfSeriesItems(input, "addedDesc").map((i) => i.seriesId),
    ).toEqual(["s-d", "s-c", "s-b", "s-a", "s-e1", "s-e2"]);

    // 3. titleAsc: titleReading 昇順 -> title 昇順 -> seriesId 昇順
    expect(
      sortBookshelfSeriesItems(input, "titleAsc").map((i) => i.seriesId),
    ).toEqual(["s-b", "s-a", "s-c", "s-d", "s-e1", "s-e2"]);

    // 4. titleDesc: titleReading 降順 -> title 降順 -> seriesId 昇順
    expect(
      sortBookshelfSeriesItems(input, "titleDesc").map((i) => i.seriesId),
    ).toEqual(["s-e1", "s-e2", "s-d", "s-c", "s-a", "s-b"]);

    // 5. authorAsc: 先頭非空著者昇順（未設定は末尾）-> titleAsc
    expect(
      sortBookshelfSeriesItems(input, "authorAsc").map((i) => i.seriesId),
    ).toEqual(["s-b", "s-d", "s-a", "s-c", "s-e1", "s-e2"]);

    // 6. volumeCountDesc: volumeCount 降順 -> titleReading -> title -> id
    expect(
      sortBookshelfSeriesItems(input, "volumeCountDesc").map((i) => i.seriesId),
    ).toEqual(["s-b", "s-c", "s-a", "s-d", "s-e1", "s-e2"]);

    // 入力配列が破壊されていないこと
    expect(input.map((i) => i.seriesId)).toEqual([
      "s-a",
      "s-b",
      "s-c",
      "s-d",
      "s-e2",
      "s-e1",
    ]);
  });

  it("buildSeriesDetailViewModelがTombstone・無効ルート・ゴミ箱巻を除外し、巻詳細とクイック起動を構築すること (AC-SD-01, AC-SD-02, AC-SD-04)", () => {
    const series = createSeries("s1", {
      title: "テスト作品",
      representativeVolumeId: "v2",
    });
    const enabledRoots = new Set(["root-1"]);

    // 1. series が null または deletedAt !== null (Tombstone) -> null
    expect(
      buildSeriesDetailViewModel({
        series: null,
        volumes: [],
        enabledRootIds: enabledRoots,
        progressByVolumeId: new Map(),
      }),
    ).toBeNull();
    expect(
      buildSeriesDetailViewModel({
        series: createSeries("s1", { deletedAt: 1_234 }),
        volumes: [createVolume("v1", "s1")],
        enabledRootIds: enabledRoots,
        progressByVolumeId: new Map(),
      }),
    ).toBeNull();

    // 2. 有効巻 0 件（ゴミ箱・無効ルート・他シリーズのみ）-> null
    expect(
      buildSeriesDetailViewModel({
        series,
        volumes: [
          createVolume("v-trashed", "s1", { isTrashed: 1 }),
          createVolume("v-disabled", "s1", { rootFolderId: "root-disabled" }),
          createVolume("v-other", "s-other"),
        ],
        enabledRootIds: enabledRoots,
        progressByVolumeId: new Map(),
      }),
    ).toBeNull();

    // 3. 正常構築（合本判定・ファイルサイズ・進捗・ソート順）
    const v2 = createVolume("v2", "s1", {
      volumeNumber: 1,
      volumeLabel: "第01-03巻 合本",
      fileSize: 1024 * 1024 * 12,
    });
    const v1 = createVolume("v1", "s1", {
      volumeNumber: 1,
      volumeLabel: "第01巻",
      fileSize: 2048,
    });
    const v3 = createVolume("v3", "s1", {
      volumeNumber: 2,
      volumeLabel: "第02巻",
      fileSize: 4096,
    });
    const progress = new Map<string, ReadingProgressRecord>([
      [
        "v1",
        createProgress("v1", {
          currentPageIndex: 9,
          totalPageCount: 20,
          readStatus: "reading",
        }),
      ],
      [
        "v3",
        createProgress("v3", {
          currentPageIndex: 19,
          totalPageCount: 20,
          readStatus: "completed",
        }),
      ],
    ]);

    const vm = buildSeriesDetailViewModel({
      series,
      volumes: [v3, v2, v1],
      enabledRootIds: enabledRoots,
      progressByVolumeId: progress,
    });

    expect(vm).not.toBeNull();
    expect(vm?.series).toBe(series);
    expect(vm?.representativeVolume).toBe(v2);
    expect(vm?.volumeCount).toBe(3);
    expect(vm?.completedCount).toBe(1);
    expect(vm?.quickLaunch).toEqual({
      volume: v1,
      kind: "continue",
      bookshelfLabel: "続きを読む (第01巻)",
      seriesDetailLabel: "続きを読む（第01巻）",
    });
    expect(vm?.volumes).toHaveLength(3);
    expect(vm?.volumes[0]).toMatchObject({
      volume: v1,
      isOmnibus: false,
      fileSizeLabel: "2.0 KB",
      readStatus: "reading",
      progressPercent: 50,
    });
    expect(vm?.volumes[1]).toMatchObject({
      volume: v2,
      isOmnibus: true,
      fileSizeLabel: "12.0 MB",
      readStatus: "unread",
      progress: null,
      progressPercent: null,
    });
    expect(vm?.volumes[2]).toMatchObject({
      volume: v3,
      isOmnibus: false,
      fileSizeLabel: "4.0 KB",
      readStatus: "completed",
      progressPercent: 100,
    });
  });

  it("formatSyncTimestampがAsia/Tokyo固定および指定タイムゾーンでYYYY/MM/DD HH:mm形式へ決定論的に整形すること", () => {
    // 2026-11-25T15:00:00.000Z === 2026-11-26 00:00 Asia/Tokyo (00:00 境界テスト)
    const midnightJst = Date.UTC(2026, 10, 25, 15, 0, 0);
    expect(formatSyncTimestamp(midnightJst)).toBe("2026/11/26 00:00");
    expect(formatSyncTimestamp(midnightJst, "UTC")).toBe("2026/11/25 15:00");

    // 2026-01-02T03:04:00.000Z === 2026-01-02 12:04 Asia/Tokyo
    const daytimeJst = Date.UTC(2026, 0, 2, 3, 4, 0);
    expect(formatSyncTimestamp(daytimeJst)).toBe("2026/01/02 12:04");
  });

  it("formatByteSizeがB/KB/MB/GBおよび非正・非有限値を人間可読形式へ整形すること", () => {
    expect(formatByteSize(-5)).toBe("0 B");
    expect(formatByteSize(Number.NaN)).toBe("0 B");
    expect(formatByteSize(0)).toBe("0 B");
    expect(formatByteSize(512)).toBe("512 B");
    expect(formatByteSize(1024)).toBe("1.0 KB");
    expect(formatByteSize(1024 * 1024 * 2.5)).toBe("2.5 MB");
    expect(formatByteSize(1024 * 1024 * 1024 * 1.25)).toBe("1.3 GB");
  });

  it("resolveEntranceQuickResumeが最新閲覧シリーズからcontinue/nextを決定論的に選出し、未読のみ・全読了済み時はnullを返すこと (AC-BS-23)", () => {
    const activeRoots: readonly BookshelfRootOption[] = [
      {
        folderId: "root-manga",
        folderName: "Comics",
        displayName: "マンガ館",
        resolvedName: "マンガ館",
        iconPreset: "manga",
        themePreset: "amber",
      },
      {
        folderId: "root-novel",
        folderName: "Novels",
        displayName: null,
        resolvedName: "Novels",
        iconPreset: "novel",
        themePreset: "emerald",
      },
    ];

    // 空配列 → null
    expect(resolveEntranceQuickResume([], activeRoots)).toBeNull();

    // 全シリーズ未読（lastReadAt === null）→ null
    const unreadItems = buildBookshelfSeriesItems({
      seriesList: [createSeries("s-unread", { lastReadAt: null })],
      visibleVolumes: [
        createVolume("v-u1", "s-unread", { rootFolderId: "root-manga" }),
      ],
      progressByVolumeId: new Map(),
    });
    expect(resolveEntranceQuickResume(unreadItems, activeRoots)).toBeNull();

    // 全閲覧済みシリーズが全巻読了済み（reread）または start → null
    const completedItems = buildBookshelfSeriesItems({
      seriesList: [
        createSeries("s-done", { lastReadAt: 9_000 }),
        createSeries("s-start-with-read", { lastReadAt: 8_000 }),
      ],
      visibleVolumes: [
        createVolume("v-d1", "s-done", { rootFolderId: "root-manga" }),
        createVolume("v-s1", "s-start-with-read", {
          rootFolderId: "root-manga",
        }),
      ],
      progressByVolumeId: new Map([
        [
          "v-d1",
          createProgress("v-d1", {
            readStatus: "completed",
            lastReadAt: 9_000,
          }),
        ],
      ]),
    });
    expect(resolveEntranceQuickResume(completedItems, activeRoots)).toBeNull();

    // 最新が reread でも次点の continue を選出し、複数ルート跨ぎ時は quickLaunchVolume.rootFolderId の館名を使う
    const sDone = createSeries("s-done", {
      title: "完結作品",
      titleReading: "かんけつ",
      lastReadAt: 10_000,
    });
    const sContinue = createSeries("s-continue", {
      title: "読書中作品",
      titleReading: "どくしょちゅう",
      lastReadAt: 8_000,
    });
    const sNext = createSeries("s-next", {
      title: "次巻作品",
      titleReading: "じかん",
      lastReadAt: 7_000,
    });
    const vDone1 = createVolume("v-done-1", "s-done", {
      rootFolderId: "root-manga",
    });
    const vCont1 = createVolume("v-cont-1", "s-continue", {
      volumeNumber: 1,
      volumeLabel: "第01巻",
      rootFolderId: "root-manga",
    });
    const vCont2 = createVolume("v-cont-2", "s-continue", {
      volumeNumber: 2,
      volumeLabel: "第02巻",
      rootFolderId: "root-novel",
    });
    const vNext1 = createVolume("v-next-1", "s-next", {
      volumeNumber: 1,
      volumeLabel: "第01巻",
      rootFolderId: "root-manga",
    });
    const vNext2 = createVolume("v-next-2", "s-next", {
      volumeNumber: 2,
      volumeLabel: "第02巻",
      rootFolderId: "root-manga",
    });

    const mixedItems = buildBookshelfSeriesItems({
      seriesList: [sNext, sDone, sContinue],
      visibleVolumes: [vDone1, vCont1, vCont2, vNext1, vNext2],
      progressByVolumeId: new Map([
        ["v-done-1", createProgress("v-done-1", { readStatus: "completed" })],
        ["v-cont-1", createProgress("v-cont-1", { readStatus: "completed" })],
        [
          "v-cont-2",
          createProgress("v-cont-2", {
            readStatus: "reading",
            currentPageIndex: 11,
            totalPageCount: 24,
            lastReadAt: 8_000,
          }),
        ],
        ["v-next-1", createProgress("v-next-1", { readStatus: "completed" })],
      ]),
    });

    expect(resolveEntranceQuickResume(mixedItems, activeRoots)).toEqual({
      seriesId: "s-continue",
      seriesTitle: "読書中作品",
      volume: vCont2,
      kind: "continue",
      progressPercent: 50,
      wingName: "Novels",
    });

    // next 種別の場合は progressPercent が null、かつ lastReadAt 同値時は titleAsc タイブレーク
    const sTieB = createSeries("s-tie-b", {
      title: "B作品",
      titleReading: "い",
      lastReadAt: 9_000,
    });
    const sTieA = createSeries("s-tie-a", {
      title: "A作品",
      titleReading: "あ",
      lastReadAt: 9_000,
    });
    const vTieB1 = createVolume("v-tb-1", "s-tie-b", {
      volumeNumber: 1,
      rootFolderId: "root-manga",
    });
    const vTieB2 = createVolume("v-tb-2", "s-tie-b", {
      volumeNumber: 2,
      rootFolderId: "root-manga",
    });
    const vTieA1 = createVolume("v-ta-1", "s-tie-a", {
      volumeNumber: 1,
      rootFolderId: "root-manga",
    });
    const vTieA2 = createVolume("v-ta-2", "s-tie-a", {
      volumeNumber: 2,
      volumeLabel: "第02巻",
      rootFolderId: "root-manga",
    });
    const tiedItems = buildBookshelfSeriesItems({
      seriesList: [sTieB, sTieA],
      visibleVolumes: [vTieB1, vTieB2, vTieA1, vTieA2],
      progressByVolumeId: new Map([
        ["v-tb-1", createProgress("v-tb-1", { readStatus: "completed" })],
        ["v-ta-1", createProgress("v-ta-1", { readStatus: "completed" })],
      ]),
    });
    expect(resolveEntranceQuickResume(tiedItems, activeRoots)).toEqual({
      seriesId: "s-tie-a",
      seriesTitle: "A作品",
      volume: vTieA2,
      kind: "next",
      progressPercent: null,
      wingName: "マンガ館",
    });

    // activeRoots に一致する館が見つからない場合は quickLaunchVolume.rootFolderId へフォールバック
    expect(resolveEntranceQuickResume(tiedItems, [])).toEqual({
      seriesId: "s-tie-a",
      seriesTitle: "A作品",
      volume: vTieA2,
      kind: "next",
      progressPercent: null,
      wingName: "root-manga",
    });
  });

  it("buildLibraryWingGateItemsがactiveRoots順を維持して0冊ルート含む館別集計とlastReadDesc上位3冊プレビューを生成すること (AC-BS-22)", () => {
    const activeRoots: readonly BookshelfRootOption[] = [
      {
        folderId: "root-manga",
        folderName: "Comics",
        displayName: "マンガ館",
        resolvedName: "マンガ館",
        iconPreset: "manga",
        themePreset: "amber",
      },
      {
        folderId: "root-empty",
        folderName: "Artbooks",
        displayName: "画集館",
        resolvedName: "画集館",
        iconPreset: "art",
        themePreset: "rose",
      },
      {
        folderId: "root-novel",
        folderName: "Novels",
        displayName: null,
        resolvedName: "Novels",
        iconPreset: "novel",
        themePreset: "emerald",
      },
    ];

    expect(buildLibraryWingGateItems([], [])).toEqual([]);

    const s1 = createSeries("s1", {
      title: "作品1",
      titleReading: "さくひん1",
      lastReadAt: 5_000,
    });
    const s2 = createSeries("s2", {
      title: "作品2",
      titleReading: "さくひん2",
      lastReadAt: 9_000,
    });
    const s3 = createSeries("s3", {
      title: "作品3",
      titleReading: "さくひん3",
      lastReadAt: null,
      addedAt: 4_000,
    });
    const s4 = createSeries("s4", {
      title: "作品4",
      titleReading: "さくひん4",
      lastReadAt: 7_000,
    });

    const v1a = createVolume("v1a", "s1", {
      volumeNumber: 1,
      rootFolderId: "root-manga",
    });
    const v1b = createVolume("v1b", "s1", {
      volumeNumber: 2,
      rootFolderId: "root-novel",
    });
    const v2 = createVolume("v2", "s2", {
      volumeNumber: 1,
      rootFolderId: "root-manga",
    });
    const v3 = createVolume("v3", "s3", {
      volumeNumber: 1,
      rootFolderId: "root-manga",
      addedAt: 4_500,
    });
    const v4a = createVolume("v4a", "s4", {
      volumeNumber: 1,
      rootFolderId: "root-manga",
    });
    const v4b = createVolume("v4b", "s4", {
      volumeNumber: 2,
      rootFolderId: "root-manga",
    });

    const seriesItems = buildBookshelfSeriesItems({
      seriesList: [s1, s2, s3, s4],
      visibleVolumes: [v1a, v1b, v2, v3, v4a, v4b],
      progressByVolumeId: new Map(),
    });

    const gates = buildLibraryWingGateItems(activeRoots, seriesItems);
    expect(gates).toHaveLength(3);

    // 1. マンガ館: 4作品（s1:1冊, s2:1冊, s3:1冊, s4:2冊 = 計5冊）、lastReadDesc 上位3冊は s2(9000), s4(7000), s1(5000)
    expect(gates[0]).toEqual({
      folderId: "root-manga",
      folderName: "Comics",
      displayName: "マンガ館",
      resolvedName: "マンガ館",
      iconPreset: "manga",
      themePreset: "amber",
      isSecret: false,
      seriesCount: 4,
      volumeCount: 5,
      previewVolumes: [v2, v4a, v1a],
    });

    // 2. 画集館（0冊ルートも保持）
    expect(gates[1]).toEqual({
      folderId: "root-empty",
      folderName: "Artbooks",
      displayName: "画集館",
      resolvedName: "画集館",
      iconPreset: "art",
      themePreset: "rose",
      isSecret: false,
      seriesCount: 0,
      volumeCount: 0,
      previewVolumes: [],
    });

    // 3. Novels（複数ルート跨ぎの s1 が 1作品 / 1冊 として計上）
    expect(gates[2]).toEqual({
      folderId: "root-novel",
      folderName: "Novels",
      displayName: null,
      resolvedName: "Novels",
      iconPreset: "novel",
      themePreset: "emerald",
      isSecret: false,
      seriesCount: 1,
      volumeCount: 1,
      previewVolumes: [v1a],
    });

    // 4. シークレット館フラグ isSecret: true の伝播
    const secretGates = buildLibraryWingGateItems(
      [{ ...activeRoots[0]!, isSecret: true }],
      seriesItems,
    );
    expect(secretGates[0]?.isSecret).toBe(true);

    // volumeCountByRootFolderId に該当キーが欠落した合成アイテムでも 0 として安全集計されること
    const missingMapItem = {
      ...seriesItems[0]!,
      rootFolderIds: ["root-novel"],
      volumeCountByRootFolderId: {},
    };
    const fallbackGates = buildLibraryWingGateItems(
      [activeRoots[2]!],
      [missingMapItem],
    );
    expect(fallbackGates[0]?.seriesCount).toBe(1);
    expect(fallbackGates[0]?.volumeCount).toBe(0);
  });

  it("buildBookshelfSeriesItemsは可視巻のprogress.lastReadAt最大値からlastReadAtを算出し、シークレット巻除外時はseries.lastReadAtへ漏洩フォールバックしないこと (R1-14)", () => {
    const sMixedRead = createSeries("s-mixed-read", {
      title: "混在読書中",
      lastReadAt: 9_999,
    });
    const sMixedUnread = createSeries("s-mixed-unread", {
      title: "混在通常未読",
      lastReadAt: 8_888,
    });
    const sAllVisibleFallback = createSeries("s-all-visible", {
      title: "全巻可視フォールバック",
      lastReadAt: 7_777,
    });

    const items = buildBookshelfSeriesItems({
      seriesList: [sMixedRead, sMixedUnread, sAllVisibleFallback],
      visibleVolumes: [
        createVolume("v-mr-1", "s-mixed-read", { volumeNumber: 1 }),
        createVolume("v-mr-2", "s-mixed-read", { volumeNumber: 2 }),
        createVolume("v-mr-3", "s-mixed-read", { volumeNumber: 3 }),
        createVolume("v-mu-1", "s-mixed-unread", { volumeNumber: 1 }),
        createVolume("v-av-1", "s-all-visible", { volumeNumber: 1 }),
      ],
      progressByVolumeId: new Map([
        [
          "v-mr-1",
          createProgress("v-mr-1", {
            readStatus: "completed",
            lastReadAt: 3_000,
          }),
        ],
        [
          "v-mr-2",
          createProgress("v-mr-2", {
            readStatus: "reading",
            lastReadAt: 5_000,
          }),
        ],
        [
          "v-mr-3",
          createProgress("v-mr-3", {
            readStatus: "completed",
            lastReadAt: 4_000,
          }),
        ],
      ]),
      hiddenVolumeSeriesIds: new Set(["s-mixed-read", "s-mixed-unread"]),
    });

    const byId = new Map(items.map((item) => [item.seriesId, item]));
    // 可視巻の progress.lastReadAt 最大値 (5_000) を採用し、シークレット巻の 9_999 は漏洩しない
    expect(byId.get("s-mixed-read")?.lastReadAt).toBe(5_000);
    // 通常巻が未読かつシークレット巻が除外されている場合は null（8_888 は漏洩しない）
    expect(byId.get("s-mixed-unread")?.lastReadAt).toBeNull();
    // 除外巻がないシリーズで progress 0 件の場合は後方互換で series.lastReadAt を参照する
    expect(byId.get("s-all-visible")?.lastReadAt).toBe(7_777);
  });

  it("buildEntranceBookmarkItemsが論理削除・ゴミ箱・無効ルート/シークレット館・削除済シリーズを除外し、可視lastReadAt基準で決定論ソートすること (AC-BS-38, AC-BS-41)", () => {
    const createBookmark = (
      id: string,
      volumeId: string,
      overrides: Partial<BookmarkRecord> = {},
    ): BookmarkRecord => ({
      id,
      volumeId,
      pageIndex: 9,
      note: "",
      createdAt: 1_000,
      updatedAt: 1_000,
      deletedAt: null,
      ...overrides,
    });

    expect(ENTRANCE_BOOKMARK_DEFAULT_LIMIT).toBe(5);

    const activeRoots: readonly BookshelfRootOption[] = [
      {
        folderId: "root-manga",
        folderName: "Comics",
        displayName: "マンガ館",
        resolvedName: "マンガ館",
        iconPreset: "manga",
        themePreset: "amber",
      },
      {
        folderId: "root-fallback",
        folderName: "RawFolderName",
        displayName: null,
        resolvedName: "   ",
        iconPreset: "novel",
        themePreset: "emerald",
      },
    ];

    expect(
      buildEntranceBookmarkItems({
        bookmarks: [],
        visibleVolumes: [],
        seriesItems: [],
        activeRoots,
      }),
    ).toEqual([]);

    const sReadHigh = createSeries("s-read-high", {
      title: "最近読んだ作品",
      lastReadAt: 9_000,
    });
    const sUnreadHighBookmark = createSeries("s-unread-high", {
      title: "未閲覧だが新しいしおり",
      lastReadAt: null,
    });
    const sTieRead = createSeries("s-tie-read", {
      title: "同値タイブレーク作品",
      lastReadAt: 5_000,
    });
    const sMixedWithSecret = createSeries("s-mixed", {
      title: "混在通常シリーズ",
      lastReadAt: 99_999,
    });
    const sDeleted = createSeries("s-deleted", {
      title: "削除済みシリーズ",
      deletedAt: 2_000,
    });

    const vRead1 = createVolume("v-read-1", "s-read-high", {
      volumeNumber: 1,
      volumeLabel: "第01巻",
      rootFolderId: "root-manga",
    });
    const vUnread1 = createVolume("v-unread-1", "s-unread-high", {
      volumeNumber: 1,
      volumeLabel: "第01巻",
      rootFolderId: "root-fallback",
    });
    const vTie1 = createVolume("v-tie-1", "s-tie-read", {
      volumeNumber: 1,
      volumeLabel: "第01巻",
      rootFolderId: "root-manga",
    });
    const vTie2 = createVolume("v-tie-2", "s-tie-read", {
      volumeNumber: 2,
      volumeLabel: "第02巻",
      rootFolderId: "root-manga",
    });
    const vMixedNormal = createVolume("v-mixed-normal", "s-mixed", {
      volumeNumber: 1,
      volumeLabel: "第01巻",
      rootFolderId: "root-manga",
    });
    const vTrashed = createVolume("v-trashed", "s-read-high", {
      volumeNumber: 2,
      rootFolderId: "root-manga",
      isTrashed: 1,
    });
    const vSecret = createVolume("v-secret", "s-read-high", {
      volumeNumber: 3,
      rootFolderId: "root-secret",
    });
    const vDeletedSeries = createVolume("v-deleted-series", "s-deleted", {
      volumeNumber: 1,
      rootFolderId: "root-manga",
    });

    const seriesItems = buildBookshelfSeriesItems({
      seriesList: [
        sReadHigh,
        sUnreadHighBookmark,
        sTieRead,
        sMixedWithSecret,
        sDeleted,
      ],
      visibleVolumes: [vRead1, vUnread1, vTie1, vTie2, vMixedNormal],
      progressByVolumeId: new Map([
        [
          "v-read-1",
          createProgress("v-read-1", {
            readStatus: "reading",
            lastReadAt: 9_000,
          }),
        ],
        [
          "v-tie-1",
          createProgress("v-tie-1", {
            readStatus: "reading",
            lastReadAt: 5_000,
          }),
        ],
      ]),
      hiddenVolumeSeriesIds: new Set(["s-mixed"]),
    });

    const bookmarks: readonly BookmarkRecord[] = [
      // 除外対象群
      createBookmark("bm-deleted", "v-read-1", {
        updatedAt: 50_000,
        deletedAt: 10_000,
      }),
      createBookmark("bm-missing-vol", "v-not-exist", { updatedAt: 50_000 }),
      createBookmark("bm-trashed-vol", "v-trashed", { updatedAt: 50_000 }),
      createBookmark("bm-secret-root", "v-secret", { updatedAt: 50_000 }),
      createBookmark("bm-deleted-series", "v-deleted-series", {
        updatedAt: 50_000,
      }),
      // 有効群（意図的に逆順で入力）
      createBookmark("bm-tie-b", "v-tie-1", { updatedAt: 3_000 }),
      createBookmark("bm-tie-a", "v-tie-2", { updatedAt: 3_000 }),
      createBookmark("bm-tie-newer", "v-tie-1", { updatedAt: 4_000 }),
      createBookmark("bm-read", "v-read-1", {
        updatedAt: 1_500,
        pageIndex: 23,
        note: "伏線回収",
      }),
      createBookmark("bm-unread-new", "v-unread-1", { updatedAt: 12_000 }),
      // 混在シリーズの通常巻（hiddenVolumeSeriesIds により lastReadAt=null 扱いで updatedAt=2_000 がソート基準になる）
      createBookmark("bm-mixed-normal", "v-mixed-normal", { updatedAt: 2_000 }),
      // 6件目超過でも buildEntranceBookmarkItems 自体は全件返す（表示上限5件は UI 責務）
      createBookmark("bm-tie-c", "v-tie-2", { updatedAt: 1_000 }),
    ];
    const snapshotOrder = bookmarks.map((b) => b.id);

    const result = buildEntranceBookmarkItems({
      bookmarks,
      visibleVolumes: [
        vRead1,
        vUnread1,
        vTie1,
        vTie2,
        vMixedNormal,
        vTrashed,
        vSecret,
        vDeletedSeries,
      ],
      seriesItems,
      activeRoots,
    });

    expect(bookmarks.map((b) => b.id)).toEqual(snapshotOrder);
    expect(result.map((item) => item.bookmark.id)).toEqual([
      "bm-unread-new", // sortActivityAt = 12_000 (lastReadAt null -> bookmark.updatedAt)
      "bm-read", // sortActivityAt = 9_000
      "bm-tie-newer", // sortActivityAt = 5_000, updatedAt = 4_000
      "bm-tie-a", // sortActivityAt = 5_000, updatedAt = 3_000, id = "bm-tie-a"
      "bm-tie-b", // sortActivityAt = 5_000, updatedAt = 3_000, id = "bm-tie-b"
      "bm-tie-c", // sortActivityAt = 5_000, updatedAt = 1_000
      "bm-mixed-normal", // sortActivityAt = 2_000 (99_999 は漏洩しない)
    ]);
    expect(result[0]).toMatchObject({
      seriesId: "s-unread-high",
      seriesTitle: "未閲覧だが新しいしおり",
      volume: vUnread1,
      wingName: "RawFolderName",
      sortActivityAt: 12_000,
    });
    expect(result[1]).toMatchObject({
      seriesId: "s-read-high",
      seriesTitle: "最近読んだ作品",
      volume: vRead1,
      wingName: "マンガ館",
      sortActivityAt: 9_000,
    });
    expect(result[6]?.sortActivityAt).toBe(2_000);

    // 同一 ID および逆順 ID タイブレーク（比較戻り値 -1 / 1 / 0）を網羅検証すること
    const dupIdResult = buildEntranceBookmarkItems({
      bookmarks: [
        createBookmark("bm-dup", "v-read-1", { updatedAt: 1_000 }),
        createBookmark("bm-dup", "v-read-1", { updatedAt: 1_000 }),
      ],
      visibleVolumes: [vRead1],
      seriesItems,
      activeRoots,
    });
    expect(dupIdResult).toHaveLength(2);
    expect(compareEntranceBookmarkItems(dupIdResult[0]!, dupIdResult[1]!)).toBe(
      0,
    );
    expect(compareEntranceBookmarkItems(result[3]!, result[4]!)).toBe(-1);
    expect(compareEntranceBookmarkItems(result[4]!, result[3]!)).toBe(1);
  });
});
