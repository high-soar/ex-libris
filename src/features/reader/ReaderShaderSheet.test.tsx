import { composeStories } from "@storybook/react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  type MockInstance,
  vi,
} from "vitest";
import * as ReaderTapZoneDiagramModule from "../../shared/reader/ReaderTapZoneDiagram";
import { DEFAULT_CUSTOM_TAP_GRID } from "../../shared/reader/tapZone";
import type { ReaderInputSettings } from "../../shared/reader/types";
import {
  DEFAULT_SHADER_CORRECTION_PARAMS,
  SHADER_PARAM_RANGES,
} from "../../webgl/shaderParams";
import { ReaderShaderSheet } from "./ReaderShaderSheet";
import * as stories from "./ReaderShaderSheet.stories";

const {
  Default,
  CustomAdjusted,
  SavedFeedback,
  SaveErrorFeedback,
  SeriesPresetActive,
  InputSettingsRightHanded,
  InputSaveError,
  SavingLocked,
  Closed,
} = composeStories(stories);

describe("ReaderShaderSheet", () => {
  let tapZoneDiagramSpy: MockInstance<
    typeof ReaderTapZoneDiagramModule.ReaderTapZoneDiagram
  >;

  beforeEach(() => {
    tapZoneDiagramSpy = vi
      .spyOn(ReaderTapZoneDiagramModule, "ReaderTapZoneDiagram")
      .mockImplementation(() => null);
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("Closedストーリーではバックドロップ・シート本体とも描画しないこと (AC-RD-13, AC-RD-25)", () => {
    render(<Closed />);

    expect(
      screen.queryByTestId("reader-shader-backdrop"),
    ).not.toBeInTheDocument();
    expect(screen.queryByTestId("reader-shader-sheet")).not.toBeInTheDocument();
    expect(tapZoneDiagramSpy).not.toHaveBeenCalled();
  });

  it("Defaultストーリーで表示・画質設定ダイアログ・適用元バッジ・表示4項目・4スライダー・TapZoneDiagram埋込・操作ボタンを描画すること (AC-RD-13, AC-RD-25)", () => {
    render(<Default />);

    const backdrop = screen.getByTestId("reader-shader-backdrop");
    expect(backdrop).toHaveAttribute("aria-hidden", "true");
    expect(backdrop).toHaveClass("bg-transparent");

    const sheet = screen.getByTestId("reader-shader-sheet");
    expect(sheet).toHaveAttribute("role", "dialog");
    expect(sheet).toHaveAttribute("aria-modal", "true");
    expect(sheet).toHaveAttribute("aria-label", "表示・画質設定");
    expect(sheet).toHaveClass("overflow-y-auto", "overscroll-contain");
    expect(sheet).toHaveStyle({
      paddingBottom: "calc(1rem + env(safe-area-inset-bottom, 0px))",
    });
    expect(sheet.style.paddingBottom).toContain("safe-area-inset-bottom");
    expect(screen.getByRole("heading", { level: 2 })).toHaveTextContent(
      "表示・画質設定",
    );
    expect(screen.getByRole("heading", { level: 3 })).toHaveTextContent(
      "操作設定（端末共通・即時保存）",
    );

    expect(
      screen.getByTestId("reader-settings-source-badge"),
    ).toHaveTextContent("初期値");

    expect(screen.getByTestId("reader-sheet-direction-rtl")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByTestId("reader-sheet-direction-ltr")).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    expect(screen.getByTestId("reader-sheet-spread-auto")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByTestId("reader-sheet-spread-spread")).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    expect(screen.getByTestId("reader-sheet-spread-single")).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    expect(
      screen.getByTestId("reader-sheet-split-spread-toggle"),
    ).toHaveAttribute("aria-pressed", "false");
    expect(screen.getByTestId("reader-sheet-auto-crop-toggle")).toHaveAttribute(
      "aria-pressed",
      "false",
    );

    const sliderSpecs = [
      {
        testId: "shader-sharpness-slider",
        key: "sharpness",
        expectedValue: "0",
        expectedLabel: "0.00",
      },
      {
        testId: "shader-white-point-slider",
        key: "whitePoint",
        expectedValue: "1",
        expectedLabel: "1.00",
      },
      {
        testId: "shader-black-point-slider",
        key: "blackPoint",
        expectedValue: "0",
        expectedLabel: "0.00",
      },
      {
        testId: "shader-gamma-slider",
        key: "gamma",
        expectedValue: "1",
        expectedLabel: "1.00",
      },
    ] as const;

    for (const spec of sliderSpecs) {
      const slider = screen.getByTestId(spec.testId);
      const range = SHADER_PARAM_RANGES[spec.key];
      expect(slider).toHaveAttribute("type", "range");
      expect(slider).toHaveAttribute("dir", "ltr");
      expect(slider).toHaveAttribute("min", String(range.min));
      expect(slider).toHaveAttribute("max", String(range.max));
      expect(slider).toHaveAttribute("step", String(range.step));
      expect(slider).toHaveValue(spec.expectedValue);
      expect(slider).toHaveClass("touch-manipulation");
      expect(screen.getByTestId(`${spec.testId}-value`)).toHaveTextContent(
        spec.expectedLabel,
      );
    }

    const tapPresetStandard = screen.getByTestId(
      "reader-sheet-tap-preset-standard",
    );
    const tapPresetRight = screen.getByTestId(
      "reader-sheet-tap-preset-right-handed",
    );
    const tapPresetLeft = screen.getByTestId(
      "reader-sheet-tap-preset-left-handed",
    );
    const tapPresetCustom = screen.getByTestId(
      "reader-sheet-tap-preset-custom",
    );
    expect(tapPresetStandard).toHaveAttribute("aria-pressed", "true");
    expect(tapPresetStandard).toHaveTextContent("標準");
    expect(tapPresetStandard).toHaveClass("touch-manipulation");
    expect(tapPresetRight).toHaveAttribute("aria-pressed", "false");
    expect(tapPresetRight).toHaveTextContent("右手片手");
    expect(tapPresetLeft).toHaveAttribute("aria-pressed", "false");
    expect(tapPresetLeft).toHaveTextContent("左手片手");
    expect(tapPresetCustom).toHaveAttribute("aria-pressed", "false");
    expect(tapPresetCustom).toHaveTextContent("カスタム");

    expect(tapZoneDiagramSpy).toHaveBeenCalledWith(
      {
        readingDirection: "rtl",
        tapPreset: "standard",
        customTapGrid: DEFAULT_CUSTOM_TAP_GRID,
        showTempSpreadHint: true,
        interactive: false,
      },
      undefined,
    );

    const volumeKeyOff = screen.getByTestId("reader-sheet-volume-key-off");
    const volumeKeyStandard = screen.getByTestId(
      "reader-sheet-volume-key-standard",
    );
    const volumeKeyInverted = screen.getByTestId(
      "reader-sheet-volume-key-inverted",
    );
    expect(volumeKeyOff).toHaveAttribute("aria-pressed", "true");
    expect(volumeKeyOff).toHaveTextContent("OFF");
    expect(volumeKeyOff).toHaveClass("touch-manipulation");
    expect(volumeKeyStandard).toHaveAttribute("aria-pressed", "false");
    expect(volumeKeyStandard).toHaveTextContent("標準（-次/+前）");
    expect(volumeKeyInverted).toHaveAttribute("aria-pressed", "false");
    expect(volumeKeyInverted).toHaveTextContent("反転（+次/-前）");
    expect(
      screen.queryByTestId("reader-input-save-status"),
    ).not.toBeInTheDocument();

    expect(
      screen.queryByTestId("reader-save-series-preset-button"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByTestId("reader-clear-series-preset-button"),
    ).not.toBeInTheDocument();

    const resetButton = screen.getByTestId("shader-reset-button");
    const saveButton = screen.getByTestId("shader-save-default-button");
    const closeButton = screen.getByTestId("shader-sheet-close-button");
    expect(resetButton).toHaveTextContent("画質を初期値に戻す");
    expect(resetButton).toHaveClass("touch-manipulation");
    expect(resetButton.parentElement).toHaveTextContent("画質補正");
    expect(saveButton.parentElement).not.toContainElement(resetButton);
    expect(saveButton).toHaveTextContent("全体既定に保存");
    expect(saveButton).toHaveClass("touch-manipulation");
    expect(closeButton).toHaveTextContent("閉じる");
    expect(closeButton).toHaveClass("touch-manipulation");

    expect(screen.queryByTestId("shader-save-status")).not.toBeInTheDocument();
  });

  it("CustomAdjusted・SavedFeedback・SaveErrorFeedback・カスタムメッセージ・任意Props省略互換を描画すること (AC-RD-13, AC-RD-25)", () => {
    const { unmount: unmountAdjusted } = render(<CustomAdjusted />);
    expect(screen.getByTestId("shader-sharpness-slider")).toHaveValue("0.45");
    expect(
      screen.getByTestId("shader-sharpness-slider-value"),
    ).toHaveTextContent("0.45");
    expect(screen.getByTestId("shader-white-point-slider")).toHaveValue("0.92");
    expect(
      screen.getByTestId("shader-white-point-slider-value"),
    ).toHaveTextContent("0.92");
    expect(screen.getByTestId("shader-black-point-slider")).toHaveValue("0.08");
    expect(
      screen.getByTestId("shader-black-point-slider-value"),
    ).toHaveTextContent("0.08");
    expect(screen.getByTestId("shader-gamma-slider")).toHaveValue("0.85");
    expect(screen.getByTestId("shader-gamma-slider-value")).toHaveTextContent(
      "0.85",
    );
    unmountAdjusted();

    const { unmount: unmountSaved } = render(<SavedFeedback />);
    expect(
      screen.getByTestId("reader-settings-source-badge"),
    ).toHaveTextContent("全体既定");
    const savedStatus = screen.getByTestId("shader-save-status");
    expect(savedStatus).toHaveAttribute("role", "status");
    expect(savedStatus).toHaveTextContent("デフォルト設定を保存しました");
    unmountSaved();

    const { unmount: unmountError } = render(<SaveErrorFeedback />);
    const errorStatus = screen.getByTestId("shader-save-status");
    expect(errorStatus).toHaveAttribute("role", "alert");
    expect(errorStatus).toHaveTextContent("デフォルト設定の保存に失敗しました");
    unmountError();

    const { unmount: unmountCustomError } = render(
      <Default
        saveStatus="error"
        saveStatusMessage="作品設定の保存に失敗しました"
      />,
    );
    const customError = screen.getByTestId("shader-save-status");
    expect(customError).toHaveAttribute("role", "alert");
    expect(customError).toHaveTextContent("作品設定の保存に失敗しました");
    unmountCustomError();

    // 既存呼び出し互換: 新設任意Propsをすべて省略しても初期値で安全に描画・操作できること
    render(
      <ReaderShaderSheet
        isOpen={true}
        shaderParams={DEFAULT_SHADER_CORRECTION_PARAMS}
        onChangeShaderParams={vi.fn()}
        onReset={vi.fn()}
        onSaveDefault={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    expect(
      screen.getByTestId("reader-settings-source-badge"),
    ).toHaveTextContent("初期値");
    expect(
      screen.getByTestId("reader-sheet-tap-preset-standard"),
    ).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("reader-sheet-volume-key-off")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(tapZoneDiagramSpy).toHaveBeenLastCalledWith(
      {
        readingDirection: "rtl",
        tapPreset: "standard",
        customTapGrid: DEFAULT_CUSTOM_TAP_GRID,
        showTempSpreadHint: true,
        interactive: false,
      },
      undefined,
    );
    expect(screen.queryByTestId("shader-save-status")).not.toBeInTheDocument();
    expect(
      screen.queryByTestId("reader-input-save-status"),
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId("reader-sheet-direction-ltr"));
    fireEvent.click(screen.getByTestId("reader-sheet-spread-single"));
    fireEvent.click(screen.getByTestId("reader-sheet-split-spread-toggle"));
    fireEvent.click(screen.getByTestId("reader-sheet-auto-crop-toggle"));
    fireEvent.click(screen.getByTestId("reader-sheet-tap-preset-right-handed"));
    fireEvent.click(screen.getByTestId("reader-sheet-volume-key-standard"));
  });

  it("SeriesPresetActive・canSaveSeriesPreset差分・SavingLockedで作品プリセット操作と保存中ロックが動作すること (AC-RD-25)", async () => {
    const user = userEvent.setup();
    const onSaveSeriesPreset = vi.fn();
    const onClearSeriesPreset = vi.fn();

    const { unmount: unmountSeries } = render(
      <SeriesPresetActive
        onSaveSeriesPreset={onSaveSeriesPreset}
        onClearSeriesPreset={onClearSeriesPreset}
      />,
    );
    expect(
      screen.getByTestId("reader-settings-source-badge"),
    ).toHaveTextContent("作品別設定");
    expect(screen.getByTestId("reader-sheet-direction-ltr")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByTestId("reader-sheet-spread-single")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(
      screen.getByTestId("reader-sheet-split-spread-toggle"),
    ).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("reader-sheet-auto-crop-toggle")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(tapZoneDiagramSpy).toHaveBeenLastCalledWith(
      {
        readingDirection: "ltr",
        tapPreset: "standard",
        customTapGrid: DEFAULT_CUSTOM_TAP_GRID,
        showTempSpreadHint: true,
        interactive: false,
      },
      undefined,
    );

    const saveSeriesBtn = screen.getByTestId(
      "reader-save-series-preset-button",
    );
    const clearSeriesBtn = screen.getByTestId(
      "reader-clear-series-preset-button",
    );
    expect(saveSeriesBtn).toHaveTextContent("この作品に保存");
    expect(clearSeriesBtn).toHaveTextContent("作品設定を解除");

    await user.click(saveSeriesBtn);
    await user.click(clearSeriesBtn);
    expect(onSaveSeriesPreset).toHaveBeenCalledTimes(1);
    expect(onClearSeriesPreset).toHaveBeenCalledTimes(1);
    unmountSeries();

    // canSaveSeriesPreset=true かつ hasSeriesPreset=false 時は解除ボタン非表示
    const { unmount: unmountNoPreset } = render(
      <Default canSaveSeriesPreset={true} hasSeriesPreset={false} />,
    );
    expect(
      screen.getByTestId("reader-save-series-preset-button"),
    ).toBeInTheDocument();
    expect(
      screen.queryByTestId("reader-clear-series-preset-button"),
    ).not.toBeInTheDocument();
    unmountNoPreset();

    // SavingLocked: 保存中は全コントロール・ボタンを無効化し、バックドロップクリックでも onClose を呼ばない
    const onCloseLocked = vi.fn();
    const onSelectTapPresetLocked = vi.fn();
    const onSelectVolumeKeyLocked = vi.fn();
    render(
      <SavingLocked
        onClose={onCloseLocked}
        onSelectTapPreset={onSelectTapPresetLocked}
        onSelectVolumeKeyPagingMode={onSelectVolumeKeyLocked}
      />,
    );

    expect(screen.getByTestId("shader-save-status")).toHaveTextContent(
      "この作品の設定を保存しました",
    );
    expect(
      screen.getByTestId("reader-sheet-tap-preset-left-handed"),
    ).toHaveAttribute("aria-pressed", "true");
    expect(
      screen.getByTestId("reader-sheet-volume-key-standard"),
    ).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("shader-sheet-close-button")).toBeDisabled();
    expect(screen.getByTestId("reader-sheet-direction-rtl")).toBeDisabled();
    expect(screen.getByTestId("reader-sheet-direction-ltr")).toBeDisabled();
    expect(screen.getByTestId("reader-sheet-spread-auto")).toBeDisabled();
    expect(screen.getByTestId("reader-sheet-spread-spread")).toBeDisabled();
    expect(screen.getByTestId("reader-sheet-spread-single")).toBeDisabled();
    expect(
      screen.getByTestId("reader-sheet-split-spread-toggle"),
    ).toBeDisabled();
    expect(screen.getByTestId("reader-sheet-auto-crop-toggle")).toBeDisabled();
    expect(screen.getByTestId("shader-sharpness-slider")).toBeDisabled();
    expect(screen.getByTestId("shader-white-point-slider")).toBeDisabled();
    expect(screen.getByTestId("shader-black-point-slider")).toBeDisabled();
    expect(screen.getByTestId("shader-gamma-slider")).toBeDisabled();
    expect(
      screen.getByTestId("reader-sheet-tap-preset-standard"),
    ).toBeDisabled();
    expect(
      screen.getByTestId("reader-sheet-tap-preset-right-handed"),
    ).toBeDisabled();
    expect(
      screen.getByTestId("reader-sheet-tap-preset-left-handed"),
    ).toBeDisabled();
    expect(screen.getByTestId("reader-sheet-tap-preset-custom")).toBeDisabled();
    expect(screen.getByTestId("reader-sheet-volume-key-off")).toBeDisabled();
    expect(
      screen.getByTestId("reader-sheet-volume-key-standard"),
    ).toBeDisabled();
    expect(
      screen.getByTestId("reader-sheet-volume-key-inverted"),
    ).toBeDisabled();
    expect(
      screen.getByTestId("reader-save-series-preset-button"),
    ).toBeDisabled();
    expect(
      screen.getByTestId("reader-clear-series-preset-button"),
    ).toBeDisabled();
    expect(screen.getByTestId("shader-reset-button")).toBeDisabled();
    expect(screen.getByTestId("shader-save-default-button")).toBeDisabled();

    await user.click(screen.getByTestId("reader-sheet-tap-preset-standard"));
    await user.click(screen.getByTestId("reader-sheet-volume-key-off"));
    expect(onSelectTapPresetLocked).not.toHaveBeenCalled();
    expect(onSelectVolumeKeyLocked).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTestId("reader-shader-backdrop"));
    expect(onCloseLocked).not.toHaveBeenCalled();
  });

  it("表示4項目と4本のスライダー操作で各コールバックが正しく呼ばれること (AC-RD-13, AC-RD-25)", async () => {
    const user = userEvent.setup();
    const onChangeShaderParams = vi.fn();
    const onChangeReadingDirection = vi.fn();
    const onChangeSpreadMode = vi.fn();
    const onToggleSplitSpreadPages = vi.fn();
    const onToggleAutoCrop = vi.fn();

    render(
      <CustomAdjusted
        shaderParams={{
          sharpness: 0.2,
          whitePoint: 0.95,
          blackPoint: 0.05,
          gamma: 1.0,
        }}
        onChangeShaderParams={onChangeShaderParams}
        onChangeReadingDirection={onChangeReadingDirection}
        onChangeSpreadMode={onChangeSpreadMode}
        onToggleSplitSpreadPages={onToggleSplitSpreadPages}
        onToggleAutoCrop={onToggleAutoCrop}
      />,
    );

    await user.click(screen.getByTestId("reader-sheet-direction-rtl"));
    await user.click(screen.getByTestId("reader-sheet-direction-ltr"));
    expect(onChangeReadingDirection).toHaveBeenNthCalledWith(1, "rtl");
    expect(onChangeReadingDirection).toHaveBeenNthCalledWith(2, "ltr");

    await user.click(screen.getByTestId("reader-sheet-spread-auto"));
    await user.click(screen.getByTestId("reader-sheet-spread-spread"));
    await user.click(screen.getByTestId("reader-sheet-spread-single"));
    expect(onChangeSpreadMode).toHaveBeenNthCalledWith(1, "auto");
    expect(onChangeSpreadMode).toHaveBeenNthCalledWith(2, "spread");
    expect(onChangeSpreadMode).toHaveBeenNthCalledWith(3, "single");

    await user.click(screen.getByTestId("reader-sheet-split-spread-toggle"));
    await user.click(screen.getByTestId("reader-sheet-auto-crop-toggle"));
    expect(onToggleSplitSpreadPages).toHaveBeenCalledTimes(1);
    expect(onToggleAutoCrop).toHaveBeenCalledTimes(1);

    fireEvent.change(screen.getByTestId("shader-sharpness-slider"), {
      target: { value: "0.65" },
    });
    expect(onChangeShaderParams).toHaveBeenLastCalledWith({
      sharpness: 0.65,
      whitePoint: 0.95,
      blackPoint: 0.05,
      gamma: 1.0,
    });

    fireEvent.change(screen.getByTestId("shader-white-point-slider"), {
      target: { value: "0.88" },
    });
    expect(onChangeShaderParams).toHaveBeenLastCalledWith({
      sharpness: 0.2,
      whitePoint: 0.88,
      blackPoint: 0.05,
      gamma: 1.0,
    });

    fireEvent.change(screen.getByTestId("shader-black-point-slider"), {
      target: { value: "0.12" },
    });
    expect(onChangeShaderParams).toHaveBeenLastCalledWith({
      sharpness: 0.2,
      whitePoint: 0.95,
      blackPoint: 0.12,
      gamma: 1.0,
    });

    fireEvent.change(screen.getByTestId("shader-gamma-slider"), {
      target: { value: "1.25" },
    });
    expect(onChangeShaderParams).toHaveBeenLastCalledWith({
      sharpness: 0.2,
      whitePoint: 0.95,
      blackPoint: 0.05,
      gamma: 1.25,
    });
  });

  it("リセット・全体既定保存・閉じるボタンおよびバックドロップクリックで対応コールバックが呼ばれ、ポインター/クリックイベントが親タップ領域へ伝播しないこと (AC-RD-13, AC-RD-25)", async () => {
    const user = userEvent.setup();
    const onReset = vi.fn();
    const onSaveDefault = vi.fn();
    const onClose = vi.fn();
    const parentClick = vi.fn();
    const parentPointerDown = vi.fn();
    const parentPointerUp = vi.fn();
    const parentPointerCancel = vi.fn();

    render(
      <div
        onClick={parentClick}
        onPointerDown={parentPointerDown}
        onPointerUp={parentPointerUp}
        onPointerCancel={parentPointerCancel}
      >
        <Default
          onReset={onReset}
          onSaveDefault={onSaveDefault}
          onClose={onClose}
        />
      </div>,
    );

    const backdrop = screen.getByTestId("reader-shader-backdrop");
    const sheet = screen.getByTestId("reader-shader-sheet");

    // シート上のポインター・クリックイベントはバックドロップや親へ伝播しない
    fireEvent.pointerDown(sheet);
    fireEvent.pointerUp(sheet);
    fireEvent.pointerCancel(sheet);
    fireEvent.click(sheet);
    expect(onClose).not.toHaveBeenCalled();

    // 各ボタン操作
    await user.click(screen.getByTestId("shader-reset-button"));
    expect(onReset).toHaveBeenCalledTimes(1);

    await user.click(screen.getByTestId("shader-save-default-button"));
    expect(onSaveDefault).toHaveBeenCalledTimes(1);

    await user.click(screen.getByTestId("shader-sheet-close-button"));
    expect(onClose).toHaveBeenCalledTimes(1);

    // バックドロップ上のポインターイベントは伝播せず、クリックで onClose のみ呼ばれる
    fireEvent.pointerDown(backdrop);
    fireEvent.pointerUp(backdrop);
    fireEvent.pointerCancel(backdrop);
    fireEvent.click(backdrop);
    expect(onClose).toHaveBeenCalledTimes(2);

    expect(parentClick).not.toHaveBeenCalled();
    expect(parentPointerDown).not.toHaveBeenCalled();
    expect(parentPointerUp).not.toHaveBeenCalled();
    expect(parentPointerCancel).not.toHaveBeenCalled();
  });

  it("ボトムシート開閉時に先頭要素への初期フォーカス・Tab循環トラップ・クローズ時フォーカス復帰を行うこと (AC-RD-13)", () => {
    const trigger = document.createElement("button");
    document.body.appendChild(trigger);
    trigger.focus();

    const { rerender } = render(<Default isOpen={true} />);
    const sheet = screen.getByTestId("reader-shader-sheet");
    const closeBtn = screen.getByTestId("shader-sheet-close-button");
    const saveBtn = screen.getByTestId("shader-save-default-button");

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

    const forwardTab = new KeyboardEvent("keydown", {
      key: "Tab",
      cancelable: true,
    });
    document.dispatchEvent(forwardTab);
    expect(forwardTab.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(closeBtn);

    rerender(<Default isOpen={false} />);
    expect(document.activeElement).toBe(trigger);
    trigger.remove();
  });

  it("InputSettingsRightHanded・InputSaveErrorストーリーで操作設定UI・コールバック・status/alert・不正入力正規化・showTempSpreadHint伝播を検証すること (AC-RD-30, AC-RD-31)", async () => {
    const user = userEvent.setup();
    const onSelectTapPreset = vi.fn();
    const onSelectVolumeKeyPagingMode = vi.fn();

    const { unmount: unmountRightHanded } = render(
      <InputSettingsRightHanded
        onSelectTapPreset={onSelectTapPreset}
        onSelectVolumeKeyPagingMode={onSelectVolumeKeyPagingMode}
      />,
    );

    expect(
      screen.getByTestId("reader-sheet-tap-preset-right-handed"),
    ).toHaveAttribute("aria-pressed", "true");
    expect(
      screen.getByTestId("reader-sheet-tap-preset-standard"),
    ).toHaveAttribute("aria-pressed", "false");
    expect(
      screen.getByTestId("reader-sheet-volume-key-standard"),
    ).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("reader-sheet-volume-key-off")).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    expect(tapZoneDiagramSpy).toHaveBeenLastCalledWith(
      {
        readingDirection: "rtl",
        tapPreset: "right-handed",
        customTapGrid: DEFAULT_CUSTOM_TAP_GRID,
        showTempSpreadHint: true,
        interactive: false,
      },
      undefined,
    );

    const savedInputStatus = screen.getByTestId("reader-input-save-status");
    expect(savedInputStatus).toHaveAttribute("role", "status");
    expect(savedInputStatus).toHaveTextContent("操作設定を保存しました");

    await user.click(screen.getByTestId("reader-sheet-tap-preset-standard"));
    await user.click(
      screen.getByTestId("reader-sheet-tap-preset-right-handed"),
    );
    await user.click(screen.getByTestId("reader-sheet-tap-preset-left-handed"));
    await user.click(screen.getByTestId("reader-sheet-tap-preset-custom"));
    expect(onSelectTapPreset).toHaveBeenNthCalledWith(1, "standard");
    expect(onSelectTapPreset).toHaveBeenNthCalledWith(2, "right-handed");
    expect(onSelectTapPreset).toHaveBeenNthCalledWith(3, "left-handed");
    expect(onSelectTapPreset).toHaveBeenNthCalledWith(4, "custom");

    await user.click(screen.getByTestId("reader-sheet-volume-key-off"));
    await user.click(screen.getByTestId("reader-sheet-volume-key-standard"));
    await user.click(screen.getByTestId("reader-sheet-volume-key-inverted"));
    expect(onSelectVolumeKeyPagingMode).toHaveBeenNthCalledWith(1, "off");
    expect(onSelectVolumeKeyPagingMode).toHaveBeenNthCalledWith(2, "standard");
    expect(onSelectVolumeKeyPagingMode).toHaveBeenNthCalledWith(3, "inverted");
    unmountRightHanded();

    const { unmount: unmountInputError } = render(<InputSaveError />);
    expect(
      screen.getByTestId("reader-sheet-tap-preset-custom"),
    ).toHaveAttribute("aria-pressed", "true");
    expect(
      screen.getByTestId("reader-sheet-volume-key-inverted"),
    ).toHaveAttribute("aria-pressed", "true");
    expect(tapZoneDiagramSpy).toHaveBeenLastCalledWith(
      {
        readingDirection: "ltr",
        tapPreset: "custom",
        customTapGrid: [
          "none",
          "toggle-hud",
          "prev",
          "next",
          "toggle-hud",
          "prev",
          "next",
          "toggle-temp-spread",
          "none",
        ],
        showTempSpreadHint: false,
        interactive: false,
      },
      undefined,
    );
    const errorInputStatus = screen.getByTestId("reader-input-save-status");
    expect(errorInputStatus).toHaveAttribute("role", "alert");
    expect(errorInputStatus).toHaveTextContent("操作設定の保存に失敗しました");
    unmountInputError();

    const { unmount: unmountCustomSavedMsg } = render(
      <Default
        inputSaveStatus="saved"
        inputSaveStatusMessage="端末の操作設定を更新しました"
      />,
    );
    const customSavedInput = screen.getByTestId("reader-input-save-status");
    expect(customSavedInput).toHaveAttribute("role", "status");
    expect(customSavedInput).toHaveTextContent("端末の操作設定を更新しました");
    unmountCustomSavedMsg();

    const { unmount: unmountCustomErrorMsg } = render(
      <Default
        inputSaveStatus="error"
        inputSaveStatusMessage="端末の操作設定の保存に失敗しました"
      />,
    );
    const customErrorInput = screen.getByTestId("reader-input-save-status");
    expect(customErrorInput).toHaveAttribute("role", "alert");
    expect(customErrorInput).toHaveTextContent(
      "端末の操作設定の保存に失敗しました",
    );
    unmountCustomErrorMsg();

    // 不正な inputSettings が渡されても normalizeReaderInputSettings により既定値へ正規化されること
    render(
      <Default
        inputSettings={
          {
            tapPreset: "invalid",
            customTapGrid: "broken",
            volumeKeyPagingMode: "bad",
          } as unknown as ReaderInputSettings
        }
      />,
    );
    expect(
      screen.getByTestId("reader-sheet-tap-preset-standard"),
    ).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByTestId("reader-sheet-volume-key-off")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(tapZoneDiagramSpy).toHaveBeenLastCalledWith(
      {
        readingDirection: "rtl",
        tapPreset: "standard",
        customTapGrid: DEFAULT_CUSTOM_TAP_GRID,
        showTempSpreadHint: true,
        interactive: false,
      },
      undefined,
    );
  });
});
