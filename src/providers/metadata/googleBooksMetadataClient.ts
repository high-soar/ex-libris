import { MetadataHttpError } from "../../bridges/http/metadataHttpErrors";
import {
  diagnosticLogger,
  redactSensitiveText,
} from "../../diagnostics/diagnosticLogger";
import type { DiagnosticLogger } from "../../diagnostics/types";
import type { MetadataRequestController } from "./metadataRequestController";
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

interface GoogleBooksIndustryIdentifier {
  readonly type?: string;
  readonly identifier?: string;
}

interface GoogleBooksVolumeItem {
  readonly id?: string;
  readonly volumeInfo?: {
    readonly title?: string;
    readonly authors?: readonly string[];
    readonly publisher?: string;
    readonly description?: string;
    readonly industryIdentifiers?: readonly GoogleBooksIndustryIdentifier[];
  };
}

interface GoogleBooksResponsePayload {
  readonly items?: readonly GoogleBooksVolumeItem[];
}

function clampMaxResults(maxResults?: number): number {
  return Math.min(20, Math.max(1, Math.trunc(maxResults ?? 5)));
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function extractIsbn(
  identifiers: readonly GoogleBooksIndustryIdentifier[] | undefined,
): string | null {
  if (!Array.isArray(identifiers)) {
    return null;
  }
  const isbn13 = identifiers.find((id) => id.type === "ISBN_13")?.identifier;
  const isbn10 = identifiers.find((id) => id.type === "ISBN_10")?.identifier;
  const selected = isbn13 ?? isbn10;
  if (!selected) {
    return null;
  }
  const cleaned = selected.replace(ISBN_CLEAN_PATTERN, "").trim();
  return cleaned.length > 0 ? cleaned : null;
}

function normalizeAuthors(authors: readonly string[] | undefined): string[] {
  if (!Array.isArray(authors)) {
    return [];
  }
  const result: string[] = [];
  for (const author of authors) {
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

    const maxResults = clampMaxResults(query.maxResults);
    const params = new URLSearchParams({
      q,
      langRestrict: "ja",
      printType: "books",
      maxResults: String(maxResults),
    });

    const rawApiKey = this.getApiKey ? await this.getApiKey() : null;
    const apiKey = rawApiKey?.trim() ?? "";
    const hasApiKey = apiKey.length > 0;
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
          shouldRetry: hasApiKey
            ? undefined
            : (error) => error.httpStatus !== 429 && error.httpStatus !== 403,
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
        `Google Books 応答 JSON のパースに失敗しました: ${redactSensitiveText(url)}`,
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
        `Google Books 応答 JSON がオブジェクトではありません: ${redactSensitiveText(url)}`,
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

    const payload = parsed as GoogleBooksResponsePayload;
    if (!Array.isArray(payload.items)) {
      return [];
    }

    const candidates: MetadataCandidate[] = [];
    for (const item of payload.items) {
      const externalId = item.id?.trim() ?? "";
      const title = item.volumeInfo?.title?.trim() ?? "";
      if (externalId.length === 0 || title.length === 0) {
        continue;
      }

      const publisher = item.volumeInfo?.publisher?.trim() || null;

      candidates.push({
        provider: "google-books",
        externalId,
        title,
        titleReading: null,
        authors: normalizeAuthors(item.volumeInfo?.authors),
        publisher,
        label: null,
        tags: [],
        synopsis: stripHtmlToPlainText(item.volumeInfo?.description),
        publicationStatus: "unknown",
        knownTotalVolumes: null,
        isbn: extractIsbn(item.volumeInfo?.industryIdentifiers),
      });
    }

    return candidates;
  }
}
