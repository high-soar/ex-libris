import { composeStories } from "@storybook/react";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LibraryBreadcrumbBar } from "./LibraryBreadcrumbBar";
import * as stories from "./LibraryBreadcrumbBar.stories";

const { WingMode, WingL1Mode, WingL2Mode, AllFilteredMode } =
  composeStories(stories);

describe("LibraryBreadcrumbBar", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("全Storybookストーリーとデフォルトフォールバックを描画し、館内 L1/L2・全館絞り込みパンくず表示を検証すること (AC-BS-24, AC-BS-28)", () => {
    const { unmount: unmountWing } = render(<WingMode />);
    const nav = screen.getByTestId("library-breadcrumb-bar");
    expect(nav.tagName).toBe("NAV");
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
