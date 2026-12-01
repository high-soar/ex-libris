import type { Meta, StoryObj } from "@storybook/react";
import { BookshelfHeader } from "./BookshelfHeader";

const meta: Meta<typeof BookshelfHeader> = {
  title: "Bookshelf/BookshelfHeader",
  component: BookshelfHeader,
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
    showEntranceButton: false,
    canSync: true,
    isSyncing: false,
    canSearch: true,
    hasActiveFilter: false,
    onReturnToEntrance: () => {},
    onOpenSettings: () => {},
    onSyncDrive: () => {},
    onOpenSearch: () => {},
  },
};

export default meta;
type Story = StoryObj<typeof BookshelfHeader>;

/** 第0層書庫エントランス時のヘッダー表示（エントランスボタン非表示・検索/同期/設定） */
export const Default: Story = {
  name: "初期状態（エントランス）",
};

/** 館内・全館絞り込み表示時のヘッダー（⌂ エントランス復帰ボタン表示） */
export const InWing: Story = {
  name: "館内表示（エントランス復帰ボタン表示）",
  args: {
    showEntranceButton: true,
  },
};

/** 検索フィルタ適用中のアクティブ強調状態 */
export const SearchFilterActive: Story = {
  name: "検索フィルタ適用中",
  args: {
    showEntranceButton: true,
    canSearch: true,
    hasActiveFilter: true,
  },
};

/** Google Drive 未連携またはルート未設定時の同期・検索ボタン非活性状態 */
export const SyncDisabled: Story = {
  name: "同期非活性状態（未連携・ルート未設定）",
  args: {
    showEntranceButton: false,
    canSync: false,
    isSyncing: false,
    canSearch: false,
  },
};

/** Google Drive 手動同期実行中のスピナー表示状態 */
export const Syncing: Story = {
  name: "Google Drive 同期実行中",
  args: {
    showEntranceButton: true,
    canSync: true,
    isSyncing: true,
  },
};
