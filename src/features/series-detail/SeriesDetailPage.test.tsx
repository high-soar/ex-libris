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
import {
  RouterContext,
  type RouterContextValue,
} from "../../shared/router/routerContext";
import { INITIAL_COVER_EXTRACTION_SNAPSHOT } from "../../shared/sync/coverExtractionStateStore";
import {
  resetDriveSyncState,
  useDriveSyncStateStore,
} from "../../shared/sync/driveSyncStateStore";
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
import * as MetadataSearchModalModule from "./MetadataSearchModal";
import * as SeriesCollectionsModalModule from "./SeriesCollectionsModal";
import * as SeriesDetailEmptyStateModule from "./SeriesDetailEmptyState";
import * as SeriesDetailHeaderModule from "./SeriesDetailHeader";
import { SeriesDetailPage } from "./SeriesDetailPage";
import * as stories from "./SeriesDetailPage.stories";
import * as SeriesMetadataEditModalModule from "./SeriesMetadataEditModal";
import * as SeriesSummaryCardModule from "./SeriesSummaryCard";
import * as SeriesVolumeListSectionModule from "./SeriesVolumeListSection";

const {
  Ready,
  Loading,
  Empty,
  WithCoverErrors,
  SearchModalOpen,
  EditModalOpen,
  CollectionsModalOpen,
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
    coverExtractionScheduler: createMockCoverExtractionScheduler(),
    metadataRequestController: new MetadataRequestController({
      httpClient: new MockMetadataHttpClient(),
    }),
    ndlMetadataClient: createMockMetadataProviderClient("ndl"),
    anilistMetadataClient: createMockMetadataProviderClient("anilist"),
    googleBooksMetadataClient: createMockMetadataProviderClient("google-books"),
    metadataEnrichmentScheduler: createMockMetadataEnrichmentScheduler(),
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
  let viewportObserverSpy: MockInstance<
    typeof ViewportObserverModule.useViewportVolumeObserver
  >;

  beforeEach(() => {
    diagnosticLogger.clear();
    resetBookshelfUiState();
    resetDriveSyncState();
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

    render(<EditModalOpen />);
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
});
