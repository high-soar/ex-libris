import { afterEach, describe, expect, it, vi } from "vitest";
import { MockMetadataHttpClient } from "../../bridges/http/mockMetadataHttpClient";
import { createDiagnosticLogger } from "../../diagnostics/diagnosticLogger";
import {
  GOOGLE_BOOKS_EMPTY_JSON,
  GOOGLE_BOOKS_SUCCESS_JSON,
} from "./__fixtures__/googleBooksFixtures";
import { GoogleBooksMetadataClient } from "./googleBooksMetadataClient";
import { MetadataRequestController } from "./metadataRequestController";

describe("GoogleBooksMetadataClient", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  const createClient = (
    getApiKey?: () => Promise<string | null> | string | null,
  ) => {
    const httpClient = new MockMetadataHttpClient();
    const logger = createDiagnosticLogger(20);
    const requestController = new MetadataRequestController({
      httpClient,
      rateLimits: { "google-books": 0 },
    });
    const client = new GoogleBooksMetadataClient({
      requestController,
      getApiKey,
      logger,
    });
    return { httpClient, logger, client };
  };

  it("空タイトル時は通信せず即座に空配列を返す (AC-MD-04)", async () => {
    const httpClient = new MockMetadataHttpClient();
    const requestController = new MetadataRequestController({
      httpClient,
      rateLimits: { "google-books": 0 },
    });
    const client = new GoogleBooksMetadataClient({ requestController });

    expect(client.providerId).toBe("google-books");
    expect(await client.search({ title: "   " })).toEqual([]);
    expect(httpClient.getRequests()).toHaveLength(0);
  });

  it("キーレスおよび任意 API キー付与時に規定パラメータで検索し HTML 除去あらすじと ISBN_13 優先抽出を行う (AC-MD-04)", async () => {
    const { httpClient, client } = createClient(() => "  AIzaTestKey123  ");
    httpClient.setResponse(
      /^https:\/\/www\.googleapis\.com\/books\/v1\/volumes/,
      {
        status: 200,
        bodyText: GOOGLE_BOOKS_SUCCESS_JSON,
      },
    );

    const candidates = await client.search({
      title: "葬送のフリーレン",
      authors: ["山田鐘人"],
      maxResults: 8,
    });

    const [req] = httpClient.getRequests();
    const url = new URL(req.url);
    expect(url.origin + url.pathname).toBe(
      "https://www.googleapis.com/books/v1/volumes",
    );
    expect(url.searchParams.get("q")).toBe(
      "intitle:葬送のフリーレン inauthor:山田鐘人",
    );
    expect(url.searchParams.get("langRestrict")).toBe("ja");
    expect(url.searchParams.get("printType")).toBe("books");
    expect(url.searchParams.get("maxResults")).toBe("8");
    expect(url.searchParams.get("key")).toBe("AIzaTestKey123");

    expect(candidates).toEqual([
      {
        provider: "google-books",
        externalId: "gb-vol-001",
        title: "葬送のフリーレン 1",
        titleReading: null,
        authors: ["山田鐘人", "アベツカサ"],
        publisher: "小学館",
        label: null,
        tags: [],
        synopsis:
          '魔王を倒した勇者一行のその後。\nエルフの魔法使いフリーレンの旅が始まる。\n"人を知る旅"',
        publicationStatus: "unknown",
        knownTotalVolumes: null,
        isbn: "9784098501809",
      },
      {
        provider: "google-books",
        externalId: "gb-vol-002",
        title: "メダリスト 1",
        titleReading: null,
        authors: ["つるまいかだ"],
        publisher: null,
        label: null,
        tags: [],
        synopsis: null,
        publicationStatus: "unknown",
        knownTotalVolumes: null,
        isbn: "4065207835",
      },
      {
        provider: "google-books",
        externalId: "gb-vol-003",
        title: "著者識別子なし作品",
        titleReading: null,
        authors: [],
        publisher: null,
        label: null,
        tags: [],
        synopsis: null,
        publicationStatus: "unknown",
        knownTotalVolumes: null,
        isbn: null,
      },
      {
        provider: "google-books",
        externalId: "gb-vol-004",
        title: "非ISBN識別子作品",
        titleReading: null,
        authors: [],
        publisher: null,
        label: null,
        tags: [],
        synopsis: null,
        publicationStatus: "unknown",
        knownTotalVolumes: null,
        isbn: null,
      },
      {
        provider: "google-books",
        externalId: "gb-vol-005",
        title: "ハイフンISBN作品",
        titleReading: null,
        authors: [],
        publisher: null,
        label: null,
        tags: [],
        synopsis: null,
        publicationStatus: "unknown",
        knownTotalVolumes: null,
        isbn: null,
      },
    ]);
  });

  it("キー未設定時は key パラメータを付けず、429 / 403 応答をリトライせず isRetryable: false の RATE_LIMITED へ正規化する (AC-MD-04)", async () => {
    vi.useFakeTimers();
    const { httpClient, client } = createClient();
    let calls429 = 0;
    let calls403 = 0;
    let calls503 = 0;

    httpClient.setResponse(
      /^https:\/\/www\.googleapis\.com\/books\/v1\/volumes\?q=intitle%3Aquota429/,
      () => {
        calls429 += 1;
        return { status: 429, headers: { "Retry-After": "10" } };
      },
    );
    httpClient.setResponse(
      /^https:\/\/www\.googleapis\.com\/books\/v1\/volumes\?q=intitle%3Aquota403/,
      () => {
        calls403 += 1;
        return { status: 403 };
      },
    );
    httpClient.setResponse(
      /^https:\/\/www\.googleapis\.com\/books\/v1\/volumes\?q=intitle%3Aserver503/,
      () => {
        calls503 += 1;
        if (calls503 === 1) {
          return { status: 503 };
        }
        return { status: 200, bodyText: GOOGLE_BOOKS_EMPTY_JSON };
      },
    );
    httpClient.setResponse(
      /^https:\/\/www\.googleapis\.com\/books\/v1\/volumes\?q=intitle%3Aempty/,
      {
        status: 200,
        bodyText: GOOGLE_BOOKS_EMPTY_JSON,
      },
    );

    await expect(client.search({ title: "quota429" })).rejects.toMatchObject({
      code: "RATE_LIMITED",
      httpStatus: 429,
      retryAfterMs: 10_000,
      isRetryable: false,
    });
    expect(calls429).toBe(1);

    await expect(client.search({ title: "quota403" })).rejects.toMatchObject({
      code: "RATE_LIMITED",
      httpStatus: 403,
      isRetryable: false,
    });
    expect(calls403).toBe(1);

    // キー未設定でも 503 は通常リトライされること
    const retry503Promise = client.search({ title: "server503" });
    await vi.advanceTimersByTimeAsync(1_000);
    expect(await retry503Promise).toEqual([]);
    expect(calls503).toBe(2);

    expect(await client.search({ title: "empty" })).toEqual([]);
    const lastUrl = new URL(
      httpClient.getRequests()[httpClient.getRequests().length - 1].url,
    );
    expect(lastUrl.searchParams.get("key")).toBeNull();
  });

  it("任意 API キー設定時は 429 に対して通常バックオフリトライを許可し、不正 JSON・非オブジェクト時はマスク済みログで SERVER_ERROR を送出する (AC-MD-04, AC-MD-06)", async () => {
    vi.useFakeTimers();
    const { httpClient, logger, client } = createClient(
      async () => "AIzaSuperSecretKey",
    );
    let attempt = 0;
    httpClient.setResponse(
      /^https:\/\/www\.googleapis\.com\/books\/v1\/volumes\?q=intitle%3Aretry/,
      () => {
        attempt += 1;
        if (attempt === 1) {
          return { status: 429 };
        }
        return { status: 200, bodyText: GOOGLE_BOOKS_EMPTY_JSON };
      },
    );
    httpClient.setResponse(
      /^https:\/\/www\.googleapis\.com\/books\/v1\/volumes\?q=intitle%3Abroken/,
      {
        status: 200,
        bodyText: "not-json",
      },
    );
    httpClient.setResponse(
      /^https:\/\/www\.googleapis\.com\/books\/v1\/volumes\?q=intitle%3Aarray/,
      {
        status: 200,
        bodyText: JSON.stringify(["array-not-object"]),
      },
    );
    httpClient.setResponse(
      /^https:\/\/www\.googleapis\.com\/books\/v1\/volumes\?q=intitle%3A404/,
      {
        status: 404,
      },
    );

    const retryPromise = client.search({ title: "retry" });
    await vi.advanceTimersByTimeAsync(3_000);
    expect(await retryPromise).toEqual([]);
    expect(attempt).toBe(2);

    await expect(client.search({ title: "broken" })).rejects.toMatchObject({
      code: "SERVER_ERROR",
      httpStatus: 200,
      isRetryable: false,
      url: expect.stringContaining("key=[REDACTED]"),
    });

    await expect(client.search({ title: "array" })).rejects.toMatchObject({
      code: "SERVER_ERROR",
      httpStatus: 200,
      isRetryable: false,
      url: expect.stringContaining("key=[REDACTED]"),
    });

    await expect(client.search({ title: "404" })).rejects.toMatchObject({
      code: "CLIENT_ERROR",
      httpStatus: 404,
    });

    const report = logger.formatReport();
    expect(report).not.toContain("AIzaSuperSecretKey");
    expect(report).toContain("key=[REDACTED]");
  });

  it("items 配列に null・プリミティブ・不正型の id/volumeInfo/authors/industryIdentifiers が混在しても TypeError を送出せず安全にスキップする (R1-14, AC-MD-04)", async () => {
    const { httpClient, client } = createClient();
    httpClient.setResponse(
      /^https:\/\/www\.googleapis\.com\/books\/v1\/volumes/,
      {
        status: 200,
        bodyText: JSON.stringify({
          items: [
            null,
            "primitive-item",
            123,
            ["array-item"],
            { id: 999, volumeInfo: { title: "数値ID作品" } },
            { id: "gb-bad-volinfo", volumeInfo: "not-object" },
            { id: "gb-bad-title", volumeInfo: { title: 456 } },
            {
              id: "gb-valid-1",
              volumeInfo: {
                title: "正常作品",
                authors: [null, 123, "  正常著者  ", "正常著者"],
                publisher: 789,
                description: 42,
                industryIdentifiers: [
                  null,
                  "bad-entry",
                  { type: "ISBN_13", identifier: 12345 },
                  { type: "ISBN_13", identifier: "978-4-00-000001-0" },
                ],
              },
            },
            {
              id: "gb-valid-2",
              volumeInfo: {
                title: "空白出版社作品",
                publisher: "   ",
              },
            },
          ],
        }),
      },
    );

    const candidates = await client.search({ title: "正常作品" });
    expect(candidates).toEqual([
      {
        provider: "google-books",
        externalId: "gb-valid-1",
        title: "正常作品",
        titleReading: null,
        authors: ["正常著者"],
        publisher: null,
        label: null,
        tags: [],
        synopsis: null,
        publicationStatus: "unknown",
        knownTotalVolumes: null,
        isbn: "9784000000010",
      },
      {
        provider: "google-books",
        externalId: "gb-valid-2",
        title: "空白出版社作品",
        titleReading: null,
        authors: [],
        publisher: null,
        label: null,
        tags: [],
        synopsis: null,
        publicationStatus: "unknown",
        knownTotalVolumes: null,
        isbn: null,
      },
    ]);
  });
});
