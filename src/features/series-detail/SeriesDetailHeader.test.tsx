import { composeStories } from "@storybook/react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { APP_VERSION } from "../../shared/constants/app";
import { SeriesDetailHeader } from "./SeriesDetailHeader";
import * as stories from "./SeriesDetailHeader.stories";

const { WithTitle, FallbackTitle, LongTitle, BackBlocked } =
  composeStories(stories);

describe("SeriesDetailHeader", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("全Storybookストーリーを描画し、タイトルとバージョンバッジと戻る活性状態を表示する (AC-SD-01, AC-SD-06, AC-SD-11)", () => {
    const { unmount: unmountWithTitle } = render(<WithTitle />);
    expect(screen.getByTestId("series-detail-header-title")).toHaveTextContent(
      "ダンジョン飯",
    );
    expect(screen.getByTestId("series-detail-app-version")).toHaveTextContent(
      `v${APP_VERSION}`,
    );
    expect(screen.getByTestId("series-detail-back-button")).toHaveTextContent(
      "本棚へ戻る",
    );
    expect(screen.getByTestId("series-detail-back-button")).toBeEnabled();
    unmountWithTitle();

    const { unmount: unmountFallback } = render(<FallbackTitle />);
    expect(screen.getByTestId("series-detail-header-title")).toHaveTextContent(
      "シリーズ詳細",
    );
    unmountFallback();

    const { unmount: unmountLong } = render(<LongTitle />);
    expect(screen.getByTestId("series-detail-header-title")).toHaveTextContent(
      "とても長いシリーズタイトルの作品名が入ってもヘッダーが崩れず1行省略される確認テスト",
    );
    unmountLong();

    render(<BackBlocked />);
    expect(screen.getByTestId("series-detail-back-button")).toBeDisabled();
  });

  it("空白のみのタイトルや省略時はデフォルト見出しを表示し、戻るボタン押下でonBackを呼び出す (AC-SD-05)", () => {
    const onBack = vi.fn();
    render(<SeriesDetailHeader title="   " onBack={onBack} />);

    expect(screen.getByTestId("series-detail-header-title")).toHaveTextContent(
      "シリーズ詳細",
    );

    const header = screen.getByRole("banner");
    expect(header).toHaveStyle({
      paddingTop: "calc(1rem + env(safe-area-inset-top, 0px))",
    });
    expect(header.style.paddingTop).toContain("safe-area-inset-top");

    fireEvent.click(screen.getByTestId("series-detail-back-button"));
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it("isBackBlocked=true のときは戻るボタン押下でも onBack を呼び出さない (AC-SD-11)", () => {
    const onBack = vi.fn();
    render(
      <SeriesDetailHeader
        title="ダンジョン飯"
        isBackBlocked={true}
        onBack={onBack}
      />,
    );

    const backButton = screen.getByTestId("series-detail-back-button");
    expect(backButton).toBeDisabled();
    fireEvent.click(backButton);
    expect(onBack).not.toHaveBeenCalled();
  });
});
