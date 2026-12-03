import { describe, expect, it } from "vitest";
import type { BookshelfSeriesCardItem } from "../../features/bookshelf/bookshelfViewModel";
import type { CollectionRecord, VolumeRecord } from "../../storage/types";
import {
  buildSeriesSearchIndex,
  EMPTY_BOOKSHELF_FILTER_CRITERIA,
} from "./bookshelfSearchEngine";
import { serializeSmartFilterJson } from "./collectionFilterCodec";
import {
  buildWingLibraryStacks,
  classifyTitleKanaRow,
  formatShelfScrollKey,
  getTitleKanaRowTitle,
  resolveActiveWingStackPosition,
  type LibraryDirectoryStack,
  type TitleKanaRowId,
} from "./libraryStackModel";

function createVolume(seriesId: string, volumeNumber = 1): VolumeRecord {
  return {
    id: `vol-${seriesId}-${volumeNumber}`,
    seriesId,
    volumeNumber,
    volumeLabel: `第${volumeNumber}巻`,
    rawFileName: `${seriesId}_${volumeNumber}.zip`,
    driveFileId: `drive-${seriesId}-${volumeNumber}`,
    parentFolderId: "root-1",
    rootFolderId: "root-1",
    fileSize: 1024,
    md5Checksum: null,
    driveModifiedTime: 1_700_000_000_000,
    coverBlob: null,
    coverStatus: "pending",
    coverCropMode: "auto",
    coverPageIndex: 0,
    coverUpdatedAt: null,
    isTrashed: 0,
    addedAt: 1_700_000_000_000,
    updatedAt: 1_700_000_000_000,
  };
}

function createSeriesCardItem(
  overrides: Partial<BookshelfSeriesCardItem> & {
    readonly seriesId: string;
    readonly title: string;
  },
): BookshelfSeriesCardItem {
  const volume =
    overrides.representativeVolume ?? createVolume(overrides.seriesId);
  return {
    seriesId: overrides.seriesId,
    title: overrides.title,
    titleReading: overrides.titleReading ?? "",
    authors: overrides.authors ?? [],
    publisher: overrides.publisher ?? "",
    label: overrides.label ?? "",
    tags: overrides.tags ?? [],
    rootFolderIds: overrides.rootFolderIds ?? ["root-1"],
    volumeCount: overrides.volumeCount ?? 1,
    completedCount: overrides.completedCount ?? 0,
    readStatus: overrides.readStatus ?? "unread",
    lastReadAt: overrides.lastReadAt ?? null,
    latestVolumeAddedAt: overrides.latestVolumeAddedAt ?? 1_700_000_000_000,
    seriesAddedAt: overrides.seriesAddedAt ?? 1_700_000_000_000,
    representativeVolume: volume,
    quickLaunchVolume: volume,
    quickLaunchVolumeId: volume.id,
    quickLaunchKind: "start",
    quickLaunchProgressPercent: null,
    quickLaunchLabel: "読む (第1巻)",
    volumeCountByRootFolderId: { "root-1": overrides.volumeCount ?? 1 },
  };
}

function createCollection(
  overrides: Partial<CollectionRecord> & {
    readonly id: string;
    readonly name: string;
    readonly kind: "manual" | "smart";
  },
): CollectionRecord {
  return {
    id: overrides.id,
    name: overrides.name,
    kind: overrides.kind,
    smartFilterJson: overrides.smartFilterJson ?? null,
    sortOrder: overrides.sortOrder ?? 0,
    createdAt: 1_700_000_000_000,
    updatedAt: 1_700_000_000_000,
    deletedAt: overrides.deletedAt ?? null,
  };
}

describe("libraryStackModel", () => {
  describe("classifyTitleKanaRow", () => {
    it("清音・濁音・半濁音・小書き仮名・ゔ・ゕ・ゖ・カタカナ・NFKCを10行＋otherの11区分へ正確に分類すること (AC-BS-26)", () => {
      // あ行（ぁ-お、ゔ、カタカナ・半角カタカナ含む）
      expect(classifyTitleKanaRow("あしたのジョー", "明日のジョー")).toBe("a");
      expect(classifyTitleKanaRow("ぁい", "")).toBe("a");
      expect(classifyTitleKanaRow("ヴぃんらんど", "ヴィンランド")).toBe("a");
      expect(classifyTitleKanaRow("", "ｱｲｳｴｵ")).toBe("a");

      // か行（か-ご、ゕ、ゖ、ヵ、ヶ）
      expect(classifyTitleKanaRow("かぐやさま", "")).toBe("ka");
      expect(classifyTitleKanaRow("がっこうぐらし", "")).toBe("ka");
      expect(classifyTitleKanaRow("ヵ月", "")).toBe("ka");
      expect(classifyTitleKanaRow("ヶ原", "")).toBe("ka");

      // さ行
      expect(classifyTitleKanaRow("さかもと", "")).toBe("sa");
      expect(classifyTitleKanaRow("ざ・ふぁぶる", "")).toBe("sa");

      // た行（っ 含む）
      expect(classifyTitleKanaRow("たっち", "")).toBe("ta");
      expect(classifyTitleKanaRow("だんじょん", "")).toBe("ta");
      expect(classifyTitleKanaRow("っテスト", "")).toBe("ta");

      // な行
      expect(classifyTitleKanaRow("なると", "")).toBe("na");

      // は行（濁音・半濁音含む）
      expect(classifyTitleKanaRow("はがね", "")).toBe("ha");
      expect(classifyTitleKanaRow("ばき", "")).toBe("ha");
      expect(classifyTitleKanaRow("ぱらだいす", "")).toBe("ha");

      // ま行
      expect(classifyTitleKanaRow("まどか", "")).toBe("ma");

      // や行（小書きゃ-ょ含む）
      expect(classifyTitleKanaRow("やわら", "")).toBe("ya");
      expect(classifyTitleKanaRow("ょつば", "")).toBe("ya");

      // ら行
      expect(classifyTitleKanaRow("らんま", "")).toBe("ra");

      // わ行（わ-ん、ゎ、ゐ、ゑ、ヰ、ヱ）
      expect(classifyTitleKanaRow("わんぴーす", "")).toBe("wa");
      expect(classifyTitleKanaRow("ゎらい", "")).toBe("wa");
      expect(classifyTitleKanaRow("ヰタ・セクスアリス", "")).toBe("wa");
      expect(classifyTitleKanaRow("ゑびす", "")).toBe("wa");
      expect(classifyTitleKanaRow("んちゃ", "")).toBe("wa");

      // titleReading 空時は title へフォールバック、漢字・英数・記号・空文字は other
      expect(classifyTitleKanaRow("   ", "フリーレン")).toBe("ha");
      expect(classifyTitleKanaRow("", "進撃の巨人")).toBe("other");
      expect(classifyTitleKanaRow("", "ONE PIECE")).toBe("other");
      expect(classifyTitleKanaRow("", "100カノ")).toBe("other");
      expect(classifyTitleKanaRow("   ", "   ")).toBe("other");
    });
  });

  describe("buildWingLibraryStacks", () => {
    it("メタデータ0件の館ではジャンル・著者別・レーベルを自動非表示とし、閲覧デスク・タイトル五十音・マイ書架の3書架を常時表示すること (AC-BS-26)", () => {
      const items = [
        createSeriesCardItem({
          seriesId: "s-1",
          title: "ONE PIECE",
          titleReading: "わんぴーす",
        }),
      ];
      const index = buildSeriesSearchIndex(items);

      const stacks = buildWingLibraryStacks({
        wingSearchIndex: index,
        collections: [],
        membershipMap: new Map(),
        appliedFilter: EMPTY_BOOKSHELF_FILTER_CRITERIA,
        sortOrder: "lastReadDesc",
      });

      expect(stacks.map((s) => s.id)).toEqual([
        "reading-desk",
        "title-kana",
        "my-shelves",
      ]);

      const readingDesk = stacks[0];
      expect(readingDesk).toMatchObject({
        kind: "books",
        id: "reading-desk",
        code: "DESK-01",
        title: "閲覧デスク",
        subtitle: "館内のすべての作品・すぐ続きを開く",
      });
      if (readingDesk.kind === "books") {
        expect(readingDesk.items).toHaveLength(1);
      }

      const titleKana = stacks[1] as LibraryDirectoryStack;
      expect(titleKana.code).toBe("AISLE-A");
      expect(titleKana.children.map((c) => c.id)).toEqual(["kana:wa"]);
      expect(titleKana.children[0]).toMatchObject({
        code: "わ行",
        title: "わ行",
        countLabel: "1 作品",
      });

      const myShelves = stacks[2] as LibraryDirectoryStack;
      expect(myShelves.code).toBe("MY-SHELF");
      expect(myShelves.children).toEqual([]);
    });

    it("全6書架のL2詳細棚を仕様通り（重複配架・作品数降順→五十音順・publisherフォールバック・未設定除外・五十音11区分・マイ書架sortOrder＆フィルタ後母集団＆0件/破損棚含む）で構築すること (AC-BS-26, AC-BS-27)", () => {
      const s1 = createSeriesCardItem({
        seriesId: "s-1",
        title: "葬送のフリーレン",
        titleReading: "そうそうのふりーれん",
        authors: ["山田鐘人", "アベツカサ", "山田鐘人", "  "],
        publisher: "小学館",
        label: "少年サンデーコミックス",
        tags: ["ファンタジー", "冒険", "ファンタジー", "  "],
        lastReadAt: 3000,
      });
      const s2 = createSeriesCardItem({
        seriesId: "s-2",
        title: "ダンジョン飯",
        titleReading: "だんじょんめし",
        authors: ["九井諒子"],
        publisher: "KADOKAWA",
        label: "", // publisher フォールバック
        tags: ["ファンタジー", "グルメ"],
        lastReadAt: 2000,
      });
      const s3 = createSeriesCardItem({
        seriesId: "s-3",
        title: "アオのハコ",
        titleReading: "あおのはこ",
        authors: ["三浦糀"],
        publisher: "集英社",
        label: "ジャンプコミックス",
        tags: ["青春"],
        lastReadAt: 1000,
      });
      const s4 = createSeriesCardItem({
        seriesId: "s-4",
        title: "BLUE GIANT",
        titleReading: "",
        authors: [], // 未設定（著者別から除外）
        publisher: "", // 両方空（レーベルから除外）
        label: "   ",
        tags: [], // 未設定（ジャンルから除外）
        lastReadAt: 4000,
      });
      const s5 = createSeriesCardItem({
        seriesId: "s-5",
        title: "ハクメイとミコチ",
        titleReading: "はくめいとみこち",
        authors: ["九井諒子"], // s2 と同著者（作品数 2 で最上位）
        publisher: "KADOKAWA",
        label: "ハルタコミックス",
        tags: ["ファンタジー"], // ファンタジー=3作品（previewVolumes最大3冊検証用）
        lastReadAt: 500,
      });
      const s6 = createSeriesCardItem({
        seriesId: "s-6",
        title: "とんがり帽子のアトリエ",
        titleReading: "とんがりぼうしのあとりえ",
        authors: ["白浜鴎"],
        publisher: "講談社",
        label: "",
        tags: ["ファンタジー"], // ファンタジー=4作品 → previewVolumes は lastReadDesc 上位3作品のみ
        lastReadAt: 2500,
      });

      const items = [s1, s2, s3, s4, s5, s6];
      const index = buildSeriesSearchIndex(items);

      const collections: CollectionRecord[] = [
        createCollection({
          id: "col-smart-ok",
          name: "ファンタジー棚",
          kind: "smart",
          sortOrder: 2,
          smartFilterJson: serializeSmartFilterJson({
            ...EMPTY_BOOKSHELF_FILTER_CRITERIA,
            tags: ["ファンタジー"],
          }),
        }),
        createCollection({
          id: "col-manual-empty",
          name: "空の手動棚",
          kind: "manual",
          sortOrder: 1,
        }),
        createCollection({
          id: "col-smart-broken",
          name: "破損スマート棚",
          kind: "smart",
          sortOrder: 3,
          smartFilterJson: "{invalid-json",
        }),
        createCollection({
          id: "col-deleted",
          name: "削除済み棚",
          kind: "manual",
          sortOrder: 0,
          deletedAt: 1_700_000_000_001,
        }),
        createCollection({
          id: "col-manual-filled",
          name: "お気に入り",
          kind: "manual",
          sortOrder: 1, // col-manual-empty と同 sortOrder → 五十音順で「お気に入り」が先
        }),
      ];
      const membershipMap = new Map<string, ReadonlySet<string>>([
        ["col-manual-filled", new Set(["s-1", "s-3"])],
      ]);

      const stacks = buildWingLibraryStacks({
        wingSearchIndex: index,
        collections,
        membershipMap,
        appliedFilter: EMPTY_BOOKSHELF_FILTER_CRITERIA,
        sortOrder: "titleAsc",
      });

      expect(stacks.map((s) => s.id)).toEqual([
        "reading-desk",
        "title-kana",
        "genre",
        "author",
        "label",
        "my-shelves",
      ]);

      // タイトル五十音: 1件以上の行のみ定義順（あ行・さ行・た行・は行・英数・その他）
      const titleKana = stacks[1] as LibraryDirectoryStack;
      expect(titleKana.code).toBe("AISLE-A");
      expect(titleKana.children.map((c) => c.id)).toEqual([
        "kana:a",
        "kana:sa",
        "kana:ta",
        "kana:ha",
        "kana:other",
      ]);

      // ジャンル: ファンタジー(4) → グルメ(1)・青春(1)・冒険(1) は五十音昇順（グルメ < 青春 < 冒険）
      const genre = stacks[2] as LibraryDirectoryStack;
      expect(genre.code).toBe("AISLE-B");
      expect(genre.children.map((c) => c.id)).toEqual([
        "genre:ファンタジー",
        "genre:グルメ",
        "genre:青春",
        "genre:冒険",
      ]);
      expect(genre.children[0].code).toBe("A-01");
      expect(genre.children[0].countLabel).toBe("4 作品");
      // previewVolumes は lastReadDesc 上位3作品（s1:3000, s6:2500, s2:2000）
      expect(genre.children[0].previewVolumes.map((v) => v.seriesId)).toEqual([
        "s-1",
        "s-6",
        "s-2",
      ]);

      // 著者別: 九井諒子(2) が先頭、続いて1作品群が五十音昇順、共著重複配架・空白/作品内重複排除
      const author = stacks[3] as LibraryDirectoryStack;
      expect(author.code).toBe("AISLE-C");
      expect(author.children[0]).toMatchObject({
        id: "author:九井諒子",
        code: "AU-01",
        countLabel: "2 作品",
      });
      expect(author.children.map((c) => c.title)).toEqual([
        "九井諒子",
        "アベツカサ",
        "三浦糀",
        "山田鐘人",
        "白浜鴎",
      ]);

      // レーベル: label 優先・空時 publisher フォールバック・両方空除外
      const label = stacks[4] as LibraryDirectoryStack;
      expect(label.code).toBe("AISLE-D");
      expect(label.children.map((c) => c.title)).toEqual([
        "KADOKAWA",
        "ジャンプコミックス",
        "ハルタコミックス",
        "講談社",
        "少年サンデーコミックス",
      ]);
      expect(label.children[0].code).toBe("LB-01");

      // マイ書架: 削除済み除外、sortOrder昇順（同値は名前五十音順）、0件・破損スマート棚もL2化
      const myShelves = stacks[5] as LibraryDirectoryStack;
      expect(myShelves.children.map((c) => c.id)).toEqual([
        "collection:col-manual-filled",
        "collection:col-manual-empty",
        "collection:col-smart-ok",
        "collection:col-smart-broken",
      ]);
      expect(myShelves.children[0]).toMatchObject({
        code: "MY-01",
        countLabel: "2 作品",
        collectionMeta: {
          collectionId: "col-manual-filled",
          collectionKind: "manual",
          isBrokenSmartFilter: false,
        },
      });
      expect(myShelves.children[1]).toMatchObject({
        code: "MY-02",
        countLabel: "0 作品",
        previewVolumes: [],
      });
      expect(myShelves.children[2]).toMatchObject({
        code: "MY-03",
        countLabel: "4 作品",
        collectionMeta: {
          collectionId: "col-smart-ok",
          collectionKind: "smart",
          isBrokenSmartFilter: false,
        },
      });
      expect(myShelves.children[3]).toMatchObject({
        code: "MY-04",
        countLabel: "0 作品",
        collectionMeta: {
          collectionId: "col-smart-broken",
          collectionKind: "smart",
          isBrokenSmartFilter: true,
        },
      });
    });

    it("appliedFilter適用時はフィルタ後の集合で閲覧デスク・各ディレクトリおよびマイ書架のitems/countLabel/previewVolumesを算出すること (AC-BS-18, AC-BS-26)", () => {
      const s1 = createSeriesCardItem({
        seriesId: "s-1",
        title: "葬送のフリーレン",
        titleReading: "そうそうのふりーれん",
        tags: ["ファンタジー"],
        lastReadAt: 3000,
      });
      const s2 = createSeriesCardItem({
        seriesId: "s-2",
        title: "ダンジョン飯",
        titleReading: "だんじょんめし",
        tags: ["ファンタジー"],
        lastReadAt: 2000,
      });
      const index = buildSeriesSearchIndex([s1, s2]);
      const collections = [
        createCollection({
          id: "col-1",
          name: "お気に入り",
          kind: "manual",
          sortOrder: 0,
        }),
      ];
      const membershipMap = new Map<string, ReadonlySet<string>>([
        ["col-1", new Set(["s-1", "s-2"])],
      ]);

      const stacks = buildWingLibraryStacks({
        wingSearchIndex: index,
        collections,
        membershipMap,
        appliedFilter: {
          ...EMPTY_BOOKSHELF_FILTER_CRITERIA,
          query: "ダンジョン",
        },
        sortOrder: "lastReadDesc",
      });

      const myShelves = stacks.find(
        (s) => s.id === "my-shelves",
      ) as LibraryDirectoryStack;
      expect(myShelves.children[0].items.map((i) => i.seriesId)).toEqual([
        "s-2",
      ]);
      expect(myShelves.children[0].countLabel).toBe("1 作品");
      expect(
        myShelves.children[0].previewVolumes.map((v) => v.seriesId),
      ).toEqual(["s-2"]);
    });

    it("館内マイ書架から他館固定スマート棚および他館専用手動棚を除外し、空の新規手動棚・全館スマート棚・自館固定スマート棚・自館所属あり手動棚（館内フィルタ0件時含む）・破損スマート棚を維持すること (AC-BS-27)", () => {
      const sWing1 = createSeriesCardItem({
        seriesId: "s-wing1",
        title: "本館の作品",
        titleReading: "ほんかんのさくひん",
        rootFolderIds: ["root-1"],
        tags: ["ファンタジー"],
      });
      const wing1Index = buildSeriesSearchIndex([sWing1]);

      const collections: CollectionRecord[] = [
        createCollection({
          id: "col-manual-empty",
          name: "新規の空手動棚",
          kind: "manual",
          sortOrder: 0,
        }),
        createCollection({
          id: "col-manual-wing1",
          name: "本館の手動棚",
          kind: "manual",
          sortOrder: 1,
        }),
        createCollection({
          id: "col-manual-wing2-only",
          name: "別館専用の手動棚",
          kind: "manual",
          sortOrder: 2,
        }),
        createCollection({
          id: "col-smart-all",
          name: "全館スマート棚",
          kind: "smart",
          sortOrder: 3,
          smartFilterJson: serializeSmartFilterJson({
            ...EMPTY_BOOKSHELF_FILTER_CRITERIA,
            tags: ["ファンタジー"],
            rootFolderId: null,
          }),
        }),
        createCollection({
          id: "col-smart-wing1",
          name: "本館固定スマート棚",
          kind: "smart",
          sortOrder: 4,
          smartFilterJson: serializeSmartFilterJson({
            ...EMPTY_BOOKSHELF_FILTER_CRITERIA,
            rootFolderId: "root-1",
          }),
        }),
        createCollection({
          id: "col-smart-wing2",
          name: "別館固定スマート棚",
          kind: "smart",
          sortOrder: 5,
          smartFilterJson: serializeSmartFilterJson({
            ...EMPTY_BOOKSHELF_FILTER_CRITERIA,
            rootFolderId: "root-2",
          }),
        }),
        createCollection({
          id: "col-smart-broken",
          name: "破損スマート棚",
          kind: "smart",
          sortOrder: 6,
          smartFilterJson: "{broken-json",
        }),
      ];

      // col-manual-wing2-only はライブラリ全体では s-wing2 に所属するが、root-1 館内には 0 件
      const membershipMap = new Map<string, ReadonlySet<string>>([
        ["col-manual-wing1", new Set(["s-wing1"])],
        ["col-manual-wing2-only", new Set(["s-wing2"])],
      ]);

      // 館内フィルタ適用で一時的に 0 件になる条件でも、自館に本来所属する手動棚は維持されること
      const stacks = buildWingLibraryStacks({
        wingRootFolderId: "root-1",
        wingSearchIndex: wing1Index,
        collections,
        membershipMap,
        appliedFilter: {
          ...EMPTY_BOOKSHELF_FILTER_CRITERIA,
          query: "一致しないキーワード",
        },
        sortOrder: "lastReadDesc",
      });

      const myShelves = stacks.find(
        (s) => s.id === "my-shelves",
      ) as LibraryDirectoryStack;
      expect(myShelves.children.map((c) => c.id)).toEqual([
        "collection:col-manual-empty",
        "collection:col-manual-wing1",
        "collection:col-smart-all",
        "collection:col-smart-wing1",
        "collection:col-smart-broken",
      ]);
      // 除外後の連番コードが MY-01〜MY-05 で詰められていること
      expect(myShelves.children.map((c) => c.code)).toEqual([
        "MY-01",
        "MY-02",
        "MY-03",
        "MY-04",
        "MY-05",
      ]);
    });
  });

  describe("resolveActiveWingStackPosition", () => {
    it("L1滞在時・L2滞在時・L2消滅時の親L1浮上・親L1消滅時のreading-deskフォールバック・非ディレクトリ指定時の安全フォールバックを正しく解決すること (AC-BS-30)", () => {
      const s1 = createSeriesCardItem({
        seriesId: "s-1",
        title: "葬送のフリーレン",
        titleReading: "そうそうのふりーれん",
        tags: ["ファンタジー"],
      });
      const stacks = buildWingLibraryStacks({
        wingSearchIndex: buildSeriesSearchIndex([s1]),
        collections: [],
        membershipMap: new Map(),
        appliedFilter: EMPTY_BOOKSHELF_FILTER_CRITERIA,
        sortOrder: "lastReadDesc",
      });
      // reading-desk(0), title-kana(1), genre(2), my-shelves(3)

      // 1. L1 正常解決
      const l1Hit = resolveActiveWingStackPosition(stacks, {
        activeL1StackId: "genre",
        activeL2ParentStackId: null,
        activeL2StackId: null,
      });
      expect(l1Hit.depth).toBe(1);
      expect(l1Hit.activeIndex).toBe(2);
      expect(l1Hit.activeStack.id).toBe("genre");
      expect(l1Hit.didFallback).toBe(false);

      // 2. L1 消滅 → 先頭 reading-desk へフォールバック
      const l1Missing = resolveActiveWingStackPosition(stacks, {
        activeL1StackId: "author",
        activeL2ParentStackId: null,
        activeL2StackId: null,
      });
      expect(l1Missing.depth).toBe(1);
      expect(l1Missing.activeIndex).toBe(0);
      expect(l1Missing.activeL1StackId).toBe("reading-desk");
      expect(l1Missing.didFallback).toBe(true);

      // 3. L2 正常解決
      const l2Hit = resolveActiveWingStackPosition(stacks, {
        activeL1StackId: "genre",
        activeL2ParentStackId: "genre",
        activeL2StackId: "genre:ファンタジー",
      });
      expect(l2Hit.depth).toBe(2);
      expect(l2Hit.l1Stack.id).toBe("genre");
      expect(l2Hit.activeStack.id).toBe("genre:ファンタジー");
      expect(l2Hit.activeIndex).toBe(0);
      expect(l2Hit.visibleStacks).toHaveLength(1);
      expect(l2Hit.didFallback).toBe(false);

      // 4. 対象 L2 のみ消滅 → 親 L1 へ安全浮上
      const l2Missing = resolveActiveWingStackPosition(stacks, {
        activeL1StackId: "genre",
        activeL2ParentStackId: "genre",
        activeL2StackId: "genre:消滅タグ",
      });
      expect(l2Missing.depth).toBe(1);
      expect(l2Missing.activeIndex).toBe(2);
      expect(l2Missing.activeL1StackId).toBe("genre");
      expect(l2Missing.activeL2ParentStackId).toBeNull();
      expect(l2Missing.activeL2StackId).toBeNull();
      expect(l2Missing.didFallback).toBe(true);

      // 5. 親 L1 自体が消滅 → reading-desk へ安全フォールバック
      const parentMissing = resolveActiveWingStackPosition(stacks, {
        activeL1StackId: "author",
        activeL2ParentStackId: "author",
        activeL2StackId: "author:誰か",
      });
      expect(parentMissing.depth).toBe(1);
      expect(parentMissing.activeIndex).toBe(0);
      expect(parentMissing.activeL1StackId).toBe("reading-desk");
      expect(parentMissing.activeL2ParentStackId).toBeNull();
      expect(parentMissing.activeL2StackId).toBeNull();
      expect(parentMissing.didFallback).toBe(true);

      // 6. 親が作品書架（reading-desk：非ディレクトリ）として指定された場合も親 L1 へ安全浮上
      const nonDirectoryParent = resolveActiveWingStackPosition(stacks, {
        activeL1StackId: "reading-desk",
        activeL2ParentStackId: "reading-desk",
        activeL2StackId: "invalid-l2",
      });
      expect(nonDirectoryParent.depth).toBe(1);
      expect(nonDirectoryParent.activeIndex).toBe(0);
      expect(nonDirectoryParent.activeL1StackId).toBe("reading-desk");
      expect(nonDirectoryParent.didFallback).toBe(true);
    });
  });

  describe("formatShelfScrollKey", () => {
    it("L1およびL2の棚内スクロール位置キーを仕様通りの形式で生成すること (AC-BS-30)", () => {
      expect(formatShelfScrollKey(1, "reading-desk")).toBe("L1:reading-desk");
      expect(formatShelfScrollKey(2, "genre:ファンタジー", "genre")).toBe(
        "L2:genre:genre:ファンタジー",
      );
      expect(formatShelfScrollKey(2, "reading-desk", null)).toBe(
        "L1:reading-desk",
      );
    });
  });

  describe("getTitleKanaRowTitle", () => {
    it("全11区分のTitleKanaRowIdに対してSSOT定義の表示タイトルを返すこと (AC-BS-34)", () => {
      const expected: ReadonlyArray<readonly [TitleKanaRowId, string]> = [
        ["a", "あ行"],
        ["ka", "か行"],
        ["sa", "さ行"],
        ["ta", "た行"],
        ["na", "な行"],
        ["ha", "は行"],
        ["ma", "ま行"],
        ["ya", "や行"],
        ["ra", "ら行"],
        ["wa", "わ行"],
        ["other", "英数・その他"],
      ];
      for (const [rowId, title] of expected) {
        expect(getTitleKanaRowTitle(rowId)).toBe(title);
      }
    });
  });

  describe("1,000シリーズ×5巻=5,000冊 UT ベンチマーク (HO-15 / NFR-03)", () => {
    it("メイン館1,000作品（計5,000冊・一部巻は第2館跨ぎ）に対するbuildWingLibraryStacksが50ms未満で完了すること (AC-BS-35)", () => {
      const kanaPrefixes = [
        "あ",
        "か",
        "さ",
        "た",
        "な",
        "は",
        "ま",
        "や",
        "ら",
        "わ",
        "A",
      ];
      const genres = [
        "ファンタジー",
        "SF",
        "ミステリー",
        "日常",
        "グルメ",
        "バトル",
        "歴史",
        "スポーツ",
      ];
      const items: BookshelfSeriesCardItem[] = [];
      let totalVolumes = 0;

      for (let index = 0; index < 1000; index += 1) {
        const seriesId = `bench-series-${index + 1}`;
        const hasSecondWing = index % 5 === 0;
        const volumesPerSeries = 5;
        totalVolumes += volumesPerSeries;
        const prefix = kanaPrefixes[index % kanaPrefixes.length]!;
        items.push(
          createSeriesCardItem({
            seriesId,
            title: `${prefix}作品_${index + 1}`,
            titleReading: `${prefix}さくひん_${index + 1}`,
            authors: [`著者${(index % 80) + 1}`],
            publisher: `出版社${(index % 10) + 1}`,
            label: `レーベル${(index % 15) + 1}`,
            tags: [genres[index % genres.length]!],
            rootFolderIds: hasSecondWing ? ["root-1", "root-2"] : ["root-1"],
            volumeCount: volumesPerSeries,
            volumeCountByRootFolderId: hasSecondWing
              ? { "root-1": 4, "root-2": 1 }
              : { "root-1": 5 },
            lastReadAt: 1_700_000_000_000 + index * 1000,
          }),
        );
      }

      const wingSearchIndex = buildSeriesSearchIndex(items);
      const collections: CollectionRecord[] = [
        createCollection({
          id: "col-manual",
          name: "お気に入り",
          kind: "manual",
        }),
        createCollection({
          id: "col-smart",
          name: "ファンタジー棚",
          kind: "smart",
          smartFilterJson: serializeSmartFilterJson({
            ...EMPTY_BOOKSHELF_FILTER_CRITERIA,
            tags: ["ファンタジー"],
          }),
        }),
      ];
      const membershipMap = new Map<string, ReadonlySet<string>>([
        ["col-manual", new Set(["bench-series-1", "bench-series-2"])],
      ]);

      const startedAt = performance.now();
      const stacks = buildWingLibraryStacks({
        wingRootFolderId: "root-1",
        wingSearchIndex,
        collections,
        membershipMap,
        appliedFilter: EMPTY_BOOKSHELF_FILTER_CRITERIA,
        sortOrder: "lastReadDesc",
      });
      const elapsedMs = performance.now() - startedAt;

      expect(totalVolumes).toBe(5000);
      expect(stacks).toHaveLength(6);
      expect(stacks[0].kind).toBe("books");
      if (stacks[0].kind === "books") {
        expect(stacks[0].items).toHaveLength(1000);
      }
      expect(elapsedMs).toBeLessThan(50);
    });
  });
});
