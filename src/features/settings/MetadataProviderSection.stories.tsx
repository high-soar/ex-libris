import type { Meta, StoryObj } from "@storybook/react";
import { MetadataProviderSection } from "./MetadataProviderSection";

const meta: Meta<typeof MetadataProviderSection> = {
  title: "Settings/MetadataProviderSection",
  component: MetadataProviderSection,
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
    hasGoogleBooksApiKey: false,
    apiKeyInput: "",
    isSaving: false,
    feedbackMessage: null,
    errorMessage: null,
    onChangeApiKeyInput: () => {},
    onSaveApiKey: () => {},
    onClearApiKey: () => {},
  },
};

export default meta;
type Story = StoryObj<typeof MetadataProviderSection>;

/** Google Books API キー未設定の既定キーレス状態 */
export const KeylessDefault: Story = {
  name: "未設定（キーレス）",
};

/** Google Books API キー設定済み（マスク保護・削除導線表示）状態 */
export const ConfiguredMasked: Story = {
  name: "設定済み（マスク保護）",
  args: {
    hasGoogleBooksApiKey: true,
  },
};

/** Google Books API キー保存・削除処理中の状態 */
export const Saving: Story = {
  name: "保存処理中",
  args: {
    hasGoogleBooksApiKey: true,
    apiKeyInput: "sample-api-key-value",
    isSaving: true,
  },
};

/** Google Books API キー保存完了フィードバック表示状態 */
export const FeedbackSaved: Story = {
  name: "保存完了フィードバック",
  args: {
    hasGoogleBooksApiKey: true,
    feedbackMessage: "Google Books API キーを端末ローカルに保存しました。",
  },
};

/** 書誌 API 設定の読み込み・保存・削除エラー表示状態 */
export const ErrorState: Story = {
  name: "エラー表示状態",
  args: {
    errorMessage: "Google Books API キーの保存に失敗しました。",
  },
};
