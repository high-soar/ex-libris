import { composeStories } from "@storybook/react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ReaderTapZoneDiagram } from "./ReaderTapZoneDiagram";
import * as stories from "./ReaderTapZoneDiagram.stories";

const { Rtl, Ltr, SpreadHintDisabled } = composeStories(stories);

describe("ReaderTapZoneDiagram", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("Rtlストーリーで右開き用の2次元タップ領域（左30%=次へ、右30%=前へ、中央上中70%=HUD開閉、中央下30%=一時見開き）を描画すること (AC-RD-23, AC-RD-25, AC-ST-15)", () => {
    render(<Rtl />);

    const diagram = screen.getByTestId("reader-tap-zone-diagram");
    expect(diagram).toHaveAttribute("data-reading-direction", "rtl");
    expect(diagram).toHaveTextContent("右開き");

    const leftZone = screen.getByTestId("tap-zone-left");
    const rightZone = screen.getByTestId("tap-zone-right");
    const centerHudZone = screen.getByTestId("tap-zone-center-hud");
    const centerTempSpreadZone = screen.getByTestId(
      "tap-zone-center-temp-spread",
    );

    expect(leftZone).toHaveTextContent("次へ");
    expect(leftZone).toHaveTextContent("30%");
    expect(rightZone).toHaveTextContent("前へ");
    expect(rightZone).toHaveTextContent("30%");
    expect(centerHudZone).toHaveTextContent("HUD開閉");
    expect(centerTempSpreadZone).toHaveTextContent("一時見開き");
    expect(centerTempSpreadZone).toHaveTextContent("単ページ時");
    expect(diagram).toHaveTextContent("見開き時はHUD");
  });

  it("Ltrストーリーで左開き用に左右タップ領域を反転（左30%=前へ、右30%=次へ）して描画すること (AC-RD-23, AC-RD-25, AC-ST-15)", () => {
    render(<Ltr />);

    const diagram = screen.getByTestId("reader-tap-zone-diagram");
    expect(diagram).toHaveAttribute("data-reading-direction", "ltr");
    expect(diagram).toHaveTextContent("左開き");

    expect(screen.getByTestId("tap-zone-left")).toHaveTextContent("前へ");
    expect(screen.getByTestId("tap-zone-right")).toHaveTextContent("次へ");
    expect(screen.getByTestId("tap-zone-center-hud")).toHaveTextContent(
      "HUD開閉",
    );
    expect(screen.getByTestId("tap-zone-center-temp-spread")).toHaveTextContent(
      "一時見開き",
    );
  });

  it("SpreadHintDisabledストーリーおよびshowTempSpreadHint=false時に一時見開き案内を省略して中央HUD開閉のみを表示し、省略時は既定trueになること (AC-RD-23, AC-ST-15)", () => {
    const { unmount: unmountDisabled } = render(<SpreadHintDisabled />);

    const disabledDiagram = screen.getByTestId("reader-tap-zone-diagram");
    expect(disabledDiagram).toHaveAttribute("data-reading-direction", "rtl");
    expect(screen.getByTestId("tap-zone-left")).toHaveTextContent("次へ");
    expect(screen.getByTestId("tap-zone-right")).toHaveTextContent("前へ");
    expect(screen.getByTestId("tap-zone-center-hud")).toHaveTextContent(
      "HUD開閉",
    );
    expect(
      screen.queryByTestId("tap-zone-center-temp-spread"),
    ).not.toBeInTheDocument();
    expect(disabledDiagram).not.toHaveTextContent("一時見開き");
    unmountDisabled();

    const { unmount: unmountDefault } = render(
      <ReaderTapZoneDiagram readingDirection="ltr" />,
    );
    expect(screen.getByTestId("reader-tap-zone-diagram")).toHaveAttribute(
      "data-reading-direction",
      "ltr",
    );
    expect(screen.getByTestId("tap-zone-center-temp-spread")).toHaveTextContent(
      "一時見開き",
    );
    unmountDefault();

    render(
      <ReaderTapZoneDiagram
        readingDirection="ltr"
        showTempSpreadHint={false}
      />,
    );
    expect(screen.getByTestId("tap-zone-left")).toHaveTextContent("前へ");
    expect(screen.getByTestId("tap-zone-right")).toHaveTextContent("次へ");
    expect(
      screen.queryByTestId("tap-zone-center-temp-spread"),
    ).not.toBeInTheDocument();
  });
});
