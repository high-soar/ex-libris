import type { Meta, StoryObj } from "@storybook/react";
import { CloudBackupSection } from "./CloudBackupSection";

const noop = () => {};

const FIXED_BACKUP_AT = Date.UTC(2026, 10, 25, 12, 30, 0);

const SAMPLE_COUNTS = {
  roots: 2,
  series: 12,
  volumes: 48,
  progress: 24,
  collections: 3,
  seriesCollections: 15,
  bookmarks: 7,
} as const;

const meta: Meta<typeof CloudBackupSection> = {
  title: "Settings/CloudBackupSection",
  component: CloudBackupSection,
  parameters: {
    layout: "fullscreen",
  },
  decorators: [
    (Story) => (
      <div className="min-h-screen bg-slate-950 p-6 text-slate-100">
        <div className="mx-auto max-w-3xl">
          <Story />
        </div>
      </div>
    ),
  ],
  args: {
    authStatus: "connected",
    hasAppDataScope: true,
    healthKind: "healthy",
    activeRootCount: 2,
    activeSeriesCount: 12,
    secretRootCount: 0,
    syncPhase: "idle",
    backupPhase: "idle",
    lastSuccess: null,
    autoBackupEnabled: true,
    includeSecretWings: true,
    isLoadingSettings: false,
    isSavingSettings: false,
    isAuthorizingAppDataScope: false,
    isRunningManualBackup: false,
    isClearingStorageCache: false,
    isBackBlocked: false,
    feedbackMessage: null,
    errorMessage: null,
    onAuthorizeAppDataScope: noop,
    onToggleAutoBackup: noop,
    onToggleIncludeSecretWings: noop,
    onRunManualBackup: noop,
  },
};

export default meta;
type Story = StoryObj<typeof CloudBackupSection>;

/** Google アカウント未連携時の初期状態（バックアップ実行不可・自動設定は変更可） */
export const Unlinked: Story = {
  name: "未連携（設定のみ操作可）",
  args: {
    authStatus: "unlinked",
    hasAppDataScope: false,
  },
};

/** 既存 drive.readonly 連携済みで drive.appdata 権限未許可の状態 */
export const ScopeRequired: Story = {
  name: "権限未許可（追加同意ボタン表示）",
  args: {
    hasAppDataScope: false,
  },
};

/** DB が空のためバックアップをスキップした中立エラー表示状態 */
export const EmptyDbSkipped: Story = {
  name: "空DB（スキップ・中立文言）",
  args: {
    activeRootCount: 0,
    activeSeriesCount: 0,
    backupPhase: "error",
    errorMessage: "バックアップ対象データがありません",
  },
};

/** 保存済みサマリ（全7件数・Asia/Tokyo日時）とシークレット館トグルを表示した状態 */
export const SavedWithSecretToggle: Story = {
  name: "保存済み（全7件数・シークレット館設定表示）",
  args: {
    secretRootCount: 1,
    backupPhase: "completed",
    lastSuccess: {
      at: FIXED_BACKUP_AT,
      kind: "manual",
      byteSize: 24_576,
      counts: SAMPLE_COUNTS,
    },
    feedbackMessage: "バックアップを保存しました。",
  },
};

/** 手動バックアップ実行中でトグル・ボタンを排他ロックした状態 */
export const Running: Story = {
  name: "バックアップ実行中（排他ロック）",
  args: {
    secretRootCount: 1,
    backupPhase: "running",
    isRunningManualBackup: true,
    isBackBlocked: true,
    lastSuccess: {
      at: FIXED_BACKUP_AT,
      kind: "auto",
      byteSize: 1_572_864,
      counts: SAMPLE_COUNTS,
    },
  },
};

/** ローカル DB 障害のためバックアップを停止している状態 */
export const StorageUnhealthy: Story = {
  name: "DB障害のため停止",
  args: {
    healthKind: "db-error",
    backupPhase: "error",
    errorMessage:
      "ローカルデータベースの状態を確認できないためバックアップを中断しました",
  },
};

/** シークレット館除外 OFF かつ通信エラー発生時の状態 */
export const ErrorWithSecretExcluded: Story = {
  name: "エラー表示（シークレット館除外OFF）",
  args: {
    secretRootCount: 2,
    includeSecretWings: false,
    autoBackupEnabled: false,
    backupPhase: "error",
    lastSuccess: {
      at: FIXED_BACKUP_AT,
      kind: "auto",
      byteSize: 512,
      counts: SAMPLE_COUNTS,
    },
    errorMessage: "Googleドライブとの通信に失敗しました",
  },
};
