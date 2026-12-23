import { type ReactNode, useState } from "react";
import { ReaderTapZoneDiagram } from "../../shared/reader/ReaderTapZoneDiagram";
import { normalizeReaderSettings } from "../../shared/reader/readerSettings";
import {
  cycleTapZoneCellAction,
  formatTapZonePresetLabel,
  formatVolumeKeyPagingModeLabel,
  normalizeReaderInputSettings,
  resolvePresetTapGrid,
} from "../../shared/reader/tapZone";
import type {
  ReaderInputSettings,
  TapZonePreset,
  VolumeKeyPagingMode,
} from "../../shared/reader/types";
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
  readonly inputSettings: ReaderInputSettings;
  readonly isLoading?: boolean;
  readonly isSaving: boolean;
  readonly isRestoringBackup?: boolean;
  readonly isBackBlocked?: boolean;
  readonly feedbackMessage: string | null;
  readonly errorMessage: string | null;
  readonly onChangeSettings: (next: ReaderSettings) => void;
  readonly onChangeInputSettings: (next: ReaderInputSettings) => void;
  readonly onResetShader: () => void;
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

const TAP_PRESET_OPTIONS: readonly ChoiceOption<TapZonePreset>[] = [
  {
    value: "standard",
    testId: "settings-reader-tap-preset-standard",
    label: formatTapZonePresetLabel("standard"),
  },
  {
    value: "right-handed",
    testId: "settings-reader-tap-preset-right-handed",
    label: formatTapZonePresetLabel("right-handed"),
  },
  {
    value: "left-handed",
    testId: "settings-reader-tap-preset-left-handed",
    label: formatTapZonePresetLabel("left-handed"),
  },
  {
    value: "custom",
    testId: "settings-reader-tap-preset-custom",
    label: formatTapZonePresetLabel("custom"),
  },
];

const VOLUME_KEY_OPTIONS: readonly ChoiceOption<VolumeKeyPagingMode>[] = [
  {
    value: "off",
    testId: "settings-reader-volume-key-off",
    label: formatVolumeKeyPagingModeLabel("off"),
  },
  {
    value: "standard",
    testId: "settings-reader-volume-key-standard",
    label: formatVolumeKeyPagingModeLabel("standard"),
  },
  {
    value: "inverted",
    testId: "settings-reader-volume-key-inverted",
    label: formatVolumeKeyPagingModeLabel("inverted"),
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

const HUD_GUARD_NOTICE_MESSAGE = "HUD開閉は最低1マス残す必要があります";
const VOLUME_KEY_NOTICE_TEXT =
  "※ Android 実機でリーダー閲覧中のみ動作し、シート表示中や本棚画面では通常の音量調整に戻ります（Web ブラウザでは無効）";

function resolveChoiceButtonClass(isActive: boolean): string {
  return isActive ? CHOICE_ACTIVE_CLASS : CHOICE_IDLE_CLASS;
}

function resolveSaveButtonLabel(isLoading: boolean, isSaving: boolean): string {
  if (isSaving) {
    return "保存中...";
  }
  if (isLoading) {
    return "読み込み中...";
  }
  return "既定設定を保存";
}

function ChoiceSettingGroup<T extends string>({
  label,
  gridColsClass,
  buttonPaddingClass,
  options,
  selectedValue,
  disabled,
  onSelect,
}: {
  readonly label: string;
  readonly gridColsClass: string;
  readonly buttonPaddingClass: string;
  readonly options: readonly ChoiceOption<T>[];
  readonly selectedValue: T;
  readonly disabled: boolean;
  readonly onSelect: (value: T) => void;
}): ReactNode {
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-xs font-medium text-slate-300">{label}</span>
      <div className={`grid gap-2 ${gridColsClass}`}>
        {options.map((option) => {
          const isActive = selectedValue === option.value;
          return (
            <button
              key={option.value}
              type="button"
              data-testid={option.testId}
              aria-pressed={isActive}
              disabled={disabled}
              onClick={() => onSelect(option.value)}
              className={`${CHOICE_BUTTON_BASE_CLASS} ${buttonPaddingClass} ${resolveChoiceButtonClass(isActive)}`}
            >
              {option.label}
            </button>
          );
        })}
      </div>
    </div>
  );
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
  readonly onToggle: () => void;
}): ReactNode {
  return (
    <button
      type="button"
      data-testid={testId}
      aria-pressed={isEnabled}
      disabled={disabled}
      onClick={onToggle}
      className={`${CHOICE_BUTTON_BASE_CLASS} flex items-center justify-between gap-2 px-3 py-2 text-left ${resolveChoiceButtonClass(isEnabled)}`}
    >
      <span>{label}</span>
      <span className="shrink-0 font-mono text-[11px]">
        {isEnabled ? "ON" : "OFF"}
      </span>
    </button>
  );
}

function ShaderSliderField({
  config,
  value,
  disabled,
  onChange,
}: {
  readonly config: SliderConfig;
  readonly value: number;
  readonly disabled: boolean;
  readonly onChange: (nextValue: number) => void;
}): ReactNode {
  const range = SHADER_PARAM_RANGES[config.key];
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center justify-between gap-2 text-xs">
        <label htmlFor={config.testId} className="font-medium text-slate-200">
          {config.label}
        </label>
        <span
          data-testid={`${config.testId}-value`}
          className="font-mono tabular-nums text-indigo-300"
        >
          {value.toFixed(2)}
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
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(Number(event.currentTarget.value))}
        className="w-full cursor-pointer accent-indigo-400 touch-manipulation disabled:cursor-not-allowed disabled:opacity-40"
      />
    </div>
  );
}

function SettingsNotice({
  testId,
  role,
  message,
  toneClass,
}: {
  readonly testId: string;
  readonly role: "status" | "alert";
  readonly message: string | null;
  readonly toneClass: string;
}): ReactNode {
  if (message === null || message.length === 0) {
    return null;
  }
  return (
    <p
      role={role}
      data-testid={testId}
      className={`rounded-lg border px-3 py-2 text-xs font-medium ${toneClass}`}
    >
      {message}
    </p>
  );
}

export function ReaderDefaultSettingsSection({
  settings,
  inputSettings,
  isLoading = false,
  isSaving,
  isRestoringBackup = false,
  isBackBlocked = false,
  feedbackMessage,
  errorMessage,
  onChangeSettings,
  onChangeInputSettings,
  onResetShader,
  onSave,
}: ReaderDefaultSettingsSectionProps): ReactNode {
  const [hudGuardMessage, setHudGuardMessage] = useState<string | null>(null);
  const normalizedSettings = normalizeReaderSettings(settings);
  const normalizedInput = normalizeReaderInputSettings(inputSettings);
  const isInteractionDisabled =
    isLoading || isSaving || isRestoringBackup || isBackBlocked;

  const handleSelectTapPreset = (tapPreset: TapZonePreset) => {
    setHudGuardMessage(null);
    onChangeInputSettings({
      ...normalizedInput,
      tapPreset,
    });
  };

  const handleTapZoneCell = (cellIndex: number) => {
    if (isInteractionDisabled) {
      return;
    }
    const currentGrid = resolvePresetTapGrid(
      normalizedInput.tapPreset,
      normalizedSettings.readingDirection,
      normalizedInput.customTapGrid,
    );
    const cycled = cycleTapZoneCellAction(currentGrid, cellIndex);
    if (cycled.blockedByHudGuard) {
      setHudGuardMessage(HUD_GUARD_NOTICE_MESSAGE);
      return;
    }
    setHudGuardMessage(null);
    onChangeInputSettings({
      ...normalizedInput,
      tapPreset: "custom",
      customTapGrid: cycled.grid,
    });
  };

  const handleResetShader = () => {
    setHudGuardMessage(null);
    onResetShader();
  };

  const handleSave = () => {
    setHudGuardMessage(null);
    onSave();
  };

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
        作品別プリセットが未設定のシリーズに適用される既定の表示・画質設定、および端末共通のタップ領域・音量ボタン操作設定です。
      </p>

      <div className="mt-4 space-y-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <ChoiceSettingGroup
            label="綴じ方向"
            gridColsClass="grid-cols-2"
            buttonPaddingClass="px-3 py-2"
            options={DIRECTION_OPTIONS}
            selectedValue={normalizedSettings.readingDirection}
            disabled={isInteractionDisabled}
            onSelect={(readingDirection) =>
              onChangeSettings({
                ...normalizedSettings,
                readingDirection,
              })
            }
          />
          <ChoiceSettingGroup
            label="見開きモード"
            gridColsClass="grid-cols-3"
            buttonPaddingClass="px-2.5 py-2"
            options={SPREAD_MODE_OPTIONS}
            selectedValue={normalizedSettings.spreadMode}
            disabled={isInteractionDisabled}
            onSelect={(spreadMode) =>
              onChangeSettings({
                ...normalizedSettings,
                spreadMode,
              })
            }
          />
        </div>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          <ToggleSettingButton
            testId="settings-reader-split-spread-toggle"
            label="見開きスキャン単ページ分割（半裁）"
            isEnabled={normalizedSettings.splitSpreadPages}
            disabled={isInteractionDisabled}
            onToggle={() =>
              onChangeSettings({
                ...normalizedSettings,
                splitSpreadPages: !normalizedSettings.splitSpreadPages,
              })
            }
          />
          <ToggleSettingButton
            testId="settings-reader-auto-crop-toggle"
            label="オートクロップ（余白カット）"
            isEnabled={normalizedSettings.autoCrop}
            disabled={isInteractionDisabled}
            onToggle={() =>
              onChangeSettings({
                ...normalizedSettings,
                autoCrop: !normalizedSettings.autoCrop,
              })
            }
          />
        </div>

        <div className="space-y-3 border-t border-slate-800 pt-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-medium text-slate-300">画質補正</span>
            <button
              type="button"
              data-testid="settings-reader-reset-button"
              disabled={isInteractionDisabled}
              onClick={handleResetShader}
              className="touch-manipulation rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs font-medium text-slate-200 transition-colors hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-40"
            >
              画質を初期値に戻す
            </button>
          </div>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-x-6">
            {SLIDER_CONFIGS.map((config) => (
              <ShaderSliderField
                key={config.key}
                config={config}
                value={normalizedSettings.shader[config.key]}
                disabled={isInteractionDisabled}
                onChange={(nextValue) =>
                  onChangeSettings({
                    ...normalizedSettings,
                    shader: normalizeShaderCorrectionParams({
                      ...normalizedSettings.shader,
                      [config.key]: nextValue,
                    }),
                  })
                }
              />
            ))}
          </div>
        </div>

        <div className="space-y-3 border-t border-slate-800 pt-4">
          <ChoiceSettingGroup
            label="タップ領域プリセット（端末共通）"
            gridColsClass="grid-cols-2 sm:grid-cols-4"
            buttonPaddingClass="px-2.5 py-2"
            options={TAP_PRESET_OPTIONS}
            selectedValue={normalizedInput.tapPreset}
            disabled={isInteractionDisabled}
            onSelect={handleSelectTapPreset}
          />
          <ReaderTapZoneDiagram
            readingDirection={normalizedSettings.readingDirection}
            tapPreset={normalizedInput.tapPreset}
            customTapGrid={normalizedInput.customTapGrid}
            interactive={true}
            disabled={isInteractionDisabled}
            hudGuardMessage={hudGuardMessage}
            onTapCell={handleTapZoneCell}
          />
        </div>

        <div className="space-y-2 border-t border-slate-800 pt-4">
          <ChoiceSettingGroup
            label="Android 音量ボタンでページめくり（端末共通）"
            gridColsClass="grid-cols-1 sm:grid-cols-3"
            buttonPaddingClass="px-3 py-2"
            options={VOLUME_KEY_OPTIONS}
            selectedValue={normalizedInput.volumeKeyPagingMode}
            disabled={isInteractionDisabled}
            onSelect={(volumeKeyPagingMode) =>
              onChangeInputSettings({
                ...normalizedInput,
                volumeKeyPagingMode,
              })
            }
          />
          <p
            data-testid="settings-reader-volume-key-notice"
            className="text-[11px] leading-relaxed text-slate-400"
          >
            {VOLUME_KEY_NOTICE_TEXT}
          </p>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-800 pt-4">
          <button
            type="button"
            data-testid="settings-reader-save-button"
            disabled={isInteractionDisabled}
            onClick={handleSave}
            className="touch-manipulation rounded-lg bg-indigo-500 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-indigo-400 disabled:cursor-not-allowed disabled:opacity-40 sm:text-sm"
          >
            {resolveSaveButtonLabel(isLoading, isSaving)}
          </button>
        </div>

        <SettingsNotice
          testId="reader-settings-feedback"
          role="status"
          message={feedbackMessage}
          toneClass="border-emerald-500/40 bg-emerald-950/40 text-emerald-300"
        />
        <SettingsNotice
          testId="reader-settings-error"
          role="alert"
          message={errorMessage}
          toneClass="border-rose-500/40 bg-rose-950/50 text-rose-300"
        />
      </div>
    </section>
  );
}
