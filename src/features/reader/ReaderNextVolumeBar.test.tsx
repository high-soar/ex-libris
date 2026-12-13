import { composeStories } from "@storybook/react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ReaderNextVolumeBar } from "./ReaderNextVolumeBar";
import * as stories from "./ReaderNextVolumeBar.stories";

const { Hidden, Visible, LongLabel, Disabled } = composeStories(stories);

describe("ReaderNextVolumeBar", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("HiddenストーリーおよびnextVolumeLabel=null時はバーを描画せずnullを返すこと (AC-RD-32)", () => {
    const { unmount } = render(<Hidden />);
    expect(
      screen.queryByTestId("reader-next-volume-bar"),
    ).not.toBeInTheDocument();
    unmount();

    render(
      <ReaderNextVolumeBar
        isVisible={true}
        nextVolumeLabel={null}
        onNavigateNextVolume={vi.fn()}
        onDismiss={vi.fn()}
      />,
    );
    expect(
      screen.queryByTestId("reader-next-volume-bar"),
    ).not.toBeInTheDocument();
  });

  it("Visible・LongLabelストーリーでセーフエリア余白・CTA文言・閉じるボタン・長大ラベル省略を描画すること (AC-RD-32)", () => {
    const { unmount } = render(<Visible />);

    const bar = screen.getByTestId("reader-next-volume-bar");
    expect(bar).toBeVisible();
    expect(bar).toHaveStyle({
      paddingBottom: "calc(1rem + env(safe-area-inset-bottom, 0px))",
    });
    expect(bar.style.paddingBottom).toContain("safe-area-inset-bottom");

    const cta = screen.getByTestId("reader-next-volume-cta");
    expect(cta).toHaveTextContent("次の巻へ：第02巻");
    expect(cta).toBeEnabled();
    expect(cta).toHaveClass("touch-manipulation", "truncate");

    const dismiss = screen.getByTestId("reader-next-volume-dismiss");
    expect(dismiss).toHaveAttribute("aria-label", "次の巻バーを閉じる");
    expect(dismiss).toBeEnabled();
    expect(dismiss).toHaveClass("touch-manipulation");
    unmount();

    render(<LongLabel />);
    const longCta = screen.getByTestId("reader-next-volume-cta");
    expect(longCta).toHaveTextContent(
      "次の巻へ：第12巻 特装版 とても長いサブタイトル付きのボリュームラベル完全版",
    );
    expect(longCta).toHaveClass("min-w-0", "truncate");
  });

  it("DisabledストーリーでCTAと閉じるボタンが無効化され押下してもコールバックが呼ばれないこと (AC-RD-32)", async () => {
    const user = userEvent.setup();
    const onNavigateNextVolume = vi.fn();
    const onDismiss = vi.fn();

    render(
      <Disabled
        onNavigateNextVolume={onNavigateNextVolume}
        onDismiss={onDismiss}
      />,
    );

    const cta = screen.getByTestId("reader-next-volume-cta");
    const dismiss = screen.getByTestId("reader-next-volume-dismiss");
    expect(cta).toBeDisabled();
    expect(dismiss).toBeDisabled();

    await user.click(cta);
    await user.click(dismiss);
    expect(onNavigateNextVolume).not.toHaveBeenCalled();
    expect(onDismiss).not.toHaveBeenCalled();
  });

  it("CTA押下でonNavigateNextVolume・×押下でonDismissを呼び、ポインター/クリック/ホイールイベントを背面へ伝播させないこと (AC-RD-32)", async () => {
    const user = userEvent.setup();
    const onNavigateNextVolume = vi.fn();
    const onDismiss = vi.fn();
    const parentClick = vi.fn();
    const parentPointerDown = vi.fn();
    const parentPointerMove = vi.fn();
    const parentPointerUp = vi.fn();
    const parentPointerCancel = vi.fn();
    const parentWheel = vi.fn();

    render(
      <div
        onClick={parentClick}
        onPointerDown={parentPointerDown}
        onPointerMove={parentPointerMove}
        onPointerUp={parentPointerUp}
        onPointerCancel={parentPointerCancel}
        onWheel={parentWheel}
      >
        <Visible
          onNavigateNextVolume={onNavigateNextVolume}
          onDismiss={onDismiss}
        />
      </div>,
    );

    const bar = screen.getByTestId("reader-next-volume-bar");
    fireEvent.pointerDown(bar);
    fireEvent.pointerMove(bar);
    fireEvent.pointerUp(bar);
    fireEvent.pointerCancel(bar);
    fireEvent.wheel(bar);
    fireEvent.click(bar);

    await user.click(screen.getByTestId("reader-next-volume-cta"));
    expect(onNavigateNextVolume).toHaveBeenCalledTimes(1);

    await user.click(screen.getByTestId("reader-next-volume-dismiss"));
    expect(onDismiss).toHaveBeenCalledTimes(1);

    expect(parentClick).not.toHaveBeenCalled();
    expect(parentPointerDown).not.toHaveBeenCalled();
    expect(parentPointerMove).not.toHaveBeenCalled();
    expect(parentPointerUp).not.toHaveBeenCalled();
    expect(parentPointerCancel).not.toHaveBeenCalled();
    expect(parentWheel).not.toHaveBeenCalled();
  });
});
