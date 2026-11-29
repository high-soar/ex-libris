import {
  type FormEvent,
  type ReactNode,
  type RefObject,
  useEffect,
  useRef,
} from "react";
import type {
  MergedMetadataCandidate,
  MetadataProviderId,
  MetadataProviderSearchError,
} from "../../providers/metadata/types";
import { useModalFocusTrap } from "../../shared/ui/useModalFocusTrap";
import type { PublicationStatus } from "../../storage/types";

export interface MetadataSearchModalProps {
  readonly isOpen: boolean;
  readonly titleQuery: string;
  readonly authorQuery: string;
  readonly candidates: readonly MergedMetadataCandidate[];
  readonly providerErrors: readonly MetadataProviderSearchError[];
  readonly hasSearched: boolean;
  readonly isSearching: boolean;
  readonly isApplying: boolean;
  readonly errorMessage: string | null;
  readonly fallbackFocusRef?: RefObject<HTMLElement | null>;
  readonly onChangeTitleQuery: (value: string) => void;
  readonly onChangeAuthorQuery: (value: string) => void;
  readonly onSearch: () => void;
  readonly onApplyCandidate: (candidate: MergedMetadataCandidate) => void;
  readonly onClose: () => void;
}

const PROVIDER_LABELS: Record<MetadataProviderId, string> = {
  ndl: "NDL",
  anilist: "AniList",
  "google-books": "Google Books",
};

const SYNOPSIS_PREVIEW_LENGTH = 100;

function formatPublicationStatus(status: PublicationStatus): string | null {
  if (status === "ongoing") {
    return "連載中";
  }
  if (status === "completed") {
    return "完結";
  }
  return null;
}

function MetadataSearchResultsBody({
  candidates,
  hasSearched,
  isSearching,
  isBusy,
  isApplying,
  hasError,
  onApplyCandidate,
}: {
  readonly candidates: readonly MergedMetadataCandidate[];
  readonly hasSearched: boolean;
  readonly isSearching: boolean;
  readonly isBusy: boolean;
  readonly isApplying: boolean;
  readonly hasError: boolean;
  readonly onApplyCandidate: (candidate: MergedMetadataCandidate) => void;
}): ReactNode {
  if (isSearching) {
    return (
      <div
        data-testid="metadata-search-loading"
        role="status"
        className="flex items-center justify-center gap-2 py-10 text-sm text-slate-300"
      >
        <svg
          aria-hidden="true"
          className="h-4 w-4 animate-spin text-indigo-300"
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
        <span>公開書誌 API を検索中...</span>
      </div>
    );
  }

  if (candidates.length > 0) {
    return (
      <ul data-testid="metadata-search-candidate-list" className="space-y-3">
        {candidates.map((candidate) => {
          const publisherLabel = [candidate.publisher, candidate.label]
            .filter(
              (value): value is string => value !== null && value.length > 0,
            )
            .join(" / ");
          const statusLabel = formatPublicationStatus(
            candidate.publicationStatus,
          );
          const synopsisExcerpt =
            candidate.synopsis !== null && candidate.synopsis.length > 0
              ? candidate.synopsis.length > SYNOPSIS_PREVIEW_LENGTH
                ? `${candidate.synopsis.slice(0, SYNOPSIS_PREVIEW_LENGTH)}…`
                : candidate.synopsis
              : null;

          return (
            <li
              key={candidate.groupKey}
              data-testid="metadata-search-candidate-item"
              className="rounded-xl border border-slate-800 bg-slate-950/60 p-3.5"
            >
              <div className="flex flex-wrap items-center gap-1.5">
                {candidate.sources.map((source) => (
                  <span
                    key={source}
                    className="rounded border border-indigo-400/30 bg-indigo-500/15 px-1.5 py-0.5 text-[11px] font-medium text-indigo-200"
                  >
                    {PROVIDER_LABELS[source]}
                  </span>
                ))}
                {statusLabel !== null && (
                  <span className="rounded border border-slate-700 bg-slate-800 px-1.5 py-0.5 text-[11px] text-slate-200">
                    {statusLabel}
                  </span>
                )}
                {candidate.knownTotalVolumes !== null && (
                  <span className="rounded border border-slate-700 bg-slate-800 px-1.5 py-0.5 text-[11px] text-slate-300">
                    既刊 {candidate.knownTotalVolumes} 巻
                  </span>
                )}
              </div>

              <h3 className="mt-2 break-words text-sm font-bold text-white">
                {candidate.title}
              </h3>

              {candidate.titleReading !== null &&
                candidate.titleReading.length > 0 && (
                  <p className="mt-0.5 break-words text-[11px] text-slate-400">
                    {candidate.titleReading}
                  </p>
                )}

              {candidate.authors.length > 0 && (
                <p className="mt-1 break-words text-xs text-slate-300">
                  {candidate.authors.join(" / ")}
                </p>
              )}

              {publisherLabel.length > 0 && (
                <p className="mt-0.5 break-words text-[11px] text-slate-400">
                  {publisherLabel}
                </p>
              )}

              {candidate.tags.length > 0 && (
                <ul className="mt-2 flex flex-wrap gap-1">
                  {candidate.tags.map((tag) => (
                    <li
                      key={tag}
                      className="rounded border border-slate-800 bg-slate-900 px-1.5 py-0.5 text-[10px] text-slate-300"
                    >
                      {tag}
                    </li>
                  ))}
                </ul>
              )}

              {synopsisExcerpt !== null && (
                <p className="mt-2 break-words text-xs leading-relaxed text-slate-400">
                  {synopsisExcerpt}
                </p>
              )}

              <div className="mt-3 flex justify-end">
                <button
                  type="button"
                  data-testid="metadata-search-apply-button"
                  disabled={isBusy}
                  onClick={() => onApplyCandidate(candidate)}
                  className="touch-manipulation rounded-lg bg-indigo-500 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-indigo-400 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  {isApplying ? "適用中..." : "この候補を適用"}
                </button>
              </div>
            </li>
          );
        })}
      </ul>
    );
  }

  if (hasSearched && !hasError) {
    return (
      <p
        data-testid="metadata-search-empty"
        className="rounded-xl border border-dashed border-slate-800 bg-slate-950/40 px-4 py-8 text-center text-xs text-slate-400"
      >
        該当する書誌候補が見つかりませんでした。キーワードを変更して再検索してください。
      </p>
    );
  }

  if (!hasError) {
    return (
      <p
        data-testid="metadata-search-initial-prompt"
        className="rounded-xl border border-dashed border-slate-800 bg-slate-950/40 px-4 py-8 text-center text-xs text-slate-400"
      >
        検索したい作品タイトル（必要に応じて著者名）を入力して「検索」を押してください。
      </p>
    );
  }

  return null;
}

export function MetadataSearchModal({
  isOpen,
  titleQuery,
  authorQuery,
  candidates,
  providerErrors,
  hasSearched,
  isSearching,
  isApplying,
  errorMessage,
  fallbackFocusRef,
  onChangeTitleQuery,
  onChangeAuthorQuery,
  onSearch,
  onApplyCandidate,
  onClose,
}: MetadataSearchModalProps): ReactNode {
  const dialogRef = useRef<HTMLElement | null>(null);
  const isBusy = isSearching || isApplying;

  useModalFocusTrap({ isOpen, containerRef: dialogRef, fallbackFocusRef });

  useEffect(() => {
    if (!isOpen) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== "Escape" || isBusy) {
        return;
      }
      event.preventDefault();
      onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [isBusy, isOpen, onClose]);

  if (!isOpen) {
    return null;
  }

  const isSubmitDisabled = isBusy || titleQuery.trim().length === 0;
  const hasError = errorMessage !== null && errorMessage.length > 0;
  const hasPartialWarning = !isSearching && providerErrors.length > 0;
  const failedProviderNames = providerErrors
    .map((err) => PROVIDER_LABELS[err.provider])
    .join("・");

  const handleSubmit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (isSubmitDisabled) {
      return;
    }
    onSearch();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div
        data-testid="metadata-search-backdrop"
        aria-hidden="true"
        onClick={() => {
          if (!isBusy) {
            onClose();
          }
        }}
        className="fixed inset-0 bg-slate-950/80"
      />
      <section
        ref={dialogRef}
        tabIndex={-1}
        data-testid="metadata-search-modal"
        role="dialog"
        aria-modal="true"
        aria-label="書誌候補を再検索"
        style={{
          paddingBottom: "calc(1.25rem + env(safe-area-inset-bottom, 0px))",
        }}
        className="relative z-10 flex max-h-[85vh] w-full max-w-xl flex-col rounded-2xl border border-slate-700/80 bg-slate-900 p-5 text-slate-100 shadow-2xl focus:outline-none"
      >
        <div className="flex items-center justify-between gap-3">
          <h2 className="min-w-0 text-sm font-bold text-white sm:text-base">
            書誌候補を再検索
          </h2>
          <button
            type="button"
            data-testid="close-metadata-search-button"
            disabled={isBusy}
            onClick={onClose}
            className="shrink-0 whitespace-nowrap touch-manipulation rounded-lg border border-slate-700 bg-slate-800 px-3 py-1 text-xs font-medium text-slate-200 transition-colors hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-40"
          >
            閉じる
          </button>
        </div>

        <form
          data-testid="metadata-search-form"
          onSubmit={handleSubmit}
          className="mt-3 flex flex-col gap-2.5 sm:flex-row sm:items-end"
        >
          <div className="min-w-0 flex-1">
            <label
              htmlFor="metadata-search-title-input"
              className="block text-[11px] font-medium text-slate-300"
            >
              タイトル（必須）
            </label>
            <input
              id="metadata-search-title-input"
              type="text"
              data-testid="metadata-search-title-input"
              value={titleQuery}
              disabled={isBusy}
              onChange={(event) =>
                onChangeTitleQuery(event.currentTarget.value)
              }
              placeholder="作品タイトルを入力"
              className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:border-indigo-400 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50 sm:text-sm"
            />
          </div>

          <div className="min-w-0 sm:w-44">
            <label
              htmlFor="metadata-search-author-input"
              className="block text-[11px] font-medium text-slate-300"
            >
              著者名（任意）
            </label>
            <input
              id="metadata-search-author-input"
              type="text"
              data-testid="metadata-search-author-input"
              value={authorQuery}
              disabled={isBusy}
              onChange={(event) =>
                onChangeAuthorQuery(event.currentTarget.value)
              }
              placeholder="著者名（任意）"
              className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:border-indigo-400 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50 sm:text-sm"
            />
          </div>

          <button
            type="submit"
            data-testid="metadata-search-submit-button"
            disabled={isSubmitDisabled}
            className="shrink-0 touch-manipulation rounded-lg bg-indigo-500 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-indigo-400 disabled:cursor-not-allowed disabled:opacity-40 sm:text-sm"
          >
            {isSearching ? "検索中..." : "検索"}
          </button>
        </form>

        {hasError && (
          <p
            role="alert"
            data-testid="metadata-search-error"
            className="mt-3 rounded-lg border border-rose-500/40 bg-rose-950/50 px-3 py-2 text-xs font-medium text-rose-300"
          >
            {errorMessage}
          </p>
        )}

        {hasPartialWarning && (
          <p
            role="status"
            data-testid="metadata-search-partial-warning"
            className="mt-3 rounded-lg border border-amber-500/40 bg-amber-950/40 px-3 py-2 text-xs text-amber-200"
          >
            一部の書誌 API（{failedProviderNames}
            ）で取得に失敗しました。取得済みの候補はそのまま適用できます。
          </p>
        )}

        <div className="mt-3 min-h-[180px] flex-1 overflow-y-auto pr-0.5">
          <MetadataSearchResultsBody
            candidates={candidates}
            hasSearched={hasSearched}
            isSearching={isSearching}
            isBusy={isBusy}
            isApplying={isApplying}
            hasError={hasError}
            onApplyCandidate={onApplyCandidate}
          />
        </div>
      </section>
    </div>
  );
}
