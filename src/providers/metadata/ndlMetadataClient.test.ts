import { describe, expect, it } from "vitest";
import { MockMetadataHttpClient } from "../../bridges/http/mockMetadataHttpClient";
import {
  NDL_OPENSEARCH_EDGE_CASES_XML,
  NDL_OPENSEARCH_EMPTY_XML,
  NDL_OPENSEARCH_MULTI_VOLUME_XML,
} from "./__fixtures__/ndlFixtures";
import { MetadataRequestController } from "./metadataRequestController";
import { NdlMetadataClient } from "./ndlMetadataClient";

describe("NdlMetadataClient", () => {
  const createClient = () => {
    const httpClient = new MockMetadataHttpClient();
    const requestController = new MetadataRequestController({
      httpClient,
      rateLimits: { ndl: 0 },
    });
    const client = new NdlMetadataClient({ requestController });
    return { httpClient, client };
  };

  it("空タイトル検索時は HTTP 通信を行わず即座に空配列を返す (AC-MD-02)", async () => {
    const { httpClient, client } = createClient();

    expect(client.providerId).toBe("ndl");
    expect(await client.search({ title: "   " })).toEqual([]);
    expect(httpClient.getRequests()).toHaveLength(0);
  });

  it("OpenSearch URL を規定パラメータで組み立て、複数巻をシリーズ単位へ集約・補完マージする (AC-MD-02)", async () => {
    const { httpClient, client } = createClient();
    httpClient.setResponse(
      /^https:\/\/ndlsearch\.ndl\.go\.jp\/api\/opensearch/,
      {
        status: 200,
        bodyText: NDL_OPENSEARCH_MULTI_VOLUME_XML,
      },
    );

    const candidates = await client.search({
      title: "葬送のフリーレン",
      authors: ["山田鐘人"],
      maxResults: 5,
    });

    const [req] = httpClient.getRequests();
    const url = new URL(req.url);
    expect(url.origin + url.pathname).toBe(
      "https://ndlsearch.ndl.go.jp/api/opensearch",
    );
    expect(url.searchParams.get("title")).toBe("葬送のフリーレン");
    expect(url.searchParams.get("creator")).toBe("山田鐘人");
    expect(url.searchParams.get("dpid")).toBe("iss-ndl-opac");
    expect(url.searchParams.get("mediatype")).toBe("books");
    expect(url.searchParams.get("cnt")).toBe("20");

    expect(candidates).toEqual([
      {
        provider: "ndl",
        externalId: "030555101",
        title: "葬送のフリーレン",
        titleReading: "そうそう の ふりーれん",
        authors: ["山田 鐘人", "アベツカサ"],
        publisher: "小学館",
        label: "少年サンデーコミックス",
        tags: [],
        synopsis: null,
        publicationStatus: "unknown",
        knownTotalVolumes: null,
        isbn: "9784098501816",
      },
      {
        provider: "ndl",
        externalId: "https://ndlsearch.ndl.go.jp/books/R100000002-I033000999",
        title: "葬送のフリーレン公式ファンブック",
        titleReading: "そうそう の ふりーれん こうしき ふぁんぶっく",
        authors: ["山田 鐘人"],
        publisher: "小学館",
        label: null,
        tags: [],
        synopsis: null,
        publicationStatus: "unknown",
        knownTotalVolumes: null,
        isbn: null,
      },
    ]);
  });

  it("並列タイトル除去・後続巻からの読み仮名/出版社/レーベル補完・link/キーフォールバック・maxResults 上限クランプを処理する (AC-MD-02)", async () => {
    const { httpClient, client } = createClient();
    httpClient.setResponse(
      /^https:\/\/ndlsearch\.ndl\.go\.jp\/api\/opensearch/,
      {
        status: 200,
        bodyText: NDL_OPENSEARCH_EDGE_CASES_XML,
      },
    );

    const allCandidates = await client.search({
      title: "メダリスト",
      authors: ["  "],
      maxResults: 50,
    });

    const [req] = httpClient.getRequests();
    const url = new URL(req.url);
    expect(url.searchParams.get("creator")).toBeNull();
    expect(url.searchParams.get("cnt")).toBe("50");

    expect(allCandidates).toEqual([
      {
        provider: "ndl",
        externalId: "https://ndlsearch.ndl.go.jp/books/R100000002-I030600001",
        title: "メダリスト",
        titleReading: "めだりすと",
        authors: ["つるまいかだ"],
        publisher: "講談社",
        label: "アフタヌーンKC",
        tags: [],
        synopsis: null,
        publicationStatus: "unknown",
        knownTotalVolumes: null,
        isbn: "9784065207833",
      },
      {
        provider: "ndl",
        externalId: "孤立タイトル",
        title: "孤立タイトル",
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
        provider: "ndl",
        externalId: "第1巻",
        title: "第1巻",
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

    const limited = await client.search({
      title: "メダリスト",
      maxResults: 1,
    });
    expect(limited).toHaveLength(1);
    expect(limited[0].title).toBe("メダリスト");
  });

  it("該当項目ゼロの XML では空配列を返す (AC-MD-02)", async () => {
    const { httpClient, client } = createClient();
    httpClient.setResponse(
      /^https:\/\/ndlsearch\.ndl\.go\.jp\/api\/opensearch/,
      {
        status: 200,
        bodyText: NDL_OPENSEARCH_EMPTY_XML,
      },
    );

    expect(await client.search({ title: "存在しない作品" })).toEqual([]);
  });

  it("bypassCooldown: true を MetadataRequestController へ伝播しクールダウン中でも直接試行できる (AC-MD-16)", async () => {
    const httpClient = new MockMetadataHttpClient();
    const requestController = new MetadataRequestController({
      httpClient,
      rateLimits: { ndl: 0 },
    });
    const client = new NdlMetadataClient({ requestController });

    httpClient.setResponse(
      /^https:\/\/ndlsearch\.ndl\.go\.jp\/api\/opensearch/,
      {
        status: 429,
        headers: { "Retry-After": "120" },
      },
    );
    await expect(
      client.search({ title: "クールダウン誘発" }),
    ).rejects.toMatchObject({ code: "RATE_LIMITED" });

    httpClient.setResponse(
      /^https:\/\/ndlsearch\.ndl\.go\.jp\/api\/opensearch/,
      {
        status: 200,
        bodyText: NDL_OPENSEARCH_EMPTY_XML,
      },
    );
    await expect(client.search({ title: "自動補完" })).rejects.toMatchObject({
      code: "RATE_LIMITED",
    });

    expect(
      await client.search({ title: "手動検索", bypassCooldown: true }),
    ).toEqual([]);
    expect(requestController.getProviderCooldownState("ndl").remainingMs).toBe(
      0,
    );
  });
});
