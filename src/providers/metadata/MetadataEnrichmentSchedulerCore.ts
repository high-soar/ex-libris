import { MetadataHttpError } from "../../bridges/http/metadataHttpErrors";
import { diagnosticLogger } from "../../diagnostics/diagnosticLogger";
import type { DiagnosticLogger } from "../../diagnostics/types";
import { isAbortError } from "../../engine/zip/errors";
import type { DriveSyncRootsRepository } from "../../storage/repositories/driveSyncRootsRepository";
import type { SeriesRepository } from "../../storage/repositories/seriesRepository";
import type { VolumesRepository } from "../../storage/repositories/volumesRepository";
import type { SeriesRecord, VolumeRecord } from "../../storage/types";
import type { MetadataRequestController } from "./metadataRequestController";
import {
  mergeAutoEnrichmentPatch,
  resolveSubtitleFallbackTitle,
  selectBestAutoCandidate,
} from "./metadataMatcher";
import type {
  MetadataCandidate,
  MetadataEnrichmentPauseReason,
  MetadataEnrichmentPhase,
  MetadataEnrichmentProgressSnapshot,
  MetadataEnrichmentScheduler,
  MetadataEnrichmentSeriesUpdateEvent,
  MetadataProviderClient,
  MetadataProviderId,
  MetadataSearchQuery,
} from "./types";

export const METADATA_ENRICHMENT_MAX_TRANSIENT_RETRIES = 3;
export const METADATA_ENRICHMENT_BASE_BACKOFF_MS = 1_000;
export const METADATA_ENRICHMENT_NETWORK_BACKOFF_STEPS_MS = [
  10_000, 30_000,
] as const;

export interface MetadataEnrichmentSchedulerDeps {
  readonly driveSyncRootsRepo: Pick<DriveSyncRootsRepository, "listActive">;
  readonly seriesRepo: Pick<
    SeriesRepository,
    | "getById"
    | "listActive"
    | "applyAutoEnrichedMetadata"
    | "resetNotFoundMetadataToPending"
  >;
  readonly volumesRepo: Pick<VolumesRepository, "listVisibleByEnabledRoots">;
  readonly ndlClient: MetadataProviderClient;
  readonly anilistClient: MetadataProviderClient;
  readonly googleBooksClient: MetadataProviderClient;
  readonly requestController?: Pick<
    MetadataRequestController,
    "getBlockingCooldownSummary" | "clearAllBlockingCooldowns"
  >;
  readonly logger?: DiagnosticLogger;
  readonly now?: () => number;
  readonly sleep?: (ms: number, signal: AbortSignal) => Promise<void>;
}

const EMPTY_SNAPSHOT: MetadataEnrichmentProgressSnapshot = {
  phase: "idle",
  totalCount: 0,
  resolvedCount: 0,
  pendingCount: 0,
  notFoundCount: 0,
  lockedCount: 0,
  activeSeriesId: null,
  pauseReasons: [],
};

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

function formatErrorDetail(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isAbortedReason(reason: unknown): boolean {
  return (
    (reason instanceof MetadataHttpError && reason.code === "ABORTED") ||
    isAbortError(reason)
  );
}

function hasAbortedOutcome(
  outcomes: readonly PromiseSettledResult<unknown>[],
): boolean {
  return outcomes.some(
    (outcome) =>
      outcome.status === "rejected" && isAbortedReason(outcome.reason),
  );
}

function isTransientEnrichmentError(error: unknown): boolean {
  if (!(error instanceof MetadataHttpError)) {
    return true;
  }
  if (error.code === "RATE_LIMITED") {
    return error.isRetryable;
  }
  return (
    error.code === "TIMEOUT" ||
    error.code === "NETWORK_ERROR" ||
    error.code === "SERVER_ERROR"
  );
}

function isEligibleActiveSeries(
  series: SeriesRecord | null,
  eligibleSeriesIds: ReadonlySet<string>,
): series is SeriesRecord {
  return (
    series !== null &&
    series.deletedAt === null &&
    eligibleSeriesIds.has(series.id)
  );
}

interface ProcessSeriesResult {
  readonly backoffMs: number | null;
  readonly aborted: boolean;
}

export class MetadataEnrichmentSchedulerCore implements MetadataEnrichmentScheduler {
  private readonly deps: MetadataEnrichmentSchedulerDeps;
  private readonly logger: DiagnosticLogger;
  private readonly sleep: (ms: number, signal: AbortSignal) => Promise<void>;

  private readonly pauseReasons = new Set<MetadataEnrichmentPauseReason>();
  private readonly progressListeners = new Set<
    (snapshot: MetadataEnrichmentProgressSnapshot) => void
  >();
  private readonly seriesListeners = new Set<
    (event: MetadataEnrichmentSeriesUpdateEvent) => void
  >();

  private eligibleSeriesIds = new Set<string>();
  private pendingSeriesById = new Map<string, SeriesRecord>();
  private pendingQueue: string[] = [];
  private transientErrorAttempts = 0;
  private networkErrorAttempts = 0;
  private transientSuspended = false;

  private resolvedCount = 0;
  private pendingCount = 0;
  private notFoundCount = 0;
  private lockedCount = 0;
  private activeSeriesId: string | null = null;
  private phase: MetadataEnrichmentPhase = "idle";

  private schedulerEpoch = 0;
  private persistMutationSeq = 0;
  private activeAbortController: AbortController | null = null;
  private loopPromise: Promise<void> | null = null;
  private syncPromise: Promise<void> | null = null;
  private resyncRequested = false;
  private resetting = false;
  private disposed = false;

  constructor(deps: MetadataEnrichmentSchedulerDeps) {
    this.deps = deps;
    this.logger = deps.logger ?? diagnosticLogger;
    this.sleep = deps.sleep ?? defaultAbortableSleep;
  }

  private abortActiveOperation(): void {
    if (this.activeAbortController !== null) {
      this.activeAbortController.abort();
      this.activeAbortController = null;
    }
  }

  private computePhase(): MetadataEnrichmentPhase {
    if (this.pauseReasons.size > 0) {
      return this.pendingCount > 0 ? "paused" : "idle";
    }
    if (this.phase === "backoff") {
      return "backoff";
    }
    if (this.transientSuspended) {
      return "idle";
    }
    if (this.activeSeriesId !== null || this.pendingQueue.length > 0) {
      return "running";
    }
    return "idle";
  }

  private buildSnapshot(): MetadataEnrichmentProgressSnapshot {
    return {
      phase: this.computePhase(),
      totalCount:
        this.resolvedCount +
        this.pendingCount +
        this.notFoundCount +
        this.lockedCount,
      resolvedCount: this.resolvedCount,
      pendingCount: this.pendingCount,
      notFoundCount: this.notFoundCount,
      lockedCount: this.lockedCount,
      activeSeriesId: this.activeSeriesId,
      pauseReasons: [...this.pauseReasons],
    };
  }

  private emitProgress(): void {
    const snapshot = this.buildSnapshot();
    for (const listener of [...this.progressListeners]) {
      listener(snapshot);
    }
  }

  private emitSeriesUpdated(event: MetadataEnrichmentSeriesUpdateEvent): void {
    for (const listener of [...this.seriesListeners]) {
      listener(event);
    }
  }

  private requeueFront(seriesId: string): void {
    if (
      this.pendingSeriesById.has(seriesId) &&
      !this.pendingQueue.includes(seriesId)
    ) {
      this.pendingQueue.unshift(seriesId);
    }
  }

  private isEpochActive(epoch: number, signal?: AbortSignal): boolean {
    return (
      !this.disposed &&
      epoch === this.schedulerEpoch &&
      this.pauseReasons.size === 0 &&
      !(signal?.aborted ?? false)
    );
  }

  private assertEpochActive(epoch: number, signal: AbortSignal): void {
    if (!this.isEpochActive(epoch, signal)) {
      throw new DOMException("Aborted", "AbortError");
    }
  }

  private resetRetryCounters(): void {
    this.transientErrorAttempts = 0;
    this.networkErrorAttempts = 0;
  }

  private clearExhaustedBlockingCooldownsIfNeeded(): void {
    if (
      this.deps.requestController &&
      (this.transientSuspended ||
        this.deps.requestController.getBlockingCooldownSummary().exhausted)
    ) {
      this.deps.requestController.clearAllBlockingCooldowns();
    }
  }

  private suspendForTransientFailure(message: string): void {
    this.logger.warn("metadata-enrichment", message);
    this.resetRetryCounters();
    this.transientSuspended = true;
  }

  private suspendForExhaustedCooldown(
    exhaustedProviders: readonly MetadataProviderId[],
  ): void {
    this.suspendForTransientFailure(
      `主要書誌 API の段階的クールダウン上限に達したため書誌自動補完を待機停止します（pending維持）: providers=${exhaustedProviders.join(",")}`,
    );
  }

  private checkBlockingCooldownAfterSearch(
    seriesId: string,
  ): ProcessSeriesResult | null {
    const summary = this.deps.requestController?.getBlockingCooldownSummary();
    if (!summary) {
      return null;
    }
    if (summary.exhausted) {
      this.requeueFront(seriesId);
      this.suspendForExhaustedCooldown(summary.exhaustedProviders);
      return { backoffMs: null, aborted: false };
    }
    if (summary.hasActiveBlockingCooldown && summary.remainingMs > 0) {
      this.requeueFront(seriesId);
      this.resetRetryCounters();
      return { backoffMs: summary.remainingMs, aborted: false };
    }
    return null;
  }

  private async waitForBackoff(ms: number): Promise<void> {
    this.phase = "backoff";
    this.emitProgress();
    const backoffCtrl = new AbortController();
    this.activeAbortController = backoffCtrl;
    await this.sleep(ms, backoffCtrl.signal);
    if (this.activeAbortController === backoffCtrl) {
      this.activeAbortController = null;
    }
    this.phase = "idle";
  }

  private handlePersistenceFailure(
    seriesId: string,
    message: string,
    saveError: unknown,
  ): ProcessSeriesResult {
    this.logger.error(
      "metadata-enrichment",
      message,
      formatErrorDetail(saveError),
    );
    this.resetRetryCounters();
    this.pendingSeriesById.delete(seriesId);
    this.pendingCount = this.pendingSeriesById.size;
    this.emitProgress();
    return { backoffMs: null, aborted: false };
  }

  private ensureLoopRunning(): void {
    if (
      this.disposed ||
      this.resetting ||
      this.transientSuspended ||
      this.pauseReasons.size > 0 ||
      this.loopPromise !== null ||
      this.pendingQueue.length === 0
    ) {
      return;
    }
    const epoch = this.schedulerEpoch;
    const promise = this.runLoop(epoch)
      .catch((error) => {
        this.logger.error(
          "metadata-enrichment",
          "書誌自動補完スケジューラループで予期しないエラーが発生しました",
          formatErrorDetail(error),
        );
      })
      .finally(() => {
        if (this.loopPromise === promise) {
          this.loopPromise = null;
        }
        if (
          !this.disposed &&
          !this.resetting &&
          !this.transientSuspended &&
          this.pauseReasons.size === 0 &&
          this.pendingQueue.length > 0
        ) {
          this.ensureLoopRunning();
        } else {
          this.phase = "idle";
          this.emitProgress();
        }
      });
    this.loopPromise = promise;
  }

  private async runLoop(epoch: number): Promise<void> {
    while (this.isEpochActive(epoch) && !this.transientSuspended) {
      const nextSeriesId = this.pendingQueue[0];
      if (nextSeriesId === undefined) {
        break;
      }

      const cooldownSummary =
        this.deps.requestController?.getBlockingCooldownSummary();
      if (cooldownSummary?.exhausted) {
        this.suspendForExhaustedCooldown(cooldownSummary.exhaustedProviders);
        break;
      }
      if (
        cooldownSummary?.hasActiveBlockingCooldown &&
        cooldownSummary.remainingMs > 0
      ) {
        await this.waitForBackoff(cooldownSummary.remainingMs);
        continue;
      }

      this.pendingQueue.shift();
      this.activeSeriesId = nextSeriesId;
      this.phase = "running";
      this.emitProgress();

      let result: ProcessSeriesResult;
      try {
        result = await this.processSeries(nextSeriesId, epoch);
      } finally {
        if (this.activeSeriesId === nextSeriesId) {
          this.activeSeriesId = null;
        }
      }

      if (result.aborted || this.transientSuspended) {
        break;
      }

      if (result.backoffMs !== null && this.isEpochActive(epoch)) {
        await this.waitForBackoff(result.backoffMs);
      }
    }
  }

  private async processSeries(
    seriesId: string,
    epoch: number,
  ): Promise<ProcessSeriesResult> {
    const controller = new AbortController();
    this.activeAbortController = controller;

    try {
      return await this.executeSeriesEnrichment(
        seriesId,
        epoch,
        controller.signal,
      );
    } finally {
      if (this.activeAbortController === controller) {
        this.activeAbortController = null;
      }
    }
  }

  private async persistAutoEnrichmentOutcome(
    seriesId: string,
    kind: "resolved" | "not_found",
    patch: Parameters<SeriesRepository["applyAutoEnrichedMetadata"]>[1],
  ): Promise<ProcessSeriesResult> {
    let saved: SeriesRecord | null;
    try {
      saved = await this.deps.seriesRepo.applyAutoEnrichedMetadata(
        seriesId,
        patch,
      );
    } catch (saveError) {
      const errorLabel =
        kind === "resolved"
          ? "書誌自動補完結果の保存に失敗したため当該セッションではスキップします"
          : "書誌該当なし状態の保存に失敗したため当該セッションではスキップします";
      return this.handlePersistenceFailure(
        seriesId,
        `${errorLabel}: seriesId=${seriesId}`,
        saveError,
      );
    }

    if (this.disposed) {
      return { backoffMs: null, aborted: true };
    }
    this.resetRetryCounters();
    const wasPending = this.pendingSeriesById.delete(seriesId);
    this.pendingCount = this.pendingSeriesById.size;
    if (saved !== null) {
      this.persistMutationSeq += 1;
      if (wasPending && this.eligibleSeriesIds.has(saved.id)) {
        if (kind === "resolved") {
          this.resolvedCount += 1;
        } else {
          this.notFoundCount += 1;
        }
      }
      this.emitSeriesUpdated({ series: saved });
    }
    this.emitProgress();
    return { backoffMs: null, aborted: false };
  }

  private async executeSeriesEnrichment(
    seriesId: string,
    epoch: number,
    signal: AbortSignal,
  ): Promise<ProcessSeriesResult> {
    try {
      const latest = await this.deps.seriesRepo.getById(seriesId);
      this.assertEpochActive(epoch, signal);

      if (!isEligibleActiveSeries(latest, this.eligibleSeriesIds)) {
        this.pendingSeriesById.delete(seriesId);
        this.pendingCount = this.pendingSeriesById.size;
        this.emitProgress();
        return { backoffMs: null, aborted: false };
      }

      if (latest.metadataLocked || latest.metadataStatus !== "pending") {
        this.pendingSeriesById.delete(seriesId);
        this.pendingCount = this.pendingSeriesById.size;
        if (latest.metadataLocked) {
          this.lockedCount += 1;
        } else if (latest.metadataStatus === "resolved") {
          this.resolvedCount += 1;
        } else {
          this.notFoundCount += 1;
        }
        this.emitProgress();
        return { backoffMs: null, aborted: false };
      }

      const searchQuery: MetadataSearchQuery = {
        title: latest.title,
        authors: latest.authors,
        maxResults: 5,
        signal,
      };

      const [ndlOutcome, anilistOutcome, googleBooksOutcome] =
        await Promise.allSettled([
          this.deps.ndlClient.search(searchQuery),
          this.deps.anilistClient.search(searchQuery),
          this.deps.googleBooksClient.search(searchQuery),
        ]);
      this.assertEpochActive(epoch, signal);

      if (hasAbortedOutcome([ndlOutcome, anilistOutcome, googleBooksOutcome])) {
        this.requeueFront(seriesId);
        return { backoffMs: null, aborted: true };
      }

      const postInitialCooldown =
        this.checkBlockingCooldownAfterSearch(seriesId);
      if (postInitialCooldown !== null) {
        return postInitialCooldown;
      }

      let transientFailureCount = 0;
      let hasNetworkError = false;
      const pickBest = (
        outcome: PromiseSettledResult<readonly MetadataCandidate[]>,
      ): MetadataCandidate | null => {
        if (outcome.status === "fulfilled") {
          return selectBestAutoCandidate(
            latest.title,
            latest.authors,
            outcome.value,
          );
        }
        if (isTransientEnrichmentError(outcome.reason)) {
          transientFailureCount += 1;
          if (
            outcome.reason instanceof MetadataHttpError &&
            outcome.reason.code === "NETWORK_ERROR"
          ) {
            hasNetworkError = true;
          }
        }
        return null;
      };

      const providers: readonly {
        readonly id: MetadataProviderId;
        readonly client: MetadataProviderClient;
        readonly outcome: PromiseSettledResult<readonly MetadataCandidate[]>;
      }[] = [
        { id: "ndl", client: this.deps.ndlClient, outcome: ndlOutcome },
        {
          id: "anilist",
          client: this.deps.anilistClient,
          outcome: anilistOutcome,
        },
        {
          id: "google-books",
          client: this.deps.googleBooksClient,
          outcome: googleBooksOutcome,
        },
      ];

      const bestByProvider: Record<
        MetadataProviderId,
        MetadataCandidate | null
      > = {
        ndl: pickBest(ndlOutcome),
        anilist: pickBest(anilistOutcome),
        "google-books": pickBest(googleBooksOutcome),
      };

      const fallbackTitle = resolveSubtitleFallbackTitle(latest.title);
      if (fallbackTitle !== null) {
        const fallbackTargets = providers.filter(
          (entry) =>
            entry.outcome.status === "fulfilled" &&
            bestByProvider[entry.id] === null,
        );

        if (fallbackTargets.length > 0) {
          const fallbackQuery: MetadataSearchQuery = {
            ...searchQuery,
            title: fallbackTitle,
          };
          const fallbackOutcomes = await Promise.allSettled(
            fallbackTargets.map((entry) => entry.client.search(fallbackQuery)),
          );
          this.assertEpochActive(epoch, signal);

          if (hasAbortedOutcome(fallbackOutcomes)) {
            this.requeueFront(seriesId);
            return { backoffMs: null, aborted: true };
          }

          const postFallbackCooldown =
            this.checkBlockingCooldownAfterSearch(seriesId);
          if (postFallbackCooldown !== null) {
            return postFallbackCooldown;
          }

          for (let i = 0; i < fallbackTargets.length; i += 1) {
            bestByProvider[fallbackTargets[i].id] = pickBest(
              fallbackOutcomes[i],
            );
          }
        }
      }

      if (
        bestByProvider.ndl !== null ||
        bestByProvider.anilist !== null ||
        bestByProvider["google-books"] !== null
      ) {
        const patch = mergeAutoEnrichmentPatch(latest, bestByProvider);
        return this.persistAutoEnrichmentOutcome(latest.id, "resolved", {
          ...patch,
          metadataStatus: "resolved",
        });
      }

      if (transientFailureCount === 0) {
        return this.persistAutoEnrichmentOutcome(latest.id, "not_found", {
          metadataStatus: "not_found",
        });
      }

      this.requeueFront(seriesId);
      if (hasNetworkError) {
        if (
          this.networkErrorAttempts <
          METADATA_ENRICHMENT_NETWORK_BACKOFF_STEPS_MS.length
        ) {
          const backoffMs =
            METADATA_ENRICHMENT_NETWORK_BACKOFF_STEPS_MS[
              this.networkErrorAttempts
            ];
          this.networkErrorAttempts += 1;
          return { backoffMs, aborted: false };
        }
        this.suspendForTransientFailure(
          `ネットワーク障害が継続しているため書誌自動補完を待機停止します（pending維持）: seriesId=${seriesId}`,
        );
        return { backoffMs: null, aborted: false };
      }

      this.networkErrorAttempts = 0;
      if (
        this.transientErrorAttempts < METADATA_ENRICHMENT_MAX_TRANSIENT_RETRIES
      ) {
        const backoffMs =
          METADATA_ENRICHMENT_BASE_BACKOFF_MS *
          2 ** this.transientErrorAttempts;
        this.transientErrorAttempts += 1;
        return { backoffMs, aborted: false };
      }

      this.suspendForTransientFailure(
        `一時的な通信障害が継続しているため書誌自動補完を待機停止します（pending維持）: seriesId=${seriesId}`,
      );
      return { backoffMs: null, aborted: false };
    } catch (error) {
      if (!this.isEpochActive(epoch, signal) || isAbortError(error)) {
        this.requeueFront(seriesId);
        return { backoffMs: null, aborted: true };
      }

      return this.handlePersistenceFailure(
        seriesId,
        `書誌自動補完処理で予期しないエラーが発生しました: seriesId=${seriesId}`,
        error,
      );
    }
  }

  private async resolveEligibleSeriesContext(): Promise<{
    readonly enabledRootIds: Set<string>;
    readonly metadataEnabledRootIds: Set<string>;
    readonly visibleVolumes: readonly VolumeRecord[];
    readonly eligibleSeriesIds: Set<string>;
  }> {
    const activeRoots = await this.deps.driveSyncRootsRepo.listActive();
    const enabledRootIds = new Set<string>();
    const metadataEnabledRootIds = new Set<string>();
    for (const root of activeRoots) {
      if (root.enabled === 1) {
        enabledRootIds.add(root.folderId);
        if (root.metadataFetchEnabled === 1) {
          metadataEnabledRootIds.add(root.folderId);
        }
      }
    }
    const visibleVolumes =
      await this.deps.volumesRepo.listVisibleByEnabledRoots(enabledRootIds);
    const eligibleSeriesIds = new Set<string>();
    for (const volume of visibleVolumes) {
      if (metadataEnabledRootIds.has(volume.rootFolderId)) {
        eligibleSeriesIds.add(volume.seriesId);
      }
    }
    return {
      enabledRootIds,
      metadataEnabledRootIds,
      visibleVolumes,
      eligibleSeriesIds,
    };
  }

  private async runSyncPass(): Promise<void> {
    const startMutationSeq = this.persistMutationSeq;
    let eligibleSeriesIds: Set<string>;
    let activeSeries: readonly SeriesRecord[];
    try {
      const context = await this.resolveEligibleSeriesContext();
      const loadedSeries = await this.deps.seriesRepo.listActive();
      eligibleSeriesIds = context.eligibleSeriesIds;
      activeSeries = loadedSeries;
    } catch (error) {
      this.logger.error(
        "metadata-enrichment",
        "書誌自動補完キューの同期に失敗しました",
        formatErrorDetail(error),
      );
      return;
    }

    if (this.disposed || this.resetting) {
      return;
    }

    if (this.persistMutationSeq !== startMutationSeq) {
      this.resyncRequested = true;
      return;
    }

    this.eligibleSeriesIds = eligibleSeriesIds;
    if (this.pauseReasons.size === 0) {
      this.clearExhaustedBlockingCooldownsIfNeeded();
      this.transientSuspended = false;
      this.resetRetryCounters();
    }

    let resolved = 0;
    let notFound = 0;
    let locked = 0;
    const nextPendingMap = new Map<string, SeriesRecord>();
    const nextQueue: string[] = [];

    for (const series of activeSeries) {
      if (!eligibleSeriesIds.has(series.id)) {
        continue;
      }
      if (series.metadataLocked) {
        locked += 1;
      } else if (series.metadataStatus === "resolved") {
        resolved += 1;
      } else if (series.metadataStatus === "not_found") {
        notFound += 1;
      } else {
        nextPendingMap.set(series.id, series);
        if (series.id !== this.activeSeriesId) {
          nextQueue.push(series.id);
        }
      }
    }

    if (
      this.activeSeriesId !== null &&
      !nextPendingMap.has(this.activeSeriesId)
    ) {
      this.schedulerEpoch += 1;
      this.abortActiveOperation();
      this.activeSeriesId = null;
    } else if (this.phase === "backoff") {
      this.schedulerEpoch += 1;
      this.abortActiveOperation();
      this.phase = "idle";
    }

    this.pendingSeriesById = nextPendingMap;
    this.pendingQueue = nextQueue;
    this.resolvedCount = resolved;
    this.pendingCount = nextPendingMap.size;
    this.notFoundCount = notFound;
    this.lockedCount = locked;

    this.emitProgress();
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

  pause(reason: MetadataEnrichmentPauseReason): void {
    if (this.disposed) {
      return;
    }
    const added = !this.pauseReasons.has(reason);
    this.pauseReasons.add(reason);
    if (added) {
      this.schedulerEpoch += 1;
      this.abortActiveOperation();
      this.phase = "idle";
      this.emitProgress();
    }
  }

  resume(reason: MetadataEnrichmentPauseReason): void {
    if (this.disposed) {
      return;
    }
    const removed = this.pauseReasons.delete(reason);
    if (!removed) {
      return;
    }
    if (this.pauseReasons.size === 0) {
      if (reason === "offline") {
        this.deps.requestController?.clearAllBlockingCooldowns({
          includeActive: true,
        });
      } else {
        this.clearExhaustedBlockingCooldownsIfNeeded();
      }
      this.transientSuspended = false;
      this.resetRetryCounters();
    }
    this.emitProgress();
    this.ensureLoopRunning();
  }

  async retryNotFoundMetadata(): Promise<number> {
    if (this.disposed) {
      return 0;
    }

    let resetCount: number;
    try {
      const { eligibleSeriesIds } = await this.resolveEligibleSeriesContext();
      resetCount =
        await this.deps.seriesRepo.resetNotFoundMetadataToPending(
          eligibleSeriesIds,
        );
    } catch (error) {
      this.logger.error(
        "metadata-enrichment",
        "該当なし書誌の再照会リセットに失敗しました",
        formatErrorDetail(error),
      );
      return 0;
    }

    this.persistMutationSeq += 1;
    await this.syncQueue();
    return resetCount;
  }

  getSnapshot(): MetadataEnrichmentProgressSnapshot {
    return this.buildSnapshot();
  }

  subscribeProgress(
    listener: (snapshot: MetadataEnrichmentProgressSnapshot) => void,
  ): () => void {
    this.progressListeners.add(listener);
    return () => {
      this.progressListeners.delete(listener);
    };
  }

  subscribeSeriesUpdated(
    listener: (event: MetadataEnrichmentSeriesUpdateEvent) => void,
  ): () => void {
    this.seriesListeners.add(listener);
    return () => {
      this.seriesListeners.delete(listener);
    };
  }

  async resetForTest(): Promise<void> {
    this.resetting = true;
    this.schedulerEpoch += 1;
    this.resyncRequested = false;
    this.abortActiveOperation();

    try {
      if (this.syncPromise !== null) {
        await this.syncPromise;
      }
      if (this.loopPromise !== null) {
        await this.loopPromise;
      }

      this.pauseReasons.clear();
      this.eligibleSeriesIds.clear();
      this.pendingSeriesById.clear();
      this.pendingQueue = [];
      this.resetRetryCounters();
      this.transientSuspended = false;
      this.resolvedCount = 0;
      this.pendingCount = 0;
      this.notFoundCount = 0;
      this.lockedCount = 0;
      this.activeSeriesId = null;
      this.phase = "idle";
      this.emitProgress();
    } finally {
      this.resetting = false;
    }
  }

  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.schedulerEpoch += 1;
    this.resyncRequested = false;
    this.abortActiveOperation();
    this.progressListeners.clear();
    this.seriesListeners.clear();
  }
}

export class NoopMetadataEnrichmentScheduler implements MetadataEnrichmentScheduler {
  async syncQueue(): Promise<void> {
    return undefined;
  }

  pause(_reason: MetadataEnrichmentPauseReason): void {
    void _reason;
  }

  resume(_reason: MetadataEnrichmentPauseReason): void {
    void _reason;
  }

  async retryNotFoundMetadata(): Promise<number> {
    return 0;
  }

  getSnapshot(): MetadataEnrichmentProgressSnapshot {
    return EMPTY_SNAPSHOT;
  }

  subscribeProgress(
    _listener: (snapshot: MetadataEnrichmentProgressSnapshot) => void,
  ): () => void {
    void _listener;
    return () => undefined;
  }

  subscribeSeriesUpdated(
    _listener: (event: MetadataEnrichmentSeriesUpdateEvent) => void,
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
