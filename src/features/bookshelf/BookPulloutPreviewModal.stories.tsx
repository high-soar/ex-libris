import type { Meta, StoryObj } from "@storybook/react";
import type { ReadStatus, VolumeRecord } from "../../storage/types";
import { BookPulloutPreviewModal } from "./BookPulloutPreviewModal";
import type { BookshelfSeriesCardItem } from "./bookshelfViewModel";

function createDeterministicCoverBlob(): Blob {
  const svg = [
    '<svg xmlns="http://www.w3.org/2000/svg" width="240" height="340" viewBox="0 0 240 340">',
    '<rect width="240" height="340" fill="#172033"/>',
    '<rect x="16" y="20" width="208" height="300" rx="10" fill="none" stroke="#d9a05b" stroke-width="3"/>',
    '<text x="120" y="162" text-anchor="middle" fill="#fef3c7" font-family="DejaVu Sans, sans-serif" font-size="22" font-weight="bold">EXLIBRIS</text>',
    '<text x="120" y="194" text-anchor="middle" fill="#d9a05b" font-family="DejaVu Sans, sans-serif" font-size="13">PREVIEW COVER</text>',
    "</svg>",
  ].join("");
  return new Blob([svg], { type: "image/svg+xml" });
}

const SAMPLE_COVER_BLOB = createDeterministicCoverBlob();

function createVolume(
  id: string,
  seriesId: string,
  volumeLabel: string,
  coverBlob: Blob | null = null,
): VolumeRecord {
  return {
    id,
    seriesId,
    volumeNumber: 1,
    volumeLabel,
    rawFileName: `${seriesId}-${volumeLabel}.cbz`,
    driveFileId: `drive-${id}`,
    parentFolderId: "folder-1",
    rootFolderId: "root-manga",
    fileSize: 30_000_000,
    md5Checksum: `md5-${id}`,
    driveModifiedTime: 1_730_000_000_000,
    coverBlob,
    coverStatus: coverBlob !== null ? "ready" : "pending",
    coverCropMode: "auto",
    coverPageIndex: 0,
    coverUpdatedAt: null,
    isTrashed: 0,
    addedAt: 1_730_000_000_000,
    updatedAt: 1_730_000_000_000,
  };
}

function createItem(params: {
  readonly seriesId: string;
  readonly title: string;
  readonly authors: readonly string[];
  readonly tags: readonly string[];
  readonly volumeCount: number;
  readonly completedCount: number;
  readonly readStatus: ReadStatus;
  readonly quickLaunchVolumeLabel: string;
  readonly quickLaunchProgressPercent: number | null;
  readonly quickLaunchLabel: string;
  readonly coverBlob?: Blob | null;
}): BookshelfSeriesCardItem {
  const repVol = createVolume(
    `vol-${params.seriesId}-1`,
    params.seriesId,
    "第1巻",
    params.coverBlob ?? null,
  );
  const quickVol = createVolume(
    `vol-${params.seriesId}-q`,
    params.seriesId,
    params.quickLaunchVolumeLabel,
    null,
  );
  return {
    seriesId: params.seriesId,
    title: params.title,
    titleReading: params.title,
    authors: params.authors,
    publisher: "小学館",
    label: "少年サンデーコミックス",
    tags: params.tags,
    rootFolderIds: ["root-manga"],
    volumeCount: params.volumeCount,
    completedCount: params.completedCount,
    readStatus: params.readStatus,
    lastReadAt: params.readStatus === "unread" ? null : 1_730_500_000_000,
    latestVolumeAddedAt: 1_730_100_000_000,
    seriesAddedAt: 1_730_000_000_000,
    representativeVolume: repVol,
    quickLaunchVolume: quickVol,
    quickLaunchVolumeId: quickVol.id,
    quickLaunchKind:
      params.readStatus === "reading"
        ? "continue"
        : params.readStatus === "completed"
          ? "reread"
          : "start",
    quickLaunchProgressPercent: params.quickLaunchProgressPercent,
    quickLaunchLabel: params.quickLaunchLabel,
    volumeCountByRootFolderId: { "root-manga": params.volumeCount },
  };
}

const READING_WITH_PROGRESS_ITEM = createItem({
  seriesId: "series-frieren",
  title: "葬送のフリーレン",
  authors: ["山田鐘人", "アベツカサ"],
  tags: ["ファンタジー", "冒険", "ドラマ"],
  volumeCount: 12,
  completedCount: 5,
  readStatus: "reading",
  quickLaunchVolumeLabel: "第6巻",
  quickLaunchProgressPercent: 64,
  quickLaunchLabel: "続きを読む (第6巻)",
  coverBlob: SAMPLE_COVER_BLOB,
});

const READING_WITHOUT_PROGRESS_ITEM = createItem({
  seriesId: "series-dungeon",
  title: "ダンジョン飯",
  authors: ["九井諒子"],
  tags: ["ファンタジー", "グルメ"],
  volumeCount: 14,
  completedCount: 4,
  readStatus: "reading",
  quickLaunchVolumeLabel: "第5巻",
  quickLaunchProgressPercent: null,
  quickLaunchLabel: "次を読む (第5巻)",
});

const UNREAD_NO_AUTHORS_ITEM = createItem({
  seriesId: "series-anthology",
  title: "星屑の図書館アンソロジー",
  authors: [],
  tags: [],
  volumeCount: 3,
  completedCount: 0,
  readStatus: "unread",
  quickLaunchVolumeLabel: "第1巻",
  quickLaunchProgressPercent: null,
  quickLaunchLabel: "読む (第1巻)",
});

const COMPLETED_MANY_TAGS_ITEM = createItem({
  seriesId: "series-akira",
  title: "AKIRA",
  authors: ["大友克洋"],
  tags: ["SF", "アクション", "サイバーパンク", "名作", "完結"],
  volumeCount: 6,
  completedCount: 6,
  readStatus: "completed",
  quickLaunchVolumeLabel: "第1巻",
  quickLaunchProgressPercent: null,
  quickLaunchLabel: "最初から読む",
  coverBlob: SAMPLE_COVER_BLOB,
});

const meta: Meta<typeof BookPulloutPreviewModal> = {
  title: "Bookshelf/BookPulloutPreviewModal",
  component: BookPulloutPreviewModal,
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
    item: READING_WITH_PROGRESS_ITEM,
    wingName: "マンガ本館",
    onQuickRead: () => {},
    onOpenDetail: () => {},
    onClose: () => {},
  },
};

export default meta;
type Story = StoryObj<typeof BookPulloutPreviewModal>;

/** 読書中（進捗%あり）の本引き抜きプレビュー */
export const ReadingWithProgress: Story = {
  name: "読書中（進捗あり）",
};

/** 読書中（進捗%なし・次巻待機）の本引き抜きプレビュー */
export const ReadingWithoutProgress: Story = {
  name: "読書中（進捗なし）",
  args: {
    item: READING_WITHOUT_PROGRESS_ITEM,
  },
};

/** 未読・著者なし・タグなしの本引き抜きプレビュー */
export const UnreadWithoutAuthors: Story = {
  name: "未読（著者・タグなし）",
  args: {
    item: UNREAD_NO_AUTHORS_ITEM,
  },
};

/** 全巻読了・タグ4件以上（先頭3件表示）の本引き抜きプレビュー */
export const CompletedManyTags: Story = {
  name: "全巻読了（タグ超過省略）",
  args: {
    item: COMPLETED_MANY_TAGS_ITEM,
    wingName: "SF書庫",
  },
};

/** 閉鎖状態（item=null のため DOM 非出力） */
export const Closed: Story = {
  name: "閉鎖状態",
  tags: ["skip-vrt"],
  args: {
    item: null,
  },
};
