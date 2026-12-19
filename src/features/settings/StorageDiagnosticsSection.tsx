import type { ReactNode, RefObject } from "react";
import type {
  StorageHealthKind,
  StorageHealthSnapshot,
  StoragePersistenceState,
} from "../../storage/storageHealthStore";

export interface StorageDiagnosticsSectionProps {
  readonly snapshot: StorageHealthSnapshot;
  readonly isLoading: boolean;
  readonly isClearing: boolean;
  readonly isSyncing: boolean;
  readonly isBackBlocked: boolean;
  readonly feedbackMessage: string | null;
  readonly errorMessage: string | null;
  readonly refreshButtonRef?: RefObject<HTMLButtonElement | null>;
  readonly clearCacheButtonRef?: RefObject<HTMLButtonElement | null>;
  readonly onRefresh: () => void;
  readonly onOpenClearCacheModal: () => void;
}

interface HealthBadgeConfig {
  readonly label: string;
  readonly className: string;
}

const HEALTH_BADGE_MAP: Record<StorageHealthKind, HealthBadgeConfig> = {
  healthy: {
    label: "正常",
    className:
      "border border-emerald-500/40 bg-emerald-500/20 text-emerald-300",
  },
  "empty-while-linked": {
    label: "要確認（DB空）",
    className: "border border-amber-500/40 bg-amber-500/20 text-amber-200",
  },
  "migration-error": {
    label: "移行エラー",
    className: "border border-rose-500/40 bg-rose-950/60 text-rose-300",
  },
  "db-error": {
    label: "DB 障害",
    className: "border border-rose-500/40 bg-rose-950/60 text-rose-300",
  },
};

const PERSISTENCE_LABEL_MAP: Record<StoragePersistenceState, string> = {
  granted: "永続化許可 (persisted=true)",
  denied: "ベストエフォート (persisted=false)",
  unavailable: "未対応",
};

const KIB = 1_024;
const MIB = KIB * 1_024;
const GIB = MIB * 1_024;

function formatStorageBytes(bytes: number): string {
  if (bytes < KIB) {
    return `${bytes} B`;
  }
  if (bytes < MIB) {
    return `${(bytes / KIB).toFixed(1)} KB`;
  }
  if (bytes < GIB) {
    return `${(bytes / MIB).toFixed(1)} MB`;
  }
  return `${(bytes / GIB).toFixed(2)} GB`;
}

function formatStorageEstimate(
  usageBytes: number | null,
  quotaBytes: number | null,
): string {
  if (usageBytes === null || quotaBytes === null) {
    return "取得不可";
  }
  const usageLabel = formatStorageBytes(usageBytes);
  const quotaLabel = formatStorageBytes(quotaBytes);
  if (quotaBytes <= 0) {
    return `${usageLabel} / ${quotaLabel}`;
  }
  const percent = Math.min(
    100,
    Math.round((usageBytes / quotaBytes) * 1000) / 10,
  );
  return `${usageLabel} / ${quotaLabel} (${percent.toFixed(1)}%)`;
}

export function StorageDiagnosticsSection({
  snapshot,
  isLoading,
  isClearing,
  isSyncing,
  isBackBlocked,
  feedbackMessage,
  errorMessage,
  refreshButtonRef,
  clearCacheButtonRef,
  onRefresh,
  onOpenClearCacheModal,
}: StorageDiagnosticsSectionProps): ReactNode {
  const badge = HEALTH_BADGE_MAP[snapshot.healthKind];
  const isDatabaseError =
    snapshot.healthKind === "db-error" ||
    snapshot.healthKind === "migration-error";
  const isMigrationError = snapshot.healthKind === "migration-error";
  const hasErrorCode =
    snapshot.errorCode !== null && snapshot.errorCode.length > 0;
  const isRefreshDisabled =
    isLoading || isClearing || isSyncing || isBackBlocked;
  const hasClearableCache =
    snapshot.counts.cachedCoverCount > 0 ||
    snapshot.counts.zipIndexCacheCount > 0;
  const canClearCache =
    hasClearableCache &&
    !isSyncing &&
    !isBackBlocked &&
    !isClearing &&
    !isLoading &&
    !isDatabaseError;
  const hasFeedback = feedbackMessage !== null && feedbackMessage.length > 0;
  const hasError = errorMessage !== null && errorMessage.length > 0;

  return (
    <section
      data-testid="storage-diagnostics-section"
      aria-labelledby="storage-diagnostics-heading"
      className="rounded-2xl border border-slate-800 bg-slate-900 p-5 shadow-lg sm:p-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2
          id="storage-diagnostics-heading"
          className="text-base font-bold text-white sm:text-lg"
        >
          ストレージ保護・診断
        </h2>
        <span
          data-testid="settings-storage-health-badge"
          className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${badge.className}`}
        >
          {badge.label}
        </span>
      </div>

      <p className="mt-2 text-xs leading-relaxed text-slate-400 sm:text-sm">
        ローカルデータベースの健全性・永続化状態・使用量と件数を確認し、再生成可能なキャッシュのみを安全にクリアできます。
      </p>

      {isDatabaseError && (
        <div
          role="alert"
          data-testid="settings-storage-health-error-detail"
          className="mt-3 rounded-xl border border-rose-500/40 bg-rose-950/50 px-3.5 py-3 text-xs leading-relaxed text-rose-200"
        >
          <p className="font-semibold text-rose-100">
            {isMigrationError
              ? "ローカルデータベースのスキーマ移行エラーが検出されました。"
              : "ローカルデータベースのオープンまたは読み込みに失敗しました。"}
          </p>
          <p className="mt-1 text-rose-200/90">
            既存データは自動削除されていません。アプリの再起動または「状態を更新」をお試しください。
          </p>
          {hasErrorCode && (
            <p
              data-testid="settings-storage-health-error-code"
              className="mt-1.5 font-mono text-[11px] text-rose-300"
            >
              エラーコード: {snapshot.errorCode}
            </p>
          )}
        </div>
      )}

      {snapshot.healthKind === "empty-while-linked" && (
        <p
          data-testid="settings-storage-empty-linked-notice"
          className="mt-3 rounded-xl border border-amber-500/40 bg-amber-950/40 px-3.5 py-2.5 text-xs leading-relaxed text-amber-200"
        >
          Google
          アカウント連携済みですが、ローカルデータベースに登録フォルダおよび作品が見つかりません。OS
          や WebView のストレージ整理により初期化された可能性があります。
        </p>
      )}

      <dl className="mt-4 space-y-2.5 rounded-xl border border-slate-800 bg-slate-950/60 px-4 py-3 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <dt className="text-slate-400">DB スキーマバージョン</dt>
          <dd
            data-testid="settings-storage-db-version"
            className="font-mono font-semibold text-slate-100"
          >
            v{snapshot.dbVersion}
          </dd>
        </div>

        <div className="border-t border-slate-800/80 pt-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <dt className="text-slate-400">ストレージ永続化状態</dt>
            <dd
              data-testid="settings-storage-persistence"
              className="font-medium text-slate-100"
            >
              {PERSISTENCE_LABEL_MAP[snapshot.persistence]}
            </dd>
          </div>
          {snapshot.persistence === "denied" && (
            <p
              data-testid="settings-storage-persistence-note"
              className="mt-1 text-[11px] leading-relaxed text-amber-300/90"
            >
              OS や WebView
              の空き容量不足などの都合により、ローカルデータが退避・削除される場合があります。
            </p>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800/80 pt-2.5">
          <dt className="text-slate-400">ストレージ使用量 / 上限</dt>
          <dd
            data-testid="settings-storage-estimate"
            className="font-mono font-medium text-slate-100"
          >
            {formatStorageEstimate(snapshot.usageBytes, snapshot.quotaBytes)}
          </dd>
        </div>

        <div className="border-t border-slate-800/80 pt-2.5">
          <dt className="text-slate-400">ローカル DB 件数サマリ</dt>
          <dd
            data-testid="settings-storage-counts"
            className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-slate-200"
          >
            <span>登録フォルダ {snapshot.counts.activeRootCount} 件</span>
            <span>作品 {snapshot.counts.activeSeriesCount} 件</span>
            <span>巻 {snapshot.counts.activeVolumeCount} 冊</span>
            <span>キャッシュ済表紙 {snapshot.counts.cachedCoverCount} 冊</span>
            <span>
              ZIP 目次キャッシュ {snapshot.counts.zipIndexCacheCount} 件
            </span>
          </dd>
        </div>
      </dl>

      <div className="mt-4 flex flex-col gap-2.5 sm:flex-row">
        <button
          ref={refreshButtonRef}
          type="button"
          data-testid="settings-storage-refresh-button"
          disabled={isRefreshDisabled}
          onClick={onRefresh}
          className="inline-flex flex-1 items-center justify-center touch-manipulation rounded-lg border border-slate-700 bg-slate-800 px-4 py-2 text-xs font-medium text-slate-200 transition-colors hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-40 sm:text-sm"
        >
          {isLoading ? "更新中..." : "状態を更新"}
        </button>
        <button
          ref={clearCacheButtonRef}
          type="button"
          data-testid="settings-storage-clear-cache-button"
          disabled={!canClearCache}
          onClick={onOpenClearCacheModal}
          className="inline-flex flex-1 items-center justify-center touch-manipulation rounded-lg border border-amber-500/50 bg-amber-500/15 px-4 py-2 text-xs font-semibold text-amber-200 transition-colors hover:bg-amber-500/25 disabled:cursor-not-allowed disabled:opacity-40 sm:text-sm"
        >
          {isClearing ? "クリア中..." : "キャッシュをクリア"}
        </button>
      </div>

      {hasFeedback && (
        <p
          role="status"
          data-testid="storage-diagnostics-feedback"
          className="mt-3 rounded-lg border border-emerald-500/40 bg-emerald-950/50 px-3 py-2 text-xs font-medium text-emerald-300"
        >
          {feedbackMessage}
        </p>
      )}

      {hasError && (
        <p
          role="alert"
          data-testid="storage-diagnostics-error"
          className="mt-3 rounded-lg border border-rose-500/40 bg-rose-950/50 px-3 py-2 text-xs font-medium text-rose-300"
        >
          {errorMessage}
        </p>
      )}
    </section>
  );
}
