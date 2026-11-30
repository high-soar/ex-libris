import type { Meta, StoryObj } from "@storybook/react";
import type { EvaluatedCollectionItem } from "../../shared/bookshelf/collectionEvaluation";
import { CollectionManagerModal } from "./CollectionManagerModal";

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
      smartFilterJson: "{broken",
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

const meta: Meta<typeof CollectionManagerModal> = {
  title: "Bookshelf/CollectionManagerModal",
  component: CollectionManagerModal,
  parameters: {
    layout: "fullscreen",
  },
  decorators: [
    (Story) => (
      <div className="min-h-screen bg-slate-950 text-slate-100">
        <Story />
      </div>
    ),
  ],
  args: {
    isOpen: true,
    items: SAMPLE_ITEMS,
    isSaving: false,
    errorMessage: null,
    onCreateManual: () => {},
    onRename: () => {},
    onMoveOrder: () => {},
    onDelete: () => {},
    onEditSmartFilter: () => {},
    onClose: () => {},
  },
};

export default meta;
type Story = StoryObj<typeof CollectionManagerModal>;

/** 登録済みコレクション一覧表示（手動・スマート・条件破損） */
export const Default: Story = {
  name: "登録済み一覧（手動・スマート・条件破損）",
};

/** コレクション未登録（0件案内） */
export const Empty: Story = {
  name: "コレクション0件",
  args: {
    items: [],
  },
};

/** 保存中状態（ボタン非活性・閉鎖抑止） */
export const Saving: Story = {
  name: "保存中状態",
  args: {
    isSaving: true,
  },
};

/** エラー表示状態 */
export const WithError: Story = {
  name: "エラー表示状態",
  args: {
    errorMessage: "同じ名前のコレクションが既に存在します。",
  },
};

/** 閉鎖状態（DOM非出力） */
export const Closed: Story = {
  name: "閉鎖状態",
  tags: ["skip-vrt"],
  args: {
    isOpen: false,
  },
};
