import type { SeriesRecord, VolumeRecord } from "../../storage/types";

export type BookshelfSortOrder =
  | "lastReadDesc"
  | "addedDesc"
  | "titleAsc"
  | "titleDesc"
  | "authorAsc"
  | "volumeCountDesc";

export interface SortableSeriesFields {
  readonly seriesId: string;
  readonly title: string;
  readonly titleReading: string;
  readonly authors: readonly string[];
  readonly volumeCount: number;
  readonly lastReadAt: number | null;
  readonly latestVolumeAddedAt: number;
  readonly seriesAddedAt: number;
}

const JAPANESE_COLLATOR = new Intl.Collator("ja", {
  sensitivity: "base",
  numeric: true,
});

export function compareJapaneseAsc(a: string, b: string): number {
  return JAPANESE_COLLATOR.compare(a, b);
}

function compareStringsAsc(a: string, b: string): number {
  if (a < b) {
    return -1;
  }
  if (a > b) {
    return 1;
  }
  return 0;
}

function compareTitleAsc(
  a: SortableSeriesFields,
  b: SortableSeriesFields,
): number {
  const readingDiff = compareJapaneseAsc(a.titleReading, b.titleReading);
  if (readingDiff !== 0) {
    return readingDiff;
  }
  const titleDiff = compareJapaneseAsc(a.title, b.title);
  if (titleDiff !== 0) {
    return titleDiff;
  }
  return compareStringsAsc(a.seriesId, b.seriesId);
}

function compareTitleDesc(
  a: SortableSeriesFields,
  b: SortableSeriesFields,
): number {
  const readingDiff = compareJapaneseAsc(b.titleReading, a.titleReading);
  if (readingDiff !== 0) {
    return readingDiff;
  }
  const titleDiff = compareJapaneseAsc(b.title, a.title);
  if (titleDiff !== 0) {
    return titleDiff;
  }
  return compareStringsAsc(a.seriesId, b.seriesId);
}

function extractPrimaryAuthor(authors: readonly string[]): string {
  return authors.find((author) => author.trim().length > 0)?.trim() ?? "";
}

function compareAuthorAsc(
  a: SortableSeriesFields,
  b: SortableSeriesFields,
): number {
  const aAuthor = extractPrimaryAuthor(a.authors);
  const bAuthor = extractPrimaryAuthor(b.authors);
  if (aAuthor.length === 0 || bAuthor.length === 0) {
    if (aAuthor.length !== bAuthor.length) {
      return aAuthor.length === 0 ? 1 : -1;
    }
    return compareTitleAsc(a, b);
  }
  const authorDiff = compareJapaneseAsc(aAuthor, bAuthor);
  if (authorDiff !== 0) {
    return authorDiff;
  }
  return compareTitleAsc(a, b);
}

function compareAddedDesc(
  a: SortableSeriesFields,
  b: SortableSeriesFields,
): number {
  if (a.latestVolumeAddedAt !== b.latestVolumeAddedAt) {
    return b.latestVolumeAddedAt - a.latestVolumeAddedAt;
  }
  if (a.seriesAddedAt !== b.seriesAddedAt) {
    return b.seriesAddedAt - a.seriesAddedAt;
  }
  return compareTitleAsc(a, b);
}

const SERIES_SORT_COMPARATORS: Record<
  BookshelfSortOrder,
  (a: SortableSeriesFields, b: SortableSeriesFields) => number
> = {
  lastReadDesc: (a, b) => {
    if (a.lastReadAt !== b.lastReadAt) {
      if (a.lastReadAt === null) {
        return 1;
      }
      if (b.lastReadAt === null) {
        return -1;
      }
      return b.lastReadAt - a.lastReadAt;
    }
    return compareAddedDesc(a, b);
  },
  addedDesc: compareAddedDesc,
  titleAsc: compareTitleAsc,
  titleDesc: compareTitleDesc,
  authorAsc: compareAuthorAsc,
  volumeCountDesc: (a, b) => {
    if (a.volumeCount !== b.volumeCount) {
      return b.volumeCount - a.volumeCount;
    }
    return compareTitleAsc(a, b);
  },
};

export function resolveRepresentativeVolumeNonEmpty<
  T extends Pick<VolumeRecord, "id">,
>(
  series: Pick<SeriesRecord, "representativeVolumeId">,
  visibleVolumes: readonly [T, ...T[]],
): T {
  if (series.representativeVolumeId !== null) {
    const matched = visibleVolumes.find(
      (volume) => volume.id === series.representativeVolumeId,
    );
    if (matched !== undefined) {
      return matched;
    }
  }
  return visibleVolumes[0];
}

export function resolveRepresentativeVolume(
  series: Pick<SeriesRecord, "representativeVolumeId">,
  visibleVolumes: readonly VolumeRecord[],
): VolumeRecord | null {
  if (visibleVolumes.length === 0) {
    return null;
  }
  return resolveRepresentativeVolumeNonEmpty(
    series,
    visibleVolumes as readonly [VolumeRecord, ...VolumeRecord[]],
  );
}

export function sortSeriesItems<T extends SortableSeriesFields>(
  items: readonly T[],
  sortOrder: BookshelfSortOrder,
): T[] {
  return [...items].sort(SERIES_SORT_COMPARATORS[sortOrder]);
}
