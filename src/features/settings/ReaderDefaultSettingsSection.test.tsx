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
import { DEFAULT_READER_SETTINGS } from "../../shared/reader/readerSettings";
import { SHADER_PARAM_RANGES } from "../../webgl/shaderParams";
import * as stories from "./ReaderDefaultSettingsSection.stories";

const {
  DefaultSettings,
  CustomizedLtrSingle,
  Saving,
  FeedbackSaved,
  ErrorState,
} = composeStories(stories);

describe("ReaderDefaultSettingsSection", () => {
  let tapZoneSpy: MockInstance<
    typeof ReaderTapZoneDiagramModule.ReaderTapZoneDiagram
  >;

  beforeEach(() => {
    tapZoneSpy = vi
      .spyOn(ReaderTapZoneDiagramModule, "ReaderTapZoneDiagram")
      .mockImplementation(() => null);
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("DefaultSettingsストーリーで表示4項目・画質4スライダー・タップ領域図解・初期値・操作コールバックを検証すること (AC-ST-15)", async () => {
    const user = userEvent.setup();
    const onChangeSettings = vi.fn();
    const onResetToDefaults = vi.fn();
    const onSave = vi.fn();

    render(
      <DefaultSettings
        onChangeSettings={onChangeSettings}
        onResetToDefaults={onResetToDefaults}
        onSave={onSave}
      />,
    );

    const section = screen.getByTestId("reader-default-settings-section");
    expect(section).toHaveClass("bg-slate-900", "border", "border-slate-800");
    expect(section).toHaveTextContent("リーダー既定設定");

    const rtlBtn = screen.getByTestId("settings-reader-direction-rtl");
    const ltrBtn = screen.getByTestId("settings-reader-direction-ltr");
    expect(rtlBtn).toHaveAttribute("aria-pressed", "true");
    expect(rtlBtn).toHaveTextContent("右開き");
    expect(ltrBtn).toHaveAttribute("aria-pressed", "false");
    expect(ltrBtn).toHaveTextContent("左開き");

    const spreadAutoBtn = screen.getByTestId("settings-reader-spread-auto");
    const spreadSpreadBtn = screen.getByTestId("settings-reader-spread-spread");
    const spreadSingleBtn = screen.getByTestId("settings-reader-spread-single");
    expect(spreadAutoBtn).toHaveAttribute("aria-pressed", "true");
    expect(spreadSpreadBtn).toHaveAttribute("aria-pressed", "false");
    expect(spreadSingleBtn).toHaveAttribute("aria-pressed", "false");

    const splitToggle = screen.getByTestId(
      "settings-reader-split-spread-toggle",
    );
    const cropToggle = screen.getByTestId("settings-reader-auto-crop-toggle");
    expect(splitToggle).toHaveAttribute("aria-pressed", "false");
    expect(splitToggle).toHaveTextContent("OFF");
    expect(cropToggle).toHaveAttribute("aria-pressed", "false");
    expect(cropToggle).toHaveTextContent("OFF");

    const sliderExpectations = [
      {
        testId: "settings-reader-sharpness-slider",
        range: SHADER_PARAM_RANGES.sharpness,
        valueText: "0.00",
      },
      {
        testId: "settings-reader-white-point-slider",
        range: SHADER_PARAM_RANGES.whitePoint,
        valueText: "1.00",
      },
      {
        testId: "settings-reader-black-point-slider",
        range: SHADER_PARAM_RANGES.blackPoint,
        valueText: "0.00",
      },
      {
        testId: "settings-reader-gamma-slider",
        range: SHADER_PARAM_RANGES.gamma,
        valueText: "1.00",
      },
    ] as const;

    for (const item of sliderExpectations) {
      const slider = screen.getByTestId(item.testId);
      expect(slider).toHaveAttribute("dir", "ltr");
      expect(slider).toHaveAttribute("min", String(item.range.min));
      expect(slider).toHaveAttribute("max", String(item.range.max));
      expect(slider).toHaveAttribute("step", String(item.range.step));
      expect(slider).toBeEnabled();
      expect(screen.getByTestId(`${item.testId}-value`)).toHaveTextContent(
        item.valueText,
      );
    }

    expect(tapZoneSpy).toHaveBeenLastCalledWith(
      { readingDirection: "rtl" },
      undefined,
    );

    expect(
      screen.queryByTestId("reader-settings-feedback"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByTestId("reader-settings-error"),
    ).not.toBeInTheDocument();

    await user.click(ltrBtn);
    expect(onChangeSettings).toHaveBeenLastCalledWith({
      ...DEFAULT_READER_SETTINGS,
      readingDirection: "ltr",
    });

    await user.click(rtlBtn);
    expect(onChangeSettings).toHaveBeenLastCalledWith({
      ...DEFAULT_READER_SETTINGS,
      readingDirection: "rtl",
    });

    await user.click(spreadSpreadBtn);
    expect(onChangeSettings).toHaveBeenLastCalledWith({
      ...DEFAULT_READER_SETTINGS,
      spreadMode: "spread",
    });

    await user.click(spreadSingleBtn);
    expect(onChangeSettings).toHaveBeenLastCalledWith({
      ...DEFAULT_READER_SETTINGS,
      spreadMode: "single",
    });

    await user.click(spreadAutoBtn);
    expect(onChangeSettings).toHaveBeenLastCalledWith({
      ...DEFAULT_READER_SETTINGS,
      spreadMode: "auto",
    });

    await user.click(splitToggle);
    expect(onChangeSettings).toHaveBeenLastCalledWith({
      ...DEFAULT_READER_SETTINGS,
      splitSpreadPages: true,
    });

    await user.click(cropToggle);
    expect(onChangeSettings).toHaveBeenLastCalledWith({
      ...DEFAULT_READER_SETTINGS,
      autoCrop: true,
    });

    fireEvent.change(screen.getByTestId("settings-reader-sharpness-slider"), {
      target: { value: "0.45" },
    });
    expect(onChangeSettings).toHaveBeenLastCalledWith({
      ...DEFAULT_READER_SETTINGS,
      shader: {
        ...DEFAULT_READER_SETTINGS.shader,
        sharpness: 0.45,
      },
    });

    fireEvent.change(screen.getByTestId("settings-reader-white-point-slider"), {
      target: { value: "0.92" },
    });
    expect(onChangeSettings).toHaveBeenLastCalledWith({
      ...DEFAULT_READER_SETTINGS,
      shader: {
        ...DEFAULT_READER_SETTINGS.shader,
        whitePoint: 0.92,
      },
    });

    fireEvent.change(screen.getByTestId("settings-reader-black-point-slider"), {
      target: { value: "0.08" },
    });
    expect(onChangeSettings).toHaveBeenLastCalledWith({
      ...DEFAULT_READER_SETTINGS,
      shader: {
        ...DEFAULT_READER_SETTINGS.shader,
        blackPoint: 0.08,
      },
    });

    fireEvent.change(screen.getByTestId("settings-reader-gamma-slider"), {
      target: { value: "1.2" },
    });
    expect(onChangeSettings).toHaveBeenLastCalledWith({
      ...DEFAULT_READER_SETTINGS,
      shader: {
        ...DEFAULT_READER_SETTINGS.shader,
        gamma: 1.2,
      },
    });

    const resetBtn = screen.getByTestId("settings-reader-reset-button");
    const saveBtn = screen.getByTestId("settings-reader-save-button");
    expect(resetBtn).toHaveTextContent("初期値に戻す");
    expect(saveBtn).toHaveTextContent("既定設定を保存");
    expect(resetBtn).toHaveClass("touch-manipulation");
    expect(saveBtn).toHaveClass("touch-manipulation");

    await user.click(resetBtn);
    expect(onResetToDefaults).toHaveBeenCalledTimes(1);

    await user.click(saveBtn);
    expect(onSave).toHaveBeenCalledTimes(1);
  });

  it("CustomizedLtrSingleストーリーで左開き・単ページ・トグルON・画質数値・タップ図解を検証すること (AC-ST-15)", () => {
    render(<CustomizedLtrSingle />);

    expect(screen.getByTestId("settings-reader-direction-ltr")).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByTestId("settings-reader-direction-rtl")).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    expect(screen.getByTestId("settings-reader-spread-single")).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    const splitToggle = screen.getByTestId(
      "settings-reader-split-spread-toggle",
    );
    const cropToggle = screen.getByTestId("settings-reader-auto-crop-toggle");
    expect(splitToggle).toHaveAttribute("aria-pressed", "true");
    expect(splitToggle).toHaveTextContent("ON");
    expect(cropToggle).toHaveAttribute("aria-pressed", "true");
    expect(cropToggle).toHaveTextContent("ON");

    expect(
      screen.getByTestId("settings-reader-sharpness-slider-value"),
    ).toHaveTextContent("0.35");
    expect(
      screen.getByTestId("settings-reader-white-point-slider-value"),
    ).toHaveTextContent("0.94");
    expect(
      screen.getByTestId("settings-reader-black-point-slider-value"),
    ).toHaveTextContent("0.04");
    expect(
      screen.getByTestId("settings-reader-gamma-slider-value"),
    ).toHaveTextContent("0.90");

    expect(tapZoneSpy).toHaveBeenLastCalledWith(
      { readingDirection: "ltr" },
      undefined,
    );
  });

  it("Savingストーリーで全コントロールとボタンがdisabledになりクリックを抑止すること (AC-ST-15)", async () => {
    const user = userEvent.setup();
    const onChangeSettings = vi.fn();
    const onResetToDefaults = vi.fn();
    const onSave = vi.fn();

    render(
      <Saving
        onChangeSettings={onChangeSettings}
        onResetToDefaults={onResetToDefaults}
        onSave={onSave}
      />,
    );

    const disabledTestIds = [
      "settings-reader-direction-rtl",
      "settings-reader-direction-ltr",
      "settings-reader-spread-auto",
      "settings-reader-spread-spread",
      "settings-reader-spread-single",
      "settings-reader-split-spread-toggle",
      "settings-reader-auto-crop-toggle",
      "settings-reader-sharpness-slider",
      "settings-reader-white-point-slider",
      "settings-reader-black-point-slider",
      "settings-reader-gamma-slider",
      "settings-reader-reset-button",
      "settings-reader-save-button",
    ] as const;

    for (const testId of disabledTestIds) {
      expect(screen.getByTestId(testId)).toBeDisabled();
    }
    expect(screen.getByTestId("settings-reader-save-button")).toHaveTextContent(
      "保存中...",
    );

    await user.click(screen.getByTestId("settings-reader-reset-button"));
    await user.click(screen.getByTestId("settings-reader-save-button"));
    expect(onChangeSettings).not.toHaveBeenCalled();
    expect(onResetToDefaults).not.toHaveBeenCalled();
    expect(onSave).not.toHaveBeenCalled();
  });

  it("FeedbackSavedとErrorStateおよび空文字列時の表示・非表示とroleを検証すること (AC-ST-15)", () => {
    const { unmount: unmountFeedback } = render(<FeedbackSaved />);
    const feedback = screen.getByTestId("reader-settings-feedback");
    expect(feedback).toHaveAttribute("role", "status");
    expect(feedback).toHaveTextContent("リーダー既定設定を保存しました。");
    expect(
      screen.queryByTestId("reader-settings-error"),
    ).not.toBeInTheDocument();
    unmountFeedback();

    const { unmount: unmountError } = render(<ErrorState />);
    const alert = screen.getByTestId("reader-settings-error");
    expect(alert).toHaveAttribute("role", "alert");
    expect(alert).toHaveTextContent("リーダー既定設定の保存に失敗しました。");
    expect(
      screen.queryByTestId("reader-settings-feedback"),
    ).not.toBeInTheDocument();
    unmountError();

    render(<DefaultSettings feedbackMessage="" errorMessage="" />);
    expect(
      screen.queryByTestId("reader-settings-feedback"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByTestId("reader-settings-error"),
    ).not.toBeInTheDocument();
  });
});
