import type { Meta, StoryObj } from "@storybook/react";
import type { EvaluatedCollectionItem } from "../../shared/bookshelf/collectionEvaluation";
import { BookshelfCollectionBar } from "./BookshelfCollectionBar";

const FIXED_TIMESTAMP = Date.UTC(2026, 10, 29, 12, 0, 0);

const SAMPLE_ITEMS: readonly EvaluatedCollectionItem[] = [
  {
    collection: {
      id: "col-manual-1",
      name: "お気に入り",
      kind: "manual",
      smartFilterJson: null,
      sortOrder: 0,
      createdAt: FIXED_TIMESTAMP,
      updatedAt: FIXED_TIMESTAMP,
      deletedAt: null,
    },
    isBrokenSmartFilter: false,
    parsedCriteria: null,
    seriesCount: 5,
  },
  {
    collection: {
      id: "col-smart-1",
      name: "ファンタジー読書中",
      kind: "smart",
      smartFilterJson: JSON.stringify({
        version: 1,
        criteria: {
          query: "",
          rootFolderId: null,
          readStatus: "reading",
          tags: ["ファンタジー"],
        },
      }),
      sortOrder: 1,
      createdAt: FIXED_TIMESTAMP,
      updatedAt: FIXED_TIMESTAMP,
      deletedAt: null,
    },
    isBrokenSmartFilter: false,
    parsedCriteria: {
      query: "",
      rootFolderId: null,
      readStatus: "reading",
      tags: ["ファンタジー"],
    },
    seriesCount: 3,
  },
  {
    collection: {
      id: "col-smart-broken",
      name: "破損スマート棚",
      kind: "smart",
      smartFilterJson: "{invalid-json",
      sortOrder: 2,
      createdAt: FIXED_TIMESTAMP,
      updatedAt: FIXED_TIMESTAMP,
      deletedAt: null,
    },
    isBrokenSmartFilter: true,
    parsedCriteria: null,
    seriesCount: 0,
  },
];

const meta: Meta<typeof BookshelfCollectionBar> = {
  title: "Bookshelf/BookshelfCollectionBar",
  component: BookshelfCollectionBar,
  parameters: {
    layout: "padded",
  },
  decorators: [
    (Story) => (
      <div className="min-h-screen bg-slate-950 p-4 text-slate-100">
        <div className="mx-auto max-w-6xl">
          <Story />
        </div>
      </div>
    ),
  ],
  args: {
    items: SAMPLE_ITEMS.slice(0, 2),
    totalSeriesCount: 12,
    selectedCollectionId: null,
    onSelectCollection: () => {},
    onOpenManager: () => {},
  },
};

export default meta;
type Story = StoryObj<typeof BookshelfCollectionBar>;

/** すべて選択中（手動・スマート混在） */
export const Default: Story = {
  name: "すべて選択中（手動・スマート混在）",
};

/** 手動コレクション選択中 */
export const ManualSelected: Story = {
  name: "手動コレクション選択中",
  args: {
    selectedCollectionId: "col-manual-1",
  },
};

/** スマート選択中かつ条件破損コレクションを含む状態 */
export const SmartAndBroken: Story = {
  name: "スマート選択中・条件破損含む",
  args: {
    items: SAMPLE_ITEMS,
    selectedCollectionId: "col-smart-1",
  },
};

/** コレクション未登録（すべてピルと管理ボタンのみ） */
export const EmptyCollections: Story = {
  name: "コレクション未登録",
  args: {
    items: [],
    totalSeriesCount: 12,
    selectedCollectionId: null,
  },
};
