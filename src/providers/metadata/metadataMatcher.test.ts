import { describe, expect, it, vi } from "vitest";
import { MetadataHttpError } from "../../bridges/http/metadataHttpErrors";
import type { SeriesRecord } from "../../storage/types";
import {
  matchesAutoEnrichmentCandidate,
  mergeAutoEnrichmentPatch,
  resolveSubtitleFallbackTitle,
  searchMergedMetadataCandidates,
  selectBestAutoCandidate,
  stripSubtitle,
} from "./metadataMatcher";
import type {
  MetadataCandidate,
  MetadataProviderClient,
  MetadataProviderId,
} from "./types";

function makeCandidate(
  overrides: Partial<MetadataCandidate> = {},
): MetadataCandidate {
  return {
    provider: "ndl",
    externalId: "ext-1",
    title: "ダンジョン飯",
    titleReading: null,
    authors: [],
    publisher: null,
    label: null,
    tags: [],
    synopsis: null,
    publicationStatus: "unknown",
    knownTotalVolumes: null,
    isbn: null,
    ...overrides,
  };
}

function makeSeries(overrides: Partial<SeriesRecord> = {}): SeriesRecord {
  return {
    id: "series-1",
    title: "ダンジョン飯",
    titleReading: "だんじょんめし",
    authors: ["九井諒子"],
    publisher: "",
    label: "",
    tags: [],
    synopsis: "",
    publicationStatus: "unknown",
    knownTotalVolumes: null,
    externalIds: {},
    metadataLocked: false,
    representativeVolumeId: null,
    readerPresetJson: null,
    lastReadAt: null,
    addedAt: 1_000,
    updatedAt: 1_000,
    deletedAt: null,
    ...overrides,
  } as SeriesRecord;
}

function makeClient(
  providerId: MetadataProviderId,
  impl: MetadataProviderClient["search"],
): MetadataProviderClient {
  return {
    providerId,
    search: vi.fn(impl),
  };
}

describe("metadataMatcher", () => {
  describe("stripSubtitle", () => {
    it("各種副題区切り記号（-・：・: ・〜・～・（・(）以降を除去し前後の空白をトリムすること (AC-MD-11)", () => {
      expect(stripSubtitle("  進撃の巨人 -悔いなき選択-  ")).toBe("進撃の巨人");
      expect(stripSubtitle("進撃の巨人：Before the Fall")).toBe("進撃の巨人");
      expect(stripSubtitle("進撃の巨人: Before the Fall")).toBe("進撃の巨人");
      expect(stripSubtitle("進撃の巨人 〜特装版〜")).toBe("進撃の巨人");
      expect(stripSubtitle("進撃の巨人～外伝～")).toBe("進撃の巨人");
      expect(stripSubtitle("進撃の巨人（限定版）")).toBe("進撃の巨人");
      expect(stripSubtitle("進撃の巨人 (1)")).toBe("進撃の巨人");
      // コロンの直後に空白がない表記（例: Re:ゼロ）はタイトル本文として維持
      expect(stripSubtitle("Re:ゼロから始める異世界生活")).toBe(
        "Re:ゼロから始める異世界生活",
      );
      expect(stripSubtitle("   ")).toBe("");
    });
  });

  describe("matchesAutoEnrichmentCandidate / selectBestAutoCandidate", () => {
    it("正規化タイトル完全一致を受理し、副題除去後一致＋著者1名以上一致を受理、無関係タイトル・著者不一致・空著者・空文字を棄却すること (AC-MD-11)", () => {
      // 完全一致（全角/半角・波ダッシュ・空白差は正規化一致）
      expect(
        matchesAutoEnrichmentCandidate(
          "Ｒｅ：ゼロ〜異世界生活",
          [],
          makeCandidate({ title: "re:ゼロ～異世界生活" }),
        ),
      ).toBe(true);

      // 副題除去後一致 + 著者正規化一致（空白・全角半角・大小文字吸収）
      expect(
        matchesAutoEnrichmentCandidate(
          "ダンジョン飯",
          ["九井 諒子"],
          makeCandidate({
            title: "ダンジョン飯 〜冒険者バイブル〜",
            authors: ["九井諒子"],
          }),
        ),
      ).toBe(true);

      // 副題除去後一致だが著者が一致しない場合は棄却
      expect(
        matchesAutoEnrichmentCandidate(
          "ダンジョン飯",
          ["九井諒子"],
          makeCandidate({
            title: "ダンジョン飯（アンソロジー）",
            authors: ["別作家"],
          }),
        ),
      ).toBe(false);

      // 副題除去後一致だがどちらかの著者が空または空白のみの場合は棄却
      expect(
        matchesAutoEnrichmentCandidate(
          "ダンジョン飯",
          [],
          makeCandidate({
            title: "ダンジョン飯 -ガイドブック-",
            authors: ["九井諒子"],
          }),
        ),
      ).toBe(false);
      expect(
        matchesAutoEnrichmentCandidate(
          "ダンジョン飯",
          ["   "],
          makeCandidate({
            title: "ダンジョン飯 -ガイドブック-",
            authors: ["九井諒子"],
          }),
        ),
      ).toBe(false);
      expect(
        matchesAutoEnrichmentCandidate(
          "ダンジョン飯",
          ["九井諒子"],
          makeCandidate({
            title: "ダンジョン飯 -ガイドブック-",
            authors: [],
          }),
        ),
      ).toBe(false);
      expect(
        matchesAutoEnrichmentCandidate(
          "ダンジョン飯 〜特別編〜",
          ["九井諒子"],
          makeCandidate({
            title: "ダンジョン飯",
            authors: ["九井諒子"],
          }),
        ),
      ).toBe(true);

      // 部分一致や派生作品は棄却
      expect(
        matchesAutoEnrichmentCandidate(
          "ワンピース",
          ["尾田栄一郎"],
          makeCandidate({
            title: "ワンピース総集編",
            authors: ["尾田栄一郎"],
          }),
        ),
      ).toBe(false);

      // 空文字タイトルは棄却
      expect(
        matchesAutoEnrichmentCandidate(
          "   ",
          ["尾田栄一郎"],
          makeCandidate({ title: "" }),
        ),
      ).toBe(false);
      expect(
        matchesAutoEnrichmentCandidate(
          "ワンピース",
          ["尾田栄一郎"],
          makeCandidate({ title: "   " }),
        ),
      ).toBe(false);
      expect(
        matchesAutoEnrichmentCandidate(
          "（仮）",
          ["尾田栄一郎"],
          makeCandidate({ title: "(仮)", authors: ["尾田栄一郎"] }),
        ),
      ).toBe(true);
      expect(
        matchesAutoEnrichmentCandidate(
          "（仮）",
          ["尾田栄一郎"],
          makeCandidate({ title: "（別）", authors: ["尾田栄一郎"] }),
        ),
      ).toBe(false);
    });

    it("selectBestAutoCandidateが ①完全一致 > ②副題除去+著者一致、②著者一致あり > なし、③先頭出現順 で最良1件を選出すること (AC-MD-11)", () => {
      // 0件または一致なしは null
      expect(
        selectBestAutoCandidate("ダンジョン飯", ["九井諒子"], []),
      ).toBeNull();
      expect(
        selectBestAutoCandidate(
          "ダンジョン飯",
          ["九井諒子"],
          [makeCandidate({ externalId: "other", title: "全く別の作品" })],
        ),
      ).toBeNull();

      // 副題除去+著者一致 より 完全一致（著者一致なし）を優先、さらに完全一致+著者一致を最優先
      const subtitleWithAuthor = makeCandidate({
        externalId: "sub-author",
        title: "ダンジョン飯 〜ガイド〜",
        authors: ["九井諒子"],
      });
      const exactNoAuthor = makeCandidate({
        externalId: "exact-no-author",
        title: "ダンジョン飯",
        authors: [],
      });
      const exactWithAuthor1 = makeCandidate({
        externalId: "exact-author-1",
        title: "ダンジョン飯",
        authors: ["九井 諒子"],
      });
      const exactWithAuthor2 = makeCandidate({
        externalId: "exact-author-2",
        title: "ダンジョン飯",
        authors: ["九井諒子"],
      });

      expect(
        selectBestAutoCandidate(
          "ダンジョン飯",
          ["九井諒子"],
          [
            subtitleWithAuthor,
            exactNoAuthor,
            exactWithAuthor1,
            exactWithAuthor2,
          ],
        )?.externalId,
      ).toBe("exact-author-1");

      // 完全一致（著者なし）vs 副題一致（著者あり）では完全一致を優先
      expect(
        selectBestAutoCandidate(
          "ダンジョン飯",
          ["九井諒子"],
          [subtitleWithAuthor, exactNoAuthor],
        )?.externalId,
      ).toBe("exact-no-author");
    });
  });

  describe("mergeAutoEnrichmentPatch", () => {
    it("3 API優先順位（NDL → AniList → Google Books）で非空フィールドを統合し series.title を含めないこと (AC-MD-11)", () => {
      const series = makeSeries({
        title: "ファイル名由来タイトル",
        titleReading: "ふぁいるめいゆらいたいとる",
        authors: ["既存著者"],
        publisher: "既存出版",
        label: "既存レーベル",
        tags: ["既存タグ"],
        synopsis: "既存あらすじ",
        publicationStatus: "ongoing",
        knownTotalVolumes: 5,
        externalIds: { ndlId: "old-ndl" },
      });

      const patch = mergeAutoEnrichmentPatch(series, {
        ndl: makeCandidate({
          provider: "ndl",
          externalId: "ndl-100",
          title: "NDL公式タイトル",
          titleReading: "えぬでぃーえるよみ",
          authors: ["NDL著者"],
          publisher: "NDL出版",
          label: "ハルタコミックス",
        }),
        anilist: makeCandidate({
          provider: "anilist",
          externalId: "ani-200",
          title: "AniListタイトル",
          authors: ["AniList著者"],
          tags: ["ファンタジー", "グルメ"],
          publicationStatus: "completed",
          knownTotalVolumes: 14,
        }),
        "google-books": makeCandidate({
          provider: "google-books",
          externalId: "gb-300",
          title: "Googleタイトル",
          authors: ["GB著者"],
          publisher: "GB出版",
          synopsis: "冒険と料理の物語。",
        }),
      });

      expect("title" in patch).toBe(false);
      expect(patch).toEqual({
        titleReading: "えぬでぃーえるよみ",
        authors: ["NDL著者"],
        publisher: "NDL出版",
        label: "ハルタコミックス",
        tags: ["ファンタジー", "グルメ"],
        synopsis: "冒険と料理の物語。",
        publicationStatus: "completed",
        knownTotalVolumes: 14,
        externalIds: {
          ndlId: "ndl-100",
          anilistId: "ani-200",
          googleBooksId: "gb-300",
        },
      });
    });

    it("上位プロバイダ欠落・空値時に下位プロバイダまたは既存 series 値を維持すること (AC-MD-11)", () => {
      const series = makeSeries({
        titleReading: "既存よみ",
        authors: ["既存著者"],
        publisher: "既存出版",
        label: "既存レーベル",
        tags: ["既存タグ"],
        synopsis: "既存あらすじ",
        publicationStatus: "ongoing",
        knownTotalVolumes: 10,
        externalIds: { ndlId: "keep-ndl" },
      });

      // NDL なし、AniList に著者のみ（tags 空・status unknown・volumes null）、Google Books に出版社なし
      const patch1 = mergeAutoEnrichmentPatch(series, {
        ndl: null,
        anilist: makeCandidate({
          provider: "anilist",
          externalId: "ani-1",
          authors: ["AniList著者"],
          tags: [],
          publicationStatus: "unknown",
          knownTotalVolumes: null,
        }),
        "google-books": makeCandidate({
          provider: "google-books",
          externalId: "gb-1",
          authors: ["GB著者"],
          publisher: null,
          synopsis: null,
        }),
      });

      expect(patch1).toEqual({
        titleReading: "既存よみ",
        authors: ["AniList著者"],
        publisher: "既存出版",
        label: "既存レーベル",
        tags: ["既存タグ"],
        synopsis: "既存あらすじ",
        publicationStatus: "ongoing",
        knownTotalVolumes: 10,
        externalIds: {
          ndlId: "keep-ndl",
          anilistId: "ani-1",
          googleBooksId: "gb-1",
        },
      });

      // NDL/AniList とも著者なし、Google Books に著者と出版社あり
      const patch2 = mergeAutoEnrichmentPatch(series, {
        ndl: makeCandidate({
          provider: "ndl",
          externalId: "ndl-2",
          titleReading: "  ",
          authors: [],
          publisher: "  ",
          label: " ",
        }),
        "google-books": makeCandidate({
          provider: "google-books",
          externalId: "gb-2",
          authors: ["GB著者"],
          publisher: "GB出版",
          synopsis: "  新あらすじ  ",
        }),
      });

      expect(patch2).toEqual({
        titleReading: "既存よみ",
        authors: ["GB著者"],
        publisher: "GB出版",
        label: "既存レーベル",
        tags: ["既存タグ"],
        synopsis: "新あらすじ",
        publicationStatus: "ongoing",
        knownTotalVolumes: 10,
        externalIds: {
          ndlId: "ndl-2",
          googleBooksId: "gb-2",
        },
      });

      // 全プロバイダが空候補時は既存値をそのまま維持
      const patch3 = mergeAutoEnrichmentPatch(series, {});
      expect(patch3).toEqual({
        titleReading: "既存よみ",
        authors: ["既存著者"],
        publisher: "既存出版",
        label: "既存レーベル",
        tags: ["既存タグ"],
        synopsis: "既存あらすじ",
        publicationStatus: "ongoing",
        knownTotalVolumes: 10,
        externalIds: { ndlId: "keep-ndl" },
      });
    });
  });

  describe("searchMergedMetadataCandidates", () => {
    it("3 APIを並列検索し正規化タイトルキーで統合候補へ集約し、統合数降順・出現順で返すこと (AC-MD-11)", async () => {
      const ndlClient = makeClient("ndl", async () => [
        makeCandidate({
          provider: "ndl",
          externalId: "ndl-1",
          title: "  ダンジョン飯  ",
          titleReading: "だんじょんめし",
          authors: ["九井諒子"],
          publisher: "KADOKAWA",
          label: "ハルタコミックス",
        }),
        makeCandidate({
          provider: "ndl",
          externalId: "ndl-2",
          title: "ダンジョン飯 冒険者バイブル",
          titleReading: "だんじょんめし ぼうけんしゃばいぶる",
          authors: ["九井諒子"],
          publisher: "KADOKAWA",
        }),
        // 同一グループキーの重複候補は先頭優先で無視される
        makeCandidate({
          provider: "ndl",
          externalId: "ndl-dup",
          title: "ダンジョン飯",
          titleReading: "だぶり",
          authors: ["別名"],
        }),
        // 空白のみタイトルはスキップ
        makeCandidate({
          provider: "ndl",
          externalId: "ndl-empty",
          title: "   ",
        }),
      ]);

      const anilistClient = makeClient("anilist", async () => [
        makeCandidate({
          provider: "anilist",
          externalId: "ani-only",
          title: "九井諒子作品集",
          authors: ["九井諒子"],
          tags: ["ファンタジー"],
          publicationStatus: "completed",
          knownTotalVolumes: 1,
        }),
        makeCandidate({
          provider: "anilist",
          externalId: "ani-1",
          title: "ダンジョン飯",
          authors: ["Ryoko Kui"],
          tags: ["ファンタジー", "グルメ"],
          publicationStatus: "completed",
          knownTotalVolumes: 14,
        }),
      ]);

      const googleBooksClient = makeClient("google-books", async () => [
        makeCandidate({
          provider: "google-books",
          externalId: "gb-1",
          title: "ダンジョン飯",
          authors: ["九井 諒子"],
          publisher: "角川",
          synopsis: "迷宮でモンスターを食べる。",
        }),
      ]);

      const result = await searchMergedMetadataCandidates({
        query: { title: "ダンジョン飯", authors: ["九井諒子"] },
        ndlClient,
        anilistClient,
        googleBooksClient,
      });

      expect(result.providerErrors).toEqual([]);
      expect(result.candidates).toEqual([
        {
          groupKey: "ダンジョン飯",
          sources: ["ndl", "anilist", "google-books"],
          title: "ダンジョン飯",
          titleReading: "だんじょんめし",
          authors: ["九井諒子"],
          publisher: "KADOKAWA",
          label: "ハルタコミックス",
          tags: ["ファンタジー", "グルメ"],
          synopsis: "迷宮でモンスターを食べる。",
          publicationStatus: "completed",
          knownTotalVolumes: 14,
          externalIds: {
            ndlId: "ndl-1",
            anilistId: "ani-1",
            googleBooksId: "gb-1",
          },
        },
        {
          groupKey: "ダンジョン飯 冒険者バイブル",
          sources: ["ndl"],
          title: "ダンジョン飯 冒険者バイブル",
          titleReading: "だんじょんめし ぼうけんしゃばいぶる",
          authors: ["九井諒子"],
          publisher: "KADOKAWA",
          label: null,
          tags: [],
          synopsis: null,
          publicationStatus: "unknown",
          knownTotalVolumes: null,
          externalIds: {
            ndlId: "ndl-2",
          },
        },
        {
          groupKey: "九井諒子作品集",
          sources: ["anilist"],
          title: "九井諒子作品集",
          titleReading: null,
          authors: ["九井諒子"],
          publisher: null,
          label: null,
          tags: ["ファンタジー"],
          synopsis: null,
          publicationStatus: "completed",
          knownTotalVolumes: 1,
          externalIds: {
            anilistId: "ani-only",
          },
        },
      ]);
    });

    it("一部プロバイダ失敗時は成功候補を返しつつ providerErrors を通知すること (AC-MD-11)", async () => {
      const ndlClient = makeClient("ndl", async () => [
        makeCandidate({
          provider: "ndl",
          externalId: "ndl-1",
          title: "葬送のフリーレン",
          titleReading: "そうそうのふりーれん",
        }),
      ]);
      const anilistClient = makeClient("anilist", async () => {
        throw new Error("unexpected network error");
      });
      const googleBooksClient = makeClient("google-books", async () => {
        throw new MetadataHttpError("RATE_LIMITED", "共有枠429", {
          httpStatus: 429,
          isRetryable: false,
        });
      });

      const result = await searchMergedMetadataCandidates({
        query: { title: "葬送のフリーレン" },
        ndlClient,
        anilistClient,
        googleBooksClient,
      });

      expect(result.candidates).toHaveLength(1);
      expect(result.candidates[0]?.sources).toEqual(["ndl"]);
      expect(result.providerErrors).toEqual([
        {
          provider: "anilist",
          code: "NETWORK_ERROR",
          message: "unexpected network error",
          isRetryable: true,
        },
        {
          provider: "google-books",
          code: "RATE_LIMITED",
          message: "共有枠429",
          isRetryable: false,
        },
      ]);

      // 非 Error オブジェクト拒否も文字列化すること
      const nonErrorClient = makeClient("anilist", async () => {
        throw "raw-failure";
      });
      const result2 = await searchMergedMetadataCandidates({
        query: { title: "葬送のフリーレン" },
        ndlClient,
        anilistClient: nonErrorClient,
        googleBooksClient: makeClient("google-books", async () => [
          makeCandidate({
            provider: "google-books",
            externalId: "gb-only",
            title: "葬送のフリーレン（GB版）",
            authors: ["山田鐘人"],
            publisher: "小学館",
            synopsis: "概要",
          }),
        ]),
      });
      expect(result2.providerErrors).toEqual([
        {
          provider: "anilist",
          code: "NETWORK_ERROR",
          message: "raw-failure",
          isRetryable: true,
        },
      ]);
      expect(result2.candidates[1]?.sources).toEqual(["google-books"]);
    });

    it("ABORTED または AbortSignal キャンセル時は例外を即時再送出し、空クエリ時は通信せず空結果を返すこと (AC-MD-11)", async () => {
      const controller = new AbortController();
      const ndlClient = makeClient("ndl", async () => []);
      const anilistClient = makeClient("anilist", async () => {
        throw new MetadataHttpError("ABORTED", "aborted");
      });
      const googleBooksClient = makeClient("google-books", async () => []);

      await expect(
        searchMergedMetadataCandidates({
          query: { title: "葬送のフリーレン" },
          ndlClient,
          anilistClient,
          googleBooksClient,
          signal: controller.signal,
        }),
      ).rejects.toMatchObject({ code: "ABORTED" });

      // AbortError (DOMException) の再送出
      const domAbortClient = makeClient("ndl", async () => {
        throw new DOMException("Aborted", "AbortError");
      });
      await expect(
        searchMergedMetadataCandidates({
          query: { title: "葬送のフリーレン" },
          ndlClient: domAbortClient,
          anilistClient: makeClient("anilist", async () => []),
          googleBooksClient,
        }),
      ).rejects.toThrow();

      // 既に中断済み signal
      controller.abort();
      await expect(
        searchMergedMetadataCandidates({
          query: { title: "葬送のフリーレン" },
          ndlClient,
          anilistClient: makeClient("anilist", async () => []),
          googleBooksClient,
          signal: controller.signal,
        }),
      ).rejects.toThrow();

      // 空クエリ時は通信せず空結果
      const emptyNdl = makeClient("ndl", async () => []);
      const emptyResult = await searchMergedMetadataCandidates({
        query: { title: "   " },
        ndlClient: emptyNdl,
        anilistClient: makeClient("anilist", async () => []),
        googleBooksClient,
      });
      expect(emptyResult).toEqual({ candidates: [], providerErrors: [] });
      expect(emptyNdl.search).not.toHaveBeenCalled();
    });

    it("resolveSubtitleFallbackTitle が副題除去後の有効タイトルのみ返し、ASCII 1 文字縮退を抑止して日本語 1 文字を許容すること (AC-MD-11)", () => {
      expect(resolveSubtitleFallbackTitle("キングダム -KINGDOM-")).toBe(
        "キングダム",
      );
      expect(resolveSubtitleFallbackTitle("進撃の巨人：Before the Fall")).toBe(
        "進撃の巨人",
      );
      expect(resolveSubtitleFallbackTitle("ダンジョン飯")).toBeNull();
      expect(
        resolveSubtitleFallbackTitle("Re:ゼロから始める異世界生活"),
      ).toBeNull();
      expect(resolveSubtitleFallbackTitle("   ")).toBeNull();
      expect(resolveSubtitleFallbackTitle("（仮）")).toBeNull();
      // ASCII 1 文字縮退は抑止
      expect(resolveSubtitleFallbackTitle("X-MEN")).toBeNull();
      expect(resolveSubtitleFallbackTitle("G-Unit")).toBeNull();
      expect(resolveSubtitleFallbackTitle("3-gatsu no Lion")).toBeNull();
      // 日本語 1 文字タイトルは許容
      expect(resolveSubtitleFallbackTitle("咲 -SAKI-")).toBe("咲");
      expect(resolveSubtitleFallbackTitle("龍 -RON-")).toBe("龍");
    });

    it("初回 3 API 検索が 0 件かつ副題フォールバック可能な場合、初回 fulfilled プロバイダのみで 1 回再検索し初回エラーを維持・新規エラーを追記すること (AC-MD-11)", async () => {
      const ndlClient = makeClient("ndl", async (query) => {
        if (query.title === "キングダム") {
          return [
            makeCandidate({
              provider: "ndl",
              externalId: "ndl-kingdom",
              title: "キングダム",
              titleReading: "きんぐだむ",
              authors: ["原泰久"],
              publisher: "集英社",
            }),
          ];
        }
        return [];
      });
      const anilistClient = makeClient("anilist", async (query) => {
        if (query.title === "キングダム") {
          throw new MetadataHttpError("TIMEOUT", "fallback timeout");
        }
        return [];
      });
      const googleBooksClient = makeClient("google-books", async () => {
        throw new MetadataHttpError("RATE_LIMITED", "initial 429", {
          httpStatus: 429,
          isRetryable: false,
        });
      });

      const result = await searchMergedMetadataCandidates({
        query: { title: "キングダム -KINGDOM-", authors: ["原泰久"] },
        ndlClient,
        anilistClient,
        googleBooksClient,
      });

      expect(ndlClient.search).toHaveBeenCalledTimes(2);
      expect(ndlClient.search).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({
          title: "キングダム -KINGDOM-",
          bypassCooldown: true,
        }),
      );
      expect(ndlClient.search).toHaveBeenNthCalledWith(
        2,
        expect.objectContaining({
          title: "キングダム",
          bypassCooldown: true,
        }),
      );
      expect(anilistClient.search).toHaveBeenCalledTimes(2);
      expect(anilistClient.search).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({ bypassCooldown: true }),
      );
      // 初回で rejected だった Google Books には再検索しない
      expect(googleBooksClient.search).toHaveBeenCalledTimes(1);
      expect(googleBooksClient.search).toHaveBeenNthCalledWith(
        1,
        expect.objectContaining({ bypassCooldown: true }),
      );

      expect(result.candidates).toHaveLength(1);
      expect(result.candidates[0]).toMatchObject({
        title: "キングダム",
        sources: ["ndl"],
        externalIds: { ndlId: "ndl-kingdom" },
      });
      expect(result.providerErrors).toEqual([
        {
          provider: "google-books",
          code: "RATE_LIMITED",
          message: "initial 429",
          isRetryable: false,
        },
        {
          provider: "anilist",
          code: "TIMEOUT",
          message: "fallback timeout",
          isRetryable: true,
        },
      ]);
    });

    it("手動検索の副題フォールバックで ABORTED が発生した場合は即時再送出し、ASCII 1 文字縮退や全プロバイダ失敗時は再検索しないこと (AC-MD-11)", async () => {
      // 1. 再検索時の ABORTED は即時再送出
      const abortOnFallbackNdl = makeClient("ndl", async (query) => {
        if (query.title === "キングダム") {
          throw new MetadataHttpError("ABORTED", "aborted during fallback");
        }
        return [];
      });
      await expect(
        searchMergedMetadataCandidates({
          query: { title: "キングダム -KINGDOM-" },
          ndlClient: abortOnFallbackNdl,
          anilistClient: makeClient("anilist", async () => []),
          googleBooksClient: makeClient("google-books", async () => []),
        }),
      ).rejects.toMatchObject({ code: "ABORTED" });

      // 2. ASCII 1 文字縮退（X-MEN）は再検索しない
      const xmenNdl = makeClient("ndl", async () => []);
      const xmenRes = await searchMergedMetadataCandidates({
        query: { title: "X-MEN" },
        ndlClient: xmenNdl,
        anilistClient: makeClient("anilist", async () => []),
        googleBooksClient: makeClient("google-books", async () => []),
      });
      expect(xmenRes.candidates).toEqual([]);
      expect(xmenNdl.search).toHaveBeenCalledTimes(1);

      // 3. 初回全プロバイダ失敗時は再検索対象 0 件のため再検索しない
      const allFailNdl = makeClient("ndl", async () => {
        throw new MetadataHttpError("TIMEOUT", "t1");
      });
      const allFailAni = makeClient("anilist", async () => {
        throw new MetadataHttpError("TIMEOUT", "t2");
      });
      const allFailGb = makeClient("google-books", async () => {
        throw new MetadataHttpError("TIMEOUT", "t3");
      });
      const allFailRes = await searchMergedMetadataCandidates({
        query: { title: "キングダム -KINGDOM-" },
        ndlClient: allFailNdl,
        anilistClient: allFailAni,
        googleBooksClient: allFailGb,
      });
      expect(allFailRes.candidates).toEqual([]);
      expect(allFailRes.providerErrors).toHaveLength(3);
      expect(allFailNdl.search).toHaveBeenCalledTimes(1);
      expect(allFailAni.search).toHaveBeenCalledTimes(1);
      expect(allFailGb.search).toHaveBeenCalledTimes(1);
    });

    it("非 MetadataHttpError 例外（Error / 文字列）のエラーメッセージからも URL クエリと機密トークンをサニタイズして providerErrors へ格納する (AC-MD-06, AC-MD-11)", async () => {
      const result = await searchMergedMetadataCandidates({
        query: { title: "秘密作品(完全版)" },
        ndlClient: makeClient("ndl", async () => {
          throw new Error(
            "fetch failed (https://ndlsearch.ndl.go.jp/api/opensearch?title=秘密作品(完全版)&creator=秘密著者) Bearer ya29.secret_tok",
          );
        }),
        anilistClient: makeClient("anilist", async () => []),
        googleBooksClient: makeClient("google-books", async () => {
          throw "raw failure https://www.googleapis.com/books/v1/volumes?q=intitle:秘密作品,著者A&key=AIzaRawKey123;";
        }),
      });

      expect(result.candidates).toEqual([]);
      expect(result.providerErrors).toEqual([
        {
          provider: "ndl",
          code: "NETWORK_ERROR",
          message:
            "fetch failed (https://ndlsearch.ndl.go.jp/api/opensearch) Bearer [REDACTED]",
          isRetryable: true,
        },
        {
          provider: "google-books",
          code: "NETWORK_ERROR",
          message: "raw failure https://www.googleapis.com/books/v1/volumes;",
          isRetryable: true,
        },
      ]);
      for (const err of result.providerErrors) {
        expect(err.message).not.toContain("秘密作品");
        expect(err.message).not.toContain("秘密著者");
        expect(err.message).not.toContain("AIzaRawKey123");
        expect(err.message).not.toContain("ya29.secret_tok");
      }
    });
  });
});
