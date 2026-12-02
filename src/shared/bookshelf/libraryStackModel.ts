import type { BookshelfSeriesCardItem } from "../../features/bookshelf/bookshelfViewModel";
import type {
  CollectionKind,
  CollectionRecord,
  VolumeRecord,
} from "../../storage/types";
import type {
  BookshelfFilterCriteria,
  SeriesSearchIndex,
} from "./bookshelfSearchEngine";
import type { BookshelfSortOrder } from "./seriesOrdering";

export type LibraryL1StackId =
  "reading-desk" | "genre" | "title-kana" | "author" | "label" | "my-shelves";

export type TitleKanaRowId =
  "a" | "ka" | "sa" | "ta" | "na" | "ha" | "ma" | "ya" | "ra" | "wa" | "other";

export interface LibraryCollectionMeta {
  readonly collectionId: string;
  readonly collectionKind: CollectionKind;
  readonly isBrokenSmartFilter: boolean;
}

export interface LibraryBooksStack {
  readonly kind: "books";
  readonly id: string;
  readonly code: string;
  readonly title: string;
  readonly subtitle: string;
  readonly items: readonly BookshelfSeriesCardItem[];
  readonly collectionMeta?: LibraryCollectionMeta;
}

export interface LibrarySubBayItem extends LibraryBooksStack {
  readonly countLabel: string;
  readonly description: string;
  readonly previewVolumes: readonly VolumeRecord[];
}

export interface LibraryDirectoryStack {
  readonly kind: "directory";
  readonly id: LibraryL1StackId;
  readonly code: string;
  readonly title: string;
  readonly subtitle: string;
  readonly children: readonly LibrarySubBayItem[];
}

export type LibraryL1Stack = LibraryBooksStack | LibraryDirectoryStack;

export interface WingStackNavigationTarget {
  readonly activeL1StackId: LibraryL1StackId;
  readonly activeL2ParentStackId: LibraryL1StackId | null;
  readonly activeL2StackId: string | null;
}

export interface ResolvedWingStackPosition {
  readonly depth: 1 | 2;
  readonly l1Stack: LibraryL1Stack;
  readonly activeStack: LibraryL1Stack | LibrarySubBayItem;
  readonly visibleStacks: readonly (LibraryL1Stack | LibrarySubBayItem)[];
  readonly activeIndex: number;
  readonly activeL1StackId: LibraryL1StackId;
  readonly activeL2ParentStackId: LibraryL1StackId | null;
  readonly activeL2StackId: string | null;
  readonly didFallback: boolean;
}

export interface BuildWingLibraryStacksInput {
  readonly wingSearchIndex: SeriesSearchIndex<BookshelfSeriesCardItem>;
  readonly collections: readonly CollectionRecord[];
  readonly membershipMap: ReadonlyMap<string, ReadonlySet<string>>;
  readonly appliedFilter: BookshelfFilterCriteria;
  readonly sortOrder: BookshelfSortOrder;
}

export function classifyTitleKanaRow(
  _titleReading: string,
  _title: string,
): TitleKanaRowId {
  return "other";
}

export function buildWingLibraryStacks(
  _input: BuildWingLibraryStacksInput,
): [LibraryL1Stack, ...LibraryL1Stack[]] {
  return [
    {
      kind: "books",
      id: "reading-desk",
      code: "DESK-01",
      title: "",
      subtitle: "",
      items: [],
    },
  ];
}

export function resolveActiveWingStackPosition(
  l1Stacks: readonly [LibraryL1Stack, ...LibraryL1Stack[]],
  _nav: WingStackNavigationTarget,
): ResolvedWingStackPosition {
  const fallbackL1 = l1Stacks[0];
  return {
    depth: 1,
    l1Stack: fallbackL1,
    activeStack: fallbackL1,
    visibleStacks: l1Stacks,
    activeIndex: 0,
    activeL1StackId: "reading-desk",
    activeL2ParentStackId: null,
    activeL2StackId: null,
    didFallback: false,
  };
}

export function formatShelfScrollKey(
  _depth: 1 | 2,
  _stackId: string,
  _parentStackId?: LibraryL1StackId | null,
): string {
  return "";
}
