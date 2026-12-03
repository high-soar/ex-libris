import type { Meta, StoryObj } from "@storybook/react";
import type { LibrarySubBayItem } from "../../shared/bookshelf/libraryStackModel";
import type { VolumeRecord } from "../../storage/types";
import { LibraryDirectoryBayList } from "./LibraryDirectoryBayList";

function makePreviewVolume(
  id: string,
  label: string,
  coverStatus: "pending" | "ready" | "error" = "pending",
): VolumeRecord {
  return {
    id,
    seriesId: `series-${id}`,
    volumeNumber: 1,
    volumeLabel: label,
    rawFileName: `${label}.cbz`,
    driveFileId: `drive-${id}`,
    parentFolderId: "folder-1",
    rootFolderId: "root-manga",
    fileSize: 28_000_000,
    md5Checksum: null,
    driveModifiedTime: 1_730_000_000_000,
    coverBlob: null,
    coverStatus,
    coverCropMode: "auto",
    coverPageIndex: 0,
    coverUpdatedAt: null,
    isTrashed: 0,
    addedAt: 1_730_000_000_000,
    updatedAt: 1_730_000_000_000,
  };
}

const GENRE_SUB_BAYS: readonly LibrarySubBayItem[] = [
  {
    kind: "books",
    id: "genre:ファンタジー",
    code: "A-01",
    title: "ファンタジー",
    subtitle: "ジャンル「ファンタジー」の作品",
    items: [],
    countLabel: "14 作品",
    description: "14 作品を収録",
    previewVolumes: [
      makePreviewVolume("v-1", "葬送のフリーレン 1", "pending"),
      makePreviewVolume("v-2", "ダンジョン飯 1", "error"),
      makePreviewVolume("v-3", "とんがり帽子のアトリエ 1", "pending"),
    ],
  },
  {
    kind: "books",
    id: "genre:SF",
    code: "A-02",
    title: "SF",
    subtitle: "ジャンル「SF」の作品",
    items: [],
    countLabel: "6 作品",
    description: "6 作品を収録",
    previewVolumes: [makePreviewVolume("v-4", "AKIRA 1", "pending")],
  },
];

const MY_SHELF_SUB_BAYS: readonly LibrarySubBayItem[] = [
  {
    kind: "books",
    id: "collection:col-fav",
    code: "MY-01",
    title: "お気に入り",
    subtitle: "カスタム棚",
    items: [],
    countLabel: "5 作品",
    description: "カスタム棚（手動登録作品）",
    previewVolumes: [makePreviewVolume("v-5", "星屑のアーカイバ 1")],
    collectionMeta: {
      collectionId: "col-fav",
      collectionKind: "manual",
      isBrokenSmartFilter: false,
    },
  },
  {
    kind: "books",
    id: "collection:col-smart",
    code: "MY-02",
    title: "未読ファンタジー",
    subtitle: "スマート棚",
    items: [],
    countLabel: "3 作品",
    description: "スマート棚（条件一致作品）",
    previewVolumes: [makePreviewVolume("v-6", "深淵図書館の司書 1")],
    collectionMeta: {
      collectionId: "col-smart",
      collectionKind: "smart",
      isBrokenSmartFilter: false,
    },
  },
  {
    kind: "books",
    id: "collection:col-broken",
    code: "MY-03",
    title: "破損したスマート棚",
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

const meta: Meta<typeof LibraryDirectoryBayList> = {
  title: "Bookshelf/LibraryDirectoryBayList",
  component: LibraryDirectoryBayList,
  parameters: {
    layout: "padded",
  },
  decorators: [
    (Story) => (
      <div className="min-h-screen bg-[#0b0f17] p-4 text-slate-100">
        <div className="mx-auto max-w-4xl">
          <Story />
        </div>
      </div>
    ),
  ],
  args: {
    stackId: "genre",
    subBays: GENRE_SUB_BAYS,
    observeCovers: true,
    hasActiveFilter: false,
    onSelectSubBay: () => {},
    onOpenManageCollections: () => {},
    onClearFilter: () => {},
  },
};

export default meta;
type Story = StoryObj<typeof LibraryDirectoryBayList>;

/** ジャンル書架配下の L2 小書架カード一覧 */
export const GenreSubBays: Story = {
  name: "ジャンル小書架一覧",
};

/** マイ書架配下の L2 小書架一覧（カスタム棚・スマート棚・破損スマート棚含む） */
export const MyShelvesWithBrokenSmart: Story = {
  name: "マイ書架（破損スマート棚含む）",
  args: {
    stackId: "my-shelves",
    subBays: MY_SHELF_SUB_BAYS,
  },
};

/** マイ書架にコレクションが 0 件の空状態案内 */
export const EmptyMyShelves: Story = {
  name: "マイ書架 0 件案内",
  args: {
    stackId: "my-shelves",
    subBays: [],
  },
};

/** フィルタ適用により L2 小書架が 0 件となった空状態案内 */
export const EmptyFilteredDirectory: Story = {
  name: "フィルタ適用時 0 件案内",
  args: {
    stackId: "title-kana",
    subBays: [],
    hasActiveFilter: true,
  },
};

const MANY_AUTHOR_SUB_BAYS: readonly LibrarySubBayItem[] = Array.from(
  { length: 8 },
  (_, index) => ({
    kind: "books",
    id: `author:著者${index + 1}`,
    code: `C-${String(index + 1).padStart(2, "0")}`,
    title: `サンプル著者 ${index + 1}`,
    subtitle: `著者「サンプル著者 ${index + 1}」の作品`,
    items: [],
    countLabel: `${(index + 1) * 2} 作品`,
    description: `${(index + 1) * 2} 作品を収録`,
    previewVolumes: [
      makePreviewVolume(`va-${index + 1}`, `代表作 ${index + 1}`, "pending"),
    ],
  }),
);

/** 1列仮想化（木製棚板付き・先頭2段のみマウント） */
export const VirtualizedSingleColumn: Story = {
  name: "1列仮想化（木製棚板）",
  args: {
    stackId: "author",
    subBays: MANY_AUTHOR_SUB_BAYS,
    virtualWindow: {
      columns: 1,
      tierCount: 8,
      tierHeightPx: 112,
      startTier: 1,
      endTier: 3,
      offsetTopPx: 112,
      totalHeightPx: 8 * 112 + 16,
      visibleItemStartIndex: 1,
      visibleItemEndIndex: 3,
    },
  },
};

/** 2列仮想化（タブレット向け・木製棚板付き） */
export const VirtualizedTwoColumns: Story = {
  name: "2列仮想化（木製棚板）",
  args: {
    stackId: "author",
    subBays: MANY_AUTHOR_SUB_BAYS,
    virtualWindow: {
      columns: 2,
      tierCount: 4,
      tierHeightPx: 112,
      startTier: 0,
      endTier: 2,
      offsetTopPx: 0,
      totalHeightPx: 4 * 112 + 16,
      visibleItemStartIndex: 0,
      visibleItemEndIndex: 5,
    },
  },
};
