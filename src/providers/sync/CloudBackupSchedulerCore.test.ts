import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createDiagnosticLogger } from "../../diagnostics/diagnosticLogger";
import { ExLibrisDatabase, resetTestDb } from "../../storage/db";
import { DexieCloudBackupSettingsRepository } from "../../storage/repositories/cloudBackupSettingsRepository";
import {
  INITIAL_STORAGE_HEALTH_SNAPSHOT,
  type StorageHealthSnapshot,
} from "../../storage/storageHealthStore";
import type {
  DriveSyncRootRecord,
  SeriesRecord,
  VolumeRecord,
} from "../../storage/types";
import {
  BACKUP_AUTO_DEBOUNCE_MS,
  BACKUP_AUTO_KEEP_COUNT,
  BACKUP_AUTO_MIN_INTERVAL_MS,
  BACKUP_MANUAL_KEEP_COUNT,
  CloudBackupSchedulerCore,
  NoopCloudBackupScheduler,
  compareBackupMetadataDesc,
} from "./CloudBackupSchedulerCore";
import {
  decompressAndParseBackup,
  readRawBackupSourceFromDatabase,
} from "./backupFormat";
import { CloudBackupError } from "./cloudBackupErrors";
import { MockDriveAppDataClient } from "./mockDriveAppDataClient";
import type {
  CloudBackupMetadata,
  CloudBackupProgressSnapshot,
  DriveAppDataClient,
} from "./types";

function makeHealthyStorage(): StorageHealthSnapshot {
  return {
    ...INITIAL_STORAGE_HEALTH_SNAPSHOT,
    phase: "ready",
    healthKind: "healthy",
  };
}

function makeRoot(
  overrides: Partial<DriveSyncRootRecord> = {},
): DriveSyncRootRecord {
  return {
    folderId: "root-1",
    folderName: "SECRET-FOLDER-NAME",
    displayName: "SECRET-WING-DISPLAY",
    iconPreset: "manga",
    themePreset: "amber",
    enabled: 1,
    metadataFetchEnabled: 1,
    isSecret: 0,
    addedAt: 100,
    updatedAt: 200,
    deletedAt: null,
    ...overrides,
  };
}

function makeSeries(overrides: Partial<SeriesRecord> = {}): SeriesRecord {
  return {
    id: "series-1",
    title: "SECRET-SERIES-TITLE",
    titleReading: "ひみつ",
    authors: ["SECRET-AUTHOR"],
    publisher: "出版社",
    label: "レーベル",
    tags: [],
    synopsis: "",
    publicationStatus: "ongoing",
    knownTotalVolumes: 3,
    externalIds: {},
    metadataStatus: "resolved",
    sourceTitleKeys: ["ひみつ"],
    metadataLocked: false,
    representativeVolumeId: null,
    readerPresetJson: null,
    lastReadAt: null,
    addedAt: 100,
    updatedAt: 200,
    deletedAt: null,
    ...overrides,
  };
}

function makeVolume(overrides: Partial<VolumeRecord> = {}): VolumeRecord {
  return {
    id: "vol-1",
    seriesId: "series-1",
    volumeNumber: 1,
    volumeLabel: "第01巻",
    rawFileName: "secret_01.cbz",
    driveFileId: "df-1",
    parentFolderId: "root-1",
    rootFolderId: "root-1",
    fileSize: 1000,
    md5Checksum: "md5-1",
    driveModifiedTime: 300,
    coverBlob: null,
    coverStatus: "pending",
    coverCropMode: "auto",
    coverPageIndex: 0,
    coverUpdatedAt: null,
    isTrashed: 0,
    addedAt: 100,
    updatedAt: 200,
    ...overrides,
  };
}

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("CloudBackupSchedulerCore", () => {
  const testDb = new ExLibrisDatabase("ExLibrisCloudBackupSchedulerTestDB");

  beforeEach(async () => {
    await resetTestDb(testDb);
    await testDb.driveSyncRoots.put(makeRoot());
    await testDb.series.put(makeSeries());
    await testDb.volumes.put(makeVolume());
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
    vi.setSystemTime(2_000_000);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  function createHarness(
    overrides: {
      driveAppDataClient?: DriveAppDataClient;
      getStorageHealth?: () => StorageHealthSnapshot;
      now?: () => number;
    } = {},
  ) {
    const mockClient = new MockDriveAppDataClient();
    const settingsRepo = new DexieCloudBackupSettingsRepository(testDb);
    const logger = createDiagnosticLogger(100);
    let seq = 0;
    const scheduler = new CloudBackupSchedulerCore({
      driveAppDataClient: overrides.driveAppDataClient ?? mockClient,
      cloudBackupSettingsRepo: settingsRepo,
      readBackupSource: () => readRawBackupSourceFromDatabase(testDb),
      getStorageHealth: overrides.getStorageHealth ?? makeHealthyStorage,
      appVersion: "0.7.0",
      logger,
      now: overrides.now ?? (() => Date.now()),
      idGenerator: () => `id${String(++seq).padStart(6, "0")}`,
    });
    return { scheduler, mockClient, settingsRepo, logger };
  }

  it("定数値が仕様通りであること", () => {
    expect(BACKUP_AUTO_DEBOUNCE_MS).toBe(5_000);
    expect(BACKUP_AUTO_MIN_INTERVAL_MS).toBe(900_000);
    expect(BACKUP_AUTO_KEEP_COUNT).toBe(3);
    expect(BACKUP_MANUAL_KEEP_COUNT).toBe(2);
  });

  it("5sデバウンス・contentHash重複抑止・非汚染updatedAt・非機密[backup]ログを満たすこと (AC-BK-05, AC-BK-08, AC-BK-10)", async () => {
    const { scheduler, mockClient, settingsRepo, logger } = createHarness();
    const snapshots: CloudBackupProgressSnapshot[] = [];
    const unsubscribe = scheduler.subscribeProgress((s) => snapshots.push(s));

    scheduler.notifyDataChanged();
    await vi.advanceTimersByTimeAsync(3_000);
    scheduler.requestAutoBackup("drive-sync-completed");
    await vi.advanceTimersByTimeAsync(4_999);
    expect(await mockClient.listBackups()).toHaveLength(0);

    await vi.advanceTimersByTimeAsync(1);
    await vi.waitFor(async () => {
      expect(await mockClient.listBackups()).toHaveLength(1);
    });
    const uploaded = await mockClient.listBackups();
    expect(uploaded[0]?.kind).toBe("auto");
    await vi.waitFor(() => {
      expect(scheduler.getSnapshot().phase).toBe("completed");
    });
    expect((await settingsRepo.getSettings()).lastSuccessKind).toBe("auto");

    // 展開・復元パーサーで往復検証
    const rawBytes = mockClient.getRawBytes(uploaded[0]!.fileId)!;
    const envelope = await decompressAndParseBackup(rawBytes);
    expect(envelope.contentHash).toBe(uploaded[0]!.contentHash);

    // 業務テーブル updatedAt / deletedAt 非汚染
    expect((await testDb.driveSyncRoots.get("root-1"))?.updatedAt).toBe(200);
    expect((await testDb.series.get("series-1"))?.updatedAt).toBe(200);
    expect((await testDb.volumes.get("vol-1"))?.updatedAt).toBe(200);

    // 15m 経過後でも無変更なら通信ゼロで skipped-unchanged
    vi.setSystemTime(Date.now() + BACKUP_AUTO_MIN_INTERVAL_MS + 1_000);
    const uploadSpy = vi.spyOn(mockClient, "uploadBackup");
    scheduler.requestAutoBackup("app-resume");
    await vi.advanceTimersByTimeAsync(BACKUP_AUTO_DEBOUNCE_MS);
    await vi.waitFor(() => {
      expect(
        logger
          .getEntries()
          .some((e) => e.detail?.includes("skipped-unchanged")),
      ).toBe(true);
    });
    expect(uploadSpy).not.toHaveBeenCalled();

    // [backup] ログに機密情報・タイトル・フォルダ名・シークレット有無が一切含まれないこと
    const report = logger.formatReport();
    expect(report).not.toContain("SECRET-SERIES-TITLE");
    expect(report).not.toContain("SECRET-FOLDER-NAME");
    expect(report).not.toContain("SECRET-WING-DISPLAY");
    expect(report).not.toContain("SECRET-AUTHOR");
    expect(report).not.toContain("isSecret");
    expect(report).not.toContain("includesSecretWings");

    expect(snapshots.length).toBeGreaterThan(0);
    unsubscribe();
    scheduler.dispose();
  });

  it("pause/resumeで全6種理由・タイマー破棄時ダーティ保持・autoBackupEnabled=false維持を保証すること (AC-BK-08)", async () => {
    const { scheduler, mockClient, settingsRepo } = createHarness();

    // autoBackupEnabled=false 中の要求はアップロードせずダーティフラグを維持
    await settingsRepo.setAutoBackupEnabled(false);
    scheduler.requestAutoBackup("data-changed");
    await vi.advanceTimersByTimeAsync(BACKUP_AUTO_DEBOUNCE_MS);
    expect(await mockClient.listBackups()).toHaveLength(0);

    // 有効化してタイマー予約中に pause("reader") -> タイマー破棄しつつダーティ保持
    await settingsRepo.setAutoBackupEnabled(true);
    scheduler.pause("drive-sync");
    scheduler.pause("missing-scope");
    scheduler.pause("unauthenticated");
    scheduler.pause("storage-maintenance");
    scheduler.pause("test-harness");
    scheduler.resume("drive-sync");
    scheduler.resume("missing-scope");
    scheduler.resume("unauthenticated");
    scheduler.resume("storage-maintenance");
    scheduler.resume("test-harness");
    // まだタイマー完了前
    await vi.advanceTimersByTimeAsync(2_000);
    scheduler.pause("reader");
    expect(scheduler.getSnapshot().pauseReasons).toEqual(["reader"]);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await mockClient.listBackups()).toHaveLength(0);

    // 未保持の理由 resume は no-op
    scheduler.resume("drive-sync");
    // reader 解除で自動再スケジュールされて 5s 後にアップロードされる
    scheduler.resume("reader");
    await vi.advanceTimersByTimeAsync(BACKUP_AUTO_DEBOUNCE_MS);
    await vi.waitFor(async () => {
      expect(await mockClient.listBackups()).toHaveLength(1);
    });
    scheduler.dispose();
  });

  it("15分最小間隔スロットリングと端末時計巻き戻りクランプが動作すること (AC-BK-08)", async () => {
    const { scheduler, mockClient, settingsRepo } = createHarness();

    await settingsRepo.recordBackupSuccess({
      lastSuccessAt: 2_000_000,
      lastSuccessKind: "auto",
      lastSuccessByteSize: 100,
      lastSuccessContentHash: "f".repeat(64),
      lastSuccessCounts: {
        roots: 1,
        series: 1,
        volumes: 1,
        progress: 0,
        collections: 0,
        seriesCollections: 0,
        bookmarks: 0,
      },
    });

    // 時計が 10 秒過去へ巻き戻っても初回トレーリング待機は 900_000ms にクランプされる
    vi.setSystemTime(1_990_000);
    scheduler.requestAutoBackup("data-changed");
    await vi.advanceTimersByTimeAsync(BACKUP_AUTO_DEBOUNCE_MS); // t = 1_995_000
    expect(await mockClient.listBackups()).toHaveLength(0);

    // 900_000ms 経過 (t = 2_895_000) では lastSuccessAt=2_000_000 から 895_000ms のため再予約(残5_000ms)
    await vi.advanceTimersByTimeAsync(BACKUP_AUTO_MIN_INTERVAL_MS);
    expect(await mockClient.listBackups()).toHaveLength(0);

    // さらに 5_000ms (t = 2_900_000、非クランプ時の 2_905_000 より前) でアップロード完了
    await vi.advanceTimersByTimeAsync(5_000);
    await vi.waitFor(async () => {
      expect(await mockClient.listBackups()).toHaveLength(1);
    });
    scheduler.dispose();
  });

  it("空DB/シークレット除外後空DB/非healthyDBでautoはサイレント非エラー・manualはエラー返却すること (AC-BK-08)", async () => {
    const unhealthyStorage: StorageHealthSnapshot = {
      ...INITIAL_STORAGE_HEALTH_SNAPSHOT,
      phase: "error",
      healthKind: "db-error",
    };
    const unhealthyHarness = createHarness({
      getStorageHealth: () => unhealthyStorage,
    });

    // 非 healthy: auto はサイレント、manual は skipped-unhealthy
    unhealthyHarness.scheduler.requestAutoBackup("app-resume");
    await vi.advanceTimersByTimeAsync(BACKUP_AUTO_DEBOUNCE_MS);
    await vi.waitFor(() => {
      expect(
        unhealthyHarness.logger
          .getEntries()
          .some((e) => e.detail?.includes("STORAGE_UNHEALTHY")),
      ).toBe(true);
    });
    expect(unhealthyHarness.scheduler.getSnapshot().phase).toBe("idle");

    const unhealthyRes = await unhealthyHarness.scheduler.runManualBackup();
    expect(unhealthyRes).toEqual({
      status: "skipped-unhealthy",
      errorCode: "STORAGE_UNHEALTHY",
    });
    expect(unhealthyHarness.scheduler.getSnapshot().phase).toBe("error");
    unhealthyHarness.scheduler.dispose();

    // healthy + シークレット館のみ登録 + includeSecretWings=false -> EMPTY_DB_SKIPPED
    const emptyHarness = createHarness({
      getStorageHealth: makeHealthyStorage,
    });
    await resetTestDb(testDb);
    await testDb.driveSyncRoots.put(makeRoot({ isSecret: 1 }));
    await testDb.series.put(makeSeries());
    await testDb.volumes.put(makeVolume());
    await emptyHarness.settingsRepo.setIncludeSecretWings(false);

    emptyHarness.scheduler.requestAutoBackup("data-changed");
    await vi.advanceTimersByTimeAsync(BACKUP_AUTO_DEBOUNCE_MS);
    await vi.waitFor(() => {
      expect(
        emptyHarness.logger
          .getEntries()
          .some((e) => e.detail?.includes("EMPTY_DB_SKIPPED")),
      ).toBe(true);
    });
    expect(emptyHarness.scheduler.getSnapshot().phase).toBe("idle");

    const emptyManual = await emptyHarness.scheduler.runManualBackup();
    expect(emptyManual).toEqual({
      status: "skipped-empty-db",
      errorCode: "EMPTY_DB_SKIPPED",
    });
    expect(emptyHarness.scheduler.getSnapshot().errorMessage).toBe(
      "バックアップ対象データがありません",
    );
    expect(emptyHarness.scheduler.getSnapshot().errorMessage).not.toMatch(
      /シークレット|secret/i,
    );
    emptyHarness.scheduler.dispose();
  });

  it("Upload-Before-Deleteで自動3/手動2を別枠ローテーションし結果整合性遅延・削除失敗にも耐えること (AC-BK-07)", async () => {
    const { scheduler, mockClient, logger } = createHarness();

    // 自動 4 回 (各々内容を変更して hash スキップ回避)
    for (let i = 1; i <= 4; i += 1) {
      vi.setSystemTime(2_000_000 + i * (BACKUP_AUTO_MIN_INTERVAL_MS + 10_000));
      await testDb.series.update("series-1", { title: `作品${i}` });
      scheduler.requestAutoBackup("data-changed");
      await vi.advanceTimersByTimeAsync(BACKUP_AUTO_DEBOUNCE_MS);
      await vi.waitFor(() => {
        expect(
          logger.getEntries().filter((e) => e.message === "Backup completed")
            .length,
        ).toBe(i);
      });
    }
    const autoAfter4 = (await mockClient.listBackups()).filter(
      (b) => b.kind === "auto",
    );
    expect(autoAfter4).toHaveLength(3);

    // 手動 3 回 (自動 3 世代を押し出さないこと)
    for (let i = 1; i <= 3; i += 1) {
      vi.setSystemTime(10_000_000 + i * 1_000);
      await scheduler.runManualBackup();
    }
    const allAfterManual = await mockClient.listBackups();
    expect(allAfterManual.filter((b) => b.kind === "auto")).toHaveLength(3);
    expect(allAfterManual.filter((b) => b.kind === "manual")).toHaveLength(2);

    // 直前アップロードが listBackups に未反映でも uploaded.fileId を重複排除マージして最古削除
    const lagClient: DriveAppDataClient = {
      listBackups: vi
        .fn()
        .mockResolvedValue(allAfterManual.filter((b) => b.kind === "manual")),
      uploadBackup: vi.fn().mockImplementation(async (input) => ({
        fileId: "lagged-new-manual",
        name: input.fileName,
        kind: input.kind,
        schemaVersion: 1,
        appVersion: input.appVersion,
        createdAt: input.createdAt,
        byteSize: input.gzipBytes.byteLength,
        contentHash: input.contentHash,
        counts: input.counts,
      })),
      downloadBackup: vi.fn().mockResolvedValue(new Uint8Array()),
      deleteBackup: vi.fn().mockRejectedValueOnce(new Error("delete fail")),
      listCoverFiles: vi.fn(async () => []),
      uploadCoverFile: vi.fn(),
      downloadCoverFile: vi.fn(async () => new Uint8Array()),
      deleteCoverFile: vi.fn(async () => undefined),
    };
    const lagHarness = createHarness({ driveAppDataClient: lagClient });
    vi.setSystemTime(20_000_000);
    const lagRes = await lagHarness.scheduler.runManualBackup();
    expect(lagRes.status).toBe("uploaded");
    expect(lagClient.deleteBackup).toHaveBeenCalledTimes(1);
    expect(lagHarness.logger.getEntries().some((e) => e.level === "warn")).toBe(
      true,
    );

    // listBackups 一時失敗でもアップロード自体は成功扱い
    const listFailClient: DriveAppDataClient = {
      listBackups: vi.fn().mockRejectedValueOnce(new Error("list fail")),
      uploadBackup: vi.fn().mockImplementation(async (input) => ({
        fileId: "manual-ok",
        name: input.fileName,
        kind: input.kind,
        schemaVersion: 1,
        appVersion: input.appVersion,
        createdAt: input.createdAt,
        byteSize: input.gzipBytes.byteLength,
        contentHash: input.contentHash,
        counts: input.counts,
      })),
      downloadBackup: vi.fn().mockResolvedValue(new Uint8Array()),
      deleteBackup: vi.fn(),
      listCoverFiles: vi.fn(async () => []),
      uploadCoverFile: vi.fn(),
      downloadCoverFile: vi.fn(async () => new Uint8Array()),
      deleteCoverFile: vi.fn(async () => undefined),
    };
    const listFailHarness = createHarness({
      driveAppDataClient: listFailClient,
    });
    expect((await listFailHarness.scheduler.runManualBackup()).status).toBe(
      "uploaded",
    );

    // uploadBackup 失敗時は既存世代を削除しない
    mockClient.queueNextUploadError(
      new CloudBackupError("NETWORK_ERROR", "upload failed"),
    );
    const failRes = await scheduler.runManualBackup();
    expect(failRes).toEqual({ status: "error", errorCode: "NETWORK_ERROR" });
    expect(await mockClient.listBackups()).toHaveLength(5);
    expect(logger.getEntries().some((e) => e.level === "error")).toBe(true);

    scheduler.dispose();
    lagHarness.scheduler.dispose();
    listFailHarness.scheduler.dispose();
  });

  it("自動実行中の手動バックアップがAbortController中断・activeJobId世代ガード・Single-Flightで優先実行されること (AC-BK-08)", async () => {
    const autoUploadStarted = createDeferred<void>();
    const autoUploadGate = createDeferred<CloudBackupMetadata>();
    let autoSignalAborted = false;
    let callCount = 0;

    const client: DriveAppDataClient = {
      listBackups: vi.fn().mockResolvedValue([]),
      uploadBackup: vi.fn().mockImplementation(async (input, signal) => {
        callCount += 1;
        if (callCount === 1) {
          autoUploadStarted.resolve();
          signal?.addEventListener("abort", () => {
            autoSignalAborted = true;
            autoUploadGate.reject(new DOMException("Aborted", "AbortError"));
          });
          return autoUploadGate.promise;
        }
        return {
          fileId: `manual-${callCount}`,
          name: input.fileName,
          kind: input.kind,
          schemaVersion: 1,
          appVersion: input.appVersion,
          createdAt: input.createdAt,
          byteSize: input.gzipBytes.byteLength,
          contentHash: input.contentHash,
          counts: input.counts,
        };
      }),
      downloadBackup: vi.fn().mockResolvedValue(new Uint8Array()),
      deleteBackup: vi.fn().mockResolvedValue(undefined),
      listCoverFiles: vi.fn(async () => []),
      uploadCoverFile: vi.fn(),
      downloadCoverFile: vi.fn(async () => new Uint8Array()),
      deleteCoverFile: vi.fn(async () => undefined),
    };

    const { scheduler } = createHarness({ driveAppDataClient: client });
    scheduler.requestAutoBackup("data-changed");
    await vi.advanceTimersByTimeAsync(BACKUP_AUTO_DEBOUNCE_MS);
    await autoUploadStarted.promise;

    // 同時手動実行は Single-Flight で同一 Promise に合流
    const manual1 = scheduler.runManualBackup();
    const manual2 = scheduler.runManualBackup();
    const [res1, res2] = await Promise.all([manual1, manual2]);

    expect(autoSignalAborted).toBe(true);
    expect(res1.status).toBe("uploaded");
    expect(res2).toEqual(res1);
    expect(scheduler.getSnapshot().phase).toBe("completed");
    expect(scheduler.getSnapshot().lastSuccessKind).toBe("manual");

    // resetForTest / dispose 後は安全に初期化・停止されること
    await scheduler.resetForTest();
    expect(scheduler.getSnapshot().phase).toBe("idle");
    scheduler.dispose();
    scheduler.requestAutoBackup("app-resume");
    expect((await scheduler.runManualBackup()).status).toBe("aborted");
  });

  it("自動バックアップの各非同期境界でのpause中断・自動エラー非error化・手動中断・既定idGeneratorを処理すること (AC-BK-08)", async () => {
    // 1. 既定 idGenerator・自動アップロード失敗（phase を error にしない）
    const autoFailClient = new MockDriveAppDataClient();
    autoFailClient.queueNextUploadError(new Error("raw failure"));
    const logger = createDiagnosticLogger(50);
    const settingsRepo = new DexieCloudBackupSettingsRepository(testDb);
    const autoFailScheduler = new CloudBackupSchedulerCore({
      driveAppDataClient: autoFailClient,
      cloudBackupSettingsRepo: settingsRepo,
      readBackupSource: () => readRawBackupSourceFromDatabase(testDb),
      getStorageHealth: makeHealthyStorage,
      appVersion: "0.7.0",
      logger,
    });
    autoFailScheduler.requestAutoBackup("data-changed");
    await vi.advanceTimersByTimeAsync(BACKUP_AUTO_DEBOUNCE_MS);
    await vi.waitFor(() => {
      expect(
        logger.getEntries().some((e) => e.message === "Auto backup failed"),
      ).toBe(true);
    });
    expect(autoFailScheduler.getSnapshot().phase).toBe("idle");
    autoFailScheduler.dispose();

    // 2. pause 中のタイマー発火・getSettings 中 pause・readBackupSource 中 abort・buildPayload 後 abort・compress 中 abort
    const settingsGate =
      createDeferred<
        Awaited<ReturnType<DexieCloudBackupSettingsRepository["getSettings"]>>
      >();
    const settingsPausedScheduler = new CloudBackupSchedulerCore({
      driveAppDataClient: new MockDriveAppDataClient(),
      cloudBackupSettingsRepo: {
        getSettings: vi.fn().mockImplementation(() => settingsGate.promise),
        setAutoBackupEnabled: vi.fn(),
        setIncludeSecretWings: vi.fn(),
        setCoverBackupEnabled: vi.fn(),
        recordBackupSuccess: vi.fn(),
        clearLastBackupSuccess: vi.fn(),
        recordCoverBackupSuccess: vi.fn(),
        clearLastCoverBackupSuccess: vi.fn(),
      },
      readBackupSource: () => readRawBackupSourceFromDatabase(testDb),
      getStorageHealth: makeHealthyStorage,
      appVersion: "0.7.0",
      logger,
    });
    settingsPausedScheduler.requestAutoBackup("data-changed");
    await vi.advanceTimersByTimeAsync(BACKUP_AUTO_DEBOUNCE_MS);
    settingsPausedScheduler.pause("reader");
    settingsGate.resolve({
      autoBackupEnabled: true,
      includeSecretWings: true,
      coverBackupEnabled: true,
      lastSuccessAt: null,
      lastSuccessKind: null,
      lastSuccessByteSize: null,
      lastSuccessContentHash: null,
      lastSuccessCounts: null,
      lastCoverBackupAt: null,
      lastCoverBackupCount: null,
      lastCoverBackupBytes: null,
    });
    await vi.waitFor(() => {
      expect(settingsPausedScheduler.getSnapshot().pauseReasons).toEqual([
        "reader",
      ]);
    });
    settingsPausedScheduler.dispose();

    // readBackupSource 中に abort
    const readGate =
      createDeferred<
        Awaited<ReturnType<typeof readRawBackupSourceFromDatabase>>
      >();
    const readAbortScheduler = new CloudBackupSchedulerCore({
      driveAppDataClient: new MockDriveAppDataClient(),
      cloudBackupSettingsRepo: settingsRepo,
      readBackupSource: () => readGate.promise,
      getStorageHealth: makeHealthyStorage,
      appVersion: "0.7.0",
      logger,
    });
    readAbortScheduler.requestAutoBackup("data-changed");
    await vi.advanceTimersByTimeAsync(BACKUP_AUTO_DEBOUNCE_MS);
    await vi.waitFor(() => {
      expect(readAbortScheduler.getSnapshot().phase).toBe("idle");
    });
    readAbortScheduler.pause("reader");
    readGate.resolve(await readRawBackupSourceFromDatabase(testDb));
    readAbortScheduler.dispose();

    // 手動実行中の dispose -> aborted / 進行中自動がある状態で dispose -> manual aborted
    const slowAutoGate = createDeferred<CloudBackupMetadata>();
    const slowAutoStarted = createDeferred<void>();
    const disposeDuringManualClient: DriveAppDataClient = {
      listBackups: vi.fn().mockResolvedValue([]),
      uploadBackup: vi.fn().mockImplementation(async (_input, signal) => {
        slowAutoStarted.resolve();
        signal?.addEventListener("abort", () => {
          slowAutoGate.reject(new DOMException("Aborted", "AbortError"));
        });
        return slowAutoGate.promise;
      }),
      downloadBackup: vi.fn().mockResolvedValue(new Uint8Array()),
      deleteBackup: vi.fn().mockResolvedValue(undefined),
      listCoverFiles: vi.fn(async () => []),
      uploadCoverFile: vi.fn(),
      downloadCoverFile: vi.fn(async () => new Uint8Array()),
      deleteCoverFile: vi.fn(async () => undefined),
    };
    const disposeScheduler = new CloudBackupSchedulerCore({
      driveAppDataClient: disposeDuringManualClient,
      cloudBackupSettingsRepo: settingsRepo,
      readBackupSource: () => readRawBackupSourceFromDatabase(testDb),
      getStorageHealth: makeHealthyStorage,
      appVersion: "0.7.0",
      logger,
    });
    disposeScheduler.requestAutoBackup("data-changed");
    await vi.advanceTimersByTimeAsync(BACKUP_AUTO_DEBOUNCE_MS);
    await slowAutoStarted.promise;
    const manualPromise = disposeScheduler.runManualBackup();
    disposeScheduler.dispose();
    expect(await manualPromise).toEqual({ status: "aborted" });

    // 手動 uploadBackup 中の abort
    const manualUploadStarted = createDeferred<void>();
    const manualUploadGate = createDeferred<CloudBackupMetadata>();
    const manualAbortClient: DriveAppDataClient = {
      listBackups: vi.fn().mockResolvedValue([]),
      uploadBackup: vi.fn().mockImplementation(async (_input, signal) => {
        manualUploadStarted.resolve();
        signal?.addEventListener("abort", () => {
          manualUploadGate.reject(new DOMException("Aborted", "AbortError"));
        });
        return manualUploadGate.promise;
      }),
      downloadBackup: vi.fn().mockResolvedValue(new Uint8Array()),
      deleteBackup: vi.fn().mockResolvedValue(undefined),
      listCoverFiles: vi.fn(async () => []),
      uploadCoverFile: vi.fn(),
      downloadCoverFile: vi.fn(async () => new Uint8Array()),
      deleteCoverFile: vi.fn(async () => undefined),
    };
    const manualAbortScheduler = new CloudBackupSchedulerCore({
      driveAppDataClient: manualAbortClient,
      cloudBackupSettingsRepo: settingsRepo,
      readBackupSource: () => readRawBackupSourceFromDatabase(testDb),
      getStorageHealth: makeHealthyStorage,
      appVersion: "0.7.0",
      logger,
    });
    const mPromise = manualAbortScheduler.runManualBackup();
    await manualUploadStarted.promise;
    await manualAbortScheduler.resetForTest();
    expect(await mPromise).toEqual({ status: "aborted" });

    // 手動実行での非 CloudBackupError -> NETWORK_ERROR
    const rawManualFailClient = new MockDriveAppDataClient();
    rawManualFailClient.queueNextUploadError(new Error("raw manual err"));
    const rawManualFailScheduler = new CloudBackupSchedulerCore({
      driveAppDataClient: rawManualFailClient,
      cloudBackupSettingsRepo: settingsRepo,
      readBackupSource: () => readRawBackupSourceFromDatabase(testDb),
      getStorageHealth: makeHealthyStorage,
      appVersion: "0.7.0",
      logger,
    });
    expect(await rawManualFailScheduler.runManualBackup()).toEqual({
      status: "error",
      errorCode: "NETWORK_ERROR",
    });
    rawManualFailScheduler.dispose();

    // ローテーション時の createdAt 同値タイブレーク (fileId 降順) と delete エラー
    const tieClient: DriveAppDataClient = {
      listBackups: vi.fn().mockResolvedValue([
        {
          fileId: "m-d",
          name: "d",
          kind: "manual",
          schemaVersion: 1,
          appVersion: "0.7.0",
          createdAt: 5_000_000,
          byteSize: 10,
          contentHash: "c".repeat(64),
          counts: {
            roots: 1,
            series: 1,
            volumes: 1,
            progress: 0,
            collections: 0,
            seriesCollections: 0,
            bookmarks: 0,
          },
        },
        {
          fileId: "m-a",
          name: "a",
          kind: "manual",
          schemaVersion: 1,
          appVersion: "0.7.0",
          createdAt: 5_000_000,
          byteSize: 10,
          contentHash: "a".repeat(64),
          counts: {
            roots: 1,
            series: 1,
            volumes: 1,
            progress: 0,
            collections: 0,
            seriesCollections: 0,
            bookmarks: 0,
          },
        },
        {
          fileId: "m-c",
          name: "c",
          kind: "manual",
          schemaVersion: 1,
          appVersion: "0.7.0",
          createdAt: 5_000_000,
          byteSize: 10,
          contentHash: "b".repeat(64),
          counts: {
            roots: 1,
            series: 1,
            volumes: 1,
            progress: 0,
            collections: 0,
            seriesCollections: 0,
            bookmarks: 0,
          },
        },
      ]),
      uploadBackup: vi.fn().mockImplementation(async (input) => ({
        fileId: "m-b",
        name: input.fileName,
        kind: "manual",
        schemaVersion: 1,
        appVersion: input.appVersion,
        createdAt: 5_000_000,
        byteSize: input.gzipBytes.byteLength,
        contentHash: input.contentHash,
        counts: input.counts,
      })),
      downloadBackup: vi.fn().mockResolvedValue(new Uint8Array()),
      deleteBackup: vi.fn().mockResolvedValue(undefined),
      listCoverFiles: vi.fn(async () => []),
      uploadCoverFile: vi.fn(),
      downloadCoverFile: vi.fn(async () => new Uint8Array()),
      deleteCoverFile: vi.fn(async () => undefined),
    };
    const tieScheduler = new CloudBackupSchedulerCore({
      driveAppDataClient: tieClient,
      cloudBackupSettingsRepo: settingsRepo,
      readBackupSource: () => readRawBackupSourceFromDatabase(testDb),
      getStorageHealth: makeHealthyStorage,
      appVersion: "0.7.0",
      logger,
    });
    vi.setSystemTime(5_000_000);
    expect((await tieScheduler.runManualBackup()).status).toBe("uploaded");
    expect(tieClient.deleteBackup).toHaveBeenCalledWith(
      "m-c",
      expect.any(AbortSignal),
    );
    expect(tieClient.deleteBackup).toHaveBeenCalledWith(
      "m-a",
      expect.any(AbortSignal),
    );
    tieScheduler.dispose();
  });

  it("完全空DBガード・既定logger・pause中requestAutoBackup・手動実行中タイマーガード・各工程abortを処理すること (AC-BK-08)", async () => {
    // 1. 完全空DB (preFilterActiveRoots=0 && preFilterActiveSeries=0) + 既定 logger
    await resetTestDb(testDb);
    const defaultLoggerScheduler = new CloudBackupSchedulerCore({
      driveAppDataClient: new MockDriveAppDataClient(),
      cloudBackupSettingsRepo: new DexieCloudBackupSettingsRepository(testDb),
      readBackupSource: () => readRawBackupSourceFromDatabase(testDb),
      getStorageHealth: makeHealthyStorage,
      appVersion: "0.7.0",
    });
    expect(await defaultLoggerScheduler.runManualBackup()).toEqual({
      status: "skipped-empty-db",
      errorCode: "EMPTY_DB_SKIPPED",
    });
    // pause 中の requestAutoBackup
    defaultLoggerScheduler.pause("reader");
    defaultLoggerScheduler.requestAutoBackup("data-changed");
    defaultLoggerScheduler.dispose();

    // 2. 手動実行中に 5s デバウンスタイマーが発火してもスキップされること
    await testDb.driveSyncRoots.put(makeRoot());
    await testDb.series.put(makeSeries());
    await testDb.volumes.put(makeVolume());
    const manualGate = createDeferred<CloudBackupMetadata>();
    const manualStarted = createDeferred<void>();
    const gateClient: DriveAppDataClient = {
      listBackups: vi.fn().mockResolvedValue([]),
      uploadBackup: vi.fn().mockImplementation(async () => {
        manualStarted.resolve();
        return manualGate.promise;
      }),
      downloadBackup: vi.fn().mockResolvedValue(new Uint8Array()),
      deleteBackup: vi.fn().mockResolvedValue(undefined),
      listCoverFiles: vi.fn(async () => []),
      uploadCoverFile: vi.fn(),
      downloadCoverFile: vi.fn(async () => new Uint8Array()),
      deleteCoverFile: vi.fn(async () => undefined),
    };
    const settingsRepo = new DexieCloudBackupSettingsRepository(testDb);
    const overlapScheduler = new CloudBackupSchedulerCore({
      driveAppDataClient: gateClient,
      cloudBackupSettingsRepo: settingsRepo,
      readBackupSource: () => readRawBackupSourceFromDatabase(testDb),
      getStorageHealth: makeHealthyStorage,
      appVersion: "0.7.0",
    });
    const manualTask = overlapScheduler.runManualBackup();
    await manualStarted.promise;
    overlapScheduler.requestAutoBackup("data-changed");
    await vi.advanceTimersByTimeAsync(BACKUP_AUTO_DEBOUNCE_MS);
    expect(gateClient.uploadBackup).toHaveBeenCalledTimes(1);
    manualGate.resolve({
      fileId: "m-done",
      name: "done",
      kind: "manual",
      schemaVersion: 1,
      appVersion: "0.7.0",
      createdAt: 2_000_000,
      byteSize: 10,
      contentHash: "c".repeat(64),
      counts: {
        roots: 1,
        series: 1,
        volumes: 1,
        progress: 0,
        collections: 0,
        seriesCollections: 0,
        bookmarks: 0,
      },
    });
    expect((await manualTask).status).toBe("uploaded");
    overlapScheduler.dispose();

    // 3. readBackupSource / buildBackupPayload(digest) / compressBackupText 完了直後の stale abort 分岐
    vi.setSystemTime(Date.now() + BACKUP_AUTO_MIN_INTERVAL_MS + 10_000);
    const readDone = createDeferred<void>();
    const readAbortScheduler = new CloudBackupSchedulerCore({
      driveAppDataClient: new MockDriveAppDataClient(),
      cloudBackupSettingsRepo: settingsRepo,
      readBackupSource: async () => {
        const src = await readRawBackupSourceFromDatabase(testDb);
        readAbortScheduler.pause("reader");
        readDone.resolve();
        return src;
      },
      getStorageHealth: makeHealthyStorage,
      appVersion: "0.7.0",
    });
    readAbortScheduler.requestAutoBackup("data-changed");
    await vi.advanceTimersByTimeAsync(BACKUP_AUTO_DEBOUNCE_MS);
    await readDone.promise;
    readAbortScheduler.dispose();

    const digestDone = createDeferred<void>();
    const origDigest = globalThis.crypto.subtle.digest.bind(
      globalThis.crypto.subtle,
    );
    const digestScheduler = new CloudBackupSchedulerCore({
      driveAppDataClient: new MockDriveAppDataClient(),
      cloudBackupSettingsRepo: settingsRepo,
      readBackupSource: () => readRawBackupSourceFromDatabase(testDb),
      getStorageHealth: makeHealthyStorage,
      appVersion: "0.7.0",
    });
    const digestSpy = vi
      .spyOn(globalThis.crypto.subtle, "digest")
      .mockImplementationOnce(async (alg, data) => {
        const res = await origDigest(alg, data);
        digestScheduler.pause("reader");
        digestDone.resolve();
        return res;
      });
    digestScheduler.requestAutoBackup("data-changed");
    await vi.advanceTimersByTimeAsync(BACKUP_AUTO_DEBOUNCE_MS);
    await digestDone.promise;
    digestSpy.mockRestore();
    digestScheduler.dispose();

    const compressMod = await import("./backupCompression");
    const compressDone = createDeferred<void>();
    const compressScheduler = new CloudBackupSchedulerCore({
      driveAppDataClient: new MockDriveAppDataClient(),
      cloudBackupSettingsRepo: settingsRepo,
      readBackupSource: () => readRawBackupSourceFromDatabase(testDb),
      getStorageHealth: makeHealthyStorage,
      appVersion: "0.7.0",
    });
    const compressSpy = vi
      .spyOn(compressMod, "compressBackupText")
      .mockImplementationOnce(async () => {
        compressScheduler.pause("reader");
        compressDone.resolve();
        return new Uint8Array([1, 2, 3]);
      });
    compressScheduler.requestAutoBackup("data-changed");
    await vi.advanceTimersByTimeAsync(BACKUP_AUTO_DEBOUNCE_MS);
    await compressDone.promise;
    compressSpy.mockRestore();
    compressScheduler.dispose();
  });

  it("Round1指摘: 実行中ジョブpause直後のresume・実行中タイマー発火・rotateBackupsのAbortError非ログ・手動各工程stale中断を検証すること (AC-BK-07, AC-BK-08)", async () => {
    const settingsRepo = new DexieCloudBackupSettingsRepository(testDb);
    const logger = createDiagnosticLogger(50);

    // 1. [P1] 実行中自動ジョブの pause() 直後（abort .finally() 完了前）に resume() を呼んでも再スケジュールされること
    const autoStarted1 = createDeferred<void>();
    const autoGate1 = createDeferred<CloudBackupMetadata>();
    let uploadCall = 0;
    const raceClient1: DriveAppDataClient = {
      listBackups: vi.fn().mockResolvedValue([]),
      uploadBackup: vi.fn().mockImplementation(async (input, signal) => {
        uploadCall += 1;
        if (uploadCall === 1) {
          autoStarted1.resolve();
          signal?.addEventListener("abort", () => {
            autoGate1.reject(new DOMException("Aborted", "AbortError"));
          });
          return autoGate1.promise;
        }
        return {
          fileId: "rescheduled-ok",
          name: input.fileName,
          kind: input.kind,
          schemaVersion: 1,
          appVersion: input.appVersion,
          createdAt: input.createdAt,
          byteSize: input.gzipBytes.byteLength,
          contentHash: input.contentHash,
          counts: input.counts,
        };
      }),
      downloadBackup: vi.fn().mockResolvedValue(new Uint8Array()),
      deleteBackup: vi.fn().mockResolvedValue(undefined),
      listCoverFiles: vi.fn(async () => []),
      uploadCoverFile: vi.fn(),
      downloadCoverFile: vi.fn(async () => new Uint8Array()),
      deleteCoverFile: vi.fn(async () => undefined),
    };
    const raceScheduler1 = new CloudBackupSchedulerCore({
      driveAppDataClient: raceClient1,
      cloudBackupSettingsRepo: settingsRepo,
      readBackupSource: () => readRawBackupSourceFromDatabase(testDb),
      getStorageHealth: makeHealthyStorage,
      appVersion: "0.7.0",
      logger,
    });
    raceScheduler1.requestAutoBackup("data-changed");
    await vi.advanceTimersByTimeAsync(BACKUP_AUTO_DEBOUNCE_MS);
    await autoStarted1.promise;
    // abort の .finally() 完了前に同期で pause -> resume
    raceScheduler1.pause("reader");
    raceScheduler1.resume("reader");
    await vi.waitFor(() => {
      expect(raceScheduler1.getSnapshot().phase).toBe("idle");
    });
    await vi.advanceTimersByTimeAsync(BACKUP_AUTO_DEBOUNCE_MS);
    await vi.waitFor(() => {
      expect(raceClient1.uploadBackup).toHaveBeenCalledTimes(2);
    });
    raceScheduler1.dispose();

    // 2. [P1] 手動ジョブ実行中にデバウンスタイマーが発火し、先行ジョブが失敗で終了しても再スケジュールされること
    vi.setSystemTime(Date.now() + BACKUP_AUTO_MIN_INTERVAL_MS + 10_000);
    const manualFailStarted = createDeferred<void>();
    const manualFailGate = createDeferred<CloudBackupMetadata>();
    let raceCall2 = 0;
    const raceClient2: DriveAppDataClient = {
      listBackups: vi.fn().mockResolvedValue([]),
      uploadBackup: vi.fn().mockImplementation(async (input) => {
        raceCall2 += 1;
        if (raceCall2 === 1) {
          manualFailStarted.resolve();
          return manualFailGate.promise;
        }
        return {
          fileId: "auto-after-manual-fail",
          name: input.fileName,
          kind: input.kind,
          schemaVersion: 1,
          appVersion: input.appVersion,
          createdAt: input.createdAt,
          byteSize: input.gzipBytes.byteLength,
          contentHash: input.contentHash,
          counts: input.counts,
        };
      }),
      downloadBackup: vi.fn().mockResolvedValue(new Uint8Array()),
      deleteBackup: vi.fn().mockResolvedValue(undefined),
      listCoverFiles: vi.fn(async () => []),
      uploadCoverFile: vi.fn(),
      downloadCoverFile: vi.fn(async () => new Uint8Array()),
      deleteCoverFile: vi.fn(async () => undefined),
    };
    const raceScheduler2 = new CloudBackupSchedulerCore({
      driveAppDataClient: raceClient2,
      cloudBackupSettingsRepo: settingsRepo,
      readBackupSource: () => readRawBackupSourceFromDatabase(testDb),
      getStorageHealth: makeHealthyStorage,
      appVersion: "0.7.0",
      logger,
    });
    // 別ハッシュになるよう作品名を変更して未成功状態へ
    await testDb.series.update("series-1", { title: "再スケジュール対象作品" });
    const failingManual = raceScheduler2.runManualBackup();
    await manualFailStarted.promise;
    raceScheduler2.requestAutoBackup("data-changed");
    await vi.advanceTimersByTimeAsync(BACKUP_AUTO_DEBOUNCE_MS);
    expect(raceClient2.uploadBackup).toHaveBeenCalledTimes(1);
    manualFailGate.reject(new CloudBackupError("NETWORK_ERROR", "fail"));
    expect(await failingManual).toEqual({
      status: "error",
      errorCode: "NETWORK_ERROR",
    });
    await vi.advanceTimersByTimeAsync(BACKUP_AUTO_DEBOUNCE_MS);
    await vi.waitFor(() => {
      expect(raceClient2.uploadBackup).toHaveBeenCalledTimes(2);
    });
    raceScheduler2.dispose();

    // 3. [P2] rotateBackups の listBackups / deleteBackup 中 AbortError は warn ログを出さず早期終了すること
    const rotateLogger = createDiagnosticLogger(50);
    const listAbortClient: DriveAppDataClient = {
      listBackups: vi
        .fn()
        .mockRejectedValueOnce(new DOMException("Aborted", "AbortError")),
      uploadBackup: vi.fn().mockImplementation(async (input) => ({
        fileId: "u-list-abort",
        name: input.fileName,
        kind: input.kind,
        schemaVersion: 1,
        appVersion: input.appVersion,
        createdAt: input.createdAt,
        byteSize: input.gzipBytes.byteLength,
        contentHash: input.contentHash,
        counts: input.counts,
      })),
      downloadBackup: vi.fn().mockResolvedValue(new Uint8Array()),
      deleteBackup: vi.fn(),
      listCoverFiles: vi.fn(async () => []),
      uploadCoverFile: vi.fn(),
      downloadCoverFile: vi.fn(async () => new Uint8Array()),
      deleteCoverFile: vi.fn(async () => undefined),
    };
    const listAbortScheduler = new CloudBackupSchedulerCore({
      driveAppDataClient: listAbortClient,
      cloudBackupSettingsRepo: settingsRepo,
      readBackupSource: () => readRawBackupSourceFromDatabase(testDb),
      getStorageHealth: makeHealthyStorage,
      appVersion: "0.7.0",
      logger: rotateLogger,
    });
    expect((await listAbortScheduler.runManualBackup()).status).toBe(
      "uploaded",
    );
    expect(rotateLogger.getEntries().filter((e) => e.level === "warn")).toEqual(
      [],
    );
    listAbortScheduler.dispose();

    const oldBackups: CloudBackupMetadata[] = [1, 2, 3].map((idx) => ({
      fileId: `old-${idx}`,
      name: `old-${idx}`,
      kind: "manual",
      schemaVersion: 1,
      appVersion: "0.7.0",
      createdAt: 1_000 + idx,
      byteSize: 10,
      contentHash: "d".repeat(64),
      counts: {
        roots: 1,
        series: 1,
        volumes: 1,
        progress: 0,
        collections: 0,
        seriesCollections: 0,
        bookmarks: 0,
      },
    }));
    const deleteAbortClient: DriveAppDataClient = {
      listBackups: vi.fn().mockResolvedValue(oldBackups),
      uploadBackup: vi.fn().mockImplementation(async (input) => ({
        fileId: "u-del-abort",
        name: input.fileName,
        kind: input.kind,
        schemaVersion: 1,
        appVersion: input.appVersion,
        createdAt: 5_000_000,
        byteSize: input.gzipBytes.byteLength,
        contentHash: input.contentHash,
        counts: input.counts,
      })),
      downloadBackup: vi.fn().mockResolvedValue(new Uint8Array()),
      deleteBackup: vi
        .fn()
        .mockRejectedValueOnce(new DOMException("Aborted", "AbortError")),
      listCoverFiles: vi.fn(async () => []),
      uploadCoverFile: vi.fn(),
      downloadCoverFile: vi.fn(async () => new Uint8Array()),
      deleteCoverFile: vi.fn(async () => undefined),
    };
    const deleteAbortScheduler = new CloudBackupSchedulerCore({
      driveAppDataClient: deleteAbortClient,
      cloudBackupSettingsRepo: settingsRepo,
      readBackupSource: () => readRawBackupSourceFromDatabase(testDb),
      getStorageHealth: makeHealthyStorage,
      appVersion: "0.7.0",
      logger: rotateLogger,
    });
    expect((await deleteAbortScheduler.runManualBackup()).status).toBe(
      "uploaded",
    );
    expect(deleteAbortClient.deleteBackup).toHaveBeenCalledTimes(1);
    expect(rotateLogger.getEntries().filter((e) => e.level === "warn")).toEqual(
      [],
    );
    deleteAbortScheduler.dispose();

    // 4. [P2] runManualJob の getSettings / readBackupSource / buildBackupPayload / compressBackupText 各境界での isJobStale 中断
    const manualSettingsAbortScheduler = new CloudBackupSchedulerCore({
      driveAppDataClient: new MockDriveAppDataClient(),
      cloudBackupSettingsRepo: {
        getSettings: vi.fn().mockImplementation(async () => {
          manualSettingsAbortScheduler.dispose();
          return settingsRepo.getSettings();
        }),
        setAutoBackupEnabled: vi.fn(),
        setIncludeSecretWings: vi.fn(),
        setCoverBackupEnabled: vi.fn(),
        recordBackupSuccess: vi.fn(),
        clearLastBackupSuccess: vi.fn(),
        recordCoverBackupSuccess: vi.fn(),
        clearLastCoverBackupSuccess: vi.fn(),
      },
      readBackupSource: () => readRawBackupSourceFromDatabase(testDb),
      getStorageHealth: makeHealthyStorage,
      appVersion: "0.7.0",
      logger,
    });
    expect(await manualSettingsAbortScheduler.runManualBackup()).toEqual({
      status: "aborted",
    });

    const manualReadAbortScheduler = new CloudBackupSchedulerCore({
      driveAppDataClient: new MockDriveAppDataClient(),
      cloudBackupSettingsRepo: settingsRepo,
      readBackupSource: async () => {
        const src = await readRawBackupSourceFromDatabase(testDb);
        manualReadAbortScheduler.dispose();
        return src;
      },
      getStorageHealth: makeHealthyStorage,
      appVersion: "0.7.0",
      logger,
    });
    expect(await manualReadAbortScheduler.runManualBackup()).toEqual({
      status: "aborted",
    });

    const origDigest = globalThis.crypto.subtle.digest.bind(
      globalThis.crypto.subtle,
    );
    const manualDigestAbortScheduler = new CloudBackupSchedulerCore({
      driveAppDataClient: new MockDriveAppDataClient(),
      cloudBackupSettingsRepo: settingsRepo,
      readBackupSource: () => readRawBackupSourceFromDatabase(testDb),
      getStorageHealth: makeHealthyStorage,
      appVersion: "0.7.0",
      logger,
    });
    const mDigestSpy = vi
      .spyOn(globalThis.crypto.subtle, "digest")
      .mockImplementationOnce(async (alg, data) => {
        const res = await origDigest(alg, data);
        manualDigestAbortScheduler.dispose();
        return res;
      });
    expect(await manualDigestAbortScheduler.runManualBackup()).toEqual({
      status: "aborted",
    });
    mDigestSpy.mockRestore();

    const compressMod = await import("./backupCompression");
    const manualCompressAbortScheduler = new CloudBackupSchedulerCore({
      driveAppDataClient: new MockDriveAppDataClient(),
      cloudBackupSettingsRepo: settingsRepo,
      readBackupSource: () => readRawBackupSourceFromDatabase(testDb),
      getStorageHealth: makeHealthyStorage,
      appVersion: "0.7.0",
      logger,
    });
    const mCompressSpy = vi
      .spyOn(compressMod, "compressBackupText")
      .mockImplementationOnce(async () => {
        manualCompressAbortScheduler.dispose();
        return new Uint8Array([1, 2, 3]);
      });
    expect(await manualCompressAbortScheduler.runManualBackup()).toEqual({
      status: "aborted",
    });
    mCompressSpy.mockRestore();

    // 5. skipped-unchanged 評価中（digest 中）に変更通知が到着した場合は再評価しても無変更ならアップロードしないこと（R1-09）
    const skipClient = new MockDriveAppDataClient();
    const skipScheduler = new CloudBackupSchedulerCore({
      driveAppDataClient: skipClient,
      cloudBackupSettingsRepo: settingsRepo,
      readBackupSource: () => readRawBackupSourceFromDatabase(testDb),
      getStorageHealth: makeHealthyStorage,
      appVersion: "0.7.0",
      logger,
    });
    expect((await skipScheduler.runManualBackup()).status).toBe("uploaded");
    vi.setSystemTime(Date.now() + BACKUP_AUTO_MIN_INTERVAL_MS + 10_000);
    const skipTimerArmed = createDeferred<void>();
    const skipDigestSpy = vi
      .spyOn(globalThis.crypto.subtle, "digest")
      .mockImplementationOnce(async (alg, data) => {
        const res = await origDigest(alg, data);
        skipScheduler.requestAutoBackup("data-changed");
        skipTimerArmed.resolve();
        return res;
      });
    const uploadSpyAfterSkip = vi.spyOn(skipClient, "uploadBackup");
    skipScheduler.requestAutoBackup("app-resume");
    await vi.advanceTimersByTimeAsync(BACKUP_AUTO_DEBOUNCE_MS);
    await skipTimerArmed.promise;
    await vi.advanceTimersByTimeAsync(BACKUP_AUTO_DEBOUNCE_MS);
    expect(uploadSpyAfterSkip).not.toHaveBeenCalled();
    skipDigestSpy.mockRestore();
    skipScheduler.dispose();
  });

  it("NoopCloudBackupSchedulerの全メソッドが安全に動作すること", async () => {
    const noop = new NoopCloudBackupScheduler();
    expect(noop.getSnapshot()).toEqual({
      phase: "idle",
      activeKind: null,
      pauseReasons: [],
      lastSuccessAt: null,
      lastSuccessKind: null,
      lastSuccessByteSize: null,
      lastSuccessCounts: null,
      errorCode: null,
      errorMessage: null,
    });
    const unsubscribe = noop.subscribeProgress(() => {});
    expect(typeof unsubscribe).toBe("function");
    unsubscribe();
    noop.pause("reader");
    noop.resume("reader");
    noop.requestAutoBackup("data-changed");
    noop.notifyDataChanged();
    expect(await noop.runManualBackup()).toEqual({
      status: "skipped-disabled",
    });
    await expect(noop.resetForTest()).resolves.toBeUndefined();
    await expect(noop.waitForIdle()).resolves.toBeUndefined();
    await expect(
      noop.applyRestoredBaseline({
        lastSuccessAt: 1000,
        lastSuccessKind: "manual",
        lastSuccessByteSize: 128,
        lastSuccessContentHash: "a".repeat(64),
        lastSuccessCounts: {
          roots: 1,
          series: 1,
          volumes: 1,
          progress: 0,
          collections: 0,
          seriesCollections: 0,
          bookmarks: 0,
        },
      }),
    ).resolves.toBeUndefined();
    await expect(noop.clearLastSuccess()).resolves.toBeUndefined();
    noop.dispose();
  });

  it("waitForIdleがアイドル即時解決・auto中断待機・manual完了待機を行うこと (AC-BK-08, AC-BK-14)", async () => {
    vi.useFakeTimers();
    try {
      await testDb.driveSyncRoots.put(makeRoot());
      await testDb.series.put(makeSeries());
      await testDb.volumes.put(makeVolume());

      let resolveAutoUpload!: (meta: CloudBackupMetadata) => void;
      let autoAborted = false;
      let resolveManualUpload!: (meta: CloudBackupMetadata) => void;
      const client: DriveAppDataClient = {
        listBackups: vi.fn().mockResolvedValue([]),
        uploadBackup: vi.fn().mockImplementation(async (input, signal) => {
          if (input.kind === "auto") {
            return new Promise<CloudBackupMetadata>((resolve, reject) => {
              resolveAutoUpload = resolve;
              signal?.addEventListener(
                "abort",
                () => {
                  autoAborted = true;
                  reject(new DOMException("Aborted", "AbortError"));
                },
                { once: true },
              );
            });
          }
          return new Promise<CloudBackupMetadata>((resolve) => {
            resolveManualUpload = resolve;
          });
        }),
        downloadBackup: vi.fn().mockResolvedValue(new Uint8Array()),
        deleteBackup: vi.fn().mockResolvedValue(undefined),
        listCoverFiles: vi.fn(async () => []),
        uploadCoverFile: vi.fn(),
        downloadCoverFile: vi.fn(async () => new Uint8Array()),
        deleteCoverFile: vi.fn(async () => undefined),
      };

      const harness = createHarness({ driveAppDataClient: client });
      // 1. アイドル時は即時解決
      await expect(harness.scheduler.waitForIdle()).resolves.toBeUndefined();

      // 2. auto 実行中に pause("storage-maintenance") -> waitForIdle() で中断・収束を待機
      harness.scheduler.requestAutoBackup("data-changed");
      await vi.advanceTimersByTimeAsync(BACKUP_AUTO_DEBOUNCE_MS);
      await vi.waitFor(() => {
        expect(client.uploadBackup).toHaveBeenCalledTimes(1);
      });

      let autoIdleSettled = false;
      harness.scheduler.pause("storage-maintenance");
      const autoWait = harness.scheduler.waitForIdle().then(() => {
        autoIdleSettled = true;
      });
      await autoWait;
      expect(autoAborted).toBe(true);
      expect(autoIdleSettled).toBe(true);
      expect(resolveAutoUpload).toBeDefined();
      harness.scheduler.resume("storage-maintenance");

      // 3. manual 実行中は pause しても中断せず、完了まで waitForIdle() が待機
      const manualPromise = harness.scheduler.runManualBackup();
      await vi.waitFor(() => {
        expect(client.uploadBackup).toHaveBeenCalledTimes(2);
      });
      let manualIdleSettled = false;
      harness.scheduler.pause("storage-maintenance");
      const manualWait = harness.scheduler.waitForIdle().then(() => {
        manualIdleSettled = true;
      });
      await Promise.resolve();
      expect(manualIdleSettled).toBe(false);

      resolveManualUpload({
        fileId: "manual-done",
        name: "manual.json.gz",
        kind: "manual",
        schemaVersion: 1,
        appVersion: "0.7.0",
        createdAt: 5_000,
        byteSize: 100,
        contentHash: "e".repeat(64),
        counts: {
          roots: 1,
          series: 1,
          volumes: 1,
          progress: 0,
          collections: 0,
          seriesCollections: 0,
          bookmarks: 0,
        },
      });
      await manualWait;
      expect(manualIdleSettled).toBe(true);
      expect((await manualPromise).status).toBe("uploaded");
    } finally {
      vi.useRealTimers();
    }
  });

  it("applyRestoredBaselineがベースライン永続化・予約タイマーとダーティフラグ消去・非running時idle復帰・running時維持・disposed抑止を行うこと (AC-BK-08, AC-BK-14)", async () => {
    vi.useFakeTimers();
    try {
      await testDb.driveSyncRoots.put(makeRoot());
      await testDb.series.put(makeSeries());
      await testDb.volumes.put(makeVolume());

      const baselineCounts = {
        roots: 1,
        series: 2,
        volumes: 3,
        progress: 4,
        collections: 5,
        seriesCollections: 6,
        bookmarks: 7,
      };
      const baseline = {
        lastSuccessAt: 1_700_000_000_000,
        lastSuccessKind: "manual" as const,
        lastSuccessByteSize: 512,
        lastSuccessContentHash: "f".repeat(64),
        lastSuccessCounts: baselineCounts,
      };

      const harness = createHarness();
      // エラー状態＋予約タイマーありの状態を作る
      harness.mockClient.queueNextUploadError(
        new CloudBackupError("NETWORK_ERROR", "fail"),
      );
      await harness.scheduler.runManualBackup();
      expect(harness.scheduler.getSnapshot().phase).toBe("error");

      harness.scheduler.requestAutoBackup("data-changed");
      await harness.scheduler.applyRestoredBaseline(baseline);
      baselineCounts.roots = 999;

      const stored = await harness.settingsRepo.getSettings();
      expect(stored.lastSuccessAt).toBe(1_700_000_000_000);
      expect(stored.lastSuccessKind).toBe("manual");
      expect(stored.lastSuccessByteSize).toBe(512);
      expect(stored.lastSuccessContentHash).toBe("f".repeat(64));
      expect(stored.lastSuccessCounts?.roots).toBe(1);

      const snap = harness.scheduler.getSnapshot();
      expect(snap.phase).toBe("idle");
      expect(snap.lastSuccessAt).toBe(1_700_000_000_000);
      expect(snap.lastSuccessKind).toBe("manual");
      expect(snap.lastSuccessByteSize).toBe(512);
      expect(snap.lastSuccessCounts?.roots).toBe(1);
      expect(snap.errorCode).toBeNull();
      expect(snap.errorMessage).toBeNull();

      // 予約されていた自動バックアップ・ダーティフラグが消去され、pause/resume しても走らないこと
      await vi.advanceTimersByTimeAsync(BACKUP_AUTO_DEBOUNCE_MS + 100);
      expect(await harness.mockClient.listBackups()).toEqual([]);
      harness.scheduler.pause("reader");
      harness.scheduler.resume("reader");
      await vi.advanceTimersByTimeAsync(BACKUP_AUTO_DEBOUNCE_MS + 100);
      expect(await harness.mockClient.listBackups()).toEqual([]);

      // running 中に呼ばれた場合は phase: "running" を維持しつつ lastSuccess* を反映
      let resolveUpload!: (meta: CloudBackupMetadata) => void;
      const slowClient: DriveAppDataClient = {
        listBackups: vi.fn().mockResolvedValue([]),
        uploadBackup: vi.fn(
          () =>
            new Promise<CloudBackupMetadata>((resolve) => {
              resolveUpload = resolve;
            }),
        ),
        downloadBackup: vi.fn().mockResolvedValue(new Uint8Array()),
        deleteBackup: vi.fn().mockResolvedValue(undefined),
        listCoverFiles: vi.fn(async () => []),
        uploadCoverFile: vi.fn(),
        downloadCoverFile: vi.fn(async () => new Uint8Array()),
        deleteCoverFile: vi.fn(async () => undefined),
      };
      const runningHarness = createHarness({ driveAppDataClient: slowClient });
      const manualTask = runningHarness.scheduler.runManualBackup();
      await vi.waitFor(() => {
        expect(slowClient.uploadBackup).toHaveBeenCalledTimes(1);
      });
      await runningHarness.scheduler.applyRestoredBaseline(baseline);
      expect(runningHarness.scheduler.getSnapshot().phase).toBe("running");
      expect(runningHarness.scheduler.getSnapshot().lastSuccessByteSize).toBe(
        512,
      );
      resolveUpload({
        fileId: "m-2",
        name: "m2.json.gz",
        kind: "manual",
        schemaVersion: 1,
        appVersion: "0.7.0",
        createdAt: 2_000,
        byteSize: 200,
        contentHash: "a".repeat(64),
        counts: baseline.lastSuccessCounts,
      });
      await manualTask;

      // disposed 後はスナップショット通知を行わないこと
      const listener = vi.fn();
      runningHarness.scheduler.subscribeProgress(listener);
      runningHarness.scheduler.dispose();
      await runningHarness.scheduler.applyRestoredBaseline(baseline);
      expect(listener).not.toHaveBeenCalled();

      // recordBackupSuccess 失敗時も予約タイマー・ダーティフラグが消去され、resume 後に重複自動バックアップが発火しないこと
      const failRepo = new DexieCloudBackupSettingsRepository(testDb);
      vi.spyOn(failRepo, "recordBackupSuccess").mockRejectedValueOnce(
        new Error("persist baseline failed"),
      );
      const failClient = new MockDriveAppDataClient();
      const failScheduler = new CloudBackupSchedulerCore({
        driveAppDataClient: failClient,
        cloudBackupSettingsRepo: failRepo,
        readBackupSource: () => readRawBackupSourceFromDatabase(testDb),
        getStorageHealth: makeHealthyStorage,
        appVersion: "0.7.0",
      });
      failScheduler.requestAutoBackup("data-changed");
      failScheduler.pause("storage-maintenance");
      await expect(
        failScheduler.applyRestoredBaseline(baseline),
      ).rejects.toThrow("persist baseline failed");
      failScheduler.resume("storage-maintenance");
      await vi.advanceTimersByTimeAsync(BACKUP_AUTO_DEBOUNCE_MS + 100);
      expect(await failClient.listBackups()).toEqual([]);
      failScheduler.dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it("storage-maintenance 一時停止中は新規 runManualBackup() が skipped-paused で抑止されること (AC-BK-08, AC-BK-14)", async () => {
    await testDb.driveSyncRoots.put(makeRoot());
    await testDb.series.put(makeSeries());
    await testDb.volumes.put(makeVolume());

    const harness = createHarness();
    harness.scheduler.pause("storage-maintenance");
    expect(await harness.scheduler.runManualBackup()).toEqual({
      status: "skipped-paused",
    });
    expect(await harness.mockClient.listBackups()).toEqual([]);

    harness.scheduler.resume("storage-maintenance");
    expect((await harness.scheduler.runManualBackup()).status).toBe("uploaded");
  });

  it("R1-01: ベースライン未確立かつ既存auto世代存在時やlistBackups失敗時は自動バックアップを抑止し、大幅減少時はauto旧世代削除のみスキップすること (AC-BK-07, AC-BK-08)", async () => {
    const logger = createDiagnosticLogger(100);
    const settingsRepo = new DexieCloudBackupSettingsRepository(testDb);
    const healthyCounts = {
      roots: 1,
      series: 10,
      volumes: 10,
      progress: 10,
      collections: 0,
      seriesCollections: 0,
      bookmarks: 0,
    };
    const makeAutoMeta = (
      fileId: string,
      createdAt: number,
      counts = healthyCounts,
    ): CloudBackupMetadata => ({
      fileId,
      name: `${fileId}.json.gz`,
      kind: "auto",
      schemaVersion: 1,
      appVersion: "0.7.0",
      createdAt,
      byteSize: 200,
      contentHash: "1".repeat(64),
      counts,
    });

    // 1. lastSuccessContentHash=null かつ既存 auto 世代あり -> upload 抑止 & warn ログ
    const existingAutoClient: DriveAppDataClient = {
      listBackups: vi
        .fn()
        .mockResolvedValue([makeAutoMeta("existing-auto-1", 1_000_000)]),
      uploadBackup: vi.fn(),
      downloadBackup: vi.fn(),
      deleteBackup: vi.fn(),
      listCoverFiles: vi.fn(async () => []),
      uploadCoverFile: vi.fn(),
      downloadCoverFile: vi.fn(async () => new Uint8Array()),
      deleteCoverFile: vi.fn(async () => undefined),
    };
    const suppressedScheduler = new CloudBackupSchedulerCore({
      driveAppDataClient: existingAutoClient,
      cloudBackupSettingsRepo: settingsRepo,
      readBackupSource: () => readRawBackupSourceFromDatabase(testDb),
      getStorageHealth: makeHealthyStorage,
      appVersion: "0.7.0",
      logger,
    });
    suppressedScheduler.requestAutoBackup("app-resume");
    await vi.advanceTimersByTimeAsync(BACKUP_AUTO_DEBOUNCE_MS);
    await vi.waitFor(() => {
      expect(
        logger.getEntries().some((e) => e.detail?.includes("baseline-missing")),
      ).toBe(true);
    });
    expect(existingAutoClient.uploadBackup).not.toHaveBeenCalled();
    expect(existingAutoClient.deleteBackup).not.toHaveBeenCalled();
    expect(suppressedScheduler.getSnapshot().phase).toBe("idle");
    suppressedScheduler.dispose();

    // 2. lastSuccessContentHash=null かつ listBackups 失敗 -> 安全側で upload 抑止 & warn ログ
    const failListLogger = createDiagnosticLogger(50);
    const failListClient: DriveAppDataClient = {
      listBackups: vi
        .fn()
        .mockRejectedValueOnce(
          new CloudBackupError("NETWORK_ERROR", "list failed"),
        ),
      uploadBackup: vi.fn(),
      downloadBackup: vi.fn(),
      deleteBackup: vi.fn(),
      listCoverFiles: vi.fn(async () => []),
      uploadCoverFile: vi.fn(),
      downloadCoverFile: vi.fn(async () => new Uint8Array()),
      deleteCoverFile: vi.fn(async () => undefined),
    };
    const failListScheduler = new CloudBackupSchedulerCore({
      driveAppDataClient: failListClient,
      cloudBackupSettingsRepo: settingsRepo,
      readBackupSource: () => readRawBackupSourceFromDatabase(testDb),
      getStorageHealth: makeHealthyStorage,
      appVersion: "0.7.0",
      logger: failListLogger,
    });
    failListScheduler.requestAutoBackup("app-resume");
    await vi.advanceTimersByTimeAsync(BACKUP_AUTO_DEBOUNCE_MS);
    await vi.waitFor(() => {
      expect(
        failListLogger
          .getEntries()
          .some((e) => e.message.includes("baseline check failed")),
      ).toBe(true);
    });
    expect(failListClient.uploadBackup).not.toHaveBeenCalled();
    expect(failListScheduler.getSnapshot().phase).toBe("idle");
    failListScheduler.dispose();

    // 3. rotateBackups 大幅減少ガード（auto のみスキップ + 非機密 warn、50% ちょうどや manual は削除許可）
    await settingsRepo.recordBackupSuccess({
      lastSuccessAt: 100_000,
      lastSuccessKind: "auto",
      lastSuccessByteSize: 100,
      lastSuccessContentHash: "a".repeat(64),
      lastSuccessCounts: healthyCounts,
    });
    const oldAutoList = [
      makeAutoMeta("auto-1", 1_000),
      makeAutoMeta("auto-2", 2_000),
      makeAutoMeta("auto-3", 3_000),
    ];
    const shrinkCases = [
      {
        label: "series",
        counts: { ...healthyCounts, series: 4 },
        shouldSkip: true,
      },
      {
        label: "volumes",
        counts: { ...healthyCounts, volumes: 4 },
        shouldSkip: true,
      },
      {
        label: "progress",
        counts: { ...healthyCounts, progress: 4 },
        shouldSkip: true,
      },
      {
        label: "half-exact",
        counts: { ...healthyCounts, series: 5, volumes: 5, progress: 5 },
        shouldSkip: false,
      },
      {
        label: "zero-prev",
        counts: { ...healthyCounts, series: 1, volumes: 1, progress: 0 },
        prevCounts: { ...healthyCounts, series: 0, volumes: 0, progress: 0 },
        shouldSkip: false,
      },
    ];
    for (let i = 0; i < shrinkCases.length; i += 1) {
      const testCase = shrinkCases[i]!;
      const caseLogger = createDiagnosticLogger(50);
      vi.setSystemTime(2_000_000 + i * (BACKUP_AUTO_MIN_INTERVAL_MS + 10_000));
      await testDb.series.update("series-1", {
        title: `SECRET-SHRINK-${testCase.label}`,
      });
      const list = testCase.prevCounts
        ? [
            makeAutoMeta("auto-1", 1_000, testCase.prevCounts),
            makeAutoMeta("auto-2", 2_000, testCase.prevCounts),
            makeAutoMeta("auto-3", 3_000, testCase.prevCounts),
          ]
        : oldAutoList;
      const client: DriveAppDataClient = {
        listBackups: vi.fn().mockResolvedValue(list),
        uploadBackup: vi.fn().mockImplementation(async (input) => ({
          fileId: `auto-new-${i}`,
          name: input.fileName,
          kind: "auto",
          schemaVersion: 1,
          appVersion: input.appVersion,
          createdAt: input.createdAt,
          byteSize: input.gzipBytes.byteLength,
          contentHash: input.contentHash,
          counts: testCase.counts,
        })),
        downloadBackup: vi.fn(),
        deleteBackup: vi.fn().mockResolvedValue(undefined),
        listCoverFiles: vi.fn(async () => []),
        uploadCoverFile: vi.fn(),
        downloadCoverFile: vi.fn(async () => new Uint8Array()),
        deleteCoverFile: vi.fn(async () => undefined),
      };
      const scheduler = new CloudBackupSchedulerCore({
        driveAppDataClient: client,
        cloudBackupSettingsRepo: settingsRepo,
        readBackupSource: () => readRawBackupSourceFromDatabase(testDb),
        getStorageHealth: makeHealthyStorage,
        appVersion: "0.7.0",
        logger: caseLogger,
      });
      scheduler.requestAutoBackup("data-changed");
      await vi.advanceTimersByTimeAsync(BACKUP_AUTO_DEBOUNCE_MS);
      await vi.waitFor(() => {
        expect(
          caseLogger.getEntries().some((e) => e.message === "Backup completed"),
        ).toBe(true);
      });
      if (testCase.shouldSkip) {
        expect(client.deleteBackup).not.toHaveBeenCalled();
        const report = caseLogger.formatReport();
        expect(report).toContain("reason=count-drop-guard");
        expect(report).not.toContain(`SECRET-SHRINK-${testCase.label}`);
        expect(report).not.toContain("includesSecretWings");
        expect(report).not.toContain("isSecret");
      } else {
        expect(client.deleteBackup).toHaveBeenCalledWith(
          "auto-1",
          expect.any(AbortSignal),
        );
      }
      scheduler.dispose();
    }

    // manual バックアップは件数大幅減少でもローテーション削除を許可
    const oldManualList: CloudBackupMetadata[] = [
      { ...makeAutoMeta("manual-1", 1_000), kind: "manual" },
      { ...makeAutoMeta("manual-2", 2_000), kind: "manual" },
    ];
    const manualClient: DriveAppDataClient = {
      listBackups: vi.fn().mockResolvedValue(oldManualList),
      uploadBackup: vi.fn().mockImplementation(async (input) => ({
        fileId: "manual-new",
        name: input.fileName,
        kind: "manual",
        schemaVersion: 1,
        appVersion: input.appVersion,
        createdAt: input.createdAt,
        byteSize: input.gzipBytes.byteLength,
        contentHash: input.contentHash,
        counts: { ...healthyCounts, series: 1, volumes: 1, progress: 0 },
      })),
      downloadBackup: vi.fn(),
      deleteBackup: vi.fn().mockResolvedValue(undefined),
      listCoverFiles: vi.fn(async () => []),
      uploadCoverFile: vi.fn(),
      downloadCoverFile: vi.fn(async () => new Uint8Array()),
      deleteCoverFile: vi.fn(async () => undefined),
    };
    const manualScheduler = new CloudBackupSchedulerCore({
      driveAppDataClient: manualClient,
      cloudBackupSettingsRepo: settingsRepo,
      readBackupSource: () => readRawBackupSourceFromDatabase(testDb),
      getStorageHealth: makeHealthyStorage,
      appVersion: "0.7.0",
      logger,
    });
    expect((await manualScheduler.runManualBackup()).status).toBe("uploaded");
    expect(manualClient.deleteBackup).toHaveBeenCalledWith(
      "manual-1",
      expect.any(AbortSignal),
    );
    manualScheduler.dispose();
  });

  it("R1-09: readBackupSource後の変更通知がuploadAndFinalizeおよびskipped-unchangedで消失せず再評価されること (AC-BK-08)", async () => {
    const settingsRepo = new DexieCloudBackupSettingsRepository(testDb);
    const mockClient = new MockDriveAppDataClient();

    // 1. uploadAndFinalize（manual 実行中）に readBackupSource 後で変更通知 + DB 更新が起きると、予約された自動バックアップが消されないこと
    let mutatedOnce = false;
    const manualScheduler = new CloudBackupSchedulerCore({
      driveAppDataClient: mockClient,
      cloudBackupSettingsRepo: settingsRepo,
      readBackupSource: async () => {
        const snapshot = await readRawBackupSourceFromDatabase(testDb);
        if (!mutatedOnce) {
          mutatedOnce = true;
          await testDb.series.update("series-1", { title: "実行中変更作品" });
          manualScheduler.notifyDataChanged();
        }
        return snapshot;
      },
      getStorageHealth: makeHealthyStorage,
      appVersion: "0.7.0",
    });

    expect((await manualScheduler.runManualBackup()).status).toBe("uploaded");
    expect(await mockClient.listBackups()).toHaveLength(1);

    // 5s デバウンス -> 15m 最小間隔経過後に自動バックアップが実行されて最新状態が保存される
    await vi.advanceTimersByTimeAsync(BACKUP_AUTO_DEBOUNCE_MS);
    await vi.advanceTimersByTimeAsync(BACKUP_AUTO_MIN_INTERVAL_MS);
    await vi.waitFor(async () => {
      expect(await mockClient.listBackups()).toHaveLength(2);
    });
    manualScheduler.dispose();

    // 2. skipped-unchanged の評価中に readBackupSource 後で変更通知 + DB 更新が起きると再評価でアップロードされること
    vi.setSystemTime(Date.now() + BACKUP_AUTO_MIN_INTERVAL_MS + 10_000);
    const skipLogger = createDiagnosticLogger(50);
    let mutatedOnSkip = false;
    const skipRaceScheduler = new CloudBackupSchedulerCore({
      driveAppDataClient: mockClient,
      cloudBackupSettingsRepo: settingsRepo,
      readBackupSource: async () => {
        const snapshot = await readRawBackupSourceFromDatabase(testDb);
        if (!mutatedOnSkip) {
          mutatedOnSkip = true;
          await testDb.series.update("series-1", {
            title: "スキップ競合変更作品",
          });
          skipRaceScheduler.notifyDataChanged();
        }
        return snapshot;
      },
      getStorageHealth: makeHealthyStorage,
      appVersion: "0.7.0",
      logger: skipLogger,
    });
    skipRaceScheduler.requestAutoBackup("data-changed");
    await vi.advanceTimersByTimeAsync(BACKUP_AUTO_DEBOUNCE_MS);
    await vi.waitFor(() => {
      expect(
        skipLogger
          .getEntries()
          .some((e) => e.detail?.includes("reason=skipped-unchanged")),
      ).toBe(true);
    });
    await vi.advanceTimersByTimeAsync(BACKUP_AUTO_DEBOUNCE_MS);
    await vi.waitFor(async () => {
      expect(await mockClient.listBackups()).toHaveLength(3);
    });
    skipRaceScheduler.dispose();
  });

  it("R1-03: clearLastSuccessがリポジトリとメモリ上のlastSuccess*をクリアしcompletedをidleへ戻すこと (AC-BK-08, AC-BK-09)", async () => {
    const { scheduler, settingsRepo } = createHarness();
    expect((await scheduler.runManualBackup()).status).toBe("uploaded");
    expect(scheduler.getSnapshot().phase).toBe("completed");
    expect(scheduler.getSnapshot().lastSuccessAt).not.toBeNull();

    await scheduler.clearLastSuccess();

    expect(scheduler.getSnapshot().phase).toBe("idle");
    expect(scheduler.getSnapshot().lastSuccessAt).toBeNull();
    expect(scheduler.getSnapshot().lastSuccessKind).toBeNull();
    expect(scheduler.getSnapshot().lastSuccessByteSize).toBeNull();
    expect(scheduler.getSnapshot().lastSuccessCounts).toBeNull();

    const stored = await settingsRepo.getSettings();
    expect(stored.lastSuccessAt).toBeNull();
    expect(stored.lastSuccessContentHash).toBeNull();

    // idle 状態で呼んでも phase を idle のまま維持し、dispose 後は通知しない
    await scheduler.clearLastSuccess();
    expect(scheduler.getSnapshot().phase).toBe("idle");
    const listener = vi.fn();
    scheduler.subscribeProgress(listener);
    scheduler.dispose();
    await scheduler.clearLastSuccess();
    expect(listener).not.toHaveBeenCalled();

    // ベースライン確認 listBackups() 中の AbortError と stale 完了は warn ログなしで中断される
    const abortLogger = createDiagnosticLogger(20);
    const listAbortClient: DriveAppDataClient = {
      listBackups: vi
        .fn()
        .mockRejectedValueOnce(new DOMException("Aborted", "AbortError")),
      uploadBackup: vi.fn(),
      downloadBackup: vi.fn(),
      deleteBackup: vi.fn(),
      listCoverFiles: vi.fn(async () => []),
      uploadCoverFile: vi.fn(),
      downloadCoverFile: vi.fn(async () => new Uint8Array()),
      deleteCoverFile: vi.fn(async () => undefined),
    };
    const abortScheduler = new CloudBackupSchedulerCore({
      driveAppDataClient: listAbortClient,
      cloudBackupSettingsRepo: settingsRepo,
      readBackupSource: () => readRawBackupSourceFromDatabase(testDb),
      getStorageHealth: makeHealthyStorage,
      appVersion: "0.7.0",
      logger: abortLogger,
    });
    abortScheduler.requestAutoBackup("app-resume");
    await vi.advanceTimersByTimeAsync(BACKUP_AUTO_DEBOUNCE_MS);
    await vi.waitFor(() => {
      expect(listAbortClient.listBackups).toHaveBeenCalledTimes(1);
    });
    expect(abortLogger.getEntries().filter((e) => e.level === "warn")).toEqual(
      [],
    );
    abortScheduler.dispose();

    const staleClient: DriveAppDataClient = {
      listBackups: vi.fn().mockImplementationOnce(async () => {
        staleScheduler.pause("reader");
        return [];
      }),
      uploadBackup: vi.fn(),
      downloadBackup: vi.fn(),
      deleteBackup: vi.fn(),
      listCoverFiles: vi.fn(async () => []),
      uploadCoverFile: vi.fn(),
      downloadCoverFile: vi.fn(async () => new Uint8Array()),
      deleteCoverFile: vi.fn(async () => undefined),
    };
    const staleScheduler = new CloudBackupSchedulerCore({
      driveAppDataClient: staleClient,
      cloudBackupSettingsRepo: settingsRepo,
      readBackupSource: () => readRawBackupSourceFromDatabase(testDb),
      getStorageHealth: makeHealthyStorage,
      appVersion: "0.7.0",
      logger: abortLogger,
    });
    staleScheduler.requestAutoBackup("app-resume");
    await vi.advanceTimersByTimeAsync(BACKUP_AUTO_DEBOUNCE_MS);
    await vi.waitFor(() => {
      expect(staleClient.listBackups).toHaveBeenCalledTimes(1);
    });
    expect(staleClient.uploadBackup).not.toHaveBeenCalled();
    staleScheduler.dispose();

    // ベースライン未確立でも Drive 上に manual のみの場合は auto バックアップが抑止されないこと
    const manualOnlyLogger = createDiagnosticLogger(20);
    const manualOnlyClient: DriveAppDataClient = {
      listBackups: vi.fn().mockResolvedValue([
        {
          fileId: "only-manual",
          name: "only-manual.json.gz",
          kind: "manual",
          schemaVersion: 1,
          appVersion: "0.7.0",
          createdAt: 1_000_000,
          byteSize: 100,
          contentHash: "9".repeat(64),
          counts: {
            roots: 1,
            series: 1,
            volumes: 1,
            progress: 0,
            collections: 0,
            seriesCollections: 0,
            bookmarks: 0,
          },
        },
      ]),
      uploadBackup: vi.fn().mockImplementation(async (input) => ({
        fileId: "first-auto",
        name: input.fileName,
        kind: "auto",
        schemaVersion: 1,
        appVersion: input.appVersion,
        createdAt: input.createdAt,
        byteSize: input.gzipBytes.byteLength,
        contentHash: input.contentHash,
        counts: input.counts,
      })),
      downloadBackup: vi.fn(),
      deleteBackup: vi.fn(),
      listCoverFiles: vi.fn(async () => []),
      uploadCoverFile: vi.fn(),
      downloadCoverFile: vi.fn(async () => new Uint8Array()),
      deleteCoverFile: vi.fn(async () => undefined),
    };
    const manualOnlyScheduler = new CloudBackupSchedulerCore({
      driveAppDataClient: manualOnlyClient,
      cloudBackupSettingsRepo: settingsRepo,
      readBackupSource: () => readRawBackupSourceFromDatabase(testDb),
      getStorageHealth: makeHealthyStorage,
      appVersion: "0.7.0",
      logger: manualOnlyLogger,
    });
    manualOnlyScheduler.requestAutoBackup("app-resume");
    await vi.advanceTimersByTimeAsync(BACKUP_AUTO_DEBOUNCE_MS);
    await vi.waitFor(() => {
      expect(manualOnlyClient.uploadBackup).toHaveBeenCalledTimes(1);
    });
    manualOnlyScheduler.dispose();

    // getSettings 待機中に到着した変更要求は readBackupSource に包含され、残ったタイマーは !hasPendingAutoBackup で安全スキップする
    vi.setSystemTime(Date.now() + BACKUP_AUTO_MIN_INTERVAL_MS + 10_000);
    let armedDuringGetSettings = false;
    const getSettingsLogger = createDiagnosticLogger(20);
    const getSettingsClient = new MockDriveAppDataClient();
    const getSettingsUploadSpy = vi.spyOn(getSettingsClient, "uploadBackup");
    const getSettingsRaceScheduler = new CloudBackupSchedulerCore({
      driveAppDataClient: getSettingsClient,
      cloudBackupSettingsRepo: {
        getSettings: vi.fn().mockImplementation(async () => {
          const settings = await settingsRepo.getSettings();
          if (!armedDuringGetSettings) {
            armedDuringGetSettings = true;
            getSettingsRaceScheduler.requestAutoBackup("data-changed");
          }
          return settings;
        }),
        setAutoBackupEnabled: vi.fn(),
        setIncludeSecretWings: vi.fn(),
        setCoverBackupEnabled: vi.fn(),
        recordBackupSuccess: vi.fn(),
        clearLastBackupSuccess: vi.fn(),
        recordCoverBackupSuccess: vi.fn(),
        clearLastCoverBackupSuccess: vi.fn(),
      },
      readBackupSource: () => readRawBackupSourceFromDatabase(testDb),
      getStorageHealth: makeHealthyStorage,
      appVersion: "0.7.0",
      logger: getSettingsLogger,
    });
    getSettingsRaceScheduler.requestAutoBackup("app-resume");
    await vi.advanceTimersByTimeAsync(BACKUP_AUTO_DEBOUNCE_MS);
    await vi.waitFor(() => {
      expect(
        getSettingsLogger
          .getEntries()
          .some((e) => e.detail?.includes("reason=skipped-unchanged")),
      ).toBe(true);
    });
    await vi.advanceTimersByTimeAsync(BACKUP_AUTO_DEBOUNCE_MS);
    expect(getSettingsUploadSpy).not.toHaveBeenCalled();
    getSettingsRaceScheduler.dispose();
  });

  it("R1-04: 端末時計が過去へ逆行してもアップロード直後の自世代がローテーションで削除されないこと (AC-BK-07)", async () => {
    const existing: CloudBackupMetadata[] = [
      {
        fileId: "m-2000",
        name: "m-2000.json.gz",
        kind: "manual",
        schemaVersion: 1,
        appVersion: "0.7.0",
        createdAt: 2_000_000,
        byteSize: 100,
        contentHash: "a".repeat(64),
        counts: {
          roots: 1,
          series: 1,
          volumes: 1,
          progress: 0,
          collections: 0,
          seriesCollections: 0,
          bookmarks: 0,
        },
      },
      {
        fileId: "m-3000",
        name: "m-3000.json.gz",
        kind: "manual",
        schemaVersion: 1,
        appVersion: "0.7.0",
        createdAt: 3_000_000,
        byteSize: 100,
        contentHash: "b".repeat(64),
        counts: {
          roots: 1,
          series: 1,
          volumes: 1,
          progress: 0,
          collections: 0,
          seriesCollections: 0,
          bookmarks: 0,
        },
      },
    ];
    const client: DriveAppDataClient = {
      listBackups: vi.fn().mockResolvedValue(existing),
      uploadBackup: vi.fn().mockImplementation(async (input) => ({
        fileId: "m-new-clock-back",
        name: input.fileName,
        kind: "manual",
        schemaVersion: 1,
        appVersion: input.appVersion,
        createdAt: 1_000_000,
        byteSize: input.gzipBytes.byteLength,
        contentHash: input.contentHash,
        counts: input.counts,
      })),
      downloadBackup: vi.fn(),
      deleteBackup: vi.fn().mockResolvedValue(undefined),
      listCoverFiles: vi.fn(async () => []),
      uploadCoverFile: vi.fn(),
      downloadCoverFile: vi.fn(async () => new Uint8Array()),
      deleteCoverFile: vi.fn(async () => undefined),
    };
    const { scheduler } = createHarness({ driveAppDataClient: client });
    vi.setSystemTime(1_000_000);
    expect((await scheduler.runManualBackup()).status).toBe("uploaded");
    expect(client.deleteBackup).toHaveBeenCalledTimes(1);
    expect(client.deleteBackup).toHaveBeenCalledWith(
      "m-2000",
      expect.any(AbortSignal),
    );
    expect(client.deleteBackup).not.toHaveBeenCalledWith(
      "m-new-clock-back",
      expect.any(AbortSignal),
    );
    scheduler.dispose();
  });

  it("R1-08: 手動プリエンプションの自動中断待機中にstorage-maintenanceが入った場合はskipped-pausedで抑止すること (AC-BK-08)", async () => {
    const autoStarted = createDeferred<void>();
    const autoGate = createDeferred<CloudBackupMetadata>();
    let releaseAuto!: () => void;
    const client: DriveAppDataClient = {
      listBackups: vi.fn().mockResolvedValue([]),
      uploadBackup: vi.fn().mockImplementation(async (_input, signal) => {
        autoStarted.resolve();
        signal?.addEventListener("abort", () => {
          releaseAuto = () =>
            autoGate.reject(new DOMException("Aborted", "AbortError"));
        });
        return autoGate.promise;
      }),
      downloadBackup: vi.fn(),
      deleteBackup: vi.fn(),
      listCoverFiles: vi.fn(async () => []),
      uploadCoverFile: vi.fn(),
      downloadCoverFile: vi.fn(async () => new Uint8Array()),
      deleteCoverFile: vi.fn(async () => undefined),
    };
    const { scheduler } = createHarness({ driveAppDataClient: client });
    scheduler.requestAutoBackup("data-changed");
    await vi.advanceTimersByTimeAsync(BACKUP_AUTO_DEBOUNCE_MS);
    await autoStarted.promise;

    const manualPromise = scheduler.runManualBackup();
    scheduler.pause("storage-maintenance");
    releaseAuto();

    expect(await manualPromise).toEqual({ status: "skipped-paused" });
    expect(client.uploadBackup).toHaveBeenCalledTimes(1);
    scheduler.dispose();
  });

  it("R1-17: runManualJobが非dispose時のAbortError捕捉でもphaseをidleへ復帰すること (AC-BK-08)", async () => {
    const client: DriveAppDataClient = {
      listBackups: vi.fn().mockResolvedValue([]),
      uploadBackup: vi
        .fn()
        .mockRejectedValueOnce(new DOMException("Aborted", "AbortError")),
      downloadBackup: vi.fn(),
      deleteBackup: vi.fn(),
      listCoverFiles: vi.fn(async () => []),
      uploadCoverFile: vi.fn(),
      downloadCoverFile: vi.fn(async () => new Uint8Array()),
      deleteCoverFile: vi.fn(async () => undefined),
    };
    const { scheduler } = createHarness({ driveAppDataClient: client });

    expect(await scheduler.runManualBackup()).toEqual({ status: "aborted" });
    expect(scheduler.getSnapshot().phase).toBe("idle");
    expect(scheduler.getSnapshot().activeKind).toBeNull();
    scheduler.dispose();
  });

  it("Round1[P1]: clearLastSuccess()と進行中auto(upload/rotate)・manual完了の非同期競合で旧lastSuccess*やcompletedが書き戻されないこと (AC-BK-08)", async () => {
    const settingsRepo = new DexieCloudBackupSettingsRepository(testDb);
    const makeMeta = (
      fileId: string,
      kind: "auto" | "manual",
      createdAt: number,
      contentHash: string,
    ): CloudBackupMetadata => ({
      fileId,
      name: `${fileId}.json.gz`,
      kind,
      schemaVersion: 1,
      appVersion: "0.7.0",
      createdAt,
      byteSize: 120,
      contentHash,
      counts: {
        roots: 1,
        series: 1,
        volumes: 1,
        progress: 0,
        collections: 0,
        seriesCollections: 0,
        bookmarks: 0,
      },
    });

    // 1. auto の uploadBackup() 中に非 pause で clearLastSuccess()（account-a -> account-b 相当）
    //    auto は abort 通知を受けつつ、仮に uploadBackup が応答解決しても書き戻さず後続 auto がアップロードされる
    const autoUploadStarted = createDeferred<void>();
    const autoUploadGate = createDeferred<CloudBackupMetadata>();
    let autoAborted = false;
    let autoCallCount = 0;
    const autoRaceClient: DriveAppDataClient = {
      listBackups: vi.fn().mockResolvedValue([]),
      uploadBackup: vi.fn().mockImplementation(async (input, signal) => {
        autoCallCount += 1;
        if (autoCallCount === 1) {
          signal?.addEventListener("abort", () => {
            autoAborted = true;
          });
          autoUploadStarted.resolve();
          return autoUploadGate.promise;
        }
        return makeMeta(
          "account-b-auto",
          "auto",
          input.createdAt,
          input.contentHash,
        );
      }),
      downloadBackup: vi.fn(),
      deleteBackup: vi.fn(),
      listCoverFiles: vi.fn(async () => []),
      uploadCoverFile: vi.fn(),
      downloadCoverFile: vi.fn(async () => new Uint8Array()),
      deleteCoverFile: vi.fn(async () => undefined),
    };
    const autoLogger = createDiagnosticLogger(50);
    const autoRaceScheduler = new CloudBackupSchedulerCore({
      driveAppDataClient: autoRaceClient,
      cloudBackupSettingsRepo: settingsRepo,
      readBackupSource: () => readRawBackupSourceFromDatabase(testDb),
      getStorageHealth: makeHealthyStorage,
      appVersion: "0.7.0",
      logger: autoLogger,
    });
    autoRaceScheduler.requestAutoBackup("data-changed");
    await vi.advanceTimersByTimeAsync(BACKUP_AUTO_DEBOUNCE_MS);
    await autoUploadStarted.promise;

    const clearPromise1 = autoRaceScheduler.clearLastSuccess();
    expect(autoAborted).toBe(true);
    autoUploadGate.resolve(
      makeMeta("account-a-auto", "auto", 2_000_000, "a".repeat(64)),
    );
    await clearPromise1;
    await autoRaceScheduler.waitForIdle();

    expect(autoRaceScheduler.getSnapshot().phase).toBe("idle");
    expect(autoRaceScheduler.getSnapshot().lastSuccessAt).toBeNull();
    expect(
      (await settingsRepo.getSettings()).lastSuccessContentHash,
    ).toBeNull();

    // 後続 account-b の auto バックアップは skipped-unchanged にならずアップロードされる
    autoRaceScheduler.requestAutoBackup("app-resume");
    await vi.advanceTimersByTimeAsync(BACKUP_AUTO_DEBOUNCE_MS);
    await vi.waitFor(() => {
      expect(autoRaceClient.uploadBackup).toHaveBeenCalledTimes(2);
    });
    expect(
      autoLogger
        .getEntries()
        .some((e) => e.detail?.includes("reason=skipped-unchanged")),
    ).toBe(false);
    autoRaceScheduler.dispose();

    // 1b. recordBackupSuccess() 待機中に clearLastSuccess() が入った場合も rotateBackups() や completed を抑止する
    await resetTestDb(testDb);
    await testDb.driveSyncRoots.put(makeRoot());
    await testDb.series.put(makeSeries());
    await testDb.volumes.put(makeVolume());
    const recordStarted = createDeferred<void>();
    const recordGate = createDeferred<void>();
    const innerRepo = new DexieCloudBackupSettingsRepository(testDb);
    let fifo: Promise<void> = Promise.resolve();
    const enqueue = <T>(op: () => Promise<T>): Promise<T> => {
      const run = fifo.then(op);
      fifo = run.then(
        () => undefined,
        () => undefined,
      );
      return run;
    };
    const racingRepo = {
      getSettings: () => innerRepo.getSettings(),
      setAutoBackupEnabled: (v: boolean) => innerRepo.setAutoBackupEnabled(v),
      setIncludeSecretWings: (v: boolean) => innerRepo.setIncludeSecretWings(v),
      setCoverBackupEnabled: (v: boolean) => innerRepo.setCoverBackupEnabled(v),
      recordBackupSuccess: vi.fn((input) =>
        enqueue(async () => {
          recordStarted.resolve();
          await recordGate.promise;
          return innerRepo.recordBackupSuccess(input);
        }),
      ),
      clearLastBackupSuccess: () =>
        enqueue(() => innerRepo.clearLastBackupSuccess()),
      recordCoverBackupSuccess: (
        input: Parameters<typeof innerRepo.recordCoverBackupSuccess>[0],
      ) => innerRepo.recordCoverBackupSuccess(input),
      clearLastCoverBackupSuccess: () =>
        innerRepo.clearLastCoverBackupSuccess(),
    };
    const recordRaceClient: DriveAppDataClient = {
      listBackups: vi.fn().mockResolvedValue([]),
      uploadBackup: vi
        .fn()
        .mockImplementation(async (input) =>
          makeMeta("rec-race-auto", "auto", input.createdAt, input.contentHash),
        ),
      downloadBackup: vi.fn(),
      deleteBackup: vi.fn(),
      listCoverFiles: vi.fn(async () => []),
      uploadCoverFile: vi.fn(),
      downloadCoverFile: vi.fn(async () => new Uint8Array()),
      deleteCoverFile: vi.fn(async () => undefined),
    };
    const recordRaceScheduler = new CloudBackupSchedulerCore({
      driveAppDataClient: recordRaceClient,
      cloudBackupSettingsRepo: racingRepo,
      readBackupSource: () => readRawBackupSourceFromDatabase(testDb),
      getStorageHealth: makeHealthyStorage,
      appVersion: "0.7.0",
    });
    recordRaceScheduler.requestAutoBackup("data-changed");
    await vi.advanceTimersByTimeAsync(BACKUP_AUTO_DEBOUNCE_MS);
    await recordStarted.promise;
    const clearDuringRecord = recordRaceScheduler.clearLastSuccess();
    recordGate.resolve();
    await clearDuringRecord;
    await recordRaceScheduler.waitForIdle();
    expect(recordRaceClient.listBackups).toHaveBeenCalledTimes(1); // ベースライン確認のみ（rotate は未実行）
    expect(recordRaceScheduler.getSnapshot().phase).toBe("idle");
    expect((await innerRepo.getSettings()).lastSuccessContentHash).toBeNull();
    recordRaceScheduler.dispose();

    // 2. uploadAndFinalize() の rotateBackups() 待機中に pause("unauthenticated") + clearLastSuccess() が走った場合
    await resetTestDb(testDb);
    await testDb.driveSyncRoots.put(makeRoot());
    await testDb.series.put(makeSeries());
    await testDb.volumes.put(makeVolume());
    let rotateCalls = 0;
    const rotateStarted = createDeferred<void>();
    const rotateGate = createDeferred<readonly CloudBackupMetadata[]>();
    const rotateRaceClient: DriveAppDataClient = {
      listBackups: vi.fn().mockImplementation(async () => {
        rotateCalls += 1;
        if (rotateCalls === 1) {
          return [];
        }
        rotateStarted.resolve();
        return rotateGate.promise;
      }),
      uploadBackup: vi
        .fn()
        .mockImplementation(async (input) =>
          makeMeta("rot-race-auto", "auto", input.createdAt, input.contentHash),
        ),
      downloadBackup: vi.fn(),
      deleteBackup: vi.fn(),
      listCoverFiles: vi.fn(async () => []),
      uploadCoverFile: vi.fn(),
      downloadCoverFile: vi.fn(async () => new Uint8Array()),
      deleteCoverFile: vi.fn(async () => undefined),
    };
    const rotateRaceScheduler = new CloudBackupSchedulerCore({
      driveAppDataClient: rotateRaceClient,
      cloudBackupSettingsRepo: settingsRepo,
      readBackupSource: () => readRawBackupSourceFromDatabase(testDb),
      getStorageHealth: makeHealthyStorage,
      appVersion: "0.7.0",
    });
    rotateRaceScheduler.requestAutoBackup("data-changed");
    await vi.advanceTimersByTimeAsync(BACKUP_AUTO_DEBOUNCE_MS);
    await rotateStarted.promise;
    rotateRaceScheduler.pause("unauthenticated");
    const clearDuringRotate = rotateRaceScheduler.clearLastSuccess();
    rotateGate.resolve([]);
    await clearDuringRotate;
    await rotateRaceScheduler.waitForIdle();

    expect(rotateRaceScheduler.getSnapshot().phase).toBe("idle");
    expect(rotateRaceScheduler.getSnapshot().lastSuccessAt).toBeNull();
    expect((await settingsRepo.getSettings()).lastSuccessAt).toBeNull();
    expect(
      (await settingsRepo.getSettings()).lastSuccessContentHash,
    ).toBeNull();
    rotateRaceScheduler.dispose();

    // 3. manual の uploadBackup() 実行中に clearLastSuccess() が走った場合（manual は abort せず書き戻しだけ抑止し idle 収束）
    await resetTestDb(testDb);
    await testDb.driveSyncRoots.put(makeRoot());
    await testDb.series.put(makeSeries());
    await testDb.volumes.put(makeVolume());
    const manualStarted = createDeferred<void>();
    const manualGate = createDeferred<CloudBackupMetadata>();
    let manualSignalAborted = false;
    const manualRaceClient: DriveAppDataClient = {
      listBackups: vi.fn().mockResolvedValue([]),
      uploadBackup: vi.fn().mockImplementation(async (_input, signal) => {
        signal?.addEventListener("abort", () => {
          manualSignalAborted = true;
        });
        manualStarted.resolve();
        return manualGate.promise;
      }),
      downloadBackup: vi.fn(),
      deleteBackup: vi.fn(),
      listCoverFiles: vi.fn(async () => []),
      uploadCoverFile: vi.fn(),
      downloadCoverFile: vi.fn(async () => new Uint8Array()),
      deleteCoverFile: vi.fn(async () => undefined),
    };
    const manualRaceScheduler = new CloudBackupSchedulerCore({
      driveAppDataClient: manualRaceClient,
      cloudBackupSettingsRepo: settingsRepo,
      readBackupSource: () => readRawBackupSourceFromDatabase(testDb),
      getStorageHealth: makeHealthyStorage,
      appVersion: "0.7.0",
    });
    const manualTask = manualRaceScheduler.runManualBackup();
    await manualStarted.promise;
    const clearDuringManual = manualRaceScheduler.clearLastSuccess();
    expect(manualSignalAborted).toBe(false);
    manualGate.resolve(
      makeMeta("stale-manual", "manual", 3_000_000, "b".repeat(64)),
    );
    expect(await manualTask).toEqual({ status: "aborted" });
    await clearDuringManual;
    expect(manualRaceClient.listBackups).not.toHaveBeenCalled();
    expect(manualRaceScheduler.getSnapshot().phase).toBe("idle");
    expect(manualRaceScheduler.getSnapshot().activeKind).toBeNull();
    expect(manualRaceScheduler.getSnapshot().lastSuccessAt).toBeNull();
    expect(
      (await settingsRepo.getSettings()).lastSuccessContentHash,
    ).toBeNull();
    manualRaceScheduler.dispose();
  });

  it("Round1[P3]: baseline-missing抑止時はmutationSeq一致時のみダーティをクリアし、listBackups失敗時・不一致時は維持すること、および同値fileId比較が0を返すこと (AC-BK-07, AC-BK-08)", async () => {
    const settingsRepo = new DexieCloudBackupSettingsRepository(testDb);
    const existingAuto: CloudBackupMetadata = {
      fileId: "existing-auto",
      name: "existing-auto.json.gz",
      kind: "auto",
      schemaVersion: 1,
      appVersion: "0.7.0",
      createdAt: 1_000_000,
      byteSize: 100,
      contentHash: "1".repeat(64),
      counts: {
        roots: 1,
        series: 1,
        volumes: 1,
        progress: 0,
        collections: 0,
        seriesCollections: 0,
        bookmarks: 0,
      },
    };

    // 1. baseline-missing かつ mutationSeq 一致 -> hasPendingAutoBackup=false になり resume で再評価されない
    const clearLogger = createDiagnosticLogger(20);
    const clearClient: DriveAppDataClient = {
      listBackups: vi.fn().mockResolvedValue([existingAuto]),
      uploadBackup: vi.fn(),
      downloadBackup: vi.fn(),
      deleteBackup: vi.fn(),
      listCoverFiles: vi.fn(async () => []),
      uploadCoverFile: vi.fn(),
      downloadCoverFile: vi.fn(async () => new Uint8Array()),
      deleteCoverFile: vi.fn(async () => undefined),
    };
    const clearScheduler = new CloudBackupSchedulerCore({
      driveAppDataClient: clearClient,
      cloudBackupSettingsRepo: settingsRepo,
      readBackupSource: () => readRawBackupSourceFromDatabase(testDb),
      getStorageHealth: makeHealthyStorage,
      appVersion: "0.7.0",
      logger: clearLogger,
    });
    clearScheduler.requestAutoBackup("app-resume");
    await vi.advanceTimersByTimeAsync(BACKUP_AUTO_DEBOUNCE_MS);
    await vi.waitFor(() => {
      expect(
        clearLogger
          .getEntries()
          .some((e) => e.detail?.includes("baseline-missing")),
      ).toBe(true);
    });
    await clearScheduler.waitForIdle();
    clearScheduler.pause("reader");
    clearScheduler.resume("reader");
    await vi.advanceTimersByTimeAsync(BACKUP_AUTO_DEBOUNCE_MS);
    await clearScheduler.waitForIdle();
    expect(clearClient.listBackups).toHaveBeenCalledTimes(1);
    clearScheduler.dispose();

    // 2. baseline-missing かつ listBackups 待機中に変更通知 -> ダーティ維持
    let mutatedDuringBaselineCheck = false;
    const keepClient: DriveAppDataClient = {
      listBackups: vi.fn().mockImplementation(async () => {
        if (!mutatedDuringBaselineCheck) {
          mutatedDuringBaselineCheck = true;
          keepScheduler.notifyDataChanged();
        }
        return [existingAuto];
      }),
      uploadBackup: vi.fn(),
      downloadBackup: vi.fn(),
      deleteBackup: vi.fn(),
      listCoverFiles: vi.fn(async () => []),
      uploadCoverFile: vi.fn(),
      downloadCoverFile: vi.fn(async () => new Uint8Array()),
      deleteCoverFile: vi.fn(async () => undefined),
    };
    const keepScheduler = new CloudBackupSchedulerCore({
      driveAppDataClient: keepClient,
      cloudBackupSettingsRepo: settingsRepo,
      readBackupSource: () => readRawBackupSourceFromDatabase(testDb),
      getStorageHealth: makeHealthyStorage,
      appVersion: "0.7.0",
    });
    keepScheduler.requestAutoBackup("app-resume");
    await vi.advanceTimersByTimeAsync(BACKUP_AUTO_DEBOUNCE_MS);
    await vi.waitFor(() => {
      expect(keepClient.listBackups).toHaveBeenCalledTimes(1);
    });
    await vi.advanceTimersByTimeAsync(BACKUP_AUTO_DEBOUNCE_MS);
    await vi.waitFor(() => {
      expect(keepClient.listBackups).toHaveBeenCalledTimes(2);
    });
    keepScheduler.dispose();

    // 3. listBackups 失敗（一時障害） -> ダーティ維持され resume 後に再試行される
    const retryLogger = createDiagnosticLogger(20);
    const retryClient: DriveAppDataClient = {
      listBackups: vi
        .fn()
        .mockRejectedValueOnce(new CloudBackupError("NETWORK_ERROR", "temp"))
        .mockResolvedValueOnce([existingAuto]),
      uploadBackup: vi.fn(),
      downloadBackup: vi.fn(),
      deleteBackup: vi.fn(),
      listCoverFiles: vi.fn(async () => []),
      uploadCoverFile: vi.fn(),
      downloadCoverFile: vi.fn(async () => new Uint8Array()),
      deleteCoverFile: vi.fn(async () => undefined),
    };
    const retryScheduler = new CloudBackupSchedulerCore({
      driveAppDataClient: retryClient,
      cloudBackupSettingsRepo: settingsRepo,
      readBackupSource: () => readRawBackupSourceFromDatabase(testDb),
      getStorageHealth: makeHealthyStorage,
      appVersion: "0.7.0",
      logger: retryLogger,
    });
    retryScheduler.requestAutoBackup("app-resume");
    await vi.advanceTimersByTimeAsync(BACKUP_AUTO_DEBOUNCE_MS);
    await vi.waitFor(() => {
      expect(retryClient.listBackups).toHaveBeenCalledTimes(1);
    });
    retryScheduler.pause("reader");
    retryScheduler.resume("reader");
    await vi.advanceTimersByTimeAsync(BACKUP_AUTO_DEBOUNCE_MS);
    await vi.waitFor(() => {
      expect(retryClient.listBackups).toHaveBeenCalledTimes(2);
    });
    retryScheduler.dispose();

    // 4. compareBackupMetadataDesc の同値 createdAt / fileId は 0 を返す
    expect(compareBackupMetadataDesc(existingAuto, existingAuto)).toBe(0);
  });

  it("Round2[P2]: clearLastSuccess({ onlyIfIdle: true })がrunAutoJob前段待機中は中断・クリアせず、idle時は通常クリアすること (AC-BK-08)", async () => {
    const mockClient = new MockDriveAppDataClient();
    const settingsRepo = new DexieCloudBackupSettingsRepository(testDb);
    const readDeferred =
      createDeferred<
        Awaited<ReturnType<typeof readRawBackupSourceFromDatabase>>
      >();
    let readCallCount = 0;
    const scheduler = new CloudBackupSchedulerCore({
      driveAppDataClient: mockClient,
      cloudBackupSettingsRepo: settingsRepo,
      readBackupSource: async () => {
        readCallCount += 1;
        if (readCallCount === 1) {
          return await readRawBackupSourceFromDatabase(testDb);
        }
        return await readDeferred.promise;
      },
      getStorageHealth: makeHealthyStorage,
      appVersion: "0.7.0",
      logger: createDiagnosticLogger(50),
    });

    // まずベースラインを確立
    expect((await scheduler.runManualBackup()).status).toBe("uploaded");
    const baselineAt = scheduler.getSnapshot().lastSuccessAt!;
    expect(baselineAt).not.toBeNull();

    // 15 分経過後に自動バックアップを開始させ、readBackupSource（phase: "running" 遷移前）で停止
    vi.advanceTimersByTime(BACKUP_AUTO_MIN_INTERVAL_MS);
    scheduler.notifyDataChanged();
    await vi.advanceTimersByTimeAsync(BACKUP_AUTO_DEBOUNCE_MS);
    await vi.waitFor(() => {
      expect(readCallCount).toBe(2);
    });
    expect(scheduler.getSnapshot().phase).toBe("completed");

    const clearSpy = vi.spyOn(settingsRepo, "clearLastBackupSuccess");
    await scheduler.clearLastSuccess({ onlyIfIdle: true });
    expect(clearSpy).not.toHaveBeenCalled();
    expect(scheduler.getSnapshot().lastSuccessAt).toBe(baselineAt);

    // readBackupSource を解放すると自動バックアップは中断されず正常完了する
    await testDb.series.update("series-1", { title: "変更後作品" });
    const updatedSource = await readRawBackupSourceFromDatabase(testDb);
    readDeferred.resolve(updatedSource);
    await scheduler.waitForIdle();
    expect(await mockClient.listBackups()).toHaveLength(2);
    expect(scheduler.getSnapshot().lastSuccessAt).not.toBeNull();

    // idle 時の onlyIfIdle: true は通常どおりベースラインをクリアする
    await scheduler.clearLastSuccess({ onlyIfIdle: true });
    expect(clearSpy).toHaveBeenCalledTimes(1);
    expect(scheduler.getSnapshot().lastSuccessAt).toBeNull();
    scheduler.dispose();
  });
});
