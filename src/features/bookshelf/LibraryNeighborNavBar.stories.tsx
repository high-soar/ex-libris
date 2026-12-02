import type { Meta, StoryObj } from "@storybook/react";
import { LibraryNeighborNavBar } from "./LibraryNeighborNavBar";

const meta: Meta<typeof LibraryNeighborNavBar> = {
  title: "Bookshelf/LibraryNeighborNavBar",
  component: LibraryNeighborNavBar,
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
    prevTitle: "閲覧デスク",
    nextTitle: "タイトル五十音書架",
    onStepPrev: () => {},
    onStepNext: () => {},
  },
};

export default meta;
type Story = StoryObj<typeof LibraryNeighborNavBar>;

/** 左右双方に隣接書架がある状態 */
export const MiddleStack: Story = {
  name: "左右隣接あり",
};

/** 左端の書架に到達した状態 */
export const FirstStack: Story = {
  name: "左端到達",
  args: {
    prevTitle: null,
    nextTitle: "ジャンル書架",
  },
};

/** 右端の書架に到達した状態 */
export const LastStack: Story = {
  name: "右端到達",
  args: {
    prevTitle: "レーベル書架",
    nextTitle: null,
  },
};

/** 単独書架（両端到達）の状態 */
export const SingleStack: Story = {
  name: "単独書架（両端）",
  args: {
    prevTitle: null,
    nextTitle: null,
  },
};
