import { composeStories } from "@storybook/react";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as stories from "./LibraryQuickRail.stories";

const { L1Stacks, L2SubBays } = composeStories(stories);

describe("LibraryQuickRail", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("全Storybookストーリーを描画し、書架ボタン一覧と aria-current を検証すること (AC-BS-27)", () => {
    const { unmount } = render(<L1Stacks />);
    const quickRail = screen.getByTestId("library-quick-rail");
    expect(quickRail).toBeInTheDocument();
    expect(quickRail).toHaveClass("library-quick-rail");
    const items = screen.getAllByTestId("quick-rail-item");
    expect(items).toHaveLength(6);
    for (const item of items) {
      expect(item).toHaveClass("quick-rail-chip");
    }
    expect(items[0]).toHaveAttribute("data-stack-id", "reading-desk");
    expect(items[0]).not.toHaveAttribute("aria-current");
    expect(items[1]).toHaveAttribute("data-stack-id", "title-kana");
    expect(items[1]).toHaveTextContent("タイトル五十音書架");
    expect(items[1]).not.toHaveAttribute("aria-current");
    expect(items[2]).toHaveAttribute("data-stack-id", "genre");
    expect(items[2]).toHaveAttribute("aria-current", "true");
    expect(items[2]).toHaveTextContent("ジャンル書架");
    unmount();

    render(<L2SubBays />);
    const l2Items = screen.getAllByTestId("quick-rail-item");
    expect(l2Items).toHaveLength(4);
    expect(l2Items[1]).toHaveAttribute("data-stack-id", "genre:SF");
    expect(l2Items[1]).toHaveAttribute("aria-current", "true");
  });

  it("書架ボタン押下で onSelectStack に該当 stackId を通知すること (AC-BS-27)", async () => {
    const user = userEvent.setup();
    const onSelectStack = vi.fn();

    render(<L1Stacks onSelectStack={onSelectStack} />);

    const items = screen.getAllByTestId("quick-rail-item");
    await user.click(items[5]!);
    expect(onSelectStack).toHaveBeenCalledTimes(1);
    expect(onSelectStack).toHaveBeenCalledWith("my-shelves");
  });

  it("アクティブ書架切替時に scrollIntoView を呼び出し、prefersReducedMotion に応じて behavior を切り替えること (AC-BS-27)", () => {
    const scrollIntoViewMock = vi.fn();
    const originalScrollIntoView = HTMLElement.prototype.scrollIntoView;
    HTMLElement.prototype.scrollIntoView = scrollIntoViewMock;

    try {
      const { rerender } = render(
        <L1Stacks activeStackId="reading-desk" prefersReducedMotion={false} />,
      );
      expect(scrollIntoViewMock).toHaveBeenCalledWith({
        behavior: "smooth",
        inline: "center",
        block: "nearest",
      });

      scrollIntoViewMock.mockClear();
      rerender(<L1Stacks activeStackId="author" prefersReducedMotion={true} />);
      expect(scrollIntoViewMock).toHaveBeenCalledWith({
        behavior: "auto",
        inline: "center",
        block: "nearest",
      });

      // 存在しない activeStackId でもクラッシュしないこと
      scrollIntoViewMock.mockClear();
      rerender(<L1Stacks activeStackId="non-existent" />);
      expect(scrollIntoViewMock).not.toHaveBeenCalled();
    } finally {
      HTMLElement.prototype.scrollIntoView = originalScrollIntoView;
    }
  });
});
