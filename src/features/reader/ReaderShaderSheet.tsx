import {
  type MouseEvent,
  type ReactNode,
  type SyntheticEvent,
  useRef,
} from "react";
import { ReaderTapZoneDiagram } from "../../shared/reader/ReaderTapZoneDiagram";
import type { ReaderSettingsSource } from "../../shared/reader/readerSettings";
import {
  DEFAULT_READER_INPUT_SETTINGS,
  formatTapZonePresetLabel,
  normalizeReaderInputSettings,
} from "../../shared/reader/tapZone";
import type {
  ReaderInputSettings,
  TapZonePreset,
  VolumeKeyPagingMode,
} from "../../shared/reader/types";
import { useModalFocusTrap } from "../../shared/ui/useModalFocusTrap";
import {
  SHADER_PARAM_RANGES,
  normalizeShaderCorrectionParams,
} from "../../webgl/shaderParams";
import type {
  ReadingDirection,
  ShaderCorrectionParams,
  SpreadMode,
} from "../../webgl/types";

export type ShaderSaveStatus = "idle" | "saved" | "error";

export interface ReaderShaderSheetProps {
  readonly isOpen: boolean;
  readonly shaderParams: ShaderCorrectionParams;
  readonly saveStatus?: ShaderSaveStatus;
  readonly saveStatusMessage?: string | null;
  readonly readingDirection?: ReadingDirection;
  readonly spreadMode?: SpreadMode;
  readonly splitSpreadPages?: boolean;
  readonly autoCrop?: boolean;
  readonly settingsSource?: ReaderSettingsSource;
  readonly hasSeriesPreset?: boolean;
  readonly canSaveSeriesPreset?: boolean;
  readonly isSavingSettings?: boolean;
  readonly inputSettings?: ReaderInputSettings;
  readonly inputSaveStatus?: ShaderSaveStatus;
  readonly inputSaveStatusMessage?: string | null;
  readonly showTempSpreadHint?: boolean;
  readonly onChangeShaderParams: (next: ShaderCorrectionParams) => void;
  readonly onChangeReadingDirection?: (next: ReadingDirection) => void;
  readonly onChangeSpreadMode?: (next: SpreadMode) => void;
  readonly onToggleSplitSpreadPages?: () => void;
  readonly onToggleAutoCrop?: () => void;
  readonly onSelectTapPreset?: (preset: TapZonePreset) => void;
  readonly onSelectVolumeKeyPagingMode?: (mode: VolumeKeyPagingMode) => void;
  readonly onSaveSeriesPreset?: () => void;
  readonly onClearSeriesPreset?: () => void;
  readonly onReset: () => void;
  readonly onSaveDefault: () => void;
  readonly onClose: () => void;
}

interface SliderConfig {
  readonly key: keyof ShaderCorrectionParams;
  readonly testId: string;
  readonly label: string;
}

interface ChoiceOption<T extends string> {
  readonly value: T;
  readonly testId: string;
  readonly label: string;
}

const SLIDER_CONFIGS: readonly SliderConfig[] = [
  {
    key: "sharpness",
    testId: "shader-sharpness-slider",
    label: "シャープネス",
  },
  {
    key: "whitePoint",
    testId: "shader-white-point-slider",
    label: "白レベル（黄ばみ除去）",
  },
  {
    key: "blackPoint",
    testId: "shader-black-point-slider",
    label: "黒レベル（裏写り除去）",
  },
  {
    key: "gamma",
    testId: "shader-gamma-slider",
    label: "ガンマ補正",
  },
];

const DIRECTION_OPTIONS: readonly ChoiceOption<ReadingDirection>[] = [
  { value: "rtl", testId: "reader-sheet-direction-rtl", label: "右開き" },
  { value: "ltr", testId: "reader-sheet-direction-ltr", label: "左開き" },
];

const SPREAD_MODE_OPTIONS: readonly ChoiceOption<SpreadMode>[] = [
  { value: "auto", testId: "reader-sheet-spread-auto", label: "自動" },
  { value: "spread", testId: "reader-sheet-spread-spread", label: "見開き" },
  { value: "single", testId: "reader-sheet-spread-single", label: "単ページ" },
];

const TAP_PRESET_OPTIONS: readonly ChoiceOption<TapZonePreset>[] = [
  {
    value: "standard",
    testId: "reader-sheet-tap-preset-standard",
    label: formatTapZonePresetLabel("standard"),
  },
  {
    value: "right-handed",
    testId: "reader-sheet-tap-preset-right-handed",
    label: formatTapZonePresetLabel("right-handed"),
  },
  {
    value: "left-handed",
    testId: "reader-sheet-tap-preset-left-handed",
    label: formatTapZonePresetLabel("left-handed"),
  },
  {
    value: "custom",
    testId: "reader-sheet-tap-preset-custom",
    label: formatTapZonePresetLabel("custom"),
  },
];

const VOLUME_KEY_OPTIONS: readonly ChoiceOption<VolumeKeyPagingMode>[] = [
  {
    value: "off",
    testId: "reader-sheet-volume-key-off",
    label: "OFF",
  },
  {
    value: "standard",
    testId: "reader-sheet-volume-key-standard",
    label: "標準（-次/+前）",
  },
  {
    value: "inverted",
    testId: "reader-sheet-volume-key-inverted",
    label: "反転（+次/-前）",
  },
];

const SETTINGS_SOURCE_META: Record<
  ReaderSettingsSource,
  { readonly label: string; readonly className: string }
> = {
  series: {
    label: "作品別設定",
    className: "border-indigo-400/70 bg-indigo-500/20 text-indigo-200",
  },
  default: {
    label: "全体既定",
    className: "border-emerald-500/60 bg-emerald-500/15 text-emerald-200",
  },
  system: {
    label: "初期値",
    className: "border-slate-700 bg-slate-800 text-slate-300",
  },
};

const SECONDARY_BUTTON_CLASS =
  "touch-manipulation rounded-lg border border-slate-700 bg-slate-800 text-xs font-medium text-slate-200 transition-colors hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-40 sm:text-sm";

const CHOICE_BUTTON_BASE_CLASS =
  "touch-manipulation rounded-lg border text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40";
const CHOICE_ACTIVE_CLASS =
  "border-indigo-400 bg-indigo-500/30 text-indigo-100 hover:bg-indigo-500/40";
const CHOICE_IDLE_CLASS =
  "border-slate-700 bg-slate-800 text-slate-300 hover:bg-slate-700";

function stopEventPropagation(event: SyntheticEvent<HTMLElement>): void {
  event.stopPropagation();
}

function resolveChoiceClass(isActive: boolean): string {
  return isActive ? CHOICE_ACTIVE_CLASS : CHOICE_IDLE_CLASS;
}

function ToggleSettingButton({
  testId,
  label,
  isEnabled,
  disabled,
  onToggle,
}: {
  readonly testId: string;
  readonly label: string;
  readonly isEnabled: boolean;
  readonly disabled: boolean;
  readonly onToggle?: () => void;
}): ReactNode {
  return (
    <button
      type="button"
      data-testid={testId}
      aria-pressed={isEnabled}
      disabled={disabled}
      onClick={onToggle}
      className={`${CHOICE_BUTTON_BASE_CLASS} flex items-center justify-between gap-2 px-3 py-2 text-left ${resolveChoiceClass(isEnabled)}`}
    >
      <span>{label}</span>
      <span className="shrink-0 font-mono text-[11px]">
        {isEnabled ? "ON" : "OFF"}
      </span>
    </button>
  );
}

function SaveStatusMessage({
  saveStatus,
  saveStatusMessage,
}: {
  readonly saveStatus: ShaderSaveStatus;
  readonly saveStatusMessage?: string | null;
}): ReactNode {
  if (saveStatus === "saved") {
    return (
      <p
        data-testid="shader-save-status"
        role="status"
        className="text-xs font-medium text-emerald-400"
      >
        {saveStatusMessage || "デフォルト設定を保存しました"}
      </p>
    );
  }
  if (saveStatus === "error") {
    return (
      <p
        data-testid="shader-save-status"
        role="alert"
        className="text-xs font-medium text-rose-400"
      >
        {saveStatusMessage || "デフォルト設定の保存に失敗しました"}
      </p>
    );
  }
  return null;
}

function InputSaveStatusMessage({
  inputSaveStatus,
  inputSaveStatusMessage,
}: {
  readonly inputSaveStatus: ShaderSaveStatus;
  readonly inputSaveStatusMessage: string | null;
}): ReactNode {
  if (inputSaveStatus === "saved") {
    return (
      <p
        data-testid="reader-input-save-status"
        role="status"
        className="text-xs font-medium text-emerald-400"
      >
        {inputSaveStatusMessage || "操作設定を保存しました"}
      </p>
    );
  }
  if (inputSaveStatus === "error") {
    return (
      <p
        data-testid="reader-input-save-status"
        role="alert"
        className="text-xs font-medium text-rose-400"
      >
        {inputSaveStatusMessage || "操作設定の保存に失敗しました"}
      </p>
    );
  }
  return null;
}

export function ReaderShaderSheet({
  isOpen,
  shaderParams,
  saveStatus = "idle",
  saveStatusMessage,
  readingDirection = "rtl",
  spreadMode = "auto",
  splitSpreadPages = false,
  autoCrop = false,
  settingsSource = "system",
  hasSeriesPreset = false,
  canSaveSeriesPreset = false,
  isSavingSettings = false,
  inputSettings = DEFAULT_READER_INPUT_SETTINGS,
  inputSaveStatus = "idle",
  inputSaveStatusMessage = null,
  showTempSpreadHint = true,
  onChangeShaderParams,
  onChangeReadingDirection,
  onChangeSpreadMode,
  onToggleSplitSpreadPages,
  onToggleAutoCrop,
  onSelectTapPreset,
  onSelectVolumeKeyPagingMode,
  onSaveSeriesPreset,
  onClearSeriesPreset,
  onReset,
  onSaveDefault,
  onClose,
}: ReaderShaderSheetProps): ReactNode {
  const sheetRef = useRef<HTMLElement | null>(null);
  useModalFocusTrap({ isOpen, containerRef: sheetRef });

  if (!isOpen) {
    return null;
  }

  const normalizedParams = normalizeShaderCorrectionParams(shaderParams);
  const normalizedInput = normalizeReaderInputSettings(inputSettings);
  const sourceMeta = SETTINGS_SOURCE_META[settingsSource];

  const handleBackdropClick = (event: MouseEvent<HTMLDivElement>) => {
    event.stopPropagation();
    if (!isSavingSettings) {
      onClose();
    }
  };

  return (
    <>
      <div
        data-testid="reader-shader-backdrop"
        aria-hidden="true"
        onClick={handleBackdropClick}
        onPointerDown={stopEventPropagation}
        onPointerUp={stopEventPropagation}
        onPointerCancel={stopEventPropagation}
        className="absolute inset-0 z-30 bg-transparent"
      />
      <section
        ref={sheetRef}
        tabIndex={-1}
        data-testid="reader-shader-sheet"
        role="dialog"
        aria-modal="true"
        aria-label="表示・画質設定"
        onClick={stopEventPropagation}
        onPointerDown={stopEventPropagation}
        onPointerUp={stopEventPropagation}
        onPointerCancel={stopEventPropagation}
        style={{
          paddingBottom: "calc(1rem + env(safe-area-inset-bottom, 0px))",
        }}
        className="absolute inset-x-0 bottom-0 z-40 mx-auto max-h-[65vh] w-full max-w-xl overflow-y-auto overscroll-contain rounded-t-2xl border border-b-0 border-slate-700/80 bg-slate-950/95 px-4 pt-4 text-slate-100 shadow-2xl backdrop-blur-md focus:outline-none sm:max-h-[52vh] sm:px-6"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <h2 className="text-sm font-bold text-white sm:text-base">
              表示・画質設定
            </h2>
            <span
              data-testid="reader-settings-source-badge"
              className={`shrink-0 rounded-full border px-2 py-0.5 text-[11px] font-medium ${sourceMeta.className}`}
            >
              {sourceMeta.label}
            </span>
          </div>
          <button
            type="button"
            data-testid="shader-sheet-close-button"
            disabled={isSavingSettings}
            onClick={onClose}
            className={`${SECONDARY_BUTTON_CLASS} shrink-0 px-3 py-1`}
          >
            閉じる
          </button>
        </div>

        <div className="mt-3 space-y-3 border-t border-slate-800/80 pt-3">
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <div className="flex flex-col gap-1">
              <span className="text-xs font-medium text-slate-300">
                綴じ方向
              </span>
              <div className="grid grid-cols-2 gap-1.5">
                {DIRECTION_OPTIONS.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    data-testid={option.testId}
                    aria-pressed={readingDirection === option.value}
                    disabled={isSavingSettings}
                    onClick={() => onChangeReadingDirection?.(option.value)}
                    className={`${CHOICE_BUTTON_BASE_CLASS} px-2.5 py-1.5 ${resolveChoiceClass(readingDirection === option.value)}`}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-col gap-1">
              <span className="text-xs font-medium text-slate-300">
                見開きモード
              </span>
              <div className="grid grid-cols-3 gap-1.5">
                {SPREAD_MODE_OPTIONS.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    data-testid={option.testId}
                    aria-pressed={spreadMode === option.value}
                    disabled={isSavingSettings}
                    onClick={() => onChangeSpreadMode?.(option.value)}
                    className={`${CHOICE_BUTTON_BASE_CLASS} px-2 py-1.5 ${resolveChoiceClass(spreadMode === option.value)}`}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <ToggleSettingButton
              testId="reader-sheet-split-spread-toggle"
              label="見開きスキャン単ページ分割（半裁）"
              isEnabled={splitSpreadPages}
              disabled={isSavingSettings}
              onToggle={onToggleSplitSpreadPages}
            />
            <ToggleSettingButton
              testId="reader-sheet-auto-crop-toggle"
              label="オートクロップ（余白カット）"
              isEnabled={autoCrop}
              disabled={isSavingSettings}
              onToggle={onToggleAutoCrop}
            />
          </div>
        </div>

        <div className="mt-3 grid grid-cols-1 gap-2.5 border-t border-slate-800/80 pt-3 sm:grid-cols-2 sm:gap-x-6">
          {SLIDER_CONFIGS.map((config) => {
            const range = SHADER_PARAM_RANGES[config.key];
            const currentValue = normalizedParams[config.key];

            return (
              <div key={config.key} className="flex flex-col gap-1">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <label
                    htmlFor={config.testId}
                    className="font-medium text-slate-200"
                  >
                    {config.label}
                  </label>
                  <span
                    data-testid={`${config.testId}-value`}
                    className="font-mono tabular-nums text-indigo-300"
                  >
                    {currentValue.toFixed(2)}
                  </span>
                </div>
                <input
                  id={config.testId}
                  type="range"
                  data-testid={config.testId}
                  dir="ltr"
                  min={range.min}
                  max={range.max}
                  step={range.step}
                  value={currentValue}
                  disabled={isSavingSettings}
                  onChange={(event) => {
                    onChangeShaderParams(
                      normalizeShaderCorrectionParams({
                        ...shaderParams,
                        [config.key]: Number(event.currentTarget.value),
                      }),
                    );
                  }}
                  className="w-full cursor-pointer accent-indigo-400 touch-manipulation disabled:cursor-not-allowed disabled:opacity-40"
                />
              </div>
            );
          })}
        </div>

        <div
          data-testid="reader-sheet-input-settings-section"
          className="mt-3 space-y-3 border-t border-slate-800/80 pt-3"
        >
          <h3 className="text-xs font-semibold text-slate-200 sm:text-sm">
            操作設定（端末共通・即時保存）
          </h3>

          <div className="flex flex-col gap-1.5">
            <span className="text-xs font-medium text-slate-300">
              タップ領域プリセット
            </span>
            <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
              {TAP_PRESET_OPTIONS.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  data-testid={option.testId}
                  aria-pressed={normalizedInput.tapPreset === option.value}
                  disabled={isSavingSettings}
                  onClick={() => onSelectTapPreset?.(option.value)}
                  className={`${CHOICE_BUTTON_BASE_CLASS} px-2 py-1.5 ${resolveChoiceClass(normalizedInput.tapPreset === option.value)}`}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </div>

          <ReaderTapZoneDiagram
            readingDirection={readingDirection}
            tapPreset={normalizedInput.tapPreset}
            customTapGrid={normalizedInput.customTapGrid}
            showTempSpreadHint={showTempSpreadHint}
            interactive={false}
          />

          <div className="flex flex-col gap-1.5">
            <span className="text-xs font-medium text-slate-300">
              Android 音量ボタン
            </span>
            <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-3">
              {VOLUME_KEY_OPTIONS.map((option) => (
                <button
                  key={option.value}
                  type="button"
                  data-testid={option.testId}
                  aria-pressed={
                    normalizedInput.volumeKeyPagingMode === option.value
                  }
                  disabled={isSavingSettings}
                  onClick={() => onSelectVolumeKeyPagingMode?.(option.value)}
                  className={`${CHOICE_BUTTON_BASE_CLASS} px-2 py-1.5 ${resolveChoiceClass(normalizedInput.volumeKeyPagingMode === option.value)}`}
                >
                  {option.label}
                </button>
              ))}
            </div>
          </div>

          <InputSaveStatusMessage
            inputSaveStatus={inputSaveStatus}
            inputSaveStatusMessage={inputSaveStatusMessage}
          />
        </div>

        <div className="mt-3 flex flex-col gap-2 border-t border-slate-800/80 pt-3">
          <div className="min-h-4">
            <SaveStatusMessage
              saveStatus={saveStatus}
              saveStatusMessage={saveStatusMessage}
            />
          </div>
          <div className="flex flex-wrap items-center justify-end gap-2">
            {canSaveSeriesPreset && (
              <>
                <button
                  type="button"
                  data-testid="reader-save-series-preset-button"
                  disabled={isSavingSettings}
                  onClick={onSaveSeriesPreset}
                  className="touch-manipulation rounded-lg border border-indigo-400/70 bg-indigo-500/20 px-3 py-1.5 text-xs font-semibold text-indigo-100 transition-colors hover:bg-indigo-500/30 disabled:cursor-not-allowed disabled:opacity-40 sm:text-sm"
                >
                  この作品に保存
                </button>
                {hasSeriesPreset && (
                  <button
                    type="button"
                    data-testid="reader-clear-series-preset-button"
                    disabled={isSavingSettings}
                    onClick={onClearSeriesPreset}
                    className={`${SECONDARY_BUTTON_CLASS} px-3 py-1.5`}
                  >
                    作品設定を解除
                  </button>
                )}
              </>
            )}
            <button
              type="button"
              data-testid="shader-reset-button"
              disabled={isSavingSettings}
              onClick={onReset}
              className={`${SECONDARY_BUTTON_CLASS} px-3 py-1.5`}
            >
              初期値リセット
            </button>
            <button
              type="button"
              data-testid="shader-save-default-button"
              disabled={isSavingSettings}
              onClick={onSaveDefault}
              className="touch-manipulation rounded-lg bg-indigo-500 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-indigo-400 disabled:cursor-not-allowed disabled:opacity-40 sm:text-sm"
            >
              全体既定に保存
            </button>
          </div>
        </div>
      </section>
    </>
  );
}
