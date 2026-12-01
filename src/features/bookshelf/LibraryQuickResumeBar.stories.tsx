import type { Meta, StoryObj } from "@storybook/react";
import type { CoverStatus, VolumeRecord } from "../../storage/types";
import type { EntranceQuickResumeItem } from "./bookshelfViewModel";
import { LibraryQuickResumeBar } from "./LibraryQuickResumeBar";

function createSampleVolume(
  id: string,
  seriesId: string,
  volumeLabel: string,
  coverStatus: CoverStatus,
): VolumeRecord {
  return {
    id,
    seriesId,
    volumeNumber: 11,
    volumeLabel,
    rawFileName: `${volumeLabel}.cbz`,
    driveFileId: `drive-${id}`,
    parentFolderId: "folder-manga",
    rootFolderId: "root-manga",
    fileSize: 48_000_000,
    md5Checksum: "md5-quick",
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

const CONTINUE_ITEM: EntranceQuickResumeItem = {
  seriesId: "series-frieren",
  seriesTitle: "葬送のフリーレン",
  volume: createSampleVolume("vol-11", "series-frieren", "第11巻", "pending"),
  kind: "continue",
  progressPercent: 78,
  wingName: "マンガ館",
};

const CONTINUE_NO_PERCENT_ITEM: EntranceQuickResumeItem = {
  seriesId: "series-frieren",
  seriesTitle: "葬送のフリーレン",
  volume: createSampleVolume("vol-11b", "series-frieren", "第11巻", "error"),
  kind: "continue",
  progressPercent: null,
  wingName: "マンガ館",
};

const NEXT_VOLUME_ITEM: EntranceQuickResumeItem = {
  seriesId: "series-dungeon",
  seriesTitle: "ダンジョン飯",
  volume: createSampleVolume("vol-12", "series-dungeon", "第12巻", "ready"),
  kind: "next",
  progressPercent: null,
  wingName: "メインコミック館",
};

const meta: Meta<typeof LibraryQuickResumeBar> = {
  title: "Bookshelf/LibraryQuickResumeBar",
  component: LibraryQuickResumeBar,
  parameters: {
    layout: "fullscreen",
  },
  decorators: [
    (Story) => (
      <div className="min-h-screen bg-[#0b0f17] p-4 sm:p-6 text-slate-100">
        <div className="mx-auto max-w-3xl">
          <Story />
        </div>
      </div>
    ),
  ],
  args: {
    item: CONTINUE_ITEM,
    onQuickRead: () => {},
  },
};

export default meta;
type Story = StoryObj<typeof LibraryQuickResumeBar>;

/** 読書中の最新巻（進捗率あり・表紙抽出待ち）の 1 タップ再開バー */
export const ContinueReading: Story = {
  name: "読書中の続き（進捗率あり）",
};

/** 読書中だが総ページ数未確定で進捗率 null の 1 タップ再開バー */
export const ContinueReadingWithoutPercent: Story = {
  name: "読書中の続き（進捗率なし）",
  args: {
    item: CONTINUE_NO_PERCENT_ITEM,
  },
};

/** 前巻読了直後の未読次巻を提案する 1 タップ再開バー */
export const NextVolume: Story = {
  name: "前巻読了後の未読次巻",
  args: {
    item: NEXT_VOLUME_ITEM,
  },
};

/** 再開対象が存在しない場合の非表示状態 */
export const Empty: Story = {
  name: "対象なし（非表示）",
  tags: ["skip-vrt"],
  args: {
    item: null,
  },
};
