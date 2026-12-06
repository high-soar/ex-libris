import { composeStories } from "@storybook/react";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  type MockInstance,
  vi,
} from "vitest";
import * as CoverThumbnailModule from "../../shared/ui/CoverThumbnail";
import { VolumeCoverSettingsModal } from "./VolumeCoverSettingsModal";
import * as stories from "./VolumeCoverSettingsModal.stories";

const {
  Default,
  CustomRepresentativeShortVolume,
  SavingState,
  WithError,
  Closed,
} = composeStories(stories);

describe("VolumeCoverSettingsModal", () => {
  let coverSpy: MockInstance<typeof CoverThumbnailModule.CoverThumbnail>;

  beforeEach(() => {
    coverSpy = vi
      .spyOn(CoverThumbnailModule, "CoverThumbnail")
      .mockImplementation(() => null);
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("閉鎖状態またはvolumeItem=nullの場合はDOMを出力しない (AC-SD-19)", () => {
    const { rerender } = render(<Closed />);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.queryByTestId("volume-cover-settings-modal")).toBeNull();
    expect(coverSpy).not.toHaveBeenCalled();

    const { container } = render(
      <VolumeCoverSettingsModal
        isOpen={true}
        volumeItem={null}
        volumeCount={3}
        knownTotalPages={null}
        isExplicitRepresentative={false}
        isSaving={false}
        errorMessage={null}
        onSubmit={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    expect(container.firstChild).toBeNull();
    rerender(<Closed />);
    expect(screen.queryByTestId("volume-cover-settings-modal")).toBeNull();
  });

  it("クロップ4択・1P〜5Pクイックボタン・ステッパー・全巻一括・代表表紙設定を操作して保存できる (AC-SD-17, AC-SD-18)", async () => {
    const onSubmit = vi.fn();
    const onClearError = vi.fn();

    render(<Default onSubmit={onSubmit} onClearError={onClearError} />);

    const dialog = screen.getByRole("dialog", { name: "表紙設定" });
    expect(dialog).toHaveAttribute("aria-modal", "true");
    expect(dialog).toHaveAttribute(
      "data-testid",
      "volume-cover-settings-modal",
    );
    expect(coverSpy).toHaveBeenCalledTimes(1);
    expect(screen.getByText("全 192 ページ")).toBeInTheDocument();

    // 初期選択: auto, 1P, applyToSeries=false, setAsRepresentative=false
    expect(screen.getByTestId("cover-crop-mode-auto")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByTestId("cover-page-preset-1")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByTestId("cover-page-decrement")).toBeDisabled();
    expect(screen.getByTestId("cover-page-input")).toHaveValue(1);
    expect(
      screen.getByTestId("cover-apply-to-series-checkbox"),
    ).not.toBeChecked();
    expect(
      screen.getByTestId("cover-set-representative-checkbox"),
    ).not.toBeChecked();

    // クロップ方式を左半分へ切替
    fireEvent.click(screen.getByTestId("cover-crop-mode-left-half"));
    expect(screen.getByTestId("cover-crop-mode-left-half")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByTestId("cover-crop-mode-auto")).toHaveAttribute(
      "aria-pressed",
      "false",
    );

    // クイックボタン 3P → インクリメント 4P → デクリメント 3P
    fireEvent.click(screen.getByTestId("cover-page-preset-3"));
    expect(screen.getByTestId("cover-page-input")).toHaveValue(3);
    fireEvent.click(screen.getByTestId("cover-page-increment"));
    expect(screen.getByTestId("cover-page-input")).toHaveValue(4);
    fireEvent.click(screen.getByTestId("cover-page-decrement"));
    expect(screen.getByTestId("cover-page-input")).toHaveValue(3);

    // 全巻一括 & 代表表紙を ON
    fireEvent.click(screen.getByTestId("cover-apply-to-series-checkbox"));
    fireEvent.click(screen.getByTestId("cover-set-representative-checkbox"));
    expect(screen.getByTestId("cover-apply-to-series-checkbox")).toBeChecked();
    expect(
      screen.getByTestId("cover-set-representative-checkbox"),
    ).toBeChecked();

    // 保存して反映
    fireEvent.click(screen.getByTestId("volume-cover-settings-save-button"));

    await waitFor(() => {
      expect(onSubmit).toHaveBeenCalledWith({
        coverCropMode: "left-half",
        coverPageIndex: 2,
        applyToSeries: true,
        setAsRepresentative: true,
      });
    });
    expect(onClearError).toHaveBeenCalled();
  });

  it("単巻作品では全巻一括チェックボックスを非表示とし、既知総ページ数を超えるプリセットボタンとインクリメントを無効化する (AC-SD-17, AC-SD-18)", () => {
    render(<CustomRepresentativeShortVolume />);

    expect(screen.queryByTestId("cover-apply-to-series-checkbox")).toBeNull();
    expect(
      screen.getByTestId("cover-set-representative-checkbox"),
    ).toBeChecked();
    expect(screen.getByTestId("cover-crop-mode-right-half")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByText("全 3 ページ")).toBeInTheDocument();

    expect(screen.getByTestId("cover-page-preset-1")).toBeEnabled();
    expect(screen.getByTestId("cover-page-preset-3")).toBeEnabled();
    expect(screen.getByTestId("cover-page-preset-4")).toBeDisabled();
    expect(screen.getByTestId("cover-page-preset-5")).toBeDisabled();
    // 現在 3P === knownTotalPages(3) なので increment は無効
    expect(screen.getByTestId("cover-page-increment")).toBeDisabled();
  });

  it("不正なページ番号や既知総ページ数超過時はバリデーションエラーを表示して送信を抑止する (AC-SD-17)", async () => {
    const onSubmit = vi.fn();
    render(<Default knownTotalPages={10} onSubmit={onSubmit} />);

    const input = screen.getByTestId("cover-page-input");

    // 0 は不正
    fireEvent.change(input, { target: { value: "0" } });
    fireEvent.click(screen.getByTestId("volume-cover-settings-save-button"));
    expect(screen.getByRole("alert")).toHaveTextContent(
      "表紙ページ番号は 1 以上の整数で入力してください。",
    );
    expect(onSubmit).not.toHaveBeenCalled();

    // 空文字も不正
    fireEvent.change(input, { target: { value: "" } });
    fireEvent.click(screen.getByTestId("volume-cover-settings-save-button"));
    expect(screen.getByRole("alert")).toHaveTextContent(
      "表紙ページ番号は 1 以上の整数で入力してください。",
    );
    expect(onSubmit).not.toHaveBeenCalled();

    // 既知総ページ数超過 (11 > 10)
    fireEvent.change(input, { target: { value: "11" } });
    fireEvent.click(screen.getByTestId("volume-cover-settings-save-button"));
    expect(screen.getByRole("alert")).toHaveTextContent(
      "表紙ページ番号は全 10 ページ以内で指定してください。",
    );
    expect(onSubmit).not.toHaveBeenCalled();

    // 不正値状態から increment を押すと 1 起点で 2 になること
    fireEvent.change(input, { target: { value: "" } });
    fireEvent.click(screen.getByTestId("cover-page-increment"));
    expect(input).toHaveValue(2);

    // 正常値で送信成功
    fireEvent.click(screen.getByTestId("volume-cover-settings-save-button"));
    await waitFor(() => {
      expect(onSubmit).toHaveBeenCalledWith({
        coverCropMode: "auto",
        coverPageIndex: 1,
        applyToSeries: false,
        setAsRepresentative: false,
      });
    });
  });

  it("非保存時はEscape・バックドロップ・キャンセル・閉じるでonCloseを呼び出し、保存中は全操作と閉鎖を抑止する (AC-SD-19)", () => {
    const onClose = vi.fn();
    const onClearError = vi.fn();
    const { rerender } = render(
      <Default onClose={onClose} onClearError={onClearError} />,
    );

    // 非 Escape キーは無視
    fireEvent.keyDown(window, { key: "Enter" });
    expect(onClose).not.toHaveBeenCalled();

    // Escape で閉鎖
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);

    // バックドロップクリックで閉鎖
    fireEvent.click(screen.getByTestId("volume-cover-settings-backdrop"));
    expect(onClose).toHaveBeenCalledTimes(2);

    // キャンセル・閉じるボタンで閉鎖
    fireEvent.click(screen.getByTestId("volume-cover-settings-cancel-button"));
    expect(onClose).toHaveBeenCalledTimes(3);
    fireEvent.click(screen.getByTestId("volume-cover-settings-close-button"));
    expect(onClose).toHaveBeenCalledTimes(4);

    // 保存中状態: 全ボタン・入力無効、Escape・バックドロップ・フォーム再送信を抑止
    const onSubmitDuringSaving = vi.fn();
    rerender(
      <SavingState
        onClose={onClose}
        onClearError={onClearError}
        onSubmit={onSubmitDuringSaving}
      />,
    );
    expect(
      screen.getByTestId("volume-cover-settings-save-button"),
    ).toBeDisabled();
    expect(
      screen.getByTestId("volume-cover-settings-save-button"),
    ).toHaveTextContent("保存中...");
    expect(
      screen.getByTestId("volume-cover-settings-cancel-button"),
    ).toBeDisabled();
    expect(
      screen.getByTestId("volume-cover-settings-close-button"),
    ).toBeDisabled();

    const savingForm = screen
      .getByTestId("volume-cover-settings-modal")
      .querySelector("form");
    expect(savingForm).not.toBeNull();
    fireEvent.submit(savingForm!);
    expect(onSubmitDuringSaving).not.toHaveBeenCalled();

    fireEvent.keyDown(window, { key: "Escape" });
    fireEvent.click(screen.getByTestId("volume-cover-settings-backdrop"));
    expect(onClose).toHaveBeenCalledTimes(4);
  });

  it("外部errorMessageおよびonSubmit例外時のrole='alert'表示と再オープン時のドラフト初期化を検証する (AC-SD-19)", async () => {
    const { rerender } = render(<WithError />);
    expect(screen.getByTestId("volume-cover-settings-error")).toHaveTextContent(
      "表紙設定の保存に失敗しました。",
    );

    // onSubmit が Error / 非 Error を投げた場合のローカルエラー表示
    const onSubmitRejectError = vi
      .fn()
      .mockRejectedValueOnce(new Error("DB書き込みエラー"))
      .mockRejectedValueOnce("文字列エラー");

    rerender(<Default knownTotalPages={null} onSubmit={onSubmitRejectError} />);
    expect(screen.queryByText(/全 .* ページ/)).toBeNull();

    fireEvent.click(screen.getByTestId("volume-cover-settings-save-button"));
    await waitFor(() => {
      expect(
        screen.getByTestId("volume-cover-settings-error"),
      ).toHaveTextContent("DB書き込みエラー");
    });

    fireEvent.click(screen.getByTestId("volume-cover-settings-save-button"));
    await waitFor(() => {
      expect(
        screen.getByTestId("volume-cover-settings-error"),
      ).toHaveTextContent("文字列エラー");
    });

    // 閉じて再度開くとドラフトとエラーが初期化される
    fireEvent.click(screen.getByTestId("cover-crop-mode-full"));
    rerender(<Default isOpen={false} onSubmit={onSubmitRejectError} />);
    rerender(<Default isOpen={true} onSubmit={onSubmitRejectError} />);
    expect(screen.getByTestId("cover-crop-mode-auto")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.queryByTestId("volume-cover-settings-error")).toBeNull();
  });
});
