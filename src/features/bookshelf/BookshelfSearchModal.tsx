import { type ReactNode, type RefObject, useEffect, useRef } from "react";
import {
  hasActiveBookshelfFilter,
  type BookshelfFilterCriteria,
  type BookshelfReadStatusFilter,
} from "../../shared/bookshelf/bookshelfSearchEngine";
import { useModalFocusTrap } from "../../shared/ui/useModalFocusTrap";
import type {
  BookshelfRootOption,
  BookshelfSeriesCardItem,
} from "./bookshelfViewModel";

export const SEARCH_MODAL_MAX_PREVIEW_ITEMS = 50;

export interface EditingSmartCollectionInfo {
  readonly id: string;
  readonly name: string;
}

export interface BookshelfSearchModalProps {
  readonly isOpen: boolean;
  readonly criteria: BookshelfFilterCriteria;
  readonly activeRoots: readonly BookshelfRootOption[];
  readonly availableTags: readonly string[];
  readonly matchedItems: readonly BookshelfSeriesCardItem[];
  readonly totalSeriesCount: number;
  readonly fallbackFocusRef?: RefObject<HTMLElement | null>;
  readonly editingSmartCollection?: EditingSmartCollectionInfo | null;
  readonly isSavingSmartCollection?: boolean;
  readonly smartCollectionErrorMessage?: string | null;
  readonly onChangeCriteria: (nextCriteria: BookshelfFilterCriteria) => void;
  readonly onResetCriteria: () => void;
  readonly onApplyToBookshelf: () => void;
  readonly onSaveAsSmartCollection?: (name: string) => void | Promise<void>;
  readonly onUpdateSmartCollection?: () => void | Promise<void>;
  readonly onClearSmartCollectionError?: () => void;
  readonly onOpenDetail: (seriesId: string) => void;
  readonly onQuickRead: (seriesId: string, volumeId: string) => void;
  readonly onClose: () => void;
}

const TITLE_ID = "bookshelf-search-modal-title";

const READ_STATUS_OPTIONS: readonly {
  readonly value: BookshelfReadStatusFilter;
  readonly label: string;
  readonly testId: string;
}[] = [
  {
    value: "all",
    label: "すべて",
    testId: "bookshelf-search-status-all",
  },
  {
    value: "unread",
    label: "未読",
    testId: "bookshelf-search-status-unread",
  },
  {
    value: "reading",
    label: "読書中",
    testId: "bookshelf-search-status-reading",
  },
  {
    value: "completed",
    label: "読了",
    testId: "bookshelf-search-status-completed",
  },
];

function getReadStatusMeta(item: BookshelfSeriesCardItem): {
  readonly label: string;
  readonly className: string;
} {
  if (item.readStatus === "completed") {
    return {
      label: "読了",
      className: "border-emerald-500/40 bg-emerald-500/15 text-emerald-300",
    };
  }
  if (item.readStatus === "reading") {
    return {
      label: `読書中 (${item.completedCount}/${item.volumeCount})`,
      className: "border-indigo-400/40 bg-indigo-500/20 text-indigo-200",
    };
  }
  return {
    label: "未読",
    className: "border-slate-700 bg-slate-800/80 text-slate-300",
  };
}

function SearchResultRow({
  item,
  onOpenDetail,
  onQuickRead,
}: {
  readonly item: BookshelfSeriesCardItem;
  readonly onOpenDetail: (seriesId: string) => void;
  readonly onQuickRead: (seriesId: string, volumeId: string) => void;
}): ReactNode {
  const statusMeta = getReadStatusMeta(item);
  const authorsLabel = item.authors.join(" / ");

  return (
    <li
      data-testid="bookshelf-search-result-item"
      data-series-id={item.seriesId}
      className="flex flex-col gap-2 rounded-xl border border-slate-800 bg-slate-950/60 p-3 sm:flex-row sm:items-center sm:justify-between"
    >
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-bold text-white">{item.title}</p>
        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] text-slate-400">
          {authorsLabel.length > 0 && (
            <span className="truncate">{authorsLabel}</span>
          )}
          <span>全 {item.volumeCount} 巻</span>
          <span
            className={`rounded-full border px-2 py-0.5 text-[10px] font-medium ${statusMeta.className}`}
          >
            {statusMeta.label}
          </span>
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        <button
          type="button"
          data-testid="bookshelf-search-open-detail"
          onClick={() => onOpenDetail(item.seriesId)}
          className="touch-manipulation rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:bg-slate-700"
        >
          詳細
        </button>
        <button
          type="button"
          data-testid="bookshelf-search-quick-read"
          onClick={() => onQuickRead(item.seriesId, item.quickLaunchVolumeId)}
          className="touch-manipulation rounded-lg bg-indigo-500 px-2.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-indigo-400"
        >
          {item.quickLaunchLabel}
        </button>
      </div>
    </li>
  );
}

export function BookshelfSearchModal({
  isOpen,
  criteria,
  activeRoots,
  availableTags,
  matchedItems,
  totalSeriesCount,
  fallbackFocusRef,
  onChangeCriteria,
  onResetCriteria,
  onApplyToBookshelf,
  onOpenDetail,
  onQuickRead,
  onClose,
}: BookshelfSearchModalProps): ReactNode {
  const dialogRef = useRef<HTMLElement | null>(null);

  useModalFocusTrap({ isOpen, containerRef: dialogRef, fallbackFocusRef });

  useEffect(() => {
    if (!isOpen) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== "Escape") {
        return;
      }
      event.preventDefault();
      onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [isOpen, onClose]);

  if (!isOpen) {
    return null;
  }

  const hasActiveFilter = hasActiveBookshelfFilter(criteria);
  const previewItems = matchedItems.slice(0, SEARCH_MODAL_MAX_PREVIEW_ITEMS);
  const overflowCount = matchedItems.length - previewItems.length;

  const handleToggleTag = (tag: string): void => {
    const nextTags = criteria.tags.includes(tag)
      ? criteria.tags.filter((existing) => existing !== tag)
      : [...criteria.tags, tag];
    onChangeCriteria({ ...criteria, tags: nextTags });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div
        data-testid="bookshelf-search-backdrop"
        aria-hidden="true"
        onClick={onClose}
        className="fixed inset-0 bg-slate-950/80"
      />
      <section
        ref={dialogRef}
        tabIndex={-1}
        data-testid="bookshelf-search-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby={TITLE_ID}
        style={{
          paddingBottom: "calc(1.25rem + env(safe-area-inset-bottom, 0px))",
        }}
        className="relative z-10 flex max-h-[88vh] w-full max-w-2xl flex-col rounded-2xl border border-slate-700/80 bg-slate-900 p-5 text-slate-100 shadow-2xl focus:outline-none"
      >
        <div className="flex items-center justify-between gap-3">
          <h2
            id={TITLE_ID}
            className="min-w-0 text-sm font-bold text-white sm:text-base"
          >
            蔵書を検索
          </h2>
          <button
            type="button"
            data-testid="bookshelf-search-close-button"
            onClick={onClose}
            className="shrink-0 whitespace-nowrap touch-manipulation rounded-lg border border-slate-700 bg-slate-800 px-3 py-1 text-xs font-medium text-slate-200 transition-colors hover:bg-slate-700"
          >
            閉じる
          </button>
        </div>

        <div className="mt-3 space-y-3">
          <div className="flex flex-col gap-2 sm:flex-row">
            <div className="relative min-w-0 flex-1">
              <input
                type="text"
                data-testid="bookshelf-search-input"
                aria-label="検索キーワード"
                value={criteria.query}
                onChange={(event) =>
                  onChangeCriteria({
                    ...criteria,
                    query: event.currentTarget.value,
                  })
                }
                placeholder="タイトル・読み・著者・出版社・タグで検索..."
                className="w-full rounded-lg border border-slate-700 bg-slate-950 py-2 pl-3 pr-14 text-xs text-slate-100 placeholder:text-slate-500 focus:border-indigo-400 focus:outline-none sm:text-sm"
              />
              {criteria.query.length > 0 && (
                <button
                  type="button"
                  data-testid="bookshelf-search-clear-query-button"
                  aria-label="キーワードをクリア"
                  onClick={() => onChangeCriteria({ ...criteria, query: "" })}
                  className="absolute right-2 top-1/2 -translate-y-1/2 touch-manipulation rounded border border-slate-700 bg-slate-800 px-2 py-0.5 text-[11px] font-medium text-slate-300 transition-colors hover:bg-slate-700 hover:text-white"
                >
                  クリア
                </button>
              )}
            </div>

            <select
              data-testid="bookshelf-search-root-select"
              aria-label="ルートフォルダ"
              value={criteria.rootFolderId ?? ""}
              onChange={(event) => {
                const value = event.currentTarget.value;
                onChangeCriteria({
                  ...criteria,
                  rootFolderId: value === "" ? null : value,
                });
              }}
              className="shrink-0 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs font-medium text-slate-100 focus:border-indigo-400 focus:outline-none sm:w-44 sm:text-sm"
            >
              <option value="">全ルート</option>
              {activeRoots.map((root) => (
                <option key={root.folderId} value={root.folderId}>
                  {root.folderName}
                </option>
              ))}
            </select>
          </div>

          <div
            role="group"
            aria-label="読書状態フィルタ"
            className="flex flex-wrap items-center gap-1.5"
          >
            {READ_STATUS_OPTIONS.map((option) => {
              const isSelected = criteria.readStatus === option.value;
              return (
                <button
                  key={option.value}
                  type="button"
                  data-testid={option.testId}
                  aria-pressed={isSelected}
                  onClick={() =>
                    onChangeCriteria({ ...criteria, readStatus: option.value })
                  }
                  className={`touch-manipulation rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
                    isSelected
                      ? "border-indigo-400 bg-indigo-500/25 text-indigo-100"
                      : "border-slate-700 bg-slate-950/70 text-slate-300 hover:bg-slate-800"
                  }`}
                >
                  {option.label}
                </button>
              );
            })}
          </div>

          {availableTags.length > 0 && (
            <div
              role="group"
              aria-label="タグフィルタ"
              className="flex flex-wrap items-center gap-1.5"
            >
              {availableTags.map((tag) => {
                const isSelected = criteria.tags.includes(tag);
                return (
                  <button
                    key={tag}
                    type="button"
                    data-testid="bookshelf-search-tag-chip"
                    data-tag={tag}
                    aria-pressed={isSelected}
                    onClick={() => handleToggleTag(tag)}
                    className={`touch-manipulation rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-colors ${
                      isSelected
                        ? "border-amber-400/80 bg-amber-500/25 text-amber-100"
                        : "border-slate-700 bg-slate-950/60 text-slate-300 hover:bg-slate-800"
                    }`}
                  >
                    #{tag}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div className="mt-3 flex items-center justify-between border-t border-slate-800 pt-2.5">
          <p
            data-testid="bookshelf-search-result-count"
            className="text-xs font-semibold text-slate-300"
          >
            検索結果: {matchedItems.length} / 全 {totalSeriesCount} 作品
          </p>
        </div>

        <div className="mt-2 min-h-[160px] flex-1 overflow-y-auto pr-0.5">
          {matchedItems.length === 0 ? (
            <p
              data-testid="bookshelf-search-empty"
              className="rounded-xl border border-dashed border-slate-800 bg-slate-950/40 px-4 py-8 text-center text-xs text-slate-400"
            >
              条件に一致する作品が見つかりませんでした。キーワードや絞り込み条件を変更してください。
            </p>
          ) : (
            <div className="space-y-2">
              <ul className="space-y-2">
                {previewItems.map((item) => (
                  <SearchResultRow
                    key={item.seriesId}
                    item={item}
                    onOpenDetail={onOpenDetail}
                    onQuickRead={onQuickRead}
                  />
                ))}
              </ul>
              {overflowCount > 0 && (
                <p
                  data-testid="bookshelf-search-overflow-notice"
                  className="rounded-lg border border-indigo-400/30 bg-indigo-500/10 px-3 py-2 text-center text-xs text-indigo-200"
                >
                  他 {overflowCount}{" "}
                  件の結果があります。「本棚に適用」で全件確認できます
                </p>
              )}
            </div>
          )}
        </div>

        <div className="mt-3 flex flex-wrap items-center justify-end gap-2 border-t border-slate-800 pt-3">
          <button
            type="button"
            data-testid="bookshelf-search-reset-button"
            disabled={!hasActiveFilter}
            onClick={onResetCriteria}
            className="touch-manipulation rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-40"
          >
            条件をリセット
          </button>
          <button
            type="button"
            data-testid="bookshelf-search-apply-button"
            onClick={onApplyToBookshelf}
            className="touch-manipulation rounded-lg bg-indigo-500 px-4 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-indigo-400"
          >
            本棚に適用
          </button>
        </div>
      </section>
    </div>
  );
}
