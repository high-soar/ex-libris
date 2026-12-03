import { composeStories } from "@storybook/react";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as CoverThumbnailModule from "../../shared/ui/CoverThumbnail";
import { LibraryDirectoryBayList } from "./LibraryDirectoryBayList";
import * as stories from "./LibraryDirectoryBayList.stories";

const {
  GenreSubBays,
  MyShelvesWithBrokenSmart,
  EmptyMyShelves,
  EmptyFilteredDirectory,
  VirtualizedSingleColumn,
  VirtualizedTwoColumns,
} = composeStories(stories);

describe("LibraryDirectoryBayList", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("全Storybookストーリーを描画し、小書架カード・破損スマート棚バッジ・表紙監視属性の制御を検証すること (AC-BS-26, AC-BS-28, AC-BS-13)", () => {
    const coverSpy = vi
      .spyOn(CoverThumbnailModule, "CoverThumbnail")
      .mockImplementation(() => null);

    const { container, unmount: unmountGenre } = render(<GenreSubBays />);
    expect(
      screen.getByTestId("library-directory-bay-list"),
    ).toBeInTheDocument();
    const cards = screen.getAllByTestId("library-sub-bay-card");
    expect(cards).toHaveLength(2);
    expect(cards[0]).toHaveAttribute("data-l2-stack-id", "genre:ファンタジー");
    expect(cards[0]).toHaveTextContent("A-01");
    expect(cards[0]).toHaveTextContent("ファンタジー");
    expect(cards[0]).toHaveTextContent("14 作品");
    // pending 巻のみ data-cover-volume-id が付与され、error 巻には付与されないこと
    const observedEls = container.querySelectorAll("[data-cover-volume-id]");
    expect(
      Array.from(observedEls).map((el) =>
        el.getAttribute("data-cover-volume-id"),
      ),
    ).toEqual(["v-1", "v-3", "v-4"]);
    expect(coverSpy).toHaveBeenCalledTimes(4);
    unmountGenre();

    // observeCovers=false の場合は待機書架として data-cover-volume-id を付与しないこと
    const { container: noObserveContainer, unmount: unmountNoObserve } = render(
      <GenreSubBays observeCovers={false} />,
    );
    expect(
      noObserveContainer.querySelectorAll("[data-cover-volume-id]"),
    ).toHaveLength(0);
    unmountNoObserve();

    const { unmount: unmountMy } = render(<MyShelvesWithBrokenSmart />);
    expect(
      screen.getByTestId("library-sub-bay-broken-badge"),
    ).toHaveTextContent("条件破損");
    expect(
      screen.getByTestId("library-sub-bay-empty-preview"),
    ).toHaveTextContent("0冊");
    unmountMy();

    const { unmount: unmountEmptyMy } = render(<EmptyMyShelves />);
    expect(
      screen.getByTestId("library-directory-empty-state"),
    ).toBeInTheDocument();
    expect(
      screen.getByTestId("bookshelf-manage-collections-button"),
    ).toBeInTheDocument();
    unmountEmptyMy();

    const { unmount: unmountEmptyFilter } = render(<EmptyFilteredDirectory />);
    expect(
      screen.getByTestId("bookshelf-filter-empty-clear-button"),
    ).toBeInTheDocument();
    unmountEmptyFilter();

    // フィルタなし・非マイ書架の 0 件状態
    render(
      <LibraryDirectoryBayList
        stackId="title-kana"
        subBays={[]}
        onSelectSubBay={() => {}}
      />,
    );
    expect(
      screen.getByTestId("library-directory-empty-state"),
    ).toHaveTextContent("この書架に表示できる詳細棚がありません。");
  });

  it("小書架カード押下・空状態の棚管理ボタン・絞り込み解除ボタン押下で各コールバックを呼び出すこと (AC-BS-28)", async () => {
    vi.spyOn(CoverThumbnailModule, "CoverThumbnail").mockImplementation(
      () => null,
    );
    const user = userEvent.setup();
    const onSelectSubBay = vi.fn();

    const { unmount: unmountGenre } = render(
      <GenreSubBays onSelectSubBay={onSelectSubBay} />,
    );
    await user.click(screen.getAllByTestId("library-sub-bay-card")[1]!);
    expect(onSelectSubBay).toHaveBeenCalledWith("genre:SF");
    unmountGenre();

    const onOpenManageCollections = vi.fn();
    const manageButtonRef = createRef<HTMLButtonElement>();
    const { unmount: unmountEmptyMy } = render(
      <EmptyMyShelves
        onOpenManageCollections={onOpenManageCollections}
        manageButtonRef={manageButtonRef}
      />,
    );
    expect(manageButtonRef.current).toBe(
      screen.getByTestId("bookshelf-manage-collections-button"),
    );
    await user.click(screen.getByTestId("bookshelf-manage-collections-button"));
    expect(onOpenManageCollections).toHaveBeenCalledTimes(1);
    unmountEmptyMy();

    const onClearFilter = vi.fn();
    render(<EmptyFilteredDirectory onClearFilter={onClearFilter} />);
    await user.click(screen.getByTestId("bookshelf-filter-empty-clear-button"));
    expect(onClearFilter).toHaveBeenCalledTimes(1);
  });

  it("木製棚板付き固定段高仮想化（1列・2列）で startTier〜endTier の段のみを描画し、各段に shelf-plank を敷くこと (AC-BS-32)", () => {
    vi.spyOn(CoverThumbnailModule, "CoverThumbnail").mockImplementation(
      () => null,
    );

    // virtualWindow 未指定の単体 Story 互換（全件1列・各段 112px + shelf-plank）
    const { container: defaultContainer, unmount: unmountDefault } = render(
      <GenreSubBays />,
    );
    const defaultTiers = screen.getAllByTestId("directory-shelf-tier");
    expect(defaultTiers).toHaveLength(2);
    expect(defaultTiers[0]).toHaveAttribute("data-tier-index", "0");
    expect(defaultTiers[0]).toHaveStyle({ height: "112px" });
    expect(defaultContainer.querySelectorAll(".shelf-plank")).toHaveLength(2);
    unmountDefault();

    // 1列仮想化（startTier=1..endTier=3 の3段のみ描画）
    const { container: singleContainer, unmount: unmountSingle } = render(
      <VirtualizedSingleColumn />,
    );
    const singleTiers = screen.getAllByTestId("directory-shelf-tier");
    expect(singleTiers).toHaveLength(3);
    expect(singleTiers.map((el) => el.getAttribute("data-tier-index"))).toEqual(
      ["1", "2", "3"],
    );
    expect(singleContainer.querySelectorAll(".shelf-plank")).toHaveLength(3);
    const singleCards = screen.getAllByTestId("library-sub-bay-card");
    expect(singleCards).toHaveLength(3);
    expect(singleCards[0]).toHaveAttribute("data-l2-stack-id", "author:著者2");
    expect(singleCards[2]).toHaveAttribute("data-l2-stack-id", "author:著者4");
    unmountSingle();

    // 2列仮想化（startTier=0..endTier=2 の3段 = 6枚のみ描画）
    const { container: twoColContainer } = render(<VirtualizedTwoColumns />);
    const twoColTiers = screen.getAllByTestId("directory-shelf-tier");
    expect(twoColTiers).toHaveLength(3);
    expect(twoColContainer.querySelectorAll(".shelf-plank")).toHaveLength(3);
    expect(screen.getAllByTestId("library-sub-bay-card")).toHaveLength(6);
  });
});
