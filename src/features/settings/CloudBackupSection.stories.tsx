import type { Meta, StoryObj } from "@storybook/react";
import type { CloudBackupMetadata } from "../../providers/sync/types";
import { INITIAL_COVER_BACKUP_SNAPSHOT } from "../../shared/sync/coverBackupStateStore";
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

const SAMPLE_BACKUP_LIST: readonly CloudBackupMetadata[] = [
  {
    fileId: "bk-manual-1",
    name: "ex-libris-backup-manual-1764073800000-a1b2c3d4.json.gz",
    kind: "manual",
    schemaVersion: 1,
    appVersion: "0.7.0",
    createdAt: FIXED_BACKUP_AT,
    byteSize: 24_576,
    contentHash: "a".repeat(64),
    counts: SAMPLE_COUNTS,
  },
  {
    fileId: "bk-auto-1",
    name: "ex-libris-backup-auto-1764070200000-b2c3d4e5.json.gz",
    kind: "auto",
    schemaVersion: 1,
    appVersion: "0.7.0",
    createdAt: FIXED_BACKUP_AT - 3_600_000,
    byteSize: 1_572_864,
    contentHash: "b".repeat(64),
    counts: {
      roots: 2,
      series: 11,
      volumes: 44,
      progress: 20,
      collections: 3,
      seriesCollections: 12,
      bookmarks: 5,
    },
  },
];

const SAMPLE_UNSUPPORTED_BACKUP: CloudBackupMetadata = {
  fileId: "bk-future-1",
  name: "ex-libris-backup-manual-1764077400000-c3d4e5f6.json.gz",
  kind: "manual",
  schemaVersion: 2,
  appVersion: "1.0.0",
  createdAt: FIXED_BACKUP_AT + 3_600_000,
  byteSize: 32_768,
  contentHash: "c".repeat(64),
  counts: SAMPLE_COUNTS,
};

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
    storagePhase: "ready",
    healthKind: "healthy",
    activeRootCount: 2,
    activeSeriesCount: 12,
    secretRootCount: 0,
    syncPhase: "idle",
    backupPhase: "idle",
    lastSuccess: null,
    autoBackupEnabled: true,
    includeSecretWings: true,
    coverBackupEnabled: true,
    coverBackupState: INITIAL_COVER_BACKUP_SNAPSHOT,
    isLoadingSettings: false,
    isSavingSettings: false,
    isAuthorizingAppDataScope: false,
    isRunningManualBackup: false,
    isClearingStorageCache: false,
    isDeletingCloudCovers: false,
    isBackBlocked: false,
    backupList: [],
    isLoadingBackupList: false,
    backupListErrorMessage: null,
    isRestoringBackup: false,
    feedbackMessage: null,
    errorMessage: null,
    coverBackupFeedbackMessage: null,
    coverBackupErrorMessage: null,
    onAuthorizeAppDataScope: noop,
    onToggleAutoBackup: noop,
    onToggleIncludeSecretWings: noop,
    onToggleCoverBackup: noop,
    onRunManualBackup: noop,
    onRefreshBackupList: noop,
    onSelectRestoreBackup: noop,
    onStartManualCoverBackup: noop,
    onStartManualCoverRestore: noop,
    onCancelCoverBackupOperation: noop,
    onOpenDeleteCoverBackupModal: noop,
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
    backupPhase: "idle",
    errorMessage: "バックアップ対象データがありません",
  },
};

/** 保存済みサマリ（全7件数・Asia/Tokyo日時）とシークレット館トグル・表紙同期済みサマリを表示した状態 */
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
    coverBackupState: {
      ...INITIAL_COVER_BACKUP_SNAPSHOT,
      phase: "idle",
      syncedCoverCount: 48,
      syncedTotalBytes: 2_621_440,
      lastSuccessAt: FIXED_BACKUP_AT,
    },
    backupList: SAMPLE_BACKUP_LIST,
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
    backupList: SAMPLE_BACKUP_LIST,
  },
};

/** ローカル DB 障害のためバックアップを停止している状態 */
export const StorageUnhealthy: Story = {
  name: "DB障害のため停止",
  args: {
    healthKind: "db-error",
    backupPhase: "error",
    backupList: SAMPLE_BACKUP_LIST,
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
    coverBackupEnabled: false,
    backupPhase: "error",
    coverBackupState: {
      ...INITIAL_COVER_BACKUP_SNAPSHOT,
      phase: "error",
      errorCode: "RATE_LIMITED",
      errorMessage:
        "Googleドライブの通信制限中です。しばらく待ってから再試行してください",
    },
    lastSuccess: {
      at: FIXED_BACKUP_AT,
      kind: "auto",
      byteSize: 512,
      counts: SAMPLE_COUNTS,
    },
    backupListErrorMessage: "Googleドライブとの通信に失敗しました",
    errorMessage: "Googleドライブとの通信に失敗しました",
  },
};

/** 連携済みでローカル DB が空（empty-while-linked）でも一覧取得・復元が可能な状態 */
export const EmptyWhileLinkedWithBackups: Story = {
  name: "空DB（連携済・復元可能）",
  args: {
    healthKind: "empty-while-linked",
    activeRootCount: 0,
    activeSeriesCount: 0,
    backupList: [SAMPLE_UNSUPPORTED_BACKUP, ...SAMPLE_BACKUP_LIST],
  },
};

/** バックアップ一覧取得中のローディング状態 */
export const LoadingBackupList: Story = {
  name: "一覧取得中",
  args: {
    isLoadingBackupList: true,
  },
};

/** バックアップ復元実行中で全操作を排他ロックした状態 */
export const RestoringBackup: Story = {
  name: "復元実行中（排他ロック）",
  args: {
    secretRootCount: 1,
    isRestoringBackup: true,
    isBackBlocked: true,
    backupList: SAMPLE_BACKUP_LIST,
  },
};

/** ストレージ診断の初期化中（initializing）は空DB誤認せず手動バックアップ・復元を抑止する状態 */
export const InitializingStorage: Story = {
  name: "ストレージ診断初期化中（空DB誤認・操作抑止）",
  args: {
    storagePhase: "initializing",
    activeRootCount: 0,
    activeSeriesCount: 0,
    backupList: SAMPLE_BACKUP_LIST,
  },
};

/** 表紙差分バックアップがバックグラウンド進行中の状態（進捗バー・中止ボタン表示） */
export const CoverBackupUploading: Story = {
  name: "表紙バックアップ中（進捗・中止表示）",
  args: {
    coverBackupState: {
      ...INITIAL_COVER_BACKUP_SNAPSHOT,
      phase: "uploading",
      mode: "manual",
      processedCount: 18,
      totalCount: 48,
      syncedCoverCount: 18,
      syncedTotalBytes: 1_048_576,
      lastSuccessAt: FIXED_BACKUP_AT,
    },
    coverBackupFeedbackMessage:
      "表紙のバックアップを開始しました（本棚へ戻っても裏で継続します）。",
  },
};

/** クラウドから表紙パックを段階復元中の状態（進捗バー・スキップボタン表示） */
export const CoverBackupRestoring: Story = {
  name: "表紙を段階復元中（進捗・スキップ表示）",
  args: {
    coverBackupState: {
      ...INITIAL_COVER_BACKUP_SNAPSHOT,
      phase: "restoring",
      mode: "auto",
      processedCount: 12,
      totalCount: 48,
      pendingRestore: true,
    },
  },
};

/** 未完了表紙復元を保持したまま一時停止中の状態（スキップボタン活性） */
export const CoverBackupPausedPendingRestore: Story = {
  name: "表紙復元一時停止中（未完了復元スキップ可）",
  args: {
    coverBackupState: {
      ...INITIAL_COVER_BACKUP_SNAPSHOT,
      phase: "paused",
      pauseReasons: ["offline"],
      pendingRestore: true,
    },
  },
};

/** クラウド表紙データ一括削除の実行中状態（全操作排他ロック） */
export const DeletingCloudCovers: Story = {
  name: "クラウド表紙削除中（排他ロック）",
  args: {
    secretRootCount: 1,
    isDeletingCloudCovers: true,
    isBackBlocked: true,
    coverBackupState: {
      ...INITIAL_COVER_BACKUP_SNAPSHOT,
      phase: "deleting",
      mode: "manual",
    },
    backupList: SAMPLE_BACKUP_LIST,
  },
};
