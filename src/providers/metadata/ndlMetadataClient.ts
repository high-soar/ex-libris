import {
  generateInitialTitleReading,
  normalizeSeriesTitleKey,
} from "../filename/textNormalization";
import type { MetadataRequestController } from "./metadataRequestController";
import type {
  MetadataCandidate,
  MetadataProviderClient,
  MetadataSearchQuery,
} from "./types";
import {
  extractFirstXmlText,
  extractXmlBlocks,
  extractXmlElements,
} from "./xmlParser";

const NDL_OPENSEARCH_ENDPOINT = "https://ndlsearch.ndl.go.jp/api/opensearch";
const PARALLEL_TITLE_PATTERN = /\s+=\s+.*$/;
const TRAILING_VOLUME_TITLE_PATTERN =
  /(?:\s*(?:第\s*\d+\s*巻|\(\s*\d+\s*\)|（\s*\d+\s*）|vol\.?\s*\d+|v\.\s*\d+|\d+\s*巻)|\s+\d+)$/i;
const TRAILING_VOLUME_READING_PATTERN =
  /(?:\s*=\s*.*$|\s*(?:だい\s*\d+\s*かん|\d+\s*かん)|\s+\d+)$/i;
const CREATOR_LIFE_DATES_PATTERN = /,?\s*\b\d{4}-(?:\d{4})?(?=\s|$|,)/g;
const CREATOR_BRACKET_ROLE_PATTERN =
  /\s*\[(?:著|作|画|原作|漫画|作画|絵)\]\s*$/g;
const CREATOR_TRAILING_ROLE_PATTERN = /\s+(?:著|作|画|原作|漫画|作画|絵)$/g;
const SERIES_LABEL_SUFFIX_PATTERN = /\s*;.*$/;
const ISBN_CLEAN_PATTERN = /[-\s]/g;
const WHITESPACE_PATTERN = /\s+/g;

export interface NdlMetadataClientOptions {
  readonly requestController: MetadataRequestController;
}

interface MutableNdlCandidate {
  externalId: string;
  title: string;
  titleReading: string | null;
  authors: string[];
  publisher: string | null;
  label: string | null;
  isbn: string | null;
}

function clampMaxResults(maxResults?: number): number {
  return Math.min(20, Math.max(1, Math.trunc(maxResults ?? 5)));
}

function normalizeNdlSeriesTitle(rawTitle: string): string {
  const withoutParallel = rawTitle.replace(PARALLEL_TITLE_PATTERN, "").trim();
  const withoutVolume = withoutParallel
    .replace(TRAILING_VOLUME_TITLE_PATTERN, "")
    .replace(WHITESPACE_PATTERN, " ")
    .trim();
  return withoutVolume || withoutParallel;
}

function normalizeNdlTitleReading(rawReading: string | null): string | null {
  if (!rawReading) {
    return null;
  }
  const hiragana = generateInitialTitleReading(rawReading);
  const cleaned = hiragana
    .replace(TRAILING_VOLUME_READING_PATTERN, "")
    .replace(/^\d+$/, "")
    .replace(WHITESPACE_PATTERN, " ")
    .trim();
  return cleaned.length > 0 ? cleaned : null;
}

function normalizeNdlAuthor(rawAuthor: string): string | null {
  const cleaned = rawAuthor
    .normalize("NFKC")
    .replace(CREATOR_LIFE_DATES_PATTERN, "")
    .replace(CREATOR_BRACKET_ROLE_PATTERN, "")
    .replace(CREATOR_TRAILING_ROLE_PATTERN, "")
    .replace(/,\s*/g, " ")
    .replace(WHITESPACE_PATTERN, " ")
    .trim();
  return cleaned.length > 0 ? cleaned : null;
}

function normalizeNdlLabel(rawSeriesTitle: string | null): string | null {
  if (!rawSeriesTitle) {
    return null;
  }
  const cleaned = rawSeriesTitle
    .replace(SERIES_LABEL_SUFFIX_PATTERN, "")
    .replace(WHITESPACE_PATTERN, " ")
    .trim();
  return cleaned.length > 0 ? cleaned : null;
}

function normalizeIsbn(rawIsbn: string | null): string | null {
  if (!rawIsbn) {
    return null;
  }
  const cleaned = rawIsbn.replace(ISBN_CLEAN_PATTERN, "").trim();
  return cleaned.length > 0 ? cleaned : null;
}

export class NdlMetadataClient implements MetadataProviderClient {
  readonly providerId = "ndl" as const;
  private readonly requestController: MetadataRequestController;

  constructor(options: NdlMetadataClientOptions) {
    this.requestController = options.requestController;
  }

  async search(
    query: MetadataSearchQuery,
  ): Promise<readonly MetadataCandidate[]> {
    const trimmedTitle = query.title.trim();
    if (trimmedTitle.length === 0) {
      return [];
    }

    const maxResults = clampMaxResults(query.maxResults);
    const params = new URLSearchParams({
      title: trimmedTitle,
      dpid: "iss-ndl-opac",
      mediatype: "books",
      cnt: String(Math.min(50, Math.max(10, maxResults * 4))),
    });

    const firstAuthor = query.authors?.[0]?.trim() ?? "";
    if (firstAuthor.length > 0) {
      params.set("creator", firstAuthor);
    }

    const response = await this.requestController.request(
      "ndl",
      {
        url: `${NDL_OPENSEARCH_ENDPOINT}?${params.toString()}`,
        method: "GET",
      },
      { signal: query.signal },
    );

    const items = extractXmlBlocks(response.bodyText, "item");
    const aggregated = new Map<string, MutableNdlCandidate>();

    for (const itemXml of items) {
      const rawTitle =
        extractFirstXmlText(itemXml, "dc:title") ??
        extractFirstXmlText(itemXml, "title");
      if (!rawTitle) {
        continue;
      }

      const seriesTitle = normalizeNdlSeriesTitle(rawTitle);
      const seriesKey = normalizeSeriesTitleKey(seriesTitle);

      const titleReading = normalizeNdlTitleReading(
        extractFirstXmlText(itemXml, "dcndl:titleTranscription"),
      );
      const publisher = extractFirstXmlText(itemXml, "dc:publisher");
      const label = normalizeNdlLabel(
        extractFirstXmlText(itemXml, "dcndl:seriesTitle"),
      );

      const authors: string[] = [];
      for (const creatorEl of extractXmlElements(itemXml, "dc:creator")) {
        const normalized = normalizeNdlAuthor(creatorEl.text);
        if (normalized && !authors.includes(normalized)) {
          authors.push(normalized);
        }
      }

      const identifiers = extractXmlElements(itemXml, "dc:identifier");
      const ndlBibId =
        identifiers.find(
          (el) =>
            el.attributes["xsi:type"] === "dcndl:NDLBibID" &&
            el.text.length > 0,
        )?.text ?? null;
      const isbn = normalizeIsbn(
        identifiers.find(
          (el) =>
            el.attributes["xsi:type"] === "dcndl:ISBN" && el.text.length > 0,
        )?.text ?? null,
      );

      const externalId =
        ndlBibId ??
        extractFirstXmlText(itemXml, "guid") ??
        extractFirstXmlText(itemXml, "link") ??
        seriesKey;

      const existing = aggregated.get(seriesKey);
      if (existing) {
        existing.titleReading ??= titleReading;
        existing.publisher ??= publisher;
        existing.label ??= label;
        existing.isbn ??= isbn;
        for (const author of authors) {
          if (!existing.authors.includes(author)) {
            existing.authors.push(author);
          }
        }
      } else {
        aggregated.set(seriesKey, {
          externalId,
          title: seriesTitle,
          titleReading,
          authors,
          publisher,
          label,
          isbn,
        });
      }
    }

    return Array.from(aggregated.values())
      .slice(0, maxResults)
      .map((item): MetadataCandidate => ({
        provider: "ndl",
        externalId: item.externalId,
        title: item.title,
        titleReading: item.titleReading,
        authors: item.authors,
        publisher: item.publisher,
        label: item.label,
        tags: [],
        synopsis: null,
        publicationStatus: "unknown",
        knownTotalVolumes: null,
        isbn: item.isbn,
      }));
  }
}
