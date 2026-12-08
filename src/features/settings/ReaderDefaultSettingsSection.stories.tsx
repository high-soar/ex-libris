import type { Meta, StoryObj } from "@storybook/react";
import { DEFAULT_READER_SETTINGS } from "../../shared/reader/readerSettings";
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
    isSaving: false,
    feedbackMessage: null,
    errorMessage: null,
    onChangeSettings: () => {},
    onResetToDefaults: () => {},
    onSave: () => {},
  },
};

export default meta;
type Story = StoryObj<typeof ReaderDefaultSettingsSection>;

/** 既定値（右開き・見開き自動・分割/クロップOFF・画質補正初期値） */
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
