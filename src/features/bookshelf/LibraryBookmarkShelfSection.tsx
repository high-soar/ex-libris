import { type ReactNode, useEffect, useState } from "react";
import { CoverThumbnail } from "../../shared/ui/CoverThumbnail";
import {
  ENTRANCE_BOOKMARK_DEFAULT_LIMIT,
  type EntranceBookmarkItem,
} from "./bookshelfViewModel";

export interface LibraryBookmarkShelfSectionProps {
  readonly items: readonly EntranceBookmarkItem[];
  readonly deletingBookmarkId?: string | null;
  readonly errorMessage?: string | null;
  readonly initialExpanded?: boolean;
  readonly onExpandedChange?: (expanded: boolean) => void;
  readonly onOpenBookmark: (item: EntranceBookmarkItem) => void;
  readonly onDeleteBookmark: (bookmarkId: string) => void;
}

interface BookmarkCardRowProps {
  readonly item: EntranceBookmarkItem;
  readonly isDeletingAny: boolean;
  readonly isDeletingThis: boolean;
  readonly onOpenBookmark: (item: EntranceBookmarkItem) => void;
  readonly onDeleteBookmark: (bookmarkId: string) => void;
}

function BookmarkCardRow({
  item,
  isDeletingAny,
  isDeletingThis,
  onOpenBookmark,
  onDeleteBookmark,
}: BookmarkCardRowProps): ReactNode {
  const pageLabel = `P.${item.bookmark.pageIndex + 1}`;
  return (
    <li
      data-testid="library-bookmark-card"
      data-bookmark-id={item.bookmark.id}
      className="flex items-center gap-2 rounded-xl border border-[#d9a05b]/25 bg-slate-950/75 p-2 transition-colors hover:border-[#d9a05b]/55 sm:gap-2.5 sm:p-2.5"
    >
      <button
        type="button"
        data-testid="library-bookmark-open-button"
        disabled={isDeletingAny}
        onClick={() => onOpenBookmark(item)}
        className="group flex min-w-0 flex-1 touch-manipulation items-center gap-2.5 rounded-lg p-0.5 text-left transition-colors hover:bg-slate-900/70 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#d9a05b]/70 disabled:cursor-not-allowed disabled:opacity-60 sm:gap-3"
      >
        <div
          className="w-10 shrink-0 sm:w-11"
          {...(item.volume.coverStatus === "pending"
            ? { "data-cover-volume-id": item.volume.id }
            : {})}
        >
          <CoverThumbnail
            coverBlob={item.volume.coverBlob}
            coverStatus={item.volume.coverStatus}
            title={item.seriesTitle}
          />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span className="shrink-0 rounded border border-[#d9a05b]/45 bg-[#d9a05b]/15 px-1.5 py-0.5 font-mono text-[10px] font-bold text-amber-200">
              {pageLabel}
            </span>
            <span className="min-w-0 truncate text-[11px] text-slate-400">
              {item.wingName}
            </span>
          </div>
          <div className="mt-0.5 truncate text-xs font-bold text-slate-100 sm:text-sm">
            {item.seriesTitle} {item.volume.volumeLabel}
          </div>
          {item.bookmark.note !== "" && (
            <p
              data-testid="library-bookmark-note"
              title={item.bookmark.note}
              className="mt-0.5 truncate text-[11px] text-amber-200/85"
            >
              {item.bookmark.note}
            </p>
          )}
        </div>
      </button>
      <button
        type="button"
        data-testid="library-bookmark-delete-button"
        disabled={isDeletingAny}
        aria-label={`${item.seriesTitle} ${item.volume.volumeLabel} ${pageLabel} のしおりを削除`}
        onClick={() => onDeleteBookmark(item.bookmark.id)}
        className="shrink-0 touch-manipulation rounded-lg border border-slate-700 bg-slate-800/90 px-2.5 py-1.5 text-xs font-medium text-slate-300 transition-colors hover:border-rose-500/50 hover:bg-rose-950/50 hover:text-rose-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-rose-400/70 disabled:cursor-not-allowed disabled:opacity-50"
      >
        {isDeletingThis ? "削除中..." : "削除"}
      </button>
    </li>
  );
}

export function LibraryBookmarkShelfSection({
  items,
  deletingBookmarkId = null,
  errorMessage = null,
  initialExpanded = false,
  onExpandedChange,
  onOpenBookmark,
  onDeleteBookmark,
}: LibraryBookmarkShelfSectionProps): ReactNode {
  const [isExpanded, setIsExpanded] = useState<boolean>(initialExpanded);
  const hasOverflow = items.length > ENTRANCE_BOOKMARK_DEFAULT_LIMIT;
  const effectiveExpanded = hasOverflow && isExpanded;

  useEffect(() => {
    if (!hasOverflow) {
      setIsExpanded(false);
    }
  }, [hasOverflow]);

  useEffect(() => {
    onExpandedChange?.(effectiveExpanded);
  }, [effectiveExpanded, onExpandedChange]);

  if (items.length === 0) {
    return null;
  }

  const visibleItems = effectiveExpanded
    ? items
    : items.slice(0, ENTRANCE_BOOKMARK_DEFAULT_LIMIT);
  const isDeletingAny = deletingBookmarkId !== null;
  const hasError = errorMessage !== null && errorMessage.length > 0;
  const overflowCount = items.length - ENTRANCE_BOOKMARK_DEFAULT_LIMIT;

  return (
    <section
      data-testid="library-bookmark-section"
      aria-label="しおり"
      className="flex flex-col gap-3 rounded-2xl border border-[#d9a05b]/40 bg-slate-900/90 p-3 shadow-lg sm:p-4"
    >
      <div className="flex items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="font-mono text-[10px] uppercase tracking-wider text-amber-300/90">
            BOOKMARKS
          </div>
          <h2 className="mt-0.5 text-sm font-bold text-slate-100 sm:text-base">
            しおり
          </h2>
        </div>
        <span className="shrink-0 rounded-full border border-[#d9a05b]/35 bg-[#d9a05b]/10 px-2.5 py-0.5 font-mono text-[11px] font-medium text-amber-200">
          {items.length} 件
        </span>
      </div>

      {hasError && (
        <p
          role="alert"
          data-testid="library-bookmark-error"
          className="rounded-lg border border-rose-500/40 bg-rose-950/50 px-3 py-2 text-xs font-medium text-rose-200"
        >
          {errorMessage}
        </p>
      )}

      <ul className="space-y-2">
        {visibleItems.map((item) => (
          <BookmarkCardRow
            key={item.bookmark.id}
            item={item}
            isDeletingAny={isDeletingAny}
            isDeletingThis={deletingBookmarkId === item.bookmark.id}
            onOpenBookmark={onOpenBookmark}
            onDeleteBookmark={onDeleteBookmark}
          />
        ))}
      </ul>

      {hasOverflow && (
        <button
          type="button"
          data-testid="library-bookmark-toggle-expand"
          aria-expanded={effectiveExpanded}
          onClick={() => setIsExpanded((prev) => !prev)}
          className="w-full touch-manipulation rounded-lg border border-[#d9a05b]/40 bg-slate-950/70 px-3 py-2 text-xs font-semibold text-amber-200 transition-colors hover:border-[#d9a05b]/75 hover:bg-slate-800/80 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#d9a05b]/70"
        >
          {effectiveExpanded
            ? "折りたたむ"
            : `すべてのしおりを表示（他 ${overflowCount} 件）`}
        </button>
      )}
    </section>
  );
}
