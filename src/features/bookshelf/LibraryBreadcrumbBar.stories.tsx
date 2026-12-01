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
  },
};

export default meta;
type Story = StoryObj<typeof LibraryBreadcrumbBar>;

/** 館内表示時のパンくずナビゲーションバー */
export const WingMode: Story = {
  name: "館内表示",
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
