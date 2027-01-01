import { composeStories } from "@storybook/react";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  type MockInstance,
  vi,
} from "vitest";
import {
  ServiceContext,
  type ServiceContextValue,
} from "../../app/serviceContext";
import { MockMetadataHttpClient } from "../../bridges/http/mockMetadataHttpClient";
import { MetadataHttpError } from "../../bridges/http/metadataHttpErrors";
import type {
  AuthSessionListener,
  GoogleAuthBridge,
  GoogleAuthSession,
} from "../../bridges/oauth/types";
import { diagnosticLogger } from "../../diagnostics/diagnosticLogger";
import type {
  CoverExtractionScheduler,
  CoverExtractionVolumeUpdateEvent,
} from "../../engine/cover/types";
import { MetadataRequestController } from "../../providers/metadata/metadataRequestController";
import * as MetadataMatcherModule from "../../providers/metadata/metadataMatcher";
import type {
  MergedMetadataCandidate,
  MetadataCandidate,
  MetadataEnrichmentScheduler,
  MetadataEnrichmentSeriesUpdateEvent,
  MetadataProviderClient,
} from "../../providers/metadata/types";
import type { CoverBackupScheduler } from "../../providers/sync/coverPackTypes";
import type { CloudBackupScheduler } from "../../providers/sync/types";
import {
  RouterContext,
  type RouterContextValue,
} from "../../shared/router/routerContext";
import { INITIAL_CLOUD_BACKUP_SNAPSHOT } from "../../shared/sync/cloudBackupStateStore";
import { INITIAL_COVER_BACKUP_SNAPSHOT } from "../../shared/sync/coverBackupStateStore";
import { INITIAL_COVER_EXTRACTION_SNAPSHOT } from "../../shared/sync/coverExtractionStateStore";
import {
  resetDriveSyncState,
  useDriveSyncStateStore,
} from "../../shared/sync/driveSyncStateStore";
import {
  resetSecretModeState,
  useSecretModeStore,
} from "../../shared/bookshelf/secretModeStore";
import { INITIAL_METADATA_ENRICHMENT_SNAPSHOT } from "../../shared/sync/metadataEnrichmentStateStore";
import * as ViewportObserverModule from "../../shared/ui/useViewportVolumeObserver";
import type { CollectionsRepository } from "../../storage/repositories/collectionsRepository";
import type {
  SeriesRepository,
  UpdateManualMetadataInput,
} from "../../storage/repositories/seriesRepository";
import type { VolumesRepository } from "../../storage/repositories/volumesRepository";
import type {
  CollectionRecord,
  DriveSyncRootRecord,
  ReadingProgressRecord,
  SeriesRecord,
  VolumeRecord,
} from "../../storage/types";
import {
  resetBookshelfUiState,
  useBookshelfUiStateStore,
} from "../bookshelf/bookshelfUiStateStore";
import type { ZipPageEntry } from "../../engine/types";
import { serializeReaderSettingsV2 } from "../../shared/reader/readerSettings";
import type { ZipIndexCacheRepository } from "../../storage/repositories/zipIndexCacheRepository";
import * as MetadataSearchModalModule from "./MetadataSearchModal";
import * as SeriesCollectionsModalModule from "./SeriesCollectionsModal";
import * as SeriesDetailEmptyStateModule from "./SeriesDetailEmptyState";
import * as SeriesDetailHeaderModule from "./SeriesDetailHeader";
import { SeriesDetailPage } from "./SeriesDetailPage";
import * as stories from "./SeriesDetailPage.stories";
import * as SeriesMetadataEditModalModule from "./SeriesMetadataEditModal";
import * as SeriesSummaryCardModule from "./SeriesSummaryCard";
import * as SeriesVolumeListSectionModule from "./SeriesVolumeListSection";
import * as VolumeCoverSettingsModalModule from "./VolumeCoverSettingsModal";

const {
  Ready,
  Loading,
  Empty,
  WithCoverErrors,
  SearchModalOpen,
  EditModalOpen,
  CollectionsModalOpen,
  CoverEditMode,
  VolumeCoverSettingsModalOpen,
  WithReaderPreset,
  ReaderPresetResetError,
} = composeStories(stories);

function createSeries(overrides: Partial<SeriesRecord> = {}): SeriesRecord {
  return {
    id: "series-1",
    title: "ダンジョン飯",
    titleReading: "だんじょんめし",
    authors: ["九井諒子"],
    publisher: "",
    label: "",
    tags: [],
    synopsis: "",
    publicationStatus: "unknown",
    knownTotalVolumes: null,
    externalIds: {},
    metadataStatus: "pending",
    sourceTitleKeys: ["ダンジョン飯"],
    metadataLocked: false,
    representativeVolumeId: "vol-1",
    readerPresetJson: null,
    lastReadAt: null,
    addedAt: 1_730_000_000_000,
    updatedAt: 1_730_000_000_000,
    deletedAt: null,
    ...overrides,
  };
}

function createVolume(overrides: Partial<VolumeRecord> = {}): VolumeRecord {
  return {
    id: "vol-1",
    seriesId: "series-1",
    volumeNumber: 1,
    volumeLabel: "第01巻",
    rawFileName: "ダンジョン飯 第01巻.zip",
    driveFileId: "drive-1",
    parentFolderId: "root-1",
    rootFolderId: "root-1",
    fileSize: 1024 * 1024 * 40,
    md5Checksum: "md5-1",
    driveModifiedTime: 1_730_000_000_000,
    coverBlob: null,
    coverStatus: "pending",
    coverCropMode: "auto",
    coverPageIndex: 0,
    coverUpdatedAt: null,
    isTrashed: 0,
    addedAt: 1_730_000_000_000,
    updatedAt: 1_730_000_000_000,
    ...overrides,
  };
}

function createRoot(
  overrides: Partial<DriveSyncRootRecord> = {},
): DriveSyncRootRecord {
  return {
    folderId: "root-1",
    folderName: "Comics",
    displayName: null,
    iconPreset: "manga",
    themePreset: "amber",
    enabled: 1,
    metadataFetchEnabled: 1,
    isSecret: 0,
    addedAt: 1_730_000_000_000,
    updatedAt: 1_730_000_000_000,
    deletedAt: null,
    ...overrides,
  };
}

function createMockGoogleAuthBridge(
  overrides: Partial<GoogleAuthBridge> = {},
): GoogleAuthBridge & {
  emitSession: (session: GoogleAuthSession | null) => void;
} {
  const listeners = new Set<AuthSessionListener>();
  return {
    getCachedSession: vi.fn(() => null),
    getSession: vi.fn(async () => null),
    signIn: vi.fn(),
    authorizeAppDataScope: vi.fn(),
    signOut: vi.fn(async () => undefined),
    getValidAccessToken: vi.fn(async () => "ya29.mock"),
    subscribeSession: vi.fn((listener: AuthSessionListener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    }),
    emitSession: (session: GoogleAuthSession | null) => {
      for (const listener of [...listeners]) {
        listener(session);
      }
    },
    ...overrides,
  };
}

function createMockCoverExtractionScheduler(
  overrides: Partial<CoverExtractionScheduler> = {},
): CoverExtractionScheduler & {
  emitVolumeUpdated: (event: CoverExtractionVolumeUpdateEvent) => void;
} {
  const volumeListeners = new Set<
    (event: CoverExtractionVolumeUpdateEvent) => void
  >();
  return {
    syncQueue: vi.fn(async () => undefined),
    setViewportVolumeIds: vi.fn(),
    pause: vi.fn(),
    resume: vi.fn(),
    retryFailedCovers: vi.fn(async () => 0),
    reextractSeriesCovers: vi.fn(async () => 0),
    notifyVolumesPending: vi.fn(async () => undefined),
    notifyVolumesRestored: vi.fn(),
    getSnapshot: vi.fn(() => INITIAL_COVER_EXTRACTION_SNAPSHOT),
    subscribeProgress: vi.fn(() => () => undefined),
    subscribeVolumeUpdated: vi.fn((listener) => {
      volumeListeners.add(listener);
      return () => {
        volumeListeners.delete(listener);
      };
    }),
    emitVolumeUpdated: (event) => {
      for (const listener of [...volumeListeners]) {
        listener(event);
      }
    },
    resetForTest: vi.fn(async () => undefined),
    dispose: vi.fn(),
    ...overrides,
  };
}

function createMockMetadataEnrichmentScheduler(
  overrides: Partial<MetadataEnrichmentScheduler> = {},
): MetadataEnrichmentScheduler & {
  emitSeriesUpdated: (event: MetadataEnrichmentSeriesUpdateEvent) => void;
} {
  const seriesListeners = new Set<
    (event: MetadataEnrichmentSeriesUpdateEvent) => void
  >();
  return {
    syncQueue: vi.fn(async () => undefined),
    pause: vi.fn(),
    resume: vi.fn(),
    retryNotFoundMetadata: vi.fn(async () => 0),
    getSnapshot: vi.fn(() => INITIAL_METADATA_ENRICHMENT_SNAPSHOT),
    subscribeProgress: vi.fn(() => () => undefined),
    subscribeSeriesUpdated: vi.fn((listener) => {
      seriesListeners.add(listener);
      return () => {
        seriesListeners.delete(listener);
      };
    }),
    emitSeriesUpdated: (event) => {
      for (const listener of [...seriesListeners]) {
        listener(event);
      }
    },
    resetForTest: vi.fn(async () => undefined),
    dispose: vi.fn(),
    ...overrides,
  };
}

function createMockMetadataProviderClient(
  providerId: MetadataProviderClient["providerId"],
  candidates: readonly MetadataCandidate[] = [],
): MetadataProviderClient {
  return {
    providerId,
    search: vi.fn(async () => candidates),
  };
}

function createMockVolumesRepository(
  overrides: Partial<VolumesRepository> = {},
): VolumesRepository {
  return {
    getById: vi.fn<VolumesRepository["getById"]>().mockResolvedValue(null),
    getByDriveFileId: vi
      .fn<VolumesRepository["getByDriveFileId"]>()
      .mockResolvedValue(null),
    listBySeriesId: vi
      .fn<VolumesRepository["listBySeriesId"]>()
      .mockResolvedValue([createVolume()]),
    listVisibleByEnabledRoots: vi
      .fn<VolumesRepository["listVisibleByEnabledRoots"]>()
      .mockResolvedValue([]),
    listByRootFolderIds: vi
      .fn<VolumesRepository["listByRootFolderIds"]>()
      .mockResolvedValue([]),
    upsertFromDriveSync: vi.fn<VolumesRepository["upsertFromDriveSync"]>(),
    markTrashedByDriveFileIds: vi
      .fn<VolumesRepository["markTrashedByDriveFileIds"]>()
      .mockResolvedValue(0),
    saveCoverReady: vi
      .fn<VolumesRepository["saveCoverReady"]>()
      .mockResolvedValue(null),
    saveCoverError: vi
      .fn<VolumesRepository["saveCoverError"]>()
      .mockResolvedValue(null),
    resetErrorCoversToPending: vi
      .fn<VolumesRepository["resetErrorCoversToPending"]>()
      .mockResolvedValue([]),
    updateCoverSettings: vi
      .fn<VolumesRepository["updateCoverSettings"]>()
      .mockResolvedValue([]),
    resetSeriesCoversToPending: vi
      .fn<VolumesRepository["resetSeriesCoversToPending"]>()
      .mockResolvedValue([]),
    applyRestoredCoversBatch: vi
      .fn<VolumesRepository["applyRestoredCoversBatch"]>()
      .mockResolvedValue([]),
    clearCoverBlobsByRootFolderId: vi
      .fn<VolumesRepository["clearCoverBlobsByRootFolderId"]>()
      .mockResolvedValue(0),
    clearAllCoverBlobs: vi
      .fn<VolumesRepository["clearAllCoverBlobs"]>()
      .mockResolvedValue(0),
    ...overrides,
  };
}

function createMockSeriesRepository(
  overrides: Partial<SeriesRepository> = {},
): SeriesRepository {
  return {
    getById: vi.fn().mockResolvedValue(createSeries()),
    listActive: vi.fn().mockResolvedValue([]),
    findOrCreateByParsedTitle: vi.fn(),
    mergeAuthorsIfUnlocked: vi.fn(),
    updateLastReadAt: vi.fn(),
    applyAutoEnrichedMetadata: vi.fn().mockResolvedValue(null),
    applyMetadataCandidate: vi.fn().mockResolvedValue(null),
    updateManualMetadata: vi.fn().mockResolvedValue(null),
    setMetadataLocked: vi.fn().mockResolvedValue(null),
    setRepresentativeVolumeId: vi.fn().mockResolvedValue(null),
    setReaderPreset: vi.fn().mockResolvedValue(null),
    resetNotFoundMetadataToPending: vi.fn().mockResolvedValue(0),
    ...overrides,
  };
}

function createMockCollectionsRepository(
  overrides: Partial<CollectionsRepository> = {},
): CollectionsRepository {
  return {
    listActiveCollections: vi.fn().mockResolvedValue([]),
    createManualCollection: vi.fn(),
    createSmartCollection: vi.fn(),
    renameCollection: vi.fn().mockResolvedValue(null),
    updateSmartCollectionFilter: vi.fn().mockResolvedValue(null),
    moveCollectionOrder: vi.fn().mockResolvedValue(false),
    softDeleteCollection: vi.fn().mockResolvedValue(false),
    listActiveMemberships: vi.fn().mockResolvedValue([]),
    listCollectionIdsBySeriesId: vi.fn().mockResolvedValue([]),
    setSeriesCollections: vi.fn().mockResolvedValue([]),
    ...overrides,
  };
}

function createMockServices(
  overrides: Partial<ServiceContextValue> = {},
): ServiceContextValue {
  return {
    googleAuthBridge: createMockGoogleAuthBridge(),
    seriesRepo: createMockSeriesRepository(),
    volumesRepo: createMockVolumesRepository(),
    collectionsRepo: createMockCollectionsRepository(),
    driveSyncRootsRepo: {
      listActive: vi.fn().mockResolvedValue([createRoot()]),
      countEnabled: vi.fn().mockResolvedValue(1),
      upsertRoot: vi.fn(),
      setEnabled: vi.fn(),
      setMetadataFetchEnabled: vi.fn(),
      setSecret: vi.fn(),
      removeRoot: vi.fn(),
    },
    readingProgressRepo: {
      get: vi.fn().mockResolvedValue(null),
      put: vi.fn().mockResolvedValue(undefined),
      listByVolumeIds: vi.fn().mockResolvedValue(new Map()),
      listRecentLocal: vi.fn().mockResolvedValue([]),
      delete: vi.fn().mockResolvedValue(undefined),
      clearLocal: vi.fn().mockResolvedValue(undefined),
    },
    zipIndexCacheRepo: {
      get: vi.fn<ZipIndexCacheRepository["get"]>().mockResolvedValue(null),
      put: vi.fn<ZipIndexCacheRepository["put"]>().mockResolvedValue(undefined),
      delete: vi
        .fn<ZipIndexCacheRepository["delete"]>()
        .mockResolvedValue(undefined),
      clearAll: vi
        .fn<ZipIndexCacheRepository["clearAll"]>()
        .mockResolvedValue(0),
    },
    coverExtractionScheduler: createMockCoverExtractionScheduler(),
    metadataRequestController: new MetadataRequestController({
      httpClient: new MockMetadataHttpClient(),
    }),
    ndlMetadataClient: createMockMetadataProviderClient("ndl"),
    anilistMetadataClient: createMockMetadataProviderClient("anilist"),
    googleBooksMetadataClient: createMockMetadataProviderClient("google-books"),
    metadataEnrichmentScheduler: createMockMetadataEnrichmentScheduler(),
    cloudBackupScheduler: {
      getSnapshot: vi.fn(() => INITIAL_CLOUD_BACKUP_SNAPSHOT),
      subscribeProgress: vi.fn(() => () => undefined),
      pause: vi.fn(),
      resume: vi.fn(),
      requestAutoBackup: vi.fn(),
      notifyDataChanged: vi.fn(),
      runManualBackup: vi.fn(async () => ({
        status: "skipped-disabled" as const,
      })),
      dispose: vi.fn(),
      resetForTest: vi.fn(async () => undefined),
      waitForIdle: vi.fn(async () => undefined),
      applyRestoredBaseline: vi.fn(async () => undefined),
      clearLastSuccess: vi.fn(async () => undefined),
    } satisfies CloudBackupScheduler,
    coverBackupScheduler: {
      getSnapshot: vi.fn(() => INITIAL_COVER_BACKUP_SNAPSHOT),
      subscribeProgress: vi.fn(() => () => undefined),
      pause: vi.fn(),
      resume: vi.fn(),
      setViewportVolumeIds: vi.fn(),
      notifyCoversChanged: vi.fn(),
      startManualUpload: vi.fn(),
      startManualRestore: vi.fn(),
      schedulePostMetaRestore: vi.fn(async () => undefined),
      cancelActiveOperation: vi.fn(async () => undefined),
      clearPendingRestore: vi.fn(async () => undefined),
      deleteAllCloudCovers: vi.fn(async () => ({
        deletedFiles: 0,
        failedFiles: 0,
      })),
      hydrateAndResume: vi.fn(async () => undefined),
      waitForIdle: vi.fn(async () => undefined),
      clearLocalStateForAccountChange: vi.fn(async () => undefined),
      resetForTest: vi.fn(async () => undefined),
      dispose: vi.fn(),
    } satisfies CoverBackupScheduler,
    ...overrides,
  } as unknown as ServiceContextValue;
}

function createMockRouter(
  overrides: Partial<RouterContextValue> = {},
): RouterContextValue {
  return {
    currentPath: "/series/series-1",
    route: {
      name: "series-detail",
      path: "/series/series-1",
      seriesId: "series-1",
    },
    readerOriginState: {
      readerOrigin: null,
      seriesId: null,
      canGoBackFrom: "/",
    },
    navigate: vi.fn(),
    replace: vi.fn(),
    back: vi.fn(),
    exitReader: vi.fn(),
    isBackBlocked: false,
    setBackBlocked: vi.fn(),
    ...overrides,
  };
}

describe("SeriesDetailPage", () => {
  let headerSpy: MockInstance<
    typeof SeriesDetailHeaderModule.SeriesDetailHeader
  >;
  let summarySpy: MockInstance<
    typeof SeriesSummaryCardModule.SeriesSummaryCard
  >;
  let volumeListSpy: MockInstance<
    typeof SeriesVolumeListSectionModule.SeriesVolumeListSection
  >;
  let emptyStateSpy: MockInstance<
    typeof SeriesDetailEmptyStateModule.SeriesDetailEmptyState
  >;
  let searchModalSpy: MockInstance<
    typeof MetadataSearchModalModule.MetadataSearchModal
  >;
  let editModalSpy: MockInstance<
    typeof SeriesMetadataEditModalModule.SeriesMetadataEditModal
  >;
  let collectionsModalSpy: MockInstance<
    typeof SeriesCollectionsModalModule.SeriesCollectionsModal
  >;
  let coverSettingsModalSpy: MockInstance<
    typeof VolumeCoverSettingsModalModule.VolumeCoverSettingsModal
  >;
  let viewportObserverSpy: MockInstance<
    typeof ViewportObserverModule.useViewportVolumeObserver
  >;

  beforeEach(() => {
    diagnosticLogger.clear();
    resetBookshelfUiState();
    resetDriveSyncState();
    resetSecretModeState();
    headerSpy = vi
      .spyOn(SeriesDetailHeaderModule, "SeriesDetailHeader")
      .mockImplementation(() => null);
    summarySpy = vi
      .spyOn(SeriesSummaryCardModule, "SeriesSummaryCard")
      .mockImplementation(() => null);
    volumeListSpy = vi
      .spyOn(SeriesVolumeListSectionModule, "SeriesVolumeListSection")
      .mockImplementation(() => null);
    emptyStateSpy = vi
      .spyOn(SeriesDetailEmptyStateModule, "SeriesDetailEmptyState")
      .mockImplementation(() => null);
    searchModalSpy = vi
      .spyOn(MetadataSearchModalModule, "MetadataSearchModal")
      .mockImplementation(() => null);
    editModalSpy = vi
      .spyOn(SeriesMetadataEditModalModule, "SeriesMetadataEditModal")
      .mockImplementation(() => null);
    collectionsModalSpy = vi
      .spyOn(SeriesCollectionsModalModule, "SeriesCollectionsModal")
      .mockImplementation(() => null);
    coverSettingsModalSpy = vi
      .spyOn(VolumeCoverSettingsModalModule, "VolumeCoverSettingsModal")
      .mockImplementation(() => null);
    viewportObserverSpy = vi.spyOn(
      ViewportObserverModule,
      "useViewportVolumeObserver",
    );
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    resetBookshelfUiState();
    resetDriveSyncState();
  });

  it("全Storybookストーリーを同期initialSnapshotで決定論的に描画し、直下子コンポーネントを分離配線する (AC-SD-06)", () => {
    const { unmount: unmountReady } = render(<Ready />);
    expect(screen.getByTestId("series-detail-page")).toBeInTheDocument();
    expect(
      screen.getByTestId("series-detail-main-content"),
    ).not.toHaveAttribute("inert");
    expect(screen.queryByTestId("series-detail-loading")).toBeNull();
    expect(headerSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "ダンジョン飯",
        isBackBlocked: false,
        onBack: expect.any(Function),
      }),
      undefined,
    );
    expect(summarySpy).toHaveBeenCalledWith(
      expect.objectContaining({
        series: expect.objectContaining({ title: "ダンジョン飯" }),
        volumeCount: 3,
        completedCount: 1,
        isReadDisabled: false,
        onQuickRead: expect.any(Function),
        onOpenMetadataSearch: expect.any(Function),
        onOpenMetadataEdit: expect.any(Function),
        onToggleMetadataLock: expect.any(Function),
      }),
      undefined,
    );
    expect(volumeListSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        volumes: expect.arrayContaining([
          expect.objectContaining({ isOmnibus: true }),
        ]),
        isReadDisabled: false,
        onSelectVolume: expect.any(Function),
      }),
      undefined,
    );
    expect(searchModalSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({ isOpen: false }),
      undefined,
    );
    expect(editModalSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({ isOpen: false }),
      undefined,
    );
    expect(emptyStateSpy).not.toHaveBeenCalled();
    unmountReady();

    headerSpy.mockClear();
    summarySpy.mockClear();
    volumeListSpy.mockClear();
    emptyStateSpy.mockClear();
    const { unmount: unmountLoading } = render(<Loading />);
    expect(screen.getByTestId("series-detail-loading")).toBeInTheDocument();
    expect(summarySpy).not.toHaveBeenCalled();
    expect(volumeListSpy).not.toHaveBeenCalled();
    expect(emptyStateSpy).not.toHaveBeenCalled();
    unmountLoading();

    headerSpy.mockClear();
    emptyStateSpy.mockClear();
    const { unmount: unmountEmpty } = render(<Empty />);
    expect(screen.queryByTestId("series-detail-loading")).toBeNull();
    expect(emptyStateSpy).toHaveBeenCalledWith(
      expect.objectContaining({ onBack: expect.any(Function) }),
      undefined,
    );
    expect(summarySpy).not.toHaveBeenCalled();
    expect(volumeListSpy).not.toHaveBeenCalled();
    unmountEmpty();

    const { unmount: unmountSearchModal } = render(<SearchModalOpen />);
    expect(screen.getByTestId("series-detail-main-content")).toHaveAttribute(
      "inert",
    );
    expect(searchModalSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({
        isOpen: true,
        titleQuery: "ダンジョン飯",
        authorQuery: "九井諒子",
        hasSearched: true,
        candidates: expect.arrayContaining([
          expect.objectContaining({ groupKey: "ダンジョン飯" }),
        ]),
      }),
      undefined,
    );
    unmountSearchModal();

    const { unmount: unmountEditModal } = render(<EditModalOpen />);
    expect(screen.getByTestId("series-detail-main-content")).toHaveAttribute(
      "inert",
    );
    expect(editModalSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({
        isOpen: true,
        series: expect.objectContaining({ title: "ダンジョン飯" }),
      }),
      undefined,
    );
    unmountEditModal();

    const { unmount: unmountCoverEdit } = render(<CoverEditMode />);
    expect(
      screen.getByTestId("series-detail-main-content"),
    ).not.toHaveAttribute("inert");
    expect(volumeListSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({
        displayMode: "shelf",
        isCoverEditMode: true,
        wingThemePreset: "emerald",
        representativeVolumeId: "vol-1",
        isSavingCoverSettings: false,
      }),
      undefined,
    );
    act(() => {
      volumeListSpy.mock.calls.at(-1)![0].onChangeDisplayMode?.("list");
    });
    expect(volumeListSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({
        displayMode: "list",
      }),
      undefined,
    );
    unmountCoverEdit();

    render(<VolumeCoverSettingsModalOpen />);
    expect(screen.getByTestId("series-detail-main-content")).toHaveAttribute(
      "inert",
    );
    expect(coverSettingsModalSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({
        isOpen: true,
        volumeItem: expect.objectContaining({
          volume: expect.objectContaining({ id: "vol-1" }),
        }),
        volumeCount: 3,
        knownTotalPages: 192,
        isExplicitRepresentative: true,
        isSaving: false,
        errorMessage: null,
      }),
      undefined,
    );
  });

  it("初回読込中はローディング表示のみ行い、完了後にIndexedDB結果からサマリ・巻一覧を描画しTR-04/TR-05遷移とスクロール保存を実行する (AC-SD-01, AC-SD-02, AC-SD-03, AC-SD-05)", async () => {
    const progress: ReadingProgressRecord = {
      targetKey: "vol:vol-1",
      volumeId: "vol-1",
      currentPageIndex: 10,
      totalPageCount: 100,
      readStatus: "reading",
      spreadPageOffset: 0,
      lastReadAt: 1_730_000_500_000,
      updatedAt: 1_730_000_500_000,
    };
    const services = createMockServices({
      readingProgressRepo: {
        get: vi.fn(),
        put: vi.fn(),
        listByVolumeIds: vi
          .fn()
          .mockResolvedValue(new Map([["vol-1", progress]])),
        listRecentLocal: vi.fn(),
        delete: vi.fn(),
        clearLocal: vi.fn(),
      },
    });
    const router = createMockRouter();

    render(
      <ServiceContext.Provider value={services}>
        <RouterContext.Provider value={router}>
          <SeriesDetailPage seriesId="series-1" />
        </RouterContext.Provider>
      </ServiceContext.Provider>,
    );

    expect(screen.getByTestId("series-detail-loading")).toBeInTheDocument();
    expect(emptyStateSpy).not.toHaveBeenCalled();

    await waitFor(() => {
      expect(summarySpy).toHaveBeenCalled();
    });
    expect(screen.queryByTestId("series-detail-loading")).toBeNull();
    expect(services.readingProgressRepo.listByVolumeIds).toHaveBeenCalledWith(
      new Set(["vol-1"]),
    );

    Object.defineProperty(window, "scrollY", {
      value: 420,
      configurable: true,
    });
    const summaryProps = summarySpy.mock.calls.at(-1)![0];
    act(() => {
      summaryProps.onQuickRead("vol-1");
    });
    expect(useBookshelfUiStateStore.getState().seriesDetailScroll).toEqual({
      seriesId: "series-1",
      scrollY: 420,
    });
    expect(router.navigate).toHaveBeenCalledWith("/read/volume/vol-1", {
      readerOrigin: "series-detail",
      seriesId: "series-1",
    });

    const headerProps = headerSpy.mock.calls.at(-1)![0];
    act(() => {
      headerProps.onBack();
    });
    expect(router.back).toHaveBeenCalledTimes(1);
  });

  it("Tombstone（deletedAt !== null）や有効巻0件・DB読込例外時はエンプティ案内を表示し警告ログを記録する (AC-SD-04)", async () => {
    const router = createMockRouter();

    const tombstoneServices = createMockServices({
      seriesRepo: createMockSeriesRepository({
        getById: vi
          .fn()
          .mockResolvedValue(createSeries({ deletedAt: 1_730_000_999_000 })),
      }),
    });
    const { unmount: unmountTombstone } = render(
      <ServiceContext.Provider value={tombstoneServices}>
        <RouterContext.Provider value={router}>
          <SeriesDetailPage seriesId="series-1" />
        </RouterContext.Provider>
      </ServiceContext.Provider>,
    );
    await waitFor(() => {
      expect(emptyStateSpy).toHaveBeenCalled();
    });
    expect(
      tombstoneServices.readingProgressRepo.listByVolumeIds,
    ).not.toHaveBeenCalled();
    unmountTombstone();

    emptyStateSpy.mockClear();
    const disabledRootServices = createMockServices({
      driveSyncRootsRepo: {
        listActive: vi.fn().mockResolvedValue([createRoot({ enabled: 0 })]),
        countEnabled: vi.fn().mockResolvedValue(0),
        upsertRoot: vi.fn(),
        setEnabled: vi.fn(),
        setMetadataFetchEnabled: vi.fn(),
        setSecret: vi.fn(),
        updateWingSettings: vi.fn(),
        removeRoot: vi.fn(),
      },
    });
    const { unmount: unmountDisabled } = render(
      <ServiceContext.Provider value={disabledRootServices}>
        <RouterContext.Provider value={router}>
          <SeriesDetailPage seriesId="series-1" />
        </RouterContext.Provider>
      </ServiceContext.Provider>,
    );
    await waitFor(() => {
      expect(emptyStateSpy).toHaveBeenCalled();
    });
    unmountDisabled();

    emptyStateSpy.mockClear();
    const errorServices = createMockServices({
      seriesRepo: createMockSeriesRepository({
        getById: vi.fn().mockRejectedValue(new Error("IndexedDB read failed")),
      }),
    });
    const { unmount: unmountError } = render(
      <ServiceContext.Provider value={errorServices}>
        <RouterContext.Provider value={router}>
          <SeriesDetailPage seriesId="series-1" />
        </RouterContext.Provider>
      </ServiceContext.Provider>,
    );
    await waitFor(() => {
      expect(emptyStateSpy).toHaveBeenCalled();
    });
    expect(diagnosticLogger.getEntries()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          level: "warn",
          scope: "series-detail",
        }),
      ]),
    );
    unmountError();

    emptyStateSpy.mockClear();
    const stringErrorServices = createMockServices({
      seriesRepo: createMockSeriesRepository({
        getById: vi.fn().mockRejectedValue("plain-db-error"),
      }),
    });
    render(
      <ServiceContext.Provider value={stringErrorServices}>
        <RouterContext.Provider value={router}>
          <SeriesDetailPage seriesId="series-1" />
        </RouterContext.Provider>
      </ServiceContext.Provider>,
    );
    await waitFor(() => {
      expect(emptyStateSpy).toHaveBeenCalled();
    });
  });

  it("isSettled時に一致seriesIdのスクロール位置(0px含む)を復元して消費クリアし、新規遷移・不一致時はマウント時に先頭初期化する (AC-SD-03)", async () => {
    const scrollToSpy = vi
      .spyOn(window, "scrollTo")
      .mockImplementation(() => {});
    const router = createMockRouter();

    useBookshelfUiStateStore.getState().saveSeriesDetailScroll("series-1", 320);
    const { unmount: unmountMatch } = render(
      <ServiceContext.Provider value={createMockServices()}>
        <RouterContext.Provider value={router}>
          <SeriesDetailPage seriesId="series-1" />
        </RouterContext.Provider>
      </ServiceContext.Provider>,
    );
    await waitFor(() => {
      expect(scrollToSpy).toHaveBeenCalledWith(0, 320);
    });
    expect(useBookshelfUiStateStore.getState().seriesDetailScroll).toBeNull();
    unmountMatch();

    scrollToSpy.mockClear();
    useBookshelfUiStateStore.getState().saveSeriesDetailScroll("series-1", 0);
    const { unmount: unmountZero } = render(
      <ServiceContext.Provider value={createMockServices()}>
        <RouterContext.Provider value={router}>
          <SeriesDetailPage seriesId="series-1" />
        </RouterContext.Provider>
      </ServiceContext.Provider>,
    );
    await waitFor(() => {
      expect(scrollToSpy).toHaveBeenCalledWith(0, 0);
    });
    expect(useBookshelfUiStateStore.getState().seriesDetailScroll).toBeNull();
    unmountZero();

    scrollToSpy.mockClear();
    useBookshelfUiStateStore
      .getState()
      .saveSeriesDetailScroll("other-series", 500);
    const { unmount: unmountMismatch } = render(
      <ServiceContext.Provider value={createMockServices()}>
        <RouterContext.Provider value={router}>
          <SeriesDetailPage seriesId="series-1" />
        </RouterContext.Provider>
      </ServiceContext.Provider>,
    );
    expect(scrollToSpy).toHaveBeenCalledWith(0, 0);
    await waitFor(() => {
      expect(useBookshelfUiStateStore.getState().seriesDetailScroll).toBeNull();
    });
    expect(scrollToSpy).not.toHaveBeenCalledWith(0, 500);
    unmountMismatch();

    scrollToSpy.mockClear();
    const { unmount: unmountFresh } = render(
      <ServiceContext.Provider value={createMockServices()}>
        <RouterContext.Provider value={router}>
          <SeriesDetailPage seriesId="series-1" />
        </RouterContext.Provider>
      </ServiceContext.Provider>,
    );
    expect(scrollToSpy).toHaveBeenCalledWith(0, 0);
    await waitFor(() => {
      expect(screen.queryByTestId("series-detail-loading")).toBeNull();
    });
    unmountFresh();

    let resolveSeries!: (value: SeriesRecord | null) => void;
    const delayedSeriesPromise = new Promise<SeriesRecord | null>((resolve) => {
      resolveSeries = resolve;
    });
    const delayedServices = createMockServices({
      seriesRepo: createMockSeriesRepository({
        getById: vi.fn().mockReturnValueOnce(delayedSeriesPromise),
      }),
    });
    const { unmount: unmountDelayed } = render(
      <ServiceContext.Provider value={delayedServices}>
        <RouterContext.Provider value={router}>
          <SeriesDetailPage seriesId="series-1" />
        </RouterContext.Provider>
      </ServiceContext.Provider>,
    );
    unmountDelayed();
    await act(async () => {
      resolveSeries(createSeries());
      await Promise.resolve();
    });

    const syncServices = createMockServices();
    render(
      <ServiceContext.Provider value={syncServices}>
        <RouterContext.Provider value={router}>
          <SeriesDetailPage seriesId="series-1" />
        </RouterContext.Provider>
      </ServiceContext.Provider>,
    );
    await waitFor(() => {
      expect(syncServices.seriesRepo.getById).toHaveBeenCalledTimes(1);
    });
    act(() => {
      useDriveSyncStateStore.setState({ completedSyncCount: 1 });
    });
    await waitFor(() => {
      expect(syncServices.seriesRepo.getById).toHaveBeenCalledTimes(2);
    });
  });

  it("アンマウント後に進捗取得またはエラーが到着しても状態更新・警告ログを行わない", async () => {
    const router = createMockRouter();

    let resolveProgress!: (
      value: ReadonlyMap<string, ReadingProgressRecord>,
    ) => void;
    const progressPromise = new Promise<
      ReadonlyMap<string, ReadingProgressRecord>
    >((resolve) => {
      resolveProgress = resolve;
    });
    const progressDelayServices = createMockServices({
      readingProgressRepo: {
        get: vi.fn(),
        put: vi.fn(),
        listByVolumeIds: vi.fn().mockReturnValue(progressPromise),
        listRecentLocal: vi.fn(),
        delete: vi.fn(),
        clearLocal: vi.fn(),
      },
    });
    const { unmount: unmountProgress } = render(
      <ServiceContext.Provider value={progressDelayServices}>
        <RouterContext.Provider value={router}>
          <SeriesDetailPage seriesId="series-1" />
        </RouterContext.Provider>
      </ServiceContext.Provider>,
    );
    await waitFor(() => {
      expect(
        progressDelayServices.readingProgressRepo.listByVolumeIds,
      ).toHaveBeenCalledTimes(1);
    });
    unmountProgress();
    await act(async () => {
      resolveProgress(new Map());
      await Promise.resolve();
    });

    let rejectSeries!: (reason: unknown) => void;
    const rejectPromise = new Promise<SeriesRecord | null>((_, reject) => {
      rejectSeries = reject;
    });
    const rejectDelayServices = createMockServices({
      seriesRepo: createMockSeriesRepository({
        getById: vi.fn().mockReturnValue(rejectPromise),
      }),
    });
    const { unmount: unmountReject } = render(
      <ServiceContext.Provider value={rejectDelayServices}>
        <RouterContext.Provider value={router}>
          <SeriesDetailPage seriesId="series-1" />
        </RouterContext.Provider>
      </ServiceContext.Provider>,
    );
    unmountReject();
    await act(async () => {
      rejectSeries(new Error("late failure"));
      await Promise.resolve();
    });
    expect(diagnosticLogger.getEntries()).toHaveLength(0);
  });

  it("WithCoverErrorsストーリーと表紙/書誌インプレース更新・再試行活性制御・TR-04同期プリエンプションを検証する (AC-SD-03, AC-SD-06, AC-SD-07, AC-SD-08)", async () => {
    const { unmount: unmountStory } = render(<WithCoverErrors />);
    expect(volumeListSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({
        canRetryCovers: true,
        onRetryFailedCovers: expect.any(Function),
      }),
      undefined,
    );
    expect(viewportObserverSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({
        screenKey: "series-detail",
        enabled: false,
      }),
    );
    unmountStory();
    volumeListSpy.mockClear();
    summarySpy.mockClear();

    const session: GoogleAuthSession = {
      email: "reader@example.com",
      accessToken: "ya29.ok",
      expiresAt: Date.now() + 3_600_000,
      hasAppDataScope: true,
    };
    const authBridge = createMockGoogleAuthBridge({
      getCachedSession: vi.fn(() => null),
      getSession: vi.fn(async () => session),
    });
    const scheduler = createMockCoverExtractionScheduler();
    const metadataScheduler = createMockMetadataEnrichmentScheduler();
    const router = createMockRouter();

    const vol1 = createVolume({
      id: "vol-1",
      seriesId: "series-1",
      volumeNumber: 1,
      coverStatus: "pending",
      coverBlob: null,
    });
    const vol2Blob = new Blob(["vol2"], { type: "image/webp" });
    const vol2 = createVolume({
      id: "vol-2",
      seriesId: "series-1",
      volumeNumber: 2,
      volumeLabel: "第02巻",
      coverStatus: "ready",
      coverBlob: vol2Blob,
      coverUpdatedAt: 1000,
    });

    const services = createMockServices({
      googleAuthBridge: authBridge,
      coverExtractionScheduler: scheduler,
      metadataEnrichmentScheduler: metadataScheduler,
      volumesRepo: createMockVolumesRepository({
        listBySeriesId: vi
          .fn<VolumesRepository["listBySeriesId"]>()
          .mockResolvedValue([vol1, vol2]),
      }),
    });

    const { unmount } = render(
      <ServiceContext.Provider value={services}>
        <RouterContext.Provider value={router}>
          <SeriesDetailPage seriesId="series-1" />
        </RouterContext.Provider>
      </ServiceContext.Provider>,
    );

    await waitFor(() => {
      expect(volumeListSpy).toHaveBeenLastCalledWith(
        expect.objectContaining({
          canRetryCovers: true,
        }),
        undefined,
      );
    });

    expect(scheduler.subscribeVolumeUpdated).toHaveBeenCalledTimes(1);
    expect(metadataScheduler.subscribeSeriesUpdated).toHaveBeenCalledTimes(1);
    expect(viewportObserverSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({
        screenKey: "series-detail",
        scheduler,
        pendingVolumeIds: ["vol-1"],
        enabled: true,
      }),
    );

    const lastVolumeListProps = volumeListSpy.mock.calls.at(
      -1,
    )![0] as SeriesVolumeListSectionModule.SeriesVolumeListSectionProps;
    act(() => {
      lastVolumeListProps.onRetryFailedCovers?.();
    });
    expect(scheduler.retryFailedCovers).toHaveBeenCalledWith({
      seriesId: "series-1",
    });

    act(() => {
      useDriveSyncStateStore.setState({ phase: "syncing" });
    });
    expect(
      (
        volumeListSpy.mock.calls.at(
          -1,
        )![0] as SeriesVolumeListSectionModule.SeriesVolumeListSectionProps
      ).canRetryCovers,
    ).toBe(false);
    act(() => {
      useDriveSyncStateStore.setState({ phase: "idle" });
    });

    act(() => {
      authBridge.emitSession(null);
    });
    expect(
      (
        volumeListSpy.mock.calls.at(
          -1,
        )![0] as SeriesVolumeListSectionModule.SeriesVolumeListSectionProps
      ).canRetryCovers,
    ).toBe(false);

    const beforeVolumes = (
      volumeListSpy.mock.calls.at(
        -1,
      )![0] as SeriesVolumeListSectionModule.SeriesVolumeListSectionProps
    ).volumes;
    const beforeVol2Item = beforeVolumes[1]!;

    act(() => {
      scheduler.emitVolumeUpdated({
        volumeId: "vol-1",
        seriesId: "other-series",
        coverStatus: "ready",
        coverBlob: new Blob(["other"]),
        coverUpdatedAt: 2000,
      });
      scheduler.emitVolumeUpdated({
        volumeId: "vol-unmatched",
        seriesId: "series-1",
        coverStatus: "ready",
        coverBlob: new Blob(["other"]),
        coverUpdatedAt: 2000,
      });
    });
    expect(
      (
        volumeListSpy.mock.calls.at(
          -1,
        )![0] as SeriesVolumeListSectionModule.SeriesVolumeListSectionProps
      ).volumes,
    ).toBe(beforeVolumes);

    const newBlob = new Blob(["new-cover"], { type: "image/webp" });
    act(() => {
      scheduler.emitVolumeUpdated({
        volumeId: "vol-1",
        seriesId: "series-1",
        coverStatus: "ready",
        coverBlob: newBlob,
        coverUpdatedAt: 2001,
      });
    });
    const afterSummary = summarySpy.mock.calls.at(
      -1,
    )![0] as SeriesSummaryCardModule.SeriesSummaryCardProps;
    const afterVolumes = (
      volumeListSpy.mock.calls.at(
        -1,
      )![0] as SeriesVolumeListSectionModule.SeriesVolumeListSectionProps
    ).volumes;
    expect(afterSummary.representativeVolume.coverStatus).toBe("ready");
    expect(afterSummary.representativeVolume.coverBlob).toBe(newBlob);
    expect(afterVolumes[0]!.volume.coverStatus).toBe("ready");
    expect(afterVolumes[0]!.volume.coverBlob).toBe(newBlob);
    expect(afterVolumes[1]).toBe(beforeVol2Item);
    expect(afterVolumes[1]!.volume.coverBlob).toBe(vol2Blob);

    act(() => {
      scheduler.emitVolumeUpdated({
        volumeId: "vol-2",
        seriesId: "series-1",
        coverStatus: "error",
        coverBlob: null,
        coverUpdatedAt: 2002,
      });
    });
    expect(
      (
        summarySpy.mock.calls.at(
          -1,
        )![0] as SeriesSummaryCardModule.SeriesSummaryCardProps
      ).representativeVolume.coverStatus,
    ).toBe("ready");
    expect(
      (
        volumeListSpy.mock.calls.at(
          -1,
        )![0] as SeriesVolumeListSectionModule.SeriesVolumeListSectionProps
      ).volumes[1]!.volume.coverStatus,
    ).toBe("error");

    // metadataEnrichmentScheduler.subscribeSeriesUpdated で別シリーズは無視、自シリーズのみ巻Blob参照を保ってインプレース反映
    const currentVolumesBeforeEnrich = (
      volumeListSpy.mock.calls.at(
        -1,
      )![0] as SeriesVolumeListSectionModule.SeriesVolumeListSectionProps
    ).volumes;
    act(() => {
      metadataScheduler.emitSeriesUpdated({
        series: createSeries({ id: "other-series", publisher: "他社" }),
      });
    });
    expect(
      (
        summarySpy.mock.calls.at(
          -1,
        )![0] as SeriesSummaryCardModule.SeriesSummaryCardProps
      ).series.publisher,
    ).toBe("");

    const enrichedSeries = createSeries({
      publisher: "KADOKAWA",
      label: "ハルタコミックス",
      metadataStatus: "resolved",
    });
    act(() => {
      metadataScheduler.emitSeriesUpdated({ series: enrichedSeries });
      metadataScheduler.emitSeriesUpdated({ series: enrichedSeries });
    });
    expect(
      (
        summarySpy.mock.calls.at(
          -1,
        )![0] as SeriesSummaryCardModule.SeriesSummaryCardProps
      ).series,
    ).toBe(enrichedSeries);
    expect(
      (
        volumeListSpy.mock.calls.at(
          -1,
        )![0] as SeriesVolumeListSectionModule.SeriesVolumeListSectionProps
      ).volumes,
    ).toBe(currentVolumesBeforeEnrich);

    // TR-04 遷移ハンドラで navigate 直前に同期 pause("reader") が3種すべて呼ばれること
    const metadataPauseSpy = vi.spyOn(
      services.metadataRequestController,
      "pause",
    );
    vi.mocked(scheduler.pause).mockClear();
    vi.mocked(metadataScheduler.pause).mockClear();
    act(() => {
      afterSummary.onQuickRead("vol-1");
    });
    expect(scheduler.pause).toHaveBeenCalledWith("reader");
    expect(metadataPauseSpy).toHaveBeenCalledWith("reader");
    expect(metadataScheduler.pause).toHaveBeenCalledWith("reader");
    expect(router.navigate).toHaveBeenCalledWith("/read/volume/vol-1", {
      readerOrigin: "series-detail",
      seriesId: "series-1",
    });

    unmount();

    const failingAuth = createMockGoogleAuthBridge({
      getCachedSession: vi.fn(() => null),
      getSession: vi.fn(async () => {
        throw new Error("auth failed");
      }),
    });
    const emptyScheduler = createMockCoverExtractionScheduler();
    const emptyMetaScheduler = createMockMetadataEnrichmentScheduler();
    const emptyServices = createMockServices({
      googleAuthBridge: failingAuth,
      coverExtractionScheduler: emptyScheduler,
      metadataEnrichmentScheduler: emptyMetaScheduler,
      seriesRepo: createMockSeriesRepository({
        getById: vi.fn().mockResolvedValue(null),
      }),
    });
    const { unmount: unmountEmpty } = render(
      <ServiceContext.Provider value={emptyServices}>
        <RouterContext.Provider value={router}>
          <SeriesDetailPage seriesId="series-1" />
        </RouterContext.Provider>
      </ServiceContext.Provider>,
    );
    await waitFor(() => {
      expect(emptyStateSpy).toHaveBeenCalled();
    });
    act(() => {
      emptyScheduler.emitVolumeUpdated({
        volumeId: "vol-1",
        seriesId: "series-1",
        coverStatus: "ready",
        coverBlob: null,
        coverUpdatedAt: 3000,
      });
      emptyMetaScheduler.emitSeriesUpdated({
        series: createSeries({ id: "series-1", publisher: "KADOKAWA" }),
      });
    });
    unmountEmpty();

    let resolveLateSession!: (s: GoogleAuthSession | null) => void;
    const lateSessionAuth = createMockGoogleAuthBridge({
      getCachedSession: vi.fn(() => null),
      getSession: vi.fn(
        () =>
          new Promise<GoogleAuthSession | null>((res) => {
            resolveLateSession = res;
          }),
      ),
    });
    const { unmount: unmountLate1 } = render(
      <ServiceContext.Provider
        value={createMockServices({ googleAuthBridge: lateSessionAuth })}
      >
        <RouterContext.Provider value={router}>
          <SeriesDetailPage seriesId="series-1" />
        </RouterContext.Provider>
      </ServiceContext.Provider>,
    );
    unmountLate1();
    await act(async () => {
      resolveLateSession(session);
      await Promise.resolve();
    });

    let rejectLateSession!: (err: unknown) => void;
    const lateRejectAuth = createMockGoogleAuthBridge({
      getCachedSession: vi.fn(() => null),
      getSession: vi.fn(
        () =>
          new Promise<GoogleAuthSession | null>((_, rej) => {
            rejectLateSession = rej;
          }),
      ),
    });
    const { unmount: unmountLate2 } = render(
      <ServiceContext.Provider
        value={createMockServices({ googleAuthBridge: lateRejectAuth })}
      >
        <RouterContext.Provider value={router}>
          <SeriesDetailPage seriesId="series-1" />
        </RouterContext.Provider>
      </ServiceContext.Provider>,
    );
    unmountLate2();
    await act(async () => {
      rejectLateSession(new Error("late auth err"));
      await Promise.resolve();
    });

    const cachedAuth = createMockGoogleAuthBridge({
      getCachedSession: vi.fn(() => session),
    });
    const { unmount: unmountCached } = render(
      <ServiceContext.Provider
        value={createMockServices({ googleAuthBridge: cachedAuth })}
      >
        <RouterContext.Provider value={router}>
          <SeriesDetailPage seriesId="series-1" />
        </RouterContext.Provider>
      </ServiceContext.Provider>,
    );
    await waitFor(() => {
      expect(volumeListSpy).toHaveBeenLastCalledWith(
        expect.objectContaining({ canRetryCovers: true }),
        undefined,
      );
    });
    expect(cachedAuth.getSession).not.toHaveBeenCalled();
    unmountCached();
  });

  it("MetadataSearchModalの3API検索・中断・部分警告/全失敗・候補適用・syncQueue・優先度1/2戻る制御が動作すること (AC-SD-09, AC-SD-11, AC-SD-12)", async () => {
    const onRegisterModalBack = vi.fn();
    const router = createMockRouter();
    const metadataScheduler = createMockMetadataEnrichmentScheduler();

    let resolveNdlSearch!: (candidates: readonly MetadataCandidate[]) => void;
    let ndlSearchAborted = false;
    const ndlClient: MetadataProviderClient = {
      providerId: "ndl",
      search: vi.fn(
        (query) =>
          new Promise<readonly MetadataCandidate[]>((resolve, reject) => {
            resolveNdlSearch = resolve;
            query.signal?.addEventListener("abort", () => {
              ndlSearchAborted = true;
              reject(new MetadataHttpError("ABORTED", "aborted"));
            });
          }),
      ),
    };
    const anilistClient: MetadataProviderClient = {
      providerId: "anilist",
      search: vi.fn<MetadataProviderClient["search"]>(async () => [
        {
          provider: "anilist",
          externalId: "86082",
          title: "ダンジョン飯",
          titleReading: null,
          authors: ["九井諒子"],
          publisher: null,
          label: null,
          tags: ["ファンタジー"],
          synopsis: null,
          publicationStatus: "completed",
          knownTotalVolumes: 14,
        },
      ]),
    };
    const googleBooksClient: MetadataProviderClient = {
      providerId: "google-books",
      search: vi.fn(async () => {
        throw new MetadataHttpError("RATE_LIMITED", "429", {
          httpStatus: 429,
          isRetryable: false,
        });
      }),
    };

    const appliedSeries = createSeries({
      publisher: "KADOKAWA",
      tags: ["ファンタジー"],
      metadataLocked: true,
      metadataStatus: "resolved",
    });

    let resolveApply!: (value: SeriesRecord | null) => void;
    const applyCandidateSpy = vi.fn().mockImplementation(
      () =>
        new Promise<SeriesRecord | null>((resolve) => {
          resolveApply = resolve;
        }),
    );

    const services = createMockServices({
      ndlMetadataClient: ndlClient,
      anilistMetadataClient: anilistClient,
      googleBooksMetadataClient: googleBooksClient,
      metadataEnrichmentScheduler: metadataScheduler,
      seriesRepo: createMockSeriesRepository({
        applyMetadataCandidate: applyCandidateSpy,
      }),
    });

    render(
      <ServiceContext.Provider value={services}>
        <RouterContext.Provider value={router}>
          <SeriesDetailPage
            seriesId="series-1"
            onRegisterModalBack={onRegisterModalBack}
          />
        </RouterContext.Provider>
      </ServiceContext.Provider>,
    );

    await waitFor(() => {
      expect(summarySpy).toHaveBeenCalled();
    });
    expect(onRegisterModalBack).toHaveBeenLastCalledWith(null);

    // 1. モーダルを開く → 背面 inert、タイトル/著者初期値、onRegisterModalBack 登録
    const summaryProps = summarySpy.mock.calls.at(-1)![0];
    act(() => {
      summaryProps.onOpenMetadataSearch();
    });

    expect(screen.getByTestId("series-detail-main-content")).toHaveAttribute(
      "inert",
    );
    expect(onRegisterModalBack).toHaveBeenLastCalledWith(expect.any(Function));
    expect(searchModalSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({
        isOpen: true,
        titleQuery: "ダンジョン飯",
        authorQuery: "九井諒子",
        hasSearched: false,
      }),
      undefined,
    );

    // 二重オープンや空白タイトルでの検索は無視される
    act(() => {
      summaryProps.onOpenMetadataSearch();
      searchModalSpy.mock.calls.at(-1)![0].onChangeTitleQuery("   ");
      searchModalSpy.mock.calls.at(-1)![0].onChangeAuthorQuery("  ");
    });
    act(() => {
      searchModalSpy.mock.calls.at(-1)![0].onSearch();
    });
    expect(ndlClient.search).not.toHaveBeenCalled();

    // 2. 検索開始 → 進行中に onRegisterModalBack で閉鎖すると AbortController.abort() が発火する
    act(() => {
      searchModalSpy.mock.calls.at(-1)![0].onChangeTitleQuery("ダンジョン飯");
      searchModalSpy.mock.calls.at(-1)![0].onChangeAuthorQuery("九井諒子");
    });
    act(() => {
      searchModalSpy.mock.calls.at(-1)![0].onSearch();
    });
    expect(searchModalSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({ isSearching: true }),
      undefined,
    );

    const registeredCloseFn = onRegisterModalBack.mock.calls.at(-1)![0]!;
    await act(async () => {
      registeredCloseFn();
      await Promise.resolve();
    });
    expect(ndlSearchAborted).toBe(true);
    expect(searchModalSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({ isOpen: false, isSearching: false }),
      undefined,
    );
    expect(onRegisterModalBack).toHaveBeenLastCalledWith(null);

    // 3. 再オープンして検索実行（一部プロバイダ失敗 + 統合候補返却）
    act(() => {
      summaryProps.onOpenMetadataSearch();
    });
    act(() => {
      searchModalSpy.mock.calls.at(-1)![0].onChangeAuthorQuery("");
    });
    act(() => {
      searchModalSpy.mock.calls.at(-1)![0].onSearch();
    });
    await act(async () => {
      resolveNdlSearch([
        {
          provider: "ndl",
          externalId: "026000001",
          title: "ダンジョン飯",
          titleReading: "だんじょんめし",
          authors: ["九井諒子"],
          publisher: "KADOKAWA",
          label: "ハルタコミックス",
          tags: [],
          synopsis: null,
          publicationStatus: "unknown",
          knownTotalVolumes: null,
        },
      ]);
      await Promise.resolve();
    });

    await waitFor(() => {
      expect(searchModalSpy).toHaveBeenLastCalledWith(
        expect.objectContaining({
          isSearching: false,
          hasSearched: true,
          candidates: [
            expect.objectContaining({
              title: "ダンジョン飯",
              sources: ["ndl", "anilist"],
            }),
          ],
          providerErrors: [
            expect.objectContaining({ provider: "google-books" }),
          ],
        }),
        undefined,
      );
    });

    // 4. 候補適用中は setBackBlocked(true) かつモーダル閉鎖抑止、完了で viewModel 更新＋syncQueue＋モーダル閉鎖
    const candidate = searchModalSpy.mock.calls.at(-1)![0]
      .candidates[0] as MergedMetadataCandidate;
    act(() => {
      searchModalSpy.mock.calls.at(-1)![0].onApplyCandidate(candidate);
    });
    expect(router.setBackBlocked).toHaveBeenLastCalledWith(true);
    expect(headerSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({ isBackBlocked: true }),
      undefined,
    );

    // 適用中は onClose / onRegisterModalBack / onSearch / 再適用すべてブロック
    const closeDuringApply = onRegisterModalBack.mock.calls.at(-1)![0]!;
    act(() => {
      closeDuringApply();
      searchModalSpy.mock.calls.at(-1)![0].onClose();
      searchModalSpy.mock.calls.at(-1)![0].onSearch();
      searchModalSpy.mock.calls.at(-1)![0].onApplyCandidate(candidate);
    });
    expect(applyCandidateSpy).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveApply(appliedSeries);
      await Promise.resolve();
    });
    expect(router.setBackBlocked).toHaveBeenLastCalledWith(false);
    expect(metadataScheduler.syncQueue).toHaveBeenCalledTimes(1);
    expect(searchModalSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({ isOpen: false, isApplying: false }),
      undefined,
    );
    expect(summarySpy.mock.calls.at(-1)![0].series).toBe(appliedSeries);

    // 5. 全3プロバイダ失敗時・候補適用失敗時は errorMessage を表示しモーダルを維持
    vi.mocked(ndlClient.search).mockRejectedValue(
      new MetadataHttpError("NETWORK_ERROR", "ndl err"),
    );
    vi.mocked(anilistClient.search).mockRejectedValue(
      new MetadataHttpError("SERVER_ERROR", "anilist err"),
    );
    act(() => {
      summarySpy.mock.calls.at(-1)![0].onOpenMetadataSearch();
    });
    act(() => {
      searchModalSpy.mock.calls.at(-1)![0].onSearch();
    });
    await waitFor(() => {
      expect(searchModalSpy).toHaveBeenLastCalledWith(
        expect.objectContaining({
          isSearching: false,
          hasSearched: true,
          candidates: [],
          providerErrors: [],
          errorMessage: expect.stringContaining("書誌候補の検索に失敗しました"),
        }),
        undefined,
      );
    });

    applyCandidateSpy.mockRejectedValueOnce(new Error("DB write failed"));
    await act(async () => {
      searchModalSpy.mock.calls.at(-1)![0].onApplyCandidate(candidate);
      await Promise.resolve();
    });
    expect(searchModalSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({
        isOpen: true,
        isApplying: false,
        errorMessage: expect.stringContaining("書誌候補の適用に失敗しました"),
      }),
      undefined,
    );
    expect(diagnosticLogger.getEntries()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          level: "warn",
          scope: "series-detail",
        }),
      ]),
    );
  });

  it("SeriesMetadataEditModal保存・ロック切替楽観更新＆ロールバック・syncQueue・優先度1/2戻る制御を検証する (AC-SD-10, AC-SD-11, AC-SD-12)", async () => {
    const onRegisterModalBack = vi.fn();
    const router = createMockRouter();
    const metadataScheduler = createMockMetadataEnrichmentScheduler();

    const editedSeries = createSeries({
      title: "ダンジョン飯 改訂",
      publisher: "KADOKAWA",
      metadataLocked: true,
      metadataStatus: "resolved",
    });
    const unlockedSeries = createSeries({
      title: "ダンジョン飯 改訂",
      publisher: "KADOKAWA",
      metadataLocked: false,
      metadataStatus: "resolved",
    });

    let resolveEdit!: (value: SeriesRecord | null) => void;
    const updateManualSpy = vi.fn().mockImplementation(
      () =>
        new Promise<SeriesRecord | null>((resolve) => {
          resolveEdit = resolve;
        }),
    );
    const setLockedSpy = vi
      .fn()
      .mockResolvedValueOnce(unlockedSeries)
      .mockResolvedValueOnce(null)
      .mockRejectedValueOnce(new Error("Lock failed"));

    const services = createMockServices({
      metadataEnrichmentScheduler: metadataScheduler,
      seriesRepo: createMockSeriesRepository({
        updateManualMetadata: updateManualSpy,
        setMetadataLocked: setLockedSpy,
      }),
    });

    const { unmount } = render(
      <ServiceContext.Provider value={services}>
        <RouterContext.Provider value={router}>
          <SeriesDetailPage
            seriesId="series-1"
            onRegisterModalBack={onRegisterModalBack}
          />
        </RouterContext.Provider>
      </ServiceContext.Provider>,
    );

    await waitFor(() => {
      expect(summarySpy).toHaveBeenCalled();
    });

    // 1. 手動編集モーダルを開く → onRegisterModalBack 閉鎖確認 → 再オープンして保存
    act(() => {
      summarySpy.mock.calls.at(-1)![0].onOpenMetadataEdit();
    });
    expect(screen.getByTestId("series-detail-main-content")).toHaveAttribute(
      "inert",
    );
    expect(editModalSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({ isOpen: true }),
      undefined,
    );
    act(() => {
      onRegisterModalBack.mock.calls.at(-1)![0]!();
    });
    expect(editModalSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({ isOpen: false }),
      undefined,
    );

    act(() => {
      summarySpy.mock.calls.at(-1)![0].onOpenMetadataEdit();
    });
    const manualInput: UpdateManualMetadataInput = {
      title: "ダンジョン飯 改訂",
      titleReading: "だんじょんめし かいてい",
      authors: ["九井諒子"],
      publisher: "KADOKAWA",
      label: "ハルタコミックス",
      tags: ["ファンタジー"],
      synopsis: "手動編集あらすじ",
      publicationStatus: "completed",
      knownTotalVolumes: 14,
      metadataLocked: true,
    };
    act(() => {
      editModalSpy.mock.calls.at(-1)![0].onSubmit(manualInput);
    });
    expect(router.setBackBlocked).toHaveBeenLastCalledWith(true);

    // 保存中は閉鎖・再送信抑止
    act(() => {
      editModalSpy.mock.calls.at(-1)![0].onClose();
      editModalSpy.mock.calls.at(-1)![0].onSubmit(manualInput);
    });
    expect(updateManualSpy).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveEdit(editedSeries);
      await Promise.resolve();
    });
    expect(router.setBackBlocked).toHaveBeenLastCalledWith(false);
    expect(metadataScheduler.syncQueue).toHaveBeenCalledTimes(1);
    expect(editModalSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({ isOpen: false, isSaving: false }),
      undefined,
    );
    expect(summarySpy.mock.calls.at(-1)![0].series).toBe(editedSeries);

    // 保存失敗時は errorMessage を表示してモーダル維持
    updateManualSpy.mockRejectedValueOnce(new Error("Save failed"));
    act(() => {
      summarySpy.mock.calls.at(-1)![0].onOpenMetadataEdit();
    });
    await act(async () => {
      editModalSpy.mock.calls.at(-1)![0].onSubmit(manualInput);
      await Promise.resolve();
    });
    expect(editModalSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({
        isOpen: true,
        isSaving: false,
        errorMessage: expect.stringContaining("書誌情報の保存に失敗しました"),
      }),
      undefined,
    );
    act(() => {
      editModalSpy.mock.calls.at(-1)![0].onClose();
    });

    // 2. ロック切替トグル成功（true -> false + syncQueue）、null 返却時ロールバック、失敗時ロールバック＋alert
    await act(async () => {
      summarySpy.mock.calls.at(-1)![0].onToggleMetadataLock();
      await Promise.resolve();
    });
    expect(setLockedSpy).toHaveBeenCalledWith("series-1", false);
    expect(summarySpy.mock.calls.at(-1)![0].series).toBe(unlockedSeries);
    expect(metadataScheduler.syncQueue).toHaveBeenCalledTimes(2);

    await act(async () => {
      summarySpy.mock.calls.at(-1)![0].onToggleMetadataLock();
      await Promise.resolve();
    });
    expect(summarySpy.mock.calls.at(-1)![0].series.metadataLocked).toBe(false);

    await act(async () => {
      summarySpy.mock.calls.at(-1)![0].onToggleMetadataLock();
      await Promise.resolve();
    });
    expect(summarySpy.mock.calls.at(-1)![0].series.metadataLocked).toBe(false);
    expect(summarySpy.mock.calls.at(-1)![0].metadataActionError).toContain(
      "書誌ロック状態の更新に失敗しました",
    );

    unmount();
  });

  it("検索予期せぬ例外・apply/update null返却・アンマウント後の非同期応答を安全に処理すること", async () => {
    const router = createMockRouter();

    let rejectUnexpectedSearch!: (err: unknown) => void;
    const ndlClient: MetadataProviderClient = {
      providerId: "ndl",
      search: vi.fn(
        () =>
          new Promise<readonly MetadataCandidate[]>((_, reject) => {
            rejectUnexpectedSearch = reject;
          }),
      ),
    };
    const services = createMockServices({
      ndlMetadataClient: ndlClient,
      seriesRepo: createMockSeriesRepository({
        applyMetadataCandidate: vi.fn().mockResolvedValue(null),
        updateManualMetadata: vi.fn().mockResolvedValue(null),
      }),
    });

    // 1. 著者未設定シリーズで検索モーダルを開くと authorQuery="" で初期化され、二重オープン抑止が機能する
    const emptyAuthorsSeries = createSeries({ authors: [] });
    const servicesNoAuthors = createMockServices({
      ndlMetadataClient: ndlClient,
      seriesRepo: createMockSeriesRepository({
        getById: vi.fn().mockResolvedValue(emptyAuthorsSeries),
        applyMetadataCandidate: vi.fn().mockResolvedValue(null),
        updateManualMetadata: vi.fn().mockResolvedValue(null),
      }),
    });

    const { unmount } = render(
      <ServiceContext.Provider value={servicesNoAuthors}>
        <RouterContext.Provider value={router}>
          <SeriesDetailPage seriesId="series-1" />
        </RouterContext.Provider>
      </ServiceContext.Provider>,
    );
    await waitFor(() => {
      expect(summarySpy).toHaveBeenCalled();
    });

    act(() => {
      summarySpy.mock.calls.at(-1)![0].onOpenMetadataEdit();
    });
    // 編集中（モーダル表示中）の二重オープン呼び出しは無視
    act(() => {
      summarySpy.mock.calls.at(-1)![0].onOpenMetadataEdit();
    });

    await act(async () => {
      editModalSpy.mock.calls.at(-1)![0].onSubmit({
        title: "ダンジョン飯",
        titleReading: "だんじょんめし",
        authors: [],
        publisher: "",
        label: "",
        tags: [],
        synopsis: "",
        publicationStatus: "unknown",
        knownTotalVolumes: null,
        metadataLocked: true,
      });
      await Promise.resolve();
    });
    expect(editModalSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({ isOpen: false }),
      undefined,
    );

    act(() => {
      summarySpy.mock.calls.at(-1)![0].onOpenMetadataSearch();
    });
    expect(searchModalSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({ authorQuery: "" }),
      undefined,
    );

    await act(async () => {
      searchModalSpy.mock.calls.at(-1)![0].onApplyCandidate({
        groupKey: "ダンジョン飯",
        sources: ["ndl"],
        title: "ダンジョン飯",
        titleReading: "だんじょんめし",
        authors: [],
        publisher: null,
        label: null,
        tags: [],
        synopsis: null,
        publicationStatus: "unknown",
        knownTotalVolumes: null,
        externalIds: {},
      });
      await Promise.resolve();
    });
    expect(searchModalSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({ isOpen: false }),
      undefined,
    );

    // 2. マウント中の検索 ABORTED 例外と予期せぬ例外・古い世代の検索解決無視
    const searchSpy = vi.spyOn(
      MetadataMatcherModule,
      "searchMergedMetadataCandidates",
    );
    act(() => {
      summarySpy.mock.calls.at(-1)![0].onOpenMetadataSearch();
    });
    searchSpy.mockRejectedValueOnce(new DOMException("Aborted", "AbortError"));
    await act(async () => {
      searchModalSpy.mock.calls.at(-1)![0].onSearch();
      await Promise.resolve();
    });
    expect(diagnosticLogger.getEntries()).toHaveLength(0);

    searchSpy.mockRejectedValueOnce(new Error("Unexpected matcher failure"));
    await act(async () => {
      searchModalSpy.mock.calls.at(-1)![0].onSearch();
      await Promise.resolve();
    });
    expect(searchModalSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({
        hasSearched: true,
        errorMessage: expect.stringContaining("書誌候補の検索に失敗しました"),
      }),
      undefined,
    );

    searchSpy.mockRejectedValueOnce(
      new MetadataHttpError("SERVER_ERROR", "unexpected"),
    );
    await act(async () => {
      searchModalSpy.mock.calls.at(-1)![0].onSearch();
      await Promise.resolve();
    });
    expect(searchModalSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({
        hasSearched: true,
        errorMessage: expect.stringContaining("書誌候補の検索に失敗しました"),
      }),
      undefined,
    );

    let resolveStaleSearch!: (
      value: Awaited<
        ReturnType<typeof MetadataMatcherModule.searchMergedMetadataCandidates>
      >,
    ) => void;
    searchSpy.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveStaleSearch = resolve;
        }),
    );
    act(() => {
      searchModalSpy.mock.calls.at(-1)![0].onSearch();
    });
    act(() => {
      searchModalSpy.mock.calls.at(-1)![0].onClose();
    });
    await act(async () => {
      resolveStaleSearch({ candidates: [], providerErrors: [] });
      await Promise.resolve();
    });
    searchSpy.mockRestore();

    // 3. 検索実行中にアンマウントされた場合、後続 reject を無視
    act(() => {
      summarySpy.mock.calls.at(-1)![0].onOpenMetadataSearch();
    });
    act(() => {
      searchModalSpy.mock.calls.at(-1)![0].onSearch();
    });
    unmount();
    await act(async () => {
      rejectUnexpectedSearch(new Error("late search failure"));
      await Promise.resolve();
    });

    // 4. apply / update / lock 各非同期処理の完了・失敗前にアンマウントされた場合は状態更新・ログを行わない
    const sampleCandidate: MergedMetadataCandidate = {
      groupKey: "ダンジョン飯",
      sources: ["ndl"],
      title: "ダンジョン飯",
      titleReading: "だんじょんめし",
      authors: [],
      publisher: null,
      label: null,
      tags: [],
      synopsis: null,
      publicationStatus: "unknown",
      knownTotalVolumes: null,
      externalIds: {},
    };
    const sampleManualInput: UpdateManualMetadataInput = {
      title: "ダンジョン飯",
      titleReading: "だんじょんめし",
      authors: [],
      publisher: "",
      label: "",
      tags: [],
      synopsis: "",
      publicationStatus: "unknown",
      knownTotalVolumes: null,
      metadataLocked: true,
    };

    const runMutationUnmount = async (
      setupRepo: (
        resolveRef: { fn: (val: SeriesRecord | null) => void },
        rejectRef: { fn: (err: unknown) => void },
      ) => Partial<SeriesRepository>,
      trigger: () => void,
    ) => {
      const resolveRef = { fn: (_val: SeriesRecord | null) => {} };
      const rejectRef = { fn: (_err: unknown) => {} };
      const repoResolve = createMockSeriesRepository(
        setupRepo(resolveRef, rejectRef),
      );
      summarySpy.mockClear();
      const { unmount: unmountA } = render(
        <ServiceContext.Provider
          value={createMockServices({ seriesRepo: repoResolve })}
        >
          <RouterContext.Provider value={router}>
            <SeriesDetailPage seriesId="series-1" />
          </RouterContext.Provider>
        </ServiceContext.Provider>,
      );
      await waitFor(() => expect(summarySpy).toHaveBeenCalled());
      trigger();
      unmountA();
      await act(async () => {
        resolveRef.fn(createSeries());
        await Promise.resolve();
      });

      const repoReject = createMockSeriesRepository(
        setupRepo(resolveRef, rejectRef),
      );
      summarySpy.mockClear();
      const { unmount: unmountB } = render(
        <ServiceContext.Provider
          value={createMockServices({ seriesRepo: repoReject })}
        >
          <RouterContext.Provider value={router}>
            <SeriesDetailPage seriesId="series-1" />
          </RouterContext.Provider>
        </ServiceContext.Provider>,
      );
      await waitFor(() => expect(summarySpy).toHaveBeenCalled());
      trigger();
      unmountB();
      await act(async () => {
        rejectRef.fn(new Error("unmounted error"));
        await Promise.resolve();
      });
    };

    await runMutationUnmount(
      (resolveRef, rejectRef) => ({
        applyMetadataCandidate: vi.fn(
          () =>
            new Promise<SeriesRecord | null>((res, rej) => {
              resolveRef.fn = res;
              rejectRef.fn = rej;
            }),
        ),
      }),
      () => {
        act(() => {
          summarySpy.mock.calls.at(-1)![0].onOpenMetadataSearch();
        });
        act(() => {
          searchModalSpy.mock.calls
            .at(-1)![0]
            .onApplyCandidate(sampleCandidate);
        });
      },
    );

    await runMutationUnmount(
      (resolveRef, rejectRef) => ({
        updateManualMetadata: vi.fn(
          () =>
            new Promise<SeriesRecord | null>((res, rej) => {
              resolveRef.fn = res;
              rejectRef.fn = rej;
            }),
        ),
      }),
      () => {
        act(() => {
          summarySpy.mock.calls.at(-1)![0].onOpenMetadataEdit();
        });
        act(() => {
          editModalSpy.mock.calls.at(-1)![0].onSubmit(sampleManualInput);
        });
      },
    );

    await runMutationUnmount(
      (resolveRef, rejectRef) => ({
        setMetadataLocked: vi.fn(
          () =>
            new Promise<SeriesRecord | null>((res, rej) => {
              resolveRef.fn = res;
              rejectRef.fn = rej;
            }),
        ),
      }),
      () => {
        act(() => {
          summarySpy.mock.calls.at(-1)![0].onToggleMetadataLock();
          // ロック処理中の再押下は無視されること
          summarySpy.mock.calls.at(-1)![0].onToggleMetadataLock();
        });
      },
    );

    expect(services).toBeDefined();
  });

  it("CollectionsModalOpen Story を同期描画し、手動コレクション読込・作成・所属保存・優先度1/2戻る・エラー・アンマウント耐性を検証する (AC-SD-13, AC-SD-14)", async () => {
    const { unmount: unmountStory } = render(<CollectionsModalOpen />);
    expect(screen.getByTestId("series-detail-main-content")).toHaveAttribute(
      "inert",
    );
    expect(collectionsModalSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        isOpen: true,
        seriesTitle: "ダンジョン飯",
        assignedCollectionIds: ["col-fav"],
        isSaving: false,
        errorMessage: null,
      }),
      undefined,
    );
    unmountStory();
    summarySpy.mockClear();
    collectionsModalSpy.mockClear();

    const manualCol: CollectionRecord = {
      id: "col-fav",
      name: "お気に入り",
      kind: "manual",
      smartFilterJson: null,
      sortOrder: 0,
      createdAt: 1_730_000_000_000,
      updatedAt: 1_730_000_000_000,
      deletedAt: null,
    };
    const smartCol: CollectionRecord = {
      id: "col-smart",
      name: "未読ファンタジー",
      kind: "smart",
      smartFilterJson:
        '{"version":1,"criteria":{"query":"","rootFolderId":null,"readStatus":"unread","tags":["ファンタジー"]}}',
      sortOrder: 1,
      createdAt: 1_730_000_100_000,
      updatedAt: 1_730_000_100_000,
      deletedAt: null,
    };
    const createdCol: CollectionRecord = {
      id: "col-new",
      name: "週末イッキ読み",
      kind: "manual",
      smartFilterJson: null,
      sortOrder: 2,
      createdAt: 1_730_000_200_000,
      updatedAt: 1_730_000_200_000,
      deletedAt: null,
    };

    const collectionsRepo = createMockCollectionsRepository({
      listActiveCollections: vi.fn().mockResolvedValue([manualCol, smartCol]),
      listCollectionIdsBySeriesId: vi.fn().mockResolvedValue(["col-fav"]),
      createManualCollection: vi
        .fn()
        .mockResolvedValueOnce(createdCol)
        .mockRejectedValueOnce(new Error("同名重複エラー")),
      setSeriesCollections: vi
        .fn()
        .mockResolvedValueOnce(["col-fav", "col-new"])
        .mockRejectedValueOnce(new Error("DB保存エラー")),
    });
    const services = createMockServices({ collectionsRepo });
    const router = createMockRouter();
    const onRegisterModalBack = vi.fn();

    render(
      <ServiceContext.Provider value={services}>
        <RouterContext.Provider value={router}>
          <SeriesDetailPage
            seriesId="series-1"
            onRegisterModalBack={onRegisterModalBack}
          />
        </RouterContext.Provider>
      </ServiceContext.Provider>,
    );

    await waitFor(() => expect(summarySpy).toHaveBeenCalled());
    // manual のみ抽出され assignedCollections に渡されること
    expect(summarySpy.mock.calls.at(-1)![0].assignedCollections).toEqual([
      manualCol,
    ]);
    expect(collectionsModalSpy.mock.calls.at(-1)![0].manualCollections).toEqual(
      [manualCol],
    );

    // モーダルを開く -> inert=true & onRegisterModalBack 登録
    act(() => {
      summarySpy.mock.calls.at(-1)![0].onOpenCollections?.();
    });
    expect(collectionsModalSpy.mock.calls.at(-1)![0].isOpen).toBe(true);
    expect(screen.getByTestId("series-detail-main-content")).toHaveAttribute(
      "inert",
    );
    // モーダル表示中の重複オープンは無視
    act(() => {
      summarySpy.mock.calls.at(-1)![0].onOpenCollections?.();
    });

    // 優先度 2 の戻るコールバックでモーダルのみ閉じる
    const registeredBack = onRegisterModalBack.mock.calls.at(-1)![0] as
      (() => void) | null;
    expect(registeredBack).toBeTypeOf("function");
    act(() => {
      registeredBack!();
    });
    expect(collectionsModalSpy.mock.calls.at(-1)![0].isOpen).toBe(false);

    // 再度開いてその場新規作成（成功）＆ 失敗 -> onClearError
    act(() => {
      summarySpy.mock.calls.at(-1)![0].onOpenCollections?.();
    });
    let createdResult: CollectionRecord | null = null;
    await act(async () => {
      createdResult = await collectionsModalSpy.mock.calls
        .at(-1)![0]
        .onQuickCreateManualCollection("週末イッキ読み");
    });
    expect(createdResult).toEqual(createdCol);
    expect(collectionsModalSpy.mock.calls.at(-1)![0].manualCollections).toEqual(
      [manualCol, createdCol],
    );

    await act(async () => {
      createdResult = await collectionsModalSpy.mock.calls
        .at(-1)![0]
        .onQuickCreateManualCollection("重複名");
    });
    expect(createdResult).toBeNull();
    expect(collectionsModalSpy.mock.calls.at(-1)![0].errorMessage).toBe(
      "同名重複エラー",
    );

    act(() => {
      collectionsModalSpy.mock.calls.at(-1)![0].onClearError?.();
    });
    expect(collectionsModalSpy.mock.calls.at(-1)![0].errorMessage).toBeNull();

    // 所属保存（成功） -> モーダルが閉じて assignedCollections 更新
    await act(async () => {
      await collectionsModalSpy.mock.calls
        .at(-1)![0]
        .onSave(["col-fav", "col-new"]);
    });
    expect(collectionsModalSpy.mock.calls.at(-1)![0].isOpen).toBe(false);
    expect(summarySpy.mock.calls.at(-1)![0].assignedCollections).toEqual([
      manualCol,
      createdCol,
    ]);

    // 所属保存（失敗） -> モーダルは開いたままエラー表示
    act(() => {
      summarySpy.mock.calls.at(-1)![0].onOpenCollections?.();
    });
    await act(async () => {
      await collectionsModalSpy.mock.calls.at(-1)![0].onSave(["col-fav"]);
    });
    expect(collectionsModalSpy.mock.calls.at(-1)![0].isOpen).toBe(true);
    expect(collectionsModalSpy.mock.calls.at(-1)![0].errorMessage).toContain(
      "コレクション設定の保存に失敗しました",
    );

    // 閉じるコールバックで閉鎖
    act(() => {
      collectionsModalSpy.mock.calls.at(-1)![0].onClose();
    });
    expect(collectionsModalSpy.mock.calls.at(-1)![0].isOpen).toBe(false);
  });

  it("コレクション作成・保存中の優先度1ブロック・再実行ガード・アンマウント耐性を検証する (AC-SD-14)", async () => {
    let resolveCreate!: (val: CollectionRecord) => void;
    let rejectCreate!: (err: Error) => void;
    let resolveSave!: (val: readonly string[]) => void;
    let rejectSave!: (err: Error) => void;

    const router = createMockRouter();
    const collectionsRepo = createMockCollectionsRepository({
      createManualCollection: vi
        .fn()
        .mockImplementationOnce(
          () =>
            new Promise<CollectionRecord>((res) => {
              resolveCreate = res;
            }),
        )
        .mockImplementationOnce(
          () =>
            new Promise<CollectionRecord>((_res, rej) => {
              rejectCreate = rej;
            }),
        ),
      setSeriesCollections: vi
        .fn()
        .mockImplementationOnce(
          () =>
            new Promise<readonly string[]>((res) => {
              resolveSave = res;
            }),
        )
        .mockImplementationOnce(
          () =>
            new Promise<readonly string[]>((_res, rej) => {
              rejectSave = rej;
            }),
        ),
    });

    const { unmount } = render(
      <ServiceContext.Provider value={createMockServices({ collectionsRepo })}>
        <RouterContext.Provider value={router}>
          <SeriesDetailPage seriesId="series-1" />
        </RouterContext.Provider>
      </ServiceContext.Provider>,
    );

    await waitFor(() => expect(summarySpy).toHaveBeenCalled());
    act(() => {
      summarySpy.mock.calls.at(-1)![0].onOpenCollections?.();
    });

    // 保存開始 -> setBackBlocked(true) & 保存中の閉鎖・再実行は無視
    let savePromise!: Promise<void> | void;
    act(() => {
      savePromise = collectionsModalSpy.mock.calls.at(-1)![0].onSave(["c1"]);
    });
    expect(router.setBackBlocked).toHaveBeenCalledWith(true);
    expect(headerSpy.mock.calls.at(-1)![0].isBackBlocked).toBe(true);

    act(() => {
      collectionsModalSpy.mock.calls.at(-1)![0].onClose();
    });
    expect(collectionsModalSpy.mock.calls.at(-1)![0].isOpen).toBe(true);

    // 保存中の再作成・再保存は無視
    await act(async () => {
      const skipped = await collectionsModalSpy.mock.calls
        .at(-1)![0]
        .onQuickCreateManualCollection("無視");
      expect(skipped).toBeNull();
      await collectionsModalSpy.mock.calls.at(-1)![0].onSave(["c2"]);
    });
    expect(collectionsRepo.setSeriesCollections).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveSave(["c1"]);
      await savePromise;
    });
    expect(router.setBackBlocked).toHaveBeenLastCalledWith(false);

    // 作成中にアンマウントしても安全
    act(() => {
      summarySpy.mock.calls.at(-1)![0].onOpenCollections?.();
    });
    act(() => {
      void collectionsModalSpy.mock.calls
        .at(-1)![0]
        .onQuickCreateManualCollection("アンマウント作成");
    });
    unmount();
    await act(async () => {
      resolveCreate({
        id: "c-u",
        name: "アンマウント作成",
        kind: "manual",
        smartFilterJson: null,
        sortOrder: 0,
        createdAt: 1,
        updatedAt: 1,
        deletedAt: null,
      });
      await Promise.resolve();
    });

    // 作成失敗・保存失敗中にアンマウントしても安全
    summarySpy.mockClear();
    collectionsModalSpy.mockClear();
    const { unmount: unmount2 } = render(
      <ServiceContext.Provider value={createMockServices({ collectionsRepo })}>
        <RouterContext.Provider value={router}>
          <SeriesDetailPage seriesId="series-1" />
        </RouterContext.Provider>
      </ServiceContext.Provider>,
    );
    await waitFor(() => expect(summarySpy).toHaveBeenCalled());
    act(() => {
      summarySpy.mock.calls.at(-1)![0].onOpenCollections?.();
    });
    act(() => {
      void collectionsModalSpy.mock.calls
        .at(-1)![0]
        .onQuickCreateManualCollection("失敗作成");
    });
    unmount2();
    await act(async () => {
      rejectCreate(new Error("unmounted create error"));
      await Promise.resolve();
    });

    summarySpy.mockClear();
    collectionsModalSpy.mockClear();
    const { unmount: unmount3 } = render(
      <ServiceContext.Provider value={createMockServices({ collectionsRepo })}>
        <RouterContext.Provider value={router}>
          <SeriesDetailPage seriesId="series-1" />
        </RouterContext.Provider>
      </ServiceContext.Provider>,
    );
    await waitFor(() => expect(summarySpy).toHaveBeenCalled());
    act(() => {
      summarySpy.mock.calls.at(-1)![0].onOpenCollections?.();
    });
    act(() => {
      void collectionsModalSpy.mock.calls.at(-1)![0].onSave(["c1"]);
    });
    unmount3();
    await act(async () => {
      rejectSave(new Error("unmounted save error"));
      await Promise.resolve();
    });

    // 保存成功解決前にアンマウントしても安全
    let resolveSaveUnmount!: (val: readonly string[]) => void;
    const collectionsRepoResolveUnmount = createMockCollectionsRepository({
      setSeriesCollections: vi.fn(
        () =>
          new Promise<readonly string[]>((res) => {
            resolveSaveUnmount = res;
          }),
      ),
    });
    summarySpy.mockClear();
    collectionsModalSpy.mockClear();
    const { unmount: unmount4 } = render(
      <ServiceContext.Provider
        value={createMockServices({
          collectionsRepo: collectionsRepoResolveUnmount,
        })}
      >
        <RouterContext.Provider value={router}>
          <SeriesDetailPage seriesId="series-1" />
        </RouterContext.Provider>
      </ServiceContext.Provider>,
    );
    await waitFor(() => expect(summarySpy).toHaveBeenCalled());
    act(() => {
      summarySpy.mock.calls.at(-1)![0].onOpenCollections?.();
    });
    act(() => {
      void collectionsModalSpy.mock.calls.at(-1)![0].onSave(["c1"]);
    });
    unmount4();
    await act(async () => {
      resolveSaveUnmount(["c1"]);
      await Promise.resolve();
    });
  });

  it("所属館テーマ解決・本棚/リスト表示モード連携・scanKey再走査・表紙調整モードの切替と作品切替時リセットを行う (AC-SD-15, AC-SD-16)", async () => {
    const services = createMockServices({
      driveSyncRootsRepo: {
        listActive: vi.fn().mockResolvedValue([
          createRoot({
            folderId: "root-1",
            themePreset: "sapphire",
            enabled: 1,
          }),
          createRoot({
            folderId: "root-disabled",
            themePreset: "rose",
            enabled: 0,
          }),
        ]),
        countEnabled: vi.fn().mockResolvedValue(1),
        upsertRoot: vi.fn(),
        setEnabled: vi.fn(),
        setMetadataFetchEnabled: vi.fn(),
        setSecret: vi.fn(),
        updateWingSettings: vi.fn(),
        removeRoot: vi.fn(),
      },
      volumesRepo: createMockVolumesRepository({
        listBySeriesId: vi
          .fn()
          .mockResolvedValue([
            createVolume({ id: "vol-1", rootFolderId: "root-1" }),
          ]),
      }),
    });
    const router = createMockRouter();

    const { rerender } = render(
      <ServiceContext.Provider value={services}>
        <RouterContext.Provider value={router}>
          <SeriesDetailPage seriesId="series-1" />
        </RouterContext.Provider>
      </ServiceContext.Provider>,
    );

    await waitFor(() => expect(volumeListSpy).toHaveBeenCalled());
    expect(volumeListSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({
        wingThemePreset: "sapphire",
        displayMode: "shelf",
        isCoverEditMode: false,
        representativeVolumeId: "vol-1",
      }),
      undefined,
    );
    expect(viewportObserverSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({
        screenKey: "series-detail",
        scanKey: "series-1:shelf",
      }),
    );

    // 表示モード切替が bookshelfUiStateStore と scanKey へ連動する
    act(() => {
      volumeListSpy.mock.calls.at(-1)![0].onChangeDisplayMode?.("list");
    });
    expect(useBookshelfUiStateStore.getState().seriesVolumeDisplayMode).toBe(
      "list",
    );
    expect(viewportObserverSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({
        scanKey: "series-1:list",
      }),
    );

    // 表紙調整モードを ON にしてから別作品へ遷移すると自動 OFF に戻る
    act(() => {
      volumeListSpy.mock.calls.at(-1)![0].onChangeDisplayMode?.("shelf");
      volumeListSpy.mock.calls.at(-1)![0].onToggleCoverEditMode?.();
    });
    expect(volumeListSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({ isCoverEditMode: true }),
      undefined,
    );

    rerender(
      <ServiceContext.Provider value={services}>
        <RouterContext.Provider value={router}>
          <SeriesDetailPage seriesId="series-2" />
        </RouterContext.Provider>
      </ServiceContext.Provider>,
    );
    await waitFor(() =>
      expect(viewportObserverSpy).toHaveBeenLastCalledWith(
        expect.objectContaining({
          scanKey: "series-2:shelf",
        }),
      ),
    );
    expect(volumeListSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({ isCoverEditMode: false }),
      undefined,
    );
  });

  it("表紙設定モーダル起動時に進捗またはzipIndexCacheから総ページ数をローカル解決し、世代ガードとフォーカス復帰refを維持する (AC-SD-17)", async () => {
    const vol1 = createVolume({
      id: "vol-1",
      driveFileId: "drive-v1",
      md5Checksum: "md5-v1",
      fileSize: 1000,
    });
    const vol2 = createVolume({
      id: "vol-2",
      volumeNumber: 2,
      volumeLabel: "第02巻",
      driveFileId: "drive-v2",
      md5Checksum: null,
      fileSize: 2048,
    });
    const vol3 = createVolume({
      id: "vol-3",
      volumeNumber: 3,
      volumeLabel: "第03巻",
      driveFileId: "drive-v3",
      md5Checksum: "md5-v3",
      fileSize: 3000,
    });
    const vol4 = createVolume({
      id: "vol-4",
      volumeNumber: 4,
      volumeLabel: "第04巻",
      driveFileId: "drive-v4",
      md5Checksum: "md5-v4",
      fileSize: 4000,
    });

    const progressMap = new Map<string, ReadingProgressRecord>([
      [
        "vol-1",
        {
          targetKey: "vol:vol-1",
          volumeId: "vol-1",
          currentPageIndex: 10,
          totalPageCount: 180,
          readStatus: "reading",
          spreadPageOffset: 0,
          lastReadAt: 1_730_000_000_000,
          updatedAt: 1_730_000_000_000,
        },
      ],
    ]);

    const dummyEntry = (i: number): ZipPageEntry => ({
      pageIndex: i,
      entryName: `p${i}.jpg`,
      entryNameByteLength: `p${i}.jpg`.length,
      compressionMethod: 0,
      compressedSize: 10,
      uncompressedSize: 10,
      localHeaderOffset: i * 64,
      physicalEnd: (i + 1) * 64,
      crc32: 0,
    });

    let resolveVol2Cache!: (entries: readonly ZipPageEntry[] | null) => void;
    let rejectVol4Cache!: (error: Error) => void;
    const zipIndexCacheGet = vi.fn<ZipIndexCacheRepository["get"]>(
      (cacheKey) => {
        if (cacheKey === "gdrive:drive-v2:2048") {
          return new Promise((resolve) => {
            resolveVol2Cache = resolve;
          });
        }
        if (cacheKey === "gdrive:drive-v3:md5-v3") {
          return Promise.resolve([]);
        }
        if (cacheKey === "gdrive:drive-v4:md5-v4") {
          return new Promise((_, reject) => {
            rejectVol4Cache = reject;
          });
        }
        return Promise.resolve(null);
      },
    );

    const services = createMockServices({
      volumesRepo: createMockVolumesRepository({
        listBySeriesId: vi.fn().mockResolvedValue([vol1, vol2, vol3, vol4]),
      }),
      readingProgressRepo: {
        get: vi.fn().mockResolvedValue(null),
        put: vi.fn().mockResolvedValue(undefined),
        listByVolumeIds: vi.fn().mockResolvedValue(progressMap),
        listRecentLocal: vi.fn().mockResolvedValue([]),
        delete: vi.fn().mockResolvedValue(undefined),
        clearLocal: vi.fn().mockResolvedValue(undefined),
      },
      zipIndexCacheRepo: {
        get: zipIndexCacheGet,
        put: vi.fn().mockResolvedValue(undefined),
        delete: vi.fn().mockResolvedValue(undefined),
        clearAll: vi.fn().mockResolvedValue(0),
      },
    });
    const router = createMockRouter();

    const { unmount } = render(
      <ServiceContext.Provider value={services}>
        <RouterContext.Provider value={router}>
          <SeriesDetailPage seriesId="series-1" />
        </RouterContext.Provider>
      </ServiceContext.Provider>,
    );
    await waitFor(() => expect(volumeListSpy).toHaveBeenCalled());

    // 1. readingProgress.totalPageCount >= 1 は即時採用（zipIndexCacheRepo 非呼出）
    const triggerBtn = document.createElement("button");
    act(() => {
      volumeListSpy.mock.calls
        .at(-1)![0]
        .onOpenVolumeCoverSettings?.("vol-1", triggerBtn);
    });
    expect(zipIndexCacheGet).not.toHaveBeenCalled();
    expect(coverSettingsModalSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({
        isOpen: true,
        knownTotalPages: 180,
        isExplicitRepresentative: true,
      }),
      undefined,
    );
    expect(
      coverSettingsModalSpy.mock.calls.at(-1)![0].fallbackFocusRef?.current,
    ).toBe(triggerBtn);

    // 存在しない巻ID指定時は何もしない / モーダル開表示中は他モーダル起動抑止
    act(() => {
      summarySpy.mock.calls.at(-1)![0].onOpenMetadataSearch?.();
      summarySpy.mock.calls.at(-1)![0].onOpenMetadataEdit?.();
      summarySpy.mock.calls.at(-1)![0].onOpenCollections?.();
      volumeListSpy.mock.calls.at(-1)![0].onOpenVolumeCoverSettings?.("vol-2");
    });
    expect(searchModalSpy.mock.calls.at(-1)![0].isOpen).toBe(false);
    expect(editModalSpy.mock.calls.at(-1)![0].isOpen).toBe(false);
    expect(collectionsModalSpy.mock.calls.at(-1)![0].isOpen).toBe(false);

    // 閉鎖してから未知 volumeId を呼ぶと無視される
    act(() => {
      coverSettingsModalSpy.mock.calls.at(-1)![0].onClose();
    });
    act(() => {
      volumeListSpy.mock.calls
        .at(-1)![0]
        .onOpenVolumeCoverSettings?.("non-existent-vol");
    });
    expect(coverSettingsModalSpy.mock.calls.at(-1)![0].isOpen).toBe(false);

    // 2. md5Checksum === null の巻は fileSize キーで zipIndexCacheRepo を非同期解決
    act(() => {
      volumeListSpy.mock.calls.at(-1)![0].onOpenVolumeCoverSettings?.("vol-2");
    });
    expect(zipIndexCacheGet).toHaveBeenCalledWith("gdrive:drive-v2:2048");
    expect(
      coverSettingsModalSpy.mock.calls.at(-1)![0].knownTotalPages,
    ).toBeNull();
    await act(async () => {
      resolveVol2Cache([dummyEntry(0), dummyEntry(1), dummyEntry(2)]);
      await Promise.resolve();
    });
    expect(coverSettingsModalSpy.mock.calls.at(-1)![0].knownTotalPages).toBe(3);

    // 3. キャッシュが空配列の場合は null 維持
    act(() => {
      coverSettingsModalSpy.mock.calls.at(-1)![0].onClose();
    });
    await act(async () => {
      volumeListSpy.mock.calls.at(-1)![0].onOpenVolumeCoverSettings?.("vol-3");
      await Promise.resolve();
    });
    expect(zipIndexCacheGet).toHaveBeenCalledWith("gdrive:drive-v3:md5-v3");
    expect(
      coverSettingsModalSpy.mock.calls.at(-1)![0].knownTotalPages,
    ).toBeNull();

    // 4. zipIndexCacheRepo が reject しても診断ログ記録のみで安全に継続
    act(() => {
      coverSettingsModalSpy.mock.calls.at(-1)![0].onClose();
    });
    act(() => {
      volumeListSpy.mock.calls.at(-1)![0].onOpenVolumeCoverSettings?.("vol-4");
    });
    await act(async () => {
      rejectVol4Cache(new Error("idb read error"));
      await Promise.resolve();
    });
    expect(
      diagnosticLogger.getEntries().some((e) => e.scope === "series-detail"),
    ).toBe(true);

    // 5. 解決前に閉鎖・アンマウントされた場合は世代ガードで破棄される
    act(() => {
      coverSettingsModalSpy.mock.calls.at(-1)![0].onClose();
    });
    act(() => {
      volumeListSpy.mock.calls.at(-1)![0].onOpenVolumeCoverSettings?.("vol-2");
    });
    act(() => {
      coverSettingsModalSpy.mock.calls.at(-1)![0].onClose();
    });
    await act(async () => {
      resolveVol2Cache([dummyEntry(0)]);
      await Promise.resolve();
    });
    expect(coverSettingsModalSpy.mock.calls.at(-1)![0].isOpen).toBe(false);

    // エラー解決前にアンマウントしても安全
    act(() => {
      volumeListSpy.mock.calls.at(-1)![0].onOpenVolumeCoverSettings?.("vol-4");
    });
    unmount();
    await act(async () => {
      rejectVol4Cache(new Error("unmounted idb error"));
      await Promise.resolve();
    });
  });

  it("表紙設定保存・全巻一括適用・代表表紙設定/解除・優先度1/2戻る制御・エラー耐性・一括再抽出を正しく実行する (AC-SD-16, AC-SD-17, AC-SD-18, AC-SD-19)", async () => {
    const vol1 = createVolume({
      id: "vol-1",
      coverStatus: "ready",
      coverCropMode: "auto",
      coverPageIndex: 0,
      coverBlob: new Blob(["old1"]),
      coverUpdatedAt: 1000,
    });
    const vol2 = createVolume({
      id: "vol-2",
      volumeNumber: 2,
      volumeLabel: "第02巻",
      coverStatus: "ready",
      coverCropMode: "auto",
      coverPageIndex: 0,
      coverBlob: new Blob(["old2"]),
      coverUpdatedAt: 1000,
    });
    const series = createSeries({ representativeVolumeId: "vol-1" });

    let resolveUpdateCover!: (volumes: readonly VolumeRecord[]) => void;
    const updateCoverSettings =
      vi.fn<VolumesRepository["updateCoverSettings"]>();
    const setRepresentativeVolumeId =
      vi.fn<SeriesRepository["setRepresentativeVolumeId"]>();
    const coverScheduler = createMockCoverExtractionScheduler();

    const services = createMockServices({
      seriesRepo: createMockSeriesRepository({
        getById: vi.fn().mockResolvedValue(series),
        setRepresentativeVolumeId,
      }),
      volumesRepo: createMockVolumesRepository({
        listBySeriesId: vi.fn().mockResolvedValue([vol1, vol2]),
        updateCoverSettings,
      }),
      coverExtractionScheduler: coverScheduler,
    });
    const router = createMockRouter();
    const onRegisterModalBack = vi.fn();

    const { unmount } = render(
      <ServiceContext.Provider value={services}>
        <RouterContext.Provider value={router}>
          <SeriesDetailPage
            seriesId="series-1"
            onRegisterModalBack={onRegisterModalBack}
          />
        </RouterContext.Provider>
      </ServiceContext.Provider>,
    );
    await waitFor(() => expect(volumeListSpy).toHaveBeenCalled());

    // 1. モーダル表示中の優先度 2 戻る制御（onRegisterModalBack）で閉鎖できる
    act(() => {
      volumeListSpy.mock.calls.at(-1)![0].onOpenVolumeCoverSettings?.("vol-2");
    });
    expect(screen.getByTestId("series-detail-main-content")).toHaveAttribute(
      "inert",
    );
    const closeByBack = onRegisterModalBack.mock.calls.at(-1)![0] as () => void;
    expect(typeof closeByBack).toBe("function");
    act(() => {
      closeByBack();
    });
    expect(coverSettingsModalSpy.mock.calls.at(-1)![0].isOpen).toBe(false);

    // 2. 変更なし（ready 巻で設定・代表とも未変更）の保存は DB を呼ばず即閉鎖
    act(() => {
      volumeListSpy.mock.calls.at(-1)![0].onOpenVolumeCoverSettings?.("vol-2");
    });
    await act(async () => {
      await coverSettingsModalSpy.mock.calls.at(-1)![0].onSubmit({
        coverCropMode: "auto",
        coverPageIndex: 0,
        applyToSeries: false,
        setAsRepresentative: false,
      });
    });
    expect(updateCoverSettings).not.toHaveBeenCalled();
    expect(setRepresentativeVolumeId).not.toHaveBeenCalled();
    expect(coverSettingsModalSpy.mock.calls.at(-1)![0].isOpen).toBe(false);

    // 3. クロップ/ページ変更＋代表表紙ON保存（保存中は優先度1ブロック＆閉鎖・トグル・多重送信抑止）
    updateCoverSettings.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveUpdateCover = resolve;
        }),
    );
    const updatedVol2: VolumeRecord = {
      ...vol2,
      coverCropMode: "right-half",
      coverPageIndex: 2,
      coverStatus: "pending",
      coverBlob: null,
      coverUpdatedAt: null,
      updatedAt: 2000,
    };
    const updatedSeriesRep2: SeriesRecord = {
      ...series,
      representativeVolumeId: "vol-2",
      updatedAt: 2000,
    };
    setRepresentativeVolumeId.mockResolvedValueOnce(updatedSeriesRep2);

    act(() => {
      volumeListSpy.mock.calls.at(-1)![0].onOpenVolumeCoverSettings?.("vol-2");
    });
    let savePromise!: Promise<void>;
    act(() => {
      savePromise = Promise.resolve(
        coverSettingsModalSpy.mock.calls.at(-1)![0].onSubmit({
          coverCropMode: "right-half",
          coverPageIndex: 2,
          applyToSeries: false,
          setAsRepresentative: true,
        }),
      );
    });
    expect(router.setBackBlocked).toHaveBeenLastCalledWith(true);
    expect(headerSpy.mock.calls.at(-1)![0].isBackBlocked).toBe(true);

    // 保存中は閉鎖・トグル・二重送信・onRegisterModalBack をすべて抑止
    act(() => {
      coverSettingsModalSpy.mock.calls.at(-1)![0].onClose();
      volumeListSpy.mock.calls.at(-1)![0].onToggleCoverEditMode?.();
      void coverSettingsModalSpy.mock.calls.at(-1)![0].onSubmit({
        coverCropMode: "full",
        coverPageIndex: 0,
        applyToSeries: false,
        setAsRepresentative: false,
      });
      (onRegisterModalBack.mock.calls.at(-1)![0] as () => void)();
    });
    expect(coverSettingsModalSpy.mock.calls.at(-1)![0].isOpen).toBe(true);
    expect(updateCoverSettings).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveUpdateCover([updatedVol2]);
      await savePromise;
    });
    expect(updateCoverSettings).toHaveBeenCalledWith({
      volumeId: "vol-2",
      coverCropMode: "right-half",
      coverPageIndex: 2,
      applyToSeries: false,
      enabledRootIds: new Set(["root-1"]),
    });
    expect(coverScheduler.notifyVolumesPending).toHaveBeenCalledWith([
      updatedVol2,
    ]);
    expect(setRepresentativeVolumeId).toHaveBeenCalledWith("series-1", "vol-2");
    expect(summarySpy.mock.calls.at(-1)![0].representativeVolume.id).toBe(
      "vol-2",
    );
    expect(volumeListSpy.mock.calls.at(-1)![0].representativeVolumeId).toBe(
      "vol-2",
    );
    expect(coverSettingsModalSpy.mock.calls.at(-1)![0].isOpen).toBe(false);
    expect(router.setBackBlocked).toHaveBeenLastCalledWith(false);

    // 4. 全巻一括適用＋固定代表表紙解除（OFF -> null で先頭巻 vol-1 に戻る）
    const updatedVol1All: VolumeRecord = {
      ...vol1,
      coverCropMode: "full",
      coverPageIndex: 1,
      coverStatus: "pending",
      coverBlob: null,
      coverUpdatedAt: null,
      updatedAt: 3000,
    };
    const updatedVol2All: VolumeRecord = {
      ...updatedVol2,
      coverCropMode: "full",
      coverPageIndex: 1,
      coverStatus: "pending",
      coverBlob: null,
      coverUpdatedAt: null,
      updatedAt: 3000,
    };
    updateCoverSettings.mockResolvedValueOnce([updatedVol1All, updatedVol2All]);
    setRepresentativeVolumeId.mockResolvedValueOnce({
      ...updatedSeriesRep2,
      representativeVolumeId: null,
      updatedAt: 3000,
    });
    act(() => {
      volumeListSpy.mock.calls.at(-1)![0].onOpenVolumeCoverSettings?.("vol-2");
    });
    await act(async () => {
      await coverSettingsModalSpy.mock.calls.at(-1)![0].onSubmit({
        coverCropMode: "full",
        coverPageIndex: 1,
        applyToSeries: true,
        setAsRepresentative: false,
      });
    });
    expect(setRepresentativeVolumeId).toHaveBeenLastCalledWith(
      "series-1",
      null,
    );
    expect(summarySpy.mock.calls.at(-1)![0].representativeVolume.id).toBe(
      "vol-1",
    );

    // 5. DB 失敗時はモーダルを開いたまま errorMessage を表示し、onClearError でクリアできる
    updateCoverSettings.mockRejectedValueOnce(new Error("db write failed"));
    act(() => {
      volumeListSpy.mock.calls.at(-1)![0].onOpenVolumeCoverSettings?.("vol-1");
    });
    await act(async () => {
      await coverSettingsModalSpy.mock.calls.at(-1)![0].onSubmit({
        coverCropMode: "left-half",
        coverPageIndex: 0,
        applyToSeries: false,
        setAsRepresentative: false,
      });
    });
    expect(coverSettingsModalSpy.mock.calls.at(-1)![0].isOpen).toBe(true);
    expect(coverSettingsModalSpy.mock.calls.at(-1)![0].errorMessage).toContain(
      "表紙設定の保存に失敗しました",
    );
    act(() => {
      coverSettingsModalSpy.mock.calls.at(-1)![0].onClearError?.();
    });
    expect(coverSettingsModalSpy.mock.calls.at(-1)![0].errorMessage).toBeNull();

    // 6. 空配列 / null 返却時も安全に閉鎖できる
    updateCoverSettings.mockResolvedValueOnce([]);
    setRepresentativeVolumeId.mockResolvedValueOnce(null);
    await act(async () => {
      await coverSettingsModalSpy.mock.calls.at(-1)![0].onSubmit({
        coverCropMode: "left-half",
        coverPageIndex: 0,
        applyToSeries: false,
        setAsRepresentative: true,
      });
    });
    expect(coverSettingsModalSpy.mock.calls.at(-1)![0].isOpen).toBe(false);

    // 7. 作品単位一括再抽出（正常＋失敗安全ハンドリング）
    act(() => {
      volumeListSpy.mock.calls.at(-1)![0].onReextractAllCovers?.();
    });
    expect(coverScheduler.reextractSeriesCovers).toHaveBeenCalledWith(
      "series-1",
    );

    vi.mocked(coverScheduler.reextractSeriesCovers).mockRejectedValueOnce(
      new Error("reextract failed"),
    );
    await act(async () => {
      volumeListSpy.mock.calls.at(-1)![0].onReextractAllCovers?.();
      await Promise.resolve();
    });
    expect(
      diagnosticLogger
        .getEntries()
        .some((e) =>
          e.message.includes("作品の表紙一括再抽出の開始に失敗しました"),
        ),
    ).toBe(true);

    // 8. 保存中にアンマウントしても安全
    let resolveUnmountCover!: (volumes: readonly VolumeRecord[]) => void;
    updateCoverSettings.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveUnmountCover = resolve;
        }),
    );
    act(() => {
      volumeListSpy.mock.calls.at(-1)![0].onOpenVolumeCoverSettings?.("vol-1");
    });
    act(() => {
      void coverSettingsModalSpy.mock.calls.at(-1)![0].onSubmit({
        coverCropMode: "right-half",
        coverPageIndex: 0,
        applyToSeries: false,
        setAsRepresentative: false,
      });
    });
    unmount();
    await act(async () => {
      resolveUnmountCover([updatedVol1All]);
      await Promise.resolve();
    });
  });

  it("表紙設定保存の代表表紙更新中およびエラー発生時のアンマウントを安全に処理する (AC-SD-17, AC-SD-19)", async () => {
    const vol1 = createVolume({ id: "vol-1", coverStatus: "ready" });
    const series = createSeries({ representativeVolumeId: null });

    let resolveRep!: (s: SeriesRecord | null) => void;
    let rejectRep!: (e: Error) => void;
    const setRepresentativeVolumeId = vi
      .fn<SeriesRepository["setRepresentativeVolumeId"]>()
      .mockImplementationOnce(
        () =>
          new Promise((res) => {
            resolveRep = res;
          }),
      )
      .mockImplementationOnce(
        () =>
          new Promise((_, rej) => {
            rejectRep = rej;
          }),
      );

    const services = createMockServices({
      seriesRepo: createMockSeriesRepository({
        getById: vi.fn().mockResolvedValue(series),
        setRepresentativeVolumeId,
      }),
      volumesRepo: createMockVolumesRepository({
        listBySeriesId: vi.fn().mockResolvedValue([vol1]),
      }),
    });
    const router = createMockRouter();

    const { unmount: unmount1 } = render(
      <ServiceContext.Provider value={services}>
        <RouterContext.Provider value={router}>
          <SeriesDetailPage seriesId="series-1" />
        </RouterContext.Provider>
      </ServiceContext.Provider>,
    );
    await waitFor(() => expect(volumeListSpy).toHaveBeenCalled());
    act(() => {
      volumeListSpy.mock.calls.at(-1)![0].onOpenVolumeCoverSettings?.("vol-1");
    });
    act(() => {
      void coverSettingsModalSpy.mock.calls.at(-1)![0].onSubmit({
        coverCropMode: "auto",
        coverPageIndex: 0,
        applyToSeries: false,
        setAsRepresentative: true,
      });
    });
    unmount1();
    await act(async () => {
      resolveRep({ ...series, representativeVolumeId: "vol-1" });
      await Promise.resolve();
    });

    volumeListSpy.mockClear();
    coverSettingsModalSpy.mockClear();
    const { unmount: unmount2 } = render(
      <ServiceContext.Provider value={services}>
        <RouterContext.Provider value={router}>
          <SeriesDetailPage seriesId="series-1" />
        </RouterContext.Provider>
      </ServiceContext.Provider>,
    );
    await waitFor(() => expect(volumeListSpy).toHaveBeenCalled());
    act(() => {
      volumeListSpy.mock.calls.at(-1)![0].onOpenVolumeCoverSettings?.("vol-1");
    });
    act(() => {
      void coverSettingsModalSpy.mock.calls.at(-1)![0].onSubmit({
        coverCropMode: "auto",
        coverPageIndex: 0,
        applyToSeries: false,
        setAsRepresentative: true,
      });
    });
    unmount2();
    await act(async () => {
      rejectRep(new Error("unmounted rep error"));
      await Promise.resolve();
    });
  });

  it("initialSnapshotのcoverSettingsModalStateでvolumeId省略・不一致およびenabledRootIds未解決時の保存を安全に処理する (AC-SD-06, AC-SD-17)", async () => {
    const vol1 = createVolume({ id: "vol-1", coverStatus: "pending" });
    const series = createSeries({ representativeVolumeId: "vol-1" });
    const updateCoverSettings = vi
      .fn<VolumesRepository["updateCoverSettings"]>()
      .mockResolvedValue([vol1]);
    const services = createMockServices({
      volumesRepo: createMockVolumesRepository({ updateCoverSettings }),
    });
    const router = createMockRouter();

    const snapshotViewModel = {
      series,
      representativeVolume: vol1,
      volumeCount: 1,
      completedCount: 0,
      quickLaunch: {
        volume: vol1,
        kind: "start" as const,
        bookshelfLabel: "第01巻から読む",
        seriesDetailLabel: "第01巻から読む",
      },
      volumes: [
        {
          volume: vol1,
          isOmnibus: false,
          fileSizeLabel: "40.0 MB",
          readStatus: "unread" as const,
          progress: null,
          progressPercent: null,
        },
      ],
    };

    // volumeId 省略時は representativeVolume.id にフォールバックし、enabledRootIds 未解決で保存できる
    const { unmount } = render(
      <ServiceContext.Provider value={services}>
        <RouterContext.Provider value={router}>
          <SeriesDetailPage
            seriesId="series-1"
            initialSnapshot={{
              kind: "ready",
              viewModel: snapshotViewModel,
              coverSettingsModalState: {
                isOpen: true,
              },
            }}
          />
        </RouterContext.Provider>
      </ServiceContext.Provider>,
    );
    expect(coverSettingsModalSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({
        isOpen: true,
        volumeItem: expect.objectContaining({
          volume: expect.objectContaining({ id: "vol-1" }),
        }),
      }),
      undefined,
    );
    await act(async () => {
      await coverSettingsModalSpy.mock.calls.at(-1)![0].onSubmit({
        coverCropMode: "auto",
        coverPageIndex: 0,
        applyToSeries: false,
        setAsRepresentative: true,
      });
    });
    expect(updateCoverSettings).toHaveBeenCalledWith({
      volumeId: "vol-1",
      coverCropMode: "auto",
      coverPageIndex: 0,
      applyToSeries: false,
    });
    unmount();

    // 不一致 volumeId の snapshot はモーダル非表示として安全に扱う
    coverSettingsModalSpy.mockClear();
    render(
      <ServiceContext.Provider value={services}>
        <RouterContext.Provider value={router}>
          <SeriesDetailPage
            seriesId="series-1"
            initialSnapshot={{
              kind: "ready",
              viewModel: snapshotViewModel,
              coverSettingsModalState: {
                isOpen: true,
                volumeId: "missing-vol",
              },
            }}
          />
        </RouterContext.Provider>
      </ServiceContext.Provider>,
    );
    expect(coverSettingsModalSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({
        isOpen: false,
        volumeItem: null,
      }),
      undefined,
    );
  });

  it("シークレット表示OFF時はシークレット専属シリーズへ直アクセスされるとEmptyStateを表示し、通常シリーズではシークレット専用手動棚を除外すること (AC-SD-20)", async () => {
    const normalRoot = createRoot({ folderId: "root-normal", isSecret: 0 });
    const secretRoot = createRoot({ folderId: "root-secret", isSecret: 1 });
    const secretSeries = createSeries({ id: "series-secret", title: "秘密作" });
    const secretVol = createVolume({
      id: "vol-secret-1",
      seriesId: "series-secret",
      rootFolderId: "root-secret",
    });

    // 1. OFF 時にシークレット専属シリーズへ直アクセス -> SeriesDetailEmptyState
    const servicesSecret = createMockServices({
      driveSyncRootsRepo: {
        listActive: vi.fn().mockResolvedValue([normalRoot, secretRoot]),
        countEnabled: vi.fn().mockResolvedValue(2),
        upsertRoot: vi.fn(),
        updateWingSettings: vi.fn(),
        setEnabled: vi.fn(),
        setMetadataFetchEnabled: vi.fn(),
        setSecret: vi.fn(),
        removeRoot: vi.fn(),
      },
      seriesRepo: createMockSeriesRepository({
        getById: vi.fn().mockResolvedValue(secretSeries),
        listActive: vi.fn().mockResolvedValue([secretSeries]),
      }),
      volumesRepo: createMockVolumesRepository({
        listBySeriesId: vi.fn().mockResolvedValue([secretVol]),
      }),
    });
    const router = createMockRouter();

    const { unmount } = render(
      <ServiceContext.Provider value={servicesSecret}>
        <RouterContext.Provider value={router}>
          <SeriesDetailPage seriesId="series-secret" />
        </RouterContext.Provider>
      </ServiceContext.Provider>,
    );

    await waitFor(() => expect(emptyStateSpy).toHaveBeenCalled());
    expect(summarySpy).not.toHaveBeenCalled();
    unmount();

    // 2. OFF 時に通常シリーズを開いた場合、シークレット専用手動棚は SeriesCollectionsModal から除外される
    const normalSeries = createSeries({ id: "series-normal", title: "通常作" });
    const normalVol = createVolume({
      id: "vol-normal-1",
      seriesId: "series-normal",
      rootFolderId: "root-normal",
    });
    const normalManualCol: CollectionRecord = {
      id: "col-normal",
      name: "通常棚",
      kind: "manual",
      smartFilterJson: null,
      sortOrder: 0,
      createdAt: 1,
      updatedAt: 1,
      deletedAt: null,
    };
    const secretManualCol: CollectionRecord = {
      id: "col-secret-only",
      name: "秘密専用手動棚",
      kind: "manual",
      smartFilterJson: null,
      sortOrder: 1,
      createdAt: 2,
      updatedAt: 2,
      deletedAt: null,
    };

    const servicesNormal = createMockServices({
      driveSyncRootsRepo: {
        listActive: vi.fn().mockResolvedValue([normalRoot, secretRoot]),
        countEnabled: vi.fn().mockResolvedValue(2),
        upsertRoot: vi.fn(),
        updateWingSettings: vi.fn(),
        setEnabled: vi.fn(),
        setMetadataFetchEnabled: vi.fn(),
        setSecret: vi.fn(),
        removeRoot: vi.fn(),
      },
      seriesRepo: createMockSeriesRepository({
        getById: vi.fn().mockResolvedValue(normalSeries),
        listActive: vi.fn().mockResolvedValue([normalSeries]),
      }),
      volumesRepo: createMockVolumesRepository({
        listBySeriesId: vi.fn().mockResolvedValue([normalVol]),
        listVisibleByEnabledRoots: vi
          .fn()
          .mockImplementation(async (rootIds: ReadonlySet<string>) =>
            [normalVol, secretVol].filter((volume) =>
              rootIds.has(volume.rootFolderId),
            ),
          ),
      }),
      collectionsRepo: createMockCollectionsRepository({
        listActiveCollections: vi
          .fn()
          .mockResolvedValue([normalManualCol, secretManualCol]),
        listActiveMemberships: vi.fn().mockResolvedValue([
          {
            id: "col-normal:series-normal",
            collectionId: "col-normal",
            seriesId: "series-normal",
            addedAt: 1,
            updatedAt: 1,
            deletedAt: null,
          },
          {
            id: "col-secret-only:series-secret",
            collectionId: "col-secret-only",
            seriesId: "series-secret",
            addedAt: 2,
            updatedAt: 2,
            deletedAt: null,
          },
        ]),
        listCollectionIdsBySeriesId: vi.fn().mockResolvedValue(["col-normal"]),
      }),
    });

    const { unmount: unmountNormal } = render(
      <ServiceContext.Provider value={servicesNormal}>
        <RouterContext.Provider value={router}>
          <SeriesDetailPage seriesId="series-normal" />
        </RouterContext.Provider>
      </ServiceContext.Provider>,
    );

    await waitFor(() => expect(summarySpy).toHaveBeenCalled());
    expect(
      collectionsModalSpy.mock.calls
        .at(-1)![0]
        .manualCollections.map((c) => c.id),
    ).toEqual(["col-normal"]);
    unmountNormal();
  });

  it("シークレット専属シリーズ閲覧中にisSecretVisibleがtrue→falseへ切り替わった場合、モーダルと検索を閉じてL0エントランスへreplace退避すること (AC-SD-20)", async () => {
    useSecretModeStore.getState().setSecretVisible(true);
    useBookshelfUiStateStore.getState().enterWing("root-secret");

    const secretRoot = createRoot({ folderId: "root-secret", isSecret: 1 });
    const secretSeries = createSeries({ id: "series-secret", title: "秘密作" });
    const secretVol = createVolume({
      id: "vol-secret-1",
      seriesId: "series-secret",
      rootFolderId: "root-secret",
    });

    const services = createMockServices({
      driveSyncRootsRepo: {
        listActive: vi.fn().mockResolvedValue([secretRoot]),
        countEnabled: vi.fn().mockResolvedValue(1),
        upsertRoot: vi.fn(),
        updateWingSettings: vi.fn(),
        setEnabled: vi.fn(),
        setMetadataFetchEnabled: vi.fn(),
        setSecret: vi.fn(),
        removeRoot: vi.fn(),
      },
      seriesRepo: createMockSeriesRepository({
        getById: vi.fn().mockResolvedValue(secretSeries),
        listActive: vi.fn().mockResolvedValue([secretSeries]),
      }),
      volumesRepo: createMockVolumesRepository({
        listBySeriesId: vi.fn().mockResolvedValue([secretVol]),
      }),
    });
    const router = createMockRouter();

    const { unmount } = render(
      <ServiceContext.Provider value={services}>
        <RouterContext.Provider value={router}>
          <SeriesDetailPage seriesId="series-secret" />
        </RouterContext.Provider>
      </ServiceContext.Provider>,
    );

    await waitFor(() => expect(summarySpy).toHaveBeenCalled());

    // モーダルを開き検索実行中の状態で自動 OFF
    act(() => {
      summarySpy.mock.calls.at(-1)![0].onOpenMetadataSearch?.();
    });
    expect(searchModalSpy.mock.calls.at(-1)![0].isOpen).toBe(true);
    act(() => {
      searchModalSpy.mock.calls.at(-1)![0].onSearch();
    });

    headerSpy.mockClear();
    summarySpy.mockClear();
    volumeListSpy.mockClear();
    searchModalSpy.mockClear();

    act(() => {
      useSecretModeStore.getState().hideSecretMode();
    });

    // 同期レンダー時点で空マスクが返り、作品名・書影・モーダルが1フレームも描画されない
    expect(screen.getByTestId("series-detail-page")).toBeInTheDocument();
    expect(headerSpy).not.toHaveBeenCalled();
    expect(summarySpy).not.toHaveBeenCalled();
    expect(volumeListSpy).not.toHaveBeenCalled();
    expect(searchModalSpy).not.toHaveBeenCalled();
    expect(router.replace).toHaveBeenCalledWith("/");
    expect(useBookshelfUiStateStore.getState().viewMode).toEqual({
      kind: "entrance",
    });
    unmount();
  });

  it("無効化シークレット館（enabled=0, isSecret=1）に属する手動コレクションもOFF時にSeriesCollectionsModalから隔離されること (AC-SD-19)", async () => {
    const normalRoot = createRoot({
      folderId: "root-normal",
      enabled: 1,
      isSecret: 0,
    });
    const disabledSecretRoot = createRoot({
      folderId: "root-secret-disabled",
      enabled: 0,
      isSecret: 1,
    });
    const normalSeries = createSeries({ id: "series-normal", title: "通常作" });
    const normalVol = createVolume({
      id: "vol-normal-1",
      seriesId: "series-normal",
      rootFolderId: "root-normal",
    });
    const disabledSecretVol = createVolume({
      id: "vol-secret-disabled-1",
      seriesId: "series-secret-disabled",
      rootFolderId: "root-secret-disabled",
    });
    const normalManualCol: CollectionRecord = {
      id: "col-normal",
      name: "通常手動棚",
      kind: "manual",
      smartFilterJson: null,
      sortOrder: 0,
      createdAt: 1,
      updatedAt: 1,
      deletedAt: null,
    };
    const disabledSecretManualCol: CollectionRecord = {
      id: "col-secret-disabled",
      name: "無効化秘密手動棚",
      kind: "manual",
      smartFilterJson: null,
      sortOrder: 1,
      createdAt: 2,
      updatedAt: 2,
      deletedAt: null,
    };

    const services = createMockServices({
      driveSyncRootsRepo: {
        listActive: vi.fn().mockResolvedValue([normalRoot, disabledSecretRoot]),
        countEnabled: vi.fn().mockResolvedValue(1),
        upsertRoot: vi.fn(),
        updateWingSettings: vi.fn(),
        setEnabled: vi.fn(),
        setMetadataFetchEnabled: vi.fn(),
        setSecret: vi.fn(),
        removeRoot: vi.fn(),
      },
      seriesRepo: createMockSeriesRepository({
        getById: vi.fn().mockResolvedValue(normalSeries),
        listActive: vi.fn().mockResolvedValue([normalSeries]),
      }),
      volumesRepo: createMockVolumesRepository({
        listBySeriesId: vi.fn().mockResolvedValue([normalVol]),
        listVisibleByEnabledRoots: vi
          .fn()
          .mockImplementation(async (rootIds: ReadonlySet<string>) =>
            [normalVol, disabledSecretVol].filter((volume) =>
              rootIds.has(volume.rootFolderId),
            ),
          ),
      }),
      collectionsRepo: createMockCollectionsRepository({
        listActiveCollections: vi
          .fn()
          .mockResolvedValue([normalManualCol, disabledSecretManualCol]),
        listActiveMemberships: vi.fn().mockResolvedValue([
          {
            id: "col-normal:series-normal",
            collectionId: "col-normal",
            seriesId: "series-normal",
            addedAt: 1,
            updatedAt: 1,
            deletedAt: null,
          },
          {
            id: "col-secret-disabled:series-secret-disabled",
            collectionId: "col-secret-disabled",
            seriesId: "series-secret-disabled",
            addedAt: 2,
            updatedAt: 2,
            deletedAt: null,
          },
        ]),
        listCollectionIdsBySeriesId: vi.fn().mockResolvedValue(["col-normal"]),
      }),
    });
    const router = createMockRouter();

    const { unmount } = render(
      <ServiceContext.Provider value={services}>
        <RouterContext.Provider value={router}>
          <SeriesDetailPage seriesId="series-normal" />
        </RouterContext.Provider>
      </ServiceContext.Provider>,
    );

    await waitFor(() => expect(summarySpy).toHaveBeenCalled());
    expect(
      collectionsModalSpy.mock.calls
        .at(-1)![0]
        .manualCollections.map((c) => c.id),
    ).toEqual(["col-normal"]);
    unmount();
  });

  it("シークレット専属シリーズの初期読込await中にOFFへ切り替わった場合、空画面へ残らず即座にL0エントランスへreplace退避すること (AC-SD-20)", async () => {
    useSecretModeStore.getState().setSecretVisible(true);
    useBookshelfUiStateStore.getState().enterWing("root-secret");

    const secretRoot = createRoot({ folderId: "root-secret", isSecret: 1 });
    const secretSeries = createSeries({ id: "series-secret", title: "秘密作" });
    const secretVol = createVolume({
      id: "vol-secret-1",
      seriesId: "series-secret",
      rootFolderId: "root-secret",
    });

    let resolveRoots: ((roots: readonly DriveSyncRootRecord[]) => void) | null =
      null;
    const listActiveRootsMock = vi.fn(
      () =>
        new Promise<readonly DriveSyncRootRecord[]>((resolve) => {
          resolveRoots = resolve;
        }),
    );

    const services = createMockServices({
      driveSyncRootsRepo: {
        listActive: listActiveRootsMock,
        countEnabled: vi.fn().mockResolvedValue(1),
        upsertRoot: vi.fn(),
        updateWingSettings: vi.fn(),
        setEnabled: vi.fn(),
        setMetadataFetchEnabled: vi.fn(),
        setSecret: vi.fn(),
        removeRoot: vi.fn(),
      },
      seriesRepo: createMockSeriesRepository({
        getById: vi.fn().mockResolvedValue(secretSeries),
        listActive: vi.fn().mockResolvedValue([secretSeries]),
      }),
      volumesRepo: createMockVolumesRepository({
        listBySeriesId: vi.fn().mockResolvedValue([secretVol]),
      }),
    });
    const router = createMockRouter();

    const { unmount } = render(
      <ServiceContext.Provider value={services}>
        <RouterContext.Provider value={router}>
          <SeriesDetailPage seriesId="series-secret" />
        </RouterContext.Provider>
      </ServiceContext.Provider>,
    );

    // 初期読込 Promise 解決前に OFF へ切替
    act(() => {
      useSecretModeStore.getState().hideSecretMode();
    });

    // 先行 await 解決（2回目のロード Effect 用にも解決済み値を返す）
    listActiveRootsMock.mockResolvedValue([secretRoot]);
    await act(async () => {
      resolveRoots?.([secretRoot]);
      await Promise.resolve();
      await Promise.resolve();
    });

    await waitFor(() => expect(router.replace).toHaveBeenCalledWith("/"));
    expect(useBookshelfUiStateStore.getState().viewMode).toEqual({
      kind: "entrance",
    });
    expect(summarySpy).not.toHaveBeenCalled();
    unmount();
  });

  it("混在シリーズのON→OFF遷移時にコレクション/表紙設定モーダルを即座に閉鎖し、再読込未解決中でもシークレット巻を同期除外すること (AC-SD-19, AC-SD-20)", async () => {
    useSecretModeStore.getState().setSecretVisible(true);

    const normalRoot = createRoot({
      folderId: "root-normal",
      enabled: 1,
      isSecret: 0,
    });
    const secretRoot = createRoot({
      folderId: "root-secret",
      enabled: 1,
      isSecret: 1,
    });
    const mixedSeries = createSeries({ id: "series-mixed", title: "混在作" });
    const normalVol = createVolume({
      id: "vol-normal-1",
      seriesId: "series-mixed",
      rootFolderId: "root-normal",
      volumeNumber: 1,
    });
    const secretVol = createVolume({
      id: "vol-secret-2",
      seriesId: "series-mixed",
      rootFolderId: "root-secret",
      volumeNumber: 2,
    });

    const listActiveRootsMock = vi
      .fn<() => Promise<readonly DriveSyncRootRecord[]>>()
      .mockResolvedValue([normalRoot, secretRoot]);

    const services = createMockServices({
      driveSyncRootsRepo: {
        listActive: listActiveRootsMock,
        countEnabled: vi.fn().mockResolvedValue(2),
        upsertRoot: vi.fn(),
        updateWingSettings: vi.fn(),
        setEnabled: vi.fn(),
        setMetadataFetchEnabled: vi.fn(),
        setSecret: vi.fn(),
        removeRoot: vi.fn(),
      },
      seriesRepo: createMockSeriesRepository({
        getById: vi.fn().mockResolvedValue(mixedSeries),
        listActive: vi.fn().mockResolvedValue([mixedSeries]),
      }),
      volumesRepo: createMockVolumesRepository({
        listBySeriesId: vi.fn().mockResolvedValue([normalVol, secretVol]),
        listVisibleByEnabledRoots: vi
          .fn()
          .mockImplementation(async (rootIds: ReadonlySet<string>) =>
            [normalVol, secretVol].filter((volume) =>
              rootIds.has(volume.rootFolderId),
            ),
          ),
      }),
      readingProgressRepo: {
        get: vi.fn().mockResolvedValue(null),
        put: vi.fn().mockResolvedValue(undefined),
        delete: vi.fn().mockResolvedValue(undefined),
        listByVolumeIds: vi.fn().mockResolvedValue(
          new Map([
            [
              "vol-normal-1",
              {
                targetKey: "vol:vol-normal-1",
                volumeId: "vol-normal-1",
                currentPageIndex: 3,
                totalPageCount: 20,
                readStatus: "reading" as const,
                spreadPageOffset: 0 as const,
                lastReadAt: 100,
                updatedAt: 100,
              },
            ],
          ]),
        ),
        listRecentLocal: vi.fn().mockResolvedValue([]),
        clearLocal: vi.fn().mockResolvedValue(undefined),
      },
    });
    const router = createMockRouter();

    const { unmount } = render(
      <ServiceContext.Provider value={services}>
        <RouterContext.Provider value={router}>
          <SeriesDetailPage seriesId="series-mixed" />
        </RouterContext.Provider>
      </ServiceContext.Provider>,
    );

    await waitFor(() =>
      expect(volumeListSpy.mock.calls.at(-1)?.[0].volumes).toHaveLength(2),
    );

    // 1. コレクションモーダルを開いた状態で次回読込を pending にして OFF 切替
    act(() => {
      summarySpy.mock.calls.at(-1)![0].onOpenCollections?.();
    });
    expect(collectionsModalSpy.mock.calls.at(-1)![0].isOpen).toBe(true);

    let resolveReload:
      ((roots: readonly DriveSyncRootRecord[]) => void) | null = null;
    listActiveRootsMock.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveReload = resolve;
        }),
    );

    act(() => {
      useSecretModeStore.getState().hideSecretMode();
    });

    // 同期レンダー＆OFF effect 時点でシークレット巻が除外されモーダルも閉鎖される
    expect(
      volumeListSpy.mock.calls.at(-1)![0].volumes.map((item) => item.volume.id),
    ).toEqual(["vol-normal-1"]);
    expect(collectionsModalSpy.mock.calls.at(-1)![0].isOpen).toBe(false);
    expect(router.replace).not.toHaveBeenCalled();

    // 2. 再 ON -> 表紙設定モーダルを開いた状態で OFF -> 再 ON しても旧モーダルが復活しない
    await act(async () => {
      resolveReload?.([normalRoot, secretRoot]);
      await Promise.resolve();
      await Promise.resolve();
    });

    await act(async () => {
      useSecretModeStore.getState().setSecretVisible(true);
      await Promise.resolve();
      await Promise.resolve();
    });
    await waitFor(() =>
      expect(volumeListSpy.mock.calls.at(-1)?.[0].volumes).toHaveLength(2),
    );

    act(() => {
      volumeListSpy.mock.calls
        .at(-1)![0]
        .onOpenVolumeCoverSettings?.("vol-secret-2");
    });
    expect(coverSettingsModalSpy.mock.calls.at(-1)![0].isOpen).toBe(true);

    act(() => {
      useSecretModeStore.getState().hideSecretMode();
    });
    expect(coverSettingsModalSpy.mock.calls.at(-1)![0].isOpen).toBe(false);

    await act(async () => {
      useSecretModeStore.getState().setSecretVisible(true);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(coverSettingsModalSpy.mock.calls.at(-1)![0].isOpen).toBe(false);
    unmount();
  });

  it("更新ハンドラのawait中にviewModelがnullへ変化しても非null断言クラッシュせず安全にno-opすること (R1-12)", async () => {
    const normalRoot = createRoot({ folderId: "root-normal" });
    const series = createSeries({
      id: "series-r1-12",
      title: "R1-12作品",
      representativeVolumeId: null,
    });
    const volume = createVolume({
      id: "vol-r1-12-1",
      seriesId: "series-r1-12",
      rootFolderId: "root-normal",
      coverStatus: "ready",
      coverCropMode: "full",
      coverPageIndex: 0,
    });

    let resolveCoverUpdate: ((vols: readonly VolumeRecord[]) => void) | null =
      null;
    let resolveRepUpdate: ((s: SeriesRecord | null) => void) | null = null;
    let resolveManualSave: ((s: SeriesRecord | null) => void) | null = null;

    const getByIdMock = vi
      .fn<SeriesRepository["getById"]>()
      .mockResolvedValue(series);

    const services = createMockServices({
      driveSyncRootsRepo: {
        listActive: vi.fn().mockResolvedValue([normalRoot]),
        countEnabled: vi.fn().mockResolvedValue(1),
        upsertRoot: vi.fn(),
        updateWingSettings: vi.fn(),
        setEnabled: vi.fn(),
        setMetadataFetchEnabled: vi.fn(),
        setSecret: vi.fn(),
        removeRoot: vi.fn(),
      },
      seriesRepo: createMockSeriesRepository({
        getById: getByIdMock,
        listActive: vi.fn().mockResolvedValue([series]),
        setRepresentativeVolumeId: vi.fn(
          () =>
            new Promise<SeriesRecord | null>((resolve) => {
              resolveRepUpdate = resolve;
            }),
        ),
        updateManualMetadata: vi.fn(
          () =>
            new Promise<SeriesRecord | null>((resolve) => {
              resolveManualSave = resolve;
            }),
        ),
      }),
      volumesRepo: createMockVolumesRepository({
        listBySeriesId: vi.fn().mockResolvedValue([volume]),
        updateCoverSettings: vi.fn(
          () =>
            new Promise<readonly VolumeRecord[]>((resolve) => {
              resolveCoverUpdate = resolve;
            }),
        ),
      }),
    });
    const router = createMockRouter();

    // 1. handleSaveVolumeCoverSettings (updateCoverSettings + setRepresentativeVolumeId) 中に viewModel が null 化
    const { unmount: unmount1 } = render(
      <ServiceContext.Provider value={services}>
        <RouterContext.Provider value={router}>
          <SeriesDetailPage seriesId="series-r1-12" />
        </RouterContext.Provider>
      </ServiceContext.Provider>,
    );
    await waitFor(() => expect(summarySpy).toHaveBeenCalled());

    act(() => {
      volumeListSpy.mock.calls
        .at(-1)![0]
        .onOpenVolumeCoverSettings?.("vol-r1-12-1");
    });
    let savePromise: void | Promise<void>;
    act(() => {
      savePromise = coverSettingsModalSpy.mock.calls.at(-1)![0].onSubmit({
        coverCropMode: "right-half",
        coverPageIndex: 1,
        applyToSeries: false,
        setAsRepresentative: true,
      });
    });

    // 再読込失敗を起こして viewModel を null にする
    getByIdMock.mockResolvedValueOnce(null);
    await act(async () => {
      useDriveSyncStateStore.setState((state) => ({
        completedSyncCount: state.completedSyncCount + 1,
      }));
      await Promise.resolve();
      await Promise.resolve();
    });
    await waitFor(() => expect(emptyStateSpy).toHaveBeenCalled());

    // null の状態で両 await を解決してもクラッシュしない
    await act(async () => {
      resolveCoverUpdate?.([
        { ...volume, coverCropMode: "right-half", coverPageIndex: 1 },
      ]);
      await Promise.resolve();
      resolveRepUpdate?.({ ...series, representativeVolumeId: "vol-r1-12-1" });
      await savePromise;
    });
    unmount1();

    // 2. handleSaveManualMetadata (updateViewModelSeries 共通パス) 中に viewModel が null 化
    getByIdMock.mockResolvedValue(series);
    emptyStateSpy.mockClear();
    summarySpy.mockClear();
    const { unmount: unmount2 } = render(
      <ServiceContext.Provider value={services}>
        <RouterContext.Provider value={router}>
          <SeriesDetailPage seriesId="series-r1-12" />
        </RouterContext.Provider>
      </ServiceContext.Provider>,
    );
    await waitFor(() => expect(summarySpy).toHaveBeenCalled());

    act(() => {
      summarySpy.mock.calls.at(-1)![0].onOpenMetadataEdit?.();
    });
    act(() => {
      editModalSpy.mock.calls.at(-1)![0].onSubmit({
        title: "更新後タイトル",
        titleReading: "",
        authors: [],
        publisher: "",
        label: "",
        tags: [],
        synopsis: "",
        publicationStatus: "unknown",
        knownTotalVolumes: null,
        metadataLocked: true,
      });
    });

    getByIdMock.mockResolvedValueOnce(null);
    await act(async () => {
      useDriveSyncStateStore.setState((state) => ({
        completedSyncCount: state.completedSyncCount + 1,
      }));
      await Promise.resolve();
      await Promise.resolve();
    });
    await waitFor(() => expect(emptyStateSpy).toHaveBeenCalled());

    await act(async () => {
      resolveManualSave?.({ ...series, title: "更新後タイトル" });
      await Promise.resolve();
    });
    unmount2();
  });

  it("通常作品詳細画面でisSecretVisibleがtrue→falseへ遷移した再読込pending中にmanualCollectionsを同期クリアしシークレット専用手動棚の残存表示を防ぐこと (PR#263-P2-3)", async () => {
    const normalRoot = createRoot({
      folderId: "root-normal",
      enabled: 1,
      isSecret: 0,
    });
    const secretRoot = createRoot({
      folderId: "root-secret",
      enabled: 1,
      isSecret: 1,
    });
    const normalSeries = createSeries({ id: "series-normal", title: "通常作" });
    const normalVol = createVolume({
      id: "vol-normal-1",
      seriesId: "series-normal",
      rootFolderId: "root-normal",
    });
    const secretVol = createVolume({
      id: "vol-secret-1",
      seriesId: "series-secret",
      rootFolderId: "root-secret",
    });
    const normalManualCol: CollectionRecord = {
      id: "col-normal",
      name: "通常棚",
      kind: "manual",
      smartFilterJson: null,
      sortOrder: 0,
      createdAt: 1,
      updatedAt: 1,
      deletedAt: null,
    };
    const secretManualCol: CollectionRecord = {
      id: "col-secret-only",
      name: "秘密専用手動棚",
      kind: "manual",
      smartFilterJson: null,
      sortOrder: 1,
      createdAt: 2,
      updatedAt: 2,
      deletedAt: null,
    };

    let resolveNextRoots:
      ((roots: readonly DriveSyncRootRecord[]) => void) | null = null;
    const listActiveRootsMock = vi
      .fn<() => Promise<readonly DriveSyncRootRecord[]>>()
      .mockResolvedValue([normalRoot, secretRoot]);

    useSecretModeStore.getState().setSecretVisible(true);

    const services = createMockServices({
      driveSyncRootsRepo: {
        listActive: listActiveRootsMock,
        countEnabled: vi.fn().mockResolvedValue(2),
        upsertRoot: vi.fn(),
        updateWingSettings: vi.fn(),
        setEnabled: vi.fn(),
        setMetadataFetchEnabled: vi.fn(),
        setSecret: vi.fn(),
        removeRoot: vi.fn(),
      },
      seriesRepo: createMockSeriesRepository({
        getById: vi.fn().mockResolvedValue(normalSeries),
        listActive: vi.fn().mockResolvedValue([normalSeries]),
      }),
      volumesRepo: createMockVolumesRepository({
        listBySeriesId: vi.fn().mockResolvedValue([normalVol]),
        listVisibleByEnabledRoots: vi
          .fn()
          .mockImplementation(async (rootIds: ReadonlySet<string>) =>
            [normalVol, secretVol].filter((volume) =>
              rootIds.has(volume.rootFolderId),
            ),
          ),
      }),
      collectionsRepo: createMockCollectionsRepository({
        listActiveCollections: vi
          .fn()
          .mockResolvedValue([normalManualCol, secretManualCol]),
        listActiveMemberships: vi.fn().mockResolvedValue([
          {
            id: "col-normal:series-normal",
            collectionId: "col-normal",
            seriesId: "series-normal",
            addedAt: 1,
            updatedAt: 1,
            deletedAt: null,
          },
          {
            id: "col-secret-only:series-secret",
            collectionId: "col-secret-only",
            seriesId: "series-secret",
            addedAt: 2,
            updatedAt: 2,
            deletedAt: null,
          },
        ]),
        listCollectionIdsBySeriesId: vi.fn().mockResolvedValue(["col-normal"]),
      }),
    });
    const router = createMockRouter();

    const { unmount } = render(
      <ServiceContext.Provider value={services}>
        <RouterContext.Provider value={router}>
          <SeriesDetailPage seriesId="series-normal" />
        </RouterContext.Provider>
      </ServiceContext.Provider>,
    );

    await waitFor(() => expect(summarySpy).toHaveBeenCalled());
    // ON 時は通常棚＋秘密専用手動棚の両方が渡されている
    expect(
      collectionsModalSpy.mock.calls
        .at(-1)![0]
        .manualCollections.map((c) => c.id),
    ).toEqual(["col-normal", "col-secret-only"]);

    // 再読込を pending Promise にして ON→OFF 切替
    listActiveRootsMock.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveNextRoots = resolve;
        }),
    );

    act(() => {
      useSecretModeStore.getState().hideSecretMode();
    });

    // pending 中にモーダルを再オープンしてもシークレット専用手動棚が残存していないこと
    act(() => {
      summarySpy.mock.calls.at(-1)![0].onOpenCollections?.();
    });
    expect(collectionsModalSpy.mock.calls.at(-1)![0].isOpen).toBe(true);
    expect(
      collectionsModalSpy.mock.calls
        .at(-1)![0]
        .manualCollections.map((c) => c.id),
    ).toEqual([]);

    // 再読込完了後は通常棚のみが復元されること
    await act(async () => {
      resolveNextRoots?.([normalRoot, secretRoot]);
      await Promise.resolve();
      await Promise.resolve();
    });
    await waitFor(() =>
      expect(
        collectionsModalSpy.mock.calls
          .at(-1)![0]
          .manualCollections.map((c) => c.id),
      ).toEqual(["col-normal"]),
    );

    unmount();
  });

  it("作品別リーダー設定サマリのStorybook決定論描画とリセット実行・優先度1ブロック・失敗時維持＆alert・アンマウント耐性を検証する (AC-SD-06, AC-SD-21)", async () => {
    // 1. Story 描画（WithReaderPreset / ReaderPresetResetError / isSavingReaderPreset スナップショット）
    const { unmount: unmountWithPreset } = render(<WithReaderPreset />);
    expect(summarySpy).toHaveBeenLastCalledWith(
      expect.objectContaining({
        series: expect.objectContaining({
          readerPresetJson: expect.any(String),
        }),
        isSavingReaderPreset: false,
        readerPresetActionError: null,
        onResetReaderPreset: expect.any(Function),
      }),
      undefined,
    );
    expect(headerSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({ isBackBlocked: false }),
      undefined,
    );
    unmountWithPreset();

    const { unmount: unmountErrorStory } = render(<ReaderPresetResetError />);
    expect(summarySpy).toHaveBeenLastCalledWith(
      expect.objectContaining({
        readerPresetActionError: "作品別リーダー設定のリセットに失敗しました。",
      }),
      undefined,
    );
    unmountErrorStory();

    const baseReadySnapshot = WithReaderPreset.args.initialSnapshot;
    if (baseReadySnapshot?.kind !== "ready") {
      throw new Error("WithReaderPreset snapshot must be ready");
    }
    const { unmount: unmountSavingSnapshot } = render(
      <WithReaderPreset
        initialSnapshot={{
          ...baseReadySnapshot,
          isSavingReaderPreset: true,
        }}
      />,
    );
    expect(summarySpy).toHaveBeenLastCalledWith(
      expect.objectContaining({
        isSavingReaderPreset: true,
      }),
      undefined,
    );
    expect(headerSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({ isBackBlocked: true }),
      undefined,
    );
    unmountSavingSnapshot();

    // 2. 実サービス統合: リセット成功（優先度1ブロック・インプレース更新）・null返却・例外時ロールバック＆warn・再試行クリア・アンマウント耐性
    const presetJson = serializeReaderSettingsV2({
      readingDirection: "ltr",
      spreadMode: "single",
      splitSpreadPages: true,
      autoCrop: true,
      shader: {
        sharpness: 0.4,
        whitePoint: 0.95,
        blackPoint: 0.05,
        gamma: 0.9,
      },
    });
    const seriesWithPreset = createSeries({
      id: "series-1",
      readerPresetJson: presetJson,
    });
    const resetSeries: SeriesRecord = {
      ...seriesWithPreset,
      readerPresetJson: null,
      updatedAt: 1_730_005_000_000,
    };

    let resolveReset!: (val: SeriesRecord | null) => void;
    let rejectReset!: (err: unknown) => void;
    const setReaderPresetMock = vi
      .fn<SeriesRepository["setReaderPreset"]>()
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            resolveReset = resolve;
          }),
      )
      .mockResolvedValueOnce(null)
      .mockRejectedValueOnce(new Error("IndexedDB preset reset failed"))
      .mockResolvedValueOnce(resetSeries);

    const services = createMockServices({
      seriesRepo: createMockSeriesRepository({
        getById: vi.fn().mockResolvedValue(seriesWithPreset),
        setReaderPreset: setReaderPresetMock,
      }),
    });
    const router = createMockRouter();

    summarySpy.mockClear();
    const { unmount } = render(
      <ServiceContext.Provider value={services}>
        <RouterContext.Provider value={router}>
          <SeriesDetailPage seriesId="series-1" />
        </RouterContext.Provider>
      </ServiceContext.Provider>,
    );
    await waitFor(() => expect(summarySpy).toHaveBeenCalled());

    // 保存開始 -> isSavingReaderPreset=true, isBackBlocked=true、再押下・モーダルオープン・ロック切替を抑止
    act(() => {
      summarySpy.mock.calls.at(-1)![0].onResetReaderPreset?.();
    });
    expect(summarySpy).toHaveBeenLastCalledWith(
      expect.objectContaining({
        isSavingReaderPreset: true,
        readerPresetActionError: null,
      }),
      undefined,
    );
    expect(headerSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({ isBackBlocked: true }),
      undefined,
    );
    expect(router.setBackBlocked).toHaveBeenLastCalledWith(true);

    act(() => {
      summarySpy.mock.calls.at(-1)![0].onResetReaderPreset?.();
      summarySpy.mock.calls.at(-1)![0].onOpenMetadataSearch();
      summarySpy.mock.calls.at(-1)![0].onOpenMetadataEdit();
      summarySpy.mock.calls.at(-1)![0].onOpenCollections?.();
      summarySpy.mock.calls.at(-1)![0].onToggleMetadataLock();
    });
    expect(setReaderPresetMock).toHaveBeenCalledTimes(1);
    expect(services.seriesRepo.setMetadataLocked).not.toHaveBeenCalled();

    // リセット成功 -> viewModel.series インプレース更新（readerPresetJson: null）＋ ブロック解除
    await act(async () => {
      resolveReset(resetSeries);
      await Promise.resolve();
    });
    expect(setReaderPresetMock).toHaveBeenCalledWith("series-1", null);
    expect(summarySpy).toHaveBeenLastCalledWith(
      expect.objectContaining({
        series: resetSeries,
        isSavingReaderPreset: false,
        readerPresetActionError: null,
      }),
      undefined,
    );
    expect(router.setBackBlocked).toHaveBeenLastCalledWith(false);

    // null 返却時は直前状態維持 ＋ error 設定 ＋ diagnosticLogger.warn 記録
    await act(async () => {
      summarySpy.mock.calls.at(-1)![0].onResetReaderPreset?.();
      await Promise.resolve();
    });
    expect(summarySpy.mock.calls.at(-1)![0].series).toBe(resetSeries);
    expect(summarySpy.mock.calls.at(-1)![0].readerPresetActionError).toContain(
      "リセットに失敗しました",
    );
    expect(diagnosticLogger.getEntries()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          level: "warn",
          scope: "series-detail",
        }),
      ]),
    );

    // 例外発生時は直前状態維持 ＋ error 設定 ＋ diagnosticLogger.warn 記録
    diagnosticLogger.clear();
    await act(async () => {
      summarySpy.mock.calls.at(-1)![0].onResetReaderPreset?.();
      await Promise.resolve();
    });
    expect(summarySpy.mock.calls.at(-1)![0].series).toBe(resetSeries);
    expect(summarySpy.mock.calls.at(-1)![0].readerPresetActionError).toContain(
      "リセットに失敗しました",
    );
    expect(diagnosticLogger.getEntries()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          level: "warn",
          scope: "series-detail",
          detail: "IndexedDB preset reset failed",
        }),
      ]),
    );

    // 再試行でエラーがクリアされて成功すること
    await act(async () => {
      summarySpy.mock.calls.at(-1)![0].onResetReaderPreset?.();
      await Promise.resolve();
    });
    expect(summarySpy.mock.calls.at(-1)![0].readerPresetActionError).toBeNull();
    unmount();

    // 3. 完了前アンマウント耐性（resolve / reject 両分岐）
    const unmountResolveServices = createMockServices({
      seriesRepo: createMockSeriesRepository({
        getById: vi.fn().mockResolvedValue(seriesWithPreset),
        setReaderPreset: vi.fn(
          () =>
            new Promise<SeriesRecord | null>((res) => {
              resolveReset = res;
            }),
        ),
      }),
    });
    summarySpy.mockClear();
    const { unmount: unmountResolve } = render(
      <ServiceContext.Provider value={unmountResolveServices}>
        <RouterContext.Provider value={router}>
          <SeriesDetailPage seriesId="series-1" />
        </RouterContext.Provider>
      </ServiceContext.Provider>,
    );
    await waitFor(() => expect(summarySpy).toHaveBeenCalled());
    act(() => {
      summarySpy.mock.calls.at(-1)![0].onResetReaderPreset?.();
    });
    unmountResolve();
    await act(async () => {
      resolveReset(resetSeries);
      await Promise.resolve();
    });

    const unmountRejectServices = createMockServices({
      seriesRepo: createMockSeriesRepository({
        getById: vi.fn().mockResolvedValue(seriesWithPreset),
        setReaderPreset: vi.fn(
          () =>
            new Promise<SeriesRecord | null>((_res, rej) => {
              rejectReset = rej;
            }),
        ),
      }),
    });
    diagnosticLogger.clear();
    summarySpy.mockClear();
    const { unmount: unmountReject } = render(
      <ServiceContext.Provider value={unmountRejectServices}>
        <RouterContext.Provider value={router}>
          <SeriesDetailPage seriesId="series-1" />
        </RouterContext.Provider>
      </ServiceContext.Provider>,
    );
    await waitFor(() => expect(summarySpy).toHaveBeenCalled());
    act(() => {
      summarySpy.mock.calls.at(-1)![0].onResetReaderPreset?.();
    });
    unmountReject();
    await act(async () => {
      rejectReset(new Error("late preset reset error"));
      await Promise.resolve();
    });
    expect(diagnosticLogger.getEntries()).toEqual([]);
  });

  it("DB保存中（isBackBlocked=true）にリーダー起動（TR-04）が抑止され、SeriesSummaryCardとSeriesVolumeListSectionへisReadDisabled=trueが渡される (R1-05, AC-SD-03, AC-SD-21)", async () => {
    const presetJson = serializeReaderSettingsV2({
      readingDirection: "rtl",
      spreadMode: "auto",
      splitSpreadPages: false,
      autoCrop: false,
      shader: {
        sharpness: 0.2,
        whitePoint: 0.96,
        blackPoint: 0.04,
        gamma: 1,
      },
    });
    const seriesWithPreset = createSeries({
      id: "series-1",
      readerPresetJson: presetJson,
    });
    const vol1 = createVolume({
      id: "vol-1",
      seriesId: "series-1",
      coverStatus: "ready",
    });

    let resolveReset!: (value: SeriesRecord | null) => void;
    let resolveLock!: (value: SeriesRecord | null) => void;
    let resolveCollections!: (value: string[]) => void;
    let resolveCoverSettings!: (value: VolumeRecord[]) => void;

    const services = createMockServices({
      seriesRepo: createMockSeriesRepository({
        getById: vi.fn().mockResolvedValue(seriesWithPreset),
        setReaderPreset: vi.fn(
          () =>
            new Promise<SeriesRecord | null>((resolve) => {
              resolveReset = resolve;
            }),
        ),
        setMetadataLocked: vi.fn(
          () =>
            new Promise<SeriesRecord | null>((resolve) => {
              resolveLock = resolve;
            }),
        ),
      }),
      volumesRepo: createMockVolumesRepository({
        listBySeriesId: vi.fn().mockResolvedValue([vol1]),
        updateCoverSettings: vi.fn(
          () =>
            new Promise<VolumeRecord[]>((resolve) => {
              resolveCoverSettings = resolve;
            }),
        ),
      }),
      collectionsRepo: createMockCollectionsRepository({
        setSeriesCollections: vi.fn(
          () =>
            new Promise<string[]>((resolve) => {
              resolveCollections = resolve;
            }),
        ),
      }),
    });
    const router = createMockRouter();

    const assertBlockedAndNoNavigation = () => {
      expect(summarySpy).toHaveBeenLastCalledWith(
        expect.objectContaining({ isReadDisabled: true }),
        undefined,
      );
      expect(volumeListSpy).toHaveBeenLastCalledWith(
        expect.objectContaining({ isReadDisabled: true }),
        undefined,
      );

      act(() => {
        summarySpy.mock.calls.at(-1)![0].onQuickRead("vol-1");
        volumeListSpy.mock.calls.at(-1)![0].onSelectVolume("vol-1");
      });

      expect(router.navigate).not.toHaveBeenCalled();
      expect(services.coverExtractionScheduler.pause).not.toHaveBeenCalled();
      expect(services.metadataEnrichmentScheduler.pause).not.toHaveBeenCalled();
      expect(useBookshelfUiStateStore.getState().seriesDetailScroll).toBeNull();
    };

    const { unmount } = render(
      <ServiceContext.Provider value={services}>
        <RouterContext.Provider value={router}>
          <SeriesDetailPage seriesId="series-1" />
        </RouterContext.Provider>
      </ServiceContext.Provider>,
    );
    await waitFor(() => expect(summarySpy).toHaveBeenCalled());

    expect(summarySpy).toHaveBeenLastCalledWith(
      expect.objectContaining({ isReadDisabled: false }),
      undefined,
    );
    expect(volumeListSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({ isReadDisabled: false }),
      undefined,
    );

    // 1. isSavingReaderPreset 中
    act(() => {
      summarySpy.mock.calls.at(-1)![0].onResetReaderPreset?.();
    });
    assertBlockedAndNoNavigation();
    await act(async () => {
      resolveReset({ ...seriesWithPreset, readerPresetJson: null });
      await Promise.resolve();
    });

    // 2. isSavingMetadata (setMetadataLocked) 中
    act(() => {
      summarySpy.mock.calls.at(-1)![0].onToggleMetadataLock();
    });
    assertBlockedAndNoNavigation();
    await act(async () => {
      resolveLock({ ...seriesWithPreset, metadataLocked: true });
      await Promise.resolve();
    });

    // 3. isSavingCollections 中
    act(() => {
      summarySpy.mock.calls.at(-1)![0].onOpenCollections?.();
    });
    act(() => {
      void collectionsModalSpy.mock.calls.at(-1)![0].onSave([]);
    });
    assertBlockedAndNoNavigation();
    await act(async () => {
      resolveCollections([]);
      await Promise.resolve();
    });

    // 4. isSavingCoverSettings 中
    act(() => {
      volumeListSpy.mock.calls.at(-1)![0].onOpenVolumeCoverSettings?.("vol-1");
    });
    act(() => {
      void coverSettingsModalSpy.mock.calls.at(-1)![0].onSubmit({
        coverCropMode: "left-half",
        coverPageIndex: 1,
        applyToSeries: false,
        setAsRepresentative: false,
      });
    });
    assertBlockedAndNoNavigation();
    await act(async () => {
      resolveCoverSettings([vol1]);
      await Promise.resolve();
    });

    // 保存完了後は isReadDisabled=false に戻り、TR-04 起動できること
    expect(summarySpy).toHaveBeenLastCalledWith(
      expect.objectContaining({ isReadDisabled: false }),
      undefined,
    );
    expect(volumeListSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({ isReadDisabled: false }),
      undefined,
    );
    act(() => {
      volumeListSpy.mock.calls.at(-1)![0].onSelectVolume("vol-1");
    });
    expect(router.navigate).toHaveBeenCalledWith("/read/volume/vol-1", {
      readerOrigin: "series-detail",
      seriesId: "series-1",
    });
    expect(services.coverExtractionScheduler.pause).toHaveBeenCalledWith(
      "reader",
    );

    unmount();
  });

  it("保存開始と同一ティック（再レンダー前）にリーダー起動を連続発火してもTR-04が抑止される (R1-05, AC-SD-03)", async () => {
    const router = createMockRouter();
    let resolveLock!: (value: SeriesRecord | null) => void;
    const setLockedSpy = vi.fn(
      () =>
        new Promise<SeriesRecord | null>((resolve) => {
          resolveLock = resolve;
        }),
    );
    const services = createMockServices({
      seriesRepo: createMockSeriesRepository({
        setMetadataLocked: setLockedSpy,
      }),
    });
    const metadataPauseSpy = vi.spyOn(
      services.metadataRequestController,
      "pause",
    );

    const { unmount } = render(
      <ServiceContext.Provider value={services}>
        <RouterContext.Provider value={router}>
          <SeriesDetailPage seriesId="series-1" />
        </RouterContext.Provider>
      </ServiceContext.Provider>,
    );

    await waitFor(() => {
      expect(summarySpy).toHaveBeenCalled();
      expect(volumeListSpy).toHaveBeenCalled();
    });

    const latestSummaryProps = summarySpy.mock.calls.at(-1)![0];
    const latestVolumeListProps = volumeListSpy.mock.calls.at(-1)![0];

    // 再レンダー前（isBackBlockedRef.current === false かつ isTogglingLockRef.current === true の同一ティック）で連続発火
    act(() => {
      latestSummaryProps.onToggleMetadataLock();
      latestVolumeListProps.onSelectVolume("vol-1");
    });

    expect(setLockedSpy).toHaveBeenCalledTimes(1);
    expect(router.navigate).not.toHaveBeenCalled();
    expect(services.coverExtractionScheduler.pause).not.toHaveBeenCalled();
    expect(metadataPauseSpy).not.toHaveBeenCalled();
    expect(services.metadataEnrichmentScheduler.pause).not.toHaveBeenCalled();

    await act(async () => {
      resolveLock(createSeries({ metadataLocked: true }));
      await Promise.resolve();
    });

    act(() => {
      volumeListSpy.mock.calls.at(-1)![0].onSelectVolume("vol-1");
    });
    expect(router.navigate).toHaveBeenCalledWith("/read/volume/vol-1", {
      readerOrigin: "series-detail",
      seriesId: "series-1",
    });

    unmount();
  });

  it("書誌編集・候補適用・ロック・代表表紙・表紙設定・作品別プリセット解除・コレクション作成/所属保存の成功時にcloudBackupScheduler.notifyDataChanged()を通知すること (AC-BK-08)", async () => {
    const router = createMockRouter();
    const notifyDataChanged = vi.fn();
    const series = createSeries({
      representativeVolumeId: null,
      readerPresetJson: JSON.stringify({
        version: 2,
        readingDirection: "ltr",
        spreadMode: "single",
        splitSpreadPages: false,
        autoCrop: false,
        shader: {
          sharpness: 0.2,
          whitePoint: 0.98,
          blackPoint: 0.02,
          gamma: 1.0,
        },
      }),
    });
    const vol1 = createVolume({ id: "vol-1", volumeNumber: 1 });
    const services = createMockServices({
      seriesRepo: createMockSeriesRepository({
        getById: vi.fn(async () => series),
        applyMetadataCandidate: vi.fn(async () => series),
        updateManualMetadata: vi.fn(async () => series),
        setMetadataLocked: vi.fn(async () => ({
          ...series,
          metadataLocked: true,
        })),
        setRepresentativeVolumeId: vi.fn(async () => ({
          ...series,
          representativeVolumeId: "vol-1",
        })),
        setReaderPreset: vi.fn(async () => ({
          ...series,
          readerPresetJson: null,
        })),
      }),
      volumesRepo: createMockVolumesRepository({
        listBySeriesId: vi.fn(async () => [vol1]),
        updateCoverSettings: vi.fn(async () => [vol1]),
      }),
      collectionsRepo: createMockCollectionsRepository({
        createManualCollection: vi.fn(async () => ({
          id: "col-new",
          name: "新規棚",
          kind: "manual" as const,
          smartFilterJson: null,
          sortOrder: 0,
          createdAt: 1,
          updatedAt: 1,
          deletedAt: null,
        })),
        setSeriesCollections: vi.fn(async () => ["col-new"]),
      }),
      cloudBackupScheduler: {
        getSnapshot: vi.fn(() => INITIAL_CLOUD_BACKUP_SNAPSHOT),
        subscribeProgress: vi.fn(() => () => undefined),
        pause: vi.fn(),
        resume: vi.fn(),
        requestAutoBackup: vi.fn(),
        notifyDataChanged,
        runManualBackup: vi.fn(async () => ({
          status: "skipped-disabled" as const,
        })),
        dispose: vi.fn(),
        resetForTest: vi.fn(async () => undefined),
        waitForIdle: vi.fn(async () => undefined),
        applyRestoredBaseline: vi.fn(async () => undefined),
        clearLastSuccess: vi.fn(async () => undefined),
      },
    });

    const { unmount } = render(
      <ServiceContext.Provider value={services}>
        <RouterContext.Provider value={router}>
          <SeriesDetailPage seriesId="series-1" />
        </RouterContext.Provider>
      </ServiceContext.Provider>,
    );

    await waitFor(() => {
      expect(summarySpy).toHaveBeenCalled();
    });

    // 1. 表紙設定 + 代表表紙
    act(() => {
      volumeListSpy.mock.calls.at(-1)![0].onOpenVolumeCoverSettings?.("vol-1");
    });
    await act(async () => {
      await coverSettingsModalSpy.mock.calls.at(-1)![0].onSubmit({
        coverCropMode: "left-half",
        coverPageIndex: 1,
        applyToSeries: false,
        setAsRepresentative: true,
      });
    });
    expect(notifyDataChanged).toHaveBeenCalledTimes(2);

    // 2. 手動コレクション作成 + 所属保存
    act(() => {
      summarySpy.mock.calls.at(-1)![0].onOpenCollections?.();
    });
    await act(async () => {
      await collectionsModalSpy.mock.calls
        .at(-1)![0]
        .onQuickCreateManualCollection("新規棚");
    });
    expect(notifyDataChanged).toHaveBeenCalledTimes(3);
    await act(async () => {
      await collectionsModalSpy.mock.calls.at(-1)![0].onSave(["col-new"]);
    });
    expect(notifyDataChanged).toHaveBeenCalledTimes(4);

    // 3. 書誌候補適用
    act(() => {
      summarySpy.mock.calls.at(-1)![0].onOpenMetadataSearch();
    });
    await act(async () => {
      searchModalSpy.mock.calls.at(-1)![0].onApplyCandidate({
        groupKey: "candidate-1",
        title: "候補タイトル",
        titleReading: "こうほたいとる",
        authors: ["著者A"],
        publisher: "出版社",
        label: "",
        tags: [],
        synopsis: "",
        publicationStatus: "unknown",
        knownTotalVolumes: null,
        externalIds: {},
        sources: ["ndl"],
      } satisfies MergedMetadataCandidate);
      await Promise.resolve();
    });
    expect(notifyDataChanged).toHaveBeenCalledTimes(5);

    // 4. 手動編集
    act(() => {
      summarySpy.mock.calls.at(-1)![0].onOpenMetadataEdit();
    });
    await act(async () => {
      editModalSpy.mock.calls.at(-1)![0].onSubmit({
        title: "手動タイトル",
        titleReading: "しゅどうたいとる",
        authors: [],
        publisher: "",
        label: "",
        tags: [],
        synopsis: "",
        publicationStatus: "unknown",
        knownTotalVolumes: null,
        metadataLocked: true,
      });
      await Promise.resolve();
    });
    expect(notifyDataChanged).toHaveBeenCalledTimes(6);

    // 5. 書誌ロック切替
    await act(async () => {
      summarySpy.mock.calls.at(-1)![0].onToggleMetadataLock();
      await Promise.resolve();
    });
    expect(notifyDataChanged).toHaveBeenCalledTimes(7);

    // 6. 作品別プリセット解除
    await act(async () => {
      summarySpy.mock.calls.at(-1)![0].onResetReaderPreset?.();
      await Promise.resolve();
    });
    expect(notifyDataChanged).toHaveBeenCalledTimes(8);

    unmount();
  });

  it("useViewportVolumeObserver へ secondaryScheduler: coverBackupScheduler を接続し、TR-04 で 5 種すべての pause('reader') および表紙設定/代表表紙保存成功時に notifyCoversChanged() を呼ぶこと (AC-BK-18, AC-BK-21, AC-BK-24, TR-04)", async () => {
    const series = createSeries({ representativeVolumeId: null });
    const vol1 = createVolume({
      id: "vol-1",
      volumeNumber: 1,
      coverStatus: "ready",
      coverCropMode: "auto",
      coverPageIndex: 0,
    });
    const vol2 = createVolume({
      id: "vol-2",
      volumeNumber: 2,
      coverStatus: "pending",
      coverCropMode: "auto",
      coverPageIndex: 0,
    });

    const updateCoverSettingsMock = vi
      .fn<VolumesRepository["updateCoverSettings"]>()
      .mockResolvedValue([{ ...vol1, coverCropMode: "left-half" }]);
    const setRepresentativeVolumeIdMock = vi
      .fn<SeriesRepository["setRepresentativeVolumeId"]>()
      .mockResolvedValue({ ...series, representativeVolumeId: "vol-1" });

    const services = createMockServices({
      seriesRepo: createMockSeriesRepository({
        getById: vi.fn(async () => series),
        setRepresentativeVolumeId: setRepresentativeVolumeIdMock,
      }),
      volumesRepo: createMockVolumesRepository({
        listBySeriesId: vi.fn(async () => [vol1, vol2]),
        updateCoverSettings: updateCoverSettingsMock,
      }),
    });
    const metadataPauseSpy = vi.spyOn(
      services.metadataRequestController,
      "pause",
    );
    const router = createMockRouter();

    const { unmount } = render(
      <ServiceContext.Provider value={services}>
        <RouterContext.Provider value={router}>
          <SeriesDetailPage seriesId="series-1" />
        </RouterContext.Provider>
      </ServiceContext.Provider>,
    );

    await waitFor(() => {
      expect(summarySpy).toHaveBeenCalled();
    });

    // 1. useViewportVolumeObserver へ secondaryScheduler: coverBackupScheduler が接続されること
    expect(viewportObserverSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({
        screenKey: "series-detail",
        scheduler: services.coverExtractionScheduler,
        secondaryScheduler: services.coverBackupScheduler,
        pendingVolumeIds: ["vol-2"],
        enabled: true,
      }),
    );

    // 2. TR-04 遷移で 5 種すべての pause("reader") が navigate より前に同期呼出されること
    const order: string[] = [];
    vi.mocked(services.coverExtractionScheduler.pause).mockImplementation(
      (reason) => {
        order.push(`cover:${reason}`);
      },
    );
    metadataPauseSpy.mockImplementation((reason) => {
      order.push(`meta-req:${reason}`);
    });
    vi.mocked(services.metadataEnrichmentScheduler.pause).mockImplementation(
      (reason) => {
        order.push(`meta-enrich:${reason}`);
      },
    );
    vi.mocked(services.cloudBackupScheduler.pause).mockImplementation(
      (reason) => {
        order.push(`cloud-backup:${reason}`);
      },
    );
    vi.mocked(services.coverBackupScheduler.pause).mockImplementation(
      (reason) => {
        order.push(`cover-backup:${reason}`);
      },
    );
    vi.mocked(router.navigate).mockImplementation(() => {
      order.push("navigate");
    });

    act(() => {
      summarySpy.mock.calls.at(-1)![0].onQuickRead("vol-1");
    });
    expect(order).toEqual([
      "cover:reader",
      "meta-req:reader",
      "meta-enrich:reader",
      "cloud-backup:reader",
      "cover-backup:reader",
      "navigate",
    ]);

    // 3. VolumeCoverSettingsModal: クロップ/ページ変更保存成功で notifyCoversChanged()
    vi.mocked(services.coverBackupScheduler.notifyCoversChanged).mockClear();
    act(() => {
      volumeListSpy.mock.calls.at(-1)![0].onOpenVolumeCoverSettings?.("vol-1");
    });
    await act(async () => {
      await coverSettingsModalSpy.mock.calls.at(-1)![0].onSubmit({
        coverCropMode: "left-half",
        coverPageIndex: 0,
        applyToSeries: false,
        setAsRepresentative: false,
      });
    });
    expect(
      services.coverBackupScheduler.notifyCoversChanged,
    ).toHaveBeenCalledTimes(1);

    // 4. VolumeCoverSettingsModal: 代表表紙のみ変更保存成功でも notifyCoversChanged()
    vi.mocked(services.coverBackupScheduler.notifyCoversChanged).mockClear();
    act(() => {
      volumeListSpy.mock.calls.at(-1)![0].onOpenVolumeCoverSettings?.("vol-1");
    });
    await act(async () => {
      await coverSettingsModalSpy.mock.calls.at(-1)![0].onSubmit({
        coverCropMode: "left-half",
        coverPageIndex: 0,
        applyToSeries: false,
        setAsRepresentative: true,
      });
    });
    expect(
      services.coverBackupScheduler.notifyCoversChanged,
    ).toHaveBeenCalledTimes(1);

    // 5. VolumeCoverSettingsModal: 変更なし保存（ノーオペ）および保存失敗時は notifyCoversChanged() 非呼出
    vi.mocked(services.coverBackupScheduler.notifyCoversChanged).mockClear();
    act(() => {
      volumeListSpy.mock.calls.at(-1)![0].onOpenVolumeCoverSettings?.("vol-1");
    });
    await act(async () => {
      await coverSettingsModalSpy.mock.calls.at(-1)![0].onSubmit({
        coverCropMode: "left-half",
        coverPageIndex: 0,
        applyToSeries: false,
        setAsRepresentative: true,
      });
    });
    expect(
      services.coverBackupScheduler.notifyCoversChanged,
    ).not.toHaveBeenCalled();

    updateCoverSettingsMock.mockRejectedValueOnce(new Error("save failed"));
    act(() => {
      volumeListSpy.mock.calls.at(-1)![0].onOpenVolumeCoverSettings?.("vol-1");
    });
    await act(async () => {
      await coverSettingsModalSpy.mock.calls.at(-1)![0].onSubmit({
        coverCropMode: "right-half",
        coverPageIndex: 2,
        applyToSeries: false,
        setAsRepresentative: true,
      });
    });
    expect(
      services.coverBackupScheduler.notifyCoversChanged,
    ).not.toHaveBeenCalled();

    unmount();
  });
});
