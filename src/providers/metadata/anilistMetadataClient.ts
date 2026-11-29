import { MetadataHttpError } from "../../bridges/http/metadataHttpErrors";
import { diagnosticLogger } from "../../diagnostics/diagnosticLogger";
import type { DiagnosticLogger } from "../../diagnostics/types";
import type { PublicationStatus } from "../../storage/types";
import type { MetadataRequestController } from "./metadataRequestController";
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

interface AnilistGraphqlError {
  readonly message?: string;
  readonly status?: number;
}

interface AnilistTag {
  readonly name?: string;
  readonly rank?: number;
  readonly isMediaSpoiler?: boolean;
}

interface AnilistStaffEdge {
  readonly role?: string;
  readonly node?: {
    readonly name?: {
      readonly native?: string | null;
      readonly full?: string | null;
    } | null;
  } | null;
}

interface AnilistMedia {
  readonly id?: number;
  readonly title?: {
    readonly native?: string | null;
    readonly romaji?: string | null;
    readonly english?: string | null;
  } | null;
  readonly status?: string | null;
  readonly volumes?: number | null;
  readonly genres?: readonly string[] | null;
  readonly tags?: readonly AnilistTag[] | null;
  readonly staff?: {
    readonly edges?: readonly AnilistStaffEdge[] | null;
  } | null;
}

interface AnilistResponsePayload {
  readonly data?: {
    readonly Page?: {
      readonly media?: readonly AnilistMedia[] | null;
    } | null;
  } | null;
  readonly errors?: readonly AnilistGraphqlError[] | null;
}

function clampMaxResults(maxResults?: number): number {
  return Math.min(20, Math.max(1, Math.trunc(maxResults ?? 5)));
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizePublicationStatus(
  status: string | null | undefined,
): PublicationStatus {
  if (status === "RELEASING" || status === "HIATUS") {
    return "ongoing";
  }
  if (status === "FINISHED" || status === "CANCELLED") {
    return "completed";
  }
  return "unknown";
}

function extractAuthors(
  edges: readonly AnilistStaffEdge[] | null | undefined,
): string[] {
  if (!Array.isArray(edges) || edges.length === 0) {
    return [];
  }

  const primaryEdges = edges.filter(
    (edge) =>
      typeof edge.role === "string" && AUTHOR_ROLE_PATTERN.test(edge.role),
  );
  const targetEdges = primaryEdges.length > 0 ? primaryEdges : edges;
  const authors: string[] = [];

  for (const edge of targetEdges) {
    const rawName = edge.node?.name?.native || edge.node?.name?.full || "";
    const trimmed = rawName.trim();
    if (trimmed.length > 0 && !authors.includes(trimmed)) {
      authors.push(trimmed);
    }
  }

  return authors;
}

function extractTags(media: AnilistMedia): string[] {
  const tags: string[] = [];
  const pushTag = (raw: string | undefined) => {
    const trimmed = raw?.trim() ?? "";
    if (trimmed.length === 0) {
      return;
    }
    const localized = ANILIST_TAG_JA_DICTIONARY[trimmed] ?? trimmed;
    if (!tags.includes(localized)) {
      tags.push(localized);
    }
  };

  for (const genre of media.genres ?? []) {
    pushTag(genre);
  }

  for (const tag of media.tags ?? []) {
    if (
      tag.isMediaSpoiler !== true &&
      typeof tag.rank === "number" &&
      tag.rank >= 60
    ) {
      pushTag(tag.name);
    }
  }

  return tags;
}

function classifyGraphqlErrors(
  errors: readonly AnilistGraphqlError[],
): MetadataHttpError {
  const statuses = errors
    .map((err) => err.status)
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

    const perPage = clampMaxResults(query.maxResults);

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
        { signal: query.signal },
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

    const payload = parsed as AnilistResponsePayload;
    const mediaList = payload.data?.Page?.media;

    if (
      Array.isArray(payload.errors) &&
      payload.errors.length > 0 &&
      !Array.isArray(mediaList)
    ) {
      const gqlError = classifyGraphqlErrors(payload.errors);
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
      const rawTitle =
        media.title?.native?.trim() ||
        media.title?.romaji?.trim() ||
        media.title?.english?.trim() ||
        "";
      if (rawTitle.length === 0) {
        continue;
      }

      candidates.push({
        provider: "anilist",
        externalId: String(media.id),
        title: rawTitle,
        titleReading: null,
        authors: extractAuthors(media.staff?.edges),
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
