import type { DiagnosticLogger } from "../../diagnostics/types";
import type { DriveSyncRootsRepository } from "../../storage/repositories/driveSyncRootsRepository";
import type { SeriesRepository } from "../../storage/repositories/seriesRepository";
import type { VolumesRepository } from "../../storage/repositories/volumesRepository";
import type {
  MetadataEnrichmentPauseReason,
  MetadataEnrichmentProgressSnapshot,
  MetadataEnrichmentScheduler,
  MetadataEnrichmentSeriesUpdateEvent,
  MetadataProviderClient,
} from "./types";

export const METADATA_ENRICHMENT_MAX_TRANSIENT_RETRIES = 3;
export const METADATA_ENRICHMENT_BASE_BACKOFF_MS = 1_000;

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
  _ms: number,
  _signal: AbortSignal,
): Promise<void> {
  return Promise.resolve();
}

export class MetadataEnrichmentSchedulerCore implements MetadataEnrichmentScheduler {
  constructor(_deps: MetadataEnrichmentSchedulerDeps) {}

  async syncQueue(): Promise<void> {
    return undefined;
  }

  pause(_reason: MetadataEnrichmentPauseReason): void {}

  resume(_reason: MetadataEnrichmentPauseReason): void {}

  async retryNotFoundMetadata(): Promise<number> {
    return 0;
  }

  getSnapshot(): MetadataEnrichmentProgressSnapshot {
    return EMPTY_SNAPSHOT;
  }

  subscribeProgress(
    _listener: (snapshot: MetadataEnrichmentProgressSnapshot) => void,
  ): () => void {
    return () => undefined;
  }

  subscribeSeriesUpdated(
    _listener: (event: MetadataEnrichmentSeriesUpdateEvent) => void,
  ): () => void {
    return () => undefined;
  }

  async resetForTest(): Promise<void> {
    return undefined;
  }

  dispose(): void {}
}

export class NoopMetadataEnrichmentScheduler implements MetadataEnrichmentScheduler {
  async syncQueue(): Promise<void> {
    return undefined;
  }

  pause(_reason: MetadataEnrichmentPauseReason): void {}

  resume(_reason: MetadataEnrichmentPauseReason): void {}

  async retryNotFoundMetadata(): Promise<number> {
    return 0;
  }

  getSnapshot(): MetadataEnrichmentProgressSnapshot {
    return EMPTY_SNAPSHOT;
  }

  subscribeProgress(
    _listener: (snapshot: MetadataEnrichmentProgressSnapshot) => void,
  ): () => void {
    return () => undefined;
  }

  subscribeSeriesUpdated(
    _listener: (event: MetadataEnrichmentSeriesUpdateEvent) => void,
  ): () => void {
    return () => undefined;
  }

  async resetForTest(): Promise<void> {
    return undefined;
  }

  dispose(): void {}
}
