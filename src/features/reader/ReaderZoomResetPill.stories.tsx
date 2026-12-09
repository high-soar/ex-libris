import type { Meta, StoryObj } from "@storybook/react";
import { ReaderZoomResetPill } from "./ReaderZoomResetPill";

const meta: Meta<typeof ReaderZoomResetPill> = {
  title: "Reader/ReaderZoomResetPill",
  component: ReaderZoomResetPill,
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
    zoom: 2.0,
    isHudOpen: false,
    onResetZoom: () => {},
  },
};

export default meta;
type Story = StoryObj<typeof ReaderZoomResetPill>;

/** 等倍表示時（zoom <= MIN_ZOOM）は描画しない非表示状態 */
export const Hidden: Story = {
  name: "等倍表示時（非表示）",
  tags: ["skip-vrt"],
  args: {
    zoom: 1.0,
    isHudOpen: false,
  },
};

/** 2.0倍拡大中・HUD非表示時の画面上部中央リセットピル表示 */
export const Zoomed2x: Story = {
  name: "拡大中2.0x（HUD非表示）",
  args: {
    zoom: 2.0,
    isHudOpen: false,
  },
};

/** 2.5倍拡大中・HUD表示時の上部バー直下オフセット表示 */
export const ZoomedWithHudOpen: Story = {
  name: "拡大中2.5x（HUD表示中オフセット）",
  args: {
    zoom: 2.5,
    isHudOpen: true,
  },
};
