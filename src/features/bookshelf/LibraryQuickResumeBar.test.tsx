import { composeStories } from "@storybook/react";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  type MockInstance,
  vi,
} from "vitest";
import * as CoverThumbnailModule from "../../shared/ui/CoverThumbnail";
import * as stories from "./LibraryQuickResumeBar.stories";

const { ContinueReading, ContinueReadingWithoutPercent, NextVolume, Empty } =
  composeStories(stories);

describe("LibraryQuickResumeBar", () => {
  let coverSpy: MockInstance<typeof CoverThumbnailModule.CoverThumbnail>;

  beforeEach(() => {
    coverSpy = vi
      .spyOn(CoverThumbnailModule, "CoverThumbnail")
      .mockImplementation(() => null);
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("全Storybookストーリーを描画し、読書中・進捗なし・次巻・空状態の表示と CoverThumbnail 配線・pending 属性を検証すること (AC-BS-23)", () => {
    const { unmount: unmountContinue } = render(<ContinueReading />);
    const bar = screen.getByTestId("library-quick-resume-bar");
    expect(bar).toHaveClass("touch-manipulation");
    expect(bar).toHaveTextContent("さっき読んでいた本（1タップ再開）");
    expect(bar).toHaveTextContent("葬送のフリーレン 第11巻");
    expect(bar).toHaveTextContent("マンガ館 ・ 進捗 78%");
    expect(bar).toHaveTextContent("▶ 続き");
    const pendingCoverWrapper = bar.querySelector(
      '[data-cover-volume-id="vol-11"]',
    );
    expect(pendingCoverWrapper).not.toBeNull();
    expect(coverSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        coverBlob: null,
        coverStatus: "pending",
        title: "葬送のフリーレン",
      }),
      undefined,
    );
    unmountContinue();

    const { unmount: unmountNoPercent } = render(
      <ContinueReadingWithoutPercent />,
    );
    const noPercentBar = screen.getByTestId("library-quick-resume-bar");
    expect(noPercentBar).toHaveTextContent("マンガ館 ・ 読書中");
    expect(noPercentBar).toHaveTextContent("▶ 続き");
    expect(noPercentBar.querySelector("[data-cover-volume-id]")).toBeNull();
    unmountNoPercent();

    const { unmount: unmountNext } = render(<NextVolume />);
    const nextBar = screen.getByTestId("library-quick-resume-bar");
    expect(nextBar).toHaveTextContent("ダンジョン飯 第12巻");
    expect(nextBar).toHaveTextContent("メインコミック館 ・ 前巻読了 ・ 次巻");
    expect(nextBar).toHaveTextContent("▶ 次巻");
    expect(nextBar.querySelector("[data-cover-volume-id]")).toBeNull();
    unmountNext();

    const { container } = render(<Empty />);
    expect(container).toBeEmptyDOMElement();
    expect(screen.queryByTestId("library-quick-resume-bar")).toBeNull();
  });

  it("バー本体をタップしたとき onQuickRead(seriesId, volumeId) を呼び出すこと (AC-BS-23)", async () => {
    const user = userEvent.setup();
    const onQuickRead = vi.fn();

    render(<ContinueReading onQuickRead={onQuickRead} />);

    await user.click(screen.getByTestId("library-quick-resume-bar"));
    expect(onQuickRead).toHaveBeenCalledTimes(1);
    expect(onQuickRead).toHaveBeenCalledWith("series-frieren", "vol-11");
  });
});
