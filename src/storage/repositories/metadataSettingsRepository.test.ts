import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { DiagnosticLogger } from "../../diagnostics/types";
import { db, resetTestDb } from "../db";
import {
  DexieMetadataSettingsRepository,
  METADATA_SETTINGS_META_KEY,
} from "./metadataSettingsRepository";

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

describe("DexieMetadataSettingsRepository", () => {
  beforeEach(async () => {
    await resetTestDb();
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await resetTestDb();
  });

  it("未保存時はデフォルトを返し、APIキーの保存・トリム・空文字/null/clearによる削除が永続化されること (AC-MD-08)", async () => {
    const repo = new DexieMetadataSettingsRepository();

    expect(await repo.getSettings()).toEqual({ googleBooksApiKey: null });

    const saved = await repo.saveGoogleBooksApiKey("  AIzaTestKey123  ");
    expect(saved).toEqual({ googleBooksApiKey: "AIzaTestKey123" });
    expect(await repo.getSettings()).toEqual({
      googleBooksApiKey: "AIzaTestKey123",
    });

    const rawRecord = await db.syncMeta.get(METADATA_SETTINGS_META_KEY);
    expect(rawRecord).toBeDefined();
    expect(JSON.parse(rawRecord!.value)).toEqual({
      version: 1,
      googleBooksApiKey: "AIzaTestKey123",
    });

    // 空白のみ保存時は null 扱いとしてクリアされること
    const clearedByBlank = await repo.saveGoogleBooksApiKey("   ");
    expect(clearedByBlank).toEqual({ googleBooksApiKey: null });
    expect(await repo.getSettings()).toEqual({ googleBooksApiKey: null });

    // 再保存後に null 指定でクリアされること
    await repo.saveGoogleBooksApiKey("AIzaAnotherKey");
    const clearedByNull = await repo.saveGoogleBooksApiKey(null);
    expect(clearedByNull).toEqual({ googleBooksApiKey: null });
    expect(await repo.getSettings()).toEqual({ googleBooksApiKey: null });

    // 再保存後に clearGoogleBooksApiKey() でクリアされること
    await repo.saveGoogleBooksApiKey("AIzaThirdKey");
    const clearedExplicit = await repo.clearGoogleBooksApiKey();
    expect(clearedExplicit).toEqual({ googleBooksApiKey: null });
    expect(await repo.getSettings()).toEqual({ googleBooksApiKey: null });
  });

  it("破損JSON・非プレーンオブジェクト・不正型レコードを自動削除して診断警告を記録しデフォルトへフォールバックすること (AC-MD-08)", async () => {
    const logger = createMockLogger();
    const repo = new DexieMetadataSettingsRepository(db, { logger });

    const invalidPayloads: readonly string[] = [
      "{invalid-json",
      "null",
      "[]",
      '"just-a-string"',
      JSON.stringify({ version: 1 }),
      JSON.stringify({ version: 1, googleBooksApiKey: 12345 }),
      JSON.stringify({ version: 1, googleBooksApiKey: {} }),
    ];

    for (const payload of invalidPayloads) {
      await db.syncMeta.put({
        key: METADATA_SETTINGS_META_KEY,
        value: payload,
      });

      const result = await repo.getSettings();
      expect(result).toEqual({ googleBooksApiKey: null });
      expect(await db.syncMeta.get(METADATA_SETTINGS_META_KEY)).toBeUndefined();
    }

    expect(logger.warn).toHaveBeenCalledTimes(invalidPayloads.length);
    expect(logger.warn).toHaveBeenNthCalledWith(
      1,
      "storage",
      "Storage corruption detected (table=syncMeta, count=1, reason=invalid-json, action=deleted)",
    );
    expect(logger.warn).toHaveBeenNthCalledWith(
      2,
      "storage",
      "Storage corruption detected (table=syncMeta, count=1, reason=invalid-schema, action=deleted)",
    );
    for (const call of vi.mocked(logger.warn).mock.calls) {
      expect(call[0]).toBe("storage");
      expect(String(call[1])).not.toContain("just-a-string");
      expect(String(call[1])).not.toContain("12345");
    }

    // 空白のみの文字列が保存されていた場合は null へ正規化して返すこと
    await db.syncMeta.put({
      key: METADATA_SETTINGS_META_KEY,
      value: JSON.stringify({ version: 1, googleBooksApiKey: "   " }),
    });
    expect(await repo.getSettings()).toEqual({ googleBooksApiKey: null });
  });

  it("全操作がFIFO直列化され前段失敗時も後続キューが停滞しないこと (AC-MD-08)", async () => {
    const repo = new DexieMetadataSettingsRepository(db);

    const putGate = createDeferred<string>();
    const originalPut = db.syncMeta.put.bind(db.syncMeta);
    vi.spyOn(db.syncMeta, "put").mockImplementationOnce(((
      ...args: Parameters<typeof db.syncMeta.put>
    ) =>
      putGate.promise.then(() =>
        originalPut(...args),
      )) as unknown as typeof db.syncMeta.put);

    const order: string[] = [];
    const op1 = repo.saveGoogleBooksApiKey("key-first").then(() => {
      order.push("save-1");
    });
    const op2 = repo.clearGoogleBooksApiKey().then(() => {
      order.push("clear");
    });
    const op3 = repo.getSettings().then((settings) => {
      order.push("get");
      return settings;
    });

    await Promise.resolve();
    expect(order).toEqual([]);

    putGate.resolve(METADATA_SETTINGS_META_KEY);
    await op1;
    await op2;
    const finalSettings = await op3;

    expect(order).toEqual(["save-1", "clear", "get"]);
    expect(finalSettings).toEqual({ googleBooksApiKey: null });

    // 前段失敗時も後続キューが継続実行されること
    const failGate = createDeferred<never>();
    vi.spyOn(db.syncMeta, "get").mockImplementationOnce(
      (() => failGate.promise) as unknown as typeof db.syncMeta.get,
    );

    const failingGet = repo.getSettings();
    const followingSave = repo.saveGoogleBooksApiKey("recovered-key");

    failGate.reject(new Error("transient syncMeta failure"));
    await expect(failingGet).rejects.toThrow("transient syncMeta failure");
    await expect(followingSave).resolves.toEqual({
      googleBooksApiKey: "recovered-key",
    });
  });
});
