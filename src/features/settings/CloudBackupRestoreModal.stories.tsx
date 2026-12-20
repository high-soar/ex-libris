import type { Meta, StoryObj } from "@storybook/react";
import type { CloudBackupMetadata } from "../../providers/sync/types";
import { CloudBackupRestoreModal } from "./CloudBackupRestoreModal";

const noop = () => {};

const SAMPLE_MANUAL_BACKUP: CloudBackupMetadata = {
  fileId: "backup-manual-1",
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

const SAMPLE_AUTO_BACKUP: CloudBackupMetadata = {
  fileId: "backup-auto-1",
  name: "ex-libris-backup-auto-1764070200000-b2c3d4e5.json.gz",
  kind: "auto",
  schemaVersion: 1,
  appVersion: "0.7.0",
  createdAt: Date.UTC(2026, 10, 25, 11, 30, 0),
  byteSize: 1_572_864,
  contentHash: "b".repeat(64),
  counts: {
    roots: 1,
    series: 5,
    volumes: 20,
    progress: 10,
    collections: 2,
    seriesCollections: 6,
    bookmarks: 3,
  },
};

const meta: Meta<typeof CloudBackupRestoreModal> = {
  title: "Settings/CloudBackupRestoreModal",
  component: CloudBackupRestoreModal,
  parameters: {
    layout: "fullscreen",
  },
  decorators: [
    (Story) => (
      <div className="min-h-screen bg-slate-950 p-6 text-slate-100">
        <Story />
      </div>
    ),
  ],
  args: {
    target: SAMPLE_MANUAL_BACKUP,
    currentActiveRootCount: 0,
    currentActiveSeriesCount: 0,
    currentActiveVolumeCount: 0,
    isRestoring: false,
    onConfirm: noop,
    onClose: noop,
  },
};

export default meta;
type Story = StoryObj<typeof CloudBackupRestoreModal>;

/** target=null でモーダルが非表示（null 返却）となる閉鎖状態 */
export const Closed: Story = {
  name: "閉鎖状態（非表示）",
  tags: ["skip-vrt"],
  args: {
    target: null,
  },
};

/** 空 DB へ手動バックアップを復元する確認モーダル（上書き警告なし） */
export const OpenEmptyDb: Story = {
  name: "展開中（空DB復元・手動）",
  args: {
    target: SAMPLE_MANUAL_BACKUP,
  },
};

/** 既存蔵書がある非空 DB へ自動バックアップを上書き復元する確認モーダル（上書き警告あり） */
export const OpenOverwriteWarning: Story = {
  name: "展開中（非空DB上書き警告・自動）",
  args: {
    target: SAMPLE_AUTO_BACKUP,
    currentActiveRootCount: 2,
    currentActiveSeriesCount: 10,
    currentActiveVolumeCount: 32,
  },
};

/** 復元実行中でボタン・背景閉鎖をロックしている状態 */
export const Restoring: Story = {
  name: "復元実行中（操作ロック）",
  args: {
    target: SAMPLE_MANUAL_BACKUP,
    currentActiveRootCount: 1,
    currentActiveSeriesCount: 3,
    currentActiveVolumeCount: 8,
    isRestoring: true,
  },
};
