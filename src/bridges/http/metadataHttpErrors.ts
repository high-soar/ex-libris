import { redactSensitiveText } from "../../diagnostics/diagnosticLogger";
import type { MetadataHttpErrorCode } from "./types";

export const DEFAULT_METADATA_HTTP_TIMEOUT_MS = 10_000;
export const MAX_RETRY_AFTER_MS = 600_000;

const EMBEDDED_HTTP_URL_PATTERN = /https?:\/\/[^\s"'<>]+/gi;
const TRAILING_PUNCTUATION_PATTERN = /[,;.]$/;
const CLOSING_TO_OPENING_BRACKET: Readonly<Record<string, string>> = {
  ")": "(",
  "]": "[",
  "}": "{",
};

function countChar(text: string, target: string): number {
  let count = 0;
  for (const ch of text) {
    if (ch === target) {
      count += 1;
    }
  }
  return count;
}

function splitTrailingUrlContext(matchedUrl: string): {
  readonly url: string;
  readonly suffix: string;
} {
  let url = matchedUrl;
  let suffix = "";

  for (;;) {
    const lastChar = url[url.length - 1];
    if (TRAILING_PUNCTUATION_PATTERN.test(lastChar)) {
      suffix = `${lastChar}${suffix}`;
      url = url.slice(0, -1);
      continue;
    }
    const opener = CLOSING_TO_OPENING_BRACKET[lastChar];
    if (
      opener !== undefined &&
      countChar(url, lastChar) > countChar(url, opener)
    ) {
      suffix = `${lastChar}${suffix}`;
      url = url.slice(0, -1);
      continue;
    }
    return { url, suffix };
  }
}

export function sanitizeMetadataUrl(rawUrl: string): string {
  const trimmed = rawUrl.trim();
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      return redactSensitiveText(`${parsed.origin}${parsed.pathname}`);
    }
  } catch {
    // 非 URL 文字列はフォールバック正規化へ進む
  }
  const cutIndex = trimmed.search(/[?#]/);
  const stripped = cutIndex === -1 ? trimmed : trimmed.slice(0, cutIndex);
  return redactSensitiveText(stripped);
}

export function sanitizeMetadataDiagnosticText(input: string): string {
  const withoutUrlQueries = input.replace(
    EMBEDDED_HTTP_URL_PATTERN,
    (matchedUrl) => {
      const { url, suffix } = splitTrailingUrlContext(matchedUrl);
      return `${sanitizeMetadataUrl(url)}${suffix}`;
    },
  );
  return redactSensitiveText(withoutUrlQueries);
}

export interface MetadataHttpErrorOptions {
  readonly httpStatus?: number;
  readonly retryAfterMs?: number;
  readonly url?: string;
  readonly isRetryable?: boolean;
  readonly cause?: unknown;
}

const RETRYABLE_ERROR_CODES: ReadonlySet<MetadataHttpErrorCode> = new Set([
  "TIMEOUT",
  "RATE_LIMITED",
  "SERVER_ERROR",
  "NETWORK_ERROR",
]);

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
    super(
      sanitizeMetadataDiagnosticText(message),
      options?.cause !== undefined ? { cause: options.cause } : undefined,
    );
    this.name = "MetadataHttpError";
    this.code = code;
    this.httpStatus = options?.httpStatus;
    this.retryAfterMs = options?.retryAfterMs;
    this.url =
      options?.url !== undefined ? sanitizeMetadataUrl(options.url) : undefined;
    this.isRetryable = options?.isRetryable ?? RETRYABLE_ERROR_CODES.has(code);
  }
}

export function parseRetryAfterMs(
  headers: Readonly<Record<string, string>> | undefined,
  now: () => number = Date.now,
): number | undefined {
  if (!headers) {
    return undefined;
  }

  let rawValue: string | undefined;
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() === "retry-after") {
      rawValue = value;
      break;
    }
  }

  if (rawValue === undefined) {
    return undefined;
  }

  const trimmed = rawValue.trim();
  if (trimmed.length === 0) {
    return undefined;
  }

  if (/^\d+$/.test(trimmed)) {
    const seconds = Number(trimmed);
    return Math.min(MAX_RETRY_AFTER_MS, Math.max(0, seconds * 1_000));
  }

  if (/^[+-]?\d+(\.\d+)?$/.test(trimmed)) {
    return undefined;
  }

  const parsedDateMs = Date.parse(trimmed);
  if (!Number.isFinite(parsedDateMs)) {
    return undefined;
  }

  return Math.min(MAX_RETRY_AFTER_MS, Math.max(0, parsedDateMs - now()));
}

export function classifyHttpStatusError(
  status: number,
  url: string,
  headers: Readonly<Record<string, string>>,
  now: () => number = Date.now,
): MetadataHttpError {
  const safeUrl = sanitizeMetadataUrl(url);
  if (status === 429) {
    const retryAfterMs = parseRetryAfterMs(headers, now);
    return new MetadataHttpError(
      "RATE_LIMITED",
      `書誌 API レート制限 (HTTP 429): ${safeUrl}`,
      {
        httpStatus: 429,
        retryAfterMs,
        url: safeUrl,
        isRetryable: true,
      },
    );
  }

  if (status >= 500) {
    return new MetadataHttpError(
      "SERVER_ERROR",
      `書誌 API サーバーエラー (HTTP ${status}): ${safeUrl}`,
      {
        httpStatus: status,
        url: safeUrl,
        isRetryable: true,
      },
    );
  }

  if (status >= 400) {
    return new MetadataHttpError(
      "CLIENT_ERROR",
      `書誌 API クライアントエラー (HTTP ${status}): ${safeUrl}`,
      {
        httpStatus: status,
        url: safeUrl,
        isRetryable: false,
      },
    );
  }

  return new MetadataHttpError(
    "NETWORK_ERROR",
    `書誌 API 予期しない応答ステータス (HTTP ${status}): ${safeUrl}`,
    {
      httpStatus: status,
      url: safeUrl,
      isRetryable: true,
    },
  );
}
