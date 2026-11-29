import { composeStories } from "@storybook/react";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { EMPTY_BOOKSHELF_FILTER_CRITERIA } from "../../shared/bookshelf/bookshelfSearchEngine";
import {
  BookshelfSearchModal,
  SEARCH_MODAL_MAX_PREVIEW_ITEMS,
} from "./BookshelfSearchModal";
import * as stories from "./BookshelfSearchModal.stories";

const { Default, FilteredWithTags, OverflowPreview, EmptyResults, Closed } =
  composeStories(stories);

describe("BookshelfSearchModal", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("Closedストーリーでは何も描画しないこと (AC-BS-14, AC-BS-17)", () => {
    const { container } = render(<Closed />);
    expect(container.firstElementChild).toBeEmptyDOMElement();
    expect(screen.queryByTestId("bookshelf-search-modal")).toBeNull();
    expect(screen.queryByTestId("bookshelf-search-backdrop")).toBeNull();
  });

  it("Defaultストーリーでアクセシビリティ属性・結果一覧・直接遷移・クイック起動・閉鎖操作が動作すること (AC-BS-14, AC-BS-15, AC-BS-17)", async () => {
    const user = userEvent.setup();
    const onOpenDetail = vi.fn();
    const onQuickRead = vi.fn();
    const onApplyToBookshelf = vi.fn();
    const onClose = vi.fn();

    render(
      <Default
        onOpenDetail={onOpenDetail}
        onQuickRead={onQuickRead}
        onApplyToBookshelf={onApplyToBookshelf}
        onClose={onClose}
      />,
    );

    const dialog = screen.getByTestId("bookshelf-search-modal");
    expect(dialog).toHaveAttribute("role", "dialog");
    expect(dialog).toHaveAttribute("aria-modal", "true");
    const labelledBy = dialog.getAttribute("aria-labelledby");
    expect(labelledBy).toBeTruthy();
    const heading = document.getElementById(labelledBy!);
    expect(heading).toHaveTextContent("蔵書を検索");

    expect(screen.getByTestId("bookshelf-search-input")).toHaveAttribute(
      "placeholder",
      "タイトル・読み・著者・出版社・タグで検索...",
    );
    expect(
      screen.queryByTestId("bookshelf-search-clear-query-button"),
    ).toBeNull();
    expect(
      screen.getByTestId("bookshelf-search-result-count"),
    ).toHaveTextContent("検索結果: 3 / 全 3 作品");
    expect(screen.getByTestId("bookshelf-search-reset-button")).toBeDisabled();

    const items = screen.getAllByTestId("bookshelf-search-result-item");
    expect(items).toHaveLength(3);
    expect(items[0]).toHaveTextContent("ダンジョン飯");
    expect(items[0]).toHaveTextContent("九井諒子");
    expect(items[0]).toHaveTextContent("全 14 巻");
    expect(items[0]).toHaveTextContent("読書中 (6/14)");
    expect(items[1]).toHaveTextContent("読了");
    expect(items[2]).toHaveTextContent("未読");

    await user.click(
      within(items[0]!).getByTestId("bookshelf-search-open-detail"),
    );
    expect(onOpenDetail).toHaveBeenCalledWith("series-dungeon");

    await user.click(
      within(items[0]!).getByTestId("bookshelf-search-quick-read"),
    );
    expect(onQuickRead).toHaveBeenCalledWith(
      "series-dungeon",
      "vol-series-dungeon-01",
    );

    await user.click(screen.getByTestId("bookshelf-search-apply-button"));
    expect(onApplyToBookshelf).toHaveBeenCalledTimes(1);

    // 閉じるボタン・バックドロップ・Escape キーで onClose が呼ばれること
    await user.click(screen.getByTestId("bookshelf-search-close-button"));
    expect(onClose).toHaveBeenCalledTimes(1);

    await user.click(screen.getByTestId("bookshelf-search-backdrop"));
    expect(onClose).toHaveBeenCalledTimes(2);

    fireEvent.keyDown(window, { key: "Enter" });
    expect(onClose).toHaveBeenCalledTimes(2);

    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(3);
  });

  it("キーワード入力・クリア・ルート切替・読書状態チップ・タグ複数トグル・リセットが正しく onChangeCriteria / onResetCriteria を呼ぶこと (AC-BS-14, AC-BS-15, AC-BS-16)", async () => {
    const user = userEvent.setup();
    const onChangeCriteria = vi.fn();
    const onResetCriteria = vi.fn();

    const { rerender } = render(
      <Default
        onChangeCriteria={onChangeCriteria}
        onResetCriteria={onResetCriteria}
      />,
    );

    // キーワード入力
    fireEvent.change(screen.getByTestId("bookshelf-search-input"), {
      target: { value: "だんじょん" },
    });
    expect(onChangeCriteria).toHaveBeenLastCalledWith({
      ...EMPTY_BOOKSHELF_FILTER_CRITERIA,
      query: "だんじょん",
    });

    // ルートフォルダ選択
    await user.selectOptions(
      screen.getByTestId("bookshelf-search-root-select"),
      "root-fantasy",
    );
    expect(onChangeCriteria).toHaveBeenLastCalledWith({
      ...EMPTY_BOOKSHELF_FILTER_CRITERIA,
      rootFolderId: "root-fantasy",
    });

    // 読書状態フィルタ
    await user.click(screen.getByTestId("bookshelf-search-status-unread"));
    expect(onChangeCriteria).toHaveBeenLastCalledWith({
      ...EMPTY_BOOKSHELF_FILTER_CRITERIA,
      readStatus: "unread",
    });

    await user.click(screen.getByTestId("bookshelf-search-status-reading"));
    expect(onChangeCriteria).toHaveBeenLastCalledWith({
      ...EMPTY_BOOKSHELF_FILTER_CRITERIA,
      readStatus: "reading",
    });

    await user.click(screen.getByTestId("bookshelf-search-status-completed"));
    expect(onChangeCriteria).toHaveBeenLastCalledWith({
      ...EMPTY_BOOKSHELF_FILTER_CRITERIA,
      readStatus: "completed",
    });

    // タグ追加トグル
    const tagChips = screen.getAllByTestId("bookshelf-search-tag-chip");
    const fantasyChip = tagChips.find(
      (chip) => chip.getAttribute("data-tag") === "ファンタジー",
    )!;
    expect(fantasyChip).toHaveAttribute("aria-pressed", "false");
    await user.click(fantasyChip);
    expect(onChangeCriteria).toHaveBeenLastCalledWith({
      ...EMPTY_BOOKSHELF_FILTER_CRITERIA,
      tags: ["ファンタジー"],
    });

    // FilteredWithTags 状態でクリアボタン・ルート全解除・タグ除外トグル・リセットを検証
    rerender(
      <FilteredWithTags
        onChangeCriteria={onChangeCriteria}
        onResetCriteria={onResetCriteria}
      />,
    );

    expect(
      screen.getByTestId("bookshelf-search-status-reading"),
    ).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("bookshelf-search-status-all")).toHaveAttribute(
      "aria-pressed",
      "false",
    );

    await user.click(screen.getByTestId("bookshelf-search-clear-query-button"));
    expect(onChangeCriteria).toHaveBeenLastCalledWith({
      query: "",
      rootFolderId: "root-fantasy",
      readStatus: "reading",
      tags: ["ファンタジー", "グルメ"],
    });

    await user.selectOptions(
      screen.getByTestId("bookshelf-search-root-select"),
      "",
    );
    expect(onChangeCriteria).toHaveBeenLastCalledWith({
      query: "ダンジョン",
      rootFolderId: null,
      readStatus: "reading",
      tags: ["ファンタジー", "グルメ"],
    });

    const selectedFantasyChip = screen
      .getAllByTestId("bookshelf-search-tag-chip")
      .find((chip) => chip.getAttribute("data-tag") === "ファンタジー")!;
    expect(selectedFantasyChip).toHaveAttribute("aria-pressed", "true");
    await user.click(selectedFantasyChip);
    expect(onChangeCriteria).toHaveBeenLastCalledWith({
      query: "ダンジョン",
      rootFolderId: "root-fantasy",
      readStatus: "reading",
      tags: ["グルメ"],
    });

    const resetButton = screen.getByTestId("bookshelf-search-reset-button");
    expect(resetButton).toBeEnabled();
    await user.click(resetButton);
    expect(onResetCriteria).toHaveBeenCalledTimes(1);
  });

  it("OverflowPreviewストーリーで上位50件のみ描画し超過案内を表示すること (AC-BS-15)", () => {
    expect(SEARCH_MODAL_MAX_PREVIEW_ITEMS).toBe(50);
    render(<OverflowPreview />);

    expect(
      screen.getByTestId("bookshelf-search-result-count"),
    ).toHaveTextContent("検索結果: 55 / 全 120 作品");
    expect(screen.getAllByTestId("bookshelf-search-result-item")).toHaveLength(
      50,
    );
    expect(
      screen.getByTestId("bookshelf-search-overflow-notice"),
    ).toHaveTextContent(
      "他 5 件の結果があります。「本棚に適用」で全件確認できます",
    );
  });

  it("EmptyResultsストーリーで0件案内を表示し利用可能タグが空のときはタグセクションを非表示にすること (AC-BS-14, AC-BS-15)", () => {
    render(<EmptyResults />);

    expect(
      screen.getByTestId("bookshelf-search-result-count"),
    ).toHaveTextContent("検索結果: 0 / 全 3 作品");
    expect(screen.getByTestId("bookshelf-search-empty")).toBeInTheDocument();
    expect(screen.queryByTestId("bookshelf-search-result-item")).toBeNull();
    expect(screen.queryByTestId("bookshelf-search-overflow-notice")).toBeNull();
    expect(screen.queryByTestId("bookshelf-search-tag-chip")).toBeNull();
  });

  it("モーダル開閉時に useModalFocusTrap でフォーカスが内部へ移動し閉鎖時にトリガー要素へ復帰すること (AC-BS-17)", () => {
    const triggerButton = document.createElement("button");
    triggerButton.textContent = "trigger";
    document.body.appendChild(triggerButton);
    triggerButton.focus();

    const { rerender } = render(
      <BookshelfSearchModal
        isOpen={true}
        criteria={EMPTY_BOOKSHELF_FILTER_CRITERIA}
        activeRoots={[]}
        availableTags={[]}
        matchedItems={[]}
        totalSeriesCount={0}
        onChangeCriteria={vi.fn()}
        onResetCriteria={vi.fn()}
        onApplyToBookshelf={vi.fn()}
        onOpenDetail={vi.fn()}
        onQuickRead={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    const dialog = screen.getByTestId("bookshelf-search-modal");
    expect(dialog.contains(document.activeElement)).toBe(true);

    rerender(
      <BookshelfSearchModal
        isOpen={false}
        criteria={EMPTY_BOOKSHELF_FILTER_CRITERIA}
        activeRoots={[]}
        availableTags={[]}
        matchedItems={[]}
        totalSeriesCount={0}
        onChangeCriteria={vi.fn()}
        onResetCriteria={vi.fn()}
        onApplyToBookshelf={vi.fn()}
        onOpenDetail={vi.fn()}
        onQuickRead={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    expect(document.activeElement).toBe(triggerButton);
    triggerButton.remove();
  });
});
