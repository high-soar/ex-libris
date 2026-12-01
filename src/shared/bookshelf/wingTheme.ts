export type WingIconPreset =
  "manga" | "novel" | "art" | "archive" | "hall" | "star";

export interface WingIconPresetMeta {
  readonly id: WingIconPreset;
  readonly emoji: string;
  readonly label: string;
  readonly plateLabel: string;
}

export type WingThemePreset =
  "amber" | "emerald" | "sapphire" | "rose" | "violet";

export interface WingThemePresetMeta {
  readonly id: WingThemePreset;
  readonly label: string;
  readonly accentColor: string;
  readonly wingLight: string;
  readonly gateGlow: string;
}

export type WingDisplayNameValidationResult =
  | { readonly ok: true; readonly value: string | null }
  | { readonly ok: false; readonly error: string };

export const DEFAULT_WING_ICON_PRESET: WingIconPreset = "manga";
export const DEFAULT_WING_THEME_PRESET: WingThemePreset = "amber";
export const WING_DISPLAY_NAME_MAX_LENGTH = 30;

export const WING_ICON_PRESETS: readonly WingIconPresetMeta[] = [];

export const WING_THEME_PRESETS: readonly WingThemePresetMeta[] = [];

export function isWingIconPreset(value: unknown): value is WingIconPreset {
  return value === "";
}

export function isWingThemePreset(value: unknown): value is WingThemePreset {
  return value === "";
}

export function getWingIconPresetMeta(
  preset: WingIconPreset,
): WingIconPresetMeta {
  return {
    id: preset,
    emoji: "",
    label: "",
    plateLabel: "",
  };
}

export function getWingThemePresetMeta(
  preset: WingThemePreset,
): WingThemePresetMeta {
  return {
    id: preset,
    label: "",
    accentColor: "",
    wingLight: "",
    gateGlow: "",
  };
}

export function normalizeWingDisplayNameInput(
  raw: string | null | undefined,
): WingDisplayNameValidationResult {
  void raw;
  return { ok: true, value: null };
}

export function resolveWingDisplayName(root: {
  readonly folderName: string;
  readonly displayName: string | null;
}): string {
  void root;
  return "";
}

export function formatWingChipLabel(root: {
  readonly folderName: string;
  readonly displayName: string | null;
  readonly iconPreset: WingIconPreset;
}): string {
  void root;
  return "";
}
