import type { Meta, StoryObj } from "@storybook/react";
import type { SeriesRecord } from "../../storage/types";
import { SeriesMetadataEditModal } from "./SeriesMetadataEditModal";

const SAMPLE_SERIES: SeriesRecord = {
  id: "series-1",
  title: "ダンジョン飯",
  titleReading: "だんじょんめし",
  authors: ["九井諒子"],
  publisher: "KADOKAWA",
  label: "ハルタコミックス",
  tags: ["ファンタジー", "グルメ"],
  synopsis: "妹を救うため、迷宮の魔物を調理して食べる冒険記。",
  publicationStatus: "completed",
  knownTotalVolumes: 14,
  externalIds: {
    ndlId: "026000001",
  },
  metadataStatus: "resolved",
  sourceTitleKeys: ["ダンジョン飯"],
  metadataLocked: false,
  representativeVolumeId: "vol-1",
  readerPresetJson: null,
  lastReadAt: 1_730_000_200_000,
  addedAt: 1_730_000_000_000,
  updatedAt: 1_730_000_000_000,
  deletedAt: null,
};

const meta: Meta<typeof SeriesMetadataEditModal> = {
  title: "SeriesDetail/SeriesMetadataEditModal",
  component: SeriesMetadataEditModal,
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
    series: SAMPLE_SERIES,
    isSaving: false,
    errorMessage: null,
    onSubmit: () => {},
    onClose: () => {},
  },
};

export default meta;
type Story = StoryObj<typeof SeriesMetadataEditModal>;

/** 書誌手動編集フォームの標準初期表示 */
export const Default: Story = {
  name: "初期表示",
};

/** 既刊巻数・著者未設定の簡易シリーズ編集フォーム */
export const MinimalSeries: Story = {
  name: "未補完シリーズの編集",
  args: {
    series: {
      ...SAMPLE_SERIES,
      titleReading: "",
      authors: [],
      publisher: "",
      label: "",
      tags: [],
      synopsis: "",
      publicationStatus: "unknown",
      knownTotalVolumes: null,
    },
  },
};

/** 書誌保存中の状態（全入力・ボタン・閉鎖抑止） */
export const Saving: Story = {
  name: "保存中（閉鎖不可）",
  args: {
    isSaving: true,
  },
};

/** 保存失敗時のエラー通知表示 */
export const SaveError: Story = {
  name: "保存エラー状態",
  args: {
    errorMessage:
      "書誌情報の保存に失敗しました。時間をおいて再試行してください。",
  },
};

/** モーダル非表示状態 */
export const Closed: Story = {
  name: "非表示",
  tags: ["skip-vrt"],
  args: {
    isOpen: false,
  },
};
