import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createDiagnosticLogger } from "../../diagnostics/diagnosticLogger";
import { ExLibrisDatabase, resetTestDb } from "../../storage/db";
import {
  DRIVE_START_PAGE_TOKEN_META_KEY,
  LAST_DRIVE_SYNC_AT_META_KEY,
  SYNCED_FOLDER_IDS_META_KEY,
  SYNCED_ROOT_FOLDER_IDS_META_KEY,
} from "../../storage/repositories/driveSyncMetaRepository";
import { CLOUD_BACKUP_SETTINGS_META_KEY } from "../../storage/repositories/cloudBackupSettingsRepository";
import { METADATA_SETTINGS_META_KEY } from "../../storage/repositories/metadataSettingsRepository";
import { DEFAULT_READER_SETTINGS_META_KEY } from "../../storage/repositories/readerSettingsRepository";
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
import { compressBackupText } from "./backupCompression";
import { buildBackupPayload } from "./backupFormat";
import { CloudBackupError } from "./cloudBackupErrors";
import {
  type CloudBackupRestoreDeps,
  restoreBackupPayloadToDatabase,
  runCloudBackupRestore,
  validateBackupDataForRestore,
} from "./cloudBackupRestore";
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

    // 1. db-error / migration-error / phase:error は pause・通信前に STORAGE_UNHEALTHY で拒否
    for (const badHealth of [
      makeStorageHealth({ healthKind: "db-error" }),
      makeStorageHealth({ healthKind: "migration-error" }),
      makeStorageHealth({ phase: "error", healthKind: "healthy" }),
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
});
