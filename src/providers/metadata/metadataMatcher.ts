import {
  MetadataHttpError,
  sanitizeMetadataDiagnosticText,
} from "../../bridges/http/metadataHttpErrors";
import { isAbortError } from "../../engine/zip/errors";
import type {
  PublicationStatus,
  SeriesExternalIds,
  SeriesRecord,
} from "../../storage/types";
import { normalizeSeriesTitleKey } from "../filename/textNormalization";
import type {
  MergedMetadataCandidate,
  MergedMetadataSearchResult,
  MetadataCandidate,
  MetadataProviderClient,
  MetadataProviderId,
  MetadataProviderSearchError,
  MetadataSearchQuery,
} from "./types";

export interface AutoEnrichmentPatch {
  readonly titleReading: string;
  readonly authors: readonly string[];
  readonly publisher: string;
  readonly label: string;
  readonly tags: readonly string[];
  readonly synopsis: string;
  readonly publicationStatus: PublicationStatus;
  readonly knownTotalVolumes: number | null;
  readonly externalIds: SeriesExternalIds;
}

export interface SearchMergedMetadataCandidatesOptions {
  readonly query: MetadataSearchQuery;
  readonly ndlClient: MetadataProviderClient;
  readonly anilistClient: MetadataProviderClient;
  readonly googleBooksClient: MetadataProviderClient;
  readonly signal?: AbortSignal;
}

const SUBTITLE_DELIMITER_PATTERN = /(?:[-‐‑‒–—―−]|：|:\s|[〜～~]|（|\().*$/;
const WHITESPACE_PATTERN = /\s+/g;
const PROVIDER_ORDER: readonly MetadataProviderId[] = [
  "ndl",
  "anilist",
  "google-books",
];

function normalizeAuthorKey(author: string): string {
  return author.normalize("NFKC").replace(WHITESPACE_PATTERN, "").toLowerCase();
}

function hasAuthorOverlap(
  seriesAuthors: readonly string[],
  candidateAuthors: readonly string[],
): boolean {
  if (seriesAuthors.length === 0 || candidateAuthors.length === 0) {
    return false;
  }
  const seriesKeys = new Set(
    seriesAuthors.map(normalizeAuthorKey).filter((key) => key.length > 0),
  );
  if (seriesKeys.size === 0) {
    return false;
  }
  return candidateAuthors.some((author) => {
    const key = normalizeAuthorKey(author);
    return key.length > 0 && seriesKeys.has(key);
  });
}

interface AutoMatchScore {
  readonly matchTier: 1 | 2;
  readonly authorMatch: 0 | 1;
}

function evaluateAutoMatch(
  seriesTitle: string,
  seriesAuthors: readonly string[],
  candidate: MetadataCandidate,
): AutoMatchScore | null {
  const seriesKey = normalizeSeriesTitleKey(seriesTitle);
  const candidateKey = normalizeSeriesTitleKey(candidate.title);
  if (seriesKey.length === 0 || candidateKey.length === 0) {
    return null;
  }

  const authorMatch: 0 | 1 = hasAuthorOverlap(seriesAuthors, candidate.authors)
    ? 1
    : 0;

  if (candidateKey === seriesKey) {
    return { matchTier: 2, authorMatch };
  }

  if (authorMatch === 0) {
    return null;
  }

  const seriesBaseKey = normalizeSeriesTitleKey(stripSubtitle(seriesTitle));
  const candidateBaseKey = normalizeSeriesTitleKey(
    stripSubtitle(candidate.title),
  );
  if (
    seriesBaseKey.length > 0 &&
    candidateBaseKey.length > 0 &&
    candidateBaseKey === seriesBaseKey
  ) {
    return { matchTier: 1, authorMatch: 1 };
  }

  return null;
}

function pickFirstNonEmptyString(
  ...values: readonly (string | null | undefined)[]
): string | null {
  for (const value of values) {
    if (typeof value === "string") {
      const trimmed = value.trim();
      if (trimmed.length > 0) {
        return trimmed;
      }
    }
  }
  return null;
}

function pickFirstNonEmptyArray(
  ...arrays: readonly (readonly string[] | undefined)[]
): string[] | null {
  for (const array of arrays) {
    if (array !== undefined && array.length > 0) {
      const cleaned = array
        .map((item) => item.trim())
        .filter((item) => item.length > 0);
      if (cleaned.length > 0) {
        return cleaned;
      }
    }
  }
  return null;
}

function resolveThreeProviderFields(
  byProvider: Partial<Record<MetadataProviderId, MetadataCandidate | null>>,
): {
  readonly titleReading: string | null;
  readonly authors: string[] | null;
  readonly publisher: string | null;
  readonly label: string | null;
  readonly tags: string[] | null;
  readonly synopsis: string | null;
  readonly publicationStatus: PublicationStatus;
  readonly knownTotalVolumes: number | null;
  readonly providerExternalIds: SeriesExternalIds;
} {
  const ndl = byProvider.ndl ?? null;
  const anilist = byProvider.anilist ?? null;
  const googleBooks = byProvider["google-books"] ?? null;

  return {
    titleReading: pickFirstNonEmptyString(ndl?.titleReading),
    authors: pickFirstNonEmptyArray(
      ndl?.authors,
      anilist?.authors,
      googleBooks?.authors,
    ),
    publisher: pickFirstNonEmptyString(ndl?.publisher, googleBooks?.publisher),
    label: pickFirstNonEmptyString(ndl?.label),
    tags: pickFirstNonEmptyArray(anilist?.tags),
    synopsis: pickFirstNonEmptyString(googleBooks?.synopsis),
    publicationStatus:
      anilist !== null && anilist.publicationStatus !== "unknown"
        ? anilist.publicationStatus
        : "unknown",
    knownTotalVolumes:
      anilist !== null && anilist.knownTotalVolumes !== null
        ? anilist.knownTotalVolumes
        : null,
    providerExternalIds: {
      ...(ndl !== null ? { ndlId: ndl.externalId } : {}),
      ...(anilist !== null ? { anilistId: anilist.externalId } : {}),
      ...(googleBooks !== null
        ? { googleBooksId: googleBooks.externalId }
        : {}),
    },
  };
}

function isAbortedReason(reason: unknown): boolean {
  return (
    (reason instanceof MetadataHttpError && reason.code === "ABORTED") ||
    isAbortError(reason)
  );
}

const SINGLE_ASCII_ALPHANUMERIC_PATTERN = /^[a-z0-9]$/i;

export function stripSubtitle(title: string): string {
  return title.trim().replace(SUBTITLE_DELIMITER_PATTERN, "").trim();
}

export function resolveSubtitleFallbackTitle(title: string): string | null {
  const stripped = stripSubtitle(title);
  const strippedKey = normalizeSeriesTitleKey(stripped);
  if (
    strippedKey.length === 0 ||
    strippedKey === normalizeSeriesTitleKey(title) ||
    SINGLE_ASCII_ALPHANUMERIC_PATTERN.test(strippedKey)
  ) {
    return null;
  }
  return stripped;
}

export function matchesAutoEnrichmentCandidate(
  seriesTitle: string,
  seriesAuthors: readonly string[],
  candidate: MetadataCandidate,
): boolean {
  return evaluateAutoMatch(seriesTitle, seriesAuthors, candidate) !== null;
}

export function selectBestAutoCandidate(
  seriesTitle: string,
  seriesAuthors: readonly string[],
  candidates: readonly MetadataCandidate[],
): MetadataCandidate | null {
  let bestCandidate: MetadataCandidate | null = null;
  let bestScore: AutoMatchScore | null = null;

  for (const candidate of candidates) {
    const score = evaluateAutoMatch(seriesTitle, seriesAuthors, candidate);
    if (score === null) {
      continue;
    }
    if (
      bestScore === null ||
      score.matchTier > bestScore.matchTier ||
      (score.matchTier === bestScore.matchTier &&
        score.authorMatch > bestScore.authorMatch)
    ) {
      bestCandidate = candidate;
      bestScore = score;
    }
  }

  return bestCandidate;
}

export function mergeAutoEnrichmentPatch(
  series: SeriesRecord,
  bestByProvider: Partial<Record<MetadataProviderId, MetadataCandidate | null>>,
): AutoEnrichmentPatch {
  const resolved = resolveThreeProviderFields(bestByProvider);

  return {
    titleReading: resolved.titleReading ?? series.titleReading,
    authors: resolved.authors ?? [...series.authors],
    publisher: resolved.publisher ?? series.publisher,
    label: resolved.label ?? series.label,
    tags: resolved.tags ?? [...series.tags],
    synopsis: resolved.synopsis ?? series.synopsis,
    publicationStatus:
      resolved.publicationStatus !== "unknown"
        ? resolved.publicationStatus
        : series.publicationStatus,
    knownTotalVolumes: resolved.knownTotalVolumes ?? series.knownTotalVolumes,
    externalIds: {
      ...series.externalIds,
      ...resolved.providerExternalIds,
    },
  };
}

interface CandidateGroupBucket {
  readonly groupKey: string;
  readonly title: string;
  readonly order: number;
  readonly byProvider: Partial<Record<MetadataProviderId, MetadataCandidate>>;
}

function toProviderSearchError(
  provider: MetadataProviderId,
  reason: unknown,
): MetadataProviderSearchError {
  if (reason instanceof MetadataHttpError) {
    return {
      provider,
      code: reason.code,
      message: reason.message,
      isRetryable: reason.isRetryable,
    };
  }
  const rawMessage = reason instanceof Error ? reason.message : String(reason);
  return {
    provider,
    code: "NETWORK_ERROR",
    message: sanitizeMetadataDiagnosticText(rawMessage),
    isRetryable: true,
  };
}

export async function searchMergedMetadataCandidates(
  options: SearchMergedMetadataCandidatesOptions,
): Promise<MergedMetadataSearchResult> {
  const signal = options.signal ?? options.query.signal;
  if (signal?.aborted) {
    throw new MetadataHttpError("ABORTED", "書誌検索が中断されました", {
      isRetryable: false,
    });
  }

  if (options.query.title.trim().length === 0) {
    return {
      candidates: [],
      providerErrors: [],
    };
  }

  const providerQuery: MetadataSearchQuery = {
    ...options.query,
    signal,
    bypassCooldown: true,
  };

  const clients: readonly [MetadataProviderId, MetadataProviderClient][] = [
    ["ndl", options.ndlClient],
    ["anilist", options.anilistClient],
    ["google-books", options.googleBooksClient],
  ];

  const providerErrors: MetadataProviderSearchError[] = [];
  const groups = new Map<string, CandidateGroupBucket>();
  let nextOrder = 0;

  const runProviders = async (
    targetClients: readonly [MetadataProviderId, MetadataProviderClient][],
    query: MetadataSearchQuery,
  ): Promise<readonly [MetadataProviderId, MetadataProviderClient][]> => {
    const settled = await Promise.allSettled(
      targetClients.map(([, client]) => client.search(query)),
    );

    for (const outcome of settled) {
      if (outcome.status === "rejected" && isAbortedReason(outcome.reason)) {
        throw outcome.reason;
      }
    }

    const fulfilledClients: [MetadataProviderId, MetadataProviderClient][] = [];

    for (let i = 0; i < targetClients.length; i += 1) {
      const entry = targetClients[i];
      const [providerId] = entry;
      const outcome = settled[i];

      if (outcome.status === "rejected") {
        providerErrors.push(toProviderSearchError(providerId, outcome.reason));
        continue;
      }

      fulfilledClients.push(entry);

      for (const candidate of outcome.value) {
        const groupKey = normalizeSeriesTitleKey(candidate.title);
        if (groupKey.length === 0) {
          continue;
        }

        let bucket = groups.get(groupKey);
        if (bucket === undefined) {
          bucket = {
            groupKey,
            title: candidate.title.trim(),
            order: nextOrder,
            byProvider: {},
          };
          nextOrder += 1;
          groups.set(groupKey, bucket);
        }

        if (bucket.byProvider[providerId] === undefined) {
          bucket.byProvider[providerId] = candidate;
        }
      }
    }

    return fulfilledClients;
  };

  const fulfilledClients = await runProviders(clients, providerQuery);

  if (groups.size === 0 && fulfilledClients.length > 0) {
    const fallbackTitle = resolveSubtitleFallbackTitle(options.query.title);
    if (fallbackTitle !== null) {
      await runProviders(fulfilledClients, {
        ...providerQuery,
        title: fallbackTitle,
      });
    }
  }

  const mergedWithOrder = Array.from(groups.values()).map((bucket) => {
    const sources = PROVIDER_ORDER.filter(
      (provider) => bucket.byProvider[provider] !== undefined,
    );
    const resolved = resolveThreeProviderFields(bucket.byProvider);

    const merged: MergedMetadataCandidate = {
      groupKey: bucket.groupKey,
      sources,
      title: bucket.title,
      titleReading: resolved.titleReading,
      authors: resolved.authors ?? [],
      publisher: resolved.publisher,
      label: resolved.label,
      tags: resolved.tags ?? [],
      synopsis: resolved.synopsis,
      publicationStatus: resolved.publicationStatus,
      knownTotalVolumes: resolved.knownTotalVolumes,
      externalIds: resolved.providerExternalIds,
    };

    return {
      order: bucket.order,
      merged,
    };
  });

  mergedWithOrder.sort((a, b) => {
    if (a.merged.sources.length !== b.merged.sources.length) {
      return b.merged.sources.length - a.merged.sources.length;
    }
    return a.order - b.order;
  });

  return {
    candidates: mergedWithOrder.map((item) => item.merged),
    providerErrors,
  };
}
