import type { Meta, StoryObj } from "@storybook/react";
import type { SeriesDetailVolumeItem } from "../bookshelf/bookshelfViewModel";
import { VolumeCoverSettingsModal } from "./VolumeCoverSettingsModal";

const SAMPLE_VOLUME_ITEM: SeriesDetailVolumeItem = {
  volume: {
    id: "vol-1",
    seriesId: "series-1",
    volumeNumber: 1,
    volumeLabel: "第01巻",
    rawFileName: "[九井諒子] ダンジョン飯 第01巻.zip",
    driveFileId: "drive-file-1",
    parentFolderId: "root-1",
    rootFolderId: "root-1",
    fileSize: 48_234_496,
    md5Checksum: "md5-1",
    driveModifiedTime: 1_730_000_000_000,
    coverBlob: null,
    coverStatus: "ready",
    coverCropMode: "auto",
    coverPageIndex: 0,
    coverUpdatedAt: 1_730_000_100_000,
    isTrashed: 0,
    addedAt: 1_730_000_000_000,
    updatedAt: 1_730_000_000_000,
  },
  isOmnibus: false,
  fileSizeLabel: "46.0 MB",
  readStatus: "reading",
  progress: {
    targetKey: "vol:vol-1",
    volumeId: "vol-1",
    currentPageIndex: 12,
    totalPageCount: 192,
    readStatus: "reading",
    spreadPageOffset: 0,
    lastReadAt: 1_730_000_200_000,
    updatedAt: 1_730_000_200_000,
  },
  progressPercent: 7,
};

const CUSTOM_VOLUME_ITEM: SeriesDetailVolumeItem = {
  ...SAMPLE_VOLUME_ITEM,
  volume: {
    ...SAMPLE_VOLUME_ITEM.volume,
    id: "vol-2",
    volumeNumber: 2,
    volumeLabel: "第02巻",
    rawFileName: "[九井諒子] ダンジョン飯 第02巻.cbz",
    coverCropMode: "right-half",
    coverPageIndex: 2,
  },
};

const meta = {
  title: "SeriesDetail/VolumeCoverSettingsModal",
  component: VolumeCoverSettingsModal,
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
    volumeItem: SAMPLE_VOLUME_ITEM,
    volumeCount: 5,
    knownTotalPages: 192,
    isExplicitRepresentative: false,
    isSaving: false,
    errorMessage: null,
    onSubmit: () => {},
    onClose: () => {},
  },
} satisfies Meta<typeof VolumeCoverSettingsModal>;

export default meta;
type Story = StoryObj<typeof meta>;

/** 標準の表紙設定モーダル（自動クロップ・1P・複数巻シリーズ） */
export const Default: Story = {
  name: "標準状態（自動クロップ・複数巻）",
};

/** カスタムクロップ・3P・代表表紙ON・総ページ数3P制約の状態 */
export const CustomRepresentativeShortVolume: Story = {
  name: "カスタム設定・代表表紙ON・短編総ページ制約",
  args: {
    volumeItem: CUSTOM_VOLUME_ITEM,
    volumeCount: 1,
    knownTotalPages: 3,
    isExplicitRepresentative: true,
  },
};

/** 保存中により全操作・閉鎖を抑止した状態 */
export const SavingState: Story = {
  name: "保存中の操作ロック状態",
  args: {
    isSaving: true,
  },
};

/** 保存失敗時のインラインエラー表示状態 */
export const WithError: Story = {
  name: "保存エラー表示状態",
  args: {
    errorMessage:
      "表紙設定の保存に失敗しました。時間をおいて再試行してください。",
  },
};

/** モーダルが閉じている状態（DOM非出力） */
export const Closed: Story = {
  name: "閉鎖状態（非表示）",
  tags: ["skip-vrt"],
  args: {
    isOpen: false,
  },
};
