import { composeStories } from "@storybook/react";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as stories from "./LibraryNeighborNavBar.stories";

const { MiddleStack, FirstStack, LastStack, SingleStack } =
  composeStories(stories);

describe("LibraryNeighborNavBar", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("全Storybookストーリーを描画し、左右2分割ナビと端到達時の無効化表示を検証すること (AC-BS-27)", () => {
    const { unmount: unmountMiddle } = render(<MiddleStack />);
    const navBar = screen.getByTestId("library-neighbor-nav");
    expect(navBar).toBeInTheDocument();
    expect(navBar).toHaveClass("neighbor-nav");
    const prevButton = screen.getByTestId("neighbor-nav-prev");
    const nextButton = screen.getByTestId("neighbor-nav-next");
    expect(prevButton).toBeEnabled();
    expect(prevButton).toHaveTextContent("‹");
    expect(prevButton).toHaveTextContent("閲覧デスク");
    expect(nextButton).toBeEnabled();
    expect(nextButton).toHaveTextContent("ジャンル書架");
    expect(nextButton).toHaveTextContent("›");
    unmountMiddle();

    const { unmount: unmountFirst } = render(<FirstStack />);
    expect(screen.getByTestId("neighbor-nav-prev")).toBeDisabled();
    expect(screen.getByTestId("neighbor-nav-prev")).toHaveTextContent(
      "— 左端 —",
    );
    expect(screen.getByTestId("neighbor-nav-next")).toBeEnabled();
    expect(screen.getByTestId("neighbor-nav-next")).toHaveTextContent(
      "タイトル五十音書架",
    );
    unmountFirst();

    const { unmount: unmountLast } = render(<LastStack />);
    expect(screen.getByTestId("neighbor-nav-prev")).toBeEnabled();
    expect(screen.getByTestId("neighbor-nav-prev")).toHaveTextContent(
      "レーベル書架",
    );
    expect(screen.getByTestId("neighbor-nav-next")).toBeDisabled();
    expect(screen.getByTestId("neighbor-nav-next")).toHaveTextContent(
      "— 右端 —",
    );
    unmountLast();

    render(<SingleStack />);
    expect(screen.getByTestId("neighbor-nav-prev")).toBeDisabled();
    expect(screen.getByTestId("neighbor-nav-next")).toBeDisabled();
  });

  it("左右ボタン押下で onStepPrev / onStepNext を呼び出すこと (AC-BS-27)", async () => {
    const user = userEvent.setup();
    const onStepPrev = vi.fn();
    const onStepNext = vi.fn();

    render(<MiddleStack onStepPrev={onStepPrev} onStepNext={onStepNext} />);

    await user.click(screen.getByTestId("neighbor-nav-prev"));
    expect(onStepPrev).toHaveBeenCalledTimes(1);

    await user.click(screen.getByTestId("neighbor-nav-next"));
    expect(onStepNext).toHaveBeenCalledTimes(1);
  });
});
