import { composeStories } from "@storybook/react";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ReaderTapZoneDiagram } from "./ReaderTapZoneDiagram";
import * as stories from "./ReaderTapZoneDiagram.stories";
import type { TapZoneCellAction, TapZoneGrid } from "./types";

const {
  StandardRtl,
  StandardLtr,
  RightHanded,
  LeftHanded,
  CustomInteractive,
  InteractiveWithHudGuard,
  SpreadHintHidden,
} = composeStories(stories);

function expectGridCells(
  expectedActions: TapZoneGrid,
  expectedTagName: "DIV" | "BUTTON",
): void {
  const expectedLabels: Record<TapZoneCellAction, string> = {
    next: "次へ",
    prev: "前へ",
    "toggle-hud": "HUD開閉",
    "toggle-temp-spread": "一時見開き",
    "next-volume": "次の巻",
    "prev-volume": "前の巻",
    none: "無操作",
  };
  for (let i = 0; i < 9; i += 1) {
    const cell = screen.getByTestId(`tap-zone-cell-${i}`);
    expect(cell.tagName).toBe(expectedTagName);
    expect(cell).toHaveAttribute("data-cell-action", expectedActions[i]);
    expect(cell).toHaveTextContent(expectedLabels[expectedActions[i]]);
  }
}

describe("ReaderTapZoneDiagram", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("StandardRtlとStandardLtrストーリーで3×3比率グリッド・9セルdata属性・RTL/LTR左右反転を描画すること (AC-RD-23, AC-RD-25, AC-ST-16)", () => {
    const { unmount: unmountRtl } = render(<StandardRtl />);

    const rtlDiagram = screen.getByTestId("reader-tap-zone-diagram");
    expect(rtlDiagram).toHaveAttribute("data-tap-preset", "standard");
    expect(rtlDiagram).toHaveAttribute("data-reading-direction", "rtl");
    expect(rtlDiagram).toHaveAttribute("data-interactive", "false");
    expect(rtlDiagram).toHaveTextContent("右開き (RTL)");
    expect(rtlDiagram).toHaveTextContent("標準");
    expect(
      rtlDiagram.querySelector(
        ".grid-cols-\\[30\\%_40\\%_30\\%\\].grid-rows-\\[30\\%_40\\%_30\\%\\]",
      ),
    ).not.toBeNull();

    expectGridCells(
      [
        "next",
        "toggle-hud",
        "prev",
        "next",
        "toggle-hud",
        "prev",
        "next",
        "toggle-temp-spread",
        "prev",
      ],
      "DIV",
    );
    expect(rtlDiagram).toHaveTextContent("見開き時はHUD開閉");
    expect(
      screen.queryByTestId("tap-zone-hud-guard-notice"),
    ).not.toBeInTheDocument();
    unmountRtl();

    render(<StandardLtr />);
    const ltrDiagram = screen.getByTestId("reader-tap-zone-diagram");
    expect(ltrDiagram).toHaveAttribute("data-tap-preset", "standard");
    expect(ltrDiagram).toHaveAttribute("data-reading-direction", "ltr");
    expect(ltrDiagram).toHaveAttribute("data-interactive", "false");
    expect(ltrDiagram).toHaveTextContent("左開き (LTR)");
    expectGridCells(
      [
        "prev",
        "toggle-hud",
        "next",
        "prev",
        "toggle-hud",
        "next",
        "prev",
        "toggle-temp-spread",
        "next",
      ],
      "DIV",
    );
  });

  it("RightHandedとLeftHandedストーリーで片手L字3×3配置を描画し、LTR設定時でも左右反転しないこと (AC-RD-30, AC-ST-16)", () => {
    const { unmount: unmountRight } = render(<RightHanded />);
    const rightDiagram = screen.getByTestId("reader-tap-zone-diagram");
    expect(rightDiagram).toHaveAttribute("data-tap-preset", "right-handed");
    expect(rightDiagram).toHaveTextContent("右手片手");
    const expectedRight: TapZoneGrid = [
      "prev",
      "toggle-temp-spread",
      "next",
      "prev",
      "toggle-hud",
      "next",
      "prev",
      "next",
      "next",
    ];
    expectGridCells(expectedRight, "DIV");
    unmountRight();

    const { unmount: unmountLeft } = render(<LeftHanded />);
    const leftDiagram = screen.getByTestId("reader-tap-zone-diagram");
    expect(leftDiagram).toHaveAttribute("data-tap-preset", "left-handed");
    expect(leftDiagram).toHaveTextContent("左手片手");
    const expectedLeft: TapZoneGrid = [
      "next",
      "toggle-temp-spread",
      "prev",
      "next",
      "toggle-hud",
      "prev",
      "next",
      "next",
      "prev",
    ];
    expectGridCells(expectedLeft, "DIV");
    unmountLeft();

    render(
      <ReaderTapZoneDiagram readingDirection="ltr" tapPreset="right-handed" />,
    );
    expectGridCells(expectedRight, "DIV");
  });

  it("CustomInteractiveとInteractiveWithHudGuardストーリーでbutton描画・onTapCell発火・disabled抑止・HUD保護ガード通知・省略互換を検証すること (AC-ST-16)", async () => {
    const user = userEvent.setup();
    const onTapCell = vi.fn();

    const { unmount: unmountInteractive } = render(
      <CustomInteractive onTapCell={onTapCell} />,
    );
    const interactiveDiagram = screen.getByTestId("reader-tap-zone-diagram");
    expect(interactiveDiagram).toHaveAttribute("data-tap-preset", "custom");
    expect(interactiveDiagram).toHaveAttribute("data-interactive", "true");
    expect(interactiveDiagram).toHaveTextContent("カスタム");
    expectGridCells(
      [
        "none",
        "toggle-hud",
        "prev",
        "next",
        "toggle-hud",
        "prev",
        "next-volume",
        "toggle-temp-spread",
        "prev-volume",
      ],
      "BUTTON",
    );
    expect(screen.getByTestId("tap-zone-cell-6")).toHaveClass(
      "bg-emerald-500/20",
      "text-emerald-200",
    );
    expect(screen.getByTestId("tap-zone-cell-8")).toHaveClass(
      "bg-sky-500/20",
      "text-sky-200",
    );

    await user.click(screen.getByTestId("tap-zone-cell-0"));
    await user.click(screen.getByTestId("tap-zone-cell-4"));
    await user.click(screen.getByTestId("tap-zone-cell-8"));
    expect(onTapCell).toHaveBeenNthCalledWith(1, 0);
    expect(onTapCell).toHaveBeenNthCalledWith(2, 4);
    expect(onTapCell).toHaveBeenNthCalledWith(3, 8);
    unmountInteractive();

    const { unmount: unmountGuard } = render(<InteractiveWithHudGuard />);
    const guardNotice = screen.getByTestId("tap-zone-hud-guard-notice");
    expect(guardNotice).toHaveAttribute("role", "status");
    expect(guardNotice).toHaveTextContent(
      "HUD開閉は最低1マス残す必要があります",
    );
    unmountGuard();

    // disabled=true の間はクリック抑止・onTapCell未指定でも例外を投げない・空文字hudGuardMessageは非表示
    const onTapDisabled = vi.fn();
    const { unmount: unmountDisabled } = render(
      <ReaderTapZoneDiagram
        readingDirection="rtl"
        tapPreset="custom"
        interactive={true}
        disabled={true}
        hudGuardMessage=""
        onTapCell={onTapDisabled}
      />,
    );
    for (let i = 0; i < 9; i += 1) {
      expect(screen.getByTestId(`tap-zone-cell-${i}`)).toBeDisabled();
    }
    await user.click(screen.getByTestId("tap-zone-cell-0"));
    expect(onTapDisabled).not.toHaveBeenCalled();
    expect(
      screen.queryByTestId("tap-zone-hud-guard-notice"),
    ).not.toBeInTheDocument();
    unmountDisabled();

    const { unmount: unmountNoHandler } = render(
      <ReaderTapZoneDiagram readingDirection="rtl" interactive={true} />,
    );
    await user.click(screen.getByTestId("tap-zone-cell-1"));
    unmountNoHandler();

    // ReaderShaderSheet 互換: readingDirection のみ渡しても既定値で安全描画すること
    render(<ReaderTapZoneDiagram readingDirection="ltr" />);
    const compatDiagram = screen.getByTestId("reader-tap-zone-diagram");
    expect(compatDiagram).toHaveAttribute("data-tap-preset", "standard");
    expect(compatDiagram).toHaveAttribute("data-interactive", "false");
    expect(screen.getByTestId("tap-zone-cell-7")).toHaveAttribute(
      "data-cell-action",
      "toggle-temp-spread",
    );
  });

  it("SpreadHintHiddenストーリーでshowTempSpreadHint=false時に一時見開きセルの表示ラベルをHUD開閉へフォールバックすること (AC-RD-23, AC-ST-15)", () => {
    const { unmount } = render(<SpreadHintHidden />);

    const hiddenDiagram = screen.getByTestId("reader-tap-zone-diagram");
    expect(hiddenDiagram).toHaveAttribute("data-tap-preset", "standard");
    expect(hiddenDiagram).toHaveAttribute("data-reading-direction", "rtl");
    expect(screen.getByTestId("tap-zone-cell-7")).toHaveAttribute(
      "data-cell-action",
      "toggle-hud",
    );
    expect(screen.getByTestId("tap-zone-cell-7")).toHaveTextContent("HUD開閉");
    expect(hiddenDiagram).not.toHaveTextContent("一時見開き");
    unmount();

    render(
      <ReaderTapZoneDiagram
        readingDirection="ltr"
        tapPreset="right-handed"
        showTempSpreadHint={false}
      />,
    );
    expect(screen.getByTestId("tap-zone-cell-1")).toHaveAttribute(
      "data-cell-action",
      "toggle-hud",
    );
    expect(screen.getByTestId("tap-zone-cell-1")).toHaveTextContent("HUD開閉");
    expect(screen.getByTestId("reader-tap-zone-diagram")).not.toHaveTextContent(
      "一時見開き",
    );
  });
});
