import { DEFAULT_SHADER_CORRECTION_PARAMS } from "../../webgl/shaderParams";
import type { ReaderSettings } from "../../webgl/types";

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

export function normalizeReaderSettings(_raw: unknown): ReaderSettings {
  return {
    ...DEFAULT_READER_SETTINGS,
    shader: { ...DEFAULT_SHADER_CORRECTION_PARAMS },
  };
}

export function areReaderSettingsEqual(
  _a: ReaderSettings,
  _b: ReaderSettings,
): boolean {
  return false;
}

export function isDefaultReaderSettings(_settings: ReaderSettings): boolean {
  return false;
}

export function serializeReaderSettingsV2(_settings: ReaderSettings): string {
  return "{}";
}

export function parseStoredReaderSettingsJson(
  _raw: string | null,
): ReaderSettings | null {
  return null;
}

export function parseReaderPresetJson(
  _raw: string | null,
): ReaderSettings | null {
  return null;
}

export function resolveEffectiveReaderSettings(
  _input: ResolveEffectiveReaderSettingsInput,
): ResolvedReaderSettings {
  return {
    settings: {
      ...DEFAULT_READER_SETTINGS,
      shader: { ...DEFAULT_SHADER_CORRECTION_PARAMS },
    },
    source: "system",
    hasSeriesPreset: false,
  };
}

export function formatReaderSettingsSummary(_settings: ReaderSettings): string {
  return "";
}
