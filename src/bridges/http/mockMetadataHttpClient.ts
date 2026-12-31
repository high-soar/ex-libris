import {
  classifyHttpStatusError,
  DEFAULT_METADATA_HTTP_TIMEOUT_MS,
  MetadataHttpError,
  sanitizeMetadataUrl,
} from "./metadataHttpErrors";
import type {
  MetadataHttpClient,
  MetadataHttpRequest,
  MetadataHttpResponse,
} from "./types";

export interface MockMetadataHttpRouteResponse {
  readonly status?: number;
  readonly headers?: Readonly<Record<string, string>>;
  readonly bodyText?: string;
  readonly delayMs?: number;
  readonly error?: Error;
}

export type MockMetadataHttpHandler =
  | MockMetadataHttpRouteResponse
  | ((
      request: MetadataHttpRequest,
    ) =>
      MockMetadataHttpRouteResponse | Promise<MockMetadataHttpRouteResponse>);

interface PatternRoute {
  readonly pattern: RegExp;
  handler: MockMetadataHttpHandler;
}

function waitWithTimeoutAndAbort(
  delayMs: number,
  timeoutMs: number,
  signal: AbortSignal | undefined,
  url: string,
): Promise<void> {
  const safeUrl = sanitizeMetadataUrl(url);
  return new Promise<void>((resolve, reject) => {
    const onAbort = () => {
      cleanup();
      reject(
        new MetadataHttpError(
          "ABORTED",
          `書誌 API リクエストが中断されました: ${safeUrl}`,
          { url: safeUrl, isRetryable: false },
        ),
      );
    };

    const timeoutTimer = setTimeout(() => {
      cleanup();
      reject(
        new MetadataHttpError(
          "TIMEOUT",
          `書誌 API リクエストがタイムアウトしました (${timeoutMs}ms): ${safeUrl}`,
          { url: safeUrl, isRetryable: true },
        ),
      );
    }, timeoutMs);

    const delayTimer = setTimeout(() => {
      cleanup();
      resolve();
    }, delayMs);

    const cleanup = () => {
      clearTimeout(delayTimer);
      clearTimeout(timeoutTimer);
      if (signal) {
        signal.removeEventListener("abort", onAbort);
      }
    };

    if (signal) {
      signal.addEventListener("abort", onAbort, { once: true });
    }
  });
}

export class MockMetadataHttpClient implements MetadataHttpClient {
  private readonly exactRoutes = new Map<string, MockMetadataHttpHandler>();
  private readonly patternRoutes: PatternRoute[] = [];
  private readonly recordedRequests: MetadataHttpRequest[] = [];

  setResponse(
    matcher: string | RegExp,
    handler: MockMetadataHttpHandler,
  ): void {
    if (typeof matcher === "string") {
      this.exactRoutes.set(matcher, handler);
      return;
    }

    const existing = this.patternRoutes.find(
      (route) =>
        route.pattern.source === matcher.source &&
        route.pattern.flags === matcher.flags,
    );
    if (existing) {
      existing.handler = handler;
      return;
    }
    this.patternRoutes.push({ pattern: matcher, handler });
  }

  getRequests(): readonly MetadataHttpRequest[] {
    return [...this.recordedRequests];
  }

  reset(): void {
    this.exactRoutes.clear();
    this.patternRoutes.length = 0;
    this.recordedRequests.length = 0;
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

    this.recordedRequests.push(options);

    const handler = this.resolveHandler(options.url);
    if (!handler) {
      const safeUrl = sanitizeMetadataUrl(options.url);
      throw new MetadataHttpError(
        "CLIENT_ERROR",
        `モックルートが未登録です: ${safeUrl}`,
        {
          httpStatus: 404,
          url: safeUrl,
          isRetryable: false,
        },
      );
    }

    const routeResponse =
      typeof handler === "function" ? await handler(options) : handler;

    if (routeResponse.delayMs !== undefined && routeResponse.delayMs > 0) {
      const timeoutMs = options.timeoutMs ?? DEFAULT_METADATA_HTTP_TIMEOUT_MS;
      await waitWithTimeoutAndAbort(
        routeResponse.delayMs,
        timeoutMs,
        options.signal,
        options.url,
      );
    }

    if (routeResponse.error) {
      throw routeResponse.error;
    }

    const status = routeResponse.status ?? 200;
    const headers = routeResponse.headers ?? {};
    const bodyText = routeResponse.bodyText ?? "";

    if (status >= 200 && status < 300) {
      return {
        status,
        url: options.url,
        headers,
        bodyText,
      };
    }

    throw classifyHttpStatusError(status, options.url, headers);
  }

  private resolveHandler(url: string): MockMetadataHttpHandler | undefined {
    const exact = this.exactRoutes.get(url);
    if (exact) {
      return exact;
    }
    const matched = this.patternRoutes.find((route) => route.pattern.test(url));
    return matched?.handler;
  }
}
