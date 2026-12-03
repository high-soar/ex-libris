import type {
  BookshelfRootOption,
  BookshelfSeriesCardItem,
} from "../../features/bookshelf/bookshelfViewModel";
import type { BookshelfFilterCriteria } from "./bookshelfSearchEngine";
import type { LibraryL1StackId } from "./libraryStackModel";

export interface SearchWarpTarget {
  readonly wingRootFolderId: string;
  readonly wingIcon: string;
  readonly wingName: string;
  readonly l1StackId: LibraryL1StackId;
  readonly l1Title: string;
  readonly l2StackId: string;
  readonly l2Title: string;
  readonly seriesId: string;
  readonly locationLabel: string;
}

export function resolveSearchWarpTarget(
  _item: Pick<
    BookshelfSeriesCardItem,
    "seriesId" | "title" | "titleReading" | "tags" | "rootFolderIds"
  >,
  _activeRoots: readonly Pick<
    BookshelfRootOption,
    "folderId" | "resolvedName" | "iconPreset"
  >[],
  _criteria: Pick<BookshelfFilterCriteria, "rootFolderId" | "tags">,
): SearchWarpTarget | null {
  return null;
}
