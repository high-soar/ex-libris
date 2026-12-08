import {
  type MouseEvent,
  type ReactNode,
  type SyntheticEvent,
  useRef,
} from "react";
import { ReaderTapZoneDiagram } from "../../shared/reader/ReaderTapZoneDiagram";
import type { ReaderSettingsSource } from "../../shared/reader/readerSettings";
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
  readonly onChangeShaderParams: (next: ShaderCorrectionParams) => void;
  readonly onChangeReadingDirection?: (next: ReadingDirection) => void;
  readonly onChangeSpreadMode?: (next: SpreadMode) => void;
  readonly onToggleSplitSpreadPages?: () => void;
  readonly onToggleAutoCrop?: () => void;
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

const CHOICE_ACTIVE_CLASS =
  "border-indigo-400 bg-indigo-500/30 text-indigo-100 hover:bg-indigo-500/40";
const CHOICE_IDLE_CLASS =
  "border-slate-700 bg-slate-800 text-slate-300 hover:bg-slate-700";

function stopEventPropagation(event: SyntheticEvent<HTMLElement>): void {
  event.stopPropagation();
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
  onChangeShaderParams,
  onChangeReadingDirection,
  onChangeSpreadMode,
  onToggleSplitSpreadPages,
  onToggleAutoCrop,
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
                <button
                  type="button"
                  data-testid="reader-sheet-direction-rtl"
                  aria-pressed={readingDirection === "rtl"}
                  disabled={isSavingSettings}
                  onClick={() => onChangeReadingDirection?.("rtl")}
                  className={`touch-manipulation rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
                    readingDirection === "rtl"
                      ? CHOICE_ACTIVE_CLASS
                      : CHOICE_IDLE_CLASS
                  }`}
                >
                  右開き
                </button>
                <button
                  type="button"
                  data-testid="reader-sheet-direction-ltr"
                  aria-pressed={readingDirection === "ltr"}
                  disabled={isSavingSettings}
                  onClick={() => onChangeReadingDirection?.("ltr")}
                  className={`touch-manipulation rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
                    readingDirection === "ltr"
                      ? CHOICE_ACTIVE_CLASS
                      : CHOICE_IDLE_CLASS
                  }`}
                >
                  左開き
                </button>
              </div>
            </div>

            <div className="flex flex-col gap-1">
              <span className="text-xs font-medium text-slate-300">
                見開きモード
              </span>
              <div className="grid grid-cols-3 gap-1.5">
                <button
                  type="button"
                  data-testid="reader-sheet-spread-auto"
                  aria-pressed={spreadMode === "auto"}
                  disabled={isSavingSettings}
                  onClick={() => onChangeSpreadMode?.("auto")}
                  className={`touch-manipulation rounded-lg border px-2 py-1.5 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
                    spreadMode === "auto"
                      ? CHOICE_ACTIVE_CLASS
                      : CHOICE_IDLE_CLASS
                  }`}
                >
                  自動
                </button>
                <button
                  type="button"
                  data-testid="reader-sheet-spread-spread"
                  aria-pressed={spreadMode === "spread"}
                  disabled={isSavingSettings}
                  onClick={() => onChangeSpreadMode?.("spread")}
                  className={`touch-manipulation rounded-lg border px-2 py-1.5 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
                    spreadMode === "spread"
                      ? CHOICE_ACTIVE_CLASS
                      : CHOICE_IDLE_CLASS
                  }`}
                >
                  見開き
                </button>
                <button
                  type="button"
                  data-testid="reader-sheet-spread-single"
                  aria-pressed={spreadMode === "single"}
                  disabled={isSavingSettings}
                  onClick={() => onChangeSpreadMode?.("single")}
                  className={`touch-manipulation rounded-lg border px-2 py-1.5 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
                    spreadMode === "single"
                      ? CHOICE_ACTIVE_CLASS
                      : CHOICE_IDLE_CLASS
                  }`}
                >
                  単ページ
                </button>
              </div>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <button
              type="button"
              data-testid="reader-sheet-split-spread-toggle"
              aria-pressed={splitSpreadPages}
              disabled={isSavingSettings}
              onClick={onToggleSplitSpreadPages}
              className={`touch-manipulation flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
                splitSpreadPages ? CHOICE_ACTIVE_CLASS : CHOICE_IDLE_CLASS
              }`}
            >
              <span>見開きスキャン単ページ分割（半裁）</span>
              <span className="shrink-0 font-mono text-[11px]">
                {splitSpreadPages ? "ON" : "OFF"}
              </span>
            </button>

            <button
              type="button"
              data-testid="reader-sheet-auto-crop-toggle"
              aria-pressed={autoCrop}
              disabled={isSavingSettings}
              onClick={onToggleAutoCrop}
              className={`touch-manipulation flex items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
                autoCrop ? CHOICE_ACTIVE_CLASS : CHOICE_IDLE_CLASS
              }`}
            >
              <span>オートクロップ（余白カット）</span>
              <span className="shrink-0 font-mono text-[11px]">
                {autoCrop ? "ON" : "OFF"}
              </span>
            </button>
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

        <div className="mt-3 border-t border-slate-800/80 pt-3">
          <ReaderTapZoneDiagram readingDirection={readingDirection} />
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
