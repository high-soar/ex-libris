import { describe, expect, it } from "vitest";
import {
  DEFAULT_CUSTOM_TAP_GRID,
  DEFAULT_READER_INPUT_SETTINGS,
  TAP_ZONE_BOUNDARY_HIGH,
  TAP_ZONE_BOUNDARY_LOW,
  TAP_ZONE_CELL_ACTION_ORDER,
  areReaderInputSettingsEqual,
  areTapZoneGridsEqual,
  cycleTapZoneCellAction,
  ensureHudToggleInTapGrid,
  formatTapZoneCellLabel,
  formatTapZonePresetLabel,
  formatVolumeKeyPagingModeLabel,
  normalizeReaderInputSettings,
  normalizeTapZoneGrid,
  resolvePresetTapGrid,
  resolveTapZoneActionFromNormalizedPoint,
  resolveTapZoneCellIndex,
} from "./tapZone";
import type { TapZoneGrid } from "./types";

describe("tapZone", () => {
  it("既定定数および4プリセットの3×3グリッド解決が#266互換・右手/左手片手・カスタム仕様に一致すること (AC-RD-23, AC-RD-30)", () => {
    expect(TAP_ZONE_BOUNDARY_LOW).toBe(0.3);
    expect(TAP_ZONE_BOUNDARY_HIGH).toBe(0.7);
    expect(TAP_ZONE_CELL_ACTION_ORDER).toEqual([
      "next",
      "prev",
      "toggle-hud",
      "toggle-temp-spread",
      "next-volume",
      "prev-volume",
      "none",
    ]);
    expect(DEFAULT_CUSTOM_TAP_GRID).toEqual([
      "next",
      "toggle-hud",
      "prev",
      "next",
      "toggle-hud",
      "prev",
      "next",
      "toggle-temp-spread",
      "prev",
    ]);
    expect(DEFAULT_READER_INPUT_SETTINGS).toEqual({
      tapPreset: "standard",
      customTapGrid: DEFAULT_CUSTOM_TAP_GRID,
      volumeKeyPagingMode: "off",
    });

    // standard: rtl と ltr で左右反転
    expect(resolvePresetTapGrid("standard", "rtl")).toEqual([
      "next",
      "toggle-hud",
      "prev",
      "next",
      "toggle-hud",
      "prev",
      "next",
      "toggle-temp-spread",
      "prev",
    ]);
    expect(resolvePresetTapGrid("standard", "ltr")).toEqual([
      "prev",
      "toggle-hud",
      "next",
      "prev",
      "toggle-hud",
      "next",
      "prev",
      "toggle-temp-spread",
      "next",
    ]);

    // right-handed / left-handed: readingDirection に依存しない
    const expectedRightHanded: TapZoneGrid = [
      "prev",
      "toggle-temp-spread",
      "next",
      "prev",
      "toggle-hud",
      "next",
      "prev",
      "next",
      "next",
    ];
    expect(resolvePresetTapGrid("right-handed", "rtl")).toEqual(
      expectedRightHanded,
    );
    expect(resolvePresetTapGrid("right-handed", "ltr")).toEqual(
      expectedRightHanded,
    );

    const expectedLeftHanded: TapZoneGrid = [
      "next",
      "toggle-temp-spread",
      "prev",
      "next",
      "toggle-hud",
      "prev",
      "next",
      "next",
      "prev",
    ];
    expect(resolvePresetTapGrid("left-handed", "rtl")).toEqual(
      expectedLeftHanded,
    );
    expect(resolvePresetTapGrid("left-handed", "ltr")).toEqual(
      expectedLeftHanded,
    );

    // custom: 指定グリッド正規化（readingDirection 非依存、toggle-hud 不在時は index 4 補正）
    const customNoHud = [
      "none",
      "none",
      "none",
      "none",
      "none",
      "none",
      "none",
      "none",
      "none",
    ] as unknown as TapZoneGrid;
    const resolvedCustom = resolvePresetTapGrid("custom", "ltr", customNoHud);
    expect(resolvedCustom).toEqual([
      "none",
      "none",
      "none",
      "none",
      "toggle-hud",
      "none",
      "none",
      "none",
      "none",
    ]);
    expect(resolvedCustom).not.toBe(customNoHud);
    expect(resolvePresetTapGrid("custom", "rtl")).toEqual(
      DEFAULT_CUSTOM_TAP_GRID,
    );
  });

  it("ensureHudToggleInTapGrid・normalizeTapZoneGrid・normalizeReaderInputSettingsが不正入力・疎配列・プロトタイプ汚染を安全に正規化すること (AC-RD-30, AC-ST-16)", () => {
    // ensureHudToggleInTapGrid は入力配列を破壊せず複製で返す
    const noHud: TapZoneGrid = [
      "next",
      "prev",
      "none",
      "next",
      "prev",
      "none",
      "next",
      "toggle-temp-spread",
      "none",
    ];
    const ensured = ensureHudToggleInTapGrid(noHud);
    expect(ensured[4]).toBe("toggle-hud");
    expect(noHud[4]).toBe("prev");

    const hasHud: TapZoneGrid = [
      "toggle-hud",
      "none",
      "none",
      "none",
      "none",
      "none",
      "none",
      "none",
      "none",
    ];
    const kept = ensureHudToggleInTapGrid(hasHud);
    expect(kept).toEqual(hasHud);
    expect(kept).not.toBe(hasHud);

    // normalizeTapZoneGrid: 非配列・要素欠損・不正値・疎配列＋Array.prototype汚染
    expect(normalizeTapZoneGrid(null)).toEqual(DEFAULT_CUSTOM_TAP_GRID);
    expect(normalizeTapZoneGrid({ 0: "none" })).toEqual(
      DEFAULT_CUSTOM_TAP_GRID,
    );
    expect(normalizeTapZoneGrid(["prev", "invalid", "next"])).toEqual([
      "prev",
      "toggle-hud",
      "next",
      "next",
      "toggle-hud",
      "prev",
      "next",
      "toggle-temp-spread",
      "prev",
    ]);

    const arrayProto = Array.prototype as unknown as Record<number, unknown>;
    const hadIndex0 = Object.prototype.hasOwnProperty.call(arrayProto, 0);
    const prevIndex0 = arrayProto[0];
    try {
      arrayProto[0] = "none";
      const sparse = new Array<unknown>(9);
      sparse[4] = "prev";
      expect(normalizeTapZoneGrid(sparse)).toEqual([
        "next",
        "toggle-hud",
        "prev",
        "next",
        "prev",
        "prev",
        "next",
        "toggle-temp-spread",
        "prev",
      ]);
    } finally {
      if (hadIndex0) {
        arrayProto[0] = prevIndex0;
      } else {
        delete arrayProto[0];
      }
    }

    // normalizeReaderInputSettings: 非プレーン・部分欠落・各有効値・プロトタイプ汚染
    expect(normalizeReaderInputSettings(null)).toEqual(
      DEFAULT_READER_INPUT_SETTINGS,
    );
    expect(normalizeReaderInputSettings(["standard"])).toEqual(
      DEFAULT_READER_INPUT_SETTINGS,
    );
    expect(
      normalizeReaderInputSettings({
        tapPreset: "unknown",
        volumeKeyPagingMode: "unknown",
        customTapGrid: "invalid",
      }),
    ).toEqual(DEFAULT_READER_INPUT_SETTINGS);

    const polluted = JSON.parse(
      '{"__proto__":{"tapPreset":"left-handed","customTapGrid":["none","none","none","none","none","none","none","none","none"],"volumeKeyPagingMode":"inverted"},"tapPreset":"right-handed","volumeKeyPagingMode":"standard"}',
    ) as unknown;
    expect(normalizeReaderInputSettings(polluted)).toEqual({
      tapPreset: "right-handed",
      customTapGrid: DEFAULT_CUSTOM_TAP_GRID,
      volumeKeyPagingMode: "standard",
    });

    expect(
      normalizeReaderInputSettings({
        tapPreset: "left-handed",
        volumeKeyPagingMode: "inverted",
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
      }),
    ).toEqual({
      tapPreset: "left-handed",
      volumeKeyPagingMode: "inverted",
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
    });
  });

  it("areTapZoneGridsEqualとareReaderInputSettingsEqualが全フィールドを正確に比較すること", () => {
    const base = normalizeReaderInputSettings({
      tapPreset: "custom",
      volumeKeyPagingMode: "standard",
      customTapGrid: DEFAULT_CUSTOM_TAP_GRID,
    });
    const same = normalizeReaderInputSettings({
      tapPreset: "custom",
      volumeKeyPagingMode: "standard",
      customTapGrid: DEFAULT_CUSTOM_TAP_GRID,
    });
    expect(areTapZoneGridsEqual(base.customTapGrid, same.customTapGrid)).toBe(
      true,
    );
    expect(areReaderInputSettingsEqual(base, same)).toBe(true);

    const modifiedGrid: TapZoneGrid = [
      "none",
      "toggle-hud",
      "prev",
      "next",
      "toggle-hud",
      "prev",
      "next",
      "toggle-temp-spread",
      "prev",
    ];
    expect(areTapZoneGridsEqual(base.customTapGrid, modifiedGrid)).toBe(false);
    expect(
      areReaderInputSettingsEqual(base, {
        ...base,
        customTapGrid: modifiedGrid,
      }),
    ).toBe(false);
    expect(
      areReaderInputSettingsEqual(base, {
        ...base,
        tapPreset: "standard",
      }),
    ).toBe(false);
    expect(
      areReaderInputSettingsEqual(base, {
        ...base,
        volumeKeyPagingMode: "inverted",
      }),
    ).toBe(false);
  });

  it("cycleTapZoneCellActionが7種循環・HUD残り1セル保護ガード・範囲外インデックスガードを行うこと (AC-ST-16)", () => {
    // 循環: next -> prev -> toggle-hud -> toggle-temp-spread -> next-volume -> prev-volume -> none -> next
    // index 1 に toggle-hud が別にあるため index 0 を 7 回循環できる
    let grid: TapZoneGrid = [...DEFAULT_CUSTOM_TAP_GRID];
    const expectedSequence = [
      "prev",
      "toggle-hud",
      "toggle-temp-spread",
      "next-volume",
      "prev-volume",
      "none",
      "next",
    ] as const;
    for (const expectedAction of expectedSequence) {
      const result = cycleTapZoneCellAction(grid, 0);
      expect(result.blockedByHudGuard).toBe(false);
      expect(result.grid[0]).toBe(expectedAction);
      grid = result.grid;
    }

    // toggle-hud が 2 セル (index 1 と index 4) ある場合は index 4 を toggle-temp-spread へ変更可能
    const afterRemovingOneHud = cycleTapZoneCellAction(grid, 4);
    expect(afterRemovingOneHud.blockedByHudGuard).toBe(false);
    expect(afterRemovingOneHud.grid[4]).toBe("toggle-temp-spread");

    // toggle-hud が残り 1 セル (index 1) になると変更がブロックされる
    const blocked = cycleTapZoneCellAction(afterRemovingOneHud.grid, 1);
    expect(blocked.blockedByHudGuard).toBe(true);
    expect(blocked.grid).toEqual(afterRemovingOneHud.grid);
    expect(blocked.grid[1]).toBe("toggle-hud");

    // 範囲外・非整数・非有限インデックスは安全に元の正規化グリッドを返す
    expect(cycleTapZoneCellAction(grid, -1)).toEqual({
      grid,
      blockedByHudGuard: false,
    });
    expect(cycleTapZoneCellAction(grid, 9)).toEqual({
      grid,
      blockedByHudGuard: false,
    });
    expect(cycleTapZoneCellAction(grid, 1.5)).toEqual({
      grid,
      blockedByHudGuard: false,
    });
    expect(cycleTapZoneCellAction(grid, Number.NaN)).toEqual({
      grid,
      blockedByHudGuard: false,
    });
  });

  it("resolveTapZoneCellIndexとresolveTapZoneActionFromNormalizedPointが境界座標・非有限値・見開きフォールバックを正しく処理すること (AC-RD-23, AC-RD-30)", () => {
    // 境界値テスト (x < 0.3 / 0.3..0.7 / > 0.7, y < 0.3 / 0.3..0.7 / > 0.7)
    expect(resolveTapZoneCellIndex(0, 0)).toBe(0);
    expect(resolveTapZoneCellIndex(0.29, 0.29)).toBe(0);
    expect(resolveTapZoneCellIndex(0.3, 0.29)).toBe(1);
    expect(resolveTapZoneCellIndex(0.7, 0.29)).toBe(1);
    expect(resolveTapZoneCellIndex(0.71, 0.29)).toBe(2);

    expect(resolveTapZoneCellIndex(0.29, 0.3)).toBe(3);
    expect(resolveTapZoneCellIndex(0.3, 0.3)).toBe(4);
    expect(resolveTapZoneCellIndex(0.5, 0.5)).toBe(4);
    expect(resolveTapZoneCellIndex(0.7, 0.7)).toBe(4);
    expect(resolveTapZoneCellIndex(0.71, 0.7)).toBe(5);

    expect(resolveTapZoneCellIndex(0.29, 0.71)).toBe(6);
    expect(resolveTapZoneCellIndex(0.3, 0.71)).toBe(7);
    expect(resolveTapZoneCellIndex(0.7, 0.71)).toBe(7);
    expect(resolveTapZoneCellIndex(0.71, 0.71)).toBe(8);

    // 非有限値は中央セル 4
    expect(resolveTapZoneCellIndex(Number.NaN, 0.5)).toBe(4);
    expect(resolveTapZoneCellIndex(0.1, Number.POSITIVE_INFINITY)).toBe(4);

    // standard プリセットでの解決 (#266 互換)
    expect(
      resolveTapZoneActionFromNormalizedPoint(0.2, 0.5, {
        readingDirection: "rtl",
        effectiveSpreadMode: "single",
        input: DEFAULT_READER_INPUT_SETTINGS,
      }),
    ).toBe("next");
    expect(
      resolveTapZoneActionFromNormalizedPoint(0.2, 0.5, {
        readingDirection: "ltr",
        effectiveSpreadMode: "single",
        input: DEFAULT_READER_INPUT_SETTINGS,
      }),
    ).toBe("prev");
    expect(
      resolveTapZoneActionFromNormalizedPoint(0.5, 0.85, {
        readingDirection: "rtl",
        effectiveSpreadMode: "single",
        input: DEFAULT_READER_INPUT_SETTINGS,
      }),
    ).toBe("toggle-temp-spread");
    // 見開き時は toggle-temp-spread -> toggle-hud フォールバック
    expect(
      resolveTapZoneActionFromNormalizedPoint(0.5, 0.85, {
        readingDirection: "rtl",
        effectiveSpreadMode: "spread",
        input: DEFAULT_READER_INPUT_SETTINGS,
      }),
    ).toBe("toggle-hud");

    // right-handed / custom(none + temp-spread)
    expect(
      resolveTapZoneActionFromNormalizedPoint(0.5, 0.1, {
        readingDirection: "ltr",
        effectiveSpreadMode: "single",
        input: {
          ...DEFAULT_READER_INPUT_SETTINGS,
          tapPreset: "right-handed",
        },
      }),
    ).toBe("toggle-temp-spread");
    expect(
      resolveTapZoneActionFromNormalizedPoint(0.5, 0.1, {
        readingDirection: "ltr",
        effectiveSpreadMode: "spread",
        input: {
          ...DEFAULT_READER_INPUT_SETTINGS,
          tapPreset: "right-handed",
        },
      }),
    ).toBe("toggle-hud");

    expect(
      resolveTapZoneActionFromNormalizedPoint(0.1, 0.1, {
        readingDirection: "rtl",
        effectiveSpreadMode: "single",
        input: {
          tapPreset: "custom",
          customTapGrid: [
            "none",
            "toggle-hud",
            "prev",
            "next",
            "toggle-hud",
            "prev",
            "next",
            "toggle-temp-spread",
            "prev",
          ],
          volumeKeyPagingMode: "off",
        },
      }),
    ).toBe("none");

    expect(
      normalizeTapZoneGrid([
        "next-volume",
        "toggle-hud",
        "prev-volume",
        "next",
        "toggle-hud",
        "prev",
        "next",
        "toggle-temp-spread",
        "none",
      ]),
    ).toEqual([
      "next-volume",
      "toggle-hud",
      "prev-volume",
      "next",
      "toggle-hud",
      "prev",
      "next",
      "toggle-temp-spread",
      "none",
    ]);

    expect(
      resolveTapZoneActionFromNormalizedPoint(0.1, 0.1, {
        readingDirection: "rtl",
        effectiveSpreadMode: "spread",
        input: {
          tapPreset: "custom",
          customTapGrid: [
            "next-volume",
            "toggle-hud",
            "prev-volume",
            "next",
            "toggle-hud",
            "prev",
            "next",
            "toggle-temp-spread",
            "none",
          ],
          volumeKeyPagingMode: "off",
        },
      }),
    ).toBe("next-volume");

    expect(
      resolveTapZoneActionFromNormalizedPoint(0.9, 0.1, {
        readingDirection: "ltr",
        effectiveSpreadMode: "spread",
        input: {
          tapPreset: "custom",
          customTapGrid: [
            "next-volume",
            "toggle-hud",
            "prev-volume",
            "next",
            "toggle-hud",
            "prev",
            "next",
            "toggle-temp-spread",
            "none",
          ],
          volumeKeyPagingMode: "off",
        },
      }),
    ).toBe("prev-volume");
  });

  it("日本語ラベル整形関数群が期待通りの表示ラベルを返すこと", () => {
    expect(formatTapZoneCellLabel("next")).toBe("次へ");
    expect(formatTapZoneCellLabel("prev")).toBe("前へ");
    expect(formatTapZoneCellLabel("toggle-hud")).toBe("HUD開閉");
    expect(formatTapZoneCellLabel("toggle-temp-spread")).toBe("一時見開き");
    expect(formatTapZoneCellLabel("next-volume")).toBe("次の巻");
    expect(formatTapZoneCellLabel("prev-volume")).toBe("前の巻");
    expect(formatTapZoneCellLabel("none")).toBe("無操作");

    expect(formatTapZonePresetLabel("standard")).toBe("標準");
    expect(formatTapZonePresetLabel("right-handed")).toBe("右手片手");
    expect(formatTapZonePresetLabel("left-handed")).toBe("左手片手");
    expect(formatTapZonePresetLabel("custom")).toBe("カスタム");

    expect(formatVolumeKeyPagingModeLabel("off")).toBe("OFF");
    expect(formatVolumeKeyPagingModeLabel("standard")).toBe(
      "標準（音量-で次 / 音量+で前）",
    );
    expect(formatVolumeKeyPagingModeLabel("inverted")).toBe(
      "反転（音量+で次 / 音量-で前）",
    );
  });
});
