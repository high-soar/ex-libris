import type { Meta, StoryObj } from "@storybook/react";
import { ServiceProvider } from "../../app/ServiceProvider";
import { NoopCoverExtractionScheduler } from "../../engine/cover/CoverExtractionSchedulerCore";
import { NoopMetadataEnrichmentScheduler } from "../../providers/metadata/MetadataEnrichmentSchedulerCore";
import { NoopCloudBackupScheduler } from "../../providers/sync/CloudBackupSchedulerCore";
import { NoopCoverBackupScheduler } from "../../providers/sync/CoverBackupSchedulerCore";
import type { MergedMetadataCandidate } from "../../providers/metadata/types";
import { serializeReaderSettingsV2 } from "../../shared/reader/readerSettings";
import { RouterProvider } from "../../shared/router/RouterProvider";
import type {
  CollectionRecord,
  SeriesRecord,
  VolumeRecord,
} from "../../storage/types";
import type { SeriesDetailViewModel } from "../bookshelf/bookshelfViewModel";
import { SeriesDetailPage } from "./SeriesDetailPage";

const STORY_COVER_SCHEDULER = new NoopCoverExtractionScheduler();
const STORY_METADATA_ENRICHMENT_SCHEDULER =
  new NoopMetadataEnrichmentScheduler();
const STORY_CLOUD_BACKUP_SCHEDULER = new NoopCloudBackupScheduler();
const STORY_COVER_BACKUP_SCHEDULER = new NoopCoverBackupScheduler();

const SAMPLE_MANUAL_COLLECTIONS: readonly CollectionRecord[] = [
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

const SAMPLE_SERIES: SeriesRecord = {
  id: "series-dungeon",
  title: "ダンジョン飯",
  titleReading: "だんじょんめし",
  authors: ["九井諒子"],
  publisher: "KADOKAWA",
  label: "ハルタコミックス",
  tags: ["ファンタジー", "グルメ"],
  synopsis: "",
  publicationStatus: "completed",
  knownTotalVolumes: 14,
  externalIds: {},
  metadataStatus: "pending",
  sourceTitleKeys: ["ダンジョン飯"],
  metadataLocked: false,
  representativeVolumeId: "vol-1",
  readerPresetJson: null,
  lastReadAt: 1_730_000_200_000,
  addedAt: 1_730_000_000_000,
  updatedAt: 1_730_000_000_000,
  deletedAt: null,
};

const VOL_1: VolumeRecord = {
  id: "vol-1",
  seriesId: "series-dungeon",
  volumeNumber: 1,
  volumeLabel: "第01巻",
  rawFileName: "[九井諒子] ダンジョン飯 第01巻.zip",
  driveFileId: "drive-file-1",
  parentFolderId: "root-1",
  rootFolderId: "root-1",
  fileSize: 48_234_496,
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

const VOL_2: VolumeRecord = {
  ...VOL_1,
  id: "vol-2",
  volumeNumber: 2,
  volumeLabel: "第02巻",
  rawFileName: "[九井諒子] ダンジョン飯 第02巻.cbz",
  driveFileId: "drive-file-2",
  fileSize: 55_574_528,
};

const VOL_OMNIBUS: VolumeRecord = {
  ...VOL_1,
  id: "vol-3",
  volumeNumber: 3,
  volumeLabel: "第03-05巻 合本",
  rawFileName: "[九井諒子] ダンジョン飯 第03-05巻 合本.zip",
  driveFileId: "drive-file-3",
  fileSize: 162_529_280,
};

const SAMPLE_VIEW_MODEL: SeriesDetailViewModel = {
  series: SAMPLE_SERIES,
  representativeVolume: VOL_1,
  volumeCount: 3,
  completedCount: 1,
  quickLaunch: {
    volume: VOL_2,
    kind: "continue",
    bookshelfLabel: "続きを読む (第02巻)",
    seriesDetailLabel: "続きを読む（第02巻）",
  },
  volumes: [
    {
      volume: VOL_1,
      isOmnibus: false,
      fileSizeLabel: "46.0 MB",
      readStatus: "completed",
      progress: {
        targetKey: "vol:vol-1",
        volumeId: "vol-1",
        currentPageIndex: 191,
        totalPageCount: 192,
        readStatus: "completed",
        spreadPageOffset: 0,
        lastReadAt: 1_730_000_100_000,
        updatedAt: 1_730_000_100_000,
      },
      progressPercent: 100,
    },
    {
      volume: VOL_2,
      isOmnibus: false,
      fileSizeLabel: "53.0 MB",
      readStatus: "reading",
      progress: {
        targetKey: "vol:vol-2",
        volumeId: "vol-2",
        currentPageIndex: 47,
        totalPageCount: 192,
        readStatus: "reading",
        spreadPageOffset: 0,
        lastReadAt: 1_730_000_200_000,
        updatedAt: 1_730_000_200_000,
      },
      progressPercent: 25,
    },
    {
      volume: VOL_OMNIBUS,
      isOmnibus: true,
      fileSizeLabel: "155.0 MB",
      readStatus: "unread",
      progress: null,
      progressPercent: null,
    },
  ],
};

const SAMPLE_CANDIDATES: readonly MergedMetadataCandidate[] = [
  {
    groupKey: "ダンジョン飯",
    sources: ["ndl", "anilist", "google-books"],
    title: "ダンジョン飯",
    titleReading: "だんじょんめし",
    authors: ["九井諒子"],
    publisher: "KADOKAWA",
    label: "ハルタコミックス",
    tags: ["ファンタジー", "グルメ"],
    synopsis: "迷宮の魔物を調理して食べる冒険記。",
    publicationStatus: "completed",
    knownTotalVolumes: 14,
    externalIds: {
      ndlId: "026000001",
      anilistId: "86082",
      googleBooksId: "gb-dungeon-01",
    },
  },
];

const meta: Meta<typeof SeriesDetailPage> = {
  title: "SeriesDetail/SeriesDetailPage",
  component: SeriesDetailPage,
  parameters: {
    layout: "fullscreen",
  },
  decorators: [
    (Story) => (
      <ServiceProvider
        coverExtractionScheduler={STORY_COVER_SCHEDULER}
        metadataEnrichmentScheduler={STORY_METADATA_ENRICHMENT_SCHEDULER}
        cloudBackupScheduler={STORY_CLOUD_BACKUP_SCHEDULER}
        coverBackupScheduler={STORY_COVER_BACKUP_SCHEDULER}
      >
        <RouterProvider initialPath="/series/series-dungeon">
          <Story />
        </RouterProvider>
      </ServiceProvider>
    ),
  ],
  args: {
    seriesId: "series-dungeon",
  },
};

export default meta;
type Story = StoryObj<typeof SeriesDetailPage>;

/** サマリカードと単巻・合本混在の巻一覧を表示する通常状態 */
export const Ready: Story = {
  name: "シリーズ詳細表示（通常）",
  args: {
    initialSnapshot: {
      kind: "ready",
      viewModel: SAMPLE_VIEW_MODEL,
    },
  },
};

/** 初回IndexedDB読み込み中のローディング表示 */
export const Loading: Story = {
  name: "初回読み込み中",
  args: {
    initialSnapshot: {
      kind: "loading",
    },
  },
};

/** 未存在・論理削除・有効巻0件時の案内表示 */
export const Empty: Story = {
  name: "未存在・有効巻0件案内",
  args: {
    seriesId: "missing-series",
    initialSnapshot: {
      kind: "empty",
    },
  },
};

/** 表紙取得失敗巻があり再試行バーが表示される状態 */
export const WithCoverErrors: Story = {
  name: "表紙取得失敗あり（再試行バー表示）",
  args: {
    initialSnapshot: {
      kind: "ready",
      viewModel: {
        ...SAMPLE_VIEW_MODEL,
        representativeVolume: {
          ...VOL_1,
          coverStatus: "error",
        },
        volumes: [
          {
            ...SAMPLE_VIEW_MODEL.volumes[0]!,
            volume: {
              ...VOL_1,
              coverStatus: "error",
            },
          },
          ...SAMPLE_VIEW_MODEL.volumes.slice(1),
        ],
      },
      isGoogleConnected: true,
      isSyncing: false,
    },
  },
};

/** 書誌候補再検索モーダルを開いた状態（背面 inert） */
export const SearchModalOpen: Story = {
  name: "書誌再検索モーダル表示中",
  args: {
    initialSnapshot: {
      kind: "ready",
      viewModel: SAMPLE_VIEW_MODEL,
      searchModalState: {
        isOpen: true,
        titleQuery: "ダンジョン飯",
        authorQuery: "九井諒子",
        hasSearched: true,
        candidates: SAMPLE_CANDIDATES,
      },
    },
  },
};

/** 書誌手動編集モーダルを開いた状態（背面 inert） */
export const EditModalOpen: Story = {
  name: "書誌手動編集モーダル表示中",
  args: {
    initialSnapshot: {
      kind: "ready",
      viewModel: SAMPLE_VIEW_MODEL,
      editModalState: {
        isOpen: true,
      },
    },
  },
};

/** 所属コレクション設定モーダルを開いた状態（背面 inert） */
export const CollectionsModalOpen: Story = {
  name: "コレクション設定モーダル表示中",
  args: {
    initialSnapshot: {
      kind: "ready",
      viewModel: SAMPLE_VIEW_MODEL,
      manualCollections: SAMPLE_MANUAL_COLLECTIONS,
      assignedCollectionIds: ["col-fav"],
      collectionsModalState: {
        isOpen: true,
      },
    },
  },
};

/** 表紙調整モードを有効化した木製本棚コレクション表示 */
export const CoverEditMode: Story = {
  name: "表紙調整モード表示中",
  args: {
    initialSnapshot: {
      kind: "ready",
      viewModel: SAMPLE_VIEW_MODEL,
      wingThemePreset: "emerald",
      volumeDisplayMode: "shelf",
      isCoverEditMode: true,
      isGoogleConnected: true,
      isSyncing: false,
    },
  },
};

/** 巻の表紙設定モーダルを開いた状態（背面 inert） */
export const VolumeCoverSettingsModalOpen: Story = {
  name: "表紙設定モーダル表示中",
  args: {
    initialSnapshot: {
      kind: "ready",
      viewModel: SAMPLE_VIEW_MODEL,
      wingThemePreset: "amber",
      volumeDisplayMode: "shelf",
      isCoverEditMode: true,
      coverSettingsModalState: {
        isOpen: true,
        volumeId: "vol-1",
        knownTotalPages: 192,
      },
    },
  },
};

const SAMPLE_SERIES_WITH_READER_PRESET: SeriesRecord = {
  ...SAMPLE_SERIES,
  readerPresetJson: serializeReaderSettingsV2({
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
  }),
};

/** 作品別リーダー設定が保存済みのシリーズ詳細表示 */
export const WithReaderPreset: Story = {
  name: "作品別リーダー設定あり",
  args: {
    initialSnapshot: {
      kind: "ready",
      viewModel: {
        ...SAMPLE_VIEW_MODEL,
        series: SAMPLE_SERIES_WITH_READER_PRESET,
      },
    },
  },
};

/** 作品別リーダー設定のリセットに失敗したエラー表示状態 */
export const ReaderPresetResetError: Story = {
  name: "作品設定リセットエラー表示",
  args: {
    initialSnapshot: {
      kind: "ready",
      viewModel: {
        ...SAMPLE_VIEW_MODEL,
        series: SAMPLE_SERIES_WITH_READER_PRESET,
      },
      readerPresetActionError: "作品別リーダー設定のリセットに失敗しました。",
    },
  },
};
