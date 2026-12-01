import type { Meta, StoryObj } from "@storybook/react";
import { LibraryLocalArchiveCard } from "./LibraryLocalArchiveCard";

const meta: Meta<typeof LibraryLocalArchiveCard> = {
  title: "Bookshelf/LibraryLocalArchiveCard",
  component: LibraryLocalArchiveCard,
  parameters: {
    layout: "fullscreen",
  },
  decorators: [
    (Story) => (
      <div className="min-h-screen bg-[#0b0f17] p-4 sm:p-6 text-slate-100">
        <div className="mx-auto max-w-5xl">
          <Story />
        </div>
      </div>
    ),
  ],
  args: {
    isDragActive: false,
    onOpenLocalZip: () => {},
  },
};

export default meta;
type Story = StoryObj<typeof LibraryLocalArchiveCard>;

/** 通常状態のローカル一時閲覧カード */
export const Default: Story = {
  name: "通常表示",
};

/** ファイルドラッグ中のハイライト表示 */
export const DragActive: Story = {
  name: "ドラッグ中ハイライト",
  args: {
    isDragActive: true,
  },
};
