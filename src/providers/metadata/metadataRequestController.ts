import {
  MAX_RETRY_AFTER_MS,
  MetadataHttpError,
  sanitizeMetadataUrl,
} from "../../bridges/http/metadataHttpErrors";
import type {
  MetadataHttpClient,
  MetadataHttpErrorCode,
  MetadataHttpRequest,
  MetadataHttpResponse,
} from "../../bridges/http/types";
import { diagnosticLogger } from "../../diagnostics/diagnosticLogger";
import type { DiagnosticLogger } from "../../diagnostics/types";
import type {
  MetadataBlockingCooldownSummary,
  MetadataCooldownPolicy,
  MetadataExecuteOptions,
  MetadataPauseReason,
  MetadataProviderCooldownState,
  MetadataProviderId,
  MetadataRequestGate,
} from "./types";

export const METADATA_RATE_LIMITS: Readonly<
  Record<MetadataProviderId, number>
> = {
  ndl: 3_000,
  anilist: 2_500,
  "google-books": 1_500,
};

export const GOOGLE_BOOKS_KEYLESS_MIN_INTERVAL_MS = 2_000;

export const METADATA_REQUEST_TIMEOUTS: Readonly<
  Record<MetadataProviderId, number>
> = {
  ndl: 15_000,
  anilist: 10_000,
  "google-books": 10_000,
};

export const DEFAULT_METADATA_REQUEST_TIMEOUT_MS = 10_000;
export const MAX_METADATA_RETRIES = 1;
export const BASE_METADATA_BACKOFF_MS = 1_000;
export const RATE_LIMITED_METADATA_BACKOFF_MS = 3_000;
export const MAX_IN_REQUEST_RETRY_BACKOFF_MS = 30_000;
export const MAX_METADATA_BACKOFF_MS = MAX_IN_REQUEST_RETRY_BACKOFF_MS;
export const METADATA_RETRY_JITTER_RATIO = 0.2;
export const PROVIDER_COOLDOWN_FAILURE_THRESHOLD = 2;
export const PROVIDER_COOLDOWN_STEPS_MS = [60_000, 180_000, 600_000] as const;
export const KEYLESS_GOOGLE_BOOKS_COOLDOWN_MS = 900_000;
export const DEFAULT_METADATA_MAX_RESULTS = 5;

interface MutableProviderCooldownState {
  consecutiveFailures: number;
  stage: number;
  cooldownUntil: number | null;
  nonBlocking: boolean;
  exhausted: boolean;
}

interface MutableProviderLogState {
  lastErrorCode: MetadataHttpErrorCode | null;
  suppressedCount: number;
}

interface CooldownTransitionResult {
  readonly kind: "none" | "cooldown" | "exhausted";
  readonly durationMs: number;
  readonly stage: number;
  readonly nonBlocking: boolean;
}

function defaultIsOnline(): boolean {
  return typeof navigator === "undefined" || navigator.onLine !== false;
}

function applyJitter(baseMs: number, random: () => number): number {
  const clampedRandom = Math.min(1, Math.max(0, random()));
  const factor = 1 + (clampedRandom * 2 - 1) * METADATA_RETRY_JITTER_RATIO;
  return Math.min(
    MAX_IN_REQUEST_RETRY_BACKOFF_MS,
    Math.max(0, Math.round(baseMs * factor)),
  );
}

function computeRetryBackoffMs(
  error: MetadataHttpError,
  attempt: number,
  random: () => number,
): number {
  if (error.retryAfterMs !== undefined) {
    return Math.min(
      MAX_IN_REQUEST_RETRY_BACKOFF_MS,
      Math.max(0, error.retryAfterMs),
    );
  }
  const baseMs =
    error.code === "RATE_LIMITED"
      ? RATE_LIMITED_METADATA_BACKOFF_MS * 2 ** attempt
      : BASE_METADATA_BACKOFF_MS * 2 ** attempt;
  return applyJitter(baseMs, random);
}

function isInRequestRetryableError(error: MetadataHttpError): boolean {
  if (!error.isRetryable) {
    return false;
  }
  if (error.code === "RATE_LIMITED") {
    return (
      error.retryAfterMs === undefined ||
      error.retryAfterMs <= MAX_IN_REQUEST_RETRY_BACKOFF_MS
    );
  }
  return error.code === "SERVER_ERROR" || error.code === "TIMEOUT";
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

export interface ClearAllBlockingCooldownsOptions {
  readonly includeActive?: boolean;
}

function createAbortedError(url: string): MetadataHttpError {
  const safeUrl = sanitizeMetadataUrl(url);
  return new MetadataHttpError(
    "ABORTED",
    `書誌 API リクエストが中断されました: ${safeUrl}`,
    { url: safeUrl, isRetryable: false },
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
  private readonly random: () => number;
  private readonly isOnline: () => boolean;
  private readonly logger: DiagnosticLogger;
  private readonly queues = new Map<MetadataProviderId, Promise<void>>();
  private readonly lastCompletedAt = new Map<MetadataProviderId, number>();
  private readonly cooldownStates = new Map<
    MetadataProviderId,
    MutableProviderCooldownState
  >();
  private readonly logStates = new Map<
    MetadataProviderId,
    MutableProviderLogState
  >();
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
    this.random = options.random ?? Math.random;
    this.isOnline = options.isOnline ?? defaultIsOnline;
    this.logger = options.logger ?? diagnosticLogger;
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

  clearCooldown(providerId: MetadataProviderId): void {
    this.cooldownStates.delete(providerId);
    this.logStates.delete(providerId);
  }

  clearAllBlockingCooldowns(options?: ClearAllBlockingCooldownsOptions): void {
    const includeActive = options?.includeActive === true;
    for (const [providerId, state] of this.cooldownStates) {
      if (state.nonBlocking) {
        continue;
      }
      if (includeActive || state.exhausted) {
        this.cooldownStates.delete(providerId);
        this.logStates.delete(providerId);
      }
    }
  }

  getProviderCooldownState(
    providerId: MetadataProviderId,
  ): MetadataProviderCooldownState {
    const state = this.cooldownStates.get(providerId);
    if (!state) {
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
    const remainingMs =
      state.cooldownUntil !== null
        ? Math.max(0, state.cooldownUntil - this.now())
        : 0;
    return {
      providerId,
      consecutiveFailures: state.consecutiveFailures,
      stage: state.stage,
      cooldownUntil: remainingMs > 0 ? state.cooldownUntil : null,
      remainingMs,
      nonBlocking: state.nonBlocking,
      exhausted: state.exhausted,
    };
  }

  getBlockingCooldownSummary(): MetadataBlockingCooldownSummary {
    const blockedProviders: MetadataProviderId[] = [];
    const exhaustedProviders: MetadataProviderId[] = [];
    let maxRemainingMs = 0;

    for (const [providerId, state] of this.cooldownStates) {
      if (state.nonBlocking) {
        continue;
      }
      if (state.exhausted) {
        exhaustedProviders.push(providerId);
      }
      if (state.cooldownUntil !== null) {
        const remainingMs = Math.max(0, state.cooldownUntil - this.now());
        if (remainingMs > 0) {
          blockedProviders.push(providerId);
          maxRemainingMs = Math.max(maxRemainingMs, remainingMs);
        }
      }
    }

    return {
      hasActiveBlockingCooldown: blockedProviders.length > 0,
      remainingMs: maxRemainingMs,
      exhausted: exhaustedProviders.length > 0,
      blockedProviders,
      exhaustedProviders,
    };
  }

  resetForTest(): void {
    this.resetGeneration += 1;
    this.abortAllActive();
    this.pauseReasons.clear();
    this.lastCompletedAt.clear();
    this.queues.clear();
    this.cooldownStates.clear();
    this.logStates.clear();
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

    this.assertOnline(providerId, request.url);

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

  private recordLogErrorCode(
    providerId: MetadataProviderId,
    code: MetadataHttpErrorCode,
  ): MutableProviderLogState {
    let logState = this.logStates.get(providerId);
    if (!logState) {
      logState = { lastErrorCode: null, suppressedCount: 0 };
      this.logStates.set(providerId, logState);
    }
    if (logState.lastErrorCode === code) {
      logState.suppressedCount += 1;
    } else {
      logState.lastErrorCode = code;
      logState.suppressedCount = 0;
    }
    return logState;
  }

  private assertOnline(providerId: MetadataProviderId, url: string): void {
    if (this.isOnline()) {
      return;
    }
    const safeUrl = sanitizeMetadataUrl(url);
    const logState = this.recordLogErrorCode(providerId, "NETWORK_ERROR");
    if (logState.suppressedCount === 0) {
      this.logger.warn(
        "metadata-http",
        `オフラインのため書誌 API リクエストをスキップしました (${providerId}): ${safeUrl}`,
      );
    }
    throw new MetadataHttpError(
      "NETWORK_ERROR",
      `オフラインのため書誌 API リクエストをスキップしました: ${safeUrl}`,
      { url: safeUrl, isRetryable: true },
    );
  }

  private recordProviderSuccess(
    providerId: MetadataProviderId,
    url: string,
  ): void {
    const prevCooldown = this.cooldownStates.get(providerId);
    const prevLog = this.logStates.get(providerId);
    const suppressedCount = prevLog?.suppressedCount ?? 0;
    const clearedStage = prevCooldown?.stage ?? 0;

    if (suppressedCount > 0 || clearedStage > 0) {
      this.logger.info(
        "metadata-http",
        `書誌 API 通信復帰 (${providerId}): ${sanitizeMetadataUrl(url)}`,
        `suppressed=${suppressedCount}, clearedStage=${clearedStage}`,
      );
    }

    this.cooldownStates.delete(providerId);
    this.logStates.delete(providerId);
  }

  private updateCooldownStateForFailure(
    providerId: MetadataProviderId,
    error: MetadataHttpError,
    cooldownPolicy: MetadataCooldownPolicy,
  ): CooldownTransitionResult {
    const now = this.now();
    const existingState = this.cooldownStates.get(providerId);

    if (cooldownPolicy === "keyless-quota") {
      if (error.httpStatus === 429 || error.httpStatus === 403) {
        const nextState: MutableProviderCooldownState = {
          consecutiveFailures: (existingState?.consecutiveFailures ?? 0) + 1,
          stage: 1,
          cooldownUntil: now + KEYLESS_GOOGLE_BOOKS_COOLDOWN_MS,
          nonBlocking: true,
          exhausted: false,
        };
        this.cooldownStates.set(providerId, nextState);
        return {
          kind: "cooldown",
          durationMs: KEYLESS_GOOGLE_BOOKS_COOLDOWN_MS,
          stage: nextState.stage,
          nonBlocking: true,
        };
      }
      return { kind: "none", durationMs: 0, stage: 0, nonBlocking: false };
    }

    if (
      error.code !== "RATE_LIMITED" &&
      error.code !== "TIMEOUT" &&
      error.code !== "SERVER_ERROR"
    ) {
      return { kind: "none", durationMs: 0, stage: 0, nonBlocking: false };
    }

    const nextState: MutableProviderCooldownState = existingState ?? {
      consecutiveFailures: 0,
      stage: 0,
      cooldownUntil: null,
      nonBlocking: false,
      exhausted: false,
    };
    nextState.nonBlocking = false;
    nextState.consecutiveFailures += 1;

    const shouldEnterCooldown =
      nextState.consecutiveFailures >= PROVIDER_COOLDOWN_FAILURE_THRESHOLD ||
      (error.code === "RATE_LIMITED" &&
        (error.retryAfterMs ?? 0) > MAX_IN_REQUEST_RETRY_BACKOFF_MS);
    const isCooldownActive =
      nextState.cooldownUntil !== null && now < nextState.cooldownUntil;

    let transition: CooldownTransitionResult = {
      kind: "none",
      durationMs: 0,
      stage: 0,
      nonBlocking: false,
    };

    if (shouldEnterCooldown && !isCooldownActive) {
      if (nextState.stage >= PROVIDER_COOLDOWN_STEPS_MS.length) {
        nextState.exhausted = true;
        nextState.cooldownUntil = null;
        transition = {
          kind: "exhausted",
          durationMs: 0,
          stage: nextState.stage,
          nonBlocking: false,
        };
      } else {
        const nextStage = nextState.stage + 1;
        const stepMs = PROVIDER_COOLDOWN_STEPS_MS[nextStage - 1];
        const durationMs = Math.min(
          MAX_RETRY_AFTER_MS,
          Math.max(stepMs, error.retryAfterMs ?? 0),
        );
        nextState.stage = nextStage;
        nextState.cooldownUntil = now + durationMs;
        nextState.exhausted = false;
        transition = {
          kind: "cooldown",
          durationMs,
          stage: nextStage,
          nonBlocking: false,
        };
      }
    }

    this.cooldownStates.set(providerId, nextState);
    return transition;
  }

  private recordProviderFailure(
    providerId: MetadataProviderId,
    error: MetadataHttpError,
    url: string,
    cooldownPolicy: MetadataCooldownPolicy,
  ): void {
    const safeUrl = sanitizeMetadataUrl(url);
    const logState = this.recordLogErrorCode(providerId, error.code);
    const transition = this.updateCooldownStateForFailure(
      providerId,
      error,
      cooldownPolicy,
    );

    if (transition.kind === "exhausted") {
      this.logger.warn(
        "metadata-http",
        `書誌 API クールダウン上限到達 (${providerId} / ${error.code}): ${safeUrl}`,
        `stage=${transition.stage}, suppressed=${logState.suppressedCount}`,
      );
      return;
    }

    if (transition.kind === "cooldown") {
      const waitSec = Math.ceil(transition.durationMs / 1_000);
      const modeLabel = transition.nonBlocking
        ? "non-blocking"
        : `stage=${transition.stage}`;
      this.logger.warn(
        "metadata-http",
        `書誌 API クールダウン開始 (${providerId} / ${error.code} / ${waitSec}s): ${safeUrl}`,
        `${modeLabel}, suppressed=${logState.suppressedCount}`,
      );
      return;
    }

    if (logState.suppressedCount === 0) {
      this.logger.warn(
        "metadata-http",
        `書誌 API リクエスト失敗 (${providerId} / ${error.code}): ${safeUrl}`,
        error.httpStatus !== undefined
          ? `status=${error.httpStatus}`
          : undefined,
      );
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

    const activeCooldown = this.cooldownStates.get(providerId);
    if (
      options?.bypassCooldown !== true &&
      activeCooldown !== undefined &&
      activeCooldown.cooldownUntil !== null
    ) {
      const remainingCooldownMs = activeCooldown.cooldownUntil - this.now();
      if (remainingCooldownMs > 0) {
        const safeUrl = sanitizeMetadataUrl(request.url);
        throw new MetadataHttpError(
          "RATE_LIMITED",
          `書誌 API クールダウン中のためリクエストをスキップしました (${providerId}): ${safeUrl}`,
          {
            httpStatus: 429,
            retryAfterMs: remainingCooldownMs,
            url: safeUrl,
            isRetryable: !activeCooldown.nonBlocking,
          },
        );
      }
    }

    const minIntervalMs = options?.minIntervalMs ?? this.rateLimits[providerId];
    const remainingMs = this.getRemainingIntervalMs(providerId, minIntervalMs);
    if (remainingMs > 0) {
      await sleepAbortable(remainingMs, signal, request.url);
    }

    this.assertOnline(providerId, request.url);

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
          suppressErrorLog: true,
        });
        this.recordCompletion(providerId, generation);
        this.recordProviderSuccess(providerId, request.url);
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
          isInRequestRetryableError(error) &&
          (options?.shouldRetry ? options.shouldRetry(error, attempt) : true);

        if (!allowRetry) {
          this.recordProviderFailure(
            providerId,
            error,
            request.url,
            options?.cooldownPolicy ?? "standard",
          );
          throw error;
        }

        const backoffMs = computeRetryBackoffMs(error, attempt, this.random);
        const waitMs = Math.max(
          backoffMs,
          this.getRemainingIntervalMs(providerId, minIntervalMs),
        );
        await sleepAbortable(waitMs, signal, request.url);
        this.assertOnline(providerId, request.url);
        return executeAttempt(attempt + 1);
      }
    };

    return executeAttempt(0);
  }
}
