import { afterEach, describe, expect, it, vi } from "vitest";
import { MetadataHttpError } from "./metadataHttpErrors";
import { MockMetadataHttpClient } from "./mockMetadataHttpClient";

describe("MockMetadataHttpClient", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("完全一致ルートを正規表現ルートより優先し、reset でルートと履歴を初期化する (AC-MD-01)", async () => {
    const client = new MockMetadataHttpClient();
    client.setResponse(/^https:\/\/example\.com\/api/, {
      status: 200,
      bodyText: "regex-match",
    });
    client.setResponse("https://example.com/api/exact", {
      status: 200,
      headers: { "X-Source": "exact" },
      bodyText: "exact-match",
    });

    const exactRes = await client.request({
      url: "https://example.com/api/exact",
      method: "GET",
    });
    expect(exactRes).toEqual({
      status: 200,
      url: "https://example.com/api/exact",
      headers: { "X-Source": "exact" },
      bodyText: "exact-match",
    });

    const regexRes = await client.request({
      url: "https://example.com/api/other",
      method: "GET",
    });
    expect(regexRes.bodyText).toBe("regex-match");
    expect(client.getRequests()).toHaveLength(2);

    // 同一正規表現の上書き登録を確認
    client.setResponse(/^https:\/\/example\.com\/api/, () => ({
      bodyText: "updated-regex",
    }));
    const updatedRes = await client.request({
      url: "https://example.com/api/other",
      method: "GET",
    });
    expect(updatedRes.bodyText).toBe("updated-regex");

    client.reset();
    expect(client.getRequests()).toHaveLength(0);
    await expect(
      client.request({ url: "https://example.com/api/exact", method: "GET" }),
    ).rejects.toMatchObject({
      code: "CLIENT_ERROR",
      httpStatus: 404,
      isRetryable: false,
    });
  });

  it("429・5xx・4xx・非2xx・カスタムエラー送出を正しく分類する (AC-MD-01, AC-MD-06)", async () => {
    const client = new MockMetadataHttpClient();
    client.setResponse("https://example.com/429", {
      status: 429,
      headers: { "Retry-After": "3" },
    });
    client.setResponse("https://example.com/500", { status: 500 });
    client.setResponse(
      "https://example.com/403?title=秘密作品&key=SecretApiKey",
      {
        status: 403,
      },
    );
    client.setResponse("https://example.com/302", { status: 302 });
    client.setResponse("https://example.com/err", {
      error: new MetadataHttpError("NETWORK_ERROR", "offline"),
    });

    await expect(
      client.request({ url: "https://example.com/429", method: "GET" }),
    ).rejects.toMatchObject({
      code: "RATE_LIMITED",
      httpStatus: 429,
      retryAfterMs: 3_000,
      isRetryable: true,
    });

    await expect(
      client.request({ url: "https://example.com/500", method: "GET" }),
    ).rejects.toMatchObject({
      code: "SERVER_ERROR",
      httpStatus: 500,
      isRetryable: true,
    });

    const err403 = await client
      .request({
        url: "https://example.com/403?title=秘密作品&key=SecretApiKey",
        method: "GET",
      })
      .catch((e: unknown) => e);
    expect(err403).toMatchObject({
      code: "CLIENT_ERROR",
      httpStatus: 403,
      isRetryable: false,
      url: "https://example.com/403",
    });
    expect((err403 as MetadataHttpError).message).not.toContain("秘密作品");
    expect((err403 as MetadataHttpError).message).not.toContain("SecretApiKey");

    await expect(
      client.request({ url: "https://example.com/302", method: "GET" }),
    ).rejects.toMatchObject({
      code: "NETWORK_ERROR",
      httpStatus: 302,
      isRetryable: true,
    });

    await expect(
      client.request({ url: "https://example.com/err", method: "GET" }),
    ).rejects.toMatchObject({
      code: "NETWORK_ERROR",
      message: "offline",
    });
  });

  it("delayMs によるタイムアウトおよび AbortSignal 中断を再現する (AC-MD-01)", async () => {
    vi.useFakeTimers();
    const client = new MockMetadataHttpClient();
    client.setResponse("https://example.com/slow", {
      status: 200,
      bodyText: "slow-ok",
      delayMs: 500,
    });

    // 事前中断
    const abortedController = new AbortController();
    abortedController.abort();
    await expect(
      client.request({
        url: "https://example.com/slow",
        method: "GET",
        signal: abortedController.signal,
      }),
    ).rejects.toMatchObject({ code: "ABORTED", isRetryable: false });

    // タイムアウト到達
    const timeoutPromise = client.request({
      url: "https://example.com/slow",
      method: "GET",
      timeoutMs: 100,
    });
    const timeoutExpectation = expect(timeoutPromise).rejects.toMatchObject({
      code: "TIMEOUT",
      isRetryable: true,
    });
    await vi.advanceTimersByTimeAsync(100);
    await timeoutExpectation;

    // 待機中の AbortSignal 発火
    const midController = new AbortController();
    const abortPromise = client.request({
      url: "https://example.com/slow",
      method: "GET",
      timeoutMs: 1_000,
      signal: midController.signal,
    });
    const abortExpectation = expect(abortPromise).rejects.toMatchObject({
      code: "ABORTED",
      isRetryable: false,
    });
    await vi.advanceTimersByTimeAsync(50);
    midController.abort();
    await abortExpectation;

    // タイムアウト前に完了する正常遅延応答（timeoutMs 省略時の既定値フォールバック含む）
    const okController = new AbortController();
    const okPromise = client.request({
      url: "https://example.com/slow",
      method: "GET",
      signal: okController.signal,
    });
    await vi.advanceTimersByTimeAsync(500);
    await expect(okPromise).resolves.toMatchObject({
      status: 200,
      bodyText: "slow-ok",
    });
  });
});
