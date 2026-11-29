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
  readonly seriesDetailScroll: SeriesDetailScrollState | null;
  readonly appliedFilter: BookshelfFilterCriteria;
  readonly searchDraftFilter: BookshelfFilterCriteria;
  readonly saveScrollY: (scrollY: number) => void;
  readonly clearScrollY: () => void;
  readonly setSortOrder: (sortOrder: BookshelfSortOrder) => void;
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

export const useBookshelfUiStateStore = create<BookshelfUiState>((set) => ({
  scrollY: 0,
  sortOrder: "lastReadDesc",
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
    set({
      appliedFilter: {
        query: filter.query,
        rootFolderId: filter.rootFolderId,
        readStatus: filter.readStatus,
        tags: [...filter.tags],
      },
    });
  },
  clearAppliedFilter: () => {
    set({ appliedFilter: EMPTY_BOOKSHELF_FILTER_CRITERIA });
  },
  setSearchDraftFilter: (filter: BookshelfFilterCriteria) => {
    set({
      searchDraftFilter: {
        query: filter.query,
        rootFolderId: filter.rootFolderId,
        readStatus: filter.readStatus,
        tags: [...filter.tags],
      },
    });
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
    seriesDetailScroll: null,
    appliedFilter: EMPTY_BOOKSHELF_FILTER_CRITERIA,
    searchDraftFilter: EMPTY_BOOKSHELF_FILTER_CRITERIA,
  });
}
