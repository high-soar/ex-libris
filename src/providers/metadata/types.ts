import type { MetadataHttpError } from "../../bridges/http/metadataHttpErrors";
import type { MetadataHttpErrorCode } from "../../bridges/http/types";
import type {
  PublicationStatus,
  SeriesExternalIds,
  SeriesRecord,
} from "../../storage/types";

export type MetadataProviderId = "ndl" | "anilist" | "google-books";

export interface MetadataSearchQuery {
  readonly title: string;
  readonly authors?: readonly string[];
  /** 返却候補上限（既定 5、1〜20 にクランプ） */
  readonly maxResults?: number;
  readonly signal?: AbortSignal;
  /** true の場合、プロバイダ別クールダウンをバイパスして直接試行する（手動再検索向け） */
  readonly bypassCooldown?: boolean;
}

export interface MetadataCandidate {
  readonly provider: MetadataProviderId;
  readonly externalId: string;
  readonly title: string;
  readonly titleReading: string | null;
  readonly authors: readonly string[];
  readonly publisher: string | null;
  readonly label: string | null;
  readonly tags: readonly string[];
  readonly synopsis: string | null;
  readonly publicationStatus: PublicationStatus;
  readonly knownTotalVolumes: number | null;
  readonly isbn?: string | null;
}

export interface MergedMetadataCandidate {
  readonly groupKey: string;
  readonly sources: readonly MetadataProviderId[];
  readonly title: string;
  readonly titleReading: string | null;
  readonly authors: readonly string[];
  readonly publisher: string | null;
  readonly label: string | null;
  readonly tags: readonly string[];
  readonly synopsis: string | null;
  readonly publicationStatus: PublicationStatus;
  readonly knownTotalVolumes: number | null;
  readonly externalIds: SeriesExternalIds;
}

export interface MetadataProviderSearchError {
  readonly provider: MetadataProviderId;
  readonly code: MetadataHttpErrorCode;
  readonly message: string;
  readonly isRetryable: boolean;
}

export interface MergedMetadataSearchResult {
  readonly candidates: readonly MergedMetadataCandidate[];
  readonly providerErrors: readonly MetadataProviderSearchError[];
}

export interface MetadataProviderClient {
  readonly providerId: MetadataProviderId;
  search(query: MetadataSearchQuery): Promise<readonly MetadataCandidate[]>;
}

export type MetadataPauseReason = "reader";

export interface MetadataRequestGate {
  pause(reason: MetadataPauseReason): void;
  resume(reason: MetadataPauseReason): void;
  isPaused(): boolean;
  resetForTest(): void;
}

export interface MetadataClientConfig {
  readonly googleBooksApiKey?: string | null;
  readonly getGoogleBooksApiKey?: () => Promise<string | null> | string | null;
}

export type MetadataCooldownPolicy = "standard" | "keyless-quota";

export interface MetadataExecuteOptions {
  readonly signal?: AbortSignal;
  readonly timeoutMs?: number;
  readonly minIntervalMs?: number;
  readonly bypassCooldown?: boolean;
  readonly cooldownPolicy?: MetadataCooldownPolicy;
  readonly shouldRetry?: (error: MetadataHttpError, attempt: number) => boolean;
}

export interface MetadataProviderCooldownState {
  readonly providerId: MetadataProviderId;
  readonly consecutiveFailures: number;
  readonly stage: number;
  readonly cooldownUntil: number | null;
  readonly remainingMs: number;
  readonly nonBlocking: boolean;
  readonly exhausted: boolean;
}

export interface MetadataBlockingCooldownSummary {
  readonly hasActiveBlockingCooldown: boolean;
  readonly remainingMs: number;
  readonly exhausted: boolean;
  readonly blockedProviders: readonly MetadataProviderId[];
  readonly exhaustedProviders: readonly MetadataProviderId[];
}

export type MetadataEnrichmentPauseReason =
  "reader" | "drive-sync" | "storage-maintenance" | "offline" | "test-harness";

export type MetadataEnrichmentPhase = "idle" | "running" | "paused" | "backoff";

export interface MetadataEnrichmentProgressSnapshot {
  readonly phase: MetadataEnrichmentPhase;
  /** 書誌連携 ON ルートに 1 冊以上の有効巻を持つ対象シリーズ総数（resolved + pending + notFound + locked） */
  readonly totalCount: number;
  readonly resolvedCount: number;
  readonly pendingCount: number;
  readonly notFoundCount: number;
  readonly lockedCount: number;
  readonly activeSeriesId: string | null;
  readonly pauseReasons: readonly MetadataEnrichmentPauseReason[];
}

export interface MetadataEnrichmentSeriesUpdateEvent {
  readonly series: SeriesRecord;
}

export interface MetadataEnrichmentScheduler {
  syncQueue(): Promise<void>;
  pause(reason: MetadataEnrichmentPauseReason): void;
  resume(reason: MetadataEnrichmentPauseReason): void;
  retryNotFoundMetadata(): Promise<number>;
  getSnapshot(): MetadataEnrichmentProgressSnapshot;
  subscribeProgress(
    listener: (snapshot: MetadataEnrichmentProgressSnapshot) => void,
  ): () => void;
  subscribeSeriesUpdated(
    listener: (event: MetadataEnrichmentSeriesUpdateEvent) => void,
  ): () => void;
  resetForTest(): Promise<void>;
  dispose(): void;
}
