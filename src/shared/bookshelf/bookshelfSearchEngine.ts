import type { ReadStatus } from "../../storage/types";
import type {
  BookshelfSortOrder,
  SortableSeriesFields,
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
  _criteria: BookshelfFilterCriteria,
): boolean {
  return false;
}

export function normalizeSearchText(_input: string): string {
  return "";
}

export function tokenizeSearchQuery(_query: string): string[] {
  return [];
}

export function buildSeriesSearchIndex<T extends SearchableSeriesItem>(
  _items: readonly T[],
): SeriesSearchIndex<T> {
  return { entries: [] };
}

export function searchAndSortSeries<T extends SearchableSeriesItem>(
  _index: SeriesSearchIndex<T>,
  _criteria: BookshelfFilterCriteria,
  _sortOrder: BookshelfSortOrder,
): T[] {
  return [];
}

export function collectAvailableTags(
  _items: readonly Pick<SearchableSeriesItem, "tags">[],
): string[] {
  return [];
}
