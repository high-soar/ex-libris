import { composeStories } from "@storybook/react";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LibraryLocalArchiveCard } from "./LibraryLocalArchiveCard";
import * as stories from "./LibraryLocalArchiveCard.stories";

const { Default, DragActive } = composeStories(stories);

describe("LibraryLocalArchiveCard", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("全Storybookストーリーおよび isDragActive 省略時を描画し、ローカルZIPボタンとドラッグ状態を検証すること (AC-BS-22)", () => {
    const { unmount: unmountDefault } = render(<Default />);
    const defaultCard = screen.getByTestId("library-local-archive-card");
    expect(defaultCard).toHaveAttribute("data-drag-active", "false");
    const button = screen.getByTestId("open-local-zip-button");
    expect(button).toHaveTextContent("端末内の ZIP / CBZ を開く");
    expect(button).toHaveClass("touch-manipulation");
    unmountDefault();

    const { unmount: unmountDrag } = render(<DragActive />);
    expect(screen.getByTestId("library-local-archive-card")).toHaveAttribute(
      "data-drag-active",
      "true",
    );
    unmountDrag();

    render(<LibraryLocalArchiveCard onOpenLocalZip={() => {}} />);
    expect(screen.getByTestId("library-local-archive-card")).toHaveAttribute(
      "data-drag-active",
      "false",
    );
  });

  it("ローカルZIPボタン押下で onOpenLocalZip を呼び出すこと (AC-BS-22)", async () => {
    const user = userEvent.setup();
    const onOpenLocalZip = vi.fn();

    render(<Default onOpenLocalZip={onOpenLocalZip} />);

    await user.click(screen.getByTestId("open-local-zip-button"));
    expect(onOpenLocalZip).toHaveBeenCalledTimes(1);
  });
});
