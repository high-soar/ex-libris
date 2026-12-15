import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createDiagnosticLogger,
  diagnosticLogger,
} from "../diagnostics/diagnosticLogger";
import type { DriveSyncRootsRepository } from "./repositories/driveSyncRootsRepository";
import type { SeriesRepository } from "./repositories/seriesRepository";
import { reportStoragePersistenceAndSummary } from "./storagePersistence";
import type { DriveSyncRootRecord, SeriesRecord } from "./types";

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function createSampleRoot(
  folderId: string,
  folderName: string,
): DriveSyncRootRecord {
  return {
    folderId,
    folderName,
    displayName: `館-${folderName}`,
    iconPreset: "manga",
    themePreset: "amber",
    enabled: 1,
    metadataFetchEnabled: 1,
    isSecret: 0,
    addedAt: 1_000,
    updatedAt: 1_000,
    deletedAt: null,
  };
}

function createSampleSeries(id: string, title: string): SeriesRecord {
  return {
    id,
    title,
    titleReading: "よみ",
    authors: ["著者名"],
    publisher: "出版社",
    label: "レーベル",
    tags: [],
    synopsis: "",
    publicationStatus: "unknown",
    knownTotalVolumes: null,
    externalIds: {},
    metadataStatus: "pending",
    sourceTitleKeys: [title],
    metadataLocked: false,
    representativeVolumeId: null,
    readerPresetJson: null,
    lastReadAt: null,
    addedAt: 1_000,
    updatedAt: 1_000,
    deletedAt: null,
  };
}

function createRepos(
  options: {
    readonly roots?: readonly DriveSyncRootRecord[];
    readonly series?: readonly SeriesRecord[];
    readonly listRoots?: DriveSyncRootsRepository["listActive"];
    readonly listSeries?: SeriesRepository["listActive"];
  } = {},
) {
  const driveSyncRootsRepo: Pick<DriveSyncRootsRepository, "listActive"> = {
    listActive:
      options.listRoots ??
      vi.fn(
        async () => options.roots ?? ([] as readonly DriveSyncRootRecord[]),
      ),
  };
  const seriesRepo: Pick<SeriesRepository, "listActive"> = {
    listActive:
      options.listSeries ??
      vi.fn(async () => options.series ?? ([] as readonly SeriesRecord[])),
  };
  return { driveSyncRootsRepo, seriesRepo };
}

describe("reportStoragePersistenceAndSummary", () => {
  beforeEach(() => {
    diagnosticLogger.clear();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    diagnosticLogger.clear();
  });

  it("navigator.storage.persist()の結果(true/false)とDB要約(roots/series/dbVersion)を秘匿情報なし1行で記録すること", async () => {
    const logger = createDiagnosticLogger(20);
    const persistTrue = vi.fn(async () => true);
    vi.stubGlobal("navigator", {
      storage: {
        persist: persistTrue,
      },
    });

    const { driveSyncRootsRepo, seriesRepo } = createRepos({
      roots: [
        createSampleRoot("root-1", "SecretFolderAlpha"),
        createSampleRoot("root-2", "SecretFolderBeta"),
      ],
      series: [
        createSampleSeries("s-1", "SecretComicTitle1"),
        createSampleSeries("s-2", "SecretComicTitle2"),
        createSampleSeries("s-3", "SecretComicTitle3"),
      ],
    });

    await reportStoragePersistenceAndSummary({
      driveSyncRootsRepo,
      seriesRepo,
      dbVersion: 5,
      logger,
    });

    expect(persistTrue).toHaveBeenCalledTimes(1);
    const entries = logger.getEntries();
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      level: "info",
      scope: "storage",
      message: "Storage initialized (db=v5, persisted=true, roots=2, series=3)",
    });
    expect(entries[0]?.detail).toBeUndefined();
    const report = logger.formatReport(new Date("2026-12-15T00:00:00.000Z"));
    expect(report).not.toContain("SecretFolderAlpha");
    expect(report).not.toContain("SecretFolderBeta");
    expect(report).not.toContain("SecretComicTitle1");
    expect(report.split("\n")).toHaveLength(5);

    // persist() が false を返す場合
    const loggerFalse = createDiagnosticLogger(20);
    vi.stubGlobal("navigator", {
      storage: {
        persist: vi.fn(async () => false),
      },
    });
    await reportStoragePersistenceAndSummary({
      ...createRepos(),
      dbVersion: 5,
      logger: loggerFalse,
    });
    expect(loggerFalse.getEntries()[0]).toMatchObject({
      level: "info",
      scope: "storage",
      message:
        "Storage initialized (db=v5, persisted=false, roots=0, series=0)",
    });
  });

  it("persist不在時のpersisted()フォールバック・API未定義・例外発生時もpersistedを解決して未処理拒否を出さず継続すること", async () => {
    const unhandledRejections: unknown[] = [];
    const onUnhandled = (reason: unknown) => {
      unhandledRejections.push(reason);
    };
    process.on("unhandledRejection", onUnhandled);

    try {
      // 1. persist 不在 -> persisted() が true
      const persistedTrue = vi.fn(async () => true);
      vi.stubGlobal("navigator", {
        storage: {
          persisted: persistedTrue,
        },
      });
      const logger1 = createDiagnosticLogger(10);
      await reportStoragePersistenceAndSummary({
        ...createRepos(),
        dbVersion: 5,
        logger: logger1,
      });
      expect(persistedTrue).toHaveBeenCalledTimes(1);
      expect(logger1.getEntries()[0]?.message).toBe(
        "Storage initialized (db=v5, persisted=true, roots=0, series=0)",
      );

      // 2. persist 不在 -> persisted() が false
      vi.stubGlobal("navigator", {
        storage: {
          persisted: vi.fn(async () => false),
        },
      });
      const logger2 = createDiagnosticLogger(10);
      await reportStoragePersistenceAndSummary({
        ...createRepos(),
        dbVersion: 5,
        logger: logger2,
      });
      expect(logger2.getEntries()[0]?.message).toBe(
        "Storage initialized (db=v5, persisted=false, roots=0, series=0)",
      );

      // 3. persist() reject -> "unavailable"
      vi.stubGlobal("navigator", {
        storage: {
          persist: vi.fn(async () => {
            throw new Error("persist denied");
          }),
        },
      });
      const logger3 = createDiagnosticLogger(10);
      await reportStoragePersistenceAndSummary({
        ...createRepos(),
        dbVersion: 5,
        logger: logger3,
      });
      expect(logger3.getEntries()[0]?.message).toBe(
        "Storage initialized (db=v5, persisted=unavailable, roots=0, series=0)",
      );

      // 4. persisted() reject -> "unavailable"
      vi.stubGlobal("navigator", {
        storage: {
          persisted: vi.fn(async () => {
            throw new Error("persisted failed");
          }),
        },
      });
      const logger4 = createDiagnosticLogger(10);
      await reportStoragePersistenceAndSummary({
        ...createRepos(),
        dbVersion: 5,
        logger: logger4,
      });
      expect(logger4.getEntries()[0]?.message).toBe(
        "Storage initialized (db=v5, persisted=unavailable, roots=0, series=0)",
      );

      // 5. storage に persist も persisted も無い -> "unavailable"
      vi.stubGlobal("navigator", {
        storage: {},
      });
      const logger5 = createDiagnosticLogger(10);
      await reportStoragePersistenceAndSummary({
        ...createRepos(),
        dbVersion: 5,
        logger: logger5,
      });
      expect(logger5.getEntries()[0]?.message).toBe(
        "Storage initialized (db=v5, persisted=unavailable, roots=0, series=0)",
      );

      // 6. navigator.storage が未定義 -> "unavailable"
      vi.stubGlobal("navigator", {});
      const logger6 = createDiagnosticLogger(10);
      await reportStoragePersistenceAndSummary({
        ...createRepos(),
        dbVersion: 5,
        logger: logger6,
      });
      expect(logger6.getEntries()[0]?.message).toBe(
        "Storage initialized (db=v5, persisted=unavailable, roots=0, series=0)",
      );

      // 7. navigator 自体が undefined -> "unavailable"（dbVersion と logger 省略で既定 db.verno=5 / diagnosticLogger を使用）
      vi.stubGlobal("navigator", undefined);
      await reportStoragePersistenceAndSummary({
        ...createRepos(),
      });
      expect(diagnosticLogger.getEntries()[0]).toMatchObject({
        level: "info",
        scope: "storage",
        message:
          "Storage initialized (db=v5, persisted=unavailable, roots=0, series=0)",
      });

      // 8. navigator.storage getter 自体が同期例外を送出 -> "unavailable"
      const brokenNavigator = {};
      Object.defineProperty(brokenNavigator, "storage", {
        get() {
          throw new Error("storage getter blocked");
        },
      });
      vi.stubGlobal("navigator", brokenNavigator);
      const logger8 = createDiagnosticLogger(10);
      await reportStoragePersistenceAndSummary({
        ...createRepos(),
        dbVersion: 5,
        logger: logger8,
      });
      expect(logger8.getEntries()[0]?.message).toBe(
        "Storage initialized (db=v5, persisted=unavailable, roots=0, series=0)",
      );

      expect(unhandledRejections).toEqual([]);
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
  });

  it("DB参照失敗時はクラッシュせずlogger.warn('storage', ...)へdbVersion・persisted・エラー内容(Errorおよび非Error)を記録すること", async () => {
    vi.stubGlobal("navigator", {
      storage: {
        persist: vi.fn(async () => true),
      },
    });

    const loggerError = createDiagnosticLogger(10);
    await reportStoragePersistenceAndSummary({
      ...createRepos({
        listRoots: vi.fn(async () => {
          throw new Error("IndexedDB unavailable");
        }),
      }),
      dbVersion: 5,
      logger: loggerError,
    });
    expect(loggerError.getEntries()).toEqual([
      expect.objectContaining({
        level: "warn",
        scope: "storage",
        message: "Storage summary failed (db=v5, persisted=true)",
        detail: "IndexedDB unavailable",
      }),
    ]);

    // Error 以外の値で reject したケース
    vi.stubGlobal("navigator", {});
    const loggerNonError = createDiagnosticLogger(10);
    await reportStoragePersistenceAndSummary({
      ...createRepos({
        listSeries: vi.fn(async () => Promise.reject("raw-string-error")),
      }),
      dbVersion: 5,
      logger: loggerNonError,
    });
    expect(loggerNonError.getEntries()).toEqual([
      expect.objectContaining({
        level: "warn",
        scope: "storage",
        message: "Storage summary failed (db=v5, persisted=unavailable)",
        detail: "raw-string-error",
      }),
    ]);
  });

  it("isStillActive()がfalseの場合、各await前後・成功時・失敗時のいずれでも早期returnしログ出力を抑止すること", async () => {
    // 1. 開始時点で既に false -> persist() も DB も呼ばれない
    const persistInitialFalse = vi.fn(async () => true);
    vi.stubGlobal("navigator", {
      storage: { persist: persistInitialFalse },
    });
    const listRoots1 = vi.fn(async () => []);
    const listSeries1 = vi.fn(async () => []);
    const logger1 = createDiagnosticLogger(10);
    await reportStoragePersistenceAndSummary({
      driveSyncRootsRepo: { listActive: listRoots1 },
      seriesRepo: { listActive: listSeries1 },
      logger: logger1,
      isStillActive: () => false,
    });
    expect(persistInitialFalse).not.toHaveBeenCalled();
    expect(listRoots1).not.toHaveBeenCalled();
    expect(listSeries1).not.toHaveBeenCalled();
    expect(logger1.getEntries()).toEqual([]);

    // 2. persist() 完了直後に false -> DB 参照・ログ出力をスキップ
    const persistDeferred = createDeferred<boolean>();
    let markPersistStarted!: () => void;
    const persistStarted = new Promise<void>((resolve) => {
      markPersistStarted = resolve;
    });
    vi.stubGlobal("navigator", {
      storage: {
        persist: vi.fn(() => {
          markPersistStarted();
          return persistDeferred.promise;
        }),
      },
    });
    const listRoots2 = vi.fn(async () => []);
    const listSeries2 = vi.fn(async () => []);
    const logger2 = createDiagnosticLogger(10);
    let active2 = true;
    const run2 = reportStoragePersistenceAndSummary({
      driveSyncRootsRepo: { listActive: listRoots2 },
      seriesRepo: { listActive: listSeries2 },
      logger: logger2,
      isStillActive: () => active2,
    });
    await persistStarted;
    active2 = false;
    persistDeferred.resolve(true);
    await run2;
    expect(listRoots2).not.toHaveBeenCalled();
    expect(listSeries2).not.toHaveBeenCalled();
    expect(logger2.getEntries()).toEqual([]);

    // 3. DB 取得成功直後に false -> info ログ出力を抑止
    vi.stubGlobal("navigator", {
      storage: { persist: vi.fn(async () => true) },
    });
    const rootsDeferred = createDeferred<readonly DriveSyncRootRecord[]>();
    let markRootsStarted3!: () => void;
    const rootsStarted3 = new Promise<void>((resolve) => {
      markRootsStarted3 = resolve;
    });
    const logger3 = createDiagnosticLogger(10);
    let active3 = true;
    const run3 = reportStoragePersistenceAndSummary({
      driveSyncRootsRepo: {
        listActive: () => {
          markRootsStarted3();
          return rootsDeferred.promise;
        },
      },
      seriesRepo: { listActive: async () => [] },
      logger: logger3,
      isStillActive: () => active3,
    });
    await rootsStarted3;
    active3 = false;
    rootsDeferred.resolve([]);
    await run3;
    expect(logger3.getEntries()).toEqual([]);

    // 4. DB 取得失敗直後に false -> warn ログ出力を抑止
    const failDeferred = createDeferred<readonly DriveSyncRootRecord[]>();
    let markRootsStarted4!: () => void;
    const rootsStarted4 = new Promise<void>((resolve) => {
      markRootsStarted4 = resolve;
    });
    const logger4 = createDiagnosticLogger(10);
    let active4 = true;
    const run4 = reportStoragePersistenceAndSummary({
      driveSyncRootsRepo: {
        listActive: () => {
          markRootsStarted4();
          return failDeferred.promise;
        },
      },
      seriesRepo: { listActive: async () => [] },
      logger: logger4,
      isStillActive: () => active4,
    });
    await rootsStarted4;
    active4 = false;
    failDeferred.reject(new Error("aborted after unmount"));
    await run4;
    expect(logger4.getEntries()).toEqual([]);
  });
});
