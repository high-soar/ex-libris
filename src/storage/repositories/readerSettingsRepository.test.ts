import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { diagnosticLogger } from "../../diagnostics/diagnosticLogger";
import type { DiagnosticLogger } from "../../diagnostics/types";
import {
  DEFAULT_READER_SETTINGS,
  serializeDefaultReaderSettingsV3,
  serializeReaderSettingsV2,
} from "../../shared/reader/readerSettings";
import {
  DEFAULT_CUSTOM_TAP_GRID,
  DEFAULT_READER_INPUT_SETTINGS,
} from "../../shared/reader/tapZone";
import type { ReaderInputSettings } from "../../shared/reader/types";
import { DEFAULT_SHADER_CORRECTION_PARAMS } from "../../webgl/shaderParams";
import type { ReaderSettings } from "../../webgl/types";
import { db, resetTestDb } from "../db";
import {
  DEFAULT_READER_SETTINGS_META_KEY,
  DexieReaderSettingsRepository,
} from "./readerSettingsRepository";

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function createMockLogger(): DiagnosticLogger {
  return {
    log: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    getEntries: vi.fn(() => []),
    clear: vi.fn(),
    formatReport: vi.fn(() => ""),
  };
}

describe("DexieReaderSettingsRepository", () => {
  beforeEach(async () => {
    diagnosticLogger.clear();
    await resetTestDb();
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    diagnosticLogger.clear();
    await resetTestDb();
  });

  it("未保存時は初期デフォルト値を返し、saveShaderDefaultsでv3形式正規化保存・4項目およびinput維持・再取得できること (AC-RD-13, AC-ST-16)", async () => {
    expect(DEFAULT_READER_SETTINGS_META_KEY).toBe("defaultReaderSettingsJson");
    const repo = new DexieReaderSettingsRepository();

    const initial = await repo.getShaderDefaults();
    expect(initial).toEqual(DEFAULT_SHADER_CORRECTION_PARAMS);
    expect(initial).not.toBe(DEFAULT_SHADER_CORRECTION_PARAMS);

    const saved = await repo.saveShaderDefaults({
      sharpness: 0.454,
      whitePoint: 1.2,
      blackPoint: -0.1,
      gamma: 0.85,
    });
    expect(saved).toEqual({
      sharpness: 0.45,
      whitePoint: 1,
      blackPoint: 0,
      gamma: 0.85,
    });

    const rawRecord = await db.syncMeta.get(DEFAULT_READER_SETTINGS_META_KEY);
    expect(rawRecord).toEqual({
      key: DEFAULT_READER_SETTINGS_META_KEY,
      value: JSON.stringify({
        version: 3,
        readingDirection: "rtl",
        spreadMode: "auto",
        splitSpreadPages: false,
        autoCrop: false,
        shader: {
          sharpness: 0.45,
          whitePoint: 1,
          blackPoint: 0,
          gamma: 0.85,
        },
        input: DEFAULT_READER_INPUT_SETTINGS,
      }),
    });

    expect(await repo.getShaderDefaults()).toEqual({
      sharpness: 0.45,
      whitePoint: 1,
      blackPoint: 0,
      gamma: 0.85,
    });

    // 5項目＋input保存済みの状態で saveShaderDefaults を呼んでも他4項目と input が維持されること
    const customInput: ReaderInputSettings = {
      tapPreset: "right-handed",
      customTapGrid: DEFAULT_CUSTOM_TAP_GRID,
      volumeKeyPagingMode: "standard",
    };
    await repo.saveDefaultSettingsBundle({
      settings: {
        readingDirection: "ltr",
        spreadMode: "single",
        splitSpreadPages: true,
        autoCrop: true,
        shader: { ...DEFAULT_SHADER_CORRECTION_PARAMS },
      },
      input: customInput,
    });
    await repo.saveShaderDefaults({
      sharpness: 0.3,
      whitePoint: 0.9,
      blackPoint: 0.05,
      gamma: 1.1,
    });
    expect(await repo.getDefaultSettingsBundle()).toEqual({
      settings: {
        readingDirection: "ltr",
        spreadMode: "single",
        splitSpreadPages: true,
        autoCrop: true,
        shader: {
          sharpness: 0.3,
          whitePoint: 0.9,
          blackPoint: 0.05,
          gamma: 1.1,
        },
      },
      input: customInput,
    });
  });

  it("getDefaultSettings / saveDefaultSettings / getInputSettings / saveInputSettings がv3原子保存・部分更新時の他ブロック維持・v1/v2非削除後方互換補完を行うこと (AC-RD-25, AC-RD-30, AC-RD-31, AC-ST-15, AC-ST-16)", async () => {
    const repo = new DexieReaderSettingsRepository(db);

    const initial = await repo.getDefaultSettings();
    expect(initial).toEqual(DEFAULT_READER_SETTINGS);
    expect(initial).not.toBe(DEFAULT_READER_SETTINGS);
    expect(await repo.getInputSettings()).toEqual(
      DEFAULT_READER_INPUT_SETTINGS,
    );
    expect(await repo.getDefaultSettingsBundle()).toEqual({
      settings: DEFAULT_READER_SETTINGS,
      input: DEFAULT_READER_INPUT_SETTINGS,
    });

    const custom: ReaderSettings = {
      readingDirection: "ltr",
      spreadMode: "spread",
      splitSpreadPages: true,
      autoCrop: true,
      shader: {
        sharpness: 0.554,
        whitePoint: 0.95,
        blackPoint: 0.05,
        gamma: 0.9,
      },
    };
    const saved = await repo.saveDefaultSettings(custom);
    expect(saved).toEqual({
      ...custom,
      shader: {
        sharpness: 0.55,
        whitePoint: 0.95,
        blackPoint: 0.05,
        gamma: 0.9,
      },
    });
    expect(await repo.getDefaultSettings()).toEqual(saved);
    expect(await db.syncMeta.get(DEFAULT_READER_SETTINGS_META_KEY)).toEqual({
      key: DEFAULT_READER_SETTINGS_META_KEY,
      value: serializeDefaultReaderSettingsV3({
        settings: saved,
        input: DEFAULT_READER_INPUT_SETTINGS,
      }),
    });

    // saveInputSettings は保存済み 5 要素を維持しつつ input のみ更新（toggle-hud 不在カスタム配列も index 4 へ強制クランプ）
    const savedInput = await repo.saveInputSettings({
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
      ] as unknown as ReaderInputSettings["customTapGrid"],
      volumeKeyPagingMode: "inverted",
    });
    expect(savedInput).toEqual({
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
    });
    expect(await repo.getDefaultSettings()).toEqual(saved);
    expect(await repo.getInputSettings()).toEqual(savedInput);

    // その後 saveDefaultSettings を呼んでも保存済み input が維持されること
    const updatedDisplay: ReaderSettings = {
      ...saved,
      autoCrop: false,
    };
    await repo.saveDefaultSettings(updatedDisplay);
    expect(await repo.getDefaultSettingsBundle()).toEqual({
      settings: updatedDisplay,
      input: savedInput,
    });

    // v1 保存レコードは削除・改変せず、他4項目と input をシステム初期値補完して返却する
    const v1Raw = JSON.stringify({
      version: 1,
      shader: { sharpness: 0.25, whitePoint: 0.9, blackPoint: 0, gamma: 1.2 },
    });
    await db.syncMeta.put({
      key: DEFAULT_READER_SETTINGS_META_KEY,
      value: v1Raw,
    });
    expect(await repo.getDefaultSettingsBundle()).toEqual({
      settings: {
        readingDirection: "rtl",
        spreadMode: "auto",
        splitSpreadPages: false,
        autoCrop: false,
        shader: { sharpness: 0.25, whitePoint: 0.9, blackPoint: 0, gamma: 1.2 },
      },
      input: DEFAULT_READER_INPUT_SETTINGS,
    });
    expect(
      (await db.syncMeta.get(DEFAULT_READER_SETTINGS_META_KEY))?.value,
    ).toBe(v1Raw);

    // v2 保存レコードも削除・改変せず、5項目維持＋input をシステム初期値補完して返却する
    const v2Raw = serializeReaderSettingsV2(custom);
    await db.syncMeta.put({
      key: DEFAULT_READER_SETTINGS_META_KEY,
      value: v2Raw,
    });
    expect(await repo.getDefaultSettingsBundle()).toEqual({
      settings: saved,
      input: DEFAULT_READER_INPUT_SETTINGS,
    });
    expect(
      (await db.syncMeta.get(DEFAULT_READER_SETTINGS_META_KEY))?.value,
    ).toBe(v2Raw);
  });

  it("部分欠落・ルート直下配置・プロトタイプ汚染JSONをwarnなしで安全に正規化して返すこと (AC-RD-13, AC-ST-16)", async () => {
    const logger = createMockLogger();
    const repo = new DexieReaderSettingsRepository(db, { logger });

    // 未保存・正常 v3 でも warn を発火しないこと
    expect(await repo.getDefaultSettingsBundle()).toEqual({
      settings: DEFAULT_READER_SETTINGS,
      input: DEFAULT_READER_INPUT_SETTINGS,
    });
    await repo.saveDefaultSettingsBundle({
      settings: DEFAULT_READER_SETTINGS,
      input: DEFAULT_READER_INPUT_SETTINGS,
    });
    expect(await repo.getDefaultSettingsBundle()).toEqual({
      settings: DEFAULT_READER_SETTINGS,
      input: DEFAULT_READER_INPUT_SETTINGS,
    });

    await db.syncMeta.put({
      key: DEFAULT_READER_SETTINGS_META_KEY,
      value: JSON.stringify({
        version: 1,
        shader: { sharpness: 0.3, gamma: "invalid", whitePoint: 0.7 },
      }),
    });
    expect(await repo.getShaderDefaults()).toEqual({
      sharpness: 0.3,
      whitePoint: 0.8,
      blackPoint: 0,
      gamma: 1,
    });
    expect(
      await db.syncMeta.get(DEFAULT_READER_SETTINGS_META_KEY),
    ).toBeDefined();

    // 自前 shader / input が無ければプロトタイプ汚染を無視して安全に正規化すること
    await db.syncMeta.put({
      key: DEFAULT_READER_SETTINGS_META_KEY,
      value:
        '{"__proto__":{"shader":{"sharpness":0.9},"input":{"tapPreset":"left-handed"}},"whitePoint":0.92,"blackPoint":0.08}',
    });
    expect(await repo.getShaderDefaults()).toEqual({
      sharpness: 0,
      whitePoint: 0.92,
      blackPoint: 0.08,
      gamma: 1,
    });
    expect(await repo.getInputSettings()).toEqual(
      DEFAULT_READER_INPUT_SETTINGS,
    );
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it("JSON構文エラー・非プレーンルート・非プレーン自前shader/input検知時はレコードを削除して診断警告を記録し初期値へフォールバックすること (AC-RD-13, AC-ST-16)", async () => {
    const logger = createMockLogger();
    const repo = new DexieReaderSettingsRepository(db, { logger });

    const corruptedPayloads = [
      "{not-valid-json",
      "null",
      "123",
      '"plain-string"',
      "true",
      "[1, 2, 3]",
      JSON.stringify({ version: 1, shader: null }),
      JSON.stringify({ version: 2, shader: [] }),
      JSON.stringify({ version: 1, shader: "bad" }),
      JSON.stringify({ version: 2, shader: 42 }),
      JSON.stringify({ version: 3, shader: {}, input: null }),
      JSON.stringify({ version: 3, shader: {}, input: [] }),
      JSON.stringify({ version: 3, shader: {}, input: "bad" }),
      JSON.stringify({ version: 3, shader: {}, input: 42 }),
    ];

    for (const payload of corruptedPayloads) {
      await db.syncMeta.put({
        key: DEFAULT_READER_SETTINGS_META_KEY,
        value: payload,
      });

      const resolved = await repo.getShaderDefaults();
      expect(resolved).toEqual(DEFAULT_SHADER_CORRECTION_PARAMS);
      expect(
        await db.syncMeta.get(DEFAULT_READER_SETTINGS_META_KEY),
      ).toBeUndefined();

      await db.syncMeta.put({
        key: DEFAULT_READER_SETTINGS_META_KEY,
        value: payload,
      });
      const resolvedBundle = await repo.getDefaultSettingsBundle();
      expect(resolvedBundle).toEqual({
        settings: DEFAULT_READER_SETTINGS,
        input: DEFAULT_READER_INPUT_SETTINGS,
      });
      expect(
        await db.syncMeta.get(DEFAULT_READER_SETTINGS_META_KEY),
      ).toBeUndefined();
    }

    expect(logger.warn).toHaveBeenCalledTimes(corruptedPayloads.length * 2);
    expect(logger.warn).toHaveBeenCalledWith(
      "storage",
      "Storage corruption detected (table=syncMeta, count=1, reason=invalid-json, action=deleted)",
    );

    // logger 省略時は既定の diagnosticLogger へ記録されること
    const defaultLoggerRepo = new DexieReaderSettingsRepository(db);
    await db.syncMeta.put({
      key: DEFAULT_READER_SETTINGS_META_KEY,
      value: "{broken",
    });
    expect(await defaultLoggerRepo.getDefaultSettingsBundle()).toEqual({
      settings: DEFAULT_READER_SETTINGS,
      input: DEFAULT_READER_INPUT_SETTINGS,
    });
    expect(diagnosticLogger.getEntries()).toEqual([
      expect.objectContaining({
        level: "warn",
        scope: "storage",
        message:
          "Storage corruption detected (table=syncMeta, count=1, reason=invalid-json, action=deleted)",
      }),
    ]);
  });

  it("全メソッドがFIFO直列化され前段失敗時も後続キューが停滞しないこと", async () => {
    const repo = new DexieReaderSettingsRepository(db);
    const gate = createDeferred<{ key: string; value: string } | undefined>();
    vi.spyOn(db.syncMeta, "get").mockImplementationOnce(
      (() => gate.promise) as unknown as typeof db.syncMeta.get,
    );

    const order: string[] = [];
    const op1 = repo.getDefaultSettings().then((res) => {
      order.push("getDefault");
      return res;
    });
    const op2 = repo
      .saveDefaultSettings({
        readingDirection: "ltr",
        spreadMode: "single",
        splitSpreadPages: true,
        autoCrop: false,
        shader: { ...DEFAULT_SHADER_CORRECTION_PARAMS },
      })
      .then((res) => {
        order.push("saveDefault");
        return res;
      });
    const op3 = repo
      .saveInputSettings({
        tapPreset: "left-handed",
        customTapGrid: DEFAULT_CUSTOM_TAP_GRID,
        volumeKeyPagingMode: "standard",
      })
      .then((res) => {
        order.push("saveInput");
        return res;
      });
    const op4 = repo
      .saveShaderDefaults({
        sharpness: 0.4,
        whitePoint: 1,
        blackPoint: 0,
        gamma: 1,
      })
      .then((res) => {
        order.push("saveShader");
        return res;
      });
    const op5 = repo.getDefaultSettingsBundle().then((res) => {
      order.push("getBundle");
      return res;
    });

    await Promise.resolve();
    expect(order).toEqual([]);

    gate.resolve(undefined);
    await op1;
    await op2;
    await op3;
    await op4;
    const bundle = await op5;
    expect(order).toEqual([
      "getDefault",
      "saveDefault",
      "saveInput",
      "saveShader",
      "getBundle",
    ]);
    expect(bundle.settings.shader.sharpness).toBe(0.4);
    expect(bundle.input.tapPreset).toBe("left-handed");

    // 前段エラー時も後続キューは継続する
    const failGate = createDeferred<never>();
    vi.spyOn(db.syncMeta, "get").mockImplementationOnce(
      (() => failGate.promise) as unknown as typeof db.syncMeta.get,
    );
    const failedGet = repo.getInputSettings();
    const nextGet = repo.getDefaultSettings();
    failGate.reject(new Error("transient syncMeta failure"));
    await expect(failedGet).rejects.toThrow("transient syncMeta failure");
    await expect(nextGet).resolves.toMatchObject({
      readingDirection: "ltr",
      splitSpreadPages: true,
    });
  });
});
