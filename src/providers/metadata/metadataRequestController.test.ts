import { afterEach, describe, expect, it, vi } from "vitest";
import { MetadataHttpError } from "../../bridges/http/metadataHttpErrors";
import { MockMetadataHttpClient } from "../../bridges/http/mockMetadataHttpClient";
import {
  BASE_METADATA_BACKOFF_MS,
  clampMetadataMaxResults,
  DEFAULT_METADATA_MAX_RESULTS,
  DEFAULT_METADATA_REQUEST_TIMEOUT_MS,
  MAX_METADATA_RETRIES,
  METADATA_RATE_LIMITS,
  METADATA_REQUEST_TIMEOUTS,
  MetadataRequestController,
  RATE_LIMITED_METADATA_BACKOFF_MS,
} from "./metadataRequestController";

describe("MetadataRequestController", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("プロバイダ別最小間隔・既定タイムアウト・最大リトライ回数の定数と maxResults クランプを提供する (AC-MD-05)", () => {
    expect(METADATA_RATE_LIMITS).toEqual({
      ndl: 2_500,
      anilist: 2_000,
      "google-books": 1_000,
    });
    expect(METADATA_REQUEST_TIMEOUTS).toEqual({
      ndl: 15_000,
      anilist: 10_000,
      "google-books": 10_000,
    });
    expect(DEFAULT_METADATA_REQUEST_TIMEOUT_MS).toBe(10_000);
    expect(MAX_METADATA_RETRIES).toBe(2);
    expect(BASE_METADATA_BACKOFF_MS).toBe(1_000);
    expect(RATE_LIMITED_METADATA_BACKOFF_MS).toBe(3_000);
    expect(DEFAULT_METADATA_MAX_RESULTS).toBe(5);
    expect(clampMetadataMaxResults(undefined)).toBe(5);
    expect(clampMetadataMaxResults(Number.NaN)).toBe(5);
    expect(clampMetadataMaxResults(Number.POSITIVE_INFINITY)).toBe(5);
    expect(clampMetadataMaxResults(0)).toBe(1);
    expect(clampMetadataMaxResults(25)).toBe(20);
    expect(clampMetadataMaxResults(7.8)).toBe(7);
  });

  it("同一プロバイダへの連続リクエストを最小間隔（NDL 2.5s / AniList 2s）で直列実行し、異プロバイダは並列実行する (AC-MD-05)", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-28T00:00:00.000Z"));

    const httpClient = new MockMetadataHttpClient();
    const callTimes: Record<string, number[]> = {
      ndl: [],
      anilist: [],
    };

    httpClient.setResponse(/^https:\/\/ndl/, () => {
      callTimes.ndl.push(Date.now());
      return { status: 200, bodyText: "ndl-ok" };
    });
    httpClient.setResponse(/^https:\/\/anilist/, () => {
      callTimes.anilist.push(Date.now());
      return { status: 200, bodyText: "anilist-ok" };
    });

    const controller = new MetadataRequestController({ httpClient });

    const pNdl1 = controller.request("ndl", {
      url: "https://ndl/1",
      method: "GET",
    });
    const pNdl2 = controller.request("ndl", {
      url: "https://ndl/2",
      method: "GET",
    });
    const pAni1 = controller.request("anilist", {
      url: "https://anilist/1",
      method: "POST",
    });
    const pAni2 = controller.request("anilist", {
      url: "https://anilist/2",
      method: "POST",
    });

    await vi.advanceTimersByTimeAsync(0);
    await expect(pNdl1).resolves.toMatchObject({ bodyText: "ndl-ok" });
    await expect(pAni1).resolves.toMatchObject({ bodyText: "anilist-ok" });
    // 初回同士は並列で即時開始
    expect(callTimes.ndl).toHaveLength(1);
    expect(callTimes.anilist).toHaveLength(1);

    // 2000ms 経過で AniList 2 件目が発火、NDL（2500ms）はまだ待機中
    await vi.advanceTimersByTimeAsync(2_000);
    await expect(pAni2).resolves.toMatchObject({ bodyText: "anilist-ok" });
    expect(callTimes.anilist[1] - callTimes.anilist[0]).toBeGreaterThanOrEqual(
      2_000,
    );
    expect(callTimes.ndl).toHaveLength(1);

    // さらに 500ms（計 2500ms）経過で NDL 2 件目が発火
    await vi.advanceTimersByTimeAsync(500);
    await expect(pNdl2).resolves.toMatchObject({ bodyText: "ndl-ok" });
    expect(callTimes.ndl[1] - callTimes.ndl[0]).toBeGreaterThanOrEqual(2_500);
  });

  it("プロバイダ別既定タイムアウト（NDL 15s / 他 10s）を適用し、request.timeoutMs と options.timeoutMs の明示指定を優先する (AC-MD-05)", async () => {
    const httpClient = new MockMetadataHttpClient();
    httpClient.setResponse(/^https:\/\/timeout-test/, {
      status: 200,
      bodyText: "ok",
    });

    const controller = new MetadataRequestController({
      httpClient,
      rateLimits: { ndl: 0, anilist: 0, "google-books": 0 },
    });

    await controller.request("ndl", {
      url: "https://timeout-test/ndl-default",
      method: "GET",
    });
    await controller.request("anilist", {
      url: "https://timeout-test/anilist-default",
      method: "POST",
    });
    await controller.request("google-books", {
      url: "https://timeout-test/gb-default",
      method: "GET",
    });
    await controller.request(
      "ndl",
      {
        url: "https://timeout-test/options-override",
        method: "GET",
      },
      { timeoutMs: 8_000 },
    );
    await controller.request(
      "ndl",
      {
        url: "https://timeout-test/request-override",
        method: "GET",
        timeoutMs: 6_000,
      },
      { timeoutMs: 8_000 },
    );

    const requests = httpClient.getRequests();
    expect(requests.map((r) => r.timeoutMs)).toEqual([
      15_000, 10_000, 10_000, 8_000, 6_000,
    ]);
  });

  it("5xx / TIMEOUT / NETWORK_ERROR を最大 2 回指数バックオフ（1000ms -> 2000ms）でリトライし 3 回目成功を返す (AC-MD-05)", async () => {
    vi.useFakeTimers();
    const httpClient = new MockMetadataHttpClient();
    let count = 0;
    const attemptTimes: number[] = [];

    httpClient.setResponse("https://example.com/retry", () => {
      count += 1;
      attemptTimes.push(Date.now());
      if (count === 1) {
        return { status: 503 };
      }
      if (count === 2) {
        return { error: new MetadataHttpError("TIMEOUT", "timeout") };
      }
      return { status: 200, bodyText: "recovered" };
    });

    const controller = new MetadataRequestController({ httpClient });
    const promise = controller.request("google-books", {
      url: "https://example.com/retry",
      method: "GET",
    });

    await vi.advanceTimersByTimeAsync(1_000);
    await vi.advanceTimersByTimeAsync(2_000);
    await expect(promise).resolves.toMatchObject({ bodyText: "recovered" });
    expect(count).toBe(3);
    expect(attemptTimes[1] - attemptTimes[0]).toBe(1_000);
    expect(attemptTimes[2] - attemptTimes[1]).toBe(2_000);
  });

  it("429 応答かつ Retry-After 未指定時は 3000ms -> 6000ms の指数バックオフで最大 2 回リトライする (AC-MD-05)", async () => {
    vi.useFakeTimers();
    const httpClient = new MockMetadataHttpClient();
    const attemptTimes: number[] = [];

    httpClient.setResponse("https://example.com/429-no-ra", () => {
      attemptTimes.push(Date.now());
      if (attemptTimes.length <= 2) {
        return { status: 429 };
      }
      return { status: 200, bodyText: "recovered-429" };
    });

    const controller = new MetadataRequestController({ httpClient });
    const promise = controller.request("ndl", {
      url: "https://example.com/429-no-ra",
      method: "GET",
    });

    await vi.advanceTimersByTimeAsync(2_999);
    expect(attemptTimes).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    expect(attemptTimes).toHaveLength(2);

    await vi.advanceTimersByTimeAsync(5_999);
    expect(attemptTimes).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(1);

    await expect(promise).resolves.toMatchObject({ bodyText: "recovered-429" });
    expect(attemptTimes).toHaveLength(3);
    expect(attemptTimes[1] - attemptTimes[0]).toBe(3_000);
    expect(attemptTimes[2] - attemptTimes[1]).toBe(6_000);
  });

  it("429 応答時は Retry-After を指数バックオフより優先し、最大回数超過で最終エラーを送出する (AC-MD-05)", async () => {
    vi.useFakeTimers();
    const httpClient = new MockMetadataHttpClient();
    const attemptTimes: number[] = [];

    httpClient.setResponse("https://example.com/429", () => {
      attemptTimes.push(Date.now());
      return { status: 429, headers: { "Retry-After": "4" } };
    });

    const controller = new MetadataRequestController({ httpClient });
    const promise = controller.request("google-books", {
      url: "https://example.com/429",
      method: "GET",
    });
    const expectation = expect(promise).rejects.toMatchObject({
      code: "RATE_LIMITED",
      httpStatus: 429,
    });

    await vi.advanceTimersByTimeAsync(4_000);
    await vi.advanceTimersByTimeAsync(4_000);
    await expectation;

    expect(attemptTimes).toHaveLength(3);
    expect(attemptTimes[1] - attemptTimes[0]).toBe(4_000);
    expect(attemptTimes[2] - attemptTimes[1]).toBe(4_000);
  });

  it("4xx 非リトライエラー・shouldRetry=false・非MetadataHttpError はリトライせず即時失敗する (AC-MD-05)", async () => {
    const httpClient = new MockMetadataHttpClient();
    let calls429 = 0;

    httpClient.setResponse("https://example.com/404", { status: 404 });
    httpClient.setResponse("https://example.com/no-retry-429", () => {
      calls429 += 1;
      return { status: 429 };
    });
    httpClient.setResponse("https://example.com/unexpected", {
      error: new TypeError("unexpected boom"),
    });

    const controller = new MetadataRequestController({
      httpClient,
      rateLimits: { "google-books": 0, ndl: 0 },
    });

    await expect(
      controller.request("ndl", {
        url: "https://example.com/404",
        method: "GET",
      }),
    ).rejects.toMatchObject({ code: "CLIENT_ERROR", httpStatus: 404 });

    await expect(
      controller.request(
        "google-books",
        { url: "https://example.com/no-retry-429", method: "GET" },
        { shouldRetry: () => false },
      ),
    ).rejects.toMatchObject({ code: "RATE_LIMITED", httpStatus: 429 });
    expect(calls429).toBe(1);

    await expect(
      controller.request("ndl", {
        url: "https://example.com/unexpected",
        method: "GET",
      }),
    ).rejects.toBeInstanceOf(TypeError);
  });

  it("pause('reader') で進行中・待機中リクエストを即時 abort し、一時停止中の新規リクエストを即時遮断して resume 後に復帰する (AC-MD-05)", async () => {
    vi.useFakeTimers();
    const httpClient = new MockMetadataHttpClient();
    httpClient.setResponse("https://example.com/slow", {
      status: 200,
      bodyText: "ok",
      delayMs: 2_000,
    });
    httpClient.setResponse("https://example.com/fast", {
      status: 200,
      bodyText: "fast-ok",
    });

    const controller = new MetadataRequestController({ httpClient });

    // 進行中リクエスト + 後続キュー待機リクエスト
    const inFlight = controller.request("ndl", {
      url: "https://example.com/slow",
      method: "GET",
    });
    const queued = controller.request("ndl", {
      url: "https://example.com/fast",
      method: "GET",
    });

    const inFlightExpect = expect(inFlight).rejects.toMatchObject({
      code: "ABORTED",
    });
    const queuedExpect = expect(queued).rejects.toMatchObject({
      code: "ABORTED",
    });

    await vi.advanceTimersByTimeAsync(100);
    controller.pause("reader");
    expect(controller.isPaused()).toBe(true);

    await inFlightExpect;
    await queuedExpect;

    // 一時停止中の新規リクエストは通信せず即時 ABORTED
    const countBefore = httpClient.getRequests().length;
    await expect(
      controller.request("ndl", {
        url: "https://example.com/fast",
        method: "GET",
      }),
    ).rejects.toMatchObject({ code: "ABORTED" });
    expect(httpClient.getRequests().length).toBe(countBefore);

    // resume 後は正常実行可能
    controller.resume("reader");
    expect(controller.isPaused()).toBe(false);
    await vi.advanceTimersByTimeAsync(2_500);
    await expect(
      controller.request("ndl", {
        url: "https://example.com/fast",
        method: "GET",
      }),
    ).resolves.toMatchObject({ bodyText: "fast-ok" });
  });

  it("レート間隔待機中・バックオフ待機中・呼び出し元 AbortSignal・resetForTest() の中断を正しく処理する (AC-MD-05)", async () => {
    vi.useFakeTimers();
    const httpClient = new MockMetadataHttpClient();
    httpClient.setResponse("https://example.com/ok", {
      status: 200,
      bodyText: "ok",
    });
    httpClient.setResponse("https://example.com/fail500", {
      status: 500,
    });

    const controller = new MetadataRequestController({ httpClient });

    // 1. 事前中断済み caller signal
    const preAborted = new AbortController();
    preAborted.abort();
    await expect(
      controller.request(
        "ndl",
        { url: "https://example.com/ok", method: "GET" },
        { signal: preAborted.signal },
      ),
    ).rejects.toMatchObject({ code: "ABORTED" });

    // 2. レート間隔待機中に caller signal で中断
    await controller.request("ndl", {
      url: "https://example.com/ok",
      method: "GET",
    });
    const waitAbort = new AbortController();
    const rateWaitPromise = controller.request(
      "ndl",
      { url: "https://example.com/ok", method: "GET" },
      { signal: waitAbort.signal },
    );
    const rateWaitExpect = expect(rateWaitPromise).rejects.toMatchObject({
      code: "ABORTED",
    });
    await vi.advanceTimersByTimeAsync(200);
    waitAbort.abort();
    await rateWaitExpect;

    // 3. バックオフ待機中に resetForTest() で全状態リセット＆中断
    const backoffPromise = controller.request("anilist", {
      url: "https://example.com/fail500",
      method: "POST",
    });
    const backoffExpect = expect(backoffPromise).rejects.toMatchObject({
      code: "ABORTED",
    });
    await vi.advanceTimersByTimeAsync(100);
    controller.pause("reader");
    controller.resetForTest();
    expect(controller.isPaused()).toBe(false);
    await backoffExpect;

    // resetForTest() 後は最小間隔の履歴もクリアされ即時実行可能
    await expect(
      controller.request("ndl", {
        url: "https://example.com/ok",
        method: "GET",
      }),
    ).resolves.toMatchObject({ bodyText: "ok" });
  });

  it("通信進行中の resetForTest() 後に同一プロバイダの新規リクエストが古い lastCompletedAt で遅延されない (AC-MD-05)", async () => {
    vi.useFakeTimers();
    let currentTime = 10_000;
    const httpClient = new MockMetadataHttpClient();
    httpClient.setResponse("https://example.com/slow-ndl", {
      status: 200,
      bodyText: "slow",
      delayMs: 500,
    });
    httpClient.setResponse("https://example.com/fast-ndl", {
      status: 200,
      bodyText: "fast",
    });

    const controller = new MetadataRequestController({
      httpClient,
      now: () => currentTime,
    });

    const inFlight = controller.request("ndl", {
      url: "https://example.com/slow-ndl",
      method: "GET",
    });
    const inFlightExpect = expect(inFlight).rejects.toMatchObject({
      code: "ABORTED",
    });

    await vi.advanceTimersByTimeAsync(50);
    currentTime += 50;
    controller.resetForTest();
    await inFlightExpect;

    // 同一プロバイダ（ndl）への直後リクエストがタイマー進行なしで即時完了すること
    await expect(
      controller.request("ndl", {
        url: "https://example.com/fast-ndl",
        method: "GET",
      }),
    ).resolves.toMatchObject({ bodyText: "fast" });
  });

  it("リトライ待機がプロバイダ最小間隔（AniList 2000ms）を下回らず、Retry-After: 0 でも最小間隔を順守する (R1-13, AC-MD-05)", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-30T00:00:00.000Z"));

    const httpClient = new MockMetadataHttpClient();
    const attemptTimes503: number[] = [];
    const attemptTimesRetryAfter0: number[] = [];

    httpClient.setResponse("https://anilist/503", () => {
      attemptTimes503.push(Date.now());
      if (attemptTimes503.length === 1) {
        return { status: 503 };
      }
      return { status: 200, bodyText: "recovered-503" };
    });

    httpClient.setResponse("https://anilist/retry-after-0", () => {
      attemptTimesRetryAfter0.push(Date.now());
      if (attemptTimesRetryAfter0.length === 1) {
        return { status: 429, headers: { "Retry-After": "0" } };
      }
      return { status: 200, bodyText: "recovered-ra0" };
    });

    const controller = new MetadataRequestController({ httpClient });

    // 1. AniList 503 初回リトライ: backoff 1000ms ではなく最小間隔 2000ms 待機すること
    const p1 = controller.request("anilist", {
      url: "https://anilist/503",
      method: "POST",
    });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(attemptTimes503).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1_000);
    await expect(p1).resolves.toMatchObject({ bodyText: "recovered-503" });
    expect(attemptTimes503).toHaveLength(2);
    expect(attemptTimes503[1] - attemptTimes503[0]).toBeGreaterThanOrEqual(
      2_000,
    );

    // 2. AniList 429 Retry-After: 0 でも最小間隔 2000ms を待機すること
    await vi.advanceTimersByTimeAsync(2_000);
    const p2 = controller.request("anilist", {
      url: "https://anilist/retry-after-0",
      method: "POST",
    });
    await vi.advanceTimersByTimeAsync(1_999);
    expect(attemptTimesRetryAfter0).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    await expect(p2).resolves.toMatchObject({ bodyText: "recovered-ra0" });
    expect(attemptTimesRetryAfter0).toHaveLength(2);
    expect(
      attemptTimesRetryAfter0[1] - attemptTimesRetryAfter0[0],
    ).toBeGreaterThanOrEqual(2_000);
  });
});
