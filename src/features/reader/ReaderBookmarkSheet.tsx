import type { ReactNode } from "react";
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

export function ReaderBookmarkSheet(
  _props: ReaderBookmarkSheetProps,
): ReactNode {
  return null;
}
