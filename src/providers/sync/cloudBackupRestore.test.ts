import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createDiagnosticLogger } from "../../diagnostics/diagnosticLogger";
import { ExLibrisDatabase, resetTestDb } from "../../storage/db";
import {
  DRIVE_START_PAGE_TOKEN_META_KEY,
  LAST_DRIVE_SYNC_AT_META_KEY,
  SYNCED_FOLDER_IDS_META_KEY,
  SYNCED_ROOT_FOLDER_IDS_META_KEY,
} from "../../storage/repositories/driveSyncMetaRepository";
import { DexieDriveSyncRootsRepository } from "../../storage/repositories/driveSyncRootsRepository";
import {
  CLOUD_BACKUP_SETTINGS_META_KEY,
  DexieCloudBackupSettingsRepository,
} from "../../storage/repositories/cloudBackupSettingsRepository";
import {
  COVER_BACKUP_LOCAL_MANIFEST_META_KEY,
  DexieCoverBackupMetaRepository,
} from "../../storage/repositories/coverBackupMetaRepository";
import { METADATA_SETTINGS_META_KEY } from "../../storage/repositories/metadataSettingsRepository";
import { DEFAULT_READER_SETTINGS_META_KEY } from "../../storage/repositories/readerSettingsRepository";
import { DexieSeriesRepository } from "../../storage/repositories/seriesRepository";
import { DexieVolumesRepository } from "../../storage/repositories/volumesRepository";
import {
  INITIAL_STORAGE_HEALTH_SNAPSHOT,
  type StorageHealthSnapshot,
} from "../../storage/storageHealthStore";
import type {
  BookmarkRecord,
  CollectionRecord,
  DriveSyncRootRecord,
  ReadingProgressRecord,
  SeriesCollectionRecord,
  SeriesRecord,
  VolumeRecord,
} from "../../storage/types";
import { CoverBackupSchedulerCore } from "./CoverBackupSchedulerCore";
import { compressBackupText } from "./backupCompression";
import { buildBackupPayload } from "./backupFormat";
import { CloudBackupError } from "./cloudBackupErrors";
import {
  type CloudBackupRestoreDeps,
  restoreBackupPayloadToDatabase,
  runCloudBackupRestore,
  validateBackupDataForRestore,
} from "./cloudBackupRestore";
import { MockDriveAppDataClient } from "./mockDriveAppDataClient";
import type {
  CloudBackupDataV1,
  CloudBackupMetadata,
  CloudBackupPayloadV1,
} from "./types";

function makeRoot(
  overrides: Partial<DriveSyncRootRecord> = {},
): DriveSyncRootRecord {
  return {
    folderId: "root-1",
    folderName: "SECRET_FOLDER_NAME_DO_NOT_LOG",
    displayName: "SECRET_DISPLAY_NAME",
    iconPreset: "manga",
    themePreset: "amber",
    enabled: 1,
    metadataFetchEnabled: 1,
    isSecret: 1,
    addedAt: 100,
    updatedAt: 200,
    deletedAt: null,
    ...overrides,
  };
}

function makeSeries(overrides: Partial<SeriesRecord> = {}): SeriesRecord {
  return {
    id: "series-1",
    title: "SECRET_WORK_TITLE_DO_NOT_LOG",
    titleReading: "ひみつさくひん",
    authors: ["SECRET_AUTHOR"],
    publisher: "出版社",
    label: "レーベル",
    tags: ["SF"],
    synopsis: "あらすじ",
    publicationStatus: "ongoing",
    knownTotalVolumes: 5,
    externalIds: { ndlId: "ndl-1" },
    metadataStatus: "resolved",
    sourceTitleKeys: ["ひみつさくひん"],
    metadataLocked: false,
    representativeVolumeId: "vol-1",
    readerPresetJson: null,
    lastReadAt: 500,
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
    fileSize: 2048,
    md5Checksum: "md5-1",
    driveModifiedTime: 300,
    coverBlob: new Blob(["old-cover"], { type: "image/webp" }),
    coverStatus: "ready",
    coverCropMode: "left-half",
    coverPageIndex: 2,
    coverUpdatedAt: 999,
    isTrashed: 0,
    addedAt: 110,
    updatedAt: 220,
    ...overrides,
  };
}

function makeProgress(
  overrides: Partial<ReadingProgressRecord> = {},
): ReadingProgressRecord {
  return {
    targetKey: "vol:vol-1",
    volumeId: "vol-1",
    currentPageIndex: 3,
    totalPageCount: 20,
    readStatus: "reading",
    spreadPageOffset: 1,
    lastReadAt: 400,
    updatedAt: 410,
    ...overrides,
  };
}

function makeCollection(
  overrides: Partial<CollectionRecord> = {},
): CollectionRecord {
  return {
    id: "col-1",
    name: "お気に入り",
    kind: "manual",
    smartFilterJson: null,
    sortOrder: 0,
    createdAt: 100,
    updatedAt: 200,
    deletedAt: null,
    ...overrides,
  };
}

function makeSeriesCollection(
  overrides: Partial<SeriesCollectionRecord> = {},
): SeriesCollectionRecord {
  return {
    id: "col-1:series-1",
    collectionId: "col-1",
    seriesId: "series-1",
    addedAt: 100,
    updatedAt: 200,
    deletedAt: null,
    ...overrides,
  };
}

function makeBookmark(overrides: Partial<BookmarkRecord> = {}): BookmarkRecord {
  return {
    id: "bm-1",
    volumeId: "vol-1",
    pageIndex: 4,
    note: "SECRET_BOOKMARK_NOTE_DO_NOT_LOG",
    createdAt: 100,
    updatedAt: 200,
    deletedAt: null,
    ...overrides,
  };
}

function makeBackupData(
  overrides: Partial<CloudBackupDataV1> = {},
): CloudBackupDataV1 {
  const volume = makeVolume();
  return {
    driveSyncRoots: [makeRoot()],
    series: [makeSeries()],
    volumes: [
      {
        id: volume.id,
        seriesId: volume.seriesId,
        volumeNumber: volume.volumeNumber,
        volumeLabel: volume.volumeLabel,
        rawFileName: volume.rawFileName,
        driveFileId: volume.driveFileId,
        parentFolderId: volume.parentFolderId,
        rootFolderId: volume.rootFolderId,
        fileSize: volume.fileSize,
        md5Checksum: volume.md5Checksum,
        driveModifiedTime: volume.driveModifiedTime,
        coverCropMode: volume.coverCropMode,
        coverPageIndex: volume.coverPageIndex,
        isTrashed: volume.isTrashed,
        addedAt: volume.addedAt,
        updatedAt: volume.updatedAt,
      },
    ],
    readingProgress: [makeProgress()],
    collections: [makeCollection()],
    seriesCollections: [makeSeriesCollection()],
    bookmarks: [makeBookmark()],
    defaultReaderSettingsJson: JSON.stringify({
      version: 3,
      readingDirection: "rtl",
      spreadMode: "auto",
      splitSpreadPages: false,
      autoCrop: true,
      shader: {
        blackLevel: 0,
        whiteLevel: 1,
        gamma: 1,
        sharpness: 0,
      },
      input: {
        tapPreset: "manga-right",
        customTapGrid: [
          "next",
          "toggle-hud",
          "prev",
          "next",
          "toggle-hud",
          "prev",
          "next",
          "toggle-hud",
          "prev",
        ],
        volumeKeyPagingMode: "normal",
      },
    }),
    ...overrides,
  };
}

async function makePayload(
  overrides: Partial<CloudBackupDataV1> = {},
  options: { readonly includesSecretWings?: boolean } = {},
): Promise<CloudBackupPayloadV1> {
  return buildBackupPayload({
    data: makeBackupData(overrides),
    includesSecretWings: options.includesSecretWings ?? true,
    appVersion: "0.7.0",
    kind: "manual",
    createdAt: 1_700_000_000_000,
  });
}

function makeMetadata(
  payload: CloudBackupPayloadV1,
  byteSize: number,
  overrides: Partial<CloudBackupMetadata> = {},
): CloudBackupMetadata {
  return {
    fileId: "bk-file-1",
    name: "ex-libris-backup-manual-1700000000000-aabbccdd.json.gz",
    kind: payload.kind,
    schemaVersion: payload.schemaVersion,
    appVersion: payload.appVersion,
    createdAt: payload.createdAt,
    byteSize,
    contentHash: payload.contentHash,
    counts: {
      roots: payload.data.driveSyncRoots.length,
      series: payload.data.series.length,
      volumes: payload.data.volumes.length,
      progress: payload.data.readingProgress.length,
      collections: payload.data.collections.length,
      seriesCollections: payload.data.seriesCollections.length,
      bookmarks: payload.data.bookmarks.length,
    },
    ...overrides,
  };
}

function makeStorageHealth(
  overrides: Partial<StorageHealthSnapshot> = {},
): StorageHealthSnapshot {
  return {
    ...INITIAL_STORAGE_HEALTH_SNAPSHOT,
    phase: "ready",
    healthKind: "healthy",
    ...overrides,
  };
}

function expectPayloadInvalid(fn: () => void): void {
  try {
    fn();
    expect.unreachable("Expected PAYLOAD_INVALID error");
  } catch (error) {
    expect(error).toBeInstanceOf(CloudBackupError);
    expect((error as CloudBackupError).code).toBe("PAYLOAD_INVALID");
  }
}

describe("cloudBackupRestore", () => {
  let testDb: ExLibrisDatabase;

  beforeEach(async () => {
    testDb = new ExLibrisDatabase(`CloudBackupRestoreTest-${Math.random()}`);
    await resetTestDb(testDb);
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await testDb.delete();
  });

  it("validateBackupDataForRestoreが7テーブル主キー重複・driveFileId重複・defaultReaderSettingsJson汚染/不正形式をPAYLOAD_INVALIDで拒否すること (AC-BK-12)", () => {
    // 正常: null / v1 / v2 / v3
    expect(() =>
      validateBackupDataForRestore(
        makeBackupData({ defaultReaderSettingsJson: null }),
      ),
    ).not.toThrow();
    expect(() =>
      validateBackupDataForRestore(
        makeBackupData({
          defaultReaderSettingsJson: JSON.stringify({
            version: 1,
            shader: { blackLevel: 0, whiteLevel: 1, gamma: 1, sharpness: 0 },
          }),
        }),
      ),
    ).not.toThrow();
    expect(() =>
      validateBackupDataForRestore(
        makeBackupData({
          defaultReaderSettingsJson: JSON.stringify({
            version: 2,
            readingDirection: "ltr",
            spreadMode: "single",
            splitSpreadPages: true,
            autoCrop: false,
            shader: { blackLevel: 0, whiteLevel: 1, gamma: 1, sharpness: 0 },
          }),
        }),
      ),
    ).not.toThrow();
    expect(() => validateBackupDataForRestore(makeBackupData())).not.toThrow();

    // 7 テーブル主キー重複 + volumes.driveFileId 重複
    const base = makeBackupData();
    expectPayloadInvalid(() =>
      validateBackupDataForRestore({
        ...base,
        driveSyncRoots: [makeRoot(), makeRoot({ folderName: "Dup" })],
      }),
    );
    expectPayloadInvalid(() =>
      validateBackupDataForRestore({
        ...base,
        series: [makeSeries(), makeSeries({ title: "Dup" })],
      }),
    );
    expectPayloadInvalid(() =>
      validateBackupDataForRestore({
        ...base,
        volumes: [
          base.volumes[0]!,
          { ...base.volumes[0]!, driveFileId: "df-2" },
        ],
      }),
    );
    expectPayloadInvalid(() =>
      validateBackupDataForRestore({
        ...base,
        volumes: [base.volumes[0]!, { ...base.volumes[0]!, id: "vol-2" }],
      }),
    );
    expectPayloadInvalid(() =>
      validateBackupDataForRestore({
        ...base,
        readingProgress: [
          makeProgress(),
          makeProgress({ currentPageIndex: 5 }),
        ],
      }),
    );
    expectPayloadInvalid(() =>
      validateBackupDataForRestore({
        ...base,
        collections: [makeCollection(), makeCollection({ name: "Dup" })],
      }),
    );
    expectPayloadInvalid(() =>
      validateBackupDataForRestore({
        ...base,
        seriesCollections: [
          makeSeriesCollection(),
          makeSeriesCollection({ addedAt: 999 }),
        ],
      }),
    );
    expectPayloadInvalid(() =>
      validateBackupDataForRestore({
        ...base,
        bookmarks: [makeBookmark(), makeBookmark({ note: "Dup" })],
      }),
    );
    expectPayloadInvalid(() =>
      validateBackupDataForRestore({
        ...base,
        readingProgress: [
          makeProgress({
            targetKey: "local:temp.zip:1234",
            volumeId: null,
          }),
        ],
      }),
    );

    // defaultReaderSettingsJson: 不正JSON・非プレーンオブジェクト・禁止キー汚染・スキーマ不適合
    const badSettings = [
      "{broken",
      "[]",
      '"string"',
      "123",
      '{"__proto__":{"polluted":true}}',
      '{"version":3,"input":{"constructor":{"x":1}}}',
      '{"version":3,"shader":{"prototype":{}}}',
      '{"version":3,"shader":"invalid"}',
      '{"version":3,"input":123}',
    ];
    for (const raw of badSettings) {
      expectPayloadInvalid(() =>
        validateBackupDataForRestore(
          makeBackupData({ defaultReaderSettingsJson: raw }),
        ),
      );
    }
  });

  it("restoreBackupPayloadToDatabaseが単一rwトランザクションで7テーブル置換・表紙pending初期化・local:*と端末固有データ保持・Driveカーソル4キー削除・失敗ロールバックを行うこと (AC-BK-13)", async () => {
    const existingRoot = makeRoot({
      folderId: "old-root",
      folderName: "OldRoot",
    });
    await testDb.driveSyncRoots.put(existingRoot);
    await testDb.series.put(makeSeries({ id: "old-series", title: "Old" }));
    await testDb.volumes.put(
      makeVolume({
        id: "old-vol",
        seriesId: "old-series",
        driveFileId: "old-df",
      }),
    );
    await testDb.readingProgress.bulkPut([
      makeProgress({ targetKey: "vol:old-vol", volumeId: "old-vol" }),
      makeProgress({
        targetKey: "local:temp.zip:1234",
        volumeId: null,
        currentPageIndex: 7,
      }),
    ]);
    await testDb.collections.put(makeCollection({ id: "old-col" }));
    await testDb.seriesCollections.put(
      makeSeriesCollection({
        id: "old-col:old-series",
        collectionId: "old-col",
        seriesId: "old-series",
      }),
    );
    await testDb.bookmarks.put(
      makeBookmark({ id: "old-bm", volumeId: "old-vol" }),
    );
    await testDb.zipIndexCache.put({
      cacheKey: "local:temp.zip:1234",
      pageCount: 1,
      entries: [],
      cachedAt: 100,
    });
    await testDb.syncMeta.bulkPut([
      { key: DRIVE_START_PAGE_TOKEN_META_KEY, value: "tok-1" },
      { key: LAST_DRIVE_SYNC_AT_META_KEY, value: "500" },
      { key: SYNCED_ROOT_FOLDER_IDS_META_KEY, value: '["old-root"]' },
      { key: SYNCED_FOLDER_IDS_META_KEY, value: '["sub-1"]' },
      {
        key: DEFAULT_READER_SETTINGS_META_KEY,
        value: '{"version":1,"shader":{}}',
      },
      {
        key: METADATA_SETTINGS_META_KEY,
        value: '{"version":1,"googleBooksApiKey":"SECRET_API_KEY"}',
      },
      {
        key: CLOUD_BACKUP_SETTINGS_META_KEY,
        value: '{"version":1,"autoBackupEnabled":false}',
      },
    ]);

    // 事前検証違反時は既存 DB へ一切触れないこと
    const invalidPayload = await makePayload({
      driveSyncRoots: [makeRoot(), makeRoot()],
    });
    await expect(
      restoreBackupPayloadToDatabase(testDb, invalidPayload),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof CloudBackupError && err.code === "PAYLOAD_INVALID",
    );
    expect(await testDb.driveSyncRoots.get("old-root")).toBeDefined();

    // 正常復元（defaultReaderSettingsJson !== null）
    const validPayload = await makePayload();
    const restoredCounts = await restoreBackupPayloadToDatabase(
      testDb,
      validPayload,
    );
    expect(restoredCounts).toEqual({
      roots: 1,
      series: 1,
      volumes: 1,
      progress: 1,
      collections: 1,
      seriesCollections: 1,
      bookmarks: 1,
    });
    expect(await testDb.driveSyncRoots.get("old-root")).toBeUndefined();
    expect(await testDb.driveSyncRoots.get("root-1")).toBeDefined();
    const restoredVol = await testDb.volumes.get("vol-1");
    expect(restoredVol).toMatchObject({
      id: "vol-1",
      coverBlob: null,
      coverStatus: "pending",
      coverUpdatedAt: null,
      coverCropMode: "left-half",
      coverPageIndex: 2,
      addedAt: 110,
      updatedAt: 220,
    });
    // vol:* 置換・local:* 完全保持
    expect(await testDb.readingProgress.get("vol:old-vol")).toBeUndefined();
    expect(await testDb.readingProgress.get("vol:vol-1")).toBeDefined();
    expect(
      await testDb.readingProgress.get("local:temp.zip:1234"),
    ).toMatchObject({ currentPageIndex: 7 });
    // Drive カーソル 4 キー削除・defaultReaderSettingsJson 更新・端末固有キー完全保持
    expect(
      await testDb.syncMeta.get(DRIVE_START_PAGE_TOKEN_META_KEY),
    ).toBeUndefined();
    expect(
      await testDb.syncMeta.get(LAST_DRIVE_SYNC_AT_META_KEY),
    ).toBeUndefined();
    expect(
      await testDb.syncMeta.get(SYNCED_ROOT_FOLDER_IDS_META_KEY),
    ).toBeUndefined();
    expect(
      await testDb.syncMeta.get(SYNCED_FOLDER_IDS_META_KEY),
    ).toBeUndefined();
    expect(
      (await testDb.syncMeta.get(DEFAULT_READER_SETTINGS_META_KEY))?.value,
    ).toBe(validPayload.data.defaultReaderSettingsJson);
    expect(
      (await testDb.syncMeta.get(METADATA_SETTINGS_META_KEY))?.value,
    ).toContain("SECRET_API_KEY");
    expect(
      (await testDb.syncMeta.get(CLOUD_BACKUP_SETTINGS_META_KEY))?.value,
    ).toContain("autoBackupEnabled");
    expect(await testDb.zipIndexCache.get("local:temp.zip:1234")).toBeDefined();

    // defaultReaderSettingsJson === null の場合は syncMeta キー削除
    const nullSettingsPayload = await makePayload({
      defaultReaderSettingsJson: null,
    });
    await restoreBackupPayloadToDatabase(testDb, nullSettingsPayload);
    expect(
      await testDb.syncMeta.get(DEFAULT_READER_SETTINGS_META_KEY),
    ).toBeUndefined();

    // トランザクション失敗時は自動ロールバック＆RESTORE_FAILED（cause 保持）
    const rootCause = new Error("tx boom");
    vi.spyOn(testDb.bookmarks, "bulkPut").mockRejectedValueOnce(rootCause);
    const nextPayload = await makePayload({
      driveSyncRoots: [makeRoot({ folderId: "new-root" })],
    });
    try {
      await restoreBackupPayloadToDatabase(testDb, nextPayload);
      expect.unreachable("Expected RESTORE_FAILED");
    } catch (error) {
      expect(error).toBeInstanceOf(CloudBackupError);
      expect((error as CloudBackupError).code).toBe("RESTORE_FAILED");
      expect((error as CloudBackupError).cause).toBe(rootCause);
    }
    expect(await testDb.driveSyncRoots.get("root-1")).toBeDefined();
    expect(await testDb.driveSyncRoots.get("new-root")).toBeUndefined();
  });

  it("runCloudBackupRestoreが事前ガード・スケジューラ排他・ベースライン反映・UIリセット・非機密ログ・無条件resumeを厳密に実行すること (AC-BK-14, AC-BK-15, AC-BK-16)", async () => {
    const payload = await makePayload({}, { includesSecretWings: true });
    const gzipBytes = await compressBackupText(JSON.stringify(payload));
    const metadata = makeMetadata(payload, gzipBytes.byteLength);

    const makeDeps = (
      overrides: Partial<CloudBackupRestoreDeps> = {},
    ): {
      readonly deps: CloudBackupRestoreDeps;
      readonly events: string[];
      readonly logger: ReturnType<typeof createDiagnosticLogger>;
    } => {
      const events: string[] = [];
      const logger = createDiagnosticLogger(50);
      const deps: CloudBackupRestoreDeps = {
        metadata,
        database: testDb,
        driveAppDataClient: {
          downloadBackup: vi.fn(async () => {
            events.push("download");
            return gzipBytes;
          }),
        },
        cloudBackupScheduler: {
          pause: vi.fn((reason) => events.push(`backup:pause:${reason}`)),
          resume: vi.fn((reason) => events.push(`backup:resume:${reason}`)),
          waitForIdle: vi.fn(async () => {
            events.push("backup:waitForIdle");
          }),
          applyRestoredBaseline: vi.fn(async () => {
            events.push("backup:applyRestoredBaseline");
          }),
        },
        coverExtractionScheduler: {
          pause: vi.fn((reason) => events.push(`cover:pause:${reason}`)),
          resume: vi.fn((reason) => events.push(`cover:resume:${reason}`)),
          syncQueue: vi.fn(async () => {
            events.push("cover:syncQueue");
          }),
        },
        metadataEnrichmentScheduler: {
          pause: vi.fn((reason) => events.push(`meta:pause:${reason}`)),
          resume: vi.fn((reason) => events.push(`meta:resume:${reason}`)),
          syncQueue: vi.fn(async () => {
            events.push("meta:syncQueue");
          }),
        },
        getStorageHealth: () =>
          makeStorageHealth({ healthKind: "empty-while-linked" }),
        hideSecretMode: vi.fn(() => events.push("hideSecretMode")),
        resetBookshelfUiState: vi.fn(() =>
          events.push("resetBookshelfUiState"),
        ),
        resetDriveSyncState: vi.fn(() => events.push("resetDriveSyncState")),
        resetReaderNavigationIntent: vi.fn(() =>
          events.push("resetReaderNavigationIntent"),
        ),
        refreshStorageDiagnostics: vi.fn(async () => {
          events.push("refreshStorageDiagnostics");
        }),
        logger,
        now: vi.fn().mockReturnValueOnce(1_000).mockReturnValueOnce(1_250),
        ...overrides,
      };
      return { deps, events, logger };
    };

    // 1. db-error / migration-error / phase:error / phase:initializing は pause・通信前に STORAGE_UNHEALTHY で拒否
    for (const badHealth of [
      makeStorageHealth({ healthKind: "db-error" }),
      makeStorageHealth({ healthKind: "migration-error" }),
      makeStorageHealth({ phase: "error", healthKind: "healthy" }),
      makeStorageHealth({ phase: "initializing", healthKind: "healthy" }),
    ]) {
      const h = makeDeps({ getStorageHealth: () => badHealth });
      await expect(runCloudBackupRestore(h.deps)).rejects.toSatisfy(
        (err: unknown) =>
          err instanceof CloudBackupError && err.code === "STORAGE_UNHEALTHY",
      );
      expect(h.events).toEqual([]);
    }

    // 2. 未知 schemaVersion は pause・通信前に UNSUPPORTED_SCHEMA で拒否
    const badSchema = makeDeps({
      metadata: makeMetadata(payload, gzipBytes.byteLength, {
        schemaVersion: 2,
      }),
    });
    await expect(runCloudBackupRestore(badSchema.deps)).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof CloudBackupError && err.code === "UNSUPPORTED_SCHEMA",
    );
    expect(badSchema.events).toEqual([]);

    // 3. empty-while-linked からの正常復元 + 呼び出し順 + ベースライン引数 + 非機密ログ
    const ok = makeDeps();
    const result = await runCloudBackupRestore(ok.deps);
    expect(result).toEqual({
      counts: metadata.counts,
      schemaVersion: 1,
      appVersion: "0.7.0",
      kind: "manual",
      createdAt: payload.createdAt,
      byteSize: gzipBytes.byteLength,
      contentHash: payload.contentHash,
      durationMs: 250,
    });
    expect(ok.events).toEqual([
      "cover:pause:storage-maintenance",
      "meta:pause:storage-maintenance",
      "backup:pause:storage-maintenance",
      "backup:waitForIdle",
      "download",
      "hideSecretMode",
      "resetBookshelfUiState",
      "resetDriveSyncState",
      "resetReaderNavigationIntent",
      "backup:applyRestoredBaseline",
      "cover:syncQueue",
      "meta:syncQueue",
      "refreshStorageDiagnostics",
      "cover:resume:storage-maintenance",
      "meta:resume:storage-maintenance",
      "backup:resume:storage-maintenance",
    ]);
    expect(
      ok.deps.cloudBackupScheduler.applyRestoredBaseline,
    ).toHaveBeenCalledWith({
      lastSuccessAt: metadata.createdAt,
      lastSuccessKind: metadata.kind,
      lastSuccessByteSize: gzipBytes.byteLength,
      lastSuccessContentHash: payload.contentHash,
      lastSuccessCounts: metadata.counts,
    });

    const logDump = JSON.stringify(ok.logger.getEntries());
    expect(logDump).toContain("kind=manual");
    expect(logDump).toContain("schemaVersion=1");
    expect(logDump).toContain(`compressedBytes=${gzipBytes.byteLength}`);
    expect(logDump).toContain("durationMs=250");
    expect(logDump).not.toMatch(
      /SECRET_WORK_TITLE_DO_NOT_LOG|SECRET_FOLDER_NAME_DO_NOT_LOG|SECRET_DISPLAY_NAME|SECRET_AUTHOR|SECRET_BOOKMARK_NOTE_DO_NOT_LOG|includesSecretWings|isSecret|ya29\.|SECRET_API_KEY/,
    );

    // 4. 事後ステップ(applyRestoredBaseline/syncQueue/refreshStorageDiagnostics)が例外を送出しても同期リセット・復元成功・resume を維持
    const postErr = makeDeps({
      cloudBackupScheduler: {
        pause: vi.fn(),
        resume: vi.fn(),
        waitForIdle: vi.fn(async () => undefined),
        applyRestoredBaseline: vi
          .fn()
          .mockRejectedValueOnce(new Error("baseline fail")),
      },
      coverExtractionScheduler: {
        pause: vi.fn(),
        resume: vi.fn(),
        syncQueue: vi.fn().mockRejectedValueOnce(new Error("cover fail")),
      },
      metadataEnrichmentScheduler: {
        pause: vi.fn(),
        resume: vi.fn(),
        syncQueue: vi.fn().mockRejectedValueOnce(new Error("meta fail")),
      },
      refreshStorageDiagnostics: vi
        .fn()
        .mockRejectedValueOnce(new Error("diag fail")),
    });
    await expect(runCloudBackupRestore(postErr.deps)).resolves.toMatchObject({
      schemaVersion: 1,
    });
    expect(postErr.deps.hideSecretMode).toHaveBeenCalledTimes(1);
    expect(postErr.deps.resetBookshelfUiState).toHaveBeenCalledTimes(1);
    expect(postErr.deps.resetDriveSyncState).toHaveBeenCalledTimes(1);
    expect(postErr.deps.resetReaderNavigationIntent).toHaveBeenCalledTimes(1);
    expect(
      postErr.deps.coverExtractionScheduler.syncQueue,
    ).toHaveBeenCalledTimes(1);
    expect(
      postErr.deps.metadataEnrichmentScheduler.syncQueue,
    ).toHaveBeenCalledTimes(1);
    expect(postErr.deps.refreshStorageDiagnostics).toHaveBeenCalledTimes(1);
    expect(
      postErr.logger
        .getEntries()
        .filter((e) => e.level === "warn")
        .map((e) => e.detail),
    ).toEqual([
      "reason=apply-restored-baseline",
      "reason=cover-sync-queue",
      "reason=metadata-sync-queue",
      "reason=storage-diagnostics",
    ]);
    expect(postErr.deps.coverExtractionScheduler.resume).toHaveBeenCalledWith(
      "storage-maintenance",
    );
    expect(
      postErr.deps.metadataEnrichmentScheduler.resume,
    ).toHaveBeenCalledWith("storage-maintenance");
    expect(postErr.deps.cloudBackupScheduler.resume).toHaveBeenCalledWith(
      "storage-maintenance",
    );

    // 5. downloadBackup 失敗（CloudBackupError / 非 CloudBackupError）→ errorCode のみログ & 無条件 resume
    const cbErr = makeDeps({
      driveAppDataClient: {
        downloadBackup: vi
          .fn()
          .mockRejectedValueOnce(new CloudBackupError("NOT_FOUND", "missing")),
      },
    });
    await expect(runCloudBackupRestore(cbErr.deps)).rejects.toMatchObject({
      code: "NOT_FOUND",
    });
    expect(
      cbErr.logger.getEntries().some((e) => e.detail === "errorCode=NOT_FOUND"),
    ).toBe(true);
    expect(cbErr.deps.cloudBackupScheduler.resume).toHaveBeenCalledWith(
      "storage-maintenance",
    );
    expect(
      cbErr.deps.cloudBackupScheduler.applyRestoredBaseline,
    ).not.toHaveBeenCalled();

    const unknownErr = makeDeps({
      driveAppDataClient: {
        downloadBackup: vi.fn().mockRejectedValueOnce(new Error("unexpected")),
      },
    });
    await expect(runCloudBackupRestore(unknownErr.deps)).rejects.toThrow(
      "unexpected",
    );
    expect(
      unknownErr.logger
        .getEntries()
        .some((e) => e.detail === "errorCode=RESTORE_FAILED"),
    ).toBe(true);
    expect(unknownErr.deps.cloudBackupScheduler.resume).toHaveBeenCalledWith(
      "storage-maintenance",
    );

    // 6. AbortError は非ログ再送出 & 無条件 resume
    const aborted = makeDeps({
      driveAppDataClient: {
        downloadBackup: vi
          .fn()
          .mockRejectedValueOnce(new DOMException("Aborted", "AbortError")),
      },
    });
    const abortLogBefore = aborted.logger.getEntries().length;
    await expect(runCloudBackupRestore(aborted.deps)).rejects.toMatchObject({
      name: "AbortError",
    });
    expect(
      aborted.logger.getEntries().filter((e) => e.level === "error").length,
    ).toBe(0);
    expect(aborted.logger.getEntries().length).toBe(abortLogBefore + 1);
    expect(aborted.deps.coverExtractionScheduler.resume).toHaveBeenCalledWith(
      "storage-maintenance",
    );
    expect(
      aborted.deps.metadataEnrichmentScheduler.resume,
    ).toHaveBeenCalledWith("storage-maintenance");
    expect(aborted.deps.cloudBackupScheduler.resume).toHaveBeenCalledWith(
      "storage-maintenance",
    );

    // 7. signal 未中断時のエラーは error ログ記録、signal 中断レース時は非ログ再送出
    const activeController = new AbortController();
    const activeSignalErr = makeDeps({
      signal: activeController.signal,
      driveAppDataClient: {
        downloadBackup: vi
          .fn()
          .mockRejectedValueOnce(new CloudBackupError("FORBIDDEN", "denied")),
      },
    });
    await expect(
      runCloudBackupRestore(activeSignalErr.deps),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });
    expect(
      activeSignalErr.logger
        .getEntries()
        .some((e) => e.detail === "errorCode=FORBIDDEN"),
    ).toBe(true);

    const raceController = new AbortController();
    const raceAbortErr = makeDeps({
      signal: raceController.signal,
      driveAppDataClient: {
        downloadBackup: vi.fn().mockImplementationOnce(async () => {
          raceController.abort();
          throw new Error("socket reset during abort");
        }),
      },
    });
    await expect(runCloudBackupRestore(raceAbortErr.deps)).rejects.toThrow(
      "socket reset during abort",
    );
    expect(
      raceAbortErr.logger.getEntries().filter((e) => e.level === "error")
        .length,
    ).toBe(0);

    // 8. metadata.schemaVersion=1 でも実ペイロードが schemaVersion=2 の場合は UNSUPPORTED_SCHEMA で拒否し DB 未変更
    const v2Gzip = await compressBackupText(
      JSON.stringify({ ...payload, schemaVersion: 2 }),
    );
    const v2Mismatch = makeDeps({
      driveAppDataClient: {
        downloadBackup: vi.fn().mockResolvedValueOnce(v2Gzip),
      },
    });
    await expect(runCloudBackupRestore(v2Mismatch.deps)).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof CloudBackupError && err.code === "UNSUPPORTED_SCHEMA",
    );
    expect(
      v2Mismatch.logger
        .getEntries()
        .some((e) => e.detail === "errorCode=UNSUPPORTED_SCHEMA"),
    ).toBe(true);

    // 9. デフォルト logger / now 経路も動作すること
    const defaultOpts = makeDeps({ logger: undefined, now: undefined });
    await expect(
      runCloudBackupRestore(defaultOpts.deps),
    ).resolves.toMatchObject({ schemaVersion: 1 });
  });

  it("includesSecretWings=falseの復元時にローカルシークレット館データと破損スマート棚を保持して整合マージし、表紙Blobと非機密件数ログを保護すること (AC-BK-13, AC-BK-16)", async () => {
    const secretCoverBlob = new Blob(["secret-cover-bytes"], {
      type: "image/webp",
    });
    const normalCoverBlob = new Blob(["normal-cover-bytes"], {
      type: "image/webp",
    });

    await testDb.driveSyncRoots.bulkPut([
      makeRoot({
        folderId: "root-normal",
        folderName: "Normal",
        isSecret: 0,
      }),
      makeRoot({
        folderId: "root-secret",
        folderName: "LOCAL_SECRET_WING_NAME",
        isSecret: 1,
      }),
      makeRoot({
        folderId: "root-secret-tomb",
        folderName: "DeletedSecret",
        isSecret: 1,
        enabled: 0,
        deletedAt: 700,
      }),
      makeRoot({
        folderId: "root-reclassified",
        folderName: "TurnedSecretLocally",
        isSecret: 1,
      }),
    ]);

    await testDb.series.bulkPut([
      makeSeries({ id: "series-normal-old", title: "OldNormal" }),
      makeSeries({
        id: "series-secret-only",
        title: "LOCAL_SECRET_SERIES_TITLE",
        representativeVolumeId: "vol-secret-1",
      }),
      makeSeries({
        id: "series-secret-tomb",
        title: "DeletedSecretSeries",
        representativeVolumeId: "vol-secret-tomb",
        deletedAt: 800,
      }),
      makeSeries({
        id: "series-secret-collide-alive",
        title: "LocalSecretAlive",
        representativeVolumeId: "vol-reclass-local",
        deletedAt: null,
      }),
      makeSeries({
        id: "series-secret-collide-tomb",
        title: "LocalSecretTomb",
        representativeVolumeId: "vol-secret-tomb-2",
        deletedAt: 650,
      }),
      makeSeries({
        id: "series-mixed-in-payload",
        title: "MixedLocal",
        representativeVolumeId: "vol-mixed-secret",
        deletedAt: null,
      }),
      makeSeries({
        id: "series-mixed-payload-tomb",
        title: "MixedLocalActive",
        representativeVolumeId: "vol-mixed-secret-2",
        deletedAt: null,
      }),
      makeSeries({
        id: "series-mixed-absent-in-payload",
        title: "MixedCreatedAfterBackup",
        representativeVolumeId: "vol-mixed-secret-3",
        deletedAt: null,
      }),
      makeSeries({
        id: "series-mixed-rep-null",
        title: "MixedLocalNormalRep",
        representativeVolumeId: "vol-mixed-normal-2",
        deletedAt: null,
      }),
      makeSeries({
        id: "series-secret-dropped-rep",
        title: "MixedDroppedRep",
        representativeVolumeId: "vol-mixed-normal-3",
        deletedAt: null,
      }),
      makeSeries({
        id: "series-no-volumes",
        title: "EmptyLocalSeries",
        representativeVolumeId: null,
      }),
    ]);

    await testDb.volumes.bulkPut([
      makeVolume({
        id: "vol-normal-old",
        seriesId: "series-normal-old",
        rootFolderId: "root-normal",
        driveFileId: "df-normal-old",
        coverBlob: normalCoverBlob,
        coverStatus: "ready",
        coverUpdatedAt: 111,
      }),
      makeVolume({
        id: "vol-secret-1",
        seriesId: "series-secret-only",
        rootFolderId: "root-secret",
        driveFileId: "df-secret-1",
        coverBlob: secretCoverBlob,
        coverStatus: "ready",
        coverUpdatedAt: 555,
      }),
      makeVolume({
        id: "vol-secret-no-local-prog",
        seriesId: "series-secret-only",
        rootFolderId: "root-secret",
        driveFileId: "df-secret-no-prog",
        coverBlob: secretCoverBlob,
        coverStatus: "ready",
        coverUpdatedAt: 556,
      }),
      makeVolume({
        id: "vol-secret-tomb",
        seriesId: "series-secret-tomb",
        rootFolderId: "root-secret-tomb",
        driveFileId: "df-secret-tomb",
        isTrashed: 1,
      }),
      makeVolume({
        id: "vol-secret-tomb-2",
        seriesId: "series-secret-collide-tomb",
        rootFolderId: "root-secret",
        driveFileId: "df-secret-tomb-2",
        isTrashed: 1,
      }),
      makeVolume({
        id: "vol-reclass-local",
        seriesId: "series-secret-collide-alive",
        rootFolderId: "root-reclassified",
        driveFileId: "df-reclass-shared",
        coverBlob: secretCoverBlob,
        coverStatus: "ready",
        coverUpdatedAt: 777,
      }),
      makeVolume({
        id: "vol-mixed-normal",
        seriesId: "series-mixed-in-payload",
        rootFolderId: "root-normal",
        driveFileId: "df-mixed-normal",
      }),
      makeVolume({
        id: "vol-mixed-secret",
        seriesId: "series-mixed-in-payload",
        rootFolderId: "root-secret",
        driveFileId: "df-mixed-secret",
        coverBlob: secretCoverBlob,
        coverStatus: "ready",
        coverUpdatedAt: 888,
      }),
      makeVolume({
        id: "vol-mixed-secret-2",
        seriesId: "series-mixed-payload-tomb",
        rootFolderId: "root-secret",
        driveFileId: "df-mixed-secret-2",
      }),
      makeVolume({
        id: "vol-mixed-normal-2",
        seriesId: "series-mixed-rep-null",
        rootFolderId: "root-normal",
        driveFileId: "df-mixed-normal-2",
      }),
      makeVolume({
        id: "vol-mixed-secret-4",
        seriesId: "series-mixed-rep-null",
        rootFolderId: "root-secret",
        driveFileId: "df-mixed-secret-4",
      }),
      makeVolume({
        id: "vol-mixed-normal-absent",
        seriesId: "series-mixed-absent-in-payload",
        rootFolderId: "root-normal",
        driveFileId: "df-mixed-normal-absent",
      }),
      makeVolume({
        id: "vol-mixed-secret-3",
        seriesId: "series-mixed-absent-in-payload",
        rootFolderId: "root-secret",
        driveFileId: "df-mixed-secret-3",
      }),
      makeVolume({
        id: "vol-mixed-secret-5",
        seriesId: "series-secret-dropped-rep",
        rootFolderId: "root-secret",
        driveFileId: "df-mixed-secret-5",
      }),
    ]);

    await testDb.readingProgress.bulkPut([
      makeProgress({
        targetKey: "vol:vol-normal-old",
        volumeId: "vol-normal-old",
      }),
      makeProgress({
        targetKey: "vol:vol-secret-1",
        volumeId: "vol-secret-1",
        currentPageIndex: 9,
      }),
      makeProgress({
        targetKey: "vol:corrupt-null",
        volumeId: null,
        currentPageIndex: 1,
      }),
      makeProgress({
        targetKey: "local:device-only.cbz:10",
        volumeId: null,
        currentPageIndex: 4,
      }),
    ]);

    await testDb.bookmarks.bulkPut([
      makeBookmark({ id: "bm-normal-old", volumeId: "vol-normal-old" }),
      makeBookmark({
        id: "bm-secret-1",
        volumeId: "vol-secret-1",
        note: "LOCAL_SECRET_NOTE",
      }),
      makeBookmark({
        id: "bm-secret-collide",
        volumeId: "vol-secret-1",
        note: "local-wins-note",
      }),
    ]);

    await testDb.collections.bulkPut([
      makeCollection({
        id: "col-smart-normal-old",
        kind: "smart",
        smartFilterJson: JSON.stringify({
          version: 1,
          criteria: {
            query: "",
            rootFolderId: "root-normal",
            readStatus: "all",
            tags: [],
          },
        }),
      }),
      makeCollection({
        id: "col-smart-all-old",
        kind: "smart",
        smartFilterJson: JSON.stringify({
          version: 1,
          criteria: {
            query: "SF",
            rootFolderId: null,
            readStatus: "all",
            tags: [],
          },
        }),
      }),
      makeCollection({
        id: "col-smart-secret",
        kind: "smart",
        smartFilterJson: JSON.stringify({
          version: 1,
          criteria: {
            query: "",
            rootFolderId: "root-secret",
            readStatus: "all",
            tags: [],
          },
        }),
      }),
      makeCollection({
        id: "col-smart-invalid",
        kind: "smart",
        smartFilterJson: "{corrupt",
      }),
      makeCollection({
        id: "col-manual-in-payload",
        name: "LocalOldName",
        kind: "manual",
      }),
      makeCollection({
        id: "col-manual-secret-only-absent",
        name: "LocalManualForSecret",
        kind: "manual",
      }),
      makeCollection({
        id: "col-manual-tomb-only-absent",
        name: "LocalManualUnused",
        kind: "manual",
      }),
    ]);

    await testDb.seriesCollections.bulkPut([
      makeSeriesCollection({
        id: "col-manual-in-payload:series-secret-only",
        collectionId: "col-manual-in-payload",
        seriesId: "series-secret-only",
      }),
      makeSeriesCollection({
        id: "col-manual-secret-only-absent:series-secret-only",
        collectionId: "col-manual-secret-only-absent",
        seriesId: "series-secret-only",
      }),
      makeSeriesCollection({
        id: "col-manual-tomb-only-absent:series-secret-only",
        collectionId: "col-manual-tomb-only-absent",
        seriesId: "series-secret-only",
        deletedAt: 900,
      }),
      makeSeriesCollection({
        id: "col-manual-in-payload:series-mixed-in-payload",
        collectionId: "col-manual-in-payload",
        seriesId: "series-mixed-in-payload",
      }),
      makeSeriesCollection({
        id: "col-manual-secret-only-absent:series-mixed-absent-in-payload",
        collectionId: "col-manual-secret-only-absent",
        seriesId: "series-mixed-absent-in-payload",
      }),
      makeSeriesCollection({
        id: "col-manual-in-payload:series-normal-old",
        collectionId: "col-manual-in-payload",
        seriesId: "series-normal-old",
      }),
    ]);

    const payload = await makePayload(
      {
        driveSyncRoots: [
          makeRoot({
            folderId: "root-normal",
            folderName: "NormalRestored",
            isSecret: 0,
          }),
          // ローカルでシークレット化されたルートとの衝突（ローカル優先）
          makeRoot({
            folderId: "root-reclassified",
            folderName: "PayloadNonSecret",
            isSecret: 0,
          }),
        ],
        series: [
          makeSeries({
            id: "series-normal-restored",
            title: "RestoredNormal",
            representativeVolumeId: "vol-normal-restored",
          }),
          makeSeries({
            id: "series-secret-collide-alive",
            title: "PayloadSeriesMeta",
            representativeVolumeId: "vol-reclass-dropped",
            deletedAt: 999,
          }),
          makeSeries({
            id: "series-secret-collide-tomb",
            title: "PayloadTombMeta",
            representativeVolumeId: null,
            deletedAt: 1000,
          }),
          makeSeries({
            id: "series-mixed-in-payload",
            title: "MixedPayloadMeta",
            representativeVolumeId: null,
            deletedAt: null,
          }),
          makeSeries({
            id: "series-mixed-payload-tomb",
            title: "MixedPayloadTomb",
            representativeVolumeId: null,
            deletedAt: 1001,
          }),
          makeSeries({
            id: "series-mixed-rep-null",
            title: "MixedRepNullPayload",
            representativeVolumeId: null,
            deletedAt: null,
          }),
          makeSeries({
            id: "series-secret-dropped-rep",
            title: "DroppedRepPayload",
            representativeVolumeId: "vol-dropped-by-df-collision",
            deletedAt: null,
          }),
          makeSeries({
            id: "series-orphan-secret-in-payload",
            title: "OrphanPayload",
            representativeVolumeId: null,
            deletedAt: null,
          }),
        ],
        volumes: [
          {
            ...makeVolume({
              id: "vol-normal-restored",
              seriesId: "series-normal-restored",
              rootFolderId: "root-normal",
              driveFileId: "df-normal-restored",
            }),
            coverBlob: undefined,
            coverStatus: undefined,
            coverUpdatedAt: undefined,
          } as unknown as CloudBackupDataV1["volumes"][number],
          // ローカルでシークレット化されたルート配下の巻 -> ドロップ
          {
            ...makeVolume({
              id: "vol-reclass-dropped",
              seriesId: "series-secret-collide-alive",
              rootFolderId: "root-reclassified",
              driveFileId: "df-reclass-other",
            }),
            coverBlob: undefined,
            coverStatus: undefined,
            coverUpdatedAt: undefined,
          } as unknown as CloudBackupDataV1["volumes"][number],
          // driveFileId がローカルシークレット巻と衝突 -> ドロップ
          {
            ...makeVolume({
              id: "vol-dropped-by-df-collision",
              seriesId: "series-secret-dropped-rep",
              rootFolderId: "root-normal",
              driveFileId: "df-reclass-shared",
            }),
            coverBlob: undefined,
            coverStatus: undefined,
            coverUpdatedAt: undefined,
          } as unknown as CloudBackupDataV1["volumes"][number],
          // id がローカルシークレット巻と衝突 -> ドロップ（ローカル保持）
          {
            ...makeVolume({
              id: "vol-secret-1",
              seriesId: "series-normal-restored",
              rootFolderId: "root-normal",
              driveFileId: "df-id-collision-payload",
            }),
            coverBlob: undefined,
            coverStatus: undefined,
            coverUpdatedAt: undefined,
          } as unknown as CloudBackupDataV1["volumes"][number],
        ],
        readingProgress: [
          makeProgress({
            targetKey: "vol:vol-normal-restored",
            volumeId: "vol-normal-restored",
            currentPageIndex: 3,
          }),
          makeProgress({
            targetKey: "vol:vol-secret-1",
            volumeId: "vol-secret-1",
            currentPageIndex: 1,
          }),
          makeProgress({
            targetKey: "vol:vol-secret-no-local-prog",
            volumeId: "vol-secret-no-local-prog",
            currentPageIndex: 2,
          }),
          makeProgress({
            targetKey: "vol:vol-dropped-by-df-collision",
            volumeId: "vol-dropped-by-df-collision",
            currentPageIndex: 5,
          }),
        ],
        collections: [
          makeCollection({
            id: "col-manual-in-payload",
            name: "PayloadUpdatedName",
            kind: "manual",
          }),
          // ローカル破損/シークレットスマート棚との id 衝突 -> ローカル優先
          makeCollection({
            id: "col-smart-secret",
            name: "PayloadOverwriteAttempt",
            kind: "manual",
          }),
          makeCollection({
            id: "col-smart-normal-new",
            name: "NewSmartNormal",
            kind: "smart",
            smartFilterJson: JSON.stringify({
              version: 1,
              criteria: {
                query: "",
                rootFolderId: "root-normal",
                readStatus: "reading",
                tags: [],
              },
            }),
          }),
        ],
        seriesCollections: [
          makeSeriesCollection({
            id: "col-manual-in-payload:series-normal-restored",
            collectionId: "col-manual-in-payload",
            seriesId: "series-normal-restored",
          }),
          makeSeriesCollection({
            id: "col-manual-in-payload:series-secret-only",
            collectionId: "col-manual-in-payload",
            seriesId: "series-secret-only",
            deletedAt: 1234,
          }),
        ],
        bookmarks: [
          makeBookmark({
            id: "bm-normal-restored",
            volumeId: "vol-normal-restored",
          }),
          makeBookmark({
            id: "bm-secret-collide",
            volumeId: "vol-normal-restored",
            note: "payload-should-lose",
          }),
          makeBookmark({
            id: "bm-targets-secret",
            volumeId: "vol-secret-1",
            note: "payload-targets-secret",
          }),
          makeBookmark({
            id: "bm-targets-dropped",
            volumeId: "vol-dropped-by-df-collision",
            note: "payload-targets-dropped",
          }),
        ],
      },
      { includesSecretWings: false },
    );

    const gzipBytes = await compressBackupText(JSON.stringify(payload));
    const metadata = makeMetadata(payload, gzipBytes.byteLength);
    const logger = createDiagnosticLogger(50);
    const applyRestoredBaseline = vi.fn(async () => undefined);
    const beforeSecretVol = await testDb.volumes.get("vol-secret-1");
    const volumesClearSpy = vi.spyOn(testDb.volumes, "clear");
    const volumesBulkDeleteSpy = vi.spyOn(testDb.volumes, "bulkDelete");
    const volumesBulkPutSpy = vi.spyOn(testDb.volumes, "bulkPut");

    const result = await runCloudBackupRestore({
      metadata,
      database: testDb,
      driveAppDataClient: {
        downloadBackup: vi.fn(async () => gzipBytes),
      },
      cloudBackupScheduler: {
        pause: vi.fn(),
        resume: vi.fn(),
        waitForIdle: vi.fn(async () => undefined),
        applyRestoredBaseline,
      },
      coverExtractionScheduler: {
        pause: vi.fn(),
        resume: vi.fn(),
        syncQueue: vi.fn(async () => undefined),
      },
      metadataEnrichmentScheduler: {
        pause: vi.fn(),
        resume: vi.fn(),
        syncQueue: vi.fn(async () => undefined),
      },
      getStorageHealth: () => makeStorageHealth(),
      hideSecretMode: vi.fn(),
      resetBookshelfUiState: vi.fn(),
      resetDriveSyncState: vi.fn(),
      resetReaderNavigationIntent: vi.fn(),
      refreshStorageDiagnostics: vi.fn(async () => undefined),
      logger,
    });

    // 非機密: 戻り値・applyRestoredBaseline・診断ログはペイロード本来の件数のみを返しシークレット有無や件数差を露出しない
    expect(result.counts).toEqual(metadata.counts);
    expect(applyRestoredBaseline).toHaveBeenCalledWith({
      lastSuccessAt: metadata.createdAt,
      lastSuccessKind: metadata.kind,
      lastSuccessByteSize: gzipBytes.byteLength,
      lastSuccessContentHash: payload.contentHash,
      lastSuccessCounts: metadata.counts,
    });
    const logDump = JSON.stringify(logger.getEntries());
    expect(logDump).toContain(`volumes=${metadata.counts.volumes}`);
    expect(logDump).not.toMatch(
      /LOCAL_SECRET_WING_NAME|LOCAL_SECRET_SERIES_TITLE|LOCAL_SECRET_NOTE|includesSecretWings|isSecret/,
    );

    // 1. driveSyncRoots: ローカルシークレット館（Tombstone 含む）保持 & 衝突時はローカル優先
    const roots = await testDb.driveSyncRoots.toArray();
    expect(roots.map((r) => r.folderId).sort()).toEqual([
      "root-normal",
      "root-reclassified",
      "root-secret",
      "root-secret-tomb",
    ]);
    expect(
      (await testDb.driveSyncRoots.get("root-reclassified"))?.isSecret,
    ).toBe(1);
    expect((await testDb.driveSyncRoots.get("root-normal"))?.folderName).toBe(
      "NormalRestored",
    );

    // 2. volumes: ローカルシークレット巻は表紙 Blob 保持、ペイロード通常巻は pending、衝突/再分類巻はドロップ
    const volumes = await testDb.volumes.toArray();
    expect(volumes.map((v) => v.id).sort()).toEqual([
      "vol-mixed-secret",
      "vol-mixed-secret-2",
      "vol-mixed-secret-3",
      "vol-mixed-secret-4",
      "vol-mixed-secret-5",
      "vol-normal-restored",
      "vol-reclass-local",
      "vol-secret-1",
      "vol-secret-no-local-prog",
      "vol-secret-tomb",
      "vol-secret-tomb-2",
    ]);
    expect(volumesClearSpy).not.toHaveBeenCalled();
    expect(volumesBulkDeleteSpy).toHaveBeenCalledTimes(1);
    expect(volumesBulkDeleteSpy.mock.calls[0]?.[0]).not.toContain(
      "vol-secret-1",
    );
    expect(volumesBulkPutSpy).toHaveBeenCalledTimes(1);
    expect(volumesBulkPutSpy.mock.calls[0]?.[0].map((v) => v.id)).toEqual([
      "vol-normal-restored",
    ]);
    const keptSecretVol = await testDb.volumes.get("vol-secret-1");
    expect(keptSecretVol?.coverStatus).toBe("ready");
    expect(keptSecretVol?.coverUpdatedAt).toBe(555);
    expect(keptSecretVol?.coverBlob).not.toBeNull();
    expect(keptSecretVol?.coverBlob).toEqual(beforeSecretVol?.coverBlob);
    expect(await testDb.volumes.get("vol-normal-restored")).toMatchObject({
      coverBlob: null,
      coverStatus: "pending",
      coverUpdatedAt: null,
    });

    // 3. series: シークレット専用保持・混在整合・Tombstone 防止・代表巻 ID 整合
    expect(await testDb.series.get("series-normal-old")).toBeUndefined();
    expect(await testDb.series.get("series-no-volumes")).toBeUndefined();
    expect(await testDb.series.get("series-secret-only")).toMatchObject({
      title: "LOCAL_SECRET_SERIES_TITLE",
      representativeVolumeId: "vol-secret-1",
    });
    expect(await testDb.series.get("series-secret-tomb")).toMatchObject({
      deletedAt: 800,
    });
    expect(
      await testDb.series.get("series-secret-collide-alive"),
    ).toMatchObject({
      title: "PayloadSeriesMeta",
      deletedAt: null,
      representativeVolumeId: null,
    });
    expect(await testDb.series.get("series-secret-collide-tomb")).toMatchObject(
      {
        title: "PayloadTombMeta",
        deletedAt: 1000,
        representativeVolumeId: "vol-secret-tomb-2",
      },
    );
    expect(await testDb.series.get("series-mixed-in-payload")).toMatchObject({
      title: "MixedPayloadMeta",
      deletedAt: null,
      representativeVolumeId: "vol-mixed-secret",
    });
    expect(await testDb.series.get("series-mixed-payload-tomb")).toMatchObject({
      title: "MixedPayloadTomb",
      deletedAt: null,
      representativeVolumeId: "vol-mixed-secret-2",
    });
    expect(await testDb.series.get("series-mixed-rep-null")).toMatchObject({
      title: "MixedRepNullPayload",
      representativeVolumeId: null,
    });
    expect(await testDb.series.get("series-secret-dropped-rep")).toMatchObject({
      title: "DroppedRepPayload",
      representativeVolumeId: null,
    });
    expect(
      await testDb.series.get("series-mixed-absent-in-payload"),
    ).toMatchObject({
      title: "MixedCreatedAfterBackup",
    });

    // 4. readingProgress: local:* & シークレット巻進捗保持、破損nullと衝突/ドロップ巻進捗除外
    const progress = await testDb.readingProgress.toArray();
    expect(progress.map((p) => p.targetKey).sort()).toEqual([
      "local:device-only.cbz:10",
      "vol:vol-normal-restored",
      "vol:vol-secret-1",
    ]);
    expect(
      (await testDb.readingProgress.get("vol:vol-secret-1"))?.currentPageIndex,
    ).toBe(9);

    // 5. bookmarks: シークレット巻しおり保持、ID 衝突・シークレット/ドロップ巻向けペイロードしおり除外
    const bookmarks = await testDb.bookmarks.toArray();
    expect(bookmarks.map((b) => b.id).sort()).toEqual([
      "bm-normal-restored",
      "bm-secret-1",
      "bm-secret-collide",
    ]);
    expect((await testDb.bookmarks.get("bm-secret-collide"))?.note).toBe(
      "local-wins-note",
    );

    // 6. collections & seriesCollections: スマート棚スコープ別保持・衝突解決・手動棚参照整合
    const collections = await testDb.collections.toArray();
    expect(collections.map((c) => c.id).sort()).toEqual([
      "col-manual-in-payload",
      "col-manual-secret-only-absent",
      "col-smart-invalid",
      "col-smart-normal-new",
      "col-smart-secret",
    ]);
    expect((await testDb.collections.get("col-manual-in-payload"))?.name).toBe(
      "PayloadUpdatedName",
    );
    expect((await testDb.collections.get("col-smart-secret"))?.kind).toBe(
      "smart",
    );
    const seriesCollections = await testDb.seriesCollections.toArray();
    expect(seriesCollections.map((sc) => sc.id).sort()).toEqual([
      "col-manual-in-payload:series-normal-restored",
      "col-manual-in-payload:series-secret-only",
      "col-manual-secret-only-absent:series-mixed-absent-in-payload",
      "col-manual-secret-only-absent:series-secret-only",
      "col-manual-tomb-only-absent:series-secret-only",
    ]);
    expect(
      (
        await testDb.seriesCollections.get(
          "col-manual-in-payload:series-secret-only",
        )
      )?.deletedAt,
    ).toBeNull();
  });

  it("ローカルにシークレット館が存在しない場合はincludesSecretWings=falseでも非シークレットスマート棚を置換しつつ破損スマート棚のみ保持すること (AC-BK-13)", async () => {
    await testDb.driveSyncRoots.put(
      makeRoot({ folderId: "root-old", isSecret: 0 }),
    );
    await testDb.collections.bulkPut([
      makeCollection({
        id: "col-smart-valid-old",
        kind: "smart",
        smartFilterJson: JSON.stringify({
          version: 1,
          criteria: {
            query: "",
            rootFolderId: "root-old",
            readStatus: "all",
            tags: [],
          },
        }),
      }),
      makeCollection({
        id: "col-smart-invalid-only",
        kind: "smart",
        smartFilterJson: "{invalid",
      }),
    ]);

    const payload = await makePayload(
      {
        driveSyncRoots: [makeRoot({ folderId: "root-new", isSecret: 0 })],
        series: [
          makeSeries({ id: "series-new", representativeVolumeId: null }),
        ],
        volumes: [],
        readingProgress: [],
        collections: [],
        seriesCollections: [],
        bookmarks: [],
      },
      { includesSecretWings: false },
    );

    const counts = await restoreBackupPayloadToDatabase(testDb, payload);
    expect(counts).toEqual({
      roots: 1,
      series: 1,
      volumes: 0,
      progress: 0,
      collections: 0,
      seriesCollections: 0,
      bookmarks: 0,
    });
    expect(await testDb.driveSyncRoots.get("root-old")).toBeUndefined();
    expect(await testDb.driveSyncRoots.get("root-new")).toBeDefined();
    expect(await testDb.collections.get("col-smart-valid-old")).toBeUndefined();
    expect(
      await testDb.collections.get("col-smart-invalid-only"),
    ).toBeDefined();
  });

  it("シークレット巻を持つシリーズがペイロードと衝突し代表巻がローカル非シークレット巻の場合にnullへフォールバックすること (AC-BK-13)", async () => {
    await testDb.driveSyncRoots.put(
      makeRoot({ folderId: "root-secret", isSecret: 1 }),
    );
    await testDb.series.put(
      makeSeries({
        id: "series-mixed-null-fallback",
        representativeVolumeId: "vol-non-secret-missing",
        deletedAt: null,
      }),
    );
    await testDb.volumes.put(
      makeVolume({
        id: "vol-secret-kept",
        seriesId: "series-mixed-null-fallback",
        rootFolderId: "root-secret",
        driveFileId: "df-secret-kept",
      }),
    );

    const payload = await makePayload(
      {
        driveSyncRoots: [makeRoot({ folderId: "root-normal", isSecret: 0 })],
        series: [
          makeSeries({
            id: "series-mixed-null-fallback",
            title: "UpdatedTitle",
            representativeVolumeId: null,
            deletedAt: null,
          }),
        ],
        volumes: [],
        readingProgress: [],
        collections: [],
        seriesCollections: [],
        bookmarks: [],
      },
      { includesSecretWings: false },
    );

    await restoreBackupPayloadToDatabase(testDb, payload);
    expect(await testDb.series.get("series-mixed-null-fallback")).toMatchObject(
      {
        title: "UpdatedTitle",
        representativeVolumeId: null,
      },
    );
  });

  it("includesSecretWings=falseでペイロード巻IDがローカルシークレット巻と衝突する場合でもrepresentativeVolumeIdを維持すること (AC-BK-13)", async () => {
    await testDb.driveSyncRoots.put(
      makeRoot({ folderId: "root-secret", isSecret: 1 }),
    );
    await testDb.series.put(
      makeSeries({
        id: "series-id-collision-rep",
        representativeVolumeId: "vol-shared-id",
        deletedAt: null,
      }),
    );
    await testDb.volumes.put(
      makeVolume({
        id: "vol-shared-id",
        seriesId: "series-id-collision-rep",
        rootFolderId: "root-secret",
        driveFileId: "df-local-secret",
      }),
    );

    const payload = await makePayload(
      {
        driveSyncRoots: [makeRoot({ folderId: "root-normal", isSecret: 0 })],
        series: [
          makeSeries({
            id: "series-id-collision-rep",
            representativeVolumeId: "vol-shared-id",
            deletedAt: null,
          }),
        ],
        volumes: [
          {
            ...makeVolume({
              id: "vol-shared-id",
              seriesId: "series-id-collision-rep",
              rootFolderId: "root-normal",
              driveFileId: "df-payload-other",
            }),
            coverBlob: undefined,
            coverStatus: undefined,
            coverUpdatedAt: undefined,
          } as unknown as CloudBackupDataV1["volumes"][number],
        ],
        readingProgress: [],
        collections: [],
        seriesCollections: [],
        bookmarks: [],
      },
      { includesSecretWings: false },
    );

    await restoreBackupPayloadToDatabase(testDb, payload);
    expect(await testDb.series.get("series-id-collision-rep")).toMatchObject({
      representativeVolumeId: "vol-shared-id",
    });
    expect((await testDb.volumes.get("vol-shared-id"))?.driveFileId).toBe(
      "df-local-secret",
    );
  });

  it("includesSecretWings=falseで別シリーズ移動衝突・stats.secret=0衝突・同一シリーズ別シークレット巻あり時のdropped代表巻をnull化し、volumes.toArrayを使わずeachで軽量走査すること (AC-BK-13)", async () => {
    await testDb.driveSyncRoots.put(
      makeRoot({ folderId: "root-secret", isSecret: 1 }),
    );
    await testDb.series.bulkPut([
      // ① 旧通常シリーズにあった巻がシークレット館・別シリーズ(series-secret-dest)へ移動したケース
      makeSeries({
        id: "series-secret-dest",
        representativeVolumeId: "vol-moved-id-df",
        deletedAt: null,
      }),
      // ③ 同一シリーズに別のローカルシークレット巻があり、かつ payload の代表巻は別シリーズへ移動した巻を指す
      makeSeries({
        id: "series-same-with-other-secret",
        representativeVolumeId: "vol-other-secret",
        deletedAt: null,
      }),
      // ④ payload.representativeVolumeId===null だが local.representativeVolumeId が別シリーズのシークレット巻を指す
      makeSeries({
        id: "series-cross-series-local-rep",
        representativeVolumeId: "vol-moved-id-df",
        deletedAt: null,
      }),
    ]);
    await testDb.volumes.bulkPut([
      makeVolume({
        id: "vol-moved-id-df",
        seriesId: "series-secret-dest",
        rootFolderId: "root-secret",
        driveFileId: "df-moved-shared",
      }),
      makeVolume({
        id: "vol-secret-df-only",
        seriesId: "series-secret-dest",
        rootFolderId: "root-secret",
        driveFileId: "df-collision-only",
      }),
      makeVolume({
        id: "vol-other-secret",
        seriesId: "series-same-with-other-secret",
        rootFolderId: "root-secret",
        driveFileId: "df-other-secret",
      }),
      makeVolume({
        id: "vol-moved-for-case3",
        seriesId: "series-secret-dest",
        rootFolderId: "root-secret",
        driveFileId: "df-moved-case3",
      }),
      makeVolume({
        id: "vol-case4-own-secret",
        seriesId: "series-cross-series-local-rep",
        rootFolderId: "root-secret",
        driveFileId: "df-case4-own",
      }),
    ]);

    const payload = await makePayload(
      {
        driveSyncRoots: [makeRoot({ folderId: "root-normal", isSecret: 0 })],
        series: [
          // ① 旧通常シリーズ（ローカル secret 巻なし）-> id+driveFileId が別シリーズに移動した巻と衝突
          makeSeries({
            id: "series-old-normal-moved",
            representativeVolumeId: "vol-moved-id-df",
            deletedAt: null,
          }),
          // ② ローカル secret 巻なし（stats.secret===0）-> driveFileId のみ衝突でドロップされた巻を代表に参照
          makeSeries({
            id: "series-normal-df-only",
            representativeVolumeId: "vol-normal-df-dropped",
            deletedAt: null,
          }),
          // ③ 同一シリーズに別ローカルシークレット巻があるが、代表巻が別シリーズ移動巻と衝突
          makeSeries({
            id: "series-same-with-other-secret",
            representativeVolumeId: "vol-moved-for-case3",
            deletedAt: null,
          }),
          // ④ null 代表巻時に local.representativeVolumeId が別シリーズ所属なら復元しない
          makeSeries({
            id: "series-cross-series-local-rep",
            representativeVolumeId: null,
            deletedAt: null,
          }),
        ],
        volumes: [
          {
            ...makeVolume({
              id: "vol-moved-id-df",
              seriesId: "series-old-normal-moved",
              rootFolderId: "root-normal",
              driveFileId: "df-moved-shared",
            }),
            coverBlob: undefined,
            coverStatus: undefined,
            coverUpdatedAt: undefined,
          } as unknown as CloudBackupDataV1["volumes"][number],
          {
            ...makeVolume({
              id: "vol-normal-df-dropped",
              seriesId: "series-normal-df-only",
              rootFolderId: "root-normal",
              driveFileId: "df-collision-only",
            }),
            coverBlob: undefined,
            coverStatus: undefined,
            coverUpdatedAt: undefined,
          } as unknown as CloudBackupDataV1["volumes"][number],
          {
            ...makeVolume({
              id: "vol-moved-for-case3",
              seriesId: "series-same-with-other-secret",
              rootFolderId: "root-normal",
              driveFileId: "df-moved-case3",
            }),
            coverBlob: undefined,
            coverStatus: undefined,
            coverUpdatedAt: undefined,
          } as unknown as CloudBackupDataV1["volumes"][number],
        ],
        readingProgress: [],
        collections: [],
        seriesCollections: [],
        bookmarks: [],
      },
      { includesSecretWings: false },
    );

    const volumesToArraySpy = vi.spyOn(testDb.volumes, "toArray");
    const volumesEachSpy = vi.spyOn(testDb.volumes, "each");

    await restoreBackupPayloadToDatabase(testDb, payload);

    // R1-02: coverBlob 全件ロードを避け each で軽量フィールドのみ走査する
    expect(volumesToArraySpy).not.toHaveBeenCalled();
    expect(volumesEachSpy).toHaveBeenCalledTimes(1);

    // ①〜④ すべて別シリーズのシークレット巻を指さず null 正規化されること
    expect(await testDb.series.get("series-old-normal-moved")).toMatchObject({
      representativeVolumeId: null,
    });
    expect(await testDb.series.get("series-normal-df-only")).toMatchObject({
      representativeVolumeId: null,
    });
    expect(
      await testDb.series.get("series-same-with-other-secret"),
    ).toMatchObject({
      representativeVolumeId: null,
    });
    expect(
      await testDb.series.get("series-cross-series-local-rep"),
    ).toMatchObject({
      representativeVolumeId: null,
    });
  });

  it("restoreBackupPayloadToDatabaseがincludesSecretWingsの真偽に関わらずcoverBackupLocalManifestJsonを完全保持すること (AC-BK-13)", async () => {
    const manifestCacheJson = JSON.stringify({
      version: 1,
      accountKey: "user@example.com",
      buckets: {
        b0: {
          manifestFileId: "mf-b0",
          contentHash: "a".repeat(64),
          updatedAt: 500,
          packCount: 1,
          totalPackBytes: 1024,
          coverKeys: ["df-1|md5:m1|auto|0"],
        },
        b1: null,
      },
    });
    await testDb.syncMeta.put({
      key: COVER_BACKUP_LOCAL_MANIFEST_META_KEY,
      value: manifestCacheJson,
    });

    const fullPayload = await makePayload({}, { includesSecretWings: true });
    await restoreBackupPayloadToDatabase(testDb, fullPayload);
    expect(
      (await testDb.syncMeta.get(COVER_BACKUP_LOCAL_MANIFEST_META_KEY))?.value,
    ).toBe(manifestCacheJson);

    const nonSecretPayload = await makePayload(
      {
        driveSyncRoots: [makeRoot({ folderId: "root-normal", isSecret: 0 })],
        series: [
          makeSeries({ id: "series-normal", representativeVolumeId: null }),
        ],
        volumes: [],
        readingProgress: [],
        collections: [],
        seriesCollections: [],
        bookmarks: [],
      },
      { includesSecretWings: false },
    );
    await restoreBackupPayloadToDatabase(testDb, nonSecretPayload);
    expect(
      (await testDb.syncMeta.get(COVER_BACKUP_LOCAL_MANIFEST_META_KEY))?.value,
    ).toBe(manifestCacheJson);
  });

  it("runCloudBackupRestoreがcoverBackupSchedulerの排他・waitForIdle・schedulePostMetaRestore自動予約・失敗耐性・無条件resume・実CoverBackupSchedulerCore連携を正しく調停すること (AC-BK-14, AC-BK-15, AC-BK-21, AC-BK-10)", async () => {
    const fullPayload = await makePayload({}, { includesSecretWings: true });
    const fullGzip = await compressBackupText(JSON.stringify(fullPayload));
    const fullMetadata = makeMetadata(fullPayload, fullGzip.byteLength);

    // 1. includesSecretWings: true 時の呼び出し順序厳密検証
    const events: string[] = [];
    const logger = createDiagnosticLogger(50);
    const schedulePostMetaRestore = vi.fn(
      async (options: { readonly includeSecretBucket: boolean }) => {
        events.push(
          `coverBackup:schedulePostMetaRestore:${String(options.includeSecretBucket)}`,
        );
      },
    );

    const baseDeps = (
      overrides: Partial<CloudBackupRestoreDeps> = {},
    ): CloudBackupRestoreDeps => ({
      metadata: fullMetadata,
      database: testDb,
      driveAppDataClient: {
        downloadBackup: vi.fn(async () => {
          events.push("download");
          return fullGzip;
        }),
      },
      cloudBackupScheduler: {
        pause: vi.fn((r) => events.push(`backup:pause:${r}`)),
        resume: vi.fn((r) => events.push(`backup:resume:${r}`)),
        waitForIdle: vi.fn(async () => {
          events.push("backup:waitForIdle");
        }),
        applyRestoredBaseline: vi.fn(async () => {
          events.push("backup:applyRestoredBaseline");
        }),
      },
      coverBackupScheduler: {
        pause: vi.fn((r) => events.push(`coverBackup:pause:${r}`)),
        resume: vi.fn((r) => events.push(`coverBackup:resume:${r}`)),
        waitForIdle: vi.fn(async () => {
          events.push("coverBackup:waitForIdle");
        }),
        schedulePostMetaRestore,
      },
      coverExtractionScheduler: {
        pause: vi.fn((r) => events.push(`cover:pause:${r}`)),
        resume: vi.fn((r) => events.push(`cover:resume:${r}`)),
        syncQueue: vi.fn(async () => {
          events.push("cover:syncQueue");
        }),
      },
      metadataEnrichmentScheduler: {
        pause: vi.fn((r) => events.push(`meta:pause:${r}`)),
        resume: vi.fn((r) => events.push(`meta:resume:${r}`)),
        syncQueue: vi.fn(async () => {
          events.push("meta:syncQueue");
        }),
      },
      getStorageHealth: () =>
        makeStorageHealth({ healthKind: "empty-while-linked" }),
      hideSecretMode: vi.fn(() => events.push("hideSecretMode")),
      resetBookshelfUiState: vi.fn(() => events.push("resetBookshelfUiState")),
      resetDriveSyncState: vi.fn(() => events.push("resetDriveSyncState")),
      resetReaderNavigationIntent: vi.fn(() =>
        events.push("resetReaderNavigationIntent"),
      ),
      refreshStorageDiagnostics: vi.fn(async () => {
        events.push("refreshStorageDiagnostics");
      }),
      logger,
      now: vi.fn().mockReturnValueOnce(2_000).mockReturnValueOnce(2_120),
      ...overrides,
    });

    await runCloudBackupRestore(baseDeps());

    // pause -> waitForIdle -> download -> applyRestoredBaseline -> schedulePostMetaRestore -> cover:syncQueue -> resume
    expect(
      events.indexOf("coverBackup:pause:storage-maintenance"),
    ).toBeGreaterThanOrEqual(0);
    expect(
      events.indexOf("coverBackup:pause:storage-maintenance"),
    ).toBeLessThan(events.indexOf("coverBackup:waitForIdle"));
    expect(events.indexOf("coverBackup:waitForIdle")).toBeLessThan(
      events.indexOf("download"),
    );
    expect(events.indexOf("backup:applyRestoredBaseline")).toBeLessThan(
      events.indexOf("coverBackup:schedulePostMetaRestore:true"),
    );
    expect(
      events.indexOf("coverBackup:schedulePostMetaRestore:true"),
    ).toBeLessThan(events.indexOf("cover:syncQueue"));
    expect(events.indexOf("cover:syncQueue")).toBeLessThan(
      events.indexOf("coverBackup:resume:storage-maintenance"),
    );

    // 2. includesSecretWings: false 時は includeSecretBucket: false で呼ばれること
    events.length = 0;
    const nonSecretPayload = await makePayload(
      {
        driveSyncRoots: [makeRoot({ folderId: "root-n", isSecret: 0 })],
        series: [makeSeries({ id: "series-n", representativeVolumeId: null })],
        volumes: [],
        readingProgress: [],
        collections: [],
        seriesCollections: [],
        bookmarks: [],
      },
      { includesSecretWings: false },
    );
    const nonSecretGzip = await compressBackupText(
      JSON.stringify(nonSecretPayload),
    );
    const nonSecretMeta = makeMetadata(
      nonSecretPayload,
      nonSecretGzip.byteLength,
    );
    await runCloudBackupRestore(
      baseDeps({
        metadata: nonSecretMeta,
        driveAppDataClient: {
          downloadBackup: vi.fn(async () => nonSecretGzip),
        },
      }),
    );
    expect(events).toContain("coverBackup:schedulePostMetaRestore:false");

    // 3. schedulePostMetaRestore 失敗時もメタ復元自体は成功し、非機密 warn ログ＆無条件 resume されること
    const errLogger = createDiagnosticLogger(50);
    const failResume = vi.fn();
    await expect(
      runCloudBackupRestore(
        baseDeps({
          logger: errLogger,
          coverBackupScheduler: {
            pause: vi.fn(),
            resume: failResume,
            waitForIdle: vi.fn(async () => undefined),
            schedulePostMetaRestore: vi.fn(async () => {
              throw new Error("SECRET_TITLE_SHOULD_NOT_LEAK");
            }),
          },
        }),
      ),
    ).resolves.toMatchObject({
      contentHash: fullPayload.contentHash,
    });
    expect(failResume).toHaveBeenCalledWith("storage-maintenance");
    expect(
      errLogger
        .getEntries()
        .some(
          (entry) =>
            entry.level === "warn" &&
            entry.scope === "backup" &&
            entry.detail === "reason=cover-backup-post-restore",
        ),
    ).toBe(true);
    expect(JSON.stringify(errLogger.getEntries())).not.toMatch(
      /SECRET_TITLE_SHOULD_NOT_LEAK|includesSecretWings|b0|b1/,
    );

    // 4. ダウンロード失敗・中断時も schedulePostMetaRestore は非呼出で resume が無条件実行されること
    const abortSchedule = vi.fn(async () => undefined);
    const abortResume = vi.fn();
    await expect(
      runCloudBackupRestore(
        baseDeps({
          driveAppDataClient: {
            downloadBackup: vi.fn(async () => {
              throw new CloudBackupError("NETWORK_ERROR", "offline");
            }),
          },
          coverBackupScheduler: {
            pause: vi.fn(),
            resume: abortResume,
            waitForIdle: vi.fn(async () => undefined),
            schedulePostMetaRestore: abortSchedule,
          },
        }),
      ),
    ).rejects.toMatchObject({ code: "NETWORK_ERROR" });
    expect(abortSchedule).not.toHaveBeenCalled();
    expect(abortResume).toHaveBeenCalledWith("storage-maintenance");

    // 5. 実 CoverBackupSchedulerCore との結合: storage-maintenance 解除前に pendingCoverRestoreJson 永続化と cover-restore pause が確立し、解除後に非同期で段階復元が完走すること
    const realEvents: string[] = [];
    const mockClient = new MockDriveAppDataClient();
    let releaseList!: () => void;
    const waitListEntered = new Promise<void>((resolve) => {
      vi.spyOn(mockClient, "listCoverFiles").mockImplementationOnce(
        async () => {
          realEvents.push("coverBackup:listCoverFiles");
          resolve();
          await new Promise<void>((r) => {
            releaseList = r;
          });
          return [];
        },
      );
    });
    const coverExtractionStub = {
      getSnapshot: () => ({
        phase: "idle" as const,
        totalCount: 0,
        readyCount: 0,
        pendingCount: 0,
        errorCount: 0,
        activeVolumeId: null,
        pauseReasons: [] as readonly [],
      }),
      pause: vi.fn((r: string) => realEvents.push(`extraction:pause:${r}`)),
      resume: vi.fn((r: string) => realEvents.push(`extraction:resume:${r}`)),
      syncQueue: vi.fn(async () => {
        realEvents.push("extraction:syncQueue");
      }),
      notifyVolumesRestored: vi.fn(),
    };
    const coverMetaRepo = new DexieCoverBackupMetaRepository(testDb);
    const realCoverBackupScheduler = new CoverBackupSchedulerCore({
      database: testDb,
      driveAppDataClient: mockClient,
      cloudBackupSettingsRepo: new DexieCloudBackupSettingsRepository(testDb),
      coverBackupMetaRepo: coverMetaRepo,
      driveSyncRootsRepo: new DexieDriveSyncRootsRepository(testDb),
      seriesRepo: new DexieSeriesRepository(testDb),
      volumesRepo: new DexieVolumesRepository(testDb),
      coverExtractionScheduler: coverExtractionStub,
      getStorageHealth: () => makeStorageHealth(),
      getAccountKey: () => "user@example.com",
      now: () => 5_000,
    });

    // runCloudBackupRestore 自体は listCoverFiles 完了を待たず即完了する（非ブロッキング）
    await runCloudBackupRestore(
      baseDeps({
        coverBackupScheduler: realCoverBackupScheduler,
        coverExtractionScheduler: coverExtractionStub,
      }),
    );

    // 復元完了時点（listCoverFiles 解放前）で pendingCoverRestoreJson が永続化済み、かつ cover-restore pause が storage-maintenance resume より先に取得済みであること
    await waitListEntered;
    expect(await coverMetaRepo.getPendingCoverRestore()).toEqual({
      includeSecretBucket: true,
      requestedAt: 5_000,
      source: "meta-restore",
    });
    expect(
      realEvents.indexOf("extraction:pause:cover-restore"),
    ).toBeGreaterThanOrEqual(0);
    expect(realEvents.indexOf("extraction:pause:cover-restore")).toBeLessThan(
      realEvents.indexOf("extraction:resume:storage-maintenance"),
    );

    // バックグラウンド表紙復元を完了させると pendingCoverRestoreJson がクリアされ cover-restore pause が解除されること
    releaseList();
    await realCoverBackupScheduler.waitForIdle();
    expect(await coverMetaRepo.getPendingCoverRestore()).toBeNull();
    expect(realEvents).toContain("extraction:resume:cover-restore");
    realCoverBackupScheduler.dispose();
  });
});
