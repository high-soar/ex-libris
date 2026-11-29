import type {
  PublicationStatus,
  SeriesExternalIds,
  SeriesRecord,
} from "../../storage/types";
import type {
  MergedMetadataSearchResult,
  MetadataCandidate,
  MetadataProviderClient,
  MetadataProviderId,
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

export function stripSubtitle(title: string): string {
  return title;
}

export function matchesAutoEnrichmentCandidate(
  _seriesTitle: string,
  _seriesAuthors: readonly string[],
  _candidate: MetadataCandidate,
): boolean {
  return false;
}

export function selectBestAutoCandidate(
  _seriesTitle: string,
  _seriesAuthors: readonly string[],
  _candidates: readonly MetadataCandidate[],
): MetadataCandidate | null {
  return null;
}

export function mergeAutoEnrichmentPatch(
  series: SeriesRecord,
  _bestByProvider: Partial<
    Record<MetadataProviderId, MetadataCandidate | null>
  >,
): AutoEnrichmentPatch {
  return {
    titleReading: series.titleReading,
    authors: series.authors,
    publisher: series.publisher,
    label: series.label,
    tags: series.tags,
    synopsis: series.synopsis,
    publicationStatus: series.publicationStatus,
    knownTotalVolumes: series.knownTotalVolumes,
    externalIds: series.externalIds,
  };
}

export async function searchMergedMetadataCandidates(
  _options: SearchMergedMetadataCandidatesOptions,
): Promise<MergedMetadataSearchResult> {
  return {
    candidates: [],
    providerErrors: [],
  };
}
