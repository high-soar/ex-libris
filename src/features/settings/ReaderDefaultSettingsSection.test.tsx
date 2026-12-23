import { composeStories } from "@storybook/react";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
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
import {
  DEFAULT_CUSTOM_TAP_GRID,
  DEFAULT_READER_INPUT_SETTINGS,
  resolvePresetTapGrid,
} from "../../shared/reader/tapZone";
import { SHADER_PARAM_RANGES } from "../../webgl/shaderParams";
import * as stories from "./ReaderDefaultSettingsSection.stories";

const {
  DefaultSettings,
  CustomizedLtrSingle,
  RightHandedTapPreset,
  CustomTapGridAndVolumeKey,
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

  const getLatestTapZoneProps =
    (): ReaderTapZoneDiagramModule.ReaderTapZoneDiagramProps => {
      const call = tapZoneSpy.mock.calls.at(-1);
      expect(call).toBeDefined();
      return call![0];
    };

  it("DefaultSettingsストーリーで表示4項目・画質4スライダー・タップ4択・音量3択・注記・対話タップ図解・初期値・操作コールバックを検証すること (AC-ST-15, AC-ST-16)", async () => {
    const user = userEvent.setup();
    const onChangeSettings = vi.fn();
    const onChangeInputSettings = vi.fn();
    const onResetShader = vi.fn();
    const onSave = vi.fn();

    render(
      <DefaultSettings
        onChangeSettings={onChangeSettings}
        onChangeInputSettings={onChangeInputSettings}
        onResetShader={onResetShader}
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

    const tapPresetStandardBtn = screen.getByTestId(
      "settings-reader-tap-preset-standard",
    );
    const tapPresetRightBtn = screen.getByTestId(
      "settings-reader-tap-preset-right-handed",
    );
    const tapPresetLeftBtn = screen.getByTestId(
      "settings-reader-tap-preset-left-handed",
    );
    const tapPresetCustomBtn = screen.getByTestId(
      "settings-reader-tap-preset-custom",
    );
    expect(tapPresetStandardBtn).toHaveAttribute("aria-pressed", "true");
    expect(tapPresetStandardBtn).toHaveTextContent("標準");
    expect(tapPresetRightBtn).toHaveAttribute("aria-pressed", "false");
    expect(tapPresetRightBtn).toHaveTextContent("右手片手");
    expect(tapPresetLeftBtn).toHaveAttribute("aria-pressed", "false");
    expect(tapPresetLeftBtn).toHaveTextContent("左手片手");
    expect(tapPresetCustomBtn).toHaveAttribute("aria-pressed", "false");
    expect(tapPresetCustomBtn).toHaveTextContent("カスタム");

    const volumeOffBtn = screen.getByTestId("settings-reader-volume-key-off");
    const volumeStdBtn = screen.getByTestId(
      "settings-reader-volume-key-standard",
    );
    const volumeInvBtn = screen.getByTestId(
      "settings-reader-volume-key-inverted",
    );
    expect(volumeOffBtn).toHaveAttribute("aria-pressed", "true");
    expect(volumeOffBtn).toHaveTextContent("OFF");
    expect(volumeStdBtn).toHaveAttribute("aria-pressed", "false");
    expect(volumeStdBtn).toHaveTextContent("標準（音量-で次 / 音量+で前）");
    expect(volumeInvBtn).toHaveAttribute("aria-pressed", "false");
    expect(volumeInvBtn).toHaveTextContent("反転（音量+で次 / 音量-で前）");

    const volumeNotice = screen.getByTestId(
      "settings-reader-volume-key-notice",
    );
    expect(volumeNotice).toHaveTextContent(
      "Android 実機でリーダー閲覧中のみ動作",
    );
    expect(volumeNotice).toHaveTextContent("Web ブラウザでは無効");

    expect(getLatestTapZoneProps()).toEqual({
      readingDirection: "rtl",
      tapPreset: "standard",
      customTapGrid: DEFAULT_CUSTOM_TAP_GRID,
      interactive: true,
      disabled: false,
      hudGuardMessage: null,
      onTapCell: expect.any(Function),
    });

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

    await user.click(tapPresetRightBtn);
    expect(onChangeInputSettings).toHaveBeenLastCalledWith({
      ...DEFAULT_READER_INPUT_SETTINGS,
      tapPreset: "right-handed",
    });
    await user.click(tapPresetLeftBtn);
    expect(onChangeInputSettings).toHaveBeenLastCalledWith({
      ...DEFAULT_READER_INPUT_SETTINGS,
      tapPreset: "left-handed",
    });
    await user.click(tapPresetCustomBtn);
    expect(onChangeInputSettings).toHaveBeenLastCalledWith({
      ...DEFAULT_READER_INPUT_SETTINGS,
      tapPreset: "custom",
    });
    await user.click(tapPresetStandardBtn);
    expect(onChangeInputSettings).toHaveBeenLastCalledWith({
      ...DEFAULT_READER_INPUT_SETTINGS,
      tapPreset: "standard",
    });

    await user.click(volumeStdBtn);
    expect(onChangeInputSettings).toHaveBeenLastCalledWith({
      ...DEFAULT_READER_INPUT_SETTINGS,
      volumeKeyPagingMode: "standard",
    });
    await user.click(volumeInvBtn);
    expect(onChangeInputSettings).toHaveBeenLastCalledWith({
      ...DEFAULT_READER_INPUT_SETTINGS,
      volumeKeyPagingMode: "inverted",
    });
    await user.click(volumeOffBtn);
    expect(onChangeInputSettings).toHaveBeenLastCalledWith({
      ...DEFAULT_READER_INPUT_SETTINGS,
      volumeKeyPagingMode: "off",
    });

    const resetBtn = screen.getByTestId("settings-reader-reset-button");
    const saveBtn = screen.getByTestId("settings-reader-save-button");
    expect(resetBtn).toHaveTextContent("画質を初期値に戻す");
    expect(saveBtn).toHaveTextContent("既定設定を保存");
    expect(resetBtn).toHaveClass("touch-manipulation");
    expect(saveBtn).toHaveClass("touch-manipulation");
    expect(resetBtn.parentElement).toHaveTextContent("画質補正");
    expect(saveBtn.parentElement).not.toContainElement(resetBtn);

    await user.click(resetBtn);
    expect(onResetShader).toHaveBeenCalledTimes(1);

    await user.click(saveBtn);
    expect(onSave).toHaveBeenCalledTimes(1);
  });

  it("非カスタム時のセルタップで表示グリッドをcustomTapGridへコピーしてcustom昇格し、toggle-hud残り1マス時はガード通知表示と各操作でのクリアを行うこと (AC-ST-16)", async () => {
    const user = userEvent.setup();
    const onChangeInputSettings = vi.fn();
    const onResetShader = vi.fn();
    const onSave = vi.fn();

    // 1. RightHandedTapPreset (right-handed, volumeKeyPagingMode=standard)
    const { unmount: unmountRight } = render(
      <RightHandedTapPreset
        onChangeInputSettings={onChangeInputSettings}
        onResetShader={onResetShader}
        onSave={onSave}
      />,
    );
    expect(
      screen.getByTestId("settings-reader-tap-preset-right-handed"),
    ).toHaveAttribute("aria-pressed", "true");
    expect(
      screen.getByTestId("settings-reader-volume-key-standard"),
    ).toHaveAttribute("aria-pressed", "true");

    // right-handed の cell 7 (next) をタップ -> right-handed グリッドをコピーしつつ cell 7 を prev に循環し custom 昇格
    act(() => {
      getLatestTapZoneProps().onTapCell?.(7);
    });
    const expectedRightBase = resolvePresetTapGrid("right-handed", "rtl");
    const expectedPromoted = [...expectedRightBase];
    expectedPromoted[7] = "prev";
    expect(onChangeInputSettings).toHaveBeenCalledWith({
      tapPreset: "custom",
      customTapGrid: expectedPromoted,
      volumeKeyPagingMode: "standard",
    });
    expect(getLatestTapZoneProps().hudGuardMessage).toBeNull();

    // right-handed では cell 4 が唯一の toggle-hud -> タップするとガード発火 & onChangeInputSettings 非呼出
    onChangeInputSettings.mockClear();
    act(() => {
      getLatestTapZoneProps().onTapCell?.(4);
    });
    expect(onChangeInputSettings).not.toHaveBeenCalled();
    expect(getLatestTapZoneProps().hudGuardMessage).toBe(
      "HUD開閉は最低1マス残す必要があります",
    );

    // プリセット切替で hudGuardMessage がクリアされる
    await user.click(
      screen.getByTestId("settings-reader-tap-preset-left-handed"),
    );
    expect(getLatestTapZoneProps().hudGuardMessage).toBeNull();

    // 再度ガード発火 -> 有効なセル変更でクリアされる
    act(() => {
      getLatestTapZoneProps().onTapCell?.(4);
    });
    expect(getLatestTapZoneProps().hudGuardMessage).toBe(
      "HUD開閉は最低1マス残す必要があります",
    );
    act(() => {
      getLatestTapZoneProps().onTapCell?.(0);
    });
    expect(getLatestTapZoneProps().hudGuardMessage).toBeNull();

    // 再度ガード発火 -> リセットボタンでクリアされる
    act(() => {
      getLatestTapZoneProps().onTapCell?.(4);
    });
    expect(getLatestTapZoneProps().hudGuardMessage).toBe(
      "HUD開閉は最低1マス残す必要があります",
    );
    await user.click(screen.getByTestId("settings-reader-reset-button"));
    expect(onResetShader).toHaveBeenCalledTimes(1);
    expect(getLatestTapZoneProps().hudGuardMessage).toBeNull();

    // 再度ガード発火 -> 保存ボタンでクリアされる
    act(() => {
      getLatestTapZoneProps().onTapCell?.(4);
    });
    expect(getLatestTapZoneProps().hudGuardMessage).toBe(
      "HUD開閉は最低1マス残す必要があります",
    );
    await user.click(screen.getByTestId("settings-reader-save-button"));
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(getLatestTapZoneProps().hudGuardMessage).toBeNull();
    unmountRight();

    // 2. CustomTapGridAndVolumeKey ストーリー: custom 状態でセル 0 (none) をタップ -> next へ循環
    const onChangeCustom = vi.fn();
    render(
      <CustomTapGridAndVolumeKey onChangeInputSettings={onChangeCustom} />,
    );
    expect(
      screen.getByTestId("settings-reader-tap-preset-custom"),
    ).toHaveAttribute("aria-pressed", "true");
    expect(
      screen.getByTestId("settings-reader-volume-key-inverted"),
    ).toHaveAttribute("aria-pressed", "true");

    act(() => {
      getLatestTapZoneProps().onTapCell?.(0);
    });
    expect(onChangeCustom).toHaveBeenCalledWith({
      tapPreset: "custom",
      customTapGrid: [
        "next",
        "toggle-hud",
        "prev",
        "next",
        "toggle-hud",
        "prev",
        "next-volume",
        "toggle-temp-spread",
        "prev-volume",
      ],
      volumeKeyPagingMode: "inverted",
    });

    onChangeCustom.mockClear();
    act(() => {
      getLatestTapZoneProps().onTapCell?.(7);
    });
    expect(onChangeCustom).toHaveBeenCalledWith({
      tapPreset: "custom",
      customTapGrid: [
        "none",
        "toggle-hud",
        "prev",
        "next",
        "toggle-hud",
        "prev",
        "next-volume",
        "next-volume",
        "prev-volume",
      ],
      volumeKeyPagingMode: "inverted",
    });

    onChangeCustom.mockClear();
    act(() => {
      getLatestTapZoneProps().onTapCell?.(6);
    });
    expect(onChangeCustom).toHaveBeenCalledWith({
      tapPreset: "custom",
      customTapGrid: [
        "none",
        "toggle-hud",
        "prev",
        "next",
        "toggle-hud",
        "prev",
        "prev-volume",
        "toggle-temp-spread",
        "prev-volume",
      ],
      volumeKeyPagingMode: "inverted",
    });

    onChangeCustom.mockClear();
    act(() => {
      getLatestTapZoneProps().onTapCell?.(8);
    });
    expect(onChangeCustom).toHaveBeenCalledWith({
      tapPreset: "custom",
      customTapGrid: [
        "none",
        "toggle-hud",
        "prev",
        "next",
        "toggle-hud",
        "prev",
        "next-volume",
        "toggle-temp-spread",
        "none",
      ],
      volumeKeyPagingMode: "inverted",
    });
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

    expect(getLatestTapZoneProps()).toEqual({
      readingDirection: "ltr",
      tapPreset: "standard",
      customTapGrid: DEFAULT_CUSTOM_TAP_GRID,
      interactive: true,
      disabled: false,
      hudGuardMessage: null,
      onTapCell: expect.any(Function),
    });
  });

  it("Savingストーリーで全コントロール（新設タップ・音量含む）がdisabledになりクリック・セルタップを抑止すること (AC-ST-15, AC-ST-16)", async () => {
    const user = userEvent.setup();
    const onChangeSettings = vi.fn();
    const onChangeInputSettings = vi.fn();
    const onResetShader = vi.fn();
    const onSave = vi.fn();

    render(
      <Saving
        onChangeSettings={onChangeSettings}
        onChangeInputSettings={onChangeInputSettings}
        onResetShader={onResetShader}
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
      "settings-reader-tap-preset-standard",
      "settings-reader-tap-preset-right-handed",
      "settings-reader-tap-preset-left-handed",
      "settings-reader-tap-preset-custom",
      "settings-reader-volume-key-off",
      "settings-reader-volume-key-standard",
      "settings-reader-volume-key-inverted",
      "settings-reader-reset-button",
      "settings-reader-save-button",
    ] as const;

    for (const testId of disabledTestIds) {
      expect(screen.getByTestId(testId)).toBeDisabled();
    }
    expect(getLatestTapZoneProps().disabled).toBe(true);
    expect(screen.getByTestId("settings-reader-save-button")).toHaveTextContent(
      "保存中...",
    );

    await user.click(screen.getByTestId("settings-reader-tap-preset-standard"));
    await user.click(screen.getByTestId("settings-reader-volume-key-off"));
    await user.click(screen.getByTestId("settings-reader-reset-button"));
    await user.click(screen.getByTestId("settings-reader-save-button"));
    act(() => {
      getLatestTapZoneProps().onTapCell?.(0);
    });
    expect(onChangeSettings).not.toHaveBeenCalled();
    expect(onChangeInputSettings).not.toHaveBeenCalled();
    expect(onResetShader).not.toHaveBeenCalled();
    expect(onSave).not.toHaveBeenCalled();
  });

  it("isLoading=true時に全コントロール・タップ図解・保存ボタンが非活性で「読み込み中...」表示になり、クリック・セルタップを抑止すること (AC-ST-15, AC-ST-16)", async () => {
    const user = userEvent.setup();
    const onChangeSettings = vi.fn();
    const onChangeInputSettings = vi.fn();
    const onResetShader = vi.fn();
    const onSave = vi.fn();

    render(
      <DefaultSettings
        isLoading={true}
        onChangeSettings={onChangeSettings}
        onChangeInputSettings={onChangeInputSettings}
        onResetShader={onResetShader}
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
      "settings-reader-tap-preset-standard",
      "settings-reader-tap-preset-right-handed",
      "settings-reader-tap-preset-left-handed",
      "settings-reader-tap-preset-custom",
      "settings-reader-volume-key-off",
      "settings-reader-volume-key-standard",
      "settings-reader-volume-key-inverted",
      "settings-reader-reset-button",
      "settings-reader-save-button",
    ] as const;

    for (const testId of disabledTestIds) {
      expect(screen.getByTestId(testId)).toBeDisabled();
    }
    expect(getLatestTapZoneProps().disabled).toBe(true);
    expect(screen.getByTestId("settings-reader-save-button")).toHaveTextContent(
      "読み込み中...",
    );

    await user.click(screen.getByTestId("settings-reader-direction-ltr"));
    await user.click(screen.getByTestId("settings-reader-spread-single"));
    await user.click(screen.getByTestId("settings-reader-split-spread-toggle"));
    await user.click(screen.getByTestId("settings-reader-tap-preset-standard"));
    await user.click(screen.getByTestId("settings-reader-volume-key-off"));
    await user.click(screen.getByTestId("settings-reader-reset-button"));
    await user.click(screen.getByTestId("settings-reader-save-button"));
    act(() => {
      getLatestTapZoneProps().onTapCell?.(0);
    });
    expect(onChangeSettings).not.toHaveBeenCalled();
    expect(onChangeInputSettings).not.toHaveBeenCalled();
    expect(onResetShader).not.toHaveBeenCalled();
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

  it("isRestoringBackup=true時に全操作を非活性化し保存ラベルは既定設定を保存のまま維持すること", async () => {
    const user = userEvent.setup();
    const onChangeSettings = vi.fn();
    const onChangeInputSettings = vi.fn();
    const onResetShader = vi.fn();
    const onSave = vi.fn();

    render(
      <DefaultSettings
        isRestoringBackup={true}
        onChangeSettings={onChangeSettings}
        onChangeInputSettings={onChangeInputSettings}
        onResetShader={onResetShader}
        onSave={onSave}
      />,
    );

    expect(getLatestTapZoneProps().disabled).toBe(true);
    expect(screen.getByTestId("settings-reader-direction-ltr")).toBeDisabled();
    expect(screen.getByTestId("settings-reader-spread-single")).toBeDisabled();
    expect(
      screen.getByTestId("settings-reader-split-spread-toggle"),
    ).toBeDisabled();
    expect(screen.getByTestId("settings-reader-reset-button")).toBeDisabled();
    expect(
      screen.getByTestId("settings-reader-sharpness-slider"),
    ).toBeDisabled();
    const saveButton = screen.getByTestId("settings-reader-save-button");
    expect(saveButton).toBeDisabled();
    expect(saveButton).toHaveTextContent("既定設定を保存");

    await user.click(saveButton);
    act(() => {
      getLatestTapZoneProps().onTapCell?.(0);
    });
    expect(onChangeSettings).not.toHaveBeenCalled();
    expect(onChangeInputSettings).not.toHaveBeenCalled();
    expect(onResetShader).not.toHaveBeenCalled();
    expect(onSave).not.toHaveBeenCalled();
  });

  it("isBackBlocked=true時に全操作を非活性化し保存ラベルは既定設定を保存のまま維持すること (R1-19)", async () => {
    const user = userEvent.setup();
    const onChangeSettings = vi.fn();
    const onChangeInputSettings = vi.fn();
    const onResetShader = vi.fn();
    const onSave = vi.fn();

    render(
      <DefaultSettings
        isBackBlocked={true}
        onChangeSettings={onChangeSettings}
        onChangeInputSettings={onChangeInputSettings}
        onResetShader={onResetShader}
        onSave={onSave}
      />,
    );

    expect(getLatestTapZoneProps().disabled).toBe(true);
    expect(screen.getByTestId("settings-reader-direction-ltr")).toBeDisabled();
    expect(screen.getByTestId("settings-reader-spread-single")).toBeDisabled();
    expect(
      screen.getByTestId("settings-reader-split-spread-toggle"),
    ).toBeDisabled();
    expect(screen.getByTestId("settings-reader-reset-button")).toBeDisabled();
    expect(
      screen.getByTestId("settings-reader-sharpness-slider"),
    ).toBeDisabled();
    const saveButton = screen.getByTestId("settings-reader-save-button");
    expect(saveButton).toBeDisabled();
    expect(saveButton).toHaveTextContent("既定設定を保存");

    await user.click(saveButton);
    act(() => {
      getLatestTapZoneProps().onTapCell?.(0);
    });
    expect(onChangeSettings).not.toHaveBeenCalled();
    expect(onChangeInputSettings).not.toHaveBeenCalled();
    expect(onResetShader).not.toHaveBeenCalled();
    expect(onSave).not.toHaveBeenCalled();
  });
});
