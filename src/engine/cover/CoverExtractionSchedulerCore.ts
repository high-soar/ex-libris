import type { GoogleAuthBridge } from "../../bridges/oauth/types";
import { diagnosticLogger } from "../../diagnostics/diagnosticLogger";
import type { DiagnosticLogger } from "../../diagnostics/types";
import {
  resolveRepresentativeVolumeNonEmpty,
  sortSeriesItems,
  type SortableSeriesFields,
} from "../../shared/bookshelf/seriesOrdering";
import type { DriveSyncRootsRepository } from "../../storage/repositories/driveSyncRootsRepository";
import type { SeriesRepository } from "../../storage/repositories/seriesRepository";
import {
  compareVolumesForDisplay,
  type VolumesRepository,
} from "../../storage/repositories/volumesRepository";
import type { ZipIndexCacheRepository } from "../../storage/repositories/zipIndexCacheRepository";
import type { SeriesRecord, VolumeRecord } from "../../storage/types";
import { ENGINE_BUDGETS } from "../constants";
import type { RandomAccessReader, ZipPageEntry } from "../types";
import { ZipArchiveError, isAbortError } from "../zip/errors";
import { validateZipIndexEntries } from "../zip/zipIndexValidation";
import { parseZipDirectory, readCompressedPageSlice } from "../zip/zipParser";
import type {
  CoverExtractionPauseReason,
  CoverExtractionPhase,
  CoverExtractionProgressSnapshot,
  CoverExtractionScheduler,
  CoverExtractionVolumeUpdateEvent,
  CoverViewportScreenKey,
  CoverWorkerClientHandle,
  EncodeCoverWebpResult,
} from "./types";

export interface CoverExtractionSchedulerDeps {
  readonly driveSyncRootsRepo: Pick<DriveSyncRootsRepository, "listActive">;
  readonly seriesRepo: Pick<SeriesRepository, "listActive">;
  readonly volumesRepo: Pick<
    VolumesRepository,
    | "getById"
    | "listVisibleByEnabledRoots"
    | "saveCoverReady"
    | "saveCoverError"
    | "resetErrorCoversToPending"
    | "resetSeriesCoversToPending"
  >;
  readonly zipIndexCacheRepo: ZipIndexCacheRepository;
  readonly googleAuthBridge: Pick<GoogleAuthBridge, "getCachedSession">;
  readonly createRangeReader: (volume: VolumeRecord) => RandomAccessReader;
  readonly createWorkerClient: () => CoverWorkerClientHandle;
  readonly logger?: DiagnosticLogger;
  readonly now?: () => number;
  readonly sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
}

interface ActiveCoverTask {
  readonly volumeId: string;
  readonly seriesId: string;
  readonly epoch: number;
  readonly controller: AbortController;
}

interface QueuedEncodeRequest {
  readonly signal: AbortSignal;
  readonly compressedSlice: Uint8Array;
  readonly compressionMethod: ZipPageEntry["compressionMethod"];
  readonly expectedUncompressedSize: number;
  readonly cropMode: VolumeRecord["coverCropMode"];
  readonly onAbort: () => void;
  readonly resolve: (result: EncodeCoverWebpResult) => void;
  readonly reject: (error: unknown) => void;
}

const EMPTY_SNAPSHOT: CoverExtractionProgressSnapshot = {
  phase: "idle",
  totalCount: 0,
  readyCount: 0,
  pendingCount: 0,
  errorCount: 0,
  activeVolumeId: null,
  pauseReasons: [],
};

const BG_MIN_INTERVAL_MS = Math.ceil(
  1_000 / ENGINE_BUDGETS.COVER_BG_MAX_PER_SECOND,
);

export function defaultAbortableSleep(
  ms: number,
  signal: AbortSignal,
): Promise<void> {
  if (ms <= 0 || signal.aborted) {
    return Promise.resolve();
  }
  return new Promise<void>((resolve) => {
    const onAbort = () => {
      clearTimeout(timerId);
      resolve();
    };
    const timerId = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    signal.addEventListener("abort", onAbort, { once: true });
  });
}

function buildZipIndexCacheKey(volume: VolumeRecord): string {
  return `gdrive:${volume.driveFileId}:${volume.md5Checksum ?? volume.fileSize}`;
}

function formatErrorDetail(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isTransientNetworkError(error: unknown): boolean {
  if (!(error instanceof ZipArchiveError) || error.code !== "READ_ERROR") {
    return false;
  }
  if (error.isRateLimited === true || error.isUnauthorized === true) {
    return false;
  }
  if (error.httpStatus === undefined) {
    return true;
  }
  return error.httpStatus >= 500 && error.httpStatus < 600;
}

interface OrderedSeriesCoverEntry extends SortableSeriesFields {
  readonly representativeVolume: VolumeRecord;
  readonly sortedVolumes: readonly VolumeRecord[];
}

function buildPriorityOrder(
  activeSeries: readonly SeriesRecord[],
  visibleVolumes: readonly VolumeRecord[],
): {
  readonly representativeIds: string[];
  readonly otherIds: string[];
} {
  const volumesBySeries = new Map<string, VolumeRecord[]>();
  for (const volume of visibleVolumes) {
    const bucket = volumesBySeries.get(volume.seriesId);
    if (bucket) {
      bucket.push(volume);
    } else {
      volumesBySeries.set(volume.seriesId, [volume]);
    }
  }

  const unorderedEntries: OrderedSeriesCoverEntry[] = [];
  for (const series of activeSeries) {
    const seriesVolumes = volumesBySeries.get(series.id);
    if (seriesVolumes === undefined) {
      continue;
    }
    const sortedVolumes = [...seriesVolumes].sort(compareVolumesForDisplay) as [
      VolumeRecord,
      ...VolumeRecord[],
    ];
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
      representativeVolume: resolveRepresentativeVolumeNonEmpty(
        series,
        sortedVolumes,
      ),
      sortedVolumes,
    });
  }

  const seriesItems = sortSeriesItems(unorderedEntries, "lastReadDesc");

  const representativeIds: string[] = [];
  const otherIds: string[] = [];
  const placedIds = new Set<string>();

  for (const item of seriesItems) {
    const rep = item.representativeVolume;
    if (rep.coverStatus === "pending") {
      representativeIds.push(rep.id);
      placedIds.add(rep.id);
    }
  }

  for (const item of seriesItems) {
    for (const volume of item.sortedVolumes) {
      if (volume.coverStatus === "pending" && !placedIds.has(volume.id)) {
        otherIds.push(volume.id);
        placedIds.add(volume.id);
      }
    }
  }

  const orphanPending = visibleVolumes
    .filter(
      (volume) => volume.coverStatus === "pending" && !placedIds.has(volume.id),
    )
    .sort(compareVolumesForDisplay);
  for (const volume of orphanPending) {
    otherIds.push(volume.id);
    placedIds.add(volume.id);
  }

  return { representativeIds, otherIds };
}

export class CoverExtractionSchedulerCore implements CoverExtractionScheduler {
  private readonly deps: CoverExtractionSchedulerDeps;
  private readonly logger: DiagnosticLogger;
  private readonly now: () => number;
  private readonly sleep: (ms: number, signal: AbortSignal) => Promise<void>;

  private readonly pauseReasons = new Set<CoverExtractionPauseReason>();
  private readonly viewportByScreen = new Map<
    CoverViewportScreenKey,
    ReadonlySet<string>
  >();
  private readonly progressListeners = new Set<
    (snapshot: CoverExtractionProgressSnapshot) => void
  >();
  private readonly volumeListeners = new Set<
    (event: CoverExtractionVolumeUpdateEvent) => void
  >();
  private readonly activeTasks = new Map<string, ActiveCoverTask>();
  private readonly encodeQueue = new Set<QueuedEncodeRequest>();

  private enabledRootIds = new Set<string>();
  private pendingVolumesById = new Map<string, VolumeRecord>();
  private representativeOrder: string[] = [];
  private otherOrder: string[] = [];
  private representativeSet = new Set<string>();

  private viewportHighQueue: string[] = [];
  private backgroundRepQueue: string[] = [];
  private backgroundOtherQueue: string[] = [];

  private effectiveConcurrency: number =
    ENGINE_BUDGETS.COVER_BG_MAX_CONCURRENCY;
  private rateLimitCooldownStage = 0;
  private consecutiveRateLimitSuccesses = 0;
  private transientErrorAttempts = 0;
  private transientSuspended = false;
  private pendingBackoffMs: number | null = null;
  private encodeInFlight = false;

  private readyCount = 0;
  private pendingCount = 0;
  private errorCount = 0;
  private phase: CoverExtractionPhase = "idle";
  private lastBackgroundStartAt: number | null = null;

  private schedulerEpoch = 0;
  private stateMutationSeq = 0;
  private throttleAbortController: AbortController | null = null;
  private backoffAbortController: AbortController | null = null;
  private loopWakeResolve: (() => void) | null = null;
  private loopPromise: Promise<void> | null = null;
  private syncPromise: Promise<void> | null = null;
  private resyncRequested = false;
  private workerClient: CoverWorkerClientHandle | null = null;
  private disposed = false;

  constructor(deps: CoverExtractionSchedulerDeps) {
    this.deps = deps;
    this.logger = deps.logger ?? diagnosticLogger;
    this.now = deps.now ?? Date.now;
    this.sleep = deps.sleep ?? defaultAbortableSleep;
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

  private hasQueuedWork(): boolean {
    return (
      this.viewportHighQueue.length > 0 ||
      this.backgroundRepQueue.length > 0 ||
      this.backgroundOtherQueue.length > 0
    );
  }

  private wakeLoop(): void {
    if (this.loopWakeResolve !== null) {
      const resolve = this.loopWakeResolve;
      this.loopWakeResolve = null;
      resolve();
    }
  }

  private waitForLoopSignal(): Promise<void> {
    return new Promise<void>((resolve) => {
      this.loopWakeResolve = resolve;
    });
  }

  private abortThrottleSleep(): void {
    if (this.throttleAbortController !== null) {
      this.throttleAbortController.abort();
      this.throttleAbortController = null;
    }
  }

  private abortBackoffSleep(): void {
    if (this.backoffAbortController !== null) {
      this.backoffAbortController.abort();
      this.backoffAbortController = null;
    }
  }

  private abortTaskById(volumeId: string): void {
    const task = this.activeTasks.get(volumeId);
    if (task !== undefined) {
      this.activeTasks.delete(volumeId);
      task.controller.abort();
      this.wakeLoop();
    }
  }

  private abortAllActiveTasks(requeue: boolean): void {
    const tasks = [...this.activeTasks.values()];
    this.activeTasks.clear();
    for (const task of tasks) {
      task.controller.abort();
    }
    if (requeue) {
      for (let i = tasks.length - 1; i >= 0; i -= 1) {
        this.requeueFront(tasks[i].volumeId);
      }
    }
  }

  private interruptEpochAndTasks(requeue: boolean): void {
    this.schedulerEpoch += 1;
    this.pendingBackoffMs = null;
    this.abortAllActiveTasks(requeue);
    this.abortThrottleSleep();
    this.abortBackoffSleep();
    this.wakeLoop();
  }

  private cancelPendingBackoff(): void {
    if (this.phase === "backoff" || this.pendingBackoffMs !== null) {
      this.schedulerEpoch += 1;
      this.pendingBackoffMs = null;
      this.abortBackoffSleep();
      this.phase = "idle";
    }
  }

  private clearTransientSuspension(): void {
    if (this.transientSuspended) {
      this.transientSuspended = false;
      this.rateLimitCooldownStage = 0;
    }
    this.transientErrorAttempts = 0;
  }

  private recordRateLimitRecoverySuccess(): void {
    this.rateLimitCooldownStage = 0;
    if (this.effectiveConcurrency < ENGINE_BUDGETS.COVER_BG_MAX_CONCURRENCY) {
      this.consecutiveRateLimitSuccesses += 1;
      if (
        this.consecutiveRateLimitSuccesses >=
        ENGINE_BUDGETS.COVER_RATE_LIMIT_RECOVERY_SUCCESSES
      ) {
        this.effectiveConcurrency = ENGINE_BUDGETS.COVER_BG_MAX_CONCURRENCY;
        this.consecutiveRateLimitSuccesses = 0;
      }
    }
  }

  private clearActiveTask(task: ActiveCoverTask): void {
    if (this.activeTasks.get(task.volumeId) === task) {
      this.activeTasks.delete(task.volumeId);
    }
  }

  private isTaskStillCurrent(epoch: number, signal: AbortSignal): boolean {
    return !this.disposed && epoch === this.schedulerEpoch && !signal.aborted;
  }

  private assertTaskActive(epoch: number, signal: AbortSignal): void {
    if (!this.isTaskStillCurrent(epoch, signal)) {
      throw new DOMException("Aborted", "AbortError");
    }
  }

  private handlePersistenceFailure(
    task: ActiveCoverTask,
    message: string,
    saveError: unknown,
  ): boolean {
    if (!this.isTaskStillCurrent(task.epoch, task.controller.signal)) {
      return false;
    }
    this.clearActiveTask(task);
    this.stateMutationSeq += 1;
    this.logger.error("cover", message, formatErrorDetail(saveError));
    this.transientErrorAttempts = 0;
    this.pendingVolumesById.delete(task.volumeId);
    this.pendingCount = this.pendingVolumesById.size;
    return true;
  }

  private computePhase(): CoverExtractionPhase {
    if (this.pauseReasons.size > 0) {
      return this.pendingCount > 0 ? "paused" : "idle";
    }
    if (this.phase === "backoff") {
      return "backoff";
    }
    if (this.transientSuspended) {
      return "idle";
    }
    if (this.activeTasks.size > 0 || this.hasQueuedWork()) {
      return "running";
    }
    return "idle";
  }

  private buildSnapshot(): CoverExtractionProgressSnapshot {
    const phase = this.computePhase();
    return {
      phase,
      totalCount: this.readyCount + this.pendingCount + this.errorCount,
      readyCount: this.readyCount,
      pendingCount: this.pendingCount,
      errorCount: this.errorCount,
      activeVolumeId: this.activeTasks.keys().next().value ?? null,
      pauseReasons: [...this.pauseReasons],
    };
  }

  private emitProgress(): void {
    const snapshot = this.buildSnapshot();
    for (const listener of [...this.progressListeners]) {
      listener(snapshot);
    }
  }

  private emitVolumeUpdated(event: CoverExtractionVolumeUpdateEvent): void {
    for (const listener of [...this.volumeListeners]) {
      listener(event);
    }
  }

  private rebuildQueuesFromOrders(): void {
    const activeViewportIds = this.getActiveViewportIds();
    const nextHigh: string[] = [];
    const nextBgRep: string[] = [];
    const nextBgOther: string[] = [];

    for (const id of this.representativeOrder) {
      if (this.activeTasks.has(id) || !this.pendingVolumesById.has(id)) {
        continue;
      }
      if (activeViewportIds.has(id)) {
        nextHigh.push(id);
      } else {
        nextBgRep.push(id);
      }
    }

    for (const id of this.otherOrder) {
      if (this.activeTasks.has(id) || !this.pendingVolumesById.has(id)) {
        continue;
      }
      if (activeViewportIds.has(id)) {
        nextHigh.push(id);
      } else {
        nextBgOther.push(id);
      }
    }

    this.viewportHighQueue = nextHigh;
    this.backgroundRepQueue = nextBgRep;
    this.backgroundOtherQueue = nextBgOther;
  }

  private requeueFront(volumeId: string): void {
    const activeViewportIds = this.getActiveViewportIds();
    if (activeViewportIds.has(volumeId)) {
      this.viewportHighQueue.unshift(volumeId);
      return;
    }
    if (this.representativeSet.has(volumeId)) {
      this.backgroundRepQueue.unshift(volumeId);
      return;
    }
    this.backgroundOtherQueue.unshift(volumeId);
  }

  private ensureWorkerClient(): CoverWorkerClientHandle {
    if (this.workerClient !== null && this.workerClient.isBroken()) {
      this.workerClient.dispose();
      this.workerClient = null;
    }
    if (this.workerClient === null) {
      this.workerClient = this.deps.createWorkerClient();
    }
    return this.workerClient;
  }

  private enqueueEncodeCoverWebp(
    epoch: number,
    signal: AbortSignal,
    compressedSlice: Uint8Array,
    compressionMethod: ZipPageEntry["compressionMethod"],
    expectedUncompressedSize: number,
    cropMode: VolumeRecord["coverCropMode"],
  ): Promise<EncodeCoverWebpResult> {
    this.assertTaskActive(epoch, signal);

    return new Promise<EncodeCoverWebpResult>((resolve, reject) => {
      const onAbort = () => {
        this.encodeQueue.delete(entry);
        reject(new DOMException("Aborted", "AbortError"));
      };
      const entry: QueuedEncodeRequest = {
        signal,
        compressedSlice,
        compressionMethod,
        expectedUncompressedSize,
        cropMode,
        onAbort,
        resolve,
        reject,
      };
      signal.addEventListener("abort", onAbort, { once: true });
      this.encodeQueue.add(entry);
      this.drainEncodeQueue();
    });
  }

  private drainEncodeQueue(): void {
    while (!this.encodeInFlight) {
      const next = this.encodeQueue.values().next().value;
      if (next === undefined) {
        return;
      }
      this.encodeQueue.delete(next);
      next.signal.removeEventListener("abort", next.onAbort);
      this.encodeInFlight = true;

      let encodePromise: Promise<EncodeCoverWebpResult>;
      try {
        const workerClient = this.ensureWorkerClient();
        encodePromise = workerClient.api.encodeCoverWebp(
          next.compressedSlice,
          next.compressionMethod,
          {
            expectedUncompressedSize: next.expectedUncompressedSize,
            cropMode: next.cropMode,
          },
        );
      } catch (syncError) {
        this.encodeInFlight = false;
        next.reject(syncError);
        continue;
      }

      void encodePromise.then(
        (result) => {
          this.encodeInFlight = false;
          next.resolve(result);
          this.drainEncodeQueue();
        },
        (error) => {
          this.encodeInFlight = false;
          next.reject(error);
          this.drainEncodeQueue();
        },
      );
    }
  }

  private ensureLoopRunning(): void {
    if (
      this.disposed ||
      this.transientSuspended ||
      this.pauseReasons.size > 0 ||
      this.loopPromise !== null ||
      (!this.hasQueuedWork() && this.activeTasks.size === 0)
    ) {
      return;
    }
    const loopEpoch = this.schedulerEpoch;
    const promise = this.runLoop(loopEpoch)
      .catch((error) => {
        this.logger.error(
          "cover",
          "表紙抽出スケジューラループで予期しないエラーが発生しました",
          formatErrorDetail(error),
        );
      })
      .finally(() => {
        if (this.loopPromise === promise) {
          this.loopPromise = null;
        }
        if (
          !this.disposed &&
          !this.transientSuspended &&
          this.pauseReasons.size === 0 &&
          (this.hasQueuedWork() || this.activeTasks.size > 0)
        ) {
          this.ensureLoopRunning();
        } else {
          this.phase = "idle";
          this.emitProgress();
        }
      });
    this.loopPromise = promise;
  }

  private shiftNextVolumeId(): string {
    if (this.viewportHighQueue.length > 0) {
      return this.viewportHighQueue.shift()!;
    }
    if (this.backgroundRepQueue.length > 0) {
      return this.backgroundRepQueue.shift()!;
    }
    return this.backgroundOtherQueue.shift()!;
  }

  private launchVolumeTask(volume: VolumeRecord): void {
    const epoch = this.schedulerEpoch;
    const controller = new AbortController();
    this.lastBackgroundStartAt = this.now();

    const task: ActiveCoverTask = {
      volumeId: volume.id,
      seriesId: volume.seriesId,
      epoch,
      controller,
    };
    this.activeTasks.set(volume.id, task);
    this.phase = "running";
    this.emitProgress();

    void this.runVolumeTask(task);
  }

  private async runVolumeTask(task: ActiveCoverTask): Promise<void> {
    const shouldEmitProgress = await this.executeVolumeExtraction(task);
    this.clearActiveTask(task);
    if (shouldEmitProgress) {
      this.emitProgress();
    }
    this.wakeLoop();
  }

  private async runLoop(loopEpoch: number): Promise<void> {
    while (
      !this.disposed &&
      !this.transientSuspended &&
      this.pauseReasons.size === 0 &&
      loopEpoch === this.schedulerEpoch
    ) {
      if (this.pendingBackoffMs !== null) {
        const backoffMs = this.pendingBackoffMs;
        this.pendingBackoffMs = null;
        this.phase = "backoff";
        this.emitProgress();
        const backoffCtrl = new AbortController();
        this.backoffAbortController = backoffCtrl;
        await this.sleep(backoffMs, backoffCtrl.signal);
        if (this.backoffAbortController === backoffCtrl) {
          this.backoffAbortController = null;
        }
        this.phase = "idle";
        continue;
      }

      if (
        this.activeTasks.size >= this.effectiveConcurrency ||
        !this.hasQueuedWork()
      ) {
        if (this.activeTasks.size === 0) {
          break;
        }
        await this.waitForLoopSignal();
        continue;
      }

      if (this.viewportHighQueue.length === 0) {
        const waitMs =
          this.lastBackgroundStartAt === null
            ? 0
            : Math.max(
                0,
                this.lastBackgroundStartAt + BG_MIN_INTERVAL_MS - this.now(),
              );
        if (waitMs > 0) {
          const throttleCtrl = new AbortController();
          this.throttleAbortController = throttleCtrl;
          await this.sleep(waitMs, throttleCtrl.signal);
          if (this.throttleAbortController === throttleCtrl) {
            this.throttleAbortController = null;
          }
          if (
            this.disposed ||
            this.transientSuspended ||
            this.pauseReasons.size > 0 ||
            loopEpoch !== this.schedulerEpoch ||
            !this.hasQueuedWork() ||
            this.viewportHighQueue.length > 0 ||
            throttleCtrl.signal.aborted
          ) {
            continue;
          }
        }
      }

      const nextVolumeId = this.shiftNextVolumeId();
      const nextVolume = this.pendingVolumesById.get(nextVolumeId)!;
      this.launchVolumeTask(nextVolume);
    }
  }

  private async extractAndEncode(
    volume: VolumeRecord,
    reader: RandomAccessReader,
    entries: readonly ZipPageEntry[],
    signal: AbortSignal,
    epoch: number,
  ): Promise<EncodeCoverWebpResult> {
    const targetEntry = entries[volume.coverPageIndex];
    if (targetEntry === undefined) {
      throw new Error(
        `coverPageIndex(${volume.coverPageIndex})がアーカイブのページ数(${entries.length})を超過しています`,
      );
    }

    const compressedSlice = await readCompressedPageSlice(
      reader,
      targetEntry,
      signal,
    );
    this.assertTaskActive(epoch, signal);

    const encoded = await this.enqueueEncodeCoverWebp(
      epoch,
      signal,
      compressedSlice,
      targetEntry.compressionMethod,
      targetEntry.uncompressedSize,
      volume.coverCropMode,
    );
    this.assertTaskActive(epoch, signal);

    return encoded;
  }

  private handleRateLimit(): void {
    this.effectiveConcurrency = 1;
    this.consecutiveRateLimitSuccesses = 0;
    this.transientErrorAttempts = 0;
    this.interruptEpochAndTasks(true);

    if (
      this.rateLimitCooldownStage <
      ENGINE_BUDGETS.COVER_RATE_LIMIT_COOLDOWN_MS.length
    ) {
      this.rateLimitCooldownStage += 1;
      const cooldownMs =
        ENGINE_BUDGETS.COVER_RATE_LIMIT_COOLDOWN_MS[
          this.rateLimitCooldownStage - 1
        ];
      this.logger.warn(
        "cover",
        "表紙抽出でレート制限を検知したため並列数を1へ減速しクールダウン待機します",
        `stage=${this.rateLimitCooldownStage}, cooldownMs=${cooldownMs}, concurrency=${this.effectiveConcurrency}`,
      );
      this.pendingBackoffMs = cooldownMs;
      return;
    }

    this.logger.warn(
      "cover",
      "表紙抽出のレート制限クールダウン上限を超過したため一時待機停止します（pending維持）",
      "reason=rate-limit-exhausted",
    );
    this.transientSuspended = true;
    this.phase = "idle";
    this.emitProgress();
  }

  private handleTransientNetworkError(volumeId: string, error: unknown): void {
    this.interruptEpochAndTasks(true);

    if (
      this.transientErrorAttempts < ENGINE_BUDGETS.COVER_RATE_LIMIT_MAX_RETRIES
    ) {
      const backoffMs =
        ENGINE_BUDGETS.COVER_RATE_LIMIT_BASE_BACKOFF_MS *
        2 ** this.transientErrorAttempts;
      this.transientErrorAttempts += 1;
      this.pendingBackoffMs = backoffMs;
      return;
    }

    this.logger.warn(
      "cover",
      `一時的な通信障害が継続しているため表紙抽出を待機停止します（pending維持）: volumeId=${volumeId}`,
      formatErrorDetail(error),
    );
    this.transientErrorAttempts = 0;
    this.transientSuspended = true;
    this.phase = "idle";
    this.emitProgress();
  }

  private async executeVolumeExtraction(
    task: ActiveCoverTask,
  ): Promise<boolean> {
    const { volumeId, epoch } = task;
    const signal = task.controller.signal;
    let latest: VolumeRecord | null = null;

    try {
      latest = await this.deps.volumesRepo.getById(volumeId);
      this.assertTaskActive(epoch, signal);

      if (
        latest === null ||
        latest.coverStatus !== "pending" ||
        latest.isTrashed !== 0 ||
        !this.enabledRootIds.has(latest.rootFolderId)
      ) {
        this.clearActiveTask(task);
        this.pendingVolumesById.delete(volumeId);
        this.pendingCount = this.pendingVolumesById.size;
        return true;
      }

      const reader = this.deps.createRangeReader(latest);
      const isExactSizeReader = reader.totalSize === latest.fileSize;
      const cacheKey = buildZipIndexCacheKey(latest);
      let fromIndexCache = false;
      let entries: readonly ZipPageEntry[];

      const cachedEntries = isExactSizeReader
        ? await this.deps.zipIndexCacheRepo.get(cacheKey)
        : null;
      this.assertTaskActive(epoch, signal);

      if (cachedEntries !== null && validateZipIndexEntries(cachedEntries)) {
        entries = cachedEntries;
        fromIndexCache = true;
      } else {
        entries = await parseZipDirectory(reader, signal);
        this.assertTaskActive(epoch, signal);
        if (isExactSizeReader) {
          void this.deps.zipIndexCacheRepo
            .put(cacheKey, entries)
            .catch(() => undefined);
        }
      }

      let encoded: EncodeCoverWebpResult;
      try {
        encoded = await this.extractAndEncode(
          latest,
          reader,
          entries,
          signal,
          epoch,
        );
      } catch (extractError) {
        if (
          fromIndexCache &&
          extractError instanceof ZipArchiveError &&
          (extractError.code === "CORRUPT_ZIP" ||
            extractError.code === "DECODE_FAILED")
        ) {
          await this.deps.zipIndexCacheRepo.delete(cacheKey);
          this.assertTaskActive(epoch, signal);
          const freshEntries = await parseZipDirectory(reader, signal);
          this.assertTaskActive(epoch, signal);
          void this.deps.zipIndexCacheRepo
            .put(cacheKey, freshEntries)
            .catch(() => undefined);
          encoded = await this.extractAndEncode(
            latest,
            reader,
            freshEntries,
            signal,
            epoch,
          );
        } else {
          throw extractError;
        }
      }

      let saved: VolumeRecord | null;
      try {
        saved = await this.deps.volumesRepo.saveCoverReady({
          volumeId: latest.id,
          expectedMd5Checksum: latest.md5Checksum,
          expectedFileSize: latest.fileSize,
          expectedCoverCropMode: latest.coverCropMode,
          expectedCoverPageIndex: latest.coverPageIndex,
          coverBlob: encoded.blob,
        });
      } catch (saveError) {
        return this.handlePersistenceFailure(
          task,
          `表紙WebPの保存に失敗したため当該セッションではスキップします: volumeId=${volumeId}`,
          saveError,
        );
      }
      if (!this.isTaskStillCurrent(epoch, signal)) {
        return false;
      }

      this.clearActiveTask(task);
      this.stateMutationSeq += 1;
      this.transientErrorAttempts = 0;
      this.pendingVolumesById.delete(volumeId);
      this.pendingCount = this.pendingVolumesById.size;

      if (saved !== null) {
        this.readyCount += 1;
        this.recordRateLimitRecoverySuccess();
        this.emitVolumeUpdated({
          volumeId: saved.id,
          seriesId: saved.seriesId,
          coverStatus: "ready",
          coverBlob: saved.coverBlob,
          coverUpdatedAt: saved.coverUpdatedAt,
        });
      }
      return true;
    } catch (error) {
      if (!this.isTaskStillCurrent(epoch, signal)) {
        return false;
      }

      if (isAbortError(error)) {
        this.clearActiveTask(task);
        this.requeueFront(volumeId);
        return false;
      }

      if (error instanceof ZipArchiveError && error.isRateLimited === true) {
        this.handleRateLimit();
        return false;
      }

      if (
        error instanceof ZipArchiveError &&
        error.isUnauthorized === true &&
        (this.deps.googleAuthBridge.getCachedSession() === null ||
          error.httpStatus !== 401)
      ) {
        this.pause("unauthenticated");
        return false;
      }

      if (isTransientNetworkError(error)) {
        this.handleTransientNetworkError(volumeId, error);
        return false;
      }

      this.logger.warn(
        "cover",
        `表紙抽出に失敗したためエラーとして確定します: volumeId=${volumeId}`,
        formatErrorDetail(error),
      );
      this.transientErrorAttempts = 0;

      if (latest !== null) {
        let saved: VolumeRecord | null;
        try {
          saved = await this.deps.volumesRepo.saveCoverError({
            volumeId: latest.id,
            expectedMd5Checksum: latest.md5Checksum,
            expectedFileSize: latest.fileSize,
            expectedCoverCropMode: latest.coverCropMode,
            expectedCoverPageIndex: latest.coverPageIndex,
          });
        } catch (saveError) {
          return this.handlePersistenceFailure(
            task,
            `表紙抽出エラー状態の保存に失敗しました: volumeId=${volumeId}`,
            saveError,
          );
        }
        if (!this.isTaskStillCurrent(epoch, signal)) {
          return false;
        }
        this.clearActiveTask(task);
        this.stateMutationSeq += 1;
        this.pendingVolumesById.delete(volumeId);
        this.pendingCount = this.pendingVolumesById.size;
        if (saved !== null) {
          this.errorCount += 1;
          this.emitVolumeUpdated({
            volumeId: saved.id,
            seriesId: saved.seriesId,
            coverStatus: "error",
            coverBlob: null,
            coverUpdatedAt: saved.coverUpdatedAt,
          });
        }
      } else {
        this.clearActiveTask(task);
        this.pendingVolumesById.delete(volumeId);
        this.pendingCount = this.pendingVolumesById.size;
      }
      return true;
    }
  }

  private async loadEnabledRootIds(): Promise<Set<string>> {
    const activeRoots = await this.deps.driveSyncRootsRepo.listActive();
    return new Set(
      activeRoots
        .filter((root) => root.enabled === 1)
        .map((root) => root.folderId),
    );
  }

  private emitPendingReset(volumes: readonly VolumeRecord[]): void {
    for (const volume of volumes) {
      this.emitVolumeUpdated({
        volumeId: volume.id,
        seriesId: volume.seriesId,
        coverStatus: "pending",
        coverBlob: null,
        coverUpdatedAt: null,
      });
    }
  }

  private async runSyncPass(): Promise<void> {
    if (this.deps.googleAuthBridge.getCachedSession() !== null) {
      this.pauseReasons.delete("unauthenticated");
    }

    const seqBefore = this.stateMutationSeq;
    let enabledRootIds: Set<string>;
    let visibleVolumes: readonly VolumeRecord[];
    let activeSeries: readonly SeriesRecord[];
    try {
      enabledRootIds = await this.loadEnabledRootIds();
      [visibleVolumes, activeSeries] = await Promise.all([
        this.deps.volumesRepo.listVisibleByEnabledRoots(enabledRootIds),
        this.deps.seriesRepo.listActive(),
      ]);
    } catch (error) {
      this.logger.error(
        "cover",
        "表紙抽出キューの同期に失敗しました",
        formatErrorDetail(error),
      );
      return;
    }

    if (this.disposed) {
      return;
    }

    if (this.stateMutationSeq !== seqBefore) {
      this.resyncRequested = true;
      return;
    }

    this.enabledRootIds = enabledRootIds;
    this.clearTransientSuspension();

    let ready = 0;
    let error = 0;
    const nextPendingMap = new Map<string, VolumeRecord>();
    for (const volume of visibleVolumes) {
      if (volume.coverStatus === "ready") {
        ready += 1;
      } else if (volume.coverStatus === "error") {
        error += 1;
      } else {
        nextPendingMap.set(volume.id, volume);
      }
    }

    for (const activeId of [...this.activeTasks.keys()]) {
      if (!nextPendingMap.has(activeId)) {
        this.abortTaskById(activeId);
      }
    }

    this.cancelPendingBackoff();

    const { representativeIds, otherIds } = buildPriorityOrder(
      activeSeries,
      visibleVolumes,
    );

    this.pendingVolumesById = nextPendingMap;
    this.representativeOrder = representativeIds;
    this.otherOrder = otherIds;
    this.representativeSet = new Set(representativeIds);
    this.readyCount = ready;
    this.pendingCount = nextPendingMap.size;
    this.errorCount = error;

    this.rebuildQueuesFromOrders();
    if (!this.hasQueuedWork()) {
      this.abortThrottleSleep();
    }
    this.emitProgress();
    this.wakeLoop();
    this.ensureLoopRunning();
  }

  syncQueue(): Promise<void> {
    if (this.disposed) {
      return Promise.resolve();
    }
    if (this.syncPromise !== null) {
      this.resyncRequested = true;
      return this.syncPromise;
    }

    const promise = (async () => {
      do {
        this.resyncRequested = false;
        await this.runSyncPass();
      } while (this.resyncRequested && !this.disposed);
    })().finally(() => {
      if (this.syncPromise === promise) {
        this.syncPromise = null;
      }
    });

    this.syncPromise = promise;
    return promise;
  }

  setViewportVolumeIds(
    screen: CoverViewportScreenKey,
    volumeIds: ReadonlySet<string>,
  ): void {
    if (this.disposed) {
      return;
    }
    this.viewportByScreen.set(screen, new Set(volumeIds));
    this.rebuildQueuesFromOrders();

    if (this.viewportHighQueue.length > 0) {
      this.abortThrottleSleep();
    }
  }

  pause(reason: CoverExtractionPauseReason): void {
    if (this.disposed) {
      return;
    }
    const added = !this.pauseReasons.has(reason);
    this.pauseReasons.add(reason);
    if (added) {
      this.interruptEpochAndTasks(true);
      this.phase = "idle";
      this.emitProgress();
    }
  }

  resume(reason: CoverExtractionPauseReason): void {
    if (this.disposed) {
      return;
    }
    const removed = this.pauseReasons.delete(reason);
    if (!removed) {
      return;
    }
    if (this.pauseReasons.size === 0) {
      this.clearTransientSuspension();
    }
    this.emitProgress();
    this.ensureLoopRunning();
  }

  async retryFailedCovers(options?: {
    readonly seriesId?: string;
  }): Promise<number> {
    if (this.disposed) {
      return 0;
    }
    let resetVolumes: readonly VolumeRecord[];
    try {
      const enabledRootIds = await this.loadEnabledRootIds();
      resetVolumes = await this.deps.volumesRepo.resetErrorCoversToPending({
        enabledRootIds,
        seriesId: options?.seriesId,
      });
    } catch (error) {
      this.logger.error(
        "cover",
        "エラー表紙の再試行リセットに失敗しました",
        formatErrorDetail(error),
      );
      return 0;
    }

    this.emitPendingReset(resetVolumes);
    await this.syncQueue();
    return resetVolumes.length;
  }

  async reextractSeriesCovers(seriesId: string): Promise<number> {
    if (this.disposed) {
      return 0;
    }
    for (const task of [...this.activeTasks.values()]) {
      if (task.seriesId === seriesId) {
        this.abortTaskById(task.volumeId);
      }
    }
    let resetVolumes: readonly VolumeRecord[];
    try {
      const enabledRootIds = await this.loadEnabledRootIds();
      resetVolumes = await this.deps.volumesRepo.resetSeriesCoversToPending({
        seriesId,
        enabledRootIds,
      });
    } catch (error) {
      this.logger.error(
        "cover",
        "作品の表紙一括再抽出リセットに失敗しました",
        formatErrorDetail(error),
      );
      return 0;
    }

    await this.notifyVolumesPending(resetVolumes);
    return resetVolumes.length;
  }

  async notifyVolumesPending(volumes: readonly VolumeRecord[]): Promise<void> {
    if (this.disposed || volumes.length === 0) {
      return;
    }
    for (const volume of volumes) {
      this.abortTaskById(volume.id);
    }

    this.emitPendingReset(volumes);
    await this.syncQueue();

    for (const volume of volumes) {
      if (this.pendingVolumesById.has(volume.id)) {
        continue;
      }
      try {
        const latest = await this.deps.volumesRepo.getById(volume.id);
        if (
          latest !== null &&
          (latest.coverStatus === "ready" || latest.coverStatus === "error")
        ) {
          this.emitVolumeUpdated({
            volumeId: latest.id,
            seriesId: latest.seriesId,
            coverStatus: latest.coverStatus,
            coverBlob: latest.coverBlob,
            coverUpdatedAt: latest.coverUpdatedAt,
          });
        }
      } catch (error) {
        this.logger.error(
          "cover",
          `表紙状態の再確認に失敗しました: volumeId=${volume.id}`,
          formatErrorDetail(error),
        );
      }
    }
  }

  notifyVolumesRestored(
    events: readonly CoverExtractionVolumeUpdateEvent[],
  ): void {
    if (this.disposed || events.length === 0) {
      return;
    }

    this.stateMutationSeq += 1;

    let removedAnyPending = false;
    for (const event of events) {
      this.abortTaskById(event.volumeId);
      if (this.pendingVolumesById.delete(event.volumeId)) {
        this.readyCount += 1;
        removedAnyPending = true;
      }
      this.emitVolumeUpdated(event);
    }

    if (removedAnyPending) {
      this.pendingCount = this.pendingVolumesById.size;
      this.rebuildQueuesFromOrders();
      if (!this.hasQueuedWork()) {
        this.abortThrottleSleep();
        this.cancelPendingBackoff();
      }
      this.wakeLoop();
    }
    this.emitProgress();
  }

  getSnapshot(): CoverExtractionProgressSnapshot {
    return this.buildSnapshot();
  }

  subscribeProgress(
    listener: (snapshot: CoverExtractionProgressSnapshot) => void,
  ): () => void {
    this.progressListeners.add(listener);
    return () => {
      this.progressListeners.delete(listener);
    };
  }

  subscribeVolumeUpdated(
    listener: (event: CoverExtractionVolumeUpdateEvent) => void,
  ): () => void {
    this.volumeListeners.add(listener);
    return () => {
      this.volumeListeners.delete(listener);
    };
  }

  async resetForTest(): Promise<void> {
    this.resyncRequested = false;
    this.pendingVolumesById.clear();
    this.viewportHighQueue = [];
    this.backgroundRepQueue = [];
    this.backgroundOtherQueue = [];
    this.interruptEpochAndTasks(false);

    if (this.loopPromise !== null) {
      await this.loopPromise;
    }

    this.pauseReasons.clear();
    this.viewportByScreen.clear();
    this.enabledRootIds.clear();
    this.representativeOrder = [];
    this.otherOrder = [];
    this.representativeSet.clear();
    this.effectiveConcurrency = ENGINE_BUDGETS.COVER_BG_MAX_CONCURRENCY;
    this.rateLimitCooldownStage = 0;
    this.consecutiveRateLimitSuccesses = 0;
    this.transientErrorAttempts = 0;
    this.transientSuspended = false;
    this.readyCount = 0;
    this.pendingCount = 0;
    this.errorCount = 0;
    this.phase = "idle";
    this.lastBackgroundStartAt = null;
    this.stateMutationSeq = 0;
    this.emitProgress();
  }

  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.resyncRequested = false;
    this.interruptEpochAndTasks(false);
    if (this.workerClient !== null) {
      this.workerClient.dispose();
      this.workerClient = null;
    }
    this.progressListeners.clear();
    this.volumeListeners.clear();
  }
}

export class NoopCoverExtractionScheduler implements CoverExtractionScheduler {
  async syncQueue(): Promise<void> {
    return undefined;
  }

  setViewportVolumeIds(
    _screen: CoverViewportScreenKey,
    _volumeIds: ReadonlySet<string>,
  ): void {
    void _screen;
    void _volumeIds;
  }

  pause(_reason: CoverExtractionPauseReason): void {
    void _reason;
  }

  resume(_reason: CoverExtractionPauseReason): void {
    void _reason;
  }

  async retryFailedCovers(_options?: {
    readonly seriesId?: string;
  }): Promise<number> {
    void _options;
    return 0;
  }

  async reextractSeriesCovers(_seriesId: string): Promise<number> {
    void _seriesId;
    return 0;
  }

  async notifyVolumesPending(_volumes: readonly VolumeRecord[]): Promise<void> {
    void _volumes;
    return undefined;
  }

  notifyVolumesRestored(
    _events: readonly CoverExtractionVolumeUpdateEvent[],
  ): void {
    void _events;
  }

  getSnapshot(): CoverExtractionProgressSnapshot {
    return EMPTY_SNAPSHOT;
  }

  subscribeProgress(
    _listener: (snapshot: CoverExtractionProgressSnapshot) => void,
  ): () => void {
    void _listener;
    return () => undefined;
  }

  subscribeVolumeUpdated(
    _listener: (event: CoverExtractionVolumeUpdateEvent) => void,
  ): () => void {
    void _listener;
    return () => undefined;
  }

  async resetForTest(): Promise<void> {
    return undefined;
  }

  dispose(): void {
    // no-op
  }
}
