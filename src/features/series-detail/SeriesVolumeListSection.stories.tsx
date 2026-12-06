import type { Meta, StoryObj } from "@storybook/react";
import type { SeriesDetailVolumeItem } from "../bookshelf/bookshelfViewModel";
import { SeriesVolumeListSection } from "./SeriesVolumeListSection";

const SAMPLE_VOLUMES: readonly SeriesDetailVolumeItem[] = [
  {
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
      coverStatus: "pending",
      coverCropMode: "auto",
      coverPageIndex: 0,
      coverUpdatedAt: null,
      isTrashed: 0,
      addedAt: 1_730_000_000_000,
      updatedAt: 1_730_000_000_000,
    },
    isOmnibus: false,
    fileSizeLabel: "46.0 MB",
    readStatus: "completed",
    progress: {
      targetKey: "vol:vol-1",
      volumeId: "vol-1",
      currentPageIndex: 191,
      totalPageCount: 192,
      readStatus: "completed",
      spreadPageOffset: 0,
      lastReadAt: 1_730_000_100_000,
      updatedAt: 1_730_000_100_000,
    },
    progressPercent: 100,
  },
  {
    volume: {
      id: "vol-2",
      seriesId: "series-1",
      volumeNumber: 2,
      volumeLabel: "第02巻",
      rawFileName: "[九井諒子] ダンジョン飯 第02巻.cbz",
      driveFileId: "drive-file-2",
      parentFolderId: "root-1",
      rootFolderId: "root-1",
      fileSize: 55_574_528,
      md5Checksum: "md5-2",
      driveModifiedTime: 1_730_000_000_000,
      coverBlob: null,
      coverStatus: "pending",
      coverCropMode: "left-half",
      coverPageIndex: 1,
      coverUpdatedAt: null,
      isTrashed: 0,
      addedAt: 1_730_000_000_000,
      updatedAt: 1_730_000_000_000,
    },
    isOmnibus: false,
    fileSizeLabel: "53.0 MB",
    readStatus: "reading",
    progress: {
      targetKey: "vol:vol-2",
      volumeId: "vol-2",
      currentPageIndex: 47,
      totalPageCount: 192,
      readStatus: "reading",
      spreadPageOffset: 0,
      lastReadAt: 1_730_000_200_000,
      updatedAt: 1_730_000_200_000,
    },
    progressPercent: 25,
  },
  {
    volume: {
      id: "vol-omnibus",
      seriesId: "series-1",
      volumeNumber: 3,
      volumeLabel: "第03-05巻 合本",
      rawFileName: "[九井諒子] ダンジョン飯 第03-05巻 合本.zip",
      driveFileId: "drive-file-3",
      parentFolderId: "root-1",
      rootFolderId: "root-1",
      fileSize: 162_529_280,
      md5Checksum: "md5-3",
      driveModifiedTime: 1_730_000_000_000,
      coverBlob: null,
      coverStatus: "pending",
      coverCropMode: "full",
      coverPageIndex: 0,
      coverUpdatedAt: null,
      isTrashed: 0,
      addedAt: 1_730_000_000_000,
      updatedAt: 1_730_000_000_000,
    },
    isOmnibus: true,
    fileSizeLabel: "155.0 MB",
    readStatus: "unread",
    progress: null,
    progressPercent: null,
  },
  {
    volume: {
      id: "vol-4",
      seriesId: "series-1",
      volumeNumber: 6,
      volumeLabel: "第06巻",
      rawFileName: "[九井諒子] ダンジョン飯 第06巻.zip",
      driveFileId: "drive-file-4",
      parentFolderId: "root-1",
      rootFolderId: "root-1",
      fileSize: 51_200_000,
      md5Checksum: "md5-4",
      driveModifiedTime: 1_730_000_000_000,
      coverBlob: null,
      coverStatus: "ready",
      coverCropMode: "right-half",
      coverPageIndex: 0,
      coverUpdatedAt: 1_730_000_300_000,
      isTrashed: 0,
      addedAt: 1_730_000_000_000,
      updatedAt: 1_730_000_000_000,
    },
    isOmnibus: false,
    fileSizeLabel: "48.8 MB",
    readStatus: "unread",
    progress: null,
    progressPercent: null,
  },
  {
    volume: {
      id: "vol-5",
      seriesId: "series-1",
      volumeNumber: 7,
      volumeLabel: "第07巻",
      rawFileName: "[九井諒子] ダンジョン飯 第07巻.zip",
      driveFileId: "drive-file-5",
      parentFolderId: "root-1",
      rootFolderId: "root-1",
      fileSize: 52_428_800,
      md5Checksum: "md5-5",
      driveModifiedTime: 1_730_000_000_000,
      coverBlob: null,
      coverStatus: "ready",
      coverCropMode: "auto",
      coverPageIndex: 2,
      coverUpdatedAt: 1_730_000_400_000,
      isTrashed: 0,
      addedAt: 1_730_000_000_000,
      updatedAt: 1_730_000_000_000,
    },
    isOmnibus: false,
    fileSizeLabel: "50.0 MB",
    readStatus: "unread",
    progress: null,
    progressPercent: null,
  },
];

const meta: Meta<typeof SeriesVolumeListSection> = {
  title: "SeriesDetail/SeriesVolumeListSection",
  component: SeriesVolumeListSection,
  parameters: {
    layout: "padded",
  },
  args: {
    onSelectVolume: () => {},
    onChangeDisplayMode: () => {},
    onToggleCoverEditMode: () => {},
    onOpenVolumeCoverSettings: () => {},
    onReextractAllCovers: () => {},
  },
};

export default meta;
type Story = StoryObj<typeof SeriesVolumeListSection>;

/** 既定の木製本棚コレクション表示（単巻・合本・読了/読書中/未読混在） */
export const MixedVolumes: Story = {
  name: "木製本棚コレクション表示（通常）",
  args: {
    volumes: SAMPLE_VOLUMES,
    displayMode: "shelf",
    representativeVolumeId: "vol-1",
    wingThemePreset: "amber",
  },
};

/** 表紙調整モード ON（代表バッジ・カスタム設定バッジ・作品一括再抽出バナー表示） */
export const CoverEditMode: Story = {
  name: "木製本棚（表紙調整モード）",
  args: {
    volumes: SAMPLE_VOLUMES,
    displayMode: "shelf",
    isCoverEditMode: true,
    representativeVolumeId: "vol-1",
    wingThemePreset: "emerald",
    canRetryCovers: true,
  },
};

/** 詳細リスト表示モード（ファイル名・サイズ・詳細進捗・常設表紙設定ボタン付き） */
export const ListView: Story = {
  name: "詳細リスト表示モード",
  args: {
    volumes: SAMPLE_VOLUMES.slice(0, 3),
    displayMode: "list",
    representativeVolumeId: "vol-1",
  },
};

const VOLUMES_WITH_ERRORS: readonly SeriesDetailVolumeItem[] = [
  {
    ...SAMPLE_VOLUMES[0]!,
    volume: {
      ...SAMPLE_VOLUMES[0]!.volume,
      coverStatus: "ready",
    },
  },
  {
    ...SAMPLE_VOLUMES[1]!,
    volume: {
      ...SAMPLE_VOLUMES[1]!.volume,
      coverStatus: "error",
    },
  },
  {
    ...SAMPLE_VOLUMES[2]!,
    volume: {
      ...SAMPLE_VOLUMES[2]!.volume,
      coverStatus: "error",
    },
  },
];

/** 表紙取得失敗巻があり再試行可能な状態 */
export const WithCoverErrors: Story = {
  name: "表紙取得失敗あり（再試行可能）",
  args: {
    volumes: VOLUMES_WITH_ERRORS,
    displayMode: "shelf",
    canRetryCovers: true,
    onRetryFailedCovers: () => {},
  },
};

/** 表紙取得失敗巻があるが未連携・同期中のため再試行非活性な状態 */
export const WithCoverErrorsDisabled: Story = {
  name: "表紙取得失敗あり（再試行非活性）",
  args: {
    volumes: VOLUMES_WITH_ERRORS,
    displayMode: "shelf",
    canRetryCovers: false,
    onRetryFailedCovers: () => {},
  },
};
