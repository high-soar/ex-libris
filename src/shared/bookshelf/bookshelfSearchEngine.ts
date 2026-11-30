import { generateInitialTitleReading } from "../../providers/filename/textNormalization";
import type { ReadStatus } from "../../storage/types";
import {
  compareJapaneseAsc,
  sortSeriesItems,
  type BookshelfSortOrder,
  type SortableSeriesFields,
} from "./seriesOrdering";

export type BookshelfReadStatusFilter = "all" | ReadStatus;

export interface BookshelfFilterCriteria {
  readonly query: string;
  readonly rootFolderId: string | null;
  readonly readStatus: BookshelfReadStatusFilter;
  readonly tags: readonly string[];
}

export const EMPTY_BOOKSHELF_FILTER_CRITERIA: BookshelfFilterCriteria = {
  query: "",
  rootFolderId: null,
  readStatus: "all",
  tags: [],
};

export interface SearchableSeriesItem extends SortableSeriesFields {
  readonly publisher: string;
  readonly label: string;
  readonly tags: readonly string[];
  readonly readStatus: ReadStatus;
  readonly rootFolderIds: readonly string[];
}

export interface SeriesSearchIndexEntry<T extends SearchableSeriesItem> {
  readonly item: T;
  readonly searchableText: string;
  readonly rootFolderIdSet: ReadonlySet<string>;
  readonly tagSet: ReadonlySet<string>;
}

export interface SeriesSearchIndex<T extends SearchableSeriesItem> {
  readonly entries: readonly SeriesSearchIndexEntry<T>[];
}

export function hasActiveBookshelfFilter(
  criteria: BookshelfFilterCriteria,
): boolean {
  return (
    criteria.query.trim().length > 0 ||
    criteria.rootFolderId !== null ||
    criteria.readStatus !== "all" ||
    criteria.tags.length > 0
  );
}

export function normalizeSearchText(input: string): string {
  return generateInitialTitleReading(input);
}

export function tokenizeSearchQuery(query: string): string[] {
  const normalized = normalizeSearchText(query);
  if (normalized.length === 0) {
    return [];
  }
  return normalized.split(" ");
}

export function buildSeriesSearchIndex<T extends SearchableSeriesItem>(
  items: readonly T[],
): SeriesSearchIndex<T> {
  const entries: SeriesSearchIndexEntry<T>[] = items.map((item) => {
    const searchableText = normalizeSearchText(
      [
        item.title,
        item.titleReading,
        ...item.authors,
        item.publisher,
        item.label,
        ...item.tags,
      ].join(" "),
    );
    return {
      item,
      searchableText,
      rootFolderIdSet: new Set(item.rootFolderIds),
      tagSet: new Set(item.tags),
    };
  });

  return { entries };
}

export function matchesFilterCriteria<T extends SearchableSeriesItem>(
  entry: SeriesSearchIndexEntry<T>,
  criteria: BookshelfFilterCriteria,
  tokens: readonly string[],
): boolean {
  if (
    criteria.rootFolderId !== null &&
    !entry.rootFolderIdSet.has(criteria.rootFolderId)
  ) {
    return false;
  }
  if (
    criteria.readStatus !== "all" &&
    entry.item.readStatus !== criteria.readStatus
  ) {
    return false;
  }
  for (const tag of criteria.tags) {
    if (!entry.tagSet.has(tag)) {
      return false;
    }
  }
  for (const token of tokens) {
    if (!entry.searchableText.includes(token)) {
      return false;
    }
  }
  return true;
}

export function searchAndSortSeries<T extends SearchableSeriesItem>(
  index: SeriesSearchIndex<T>,
  criteria: BookshelfFilterCriteria,
  sortOrder: BookshelfSortOrder,
): T[] {
  const tokens = tokenizeSearchQuery(criteria.query);
  const matched: T[] = [];

  for (const entry of index.entries) {
    if (matchesFilterCriteria(entry, criteria, tokens)) {
      matched.push(entry.item);
    }
  }

  return sortSeriesItems(matched, sortOrder);
}

export function collectAvailableTags(
  items: readonly Pick<SearchableSeriesItem, "tags">[],
): string[] {
  const uniqueTags = new Set<string>();
  for (const item of items) {
    for (const tag of item.tags) {
      if (tag.trim().length > 0) {
        uniqueTags.add(tag);
      }
    }
  }
  return Array.from(uniqueTags).sort(compareJapaneseAsc);
}
