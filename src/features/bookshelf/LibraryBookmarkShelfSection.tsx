import type { ReactNode } from "react";
import type { EntranceBookmarkItem } from "./bookshelfViewModel";

export interface LibraryBookmarkShelfSectionProps {
  readonly items: readonly EntranceBookmarkItem[];
  readonly deletingBookmarkId?: string | null;
  readonly errorMessage?: string | null;
  readonly initialExpanded?: boolean;
  readonly onOpenBookmark: (item: EntranceBookmarkItem) => void;
  readonly onDeleteBookmark: (bookmarkId: string) => void;
}

export function LibraryBookmarkShelfSection({
  items,
  deletingBookmarkId = null,
  errorMessage = null,
  initialExpanded = false,
  onOpenBookmark,
  onDeleteBookmark,
}: LibraryBookmarkShelfSectionProps): ReactNode {
  void items;
  void deletingBookmarkId;
  void errorMessage;
  void initialExpanded;
  void onOpenBookmark;
  void onDeleteBookmark;
  return null;
}
