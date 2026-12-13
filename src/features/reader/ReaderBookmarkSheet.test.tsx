import { composeStories } from "@storybook/react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BOOKMARK_NOTE_MAX_LENGTH } from "../../storage/repositories/bookmarksRepository";
import type { BookmarkRecord } from "../../storage/types";
import { ReaderBookmarkSheet } from "./ReaderBookmarkSheet";
import * as stories from "./ReaderBookmarkSheet.stories";

const {
  Closed,
  EmptyCurrentPage,
  WithBookmarksAndCurrentRegistered,
  SavingLocked,
  ErrorAndStatus,
} = composeStories(stories);

function createBookmark(
  overrides: Partial<BookmarkRecord> = {},
): BookmarkRecord {
  return {
    id: "bm-default",
    volumeId: "vol-1",
    pageIndex: 0,
    note: "",
    createdAt: 1_000,
    updatedAt: 1_000,
    deletedAt: null,
    ...overrides,
  };
}

describe("ReaderBookmarkSheet", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("Closedストーリーではバックドロップ・シート本体とも描画しないこと (AC-RD-33)", () => {
    render(<Closed />);
    expect(
      screen.queryByTestId("reader-bookmark-backdrop"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByTestId("reader-bookmark-sheet"),
    ).not.toBeInTheDocument();
  });

  it("EmptyCurrentPageストーリーで未登録フォーム・空一覧・セーフエリア・ダイアログ属性を描画すること (AC-RD-33)", () => {
    render(<EmptyCurrentPage />);

    const backdrop = screen.getByTestId("reader-bookmark-backdrop");
    expect(backdrop).toHaveAttribute("aria-hidden", "true");
    expect(backdrop).toHaveClass("bg-transparent");

    const sheet = screen.getByTestId("reader-bookmark-sheet");
    expect(sheet).toHaveAttribute("role", "dialog");
    expect(sheet).toHaveAttribute("aria-modal", "true");
    expect(sheet).toHaveAttribute("aria-label", "しおり");
    expect(sheet).toHaveStyle({
      paddingBottom: "calc(1rem + env(safe-area-inset-bottom, 0px))",
    });
    expect(sheet.style.paddingBottom).toContain("safe-area-inset-bottom");
    expect(screen.getByRole("heading", { level: 2 })).toHaveTextContent(
      "しおり",
    );
    expect(sheet).toHaveTextContent("P.1");

    const noteInput = screen.getByTestId("reader-bookmark-note-input");
    expect(noteInput).toHaveAttribute(
      "maxLength",
      String(BOOKMARK_NOTE_MAX_LENGTH),
    );
    expect(noteInput).toHaveAttribute(
      "placeholder",
      "一言メモ（任意・100文字以内）",
    );
    expect(noteInput).toHaveValue("");
    expect(noteInput).toBeEnabled();
    expect(screen.getByTestId("reader-bookmark-note-count")).toHaveTextContent(
      "0 / 100",
    );

    const saveButton = screen.getByTestId("reader-bookmark-save-button");
    expect(saveButton).toHaveTextContent("このページにしおりを追加");
    expect(saveButton).toBeEnabled();
    expect(saveButton).toHaveClass("touch-manipulation");

    expect(
      screen.queryByTestId("reader-bookmark-delete-current-button"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByTestId("reader-bookmark-status"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByTestId("reader-bookmark-error"),
    ).not.toBeInTheDocument();

    expect(screen.getByTestId("reader-bookmark-empty")).toBeVisible();
    expect(
      screen.queryByTestId("reader-bookmark-item"),
    ).not.toBeInTheDocument();
  });

  it("WithBookmarksAndCurrentRegisteredストーリーでpageIndex→createdAt→id昇順ソート・現在地バッジ・メモなし表記・更新/削除フォームを描画すること (AC-RD-33)", () => {
    const { unmount } = render(<WithBookmarksAndCurrentRegistered />);

    const noteInput = screen.getByTestId("reader-bookmark-note-input");
    expect(noteInput).toHaveValue("魔王城へ突入する見開きシーン・構図メモ");
    expect(screen.getByTestId("reader-bookmark-save-button")).toHaveTextContent(
      "メモを更新",
    );
    expect(
      screen.getByTestId("reader-bookmark-delete-current-button"),
    ).toHaveTextContent("このしおりを削除");

    const items = screen.getAllByTestId("reader-bookmark-item");
    expect(items.map((el) => el.getAttribute("data-bookmark-id"))).toEqual([
      "bm-1",
      "bm-2",
      "bm-3",
    ]);

    const jumpButtons = screen.getAllByTestId("reader-bookmark-jump-button");
    expect(jumpButtons[0]).toHaveTextContent("P.5");
    expect(jumpButtons[0]).toHaveTextContent("キャラクター初登場");
    expect(jumpButtons[0]).not.toHaveTextContent("現在地");

    expect(jumpButtons[1]).toHaveTextContent("P.19");
    expect(jumpButtons[1]).toHaveTextContent("（メモなし）");

    expect(jumpButtons[2]).toHaveTextContent("P.48");
    expect(jumpButtons[2]).toHaveTextContent(
      "魔王城へ突入する見開きシーン・構図メモ",
    );
    expect(jumpButtons[2]).toHaveTextContent("現在地");
    unmount();

    // 同一 pageIndex が存在する場合の createdAt 昇順 -> id 昇順タイブレーク確認
    const unsortedTieBreak: readonly BookmarkRecord[] = [
      createBookmark({ id: "bm-z", pageIndex: 2, createdAt: 200 }),
      createBookmark({ id: "bm-b", pageIndex: 2, createdAt: 100 }),
      createBookmark({ id: "bm-a", pageIndex: 2, createdAt: 100 }),
      createBookmark({ id: "bm-first", pageIndex: 0, createdAt: 999 }),
    ];
    render(
      <ReaderBookmarkSheet
        isOpen={true}
        currentPageIndex={9}
        bookmarks={unsortedTieBreak}
        isSavingBookmark={false}
        onSaveBookmark={vi.fn()}
        onDeleteBookmark={vi.fn()}
        onJumpToBookmark={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    expect(
      screen
        .getAllByTestId("reader-bookmark-item")
        .map((el) => el.getAttribute("data-bookmark-id")),
    ).toEqual(["bm-first", "bm-a", "bm-b", "bm-z"]);
  });

  it("空メモ登録・改行空白正規化・100文字超過バリデーション・更新・削除・ジャンプが正しく動作すること (AC-RD-33)", async () => {
    const user = userEvent.setup();
    const onSaveBookmark = vi.fn();
    const onDeleteBookmark = vi.fn();
    const onJumpToBookmark = vi.fn();

    const { rerender } = render(
      <EmptyCurrentPage
        currentPageIndex={3}
        onSaveBookmark={onSaveBookmark}
        onDeleteBookmark={onDeleteBookmark}
        onJumpToBookmark={onJumpToBookmark}
      />,
    );

    // 1. 空メモ 1 タップ登録
    await user.click(screen.getByTestId("reader-bookmark-save-button"));
    expect(onSaveBookmark).toHaveBeenCalledTimes(1);
    expect(onSaveBookmark).toHaveBeenLastCalledWith("");

    // 2. 101文字超過時はローカルエラー (role="alert") を表示し onSaveBookmark を呼ばない
    const noteInput = screen.getByTestId("reader-bookmark-note-input");
    expect(noteInput).not.toHaveAttribute("aria-describedby");
    fireEvent.change(noteInput, { target: { value: "あ".repeat(101) } });
    expect(screen.getByTestId("reader-bookmark-note-count")).toHaveTextContent(
      "101 / 100",
    );
    await user.click(screen.getByTestId("reader-bookmark-save-button"));
    expect(onSaveBookmark).toHaveBeenCalledTimes(1);
    const localErr = screen.getByTestId("reader-bookmark-error");
    expect(localErr).toHaveAttribute("role", "alert");
    expect(localErr.id.length).toBeGreaterThan(0);
    expect(localErr).toHaveTextContent("100文字以内");
    expect(noteInput).toHaveAttribute("aria-invalid", "true");
    expect(noteInput).toHaveAttribute("aria-describedby", localErr.id);

    // 3. 入力変更でローカルエラーが消え、改行・タブ入り入力が正規化されて保存される
    fireEvent.change(noteInput, {
      target: { value: "  第1話\nクライマックス\t開始  " },
    });
    expect(
      screen.queryByTestId("reader-bookmark-error"),
    ).not.toBeInTheDocument();
    expect(noteInput).toHaveAttribute("aria-invalid", "false");
    expect(noteInput).not.toHaveAttribute("aria-describedby");
    await user.click(screen.getByTestId("reader-bookmark-save-button"));
    expect(onSaveBookmark).toHaveBeenCalledTimes(2);
    expect(onSaveBookmark).toHaveBeenLastCalledWith(
      "第1話 クライマックス 開始",
    );

    // 4. 登録済み状態での更新・現在頁削除・一覧ジャンプ・一覧削除
    const existingBookmarks: readonly BookmarkRecord[] = [
      createBookmark({
        id: "bm-p4",
        pageIndex: 3,
        note: "第1話 クライマックス 開始",
        createdAt: 100,
      }),
      createBookmark({
        id: "bm-p12",
        pageIndex: 11,
        note: "伏線",
        createdAt: 200,
      }),
    ];
    rerender(
      <EmptyCurrentPage
        currentPageIndex={3}
        bookmarks={existingBookmarks}
        onSaveBookmark={onSaveBookmark}
        onDeleteBookmark={onDeleteBookmark}
        onJumpToBookmark={onJumpToBookmark}
      />,
    );

    fireEvent.change(screen.getByTestId("reader-bookmark-note-input"), {
      target: { value: "更新メモ" },
    });
    await user.click(screen.getByTestId("reader-bookmark-save-button"));
    expect(onSaveBookmark).toHaveBeenLastCalledWith("更新メモ");

    await user.click(
      screen.getByTestId("reader-bookmark-delete-current-button"),
    );
    expect(onDeleteBookmark).toHaveBeenCalledWith("bm-p4");

    const jumpButtons = screen.getAllByTestId("reader-bookmark-jump-button");
    await user.click(jumpButtons[1]);
    expect(onJumpToBookmark).toHaveBeenCalledWith(11);

    const rowDeleteButtons = screen.getAllByTestId(
      "reader-bookmark-delete-button",
    );
    await user.click(rowDeleteButtons[1]);
    expect(onDeleteBookmark).toHaveBeenCalledWith("bm-p12");
  });

  it("シート開閉・ページ移動・現在頁しおり更新に連動して下書きメモが同期され、他頁変更では入力中下書きが保持されること (AC-RD-33)", () => {
    const bmPage1 = createBookmark({
      id: "bm-1",
      pageIndex: 0,
      note: "表紙メモ",
    });
    const bmPage5 = createBookmark({
      id: "bm-5",
      pageIndex: 4,
      note: "5頁メモ",
    });

    const { rerender } = render(
      <ReaderBookmarkSheet
        isOpen={false}
        currentPageIndex={0}
        bookmarks={[bmPage1, bmPage5]}
        isSavingBookmark={false}
        onSaveBookmark={vi.fn()}
        onDeleteBookmark={vi.fn()}
        onJumpToBookmark={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    // 開く時に現在ページのメモが反映される
    rerender(
      <ReaderBookmarkSheet
        isOpen={true}
        currentPageIndex={0}
        bookmarks={[bmPage1, bmPage5]}
        isSavingBookmark={false}
        onSaveBookmark={vi.fn()}
        onDeleteBookmark={vi.fn()}
        onJumpToBookmark={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByTestId("reader-bookmark-note-input")).toHaveValue(
      "表紙メモ",
    );

    // 入力中下書きは他ページのしおり削除では上書きされない
    fireEvent.change(screen.getByTestId("reader-bookmark-note-input"), {
      target: { value: "編集途中のメモ" },
    });
    rerender(
      <ReaderBookmarkSheet
        isOpen={true}
        currentPageIndex={0}
        bookmarks={[bmPage1]}
        isSavingBookmark={false}
        onSaveBookmark={vi.fn()}
        onDeleteBookmark={vi.fn()}
        onJumpToBookmark={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByTestId("reader-bookmark-note-input")).toHaveValue(
      "編集途中のメモ",
    );

    // ページ変更で新ページのメモへ同期
    rerender(
      <ReaderBookmarkSheet
        isOpen={true}
        currentPageIndex={7}
        bookmarks={[bmPage1]}
        isSavingBookmark={false}
        onSaveBookmark={vi.fn()}
        onDeleteBookmark={vi.fn()}
        onJumpToBookmark={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByTestId("reader-bookmark-note-input")).toHaveValue("");
  });

  it("SavingLocked・ErrorAndStatusストーリーで保存ロック・削除中表示・status/alert・空文字非表示を検証すること (AC-RD-33)", async () => {
    const user = userEvent.setup();
    const onCloseLocked = vi.fn();
    const onSaveLocked = vi.fn();
    const onDeleteLocked = vi.fn();
    const onJumpLocked = vi.fn();

    const { unmount: unmountLocked } = render(
      <SavingLocked
        onClose={onCloseLocked}
        onSaveBookmark={onSaveLocked}
        onDeleteBookmark={onDeleteLocked}
        onJumpToBookmark={onJumpLocked}
      />,
    );

    expect(screen.getByTestId("bookmark-sheet-close-button")).toBeDisabled();
    expect(screen.getByTestId("reader-bookmark-note-input")).toBeDisabled();
    expect(screen.getByTestId("reader-bookmark-save-button")).toBeDisabled();
    expect(
      screen.getByTestId("reader-bookmark-delete-current-button"),
    ).toBeDisabled();
    for (const btn of screen.getAllByTestId("reader-bookmark-jump-button")) {
      expect(btn).toBeDisabled();
    }
    const delBtns = screen.getAllByTestId("reader-bookmark-delete-button");
    expect(delBtns[0]).toBeDisabled();
    expect(delBtns[0]).toHaveTextContent("削除");
    expect(delBtns[1]).toBeDisabled();
    expect(delBtns[1]).toHaveTextContent("削除中...");

    fireEvent.click(screen.getByTestId("reader-bookmark-backdrop"));
    await user.click(screen.getByTestId("reader-bookmark-save-button"));
    await user.click(
      screen.getByTestId("reader-bookmark-delete-current-button"),
    );
    expect(onCloseLocked).not.toHaveBeenCalled();
    expect(onSaveLocked).not.toHaveBeenCalled();
    expect(onDeleteLocked).not.toHaveBeenCalled();
    unmountLocked();

    const { unmount: unmountFeedback } = render(<ErrorAndStatus />);
    const status = screen.getByTestId("reader-bookmark-status");
    expect(status).toHaveAttribute("role", "status");
    expect(status).toHaveTextContent("このページにしおりを追加しました");
    const err = screen.getByTestId("reader-bookmark-error");
    expect(err).toHaveAttribute("role", "alert");
    expect(err).toHaveTextContent("しおりの削除に失敗しました");
    unmountFeedback();

    // 空文字の statusMessage / errorMessage は描画しない
    render(
      <EmptyCurrentPage statusMessage="" errorMessage="" bookmarks={[]} />,
    );
    expect(
      screen.queryByTestId("reader-bookmark-status"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByTestId("reader-bookmark-error"),
    ).not.toBeInTheDocument();
  });

  it("バックドロップ・閉じる・フォーカストラップ・イベント伝播遮断が動作すること (AC-RD-33)", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const parentClick = vi.fn();
    const parentPointerDown = vi.fn();
    const parentPointerMove = vi.fn();
    const parentPointerUp = vi.fn();
    const parentPointerCancel = vi.fn();
    const parentWheel = vi.fn();

    const trigger = document.createElement("button");
    document.body.appendChild(trigger);
    trigger.focus();

    const { rerender } = render(
      <div
        onClick={parentClick}
        onPointerDown={parentPointerDown}
        onPointerMove={parentPointerMove}
        onPointerUp={parentPointerUp}
        onPointerCancel={parentPointerCancel}
        onWheel={parentWheel}
      >
        <EmptyCurrentPage onClose={onClose} />
      </div>,
    );

    const backdrop = screen.getByTestId("reader-bookmark-backdrop");
    const sheet = screen.getByTestId("reader-bookmark-sheet");
    const closeBtn = screen.getByTestId("bookmark-sheet-close-button");
    const saveBtn = screen.getByTestId("reader-bookmark-save-button");

    expect(sheet).toHaveAttribute("tabindex", "-1");
    expect(document.activeElement).toBe(closeBtn);

    const shiftTab = new KeyboardEvent("keydown", {
      key: "Tab",
      shiftKey: true,
      cancelable: true,
    });
    document.dispatchEvent(shiftTab);
    expect(shiftTab.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(saveBtn);

    fireEvent.pointerDown(sheet);
    fireEvent.pointerMove(sheet);
    fireEvent.pointerUp(sheet);
    fireEvent.pointerCancel(sheet);
    fireEvent.wheel(sheet);
    fireEvent.click(sheet);
    expect(onClose).not.toHaveBeenCalled();

    await user.click(closeBtn);
    expect(onClose).toHaveBeenCalledTimes(1);

    fireEvent.pointerDown(backdrop);
    fireEvent.pointerMove(backdrop);
    fireEvent.pointerUp(backdrop);
    fireEvent.pointerCancel(backdrop);
    fireEvent.wheel(backdrop);
    fireEvent.click(backdrop);
    expect(onClose).toHaveBeenCalledTimes(2);

    expect(parentClick).not.toHaveBeenCalled();
    expect(parentPointerDown).not.toHaveBeenCalled();
    expect(parentPointerMove).not.toHaveBeenCalled();
    expect(parentPointerUp).not.toHaveBeenCalled();
    expect(parentPointerCancel).not.toHaveBeenCalled();
    expect(parentWheel).not.toHaveBeenCalled();

    rerender(<EmptyCurrentPage isOpen={false} onClose={onClose} />);
    expect(document.activeElement).toBe(trigger);
    trigger.remove();
  });
});
