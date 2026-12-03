import {
  type FormEvent,
  type ReactNode,
  type RefObject,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  hasActiveBookshelfFilter,
  type BookshelfFilterCriteria,
  type BookshelfReadStatusFilter,
} from "../../shared/bookshelf/bookshelfSearchEngine";
import {
  COLLECTION_NAME_MAX_LENGTH,
  validateCollectionName,
} from "../../shared/bookshelf/collectionFilterCodec";
import {
  resolveSearchWarpTarget,
  type SearchWarpTarget,
} from "../../shared/bookshelf/searchWarpResolver";
import { formatWingChipLabel } from "../../shared/bookshelf/wingTheme";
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
  readonly fallbackFocusRefs?: ReadonlyArray<
    RefObject<HTMLElement | null> | undefined
  >;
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
  readonly onWarpToShelf?: (target: SearchWarpTarget) => void;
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
  warpTarget,
  isDisabled,
  onWarpToShelf,
  onOpenDetail,
  onQuickRead,
}: {
  readonly item: BookshelfSeriesCardItem;
  readonly warpTarget: SearchWarpTarget | null;
  readonly isDisabled: boolean;
  readonly onWarpToShelf?: (target: SearchWarpTarget) => void;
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
        {warpTarget !== null && (
          <p
            data-testid="bookshelf-search-result-location"
            className="mt-1 truncate text-[11px] text-amber-200/80"
          >
            {warpTarget.locationLabel}
          </p>
        )}
      </div>
      <div className="flex shrink-0 flex-wrap items-center gap-1.5">
        {warpTarget !== null && onWarpToShelf !== undefined && (
          <button
            type="button"
            data-testid="bookshelf-search-warp-shelf"
            disabled={isDisabled}
            onClick={() => onWarpToShelf(warpTarget)}
            className="brass-plaque-dark touch-manipulation rounded-lg px-2.5 py-1.5 text-xs font-semibold transition-all hover:brightness-125 disabled:cursor-not-allowed disabled:opacity-40"
          >
            棚へ →
          </button>
        )}
        <button
          type="button"
          data-testid="bookshelf-search-open-detail"
          disabled={isDisabled}
          onClick={() => onOpenDetail(item.seriesId)}
          className="touch-manipulation rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-40"
        >
          詳細
        </button>
        <button
          type="button"
          data-testid="bookshelf-search-quick-read"
          disabled={isDisabled}
          onClick={() => onQuickRead(item.seriesId, item.quickLaunchVolumeId)}
          className="touch-manipulation rounded-lg bg-indigo-500 px-2.5 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-indigo-400 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {item.quickLaunchLabel}
        </button>
      </div>
    </li>
  );
}

function toErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function BookshelfSearchModal({
  isOpen,
  criteria,
  activeRoots,
  availableTags,
  matchedItems,
  totalSeriesCount,
  fallbackFocusRef,
  fallbackFocusRefs,
  editingSmartCollection = null,
  isSavingSmartCollection = false,
  smartCollectionErrorMessage = null,
  onChangeCriteria,
  onResetCriteria,
  onApplyToBookshelf,
  onSaveAsSmartCollection,
  onUpdateSmartCollection,
  onClearSmartCollectionError,
  onOpenDetail,
  onQuickRead,
  onWarpToShelf,
  onClose,
}: BookshelfSearchModalProps): ReactNode {
  const dialogRef = useRef<HTMLElement | null>(null);
  const [isSmartSaveFormOpen, setIsSmartSaveFormOpen] =
    useState<boolean>(false);
  const [smartNameInput, setSmartNameInput] = useState<string>("");
  const [localSmartError, setLocalSmartError] = useState<string | null>(null);

  useModalFocusTrap({
    isOpen,
    containerRef: dialogRef,
    fallbackFocusRef,
    fallbackFocusRefs,
  });

  const editingSmartId = editingSmartCollection?.id ?? null;
  const prevEditingSmartIdRef = useRef<string | null>(editingSmartId);

  useEffect(() => {
    if (!isOpen || prevEditingSmartIdRef.current !== editingSmartId) {
      setIsSmartSaveFormOpen(false);
      setSmartNameInput("");
      setLocalSmartError(null);
    }
    prevEditingSmartIdRef.current = editingSmartId;
  }, [isOpen, editingSmartId]);

  useEffect(() => {
    if (!isOpen) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== "Escape" || isSavingSmartCollection) {
        return;
      }
      event.preventDefault();
      onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [isOpen, isSavingSmartCollection, onClose]);

  if (!isOpen) {
    return null;
  }

  const isEditMode = editingSmartCollection !== null;
  const hasActiveFilter = hasActiveBookshelfFilter(criteria);
  const missingRootFolderId =
    criteria.rootFolderId !== null &&
    !activeRoots.some((root) => root.folderId === criteria.rootFolderId)
      ? criteria.rootFolderId
      : null;
  const availableTagSet = new Set(availableTags);
  const missingSelectedTags = Array.from(
    new Set(criteria.tags.filter((tag) => !availableTagSet.has(tag))),
  );
  const displayedTags = [...missingSelectedTags, ...availableTags];
  const previewItems = matchedItems.slice(0, SEARCH_MODAL_MAX_PREVIEW_ITEMS);
  const overflowCount = matchedItems.length - previewItems.length;
  const displayedSmartError = localSmartError ?? smartCollectionErrorMessage;
  const hasSmartError =
    displayedSmartError !== null && displayedSmartError.length > 0;

  const handleToggleTag = (tag: string): void => {
    const nextTags = criteria.tags.includes(tag)
      ? criteria.tags.filter((existing) => existing !== tag)
      : [...criteria.tags, tag];
    onChangeCriteria({ ...criteria, tags: nextTags });
  };

  const handleSaveSmartSubmit = async (
    event: FormEvent<HTMLFormElement>,
    saveCallback: (name: string) => void | Promise<void>,
  ): Promise<void> => {
    event.preventDefault();
    if (!hasActiveFilter || isSavingSmartCollection) {
      return;
    }
    const validation = validateCollectionName(smartNameInput, []);
    if (!validation.ok) {
      setLocalSmartError(validation.error);
      return;
    }

    setLocalSmartError(null);
    onClearSmartCollectionError?.();
    try {
      await saveCallback(validation.normalizedName);
      setSmartNameInput("");
      setIsSmartSaveFormOpen(false);
    } catch (error) {
      setLocalSmartError(toErrorMessage(error));
    }
  };

  const handleUpdateSmartClick = async (): Promise<void> => {
    setLocalSmartError(null);
    onClearSmartCollectionError?.();
    try {
      await onUpdateSmartCollection?.();
    } catch (error) {
      setLocalSmartError(toErrorMessage(error));
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div
        data-testid="bookshelf-search-backdrop"
        aria-hidden="true"
        onClick={() => {
          if (!isSavingSmartCollection) {
            onClose();
          }
        }}
        className="fixed inset-0 touch-none bg-slate-950/80"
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
        className="relative z-10 flex max-h-[88dvh] w-full max-w-2xl flex-col overflow-hidden overscroll-contain rounded-2xl border border-slate-700/80 bg-slate-900 p-5 text-slate-100 shadow-2xl focus:outline-none"
      >
        <div className="flex shrink-0 items-center justify-between gap-3">
          <h2
            id={TITLE_ID}
            className="min-w-0 text-sm font-bold text-white sm:text-base"
          >
            蔵書を検索
          </h2>
          <button
            type="button"
            data-testid="bookshelf-search-close-button"
            disabled={isSavingSmartCollection}
            onClick={onClose}
            className="shrink-0 whitespace-nowrap touch-manipulation rounded-lg border border-slate-700 bg-slate-800 px-3 py-1 text-xs font-medium text-slate-200 transition-colors hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-40"
          >
            閉じる
          </button>
        </div>

        {isEditMode && (
          <div
            data-testid="bookshelf-search-editing-banner"
            className="mt-2.5 flex shrink-0 items-center gap-2 rounded-lg border border-sky-500/40 bg-sky-500/15 px-3 py-2 text-xs text-sky-100"
          >
            <span className="shrink-0 rounded bg-sky-500/30 px-1.5 py-0.5 text-[10px] font-semibold">
              条件編集中
            </span>
            <span className="truncate font-semibold">
              {editingSmartCollection.name}
            </span>
          </div>
        )}

        <div className="mt-3 shrink-0 space-y-3">
          <div className="relative min-w-0">
            <input
              type="text"
              enterKeyHint="search"
              data-testid="bookshelf-search-input"
              aria-label="検索キーワード"
              value={criteria.query}
              onChange={(event) =>
                onChangeCriteria({
                  ...criteria,
                  query: event.currentTarget.value,
                })
              }
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.nativeEvent.isComposing) {
                  event.currentTarget.blur();
                }
              }}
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

          <div
            role="group"
            aria-label="館スコープ"
            data-testid="bookshelf-search-wing-chips"
            className="flex items-center gap-1.5 overflow-x-auto pb-0.5"
          >
            {missingRootFolderId !== null && (
              <button
                type="button"
                data-testid="bookshelf-search-wing-chip-missing"
                aria-pressed="true"
                className="shrink-0 whitespace-nowrap touch-manipulation rounded-full border border-rose-400/80 bg-rose-500/20 px-3 py-1 text-xs font-medium text-rose-100"
              >
                無効または未登録の館（{missingRootFolderId}）
              </button>
            )}
            <button
              type="button"
              data-testid="bookshelf-search-wing-chip-all"
              aria-pressed={criteria.rootFolderId === null}
              onClick={() =>
                onChangeCriteria({ ...criteria, rootFolderId: null })
              }
              className={`shrink-0 whitespace-nowrap touch-manipulation rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
                criteria.rootFolderId === null
                  ? "border-[#d9a05b]/80 bg-[#d9a05b]/20 text-amber-100"
                  : "border-slate-700 bg-slate-950/70 text-slate-300 hover:bg-slate-800"
              }`}
            >
              全館
            </button>
            {activeRoots.map((root) => {
              const isSelected = criteria.rootFolderId === root.folderId;
              return (
                <button
                  key={root.folderId}
                  type="button"
                  data-testid="bookshelf-search-wing-chip"
                  data-root-folder-id={root.folderId}
                  aria-pressed={isSelected}
                  onClick={() =>
                    onChangeCriteria({
                      ...criteria,
                      rootFolderId: root.folderId,
                    })
                  }
                  className={`shrink-0 whitespace-nowrap touch-manipulation rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
                    isSelected
                      ? "border-[#d9a05b]/80 bg-[#d9a05b]/20 text-amber-100"
                      : "border-slate-700 bg-slate-950/70 text-slate-300 hover:bg-slate-800"
                  }`}
                >
                  {formatWingChipLabel(root)}
                </button>
              );
            })}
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

          {displayedTags.length > 0 && (
            <div
              role="group"
              aria-label="タグフィルタ"
              className="flex max-h-24 flex-wrap items-center gap-1.5 overflow-y-auto overscroll-contain rounded-lg border border-slate-800/80 bg-slate-950/40 p-1.5"
            >
              {displayedTags.map((tag) => {
                const isSelected = criteria.tags.includes(tag);
                const isMissingTag = !availableTagSet.has(tag);
                return (
                  <button
                    key={tag}
                    type="button"
                    data-testid="bookshelf-search-tag-chip"
                    data-tag={tag}
                    aria-pressed={isSelected}
                    onClick={() => handleToggleTag(tag)}
                    className={`touch-manipulation rounded-full border px-2.5 py-0.5 text-[11px] font-medium transition-colors ${
                      isMissingTag
                        ? "border-rose-400/80 bg-rose-500/20 text-rose-100"
                        : isSelected
                          ? "border-amber-400/80 bg-amber-500/25 text-amber-100"
                          : "border-slate-700 bg-slate-950/60 text-slate-300 hover:bg-slate-800"
                    }`}
                  >
                    {isMissingTag ? `#${tag}（該当なし）` : `#${tag}`}
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div className="mt-3 flex shrink-0 items-center justify-between border-t border-slate-800 pt-2.5">
          <p
            data-testid="bookshelf-search-result-count"
            className="text-xs font-semibold text-slate-300"
          >
            検索結果: {matchedItems.length} / 全 {totalSeriesCount} 作品
          </p>
        </div>

        <div className="mt-2 min-h-0 flex-1 overflow-y-auto overscroll-contain pr-0.5">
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
                    warpTarget={resolveSearchWarpTarget(
                      item,
                      activeRoots,
                      criteria,
                    )}
                    isDisabled={isSavingSmartCollection}
                    onWarpToShelf={isEditMode ? undefined : onWarpToShelf}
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
                  {isEditMode
                    ? `他 ${overflowCount} 件の結果があります。「スマート棚を更新」してマイ書架／ピル選択すると本棚で全件確認できます`
                    : `他 ${overflowCount} 件の結果があります。「本棚に適用」で全件確認できます`}
                </p>
              )}
            </div>
          )}
        </div>

        {hasSmartError && (
          <p
            role="alert"
            data-testid="bookshelf-search-smart-error"
            className="mt-3 shrink-0 rounded-lg border border-rose-500/40 bg-rose-950/50 px-3 py-2 text-xs font-medium text-rose-300"
          >
            {displayedSmartError}
          </p>
        )}

        {!isEditMode &&
          onSaveAsSmartCollection !== undefined &&
          isSmartSaveFormOpen && (
            <form
              data-testid="bookshelf-search-smart-save-form"
              onSubmit={(event) => {
                void handleSaveSmartSubmit(event, onSaveAsSmartCollection);
              }}
              className="mt-3 flex shrink-0 flex-col gap-2 rounded-xl border border-sky-500/30 bg-slate-950/70 p-3 sm:flex-row sm:items-center"
            >
              <input
                type="text"
                data-testid="bookshelf-search-smart-name-input"
                aria-label="スマート棚の名称"
                maxLength={COLLECTION_NAME_MAX_LENGTH}
                disabled={isSavingSmartCollection}
                value={smartNameInput}
                onChange={(event) => {
                  setSmartNameInput(event.currentTarget.value);
                  setLocalSmartError(null);
                  onClearSmartCollectionError?.();
                }}
                placeholder="スマート棚の名前（1〜40文字）"
                className="min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-sky-400 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50"
              />
              <div className="flex shrink-0 items-center justify-end gap-1.5">
                <button
                  type="submit"
                  data-testid="bookshelf-search-smart-save-confirm-button"
                  disabled={!hasActiveFilter || isSavingSmartCollection}
                  className="touch-manipulation rounded-lg bg-sky-500 px-3 py-1.5 text-xs font-semibold text-slate-950 transition-colors hover:bg-sky-400 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  {isSavingSmartCollection ? "保存中..." : "保存"}
                </button>
                <button
                  type="button"
                  data-testid="bookshelf-search-smart-save-cancel-button"
                  disabled={isSavingSmartCollection}
                  onClick={() => {
                    setIsSmartSaveFormOpen(false);
                    setSmartNameInput("");
                    setLocalSmartError(null);
                    onClearSmartCollectionError?.();
                  }}
                  className="touch-manipulation rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  キャンセル
                </button>
              </div>
            </form>
          )}

        <div className="mt-3 flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-slate-800 pt-3">
          <button
            type="button"
            data-testid="bookshelf-search-reset-button"
            disabled={!hasActiveFilter || isSavingSmartCollection}
            onClick={onResetCriteria}
            className="touch-manipulation rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-40"
          >
            条件をリセット
          </button>

          {isEditMode ? (
            <button
              type="button"
              data-testid="bookshelf-search-update-smart-button"
              disabled={!hasActiveFilter || isSavingSmartCollection}
              onClick={() => {
                void handleUpdateSmartClick();
              }}
              className="touch-manipulation rounded-lg bg-sky-500 px-4 py-1.5 text-xs font-semibold text-slate-950 transition-colors hover:bg-sky-400 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {isSavingSmartCollection ? "更新中..." : "スマート棚を更新"}
            </button>
          ) : (
            <>
              {onSaveAsSmartCollection !== undefined &&
                !isSmartSaveFormOpen && (
                  <button
                    type="button"
                    data-testid="bookshelf-search-save-smart-button"
                    disabled={!hasActiveFilter || isSavingSmartCollection}
                    onClick={() => {
                      setLocalSmartError(null);
                      onClearSmartCollectionError?.();
                      setIsSmartSaveFormOpen(true);
                    }}
                    className="touch-manipulation rounded-lg border border-sky-500/40 bg-sky-500/15 px-3 py-1.5 text-xs font-medium text-sky-200 transition-colors hover:bg-sky-500/25 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    スマート棚として保存
                  </button>
                )}
              <button
                type="button"
                data-testid="bookshelf-search-apply-button"
                disabled={isSavingSmartCollection}
                onClick={onApplyToBookshelf}
                className="touch-manipulation rounded-lg bg-indigo-500 px-4 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-indigo-400 disabled:cursor-not-allowed disabled:opacity-40"
              >
                本棚に適用
              </button>
            </>
          )}
        </div>
      </section>
    </div>
  );
}
