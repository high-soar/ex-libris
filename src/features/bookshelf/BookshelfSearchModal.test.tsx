import { composeStories } from "@storybook/react";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { EMPTY_BOOKSHELF_FILTER_CRITERIA } from "../../shared/bookshelf/bookshelfSearchEngine";
import {
  BookshelfSearchModal,
  SEARCH_MODAL_MAX_PREVIEW_ITEMS,
} from "./BookshelfSearchModal";
import * as stories from "./BookshelfSearchModal.stories";

const {
  Default,
  FilteredWithTags,
  WithManyTags,
  OverflowPreview,
  EmptyResults,
  SmartSaveReady,
  EditingSmartCollection,
  EditingSmartCollectionWithMissingRoot,
  SavingSmartCollection,
  SmartCollectionError,
  Closed,
} = composeStories(stories);

describe("BookshelfSearchModal", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("Closedストーリーでは何も描画しないこと (AC-BS-14, AC-BS-16)", () => {
    const { container } = render(<Closed />);
    expect(container.firstElementChild).toBeEmptyDOMElement();
    expect(screen.queryByTestId("bookshelf-search-modal")).toBeNull();
    expect(screen.queryByTestId("bookshelf-search-backdrop")).toBeNull();
  });

  it("Defaultストーリーでアクセシビリティ属性・結果一覧・直接遷移・クイック起動・閉鎖操作が動作すること (AC-BS-14, AC-BS-15, AC-BS-16)", async () => {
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

  it("キーワード入力・クリア・ルート切替・読書状態チップ・タグ複数トグル・リセットが正しく onChangeCriteria / onResetCriteria を呼ぶこと (AC-BS-14, AC-BS-15)", async () => {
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

    // 館スコープチップ選択（初期は全館が aria-pressed="true"）
    const wingGroup = screen.getByRole("group", { name: "館スコープ" });
    expect(wingGroup).toHaveAttribute(
      "data-testid",
      "bookshelf-search-wing-chips",
    );
    expect(
      within(wingGroup).getByTestId("bookshelf-search-wing-chip-all"),
    ).toHaveAttribute("aria-pressed", "true");
    expect(
      screen.queryByTestId("bookshelf-search-root-select"),
    ).not.toBeInTheDocument();

    const wingChips = within(wingGroup).getAllByTestId(
      "bookshelf-search-wing-chip",
    );
    expect(wingChips).toHaveLength(2);
    expect(wingChips[0]).toHaveTextContent("📚 マンガ本館");
    expect(wingChips[0]).toHaveAttribute("data-root-folder-id", "root-main");
    expect(wingChips[0]).toHaveAttribute("aria-pressed", "false");
    expect(wingChips[1]).toHaveTextContent("✨ ファンタジー館");
    expect(wingChips[1]).toHaveAttribute("data-root-folder-id", "root-fantasy");
    expect(wingChips[1]).toHaveAttribute("aria-pressed", "false");

    await user.click(wingChips[1]!);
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

    // FilteredWithTags 状態でクリアボタン・全館切替・タグ除外トグル・リセットを検証
    rerender(
      <FilteredWithTags
        onChangeCriteria={onChangeCriteria}
        onResetCriteria={onResetCriteria}
      />,
    );

    expect(
      screen.getByTestId("bookshelf-search-wing-chip-all"),
    ).toHaveAttribute("aria-pressed", "false");
    const selectedWingChip = screen
      .getAllByTestId("bookshelf-search-wing-chip")
      .find(
        (chip) => chip.getAttribute("data-root-folder-id") === "root-fantasy",
      )!;
    expect(selectedWingChip).toHaveAttribute("aria-pressed", "true");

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

    await user.click(screen.getByTestId("bookshelf-search-wing-chip-all"));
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

  it("モーダル開閉時に useModalFocusTrap でフォーカスが内部へ移動し閉鎖時にトリガー要素へ復帰すること (AC-BS-16)", () => {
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

  it("通常モードで onSaveAsSmartCollection 指定時にスマート棚保存ボタンとインラインフォーム・バリデーション・非同期エラーが動作すること (AC-BS-20)", async () => {
    const user = userEvent.setup();
    const onSaveAsSmartCollection = vi
      .fn<(name: string) => Promise<void>>()
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error("同名エラー"))
      .mockRejectedValueOnce("非Error例外");
    const onClearSmartCollectionError = vi.fn();

    // 条件未指定時はボタン非活性
    const { rerender } = render(
      <Default onSaveAsSmartCollection={onSaveAsSmartCollection} />,
    );
    expect(
      screen.getByTestId("bookshelf-search-save-smart-button"),
    ).toBeDisabled();

    // 条件指定時はボタン活性
    rerender(
      <SmartSaveReady
        onSaveAsSmartCollection={onSaveAsSmartCollection}
        onClearSmartCollectionError={onClearSmartCollectionError}
      />,
    );
    const openFormButton = screen.getByTestId(
      "bookshelf-search-save-smart-button",
    );
    expect(openFormButton).toBeEnabled();
    await user.click(openFormButton);

    expect(screen.getByTestId("bookshelf-search-smart-name-input")).toHaveValue(
      "",
    );
    const confirmButton = screen.getByTestId(
      "bookshelf-search-smart-save-confirm-button",
    );

    // 空入力バリデーションエラー
    await user.click(confirmButton);
    const errorEl = screen.getByTestId("bookshelf-search-smart-error");
    expect(errorEl).toHaveAttribute("role", "alert");
    expect(errorEl).toHaveTextContent("コレクション名を入力してください。");
    expect(onSaveAsSmartCollection).not.toHaveBeenCalled();

    // キャンセルでフォーム閉鎖＆親エラークリア
    onClearSmartCollectionError.mockClear();
    await user.click(
      screen.getByTestId("bookshelf-search-smart-save-cancel-button"),
    );
    expect(
      screen.queryByTestId("bookshelf-search-smart-name-input"),
    ).toBeNull();
    expect(onClearSmartCollectionError).toHaveBeenCalledTimes(1);

    // 正常保存
    await user.click(screen.getByTestId("bookshelf-search-save-smart-button"));
    await user.type(
      screen.getByTestId("bookshelf-search-smart-name-input"),
      "  ファンタジー棚  ",
    );
    await user.click(
      screen.getByTestId("bookshelf-search-smart-save-confirm-button"),
    );
    expect(onSaveAsSmartCollection).toHaveBeenNthCalledWith(
      1,
      "ファンタジー棚",
    );
    expect(onClearSmartCollectionError).toHaveBeenCalled();
    expect(
      screen.queryByTestId("bookshelf-search-smart-name-input"),
    ).toBeNull();

    // Error インスタンス拒否
    await user.click(screen.getByTestId("bookshelf-search-save-smart-button"));
    await user.type(
      screen.getByTestId("bookshelf-search-smart-name-input"),
      "重複棚",
    );
    await user.click(
      screen.getByTestId("bookshelf-search-smart-save-confirm-button"),
    );
    expect(
      screen.getByTestId("bookshelf-search-smart-error"),
    ).toHaveTextContent("同名エラー");

    // 非 Error 拒否
    const inputAfterError = screen.getByTestId(
      "bookshelf-search-smart-name-input",
    );
    await user.clear(inputAfterError);
    await user.type(inputAfterError, "別棚");
    await user.click(
      screen.getByTestId("bookshelf-search-smart-save-confirm-button"),
    );
    expect(
      screen.getByTestId("bookshelf-search-smart-error"),
    ).toHaveTextContent("非Error例外");

    // フォーム展開中に検索条件が空へ変化すると確定ボタン非活性かつ直接送信も抑止されること
    const callCountBeforeEmpty = onSaveAsSmartCollection.mock.calls.length;
    rerender(
      <SmartSaveReady
        criteria={EMPTY_BOOKSHELF_FILTER_CRITERIA}
        onSaveAsSmartCollection={onSaveAsSmartCollection}
      />,
    );
    expect(
      screen.getByTestId("bookshelf-search-smart-save-confirm-button"),
    ).toBeDisabled();
    fireEvent.submit(screen.getByTestId("bookshelf-search-smart-save-form"));
    expect(onSaveAsSmartCollection).toHaveBeenCalledTimes(callCountBeforeEmpty);

    // フォーム表示中に保存中フラグが立つと保存中ラベル・非活性かつ直接送信も抑止されること
    rerender(
      <SmartSaveReady
        isSavingSmartCollection={true}
        onSaveAsSmartCollection={onSaveAsSmartCollection}
      />,
    );
    const savingConfirmButton = screen.getByTestId(
      "bookshelf-search-smart-save-confirm-button",
    );
    expect(savingConfirmButton).toBeDisabled();
    expect(savingConfirmButton).toHaveTextContent("保存中...");
    fireEvent.submit(screen.getByTestId("bookshelf-search-smart-save-form"));
    expect(onSaveAsSmartCollection).toHaveBeenCalledTimes(callCountBeforeEmpty);

    // 開いたまま editingSmartCollection が切り替わるとローカルフォーム状態・エラーがリセットされること
    rerender(
      <SmartSaveReady
        editingSmartCollection={{ id: "col-smart-1", name: "編集対象棚" }}
        onSaveAsSmartCollection={onSaveAsSmartCollection}
      />,
    );
    rerender(
      <SmartSaveReady
        editingSmartCollection={null}
        onSaveAsSmartCollection={onSaveAsSmartCollection}
      />,
    );
    expect(screen.queryByTestId("bookshelf-search-smart-save-form")).toBeNull();
    expect(screen.queryByTestId("bookshelf-search-smart-error")).toBeNull();
  });

  it("編集モードでバナー表示・本棚適用/新規保存非表示・スマート棚更新と保存中閉鎖抑止・エラー表示が動作すること (AC-BS-20, AC-BS-21)", async () => {
    const user = userEvent.setup();
    const onUpdateSmartCollection = vi
      .fn<() => Promise<void>>()
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error("更新エラー"));
    const onClearSmartCollectionError = vi.fn();

    const { unmount: unmountEdit } = render(
      <EditingSmartCollection
        onUpdateSmartCollection={onUpdateSmartCollection}
        onClearSmartCollectionError={onClearSmartCollectionError}
      />,
    );

    expect(
      screen.getByTestId("bookshelf-search-editing-banner"),
    ).toHaveTextContent("ファンタジー読書中");
    expect(screen.queryByTestId("bookshelf-search-apply-button")).toBeNull();
    expect(
      screen.queryByTestId("bookshelf-search-save-smart-button"),
    ).toBeNull();

    const updateButton = screen.getByTestId(
      "bookshelf-search-update-smart-button",
    );
    expect(updateButton).toBeEnabled();
    await user.click(updateButton);
    expect(onUpdateSmartCollection).toHaveBeenCalledTimes(1);
    expect(onClearSmartCollectionError).toHaveBeenCalledTimes(1);

    await user.click(updateButton);
    expect(
      screen.getByTestId("bookshelf-search-smart-error"),
    ).toHaveTextContent("更新エラー");
    unmountEdit();

    // 編集モードで条件が空のときは更新ボタン非活性
    const { unmount: unmountEmptyEdit } = render(
      <EditingSmartCollection
        criteria={EMPTY_BOOKSHELF_FILTER_CRITERIA}
        onUpdateSmartCollection={vi.fn()}
      />,
    );
    expect(
      screen.getByTestId("bookshelf-search-update-smart-button"),
    ).toBeDisabled();
    unmountEmptyEdit();

    // 保存中は閉じるボタン・結果行アクションボタン非活性・バックドロップクリック・Escape 抑止
    const onCloseSaving = vi.fn();
    const { unmount: unmountSaving } = render(
      <SavingSmartCollection onClose={onCloseSaving} />,
    );
    expect(screen.getByTestId("bookshelf-search-close-button")).toBeDisabled();
    expect(
      screen.getByTestId("bookshelf-search-update-smart-button"),
    ).toBeDisabled();
    expect(screen.getByTestId("bookshelf-search-open-detail")).toBeDisabled();
    expect(screen.getByTestId("bookshelf-search-quick-read")).toBeDisabled();
    await user.click(screen.getByTestId("bookshelf-search-backdrop"));
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onCloseSaving).not.toHaveBeenCalled();
    unmountSaving();

    // 外部エラー表示
    render(<SmartCollectionError />);
    const errorEl = screen.getByTestId("bookshelf-search-smart-error");
    expect(errorEl).toHaveAttribute("role", "alert");
    expect(errorEl).toHaveTextContent("スマート棚の更新に失敗しました。");
  });

  it("失効済み rootFolderId および失効タグ保持時は警告チップを先頭表示し全館再選択・失効タグ個別解除で onChangeCriteria が発火すること (AC-BS-14, AC-BS-20, R1-20)", async () => {
    const user = userEvent.setup();
    const onChangeCriteria = vi.fn();

    render(
      <EditingSmartCollectionWithMissingRoot
        onChangeCriteria={onChangeCriteria}
      />,
    );

    const wingGroup = screen.getByTestId("bookshelf-search-wing-chips");
    const missingChip = within(wingGroup).getByTestId(
      "bookshelf-search-wing-chip-missing",
    );
    expect(missingChip).toHaveAttribute("aria-pressed", "true");
    expect(missingChip).toHaveTextContent(
      "無効または未登録の館（root-deleted）",
    );
    expect(wingGroup.firstElementChild).toBe(missingChip);

    const allChip = within(wingGroup).getByTestId(
      "bookshelf-search-wing-chip-all",
    );
    expect(allChip).toHaveAttribute("aria-pressed", "false");
    await user.click(allChip);
    expect(onChangeCriteria).toHaveBeenLastCalledWith({
      ...EMPTY_BOOKSHELF_FILTER_CRITERIA,
      rootFolderId: null,
      tags: ["失効タグ"],
    });

    const tagGroup = screen.getByRole("group", { name: "タグフィルタ" });
    const chips = within(tagGroup).getAllByTestId("bookshelf-search-tag-chip");
    expect(chips[0]).toHaveAttribute("data-tag", "失効タグ");
    expect(chips[0]).toHaveAttribute("aria-pressed", "true");
    expect(chips[0]).toHaveTextContent("#失効タグ（該当なし）");

    await user.click(chips[0]!);
    expect(onChangeCriteria).toHaveBeenLastCalledWith({
      ...EMPTY_BOOKSHELF_FILTER_CRITERIA,
      rootFolderId: "root-deleted",
      tags: [],
    });
  });

  it("availableTags が空でも criteria.tags に現在蔵書に存在しないタグがある場合は重複排除して先頭表示しタップで解除できること (AC-BS-14, AC-BS-20)", async () => {
    const user = userEvent.setup();
    const onChangeCriteria = vi.fn();

    render(
      <BookshelfSearchModal
        isOpen={true}
        criteria={{
          ...EMPTY_BOOKSHELF_FILTER_CRITERIA,
          tags: ["失効タグA", "失効タグA", "失効タグB"],
        }}
        activeRoots={[]}
        availableTags={[]}
        matchedItems={[]}
        totalSeriesCount={0}
        onChangeCriteria={onChangeCriteria}
        onResetCriteria={vi.fn()}
        onApplyToBookshelf={vi.fn()}
        onOpenDetail={vi.fn()}
        onQuickRead={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    const tagGroup = screen.getByRole("group", { name: "タグフィルタ" });
    const chips = within(tagGroup).getAllByTestId("bookshelf-search-tag-chip");
    expect(chips).toHaveLength(2);
    expect(chips[0]).toHaveAttribute("data-tag", "失効タグA");
    expect(chips[0]).toHaveAttribute("aria-pressed", "true");
    expect(chips[0]).toHaveTextContent("#失効タグA（該当なし）");
    expect(chips[1]).toHaveAttribute("data-tag", "失効タグB");
    expect(chips[1]).toHaveAttribute("aria-pressed", "true");
    expect(chips[1]).toHaveTextContent("#失効タグB（該当なし）");

    await user.click(chips[0]!);
    expect(onChangeCriteria).toHaveBeenLastCalledWith({
      ...EMPTY_BOOKSHELF_FILTER_CRITERIA,
      tags: ["失効タグB"],
    });
  });

  it("スマート棚編集モードの50件超過時はスマート棚更新経由の案内文言を表示すること (AC-BS-15, AC-BS-20, R1-20)", () => {
    const overflowItems = OverflowPreview.args?.matchedItems ?? [];
    render(
      <EditingSmartCollection
        matchedItems={overflowItems}
        totalSeriesCount={120}
      />,
    );

    expect(screen.queryByTestId("bookshelf-search-apply-button")).toBeNull();
    expect(
      screen.getByTestId("bookshelf-search-overflow-notice"),
    ).toHaveTextContent(
      "他 5 件の結果があります。「スマート棚を更新」してマイ書架／ピル選択すると本棚で全件確認できます",
    );
  });

  it("WithManyTagsストーリーで大量タグ領域が高さ制限・独立スクロールとなり、ダイアログとバックドロップのスクロール封じ込めクラスが付与されること (AC-BS-14, AC-BS-16)", () => {
    render(<WithManyTags />);

    const backdrop = screen.getByTestId("bookshelf-search-backdrop");
    expect(backdrop).toHaveClass("touch-none");

    const dialog = screen.getByTestId("bookshelf-search-modal");
    expect(dialog).toHaveClass(
      "max-h-[88dvh]",
      "overflow-hidden",
      "overscroll-contain",
    );

    const tagGroup = screen.getByRole("group", { name: "タグフィルタ" });
    expect(tagGroup).toHaveClass(
      "max-h-24",
      "overflow-y-auto",
      "overscroll-contain",
    );
    expect(screen.getAllByTestId("bookshelf-search-tag-chip")).toHaveLength(35);
  });

  it("検索キーワード入力欄に enterKeyHint='search' が付与され、非変換中の Enter キーで blur() される一方、IME変換中や他キーでは blur() されないこと (AC-BS-14)", () => {
    render(<Default />);

    const input = screen.getByTestId(
      "bookshelf-search-input",
    ) as HTMLInputElement;
    expect(input).toHaveAttribute("enterkeyhint", "search");

    const blurSpy = vi.spyOn(input, "blur");

    // Enter 以外のキーでは blur されない
    fireEvent.keyDown(input, { key: "a" });
    expect(blurSpy).not.toHaveBeenCalled();

    // IME 変換中の Enter では blur されない
    fireEvent.keyDown(input, { key: "Enter", isComposing: true });
    expect(blurSpy).not.toHaveBeenCalled();

    // 非変換中の Enter でキーボードを閉じるため blur() される
    fireEvent.keyDown(input, { key: "Enter", isComposing: false });
    expect(blurSpy).toHaveBeenCalledTimes(1);
  });

  it("通常検索モードで各結果行に配架ロケーションと「棚へ →」ボタンを表示し、押下で SearchWarpTarget を通知すること (AC-BS-34)", async () => {
    const user = userEvent.setup();
    const onWarpToShelf = vi.fn();

    render(<Default onWarpToShelf={onWarpToShelf} />);

    const items = screen.getAllByTestId("bookshelf-search-result-item");
    expect(items).toHaveLength(3);

    // ダンジョン飯（ファンタジー館 / 先頭タグ ファンタジー）
    expect(
      within(items[0]!).getByTestId("bookshelf-search-result-location"),
    ).toHaveTextContent("✨ ファンタジー館 › ジャンル書架 › ファンタジー");

    const warpButton = within(items[0]!).getByTestId(
      "bookshelf-search-warp-shelf",
    );
    expect(warpButton).toHaveTextContent("棚へ →");
    expect(warpButton).not.toBeDisabled();

    await user.click(warpButton);
    expect(onWarpToShelf).toHaveBeenCalledTimes(1);
    expect(onWarpToShelf).toHaveBeenCalledWith({
      wingRootFolderId: "root-fantasy",
      wingIcon: "✨",
      wingName: "ファンタジー館",
      l1StackId: "genre",
      l1Title: "ジャンル書架",
      l2StackId: "genre:ファンタジー",
      l2Title: "ファンタジー",
      seriesId: "series-dungeon",
      locationLabel: "✨ ファンタジー館 › ジャンル書架 › ファンタジー",
    });
  });

  it("スマート棚編集モード・onWarpToShelf未指定・所属館不在時は「棚へ →」ボタンを非表示にし、保存中は非活性化すること (AC-BS-34)", () => {
    // 1. スマート棚編集モードではロケーションは表示するが「棚へ →」ボタンは非表示
    const { unmount: unmountEdit } = render(
      <EditingSmartCollection onWarpToShelf={vi.fn()} />,
    );
    expect(
      screen.getByTestId("bookshelf-search-result-location"),
    ).toHaveTextContent("✨ ファンタジー館 › ジャンル書架 › ファンタジー");
    expect(screen.queryByTestId("bookshelf-search-warp-shelf")).toBeNull();
    unmountEdit();

    // 2. onWarpToShelf 未指定時はロケーションのみ表示し「棚へ →」ボタンは非表示
    const { unmount: unmountNoHandler } = render(
      <Default onWarpToShelf={undefined} />,
    );
    expect(
      screen.getAllByTestId("bookshelf-search-result-location"),
    ).toHaveLength(3);
    expect(screen.queryByTestId("bookshelf-search-warp-shelf")).toBeNull();
    unmountNoHandler();

    // 3. activeRoots が空（resolveSearchWarpTarget === null）時はロケーション・ボタンともに非表示
    const { unmount: unmountNoRoot } = render(
      <Default activeRoots={[]} onWarpToShelf={vi.fn()} />,
    );
    expect(screen.queryByTestId("bookshelf-search-result-location")).toBeNull();
    expect(screen.queryByTestId("bookshelf-search-warp-shelf")).toBeNull();
    unmountNoRoot();

    // 4. 通常モードで isSavingSmartCollection=true の場合は「棚へ →」ボタンも disabled
    render(<Default isSavingSmartCollection={true} onWarpToShelf={vi.fn()} />);
    for (const btn of screen.getAllByTestId("bookshelf-search-warp-shelf")) {
      expect(btn).toBeDisabled();
    }
  });

  it("fallbackFocusRefs が指定された場合、閉鎖時に第1候補残存なら第1候補・消失なら第2候補へフォーカス復帰すること (AC-BS-16, R1-01)", () => {
    const primaryRef = createRef<HTMLButtonElement>();
    const secondaryRef = createRef<HTMLButtonElement>();

    function ModalHarness({
      isOpen,
      showPrimary = true,
    }: {
      readonly isOpen: boolean;
      readonly showPrimary?: boolean;
    }) {
      return (
        <div>
          {showPrimary && (
            <button
              ref={primaryRef}
              type="button"
              data-testid="search-primary-fallback"
            >
              条件を編集
            </button>
          )}
          <button
            ref={secondaryRef}
            type="button"
            data-testid="search-secondary-fallback"
          >
            上へ
          </button>
          <BookshelfSearchModal
            isOpen={isOpen}
            criteria={EMPTY_BOOKSHELF_FILTER_CRITERIA}
            activeRoots={[]}
            availableTags={[]}
            matchedItems={[]}
            totalSeriesCount={0}
            fallbackFocusRefs={[primaryRef, secondaryRef]}
            onChangeCriteria={vi.fn()}
            onResetCriteria={vi.fn()}
            onApplyToBookshelf={vi.fn()}
            onOpenDetail={vi.fn()}
            onQuickRead={vi.fn()}
            onClose={vi.fn()}
          />
        </div>
      );
    }

    // 1. キャンセル閉鎖などで第1候補が残存している場合は第1候補へ復帰
    const { rerender } = render(<ModalHarness isOpen={false} showPrimary />);
    document.body.focus();
    const bodyActiveSpy = vi
      .spyOn(document, "activeElement", "get")
      .mockReturnValue(document.body);
    rerender(<ModalHarness isOpen={true} showPrimary />);
    bodyActiveSpy.mockRestore();

    rerender(<ModalHarness isOpen={false} showPrimary />);
    expect(document.activeElement).toBe(
      screen.getByTestId("search-primary-fallback"),
    );

    // 2. 更新成功等で第1候補が閉鎖コミット時に消失した場合は第2候補へ復帰
    const bodyActiveSpy2 = vi
      .spyOn(document, "activeElement", "get")
      .mockReturnValue(document.body);
    rerender(<ModalHarness isOpen={true} showPrimary />);
    bodyActiveSpy2.mockRestore();

    rerender(<ModalHarness isOpen={false} showPrimary={false} />);
    expect(document.activeElement).toBe(
      screen.getByTestId("search-secondary-fallback"),
    );
  });
});
