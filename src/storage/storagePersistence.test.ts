import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createDiagnosticLogger,
  diagnosticLogger,
} from "../diagnostics/diagnosticLogger";
import { ExLibrisDatabase, db, resetTestDb } from "./db";
import type { DriveSyncRootsRepository } from "./repositories/driveSyncRootsRepository";
import type { SeriesRepository } from "./repositories/seriesRepository";
import {
  getStorageHealthSnapshot,
  resetStorageHealthState,
} from "./storageHealthStore";
import {
  collectStorageDiagnosticsSnapshot,
  refreshStorageDiagnostics,
  reportStoragePersistenceAndSummary,
  resolveStorageEstimate,
  resolveStoragePersistence,
} from "./storagePersistence";
import type {
  DriveSyncRootRecord,
  SeriesRecord,
  VolumeRecord,
  ZipIndexCacheRecord,
} from "./types";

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
  overrides: Partial<DriveSyncRootRecord> = {},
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
    ...overrides,
  };
}

function createSampleSeries(
  id: string,
  title: string,
  overrides: Partial<SeriesRecord> = {},
): SeriesRecord {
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
    ...overrides,
  };
}

function createSampleVolume(
  id: string,
  overrides: Partial<VolumeRecord> = {},
): VolumeRecord {
  return {
    id,
    seriesId: "s-1",
    volumeNumber: 1,
    volumeLabel: "第01巻",
    rawFileName: `${id}.cbz`,
    driveFileId: `df-${id}`,
    parentFolderId: "root-1",
    rootFolderId: "root-1",
    fileSize: 1_024,
    md5Checksum: "md5-1",
    driveModifiedTime: 1_000,
    coverBlob: null,
    coverStatus: "pending",
    coverCropMode: "auto",
    coverPageIndex: 0,
    coverUpdatedAt: null,
    isTrashed: 0,
    addedAt: 1_000,
    updatedAt: 1_000,
    ...overrides,
  };
}

function createSampleZipCache(cacheKey: string): ZipIndexCacheRecord {
  return {
    cacheKey,
    pageCount: 1,
    entries: [
      {
        pageIndex: 0,
        entryName: "001.jpg",
        entryNameByteLength: 7,
        compressionMethod: 0,
        compressedSize: 100,
        uncompressedSize: 100,
        localHeaderOffset: 0,
        physicalEnd: 200,
        crc32: 0x1234,
      },
    ],
    cachedAt: 1_000,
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

describe("storagePersistence", () => {
  beforeEach(async () => {
    diagnosticLogger.clear();
    resetStorageHealthState();
    await resetTestDb();
  });

  afterEach(async () => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    diagnosticLogger.clear();
    resetStorageHealthState();
    await resetTestDb();
  });

  it("resolveStoragePersistenceがpersist()/persisted()・未定義・例外をgranted/denied/unavailableへ正規化すること", async () => {
    // 1. persist() -> true / false
    vi.stubGlobal("navigator", {
      storage: { persist: vi.fn(async () => true) },
    });
    expect(await resolveStoragePersistence()).toBe("granted");

    vi.stubGlobal("navigator", {
      storage: { persist: vi.fn(async () => false) },
    });
    expect(await resolveStoragePersistence()).toBe("denied");

    // 2. persist 不在 -> persisted() -> true / false
    vi.stubGlobal("navigator", {
      storage: { persisted: vi.fn(async () => true) },
    });
    expect(await resolveStoragePersistence()).toBe("granted");

    vi.stubGlobal("navigator", {
      storage: { persisted: vi.fn(async () => false) },
    });
    expect(await resolveStoragePersistence()).toBe("denied");

    // 3. persist() / persisted() reject -> unavailable
    vi.stubGlobal("navigator", {
      storage: {
        persist: vi.fn(async () => {
          throw new Error("persist error");
        }),
      },
    });
    expect(await resolveStoragePersistence()).toBe("unavailable");

    vi.stubGlobal("navigator", {
      storage: {
        persisted: vi.fn(async () => {
          throw new Error("persisted error");
        }),
      },
    });
    expect(await resolveStoragePersistence()).toBe("unavailable");

    // 4. API 未定義 / navigator 未定義 / getter 例外 -> unavailable
    vi.stubGlobal("navigator", { storage: {} });
    expect(await resolveStoragePersistence()).toBe("unavailable");

    vi.stubGlobal("navigator", {});
    expect(await resolveStoragePersistence()).toBe("unavailable");

    vi.stubGlobal("navigator", undefined);
    expect(await resolveStoragePersistence()).toBe("unavailable");

    const brokenNavigator = {};
    Object.defineProperty(brokenNavigator, "storage", {
      get() {
        throw new Error("blocked");
      },
    });
    vi.stubGlobal("navigator", brokenNavigator);
    expect(await resolveStoragePersistence()).toBe("unavailable");
  });

  it("resolveStorageEstimateがnavigator.storage.estimate()から有限非負整数を抽出し未対応・異常値・例外時にnullを返すこと", async () => {
    vi.stubGlobal("navigator", {
      storage: {
        estimate: vi.fn(async () => ({
          usage: 123_456.9,
          quota: 987_654_321.2,
        })),
      },
    });
    expect(await resolveStorageEstimate()).toEqual({
      usageBytes: 123_456,
      quotaBytes: 987_654_321,
    });

    // 0 は有効、負値・NaN・Infinity・非数値・undefined は null
    vi.stubGlobal("navigator", {
      storage: {
        estimate: vi.fn(async () => ({
          usage: 0,
          quota: -1,
        })),
      },
    });
    expect(await resolveStorageEstimate()).toEqual({
      usageBytes: 0,
      quotaBytes: null,
    });

    vi.stubGlobal("navigator", {
      storage: {
        estimate: vi.fn(async () => ({
          usage: Number.NaN,
          quota: Number.POSITIVE_INFINITY,
        })),
      },
    });
    expect(await resolveStorageEstimate()).toEqual({
      usageBytes: null,
      quotaBytes: null,
    });

    vi.stubGlobal("navigator", {
      storage: {
        estimate: vi.fn(async () => undefined as unknown as StorageEstimate),
      },
    });
    expect(await resolveStorageEstimate()).toEqual({
      usageBytes: null,
      quotaBytes: null,
    });

    vi.stubGlobal("navigator", {
      storage: {
        estimate: vi.fn(async () => {
          throw new Error("estimate failed");
        }),
      },
    });
    expect(await resolveStorageEstimate()).toEqual({
      usageBytes: null,
      quotaBytes: null,
    });

    vi.stubGlobal("navigator", { storage: {} });
    expect(await resolveStorageEstimate()).toEqual({
      usageBytes: null,
      quotaBytes: null,
    });

    vi.stubGlobal("navigator", undefined);
    expect(await resolveStorageEstimate()).toEqual({
      usageBytes: null,
      quotaBytes: null,
    });
  });

  it("collectStorageDiagnosticsSnapshotがvolumes.toArray()を使わずカーソル走査で全件数を集計し破損行を除外・警告記録すること", async () => {
    const logger = createDiagnosticLogger(20);
    vi.stubGlobal("navigator", {
      storage: {
        persist: vi.fn(async () => true),
        estimate: vi.fn(async () => ({ usage: 50_000, quota: 1_000_000 })),
      },
    });

    await db.driveSyncRoots.bulkPut([
      createSampleRoot("r-normal", "通常館"),
      createSampleRoot("r-secret", "シークレット館", { isSecret: 1 }),
      createSampleRoot("r-deleted", "削除済み館", { deletedAt: 2_000 }),
      {
        ...createSampleRoot("r-corrupt", "破損館"),
        enabled: 9 as 0 | 1,
      },
    ]);
    await db.series.bulkPut([
      createSampleSeries("s-1", "作品1"),
      createSampleSeries("s-deleted", "削除作品", { deletedAt: 2_000 }),
      createSampleSeries("s-corrupt", ""),
    ]);
    await db.volumes.bulkPut([
      // 非ゴミ箱 + coverStatus=ready + coverBlob あり -> active + cached
      createSampleVolume("v-ready", {
        coverStatus: "ready",
        coverBlob: new Blob(["a"], { type: "image/webp" }),
        coverUpdatedAt: 2_000,
      }),
      // 非ゴミ箱 + coverStatus=ready だが coverBlob=null -> active + cached
      createSampleVolume("v-ready-no-blob", {
        coverStatus: "ready",
        coverBlob: null,
        coverUpdatedAt: 2_000,
      }),
      // 非ゴミ箱 + coverStatus=pending + coverBlob=null -> active のみ
      createSampleVolume("v-pending", {
        coverStatus: "pending",
        coverBlob: null,
      }),
      // 非ゴミ箱 + coverStatus=error + coverBlob=null -> active のみ（cachedCoverCount に含めない）
      createSampleVolume("v-error", {
        coverStatus: "error",
        coverBlob: null,
        coverUpdatedAt: 2_000,
      }),
      // ゴミ箱（旧 v0.6 残留）+ coverBlob あり -> active には含めず cachedCoverCount に含める
      createSampleVolume("v-trashed-with-blob", {
        isTrashed: 1,
        coverStatus: "pending",
        coverBlob: new Blob(["legacy"], { type: "image/webp" }),
      }),
      // 破損巻 -> 両方から除外し skipped 警告記録
      createSampleVolume("v-corrupt", {
        fileSize: -1,
        coverStatus: "ready",
        coverBlob: new Blob(["bad"], { type: "image/webp" }),
      }),
    ]);
    await db.zipIndexCache.bulkPut([
      createSampleZipCache("gdrive:df-1:md5-1"),
      createSampleZipCache("local:book.cbz:1024"),
    ]);

    const toArraySpy = vi.spyOn(db.volumes, "toArray");
    const eachSpy = vi.spyOn(db.volumes, "each");

    const snapshot = await collectStorageDiagnosticsSnapshot({
      logger,
      now: () => 55_000,
    });

    expect(toArraySpy).not.toHaveBeenCalled();
    expect(eachSpy).toHaveBeenCalledTimes(1);
    expect(snapshot).toEqual({
      dbVersion: 5,
      persistence: "granted",
      usageBytes: 50_000,
      quotaBytes: 1_000_000,
      counts: {
        activeRootCount: 2,
        activeSeriesCount: 1,
        activeVolumeCount: 4,
        cachedCoverCount: 3,
        zipIndexCacheCount: 2,
      },
      checkedAt: 55_000,
    });

    expect(logger.getEntries()).toEqual([
      expect.objectContaining({
        level: "warn",
        scope: "storage",
        message:
          "Storage corruption detected (table=driveSyncRoots, count=1, reason=invalid-record, action=skipped)",
      }),
      expect.objectContaining({
        level: "warn",
        scope: "storage",
        message:
          "Storage corruption detected (table=series, count=1, reason=invalid-record, action=skipped)",
      }),
      expect.objectContaining({
        level: "warn",
        scope: "storage",
        message:
          "Storage corruption detected (table=volumes, count=1, reason=invalid-record, action=skipped)",
      }),
    ]);

    // 引数省略時（既定 db / diagnosticLogger / Date.now）でも動作すること
    const defaultSnap = await collectStorageDiagnosticsSnapshot();
    expect(defaultSnap.dbVersion).toBe(5);
    expect(defaultSnap.counts.activeVolumeCount).toBe(4);
  });

  it("refreshStorageDiagnosticsが先頭でopenDatabaseSafelyを経由し障害維持・再計測回復・集計例外分類を正しくストア反映すること", async () => {
    const customDb = new ExLibrisDatabase("ExLibrisRefreshDiagnosticsTestDB");
    const logger = createDiagnosticLogger(20);
    vi.stubGlobal("navigator", {
      storage: {
        persist: vi.fn(async () => false),
        estimate: vi.fn(async () => ({ usage: 4_096, quota: 40_960 })),
      },
    });

    try {
      // 1. open 失敗 -> phase: "error", healthKind: "migration-error", errorCode: "VersionError"
      const openSpy = vi
        .spyOn(customDb, "open")
        .mockRejectedValueOnce(
          new DOMException("downgrade blocked", "VersionError"),
        );

      const errSnap = await refreshStorageDiagnostics({
        database: customDb,
        logger,
        now: () => 1_000,
      });
      expect(errSnap).toEqual({
        phase: "error",
        healthKind: "migration-error",
        dbVersion: 5,
        persistence: "denied",
        usageBytes: 4_096,
        quotaBytes: 40_960,
        counts: {
          activeRootCount: 0,
          activeSeriesCount: 0,
          activeVolumeCount: 0,
          cachedCoverCount: 0,
          zipIndexCacheCount: 0,
        },
        errorCode: "VersionError",
        lastCheckedAt: 1_000,
      });
      expect(getStorageHealthSnapshot()).toEqual(errSnap);

      // 2. open 成功で回復 -> phase: "ready", healthKind: "healthy", errorCode: null
      openSpy.mockRestore();
      await customDb.driveSyncRoots.put(createSampleRoot("r-1", "蔵書館"));
      const recoveredSnap = await refreshStorageDiagnostics({
        database: customDb,
        logger,
        now: () => 2_000,
      });
      expect(recoveredSnap).toEqual({
        phase: "ready",
        healthKind: "healthy",
        dbVersion: 5,
        persistence: "denied",
        usageBytes: 4_096,
        quotaBytes: 40_960,
        counts: {
          activeRootCount: 1,
          activeSeriesCount: 0,
          activeVolumeCount: 0,
          cachedCoverCount: 0,
          zipIndexCacheCount: 0,
        },
        errorCode: null,
        lastCheckedAt: 2_000,
      });

      // 3. open 成功後のテーブル読取で例外発生時は db-error を記録してクラッシュしないこと
      const failSnap = await refreshStorageDiagnostics({
        database: customDb,
        ...createRepos({
          listRoots: vi.fn(async () => {
            throw new DOMException("tx failed", "InvalidStateError");
          }),
        }),
        logger,
        now: () => 3_000,
      });
      expect(failSnap).toMatchObject({
        phase: "error",
        healthKind: "db-error",
        errorCode: "InvalidStateError",
        lastCheckedAt: 3_000,
      });
      expect(logger.getEntries()).toContainEqual(
        expect.objectContaining({
          level: "warn",
          scope: "storage",
          message:
            "Storage summary failed (db=v5, persisted=false, code=InvalidStateError)",
        }),
      );
    } finally {
      await customDb.delete();
    }

    // 引数省略時（既定 db / diagnosticLogger / Date.now）でも安全に再計測・ストア更新できること
    await db.driveSyncRoots.put(createSampleRoot("r-default", "既定館"));
    const defaultSnap = await refreshStorageDiagnostics();
    expect(defaultSnap?.phase).toBe("ready");
    expect(defaultSnap?.counts.activeRootCount).toBe(1);
    expect(getStorageHealthSnapshot()).toEqual(defaultSnap);
  });

  it("reportStoragePersistenceAndSummaryがusage/quota/volumes/covers/zipCacheを含む非機密1行要約ログを記録しopen失敗時はinfoログを抑止すること", async () => {
    const logger = createDiagnosticLogger(20);
    vi.stubGlobal("navigator", {
      storage: {
        persist: vi.fn(async () => true),
        estimate: vi.fn(async () => ({
          usage: 123_456,
          quota: 987_654_321,
        })),
      },
    });

    await db.volumes.bulkPut([
      createSampleVolume("v-1", {
        coverStatus: "ready",
        coverBlob: new Blob(["webp"], { type: "image/webp" }),
      }),
      createSampleVolume("v-2", {
        coverStatus: "pending",
        coverBlob: null,
      }),
    ]);
    await db.zipIndexCache.put(createSampleZipCache("gdrive:df-v-1:md5-1"));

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

    const snapshot = await reportStoragePersistenceAndSummary({
      driveSyncRootsRepo,
      seriesRepo,
      dbVersion: 5,
      logger,
      now: () => 10_000,
    });

    expect(snapshot?.phase).toBe("ready");
    expect(logger.getEntries()).toEqual([
      expect.objectContaining({
        level: "info",
        scope: "storage",
        message:
          "Storage initialized (db=v5, persisted=true, usage=123456, quota=987654321, roots=2, series=3, volumes=2, covers=1, zipCache=1)",
      }),
    ]);
    const report = logger.formatReport(new Date("2026-12-15T00:00:00.000Z"));
    expect(report).not.toContain("SecretFolderAlpha");
    expect(report).not.toContain("SecretComicTitle1");

    // usage/quota 取得不可時は unavailable 表記 + persisted=false/unavailable 表記
    const loggerUnavailable = createDiagnosticLogger(20);
    vi.stubGlobal("navigator", {
      storage: { persist: vi.fn(async () => false) },
    });
    resetStorageHealthState();
    await reportStoragePersistenceAndSummary({
      ...createRepos(),
      dbVersion: 5,
      logger: loggerUnavailable,
    });
    expect(loggerUnavailable.getEntries()[0]?.message).toBe(
      "Storage initialized (db=v5, persisted=false, usage=unavailable, quota=unavailable, roots=0, series=0, volumes=2, covers=1, zipCache=1)",
    );

    vi.stubGlobal("navigator", undefined);
    resetStorageHealthState();
    await reportStoragePersistenceAndSummary();
    expect(diagnosticLogger.getEntries()[0]?.message).toBe(
      "Storage initialized (db=v5, persisted=unavailable, usage=unavailable, quota=unavailable, roots=0, series=0, volumes=2, covers=1, zipCache=1)",
    );

    // open 失敗時は info 要約ログを出さず error のみ記録する
    const customFailDb = new ExLibrisDatabase("ExLibrisSummaryOpenFailDB");
    try {
      vi.spyOn(customFailDb, "open").mockRejectedValueOnce(
        new DOMException("open failed", "UnknownError"),
      );
      const failLogger = createDiagnosticLogger(10);
      const failed = await reportStoragePersistenceAndSummary({
        database: customFailDb,
        logger: failLogger,
      });
      expect(failed?.phase).toBe("error");
      expect(failLogger.getEntries().filter((e) => e.level === "info")).toEqual(
        [],
      );
    } finally {
      await customFailDb.delete();
    }
  });

  it("isStillActive()がfalseの場合、各await前後・open中・persist中・DB取得中・失敗時のいずれでも早期returnしログ出力とストア更新を抑止すること", async () => {
    // 1. 開始時点で既に false
    const persistSpy1 = vi.fn(async () => true);
    vi.stubGlobal("navigator", { storage: { persist: persistSpy1 } });
    const logger1 = createDiagnosticLogger(10);
    expect(
      await reportStoragePersistenceAndSummary({
        logger: logger1,
        isStillActive: () => false,
      }),
    ).toBeNull();
    expect(persistSpy1).not.toHaveBeenCalled();
    expect(logger1.getEntries()).toEqual([]);

    // 2. openDatabaseSafely() 完了直後に false
    const customDb2 = new ExLibrisDatabase("ExLibrisInactiveDuringOpenDB");
    try {
      const openGate = createDeferred<typeof customDb2>();
      let markOpenStarted!: () => void;
      const openStarted = new Promise<void>((resolve) => {
        markOpenStarted = resolve;
      });
      const originalOpen = customDb2.open.bind(customDb2);
      vi.spyOn(customDb2, "open").mockImplementationOnce((() => {
        markOpenStarted();
        return openGate.promise;
      }) as unknown as typeof customDb2.open);
      let active2 = true;
      const persistSpy2 = vi.fn(async () => true);
      vi.stubGlobal("navigator", { storage: { persist: persistSpy2 } });
      const logger2 = createDiagnosticLogger(10);
      const run2 = reportStoragePersistenceAndSummary({
        database: customDb2,
        logger: logger2,
        isStillActive: () => active2,
      });
      await openStarted;
      active2 = false;
      await originalOpen();
      openGate.resolve(customDb2);
      expect(await run2).toBeNull();
      expect(persistSpy2).not.toHaveBeenCalled();
      expect(logger2.getEntries()).toEqual([]);
    } finally {
      await customDb2.delete();
    }

    // 3. persist() 完了直後に false -> DB 参照・ログ出力をスキップ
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
    const listRoots3 = vi.fn(async () => []);
    const listSeries3 = vi.fn(async () => []);
    const logger3 = createDiagnosticLogger(10);
    let active3 = true;
    const run3 = reportStoragePersistenceAndSummary({
      driveSyncRootsRepo: { listActive: listRoots3 },
      seriesRepo: { listActive: listSeries3 },
      logger: logger3,
      isStillActive: () => active3,
    });
    await persistStarted;
    active3 = false;
    persistDeferred.resolve(true);
    expect(await run3).toBeNull();
    expect(listRoots3).not.toHaveBeenCalled();
    expect(listSeries3).not.toHaveBeenCalled();
    expect(logger3.getEntries()).toEqual([]);

    // 4. DB 取得成功直後に false -> info ログ出力を抑止
    vi.stubGlobal("navigator", {
      storage: { persist: vi.fn(async () => true) },
    });
    const rootsDeferred = createDeferred<readonly DriveSyncRootRecord[]>();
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
          return rootsDeferred.promise;
        },
      },
      seriesRepo: { listActive: async () => [] },
      logger: logger4,
      isStillActive: () => active4,
    });
    await rootsStarted4;
    active4 = false;
    rootsDeferred.resolve([]);
    expect(await run4).toBeNull();
    expect(logger4.getEntries()).toEqual([]);

    // 5. DB 取得失敗直後に false -> warn ログ出力を抑止
    const failDeferred = createDeferred<readonly DriveSyncRootRecord[]>();
    let markRootsStarted5!: () => void;
    const rootsStarted5 = new Promise<void>((resolve) => {
      markRootsStarted5 = resolve;
    });
    const logger5 = createDiagnosticLogger(10);
    let active5 = true;
    const run5 = reportStoragePersistenceAndSummary({
      driveSyncRootsRepo: {
        listActive: () => {
          markRootsStarted5();
          return failDeferred.promise;
        },
      },
      seriesRepo: { listActive: async () => [] },
      logger: logger5,
      isStillActive: () => active5,
    });
    await rootsStarted5;
    active5 = false;
    failDeferred.reject(new Error("aborted after unmount"));
    expect(await run5).toBeNull();
    expect(logger5.getEntries()).toEqual([]);
  });

  it("refreshStorageDiagnosticsがdatabase単位のFIFOキューで直列化され、先行計測の滞留中にDB更新と後発計測が重複しても古いスナップショットで巻き戻らないこと", async () => {
    const customDb = new ExLibrisDatabase("ExLibrisRefreshFifoOrderTestDB");
    const logger = createDiagnosticLogger(20);
    vi.stubGlobal("navigator", {
      storage: {
        persist: vi.fn(async () => true),
        estimate: vi.fn(async () => ({ usage: 8_192, quota: 81_920 })),
      },
    });

    try {
      await customDb.driveSyncRoots.put(createSampleRoot("r-1", "旧館"));
      await customDb.volumes.bulkPut([
        createSampleVolume("v-1", {
          coverStatus: "ready",
          coverBlob: new Blob(["c1"], { type: "image/webp" }),
          coverUpdatedAt: 1_000,
        }),
        createSampleVolume("v-2", {
          coverStatus: "ready",
          coverBlob: new Blob(["c2"], { type: "image/webp" }),
          coverUpdatedAt: 1_000,
        }),
      ]);

      const firstRootsDeferred =
        createDeferred<readonly DriveSyncRootRecord[]>();
      let markFirstRootsStarted!: () => void;
      const firstRootsStarted = new Promise<void>((resolve) => {
        markFirstRootsStarted = resolve;
      });
      let markFirstVolumesDone!: () => void;
      const firstVolumesDone = new Promise<void>((resolve) => {
        markFirstVolumesDone = resolve;
      });

      const originalEach = customDb.volumes.each.bind(customDb.volumes);
      vi.spyOn(customDb.volumes, "each").mockImplementationOnce((callback) =>
        originalEach(callback).then(() => {
          markFirstVolumesDone();
        }),
      );

      const completionOrder: string[] = [];
      const firstRun = refreshStorageDiagnostics({
        database: customDb,
        driveSyncRootsRepo: {
          listActive: () => {
            markFirstRootsStarted();
            return firstRootsDeferred.promise;
          },
        },
        seriesRepo: { listActive: async () => [] },
        logger,
        now: () => 1_000,
      }).then((snap) => {
        completionOrder.push("first");
        return snap;
      });

      await Promise.all([firstRootsStarted, firstVolumesDone]);

      // 先行計測の滞留中にルート解除・表紙キャッシュクリアが発生した状態を再現
      await customDb.driveSyncRoots.clear();
      await customDb.volumes.toCollection().modify({
        coverBlob: null,
        coverStatus: "pending",
        coverUpdatedAt: null,
      });

      let secondCompleted = false;
      const secondRun = refreshStorageDiagnostics({
        database: customDb,
        logger,
        now: () => 2_000,
      }).then((snap) => {
        secondCompleted = true;
        completionOrder.push("second");
        return snap;
      });

      // 先行計測が完了するまで後発計測は待機すること
      await new Promise((resolve) => setTimeout(resolve, 15));
      expect(secondCompleted).toBe(false);

      firstRootsDeferred.resolve([createSampleRoot("r-1", "旧館")]);
      const [firstSnap, secondSnap] = await Promise.all([firstRun, secondRun]);

      expect(completionOrder).toEqual(["first", "second"]);
      expect(firstSnap?.counts).toMatchObject({
        activeRootCount: 1,
        cachedCoverCount: 2,
      });
      expect(firstSnap?.lastCheckedAt).toBe(1_000);
      expect(secondSnap?.counts).toMatchObject({
        activeRootCount: 0,
        cachedCoverCount: 0,
      });
      expect(secondSnap?.lastCheckedAt).toBe(2_000);
      expect(getStorageHealthSnapshot()).toEqual(secondSnap);
    } finally {
      await customDb.delete();
    }
  });

  it("refreshStorageDiagnosticsのキュー待機中に後発呼び出しのisStillActive()がfalseになった場合、順番取得後に即nullを返してI/Oとストア更新を行わないこと", async () => {
    const customDb = new ExLibrisDatabase("ExLibrisRefreshFifoInactiveTestDB");
    const logger = createDiagnosticLogger(20);
    const persistSpy = vi.fn(async () => true);
    const estimateSpy = vi.fn(async () => ({ usage: 1_024, quota: 10_240 }));
    vi.stubGlobal("navigator", {
      storage: {
        persist: persistSpy,
        estimate: estimateSpy,
      },
    });

    try {
      await customDb.driveSyncRoots.put(createSampleRoot("r-1", "維持館"));
      const openSpy = vi.spyOn(customDb, "open");

      const firstRootsDeferred =
        createDeferred<readonly DriveSyncRootRecord[]>();
      let markFirstRootsStarted!: () => void;
      const firstRootsStarted = new Promise<void>((resolve) => {
        markFirstRootsStarted = resolve;
      });

      const firstRun = refreshStorageDiagnostics({
        database: customDb,
        driveSyncRootsRepo: {
          listActive: () => {
            markFirstRootsStarted();
            return firstRootsDeferred.promise;
          },
        },
        seriesRepo: { listActive: async () => [] },
        logger,
        now: () => 1_000,
      });

      await firstRootsStarted;

      let secondActive = true;
      const secondListRoots = vi.fn(async () => []);
      const secondRun = refreshStorageDiagnostics({
        database: customDb,
        driveSyncRootsRepo: { listActive: secondListRoots },
        seriesRepo: { listActive: async () => [] },
        logger,
        now: () => 2_000,
        isStillActive: () => secondActive,
      });

      // キュー待機中に非アクティブ化
      secondActive = false;

      firstRootsDeferred.resolve([createSampleRoot("r-1", "維持館")]);
      const [firstSnap, secondSnap] = await Promise.all([firstRun, secondRun]);

      expect(firstSnap?.phase).toBe("ready");
      expect(firstSnap?.counts.activeRootCount).toBe(1);
      expect(firstSnap?.lastCheckedAt).toBe(1_000);
      expect(secondSnap).toBeNull();
      expect(openSpy).toHaveBeenCalledTimes(1);
      expect(persistSpy).toHaveBeenCalledTimes(1);
      expect(estimateSpy).toHaveBeenCalledTimes(1);
      expect(secondListRoots).not.toHaveBeenCalled();
      expect(getStorageHealthSnapshot()).toEqual(firstSnap);

      // キュー解放後の次回呼び出しは正常に実行できること
      const thirdSnap = await refreshStorageDiagnostics({
        database: customDb,
        logger,
        now: () => 3_000,
      });
      expect(thirdSnap?.lastCheckedAt).toBe(3_000);
      expect(getStorageHealthSnapshot()).toEqual(thirdSnap);
    } finally {
      await customDb.delete();
    }
  });
});
