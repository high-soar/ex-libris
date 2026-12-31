import type { HttpOptions, HttpResponse } from "@capacitor/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mockCapacitorHttpRequest = vi.hoisted(() =>
  vi.fn<(options: HttpOptions) => Promise<HttpResponse>>(),
);

vi.mock("@capacitor/core", () => ({
  CapacitorHttp: {
    request: mockCapacitorHttpRequest,
  },
}));

import { createDiagnosticLogger } from "../../diagnostics/diagnosticLogger";
import { APP_VERSION } from "../../shared/constants/app";
import { CapacitorMetadataHttpClient } from "./capacitorMetadataHttpClient";
import { MetadataHttpError } from "./metadataHttpErrors";

describe("CapacitorMetadataHttpClient", () => {
  beforeEach(() => {
    mockCapacitorHttpRequest.mockReset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("GET リクエストで既定 User-Agent・responseType: text・10s タイムアウトを設定し文字列応答を返す (AC-MD-01)", async () => {
    mockCapacitorHttpRequest.mockResolvedValue({
      status: 200,
      url: "https://ndlsearch.ndl.go.jp/api/opensearch?title=test",
      headers: { "Content-Type": "application/xml" },
      data: "<rss><channel></channel></rss>",
    });

    const client = new CapacitorMetadataHttpClient();
    const response = await client.request({
      url: "https://ndlsearch.ndl.go.jp/api/opensearch?title=test",
      method: "GET",
    });

    expect(mockCapacitorHttpRequest).toHaveBeenCalledWith({
      url: "https://ndlsearch.ndl.go.jp/api/opensearch?title=test",
      method: "GET",
      headers: {
        "User-Agent": `ExLibris/${APP_VERSION} (Android; ComicReader)`,
      },
      responseType: "text",
      connectTimeout: 10_000,
      readTimeout: 10_000,
    });
    expect(response).toEqual({
      status: 200,
      url: "https://ndlsearch.ndl.go.jp/api/opensearch?title=test",
      headers: { "Content-Type": "application/xml" },
      bodyText: "<rss><channel></channel></rss>",
    });
  });

  it("POST リクエストで指定ヘッダ・ボディ・タイムアウトを渡しオブジェクトおよび空の data を文字列へ正規化する (AC-MD-01)", async () => {
    mockCapacitorHttpRequest
      .mockResolvedValueOnce({
        status: 201,
        url: "",
        headers: { "Content-Type": "application/json" },
        data: { data: { Page: { media: [] } } },
      })
      .mockResolvedValueOnce({
        status: 204,
        url: "https://graphql.anilist.co",
        headers: {},
        data: null,
      });

    const client = new CapacitorMetadataHttpClient();
    const first = await client.request({
      url: "https://graphql.anilist.co",
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "user-agent": "CustomAgent/1.0",
      },
      body: JSON.stringify({ query: "{ Page { media { id } } }" }),
      timeoutMs: 5_000,
    });

    expect(mockCapacitorHttpRequest).toHaveBeenNthCalledWith(1, {
      url: "https://graphql.anilist.co",
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "user-agent": "CustomAgent/1.0",
      },
      data: JSON.stringify({ query: "{ Page { media { id } } }" }),
      responseType: "text",
      connectTimeout: 5_000,
      readTimeout: 5_000,
    });
    expect(first.url).toBe("https://graphql.anilist.co");
    expect(first.bodyText).toBe('{"data":{"Page":{"media":[]}}}');

    const second = await client.request({
      url: "https://graphql.anilist.co",
      method: "POST",
    });
    expect(second.bodyText).toBe("");
  });

  it("既に中断済みの AbortSignal を渡した場合は通信せず即座に ABORTED エラーを送出する (AC-MD-01)", async () => {
    const controller = new AbortController();
    controller.abort();

    const client = new CapacitorMetadataHttpClient();
    await expect(
      client.request({
        url: "https://ndlsearch.ndl.go.jp/api/opensearch?title=test",
        method: "GET",
        signal: controller.signal,
      }),
    ).rejects.toMatchObject({
      name: "MetadataHttpError",
      code: "ABORTED",
      isRetryable: false,
    });

    expect(mockCapacitorHttpRequest).not.toHaveBeenCalled();
  });

  it("通信中に AbortSignal が発火すると ABORTED で拒否し、正常完了時もリスナーを解除する (AC-MD-01)", async () => {
    let rejectPending!: (reason?: unknown) => void;
    mockCapacitorHttpRequest.mockImplementationOnce(
      () =>
        new Promise<HttpResponse>((_resolve, reject) => {
          rejectPending = reject;
        }),
    );

    const controller = new AbortController();
    const removeSpy = vi.spyOn(controller.signal, "removeEventListener");
    const client = new CapacitorMetadataHttpClient();

    const promise = client.request({
      url: "https://ndlsearch.ndl.go.jp/api/opensearch?title=test",
      method: "GET",
      signal: controller.signal,
    });
    controller.abort();

    await expect(promise).rejects.toMatchObject({
      code: "ABORTED",
      isRetryable: false,
    });
    expect(removeSpy).toHaveBeenCalledWith("abort", expect.any(Function));

    // 後続のネイティブ拒否が未処理リジェクションにならないことを確認
    rejectPending(new Error("late native error"));
    await Promise.resolve();

    // 正常完了時も finally でリスナー解除されること
    mockCapacitorHttpRequest.mockResolvedValueOnce({
      status: 200,
      url: "https://ndlsearch.ndl.go.jp/api/opensearch?title=ok",
      headers: {},
      data: "<rss/>",
    });
    const okController = new AbortController();
    const okRemoveSpy = vi.spyOn(okController.signal, "removeEventListener");
    const okRes = await client.request({
      url: "https://ndlsearch.ndl.go.jp/api/opensearch?title=ok",
      method: "GET",
      signal: okController.signal,
    });
    expect(okRes.status).toBe(200);
    expect(okRemoveSpy).toHaveBeenCalledWith("abort", expect.any(Function));
  });

  it("429・5xx・4xx・その他非2xxステータスを正しく分類し URL クエリ除去済みの診断ログを記録する (AC-MD-01, AC-MD-06)", async () => {
    const logger = createDiagnosticLogger(20);
    const fixedNow = () => Date.UTC(2026, 10, 28, 12, 0, 0);
    const client = new CapacitorMetadataHttpClient({ logger, now: fixedNow });
    const secretUrl =
      "https://www.googleapis.com/books/v1/volumes?q=intitle:秘密作品&key=AIzaSecret999";

    mockCapacitorHttpRequest
      .mockResolvedValueOnce({
        status: 429,
        url: secretUrl,
        headers: { "Retry-After": "120" },
        data: "Too Many Requests",
      })
      .mockResolvedValueOnce({
        status: 503,
        url: secretUrl,
        headers: {},
        data: "Service Unavailable",
      })
      .mockResolvedValueOnce({
        status: 403,
        url: secretUrl,
        headers: {},
        data: "Forbidden",
      })
      .mockResolvedValueOnce({
        status: 302,
        url: secretUrl,
        headers: {},
        data: "",
      });

    await expect(
      client.request({ url: secretUrl, method: "GET" }),
    ).rejects.toMatchObject({
      code: "RATE_LIMITED",
      httpStatus: 429,
      retryAfterMs: 120_000,
      isRetryable: true,
      url: "https://www.googleapis.com/books/v1/volumes",
    });

    await expect(
      client.request({ url: secretUrl, method: "GET" }),
    ).rejects.toMatchObject({
      code: "SERVER_ERROR",
      httpStatus: 503,
      isRetryable: true,
    });

    await expect(
      client.request({ url: secretUrl, method: "GET" }),
    ).rejects.toMatchObject({
      code: "CLIENT_ERROR",
      httpStatus: 403,
      isRetryable: false,
    });

    await expect(
      client.request({ url: secretUrl, method: "GET" }),
    ).rejects.toMatchObject({
      code: "NETWORK_ERROR",
      httpStatus: 302,
      isRetryable: true,
    });

    const report = logger.formatReport();
    expect(report).not.toContain("AIzaSecret999");
    expect(report).not.toContain("秘密作品");
    expect(report).not.toContain("?q=");
    expect(report).toContain("https://www.googleapis.com/books/v1/volumes");
    expect(logger.getEntries()).toHaveLength(4);
  });

  it("ネイティブ例外を TIMEOUT / NETWORK_ERROR へ分類し URL クエリと機密を除去する (AC-MD-01, AC-MD-06)", async () => {
    const logger = createDiagnosticLogger(20);
    const client = new CapacitorMetadataHttpClient({ logger });
    const secretUrl =
      "https://www.googleapis.com/books/v1/volumes?q=intitle:秘密作品B&key=AIzaTimeoutKey";

    mockCapacitorHttpRequest
      .mockRejectedValueOnce(
        new Error(
          `Socket timed out while reading ${secretUrl} with Bearer ya29.native_secret`,
        ),
      )
      .mockRejectedValueOnce("Connection reset by peer");

    const timeoutErr = await client
      .request({ url: secretUrl, method: "GET" })
      .catch((e: unknown) => e);
    expect(timeoutErr).toBeInstanceOf(MetadataHttpError);
    expect((timeoutErr as MetadataHttpError).code).toBe("TIMEOUT");
    expect((timeoutErr as MetadataHttpError).isRetryable).toBe(true);
    expect((timeoutErr as MetadataHttpError).url).toBe(
      "https://www.googleapis.com/books/v1/volumes",
    );
    expect((timeoutErr as MetadataHttpError).message).not.toContain(
      "秘密作品B",
    );
    expect((timeoutErr as MetadataHttpError).message).not.toContain(
      "AIzaTimeoutKey",
    );
    expect((timeoutErr as MetadataHttpError).message).toContain(
      "Bearer [REDACTED]",
    );

    const networkErr = await client
      .request({ url: secretUrl, method: "GET" })
      .catch((e: unknown) => e);
    expect(networkErr).toBeInstanceOf(MetadataHttpError);
    expect((networkErr as MetadataHttpError).code).toBe("NETWORK_ERROR");
    expect((networkErr as MetadataHttpError).isRetryable).toBe(true);

    const report = logger.formatReport();
    expect(report).not.toContain("AIzaTimeoutKey");
    expect(report).not.toContain("秘密作品B");
    expect(report).not.toContain("ya29.native_secret");
    expect(report).toContain("https://www.googleapis.com/books/v1/volumes");
    expect(report).toContain("Bearer [REDACTED]");
  });

  it("suppressErrorLog: true 指定時は HTTP ステータスエラー・ネイティブ例外とも個別診断ログを抑止する (AC-MD-01, AC-MD-06)", async () => {
    const logger = createDiagnosticLogger(20);
    const client = new CapacitorMetadataHttpClient({ logger });
    const url =
      "https://ndlsearch.ndl.go.jp/api/opensearch?title=秘密タイトル&creator=秘密著者";

    mockCapacitorHttpRequest
      .mockResolvedValueOnce({
        status: 429,
        url,
        headers: { "Retry-After": "90" },
        data: "Too Many Requests",
      })
      .mockRejectedValueOnce(new Error("Socket timed out"));

    await expect(
      client.request({ url, method: "GET", suppressErrorLog: true }),
    ).rejects.toMatchObject({
      code: "RATE_LIMITED",
      httpStatus: 429,
      retryAfterMs: 90_000,
      url: "https://ndlsearch.ndl.go.jp/api/opensearch",
    });

    await expect(
      client.request({ url, method: "GET", suppressErrorLog: true }),
    ).rejects.toMatchObject({
      code: "TIMEOUT",
      url: "https://ndlsearch.ndl.go.jp/api/opensearch",
    });

    expect(logger.getEntries()).toHaveLength(0);
  });
});
