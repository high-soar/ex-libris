import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_READER_SETTINGS,
  serializeReaderSettingsV2,
} from "../../shared/reader/readerSettings";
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

describe("DexieReaderSettingsRepository", () => {
  beforeEach(async () => {
    await resetTestDb();
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await resetTestDb();
  });

  it("未保存時は初期デフォルト値を返し、saveShaderDefaultsでv2形式正規化保存・4項目維持・再取得できること (AC-RD-13)", async () => {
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
        version: 2,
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
      }),
    });

    expect(await repo.getShaderDefaults()).toEqual({
      sharpness: 0.45,
      whitePoint: 1,
      blackPoint: 0,
      gamma: 0.85,
    });

    // 5項目保存済みの状態で saveShaderDefaults を呼んでも他4項目が維持されること
    await repo.saveDefaultSettings({
      readingDirection: "ltr",
      spreadMode: "single",
      splitSpreadPages: true,
      autoCrop: true,
      shader: { ...DEFAULT_SHADER_CORRECTION_PARAMS },
    });
    await repo.saveShaderDefaults({
      sharpness: 0.3,
      whitePoint: 0.9,
      blackPoint: 0.05,
      gamma: 1.1,
    });
    expect(await repo.getDefaultSettings()).toEqual({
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
    });
  });

  it("getDefaultSettings / saveDefaultSettings がv2永続化およびv1レコード非削除後方互換補完を行うこと (AC-RD-25, AC-ST-15)", async () => {
    const repo = new DexieReaderSettingsRepository(db);

    const initial = await repo.getDefaultSettings();
    expect(initial).toEqual(DEFAULT_READER_SETTINGS);
    expect(initial).not.toBe(DEFAULT_READER_SETTINGS);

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
      value: serializeReaderSettingsV2(saved),
    });

    // v1 保存レコードは削除・改変せず、他4項目をシステム初期値補完して返却する
    const v1Raw = JSON.stringify({
      version: 1,
      shader: { sharpness: 0.25, whitePoint: 0.9, blackPoint: 0, gamma: 1.2 },
    });
    await db.syncMeta.put({
      key: DEFAULT_READER_SETTINGS_META_KEY,
      value: v1Raw,
    });
    expect(await repo.getDefaultSettings()).toEqual({
      readingDirection: "rtl",
      spreadMode: "auto",
      splitSpreadPages: false,
      autoCrop: false,
      shader: { sharpness: 0.25, whitePoint: 0.9, blackPoint: 0, gamma: 1.2 },
    });
    expect(
      (await db.syncMeta.get(DEFAULT_READER_SETTINGS_META_KEY))?.value,
    ).toBe(v1Raw);
  });

  it("部分欠落・ルート直下配置・プロトタイプ汚染JSONを安全に正規化して返すこと (AC-RD-13)", async () => {
    const repo = new DexieReaderSettingsRepository(db);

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

    // 自前 shader が無ければルートを正規化すること（__proto__ 上の shader は無視）
    await db.syncMeta.put({
      key: DEFAULT_READER_SETTINGS_META_KEY,
      value:
        '{"__proto__":{"shader":{"sharpness":0.9}},"whitePoint":0.92,"blackPoint":0.08}',
    });
    expect(await repo.getShaderDefaults()).toEqual({
      sharpness: 0,
      whitePoint: 0.92,
      blackPoint: 0.08,
      gamma: 1,
    });
  });

  it("JSON構文エラー・非プレーンルート・非プレーン自前shader検知時はレコードを削除し初期値へフォールバックすること (AC-RD-13)", async () => {
    const repo = new DexieReaderSettingsRepository(db);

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
      const resolvedSettings = await repo.getDefaultSettings();
      expect(resolvedSettings).toEqual(DEFAULT_READER_SETTINGS);
      expect(
        await db.syncMeta.get(DEFAULT_READER_SETTINGS_META_KEY),
      ).toBeUndefined();
    }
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
    const op4 = repo.getShaderDefaults().then((res) => {
      order.push("getShader");
      return res;
    });

    await Promise.resolve();
    expect(order).toEqual([]);

    gate.resolve(undefined);
    await op1;
    await op2;
    await op3;
    const shader = await op4;
    expect(order).toEqual([
      "getDefault",
      "saveDefault",
      "saveShader",
      "getShader",
    ]);
    expect(shader.sharpness).toBe(0.4);

    // 前段エラー時も後続キューは継続する
    const failGate = createDeferred<never>();
    vi.spyOn(db.syncMeta, "get").mockImplementationOnce(
      (() => failGate.promise) as unknown as typeof db.syncMeta.get,
    );
    const failedGet = repo.getDefaultSettings();
    const nextGet = repo.getDefaultSettings();
    failGate.reject(new Error("transient syncMeta failure"));
    await expect(failedGet).rejects.toThrow("transient syncMeta failure");
    await expect(nextGet).resolves.toMatchObject({
      readingDirection: "ltr",
      splitSpreadPages: true,
    });
  });
});
