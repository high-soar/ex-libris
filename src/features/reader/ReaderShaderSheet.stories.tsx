import type { Meta, StoryObj } from "@storybook/react";
import {
  DEFAULT_CUSTOM_TAP_GRID,
  DEFAULT_READER_INPUT_SETTINGS,
} from "../../shared/reader/tapZone";
import { DEFAULT_SHADER_CORRECTION_PARAMS } from "../../webgl/shaderParams";
import { ReaderShaderSheet } from "./ReaderShaderSheet";

const ADJUSTED_PARAMS = {
  sharpness: 0.45,
  whitePoint: 0.92,
  blackPoint: 0.08,
  gamma: 0.85,
} as const;

const meta: Meta<typeof ReaderShaderSheet> = {
  title: "Reader/ReaderShaderSheet",
  component: ReaderShaderSheet,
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
    shaderParams: DEFAULT_SHADER_CORRECTION_PARAMS,
    saveStatus: "idle",
    saveStatusMessage: null,
    readingDirection: "rtl",
    spreadMode: "auto",
    splitSpreadPages: false,
    autoCrop: false,
    settingsSource: "system",
    hasSeriesPreset: false,
    canSaveSeriesPreset: false,
    isSavingSettings: false,
    inputSettings: DEFAULT_READER_INPUT_SETTINGS,
    inputSaveStatus: "idle",
    inputSaveStatusMessage: null,
    showTempSpreadHint: true,
    onChangeShaderParams: () => {},
    onChangeReadingDirection: () => {},
    onChangeSpreadMode: () => {},
    onToggleSplitSpreadPages: () => {},
    onToggleAutoCrop: () => {},
    onSelectTapPreset: () => {},
    onSelectVolumeKeyPagingMode: () => {},
    onSaveSeriesPreset: () => {},
    onClearSeriesPreset: () => {},
    onReset: () => {},
    onSaveDefault: () => {},
    onClose: () => {},
  },
};

export default meta;
type Story = StoryObj<typeof ReaderShaderSheet>;

/** 表示・画質設定ボトムシートの初期ニュートラル表示状態 */
export const Default: Story = {
  name: "表示・画質設定シート（初期値）",
};

/** 4種類の画質補正パラメータを調整済みの表示状態 */
export const CustomAdjusted: Story = {
  name: "表示・画質設定シート（補正適用中）",
  args: {
    shaderParams: ADJUSTED_PARAMS,
  },
};

/** デフォルト設定の保存完了メッセージ表示状態 */
export const SavedFeedback: Story = {
  name: "表示・画質設定シート（保存完了メッセージ）",
  args: {
    shaderParams: ADJUSTED_PARAMS,
    saveStatus: "saved",
    settingsSource: "default",
  },
};

/** デフォルト設定の保存失敗アラート表示状態 */
export const SaveErrorFeedback: Story = {
  name: "表示・画質設定シート（保存失敗メッセージ）",
  args: {
    shaderParams: ADJUSTED_PARAMS,
    saveStatus: "error",
  },
};

/** Drive巻で作品別プリセット適用中（左開き・単ページ・半裁ON・オートクロップON・解除ボタン表示） */
export const SeriesPresetActive: Story = {
  name: "表示・画質設定シート（作品別設定適用中）",
  args: {
    shaderParams: ADJUSTED_PARAMS,
    readingDirection: "ltr",
    spreadMode: "single",
    splitSpreadPages: true,
    autoCrop: true,
    settingsSource: "series",
    canSaveSeriesPreset: true,
    hasSeriesPreset: true,
    isSavingSettings: false,
  },
};

/** 操作設定で右手片手タッププリセット・音量ボタン標準・即時保存完了メッセージを表示している状態 */
export const InputSettingsRightHanded: Story = {
  name: "表示・画質設定シート（操作設定：右手片手・音量標準）",
  args: {
    inputSettings: {
      tapPreset: "right-handed",
      customTapGrid: DEFAULT_CUSTOM_TAP_GRID,
      volumeKeyPagingMode: "standard",
    },
    inputSaveStatus: "saved",
  },
};

/** 操作設定でカスタムタップ・音量反転・ヒント非表示・即時保存エラーを表示している状態 */
export const InputSaveError: Story = {
  name: "表示・画質設定シート（操作設定：カスタム・保存失敗）",
  args: {
    readingDirection: "ltr",
    spreadMode: "spread",
    inputSettings: {
      tapPreset: "custom",
      customTapGrid: [
        "none",
        "toggle-hud",
        "prev",
        "next",
        "toggle-hud",
        "prev",
        "next",
        "toggle-temp-spread",
        "none",
      ],
      volumeKeyPagingMode: "inverted",
    },
    showTempSpreadHint: false,
    inputSaveStatus: "error",
  },
};

/** 永続設定の保存中ロック状態（全入力・閉じる・バックドロップ抑止） */
export const SavingLocked: Story = {
  name: "表示・画質設定シート（保存中ロック）",
  args: {
    shaderParams: ADJUSTED_PARAMS,
    readingDirection: "rtl",
    spreadMode: "spread",
    splitSpreadPages: false,
    autoCrop: true,
    settingsSource: "default",
    canSaveSeriesPreset: true,
    hasSeriesPreset: true,
    isSavingSettings: true,
    saveStatus: "saved",
    saveStatusMessage: "この作品の設定を保存しました",
    inputSettings: {
      tapPreset: "left-handed",
      customTapGrid: DEFAULT_CUSTOM_TAP_GRID,
      volumeKeyPagingMode: "standard",
    },
  },
};

/** ボトムシート非表示状態（フルスクリーン閲覧中） */
export const Closed: Story = {
  name: "表示・画質設定シート（非表示）",
  tags: ["skip-vrt"],
  args: {
    isOpen: false,
  },
};
