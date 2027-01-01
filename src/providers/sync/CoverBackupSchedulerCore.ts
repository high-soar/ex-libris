import { diagnosticLogger } from "../../diagnostics/diagnosticLogger";
import type { DiagnosticLogger } from "../../diagnostics/types";
import type {
  CoverExtractionScheduler,
  CoverViewportScreenKey,
} from "../../engine/cover/types";
import { isAbortError } from "../../engine/zip/errors";
import {
  type SortableSeriesFields,
  sortSeriesItems,
} from "../../shared/bookshelf/seriesOrdering";
import { INITIAL_COVER_BACKUP_SNAPSHOT } from "../../shared/sync/coverBackupStateStore";
import type { ExLibrisDatabase } from "../../storage/db";
import type { CloudBackupSettingsRepository } from "../../storage/repositories/cloudBackupSettingsRepository";
import type {
  CoverBackupLocalManifestCache,
  CoverBackupMetaRepository,
  LocalCoverBucketManifestCache,
  PendingCoverRestoreState,
} from "../../storage/repositories/coverBackupMetaRepository";
import type { DriveSyncRootsRepository } from "../../storage/repositories/driveSyncRootsRepository";
import type { SeriesRepository } from "../../storage/repositories/seriesRepository";
import {
  type RestoredCoverBatchEntry,
  type VolumesRepository,
  isValidVolumeRecord,
} from "../../storage/repositories/volumesRepository";
import type { StorageHealthSnapshot } from "../../storage/storageHealthStore";
import type { CoverCropMode, SeriesRecord } from "../../storage/types";
import {
  CloudBackupError,
  getCloudBackupErrorMessage,
} from "./cloudBackupErrors";
import {
  buildCoverKey,
  buildCoverPack,
  buildCoverPackFileName,
  buildCoverPackId,
  computeSha256Hex,
  decompressAndParseCoverManifest,
  encodeCoverManifest,
  extractVerifiedCoverPackEntries,
  planCoverBackupGc,
  selectNextCoverPackBatch,
} from "./coverPackFormat";
import {
  COVER_BACKUP_BATCH_COALESCE_MS,
  COVER_BACKUP_BATCH_MIN_COUNT,
  COVER_BACKUP_MIN_INTERVAL_MS,
  COVER_BACKUP_REMAINDER_DEBOUNCE_MS,
  COVER_MANIFEST_FORMAT_ID,
  COVER_MANIFEST_SCHEMA_VERSION,
  COVER_PACK_COMPACT_LIVE_RATIO,
  COVER_PACK_COMPACT_MAX_PER_RUN,
  COVER_PACK_FORMAT_VERSION,
  COVER_PACK_HARD_MAX_BYTES,
  COVER_PACK_MAX_SINGLE_ENTRY_BYTES,
  COVER_PACK_TARGET_MAX_BYTES,
  COVER_PACK_TINY_COALESCE_MIN_COUNT,
  COVER_PACK_TINY_MAX_BYTES,
  type CloudCoverManifestFileMetadata,
  type CloudCoverPackFileMetadata,
  type CoverBackupBucket,
  type CoverBackupPauseReason,
  type CoverBackupProgressSnapshot,
  type CoverBackupScheduler,
  type CoverManifestEntryRecord,
  type CoverManifestPackRecord,
  type CoverManifestPayloadV1,
  type CoverPackCompactionTask,
  type CoverPackInputEntry,
  type CoverPackTier,
  type ExtractCoverPackResult,
} from "./coverPackTypes";
import {
  BACKUP_MAX_COMPRESSED_BYTES,
  type CloudBackupErrorCode,
  type DriveAppDataClient,
} from "./types";

export interface CoverBackupSchedulerDeps {
  readonly database: ExLibrisDatabase;
  readonly driveAppDataClient: Pick<
    DriveAppDataClient,
    | "listCoverFiles"
    | "uploadCoverFile"
    | "downloadCoverFile"
    | "deleteCoverFile"
  >;
  readonly driveSyncRootsRepo: Pick<DriveSyncRootsRepository, "listActive">;
  readonly seriesRepo: Pick<SeriesRepository, "listActive">;
  readonly volumesRepo: Pick<VolumesRepository, "applyRestoredCoversBatch">;
  readonly cloudBackupSettingsRepo: Pick<
    CloudBackupSettingsRepository,
    | "getSettings"
    | "setCoverBackupEnabled"
    | "recordCoverBackupSuccess"
    | "clearLastCoverBackupSuccess"
  >;
  readonly coverBackupMetaRepo: CoverBackupMetaRepository;
  readonly coverExtractionScheduler: Pick<
    CoverExtractionScheduler,
    "getSnapshot" | "pause" | "resume" | "syncQueue" | "notifyVolumesRestored"
  >;
  readonly getStorageHealth: () => StorageHealthSnapshot;
  readonly getAccountKey?: () => string | null;
  readonly logger?: DiagnosticLogger;
  readonly now?: () => number;
  readonly idGenerator?: () => string;
  readonly batchMinCount?: number;
  readonly batchTargetBytes?: number;
  readonly batchCoalesceMs?: number;
  readonly remainderDebounceMs?: number;
  readonly minIntervalMs?: number;
  readonly compactLiveRatio?: number;
  readonly tinyPackMaxBytes?: number;
  readonly tinyCoalesceMinCount?: number;
  readonly maxCompactPacksPerRun?: number;
}

type ActiveJobKind = "uploading" | "restoring" | "deleting";
type JobMode = "auto" | "manual";

interface LightweightVolumeMeta {
  readonly id: string;
  readonly seriesId: string;
  readonly rootFolderId: string;
  readonly bucket: CoverBackupBucket;
  readonly driveFileId: string;
  readonly md5Checksum: string | null;
  readonly fileSize: number;
  readonly coverCropMode: CoverCropMode;
  readonly coverPageIndex: number;
  readonly coverStatus: "pending" | "ready" | "error";
  readonly byteSize: number;
  readonly volumeNumber: number | null;
  readonly volumeLabel: string;
  readonly rawFileName: string;
  readonly addedAt: number;
  readonly coverKey: string;
}

interface ScannedBucketData {
  readonly activeCoverKeys: ReadonlySet<string>;
  readonly repReady: readonly LightweightVolumeMeta[];
  readonly otherReady: readonly LightweightVolumeMeta[];
  readonly readyByCoverKey: ReadonlyMap<string, LightweightVolumeMeta>;
  readonly pendingByCoverKey: ReadonlyMap<string, LightweightVolumeMeta>;
}

interface ScannedLibraryData {
  readonly activeRootCount: number;
  readonly activeSeriesCount: number;
  readonly buckets: Readonly<Record<CoverBackupBucket, ScannedBucketData>>;
}

interface BucketManifestState {
  manifestFileId: string | null;
  manifest: CoverManifestPayloadV1 | null;
}

interface RestorePackTask {
  readonly pack: CoverManifestPackRecord;
  readonly targetsByCoverKey: ReadonlyMap<string, LightweightVolumeMeta>;
  readonly targetVolumeIds: readonly string[];
}

function cloneSnapshot(
  snapshot: CoverBackupProgressSnapshot,
): CoverBackupProgressSnapshot {
  return {
    ...snapshot,
    pauseReasons: [...snapshot.pauseReasons],
  };
}

function compareStringsAsc(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function compareLightweightVolumesForDisplay(
  a: LightweightVolumeMeta,
  b: LightweightVolumeMeta,
): number {
  if (a.volumeNumber !== b.volumeNumber) {
    if (a.volumeNumber === null) {
      return 1;
    }
    if (b.volumeNumber === null) {
      return -1;
    }
    return a.volumeNumber - b.volumeNumber;
  }
  const aOmnibus = a.volumeLabel.includes("合本");
  const bOmnibus = b.volumeLabel.includes("合本");
  if (aOmnibus !== bOmnibus) {
    return aOmnibus ? 1 : -1;
  }
  const labelDiff = compareStringsAsc(a.volumeLabel, b.volumeLabel);
  if (labelDiff !== 0) {
    return labelDiff;
  }
  const fileDiff = compareStringsAsc(a.rawFileName, b.rawFileName);
  if (fileDiff !== 0) {
    return fileDiff;
  }
  return compareStringsAsc(a.id, b.id);
}

function compareManifestFilesDesc(
  a: CloudCoverManifestFileMetadata,
  b: CloudCoverManifestFileMetadata,
): number {
  if (a.updatedAt !== b.updatedAt) {
    return b.updatedAt - a.updatedAt;
  }
  return a.fileId > b.fileId ? -1 : a.fileId < b.fileId ? 1 : 0;
}

function isStorageHealthy(health: StorageHealthSnapshot): boolean {
  return health.phase === "ready" && health.healthKind === "healthy";
}

function isStorageRestorable(health: StorageHealthSnapshot): boolean {
  return (
    health.phase === "ready" &&
    health.healthKind !== "db-error" &&
    health.healthKind !== "migration-error"
  );
}

function toBackupErrorCode(error: unknown): CloudBackupErrorCode {
  return error instanceof CloudBackupError ? error.code : "NETWORK_ERROR";
}

function toManifestPayload(
  bucket: CoverBackupBucket,
  cache: LocalCoverBucketManifestCache,
): CoverManifestPayloadV1 {
  return {
    format: COVER_MANIFEST_FORMAT_ID,
    schemaVersion: COVER_MANIFEST_SCHEMA_VERSION,
    bucket,
    updatedAt: cache.updatedAt,
    packs: cache.packs,
    entries: cache.entries,
  };
}

function computeSyncedTotals(cache: CoverBackupLocalManifestCache | null): {
  readonly coverCount: number;
  readonly totalBytes: number;
} {
  if (cache === null) {
    return { coverCount: 0, totalBytes: 0 };
  }
  let coverCount = 0;
  let totalBytes = 0;
  for (const bucketCache of [cache.buckets.b0, cache.buckets.b1]) {
    if (bucketCache === undefined) {
      continue;
    }
    coverCount += bucketCache.entries.length;
    for (const pack of bucketCache.packs) {
      totalBytes += pack.byteSize;
    }
  }
  return { coverCount, totalBytes };
}

function resolveRepresentativeMeta(
  series: Pick<SeriesRecord, "representativeVolumeId">,
  sortedVolumes: readonly [LightweightVolumeMeta, ...LightweightVolumeMeta[]],
): LightweightVolumeMeta {
  if (series.representativeVolumeId !== null) {
    const matched = sortedVolumes.find(
      (volume) => volume.id === series.representativeVolumeId,
    );
    if (matched !== undefined) {
      return matched;
    }
  }
  return sortedVolumes[0];
}

function buildBucketScanData(
  activeSeries: readonly SeriesRecord[],
  volumes: readonly LightweightVolumeMeta[],
): ScannedBucketData {
  const activeCoverKeys = new Set<string>();
  const readyByCoverKey = new Map<string, LightweightVolumeMeta>();
  const pendingByCoverKey = new Map<string, LightweightVolumeMeta>();
  const volumesBySeries = new Map<string, LightweightVolumeMeta[]>();

  for (const volume of volumes) {
    activeCoverKeys.add(volume.coverKey);
    if (volume.coverStatus === "ready" && volume.byteSize > 0) {
      readyByCoverKey.set(volume.coverKey, volume);
    } else if (volume.coverStatus === "pending") {
      pendingByCoverKey.set(volume.coverKey, volume);
    }
    const list = volumesBySeries.get(volume.seriesId);
    if (list !== undefined) {
      list.push(volume);
    } else {
      volumesBySeries.set(volume.seriesId, [volume]);
    }
  }

  interface OrderedSeriesMeta extends SortableSeriesFields {
    readonly representativeVolume: LightweightVolumeMeta;
    readonly sortedVolumes: readonly LightweightVolumeMeta[];
  }

  const unorderedEntries: OrderedSeriesMeta[] = [];
  for (const series of activeSeries) {
    const seriesVolumes = volumesBySeries.get(series.id);
    if (seriesVolumes === undefined) {
      continue;
    }
    const sortedVolumes = [...seriesVolumes].sort(
      compareLightweightVolumesForDisplay,
    ) as [LightweightVolumeMeta, ...LightweightVolumeMeta[]];
    let latestVolumeAddedAt = sortedVolumes[0].addedAt;
    for (const volume of sortedVolumes) {
      if (volume.addedAt > latestVolumeAddedAt) {
        latestVolumeAddedAt = volume.addedAt;
      }
    }
    unorderedEntries.push({
      seriesId: series.id,
      title: series.title,
      titleReading: series.titleReading,
      authors: series.authors,
      volumeCount: sortedVolumes.length,
      lastReadAt: series.lastReadAt,
      latestVolumeAddedAt,
      seriesAddedAt: series.addedAt,
      representativeVolume: resolveRepresentativeMeta(series, sortedVolumes),
      sortedVolumes,
    });
  }

  const sortedSeries = sortSeriesItems(unorderedEntries, "lastReadDesc");
  const repReady: LightweightVolumeMeta[] = [];
  const otherReady: LightweightVolumeMeta[] = [];
  const placedIds = new Set<string>();

  for (const item of sortedSeries) {
    const rep = item.representativeVolume;
    if (rep.coverStatus === "ready" && rep.byteSize > 0) {
      repReady.push(rep);
      placedIds.add(rep.id);
    }
  }

  for (const item of sortedSeries) {
    for (const volume of item.sortedVolumes) {
      if (
        volume.coverStatus === "ready" &&
        volume.byteSize > 0 &&
        !placedIds.has(volume.id)
      ) {
        otherReady.push(volume);
        placedIds.add(volume.id);
      }
    }
  }

  const orphanReady = volumes
    .filter(
      (volume) =>
        volume.coverStatus === "ready" &&
        volume.byteSize > 0 &&
        !placedIds.has(volume.id),
    )
    .sort(compareLightweightVolumesForDisplay);
  for (const volume of orphanReady) {
    otherReady.push(volume);
  }

  return {
    activeCoverKeys,
    repReady,
    otherReady,
    readyByCoverKey,
    pendingByCoverKey,
  };
}

function countViewportHits(
  volumeIds: readonly string[],
  viewportIds: ReadonlySet<string>,
): number {
  if (viewportIds.size === 0) {
    return 0;
  }
  let hits = 0;
  for (const id of volumeIds) {
    if (viewportIds.has(id)) {
      hits += 1;
    }
  }
  return hits;
}

function pickNextRestorePackIndex(
  tasks: readonly RestorePackTask[],
  viewportIds: ReadonlySet<string>,
): number {
  let bestIndex = 0;
  let bestHits = countViewportHits(tasks[0]!.targetVolumeIds, viewportIds);
  for (let i = 1; i < tasks.length; i += 1) {
    const candidate = tasks[i]!;
    const best = tasks[bestIndex]!;
    const candidateHits = countViewportHits(
      candidate.targetVolumeIds,
      viewportIds,
    );
    if (candidateHits !== bestHits) {
      if (candidateHits > bestHits) {
        bestIndex = i;
        bestHits = candidateHits;
      }
      continue;
    }
    if (candidate.pack.tier !== best.pack.tier) {
      if (candidate.pack.tier === "rep") {
        bestIndex = i;
        bestHits = candidateHits;
      }
      continue;
    }
    if (candidate.pack.createdAt !== best.pack.createdAt) {
      if (candidate.pack.createdAt < best.pack.createdAt) {
        bestIndex = i;
        bestHits = candidateHits;
      }
      continue;
    }
    if (compareStringsAsc(candidate.pack.packId, best.pack.packId) < 0) {
      bestIndex = i;
      bestHits = candidateHits;
    }
  }
  return bestIndex;
}

export class CoverBackupSchedulerCore implements CoverBackupScheduler {
  private readonly deps: CoverBackupSchedulerDeps;
  private readonly logger: DiagnosticLogger;
  private readonly now: () => number;
  private readonly idGenerator: () => string;
  private readonly getAccountKey: () => string | null;
  private readonly batchMinCount: number;
  private readonly batchTargetBytes: number;
  private readonly batchCoalesceMs: number;
  private readonly remainderDebounceMs: number;
  private readonly minIntervalMs: number;
  private readonly compactLiveRatio: number;
  private readonly tinyPackMaxBytes: number;
  private readonly tinyCoalesceMinCount: number;
  private readonly maxCompactPacksPerRun: number;

  private readonly listeners = new Set<
    (snapshot: CoverBackupProgressSnapshot) => void
  >();
  private readonly pauseReasons = new Set<CoverBackupPauseReason>();
  private readonly viewportByScreen = new Map<
    CoverViewportScreenKey,
    ReadonlySet<string>
  >();

  private snapshot: CoverBackupProgressSnapshot = cloneSnapshot(
    INITIAL_COVER_BACKUP_SNAPSHOT,
  );
  private hasPendingAutoUpload = false;
  private pendingRescheduleAfterJob = false;
  private mutationSeq = 0;
  private lastMutationAt = 0;
  private accountEpoch = 0;
  private lastKnownIncludeSecretWings: boolean | null = null;
  private pendingRestoreState: PendingCoverRestoreState | null = null;
  private holdingCoverRestorePause = false;
  private scheduledTimer: ReturnType<typeof setTimeout> | null = null;

  private activeJobId = 0;
  private activeJobKind: ActiveJobKind | null = null;
  private activeJobAbortController: AbortController | null = null;
  private activeJobPromise: Promise<void> | null = null;
  private pendingTransitionPromise: Promise<void> | null = null;
  private pendingDeletePromise: Promise<{
    readonly deletedFiles: number;
  }> | null = null;
  private disposed = false;

  constructor(deps: CoverBackupSchedulerDeps) {
    this.deps = deps;
    this.logger = deps.logger ?? diagnosticLogger;
    this.now = deps.now ?? Date.now;
    this.idGenerator =
      deps.idGenerator ?? (() => globalThis.crypto.randomUUID());
    this.getAccountKey = deps.getAccountKey ?? (() => null);
    this.batchMinCount = deps.batchMinCount ?? COVER_BACKUP_BATCH_MIN_COUNT;
    this.batchTargetBytes =
      deps.batchTargetBytes ?? COVER_PACK_TARGET_MAX_BYTES;
    this.batchCoalesceMs =
      deps.batchCoalesceMs ?? COVER_BACKUP_BATCH_COALESCE_MS;
    this.remainderDebounceMs =
      deps.remainderDebounceMs ?? COVER_BACKUP_REMAINDER_DEBOUNCE_MS;
    this.minIntervalMs = deps.minIntervalMs ?? COVER_BACKUP_MIN_INTERVAL_MS;
    this.compactLiveRatio =
      deps.compactLiveRatio ?? COVER_PACK_COMPACT_LIVE_RATIO;
    this.tinyPackMaxBytes = deps.tinyPackMaxBytes ?? COVER_PACK_TINY_MAX_BYTES;
    this.tinyCoalesceMinCount =
      deps.tinyCoalesceMinCount ?? COVER_PACK_TINY_COALESCE_MIN_COUNT;
    this.maxCompactPacksPerRun =
      deps.maxCompactPacksPerRun ?? COVER_PACK_COMPACT_MAX_PER_RUN;
  }

  getSnapshot(): CoverBackupProgressSnapshot {
    return cloneSnapshot(this.snapshot);
  }

  subscribeProgress(
    listener: (snapshot: CoverBackupProgressSnapshot) => void,
  ): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  pause(reason: CoverBackupPauseReason): void {
    this.pauseReasons.add(reason);
    this.pendingRescheduleAfterJob = false;
    if (this.scheduledTimer !== null) {
      clearTimeout(this.scheduledTimer);
      this.scheduledTimer = null;
      this.hasPendingAutoUpload = true;
    }
    const wasUploadOrRestore =
      this.activeJobKind === "uploading" || this.activeJobKind === "restoring";
    if (wasUploadOrRestore) {
      if (this.activeJobKind === "uploading") {
        this.hasPendingAutoUpload = true;
      }
      this.activeJobAbortController?.abort();
    }
    const shouldShowPaused =
      this.activeJobKind !== "deleting" &&
      (wasUploadOrRestore ||
        this.pendingRestoreState !== null ||
        this.hasPendingAutoUpload);
    this.updateSnapshot({
      pauseReasons: [...this.pauseReasons].sort(),
      ...(shouldShowPaused ? { phase: "paused", mode: null } : {}),
    });
  }

  resume(reason: CoverBackupPauseReason): void {
    if (!this.pauseReasons.delete(reason)) {
      return;
    }
    const nextPauseReasons = [...this.pauseReasons].sort();
    const shouldClearPaused =
      nextPauseReasons.length === 0 && this.snapshot.phase === "paused";
    this.updateSnapshot({
      pauseReasons: nextPauseReasons,
      ...(shouldClearPaused ? { phase: "idle" } : {}),
    });
    if (this.disposed || this.pauseReasons.size > 0) {
      return;
    }
    if (this.pendingRestoreState !== null && this.activeJobPromise === null) {
      const mode: JobMode =
        this.pendingRestoreState.source === "manual" ? "manual" : "auto";
      this.startRestoreJob(mode, this.pendingRestoreState);
      return;
    }
    if (this.hasPendingAutoUpload && this.scheduledTimer === null) {
      if (this.activeJobPromise !== null) {
        this.pendingRescheduleAfterJob = true;
      } else {
        this.scheduleUploadTimer(this.batchCoalesceMs);
      }
    }
  }

  setViewportVolumeIds(
    screen: CoverViewportScreenKey,
    volumeIds: ReadonlySet<string>,
  ): void {
    this.viewportByScreen.set(screen, new Set(volumeIds));
  }

  notifyCoversChanged(): void {
    if (this.disposed) {
      return;
    }
    this.mutationSeq += 1;
    this.lastMutationAt = this.now();
    this.hasPendingAutoUpload = true;
    if (
      this.pauseReasons.size > 0 ||
      this.pendingRestoreState !== null ||
      this.activeJobKind === "restoring" ||
      this.activeJobKind === "deleting"
    ) {
      return;
    }
    this.scheduleUploadTimer(this.batchCoalesceMs);
  }

  startManualUpload(): void {
    if (
      this.disposed ||
      this.pauseReasons.has("storage-maintenance") ||
      this.activeJobKind === "deleting" ||
      this.activeJobKind === "restoring" ||
      this.pendingTransitionPromise !== null
    ) {
      return;
    }
    if (this.activeJobKind === "uploading" && this.snapshot.mode === "manual") {
      return;
    }
    this.clearScheduledTimer();
    const transition = this.launchManualUploadWithPreemption().finally(() => {
      if (this.pendingTransitionPromise === transition) {
        this.pendingTransitionPromise = null;
      }
    });
    this.pendingTransitionPromise = transition;
  }

  async schedulePostMetaRestore(options: {
    readonly includeSecretBucket: boolean;
  }): Promise<void> {
    if (this.disposed) {
      return;
    }
    this.clearScheduledTimer();
    if (this.activeJobKind === "uploading" && this.activeJobPromise !== null) {
      const prev = this.activeJobPromise;
      this.activeJobAbortController?.abort();
      await prev.catch(() => undefined);
    }
    if (this.disposed) {
      return;
    }

    const hadPauseBefore = this.holdingCoverRestorePause;
    this.acquireCoverRestorePause();
    try {
      const saved = await this.deps.coverBackupMetaRepo.savePendingCoverRestore(
        {
          includeSecretBucket: options.includeSecretBucket,
          requestedAt: this.now(),
          source: "meta-restore",
        },
      );
      if (this.disposed) {
        this.releaseCoverRestorePause();
        return;
      }
      this.pendingRestoreState = saved;
      if (this.pauseReasons.size === 0 && this.activeJobPromise === null) {
        this.startRestoreJob("auto", saved);
      } else {
        this.updateSnapshot({
          pendingRestore: true,
          ...(this.pauseReasons.size > 0 && this.activeJobKind !== "deleting"
            ? { phase: "paused", mode: null }
            : {}),
        });
      }
    } catch (error) {
      if (!hadPauseBefore) {
        this.releaseCoverRestorePause();
      }
      throw error;
    }
  }

  startManualRestore(): void {
    if (
      this.disposed ||
      this.pauseReasons.has("storage-maintenance") ||
      this.activeJobKind === "deleting" ||
      this.activeJobKind === "restoring" ||
      this.pendingTransitionPromise !== null
    ) {
      return;
    }
    this.clearScheduledTimer();
    const transition = this.launchManualRestoreWithPreemption().finally(() => {
      if (this.pendingTransitionPromise === transition) {
        this.pendingTransitionPromise = null;
      }
    });
    this.pendingTransitionPromise = transition;
  }

  async cancelActiveOperation(): Promise<void> {
    if (this.activeJobKind === "deleting") {
      return;
    }
    const wasRestoreOrPending =
      this.activeJobKind === "restoring" ||
      this.pendingRestoreState !== null ||
      this.holdingCoverRestorePause;

    this.clearScheduledTimer();
    this.hasPendingAutoUpload = false;
    this.pendingRescheduleAfterJob = false;
    this.pendingRestoreState = null;
    this.activeJobAbortController?.abort();

    await this.deps.coverBackupMetaRepo.clearPendingCoverRestore();
    await this.waitForIdle();

    if (wasRestoreOrPending) {
      await this.safeSyncCoverExtractionQueue();
      this.releaseCoverRestorePause();
      this.logger.info(
        "backup",
        "Cover restore skipped by user",
        "reason=user-skipped",
      );
    }

    if (!this.disposed) {
      this.updateSnapshot({
        phase: this.pauseReasons.size > 0 ? "paused" : "idle",
        mode: null,
        processedCount: 0,
        totalCount: 0,
        pendingRestore: false,
        errorCode: null,
        errorMessage: null,
      });
    }
  }

  deleteAllCloudCovers(options: {
    readonly disableAutoUpload: boolean;
  }): Promise<{ readonly deletedFiles: number }> {
    if (this.pendingDeletePromise !== null) {
      return this.pendingDeletePromise;
    }
    const task = this.executeDeleteAllCloudCovers(options).finally(() => {
      if (this.pendingDeletePromise === task) {
        this.pendingDeletePromise = null;
      }
    });
    this.pendingDeletePromise = task;
    return task;
  }

  async hydrateAndResume(): Promise<void> {
    if (this.disposed) {
      return;
    }
    const capturedAccountEpoch = this.accountEpoch;
    const [settings, rawLocalCache, pendingRestore] = await Promise.all([
      this.deps.cloudBackupSettingsRepo.getSettings(),
      this.deps.coverBackupMetaRepo.getLocalManifestCache(),
      this.deps.coverBackupMetaRepo.getPendingCoverRestore(),
    ]);
    if (this.disposed || this.accountEpoch !== capturedAccountEpoch) {
      return;
    }

    this.lastKnownIncludeSecretWings = settings.includeSecretWings;
    const accountKey = this.getAccountKey();
    let localCache = rawLocalCache;
    if (localCache !== null && localCache.accountKey !== accountKey) {
      await this.deps.coverBackupMetaRepo.clearLocalManifestCache();
      localCache = null;
    }
    if (this.disposed || this.accountEpoch !== capturedAccountEpoch) {
      return;
    }

    const totals = computeSyncedTotals(localCache);
    const syncedCoverCount =
      localCache !== null
        ? totals.coverCount
        : (settings.lastCoverBackupCount ?? 0);
    const syncedTotalBytes =
      localCache !== null
        ? totals.totalBytes
        : (settings.lastCoverBackupBytes ?? 0);

    this.pendingRestoreState = pendingRestore;
    this.updateSnapshot({
      syncedCoverCount,
      syncedTotalBytes,
      lastSuccessAt: settings.lastCoverBackupAt,
      pendingRestore: pendingRestore !== null,
      ...(pendingRestore !== null &&
      this.pauseReasons.size > 0 &&
      this.activeJobPromise === null
        ? { phase: "paused", mode: null }
        : {}),
    });

    if (
      pendingRestore !== null &&
      this.pauseReasons.size === 0 &&
      this.activeJobPromise === null
    ) {
      const mode: JobMode =
        pendingRestore.source === "manual" ? "manual" : "auto";
      this.startRestoreJob(mode, pendingRestore);
    }
  }

  async waitForIdle(): Promise<void> {
    while (
      this.activeJobPromise !== null ||
      this.pendingTransitionPromise !== null ||
      this.pendingDeletePromise !== null
    ) {
      const candidates: readonly (Promise<unknown> | null)[] = [
        this.activeJobPromise,
        this.pendingTransitionPromise,
        this.pendingDeletePromise,
      ];
      const pending = candidates.filter(
        (p): p is Promise<unknown> => p !== null,
      );
      await Promise.allSettled(pending);
    }
  }

  async clearLocalStateForAccountChange(): Promise<void> {
    this.accountEpoch += 1;
    this.clearScheduledTimer();
    this.hasPendingAutoUpload = false;
    this.pendingRescheduleAfterJob = false;
    this.lastKnownIncludeSecretWings = null;
    const hadRestorePause =
      this.pendingRestoreState !== null || this.holdingCoverRestorePause;
    this.pendingRestoreState = null;

    if (this.activeJobKind !== "deleting") {
      this.activeJobAbortController?.abort();
    }
    await this.waitForIdle();

    await this.deps.coverBackupMetaRepo.clearAllForAccountChange();
    await this.deps.cloudBackupSettingsRepo.clearLastCoverBackupSuccess();

    if (hadRestorePause) {
      this.releaseCoverRestorePause();
    }

    if (!this.disposed) {
      this.updateSnapshot({
        phase: this.pauseReasons.size > 0 ? "paused" : "idle",
        mode: null,
        processedCount: 0,
        totalCount: 0,
        syncedCoverCount: 0,
        syncedTotalBytes: 0,
        lastSuccessAt: null,
        pendingRestore: false,
        errorCode: null,
        errorMessage: null,
      });
    }
  }

  async resetForTest(): Promise<void> {
    this.disposed = true;
    this.clearScheduledTimer();
    this.hasPendingAutoUpload = false;
    this.pendingRescheduleAfterJob = false;
    this.mutationSeq = 0;
    this.lastMutationAt = 0;
    this.accountEpoch = 0;
    this.lastKnownIncludeSecretWings = null;
    this.pendingRestoreState = null;
    this.viewportByScreen.clear();
    this.activeJobAbortController?.abort();
    await this.waitForIdle();
    this.releaseCoverRestorePause();
    this.pauseReasons.clear();
    this.activeJobKind = null;
    this.activeJobAbortController = null;
    this.activeJobPromise = null;
    this.pendingTransitionPromise = null;
    this.pendingDeletePromise = null;
    this.disposed = false;
    this.snapshot = cloneSnapshot(INITIAL_COVER_BACKUP_SNAPSHOT);
    this.emitSnapshot();
  }

  dispose(): void {
    this.disposed = true;
    this.clearScheduledTimer();
    this.hasPendingAutoUpload = false;
    this.pendingRescheduleAfterJob = false;
    this.activeJobAbortController?.abort();
    this.releaseCoverRestorePause();
    this.listeners.clear();
  }

  private acquireCoverRestorePause(): void {
    if (!this.holdingCoverRestorePause) {
      this.holdingCoverRestorePause = true;
      this.deps.coverExtractionScheduler.pause("cover-restore");
    }
  }

  private releaseCoverRestorePause(): void {
    if (this.holdingCoverRestorePause) {
      this.holdingCoverRestorePause = false;
      this.deps.coverExtractionScheduler.resume("cover-restore");
    }
  }

  private async safeSyncCoverExtractionQueue(): Promise<void> {
    try {
      await this.deps.coverExtractionScheduler.syncQueue();
    } catch {
      this.logger.warn(
        "backup",
        "Post-cover-restore queue sync failed",
        "reason=cover-sync-queue",
      );
    }
  }

  private getActiveViewportIds(): Set<string> {
    const merged = new Set<string>();
    for (const ids of this.viewportByScreen.values()) {
      for (const id of ids) {
        merged.add(id);
      }
    }
    return merged;
  }

  private clearScheduledTimer(): void {
    if (this.scheduledTimer !== null) {
      clearTimeout(this.scheduledTimer);
      this.scheduledTimer = null;
    }
  }

  private scheduleUploadTimer(delayMs: number): void {
    this.clearScheduledTimer();
    this.scheduledTimer = setTimeout(() => {
      this.scheduledTimer = null;
      if (
        this.disposed ||
        this.pauseReasons.size > 0 ||
        this.pendingRestoreState !== null ||
        !this.hasPendingAutoUpload
      ) {
        return;
      }
      if (this.activeJobPromise !== null) {
        this.pendingRescheduleAfterJob = true;
        return;
      }
      this.startUploadJob("auto");
    }, delayMs);
  }

  private updateSnapshot(patch: Partial<CoverBackupProgressSnapshot>): void {
    this.snapshot = cloneSnapshot({ ...this.snapshot, ...patch });
    this.emitSnapshot();
  }

  private emitSnapshot(): void {
    const current = cloneSnapshot(this.snapshot);
    for (const listener of [...this.listeners]) {
      listener(current);
    }
  }

  private isJobStale(
    jobId: number,
    signal: AbortSignal,
    capturedAccountEpoch: number,
  ): boolean {
    return (
      this.disposed ||
      signal.aborted ||
      this.activeJobId !== jobId ||
      this.accountEpoch !== capturedAccountEpoch
    );
  }

  private isExtractionActive(): boolean {
    const extraction = this.deps.coverExtractionScheduler.getSnapshot();
    return (
      (extraction.phase === "running" || extraction.phase === "backoff") &&
      extraction.pendingCount > 0
    );
  }

  private finalizeJob(jobId: number, trailingDelayMs: number | null): void {
    if (this.activeJobId !== jobId) {
      return;
    }
    this.activeJobPromise = null;
    this.activeJobKind = null;
    this.activeJobAbortController = null;
    if (
      !this.disposed &&
      this.pauseReasons.size === 0 &&
      this.pendingRestoreState === null &&
      this.hasPendingAutoUpload &&
      this.scheduledTimer === null &&
      (trailingDelayMs !== null || this.pendingRescheduleAfterJob)
    ) {
      this.pendingRescheduleAfterJob = false;
      this.scheduleUploadTimer(trailingDelayMs ?? this.batchCoalesceMs);
    }
  }

  private async launchManualUploadWithPreemption(): Promise<void> {
    if (this.activeJobKind === "uploading" && this.activeJobPromise !== null) {
      const prev = this.activeJobPromise;
      this.activeJobAbortController?.abort();
      await prev.catch(() => undefined);
    }
    if (this.disposed || this.pauseReasons.has("storage-maintenance")) {
      return;
    }
    this.startUploadJob("manual");
  }

  private async launchManualRestoreWithPreemption(): Promise<void> {
    if (this.activeJobKind === "uploading" && this.activeJobPromise !== null) {
      const prev = this.activeJobPromise;
      this.activeJobAbortController?.abort();
      await prev.catch(() => undefined);
    }
    if (this.disposed || this.pauseReasons.has("storage-maintenance")) {
      return;
    }
    const settings = await this.deps.cloudBackupSettingsRepo.getSettings();
    if (this.disposed || this.pauseReasons.has("storage-maintenance")) {
      return;
    }
    const saved = await this.deps.coverBackupMetaRepo.savePendingCoverRestore({
      includeSecretBucket: settings.includeSecretWings,
      requestedAt: this.now(),
      source: "manual",
    });
    if (this.disposed || this.pauseReasons.has("storage-maintenance")) {
      return;
    }
    this.pendingRestoreState = saved;
    this.startRestoreJob("manual", saved);
  }

  private startUploadJob(mode: JobMode): void {
    const jobId = ++this.activeJobId;
    const controller = new AbortController();
    this.activeJobKind = "uploading";
    this.activeJobAbortController = controller;
    let trailingDelayMs: number | null = null;
    const jobPromise = this.runUploadJob(
      jobId,
      mode,
      controller.signal,
      (delayMs) => {
        trailingDelayMs = delayMs;
      },
    ).finally(() => {
      this.finalizeJob(jobId, trailingDelayMs);
    });
    this.activeJobPromise = jobPromise;
  }

  private startRestoreJob(
    mode: JobMode,
    state: PendingCoverRestoreState,
  ): void {
    const jobId = ++this.activeJobId;
    const controller = new AbortController();
    this.activeJobKind = "restoring";
    this.activeJobAbortController = controller;
    this.acquireCoverRestorePause();
    const jobPromise = this.runRestoreJob(
      jobId,
      mode,
      state,
      controller.signal,
    ).finally(() => {
      this.finalizeJob(jobId, null);
    });
    this.activeJobPromise = jobPromise;
  }

  private async executeDeleteAllCloudCovers(options: {
    readonly disableAutoUpload: boolean;
  }): Promise<{ readonly deletedFiles: number }> {
    const startedAt = this.now();
    this.clearScheduledTimer();
    this.hasPendingAutoUpload = false;
    this.pendingRescheduleAfterJob = false;

    if (
      this.activeJobPromise !== null &&
      (this.activeJobKind === "uploading" || this.activeJobKind === "restoring")
    ) {
      const prev = this.activeJobPromise;
      this.activeJobAbortController?.abort();
      await prev.catch(() => undefined);
    }

    const jobId = ++this.activeJobId;
    const controller = new AbortController();
    this.activeJobKind = "deleting";
    this.activeJobAbortController = controller;

    let deletedFiles = 0;
    const jobPromise = (async () => {
      this.pendingRestoreState = null;
      await this.deps.coverBackupMetaRepo.clearPendingCoverRestore();
      this.releaseCoverRestorePause();

      this.updateSnapshot({
        phase: "deleting",
        mode: "manual",
        processedCount: 0,
        totalCount: 0,
        pendingRestore: false,
        errorCode: null,
        errorMessage: null,
      });

      try {
        if (options.disableAutoUpload) {
          await this.deps.cloudBackupSettingsRepo.setCoverBackupEnabled(false);
        }

        const allFiles = await this.deps.driveAppDataClient.listCoverFiles(
          {},
          controller.signal,
        );
        const ordered = [
          ...allFiles.filter((file) => file.type === "cover-manifest"),
          ...allFiles.filter((file) => file.type === "cover-pack"),
        ];
        this.updateSnapshot({ totalCount: ordered.length, processedCount: 0 });

        for (const file of ordered) {
          await this.deps.driveAppDataClient.deleteCoverFile(
            file.fileId,
            controller.signal,
          );
          deletedFiles += 1;
          this.updateSnapshot({ processedCount: deletedFiles });
        }

        await this.deps.coverBackupMetaRepo.clearLocalManifestCache();
        await this.deps.cloudBackupSettingsRepo.clearLastCoverBackupSuccess();

        const durationMs = Math.max(0, this.now() - startedAt);
        this.logger.info(
          "backup",
          "Cloud cover data deleted",
          `deletedFiles=${deletedFiles} durationMs=${durationMs}`,
        );
        if (!this.disposed) {
          this.updateSnapshot({
            phase: this.pauseReasons.size > 0 ? "paused" : "idle",
            mode: null,
            processedCount: 0,
            totalCount: 0,
            syncedCoverCount: 0,
            syncedTotalBytes: 0,
            lastSuccessAt: null,
            pendingRestore: false,
            errorCode: null,
            errorMessage: null,
          });
        }
      } catch (error) {
        if (deletedFiles > 0) {
          await this.deps.coverBackupMetaRepo
            .clearLocalManifestCache()
            .catch(() => undefined);
        }
        const errorCode = toBackupErrorCode(error);
        this.logger.error(
          "backup",
          "Cloud cover deletion failed",
          `errorCode=${errorCode}`,
        );
        if (!this.disposed) {
          this.updateSnapshot({
            phase: "error",
            mode: null,
            errorCode,
            errorMessage: getCloudBackupErrorMessage(errorCode),
          });
        }
        throw error;
      }
    })().finally(() => {
      this.finalizeJob(jobId, null);
    });

    this.activeJobPromise = jobPromise;
    await jobPromise;
    return { deletedFiles };
  }

  private async runRestoreJob(
    jobId: number,
    mode: JobMode,
    _initialState: PendingCoverRestoreState,
    signal: AbortSignal,
  ): Promise<void> {
    const startedAt = this.now();
    const capturedAccountEpoch = this.accountEpoch;
    void _initialState;

    try {
      const persistedPending =
        await this.deps.coverBackupMetaRepo.getPendingCoverRestore();
      if (this.isJobStale(jobId, signal, capturedAccountEpoch)) {
        return;
      }
      if (persistedPending === null) {
        this.pendingRestoreState = null;
        this.updateSnapshot({
          phase: this.pauseReasons.size > 0 ? "paused" : "idle",
          mode: null,
          pendingRestore: false,
          processedCount: 0,
          totalCount: 0,
        });
        return;
      }
      this.pendingRestoreState = persistedPending;

      if (!isStorageRestorable(this.deps.getStorageHealth())) {
        if (mode === "manual") {
          this.logger.warn(
            "backup",
            "Manual cover restore skipped",
            "mode=manual reason=STORAGE_UNHEALTHY",
          );
          this.updateSnapshot({
            phase: "error",
            mode: null,
            errorCode: "STORAGE_UNHEALTHY",
            errorMessage: getCloudBackupErrorMessage("STORAGE_UNHEALTHY"),
          });
        } else {
          this.logger.info(
            "backup",
            "Auto cover restore skipped",
            "mode=auto reason=STORAGE_UNHEALTHY",
          );
        }
        return;
      }

      this.updateSnapshot({
        phase: "restoring",
        mode,
        processedCount: 0,
        totalCount: 0,
        pendingRestore: true,
        errorCode: null,
        errorMessage: null,
      });

      const scanned = await this.scanLocalLibrary();
      if (this.isJobStale(jobId, signal, capturedAccountEpoch)) {
        return;
      }

      const targetBuckets: readonly CoverBackupBucket[] =
        persistedPending.includeSecretBucket ? ["b0", "b1"] : ["b0"];
      const accountKey = this.getAccountKey();
      const remainingTasks: RestorePackTask[] = [];
      let totalTargetCovers = 0;

      for (const bucket of targetBuckets) {
        const pendingByCoverKey = scanned.buckets[bucket].pendingByCoverKey;
        if (pendingByCoverKey.size === 0) {
          continue;
        }
        const manifests = (
          await this.deps.driveAppDataClient.listCoverFiles(
            { type: "cover-manifest", bucket },
            signal,
          )
        )
          .filter(
            (file): file is CloudCoverManifestFileMetadata =>
              file.type === "cover-manifest",
          )
          .sort(compareManifestFilesDesc);
        if (this.isJobStale(jobId, signal, capturedAccountEpoch)) {
          return;
        }
        if (manifests.length === 0) {
          continue;
        }

        let resolvedManifest: CoverManifestPayloadV1 | null = null;
        for (const candidate of manifests) {
          try {
            const bytes = await this.deps.driveAppDataClient.downloadCoverFile(
              candidate.fileId,
              { maxBytes: BACKUP_MAX_COMPRESSED_BYTES },
              signal,
            );
            if (this.isJobStale(jobId, signal, capturedAccountEpoch)) {
              return;
            }
            const parsed = await decompressAndParseCoverManifest(bytes);
            if (parsed.bucket !== bucket) {
              throw new CloudBackupError(
                "PAYLOAD_INVALID",
                getCloudBackupErrorMessage("PAYLOAD_INVALID"),
              );
            }
            resolvedManifest = parsed;
            await this.deps.coverBackupMetaRepo.setBucketManifestCache(
              accountKey,
              bucket,
              {
                manifestFileId: candidate.fileId,
                updatedAt: parsed.updatedAt,
                packs: parsed.packs,
                entries: parsed.entries,
              },
            );
            break;
          } catch (error) {
            if (isAbortError(error) || signal.aborted) {
              throw error;
            }
            if (
              error instanceof CloudBackupError &&
              (error.code === "NOT_FOUND" ||
                error.code === "PAYLOAD_INVALID" ||
                error.code === "UNSUPPORTED_SCHEMA")
            ) {
              this.logger.warn(
                "backup",
                "Skipped unreadable cover manifest during restore",
                `reason=${error.code}`,
              );
              continue;
            }
            throw error;
          }
        }

        if (resolvedManifest === null) {
          continue;
        }

        const matchedByPackId = new Map<
          string,
          Map<string, LightweightVolumeMeta>
        >();
        for (const entry of resolvedManifest.entries) {
          const pendingVol = pendingByCoverKey.get(entry.coverKey);
          if (pendingVol === undefined) {
            continue;
          }
          let targets = matchedByPackId.get(entry.packId);
          if (targets === undefined) {
            targets = new Map<string, LightweightVolumeMeta>();
            matchedByPackId.set(entry.packId, targets);
          }
          targets.set(entry.coverKey, pendingVol);
        }

        for (const pack of resolvedManifest.packs) {
          const targets = matchedByPackId.get(pack.packId);
          if (targets === undefined || targets.size === 0) {
            continue;
          }
          const targetVolumeIds = [...targets.values()].map((v) => v.id);
          totalTargetCovers += targetVolumeIds.length;
          remainingTasks.push({
            pack,
            targetsByCoverKey: targets,
            targetVolumeIds,
          });
        }
      }

      this.updateSnapshot({ totalCount: totalTargetCovers, processedCount: 0 });

      let restoredPacks = 0;
      let restoredCovers = 0;
      let skippedCovers = 0;
      let processedCount = 0;

      while (remainingTasks.length > 0) {
        if (this.isJobStale(jobId, signal, capturedAccountEpoch)) {
          return;
        }
        const nextIndex = pickNextRestorePackIndex(
          remainingTasks,
          this.getActiveViewportIds(),
        );
        const task = remainingTasks.splice(nextIndex, 1)[0]!;

        let packBytes: Uint8Array;
        try {
          packBytes = await this.deps.driveAppDataClient.downloadCoverFile(
            task.pack.fileId,
            { maxBytes: COVER_PACK_HARD_MAX_BYTES },
            signal,
          );
        } catch (error) {
          if (isAbortError(error) || signal.aborted) {
            throw error;
          }
          if (
            error instanceof CloudBackupError &&
            (error.code === "NOT_FOUND" ||
              error.code === "PAYLOAD_INVALID" ||
              error.code === "UNSUPPORTED_SCHEMA")
          ) {
            skippedCovers += task.targetVolumeIds.length;
            processedCount += task.targetVolumeIds.length;
            this.logger.warn(
              "backup",
              "Skipped unavailable cover pack during restore",
              `reason=${error.code}`,
            );
            this.updateSnapshot({ processedCount });
            continue;
          }
          throw error;
        }
        if (this.isJobStale(jobId, signal, capturedAccountEpoch)) {
          return;
        }

        let extracted: ExtractCoverPackResult;
        try {
          extracted = await extractVerifiedCoverPackEntries(packBytes, {
            logger: this.logger,
          });
        } catch (error) {
          if (
            error instanceof CloudBackupError &&
            (error.code === "PAYLOAD_INVALID" ||
              error.code === "UNSUPPORTED_SCHEMA")
          ) {
            skippedCovers += task.targetVolumeIds.length;
            processedCount += task.targetVolumeIds.length;
            this.logger.warn(
              "backup",
              "Skipped corrupt cover pack during restore",
              `reason=${error.code}`,
            );
            this.updateSnapshot({ processedCount });
            continue;
          }
          throw error;
        }
        if (this.isJobStale(jobId, signal, capturedAccountEpoch)) {
          return;
        }

        const batchEntries: RestoredCoverBatchEntry[] = [];
        const appliedAt = this.now();
        for (const item of extracted.entries) {
          const target = task.targetsByCoverKey.get(item.coverKey);
          if (target === undefined) {
            continue;
          }
          batchEntries.push({
            volumeId: target.id,
            expectedDriveFileId: target.driveFileId,
            expectedMd5Checksum: target.md5Checksum,
            expectedFileSize: target.fileSize,
            expectedCoverCropMode: target.coverCropMode,
            expectedCoverPageIndex: target.coverPageIndex,
            coverBlob: new Blob([new Uint8Array(item.bytes)], {
              type: "image/webp",
            }),
            coverUpdatedAt: appliedAt,
          });
        }

        if (batchEntries.length > 0) {
          const appliedEvents =
            await this.deps.volumesRepo.applyRestoredCoversBatch(batchEntries);
          if (appliedEvents.length > 0 && !this.disposed) {
            this.deps.coverExtractionScheduler.notifyVolumesRestored(
              appliedEvents,
            );
          }
          restoredCovers += appliedEvents.length;
        }

        restoredPacks += 1;
        skippedCovers += extracted.skippedCorruptCount;
        processedCount = Math.min(
          totalTargetCovers,
          processedCount + task.targetVolumeIds.length,
        );
        if (!this.isJobStale(jobId, signal, capturedAccountEpoch)) {
          this.updateSnapshot({ processedCount });
        }
      }

      if (this.isJobStale(jobId, signal, capturedAccountEpoch)) {
        return;
      }

      await this.deps.coverBackupMetaRepo.clearPendingCoverRestore();
      this.pendingRestoreState = null;
      await this.safeSyncCoverExtractionQueue();

      const durationMs = Math.max(0, this.now() - startedAt);
      this.logger.info(
        "backup",
        "Cover restore completed",
        `mode=${mode} restoredPacks=${restoredPacks} restoredCovers=${restoredCovers} skippedCovers=${skippedCovers} durationMs=${durationMs}`,
      );
      this.updateSnapshot({
        phase: this.pauseReasons.size > 0 ? "paused" : "idle",
        mode: null,
        processedCount: totalTargetCovers,
        totalCount: totalTargetCovers,
        pendingRestore: false,
        errorCode: null,
        errorMessage: null,
      });
    } catch (error) {
      if (isAbortError(error) || signal.aborted) {
        if (
          !this.disposed &&
          this.activeJobId === jobId &&
          this.accountEpoch === capturedAccountEpoch
        ) {
          this.updateSnapshot({
            phase: this.pauseReasons.size > 0 ? "paused" : "idle",
            mode: null,
            pendingRestore: this.pendingRestoreState !== null,
          });
        }
        return;
      }
      const errorCode = toBackupErrorCode(error);
      if (mode === "manual") {
        this.logger.error(
          "backup",
          "Manual cover restore failed",
          `mode=manual errorCode=${errorCode}`,
        );
        if (!this.disposed && this.activeJobId === jobId) {
          this.updateSnapshot({
            phase: "error",
            mode: null,
            errorCode,
            errorMessage: getCloudBackupErrorMessage(errorCode),
            pendingRestore: this.pendingRestoreState !== null,
          });
        }
      } else {
        this.logger.warn(
          "backup",
          "Auto cover restore failed",
          `mode=auto errorCode=${errorCode}`,
        );
        if (!this.disposed && this.activeJobId === jobId) {
          this.updateSnapshot({
            phase: this.pauseReasons.size > 0 ? "paused" : "idle",
            mode: null,
            pendingRestore: this.pendingRestoreState !== null,
          });
        }
      }
    } finally {
      this.releaseCoverRestorePause();
    }
  }

  private async scanLocalLibrary(): Promise<ScannedLibraryData> {
    const [activeRoots, activeSeries] = await Promise.all([
      this.deps.driveSyncRootsRepo.listActive(),
      this.deps.seriesRepo.listActive(),
    ]);
    const bucketByEnabledRootId = new Map<string, CoverBackupBucket>();
    for (const root of activeRoots) {
      if (root.enabled === 1) {
        bucketByEnabledRootId.set(
          root.folderId,
          root.isSecret === 1 ? "b1" : "b0",
        );
      }
    }

    const volumesByBucket: Record<CoverBackupBucket, LightweightVolumeMeta[]> =
      {
        b0: [],
        b1: [],
      };
    await this.deps.database.volumes.each((record) => {
      if (!isValidVolumeRecord(record) || record.isTrashed !== 0) {
        return;
      }
      const bucket = bucketByEnabledRootId.get(record.rootFolderId);
      if (bucket === undefined) {
        return;
      }
      volumesByBucket[bucket].push({
        id: record.id,
        seriesId: record.seriesId,
        rootFolderId: record.rootFolderId,
        bucket,
        driveFileId: record.driveFileId,
        md5Checksum: record.md5Checksum,
        fileSize: record.fileSize,
        coverCropMode: record.coverCropMode,
        coverPageIndex: record.coverPageIndex,
        coverStatus: record.coverStatus,
        byteSize: record.coverBlob !== null ? record.coverBlob.size : 0,
        volumeNumber: record.volumeNumber,
        volumeLabel: record.volumeLabel,
        rawFileName: record.rawFileName,
        addedAt: record.addedAt,
        coverKey: buildCoverKey(record),
      });
    });

    return {
      activeRootCount: activeRoots.length,
      activeSeriesCount: activeSeries.length,
      buckets: {
        b0: buildBucketScanData(activeSeries, volumesByBucket.b0),
        b1: buildBucketScanData(activeSeries, volumesByBucket.b1),
      },
    };
  }

  private async readLocalCoverBytesByIds(
    candidates: readonly LightweightVolumeMeta[],
    jobId: number,
    signal: AbortSignal,
    capturedAccountEpoch: number,
  ): Promise<CoverPackInputEntry[]> {
    const records = await this.deps.database.volumes.bulkGet(
      candidates.map((c) => c.id),
    );
    if (this.isJobStale(jobId, signal, capturedAccountEpoch)) {
      throw new DOMException("Aborted", "AbortError");
    }

    const entries: CoverPackInputEntry[] = [];
    for (let i = 0; i < candidates.length; i += 1) {
      const candidate = candidates[i]!;
      const record = records[i];
      if (
        record === undefined ||
        !isValidVolumeRecord(record) ||
        record.isTrashed !== 0 ||
        record.coverStatus !== "ready" ||
        record.coverBlob === null ||
        buildCoverKey(record) !== candidate.coverKey
      ) {
        continue;
      }
      const bytes = new Uint8Array(await record.coverBlob.arrayBuffer());
      if (this.isJobStale(jobId, signal, capturedAccountEpoch)) {
        throw new DOMException("Aborted", "AbortError");
      }
      if (
        bytes.byteLength === 0 ||
        bytes.byteLength > COVER_PACK_MAX_SINGLE_ENTRY_BYTES
      ) {
        this.logger.warn(
          "backup",
          "Skipped invalid cover entry while packing",
          "reason=entry-size-out-of-bounds",
        );
        continue;
      }
      entries.push({ coverKey: candidate.coverKey, bytes });
    }
    return entries;
  }

  private async deleteFilesBestEffort(
    fileIds: readonly string[],
    signal: AbortSignal,
  ): Promise<number> {
    let deleted = 0;
    for (const fileId of fileIds) {
      try {
        await this.deps.driveAppDataClient.deleteCoverFile(fileId, signal);
        deleted += 1;
      } catch (error) {
        if (isAbortError(error) || signal.aborted) {
          throw error;
        }
        this.logger.warn(
          "backup",
          "Failed to delete obsolete cover file",
          `errorCode=${toBackupErrorCode(error)}`,
        );
      }
    }
    return deleted;
  }

  private async commitBucketManifest(params: {
    readonly jobId: number;
    readonly capturedAccountEpoch: number;
    readonly accountKey: string | null;
    readonly bucket: CoverBackupBucket;
    readonly state: BucketManifestState;
    readonly nextPacks: readonly CoverManifestPackRecord[];
    readonly nextEntries: readonly CoverManifestEntryRecord[];
    readonly staleManifestFileIds: readonly string[];
    readonly signal: AbortSignal;
  }): Promise<CoverBackupLocalManifestCache | null> {
    const updatedAt = this.now();
    const manifestPayload: CoverManifestPayloadV1 = {
      format: COVER_MANIFEST_FORMAT_ID,
      schemaVersion: COVER_MANIFEST_SCHEMA_VERSION,
      bucket: params.bucket,
      updatedAt,
      packs: params.nextPacks,
      entries: params.nextEntries,
    };
    const encoded = await encodeCoverManifest(manifestPayload, {
      idSeed: this.idGenerator(),
    });
    if (
      this.isJobStale(params.jobId, params.signal, params.capturedAccountEpoch)
    ) {
      throw new DOMException("Aborted", "AbortError");
    }

    const uploadedManifest = await this.deps.driveAppDataClient.uploadCoverFile(
      {
        type: "cover-manifest",
        fileName: encoded.fileName,
        bytes: encoded.gzipBytes,
        schemaVersion: COVER_MANIFEST_SCHEMA_VERSION,
        bucket: params.bucket,
        updatedAt,
        entryCount: encoded.entryCount,
        packCount: encoded.packCount,
        totalPackBytes: encoded.totalPackBytes,
        contentHash: encoded.contentHash,
      },
      params.signal,
    );
    if (
      this.isJobStale(params.jobId, params.signal, params.capturedAccountEpoch)
    ) {
      throw new DOMException("Aborted", "AbortError");
    }

    const prevManifestFileId = params.state.manifestFileId;
    params.state.manifestFileId = uploadedManifest.fileId;
    params.state.manifest = encoded.manifest;

    const updatedCache =
      await this.deps.coverBackupMetaRepo.setBucketManifestCache(
        params.accountKey,
        params.bucket,
        {
          manifestFileId: uploadedManifest.fileId,
          updatedAt,
          packs: encoded.manifest.packs,
          entries: encoded.manifest.entries,
        },
      );
    const totals = computeSyncedTotals(updatedCache);
    await this.deps.cloudBackupSettingsRepo.recordCoverBackupSuccess({
      lastCoverBackupAt: updatedAt,
      lastCoverBackupCount: totals.coverCount,
      lastCoverBackupBytes: totals.totalBytes,
    });
    if (
      this.isJobStale(params.jobId, params.signal, params.capturedAccountEpoch)
    ) {
      throw new DOMException("Aborted", "AbortError");
    }

    this.updateSnapshot({
      syncedCoverCount: totals.coverCount,
      syncedTotalBytes: totals.totalBytes,
      lastSuccessAt: updatedAt,
    });

    const toDeleteManifestIds = new Set<string>(params.staleManifestFileIds);
    if (
      prevManifestFileId !== null &&
      prevManifestFileId !== uploadedManifest.fileId
    ) {
      toDeleteManifestIds.add(prevManifestFileId);
    }
    if (toDeleteManifestIds.size > 0) {
      await this.deleteFilesBestEffort([...toDeleteManifestIds], params.signal);
    }
    return updatedCache;
  }

  private async hydrateRemoteBucketState(params: {
    readonly jobId: number;
    readonly capturedAccountEpoch: number;
    readonly accountKey: string | null;
    readonly bucket: CoverBackupBucket;
    readonly cachedBucket: LocalCoverBucketManifestCache | undefined;
    readonly signal: AbortSignal;
  }): Promise<{
    readonly state: BucketManifestState;
    readonly remotePacks: readonly CloudCoverPackFileMetadata[];
    readonly staleManifestFileIds: string[];
  }> {
    const listed = await this.deps.driveAppDataClient.listCoverFiles(
      { bucket: params.bucket },
      params.signal,
    );
    if (
      this.isJobStale(params.jobId, params.signal, params.capturedAccountEpoch)
    ) {
      throw new DOMException("Aborted", "AbortError");
    }

    const remoteManifests = listed
      .filter(
        (file): file is CloudCoverManifestFileMetadata =>
          file.type === "cover-manifest",
      )
      .sort(compareManifestFilesDesc);
    const remotePacks = listed.filter(
      (file): file is CloudCoverPackFileMetadata => file.type === "cover-pack",
    );

    if (remoteManifests.length === 0) {
      return {
        state: { manifestFileId: null, manifest: null },
        remotePacks,
        staleManifestFileIds: [],
      };
    }

    const latestMeta = remoteManifests[0]!;
    if (
      params.cachedBucket !== undefined &&
      params.cachedBucket.manifestFileId === latestMeta.fileId
    ) {
      return {
        state: {
          manifestFileId: params.cachedBucket.manifestFileId,
          manifest: toManifestPayload(params.bucket, params.cachedBucket),
        },
        remotePacks,
        staleManifestFileIds: remoteManifests.slice(1).map((m) => m.fileId),
      };
    }

    for (const candidate of remoteManifests) {
      try {
        const bytes = await this.deps.driveAppDataClient.downloadCoverFile(
          candidate.fileId,
          { maxBytes: BACKUP_MAX_COMPRESSED_BYTES },
          params.signal,
        );
        if (
          this.isJobStale(
            params.jobId,
            params.signal,
            params.capturedAccountEpoch,
          )
        ) {
          throw new DOMException("Aborted", "AbortError");
        }
        const parsed = await decompressAndParseCoverManifest(bytes);
        if (parsed.bucket !== params.bucket) {
          throw new CloudBackupError(
            "PAYLOAD_INVALID",
            getCloudBackupErrorMessage("PAYLOAD_INVALID"),
          );
        }
        await this.deps.coverBackupMetaRepo.setBucketManifestCache(
          params.accountKey,
          params.bucket,
          {
            manifestFileId: candidate.fileId,
            updatedAt: parsed.updatedAt,
            packs: parsed.packs,
            entries: parsed.entries,
          },
        );
        const staleIds = remoteManifests
          .filter((m) => m.fileId !== candidate.fileId)
          .map((m) => m.fileId);
        return {
          state: { manifestFileId: candidate.fileId, manifest: parsed },
          remotePacks,
          staleManifestFileIds: staleIds,
        };
      } catch (error) {
        if (isAbortError(error) || params.signal.aborted) {
          throw error;
        }
        if (
          error instanceof CloudBackupError &&
          (error.code === "NOT_FOUND" || error.code === "PAYLOAD_INVALID")
        ) {
          this.logger.warn(
            "backup",
            "Skipped unreadable cover manifest",
            `reason=${error.code}`,
          );
          continue;
        }
        throw error;
      }
    }

    return {
      state: { manifestFileId: null, manifest: null },
      remotePacks,
      staleManifestFileIds: remoteManifests.map((m) => m.fileId),
    };
  }

  private async purgeSecretBucket(params: {
    readonly jobId: number;
    readonly capturedAccountEpoch: number;
    readonly accountKey: string | null;
    readonly signal: AbortSignal;
  }): Promise<number> {
    const listed = await this.deps.driveAppDataClient.listCoverFiles(
      { bucket: "b1" },
      params.signal,
    );
    if (
      this.isJobStale(params.jobId, params.signal, params.capturedAccountEpoch)
    ) {
      throw new DOMException("Aborted", "AbortError");
    }

    const ordered = [
      ...listed.filter((f) => f.type === "cover-manifest"),
      ...listed.filter((f) => f.type === "cover-pack"),
    ];
    let deletedCount = 0;
    for (const file of ordered) {
      await this.deps.driveAppDataClient.deleteCoverFile(
        file.fileId,
        params.signal,
      );
      if (
        this.isJobStale(
          params.jobId,
          params.signal,
          params.capturedAccountEpoch,
        )
      ) {
        throw new DOMException("Aborted", "AbortError");
      }
      deletedCount += 1;
    }

    const updatedCache =
      await this.deps.coverBackupMetaRepo.setBucketManifestCache(
        params.accountKey,
        "b1",
        null,
      );
    const totals = computeSyncedTotals(updatedCache);
    if (updatedCache === null) {
      await this.deps.cloudBackupSettingsRepo.clearLastCoverBackupSuccess();
      this.updateSnapshot({
        syncedCoverCount: 0,
        syncedTotalBytes: 0,
        lastSuccessAt: null,
      });
    } else {
      const updatedAt = this.now();
      await this.deps.cloudBackupSettingsRepo.recordCoverBackupSuccess({
        lastCoverBackupAt: updatedAt,
        lastCoverBackupCount: totals.coverCount,
        lastCoverBackupBytes: totals.totalBytes,
      });
      this.updateSnapshot({
        syncedCoverCount: totals.coverCount,
        syncedTotalBytes: totals.totalBytes,
        lastSuccessAt: updatedAt,
      });
    }

    if (deletedCount > 0) {
      this.logger.info(
        "backup",
        "Cover backup cleanup completed",
        `deletedPacks=${deletedCount}`,
      );
    }
    return deletedCount;
  }

  private async collectCompactionEntries(params: {
    readonly jobId: number;
    readonly capturedAccountEpoch: number;
    readonly task: CoverPackCompactionTask;
    readonly readyByCoverKey: ReadonlyMap<string, LightweightVolumeMeta>;
    readonly signal: AbortSignal;
  }): Promise<CoverPackInputEntry[] | null> {
    const resolvedByKey = new Map<string, Uint8Array>();
    const expectedByKey = new Map<string, CoverManifestEntryRecord>();
    const localCandidates: LightweightVolumeMeta[] = [];

    for (const entry of params.task.liveEntries) {
      expectedByKey.set(entry.coverKey, entry);
      const localVol = params.readyByCoverKey.get(entry.coverKey);
      if (localVol !== undefined) {
        localCandidates.push(localVol);
      }
    }

    if (localCandidates.length > 0) {
      const localEntries = await this.readLocalCoverBytesByIds(
        localCandidates,
        params.jobId,
        params.signal,
        params.capturedAccountEpoch,
      );
      for (const localEntry of localEntries) {
        const expected = expectedByKey.get(localEntry.coverKey)!;
        const actualHash = await computeSha256Hex(localEntry.bytes);
        if (actualHash === expected.sha256) {
          resolvedByKey.set(localEntry.coverKey, localEntry.bytes);
        }
      }
    }

    const neededPackIds = new Set<string>();
    for (const entry of params.task.liveEntries) {
      if (!resolvedByKey.has(entry.coverKey)) {
        neededPackIds.add(entry.packId);
      }
    }

    for (const sourcePack of params.task.sourcePacks) {
      if (!neededPackIds.has(sourcePack.packId)) {
        continue;
      }
      try {
        const packBytes = await this.deps.driveAppDataClient.downloadCoverFile(
          sourcePack.fileId,
          { maxBytes: COVER_PACK_HARD_MAX_BYTES },
          params.signal,
        );
        if (
          this.isJobStale(
            params.jobId,
            params.signal,
            params.capturedAccountEpoch,
          )
        ) {
          throw new DOMException("Aborted", "AbortError");
        }
        const extracted = await extractVerifiedCoverPackEntries(packBytes, {
          logger: this.logger,
        });
        for (const item of extracted.entries) {
          const expected = expectedByKey.get(item.coverKey);
          if (
            expected !== undefined &&
            !resolvedByKey.has(item.coverKey) &&
            item.sha256 === expected.sha256
          ) {
            resolvedByKey.set(item.coverKey, new Uint8Array(item.bytes));
          }
        }
      } catch (error) {
        if (isAbortError(error) || params.signal.aborted) {
          throw error;
        }
        if (
          error instanceof CloudBackupError &&
          (error.code === "NOT_FOUND" ||
            error.code === "PAYLOAD_INVALID" ||
            error.code === "UNSUPPORTED_SCHEMA")
        ) {
          this.logger.warn(
            "backup",
            "Compaction source pack unreadable",
            `reason=${error.code}`,
          );
          return null;
        }
        throw error;
      }
    }

    const orderedEntries: CoverPackInputEntry[] = [];
    for (const entry of params.task.liveEntries) {
      const bytes = resolvedByKey.get(entry.coverKey);
      if (bytes === undefined) {
        this.logger.warn(
          "backup",
          "Compaction live entry missing from source pack",
          "reason=compaction-entry-missing",
        );
        return null;
      }
      orderedEntries.push({ coverKey: entry.coverKey, bytes });
    }
    return orderedEntries;
  }

  private async runBucketGc(params: {
    readonly jobId: number;
    readonly capturedAccountEpoch: number;
    readonly accountKey: string | null;
    readonly bucket: CoverBackupBucket;
    readonly state: BucketManifestState;
    readonly scanBucket: ScannedBucketData;
    readonly remotePacks: readonly CloudCoverPackFileMetadata[] | undefined;
    readonly staleManifestFileIds: string[];
    readonly signal: AbortSignal;
  }): Promise<{
    readonly deletedPacks: number;
    readonly compactedPacks: number;
  }> {
    let deletedPacks = 0;
    let compactedPacks = 0;

    if (params.state.manifest === null) {
      if (params.remotePacks !== undefined && params.remotePacks.length > 0) {
        deletedPacks += await this.deleteFilesBestEffort(
          params.remotePacks.map((p) => p.fileId),
          params.signal,
        );
      }
      if (params.staleManifestFileIds.length > 0) {
        await this.deleteFilesBestEffort(
          params.staleManifestFileIds,
          params.signal,
        );
      }
      return { deletedPacks, compactedPacks };
    }

    const gcPlan = planCoverBackupGc({
      manifest: params.state.manifest,
      activeCoverKeys: params.scanBucket.activeCoverKeys,
      remotePackFiles: params.remotePacks,
      compactLiveRatio: this.compactLiveRatio,
      tinyPackMaxBytes: this.tinyPackMaxBytes,
      tinyCoalesceMinCount: this.tinyCoalesceMinCount,
      maxCompactPacksPerRun: this.maxCompactPacksPerRun,
      targetPackMaxBytes: this.batchTargetBytes,
    });

    if (gcPlan.needsManifestUpdate) {
      await this.commitBucketManifest({
        jobId: params.jobId,
        capturedAccountEpoch: params.capturedAccountEpoch,
        accountKey: params.accountKey,
        bucket: params.bucket,
        state: params.state,
        nextPacks: gcPlan.survivingPacks,
        nextEntries: gcPlan.survivingEntries,
        staleManifestFileIds: params.staleManifestFileIds,
        signal: params.signal,
      });
      params.staleManifestFileIds.length = 0;
    }

    if (gcPlan.stage1DeletePackFileIds.length > 0) {
      deletedPacks += await this.deleteFilesBestEffort(
        gcPlan.stage1DeletePackFileIds,
        params.signal,
      );
    }

    for (const task of gcPlan.stage2CompactionTasks) {
      if (
        this.isJobStale(
          params.jobId,
          params.signal,
          params.capturedAccountEpoch,
        )
      ) {
        throw new DOMException("Aborted", "AbortError");
      }
      const repackedEntries = await this.collectCompactionEntries({
        jobId: params.jobId,
        capturedAccountEpoch: params.capturedAccountEpoch,
        task,
        readyByCoverKey: params.scanBucket.readyByCoverKey,
        signal: params.signal,
      });
      if (repackedEntries === null || repackedEntries.length === 0) {
        continue;
      }

      const packId = buildCoverPackId(this.idGenerator());
      const builtPack = await buildCoverPack(
        {
          packId,
          tier: task.tier,
          createdAt: this.now(),
          entries: repackedEntries,
          maxPackBytes: COVER_PACK_HARD_MAX_BYTES,
        },
        { logger: this.logger },
      );
      if (
        this.isJobStale(
          params.jobId,
          params.signal,
          params.capturedAccountEpoch,
        )
      ) {
        throw new DOMException("Aborted", "AbortError");
      }

      const uploadedPack = await this.deps.driveAppDataClient.uploadCoverFile(
        {
          type: "cover-pack",
          fileName: buildCoverPackFileName(
            params.bucket,
            task.tier,
            builtPack.packId,
          ),
          bytes: builtPack.bytes,
          schemaVersion: COVER_PACK_FORMAT_VERSION,
          bucket: params.bucket,
          tier: task.tier,
          packId: builtPack.packId,
          createdAt: builtPack.createdAt,
          entryCount: builtPack.entries.length,
          sha256: builtPack.sha256,
        },
        params.signal,
      );
      if (
        this.isJobStale(
          params.jobId,
          params.signal,
          params.capturedAccountEpoch,
        )
      ) {
        throw new DOMException("Aborted", "AbortError");
      }

      const replacedPackIds = new Set(task.sourcePacks.map((p) => p.packId));
      const repackedKeySet = new Set(builtPack.entries.map((e) => e.coverKey));
      const currentManifest = params.state.manifest!;
      const nextPacks: CoverManifestPackRecord[] = [
        ...currentManifest.packs.filter((p) => !replacedPackIds.has(p.packId)),
        {
          packId: builtPack.packId,
          fileId: uploadedPack.fileId,
          tier: builtPack.tier,
          byteSize: builtPack.byteSize,
          totalEntryCount: builtPack.entries.length,
          sha256: builtPack.sha256,
          createdAt: builtPack.createdAt,
        },
      ];
      const nextEntries: CoverManifestEntryRecord[] = [
        ...currentManifest.entries.filter(
          (e) => !repackedKeySet.has(e.coverKey),
        ),
        ...builtPack.entries.map((e) => ({
          coverKey: e.coverKey,
          packId: builtPack.packId,
          byteSize: e.byteSize,
          sha256: e.sha256,
        })),
      ];

      await this.commitBucketManifest({
        jobId: params.jobId,
        capturedAccountEpoch: params.capturedAccountEpoch,
        accountKey: params.accountKey,
        bucket: params.bucket,
        state: params.state,
        nextPacks,
        nextEntries,
        staleManifestFileIds: params.staleManifestFileIds,
        signal: params.signal,
      });
      params.staleManifestFileIds.length = 0;

      deletedPacks += await this.deleteFilesBestEffort(
        task.sourcePacks.map((p) => p.fileId),
        params.signal,
      );
      compactedPacks += 1;
    }

    if (params.staleManifestFileIds.length > 0) {
      await this.deleteFilesBestEffort(
        params.staleManifestFileIds,
        params.signal,
      );
    }

    return { deletedPacks, compactedPacks };
  }

  private async runUploadJob(
    jobId: number,
    mode: JobMode,
    signal: AbortSignal,
    scheduleTrailing: (delayMs: number) => void,
  ): Promise<void> {
    const startedAt = this.now();
    const capturedAccountEpoch = this.accountEpoch;
    let enteredUploading = false;

    try {
      if (!isStorageHealthy(this.deps.getStorageHealth())) {
        if (mode === "manual") {
          this.logger.warn(
            "backup",
            "Manual cover backup skipped",
            "mode=manual reason=STORAGE_UNHEALTHY",
          );
          this.updateSnapshot({
            phase: "error",
            mode: null,
            errorCode: "STORAGE_UNHEALTHY",
            errorMessage: getCloudBackupErrorMessage("STORAGE_UNHEALTHY"),
          });
        } else {
          this.logger.info(
            "backup",
            "Auto cover backup skipped",
            "mode=auto reason=STORAGE_UNHEALTHY",
          );
        }
        return;
      }

      const settings = await this.deps.cloudBackupSettingsRepo.getSettings();
      if (this.isJobStale(jobId, signal, capturedAccountEpoch)) {
        return;
      }
      const prevIncludeSecret = this.lastKnownIncludeSecretWings;
      this.lastKnownIncludeSecretWings = settings.includeSecretWings;

      if (mode === "auto") {
        if (!settings.coverBackupEnabled) {
          return;
        }
        const persistedPending =
          await this.deps.coverBackupMetaRepo.getPendingCoverRestore();
        if (this.isJobStale(jobId, signal, capturedAccountEpoch)) {
          return;
        }
        if (persistedPending !== null) {
          this.pendingRestoreState = persistedPending;
          this.updateSnapshot({ pendingRestore: true });
          return;
        }
      }

      const capturedMutationSeq = this.mutationSeq;
      const scanned = await this.scanLocalLibrary();
      if (this.isJobStale(jobId, signal, capturedAccountEpoch)) {
        return;
      }

      if (scanned.activeRootCount === 0 && scanned.activeSeriesCount === 0) {
        if (mode === "manual") {
          this.logger.info(
            "backup",
            "Manual cover backup skipped",
            "mode=manual reason=EMPTY_DB_SKIPPED",
          );
          this.updateSnapshot({
            phase: "error",
            mode: null,
            errorCode: "EMPTY_DB_SKIPPED",
            errorMessage: getCloudBackupErrorMessage("EMPTY_DB_SKIPPED"),
          });
        } else {
          this.logger.info(
            "backup",
            "Auto cover backup skipped",
            "mode=auto reason=EMPTY_DB_SKIPPED",
          );
        }
        return;
      }

      const accountKey = this.getAccountKey();
      let localCache =
        await this.deps.coverBackupMetaRepo.getLocalManifestCache();
      if (this.isJobStale(jobId, signal, capturedAccountEpoch)) {
        return;
      }
      if (localCache !== null && localCache.accountKey !== accountKey) {
        await this.deps.coverBackupMetaRepo.clearLocalManifestCache();
        localCache = null;
      }

      const targetBuckets: readonly CoverBackupBucket[] =
        settings.includeSecretWings ? ["b0", "b1"] : ["b0"];
      const needsB1Purge =
        !settings.includeSecretWings &&
        (mode === "manual" ||
          localCache === null ||
          localCache.buckets.b1 !== undefined ||
          prevIncludeSecret === true);

      let totalMissingCount = 0;
      let totalMissingBytes = 0;
      const bucketLocalGcNeeded = new Map<CoverBackupBucket, boolean>();

      for (const bucket of targetBuckets) {
        const cachedBucket = localCache?.buckets[bucket];
        const scanBucket = scanned.buckets[bucket];
        const cachedKeys = new Set<string>(
          cachedBucket !== undefined
            ? cachedBucket.entries.map((e) => e.coverKey)
            : [],
        );
        for (const vol of [...scanBucket.repReady, ...scanBucket.otherReady]) {
          if (!cachedKeys.has(vol.coverKey)) {
            totalMissingCount += 1;
            totalMissingBytes += vol.byteSize;
          }
        }
        if (cachedBucket !== undefined) {
          const localGc = planCoverBackupGc({
            manifest: toManifestPayload(bucket, cachedBucket),
            activeCoverKeys: scanBucket.activeCoverKeys,
            compactLiveRatio: this.compactLiveRatio,
            tinyPackMaxBytes: this.tinyPackMaxBytes,
            tinyCoalesceMinCount: this.tinyCoalesceMinCount,
            maxCompactPacksPerRun: this.maxCompactPacksPerRun,
            targetPackMaxBytes: this.batchTargetBytes,
          });
          bucketLocalGcNeeded.set(
            bucket,
            localGc.needsManifestUpdate ||
              localGc.stage1DeletePackFileIds.length > 0 ||
              localGc.stage2CompactionTasks.length > 0,
          );
        } else {
          bucketLocalGcNeeded.set(bucket, false);
        }
      }

      const anyLocalGcNeeded = [...bucketLocalGcNeeded.values()].some(Boolean);
      const extractionActive = this.isExtractionActive();

      if (mode === "auto") {
        if (
          localCache !== null &&
          !needsB1Purge &&
          totalMissingCount === 0 &&
          !anyLocalGcNeeded
        ) {
          if (this.mutationSeq === capturedMutationSeq) {
            this.hasPendingAutoUpload = false;
            this.pendingRescheduleAfterJob = false;
          }
          this.logger.info(
            "backup",
            "Auto cover backup skipped (unchanged)",
            "mode=auto reason=skipped-unchanged",
          );
          return;
        }

        const reachesBatchThreshold =
          totalMissingCount >= this.batchMinCount ||
          totalMissingBytes >= this.batchTargetBytes;

        if (!needsB1Purge && !reachesBatchThreshold) {
          if (extractionActive) {
            return;
          }
          const sinceMutation = Math.max(0, this.now() - this.lastMutationAt);
          const debounceRemaining = Math.min(
            this.remainderDebounceMs,
            Math.max(0, this.remainderDebounceMs - sinceMutation),
          );
          if (debounceRemaining > 0) {
            scheduleTrailing(debounceRemaining);
            return;
          }
          if (settings.lastCoverBackupAt !== null) {
            const elapsed = this.now() - settings.lastCoverBackupAt;
            const intervalRemaining = Math.min(
              this.minIntervalMs,
              Math.max(0, this.minIntervalMs - elapsed),
            );
            if (intervalRemaining > 0) {
              scheduleTrailing(intervalRemaining);
              return;
            }
          }
        }
      }

      enteredUploading = true;
      this.updateSnapshot({
        phase: "uploading",
        mode,
        processedCount: 0,
        totalCount: totalMissingCount,
        errorCode: null,
        errorMessage: null,
      });

      let uploadedPacks = 0;
      let uploadedCovers = 0;
      let deletedPacks = 0;
      let compactedPacks = 0;
      let processedCount = 0;

      if (needsB1Purge) {
        deletedPacks += await this.purgeSecretBucket({
          jobId,
          capturedAccountEpoch,
          accountKey,
          signal,
        });
      }

      for (const bucket of targetBuckets) {
        const scanBucket = scanned.buckets[bucket];
        const cachedBucket = localCache?.buckets[bucket];
        const shouldHydrateRemote =
          mode === "manual" ||
          cachedBucket === undefined ||
          bucketLocalGcNeeded.get(bucket) === true;

        let state: BucketManifestState;
        let remotePacks: readonly CloudCoverPackFileMetadata[] | undefined;
        let staleManifestFileIds: string[] = [];

        if (shouldHydrateRemote) {
          if (
            cachedBucket === undefined &&
            scanBucket.repReady.length === 0 &&
            scanBucket.otherReady.length === 0 &&
            scanBucket.activeCoverKeys.size === 0 &&
            mode === "auto"
          ) {
            continue;
          }
          const hydrated = await this.hydrateRemoteBucketState({
            jobId,
            capturedAccountEpoch,
            accountKey,
            bucket,
            cachedBucket,
            signal,
          });
          state = hydrated.state;
          remotePacks = hydrated.remotePacks;
          staleManifestFileIds = hydrated.staleManifestFileIds;
        } else {
          state = {
            manifestFileId: cachedBucket.manifestFileId,
            manifest: toManifestPayload(bucket, cachedBucket),
          };
        }

        const existingKeys = new Set<string>(
          state.manifest !== null
            ? state.manifest.entries.map((e) => e.coverKey)
            : [],
        );
        const tierQueues: readonly (readonly [
          CoverPackTier,
          readonly LightweightVolumeMeta[],
        ])[] = [
          [
            "rep",
            scanBucket.repReady.filter((v) => !existingKeys.has(v.coverKey)),
          ],
          [
            "other",
            scanBucket.otherReady.filter((v) => !existingKeys.has(v.coverKey)),
          ],
        ];

        for (const [tier, missingList] of tierQueues) {
          let queue = [...missingList];
          while (queue.length > 0) {
            const batch = selectNextCoverPackBatch(queue, {
              tier,
              targetMaxBytes: this.batchTargetBytes,
            });
            queue = [...batch.remaining];
            if (batch.skippedInvalidCount > 0) {
              this.logger.warn(
                "backup",
                "Skipped invalid cover entry while selecting pack batch",
                "reason=entry-size-out-of-bounds",
              );
            }
            if (batch.selected.length === 0) {
              break;
            }

            const packInputEntries = await this.readLocalCoverBytesByIds(
              batch.selected,
              jobId,
              signal,
              capturedAccountEpoch,
            );
            if (packInputEntries.length === 0) {
              continue;
            }

            const packId = buildCoverPackId(this.idGenerator());
            const builtPack = await buildCoverPack(
              {
                packId,
                tier,
                createdAt: this.now(),
                entries: packInputEntries,
                maxPackBytes: COVER_PACK_HARD_MAX_BYTES,
              },
              { logger: this.logger },
            );
            if (this.isJobStale(jobId, signal, capturedAccountEpoch)) {
              throw new DOMException("Aborted", "AbortError");
            }

            const uploadedPack =
              await this.deps.driveAppDataClient.uploadCoverFile(
                {
                  type: "cover-pack",
                  fileName: buildCoverPackFileName(
                    bucket,
                    tier,
                    builtPack.packId,
                  ),
                  bytes: builtPack.bytes,
                  schemaVersion: COVER_PACK_FORMAT_VERSION,
                  bucket,
                  tier,
                  packId: builtPack.packId,
                  createdAt: builtPack.createdAt,
                  entryCount: builtPack.entries.length,
                  sha256: builtPack.sha256,
                },
                signal,
              );
            if (this.isJobStale(jobId, signal, capturedAccountEpoch)) {
              throw new DOMException("Aborted", "AbortError");
            }

            const prevPacks = state.manifest?.packs ?? [];
            const prevEntries = state.manifest?.entries ?? [];
            const nextPacks: CoverManifestPackRecord[] = [
              ...prevPacks,
              {
                packId: builtPack.packId,
                fileId: uploadedPack.fileId,
                tier: builtPack.tier,
                byteSize: builtPack.byteSize,
                totalEntryCount: builtPack.entries.length,
                sha256: builtPack.sha256,
                createdAt: builtPack.createdAt,
              },
            ];
            const nextEntries: CoverManifestEntryRecord[] = [
              ...prevEntries,
              ...builtPack.entries.map((e) => ({
                coverKey: e.coverKey,
                packId: builtPack.packId,
                byteSize: e.byteSize,
                sha256: e.sha256,
              })),
            ];

            await this.commitBucketManifest({
              jobId,
              capturedAccountEpoch,
              accountKey,
              bucket,
              state,
              nextPacks,
              nextEntries,
              staleManifestFileIds,
              signal,
            });
            staleManifestFileIds = [];

            uploadedPacks += 1;
            uploadedCovers += builtPack.entries.length;
            processedCount += builtPack.entries.length;
            this.updateSnapshot({ processedCount });
          }
        }

        if (!(mode === "auto" && extractionActive)) {
          const gcResult = await this.runBucketGc({
            jobId,
            capturedAccountEpoch,
            accountKey,
            bucket,
            state,
            scanBucket,
            remotePacks,
            staleManifestFileIds,
            signal,
          });
          deletedPacks += gcResult.deletedPacks;
          compactedPacks += gcResult.compactedPacks;
        }
      }

      if (this.isJobStale(jobId, signal, capturedAccountEpoch)) {
        return;
      }

      if (this.mutationSeq === capturedMutationSeq) {
        this.hasPendingAutoUpload = false;
        this.pendingRescheduleAfterJob = false;
      } else {
        this.hasPendingAutoUpload = true;
        this.pendingRescheduleAfterJob = true;
      }

      const durationMs = Math.max(0, this.now() - startedAt);
      this.logger.info(
        "backup",
        "Cover backup completed",
        `mode=${mode} uploadedPacks=${uploadedPacks} uploadedCovers=${uploadedCovers} compactedPacks=${compactedPacks} deletedPacks=${deletedPacks} durationMs=${durationMs}`,
      );
      this.updateSnapshot({
        phase: this.pauseReasons.size > 0 ? "paused" : "idle",
        mode: null,
        processedCount,
        totalCount: Math.max(totalMissingCount, processedCount),
        errorCode: null,
        errorMessage: null,
      });
    } catch (error) {
      if (isAbortError(error) || signal.aborted) {
        if (
          enteredUploading &&
          !this.disposed &&
          this.activeJobId === jobId &&
          this.accountEpoch === capturedAccountEpoch
        ) {
          this.updateSnapshot({
            phase: this.pauseReasons.size > 0 ? "paused" : "idle",
            mode: null,
          });
        }
        return;
      }
      const errorCode = toBackupErrorCode(error);
      if (mode === "manual") {
        this.logger.error(
          "backup",
          "Manual cover backup failed",
          `mode=manual errorCode=${errorCode}`,
        );
        if (!this.disposed && this.activeJobId === jobId) {
          this.updateSnapshot({
            phase: "error",
            mode: null,
            errorCode,
            errorMessage: getCloudBackupErrorMessage(errorCode),
          });
        }
      } else {
        this.logger.warn(
          "backup",
          "Auto cover backup failed",
          `mode=auto errorCode=${errorCode}`,
        );
        if (enteredUploading && !this.disposed && this.activeJobId === jobId) {
          this.updateSnapshot({
            phase: this.pauseReasons.size > 0 ? "paused" : "idle",
            mode: null,
          });
        }
      }
    }
  }
}

export class NoopCoverBackupScheduler implements CoverBackupScheduler {
  getSnapshot(): CoverBackupProgressSnapshot {
    return cloneSnapshot(INITIAL_COVER_BACKUP_SNAPSHOT);
  }

  subscribeProgress(
    _listener: (snapshot: CoverBackupProgressSnapshot) => void,
  ): () => void {
    void _listener;
    return () => undefined;
  }

  pause(_reason: CoverBackupPauseReason): void {
    void _reason;
  }

  resume(_reason: CoverBackupPauseReason): void {
    void _reason;
  }

  setViewportVolumeIds(
    _screen: CoverViewportScreenKey,
    _volumeIds: ReadonlySet<string>,
  ): void {
    void _screen;
    void _volumeIds;
  }

  notifyCoversChanged(): void {}

  startManualUpload(): void {}

  async schedulePostMetaRestore(_options: {
    readonly includeSecretBucket: boolean;
  }): Promise<void> {
    void _options;
  }

  startManualRestore(): void {}

  async cancelActiveOperation(): Promise<void> {}

  async deleteAllCloudCovers(_options: {
    readonly disableAutoUpload: boolean;
  }): Promise<{ readonly deletedFiles: number }> {
    void _options;
    return { deletedFiles: 0 };
  }

  async hydrateAndResume(): Promise<void> {}

  async waitForIdle(): Promise<void> {}

  async clearLocalStateForAccountChange(): Promise<void> {}

  async resetForTest(): Promise<void> {}

  dispose(): void {}
}
