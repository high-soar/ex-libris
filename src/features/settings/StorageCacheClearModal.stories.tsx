import type { Meta, StoryObj } from "@storybook/react";
import { StorageCacheClearModal } from "./StorageCacheClearModal";

const noop = () => {};

const meta: Meta<typeof StorageCacheClearModal> = {
  title: "Settings/StorageCacheClearModal",
  component: StorageCacheClearModal,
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
    cachedCoverCount: 840,
    zipIndexCacheCount: 95,
    isClearing: false,
    onConfirm: noop,
    onClose: noop,
  },
};

export default meta;
type Story = StoryObj<typeof StorageCacheClearModal>;

/** キャッシュクリア確認モーダル表示状態 */
export const Open: Story = {
  name: "確認モーダル表示",
};

/** キャッシュクリア実行中状態（ボタンおよび背景タップをロック） */
export const Clearing: Story = {
  name: "クリア実行中（操作ロック）",
  args: {
    isClearing: true,
  },
};

/** モーダル非表示状態 */
export const Closed: Story = {
  name: "非表示",
  tags: ["skip-vrt"],
  args: {
    isOpen: false,
  },
};
