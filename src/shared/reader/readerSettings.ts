import {
  DEFAULT_SHADER_CORRECTION_PARAMS,
  areShaderParamsEqual,
  isDefaultShaderParams,
  normalizeShaderCorrectionParams,
} from "../../webgl/shaderParams";
import type { ReaderSettings } from "../../webgl/types";
import { normalizeReaderInputSettings } from "./tapZone";
import type { ReaderDefaultSettingsBundle } from "./types";

export const DEFAULT_READER_SETTINGS: ReaderSettings = {
  readingDirection: "rtl",
  spreadMode: "auto",
  splitSpreadPages: false,
  autoCrop: false,
  shader: { ...DEFAULT_SHADER_CORRECTION_PARAMS },
};

export type ReaderSettingsSource = "series" | "default" | "system";

export interface ResolvedReaderSettings {
  readonly settings: ReaderSettings;
  readonly source: ReaderSettingsSource;
  readonly hasSeriesPreset: boolean;
}

export interface ResolveEffectiveReaderSettingsInput {
  readonly isLocal?: boolean;
  readonly seriesPreset?: ReaderSettings | null;
  readonly seriesPresetJson?: string | null;
  readonly defaultSettings?: ReaderSettings | null;
}

function hasOwn(obj: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function cloneDefaultReaderSettings(): ReaderSettings {
  return {
    ...DEFAULT_READER_SETTINGS,
    shader: { ...DEFAULT_SHADER_CORRECTION_PARAMS },
  };
}

export function normalizeReaderSettings(raw: unknown): ReaderSettings {
  if (!isPlainObject(raw)) {
    return cloneDefaultReaderSettings();
  }
  const readingDirection =
    hasOwn(raw, "readingDirection") &&
    (raw.readingDirection === "rtl" || raw.readingDirection === "ltr")
      ? raw.readingDirection
      : DEFAULT_READER_SETTINGS.readingDirection;
  const spreadMode =
    hasOwn(raw, "spreadMode") &&
    (raw.spreadMode === "auto" ||
      raw.spreadMode === "single" ||
      raw.spreadMode === "spread")
      ? raw.spreadMode
      : DEFAULT_READER_SETTINGS.spreadMode;
  const splitSpreadPages =
    hasOwn(raw, "splitSpreadPages") && typeof raw.splitSpreadPages === "boolean"
      ? raw.splitSpreadPages
      : DEFAULT_READER_SETTINGS.splitSpreadPages;
  const autoCrop =
    hasOwn(raw, "autoCrop") && typeof raw.autoCrop === "boolean"
      ? raw.autoCrop
      : DEFAULT_READER_SETTINGS.autoCrop;
  const shader = hasOwn(raw, "shader")
    ? normalizeShaderCorrectionParams(raw.shader)
    : { ...DEFAULT_SHADER_CORRECTION_PARAMS };

  return {
    readingDirection,
    spreadMode,
    splitSpreadPages,
    autoCrop,
    shader,
  };
}

export function areReaderSettingsEqual(
  a: ReaderSettings,
  b: ReaderSettings,
): boolean {
  return (
    a.readingDirection === b.readingDirection &&
    a.spreadMode === b.spreadMode &&
    a.splitSpreadPages === b.splitSpreadPages &&
    a.autoCrop === b.autoCrop &&
    areShaderParamsEqual(a.shader, b.shader)
  );
}

export function isDefaultReaderSettings(settings: ReaderSettings): boolean {
  return areReaderSettingsEqual(
    normalizeReaderSettings(settings),
    DEFAULT_READER_SETTINGS,
  );
}

export function serializeReaderSettingsV2(settings: ReaderSettings): string {
  const normalized = normalizeReaderSettings(settings);
  return JSON.stringify({
    version: 2,
    readingDirection: normalized.readingDirection,
    spreadMode: normalized.spreadMode,
    splitSpreadPages: normalized.splitSpreadPages,
    autoCrop: normalized.autoCrop,
    shader: normalized.shader,
  });
}

function parsePlainJsonObject(
  raw: string | null,
): Record<string, unknown> | null {
  if (raw === null) {
    return null;
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!isPlainObject(parsed)) {
    return null;
  }
  return parsed;
}

function parseSettingsFromPlainRecord(
  parsed: Record<string, unknown>,
): ReaderSettings | null {
  if (hasOwn(parsed, "shader")) {
    if (!isPlainObject(parsed.shader)) {
      return null;
    }
    return normalizeReaderSettings(parsed);
  }
  return {
    ...normalizeReaderSettings(parsed),
    shader: normalizeShaderCorrectionParams(parsed),
  };
}

export function parseStoredReaderSettingsJson(
  raw: string | null,
): ReaderSettings | null {
  const parsed = parsePlainJsonObject(raw);
  if (parsed === null) {
    return null;
  }
  return parseSettingsFromPlainRecord(parsed);
}

export function parseReaderPresetJson(
  raw: string | null,
): ReaderSettings | null {
  return parseStoredReaderSettingsJson(raw);
}

export function resolveEffectiveReaderSettings(
  input: ResolveEffectiveReaderSettingsInput,
): ResolvedReaderSettings {
  const resolvedSeriesPreset =
    input.isLocal === true
      ? null
      : input.seriesPreset !== undefined && input.seriesPreset !== null
        ? normalizeReaderSettings(input.seriesPreset)
        : parseReaderPresetJson(input.seriesPresetJson ?? null);

  if (resolvedSeriesPreset !== null) {
    return {
      settings: resolvedSeriesPreset,
      source: "series",
      hasSeriesPreset: true,
    };
  }

  if (input.defaultSettings !== undefined && input.defaultSettings !== null) {
    const normalizedDefault = normalizeReaderSettings(input.defaultSettings);
    if (!isDefaultReaderSettings(normalizedDefault)) {
      return {
        settings: normalizedDefault,
        source: "default",
        hasSeriesPreset: false,
      };
    }
  }

  return {
    settings: cloneDefaultReaderSettings(),
    source: "system",
    hasSeriesPreset: false,
  };
}

export function formatReaderSettingsSummary(settings: ReaderSettings): string {
  const normalized = normalizeReaderSettings(settings);
  const directionLabel =
    normalized.readingDirection === "rtl" ? "右開き" : "左開き";
  const spreadLabel =
    normalized.spreadMode === "auto"
      ? "自動見開き"
      : normalized.spreadMode === "spread"
        ? "見開き"
        : "単ページ";
  const splitLabel = normalized.splitSpreadPages ? "半裁ON" : "半裁OFF";
  const cropLabel = normalized.autoCrop ? "余白カットON" : "余白カットOFF";
  const shaderLabel = isDefaultShaderParams(normalized.shader)
    ? "画質標準"
    : "画質調整あり";
  return `${directionLabel}・${spreadLabel}・${splitLabel}・${cropLabel}・${shaderLabel}`;
}

export function normalizeDefaultReaderSettingsBundle(
  raw: unknown,
): ReaderDefaultSettingsBundle {
  if (!isPlainObject(raw)) {
    return {
      settings: cloneDefaultReaderSettings(),
      input: normalizeReaderInputSettings(undefined),
    };
  }
  const rawSettings = hasOwn(raw, "settings") ? raw.settings : undefined;
  const rawInput = hasOwn(raw, "input") ? raw.input : undefined;
  return {
    settings: normalizeReaderSettings(rawSettings),
    input: normalizeReaderInputSettings(rawInput),
  };
}

export function serializeDefaultReaderSettingsV3(
  bundle: ReaderDefaultSettingsBundle,
): string {
  const normalized = normalizeDefaultReaderSettingsBundle(bundle);
  return JSON.stringify({
    version: 3,
    readingDirection: normalized.settings.readingDirection,
    spreadMode: normalized.settings.spreadMode,
    splitSpreadPages: normalized.settings.splitSpreadPages,
    autoCrop: normalized.settings.autoCrop,
    shader: normalized.settings.shader,
    input: normalized.input,
  });
}

export function parseStoredDefaultReaderSettingsBundleJson(
  raw: string | null,
): ReaderDefaultSettingsBundle | null {
  const parsed = parsePlainJsonObject(raw);
  if (parsed === null) {
    return null;
  }
  const settings = parseSettingsFromPlainRecord(parsed);
  if (settings === null) {
    return null;
  }
  if (hasOwn(parsed, "input") && !isPlainObject(parsed.input)) {
    return null;
  }
  return {
    settings,
    input: normalizeReaderInputSettings(
      hasOwn(parsed, "input") ? parsed.input : undefined,
    ),
  };
}
