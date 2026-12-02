import type { ReactNode, RefObject } from "react";
import type {
  LibraryL1StackId,
  LibrarySubBayItem,
} from "../../shared/bookshelf/libraryStackModel";

export interface LibraryDirectoryBayListProps {
  readonly stackId: LibraryL1StackId;
  readonly subBays: readonly LibrarySubBayItem[];
  readonly observeCovers?: boolean;
  readonly hasActiveFilter?: boolean;
  readonly onSelectSubBay: (l2StackId: string) => void;
  readonly onOpenManageCollections?: () => void;
  readonly onClearFilter?: () => void;
  readonly manageButtonRef?: RefObject<HTMLButtonElement | null>;
}

export function LibraryDirectoryBayList(
  _props: LibraryDirectoryBayListProps,
): ReactNode {
  return null;
}
