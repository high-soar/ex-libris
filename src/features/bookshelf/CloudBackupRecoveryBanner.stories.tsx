import type { Meta, StoryObj } from "@storybook/react";
import type { CloudBackupMetadata } from "../../providers/sync/types";
import { CloudBackupRecoveryBanner } from "./CloudBackupRecoveryBanner";

const noop = () => {};

const SAMPLE_LATEST_BACKUP: CloudBackupMetadata = {
  fileId: "backup-latest-1",
  name: "ex-libris-backup-manual-1764073800000-a1b2c3d4.json.gz",
  kind: "manual",
  schemaVersion: 1,
  appVersion: "0.7.0",
  createdAt: Date.UTC(2026, 10, 25, 12, 30, 0),
  byteSize: 49_152,
  contentHash: "a".repeat(64),
  counts: {
    roots: 2,
    series: 12,
    volumes: 48,
    progress: 36,
    collections: 4,
    seriesCollections: 15,
    bookmarks: 7,
  },
};

const meta: Meta<typeof CloudBackupRecoveryBanner> = {
  title: "Bookshelf/CloudBackupRecoveryBanner",
  component: CloudBackupRecoveryBanner,
  parameters: {
    layout: "padded",
  },
  decorators: [
    (Story) => (
      <div className="min-h-screen bg-slate-950 p-6 text-slate-100">
        <Story />
      </div>
    ),
  ],
  args: {
    latestBackup: SAMPLE_LATEST_BACKUP,
    backupCount: 3,
    onOpenRestore: noop,
    onDismiss: noop,
  },
};

export default meta;
type Story = StoryObj<typeof CloudBackupRecoveryBanner>;

/** バックアップ 0 件のため非表示（null 返却）となる状態 */
export const Hidden: Story = {
  name: "非表示（バックアップ0件）",
  tags: ["skip-vrt"],
  args: {
    latestBackup: null,
    backupCount: 0,
  },
};

/** 最新バックアップ情報（件数・日時・種別・サイズ・作品/巻数）付きの復旧誘導バナー */
export const WithLatestBackup: Story = {
  name: "復旧誘導バナー表示（最新情報あり）",
  args: {
    latestBackup: SAMPLE_LATEST_BACKUP,
    backupCount: 3,
  },
};

/** 最新メタデータが null で件数のみ判明している復旧誘導バナー */
export const WithoutLatestDetail: Story = {
  name: "復旧誘導バナー表示（件数のみ）",
  args: {
    latestBackup: null,
    backupCount: 1,
  },
};
