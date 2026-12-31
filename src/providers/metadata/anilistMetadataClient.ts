import { MetadataHttpError } from "../../bridges/http/metadataHttpErrors";
import { diagnosticLogger } from "../../diagnostics/diagnosticLogger";
import type { DiagnosticLogger } from "../../diagnostics/types";
import type { PublicationStatus } from "../../storage/types";
import {
  clampMetadataMaxResults,
  type MetadataRequestController,
} from "./metadataRequestController";
import type {
  MetadataCandidate,
  MetadataProviderClient,
  MetadataSearchQuery,
} from "./types";

const ANILIST_GRAPHQL_ENDPOINT = "https://graphql.anilist.co";
const AUTHOR_ROLE_PATTERN = /story|art|original\s*creator/i;

const ANILIST_MANGA_SEARCH_QUERY = `
query ($search: String, $perPage: Int) {
  Page(page: 1, perPage: $perPage) {
    media(search: $search, type: MANGA, sort: SEARCH_MATCH) {
      id
      title {
        native
        romaji
        english
      }
      status
      volumes
      genres
      tags {
        name
        rank
        isMediaSpoiler
      }
      staff(perPage: 10) {
        edges {
          role
          node {
            name {
              native
              full
            }
          }
        }
      }
    }
  }
}`.trim();

const ANILIST_TAG_JA_DICTIONARY: Readonly<Record<string, string>> = {
  Action: "アクション",
  Adventure: "冒険",
  Comedy: "コメディ",
  Drama: "ドラマ",
  Ecchi: "お色気",
  Fantasy: "ファンタジー",
  Horror: "ホラー",
  "Mahou Shoujo": "魔法少女",
  Mecha: "メカ",
  Music: "音楽",
  Mystery: "ミステリー",
  Psychological: "心理",
  Romance: "恋愛",
  "Sci-Fi": "SF",
  "Slice of Life": "日常",
  Sports: "スポーツ",
  Supernatural: "超常現象",
  Thriller: "サスペンス",
  Shounen: "少年",
  Seinen: "青年",
  Shoujo: "少女",
  Josei: "女性",
  Isekai: "異世界",
  School: "学園",
  Historical: "歴史",
  "Martial Arts": "格闘",
  "Super Power": "異能",
  Demons: "悪魔",
  Magic: "魔法",
  Military: "ミリタリー",
  Detective: "探偵",
  Survival: "サバイバル",
  "Time Manipulation": "タイムリープ",
  Iyashikei: "癒やし系",
  Tragedy: "悲劇",
  Parody: "パロディ",
};

export interface AnilistMetadataClientOptions {
  readonly requestController: MetadataRequestController;
  readonly logger?: DiagnosticLogger;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function readTrimmedString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function normalizePublicationStatus(status: unknown): PublicationStatus {
  if (status === "RELEASING" || status === "HIATUS") {
    return "ongoing";
  }
  if (status === "FINISHED" || status === "CANCELLED") {
    return "completed";
  }
  return "unknown";
}

function extractAuthors(edges: unknown): string[] {
  if (!Array.isArray(edges) || edges.length === 0) {
    return [];
  }

  const validEdges = edges.filter(isPlainObject);
  const primaryEdges = validEdges.filter(
    (edge) =>
      typeof edge.role === "string" && AUTHOR_ROLE_PATTERN.test(edge.role),
  );
  const targetEdges = primaryEdges.length > 0 ? primaryEdges : validEdges;
  const authors: string[] = [];

  for (const edge of targetEdges) {
    const node = isPlainObject(edge.node) ? edge.node : null;
    const name = node !== null && isPlainObject(node.name) ? node.name : null;
    const trimmed =
      name === null
        ? ""
        : readTrimmedString(name.native) || readTrimmedString(name.full);
    if (trimmed.length > 0 && !authors.includes(trimmed)) {
      authors.push(trimmed);
    }
  }

  return authors;
}

function extractTags(media: Record<string, unknown>): string[] {
  const tags: string[] = [];
  const pushTag = (raw: unknown) => {
    const trimmed = readTrimmedString(raw);
    if (trimmed.length === 0) {
      return;
    }
    const localized = ANILIST_TAG_JA_DICTIONARY[trimmed] ?? trimmed;
    if (!tags.includes(localized)) {
      tags.push(localized);
    }
  };

  if (Array.isArray(media.genres)) {
    for (const genre of media.genres) {
      pushTag(genre);
    }
  }

  if (Array.isArray(media.tags)) {
    for (const tag of media.tags) {
      if (
        isPlainObject(tag) &&
        tag.isMediaSpoiler !== true &&
        typeof tag.rank === "number" &&
        tag.rank >= 60
      ) {
        pushTag(tag.name);
      }
    }
  }

  return tags;
}

function classifyGraphqlErrors(errors: readonly unknown[]): MetadataHttpError {
  const statuses = errors
    .map((err) => (isPlainObject(err) ? err.status : undefined))
    .filter((status): status is number => typeof status === "number");

  if (statuses.includes(429)) {
    return new MetadataHttpError(
      "RATE_LIMITED",
      "AniList GraphQL レート制限エラー (429)",
      {
        httpStatus: 429,
        url: ANILIST_GRAPHQL_ENDPOINT,
        isRetryable: true,
      },
    );
  }

  const serverStatuses = statuses.filter((status) => status >= 500);
  if (serverStatuses.length > 0) {
    const maxStatus = Math.max(...serverStatuses);
    return new MetadataHttpError(
      "SERVER_ERROR",
      `AniList GraphQL サーバーエラー (${maxStatus})`,
      {
        httpStatus: maxStatus,
        url: ANILIST_GRAPHQL_ENDPOINT,
        isRetryable: true,
      },
    );
  }

  const firstStatus = statuses[0] ?? 400;
  return new MetadataHttpError(
    "CLIENT_ERROR",
    `AniList GraphQL クライアントエラー (${firstStatus})`,
    {
      httpStatus: firstStatus,
      url: ANILIST_GRAPHQL_ENDPOINT,
      isRetryable: false,
    },
  );
}

export class AnilistMetadataClient implements MetadataProviderClient {
  readonly providerId = "anilist" as const;
  private readonly requestController: MetadataRequestController;
  private readonly logger: DiagnosticLogger;

  constructor(options: AnilistMetadataClientOptions) {
    this.requestController = options.requestController;
    this.logger = options.logger ?? diagnosticLogger;
  }

  async search(
    query: MetadataSearchQuery,
  ): Promise<readonly MetadataCandidate[]> {
    const trimmedTitle = query.title.trim();
    if (trimmedTitle.length === 0) {
      return [];
    }

    const perPage = clampMetadataMaxResults(query.maxResults);

    let response;
    try {
      response = await this.requestController.request(
        "anilist",
        {
          url: ANILIST_GRAPHQL_ENDPOINT,
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Accept: "application/json",
          },
          body: JSON.stringify({
            query: ANILIST_MANGA_SEARCH_QUERY,
            variables: { search: trimmedTitle, perPage },
          }),
        },
        {
          signal: query.signal,
          bypassCooldown: query.bypassCooldown,
        },
      );
    } catch (error) {
      if (error instanceof MetadataHttpError && error.httpStatus === 404) {
        return [];
      }
      throw error;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(response.bodyText);
    } catch {
      this.logger.warn(
        "metadata-anilist",
        "AniList 応答 JSON のパースに失敗しました",
      );
      throw new MetadataHttpError(
        "SERVER_ERROR",
        "AniList 応答 JSON のパースに失敗しました",
        {
          httpStatus: response.status,
          url: ANILIST_GRAPHQL_ENDPOINT,
          isRetryable: false,
        },
      );
    }

    if (!isPlainObject(parsed)) {
      this.logger.warn(
        "metadata-anilist",
        "AniList 応答 JSON がオブジェクトではありません",
      );
      throw new MetadataHttpError(
        "SERVER_ERROR",
        "AniList 応答 JSON がオブジェクトではありません",
        {
          httpStatus: response.status,
          url: ANILIST_GRAPHQL_ENDPOINT,
          isRetryable: false,
        },
      );
    }

    const dataObj = isPlainObject(parsed.data) ? parsed.data : null;
    const pageObj =
      dataObj !== null && isPlainObject(dataObj.Page) ? dataObj.Page : null;
    const mediaList = pageObj !== null ? pageObj.media : undefined;

    if (
      Array.isArray(parsed.errors) &&
      parsed.errors.length > 0 &&
      !Array.isArray(mediaList)
    ) {
      const gqlError = classifyGraphqlErrors(parsed.errors);
      this.logger.warn(
        "metadata-anilist",
        `AniList GraphQL エラー (${gqlError.code} / ${gqlError.httpStatus})`,
      );
      throw gqlError;
    }

    if (!Array.isArray(mediaList)) {
      return [];
    }

    const candidates: MetadataCandidate[] = [];
    for (const media of mediaList) {
      if (!isPlainObject(media)) {
        continue;
      }
      if (typeof media.id !== "number" || !Number.isFinite(media.id)) {
        continue;
      }
      const titleObj = isPlainObject(media.title) ? media.title : null;
      const rawTitle =
        titleObj === null
          ? ""
          : readTrimmedString(titleObj.native) ||
            readTrimmedString(titleObj.romaji) ||
            readTrimmedString(titleObj.english);
      if (rawTitle.length === 0) {
        continue;
      }

      const staffObj = isPlainObject(media.staff) ? media.staff : null;

      candidates.push({
        provider: "anilist",
        externalId: String(media.id),
        title: rawTitle,
        titleReading: null,
        authors: extractAuthors(staffObj?.edges),
        publisher: null,
        label: null,
        tags: extractTags(media),
        synopsis: null,
        publicationStatus: normalizePublicationStatus(media.status),
        knownTotalVolumes:
          typeof media.volumes === "number" &&
          Number.isSafeInteger(media.volumes) &&
          media.volumes > 0
            ? media.volumes
            : null,
        isbn: null,
      });
    }

    return candidates;
  }
}
