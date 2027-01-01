import type { ReactNode, RefObject } from "react";
import type { CoverBackupProgressSnapshot } from "../../providers/sync/coverPackTypes";
import {
  BACKUP_SCHEMA_VERSION,
  type CloudBackupCounts,
  type CloudBackupKind,
  type CloudBackupMetadata,
  type CloudBackupUiPhase,
} from "../../providers/sync/types";
import type { DriveSyncUiPhase } from "../../shared/sync/driveSyncStateStore";
import type {
  StorageHealthKind,
  StorageHealthSnapshot,
} from "../../storage/storageHealthStore";
import {
  formatByteSize,
  formatSyncTimestamp,
} from "../bookshelf/bookshelfViewModel";
import { INITIAL_COVER_BACKUP_SNAPSHOT } from "../../shared/sync/coverBackupStateStore";
import {
  formatCloudBackupCountLabels,
  formatCoverBackupProgress,
  formatCoverBackupSummary,
  resolveCoverBackupErrorMessage,
  resolveCoverBackupStatusBadge,
} from "./cloudBackupDisplay";
import type { GoogleAccountAuthStatus } from "./types";

export interface CloudBackupLastSuccessSummary {
  readonly at: number;
  readonly kind: CloudBackupKind;
  readonly byteSize: number;
  readonly counts: CloudBackupCounts;
}

export interface CloudBackupSectionProps {
  readonly authStatus: GoogleAccountAuthStatus;
  readonly hasAppDataScope: boolean;
  readonly storagePhase: StorageHealthSnapshot["phase"];
  readonly healthKind: StorageHealthKind;
  readonly activeRootCount: number;
  readonly activeSeriesCount: number;
  readonly secretRootCount: number;
  readonly syncPhase: DriveSyncUiPhase;
  readonly backupPhase: CloudBackupUiPhase;
  readonly lastSuccess: CloudBackupLastSuccessSummary | null;
  readonly autoBackupEnabled: boolean;
  readonly includeSecretWings: boolean;
  readonly coverBackupEnabled?: boolean;
  readonly coverBackupState?: CoverBackupProgressSnapshot;
  readonly isLoadingSettings?: boolean;
  readonly isSavingSettings: boolean;
  readonly isAuthorizingAppDataScope: boolean;
  readonly isRunningManualBackup: boolean;
  readonly isClearingStorageCache: boolean;
  readonly isDeletingCloudCovers?: boolean;
  readonly isBackBlocked: boolean;
  readonly backupList: readonly CloudBackupMetadata[];
  readonly isLoadingBackupList: boolean;
  readonly backupListErrorMessage: string | null;
  readonly isRestoringBackup: boolean;
  readonly sectionRef?: RefObject<HTMLElement | null>;
  readonly refreshBackupListButtonRef?: RefObject<HTMLButtonElement | null>;
  readonly deleteCoverBackupButtonRef?: RefObject<HTMLButtonElement | null>;
  readonly feedbackMessage: string | null;
  readonly errorMessage: string | null;
  readonly coverBackupFeedbackMessage?: string | null;
  readonly coverBackupErrorMessage?: string | null;
  readonly onAuthorizeAppDataScope: () => void;
  readonly onToggleAutoBackup: (nextEnabled: boolean) => void;
  readonly onToggleIncludeSecretWings: (nextEnabled: boolean) => void;
  readonly onToggleCoverBackup?: (nextEnabled: boolean) => void;
  readonly onRunManualBackup: () => void;
  readonly onRefreshBackupList: () => void;
  readonly onSelectRestoreBackup: (metadata: CloudBackupMetadata) => void;
  readonly onStartManualCoverBackup?: () => void;
  readonly onStartManualCoverRestore?: () => void;
  readonly onCancelCoverBackupOperation?: () => void;
  readonly onOpenDeleteCoverBackupModal?: () => void;
}

interface BackupBadgeConfig {
  readonly label: string;
  readonly className: string;
}

const BADGE_UNLINKED: BackupBadgeConfig = {
  label: "未連携",
  className: "border border-slate-600/60 bg-slate-800 text-slate-300",
};

const BADGE_SCOPE_REQUIRED: BackupBadgeConfig = {
  label: "権限未許可",
  className: "border border-amber-500/40 bg-amber-500/20 text-amber-200",
};

const BADGE_STORAGE_UNHEALTHY: BackupBadgeConfig = {
  label: "DB障害のため停止",
  className: "border border-rose-500/40 bg-rose-950/60 text-rose-300",
};

const BADGE_EMPTY_DB: BackupBadgeConfig = {
  label: "空DB（スキップ）",
  className: "border border-amber-500/40 bg-amber-500/20 text-amber-200",
};

const BADGE_RUNNING: BackupBadgeConfig = {
  label: "バックアップ中",
  className: "border border-indigo-400/40 bg-indigo-500/20 text-indigo-200",
};

const BADGE_RESTORING: BackupBadgeConfig = {
  label: "復元中",
  className: "border border-indigo-400/40 bg-indigo-500/20 text-indigo-200",
};

const BADGE_ERROR: BackupBadgeConfig = {
  label: "エラー",
  className: "border border-rose-500/40 bg-rose-950/60 text-rose-300",
};

const BADGE_SAVED: BackupBadgeConfig = {
  label: "保存済み",
  className: "border border-emerald-500/40 bg-emerald-500/20 text-emerald-300",
};

const BADGE_IDLE: BackupBadgeConfig = {
  label: "待機中",
  className: "border border-slate-600/60 bg-slate-800 text-slate-300",
};

function resolveBackupStatusBadge(params: {
  readonly authStatus: GoogleAccountAuthStatus;
  readonly hasAppDataScope: boolean;
  readonly healthKind: StorageHealthKind;
  readonly isEmptyDb: boolean;
  readonly backupPhase: CloudBackupUiPhase;
  readonly isRestoringBackup: boolean;
  readonly hasLastSuccess: boolean;
}): BackupBadgeConfig {
  if (params.authStatus !== "connected") {
    return BADGE_UNLINKED;
  }
  if (!params.hasAppDataScope) {
    return BADGE_SCOPE_REQUIRED;
  }
  if (
    params.healthKind === "db-error" ||
    params.healthKind === "migration-error"
  ) {
    return BADGE_STORAGE_UNHEALTHY;
  }
  if (params.backupPhase === "running") {
    return BADGE_RUNNING;
  }
  if (params.isRestoringBackup) {
    return BADGE_RESTORING;
  }
  if (params.backupPhase === "error") {
    return BADGE_ERROR;
  }
  if (params.isEmptyDb) {
    return BADGE_EMPTY_DB;
  }
  if (params.hasLastSuccess) {
    return BADGE_SAVED;
  }
  return BADGE_IDLE;
}

function BackupSpinner({
  testId = "settings-backup-spinner",
}: {
  readonly testId?: string;
}): ReactNode {
  return (
    <svg
      data-testid={testId}
      aria-hidden="true"
      className="h-3.5 w-3.5 animate-spin"
      viewBox="0 0 24 24"
      fill="none"
    >
      <circle
        className="opacity-25"
        cx="12"
        cy="12"
        r="10"
        stroke="currentColor"
        strokeWidth="4"
      />
      <path
        className="opacity-75"
        fill="currentColor"
        d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z"
      />
    </svg>
  );
}

export function CloudBackupSection({
  authStatus,
  hasAppDataScope,
  storagePhase,
  healthKind,
  activeRootCount,
  activeSeriesCount,
  secretRootCount,
  syncPhase,
  backupPhase,
  lastSuccess,
  autoBackupEnabled,
  includeSecretWings,
  coverBackupEnabled = true,
  coverBackupState = INITIAL_COVER_BACKUP_SNAPSHOT,
  isLoadingSettings = false,
  isSavingSettings,
  isAuthorizingAppDataScope,
  isRunningManualBackup,
  isClearingStorageCache,
  isDeletingCloudCovers = false,
  isBackBlocked,
  backupList,
  isLoadingBackupList,
  backupListErrorMessage,
  isRestoringBackup,
  sectionRef,
  refreshBackupListButtonRef,
  deleteCoverBackupButtonRef,
  feedbackMessage,
  errorMessage,
  coverBackupFeedbackMessage = null,
  coverBackupErrorMessage = null,
  onAuthorizeAppDataScope,
  onToggleAutoBackup,
  onToggleIncludeSecretWings,
  onToggleCoverBackup,
  onRunManualBackup,
  onRefreshBackupList,
  onSelectRestoreBackup,
  onStartManualCoverBackup,
  onStartManualCoverRestore,
  onCancelCoverBackupOperation,
  onOpenDeleteCoverBackupModal,
}: CloudBackupSectionProps): ReactNode {
  const isStorageReady = storagePhase === "ready";
  const isEmptyDb =
    isStorageReady && activeRootCount === 0 && activeSeriesCount === 0;
  const isSyncing = syncPhase === "syncing";
  const badge = resolveBackupStatusBadge({
    authStatus,
    hasAppDataScope,
    healthKind,
    isEmptyDb,
    backupPhase,
    isRestoringBackup,
    hasLastSuccess: lastSuccess !== null,
  });
  const isShowingRunningBadge =
    badge === BADGE_RUNNING || badge === BADGE_RESTORING;

  const showAuthorizePrompt = authStatus === "connected" && !hasAppDataScope;
  const isAuthorizeDisabled =
    isAuthorizingAppDataScope ||
    isSyncing ||
    isRunningManualBackup ||
    isRestoringBackup ||
    isDeletingCloudCovers ||
    isClearingStorageCache ||
    isBackBlocked;

  const isToggleDisabled =
    isSyncing ||
    isLoadingSettings ||
    isSavingSettings ||
    isRunningManualBackup ||
    isRestoringBackup ||
    isDeletingCloudCovers ||
    isClearingStorageCache ||
    isBackBlocked;

  const showSecretToggle = secretRootCount >= 1;
  const canRunManualBackup =
    authStatus === "connected" &&
    hasAppDataScope &&
    !isSyncing &&
    !isBackBlocked &&
    backupPhase !== "running" &&
    !isRestoringBackup &&
    !isDeletingCloudCovers &&
    !isClearingStorageCache &&
    isStorageReady &&
    healthKind === "healthy" &&
    !isEmptyDb;

  const isRefreshListDisabled =
    authStatus !== "connected" ||
    !hasAppDataScope ||
    isLoadingBackupList ||
    isRestoringBackup ||
    isDeletingCloudCovers ||
    isSyncing ||
    isClearingStorageCache ||
    isBackBlocked;

  const canRestoreBase =
    authStatus === "connected" &&
    hasAppDataScope &&
    !isSyncing &&
    !isBackBlocked &&
    !isRestoringBackup &&
    !isDeletingCloudCovers &&
    backupPhase !== "running" &&
    !isClearingStorageCache &&
    isStorageReady &&
    healthKind !== "db-error" &&
    healthKind !== "migration-error";

  const coverBadge = resolveCoverBackupStatusBadge({
    authStatus,
    hasAppDataScope,
    healthKind,
    coverBackupPhase: coverBackupState.phase,
    isDeletingCloudCovers,
    coverBackupEnabled,
    lastCoverBackupAt: coverBackupState.lastSuccessAt,
  });
  const coverSummary = formatCoverBackupSummary({
    lastSuccessAt: coverBackupState.lastSuccessAt,
    syncedCoverCount: coverBackupState.syncedCoverCount,
    syncedTotalBytes: coverBackupState.syncedTotalBytes,
  });
  const coverProgress =
    coverBackupState.phase === "uploading" ||
    coverBackupState.phase === "restoring"
      ? formatCoverBackupProgress(
          coverBackupState.phase,
          coverBackupState.processedCount,
          coverBackupState.totalCount,
        )
      : null;
  const isCoverJobActive =
    coverBackupState.phase === "uploading" ||
    coverBackupState.phase === "restoring" ||
    coverBackupState.phase === "deleting";
  const showCoverCancelButton =
    coverBackupState.phase === "uploading" ||
    coverBackupState.phase === "restoring" ||
    coverBackupState.pendingRestore;
  const canCoverActionBase =
    authStatus === "connected" &&
    hasAppDataScope &&
    !isSyncing &&
    !isBackBlocked &&
    !isRunningManualBackup &&
    !isRestoringBackup &&
    !isDeletingCloudCovers &&
    !isClearingStorageCache &&
    isStorageReady &&
    healthKind !== "db-error" &&
    healthKind !== "migration-error";
  const canStartManualCoverBackup =
    canCoverActionBase &&
    healthKind === "healthy" &&
    !isCoverJobActive &&
    !isEmptyDb;
  const canStartManualCoverRestore =
    canCoverActionBase && !isCoverJobActive && !isEmptyDb;
  const canOpenDeleteCoverBackup = canCoverActionBase;

  const hasListError =
    backupListErrorMessage !== null && backupListErrorMessage.length > 0;
  const hasFeedback = feedbackMessage !== null && feedbackMessage.length > 0;
  const hasError = errorMessage !== null && errorMessage.length > 0;
  const hasCoverFeedback =
    coverBackupFeedbackMessage !== null &&
    coverBackupFeedbackMessage.length > 0;
  const resolvedCoverError = resolveCoverBackupErrorMessage({
    localErrorMessage: coverBackupErrorMessage,
    errorCode: coverBackupState.errorCode,
    errorMessage: coverBackupState.errorMessage,
  });

  return (
    <section
      ref={sectionRef}
      tabIndex={-1}
      data-testid="cloud-backup-section"
      aria-labelledby="cloud-backup-heading"
      className="rounded-2xl border border-slate-800 bg-slate-900 p-5 shadow-lg focus:outline-none sm:p-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2
          id="cloud-backup-heading"
          className="text-base font-bold text-white sm:text-lg"
        >
          クラウドバックアップ
        </h2>
        <span
          data-testid="settings-backup-status-badge"
          className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium ${badge.className}`}
        >
          {isShowingRunningBadge && <BackupSpinner />}
          <span>{badge.label}</span>
        </span>
      </div>

      <p className="mt-2 text-xs leading-relaxed text-slate-400 sm:text-sm">
        Google Drive のアプリ専用隠し領域（
        <code className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-indigo-300">
          appDataFolder
        </code>
        ）へ書誌・進捗・棚・しおり・リーダー設定を圧縮保存します（API
        キー・表紙キャッシュ・ローカル履歴は除外）。
      </p>

      {showAuthorizePrompt && (
        <div className="mt-4 rounded-xl border border-amber-500/40 bg-amber-950/40 px-4 py-3 text-xs leading-relaxed text-amber-200">
          <p>
            バックアップ保存には追加権限（
            <code className="rounded bg-amber-950/80 px-1 py-0.5 font-mono text-amber-100">
              drive.appdata
            </code>
            ）の許可が必要です。許可しない場合でも既存の閲覧・同期は維持されます。
          </p>
          <button
            type="button"
            data-testid="settings-backup-authorize-button"
            disabled={isAuthorizeDisabled}
            onClick={onAuthorizeAppDataScope}
            className="mt-3 inline-flex items-center justify-center touch-manipulation rounded-lg border border-amber-400/60 bg-amber-500/20 px-3.5 py-2 text-xs font-semibold text-amber-100 transition-colors hover:bg-amber-500/30 disabled:cursor-not-allowed disabled:opacity-40 sm:text-sm"
          >
            {isAuthorizingAppDataScope
              ? "権限を確認中..."
              : "バックアップ権限を許可"}
          </button>
        </div>
      )}

      <div
        data-testid="settings-backup-last-summary"
        className="mt-4 rounded-xl border border-slate-800 bg-slate-950/60 px-4 py-3 text-xs"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-slate-400">最新バックアップ</span>
          {lastSuccess === null ? (
            <span className="font-medium text-slate-300">未実行</span>
          ) : (
            <span className="font-medium text-slate-100">
              {formatSyncTimestamp(lastSuccess.at)}（
              {lastSuccess.kind === "manual" ? "手動" : "自動"} /{" "}
              {formatByteSize(lastSuccess.byteSize)}）
            </span>
          )}
        </div>

        {lastSuccess !== null && (
          <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-slate-800/80 pt-2 text-slate-200">
            {formatCloudBackupCountLabels(lastSuccess.counts).map((label) => (
              <span key={label}>{label}</span>
            ))}
          </div>
        )}
      </div>

      <div className="mt-4 space-y-2.5">
        <div className="flex flex-col gap-3 rounded-xl border border-slate-800 bg-slate-950/40 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0 flex-1">
            <p className="text-xs font-semibold text-slate-100 sm:text-sm">
              自動バックアップ
            </p>
            <p className="mt-0.5 text-[11px] leading-relaxed text-slate-400">
              Drive
              同期完了・リーダー離脱・設定や書誌の編集・復帰時に差分がある場合のみ最小
              15 分間隔で保存します（自動最新 3 世代＋手動最新 2 世代）。
            </p>
          </div>
          <button
            type="button"
            data-testid="settings-backup-auto-toggle"
            aria-pressed={autoBackupEnabled}
            disabled={isToggleDisabled}
            onClick={() => onToggleAutoBackup(!autoBackupEnabled)}
            className={`shrink-0 self-start touch-manipulation rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-40 sm:self-center ${
              autoBackupEnabled
                ? "border-emerald-500/40 bg-emerald-500/20 text-emerald-200 hover:bg-emerald-500/30"
                : "border-slate-700 bg-slate-800 text-slate-300 hover:bg-slate-700"
            }`}
          >
            {autoBackupEnabled
              ? "自動バックアップ: ON"
              : "自動バックアップ: OFF"}
          </button>
        </div>

        {showSecretToggle && (
          <div className="flex flex-col gap-3 rounded-xl border border-violet-500/30 bg-violet-950/30 px-4 py-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0 flex-1">
              <p className="text-xs font-semibold text-violet-100 sm:text-sm">
                シークレット館を含める
              </p>
              <p className="mt-0.5 text-[11px] leading-relaxed text-violet-200/80">
                OFF
                にすると、シークレット館のルート・所属巻・関連進捗/しおり・専用シリーズ・シークレット館スマート棚をバックアップ対象から除外し、次回同期時にクラウド上のシークレット館の表紙データも自動削除します（端末ローカルの表紙は保持）。
              </p>
            </div>
            <button
              type="button"
              data-testid="settings-backup-include-secret-toggle"
              aria-pressed={includeSecretWings}
              disabled={isToggleDisabled}
              onClick={() => onToggleIncludeSecretWings(!includeSecretWings)}
              className={`shrink-0 self-start touch-manipulation rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-40 sm:self-center ${
                includeSecretWings
                  ? "border-violet-400/60 bg-violet-500/30 text-violet-100 hover:bg-violet-500/40"
                  : "border-slate-700 bg-slate-800 text-slate-200 hover:bg-slate-700"
              }`}
            >
              {includeSecretWings
                ? "シークレット館を含める: ON"
                : "シークレット館を含める: OFF"}
            </button>
          </div>
        )}
      </div>

      <div className="mt-4 flex flex-col gap-2.5 sm:flex-row">
        <button
          type="button"
          data-testid="settings-backup-run-now-button"
          disabled={!canRunManualBackup}
          onClick={onRunManualBackup}
          className="inline-flex flex-1 items-center justify-center gap-2 touch-manipulation rounded-lg bg-indigo-500 px-4 py-2 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-indigo-400 disabled:cursor-not-allowed disabled:opacity-40 sm:text-sm"
        >
          {backupPhase === "running" || isRunningManualBackup
            ? "バックアップ中..."
            : "今すぐバックアップ"}
        </button>
      </div>

      {hasFeedback && (
        <p
          role="status"
          data-testid="cloud-backup-feedback"
          className="mt-3 rounded-lg border border-emerald-500/40 bg-emerald-950/50 px-3 py-2 text-xs font-medium text-emerald-300"
        >
          {feedbackMessage}
        </p>
      )}

      {hasError && (
        <p
          role="alert"
          data-testid="cloud-backup-error"
          className="mt-3 rounded-lg border border-rose-500/40 bg-rose-950/50 px-3 py-2 text-xs font-medium text-rose-300"
        >
          {errorMessage}
        </p>
      )}

      <div
        data-testid="settings-backup-list-panel"
        className="mt-5 rounded-xl border border-slate-800 bg-slate-950/50 p-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-xs font-semibold text-slate-200 sm:text-sm">
            保存済みバックアップ（復元）
          </h3>
          <button
            ref={refreshBackupListButtonRef}
            type="button"
            data-testid="settings-backup-refresh-list-button"
            disabled={isRefreshListDisabled}
            onClick={onRefreshBackupList}
            className="touch-manipulation rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-40"
          >
            一覧を更新
          </button>
        </div>

        {isLoadingBackupList ? (
          <p
            role="status"
            data-testid="settings-backup-list-loading"
            className="mt-3 text-xs text-slate-400"
          >
            バックアップ一覧を取得中...
          </p>
        ) : hasListError ? (
          <p
            role="alert"
            data-testid="settings-backup-list-error"
            className="mt-3 rounded-lg border border-rose-500/40 bg-rose-950/50 px-3 py-2 text-xs font-medium text-rose-300"
          >
            {backupListErrorMessage}
          </p>
        ) : backupList.length === 0 ? (
          <p
            data-testid="settings-backup-list-empty"
            className="mt-3 text-xs text-slate-400"
          >
            保存済みバックアップはまだありません
          </p>
        ) : (
          <ul className="mt-3 space-y-2.5">
            {backupList.map((item) => {
              const isUnsupported =
                item.schemaVersion !== BACKUP_SCHEMA_VERSION;
              return (
                <li
                  key={item.fileId}
                  data-testid="settings-backup-list-item"
                  data-backup-id={item.fileId}
                  className="rounded-xl border border-slate-800 bg-slate-900/90 p-3 text-xs"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
                          item.kind === "manual"
                            ? "border border-indigo-400/40 bg-indigo-500/20 text-indigo-200"
                            : "border border-slate-600/60 bg-slate-800 text-slate-300"
                        }`}
                      >
                        {item.kind === "manual" ? "手動" : "自動"}
                      </span>
                      <span className="font-medium text-slate-100">
                        {formatSyncTimestamp(item.createdAt)}
                      </span>
                      <span className="text-slate-400">v{item.appVersion}</span>
                      <span className="text-slate-400">
                        {formatByteSize(item.byteSize)}
                      </span>
                      {isUnsupported && (
                        <span
                          data-testid="settings-backup-unsupported-badge"
                          className="rounded-full border border-amber-500/40 bg-amber-500/20 px-2 py-0.5 text-[11px] font-medium text-amber-200"
                        >
                          未対応バージョン（v{item.schemaVersion}）
                        </span>
                      )}
                    </div>
                    <button
                      type="button"
                      data-testid="settings-backup-restore-button"
                      disabled={!canRestoreBase || isUnsupported}
                      onClick={() => onSelectRestoreBackup(item)}
                      className="shrink-0 touch-manipulation rounded-lg border border-indigo-400/50 bg-indigo-500/20 px-3 py-1.5 text-xs font-semibold text-indigo-100 transition-colors hover:bg-indigo-500/30 disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      この内容で復元
                    </button>
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-slate-800/80 pt-2 text-slate-300">
                    {formatCloudBackupCountLabels(item.counts).map((label) => (
                      <span key={label}>{label}</span>
                    ))}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <div
        data-testid="settings-cover-backup-subpanel"
        className="mt-5 rounded-xl border border-slate-800 bg-slate-950/50 p-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-xs font-semibold text-slate-200 sm:text-sm">
            表紙サムネイルの差分バックアップ・復元
          </h3>
          <span
            data-testid="settings-cover-backup-status-badge"
            className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-xs font-medium ${coverBadge.className}`}
          >
            {coverBadge.isSpinning && (
              <BackupSpinner testId="settings-cover-backup-spinner" />
            )}
            <span>{coverBadge.label}</span>
          </span>
        </div>

        <p className="mt-2 text-[11px] leading-relaxed text-slate-400 sm:text-xs">
          抽出済みの表紙サムネイル（WebP）をメタバックアップとは別に差分パック保存し、復元時に画面表示中から順次復元します（進行中も本棚へ戻って操作を続けられます）。
        </p>

        <div
          data-testid="settings-cover-backup-summary"
          className="mt-3 rounded-xl border border-slate-800 bg-slate-900/80 px-3.5 py-2.5 text-xs"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-slate-400">最終同期</span>
            <span className="font-medium text-slate-100">
              {coverSummary.lastSyncedLabel}
            </span>
          </div>
          {coverSummary.totalsLabel !== null && (
            <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2 border-t border-slate-800/80 pt-1.5">
              <span className="text-slate-400">保存済み表紙</span>
              <span className="font-medium text-slate-100">
                {coverSummary.totalsLabel}
              </span>
            </div>
          )}
        </div>

        {coverProgress !== null && (
          <div
            data-testid="settings-cover-backup-progress"
            className="mt-3 rounded-xl border border-slate-800 bg-slate-900/80 px-3.5 py-2.5 text-xs"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="font-medium text-slate-200">
                {coverProgress.label}
              </span>
              <span className="font-semibold text-slate-100">
                {coverProgress.percent}%
              </span>
            </div>
            <div
              role="progressbar"
              aria-label="表紙バックアップ・復元の進捗"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={coverProgress.percent}
              className="mt-2 h-2 w-full overflow-hidden rounded-full bg-slate-800"
            >
              <div
                className="h-full rounded-full bg-sky-500 transition-all"
                style={{ width: `${coverProgress.percent}%` }}
              />
            </div>
          </div>
        )}

        {coverBackupState.pendingRestore &&
          coverBackupState.phase !== "restoring" && (
            <p
              data-testid="settings-cover-backup-pending-restore-notice"
              className="mt-3 rounded-lg border border-sky-500/30 bg-sky-950/30 px-3 py-2 text-[11px] leading-relaxed text-sky-200"
            >
              未完了の表紙復元が待機中です（再開またはスキップできます）。
            </p>
          )}

        <div className="mt-3 flex flex-col gap-3 rounded-xl border border-slate-800 bg-slate-900/60 px-3.5 py-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0 flex-1">
            <p className="text-xs font-semibold text-slate-100">
              表紙の自動バックアップ
            </p>
            <p className="mt-0.5 text-[11px] leading-relaxed text-slate-400">
              抽出済みの表紙を差分パック単位で自動アップロードします（未連携時も設定変更できます）。
            </p>
          </div>
          <button
            type="button"
            data-testid="settings-cover-backup-toggle"
            aria-pressed={coverBackupEnabled}
            disabled={isToggleDisabled}
            onClick={() => onToggleCoverBackup?.(!coverBackupEnabled)}
            className={`shrink-0 self-start touch-manipulation rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-40 sm:self-center ${
              coverBackupEnabled
                ? "border-emerald-500/40 bg-emerald-500/20 text-emerald-200 hover:bg-emerald-500/30"
                : "border-slate-700 bg-slate-800 text-slate-300 hover:bg-slate-700"
            }`}
          >
            {coverBackupEnabled
              ? "表紙の自動バックアップ: ON"
              : "表紙の自動バックアップ: OFF"}
          </button>
        </div>

        <div className="mt-3 flex flex-wrap gap-2">
          <button
            type="button"
            data-testid="settings-cover-backup-upload-button"
            disabled={!canStartManualCoverBackup}
            onClick={() => onStartManualCoverBackup?.()}
            className="inline-flex flex-1 items-center justify-center touch-manipulation rounded-lg border border-indigo-400/50 bg-indigo-500/20 px-3 py-2 text-xs font-semibold text-indigo-100 transition-colors hover:bg-indigo-500/30 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {coverBackupState.phase === "uploading"
              ? "表紙をバックアップ中..."
              : "今すぐ表紙をバックアップ"}
          </button>
          <button
            type="button"
            data-testid="settings-cover-backup-restore-button"
            disabled={!canStartManualCoverRestore}
            onClick={() => onStartManualCoverRestore?.()}
            className="inline-flex flex-1 items-center justify-center touch-manipulation rounded-lg border border-sky-400/50 bg-sky-500/20 px-3 py-2 text-xs font-semibold text-sky-100 transition-colors hover:bg-sky-500/30 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {coverBackupState.phase === "restoring"
              ? "表紙を復元中..."
              : "クラウドから表紙を復元"}
          </button>
        </div>

        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
          {showCoverCancelButton && (
            <button
              type="button"
              data-testid="settings-cover-backup-cancel-button"
              disabled={isBackBlocked || isDeletingCloudCovers}
              onClick={() => onCancelCoverBackupOperation?.()}
              className="touch-manipulation rounded-lg border border-amber-400/50 bg-amber-500/20 px-3 py-1.5 text-xs font-semibold text-amber-100 transition-colors hover:bg-amber-500/30 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {coverBackupState.phase === "uploading"
                ? "バックアップを中止"
                : "復元をスキップ"}
            </button>
          )}
          <button
            ref={deleteCoverBackupButtonRef}
            type="button"
            data-testid="settings-cover-backup-delete-button"
            disabled={!canOpenDeleteCoverBackup}
            onClick={() => onOpenDeleteCoverBackupModal?.()}
            className="ml-auto touch-manipulation rounded-lg border border-rose-500/40 bg-rose-950/50 px-3 py-1.5 text-xs font-medium text-rose-200 transition-colors hover:bg-rose-900/60 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {isDeletingCloudCovers || coverBackupState.phase === "deleting"
              ? "クラウド表紙を削除中..."
              : "クラウド表紙データを削除"}
          </button>
        </div>

        {hasCoverFeedback && (
          <p
            role="status"
            data-testid="cover-backup-feedback"
            className="mt-3 rounded-lg border border-emerald-500/40 bg-emerald-950/50 px-3 py-2 text-xs font-medium text-emerald-300"
          >
            {coverBackupFeedbackMessage}
          </p>
        )}

        {resolvedCoverError !== null && (
          <p
            role="alert"
            data-testid="cover-backup-error"
            className="mt-3 rounded-lg border border-rose-500/40 bg-rose-950/50 px-3 py-2 text-xs font-medium text-rose-300"
          >
            {resolvedCoverError}
          </p>
        )}
      </div>
    </section>
  );
}
