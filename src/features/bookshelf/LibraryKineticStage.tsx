import type { ReactNode, RefObject } from "react";
import type {
  LibraryL1Stack,
  LibraryL1StackId,
  LibrarySubBayItem,
} from "../../shared/bookshelf/libraryStackModel";
import type { BookshelfSortOrder } from "./bookshelfViewModel";

export interface LibraryKineticStageProps {
  readonly depth: 1 | 2;
  readonly visibleStacks: readonly (LibraryL1Stack | LibrarySubBayItem)[];
  readonly activeIndex: number;
  readonly sortOrder: BookshelfSortOrder;
  readonly hasActiveFilter?: boolean;
  readonly savedScrollTop?: number;
  readonly prefersReducedMotion?: boolean;
  readonly isTabletOrWider?: boolean;
  readonly manageButtonRef?: RefObject<HTMLButtonElement | null>;
  readonly brokenCollectionEditButtonRef?: RefObject<HTMLButtonElement | null>;
  readonly onSelectStack: (stackId: string) => void;
  readonly onStepStack: (delta: -1 | 1) => void;
  readonly onDiveIntoSubBay: (
    parentStackId: LibraryL1StackId,
    l2StackId: string,
  ) => void;
  readonly onRiseToL1: () => void;
  readonly onChangeSortOrder: (sortOrder: BookshelfSortOrder) => void;
  readonly onOpenDetail: (seriesId: string) => void;
  readonly onQuickRead: (seriesId: string, volumeId: string) => void;
  readonly onOpenManageCollections: () => void;
  readonly onEditBrokenSmartCollection?: (collectionId: string) => void;
  readonly onClearFilter?: () => void;
  readonly onShelfScrollTopChange?: (scrollTop: number) => void;
}

export function LibraryKineticStage(
  _props: LibraryKineticStageProps,
): ReactNode {
  return null;
}
