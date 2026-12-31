import { describe, expect, it } from "vitest";
import { MockMetadataHttpClient } from "../../bridges/http/mockMetadataHttpClient";
import { createDiagnosticLogger } from "../../diagnostics/diagnosticLogger";
import {
  ANILIST_GRAPHQL_429_ERROR_JSON,
  ANILIST_GRAPHQL_500_ERROR_JSON,
  ANILIST_GRAPHQL_CLIENT_ERROR_JSON,
  ANILIST_GRAPHQL_NO_STATUS_ERROR_JSON,
  ANILIST_SUCCESS_JSON,
} from "./__fixtures__/anilistFixtures";
import { AnilistMetadataClient } from "./anilistMetadataClient";
import { MetadataRequestController } from "./metadataRequestController";

describe("AnilistMetadataClient", () => {
  const createClient = () => {
    const httpClient = new MockMetadataHttpClient();
    const logger = createDiagnosticLogger(20);
    const requestController = new MetadataRequestController({
      httpClient,
      rateLimits: { anilist: 0 },
    });
    const client = new AnilistMetadataClient({ requestController, logger });
    return { httpClient, logger, client };
  };

  it("空タイトル時は通信せず空配列を返す (AC-MD-03)", async () => {
    const httpClient = new MockMetadataHttpClient();
    const requestController = new MetadataRequestController({
      httpClient,
      rateLimits: { anilist: 0 },
    });
    const client = new AnilistMetadataClient({ requestController });

    expect(client.providerId).toBe("anilist");
    expect(await client.search({ title: "  " })).toEqual([]);
    expect(httpClient.getRequests()).toHaveLength(0);
  });

  it("GraphQL POST で MANGA 検索し、ネタバレ除外・rank>=60・日本語辞書変換・連載状況・既刊巻数・著者を正規化する (AC-MD-03)", async () => {
    const { httpClient, client } = createClient();
    httpClient.setResponse("https://graphql.anilist.co", {
      status: 200,
      bodyText: ANILIST_SUCCESS_JSON,
    });

    const candidates = await client.search({
      title: "葬送のフリーレン",
      maxResults: 10,
    });

    const [req] = httpClient.getRequests();
    expect(req.method).toBe("POST");
    expect(req.headers).toEqual({
      "Content-Type": "application/json",
      Accept: "application/json",
    });
    const parsedBody = JSON.parse(req.body ?? "{}") as {
      variables?: { search?: string; perPage?: number };
    };
    expect(parsedBody.variables).toEqual({
      search: "葬送のフリーレン",
      perPage: 10,
    });

    expect(candidates).toEqual([
      {
        provider: "anilist",
        externalId: "118586",
        title: "葬送のフリーレン",
        titleReading: null,
        authors: ["山田鐘人", "Tsukasa Abe"],
        publisher: null,
        label: null,
        tags: ["冒険", "ドラマ", "ファンタジー", "魔法", "少年", "CustomTag"],
        synopsis: null,
        publicationStatus: "ongoing",
        knownTotalVolumes: 13,
        isbn: null,
      },
      {
        provider: "anilist",
        externalId: "200001",
        title: "Completed Work",
        titleReading: null,
        authors: ["補助著者"],
        publisher: null,
        label: null,
        tags: ["SF", "ミステリー"],
        synopsis: null,
        publicationStatus: "completed",
        knownTotalVolumes: 27,
        isbn: null,
      },
      {
        provider: "anilist",
        externalId: "200002",
        title: "Hiatus Work",
        titleReading: null,
        authors: [],
        publisher: null,
        label: null,
        tags: [],
        synopsis: null,
        publicationStatus: "ongoing",
        knownTotalVolumes: null,
        isbn: null,
      },
      {
        provider: "anilist",
        externalId: "200003",
        title: "休止作品",
        titleReading: null,
        authors: [],
        publisher: null,
        label: null,
        tags: [],
        synopsis: null,
        publicationStatus: "completed",
        knownTotalVolumes: null,
        isbn: null,
      },
      {
        provider: "anilist",
        externalId: "200004",
        title: "未発表作品",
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

  it("HTTP 404 や media 配列欠落応答では空配列を返し、404 以外の HTTP エラーは再送出する (AC-MD-03)", async () => {
    const { httpClient, client } = createClient();
    httpClient.setResponse("https://graphql.anilist.co", { status: 404 });
    expect(await client.search({ title: "not-found" })).toEqual([]);

    httpClient.setResponse("https://graphql.anilist.co", {
      status: 200,
      bodyText: JSON.stringify({ data: { Page: {} } }),
    });
    expect(await client.search({ title: "empty-page" })).toEqual([]);

    httpClient.setResponse("https://graphql.anilist.co", { status: 403 });
    await expect(client.search({ title: "forbidden" })).rejects.toMatchObject({
      code: "CLIENT_ERROR",
      httpStatus: 403,
    });
  });

  it("不正 JSON・非プレーンオブジェクトおよび GraphQL errors 配列を決定論的に分類して診断ログへ記録する (AC-MD-03)", async () => {
    const { httpClient, logger, client } = createClient();

    httpClient.setResponse("https://graphql.anilist.co", {
      status: 200,
      bodyText: "{broken-json",
    });
    await expect(client.search({ title: "broken" })).rejects.toMatchObject({
      code: "SERVER_ERROR",
      httpStatus: 200,
      isRetryable: false,
    });

    httpClient.setResponse("https://graphql.anilist.co", {
      status: 200,
      bodyText: JSON.stringify(["array-not-object"]),
    });
    await expect(client.search({ title: "array" })).rejects.toMatchObject({
      code: "SERVER_ERROR",
      httpStatus: 200,
      isRetryable: false,
    });

    httpClient.setResponse("https://graphql.anilist.co", {
      status: 200,
      bodyText: ANILIST_GRAPHQL_429_ERROR_JSON,
    });
    await expect(client.search({ title: "gql-429" })).rejects.toMatchObject({
      code: "RATE_LIMITED",
      httpStatus: 429,
      isRetryable: true,
    });

    httpClient.setResponse("https://graphql.anilist.co", {
      status: 200,
      bodyText: ANILIST_GRAPHQL_500_ERROR_JSON,
    });
    await expect(client.search({ title: "gql-500" })).rejects.toMatchObject({
      code: "SERVER_ERROR",
      httpStatus: 503,
      isRetryable: true,
    });

    httpClient.setResponse("https://graphql.anilist.co", {
      status: 200,
      bodyText: ANILIST_GRAPHQL_CLIENT_ERROR_JSON,
    });
    await expect(client.search({ title: "gql-400" })).rejects.toMatchObject({
      code: "CLIENT_ERROR",
      httpStatus: 400,
      isRetryable: false,
    });

    httpClient.setResponse("https://graphql.anilist.co", {
      status: 200,
      bodyText: ANILIST_GRAPHQL_NO_STATUS_ERROR_JSON,
    });
    await expect(
      client.search({ title: "gql-no-status" }),
    ).rejects.toMatchObject({
      code: "CLIENT_ERROR",
      httpStatus: 400,
      isRetryable: false,
    });

    expect(logger.getEntries().length).toBeGreaterThanOrEqual(6);
  });

  it("media・errors・tags・staff.edges 配列に null・プリミティブ・不正型要素が混在しても TypeError を送出せず安全に処理する (R1-14, AC-MD-03)", async () => {
    const { httpClient, client } = createClient();

    httpClient.setResponse("https://graphql.anilist.co", {
      status: 200,
      bodyText: JSON.stringify({
        data: {
          Page: {
            media: [
              null,
              "primitive-media",
              42,
              ["array-media"],
              { id: "not-a-number", title: { native: "文字列ID作品" } },
              { id: 100, title: "not-object" },
              { id: 101, title: { native: 123, romaji: null, english: 456 } },
              {
                id: 300001,
                title: { native: "正常AniList作品" },
                status: 999,
                volumes: "bad",
                genres: [null, 123, "Action"],
                tags: [
                  null,
                  "bad-tag",
                  { name: 123, rank: 80, isMediaSpoiler: false },
                  { name: "Magic", rank: 80, isMediaSpoiler: false },
                ],
                staff: {
                  edges: [
                    null,
                    "bad-edge",
                    { role: "Story", node: null },
                    { role: "Story", node: { name: "bad-name" } },
                    {
                      role: "Story",
                      node: { name: { native: 123, full: "Valid Author" } },
                    },
                  ],
                },
              },
            ],
          },
        },
      }),
    });

    const candidates = await client.search({ title: "正常AniList作品" });
    expect(candidates).toEqual([
      {
        provider: "anilist",
        externalId: "300001",
        title: "正常AniList作品",
        titleReading: null,
        authors: ["Valid Author"],
        publisher: null,
        label: null,
        tags: ["アクション", "魔法"],
        synopsis: null,
        publicationStatus: "unknown",
        knownTotalVolumes: null,
        isbn: null,
      },
    ]);

    // errors 配列に null やプリミティブが混在しても TypeError にならないこと
    httpClient.setResponse("https://graphql.anilist.co", {
      status: 200,
      bodyText: JSON.stringify({
        errors: [null, "bad-error", { status: 400, message: "Bad Request" }],
      }),
    });
    await expect(client.search({ title: "bad-errors" })).rejects.toMatchObject({
      code: "CLIENT_ERROR",
      httpStatus: 400,
      isRetryable: false,
    });
  });

  it("bypassCooldown: true を MetadataRequestController へ伝播しクールダウン中でも直接試行できる (AC-MD-16)", async () => {
    const httpClient = new MockMetadataHttpClient();
    const requestController = new MetadataRequestController({
      httpClient,
      rateLimits: { anilist: 0 },
    });
    const client = new AnilistMetadataClient({ requestController });

    httpClient.setResponse("https://graphql.anilist.co", {
      status: 429,
      headers: { "Retry-After": "120" },
    });
    await expect(
      client.search({ title: "クールダウン誘発" }),
    ).rejects.toMatchObject({ code: "RATE_LIMITED" });

    httpClient.setResponse("https://graphql.anilist.co", {
      status: 200,
      bodyText: JSON.stringify({ data: { Page: { media: [] } } }),
    });
    await expect(client.search({ title: "自動補完" })).rejects.toMatchObject({
      code: "RATE_LIMITED",
    });

    expect(
      await client.search({ title: "手動検索", bypassCooldown: true }),
    ).toEqual([]);
    expect(
      requestController.getProviderCooldownState("anilist").remainingMs,
    ).toBe(0);
  });
});
