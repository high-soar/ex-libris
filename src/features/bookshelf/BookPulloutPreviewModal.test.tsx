import { composeStories } from "@storybook/react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as CoverThumbnailModule from "../../shared/ui/CoverThumbnail";
import * as stories from "./BookPulloutPreviewModal.stories";

const {
  ReadingWithProgress,
  ReadingWithoutProgress,
  UnreadWithoutAuthors,
  CompletedManyTags,
  Closed,
} = composeStories(stories);

describe("BookPulloutPreviewModal", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("item=null の Closed ストーリーでは DOM を描画しないこと (AC-BS-33)", () => {
    const { container } = render(<Closed />);
    expect(container.firstElementChild).toBeEmptyDOMElement();
    expect(screen.queryByTestId("book-pullout-preview-modal")).toBeNull();
    expect(screen.queryByTestId("book-pullout-preview-backdrop")).toBeNull();
  });

  it("全表示ストーリーで A11y 属性・館名＆最大3タグ・著者・巻数/進捗バッジ・3アクションを描画すること (AC-BS-33, AC-BS-16)", () => {
    const coverSpy = vi
      .spyOn(CoverThumbnailModule, "CoverThumbnail")
      .mockImplementation(() => null);

    // 1. 読書中（進捗あり）
    const { unmount: unmountReading } = render(<ReadingWithProgress />);
    const dialog = screen.getByTestId("book-pullout-preview-modal");
    expect(dialog).toHaveAttribute("role", "dialog");
    expect(dialog).toHaveAttribute("aria-modal", "true");
    expect(dialog).toHaveAttribute(
      "aria-labelledby",
      "book-pullout-preview-title",
    );
    expect(dialog).toHaveAttribute("data-series-id", "series-frieren");
    expect(screen.getByTestId("book-pullout-preview-title")).toHaveTextContent(
      "葬送のフリーレン",
    );
    expect(
      screen.getByTestId("book-pullout-preview-meta-header"),
    ).toHaveTextContent("マンガ本館");
    expect(
      screen.getByTestId("book-pullout-preview-meta-header"),
    ).toHaveTextContent("#ファンタジー");
    expect(
      screen.getByTestId("book-pullout-preview-authors"),
    ).toHaveTextContent("山田鐘人 / アベツカサ");
    expect(screen.getByTestId("book-pullout-preview-badges")).toHaveTextContent(
      "全 12 巻",
    );
    expect(screen.getByTestId("book-pullout-preview-badges")).toHaveTextContent(
      "読書中 (5/12巻・第6巻 64%)",
    );
    expect(
      screen.getByTestId("book-pullout-preview-quick-read"),
    ).toHaveTextContent("▶ 続きを読む (第6巻)");
    expect(
      screen.getByTestId("book-pullout-preview-open-detail"),
    ).toHaveTextContent("詳細・巻一覧");
    expect(screen.getByTestId("book-pullout-preview-close")).toHaveTextContent(
      "棚に戻す",
    );
    expect(screen.getByTestId("book-pullout-preview-backdrop")).toHaveClass(
      "touch-none",
    );
    expect(coverSpy).toHaveBeenCalledTimes(1);
    unmountReading();

    // 2. 読書中（進捗%なし）
    const { unmount: unmountReadingNoPct } = render(<ReadingWithoutProgress />);
    expect(screen.getByTestId("book-pullout-preview-badges")).toHaveTextContent(
      "読書中 (4/14巻)",
    );
    expect(
      screen.getByTestId("book-pullout-preview-badges"),
    ).not.toHaveTextContent("%");
    unmountReadingNoPct();

    // 3. 未読・著者なし・タグなし
    const { unmount: unmountUnread } = render(<UnreadWithoutAuthors />);
    expect(screen.queryByTestId("book-pullout-preview-authors")).toBeNull();
    expect(screen.getByTestId("book-pullout-preview-badges")).toHaveTextContent(
      "全 3 巻",
    );
    expect(screen.getByTestId("book-pullout-preview-badges")).toHaveTextContent(
      "未読",
    );
    unmountUnread();

    // 4. 読了・タグ超過（先頭3タグのみ表示）
    render(<CompletedManyTags />);
    const metaHeader = screen.getByTestId("book-pullout-preview-meta-header");
    expect(metaHeader).toHaveTextContent("SF書庫");
    expect(metaHeader).toHaveTextContent("#SF");
    expect(metaHeader).toHaveTextContent("#アクション");
    expect(metaHeader).toHaveTextContent("#サイバーパンク");
    expect(metaHeader).not.toHaveTextContent("#名作");
    expect(metaHeader).not.toHaveTextContent("#完結");
    expect(screen.getByTestId("book-pullout-preview-badges")).toHaveTextContent(
      "読了 (6/6巻)",
    );
  });

  it("3アクションボタン・バックドロップ・Escapeキーが対応コールバックを呼び出し、閉鎖時に fallbackFocusRef へ復帰すること (AC-BS-33, AC-BS-16)", async () => {
    vi.spyOn(CoverThumbnailModule, "CoverThumbnail").mockImplementation(
      () => null,
    );
    const user = userEvent.setup();
    const onQuickRead = vi.fn();
    const onOpenDetail = vi.fn();
    const onClose = vi.fn();
    const fallbackRef = createRef<HTMLButtonElement>();

    const { rerender } = render(
      <>
        <button ref={fallbackRef} type="button" data-testid="trigger-tile">
          トリガー
        </button>
        <ReadingWithProgress
          fallbackFocusRef={fallbackRef}
          onQuickRead={onQuickRead}
          onOpenDetail={onOpenDetail}
          onClose={onClose}
        />
      </>,
    );

    await user.click(screen.getByTestId("book-pullout-preview-quick-read"));
    expect(onQuickRead).toHaveBeenCalledWith(
      "series-frieren",
      "vol-series-frieren-q",
    );

    await user.click(screen.getByTestId("book-pullout-preview-open-detail"));
    expect(onOpenDetail).toHaveBeenCalledWith("series-frieren");

    await user.click(screen.getByTestId("book-pullout-preview-close"));
    expect(onClose).toHaveBeenCalledTimes(1);

    await user.click(screen.getByTestId("book-pullout-preview-backdrop"));
    expect(onClose).toHaveBeenCalledTimes(2);

    fireEvent.keyDown(window, { key: "Enter" });
    expect(onClose).toHaveBeenCalledTimes(2);

    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(3);

    rerender(
      <>
        <button ref={fallbackRef} type="button" data-testid="trigger-tile">
          トリガー
        </button>
        <ReadingWithProgress
          item={null}
          fallbackFocusRef={fallbackRef}
          onQuickRead={onQuickRead}
          onOpenDetail={onOpenDetail}
          onClose={onClose}
        />
      </>,
    );
    expect(screen.getByTestId("trigger-tile")).toHaveFocus();
  });
});
