import type { Meta, StoryObj } from "@storybook/react";
import type { CoverStatus, VolumeRecord } from "../../storage/types";
import type { LibraryWingGateItem } from "./bookshelfViewModel";
import { LibraryWingGateList } from "./LibraryWingGateList";

function createPreviewVolume(
  id: string,
  seriesId: string,
  rootFolderId: string,
  volumeLabel: string,
  coverStatus: CoverStatus,
): VolumeRecord {
  return {
    id,
    seriesId,
    volumeNumber: 1,
    volumeLabel,
    rawFileName: `${volumeLabel}.cbz`,
    driveFileId: `drive-${id}`,
    parentFolderId: rootFolderId,
    rootFolderId,
    fileSize: 32_000_000,
    md5Checksum: `md5-${id}`,
    driveModifiedTime: 1_730_000_000_000,
    coverBlob: null,
    coverStatus,
    coverCropMode: "auto",
    coverPageIndex: 0,
    coverUpdatedAt: coverStatus === "pending" ? null : 1_730_000_000_000,
    isTrashed: 0,
    addedAt: 1_730_000_000_000,
    updatedAt: 1_730_000_000_000,
  };
}

const MULTIPLE_WING_ITEMS: readonly LibraryWingGateItem[] = [
  {
    folderId: "root-manga",
    folderName: "Comics",
    displayName: "マンガ館",
    resolvedName: "マンガ館",
    iconPreset: "manga",
    themePreset: "amber",
    seriesCount: 42,
    volumeCount: 518,
    previewVolumes: [
      createPreviewVolume("v-m1", "s-m1", "root-manga", "第1巻", "pending"),
      createPreviewVolume("v-m2", "s-m2", "root-manga", "第1巻", "ready"),
      createPreviewVolume("v-m3", "s-m3", "root-manga", "第1巻", "pending"),
    ],
  },
  {
    folderId: "root-novel",
    folderName: "Novels_Archive",
    displayName: "ノベル館",
    resolvedName: "ノベル館",
    iconPreset: "novel",
    themePreset: "emerald",
    seriesCount: 15,
    volumeCount: 128,
    previewVolumes: [
      createPreviewVolume("v-n1", "s-n1", "root-novel", "上巻", "ready"),
    ],
  },
  {
    folderId: "root-art",
    folderName: "Artbooks",
    displayName: null,
    resolvedName: "Artbooks",
    iconPreset: "art",
    themePreset: "sapphire",
    seriesCount: 0,
    volumeCount: 0,
    previewVolumes: [],
  },
];

const meta: Meta<typeof LibraryWingGateList> = {
  title: "Bookshelf/LibraryWingGateList",
  component: LibraryWingGateList,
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
    items: MULTIPLE_WING_ITEMS,
    totalSeriesCount: 57,
    totalVolumeCount: 646,
    onSelectWing: () => {},
  },
};

export default meta;
type Story = StoryObj<typeof LibraryWingGateList>;

/** 複数館（アンバー・エメラルド・未同期 0 冊サファイア館混在）のゲート一覧 */
export const MultipleWings: Story = {
  name: "複数館（0冊館含む）",
};

/** 有効ルートが 1 件のみの単一館ゲート一覧 */
export const SingleWing: Story = {
  name: "単一館",
  args: {
    items: [MULTIPLE_WING_ITEMS[0]!],
    totalSeriesCount: 42,
    totalVolumeCount: 518,
  },
};

/** シークレット館表示 ON 時のゲート一覧（シークレット館カードに控えめな鍵バッジを表示） */
export const WithSecretWing: Story = {
  name: "シークレット館含む（表示ON）",
  args: {
    items: [
      MULTIPLE_WING_ITEMS[0]!,
      {
        folderId: "root-secret",
        folderName: "Private_Archive",
        displayName: "書庫奥室",
        resolvedName: "書庫奥室",
        iconPreset: "archive",
        themePreset: "violet",
        isSecret: true,
        seriesCount: 8,
        volumeCount: 36,
        previewVolumes: [
          createPreviewVolume("v-s1", "s-s1", "root-secret", "第1巻", "ready"),
        ],
      },
    ],
    totalSeriesCount: 50,
    totalVolumeCount: 554,
  },
};
