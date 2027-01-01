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
import type { CoverBackupScheduler } from "./coverPackTypes";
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

interface LocalVolumeMetadata {
  readonly id: string;
  readonly seriesId: string;
  readonly rootFolderId: string;
  readonly driveFileId: string;
  readonly isTrashed: 0 | 1;
}

interface LocalRestoreSnapshot {
  readonly roots: readonly DriveSyncRootRecord[];
  readonly series: readonly SeriesRecord[];
  readonly volumes: readonly LocalVolumeMetadata[];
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
  readonly coverBackupScheduler?: Pick<
    CoverBackupScheduler,
    "pause" | "resume" | "waitForIdle" | "schedulePostMetaRestore"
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

interface LocalSeriesVolumeStats {
  nonSecret: number;
  secret: number;
  activeSecret: number;
}

function collectUnpreservedKeys<T>(
  items: readonly T[],
  preservedKeys: ReadonlySet<string>,
  getKey: (item: T) => string,
): string[] {
  return items.map(getKey).filter((key) => !preservedKeys.has(key));
}

function computeLocalVolumeStatsBySeriesId(
  volumes: readonly LocalVolumeMetadata[],
  secretRootIds: ReadonlySet<string>,
): Map<string, LocalSeriesVolumeStats> {
  const statsBySeriesId = new Map<string, LocalSeriesVolumeStats>();
  for (const volume of volumes) {
    const stats = statsBySeriesId.get(volume.seriesId) ?? {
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
    statsBySeriesId.set(volume.seriesId, stats);
  }
  return statsBySeriesId;
}

function resolveMergedRepresentativeVolumeId(
  payloadSeries: SeriesRecord,
  localItem: SeriesRecord | undefined,
  hasLocalSecret: boolean,
  preservedVolumeSeriesById: ReadonlyMap<string, string>,
  droppedPayloadVolumeIds: ReadonlySet<string>,
  mergedVolumeSeriesById: ReadonlyMap<string, string>,
): string | null {
  const repId = payloadSeries.representativeVolumeId;
  if (repId !== null) {
    return droppedPayloadVolumeIds.has(repId) &&
      mergedVolumeSeriesById.get(repId) !== payloadSeries.id
      ? null
      : repId;
  }
  if (
    hasLocalSecret &&
    localItem !== undefined &&
    localItem.representativeVolumeId !== null &&
    preservedVolumeSeriesById.get(localItem.representativeVolumeId) ===
      payloadSeries.id
  ) {
    return localItem.representativeVolumeId;
  }
  return null;
}

function mergePayloadSeriesRecord(
  payloadSeries: SeriesRecord,
  localItem: SeriesRecord | undefined,
  stats: LocalSeriesVolumeStats | undefined,
  preservedVolumeSeriesById: ReadonlyMap<string, string>,
  droppedPayloadVolumeIds: ReadonlySet<string>,
  mergedVolumeSeriesById: ReadonlyMap<string, string>,
): SeriesRecord {
  const hasLocalSecret = stats !== undefined && stats.secret > 0;
  const deletedAt =
    hasLocalSecret &&
    payloadSeries.deletedAt !== null &&
    localItem?.deletedAt === null &&
    stats.activeSecret > 0
      ? null
      : payloadSeries.deletedAt;

  const representativeVolumeId = resolveMergedRepresentativeVolumeId(
    payloadSeries,
    localItem,
    hasLocalSecret,
    preservedVolumeSeriesById,
    droppedPayloadVolumeIds,
    mergedVolumeSeriesById,
  );

  if (
    deletedAt === payloadSeries.deletedAt &&
    representativeVolumeId === payloadSeries.representativeVolumeId
  ) {
    return payloadSeries;
  }

  return {
    ...payloadSeries,
    deletedAt,
    representativeVolumeId,
  };
}

function buildNonSecretMergedRestorePlan(
  local: LocalRestoreSnapshot,
  payloadData: CloudBackupDataV1,
): RestoreWritePlan {
  const secretRootIds = new Set(
    local.roots.filter((r) => r.isSecret === 1).map((r) => r.folderId),
  );

  const preservedVolumes = local.volumes.filter((v) =>
    secretRootIds.has(v.rootFolderId),
  );
  const preservedVolumeIds = new Set(preservedVolumes.map((v) => v.id));
  const preservedVolumeSeriesById = new Map(
    preservedVolumes.map((v) => [v.id, v.seriesId]),
  );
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
  const mergedVolumeSeriesById = new Map<string, string>(
    preservedVolumeSeriesById,
  );
  for (const volume of volumesToPut) {
    mergedVolumeSeriesById.set(volume.id, volume.seriesId);
  }

  const preservedProgressKeys = new Set(
    local.volProgress
      .filter((p) => p.volumeId !== null && preservedVolumeIds.has(p.volumeId))
      .map((p) => p.targetKey),
  );
  const readingProgressToPut = payloadData.readingProgress.filter((p) => {
    // validateBackupDataForRestore が targetKey === "vol:<volumeId>" を保証済み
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
  const bookmarksToPut = payloadData.bookmarks.filter(
    (b) =>
      !preservedBookmarkIds.has(b.id) &&
      !preservedVolumeIds.has(b.volumeId) &&
      !droppedPayloadVolumeIds.has(b.volumeId),
  );

  const volumeStatsBySeriesId = computeLocalVolumeStatsBySeriesId(
    local.volumes,
    secretRootIds,
  );
  const localSeriesById = new Map(local.series.map((s) => [s.id, s]));
  const payloadSeriesIds = new Set(payloadData.series.map((s) => s.id));
  const preservedSecretSeriesIds = new Set<string>();
  const preserveCollectionsForSeriesIds = new Set<string>();

  for (const item of local.series) {
    const stats = volumeStatsBySeriesId.get(item.id);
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

  const seriesToPut = payloadData.series.map((payloadSeries) =>
    mergePayloadSeriesRecord(
      payloadSeries,
      localSeriesById.get(payloadSeries.id),
      volumeStatsBySeriesId.get(payloadSeries.id),
      preservedVolumeSeriesById,
      droppedPayloadVolumeIds,
      mergedVolumeSeriesById,
    ),
  );

  const preservedSeriesCollections = local.seriesCollections.filter((sc) =>
    preserveCollectionsForSeriesIds.has(sc.seriesId),
  );
  const preservedSeriesCollectionIds = new Set(
    preservedSeriesCollections.map((sc) => sc.id),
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

  return {
    clearAll: false,
    deleteKeys: {
      roots: collectUnpreservedKeys(
        local.roots,
        secretRootIds,
        (r) => r.folderId,
      ),
      series: collectUnpreservedKeys(
        local.series,
        preservedSecretSeriesIds,
        (s) => s.id,
      ),
      volumes: collectUnpreservedKeys(
        local.volumes,
        preservedVolumeIds,
        (v) => v.id,
      ),
      readingProgress: collectUnpreservedKeys(
        local.volProgress,
        preservedProgressKeys,
        (p) => p.targetKey,
      ),
      collections: collectUnpreservedKeys(
        local.collections,
        preservedCollectionIds,
        (c) => c.id,
      ),
      seriesCollections: collectUnpreservedKeys(
        local.seriesCollections,
        preservedSeriesCollectionIds,
        (sc) => sc.id,
      ),
      bookmarks: collectUnpreservedKeys(
        local.bookmarks,
        preservedBookmarkIds,
        (b) => b.id,
      ),
    },
    put: {
      roots: payloadData.driveSyncRoots.filter(
        (r) => !secretRootIds.has(r.folderId),
      ),
      series: seriesToPut,
      volumes: volumesToPut,
      readingProgress: readingProgressToPut,
      collections: payloadData.collections.filter(
        (c) => !preservedCollectionIds.has(c.id),
      ),
      seriesCollections: payloadData.seriesCollections.filter(
        (sc) => !preservedSeriesCollectionIds.has(sc.id),
      ),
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
          const volumes: LocalVolumeMetadata[] = [];
          const [
            roots,
            series,
            volProgress,
            collections,
            seriesCollections,
            bookmarks,
          ] = await Promise.all([
            database.driveSyncRoots.toArray(),
            database.series.toArray(),
            database.readingProgress
              .where("targetKey")
              .startsWith("vol:")
              .toArray(),
            database.collections.toArray(),
            database.seriesCollections.toArray(),
            database.bookmarks.toArray(),
            database.volumes.each((record) => {
              volumes.push({
                id: record.id,
                seriesId: record.seriesId,
                rootFolderId: record.rootFolderId,
                driveFileId: record.driveFileId,
                isTrashed: record.isTrashed,
              });
            }),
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
    health.phase !== "ready" ||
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
  deps.coverBackupScheduler?.pause("storage-maintenance");
  try {
    return await executeCloudBackupRestore(deps, logger, startedAt, now);
  } finally {
    deps.coverExtractionScheduler.resume("storage-maintenance");
    deps.metadataEnrichmentScheduler.resume("storage-maintenance");
    deps.cloudBackupScheduler.resume("storage-maintenance");
    deps.coverBackupScheduler?.resume("storage-maintenance");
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
    await deps.coverBackupScheduler?.waitForIdle();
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

    if (deps.coverBackupScheduler !== undefined) {
      const coverBackupScheduler = deps.coverBackupScheduler;
      await safePostRestoreStep(logger, "cover-backup-post-restore", () =>
        coverBackupScheduler.schedulePostMetaRestore({
          includeSecretBucket: payload.includesSecretWings,
        }),
      );
    }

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
