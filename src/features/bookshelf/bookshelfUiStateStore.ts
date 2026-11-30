import { create } from "zustand";
import {
  EMPTY_BOOKSHELF_FILTER_CRITERIA,
  type BookshelfFilterCriteria,
} from "../../shared/bookshelf/bookshelfSearchEngine";
import type { BookshelfSortOrder } from "./bookshelfViewModel";

export interface SeriesDetailScrollState {
  readonly seriesId: string;
  readonly scrollY: number;
}

export interface BookshelfUiState {
  readonly scrollY: number;
  readonly sortOrder: BookshelfSortOrder;
  readonly selectedCollectionId: string | null;
  readonly seriesDetailScroll: SeriesDetailScrollState | null;
  readonly appliedFilter: BookshelfFilterCriteria;
  readonly searchDraftFilter: BookshelfFilterCriteria;
  readonly saveScrollY: (scrollY: number) => void;
  readonly clearScrollY: () => void;
  readonly setSortOrder: (sortOrder: BookshelfSortOrder) => void;
  readonly setSelectedCollectionId: (collectionId: string | null) => void;
  readonly saveSeriesDetailScroll: (seriesId: string, scrollY: number) => void;
  readonly clearSeriesDetailScroll: () => void;
  readonly setAppliedFilter: (filter: BookshelfFilterCriteria) => void;
  readonly clearAppliedFilter: () => void;
  readonly setSearchDraftFilter: (filter: BookshelfFilterCriteria) => void;
  readonly resetSearchFilters: () => void;
}

function normalizeScrollY(scrollY: number): number {
  return Number.isFinite(scrollY) && scrollY > 0 ? scrollY : 0;
}

function normalizeCollectionId(collectionId: string | null): string | null {
  if (collectionId === null) {
    return null;
  }
  const trimmed = collectionId.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function cloneFilterCriteria(
  filter: BookshelfFilterCriteria,
): BookshelfFilterCriteria {
  return {
    query: filter.query,
    rootFolderId: filter.rootFolderId,
    readStatus: filter.readStatus,
    tags: [...filter.tags],
  };
}

export const useBookshelfUiStateStore = create<BookshelfUiState>((set) => ({
  scrollY: 0,
  sortOrder: "lastReadDesc",
  selectedCollectionId: null,
  seriesDetailScroll: null,
  appliedFilter: EMPTY_BOOKSHELF_FILTER_CRITERIA,
  searchDraftFilter: EMPTY_BOOKSHELF_FILTER_CRITERIA,
  saveScrollY: (scrollY: number) => {
    set({ scrollY: normalizeScrollY(scrollY) });
  },
  clearScrollY: () => {
    set({ scrollY: 0 });
  },
  setSortOrder: (sortOrder: BookshelfSortOrder) => {
    set({ sortOrder });
  },
  setSelectedCollectionId: (collectionId: string | null) => {
    set({ selectedCollectionId: normalizeCollectionId(collectionId) });
  },
  saveSeriesDetailScroll: (seriesId: string, scrollY: number) => {
    const trimmedSeriesId = seriesId.trim();
    if (trimmedSeriesId.length === 0) {
      set({ seriesDetailScroll: null });
      return;
    }
    set({
      seriesDetailScroll: {
        seriesId: trimmedSeriesId,
        scrollY: normalizeScrollY(scrollY),
      },
    });
  },
  clearSeriesDetailScroll: () => {
    set({ seriesDetailScroll: null });
  },
  setAppliedFilter: (filter: BookshelfFilterCriteria) => {
    set({ appliedFilter: cloneFilterCriteria(filter) });
  },
  clearAppliedFilter: () => {
    set({ appliedFilter: EMPTY_BOOKSHELF_FILTER_CRITERIA });
  },
  setSearchDraftFilter: (filter: BookshelfFilterCriteria) => {
    set({ searchDraftFilter: cloneFilterCriteria(filter) });
  },
  resetSearchFilters: () => {
    set({
      appliedFilter: EMPTY_BOOKSHELF_FILTER_CRITERIA,
      searchDraftFilter: EMPTY_BOOKSHELF_FILTER_CRITERIA,
    });
  },
}));

export function resetBookshelfUiState(): void {
  useBookshelfUiStateStore.setState({
    scrollY: 0,
    sortOrder: "lastReadDesc",
    selectedCollectionId: null,
    seriesDetailScroll: null,
    appliedFilter: EMPTY_BOOKSHELF_FILTER_CRITERIA,
    searchDraftFilter: EMPTY_BOOKSHELF_FILTER_CRITERIA,
  });
}
