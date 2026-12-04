import type { Meta, StoryObj } from "@storybook/react";
import { LibraryBreadcrumbBar } from "./LibraryBreadcrumbBar";

const meta: Meta<typeof LibraryBreadcrumbBar> = {
  title: "Bookshelf/LibraryBreadcrumbBar",
  component: LibraryBreadcrumbBar,
  parameters: {
    layout: "fullscreen",
  },
  decorators: [
    (Story) => (
      <div className="min-h-screen bg-[#0b0f17] text-slate-100">
        <Story />
      </div>
    ),
  ],
  args: {
    mode: "wing",
    wingIcon: "📚",
    wingName: "マンガ館",
    onReturnToEntrance: () => {},
    onRiseToWingRoot: () => {},
    onRiseToL1: () => {},
  },
};

export default meta;
type Story = StoryObj<typeof LibraryBreadcrumbBar>;

/** 館内表示時のパンくずナビゲーションバー */
export const WingMode: Story = {
  name: "館内表示",
};

/** 館内 L1 大書架表示時のパンくずナビゲーションバー */
export const WingL1Mode: Story = {
  name: "館内 L1 書架表示",
  args: {
    activeL1Title: "閲覧デスク",
  },
};

/** 館内 L2 詳細棚表示時のパンくずナビゲーションバー（上へボタン付き） */
export const WingL2Mode: Story = {
  name: "館内 L2 詳細棚表示",
  args: {
    activeL1Title: "ジャンル書架",
    activeL2Title: "ファンタジー",
  },
};

/** 館内 L2 横溢れ時の右端フェード視覚化ストーリー */
export const WingL2OverflowFade: Story = {
  name: "館内 L2 横溢れフェード表示",
  args: {
    wingName: "テストああああああああああああ",
    activeL1Title: "ジャンル書架",
    activeL2Title: "青年",
  },
};

/** 全館横断絞り込み表示時のパンくずナビゲーションバー */
export const AllFilteredMode: Story = {
  name: "全館絞り込み表示",
  args: {
    mode: "all-filtered",
    wingIcon: undefined,
    wingName: undefined,
  },
};
