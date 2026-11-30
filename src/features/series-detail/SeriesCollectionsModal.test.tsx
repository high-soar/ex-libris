import { composeStories } from "@storybook/react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { createRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CollectionRecord } from "../../storage/types";
import { SeriesCollectionsModal } from "./SeriesCollectionsModal";
import * as stories from "./SeriesCollectionsModal.stories";

const { Default, EmptyManualCollections, SavingState, WithError, Closed } =
  composeStories(stories);

describe("SeriesCollectionsModal", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("全 Story がエラーなく描画され、閉鎖状態は null を返す (AC-SD-13)", () => {
    const closedResult = render(<Closed />);
    expect(screen.queryByRole("dialog")).toBeNull();
    closedResult.unmount();

    const defaultResult = render(<Default />);
    const dialog = screen.getByRole("dialog", { name: "コレクション設定" });
    expect(dialog).toHaveAttribute("aria-modal", "true");
    expect(screen.getByText("葬送のフリーレン")).toBeInTheDocument();
    const checkboxes = screen.getAllByTestId("series-collections-checkbox");
    expect(checkboxes).toHaveLength(3);
    expect(checkboxes[0]).toBeChecked();
    expect(checkboxes[1]).not.toBeChecked();
    expect(checkboxes[2]).not.toBeChecked();
    defaultResult.unmount();

    const emptyResult = render(<EmptyManualCollections />);
    expect(screen.getByTestId("series-collections-empty")).toBeInTheDocument();
    emptyResult.unmount();

    const savingResult = render(<SavingState />);
    expect(
      screen.getByTestId("series-collections-close-button"),
    ).toBeDisabled();
    expect(screen.getByTestId("series-collections-save-button")).toBeDisabled();
    expect(
      screen.getByTestId("series-collections-quick-create-button"),
    ).toBeDisabled();
    savingResult.unmount();

    const errorResult = render(<WithError />);
    expect(screen.getByRole("alert")).toHaveTextContent(
      "コレクション設定の保存に失敗しました",
    );
    errorResult.unmount();
  });

  it("チェックボックス複数選択・解除して保存すると選択済み ID 一覧を通知する (AC-SD-13)", async () => {
    const onSave = vi.fn();
    const onClearError = vi.fn();

    render(<Default onSave={onSave} onClearError={onClearError} />);

    const checkboxes = screen.getAllByTestId("series-collections-checkbox");
    fireEvent.click(checkboxes[0]); // col-fav 解除
    fireEvent.click(checkboxes[1]); // col-reread 選択
    fireEvent.click(checkboxes[2]); // col-weekend 選択

    expect(checkboxes[0]).not.toBeChecked();
    expect(checkboxes[1]).toBeChecked();
    expect(checkboxes[2]).toBeChecked();
    expect(onClearError).toHaveBeenCalled();

    fireEvent.click(screen.getByTestId("series-collections-save-button"));
    await waitFor(() => {
      expect(onSave).toHaveBeenCalledWith(["col-reread", "col-weekend"]);
    });
  });

  it("その場で新規手動棚を作成すると一覧追加後に自動でチェック ON になり、空名・重複・例外は alert 表示する (AC-SD-13)", async () => {
    const created: CollectionRecord = {
      id: "col-new",
      name: "新着お気に入り",
      kind: "manual",
      smartFilterJson: null,
      sortOrder: 3,
      createdAt: 1735689900000,
      updatedAt: 1735689900000,
      deletedAt: null,
    };
    const onQuickCreateManualCollection = vi
      .fn()
      .mockResolvedValueOnce(created)
      .mockResolvedValueOnce(null)
      .mockRejectedValueOnce(new Error("作成失敗エラー"))
      .mockRejectedValueOnce("文字列例外");
    const onSave = vi.fn();
    const onClearError = vi.fn();

    const { rerender } = render(
      <Default
        onQuickCreateManualCollection={onQuickCreateManualCollection}
        onSave={onSave}
        onClearError={onClearError}
      />,
    );

    const input = screen.getByTestId("series-collections-quick-create-input");
    const createButton = screen.getByTestId(
      "series-collections-quick-create-button",
    );

    // 空文字バリデーション
    fireEvent.click(createButton);
    expect(screen.getByTestId("series-collections-error")).toHaveTextContent(
      "コレクション名を入力してください",
    );

    // 重複名バリデーション
    fireEvent.change(input, { target: { value: "お気に入り" } });
    fireEvent.click(createButton);
    expect(screen.getByTestId("series-collections-error")).toHaveTextContent(
      "同じ名前のコレクションが既に存在します。",
    );

    // 正常作成 -> 親が manualCollections を更新して再描画
    fireEvent.change(input, { target: { value: "  新着お気に入り  " } });
    fireEvent.click(createButton);

    await waitFor(() => {
      expect(onQuickCreateManualCollection).toHaveBeenCalledWith(
        "新着お気に入り",
      );
    });
    expect(input).toHaveValue("");

    rerender(
      <Default
        manualCollections={[
          ...(stories.default.args.manualCollections ?? []),
          created,
        ]}
        onQuickCreateManualCollection={onQuickCreateManualCollection}
        onSave={onSave}
        onClearError={onClearError}
      />,
    );

    // 自動チェック ON を確認して保存
    const checkboxes = screen.getAllByTestId("series-collections-checkbox");
    expect(checkboxes[3]).toBeChecked();
    fireEvent.click(screen.getByTestId("series-collections-save-button"));
    await waitFor(() => {
      expect(onSave).toHaveBeenCalledWith(["col-fav", "col-new"]);
    });

    // null 返却時は入力を維持
    fireEvent.change(input, { target: { value: "別棚A" } });
    fireEvent.click(createButton);
    await waitFor(() => {
      expect(onQuickCreateManualCollection).toHaveBeenCalledWith("別棚A");
    });
    expect(input).toHaveValue("別棚A");

    // Error 例外表示
    fireEvent.change(input, { target: { value: "別棚B" } });
    fireEvent.click(createButton);
    await waitFor(() => {
      expect(screen.getByTestId("series-collections-error")).toHaveTextContent(
        "作成失敗エラー",
      );
    });

    // 非 Error 例外表示
    fireEvent.change(input, { target: { value: "別棚C" } });
    fireEvent.click(createButton);
    await waitFor(() => {
      expect(screen.getByTestId("series-collections-error")).toHaveTextContent(
        "文字列例外",
      );
    });
  });

  it("既に選択済み ID を返す作成コールバックでも重複チェックせず、保存例外を alert 表示する (AC-SD-13, AC-SD-14)", async () => {
    const existingCollection = stories.default.args.manualCollections[0];
    const onQuickCreateManualCollection = vi
      .fn()
      .mockResolvedValueOnce(existingCollection);
    const onSave = vi.fn().mockRejectedValueOnce(new Error("保存失敗"));

    render(
      <Default
        onQuickCreateManualCollection={onQuickCreateManualCollection}
        onSave={onSave}
      />,
    );

    const input = screen.getByTestId("series-collections-quick-create-input");
    fireEvent.change(input, { target: { value: "新しい名前" } });
    fireEvent.click(
      screen.getByTestId("series-collections-quick-create-button"),
    );

    await waitFor(() => {
      expect(onQuickCreateManualCollection).toHaveBeenCalledWith("新しい名前");
    });

    fireEvent.click(screen.getByTestId("series-collections-save-button"));
    await waitFor(() => {
      expect(screen.getByTestId("series-collections-error")).toHaveTextContent(
        "保存失敗",
      );
    });
  });

  it("非保存時は Escape・バックドロップ・閉じる/キャンセルで閉鎖し、保存中は抑止する (AC-SD-14)", () => {
    const onClose = vi.fn();
    const onClearError = vi.fn();
    const fallbackFocusRef = createRef<HTMLButtonElement>();

    const { rerender } = render(
      <div>
        <button ref={fallbackFocusRef} type="button">
          開くボタン
        </button>
        <SeriesCollectionsModal
          isOpen
          seriesTitle="葬送のフリーレン"
          manualCollections={stories.default.args.manualCollections}
          assignedCollectionIds={["col-fav"]}
          isSaving={false}
          errorMessage={null}
          fallbackFocusRef={fallbackFocusRef}
          onQuickCreateManualCollection={vi.fn()}
          onSave={vi.fn()}
          onClearError={onClearError}
          onClose={onClose}
        />
      </div>,
    );

    // 非 Escape キーは無視
    fireEvent.keyDown(window, { key: "Enter" });
    expect(onClose).not.toHaveBeenCalled();

    // Escape で閉鎖
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);

    // バックドロップクリックで閉鎖
    fireEvent.click(screen.getByTestId("series-collections-backdrop"));
    expect(onClose).toHaveBeenCalledTimes(2);

    // 閉じる・キャンセルボタンで閉鎖
    fireEvent.click(screen.getByTestId("series-collections-close-button"));
    fireEvent.click(screen.getByTestId("series-collections-cancel-button"));
    expect(onClose).toHaveBeenCalledTimes(4);

    // 保存中は Escape / バックドロップ / フォーム submit をすべて抑止
    const onQuickCreate = vi.fn();
    const onSave = vi.fn();
    rerender(
      <div>
        <button ref={fallbackFocusRef} type="button">
          開くボタン
        </button>
        <SeriesCollectionsModal
          isOpen
          seriesTitle="葬送のフリーレン"
          manualCollections={stories.default.args.manualCollections}
          assignedCollectionIds={["col-fav"]}
          isSaving
          errorMessage={null}
          fallbackFocusRef={fallbackFocusRef}
          onQuickCreateManualCollection={onQuickCreate}
          onSave={onSave}
          onClearError={onClearError}
          onClose={onClose}
        />
      </div>,
    );

    fireEvent.keyDown(window, { key: "Escape" });
    fireEvent.click(screen.getByTestId("series-collections-backdrop"));
    fireEvent.submit(
      screen
        .getByTestId("series-collections-quick-create-input")
        .closest("form")!,
    );
    expect(onClose).toHaveBeenCalledTimes(4);
    expect(onQuickCreate).not.toHaveBeenCalled();
    expect(onSave).not.toHaveBeenCalled();

    // 再オープン時に選択状態・入力・エラーが初期化され、閉鎖時にフォーカス復帰する
    rerender(
      <div>
        <button ref={fallbackFocusRef} type="button">
          開くボタン
        </button>
        <SeriesCollectionsModal
          isOpen={false}
          seriesTitle="葬送のフリーレン"
          manualCollections={stories.default.args.manualCollections}
          assignedCollectionIds={["col-reread"]}
          isSaving={false}
          errorMessage={null}
          fallbackFocusRef={fallbackFocusRef}
          onQuickCreateManualCollection={onQuickCreate}
          onSave={onSave}
          onClose={onClose}
        />
      </div>,
    );
    expect(document.activeElement).toBe(fallbackFocusRef.current);

    rerender(
      <div>
        <button ref={fallbackFocusRef} type="button">
          開くボタン
        </button>
        <SeriesCollectionsModal
          isOpen
          seriesTitle="葬送のフリーレン"
          manualCollections={stories.default.args.manualCollections}
          assignedCollectionIds={["col-reread"]}
          isSaving={false}
          errorMessage={null}
          fallbackFocusRef={fallbackFocusRef}
          onQuickCreateManualCollection={onQuickCreate}
          onSave={onSave}
          onClose={onClose}
        />
      </div>,
    );

    const checkboxes = screen.getAllByTestId("series-collections-checkbox");
    expect(checkboxes[0]).not.toBeChecked();
    expect(checkboxes[1]).toBeChecked();
  });

  it("バックドロップに有効な Tailwind クラスを用いフッター下部にセーフエリアパディングを付与すること (R1-21)", () => {
    render(<Default />);

    const backdrop = screen.getByTestId("series-collections-backdrop");
    expect(backdrop).toHaveClass("bg-slate-950/80");
    expect(backdrop).not.toHaveClass("backdrop-blur-xs");

    const dialog = screen.getByRole("dialog", { name: "コレクション設定" });
    const footer = dialog.querySelector("footer");
    expect(footer).not.toBeNull();
    expect(footer).toHaveStyle({
      paddingBottom: "calc(1.25rem + env(safe-area-inset-bottom, 0px))",
    });
    expect(footer?.style.paddingBottom).toContain("safe-area-inset-bottom");
  });
});
