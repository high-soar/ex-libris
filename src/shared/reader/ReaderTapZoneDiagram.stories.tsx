import type { Meta, StoryObj } from "@storybook/react";
import { ReaderTapZoneDiagram } from "./ReaderTapZoneDiagram";
import { DEFAULT_CUSTOM_TAP_GRID } from "./tapZone";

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
    tapPreset: "standard",
    customTapGrid: DEFAULT_CUSTOM_TAP_GRID,
    showTempSpreadHint: true,
    interactive: false,
    disabled: false,
    hudGuardMessage: null,
  },
};

export default meta;
type Story = StoryObj<typeof ReaderTapZoneDiagram>;

/** 標準プリセット（右開き）時の3×3タップ領域図解表示 */
export const StandardRtl: Story = {
  name: "標準（右開き）",
  args: {
    readingDirection: "rtl",
    tapPreset: "standard",
    showTempSpreadHint: true,
    interactive: false,
  },
};

/** 標準プリセット（左開き・左右反転）時の3×3タップ領域図解表示 */
export const StandardLtr: Story = {
  name: "標準（左開き）",
  args: {
    readingDirection: "ltr",
    tapPreset: "standard",
    showTempSpreadHint: true,
    interactive: false,
  },
};

/** 右手片手プリセット時の3×3 L字タップ領域図解表示 */
export const RightHanded: Story = {
  name: "右手片手",
  args: {
    readingDirection: "rtl",
    tapPreset: "right-handed",
    showTempSpreadHint: true,
    interactive: false,
  },
};

/** 左手片手プリセット時の3×3 L字タップ領域図解表示 */
export const LeftHanded: Story = {
  name: "左手片手",
  args: {
    readingDirection: "rtl",
    tapPreset: "left-handed",
    showTempSpreadHint: true,
    interactive: false,
  },
};

/** カスタム編集（対話モード・無操作セル含む）の3×3タップ領域表示 */
export const CustomInteractive: Story = {
  name: "カスタム編集（対話モード）",
  args: {
    readingDirection: "rtl",
    tapPreset: "custom",
    customTapGrid: [
      "none",
      "toggle-hud",
      "prev",
      "next",
      "toggle-hud",
      "prev",
      "next-volume",
      "toggle-temp-spread",
      "prev-volume",
    ],
    interactive: true,
    disabled: false,
    onTapCell: () => {},
  },
};

/** HUD開閉最低1セル保持ガード通知が表示された対話モード */
export const InteractiveWithHudGuard: Story = {
  name: "カスタム編集（HUD保護ガード通知）",
  args: {
    readingDirection: "rtl",
    tapPreset: "custom",
    customTapGrid: [
      "next",
      "none",
      "prev",
      "next",
      "toggle-hud",
      "prev",
      "next",
      "toggle-temp-spread",
      "prev",
    ],
    interactive: true,
    disabled: false,
    hudGuardMessage: "HUD開閉は最低1マス残す必要があります",
    onTapCell: () => {},
  },
};

/** 一時見開きヒント非表示状態（一時見開きセルをHUD開閉へフォールバック表示） */
export const SpreadHintHidden: Story = {
  name: "一時見開きヒント非表示",
  args: {
    readingDirection: "rtl",
    tapPreset: "standard",
    showTempSpreadHint: false,
    interactive: false,
  },
};
