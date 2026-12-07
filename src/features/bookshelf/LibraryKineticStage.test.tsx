import { composeStories } from "@storybook/react";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  LibraryL1Stack,
  LibrarySubBayItem,
} from "../../shared/bookshelf/libraryStackModel";
import {
  BOOK_SHELF_FOOTER_HEIGHT_PX,
  COMPACT_LANDSCAPE_MEDIA_QUERY,
  computeBookShelfTierHeightPx,
  computeScrollTopForItemIndex,
} from "../../shared/bookshelf/virtualShelfMath";
import * as LibraryDirectoryBayListModule from "./LibraryDirectoryBayList";
import { LibraryKineticStage } from "./LibraryKineticStage";
import * as stories from "./LibraryKineticStage.stories";
import * as VirtualBookShelfTiersModule from "./VirtualBookShelfTiers";

const {
  L1ReadingDesk,
  L1GenreDirectory,
  L1MyShelvesDirectory,
  L2SubBayBooks,
  L2WarpHighlight,
  L2BrokenSmartCollectionEmpty,
  L2FilteredEmpty,
  L2EmptyCollection,
} = composeStories(stories);

function dispatchPointer(
  target: Node | Window | Document,
  type: "pointerdown" | "pointerup" | "pointercancel",
  init: {
    readonly pointerId: number;
    readonly clientX: number;
    readonly clientY: number;
    readonly button?: number;
  },
): void {
  const event = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX: init.clientX,
    clientY: init.clientY,
    button: init.button ?? 0,
  });
  Object.defineProperty(event, "pointerId", { value: init.pointerId });
  fireEvent(target, event);
}

function createScrollableTestStacks(): readonly LibraryL1Stack[] {
  const baseL1 = L1ReadingDesk.args.visibleStacks! as readonly LibraryL1Stack[];
  const baseBooksStack = baseL1[0]!;
  const baseDirStack = baseL1[1]!;
  if (baseBooksStack.kind !== "books" || baseDirStack.kind !== "directory") {
    throw new Error("Expected L1ReadingDesk fixture stacks");
  }
  const templateSeries = baseBooksStack.items[0]!;
  const templateSubBay = baseDirStack.children[0]!;
  return [
    {
      ...baseBooksStack,
      items: Array.from({ length: 24 }, (_, index) => ({
        ...templateSeries,
        seriesId: `scroll-s-${index}`,
        title: `スクロール作品 ${index}`,
      })),
    },
    {
      ...baseDirStack,
      children: Array.from({ length: 8 }, (_, index) => ({
        ...templateSubBay,
        id: `scroll-bay-${index}`,
        code: `A-${String(index + 1).padStart(2, "0")}`,
        title: `スクロール小書架 ${index}`,
      })),
    },
    baseL1[2]!,
  ];
}

describe("LibraryKineticStage", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("全Storybookストーリーを親子分離で描画し、3D書架ユニット配置・待機書架inert・仮想化棚板パディング・子Props配線を検証すること (AC-BS-26, AC-BS-27, AC-BS-28, AC-BS-32)", () => {
    const shelfSpy = vi
      .spyOn(VirtualBookShelfTiersModule, "VirtualBookShelfTiers")
      .mockImplementation(() => null);
    const dirSpy = vi
      .spyOn(LibraryDirectoryBayListModule, "LibraryDirectoryBayList")
      .mockImplementation(() => null);

    const { unmount: unmountDesk } = render(<L1ReadingDesk />);
    const stage = screen.getByTestId("library-kinetic-stage");
    expect(stage).toHaveAttribute("data-layer-depth", "1");
    expect(stage).toHaveAttribute("data-active-stack-id", "reading-desk");
    expect(stage).toHaveAttribute("data-reduced-motion", "false");

    const units = screen.getAllByTestId("library-stack-unit");
    expect(units).toHaveLength(3);
    expect(units[0]).toHaveAttribute("data-rel", "center");
    expect(units[1]).toHaveAttribute("data-rel", "right");
    expect(units[2]).toHaveAttribute("data-rel", "far-right");

    // 待機書架は側面プレートボタンが表示され、正面書架には表示されないこと
    const sidePanels = screen.getAllByTestId("library-stack-side-panel");
    expect(sidePanels).toHaveLength(2);
    expect(sidePanels[0]).toHaveAttribute("data-stack-id", "genre");
    expect(sidePanels[1]).toHaveAttribute("data-stack-id", "my-shelves");

    expect(screen.getByTestId("bookshelf-series-count")).toHaveTextContent(
      "2 作品",
    );
    expect(screen.getByTestId("bookshelf-sort-select")).toHaveValue(
      "lastReadDesc",
    );
    expect(screen.getByTestId("library-active-shelf-scroll")).toHaveClass(
      "p-0",
    );
    expect(shelfSpy).toHaveBeenCalled();
    expect(shelfSpy.mock.calls.at(-1)?.[0]).toEqual(
      expect.objectContaining({
        warpHighlightSeriesId: null,
        virtualWindow: expect.objectContaining({
          columns: 3,
          tierCount: 1,
        }),
      }),
    );
    expect(dirSpy).not.toHaveBeenCalled();

    // フローティング矢印の左端無効・右端有効
    expect(screen.getByTestId("stage-nav-prev")).toBeDisabled();
    expect(screen.getByTestId("stage-nav-next")).toBeEnabled();
    unmountDesk();

    shelfSpy.mockClear();
    dirSpy.mockClear();
    const { unmount: unmountGenre } = render(<L1GenreDirectory />);
    expect(screen.getByTestId("library-kinetic-stage")).toHaveAttribute(
      "data-active-stack-id",
      "genre",
    );
    expect(screen.getByTestId("bookshelf-series-count")).toHaveTextContent(
      "2 棚",
    );
    expect(screen.getByTestId("library-active-shelf-scroll")).toHaveClass(
      "p-0",
    );
    expect(dirSpy).toHaveBeenCalled();
    expect(dirSpy.mock.calls.at(-1)?.[0]).toEqual(
      expect.objectContaining({
        virtualWindow: expect.objectContaining({
          columns: 1,
          tierCount: 2,
        }),
      }),
    );
    expect(shelfSpy).not.toHaveBeenCalled();
    unmountGenre();

    dirSpy.mockClear();
    const manageButtonRef = createRef<HTMLButtonElement>();
    const { unmount: unmountMy } = render(
      <L1MyShelvesDirectory manageButtonRef={manageButtonRef} />,
    );
    expect(manageButtonRef.current).toBe(
      screen.getByTestId("bookshelf-manage-collections-button"),
    );
    expect(screen.getByTestId("stage-nav-next")).toBeDisabled();
    unmountMy();

    const { unmount: unmountL2 } = render(<L2SubBayBooks />);
    expect(screen.getByTestId("library-kinetic-stage")).toHaveAttribute(
      "data-layer-depth",
      "2",
    );
    unmountL2();

    shelfSpy.mockClear();
    const { unmount: unmountWarp } = render(<L2WarpHighlight />);
    expect(shelfSpy.mock.calls.at(-1)?.[0]).toEqual(
      expect.objectContaining({
        warpHighlightSeriesId: "s-2",
      }),
    );
    unmountWarp();

    const brokenEditRef = createRef<HTMLButtonElement>();
    const { unmount: unmountBroken } = render(
      <L2BrokenSmartCollectionEmpty
        brokenCollectionEditButtonRef={brokenEditRef}
      />,
    );
    expect(brokenEditRef.current).toBe(
      screen.getByTestId("bookshelf-broken-collection-edit-button"),
    );
    expect(screen.getByTestId("library-active-shelf-scroll")).toHaveClass(
      "p-3",
    );
    expect(
      screen.getByTestId("bookshelf-filter-empty-show-all-button"),
    ).toBeInTheDocument();
    unmountBroken();

    const { unmount: unmountFiltered } = render(<L2FilteredEmpty />);
    expect(
      screen.getByTestId("bookshelf-filter-empty-clear-button"),
    ).toBeInTheDocument();
    expect(
      screen.getByTestId("bookshelf-filter-empty-show-all-button"),
    ).toBeInTheDocument();
    unmountFiltered();

    const { unmount: unmountEmptyCol } = render(<L2EmptyCollection />);
    expect(
      screen.getByTestId("bookshelf-manage-collections-button"),
    ).toBeInTheDocument();
    expect(
      screen.getByTestId("bookshelf-filter-empty-show-all-button"),
    ).toBeInTheDocument();
    unmountEmptyCol();

    // 空のディレクトリ書架は外側パディング p-3 sm:p-4 ＆ virtualWindow=undefined を渡すこと
    dirSpy.mockClear();
    const { unmount: unmountEmptyDir } = render(
      <LibraryKineticStage
        depth={1}
        visibleStacks={[
          {
            kind: "directory",
            id: "my-shelves",
            code: "MY-SHELF",
            title: "マイ書架",
            subtitle: "カスタム棚・スマート棚",
            children: [],
          },
        ]}
        activeIndex={0}
        sortOrder="lastReadDesc"
        onSelectStack={() => {}}
        onStepStack={() => {}}
        onDiveIntoSubBay={() => {}}
        onRiseToL1={() => {}}
        onChangeSortOrder={() => {}}
        onSelectBook={() => {}}
        onOpenManageCollections={() => {}}
      />,
    );
    expect(screen.getByTestId("library-active-shelf-scroll")).toHaveClass(
      "p-3",
    );
    expect(dirSpy.mock.calls.at(-1)?.[0]?.virtualWindow).toBeUndefined();
    unmountEmptyDir();

    // L1 閲覧デスク 0 件（フィルタなし）フォールバック空状態の検証
    const { unmount: unmountFallback } = render(
      <LibraryKineticStage
        depth={1}
        visibleStacks={[
          {
            kind: "books",
            id: "reading-desk",
            code: "DESK-01",
            title: "閲覧デスク",
            subtitle: "館内のすべての作品",
            items: [],
          },
        ]}
        activeIndex={0}
        sortOrder="lastReadDesc"
        onSelectStack={() => {}}
        onStepStack={() => {}}
        onDiveIntoSubBay={() => {}}
        onRiseToL1={() => {}}
        onChangeSortOrder={() => {}}
        onSelectBook={() => {}}
        onOpenManageCollections={() => {}}
      />,
    );
    expect(
      screen.getByTestId("bookshelf-filter-empty-state"),
    ).toHaveTextContent("表示できる作品がありません。");
    unmountFallback();

    // visibleStacks が空の場合は null を返すこと
    const { container: emptyContainer } = render(
      <LibraryKineticStage
        depth={1}
        visibleStacks={[]}
        activeIndex={0}
        sortOrder="lastReadDesc"
        onSelectStack={() => {}}
        onStepStack={() => {}}
        onDiveIntoSubBay={() => {}}
        onRiseToL1={() => {}}
        onChangeSortOrder={() => {}}
        onSelectBook={() => {}}
        onOpenManageCollections={() => {}}
      />,
    );
    expect(emptyContainer.firstChild).toBeNull();
  });

  it("待機書架側面タップ・フローティング矢印・6軸ソート・ディレクトリダイブ・各種空状態ボタンのコールバックを検証すること (AC-BS-27, AC-BS-28)", async () => {
    vi.spyOn(
      VirtualBookShelfTiersModule,
      "VirtualBookShelfTiers",
    ).mockImplementation(() => null);
    const dirSpy = vi
      .spyOn(LibraryDirectoryBayListModule, "LibraryDirectoryBayList")
      .mockImplementation(() => null);

    const user = userEvent.setup();
    const onSelectStack = vi.fn();
    const onStepStack = vi.fn();
    const onChangeSortOrder = vi.fn();

    const { unmount: unmountDesk } = render(
      <L1ReadingDesk
        onSelectStack={onSelectStack}
        onStepStack={onStepStack}
        onChangeSortOrder={onChangeSortOrder}
      />,
    );
    await user.click(screen.getAllByTestId("library-stack-side-panel")[0]!);
    expect(onSelectStack).toHaveBeenCalledWith("genre");

    await user.click(screen.getByTestId("stage-nav-next"));
    expect(onStepStack).toHaveBeenCalledWith(1);

    await user.selectOptions(
      screen.getByTestId("bookshelf-sort-select"),
      "titleAsc",
    );
    expect(onChangeSortOrder).toHaveBeenCalledWith("titleAsc");
    unmountDesk();

    const onDiveIntoSubBay = vi.fn();
    const { unmount: unmountGenre } = render(
      <L1GenreDirectory
        onStepStack={onStepStack}
        onDiveIntoSubBay={onDiveIntoSubBay}
      />,
    );
    await user.click(screen.getByTestId("stage-nav-prev"));
    expect(onStepStack).toHaveBeenCalledWith(-1);
    const dirProps = dirSpy.mock.calls[0]![0];
    dirProps.onSelectSubBay("genre:ファンタジー");
    expect(onDiveIntoSubBay).toHaveBeenCalledWith(
      "genre",
      "genre:ファンタジー",
    );
    unmountGenre();

    const onOpenManageCollections = vi.fn();
    const { unmount: unmountMy } = render(
      <L1MyShelvesDirectory
        onOpenManageCollections={onOpenManageCollections}
      />,
    );
    await user.click(screen.getByTestId("bookshelf-manage-collections-button"));
    expect(onOpenManageCollections).toHaveBeenCalledTimes(1);
    unmountMy();

    const onEditBrokenSmartCollection = vi.fn();
    const onRiseToL1 = vi.fn();
    const { unmount: unmountBroken } = render(
      <L2BrokenSmartCollectionEmpty
        onEditBrokenSmartCollection={onEditBrokenSmartCollection}
        onRiseToL1={onRiseToL1}
      />,
    );
    await user.click(
      screen.getByTestId("bookshelf-broken-collection-edit-button"),
    );
    expect(onEditBrokenSmartCollection).toHaveBeenCalledWith("col-broken");
    await user.click(
      screen.getByTestId("bookshelf-filter-empty-show-all-button"),
    );
    expect(onRiseToL1).toHaveBeenCalledTimes(1);
    unmountBroken();

    const onClearFilter = vi.fn();
    render(
      <L2FilteredEmpty onClearFilter={onClearFilter} onRiseToL1={onRiseToL1} />,
    );
    await user.click(screen.getByTestId("bookshelf-filter-empty-clear-button"));
    expect(onClearFilter).toHaveBeenCalledTimes(1);
  });

  it("横スワイプ（ボタン・テキストノード起点含む）で書架切替し、直後の誤クリックを抑止・select起点やpointercancel・縦スワイプ・別pointerIdでは発火しないこと (AC-BS-27)", () => {
    const childButtonClick = vi.fn();
    vi.spyOn(
      VirtualBookShelfTiersModule,
      "VirtualBookShelfTiers",
    ).mockImplementation(() => (
      <button
        type="button"
        data-testid="mock-card-button"
        onClick={childButtonClick}
      >
        作品カード
      </button>
    ));
    vi.spyOn(
      LibraryDirectoryBayListModule,
      "LibraryDirectoryBayList",
    ).mockImplementation(() => null);

    const onStepStack = vi.fn();
    render(<L1ReadingDesk onStepStack={onStepStack} />);
    const stage = screen.getByTestId("library-kinetic-stage");
    const cardButton = screen.getByTestId("mock-card-button");

    // ボタン起点で左スワイプ（dx = -80, dy = 5）→ +1 & 直後の click 抑止
    dispatchPointer(cardButton, "pointerdown", {
      pointerId: 1,
      clientX: 200,
      clientY: 100,
    });
    dispatchPointer(stage, "pointerup", {
      pointerId: 1,
      clientX: 120,
      clientY: 105,
    });
    expect(onStepStack).toHaveBeenCalledTimes(1);
    expect(onStepStack).toHaveBeenCalledWith(1);

    fireEvent.click(cardButton, { detail: 1 });
    expect(childButtonClick).not.toHaveBeenCalled();

    // 次の通常クリックは通ること
    fireEvent.click(cardButton, { detail: 1 });
    expect(childButtonClick).toHaveBeenCalledTimes(1);

    // テキストノード起点（Element 以外）での右スワイプも動作すること
    onStepStack.mockClear();
    dispatchPointer(cardButton.firstChild!, "pointerdown", {
      pointerId: 5,
      clientX: 100,
      clientY: 100,
    });
    dispatchPointer(stage, "pointerup", {
      pointerId: 5,
      clientX: 190,
      clientY: 102,
    });
    expect(onStepStack).toHaveBeenCalledWith(-1);

    // 縦優勢スワイプでは切替しないこと
    onStepStack.mockClear();
    dispatchPointer(stage, "pointerdown", {
      pointerId: 2,
      clientX: 200,
      clientY: 100,
    });
    dispatchPointer(stage, "pointerup", {
      pointerId: 2,
      clientX: 180,
      clientY: 220,
    });
    expect(onStepStack).not.toHaveBeenCalled();

    // pointercancel でリセットされ、その後の pointerUp で誤発火しないこと
    dispatchPointer(stage, "pointerdown", {
      pointerId: 3,
      clientX: 200,
      clientY: 100,
    });
    dispatchPointer(stage, "pointercancel", {
      pointerId: 3,
      clientX: 200,
      clientY: 100,
    });
    dispatchPointer(stage, "pointerup", {
      pointerId: 3,
      clientX: 50,
      clientY: 100,
    });
    expect(onStepStack).not.toHaveBeenCalled();

    // pointerId 不一致の pointerUp は無視すること
    dispatchPointer(stage, "pointerdown", {
      pointerId: 6,
      clientX: 200,
      clientY: 100,
    });
    dispatchPointer(stage, "pointerup", {
      pointerId: 7,
      clientX: 50,
      clientY: 100,
    });
    expect(onStepStack).not.toHaveBeenCalled();

    // <select> 起点のポインタ操作はスワイプ対象外であること
    const sortSelect = screen.getByTestId("bookshelf-sort-select");
    dispatchPointer(sortSelect, "pointerdown", {
      pointerId: 4,
      clientX: 200,
      clientY: 100,
    });
    dispatchPointer(stage, "pointerup", {
      pointerId: 4,
      clientX: 50,
      clientY: 100,
    });
    expect(onStepStack).not.toHaveBeenCalled();
  });

  it("Android WebView向けにネイティブtouchmove水平軸ロック（preventDefault）で横スワイプ書架切替＆直後クリック抑止し、縦スワイプ時はpreventDefault未呼び出しで慣性スクロール維持、マルチタッチ・touchcancel・pointerType=touch非二重発火を検証すること (AC-BS-28)", () => {
    const childButtonClick = vi.fn();
    vi.spyOn(
      VirtualBookShelfTiersModule,
      "VirtualBookShelfTiers",
    ).mockImplementation(() => (
      <button
        type="button"
        data-testid="mock-card-button"
        onClick={childButtonClick}
      >
        作品カード
      </button>
    ));
    vi.spyOn(
      LibraryDirectoryBayListModule,
      "LibraryDirectoryBayList",
    ).mockImplementation(() => null);

    interface MockTouchPoint {
      readonly identifier: number;
      readonly clientX: number;
      readonly clientY: number;
    }

    const dispatchTouch = (
      target: Node,
      type: "touchstart" | "touchmove" | "touchend" | "touchcancel",
      touches: readonly MockTouchPoint[],
      changedTouches: readonly MockTouchPoint[] = touches,
    ): Event => {
      const event = new Event(type, { bubbles: true, cancelable: true });
      Object.defineProperty(event, "touches", { value: touches });
      Object.defineProperty(event, "changedTouches", { value: changedTouches });
      target.dispatchEvent(event);
      return event;
    };

    const onStepStack = vi.fn();
    render(<L1ReadingDesk onStepStack={onStepStack} />);
    const stage = screen.getByTestId("library-kinetic-stage");
    const cardButton = screen.getByTestId("mock-card-button");
    const scrollContainer = screen.getByTestId("library-active-shelf-scroll");

    // 縦スクロール領域に touch-pan-y が明示付与されていること
    expect(scrollContainer).toHaveClass("touch-pan-y");

    // 1. 横タッチスワイプ: 10px未満では preventDefault せず、10px以上かつ水平優勢で horizontal ロック＆ preventDefault 呼び出し → touchend で書架切替＆直後クリック抑止
    dispatchTouch(cardButton, "touchstart", [
      { identifier: 1, clientX: 200, clientY: 100 },
    ]);
    const tinyMove = dispatchTouch(cardButton, "touchmove", [
      { identifier: 1, clientX: 195, clientY: 100 },
    ]);
    expect(tinyMove.defaultPrevented).toBe(false);

    const horizontalMove = dispatchTouch(cardButton, "touchmove", [
      { identifier: 1, clientX: 170, clientY: 105 },
    ]);
    expect(horizontalMove.defaultPrevented).toBe(true);

    // 水平ロック後の継続移動でも preventDefault されること
    const horizontalMove2 = dispatchTouch(cardButton, "touchmove", [
      { identifier: 1, clientX: 110, clientY: 115 },
    ]);
    expect(horizontalMove2.defaultPrevented).toBe(true);

    // 異なる touchId の touchmove / touchend は無視すること
    const wrongIdMove = dispatchTouch(cardButton, "touchmove", [
      { identifier: 99, clientX: 50, clientY: 100 },
    ]);
    expect(wrongIdMove.defaultPrevented).toBe(false);
    dispatchTouch(
      cardButton,
      "touchend",
      [],
      [{ identifier: 99, clientX: 50, clientY: 100 }],
    );
    expect(onStepStack).not.toHaveBeenCalled();

    // 該当 touchId の touchend で左スワイプ (+1) 発火＆直後クリック抑止
    dispatchTouch(
      cardButton,
      "touchend",
      [],
      [{ identifier: 1, clientX: 110, clientY: 115 }],
    );
    expect(onStepStack).toHaveBeenCalledTimes(1);
    expect(onStepStack).toHaveBeenCalledWith(1);

    fireEvent.click(cardButton, { detail: 1 });
    expect(childButtonClick).not.toHaveBeenCalled();

    // 2. 縦タッチスワイプ: vertical ロックされ preventDefault() 未呼び出し・書架切替なし
    onStepStack.mockClear();
    dispatchTouch(stage, "touchstart", [
      { identifier: 2, clientX: 200, clientY: 100 },
    ]);
    const verticalMove = dispatchTouch(stage, "touchmove", [
      { identifier: 2, clientX: 196, clientY: 130 },
    ]);
    expect(verticalMove.defaultPrevented).toBe(false);
    // 縦ロック後に大きく横に流れても切替しないこと
    dispatchTouch(
      stage,
      "touchend",
      [],
      [{ identifier: 2, clientX: 100, clientY: 140 }],
    );
    expect(onStepStack).not.toHaveBeenCalled();

    // 3. 移動距離不足のタッチ終了では切替なし
    dispatchTouch(stage, "touchstart", [
      { identifier: 3, clientX: 200, clientY: 100 },
    ]);
    dispatchTouch(
      stage,
      "touchend",
      [],
      [{ identifier: 3, clientX: 175, clientY: 100 }],
    );
    expect(onStepStack).not.toHaveBeenCalled();

    // 4. マルチタッチ（touchstart / touchmove で 2 本指以上）はリセットして切替なし
    dispatchTouch(stage, "touchstart", [
      { identifier: 4, clientX: 200, clientY: 100 },
      { identifier: 5, clientX: 250, clientY: 100 },
    ]);
    dispatchTouch(
      stage,
      "touchend",
      [],
      [{ identifier: 4, clientX: 50, clientY: 100 }],
    );
    expect(onStepStack).not.toHaveBeenCalled();

    dispatchTouch(stage, "touchstart", [
      { identifier: 6, clientX: 200, clientY: 100 },
    ]);
    const pinchMove = dispatchTouch(stage, "touchmove", [
      { identifier: 6, clientX: 150, clientY: 100 },
      { identifier: 7, clientX: 250, clientY: 100 },
    ]);
    expect(pinchMove.defaultPrevented).toBe(false);
    dispatchTouch(
      stage,
      "touchend",
      [],
      [{ identifier: 6, clientX: 50, clientY: 100 }],
    );
    expect(onStepStack).not.toHaveBeenCalled();

    // 5. touchcancel で状態リセットされ、その後の touchmove / touchend で誤発火しないこと
    dispatchTouch(stage, "touchstart", [
      { identifier: 8, clientX: 200, clientY: 100 },
    ]);
    dispatchTouch(stage, "touchcancel", []);
    const afterCancelMove = dispatchTouch(stage, "touchmove", [
      { identifier: 8, clientX: 100, clientY: 100 },
    ]);
    expect(afterCancelMove.defaultPrevented).toBe(false);
    dispatchTouch(
      stage,
      "touchend",
      [],
      [{ identifier: 8, clientX: 50, clientY: 100 }],
    );
    expect(onStepStack).not.toHaveBeenCalled();

    // 6. <select> 起点やテキストノード起点のタッチ挙動
    const sortSelect = screen.getByTestId("bookshelf-sort-select");
    dispatchTouch(sortSelect, "touchstart", [
      { identifier: 9, clientX: 200, clientY: 100 },
    ]);
    dispatchTouch(
      sortSelect,
      "touchend",
      [],
      [{ identifier: 9, clientX: 50, clientY: 100 }],
    );
    expect(onStepStack).not.toHaveBeenCalled();

    // テキストノード起点（Element 以外）でも安全に右スワイプ (-1) が成立すること
    dispatchTouch(cardButton.firstChild!, "touchstart", [
      { identifier: 10, clientX: 100, clientY: 100 },
    ]);
    dispatchTouch(
      cardButton.firstChild!,
      "touchend",
      [],
      [{ identifier: 10, clientX: 190, clientY: 102 }],
    );
    expect(onStepStack).toHaveBeenCalledTimes(1);
    expect(onStepStack).toHaveBeenCalledWith(-1);

    // 7. pointerType === "touch" の pointerdown/pointerup はスキップされ、タッチ側と二重発火しないこと
    onStepStack.mockClear();
    const touchPointerDown = new MouseEvent("pointerdown", {
      bubbles: true,
      cancelable: true,
      clientX: 200,
      clientY: 100,
    });
    Object.defineProperty(touchPointerDown, "pointerId", { value: 20 });
    Object.defineProperty(touchPointerDown, "pointerType", { value: "touch" });
    fireEvent(stage, touchPointerDown);

    const touchPointerUp = new MouseEvent("pointerup", {
      bubbles: true,
      cancelable: true,
      clientX: 80,
      clientY: 100,
    });
    Object.defineProperty(touchPointerUp, "pointerId", { value: 20 });
    Object.defineProperty(touchPointerUp, "pointerType", { value: "touch" });
    fireEvent(stage, touchPointerUp);
    expect(onStepStack).not.toHaveBeenCalled();
  });

  it("棚内独立縦スクロールの保存・復元、Z軸ダイブ演出、prefersReducedMotion、および matchMedia レスポンシブ判定を検証すること (AC-BS-27, AC-BS-28, AC-BS-29)", () => {
    vi.spyOn(
      VirtualBookShelfTiersModule,
      "VirtualBookShelfTiers",
    ).mockImplementation(() => null);
    vi.spyOn(
      LibraryDirectoryBayListModule,
      "LibraryDirectoryBayList",
    ).mockImplementation(() => null);

    let rafCallback: FrameRequestCallback | null = null;
    const rafSpy = vi
      .spyOn(window, "requestAnimationFrame")
      .mockImplementation((cb) => {
        rafCallback = cb;
        return 42;
      });
    const cancelRafSpy = vi
      .spyOn(window, "cancelAnimationFrame")
      .mockImplementation(() => {});

    const originalMatchMedia = window.matchMedia;
    let mediaChangeListener: (() => void) | null = null;
    const matchMediaMock = vi.fn().mockImplementation((query: string) => ({
      matches: query === "(min-width: 768px)",
      addEventListener: (_event: string, listener: () => void) => {
        if (query === "(min-width: 768px)") {
          mediaChangeListener = listener;
        }
      },
      removeEventListener: vi.fn(),
    }));
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      writable: true,
      value: matchMediaMock,
    });

    try {
      const scrollableStacks = createScrollableTestStacks();
      const onShelfScrollTopChange = vi.fn();
      const { rerender, unmount } = render(
        <L1ReadingDesk
          depth={1}
          visibleStacks={scrollableStacks}
          isTabletOrWider={undefined}
          savedScrollTop={180}
          onShelfScrollTopChange={onShelfScrollTopChange}
        />,
      );

      const scrollContainer = screen.getByTestId("library-active-shelf-scroll");
      expect(scrollContainer.scrollTop).toBe(180);

      scrollContainer.scrollTop = 260;
      fireEvent.scroll(scrollContainer);
      expect(onShelfScrollTopChange).toHaveBeenCalledWith(260);

      // matchMedia リスナー更新が安全に動作すること
      expect(mediaChangeListener).not.toBeNull();
      act(() => {
        mediaChangeListener!();
      });

      // L1 -> L2 ダイブ時に anim-dive-in-start が適用され rAF で解除されること
      rerender(
        <L1ReadingDesk
          depth={2}
          visibleStacks={scrollableStacks}
          isTabletOrWider={undefined}
          prefersReducedMotion={false}
          savedScrollTop={40}
        />,
      );
      expect(screen.getByTestId("library-stacks-layer")).toHaveClass(
        "anim-dive-in-start",
      );
      expect(rafSpy).toHaveBeenCalled();
      expect(rafCallback).not.toBeNull();
      act(() => {
        rafCallback!(16);
      });
      expect(screen.getByTestId("library-stacks-layer")).not.toHaveClass(
        "anim-dive-in-start",
      );

      // L2 -> L1 浮上時に anim-rise-in-start が適用されること
      rerender(
        <L1ReadingDesk
          depth={1}
          visibleStacks={scrollableStacks}
          isTabletOrWider={undefined}
          prefersReducedMotion={false}
          savedScrollTop={0}
        />,
      );
      expect(screen.getByTestId("library-stacks-layer")).toHaveClass(
        "anim-rise-in-start",
      );

      // prefersReducedMotion=true 時は rAF アニメーションをスキップすること
      rafSpy.mockClear();
      rerender(
        <L1ReadingDesk
          depth={2}
          visibleStacks={scrollableStacks}
          isTabletOrWider={true}
          prefersReducedMotion={true}
          savedScrollTop={0}
        />,
      );
      expect(screen.getByTestId("library-kinetic-stage")).toHaveAttribute(
        "data-reduced-motion",
        "true",
      );
      expect(rafSpy).not.toHaveBeenCalled();

      unmount();
      expect(cancelRafSpy).toHaveBeenCalled();

      // window.matchMedia 未定義環境でも安全にフォールバックすること
      Object.defineProperty(window, "matchMedia", {
        configurable: true,
        writable: true,
        value: undefined,
      });
      render(<L1ReadingDesk isTabletOrWider={undefined} />);
      expect(screen.getByTestId("library-kinetic-stage")).toBeInTheDocument();
    } finally {
      Object.defineProperty(window, "matchMedia", {
        configurable: true,
        writable: true,
        value: originalMatchMedia,
      });
    }
  });

  it("同一書架で onScroll 自己通知と一致する savedScrollTop が返された場合は scrollTop へ再代入せず、別書架切替や外部復元時には確実に書き戻すこと (AC-BS-29)", () => {
    vi.spyOn(
      VirtualBookShelfTiersModule,
      "VirtualBookShelfTiers",
    ).mockImplementation(() => null);
    vi.spyOn(
      LibraryDirectoryBayListModule,
      "LibraryDirectoryBayList",
    ).mockImplementation(() => null);

    const scrollableStacks = createScrollableTestStacks();
    const onShelfScrollTopChange = vi.fn();
    const { rerender } = render(
      <L1ReadingDesk
        visibleStacks={scrollableStacks}
        activeIndex={0}
        savedScrollTop={120}
        onShelfScrollTopChange={onShelfScrollTopChange}
      />,
    );

    const scrollContainer = screen.getByTestId("library-active-shelf-scroll");
    let backingScrollTop = scrollContainer.scrollTop;
    expect(backingScrollTop).toBe(120);

    const scrollTopSetter = vi.fn((value: number) => {
      backingScrollTop = value;
    });
    Object.defineProperty(scrollContainer, "scrollTop", {
      configurable: true,
      get: () => backingScrollTop,
      set: scrollTopSetter,
    });

    // 1. 同一書架でユーザーがスクロール → 親から同じ savedScrollTop=240 が返却されても setter は呼ばれないこと
    backingScrollTop = 240;
    fireEvent.scroll(scrollContainer);
    expect(onShelfScrollTopChange).toHaveBeenCalledWith(240);
    scrollTopSetter.mockClear();

    rerender(
      <L1ReadingDesk
        visibleStacks={scrollableStacks}
        activeIndex={0}
        savedScrollTop={240}
        onShelfScrollTopChange={onShelfScrollTopChange}
      />,
    );
    expect(scrollTopSetter).not.toHaveBeenCalled();

    // 2. 同一書架でも外部から異なる savedScrollTop=0 が指定された場合は書き戻されること
    rerender(
      <L1ReadingDesk
        visibleStacks={scrollableStacks}
        activeIndex={0}
        savedScrollTop={0}
        onShelfScrollTopChange={onShelfScrollTopChange}
      />,
    );
    expect(scrollTopSetter).toHaveBeenCalledTimes(1);
    expect(scrollTopSetter).toHaveBeenCalledWith(0);

    // 3. 別書架へ切り替えた後、再度元の書架へ戻った際も savedScrollTop が確実に書き戻されること
    backingScrollTop = 300;
    fireEvent.scroll(scrollContainer);
    rerender(
      <L1ReadingDesk
        visibleStacks={scrollableStacks}
        activeIndex={1}
        savedScrollTop={90}
        onShelfScrollTopChange={onShelfScrollTopChange}
      />,
    );
    const nextScrollContainer = screen.getByTestId(
      "library-active-shelf-scroll",
    );
    expect(nextScrollContainer.scrollTop).toBe(90);

    rerender(
      <L1ReadingDesk
        visibleStacks={scrollableStacks}
        activeIndex={0}
        savedScrollTop={300}
        onShelfScrollTopChange={onShelfScrollTopChange}
      />,
    );
    expect(screen.getByTestId("library-active-shelf-scroll").scrollTop).toBe(
      300,
    );
  });

  it("ResizeObserver による実寸計測・列数切替・ResizeObserver未定義フォールバック・可視段windowKey重複抑止通知を検証すること (AC-BS-32)", () => {
    const shelfSpy = vi
      .spyOn(VirtualBookShelfTiersModule, "VirtualBookShelfTiers")
      .mockImplementation(() => null);
    vi.spyOn(
      LibraryDirectoryBayListModule,
      "LibraryDirectoryBayList",
    ).mockImplementation(() => null);

    let observerCallback: ResizeObserverCallback | null = null;
    const disconnectSpy = vi.fn();
    const observeSpy = vi.fn();
    const originalResizeObserver = globalThis.ResizeObserver;

    class MockResizeObserver implements ResizeObserver {
      constructor(callback: ResizeObserverCallback) {
        observerCallback = callback;
      }
      observe = observeSpy;
      unobserve = vi.fn();
      disconnect = disconnectSpy;
    }

    globalThis.ResizeObserver = MockResizeObserver;

    try {
      const onVisibleWindowKeyChange = vi.fn();
      const { rerender, unmount } = render(
        <L1ReadingDesk
          isTabletOrWider={false}
          onVisibleWindowKeyChange={onVisibleWindowKeyChange}
        />,
      );

      const scrollContainer = screen.getByTestId("library-active-shelf-scroll");
      expect(observeSpy).toHaveBeenCalledWith(scrollContainer);
      // JSDOM clientWidth/clientHeight = 0 のためモバイルフォールバック (310x520 -> 3列)
      expect(shelfSpy.mock.calls.at(-1)?.[0]?.virtualWindow.columns).toBe(3);
      expect(onVisibleWindowKeyChange).toHaveBeenCalledTimes(1);
      expect(onVisibleWindowKeyChange).toHaveBeenLastCalledWith("C3:T0-0");

      // 同一寸法で ResizeObserver が発火しても state 更新・再通知されないこと
      act(() => {
        observerCallback?.([], {} as ResizeObserver);
      });
      expect(onVisibleWindowKeyChange).toHaveBeenCalledTimes(1);

      // 実寸をタブレット幅 560x760 に変更し ResizeObserver 発火 -> 4列へ更新・windowKey通知
      Object.defineProperty(scrollContainer, "clientWidth", {
        configurable: true,
        value: 560,
      });
      Object.defineProperty(scrollContainer, "clientHeight", {
        configurable: true,
        value: 760,
      });
      act(() => {
        observerCallback?.([], {} as ResizeObserver);
      });
      expect(shelfSpy.mock.calls.at(-1)?.[0]?.virtualWindow.columns).toBe(4);
      expect(onVisibleWindowKeyChange).toHaveBeenCalledTimes(2);
      expect(onVisibleWindowKeyChange).toHaveBeenLastCalledWith("C4:T0-0");

      // ディレクトリ書架へ切替 -> 2列 (560 >= 520) の windowKey が通知されること
      rerender(
        <L1GenreDirectory
          isTabletOrWider={true}
          onVisibleWindowKeyChange={onVisibleWindowKeyChange}
        />,
      );
      expect(onVisibleWindowKeyChange).toHaveBeenLastCalledWith("C2:T0-0");

      unmount();
      expect(disconnectSpy).toHaveBeenCalled();

      // ResizeObserver 未定義環境でも安全にフォールバックすること
      globalThis.ResizeObserver = undefined as unknown as typeof ResizeObserver;
      const { unmount: unmountNoRo } = render(
        <L1ReadingDesk isTabletOrWider={true} />,
      );
      expect(shelfSpy.mock.calls.at(-1)?.[0]?.virtualWindow.columns).toBe(4);
      unmountNoRo();
    } finally {
      globalThis.ResizeObserver = originalResizeObserver;
    }
  });

  it("pendingWarpScroll で目標段へ自動スクロールし対象タイルマウント後にフォーカス移動＆1回限り消費・未存在時は即時消費すること (AC-BS-34)", () => {
    const onSelectBook = vi.fn();
    const onConsumeWarpScroll = vi.fn();
    const onShelfScrollTopChange = vi.fn();

    // 仮想化窓内の項目のみ最小ボタンDOMを返す親子分離モック（実DOMフォーカス遷移を検証）
    vi.spyOn(
      VirtualBookShelfTiersModule,
      "VirtualBookShelfTiers",
    ).mockImplementation(({ items, virtualWindow, onSelectSeries }) => (
      <div data-testid="mock-virtual-shelf">
        {items
          .slice(
            virtualWindow.visibleItemStartIndex,
            virtualWindow.visibleItemEndIndex + 1,
          )
          .map((item) => (
            <button
              key={item.seriesId}
              type="button"
              data-testid="shelf-book-tile"
              data-series-id={item.seriesId}
              onClick={(event) =>
                onSelectSeries(item.seriesId, event.currentTarget)
              }
            >
              {item.title}
            </button>
          ))}
      </div>
    ));
    vi.spyOn(
      LibraryDirectoryBayListModule,
      "LibraryDirectoryBayList",
    ).mockImplementation(() => null);

    // 30 作品（3列×10段）の L2 書架を構築し、末尾付近 (index 28) へのワープを検証
    const manyItems = Array.from({ length: 30 }, (_, index) => {
      const id = `s-${index}`;
      return {
        ...(L2SubBayBooks.args!.visibleStacks![0]!.kind === "books"
          ? L2SubBayBooks.args!.visibleStacks![0]!.items[0]!
          : (null as never)),
        seriesId: id,
        title: `作品 ${index}`,
      };
    });
    const stacks = [
      {
        kind: "books" as const,
        id: "genre:ファンタジー",
        code: "A-01",
        title: "ファンタジー",
        subtitle: "30作品",
        items: manyItems,
        countLabel: "30 作品",
        description: "30 作品を収録",
        previewVolumes: [],
      },
    ];

    const { rerender } = render(
      <LibraryKineticStage
        depth={2}
        visibleStacks={stacks}
        activeIndex={0}
        activeShelfKey="L2:genre:genre:ファンタジー"
        sortOrder="lastReadDesc"
        savedScrollTop={0}
        isTabletOrWider={false}
        warpHighlightSeriesId="s-28"
        pendingWarpScroll={{
          shelfKey: "L2:genre:genre:ファンタジー",
          seriesId: "s-28",
          nonce: 7,
        }}
        onSelectStack={() => {}}
        onStepStack={() => {}}
        onDiveIntoSubBay={() => {}}
        onRiseToL1={() => {}}
        onChangeSortOrder={() => {}}
        onSelectBook={onSelectBook}
        onConsumeWarpScroll={onConsumeWarpScroll}
        onShelfScrollTopChange={onShelfScrollTopChange}
        onOpenManageCollections={() => {}}
      />,
    );

    // 目標段へスクロール通知され、対象タイルがマウント＆フォーカスされた上で 1 回限り消費されること
    expect(onShelfScrollTopChange).toHaveBeenCalled();
    const targetScrollTop = onShelfScrollTopChange.mock.calls.at(
      -1,
    )?.[0] as number;
    expect(targetScrollTop).toBeGreaterThan(0);
    const targetTile = screen
      .getAllByTestId("shelf-book-tile")
      .find((el) => el.getAttribute("data-series-id") === "s-28");
    expect(targetTile).toBeDefined();
    expect(targetTile).toHaveFocus();
    expect(onConsumeWarpScroll).toHaveBeenCalledTimes(1);
    expect(onConsumeWarpScroll).toHaveBeenCalledWith(7);

    // タイルクリックで onSelectBook(seriesId, triggerElement) が呼ばれること
    fireEvent.click(targetTile!);
    expect(onSelectBook).toHaveBeenCalledWith("s-28", targetTile);

    // 対象未存在 (itemIndex === -1) の場合はハングせず即座に消費されること
    onConsumeWarpScroll.mockClear();
    rerender(
      <LibraryKineticStage
        depth={2}
        visibleStacks={stacks}
        activeIndex={0}
        activeShelfKey="L2:genre:genre:ファンタジー"
        sortOrder="lastReadDesc"
        savedScrollTop={targetScrollTop}
        isTabletOrWider={false}
        pendingWarpScroll={{
          shelfKey: "L2:genre:genre:ファンタジー",
          seriesId: "s-missing",
          nonce: 8,
        }}
        onSelectStack={() => {}}
        onStepStack={() => {}}
        onDiveIntoSubBay={() => {}}
        onRiseToL1={() => {}}
        onChangeSortOrder={() => {}}
        onSelectBook={onSelectBook}
        onConsumeWarpScroll={onConsumeWarpScroll}
        onShelfScrollTopChange={onShelfScrollTopChange}
        onOpenManageCollections={() => {}}
      />,
    );
    expect(onConsumeWarpScroll).toHaveBeenCalledTimes(1);
    expect(onConsumeWarpScroll).toHaveBeenCalledWith(8);

    // 別書架キーの pendingWarpScroll は無視すること
    onConsumeWarpScroll.mockClear();
    rerender(
      <LibraryKineticStage
        depth={2}
        visibleStacks={stacks}
        activeIndex={0}
        activeShelfKey="L2:genre:genre:ファンタジー"
        sortOrder="lastReadDesc"
        savedScrollTop={targetScrollTop}
        isTabletOrWider={false}
        pendingWarpScroll={{
          shelfKey: "L2:genre:genre:SF",
          seriesId: "s-0",
          nonce: 9,
        }}
        onSelectStack={() => {}}
        onStepStack={() => {}}
        onDiveIntoSubBay={() => {}}
        onRiseToL1={() => {}}
        onChangeSortOrder={() => {}}
        onSelectBook={onSelectBook}
        onConsumeWarpScroll={onConsumeWarpScroll}
        onShelfScrollTopChange={onShelfScrollTopChange}
        onOpenManageCollections={() => {}}
      />,
    );
    expect(onConsumeWarpScroll).not.toHaveBeenCalled();
  });

  it("初回マウント時に実寸viewportSizeがDOMへコミットされてから深部ワープおよびsavedScrollTop復元が適用されること (AC-BS-29, AC-BS-34)", () => {
    const renderedTotalHeights: number[] = [];
    let latestTotalHeightPx = 0;

    vi.spyOn(
      VirtualBookShelfTiersModule,
      "VirtualBookShelfTiers",
    ).mockImplementation((props) => {
      renderedTotalHeights.push(props.virtualWindow.totalHeightPx);
      latestTotalHeightPx = props.virtualWindow.totalHeightPx;
      const visibleItems = props.items.slice(
        props.virtualWindow.visibleItemStartIndex,
        props.virtualWindow.visibleItemEndIndex + 1,
      );
      return (
        <div
          data-testid="virtual-book-shelf"
          style={{ height: props.virtualWindow.totalHeightPx }}
        >
          {visibleItems.map((item) => (
            <button
              key={item.seriesId}
              type="button"
              data-testid="shelf-book-tile"
              data-series-id={item.seriesId}
            >
              {item.title}
            </button>
          ))}
        </div>
      );
    });
    vi.spyOn(
      LibraryDirectoryBayListModule,
      "LibraryDirectoryBayList",
    ).mockImplementation(() => null);

    // Android 412px 相当の実寸コンテナ（フォールバック 310x520 より大）を模倣
    const clientWidthSpy = vi
      .spyOn(HTMLElement.prototype, "clientWidth", "get")
      .mockReturnValue(342);
    const clientHeightSpy = vi
      .spyOn(HTMLElement.prototype, "clientHeight", "get")
      .mockReturnValue(680);

    const manyItems = Array.from({ length: 120 }, (_, index) => ({
      ...(L2SubBayBooks.args!.visibleStacks![0]!.kind === "books"
        ? L2SubBayBooks.args!.visibleStacks![0]!.items[0]!
        : (null as never)),
      seriesId: `s-${index}`,
      title: `深部作品 ${index}`,
    }));

    const stacks = [
      {
        kind: "books" as const,
        id: "genre:ファンタジー",
        code: "A-01",
        title: "ファンタジー",
        subtitle: "120作品",
        items: manyItems,
        countLabel: "120 作品",
        description: "120 作品を収録",
        previewVolumes: [],
      },
    ];

    let totalHeightAtWarpApply = 0;
    const onShelfScrollTopChange = vi.fn((_scrollTop: number) => {
      totalHeightAtWarpApply = latestTotalHeightPx;
    });
    const onConsumeWarpScroll = vi.fn();

    const { unmount } = render(
      <LibraryKineticStage
        depth={2}
        visibleStacks={stacks}
        activeIndex={0}
        activeShelfKey="L2:genre:genre:ファンタジー"
        sortOrder="lastReadDesc"
        savedScrollTop={0}
        isTabletOrWider={false}
        warpHighlightSeriesId="s-115"
        pendingWarpScroll={{
          shelfKey: "L2:genre:genre:ファンタジー",
          seriesId: "s-115",
          nonce: 21,
        }}
        onSelectStack={() => {}}
        onStepStack={() => {}}
        onDiveIntoSubBay={() => {}}
        onRiseToL1={() => {}}
        onChangeSortOrder={() => {}}
        onSelectBook={() => {}}
        onConsumeWarpScroll={onConsumeWarpScroll}
        onShelfScrollTopChange={onShelfScrollTopChange}
        onOpenManageCollections={() => {}}
      />,
    );

    // フォールバック寸法 (310x520) -> 実寸 (342x680) への同期コミット後にワープが適用されること
    expect(renderedTotalHeights.length).toBeGreaterThanOrEqual(2);
    expect(renderedTotalHeights[0]).toBeLessThan(latestTotalHeightPx);
    expect(totalHeightAtWarpApply).toBe(latestTotalHeightPx);
    expect(onShelfScrollTopChange).toHaveBeenCalledTimes(1);
    const targetScrollTop = onShelfScrollTopChange.mock.calls[0]![0];
    expect(screen.getByTestId("library-active-shelf-scroll").scrollTop).toBe(
      targetScrollTop,
    );
    const targetTile = screen
      .getAllByTestId("shelf-book-tile")
      .find((el) => el.getAttribute("data-series-id") === "s-115");
    expect(targetTile).toBeDefined();
    expect(targetTile).toHaveFocus();
    expect(onConsumeWarpScroll).toHaveBeenCalledWith(21);
    unmount();

    // 高さのみフォールバック (310x520) と異なる場合 (310x700) も同期コミット後に savedScrollTop が復元されること
    clientWidthSpy.mockReturnValue(310);
    clientHeightSpy.mockReturnValue(700);
    render(
      <LibraryKineticStage
        depth={2}
        visibleStacks={stacks}
        activeIndex={0}
        activeShelfKey="L2:genre:genre:ファンタジー"
        sortOrder="lastReadDesc"
        savedScrollTop={3200}
        isTabletOrWider={false}
        onSelectStack={() => {}}
        onStepStack={() => {}}
        onDiveIntoSubBay={() => {}}
        onRiseToL1={() => {}}
        onChangeSortOrder={() => {}}
        onSelectBook={() => {}}
        onOpenManageCollections={() => {}}
      />,
    );
    expect(screen.getByTestId("library-active-shelf-scroll").scrollTop).toBe(
      3200,
    );
  });

  it("初回マウント時の実寸高さがフォールバック(520px)より小さい場合でもスクロール適用前にpendingWarpScrollを誤消費せず自動スクロール＆フォーカス移動すること (AC-BS-34)", () => {
    vi.spyOn(
      VirtualBookShelfTiersModule,
      "VirtualBookShelfTiers",
    ).mockImplementation((props) => {
      const visibleItems = props.items.slice(
        props.virtualWindow.visibleItemStartIndex,
        props.virtualWindow.visibleItemEndIndex + 1,
      );
      return (
        <div
          data-testid="virtual-book-shelf"
          style={{ height: props.virtualWindow.totalHeightPx }}
        >
          {visibleItems.map((item) => (
            <button
              key={item.seriesId}
              type="button"
              data-testid="shelf-book-tile"
              data-series-id={item.seriesId}
            >
              {item.title}
            </button>
          ))}
        </div>
      );
    });
    vi.spyOn(
      LibraryDirectoryBayListModule,
      "LibraryDirectoryBayList",
    ).mockImplementation(() => null);

    // 375px + 未連携バナー表示時のようにフォールバック(520px)より低い実寸コンテナを模倣
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(311);
    vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockReturnValue(123);

    const items = Array.from({ length: 16 }, (_, index) => ({
      ...(L2SubBayBooks.args!.visibleStacks![0]!.kind === "books"
        ? L2SubBayBooks.args!.visibleStacks![0]!.items[0]!
        : (null as never)),
      seriesId: `s-compact-${index}`,
      title: `コンパクト作品 ${index}`,
    }));
    const stacks = [
      {
        kind: "books" as const,
        id: "genre:SF",
        code: "A-01",
        title: "SF",
        subtitle: "16作品",
        items,
        countLabel: "16 作品",
        description: "16 作品を収録",
        previewVolumes: [],
      },
    ];

    const onConsumeWarpScroll = vi.fn();
    const onShelfScrollTopChange = vi.fn();

    render(
      <LibraryKineticStage
        depth={2}
        visibleStacks={stacks}
        activeIndex={0}
        activeShelfKey="L2:genre:genre:SF"
        sortOrder="lastReadDesc"
        savedScrollTop={0}
        isTabletOrWider={false}
        warpHighlightSeriesId="s-compact-15"
        pendingWarpScroll={{
          shelfKey: "L2:genre:genre:SF",
          seriesId: "s-compact-15",
          nonce: 31,
        }}
        onSelectStack={() => {}}
        onStepStack={() => {}}
        onDiveIntoSubBay={() => {}}
        onRiseToL1={() => {}}
        onChangeSortOrder={() => {}}
        onSelectBook={() => {}}
        onConsumeWarpScroll={onConsumeWarpScroll}
        onShelfScrollTopChange={onShelfScrollTopChange}
        onOpenManageCollections={() => {}}
      />,
    );

    expect(onShelfScrollTopChange).toHaveBeenCalledTimes(1);
    const appliedScrollTop = onShelfScrollTopChange.mock.calls[0]![0] as number;
    expect(appliedScrollTop).toBeGreaterThan(0);
    expect(screen.getByTestId("library-active-shelf-scroll").scrollTop).toBe(
      appliedScrollTop,
    );
    const targetTile = screen
      .getAllByTestId("shelf-book-tile")
      .find((el) => el.getAttribute("data-series-id") === "s-compact-15");
    expect(targetTile).toBeDefined();
    expect(targetTile).toHaveFocus();
    expect(onConsumeWarpScroll).toHaveBeenCalledTimes(1);
    expect(onConsumeWarpScroll).toHaveBeenCalledWith(31);
  });

  it("R1-10: savedScrollTop復元時・リサイズ時（3列→4列）・総件数縮小時にscrollTopおよびDOM scrollTopをmaxScrollTopへクランプ同期し上部棚段が消滅しないこと (AC-BS-29, AC-BS-32)", () => {
    const shelfSpy = vi
      .spyOn(VirtualBookShelfTiersModule, "VirtualBookShelfTiers")
      .mockImplementation(() => null);
    vi.spyOn(
      LibraryDirectoryBayListModule,
      "LibraryDirectoryBayList",
    ).mockImplementation(() => null);

    let observerCallback: ResizeObserverCallback | null = null;
    const originalResizeObserver = globalThis.ResizeObserver;
    class MockResizeObserver implements ResizeObserver {
      constructor(callback: ResizeObserverCallback) {
        observerCallback = callback;
      }
      observe = vi.fn();
      unobserve = vi.fn();
      disconnect = vi.fn();
    }
    globalThis.ResizeObserver = MockResizeObserver;

    try {
      const baseSeries =
        L2SubBayBooks.args!.visibleStacks![0]!.kind === "books"
          ? L2SubBayBooks.args!.visibleStacks![0]!.items[0]!
          : (null as never);
      const makeItems = (count: number) =>
        Array.from({ length: count }, (_, index) => ({
          ...baseSeries,
          seriesId: `clamp-s-${index}`,
          title: `クランプ作品 ${index}`,
        }));

      const makeStacks = (count: number) => [
        {
          kind: "books" as const,
          id: "reading-desk" as const,
          code: "DESK-01",
          title: "閲覧デスク",
          subtitle: `${count} 作品`,
          items: makeItems(count),
        },
      ];

      // 1. savedScrollTop 復元時の超過クランプ（6作品: 2段*157+36=350 <= viewport 520 => maxScrollTop=0）
      const onShelfScrollTopChange = vi.fn();
      const { unmount: unmountClampRestore } = render(
        <LibraryKineticStage
          depth={1}
          visibleStacks={makeStacks(6)}
          activeIndex={0}
          sortOrder="lastReadDesc"
          savedScrollTop={2000}
          isTabletOrWider={false}
          onSelectStack={() => {}}
          onStepStack={() => {}}
          onDiveIntoSubBay={() => {}}
          onRiseToL1={() => {}}
          onChangeSortOrder={() => {}}
          onSelectBook={() => {}}
          onOpenManageCollections={() => {}}
          onShelfScrollTopChange={onShelfScrollTopChange}
        />,
      );
      expect(screen.getByTestId("library-active-shelf-scroll").scrollTop).toBe(
        0,
      );
      expect(shelfSpy.mock.calls.at(-1)?.[0]?.virtualWindow).toMatchObject({
        startTier: 0,
        endTier: 1,
        visibleItemStartIndex: 0,
      });
      expect(onShelfScrollTopChange).toHaveBeenCalledWith(0);
      unmountClampRestore();

      // 2. リサイズ（3列 310x520 -> 4列 560x800）および総件数縮小（24件 -> 6件 -> 0件）のクランプ同期
      shelfSpy.mockClear();
      onShelfScrollTopChange.mockClear();
      let currentWidth = 310;
      let currentHeight = 520;
      vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(
        () => currentWidth,
      );
      vi.spyOn(HTMLElement.prototype, "clientHeight", "get").mockImplementation(
        () => currentHeight,
      );

      // 24作品 / 3列 = 8段 * 157 + 36 = 1292 -> maxScrollTop = 772
      const stacks24 = makeStacks(24);
      const { rerender } = render(
        <LibraryKineticStage
          depth={1}
          visibleStacks={stacks24}
          activeIndex={0}
          sortOrder="lastReadDesc"
          savedScrollTop={0}
          isTabletOrWider={false}
          onSelectStack={() => {}}
          onStepStack={() => {}}
          onDiveIntoSubBay={() => {}}
          onRiseToL1={() => {}}
          onChangeSortOrder={() => {}}
          onSelectBook={() => {}}
          onOpenManageCollections={() => {}}
          onShelfScrollTopChange={onShelfScrollTopChange}
        />,
      );

      const scrollContainer = screen.getByTestId("library-active-shelf-scroll");
      scrollContainer.scrollTop = 750;
      fireEvent.scroll(scrollContainer);
      expect(onShelfScrollTopChange).toHaveBeenLastCalledWith(750);

      rerender(
        <LibraryKineticStage
          depth={1}
          visibleStacks={stacks24}
          activeIndex={0}
          sortOrder="lastReadDesc"
          savedScrollTop={750}
          isTabletOrWider={false}
          onSelectStack={() => {}}
          onStepStack={() => {}}
          onDiveIntoSubBay={() => {}}
          onRiseToL1={() => {}}
          onChangeSortOrder={() => {}}
          onSelectBook={() => {}}
          onOpenManageCollections={() => {}}
          onShelfScrollTopChange={onShelfScrollTopChange}
        />,
      );

      // 4列 560x800 へリサイズ: 6段 * 209 + 36 = 1290 -> maxScrollTop = 490
      currentWidth = 560;
      currentHeight = 800;
      act(() => {
        observerCallback?.([], {} as ResizeObserver);
      });
      expect(scrollContainer.scrollTop).toBe(490);
      expect(onShelfScrollTopChange).toHaveBeenLastCalledWith(490);
      expect(shelfSpy.mock.calls.at(-1)?.[0]?.virtualWindow).toMatchObject({
        columns: 4,
        startTier: 0,
        endTier: 5,
        visibleItemStartIndex: 0,
      });

      // 総件数縮小: 24件 -> 6件 (4列 -> 2段 * 209 + 36 = 454 <= 800 -> maxScrollTop = 0)
      rerender(
        <LibraryKineticStage
          depth={1}
          visibleStacks={makeStacks(6)}
          activeIndex={0}
          sortOrder="lastReadDesc"
          savedScrollTop={490}
          isTabletOrWider={false}
          onSelectStack={() => {}}
          onStepStack={() => {}}
          onDiveIntoSubBay={() => {}}
          onRiseToL1={() => {}}
          onChangeSortOrder={() => {}}
          onSelectBook={() => {}}
          onOpenManageCollections={() => {}}
          onShelfScrollTopChange={onShelfScrollTopChange}
        />,
      );
      expect(scrollContainer.scrollTop).toBe(0);
      expect(onShelfScrollTopChange).toHaveBeenLastCalledWith(0);
      expect(shelfSpy.mock.calls.at(-1)?.[0]?.virtualWindow).toMatchObject({
        startTier: 0,
        endTier: 1,
        visibleItemStartIndex: 0,
        visibleItemEndIndex: 5,
      });
    } finally {
      globalThis.ResizeObserver = originalResizeObserver;
    }
  });

  it("R1-12: 200書架などの多数書架ではアクティブ書架前後±4本のみDOM描画し、pos.opacity===0の不可視ユニットへinert・pointer-events-none・ボタン抑止・will-change除外を適用すること (AC-BS-28, AC-BS-31)", () => {
    vi.spyOn(
      VirtualBookShelfTiersModule,
      "VirtualBookShelfTiers",
    ).mockImplementation(() => null);
    vi.spyOn(
      LibraryDirectoryBayListModule,
      "LibraryDirectoryBayList",
    ).mockImplementation(() => null);

    const templateSubBay = L2SubBayBooks.args!
      .visibleStacks![0]! as LibrarySubBayItem;
    const manySubBays: readonly LibrarySubBayItem[] = Array.from(
      { length: 200 },
      (_, index) => ({
        ...templateSubBay,
        id: `author:a-${index}`,
        code: `C-${String(index + 1).padStart(3, "0")}`,
        title: `著者 ${index}`,
      }),
    );

    const onSelectStack = vi.fn();
    const { rerender } = render(
      <LibraryKineticStage
        depth={2}
        visibleStacks={manySubBays}
        activeIndex={100}
        sortOrder="lastReadDesc"
        isTabletOrWider={false}
        onSelectStack={onSelectStack}
        onStepStack={() => {}}
        onDiveIntoSubBay={() => {}}
        onRiseToL1={() => {}}
        onChangeSortOrder={() => {}}
        onSelectBook={() => {}}
        onOpenManageCollections={() => {}}
      />,
    );

    // activeIndex=100 の前後±4本（96..104 の計9本）のみ DOM 描画されること
    const units = screen.getAllByTestId("library-stack-unit");
    expect(units).toHaveLength(9);
    expect(units.map((el) => el.getAttribute("data-stack-id"))).toEqual(
      Array.from({ length: 9 }, (_, i) => `author:a-${96 + i}`),
    );

    // offset = -4 (96) と +4 (104) は opacity===0 のため inert・pointer-events-none・willChangeなし・側面ボタン無効
    for (const hiddenIndex of [0, 8]) {
      const hiddenUnit = units[hiddenIndex]!;
      expect(hiddenUnit).toHaveAttribute("inert");
      expect(hiddenUnit).toHaveClass("pointer-events-none");
      expect(hiddenUnit.style.willChange).toBe("");
      const hiddenButton = hiddenUnit.querySelector<HTMLButtonElement>(
        '[data-testid="library-stack-side-panel"]',
      )!;
      expect(hiddenButton).toBeDisabled();
      expect(hiddenButton).toHaveAttribute("tabindex", "-1");
      expect(hiddenButton).toHaveClass("pointer-events-none");
      fireEvent.click(hiddenButton);
    }
    expect(onSelectStack).not.toHaveBeenCalled();

    // 可視範囲（offset=-3..+3, index=1..7）は inert なし・pointer-events-none なし・willChange="transform, opacity"
    for (const visibleIndex of [1, 3, 4, 5, 7]) {
      const visibleUnit = units[visibleIndex]!;
      expect(visibleUnit).not.toHaveAttribute("inert");
      expect(visibleUnit).not.toHaveClass("pointer-events-none");
      expect(visibleUnit.style.willChange).toBe("transform, opacity");
    }

    // 隣接待機書架（offset=+1, index=5）の側面ボタンは有効でクリック切替できること
    const adjacentButton = units[5]!.querySelector<HTMLButtonElement>(
      '[data-testid="library-stack-side-panel"]',
    )!;
    expect(adjacentButton).toBeEnabled();
    expect(adjacentButton).not.toHaveAttribute("tabindex", "-1");
    expect(adjacentButton).not.toHaveClass("pointer-events-none");
    fireEvent.click(adjacentButton);
    expect(onSelectStack).toHaveBeenCalledWith("author:a-101");

    // 先頭 activeIndex=0 では 0..4 の5本のみ描画されること
    rerender(
      <LibraryKineticStage
        depth={2}
        visibleStacks={manySubBays}
        activeIndex={0}
        sortOrder="lastReadDesc"
        isTabletOrWider={false}
        onSelectStack={onSelectStack}
        onStepStack={() => {}}
        onDiveIntoSubBay={() => {}}
        onRiseToL1={() => {}}
        onChangeSortOrder={() => {}}
        onSelectBook={() => {}}
        onOpenManageCollections={() => {}}
      />,
    );
    const edgeUnits = screen.getAllByTestId("library-stack-unit");
    expect(edgeUnits).toHaveLength(5);
    expect(edgeUnits[4]).toHaveAttribute("inert");
  });

  it("R1-13: スワイプ後のクリック抑止がマクロタスクで自動リセットされ、キーボード由来click(detail===0)非抑止・右クリック(button!==0)除外・ステージ外pointerup/pointercancel後非誤回転を検証すること (AC-BS-28)", () => {
    const childButtonClick = vi.fn();
    vi.spyOn(
      VirtualBookShelfTiersModule,
      "VirtualBookShelfTiers",
    ).mockImplementation(() => (
      <button
        type="button"
        data-testid="mock-card-button"
        onClick={childButtonClick}
      >
        作品カード
      </button>
    ));
    vi.spyOn(
      LibraryDirectoryBayListModule,
      "LibraryDirectoryBayList",
    ).mockImplementation(() => null);

    vi.useFakeTimers();
    try {
      const clearTimeoutSpy = vi.spyOn(window, "clearTimeout");
      const onStepStack = vi.fn();
      const { unmount } = render(<L1ReadingDesk onStepStack={onStepStack} />);
      const stage = screen.getByTestId("library-kinetic-stage");
      const cardButton = screen.getByTestId("mock-card-button");

      // 1. スワイプ後にクリックが発火しないケースでもマクロタスク(setTimeout 0)経過後に抑止が自動リセットされること
      dispatchPointer(cardButton, "pointerdown", {
        pointerId: 1,
        clientX: 200,
        clientY: 100,
      });
      dispatchPointer(stage, "pointerup", {
        pointerId: 1,
        clientX: 110,
        clientY: 100,
      });
      expect(onStepStack).toHaveBeenCalledTimes(1);

      act(() => {
        vi.runAllTimers();
      });

      fireEvent.click(cardButton, { detail: 1 });
      expect(childButtonClick).toHaveBeenCalledTimes(1);

      // 2. 抑止ウィンドウ中でもキーボード／A11y 由来の click (detail === 0) は抑止されないこと
      childButtonClick.mockClear();
      dispatchPointer(cardButton, "pointerdown", {
        pointerId: 2,
        clientX: 200,
        clientY: 100,
      });
      dispatchPointer(stage, "pointerup", {
        pointerId: 2,
        clientX: 110,
        clientY: 100,
      });
      fireEvent.click(cardButton, { detail: 0 });
      expect(childButtonClick).toHaveBeenCalledTimes(1);

      // detail === 0 は抑止状態を消費しないため直後のマウスクリック(detail === 1)は抑止され、その後タイマー経過で復帰する
      fireEvent.click(cardButton, { detail: 1 });
      expect(childButtonClick).toHaveBeenCalledTimes(1);

      // 3. 右クリック等 (button !== 0) はスワイプ対象外であること
      onStepStack.mockClear();
      dispatchPointer(stage, "pointerdown", {
        pointerId: 3,
        clientX: 200,
        clientY: 100,
        button: 2,
      });
      dispatchPointer(stage, "pointerup", {
        pointerId: 3,
        clientX: 50,
        clientY: 100,
        button: 2,
      });
      expect(onStepStack).not.toHaveBeenCalled();

      // 4. ステージ外への pointerup / pointercancel リリースで pointerStartRef がクリアされ、その後のステージ内 pointerup で誤回転しないこと
      dispatchPointer(stage, "pointerdown", {
        pointerId: 4,
        clientX: 200,
        clientY: 100,
      });
      // 別 pointerId の window pointerup は無視すること
      dispatchPointer(window, "pointerup", {
        pointerId: 999,
        clientX: 50,
        clientY: 100,
      });
      // 同一 pointerId のステージ外 pointerup でクリアされること
      dispatchPointer(window, "pointerup", {
        pointerId: 4,
        clientX: 50,
        clientY: 100,
      });
      // 後続のステージ内 pointerup で誤回転しないこと
      dispatchPointer(stage, "pointerup", {
        pointerId: 4,
        clientX: 50,
        clientY: 100,
      });
      expect(onStepStack).not.toHaveBeenCalled();

      dispatchPointer(stage, "pointerdown", {
        pointerId: 5,
        clientX: 200,
        clientY: 100,
      });
      dispatchPointer(window, "pointercancel", {
        pointerId: 5,
        clientX: 50,
        clientY: 100,
      });
      dispatchPointer(stage, "pointerup", {
        pointerId: 5,
        clientX: 50,
        clientY: 100,
      });
      expect(onStepStack).not.toHaveBeenCalled();

      // 5. 抑止タイマー予約中にアンマウントした場合に clearTimeout で後片付けされること
      dispatchPointer(cardButton, "pointerdown", {
        pointerId: 6,
        clientX: 200,
        clientY: 100,
      });
      dispatchPointer(stage, "pointerup", {
        pointerId: 6,
        clientX: 110,
        clientY: 100,
      });
      clearTimeoutSpy.mockClear();
      unmount();
      expect(clearTimeoutSpy).toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("横向き狭高モードの5列化（prop注入・matchMedia動的change追従・ワープ5列再計算・matchMedia非サポートフォールバック）とActiveStackHeaderクラス契約を検証すること (AC-BS-37)", () => {
    const shelfSpy = vi
      .spyOn(VirtualBookShelfTiersModule, "VirtualBookShelfTiers")
      .mockImplementation(() => null);
    vi.spyOn(
      LibraryDirectoryBayListModule,
      "LibraryDirectoryBayList",
    ).mockImplementation(() => null);

    const scrollableStacks = createScrollableTestStacks();

    // 1. ActiveStackHeader の .active-stack-header / .active-stack-subtitle クラス付与、
    //    および isCompactLandscape prop 注入による 560px 幅での 4列/5列 切替
    const { rerender, unmount: unmountPropTest } = render(
      <L1ReadingDesk
        visibleStacks={scrollableStacks}
        isTabletOrWider={true}
        isCompactLandscape={false}
      />,
    );
    const stage = screen.getByTestId("library-kinetic-stage");
    const activeHeader = stage.querySelector("header.active-stack-header");
    expect(activeHeader).not.toBeNull();
    const activeSubtitle = activeHeader?.querySelector(
      "p.active-stack-subtitle",
    );
    expect(activeSubtitle).not.toBeNull();
    expect(activeSubtitle).toHaveTextContent(scrollableStacks[0]!.subtitle);
    expect(screen.getByTestId("stage-nav-prev")).toHaveClass(
      "stage-floating-nav",
    );
    expect(screen.getByTestId("stage-nav-next")).toHaveClass(
      "stage-floating-nav",
    );

    expect(shelfSpy.mock.calls.at(-1)?.[0]).toEqual(
      expect.objectContaining({
        virtualWindow: expect.objectContaining({
          columns: 4,
          tierHeightPx: computeBookShelfTierHeightPx(560, 4),
        }),
      }),
    );

    rerender(
      <L1ReadingDesk
        visibleStacks={scrollableStacks}
        isTabletOrWider={true}
        isCompactLandscape={true}
      />,
    );
    expect(shelfSpy.mock.calls.at(-1)?.[0]).toEqual(
      expect.objectContaining({
        virtualWindow: expect.objectContaining({
          columns: 5,
          tierHeightPx: computeBookShelfTierHeightPx(560, 5),
        }),
      }),
    );
    unmountPropTest();

    // 2. pendingWarpScroll が isCompactLandscape=true (560px幅) で 5列・1段高171px 基準の scrollTop を算出すること
    const onShelfScrollTopChange = vi.fn();
    const { unmount: unmountWarp } = render(
      <L1ReadingDesk
        depth={1}
        visibleStacks={scrollableStacks}
        activeIndex={0}
        activeShelfKey="L1:reading-desk"
        isTabletOrWider={true}
        isCompactLandscape={true}
        pendingWarpScroll={{
          nonce: 77,
          shelfKey: "L1:reading-desk",
          seriesId: "scroll-s-20",
        }}
        onShelfScrollTopChange={onShelfScrollTopChange}
      />,
    );
    const expectedWarpScrollTop = computeScrollTopForItemIndex({
      itemIndex: 20,
      totalItemCount: 24,
      columns: 5,
      tierHeightPx: computeBookShelfTierHeightPx(560, 5),
      viewportHeightPx: 760,
      footerHeightPx: BOOK_SHELF_FOOTER_HEIGHT_PX,
    });
    expect(screen.getByTestId("library-active-shelf-scroll").scrollTop).toBe(
      expectedWarpScrollTop,
    );
    expect(onShelfScrollTopChange).toHaveBeenCalledWith(expectedWarpScrollTop);
    unmountWarp();

    // 3. matchMedia(COMPACT_LANDSCAPE_MEDIA_QUERY) の初期評価・動的 change イベント追従・アンマウント時クリーンアップ
    const originalMatchMedia = window.matchMedia;
    let compactMatches = false;
    let compactChangeListener: (() => void) | null = null;
    const compactRemoveListenerSpy = vi.fn();
    const matchMediaMock = vi.fn().mockImplementation((query: string) => {
      if (query === COMPACT_LANDSCAPE_MEDIA_QUERY) {
        return {
          get matches() {
            return compactMatches;
          },
          addEventListener: (_event: string, listener: () => void) => {
            compactChangeListener = listener;
          },
          removeEventListener: compactRemoveListenerSpy,
        };
      }
      return {
        matches: false,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      };
    });
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      writable: true,
      value: matchMediaMock,
    });

    try {
      shelfSpy.mockClear();
      const { unmount: unmountMedia } = render(
        <L1ReadingDesk
          visibleStacks={scrollableStacks}
          isTabletOrWider={true}
          isCompactLandscape={undefined}
        />,
      );
      expect(matchMediaMock).toHaveBeenCalledWith(
        COMPACT_LANDSCAPE_MEDIA_QUERY,
      );
      expect(shelfSpy.mock.calls.at(-1)?.[0]).toEqual(
        expect.objectContaining({
          virtualWindow: expect.objectContaining({
            columns: 4,
          }),
        }),
      );

      // 横向き狭高へ変化 → 5列へ追従
      expect(compactChangeListener).not.toBeNull();
      compactMatches = true;
      act(() => {
        compactChangeListener!();
      });
      expect(shelfSpy.mock.calls.at(-1)?.[0]).toEqual(
        expect.objectContaining({
          virtualWindow: expect.objectContaining({
            columns: 5,
          }),
        }),
      );

      // 縦画面へ復帰 → 4列へ追従
      compactMatches = false;
      act(() => {
        compactChangeListener!();
      });
      expect(shelfSpy.mock.calls.at(-1)?.[0]).toEqual(
        expect.objectContaining({
          virtualWindow: expect.objectContaining({
            columns: 4,
          }),
        }),
      );

      unmountMedia();
      expect(compactRemoveListenerSpy).toHaveBeenCalledWith(
        "change",
        compactChangeListener,
      );

      // 4. matchMedia 非サポート環境フォールバック（isCompactLandscape 未指定でも安全に 4列）
      Object.defineProperty(window, "matchMedia", {
        configurable: true,
        writable: true,
        value: undefined,
      });
      shelfSpy.mockClear();
      render(
        <L1ReadingDesk
          visibleStacks={scrollableStacks}
          isTabletOrWider={true}
          isCompactLandscape={undefined}
        />,
      );
      expect(shelfSpy.mock.calls.at(-1)?.[0]).toEqual(
        expect.objectContaining({
          virtualWindow: expect.objectContaining({
            columns: 4,
          }),
        }),
      );
    } finally {
      Object.defineProperty(window, "matchMedia", {
        configurable: true,
        writable: true,
        value: originalMatchMedia,
      });
    }
  });
});
