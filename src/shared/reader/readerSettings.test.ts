import { describe, expect, it } from "vitest";
import { DEFAULT_SHADER_CORRECTION_PARAMS } from "../../webgl/shaderParams";
import type { ReaderSettings } from "../../webgl/types";
import {
  DEFAULT_READER_SETTINGS,
  areReaderSettingsEqual,
  formatReaderSettingsSummary,
  isDefaultReaderSettings,
  normalizeDefaultReaderSettingsBundle,
  normalizeReaderSettings,
  parseReaderPresetJson,
  parseStoredDefaultReaderSettingsBundleJson,
  parseStoredReaderSettingsJson,
  resolveEffectiveReaderSettings,
  serializeDefaultReaderSettingsV3,
  serializeReaderSettingsV2,
} from "./readerSettings";
import {
  DEFAULT_CUSTOM_TAP_GRID,
  DEFAULT_READER_INPUT_SETTINGS,
} from "./tapZone";
import type { ReaderDefaultSettingsBundle } from "./types";

describe("readerSettings", () => {
  it("DEFAULT_READER_SETTINGS と normalizeReaderSettings が部分欠落・不正値・プロトタイプ汚染を安全に正規化すること", () => {
    expect(DEFAULT_READER_SETTINGS).toEqual({
      readingDirection: "rtl",
      spreadMode: "auto",
      splitSpreadPages: false,
      autoCrop: false,
      shader: DEFAULT_SHADER_CORRECTION_PARAMS,
    });

    expect(normalizeReaderSettings(null)).toEqual(DEFAULT_READER_SETTINGS);
    expect(normalizeReaderSettings(123)).toEqual(DEFAULT_READER_SETTINGS);
    expect(normalizeReaderSettings(["ltr"])).toEqual(DEFAULT_READER_SETTINGS);

    expect(
      normalizeReaderSettings({
        readingDirection: "ltr",
        spreadMode: "single",
        splitSpreadPages: true,
        autoCrop: true,
        shader: {
          sharpness: 0.454,
          whitePoint: 0.5,
          blackPoint: 0.9,
          gamma: 1.25,
        },
      }),
    ).toEqual({
      readingDirection: "ltr",
      spreadMode: "single",
      splitSpreadPages: true,
      autoCrop: true,
      shader: {
        sharpness: 0.45,
        whitePoint: 0.8,
        blackPoint: 0.25,
        gamma: 1.25,
      },
    });

    expect(
      normalizeReaderSettings({
        readingDirection: "invalid",
        spreadMode: "invalid",
        splitSpreadPages: "yes",
        autoCrop: 1,
        shader: "invalid",
      }),
    ).toEqual(DEFAULT_READER_SETTINGS);

    const polluted = JSON.parse(
      '{"__proto__":{"readingDirection":"ltr","autoCrop":true,"shader":{"sharpness":0.8}},"spreadMode":"spread"}',
    ) as unknown;
    expect(normalizeReaderSettings(polluted)).toEqual({
      ...DEFAULT_READER_SETTINGS,
      spreadMode: "spread",
    });
  });

  it("areReaderSettingsEqual と isDefaultReaderSettings が5項目を正確に比較判定すること", () => {
    const base = {
      ...DEFAULT_READER_SETTINGS,
      shader: { ...DEFAULT_SHADER_CORRECTION_PARAMS },
    };
    expect(areReaderSettingsEqual(base, DEFAULT_READER_SETTINGS)).toBe(true);
    expect(
      areReaderSettingsEqual(base, { ...base, readingDirection: "ltr" }),
    ).toBe(false);
    expect(
      areReaderSettingsEqual(base, { ...base, spreadMode: "single" }),
    ).toBe(false);
    expect(
      areReaderSettingsEqual(base, { ...base, splitSpreadPages: true }),
    ).toBe(false);
    expect(areReaderSettingsEqual(base, { ...base, autoCrop: true })).toBe(
      false,
    );
    expect(
      areReaderSettingsEqual(base, {
        ...base,
        shader: { ...DEFAULT_SHADER_CORRECTION_PARAMS, gamma: 0.9 },
      }),
    ).toBe(false);

    expect(isDefaultReaderSettings(base)).toBe(true);
    expect(
      isDefaultReaderSettings({
        ...base,
        shader: { ...DEFAULT_SHADER_CORRECTION_PARAMS, whitePoint: 1.5 },
      }),
    ).toBe(true);
    expect(isDefaultReaderSettings({ ...base, autoCrop: true })).toBe(false);
  });

  it("serializeReaderSettingsV2 / parseStoredReaderSettingsJson / parseReaderPresetJson がv2・v1互換および破損nullフォールバックを正しく扱うこと", () => {
    const custom: ReaderSettings = {
      readingDirection: "ltr",
      spreadMode: "single",
      splitSpreadPages: true,
      autoCrop: true,
      shader: {
        sharpness: 0.25,
        whitePoint: 0.95,
        blackPoint: 0.04,
        gamma: 0.9,
      },
    };

    const jsonV2 = serializeReaderSettingsV2({
      ...custom,
      shader: { ...custom.shader, whitePoint: 0.954 },
    });
    expect(JSON.parse(jsonV2)).toEqual({
      version: 2,
      ...custom,
    });
    expect(parseStoredReaderSettingsJson(jsonV2)).toEqual(custom);
    expect(parseReaderPresetJson(jsonV2)).toEqual(custom);

    // v1 後方互換（shader のみ保持し他4項目をシステム初期値補完）
    const jsonV1 = JSON.stringify({
      version: 1,
      shader: { sharpness: 0.3, whitePoint: 0.7, gamma: "bad" },
    });
    expect(parseStoredReaderSettingsJson(jsonV1)).toEqual({
      readingDirection: "rtl",
      spreadMode: "auto",
      splitSpreadPages: false,
      autoCrop: false,
      shader: {
        sharpness: 0.3,
        whitePoint: 0.8,
        blackPoint: 0,
        gamma: 1,
      },
    });
    expect(parseReaderPresetJson(jsonV1)).toEqual({
      readingDirection: "rtl",
      spreadMode: "auto",
      splitSpreadPages: false,
      autoCrop: false,
      shader: {
        sharpness: 0.3,
        whitePoint: 0.8,
        blackPoint: 0,
        gamma: 1,
      },
    });

    // 自前 shader なし（レガシーフラット配置 + __proto__ 保護）
    expect(
      parseStoredReaderSettingsJson(
        '{"__proto__":{"shader":{"sharpness":0.9}},"whitePoint":0.92,"blackPoint":0.08}',
      ),
    ).toEqual({
      ...DEFAULT_READER_SETTINGS,
      shader: {
        sharpness: 0,
        whitePoint: 0.92,
        blackPoint: 0.08,
        gamma: 1,
      },
    });

    // 部分欠落 v2（shader 欠落時も初期 shader 補完）
    expect(
      parseReaderPresetJson(
        JSON.stringify({ version: 2, readingDirection: "ltr" }),
      ),
    ).toEqual({
      ...DEFAULT_READER_SETTINGS,
      readingDirection: "ltr",
    });

    // 破損入力はすべて null
    const invalidPayloads = [
      null,
      "",
      "{broken-json",
      "null",
      "123",
      '"str"',
      "true",
      "[1,2,3]",
      JSON.stringify({ version: 2, shader: null }),
      JSON.stringify({ version: 2, shader: [] }),
      JSON.stringify({ version: 2, shader: "bad" }),
      JSON.stringify({ version: 1, shader: 42 }),
    ];
    for (const payload of invalidPayloads) {
      expect(parseStoredReaderSettingsJson(payload)).toBeNull();
      expect(parseReaderPresetJson(payload)).toBeNull();
    }
  });

  it("resolveEffectiveReaderSettings が series > default > system の3段階解決を行い、ローカル時は作品プリセットを無視すること (AC-RD-25)", () => {
    const seriesPreset: ReaderSettings = {
      readingDirection: "ltr",
      spreadMode: "spread",
      splitSpreadPages: false,
      autoCrop: true,
      shader: { sharpness: 0.2, whitePoint: 1, blackPoint: 0, gamma: 1 },
    };
    const defaultSettings: ReaderSettings = {
      readingDirection: "rtl",
      spreadMode: "single",
      splitSpreadPages: true,
      autoCrop: false,
      shader: { ...DEFAULT_SHADER_CORRECTION_PARAMS },
    };

    // 1. Drive巻で作品プリセットあり -> series 優先（JSON / オブジェクト双方）
    expect(
      resolveEffectiveReaderSettings({
        isLocal: false,
        seriesPresetJson: serializeReaderSettingsV2(seriesPreset),
        defaultSettings,
      }),
    ).toEqual({
      settings: seriesPreset,
      source: "series",
      hasSeriesPreset: true,
    });
    expect(
      resolveEffectiveReaderSettings({
        seriesPreset: DEFAULT_READER_SETTINGS,
        defaultSettings,
      }),
    ).toEqual({
      settings: DEFAULT_READER_SETTINGS,
      source: "series",
      hasSeriesPreset: true,
    });

    // 2. ローカル時は作品プリセットを無視し default > system
    expect(
      resolveEffectiveReaderSettings({
        isLocal: true,
        seriesPresetJson: serializeReaderSettingsV2(seriesPreset),
        seriesPreset,
        defaultSettings,
      }),
    ).toEqual({
      settings: defaultSettings,
      source: "default",
      hasSeriesPreset: false,
    });
    expect(
      resolveEffectiveReaderSettings({
        isLocal: true,
        seriesPresetJson: serializeReaderSettingsV2(seriesPreset),
        defaultSettings: DEFAULT_READER_SETTINGS,
      }),
    ).toEqual({
      settings: DEFAULT_READER_SETTINGS,
      source: "system",
      hasSeriesPreset: false,
    });

    // 3. 作品プリセット破損 / null -> default > system
    expect(
      resolveEffectiveReaderSettings({
        seriesPresetJson: "{corrupt",
        defaultSettings,
      }),
    ).toEqual({
      settings: defaultSettings,
      source: "default",
      hasSeriesPreset: false,
    });
    expect(
      resolveEffectiveReaderSettings({
        seriesPresetJson: null,
        defaultSettings: null,
      }),
    ).toEqual({
      settings: DEFAULT_READER_SETTINGS,
      source: "system",
      hasSeriesPreset: false,
    });
  });

  it("formatReaderSettingsSummary が5項目を設定値に応じた要約文字列へ整形すること (AC-SD-21)", () => {
    expect(
      formatReaderSettingsSummary({
        readingDirection: "ltr",
        spreadMode: "single",
        splitSpreadPages: true,
        autoCrop: true,
        shader: {
          sharpness: 0.25,
          whitePoint: 1,
          blackPoint: 0,
          gamma: 1,
        },
      }),
    ).toBe("左開き・単ページ・半裁ON・余白カットON・画質調整あり");

    expect(formatReaderSettingsSummary(DEFAULT_READER_SETTINGS)).toBe(
      "右開き・自動見開き・半裁OFF・余白カットOFF・画質標準",
    );

    expect(
      formatReaderSettingsSummary({
        ...DEFAULT_READER_SETTINGS,
        spreadMode: "spread",
      }),
    ).toBe("右開き・見開き・半裁OFF・余白カットOFF・画質標準");
  });

  it("normalizeDefaultReaderSettingsBundle / serializeDefaultReaderSettingsV3 / parseStoredDefaultReaderSettingsBundleJson がv1/v2/v3互換・HUD強制クランプ・破損null保護を満たすこと (AC-RD-30, AC-ST-16)", () => {
    // normalizeDefaultReaderSettingsBundle: 非プレーン・欠損・プロトタイプ汚染・HUDガード
    expect(normalizeDefaultReaderSettingsBundle(null)).toEqual({
      settings: DEFAULT_READER_SETTINGS,
      input: DEFAULT_READER_INPUT_SETTINGS,
    });
    expect(normalizeDefaultReaderSettingsBundle(["bad"])).toEqual({
      settings: DEFAULT_READER_SETTINGS,
      input: DEFAULT_READER_INPUT_SETTINGS,
    });

    const pollutedBundle = JSON.parse(
      '{"__proto__":{"settings":{"readingDirection":"ltr"},"input":{"tapPreset":"left-handed"}}}',
    ) as unknown;
    expect(normalizeDefaultReaderSettingsBundle(pollutedBundle)).toEqual({
      settings: DEFAULT_READER_SETTINGS,
      input: DEFAULT_READER_INPUT_SETTINGS,
    });

    const customBundle: ReaderDefaultSettingsBundle = {
      settings: {
        readingDirection: "ltr",
        spreadMode: "single",
        splitSpreadPages: true,
        autoCrop: true,
        shader: {
          sharpness: 0.354,
          whitePoint: 0.94,
          blackPoint: 0.03,
          gamma: 0.85,
        },
      },
      input: {
        tapPreset: "custom",
        customTapGrid: [
          "none",
          "none",
          "none",
          "none",
          "none",
          "none",
          "none",
          "none",
          "none",
        ],
        volumeKeyPagingMode: "inverted",
      },
    };
    const serializedV3 = serializeDefaultReaderSettingsV3(customBundle);
    const parsedRawV3 = JSON.parse(serializedV3) as Record<string, unknown>;
    expect(parsedRawV3).toEqual({
      version: 3,
      readingDirection: "ltr",
      spreadMode: "single",
      splitSpreadPages: true,
      autoCrop: true,
      shader: {
        sharpness: 0.35,
        whitePoint: 0.94,
        blackPoint: 0.03,
        gamma: 0.85,
      },
      input: {
        tapPreset: "custom",
        customTapGrid: [
          "none",
          "none",
          "none",
          "none",
          "toggle-hud",
          "none",
          "none",
          "none",
          "none",
        ],
        volumeKeyPagingMode: "inverted",
      },
    });
    expect(parseStoredDefaultReaderSettingsBundleJson(serializedV3)).toEqual({
      settings: {
        readingDirection: "ltr",
        spreadMode: "single",
        splitSpreadPages: true,
        autoCrop: true,
        shader: {
          sharpness: 0.35,
          whitePoint: 0.94,
          blackPoint: 0.03,
          gamma: 0.85,
        },
      },
      input: {
        tapPreset: "custom",
        customTapGrid: [
          "none",
          "none",
          "none",
          "none",
          "toggle-hud",
          "none",
          "none",
          "none",
          "none",
        ],
        volumeKeyPagingMode: "inverted",
      },
    });

    // v1 / v2 後方互換（input 未記載時は DEFAULT_READER_INPUT_SETTINGS を透過補完）
    expect(
      parseStoredDefaultReaderSettingsBundleJson(
        JSON.stringify({
          version: 1,
          shader: { sharpness: 0.2, whitePoint: 0.95, blackPoint: 0, gamma: 1 },
        }),
      ),
    ).toEqual({
      settings: {
        ...DEFAULT_READER_SETTINGS,
        shader: { sharpness: 0.2, whitePoint: 0.95, blackPoint: 0, gamma: 1 },
      },
      input: DEFAULT_READER_INPUT_SETTINGS,
    });

    expect(
      parseStoredDefaultReaderSettingsBundleJson(
        serializeReaderSettingsV2({
          ...DEFAULT_READER_SETTINGS,
          readingDirection: "ltr",
          autoCrop: true,
        }),
      ),
    ).toEqual({
      settings: {
        ...DEFAULT_READER_SETTINGS,
        readingDirection: "ltr",
        autoCrop: true,
      },
      input: DEFAULT_READER_INPUT_SETTINGS,
    });

    // v3 で __proto__ 上の shader / input を無視し、正当な自前フィールドのみ補完
    expect(
      parseStoredDefaultReaderSettingsBundleJson(
        '{"__proto__":{"shader":{"sharpness":0.9},"input":{"tapPreset":"left-handed"}},"version":3,"whitePoint":0.91}',
      ),
    ).toEqual({
      settings: {
        ...DEFAULT_READER_SETTINGS,
        shader: {
          sharpness: 0,
          whitePoint: 0.91,
          blackPoint: 0,
          gamma: 1,
        },
      },
      input: {
        ...DEFAULT_READER_INPUT_SETTINGS,
        customTapGrid: DEFAULT_CUSTOM_TAP_GRID,
      },
    });

    // JSON 失敗・非プレーン・自前 shader / input 非プレーン時は null
    const invalidBundlePayloads = [
      null,
      "",
      "{broken",
      "null",
      "123",
      "[]",
      JSON.stringify({ version: 3, shader: null, input: {} }),
      JSON.stringify({ version: 3, shader: [], input: {} }),
      JSON.stringify({ version: 3, shader: {}, input: null }),
      JSON.stringify({ version: 3, shader: {}, input: [] }),
      JSON.stringify({ version: 3, shader: {}, input: "bad" }),
      JSON.stringify({ version: 3, shader: {}, input: 42 }),
    ];
    for (const payload of invalidBundlePayloads) {
      expect(parseStoredDefaultReaderSettingsBundleJson(payload)).toBeNull();
    }
  });
});
