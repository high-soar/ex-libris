import { diagnosticLogger } from "../../diagnostics/diagnosticLogger";
import type { DiagnosticLogger } from "../../diagnostics/types";
import type { CoverExtractionScheduler } from "../../engine/cover/types";
import { isAbortError } from "../../engine/zip/errors";
import type { ExLibrisDatabase } from "../../storage/db";
import {
  DRIVE_START_PAGE_TOKEN_META_KEY,
  LAST_DRIVE_SYNC_AT_META_KEY,
  SYNCED_FOLDER_IDS_META_KEY,
  SYNCED_ROOT_FOLDER_IDS_META_KEY,
} from "../../storage/repositories/driveSyncMetaRepository";
import { DEFAULT_READER_SETTINGS_META_KEY } from "../../storage/repositories/readerSettingsRepository";
import type { StorageHealthSnapshot } from "../../storage/storageHealthStore";
import type {
  BookmarkRecord,
  CollectionRecord,
  DriveSyncRootRecord,
  ReadingProgressRecord,
  SeriesCollectionRecord,
  SeriesRecord,
  VolumeRecord,
} from "../../storage/types";
import { throwIfAborted } from "../gdrive/driveHttpClient";
import type { MetadataEnrichmentScheduler } from "../metadata/types";
import type { DecompressBackupOptions } from "./backupCompression";
import {
  computeBackupCounts,
  decompressAndParseBackup,
  isSecretScopedOrUnprovableSmartCollection,
  isValidDefaultReaderSettingsJson,
  isValidVolumeReadingProgress,
} from "./backupFormat";
import {
  CloudBackupError,
  getCloudBackupErrorMessage,
} from "./cloudBackupErrors";
import {
  BACKUP_SCHEMA_VERSION,
  type CloudBackupCounts,
  type CloudBackupDataV1,
  type CloudBackupErrorCode,
  type CloudBackupMetadata,
  type CloudBackupPayloadV1,
  type CloudBackupRestoreResult,
  type CloudBackupScheduler,
  type CloudBackupVolumeRecord,
  type DriveAppDataClient,
} from "./types";

const DRIVE_SYNC_CURSOR_META_KEYS = [
  DRIVE_START_PAGE_TOKEN_META_KEY,
  LAST_DRIVE_SYNC_AT_META_KEY,
  SYNCED_ROOT_FOLDER_IDS_META_KEY,
  SYNCED_FOLDER_IDS_META_KEY,
] as const;

interface LocalRestoreSnapshot {
  readonly roots: readonly DriveSyncRootRecord[];
  readonly series: readonly SeriesRecord[];
  readonly volumes: readonly VolumeRecord[];
  readonly volProgress: readonly ReadingProgressRecord[];
  readonly collections: readonly CollectionRecord[];
  readonly seriesCollections: readonly SeriesCollectionRecord[];
  readonly bookmarks: readonly BookmarkRecord[];
}

interface RestorePutRecords {
  readonly roots: DriveSyncRootRecord[];
  readonly series: SeriesRecord[];
  readonly volumes: VolumeRecord[];
  readonly readingProgress: ReadingProgressRecord[];
  readonly collections: CollectionRecord[];
  readonly seriesCollections: SeriesCollectionRecord[];
  readonly bookmarks: BookmarkRecord[];
}

type RestoreWritePlan =
  | {
      readonly clearAll: true;
      readonly put: RestorePutRecords;
    }
  | {
      readonly clearAll: false;
      readonly deleteKeys: {
        readonly roots: string[];
        readonly series: string[];
        readonly volumes: string[];
        readonly readingProgress: string[];
        readonly collections: string[];
        readonly seriesCollections: string[];
        readonly bookmarks: string[];
      };
      readonly put: RestorePutRecords;
    };

export interface CloudBackupRestoreDeps {
  readonly metadata: CloudBackupMetadata;
  readonly database: ExLibrisDatabase;
  readonly driveAppDataClient: Pick<DriveAppDataClient, "downloadBackup">;
  readonly cloudBackupScheduler: Pick<
    CloudBackupScheduler,
    "pause" | "resume" | "waitForIdle" | "applyRestoredBaseline"
  >;
  readonly coverExtractionScheduler: Pick<
    CoverExtractionScheduler,
    "pause" | "resume" | "syncQueue"
  >;
  readonly metadataEnrichmentScheduler: Pick<
    MetadataEnrichmentScheduler,
    "pause" | "resume" | "syncQueue"
  >;
  readonly getStorageHealth: () => StorageHealthSnapshot;
  readonly hideSecretMode: () => void;
  readonly resetBookshelfUiState: () => void;
  readonly resetDriveSyncState: () => void;
  readonly resetReaderNavigationIntent: () => void;
  readonly refreshStorageDiagnostics: () => Promise<unknown>;
  readonly signal?: AbortSignal;
  readonly logger?: DiagnosticLogger;
  readonly now?: () => number;
  readonly decompressOptions?: DecompressBackupOptions;
}

function assertUniqueKeys<T>(
  items: readonly T[],
  getKey: (item: T) => string,
  label: string,
): void {
  const seen = new Set<string>();
  for (const item of items) {
    const key = getKey(item);
    if (seen.has(key)) {
      throw new CloudBackupError(
        "PAYLOAD_INVALID",
        `Duplicate key in ${label}`,
      );
    }
    seen.add(key);
  }
}

function toPendingVolumeRecord(volume: CloudBackupVolumeRecord): VolumeRecord {
  return {
    ...volume,
    coverBlob: null,
    coverStatus: "pending",
    coverUpdatedAt: null,
  };
}

function buildFullRestorePlan(
  payloadData: CloudBackupDataV1,
): RestoreWritePlan {
  return {
    clearAll: true,
    put: {
      roots: [...payloadData.driveSyncRoots],
      series: [...payloadData.series],
      volumes: payloadData.volumes.map(toPendingVolumeRecord),
      readingProgress: [...payloadData.readingProgress],
      collections: [...payloadData.collections],
      seriesCollections: [...payloadData.seriesCollections],
      bookmarks: [...payloadData.bookmarks],
    },
  };
}

function buildNonSecretMergedRestorePlan(
  local: LocalRestoreSnapshot,
  payloadData: CloudBackupDataV1,
): RestoreWritePlan {
  const secretRootIds = new Set(
    local.roots.filter((r) => r.isSecret === 1).map((r) => r.folderId),
  );

  const rootsToPut = payloadData.driveSyncRoots.filter(
    (r) => !secretRootIds.has(r.folderId),
  );
  const rootIdsToDelete = local.roots
    .filter((r) => !secretRootIds.has(r.folderId))
    .map((r) => r.folderId);

  const preservedVolumes = local.volumes.filter((v) =>
    secretRootIds.has(v.rootFolderId),
  );
  const preservedVolumeIds = new Set(preservedVolumes.map((v) => v.id));
  const preservedDriveFileIds = new Set(
    preservedVolumes.map((v) => v.driveFileId),
  );
  const droppedPayloadVolumeIds = new Set<string>();
  const volumesToPut: VolumeRecord[] = [];
  for (const volume of payloadData.volumes) {
    if (
      secretRootIds.has(volume.rootFolderId) ||
      preservedVolumeIds.has(volume.id) ||
      preservedDriveFileIds.has(volume.driveFileId)
    ) {
      droppedPayloadVolumeIds.add(volume.id);
      continue;
    }
    volumesToPut.push(toPendingVolumeRecord(volume));
  }
  const volumeIdsToDelete = local.volumes
    .filter((v) => !preservedVolumeIds.has(v.id))
    .map((v) => v.id);
  const mergedVolumeIds = new Set<string>([
    ...preservedVolumeIds,
    ...volumesToPut.map((v) => v.id),
  ]);

  const preservedProgressKeys = new Set(
    local.volProgress
      .filter((p) => p.volumeId !== null && preservedVolumeIds.has(p.volumeId))
      .map((p) => p.targetKey),
  );
  const progressKeysToDelete = local.volProgress
    .filter((p) => !preservedProgressKeys.has(p.targetKey))
    .map((p) => p.targetKey);
  const readingProgressToPut = payloadData.readingProgress.filter((p) => {
    const volumeId = p.volumeId as string;
    return (
      !preservedProgressKeys.has(p.targetKey) &&
      !preservedVolumeIds.has(volumeId) &&
      !droppedPayloadVolumeIds.has(volumeId)
    );
  });

  const preservedBookmarkIds = new Set(
    local.bookmarks
      .filter((b) => preservedVolumeIds.has(b.volumeId))
      .map((b) => b.id),
  );
  const bookmarkIdsToDelete = local.bookmarks
    .filter((b) => !preservedBookmarkIds.has(b.id))
    .map((b) => b.id);
  const bookmarksToPut = payloadData.bookmarks.filter(
    (b) =>
      !preservedBookmarkIds.has(b.id) &&
      !preservedVolumeIds.has(b.volumeId) &&
      !droppedPayloadVolumeIds.has(b.volumeId),
  );

  const localVolumeStatsBySeriesId = new Map<
    string,
    { nonSecret: number; secret: number; activeSecret: number }
  >();
  for (const volume of local.volumes) {
    const stats = localVolumeStatsBySeriesId.get(volume.seriesId) ?? {
      nonSecret: 0,
      secret: 0,
      activeSecret: 0,
    };
    if (secretRootIds.has(volume.rootFolderId)) {
      stats.secret += 1;
      if (volume.isTrashed === 0) {
        stats.activeSecret += 1;
      }
    } else {
      stats.nonSecret += 1;
    }
    localVolumeStatsBySeriesId.set(volume.seriesId, stats);
  }

  const localSeriesById = new Map(local.series.map((s) => [s.id, s]));
  const payloadSeriesIds = new Set(payloadData.series.map((s) => s.id));
  const preservedSecretSeriesIds = new Set<string>();
  const preserveCollectionsForSeriesIds = new Set<string>();

  for (const item of local.series) {
    const stats = localVolumeStatsBySeriesId.get(item.id);
    if (stats === undefined || stats.secret === 0) {
      continue;
    }
    const isAbsentInPayload = !payloadSeriesIds.has(item.id);
    if (isAbsentInPayload) {
      preservedSecretSeriesIds.add(item.id);
    }
    if (stats.nonSecret === 0 || isAbsentInPayload) {
      preserveCollectionsForSeriesIds.add(item.id);
    }
  }

  const seriesIdsToDelete = local.series
    .filter((s) => !preservedSecretSeriesIds.has(s.id))
    .map((s) => s.id);
  const seriesToPut: SeriesRecord[] = payloadData.series.map(
    (payloadSeries) => {
      const stats = localVolumeStatsBySeriesId.get(payloadSeries.id);
      if (stats === undefined || stats.secret === 0) {
        return payloadSeries;
      }
      const localItem = localSeriesById.get(payloadSeries.id);
      const deletedAt =
        payloadSeries.deletedAt !== null &&
        localItem?.deletedAt === null &&
        stats.activeSecret > 0
          ? null
          : payloadSeries.deletedAt;

      let representativeVolumeId = payloadSeries.representativeVolumeId;
      if (
        representativeVolumeId === null ||
        (droppedPayloadVolumeIds.has(representativeVolumeId) &&
          !mergedVolumeIds.has(representativeVolumeId))
      ) {
        representativeVolumeId =
          localItem !== undefined &&
          localItem.representativeVolumeId !== null &&
          preservedVolumeIds.has(localItem.representativeVolumeId)
            ? localItem.representativeVolumeId
            : null;
      }

      return {
        ...payloadSeries,
        deletedAt,
        representativeVolumeId,
      };
    },
  );

  const preservedSeriesCollections = local.seriesCollections.filter((sc) =>
    preserveCollectionsForSeriesIds.has(sc.seriesId),
  );
  const preservedSeriesCollectionIds = new Set(
    preservedSeriesCollections.map((sc) => sc.id),
  );
  const seriesCollectionIdsToDelete = local.seriesCollections
    .filter((sc) => !preservedSeriesCollectionIds.has(sc.id))
    .map((sc) => sc.id);
  const seriesCollectionsToPut = payloadData.seriesCollections.filter(
    (sc) => !preservedSeriesCollectionIds.has(sc.id),
  );

  const payloadCollectionIds = new Set(
    payloadData.collections.map((c) => c.id),
  );
  const referencedCollectionIds = new Set(
    preservedSeriesCollections
      .filter((sc) => sc.deletedAt === null)
      .map((sc) => sc.collectionId),
  );
  const preservedCollectionIds = new Set(
    local.collections
      .filter(
        (c) =>
          isSecretScopedOrUnprovableSmartCollection(c, secretRootIds) ||
          (c.kind === "manual" &&
            !payloadCollectionIds.has(c.id) &&
            referencedCollectionIds.has(c.id)),
      )
      .map((c) => c.id),
  );
  const collectionIdsToDelete = local.collections
    .filter((c) => !preservedCollectionIds.has(c.id))
    .map((c) => c.id);
  const collectionsToPut = payloadData.collections.filter(
    (c) => !preservedCollectionIds.has(c.id),
  );

  return {
    clearAll: false,
    deleteKeys: {
      roots: rootIdsToDelete,
      series: seriesIdsToDelete,
      volumes: volumeIdsToDelete,
      readingProgress: progressKeysToDelete,
      collections: collectionIdsToDelete,
      seriesCollections: seriesCollectionIdsToDelete,
      bookmarks: bookmarkIdsToDelete,
    },
    put: {
      roots: rootsToPut,
      series: seriesToPut,
      volumes: volumesToPut,
      readingProgress: readingProgressToPut,
      collections: collectionsToPut,
      seriesCollections: seriesCollectionsToPut,
      bookmarks: bookmarksToPut,
    },
  };
}

function formatRestoreCounts(counts: CloudBackupCounts): string {
  return `roots=${counts.roots} series=${counts.series} volumes=${counts.volumes} progress=${counts.progress} collections=${counts.collections} seriesCollections=${counts.seriesCollections} bookmarks=${counts.bookmarks}`;
}

async function safePostRestoreStep(
  logger: DiagnosticLogger,
  step: string,
  action: () => Promise<unknown>,
): Promise<void> {
  try {
    await action();
  } catch {
    logger.warn("backup", "Post-restore step failed", `reason=${step}`);
  }
}

export function validateBackupDataForRestore(data: CloudBackupDataV1): void {
  assertUniqueKeys(data.driveSyncRoots, (r) => r.folderId, "driveSyncRoots");
  assertUniqueKeys(data.series, (s) => s.id, "series");
  assertUniqueKeys(data.volumes, (v) => v.id, "volumes");
  assertUniqueKeys(data.volumes, (v) => v.driveFileId, "volumes.driveFileId");
  assertUniqueKeys(data.readingProgress, (p) => p.targetKey, "readingProgress");
  for (const progress of data.readingProgress) {
    if (!isValidVolumeReadingProgress(progress)) {
      throw new CloudBackupError(
        "PAYLOAD_INVALID",
        getCloudBackupErrorMessage("PAYLOAD_INVALID"),
      );
    }
  }
  assertUniqueKeys(data.collections, (c) => c.id, "collections");
  assertUniqueKeys(data.seriesCollections, (sc) => sc.id, "seriesCollections");
  assertUniqueKeys(data.bookmarks, (b) => b.id, "bookmarks");

  if (
    data.defaultReaderSettingsJson !== null &&
    !isValidDefaultReaderSettingsJson(data.defaultReaderSettingsJson)
  ) {
    throw new CloudBackupError(
      "PAYLOAD_INVALID",
      getCloudBackupErrorMessage("PAYLOAD_INVALID"),
    );
  }
}

export async function restoreBackupPayloadToDatabase(
  database: ExLibrisDatabase,
  payload: CloudBackupPayloadV1,
): Promise<CloudBackupCounts> {
  validateBackupDataForRestore(payload.data);

  try {
    await database.transaction(
      "rw",
      [
        database.driveSyncRoots,
        database.series,
        database.volumes,
        database.readingProgress,
        database.collections,
        database.seriesCollections,
        database.bookmarks,
        database.syncMeta,
      ],
      async () => {
        let plan: RestoreWritePlan;
        if (payload.includesSecretWings) {
          plan = buildFullRestorePlan(payload.data);
        } else {
          const [
            roots,
            series,
            volumes,
            volProgress,
            collections,
            seriesCollections,
            bookmarks,
          ] = await Promise.all([
            database.driveSyncRoots.toArray(),
            database.series.toArray(),
            database.volumes.toArray(),
            database.readingProgress
              .where("targetKey")
              .startsWith("vol:")
              .toArray(),
            database.collections.toArray(),
            database.seriesCollections.toArray(),
            database.bookmarks.toArray(),
          ]);
          plan = buildNonSecretMergedRestorePlan(
            {
              roots,
              series,
              volumes,
              volProgress,
              collections,
              seriesCollections,
              bookmarks,
            },
            payload.data,
          );
        }

        if (plan.clearAll) {
          await Promise.all([
            database.driveSyncRoots.clear(),
            database.series.clear(),
            database.volumes.clear(),
            database.collections.clear(),
            database.seriesCollections.clear(),
            database.bookmarks.clear(),
            database.readingProgress
              .where("targetKey")
              .startsWith("vol:")
              .delete(),
          ]);
        } else {
          await Promise.all([
            database.driveSyncRoots.bulkDelete(plan.deleteKeys.roots),
            database.series.bulkDelete(plan.deleteKeys.series),
            database.volumes.bulkDelete(plan.deleteKeys.volumes),
            database.readingProgress.bulkDelete(
              plan.deleteKeys.readingProgress,
            ),
            database.collections.bulkDelete(plan.deleteKeys.collections),
            database.seriesCollections.bulkDelete(
              plan.deleteKeys.seriesCollections,
            ),
            database.bookmarks.bulkDelete(plan.deleteKeys.bookmarks),
          ]);
        }

        await Promise.all([
          database.driveSyncRoots.bulkPut(plan.put.roots),
          database.series.bulkPut(plan.put.series),
          database.volumes.bulkPut(plan.put.volumes),
          database.readingProgress.bulkPut(plan.put.readingProgress),
          database.collections.bulkPut(plan.put.collections),
          database.seriesCollections.bulkPut(plan.put.seriesCollections),
          database.bookmarks.bulkPut(plan.put.bookmarks),
        ]);

        await database.syncMeta.bulkDelete([...DRIVE_SYNC_CURSOR_META_KEYS]);
        if (payload.data.defaultReaderSettingsJson !== null) {
          await database.syncMeta.put({
            key: DEFAULT_READER_SETTINGS_META_KEY,
            value: payload.data.defaultReaderSettingsJson,
          });
        } else {
          await database.syncMeta.delete(DEFAULT_READER_SETTINGS_META_KEY);
        }
      },
    );
  } catch (error) {
    throw new CloudBackupError(
      "RESTORE_FAILED",
      getCloudBackupErrorMessage("RESTORE_FAILED"),
      { cause: error },
    );
  }

  // 非機密性および appProperties/contentHash との整合のため、バックアップ本来の件数を返す
  return computeBackupCounts(payload.data);
}

export async function runCloudBackupRestore(
  deps: CloudBackupRestoreDeps,
): Promise<CloudBackupRestoreResult> {
  const logger = deps.logger ?? diagnosticLogger;
  const now = deps.now ?? Date.now;
  const startedAt = now();

  const health = deps.getStorageHealth();
  if (
    health.phase === "error" ||
    health.healthKind === "db-error" ||
    health.healthKind === "migration-error"
  ) {
    throw new CloudBackupError(
      "STORAGE_UNHEALTHY",
      getCloudBackupErrorMessage("STORAGE_UNHEALTHY"),
    );
  }

  if (deps.metadata.schemaVersion !== BACKUP_SCHEMA_VERSION) {
    throw new CloudBackupError(
      "UNSUPPORTED_SCHEMA",
      getCloudBackupErrorMessage("UNSUPPORTED_SCHEMA"),
    );
  }

  throwIfAborted(deps.signal);

  deps.coverExtractionScheduler.pause("storage-maintenance");
  deps.metadataEnrichmentScheduler.pause("storage-maintenance");
  deps.cloudBackupScheduler.pause("storage-maintenance");
  try {
    return await executeCloudBackupRestore(deps, logger, startedAt, now);
  } finally {
    deps.coverExtractionScheduler.resume("storage-maintenance");
    deps.metadataEnrichmentScheduler.resume("storage-maintenance");
    deps.cloudBackupScheduler.resume("storage-maintenance");
  }
}

async function executeCloudBackupRestore(
  deps: CloudBackupRestoreDeps,
  logger: DiagnosticLogger,
  startedAt: number,
  now: () => number,
): Promise<CloudBackupRestoreResult> {
  try {
    logger.info(
      "backup",
      "Backup restore started",
      `kind=${deps.metadata.kind} schemaVersion=${deps.metadata.schemaVersion}`,
    );

    await deps.cloudBackupScheduler.waitForIdle();
    throwIfAborted(deps.signal);

    const bytes = await deps.driveAppDataClient.downloadBackup(
      deps.metadata.fileId,
      deps.signal,
    );
    throwIfAborted(deps.signal);

    const payload = await decompressAndParseBackup(
      bytes,
      deps.decompressOptions,
    );
    throwIfAborted(deps.signal);

    const restoredCounts = await restoreBackupPayloadToDatabase(
      deps.database,
      payload,
    );

    deps.hideSecretMode();
    deps.resetBookshelfUiState();
    deps.resetDriveSyncState();
    deps.resetReaderNavigationIntent();

    await safePostRestoreStep(logger, "apply-restored-baseline", () =>
      deps.cloudBackupScheduler.applyRestoredBaseline({
        lastSuccessAt: deps.metadata.createdAt,
        lastSuccessKind: deps.metadata.kind,
        lastSuccessByteSize: bytes.byteLength,
        lastSuccessContentHash: payload.contentHash,
        lastSuccessCounts: restoredCounts,
      }),
    );

    await safePostRestoreStep(logger, "cover-sync-queue", () =>
      deps.coverExtractionScheduler.syncQueue(),
    );
    await safePostRestoreStep(logger, "metadata-sync-queue", () =>
      deps.metadataEnrichmentScheduler.syncQueue(),
    );
    await safePostRestoreStep(logger, "storage-diagnostics", () =>
      deps.refreshStorageDiagnostics(),
    );

    const durationMs = Math.max(0, now() - startedAt);
    logger.info(
      "backup",
      "Backup restored",
      `kind=${deps.metadata.kind} schemaVersion=${payload.schemaVersion} ${formatRestoreCounts(restoredCounts)} compressedBytes=${bytes.byteLength} durationMs=${durationMs}`,
    );

    return {
      counts: restoredCounts,
      schemaVersion: payload.schemaVersion,
      appVersion: payload.appVersion,
      kind: deps.metadata.kind,
      createdAt: deps.metadata.createdAt,
      byteSize: bytes.byteLength,
      contentHash: payload.contentHash,
      durationMs,
    };
  } catch (error) {
    if (!isAbortError(error) && !deps.signal?.aborted) {
      const errorCode: CloudBackupErrorCode =
        error instanceof CloudBackupError ? error.code : "RESTORE_FAILED";
      logger.error("backup", "Backup restore failed", `errorCode=${errorCode}`);
    }
    throw error;
  }
}
