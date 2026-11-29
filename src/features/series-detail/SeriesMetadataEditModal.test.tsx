import { composeStories } from "@storybook/react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { SeriesMetadataEditModal } from "./SeriesMetadataEditModal";
import * as stories from "./SeriesMetadataEditModal.stories";

const { Default, MinimalSeries, Saving, SaveError, Closed } =
  composeStories(stories);

describe("SeriesMetadataEditModal", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("Closedストーリーでは何も描画しないこと (AC-SD-10, AC-SD-11)", () => {
    const { container } = render(<Closed />);
    expect(container.firstElementChild).toBeEmptyDOMElement();
    expect(screen.queryByTestId("series-metadata-edit-modal")).toBeNull();
    expect(screen.queryByTestId("metadata-edit-backdrop")).toBeNull();
  });

  it("Default・MinimalSeriesストーリーで全フィールド初期値・ロック初期ON・正規化保存・バリデーション・閉鎖が動作すること (AC-SD-10, AC-SD-11)", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    const onClose = vi.fn();

    const { unmount } = render(
      <Default onSubmit={onSubmit} onClose={onClose} />,
    );

    const dialog = screen.getByTestId("series-metadata-edit-modal");
    expect(dialog).toHaveAttribute("role", "dialog");
    expect(dialog).toHaveAttribute("aria-modal", "true");
    expect(dialog).toHaveAttribute("aria-label", "書誌情報を手動編集");

    const titleInput = screen.getByTestId("metadata-edit-title-input");
    const readingInput = screen.getByTestId("metadata-edit-reading-input");
    const authorsInput = screen.getByTestId("metadata-edit-authors-input");
    const publisherInput = screen.getByTestId("metadata-edit-publisher-input");
    const labelInput = screen.getByTestId("metadata-edit-label-input");
    const statusSelect = screen.getByTestId("metadata-edit-status-select");
    const knownVolumesInput = screen.getByTestId(
      "metadata-edit-known-volumes-input",
    );
    const tagsInput = screen.getByTestId("metadata-edit-tags-input");
    const synopsisInput = screen.getByTestId("metadata-edit-synopsis-input");
    const lockCheckbox = screen.getByTestId("metadata-edit-lock-checkbox");

    expect(titleInput).toHaveValue("ダンジョン飯");
    expect(readingInput).toHaveValue("だんじょんめし");
    expect(authorsInput).toHaveValue("九井諒子");
    expect(publisherInput).toHaveValue("KADOKAWA");
    expect(labelInput).toHaveValue("ハルタコミックス");
    expect(statusSelect).toHaveValue("completed");
    expect(knownVolumesInput).toHaveValue("14");
    expect(tagsInput).toHaveValue("ファンタジー, グルメ");
    expect(synopsisInput).toHaveValue(
      "妹を救うため、迷宮の魔物を調理して食べる冒険記。",
    );
    expect(lockCheckbox).toBeChecked();

    // 1. タイトル空文字バリデーションエラー
    await user.clear(titleInput);
    await user.click(screen.getByTestId("metadata-edit-submit-button"));
    expect(screen.getByTestId("metadata-edit-error")).toHaveAttribute(
      "role",
      "alert",
    );
    expect(screen.getByTestId("metadata-edit-error")).toHaveTextContent(
      "作品タイトルは必須です",
    );
    expect(onSubmit).not.toHaveBeenCalled();

    // 2. 既刊巻数の不正値（非数字・0）バリデーションエラー
    await user.type(titleInput, "ダンジョン飯 改");
    expect(screen.queryByTestId("metadata-edit-error")).toBeNull();

    await user.clear(knownVolumesInput);
    await user.type(knownVolumesInput, "abc");
    await user.click(screen.getByTestId("metadata-edit-submit-button"));
    expect(screen.getByTestId("metadata-edit-error")).toHaveTextContent(
      "既刊巻数は 1 以上の整数または空欄で入力してください",
    );
    expect(onSubmit).not.toHaveBeenCalled();

    await user.clear(knownVolumesInput);
    await user.type(knownVolumesInput, "0");
    await user.click(screen.getByTestId("metadata-edit-submit-button"));
    expect(screen.getByTestId("metadata-edit-error")).toHaveTextContent(
      "既刊巻数は 1 以上の整数または空欄で入力してください",
    );
    expect(onSubmit).not.toHaveBeenCalled();

    // 3. 読み仮名カタカナのひらがな自動正規化・区切り文字(読点/改行/カンマ)・チェックボックス解除・保存
    await user.clear(knownVolumesInput);
    await user.type(knownVolumesInput, "15");
    await user.clear(readingInput);
    await user.type(readingInput, "ダンジョンメシ カイ");
    fireEvent.blur(readingInput);
    expect(readingInput).toHaveValue("だんじょんめし かい");

    await user.clear(authorsInput);
    fireEvent.change(authorsInput, {
      target: { value: "九井諒子、監修チーム\n九井諒子, 編集" },
    });
    await user.clear(tagsInput);
    fireEvent.change(tagsInput, {
      target: { value: "ファンタジー、グルメ\n冒険, ファンタジー" },
    });
    await user.selectOptions(statusSelect, "ongoing");
    await user.clear(publisherInput);
    await user.type(publisherInput, "エンターブレイン");
    await user.clear(labelInput);
    await user.type(labelInput, "ビームコミックス");
    await user.clear(synopsisInput);
    await user.type(synopsisInput, "更新後あらすじ");
    await user.click(lockCheckbox);
    expect(lockCheckbox).not.toBeChecked();

    await user.click(screen.getByTestId("metadata-edit-submit-button"));
    expect(onSubmit).toHaveBeenCalledWith({
      title: "ダンジョン飯 改",
      titleReading: "だんじょんめし かい",
      authors: ["九井諒子", "監修チーム", "編集"],
      publisher: "エンターブレイン",
      label: "ビームコミックス",
      tags: ["ファンタジー", "グルメ", "冒険"],
      synopsis: "更新後あらすじ",
      publicationStatus: "ongoing",
      knownTotalVolumes: 15,
      metadataLocked: false,
    });

    // 4. 閉じる・キャンセル・背景クリック・Escape
    await user.click(screen.getByTestId("close-metadata-edit-button"));
    expect(onClose).toHaveBeenCalledTimes(1);
    await user.click(screen.getByTestId("metadata-edit-cancel-button"));
    expect(onClose).toHaveBeenCalledTimes(2);
    await user.click(screen.getByTestId("metadata-edit-backdrop"));
    expect(onClose).toHaveBeenCalledTimes(3);
    fireEvent.keyDown(window, { key: "Enter" });
    expect(onClose).toHaveBeenCalledTimes(3);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(4);
    unmount();

    // 5. MinimalSeries（空の読み仮名→タイトルから自動生成、既刊巻数空欄→null）
    const onSubmitMinimal = vi.fn();
    render(<MinimalSeries onSubmit={onSubmitMinimal} />);
    const minReading = screen.getByTestId("metadata-edit-reading-input");
    fireEvent.blur(minReading);
    expect(minReading).toHaveValue("");
    await user.click(screen.getByTestId("metadata-edit-submit-button"));
    expect(onSubmitMinimal).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "ダンジョン飯",
        titleReading: "だんじょん飯",
        knownTotalVolumes: null,
        publicationStatus: "unknown",
        metadataLocked: true,
      }),
    );
  });

  it("Saving・SaveErrorストーリーで保存中の全操作抑止と保存エラーalert表示を行うこと (AC-SD-11, AC-SD-12)", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    const onClose = vi.fn();

    const { unmount } = render(
      <Saving onSubmit={onSubmit} onClose={onClose} />,
    );
    expect(screen.getByTestId("metadata-edit-title-input")).toBeDisabled();
    expect(screen.getByTestId("metadata-edit-reading-input")).toBeDisabled();
    expect(screen.getByTestId("metadata-edit-authors-input")).toBeDisabled();
    expect(screen.getByTestId("metadata-edit-publisher-input")).toBeDisabled();
    expect(screen.getByTestId("metadata-edit-label-input")).toBeDisabled();
    expect(screen.getByTestId("metadata-edit-status-select")).toBeDisabled();
    expect(
      screen.getByTestId("metadata-edit-known-volumes-input"),
    ).toBeDisabled();
    expect(screen.getByTestId("metadata-edit-tags-input")).toBeDisabled();
    expect(screen.getByTestId("metadata-edit-synopsis-input")).toBeDisabled();
    expect(screen.getByTestId("metadata-edit-lock-checkbox")).toBeDisabled();
    expect(screen.getByTestId("close-metadata-edit-button")).toBeDisabled();
    expect(screen.getByTestId("metadata-edit-cancel-button")).toBeDisabled();
    expect(screen.getByTestId("metadata-edit-submit-button")).toBeDisabled();
    expect(screen.getByTestId("metadata-edit-submit-button")).toHaveTextContent(
      "保存中...",
    );

    fireEvent.submit(screen.getByTestId("metadata-edit-form"));
    await user.click(screen.getByTestId("metadata-edit-backdrop"));
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onSubmit).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    unmount();

    render(<SaveError />);
    const alert = screen.getByTestId("metadata-edit-error");
    expect(alert).toHaveAttribute("role", "alert");
    expect(alert).toHaveTextContent("書誌情報の保存に失敗しました");
  });

  it("再オープンやシリーズ切替時にフォーム下書きが最新seriesでリセットされ、フォーカストラップが動作すること (AC-SD-10, AC-SD-11)", async () => {
    const user = userEvent.setup();
    const trigger = document.createElement("button");
    document.body.appendChild(trigger);
    trigger.focus();

    const fallbackRef = { current: trigger };
    const baseSeries = Default.args.series!;
    const { rerender } = render(
      <SeriesMetadataEditModal
        isOpen={true}
        series={baseSeries}
        isSaving={false}
        errorMessage=""
        fallbackFocusRef={fallbackRef}
        onSubmit={vi.fn()}
        onClose={vi.fn()}
      />,
    );

    expect(screen.queryByTestId("metadata-edit-error")).toBeNull();
    const closeBtn = screen.getByTestId("close-metadata-edit-button");
    const submitBtn = screen.getByTestId("metadata-edit-submit-button");
    expect(document.activeElement).toBe(closeBtn);

    const shiftTab = new KeyboardEvent("keydown", {
      key: "Tab",
      shiftKey: true,
      cancelable: true,
    });
    document.dispatchEvent(shiftTab);
    expect(document.activeElement).toBe(submitBtn);

    // 入力編集した状態で閉じ、再オープンすると元シリーズ値へリセットされること
    const titleInput = screen.getByTestId("metadata-edit-title-input");
    await user.clear(titleInput);
    await user.type(titleInput, "一時編集タイトル");

    rerender(
      <SeriesMetadataEditModal
        isOpen={false}
        series={baseSeries}
        isSaving={false}
        errorMessage={null}
        fallbackFocusRef={fallbackRef}
        onSubmit={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    expect(document.activeElement).toBe(trigger);

    rerender(
      <SeriesMetadataEditModal
        isOpen={true}
        series={{
          ...baseSeries,
          id: "series-2",
          title: "別作品タイトル",
          knownTotalVolumes: null,
        }}
        isSaving={false}
        errorMessage={null}
        fallbackFocusRef={fallbackRef}
        onSubmit={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByTestId("metadata-edit-title-input")).toHaveValue(
      "別作品タイトル",
    );
    expect(screen.getByTestId("metadata-edit-known-volumes-input")).toHaveValue(
      "",
    );

    trigger.remove();
  });
});
