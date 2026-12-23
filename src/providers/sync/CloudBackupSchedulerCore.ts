import { diagnosticLogger } from "../../diagnostics/diagnosticLogger";
import type { DiagnosticLogger } from "../../diagnostics/types";
import { isAbortError } from "../../engine/zip/errors";
import type { CloudBackupSettingsRepository } from "../../storage/repositories/cloudBackupSettingsRepository";
import type { StorageHealthSnapshot } from "../../storage/storageHealthStore";
import { compressBackupText } from "./backupCompression";
import {
  type RawBackupSourceData,
  buildBackupFileName,
  buildBackupPayload,
  extractBackupData,
} from "./backupFormat";
import {
  CloudBackupError,
  getCloudBackupErrorMessage,
} from "./cloudBackupErrors";
import {
  BACKUP_AUTO_DEBOUNCE_MS,
  BACKUP_AUTO_KEEP_COUNT,
  BACKUP_AUTO_MIN_INTERVAL_MS,
  BACKUP_AUTO_ROTATION_SHRINK_RATIO,
  BACKUP_MANUAL_KEEP_COUNT,
  BACKUP_SCHEMA_VERSION,
  type CloudBackupAutoTrigger,
  type CloudBackupCounts,
  type CloudBackupErrorCode,
  type CloudBackupKind,
  type CloudBackupMetadata,
  type CloudBackupPauseReason,
  type CloudBackupProgressSnapshot,
  type CloudBackupRunResult,
  type CloudBackupScheduler,
  type DriveAppDataClient,
  type RecordBackupSuccessInput,
} from "./types";

export {
  BACKUP_AUTO_DEBOUNCE_MS,
  BACKUP_AUTO_KEEP_COUNT,
  BACKUP_AUTO_MIN_INTERVAL_MS,
  BACKUP_AUTO_ROTATION_SHRINK_RATIO,
  BACKUP_MANUAL_KEEP_COUNT,
};

export interface CloudBackupSchedulerDeps {
  readonly driveAppDataClient: DriveAppDataClient;
  readonly cloudBackupSettingsRepo: CloudBackupSettingsRepository;
  readonly readBackupSource: () => Promise<RawBackupSourceData>;
  readonly getStorageHealth: () => StorageHealthSnapshot;
  readonly appVersion: string;
  readonly logger?: DiagnosticLogger;
  readonly now?: () => number;
  readonly idGenerator?: () => string;
  readonly debounceMs?: number;
  readonly minIntervalMs?: number;
  readonly autoKeepCount?: number;
  readonly manualKeepCount?: number;
}

const INITIAL_SNAPSHOT: CloudBackupProgressSnapshot = {
  phase: "idle",
  activeKind: null,
  pauseReasons: [],
  lastSuccessAt: null,
  lastSuccessKind: null,
  lastSuccessByteSize: null,
  lastSuccessCounts: null,
  errorCode: null,
  errorMessage: null,
};

function cloneSnapshot(
  snapshot: CloudBackupProgressSnapshot,
): CloudBackupProgressSnapshot {
  return {
    ...snapshot,
    pauseReasons: [...snapshot.pauseReasons],
    lastSuccessCounts:
      snapshot.lastSuccessCounts !== null
        ? { ...snapshot.lastSuccessCounts }
        : null,
  };
}

export function compareBackupMetadataDesc(
  a: CloudBackupMetadata,
  b: CloudBackupMetadata,
): number {
  if (a.createdAt !== b.createdAt) {
    return b.createdAt - a.createdAt;
  }
  return a.fileId > b.fileId ? -1 : a.fileId < b.fileId ? 1 : 0;
}

function formatCounts(counts: CloudBackupCounts): string {
  return `roots=${counts.roots} series=${counts.series} volumes=${counts.volumes} progress=${counts.progress} collections=${counts.collections} seriesCollections=${counts.seriesCollections} bookmarks=${counts.bookmarks}`;
}

function toBackupErrorCode(error: unknown): CloudBackupErrorCode {
  return error instanceof CloudBackupError ? error.code : "NETWORK_ERROR";
}

function isStorageHealthy(health: StorageHealthSnapshot): boolean {
  return health.phase === "ready" && health.healthKind === "healthy";
}

function isExtractedDbEmpty(extracted: {
  readonly preFilterActiveRoots: number;
  readonly preFilterActiveSeries: number;
  readonly activeRoots: number;
  readonly activeSeries: number;
}): boolean {
  return (
    (extracted.preFilterActiveRoots === 0 &&
      extracted.preFilterActiveSeries === 0) ||
    (extracted.activeRoots === 0 && extracted.activeSeries === 0)
  );
}

const SHRINK_GUARD_COUNT_KEYS = ["series", "volumes", "progress"] as const;

function hasSevereCountDrop(
  previous: CloudBackupCounts,
  next: CloudBackupCounts,
): boolean {
  for (const key of SHRINK_GUARD_COUNT_KEYS) {
    const prevValue = previous[key];
    if (
      prevValue > 0 &&
      next[key] < prevValue * BACKUP_AUTO_ROTATION_SHRINK_RATIO
    ) {
      return true;
    }
  }
  return false;
}

export class CloudBackupSchedulerCore implements CloudBackupScheduler {
  private readonly deps: CloudBackupSchedulerDeps;
  private readonly logger: DiagnosticLogger;
  private readonly now: () => number;
  private readonly idGenerator: () => string;
  private readonly debounceMs: number;
  private readonly minIntervalMs: number;
  private readonly autoKeepCount: number;
  private readonly manualKeepCount: number;

  private readonly listeners = new Set<
    (snapshot: CloudBackupProgressSnapshot) => void
  >();
  private readonly pauseReasons = new Set<CloudBackupPauseReason>();

  private snapshot: CloudBackupProgressSnapshot =
    cloneSnapshot(INITIAL_SNAPSHOT);
  private hasPendingAutoBackup = false;
  private pendingRescheduleAfterJob = false;
  private mutationSeq = 0;
  private baselineEpoch = 0;
  private scheduledTimer: ReturnType<typeof setTimeout> | null = null;
  private lastTrigger: CloudBackupAutoTrigger | null = null;
  private activeJobId = 0;
  private activeJobKind: CloudBackupKind | null = null;
  private activeJobAbortController: AbortController | null = null;
  private activeJobPromise: Promise<CloudBackupRunResult> | null = null;
  private pendingManualPromise: Promise<CloudBackupRunResult> | null = null;
  private disposed = false;

  constructor(deps: CloudBackupSchedulerDeps) {
    this.deps = deps;
    this.logger = deps.logger ?? diagnosticLogger;
    this.now = deps.now ?? Date.now;
    this.idGenerator =
      deps.idGenerator ?? (() => globalThis.crypto.randomUUID());
    this.debounceMs = deps.debounceMs ?? BACKUP_AUTO_DEBOUNCE_MS;
    this.minIntervalMs = deps.minIntervalMs ?? BACKUP_AUTO_MIN_INTERVAL_MS;
    this.autoKeepCount = deps.autoKeepCount ?? BACKUP_AUTO_KEEP_COUNT;
    this.manualKeepCount = deps.manualKeepCount ?? BACKUP_MANUAL_KEEP_COUNT;
  }

  getSnapshot(): CloudBackupProgressSnapshot {
    return cloneSnapshot(this.snapshot);
  }

  subscribeProgress(
    listener: (snapshot: CloudBackupProgressSnapshot) => void,
  ): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  pause(reason: CloudBackupPauseReason): void {
    this.pauseReasons.add(reason);
    this.pendingRescheduleAfterJob = false;
    if (this.scheduledTimer !== null) {
      clearTimeout(this.scheduledTimer);
      this.scheduledTimer = null;
      this.hasPendingAutoBackup = true;
    }
    if (
      this.activeJobKind === "auto" &&
      this.activeJobAbortController !== null
    ) {
      this.activeJobAbortController.abort();
    }
    this.updateSnapshot({
      pauseReasons: [...this.pauseReasons].sort(),
    });
  }

  resume(reason: CloudBackupPauseReason): void {
    if (!this.pauseReasons.delete(reason)) {
      return;
    }
    this.updateSnapshot({
      pauseReasons: [...this.pauseReasons].sort(),
    });
    if (
      !this.disposed &&
      this.pauseReasons.size === 0 &&
      this.hasPendingAutoBackup &&
      this.scheduledTimer === null
    ) {
      if (this.activeJobPromise !== null) {
        this.pendingRescheduleAfterJob = true;
      } else {
        this.scheduleTimer(this.debounceMs);
      }
    }
  }

  requestAutoBackup(trigger: CloudBackupAutoTrigger): void {
    if (this.disposed) {
      return;
    }
    this.mutationSeq += 1;
    this.hasPendingAutoBackup = true;
    this.lastTrigger = trigger;
    if (this.pauseReasons.size > 0) {
      return;
    }
    this.scheduleTimer(this.debounceMs);
  }

  notifyDataChanged(): void {
    this.requestAutoBackup("data-changed");
  }

  runManualBackup(): Promise<CloudBackupRunResult> {
    if (this.disposed) {
      return Promise.resolve({ status: "aborted" });
    }
    if (this.pendingManualPromise !== null) {
      return this.pendingManualPromise;
    }
    if (this.pauseReasons.has("storage-maintenance")) {
      return Promise.resolve({ status: "skipped-paused" });
    }

    this.clearScheduledTimer();

    const task = this.executeManualWithPreemption().finally(() => {
      if (this.pendingManualPromise === task) {
        this.pendingManualPromise = null;
      }
    });
    this.pendingManualPromise = task;
    return task;
  }

  dispose(): void {
    this.disposed = true;
    this.clearScheduledTimer();
    this.hasPendingAutoBackup = false;
    this.pendingRescheduleAfterJob = false;
    this.activeJobAbortController?.abort();
    this.listeners.clear();
  }

  async resetForTest(): Promise<void> {
    this.disposed = true;
    this.clearScheduledTimer();
    this.hasPendingAutoBackup = false;
    this.pendingRescheduleAfterJob = false;
    this.mutationSeq = 0;
    this.baselineEpoch = 0;
    this.lastTrigger = null;
    this.activeJobAbortController?.abort();

    const pendingJobs = [
      this.activeJobPromise,
      this.pendingManualPromise,
    ].filter((p): p is Promise<CloudBackupRunResult> => p !== null);
    await Promise.allSettled(pendingJobs);

    this.pauseReasons.clear();
    this.activeJobKind = null;
    this.activeJobAbortController = null;
    this.activeJobPromise = null;
    this.pendingManualPromise = null;
    this.disposed = false;
    this.snapshot = cloneSnapshot(INITIAL_SNAPSHOT);
    this.emitSnapshot();
  }

  async waitForIdle(): Promise<void> {
    while (
      this.activeJobPromise !== null ||
      this.pendingManualPromise !== null
    ) {
      const pending = [this.activeJobPromise, this.pendingManualPromise].filter(
        (p): p is Promise<CloudBackupRunResult> => p !== null,
      );
      await Promise.allSettled(pending);
    }
  }

  async applyRestoredBaseline(input: RecordBackupSuccessInput): Promise<void> {
    this.clearScheduledTimer();
    this.hasPendingAutoBackup = false;
    this.pendingRescheduleAfterJob = false;
    await this.deps.cloudBackupSettingsRepo.recordBackupSuccess(input);
    if (!this.disposed) {
      const patch: Partial<CloudBackupProgressSnapshot> = {
        lastSuccessAt: input.lastSuccessAt,
        lastSuccessKind: input.lastSuccessKind,
        lastSuccessByteSize: input.lastSuccessByteSize,
        lastSuccessCounts: { ...input.lastSuccessCounts },
        errorCode: null,
        errorMessage: null,
      };
      this.updateSnapshot(
        this.snapshot.phase !== "running" ? { ...patch, phase: "idle" } : patch,
      );
    }
  }

  async clearLastSuccess(options?: {
    readonly onlyIfIdle?: boolean;
  }): Promise<void> {
    if (options?.onlyIfIdle === true && this.activeJobPromise !== null) {
      return;
    }
    this.baselineEpoch += 1;
    if (
      this.activeJobKind === "auto" &&
      this.activeJobAbortController !== null
    ) {
      this.activeJobAbortController.abort();
    }
    await this.deps.cloudBackupSettingsRepo.clearLastBackupSuccess();
    if (!this.disposed) {
      const patch: Partial<CloudBackupProgressSnapshot> = {
        lastSuccessAt: null,
        lastSuccessKind: null,
        lastSuccessByteSize: null,
        lastSuccessCounts: null,
      };
      this.updateSnapshot(
        this.snapshot.phase === "completed"
          ? { ...patch, phase: "idle" }
          : patch,
      );
    }
  }

  private clearScheduledTimer(): void {
    if (this.scheduledTimer !== null) {
      clearTimeout(this.scheduledTimer);
      this.scheduledTimer = null;
    }
  }

  private scheduleTimer(delayMs: number): void {
    this.clearScheduledTimer();
    this.scheduledTimer = setTimeout(() => {
      this.scheduledTimer = null;
      if (
        this.disposed ||
        this.pauseReasons.size > 0 ||
        !this.hasPendingAutoBackup
      ) {
        return;
      }
      if (this.activeJobPromise !== null) {
        this.pendingRescheduleAfterJob = true;
        return;
      }
      this.startAutoJob();
    }, delayMs);
  }

  private updateSnapshot(patch: Partial<CloudBackupProgressSnapshot>): void {
    this.snapshot = cloneSnapshot({ ...this.snapshot, ...patch });
    this.emitSnapshot();
  }

  private emitSnapshot(): void {
    const current = cloneSnapshot(this.snapshot);
    for (const listener of this.listeners) {
      listener(current);
    }
  }

  private isJobStale(jobId: number, signal: AbortSignal): boolean {
    return this.disposed || signal.aborted || this.activeJobId !== jobId;
  }

  private finalizeJob(jobId: number, trailingDelayMs: number | null): void {
    if (this.activeJobId === jobId) {
      this.activeJobPromise = null;
      this.activeJobKind = null;
      this.activeJobAbortController = null;
      if (
        !this.disposed &&
        this.pauseReasons.size === 0 &&
        this.hasPendingAutoBackup &&
        this.scheduledTimer === null &&
        (trailingDelayMs !== null || this.pendingRescheduleAfterJob)
      ) {
        this.pendingRescheduleAfterJob = false;
        this.scheduleTimer(trailingDelayMs ?? this.debounceMs);
      }
    }
  }

  private startAutoJob(): void {
    const jobId = ++this.activeJobId;
    const controller = new AbortController();
    this.activeJobKind = "auto";
    this.activeJobAbortController = controller;

    let trailingDelayMs: number | null = null;
    const jobPromise = this.runAutoJob(jobId, controller.signal, (delayMs) => {
      trailingDelayMs = delayMs;
    }).finally(() => {
      this.finalizeJob(jobId, trailingDelayMs);
    });
    this.activeJobPromise = jobPromise;
  }

  private resetRunningSnapshotIfCurrent(jobId: number): void {
    if (this.activeJobId === jobId && !this.disposed) {
      this.updateSnapshot({ phase: "idle", activeKind: null });
    }
  }

  private reportManualErrorSnapshot(
    jobId: number,
    errorCode: CloudBackupErrorCode,
  ): void {
    if (this.activeJobId === jobId && !this.disposed) {
      this.updateSnapshot({
        phase: "error",
        activeKind: null,
        errorCode,
        errorMessage: getCloudBackupErrorMessage(errorCode),
      });
    }
  }

  private isBaselineStale(
    jobId: number,
    capturedBaselineEpoch: number,
  ): boolean {
    return (
      this.baselineEpoch !== capturedBaselineEpoch ||
      this.disposed ||
      this.activeJobId !== jobId
    );
  }

  private async checkBaselineAutoBackupAllowed(
    jobId: number,
    trigger: CloudBackupAutoTrigger,
    capturedMutationSeq: number,
    signal: AbortSignal,
  ): Promise<CloudBackupRunResult | null> {
    let existingBackups: readonly CloudBackupMetadata[];
    try {
      existingBackups = await this.deps.driveAppDataClient.listBackups(signal);
    } catch (error) {
      if (isAbortError(error) || signal.aborted) {
        return { status: "aborted" };
      }
      const errorCode = toBackupErrorCode(error);
      this.logger.warn(
        "backup",
        "Auto backup skipped (baseline check failed)",
        `kind=auto trigger=${trigger} errorCode=${errorCode}`,
      );
      return { status: "error", errorCode };
    }
    if (this.isJobStale(jobId, signal)) {
      return { status: "aborted" };
    }
    if (existingBackups.some((item) => item.kind === "auto")) {
      if (this.mutationSeq === capturedMutationSeq) {
        this.hasPendingAutoBackup = false;
        this.pendingRescheduleAfterJob = false;
      }
      this.logger.warn(
        "backup",
        "Auto backup skipped (existing auto backup without baseline)",
        `kind=auto trigger=${trigger} reason=baseline-missing`,
      );
      return { status: "skipped-paused" };
    }
    return null;
  }

  private async executeManualWithPreemption(): Promise<CloudBackupRunResult> {
    if (this.activeJobKind === "auto" && this.activeJobPromise !== null) {
      const pendingAuto = this.activeJobPromise;
      this.activeJobAbortController?.abort();
      await pendingAuto.catch(() => undefined);
    }
    if (this.disposed) {
      return { status: "aborted" };
    }
    if (this.pauseReasons.has("storage-maintenance")) {
      return { status: "skipped-paused" };
    }

    const jobId = ++this.activeJobId;
    const controller = new AbortController();
    this.activeJobKind = "manual";
    this.activeJobAbortController = controller;

    const jobPromise = this.runManualJob(jobId, controller.signal).finally(
      () => {
        this.finalizeJob(jobId, null);
      },
    );
    this.activeJobPromise = jobPromise;
    return jobPromise;
  }

  private async rotateBackups(
    kind: CloudBackupKind,
    uploaded: CloudBackupMetadata,
    signal: AbortSignal,
  ): Promise<number> {
    const keepCount =
      kind === "auto" ? this.autoKeepCount : this.manualKeepCount;
    let listed: readonly CloudBackupMetadata[];
    try {
      listed = await this.deps.driveAppDataClient.listBackups(signal);
    } catch (error) {
      if (isAbortError(error) || signal.aborted) {
        return 0;
      }
      this.logger.warn(
        "backup",
        "Backup rotation list failed",
        `kind=${kind} errorCode=${toBackupErrorCode(error)}`,
      );
      return 0;
    }

    const mergedById = new Map<string, CloudBackupMetadata>();
    for (const item of listed) {
      if (item.kind === kind) {
        mergedById.set(item.fileId, item);
      }
    }
    mergedById.set(uploaded.fileId, uploaded);

    const othersSortedDesc = [...mergedById.values()]
      .filter((item) => item.fileId !== uploaded.fileId)
      .sort(compareBackupMetadataDesc);
    const keepOthersCount = Math.max(0, keepCount - 1);
    const toDelete = othersSortedDesc.slice(keepOthersCount);
    if (toDelete.length === 0) {
      return 0;
    }

    const latestExisting = othersSortedDesc[0]!;
    if (
      kind === "auto" &&
      hasSevereCountDrop(latestExisting.counts, uploaded.counts)
    ) {
      this.logger.warn(
        "backup",
        "Backup rotation skipped due to severe count drop",
        `kind=${kind} prevSeries=${latestExisting.counts.series} prevVolumes=${latestExisting.counts.volumes} prevProgress=${latestExisting.counts.progress} nextSeries=${uploaded.counts.series} nextVolumes=${uploaded.counts.volumes} nextProgress=${uploaded.counts.progress} reason=count-drop-guard`,
      );
      return 0;
    }

    let deletedCount = 0;
    for (const target of toDelete) {
      try {
        await this.deps.driveAppDataClient.deleteBackup(target.fileId, signal);
        deletedCount += 1;
      } catch (error) {
        if (isAbortError(error) || signal.aborted) {
          break;
        }
        this.logger.warn(
          "backup",
          "Failed to delete old backup",
          `kind=${kind} errorCode=${toBackupErrorCode(error)}`,
        );
      }
    }
    return deletedCount;
  }

  private async uploadAndFinalize(params: {
    readonly jobId: number;
    readonly kind: CloudBackupKind;
    readonly trigger: CloudBackupAutoTrigger | null;
    readonly startedAt: number;
    readonly createdAt: number;
    readonly capturedMutationSeq: number;
    readonly capturedBaselineEpoch: number;
    readonly includesSecretWings: boolean;
    readonly extracted: ReturnType<typeof extractBackupData>;
    readonly payload: Awaited<ReturnType<typeof buildBackupPayload>>;
    readonly gzipBytes: Uint8Array;
    readonly rawBytes: number;
    readonly signal: AbortSignal;
  }): Promise<CloudBackupMetadata | null> {
    const fileName = buildBackupFileName(
      params.kind,
      params.createdAt,
      this.idGenerator(),
    );
    const uploaded = await this.deps.driveAppDataClient.uploadBackup(
      {
        fileName,
        gzipBytes: params.gzipBytes,
        kind: params.kind,
        schemaVersion: BACKUP_SCHEMA_VERSION,
        appVersion: this.deps.appVersion,
        createdAt: params.createdAt,
        contentHash: params.payload.contentHash,
        counts: params.extracted.counts,
      },
      params.signal,
    );
    if (this.isBaselineStale(params.jobId, params.capturedBaselineEpoch)) {
      return null;
    }

    await this.deps.cloudBackupSettingsRepo.recordBackupSuccess({
      lastSuccessAt: uploaded.createdAt,
      lastSuccessKind: params.kind,
      lastSuccessByteSize: uploaded.byteSize,
      lastSuccessContentHash: uploaded.contentHash,
      lastSuccessCounts: params.extracted.counts,
    });
    if (this.isBaselineStale(params.jobId, params.capturedBaselineEpoch)) {
      return null;
    }
    if (this.mutationSeq === params.capturedMutationSeq) {
      this.hasPendingAutoBackup = false;
      this.pendingRescheduleAfterJob = false;
      if (params.kind === "manual") {
        this.clearScheduledTimer();
      }
    }

    const deletedCount = await this.rotateBackups(
      params.kind,
      uploaded,
      params.signal,
    );
    if (this.isBaselineStale(params.jobId, params.capturedBaselineEpoch)) {
      return null;
    }
    const durationMs = Math.max(0, this.now() - params.startedAt);
    const triggerDetail =
      params.trigger !== null ? ` trigger=${params.trigger}` : "";
    this.logger.info(
      "backup",
      "Backup completed",
      `kind=${params.kind}${triggerDetail} ${formatCounts(params.extracted.counts)} rawBytes=${params.rawBytes} compressedBytes=${params.gzipBytes.byteLength} deletedCount=${deletedCount} durationMs=${durationMs}`,
    );

    this.updateSnapshot({
      phase: "completed",
      activeKind: null,
      lastSuccessAt: uploaded.createdAt,
      lastSuccessKind: params.kind,
      lastSuccessByteSize: uploaded.byteSize,
      lastSuccessCounts: params.extracted.counts,
      errorCode: null,
      errorMessage: null,
    });
    return uploaded;
  }

  private async runAutoJob(
    jobId: number,
    signal: AbortSignal,
    scheduleTrailing: (delayMs: number) => void,
  ): Promise<CloudBackupRunResult> {
    const startedAt = this.now();
    const trigger = this.lastTrigger!;
    const capturedBaselineEpoch = this.baselineEpoch;
    let enteredRunning = false;

    try {
      const settings = await this.deps.cloudBackupSettingsRepo.getSettings();
      if (this.isJobStale(jobId, signal)) {
        return { status: "aborted" };
      }
      if (!settings.autoBackupEnabled) {
        return { status: "skipped-disabled" };
      }

      if (settings.lastSuccessAt !== null) {
        const elapsed = this.now() - settings.lastSuccessAt;
        const remainingMs = Math.min(
          this.minIntervalMs,
          Math.max(0, this.minIntervalMs - elapsed),
        );
        if (remainingMs > 0) {
          scheduleTrailing(remainingMs);
          return { status: "skipped-paused" };
        }
      }

      if (!isStorageHealthy(this.deps.getStorageHealth())) {
        this.logger.info(
          "backup",
          "Auto backup skipped",
          `kind=auto trigger=${trigger} reason=STORAGE_UNHEALTHY`,
        );
        return { status: "skipped-unhealthy", errorCode: "STORAGE_UNHEALTHY" };
      }

      const capturedMutationSeq = this.mutationSeq;
      const rawSource = await this.deps.readBackupSource();
      if (this.isJobStale(jobId, signal)) {
        return { status: "aborted" };
      }
      const extracted = extractBackupData(
        rawSource,
        settings.includeSecretWings,
      );
      if (isExtractedDbEmpty(extracted)) {
        this.logger.info(
          "backup",
          "Auto backup skipped",
          `kind=auto trigger=${trigger} reason=EMPTY_DB_SKIPPED`,
        );
        return { status: "skipped-empty-db", errorCode: "EMPTY_DB_SKIPPED" };
      }

      if (settings.lastSuccessContentHash === null) {
        const blocked = await this.checkBaselineAutoBackupAllowed(
          jobId,
          trigger,
          capturedMutationSeq,
          signal,
        );
        if (blocked !== null) {
          return blocked;
        }
      }

      const createdAt = this.now();
      const payload = await buildBackupPayload({
        data: extracted.data,
        includesSecretWings: settings.includeSecretWings,
        appVersion: this.deps.appVersion,
        kind: "auto",
        createdAt,
      });
      if (this.isJobStale(jobId, signal)) {
        return { status: "aborted" };
      }

      if (
        settings.lastSuccessContentHash !== null &&
        payload.contentHash === settings.lastSuccessContentHash
      ) {
        if (this.mutationSeq === capturedMutationSeq) {
          this.hasPendingAutoBackup = false;
          this.pendingRescheduleAfterJob = false;
        }
        this.logger.info(
          "backup",
          "Auto backup skipped (unchanged)",
          `kind=auto trigger=${trigger} ${formatCounts(extracted.counts)} reason=skipped-unchanged`,
        );
        return { status: "skipped-unchanged" };
      }

      enteredRunning = true;
      this.updateSnapshot({
        phase: "running",
        activeKind: "auto",
        errorCode: null,
        errorMessage: null,
      });

      const rawJson = JSON.stringify(payload);
      const rawBytes = new TextEncoder().encode(rawJson).byteLength;
      const gzipBytes = await compressBackupText(rawJson);
      if (this.isJobStale(jobId, signal)) {
        return { status: "aborted" };
      }

      const uploaded = await this.uploadAndFinalize({
        jobId,
        kind: "auto",
        trigger,
        startedAt,
        createdAt,
        capturedMutationSeq,
        capturedBaselineEpoch,
        includesSecretWings: settings.includeSecretWings,
        extracted,
        payload,
        gzipBytes,
        rawBytes,
        signal,
      });
      if (uploaded === null) {
        this.resetRunningSnapshotIfCurrent(jobId);
        return { status: "aborted" };
      }
      return { status: "uploaded", metadata: uploaded };
    } catch (error) {
      if (isAbortError(error) || signal.aborted) {
        if (enteredRunning) {
          this.resetRunningSnapshotIfCurrent(jobId);
        }
        return { status: "aborted" };
      }
      const errorCode = toBackupErrorCode(error);
      this.logger.warn(
        "backup",
        "Auto backup failed",
        `kind=auto trigger=${trigger} errorCode=${errorCode}`,
      );
      if (enteredRunning) {
        this.resetRunningSnapshotIfCurrent(jobId);
      }
      return { status: "error", errorCode };
    }
  }

  private async runManualJob(
    jobId: number,
    signal: AbortSignal,
  ): Promise<CloudBackupRunResult> {
    const startedAt = this.now();
    const capturedBaselineEpoch = this.baselineEpoch;
    this.updateSnapshot({
      phase: "running",
      activeKind: "manual",
      errorCode: null,
      errorMessage: null,
    });

    try {
      if (!isStorageHealthy(this.deps.getStorageHealth())) {
        const errorCode: CloudBackupErrorCode = "STORAGE_UNHEALTHY";
        this.logger.warn(
          "backup",
          "Manual backup skipped",
          `kind=manual reason=${errorCode}`,
        );
        this.reportManualErrorSnapshot(jobId, errorCode);
        return { status: "skipped-unhealthy", errorCode };
      }

      const settings = await this.deps.cloudBackupSettingsRepo.getSettings();
      if (this.isJobStale(jobId, signal)) {
        this.resetRunningSnapshotIfCurrent(jobId);
        return { status: "aborted" };
      }
      const capturedMutationSeq = this.mutationSeq;
      const rawSource = await this.deps.readBackupSource();
      if (this.isJobStale(jobId, signal)) {
        this.resetRunningSnapshotIfCurrent(jobId);
        return { status: "aborted" };
      }
      const extracted = extractBackupData(
        rawSource,
        settings.includeSecretWings,
      );
      if (isExtractedDbEmpty(extracted)) {
        const errorCode: CloudBackupErrorCode = "EMPTY_DB_SKIPPED";
        this.logger.info(
          "backup",
          "Manual backup skipped",
          `kind=manual reason=${errorCode}`,
        );
        this.reportManualErrorSnapshot(jobId, errorCode);
        return { status: "skipped-empty-db", errorCode };
      }

      const createdAt = this.now();
      const payload = await buildBackupPayload({
        data: extracted.data,
        includesSecretWings: settings.includeSecretWings,
        appVersion: this.deps.appVersion,
        kind: "manual",
        createdAt,
      });
      if (this.isJobStale(jobId, signal)) {
        this.resetRunningSnapshotIfCurrent(jobId);
        return { status: "aborted" };
      }
      const rawJson = JSON.stringify(payload);
      const rawBytes = new TextEncoder().encode(rawJson).byteLength;
      const gzipBytes = await compressBackupText(rawJson);
      if (this.isJobStale(jobId, signal)) {
        this.resetRunningSnapshotIfCurrent(jobId);
        return { status: "aborted" };
      }
      const uploaded = await this.uploadAndFinalize({
        jobId,
        kind: "manual",
        trigger: null,
        startedAt,
        createdAt,
        capturedMutationSeq,
        capturedBaselineEpoch,
        includesSecretWings: settings.includeSecretWings,
        extracted,
        payload,
        gzipBytes,
        rawBytes,
        signal,
      });
      if (uploaded === null) {
        this.resetRunningSnapshotIfCurrent(jobId);
        return { status: "aborted" };
      }
      return { status: "uploaded", metadata: uploaded };
    } catch (error) {
      if (isAbortError(error) || signal.aborted) {
        this.resetRunningSnapshotIfCurrent(jobId);
        return { status: "aborted" };
      }
      const errorCode = toBackupErrorCode(error);
      this.logger.error(
        "backup",
        "Manual backup failed",
        `kind=manual errorCode=${errorCode}`,
      );
      this.reportManualErrorSnapshot(jobId, errorCode);
      return { status: "error", errorCode };
    }
  }
}

export class NoopCloudBackupScheduler implements CloudBackupScheduler {
  getSnapshot(): CloudBackupProgressSnapshot {
    return cloneSnapshot(INITIAL_SNAPSHOT);
  }

  subscribeProgress(
    _listener: (snapshot: CloudBackupProgressSnapshot) => void,
  ): () => void {
    void _listener;
    return () => undefined;
  }

  pause(_reason: CloudBackupPauseReason): void {
    void _reason;
  }

  resume(_reason: CloudBackupPauseReason): void {
    void _reason;
  }

  requestAutoBackup(_trigger: CloudBackupAutoTrigger): void {
    void _trigger;
  }

  notifyDataChanged(): void {}

  async runManualBackup(): Promise<CloudBackupRunResult> {
    return { status: "skipped-disabled" };
  }

  dispose(): void {}

  async resetForTest(): Promise<void> {
    return undefined;
  }

  async waitForIdle(): Promise<void> {
    return undefined;
  }

  async applyRestoredBaseline(_input: RecordBackupSuccessInput): Promise<void> {
    void _input;
    return undefined;
  }

  async clearLastSuccess(_options?: {
    readonly onlyIfIdle?: boolean;
  }): Promise<void> {
    void _options;
    return undefined;
  }
}
