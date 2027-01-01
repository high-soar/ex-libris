import Dexie, { type EntityTable, type Table } from "dexie";
import { resetCloudBackupState } from "../shared/sync/cloudBackupStateStore";
import { resetCoverBackupState } from "../shared/sync/coverBackupStateStore";
import type {
  BookmarkRecord,
  CollectionRecord,
  DriveSyncRootRecord,
  ReadingProgressRecord,
  SeriesCollectionRecord,
  SeriesRecord,
  SyncMetaRecord,
  VolumeRecord,
  ZipIndexCacheRecord,
} from "./types";

export class ExLibrisDatabase extends Dexie {
  syncMeta!: EntityTable<SyncMetaRecord, "key">;
  zipIndexCache!: Table<ZipIndexCacheRecord, string>;
  readingProgress!: Table<ReadingProgressRecord, string>;
  driveSyncRoots!: Table<DriveSyncRootRecord, string>;
  series!: Table<SeriesRecord, string>;
  volumes!: Table<VolumeRecord, string>;
  collections!: Table<CollectionRecord, string>;
  seriesCollections!: Table<SeriesCollectionRecord, string>;
  bookmarks!: Table<BookmarkRecord, string>;

  constructor(databaseName = "ExLibrisDB") {
    super(databaseName);
    this.version(1).stores({
      syncMeta: "key",
    });
    this.version(2).stores({
      syncMeta: "key",
      zipIndexCache: "cacheKey, cachedAt",
      readingProgress: "targetKey, volumeId, readStatus, lastReadAt, updatedAt",
    });
    this.version(3).stores({
      syncMeta: "key",
      zipIndexCache: "cacheKey, cachedAt",
      readingProgress: "targetKey, volumeId, readStatus, lastReadAt, updatedAt",
      driveSyncRoots: "folderId, enabled, updatedAt, deletedAt",
      series:
        "id, title, titleReading, *authors, publisher, label, *tags, publicationStatus, lastReadAt, addedAt, updatedAt, deletedAt",
      volumes:
        "id, seriesId, [seriesId+volumeNumber], &driveFileId, rootFolderId, md5Checksum, coverStatus, isTrashed, addedAt, updatedAt",
    });
    this.version(4)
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
        seriesCollections: "id, collectionId, seriesId, updatedAt, deletedAt",
      })
      .upgrade((tx) =>
        tx
          .table("driveSyncRoots")
          .toCollection()
          .modify((record: Partial<DriveSyncRootRecord>) => {
            if (
              record.metadataFetchEnabled !== 0 &&
              record.metadataFetchEnabled !== 1
            ) {
              record.metadataFetchEnabled = 1;
            }
          }),
      );
    this.version(5).stores({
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
    });
  }
}

export const db = new ExLibrisDatabase();

export async function resetTestDb(
  targetDb: ExLibrisDatabase = db,
): Promise<void> {
  await Promise.all(targetDb.tables.map((table) => table.clear()));
  resetCloudBackupState();
  resetCoverBackupState();
}
