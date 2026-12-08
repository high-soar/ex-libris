import type { ReactNode } from "react";
import { ReaderTapZoneDiagram } from "../../shared/reader/ReaderTapZoneDiagram";
import { normalizeReaderSettings } from "../../shared/reader/readerSettings";
import {
  SHADER_PARAM_RANGES,
  normalizeShaderCorrectionParams,
} from "../../webgl/shaderParams";
import type {
  ReaderSettings,
  ReadingDirection,
  ShaderCorrectionParams,
  SpreadMode,
} from "../../webgl/types";

export interface ReaderDefaultSettingsSectionProps {
  readonly settings: ReaderSettings;
  readonly isSaving: boolean;
  readonly feedbackMessage: string | null;
  readonly errorMessage: string | null;
  readonly onChangeSettings: (next: ReaderSettings) => void;
  readonly onResetToDefaults: () => void;
  readonly onSave: () => void;
}

interface ChoiceOption<T extends string> {
  readonly value: T;
  readonly testId: string;
  readonly label: string;
}

interface SliderConfig {
  readonly key: keyof ShaderCorrectionParams;
  readonly testId: string;
  readonly label: string;
}

const DIRECTION_OPTIONS: readonly ChoiceOption<ReadingDirection>[] = [
  { value: "rtl", testId: "settings-reader-direction-rtl", label: "右開き" },
  { value: "ltr", testId: "settings-reader-direction-ltr", label: "左開き" },
];

const SPREAD_MODE_OPTIONS: readonly ChoiceOption<SpreadMode>[] = [
  { value: "auto", testId: "settings-reader-spread-auto", label: "自動" },
  { value: "spread", testId: "settings-reader-spread-spread", label: "見開き" },
  {
    value: "single",
    testId: "settings-reader-spread-single",
    label: "単ページ",
  },
];

const SLIDER_CONFIGS: readonly SliderConfig[] = [
  {
    key: "sharpness",
    testId: "settings-reader-sharpness-slider",
    label: "シャープネス",
  },
  {
    key: "whitePoint",
    testId: "settings-reader-white-point-slider",
    label: "白レベル（黄ばみ除去）",
  },
  {
    key: "blackPoint",
    testId: "settings-reader-black-point-slider",
    label: "黒レベル（裏写り除去）",
  },
  {
    key: "gamma",
    testId: "settings-reader-gamma-slider",
    label: "ガンマ補正",
  },
];

const CHOICE_BUTTON_BASE_CLASS =
  "touch-manipulation rounded-lg border text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40 sm:text-sm";
const CHOICE_ACTIVE_CLASS =
  "border-indigo-400 bg-indigo-500/30 text-indigo-100 hover:bg-indigo-500/40";
const CHOICE_IDLE_CLASS =
  "border-slate-700 bg-slate-800 text-slate-300 hover:bg-slate-700";

export function ReaderDefaultSettingsSection({
  settings,
  isSaving,
  feedbackMessage,
  errorMessage,
  onChangeSettings,
  onResetToDefaults,
  onSave,
}: ReaderDefaultSettingsSectionProps): ReactNode {
  const normalizedSettings = normalizeReaderSettings(settings);
  const hasFeedback = feedbackMessage !== null && feedbackMessage.length > 0;
  const hasError = errorMessage !== null && errorMessage.length > 0;

  return (
    <section
      data-testid="reader-default-settings-section"
      aria-labelledby="reader-default-settings-heading"
      className="rounded-2xl border border-slate-800 bg-slate-900 p-5 shadow-lg sm:p-6"
    >
      <h2
        id="reader-default-settings-heading"
        className="text-base font-bold text-white sm:text-lg"
      >
        リーダー既定設定
      </h2>
      <p className="mt-2 text-xs leading-relaxed text-slate-400 sm:text-sm">
        作品別プリセットが未設定のシリーズに適用される既定の表示・画質設定です。
        タップ領域図解は綴じ方向に応じて左右が切り替わります。
      </p>

      <div className="mt-4 space-y-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="flex flex-col gap-1.5">
            <span className="text-xs font-medium text-slate-300">綴じ方向</span>
            <div className="grid grid-cols-2 gap-2">
              {DIRECTION_OPTIONS.map((option) => {
                const isActive =
                  normalizedSettings.readingDirection === option.value;
                return (
                  <button
                    key={option.value}
                    type="button"
                    data-testid={option.testId}
                    aria-pressed={isActive}
                    disabled={isSaving}
                    onClick={() =>
                      onChangeSettings({
                        ...normalizedSettings,
                        readingDirection: option.value,
                      })
                    }
                    className={`${CHOICE_BUTTON_BASE_CLASS} px-3 py-2 ${isActive ? CHOICE_ACTIVE_CLASS : CHOICE_IDLE_CLASS}`}
                  >
                    {option.label}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex flex-col gap-1.5">
            <span className="text-xs font-medium text-slate-300">
              見開きモード
            </span>
            <div className="grid grid-cols-3 gap-2">
              {SPREAD_MODE_OPTIONS.map((option) => {
                const isActive = normalizedSettings.spreadMode === option.value;
                return (
                  <button
                    key={option.value}
                    type="button"
                    data-testid={option.testId}
                    aria-pressed={isActive}
                    disabled={isSaving}
                    onClick={() =>
                      onChangeSettings({
                        ...normalizedSettings,
                        spreadMode: option.value,
                      })
                    }
                    className={`${CHOICE_BUTTON_BASE_CLASS} px-2.5 py-2 ${isActive ? CHOICE_ACTIVE_CLASS : CHOICE_IDLE_CLASS}`}
                  >
                    {option.label}
                  </button>
                );
              })}
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          <button
            type="button"
            data-testid="settings-reader-split-spread-toggle"
            aria-pressed={normalizedSettings.splitSpreadPages}
            disabled={isSaving}
            onClick={() =>
              onChangeSettings({
                ...normalizedSettings,
                splitSpreadPages: !normalizedSettings.splitSpreadPages,
              })
            }
            className={`${CHOICE_BUTTON_BASE_CLASS} flex items-center justify-between gap-2 px-3 py-2 text-left ${normalizedSettings.splitSpreadPages ? CHOICE_ACTIVE_CLASS : CHOICE_IDLE_CLASS}`}
          >
            <span>見開きスキャン単ページ分割（半裁）</span>
            <span className="shrink-0 font-mono text-[11px]">
              {normalizedSettings.splitSpreadPages ? "ON" : "OFF"}
            </span>
          </button>
          <button
            type="button"
            data-testid="settings-reader-auto-crop-toggle"
            aria-pressed={normalizedSettings.autoCrop}
            disabled={isSaving}
            onClick={() =>
              onChangeSettings({
                ...normalizedSettings,
                autoCrop: !normalizedSettings.autoCrop,
              })
            }
            className={`${CHOICE_BUTTON_BASE_CLASS} flex items-center justify-between gap-2 px-3 py-2 text-left ${normalizedSettings.autoCrop ? CHOICE_ACTIVE_CLASS : CHOICE_IDLE_CLASS}`}
          >
            <span>オートクロップ（余白カット）</span>
            <span className="shrink-0 font-mono text-[11px]">
              {normalizedSettings.autoCrop ? "ON" : "OFF"}
            </span>
          </button>
        </div>

        <div className="grid grid-cols-1 gap-3 border-t border-slate-800 pt-4 sm:grid-cols-2 sm:gap-x-6">
          {SLIDER_CONFIGS.map((config) => {
            const range = SHADER_PARAM_RANGES[config.key];
            const currentValue = normalizedSettings.shader[config.key];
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
                  disabled={isSaving}
                  onChange={(event) =>
                    onChangeSettings({
                      ...normalizedSettings,
                      shader: normalizeShaderCorrectionParams({
                        ...normalizedSettings.shader,
                        [config.key]: Number(event.currentTarget.value),
                      }),
                    })
                  }
                  className="w-full cursor-pointer accent-indigo-400 touch-manipulation disabled:cursor-not-allowed disabled:opacity-40"
                />
              </div>
            );
          })}
        </div>

        <div className="border-t border-slate-800 pt-4">
          <ReaderTapZoneDiagram
            readingDirection={normalizedSettings.readingDirection}
          />
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-800 pt-4">
          <button
            type="button"
            data-testid="settings-reader-reset-button"
            disabled={isSaving}
            onClick={onResetToDefaults}
            className="touch-manipulation rounded-lg border border-slate-700 bg-slate-800 px-3.5 py-2 text-xs font-medium text-slate-200 transition-colors hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-40 sm:text-sm"
          >
            初期値に戻す
          </button>
          <button
            type="button"
            data-testid="settings-reader-save-button"
            disabled={isSaving}
            onClick={onSave}
            className="touch-manipulation rounded-lg bg-indigo-500 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-indigo-400 disabled:cursor-not-allowed disabled:opacity-40 sm:text-sm"
          >
            {isSaving ? "保存中..." : "既定設定を保存"}
          </button>
        </div>

        {hasFeedback && (
          <p
            role="status"
            data-testid="reader-settings-feedback"
            className="rounded-lg border border-emerald-500/40 bg-emerald-950/40 px-3 py-2 text-xs font-medium text-emerald-300"
          >
            {feedbackMessage}
          </p>
        )}

        {hasError && (
          <p
            role="alert"
            data-testid="reader-settings-error"
            className="rounded-lg border border-rose-500/40 bg-rose-950/50 px-3 py-2 text-xs font-medium text-rose-300"
          >
            {errorMessage}
          </p>
        )}
      </div>
    </section>
  );
}
