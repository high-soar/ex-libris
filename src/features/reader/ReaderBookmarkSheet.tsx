import {
  type MouseEvent,
  type ReactNode,
  type SyntheticEvent,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { useModalFocusTrap } from "../../shared/ui/useModalFocusTrap";
import {
  BOOKMARK_NOTE_MAX_LENGTH,
  normalizeBookmarkNote,
} from "../../storage/repositories/bookmarksRepository";
import type { BookmarkRecord } from "../../storage/types";

export interface ReaderBookmarkSheetProps {
  readonly isOpen: boolean;
  readonly currentPageIndex: number;
  readonly bookmarks: readonly BookmarkRecord[];
  readonly isSavingBookmark: boolean;
  readonly deletingBookmarkId?: string | null;
  readonly statusMessage?: string | null;
  readonly errorMessage?: string | null;
  readonly onSaveBookmark: (note: string) => void;
  readonly onDeleteBookmark: (bookmarkId: string) => void;
  readonly onJumpToBookmark: (pageIndex: number) => void;
  readonly onClose: () => void;
}

const SECONDARY_BUTTON_CLASS =
  "touch-manipulation rounded-lg border border-slate-700 bg-slate-800 text-xs font-medium text-slate-200 transition-colors hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-40 sm:text-sm";

function stopEventPropagation(event: SyntheticEvent<HTMLElement>): void {
  event.stopPropagation();
}

const STOP_SURFACE_PROPAGATION_HANDLERS = {
  onClick: stopEventPropagation,
  onPointerDown: stopEventPropagation,
  onPointerMove: stopEventPropagation,
  onPointerUp: stopEventPropagation,
  onPointerCancel: stopEventPropagation,
  onWheel: stopEventPropagation,
} as const;

function compareBookmarksForSheet(
  a: BookmarkRecord,
  b: BookmarkRecord,
): number {
  if (a.pageIndex !== b.pageIndex) {
    return a.pageIndex - b.pageIndex;
  }
  if (a.createdAt !== b.createdAt) {
    return a.createdAt - b.createdAt;
  }
  return a.id.localeCompare(b.id);
}

function BookmarkListItemRow({
  bookmark,
  isCurrent,
  isSavingBookmark,
  isDeletingThis,
  onJumpToBookmark,
  onDeleteBookmark,
}: {
  readonly bookmark: BookmarkRecord;
  readonly isCurrent: boolean;
  readonly isSavingBookmark: boolean;
  readonly isDeletingThis: boolean;
  readonly onJumpToBookmark: (pageIndex: number) => void;
  readonly onDeleteBookmark: (bookmarkId: string) => void;
}): ReactNode {
  return (
    <li
      data-testid="reader-bookmark-item"
      data-bookmark-id={bookmark.id}
      className={`flex items-center gap-2 rounded-xl border p-1.5 transition-colors ${
        isCurrent
          ? "border-[#d9a05b]/60 bg-[#d9a05b]/10"
          : "border-slate-800 bg-slate-900/70"
      }`}
    >
      <button
        type="button"
        data-testid="reader-bookmark-jump-button"
        disabled={isSavingBookmark}
        onClick={() => onJumpToBookmark(bookmark.pageIndex)}
        className="flex min-w-0 flex-1 touch-manipulation items-center gap-2 rounded-lg px-1.5 py-1 text-left transition-colors hover:bg-slate-800/70 disabled:cursor-not-allowed disabled:opacity-40"
      >
        <span className="shrink-0 rounded border border-[#d9a05b]/45 bg-[#d9a05b]/15 px-1.5 py-0.5 font-mono text-[11px] font-bold text-amber-200">
          P.{bookmark.pageIndex + 1}
        </span>
        {isCurrent && (
          <span className="shrink-0 rounded-full border border-amber-400/60 bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-amber-200">
            現在地
          </span>
        )}
        <span className="min-w-0 flex-1 truncate text-xs text-slate-200">
          {bookmark.note.length > 0 ? bookmark.note : "（メモなし）"}
        </span>
      </button>
      <button
        type="button"
        data-testid="reader-bookmark-delete-button"
        disabled={isSavingBookmark}
        aria-label={`P.${bookmark.pageIndex + 1} のしおりを削除`}
        onClick={() => onDeleteBookmark(bookmark.id)}
        className="shrink-0 touch-manipulation rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-300 transition-colors hover:border-rose-500/50 hover:bg-rose-950/50 hover:text-rose-200 disabled:cursor-not-allowed disabled:opacity-40"
      >
        {isDeletingThis ? "削除中..." : "削除"}
      </button>
    </li>
  );
}

export function ReaderBookmarkSheet({
  isOpen,
  currentPageIndex,
  bookmarks,
  isSavingBookmark,
  deletingBookmarkId = null,
  statusMessage = null,
  errorMessage = null,
  onSaveBookmark,
  onDeleteBookmark,
  onJumpToBookmark,
  onClose,
}: ReaderBookmarkSheetProps): ReactNode {
  const sheetRef = useRef<HTMLElement | null>(null);
  const errorMessageId = useId();
  useModalFocusTrap({ isOpen, containerRef: sheetRef });

  const currentBookmark = useMemo(
    () =>
      bookmarks.find((bookmark) => bookmark.pageIndex === currentPageIndex) ??
      null,
    [bookmarks, currentPageIndex],
  );
  const currentBookmarkId = currentBookmark?.id ?? null;
  const currentBookmarkNote = currentBookmark?.note ?? "";

  const [draftNote, setDraftNote] = useState<string>(currentBookmarkNote);
  const [localErrorMessage, setLocalErrorMessage] = useState<string | null>(
    null,
  );

  useEffect(() => {
    if (!isOpen) {
      return;
    }
    setDraftNote(currentBookmarkNote);
    setLocalErrorMessage(null);
  }, [isOpen, currentPageIndex, currentBookmarkId, currentBookmarkNote]);

  const sortedBookmarks = useMemo(
    () => [...bookmarks].sort(compareBookmarksForSheet),
    [bookmarks],
  );

  if (!isOpen) {
    return null;
  }

  const normalizedStatusMessage = statusMessage || null;
  const normalizedPropError = errorMessage || null;
  const activeErrorMessage = localErrorMessage ?? normalizedPropError;
  const isOverNoteLimit = draftNote.length > BOOKMARK_NOTE_MAX_LENGTH;

  const handleBackdropClick = (event: MouseEvent<HTMLDivElement>) => {
    event.stopPropagation();
    if (!isSavingBookmark) {
      onClose();
    }
  };

  const handleSaveClick = () => {
    let normalizedNote: string;
    try {
      normalizedNote = normalizeBookmarkNote(draftNote);
    } catch {
      setLocalErrorMessage(
        `しおりメモは${BOOKMARK_NOTE_MAX_LENGTH}文字以内で入力してください。`,
      );
      return;
    }
    setLocalErrorMessage(null);
    onSaveBookmark(normalizedNote);
  };

  return (
    <>
      <div
        data-testid="reader-bookmark-backdrop"
        aria-hidden="true"
        onClick={handleBackdropClick}
        onPointerDown={stopEventPropagation}
        onPointerMove={stopEventPropagation}
        onPointerUp={stopEventPropagation}
        onPointerCancel={stopEventPropagation}
        onWheel={stopEventPropagation}
        className="absolute inset-0 z-30 bg-transparent"
      />
      <section
        ref={sheetRef}
        tabIndex={-1}
        data-testid="reader-bookmark-sheet"
        role="dialog"
        aria-modal="true"
        aria-label="しおり"
        {...STOP_SURFACE_PROPAGATION_HANDLERS}
        style={{
          paddingBottom: "calc(1rem + env(safe-area-inset-bottom, 0px))",
        }}
        className="absolute inset-x-0 bottom-0 z-40 mx-auto max-h-[65vh] w-full max-w-xl overflow-y-auto overscroll-contain rounded-t-2xl border border-b-0 border-slate-700/80 bg-slate-950/95 px-4 pt-4 text-slate-100 shadow-2xl backdrop-blur-md focus:outline-none sm:max-h-[52vh] sm:px-6"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <h2 className="text-sm font-bold text-white sm:text-base">
              しおり
            </h2>
            <span className="shrink-0 rounded-full border border-[#d9a05b]/40 bg-[#d9a05b]/15 px-2 py-0.5 font-mono text-[11px] font-medium text-amber-200">
              {sortedBookmarks.length} 件
            </span>
          </div>
          <button
            type="button"
            data-testid="bookmark-sheet-close-button"
            disabled={isSavingBookmark}
            onClick={onClose}
            className={`${SECONDARY_BUTTON_CLASS} shrink-0 px-3 py-1`}
          >
            閉じる
          </button>
        </div>

        <div className="mt-3 space-y-2.5 border-t border-slate-800/80 pt-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="rounded border border-[#d9a05b]/50 bg-[#d9a05b]/15 px-1.5 py-0.5 font-mono text-xs font-bold text-amber-200">
                P.{currentPageIndex + 1}
              </span>
              <span className="text-xs font-medium text-slate-300">
                現在ページ
              </span>
            </div>
            <span
              data-testid="reader-bookmark-note-count"
              className={`font-mono text-[11px] tabular-nums ${
                isOverNoteLimit ? "text-rose-400" : "text-slate-400"
              }`}
            >
              {draftNote.length} / {BOOKMARK_NOTE_MAX_LENGTH}
            </span>
          </div>

          <textarea
            data-testid="reader-bookmark-note-input"
            maxLength={BOOKMARK_NOTE_MAX_LENGTH}
            rows={2}
            placeholder="一言メモ（任意・100文字以内）"
            disabled={isSavingBookmark}
            value={draftNote}
            aria-label={`P.${currentPageIndex + 1} のしおりメモ`}
            aria-invalid={activeErrorMessage !== null}
            aria-describedby={
              activeErrorMessage !== null ? errorMessageId : undefined
            }
            onChange={(event) => {
              setDraftNote(event.currentTarget.value);
              setLocalErrorMessage(null);
            }}
            className="w-full resize-none rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-slate-100 placeholder-slate-500 focus:border-amber-400 focus:outline-none disabled:cursor-not-allowed disabled:opacity-40 sm:text-sm"
          />

          <div className="flex flex-wrap items-center justify-end gap-2">
            {currentBookmark !== null && (
              <button
                type="button"
                data-testid="reader-bookmark-delete-current-button"
                disabled={isSavingBookmark}
                onClick={() => onDeleteBookmark(currentBookmark.id)}
                className="touch-manipulation rounded-lg border border-rose-500/40 bg-rose-950/40 px-3 py-1.5 text-xs font-medium text-rose-200 transition-colors hover:border-rose-400/70 hover:bg-rose-950/70 disabled:cursor-not-allowed disabled:opacity-40 sm:text-sm"
              >
                このしおりを削除
              </button>
            )}
            <button
              type="button"
              data-testid="reader-bookmark-save-button"
              disabled={isSavingBookmark}
              onClick={handleSaveClick}
              className="touch-manipulation rounded-lg border border-[#d9a05b]/70 bg-[#d9a05b]/25 px-3 py-1.5 text-xs font-semibold text-amber-100 transition-colors hover:bg-[#d9a05b]/35 disabled:cursor-not-allowed disabled:opacity-40 sm:text-sm"
            >
              {currentBookmark !== null
                ? "メモを更新"
                : "このページにしおりを追加"}
            </button>
          </div>

          {normalizedStatusMessage !== null && (
            <p
              data-testid="reader-bookmark-status"
              role="status"
              className="text-xs font-medium text-emerald-400"
            >
              {normalizedStatusMessage}
            </p>
          )}
          {activeErrorMessage !== null && (
            <p
              id={errorMessageId}
              data-testid="reader-bookmark-error"
              role="alert"
              className="text-xs font-medium text-rose-400"
            >
              {activeErrorMessage}
            </p>
          )}
        </div>

        <div className="mt-3 space-y-2 border-t border-slate-800/80 pt-3">
          <h3 className="text-xs font-semibold text-slate-300">
            この巻のしおり一覧
          </h3>
          {sortedBookmarks.length === 0 ? (
            <p
              data-testid="reader-bookmark-empty"
              className="rounded-lg border border-slate-800 bg-slate-900/60 px-3 py-3 text-center text-xs text-slate-400"
            >
              この巻にはまだしおりがありません
            </p>
          ) : (
            <ul className="space-y-1.5">
              {sortedBookmarks.map((bookmark) => (
                <BookmarkListItemRow
                  key={bookmark.id}
                  bookmark={bookmark}
                  isCurrent={bookmark.pageIndex === currentPageIndex}
                  isSavingBookmark={isSavingBookmark}
                  isDeletingThis={deletingBookmarkId === bookmark.id}
                  onJumpToBookmark={onJumpToBookmark}
                  onDeleteBookmark={onDeleteBookmark}
                />
              ))}
            </ul>
          )}
        </div>
      </section>
    </>
  );
}
