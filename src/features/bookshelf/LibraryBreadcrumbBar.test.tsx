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
import {
  LibraryBreadcrumbBar,
  computeBreadcrumbScrollOverflow,
} from "./LibraryBreadcrumbBar";
import * as stories from "./LibraryBreadcrumbBar.stories";

const {
  WingMode,
  WingL1Mode,
  WingL2Mode,
  WingL2OverflowFade,
  AllFilteredMode,
} = composeStories(stories);

describe("LibraryBreadcrumbBar", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("全Storybookストーリーとデフォルトフォールバックを描画し、館内 L1/L2・横溢れ・全館絞り込みパンくず表示を検証すること (AC-BS-24, AC-BS-28)", () => {
    const { unmount: unmountWing } = render(<WingMode />);
    const nav = screen.getByTestId("library-breadcrumb-bar");
    expect(nav.tagName).toBe("NAV");
    expect(nav).toHaveClass("library-breadcrumb-bar");
    expect(nav).toHaveAttribute("aria-label", "書庫ナビゲーション");
    expect(screen.getByTestId("breadcrumb-entrance-button")).toHaveTextContent(
      "エントランス",
    );
    expect(nav).toHaveTextContent("›");
    expect(nav).toHaveTextContent("📚 マンガ館");
    expect(
      screen.queryByTestId("breadcrumb-up-level-button"),
    ).not.toBeInTheDocument();
    unmountWing();

    const { unmount: unmountL1 } = render(<WingL1Mode />);
    const l1Nav = screen.getByTestId("library-breadcrumb-bar");
    expect(l1Nav).toHaveTextContent("エントランス");
    expect(l1Nav).toHaveTextContent("📚 マンガ館");
    expect(l1Nav).toHaveTextContent("閲覧デスク");
    expect(
      screen.queryByTestId("breadcrumb-up-level-button"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByTestId("breadcrumb-parent-stack-button"),
    ).not.toBeInTheDocument();
    unmountL1();

    const { unmount: unmountL2 } = render(<WingL2Mode />);
    const l2Nav = screen.getByTestId("library-breadcrumb-bar");
    expect(l2Nav).toHaveTextContent("エントランス");
    expect(screen.getByTestId("breadcrumb-wing-root-button")).toHaveTextContent(
      "📚 マンガ館",
    );
    expect(
      screen.getByTestId("breadcrumb-parent-stack-button"),
    ).toHaveTextContent("ジャンル書架");
    expect(l2Nav).toHaveTextContent("ファンタジー");
    expect(screen.getByTestId("breadcrumb-up-level-button")).toHaveTextContent(
      "↑ 上へ",
    );
    unmountL2();

    const { unmount: unmountOverflow } = render(<WingL2OverflowFade />);
    const overflowNav = screen.getByTestId("library-breadcrumb-bar");
    expect(screen.getByTestId("breadcrumb-wing-root-button")).toHaveTextContent(
      "📚 テストああああああああああああ",
    );
    expect(
      screen.getByTestId("breadcrumb-parent-stack-button"),
    ).toHaveTextContent("ジャンル書架");
    expect(overflowNav).toHaveTextContent("青年");
    unmountOverflow();

    const { unmount: unmountAll } = render(<AllFilteredMode />);
    const allNav = screen.getByTestId("library-breadcrumb-bar");
    expect(allNav).toHaveTextContent("エントランス");
    expect(allNav).toHaveTextContent("›");
    expect(allNav).toHaveTextContent("🔍 全館絞り込み");
    unmountAll();

    // wingIcon / wingName 省略時のデフォルトフォールバック検証
    render(<LibraryBreadcrumbBar mode="wing" onReturnToEntrance={() => {}} />);
    expect(screen.getByTestId("library-breadcrumb-bar")).toHaveTextContent(
      "📚",
    );
  });

  it("末尾の現在階層セグメント(aria-current='page')4パターンすべてでmin-w-0/truncateを使わずshrink-0で潰れず横スクロール可能にすること (AC-BS-24)", () => {
    const assertCurrentSegmentNotTruncated = () => {
      const currentEl = screen
        .getByTestId("library-breadcrumb-bar")
        .querySelector('[aria-current="page"]');
      expect(currentEl).not.toBeNull();
      expect(currentEl).toHaveClass("shrink-0");
      expect(currentEl).not.toHaveClass("min-w-0");
      expect(currentEl).not.toHaveClass("truncate");
    };

    const { unmount: unmountWing } = render(<WingMode />);
    assertCurrentSegmentNotTruncated();
    unmountWing();

    const { unmount: unmountL1 } = render(<WingL1Mode />);
    assertCurrentSegmentNotTruncated();
    unmountL1();

    const { unmount: unmountL2 } = render(<WingL2Mode />);
    assertCurrentSegmentNotTruncated();
    unmountL2();

    render(<AllFilteredMode />);
    assertCurrentSegmentNotTruncated();
  });

  it("computeBreadcrumbScrollOverflowで1px許容誤差付きの左右溢れ判定を正しく行うこと", () => {
    expect(
      computeBreadcrumbScrollOverflow({
        scrollLeft: 0,
        clientWidth: 200,
        scrollWidth: 200,
      }),
    ).toEqual({ hasLeftOverflow: false, hasRightOverflow: false });

    expect(
      computeBreadcrumbScrollOverflow({
        scrollLeft: 1,
        clientWidth: 200,
        scrollWidth: 201,
      }),
    ).toEqual({ hasLeftOverflow: false, hasRightOverflow: false });

    expect(
      computeBreadcrumbScrollOverflow({
        scrollLeft: 0,
        clientWidth: 200,
        scrollWidth: 320,
      }),
    ).toEqual({ hasLeftOverflow: false, hasRightOverflow: true });

    expect(
      computeBreadcrumbScrollOverflow({
        scrollLeft: 40,
        clientWidth: 200,
        scrollWidth: 320,
      }),
    ).toEqual({ hasLeftOverflow: true, hasRightOverflow: true });

    expect(
      computeBreadcrumbScrollOverflow({
        scrollLeft: 119,
        clientWidth: 200,
        scrollWidth: 320,
      }),
    ).toEqual({ hasLeftOverflow: true, hasRightOverflow: false });
  });

  it("横スクロール溢れ時にResizeObserver・onScrollで左右フェードグラデーションを表示/非表示切替し、ResizeObserver未定義環境でも動作すること", () => {
    let observerCallback: ResizeObserverCallback | null = null;
    const observeSpy = vi.fn();
    const disconnectSpy = vi.fn();

    class MockResizeObserver {
      constructor(callback: ResizeObserverCallback) {
        observerCallback = callback;
      }
      observe = observeSpy;
      unobserve = vi.fn();
      disconnect = disconnectSpy;
    }

    vi.stubGlobal("ResizeObserver", MockResizeObserver);

    let mockScrollLeft = 0;
    let mockClientWidth = 200;
    let mockScrollWidth = 360;

    vi.spyOn(HTMLElement.prototype, "scrollLeft", "get").mockImplementation(
      () => mockScrollLeft,
    );
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(
      () => mockClientWidth,
    );
    vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockImplementation(
      () => mockScrollWidth,
    );

    const { unmount } = render(<WingL2OverflowFade />);
    const scrollEl = screen.getByTestId(
      "breadcrumb-entrance-button",
    ).parentElement!;

    expect(observeSpy).toHaveBeenCalledWith(scrollEl);
    expect(
      screen.queryByTestId("breadcrumb-fade-left"),
    ).not.toBeInTheDocument();
    const rightFade = screen.getByTestId("breadcrumb-fade-right");
    expect(rightFade).toHaveAttribute("aria-hidden", "true");
    expect(rightFade).toHaveClass("pointer-events-none");

    // 中央へスクロール → 左右フェード表示
    mockScrollLeft = 50;
    fireEvent.scroll(scrollEl);
    const leftFade = screen.getByTestId("breadcrumb-fade-left");
    expect(leftFade).toHaveAttribute("aria-hidden", "true");
    expect(leftFade).toHaveClass("pointer-events-none");
    expect(screen.getByTestId("breadcrumb-fade-right")).toBeInTheDocument();

    // 右端へ到達 → 左フェードのみ表示
    mockScrollLeft = 160;
    fireEvent.scroll(scrollEl);
    expect(screen.getByTestId("breadcrumb-fade-left")).toBeInTheDocument();
    expect(
      screen.queryByTestId("breadcrumb-fade-right"),
    ).not.toBeInTheDocument();

    // ResizeObserver で幅拡大（溢れ解消） → 左右フェード非表示
    mockScrollLeft = 0;
    mockClientWidth = 400;
    mockScrollWidth = 360;
    act(() => {
      observerCallback?.([], {} as ResizeObserver);
    });
    expect(
      screen.queryByTestId("breadcrumb-fade-left"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByTestId("breadcrumb-fade-right"),
    ).not.toBeInTheDocument();

    unmount();
    expect(disconnectSpy).toHaveBeenCalledTimes(1);

    // ResizeObserver 未定義環境でもクラッシュせず onScroll で溢れ検出できること
    vi.stubGlobal("ResizeObserver", undefined);
    mockScrollLeft = 0;
    mockClientWidth = 200;
    mockScrollWidth = 360;
    render(<WingL2OverflowFade />);
    expect(screen.getByTestId("breadcrumb-fade-right")).toBeInTheDocument();
  });

  it("先頭のエントランスボタン押下で onReturnToEntrance を呼び出すこと (AC-BS-24)", async () => {
    const user = userEvent.setup();
    const onReturnToEntrance = vi.fn();

    render(<WingMode onReturnToEntrance={onReturnToEntrance} />);

    await user.click(screen.getByTestId("breadcrumb-entrance-button"));
    expect(onReturnToEntrance).toHaveBeenCalledTimes(1);
  });

  it("L2 表示時の館名ボタン・親L1ボタン・↑ 上へボタン押下で各コールバックを呼び出し ref を接続すること (AC-BS-28)", async () => {
    const user = userEvent.setup();
    const onReturnToEntrance = vi.fn();
    const onRiseToWingRoot = vi.fn();
    const onRiseToL1 = vi.fn();
    const upLevelButtonRef = createRef<HTMLButtonElement>();

    render(
      <WingL2Mode
        onReturnToEntrance={onReturnToEntrance}
        onRiseToWingRoot={onRiseToWingRoot}
        onRiseToL1={onRiseToL1}
        upLevelButtonRef={upLevelButtonRef}
      />,
    );

    expect(upLevelButtonRef.current).toBe(
      screen.getByTestId("breadcrumb-up-level-button"),
    );

    await user.click(screen.getByTestId("breadcrumb-wing-root-button"));
    expect(onRiseToWingRoot).toHaveBeenCalledTimes(1);

    await user.click(screen.getByTestId("breadcrumb-parent-stack-button"));
    expect(onRiseToL1).toHaveBeenCalledTimes(1);

    await user.click(screen.getByTestId("breadcrumb-up-level-button"));
    expect(onRiseToL1).toHaveBeenCalledTimes(2);

    await user.click(screen.getByTestId("breadcrumb-entrance-button"));
    expect(onReturnToEntrance).toHaveBeenCalledTimes(1);
  });
});
