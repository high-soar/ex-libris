import type { Meta, StoryObj } from "@storybook/react";
import type {
  LibraryL1Stack,
  LibrarySubBayItem,
} from "../../shared/bookshelf/libraryStackModel";
import type { VolumeRecord } from "../../storage/types";
import type { BookshelfSeriesCardItem } from "./bookshelfViewModel";
import { LibraryKineticStage } from "./LibraryKineticStage";

function makeVolume(id: string, seriesId: string, label: string): VolumeRecord {
  return {
    id,
    seriesId,
    volumeNumber: 1,
    volumeLabel: label,
    rawFileName: `${label}.cbz`,
    driveFileId: `drive-${id}`,
    parentFolderId: "folder-1",
    rootFolderId: "root-manga",
    fileSize: 32_000_000,
    md5Checksum: null,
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

const SAMPLE_SERIES: readonly BookshelfSeriesCardItem[] = [
  {
    seriesId: "s-1",
    title: "葬送のフリーレン",
    titleReading: "そうそうのふりーれん",
    authors: ["山田鐘人"],
    publisher: "小学館",
    label: "少年サンデーコミックス",
    tags: ["ファンタジー"],
    rootFolderIds: ["root-manga"],
    volumeCount: 12,
    completedCount: 5,
    readStatus: "reading",
    lastReadAt: 1_730_500_000_000,
    latestVolumeAddedAt: 1_730_100_000_000,
    seriesAddedAt: 1_730_000_000_000,
    representativeVolume: makeVolume("v-1", "s-1", "第1巻"),
    quickLaunchVolume: makeVolume("v-6", "s-1", "第6巻"),
    quickLaunchVolumeId: "v-6",
    quickLaunchKind: "continue",
    quickLaunchProgressPercent: 42,
    quickLaunchLabel: "続きを読む (第6巻)",
    volumeCountByRootFolderId: { "root-manga": 12 },
  },
  {
    seriesId: "s-2",
    title: "ダンジョン飯",
    titleReading: "だんじょんめし",
    authors: ["九井諒子"],
    publisher: "KADOKAWA",
    label: "ハルタコミックス",
    tags: ["ファンタジー"],
    rootFolderIds: ["root-manga"],
    volumeCount: 14,
    completedCount: 0,
    readStatus: "unread",
    lastReadAt: null,
    latestVolumeAddedAt: 1_730_200_000_000,
    seriesAddedAt: 1_730_000_000_000,
    representativeVolume: makeVolume("v-2", "s-2", "第1巻"),
    quickLaunchVolume: makeVolume("v-2", "s-2", "第1巻"),
    quickLaunchVolumeId: "v-2",
    quickLaunchKind: "start",
    quickLaunchProgressPercent: null,
    quickLaunchLabel: "読む (第1巻)",
    volumeCountByRootFolderId: { "root-manga": 14 },
  },
];

const GENRE_SUB_BAYS: readonly LibrarySubBayItem[] = [
  {
    kind: "books",
    id: "genre:ファンタジー",
    code: "A-01",
    title: "ファンタジー",
    subtitle: "ジャンル「ファンタジー」の作品",
    items: SAMPLE_SERIES,
    countLabel: "2 作品",
    description: "2 作品を収録",
    previewVolumes: [
      SAMPLE_SERIES[0]!.representativeVolume,
      SAMPLE_SERIES[1]!.representativeVolume,
    ],
  },
  {
    kind: "books",
    id: "genre:SF",
    code: "A-02",
    title: "SF",
    subtitle: "ジャンル「SF」の作品",
    items: [SAMPLE_SERIES[0]!],
    countLabel: "1 作品",
    description: "1 作品を収録",
    previewVolumes: [SAMPLE_SERIES[0]!.representativeVolume],
  },
];

const MY_SHELF_SUB_BAYS: readonly LibrarySubBayItem[] = [
  {
    kind: "books",
    id: "collection:col-fav",
    code: "MY-01",
    title: "お気に入り",
    subtitle: "カスタム棚",
    items: [SAMPLE_SERIES[0]!],
    countLabel: "1 作品",
    description: "カスタム棚（手動登録作品）",
    previewVolumes: [SAMPLE_SERIES[0]!.representativeVolume],
    collectionMeta: {
      collectionId: "col-fav",
      collectionKind: "manual",
      isBrokenSmartFilter: false,
    },
  },
];

const L1_STACKS: readonly LibraryL1Stack[] = [
  {
    kind: "books",
    id: "reading-desk",
    code: "DESK-01",
    title: "閲覧デスク",
    subtitle: "館内のすべての作品・すぐ続きを開く",
    items: SAMPLE_SERIES,
  },
  {
    kind: "directory",
    id: "genre",
    code: "AISLE-A",
    title: "ジャンル書架",
    subtitle: "タグ・ジャンル別の詳細棚へ潜る",
    children: GENRE_SUB_BAYS,
  },
  {
    kind: "directory",
    id: "my-shelves",
    code: "MY-SHELF",
    title: "マイ書架",
    subtitle: "カスタム棚・スマート棚へ潜る",
    children: MY_SHELF_SUB_BAYS,
  },
];

const BROKEN_SMART_L2: readonly LibrarySubBayItem[] = [
  {
    kind: "books",
    id: "collection:col-broken",
    code: "MY-01",
    title: "破損スマート棚",
    subtitle: "スマート棚",
    items: [],
    countLabel: "0 作品",
    description: "検索条件が破損しているため再設定が必要です",
    previewVolumes: [],
    collectionMeta: {
      collectionId: "col-broken",
      collectionKind: "smart",
      isBrokenSmartFilter: true,
    },
  },
];

const EMPTY_COLLECTION_L2: readonly LibrarySubBayItem[] = [
  {
    kind: "books",
    id: "collection:col-empty",
    code: "MY-01",
    title: "空のカスタム棚",
    subtitle: "カスタム棚",
    items: [],
    countLabel: "0 作品",
    description: "カスタム棚（手動登録作品）",
    previewVolumes: [],
    collectionMeta: {
      collectionId: "col-empty",
      collectionKind: "manual",
      isBrokenSmartFilter: false,
    },
  },
];

const FILTERED_EMPTY_L2: readonly LibrarySubBayItem[] = [
  {
    kind: "books",
    id: "genre:該当なし",
    code: "A-01",
    title: "該当なし棚",
    subtitle: "ジャンル「該当なし」の作品",
    items: [],
    countLabel: "0 作品",
    description: "0 作品を収録",
    previewVolumes: [],
  },
];

const meta: Meta<typeof LibraryKineticStage> = {
  title: "Bookshelf/LibraryKineticStage",
  component: LibraryKineticStage,
  parameters: {
    layout: "fullscreen",
  },
  decorators: [
    (Story) => (
      <div className="flex h-[640px] w-full flex-col bg-[#0b0f17] text-slate-100">
        <Story />
      </div>
    ),
  ],
  args: {
    depth: 1,
    visibleStacks: L1_STACKS,
    activeIndex: 0,
    sortOrder: "lastReadDesc",
    hasActiveFilter: false,
    savedScrollTop: 0,
    prefersReducedMotion: false,
    isTabletOrWider: false,
    onSelectStack: () => {},
    onStepStack: () => {},
    onDiveIntoSubBay: () => {},
    onRiseToL1: () => {},
    onChangeSortOrder: () => {},
    onSelectBook: () => {},
    onConsumeWarpScroll: () => {},
    onVisibleWindowKeyChange: () => {},
    onOpenManageCollections: () => {},
    onEditBrokenSmartCollection: () => {},
    onClearFilter: () => {},
    onShelfScrollTopChange: () => {},
  },
};

export default meta;
type Story = StoryObj<typeof LibraryKineticStage>;

/** L1 閲覧デスク（作品表示型書架） */
export const L1ReadingDesk: Story = {
  name: "L1 閲覧デスク",
};

/** L1 ジャンル書架（ディレクトリ型書架） */
export const L1GenreDirectory: Story = {
  name: "L1 ジャンル書架",
  args: {
    activeIndex: 1,
  },
};

/** L1 マイ書架（棚管理ボタン付きディレクトリ型書架） */
export const L1MyShelvesDirectory: Story = {
  name: "L1 マイ書架",
  args: {
    activeIndex: 2,
  },
};

/** L2 詳細棚（作品一覧・同階層左右書架あり） */
export const L2SubBayBooks: Story = {
  name: "L2 詳細棚表示",
  args: {
    depth: 2,
    visibleStacks: GENRE_SUB_BAYS,
    activeIndex: 0,
  },
};

/** L2 詳細棚ワープハイライト表示（検索「棚へ →」到着直後の真鍮枠ハイライト） */
export const L2WarpHighlight: Story = {
  name: "L2 詳細棚ワープハイライト",
  args: {
    depth: 2,
    visibleStacks: GENRE_SUB_BAYS,
    activeIndex: 0,
    activeShelfKey: "L2:genre:genre:ファンタジー",
    warpHighlightSeriesId: "s-2",
  },
};

/** L2 破損スマート棚 0 件時の空状態（条件編集・親書架へ戻る導線） */
export const L2BrokenSmartCollectionEmpty: Story = {
  name: "L2 破損スマート棚 0 件",
  args: {
    depth: 2,
    visibleStacks: BROKEN_SMART_L2,
    activeIndex: 0,
  },
};

/** L2 フィルタ適用 0 件時の空状態（絞り込み解除・親書架へ戻る導線） */
export const L2FilteredEmpty: Story = {
  name: "L2 フィルタ適用 0 件",
  args: {
    depth: 2,
    visibleStacks: FILTERED_EMPTY_L2,
    activeIndex: 0,
    hasActiveFilter: true,
  },
};

/** L2 空コレクション 0 件時の空状態（棚管理・親書架へ戻る導線） */
export const L2EmptyCollection: Story = {
  name: "L2 空コレクション 0 件",
  args: {
    depth: 2,
    visibleStacks: EMPTY_COLLECTION_L2,
    activeIndex: 0,
  },
};
