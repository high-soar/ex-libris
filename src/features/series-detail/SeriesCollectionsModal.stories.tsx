import type { Meta, StoryObj } from "@storybook/react";
import type { CollectionRecord } from "../../storage/types";
import { SeriesCollectionsModal } from "./SeriesCollectionsModal";

const SAMPLE_MANUAL_COLLECTIONS: readonly CollectionRecord[] = [
  {
    id: "col-fav",
    name: "お気に入り",
    kind: "manual",
    smartFilterJson: null,
    sortOrder: 0,
    createdAt: 1735689600000,
    updatedAt: 1735689600000,
    deletedAt: null,
  },
  {
    id: "col-reread",
    name: "再読したい名作",
    kind: "manual",
    smartFilterJson: null,
    sortOrder: 1,
    createdAt: 1735689700000,
    updatedAt: 1735689700000,
    deletedAt: null,
  },
  {
    id: "col-weekend",
    name: "週末イッキ読み",
    kind: "manual",
    smartFilterJson: null,
    sortOrder: 2,
    createdAt: 1735689800000,
    updatedAt: 1735689800000,
    deletedAt: null,
  },
];

const noopAsyncCreate = async () => null;
const noopSave = () => {};
const noopClose = () => {};

const meta = {
  title: "SeriesDetail/SeriesCollectionsModal",
  component: SeriesCollectionsModal,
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
    seriesTitle: "葬送のフリーレン",
    manualCollections: SAMPLE_MANUAL_COLLECTIONS,
    assignedCollectionIds: ["col-fav"],
    isSaving: false,
    errorMessage: null,
    onQuickCreateManualCollection: noopAsyncCreate,
    onSave: noopSave,
    onClose: noopClose,
  },
} satisfies Meta<typeof SeriesCollectionsModal>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  name: "手動棚選択モーダル（選択済みあり）",
};

export const EmptyManualCollections: Story = {
  name: "手動棚0件時の空案内",
  args: {
    manualCollections: [],
    assignedCollectionIds: [],
  },
};

export const SavingState: Story = {
  name: "保存中の操作ロック状態",
  args: {
    isSaving: true,
  },
};

export const WithError: Story = {
  name: "エラー表示状態",
  args: {
    errorMessage:
      "コレクション設定の保存に失敗しました。時間をおいて再試行してください。",
  },
};

export const Closed: Story = {
  name: "閉鎖状態（非表示）",
  tags: ["skip-vrt"],
  args: {
    isOpen: false,
  },
};
