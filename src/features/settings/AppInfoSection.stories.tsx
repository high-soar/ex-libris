import type { Meta, StoryObj } from "@storybook/react";
import { AppInfoSection } from "./AppInfoSection";

const meta: Meta<typeof AppInfoSection> = {
  title: "Settings/AppInfoSection",
  component: AppInfoSection,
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
};

export default meta;
type Story = StoryObj<typeof AppInfoSection>;

/** 設定画面最下部のアプリ情報カード表示状態 */
export const Default: Story = {
  name: "初期状態",
};
