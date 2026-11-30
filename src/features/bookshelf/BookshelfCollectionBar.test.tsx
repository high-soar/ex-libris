import { composeStories } from "@storybook/react";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BookshelfCollectionBar } from "./BookshelfCollectionBar";
import * as stories from "./BookshelfCollectionBar.stories";

const { Default, ManualSelected, SmartAndBroken, EmptyCollections } =
  composeStories(stories);

describe("BookshelfCollectionBar", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("全Storybookストーリーを描画しピル・件数バッジ・破損警告・選択状態を表示すること (AC-BS-18)", () => {
    const { unmount: unmountDefault } = render(<Default />);
    expect(screen.getByTestId("bookshelf-collection-bar")).toBeInTheDocument();
    const allPill = screen.getByTestId("collection-pill-all");
    expect(allPill).toHaveAttribute("aria-pressed", "true");
    expect(allPill).toHaveTextContent("すべて");
    expect(allPill).toHaveTextContent("12");

    const pills = screen.getAllByTestId("collection-pill");
    expect(pills).toHaveLength(2);
    expect(pills[0]).toHaveAttribute("data-collection-id", "col-manual-1");
    expect(pills[0]).toHaveAttribute("data-collection-kind", "manual");
    expect(pills[0]).toHaveAttribute("aria-pressed", "false");
    expect(pills[0]).toHaveTextContent("手動");
    expect(pills[0]).toHaveTextContent("お気に入り");
    expect(pills[0]).toHaveTextContent("5");

    expect(pills[1]).toHaveAttribute("data-collection-id", "col-smart-1");
    expect(pills[1]).toHaveAttribute("data-collection-kind", "smart");
    expect(pills[1]).toHaveAttribute("aria-pressed", "false");
    expect(pills[1]).toHaveTextContent("スマート");
    expect(pills[1]).toHaveTextContent("ファンタジー読書中");
    expect(pills[1]).toHaveTextContent("3");
    expect(screen.queryByTestId("collection-pill-broken-badge")).toBeNull();
    expect(
      screen.getByTestId("bookshelf-manage-collections-button"),
    ).toHaveTextContent("棚を管理");
    unmountDefault();

    const { unmount: unmountManual } = render(<ManualSelected />);
    expect(screen.getByTestId("collection-pill-all")).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    const manualPills = screen.getAllByTestId("collection-pill");
    expect(manualPills[0]).toHaveAttribute("aria-pressed", "true");
    expect(manualPills[1]).toHaveAttribute("aria-pressed", "false");
    unmountManual();

    const { unmount: unmountBroken } = render(<SmartAndBroken />);
    const brokenPills = screen.getAllByTestId("collection-pill");
    expect(brokenPills).toHaveLength(3);
    expect(brokenPills[1]).toHaveAttribute("aria-pressed", "true");
    const brokenBadges = screen.getAllByTestId("collection-pill-broken-badge");
    expect(brokenBadges).toHaveLength(1);
    expect(brokenBadges[0]).toHaveTextContent("条件破損");
    unmountBroken();

    render(<EmptyCollections />);
    expect(screen.getByTestId("collection-pill-all")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.queryByTestId("collection-pill")).toBeNull();
  });

  it("ピル選択・すべて復帰・棚を管理ボタン押下と manageButtonRef 紐付けが正しく動作すること (AC-BS-18)", async () => {
    const user = userEvent.setup();
    const onSelectCollection = vi.fn();
    const onOpenManager = vi.fn();
    const manageButtonRef = createRef<HTMLButtonElement | null>();

    render(
      <BookshelfCollectionBar
        items={Default.args.items ?? []}
        totalSeriesCount={12}
        selectedCollectionId="col-manual-1"
        manageButtonRef={manageButtonRef}
        onSelectCollection={onSelectCollection}
        onOpenManager={onOpenManager}
      />,
    );

    const manageButton = screen.getByTestId(
      "bookshelf-manage-collections-button",
    );
    expect(manageButtonRef.current).toBe(manageButton);
    expect(manageButton).toHaveClass("touch-manipulation");

    await user.click(screen.getByTestId("collection-pill-all"));
    expect(onSelectCollection).toHaveBeenLastCalledWith(null);

    const pills = screen.getAllByTestId("collection-pill");
    await user.click(pills[1]!);
    expect(onSelectCollection).toHaveBeenLastCalledWith("col-smart-1");

    await user.click(manageButton);
    expect(onOpenManager).toHaveBeenCalledTimes(1);
  });
});
