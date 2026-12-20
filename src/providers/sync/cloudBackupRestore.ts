import { diagnosticLogger } from "../../diagnostics/diagnosticLogger";
import type { DiagnosticLogger } from "../../diagnostics/types";
import type { CoverExtractionScheduler } from "../../engine/cover/types";
import { isAbortError } from "../../engine/zip/errors";
import { parseStoredDefaultReaderSettingsBundleJson } from "../../shared/reader/readerSettings";
import type { ExLibrisDatabase } from "../../storage/db";
import {
  DRIVE_START_PAGE_TOKEN_META_KEY,
  LAST_DRIVE_SYNC_AT_META_KEY,
  SYNCED_FOLDER_IDS_META_KEY,
  SYNCED_ROOT_FOLDER_IDS_META_KEY,
} from "../../storage/repositories/driveSyncMetaRepository";
import { DEFAULT_READER_SETTINGS_META_KEY } from "../../storage/repositories/readerSettingsRepository";
import type { StorageHealthSnapshot } from "../../storage/storageHealthStore";
import type { VolumeRecord } from "../../storage/types";
import { throwIfAborted } from "../gdrive/driveHttpClient";
import type { MetadataEnrichmentScheduler } from "../metadata/types";
import type { DecompressBackupOptions } from "./backupCompression";
import {
  computeBackupCounts,
  decompressAndParseBackup,
  isPlainObject,
  isValidVolumeReadingProgress,
  parseJsonRejectingForbiddenKeys,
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
  type DriveAppDataClient,
} from "./types";

const DRIVE_SYNC_CURSOR_META_KEYS = [
  DRIVE_START_PAGE_TOKEN_META_KEY,
  LAST_DRIVE_SYNC_AT_META_KEY,
  SYNCED_ROOT_FOLDER_IDS_META_KEY,
  SYNCED_FOLDER_IDS_META_KEY,
] as const;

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

  if (data.defaultReaderSettingsJson !== null) {
    const parsed = parseJsonRejectingForbiddenKeys(
      data.defaultReaderSettingsJson,
      "defaultReaderSettingsJson",
    );
    if (
      !isPlainObject(parsed) ||
      parseStoredDefaultReaderSettingsBundleJson(
        data.defaultReaderSettingsJson,
      ) === null
    ) {
      throw new CloudBackupError(
        "PAYLOAD_INVALID",
        getCloudBackupErrorMessage("PAYLOAD_INVALID"),
      );
    }
  }
}

export async function restoreBackupPayloadToDatabase(
  database: ExLibrisDatabase,
  payload: CloudBackupPayloadV1,
): Promise<CloudBackupCounts> {
  validateBackupDataForRestore(payload.data);

  const volumesToPut: VolumeRecord[] = payload.data.volumes.map((volume) => ({
    ...volume,
    coverBlob: null,
    coverStatus: "pending",
    coverUpdatedAt: null,
  }));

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

        await Promise.all([
          database.driveSyncRoots.bulkPut([...payload.data.driveSyncRoots]),
          database.series.bulkPut([...payload.data.series]),
          database.volumes.bulkPut(volumesToPut),
          database.readingProgress.bulkPut([...payload.data.readingProgress]),
          database.collections.bulkPut([...payload.data.collections]),
          database.seriesCollections.bulkPut([
            ...payload.data.seriesCollections,
          ]),
          database.bookmarks.bulkPut([...payload.data.bookmarks]),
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
