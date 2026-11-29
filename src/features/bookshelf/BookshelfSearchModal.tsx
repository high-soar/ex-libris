import type { ReactNode, RefObject } from "react";
import type { BookshelfFilterCriteria } from "../../shared/bookshelf/bookshelfSearchEngine";
import type { BookshelfSeriesCardItem } from "./bookshelfViewModel";

export const SEARCH_MODAL_MAX_PREVIEW_ITEMS = 50;

export interface BookshelfSearchRootOption {
  readonly folderId: string;
  readonly folderName: string;
}

export interface BookshelfSearchModalProps {
  readonly isOpen: boolean;
  readonly criteria: BookshelfFilterCriteria;
  readonly activeRoots: readonly BookshelfSearchRootOption[];
  readonly availableTags: readonly string[];
  readonly matchedItems: readonly BookshelfSeriesCardItem[];
  readonly totalSeriesCount: number;
  readonly fallbackFocusRef?: RefObject<HTMLElement | null>;
  readonly onChangeCriteria: (nextCriteria: BookshelfFilterCriteria) => void;
  readonly onResetCriteria: () => void;
  readonly onApplyToBookshelf: () => void;
  readonly onOpenDetail: (seriesId: string) => void;
  readonly onQuickRead: (seriesId: string, volumeId: string) => void;
  readonly onClose: () => void;
}

export function BookshelfSearchModal(
  _props: BookshelfSearchModalProps,
): ReactNode {
  return null;
}
