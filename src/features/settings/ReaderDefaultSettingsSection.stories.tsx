import type { Meta, StoryObj } from "@storybook/react";
import { DEFAULT_READER_SETTINGS } from "../../shared/reader/readerSettings";
import {
  DEFAULT_CUSTOM_TAP_GRID,
  DEFAULT_READER_INPUT_SETTINGS,
} from "../../shared/reader/tapZone";
import { ReaderDefaultSettingsSection } from "./ReaderDefaultSettingsSection";

const meta: Meta<typeof ReaderDefaultSettingsSection> = {
  title: "Settings/ReaderDefaultSettingsSection",
  component: ReaderDefaultSettingsSection,
  parameters: {
    layout: "fullscreen",
  },
  decorators: [
    (Story) => (
      <div className="min-h-screen bg-slate-950 p-6 text-slate-100">
        <div className="mx-auto max-w-3xl">
          <Story />
        </div>
      </div>
    ),
  ],
  args: {
    settings: DEFAULT_READER_SETTINGS,
    inputSettings: DEFAULT_READER_INPUT_SETTINGS,
    isSaving: false,
    feedbackMessage: null,
    errorMessage: null,
    onChangeSettings: () => {},
    onChangeInputSettings: () => {},
    onResetShader: () => {},
    onSave: () => {},
  },
};

export default meta;
type Story = StoryObj<typeof ReaderDefaultSettingsSection>;

/** 既定値（右開き・見開き自動・分割/クロップOFF・画質補正初期値・標準タップ・音量OFF） */
export const DefaultSettings: Story = {
  name: "既定値（右開き・自動）",
};

/** 左開き・単ページ・半裁/オートクロップON・画質調整済み状態 */
export const CustomizedLtrSingle: Story = {
  name: "カスタム設定（左開き・単ページ）",
  args: {
    settings: {
      readingDirection: "ltr",
      spreadMode: "single",
      splitSpreadPages: true,
      autoCrop: true,
      shader: {
        sharpness: 0.35,
        whitePoint: 0.94,
        blackPoint: 0.04,
        gamma: 0.9,
      },
    },
  },
};

/** 右手片手タッププリセット・音量ボタン標準モード適用状態 */
export const RightHandedTapPreset: Story = {
  name: "右手片手タップ・音量標準",
  args: {
    inputSettings: {
      tapPreset: "right-handed",
      customTapGrid: DEFAULT_CUSTOM_TAP_GRID,
      volumeKeyPagingMode: "standard",
    },
  },
};

/** カスタム3×3タップグリッド・音量ボタン反転モード適用状態 */
export const CustomTapGridAndVolumeKey: Story = {
  name: "カスタムタップ・音量反転",
  args: {
    inputSettings: {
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
      volumeKeyPagingMode: "inverted",
    },
  },
};

/** リーダー既定設定の保存処理中（全コントロール非活性） */
export const Saving: Story = {
  name: "保存処理中",
  args: {
    isSaving: true,
    settings: {
      readingDirection: "rtl",
      spreadMode: "spread",
      splitSpreadPages: true,
      autoCrop: false,
      shader: {
        sharpness: 0.2,
        whitePoint: 0.98,
        blackPoint: 0.02,
        gamma: 1.05,
      },
    },
    inputSettings: {
      tapPreset: "left-handed",
      customTapGrid: DEFAULT_CUSTOM_TAP_GRID,
      volumeKeyPagingMode: "standard",
    },
  },
};

/** リーダー既定設定の保存完了フィードバック表示状態 */
export const FeedbackSaved: Story = {
  name: "保存完了フィードバック",
  args: {
    feedbackMessage: "リーダー既定設定を保存しました。",
  },
};

/** リーダー既定設定の読み込み・保存エラー表示状態 */
export const ErrorState: Story = {
  name: "エラー表示状態",
  args: {
    errorMessage: "リーダー既定設定の保存に失敗しました。",
  },
};
