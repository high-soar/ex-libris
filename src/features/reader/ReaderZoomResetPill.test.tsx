import { composeStories } from "@storybook/react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MIN_ZOOM } from "../../webgl/cameraTransform";
import { ReaderZoomResetPill } from "./ReaderZoomResetPill";
import * as stories from "./ReaderZoomResetPill.stories";

const { Hidden, Zoomed2x, ZoomedWithHudOpen } = composeStories(stories);

describe("ReaderZoomResetPill", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("HiddenストーリーおよびMIN_ZOOM以下・非有限値指定時はピルを描画せずnullを返すこと (AC-RD-29)", () => {
    const { unmount } = render(<Hidden />);
    expect(
      screen.queryByTestId("reader-zoom-reset-pill"),
    ).not.toBeInTheDocument();
    unmount();

    for (const invalidOrBaseZoom of [
      MIN_ZOOM,
      0.5,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
    ]) {
      const { unmount: unmountCase } = render(
        <ReaderZoomResetPill
          zoom={invalidOrBaseZoom}
          isHudOpen={false}
          onResetZoom={vi.fn()}
        />,
      );
      expect(
        screen.queryByTestId("reader-zoom-reset-pill"),
      ).not.toBeInTheDocument();
      unmountCase();
    }
  });

  it("Zoomed2xおよびZoomedWithHudOpenストーリーで倍率表記・属性・HUD開閉に応じたtop位置を切り替えること (AC-RD-29)", () => {
    const { unmount } = render(<Zoomed2x />);

    const pillClosedHud = screen.getByTestId("reader-zoom-reset-pill");
    expect(pillClosedHud).toBeVisible();
    expect(pillClosedHud).toHaveAttribute("type", "button");
    expect(pillClosedHud).toHaveAttribute("aria-label", "等倍表示に戻す");
    expect(pillClosedHud).toHaveAttribute("data-zoom", "2.00");
    expect(pillClosedHud).toHaveAttribute("data-hud-offset", "false");
    expect(pillClosedHud).toHaveTextContent("2.0×");
    expect(pillClosedHud).toHaveTextContent("等倍");
    expect(pillClosedHud).toHaveStyle({
      top: "calc(0.75rem + env(safe-area-inset-top, 0px))",
    });
    expect(pillClosedHud.style.top).toContain("0.75rem");
    expect(pillClosedHud.style.top).toContain("safe-area-inset-top");
    expect(pillClosedHud).toHaveClass(
      "absolute",
      "left-1/2",
      "z-20",
      "-translate-x-1/2",
      "rounded-full",
      "touch-manipulation",
    );
    unmount();

    const { unmount: unmountOpenHud } = render(<ZoomedWithHudOpen />);
    const pillOpenHud = screen.getByTestId("reader-zoom-reset-pill");
    expect(pillOpenHud).toBeVisible();
    expect(pillOpenHud).toHaveAttribute("data-zoom", "2.50");
    expect(pillOpenHud).toHaveAttribute("data-hud-offset", "true");
    expect(pillOpenHud).toHaveTextContent("2.5×");
    expect(pillOpenHud).toHaveTextContent("等倍");
    expect(pillOpenHud).toHaveStyle({
      top: "calc(4.5rem + env(safe-area-inset-top, 0px))",
    });
    expect(pillOpenHud.style.top).toContain("4.5rem");
    expect(pillOpenHud.style.top).toContain("safe-area-inset-top");
    unmountOpenHud();

    // MIN_ZOOM 直上 (1.01) 境界表示と MAX_ZOOM 超 (5.20 -> 4.0×クランプ) 境界確認
    const { rerender } = render(
      <ReaderZoomResetPill
        zoom={1.01}
        isHudOpen={false}
        onResetZoom={vi.fn()}
      />,
    );
    const minAbovePill = screen.getByTestId("reader-zoom-reset-pill");
    expect(minAbovePill).toHaveAttribute("data-zoom", "1.01");
    expect(minAbovePill).toHaveTextContent("1.0×");

    rerender(
      <ReaderZoomResetPill zoom={5.2} isHudOpen={true} onResetZoom={vi.fn()} />,
    );
    const clampedMaxPill = screen.getByTestId("reader-zoom-reset-pill");
    expect(clampedMaxPill).toHaveAttribute("data-zoom", "5.20");
    expect(clampedMaxPill).toHaveTextContent("4.0×");
  });

  it("ピル上の全ポインター・ホイール・クリックイベントを背面へ伝播させず、クリックでonResetZoomを呼び出すこと (AC-RD-29)", async () => {
    const user = userEvent.setup();
    const onResetZoom = vi.fn();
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
        <Zoomed2x onResetZoom={onResetZoom} />
      </div>,
    );

    const pill = screen.getByTestId("reader-zoom-reset-pill");

    fireEvent.pointerDown(pill);
    fireEvent.pointerMove(pill);
    fireEvent.pointerUp(pill);
    fireEvent.pointerCancel(pill);
    fireEvent.wheel(pill);
    expect(onResetZoom).not.toHaveBeenCalled();

    await user.click(pill);
    expect(onResetZoom).toHaveBeenCalledTimes(1);

    expect(parentClick).not.toHaveBeenCalled();
    expect(parentPointerDown).not.toHaveBeenCalled();
    expect(parentPointerMove).not.toHaveBeenCalled();
    expect(parentPointerUp).not.toHaveBeenCalled();
    expect(parentPointerCancel).not.toHaveBeenCalled();
    expect(parentWheel).not.toHaveBeenCalled();
  });
});
