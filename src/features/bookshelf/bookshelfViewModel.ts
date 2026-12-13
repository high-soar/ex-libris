import type { SearchableSeriesItem } from "../../shared/bookshelf/bookshelfSearchEngine";
import {
  resolveRepresentativeVolume,
  resolveRepresentativeVolumeNonEmpty,
  sortSeriesItems,
  type BookshelfSortOrder,
} from "../../shared/bookshelf/seriesOrdering";
import type {
  WingIconPreset,
  WingThemePreset,
} from "../../shared/bookshelf/wingTheme";
import { compareVolumesForDisplay } from "../../storage/repositories/volumesRepository";
import type {
  BookmarkRecord,
  ReadingProgressRecord,
  ReadStatus,
  SeriesRecord,
  VolumeRecord,
} from "../../storage/types";

export { resolveRepresentativeVolume, type BookshelfSortOrder };

export const ENTRANCE_BOOKMARK_DEFAULT_LIMIT = 5;

export type QuickLaunchKind = "continue" | "start" | "next" | "reread";

export interface QuickLaunchTarget {
  readonly volume: VolumeRecord;
  readonly kind: QuickLaunchKind;
  readonly bookshelfLabel: string;
  readonly seriesDetailLabel: string;
}

export interface BookshelfRootOption {
  readonly folderId: string;
  readonly folderName: string;
  readonly displayName: string | null;
  readonly resolvedName: string;
  readonly iconPreset: WingIconPreset;
  readonly themePreset: WingThemePreset;
  readonly isSecret?: boolean;
}

export interface BookshelfSeriesCardItem extends SearchableSeriesItem {
  readonly completedCount: number;
  readonly representativeVolume: VolumeRecord;
  readonly quickLaunchVolume: VolumeRecord;
  readonly quickLaunchVolumeId: string;
  readonly quickLaunchKind: QuickLaunchKind;
  readonly quickLaunchProgressPercent: number | null;
  readonly quickLaunchLabel: string;
  readonly volumeCountByRootFolderId: Readonly<Record<string, number>>;
}

export interface EntranceQuickResumeItem {
  readonly seriesId: string;
  readonly seriesTitle: string;
  readonly volume: VolumeRecord;
  readonly kind: "continue" | "next";
  readonly progressPercent: number | null;
  readonly wingName: string;
}

export interface EntranceBookmarkItem {
  readonly bookmark: BookmarkRecord;
  readonly seriesId: string;
  readonly seriesTitle: string;
  readonly volume: VolumeRecord;
  readonly wingName: string;
  readonly sortActivityAt: number;
}

export interface BuildEntranceBookmarkItemsInput {
  readonly bookmarks: readonly BookmarkRecord[];
  readonly visibleVolumes: readonly VolumeRecord[];
  readonly seriesItems: readonly Pick<
    BookshelfSeriesCardItem,
    "seriesId" | "title" | "lastReadAt"
  >[];
  readonly activeRoots: readonly BookshelfRootOption[];
}

export interface LibraryWingGateItem {
  readonly folderId: string;
  readonly folderName: string;
  readonly displayName: string | null;
  readonly resolvedName: string;
  readonly iconPreset: WingIconPreset;
  readonly themePreset: WingThemePreset;
  readonly isSecret?: boolean;
  readonly seriesCount: number;
  readonly volumeCount: number;
  readonly previewVolumes: readonly VolumeRecord[];
}

export interface BuildBookshelfSeriesItemsInput {
  readonly seriesList: readonly SeriesRecord[];
  readonly visibleVolumes: readonly VolumeRecord[];
  readonly progressByVolumeId: ReadonlyMap<string, ReadingProgressRecord>;
  readonly hiddenVolumeSeriesIds?: ReadonlySet<string>;
}

export interface SeriesDetailVolumeItem {
  readonly volume: VolumeRecord;
  readonly isOmnibus: boolean;
  readonly fileSizeLabel: string;
  readonly readStatus: ReadStatus;
  readonly progress: ReadingProgressRecord | null;
  readonly progressPercent: number | null;
}

export interface SeriesDetailViewModel {
  readonly series: SeriesRecord;
  readonly representativeVolume: VolumeRecord;
  readonly volumeCount: number;
  readonly completedCount: number;
  readonly quickLaunch: QuickLaunchTarget;
  readonly volumes: readonly SeriesDetailVolumeItem[];
}

export interface BuildSeriesDetailViewModelInput {
  readonly series: SeriesRecord | null;
  readonly volumes: readonly VolumeRecord[];
  readonly enabledRootIds: ReadonlySet<string>;
  readonly progressByVolumeId: ReadonlyMap<string, ReadingProgressRecord>;
}

export function isOmnibusVolume(
  volume: Pick<VolumeRecord, "volumeLabel">,
): boolean {
  return volume.volumeLabel.includes("合本");
}

function resolveQuickLaunchVolumeNonEmpty(
  visibleVolumes: readonly [VolumeRecord, ...VolumeRecord[]],
  progressByVolumeId: ReadonlyMap<string, ReadingProgressRecord>,
): QuickLaunchTarget {
  let latestReadingVolume: VolumeRecord | null = null;
  let latestReadingAt = Number.NEGATIVE_INFINITY;
  let firstUncompletedVolume: VolumeRecord | null = null;
  let completedCount = 0;

  for (const volume of visibleVolumes) {
    const progress = progressByVolumeId.get(volume.id);
    if (progress?.readStatus === "reading") {
      if (
        latestReadingVolume === null ||
        progress.lastReadAt > latestReadingAt
      ) {
        latestReadingVolume = volume;
        latestReadingAt = progress.lastReadAt;
      }
    } else if (progress?.readStatus === "completed") {
      completedCount += 1;
    } else if (firstUncompletedVolume === null) {
      firstUncompletedVolume = volume;
    }
  }

  if (latestReadingVolume !== null) {
    return {
      volume: latestReadingVolume,
      kind: "continue",
      bookshelfLabel: `続きを読む (${latestReadingVolume.volumeLabel})`,
      seriesDetailLabel: `続きを読む（${latestReadingVolume.volumeLabel}）`,
    };
  }

  if (firstUncompletedVolume !== null) {
    if (completedCount === 0) {
      return {
        volume: firstUncompletedVolume,
        kind: "start",
        bookshelfLabel: `読む (${firstUncompletedVolume.volumeLabel})`,
        seriesDetailLabel: `読み始める（${firstUncompletedVolume.volumeLabel}）`,
      };
    }
    return {
      volume: firstUncompletedVolume,
      kind: "next",
      bookshelfLabel: `次を読む (${firstUncompletedVolume.volumeLabel})`,
      seriesDetailLabel: `次を読む（${firstUncompletedVolume.volumeLabel}）`,
    };
  }

  const firstVolume = visibleVolumes[0];
  return {
    volume: firstVolume,
    kind: "reread",
    bookshelfLabel: "最初から読む",
    seriesDetailLabel: `最初から読む（${firstVolume.volumeLabel}）`,
  };
}

export function resolveQuickLaunchVolume(
  visibleVolumes: readonly VolumeRecord[],
  progressByVolumeId: ReadonlyMap<string, ReadingProgressRecord>,
): QuickLaunchTarget | null {
  if (visibleVolumes.length === 0) {
    return null;
  }
  return resolveQuickLaunchVolumeNonEmpty(
    visibleVolumes as readonly [VolumeRecord, ...VolumeRecord[]],
    progressByVolumeId,
  );
}

export function computeProgressPercent(
  progress: Pick<
    ReadingProgressRecord,
    "readStatus" | "currentPageIndex" | "totalPageCount"
  >,
): number {
  if (progress.readStatus === "completed") {
    return 100;
  }
  return Math.min(
    100,
    Math.max(
      0,
      Math.round(
        ((progress.currentPageIndex + 1) / progress.totalPageCount) * 100,
      ),
    ),
  );
}

export function buildBookshelfSeriesItems(
  input: BuildBookshelfSeriesItemsInput,
): BookshelfSeriesCardItem[] {
  const volumesBySeriesId = new Map<string, VolumeRecord[]>();
  for (const volume of input.visibleVolumes) {
    if (volume.isTrashed !== 0) {
      continue;
    }
    const existing = volumesBySeriesId.get(volume.seriesId);
    if (existing !== undefined) {
      existing.push(volume);
    } else {
      volumesBySeriesId.set(volume.seriesId, [volume]);
    }
  }

  const items: BookshelfSeriesCardItem[] = [];
  for (const series of input.seriesList) {
    if (series.deletedAt !== null) {
      continue;
    }
    const seriesVolumes = volumesBySeriesId.get(series.id);
    if (seriesVolumes === undefined) {
      continue;
    }

    const sortedVolumes = [...seriesVolumes].sort(compareVolumesForDisplay) as [
      VolumeRecord,
      ...VolumeRecord[],
    ];

    let completedCount = 0;
    let hasReading = false;
    let latestVolumeAddedAt = sortedVolumes[0].addedAt;
    let latestVisibleReadAt: number | null = null;
    const rootFolderIdSet = new Set<string>();
    const volumeCountByRootFolderId: Record<string, number> = {};
    for (const volume of sortedVolumes) {
      rootFolderIdSet.add(volume.rootFolderId);
      volumeCountByRootFolderId[volume.rootFolderId] =
        (volumeCountByRootFolderId[volume.rootFolderId] ?? 0) + 1;
      if (volume.addedAt > latestVolumeAddedAt) {
        latestVolumeAddedAt = volume.addedAt;
      }
      const progress = input.progressByVolumeId.get(volume.id);
      if (progress !== undefined) {
        if (
          latestVisibleReadAt === null ||
          progress.lastReadAt > latestVisibleReadAt
        ) {
          latestVisibleReadAt = progress.lastReadAt;
        }
        if (progress.readStatus === "completed") {
          completedCount += 1;
        } else if (progress.readStatus === "reading") {
          hasReading = true;
        }
      }
    }

    const lastReadAt =
      latestVisibleReadAt !== null
        ? latestVisibleReadAt
        : input.hiddenVolumeSeriesIds?.has(series.id)
          ? null
          : series.lastReadAt;

    const readStatus: ReadStatus =
      completedCount === sortedVolumes.length
        ? "completed"
        : completedCount === 0 && !hasReading
          ? "unread"
          : "reading";

    const representativeVolume = resolveRepresentativeVolumeNonEmpty(
      series,
      sortedVolumes,
    );
    const quickLaunch = resolveQuickLaunchVolumeNonEmpty(
      sortedVolumes,
      input.progressByVolumeId,
    );
    let quickLaunchProgressPercent: number | null = null;
    if (quickLaunch.kind === "continue") {
      const quickLaunchProgress = input.progressByVolumeId.get(
        quickLaunch.volume.id,
      )!;
      if (quickLaunchProgress.totalPageCount > 0) {
        quickLaunchProgressPercent =
          computeProgressPercent(quickLaunchProgress);
      }
    }

    items.push({
      seriesId: series.id,
      title: series.title,
      titleReading: series.titleReading,
      authors: series.authors,
      publisher: series.publisher,
      label: series.label,
      tags: series.tags,
      rootFolderIds: Array.from(rootFolderIdSet),
      volumeCount: sortedVolumes.length,
      completedCount,
      readStatus,
      lastReadAt,
      latestVolumeAddedAt,
      seriesAddedAt: series.addedAt,
      representativeVolume,
      quickLaunchVolume: quickLaunch.volume,
      quickLaunchVolumeId: quickLaunch.volume.id,
      quickLaunchKind: quickLaunch.kind,
      quickLaunchProgressPercent,
      quickLaunchLabel: quickLaunch.bookshelfLabel,
      volumeCountByRootFolderId,
    });
  }

  return items;
}

export function resolveEntranceQuickResume(
  seriesItems: readonly BookshelfSeriesCardItem[],
  activeRoots: readonly BookshelfRootOption[],
): EntranceQuickResumeItem | null {
  const readCandidates = seriesItems.filter((item) => item.lastReadAt !== null);
  const orderedCandidates = sortSeriesItems(readCandidates, "titleAsc").sort(
    (a, b) => b.lastReadAt! - a.lastReadAt!,
  );

  for (const candidate of orderedCandidates) {
    if (
      candidate.quickLaunchKind !== "continue" &&
      candidate.quickLaunchKind !== "next"
    ) {
      continue;
    }
    const matchedRoot = activeRoots.find(
      (root) => root.folderId === candidate.quickLaunchVolume.rootFolderId,
    );
    return {
      seriesId: candidate.seriesId,
      seriesTitle: candidate.title,
      volume: candidate.quickLaunchVolume,
      kind: candidate.quickLaunchKind,
      progressPercent: candidate.quickLaunchProgressPercent,
      wingName:
        matchedRoot !== undefined
          ? matchedRoot.resolvedName
          : candidate.quickLaunchVolume.rootFolderId,
    };
  }

  return null;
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

function resolveWingNameForRoot(root: BookshelfRootOption): string {
  return root.resolvedName.trim().length > 0
    ? root.resolvedName
    : root.folderName;
}

export function compareEntranceBookmarkItems(
  a: EntranceBookmarkItem,
  b: EntranceBookmarkItem,
): number {
  if (a.sortActivityAt !== b.sortActivityAt) {
    return b.sortActivityAt - a.sortActivityAt;
  }
  if (a.bookmark.updatedAt !== b.bookmark.updatedAt) {
    return b.bookmark.updatedAt - a.bookmark.updatedAt;
  }
  return compareStringsAsc(a.bookmark.id, b.bookmark.id);
}

export function buildEntranceBookmarkItems(
  input: BuildEntranceBookmarkItemsInput,
): EntranceBookmarkItem[] {
  const rootByFolderId = new Map(
    input.activeRoots.map((root) => [root.folderId, root]),
  );

  const volumeById = new Map<string, VolumeRecord>();
  for (const volume of input.visibleVolumes) {
    if (volume.isTrashed !== 0 || !rootByFolderId.has(volume.rootFolderId)) {
      continue;
    }
    volumeById.set(volume.id, volume);
  }

  const seriesById = new Map(
    input.seriesItems.map((series) => [series.seriesId, series]),
  );

  const items: EntranceBookmarkItem[] = [];
  for (const bookmark of input.bookmarks) {
    if (bookmark.deletedAt !== null) {
      continue;
    }
    const volume = volumeById.get(bookmark.volumeId);
    if (volume === undefined) {
      continue;
    }
    const series = seriesById.get(volume.seriesId);
    if (series === undefined) {
      continue;
    }
    const root = rootByFolderId.get(volume.rootFolderId)!;
    items.push({
      bookmark,
      seriesId: series.seriesId,
      seriesTitle: series.title,
      volume,
      wingName: resolveWingNameForRoot(root),
      sortActivityAt: series.lastReadAt ?? bookmark.updatedAt,
    });
  }

  return items.sort(compareEntranceBookmarkItems);
}

export function buildLibraryWingGateItems(
  activeRoots: readonly BookshelfRootOption[],
  seriesItems: readonly BookshelfSeriesCardItem[],
): LibraryWingGateItem[] {
  return activeRoots.map((root) => {
    const wingSeries = seriesItems.filter((item) =>
      item.rootFolderIds.includes(root.folderId),
    );
    const volumeCount = wingSeries.reduce(
      (total, item) =>
        total + (item.volumeCountByRootFolderId[root.folderId] ?? 0),
      0,
    );
    const previewVolumes = sortSeriesItems(wingSeries, "lastReadDesc")
      .slice(0, 3)
      .map((item) => item.representativeVolume);

    return {
      folderId: root.folderId,
      folderName: root.folderName,
      displayName: root.displayName,
      resolvedName: root.resolvedName,
      iconPreset: root.iconPreset,
      themePreset: root.themePreset,
      isSecret: root.isSecret === true,
      seriesCount: wingSeries.length,
      volumeCount,
      previewVolumes,
    };
  });
}

export function sortBookshelfSeriesItems(
  items: readonly BookshelfSeriesCardItem[],
  sortOrder: BookshelfSortOrder,
): BookshelfSeriesCardItem[] {
  return sortSeriesItems(items, sortOrder);
}

export function buildSeriesDetailViewModel(
  input: BuildSeriesDetailViewModelInput,
): SeriesDetailViewModel | null {
  if (input.series === null || input.series.deletedAt !== null) {
    return null;
  }
  const activeSeries = input.series;
  const visibleVolumes = input.volumes
    .filter(
      (volume) =>
        volume.seriesId === activeSeries.id &&
        volume.isTrashed === 0 &&
        input.enabledRootIds.has(volume.rootFolderId),
    )
    .sort(compareVolumesForDisplay);

  if (visibleVolumes.length === 0) {
    return null;
  }

  const nonEmptyVolumes = visibleVolumes as [VolumeRecord, ...VolumeRecord[]];
  const representativeVolume = resolveRepresentativeVolumeNonEmpty(
    activeSeries,
    nonEmptyVolumes,
  );
  const quickLaunch = resolveQuickLaunchVolumeNonEmpty(
    nonEmptyVolumes,
    input.progressByVolumeId,
  );

  let completedCount = 0;
  const volumeItems: SeriesDetailVolumeItem[] = nonEmptyVolumes.map(
    (volume) => {
      const progress = input.progressByVolumeId.get(volume.id) ?? null;
      const readStatus: ReadStatus = progress?.readStatus ?? "unread";
      if (readStatus === "completed") {
        completedCount += 1;
      }
      return {
        volume,
        isOmnibus: isOmnibusVolume(volume),
        fileSizeLabel: formatByteSize(volume.fileSize),
        readStatus,
        progress,
        progressPercent:
          progress !== null ? computeProgressPercent(progress) : null,
      };
    },
  );

  return {
    series: activeSeries,
    representativeVolume,
    volumeCount: nonEmptyVolumes.length,
    completedCount,
    quickLaunch,
    volumes: volumeItems,
  };
}

export function formatSyncTimestamp(
  epochMs: number,
  timeZone = "Asia/Tokyo",
): string {
  return new Intl.DateTimeFormat("ja-JP", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(new Date(epochMs));
}

export function formatByteSize(bytes: number): string {
  const safeBytes = Number.isFinite(bytes) && bytes > 0 ? bytes : 0;
  if (safeBytes < 1024) {
    return `${safeBytes} B`;
  }
  if (safeBytes < 1024 * 1024) {
    return `${(safeBytes / 1024).toFixed(1)} KB`;
  }
  if (safeBytes < 1024 * 1024 * 1024) {
    return `${(safeBytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  return `${(safeBytes / (1024 * 1024 * 1024)).toFixed(1)} GB`;
}
