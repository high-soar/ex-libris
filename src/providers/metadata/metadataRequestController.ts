import { MetadataHttpError } from "../../bridges/http/metadataHttpErrors";
import type {
  MetadataHttpClient,
  MetadataHttpRequest,
  MetadataHttpResponse,
} from "../../bridges/http/types";
import type { DiagnosticLogger } from "../../diagnostics/types";
import type {
  MetadataBlockingCooldownSummary,
  MetadataExecuteOptions,
  MetadataPauseReason,
  MetadataProviderCooldownState,
  MetadataProviderId,
  MetadataRequestGate,
} from "./types";

export const METADATA_RATE_LIMITS: Readonly<
  Record<MetadataProviderId, number>
> = {
  ndl: 2_500,
  anilist: 2_000,
  "google-books": 1_000,
};

export const GOOGLE_BOOKS_KEYLESS_MIN_INTERVAL_MS = 0;

export const METADATA_REQUEST_TIMEOUTS: Readonly<
  Record<MetadataProviderId, number>
> = {
  ndl: 15_000,
  anilist: 10_000,
  "google-books": 10_000,
};

export const DEFAULT_METADATA_REQUEST_TIMEOUT_MS = 10_000;
export const MAX_METADATA_RETRIES = 2;
export const BASE_METADATA_BACKOFF_MS = 1_000;
export const RATE_LIMITED_METADATA_BACKOFF_MS = 3_000;
export const MAX_METADATA_BACKOFF_MS = 30_000;
export const MAX_IN_REQUEST_RETRY_BACKOFF_MS = 0;
export const METADATA_RETRY_JITTER_RATIO = 0;
export const PROVIDER_COOLDOWN_FAILURE_THRESHOLD = 0;
export const PROVIDER_COOLDOWN_STEPS_MS: readonly number[] = [];
export const KEYLESS_GOOGLE_BOOKS_COOLDOWN_MS = 0;
export const DEFAULT_METADATA_MAX_RESULTS = 5;

function computeRetryBackoffMs(
  error: MetadataHttpError,
  attempt: number,
): number {
  if (error.retryAfterMs !== undefined) {
    return error.retryAfterMs;
  }
  if (error.code === "RATE_LIMITED") {
    return Math.min(
      MAX_METADATA_BACKOFF_MS,
      RATE_LIMITED_METADATA_BACKOFF_MS * 2 ** attempt,
    );
  }
  return BASE_METADATA_BACKOFF_MS * 2 ** attempt;
}

export function clampMetadataMaxResults(maxResults?: number): number {
  if (maxResults === undefined || !Number.isFinite(maxResults)) {
    return DEFAULT_METADATA_MAX_RESULTS;
  }
  return Math.min(20, Math.max(1, Math.trunc(maxResults)));
}

export interface MetadataRequestControllerOptions {
  readonly httpClient: MetadataHttpClient;
  readonly now?: () => number;
  readonly rateLimits?: Partial<Record<MetadataProviderId, number>>;
  readonly random?: () => number;
  readonly isOnline?: () => boolean;
  readonly logger?: DiagnosticLogger;
}

function createAbortedError(url: string): MetadataHttpError {
  return new MetadataHttpError(
    "ABORTED",
    `書誌 API リクエストが中断されました: ${url}`,
    { url, isRetryable: false },
  );
}

function sleepAbortable(
  ms: number,
  signal: AbortSignal,
  url: string,
): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(createAbortedError(url));
    };

    const timer = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);

    signal.addEventListener("abort", onAbort, { once: true });
  });
}

export class MetadataRequestController implements MetadataRequestGate {
  private readonly httpClient: MetadataHttpClient;
  private readonly now: () => number;
  private readonly rateLimits: Record<MetadataProviderId, number>;
  private readonly queues = new Map<MetadataProviderId, Promise<void>>();
  private readonly lastCompletedAt = new Map<MetadataProviderId, number>();
  private readonly activeControllers = new Set<AbortController>();
  private readonly pauseReasons = new Set<MetadataPauseReason>();
  private resetGeneration = 0;

  constructor(options: MetadataRequestControllerOptions) {
    this.httpClient = options.httpClient;
    this.now = options.now ?? Date.now;
    this.rateLimits = {
      ...METADATA_RATE_LIMITS,
      ...options.rateLimits,
    };
  }

  pause(reason: MetadataPauseReason): void {
    this.pauseReasons.add(reason);
    this.abortAllActive();
  }

  resume(reason: MetadataPauseReason): void {
    this.pauseReasons.delete(reason);
  }

  isPaused(): boolean {
    return this.pauseReasons.size > 0;
  }

  clearCooldown(_providerId: MetadataProviderId): void {
    void _providerId;
  }

  clearAllBlockingCooldowns(): void {
    // Red stub
  }

  getProviderCooldownState(
    providerId: MetadataProviderId,
  ): MetadataProviderCooldownState {
    return {
      providerId,
      consecutiveFailures: 0,
      stage: 0,
      cooldownUntil: null,
      remainingMs: 0,
      nonBlocking: false,
      exhausted: false,
    };
  }

  getBlockingCooldownSummary(): MetadataBlockingCooldownSummary {
    return {
      hasActiveBlockingCooldown: false,
      remainingMs: 0,
      exhausted: false,
      blockedProviders: [],
      exhaustedProviders: [],
    };
  }

  resetForTest(): void {
    this.resetGeneration += 1;
    this.abortAllActive();
    this.pauseReasons.clear();
    this.lastCompletedAt.clear();
    this.queues.clear();
  }

  async request(
    providerId: MetadataProviderId,
    request: MetadataHttpRequest,
    options?: MetadataExecuteOptions,
  ): Promise<MetadataHttpResponse> {
    const callerSignal = options?.signal ?? request.signal;
    if (this.isPaused() || callerSignal?.aborted) {
      throw createAbortedError(request.url);
    }

    const generation = this.resetGeneration;
    const internalController = new AbortController();
    this.activeControllers.add(internalController);

    const onCallerAbort = () => {
      internalController.abort();
    };
    if (callerSignal) {
      callerSignal.addEventListener("abort", onCallerAbort, { once: true });
    }

    const previousQueue = this.queues.get(providerId) ?? Promise.resolve();
    const taskPromise = previousQueue.then(() =>
      this.executeWithRateLimitAndRetry(
        providerId,
        request,
        internalController.signal,
        generation,
        options,
      ),
    );

    const nextQueue = taskPromise.then(
      () => undefined,
      () => undefined,
    );
    this.queues.set(providerId, nextQueue);

    try {
      return await taskPromise;
    } finally {
      this.activeControllers.delete(internalController);
      if (callerSignal) {
        callerSignal.removeEventListener("abort", onCallerAbort);
      }
    }
  }

  private recordCompletion(
    providerId: MetadataProviderId,
    generation: number,
  ): void {
    if (generation === this.resetGeneration) {
      this.lastCompletedAt.set(providerId, this.now());
    }
  }

  private abortAllActive(): void {
    for (const controller of this.activeControllers) {
      controller.abort();
    }
    this.activeControllers.clear();
  }

  private getRemainingIntervalMs(
    providerId: MetadataProviderId,
    minIntervalMs: number,
  ): number {
    const lastAt = this.lastCompletedAt.get(providerId);
    if (lastAt === undefined || minIntervalMs <= 0) {
      return 0;
    }
    return Math.max(0, minIntervalMs - (this.now() - lastAt));
  }

  private async executeWithRateLimitAndRetry(
    providerId: MetadataProviderId,
    request: MetadataHttpRequest,
    signal: AbortSignal,
    generation: number,
    options?: MetadataExecuteOptions,
  ): Promise<MetadataHttpResponse> {
    if (signal.aborted) {
      throw createAbortedError(request.url);
    }

    const minIntervalMs = this.rateLimits[providerId];
    const remainingMs = this.getRemainingIntervalMs(providerId, minIntervalMs);
    if (remainingMs > 0) {
      await sleepAbortable(remainingMs, signal, request.url);
    }

    const timeoutMs =
      request.timeoutMs ??
      options?.timeoutMs ??
      METADATA_REQUEST_TIMEOUTS[providerId];

    const executeAttempt = async (
      attempt: number,
    ): Promise<MetadataHttpResponse> => {
      try {
        const response = await this.httpClient.request({
          ...request,
          timeoutMs,
          signal,
        });
        this.recordCompletion(providerId, generation);
        return response;
      } catch (error) {
        this.recordCompletion(providerId, generation);

        if (signal.aborted) {
          throw createAbortedError(request.url);
        }

        if (!(error instanceof MetadataHttpError)) {
          throw error;
        }

        const allowRetry =
          attempt < MAX_METADATA_RETRIES &&
          error.isRetryable &&
          (options?.shouldRetry ? options.shouldRetry(error, attempt) : true);

        if (!allowRetry) {
          throw error;
        }

        const backoffMs = computeRetryBackoffMs(error, attempt);
        const waitMs = Math.max(
          backoffMs,
          this.getRemainingIntervalMs(providerId, minIntervalMs),
        );
        await sleepAbortable(waitMs, signal, request.url);
        return executeAttempt(attempt + 1);
      }
    };

    return executeAttempt(0);
  }
}
