import { create } from "zustand";
import {
  EMPTY_BOOKSHELF_FILTER_CRITERIA,
  type BookshelfFilterCriteria,
} from "../../shared/bookshelf/bookshelfSearchEngine";
import {
  formatShelfScrollKey,
  type LibraryL1StackId,
  type WingStackNavigationTarget,
} from "../../shared/bookshelf/libraryStackModel";
import type { BookshelfSortOrder } from "./bookshelfViewModel";

export interface SeriesDetailScrollState {
  readonly seriesId: string;
  readonly scrollY: number;
}

export interface WingLibraryNavigationState extends WingStackNavigationTarget {
  readonly shelfScrollPositions: Readonly<Record<string, number>>;
}

export const INITIAL_WING_LIBRARY_NAVIGATION: WingLibraryNavigationState = {
  activeL1StackId: "reading-desk",
  activeL2ParentStackId: null,
  activeL2StackId: null,
  shelfScrollPositions: {},
};

export type BookshelfViewMode =
  | { readonly kind: "entrance" }
  | { readonly kind: "wing"; readonly rootFolderId: string }
  | {
      readonly kind: "all-filtered";
      readonly returnToEntranceOnClear: boolean;
    };

export interface SetSearchDraftFilterOptions {
  readonly markEdited?: boolean;
}

export const INITIAL_BOOKSHELF_VIEW_MODE: BookshelfViewMode = {
  kind: "entrance",
};

export interface PendingWarpScrollRequest {
  readonly shelfKey: string;
  readonly seriesId: string;
  readonly nonce: number;
}

export interface WarpToShelfTarget {
  readonly rootFolderId: string;
  readonly l1StackId: LibraryL1StackId;
  readonly l2StackId: string;
  readonly seriesId: string;
}

export type SeriesVolumeDisplayMode = "shelf" | "list";

export interface BookshelfUiState {
  readonly viewMode: BookshelfViewMode;
  readonly wingNavigation: WingLibraryNavigationState;
  readonly entranceScrollY: number;
  readonly wingScrollY: number;
  readonly scrollY: number;
  readonly sortOrder: BookshelfSortOrder;
  readonly selectedCollectionId: string | null;
  readonly seriesDetailScroll: SeriesDetailScrollState | null;
  readonly seriesVolumeDisplayMode: SeriesVolumeDisplayMode;
  readonly appliedFilter: BookshelfFilterCriteria;
  readonly searchDraftFilter: BookshelfFilterCriteria;
  readonly hasSearchDraftEdits: boolean;
  readonly warpHighlightSeriesId: string | null;
  readonly pendingWarpScroll: PendingWarpScrollRequest | null;
  readonly saveScrollY: (scrollY: number) => void;
  readonly clearScrollY: () => void;
  readonly enterWing: (
    rootFolderId: string,
    nextAppliedFilter?: BookshelfFilterCriteria,
  ) => void;
  readonly enterAllFiltered: (
    criteria: BookshelfFilterCriteria,
    returnToEntranceOnClear: boolean,
  ) => void;
  readonly returnToEntrance: () => void;
  readonly selectL1Stack: (stackId: LibraryL1StackId) => void;
  readonly diveIntoL2Stack: (
    parentStackId: LibraryL1StackId,
    l2StackId: string,
  ) => void;
  readonly riseToL1Stack: () => void;
  readonly selectL2Stack: (l2StackId: string) => void;
  readonly saveShelfScrollTop: (shelfKey: string, scrollTop: number) => void;
  readonly clearShelfScrollTop: (shelfKey: string) => void;
  readonly reconcileWingNavigation: (next: WingStackNavigationTarget) => void;
  readonly warpToShelf: (target: WarpToShelfTarget) => void;
  readonly consumePendingWarpScroll: (nonce: number) => void;
  readonly clearWarpHighlight: () => void;
  readonly setSortOrder: (sortOrder: BookshelfSortOrder) => void;
  readonly setSelectedCollectionId: (collectionId: string | null) => void;
  readonly saveSeriesDetailScroll: (seriesId: string, scrollY: number) => void;
  readonly clearSeriesDetailScroll: () => void;
  readonly setSeriesVolumeDisplayMode: (mode: SeriesVolumeDisplayMode) => void;
  readonly setAppliedFilter: (filter: BookshelfFilterCriteria) => void;
  readonly clearAppliedFilter: () => void;
  readonly setSearchDraftFilter: (
    filter: BookshelfFilterCriteria,
    options?: SetSearchDraftFilterOptions,
  ) => void;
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

const CLEARED_WARP_STATE = {
  warpHighlightSeriesId: null,
  pendingWarpScroll: null,
} as const;

let warpScrollNonceCounter = 0;

export const useBookshelfUiStateStore = create<BookshelfUiState>((set) => ({
  viewMode: INITIAL_BOOKSHELF_VIEW_MODE,
  wingNavigation: INITIAL_WING_LIBRARY_NAVIGATION,
  entranceScrollY: 0,
  wingScrollY: 0,
  scrollY: 0,
  sortOrder: "lastReadDesc",
  selectedCollectionId: null,
  seriesDetailScroll: null,
  seriesVolumeDisplayMode: "shelf",
  appliedFilter: EMPTY_BOOKSHELF_FILTER_CRITERIA,
  searchDraftFilter: EMPTY_BOOKSHELF_FILTER_CRITERIA,
  hasSearchDraftEdits: false,
  ...CLEARED_WARP_STATE,
  saveScrollY: (scrollY: number) => {
    const normalized = normalizeScrollY(scrollY);
    set((state) =>
      state.viewMode.kind === "entrance"
        ? { scrollY: normalized, entranceScrollY: normalized }
        : { scrollY: normalized, wingScrollY: normalized },
    );
  },
  clearScrollY: () => {
    set((state) =>
      state.viewMode.kind === "entrance"
        ? { scrollY: 0, entranceScrollY: 0 }
        : { scrollY: 0, wingScrollY: 0 },
    );
  },
  enterWing: (
    rootFolderId: string,
    nextAppliedFilter: BookshelfFilterCriteria = EMPTY_BOOKSHELF_FILTER_CRITERIA,
  ) => {
    const trimmedRootId = rootFolderId.trim();
    if (trimmedRootId.length === 0) {
      return;
    }
    set({
      viewMode: { kind: "wing", rootFolderId: trimmedRootId },
      wingNavigation: INITIAL_WING_LIBRARY_NAVIGATION,
      wingScrollY: 0,
      scrollY: 0,
      appliedFilter: {
        ...cloneFilterCriteria(nextAppliedFilter),
        rootFolderId: null,
      },
      searchDraftFilter: {
        ...cloneFilterCriteria(nextAppliedFilter),
        rootFolderId: trimmedRootId,
      },
      hasSearchDraftEdits: false,
      ...CLEARED_WARP_STATE,
    });
  },
  enterAllFiltered: (
    criteria: BookshelfFilterCriteria,
    returnToEntranceOnClear: boolean,
  ) => {
    set({
      viewMode: { kind: "all-filtered", returnToEntranceOnClear },
      wingScrollY: 0,
      scrollY: 0,
      appliedFilter: {
        ...cloneFilterCriteria(criteria),
        rootFolderId: null,
      },
      searchDraftFilter: {
        ...cloneFilterCriteria(criteria),
        rootFolderId: null,
      },
      hasSearchDraftEdits: false,
      ...CLEARED_WARP_STATE,
    });
  },
  returnToEntrance: () => {
    set((state) => ({
      viewMode: INITIAL_BOOKSHELF_VIEW_MODE,
      wingNavigation: INITIAL_WING_LIBRARY_NAVIGATION,
      wingScrollY: 0,
      scrollY: state.entranceScrollY,
      appliedFilter: EMPTY_BOOKSHELF_FILTER_CRITERIA,
      searchDraftFilter: EMPTY_BOOKSHELF_FILTER_CRITERIA,
      hasSearchDraftEdits: false,
      ...CLEARED_WARP_STATE,
    }));
  },
  selectL1Stack: (stackId: LibraryL1StackId) => {
    set((state) => ({
      wingNavigation: {
        ...state.wingNavigation,
        activeL1StackId: stackId,
        activeL2ParentStackId: null,
        activeL2StackId: null,
      },
      ...CLEARED_WARP_STATE,
    }));
  },
  diveIntoL2Stack: (parentStackId: LibraryL1StackId, l2StackId: string) => {
    const trimmedId = l2StackId.trim();
    if (trimmedId.length === 0) {
      return;
    }
    set((state) => ({
      wingNavigation: {
        ...state.wingNavigation,
        activeL1StackId: parentStackId,
        activeL2ParentStackId: parentStackId,
        activeL2StackId: trimmedId,
      },
      ...CLEARED_WARP_STATE,
    }));
  },
  riseToL1Stack: () => {
    set((state) => ({
      wingNavigation: {
        ...state.wingNavigation,
        activeL1StackId:
          state.wingNavigation.activeL2ParentStackId ??
          state.wingNavigation.activeL1StackId,
        activeL2ParentStackId: null,
        activeL2StackId: null,
      },
      ...CLEARED_WARP_STATE,
    }));
  },
  selectL2Stack: (l2StackId: string) => {
    const trimmedId = l2StackId.trim();
    if (trimmedId.length === 0) {
      return;
    }
    set((state) => {
      if (state.wingNavigation.activeL2ParentStackId === null) {
        return state;
      }
      return {
        wingNavigation: {
          ...state.wingNavigation,
          activeL2StackId: trimmedId,
        },
        ...CLEARED_WARP_STATE,
      };
    });
  },
  saveShelfScrollTop: (shelfKey: string, scrollTop: number) => {
    const trimmedKey = shelfKey.trim();
    if (trimmedKey.length === 0) {
      return;
    }
    const normalized = normalizeScrollY(scrollTop);
    set((state) => ({
      wingNavigation: {
        ...state.wingNavigation,
        shelfScrollPositions: {
          ...state.wingNavigation.shelfScrollPositions,
          [trimmedKey]: normalized,
        },
      },
    }));
  },
  clearShelfScrollTop: (shelfKey: string) => {
    const trimmedKey = shelfKey.trim();
    if (trimmedKey.length === 0) {
      return;
    }
    set((state) => {
      if (!(trimmedKey in state.wingNavigation.shelfScrollPositions)) {
        return state;
      }
      const nextPositions: Record<string, number> = {
        ...state.wingNavigation.shelfScrollPositions,
      };
      delete nextPositions[trimmedKey];
      return {
        wingNavigation: {
          ...state.wingNavigation,
          shelfScrollPositions: nextPositions,
        },
      };
    });
  },
  reconcileWingNavigation: (next: WingStackNavigationTarget) => {
    set((state) => {
      const current = state.wingNavigation;
      if (
        current.activeL1StackId === next.activeL1StackId &&
        current.activeL2ParentStackId === next.activeL2ParentStackId &&
        current.activeL2StackId === next.activeL2StackId
      ) {
        return state;
      }
      return {
        wingNavigation: {
          ...current,
          activeL1StackId: next.activeL1StackId,
          activeL2ParentStackId: next.activeL2ParentStackId,
          activeL2StackId: next.activeL2StackId,
        },
        ...CLEARED_WARP_STATE,
      };
    });
  },
  warpToShelf: (target: WarpToShelfTarget) => {
    const trimmedRootId = target.rootFolderId.trim();
    const trimmedL2StackId = target.l2StackId.trim();
    const trimmedSeriesId = target.seriesId.trim();
    if (
      trimmedRootId.length === 0 ||
      trimmedL2StackId.length === 0 ||
      trimmedSeriesId.length === 0
    ) {
      return;
    }
    const shelfKey = formatShelfScrollKey(
      2,
      trimmedL2StackId,
      target.l1StackId,
    );
    set((state) => {
      const isSameWing =
        state.viewMode.kind === "wing" &&
        state.viewMode.rootFolderId === trimmedRootId;
      let nextShelfScrollPositions: Readonly<Record<string, number>> = {};
      if (isSameWing) {
        const copied: Record<string, number> = {
          ...state.wingNavigation.shelfScrollPositions,
        };
        delete copied[shelfKey];
        nextShelfScrollPositions = copied;
      }
      warpScrollNonceCounter += 1;
      return {
        viewMode: { kind: "wing", rootFolderId: trimmedRootId },
        wingNavigation: {
          activeL1StackId: target.l1StackId,
          activeL2ParentStackId: target.l1StackId,
          activeL2StackId: trimmedL2StackId,
          shelfScrollPositions: nextShelfScrollPositions,
        },
        wingScrollY: 0,
        scrollY: 0,
        appliedFilter: EMPTY_BOOKSHELF_FILTER_CRITERIA,
        searchDraftFilter: {
          ...EMPTY_BOOKSHELF_FILTER_CRITERIA,
          rootFolderId: trimmedRootId,
        },
        hasSearchDraftEdits: false,
        warpHighlightSeriesId: trimmedSeriesId,
        pendingWarpScroll: {
          shelfKey,
          seriesId: trimmedSeriesId,
          nonce: warpScrollNonceCounter,
        },
      };
    });
  },
  consumePendingWarpScroll: (nonce: number) => {
    set((state) => {
      if (
        state.pendingWarpScroll === null ||
        state.pendingWarpScroll.nonce !== nonce
      ) {
        return state;
      }
      return { pendingWarpScroll: null };
    });
  },
  clearWarpHighlight: () => {
    set({ ...CLEARED_WARP_STATE });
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
  setSeriesVolumeDisplayMode: (mode: SeriesVolumeDisplayMode) => {
    set({ seriesVolumeDisplayMode: mode });
  },
  setAppliedFilter: (filter: BookshelfFilterCriteria) => {
    set({ appliedFilter: cloneFilterCriteria(filter) });
  },
  clearAppliedFilter: () => {
    set({ appliedFilter: EMPTY_BOOKSHELF_FILTER_CRITERIA });
  },
  setSearchDraftFilter: (
    filter: BookshelfFilterCriteria,
    options?: SetSearchDraftFilterOptions,
  ) => {
    set({
      searchDraftFilter: cloneFilterCriteria(filter),
      hasSearchDraftEdits: options?.markEdited !== false,
    });
  },
  resetSearchFilters: () => {
    set({
      appliedFilter: EMPTY_BOOKSHELF_FILTER_CRITERIA,
      searchDraftFilter: EMPTY_BOOKSHELF_FILTER_CRITERIA,
      hasSearchDraftEdits: false,
    });
  },
}));

export function resetBookshelfUiState(): void {
  warpScrollNonceCounter = 0;
  useBookshelfUiStateStore.setState({
    viewMode: INITIAL_BOOKSHELF_VIEW_MODE,
    wingNavigation: INITIAL_WING_LIBRARY_NAVIGATION,
    entranceScrollY: 0,
    wingScrollY: 0,
    scrollY: 0,
    sortOrder: "lastReadDesc",
    selectedCollectionId: null,
    seriesDetailScroll: null,
    seriesVolumeDisplayMode: "shelf",
    appliedFilter: EMPTY_BOOKSHELF_FILTER_CRITERIA,
    searchDraftFilter: EMPTY_BOOKSHELF_FILTER_CRITERIA,
    hasSearchDraftEdits: false,
    ...CLEARED_WARP_STATE,
  });
}
