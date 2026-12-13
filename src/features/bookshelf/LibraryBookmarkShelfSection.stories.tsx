import type { Meta, StoryObj } from "@storybook/react";
import type {
  BookmarkRecord,
  CoverStatus,
  VolumeRecord,
} from "../../storage/types";
import type { EntranceBookmarkItem } from "./bookshelfViewModel";
import { LibraryBookmarkShelfSection } from "./LibraryBookmarkShelfSection";

function createSampleVolume(
  id: string,
  seriesId: string,
  volumeLabel: string,
  rootFolderId: string,
  coverStatus: CoverStatus,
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
    coverStatus,
    coverCropMode: "auto",
    coverPageIndex: 0,
    coverUpdatedAt: coverStatus === "pending" ? null : 1_730_000_000_000,
    isTrashed: 0,
    addedAt: 1_730_000_000_000,
    updatedAt: 1_730_000_000_000,
  };
}

function createSampleBookmarkItem(
  index: number,
  options: {
    readonly seriesTitle: string;
    readonly volumeLabel: string;
    readonly wingName: string;
    readonly pageIndex: number;
    readonly note: string;
    readonly coverStatus: CoverStatus;
  },
): EntranceBookmarkItem {
  const id = `bm-${index}`;
  const seriesId = `series-${index}`;
  const volumeId = `vol-${index}`;
  const rootFolderId = index % 2 === 0 ? "root-1" : "root-2";
  const bookmark: BookmarkRecord = {
    id,
    volumeId,
    pageIndex: options.pageIndex,
    note: options.note,
    createdAt: 1_730_000_000_000 - index * 1_000,
    updatedAt: 1_730_000_100_000 - index * 1_000,
    deletedAt: null,
  };
  return {
    bookmark,
    seriesId,
    seriesTitle: options.seriesTitle,
    volume: createSampleVolume(
      volumeId,
      seriesId,
      options.volumeLabel,
      rootFolderId,
      options.coverStatus,
    ),
    wingName: options.wingName,
    sortActivityAt: 1_730_000_500_000 - index * 1_000,
  };
}

const DEFAULT_ITEMS: readonly EntranceBookmarkItem[] = [
  createSampleBookmarkItem(1, {
    seriesTitle: "葬送のフリーレン",
    volumeLabel: "第6巻",
    wingName: "マンガ本館",
    pageIndex: 23,
    note: "魔王城への出発シーン・あとで見返す",
    coverStatus: "pending",
  }),
  createSampleBookmarkItem(2, {
    seriesTitle: "ダンジョン飯",
    volumeLabel: "第1巻",
    wingName: "マンガ本館",
    pageIndex: 11,
    note: "",
    coverStatus: "ready",
  }),
  createSampleBookmarkItem(3, {
    seriesTitle: "AKIRA",
    volumeLabel: "第3巻",
    wingName: "画集・特設館",
    pageIndex: 104,
    note: "とても長い一言メモが設定されている場合でも1行で省略表示されレイアウトを崩さないことの確認用サンプルテキスト",
    coverStatus: "error",
  }),
];

const OVERFLOW_ITEMS: readonly EntranceBookmarkItem[] = [
  ...DEFAULT_ITEMS,
  createSampleBookmarkItem(4, {
    seriesTitle: "よつばと！",
    volumeLabel: "第15巻",
    wingName: "マンガ本館",
    pageIndex: 44,
    note: "キャンプ回",
    coverStatus: "pending",
  }),
  createSampleBookmarkItem(5, {
    seriesTitle: "蟲師",
    volumeLabel: "第4巻",
    wingName: "資料・書庫館",
    pageIndex: 7,
    note: "",
    coverStatus: "ready",
  }),
  createSampleBookmarkItem(6, {
    seriesTitle: "プラネテス",
    volumeLabel: "第2巻",
    wingName: "SF特設館",
    pageIndex: 87,
    note: "デブリ回収シーン",
    coverStatus: "pending",
  }),
  createSampleBookmarkItem(7, {
    seriesTitle: "少女終末旅行",
    volumeLabel: "第5巻",
    wingName: "マンガ本館",
    pageIndex: 18,
    note: "雨音のページ",
    coverStatus: "ready",
  }),
];

const meta: Meta<typeof LibraryBookmarkShelfSection> = {
  title: "Bookshelf/LibraryBookmarkShelfSection",
  component: LibraryBookmarkShelfSection,
  parameters: {
    layout: "fullscreen",
  },
  decorators: [
    (Story) => (
      <div className="min-h-screen bg-[#0b0f17] p-4 text-slate-100 sm:p-6">
        <div className="mx-auto max-w-3xl">
          <Story />
        </div>
      </div>
    ),
  ],
  args: {
    items: DEFAULT_ITEMS,
    deletingBookmarkId: null,
    errorMessage: null,
    initialExpanded: false,
    onOpenBookmark: () => {},
    onDeleteBookmark: () => {},
  },
};

export default meta;
type Story = StoryObj<typeof LibraryBookmarkShelfSection>;

/** しおり 0 件時の非表示状態 */
export const Empty: Story = {
  name: "対象なし（非表示）",
  tags: ["skip-vrt"],
  args: {
    items: [],
  },
};

/** 初期上限 5 件以内（3 件）のしおりクイックジャンプ枠 */
export const Default: Story = {
  name: "標準表示（3件・メモ有無混在）",
};

/** 6 件以上（7 件）の折りたたみ状態 */
export const OverflowCollapsed: Story = {
  name: "6件以上（折りたたみ時・5件表示）",
  args: {
    items: OVERFLOW_ITEMS,
    initialExpanded: false,
  },
};

/** 6 件以上（7 件）の全件展開状態 */
export const OverflowExpanded: Story = {
  name: "6件以上（全件展開時・7件表示）",
  args: {
    items: OVERFLOW_ITEMS,
    initialExpanded: true,
  },
};

/** 削除実行中ロックおよび削除失敗インラインアラート表示状態 */
export const DeletingAndError: Story = {
  name: "削除中ガード・エラー警告表示",
  args: {
    items: DEFAULT_ITEMS,
    deletingBookmarkId: "bm-1",
    errorMessage: "しおりの削除に失敗しました",
  },
};
