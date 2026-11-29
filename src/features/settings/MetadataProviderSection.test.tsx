import { composeStories } from "@storybook/react";
import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { MetadataProviderSection } from "./MetadataProviderSection";
import * as stories from "./MetadataProviderSection.stories";

const { KeylessDefault, ConfiguredMasked, Saving, FeedbackSaved, ErrorState } =
  composeStories(stories);

describe("MetadataProviderSection", () => {
  it("KeylessDefaultストーリーで公開書誌API説明・未設定バッジ・パスワード入力欄・空送信抑止を検証すること (AC-ST-10, AC-MD-09)", async () => {
    const user = userEvent.setup();
    const onChangeApiKeyInput = vi.fn();
    const onSaveApiKey = vi.fn();

    render(
      <KeylessDefault
        onChangeApiKeyInput={onChangeApiKeyInput}
        onSaveApiKey={onSaveApiKey}
      />,
    );

    const section = screen.getByTestId("metadata-provider-section");
    expect(section).toHaveClass("bg-slate-900", "border", "border-slate-800");
    expect(section).toHaveTextContent("NDL サーチ");
    expect(section).toHaveTextContent("AniList");
    expect(section).toHaveTextContent("Google Books");

    expect(screen.getByTestId("google-books-api-key-status")).toHaveTextContent(
      "未設定（キーレス）",
    );

    const input = screen.getByTestId("google-books-api-key-input");
    expect(input).toHaveAttribute("type", "password");
    expect(input).toHaveAttribute("autocomplete", "off");
    expect(input).toBeEnabled();

    const saveBtn = screen.getByTestId("save-google-books-api-key-button");
    expect(saveBtn).toBeDisabled();
    expect(saveBtn).toHaveTextContent("キーを保存");
    expect(saveBtn).toHaveClass("touch-manipulation");

    expect(
      screen.queryByTestId("clear-google-books-api-key-button"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByTestId("metadata-settings-feedback"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByTestId("metadata-settings-error"),
    ).not.toBeInTheDocument();

    await user.type(input, "A");
    expect(onChangeApiKeyInput).toHaveBeenCalledWith("A");

    // 空入力時のフォーム submit は onSaveApiKey を呼ばない
    const form = input.closest("form")!;
    const submitEvent = new Event("submit", {
      bubbles: true,
      cancelable: true,
    });
    fireEvent(form, submitEvent);
    expect(submitEvent.defaultPrevented).toBe(true);
    expect(onSaveApiKey).not.toHaveBeenCalled();
  });

  it("ConfiguredMaskedストーリーで設定済み（マスク保護）バッジ・削除ボタン・非空入力保存が動作すること (AC-ST-10, AC-MD-09)", async () => {
    const user = userEvent.setup();
    const onSaveApiKey = vi.fn();
    const onClearApiKey = vi.fn();

    render(
      <ConfiguredMasked
        apiKeyInput="AIzaSy-test-key"
        onSaveApiKey={onSaveApiKey}
        onClearApiKey={onClearApiKey}
      />,
    );

    expect(screen.getByTestId("google-books-api-key-status")).toHaveTextContent(
      "設定済み（マスク保護）",
    );

    const saveBtn = screen.getByTestId("save-google-books-api-key-button");
    expect(saveBtn).toBeEnabled();
    await user.click(saveBtn);
    expect(onSaveApiKey).toHaveBeenCalledTimes(1);

    const clearBtn = screen.getByTestId("clear-google-books-api-key-button");
    expect(clearBtn).toBeEnabled();
    expect(clearBtn).toHaveTextContent("キーを削除");
    expect(clearBtn).toHaveClass("touch-manipulation");
    await user.click(clearBtn);
    expect(onClearApiKey).toHaveBeenCalledTimes(1);
  });

  it("Savingストーリーで保存中表示かつ入力欄・保存ボタン・削除ボタンをすべて非活性化すること (AC-ST-06, AC-MD-09)", () => {
    const onSaveApiKey = vi.fn();
    render(<Saving onSaveApiKey={onSaveApiKey} />);

    const input = screen.getByTestId("google-books-api-key-input");
    const saveBtn = screen.getByTestId("save-google-books-api-key-button");
    const clearBtn = screen.getByTestId("clear-google-books-api-key-button");

    expect(input).toBeDisabled();
    expect(saveBtn).toBeDisabled();
    expect(saveBtn).toHaveTextContent("保存中...");
    expect(clearBtn).toBeDisabled();

    fireEvent.submit(input.closest("form")!);
    expect(onSaveApiKey).not.toHaveBeenCalled();
  });

  it("FeedbackSavedとErrorStateでフィードバック・role='alert'エラーを表示し、空文字時は非表示にすること (AC-ST-10, AC-MD-09)", () => {
    const { unmount: unmountFeedback } = render(<FeedbackSaved />);
    const feedback = screen.getByTestId("metadata-settings-feedback");
    expect(feedback).toHaveAttribute("role", "status");
    expect(feedback).toHaveTextContent(
      "Google Books API キーを端末ローカルに保存しました。",
    );
    unmountFeedback();

    const { unmount: unmountError } = render(<ErrorState />);
    const error = screen.getByTestId("metadata-settings-error");
    expect(error).toHaveAttribute("role", "alert");
    expect(error).toHaveTextContent(
      "Google Books API キーの保存に失敗しました。",
    );
    unmountError();

    // 空文字の feedbackMessage / errorMessage は DOM に描画しない
    render(
      <MetadataProviderSection
        hasGoogleBooksApiKey={false}
        apiKeyInput="   "
        isSaving={false}
        feedbackMessage=""
        errorMessage=""
        onChangeApiKeyInput={vi.fn()}
        onSaveApiKey={vi.fn()}
        onClearApiKey={vi.fn()}
      />,
    );
    expect(
      screen.queryByTestId("metadata-settings-feedback"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByTestId("metadata-settings-error"),
    ).not.toBeInTheDocument();
    expect(
      screen.getByTestId("save-google-books-api-key-button"),
    ).toBeDisabled();
  });
});
