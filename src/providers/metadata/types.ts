import type { MetadataHttpError } from "../../bridges/http/metadataHttpErrors";
import type { PublicationStatus } from "../../storage/types";

export type MetadataProviderId = "ndl" | "anilist" | "google-books";

export interface MetadataSearchQuery {
  readonly title: string;
  readonly authors?: readonly string[];
  /** 返却候補上限（既定 5、1〜20 にクランプ） */
  readonly maxResults?: number;
  readonly signal?: AbortSignal;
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

export interface MetadataExecuteOptions {
  readonly signal?: AbortSignal;
  readonly timeoutMs?: number;
  readonly shouldRetry?: (error: MetadataHttpError, attempt: number) => boolean;
}
