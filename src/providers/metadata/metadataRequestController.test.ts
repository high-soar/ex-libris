import { afterEach, describe, expect, it, vi } from "vitest";
import { MetadataHttpError } from "../../bridges/http/metadataHttpErrors";
import { MockMetadataHttpClient } from "../../bridges/http/mockMetadataHttpClient";
import { createDiagnosticLogger } from "../../diagnostics/diagnosticLogger";
import {
  BASE_METADATA_BACKOFF_MS,
  clampMetadataMaxResults,
  DEFAULT_METADATA_MAX_RESULTS,
  DEFAULT_METADATA_REQUEST_TIMEOUT_MS,
  GOOGLE_BOOKS_KEYLESS_MIN_INTERVAL_MS,
  KEYLESS_GOOGLE_BOOKS_COOLDOWN_MS,
  MAX_IN_REQUEST_RETRY_BACKOFF_MS,
  MAX_METADATA_RETRIES,
  METADATA_RATE_LIMITS,
  METADATA_REQUEST_TIMEOUTS,
  METADATA_RETRY_JITTER_RATIO,
  MetadataRequestController,
  PROVIDER_COOLDOWN_FAILURE_THRESHOLD,
  PROVIDER_COOLDOWN_STEPS_MS,
  RATE_LIMITED_METADATA_BACKOFF_MS,
} from "./metadataRequestController";

describe("MetadataRequestController", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("プロバイダ別最小間隔・既定タイムアウト・最大リトライ回数・ジッタ・クールダウン定数と maxResults クランプを提供する (AC-MD-05, AC-MD-16)", () => {
    expect(METADATA_RATE_LIMITS).toEqual({
      ndl: 3_000,
      anilist: 2_500,
      "google-books": 1_500,
    });
    expect(GOOGLE_BOOKS_KEYLESS_MIN_INTERVAL_MS).toBe(2_000);
    expect(METADATA_REQUEST_TIMEOUTS).toEqual({
      ndl: 15_000,
      anilist: 10_000,
      "google-books": 10_000,
    });
    expect(DEFAULT_METADATA_REQUEST_TIMEOUT_MS).toBe(10_000);
    expect(MAX_METADATA_RETRIES).toBe(1);
    expect(BASE_METADATA_BACKOFF_MS).toBe(1_000);
    expect(RATE_LIMITED_METADATA_BACKOFF_MS).toBe(3_000);
    expect(MAX_IN_REQUEST_RETRY_BACKOFF_MS).toBe(30_000);
    expect(METADATA_RETRY_JITTER_RATIO).toBe(0.2);
    expect(PROVIDER_COOLDOWN_FAILURE_THRESHOLD).toBe(2);
    expect(PROVIDER_COOLDOWN_STEPS_MS).toEqual([60_000, 180_000, 600_000]);
    expect(KEYLESS_GOOGLE_BOOKS_COOLDOWN_MS).toBe(900_000);
    expect(DEFAULT_METADATA_MAX_RESULTS).toBe(5);
    expect(clampMetadataMaxResults(undefined)).toBe(5);
    expect(clampMetadataMaxResults(Number.NaN)).toBe(5);
    expect(clampMetadataMaxResults(Number.POSITIVE_INFINITY)).toBe(5);
    expect(clampMetadataMaxResults(0)).toBe(1);
    expect(clampMetadataMaxResults(25)).toBe(20);
    expect(clampMetadataMaxResults(7.8)).toBe(7);
  });

  it("同一プロバイダへの連続リクエストを最小間隔（NDL 3s / AniList 2.5s / minIntervalMs 上書き）で直列実行し、異プロバイダは並列実行する (AC-MD-05)", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-28T00:00:00.000Z"));

    const httpClient = new MockMetadataHttpClient();
    const callTimes: Record<string, number[]> = {
      ndl: [],
      anilist: [],
      "google-books": [],
    };

    httpClient.setResponse(/^https:\/\/ndl/, () => {
      callTimes.ndl.push(Date.now());
      return { status: 200, bodyText: "ndl-ok" };
    });
    httpClient.setResponse(/^https:\/\/anilist/, () => {
      callTimes.anilist.push(Date.now());
      return { status: 200, bodyText: "anilist-ok" };
    });
    httpClient.setResponse(/^https:\/\/gb/, () => {
      callTimes["google-books"].push(Date.now());
      return { status: 200, bodyText: "gb-ok" };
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
    const pGb1 = controller.request(
      "google-books",
      { url: "https://gb/1", method: "GET" },
      { minIntervalMs: GOOGLE_BOOKS_KEYLESS_MIN_INTERVAL_MS },
    );
    const pGb2 = controller.request(
      "google-books",
      { url: "https://gb/2", method: "GET" },
      { minIntervalMs: GOOGLE_BOOKS_KEYLESS_MIN_INTERVAL_MS },
    );

    await vi.advanceTimersByTimeAsync(0);
    await expect(pNdl1).resolves.toMatchObject({ bodyText: "ndl-ok" });
    await expect(pAni1).resolves.toMatchObject({ bodyText: "anilist-ok" });
    await expect(pGb1).resolves.toMatchObject({ bodyText: "gb-ok" });
    // 初回同士は並列で即時開始
    expect(callTimes.ndl).toHaveLength(1);
    expect(callTimes.anilist).toHaveLength(1);
    expect(callTimes["google-books"]).toHaveLength(1);

    // 2000ms 経過でキーレス GB 2 件目が発火、AniList (2500ms) と NDL (3000ms) はまだ待機中
    await vi.advanceTimersByTimeAsync(2_000);
    await expect(pGb2).resolves.toMatchObject({ bodyText: "gb-ok" });
    expect(
      callTimes["google-books"][1] - callTimes["google-books"][0],
    ).toBeGreaterThanOrEqual(2_000);
    expect(callTimes.anilist).toHaveLength(1);
    expect(callTimes.ndl).toHaveLength(1);

    // さらに 500ms（計 2500ms）経過で AniList 2 件目が発火、NDL はまだ待機中
    await vi.advanceTimersByTimeAsync(500);
    await expect(pAni2).resolves.toMatchObject({ bodyText: "anilist-ok" });
    expect(callTimes.anilist[1] - callTimes.anilist[0]).toBeGreaterThanOrEqual(
      2_500,
    );
    expect(callTimes.ndl).toHaveLength(1);

    // さらに 500ms（計 3000ms）経過で NDL 2 件目が発火
    await vi.advanceTimersByTimeAsync(500);
    await expect(pNdl2).resolves.toMatchObject({ bodyText: "ndl-ok" });
    expect(callTimes.ndl[1] - callTimes.ndl[0]).toBeGreaterThanOrEqual(3_000);

    // すべての HTTP リクエストへ suppressErrorLog: true が渡されていること
    expect(
      httpClient.getRequests().every((r) => r.suppressErrorLog === true),
    ).toBe(true);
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

  it("5xx / TIMEOUT / 429 を最大 1 回 ±20% ジッタ付きバックオフでリトライし、NETWORK_ERROR は即時リトライしない (AC-MD-05)", async () => {
    vi.useFakeTimers();
    const httpClient = new MockMetadataHttpClient();
    const logger = createDiagnosticLogger(20);

    // 1. 503 + random=0 (-20%: 800ms) -> 2回目で成功
    const times503: number[] = [];
    httpClient.setResponse("https://example.com/retry-503", () => {
      times503.push(Date.now());
      if (times503.length === 1) {
        return { status: 503 };
      }
      return { status: 200, bodyText: "recovered-503" };
    });

    const controllerLow = new MetadataRequestController({
      httpClient,
      rateLimits: { "google-books": 0, ndl: 0, anilist: 0 },
      random: () => 0,
      logger,
    });
    const p503 = controllerLow.request("google-books", {
      url: "https://example.com/retry-503",
      method: "GET",
    });
    await vi.advanceTimersByTimeAsync(799);
    expect(times503).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    await expect(p503).resolves.toMatchObject({ bodyText: "recovered-503" });
    expect(times503[1] - times503[0]).toBe(800);

    // 2. TIMEOUT 連続失敗 -> 最大 1 回リトライ（計 2 回試行）で失敗確定（random=1 -> +20%: 1200ms）
    const timesTimeout: number[] = [];
    httpClient.setResponse("https://example.com/retry-timeout", () => {
      timesTimeout.push(Date.now());
      return { error: new MetadataHttpError("TIMEOUT", "timeout") };
    });
    const controllerHigh = new MetadataRequestController({
      httpClient,
      rateLimits: { "google-books": 0, ndl: 0, anilist: 0 },
      random: () => 1,
      logger,
    });
    const pTimeout = controllerHigh.request("ndl", {
      url: "https://example.com/retry-timeout",
      method: "GET",
    });
    const pTimeoutExpect = expect(pTimeout).rejects.toMatchObject({
      code: "TIMEOUT",
    });
    await vi.advanceTimersByTimeAsync(1_199);
    expect(timesTimeout).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    await pTimeoutExpect;
    expect(timesTimeout).toHaveLength(2);
    expect(timesTimeout[1] - timesTimeout[0]).toBe(1_200);

    // 3. 429 (Retry-After なし, random=1 -> 3000 * 1.2 = 3600ms) -> 2回目で成功
    const times429: number[] = [];
    httpClient.setResponse("https://example.com/retry-429", () => {
      times429.push(Date.now());
      if (times429.length === 1) {
        return { status: 429 };
      }
      return { status: 200, bodyText: "recovered-429" };
    });
    const p429 = controllerHigh.request("anilist", {
      url: "https://example.com/retry-429",
      method: "POST",
    });
    await vi.advanceTimersByTimeAsync(3_599);
    expect(times429).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    await expect(p429).resolves.toMatchObject({ bodyText: "recovered-429" });
    expect(times429[1] - times429[0]).toBe(3_600);

    // 4. NETWORK_ERROR は即時リトライせず 1 回で失敗し、クールダウンも誤計上しない
    let networkCalls = 0;
    httpClient.setResponse("https://example.com/net-err", () => {
      networkCalls += 1;
      return { error: new MetadataHttpError("NETWORK_ERROR", "dns failed") };
    });
    await expect(
      controllerHigh.request("google-books", {
        url: "https://example.com/net-err",
        method: "GET",
      }),
    ).rejects.toMatchObject({ code: "NETWORK_ERROR" });
    expect(networkCalls).toBe(1);
    expect(controllerHigh.getProviderCooldownState("google-books")).toEqual({
      providerId: "google-books",
      consecutiveFailures: 0,
      stage: 0,
      cooldownUntil: null,
      remainingMs: 0,
      nonBlocking: false,
      exhausted: false,
    });
  });

  it("429 応答時は Retry-After <= 30s を優先して最大 1 回リトライし、Retry-After > 30s はリクエスト内リトライせずクールダウンへ直行する (AC-MD-05, AC-MD-16)", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-11-28T00:00:00.000Z"));
    const httpClient = new MockMetadataHttpClient();
    const logger = createDiagnosticLogger(30);

    const attemptsShort: number[] = [];
    httpClient.setResponse("https://example.com/429-short", () => {
      attemptsShort.push(Date.now());
      return { status: 429, headers: { "Retry-After": "4" } };
    });

    let attemptsLong = 0;
    httpClient.setResponse(/^https:\/\/example\.com\/429-long/, () => {
      attemptsLong += 1;
      return { status: 429, headers: { "Retry-After": "120" } };
    });

    const controller = new MetadataRequestController({
      httpClient,
      logger,
      random: () => 0.5,
    });

    // Retry-After: 4s -> 1 回リトライ（計 2 回試行）して最終失敗（連続失敗 1 回目なのでクールダウン未突入）
    const pShort = controller.request("google-books", {
      url: "https://example.com/429-short",
      method: "GET",
    });
    const pShortExpect = expect(pShort).rejects.toMatchObject({
      code: "RATE_LIMITED",
      httpStatus: 429,
      retryAfterMs: 4_000,
    });
    await vi.advanceTimersByTimeAsync(4_000);
    await pShortExpect;
    expect(attemptsShort).toHaveLength(2);
    expect(attemptsShort[1] - attemptsShort[0]).toBe(4_000);
    expect(controller.getProviderCooldownState("google-books").stage).toBe(0);

    // Retry-After: 120s (> 30s) -> リトライなし（1 回のみ）で即時 stage 1 クールダウン（120s）へ突入
    await expect(
      controller.request("ndl", {
        url: "https://example.com/429-long?title=秘密作品",
        method: "GET",
      }),
    ).rejects.toMatchObject({
      code: "RATE_LIMITED",
      httpStatus: 429,
      retryAfterMs: 120_000,
    });
    expect(attemptsLong).toBe(1);
    expect(controller.getProviderCooldownState("ndl")).toMatchObject({
      providerId: "ndl",
      consecutiveFailures: 1,
      stage: 1,
      remainingMs: 120_000,
      nonBlocking: false,
      exhausted: false,
    });
    expect(controller.getBlockingCooldownSummary()).toEqual({
      hasActiveBlockingCooldown: true,
      remainingMs: 120_000,
      exhausted: false,
      blockedProviders: ["ndl"],
      exhaustedProviders: [],
    });
  });

  it("4xx 非リトライエラー・shouldRetry=false・非MetadataHttpError はリトライせず即時失敗する (AC-MD-05)", async () => {
    const httpClient = new MockMetadataHttpClient();
    const logger = createDiagnosticLogger(20);
    let calls429 = 0;

    httpClient.setResponse("https://example.com/404", { status: 404 });
    httpClient.setResponse("https://example.com/no-retry-429", () => {
      calls429 += 1;
      return { status: 429 };
    });
    httpClient.setResponse("https://example.com/non-retryable-429", {
      error: new MetadataHttpError("RATE_LIMITED", "non-retryable", {
        httpStatus: 429,
        isRetryable: false,
      }),
    });
    httpClient.setResponse("https://example.com/unexpected", {
      error: new TypeError("unexpected boom"),
    });

    const controller = new MetadataRequestController({
      httpClient,
      rateLimits: { "google-books": 0, ndl: 0, anilist: 0 },
      logger,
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
      controller.request("anilist", {
        url: "https://example.com/non-retryable-429",
        method: "POST",
      }),
    ).rejects.toMatchObject({
      code: "RATE_LIMITED",
      isRetryable: false,
    });

    await expect(
      controller.request("ndl", {
        url: "https://example.com/unexpected",
        method: "GET",
      }),
    ).rejects.toBeInstanceOf(TypeError);
  });

  it("主要プロバイダが 2 連続失敗で 60s → 180s → 600s の段階的クールダウンへ移行し、3 段階超過で exhausted になり、bypassCooldown・clearAllBlockingCooldowns・成功で解除される (AC-MD-16, AC-MD-17)", async () => {
    let currentTime = 1_000_000;
    const httpClient = new MockMetadataHttpClient();
    const logger = createDiagnosticLogger(50);
    let ndlMode: "fail" | "ok" = "fail";
    let ndlCalls = 0;

    httpClient.setResponse(
      /^https:\/\/ndlsearch\.ndl\.go\.jp\/api\/opensearch/,
      () => {
        ndlCalls += 1;
        if (ndlMode === "fail") {
          return { status: 503 };
        }
        return { status: 200, bodyText: "<rss/>" };
      },
    );

    const controller = new MetadataRequestController({
      httpClient,
      now: () => currentTime,
      rateLimits: { ndl: 0, anilist: 0, "google-books": 0 },
      random: () => 0.5,
      logger,
    });
    const noRetry = { shouldRetry: () => false };

    // 1回目失敗: 連続失敗 1（まだクールダウン未突入）
    await expect(
      controller.request(
        "ndl",
        {
          url: "https://ndlsearch.ndl.go.jp/api/opensearch?title=秘密タイトル1",
          method: "GET",
        },
        noRetry,
      ),
    ).rejects.toMatchObject({ code: "SERVER_ERROR" });
    expect(controller.getProviderCooldownState("ndl")).toEqual({
      providerId: "ndl",
      consecutiveFailures: 1,
      stage: 0,
      cooldownUntil: null,
      remainingMs: 0,
      nonBlocking: false,
      exhausted: false,
    });
    expect(
      controller.getBlockingCooldownSummary().hasActiveBlockingCooldown,
    ).toBe(false);

    // 2回目失敗: stage 1 (60s) 突入
    await expect(
      controller.request(
        "ndl",
        {
          url: "https://ndlsearch.ndl.go.jp/api/opensearch?title=秘密タイトル2",
          method: "GET",
        },
        noRetry,
      ),
    ).rejects.toMatchObject({ code: "SERVER_ERROR" });
    expect(controller.getProviderCooldownState("ndl")).toEqual({
      providerId: "ndl",
      consecutiveFailures: 2,
      stage: 1,
      cooldownUntil: currentTime + 60_000,
      remainingMs: 60_000,
      nonBlocking: false,
      exhausted: false,
    });

    // クールダウン中の自動補完リクエストは通信せず即時 RATE_LIMITED（ログ追加なし）
    const callsBeforeSkip = ndlCalls;
    const logsBeforeSkip = logger.getEntries().length;
    currentTime += 10_000;
    await expect(
      controller.request(
        "ndl",
        {
          url: "https://ndlsearch.ndl.go.jp/api/opensearch?title=秘密タイトル3",
          method: "GET",
        },
        noRetry,
      ),
    ).rejects.toMatchObject({
      code: "RATE_LIMITED",
      httpStatus: 429,
      retryAfterMs: 50_000,
      isRetryable: true,
      url: "https://ndlsearch.ndl.go.jp/api/opensearch",
    });
    expect(ndlCalls).toBe(callsBeforeSkip);
    expect(logger.getEntries()).toHaveLength(logsBeforeSkip);

    // クールダウン中の bypassCooldown: true 失敗は直接試行するが段階を早上げしない
    await expect(
      controller.request(
        "ndl",
        {
          url: "https://ndlsearch.ndl.go.jp/api/opensearch?title=手動検索",
          method: "GET",
        },
        { ...noRetry, bypassCooldown: true },
      ),
    ).rejects.toMatchObject({ code: "SERVER_ERROR" });
    expect(ndlCalls).toBe(callsBeforeSkip + 1);
    expect(controller.getProviderCooldownState("ndl").stage).toBe(1);

    // Stage 1 消化後に失敗 -> Stage 2 (180s)
    currentTime += 50_000;
    expect(controller.getProviderCooldownState("ndl").remainingMs).toBe(0);
    expect(
      controller.getBlockingCooldownSummary().hasActiveBlockingCooldown,
    ).toBe(false);
    await expect(
      controller.request(
        "ndl",
        {
          url: "https://ndlsearch.ndl.go.jp/api/opensearch?title=s2",
          method: "GET",
        },
        noRetry,
      ),
    ).rejects.toMatchObject({ code: "SERVER_ERROR" });
    expect(controller.getProviderCooldownState("ndl")).toMatchObject({
      stage: 2,
      remainingMs: 180_000,
      exhausted: false,
    });

    // Stage 2 消化後に失敗 -> Stage 3 (600s)
    currentTime += 180_000;
    await expect(
      controller.request(
        "ndl",
        {
          url: "https://ndlsearch.ndl.go.jp/api/opensearch?title=s3",
          method: "GET",
        },
        noRetry,
      ),
    ).rejects.toMatchObject({ code: "SERVER_ERROR" });
    expect(controller.getProviderCooldownState("ndl")).toMatchObject({
      stage: 3,
      remainingMs: 600_000,
      exhausted: false,
    });

    // Stage 3 消化後に失敗 -> 4回目相当で exhausted: true
    currentTime += 600_000;
    await expect(
      controller.request(
        "ndl",
        {
          url: "https://ndlsearch.ndl.go.jp/api/opensearch?title=s4",
          method: "GET",
        },
        noRetry,
      ),
    ).rejects.toMatchObject({ code: "SERVER_ERROR" });
    expect(controller.getProviderCooldownState("ndl")).toMatchObject({
      stage: 3,
      cooldownUntil: null,
      remainingMs: 0,
      exhausted: true,
    });
    expect(controller.getBlockingCooldownSummary()).toEqual({
      hasActiveBlockingCooldown: false,
      remainingMs: 0,
      exhausted: true,
      blockedProviders: [],
      exhaustedProviders: ["ndl"],
    });

    // 手動 bypassCooldown: true が成功するとクールダウン・連続失敗・exhausted を即時リセットし復帰ログを記録する
    ndlMode = "ok";
    await expect(
      controller.request(
        "ndl",
        {
          url: "https://ndlsearch.ndl.go.jp/api/opensearch?title=秘密回復タイトル",
          method: "GET",
        },
        { bypassCooldown: true },
      ),
    ).resolves.toMatchObject({ status: 200 });
    expect(controller.getProviderCooldownState("ndl")).toEqual({
      providerId: "ndl",
      consecutiveFailures: 0,
      stage: 0,
      cooldownUntil: null,
      remainingMs: 0,
      nonBlocking: false,
      exhausted: false,
    });
    const report = logger.formatReport();
    expect(report).not.toContain("秘密タイトル");
    expect(report).not.toContain("秘密回復タイトル");
    expect(
      logger
        .getEntries()
        .some(
          (entry) =>
            entry.level === "info" &&
            entry.scope === "metadata-http" &&
            entry.message.includes("復帰"),
        ),
    ).toBe(true);
  });

  it("キーレス Google Books の 429/403 は 1 回で 15 分非ブロッキングクールダウンとなり、clearAllBlockingCooldowns で維持・clearCooldown で解除される (AC-MD-04, AC-MD-16)", async () => {
    let currentTime = 2_000_000;
    const httpClient = new MockMetadataHttpClient();
    const logger = createDiagnosticLogger(30);
    let gbCalls = 0;

    httpClient.setResponse(
      /^https:\/\/www\.googleapis\.com\/books\/v1\/volumes/,
      () => {
        gbCalls += 1;
        return { status: 429 };
      },
    );
    httpClient.setResponse(/^https:\/\/ndl/, {
      status: 429,
      headers: { "Retry-After": "90" },
    });
    httpClient.setResponse(/^https:\/\/anilist/, {
      status: 429,
      headers: { "Retry-After": "180" },
    });

    const controller = new MetadataRequestController({
      httpClient,
      now: () => currentTime,
      rateLimits: { ndl: 0, anilist: 0, "google-books": 0 },
      logger,
    });

    // キーレス 429 -> 1 回で 900_000ms の nonBlocking クールダウン
    await expect(
      controller.request(
        "google-books",
        {
          url: "https://www.googleapis.com/books/v1/volumes?q=intitle:秘密作品",
          method: "GET",
        },
        {
          cooldownPolicy: "keyless-quota",
          shouldRetry: () => false,
        },
      ),
    ).rejects.toMatchObject({ code: "RATE_LIMITED", httpStatus: 429 });
    expect(gbCalls).toBe(1);
    expect(controller.getProviderCooldownState("google-books")).toEqual({
      providerId: "google-books",
      consecutiveFailures: 1,
      stage: 1,
      cooldownUntil: currentTime + 900_000,
      remainingMs: 900_000,
      nonBlocking: true,
      exhausted: false,
    });
    // 非ブロッキングなのでブロッキング要約には含まれない
    expect(controller.getBlockingCooldownSummary()).toEqual({
      hasActiveBlockingCooldown: false,
      remainingMs: 0,
      exhausted: false,
      blockedProviders: [],
      exhaustedProviders: [],
    });

    // 15 分以内の自動リクエストは通信せず isRetryable: false で即時返却
    currentTime += 60_000;
    await expect(
      controller.request(
        "google-books",
        {
          url: "https://www.googleapis.com/books/v1/volumes?q=intitle:別作品",
          method: "GET",
        },
        { cooldownPolicy: "keyless-quota" },
      ),
    ).rejects.toMatchObject({
      code: "RATE_LIMITED",
      httpStatus: 429,
      retryAfterMs: 840_000,
      isRetryable: false,
    });
    expect(gbCalls).toBe(1);

    // 複数主要プロバイダが同時ブロッキングクールダウン時は最大残余時間を返す
    await expect(
      controller.request("ndl", { url: "https://ndl/1", method: "GET" }),
    ).rejects.toMatchObject({ code: "RATE_LIMITED" });
    await expect(
      controller.request("anilist", {
        url: "https://anilist/1",
        method: "POST",
      }),
    ).rejects.toMatchObject({ code: "RATE_LIMITED" });
    expect(controller.getBlockingCooldownSummary()).toEqual({
      hasActiveBlockingCooldown: true,
      remainingMs: 180_000,
      exhausted: false,
      blockedProviders: ["ndl", "anilist"],
      exhaustedProviders: [],
    });

    // 既定 clearAllBlockingCooldowns() はアクティブな通常クールダウン（exhausted=false）を保持する
    controller.clearAllBlockingCooldowns();
    expect(controller.getBlockingCooldownSummary()).toEqual({
      hasActiveBlockingCooldown: true,
      remainingMs: 180_000,
      exhausted: false,
      blockedProviders: ["ndl", "anilist"],
      exhaustedProviders: [],
    });
    expect(
      controller.getProviderCooldownState("google-books").remainingMs,
    ).toBe(840_000);

    // clearAllBlockingCooldowns({ includeActive: true }) はアクティブなブロッキングを解除しつつ、キーレス非ブロッキングは維持する
    controller.clearAllBlockingCooldowns({ includeActive: true });
    expect(controller.getBlockingCooldownSummary()).toEqual({
      hasActiveBlockingCooldown: false,
      remainingMs: 0,
      exhausted: false,
      blockedProviders: [],
      exhaustedProviders: [],
    });
    expect(
      controller.getProviderCooldownState("google-books").remainingMs,
    ).toBe(840_000);

    // exhausted 状態のブロッキングとアクティブな通常クールダウン・キーレス非ブロッキングが混在するケース:
    // 既定 clearAllBlockingCooldowns() は exhausted のみ解除し、該当プロバイダの logStates もリセットする
    for (const waitMs of [0, 90_000, 180_000, 600_000]) {
      currentTime += waitMs;
      await expect(
        controller.request("ndl", { url: "https://ndl/ex", method: "GET" }),
      ).rejects.toMatchObject({ code: "RATE_LIMITED" });
    }
    expect(controller.getProviderCooldownState("ndl").exhausted).toBe(true);
    await expect(
      controller.request("anilist", {
        url: "https://anilist/active",
        method: "POST",
      }),
    ).rejects.toMatchObject({ code: "RATE_LIMITED" });
    await expect(
      controller.request(
        "google-books",
        {
          url: "https://www.googleapis.com/books/v1/volumes?q=intitle:再設定",
          method: "GET",
        },
        { cooldownPolicy: "keyless-quota", shouldRetry: () => false },
      ),
    ).rejects.toMatchObject({ code: "RATE_LIMITED" });

    controller.clearAllBlockingCooldowns();
    expect(controller.getProviderCooldownState("ndl")).toEqual({
      providerId: "ndl",
      consecutiveFailures: 0,
      stage: 0,
      cooldownUntil: null,
      remainingMs: 0,
      nonBlocking: false,
      exhausted: false,
    });
    // anilist のアクティブ Stage 1 と google-books のキーレス非ブロッキングは維持
    expect(controller.getBlockingCooldownSummary()).toEqual({
      hasActiveBlockingCooldown: true,
      remainingMs: 180_000,
      exhausted: false,
      blockedProviders: ["anilist"],
      exhaustedProviders: [],
    });
    expect(
      controller.getProviderCooldownState("google-books").remainingMs,
    ).toBe(900_000);

    // ndl の logStates がリセット済みのため、次回の失敗は suppressed=0 で新規記録されること
    const entriesBeforeNdlRetry = logger.getEntries().length;
    await expect(
      controller.request("ndl", { url: "https://ndl/after", method: "GET" }),
    ).rejects.toMatchObject({ code: "RATE_LIMITED" });
    expect(logger.getEntries().length).toBe(entriesBeforeNdlRetry + 1);
    expect(logger.getEntries().at(-1)?.detail).toContain("suppressed=0");

    // clearCooldown("google-books") でキーレスクールダウンも解除される
    controller.clearCooldown("google-books");
    expect(controller.getProviderCooldownState("google-books")).toEqual({
      providerId: "google-books",
      consecutiveFailures: 0,
      stage: 0,
      cooldownUntil: null,
      remainingMs: 0,
      nonBlocking: false,
      exhausted: false,
    });

    // キーレス 403 でも同様に 15 分非ブロッキングクールダウンへ入り、503 では入らないこと
    httpClient.setResponse("https://gb/503", { status: 503 });
    httpClient.setResponse("https://gb/403", { status: 403 });
    await expect(
      controller.request(
        "google-books",
        { url: "https://gb/503", method: "GET" },
        { cooldownPolicy: "keyless-quota", shouldRetry: () => false },
      ),
    ).rejects.toMatchObject({ code: "SERVER_ERROR" });
    expect(
      controller.getProviderCooldownState("google-books").cooldownUntil,
    ).toBeNull();

    await expect(
      controller.request(
        "google-books",
        { url: "https://gb/403", method: "GET" },
        { cooldownPolicy: "keyless-quota", shouldRetry: () => false },
      ),
    ).rejects.toMatchObject({ code: "CLIENT_ERROR", httpStatus: 403 });
    expect(controller.getProviderCooldownState("google-books")).toMatchObject({
      nonBlocking: true,
      remainingMs: 900_000,
    });
  });

  it("オフライン時は bypassCooldown に関わらず外部通信せず即時 NETWORK_ERROR を返し、クールダウン未計上かつログを集約する (AC-MD-06, AC-MD-17)", async () => {
    vi.useFakeTimers();
    const httpClient = new MockMetadataHttpClient();
    const logger = createDiagnosticLogger(30);
    httpClient.setResponse(/^https:\/\/ndl/, { status: 200, bodyText: "ok" });

    let online = false;
    const controller = new MetadataRequestController({
      httpClient,
      isOnline: () => online,
      logger,
    });

    // オフライン中の 1 回目（通常）および 2 回目（bypassCooldown: true）ともに通信ゼロ
    await expect(
      controller.request("ndl", {
        url: "https://ndl/api?title=秘密オフライン作品",
        method: "GET",
      }),
    ).rejects.toMatchObject({
      code: "NETWORK_ERROR",
      isRetryable: true,
      url: "https://ndl/api",
    });
    await expect(
      controller.request(
        "ndl",
        {
          url: "https://ndl/api?title=秘密オフライン手動検索",
          method: "GET",
        },
        { bypassCooldown: true },
      ),
    ).rejects.toMatchObject({
      code: "NETWORK_ERROR",
      isRetryable: true,
    });

    expect(httpClient.getRequests()).toHaveLength(0);
    expect(controller.getProviderCooldownState("ndl").consecutiveFailures).toBe(
      0,
    );
    // 同種連続失敗は初回 1 件のみ warn ログ出力（2回目は集約抑止）
    expect(logger.getEntries()).toHaveLength(1);
    expect(logger.formatReport()).not.toContain("秘密オフライン");

    // オンライン復帰後に成功すると復帰サマリ（info）を 1 行記録してカウンタをリセットする
    online = true;
    await expect(
      controller.request("ndl", {
        url: "https://ndl/api?title=復帰作品",
        method: "GET",
      }),
    ).resolves.toMatchObject({ status: 200 });
    expect(
      logger
        .getEntries()
        .some(
          (entry) =>
            entry.level === "info" &&
            entry.scope === "metadata-http" &&
            entry.detail?.includes("suppressed=1"),
        ),
    ).toBe(true);

    // レート待機中にオフラインへ切り替わった場合も外部通信前に遮断されること
    const pWaitOffline = controller.request("ndl", {
      url: "https://ndl/api?title=待機中オフライン",
      method: "GET",
    });
    const pWaitOfflineExpect = expect(pWaitOffline).rejects.toMatchObject({
      code: "NETWORK_ERROR",
    });
    online = false;
    await vi.advanceTimersByTimeAsync(3_000);
    await pWaitOfflineExpect;
    expect(httpClient.getRequests()).toHaveLength(1);

    // 既定 isOnline（navigator.onLine === false および navigator === undefined）の分岐確認
    const defaultController = new MetadataRequestController({
      httpClient,
      logger,
    });
    vi.stubGlobal("navigator", { onLine: false });
    await expect(
      defaultController.request("ndl", {
        url: "https://ndl/api",
        method: "GET",
      }),
    ).rejects.toMatchObject({ code: "NETWORK_ERROR" });

    vi.stubGlobal("navigator", undefined);
    await expect(
      defaultController.request("ndl", {
        url: "https://ndl/api",
        method: "GET",
      }),
    ).resolves.toMatchObject({ status: 200 });
  });

  it("同種非クールダウン連続失敗のログ抑止と単発失敗後の静かな復帰を正しく処理する (AC-MD-16)", async () => {
    const httpClient = new MockMetadataHttpClient();
    const logger = createDiagnosticLogger(30);
    let mode: "400" | "ok" = "400";
    httpClient.setResponse("https://example.com/log-agg", () =>
      mode === "400" ? { status: 400 } : { status: 200, bodyText: "ok" },
    );

    const controller = new MetadataRequestController({
      httpClient,
      rateLimits: { ndl: 0 },
      logger,
    });

    // 単発失敗 -> 即時回復（suppressedCount=0, stage=0）時は info 復帰ログを出さない
    await expect(
      controller.request("ndl", {
        url: "https://example.com/log-agg",
        method: "GET",
      }),
    ).rejects.toMatchObject({ code: "CLIENT_ERROR" });
    expect(logger.getEntries()).toHaveLength(1);

    mode = "ok";
    await controller.request("ndl", {
      url: "https://example.com/log-agg",
      method: "GET",
    });
    expect(logger.getEntries()).toHaveLength(1);

    // 連続 2 回失敗 -> 2 回目ログ抑止 -> 回復時に info 復帰ログを 1 行記録
    mode = "400";
    await expect(
      controller.request("ndl", {
        url: "https://example.com/log-agg",
        method: "GET",
      }),
    ).rejects.toMatchObject({ code: "CLIENT_ERROR" });
    await expect(
      controller.request("ndl", {
        url: "https://example.com/log-agg",
        method: "GET",
      }),
    ).rejects.toMatchObject({ code: "CLIENT_ERROR" });
    expect(logger.getEntries()).toHaveLength(2);

    mode = "ok";
    await controller.request("ndl", {
      url: "https://example.com/log-agg",
      method: "GET",
    });
    expect(logger.getEntries()).toHaveLength(3);
    expect(logger.getEntries()[2]).toMatchObject({
      level: "info",
      scope: "metadata-http",
    });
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
    await vi.advanceTimersByTimeAsync(3_000);
    await expect(
      controller.request("ndl", {
        url: "https://example.com/fast",
        method: "GET",
      }),
    ).resolves.toMatchObject({ bodyText: "fast-ok" });
  });

  it("レート間隔待機中・バックオフ待機中・呼び出し元 AbortSignal・resetForTest() の中断とクールダウン/ログ初期化を正しく処理する (AC-MD-05, AC-MD-16)", async () => {
    vi.useFakeTimers();
    const httpClient = new MockMetadataHttpClient();
    const logger = createDiagnosticLogger(20);
    httpClient.setResponse("https://example.com/ok", {
      status: 200,
      bodyText: "ok",
    });
    httpClient.setResponse("https://example.com/fail500", {
      status: 500,
    });
    httpClient.setResponse("https://example.com/long429", {
      status: 429,
      headers: { "Retry-After": "90" },
    });

    const controller = new MetadataRequestController({
      httpClient,
      logger,
      random: () => 0.5,
    });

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

    // 3. クールダウン突入 + バックオフ待機中に resetForTest() で全状態リセット＆中断
    await expect(
      controller.request("google-books", {
        url: "https://example.com/long429",
        method: "GET",
      }),
    ).rejects.toMatchObject({ code: "RATE_LIMITED" });
    expect(
      controller.getProviderCooldownState("google-books").remainingMs,
    ).toBeGreaterThan(0);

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
    expect(
      controller.getProviderCooldownState("google-books").remainingMs,
    ).toBe(0);
    await backoffExpect;

    // resetForTest() 後は最小間隔・クールダウン履歴ともクリアされ即時実行可能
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

  it("リトライ待機がプロバイダ最小間隔（AniList 2500ms）を下回らず、Retry-After: 0 でも最小間隔を順守する (R1-13, AC-MD-05)", async () => {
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

    const controller = new MetadataRequestController({
      httpClient,
      random: () => 0.5,
    });

    // 1. AniList 503 初回リトライ: backoff 1000ms ではなく最小間隔 2500ms 待機すること
    const p1 = controller.request("anilist", {
      url: "https://anilist/503",
      method: "POST",
    });
    await vi.advanceTimersByTimeAsync(2_499);
    expect(attemptTimes503).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    await expect(p1).resolves.toMatchObject({ bodyText: "recovered-503" });
    expect(attemptTimes503).toHaveLength(2);
    expect(attemptTimes503[1] - attemptTimes503[0]).toBeGreaterThanOrEqual(
      2_500,
    );

    // 2. AniList 429 Retry-After: 0 でも最小間隔 2500ms を待機すること
    await vi.advanceTimersByTimeAsync(2_500);
    const p2 = controller.request("anilist", {
      url: "https://anilist/retry-after-0",
      method: "POST",
    });
    await vi.advanceTimersByTimeAsync(2_499);
    expect(attemptTimesRetryAfter0).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(1);
    await expect(p2).resolves.toMatchObject({ bodyText: "recovered-ra0" });
    expect(attemptTimesRetryAfter0).toHaveLength(2);
    expect(
      attemptTimesRetryAfter0[1] - attemptTimesRetryAfter0[0],
    ).toBeGreaterThanOrEqual(2_500);
  });
});
