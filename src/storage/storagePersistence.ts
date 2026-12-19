import type Dexie from "dexie";
import { diagnosticLogger } from "../diagnostics/diagnosticLogger";
import type { DiagnosticLogger } from "../diagnostics/types";
import { ExLibrisDatabase, db } from "./db";
import { classifyDatabaseOpenError, openDatabaseSafely } from "./dbLifecycle";
import {
  type DriveSyncRootsRepository,
  normalizeDriveSyncRootRecordOnRead,
} from "./repositories/driveSyncRootsRepository";
import {
  type SeriesRepository,
  isValidSeriesRecord,
  normalizeSeriesRecordOnRead,
} from "./repositories/seriesRepository";
import { isValidVolumeRecord } from "./repositories/volumesRepository";
import { logStorageCorruption } from "./storageDiagnostics";
import {
  type StorageHealthSnapshot,
  type StoragePersistenceState,
  type StorageTableCounts,
  getStorageHealthSnapshot,
  useStorageHealthStore,
} from "./storageHealthStore";

export interface StorageEstimateResult {
  readonly usageBytes: number | null;
  readonly quotaBytes: number | null;
}

export interface CollectStorageDiagnosticsOptions {
  readonly database?: ExLibrisDatabase;
  readonly driveSyncRootsRepo?: Pick<DriveSyncRootsRepository, "listActive">;
  readonly seriesRepo?: Pick<SeriesRepository, "listActive">;
  readonly logger?: DiagnosticLogger;
  readonly now?: () => number;
}

export interface CollectedStorageDiagnosticsSnapshot {
  readonly dbVersion: number;
  readonly persistence: StoragePersistenceState;
  readonly usageBytes: number | null;
  readonly quotaBytes: number | null;
  readonly counts: StorageTableCounts;
  readonly checkedAt: number;
}

export interface RefreshStorageDiagnosticsOptions extends CollectStorageDiagnosticsOptions {
  readonly dbVersion?: number;
  readonly isStartupEvaluation?: boolean;
  readonly isGoogleLinked?: boolean;
  readonly isStillActive?: () => boolean;
}

export type ReportStoragePersistenceParams = RefreshStorageDiagnosticsOptions;

function normalizeEstimateBytes(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0) {
    return null;
  }
  return Math.floor(value);
}

function formatPersistenceForLog(persistence: StoragePersistenceState): string {
  if (persistence === "granted") {
    return "true";
  }
  if (persistence === "denied") {
    return "false";
  }
  return "unavailable";
}

export async function resolveStoragePersistence(): Promise<StoragePersistenceState> {
  try {
    const storage =
      typeof navigator !== "undefined" ? navigator.storage : undefined;
    if (!storage) {
      return "unavailable";
    }
    if (typeof storage.persist === "function") {
      return (await storage.persist()) ? "granted" : "denied";
    }
    if (typeof storage.persisted === "function") {
      return (await storage.persisted()) ? "granted" : "denied";
    }
    return "unavailable";
  } catch {
    return "unavailable";
  }
}

export async function resolveStorageEstimate(): Promise<StorageEstimateResult> {
  try {
    const storage =
      typeof navigator !== "undefined" ? navigator.storage : undefined;
    if (!storage || typeof storage.estimate !== "function") {
      return { usageBytes: null, quotaBytes: null };
    }
    const estimate = await storage.estimate();
    return {
      usageBytes: normalizeEstimateBytes(estimate?.usage),
      quotaBytes: normalizeEstimateBytes(estimate?.quota),
    };
  } catch {
    return { usageBytes: null, quotaBytes: null };
  }
}

async function countActiveRoots(
  database: ExLibrisDatabase,
  driveSyncRootsRepo: Pick<DriveSyncRootsRepository, "listActive"> | undefined,
): Promise<{
  readonly activeRootCount: number;
  readonly corruptCount: number;
}> {
  if (driveSyncRootsRepo !== undefined) {
    return {
      activeRootCount: (await driveSyncRootsRepo.listActive()).length,
      corruptCount: 0,
    };
  }
  let activeRootCount = 0;
  let corruptCount = 0;
  await database.driveSyncRoots.each((record) => {
    const normalized = normalizeDriveSyncRootRecordOnRead(record);
    if (normalized === null) {
      corruptCount += 1;
      return;
    }
    if (normalized.deletedAt === null) {
      activeRootCount += 1;
    }
  });
  return { activeRootCount, corruptCount };
}

async function countActiveSeries(
  database: ExLibrisDatabase,
  seriesRepo: Pick<SeriesRepository, "listActive"> | undefined,
): Promise<{
  readonly activeSeriesCount: number;
  readonly corruptCount: number;
}> {
  if (seriesRepo !== undefined) {
    return {
      activeSeriesCount: (await seriesRepo.listActive()).length,
      corruptCount: 0,
    };
  }
  let activeSeriesCount = 0;
  let corruptCount = 0;
  await database.series.each((record) => {
    const normalized = normalizeSeriesRecordOnRead(record);
    if (!isValidSeriesRecord(normalized)) {
      corruptCount += 1;
      return;
    }
    if (normalized.deletedAt === null) {
      activeSeriesCount += 1;
    }
  });
  return { activeSeriesCount, corruptCount };
}

async function countVolumesAndCovers(database: ExLibrisDatabase): Promise<{
  readonly activeVolumeCount: number;
  readonly cachedCoverCount: number;
  readonly corruptCount: number;
}> {
  let activeVolumeCount = 0;
  let cachedCoverCount = 0;
  let corruptCount = 0;
  await database.volumes.each((record) => {
    if (!isValidVolumeRecord(record)) {
      corruptCount += 1;
      return;
    }
    if (record.isTrashed === 0) {
      activeVolumeCount += 1;
    }
    if (record.coverBlob !== null || record.coverStatus === "ready") {
      cachedCoverCount += 1;
    }
  });
  return { activeVolumeCount, cachedCoverCount, corruptCount };
}

async function collectStorageTableCounts(options: {
  readonly database: ExLibrisDatabase;
  readonly driveSyncRootsRepo?: Pick<DriveSyncRootsRepository, "listActive">;
  readonly seriesRepo?: Pick<SeriesRepository, "listActive">;
  readonly logger: DiagnosticLogger;
}): Promise<StorageTableCounts> {
  const [rootStats, seriesStats, volumeStats, zipIndexCacheCount] =
    await Promise.all([
      countActiveRoots(options.database, options.driveSyncRootsRepo),
      countActiveSeries(options.database, options.seriesRepo),
      countVolumesAndCovers(options.database),
      options.database.zipIndexCache.count(),
    ]);

  logStorageCorruption({
    logger: options.logger,
    table: "driveSyncRoots",
    count: rootStats.corruptCount,
    reason: "invalid-record",
    action: "skipped",
  });
  logStorageCorruption({
    logger: options.logger,
    table: "series",
    count: seriesStats.corruptCount,
    reason: "invalid-record",
    action: "skipped",
  });
  logStorageCorruption({
    logger: options.logger,
    table: "volumes",
    count: volumeStats.corruptCount,
    reason: "invalid-record",
    action: "skipped",
  });

  return {
    activeRootCount: rootStats.activeRootCount,
    activeSeriesCount: seriesStats.activeSeriesCount,
    activeVolumeCount: volumeStats.activeVolumeCount,
    cachedCoverCount: volumeStats.cachedCoverCount,
    zipIndexCacheCount,
  };
}

export async function collectStorageDiagnosticsSnapshot(
  options: CollectStorageDiagnosticsOptions = {},
): Promise<CollectedStorageDiagnosticsSnapshot> {
  const database = options.database ?? db;
  const logger = options.logger ?? diagnosticLogger;
  const now = options.now ?? Date.now;

  const [persistence, estimate, counts] = await Promise.all([
    resolveStoragePersistence(),
    resolveStorageEstimate(),
    collectStorageTableCounts({
      database,
      driveSyncRootsRepo: options.driveSyncRootsRepo,
      seriesRepo: options.seriesRepo,
      logger,
    }),
  ]);

  return {
    dbVersion: database.verno,
    persistence,
    usageBytes: estimate.usageBytes,
    quotaBytes: estimate.quotaBytes,
    counts,
    checkedAt: now(),
  };
}

const refreshQueueByDatabase = new WeakMap<Dexie, Promise<void>>();

async function executeRefreshStorageDiagnostics(
  database: ExLibrisDatabase,
  options: RefreshStorageDiagnosticsOptions,
  isStillActive: () => boolean,
): Promise<StorageHealthSnapshot | null> {
  if (!isStillActive()) {
    return null;
  }

  const logger = options.logger ?? diagnosticLogger;
  const now = options.now ?? Date.now;

  const openResult = await openDatabaseSafely({ database, logger });
  if (!isStillActive()) {
    return null;
  }

  const [persistence, estimate] = await Promise.all([
    resolveStoragePersistence(),
    resolveStorageEstimate(),
  ]);
  if (!isStillActive()) {
    return null;
  }

  const resolvedDbVersion = options.dbVersion ?? openResult.dbVersion;

  if (!openResult.ok) {
    useStorageHealthStore.getState().recordDatabaseError({
      healthKind: openResult.healthKind,
      errorCode: openResult.errorCode,
      dbVersion: resolvedDbVersion,
      checkedAt: now(),
      persistence,
      usageBytes: estimate.usageBytes,
      quotaBytes: estimate.quotaBytes,
    });
    return getStorageHealthSnapshot();
  }

  try {
    const counts = await collectStorageTableCounts({
      database,
      driveSyncRootsRepo: options.driveSyncRootsRepo,
      seriesRepo: options.seriesRepo,
      logger,
    });
    if (!isStillActive()) {
      return null;
    }
    useStorageHealthStore.getState().applyDiagnosticsSnapshot({
      dbVersion: resolvedDbVersion,
      persistence,
      usageBytes: estimate.usageBytes,
      quotaBytes: estimate.quotaBytes,
      counts,
      checkedAt: now(),
      isStartupEvaluation: options.isStartupEvaluation,
      isGoogleLinked: options.isGoogleLinked,
      logger,
    });
    return getStorageHealthSnapshot();
  } catch (error: unknown) {
    if (!isStillActive()) {
      return null;
    }
    const classified = classifyDatabaseOpenError(error);
    logger.warn(
      "storage",
      `Storage summary failed (db=v${resolvedDbVersion}, persisted=${formatPersistenceForLog(persistence)}, code=${classified.errorCode})`,
    );
    useStorageHealthStore.getState().recordDatabaseError({
      healthKind: classified.healthKind,
      errorCode: classified.errorCode,
      dbVersion: resolvedDbVersion,
      checkedAt: now(),
      persistence,
      usageBytes: estimate.usageBytes,
      quotaBytes: estimate.quotaBytes,
    });
    return getStorageHealthSnapshot();
  }
}

export async function refreshStorageDiagnostics(
  options: RefreshStorageDiagnosticsOptions = {},
): Promise<StorageHealthSnapshot | null> {
  const isStillActive = options.isStillActive ?? (() => true);
  if (!isStillActive()) {
    return null;
  }

  const database = options.database ?? db;
  const previous = refreshQueueByDatabase.get(database) ?? Promise.resolve();
  let releaseCurrent!: () => void;
  const currentDone = new Promise<void>((resolve) => {
    releaseCurrent = resolve;
  });
  refreshQueueByDatabase.set(database, currentDone);

  try {
    await previous;
    return await executeRefreshStorageDiagnostics(
      database,
      options,
      isStillActive,
    );
  } finally {
    if (refreshQueueByDatabase.get(database) === currentDone) {
      refreshQueueByDatabase.delete(database);
    }
    releaseCurrent();
  }
}

export function formatStorageInitializedSummary(
  snapshot: Pick<
    StorageHealthSnapshot,
    "dbVersion" | "persistence" | "usageBytes" | "quotaBytes" | "counts"
  >,
): string {
  const persisted = formatPersistenceForLog(snapshot.persistence);
  const usage =
    snapshot.usageBytes !== null ? String(snapshot.usageBytes) : "unavailable";
  const quota =
    snapshot.quotaBytes !== null ? String(snapshot.quotaBytes) : "unavailable";
  const {
    activeRootCount,
    activeSeriesCount,
    activeVolumeCount,
    cachedCoverCount,
    zipIndexCacheCount,
  } = snapshot.counts;
  return `Storage initialized (db=v${snapshot.dbVersion}, persisted=${persisted}, usage=${usage}, quota=${quota}, roots=${activeRootCount}, series=${activeSeriesCount}, volumes=${activeVolumeCount}, covers=${cachedCoverCount}, zipCache=${zipIndexCacheCount})`;
}

export async function reportStoragePersistenceAndSummary(
  params: ReportStoragePersistenceParams = {},
): Promise<StorageHealthSnapshot | null> {
  const logger = params.logger ?? diagnosticLogger;
  const snapshot = await refreshStorageDiagnostics({
    ...params,
    logger,
    isStartupEvaluation: params.isStartupEvaluation ?? true,
  });
  if (snapshot === null || snapshot.phase !== "ready") {
    return snapshot;
  }
  logger.info("storage", formatStorageInitializedSummary(snapshot));
  return snapshot;
}
