import Dexie, { type Table } from "dexie";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createDiagnosticLogger } from "../diagnostics/diagnosticLogger";
import type { ZipPageEntry } from "../engine/types";
import { useCloudBackupStateStore } from "../shared/sync/cloudBackupStateStore";
import { useCoverBackupStateStore } from "../shared/sync/coverBackupStateStore";
import { ExLibrisDatabase, db, resetTestDb } from "./db";
import { openDatabaseSafely } from "./dbLifecycle";
import type {
  BookmarkRecord,
  CollectionRecord,
  DriveSyncRootRecord,
  SeriesCollectionRecord,
  SeriesRecord,
  VolumeRecord,
} from "./types";

interface TestExtraNoteRecord {
  id: string;
  note: string;
}

class MultiTableTestDatabase extends ExLibrisDatabase {
  extraNotes!: Table<TestExtraNoteRecord, string>;

  constructor(databaseName: string) {
    super(databaseName);
    this.version(6).stores({
      syncMeta: "key",
      zipIndexCache: "cacheKey, cachedAt",
      readingProgress: "targetKey, volumeId, readStatus, lastReadAt, updatedAt",
      driveSyncRoots:
        "folderId, enabled, metadataFetchEnabled, updatedAt, deletedAt",
      series:
        "id, title, titleReading, *authors, publisher, label, *tags, publicationStatus, lastReadAt, addedAt, updatedAt, deletedAt",
      volumes:
        "id, seriesId, [seriesId+volumeNumber], &driveFileId, rootFolderId, md5Checksum, coverStatus, isTrashed, addedAt, updatedAt",
      collections: "id, kind, sortOrder, updatedAt, deletedAt",
      seriesCollections: "id, collectionId, seriesId, updatedAt, deletedAt",
      bookmarks: "id, volumeId, [volumeId+pageIndex], updatedAt, deletedAt",
      extraNotes: "id",
    });
  }
}

function createSampleEntry(pageIndex = 0): ZipPageEntry {
  return {
    pageIndex,
    entryName: "001.jpg",
    entryNameByteLength: 7,
    compressionMethod: 0,
    compressedSize: 120,
    uncompressedSize: 120,
    localHeaderOffset: 0,
    physicalEnd: 200,
    crc32: 0x11223344,
  };
}

function createSampleRoot(folderId = "folder-1"): DriveSyncRootRecord {
  return {
    folderId,
    folderName: "Comics",
    displayName: null,
    iconPreset: "manga",
    themePreset: "amber",
    enabled: 1,
    metadataFetchEnabled: 1,
    isSecret: 0,
    addedAt: 1000,
    updatedAt: 1000,
    deletedAt: null,
  };
}

function createSampleCollection(id = "col-1"): CollectionRecord {
  return {
    id,
    name: "お気に入り",
    kind: "manual",
    smartFilterJson: null,
    sortOrder: 0,
    createdAt: 1000,
    updatedAt: 1000,
    deletedAt: null,
  };
}

function createSampleSeriesCollection(
  collectionId = "col-1",
  seriesId = "series-1",
): SeriesCollectionRecord {
  return {
    id: `${collectionId}:${seriesId}`,
    collectionId,
    seriesId,
    addedAt: 1000,
    updatedAt: 1000,
    deletedAt: null,
  };
}

function createSampleSeries(id = "series-1"): SeriesRecord {
  return {
    id,
    title: "サンプル漫画",
    titleReading: "さんぷるまんが",
    authors: ["著者A", "著者B"],
    publisher: "サンプル出版",
    label: "サンプルレーベル",
    tags: ["アクション", "SF"],
    synopsis: "あらすじ",
    publicationStatus: "ongoing",
    knownTotalVolumes: 5,
    externalIds: { ndlId: "ndl-1" },
    metadataStatus: "resolved",
    sourceTitleKeys: ["サンプル漫画"],
    metadataLocked: false,
    representativeVolumeId: "vol-1",
    readerPresetJson: null,
    lastReadAt: 2000,
    addedAt: 1000,
    updatedAt: 1000,
    deletedAt: null,
  };
}

function createSampleVolume(
  id = "vol-1",
  seriesId = "series-1",
  driveFileId = "drive-file-1",
): VolumeRecord {
  return {
    id,
    seriesId,
    volumeNumber: 1,
    volumeLabel: "第01巻",
    rawFileName: "サンプル漫画 第01巻.cbz",
    driveFileId,
    parentFolderId: "folder-1",
    rootFolderId: "folder-1",
    fileSize: 4096,
    md5Checksum: "abc123",
    driveModifiedTime: 1500,
    coverBlob: null,
    coverStatus: "pending",
    coverCropMode: "auto",
    coverPageIndex: 0,
    coverUpdatedAt: null,
    isTrashed: 0,
    addedAt: 1000,
    updatedAt: 1000,
  };
}

function createSampleBookmark(
  id = "bm-1",
  volumeId = "vol-1",
  pageIndex = 3,
): BookmarkRecord {
  return {
    id,
    volumeId,
    pageIndex,
    note: "お気に入りシーン",
    createdAt: 1000,
    updatedAt: 1000,
    deletedAt: null,
  };
}

describe("ExLibrisDatabase", () => {
  beforeEach(async () => {
    await resetTestDb();
  });

  it("syncMetaテーブルへメタデータを保存・取得しresetTestDbで初期化できること", async () => {
    await db.syncMeta.put({
      key: "driveStartPageToken",
      value: "token-001",
    });

    const saved = await db.syncMeta.get("driveStartPageToken");
    expect(saved).toEqual({
      key: "driveStartPageToken",
      value: "token-001",
    });

    await resetTestDb();
    expect(await db.syncMeta.count()).toBe(0);
  });

  it("resetTestDbがcloudBackupStateStoreも初期状態へリセットすること", async () => {
    useCloudBackupStateStore.setState({
      phase: "completed",
      activeKind: null,
      pauseReasons: ["reader"],
      lastSuccessAt: 1234,
      lastSuccessKind: "manual",
      lastSuccessByteSize: 512,
      lastSuccessCounts: {
        roots: 1,
        series: 1,
        volumes: 1,
        progress: 0,
        collections: 0,
        seriesCollections: 0,
        bookmarks: 0,
      },
      errorCode: null,
      errorMessage: null,
    });

    await resetTestDb();

    const state = useCloudBackupStateStore.getState();
    expect(state.phase).toBe("idle");
    expect(state.pauseReasons).toEqual([]);
    expect(state.lastSuccessAt).toBeNull();
    expect(state.lastSuccessCounts).toBeNull();
  });

  it("resetTestDbがcoverBackupStateStoreも初期状態へリセットしDexie version(5)を維持すること (AC-BK-22)", async () => {
    useCoverBackupStateStore.setState({
      phase: "restoring",
      mode: "manual",
      pauseReasons: ["reader"],
      processedCount: 5,
      totalCount: 10,
      syncedCoverCount: 100,
      syncedTotalBytes: 2_000_000,
      lastSuccessAt: 9_999,
      pendingRestore: true,
      errorCode: "NETWORK_ERROR",
      errorMessage: "err",
    });

    await resetTestDb();

    expect(db.verno).toBe(5);
    const state = useCoverBackupStateStore.getState();
    expect(state.phase).toBe("idle");
    expect(state.mode).toBeNull();
    expect(state.pauseReasons).toEqual([]);
    expect(state.processedCount).toBe(0);
    expect(state.totalCount).toBe(0);
    expect(state.syncedCoverCount).toBe(0);
    expect(state.syncedTotalBytes).toBe(0);
    expect(state.lastSuccessAt).toBeNull();
    expect(state.pendingRestore).toBe(false);
    expect(state.errorCode).toBeNull();
    expect(state.errorMessage).toBeNull();
  });

  it("version(2)でzipIndexCacheとreadingProgressテーブルが生成されCRUDとresetTestDbが動作すること (AC-ENG-11)", async () => {
    const entry = createSampleEntry(0);
    await db.syncMeta.put({ key: "k1", value: "v1" });
    await db.zipIndexCache.put({
      cacheKey: "local:comic-vol01.cbz:2048",
      pageCount: 1,
      entries: [entry],
      cachedAt: 1000,
    });
    await db.readingProgress.put({
      targetKey: "local:comic-vol01.cbz:2048",
      volumeId: null,
      currentPageIndex: 3,
      totalPageCount: 20,
      readStatus: "reading",
      spreadPageOffset: 0,
      lastReadAt: 2000,
      updatedAt: 2000,
    });

    expect(await db.zipIndexCache.get("local:comic-vol01.cbz:2048")).toEqual({
      cacheKey: "local:comic-vol01.cbz:2048",
      pageCount: 1,
      entries: [entry],
      cachedAt: 1000,
    });
    expect(
      await db.readingProgress.where("readStatus").equals("reading").count(),
    ).toBe(1);

    await resetTestDb();

    expect(await db.syncMeta.count()).toBe(0);
    expect(await db.zipIndexCache.count()).toBe(0);
    expect(await db.readingProgress.count()).toBe(0);
  });

  it("version(5)でbookmarksを含む計9テーブルが生成されインデックス検索とresetTestDbが動作すること (AC-MD-07, AC-RD-33)", async () => {
    expect(db.tables.map((t) => t.name).sort()).toEqual([
      "bookmarks",
      "collections",
      "driveSyncRoots",
      "readingProgress",
      "series",
      "seriesCollections",
      "syncMeta",
      "volumes",
      "zipIndexCache",
    ]);

    const root = createSampleRoot();
    const series = createSampleSeries();
    const volume = createSampleVolume();
    const collection = createSampleCollection();
    const seriesCollection = createSampleSeriesCollection();
    const bookmark = createSampleBookmark();

    await db.syncMeta.put({ key: "k1", value: "v1" });
    await db.zipIndexCache.put({
      cacheKey: "gdrive:drive-file-1:abc123",
      pageCount: 1,
      entries: [createSampleEntry(0)],
      cachedAt: 1000,
    });
    await db.readingProgress.put({
      targetKey: "vol:vol-1",
      volumeId: "vol-1",
      currentPageIndex: 0,
      totalPageCount: 10,
      readStatus: "unread",
      spreadPageOffset: 0,
      lastReadAt: 1000,
      updatedAt: 1000,
    });
    await db.driveSyncRoots.put(root);
    await db.series.put(series);
    await db.volumes.put(volume);
    await db.collections.put(collection);
    await db.seriesCollections.put(seriesCollection);
    await db.bookmarks.put(bookmark);

    expect(
      await db.driveSyncRoots.where("enabled").equals(1).toArray(),
    ).toEqual([root]);
    expect(
      await db.driveSyncRoots.where("metadataFetchEnabled").equals(1).toArray(),
    ).toEqual([root]);
    expect(await db.series.where("authors").equals("著者B").toArray()).toEqual([
      series,
    ]);
    expect(await db.series.where("tags").equals("SF").toArray()).toEqual([
      series,
    ]);
    expect(
      await db.volumes
        .where("[seriesId+volumeNumber]")
        .equals(["series-1", 1])
        .toArray(),
    ).toEqual([volume]);
    expect(
      await db.collections.where("kind").equals("manual").toArray(),
    ).toEqual([collection]);
    expect(
      await db.seriesCollections
        .where("collectionId")
        .equals("col-1")
        .toArray(),
    ).toEqual([seriesCollection]);
    expect(
      await db.bookmarks.where("volumeId").equals("vol-1").toArray(),
    ).toEqual([bookmark]);
    expect(
      await db.bookmarks
        .where("[volumeId+pageIndex]")
        .equals(["vol-1", 3])
        .toArray(),
    ).toEqual([bookmark]);
    await expect(
      db.volumes.add(createSampleVolume("vol-dup", "series-1", "drive-file-1")),
    ).rejects.toThrow();

    await resetTestDb();

    expect(await db.syncMeta.count()).toBe(0);
    expect(await db.zipIndexCache.count()).toBe(0);
    expect(await db.readingProgress.count()).toBe(0);
    expect(await db.driveSyncRoots.count()).toBe(0);
    expect(await db.series.count()).toBe(0);
    expect(await db.volumes.count()).toBe(0);
    expect(await db.collections.count()).toBe(0);
    expect(await db.seriesCollections.count()).toBe(0);
    expect(await db.bookmarks.count()).toBe(0);
  });

  it("version(3)既存DBからversion(4)へアップグレード時にmetadataFetchEnabled未設定行へ1が補完されupdatedAtが変更されず既存0値が保持されcollections/seriesCollectionsが利用可能になること (AC-MD-07)", async () => {
    const dbNameV3 = "ExLibrisUpgradeV3ToV4TestDB";
    const legacyV3Db = new Dexie(dbNameV3);
    legacyV3Db.version(1).stores({ syncMeta: "key" });
    legacyV3Db.version(2).stores({
      syncMeta: "key",
      zipIndexCache: "cacheKey, cachedAt",
      readingProgress: "targetKey, volumeId, readStatus, lastReadAt, updatedAt",
    });
    legacyV3Db.version(3).stores({
      syncMeta: "key",
      zipIndexCache: "cacheKey, cachedAt",
      readingProgress: "targetKey, volumeId, readStatus, lastReadAt, updatedAt",
      driveSyncRoots: "folderId, enabled, updatedAt, deletedAt",
      series:
        "id, title, titleReading, *authors, publisher, label, *tags, publicationStatus, lastReadAt, addedAt, updatedAt, deletedAt",
      volumes:
        "id, seriesId, [seriesId+volumeNumber], &driveFileId, rootFolderId, md5Checksum, coverStatus, isTrashed, addedAt, updatedAt",
    });

    await legacyV3Db.table("driveSyncRoots").bulkPut([
      {
        folderId: "legacy-root-undef",
        folderName: "既存マンガ",
        enabled: 1,
        addedAt: 10_000,
        updatedAt: 12_345,
        deletedAt: null,
      },
      {
        folderId: "legacy-root-zero",
        folderName: "同人CG集",
        enabled: 1,
        metadataFetchEnabled: 0,
        addedAt: 20_000,
        updatedAt: 23_456,
        deletedAt: null,
      },
      {
        folderId: "legacy-root-one",
        folderName: "商業コミック",
        enabled: 0,
        metadataFetchEnabled: 1,
        addedAt: 30_000,
        updatedAt: 34_567,
        deletedAt: null,
      },
    ]);
    legacyV3Db.close();

    const upgraded = new ExLibrisDatabase(dbNameV3);
    try {
      expect(await upgraded.driveSyncRoots.get("legacy-root-undef")).toEqual({
        folderId: "legacy-root-undef",
        folderName: "既存マンガ",
        enabled: 1,
        metadataFetchEnabled: 1,
        addedAt: 10_000,
        updatedAt: 12_345,
        deletedAt: null,
      });
      expect(await upgraded.driveSyncRoots.get("legacy-root-zero")).toEqual({
        folderId: "legacy-root-zero",
        folderName: "同人CG集",
        enabled: 1,
        metadataFetchEnabled: 0,
        addedAt: 20_000,
        updatedAt: 23_456,
        deletedAt: null,
      });
      expect(await upgraded.driveSyncRoots.get("legacy-root-one")).toEqual({
        folderId: "legacy-root-one",
        folderName: "商業コミック",
        enabled: 0,
        metadataFetchEnabled: 1,
        addedAt: 30_000,
        updatedAt: 34_567,
        deletedAt: null,
      });

      expect(
        await upgraded.driveSyncRoots
          .where("metadataFetchEnabled")
          .equals(0)
          .toArray(),
      ).toHaveLength(1);

      await upgraded.collections.put(createSampleCollection("col-v4"));
      await upgraded.seriesCollections.put(
        createSampleSeriesCollection("col-v4", "series-v4"),
      );
      expect(await upgraded.collections.count()).toBe(1);
      expect(await upgraded.seriesCollections.count()).toBe(1);
    } finally {
      await upgraded.delete();
    }
  });

  it("version(1)およびversion(2)既存DBからversion(3)へ既存データを保持したままアップグレードできること", async () => {
    const dbNameV1 = "ExLibrisUpgradeV1ToV3TestDB";
    const legacyV1Db = new Dexie(dbNameV1);
    legacyV1Db.version(1).stores({
      syncMeta: "key",
    });
    await legacyV1Db.table("syncMeta").put({
      key: "legacyKey",
      value: "legacyValue",
    });
    legacyV1Db.close();

    const upgradedFromV1 = new ExLibrisDatabase(dbNameV1);
    try {
      expect(await upgradedFromV1.syncMeta.get("legacyKey")).toEqual({
        key: "legacyKey",
        value: "legacyValue",
      });
      await upgradedFromV1.driveSyncRoots.put(createSampleRoot("r-v1"));
      expect(await upgradedFromV1.driveSyncRoots.count()).toBe(1);
    } finally {
      await upgradedFromV1.delete();
    }

    const dbNameV2 = "ExLibrisUpgradeV2ToV3TestDB";
    const legacyV2Db = new Dexie(dbNameV2);
    legacyV2Db.version(1).stores({ syncMeta: "key" });
    legacyV2Db.version(2).stores({
      syncMeta: "key",
      zipIndexCache: "cacheKey, cachedAt",
      readingProgress: "targetKey, volumeId, readStatus, lastReadAt, updatedAt",
    });
    await legacyV2Db.table("zipIndexCache").put({
      cacheKey: "local:v2.cbz:100",
      pageCount: 1,
      entries: [createSampleEntry(0)],
      cachedAt: 500,
    });
    await legacyV2Db.table("readingProgress").put({
      targetKey: "local:v2.cbz:100",
      volumeId: null,
      currentPageIndex: 2,
      totalPageCount: 10,
      readStatus: "reading",
      spreadPageOffset: 0,
      lastReadAt: 500,
      updatedAt: 500,
    });
    legacyV2Db.close();

    const upgradedFromV2 = new ExLibrisDatabase(dbNameV2);
    try {
      expect(
        await upgradedFromV2.zipIndexCache.get("local:v2.cbz:100"),
      ).toBeDefined();
      expect(
        await upgradedFromV2.readingProgress.get("local:v2.cbz:100"),
      ).toMatchObject({ currentPageIndex: 2 });
      await upgradedFromV2.driveSyncRoots.put(createSampleRoot("r-v2"));
      await upgradedFromV2.series.put(createSampleSeries("s-v2"));
      await upgradedFromV2.volumes.put(
        createSampleVolume("v-v2", "s-v2", "df-v2"),
      );
      expect(await upgradedFromV2.driveSyncRoots.count()).toBe(1);
      expect(await upgradedFromV2.series.count()).toBe(1);
      expect(await upgradedFromV2.volumes.count()).toBe(1);
    } finally {
      await upgradedFromV2.delete();
    }
  });

  it("version(4)既存DBからversion(5)へ既存データを保持したままアップグレードしbookmarksが利用可能になること (AC-RD-33)", async () => {
    const dbNameV4 = "ExLibrisUpgradeV4ToV5TestDB";
    const legacyV4Db = new Dexie(dbNameV4);
    legacyV4Db.version(1).stores({ syncMeta: "key" });
    legacyV4Db.version(2).stores({
      syncMeta: "key",
      zipIndexCache: "cacheKey, cachedAt",
      readingProgress: "targetKey, volumeId, readStatus, lastReadAt, updatedAt",
    });
    legacyV4Db.version(3).stores({
      syncMeta: "key",
      zipIndexCache: "cacheKey, cachedAt",
      readingProgress: "targetKey, volumeId, readStatus, lastReadAt, updatedAt",
      driveSyncRoots: "folderId, enabled, updatedAt, deletedAt",
      series:
        "id, title, titleReading, *authors, publisher, label, *tags, publicationStatus, lastReadAt, addedAt, updatedAt, deletedAt",
      volumes:
        "id, seriesId, [seriesId+volumeNumber], &driveFileId, rootFolderId, md5Checksum, coverStatus, isTrashed, addedAt, updatedAt",
    });
    legacyV4Db.version(4).stores({
      syncMeta: "key",
      zipIndexCache: "cacheKey, cachedAt",
      readingProgress: "targetKey, volumeId, readStatus, lastReadAt, updatedAt",
      driveSyncRoots:
        "folderId, enabled, metadataFetchEnabled, updatedAt, deletedAt",
      series:
        "id, title, titleReading, *authors, publisher, label, *tags, publicationStatus, lastReadAt, addedAt, updatedAt, deletedAt",
      volumes:
        "id, seriesId, [seriesId+volumeNumber], &driveFileId, rootFolderId, md5Checksum, coverStatus, isTrashed, addedAt, updatedAt",
      collections: "id, kind, sortOrder, updatedAt, deletedAt",
      seriesCollections: "id, collectionId, seriesId, updatedAt, deletedAt",
    });

    await legacyV4Db.table("driveSyncRoots").put(createSampleRoot("r-v4"));
    await legacyV4Db.table("series").put(createSampleSeries("s-v4"));
    await legacyV4Db
      .table("volumes")
      .put(createSampleVolume("v-v4", "s-v4", "df-v4"));
    await legacyV4Db.table("collections").put(createSampleCollection("c-v4"));
    legacyV4Db.close();

    const upgradedFromV4 = new ExLibrisDatabase(dbNameV4);
    try {
      expect(await upgradedFromV4.driveSyncRoots.get("r-v4")).toEqual(
        createSampleRoot("r-v4"),
      );
      expect(await upgradedFromV4.series.get("s-v4")).toEqual(
        createSampleSeries("s-v4"),
      );
      expect(await upgradedFromV4.volumes.get("v-v4")).toEqual(
        createSampleVolume("v-v4", "s-v4", "df-v4"),
      );
      expect(await upgradedFromV4.collections.get("c-v4")).toEqual(
        createSampleCollection("c-v4"),
      );

      const bookmark = createSampleBookmark("bm-v5", "v-v4", 7);
      await upgradedFromV4.bookmarks.put(bookmark);
      expect(
        await upgradedFromV4.bookmarks
          .where("[volumeId+pageIndex]")
          .equals(["v-v4", 7])
          .toArray(),
      ).toEqual([bookmark]);
    } finally {
      await upgradedFromV4.delete();
    }
  });

  it("カスタムDB名インスタンスでも独立して読み書きとresetTestDbが動作すること", async () => {
    const customDb = new ExLibrisDatabase("ExLibrisCustomTestDB");
    try {
      await customDb.syncMeta.put({
        key: "lastAppDataSyncAt",
        value: "1760000000000",
      });
      expect(await customDb.syncMeta.count()).toBe(1);

      await resetTestDb(customDb);
      expect(await customDb.syncMeta.count()).toBe(0);
    } finally {
      await customDb.delete();
    }
  });

  it("version(6)拡張したExLibrisDatabase派生インスタンスでもresetTestDbが全テーブルを空にすること", async () => {
    const multiDb = new MultiTableTestDatabase("ExLibrisMultiTableTestDB");
    try {
      await multiDb.syncMeta.put({ key: "k1", value: "v1" });
      await multiDb.zipIndexCache.put({
        cacheKey: "local:a:1",
        pageCount: 1,
        entries: [createSampleEntry(0)],
        cachedAt: 100,
      });
      await multiDb.readingProgress.put({
        targetKey: "local:a:1",
        volumeId: null,
        currentPageIndex: 3,
        totalPageCount: 10,
        readStatus: "reading",
        spreadPageOffset: 1,
        lastReadAt: 100,
        updatedAt: 100,
      });
      await multiDb.driveSyncRoots.put(createSampleRoot());
      await multiDb.series.put(createSampleSeries());
      await multiDb.volumes.put(createSampleVolume());
      await multiDb.collections.put(createSampleCollection());
      await multiDb.seriesCollections.put(createSampleSeriesCollection());
      await multiDb.bookmarks.put(createSampleBookmark());
      await multiDb.extraNotes.put({ id: "n1", note: "test" });

      expect(await multiDb.driveSyncRoots.count()).toBe(1);
      expect(await multiDb.series.count()).toBe(1);
      expect(await multiDb.volumes.count()).toBe(1);
      expect(await multiDb.collections.count()).toBe(1);
      expect(await multiDb.seriesCollections.count()).toBe(1);
      expect(await multiDb.bookmarks.count()).toBe(1);
      expect(await multiDb.extraNotes.count()).toBe(1);

      await resetTestDb(multiDb);

      expect(await multiDb.syncMeta.count()).toBe(0);
      expect(await multiDb.zipIndexCache.count()).toBe(0);
      expect(await multiDb.readingProgress.count()).toBe(0);
      expect(await multiDb.driveSyncRoots.count()).toBe(0);
      expect(await multiDb.series.count()).toBe(0);
      expect(await multiDb.volumes.count()).toBe(0);
      expect(await multiDb.collections.count()).toBe(0);
      expect(await multiDb.seriesCollections.count()).toBe(0);
      expect(await multiDb.bookmarks.count()).toBe(0);
      expect(await multiDb.extraNotes.count()).toBe(0);
    } finally {
      await multiDb.delete();
    }
  });

  it("実データ投入済みのv1→v5およびv4→v5マイグレーションで全テーブル既存レコードが消失せずopenDatabaseSafelyが成功すること", async () => {
    // 1. v1 -> v5
    const dbNameV1ToV5 = "ExLibrisMigrationV1ToV5ProtectionDB";
    const legacyV1 = new Dexie(dbNameV1ToV5);
    legacyV1.version(1).stores({ syncMeta: "key" });
    await legacyV1.table("syncMeta").bulkPut([
      { key: "driveStartPageToken", value: "tok-v1" },
      { key: "lastDriveSyncAt", value: "1700000000000" },
    ]);
    legacyV1.close();

    const upgradedV1 = new ExLibrisDatabase(dbNameV1ToV5);
    try {
      const openRes = await openDatabaseSafely({ database: upgradedV1 });
      expect(openRes).toEqual({ ok: true, dbVersion: 5 });
      expect(await upgradedV1.syncMeta.get("driveStartPageToken")).toEqual({
        key: "driveStartPageToken",
        value: "tok-v1",
      });
      expect(await upgradedV1.syncMeta.get("lastDriveSyncAt")).toEqual({
        key: "lastDriveSyncAt",
        value: "1700000000000",
      });
      expect(upgradedV1.tables.map((t) => t.name).sort()).toEqual([
        "bookmarks",
        "collections",
        "driveSyncRoots",
        "readingProgress",
        "series",
        "seriesCollections",
        "syncMeta",
        "volumes",
        "zipIndexCache",
      ]);
    } finally {
      await upgradedV1.delete();
    }

    // 2. v4 -> v5（全8テーブル実データ保持確認）
    const dbNameV4ToV5 = "ExLibrisMigrationV4ToV5ProtectionDB";
    const legacyV4 = new Dexie(dbNameV4ToV5);
    legacyV4.version(1).stores({ syncMeta: "key" });
    legacyV4.version(2).stores({
      syncMeta: "key",
      zipIndexCache: "cacheKey, cachedAt",
      readingProgress: "targetKey, volumeId, readStatus, lastReadAt, updatedAt",
    });
    legacyV4.version(3).stores({
      syncMeta: "key",
      zipIndexCache: "cacheKey, cachedAt",
      readingProgress: "targetKey, volumeId, readStatus, lastReadAt, updatedAt",
      driveSyncRoots: "folderId, enabled, updatedAt, deletedAt",
      series:
        "id, title, titleReading, *authors, publisher, label, *tags, publicationStatus, lastReadAt, addedAt, updatedAt, deletedAt",
      volumes:
        "id, seriesId, [seriesId+volumeNumber], &driveFileId, rootFolderId, md5Checksum, coverStatus, isTrashed, addedAt, updatedAt",
    });
    legacyV4.version(4).stores({
      syncMeta: "key",
      zipIndexCache: "cacheKey, cachedAt",
      readingProgress: "targetKey, volumeId, readStatus, lastReadAt, updatedAt",
      driveSyncRoots:
        "folderId, enabled, metadataFetchEnabled, updatedAt, deletedAt",
      series:
        "id, title, titleReading, *authors, publisher, label, *tags, publicationStatus, lastReadAt, addedAt, updatedAt, deletedAt",
      volumes:
        "id, seriesId, [seriesId+volumeNumber], &driveFileId, rootFolderId, md5Checksum, coverStatus, isTrashed, addedAt, updatedAt",
      collections: "id, kind, sortOrder, updatedAt, deletedAt",
      seriesCollections: "id, collectionId, seriesId, updatedAt, deletedAt",
    });

    const sampleRoot: DriveSyncRootRecord = {
      ...createSampleRoot("r-v4-secret"),
      isSecret: 1,
      metadataFetchEnabled: 0,
    };
    const sampleSeries = createSampleSeries("s-v4-full");
    const sampleVolume: VolumeRecord = {
      ...createSampleVolume("v-v4-full", "s-v4-full", "df-v4-full"),
      rootFolderId: "r-v4-secret",
      coverBlob: new Blob(["webp-cover-bytes"], { type: "image/webp" }),
      coverStatus: "ready",
      coverUpdatedAt: 2_000,
    };
    const sampleCollection = createSampleCollection("c-v4-full");
    const sampleMembership = createSampleSeriesCollection(
      "c-v4-full",
      "s-v4-full",
    );

    await legacyV4
      .table("syncMeta")
      .put({ key: "driveStartPageToken", value: "tok-v4" });
    await legacyV4.table("zipIndexCache").put({
      cacheKey: "gdrive:df-v4-full:abc123",
      pageCount: 1,
      entries: [createSampleEntry(0)],
      cachedAt: 1_500,
    });
    await legacyV4.table("readingProgress").put({
      targetKey: "vol:v-v4-full",
      volumeId: "v-v4-full",
      currentPageIndex: 4,
      totalPageCount: 20,
      readStatus: "reading",
      spreadPageOffset: 1,
      lastReadAt: 3_000,
      updatedAt: 3_000,
    });
    await legacyV4.table("driveSyncRoots").put(sampleRoot);
    await legacyV4.table("series").put(sampleSeries);
    await legacyV4.table("volumes").put(sampleVolume);
    await legacyV4.table("collections").put(sampleCollection);
    await legacyV4.table("seriesCollections").put(sampleMembership);
    legacyV4.close();

    const upgradedV4 = new ExLibrisDatabase(dbNameV4ToV5);
    try {
      const openRes = await openDatabaseSafely({ database: upgradedV4 });
      expect(openRes).toEqual({ ok: true, dbVersion: 5 });
      expect(await upgradedV4.syncMeta.get("driveStartPageToken")).toEqual({
        key: "driveStartPageToken",
        value: "tok-v4",
      });
      expect(
        await upgradedV4.zipIndexCache.get("gdrive:df-v4-full:abc123"),
      ).toMatchObject({ pageCount: 1 });
      expect(
        await upgradedV4.readingProgress.get("vol:v-v4-full"),
      ).toMatchObject({
        currentPageIndex: 4,
        readStatus: "reading",
      });
      expect(await upgradedV4.driveSyncRoots.get("r-v4-secret")).toEqual(
        sampleRoot,
      );
      expect(await upgradedV4.series.get("s-v4-full")).toEqual(sampleSeries);
      const preservedVol = await upgradedV4.volumes.get("v-v4-full");
      expect(preservedVol).toMatchObject({
        id: "v-v4-full",
        coverStatus: "ready",
        coverUpdatedAt: 2_000,
      });
      expect(preservedVol?.coverBlob).not.toBeNull();
      expect(await upgradedV4.collections.get("c-v4-full")).toEqual(
        sampleCollection,
      );
      expect(
        await upgradedV4.seriesCollections.get("c-v4-full:s-v4-full"),
      ).toEqual(sampleMembership);
    } finally {
      await upgradedV4.delete();
    }
  });

  it("マイグレーション・オープン失敗時にDBが自動削除されず既存データが完全保持されること", async () => {
    const dbNameFail = "ExLibrisMigrationFailurePreserveDB";
    const initialDb = new Dexie(dbNameFail);
    initialDb.version(1).stores({ syncMeta: "key" });
    await initialDb.table("syncMeta").put({
      key: "driveStartPageToken",
      value: "preserved-before-failed-upgrade",
    });
    initialDb.close();

    class FailingMigrationDatabase extends ExLibrisDatabase {
      constructor(name: string) {
        super(name);
        this.version(6)
          .stores({
            syncMeta: "key",
            zipIndexCache: "cacheKey, cachedAt",
            readingProgress:
              "targetKey, volumeId, readStatus, lastReadAt, updatedAt",
            driveSyncRoots:
              "folderId, enabled, metadataFetchEnabled, updatedAt, deletedAt",
            series:
              "id, title, titleReading, *authors, publisher, label, *tags, publicationStatus, lastReadAt, addedAt, updatedAt, deletedAt",
            volumes:
              "id, seriesId, [seriesId+volumeNumber], &driveFileId, rootFolderId, md5Checksum, coverStatus, isTrashed, addedAt, updatedAt",
            collections: "id, kind, sortOrder, updatedAt, deletedAt",
            seriesCollections:
              "id, collectionId, seriesId, updatedAt, deletedAt",
            bookmarks:
              "id, volumeId, [volumeId+pageIndex], updatedAt, deletedAt",
          })
          .upgrade(() => {
            const err = new Error("Simulated upgrade failure");
            err.name = "UpgradeError";
            throw err;
          });
      }
    }

    const failingDb = new FailingMigrationDatabase(dbNameFail);
    const deleteSpy = vi.spyOn(failingDb, "delete");
    const logger = createDiagnosticLogger(10);

    try {
      const result = await openDatabaseSafely({ database: failingDb, logger });
      expect(result).toEqual({
        ok: false,
        dbVersion: 6,
        healthKind: "migration-error",
        errorCode: "UpgradeError",
      });
      expect(deleteSpy).not.toHaveBeenCalled();

      // 正常な ExLibrisDatabase(v5) で開き直すと v1 データが自動削除されず保持されていること
      const recoveryDb = new ExLibrisDatabase(dbNameFail);
      try {
        expect(await recoveryDb.syncMeta.get("driveStartPageToken")).toEqual({
          key: "driveStartPageToken",
          value: "preserved-before-failed-upgrade",
        });
      } finally {
        await recoveryDb.delete();
      }
    } finally {
      failingDb.close();
    }
  });
});
