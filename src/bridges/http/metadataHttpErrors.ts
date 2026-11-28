import type { MetadataHttpErrorCode } from "./types";

export const DEFAULT_METADATA_HTTP_TIMEOUT_MS = 10_000;
export const MAX_RETRY_AFTER_MS = 30_000;

export interface MetadataHttpErrorOptions {
  readonly httpStatus?: number;
  readonly retryAfterMs?: number;
  readonly url?: string;
  readonly isRetryable?: boolean;
  readonly cause?: unknown;
}

export class MetadataHttpError extends Error {
  readonly code: MetadataHttpErrorCode;
  readonly httpStatus?: number;
  readonly retryAfterMs?: number;
  readonly url?: string;
  readonly isRetryable: boolean;

  constructor(
    code: MetadataHttpErrorCode,
    message: string,
    options?: MetadataHttpErrorOptions,
  ) {
    super(message);
    this.name = "MetadataHttpError";
    this.code = code;
    this.httpStatus = options?.httpStatus;
    this.retryAfterMs = options?.retryAfterMs;
    this.url = options?.url;
    this.isRetryable = options?.isRetryable ?? false;
  }
}

export function parseRetryAfterMs(
  _headers: Readonly<Record<string, string>> | undefined,
  _now: () => number = Date.now,
): number | undefined {
  return undefined;
}
