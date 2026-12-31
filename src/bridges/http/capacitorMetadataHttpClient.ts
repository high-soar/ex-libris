import {
  CapacitorHttp,
  type HttpOptions,
  type HttpResponse,
} from "@capacitor/core";
import { diagnosticLogger } from "../../diagnostics/diagnosticLogger";
import type { DiagnosticLogger } from "../../diagnostics/types";
import { APP_VERSION } from "../../shared/constants/app";
import {
  classifyHttpStatusError,
  DEFAULT_METADATA_HTTP_TIMEOUT_MS,
  MetadataHttpError,
  sanitizeMetadataDiagnosticText,
  sanitizeMetadataUrl,
} from "./metadataHttpErrors";
import type {
  MetadataHttpClient,
  MetadataHttpRequest,
  MetadataHttpResponse,
} from "./types";

const DEFAULT_USER_AGENT = `ExLibris/${APP_VERSION} (Android; ComicReader)`;
const TIMEOUT_MESSAGE_PATTERN = /timeout|timed\s*out/i;

export interface CapacitorMetadataHttpClientOptions {
  readonly logger?: DiagnosticLogger;
  readonly now?: () => number;
}

function buildRequestHeaders(
  headers?: Readonly<Record<string, string>>,
): Record<string, string> {
  const result: Record<string, string> = headers ? { ...headers } : {};
  const hasUserAgent = Object.keys(result).some(
    (key) => key.toLowerCase() === "user-agent",
  );
  if (!hasUserAgent) {
    result["User-Agent"] = DEFAULT_USER_AGENT;
  }
  return result;
}

function normalizeBodyText(data: unknown): string {
  if (typeof data === "string") {
    return data;
  }
  if (data === null || data === undefined) {
    return "";
  }
  return JSON.stringify(data);
}

function extractErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function raceWithAbort<T>(
  promise: Promise<T>,
  signal: AbortSignal | undefined,
  url: string,
): Promise<T> {
  if (!signal) {
    return promise;
  }

  let onAbort!: () => void;
  const abortPromise = new Promise<never>((_resolve, reject) => {
    onAbort = () => {
      const safeUrl = sanitizeMetadataUrl(url);
      reject(
        new MetadataHttpError(
          "ABORTED",
          `書誌 API リクエストが中断されました: ${safeUrl}`,
          { url: safeUrl, isRetryable: false },
        ),
      );
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });

  // 中断後に元のネイティブ Promise が拒否されても未処理リジェクションにならないよう抑止する
  promise.catch(() => {});

  try {
    return await Promise.race([promise, abortPromise]);
  } finally {
    signal.removeEventListener("abort", onAbort);
  }
}

export class CapacitorMetadataHttpClient implements MetadataHttpClient {
  private readonly logger: DiagnosticLogger;
  private readonly now: () => number;

  constructor(options?: CapacitorMetadataHttpClientOptions) {
    this.logger = options?.logger ?? diagnosticLogger;
    this.now = options?.now ?? Date.now;
  }

  async request(options: MetadataHttpRequest): Promise<MetadataHttpResponse> {
    if (options.signal?.aborted) {
      const safeUrl = sanitizeMetadataUrl(options.url);
      throw new MetadataHttpError(
        "ABORTED",
        `書誌 API リクエストが中断されました: ${safeUrl}`,
        { url: safeUrl, isRetryable: false },
      );
    }

    const timeoutMs = options.timeoutMs ?? DEFAULT_METADATA_HTTP_TIMEOUT_MS;
    const requestOptions: HttpOptions = {
      url: options.url,
      method: options.method,
      headers: buildRequestHeaders(options.headers),
      ...(options.body !== undefined ? { data: options.body } : {}),
      responseType: "text",
      connectTimeout: timeoutMs,
      readTimeout: timeoutMs,
    };

    let rawResponse: HttpResponse;
    try {
      rawResponse = await raceWithAbort(
        CapacitorHttp.request(requestOptions),
        options.signal,
        options.url,
      );
    } catch (error) {
      if (error instanceof MetadataHttpError) {
        throw error;
      }
      const rawMessage = extractErrorMessage(error);
      const safeMessage = sanitizeMetadataDiagnosticText(rawMessage);
      const safeUrl = sanitizeMetadataUrl(options.url);
      const isTimeout = TIMEOUT_MESSAGE_PATTERN.test(rawMessage);
      const code = isTimeout ? "TIMEOUT" : "NETWORK_ERROR";
      if (options.suppressErrorLog !== true) {
        this.logger.warn(
          "metadata-http",
          `書誌 API 通信失敗 (${code}): ${safeUrl}`,
          safeMessage,
        );
      }
      throw new MetadataHttpError(
        code,
        `書誌 API 通信エラー (${code}): ${safeMessage}`,
        {
          url: safeUrl,
          isRetryable: true,
          cause: error,
        },
      );
    }

    const headers: Record<string, string> = rawResponse.headers;
    const bodyText = normalizeBodyText(rawResponse.data);

    if (rawResponse.status >= 200 && rawResponse.status < 300) {
      return {
        status: rawResponse.status,
        url: rawResponse.url || options.url,
        headers,
        bodyText,
      };
    }

    const httpError = classifyHttpStatusError(
      rawResponse.status,
      options.url,
      headers,
      this.now,
    );
    if (options.suppressErrorLog !== true) {
      this.logger.warn(
        "metadata-http",
        `書誌 API HTTP エラー (${httpError.code} / ${rawResponse.status}): ${sanitizeMetadataUrl(options.url)}`,
      );
    }
    throw httpError;
  }
}
