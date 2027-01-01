import {
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useServices } from "../../app/serviceContext";
import { MetadataHttpError } from "../../bridges/http/metadataHttpErrors";
import { diagnosticLogger } from "../../diagnostics/diagnosticLogger";
import { isAbortError } from "../../engine/zip/errors";
import { searchMergedMetadataCandidates } from "../../providers/metadata/metadataMatcher";
import type {
  MergedMetadataCandidate,
  MetadataProviderSearchError,
} from "../../providers/metadata/types";
import { buildMembershipSeriesMap } from "../../shared/bookshelf/collectionEvaluation";
import {
  filterCollectionsForVisibility,
  hasAnySecretRoot,
  isSeriesSecretOnly,
  resolveVisibleRootIds,
} from "../../shared/bookshelf/secretIsolation";
import { useSecretModeStore } from "../../shared/bookshelf/secretModeStore";
import { resolveRepresentativeVolumeNonEmpty } from "../../shared/bookshelf/seriesOrdering";
import {
  DEFAULT_WING_THEME_PRESET,
  type WingThemePreset,
} from "../../shared/bookshelf/wingTheme";
import { buildReaderVolumePath } from "../../shared/router/routeMatcher";
import { useRouter } from "../../shared/router/routerContext";
import { useDriveSyncStateStore } from "../../shared/sync/driveSyncStateStore";
import { useViewportVolumeObserver } from "../../shared/ui/useViewportVolumeObserver";
import type { UpdateManualMetadataInput } from "../../storage/repositories/seriesRepository";
import type {
  CollectionRecord,
  DriveSyncRootRecord,
  ReadingProgressRecord,
  SeriesRecord,
  VolumeRecord,
} from "../../storage/types";
import {
  type SeriesVolumeDisplayMode,
  useBookshelfUiStateStore,
} from "../bookshelf/bookshelfUiStateStore";
import {
  type SeriesDetailViewModel,
  buildSeriesDetailViewModel,
} from "../bookshelf/bookshelfViewModel";
import { MetadataSearchModal } from "./MetadataSearchModal";
import { SeriesCollectionsModal } from "./SeriesCollectionsModal";
import { SeriesDetailEmptyState } from "./SeriesDetailEmptyState";
import { SeriesDetailHeader } from "./SeriesDetailHeader";
import { SeriesMetadataEditModal } from "./SeriesMetadataEditModal";
import { SeriesSummaryCard } from "./SeriesSummaryCard";
import { SeriesVolumeListSection } from "./SeriesVolumeListSection";
import {
  VolumeCoverSettingsModal,
  type VolumeCoverSettingsSubmitInput,
} from "./VolumeCoverSettingsModal";
import type { SeriesDetailPageInitialSnapshot } from "./types";

export interface SeriesDetailPageProps {
  readonly seriesId: string;
  readonly initialSnapshot?: SeriesDetailPageInitialSnapshot;
  readonly onRegisterModalBack?: (closeModalFn: (() => void) | null) => void;
}

const ALL_PROVIDER_COUNT = 3;
const READER_PRESET_RESET_ERROR_MESSAGE =
  "作品別リーダー設定のリセットに失敗しました。";

function formatErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function reportSeriesDetailActionError(
  logMessage: string,
  detail: string,
  setError: (message: string) => void,
  uiMessage: string,
): void {
  diagnosticLogger.warn("series-detail", logMessage, detail);
  setError(uiMessage);
}

function isAbortedSearchError(error: unknown): boolean {
  return (
    isAbortError(error) ||
    (error instanceof MetadataHttpError && error.code === "ABORTED")
  );
}

function resolveWingThemePreset(
  roots: readonly DriveSyncRootRecord[],
  representativeRootFolderId: string | null,
): WingThemePreset {
  const matchedRoot = roots.find(
    (root) =>
      root.enabled === 1 && root.folderId === representativeRootFolderId,
  );
  return matchedRoot?.themePreset ?? DEFAULT_WING_THEME_PRESET;
}

function updateViewModelSeries(
  prev: SeriesDetailViewModel | null,
  series: SeriesRecord,
): SeriesDetailViewModel | null {
  if (prev === null) {
    return prev;
  }
  return {
    ...prev,
    series,
  };
}

export function SeriesDetailPage({
  seriesId,
  initialSnapshot,
  onRegisterModalBack,
}: SeriesDetailPageProps): ReactNode {
  const {
    googleAuthBridge,
    seriesRepo,
    volumesRepo,
    collectionsRepo,
    driveSyncRootsRepo,
    readingProgressRepo,
    zipIndexCacheRepo,
    coverExtractionScheduler,
    metadataRequestController,
    ndlMetadataClient,
    anilistMetadataClient,
    googleBooksMetadataClient,
    metadataEnrichmentScheduler,
    cloudBackupScheduler,
    coverBackupScheduler,
  } = useServices();
  const { navigate, replace, back, setBackBlocked } = useRouter();
  const isSecretVisible = useSecretModeStore((state) => state.isSecretVisible);
  const saveSeriesDetailScroll = useBookshelfUiStateStore(
    (state) => state.saveSeriesDetailScroll,
  );
  const clearSeriesDetailScroll = useBookshelfUiStateStore(
    (state) => state.clearSeriesDetailScroll,
  );
  const storeVolumeDisplayMode = useBookshelfUiStateStore(
    (state) => state.seriesVolumeDisplayMode,
  );
  const setStoreVolumeDisplayMode = useBookshelfUiStateStore(
    (state) => state.setSeriesVolumeDisplayMode,
  );
  const completedSyncCount = useDriveSyncStateStore(
    (state) => state.completedSyncCount,
  );
  const syncPhase = useDriveSyncStateStore((state) => state.phase);

  const hasSnapshot = initialSnapshot !== undefined;
  const readySnapshot =
    initialSnapshot?.kind === "ready" ? initialSnapshot : null;

  const mainRef = useRef<HTMLElement | null>(null);
  const collectionsButtonRef = useRef<HTMLButtonElement | null>(null);
  const openSearchButtonRef = useRef<HTMLButtonElement | null>(null);
  const openEditButtonRef = useRef<HTMLButtonElement | null>(null);
  const coverTriggerRef = useRef<HTMLElement | null>(null);
  const isMountedRef = useRef<boolean>(true);
  const searchAbortRef = useRef<AbortController | null>(null);
  const searchEpochRef = useRef<number>(0);
  const coverTotalPagesEpochRef = useRef<number>(0);
  const enabledRootIdsRef = useRef<ReadonlySet<string> | null>(null);
  const secretRootIdsRef = useRef<ReadonlySet<string>>(new Set());
  const isSecretOnlyRef = useRef<boolean>(false);
  const hasObservedSecretVisibleRef = useRef<boolean>(isSecretVisible);
  const prevSecretVisibleRef = useRef<boolean>(isSecretVisible);

  const [isSettled, setIsSettled] = useState<boolean>(
    hasSnapshot ? initialSnapshot.kind !== "loading" : false,
  );
  const [rawViewModel, setViewModel] = useState<SeriesDetailViewModel | null>(
    readySnapshot?.viewModel ?? null,
  );
  const viewModel = useMemo<SeriesDetailViewModel | null>(() => {
    if (
      rawViewModel === null ||
      hasSnapshot ||
      isSecretVisible ||
      secretRootIdsRef.current.size === 0
    ) {
      return rawViewModel;
    }
    const secretRootIds = secretRootIdsRef.current;
    const filteredVolumes = rawViewModel.volumes.filter(
      (item) => !secretRootIds.has(item.volume.rootFolderId),
    );
    if (filteredVolumes.length === rawViewModel.volumes.length) {
      return rawViewModel;
    }
    const visibleRootIds = new Set(
      filteredVolumes.map((item) => item.volume.rootFolderId),
    );
    const progressByVolumeId = new Map<string, ReadingProgressRecord>();
    for (const item of filteredVolumes) {
      if (item.progress !== null) {
        progressByVolumeId.set(item.volume.id, item.progress);
      }
    }
    return buildSeriesDetailViewModel({
      series: rawViewModel.series,
      volumes: filteredVolumes.map((item) => item.volume),
      enabledRootIds: visibleRootIds,
      progressByVolumeId,
    });
  }, [hasSnapshot, isSecretVisible, rawViewModel]);
  const [wingThemePreset, setWingThemePreset] = useState<WingThemePreset>(
    readySnapshot?.wingThemePreset ?? DEFAULT_WING_THEME_PRESET,
  );
  const [snapshotDisplayMode, setSnapshotDisplayMode] =
    useState<SeriesVolumeDisplayMode>(
      readySnapshot?.volumeDisplayMode ?? "shelf",
    );
  const [isCoverEditMode, setIsCoverEditMode] = useState<boolean>(
    readySnapshot?.isCoverEditMode ?? false,
  );
  const [manualCollections, setManualCollections] = useState<
    readonly CollectionRecord[]
  >(readySnapshot?.manualCollections ?? []);
  const [assignedCollectionIds, setAssignedCollectionIds] = useState<
    readonly string[]
  >(readySnapshot?.assignedCollectionIds ?? []);
  const [isGoogleConnected, setIsGoogleConnected] = useState<boolean>(() => {
    if (hasSnapshot) {
      return readySnapshot !== null
        ? (readySnapshot.isGoogleConnected ?? true)
        : false;
    }
    return googleAuthBridge.getCachedSession() !== null;
  });

  const [isSearchModalOpen, setIsSearchModalOpen] = useState<boolean>(
    readySnapshot?.searchModalState?.isOpen ?? false,
  );
  const [searchTitleQuery, setSearchTitleQuery] = useState<string>(
    readySnapshot?.searchModalState?.titleQuery ?? "",
  );
  const [searchAuthorQuery, setSearchAuthorQuery] = useState<string>(
    readySnapshot?.searchModalState?.authorQuery ?? "",
  );
  const [searchCandidates, setSearchCandidates] = useState<
    readonly MergedMetadataCandidate[]
  >(readySnapshot?.searchModalState?.candidates ?? []);
  const [searchProviderErrors, setSearchProviderErrors] = useState<
    readonly MetadataProviderSearchError[]
  >(readySnapshot?.searchModalState?.providerErrors ?? []);
  const [hasSearched, setHasSearched] = useState<boolean>(
    readySnapshot?.searchModalState?.hasSearched ?? false,
  );
  const [isSearching, setIsSearching] = useState<boolean>(
    readySnapshot?.searchModalState?.isSearching ?? false,
  );
  const [isApplyingCandidate, setIsApplyingCandidate] = useState<boolean>(
    readySnapshot?.searchModalState?.isApplying ?? false,
  );
  const [searchErrorMessage, setSearchErrorMessage] = useState<string | null>(
    readySnapshot?.searchModalState?.errorMessage ?? null,
  );

  const [isEditModalOpen, setIsEditModalOpen] = useState<boolean>(
    readySnapshot?.editModalState?.isOpen ?? false,
  );
  const [isSavingEdit, setIsSavingEdit] = useState<boolean>(
    readySnapshot?.editModalState?.isSaving ?? false,
  );
  const [editErrorMessage, setEditErrorMessage] = useState<string | null>(
    readySnapshot?.editModalState?.errorMessage ?? null,
  );

  const [isCollectionsModalOpen, setIsCollectionsModalOpen] = useState<boolean>(
    readySnapshot?.collectionsModalState?.isOpen ?? false,
  );
  const [isSavingCollections, setIsSavingCollections] = useState<boolean>(
    readySnapshot?.collectionsModalState?.isSaving ?? false,
  );
  const [collectionsErrorMessage, setCollectionsErrorMessage] = useState<
    string | null
  >(readySnapshot?.collectionsModalState?.errorMessage ?? null);

  const [editingCoverVolumeId, setEditingCoverVolumeId] = useState<
    string | null
  >(() =>
    readySnapshot?.coverSettingsModalState?.isOpen
      ? (readySnapshot.coverSettingsModalState.volumeId ??
        readySnapshot.viewModel.representativeVolume.id)
      : null,
  );
  const [editingCoverKnownTotalPages, setEditingCoverKnownTotalPages] =
    useState<number | null>(
      readySnapshot?.coverSettingsModalState?.knownTotalPages ?? null,
    );
  const [isSavingCoverSettings, setIsSavingCoverSettings] = useState<boolean>(
    readySnapshot?.coverSettingsModalState?.isSaving ?? false,
  );
  const [coverSettingsError, setCoverSettingsError] = useState<string | null>(
    readySnapshot?.coverSettingsModalState?.errorMessage ?? null,
  );

  const [isTogglingLock, setIsTogglingLock] = useState<boolean>(
    readySnapshot?.isSavingMetadata ?? false,
  );
  const [metadataActionError, setMetadataActionError] = useState<string | null>(
    readySnapshot?.metadataActionError ?? null,
  );
  const [isSavingReaderPreset, setIsSavingReaderPreset] = useState<boolean>(
    readySnapshot?.isSavingReaderPreset ?? false,
  );
  const [readerPresetActionError, setReaderPresetActionError] = useState<
    string | null
  >(readySnapshot?.readerPresetActionError ?? null);

  const editingCoverVolumeItem = useMemo(() => {
    if (editingCoverVolumeId === null || viewModel === null) {
      return null;
    }
    return (
      viewModel.volumes.find(
        (item) => item.volume.id === editingCoverVolumeId,
      ) ?? null
    );
  }, [editingCoverVolumeId, viewModel]);

  const isCoverSettingsModalOpen = editingCoverVolumeItem !== null;
  const effectiveVolumeDisplayMode = hasSnapshot
    ? snapshotDisplayMode
    : storeVolumeDisplayMode;

  const isAnyModalOpen =
    isSearchModalOpen ||
    isEditModalOpen ||
    isCollectionsModalOpen ||
    isCoverSettingsModalOpen;
  const isSavingMetadata =
    isApplyingCandidate || isSavingEdit || isTogglingLock;
  const isBackBlocked =
    isSavingMetadata ||
    isSavingCollections ||
    isSavingCoverSettings ||
    isSavingReaderPreset;

  const assignedCollections = useMemo(() => {
    const idSet = new Set(assignedCollectionIds);
    return manualCollections.filter((collection) => idSet.has(collection.id));
  }, [assignedCollectionIds, manualCollections]);

  const viewModelRef = useRef<SeriesDetailViewModel | null>(viewModel);
  viewModelRef.current = viewModel;
  const searchTitleQueryRef = useRef<string>(searchTitleQuery);
  searchTitleQueryRef.current = searchTitleQuery;
  const searchAuthorQueryRef = useRef<string>(searchAuthorQuery);
  searchAuthorQueryRef.current = searchAuthorQuery;
  const isSearchModalOpenRef = useRef<boolean>(isSearchModalOpen);
  isSearchModalOpenRef.current = isSearchModalOpen;
  const isEditModalOpenRef = useRef<boolean>(isEditModalOpen);
  isEditModalOpenRef.current = isEditModalOpen;
  const isCollectionsModalOpenRef = useRef<boolean>(isCollectionsModalOpen);
  isCollectionsModalOpenRef.current = isCollectionsModalOpen;
  const isAnyModalOpenRef = useRef<boolean>(isAnyModalOpen);
  isAnyModalOpenRef.current = isAnyModalOpen;
  const editingCoverVolumeItemRef = useRef(editingCoverVolumeItem);
  editingCoverVolumeItemRef.current = editingCoverVolumeItem;
  const isSearchingRef = useRef<boolean>(isSearching);
  isSearchingRef.current = isSearching;
  const isApplyingCandidateRef = useRef<boolean>(isApplyingCandidate);
  isApplyingCandidateRef.current = isApplyingCandidate;
  const isSavingEditRef = useRef<boolean>(isSavingEdit);
  isSavingEditRef.current = isSavingEdit;
  const isSavingCollectionsRef = useRef<boolean>(isSavingCollections);
  isSavingCollectionsRef.current = isSavingCollections;
  const isSavingCoverSettingsRef = useRef<boolean>(isSavingCoverSettings);
  isSavingCoverSettingsRef.current = isSavingCoverSettings;
  const isTogglingLockRef = useRef<boolean>(isTogglingLock);
  isTogglingLockRef.current = isTogglingLock;
  const isSavingMetadataRef = useRef<boolean>(isSavingMetadata);
  isSavingMetadataRef.current = isSavingMetadata;
  const isSavingReaderPresetRef = useRef<boolean>(isSavingReaderPreset);
  isSavingReaderPresetRef.current = isSavingReaderPreset;
  const isBackBlockedRef = useRef<boolean>(isBackBlocked);
  isBackBlockedRef.current = isBackBlocked;

  const effectiveIsSyncing = hasSnapshot
    ? readySnapshot !== null
      ? (readySnapshot.isSyncing ?? false)
      : false
    : syncPhase === "syncing";
  const canRetryCovers = isGoogleConnected && !effectiveIsSyncing;

  const pendingVolumeIds = useMemo(
    () =>
      viewModel === null
        ? []
        : viewModel.volumes
            .filter((item) => item.volume.coverStatus === "pending")
            .map((item) => item.volume.id),
    [viewModel],
  );

  useViewportVolumeObserver({
    containerRef: mainRef,
    screenKey: "series-detail",
    scheduler: coverExtractionScheduler,
    secondaryScheduler: coverBackupScheduler,
    pendingVolumeIds,
    enabled: !hasSnapshot,
    scanKey: `${seriesId}:${effectiveVolumeDisplayMode}`,
  });

  useEffect(() => {
    if (hasSnapshot) {
      return;
    }
    setIsCoverEditMode(false);
    setEditingCoverVolumeId(null);
    setEditingCoverKnownTotalPages(null);
    setCoverSettingsError(null);
    coverTotalPagesEpochRef.current += 1;
  }, [hasSnapshot, seriesId]);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      searchAbortRef.current?.abort();
      searchAbortRef.current = null;
    };
  }, []);

  useEffect(() => {
    setBackBlocked(isBackBlocked);
    return () => {
      setBackBlocked(false);
    };
  }, [isBackBlocked, setBackBlocked]);

  useEffect(() => {
    if (hasSnapshot) {
      return;
    }

    let isActive = true;
    const unsubscribe = googleAuthBridge.subscribeSession((session) => {
      setIsGoogleConnected(session !== null);
    });

    if (googleAuthBridge.getCachedSession() === null) {
      void googleAuthBridge
        .getSession()
        .then((session) => {
          if (isActive) {
            setIsGoogleConnected(session !== null);
          }
        })
        .catch(() => {
          if (isActive) {
            setIsGoogleConnected(false);
          }
        });
    }

    return () => {
      isActive = false;
      unsubscribe();
    };
  }, [googleAuthBridge, hasSnapshot]);

  useEffect(() => {
    if (hasSnapshot) {
      return;
    }
    return coverExtractionScheduler.subscribeVolumeUpdated((event) => {
      if (event.seriesId !== seriesId) {
        return;
      }
      setViewModel((prev) => {
        if (prev === null) {
          return prev;
        }
        let changed = false;
        const nextRepresentativeVolume =
          prev.representativeVolume.id === event.volumeId
            ? ((changed = true),
              {
                ...prev.representativeVolume,
                coverStatus: event.coverStatus,
                coverBlob: event.coverBlob,
                coverUpdatedAt: event.coverUpdatedAt,
              })
            : prev.representativeVolume;
        const nextVolumes = prev.volumes.map((item) => {
          if (item.volume.id !== event.volumeId) {
            return item;
          }
          changed = true;
          return {
            ...item,
            volume: {
              ...item.volume,
              coverStatus: event.coverStatus,
              coverBlob: event.coverBlob,
              coverUpdatedAt: event.coverUpdatedAt,
            },
          };
        });
        if (!changed) {
          return prev;
        }
        return {
          ...prev,
          representativeVolume: nextRepresentativeVolume,
          volumes: nextVolumes,
        };
      });
    });
  }, [coverExtractionScheduler, hasSnapshot, seriesId]);

  useEffect(() => {
    if (hasSnapshot) {
      return;
    }
    return metadataEnrichmentScheduler.subscribeSeriesUpdated((event) => {
      if (event.series.id !== seriesId) {
        return;
      }
      setViewModel((prev) => {
        if (prev === null || prev.series === event.series) {
          return prev;
        }
        return {
          ...prev,
          series: event.series,
        };
      });
    });
  }, [hasSnapshot, metadataEnrichmentScheduler, seriesId]);

  const evictSecretOnlySeries = useCallback(() => {
    searchEpochRef.current += 1;
    searchAbortRef.current?.abort();
    searchAbortRef.current = null;
    isSearchingRef.current = false;
    setIsSearching(false);
    setIsSearchModalOpen(false);
    setIsEditModalOpen(false);
    setIsCollectionsModalOpen(false);
    coverTotalPagesEpochRef.current += 1;
    setEditingCoverVolumeId(null);
    setEditingCoverKnownTotalPages(null);
    setCoverSettingsError(null);
    useBookshelfUiStateStore.getState().returnToEntrance();
    replace("/");
  }, [replace]);

  useEffect(() => {
    if (hasSnapshot) {
      return;
    }
    if (isSecretVisible) {
      hasObservedSecretVisibleRef.current = true;
    }
    const wasVisible = prevSecretVisibleRef.current;
    prevSecretVisibleRef.current = isSecretVisible;
    if (!wasVisible || isSecretVisible) {
      return;
    }
    setIsCollectionsModalOpen(false);
    setManualCollections([]);
    coverTotalPagesEpochRef.current += 1;
    setEditingCoverVolumeId(null);
    setEditingCoverKnownTotalPages(null);
    setCoverSettingsError(null);
    if (!isSecretOnlyRef.current) {
      return;
    }
    evictSecretOnlySeries();
  }, [evictSecretOnlySeries, hasSnapshot, isSecretVisible]);

  useEffect(() => {
    if (hasSnapshot) {
      return;
    }

    let isCancelled = false;

    void (async () => {
      try {
        const [rawSeries, roots, rawVolumes] = await Promise.all([
          seriesRepo.getById(seriesId),
          driveSyncRootsRepo.listActive(),
          volumesRepo.listBySeriesId(seriesId),
        ]);
        if (isCancelled) {
          return;
        }

        const activeSeries =
          rawSeries !== null && rawSeries.deletedAt === null ? rawSeries : null;
        const visibleRootIds = resolveVisibleRootIds(roots, isSecretVisible);
        const secretRootIds = new Set(
          roots
            .filter((root) => root.isSecret === 1)
            .map((root) => root.folderId),
        );
        secretRootIdsRef.current = secretRootIds;
        const isSecretOnly = isSeriesSecretOnly(rawVolumes, roots);
        isSecretOnlyRef.current = isSecretOnly;

        const isLoadActiveAfterSecretCheck = (): boolean => {
          if (isCancelled) {
            return false;
          }
          if (
            isSecretOnly &&
            hasObservedSecretVisibleRef.current &&
            !useSecretModeStore.getState().isSecretVisible
          ) {
            evictSecretOnlySeries();
            return false;
          }
          return true;
        };

        if (!isLoadActiveAfterSecretCheck()) {
          return;
        }

        const visibleVolumeIds = new Set(
          rawVolumes
            .filter(
              (volume) =>
                volume.seriesId === seriesId &&
                volume.isTrashed === 0 &&
                visibleRootIds.has(volume.rootFolderId),
            )
            .map((volume) => volume.id),
        );

        let progressByVolumeId: ReadonlyMap<string, ReadingProgressRecord> =
          new Map();
        let nextManualCollections: readonly CollectionRecord[] = [];
        let nextAssignedCollectionIds: readonly string[] = [];
        if (activeSeries !== null && visibleVolumeIds.size > 0) {
          const shouldFilterSecretManualCollections =
            !isSecretVisible && hasAnySecretRoot(roots);
          const [
            progressMap,
            activeCollections,
            assignedIds,
            allVisibleVolumes,
            secretVolumes,
            activeMemberships,
          ] = await Promise.all([
            readingProgressRepo.listByVolumeIds(visibleVolumeIds),
            collectionsRepo.listActiveCollections(),
            collectionsRepo.listCollectionIdsBySeriesId(seriesId),
            shouldFilterSecretManualCollections
              ? volumesRepo.listVisibleByEnabledRoots(visibleRootIds)
              : Promise.resolve([]),
            shouldFilterSecretManualCollections
              ? volumesRepo.listVisibleByEnabledRoots(secretRootIds)
              : Promise.resolve([]),
            shouldFilterSecretManualCollections
              ? collectionsRepo.listActiveMemberships()
              : Promise.resolve([]),
          ]);
          if (!isLoadActiveAfterSecretCheck()) {
            return;
          }
          progressByVolumeId = progressMap;
          const rawManualCollections = activeCollections.filter(
            (collection) => collection.kind === "manual",
          );
          if (shouldFilterSecretManualCollections) {
            const visibleSeriesIds = new Set(
              allVisibleVolumes.map((volume) => volume.seriesId),
            );
            const secretSeriesIds = new Set(
              secretVolumes.map((volume) => volume.seriesId),
            );
            nextManualCollections = filterCollectionsForVisibility({
              collections: rawManualCollections,
              membershipMap: buildMembershipSeriesMap(activeMemberships),
              secretRootIds,
              secretSeriesIds,
              visibleSeriesIds,
              isSecretVisible: false,
            });
          } else {
            nextManualCollections = rawManualCollections;
          }
          nextAssignedCollectionIds = assignedIds;
        }

        const nextViewModel = buildSeriesDetailViewModel({
          series: activeSeries,
          volumes: rawVolumes,
          enabledRootIds: visibleRootIds,
          progressByVolumeId,
        });
        enabledRootIdsRef.current = visibleRootIds;
        setWingThemePreset(
          resolveWingThemePreset(
            roots,
            nextViewModel?.representativeVolume.rootFolderId ?? null,
          ),
        );
        setManualCollections(nextManualCollections);
        setAssignedCollectionIds(nextAssignedCollectionIds);
        setViewModel(nextViewModel);
        setIsSettled(true);
      } catch (error) {
        if (isCancelled) {
          return;
        }
        diagnosticLogger.warn(
          "series-detail",
          "シリーズ詳細の読み込みに失敗しました",
          `${seriesId}: ${formatErrorMessage(error)}`,
        );
        enabledRootIdsRef.current = null;
        setWingThemePreset(DEFAULT_WING_THEME_PRESET);
        setManualCollections([]);
        setAssignedCollectionIds([]);
        setViewModel(null);
        setIsSettled(true);
      }
    })();

    return () => {
      isCancelled = true;
    };
  }, [
    hasSnapshot,
    seriesId,
    completedSyncCount,
    isSecretVisible,
    evictSecretOnlySeries,
    seriesRepo,
    volumesRepo,
    collectionsRepo,
    driveSyncRootsRepo,
    readingProgressRepo,
  ]);

  useEffect(() => {
    const saved = useBookshelfUiStateStore.getState().seriesDetailScroll;
    if (saved === null || saved.seriesId !== seriesId) {
      window.scrollTo(0, 0);
    }
  }, [seriesId]);

  useEffect(() => {
    if (!isSettled) {
      return;
    }
    const saved = useBookshelfUiStateStore.getState().seriesDetailScroll;
    if (saved === null) {
      return;
    }
    if (saved.seriesId === seriesId) {
      window.scrollTo(0, saved.scrollY);
    }
    clearSeriesDetailScroll();
  }, [isSettled, seriesId, clearSeriesDetailScroll]);

  const handleCloseMetadataSearch = useCallback(() => {
    if (isApplyingCandidateRef.current) {
      return;
    }
    searchEpochRef.current += 1;
    searchAbortRef.current?.abort();
    searchAbortRef.current = null;
    isSearchingRef.current = false;
    setIsSearching(false);
    setIsSearchModalOpen(false);
  }, []);

  const handleCloseMetadataEdit = useCallback(() => {
    if (isSavingEditRef.current) {
      return;
    }
    setIsEditModalOpen(false);
  }, []);

  const handleCloseCollections = useCallback(() => {
    if (isSavingCollectionsRef.current) {
      return;
    }
    setIsCollectionsModalOpen(false);
  }, []);

  const handleCloseCoverSettings = useCallback(() => {
    if (isSavingCoverSettingsRef.current) {
      return;
    }
    coverTotalPagesEpochRef.current += 1;
    setEditingCoverVolumeId(null);
    setEditingCoverKnownTotalPages(null);
    setCoverSettingsError(null);
  }, []);

  const handleCloseActiveModal = useCallback(() => {
    if (isBackBlockedRef.current) {
      return;
    }
    if (isSearchModalOpenRef.current) {
      handleCloseMetadataSearch();
      return;
    }
    if (isEditModalOpenRef.current) {
      handleCloseMetadataEdit();
      return;
    }
    if (isCollectionsModalOpenRef.current) {
      handleCloseCollections();
      return;
    }
    handleCloseCoverSettings();
  }, [
    handleCloseCollections,
    handleCloseCoverSettings,
    handleCloseMetadataEdit,
    handleCloseMetadataSearch,
  ]);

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

  const handleBack = useCallback(() => {
    back();
  }, [back]);

  const handleSelectVolume = useCallback(
    (volumeId: string) => {
      const isAnyMutationInFlight = [
        isBackBlockedRef,
        isApplyingCandidateRef,
        isSavingEditRef,
        isTogglingLockRef,
        isSavingCollectionsRef,
        isSavingCoverSettingsRef,
        isSavingReaderPresetRef,
      ].some((ref) => ref.current);
      if (isAnyMutationInFlight) {
        return;
      }
      saveSeriesDetailScroll(seriesId, window.scrollY);
      coverExtractionScheduler.pause("reader");
      metadataRequestController.pause("reader");
      metadataEnrichmentScheduler.pause("reader");
      cloudBackupScheduler.pause("reader");
      coverBackupScheduler.pause("reader");
      navigate(buildReaderVolumePath(volumeId), {
        readerOrigin: "series-detail",
        seriesId,
      });
    },
    [
      cloudBackupScheduler,
      coverBackupScheduler,
      coverExtractionScheduler,
      metadataEnrichmentScheduler,
      metadataRequestController,
      navigate,
      saveSeriesDetailScroll,
      seriesId,
    ],
  );

  const handleRetryFailedCovers = useCallback(() => {
    void coverExtractionScheduler.retryFailedCovers({ seriesId });
  }, [coverExtractionScheduler, seriesId]);

  const handleReextractAllCovers = useCallback(() => {
    void coverExtractionScheduler
      .reextractSeriesCovers(seriesId)
      .catch((error: unknown) => {
        diagnosticLogger.warn(
          "series-detail",
          "作品の表紙一括再抽出の開始に失敗しました",
          formatErrorMessage(error),
        );
      });
  }, [coverExtractionScheduler, seriesId]);

  const handleChangeVolumeDisplayMode = useCallback(
    (mode: SeriesVolumeDisplayMode) => {
      if (hasSnapshot) {
        setSnapshotDisplayMode(mode);
        return;
      }
      setStoreVolumeDisplayMode(mode);
    },
    [hasSnapshot, setStoreVolumeDisplayMode],
  );

  const handleToggleCoverEditMode = useCallback(() => {
    if (isSavingCoverSettingsRef.current) {
      return;
    }
    setIsCoverEditMode((prev) => !prev);
  }, []);

  const handleOpenVolumeCoverSettings = useCallback(
    (volumeId: string, triggerElement?: HTMLElement | null) => {
      const current = viewModelRef.current;
      if (
        current === null ||
        isBackBlockedRef.current ||
        isAnyModalOpenRef.current
      ) {
        return;
      }
      const targetItem = current.volumes.find(
        (item) => item.volume.id === volumeId,
      );
      if (targetItem === undefined) {
        return;
      }
      coverTriggerRef.current = triggerElement ?? null;
      coverTotalPagesEpochRef.current += 1;
      const requestEpoch = coverTotalPagesEpochRef.current;
      const progressTotalPages = targetItem.progress?.totalPageCount ?? null;
      const initialKnownTotalPages =
        progressTotalPages !== null && progressTotalPages >= 1
          ? progressTotalPages
          : null;
      setEditingCoverVolumeId(volumeId);
      setEditingCoverKnownTotalPages(initialKnownTotalPages);
      setCoverSettingsError(null);

      if (initialKnownTotalPages !== null) {
        return;
      }

      const { driveFileId, md5Checksum, fileSize } = targetItem.volume;
      const cacheKey = `gdrive:${driveFileId}:${md5Checksum ?? fileSize}`;
      void zipIndexCacheRepo
        .get(cacheKey)
        .then((entries) => {
          if (
            !isMountedRef.current ||
            coverTotalPagesEpochRef.current !== requestEpoch
          ) {
            return;
          }
          if (entries !== null && entries.length >= 1) {
            setEditingCoverKnownTotalPages(entries.length);
          }
        })
        .catch((error: unknown) => {
          if (
            !isMountedRef.current ||
            coverTotalPagesEpochRef.current !== requestEpoch
          ) {
            return;
          }
          diagnosticLogger.warn(
            "series-detail",
            "ZIP目次キャッシュからの総ページ数取得に失敗しました",
            formatErrorMessage(error),
          );
        });
    },
    [zipIndexCacheRepo],
  );

  const handleSaveVolumeCoverSettings = useCallback(
    async (input: VolumeCoverSettingsSubmitInput): Promise<void> => {
      const current = viewModelRef.current;
      const targetItem = editingCoverVolumeItemRef.current;
      if (
        isSavingCoverSettingsRef.current ||
        current === null ||
        targetItem === null
      ) {
        return;
      }
      const targetVolume = targetItem.volume;

      const needsCoverReextract =
        input.applyToSeries ||
        input.coverCropMode !== targetVolume.coverCropMode ||
        input.coverPageIndex !== targetVolume.coverPageIndex ||
        targetVolume.coverStatus !== "ready";

      const wasExplicitRep =
        current.series.representativeVolumeId === targetVolume.id;
      let nextRepresentativeVolumeId: string | null | undefined;
      if (input.setAsRepresentative && !wasExplicitRep) {
        nextRepresentativeVolumeId = targetVolume.id;
      } else if (!input.setAsRepresentative && wasExplicitRep) {
        nextRepresentativeVolumeId = null;
      }

      isSavingCoverSettingsRef.current = true;
      setIsSavingCoverSettings(true);
      setCoverSettingsError(null);

      try {
        if (needsCoverReextract) {
          const enabledRootIds = enabledRootIdsRef.current;
          const updatedVolumes = await volumesRepo.updateCoverSettings({
            volumeId: targetVolume.id,
            coverCropMode: input.coverCropMode,
            coverPageIndex: input.coverPageIndex,
            applyToSeries: input.applyToSeries,
            ...(enabledRootIds !== null ? { enabledRootIds } : {}),
          });
          if (!isMountedRef.current) {
            return;
          }
          if (updatedVolumes.length > 0) {
            const updatedVolumeById = new Map(
              updatedVolumes.map((volume) => [volume.id, volume]),
            );
            setViewModel((prev) => {
              if (prev === null) {
                return prev;
              }
              const nextVolumes = prev.volumes.map((item) => {
                const updated = updatedVolumeById.get(item.volume.id);
                return updated === undefined
                  ? item
                  : { ...item, volume: updated };
              });
              const nextVolumeRecords = nextVolumes.map((item) => item.volume);
              const nextRepresentativeVolume =
                resolveRepresentativeVolumeNonEmpty(
                  prev.series,
                  nextVolumeRecords as [VolumeRecord, ...VolumeRecord[]],
                );
              return {
                ...prev,
                representativeVolume: nextRepresentativeVolume,
                volumes: nextVolumes,
              };
            });
            void coverExtractionScheduler.notifyVolumesPending(updatedVolumes);
            cloudBackupScheduler.notifyDataChanged();
            coverBackupScheduler.notifyCoversChanged();
          }
        }

        if (nextRepresentativeVolumeId !== undefined) {
          const updatedSeries: SeriesRecord | null =
            await seriesRepo.setRepresentativeVolumeId(
              seriesId,
              nextRepresentativeVolumeId,
            );
          if (!isMountedRef.current) {
            return;
          }
          if (updatedSeries !== null) {
            setViewModel((prev) => {
              if (prev === null) {
                return prev;
              }
              const volumeRecords = prev.volumes.map((item) => item.volume);
              const nextRepresentativeVolume =
                resolveRepresentativeVolumeNonEmpty(
                  updatedSeries,
                  volumeRecords as [VolumeRecord, ...VolumeRecord[]],
                );
              return {
                ...prev,
                series: updatedSeries,
                representativeVolume: nextRepresentativeVolume,
              };
            });
            cloudBackupScheduler.notifyDataChanged();
            coverBackupScheduler.notifyCoversChanged();
          }
        }

        coverTotalPagesEpochRef.current += 1;
        setEditingCoverVolumeId(null);
        setEditingCoverKnownTotalPages(null);
      } catch (error: unknown) {
        if (!isMountedRef.current) {
          return;
        }
        diagnosticLogger.warn(
          "series-detail",
          "表紙設定の保存に失敗しました",
          formatErrorMessage(error),
        );
        setCoverSettingsError(
          "表紙設定の保存に失敗しました。時間をおいて再試行してください。",
        );
      } finally {
        if (isMountedRef.current) {
          isSavingCoverSettingsRef.current = false;
          setIsSavingCoverSettings(false);
        }
      }
    },
    [
      cloudBackupScheduler,
      coverBackupScheduler,
      coverExtractionScheduler,
      seriesId,
      seriesRepo,
      volumesRepo,
    ],
  );

  const handleOpenMetadataSearch = useCallback(() => {
    const current = viewModelRef.current;
    if (
      current === null ||
      isBackBlockedRef.current ||
      isAnyModalOpenRef.current
    ) {
      return;
    }
    setSearchTitleQuery(current.series.title);
    setSearchAuthorQuery(current.series.authors[0] ?? "");
    setSearchCandidates([]);
    setSearchProviderErrors([]);
    setHasSearched(false);
    setSearchErrorMessage(null);
    setMetadataActionError(null);
    setIsSearchModalOpen(true);
  }, []);

  const handleOpenMetadataEdit = useCallback(() => {
    if (
      viewModelRef.current === null ||
      isBackBlockedRef.current ||
      isAnyModalOpenRef.current
    ) {
      return;
    }
    setEditErrorMessage(null);
    setMetadataActionError(null);
    setIsEditModalOpen(true);
  }, []);

  const handleOpenCollections = useCallback(() => {
    if (
      viewModelRef.current === null ||
      isBackBlockedRef.current ||
      isAnyModalOpenRef.current
    ) {
      return;
    }
    setCollectionsErrorMessage(null);
    setMetadataActionError(null);
    setIsCollectionsModalOpen(true);
  }, []);

  const handleQuickCreateManualCollection = useCallback(
    async (name: string): Promise<CollectionRecord | null> => {
      if (isSavingCollectionsRef.current) {
        return null;
      }
      isSavingCollectionsRef.current = true;
      setIsSavingCollections(true);
      setCollectionsErrorMessage(null);

      let createdCollection: CollectionRecord | null = null;
      try {
        const created = await collectionsRepo.createManualCollection(name);
        cloudBackupScheduler.notifyDataChanged();
        if (isMountedRef.current) {
          setManualCollections((prev) => [...prev, created]);
          createdCollection = created;
        }
      } catch (error: unknown) {
        if (isMountedRef.current) {
          const message = formatErrorMessage(error);
          diagnosticLogger.warn(
            "series-detail",
            "手動コレクションの作成に失敗しました",
            message,
          );
          setCollectionsErrorMessage(message);
        }
      } finally {
        if (isMountedRef.current) {
          isSavingCollectionsRef.current = false;
          setIsSavingCollections(false);
        }
      }
      return createdCollection;
    },
    [cloudBackupScheduler, collectionsRepo],
  );

  const handleSaveCollections = useCallback(
    async (selectedIds: readonly string[]): Promise<void> => {
      if (isSavingCollectionsRef.current) {
        return;
      }
      isSavingCollectionsRef.current = true;
      setIsSavingCollections(true);
      setCollectionsErrorMessage(null);

      try {
        const savedIds = await collectionsRepo.setSeriesCollections(
          seriesId,
          selectedIds,
        );
        cloudBackupScheduler.notifyDataChanged();
        if (!isMountedRef.current) {
          return;
        }
        setAssignedCollectionIds(savedIds);
        setIsCollectionsModalOpen(false);
      } catch (error: unknown) {
        if (!isMountedRef.current) {
          return;
        }
        diagnosticLogger.warn(
          "series-detail",
          "コレクション所属の保存に失敗しました",
          formatErrorMessage(error),
        );
        setCollectionsErrorMessage(
          "コレクション設定の保存に失敗しました。時間をおいて再試行してください。",
        );
      } finally {
        if (isMountedRef.current) {
          isSavingCollectionsRef.current = false;
          setIsSavingCollections(false);
        }
      }
    },
    [cloudBackupScheduler, collectionsRepo, seriesId],
  );

  const handleSearchMetadata = useCallback(async () => {
    if (isSearchingRef.current || isApplyingCandidateRef.current) {
      return;
    }
    const trimmedTitle = searchTitleQueryRef.current.trim();
    if (trimmedTitle.length === 0) {
      return;
    }
    const trimmedAuthor = searchAuthorQueryRef.current.trim();

    searchEpochRef.current += 1;
    const requestEpoch = searchEpochRef.current;
    const controller = new AbortController();
    searchAbortRef.current = controller;

    isSearchingRef.current = true;
    setIsSearching(true);
    setSearchErrorMessage(null);
    setSearchProviderErrors([]);

    try {
      const result = await searchMergedMetadataCandidates({
        query: {
          title: trimmedTitle,
          ...(trimmedAuthor.length > 0 ? { authors: [trimmedAuthor] } : {}),
          maxResults: 5,
        },
        ndlClient: ndlMetadataClient,
        anilistClient: anilistMetadataClient,
        googleBooksClient: googleBooksMetadataClient,
        signal: controller.signal,
      });
      if (!isMountedRef.current || searchEpochRef.current !== requestEpoch) {
        return;
      }
      if (
        result.candidates.length === 0 &&
        result.providerErrors.length === ALL_PROVIDER_COUNT
      ) {
        setSearchCandidates([]);
        setSearchProviderErrors([]);
        setSearchErrorMessage(
          "書誌候補の検索に失敗しました。通信環境を確認して再試行してください。",
        );
        setHasSearched(true);
        return;
      }
      setSearchCandidates(result.candidates);
      setSearchProviderErrors(result.providerErrors);
      setHasSearched(true);
    } catch (error: unknown) {
      if (
        !isMountedRef.current ||
        searchEpochRef.current !== requestEpoch ||
        isAbortedSearchError(error)
      ) {
        return;
      }
      diagnosticLogger.warn(
        "series-detail",
        "書誌候補の検索に失敗しました",
        formatErrorMessage(error),
      );
      setSearchCandidates([]);
      setSearchProviderErrors([]);
      setSearchErrorMessage(
        "書誌候補の検索に失敗しました。通信環境を確認して再試行してください。",
      );
      setHasSearched(true);
    } finally {
      if (searchAbortRef.current === controller) {
        searchAbortRef.current = null;
      }
      if (isMountedRef.current && searchEpochRef.current === requestEpoch) {
        isSearchingRef.current = false;
        setIsSearching(false);
      }
    }
  }, [anilistMetadataClient, googleBooksMetadataClient, ndlMetadataClient]);

  const handleApplyMetadataCandidate = useCallback(
    async (candidate: MergedMetadataCandidate) => {
      if (
        isApplyingCandidateRef.current ||
        isSearchingRef.current ||
        viewModelRef.current === null
      ) {
        return;
      }
      isApplyingCandidateRef.current = true;
      setIsApplyingCandidate(true);
      setSearchErrorMessage(null);

      try {
        const updatedSeries = await seriesRepo.applyMetadataCandidate(
          seriesId,
          candidate,
        );
        if (!isMountedRef.current) {
          return;
        }
        if (updatedSeries !== null) {
          setViewModel((prev) => updateViewModelSeries(prev, updatedSeries));
          cloudBackupScheduler.notifyDataChanged();
        }
        void metadataEnrichmentScheduler.syncQueue();
        setIsSearchModalOpen(false);
      } catch (error: unknown) {
        if (!isMountedRef.current) {
          return;
        }
        diagnosticLogger.warn(
          "series-detail",
          "書誌候補の適用に失敗しました",
          formatErrorMessage(error),
        );
        setSearchErrorMessage(
          "書誌候補の適用に失敗しました。時間をおいて再試行してください。",
        );
      } finally {
        if (isMountedRef.current) {
          isApplyingCandidateRef.current = false;
          setIsApplyingCandidate(false);
        }
      }
    },
    [cloudBackupScheduler, metadataEnrichmentScheduler, seriesId, seriesRepo],
  );

  const handleSaveManualMetadata = useCallback(
    async (input: UpdateManualMetadataInput) => {
      if (isSavingEditRef.current || viewModelRef.current === null) {
        return;
      }
      isSavingEditRef.current = true;
      setIsSavingEdit(true);
      setEditErrorMessage(null);

      try {
        const updatedSeries = await seriesRepo.updateManualMetadata(
          seriesId,
          input,
        );
        if (!isMountedRef.current) {
          return;
        }
        if (updatedSeries !== null) {
          setViewModel((prev) => updateViewModelSeries(prev, updatedSeries));
          cloudBackupScheduler.notifyDataChanged();
        }
        void metadataEnrichmentScheduler.syncQueue();
        setIsEditModalOpen(false);
      } catch (error: unknown) {
        if (!isMountedRef.current) {
          return;
        }
        diagnosticLogger.warn(
          "series-detail",
          "書誌情報の保存に失敗しました",
          formatErrorMessage(error),
        );
        setEditErrorMessage(
          "書誌情報の保存に失敗しました。時間をおいて再試行してください。",
        );
      } finally {
        if (isMountedRef.current) {
          isSavingEditRef.current = false;
          setIsSavingEdit(false);
        }
      }
    },
    [cloudBackupScheduler, metadataEnrichmentScheduler, seriesId, seriesRepo],
  );

  const handleToggleMetadataLock = useCallback(async () => {
    const current = viewModelRef.current;
    if (
      isTogglingLockRef.current ||
      isSavingMetadataRef.current ||
      isSavingReaderPresetRef.current ||
      current === null
    ) {
      return;
    }
    const previousSeries = current.series;
    const nextLocked = !previousSeries.metadataLocked;

    isTogglingLockRef.current = true;
    setIsTogglingLock(true);
    setMetadataActionError(null);
    setViewModel((prev) =>
      updateViewModelSeries(prev, {
        ...previousSeries,
        metadataLocked: nextLocked,
      }),
    );

    try {
      const updatedSeries = await seriesRepo.setMetadataLocked(
        seriesId,
        nextLocked,
      );
      if (!isMountedRef.current) {
        return;
      }
      setViewModel((prev) =>
        updateViewModelSeries(prev, updatedSeries ?? previousSeries),
      );
      if (updatedSeries !== null) {
        cloudBackupScheduler.notifyDataChanged();
      }
      void metadataEnrichmentScheduler.syncQueue();
    } catch (error: unknown) {
      if (!isMountedRef.current) {
        return;
      }
      setViewModel((prev) => updateViewModelSeries(prev, previousSeries));
      reportSeriesDetailActionError(
        "書誌ロック状態の更新に失敗しました",
        formatErrorMessage(error),
        setMetadataActionError,
        "書誌ロック状態の更新に失敗しました。",
      );
    } finally {
      if (isMountedRef.current) {
        isTogglingLockRef.current = false;
        setIsTogglingLock(false);
      }
    }
  }, [cloudBackupScheduler, metadataEnrichmentScheduler, seriesId, seriesRepo]);

  const handleResetReaderPreset = useCallback(async () => {
    if (
      isSavingReaderPresetRef.current ||
      isBackBlockedRef.current ||
      viewModelRef.current === null
    ) {
      return;
    }

    isSavingReaderPresetRef.current = true;
    setIsSavingReaderPreset(true);
    setReaderPresetActionError(null);

    try {
      const updatedSeries = await seriesRepo.setReaderPreset(seriesId, null);
      if (!isMountedRef.current) {
        return;
      }
      if (updatedSeries === null) {
        reportSeriesDetailActionError(
          "作品別リーダー設定のリセット対象作品が見つかりませんでした",
          seriesId,
          setReaderPresetActionError,
          READER_PRESET_RESET_ERROR_MESSAGE,
        );
        return;
      }
      setViewModel((prev) => updateViewModelSeries(prev, updatedSeries));
      cloudBackupScheduler.notifyDataChanged();
    } catch (error: unknown) {
      if (!isMountedRef.current) {
        return;
      }
      reportSeriesDetailActionError(
        "作品別リーダー設定のリセットに失敗しました",
        formatErrorMessage(error),
        setReaderPresetActionError,
        READER_PRESET_RESET_ERROR_MESSAGE,
      );
    } finally {
      if (isMountedRef.current) {
        isSavingReaderPresetRef.current = false;
        setIsSavingReaderPreset(false);
      }
    }
  }, [cloudBackupScheduler, seriesId, seriesRepo]);

  if (
    !hasSnapshot &&
    !isSecretVisible &&
    hasObservedSecretVisibleRef.current &&
    isSecretOnlyRef.current
  ) {
    return (
      <div
        data-testid="series-detail-page"
        className="min-h-screen bg-slate-950 text-slate-100"
      />
    );
  }

  return (
    <div
      data-testid="series-detail-page"
      className="min-h-screen bg-slate-950 text-slate-100"
    >
      <div data-testid="series-detail-main-content" inert={isAnyModalOpen}>
        <SeriesDetailHeader
          title={viewModel?.series.title ?? null}
          isBackBlocked={isBackBlocked}
          onBack={handleBack}
        />

        <main
          ref={mainRef}
          style={{
            paddingBottom: "calc(2rem + env(safe-area-inset-bottom, 0px))",
          }}
          className="mx-auto max-w-4xl space-y-6 px-4 py-6 sm:px-6"
        >
          {!isSettled ? (
            <div
              data-testid="series-detail-loading"
              role="status"
              aria-live="polite"
              className="rounded-2xl border border-slate-800 bg-slate-900/80 px-6 py-10 text-center text-sm text-slate-300"
            >
              シリーズ情報を読み込み中...
            </div>
          ) : viewModel === null ? (
            <SeriesDetailEmptyState onBack={handleBack} />
          ) : (
            <>
              <SeriesSummaryCard
                series={viewModel.series}
                representativeVolume={viewModel.representativeVolume}
                volumeCount={viewModel.volumeCount}
                completedCount={viewModel.completedCount}
                quickLaunch={viewModel.quickLaunch}
                assignedCollections={assignedCollections}
                isSavingMetadata={isSavingMetadata}
                isSavingCollections={isSavingCollections}
                isSavingReaderPreset={isSavingReaderPreset}
                isReadDisabled={isBackBlocked}
                metadataActionError={metadataActionError}
                readerPresetActionError={readerPresetActionError}
                collectionsButtonRef={collectionsButtonRef}
                openSearchButtonRef={openSearchButtonRef}
                openEditButtonRef={openEditButtonRef}
                onQuickRead={handleSelectVolume}
                onOpenCollections={handleOpenCollections}
                onOpenMetadataSearch={handleOpenMetadataSearch}
                onOpenMetadataEdit={handleOpenMetadataEdit}
                onToggleMetadataLock={() => {
                  void handleToggleMetadataLock();
                }}
                onResetReaderPreset={() => {
                  void handleResetReaderPreset();
                }}
              />
              <SeriesVolumeListSection
                volumes={viewModel.volumes}
                displayMode={effectiveVolumeDisplayMode}
                isCoverEditMode={isCoverEditMode}
                representativeVolumeId={viewModel.representativeVolume.id}
                wingThemePreset={wingThemePreset}
                isSavingCoverSettings={isSavingCoverSettings}
                isReadDisabled={isBackBlocked}
                canRetryCovers={canRetryCovers}
                onRetryFailedCovers={handleRetryFailedCovers}
                onChangeDisplayMode={handleChangeVolumeDisplayMode}
                onToggleCoverEditMode={handleToggleCoverEditMode}
                onOpenVolumeCoverSettings={handleOpenVolumeCoverSettings}
                onReextractAllCovers={handleReextractAllCovers}
                onSelectVolume={handleSelectVolume}
              />
            </>
          )}
        </main>
      </div>

      {viewModel !== null && (
        <>
          <MetadataSearchModal
            isOpen={isSearchModalOpen}
            titleQuery={searchTitleQuery}
            authorQuery={searchAuthorQuery}
            candidates={searchCandidates}
            providerErrors={searchProviderErrors}
            hasSearched={hasSearched}
            isSearching={isSearching}
            isApplying={isApplyingCandidate}
            errorMessage={searchErrorMessage}
            fallbackFocusRef={openSearchButtonRef}
            onChangeTitleQuery={setSearchTitleQuery}
            onChangeAuthorQuery={setSearchAuthorQuery}
            onSearch={() => {
              void handleSearchMetadata();
            }}
            onApplyCandidate={(candidate) => {
              void handleApplyMetadataCandidate(candidate);
            }}
            onClose={handleCloseMetadataSearch}
          />
          <SeriesMetadataEditModal
            isOpen={isEditModalOpen}
            series={viewModel.series}
            isSaving={isSavingEdit}
            errorMessage={editErrorMessage}
            fallbackFocusRef={openEditButtonRef}
            onSubmit={(input) => {
              void handleSaveManualMetadata(input);
            }}
            onClose={handleCloseMetadataEdit}
          />
          <SeriesCollectionsModal
            isOpen={isCollectionsModalOpen}
            seriesTitle={viewModel.series.title}
            manualCollections={manualCollections}
            assignedCollectionIds={assignedCollectionIds}
            isSaving={isSavingCollections}
            errorMessage={collectionsErrorMessage}
            fallbackFocusRef={collectionsButtonRef}
            onQuickCreateManualCollection={handleQuickCreateManualCollection}
            onSave={handleSaveCollections}
            onClearError={() => {
              setCollectionsErrorMessage(null);
            }}
            onClose={handleCloseCollections}
          />
          <VolumeCoverSettingsModal
            isOpen={isCoverSettingsModalOpen}
            volumeItem={editingCoverVolumeItem}
            volumeCount={viewModel.volumeCount}
            knownTotalPages={editingCoverKnownTotalPages}
            isExplicitRepresentative={
              editingCoverVolumeItem !== null &&
              viewModel.series.representativeVolumeId ===
                editingCoverVolumeItem.volume.id
            }
            isSaving={isSavingCoverSettings}
            errorMessage={coverSettingsError}
            fallbackFocusRef={coverTriggerRef}
            onSubmit={handleSaveVolumeCoverSettings}
            onClearError={() => {
              setCoverSettingsError(null);
            }}
            onClose={handleCloseCoverSettings}
          />
        </>
      )}
    </div>
  );
}
