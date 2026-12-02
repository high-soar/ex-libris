import type { Meta, StoryObj } from "@storybook/react";
import {
  LibraryQuickRail,
  type LibraryQuickRailItem,
} from "./LibraryQuickRail";

const L1_ITEMS: readonly LibraryQuickRailItem[] = [
  { id: "reading-desk", code: "DESK-01", title: "閲覧デスク" },
  { id: "genre", code: "AISLE-A", title: "ジャンル書架" },
  { id: "title-kana", code: "AISLE-B", title: "タイトル五十音書架" },
  { id: "author", code: "AISLE-C", title: "著者別書架" },
  { id: "label", code: "AISLE-D", title: "レーベル書架" },
  { id: "my-shelves", code: "MY-SHELF", title: "マイ書架" },
];

const L2_ITEMS: readonly LibraryQuickRailItem[] = [
  { id: "genre:ファンタジー", code: "A-01", title: "ファンタジー" },
  { id: "genre:SF", code: "A-02", title: "SF" },
  { id: "genre:ミステリー", code: "A-03", title: "ミステリー" },
  { id: "genre:日常", code: "A-04", title: "日常" },
];

const meta: Meta<typeof LibraryQuickRail> = {
  title: "Bookshelf/LibraryQuickRail",
  component: LibraryQuickRail,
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
    items: L1_ITEMS,
    activeStackId: "genre",
    prefersReducedMotion: false,
    onSelectStack: () => {},
  },
};

export default meta;
type Story = StoryObj<typeof LibraryQuickRail>;

/** L1 大書架のクイック書架レール */
export const L1Stacks: Story = {
  name: "L1 大書架レール",
};

/** L2 詳細棚のクイック書架レール */
export const L2SubBays: Story = {
  name: "L2 詳細棚レール",
  args: {
    items: L2_ITEMS,
    activeStackId: "genre:SF",
  },
};
