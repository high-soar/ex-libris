import type { Meta, StoryObj } from "@storybook/react";
import { EMPTY_BOOKSHELF_FILTER_CRITERIA } from "../../shared/bookshelf/bookshelfSearchEngine";
import { INITIAL_COVER_EXTRACTION_SNAPSHOT } from "../../shared/sync/coverExtractionStateStore";
import { BookshelfWingStatusStrip } from "./BookshelfWingStatusStrip";

const meta: Meta<typeof BookshelfWingStatusStrip> = {
  title: "Bookshelf/BookshelfWingStatusStrip",
  component: BookshelfWingStatusStrip,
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
    appliedFilter: EMPTY_BOOKSHELF_FILTER_CRITERIA,
    activeRoots: [
      {
        folderId: "root-manga",
        folderName: "Comics",
        displayName: "マンガ館",
        resolvedName: "マンガ館",
        iconPreset: "manga",
        themePreset: "amber",
      },
    ],
    onClearFilter: () => {},
    coverExtractionState: INITIAL_COVER_EXTRACTION_SNAPSHOT,
    canRetryCovers: true,
    onRetryFailedCovers: () => {},
    syncErrorMessage: null,
  },
};

export default meta;
type Story = StoryObj<typeof BookshelfWingStatusStrip>;

/** 通常時（フィルタ・表紙処理・同期エラーなし）は非表示 */
export const HiddenWhenIdle: Story = {
  name: "通常時（非表示）",
  tags: ["skip-vrt"],
};

/** 検索フィルタ適用中のみ表示 */
export const ActiveFilterOnly: Story = {
  name: "フィルタ適用中",
  args: {
    appliedFilter: {
      query: "フリーレン",
      rootFolderId: null,
      readStatus: "reading",
      tags: ["ファンタジー"],
    },
  },
};

/** 表紙抽出進捗および未取得エラー再試行表示 */
export const CoverExtractionProgress: Story = {
  name: "表紙抽出中・未取得あり",
  args: {
    coverExtractionState: {
      phase: "running",
      totalCount: 24,
      readyCount: 16,
      pendingCount: 6,
      errorCount: 2,
      activeVolumeId: "vol-17",
      pauseReasons: [],
    },
  },
};

/** クラウド表紙差分パックから段階復元中の進捗表示（cover-restore 調停中） */
export const CoverRestoringFromCloud: Story = {
  name: "クラウド復元中",
  args: {
    coverExtractionState: {
      phase: "paused",
      totalCount: 24,
      readyCount: 12,
      pendingCount: 12,
      errorCount: 0,
      activeVolumeId: null,
      pauseReasons: ["cover-restore"],
    },
  },
};

/** 同期エラーとフィルタ適用が重複発生した状態 */
export const SyncErrorAndFilter: Story = {
  name: "同期エラー・フィルタ併用",
  args: {
    appliedFilter: {
      query: "",
      rootFolderId: "root-manga",
      readStatus: "unread",
      tags: ["SF", "冒険"],
    },
    syncErrorMessage: "Google Drive の同期に失敗しました（401 UNAUTHORIZED）",
  },
};
