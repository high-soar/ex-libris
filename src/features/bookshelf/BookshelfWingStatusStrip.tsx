import type { ReactNode } from "react";
import type { CoverExtractionProgressSnapshot } from "../../engine/cover/types";
import {
  EMPTY_BOOKSHELF_FILTER_CRITERIA,
  hasActiveBookshelfFilter,
  type BookshelfFilterCriteria,
} from "../../shared/bookshelf/bookshelfSearchEngine";
import { INITIAL_COVER_EXTRACTION_SNAPSHOT } from "../../shared/sync/coverExtractionStateStore";
import type { ReadStatus } from "../../storage/types";
import type { BookshelfRootOption } from "./bookshelfViewModel";

export interface BookshelfWingStatusStripProps {
  readonly appliedFilter?: BookshelfFilterCriteria;
  readonly activeRoots?: readonly BookshelfRootOption[];
  readonly onClearFilter?: () => void;
  readonly coverExtractionState?: CoverExtractionProgressSnapshot;
  readonly canRetryCovers?: boolean;
  readonly onRetryFailedCovers?: () => void;
  readonly syncErrorMessage?: string | null;
}

const READ_STATUS_LABELS: Record<ReadStatus, string> = {
  unread: "未読",
  reading: "読書中",
  completed: "読了",
};

function formatCoverProgressLabel(
  state: CoverExtractionProgressSnapshot,
): string {
  if (state.pauseReasons.includes("cover-restore")) {
    return `クラウドから表紙を復元中: ${state.readyCount} / ${state.totalCount} 冊`;
  }
  const statusSuffix =
    state.phase === "paused"
      ? "（一時停止）"
      : state.phase === "backoff"
        ? "（待機中）"
        : "";
  return `表紙抽出中${statusSuffix}: ${state.readyCount} / ${state.totalCount} 冊`;
}

export function BookshelfWingStatusStrip({
  appliedFilter = EMPTY_BOOKSHELF_FILTER_CRITERIA,
  activeRoots = [],
  onClearFilter,
  coverExtractionState = INITIAL_COVER_EXTRACTION_SNAPSHOT,
  canRetryCovers = false,
  onRetryFailedCovers,
  syncErrorMessage = null,
}: BookshelfWingStatusStripProps): ReactNode {
  const hasActiveFilter = hasActiveBookshelfFilter(appliedFilter);
  const showCoverStatus =
    coverExtractionState.pendingCount > 0 ||
    coverExtractionState.errorCount > 0;
  const hasSyncError = syncErrorMessage !== null && syncErrorMessage.length > 0;

  if (!hasActiveFilter && !showCoverStatus && !hasSyncError) {
    return null;
  }

  const trimmedQuery = appliedFilter.query.trim();
  const activeRootLabel =
    appliedFilter.rootFolderId !== null
      ? (activeRoots.find(
          (root) => root.folderId === appliedFilter.rootFolderId,
        )?.resolvedName ?? appliedFilter.rootFolderId)
      : null;

  return (
    <section
      aria-label="館内ステータス"
      data-testid="bookshelf-wing-status-strip"
      className="wing-status-strip shrink-0 border-b border-slate-800/80 bg-slate-950/80 px-4 py-2 text-xs sm:px-6"
    >
      <div className="mx-auto flex max-w-6xl flex-col gap-2">
        {hasActiveFilter && (
          <div
            data-testid="bookshelf-active-filters"
            className="flex flex-wrap items-center justify-between gap-2"
          >
            <div className="flex flex-wrap items-center gap-1.5">
              {trimmedQuery.length > 0 && (
                <span className="rounded-full border border-indigo-400/40 bg-indigo-500/15 px-2.5 py-0.5 text-indigo-200">
                  キーワード: {trimmedQuery}
                </span>
              )}
              {activeRootLabel !== null && (
                <span className="rounded-full border border-sky-400/40 bg-sky-500/15 px-2.5 py-0.5 text-sky-200">
                  館: {activeRootLabel}
                </span>
              )}
              {appliedFilter.readStatus !== "all" && (
                <span className="rounded-full border border-emerald-400/40 bg-emerald-500/15 px-2.5 py-0.5 text-emerald-200">
                  状態: {READ_STATUS_LABELS[appliedFilter.readStatus]}
                </span>
              )}
              {appliedFilter.tags.map((tag) => (
                <span
                  key={tag}
                  className="rounded-full border border-amber-400/40 bg-amber-500/15 px-2.5 py-0.5 text-amber-200"
                >
                  #{tag}
                </span>
              ))}
            </div>
            <button
              type="button"
              data-testid="bookshelf-clear-filter-button"
              onClick={onClearFilter}
              className="shrink-0 touch-manipulation rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs font-medium text-slate-200 transition-colors hover:bg-slate-700"
            >
              絞り込み解除
            </button>
          </div>
        )}

        {showCoverStatus && (
          <div
            data-testid="bookshelf-cover-status"
            className="flex flex-wrap items-center justify-between gap-2"
          >
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              {coverExtractionState.pendingCount > 0 && (
                <span className="text-indigo-200">
                  {formatCoverProgressLabel(coverExtractionState)}
                </span>
              )}
              {coverExtractionState.errorCount > 0 && (
                <span className="font-medium text-amber-300">
                  表紙未取得: {coverExtractionState.errorCount} 冊
                </span>
              )}
            </div>
            {coverExtractionState.errorCount > 0 && (
              <button
                type="button"
                data-testid="bookshelf-retry-failed-covers-button"
                disabled={!canRetryCovers}
                onClick={onRetryFailedCovers}
                className="inline-flex shrink-0 touch-manipulation items-center justify-center rounded-lg border border-amber-500/40 bg-amber-500/15 px-2.5 py-1 text-xs font-medium text-amber-200 transition-colors hover:bg-amber-500/25 disabled:cursor-not-allowed disabled:opacity-40"
              >
                再試行
              </button>
            )}
          </div>
        )}

        {hasSyncError && (
          <p
            role="alert"
            data-testid="bookshelf-sync-error"
            className="rounded-lg border border-rose-500/40 bg-rose-950/50 px-3 py-1.5 text-xs font-medium text-rose-300"
          >
            {syncErrorMessage}
          </p>
        )}
      </div>
    </section>
  );
}
