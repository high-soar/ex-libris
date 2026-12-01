import {
  type ChangeEvent,
  type DragEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useServices } from "../../app/serviceContext";
import type { GoogleAuthSession } from "../../bridges/oauth/types";
import { diagnosticLogger } from "../../diagnostics/diagnosticLogger";
import type { CoverExtractionProgressSnapshot } from "../../engine/cover/types";
import type { DriveSyncResult } from "../../providers/gdrive/types";
import {
  SETTINGS_ROUTE,
  buildReaderVolumePath,
  buildSeriesDetailPath,
} from "../../shared/router/routeMatcher";
import { useRouter } from "../../shared/router/routerContext";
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
  type LocalReadingHistoryItem,
  RECENT_LOCAL_HISTORY_DEFAULT_LIMIT,
} from "../../storage/repositories/readingProgressRepository";
import { useLocalReaderSessionStore } from "../reader/localReaderSessionStore";
import { BookshelfCollectionBar } from "./BookshelfCollectionBar";
import { BookshelfHeader, type CopyStatus } from "./BookshelfHeader";
import {
  BookshelfSearchModal,
  type EditingSmartCollectionInfo,
} from "./BookshelfSearchModal";
import { BookshelfToolbar } from "./BookshelfToolbar";
import { CollectionManagerModal } from "./CollectionManagerModal";
import {
  DriveSetupBanner,
  type DriveSetupBannerState,
} from "./DriveSetupBanner";
import { DriveSyncEmptyState } from "./DriveSyncEmptyState";
import { LocalArchiveEmptyState } from "./LocalArchiveEmptyState";
import { RecentLocalHistorySection } from "./RecentLocalHistorySection";
import { SeriesGridSection } from "./SeriesGridSection";
import { useBookshelfUiStateStore } from "./bookshelfUiStateStore";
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
import { resolveWingDisplayName } from "../../shared/bookshelf/wingTheme";
import type {
  CollectionRecord,
  SeriesCollectionRecord,
} from "../../storage/types";
import {
  type BookshelfRootOption,
  type BookshelfSeriesCardItem,
  type BookshelfSortOrder,
  buildBookshelfSeriesItems,
} from "./bookshelfViewModel";

export interface BookshelfPageInitialSnapshot {
  readonly driveSetupState: DriveSetupBannerState;
  readonly seriesItems: readonly BookshelfSeriesCardItem[];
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
  readonly recentHistory?: readonly LocalReadingHistoryItem[];
  readonly copyStatus?: CopyStatus;
  readonly errorMessage?: string | null;
  readonly isDragActive?: boolean;
}

export interface BookshelfPageProps {
  readonly initialCopyStatus?: CopyStatus;
  readonly initialErrorMessage?: string | null;
  readonly initialDragActive?: boolean;
  readonly initialRecentHistory?: readonly LocalReadingHistoryItem[];
  readonly initialDriveSetupState?: DriveSetupBannerState;
  readonly initialSnapshot?: BookshelfPageInitialSnapshot;
  readonly onRegisterModalBack?: (handler: (() => void) | null) => void;
}

const LOCAL_ARCHIVE_INPUT_ACCEPT =
  ".zip,.cbz,application/zip,application/x-zip-compressed,application/x-cbz,application/octet-stream";

const UNSUPPORTED_EXTENSION_MESSAGE =
  "対応形式は .zip または .cbz ファイルのみです";

const EMPTY_RECENT_HISTORY: readonly LocalReadingHistoryItem[] = [];

function isSupportedArchiveFile(fileName: string): boolean {
  const lower = fileName.toLowerCase();
  return lower.endsWith(".zip") || lower.endsWith(".cbz");
}

function formatErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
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
          `${collection.id} (${collection.name})`,
        );
      }
    }
  }
}

export function BookshelfPage({
  initialCopyStatus = "idle",
  initialErrorMessage = null,
  initialDragActive = false,
  initialRecentHistory,
  initialDriveSetupState,
  initialSnapshot,
  onRegisterModalBack,
}: BookshelfPageProps) {
  const {
    readingProgressRepo,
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
  } = useServices();
  const { navigate, setBackBlocked } = useRouter();
  const openLocalFile = useLocalReaderSessionStore(
    (state) => state.openLocalFile,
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

  const hasSnapshot = initialSnapshot !== undefined;
  const resolvedInitialDriveSetup =
    initialSnapshot?.driveSetupState ?? initialDriveSetupState;
  const resolvedInitialRecentHistory = hasSnapshot
    ? (initialSnapshot.recentHistory ??
      initialRecentHistory ??
      EMPTY_RECENT_HISTORY)
    : initialRecentHistory;

  const [copyStatus, setCopyStatus] = useState<CopyStatus>(
    initialSnapshot?.copyStatus ?? initialCopyStatus,
  );
  const [errorMessage, setErrorMessage] = useState<string | null>(
    initialSnapshot?.errorMessage ?? initialErrorMessage,
  );
  const [isDragActive, setIsDragActive] = useState<boolean>(
    initialSnapshot?.isDragActive ?? initialDragActive,
  );
  const [recentHistory, setRecentHistory] = useState<
    readonly LocalReadingHistoryItem[]
  >(resolvedInitialRecentHistory ?? []);
  const [driveSetupState, setDriveSetupState] = useState<DriveSetupBannerState>(
    () => resolvedInitialDriveSetup ?? { kind: "loading" },
  );
  const [seriesItems, setSeriesItems] = useState<
    readonly BookshelfSeriesCardItem[]
  >(() => initialSnapshot?.seriesItems ?? []);
  const [activeRoots, setActiveRoots] = useState<
    readonly BookshelfRootOption[]
  >(() => initialSnapshot?.activeRoots ?? []);
  const [collections, setCollections] = useState<readonly CollectionRecord[]>(
    () => initialSnapshot?.collections ?? [],
  );
  const [memberships, setMemberships] = useState<
    readonly SeriesCollectionRecord[]
  >(() => initialSnapshot?.memberships ?? []);
  const [snapshotSelectedCollectionId, setSnapshotSelectedCollectionId] =
    useState<string | null | undefined>(initialSnapshot?.selectedCollectionId);
  const [isSearchModalOpen, setIsSearchModalOpen] = useState<boolean>(
    () => initialSnapshot?.searchModalOpen ?? false,
  );
  const [isCollectionManagerOpen, setIsCollectionManagerOpen] =
    useState<boolean>(() => initialSnapshot?.collectionManagerOpen ?? false);
  const [editingSmartCollection, setEditingSmartCollection] =
    useState<EditingSmartCollectionInfo | null>(null);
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
  const mainRef = useRef<HTMLElement | null>(null);
  const isMountedRef = useRef<boolean>(true);
  const loggedBrokenCollectionKeysRef = useRef<Set<string>>(new Set());
  const isSearchModalOpenRef = useRef<boolean>(isSearchModalOpen);
  isSearchModalOpenRef.current = isSearchModalOpen;
  const isSavingCollectionRef = useRef<boolean>(isSavingCollection);
  isSavingCollectionRef.current = isSavingCollection;

  const activeSortOrder = snapshotSortOrder ?? storeSortOrder;
  const activeSelectedCollectionId =
    snapshotSelectedCollectionId !== undefined
      ? snapshotSelectedCollectionId
      : storeSelectedCollectionId;
  const activeAppliedFilter = snapshotAppliedFilter ?? storeAppliedFilter;
  const activeSearchDraftFilter =
    snapshotSearchDraftFilter ?? storeSearchDraftFilter;
  const hasActiveFilter = hasActiveBookshelfFilter(activeAppliedFilter);
  const isEditingSmartCollection = editingSmartCollection !== null;
  const activeModalCriteria = isEditingSmartCollection
    ? editingSmartCriteria
    : activeSearchDraftFilter;
  const isAnyModalOpen = isSearchModalOpen || isCollectionManagerOpen;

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
    hasSnapshot
      ? (initialSnapshot.coverExtractionState ??
        INITIAL_COVER_EXTRACTION_SNAPSHOT)
      : {
          phase: storeCoverPhase,
          totalCount: storeCoverTotalCount,
          readyCount: storeCoverReadyCount,
          pendingCount: storeCoverPendingCount,
          errorCount: storeCoverErrorCount,
          activeVolumeId: storeCoverActiveVolumeId,
          pauseReasons: storeCoverPauseReasons,
        };
  const isSyncing = effectiveSyncPhase === "syncing";

  const searchIndex = useMemo(
    () => buildSeriesSearchIndex(seriesItems),
    [seriesItems],
  );
  const availableTags = useMemo(
    () => collectAvailableTags(seriesItems),
    [seriesItems],
  );
  const membershipMap = useMemo(
    () => buildMembershipSeriesMap(memberships),
    [memberships],
  );
  const evaluatedCollections = useMemo(
    () =>
      collections.map((collection) =>
        evaluateCollectionItem(searchIndex, collection, membershipMap),
      ),
    [collections, membershipMap, searchIndex],
  );
  const selectedEvaluatedCollection = useMemo(
    () =>
      activeSelectedCollectionId === null
        ? null
        : (evaluatedCollections.find(
            (item) => item.collection.id === activeSelectedCollectionId,
          ) ?? null),
    [activeSelectedCollectionId, evaluatedCollections],
  );
  const selectedCollection = selectedEvaluatedCollection?.collection ?? null;
  const isCollectionFiltered = selectedCollection !== null;
  const displayedSeriesItems = useMemo(
    () =>
      filterSeriesByCollectionAndCriteria(
        searchIndex,
        selectedCollection,
        membershipMap,
        activeAppliedFilter,
        activeSortOrder,
      ),
    [
      activeAppliedFilter,
      activeSortOrder,
      membershipMap,
      searchIndex,
      selectedCollection,
    ],
  );
  const previewSeriesItems = useMemo(
    () =>
      searchAndSortSeries(searchIndex, activeModalCriteria, activeSortOrder),
    [activeModalCriteria, activeSortOrder, searchIndex],
  );
  const totalVolumeCount = useMemo(
    () => seriesItems.reduce((sum, item) => sum + item.volumeCount, 0),
    [seriesItems],
  );
  const filteredVolumeCount = useMemo(
    () => displayedSeriesItems.reduce((sum, item) => sum + item.volumeCount, 0),
    [displayedSeriesItems],
  );
  const pendingRepresentativeVolumeIds = useMemo(
    () =>
      displayedSeriesItems
        .filter((item) => item.representativeVolume.coverStatus === "pending")
        .map((item) => item.representativeVolume.id),
    [displayedSeriesItems],
  );

  useViewportVolumeObserver({
    containerRef: mainRef,
    screenKey: "bookshelf",
    scheduler: coverExtractionScheduler,
    pendingVolumeIds: pendingRepresentativeVolumeIds,
    enabled: !hasSnapshot,
  });

  useEffect(() => {
    if (hasSnapshot) {
      return;
    }
    return coverExtractionScheduler.subscribeVolumeUpdated((event) => {
      setSeriesItems((prev) => {
        let changed = false;
        const next = prev.map((item) => {
          if (item.representativeVolume.id !== event.volumeId) {
            return item;
          }
          changed = true;
          return {
            ...item,
            representativeVolume: {
              ...item.representativeVolume,
              coverStatus: event.coverStatus,
              coverBlob: event.coverBlob,
              coverUpdatedAt: event.coverUpdatedAt,
            },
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
    setBackBlocked(isSavingCollection);
    return () => {
      setBackBlocked(false);
    };
  }, [isSavingCollection, setBackBlocked]);

  useEffect(() => {
    if (hasSnapshot) {
      return;
    }

    let cancelled = false;

    const loadShelfData = async (): Promise<void> => {
      try {
        const activeRootRecords = await driveSyncRootsRepo.listActive();
        const enabledRoots = activeRootRecords.filter(
          (root) => root.enabled === 1,
        );
        const enabledRootOptions: readonly BookshelfRootOption[] =
          enabledRoots.map((root) => ({
            folderId: root.folderId,
            folderName: root.folderName,
            displayName: root.displayName,
            resolvedName: resolveWingDisplayName(root),
            iconPreset: root.iconPreset,
            themePreset: root.themePreset,
          }));
        const enabledRootIds = new Set(
          enabledRoots.map((root) => root.folderId),
        );
        const [
          visibleVolumes,
          seriesList,
          activeCollections,
          activeMemberships,
        ] = await Promise.all([
          volumesRepo.listVisibleByEnabledRoots(enabledRootIds),
          seriesRepo.listActive(),
          collectionsRepo.listActiveCollections(),
          collectionsRepo.listActiveMemberships(),
        ]);
        const volumeIds = new Set(visibleVolumes.map((volume) => volume.id));
        const progressByVolumeId =
          await readingProgressRepo.listByVolumeIds(volumeIds);

        if (cancelled) {
          return;
        }
        logBrokenSmartCollections(
          activeCollections,
          loggedBrokenCollectionKeysRef.current,
        );
        setActiveRoots(enabledRootOptions);
        setCollections(activeCollections);
        setMemberships(activeMemberships);
        const {
          appliedFilter: currentAppliedFilter,
          searchDraftFilter: currentSearchDraftFilter,
          selectedCollectionId: currentSelectedCollectionId,
        } = useBookshelfUiStateStore.getState();
        if (
          currentSelectedCollectionId !== null &&
          !activeCollections.some(
            (collection) => collection.id === currentSelectedCollectionId,
          )
        ) {
          setStoreSelectedCollectionId(null);
        }
        const normalizedAppliedFilter = normalizeExpiredRootFilter(
          currentAppliedFilter,
          enabledRootIds,
        );
        if (normalizedAppliedFilter !== null) {
          setStoreAppliedFilter(normalizedAppliedFilter);
        }
        const normalizedSearchDraftFilter = normalizeExpiredRootFilter(
          currentSearchDraftFilter,
          enabledRootIds,
        );
        if (normalizedSearchDraftFilter !== null) {
          setStoreSearchDraftFilter(normalizedSearchDraftFilter);
        }
        setSeriesItems(
          buildBookshelfSeriesItems({
            seriesList,
            visibleVolumes,
            progressByVolumeId,
          }),
        );
        setIsShelfDataSettled(true);
      } catch (error: unknown) {
        if (cancelled) {
          return;
        }
        diagnosticLogger.warn(
          "bookshelf",
          "仮想本棚データの読み込みに失敗しました",
          formatErrorMessage(error),
        );
        setIsShelfDataSettled(true);
      }
    };

    void loadShelfData();

    return () => {
      cancelled = true;
    };
  }, [
    collectionsRepo,
    completedSyncCount,
    driveSyncRootsRepo,
    hasSnapshot,
    readingProgressRepo,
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
        setDriveSetupState({ kind: "unauthenticated" });
        setIsDriveSetupSettled(true);
        return;
      }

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
          setDriveSetupState({ kind: "unauthenticated" });
          setIsDriveSetupSettled(true);
        });
    }

    return () => {
      isActive = false;
      unsubscribe();
    };
  }, [driveSyncRootsRepo, googleAuthBridge, resolvedInitialDriveSetup]);

  const handleOpenSettings = useCallback(() => {
    saveScrollY(window.scrollY);
    navigate(SETTINGS_ROUTE.path);
  }, [navigate, saveScrollY]);

  const handleSyncDrive = useCallback(() => {
    if (driveSetupState.kind !== "ready") {
      return;
    }
    void runDriveSync({ driveSyncEngine });
  }, [driveSetupState.kind, driveSyncEngine, runDriveSync]);

  const handleChangeSortOrder = useCallback(
    (nextOrder: BookshelfSortOrder) => {
      setSnapshotSortOrder(undefined);
      setStoreSortOrder(nextOrder);
    },
    [setStoreSortOrder],
  );

  const handleOpenSeriesDetail = useCallback(
    (seriesId: string) => {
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
  }, [
    coverExtractionScheduler,
    metadataEnrichmentScheduler,
    metadataRequestController,
  ]);

  const handleQuickRead = useCallback(
    (seriesId: string, volumeId: string) => {
      saveScrollY(window.scrollY);
      pauseBackgroundTasksForReader();
      navigate(buildReaderVolumePath(volumeId), {
        readerOrigin: "bookshelf",
        seriesId,
      });
    },
    [navigate, pauseBackgroundTasksForReader, saveScrollY],
  );

  const handleOpenSearch = useCallback(() => {
    if (isSavingCollectionRef.current) {
      return;
    }
    setIsCollectionManagerOpen(false);
    setEditingSmartCollection(null);
    setSmartCollectionErrorMessage(null);
    if (
      !hasActiveBookshelfFilter(activeSearchDraftFilter) &&
      hasActiveBookshelfFilter(activeAppliedFilter)
    ) {
      setSnapshotSearchDraftFilter(undefined);
      setStoreSearchDraftFilter(activeAppliedFilter);
    }
    setIsSearchModalOpen(true);
  }, [activeAppliedFilter, activeSearchDraftFilter, setStoreSearchDraftFilter]);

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
      setStoreSearchDraftFilter(nextCriteria);
    },
    [isEditingSmartCollection, setStoreSearchDraftFilter],
  );

  const handleResetModalCriteria = useCallback(() => {
    if (isEditingSmartCollection) {
      setEditingSmartCriteria(EMPTY_BOOKSHELF_FILTER_CRITERIA);
      return;
    }
    setSnapshotSearchDraftFilter(undefined);
    setStoreSearchDraftFilter(EMPTY_BOOKSHELF_FILTER_CRITERIA);
  }, [isEditingSmartCollection, setStoreSearchDraftFilter]);

  const handleApplySearchFilter = useCallback(() => {
    setSnapshotAppliedFilter(undefined);
    setStoreAppliedFilter(activeSearchDraftFilter);
    setIsSearchModalOpen(false);
    window.scrollTo(0, 0);
  }, [activeSearchDraftFilter, setStoreAppliedFilter]);

  const handleClearFilter = useCallback(() => {
    setSnapshotAppliedFilter(undefined);
    setSnapshotSearchDraftFilter(undefined);
    resetStoreSearchFilters();
  }, [resetStoreSearchFilters]);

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
    (collectionId: string) => {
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

  const refreshCollectionsState = useCallback(async (): Promise<void> => {
    const [nextCollections, nextMemberships] = await Promise.all([
      collectionsRepo.listActiveCollections(),
      collectionsRepo.listActiveMemberships(),
    ]);
    if (!isMountedRef.current) {
      return;
    }
    setCollections(nextCollections);
    setMemberships(nextMemberships);
  }, [collectionsRepo]);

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
          await refreshCollectionsState();
        },
        setCollectionErrorMessage,
        "手動コレクションの作成に失敗しました",
      ),
    [collectionsRepo, refreshCollectionsState, runCollectionMutation],
  );

  const handleRenameCollection = useCallback(
    (id: string, name: string) =>
      runCollectionMutation(
        async () => {
          setCollectionErrorMessage(null);
          await collectionsRepo.renameCollection(id, name);
          await refreshCollectionsState();
        },
        setCollectionErrorMessage,
        "コレクション名の変更に失敗しました",
      ),
    [collectionsRepo, refreshCollectionsState, runCollectionMutation],
  );

  const handleMoveCollectionOrder = useCallback(
    (id: string, direction: "up" | "down") =>
      runCollectionMutation(
        async () => {
          setCollectionErrorMessage(null);
          await collectionsRepo.moveCollectionOrder(id, direction);
          await refreshCollectionsState();
        },
        setCollectionErrorMessage,
        "コレクションの並び替えに失敗しました",
      ),
    [collectionsRepo, refreshCollectionsState, runCollectionMutation],
  );

  const handleDeleteCollection = useCallback(
    (id: string) =>
      runCollectionMutation(
        async () => {
          setCollectionErrorMessage(null);
          await collectionsRepo.softDeleteCollection(id);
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

  const handleCloseActiveModal = useCallback(() => {
    if (isSavingCollectionRef.current) {
      return;
    }
    if (isSearchModalOpenRef.current) {
      handleCloseSearch();
      return;
    }
    handleCloseCollectionManager();
  }, [handleCloseCollectionManager, handleCloseSearch]);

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

  const handleOpenLocalZip = useCallback(() => {
    (fileInputRef.current as HTMLInputElement).click();
  }, []);

  const handleSelectedFile = useCallback(
    (file: File | undefined) => {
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

  const handleCopyDiagnostics = useCallback(async () => {
    const report = diagnosticLogger.formatReport();
    if (!navigator.clipboard) {
      setCopyStatus("failed");
      return;
    }

    try {
      await navigator.clipboard.writeText(report);
      setCopyStatus("copied");
    } catch {
      setCopyStatus("failed");
    }
  }, []);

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

  const isInitialLoading =
    !isShelfDataSettled || driveSetupState.kind === "loading";
  const hasVisibleSeries = seriesItems.length > 0;
  const isBranchA = !isInitialLoading && hasVisibleSeries;
  const isBranchB =
    !isInitialLoading && !hasVisibleSeries && driveSetupState.kind === "ready";
  const isBranchC =
    !isInitialLoading && !hasVisibleSeries && driveSetupState.kind !== "ready";
  const hasSyncError =
    effectiveSyncErrorMessage !== null && effectiveSyncErrorMessage.length > 0;

  return (
    <div
      data-testid="bookshelf-page"
      className="min-h-screen bg-slate-950 text-slate-100 flex flex-col"
    >
      <div
        data-testid="bookshelf-main-content"
        inert={isAnyModalOpen}
        className="flex flex-1 flex-col"
      >
        <BookshelfHeader
          copyStatus={copyStatus}
          canSync={driveSetupState.kind === "ready"}
          isSyncing={isSyncing}
          canSearch={hasVisibleSeries}
          hasActiveFilter={hasActiveFilter}
          onOpenSearch={handleOpenSearch}
          searchButtonRef={searchButtonRef}
          onSyncDrive={handleSyncDrive}
          onCopyDiagnostics={handleCopyDiagnostics}
          onOpenLocalZip={handleOpenLocalZip}
          onOpenSettings={handleOpenSettings}
        />
        <main
          ref={mainRef}
          data-drag-active={String(isDragActive)}
          style={{
            paddingBottom: "calc(2rem + env(safe-area-inset-bottom, 0px))",
          }}
          className={`flex-1 flex flex-col items-center gap-6 p-4 sm:p-6 transition-colors ${
            isBranchA ? "justify-start" : "justify-center"
          } ${isDragActive ? "ring-2 ring-inset ring-indigo-400/70 bg-indigo-950/15" : ""}`}
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
        >
          <DriveSetupBanner
            state={driveSetupState}
            onOpenSettings={handleOpenSettings}
          />

          {errorMessage !== null && !isBranchC && (
            <p
              role="alert"
              data-testid="local-zip-error"
              className="w-full max-w-6xl rounded-xl border border-rose-500/40 bg-rose-950/50 px-4 py-2.5 text-xs font-medium text-rose-300"
            >
              {errorMessage}
            </p>
          )}

          {hasSyncError && !isBranchA && (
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

          {isBranchA && (
            <div className="flex w-full max-w-6xl flex-col gap-5">
              <BookshelfCollectionBar
                items={evaluatedCollections}
                totalSeriesCount={seriesItems.length}
                selectedCollectionId={activeSelectedCollectionId}
                manageButtonRef={manageButtonRef}
                onSelectCollection={handleSelectCollection}
                onOpenManager={handleOpenCollectionManager}
              />
              <BookshelfToolbar
                seriesCount={seriesItems.length}
                totalVolumeCount={totalVolumeCount}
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
                      type="button"
                      data-testid="bookshelf-broken-collection-edit-button"
                      onClick={() =>
                        handleStartEditSmartFilter(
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

          <RecentLocalHistorySection
            items={recentHistory}
            onReopenLocalFile={handleOpenLocalZip}
            onDeleteItem={handleDeleteHistoryItem}
            onClearAll={handleClearHistory}
          />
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
        fallbackFocusRef={
          isEditingSmartCollection ? manageButtonRef : searchButtonRef
        }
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
        onEditSmartFilter={handleStartEditSmartFilter}
        onClearError={() => {
          setCollectionErrorMessage(null);
        }}
        onClose={handleCloseCollectionManager}
      />
    </div>
  );
}
