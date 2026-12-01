import { composeStories } from "@storybook/react";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LibraryBreadcrumbBar } from "./LibraryBreadcrumbBar";
import * as stories from "./LibraryBreadcrumbBar.stories";

const { WingMode, AllFilteredMode } = composeStories(stories);

describe("LibraryBreadcrumbBar", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("全Storybookストーリーとデフォルトフォールバックを描画し、館内・全館絞り込みパンくず表示を検証すること (AC-BS-24)", () => {
    const { unmount: unmountWing } = render(<WingMode />);
    const nav = screen.getByTestId("library-breadcrumb-bar");
    expect(nav.tagName).toBe("NAV");
    expect(nav).toHaveAttribute("aria-label", "書庫ナビゲーション");
    expect(screen.getByTestId("breadcrumb-entrance-button")).toHaveTextContent(
      "エントランス",
    );
    expect(nav).toHaveTextContent("›");
    expect(nav).toHaveTextContent("📚 マンガ館");
    unmountWing();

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
});
