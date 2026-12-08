import type { Meta, StoryObj } from "@storybook/react";
import { serializeReaderSettingsV2 } from "../../shared/reader/readerSettings";
import type {
  CollectionRecord,
  SeriesRecord,
  VolumeRecord,
} from "../../storage/types";
import { SeriesSummaryCard } from "./SeriesSummaryCard";

const SAMPLE_COLLECTIONS: readonly CollectionRecord[] = [
  {
    id: "col-fav",
    name: "お気に入り",
    kind: "manual",
    smartFilterJson: null,
    sortOrder: 0,
    createdAt: 1_730_000_000_000,
    updatedAt: 1_730_000_000_000,
    deletedAt: null,
  },
  {
    id: "col-reread",
    name: "再読したい名作",
    kind: "manual",
    smartFilterJson: null,
    sortOrder: 1,
    createdAt: 1_730_000_100_000,
    updatedAt: 1_730_000_100_000,
    deletedAt: null,
  },
];

const BASE_SERIES: SeriesRecord = {
  id: "series-1",
  title: "ダンジョン飯",
  titleReading: "だんじょんめし",
  authors: ["九井諒子"],
  publisher: "KADOKAWA",
  label: "ハルタコミックス",
  tags: ["ファンタジー", "グルメ"],
  synopsis: "妹を救うため、迷宮の魔物を調理して食べる冒険記。",
  publicationStatus: "ongoing",
  knownTotalVolumes: 14,
  externalIds: {
    ndlId: "026000001",
    anilistId: "86082",
  },
  metadataStatus: "resolved",
  sourceTitleKeys: ["ダンジョン飯"],
  metadataLocked: false,
  representativeVolumeId: "vol-1",
  readerPresetJson: null,
  lastReadAt: 1_730_000_200_000,
  addedAt: 1_730_000_000_000,
  updatedAt: 1_730_000_000_000,
  deletedAt: null,
};

const SAMPLE_VOLUME: VolumeRecord = {
  id: "vol-1",
  seriesId: "series-1",
  volumeNumber: 1,
  volumeLabel: "第01巻",
  rawFileName: "[九井諒子] ダンジョン飯 第01巻.zip",
  driveFileId: "drive-file-1",
  parentFolderId: "root-1",
  rootFolderId: "root-1",
  fileSize: 52_428_800,
  md5Checksum: "md5-1",
  driveModifiedTime: 1_730_000_000_000,
  coverBlob: null,
  coverStatus: "pending",
  coverCropMode: "auto",
  coverPageIndex: 0,
  coverUpdatedAt: null,
  isTrashed: 0,
  addedAt: 1_730_000_000_000,
  updatedAt: 1_730_000_000_000,
};

const SECOND_VOLUME: VolumeRecord = {
  ...SAMPLE_VOLUME,
  id: "vol-2",
  volumeNumber: 2,
  volumeLabel: "第02巻",
  rawFileName: "[九井諒子] ダンジョン飯 第02巻.zip",
  driveFileId: "drive-file-2",
};

const LONG_SYNOPSIS =
  "迷宮の奥深くでレッドドラゴンに襲われ、妹ファリンを失った冒険者ライオス一行。金も食料も尽きた彼らが生き延びるために選んだ手段は、スライムやバジリスクなどの魔物を現地で調理して食べることだった。魔物食に詳しいドワーフのセンシを仲間に加え、知識と料理技術で地下迷宮を踏破していく異色グルメファンタジーの決定版です。";

const meta: Meta<typeof SeriesSummaryCard> = {
  title: "SeriesDetail/SeriesSummaryCard",
  component: SeriesSummaryCard,
  parameters: {
    layout: "padded",
  },
  args: {
    onQuickRead: () => {},
    onOpenCollections: () => {},
    onOpenMetadataSearch: () => {},
    onOpenMetadataEdit: () => {},
    onToggleMetadataLock: () => {},
    onResetReaderPreset: () => {},
  },
};

export default meta;
type Story = StoryObj<typeof SeriesSummaryCard>;

const SAMPLE_READER_PRESET_JSON = serializeReaderSettingsV2({
  readingDirection: "ltr",
  spreadMode: "single",
  splitSpreadPages: true,
  autoCrop: true,
  shader: {
    sharpness: 0.35,
    whitePoint: 0.94,
    blackPoint: 0.04,
    gamma: 0.9,
  },
});

/** 読書中の作品サマリ表示（続きを読む CTA ＆ 取得済み書誌メタデータ ＆ 所属コレクション） */
export const Reading: Story = {
  name: "読書中サマリ",
  args: {
    series: BASE_SERIES,
    representativeVolume: SAMPLE_VOLUME,
    volumeCount: 14,
    completedCount: 1,
    assignedCollections: SAMPLE_COLLECTIONS,
    quickLaunch: {
      volume: SECOND_VOLUME,
      kind: "continue",
      bookshelfLabel: "続きを読む (第02巻)",
      seriesDetailLabel: "続きを読む（第02巻）",
    },
  },
};

/** 著者情報なし・全巻読了時の最小作品サマリ表示（最初から読む CTA） */
export const CompletedNoAuthors: Story = {
  name: "読了済み（著者なし）",
  args: {
    series: {
      ...BASE_SERIES,
      title: "よつばと！",
      titleReading: "よつばと！",
      authors: [],
      publisher: "",
      label: "",
      tags: [],
      synopsis: "",
      publicationStatus: "unknown",
      knownTotalVolumes: null,
      externalIds: {},
      metadataStatus: "pending",
      sourceTitleKeys: ["よつばと！"],
    },
    representativeVolume: SAMPLE_VOLUME,
    volumeCount: 3,
    completedCount: 3,
    quickLaunch: {
      volume: SAMPLE_VOLUME,
      kind: "reread",
      bookshelfLabel: "最初から読む",
      seriesDetailLabel: "最初から読む（第01巻）",
    },
  },
};

/** 120文字超の折りたたみあらすじ・全ソースバッジ・ジャンルタグ表示 */
export const EnrichedWithLongSynopsis: Story = {
  name: "書誌補完済み（長文あらすじ・全ソース）",
  args: {
    series: {
      ...BASE_SERIES,
      publicationStatus: "completed",
      knownTotalVolumes: 14,
      tags: ["ファンタジー", "グルメ", "アクション", "完結名作"],
      synopsis: LONG_SYNOPSIS,
      externalIds: {
        ndlId: "026000001",
        anilistId: "86082",
        googleBooksId: "gb-dungeon-01",
      },
    },
    representativeVolume: {
      ...SAMPLE_VOLUME,
      coverStatus: "ready",
    },
    volumeCount: 14,
    completedCount: 14,
    quickLaunch: {
      volume: SAMPLE_VOLUME,
      kind: "reread",
      bookshelfLabel: "最初から読む",
      seriesDetailLabel: "最初から読む（第01巻）",
    },
  },
};

/** 書誌ロック中の状態（書誌ロックバッジ ＆ ロック解除トグル表示） */
export const LockedMetadata: Story = {
  name: "書誌ロック中",
  args: {
    series: {
      ...BASE_SERIES,
      metadataLocked: true,
    },
    representativeVolume: {
      ...SAMPLE_VOLUME,
      coverStatus: "ready",
    },
    volumeCount: 14,
    completedCount: 2,
    quickLaunch: {
      volume: SECOND_VOLUME,
      kind: "continue",
      bookshelfLabel: "続きを読む (第02巻)",
      seriesDetailLabel: "続きを読む（第02巻）",
    },
  },
};

/** ロック切替や書誌操作が失敗した際のエラー通知状態 */
export const MetadataActionError: Story = {
  name: "書誌操作エラー通知",
  args: {
    series: BASE_SERIES,
    representativeVolume: SAMPLE_VOLUME,
    volumeCount: 14,
    completedCount: 1,
    metadataActionError: "書誌ロック状態の更新に失敗しました。",
    quickLaunch: {
      volume: SECOND_VOLUME,
      kind: "continue",
      bookshelfLabel: "続きを読む (第02巻)",
      seriesDetailLabel: "続きを読む（第02巻）",
    },
  },
};

/** 作品別リーダー設定が保存済みのサマリ＆リセットボタン表示状態 */
export const WithReaderPreset: Story = {
  name: "作品別リーダー設定あり",
  args: {
    series: {
      ...BASE_SERIES,
      readerPresetJson: SAMPLE_READER_PRESET_JSON,
    },
    representativeVolume: {
      ...SAMPLE_VOLUME,
      coverStatus: "ready",
    },
    volumeCount: 14,
    completedCount: 1,
    quickLaunch: {
      volume: SECOND_VOLUME,
      kind: "continue",
      bookshelfLabel: "続きを読む (第02巻)",
      seriesDetailLabel: "続きを読む（第02巻）",
    },
  },
};

/** 作品別リーダー設定リセット保存中の非活性保護状態 */
export const SavingReaderPreset: Story = {
  name: "作品設定リセット保存中",
  args: {
    series: {
      ...BASE_SERIES,
      readerPresetJson: SAMPLE_READER_PRESET_JSON,
    },
    representativeVolume: SAMPLE_VOLUME,
    volumeCount: 14,
    completedCount: 1,
    isSavingReaderPreset: true,
    quickLaunch: {
      volume: SECOND_VOLUME,
      kind: "continue",
      bookshelfLabel: "続きを読む (第02巻)",
      seriesDetailLabel: "続きを読む（第02巻）",
    },
  },
};

/** 作品別リーダー設定のリセットに失敗した際のエラー通知状態 */
export const ReaderPresetActionError: Story = {
  name: "作品設定リセットエラー通知",
  args: {
    series: {
      ...BASE_SERIES,
      readerPresetJson: SAMPLE_READER_PRESET_JSON,
    },
    representativeVolume: SAMPLE_VOLUME,
    volumeCount: 14,
    completedCount: 1,
    readerPresetActionError: "作品別リーダー設定のリセットに失敗しました。",
    quickLaunch: {
      volume: SECOND_VOLUME,
      kind: "continue",
      bookshelfLabel: "続きを読む (第02巻)",
      seriesDetailLabel: "続きを読む（第02巻）",
    },
  },
};
