import type {
  MetadataHttpClient,
  MetadataHttpRequest,
  MetadataHttpResponse,
} from "../../bridges/http/types";
import type {
  MetadataExecuteOptions,
  MetadataPauseReason,
  MetadataProviderId,
  MetadataRequestGate,
} from "./types";

export const METADATA_RATE_LIMITS: Readonly<
  Record<MetadataProviderId, number>
> = {
  ndl: 1_000,
  anilist: 2_000,
  "google-books": 1_000,
};

export const DEFAULT_METADATA_REQUEST_TIMEOUT_MS = 10_000;
export const MAX_METADATA_RETRIES = 2;
export const BASE_METADATA_BACKOFF_MS = 1_000;

export interface MetadataRequestControllerOptions {
  readonly httpClient: MetadataHttpClient;
  readonly now?: () => number;
  readonly rateLimits?: Partial<Record<MetadataProviderId, number>>;
}

export class MetadataRequestController implements MetadataRequestGate {
  constructor(_options: MetadataRequestControllerOptions) {}

  pause(_reason: MetadataPauseReason): void {
    // stub
  }

  resume(_reason: MetadataPauseReason): void {
    // stub
  }

  isPaused(): boolean {
    return false;
  }

  resetForTest(): void {
    // stub
  }

  async request(
    _providerId: MetadataProviderId,
    _request: MetadataHttpRequest,
    _options?: MetadataExecuteOptions,
  ): Promise<MetadataHttpResponse> {
    throw new Error("Not implemented");
  }
}
