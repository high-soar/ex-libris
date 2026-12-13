import type { Meta, StoryObj } from "@storybook/react";
import type { BookmarkRecord } from "../../storage/types";
import { ReaderBookmarkSheet } from "./ReaderBookmarkSheet";

const SAMPLE_BOOKMARKS: readonly BookmarkRecord[] = [
  {
    id: "bm-3",
    volumeId: "vol-1",
    pageIndex: 47,
    note: "魔王城へ突入する見開きシーン・構図メモ",
    createdAt: 1_730_000_300_000,
    updatedAt: 1_730_000_300_000,
    deletedAt: null,
  },
  {
    id: "bm-1",
    volumeId: "vol-1",
    pageIndex: 4,
    note: "キャラクター初登場",
    createdAt: 1_730_000_100_000,
    updatedAt: 1_730_000_100_000,
    deletedAt: null,
  },
  {
    id: "bm-2",
    volumeId: "vol-1",
    pageIndex: 18,
    note: "",
    createdAt: 1_730_000_200_000,
    updatedAt: 1_730_000_200_000,
    deletedAt: null,
  },
];

const meta: Meta<typeof ReaderBookmarkSheet> = {
  title: "Reader/ReaderBookmarkSheet",
  component: ReaderBookmarkSheet,
  parameters: {
    layout: "fullscreen",
  },
  decorators: [
    (Story) => (
      <div className="relative h-screen w-screen bg-black">
        <Story />
      </div>
    ),
  ],
  args: {
    isOpen: true,
    currentPageIndex: 0,
    bookmarks: [],
    isSavingBookmark: false,
    deletingBookmarkId: null,
    statusMessage: null,
    errorMessage: null,
    onSaveBookmark: () => {},
    onDeleteBookmark: () => {},
    onJumpToBookmark: () => {},
    onClose: () => {},
  },
};

export default meta;
type Story = StoryObj<typeof ReaderBookmarkSheet>;

/** しおりボトムシート非表示状態（フルスクリーン閲覧中） */
export const Closed: Story = {
  name: "しおりシート（非表示）",
  tags: ["skip-vrt"],
  args: {
    isOpen: false,
  },
};

/** しおり0件かつ現在ページ未登録時の初期フォーム状態 */
export const EmptyCurrentPage: Story = {
  name: "しおりシート（未登録・0件）",
  args: {
    isOpen: true,
    currentPageIndex: 0,
    bookmarks: [],
  },
};

/** 複数しおり登録済みかつ現在ページが登録済みの表示状態 */
export const WithBookmarksAndCurrentRegistered: Story = {
  name: "しおりシート（登録済み・一覧表示）",
  args: {
    isOpen: true,
    currentPageIndex: 47,
    bookmarks: SAMPLE_BOOKMARKS,
  },
};

/** しおり保存・削除実行中の優先度1操作ロック状態 */
export const SavingLocked: Story = {
  name: "しおりシート（保存・削除中ロック）",
  args: {
    isOpen: true,
    currentPageIndex: 47,
    bookmarks: SAMPLE_BOOKMARKS,
    isSavingBookmark: true,
    deletingBookmarkId: "bm-2",
  },
};

/** 結果通知メッセージおよびエラーアラート表示状態 */
export const ErrorAndStatus: Story = {
  name: "しおりシート（通知・エラー表示）",
  args: {
    isOpen: true,
    currentPageIndex: 11,
    bookmarks: SAMPLE_BOOKMARKS,
    statusMessage: "このページにしおりを追加しました",
    errorMessage: "しおりの削除に失敗しました",
  },
};
