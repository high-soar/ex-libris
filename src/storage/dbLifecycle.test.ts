import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createDiagnosticLogger,
  diagnosticLogger,
} from "../diagnostics/diagnosticLogger";
import { ExLibrisDatabase, db, resetTestDb } from "./db";
import {
  attachDatabaseLifecycleGuards,
  classifyDatabaseOpenError,
  openDatabaseSafely,
} from "./dbLifecycle";

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("dbLifecycle", () => {
  beforeEach(async () => {
    diagnosticLogger.clear();
    await resetTestDb();
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    diagnosticLogger.clear();
    await resetTestDb();
  });

  it("classifyDatabaseOpenErrorがVersionError/UpgradeError/SchemaError(inner含む)をmigration-error、その他をdb-errorへ分類すること", () => {
    expect(
      classifyDatabaseOpenError(new DOMException("downgrade", "VersionError")),
    ).toEqual({
      healthKind: "migration-error",
      errorCode: "VersionError",
    });
    expect(
      classifyDatabaseOpenError({ name: "UpgradeError", message: "boom" }),
    ).toEqual({
      healthKind: "migration-error",
      errorCode: "UpgradeError",
    });
    expect(classifyDatabaseOpenError({ name: "SchemaError" })).toEqual({
      healthKind: "migration-error",
      errorCode: "SchemaError",
    });
    expect(
      classifyDatabaseOpenError({
        name: "OpenFailedError",
        inner: { name: "VersionError" },
      }),
    ).toEqual({
      healthKind: "migration-error",
      errorCode: "VersionError",
    });
    expect(
      classifyDatabaseOpenError({
        name: "OpenFailedError",
        inner: { name: "UpgradeError" },
      }),
    ).toEqual({
      healthKind: "migration-error",
      errorCode: "UpgradeError",
    });
    expect(
      classifyDatabaseOpenError({
        name: "OpenFailedError",
        inner: { name: "SchemaError" },
      }),
    ).toEqual({
      healthKind: "migration-error",
      errorCode: "SchemaError",
    });
    expect(
      classifyDatabaseOpenError(
        new DOMException("quota full", "QuotaExceededError"),
      ),
    ).toEqual({
      healthKind: "db-error",
      errorCode: "QuotaExceededError",
    });
    expect(
      classifyDatabaseOpenError({
        name: "   ",
        inner: { name: "InvalidStateError" },
      }),
    ).toEqual({
      healthKind: "db-error",
      errorCode: "InvalidStateError",
    });
    expect(classifyDatabaseOpenError("plain-string-error")).toEqual({
      healthKind: "db-error",
      errorCode: "UnknownDatabaseError",
    });
    expect(classifyDatabaseOpenError(null)).toEqual({
      healthKind: "db-error",
      errorCode: "UnknownDatabaseError",
    });
    expect(classifyDatabaseOpenError({})).toEqual({
      healthKind: "db-error",
      errorCode: "UnknownDatabaseError",
    });
  });

  it("attachDatabaseLifecycleGuardsがWeakSetでインスタンス単位冪等に1回のみblocked/versionchangeを登録しversionchangeでautoOpen維持クローズ＋false返却を行うこと", async () => {
    const customDb = new ExLibrisDatabase("ExLibrisLifecycleGuardsTestDB");
    const logger = createDiagnosticLogger(20);
    try {
      await customDb.open();
      await customDb.syncMeta.put({ key: "keep", value: "alive" });

      const closeSpy = vi.spyOn(customDb, "close");
      vi.spyOn(console, "warn").mockImplementation(() => {});

      // 2回呼び出してもリスナー登録は1回限り（冪等）
      attachDatabaseLifecycleGuards({ database: customDb, logger });
      attachDatabaseLifecycleGuards({ database: customDb, logger });

      // blocked イベント発火
      customDb.on.blocked.fire(new Event("blocked") as IDBVersionChangeEvent);

      // versionchange イベント発火 -> close({ disableAutoOpen: false }) + return false で標準リスナー抑止
      const versionChangeReturn = customDb.on.versionchange.fire(
        new Event("versionchange") as IDBVersionChangeEvent,
      );
      expect(versionChangeReturn).toBe(false);
      expect(closeSpy).toHaveBeenCalledTimes(1);
      expect(closeSpy).toHaveBeenCalledWith({ disableAutoOpen: false });
      expect(customDb.isOpen()).toBe(false);

      // disableAutoOpen: false により後続クエリが自動再オープンしてデータを読めること
      expect(await customDb.syncMeta.get("keep")).toEqual({
        key: "keep",
        value: "alive",
      });
      expect(customDb.isOpen()).toBe(true);

      expect(logger.getEntries()).toEqual([
        expect.objectContaining({
          level: "warn",
          scope: "storage",
          message: "IndexedDB upgrade blocked by another connection",
          detail: "db=v5",
        }),
        expect.objectContaining({
          level: "warn",
          scope: "storage",
          message:
            "IndexedDB versionchange detected; closing connection safely",
          detail: "db=v5",
        }),
      ]);
    } finally {
      await customDb.delete();
    }
  });

  it("openDatabaseSafelyがSingle-Flight共有・finally解放後の再オープン・既定引数呼び出しを正しく処理すること", async () => {
    const customDb = new ExLibrisDatabase("ExLibrisSingleFlightOpenTestDB");
    const logger = createDiagnosticLogger(20);
    try {
      const openGate = createDeferred<typeof customDb>();
      const originalOpen = customDb.open.bind(customDb);
      const openSpy = vi
        .spyOn(customDb, "open")
        .mockImplementationOnce(
          (() => openGate.promise) as unknown as typeof customDb.open,
        );

      // 並列2呼び出しは同一 Promise を共有し database.open() は1回だけ呼ばれる
      const p1 = openDatabaseSafely({ database: customDb, logger });
      const p2 = openDatabaseSafely({ database: customDb, logger });
      expect(p1).toBe(p2);
      expect(openSpy).toHaveBeenCalledTimes(1);

      await originalOpen();
      openGate.resolve(customDb);
      const [r1, r2] = await Promise.all([p1, p2]);
      expect(r1).toEqual({ ok: true, dbVersion: 5 });
      expect(r2).toEqual({ ok: true, dbVersion: 5 });

      // finally で解放されているためクローズ後の再オープンおよび resetTestDb 後も再実行できること
      customDb.close({ disableAutoOpen: false });
      const r3 = await openDatabaseSafely({ database: customDb, logger });
      expect(r3).toEqual({ ok: true, dbVersion: 5 });
      expect(openSpy).toHaveBeenCalledTimes(2);

      await resetTestDb(customDb);
      const r4 = await openDatabaseSafely({ database: customDb, logger });
      expect(r4).toEqual({ ok: true, dbVersion: 5 });
      expect(openSpy).toHaveBeenCalledTimes(3);

      // 既定引数（シングルトン db / diagnosticLogger）でも安全にオープンできること
      attachDatabaseLifecycleGuards();
      const defaultResult = await openDatabaseSafely();
      expect(defaultResult).toEqual({ ok: true, dbVersion: db.verno });
    } finally {
      await customDb.delete();
    }
  });

  it("openDatabaseSafelyはopen失敗時に絶対にdatabase.delete()を呼ばず障害分類・エラー記録し再試行回復も許容すること", async () => {
    const customDb = new ExLibrisDatabase("ExLibrisOpenFailureTestDB");
    const logger = createDiagnosticLogger(20);
    try {
      await customDb.open();
      await customDb.syncMeta.put({ key: "precious", value: "do-not-delete" });
      customDb.close({ disableAutoOpen: false });

      const deleteSpy = vi.spyOn(customDb, "delete");
      const openSpy = vi.spyOn(customDb, "open");

      // 1. VersionError -> migration-error
      openSpy.mockRejectedValueOnce(
        Object.assign(new Error("open failed"), {
          name: "OpenFailedError",
          inner: { name: "VersionError" },
        }),
      );
      const migrationFailure = await openDatabaseSafely({
        database: customDb,
        logger,
      });
      expect(migrationFailure).toEqual({
        ok: false,
        dbVersion: 5,
        healthKind: "migration-error",
        errorCode: "VersionError",
      });
      expect(deleteSpy).not.toHaveBeenCalled();

      // 2. QuotaExceededError -> db-error
      openSpy.mockRejectedValueOnce(
        new DOMException("disk full", "QuotaExceededError"),
      );
      const dbFailure = await openDatabaseSafely({
        database: customDb,
        logger,
      });
      expect(dbFailure).toEqual({
        ok: false,
        dbVersion: 5,
        healthKind: "db-error",
        errorCode: "QuotaExceededError",
      });
      expect(deleteSpy).not.toHaveBeenCalled();

      // 3. 再試行で正常オープン回復し、既存データが完全保持されていること
      openSpy.mockRestore();
      const recovered = await openDatabaseSafely({
        database: customDb,
        logger,
      });
      expect(recovered).toEqual({ ok: true, dbVersion: 5 });
      expect(await customDb.syncMeta.get("precious")).toEqual({
        key: "precious",
        value: "do-not-delete",
      });

      expect(logger.getEntries()).toEqual([
        expect.objectContaining({
          level: "error",
          scope: "storage",
          message:
            "IndexedDB open failed (kind=migration-error, code=VersionError, db=v5)",
        }),
        expect.objectContaining({
          level: "error",
          scope: "storage",
          message:
            "IndexedDB open failed (kind=db-error, code=QuotaExceededError, db=v5)",
        }),
      ]);
      const report = logger.formatReport();
      expect(report).not.toContain("do-not-delete");
    } finally {
      await customDb.delete();
    }
  });
});
