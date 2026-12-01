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

export const WING_ICON_PRESETS: readonly WingIconPresetMeta[] = [
  {
    id: "manga",
    emoji: "📚",
    label: "マンガ",
    plateLabel: "COMICS WING",
  },
  {
    id: "novel",
    emoji: "📖",
    label: "ノベル",
    plateLabel: "NOVELS WING",
  },
  {
    id: "art",
    emoji: "🎨",
    label: "画集・CG",
    plateLabel: "ARTWORKS WING",
  },
  {
    id: "archive",
    emoji: "🗂️",
    label: "資料・書庫",
    plateLabel: "ARCHIVE WING",
  },
  {
    id: "hall",
    emoji: "🏛️",
    label: "本館",
    plateLabel: "LIBRARY WING",
  },
  {
    id: "star",
    emoji: "✨",
    label: "特設・お気に入り",
    plateLabel: "SPECIAL WING",
  },
];

const WING_ICON_PRESET_MAP: Readonly<
  Record<WingIconPreset, WingIconPresetMeta>
> = {
  manga: WING_ICON_PRESETS[0]!,
  novel: WING_ICON_PRESETS[1]!,
  art: WING_ICON_PRESETS[2]!,
  archive: WING_ICON_PRESETS[3]!,
  hall: WING_ICON_PRESETS[4]!,
  star: WING_ICON_PRESETS[5]!,
};

export const WING_THEME_PRESETS: readonly WingThemePresetMeta[] = [
  {
    id: "amber",
    label: "アンバー",
    accentColor: "#d9a05b",
    wingLight: "rgba(217, 160, 91, 0.16)",
    gateGlow: "rgba(217, 160, 91, 0.28)",
  },
  {
    id: "emerald",
    label: "エメラルド",
    accentColor: "#7cc49b",
    wingLight: "rgba(124, 196, 155, 0.16)",
    gateGlow: "rgba(124, 196, 155, 0.28)",
  },
  {
    id: "sapphire",
    label: "サファイア",
    accentColor: "#9bb8ff",
    wingLight: "rgba(155, 184, 255, 0.16)",
    gateGlow: "rgba(155, 184, 255, 0.28)",
  },
  {
    id: "rose",
    label: "ローズ",
    accentColor: "#e88b9c",
    wingLight: "rgba(232, 139, 156, 0.16)",
    gateGlow: "rgba(232, 139, 156, 0.28)",
  },
  {
    id: "violet",
    label: "バイオレット",
    accentColor: "#c4a1ff",
    wingLight: "rgba(196, 161, 255, 0.16)",
    gateGlow: "rgba(196, 161, 255, 0.28)",
  },
];

const WING_THEME_PRESET_MAP: Readonly<
  Record<WingThemePreset, WingThemePresetMeta>
> = {
  amber: WING_THEME_PRESETS[0]!,
  emerald: WING_THEME_PRESETS[1]!,
  sapphire: WING_THEME_PRESETS[2]!,
  rose: WING_THEME_PRESETS[3]!,
  violet: WING_THEME_PRESETS[4]!,
};

export function isWingIconPreset(value: unknown): value is WingIconPreset {
  return (
    typeof value === "string" &&
    Object.prototype.hasOwnProperty.call(WING_ICON_PRESET_MAP, value)
  );
}

export function isWingThemePreset(value: unknown): value is WingThemePreset {
  return (
    typeof value === "string" &&
    Object.prototype.hasOwnProperty.call(WING_THEME_PRESET_MAP, value)
  );
}

export function getWingIconPresetMeta(
  preset: WingIconPreset,
): WingIconPresetMeta {
  return WING_ICON_PRESET_MAP[preset];
}

export function getWingThemePresetMeta(
  preset: WingThemePreset,
): WingThemePresetMeta {
  return WING_THEME_PRESET_MAP[preset];
}

function stripControlCharacters(input: string): string {
  let result = "";
  for (let index = 0; index < input.length; index += 1) {
    const code = input.charCodeAt(index);
    if (code <= 0x1f || (code >= 0x7f && code <= 0x9f)) {
      continue;
    }
    result += input[index];
  }
  return result;
}

export function normalizeWingDisplayNameInput(
  raw: string | null | undefined,
): WingDisplayNameValidationResult {
  if (raw === null || raw === undefined) {
    return { ok: true, value: null };
  }
  const normalized = stripControlCharacters(raw.normalize("NFKC")).trim();
  if (normalized.length === 0) {
    return { ok: true, value: null };
  }
  if (normalized.length > WING_DISPLAY_NAME_MAX_LENGTH) {
    return {
      ok: false,
      error: `館表示名は${WING_DISPLAY_NAME_MAX_LENGTH}文字以内で入力してください。`,
    };
  }
  return { ok: true, value: normalized };
}

export function resolveWingDisplayName(root: {
  readonly folderName: string;
  readonly displayName: string | null;
}): string {
  if (root.displayName !== null) {
    const trimmed = root.displayName.trim();
    if (trimmed.length > 0) {
      return trimmed;
    }
  }
  return root.folderName;
}

export function formatWingChipLabel(root: {
  readonly folderName: string;
  readonly displayName: string | null;
  readonly iconPreset: WingIconPreset;
}): string {
  return `${getWingIconPresetMeta(root.iconPreset).emoji} ${resolveWingDisplayName(root)}`;
}
