import type {
  CollectionRecord,
  SeriesCollectionRecord,
} from "../../storage/types";
import {
  matchesFilterCriteria,
  searchAndSortSeries,
  tokenizeSearchQuery,
  type BookshelfFilterCriteria,
  type SearchableSeriesItem,
  type SeriesSearchIndex,
} from "./bookshelfSearchEngine";
import { parseSmartFilterJson } from "./collectionFilterCodec";
import { sortSeriesItems, type BookshelfSortOrder } from "./seriesOrdering";

export interface EvaluatedCollectionItem {
  readonly collection: CollectionRecord;
  readonly isBrokenSmartFilter: boolean;
  readonly parsedCriteria: BookshelfFilterCriteria | null;
  readonly seriesCount: number;
}

export function buildMembershipSeriesMap(
  memberships: readonly SeriesCollectionRecord[],
): ReadonlyMap<string, ReadonlySet<string>> {
  const map = new Map<string, Set<string>>();
  for (const membership of memberships) {
    if (membership.deletedAt !== null) {
      continue;
    }
    let seriesSet = map.get(membership.collectionId);
    if (!seriesSet) {
      seriesSet = new Set<string>();
      map.set(membership.collectionId, seriesSet);
    }
    seriesSet.add(membership.seriesId);
  }
  return map;
}

export function evaluateCollectionItem<T extends SearchableSeriesItem>(
  index: SeriesSearchIndex<T>,
  collection: CollectionRecord,
  membershipMap: ReadonlyMap<string, ReadonlySet<string>>,
): EvaluatedCollectionItem {
  if (collection.kind === "manual") {
    const memberSet = membershipMap.get(collection.id);
    if (!memberSet || memberSet.size === 0) {
      return {
        collection,
        isBrokenSmartFilter: false,
        parsedCriteria: null,
        seriesCount: 0,
      };
    }

    let seriesCount = 0;
    for (const entry of index.entries) {
      if (memberSet.has(entry.item.seriesId)) {
        seriesCount += 1;
      }
    }
    return {
      collection,
      isBrokenSmartFilter: false,
      parsedCriteria: null,
      seriesCount,
    };
  }

  const parsed = parseSmartFilterJson(collection.smartFilterJson);
  if (parsed.status === "invalid") {
    return {
      collection,
      isBrokenSmartFilter: true,
      parsedCriteria: null,
      seriesCount: 0,
    };
  }

  const tokens = tokenizeSearchQuery(parsed.criteria.query);
  let seriesCount = 0;
  for (const entry of index.entries) {
    if (matchesFilterCriteria(entry, parsed.criteria, tokens)) {
      seriesCount += 1;
    }
  }
  return {
    collection,
    isBrokenSmartFilter: false,
    parsedCriteria: parsed.criteria,
    seriesCount,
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
  if (selectedCollection === null) {
    return searchAndSortSeries(index, appliedFilter, sortOrder);
  }

  const appliedTokens = tokenizeSearchQuery(appliedFilter.query);

  if (selectedCollection.kind === "manual") {
    const memberSet = membershipMap.get(selectedCollection.id);
    if (!memberSet || memberSet.size === 0) {
      return [];
    }

    const matched: T[] = [];
    for (const entry of index.entries) {
      if (
        memberSet.has(entry.item.seriesId) &&
        matchesFilterCriteria(entry, appliedFilter, appliedTokens)
      ) {
        matched.push(entry.item);
      }
    }
    return sortSeriesItems(matched, sortOrder);
  }

  const parsed = parseSmartFilterJson(selectedCollection.smartFilterJson);
  if (parsed.status === "invalid") {
    return [];
  }

  const smartTokens = tokenizeSearchQuery(parsed.criteria.query);
  const matched: T[] = [];
  for (const entry of index.entries) {
    if (
      matchesFilterCriteria(entry, parsed.criteria, smartTokens) &&
      matchesFilterCriteria(entry, appliedFilter, appliedTokens)
    ) {
      matched.push(entry.item);
    }
  }
  return sortSeriesItems(matched, sortOrder);
}
