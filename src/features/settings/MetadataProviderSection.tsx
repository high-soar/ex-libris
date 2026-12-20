import type { FormEvent, ReactNode } from "react";
import type { MetadataEnrichmentProgressSnapshot } from "../../providers/metadata/types";
import type { DriveSyncUiPhase } from "../../shared/sync/driveSyncStateStore";

export interface MetadataProviderSectionProps {
  readonly hasGoogleBooksApiKey: boolean;
  readonly apiKeyInput: string;
  readonly isSaving: boolean;
  readonly feedbackMessage: string | null;
  readonly errorMessage: string | null;
  readonly enrichmentState: MetadataEnrichmentProgressSnapshot;
  readonly syncPhase: DriveSyncUiPhase;
  readonly isBackBlocked: boolean;
  readonly isRestoringBackup?: boolean;
  readonly onChangeApiKeyInput: (value: string) => void;
  readonly onSaveApiKey: () => void;
  readonly onClearApiKey: () => void;
  readonly onRetryNotFoundMetadata: () => void;
}

interface EnrichmentBadgeConfig {
  readonly label: string;
  readonly className: string;
}

const BADGE_NO_TARGETS: EnrichmentBadgeConfig = {
  label: "対象なし",
  className: "border border-slate-600/60 bg-slate-800 text-slate-300",
};

const BADGE_COMPLETED: EnrichmentBadgeConfig = {
  label: "完了",
  className: "border border-emerald-500/40 bg-emerald-500/20 text-emerald-300",
};

const BADGE_NOT_FOUND: EnrichmentBadgeConfig = {
  label: "該当なしあり",
  className: "border border-amber-500/40 bg-amber-500/20 text-amber-200",
};

const BADGE_RUNNING: EnrichmentBadgeConfig = {
  label: "取得中",
  className: "border border-indigo-400/40 bg-indigo-500/20 text-indigo-200",
};

const BADGE_BACKOFF: EnrichmentBadgeConfig = {
  label: "バックオフ待機",
  className: "border border-amber-500/40 bg-amber-500/15 text-amber-200",
};

const BADGE_PAUSED: EnrichmentBadgeConfig = {
  label: "一時停止中",
  className: "border border-slate-600/60 bg-slate-800 text-slate-300",
};

const BADGE_IDLE: EnrichmentBadgeConfig = {
  label: "待機中",
  className: "border border-slate-600/60 bg-slate-800 text-slate-300",
};

function resolveMetadataEnrichmentBadge(
  state: MetadataEnrichmentProgressSnapshot,
): EnrichmentBadgeConfig {
  if (state.totalCount === 0) {
    return BADGE_NO_TARGETS;
  }
  if (state.pendingCount === 0) {
    return state.notFoundCount === 0 ? BADGE_COMPLETED : BADGE_NOT_FOUND;
  }
  if (state.phase === "running") {
    return BADGE_RUNNING;
  }
  if (state.phase === "backoff") {
    return BADGE_BACKOFF;
  }
  if (state.phase === "paused") {
    return BADGE_PAUSED;
  }
  return BADGE_IDLE;
}

export function MetadataProviderSection({
  hasGoogleBooksApiKey,
  apiKeyInput,
  isSaving,
  feedbackMessage,
  errorMessage,
  enrichmentState,
  syncPhase,
  isBackBlocked,
  isRestoringBackup = false,
  onChangeApiKeyInput,
  onSaveApiKey,
  onClearApiKey,
  onRetryNotFoundMetadata,
}: MetadataProviderSectionProps): ReactNode {
  const isFormDisabled = isSaving || isRestoringBackup;
  const isSaveDisabled = isFormDisabled || apiKeyInput.trim().length === 0;
  const hasFeedback = feedbackMessage !== null && feedbackMessage.length > 0;
  const hasError = errorMessage !== null && errorMessage.length > 0;
  const enrichmentBadge = resolveMetadataEnrichmentBadge(enrichmentState);
  const canRetryNotFoundMetadata =
    enrichmentState.notFoundCount > 0 &&
    syncPhase !== "syncing" &&
    !isBackBlocked &&
    !isRestoringBackup;

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isSaveDisabled) {
      return;
    }
    onSaveApiKey();
  };

  return (
    <section
      data-testid="metadata-provider-section"
      aria-labelledby="metadata-provider-heading"
      className="rounded-2xl border border-slate-800 bg-slate-900 p-5 shadow-lg sm:p-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2
          id="metadata-provider-heading"
          className="text-base font-bold text-white sm:text-lg"
        >
          公開書誌 API 設定
        </h2>
        <span
          data-testid="google-books-api-key-status"
          className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${
            hasGoogleBooksApiKey
              ? "border border-emerald-500/40 bg-emerald-500/20 text-emerald-300"
              : "border border-slate-600/60 bg-slate-800 text-slate-300"
          }`}
        >
          {hasGoogleBooksApiKey
            ? "設定済み（マスク保護）"
            : "未設定（キーレス）"}
        </span>
      </div>

      <p className="mt-2 text-xs leading-relaxed text-slate-400 sm:text-sm">
        NDL サーチ・AniList・Google Books の公開書誌 API は、いずれも API
        キー未設定のまま利用できます。Google Books
        の共有クォータ制限（429）を回避したい場合のみ、任意の API
        キーを端末ローカルへ保存してください（保存済みキーは画面へ再表示されません）。
      </p>

      <div className="mt-4 rounded-xl border border-slate-800 bg-slate-950/60 px-4 py-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-semibold text-slate-200">
            書誌自動補完の進捗
          </span>
          <span
            data-testid="settings-metadata-enrichment-status-badge"
            className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium ${enrichmentBadge.className}`}
          >
            {enrichmentBadge.label}
          </span>
        </div>

        <div
          data-testid="settings-metadata-enrichment-counts"
          className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-300"
        >
          <span>
            取得済み {enrichmentState.resolvedCount} /{" "}
            {enrichmentState.totalCount} 作品
          </span>
          <span className="text-slate-400">
            待機 {enrichmentState.pendingCount} 作品
          </span>
          <span
            className={
              enrichmentState.notFoundCount > 0
                ? "font-medium text-amber-300"
                : "text-slate-400"
            }
          >
            該当なし {enrichmentState.notFoundCount} 作品
          </span>
          <span className="text-slate-400">
            ロック {enrichmentState.lockedCount} 作品
          </span>
        </div>

        <div className="mt-3">
          <button
            type="button"
            data-testid="settings-retry-not-found-metadata-button"
            disabled={!canRetryNotFoundMetadata}
            onClick={onRetryNotFoundMetadata}
            className="inline-flex items-center justify-center touch-manipulation rounded-lg border border-slate-700 bg-slate-800 px-3.5 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-40 sm:text-sm"
          >
            該当なし作品を再照会
          </button>
        </div>
      </div>

      <form
        onSubmit={handleSubmit}
        className="mt-4 flex flex-col gap-2 sm:flex-row"
      >
        <input
          type="password"
          autoComplete="off"
          data-testid="google-books-api-key-input"
          aria-label="Google Books API キー（任意）"
          placeholder="Google Books API キーを入力（任意）"
          value={apiKeyInput}
          disabled={isFormDisabled}
          onChange={(event) => onChangeApiKeyInput(event.currentTarget.value)}
          className="min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:border-indigo-400 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50 sm:text-sm"
        />
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <button
            type="submit"
            data-testid="save-google-books-api-key-button"
            disabled={isSaveDisabled}
            className="touch-manipulation rounded-lg bg-indigo-500 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-indigo-400 disabled:cursor-not-allowed disabled:opacity-40 sm:text-sm"
          >
            {isSaving ? "保存中..." : "キーを保存"}
          </button>
          {hasGoogleBooksApiKey && (
            <button
              type="button"
              data-testid="clear-google-books-api-key-button"
              disabled={isFormDisabled}
              onClick={onClearApiKey}
              className="touch-manipulation rounded-lg border border-slate-700 bg-slate-800 px-3.5 py-2 text-xs font-medium text-slate-200 transition-colors hover:border-rose-500/50 hover:bg-rose-950/50 hover:text-rose-200 disabled:cursor-not-allowed disabled:opacity-40 sm:text-sm"
            >
              キーを削除
            </button>
          )}
        </div>
      </form>

      {hasFeedback && (
        <p
          role="status"
          data-testid="metadata-settings-feedback"
          className="mt-3 rounded-lg border border-emerald-500/40 bg-emerald-950/40 px-3 py-2 text-xs font-medium text-emerald-300"
        >
          {feedbackMessage}
        </p>
      )}

      {hasError && (
        <p
          role="alert"
          data-testid="metadata-settings-error"
          className="mt-3 rounded-lg border border-rose-500/40 bg-rose-950/50 px-3 py-2 text-xs font-medium text-rose-300"
        >
          {errorMessage}
        </p>
      )}
    </section>
  );
}
