import type {
  CollectionRecord,
  SeriesCollectionRecord,
} from "../../storage/types";
import type {
  BookshelfFilterCriteria,
  SearchableSeriesItem,
  SeriesSearchIndex,
} from "./bookshelfSearchEngine";
import type { BookshelfSortOrder } from "./seriesOrdering";

export interface EvaluatedCollectionItem {
  readonly collection: CollectionRecord;
  readonly isBrokenSmartFilter: boolean;
  readonly parsedCriteria: BookshelfFilterCriteria | null;
  readonly seriesCount: number;
}

export function buildMembershipSeriesMap(
  memberships: readonly SeriesCollectionRecord[],
): ReadonlyMap<string, ReadonlySet<string>> {
  void memberships;
  return new Map();
}

export function evaluateCollectionItem<T extends SearchableSeriesItem>(
  index: SeriesSearchIndex<T>,
  collection: CollectionRecord,
  membershipMap: ReadonlyMap<string, ReadonlySet<string>>,
): EvaluatedCollectionItem {
  void index;
  void membershipMap;
  return {
    collection,
    isBrokenSmartFilter: false,
    parsedCriteria: null,
    seriesCount: 0,
  };
}

export function filterSeriesByCollectionAndCriteria<
  T extends SearchableSeriesItem,
>(
  index: SeriesSearchIndex<T>,
  selectedCollection: CollectionRecord | null,
  membershipMap: ReadonlyMap<string, ReadonlySet<string>>,
  appliedFilter: BookshelfFilterCriteria,
  sortOrder: BookshelfSortOrder,
): T[] {
  void index;
  void selectedCollection;
  void membershipMap;
  void appliedFilter;
  void sortOrder;
  return [];
}
