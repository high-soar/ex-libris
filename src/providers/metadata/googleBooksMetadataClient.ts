import {
  MetadataHttpError,
  sanitizeMetadataUrl,
} from "../../bridges/http/metadataHttpErrors";
import { diagnosticLogger } from "../../diagnostics/diagnosticLogger";
import type { DiagnosticLogger } from "../../diagnostics/types";
import {
  clampMetadataMaxResults,
  GOOGLE_BOOKS_KEYLESS_MIN_INTERVAL_MS,
  type MetadataRequestController,
} from "./metadataRequestController";
import type {
  MetadataCandidate,
  MetadataProviderClient,
  MetadataSearchQuery,
} from "./types";
import { stripHtmlToPlainText } from "./xmlParser";

const GOOGLE_BOOKS_ENDPOINT = "https://www.googleapis.com/books/v1/volumes";
const ISBN_CLEAN_PATTERN = /[-\s]/g;

export interface GoogleBooksMetadataClientOptions {
  readonly requestController: MetadataRequestController;
  readonly getApiKey?: () => Promise<string | null> | string | null;
  readonly logger?: DiagnosticLogger;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function extractIsbn(identifiers: unknown): string | null {
  if (!Array.isArray(identifiers)) {
    return null;
  }
  const validEntries = identifiers.filter(
    (entry): entry is Record<string, unknown> =>
      isPlainObject(entry) && typeof entry.identifier === "string",
  );
  const isbn13 = validEntries.find((id) => id.type === "ISBN_13")
    ?.identifier as string | undefined;
  const isbn10 = validEntries.find((id) => id.type === "ISBN_10")
    ?.identifier as string | undefined;
  const selected = isbn13 ?? isbn10;
  if (!selected) {
    return null;
  }
  const cleaned = selected.replace(ISBN_CLEAN_PATTERN, "").trim();
  return cleaned.length > 0 ? cleaned : null;
}

function normalizeAuthors(authors: unknown): string[] {
  if (!Array.isArray(authors)) {
    return [];
  }
  const result: string[] = [];
  for (const author of authors) {
    if (typeof author !== "string") {
      continue;
    }
    const trimmed = author.trim();
    if (trimmed.length > 0 && !result.includes(trimmed)) {
      result.push(trimmed);
    }
  }
  return result;
}

export class GoogleBooksMetadataClient implements MetadataProviderClient {
  readonly providerId = "google-books" as const;
  private readonly requestController: MetadataRequestController;
  private readonly getApiKey?: () => Promise<string | null> | string | null;
  private readonly logger: DiagnosticLogger;
  private lastSeenApiKey: string | null | undefined = undefined;

  constructor(options: GoogleBooksMetadataClientOptions) {
    this.requestController = options.requestController;
    this.getApiKey = options.getApiKey;
    this.logger = options.logger ?? diagnosticLogger;
  }

  async search(
    query: MetadataSearchQuery,
  ): Promise<readonly MetadataCandidate[]> {
    const trimmedTitle = query.title.trim();
    if (trimmedTitle.length === 0) {
      return [];
    }

    const firstAuthor = query.authors?.[0]?.trim() ?? "";
    const q =
      firstAuthor.length > 0
        ? `intitle:${trimmedTitle} inauthor:${firstAuthor}`
        : `intitle:${trimmedTitle}`;

    const maxResults = clampMetadataMaxResults(query.maxResults);
    const params = new URLSearchParams({
      q,
      langRestrict: "ja",
      printType: "books",
      maxResults: String(maxResults),
    });

    const rawApiKey = this.getApiKey ? await this.getApiKey() : null;
    const apiKey = rawApiKey?.trim() ?? "";
    const hasApiKey = apiKey.length > 0;
    const normalizedKey = hasApiKey ? apiKey : null;
    if (
      this.lastSeenApiKey !== undefined &&
      this.lastSeenApiKey !== normalizedKey
    ) {
      this.requestController.clearCooldown("google-books");
    }
    this.lastSeenApiKey = normalizedKey;

    if (hasApiKey) {
      params.set("key", apiKey);
    }

    const url = `${GOOGLE_BOOKS_ENDPOINT}?${params.toString()}`;

    let response;
    try {
      response = await this.requestController.request(
        "google-books",
        {
          url,
          method: "GET",
        },
        {
          signal: query.signal,
          bypassCooldown: query.bypassCooldown,
          ...(hasApiKey
            ? {}
            : {
                minIntervalMs: GOOGLE_BOOKS_KEYLESS_MIN_INTERVAL_MS,
                cooldownPolicy: "keyless-quota" as const,
                shouldRetry: (error: MetadataHttpError) =>
                  error.httpStatus !== 429 && error.httpStatus !== 403,
              }),
        },
      );
    } catch (error) {
      if (
        !hasApiKey &&
        error instanceof MetadataHttpError &&
        (error.httpStatus === 429 || error.httpStatus === 403)
      ) {
        throw new MetadataHttpError(
          "RATE_LIMITED",
          `Google Books 共有クォータ制限 (HTTP ${error.httpStatus})`,
          {
            httpStatus: error.httpStatus,
            url: error.url,
            retryAfterMs: error.retryAfterMs,
            isRetryable: false,
            cause: error,
          },
        );
      }
      throw error;
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(response.bodyText);
    } catch {
      this.logger.warn(
        "metadata-google-books",
        `Google Books 応答 JSON のパースに失敗しました: ${sanitizeMetadataUrl(url)}`,
      );
      throw new MetadataHttpError(
        "SERVER_ERROR",
        "Google Books 応答 JSON のパースに失敗しました",
        {
          httpStatus: response.status,
          url,
          isRetryable: false,
        },
      );
    }

    if (!isPlainObject(parsed)) {
      this.logger.warn(
        "metadata-google-books",
        `Google Books 応答 JSON がオブジェクトではありません: ${sanitizeMetadataUrl(url)}`,
      );
      throw new MetadataHttpError(
        "SERVER_ERROR",
        "Google Books 応答 JSON がオブジェクトではありません",
        {
          httpStatus: response.status,
          url,
          isRetryable: false,
        },
      );
    }

    if (!Array.isArray(parsed.items)) {
      return [];
    }

    const candidates: MetadataCandidate[] = [];
    for (const item of parsed.items) {
      if (!isPlainObject(item)) {
        continue;
      }
      const externalId = typeof item.id === "string" ? item.id.trim() : "";
      const volumeInfo = isPlainObject(item.volumeInfo)
        ? item.volumeInfo
        : null;
      if (volumeInfo === null) {
        continue;
      }
      const title =
        typeof volumeInfo.title === "string" ? volumeInfo.title.trim() : "";
      if (externalId.length === 0 || title.length === 0) {
        continue;
      }

      const publisher =
        typeof volumeInfo.publisher === "string"
          ? volumeInfo.publisher.trim() || null
          : null;
      const description =
        typeof volumeInfo.description === "string"
          ? volumeInfo.description
          : undefined;

      candidates.push({
        provider: "google-books",
        externalId,
        title,
        titleReading: null,
        authors: normalizeAuthors(volumeInfo.authors),
        publisher,
        label: null,
        tags: [],
        synopsis: stripHtmlToPlainText(description),
        publicationStatus: "unknown",
        knownTotalVolumes: null,
        isbn: extractIsbn(volumeInfo.industryIdentifiers),
      });
    }

    return candidates;
  }
}
