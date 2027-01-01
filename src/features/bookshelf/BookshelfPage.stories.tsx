import type { Meta, StoryObj } from "@storybook/react";
import { ServiceProvider } from "../../app/ServiceProvider";
import { NoopCoverExtractionScheduler } from "../../engine/cover/CoverExtractionSchedulerCore";
import { NoopMetadataEnrichmentScheduler } from "../../providers/metadata/MetadataEnrichmentSchedulerCore";
import { NoopCloudBackupScheduler } from "../../providers/sync/CloudBackupSchedulerCore";
import { NoopCoverBackupScheduler } from "../../providers/sync/CoverBackupSchedulerCore";
import { RouterProvider } from "../../shared/router/RouterProvider";
import type { LocalReadingHistoryItem } from "../../storage/repositories/readingProgressRepository";
import type {
  CollectionRecord,
  SeriesCollectionRecord,
  VolumeRecord,
} from "../../storage/types";
import { BookshelfPage } from "./BookshelfPage";
import type {
  BookshelfRootOption,
  BookshelfSeriesCardItem,
  EntranceBookmarkItem,
} from "./bookshelfViewModel";

const STORY_COVER_SCHEDULER = new NoopCoverExtractionScheduler();
const STORY_METADATA_ENRICHMENT_SCHEDULER =
  new NoopMetadataEnrichmentScheduler();
const STORY_CLOUD_BACKUP_SCHEDULER = new NoopCloudBackupScheduler();
const STORY_COVER_BACKUP_SCHEDULER = new NoopCoverBackupScheduler();

// 2026-11-25 21:30:00 JST (12:30:00 UTC)
const FIXED_SYNCED_AT = Date.UTC(2026, 10, 25, 12, 30, 0);

function makeSampleVolume(
  id: string,
  seriesId: string,
  volumeLabel: string,
  rootFolderId = "root-1",
): VolumeRecord {
  return {
    id,
    seriesId,
    volumeNumber: 1,
    volumeLabel,
    rawFileName: `${volumeLabel}.cbz`,
    driveFileId: `drive-${id}`,
    parentFolderId: rootFolderId,
    rootFolderId,
    fileSize: 42_000_000,
    md5Checksum: `md5-${id}`,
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
}

const SAMPLE_ACTIVE_ROOTS: readonly BookshelfRootOption[] = [
  {
    folderId: "root-1",
    folderName: "マンガ本棚",
    displayName: "マンガ本館",
    resolvedName: "マンガ本館",
    iconPreset: "manga",
    themePreset: "amber",
  },
  {
    folderId: "root-2",
    folderName: "SF・青年誌",
    displayName: "画集・特設館",
    resolvedName: "画集・特設館",
    iconPreset: "art",
    themePreset: "emerald",
  },
];

const SAMPLE_SERIES_ITEMS: readonly BookshelfSeriesCardItem[] = [
  {
    seriesId: "series-frieren",
    title: "葬送のフリーレン",
    titleReading: "そうそうのふりーれん",
    authors: ["山田鐘人", "アベツカサ"],
    publisher: "小学館",
    label: "少年サンデーコミックス",
    tags: ["ファンタジー", "冒険"],
    rootFolderIds: ["root-1"],
    volumeCount: 12,
    completedCount: 5,
    readStatus: "reading",
    lastReadAt: 1_730_500_000_000,
    latestVolumeAddedAt: 1_730_100_000_000,
    seriesAddedAt: 1_730_000_000_000,
    representativeVolume: makeSampleVolume("vol-f1", "series-frieren", "第1巻"),
    quickLaunchVolume: makeSampleVolume("vol-f6", "series-frieren", "第6巻"),
    quickLaunchVolumeId: "vol-f6",
    quickLaunchKind: "continue",
    quickLaunchProgressPercent: 42,
    quickLaunchLabel: "続きを読む (第6巻)",
    volumeCountByRootFolderId: { "root-1": 12 },
  },
  {
    seriesId: "series-dungeon",
    title: "ダンジョン飯",
    titleReading: "だんじょんめし",
    authors: ["九井諒子"],
    publisher: "KADOKAWA",
    label: "ハルタコミックス",
    tags: ["ファンタジー", "グルメ"],
    rootFolderIds: ["root-1"],
    volumeCount: 14,
    completedCount: 0,
    readStatus: "unread",
    lastReadAt: null,
    latestVolumeAddedAt: 1_730_200_000_000,
    seriesAddedAt: 1_730_000_000_000,
    representativeVolume: makeSampleVolume("vol-d1", "series-dungeon", "第1巻"),
    quickLaunchVolume: makeSampleVolume("vol-d1", "series-dungeon", "第1巻"),
    quickLaunchVolumeId: "vol-d1",
    quickLaunchKind: "start",
    quickLaunchProgressPercent: null,
    quickLaunchLabel: "読む (第1巻)",
    volumeCountByRootFolderId: { "root-1": 14 },
  },
  {
    seriesId: "series-akira",
    title: "AKIRA",
    titleReading: "あきら",
    authors: ["大友克洋"],
    publisher: "講談社",
    label: "KCデラックス",
    tags: ["SF"],
    rootFolderIds: ["root-1"],
    volumeCount: 6,
    completedCount: 6,
    readStatus: "completed",
    lastReadAt: 1_730_400_000_000,
    latestVolumeAddedAt: 1_730_050_000_000,
    seriesAddedAt: 1_730_000_000_000,
    representativeVolume: makeSampleVolume("vol-a1", "series-akira", "第1巻"),
    quickLaunchVolume: makeSampleVolume("vol-a1", "series-akira", "第1巻"),
    quickLaunchVolumeId: "vol-a1",
    quickLaunchKind: "reread",
    quickLaunchProgressPercent: null,
    quickLaunchLabel: "最初から読む",
    volumeCountByRootFolderId: { "root-1": 6 },
  },
];

const RECENT_HISTORY_SAMPLE_ITEMS: readonly LocalReadingHistoryItem[] = [
  {
    targetKey: "local:sample-comic-vol01.cbz:15728640",
    rawFileName: "sample-comic-vol01.cbz",
    fileSize: 15_728_640,
    currentPageIndex: 11,
    totalPageCount: 24,
    readStatus: "reading",
    spreadPageOffset: 0,
    lastReadAt: 1_730_000_300_000,
  },
  {
    targetKey: "local:completed-oneshot.zip:524288",
    rawFileName: "completed-oneshot.zip",
    fileSize: 524_288,
    currentPageIndex: 19,
    totalPageCount: 20,
    readStatus: "completed",
    spreadPageOffset: 0,
    lastReadAt: 1_730_000_200_000,
  },
  {
    targetKey: "local:unread-short.cbz:512",
    rawFileName: "unread-short.cbz",
    fileSize: 512,
    currentPageIndex: 0,
    totalPageCount: 10,
    readStatus: "unread",
    spreadPageOffset: 0,
    lastReadAt: 1_730_000_100_000,
  },
];

const meta: Meta<typeof BookshelfPage> = {
  title: "Bookshelf/BookshelfPage",
  component: BookshelfPage,
  parameters: {
    layout: "fullscreen",
  },
  args: {
    initialSnapshot: {
      driveSetupState: { kind: "ready" },
      seriesItems: [],
      recentHistory: [],
    },
  },
  decorators: [
    (Story) => (
      <ServiceProvider
        coverExtractionScheduler={STORY_COVER_SCHEDULER}
        metadataEnrichmentScheduler={STORY_METADATA_ENRICHMENT_SCHEDULER}
        cloudBackupScheduler={STORY_CLOUD_BACKUP_SCHEDULER}
        coverBackupScheduler={STORY_COVER_BACKUP_SCHEDULER}
      >
        <RouterProvider initialPath="/">
          <Story />
        </RouterProvider>
      </ServiceProvider>
    ),
  ],
};

export default meta;
type Story = StoryObj<typeof BookshelfPage>;

/** Drive 連携済み・蔵書 0 件時の手動同期誘導状態 */
export const Default: Story = {
  name: "初期状態（Drive連携済み・未同期）",
};

/** 第0層「書庫エントランス」（1タップ再開バー・館ゲート一覧・ローカル書庫導線・履歴） */
export const LibraryEntrance: Story = {
  name: "第0層 書庫エントランス",
  args: {
    initialSnapshot: {
      driveSetupState: { kind: "ready" },
      seriesItems: SAMPLE_SERIES_ITEMS,
      activeRoots: SAMPLE_ACTIVE_ROOTS,
      syncPhase: "completed",
      lastSyncedAt: FIXED_SYNCED_AT,
      recentHistory: RECENT_HISTORY_SAMPLE_ITEMS,
    },
  },
};

const SAMPLE_ENTRANCE_BOOKMARK_ITEMS: readonly EntranceBookmarkItem[] = [
  {
    bookmark: {
      id: "bm-entrance-1",
      volumeId: "vol-f6",
      pageIndex: 23,
      note: "魔王城への出発シーン・あとで見返す",
      createdAt: 1_730_450_000_000,
      updatedAt: 1_730_450_000_000,
      deletedAt: null,
    },
    seriesId: "series-frieren",
    seriesTitle: "葬送のフリーレン",
    volume: makeSampleVolume("vol-f6", "series-frieren", "第6巻"),
    wingName: "マンガ本館",
    sortActivityAt: 1_730_500_000_000,
  },
  {
    bookmark: {
      id: "bm-entrance-2",
      volumeId: "vol-d1",
      pageIndex: 11,
      note: "",
      createdAt: 1_730_420_000_000,
      updatedAt: 1_730_420_000_000,
      deletedAt: null,
    },
    seriesId: "series-dungeon",
    seriesTitle: "ダンジョン飯",
    volume: makeSampleVolume("vol-d1", "series-dungeon", "第1巻"),
    wingName: "マンガ本館",
    sortActivityAt: 1_730_420_000_000,
  },
];

/** 第0層「書庫エントランス」（しおりクイックジャンプ枠＋1タップ再開バー＋館ゲート一覧） */
export const LibraryEntranceWithBookmarks: Story = {
  name: "第0層 書庫エントランス（しおり枠あり）",
  args: {
    initialSnapshot: {
      driveSetupState: { kind: "ready" },
      seriesItems: SAMPLE_SERIES_ITEMS,
      entranceBookmarkItems: SAMPLE_ENTRANCE_BOOKMARK_ITEMS,
      activeRoots: SAMPLE_ACTIVE_ROOTS,
      syncPhase: "completed",
      lastSyncedAt: FIXED_SYNCED_AT,
      recentHistory: RECENT_HISTORY_SAMPLE_ITEMS,
    },
  },
};

/** 館内ビュー（同期済み Drive シリーズカードグリッド表示状態） */
export const WithSeriesGrid: Story = {
  name: "館内ビュー（Drive蔵書シリーズ一覧）",
  args: {
    initialSnapshot: {
      driveSetupState: { kind: "ready" },
      initialViewMode: { kind: "wing", rootFolderId: "root-1" },
      seriesItems: SAMPLE_SERIES_ITEMS,
      activeRoots: SAMPLE_ACTIVE_ROOTS,
      sortOrder: "lastReadDesc",
      syncPhase: "completed",
      lastSyncedAt: FIXED_SYNCED_AT,
      lastSyncResult: {
        mode: "incremental",
        scannedRoots: 1,
        upsertedVolumes: 32,
        trashedVolumes: 0,
        invalidatedZipCaches: 0,
        syncedAt: FIXED_SYNCED_AT,
      },
      recentHistory: [],
    },
  },
};

/** 蔵書0冊の新規館に入館した際の同期ガイド表示（エメラルド照明テーマ） */
export const EmptyWing: Story = {
  name: "館内ビュー（0冊館の同期ガイド）",
  args: {
    initialSnapshot: {
      driveSetupState: { kind: "ready" },
      initialViewMode: { kind: "wing", rootFolderId: "root-2" },
      seriesItems: SAMPLE_SERIES_ITEMS,
      activeRoots: SAMPLE_ACTIVE_ROOTS,
      syncPhase: "completed",
      lastSyncedAt: FIXED_SYNCED_AT,
      recentHistory: [],
    },
  },
};

/** 表紙 WebP 自動抽出進行中・未取得エラーありの Drive 蔵書表示状態 */
export const WithCoverExtraction: Story = {
  name: "表紙抽出中・未取得エラーあり",
  args: {
    initialSnapshot: {
      driveSetupState: { kind: "ready" },
      initialViewMode: { kind: "wing", rootFolderId: "root-1" },
      seriesItems: SAMPLE_SERIES_ITEMS,
      activeRoots: SAMPLE_ACTIVE_ROOTS,
      sortOrder: "lastReadDesc",
      syncPhase: "completed",
      lastSyncedAt: FIXED_SYNCED_AT,
      coverExtractionState: {
        phase: "running",
        totalCount: 32,
        readyCount: 20,
        pendingCount: 10,
        errorCount: 2,
        activeVolumeId: "vol-f1",
        pauseReasons: [],
      },
      recentHistory: [],
    },
  },
};

/** 未連携でもローカル IndexedDB に残る同期済み蔵書を閲覧維持する状態 */
export const OfflineCachedSeries: Story = {
  name: "未連携・同期済み蔵書閲覧維持状態",
  args: {
    initialSnapshot: {
      driveSetupState: { kind: "unauthenticated" },
      initialViewMode: { kind: "wing", rootFolderId: "root-1" },
      seriesItems: SAMPLE_SERIES_ITEMS,
      activeRoots: SAMPLE_ACTIVE_ROOTS,
      sortOrder: "titleAsc",
      syncPhase: "error",
      lastSyncedAt: FIXED_SYNCED_AT,
      syncErrorMessage:
        "Google アカウントの認証が切れました。設定画面から再ログインしてください",
      recentHistory: [],
    },
  },
};

/** Google アカウント未連携・蔵書 0 件時のセットアップ案内バナー表示状態 */
export const Unauthenticated: Story = {
  name: "Google未連携バナー状態",
  args: {
    initialSnapshot: {
      driveSetupState: { kind: "unauthenticated" },
      seriesItems: [],
      recentHistory: [],
    },
  },
};

/** Google アカウント連携済み・有効ルートフォルダ0件時のセットアップ案内バナー表示状態 */
export const NoDriveRoots: Story = {
  name: "Driveフォルダ未設定バナー状態",
  args: {
    initialSnapshot: {
      driveSetupState: { kind: "no-roots", email: "reader@example.com" },
      seriesItems: [],
      recentHistory: [],
    },
  },
};

/** ドラッグ＆ドロップ受け入れ中のハイライト状態 */
export const DragActive: Story = {
  name: "ドラッグ中のハイライト状態",
  args: {
    initialSnapshot: {
      driveSetupState: { kind: "unauthenticated" },
      seriesItems: [],
      recentHistory: [],
      isDragActive: true,
    },
  },
};

/** 非対応拡張子選択時のエラー表示状態 */
export const UnsupportedExtensionError: Story = {
  name: "対応外拡張子エラー状態",
  args: {
    initialSnapshot: {
      driveSetupState: { kind: "unauthenticated" },
      seriesItems: [],
      recentHistory: [],
      errorMessage: "対応形式は .zip または .cbz ファイルのみです",
    },
  },
};

/** ローカル閲覧履歴ありの本棚状態 */
export const WithRecentHistory: Story = {
  name: "閲覧履歴あり状態",
  args: {
    initialSnapshot: {
      driveSetupState: { kind: "ready" },
      seriesItems: [],
      recentHistory: RECENT_HISTORY_SAMPLE_ITEMS,
    },
  },
};

/** 検索フィルタ適用中の全館横断絞り込み表示状態 */
export const WithActiveFilter: Story = {
  name: "全館横断絞り込みフィルタ適用中",
  args: {
    initialSnapshot: {
      driveSetupState: { kind: "ready" },
      initialViewMode: {
        kind: "all-filtered",
        returnToEntranceOnClear: true,
      },
      seriesItems: SAMPLE_SERIES_ITEMS,
      activeRoots: SAMPLE_ACTIVE_ROOTS,
      sortOrder: "titleAsc",
      appliedFilter: {
        query: "ファンタジー",
        rootFolderId: null,
        readStatus: "all",
        tags: ["ファンタジー"],
      },
      syncPhase: "completed",
      lastSyncedAt: FIXED_SYNCED_AT,
      recentHistory: [],
    },
  },
};

/** フィルタ適用により該当シリーズが 0 件になった場合の案内状態 */
export const WithFilterEmptyState: Story = {
  name: "絞り込み結果0件案内",
  args: {
    initialSnapshot: {
      driveSetupState: { kind: "ready" },
      initialViewMode: {
        kind: "all-filtered",
        returnToEntranceOnClear: true,
      },
      seriesItems: SAMPLE_SERIES_ITEMS,
      activeRoots: SAMPLE_ACTIVE_ROOTS,
      sortOrder: "lastReadDesc",
      appliedFilter: {
        query: "存在しないタイトル",
        rootFolderId: null,
        readStatus: "all",
        tags: [],
      },
      syncPhase: "completed",
      lastSyncedAt: FIXED_SYNCED_AT,
      recentHistory: [],
    },
  },
};

/** ヘッダー検索ボタンから蔵書検索ダイアログを開いた状態 */
export const WithSearchModalOpen: Story = {
  name: "蔵書検索ダイアログ表示中",
  args: {
    initialSnapshot: {
      driveSetupState: { kind: "ready" },
      initialViewMode: { kind: "wing", rootFolderId: "root-1" },
      seriesItems: SAMPLE_SERIES_ITEMS,
      activeRoots: SAMPLE_ACTIVE_ROOTS,
      sortOrder: "titleAsc",
      searchModalOpen: true,
      searchDraftFilter: {
        query: "ふりーれん",
        rootFolderId: "root-1",
        readStatus: "all",
        tags: ["ファンタジー"],
      },
      syncPhase: "completed",
      lastSyncedAt: FIXED_SYNCED_AT,
      recentHistory: [],
    },
  },
};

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
    id: "col-smart-fantasy",
    name: "ファンタジー棚",
    kind: "smart",
    smartFilterJson: JSON.stringify({
      version: 1,
      criteria: {
        query: "",
        rootFolderId: null,
        readStatus: "all",
        tags: ["ファンタジー"],
      },
    }),
    sortOrder: 1,
    createdAt: 1_730_000_100_000,
    updatedAt: 1_730_000_100_000,
    deletedAt: null,
  },
  {
    id: "col-smart-broken",
    name: "破損スマート棚",
    kind: "smart",
    smartFilterJson: "{invalid-json",
    sortOrder: 2,
    createdAt: 1_730_000_200_000,
    updatedAt: 1_730_000_200_000,
    deletedAt: null,
  },
];

const SAMPLE_MEMBERSHIPS: readonly SeriesCollectionRecord[] = [
  {
    id: "col-fav:series-frieren",
    collectionId: "col-fav",
    seriesId: "series-frieren",
    addedAt: 1_730_000_000_000,
    updatedAt: 1_730_000_000_000,
    deletedAt: null,
  },
];

/** 館内 L1 ディレクトリ書架（ジャンル書架）表示状態 */
export const WithWingDirectory: Story = {
  name: "館内 L1 ディレクトリ書架（ジャンル書架）",
  args: {
    initialSnapshot: {
      driveSetupState: { kind: "ready" },
      initialViewMode: { kind: "wing", rootFolderId: "root-1" },
      initialWingNavigation: {
        activeL1StackId: "genre",
        activeL2ParentStackId: null,
        activeL2StackId: null,
        shelfScrollPositions: {},
      },
      seriesItems: SAMPLE_SERIES_ITEMS,
      activeRoots: SAMPLE_ACTIVE_ROOTS,
      collections: SAMPLE_COLLECTIONS,
      memberships: SAMPLE_MEMBERSHIPS,
      sortOrder: "lastReadDesc",
      syncPhase: "completed",
      lastSyncedAt: FIXED_SYNCED_AT,
      recentHistory: [],
    },
  },
};

/** 館内 L2 詳細棚（ジャンル「ファンタジー」）ダイブ表示状態 */
export const WithWingSubBay: Story = {
  name: "館内 L2 詳細棚（ジャンル・ファンタジー）",
  args: {
    initialSnapshot: {
      driveSetupState: { kind: "ready" },
      initialViewMode: { kind: "wing", rootFolderId: "root-1" },
      initialWingNavigation: {
        activeL1StackId: "genre",
        activeL2ParentStackId: "genre",
        activeL2StackId: "genre:ファンタジー",
        shelfScrollPositions: {},
      },
      seriesItems: SAMPLE_SERIES_ITEMS,
      activeRoots: SAMPLE_ACTIVE_ROOTS,
      collections: SAMPLE_COLLECTIONS,
      memberships: SAMPLE_MEMBERSHIPS,
      sortOrder: "lastReadDesc",
      syncPhase: "completed",
      lastSyncedAt: FIXED_SYNCED_AT,
      recentHistory: [],
    },
  },
};

/** 館内 3D 書架でフィルタ適用中のコンパクト状態帯表示状態 */
export const WithWingActiveFilter: Story = {
  name: "館内 3D 書架（絞り込みフィルタ適用中）",
  args: {
    initialSnapshot: {
      driveSetupState: { kind: "ready" },
      initialViewMode: { kind: "wing", rootFolderId: "root-1" },
      seriesItems: SAMPLE_SERIES_ITEMS,
      activeRoots: SAMPLE_ACTIVE_ROOTS,
      collections: SAMPLE_COLLECTIONS,
      memberships: SAMPLE_MEMBERSHIPS,
      sortOrder: "titleAsc",
      appliedFilter: {
        query: "ファンタジー",
        rootFolderId: null,
        readStatus: "all",
        tags: ["ファンタジー"],
      },
      syncPhase: "completed",
      lastSyncedAt: FIXED_SYNCED_AT,
      recentHistory: [],
    },
  },
};

/** 館内 L1 マイ書架（カスタム・スマートコレクション一覧）表示状態 */
export const WithCollections: Story = {
  name: "館内 L1 マイ書架（コレクション一覧）",
  args: {
    initialSnapshot: {
      driveSetupState: { kind: "ready" },
      initialViewMode: { kind: "wing", rootFolderId: "root-1" },
      initialWingNavigation: {
        activeL1StackId: "my-shelves",
        activeL2ParentStackId: null,
        activeL2StackId: null,
        shelfScrollPositions: {},
      },
      seriesItems: SAMPLE_SERIES_ITEMS,
      activeRoots: SAMPLE_ACTIVE_ROOTS,
      collections: SAMPLE_COLLECTIONS,
      memberships: SAMPLE_MEMBERSHIPS,
      selectedCollectionId: "col-fav",
      sortOrder: "lastReadDesc",
      syncPhase: "completed",
      lastSyncedAt: FIXED_SYNCED_AT,
      recentHistory: [],
    },
  },
};

/** 館内 L2 破損スマート棚の警告・条件編集導線表示状態 */
export const WithBrokenSmartCollection: Story = {
  name: "館内 L2 破損スマート棚（0件警告）",
  args: {
    initialSnapshot: {
      driveSetupState: { kind: "ready" },
      initialViewMode: { kind: "wing", rootFolderId: "root-1" },
      initialWingNavigation: {
        activeL1StackId: "my-shelves",
        activeL2ParentStackId: "my-shelves",
        activeL2StackId: "collection:col-smart-broken",
        shelfScrollPositions: {},
      },
      seriesItems: SAMPLE_SERIES_ITEMS,
      activeRoots: SAMPLE_ACTIVE_ROOTS,
      collections: SAMPLE_COLLECTIONS,
      memberships: SAMPLE_MEMBERSHIPS,
      selectedCollectionId: "col-smart-broken",
      sortOrder: "lastReadDesc",
      syncPhase: "completed",
      lastSyncedAt: FIXED_SYNCED_AT,
      recentHistory: [],
    },
  },
};

/** 棚を管理モーダルを開いた状態（背面 inert） */
export const WithCollectionManagerOpen: Story = {
  name: "棚を管理モーダル表示中",
  args: {
    initialSnapshot: {
      driveSetupState: { kind: "ready" },
      initialViewMode: { kind: "wing", rootFolderId: "root-1" },
      initialWingNavigation: {
        activeL1StackId: "my-shelves",
        activeL2ParentStackId: null,
        activeL2StackId: null,
        shelfScrollPositions: {},
      },
      seriesItems: SAMPLE_SERIES_ITEMS,
      activeRoots: SAMPLE_ACTIVE_ROOTS,
      collections: SAMPLE_COLLECTIONS,
      memberships: SAMPLE_MEMBERSHIPS,
      collectionManagerOpen: true,
      sortOrder: "lastReadDesc",
      syncPhase: "completed",
      lastSyncedAt: FIXED_SYNCED_AT,
      recentHistory: [],
    },
  },
};

/** 館内 3D 書架で本引き抜きプレビューモーダルを表示している状態（背面 inert） */
export const WithBookPulloutPreview: Story = {
  name: "本引き抜きプレビュー表示中",
  args: {
    initialSnapshot: {
      driveSetupState: { kind: "ready" },
      initialViewMode: { kind: "wing", rootFolderId: "root-1" },
      previewSeriesId: "series-frieren",
      seriesItems: SAMPLE_SERIES_ITEMS,
      activeRoots: SAMPLE_ACTIVE_ROOTS,
      collections: SAMPLE_COLLECTIONS,
      memberships: SAMPLE_MEMBERSHIPS,
      sortOrder: "lastReadDesc",
      syncPhase: "completed",
      lastSyncedAt: FIXED_SYNCED_AT,
      recentHistory: [],
    },
  },
};

/** 検索「棚へ →」ワープ到着直後の L2 詳細棚ハイライト表示状態 */
export const WithWarpHighlight: Story = {
  name: "検索ワープ到着（真鍮ハイライト）",
  args: {
    initialSnapshot: {
      driveSetupState: { kind: "ready" },
      initialViewMode: { kind: "wing", rootFolderId: "root-1" },
      initialWingNavigation: {
        activeL1StackId: "genre",
        activeL2ParentStackId: "genre",
        activeL2StackId: "genre:ファンタジー",
        shelfScrollPositions: {},
      },
      warpHighlightSeriesId: "series-dungeon",
      seriesItems: SAMPLE_SERIES_ITEMS,
      activeRoots: SAMPLE_ACTIVE_ROOTS,
      collections: SAMPLE_COLLECTIONS,
      memberships: SAMPLE_MEMBERSHIPS,
      sortOrder: "lastReadDesc",
      syncPhase: "completed",
      lastSyncedAt: FIXED_SYNCED_AT,
      recentHistory: [],
    },
  },
};

/** シークレット館表示 ON 時の第0層「書庫エントランス」状態（バナー＋鍵バッジ付き館カード） */
export const EntranceWithSecretModeOn: Story = {
  name: "書庫エントランス（シークレット表示ON）",
  args: {
    initialSnapshot: {
      driveSetupState: { kind: "ready" },
      initialViewMode: { kind: "entrance" },
      isSecretVisible: true,
      hasSecretRoots: true,
      seriesItems: SAMPLE_SERIES_ITEMS,
      activeRoots: [
        ...SAMPLE_ACTIVE_ROOTS,
        {
          folderId: "root-secret",
          folderName: "Private_Archive",
          displayName: "書庫奥室",
          resolvedName: "書庫奥室",
          iconPreset: "archive",
          themePreset: "violet",
          isSecret: true,
        },
      ],
      collections: SAMPLE_COLLECTIONS,
      memberships: SAMPLE_MEMBERSHIPS,
      sortOrder: "lastReadDesc",
      syncPhase: "completed",
      lastSyncedAt: FIXED_SYNCED_AT,
      recentHistory: [],
    },
  },
};

/** ローカル DB オープン・読み込み障害時のストレージエラーバナー表示状態（他空状態・セットアップバナー抑止） */
export const StorageDatabaseError: Story = {
  name: "ストレージ障害（DB読み込みエラー）",
  args: {
    initialSnapshot: {
      driveSetupState: { kind: "no-roots", email: "reader@example.com" },
      seriesItems: [],
      recentHistory: [],
      storageHealthState: {
        healthKind: "db-error",
        errorCode: "OpenFailedError",
      },
    },
  },
};

/** ローカル DB スキーマ移行エラー時のストレージエラーバナー表示状態 */
export const StorageMigrationError: Story = {
  name: "ストレージ障害（スキーマ移行エラー）",
  args: {
    initialSnapshot: {
      driveSetupState: { kind: "ready" },
      seriesItems: [],
      recentHistory: [],
      storageHealthState: {
        healthKind: "migration-error",
        errorCode: "VersionError",
      },
    },
  },
};

/** 連携済み空DBで appDataFolder にバックアップが見つかったときの復旧誘導バナー表示状態 */
export const CloudBackupRecoveryBannerVisible: Story = {
  name: "クラウドバックアップ復旧誘導バナー表示",
  args: {
    initialSnapshot: {
      driveSetupState: { kind: "no-roots", email: "reader@example.com" },
      seriesItems: [],
      recentHistory: [],
      storageHealthState: {
        healthKind: "empty-while-linked",
        errorCode: null,
      },
      cloudBackupRecoveryState: {
        latestBackup: {
          fileId: "bk-recovery-1",
          name: "ex-libris-backup-manual-1764073800000-a1b2c3d4.json.gz",
          kind: "manual",
          schemaVersion: 1,
          appVersion: "0.7.0",
          createdAt: Date.UTC(2026, 10, 25, 12, 30, 0),
          byteSize: 49_152,
          contentHash: "a".repeat(64),
          counts: {
            roots: 2,
            series: 12,
            volumes: 48,
            progress: 36,
            collections: 4,
            seriesCollections: 15,
            bookmarks: 7,
          },
        },
        backupCount: 2,
      },
    },
  },
};
