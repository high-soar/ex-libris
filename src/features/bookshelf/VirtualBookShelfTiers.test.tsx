import { composeStories } from "@storybook/react";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  BOOK_SHELF_FOOTER_HEIGHT_PX,
  computeVirtualShelfWindow,
} from "../../shared/bookshelf/virtualShelfMath";
import * as CoverThumbnailModule from "../../shared/ui/CoverThumbnail";
import type { BookshelfSeriesCardItem } from "./bookshelfViewModel";
import { VirtualBookShelfTiers } from "./VirtualBookShelfTiers";
import * as stories from "./VirtualBookShelfTiers.stories";

const { FourColumns, ThreeColumns, WithWarpHighlight, MidScrollVirtualized } =
  composeStories(stories);

describe("VirtualBookShelfTiers", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("全Storybookストーリーを描画し、木製棚板・仮想化オフセット・バッジ・進捗バー・最下段マーカーを検証すること (AC-BS-32, AC-BS-33, AC-BS-34)", () => {
    const coverSpy = vi
      .spyOn(CoverThumbnailModule, "CoverThumbnail")
      .mockImplementation(() => null);

    const { container: fourColContainer, unmount: unmountFour } = render(
      <FourColumns />,
    );
    const shelf = screen.getByTestId("virtual-book-shelf");
    expect(shelf).toBeInTheDocument();
    const tiers = screen.getAllByTestId("shelf-tier");
    expect(tiers).toHaveLength(2);
    expect(tiers[0]).toHaveAttribute("data-tier-index", "0");
    expect(tiers[1]).toHaveAttribute("data-tier-index", "1");
    expect(fourColContainer.querySelectorAll(".shelf-plank")).toHaveLength(2);

    const tiles = screen.getAllByTestId("shelf-book-tile");
    expect(tiles).toHaveLength(8);
    expect(tiles[0]).toHaveAttribute("data-series-id", "series-frieren");
    expect(tiles[0]).toHaveAttribute("aria-label", "葬送のフリーレン");
    expect(tiles[0]).not.toHaveAttribute("data-warp-highlighted");
    expect(tiles[0]).not.toHaveAttribute("data-cover-volume-id");
    expect(
      within(tiles[0]!).getByTestId("shelf-book-volume-count"),
    ).toHaveTextContent("全12巻");
    expect(
      within(tiles[0]!).queryByTestId("shelf-book-completed-badge"),
    ).toBeNull();
    expect(
      within(tiles[0]!).getByTestId("shelf-book-progress-fill"),
    ).toHaveStyle({ width: "64%" });

    // 読了タイル（AKIRA）: 済バッジ + 100% エメラルドバー
    expect(
      within(tiles[1]!).getByTestId("shelf-book-completed-badge"),
    ).toHaveTextContent("済");
    const completedFill = within(tiles[1]!).getByTestId(
      "shelf-book-progress-fill",
    );
    expect(completedFill).toHaveStyle({ width: "100%" });
    expect(completedFill).toHaveClass("bg-emerald-400");

    // 未読・pending タイル（ダンジョン飯）: data-cover-volume-id 付与 + 進捗バー非表示
    expect(tiles[2]).toHaveAttribute(
      "data-cover-volume-id",
      "vol-series-dungeon-1",
    );
    expect(
      within(tiles[2]!).queryByTestId("shelf-book-progress-bar"),
    ).toBeNull();

    // 読書中・quickLaunchProgressPercent が null のタイル（とんがり帽子のアトリエ）: completedCount / volumeCount で算出 (4/13 => 31%)
    const fallbackReadingFill = within(tiles[3]!).getByTestId(
      "shelf-book-progress-fill",
    );
    expect(fallbackReadingFill).toHaveStyle({ width: "31%" });
    expect(fallbackReadingFill).toHaveClass("bg-amber-400");

    // CoverThumbnail へ variant="shelf-tile" が渡されていること
    expect(coverSpy).toHaveBeenCalledTimes(8);
    expect(coverSpy.mock.calls[0]?.[0]).toMatchObject({
      title: "葬送のフリーレン",
      variant: "shelf-tile",
    });

    // 最終段表示中のため最下段マーカーが表示されること
    expect(screen.getByTestId("shelf-bottom-marker")).toHaveTextContent(
      "— 棚の最下段 —",
    );
    unmountFour();

    // 3列ストーリー
    const { unmount: unmountThree } = render(<ThreeColumns />);
    expect(screen.getAllByTestId("shelf-tier")).toHaveLength(3);
    expect(screen.getByTestId("shelf-bottom-marker")).toBeInTheDocument();
    unmountThree();

    // ワープハイライトストーリー
    const { unmount: unmountWarp } = render(<WithWarpHighlight />);
    const highlightedTile = screen
      .getAllByTestId("shelf-book-tile")
      .find((el) => el.getAttribute("data-series-id") === "series-akira");
    expect(highlightedTile).toHaveAttribute("data-warp-highlighted", "true");
    expect(highlightedTile).toHaveClass("book-tile-warp-highlight");
    unmountWarp();

    // スクロール途中ストーリー（最終段未到達 → 最下段マーカー非表示）
    render(<MidScrollVirtualized />);
    expect(screen.getAllByTestId("shelf-tier")).toHaveLength(1);
    expect(screen.queryByTestId("shelf-bottom-marker")).toBeNull();
  });

  it("表紙タイル押下で onSelectSeries に seriesId とクリック元要素を渡すこと (AC-BS-33)", async () => {
    vi.spyOn(CoverThumbnailModule, "CoverThumbnail").mockImplementation(
      () => null,
    );
    const user = userEvent.setup();
    const onSelectSeries = vi.fn();

    render(<FourColumns onSelectSeries={onSelectSeries} />);
    const tile = screen.getAllByTestId("shelf-book-tile")[2]!;
    await user.click(tile);

    expect(onSelectSeries).toHaveBeenCalledTimes(1);
    expect(onSelectSeries).toHaveBeenCalledWith("series-dungeon", tile);
  });

  it("0件空窓および進捗パーセントのクランプ・0巻フォールバック境界を安全に処理すること (AC-BS-32)", () => {
    vi.spyOn(CoverThumbnailModule, "CoverThumbnail").mockImplementation(
      () => null,
    );

    const emptyWindow = computeVirtualShelfWindow({
      totalItemCount: 0,
      columns: 3,
      tierHeightPx: 180,
      scrollTop: 0,
      viewportHeightPx: 600,
      footerHeightPx: BOOK_SHELF_FOOTER_HEIGHT_PX,
    });
    const { unmount: unmountEmpty } = render(
      <VirtualBookShelfTiers
        items={[]}
        virtualWindow={emptyWindow}
        onSelectSeries={() => {}}
      />,
    );
    expect(screen.getByTestId("virtual-book-shelf")).toHaveStyle({
      height: "0px",
    });
    expect(screen.queryAllByTestId("shelf-tier")).toHaveLength(0);
    expect(screen.queryByTestId("shelf-bottom-marker")).toBeNull();
    unmountEmpty();

    const baseItem = FourColumns.args.items![0]!;
    const boundaryItems: readonly BookshelfSeriesCardItem[] = [
      {
        ...baseItem,
        seriesId: "s-zero-vol",
        title: "ゼロ巻フォールバック",
        volumeCount: 0,
        completedCount: 0,
        readStatus: "reading",
        quickLaunchProgressPercent: null,
      },
      {
        ...baseItem,
        seriesId: "s-over-100",
        title: "上限超過クランプ",
        volumeCount: 5,
        completedCount: 2,
        readStatus: "reading",
        quickLaunchProgressPercent: 140,
      },
      {
        ...baseItem,
        seriesId: "s-under-0",
        title: "下限未満クランプ",
        volumeCount: 5,
        completedCount: 2,
        readStatus: "reading",
        quickLaunchProgressPercent: -15,
      },
    ];
    const boundaryWindow = computeVirtualShelfWindow({
      totalItemCount: boundaryItems.length,
      columns: 3,
      tierHeightPx: 180,
      scrollTop: 0,
      viewportHeightPx: 600,
      footerHeightPx: BOOK_SHELF_FOOTER_HEIGHT_PX,
    });

    render(
      <VirtualBookShelfTiers
        items={boundaryItems}
        virtualWindow={boundaryWindow}
        onSelectSeries={() => {}}
      />,
    );
    const fills = screen.getAllByTestId("shelf-book-progress-fill");
    expect(fills[0]).toHaveStyle({ width: "0%" });
    expect(fills[1]).toHaveStyle({ width: "100%" });
    expect(fills[2]).toHaveStyle({ width: "0%" });
  });
});
