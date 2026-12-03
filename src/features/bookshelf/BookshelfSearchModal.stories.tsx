import type { Meta, StoryObj } from "@storybook/react";
import { EMPTY_BOOKSHELF_FILTER_CRITERIA } from "../../shared/bookshelf/bookshelfSearchEngine";
import type { ReadStatus, VolumeRecord } from "../../storage/types";
import { BookshelfSearchModal } from "./BookshelfSearchModal";
import type {
  BookshelfRootOption,
  BookshelfSeriesCardItem,
} from "./bookshelfViewModel";

const FIXED_TIMESTAMP = Date.UTC(2026, 10, 25, 12, 0, 0);

function createSampleVolume(
  seriesId: string,
  volumeId: string,
  rootFolderId: string,
): VolumeRecord {
  return {
    id: volumeId,
    seriesId,
    volumeNumber: 1,
    volumeLabel: "第1巻",
    rawFileName: `${seriesId}-01.cbz`,
    driveFileId: `drive-${volumeId}`,
    parentFolderId: rootFolderId,
    rootFolderId,
    fileSize: 10_485_760,
    md5Checksum: `md5-${volumeId}`,
    driveModifiedTime: FIXED_TIMESTAMP,
    coverBlob: null,
    coverStatus: "pending",
    coverCropMode: "auto",
    coverPageIndex: 0,
    coverUpdatedAt: null,
    isTrashed: 0,
    addedAt: FIXED_TIMESTAMP,
    updatedAt: FIXED_TIMESTAMP,
  };
}

function createSampleSeriesItem(params: {
  readonly seriesId: string;
  readonly title: string;
  readonly titleReading: string;
  readonly authors: readonly string[];
  readonly publisher?: string;
  readonly label?: string;
  readonly tags?: readonly string[];
  readonly volumeCount?: number;
  readonly completedCount?: number;
  readonly readStatus?: ReadStatus;
  readonly rootFolderIds?: readonly string[];
  readonly quickLaunchLabel?: string;
}): BookshelfSeriesCardItem {
  const rootFolderIds = params.rootFolderIds ?? ["root-main"];
  const primaryRootId = rootFolderIds[0] ?? "root-main";
  const volumeId = `vol-${params.seriesId}-01`;
  const volumeCount = params.volumeCount ?? 10;
  const readStatus = params.readStatus ?? "unread";
  const representativeVolume = createSampleVolume(
    params.seriesId,
    volumeId,
    primaryRootId,
  );
  const quickLaunchKind =
    readStatus === "reading"
      ? "continue"
      : readStatus === "completed"
        ? "reread"
        : "start";
  return {
    seriesId: params.seriesId,
    title: params.title,
    titleReading: params.titleReading,
    authors: params.authors,
    publisher: params.publisher ?? "KADOKAWA",
    label: params.label ?? "ハルタコミックス",
    tags: params.tags ?? [],
    volumeCount,
    completedCount: params.completedCount ?? 0,
    readStatus,
    rootFolderIds,
    lastReadAt: readStatus === "unread" ? null : FIXED_TIMESTAMP,
    latestVolumeAddedAt: FIXED_TIMESTAMP,
    seriesAddedAt: FIXED_TIMESTAMP,
    representativeVolume,
    quickLaunchVolume: representativeVolume,
    quickLaunchVolumeId: volumeId,
    quickLaunchKind,
    quickLaunchProgressPercent: quickLaunchKind === "continue" ? 50 : null,
    quickLaunchLabel: params.quickLaunchLabel ?? "読む (第1巻)",
    volumeCountByRootFolderId: { [primaryRootId]: volumeCount },
  };
}

const SAMPLE_ROOTS: readonly BookshelfRootOption[] = [
  {
    folderId: "root-main",
    folderName: "メイン書庫",
    displayName: "マンガ本館",
    resolvedName: "マンガ本館",
    iconPreset: "manga",
    themePreset: "amber",
  },
  {
    folderId: "root-fantasy",
    folderName: "ファンタジー書庫",
    displayName: "ファンタジー館",
    resolvedName: "ファンタジー館",
    iconPreset: "star",
    themePreset: "emerald",
  },
];

const SAMPLE_ITEMS: readonly BookshelfSeriesCardItem[] = [
  createSampleSeriesItem({
    seriesId: "series-dungeon",
    title: "ダンジョン飯",
    titleReading: "だんじょんめし",
    authors: ["九井諒子"],
    tags: ["ファンタジー", "グルメ"],
    volumeCount: 14,
    completedCount: 6,
    readStatus: "reading",
    rootFolderIds: ["root-fantasy"],
    quickLaunchLabel: "続きを読む (第7巻)",
  }),
  createSampleSeriesItem({
    seriesId: "series-akira",
    title: "AKIRA",
    titleReading: "あきら",
    authors: ["大友克洋"],
    publisher: "講談社",
    label: "KCデラックス",
    tags: ["SF", "アクション"],
    volumeCount: 6,
    completedCount: 6,
    readStatus: "completed",
    rootFolderIds: ["root-main"],
    quickLaunchLabel: "最初から読む",
  }),
  createSampleSeriesItem({
    seriesId: "series-untitled-author",
    title: "無名アンソロジー",
    titleReading: "むめいあんそろじー",
    authors: [],
    tags: ["短編集"],
    volumeCount: 1,
    completedCount: 0,
    readStatus: "unread",
    rootFolderIds: ["root-main"],
    quickLaunchLabel: "読む (第1巻)",
  }),
];

const OVERFLOW_ITEMS: readonly BookshelfSeriesCardItem[] = Array.from(
  { length: 55 },
  (_, index) =>
    createSampleSeriesItem({
      seriesId: `series-overflow-${String(index + 1).padStart(3, "0")}`,
      title: `蔵書シリーズ ${index + 1}`,
      titleReading: `ぞうしょしりーず ${index + 1}`,
      authors: [`著者 ${index + 1}`],
      tags: ["ファンタジー"],
      volumeCount: 5,
      completedCount: 0,
      readStatus: "unread",
      rootFolderIds: ["root-main"],
    }),
);

const MANY_TAGS: readonly string[] = [
  "SF",
  "アクション",
  "アドベンチャー",
  "異世界",
  "医療",
  "音楽",
  "学園",
  "ギャグ",
  "グルメ",
  "群像劇",
  "現代劇",
  "コメディ",
  "サスペンス",
  "時代劇",
  "社会派",
  "青春",
  "スポーツ",
  "ダークファンタジー",
  "短編集",
  "伝奇",
  "動物",
  "日常",
  "人間ドラマ",
  "バトル",
  "ファンタジー",
  "ホラー",
  "ミステリー",
  "メカ",
  "モンスター",
  "料理",
  "歴史",
  "恋愛",
  "ロボット",
  "ワンショット",
  "4コマ",
];

const meta: Meta<typeof BookshelfSearchModal> = {
  title: "Bookshelf/BookshelfSearchModal",
  component: BookshelfSearchModal,
  parameters: {
    layout: "fullscreen",
  },
  decorators: [
    (Story) => (
      <div className="min-h-screen bg-slate-950 text-slate-100">
        <Story />
      </div>
    ),
  ],
  args: {
    isOpen: true,
    criteria: EMPTY_BOOKSHELF_FILTER_CRITERIA,
    activeRoots: SAMPLE_ROOTS,
    availableTags: ["SF", "アクション", "グルメ", "ファンタジー", "短編集"],
    matchedItems: SAMPLE_ITEMS,
    totalSeriesCount: SAMPLE_ITEMS.length,
    onChangeCriteria: () => {},
    onResetCriteria: () => {},
    onApplyToBookshelf: () => {},
    onOpenDetail: () => {},
    onQuickRead: () => {},
    onWarpToShelf: () => {},
    onClose: () => {},
  },
};

export default meta;
type Story = StoryObj<typeof BookshelfSearchModal>;

/** 検索ダイアログの初期状態（全件表示・フィルタ未指定） */
export const Default: Story = {
  name: "初期状態（全件表示）",
};

/** キーワード・ルートフォルダ・読書状態・複数タグによる複合絞り込み状態 */
export const FilteredWithTags: Story = {
  name: "複合絞り込み状態",
  args: {
    criteria: {
      query: "ダンジョン",
      rootFolderId: "root-fantasy",
      readStatus: "reading",
      tags: ["ファンタジー", "グルメ"],
    },
    matchedItems: [SAMPLE_ITEMS[0]!],
    totalSeriesCount: SAMPLE_ITEMS.length,
  },
};

/** 大量タグ（35件）存在時のタグ領域独立スクロール＆ダイアログ内収容状態 */
export const WithManyTags: Story = {
  name: "大量タグ表示（独立スクロール）",
  args: {
    criteria: {
      query: "",
      rootFolderId: null,
      readStatus: "all",
      tags: ["ファンタジー", "グルメ"],
    },
    availableTags: MANY_TAGS,
    matchedItems: SAMPLE_ITEMS,
    totalSeriesCount: SAMPLE_ITEMS.length,
  },
};

/** 50件超過時の上位50件プレビューおよび超過案内表示 */
export const OverflowPreview: Story = {
  name: "50件超過プレビュー表示",
  args: {
    matchedItems: OVERFLOW_ITEMS,
    totalSeriesCount: 120,
  },
};

/** 一致する作品が0件のときの空状態案内 */
export const EmptyResults: Story = {
  name: "検索結果0件",
  args: {
    criteria: {
      query: "存在しない作品名",
      rootFolderId: null,
      readStatus: "all",
      tags: [],
    },
    availableTags: [],
    matchedItems: [],
    totalSeriesCount: SAMPLE_ITEMS.length,
  },
};

/** スマート棚保存ボタン表示（通常モード・条件指定時） */
export const SmartSaveReady: Story = {
  name: "スマート棚保存ボタン表示",
  args: {
    criteria: {
      query: "ダンジョン",
      rootFolderId: "root-fantasy",
      readStatus: "reading",
      tags: ["ファンタジー"],
    },
    matchedItems: [SAMPLE_ITEMS[0]!],
    totalSeriesCount: SAMPLE_ITEMS.length,
    onSaveAsSmartCollection: () => {},
  },
};

/** スマート棚の条件編集モード */
export const EditingSmartCollection: Story = {
  name: "スマート棚の条件編集モード",
  args: {
    criteria: {
      query: "",
      rootFolderId: "root-fantasy",
      readStatus: "reading",
      tags: ["ファンタジー"],
    },
    matchedItems: [SAMPLE_ITEMS[0]!],
    totalSeriesCount: SAMPLE_ITEMS.length,
    editingSmartCollection: {
      id: "col-smart-1",
      name: "ファンタジー読書中",
    },
    onUpdateSmartCollection: () => {},
  },
};

/** 失効済みルートフォルダ・失効タグ条件を保持したスマート棚の条件編集モード */
export const EditingSmartCollectionWithMissingRoot: Story = {
  name: "スマート棚編集モード（失効ルート・失効タグ）",
  args: {
    criteria: {
      query: "",
      rootFolderId: "root-deleted",
      readStatus: "all",
      tags: ["失効タグ"],
    },
    matchedItems: [],
    totalSeriesCount: SAMPLE_ITEMS.length,
    editingSmartCollection: {
      id: "col-smart-stale",
      name: "旧書庫の未読",
    },
    onUpdateSmartCollection: () => {},
  },
};

/** スマート棚保存中（閉鎖抑止） */
export const SavingSmartCollection: Story = {
  name: "スマート棚保存中（閉鎖抑止）",
  args: {
    criteria: {
      query: "",
      rootFolderId: "root-fantasy",
      readStatus: "reading",
      tags: ["ファンタジー"],
    },
    matchedItems: [SAMPLE_ITEMS[0]!],
    totalSeriesCount: SAMPLE_ITEMS.length,
    editingSmartCollection: {
      id: "col-smart-1",
      name: "ファンタジー読書中",
    },
    isSavingSmartCollection: true,
    onUpdateSmartCollection: () => {},
  },
};

/** スマート棚エラー表示 */
export const SmartCollectionError: Story = {
  name: "スマート棚エラー表示",
  args: {
    criteria: {
      query: "",
      rootFolderId: "root-fantasy",
      readStatus: "reading",
      tags: ["ファンタジー"],
    },
    matchedItems: [SAMPLE_ITEMS[0]!],
    totalSeriesCount: SAMPLE_ITEMS.length,
    editingSmartCollection: {
      id: "col-smart-1",
      name: "ファンタジー読書中",
    },
    smartCollectionErrorMessage: "スマート棚の更新に失敗しました。",
    onUpdateSmartCollection: () => {},
  },
};

/** ダイアログが閉じている状態（DOM非出力） */
export const Closed: Story = {
  name: "閉鎖状態",
  tags: ["skip-vrt"],
  args: {
    isOpen: false,
  },
};
