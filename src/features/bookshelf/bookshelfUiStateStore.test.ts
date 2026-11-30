import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import {
  EMPTY_BOOKSHELF_FILTER_CRITERIA,
  type BookshelfFilterCriteria,
} from "../../shared/bookshelf/bookshelfSearchEngine";
import {
  resetBookshelfUiState,
  useBookshelfUiStateStore,
} from "./bookshelfUiStateStore";

describe("bookshelfUiStateStore", () => {
  beforeEach(() => {
    resetBookshelfUiState();
  });

  it("初期状態ではscrollY=0・sortOrder='lastReadDesc'・selectedCollectionId=null・seriesDetailScroll=null・検索フィルタ空であること", () => {
    const state = useBookshelfUiStateStore.getState();
    expect(state.scrollY).toBe(0);
    expect(state.sortOrder).toBe("lastReadDesc");
    expect(state.selectedCollectionId).toBeNull();
    expect(state.seriesDetailScroll).toBeNull();
    expect(state.appliedFilter).toEqual(EMPTY_BOOKSHELF_FILTER_CRITERIA);
    expect(state.searchDraftFilter).toEqual(EMPTY_BOOKSHELF_FILTER_CRITERIA);
  });

  it("saveScrollYで正のスクロール位置を保存・更新し、非正数や非有限値は0へ正規化すること (TR-03, TR-09)", () => {
    const { result } = renderHook(() => useBookshelfUiStateStore());
    expect(result.current.scrollY).toBe(0);

    act(() => {
      result.current.saveScrollY(240);
    });
    expect(result.current.scrollY).toBe(240);

    act(() => {
      result.current.saveScrollY(128.5);
    });
    expect(result.current.scrollY).toBe(128.5);

    act(() => {
      result.current.saveScrollY(-10);
    });
    expect(result.current.scrollY).toBe(0);

    act(() => {
      result.current.saveScrollY(Number.NaN);
    });
    expect(result.current.scrollY).toBe(0);

    act(() => {
      result.current.saveScrollY(Number.POSITIVE_INFINITY);
    });
    expect(result.current.scrollY).toBe(0);
  });

  it("setSortOrder・saveSeriesDetailScroll・clearSeriesDetailScroll・resetBookshelfUiStateが正しく動作すること (AC-BS-10, AC-SD-03)", () => {
    const { result } = renderHook(() => useBookshelfUiStateStore());

    act(() => {
      result.current.setSortOrder("titleAsc");
    });
    expect(result.current.sortOrder).toBe("titleAsc");

    act(() => {
      result.current.saveSeriesDetailScroll("series-1", 420);
    });
    expect(result.current.seriesDetailScroll).toEqual({
      seriesId: "series-1",
      scrollY: 420,
    });

    // 非正の scrollY は 0 へ正規化、空白のみ seriesId は null へ正規化
    act(() => {
      result.current.saveSeriesDetailScroll("series-2", -30);
    });
    expect(result.current.seriesDetailScroll).toEqual({
      seriesId: "series-2",
      scrollY: 0,
    });

    act(() => {
      result.current.saveSeriesDetailScroll("   ", 200);
    });
    expect(result.current.seriesDetailScroll).toBeNull();

    act(() => {
      result.current.saveSeriesDetailScroll("series-3", 180);
    });
    act(() => {
      result.current.clearSeriesDetailScroll();
    });
    expect(result.current.seriesDetailScroll).toBeNull();

    // clearScrollY / resetBookshelfUiState
    act(() => {
      result.current.saveScrollY(360);
      result.current.setSortOrder("volumeCountDesc");
      result.current.saveSeriesDetailScroll("series-4", 510);
    });

    act(() => {
      result.current.clearScrollY();
    });
    expect(result.current.scrollY).toBe(0);
    expect(result.current.sortOrder).toBe("volumeCountDesc");

    act(() => {
      result.current.saveScrollY(480);
    });
    act(() => {
      resetBookshelfUiState();
    });
    expect(result.current.scrollY).toBe(0);
    expect(result.current.sortOrder).toBe("lastReadDesc");
    expect(result.current.seriesDetailScroll).toBeNull();
  });

  it("setAppliedFilter・clearAppliedFilter・setSearchDraftFilter・resetSearchFiltersおよびresetBookshelfUiStateが検索フィルタ状態を管理すること (AC-BS-10, AC-BS-15)", () => {
    const { result } = renderHook(() => useBookshelfUiStateStore());
    const mutableTags = ["ファンタジー", "冒険"];
    const applied: BookshelfFilterCriteria = {
      query: "フリーレン",
      rootFolderId: "root-1",
      readStatus: "reading",
      tags: mutableTags,
    };
    const draft: BookshelfFilterCriteria = {
      query: "ダンジョン",
      rootFolderId: "root-2",
      readStatus: "unread",
      tags: ["グルメ"],
    };

    act(() => {
      result.current.setAppliedFilter(applied);
      result.current.setSearchDraftFilter(draft);
    });

    // 呼び出し元の配列を破壊してもストア状態へ影響しないこと
    mutableTags.push("外部変更");
    expect(result.current.appliedFilter).toEqual({
      query: "フリーレン",
      rootFolderId: "root-1",
      readStatus: "reading",
      tags: ["ファンタジー", "冒険"],
    });
    expect(result.current.searchDraftFilter).toEqual(draft);

    // clearAppliedFilter は appliedFilter のみ初期化し searchDraftFilter を維持
    act(() => {
      result.current.clearAppliedFilter();
    });
    expect(result.current.appliedFilter).toEqual(
      EMPTY_BOOKSHELF_FILTER_CRITERIA,
    );
    expect(result.current.searchDraftFilter).toEqual(draft);

    // resetSearchFilters は双方を初期化
    act(() => {
      result.current.setAppliedFilter(applied);
    });
    act(() => {
      result.current.resetSearchFilters();
    });
    expect(result.current.appliedFilter).toEqual(
      EMPTY_BOOKSHELF_FILTER_CRITERIA,
    );
    expect(result.current.searchDraftFilter).toEqual(
      EMPTY_BOOKSHELF_FILTER_CRITERIA,
    );

    // resetBookshelfUiState でも双方を初期化
    act(() => {
      result.current.setAppliedFilter(applied);
      result.current.setSearchDraftFilter(draft);
    });
    act(() => {
      resetBookshelfUiState();
    });
    expect(result.current.appliedFilter).toEqual(
      EMPTY_BOOKSHELF_FILTER_CRITERIA,
    );
    expect(result.current.searchDraftFilter).toEqual(
      EMPTY_BOOKSHELF_FILTER_CRITERIA,
    );
  });

  it("setSelectedCollectionIdが選択コレクションIDをトリム保持・空白/null正規化しresetBookshelfUiStateで初期化すること (AC-BS-18, AC-BS-20)", () => {
    const { result } = renderHook(() => useBookshelfUiStateStore());

    act(() => {
      result.current.setSelectedCollectionId("  col-1  ");
    });
    expect(result.current.selectedCollectionId).toBe("col-1");

    act(() => {
      result.current.setSelectedCollectionId("   ");
    });
    expect(result.current.selectedCollectionId).toBeNull();

    act(() => {
      result.current.setSelectedCollectionId("col-2");
    });
    expect(result.current.selectedCollectionId).toBe("col-2");

    act(() => {
      result.current.setSelectedCollectionId(null);
    });
    expect(result.current.selectedCollectionId).toBeNull();

    act(() => {
      result.current.setSelectedCollectionId("col-3");
    });
    act(() => {
      resetBookshelfUiState();
    });
    expect(result.current.selectedCollectionId).toBeNull();
  });
});
