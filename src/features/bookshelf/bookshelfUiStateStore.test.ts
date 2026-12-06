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

  it("初期状態ではviewMode='entrance'・scrollY/entranceScrollY/wingScrollY=0・sortOrder='lastReadDesc'・selectedCollectionId=null・seriesDetailScroll=null・検索フィルタ空・hasSearchDraftEdits=falseであること", () => {
    const state = useBookshelfUiStateStore.getState();
    expect(state.viewMode).toEqual({ kind: "entrance" });
    expect(state.entranceScrollY).toBe(0);
    expect(state.wingScrollY).toBe(0);
    expect(state.scrollY).toBe(0);
    expect(state.sortOrder).toBe("lastReadDesc");
    expect(state.selectedCollectionId).toBeNull();
    expect(state.seriesDetailScroll).toBeNull();
    expect(state.appliedFilter).toEqual(EMPTY_BOOKSHELF_FILTER_CRITERIA);
    expect(state.searchDraftFilter).toEqual(EMPTY_BOOKSHELF_FILTER_CRITERIA);
    expect(state.hasSearchDraftEdits).toBe(false);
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

  it("enterWing・enterAllFiltered・returnToEntranceがviewMode・フィルタ正規化・hasSearchDraftEdits・スクロール分離を正しく管理すること (AC-BS-22, AC-BS-24, AC-BS-25)", () => {
    const { result } = renderHook(() => useBookshelfUiStateStore());

    // L0 エントランスでのスクロール保存は entranceScrollY と scrollY を更新
    act(() => {
      result.current.saveScrollY(280);
    });
    expect(result.current.entranceScrollY).toBe(280);
    expect(result.current.wingScrollY).toBe(0);
    expect(result.current.scrollY).toBe(280);

    // 空白のみの rootFolderId で enterWing を呼んでも no-op であること
    act(() => {
      result.current.enterWing("   ");
    });
    expect(result.current.viewMode).toEqual({ kind: "entrance" });
    expect(result.current.entranceScrollY).toBe(280);

    // ゲートカード選択入館（第2引数省略）: トリム済み rootFolderId で入館し appliedFilter は空、searchDraftFilter は現在館スコープ、entranceScrollY は保持
    act(() => {
      result.current.setSearchDraftFilter({
        query: "下書き",
        rootFolderId: null,
        readStatus: "all",
        tags: [],
      });
    });
    expect(result.current.hasSearchDraftEdits).toBe(true);

    act(() => {
      result.current.enterWing("  root-manga  ");
    });
    expect(result.current.viewMode).toEqual({
      kind: "wing",
      rootFolderId: "root-manga",
    });
    expect(result.current.entranceScrollY).toBe(280);
    expect(result.current.wingScrollY).toBe(0);
    expect(result.current.scrollY).toBe(0);
    expect(result.current.appliedFilter).toEqual(
      EMPTY_BOOKSHELF_FILTER_CRITERIA,
    );
    expect(result.current.searchDraftFilter).toEqual({
      ...EMPTY_BOOKSHELF_FILTER_CRITERIA,
      rootFolderId: "root-manga",
    });
    expect(result.current.hasSearchDraftEdits).toBe(false);

    // 館内でのスクロール保存・クリアは wingScrollY と scrollY のみを更新し entranceScrollY を維持
    act(() => {
      result.current.saveScrollY(640);
    });
    expect(result.current.entranceScrollY).toBe(280);
    expect(result.current.wingScrollY).toBe(640);
    expect(result.current.scrollY).toBe(640);

    act(() => {
      result.current.clearScrollY();
    });
    expect(result.current.entranceScrollY).toBe(280);
    expect(result.current.wingScrollY).toBe(0);
    expect(result.current.scrollY).toBe(0);

    // 検索モーダルから特定館＋条件付き入館: appliedFilter は rootFolderId=null へ正規化、searchDraftFilter は入館先 rootFolderId を保持
    const wingTags = ["ファンタジー"];
    act(() => {
      result.current.saveScrollY(420);
      result.current.enterWing("root-novel", {
        query: "魔法",
        rootFolderId: "root-novel",
        readStatus: "reading",
        tags: wingTags,
      });
    });
    wingTags.push("外部変更");
    expect(result.current.viewMode).toEqual({
      kind: "wing",
      rootFolderId: "root-novel",
    });
    expect(result.current.wingScrollY).toBe(0);
    expect(result.current.appliedFilter).toEqual({
      query: "魔法",
      rootFolderId: null,
      readStatus: "reading",
      tags: ["ファンタジー"],
    });
    expect(result.current.searchDraftFilter).toEqual({
      query: "魔法",
      rootFolderId: "root-novel",
      readStatus: "reading",
      tags: ["ファンタジー"],
    });
    expect(result.current.hasSearchDraftEdits).toBe(false);

    // enterAllFiltered: rootFolderId を null へ正規化し returnToEntranceOnClear を保持、wingScrollY を 0 へリセット
    const allTags = ["SF"];
    act(() => {
      result.current.saveScrollY(310);
      result.current.enterAllFiltered(
        {
          query: "宇宙",
          rootFolderId: "root-novel",
          readStatus: "unread",
          tags: allTags,
        },
        true,
      );
    });
    allTags.push("外部変更");
    expect(result.current.viewMode).toEqual({
      kind: "all-filtered",
      returnToEntranceOnClear: true,
    });
    expect(result.current.wingScrollY).toBe(0);
    expect(result.current.scrollY).toBe(0);
    expect(result.current.entranceScrollY).toBe(280);
    expect(result.current.appliedFilter).toEqual({
      query: "宇宙",
      rootFolderId: null,
      readStatus: "unread",
      tags: ["SF"],
    });
    expect(result.current.searchDraftFilter).toEqual({
      query: "宇宙",
      rootFolderId: null,
      readStatus: "unread",
      tags: ["SF"],
    });
    expect(result.current.hasSearchDraftEdits).toBe(false);

    // returnToEntrance: L0 へ復帰し wingScrollY=0・フィルタ全クリア・hasSearchDraftEdits=false、entranceScrollY は保持＆scrollY に復元
    act(() => {
      result.current.saveScrollY(500);
      result.current.setSearchDraftFilter({
        query: "編集中",
        rootFolderId: null,
        readStatus: "all",
        tags: [],
      });
    });
    expect(result.current.hasSearchDraftEdits).toBe(true);

    act(() => {
      result.current.returnToEntrance();
    });
    expect(result.current.viewMode).toEqual({ kind: "entrance" });
    expect(result.current.entranceScrollY).toBe(280);
    expect(result.current.wingScrollY).toBe(0);
    expect(result.current.scrollY).toBe(280);
    expect(result.current.appliedFilter).toEqual(
      EMPTY_BOOKSHELF_FILTER_CRITERIA,
    );
    expect(result.current.searchDraftFilter).toEqual(
      EMPTY_BOOKSHELF_FILTER_CRITERIA,
    );
    expect(result.current.hasSearchDraftEdits).toBe(false);

    // L0 で clearScrollY を呼ぶと entranceScrollY と scrollY が 0 になる
    act(() => {
      result.current.clearScrollY();
    });
    expect(result.current.entranceScrollY).toBe(0);
    expect(result.current.scrollY).toBe(0);

    // resetBookshelfUiState で viewMode・スクロール・hasSearchDraftEdits も初期化される
    act(() => {
      result.current.saveScrollY(150);
      result.current.enterWing("root-manga");
      result.current.saveScrollY(330);
      result.current.setSearchDraftFilter({
        query: "テスト",
        rootFolderId: "root-manga",
        readStatus: "all",
        tags: [],
      });
    });
    act(() => {
      resetBookshelfUiState();
    });
    expect(result.current.viewMode).toEqual({ kind: "entrance" });
    expect(result.current.entranceScrollY).toBe(0);
    expect(result.current.wingScrollY).toBe(0);
    expect(result.current.scrollY).toBe(0);
    expect(result.current.hasSearchDraftEdits).toBe(false);
  });

  it("setSearchDraftFilterのmarkEditedオプションとresetSearchFiltersがhasSearchDraftEditsを正しく制御すること (AC-BS-24)", () => {
    const { result } = renderHook(() => useBookshelfUiStateStore());

    // options 省略（デフォルト）では hasSearchDraftEdits = true
    act(() => {
      result.current.setSearchDraftFilter({
        query: "冒険",
        rootFolderId: null,
        readStatus: "all",
        tags: [],
      });
    });
    expect(result.current.hasSearchDraftEdits).toBe(true);

    // markEdited: false で初期同期すると hasSearchDraftEdits = false
    act(() => {
      result.current.setSearchDraftFilter(
        {
          query: "",
          rootFolderId: "root-manga",
          readStatus: "all",
          tags: [],
        },
        { markEdited: false },
      );
    });
    expect(result.current.hasSearchDraftEdits).toBe(false);
    expect(result.current.searchDraftFilter.rootFolderId).toBe("root-manga");

    // markEdited: true を明示すると hasSearchDraftEdits = true
    act(() => {
      result.current.setSearchDraftFilter(
        {
          query: "SF",
          rootFolderId: "root-manga",
          readStatus: "all",
          tags: [],
        },
        { markEdited: true },
      );
    });
    expect(result.current.hasSearchDraftEdits).toBe(true);

    // resetSearchFilters で hasSearchDraftEdits = false に戻る
    act(() => {
      result.current.resetSearchFilters();
    });
    expect(result.current.hasSearchDraftEdits).toBe(false);
  });

  it("wingNavigationのL1選択・L2ダイブ・L2切替・親L1浮上・棚別スクロール保存/削除・reconcile・リセット契約が正しく動作すること (AC-BS-29, AC-BS-30)", () => {
    const { result } = renderHook(() => useBookshelfUiStateStore());

    // 初期状態
    expect(result.current.wingNavigation).toEqual({
      activeL1StackId: "reading-desk",
      activeL2ParentStackId: null,
      activeL2StackId: null,
      shelfScrollPositions: {},
    });

    // L1 選択＆棚別スクロール保存（負数・非有限値は 0、空白キーは無視）
    act(() => {
      result.current.selectL1Stack("genre");
      result.current.saveShelfScrollTop("L1:genre", 240);
      result.current.saveShelfScrollTop("  L1:reading-desk  ", -50);
      result.current.saveShelfScrollTop("   ", 120);
    });
    expect(result.current.wingNavigation).toEqual({
      activeL1StackId: "genre",
      activeL2ParentStackId: null,
      activeL2StackId: null,
      shelfScrollPositions: {
        "L1:genre": 240,
        "L1:reading-desk": 0,
      },
    });

    // L1 滞在中の selectL2Stack は no-op
    act(() => {
      result.current.selectL2Stack("genre:ファンタジー");
    });
    expect(result.current.wingNavigation.activeL2StackId).toBeNull();

    // 空白のみ l2StackId の diveIntoL2Stack は no-op
    act(() => {
      result.current.diveIntoL2Stack("genre", "   ");
    });
    expect(result.current.wingNavigation.activeL2StackId).toBeNull();

    // L2 ダイブ＆L2 内切替＆L2 スクロール保存
    act(() => {
      result.current.diveIntoL2Stack("genre", "  genre:ファンタジー  ");
      result.current.saveShelfScrollTop("L2:genre:genre:ファンタジー", 520);
    });
    expect(result.current.wingNavigation).toEqual({
      activeL1StackId: "genre",
      activeL2ParentStackId: "genre",
      activeL2StackId: "genre:ファンタジー",
      shelfScrollPositions: {
        "L1:genre": 240,
        "L1:reading-desk": 0,
        "L2:genre:genre:ファンタジー": 520,
      },
    });

    // L2 内での空白 selectL2Stack は no-op、有効 ID で切替
    act(() => {
      result.current.selectL2Stack("   ");
    });
    expect(result.current.wingNavigation.activeL2StackId).toBe(
      "genre:ファンタジー",
    );
    act(() => {
      result.current.selectL2Stack("  genre:冒険  ");
    });
    expect(result.current.wingNavigation.activeL2StackId).toBe("genre:冒険");

    // clearShelfScrollTop（未存在・空白キーは no-op、存在キーのみ削除）
    const prevScrollRef = result.current.wingNavigation.shelfScrollPositions;
    act(() => {
      result.current.clearShelfScrollTop("   ");
      result.current.clearShelfScrollTop("L1:not-found");
    });
    expect(result.current.wingNavigation.shelfScrollPositions).toBe(
      prevScrollRef,
    );
    act(() => {
      result.current.clearShelfScrollTop("  L1:reading-desk  ");
    });
    expect(result.current.wingNavigation.shelfScrollPositions).toEqual({
      "L1:genre": 240,
      "L2:genre:genre:ファンタジー": 520,
    });

    // riseToL1Stack で親 L1 へ浮上（shelfScrollPositions は保持）
    act(() => {
      result.current.riseToL1Stack();
    });
    expect(result.current.wingNavigation).toEqual({
      activeL1StackId: "genre",
      activeL2ParentStackId: null,
      activeL2StackId: null,
      shelfScrollPositions: {
        "L1:genre": 240,
        "L2:genre:genre:ファンタジー": 520,
      },
    });

    // L1 滞在中の riseToL1Stack は現在 L1 を維持
    act(() => {
      result.current.riseToL1Stack();
    });
    expect(result.current.wingNavigation.activeL1StackId).toBe("genre");

    // reconcileWingNavigation: 同一状態は参照維持 no-op、差分あり時は shelfScrollPositions を保持して更新
    const prevNavRef = result.current.wingNavigation;
    act(() => {
      result.current.reconcileWingNavigation({
        activeL1StackId: "genre",
        activeL2ParentStackId: null,
        activeL2StackId: null,
      });
    });
    expect(result.current.wingNavigation).toBe(prevNavRef);

    act(() => {
      result.current.reconcileWingNavigation({
        activeL1StackId: "reading-desk",
        activeL2ParentStackId: null,
        activeL2StackId: null,
      });
    });
    expect(result.current.wingNavigation).toEqual({
      activeL1StackId: "reading-desk",
      activeL2ParentStackId: null,
      activeL2StackId: null,
      shelfScrollPositions: {
        "L1:genre": 240,
        "L2:genre:genre:ファンタジー": 520,
      },
    });

    // enterWing 実行時は毎回 wingNavigation を初期値（閲覧デスク・スクロール空）へリセット
    act(() => {
      result.current.diveIntoL2Stack("my-shelves", "collection:col-1");
      result.current.saveShelfScrollTop("L2:my-shelves:collection:col-1", 300);
      result.current.enterWing("root-manga");
    });
    expect(result.current.wingNavigation).toEqual({
      activeL1StackId: "reading-desk",
      activeL2ParentStackId: null,
      activeL2StackId: null,
      shelfScrollPositions: {},
    });

    // returnToEntrance 実行時も wingNavigation を初期値へリセット
    act(() => {
      result.current.diveIntoL2Stack("title-kana", "kana:a");
      result.current.saveShelfScrollTop("L2:title-kana:kana:a", 180);
      result.current.returnToEntrance();
    });
    expect(result.current.wingNavigation).toEqual({
      activeL1StackId: "reading-desk",
      activeL2ParentStackId: null,
      activeL2StackId: null,
      shelfScrollPositions: {},
    });

    // resetBookshelfUiState でも wingNavigation を初期値へリセット
    act(() => {
      result.current.selectL1Stack("label");
      result.current.saveShelfScrollTop("L1:label", 90);
      resetBookshelfUiState();
    });
    expect(result.current.wingNavigation).toEqual({
      activeL1StackId: "reading-desk",
      activeL2ParentStackId: null,
      activeL2StackId: null,
      shelfScrollPositions: {},
    });
  });

  it("warpToShelf・consumePendingWarpScroll・clearWarpHighlightおよび既存アクション連携でのハイライト自動クリアが正しく動作すること (AC-BS-34)", () => {
    const { result } = renderHook(() => useBookshelfUiStateStore());

    // 初期状態
    expect(result.current.warpHighlightSeriesId).toBeNull();
    expect(result.current.pendingWarpScroll).toBeNull();

    // 空文字・空白入力の warpToShelf は安全に無視
    act(() => {
      result.current.warpToShelf({
        rootFolderId: "   ",
        l1StackId: "genre",
        l2StackId: "genre:ファンタジー",
        seriesId: "series-1",
      });
      result.current.warpToShelf({
        rootFolderId: "root-manga",
        l1StackId: "genre",
        l2StackId: "  ",
        seriesId: "series-1",
      });
      result.current.warpToShelf({
        rootFolderId: "root-manga",
        l1StackId: "genre",
        l2StackId: "genre:ファンタジー",
        seriesId: "  ",
      });
    });
    expect(result.current.viewMode).toEqual({ kind: "entrance" });
    expect(result.current.warpHighlightSeriesId).toBeNull();
    expect(result.current.pendingWarpScroll).toBeNull();

    // L0 エントランスからワープ: entranceScrollY 保持、wing へ遷移、appliedFilter クリア、searchDraftFilter を対象館スコープ化
    act(() => {
      result.current.saveScrollY(340);
      result.current.setAppliedFilter({
        query: "フリーレン",
        rootFolderId: null,
        readStatus: "reading",
        tags: ["ファンタジー"],
      });
      result.current.setSearchDraftFilter({
        query: "フリーレン",
        rootFolderId: null,
        readStatus: "reading",
        tags: ["ファンタジー"],
      });
      result.current.warpToShelf({
        rootFolderId: "  root-manga  ",
        l1StackId: "genre",
        l2StackId: "  genre:ファンタジー  ",
        seriesId: "  series-1  ",
      });
    });

    expect(result.current.viewMode).toEqual({
      kind: "wing",
      rootFolderId: "root-manga",
    });
    expect(result.current.entranceScrollY).toBe(340);
    expect(result.current.wingScrollY).toBe(0);
    expect(result.current.scrollY).toBe(0);
    expect(result.current.appliedFilter).toEqual(
      EMPTY_BOOKSHELF_FILTER_CRITERIA,
    );
    expect(result.current.searchDraftFilter).toEqual({
      ...EMPTY_BOOKSHELF_FILTER_CRITERIA,
      rootFolderId: "root-manga",
    });
    expect(result.current.hasSearchDraftEdits).toBe(false);
    expect(result.current.wingNavigation).toEqual({
      activeL1StackId: "genre",
      activeL2ParentStackId: "genre",
      activeL2StackId: "genre:ファンタジー",
      shelfScrollPositions: {},
    });
    expect(result.current.warpHighlightSeriesId).toBe("series-1");
    expect(result.current.pendingWarpScroll).toEqual({
      shelfKey: "L2:genre:genre:ファンタジー",
      seriesId: "series-1",
      nonce: 1,
    });

    // consumePendingWarpScroll: 不一致 nonce は無視、一致 nonce のみ pendingWarpScroll を null へ（ハイライトは維持）
    act(() => {
      result.current.consumePendingWarpScroll(999);
    });
    expect(result.current.pendingWarpScroll).toEqual({
      shelfKey: "L2:genre:genre:ファンタジー",
      seriesId: "series-1",
      nonce: 1,
    });

    act(() => {
      result.current.consumePendingWarpScroll(1);
    });
    expect(result.current.pendingWarpScroll).toBeNull();
    expect(result.current.warpHighlightSeriesId).toBe("series-1");

    // すでに null の状態で consumePendingWarpScroll を呼んでも no-op
    act(() => {
      result.current.consumePendingWarpScroll(1);
    });
    expect(result.current.pendingWarpScroll).toBeNull();

    // 同館内ワープ: 対象 shelfKey の旧保存スクロールのみクリアし他棚のスクロールは保持、nonce は単調増加
    act(() => {
      result.current.saveShelfScrollTop("L1:reading-desk", 480);
      result.current.saveShelfScrollTop("L2:title-kana:kana:ta", 920);
      result.current.warpToShelf({
        rootFolderId: "root-manga",
        l1StackId: "title-kana",
        l2StackId: "kana:ta",
        seriesId: "series-2",
      });
    });
    expect(result.current.wingNavigation).toEqual({
      activeL1StackId: "title-kana",
      activeL2ParentStackId: "title-kana",
      activeL2StackId: "kana:ta",
      shelfScrollPositions: {
        "L1:reading-desk": 480,
      },
    });
    expect(result.current.warpHighlightSeriesId).toBe("series-2");
    expect(result.current.pendingWarpScroll).toEqual({
      shelfKey: "L2:title-kana:kana:ta",
      seriesId: "series-2",
      nonce: 2,
    });

    // 別館移動ワープ: shelfScrollPositions を初期化
    act(() => {
      result.current.warpToShelf({
        rootFolderId: "root-novel",
        l1StackId: "genre",
        l2StackId: "genre:SF",
        seriesId: "series-3",
      });
    });
    expect(result.current.viewMode).toEqual({
      kind: "wing",
      rootFolderId: "root-novel",
    });
    expect(result.current.wingNavigation).toEqual({
      activeL1StackId: "genre",
      activeL2ParentStackId: "genre",
      activeL2StackId: "genre:SF",
      shelfScrollPositions: {},
    });
    expect(result.current.pendingWarpScroll?.nonce).toBe(3);

    // clearWarpHighlight: 双方クリア
    act(() => {
      result.current.clearWarpHighlight();
    });
    expect(result.current.warpHighlightSeriesId).toBeNull();
    expect(result.current.pendingWarpScroll).toBeNull();

    // 既存アクションでの自動クリア検証
    const triggerWarp = () => {
      act(() => {
        result.current.warpToShelf({
          rootFolderId: "root-manga",
          l1StackId: "genre",
          l2StackId: "genre:ファンタジー",
          seriesId: "series-9",
        });
      });
      expect(result.current.warpHighlightSeriesId).toBe("series-9");
      expect(result.current.pendingWarpScroll).not.toBeNull();
    };

    // 1. enterWing
    triggerWarp();
    act(() => {
      result.current.enterWing("root-novel");
    });
    expect(result.current.warpHighlightSeriesId).toBeNull();
    expect(result.current.pendingWarpScroll).toBeNull();

    // 2. enterAllFiltered
    triggerWarp();
    act(() => {
      result.current.enterAllFiltered(EMPTY_BOOKSHELF_FILTER_CRITERIA, false);
    });
    expect(result.current.warpHighlightSeriesId).toBeNull();
    expect(result.current.pendingWarpScroll).toBeNull();

    // 3. returnToEntrance
    triggerWarp();
    act(() => {
      result.current.returnToEntrance();
    });
    expect(result.current.warpHighlightSeriesId).toBeNull();
    expect(result.current.pendingWarpScroll).toBeNull();

    // 4. selectL1Stack
    triggerWarp();
    act(() => {
      result.current.selectL1Stack("reading-desk");
    });
    expect(result.current.warpHighlightSeriesId).toBeNull();
    expect(result.current.pendingWarpScroll).toBeNull();

    // 5. diveIntoL2Stack
    triggerWarp();
    act(() => {
      result.current.diveIntoL2Stack("title-kana", "kana:a");
    });
    expect(result.current.warpHighlightSeriesId).toBeNull();
    expect(result.current.pendingWarpScroll).toBeNull();

    // 6. riseToL1Stack
    triggerWarp();
    act(() => {
      result.current.riseToL1Stack();
    });
    expect(result.current.warpHighlightSeriesId).toBeNull();
    expect(result.current.pendingWarpScroll).toBeNull();

    // 7. selectL2Stack
    triggerWarp();
    act(() => {
      result.current.selectL2Stack("genre:冒険");
    });
    expect(result.current.warpHighlightSeriesId).toBeNull();
    expect(result.current.pendingWarpScroll).toBeNull();

    // 8. reconcileWingNavigation: 同一状態（no-op）ではハイライト維持、遷移発生時のみクリア
    triggerWarp();
    act(() => {
      result.current.reconcileWingNavigation({
        activeL1StackId: "genre",
        activeL2ParentStackId: "genre",
        activeL2StackId: "genre:ファンタジー",
      });
    });
    expect(result.current.warpHighlightSeriesId).toBe("series-9");
    expect(result.current.pendingWarpScroll).not.toBeNull();

    act(() => {
      result.current.reconcileWingNavigation({
        activeL1StackId: "reading-desk",
        activeL2ParentStackId: null,
        activeL2StackId: null,
      });
    });
    expect(result.current.warpHighlightSeriesId).toBeNull();
    expect(result.current.pendingWarpScroll).toBeNull();

    // 9. resetBookshelfUiState
    triggerWarp();
    act(() => {
      resetBookshelfUiState();
    });
    expect(result.current.warpHighlightSeriesId).toBeNull();
    expect(result.current.pendingWarpScroll).toBeNull();
  });

  it("seriesVolumeDisplayModeの初期値が'shelf'であり、setSeriesVolumeDisplayModeで切替できresetBookshelfUiStateで'shelf'へ初期化されること (AC-SD-15)", () => {
    const { result } = renderHook(() => useBookshelfUiStateStore());

    expect(result.current.seriesVolumeDisplayMode).toBe("shelf");

    act(() => {
      result.current.setSeriesVolumeDisplayMode("list");
    });
    expect(result.current.seriesVolumeDisplayMode).toBe("list");

    act(() => {
      result.current.setSeriesVolumeDisplayMode("shelf");
    });
    expect(result.current.seriesVolumeDisplayMode).toBe("shelf");

    act(() => {
      result.current.setSeriesVolumeDisplayMode("list");
    });
    expect(result.current.seriesVolumeDisplayMode).toBe("list");

    act(() => {
      resetBookshelfUiState();
    });
    expect(result.current.seriesVolumeDisplayMode).toBe("shelf");
  });
});
