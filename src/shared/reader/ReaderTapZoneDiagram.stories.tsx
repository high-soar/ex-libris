import type { Meta, StoryObj } from "@storybook/react";
import { ReaderTapZoneDiagram } from "./ReaderTapZoneDiagram";

const meta: Meta<typeof ReaderTapZoneDiagram> = {
  title: "Shared/ReaderTapZoneDiagram",
  component: ReaderTapZoneDiagram,
  parameters: {
    layout: "fullscreen",
  },
  decorators: [
    (Story) => (
      <div className="min-h-screen bg-slate-950 p-4 text-slate-100 sm:p-6">
        <div className="mx-auto max-w-xl">
          <Story />
        </div>
      </div>
    ),
  ],
  args: {
    readingDirection: "rtl",
    showTempSpreadHint: true,
  },
};

export default meta;
type Story = StoryObj<typeof ReaderTapZoneDiagram>;

/** 右開き（標準）時の2次元タップ領域図解表示 */
export const Rtl: Story = {
  name: "右開き（標準）",
  args: {
    readingDirection: "rtl",
    showTempSpreadHint: true,
  },
};

/** 左開き時の2次元タップ領域図解表示（左右反転） */
export const Ltr: Story = {
  name: "左開き（左右反転）",
  args: {
    readingDirection: "ltr",
    showTempSpreadHint: true,
  },
};

/** 一時見開きヒント非表示状態（中央全域HUD開閉表示） */
export const SpreadHintDisabled: Story = {
  name: "一時見開きヒント非表示",
  args: {
    readingDirection: "rtl",
    showTempSpreadHint: false,
  },
};
