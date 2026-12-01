import { describe, expect, it } from "vitest";
import {
  DEFAULT_WING_ICON_PRESET,
  DEFAULT_WING_THEME_PRESET,
  WING_DISPLAY_NAME_MAX_LENGTH,
  WING_ICON_PRESETS,
  WING_THEME_PRESETS,
  formatWingChipLabel,
  getWingIconPresetMeta,
  getWingThemePresetMeta,
  isWingIconPreset,
  isWingThemePreset,
  normalizeWingDisplayNameInput,
  resolveWingDisplayName,
} from "./wingTheme";

describe("wingTheme", () => {
  it("館アイコンプリセット6種と既定値・型ガード・メタ情報解決が仕様通りであること (AC-ST-12, AC-BS-22)", () => {
    expect(DEFAULT_WING_ICON_PRESET).toBe("manga");
    expect(WING_ICON_PRESETS.map((preset) => preset.id)).toEqual([
      "manga",
      "novel",
      "art",
      "archive",
      "hall",
      "star",
    ]);
    expect(WING_ICON_PRESETS.map((preset) => preset.emoji)).toEqual([
      "📚",
      "📖",
      "🎨",
      "🗂️",
      "🏛️",
      "✨",
    ]);
    expect(WING_ICON_PRESETS.map((preset) => preset.plateLabel)).toEqual([
      "COMICS WING",
      "NOVELS WING",
      "ARTWORKS WING",
      "ARCHIVE WING",
      "LIBRARY WING",
      "SPECIAL WING",
    ]);

    for (const preset of WING_ICON_PRESETS) {
      expect(preset.label.trim().length).toBeGreaterThan(0);
      expect(isWingIconPreset(preset.id)).toBe(true);
      expect(getWingIconPresetMeta(preset.id)).toEqual(preset);
    }

    expect(isWingIconPreset("unknown")).toBe(false);
    expect(isWingIconPreset("")).toBe(false);
    expect(isWingIconPreset(null)).toBe(false);
    expect(isWingIconPreset(undefined)).toBe(false);
    expect(isWingIconPreset(123)).toBe(false);
  });

  it("館照明カラープリセット5色と既定値・型ガード・CSSテーマ値解決が仕様通りであること (AC-ST-12, AC-BS-23)", () => {
    expect(DEFAULT_WING_THEME_PRESET).toBe("amber");
    expect(WING_THEME_PRESETS.map((preset) => preset.id)).toEqual([
      "amber",
      "emerald",
      "sapphire",
      "rose",
      "violet",
    ]);
    expect(WING_THEME_PRESETS.map((preset) => preset.accentColor)).toEqual([
      "#d9a05b",
      "#7cc49b",
      "#9bb8ff",
      "#e88b9c",
      "#c4a1ff",
    ]);

    for (const preset of WING_THEME_PRESETS) {
      expect(preset.label.trim().length).toBeGreaterThan(0);
      expect(preset.wingLight.length).toBeGreaterThan(0);
      expect(preset.gateGlow.length).toBeGreaterThan(0);
      expect(isWingThemePreset(preset.id)).toBe(true);
      expect(getWingThemePresetMeta(preset.id)).toEqual(preset);
    }

    expect(isWingThemePreset("gold")).toBe(false);
    expect(isWingThemePreset("")).toBe(false);
    expect(isWingThemePreset(null)).toBe(false);
    expect(isWingThemePreset(undefined)).toBe(false);
    expect(isWingThemePreset(42)).toBe(false);
  });

  it("normalizeWingDisplayNameInputがNFKC正規化・制御文字除去・前後トリム・空文字null変換・30文字境界検証を行うこと (AC-ST-12)", () => {
    expect(WING_DISPLAY_NAME_MAX_LENGTH).toBe(30);

    expect(normalizeWingDisplayNameInput(null)).toEqual({
      ok: true,
      value: null,
    });
    expect(normalizeWingDisplayNameInput(undefined)).toEqual({
      ok: true,
      value: null,
    });
    expect(normalizeWingDisplayNameInput("")).toEqual({
      ok: true,
      value: null,
    });
    expect(normalizeWingDisplayNameInput("   \t\n\u3000  ")).toEqual({
      ok: true,
      value: null,
    });
    expect(normalizeWingDisplayNameInput("\u0000\u001f\u007f\u009f")).toEqual({
      ok: true,
      value: null,
    });

    // 全角英数字 NFKC 正規化・制御文字除去・前後トリム
    expect(
      normalizeWingDisplayNameInput("  \u0007Ｍａｎｇａ\u001b館\u007f１  "),
    ).toEqual({
      ok: true,
      value: "Manga館1",
    });

    // 30文字ちょうどは有効
    const exactly30 = "あ".repeat(30);
    expect(normalizeWingDisplayNameInput(exactly30)).toEqual({
      ok: true,
      value: exactly30,
    });

    // 31文字はエラー
    const over30 = "あ".repeat(31);
    const result = normalizeWingDisplayNameInput(over30);
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toContain("30");
    }
  });

  it("resolveWingDisplayNameとformatWingChipLabelが表示名優先・null/空白フォールバック・アイコン付きラベル整形を行うこと (AC-BS-22, AC-BS-24)", () => {
    expect(
      resolveWingDisplayName({
        folderName: "Comics",
        displayName: "少年マンガ館",
      }),
    ).toBe("少年マンガ館");

    expect(
      resolveWingDisplayName({
        folderName: "Comics",
        displayName: "  少年マンガ館  ",
      }),
    ).toBe("少年マンガ館");

    expect(
      resolveWingDisplayName({
        folderName: "Comics",
        displayName: null,
      }),
    ).toBe("Comics");

    expect(
      resolveWingDisplayName({
        folderName: "Comics",
        displayName: "   ",
      }),
    ).toBe("Comics");

    expect(
      formatWingChipLabel({
        folderName: "Novels",
        displayName: "ライトノベル館",
        iconPreset: "novel",
      }),
    ).toBe("📖 ライトノベル館");

    expect(
      formatWingChipLabel({
        folderName: "Artbooks",
        displayName: null,
        iconPreset: "art",
      }),
    ).toBe("🎨 Artbooks");
  });
});
