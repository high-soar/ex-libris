import type { Meta, StoryObj } from "@storybook/react";
import { CoverBackupDeleteModal } from "./CoverBackupDeleteModal";

const noop = () => {};

const meta: Meta<typeof CoverBackupDeleteModal> = {
  title: "Settings/CoverBackupDeleteModal",
  component: CoverBackupDeleteModal,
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
    syncedCoverCount: 120,
    syncedTotalBytes: 8_388_608,
    isDeleting: false,
    onConfirm: noop,
    onClose: noop,
  },
};

export default meta;
type Story = StoryObj<typeof CoverBackupDeleteModal>;

/** モーダル非表示状態（isOpen=false で null を返却） */
export const Closed: Story = {
  name: "非表示",
  tags: ["skip-vrt"],
  args: {
    isOpen: false,
  },
};

/** クラウド表紙データ削除確認モーダル表示状態（保存サマリあり・自動OFFチェック既定ON） */
export const Open: Story = {
  name: "確認モーダル表示",
};

/** 保存サマリが 0 件の状態で削除確認モーダルを展開した状態 */
export const OpenEmptySummary: Story = {
  name: "確認モーダル表示（保存サマリなし）",
  args: {
    syncedCoverCount: 0,
    syncedTotalBytes: 0,
  },
};

/** クラウド表紙データ削除実行中状態（全操作および背景クリック閉鎖をロック） */
export const Deleting: Story = {
  name: "削除実行中（操作ロック）",
  args: {
    isDeleting: true,
  },
};
