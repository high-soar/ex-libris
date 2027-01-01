import {
  type CSSProperties,
  type ChangeEvent,
  type DragEvent,
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useServices } from "../../app/serviceContext";
import type { GoogleAuthSession } from "../../bridges/oauth/types";
import { diagnosticLogger } from "../../diagnostics/diagnosticLogger";
import type {
  CoverExtractionProgressSnapshot,
  CoverExtractionVolumeUpdateEvent,
} from "../../engine/cover/types";
import type { DriveSyncResult } from "../../providers/gdrive/types";
import type { CloudBackupMetadata } from "../../providers/sync/types";
import {
  EMPTY_BOOKSHELF_FILTER_CRITERIA,
  type BookshelfFilterCriteria,
  buildSeriesSearchIndex,
  collectAvailableTags,
  hasActiveBookshelfFilter,
  searchAndSortSeries,
} from "../../shared/bookshelf/bookshelfSearchEngine";
import {
  buildMembershipSeriesMap,
  evaluateCollectionItem,
  filterSeriesByCollectionAndCriteria,
} from "../../shared/bookshelf/collectionEvaluation";
import { parseSmartFilterJson } from "../../shared/bookshelf/collectionFilterCodec";
import {
  type LibraryL1Stack,
  type LibraryL1StackId,
  type LibrarySubBayItem,
  buildWingLibraryStacks,
  formatShelfScrollKey,
  resolveActiveWingStackPosition,
} from "../../shared/bookshelf/libraryStackModel";
import type { SearchWarpTarget } from "../../shared/bookshelf/searchWarpResolver";
import {
  filterCollectionsForVisibility,
  hasEnabledSecretRoot,
  resolveVisibleRootIds,
  resolveVisibleRoots,
} from "../../shared/bookshelf/secretIsolation";
import { useSecretModeStore } from "../../shared/bookshelf/secretModeStore";
import {
  DEFAULT_WING_ICON_PRESET,
  DEFAULT_WING_THEME_PRESET,
  getWingIconPresetMeta,
  getWingThemePresetMeta,
  resolveWingDisplayName,
} from "../../shared/bookshelf/wingTheme";
import { isAbortError } from "../../engine/zip/errors";
import { CloudBackupError } from "../../providers/sync/cloudBackupErrors";
import {
  SETTINGS_ROUTE,
  buildReaderVolumePath,
  buildSeriesDetailPath,
} from "../../shared/router/routeMatcher";
import { useRouter } from "../../shared/router/routerContext";
import {
  syncRecoveryStateForSession,
  useCloudBackupStateStore,
} from "../../shared/sync/cloudBackupStateStore";
import {
  INITIAL_COVER_EXTRACTION_SNAPSHOT,
  useCoverExtractionStateStore,
} from "../../shared/sync/coverExtractionStateStore";
import {
  type DriveSyncUiPhase,
  useDriveSyncStateStore,
} from "../../shared/sync/driveSyncStateStore";
import { useViewportVolumeObserver } from "../../shared/ui/useViewportVolumeObserver";
import {
  type DatabaseOpenFailureHealthKind,
  classifyDatabaseOpenError,
} from "../../storage/dbLifecycle";
import {
  type StorageHealthKind,
  useStorageHealthStore,
} from "../../storage/storageHealthStore";
import {
  type LocalReadingHistoryItem,
  RECENT_LOCAL_HISTORY_DEFAULT_LIMIT,
} from "../../storage/repositories/readingProgressRepository";
import type {
  BookmarkRecord,
  CollectionRecord,
  CoverStatus,
  SeriesCollectionRecord,
  VolumeRecord,
} from "../../storage/types";
import { useLocalReaderSessionStore } from "../reader/localReaderSessionStore";
import { useReaderNavigationIntentStore } from "../reader/readerNavigationIntentStore";
import { useSettingsNavigationIntentStore } from "../settings/settingsNavigationIntentStore";
import { BookPulloutPreviewModal } from "./BookPulloutPreviewModal";
import { BookshelfCollectionBar } from "./BookshelfCollectionBar";
import { BookshelfHeader } from "./BookshelfHeader";
import {
  BookshelfSearchModal,
  type EditingSmartCollectionInfo,
} from "./BookshelfSearchModal";
import { BookshelfToolbar } from "./BookshelfToolbar";
import { BookshelfWingStatusStrip } from "./BookshelfWingStatusStrip";
import { CloudBackupRecoveryBanner } from "./CloudBackupRecoveryBanner";
import { CollectionManagerModal } from "./CollectionManagerModal";
import {
  DriveSetupBanner,
  type DriveSetupBannerState,
} from "./DriveSetupBanner";
import { DriveSyncEmptyState } from "./DriveSyncEmptyState";
import { COMPACT_LANDSCAPE_MEDIA_QUERY } from "../../shared/bookshelf/virtualShelfMath";
import { LibraryBookmarkShelfSection } from "./LibraryBookmarkShelfSection";
import { LibraryBreadcrumbBar } from "./LibraryBreadcrumbBar";
import { LibraryKineticStage } from "./LibraryKineticStage";
import {
  LibraryLandscapeSidebar,
  type LibraryLandscapeSidebarStackItem,
} from "./LibraryLandscapeSidebar";
import { LibraryLocalArchiveCard } from "./LibraryLocalArchiveCard";
import { LibraryNeighborNavBar } from "./LibraryNeighborNavBar";
import { LibraryQuickRail } from "./LibraryQuickRail";
import { LibraryQuickResumeBar } from "./LibraryQuickResumeBar";
import { LibraryWingGateList } from "./LibraryWingGateList";
import { LocalArchiveEmptyState } from "./LocalArchiveEmptyState";
import { RecentLocalHistorySection } from "./RecentLocalHistorySection";
import { SeriesGridSection } from "./SeriesGridSection";
import {
  type BookshelfViewMode,
  INITIAL_BOOKSHELF_VIEW_MODE,
  INITIAL_WING_LIBRARY_NAVIGATION,
  type WingLibraryNavigationState,
  useBookshelfUiStateStore,
} from "./bookshelfUiStateStore";
import {
  type BookshelfRootOption,
  type BookshelfSeriesCardItem,
  type BookshelfSortOrder,
  ENTRANCE_BOOKMARK_DEFAULT_LIMIT,
  type EntranceBookmarkItem,
  buildBookshelfSeriesItems,
  buildEntranceBookmarkItems,
  buildLibraryWingGateItems,
  resolveEntranceQuickResume,
} from "./bookshelfViewModel";

export interface BookshelfStorageHealthSnapshotState {
  readonly healthKind: StorageHealthKind;
  readonly errorCode: string | null;
}

export interface BookshelfCloudBackupRecoverySnapshotState {
  readonly latestBackup: CloudBackupMetadata | null;
  readonly backupCount: number;
  readonly dismissed?: boolean;
}

export interface BookshelfPageInitialSnapshot {
  readonly driveSetupState: DriveSetupBannerState;
  readonly initialViewMode?: BookshelfViewMode;
  readonly initialWingNavigation?: WingLibraryNavigationState;
  readonly previewSeriesId?: string | null;
  readonly warpHighlightSeriesId?: string | null;
  readonly seriesItems: readonly BookshelfSeriesCardItem[];
  readonly visibleVolumes?: readonly VolumeRecord[];
  readonly bookmarks?: readonly BookmarkRecord[];
  readonly entranceBookmarkItems?: readonly EntranceBookmarkItem[];
  readonly bookmarkErrorMessage?: string | null;
  readonly deletingBookmarkId?: string | null;
  readonly activeRoots?: readonly BookshelfRootOption[];
  readonly collections?: readonly CollectionRecord[];
  readonly memberships?: readonly SeriesCollectionRecord[];
  readonly selectedCollectionId?: string | null;
  readonly collectionManagerOpen?: boolean;
  readonly sortOrder?: BookshelfSortOrder;
  readonly appliedFilter?: BookshelfFilterCriteria;
  readonly searchModalOpen?: boolean;
  readonly searchDraftFilter?: BookshelfFilterCriteria;
  readonly syncPhase?: DriveSyncUiPhase;
  readonly lastSyncedAt?: number | null;
  readonly lastSyncResult?: DriveSyncResult | null;
  readonly syncErrorMessage?: string | null;
  readonly coverExtractionState?: CoverExtractionProgressSnapshot;
  readonly storageHealthState?: BookshelfStorageHealthSnapshotState;
  readonly cloudBackupRecoveryState?: BookshelfCloudBackupRecoverySnapshotState;
  readonly recentHistory?: readonly LocalReadingHistoryItem[];
  readonly errorMessage?: string | null;
  readonly isDragActive?: boolean;
  readonly isSecretVisible?: boolean;
  readonly hasSecretRoots?: boolean;
}

export interface BookshelfPageProps {
  readonly initialErrorMessage?: string | null;
  readonly initialDragActive?: boolean;
  readonly initialRecentHistory?: readonly LocalReadingHistoryItem[];
  readonly initialDriveSetupState?: DriveSetupBannerState;
  readonly initialSnapshot?: BookshelfPageInitialSnapshot;
  readonly isCompactLandscape?: boolean;
  readonly onRegisterModalBack?: (handler: (() => void) | null) => void;
  readonly onRegisterLayerBack?: (handler: (() => void) | null) => void;
}

const LOCAL_ARCHIVE_INPUT_ACCEPT =
  ".zip,.cbz,application/zip,application/x-zip-compressed,application/x-cbz,application/octet-stream";

const UNSUPPORTED_EXTENSION_MESSAGE =
  "対応形式は .zip または .cbz ファイルのみです";

const BOOKMARK_DELETE_ERROR_MESSAGE = "しおりの削除に失敗しました";

const EMPTY_RECENT_HISTORY: readonly LocalReadingHistoryItem[] = [];

const EMPTY_ENTRANCE_BOOKMARK_ITEMS: readonly EntranceBookmarkItem[] = [];

function areEntranceBookmarkItemsEqual(
  left: EntranceBookmarkItem,
  right: EntranceBookmarkItem,
): boolean {
  return [
    left.bookmark === right.bookmark,
    left.seriesId === right.seriesId,
    left.seriesTitle === right.seriesTitle,
    left.volume === right.volume,
    left.wingName === right.wingName,
    left.sortActivityAt === right.sortActivityAt,
  ].every(Boolean);
}

function updateVolumeCoverInList(
  volumes: readonly VolumeRecord[],
  event: {
    readonly volumeId: string;
    readonly coverStatus: CoverStatus;
    readonly coverBlob: Blob | null;
    readonly coverUpdatedAt: number | null;
  },
): readonly VolumeRecord[] {
  let changed = false;
  const next = volumes.map((volume) => {
    if (volume.id !== event.volumeId) {
      return volume;
    }
    changed = true;
    return {
      ...volume,
      coverStatus: event.coverStatus,
      coverBlob: event.coverBlob,
      coverUpdatedAt: event.coverUpdatedAt,
    };
  });
  return changed ? next : volumes;
}

function mergeBufferedCoverUpdates(
  loadedVolumes: readonly VolumeRecord[],
  bufferedUpdates: ReadonlyMap<string, CoverExtractionVolumeUpdateEvent>,
): readonly VolumeRecord[] {
  if (bufferedUpdates.size === 0) {
    return loadedVolumes;
  }
  return loadedVolumes.map((volume) => {
    const update = bufferedUpdates.get(volume.id);
    if (update === undefined) {
      return volume;
    }
    return {
      ...volume,
      coverStatus: update.coverStatus,
      coverBlob: update.coverBlob,
      coverUpdatedAt: update.coverUpdatedAt,
    };
  });
}

// eslint-disable-next-line react-refresh/only-export-components
export function reuseUnchangedCoverBlobs(
  previousVolumes: readonly VolumeRecord[],
  loadedVolumes: readonly VolumeRecord[],
): readonly VolumeRecord[] {
  if (previousVolumes.length === 0 || loadedVolumes.length === 0) {
    return loadedVolumes;
  }
  const previousById = new Map<string, VolumeRecord>(
    previousVolumes.map((volume) => [volume.id, volume]),
  );
  let changed = false;
  const next = loadedVolumes.map((volume) => {
    const previous = previousById.get(volume.id);
    if (
      previous !== undefined &&
      previous.coverStatus === "ready" &&
      volume.coverStatus === "ready" &&
      previous.coverBlob !== null &&
      volume.coverBlob !== null &&
      previous.coverUpdatedAt !== null &&
      previous.coverUpdatedAt === volume.coverUpdatedAt &&
      previous.coverBlob.size === volume.coverBlob.size &&
      previous.coverBlob.type === volume.coverBlob.type &&
      previous.coverBlob !== volume.coverBlob
    ) {
      changed = true;
      return {
        ...volume,
        coverBlob: previous.coverBlob,
      };
    }
    return volume;
  });
  return changed ? next : loadedVolumes;
}

function isSupportedArchiveFile(fileName: string): boolean {
  const lower = fileName.toLowerCase();
  return lower.endsWith(".zip") || lower.endsWith(".cbz");
}

function formatErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isFormInputTarget(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    target.closest(
      "input, textarea, select, [contenteditable='true'], [contenteditable='']",
    ) !== null
  );
}

function collectPendingVolumeIdsForEntrance(
  bookmarkItems: readonly EntranceBookmarkItem[],
  quickResume: ReturnType<typeof resolveEntranceQuickResume>,
  wingGateItems: ReturnType<typeof buildLibraryWingGateItems>,
): string[] {
  const ids = new Set<string>();
  for (const item of bookmarkItems) {
    if (item.volume.coverStatus === "pending") {
      ids.add(item.volume.id);
    }
  }
  if (quickResume !== null && quickResume.volume.coverStatus === "pending") {
    ids.add(quickResume.volume.id);
  }
  for (const gate of wingGateItems) {
    for (const volume of gate.previewVolumes) {
      if (volume.coverStatus === "pending") {
        ids.add(volume.id);
      }
    }
  }
  return Array.from(ids);
}

function buildEntranceViewportScanKey(
  visibleBookmarkItems: readonly EntranceBookmarkItem[],
  isExpanded: boolean,
): string {
  const prefix = isExpanded ? "entrance:expanded" : "entrance";
  if (visibleBookmarkItems.length === 0) {
    return prefix;
  }
  const visibleIds = visibleBookmarkItems
    .map((item) => item.bookmark.id)
    .join(",");
  return `${prefix}:${visibleIds}`;
}

function collectPendingVolumeIdsForActiveStack(
  activeStack: LibraryL1Stack | LibrarySubBayItem,
): string[] {
  const ids = new Set<string>();
  if (activeStack.kind === "books") {
    for (const item of activeStack.items) {
      if (item.representativeVolume.coverStatus === "pending") {
        ids.add(item.representativeVolume.id);
      }
    }
    return Array.from(ids);
  }
  for (const child of activeStack.children) {
    for (const volume of child.previewVolumes) {
      if (volume.coverStatus === "pending") {
        ids.add(volume.id);
      }
    }
  }
  return Array.from(ids);
}

function areStringArraysEqual(
  left: readonly string[],
  right: readonly string[],
): boolean {
  return (
    left === right ||
    (left.length === right.length &&
      left.every((value, index) => value === right[index]))
  );
}

function normalizeExpiredRootFilter(
  filter: BookshelfFilterCriteria,
  enabledRootIds: ReadonlySet<string>,
): BookshelfFilterCriteria | null {
  if (filter.rootFolderId === null || enabledRootIds.has(filter.rootFolderId)) {
    return null;
  }
  return {
    ...filter,
    rootFolderId: null,
  };
}

function hasSeriesMetadataChanged(
  item: BookshelfSeriesCardItem,
  updated: {
    readonly title: string;
    readonly titleReading: string;
    readonly authors: readonly string[];
    readonly publisher: string;
    readonly label: string;
    readonly tags: readonly string[];
  },
): boolean {
  return (
    item.title !== updated.title ||
    item.titleReading !== updated.titleReading ||
    !areStringArraysEqual(item.authors, updated.authors) ||
    item.publisher !== updated.publisher ||
    item.label !== updated.label ||
    !areStringArraysEqual(item.tags, updated.tags)
  );
}

function logBrokenSmartCollections(
  collections: readonly CollectionRecord[],
  loggedKeys: Set<string>,
): void {
  for (const collection of collections) {
    if (
      collection.kind === "smart" &&
      parseSmartFilterJson(collection.smartFilterJson).status === "invalid"
    ) {
      const logKey = `${collection.id}:${collection.updatedAt}`;
      if (!loggedKeys.has(logKey)) {
        loggedKeys.add(logKey);
        diagnosticLogger.warn(
          "bookshelf",
          "破損したスマートコレクションを検出しました（0件として安全表示します）",
          "count=1, reason=invalid-smart-filter-json",
        );
      }
    }
  }
}

function deriveVisibleCoverExtractionSnapshot(
  base: CoverExtractionProgressSnapshot,
  statusByVolumeId: ReadonlyMap<string, CoverStatus>,
  excludedVolumeIds: ReadonlySet<string>,
): CoverExtractionProgressSnapshot {
  let readyCount = 0;
  let pendingCount = 0;
  let errorCount = 0;
  for (const [volumeId, status] of statusByVolumeId.entries()) {
    if (excludedVolumeIds.has(volumeId)) {
      continue;
    }
    if (status === "ready") {
      readyCount += 1;
    } else if (status === "pending") {
      pendingCount += 1;
    } else {
      errorCount += 1;
    }
  }
  const activeVolumeId =
    base.activeVolumeId !== null &&
    !excludedVolumeIds.has(base.activeVolumeId) &&
    statusByVolumeId.has(base.activeVolumeId)
      ? base.activeVolumeId
      : null;
  return {
    phase: pendingCount > 0 ? base.phase : "idle",
    totalCount: readyCount + pendingCount + errorCount,
    readyCount,
    pendingCount,
    errorCount,
    activeVolumeId,
    pauseReasons: base.pauseReasons,
  };
}

export function BookshelfPage({
  initialErrorMessage = null,
  initialDragActive = false,
  initialRecentHistory,
  initialDriveSetupState,
  initialSnapshot,
  isCompactLandscape,
  onRegisterModalBack,
  onRegisterLayerBack,
}: BookshelfPageProps) {
  const {
    readingProgressRepo,
    bookmarksRepo,
    googleAuthBridge,
    driveSyncRootsRepo,
    seriesRepo,
    volumesRepo,
    collectionsRepo,
    driveSyncMetaRepo,
    driveSyncEngine,
    coverExtractionScheduler,
    metadataRequestController,
    metadataEnrichmentScheduler,
    driveAppDataClient,
    cloudBackupScheduler,
    coverBackupScheduler,
  } = useServices();
  const { navigate, setBackBlocked } = useRouter();
  const openLocalFile = useLocalReaderSessionStore(
    (state) => state.openLocalFile,
  );
  const storeViewMode = useBookshelfUiStateStore((state) => state.viewMode);
  const storeWingNavigation = useBookshelfUiStateStore(
    (state) => state.wingNavigation,
  );
  const enterWing = useBookshelfUiStateStore((state) => state.enterWing);
  const enterAllFiltered = useBookshelfUiStateStore(
    (state) => state.enterAllFiltered,
  );
  const returnToEntrance = useBookshelfUiStateStore(
    (state) => state.returnToEntrance,
  );
  const selectL1Stack = useBookshelfUiStateStore(
    (state) => state.selectL1Stack,
  );
  const diveIntoL2Stack = useBookshelfUiStateStore(
    (state) => state.diveIntoL2Stack,
  );
  const riseToL1Stack = useBookshelfUiStateStore(
    (state) => state.riseToL1Stack,
  );
  const selectL2Stack = useBookshelfUiStateStore(
    (state) => state.selectL2Stack,
  );
  const saveShelfScrollTop = useBookshelfUiStateStore(
    (state) => state.saveShelfScrollTop,
  );
  const reconcileWingNavigation = useBookshelfUiStateStore(
    (state) => state.reconcileWingNavigation,
  );
  const storeWarpHighlightSeriesId = useBookshelfUiStateStore(
    (state) => state.warpHighlightSeriesId,
  );
  const storePendingWarpScroll = useBookshelfUiStateStore(
    (state) => state.pendingWarpScroll,
  );
  const warpToShelf = useBookshelfUiStateStore((state) => state.warpToShelf);
  const consumePendingWarpScroll = useBookshelfUiStateStore(
    (state) => state.consumePendingWarpScroll,
  );
  const clearWarpHighlight = useBookshelfUiStateStore(
    (state) => state.clearWarpHighlight,
  );
  const saveScrollY = useBookshelfUiStateStore((state) => state.saveScrollY);
  const clearScrollY = useBookshelfUiStateStore((state) => state.clearScrollY);
  const clearSeriesDetailScroll = useBookshelfUiStateStore(
    (state) => state.clearSeriesDetailScroll,
  );
  const storeSortOrder = useBookshelfUiStateStore((state) => state.sortOrder);
  const setStoreSortOrder = useBookshelfUiStateStore(
    (state) => state.setSortOrder,
  );
  const storeSelectedCollectionId = useBookshelfUiStateStore(
    (state) => state.selectedCollectionId,
  );
  const setStoreSelectedCollectionId = useBookshelfUiStateStore(
    (state) => state.setSelectedCollectionId,
  );
  const storeAppliedFilter = useBookshelfUiStateStore(
    (state) => state.appliedFilter,
  );
  const storeSearchDraftFilter = useBookshelfUiStateStore(
    (state) => state.searchDraftFilter,
  );
  const setStoreAppliedFilter = useBookshelfUiStateStore(
    (state) => state.setAppliedFilter,
  );
  const setStoreSearchDraftFilter = useBookshelfUiStateStore(
    (state) => state.setSearchDraftFilter,
  );
  const resetStoreSearchFilters = useBookshelfUiStateStore(
    (state) => state.resetSearchFilters,
  );

  const storeSyncPhase = useDriveSyncStateStore((state) => state.phase);
  const storeLastSyncedAt = useDriveSyncStateStore(
    (state) => state.lastSyncedAt,
  );
  const storeLastSyncResult = useDriveSyncStateStore(
    (state) => state.lastResult,
  );
  const storeSyncErrorMessage = useDriveSyncStateStore(
    (state) => state.errorMessage,
  );
  const completedSyncCount = useDriveSyncStateStore(
    (state) => state.completedSyncCount,
  );
  const hydrateLastSyncedAt = useDriveSyncStateStore(
    (state) => state.hydrateLastSyncedAt,
  );
  const runDriveSync = useDriveSyncStateStore((state) => state.runDriveSync);

  const storeCoverPhase = useCoverExtractionStateStore((state) => state.phase);
  const storeCoverTotalCount = useCoverExtractionStateStore(
    (state) => state.totalCount,
  );
  const storeCoverReadyCount = useCoverExtractionStateStore(
    (state) => state.readyCount,
  );
  const storeCoverPendingCount = useCoverExtractionStateStore(
    (state) => state.pendingCount,
  );
  const storeCoverErrorCount = useCoverExtractionStateStore(
    (state) => state.errorCount,
  );
  const storeCoverActiveVolumeId = useCoverExtractionStateStore(
    (state) => state.activeVolumeId,
  );
  const storeCoverPauseReasons = useCoverExtractionStateStore(
    (state) => state.pauseReasons,
  );
  const storeIsSecretVisible = useSecretModeStore(
    (state) => state.isSecretVisible,
  );
  const toggleSecretVisible = useSecretModeStore(
    (state) => state.toggleSecretVisible,
  );
  const hideSecretMode = useSecretModeStore((state) => state.hideSecretMode);
  const storeStorageHealthKind = useStorageHealthStore(
    (state) => state.healthKind,
  );
  const storeStorageErrorCode = useStorageHealthStore(
    (state) => state.errorCode,
  );
  const recoveryLatestBackup = useCloudBackupStateStore(
    (state) => state.recoveryLatestBackup,
  );
  const recoveryBackupCount = useCloudBackupStateStore(
    (state) => state.recoveryBackupCount,
  );
  const recoveryDismissed = useCloudBackupStateStore(
    (state) => state.recoveryDismissed,
  );
  const dismissRecoveryBanner = useCloudBackupStateStore(
    (state) => state.dismissRecoveryBanner,
  );

  const [authSessionForRecovery, setAuthSessionForRecovery] = useState<{
    readonly email: string;
    readonly hasAppDataScope: boolean;
  } | null>(null);
  const [rawDbCounts, setRawDbCounts] = useState<{
    readonly activeRootCount: number;
    readonly activeSeriesCount: number;
  } | null>(null);

  const hasSnapshot = initialSnapshot !== undefined;
  const resolvedInitialDriveSetup =
    initialSnapshot?.driveSetupState ?? initialDriveSetupState;
  const resolvedInitialRecentHistory = hasSnapshot
    ? (initialSnapshot.recentHistory ??
      initialRecentHistory ??
      EMPTY_RECENT_HISTORY)
    : initialRecentHistory;

  const [errorMessage, setErrorMessage] = useState<string | null>(
    initialSnapshot?.errorMessage ?? initialErrorMessage,
  );
  const [shelfLoadError, setShelfLoadError] = useState<{
    readonly healthKind: DatabaseOpenFailureHealthKind;
    readonly errorCode: string;
  } | null>(null);
  const [isDragActive, setIsDragActive] = useState<boolean>(
    initialSnapshot?.isDragActive ?? initialDragActive,
  );
  const [recentHistory, setRecentHistory] = useState<
    readonly LocalReadingHistoryItem[]
  >(resolvedInitialRecentHistory ?? []);
  const [driveSetupState, setDriveSetupState] = useState<DriveSetupBannerState>(
    () => resolvedInitialDriveSetup ?? { kind: "loading" },
  );
  const [rawSeriesItems, setSeriesItems] = useState<
    readonly BookshelfSeriesCardItem[]
  >(() => initialSnapshot?.seriesItems ?? []);
  const [rawVisibleVolumes, setRawVisibleVolumes] = useState<
    readonly VolumeRecord[]
  >(() => initialSnapshot?.visibleVolumes ?? []);
  const [rawBookmarks, setRawBookmarks] = useState<readonly BookmarkRecord[]>(
    () => initialSnapshot?.bookmarks ?? [],
  );
  const [deletingBookmarkId, setDeletingBookmarkId] = useState<string | null>(
    () => initialSnapshot?.deletingBookmarkId ?? null,
  );
  const [bookmarkErrorMessage, setBookmarkErrorMessage] = useState<
    string | null
  >(() => initialSnapshot?.bookmarkErrorMessage ?? null);
  const [isBookmarkShelfExpanded, setIsBookmarkShelfExpanded] =
    useState<boolean>(false);
  const [rawActiveRoots, setActiveRoots] = useState<
    readonly BookshelfRootOption[]
  >(() => initialSnapshot?.activeRoots ?? []);
  const [hasEnabledSecret, setHasEnabledSecret] = useState<boolean>(
    () => initialSnapshot?.hasSecretRoots ?? false,
  );
  const [visibleVolumeCoverStatusMap, setVisibleVolumeCoverStatusMap] =
    useState<ReadonlyMap<string, CoverStatus>>(() => new Map());
  const [rawCollections, setCollections] = useState<
    readonly CollectionRecord[]
  >(() => initialSnapshot?.collections ?? []);
  const [memberships, setMemberships] = useState<
    readonly SeriesCollectionRecord[]
  >(() => initialSnapshot?.memberships ?? []);
  const [snapshotViewMode, setSnapshotViewMode] = useState<
    BookshelfViewMode | undefined
  >(initialSnapshot?.initialViewMode);
  const [snapshotWingNavigation, setSnapshotWingNavigation] = useState<
    WingLibraryNavigationState | undefined
  >(initialSnapshot?.initialWingNavigation);
  const [snapshotSelectedCollectionId, setSnapshotSelectedCollectionId] =
    useState<string | null | undefined>(initialSnapshot?.selectedCollectionId);
  const [previewSeriesId, setPreviewSeriesId] = useState<string | null>(
    () => initialSnapshot?.previewSeriesId ?? null,
  );
  const [snapshotWarpHighlightSeriesId, setSnapshotWarpHighlightSeriesId] =
    useState<string | null | undefined>(initialSnapshot?.warpHighlightSeriesId);
  const [activeVisibleWindowKey, setActiveVisibleWindowKey] =
    useState<string>("C0:T0-0");
  const [isSearchModalOpen, setIsSearchModalOpen] = useState<boolean>(
    () => initialSnapshot?.searchModalOpen ?? false,
  );
  const [isCollectionManagerOpen, setIsCollectionManagerOpen] =
    useState<boolean>(() => initialSnapshot?.collectionManagerOpen ?? false);
  const [editingSmartCollection, setEditingSmartCollection] =
    useState<EditingSmartCollectionInfo | null>(null);
  const [smartEditOrigin, setSmartEditOrigin] = useState<
    "manager" | "broken-empty"
  >("manager");
  const [editingSmartCriteria, setEditingSmartCriteria] =
    useState<BookshelfFilterCriteria>(EMPTY_BOOKSHELF_FILTER_CRITERIA);
  const [isSavingCollection, setIsSavingCollection] = useState<boolean>(false);
  const [collectionErrorMessage, setCollectionErrorMessage] = useState<
    string | null
  >(null);
  const [smartCollectionErrorMessage, setSmartCollectionErrorMessage] =
    useState<string | null>(null);
  const [snapshotSortOrder, setSnapshotSortOrder] = useState<
    BookshelfSortOrder | undefined
  >(initialSnapshot?.sortOrder);
  const [snapshotAppliedFilter, setSnapshotAppliedFilter] = useState<
    BookshelfFilterCriteria | undefined
  >(initialSnapshot?.appliedFilter);
  const [snapshotSearchDraftFilter, setSnapshotSearchDraftFilter] = useState<
    BookshelfFilterCriteria | undefined
  >(initialSnapshot?.searchDraftFilter);
  const [prefersReducedMotion, setPrefersReducedMotion] = useState<boolean>(
    () =>
      typeof window.matchMedia === "function"
        ? window.matchMedia("(prefers-reduced-motion: reduce)").matches
        : false,
  );
  const [viewportIsCompactLandscape, setViewportIsCompactLandscape] =
    useState<boolean>(() =>
      typeof window.matchMedia === "function"
        ? window.matchMedia(COMPACT_LANDSCAPE_MEDIA_QUERY).matches
        : false,
    );
  const resolvedIsCompactLandscape =
    isCompactLandscape ?? viewportIsCompactLandscape;

  const [isDriveSetupSettled, setIsDriveSetupSettled] = useState<boolean>(
    resolvedInitialDriveSetup !== undefined,
  );
  const [isRecentHistorySettled, setIsRecentHistorySettled] = useState<boolean>(
    resolvedInitialRecentHistory !== undefined,
  );
  const [isShelfDataSettled, setIsShelfDataSettled] =
    useState<boolean>(hasSnapshot);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const searchButtonRef = useRef<HTMLButtonElement | null>(null);
  const manageButtonRef = useRef<HTMLButtonElement | null>(null);
  const upLevelButtonRef = useRef<HTMLButtonElement | null>(null);
  const brokenCollectionEditButtonRef = useRef<HTMLButtonElement | null>(null);
  const previewTriggerRef = useRef<HTMLElement | null>(null);
  const mainRef = useRef<HTMLElement | null>(null);
  const isMountedRef = useRef<boolean>(true);
  const pendingEntranceScrollRestoreRef = useRef<boolean>(false);
  const loggedBrokenCollectionKeysRef = useRef<Set<string>>(new Set());
  const secretRootIdsRef = useRef<ReadonlySet<string>>(new Set());
  const secretSeriesIdsRef = useRef<ReadonlySet<string>>(new Set());
  const secretVolumeIdsRef = useRef<ReadonlySet<string>>(new Set());
  const visibleSeriesIdsRef = useRef<ReadonlySet<string>>(new Set());
  const isSearchModalOpenRef = useRef<boolean>(isSearchModalOpen);
  isSearchModalOpenRef.current = isSearchModalOpen;
  const isSavingCollectionRef = useRef<boolean>(isSavingCollection);
  isSavingCollectionRef.current = isSavingCollection;
  const deletingBookmarkIdRef = useRef<string | null>(deletingBookmarkId);
  deletingBookmarkIdRef.current = deletingBookmarkId;
  const rawVisibleVolumesRef =
    useRef<readonly VolumeRecord[]>(rawVisibleVolumes);
  rawVisibleVolumesRef.current = rawVisibleVolumes;
  const activeLoadCoverBuffersRef = useRef<
    Set<Map<string, CoverExtractionVolumeUpdateEvent>>
  >(new Set());
  const prevEntranceBookmarkByIdRef = useRef<
    ReadonlyMap<string, EntranceBookmarkItem>
  >(new Map());

  const isSecretVisible = hasSnapshot
    ? (initialSnapshot.isSecretVisible ?? false)
    : storeIsSecretVisible;
  const effectiveHasEnabledSecret = hasSnapshot
    ? (initialSnapshot.hasSecretRoots ?? false)
    : hasEnabledSecret;
  const showSecretModeBanner = isSecretVisible && effectiveHasEnabledSecret;
  const prevSecretVisibleRef = useRef<boolean>(isSecretVisible);

  const membershipMap = useMemo(
    () => buildMembershipSeriesMap(memberships),
    [memberships],
  );
  const activeRoots = useMemo(
    () =>
      !hasSnapshot && !isSecretVisible
        ? rawActiveRoots.filter((root) => !root.isSecret)
        : rawActiveRoots,
    [hasSnapshot, isSecretVisible, rawActiveRoots],
  );
  const seriesItems = useMemo(() => {
    if (hasSnapshot || isSecretVisible || secretRootIdsRef.current.size === 0) {
      return rawSeriesItems;
    }
    const secretRootIds = secretRootIdsRef.current;
    return rawSeriesItems.filter((item) =>
      item.rootFolderIds.every((id) => !secretRootIds.has(id)),
    );
  }, [hasSnapshot, isSecretVisible, rawSeriesItems]);
  const visibleVolumes = useMemo(() => {
    if (hasSnapshot || isSecretVisible || secretRootIdsRef.current.size === 0) {
      return rawVisibleVolumes;
    }
    const secretRootIds = secretRootIdsRef.current;
    return rawVisibleVolumes.filter(
      (volume) => !secretRootIds.has(volume.rootFolderId),
    );
  }, [hasSnapshot, isSecretVisible, rawVisibleVolumes]);
  const collections = useMemo(() => {
    if (hasSnapshot || isSecretVisible || secretRootIdsRef.current.size === 0) {
      return rawCollections;
    }
    const visibleSeriesIds = new Set(seriesItems.map((item) => item.seriesId));
    return filterCollectionsForVisibility({
      collections: rawCollections,
      membershipMap,
      secretRootIds: secretRootIdsRef.current,
      secretSeriesIds: secretSeriesIdsRef.current,
      visibleSeriesIds,
      isSecretVisible: false,
    });
  }, [
    hasSnapshot,
    isSecretVisible,
    membershipMap,
    rawCollections,
    seriesItems,
  ]);

  const rawActiveViewMode =
    snapshotViewMode ??
    (hasSnapshot ? INITIAL_BOOKSHELF_VIEW_MODE : storeViewMode);
  const activeViewMode =
    !hasSnapshot &&
    !isSecretVisible &&
    rawActiveViewMode.kind === "wing" &&
    secretRootIdsRef.current.has(rawActiveViewMode.rootFolderId)
      ? INITIAL_BOOKSHELF_VIEW_MODE
      : rawActiveViewMode;
  const activeWingNavigation =
    snapshotWingNavigation ??
    (hasSnapshot ? INITIAL_WING_LIBRARY_NAVIGATION : storeWingNavigation);
  const activeSortOrder = snapshotSortOrder ?? storeSortOrder;
  const activeSelectedCollectionId =
    snapshotSelectedCollectionId !== undefined
      ? snapshotSelectedCollectionId
      : storeSelectedCollectionId;
  const activeAppliedFilter = snapshotAppliedFilter ?? storeAppliedFilter;
  const activeSearchDraftFilter =
    snapshotSearchDraftFilter ?? storeSearchDraftFilter;
  const activeWarpHighlightSeriesId =
    snapshotWarpHighlightSeriesId !== undefined
      ? snapshotWarpHighlightSeriesId
      : storeWarpHighlightSeriesId;
  const hasActiveFilter = hasActiveBookshelfFilter(activeAppliedFilter);
  const isEditingSmartCollection = editingSmartCollection !== null;
  const activeModalCriteria = isEditingSmartCollection
    ? editingSmartCriteria
    : activeSearchDraftFilter;
  const previewSeriesItem = useMemo(
    () =>
      previewSeriesId === null
        ? null
        : (seriesItems.find((item) => item.seriesId === previewSeriesId) ??
          null),
    [previewSeriesId, seriesItems],
  );
  const isBookPreviewOpen = previewSeriesItem !== null;
  const isBookPreviewOpenRef = useRef<boolean>(isBookPreviewOpen);
  isBookPreviewOpenRef.current = isBookPreviewOpen;
  const isAnyModalOpen =
    isSearchModalOpen || isCollectionManagerOpen || isBookPreviewOpen;

  const effectiveSyncPhase: DriveSyncUiPhase = hasSnapshot
    ? (initialSnapshot.syncPhase ?? "idle")
    : storeSyncPhase;
  const effectiveLastSyncedAt = hasSnapshot
    ? (initialSnapshot.lastSyncedAt ?? null)
    : storeLastSyncedAt;
  const effectiveLastSyncResult = hasSnapshot
    ? (initialSnapshot.lastSyncResult ?? null)
    : storeLastSyncResult;
  const effectiveSyncErrorMessage = hasSnapshot
    ? (initialSnapshot.syncErrorMessage ?? null)
    : storeSyncErrorMessage;
  const effectiveCoverExtractionState: CoverExtractionProgressSnapshot =
    useMemo(() => {
      if (hasSnapshot) {
        return (
          initialSnapshot.coverExtractionState ??
          INITIAL_COVER_EXTRACTION_SNAPSHOT
        );
      }
      const rawStoreCoverState: CoverExtractionProgressSnapshot = {
        phase: storeCoverPhase,
        totalCount: storeCoverTotalCount,
        readyCount: storeCoverReadyCount,
        pendingCount: storeCoverPendingCount,
        errorCount: storeCoverErrorCount,
        activeVolumeId: storeCoverActiveVolumeId,
        pauseReasons: storeCoverPauseReasons,
      };
      if (effectiveHasEnabledSecret && !isSecretVisible) {
        return deriveVisibleCoverExtractionSnapshot(
          rawStoreCoverState,
          visibleVolumeCoverStatusMap,
          secretVolumeIdsRef.current,
        );
      }
      return rawStoreCoverState;
    }, [
      effectiveHasEnabledSecret,
      hasSnapshot,
      initialSnapshot?.coverExtractionState,
      isSecretVisible,
      storeCoverActiveVolumeId,
      storeCoverErrorCount,
      storeCoverPauseReasons,
      storeCoverPendingCount,
      storeCoverPhase,
      storeCoverReadyCount,
      storeCoverTotalCount,
      visibleVolumeCoverStatusMap,
    ]);
  const isSyncing = effectiveSyncPhase === "syncing";

  const effectiveStorageHealthKind: StorageHealthKind = hasSnapshot
    ? (initialSnapshot.storageHealthState?.healthKind ?? "healthy")
    : storeStorageHealthKind;
  const effectiveStorageErrorCode: string | null = hasSnapshot
    ? (initialSnapshot.storageHealthState?.errorCode ?? null)
    : storeStorageErrorCode;
  const activeStorageError: {
    readonly healthKind: DatabaseOpenFailureHealthKind;
    readonly errorCode: string | null;
  } | null =
    effectiveStorageHealthKind === "db-error" ||
    effectiveStorageHealthKind === "migration-error"
      ? {
          healthKind: effectiveStorageHealthKind,
          errorCode: effectiveStorageErrorCode,
        }
      : shelfLoadError;
  const hasStorageError = activeStorageError !== null;

  const isInitialLoading =
    !isShelfDataSettled || driveSetupState.kind === "loading";
  const effectiveRecoveryLatestBackup = hasSnapshot
    ? (initialSnapshot.cloudBackupRecoveryState?.latestBackup ?? null)
    : recoveryLatestBackup;
  const effectiveRecoveryBackupCount = hasSnapshot
    ? (initialSnapshot.cloudBackupRecoveryState?.backupCount ?? 0)
    : recoveryBackupCount;
  const effectiveRecoveryDismissed = hasSnapshot
    ? (initialSnapshot.cloudBackupRecoveryState?.dismissed ?? false)
    : recoveryDismissed;
  const showCloudBackupRecoveryBanner =
    !hasStorageError &&
    !isInitialLoading &&
    effectiveRecoveryBackupCount > 0 &&
    !effectiveRecoveryDismissed &&
    (hasSnapshot ||
      (rawDbCounts !== null &&
        rawDbCounts.activeRootCount === 0 &&
        rawDbCounts.activeSeriesCount === 0 &&
        authSessionForRecovery?.hasAppDataScope === true));
  const hasVisibleSeries = seriesItems.length > 0;
  const isHiddenSecretOnlyEmpty =
    !isSecretVisible && effectiveHasEnabledSecret && activeRoots.length === 0;
  const isBranchA = !isInitialLoading && hasVisibleSeries;
  const isBranchB =
    !isInitialLoading &&
    !hasStorageError &&
    !hasVisibleSeries &&
    driveSetupState.kind === "ready" &&
    !isHiddenSecretOnlyEmpty;
  const isBranchC =
    !isInitialLoading &&
    !hasStorageError &&
    !hasVisibleSeries &&
    (driveSetupState.kind !== "ready" || isHiddenSecretOnlyEmpty);
  const hasSyncError =
    effectiveSyncErrorMessage !== null && effectiveSyncErrorMessage.length > 0;

  const activeWingRoot = useMemo(
    () =>
      activeViewMode.kind === "wing"
        ? (activeRoots.find(
            (root) => root.folderId === activeViewMode.rootFolderId,
          ) ?? null)
        : null,
    [activeRoots, activeViewMode],
  );
  const currentThemePreset =
    isBranchA && activeViewMode.kind === "wing" && activeWingRoot !== null
      ? activeWingRoot.themePreset
      : DEFAULT_WING_THEME_PRESET;
  const currentThemeMeta = getWingThemePresetMeta(currentThemePreset);
  const activeWingIcon =
    activeWingRoot !== null
      ? getWingIconPresetMeta(activeWingRoot.iconPreset).emoji
      : getWingIconPresetMeta(DEFAULT_WING_ICON_PRESET).emoji;
  const activeWingName =
    activeWingRoot !== null
      ? activeWingRoot.resolvedName
      : activeViewMode.kind === "wing"
        ? activeViewMode.rootFolderId
        : "";

  const searchIndex = useMemo(
    () => buildSeriesSearchIndex(seriesItems),
    [seriesItems],
  );
  const availableTags = useMemo(
    () => collectAvailableTags(seriesItems),
    [seriesItems],
  );
  const evaluatedCollections = useMemo(
    () =>
      collections.map((collection) =>
        evaluateCollectionItem(searchIndex, collection, membershipMap),
      ),
    [collections, membershipMap, searchIndex],
  );
  const wingScopedSeriesItems = useMemo(
    () =>
      activeViewMode.kind === "wing"
        ? seriesItems.filter((item) =>
            item.rootFolderIds.includes(activeViewMode.rootFolderId),
          )
        : seriesItems,
    [activeViewMode, seriesItems],
  );
  const isEntranceView = isBranchA && activeViewMode.kind === "entrance";
  const isWingView = isBranchA && activeViewMode.kind === "wing";
  const isAllFilteredView = isBranchA && activeViewMode.kind === "all-filtered";
  const isEmptyWingView = isWingView && wingScopedSeriesItems.length === 0;
  const isWingKineticView = isWingView && wingScopedSeriesItems.length > 0;

  const wingScopedSearchIndex = useMemo(
    () =>
      activeViewMode.kind === "wing"
        ? buildSeriesSearchIndex(wingScopedSeriesItems)
        : searchIndex,
    [activeViewMode.kind, searchIndex, wingScopedSeriesItems],
  );
  const wingEvaluatedCollections = useMemo(
    () =>
      isAllFilteredView
        ? collections.map((collection) =>
            evaluateCollectionItem(
              wingScopedSearchIndex,
              collection,
              membershipMap,
            ),
          )
        : [],
    [collections, isAllFilteredView, membershipMap, wingScopedSearchIndex],
  );
  const selectedEvaluatedCollection = useMemo(
    () =>
      activeSelectedCollectionId === null
        ? null
        : (wingEvaluatedCollections.find(
            (item) => item.collection.id === activeSelectedCollectionId,
          ) ?? null),
    [activeSelectedCollectionId, wingEvaluatedCollections],
  );
  const selectedCollection = selectedEvaluatedCollection?.collection ?? null;
  const isCollectionFiltered = selectedCollection !== null;
  const displayedSeriesItems = useMemo(
    () =>
      isAllFilteredView
        ? filterSeriesByCollectionAndCriteria(
            wingScopedSearchIndex,
            selectedCollection,
            membershipMap,
            activeAppliedFilter,
            activeSortOrder,
          )
        : [],
    [
      activeAppliedFilter,
      activeSortOrder,
      isAllFilteredView,
      membershipMap,
      selectedCollection,
      wingScopedSearchIndex,
    ],
  );
  const previewSeriesItems = useMemo(
    () =>
      isSearchModalOpen
        ? searchAndSortSeries(searchIndex, activeModalCriteria, activeSortOrder)
        : [],
    [activeModalCriteria, activeSortOrder, isSearchModalOpen, searchIndex],
  );
  const totalVolumeCount = useMemo(
    () => seriesItems.reduce((sum, item) => sum + item.volumeCount, 0),
    [seriesItems],
  );
  const wingScopedTotalVolumeCount = useMemo(
    () =>
      wingScopedSeriesItems.reduce((sum, item) => sum + item.volumeCount, 0),
    [wingScopedSeriesItems],
  );
  const filteredVolumeCount = useMemo(
    () => displayedSeriesItems.reduce((sum, item) => sum + item.volumeCount, 0),
    [displayedSeriesItems],
  );

  const activeWingRootFolderId =
    activeViewMode.kind === "wing" ? activeViewMode.rootFolderId : null;
  const wingLibraryStacks = useMemo(
    () =>
      isWingKineticView
        ? buildWingLibraryStacks({
            wingRootFolderId: activeWingRootFolderId,
            wingSearchIndex: wingScopedSearchIndex,
            collections,
            membershipMap,
            appliedFilter: activeAppliedFilter,
            sortOrder: activeSortOrder,
          })
        : null,
    [
      activeAppliedFilter,
      activeSortOrder,
      activeWingRootFolderId,
      collections,
      isWingKineticView,
      membershipMap,
      wingScopedSearchIndex,
    ],
  );
  const resolvedWingPosition = useMemo(
    () =>
      wingLibraryStacks !== null
        ? resolveActiveWingStackPosition(
            wingLibraryStacks,
            activeWingNavigation,
          )
        : null,
    [activeWingNavigation, wingLibraryStacks],
  );
  const activeWingDepth = resolvedWingPosition?.depth ?? 1;
  const activeWingVisibleStacks = useMemo(
    () => resolvedWingPosition?.visibleStacks ?? [],
    [resolvedWingPosition],
  );
  const activeWingIndex = resolvedWingPosition?.activeIndex ?? 0;
  const activeShelfScrollKey =
    resolvedWingPosition !== null
      ? formatShelfScrollKey(
          resolvedWingPosition.depth,
          resolvedWingPosition.activeStack.id,
          resolvedWingPosition.activeL2ParentStackId,
        )
      : "L1:reading-desk";
  const activeSavedShelfScrollTop =
    activeWingNavigation.shelfScrollPositions[activeShelfScrollKey] ?? 0;
  const prevWingStack =
    resolvedWingPosition !== null
      ? (resolvedWingPosition.visibleStacks[
          resolvedWingPosition.activeIndex - 1
        ] ?? null)
      : null;
  const nextWingStack =
    resolvedWingPosition !== null
      ? (resolvedWingPosition.visibleStacks[
          resolvedWingPosition.activeIndex + 1
        ] ?? null)
      : null;
  const quickRailItems = useMemo(
    () =>
      resolvedWingPosition !== null
        ? resolvedWingPosition.visibleStacks.map((stack) => ({
            id: stack.id,
            code: stack.code,
            title: stack.title,
          }))
        : [],
    [resolvedWingPosition],
  );
  const landscapeSidebarItems = useMemo<
    readonly LibraryLandscapeSidebarStackItem[]
  >(
    () =>
      resolvedWingPosition !== null
        ? resolvedWingPosition.visibleStacks.map((stack) => ({
            id: stack.id,
            title: stack.title,
            badgeLabel:
              stack.kind === "books"
                ? String(stack.items.length)
                : `${stack.children.length}棚`,
          }))
        : [],
    [resolvedWingPosition],
  );
  const isCompactLandscapeWingView =
    resolvedWingPosition !== null && resolvedIsCompactLandscape;

  useEffect(() => {
    if (
      hasSnapshot ||
      resolvedWingPosition === null ||
      !resolvedWingPosition.didFallback
    ) {
      return;
    }
    reconcileWingNavigation({
      activeL1StackId: resolvedWingPosition.activeL1StackId,
      activeL2ParentStackId: resolvedWingPosition.activeL2ParentStackId,
      activeL2StackId: resolvedWingPosition.activeL2StackId,
    });
  }, [hasSnapshot, reconcileWingNavigation, resolvedWingPosition]);

  useEffect(() => {
    if (typeof window.matchMedia !== "function") {
      return;
    }
    const queryList = window.matchMedia("(prefers-reduced-motion: reduce)");
    const handleChange = () => {
      setPrefersReducedMotion(queryList.matches);
    };
    queryList.addEventListener("change", handleChange);
    return () => {
      queryList.removeEventListener("change", handleChange);
    };
  }, []);

  useEffect(() => {
    if (
      isCompactLandscape !== undefined ||
      typeof window.matchMedia !== "function"
    ) {
      return;
    }
    const queryList = window.matchMedia(COMPACT_LANDSCAPE_MEDIA_QUERY);
    const handleChange = () => {
      setViewportIsCompactLandscape(queryList.matches);
    };
    queryList.addEventListener("change", handleChange);
    return () => {
      queryList.removeEventListener("change", handleChange);
    };
  }, [isCompactLandscape]);

  const snapshotEntranceBookmarkItems = initialSnapshot?.entranceBookmarkItems;
  const entranceBookmarkItems = useMemo(() => {
    if (!isEntranceView) {
      return EMPTY_ENTRANCE_BOOKMARK_ITEMS;
    }
    if (snapshotEntranceBookmarkItems !== undefined) {
      return snapshotEntranceBookmarkItems;
    }
    const nextItems = buildEntranceBookmarkItems({
      bookmarks: rawBookmarks,
      visibleVolumes,
      seriesItems,
      activeRoots,
    });
    const prevById = prevEntranceBookmarkByIdRef.current;
    const stabilized = nextItems.map((item) => {
      const prev = prevById.get(item.bookmark.id);
      return prev !== undefined && areEntranceBookmarkItemsEqual(prev, item)
        ? prev
        : item;
    });
    prevEntranceBookmarkByIdRef.current = new Map(
      stabilized.map((item) => [item.bookmark.id, item]),
    );
    return stabilized;
  }, [
    activeRoots,
    isEntranceView,
    rawBookmarks,
    seriesItems,
    snapshotEntranceBookmarkItems,
    visibleVolumes,
  ]);
  const visibleEntranceBookmarkItems = useMemo(
    () =>
      isBookmarkShelfExpanded
        ? entranceBookmarkItems
        : entranceBookmarkItems.slice(0, ENTRANCE_BOOKMARK_DEFAULT_LIMIT),
    [entranceBookmarkItems, isBookmarkShelfExpanded],
  );
  const entranceQuickResume = useMemo(
    () =>
      isEntranceView
        ? resolveEntranceQuickResume(seriesItems, activeRoots)
        : null,
    [activeRoots, isEntranceView, seriesItems],
  );
  const wingGateItems = useMemo(
    () =>
      isEntranceView ? buildLibraryWingGateItems(activeRoots, seriesItems) : [],
    [activeRoots, isEntranceView, seriesItems],
  );
  const pendingViewportVolumeIds = useMemo(() => {
    if (!isBranchA) {
      return [];
    }
    if (activeViewMode.kind === "entrance") {
      return collectPendingVolumeIdsForEntrance(
        visibleEntranceBookmarkItems,
        entranceQuickResume,
        wingGateItems,
      );
    }
    if (resolvedWingPosition !== null) {
      return collectPendingVolumeIdsForActiveStack(
        resolvedWingPosition.activeStack,
      );
    }
    return displayedSeriesItems
      .filter((item) => item.representativeVolume.coverStatus === "pending")
      .map((item) => item.representativeVolume.id);
  }, [
    activeViewMode.kind,
    displayedSeriesItems,
    entranceQuickResume,
    isBranchA,
    resolvedWingPosition,
    visibleEntranceBookmarkItems,
    wingGateItems,
  ]);
  const viewportScanKey =
    resolvedWingPosition !== null
      ? `wing:${activeWingRootFolderId}:L${resolvedWingPosition.depth}:${resolvedWingPosition.activeStack.id}:${activeSortOrder}:${activeVisibleWindowKey}`
      : activeViewMode.kind === "wing"
        ? `wing:${activeViewMode.rootFolderId}`
        : activeViewMode.kind === "entrance"
          ? buildEntranceViewportScanKey(
              visibleEntranceBookmarkItems,
              isBookmarkShelfExpanded,
            )
          : activeViewMode.kind;

  useEffect(() => {
    if (!isEntranceView) {
      setIsBookmarkShelfExpanded(false);
    }
  }, [isEntranceView]);

  useViewportVolumeObserver({
    containerRef: mainRef,
    screenKey: "bookshelf",
    scheduler: coverExtractionScheduler,
    secondaryScheduler: coverBackupScheduler,
    pendingVolumeIds: pendingViewportVolumeIds,
    scanKey: viewportScanKey,
    enabled: !hasSnapshot,
  });

  useEffect(() => {
    if (hasSnapshot) {
      return;
    }
    return coverExtractionScheduler.subscribeVolumeUpdated((event) => {
      for (const buffer of activeLoadCoverBuffersRef.current) {
        buffer.set(event.volumeId, event);
      }
      setVisibleVolumeCoverStatusMap((prev) => {
        const current = prev.get(event.volumeId);
        if (current === undefined || current === event.coverStatus) {
          return prev;
        }
        const next = new Map(prev);
        next.set(event.volumeId, event.coverStatus);
        return next;
      });
      setRawVisibleVolumes((prev) => updateVolumeCoverInList(prev, event));
      setSeriesItems((prev) => {
        let changed = false;
        const next = prev.map((item) => {
          const matchesRep = item.representativeVolume.id === event.volumeId;
          const matchesQuick = item.quickLaunchVolume.id === event.volumeId;
          if (!matchesRep && !matchesQuick) {
            return item;
          }
          changed = true;
          return {
            ...item,
            ...(matchesRep
              ? {
                  representativeVolume: {
                    ...item.representativeVolume,
                    coverStatus: event.coverStatus,
                    coverBlob: event.coverBlob,
                    coverUpdatedAt: event.coverUpdatedAt,
                  },
                }
              : {}),
            ...(matchesQuick
              ? {
                  quickLaunchVolume: {
                    ...item.quickLaunchVolume,
                    coverStatus: event.coverStatus,
                    coverBlob: event.coverBlob,
                    coverUpdatedAt: event.coverUpdatedAt,
                  },
                }
              : {}),
          };
        });
        return changed ? next : prev;
      });
    });
  }, [coverExtractionScheduler, hasSnapshot]);

  useEffect(() => {
    if (hasSnapshot) {
      return;
    }
    return metadataEnrichmentScheduler.subscribeSeriesUpdated((event) => {
      setSeriesItems((prev) => {
        let changed = false;
        const next = prev.map((item) => {
          if (
            item.seriesId !== event.series.id ||
            !hasSeriesMetadataChanged(item, event.series)
          ) {
            return item;
          }
          changed = true;
          return {
            ...item,
            title: event.series.title,
            titleReading: event.series.titleReading,
            authors: event.series.authors,
            publisher: event.series.publisher,
            label: event.series.label,
            tags: event.series.tags,
          };
        });
        return changed ? next : prev;
      });
    });
  }, [hasSnapshot, metadataEnrichmentScheduler]);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    const savedScrollY = useBookshelfUiStateStore.getState().scrollY;
    window.scrollTo(0, savedScrollY);
  }, []);

  useEffect(() => {
    if (
      !isDriveSetupSettled ||
      !isRecentHistorySettled ||
      !isShelfDataSettled
    ) {
      return;
    }
    const savedScrollY = useBookshelfUiStateStore.getState().scrollY;
    window.scrollTo(0, savedScrollY);
    clearScrollY();
  }, [
    clearScrollY,
    isDriveSetupSettled,
    isRecentHistorySettled,
    isShelfDataSettled,
  ]);

  useEffect(() => {
    if (hasSnapshot) {
      return;
    }
    void hydrateLastSyncedAt(driveSyncMetaRepo);
  }, [driveSyncMetaRepo, hasSnapshot, hydrateLastSyncedAt]);

  useEffect(() => {
    setBackBlocked(isSavingCollection || deletingBookmarkId !== null);
    return () => {
      setBackBlocked(false);
    };
  }, [deletingBookmarkId, isSavingCollection, setBackBlocked]);

  useEffect(() => {
    if (hasSnapshot) {
      return;
    }
    const wasVisible = prevSecretVisibleRef.current;
    prevSecretVisibleRef.current = isSecretVisible;
    if (!wasVisible || isSecretVisible) {
      return;
    }
    setIsSearchModalOpen(false);
    setIsCollectionManagerOpen(false);
    setPreviewSeriesId(null);
    setEditingSmartCollection(null);
    setCollectionErrorMessage(null);
    setSmartCollectionErrorMessage(null);
    setBookmarkErrorMessage(null);
    const secretRootIds = secretRootIdsRef.current;
    const secretVolumeIds = secretVolumeIdsRef.current;
    setActiveRoots((prev) => prev.filter((root) => !root.isSecret));
    if (secretRootIds.size > 0) {
      setSeriesItems((prev) =>
        prev.filter((item) =>
          item.rootFolderIds.every((id) => !secretRootIds.has(id)),
        ),
      );
      setRawVisibleVolumes((prev) =>
        prev.filter((volume) => !secretRootIds.has(volume.rootFolderId)),
      );
    }
    if (secretVolumeIds.size > 0) {
      setVisibleVolumeCoverStatusMap((prev) => {
        const next = new Map<string, CoverStatus>();
        for (const [volumeId, status] of prev.entries()) {
          if (!secretVolumeIds.has(volumeId)) {
            next.set(volumeId, status);
          }
        }
        return next;
      });
    }
    const {
      viewMode: currentViewMode,
      appliedFilter: currentAppliedFilter,
      searchDraftFilter: currentSearchDraftFilter,
    } = useBookshelfUiStateStore.getState();
    const isInSecretWing =
      currentViewMode.kind === "wing" &&
      secretRootIds.has(currentViewMode.rootFolderId);
    const hasSecretRootFilter =
      (currentAppliedFilter.rootFolderId !== null &&
        secretRootIds.has(currentAppliedFilter.rootFolderId)) ||
      (currentSearchDraftFilter.rootFolderId !== null &&
        secretRootIds.has(currentSearchDraftFilter.rootFolderId));
    resetStoreSearchFilters();
    if (
      isInSecretWing ||
      currentViewMode.kind === "all-filtered" ||
      hasSecretRootFilter
    ) {
      setStoreSelectedCollectionId(null);
      returnToEntrance();
    }
  }, [
    hasSnapshot,
    isSecretVisible,
    resetStoreSearchFilters,
    returnToEntrance,
    setStoreSelectedCollectionId,
  ]);

  useEffect(() => {
    if (hasSnapshot) {
      return;
    }

    let cancelled = false;

    const loadShelfData = async (): Promise<void> => {
      const bufferedCoverUpdates = new Map<
        string,
        CoverExtractionVolumeUpdateEvent
      >();
      try {
        const activeRootRecords = await driveSyncRootsRepo.listActive();
        const nextHasEnabledSecret = hasEnabledSecretRoot(activeRootRecords);
        const visibleRootRecords = resolveVisibleRoots(
          activeRootRecords,
          isSecretVisible,
        );
        const visibleRootIds = resolveVisibleRootIds(
          activeRootRecords,
          isSecretVisible,
        );
        const secretRootIds = new Set(
          activeRootRecords
            .filter((root) => root.isSecret === 1)
            .map((root) => root.folderId),
        );
        const enabledRootOptions: readonly BookshelfRootOption[] =
          visibleRootRecords.map((root) => ({
            folderId: root.folderId,
            folderName: root.folderName,
            displayName: root.displayName,
            resolvedName: resolveWingDisplayName(root),
            iconPreset: root.iconPreset,
            themePreset: root.themePreset,
            isSecret: root.isSecret === 1,
          }));
        const disabledSecretRootIds = new Set(
          activeRootRecords
            .filter((root) => root.isSecret === 1 && root.enabled === 0)
            .map((root) => root.folderId),
        );
        const extraSecretRootIds = isSecretVisible
          ? disabledSecretRootIds
          : secretRootIds;
        activeLoadCoverBuffersRef.current.add(bufferedCoverUpdates);
        const [
          loadedVisibleVolumes,
          extraSecretVolumes,
          seriesList,
          activeCollections,
          activeMemberships,
          activeBookmarks,
        ] = await Promise.all([
          volumesRepo.listVisibleByEnabledRoots(visibleRootIds),
          extraSecretRootIds.size > 0
            ? volumesRepo.listVisibleByEnabledRoots(extraSecretRootIds)
            : Promise.resolve([]),
          seriesRepo.listActive(),
          collectionsRepo.listActiveCollections(),
          collectionsRepo.listActiveMemberships(),
          bookmarksRepo.listActive().catch((error: unknown) => {
            if (!cancelled) {
              diagnosticLogger.warn(
                "bookshelf",
                "しおりデータの読み込みに失敗しました",
                formatErrorMessage(error),
              );
            }
            return [] as readonly BookmarkRecord[];
          }),
        ]);
        const volumeIds = new Set(
          loadedVisibleVolumes.map((volume) => volume.id),
        );
        const progressByVolumeId =
          await readingProgressRepo.listByVolumeIds(volumeIds);

        if (cancelled) {
          return;
        }
        const mergedVisibleVolumes = mergeBufferedCoverUpdates(
          loadedVisibleVolumes,
          bufferedCoverUpdates,
        );
        const visibleSeriesIds = new Set(
          mergedVisibleVolumes.map((volume) => volume.seriesId),
        );
        const loadedSecretVolumes = isSecretVisible
          ? [
              ...mergedVisibleVolumes.filter((volume) =>
                secretRootIds.has(volume.rootFolderId),
              ),
              ...extraSecretVolumes,
            ]
          : extraSecretVolumes;
        const secretSeriesIds = new Set(
          loadedSecretVolumes.map((volume) => volume.seriesId),
        );
        const secretVolumeIds = new Set(
          loadedSecretVolumes.map((volume) => volume.id),
        );
        const rawMembershipMap = buildMembershipSeriesMap(activeMemberships);
        const visibleCollections = filterCollectionsForVisibility({
          collections: activeCollections,
          membershipMap: rawMembershipMap,
          secretRootIds,
          secretSeriesIds,
          visibleSeriesIds,
          isSecretVisible,
        });
        secretRootIdsRef.current = secretRootIds;
        secretSeriesIdsRef.current = secretSeriesIds;
        secretVolumeIdsRef.current = secretVolumeIds;
        visibleSeriesIdsRef.current = visibleSeriesIds;
        logBrokenSmartCollections(
          visibleCollections,
          loggedBrokenCollectionKeysRef.current,
        );
        const stabilizedVisibleVolumes = reuseUnchangedCoverBlobs(
          rawVisibleVolumesRef.current,
          mergedVisibleVolumes,
        );
        rawVisibleVolumesRef.current = stabilizedVisibleVolumes;
        setRawDbCounts({
          activeRootCount: activeRootRecords.length,
          activeSeriesCount: seriesList.length,
        });
        setHasEnabledSecret(nextHasEnabledSecret);
        setActiveRoots(enabledRootOptions);
        setRawVisibleVolumes(stabilizedVisibleVolumes);
        setRawBookmarks(activeBookmarks);
        setBookmarkErrorMessage(null);
        setVisibleVolumeCoverStatusMap(
          new Map(
            stabilizedVisibleVolumes.map((volume) => [
              volume.id,
              volume.coverStatus,
            ]),
          ),
        );
        setCollections(visibleCollections);
        setMemberships(activeMemberships);
        const {
          viewMode: currentViewMode,
          appliedFilter: currentAppliedFilter,
          searchDraftFilter: currentSearchDraftFilter,
          hasSearchDraftEdits: currentHasSearchDraftEdits,
          selectedCollectionId: currentSelectedCollectionId,
        } = useBookshelfUiStateStore.getState();
        if (
          currentSelectedCollectionId !== null &&
          !visibleCollections.some(
            (collection) => collection.id === currentSelectedCollectionId,
          )
        ) {
          setStoreSelectedCollectionId(null);
        }
        if (
          currentViewMode.kind === "wing" &&
          !visibleRootIds.has(currentViewMode.rootFolderId)
        ) {
          returnToEntrance();
        } else {
          const normalizedAppliedFilter = normalizeExpiredRootFilter(
            currentAppliedFilter,
            visibleRootIds,
          );
          if (normalizedAppliedFilter !== null) {
            setStoreAppliedFilter(normalizedAppliedFilter);
          }
          const normalizedSearchDraftFilter = normalizeExpiredRootFilter(
            currentSearchDraftFilter,
            visibleRootIds,
          );
          if (normalizedSearchDraftFilter !== null) {
            setStoreSearchDraftFilter(normalizedSearchDraftFilter, {
              markEdited: currentHasSearchDraftEdits,
            });
          }
        }
        setSeriesItems(
          buildBookshelfSeriesItems({
            seriesList,
            visibleVolumes: stabilizedVisibleVolumes,
            progressByVolumeId,
            hiddenVolumeSeriesIds: isSecretVisible
              ? undefined
              : secretSeriesIds,
          }),
        );
        setShelfLoadError(null);
        setIsShelfDataSettled(true);
      } catch (error: unknown) {
        if (cancelled) {
          return;
        }
        const classified = classifyDatabaseOpenError(error);
        diagnosticLogger.error(
          "storage",
          `仮想本棚データの読み込みに失敗しました (kind=${classified.healthKind}, code=${classified.errorCode})`,
        );
        setShelfLoadError(classified);
        setIsShelfDataSettled(true);
      } finally {
        activeLoadCoverBuffersRef.current.delete(bufferedCoverUpdates);
      }
    };

    void loadShelfData();

    return () => {
      cancelled = true;
    };
  }, [
    bookmarksRepo,
    collectionsRepo,
    completedSyncCount,
    driveSyncRootsRepo,
    hasSnapshot,
    isSecretVisible,
    readingProgressRepo,
    returnToEntrance,
    seriesRepo,
    setStoreAppliedFilter,
    setStoreSearchDraftFilter,
    setStoreSelectedCollectionId,
    volumesRepo,
  ]);

  useEffect(() => {
    if (resolvedInitialRecentHistory !== undefined) {
      return;
    }

    let cancelled = false;
    void readingProgressRepo
      .listRecentLocal(RECENT_LOCAL_HISTORY_DEFAULT_LIMIT)
      .then((items) => {
        if (!cancelled) {
          setRecentHistory(items);
          setIsRecentHistorySettled(true);
        }
      })
      .catch((error: unknown) => {
        if (!cancelled) {
          diagnosticLogger.warn(
            "bookshelf",
            "最近の閲覧履歴の取得に失敗しました",
            formatErrorMessage(error),
          );
          setIsRecentHistorySettled(true);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [readingProgressRepo, resolvedInitialRecentHistory]);

  useEffect(() => {
    if (resolvedInitialDriveSetup !== undefined) {
      setDriveSetupState(resolvedInitialDriveSetup);
      setIsDriveSetupSettled(true);
      return;
    }

    let isActive = true;
    let resolutionEpoch = 0;

    const resolveSetupForSession = async (
      session: GoogleAuthSession | null,
    ): Promise<void> => {
      resolutionEpoch += 1;
      const currentEpoch = resolutionEpoch;

      if (session === null) {
        syncRecoveryStateForSession(null);
        setAuthSessionForRecovery(null);
        setDriveSetupState({ kind: "unauthenticated" });
        setIsDriveSetupSettled(true);
        return;
      }

      syncRecoveryStateForSession(session);
      setAuthSessionForRecovery({
        email: session.email,
        hasAppDataScope: session.hasAppDataScope,
      });

      try {
        const enabledCount = await driveSyncRootsRepo.countEnabled();
        if (!isActive || currentEpoch !== resolutionEpoch) {
          return;
        }
        setDriveSetupState(
          enabledCount > 0
            ? { kind: "ready" }
            : { kind: "no-roots", email: session.email },
        );
        setIsDriveSetupSettled(true);
      } catch (error: unknown) {
        if (!isActive || currentEpoch !== resolutionEpoch) {
          return;
        }
        diagnosticLogger.warn(
          "bookshelf",
          "Google Drive 連携状態の確認に失敗しました",
          formatErrorMessage(error),
        );
        setDriveSetupState({ kind: "no-roots", email: session.email });
        setIsDriveSetupSettled(true);
      }
    };

    const unsubscribe = googleAuthBridge.subscribeSession((nextSession) => {
      void resolveSetupForSession(nextSession);
    });

    const cachedSession = googleAuthBridge.getCachedSession();
    if (cachedSession !== null) {
      void resolveSetupForSession(cachedSession);
    } else {
      const initialEpoch = resolutionEpoch;
      void googleAuthBridge
        .getSession()
        .then((session) => {
          if (!isActive || resolutionEpoch !== initialEpoch) {
            return;
          }
          return resolveSetupForSession(session);
        })
        .catch((error: unknown) => {
          if (!isActive || resolutionEpoch !== initialEpoch) {
            return;
          }
          diagnosticLogger.warn(
            "bookshelf",
            "Google セッションの確認に失敗しました",
            formatErrorMessage(error),
          );
          syncRecoveryStateForSession(null);
          setAuthSessionForRecovery(null);
          setDriveSetupState({ kind: "unauthenticated" });
          setIsDriveSetupSettled(true);
        });
    }

    return () => {
      isActive = false;
      unsubscribe();
    };
  }, [driveSyncRootsRepo, googleAuthBridge, resolvedInitialDriveSetup]);

  useEffect(() => {
    if (
      hasSnapshot ||
      hasStorageError ||
      !isShelfDataSettled ||
      !isDriveSetupSettled ||
      driveSetupState.kind === "loading" ||
      rawDbCounts === null ||
      rawDbCounts.activeRootCount > 0 ||
      rawDbCounts.activeSeriesCount > 0 ||
      authSessionForRecovery === null ||
      !authSessionForRecovery.hasAppDataScope
    ) {
      return;
    }

    const checkKey = `${authSessionForRecovery.email}:appdata`;
    if (useCloudBackupStateStore.getState().recoveryCheckKey === checkKey) {
      return;
    }

    let cancelled = false;
    const controller = new AbortController();

    void driveAppDataClient
      .listBackups(controller.signal)
      .then((backups) => {
        if (cancelled) {
          return;
        }
        useCloudBackupStateStore.getState().setRecoveryProbeResult({
          checkKey,
          latestBackup: backups[0] ?? null,
          backupCount: backups.length,
        });
      })
      .catch((error: unknown) => {
        if (cancelled || isAbortError(error)) {
          return;
        }
        const code =
          error instanceof CloudBackupError ? error.code : "NETWORK_ERROR";
        diagnosticLogger.warn(
          "backup",
          "Recovery backup probe failed",
          `errorCode=${code}`,
        );
        useCloudBackupStateStore.getState().setRecoveryProbeResult({
          checkKey,
          latestBackup: null,
          backupCount: 0,
        });
      });

    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [
    authSessionForRecovery,
    driveAppDataClient,
    driveSetupState.kind,
    hasSnapshot,
    hasStorageError,
    isDriveSetupSettled,
    isShelfDataSettled,
    rawDbCounts,
  ]);

  const handleOpenSettings = useCallback(() => {
    if (deletingBookmarkIdRef.current !== null) {
      return;
    }
    saveScrollY(window.scrollY);
    navigate(SETTINGS_ROUTE.path);
  }, [navigate, saveScrollY]);

  const handleOpenCloudBackupRestore = useCallback(() => {
    if (deletingBookmarkIdRef.current !== null) {
      return;
    }
    useSettingsNavigationIntentStore
      .getState()
      .setPendingSection("cloud-backup");
    handleOpenSettings();
  }, [handleOpenSettings]);

  const handleSyncDrive = useCallback(() => {
    if (driveSetupState.kind !== "ready") {
      return;
    }
    void runDriveSync({ driveSyncEngine });
  }, [driveSetupState.kind, driveSyncEngine, runDriveSync]);

  const handleEnterWing = useCallback(
    (folderId: string) => {
      if (deletingBookmarkIdRef.current !== null) {
        return;
      }
      saveScrollY(window.scrollY);
      setBookmarkErrorMessage(null);
      setSnapshotViewMode(undefined);
      setSnapshotWingNavigation(undefined);
      setSnapshotAppliedFilter(undefined);
      setSnapshotSearchDraftFilter(undefined);
      enterWing(folderId);
      window.scrollTo(0, 0);
    },
    [enterWing, saveScrollY],
  );

  const handleReturnToEntrance = useCallback(() => {
    pendingEntranceScrollRestoreRef.current = true;
    setBookmarkErrorMessage(null);
    setSnapshotViewMode(undefined);
    setSnapshotWingNavigation(undefined);
    setSnapshotAppliedFilter(undefined);
    setSnapshotSearchDraftFilter(undefined);
    returnToEntrance();
  }, [returnToEntrance]);

  useLayoutEffect(() => {
    if (!isEntranceView || !pendingEntranceScrollRestoreRef.current) {
      return;
    }
    pendingEntranceScrollRestoreRef.current = false;
    window.scrollTo(0, useBookshelfUiStateStore.getState().entranceScrollY);
  }, [isEntranceView]);

  const handleSelectStack = useCallback(
    (stackId: string) => {
      setSnapshotWingNavigation(undefined);
      if (activeWingDepth === 2) {
        selectL2Stack(stackId);
        return;
      }
      selectL1Stack(stackId as LibraryL1StackId);
    },
    [activeWingDepth, selectL1Stack, selectL2Stack],
  );

  const handleStepStack = useCallback(
    (delta: -1 | 1) => {
      const nextStack = activeWingVisibleStacks[activeWingIndex + delta];
      if (nextStack === undefined) {
        return;
      }
      handleSelectStack(nextStack.id);
    },
    [activeWingIndex, activeWingVisibleStacks, handleSelectStack],
  );

  const handleStepPrevStack = useCallback(() => {
    handleStepStack(-1);
  }, [handleStepStack]);

  const handleStepNextStack = useCallback(() => {
    handleStepStack(1);
  }, [handleStepStack]);

  const handleDiveIntoSubBay = useCallback(
    (parentStackId: LibraryL1StackId, l2StackId: string) => {
      setSnapshotWingNavigation(undefined);
      diveIntoL2Stack(parentStackId, l2StackId);
    },
    [diveIntoL2Stack],
  );

  const handleRiseToL1 = useCallback(() => {
    setSnapshotWingNavigation(undefined);
    riseToL1Stack();
  }, [riseToL1Stack]);

  const handleRiseToWingRoot = useCallback(() => {
    setSnapshotWingNavigation(undefined);
    selectL1Stack("reading-desk");
  }, [selectL1Stack]);

  const handleShelfScrollTopChange = useCallback(
    (scrollTop: number) => {
      setSnapshotWingNavigation(undefined);
      saveShelfScrollTop(activeShelfScrollKey, scrollTop);
    },
    [activeShelfScrollKey, saveShelfScrollTop],
  );

  const handleChangeSortOrder = useCallback(
    (nextOrder: BookshelfSortOrder) => {
      setSnapshotSortOrder(undefined);
      setStoreSortOrder(nextOrder);
    },
    [setStoreSortOrder],
  );

  const handleOpenSeriesDetail = useCallback(
    (seriesId: string) => {
      if (deletingBookmarkIdRef.current !== null) {
        return;
      }
      saveScrollY(window.scrollY);
      clearSeriesDetailScroll();
      navigate(buildSeriesDetailPath(seriesId));
    },
    [clearSeriesDetailScroll, navigate, saveScrollY],
  );

  const handleRetryFailedCovers = useCallback(() => {
    void coverExtractionScheduler.retryFailedCovers();
  }, [coverExtractionScheduler]);

  const pauseBackgroundTasksForReader = useCallback(() => {
    coverExtractionScheduler.pause("reader");
    metadataRequestController.pause("reader");
    metadataEnrichmentScheduler.pause("reader");
    cloudBackupScheduler.pause("reader");
    coverBackupScheduler.pause("reader");
  }, [
    cloudBackupScheduler,
    coverBackupScheduler,
    coverExtractionScheduler,
    metadataEnrichmentScheduler,
    metadataRequestController,
  ]);

  const handleQuickRead = useCallback(
    (seriesId: string, volumeId: string) => {
      if (deletingBookmarkIdRef.current !== null) {
        return;
      }
      saveScrollY(window.scrollY);
      pauseBackgroundTasksForReader();
      navigate(buildReaderVolumePath(volumeId), {
        readerOrigin: "bookshelf",
        seriesId,
      });
    },
    [navigate, pauseBackgroundTasksForReader, saveScrollY],
  );

  const handleOpenEntranceBookmark = useCallback(
    (item: EntranceBookmarkItem) => {
      if (deletingBookmarkIdRef.current !== null) {
        return;
      }
      saveScrollY(window.scrollY);
      pauseBackgroundTasksForReader();
      useReaderNavigationIntentStore
        .getState()
        .setBookmarkJumpIntent(item.volume.id, item.bookmark.pageIndex);
      navigate(buildReaderVolumePath(item.volume.id), {
        readerOrigin: "bookshelf",
        seriesId: item.seriesId,
      });
    },
    [navigate, pauseBackgroundTasksForReader, saveScrollY],
  );

  const handleDeleteEntranceBookmark = useCallback(
    async (bookmarkId: string) => {
      if (deletingBookmarkIdRef.current !== null) {
        return;
      }
      deletingBookmarkIdRef.current = bookmarkId;
      setDeletingBookmarkId(bookmarkId);
      setBookmarkErrorMessage(null);
      try {
        await bookmarksRepo.softDeleteBookmark(bookmarkId);
        cloudBackupScheduler.notifyDataChanged();
        if (isMountedRef.current) {
          setRawBookmarks((prev) =>
            prev.filter((bookmark) => bookmark.id !== bookmarkId),
          );
        }
      } catch (error: unknown) {
        if (!isMountedRef.current) {
          return;
        }
        diagnosticLogger.warn(
          "bookshelf",
          BOOKMARK_DELETE_ERROR_MESSAGE,
          formatErrorMessage(error),
        );
        setBookmarkErrorMessage(BOOKMARK_DELETE_ERROR_MESSAGE);
      } finally {
        deletingBookmarkIdRef.current = null;
        if (isMountedRef.current) {
          setDeletingBookmarkId(null);
        }
      }
    },
    [bookmarksRepo, cloudBackupScheduler],
  );

  const handleOpenSearch = useCallback(() => {
    if (
      isSavingCollectionRef.current ||
      deletingBookmarkIdRef.current !== null
    ) {
      return;
    }
    setPreviewSeriesId(null);
    setIsCollectionManagerOpen(false);
    setEditingSmartCollection(null);
    setSmartCollectionErrorMessage(null);
    if (!useBookshelfUiStateStore.getState().hasSearchDraftEdits) {
      const defaultRootFolderId =
        activeViewMode.kind === "wing" ? activeViewMode.rootFolderId : null;
      setSnapshotSearchDraftFilter(undefined);
      setStoreSearchDraftFilter(
        {
          ...activeAppliedFilter,
          rootFolderId: defaultRootFolderId,
        },
        { markEdited: false },
      );
    }
    setIsSearchModalOpen(true);
  }, [activeAppliedFilter, activeViewMode, setStoreSearchDraftFilter]);

  const handleCloseSearch = useCallback(() => {
    if (isSavingCollectionRef.current) {
      return;
    }
    setIsSearchModalOpen(false);
    setEditingSmartCollection(null);
    setSmartCollectionErrorMessage(null);
  }, []);

  const handleChangeModalCriteria = useCallback(
    (nextCriteria: BookshelfFilterCriteria) => {
      if (isEditingSmartCollection) {
        setEditingSmartCriteria(nextCriteria);
        return;
      }
      setSnapshotSearchDraftFilter(undefined);
      setStoreSearchDraftFilter(nextCriteria, { markEdited: true });
    },
    [isEditingSmartCollection, setStoreSearchDraftFilter],
  );

  const handleResetModalCriteria = useCallback(() => {
    if (isEditingSmartCollection) {
      setEditingSmartCriteria(EMPTY_BOOKSHELF_FILTER_CRITERIA);
      return;
    }
    setSnapshotSearchDraftFilter(undefined);
    setStoreSearchDraftFilter(EMPTY_BOOKSHELF_FILTER_CRITERIA, {
      markEdited: false,
    });
  }, [isEditingSmartCollection, setStoreSearchDraftFilter]);

  const handleApplySearchFilter = useCallback(() => {
    if (activeViewMode.kind === "entrance") {
      saveScrollY(window.scrollY);
    }
    setSnapshotViewMode(undefined);
    setSnapshotWingNavigation(undefined);
    setSnapshotAppliedFilter(undefined);
    setSnapshotSearchDraftFilter(undefined);
    if (activeSearchDraftFilter.rootFolderId !== null) {
      enterWing(activeSearchDraftFilter.rootFolderId, activeSearchDraftFilter);
    } else {
      enterAllFiltered(
        activeSearchDraftFilter,
        activeViewMode.kind === "entrance",
      );
    }
    setIsSearchModalOpen(false);
    window.scrollTo(0, 0);
  }, [
    activeSearchDraftFilter,
    activeViewMode.kind,
    enterAllFiltered,
    enterWing,
    saveScrollY,
  ]);

  const handleClearFilter = useCallback(() => {
    setSnapshotAppliedFilter(undefined);
    setSnapshotSearchDraftFilter(undefined);
    resetStoreSearchFilters();
    if (
      activeViewMode.kind === "all-filtered" &&
      activeViewMode.returnToEntranceOnClear
    ) {
      handleReturnToEntrance();
    }
  }, [activeViewMode, handleReturnToEntrance, resetStoreSearchFilters]);

  const handleSelectCollection = useCallback(
    (collectionId: string | null) => {
      setSnapshotSelectedCollectionId(undefined);
      setStoreSelectedCollectionId(collectionId);
    },
    [setStoreSelectedCollectionId],
  );

  const handleOpenCollectionManager = useCallback(() => {
    if (isSavingCollectionRef.current) {
      return;
    }
    setPreviewSeriesId(null);
    setIsSearchModalOpen(false);
    setEditingSmartCollection(null);
    setCollectionErrorMessage(null);
    setIsCollectionManagerOpen(true);
  }, []);

  const handleCloseCollectionManager = useCallback(() => {
    if (isSavingCollectionRef.current) {
      return;
    }
    setIsCollectionManagerOpen(false);
    setCollectionErrorMessage(null);
  }, []);

  const handleStartEditSmartFilter = useCallback(
    (collectionId: string, origin: "manager" | "broken-empty") => {
      const target = evaluatedCollections.find(
        (item) =>
          item.collection.id === collectionId &&
          item.collection.kind === "smart",
      );
      if (!target) {
        return;
      }
      setIsCollectionManagerOpen(false);
      setCollectionErrorMessage(null);
      setSmartCollectionErrorMessage(null);
      setSmartEditOrigin(origin);
      setEditingSmartCollection({
        id: target.collection.id,
        name: target.collection.name,
      });
      setEditingSmartCriteria(
        target.parsedCriteria ?? EMPTY_BOOKSHELF_FILTER_CRITERIA,
      );
      setIsSearchModalOpen(true);
    },
    [evaluatedCollections],
  );

  const handleStartEditSmartFilterFromManager = useCallback(
    (collectionId: string) => {
      handleStartEditSmartFilter(collectionId, "manager");
    },
    [handleStartEditSmartFilter],
  );

  const handleStartEditBrokenSmartFilter = useCallback(
    (collectionId: string) => {
      handleStartEditSmartFilter(collectionId, "broken-empty");
    },
    [handleStartEditSmartFilter],
  );

  const refreshCollectionsState = useCallback(async (): Promise<void> => {
    const [nextCollections, nextMemberships] = await Promise.all([
      collectionsRepo.listActiveCollections(),
      collectionsRepo.listActiveMemberships(),
    ]);
    if (!isMountedRef.current) {
      return;
    }
    const visibleCollections = filterCollectionsForVisibility({
      collections: nextCollections,
      membershipMap: buildMembershipSeriesMap(nextMemberships),
      secretRootIds: secretRootIdsRef.current,
      secretSeriesIds: secretSeriesIdsRef.current,
      visibleSeriesIds: visibleSeriesIdsRef.current,
      isSecretVisible,
    });
    setCollections(visibleCollections);
    setMemberships(nextMemberships);
  }, [collectionsRepo, isSecretVisible]);

  const runCollectionMutation = useCallback(
    async (
      operation: () => Promise<void>,
      onError: (message: string) => void,
      warnMessage: string,
    ): Promise<void> => {
      if (isSavingCollectionRef.current) {
        return;
      }
      isSavingCollectionRef.current = true;
      setIsSavingCollection(true);
      try {
        await operation();
      } catch (error: unknown) {
        if (isMountedRef.current) {
          const message = formatErrorMessage(error);
          diagnosticLogger.warn("bookshelf", warnMessage, message);
          onError(message);
          throw error;
        }
      } finally {
        if (isMountedRef.current) {
          isSavingCollectionRef.current = false;
          setIsSavingCollection(false);
        }
      }
    },
    [],
  );

  const handleCreateManualCollection = useCallback(
    (name: string) =>
      runCollectionMutation(
        async () => {
          setCollectionErrorMessage(null);
          await collectionsRepo.createManualCollection(name);
          cloudBackupScheduler.notifyDataChanged();
          await refreshCollectionsState();
        },
        setCollectionErrorMessage,
        "手動コレクションの作成に失敗しました",
      ),
    [
      cloudBackupScheduler,
      collectionsRepo,
      refreshCollectionsState,
      runCollectionMutation,
    ],
  );

  const handleRenameCollection = useCallback(
    (id: string, name: string) =>
      runCollectionMutation(
        async () => {
          setCollectionErrorMessage(null);
          await collectionsRepo.renameCollection(id, name);
          cloudBackupScheduler.notifyDataChanged();
          await refreshCollectionsState();
        },
        setCollectionErrorMessage,
        "コレクション名の変更に失敗しました",
      ),
    [
      cloudBackupScheduler,
      collectionsRepo,
      refreshCollectionsState,
      runCollectionMutation,
    ],
  );

  const handleMoveCollectionOrder = useCallback(
    (id: string, direction: "up" | "down") =>
      runCollectionMutation(
        async () => {
          setCollectionErrorMessage(null);
          await collectionsRepo.moveCollectionOrder(id, direction);
          cloudBackupScheduler.notifyDataChanged();
          await refreshCollectionsState();
        },
        setCollectionErrorMessage,
        "コレクションの並び替えに失敗しました",
      ),
    [
      cloudBackupScheduler,
      collectionsRepo,
      refreshCollectionsState,
      runCollectionMutation,
    ],
  );

  const handleDeleteCollection = useCallback(
    (id: string) =>
      runCollectionMutation(
        async () => {
          setCollectionErrorMessage(null);
          await collectionsRepo.softDeleteCollection(id);
          cloudBackupScheduler.notifyDataChanged();
          await refreshCollectionsState();
          if (isMountedRef.current && activeSelectedCollectionId === id) {
            setSnapshotSelectedCollectionId(undefined);
            setStoreSelectedCollectionId(null);
          }
        },
        setCollectionErrorMessage,
        "コレクションの削除に失敗しました",
      ),
    [
      activeSelectedCollectionId,
      cloudBackupScheduler,
      collectionsRepo,
      refreshCollectionsState,
      runCollectionMutation,
      setStoreSelectedCollectionId,
    ],
  );

  const handleSaveAsSmartCollection = useCallback(
    (name: string) =>
      runCollectionMutation(
        async () => {
          setSmartCollectionErrorMessage(null);
          await collectionsRepo.createSmartCollection(
            name,
            activeSearchDraftFilter,
          );
          cloudBackupScheduler.notifyDataChanged();
          await refreshCollectionsState();
          if (isMountedRef.current) {
            setIsSearchModalOpen(false);
          }
        },
        setSmartCollectionErrorMessage,
        "スマートコレクションの作成に失敗しました",
      ),
    [
      activeSearchDraftFilter,
      cloudBackupScheduler,
      collectionsRepo,
      refreshCollectionsState,
      runCollectionMutation,
    ],
  );

  const handleUpdateSmartCollection = useCallback(
    () =>
      runCollectionMutation(
        async () => {
          setSmartCollectionErrorMessage(null);
          await collectionsRepo.updateSmartCollectionFilter(
            editingSmartCollection!.id,
            editingSmartCriteria,
          );
          cloudBackupScheduler.notifyDataChanged();
          await refreshCollectionsState();
          if (isMountedRef.current) {
            setIsSearchModalOpen(false);
            setEditingSmartCollection(null);
          }
        },
        setSmartCollectionErrorMessage,
        "スマートコレクションの条件更新に失敗しました",
      ),
    [
      cloudBackupScheduler,
      collectionsRepo,
      editingSmartCollection,
      editingSmartCriteria,
      refreshCollectionsState,
      runCollectionMutation,
    ],
  );

  const handleOpenSeriesDetailFromSearch = useCallback(
    (seriesId: string) => {
      setIsSearchModalOpen(false);
      setEditingSmartCollection(null);
      handleOpenSeriesDetail(seriesId);
    },
    [handleOpenSeriesDetail],
  );

  const handleQuickReadFromSearch = useCallback(
    (seriesId: string, volumeId: string) => {
      setIsSearchModalOpen(false);
      setEditingSmartCollection(null);
      handleQuickRead(seriesId, volumeId);
    },
    [handleQuickRead],
  );

  const handleSelectShelfBook = useCallback(
    (seriesId: string, triggerElement?: HTMLElement | null) => {
      previewTriggerRef.current =
        triggerElement ??
        (document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null);
      setSnapshotWarpHighlightSeriesId(undefined);
      clearWarpHighlight();
      setPreviewSeriesId(seriesId);
    },
    [clearWarpHighlight],
  );

  const handleCloseBookPreview = useCallback(() => {
    setPreviewSeriesId(null);
  }, []);

  const handleOpenSeriesDetailFromPreview = useCallback(
    (seriesId: string) => {
      setPreviewSeriesId(null);
      handleOpenSeriesDetail(seriesId);
    },
    [handleOpenSeriesDetail],
  );

  const handleQuickReadFromPreview = useCallback(
    (seriesId: string, volumeId: string) => {
      setPreviewSeriesId(null);
      handleQuickRead(seriesId, volumeId);
    },
    [handleQuickRead],
  );

  const handleWarpToShelf = useCallback(
    (target: SearchWarpTarget) => {
      if (activeViewMode.kind === "entrance") {
        saveScrollY(window.scrollY);
      }
      setSnapshotViewMode(undefined);
      setSnapshotWingNavigation(undefined);
      setSnapshotAppliedFilter(undefined);
      setSnapshotSearchDraftFilter(undefined);
      setSnapshotWarpHighlightSeriesId(undefined);
      setIsSearchModalOpen(false);
      setEditingSmartCollection(null);
      setPreviewSeriesId(null);
      warpToShelf({
        rootFolderId: target.wingRootFolderId,
        l1StackId: target.l1StackId,
        l2StackId: target.l2StackId,
        seriesId: target.seriesId,
      });
      window.scrollTo(0, 0);
    },
    [activeViewMode.kind, saveScrollY, warpToShelf],
  );

  const handleCloseActiveModal = useCallback(() => {
    if (isSavingCollectionRef.current) {
      return;
    }
    if (isSearchModalOpenRef.current) {
      handleCloseSearch();
      return;
    }
    if (isBookPreviewOpenRef.current) {
      handleCloseBookPreview();
      return;
    }
    handleCloseCollectionManager();
  }, [handleCloseBookPreview, handleCloseCollectionManager, handleCloseSearch]);

  useEffect(() => {
    if (!isAnyModalOpen) {
      onRegisterModalBack?.(null);
      return;
    }
    onRegisterModalBack?.(handleCloseActiveModal);
    return () => {
      onRegisterModalBack?.(null);
    };
  }, [handleCloseActiveModal, isAnyModalOpen, onRegisterModalBack]);

  const canReturnToEntrance = isBranchA && activeViewMode.kind !== "entrance";

  const handleLayerBack = useCallback(() => {
    if (isWingKineticView && activeWingDepth === 2) {
      handleRiseToL1();
      return;
    }
    handleReturnToEntrance();
  }, [
    activeWingDepth,
    handleReturnToEntrance,
    handleRiseToL1,
    isWingKineticView,
  ]);

  useEffect(() => {
    if (!canReturnToEntrance) {
      onRegisterLayerBack?.(null);
      return;
    }
    onRegisterLayerBack?.(handleLayerBack);
    return () => {
      onRegisterLayerBack?.(null);
    };
  }, [canReturnToEntrance, handleLayerBack, onRegisterLayerBack]);

  useEffect(() => {
    if (!canReturnToEntrance || isAnyModalOpen) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.isComposing || isFormInputTarget(event.target)) {
        return;
      }
      if (event.key === "Escape") {
        event.preventDefault();
        handleLayerBack();
        return;
      }
      if (
        !isWingKineticView ||
        event.altKey ||
        event.ctrlKey ||
        event.metaKey
      ) {
        return;
      }
      if (event.key === "ArrowLeft") {
        event.preventDefault();
        handleStepStack(-1);
        return;
      }
      if (event.key === "ArrowRight") {
        event.preventDefault();
        handleStepStack(1);
      }
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [
    canReturnToEntrance,
    handleLayerBack,
    handleStepStack,
    isAnyModalOpen,
    isWingKineticView,
  ]);

  const handleOpenLocalZip = useCallback(() => {
    if (deletingBookmarkIdRef.current !== null) {
      return;
    }
    (fileInputRef.current as HTMLInputElement).click();
  }, []);

  const handleSelectedFile = useCallback(
    (file: File | undefined) => {
      if (deletingBookmarkIdRef.current !== null) {
        return;
      }
      if (!file) {
        return;
      }

      if (!isSupportedArchiveFile(file.name)) {
        setErrorMessage(UNSUPPORTED_EXTENSION_MESSAGE);
        diagnosticLogger.warn(
          "bookshelf",
          "Unsupported archive extension",
          file.name,
        );
        return;
      }

      setErrorMessage(null);
      clearScrollY();
      openLocalFile(file);
      pauseBackgroundTasksForReader();
      navigate("/read/local");
    },
    [clearScrollY, navigate, openLocalFile, pauseBackgroundTasksForReader],
  );

  const handleFileChange = useCallback(
    (event: ChangeEvent<HTMLInputElement>) => {
      const file = event.target.files?.[0];
      event.target.value = "";
      handleSelectedFile(file);
    },
    [handleSelectedFile],
  );

  const handleDragOver = useCallback((event: DragEvent<HTMLElement>) => {
    event.preventDefault();
    setIsDragActive(true);
  }, []);

  const handleDragLeave = useCallback((event: DragEvent<HTMLElement>) => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
      setIsDragActive(false);
    }
  }, []);

  const handleDrop = useCallback(
    (event: DragEvent<HTMLElement>) => {
      event.preventDefault();
      setIsDragActive(false);
      handleSelectedFile(event.dataTransfer.files?.[0]);
    },
    [handleSelectedFile],
  );

  const runMountedHistoryMutation = useCallback(
    async (
      operation: () => Promise<void>,
      onSuccess: () => void,
      warnMessage: string,
      warnDetailPrefix?: string,
    ) => {
      try {
        await operation();
        if (!isMountedRef.current) {
          return;
        }
        onSuccess();
      } catch (error) {
        if (!isMountedRef.current) {
          return;
        }
        const message = formatErrorMessage(error);
        diagnosticLogger.warn(
          "bookshelf",
          warnMessage,
          warnDetailPrefix === undefined
            ? message
            : `${warnDetailPrefix}: ${message}`,
        );
      }
    },
    [],
  );

  const handleDeleteHistoryItem = useCallback(
    (targetKey: string) =>
      runMountedHistoryMutation(
        () => readingProgressRepo.delete(targetKey),
        () =>
          setRecentHistory((prev) =>
            prev.filter((item) => item.targetKey !== targetKey),
          ),
        "閲覧履歴の削除に失敗しました",
        targetKey,
      ),
    [readingProgressRepo, runMountedHistoryMutation],
  );

  const handleClearHistory = useCallback(
    () =>
      runMountedHistoryMutation(
        () => readingProgressRepo.clearLocal(),
        () => setRecentHistory([]),
        "閲覧履歴のクリアに失敗しました",
      ),
    [readingProgressRepo, runMountedHistoryMutation],
  );

  const searchModalFallbackFocusRef = !isEditingSmartCollection
    ? searchButtonRef
    : smartEditOrigin === "manager"
      ? manageButtonRef
      : isWingKineticView && activeWingDepth === 2
        ? upLevelButtonRef
        : searchButtonRef;
  const searchModalFallbackFocusRefs = useMemo<
    readonly RefObject<HTMLElement | null>[] | undefined
  >(
    () =>
      isEditingSmartCollection && smartEditOrigin === "broken-empty"
        ? [brokenCollectionEditButtonRef, searchModalFallbackFocusRef]
        : undefined,
    [isEditingSmartCollection, searchModalFallbackFocusRef, smartEditOrigin],
  );

  const rootStyle = {
    "--wing-accent": currentThemeMeta.accentColor,
    "--wing-light": currentThemeMeta.wingLight,
    background: `radial-gradient(circle at 50% 0%, ${currentThemeMeta.wingLight} 0%, #090d16 55%, #05070c 100%)`,
  } as CSSProperties;

  return (
    <div
      data-testid="bookshelf-page"
      data-wing-mode={activeViewMode.kind}
      data-wing-theme={currentThemePreset}
      style={rootStyle}
      className={`${
        isWingKineticView ? "h-[100dvh] overflow-hidden" : "min-h-screen"
      } bg-slate-950 text-slate-100 flex flex-col`}
    >
      <div
        data-testid="bookshelf-main-content"
        inert={isAnyModalOpen}
        className={`flex min-h-0 flex-1 ${
          isCompactLandscapeWingView ? "flex-row" : "flex-col"
        }`}
      >
        {resolvedWingPosition !== null && resolvedIsCompactLandscape ? (
          <LibraryLandscapeSidebar
            wingIcon={activeWingIcon}
            wingName={activeWingName}
            activeL1Title={
              resolvedWingPosition.depth === 2
                ? resolvedWingPosition.l1Stack.title
                : undefined
            }
            activeL2Title={
              resolvedWingPosition.depth === 2
                ? resolvedWingPosition.activeStack.title
                : undefined
            }
            items={landscapeSidebarItems}
            activeStackId={resolvedWingPosition.activeStack.id}
            prefersReducedMotion={prefersReducedMotion}
            canSync={
              driveSetupState.kind === "ready" && !isHiddenSecretOnlyEmpty
            }
            isSyncing={isSyncing}
            canSearch={hasVisibleSeries}
            hasActiveFilter={hasActiveFilter}
            canToggleSecretMode={effectiveHasEnabledSecret}
            showSecretModeBanner={showSecretModeBanner}
            searchButtonRef={searchButtonRef}
            upLevelButtonRef={upLevelButtonRef}
            onReturnToEntrance={handleReturnToEntrance}
            onOpenSearch={handleOpenSearch}
            onSyncDrive={handleSyncDrive}
            onOpenSettings={handleOpenSettings}
            onToggleSecretMode={toggleSecretVisible}
            onHideSecretMode={hideSecretMode}
            onRiseToWingRoot={handleRiseToWingRoot}
            onRiseToL1={handleRiseToL1}
            onSelectStack={handleSelectStack}
          />
        ) : (
          <>
            <BookshelfHeader
              showEntranceButton={canReturnToEntrance}
              onReturnToEntrance={handleReturnToEntrance}
              canSync={
                driveSetupState.kind === "ready" && !isHiddenSecretOnlyEmpty
              }
              isSyncing={isSyncing}
              canSearch={hasVisibleSeries}
              hasActiveFilter={hasActiveFilter}
              onOpenSearch={handleOpenSearch}
              searchButtonRef={searchButtonRef}
              onSyncDrive={handleSyncDrive}
              onOpenSettings={handleOpenSettings}
              canToggleSecretMode={effectiveHasEnabledSecret}
              onToggleSecretMode={toggleSecretVisible}
            />
            {showSecretModeBanner && (
              <div
                data-testid="secret-mode-banner"
                role="status"
                className="flex shrink-0 items-center justify-between gap-2 border-b border-violet-500/35 bg-violet-950/75 px-3 py-1 text-xs text-violet-100 sm:px-6"
              >
                <span className="truncate font-medium">
                  🔒 シークレット表示中
                </span>
                <button
                  type="button"
                  data-testid="secret-mode-hide-button"
                  onClick={hideSecretMode}
                  className="shrink-0 touch-manipulation rounded-md border border-violet-400/50 bg-violet-500/20 px-2.5 py-0.5 text-[11px] font-semibold text-violet-100 transition-colors hover:bg-violet-500/35"
                >
                  隠す
                </button>
              </div>
            )}
            {resolvedWingPosition !== null && (
              <LibraryBreadcrumbBar
                mode="wing"
                wingIcon={activeWingIcon}
                wingName={activeWingName}
                activeL1Title={resolvedWingPosition.l1Stack.title}
                activeL2Title={
                  resolvedWingPosition.depth === 2
                    ? resolvedWingPosition.activeStack.title
                    : undefined
                }
                onReturnToEntrance={handleReturnToEntrance}
                onRiseToWingRoot={handleRiseToWingRoot}
                onRiseToL1={handleRiseToL1}
                upLevelButtonRef={upLevelButtonRef}
              />
            )}
            {isEmptyWingView && (
              <LibraryBreadcrumbBar
                mode="wing"
                wingIcon={activeWingIcon}
                wingName={activeWingName}
                onReturnToEntrance={handleReturnToEntrance}
              />
            )}
            {isAllFilteredView && (
              <LibraryBreadcrumbBar
                mode="all-filtered"
                onReturnToEntrance={handleReturnToEntrance}
              />
            )}
          </>
        )}
        <main
          ref={mainRef}
          data-drag-active={String(isDragActive)}
          style={
            isCompactLandscapeWingView
              ? {
                  paddingTop: "env(safe-area-inset-top, 0px)",
                  paddingRight: "env(safe-area-inset-right, 0px)",
                  paddingBottom: "env(safe-area-inset-bottom, 0px)",
                }
              : {
                  paddingBottom: isWingKineticView
                    ? "env(safe-area-inset-bottom, 0px)"
                    : "calc(2rem + env(safe-area-inset-bottom, 0px))",
                }
          }
          className={`flex-1 flex flex-col transition-colors ${
            isWingKineticView
              ? "min-w-0 min-h-0 overflow-hidden"
              : `items-center gap-6 p-4 sm:p-6 ${
                  (isBranchA && !isEmptyWingView) || hasStorageError
                    ? "justify-start"
                    : "justify-center"
                }`
          } ${
            isDragActive
              ? "ring-2 ring-inset ring-indigo-400/70 bg-indigo-950/15"
              : ""
          }`}
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
        >
          {hasStorageError && (
            <section
              role="alert"
              data-testid="bookshelf-storage-error"
              aria-label="ストレージ障害のお知らせ"
              className="w-full max-w-6xl shrink-0 self-center rounded-2xl border border-rose-500/40 bg-rose-950/60 p-4 text-left shadow-lg sm:p-5"
            >
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div className="min-w-0 flex-1 space-y-1">
                  <h2 className="text-sm font-bold text-rose-200 sm:text-base">
                    {activeStorageError.healthKind === "migration-error"
                      ? "ローカルデータベースの移行エラーが発生しました"
                      : "ローカルデータベースの読み込みエラーが発生しました"}
                  </h2>
                  <p className="text-xs leading-relaxed text-rose-100/90 sm:text-sm">
                    既存データは自動削除されていません。アプリの再起動をお試しいただくか、設定画面からストレージ診断・診断ログをご確認ください。
                    {Boolean(activeStorageError.errorCode) && (
                      <span
                        data-testid="bookshelf-storage-error-code"
                        className="ml-1.5 inline-block rounded bg-rose-900/70 px-1.5 py-0.5 font-mono text-[11px] text-rose-200"
                      >
                        {activeStorageError.errorCode}
                      </span>
                    )}
                  </p>
                </div>
                <button
                  type="button"
                  data-testid="bookshelf-storage-error-settings-button"
                  onClick={handleOpenSettings}
                  className="shrink-0 touch-manipulation rounded-lg border border-rose-400/50 bg-rose-500/25 px-3.5 py-2 text-xs font-semibold text-rose-100 transition-colors hover:bg-rose-500/35 sm:text-sm"
                >
                  設定で診断ログを確認
                </button>
              </div>
            </section>
          )}

          {showCloudBackupRecoveryBanner && (
            <CloudBackupRecoveryBanner
              latestBackup={effectiveRecoveryLatestBackup}
              backupCount={effectiveRecoveryBackupCount}
              onOpenRestore={handleOpenCloudBackupRestore}
              onDismiss={dismissRecoveryBanner}
            />
          )}

          {!hasStorageError && (
            <DriveSetupBanner
              state={driveSetupState}
              onOpenSettings={handleOpenSettings}
            />
          )}

          {errorMessage !== null && !isBranchC && (
            <p
              role="alert"
              data-testid="local-zip-error"
              className="w-full max-w-6xl shrink-0 self-center rounded-xl border border-rose-500/40 bg-rose-950/50 px-4 py-2.5 text-xs font-medium text-rose-300"
            >
              {errorMessage}
            </p>
          )}

          {hasSyncError && (!isBranchA || isEmptyWingView) && (
            <p
              role="alert"
              data-testid="bookshelf-sync-error"
              className="w-full max-w-6xl rounded-xl border border-rose-500/40 bg-rose-950/50 px-4 py-2.5 text-xs font-medium text-rose-300"
            >
              {effectiveSyncErrorMessage}
            </p>
          )}

          {isInitialLoading && (
            <div
              data-testid="bookshelf-loading"
              role="status"
              className="flex flex-col items-center gap-3 py-12 text-sm text-slate-400"
            >
              <span className="h-6 w-6 animate-spin rounded-full border-2 border-indigo-400 border-t-transparent" />
              <span>本棚を読み込み中...</span>
            </div>
          )}

          {isEntranceView && (
            <div
              data-testid="library-entrance-view"
              className="flex w-full max-w-6xl flex-col gap-5"
            >
              {hasSyncError && (
                <p
                  role="alert"
                  data-testid="bookshelf-sync-error"
                  className="w-full rounded-xl border border-rose-500/40 bg-rose-950/50 px-4 py-2.5 text-xs font-medium text-rose-300"
                >
                  {effectiveSyncErrorMessage}
                </p>
              )}
              <LibraryBookmarkShelfSection
                items={entranceBookmarkItems}
                deletingBookmarkId={deletingBookmarkId}
                errorMessage={bookmarkErrorMessage}
                onExpandedChange={setIsBookmarkShelfExpanded}
                onOpenBookmark={handleOpenEntranceBookmark}
                onDeleteBookmark={handleDeleteEntranceBookmark}
              />
              <LibraryQuickResumeBar
                item={entranceQuickResume}
                onQuickRead={handleQuickRead}
              />
              <LibraryWingGateList
                items={wingGateItems}
                totalSeriesCount={seriesItems.length}
                totalVolumeCount={totalVolumeCount}
                onSelectWing={handleEnterWing}
              />
              <LibraryLocalArchiveCard
                isDragActive={isDragActive}
                onOpenLocalZip={handleOpenLocalZip}
              />
              <RecentLocalHistorySection
                items={recentHistory}
                onReopenLocalFile={handleOpenLocalZip}
                onDeleteItem={handleDeleteHistoryItem}
                onClearAll={handleClearHistory}
              />
            </div>
          )}

          {isEmptyWingView && (
            <DriveSyncEmptyState
              isSyncing={isSyncing}
              isDragActive={isDragActive}
              onSyncDrive={handleSyncDrive}
              onOpenLocalZip={handleOpenLocalZip}
            />
          )}

          {resolvedWingPosition !== null && (
            <>
              {!isCompactLandscapeWingView && (
                <LibraryNeighborNavBar
                  prevTitle={prevWingStack?.title ?? null}
                  nextTitle={nextWingStack?.title ?? null}
                  onStepPrev={handleStepPrevStack}
                  onStepNext={handleStepNextStack}
                />
              )}
              <BookshelfWingStatusStrip
                appliedFilter={activeAppliedFilter}
                activeRoots={activeRoots}
                onClearFilter={handleClearFilter}
                coverExtractionState={effectiveCoverExtractionState}
                canRetryCovers={driveSetupState.kind === "ready" && !isSyncing}
                onRetryFailedCovers={handleRetryFailedCovers}
                syncErrorMessage={effectiveSyncErrorMessage}
              />
              <LibraryKineticStage
                depth={resolvedWingPosition.depth}
                visibleStacks={resolvedWingPosition.visibleStacks}
                activeIndex={resolvedWingPosition.activeIndex}
                activeShelfKey={activeShelfScrollKey}
                sortOrder={activeSortOrder}
                hasActiveFilter={hasActiveFilter}
                savedScrollTop={activeSavedShelfScrollTop}
                prefersReducedMotion={prefersReducedMotion}
                isCompactLandscape={resolvedIsCompactLandscape}
                warpHighlightSeriesId={activeWarpHighlightSeriesId}
                pendingWarpScroll={storePendingWarpScroll}
                manageButtonRef={manageButtonRef}
                brokenCollectionEditButtonRef={brokenCollectionEditButtonRef}
                onSelectStack={handleSelectStack}
                onStepStack={handleStepStack}
                onDiveIntoSubBay={handleDiveIntoSubBay}
                onRiseToL1={handleRiseToL1}
                onChangeSortOrder={handleChangeSortOrder}
                onSelectBook={handleSelectShelfBook}
                onConsumeWarpScroll={consumePendingWarpScroll}
                onVisibleWindowKeyChange={setActiveVisibleWindowKey}
                onOpenManageCollections={handleOpenCollectionManager}
                onEditBrokenSmartCollection={handleStartEditBrokenSmartFilter}
                onClearFilter={handleClearFilter}
                onShelfScrollTopChange={handleShelfScrollTopChange}
              />
              {!isCompactLandscapeWingView && (
                <LibraryQuickRail
                  items={quickRailItems}
                  activeStackId={resolvedWingPosition.activeStack.id}
                  prefersReducedMotion={prefersReducedMotion}
                  onSelectStack={handleSelectStack}
                />
              )}
            </>
          )}

          {isAllFilteredView && (
            <div className="flex w-full max-w-6xl flex-col gap-5">
              <BookshelfCollectionBar
                items={wingEvaluatedCollections}
                totalSeriesCount={wingScopedSeriesItems.length}
                selectedCollectionId={activeSelectedCollectionId}
                manageButtonRef={manageButtonRef}
                onSelectCollection={handleSelectCollection}
                onOpenManager={handleOpenCollectionManager}
              />
              <BookshelfToolbar
                seriesCount={wingScopedSeriesItems.length}
                totalVolumeCount={wingScopedTotalVolumeCount}
                filteredSeriesCount={displayedSeriesItems.length}
                filteredVolumeCount={filteredVolumeCount}
                isCollectionFiltered={isCollectionFiltered}
                appliedFilter={activeAppliedFilter}
                activeRoots={activeRoots}
                onClearFilter={handleClearFilter}
                sortOrder={activeSortOrder}
                lastSyncedAt={effectiveLastSyncedAt}
                lastSyncResult={effectiveLastSyncResult}
                syncErrorMessage={effectiveSyncErrorMessage}
                coverExtractionState={effectiveCoverExtractionState}
                canRetryCovers={driveSetupState.kind === "ready" && !isSyncing}
                onRetryFailedCovers={handleRetryFailedCovers}
                onChangeSortOrder={handleChangeSortOrder}
              />
              {displayedSeriesItems.length > 0 ? (
                <SeriesGridSection
                  items={displayedSeriesItems}
                  onOpenDetail={handleOpenSeriesDetail}
                  onQuickRead={handleQuickRead}
                />
              ) : selectedEvaluatedCollection?.isBrokenSmartFilter ? (
                <section
                  data-testid="bookshelf-filter-empty-state"
                  aria-label="スマートコレクション条件破損"
                  className="flex flex-col items-center gap-4 rounded-2xl border border-amber-500/40 bg-amber-950/20 px-6 py-12 text-center"
                >
                  <p className="text-sm font-medium text-amber-200">
                    スマートコレクション「
                    {selectedEvaluatedCollection.collection.name}
                    」の条件が破損しているため、作品を表示できません
                  </p>
                  <p className="text-xs text-slate-300">
                    「条件を編集」から検索条件を再設定するか、「すべての作品を表示」で本棚全体に戻してください。
                  </p>
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    <button
                      ref={brokenCollectionEditButtonRef}
                      type="button"
                      data-testid="bookshelf-broken-collection-edit-button"
                      onClick={() =>
                        handleStartEditBrokenSmartFilter(
                          selectedEvaluatedCollection.collection.id,
                        )
                      }
                      className="rounded-lg bg-amber-500 px-4 py-2 text-xs font-semibold text-slate-950 transition-colors hover:bg-amber-400 touch-manipulation"
                    >
                      条件を編集
                    </button>
                    <button
                      type="button"
                      data-testid="bookshelf-filter-empty-show-all-button"
                      onClick={() => handleSelectCollection(null)}
                      className="rounded-lg border border-slate-700 bg-slate-800 px-4 py-2 text-xs font-semibold text-slate-200 transition-colors hover:bg-slate-700 touch-manipulation"
                    >
                      すべての作品を表示
                    </button>
                  </div>
                </section>
              ) : (
                <section
                  data-testid="bookshelf-filter-empty-state"
                  aria-label="絞り込み結果なし"
                  className="flex flex-col items-center gap-4 rounded-2xl border border-slate-800 bg-slate-900/70 px-6 py-12 text-center"
                >
                  <p className="text-sm font-medium text-slate-200">
                    現在の絞り込み条件に一致する作品が見つかりませんでした
                  </p>
                  <p className="text-xs text-slate-400">
                    条件を変更するか、絞り込みやコレクション選択を解除して作品を表示してください。
                  </p>
                  <div className="flex flex-wrap items-center justify-center gap-2">
                    {hasActiveFilter && (
                      <button
                        type="button"
                        data-testid="bookshelf-filter-empty-clear-button"
                        onClick={handleClearFilter}
                        className="rounded-lg bg-indigo-500 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-indigo-400 touch-manipulation"
                      >
                        絞り込みを解除
                      </button>
                    )}
                    {isCollectionFiltered && (
                      <button
                        type="button"
                        data-testid="bookshelf-filter-empty-show-all-button"
                        onClick={() => handleSelectCollection(null)}
                        className="rounded-lg border border-slate-700 bg-slate-800 px-4 py-2 text-xs font-semibold text-slate-200 transition-colors hover:bg-slate-700 touch-manipulation"
                      >
                        すべての作品を表示
                      </button>
                    )}
                  </div>
                </section>
              )}
            </div>
          )}

          {!isInitialLoading && hasStorageError && !hasVisibleSeries && (
            <div className="w-full max-w-6xl">
              <LibraryLocalArchiveCard
                isDragActive={isDragActive}
                onOpenLocalZip={handleOpenLocalZip}
              />
            </div>
          )}

          {isBranchB && (
            <DriveSyncEmptyState
              isSyncing={isSyncing}
              isDragActive={isDragActive}
              onSyncDrive={handleSyncDrive}
              onOpenLocalZip={handleOpenLocalZip}
            />
          )}

          {isBranchC && (
            <LocalArchiveEmptyState
              isDragActive={isDragActive}
              errorMessage={errorMessage}
              onOpenLocalZip={handleOpenLocalZip}
            />
          )}

          {!isBranchA && !hasStorageError && (
            <RecentLocalHistorySection
              items={recentHistory}
              onReopenLocalFile={handleOpenLocalZip}
              onDeleteItem={handleDeleteHistoryItem}
              onClearAll={handleClearHistory}
            />
          )}
          <input
            ref={fileInputRef}
            type="file"
            data-testid="local-zip-file-input"
            accept={LOCAL_ARCHIVE_INPUT_ACCEPT}
            className="hidden"
            onChange={handleFileChange}
          />
        </main>
      </div>
      <BookshelfSearchModal
        isOpen={isSearchModalOpen}
        criteria={activeModalCriteria}
        activeRoots={activeRoots}
        availableTags={availableTags}
        matchedItems={previewSeriesItems}
        totalSeriesCount={seriesItems.length}
        fallbackFocusRef={searchModalFallbackFocusRef}
        fallbackFocusRefs={searchModalFallbackFocusRefs}
        editingSmartCollection={editingSmartCollection}
        isSavingSmartCollection={isSavingCollection}
        smartCollectionErrorMessage={smartCollectionErrorMessage}
        onChangeCriteria={handleChangeModalCriteria}
        onResetCriteria={handleResetModalCriteria}
        onApplyToBookshelf={handleApplySearchFilter}
        onSaveAsSmartCollection={handleSaveAsSmartCollection}
        onUpdateSmartCollection={handleUpdateSmartCollection}
        onClearSmartCollectionError={() => {
          setSmartCollectionErrorMessage(null);
        }}
        onOpenDetail={handleOpenSeriesDetailFromSearch}
        onQuickRead={handleQuickReadFromSearch}
        onWarpToShelf={handleWarpToShelf}
        onClose={handleCloseSearch}
      />
      <CollectionManagerModal
        isOpen={isCollectionManagerOpen}
        items={evaluatedCollections}
        isSaving={isSavingCollection}
        errorMessage={collectionErrorMessage}
        fallbackFocusRef={manageButtonRef}
        onCreateManual={handleCreateManualCollection}
        onRename={handleRenameCollection}
        onMoveOrder={handleMoveCollectionOrder}
        onDelete={handleDeleteCollection}
        onEditSmartFilter={handleStartEditSmartFilterFromManager}
        onClearError={() => {
          setCollectionErrorMessage(null);
        }}
        onClose={handleCloseCollectionManager}
      />
      <BookPulloutPreviewModal
        item={previewSeriesItem}
        wingName={activeWingName}
        fallbackFocusRef={previewTriggerRef}
        onQuickRead={handleQuickReadFromPreview}
        onOpenDetail={handleOpenSeriesDetailFromPreview}
        onClose={handleCloseBookPreview}
      />
    </div>
  );
}
