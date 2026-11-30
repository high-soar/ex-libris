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
import { CollectionManagerModal } from "./CollectionManagerModal";
import * as stories from "./CollectionManagerModal.stories";

const { Default, Empty, Saving, WithError, Closed } = composeStories(stories);

describe("CollectionManagerModal", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("Closedストーリーでは何も描画しないこと (AC-BS-19, AC-BS-21)", () => {
    const { container } = render(<Closed />);
    expect(container.firstElementChild).toBeEmptyDOMElement();
    expect(screen.queryByTestId("collection-manager-modal")).toBeNull();
    expect(screen.queryByTestId("collection-manager-backdrop")).toBeNull();
  });

  it("Default・Empty・Saving・WithErrorストーリーの描画とアクセシビリティ・閉鎖抑止が正しいこと (AC-BS-19, AC-BS-21)", async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();

    const { unmount: unmountDefault } = render(<Default onClose={onClose} />);
    const dialog = screen.getByTestId("collection-manager-modal");
    expect(dialog).toHaveAttribute("role", "dialog");
    expect(dialog).toHaveAttribute("aria-modal", "true");
    expect(dialog).toHaveAttribute("aria-label", "コレクションを管理");
    expect(screen.queryByTestId("collection-manager-error")).toBeNull();

    const items = screen.getAllByTestId("collection-manager-item");
    expect(items).toHaveLength(3);

    // 先頭（手動）: 上移動 disabled・下移動 enabled・条件編集なし
    expect(items[0]).toHaveTextContent("手動");
    expect(items[0]).toHaveTextContent("お気に入り");
    expect(items[0]).toHaveTextContent("5 作品");
    expect(
      within(items[0]!).getByTestId("collection-move-up-button"),
    ).toBeDisabled();
    expect(
      within(items[0]!).getByTestId("collection-move-down-button"),
    ).toBeEnabled();
    expect(
      within(items[0]!).queryByTestId("collection-edit-filter-button"),
    ).toBeNull();

    // 中間（スマート）: 上/下移動 enabled・条件編集あり
    expect(items[1]).toHaveTextContent("スマート");
    expect(items[1]).toHaveTextContent("ファンタジー読書中");
    expect(items[1]).toHaveTextContent("3 作品");
    expect(
      within(items[1]!).getByTestId("collection-move-up-button"),
    ).toBeEnabled();
    expect(
      within(items[1]!).getByTestId("collection-move-down-button"),
    ).toBeEnabled();
    expect(
      within(items[1]!).getByTestId("collection-edit-filter-button"),
    ).toBeEnabled();

    // 末尾（破損スマート）: 上移動 enabled・下移動 disabled・条件破損バッジ・条件編集あり
    expect(items[2]).toHaveTextContent("スマート");
    expect(items[2]).toHaveTextContent("破損スマート棚");
    expect(items[2]).toHaveTextContent("0 作品");
    expect(items[2]).toHaveTextContent("条件破損");
    expect(
      within(items[2]!).getByTestId("collection-move-up-button"),
    ).toBeEnabled();
    expect(
      within(items[2]!).getByTestId("collection-move-down-button"),
    ).toBeDisabled();
    expect(
      within(items[2]!).getByTestId("collection-edit-filter-button"),
    ).toBeEnabled();

    // 非保存時は閉じるボタン・バックドロップ・Escapeで閉鎖（その他キーは無視）
    await user.click(screen.getByTestId("collection-manager-close-button"));
    expect(onClose).toHaveBeenCalledTimes(1);
    await user.click(screen.getByTestId("collection-manager-backdrop"));
    expect(onClose).toHaveBeenCalledTimes(2);
    fireEvent.keyDown(window, { key: "Enter" });
    expect(onClose).toHaveBeenCalledTimes(2);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(3);
    unmountDefault();

    const { unmount: unmountEmpty } = render(<Empty />);
    expect(screen.getByTestId("collection-manager-empty")).toBeInTheDocument();
    expect(screen.queryByTestId("collection-manager-item")).toBeNull();
    unmountEmpty();

    const onCloseSaving = vi.fn();
    const { unmount: unmountSaving } = render(
      <Saving onClose={onCloseSaving} />,
    );
    expect(
      screen.getByTestId("collection-manager-close-button"),
    ).toBeDisabled();
    await user.click(screen.getByTestId("collection-manager-backdrop"));
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onCloseSaving).not.toHaveBeenCalled();
    unmountSaving();

    render(<WithError />);
    const errorEl = screen.getByTestId("collection-manager-error");
    expect(errorEl).toHaveAttribute("role", "alert");
    expect(errorEl).toHaveTextContent(
      "同じ名前のコレクションが既に存在します。",
    );
  });

  it("新規手動コレクション作成・バリデーションエラー・非同期エラー処理が正しく動作すること (AC-BS-19)", async () => {
    const user = userEvent.setup();
    const onCreateManual = vi
      .fn<(name: string) => Promise<void>>()
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error("DB書き込みエラー"))
      .mockRejectedValueOnce("文字列エラー");
    const onClearError = vi.fn();

    render(
      <Default onCreateManual={onCreateManual} onClearError={onClearError} />,
    );

    const input = screen.getByTestId("collection-create-name-input");
    const submit = screen.getByTestId("collection-create-submit-button");

    // 空文字バリデーションエラー
    await user.click(submit);
    expect(screen.getByTestId("collection-manager-error")).toHaveTextContent(
      "コレクション名を入力してください。",
    );
    expect(onCreateManual).not.toHaveBeenCalled();

    // 重複名バリデーションエラー
    await user.type(input, "お気に入り");
    await user.click(submit);
    expect(screen.getByTestId("collection-manager-error")).toHaveTextContent(
      "同じ名前のコレクションが既に存在します。",
    );
    expect(onCreateManual).not.toHaveBeenCalled();

    // 正常作成（前後トリム正規化・入力クリア）
    await user.clear(input);
    await user.type(input, "  積読リスト  ");
    await user.click(submit);
    expect(onCreateManual).toHaveBeenCalledWith("積読リスト");
    expect(onClearError).toHaveBeenCalled();
    expect(input).toHaveValue("");
    expect(screen.queryByTestId("collection-manager-error")).toBeNull();

    // Error インスタンスによる非同期拒否
    await user.type(input, "エラー検証棚");
    await user.click(submit);
    expect(screen.getByTestId("collection-manager-error")).toHaveTextContent(
      "DB書き込みエラー",
    );

    // 非 Error 値による非同期拒否
    await user.clear(input);
    await user.type(input, "文字列エラー検証棚");
    await user.click(submit);
    expect(screen.getByTestId("collection-manager-error")).toHaveTextContent(
      "文字列エラー",
    );
  });

  it("リネーム（バリデーション・保存・キャンセル・非同期エラー）・並び替え・スマート条件編集・インライン確認付き削除が動作すること (AC-BS-19)", async () => {
    const user = userEvent.setup();
    const onRename = vi
      .fn<(id: string, name: string) => Promise<void>>()
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error("リネーム失敗"));
    const onMoveOrder = vi
      .fn<(id: string, direction: "up" | "down") => Promise<void>>()
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error("並び替え失敗"));
    const onDelete = vi
      .fn<(id: string) => Promise<void>>()
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error("削除失敗"));
    const onEditSmartFilter = vi.fn();
    const onClearError = vi.fn();

    render(
      <Default
        onRename={onRename}
        onMoveOrder={onMoveOrder}
        onDelete={onDelete}
        onEditSmartFilter={onEditSmartFilter}
        onClearError={onClearError}
      />,
    );

    const items = screen.getAllByTestId("collection-manager-item");

    // 1. 並び替え（成功＆非同期エラー）
    await user.click(
      within(items[0]!).getByTestId("collection-move-down-button"),
    );
    expect(onMoveOrder).toHaveBeenNthCalledWith(1, "col-manual-1", "down");

    await user.click(
      within(items[1]!).getByTestId("collection-move-up-button"),
    );
    expect(onMoveOrder).toHaveBeenNthCalledWith(2, "col-smart-1", "up");
    expect(screen.getByTestId("collection-manager-error")).toHaveTextContent(
      "並び替え失敗",
    );

    // 2. スマート棚の条件を編集
    await user.click(
      within(items[1]!).getByTestId("collection-edit-filter-button"),
    );
    expect(onEditSmartFilter).toHaveBeenCalledWith("col-smart-1");

    // 3. リネーム開始 → 重複エラー → キャンセル（親エラークリア） → 再開して成功 → 非同期エラー
    await user.click(within(items[0]!).getByTestId("collection-rename-button"));
    const renameInput = within(items[0]!).getByTestId(
      "collection-rename-input",
    );
    expect(renameInput).toHaveValue("お気に入り");

    await user.clear(renameInput);
    await user.type(renameInput, "ファンタジー読書中");
    await user.click(
      within(items[0]!).getByTestId("collection-rename-save-button"),
    );
    expect(screen.getByTestId("collection-manager-error")).toHaveTextContent(
      "同じ名前のコレクションが既に存在します。",
    );
    expect(onRename).not.toHaveBeenCalled();

    onClearError.mockClear();
    await user.click(
      within(items[0]!).getByTestId("collection-rename-cancel-button"),
    );
    expect(onClearError).toHaveBeenCalledTimes(1);
    expect(
      within(items[0]!).queryByTestId("collection-rename-input"),
    ).toBeNull();

    await user.click(within(items[0]!).getByTestId("collection-rename-button"));
    const renameInput2 = within(items[0]!).getByTestId(
      "collection-rename-input",
    );
    await user.clear(renameInput2);
    await user.type(renameInput2, "殿堂入り");
    await user.click(
      within(items[0]!).getByTestId("collection-rename-save-button"),
    );
    expect(onRename).toHaveBeenNthCalledWith(1, "col-manual-1", "殿堂入り");
    expect(
      within(items[0]!).queryByTestId("collection-rename-input"),
    ).toBeNull();

    // リネーム非同期エラー時はフォームが開いたままエラー表示
    await user.click(within(items[1]!).getByTestId("collection-rename-button"));
    const renameInput3 = within(items[1]!).getByTestId(
      "collection-rename-input",
    );
    await user.clear(renameInput3);
    await user.type(renameInput3, "新スマート棚");
    await user.click(
      within(items[1]!).getByTestId("collection-rename-save-button"),
    );
    expect(onRename).toHaveBeenNthCalledWith(2, "col-smart-1", "新スマート棚");
    expect(screen.getByTestId("collection-manager-error")).toHaveTextContent(
      "リネーム失敗",
    );

    // 4. 削除インライン確認 → キャンセル → 再開して確定（成功）→ 別の行で非同期エラー
    await user.click(within(items[0]!).getByTestId("collection-delete-button"));
    expect(
      within(items[0]!).getByTestId("collection-confirm-delete-button"),
    ).toHaveTextContent("本当に削除");
    await user.click(
      within(items[0]!).getByTestId("collection-cancel-delete-button"),
    );
    expect(
      within(items[0]!).queryByTestId("collection-confirm-delete-button"),
    ).toBeNull();

    await user.click(within(items[0]!).getByTestId("collection-delete-button"));
    await user.click(
      within(items[0]!).getByTestId("collection-confirm-delete-button"),
    );
    expect(onDelete).toHaveBeenNthCalledWith(1, "col-manual-1");
    expect(
      within(items[0]!).queryByTestId("collection-confirm-delete-button"),
    ).toBeNull();

    await user.click(within(items[2]!).getByTestId("collection-delete-button"));
    await user.click(
      within(items[2]!).getByTestId("collection-confirm-delete-button"),
    );
    expect(onDelete).toHaveBeenNthCalledWith(2, "col-smart-broken");
    expect(screen.getByTestId("collection-manager-error")).toHaveTextContent(
      "削除失敗",
    );
  });

  it("モーダル開閉時に useModalFocusTrap でフォーカス移動・復帰し再オープンで入力状態がリセットされること (AC-BS-21)", async () => {
    const user = userEvent.setup();
    const triggerButton = document.createElement("button");
    triggerButton.textContent = "manage";
    document.body.appendChild(triggerButton);
    triggerButton.focus();

    const baseProps = {
      items: Default.args.items ?? [],
      isSaving: false,
      errorMessage: null,
      onCreateManual: vi.fn(),
      onRename: vi.fn(),
      onMoveOrder: vi.fn(),
      onDelete: vi.fn(),
      onEditSmartFilter: vi.fn(),
      onClose: vi.fn(),
    };

    const { rerender } = render(
      <CollectionManagerModal isOpen={true} {...baseProps} />,
    );

    const dialog = screen.getByTestId("collection-manager-modal");
    expect(dialog.contains(document.activeElement)).toBe(true);

    const input = screen.getByTestId("collection-create-name-input");
    await user.type(input, "途中入力");
    expect(input).toHaveValue("途中入力");

    rerender(<CollectionManagerModal isOpen={false} {...baseProps} />);
    expect(document.activeElement).toBe(triggerButton);

    rerender(<CollectionManagerModal isOpen={true} {...baseProps} />);
    expect(screen.getByTestId("collection-create-name-input")).toHaveValue("");

    triggerButton.remove();
  });

  it("保存中のフォーム直接送信は無視されること (AC-BS-21)", () => {
    const onCreateManual = vi.fn();
    render(<Saving onCreateManual={onCreateManual} />);

    fireEvent.submit(screen.getByTestId("collection-create-form"));
    expect(onCreateManual).not.toHaveBeenCalled();
  });
});
