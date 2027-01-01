import { composeStories } from "@storybook/react";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { StrictMode, type ReactElement, useRef } from "react";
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
  ServiceProvider,
  type ServiceProviderProps,
} from "../../app/ServiceProvider";
import { MockMetadataHttpClient } from "../../bridges/http/mockMetadataHttpClient";
import type {
  AuthSessionListener,
  GoogleAuthBridge,
  GoogleAuthSession,
} from "../../bridges/oauth/types";
import { MetadataRequestController } from "../../providers/metadata/metadataRequestController";
import type {
  MetadataEnrichmentScheduler,
  MetadataEnrichmentSeriesUpdateEvent,
} from "../../providers/metadata/types";
import { diagnosticLogger } from "../../diagnostics/diagnosticLogger";
import type {
  CoverExtractionScheduler,
  CoverExtractionVolumeUpdateEvent,
} from "../../engine/cover/types";
import { CloudBackupError } from "../../providers/sync/cloudBackupErrors";
import type { CoverBackupScheduler } from "../../providers/sync/coverPackTypes";
import type {
  CloudBackupMetadata,
  CloudBackupScheduler,
  DriveAppDataClient,
} from "../../providers/sync/types";
import { RouterProvider } from "../../shared/router/RouterProvider";
import { useRouter } from "../../shared/router/routerContext";
import {
  INITIAL_CLOUD_BACKUP_SNAPSHOT,
  resetCloudBackupState,
  useCloudBackupStateStore,
} from "../../shared/sync/cloudBackupStateStore";
import { INITIAL_COVER_BACKUP_SNAPSHOT } from "../../shared/sync/coverBackupStateStore";
import {
  INITIAL_COVER_EXTRACTION_SNAPSHOT,
  resetCoverExtractionState,
  useCoverExtractionStateStore,
} from "../../shared/sync/coverExtractionStateStore";
import {
  resetSecretModeState,
  useSecretModeStore,
} from "../../shared/bookshelf/secretModeStore";
import { INITIAL_METADATA_ENRICHMENT_SNAPSHOT } from "../../shared/sync/metadataEnrichmentStateStore";
import {
  resetDriveSyncState,
  useDriveSyncStateStore,
} from "../../shared/sync/driveSyncStateStore";
import * as ViewportObserverModule from "../../shared/ui/useViewportVolumeObserver";
import { resetTestDb } from "../../storage/db";
import {
  resetStorageHealthState,
  useStorageHealthStore,
} from "../../storage/storageHealthStore";
import type { BookmarksRepository } from "../../storage/repositories/bookmarksRepository";
import type { CollectionsRepository } from "../../storage/repositories/collectionsRepository";
import type { DriveSyncMetaRepository } from "../../storage/repositories/driveSyncMetaRepository";
import type { DriveSyncRootsRepository } from "../../storage/repositories/driveSyncRootsRepository";
import {
  type LocalReadingHistoryItem,
  RECENT_LOCAL_HISTORY_DEFAULT_LIMIT,
  type ReadingProgressRepository,
} from "../../storage/repositories/readingProgressRepository";
import type { SeriesRepository } from "../../storage/repositories/seriesRepository";
import type { VolumesRepository } from "../../storage/repositories/volumesRepository";
import type {
  BookmarkRecord,
  CollectionRecord,
  DriveSyncRootRecord,
  ReadingProgressRecord,
  SeriesCollectionRecord,
  SeriesRecord,
  VolumeRecord,
} from "../../storage/types";
import type { DriveSyncEngine } from "../../providers/gdrive/types";
import * as bookshelfSearchEngineModule from "../../shared/bookshelf/bookshelfSearchEngine";
import { EMPTY_BOOKSHELF_FILTER_CRITERIA } from "../../shared/bookshelf/bookshelfSearchEngine";
import * as collectionEvaluationModule from "../../shared/bookshelf/collectionEvaluation";
import { serializeSmartFilterJson } from "../../shared/bookshelf/collectionFilterCodec";
import * as libraryStackModelModule from "../../shared/bookshelf/libraryStackModel";
import {
  resetSettingsNavigationIntent,
  useSettingsNavigationIntentStore,
} from "../settings/settingsNavigationIntentStore";
import * as bookshelfViewModelModule from "./bookshelfViewModel";
import * as BookPulloutPreviewModalModule from "./BookPulloutPreviewModal";
import * as BookshelfCollectionBarModule from "./BookshelfCollectionBar";
import * as BookshelfHeaderModule from "./BookshelfHeader";
import {
  BookshelfPage,
  type BookshelfPageProps,
  reuseUnchangedCoverBlobs,
} from "./BookshelfPage";
import * as stories from "./BookshelfPage.stories";
import { CoverThumbnail } from "../../shared/ui/CoverThumbnail";
import * as BookshelfSearchModalModule from "./BookshelfSearchModal";
import * as BookshelfToolbarModule from "./BookshelfToolbar";
import * as BookshelfWingStatusStripModule from "./BookshelfWingStatusStrip";
import * as CloudBackupRecoveryBannerModule from "./CloudBackupRecoveryBanner";
import * as CollectionManagerModalModule from "./CollectionManagerModal";
import * as DriveSetupBannerModule from "./DriveSetupBanner";
import * as DriveSyncEmptyStateModule from "./DriveSyncEmptyState";
import { COMPACT_LANDSCAPE_MEDIA_QUERY } from "../../shared/bookshelf/virtualShelfMath";
import * as LibraryBookmarkShelfSectionModule from "./LibraryBookmarkShelfSection";
import * as LibraryBreadcrumbBarModule from "./LibraryBreadcrumbBar";
import * as LibraryKineticStageModule from "./LibraryKineticStage";
import * as LibraryLandscapeSidebarModule from "./LibraryLandscapeSidebar";
import * as LibraryLocalArchiveCardModule from "./LibraryLocalArchiveCard";
import * as LibraryNeighborNavBarModule from "./LibraryNeighborNavBar";
import * as LibraryQuickRailModule from "./LibraryQuickRail";
import * as LibraryQuickResumeBarModule from "./LibraryQuickResumeBar";
import * as LibraryWingGateListModule from "./LibraryWingGateList";
import * as LocalArchiveEmptyStateModule from "./LocalArchiveEmptyState";
import * as RecentLocalHistorySectionModule from "./RecentLocalHistorySection";
import * as SeriesGridSectionModule from "./SeriesGridSection";
import {
  resetBookshelfUiState,
  useBookshelfUiStateStore,
} from "./bookshelfUiStateStore";
import { useLocalReaderSessionStore } from "../reader/localReaderSessionStore";
import {
  resetReaderNavigationIntent,
  useReaderNavigationIntentStore,
} from "../reader/readerNavigationIntentStore";

const {
  Default,
  LibraryEntrance,
  LibraryEntranceWithBookmarks,
  WithSeriesGrid,
  EmptyWing,
  WithCoverExtraction,
  OfflineCachedSeries,
  Unauthenticated,
  NoDriveRoots,
  DragActive,
  UnsupportedExtensionError,
  WithRecentHistory,
  WithActiveFilter,
  WithFilterEmptyState,
  WithSearchModalOpen,
  WithWingDirectory,
  WithWingSubBay,
  WithWingActiveFilter,
  WithCollections,
  WithBrokenSmartCollection,
  WithCollectionManagerOpen,
  WithBookPulloutPreview,
  WithWarpHighlight,
  EntranceWithSecretModeOn,
  StorageDatabaseError,
  StorageMigrationError,
  CloudBackupRecoveryBannerVisible,
} = composeStories(stories);

interface Deferred<T> {
  readonly promise: Promise<T>;
  readonly resolve: (value: T) => void;
  readonly reject: (reason?: unknown) => void;
}

function createDeferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function flushMicrotasks(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

function createSampleHistoryItem(
  overrides: Partial<LocalReadingHistoryItem> = {},
): LocalReadingHistoryItem {
  return {
    targetKey: "local:sample-comic.cbz:1024",
    rawFileName: "sample-comic.cbz",
    fileSize: 1024,
    currentPageIndex: 3,
    totalPageCount: 20,
    readStatus: "reading",
    spreadPageOffset: 0,
    lastReadAt: 1_730_000_000_000,
    ...overrides,
  };
}

function createSampleSeriesRecord(
  overrides: Partial<SeriesRecord> = {},
): SeriesRecord {
  return {
    id: "series-1",
    title: "葬送のフリーレン",
    titleReading: "そうそうのふりーれん",
    authors: ["山田鐘人"],
    publisher: "",
    label: "",
    tags: [],
    synopsis: "",
    publicationStatus: "unknown",
    knownTotalVolumes: null,
    externalIds: {},
    metadataStatus: "pending",
    sourceTitleKeys: ["葬送のフリーレン"],
    metadataLocked: false,
    representativeVolumeId: null,
    readerPresetJson: null,
    lastReadAt: null,
    addedAt: 1_730_000_000_000,
    updatedAt: 1_730_000_000_000,
    deletedAt: null,
    ...overrides,
  };
}

function createSampleVolumeRecord(
  overrides: Partial<VolumeRecord> = {},
): VolumeRecord {
  return {
    id: "vol-1",
    seriesId: "series-1",
    volumeNumber: 1,
    volumeLabel: "第1巻",
    rawFileName: "葬送のフリーレン 01.cbz",
    driveFileId: "drive-vol-1",
    parentFolderId: "folder-1",
    rootFolderId: "root-1",
    fileSize: 30_000_000,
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

function createMockReadingProgressRepo(
  overrides: Partial<ReadingProgressRepository> = {},
): ReadingProgressRepository {
  return {
    get: vi.fn(async () => null),
    put: vi.fn(async () => undefined),
    delete: vi.fn(async () => undefined),
    listByVolumeIds: vi.fn(async () => new Map()),
    listRecentLocal: vi.fn(async () => []),
    clearLocal: vi.fn(async () => undefined),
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

function createMockDriveSyncRootsRepo(
  overrides: Partial<DriveSyncRootsRepository> = {},
): DriveSyncRootsRepository {
  return {
    listActive: vi.fn(async () => []),
    countEnabled: vi.fn(async () => 0),
    upsertRoot: vi.fn(),
    setEnabled: vi.fn(async () => null),
    setMetadataFetchEnabled: vi.fn(async () => null),
    setSecret: vi.fn(async () => null),
    updateWingSettings: vi.fn(async () => null),
    removeRoot: vi.fn(async () => undefined),
    ...overrides,
  };
}

function createMockSeriesRepo(
  overrides: Partial<SeriesRepository> = {},
): SeriesRepository {
  return {
    getById: vi.fn(async () => null),
    listActive: vi.fn(async () => []),
    findOrCreateByParsedTitle: vi.fn(),
    mergeAuthorsIfUnlocked: vi.fn(async () => null),
    updateLastReadAt: vi.fn(async () => null),
    applyAutoEnrichedMetadata: vi.fn(async () => null),
    applyMetadataCandidate: vi.fn(async () => null),
    updateManualMetadata: vi.fn(async () => null),
    setMetadataLocked: vi.fn(async () => null),
    setRepresentativeVolumeId: vi.fn(async () => null),
    setReaderPreset: vi.fn(async () => null),
    resetNotFoundMetadataToPending: vi.fn(async () => 0),
    ...overrides,
  };
}

function createMockVolumesRepo(
  overrides: Partial<VolumesRepository> = {},
): VolumesRepository {
  return {
    getById: vi.fn(async () => null),
    getByDriveFileId: vi.fn(async () => null),
    listBySeriesId: vi.fn(async () => []),
    listVisibleByEnabledRoots: vi.fn(async () => []),
    listByRootFolderIds: vi.fn(async () => []),
    upsertFromDriveSync: vi.fn(),
    markTrashedByDriveFileIds: vi.fn(async () => 0),
    saveCoverReady: vi.fn(async () => null),
    saveCoverError: vi.fn(async () => null),
    resetErrorCoversToPending: vi.fn(async () => []),
    updateCoverSettings: vi.fn(async () => []),
    resetSeriesCoversToPending: vi.fn(async () => []),
    applyRestoredCoversBatch: vi.fn(async () => []),
    clearCoverBlobsByRootFolderId: vi.fn(async () => 0),
    clearAllCoverBlobs: vi.fn(async () => 0),
    ...overrides,
  };
}

function createMockDriveSyncMetaRepo(
  overrides: Partial<DriveSyncMetaRepository> = {},
): DriveSyncMetaRepository {
  return {
    getSyncState: vi.fn(async () => ({
      startPageToken: null,
      lastDriveSyncAt: null,
      syncedRootFolderIds: [],
      syncedFolderIds: null,
    })),
    saveSyncState: vi.fn(async (state) => state),
    clearSyncState: vi.fn(async () => undefined),
    ...overrides,
  };
}

function createMockDriveSyncEngine(
  overrides: Partial<DriveSyncEngine> = {},
): DriveSyncEngine {
  return {
    sync: vi.fn(async () => ({
      mode: "incremental" as const,
      scannedRoots: 1,
      upsertedVolumes: 2,
      trashedVolumes: 0,
      invalidatedZipCaches: 0,
      syncedAt: Date.UTC(2026, 10, 25, 12, 30, 0),
    })),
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

function createMockCollectionsRepo(
  overrides: Partial<CollectionsRepository> = {},
): CollectionsRepository {
  return {
    listActiveCollections: vi.fn(async () => []),
    createManualCollection: vi.fn(),
    createSmartCollection: vi.fn(),
    renameCollection: vi.fn(async () => null),
    updateSmartCollectionFilter: vi.fn(async () => null),
    moveCollectionOrder: vi.fn(async () => false),
    softDeleteCollection: vi.fn(async () => false),
    listActiveMemberships: vi.fn(async () => []),
    listCollectionIdsBySeriesId: vi.fn(async () => []),
    setSeriesCollections: vi.fn(async () => []),
    ...overrides,
  };
}

function createMockBookmarksRepo(
  overrides: Partial<BookmarksRepository> = {},
): BookmarksRepository {
  return {
    listByVolumeId: vi.fn(async () => []),
    listActive: vi.fn(async () => []),
    upsertBookmark: vi.fn(),
    softDeleteBookmark: vi.fn(async () => false),
    ...overrides,
  };
}

function TestServiceProvider({ children, ...props }: ServiceProviderProps) {
  const defaultsRef = useRef<{
    readingProgressRepo: ReadingProgressRepository;
    googleAuthBridge: GoogleAuthBridge;
    driveSyncRootsRepo: DriveSyncRootsRepository;
    seriesRepo: SeriesRepository;
    volumesRepo: VolumesRepository;
    bookmarksRepo: BookmarksRepository;
    collectionsRepo: CollectionsRepository;
    driveSyncMetaRepo: DriveSyncMetaRepository;
    driveSyncEngine: DriveSyncEngine;
    coverExtractionScheduler: CoverExtractionScheduler;
    metadataEnrichmentScheduler: MetadataEnrichmentScheduler;
    driveAppDataClient: DriveAppDataClient;
    cloudBackupScheduler: CloudBackupScheduler;
    coverBackupScheduler: CoverBackupScheduler;
  } | null>(null);
  if (defaultsRef.current === null) {
    defaultsRef.current = {
      readingProgressRepo: createMockReadingProgressRepo(),
      googleAuthBridge: createMockGoogleAuthBridge(),
      driveSyncRootsRepo: createMockDriveSyncRootsRepo(),
      seriesRepo: createMockSeriesRepo(),
      volumesRepo: createMockVolumesRepo(),
      bookmarksRepo: createMockBookmarksRepo(),
      collectionsRepo: createMockCollectionsRepo(),
      driveSyncMetaRepo: createMockDriveSyncMetaRepo(),
      driveSyncEngine: createMockDriveSyncEngine(),
      coverExtractionScheduler: createMockCoverExtractionScheduler(),
      metadataEnrichmentScheduler: createMockMetadataEnrichmentScheduler(),
      driveAppDataClient: {
        listBackups: vi.fn(async () => []),
        uploadBackup: vi.fn(),
        downloadBackup: vi.fn(async () => new Uint8Array()),
        deleteBackup: vi.fn(async () => undefined),
        listCoverFiles: vi.fn(async () => []),
        uploadCoverFile: vi.fn(),
        downloadCoverFile: vi.fn(async () => new Uint8Array()),
        deleteCoverFile: vi.fn(async () => undefined),
      },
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
      },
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
      },
    };
  }
  const defaults = defaultsRef.current;

  return (
    <ServiceProvider
      readingProgressRepo={
        props.readingProgressRepo ?? defaults.readingProgressRepo
      }
      googleAuthBridge={props.googleAuthBridge ?? defaults.googleAuthBridge}
      driveSyncRootsRepo={
        props.driveSyncRootsRepo ?? defaults.driveSyncRootsRepo
      }
      seriesRepo={props.seriesRepo ?? defaults.seriesRepo}
      volumesRepo={props.volumesRepo ?? defaults.volumesRepo}
      bookmarksRepo={props.bookmarksRepo ?? defaults.bookmarksRepo}
      collectionsRepo={props.collectionsRepo ?? defaults.collectionsRepo}
      driveSyncMetaRepo={props.driveSyncMetaRepo ?? defaults.driveSyncMetaRepo}
      driveSyncEngine={props.driveSyncEngine ?? defaults.driveSyncEngine}
      coverExtractionScheduler={
        props.coverExtractionScheduler ?? defaults.coverExtractionScheduler
      }
      metadataEnrichmentScheduler={
        props.metadataEnrichmentScheduler ??
        defaults.metadataEnrichmentScheduler
      }
      driveAppDataClient={
        props.driveAppDataClient ?? defaults.driveAppDataClient
      }
      cloudBackupScheduler={
        props.cloudBackupScheduler ?? defaults.cloudBackupScheduler
      }
      coverBackupScheduler={
        props.coverBackupScheduler ?? defaults.coverBackupScheduler
      }
      {...props}
    >
      {children}
    </ServiceProvider>
  );
}

describe("BookshelfPage", () => {
  const originalClipboardDescriptor = Object.getOwnPropertyDescriptor(
    navigator,
    "clipboard",
  );
  const originalUrl = `${window.location.pathname}${window.location.search}${window.location.hash}`;

  let headerSpy: MockInstance<typeof BookshelfHeaderModule.BookshelfHeader>;
  let driveBannerSpy: MockInstance<
    typeof DriveSetupBannerModule.DriveSetupBanner
  >;
  let recoveryBannerSpy: MockInstance<
    typeof CloudBackupRecoveryBannerModule.CloudBackupRecoveryBanner
  >;
  let collectionBarSpy: MockInstance<
    typeof BookshelfCollectionBarModule.BookshelfCollectionBar
  >;
  let collectionManagerSpy: MockInstance<
    typeof CollectionManagerModalModule.CollectionManagerModal
  >;
  let toolbarSpy: MockInstance<typeof BookshelfToolbarModule.BookshelfToolbar>;
  let wingStatusStripSpy: MockInstance<
    typeof BookshelfWingStatusStripModule.BookshelfWingStatusStrip
  >;
  let searchModalSpy: MockInstance<
    typeof BookshelfSearchModalModule.BookshelfSearchModal
  >;
  let seriesGridSpy: MockInstance<
    typeof SeriesGridSectionModule.SeriesGridSection
  >;
  let driveEmptySpy: MockInstance<
    typeof DriveSyncEmptyStateModule.DriveSyncEmptyState
  >;
  let breadcrumbSpy: MockInstance<
    typeof LibraryBreadcrumbBarModule.LibraryBreadcrumbBar
  >;
  let neighborNavSpy: MockInstance<
    typeof LibraryNeighborNavBarModule.LibraryNeighborNavBar
  >;
  let kineticStageSpy: MockInstance<
    typeof LibraryKineticStageModule.LibraryKineticStage
  >;
  let landscapeSidebarSpy: MockInstance<
    typeof LibraryLandscapeSidebarModule.LibraryLandscapeSidebar
  >;
  let quickRailSpy: MockInstance<
    typeof LibraryQuickRailModule.LibraryQuickRail
  >;
  let localArchiveCardSpy: MockInstance<
    typeof LibraryLocalArchiveCardModule.LibraryLocalArchiveCard
  >;
  let bookmarkShelfSpy: MockInstance<
    typeof LibraryBookmarkShelfSectionModule.LibraryBookmarkShelfSection
  >;
  let quickResumeBarSpy: MockInstance<
    typeof LibraryQuickResumeBarModule.LibraryQuickResumeBar
  >;
  let wingGateListSpy: MockInstance<
    typeof LibraryWingGateListModule.LibraryWingGateList
  >;
  let emptyStateSpy: MockInstance<
    typeof LocalArchiveEmptyStateModule.LocalArchiveEmptyState
  >;
  let recentHistorySpy: MockInstance<
    typeof RecentLocalHistorySectionModule.RecentLocalHistorySection
  >;
  let bookPulloutPreviewSpy: MockInstance<
    typeof BookPulloutPreviewModalModule.BookPulloutPreviewModal
  >;
  let viewportObserverSpy: MockInstance<
    typeof ViewportObserverModule.useViewportVolumeObserver
  >;

  beforeEach(async () => {
    await resetTestDb();
    diagnosticLogger.clear();
    useLocalReaderSessionStore.setState({ session: null });
    resetReaderNavigationIntent();
    resetBookshelfUiState();
    resetDriveSyncState();
    resetCoverExtractionState();
    resetSecretModeState();
    resetStorageHealthState();
    resetCloudBackupState();
    resetSettingsNavigationIntent();
    window.history.replaceState(null, "", "/");

    headerSpy = vi
      .spyOn(BookshelfHeaderModule, "BookshelfHeader")
      .mockImplementation(() => null);
    driveBannerSpy = vi
      .spyOn(DriveSetupBannerModule, "DriveSetupBanner")
      .mockImplementation(() => null);
    recoveryBannerSpy = vi
      .spyOn(CloudBackupRecoveryBannerModule, "CloudBackupRecoveryBanner")
      .mockImplementation(() => null);
    collectionBarSpy = vi
      .spyOn(BookshelfCollectionBarModule, "BookshelfCollectionBar")
      .mockImplementation(() => null);
    collectionManagerSpy = vi
      .spyOn(CollectionManagerModalModule, "CollectionManagerModal")
      .mockImplementation(() => null);
    toolbarSpy = vi
      .spyOn(BookshelfToolbarModule, "BookshelfToolbar")
      .mockImplementation(() => null);
    wingStatusStripSpy = vi
      .spyOn(BookshelfWingStatusStripModule, "BookshelfWingStatusStrip")
      .mockImplementation(() => null);
    searchModalSpy = vi
      .spyOn(BookshelfSearchModalModule, "BookshelfSearchModal")
      .mockImplementation(() => null);
    seriesGridSpy = vi
      .spyOn(SeriesGridSectionModule, "SeriesGridSection")
      .mockImplementation(() => null);
    driveEmptySpy = vi
      .spyOn(DriveSyncEmptyStateModule, "DriveSyncEmptyState")
      .mockImplementation(() => null);
    breadcrumbSpy = vi
      .spyOn(LibraryBreadcrumbBarModule, "LibraryBreadcrumbBar")
      .mockImplementation(() => null);
    neighborNavSpy = vi
      .spyOn(LibraryNeighborNavBarModule, "LibraryNeighborNavBar")
      .mockImplementation(() => null);
    kineticStageSpy = vi
      .spyOn(LibraryKineticStageModule, "LibraryKineticStage")
      .mockImplementation(() => null);
    landscapeSidebarSpy = vi
      .spyOn(LibraryLandscapeSidebarModule, "LibraryLandscapeSidebar")
      .mockImplementation(() => null);
    quickRailSpy = vi
      .spyOn(LibraryQuickRailModule, "LibraryQuickRail")
      .mockImplementation(() => null);
    localArchiveCardSpy = vi
      .spyOn(LibraryLocalArchiveCardModule, "LibraryLocalArchiveCard")
      .mockImplementation(() => null);
    bookmarkShelfSpy = vi
      .spyOn(LibraryBookmarkShelfSectionModule, "LibraryBookmarkShelfSection")
      .mockImplementation(() => null);
    quickResumeBarSpy = vi
      .spyOn(LibraryQuickResumeBarModule, "LibraryQuickResumeBar")
      .mockImplementation(() => null);
    wingGateListSpy = vi
      .spyOn(LibraryWingGateListModule, "LibraryWingGateList")
      .mockImplementation(() => null);
    emptyStateSpy = vi
      .spyOn(LocalArchiveEmptyStateModule, "LocalArchiveEmptyState")
      .mockImplementation(() => null);
    recentHistorySpy = vi
      .spyOn(RecentLocalHistorySectionModule, "RecentLocalHistorySection")
      .mockImplementation(() => null);
    bookPulloutPreviewSpy = vi
      .spyOn(BookPulloutPreviewModalModule, "BookPulloutPreviewModal")
      .mockImplementation(() => null);
    viewportObserverSpy = vi.spyOn(
      ViewportObserverModule,
      "useViewportVolumeObserver",
    );
  });

  afterEach(async () => {
    cleanup();
    vi.restoreAllMocks();
    await resetTestDb();
    resetReaderNavigationIntent();
    resetBookshelfUiState();
    resetDriveSyncState();
    resetCoverExtractionState();
    resetStorageHealthState();
    resetCloudBackupState();
    resetSettingsNavigationIntent();
    window.history.replaceState(null, "", originalUrl || "/");
    if (originalClipboardDescriptor) {
      Object.defineProperty(
        navigator,
        "clipboard",
        originalClipboardDescriptor,
      );
    } else {
      Reflect.deleteProperty(navigator, "clipboard");
    }
  });

  const getLatestHeaderProps =
    (): BookshelfHeaderModule.BookshelfHeaderProps => {
      const lastCall = headerSpy.mock.calls.at(-1);
      expect(lastCall).toBeDefined();
      return lastCall![0] as BookshelfHeaderModule.BookshelfHeaderProps;
    };

  const getLatestLandscapeSidebarProps =
    (): LibraryLandscapeSidebarModule.LibraryLandscapeSidebarProps => {
      const lastCall = landscapeSidebarSpy.mock.calls.at(-1);
      expect(lastCall).toBeDefined();
      return lastCall![0] as LibraryLandscapeSidebarModule.LibraryLandscapeSidebarProps;
    };

  const getLatestDriveBannerProps =
    (): DriveSetupBannerModule.DriveSetupBannerProps => {
      const lastCall = driveBannerSpy.mock.calls.at(-1);
      expect(lastCall).toBeDefined();
      return lastCall![0] as DriveSetupBannerModule.DriveSetupBannerProps;
    };

  const getLatestRecoveryBannerProps =
    (): CloudBackupRecoveryBannerModule.CloudBackupRecoveryBannerProps => {
      const lastCall = recoveryBannerSpy.mock.calls.at(-1);
      expect(lastCall).toBeDefined();
      return lastCall![0] as CloudBackupRecoveryBannerModule.CloudBackupRecoveryBannerProps;
    };

  const getLatestCollectionBarProps =
    (): BookshelfCollectionBarModule.BookshelfCollectionBarProps => {
      const lastCall = collectionBarSpy.mock.calls.at(-1);
      expect(lastCall).toBeDefined();
      return lastCall![0] as BookshelfCollectionBarModule.BookshelfCollectionBarProps;
    };

  const getLatestCollectionManagerProps =
    (): CollectionManagerModalModule.CollectionManagerModalProps => {
      const lastCall = collectionManagerSpy.mock.calls.at(-1);
      expect(lastCall).toBeDefined();
      return lastCall![0] as CollectionManagerModalModule.CollectionManagerModalProps;
    };

  const getLatestToolbarProps =
    (): BookshelfToolbarModule.BookshelfToolbarProps => {
      const lastCall = toolbarSpy.mock.calls.at(-1);
      expect(lastCall).toBeDefined();
      return lastCall![0] as BookshelfToolbarModule.BookshelfToolbarProps;
    };

  const getLatestWingStatusStripProps =
    (): BookshelfWingStatusStripModule.BookshelfWingStatusStripProps => {
      const lastCall = wingStatusStripSpy.mock.calls.at(-1);
      expect(lastCall).toBeDefined();
      return lastCall![0] as BookshelfWingStatusStripModule.BookshelfWingStatusStripProps;
    };

  const getLatestSearchModalProps =
    (): BookshelfSearchModalModule.BookshelfSearchModalProps => {
      const lastCall = searchModalSpy.mock.calls.at(-1);
      expect(lastCall).toBeDefined();
      return lastCall![0] as BookshelfSearchModalModule.BookshelfSearchModalProps;
    };

  const getLatestSeriesGridProps =
    (): SeriesGridSectionModule.SeriesGridSectionProps => {
      const lastCall = seriesGridSpy.mock.calls.at(-1);
      expect(lastCall).toBeDefined();
      return lastCall![0] as SeriesGridSectionModule.SeriesGridSectionProps;
    };

  const getLatestDriveEmptyProps =
    (): DriveSyncEmptyStateModule.DriveSyncEmptyStateProps => {
      const lastCall = driveEmptySpy.mock.calls.at(-1);
      expect(lastCall).toBeDefined();
      return lastCall![0] as DriveSyncEmptyStateModule.DriveSyncEmptyStateProps;
    };

  const getLatestBreadcrumbProps =
    (): LibraryBreadcrumbBarModule.LibraryBreadcrumbBarProps => {
      const lastCall = breadcrumbSpy.mock.calls.at(-1);
      expect(lastCall).toBeDefined();
      return lastCall![0] as LibraryBreadcrumbBarModule.LibraryBreadcrumbBarProps;
    };

  const getLatestNeighborNavProps =
    (): LibraryNeighborNavBarModule.LibraryNeighborNavBarProps => {
      const lastCall = neighborNavSpy.mock.calls.at(-1);
      expect(lastCall).toBeDefined();
      return lastCall![0] as LibraryNeighborNavBarModule.LibraryNeighborNavBarProps;
    };

  const getLatestKineticStageProps =
    (): LibraryKineticStageModule.LibraryKineticStageProps => {
      const lastCall = kineticStageSpy.mock.calls.at(-1);
      expect(lastCall).toBeDefined();
      return lastCall![0] as LibraryKineticStageModule.LibraryKineticStageProps;
    };

  const getLatestBookPulloutPreviewProps =
    (): BookPulloutPreviewModalModule.BookPulloutPreviewModalProps => {
      const lastCall = bookPulloutPreviewSpy.mock.calls.at(-1);
      expect(lastCall).toBeDefined();
      return lastCall![0] as BookPulloutPreviewModalModule.BookPulloutPreviewModalProps;
    };

  const getLatestQuickRailProps =
    (): LibraryQuickRailModule.LibraryQuickRailProps => {
      const lastCall = quickRailSpy.mock.calls.at(-1);
      expect(lastCall).toBeDefined();
      return lastCall![0] as LibraryQuickRailModule.LibraryQuickRailProps;
    };

  const getActiveBooksStackItems = () => {
    const stageProps = getLatestKineticStageProps();
    const activeStack = stageProps.visibleStacks[stageProps.activeIndex];
    expect(activeStack?.kind).toBe("books");
    if (activeStack?.kind !== "books") {
      throw new Error("Expected active stack to be books");
    }
    return activeStack.items;
  };

  const getLatestLocalArchiveCardProps =
    (): LibraryLocalArchiveCardModule.LibraryLocalArchiveCardProps => {
      const lastCall = localArchiveCardSpy.mock.calls.at(-1);
      expect(lastCall).toBeDefined();
      return lastCall![0] as LibraryLocalArchiveCardModule.LibraryLocalArchiveCardProps;
    };

  const getLatestBookmarkShelfProps =
    (): LibraryBookmarkShelfSectionModule.LibraryBookmarkShelfSectionProps => {
      const lastCall = bookmarkShelfSpy.mock.calls.at(-1);
      expect(lastCall).toBeDefined();
      return lastCall![0] as LibraryBookmarkShelfSectionModule.LibraryBookmarkShelfSectionProps;
    };

  const getLatestQuickResumeBarProps =
    (): LibraryQuickResumeBarModule.LibraryQuickResumeBarProps => {
      const lastCall = quickResumeBarSpy.mock.calls.at(-1);
      expect(lastCall).toBeDefined();
      return lastCall![0] as LibraryQuickResumeBarModule.LibraryQuickResumeBarProps;
    };

  const getLatestWingGateListProps =
    (): LibraryWingGateListModule.LibraryWingGateListProps => {
      const lastCall = wingGateListSpy.mock.calls.at(-1);
      expect(lastCall).toBeDefined();
      return lastCall![0] as LibraryWingGateListModule.LibraryWingGateListProps;
    };

  const getLatestEmptyStateProps =
    (): LocalArchiveEmptyStateModule.LocalArchiveEmptyStateProps => {
      const lastCall = emptyStateSpy.mock.calls.at(-1);
      expect(lastCall).toBeDefined();
      return lastCall![0] as LocalArchiveEmptyStateModule.LocalArchiveEmptyStateProps;
    };

  const getLatestRecentHistoryProps =
    (): RecentLocalHistorySectionModule.RecentLocalHistorySectionProps => {
      const lastCall = recentHistorySpy.mock.calls.at(-1);
      expect(lastCall).toBeDefined();
      return lastCall![0] as RecentLocalHistorySectionModule.RecentLocalHistorySectionProps;
    };

  async function renderAndFlush(element: ReactElement) {
    let rendered!: ReturnType<typeof render>;
    await act(async () => {
      rendered = render(element);
      await flushMicrotasks();
    });
    return rendered;
  }

  async function renderWithProgressRepo(
    readingProgressRepo: ReadingProgressRepository,
    props: BookshelfPageProps = {},
  ) {
    return renderAndFlush(
      <TestServiceProvider readingProgressRepo={readingProgressRepo}>
        <RouterProvider initialPath="/">
          <BookshelfPage {...props} />
        </RouterProvider>
      </TestServiceProvider>,
    );
  }

  it("全ストーリーを描画し直下の子コンポーネントへ初期Propsを正しく渡すこと", async () => {
    const { unmount: unmountDefault } = await renderAndFlush(<Default />);
    expect(screen.getByRole("main")).toHaveClass("flex-col", "gap-6");
    expect(screen.getByRole("main")).toHaveAttribute(
      "data-drag-active",
      "false",
    );
    expect(screen.getByTestId("bookshelf-page")).toHaveAttribute(
      "data-wing-mode",
      "entrance",
    );
    expect(screen.getByTestId("bookshelf-page")).toHaveAttribute(
      "data-wing-theme",
      "amber",
    );
    expect(getLatestHeaderProps()).toEqual({
      showEntranceButton: false,
      onReturnToEntrance: expect.any(Function),
      canSync: true,
      isSyncing: false,
      canSearch: false,
      hasActiveFilter: false,
      onOpenSearch: expect.any(Function),
      searchButtonRef: expect.any(Object),
      onOpenSettings: expect.any(Function),
      onSyncDrive: expect.any(Function),
      canToggleSecretMode: false,
      onToggleSecretMode: expect.any(Function),
    });
    expect(getLatestDriveBannerProps()).toEqual({
      state: { kind: "ready" },
      onOpenSettings: expect.any(Function),
    });
    expect(getLatestDriveEmptyProps()).toEqual({
      isSyncing: false,
      isDragActive: false,
      onSyncDrive: expect.any(Function),
      onOpenLocalZip: expect.any(Function),
    });
    expect(emptyStateSpy).not.toHaveBeenCalled();
    expect(toolbarSpy).not.toHaveBeenCalled();
    expect(seriesGridSpy).not.toHaveBeenCalled();
    expect(breadcrumbSpy).not.toHaveBeenCalled();
    expect(getLatestSearchModalProps().isOpen).toBe(false);
    expect(getLatestRecentHistoryProps()).toEqual({
      items: [],
      onReopenLocalFile: expect.any(Function),
      onDeleteItem: expect.any(Function),
      onClearAll: expect.any(Function),
    });
    unmountDefault();

    const { unmount: unmountEntrance } = await renderAndFlush(
      <LibraryEntrance />,
    );
    expect(screen.getByTestId("library-entrance-view")).toBeInTheDocument();
    expect(getLatestHeaderProps().showEntranceButton).toBe(false);
    expect(getLatestBookmarkShelfProps().items).toEqual([]);
    expect(getLatestQuickResumeBarProps().item?.seriesId).toBe(
      "series-frieren",
    );
    expect(getLatestWingGateListProps()).toEqual(
      expect.objectContaining({
        totalSeriesCount: 3,
        totalVolumeCount: 32,
      }),
    );
    expect(getLatestWingGateListProps().items).toHaveLength(2);
    expect(getLatestLocalArchiveCardProps()).toEqual({
      isDragActive: false,
      onOpenLocalZip: expect.any(Function),
    });
    expect(getLatestRecentHistoryProps().items).toHaveLength(3);
    unmountEntrance();

    bookmarkShelfSpy.mockClear();
    quickResumeBarSpy.mockClear();
    const { unmount: unmountEntranceBookmarks } = await renderAndFlush(
      <LibraryEntranceWithBookmarks />,
    );
    expect(
      getLatestBookmarkShelfProps().items.map((i) => i.bookmark.id),
    ).toEqual(["bm-entrance-1", "bm-entrance-2"]);
    expect(getLatestQuickResumeBarProps().item?.seriesId).toBe(
      "series-frieren",
    );
    // LibraryBookmarkShelfSection は LibraryQuickResumeBar より先に描画されること
    expect(bookmarkShelfSpy.mock.invocationCallOrder[0]!).toBeLessThan(
      quickResumeBarSpy.mock.invocationCallOrder[0]!,
    );
    unmountEntranceBookmarks();

    const { unmount: unmountGrid } = await renderAndFlush(<WithSeriesGrid />);
    expect(screen.getByTestId("bookshelf-page")).toHaveAttribute(
      "data-wing-mode",
      "wing",
    );
    expect(screen.getByTestId("bookshelf-page")).toHaveAttribute(
      "data-wing-theme",
      "amber",
    );
    expect(getLatestHeaderProps().showEntranceButton).toBe(true);
    expect(getLatestHeaderProps().canSearch).toBe(true);
    expect(getLatestHeaderProps().hasActiveFilter).toBe(false);
    expect(getLatestBreadcrumbProps()).toEqual({
      mode: "wing",
      wingIcon: "📚",
      wingName: "マンガ本館",
      activeL1Title: "閲覧デスク",
      activeL2Title: undefined,
      onReturnToEntrance: expect.any(Function),
      onRiseToWingRoot: expect.any(Function),
      onRiseToL1: expect.any(Function),
      upLevelButtonRef: expect.any(Object),
    });
    expect(getLatestNeighborNavProps()).toEqual({
      prevTitle: null,
      nextTitle: "タイトル五十音書架",
      onStepPrev: expect.any(Function),
      onStepNext: expect.any(Function),
    });
    expect(getLatestWingStatusStripProps()).toEqual(
      expect.objectContaining({
        appliedFilter: EMPTY_BOOKSHELF_FILTER_CRITERIA,
        syncErrorMessage: null,
      }),
    );
    expect(getLatestKineticStageProps()).toEqual(
      expect.objectContaining({
        depth: 1,
        activeIndex: 0,
        sortOrder: "lastReadDesc",
        hasActiveFilter: false,
      }),
    );
    expect(getLatestKineticStageProps().visibleStacks).toHaveLength(6);
    expect(getLatestQuickRailProps().activeStackId).toBe("reading-desk");
    expect(getLatestQuickRailProps().items).toHaveLength(6);
    unmountGrid();

    const { unmount: unmountWingDir } = await renderAndFlush(
      <WithWingDirectory />,
    );
    expect(getLatestBreadcrumbProps().activeL1Title).toBe("ジャンル書架");
    expect(getLatestBreadcrumbProps().activeL2Title).toBeUndefined();
    expect(getLatestKineticStageProps().depth).toBe(1);
    expect(getLatestQuickRailProps().activeStackId).toBe("genre");
    unmountWingDir();

    const { unmount: unmountWingSubBay } = await renderAndFlush(
      <WithWingSubBay />,
    );
    expect(getLatestBreadcrumbProps().activeL1Title).toBe("ジャンル書架");
    expect(getLatestBreadcrumbProps().activeL2Title).toBe("ファンタジー");
    expect(getLatestKineticStageProps().depth).toBe(2);
    expect(getLatestQuickRailProps().activeStackId).toBe("genre:ファンタジー");
    unmountWingSubBay();

    const { unmount: unmountWingFilter } = await renderAndFlush(
      <WithWingActiveFilter />,
    );
    expect(getLatestHeaderProps().hasActiveFilter).toBe(true);
    expect(getLatestWingStatusStripProps().appliedFilter?.tags).toEqual([
      "ファンタジー",
    ]);
    expect(getLatestKineticStageProps().hasActiveFilter).toBe(true);
    unmountWingFilter();

    const { unmount: unmountEmptyWing } = await renderAndFlush(<EmptyWing />);
    expect(screen.getByTestId("bookshelf-page")).toHaveAttribute(
      "data-wing-theme",
      "emerald",
    );
    expect(getLatestBreadcrumbProps()).toEqual({
      mode: "wing",
      wingIcon: "🎨",
      wingName: "画集・特設館",
      onReturnToEntrance: expect.any(Function),
    });
    expect(getLatestDriveEmptyProps().isSyncing).toBe(false);
    unmountEmptyWing();

    const { unmount: unmountOffline } = await renderAndFlush(
      <OfflineCachedSeries />,
    );
    expect(getLatestDriveBannerProps().state).toEqual({
      kind: "unauthenticated",
    });
    expect(getLatestWingStatusStripProps().syncErrorMessage).toContain(
      "認証が切れました",
    );
    expect(getLatestKineticStageProps().visibleStacks[0]).toEqual(
      expect.objectContaining({
        id: "reading-desk",
        kind: "books",
      }),
    );
    unmountOffline();

    const { unmount: unmountUnauth } = await renderAndFlush(
      <Unauthenticated />,
    );
    expect(getLatestDriveBannerProps().state).toEqual({
      kind: "unauthenticated",
    });
    expect(getLatestEmptyStateProps()).toEqual({
      isDragActive: false,
      errorMessage: null,
      onOpenLocalZip: expect.any(Function),
    });
    unmountUnauth();

    const { unmount: unmountNoRoots } = await renderAndFlush(<NoDriveRoots />);
    expect(getLatestDriveBannerProps().state).toEqual({
      kind: "no-roots",
      email: "reader@example.com",
    });
    unmountNoRoots();

    const { unmount: unmountDrag } = await renderAndFlush(<DragActive />);
    expect(getLatestEmptyStateProps().isDragActive).toBe(true);
    expect(screen.getByRole("main")).toHaveAttribute(
      "data-drag-active",
      "true",
    );
    unmountDrag();

    const { unmount: unmountError } = await renderAndFlush(
      <UnsupportedExtensionError />,
    );
    expect(getLatestEmptyStateProps().errorMessage).toBe(
      "対応形式は .zip または .cbz ファイルのみです",
    );
    unmountError();

    const { unmount: unmountRecent } = await renderAndFlush(
      <WithRecentHistory />,
    );
    expect(getLatestRecentHistoryProps().items).toHaveLength(3);
    unmountRecent();

    const { unmount: unmountFiltered } = await renderAndFlush(
      <WithActiveFilter />,
    );
    expect(getLatestHeaderProps().hasActiveFilter).toBe(true);
    expect(getLatestHeaderProps().showEntranceButton).toBe(true);
    expect(getLatestBreadcrumbProps()).toEqual({
      mode: "all-filtered",
      onReturnToEntrance: expect.any(Function),
    });
    expect(getLatestToolbarProps()).toEqual(
      expect.objectContaining({
        seriesCount: 3,
        totalVolumeCount: 32,
        filteredSeriesCount: 2,
        filteredVolumeCount: 26,
        activeRoots: [
          {
            folderId: "root-1",
            folderName: "マンガ本棚",
            displayName: "マンガ本館",
            resolvedName: "マンガ本館",
            iconPreset: "manga",
            themePreset: "amber",
          },
          {
            folderId: "root-2",
            folderName: "SF・青年誌",
            displayName: "画集・特設館",
            resolvedName: "画集・特設館",
            iconPreset: "art",
            themePreset: "emerald",
          },
        ],
      }),
    );
    expect(getLatestSeriesGridProps().items.map((i) => i.seriesId)).toEqual([
      "series-frieren",
      "series-dungeon",
    ]);
    unmountFiltered();

    seriesGridSpy.mockClear();
    const { unmount: unmountFilterEmpty } = await renderAndFlush(
      <WithFilterEmptyState />,
    );
    expect(seriesGridSpy).not.toHaveBeenCalled();
    expect(
      screen.getByTestId("bookshelf-filter-empty-state"),
    ).toBeInTheDocument();
    expect(
      screen.getByTestId("bookshelf-filter-empty-clear-button"),
    ).toBeInTheDocument();
    unmountFilterEmpty();

    const { unmount: unmountSearchModal } = await renderAndFlush(
      <WithSearchModalOpen />,
    );
    expect(getLatestSearchModalProps()).toEqual(
      expect.objectContaining({
        isOpen: true,
        totalSeriesCount: 3,
        activeRoots: [
          {
            folderId: "root-1",
            folderName: "マンガ本棚",
            displayName: "マンガ本館",
            resolvedName: "マンガ本館",
            iconPreset: "manga",
            themePreset: "amber",
          },
          {
            folderId: "root-2",
            folderName: "SF・青年誌",
            displayName: "画集・特設館",
            resolvedName: "画集・特設館",
            iconPreset: "art",
            themePreset: "emerald",
          },
        ],
        availableTags: ["SF", "グルメ", "ファンタジー", "冒険"],
      }),
    );
    expect(
      getLatestSearchModalProps().matchedItems.map((i) => i.seriesId),
    ).toEqual(["series-frieren"]);
    expect(
      screen.getByTestId("bookshelf-main-content").hasAttribute("inert"),
    ).toBe(true);
    unmountSearchModal();
  });

  it("L0ローカル書庫カードおよび空本棚カードのonOpenLocalZipからSAF互換input要素のclickが呼ばれること (AC-BS-01)", async () => {
    const { unmount } = await renderAndFlush(<Unauthenticated />);

    const input = screen.getByTestId(
      "local-zip-file-input",
    ) as HTMLInputElement;
    expect(input).toHaveAttribute("type", "file");
    expect(input).toHaveAttribute(
      "accept",
      ".zip,.cbz,application/zip,application/x-zip-compressed,application/x-cbz,application/octet-stream",
    );
    expect(input).toHaveClass("hidden");

    const clickSpy = vi.spyOn(input, "click").mockImplementation(() => {});

    act(() => {
      getLatestEmptyStateProps().onOpenLocalZip();
    });
    expect(clickSpy).toHaveBeenCalledTimes(1);
    unmount();

    await renderAndFlush(<LibraryEntrance />);
    const entranceInput = screen.getByTestId(
      "local-zip-file-input",
    ) as HTMLInputElement;
    const entranceClickSpy = vi
      .spyOn(entranceInput, "click")
      .mockImplementation(() => {});
    act(() => {
      getLatestLocalArchiveCardProps().onOpenLocalZip();
    });
    expect(entranceClickSpy).toHaveBeenCalledTimes(1);
  });

  it("有効な.zip/.cbzファイル選択でセッション格納・エラー解除・/read/local遷移とinput値リセットを行うこと (AC-BS-01, AC-BS-04)", async () => {
    await renderAndFlush(<UnsupportedExtensionError />);
    expect(getLatestEmptyStateProps().errorMessage).not.toBeNull();

    const input = screen.getByTestId(
      "local-zip-file-input",
    ) as HTMLInputElement;
    const valueSetterSpy = vi.spyOn(input, "value", "set");

    const cbzFile = new File(["cbz-bytes"], "Sample-Comic.CBZ", {
      type: "application/x-cbz",
    });

    fireEvent.change(input, { target: { files: [cbzFile] } });

    expect(valueSetterSpy).toHaveBeenCalledWith("");
    expect(getLatestEmptyStateProps().errorMessage).toBeNull();
    expect(useLocalReaderSessionStore.getState().session).toEqual({
      file: cbzFile,
      fileName: "Sample-Comic.CBZ",
      fileSize: cbzFile.size,
    });
    expect(window.location.pathname).toBe("/read/local");
  });

  it("大文字小文字を問わず.zipファイルでも有効として/read/localへ遷移し、空選択では何もしないこと (AC-BS-04)", async () => {
    await renderAndFlush(<Default />);
    const input = screen.getByTestId(
      "local-zip-file-input",
    ) as HTMLInputElement;

    // キャンセル（ファイル未選択・files null）時は状態変化なし
    fireEvent.change(input, { target: { files: null } });
    fireEvent.change(input, { target: { files: [] } });
    expect(useLocalReaderSessionStore.getState().session).toBeNull();
    expect(window.location.pathname).toBe("/");

    // .ZIP 選択時は遷移
    const zipFile = new File(["zip-bytes"], "archive.ZIP", {
      type: "application/zip",
    });
    fireEvent.change(input, { target: { files: [zipFile] } });
    expect(useLocalReaderSessionStore.getState().session?.fileName).toBe(
      "archive.ZIP",
    );
    expect(window.location.pathname).toBe("/read/local");
  });

  it("非対応拡張子のファイル選択時は遷移せずエラーメッセージ設定と警告ログ記録を行うこと (AC-BS-03)", async () => {
    await renderAndFlush(<Unauthenticated />);
    const input = screen.getByTestId("local-zip-file-input");

    const pdfFile = new File(["pdf"], "document.pdf", {
      type: "application/pdf",
    });
    fireEvent.change(input, { target: { files: [pdfFile] } });

    expect(useLocalReaderSessionStore.getState().session).toBeNull();
    expect(window.location.pathname).toBe("/");
    expect(getLatestEmptyStateProps().errorMessage).toBe(
      "対応形式は .zip または .cbz ファイルのみです",
    );
    expect(diagnosticLogger.getEntries()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          level: "warn",
          scope: "bookshelf",
          detail: "document.pdf",
        }),
      ]),
    );
  });

  it("ドラッグ＆ドロップ操作でisDragActive制御・関連ターゲット判定・ファイル検証を行うこと (AC-BS-02, AC-BS-03, AC-BS-04)", async () => {
    await renderAndFlush(<Unauthenticated />);
    const main = screen.getByRole("main");
    const innerInput = screen.getByTestId("local-zip-file-input");

    // dragOver で preventDefault + isDragActive=true
    const dragOverEvent = new Event("dragover", {
      bubbles: true,
      cancelable: true,
    });
    fireEvent(main, dragOverEvent);
    expect(dragOverEvent.defaultPrevented).toBe(true);
    expect(getLatestEmptyStateProps().isDragActive).toBe(true);

    // 子要素への dragLeave では isDragActive を解除しない
    const dragLeaveToChildEvent = new Event("dragleave", {
      bubbles: true,
      cancelable: true,
    });
    Object.defineProperty(dragLeaveToChildEvent, "relatedTarget", {
      value: innerInput,
    });
    fireEvent(main, dragLeaveToChildEvent);
    expect(getLatestEmptyStateProps().isDragActive).toBe(true);

    // 領域外（relatedTarget: null）への dragLeave で isDragActive=false
    const dragLeaveOutsideEvent = new Event("dragleave", {
      bubbles: true,
      cancelable: true,
    });
    Object.defineProperty(dragLeaveOutsideEvent, "relatedTarget", {
      value: null,
    });
    fireEvent(main, dragLeaveOutsideEvent);
    expect(getLatestEmptyStateProps().isDragActive).toBe(false);

    // drop（files 不在 / 空）で isDragActive=false のまま遷移しない
    fireEvent.dragOver(main);
    expect(getLatestEmptyStateProps().isDragActive).toBe(true);
    const missingFilesDropEvent = new Event("drop", {
      bubbles: true,
      cancelable: true,
    });
    Object.defineProperty(missingFilesDropEvent, "dataTransfer", {
      value: {},
    });
    fireEvent(main, missingFilesDropEvent);
    expect(getLatestEmptyStateProps().isDragActive).toBe(false);
    expect(window.location.pathname).toBe("/");

    fireEvent.dragOver(main);
    const emptyDropEvent = new Event("drop", {
      bubbles: true,
      cancelable: true,
    });
    Object.defineProperty(emptyDropEvent, "dataTransfer", {
      value: { files: [] },
    });
    fireEvent(main, emptyDropEvent);
    expect(emptyDropEvent.defaultPrevented).toBe(true);
    expect(getLatestEmptyStateProps().isDragActive).toBe(false);
    expect(window.location.pathname).toBe("/");

    // drop（非対応拡張子）でエラー表示
    const badDropEvent = new Event("drop", {
      bubbles: true,
      cancelable: true,
    });
    Object.defineProperty(badDropEvent, "dataTransfer", {
      value: {
        files: [new File(["png"], "cover.png", { type: "image/png" })],
      },
    });
    fireEvent(main, badDropEvent);
    expect(getLatestEmptyStateProps().errorMessage).toBe(
      "対応形式は .zip または .cbz ファイルのみです",
    );
    expect(window.location.pathname).toBe("/");

    // drop（有効 .zip）でセッション保存＆/read/local遷移
    const validZip = new File(["zip"], "manga-vol1.zip", {
      type: "application/zip",
    });
    const validDropEvent = new Event("drop", {
      bubbles: true,
      cancelable: true,
    });
    Object.defineProperty(validDropEvent, "dataTransfer", {
      value: { files: [validZip] },
    });
    fireEvent(main, validDropEvent);
    expect(useLocalReaderSessionStore.getState().session?.file).toBe(validZip);
    expect(window.location.pathname).toBe("/read/local");
  });

  it("マウント時にlistRecentLocal(10)で閲覧履歴を読み込み、initialRecentHistory指定時スキップ・失敗時warn・アンマウント時無視すること (AC-BS-06)", async () => {
    // 1. 通常マウント成功
    const loadedItems = [
      createSampleHistoryItem({
        targetKey: "local:book1.cbz:100",
        rawFileName: "book1.cbz",
      }),
      createSampleHistoryItem({
        targetKey: "local:book2.zip:200",
        rawFileName: "book2.zip",
        readStatus: "completed",
      }),
    ];
    const repoOk = createMockReadingProgressRepo({
      listRecentLocal: vi.fn(async () => loadedItems),
    });
    const { unmount: unmountOk } = await renderWithProgressRepo(repoOk);
    expect(repoOk.listRecentLocal).toHaveBeenCalledWith(
      RECENT_LOCAL_HISTORY_DEFAULT_LIMIT,
    );
    expect(getLatestRecentHistoryProps().items).toEqual(loadedItems);
    unmountOk();

    // 2. initialRecentHistory 指定時は listRecentLocal を呼ばず即反映
    const snapshotItems = [
      createSampleHistoryItem({ targetKey: "local:snap.cbz:50" }),
    ];
    const repoSkipped = createMockReadingProgressRepo();
    const { unmount: unmountSnap } = await renderWithProgressRepo(repoSkipped, {
      initialRecentHistory: snapshotItems,
    });
    expect(repoSkipped.listRecentLocal).not.toHaveBeenCalled();
    expect(getLatestRecentHistoryProps().items).toEqual(snapshotItems);
    unmountSnap();

    // 3. listRecentLocal 失敗時 (Error & non-Error): warn ログのみ記録し空維持
    const repoErr1 = createMockReadingProgressRepo({
      listRecentLocal: vi.fn(async () => {
        throw new Error("load failed error");
      }),
    });
    const { unmount: unmountErr1 } = await renderWithProgressRepo(repoErr1);
    expect(getLatestRecentHistoryProps().items).toEqual([]);
    expect(diagnosticLogger.getEntries()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          level: "warn",
          scope: "bookshelf",
          detail: "load failed error",
        }),
      ]),
    );
    unmountErr1();

    diagnosticLogger.clear();
    const repoErr2 = createMockReadingProgressRepo({
      listRecentLocal: vi.fn(async () => {
        throw "raw load failure";
      }),
    });
    const { unmount: unmountErr2 } = await renderWithProgressRepo(repoErr2);
    expect(diagnosticLogger.getEntries()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          level: "warn",
          scope: "bookshelf",
          detail: "raw load failure",
        }),
      ]),
    );
    unmountErr2();

    // 4. アンマウント後の resolve / reject を無視する
    diagnosticLogger.clear();
    const staleResolve = createDeferred<readonly LocalReadingHistoryItem[]>();
    const repoStale1 = createMockReadingProgressRepo({
      listRecentLocal: vi.fn(() => staleResolve.promise),
    });
    const { unmount: unmountStale1 } = render(
      <TestServiceProvider readingProgressRepo={repoStale1}>
        <RouterProvider initialPath="/">
          <BookshelfPage />
        </RouterProvider>
      </TestServiceProvider>,
    );
    unmountStale1();
    await act(async () => {
      staleResolve.resolve(loadedItems);
      await flushMicrotasks();
    });
    expect(diagnosticLogger.getEntries()).toEqual([]);

    const staleReject = createDeferred<readonly LocalReadingHistoryItem[]>();
    const repoStale2 = createMockReadingProgressRepo({
      listRecentLocal: vi.fn(() => staleReject.promise),
    });
    const { unmount: unmountStale2 } = render(
      <TestServiceProvider readingProgressRepo={repoStale2}>
        <RouterProvider initialPath="/">
          <BookshelfPage />
        </RouterProvider>
      </TestServiceProvider>,
    );
    unmountStale2();
    await act(async () => {
      staleReject.reject(new Error("late load reject"));
      await flushMicrotasks();
    });
    expect(diagnosticLogger.getEntries()).toEqual([]);
  });

  it("履歴再選択・個別削除・一括クリアが動作し、失敗時warnおよびアンマウント後完了無視を行うこと (AC-BS-06)", async () => {
    const itemA = createSampleHistoryItem({
      targetKey: "local:book-a.cbz:100",
      rawFileName: "book-a.cbz",
    });
    const itemB = createSampleHistoryItem({
      targetKey: "local:book-b.zip:200",
      rawFileName: "book-b.zip",
    });
    const repo = createMockReadingProgressRepo();
    const { unmount: unmountMain } = await renderWithProgressRepo(repo, {
      initialRecentHistory: [itemA, itemB],
    });

    // onReopenLocalFile -> ファイルピッカー起動
    const input = screen.getByTestId(
      "local-zip-file-input",
    ) as HTMLInputElement;
    const clickSpy = vi.spyOn(input, "click").mockImplementation(() => {});
    act(() => {
      getLatestRecentHistoryProps().onReopenLocalFile();
    });
    expect(clickSpy).toHaveBeenCalledTimes(1);

    // onDeleteItem 成功 -> 対象アイテムのみ除外
    await act(async () => {
      await getLatestRecentHistoryProps().onDeleteItem(itemA.targetKey);
    });
    expect(repo.delete).toHaveBeenCalledWith(itemA.targetKey);
    expect(getLatestRecentHistoryProps().items).toEqual([itemB]);

    // onDeleteItem 失敗 (Error / non-Error) -> 項目維持 + warn
    vi.mocked(repo.delete).mockRejectedValueOnce(new Error("delete err"));
    await act(async () => {
      await getLatestRecentHistoryProps().onDeleteItem(itemB.targetKey);
    });
    expect(getLatestRecentHistoryProps().items).toEqual([itemB]);
    expect(diagnosticLogger.getEntries()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          level: "warn",
          scope: "bookshelf",
          detail: expect.stringContaining("delete err"),
        }),
      ]),
    );

    vi.mocked(repo.delete).mockRejectedValueOnce("raw delete failure");
    await act(async () => {
      await getLatestRecentHistoryProps().onDeleteItem(itemB.targetKey);
    });
    expect(diagnosticLogger.getEntries()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          level: "warn",
          scope: "bookshelf",
          detail: expect.stringContaining("raw delete failure"),
        }),
      ]),
    );

    // onClearAll 失敗 (Error / non-Error) -> 項目維持 + warn
    vi.mocked(repo.clearLocal).mockRejectedValueOnce(new Error("clear err"));
    await act(async () => {
      await getLatestRecentHistoryProps().onClearAll();
    });
    expect(getLatestRecentHistoryProps().items).toEqual([itemB]);
    expect(diagnosticLogger.getEntries()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          level: "warn",
          scope: "bookshelf",
          detail: expect.stringContaining("clear err"),
        }),
      ]),
    );

    vi.mocked(repo.clearLocal).mockRejectedValueOnce("raw clear failure");
    await act(async () => {
      await getLatestRecentHistoryProps().onClearAll();
    });
    expect(diagnosticLogger.getEntries()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          level: "warn",
          scope: "bookshelf",
          detail: expect.stringContaining("raw clear failure"),
        }),
      ]),
    );

    // onClearAll 成功 -> []
    await act(async () => {
      await getLatestRecentHistoryProps().onClearAll();
    });
    expect(repo.clearLocal).toHaveBeenCalled();
    expect(getLatestRecentHistoryProps().items).toEqual([]);
    unmountMain();

    // delete / clearLocal のアンマウント後 resolve / reject 無視
    diagnosticLogger.clear();
    const deleteResolve = createDeferred<void>();
    const deleteReject = createDeferred<void>();
    const clearResolve = createDeferred<void>();
    const clearReject = createDeferred<void>();
    const staleRepo = createMockReadingProgressRepo({
      delete: vi
        .fn()
        .mockImplementationOnce(() => deleteResolve.promise)
        .mockImplementationOnce(() => deleteReject.promise),
      clearLocal: vi
        .fn()
        .mockImplementationOnce(() => clearResolve.promise)
        .mockImplementationOnce(() => clearReject.promise),
    });
    const { unmount: unmountStaleOps } = await renderWithProgressRepo(
      staleRepo,
      { initialRecentHistory: [itemA] },
    );
    const ops = getLatestRecentHistoryProps();
    const pendingDelete1 = ops.onDeleteItem(itemA.targetKey);
    const pendingDelete2 = ops.onDeleteItem(itemA.targetKey);
    const pendingClear1 = ops.onClearAll();
    const pendingClear2 = ops.onClearAll();
    unmountStaleOps();
    await act(async () => {
      deleteResolve.resolve(undefined);
      deleteReject.reject(new Error("late delete fail"));
      clearResolve.resolve(undefined);
      clearReject.reject(new Error("late clear fail"));
      await Promise.all([
        pendingDelete1,
        pendingDelete2,
        pendingClear1,
        pendingClear2,
      ]);
    });
    expect(diagnosticLogger.getEntries()).toEqual([]);
  });

  it("ヘッダーおよびバナーのonOpenSettingsでスクロール位置を保存して/settingsへ遷移し、復帰時(StrictMode含む)にwindow.scrollToで復元すること (TR-03, TR-09, AC-BS-07)", async () => {
    const scrollToSpy = vi
      .spyOn(window, "scrollTo")
      .mockImplementation(() => {});
    Object.defineProperty(window, "scrollY", {
      configurable: true,
      value: 185,
    });

    const { unmount: unmount1 } = await renderAndFlush(
      <TestServiceProvider
        readingProgressRepo={createMockReadingProgressRepo()}
      >
        <RouterProvider initialPath="/">
          <BookshelfPage initialDriveSetupState={{ kind: "unauthenticated" }} />
        </RouterProvider>
      </TestServiceProvider>,
    );

    // 1. ヘッダー設定ボタン -> scrollY 保存 + /settings 遷移
    act(() => {
      getLatestHeaderProps().onOpenSettings?.();
    });
    expect(useBookshelfUiStateStore.getState().scrollY).toBe(185);
    expect(window.location.pathname).toBe("/settings");
    unmount1();

    // 2. バナー CTA -> scrollY 更新 + /settings 遷移
    window.history.replaceState(null, "", "/");
    Object.defineProperty(window, "scrollY", {
      configurable: true,
      value: 240,
    });
    const { unmount: unmount2 } = await renderAndFlush(
      <TestServiceProvider
        readingProgressRepo={createMockReadingProgressRepo()}
      >
        <RouterProvider initialPath="/">
          <BookshelfPage initialDriveSetupState={{ kind: "unauthenticated" }} />
        </RouterProvider>
      </TestServiceProvider>,
    );
    act(() => {
      getLatestDriveBannerProps().onOpenSettings();
    });
    expect(useBookshelfUiStateStore.getState().scrollY).toBe(240);
    expect(window.location.pathname).toBe("/settings");
    unmount2();

    // 3. / 復帰時（StrictMode + 非同期取得後）に window.scrollTo(0, 240) で復元されストアがクリアされること
    window.history.replaceState(null, "", "/");
    scrollToSpy.mockClear();
    const historyDeferred =
      createDeferred<readonly LocalReadingHistoryItem[]>();
    const delayedProgressRepo = createMockReadingProgressRepo({
      listRecentLocal: vi.fn(() => historyDeferred.promise),
    });
    const authBridge = createMockGoogleAuthBridge({
      getSession: vi.fn(async () => null),
    });

    const { unmount: unmount3 } = render(
      <StrictMode>
        <TestServiceProvider
          readingProgressRepo={delayedProgressRepo}
          googleAuthBridge={authBridge}
          driveSyncRootsRepo={createMockDriveSyncRootsRepo()}
        >
          <RouterProvider initialPath="/">
            <BookshelfPage />
          </RouterProvider>
        </TestServiceProvider>
      </StrictMode>,
    );

    expect(scrollToSpy).toHaveBeenCalledWith(0, 240);
    // 非同期完了前は store の scrollY を消去しないこと
    expect(useBookshelfUiStateStore.getState().scrollY).toBe(240);

    await act(async () => {
      historyDeferred.resolve([]);
      await flushMicrotasks();
    });

    await vi.waitFor(() => {
      expect(scrollToSpy).toHaveBeenLastCalledWith(0, 240);
      expect(useBookshelfUiStateStore.getState().scrollY).toBe(0);
    });
    unmount3();

    // 4. scrollY === 0 保存時の復帰でもマウント・全データ確定時に window.scrollTo(0, 0) で先頭へ復元すること (R1-21)
    scrollToSpy.mockClear();
    useBookshelfUiStateStore.getState().saveScrollY(0);
    const { unmount: unmountZero } = await renderAndFlush(
      <TestServiceProvider
        readingProgressRepo={createMockReadingProgressRepo()}
        googleAuthBridge={createMockGoogleAuthBridge()}
        driveSyncRootsRepo={createMockDriveSyncRootsRepo()}
      >
        <RouterProvider initialPath="/">
          <BookshelfPage />
        </RouterProvider>
      </TestServiceProvider>,
    );
    expect(scrollToSpy).toHaveBeenCalledWith(0, 0);
    expect(useBookshelfUiStateStore.getState().scrollY).toBe(0);
    unmountZero();

    // 5. ローカルファイル選択時 (TR-02a) に残留 scrollY をクリアすること
    useBookshelfUiStateStore.getState().saveScrollY(120);
    await renderAndFlush(<Default />);
    const input = screen.getByTestId("local-zip-file-input");
    fireEvent.change(input, {
      target: {
        files: [
          new File(["zip"], "clean-scroll.zip", { type: "application/zip" }),
        ],
      },
    });
    expect(useBookshelfUiStateStore.getState().scrollY).toBe(0);

    Object.defineProperty(window, "scrollY", {
      configurable: true,
      value: 0,
    });
  });

  it("initialDriveSetupState未指定時にgetCachedSession・getSession・subscribeSession・countEnabledからバナー状態を導出し失敗時は安全フォールバックすること (AC-BS-07)", async () => {
    const progressRepo = createMockReadingProgressRepo();
    const sessionA: GoogleAuthSession = {
      email: "cached@example.com",
      accessToken: "ya29.cached",
      expiresAt: Date.now() + 3_600_000,
      hasAppDataScope: true,
    };

    // 1. getCachedSession ヒット + countEnabled > 0 -> ready
    const cachedAuth = createMockGoogleAuthBridge({
      getCachedSession: vi.fn(() => sessionA),
    });
    const rootsReadyRepo = createMockDriveSyncRootsRepo({
      countEnabled: vi.fn(async () => 2),
    });
    const { unmount: unmountCached } = await renderAndFlush(
      <TestServiceProvider
        readingProgressRepo={progressRepo}
        googleAuthBridge={cachedAuth}
        driveSyncRootsRepo={rootsReadyRepo}
      >
        <RouterProvider initialPath="/">
          <BookshelfPage initialRecentHistory={[]} />
        </RouterProvider>
      </TestServiceProvider>,
    );
    expect(cachedAuth.getSession).not.toHaveBeenCalled();
    expect(getLatestDriveBannerProps().state).toEqual({ kind: "ready" });

    // subscribeSession で null (サインアウト) -> unauthenticated、再ログイン + countEnabled=0 -> no-roots
    vi.mocked(rootsReadyRepo.countEnabled).mockResolvedValueOnce(0);
    act(() => {
      cachedAuth.emitSession(null);
    });
    expect(getLatestDriveBannerProps().state).toEqual({
      kind: "unauthenticated",
    });

    await act(async () => {
      cachedAuth.emitSession({
        email: "relinked@example.com",
        accessToken: "ya29.new",
        expiresAt: Date.now() + 3_600_000,
        hasAppDataScope: true,
      });
      await flushMicrotasks();
    });
    expect(getLatestDriveBannerProps().state).toEqual({
      kind: "no-roots",
      email: "relinked@example.com",
    });
    unmountCached();

    // 2. getCachedSession()=null -> getSession() 解決 & subscribeSession 連携 & countEnabled失敗時は no-roots フォールバック
    const failingRootsRepo = createMockDriveSyncRootsRepo({
      countEnabled: vi.fn(async () => {
        throw new Error("count failed");
      }),
    });
    const asyncAuth = createMockGoogleAuthBridge({
      getCachedSession: vi.fn(() => null),
      getSession: vi.fn(async () => sessionA),
    });
    const { unmount: unmountCountErr } = await renderAndFlush(
      <TestServiceProvider
        readingProgressRepo={progressRepo}
        googleAuthBridge={asyncAuth}
        driveSyncRootsRepo={failingRootsRepo}
      >
        <RouterProvider initialPath="/">
          <BookshelfPage initialRecentHistory={[]} />
        </RouterProvider>
      </TestServiceProvider>,
    );
    expect(getLatestDriveBannerProps().state).toEqual({
      kind: "no-roots",
      email: "cached@example.com",
    });
    expect(diagnosticLogger.getEntries()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          level: "warn",
          scope: "bookshelf",
          detail: "count failed",
        }),
      ]),
    );
    unmountCountErr();

    // 3. getSession() 失敗時は warn 記録し unauthenticated へフォールバック
    diagnosticLogger.clear();
    const failingAuth = createMockGoogleAuthBridge({
      getCachedSession: vi.fn(() => null),
      getSession: vi.fn(async () => {
        throw new Error("getSession boom");
      }),
    });
    await renderAndFlush(
      <TestServiceProvider
        readingProgressRepo={progressRepo}
        googleAuthBridge={failingAuth}
        driveSyncRootsRepo={createMockDriveSyncRootsRepo()}
      >
        <RouterProvider initialPath="/">
          <BookshelfPage initialRecentHistory={[]} />
        </RouterProvider>
      </TestServiceProvider>,
    );
    expect(getLatestDriveBannerProps().state).toEqual({
      kind: "unauthenticated",
    });
    expect(diagnosticLogger.getEntries()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          level: "warn",
          scope: "bookshelf",
          detail: "getSession boom",
        }),
      ]),
    );
  });

  it("Driveバナー非同期解決中にアンマウントまたはセッション更新が起きた場合は古い結果を破棄すること (AC-BS-07)", async () => {
    const progressRepo = createMockReadingProgressRepo();
    const sessionLate: GoogleAuthSession = {
      email: "late@example.com",
      accessToken: "ya29.late",
      expiresAt: Date.now() + 3_600_000,
      hasAppDataScope: true,
    };

    // 1. getSession() 待機中に subscribeSession でサインアウト変化 -> 遅延 resolve / reject は無視
    const getSessionResolve = createDeferred<GoogleAuthSession | null>();
    const raceAuth1 = createMockGoogleAuthBridge({
      getSession: vi.fn(() => getSessionResolve.promise),
    });
    const { unmount: unmountRace1 } = render(
      <TestServiceProvider
        readingProgressRepo={progressRepo}
        googleAuthBridge={raceAuth1}
        driveSyncRootsRepo={createMockDriveSyncRootsRepo()}
      >
        <RouterProvider initialPath="/">
          <BookshelfPage initialRecentHistory={[]} />
        </RouterProvider>
      </TestServiceProvider>,
    );
    act(() => {
      raceAuth1.emitSession(null);
    });
    expect(getLatestDriveBannerProps().state).toEqual({
      kind: "unauthenticated",
    });
    await act(async () => {
      getSessionResolve.resolve(sessionLate);
      await flushMicrotasks();
    });
    expect(getLatestDriveBannerProps().state).toEqual({
      kind: "unauthenticated",
    });
    unmountRace1();

    const getSessionReject = createDeferred<GoogleAuthSession | null>();
    const raceAuth2 = createMockGoogleAuthBridge({
      getSession: vi.fn(() => getSessionReject.promise),
    });
    const { unmount: unmountRace2 } = render(
      <TestServiceProvider
        readingProgressRepo={progressRepo}
        googleAuthBridge={raceAuth2}
        driveSyncRootsRepo={createMockDriveSyncRootsRepo()}
      >
        <RouterProvider initialPath="/">
          <BookshelfPage initialRecentHistory={[]} />
        </RouterProvider>
      </TestServiceProvider>,
    );
    unmountRace2();
    await act(async () => {
      getSessionReject.reject(new Error("late session err"));
      await flushMicrotasks();
    });
    expect(diagnosticLogger.getEntries()).toEqual([]);

    // 2. countEnabled() 待機中にアンマウントおよびセッション更新 -> 遅延 resolve / reject は無視
    const countResolve = createDeferred<number>();
    const countAuth1 = createMockGoogleAuthBridge({
      getCachedSession: vi.fn(() => sessionLate),
    });
    const countRoots1 = createMockDriveSyncRootsRepo({
      countEnabled: vi.fn(() => countResolve.promise),
    });
    const { unmount: unmountCount1 } = render(
      <TestServiceProvider
        readingProgressRepo={progressRepo}
        googleAuthBridge={countAuth1}
        driveSyncRootsRepo={countRoots1}
      >
        <RouterProvider initialPath="/">
          <BookshelfPage initialRecentHistory={[]} />
        </RouterProvider>
      </TestServiceProvider>,
    );
    act(() => {
      countAuth1.emitSession(null);
    });
    await act(async () => {
      countResolve.resolve(3);
      await flushMicrotasks();
    });
    expect(getLatestDriveBannerProps().state).toEqual({
      kind: "unauthenticated",
    });
    unmountCount1();

    const countReject = createDeferred<number>();
    const countAuth2 = createMockGoogleAuthBridge({
      getCachedSession: vi.fn(() => sessionLate),
    });
    const countRoots2 = createMockDriveSyncRootsRepo({
      countEnabled: vi.fn(() => countReject.promise),
    });
    const { unmount: unmountCount2 } = render(
      <TestServiceProvider
        readingProgressRepo={progressRepo}
        googleAuthBridge={countAuth2}
        driveSyncRootsRepo={countRoots2}
      >
        <RouterProvider initialPath="/">
          <BookshelfPage initialRecentHistory={[]} />
        </RouterProvider>
      </TestServiceProvider>,
    );
    unmountCount2();
    await act(async () => {
      countReject.reject(new Error("late count err"));
      await flushMicrotasks();
    });
    expect(diagnosticLogger.getEntries()).toEqual([]);
  });

  it("初回読込完了前は bookshelf-loading を表示してエンプティ画面を誤表示せず、3系統完了後にスクロール復元すること (AC-BS-09, AC-BS-10)", async () => {
    const scrollToSpy = vi
      .spyOn(window, "scrollTo")
      .mockImplementation(() => {});
    useBookshelfUiStateStore.getState().saveScrollY(320);

    const rootsDeferred = createDeferred<readonly DriveSyncRootRecord[]>();
    const rootsRepo = createMockDriveSyncRootsRepo({
      listActive: vi.fn(() => rootsDeferred.promise),
    });

    const { unmount } = render(
      <TestServiceProvider
        readingProgressRepo={createMockReadingProgressRepo()}
        googleAuthBridge={createMockGoogleAuthBridge()}
        driveSyncRootsRepo={rootsRepo}
        seriesRepo={createMockSeriesRepo()}
        volumesRepo={createMockVolumesRepo()}
        driveSyncMetaRepo={createMockDriveSyncMetaRepo()}
      >
        <RouterProvider initialPath="/">
          <BookshelfPage initialRecentHistory={[]} />
        </RouterProvider>
      </TestServiceProvider>,
    );

    expect(screen.getByTestId("bookshelf-loading")).toBeInTheDocument();
    expect(driveEmptySpy).not.toHaveBeenCalled();
    expect(emptyStateSpy).not.toHaveBeenCalled();
    expect(seriesGridSpy).not.toHaveBeenCalled();
    expect(useBookshelfUiStateStore.getState().scrollY).toBe(320);

    await act(async () => {
      rootsDeferred.resolve([]);
      await flushMicrotasks();
    });

    expect(screen.queryByTestId("bookshelf-loading")).toBeNull();
    expect(emptyStateSpy).toHaveBeenCalled();
    expect(scrollToSpy).toHaveBeenLastCalledWith(0, 320);
    expect(useBookshelfUiStateStore.getState().scrollY).toBe(0);
    unmount();
  });

  it("IndexedDBからDrive蔵書を読込・4軸ソート・TR-01詳細遷移・TR-02bクイック起動・手動同期＆完了再読込を行うこと (AC-BS-08, AC-BS-09, AC-BS-10, AC-BS-11)", async () => {
    Object.defineProperty(window, "scrollY", {
      configurable: true,
      value: 160,
    });
    useBookshelfUiStateStore
      .getState()
      .saveSeriesDetailScroll("old-series", 99);

    const root1: DriveSyncRootRecord = {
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
    };
    const rootDisabled: DriveSyncRootRecord = {
      folderId: "root-disabled",
      folderName: "Disabled",
      displayName: null,
      iconPreset: "manga",
      themePreset: "amber",
      enabled: 0,
      metadataFetchEnabled: 1,
      isSecret: 0,
      addedAt: 1_730_000_000_000,
      updatedAt: 1_730_000_000_000,
      deletedAt: null,
    };
    const seriesA = createSampleSeriesRecord({
      id: "series-a",
      title: "あいうえお",
      titleReading: "あいうえお",
      lastReadAt: 1_730_100_000_000,
    });
    const seriesB = createSampleSeriesRecord({
      id: "series-b",
      title: "かきくけこ",
      titleReading: "かきくけこ",
      lastReadAt: 1_730_200_000_000,
    });
    const volA = createSampleVolumeRecord({
      id: "vol-a1",
      seriesId: "series-a",
      rootFolderId: "root-1",
    });
    const volB = createSampleVolumeRecord({
      id: "vol-b1",
      seriesId: "series-b",
      rootFolderId: "root-1",
    });

    const rootsRepo = createMockDriveSyncRootsRepo({
      listActive: vi.fn(async () => [root1, rootDisabled]),
      countEnabled: vi.fn(async () => 1),
    });
    const seriesRepo = createMockSeriesRepo({
      listActive: vi.fn(async () => [seriesA, seriesB]),
    });
    const volumesRepo = createMockVolumesRepo({
      listVisibleByEnabledRoots: vi.fn(async () => [volA, volB]),
    });
    const progressRepo = createMockReadingProgressRepo();
    const syncMetaRepo = createMockDriveSyncMetaRepo({
      getSyncState: vi.fn(async () => ({
        startPageToken: "tok-1",
        lastDriveSyncAt: Date.UTC(2026, 10, 25, 10, 0, 0),
        syncedRootFolderIds: ["root-1"],
        syncedFolderIds: null,
      })),
    });
    const syncEngine = createMockDriveSyncEngine();
    const authBridge = createMockGoogleAuthBridge({
      getCachedSession: vi.fn(() => ({
        email: "reader@example.com",
        accessToken: "ya29.ok",
        expiresAt: Date.now() + 3_600_000,
        hasAppDataScope: true,
      })),
    });

    const { unmount } = await renderAndFlush(
      <TestServiceProvider
        readingProgressRepo={progressRepo}
        googleAuthBridge={authBridge}
        driveSyncRootsRepo={rootsRepo}
        seriesRepo={seriesRepo}
        volumesRepo={volumesRepo}
        driveSyncMetaRepo={syncMetaRepo}
        driveSyncEngine={syncEngine}
      >
        <RouterProvider initialPath="/">
          <BookshelfPage initialRecentHistory={[]} />
        </RouterProvider>
      </TestServiceProvider>,
    );

    expect(syncMetaRepo.getSyncState).toHaveBeenCalledTimes(1);
    expect(volumesRepo.listVisibleByEnabledRoots).toHaveBeenCalledWith(
      new Set(["root-1"]),
    );
    expect(progressRepo.listByVolumeIds).toHaveBeenCalledWith(
      new Set(["vol-a1", "vol-b1"]),
    );
    // 初期表示は L0 書庫エントランス。館ゲートから入館してグリッドを検証
    expect(screen.getByTestId("library-entrance-view")).toBeInTheDocument();
    act(() => {
      getLatestWingGateListProps().onSelectWing("root-1");
    });
    // 初期ソート（lastReadDesc）では series-b が先頭
    expect(getActiveBooksStackItems().map((i) => i.seriesId)).toEqual([
      "series-b",
      "series-a",
    ]);

    // 4軸ソート切替（titleAsc）で即座に再並び替え＆ストア保持
    act(() => {
      getLatestKineticStageProps().onChangeSortOrder("titleAsc");
    });
    expect(useBookshelfUiStateStore.getState().sortOrder).toBe("titleAsc");
    expect(getActiveBooksStackItems().map((i) => i.seriesId)).toEqual([
      "series-a",
      "series-b",
    ]);

    // ヘッダー手動同期ボタン -> DriveSyncEngine.sync 実行＆完了後に蔵書再読込
    await act(async () => {
      getLatestHeaderProps().onSyncDrive?.();
      await flushMicrotasks();
    });
    expect(syncEngine.sync).toHaveBeenCalledWith({ forceFullScan: false });
    expect(volumesRepo.listVisibleByEnabledRoots).toHaveBeenCalledTimes(2);

    // TR-01: 作品タイルタップでプレビューを開き、詳細遷移で scrollY 保存・clearSeriesDetailScroll・/series/:seriesId 遷移
    act(() => {
      getLatestKineticStageProps().onSelectBook("series-a");
    });
    expect(getLatestBookPulloutPreviewProps().item?.seriesId).toBe("series-a");
    act(() => {
      getLatestBookPulloutPreviewProps().onOpenDetail("series-a");
    });
    expect(getLatestBookPulloutPreviewProps().item).toBeNull();
    expect(useBookshelfUiStateStore.getState().scrollY).toBe(160);
    expect(useBookshelfUiStateStore.getState().seriesDetailScroll).toBeNull();
    expect(window.location.pathname).toBe("/series/series-a");

    // TR-02b: プレビューからのクイック起動で scrollY 保存・readerOrigin="bookshelf" 付き /read/volume/:volumeId 遷移
    act(() => {
      getLatestKineticStageProps().onSelectBook("series-b");
    });
    act(() => {
      getLatestBookPulloutPreviewProps().onQuickRead("series-b", "vol-b1");
    });
    expect(getLatestBookPulloutPreviewProps().item).toBeNull();
    expect(window.location.pathname).toBe("/read/volume/vol-b1");
    expect(window.history.state).toEqual(
      expect.objectContaining({
        readerOrigin: "bookshelf",
        seriesId: "series-b",
      }),
    );

    unmount();
    Object.defineProperty(window, "scrollY", {
      configurable: true,
      value: 0,
    });
  });

  it("分岐A・分岐B・分岐C横断で不正拡張子アラートと同期エラーアラートを重複なく表示し、蔵書読込失敗・アンマウント競合時も安全に処理すること (AC-BS-03, AC-BS-08)", async () => {
    // 1. 分岐 B（DriveSyncEmptyState）で同期エラー・不正拡張子エラーが <main> 上部に表示されること
    const syncEngine = createMockDriveSyncEngine();
    useDriveSyncStateStore.setState({
      phase: "error",
      errorMessage: "ネットワークエラーにより Google Drive 同期に失敗しました",
    });

    const { unmount: unmountB } = await renderAndFlush(
      <TestServiceProvider driveSyncEngine={syncEngine}>
        <RouterProvider initialPath="/">
          <BookshelfPage
            initialDriveSetupState={{ kind: "ready" }}
            initialRecentHistory={[]}
          />
        </RouterProvider>
      </TestServiceProvider>,
    );

    expect(screen.getByTestId("bookshelf-sync-error")).toHaveTextContent(
      "ネットワークエラーにより Google Drive 同期に失敗しました",
    );

    // DriveSyncEmptyState の onSyncDrive 発火で runDriveSync が呼ばれること
    await act(async () => {
      getLatestDriveEmptyProps().onSyncDrive();
      await flushMicrotasks();
    });
    expect(syncEngine.sync).toHaveBeenCalledTimes(1);

    // 分岐 B で非対応ファイル選択 -> <main> 上部に local-zip-error 表示
    const inputB = screen.getByTestId("local-zip-file-input");
    fireEvent.change(inputB, {
      target: {
        files: [new File(["x"], "bad.txt", { type: "text/plain" })],
      },
    });
    expect(screen.getByTestId("local-zip-error")).toHaveTextContent(
      "対応形式は .zip または .cbz ファイルのみです",
    );
    unmountB();

    // 2. 分岐 C（unauthenticated）でも同期エラーアラートが消えずに表示されること（401失効後）
    useDriveSyncStateStore.setState({
      phase: "error",
      errorMessage: "Google アカウントの認証が切れました",
    });
    const { unmount: unmountC } = await renderAndFlush(
      <TestServiceProvider>
        <RouterProvider initialPath="/">
          <BookshelfPage
            initialDriveSetupState={{ kind: "unauthenticated" }}
            initialRecentHistory={[]}
          />
        </RouterProvider>
      </TestServiceProvider>,
    );
    expect(screen.getByTestId("bookshelf-sync-error")).toHaveTextContent(
      "Google アカウントの認証が切れました",
    );
    // 未連携状態で onSyncDrive を呼んでも安全にノーオペ
    act(() => {
      getLatestHeaderProps().onSyncDrive?.();
    });
    unmountC();

    // 3. 分岐 A（WithSeriesGrid）で非対応ファイル選択 -> <main> 上部に local-zip-error 表示（Toolbar 側 sync-error と重複しない）
    const { unmount: unmountA } = await renderAndFlush(<WithSeriesGrid />);
    const inputA = screen.getByTestId("local-zip-file-input");
    fireEvent.change(inputA, {
      target: {
        files: [new File(["x"], "bad.pdf", { type: "application/pdf" })],
      },
    });
    expect(screen.getByTestId("local-zip-error")).toHaveTextContent(
      "対応形式は .zip または .cbz ファイルのみです",
    );
    expect(screen.queryByTestId("bookshelf-sync-error")).toBeNull();
    unmountA();

    // 4. IndexedDB 蔵書読込失敗時は非機密 storage error ログを記録してエラーバナーを表示し、アンマウント後解決は無視
    diagnosticLogger.clear();
    const failRootsRepo = createMockDriveSyncRootsRepo({
      listActive: vi.fn(async () => {
        throw new Error("shelf db fail");
      }),
    });
    const { unmount: unmountFail } = await renderAndFlush(
      <TestServiceProvider driveSyncRootsRepo={failRootsRepo}>
        <RouterProvider initialPath="/">
          <BookshelfPage
            initialDriveSetupState={{ kind: "unauthenticated" }}
            initialRecentHistory={[]}
          />
        </RouterProvider>
      </TestServiceProvider>,
    );
    expect(screen.queryByTestId("bookshelf-loading")).toBeNull();
    expect(screen.getByTestId("bookshelf-storage-error")).toBeInTheDocument();
    expect(diagnosticLogger.getEntries()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          level: "error",
          scope: "storage",
        }),
      ]),
    );
    expect(diagnosticLogger.formatReport()).not.toContain("shelf db fail");
    unmountFail();

    diagnosticLogger.clear();
    const lateResolve = createDeferred<readonly DriveSyncRootRecord[]>();
    const lateReject = createDeferred<readonly DriveSyncRootRecord[]>();
    const raceRoots1 = createMockDriveSyncRootsRepo({
      listActive: vi.fn(() => lateResolve.promise),
    });
    const { unmount: unmountRace1 } = render(
      <TestServiceProvider driveSyncRootsRepo={raceRoots1}>
        <RouterProvider initialPath="/">
          <BookshelfPage
            initialDriveSetupState={{ kind: "unauthenticated" }}
            initialRecentHistory={[]}
          />
        </RouterProvider>
      </TestServiceProvider>,
    );
    unmountRace1();
    await act(async () => {
      lateResolve.resolve([]);
      await flushMicrotasks();
    });

    const raceRoots2 = createMockDriveSyncRootsRepo({
      listActive: vi.fn(() => lateReject.promise),
    });
    const { unmount: unmountRace2 } = render(
      <TestServiceProvider driveSyncRootsRepo={raceRoots2}>
        <RouterProvider initialPath="/">
          <BookshelfPage
            initialDriveSetupState={{ kind: "unauthenticated" }}
            initialRecentHistory={[]}
          />
        </RouterProvider>
      </TestServiceProvider>,
    );
    unmountRace2();
    await act(async () => {
      lateReject.reject("late shelf reject");
      await flushMicrotasks();
    });
    expect(diagnosticLogger.getEntries()).toEqual([]);
  });

  it("initialSnapshot指定時にrecentHistoryを省略してもlistRecentLocalを呼ばず同期確定してスクロール復元すること (AC-BS-06, AC-BS-10)", async () => {
    const scrollToSpy = vi
      .spyOn(window, "scrollTo")
      .mockImplementation(() => {});
    useBookshelfUiStateStore.getState().saveScrollY(210);

    const progressRepo = createMockReadingProgressRepo();
    const { unmount } = await renderAndFlush(
      <TestServiceProvider readingProgressRepo={progressRepo}>
        <RouterProvider initialPath="/">
          <BookshelfPage
            initialSnapshot={{
              driveSetupState: { kind: "ready" },
              seriesItems: [],
            }}
          />
        </RouterProvider>
      </TestServiceProvider>,
    );

    expect(progressRepo.listRecentLocal).not.toHaveBeenCalled();
    expect(getLatestRecentHistoryProps().items).toEqual([]);
    expect(scrollToSpy).toHaveBeenCalledWith(0, 210);
    expect(useBookshelfUiStateStore.getState().scrollY).toBe(0);
    unmount();

    // initialSnapshot.recentHistory 省略かつ initialRecentHistory 指定時はフォールバック値を採用すること
    const fallbackItem = createSampleHistoryItem({
      targetKey: "local:fallback.cbz:2048",
    });
    await renderAndFlush(
      <TestServiceProvider readingProgressRepo={progressRepo}>
        <RouterProvider initialPath="/">
          <BookshelfPage
            initialRecentHistory={[fallbackItem]}
            initialSnapshot={{
              driveSetupState: { kind: "ready" },
              seriesItems: [],
            }}
          />
        </RouterProvider>
      </TestServiceProvider>,
    );
    expect(progressRepo.listRecentLocal).not.toHaveBeenCalled();
    expect(getLatestRecentHistoryProps().items).toEqual([fallbackItem]);
  });

  it("表紙抽出のビューポート監視・インプレース差分更新・再試行配線・TR-02a/TR-02b同期プリエンプションを検証すること (AC-BS-04, AC-BS-11, AC-BS-13)", async () => {
    // 1. WithCoverExtraction ストーリー（initialSnapshot 指定時は非同期購読・ビューポート監視を無効化）
    const { unmount: unmountStory } = await renderAndFlush(
      <WithCoverExtraction />,
    );
    expect(getLatestWingStatusStripProps()).toMatchObject({
      coverExtractionState: {
        phase: "running",
        totalCount: 32,
        readyCount: 20,
        pendingCount: 10,
        errorCount: 2,
      },
      canRetryCovers: true,
    });
    expect(viewportObserverSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({
        screenKey: "bookshelf",
        enabled: false,
      }),
    );
    unmountStory();

    // 2. 通常マウント時: 2シリーズ表示 -> インプレース更新で他カードの参照を維持 + 再試行 + プリエンプション
    const existingBlob = new Blob(["existing"], { type: "image/webp" });
    const seriesA = createSampleSeriesRecord({
      id: "series-a",
      title: "作品A",
      titleReading: "さくひんa",
      addedAt: 200,
    });
    const seriesB = createSampleSeriesRecord({
      id: "series-b",
      title: "作品B",
      titleReading: "さくひんb",
      addedAt: 100,
    });
    const volA = createSampleVolumeRecord({
      id: "vol-a1",
      seriesId: "series-a",
      rootFolderId: "root-1",
      coverStatus: "pending",
      coverBlob: null,
      addedAt: 200,
    });
    const volB = createSampleVolumeRecord({
      id: "vol-b1",
      seriesId: "series-b",
      rootFolderId: "root-1",
      coverStatus: "ready",
      coverBlob: existingBlob,
      coverUpdatedAt: 1000,
      addedAt: 100,
    });

    const scheduler = createMockCoverExtractionScheduler({
      getSnapshot: vi.fn(() => ({
        phase: "idle" as const,
        totalCount: 2,
        readyCount: 1,
        pendingCount: 0,
        errorCount: 1,
        activeVolumeId: null,
        pauseReasons: [],
      })),
    });

    const metadataController = new MetadataRequestController({
      httpClient: new MockMetadataHttpClient(),
    });
    const metadataPauseSpy = vi.spyOn(metadataController, "pause");
    const enrichmentScheduler = createMockMetadataEnrichmentScheduler();

    const { unmount } = await renderAndFlush(
      <TestServiceProvider
        driveSyncRootsRepo={createMockDriveSyncRootsRepo({
          listActive: vi.fn(async () => [
            {
              folderId: "root-1",
              folderName: "Comics",
              displayName: null,
              iconPreset: "manga" as const,
              themePreset: "amber" as const,
              enabled: 1 as const,
              metadataFetchEnabled: 1 as const,
              isSecret: 0 as const,
              addedAt: 1,
              updatedAt: 1,
              deletedAt: null,
            },
          ]),
        })}
        seriesRepo={createMockSeriesRepo({
          listActive: vi.fn(async () => [seriesA, seriesB]),
        })}
        volumesRepo={createMockVolumesRepo({
          listVisibleByEnabledRoots: vi.fn(async () => [volA, volB]),
        })}
        coverExtractionScheduler={scheduler}
        metadataRequestController={metadataController}
        metadataEnrichmentScheduler={enrichmentScheduler}
      >
        <RouterProvider initialPath="/">
          <BookshelfPage
            initialDriveSetupState={{ kind: "ready" }}
            initialRecentHistory={[]}
          />
        </RouterProvider>
      </TestServiceProvider>,
    );

    // ServiceProvider（表紙バックアップ連動）+ BookshelfPage（サムネイル即時反映）の各 1 回
    expect(scheduler.subscribeVolumeUpdated).toHaveBeenCalledTimes(2);
    expect(enrichmentScheduler.subscribeSeriesUpdated).toHaveBeenCalledTimes(1);
    expect(viewportObserverSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({
        screenKey: "bookshelf",
        scheduler,
        pendingVolumeIds: ["vol-a1"],
        scanKey: "entrance",
        enabled: true,
      }),
    );

    // 館へ入館すると scanKey が wing:root-1:L1:reading-desk:lastReadDesc:C0:T0-0 へ切り替わりステータス帯が描画されること
    act(() => {
      getLatestWingGateListProps().onSelectWing("root-1");
    });
    expect(viewportObserverSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({
        screenKey: "bookshelf",
        scheduler,
        pendingVolumeIds: ["vol-a1"],
        scanKey: "wing:root-1:L1:reading-desk:lastReadDesc:C0:T0-0",
        enabled: true,
      }),
    );

    // 可視段レンジ変化通知により scanKey が即座に更新されること
    act(() => {
      getLatestKineticStageProps().onVisibleWindowKeyChange?.("C4:T1-6");
    });
    expect(viewportObserverSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({
        scanKey: "wing:root-1:L1:reading-desk:lastReadDesc:C4:T1-6",
      }),
    );

    // BookshelfWingStatusStrip へストア状態と再試行コールバックが渡ること
    expect(getLatestWingStatusStripProps()).toMatchObject({
      coverExtractionState: {
        phase: "idle",
        totalCount: 2,
        readyCount: 1,
        pendingCount: 0,
        errorCount: 1,
      },
      canRetryCovers: true,
    });
    act(() => {
      getLatestWingStatusStripProps().onRetryFailedCovers?.();
    });
    expect(scheduler.retryFailedCovers).toHaveBeenCalledTimes(1);

    const beforeItems = getActiveBooksStackItems();
    const beforeCardB = beforeItems.find((i) => i.seriesId === "series-b")!;

    // 非該当 volumeId の更新では参照が変わらないこと
    act(() => {
      scheduler.emitVolumeUpdated({
        volumeId: "vol-unmatched",
        seriesId: "series-a",
        coverStatus: "ready",
        coverBlob: new Blob(["other"]),
        coverUpdatedAt: 2000,
      });
    });
    expect(getActiveBooksStackItems()).toBe(beforeItems);

    // 該当代表巻の ready 更新 -> カードAのみインプレース更新しカードBの Blob 参照とオブジェクト参照を維持
    const readyBlob = new Blob(["new-webp"], { type: "image/webp" });
    act(() => {
      scheduler.emitVolumeUpdated({
        volumeId: "vol-a1",
        seriesId: "series-a",
        coverStatus: "ready",
        coverBlob: readyBlob,
        coverUpdatedAt: 2001,
      });
    });
    const afterReadyItems = getActiveBooksStackItems();
    const afterReadyA = afterReadyItems.find((i) => i.seriesId === "series-a")!;
    const afterReadyB = afterReadyItems.find((i) => i.seriesId === "series-b")!;
    expect(afterReadyA.representativeVolume.coverStatus).toBe("ready");
    expect(afterReadyA.representativeVolume.coverBlob).toBe(readyBlob);
    expect(afterReadyB).toBe(beforeCardB);
    expect(afterReadyB.representativeVolume.coverBlob).toBe(existingBlob);

    // pending 復帰イベントもインプレース反映されること
    act(() => {
      scheduler.emitVolumeUpdated({
        volumeId: "vol-a1",
        seriesId: "series-a",
        coverStatus: "pending",
        coverBlob: null,
        coverUpdatedAt: 2002,
      });
    });
    const afterPendingA = getActiveBooksStackItems().find(
      (i) => i.seriesId === "series-a",
    )!;
    expect(afterPendingA.representativeVolume.coverStatus).toBe("pending");
    expect(afterPendingA.representativeVolume.coverBlob).toBeNull();

    // TR-02b クイック起動時に同期 pause("reader") が呼ばれること
    vi.mocked(scheduler.pause).mockClear();
    metadataPauseSpy.mockClear();
    vi.mocked(enrichmentScheduler.pause).mockClear();
    act(() => {
      getLatestKineticStageProps().onSelectBook("series-a");
    });
    act(() => {
      getLatestBookPulloutPreviewProps().onQuickRead("series-a", "vol-a1");
    });
    expect(scheduler.pause).toHaveBeenCalledWith("reader");
    expect(metadataPauseSpy).toHaveBeenCalledWith("reader");
    expect(enrichmentScheduler.pause).toHaveBeenCalledWith("reader");
    expect(window.location.pathname).toBe("/read/volume/vol-a1");

    // TR-02a ローカル ZIP 選択時に同期 pause("reader") が呼ばれること
    vi.mocked(scheduler.pause).mockClear();
    metadataPauseSpy.mockClear();
    vi.mocked(enrichmentScheduler.pause).mockClear();
    window.history.replaceState(null, "", "/");
    const input = screen.getByTestId("local-zip-file-input");
    fireEvent.change(input, {
      target: {
        files: [new File(["zip"], "preempt.cbz", { type: "application/zip" })],
      },
    });
    expect(scheduler.pause).toHaveBeenCalledWith("reader");
    expect(metadataPauseSpy).toHaveBeenCalledWith("reader");
    expect(enrichmentScheduler.pause).toHaveBeenCalledWith("reader");
    expect(window.location.pathname).toBe("/read/local");

    unmount();
  });

  it("metadataEnrichmentScheduler.subscribeSeriesUpdatedで著者・読み仮名・タイトルをインプレース反映し、重複更新・非該当・アンマウント・initialSnapshotを安全に扱うこと (AC-MD-12)", async () => {
    const existingBlob = new Blob(["existing"], { type: "image/webp" });
    const seriesA = createSampleSeriesRecord({
      id: "series-a",
      title: "作品A",
      titleReading: "さくひんa",
      authors: ["旧著者"],
      addedAt: 200,
    });
    const seriesB = createSampleSeriesRecord({
      id: "series-b",
      title: "作品B",
      titleReading: "さくひんb",
      authors: ["著者B"],
      addedAt: 100,
    });
    const volA = createSampleVolumeRecord({
      id: "vol-a1",
      seriesId: "series-a",
      rootFolderId: "root-1",
      coverStatus: "ready",
      addedAt: 200,
    });
    const volB = createSampleVolumeRecord({
      id: "vol-b1",
      seriesId: "series-b",
      rootFolderId: "root-1",
      coverStatus: "ready",
      coverBlob: existingBlob,
      addedAt: 100,
    });

    const enrichmentScheduler = createMockMetadataEnrichmentScheduler();

    // 1. initialSnapshot 指定時は subscribeSeriesUpdated を行わない
    const { unmount: unmountSnap } = await renderAndFlush(
      <TestServiceProvider metadataEnrichmentScheduler={enrichmentScheduler}>
        <RouterProvider initialPath="/">
          <BookshelfPage
            initialSnapshot={{
              driveSetupState: { kind: "ready" },
              seriesItems: [],
            }}
          />
        </RouterProvider>
      </TestServiceProvider>,
    );
    expect(enrichmentScheduler.subscribeSeriesUpdated).not.toHaveBeenCalled();
    unmountSnap();

    // 2. 通常マウント時のインプレース反映・重複抑止・アンマウント解除
    const { unmount } = await renderAndFlush(
      <TestServiceProvider
        driveSyncRootsRepo={createMockDriveSyncRootsRepo({
          listActive: vi.fn(async () => [
            {
              folderId: "root-1",
              folderName: "Comics",
              displayName: null,
              iconPreset: "manga" as const,
              themePreset: "amber" as const,
              enabled: 1 as const,
              metadataFetchEnabled: 1 as const,
              isSecret: 0 as const,
              addedAt: 1,
              updatedAt: 1,
              deletedAt: null,
            },
          ]),
        })}
        seriesRepo={createMockSeriesRepo({
          listActive: vi.fn(async () => [seriesA, seriesB]),
        })}
        volumesRepo={createMockVolumesRepo({
          listVisibleByEnabledRoots: vi.fn(async () => [volA, volB]),
        })}
        metadataEnrichmentScheduler={enrichmentScheduler}
      >
        <RouterProvider initialPath="/">
          <BookshelfPage
            initialDriveSetupState={{ kind: "ready" }}
            initialRecentHistory={[]}
          />
        </RouterProvider>
      </TestServiceProvider>,
    );

    expect(enrichmentScheduler.subscribeSeriesUpdated).toHaveBeenCalledTimes(1);
    act(() => {
      getLatestWingGateListProps().onSelectWing("root-1");
    });
    const beforeItems = getActiveBooksStackItems();
    const beforeCardB = beforeItems.find((i) => i.seriesId === "series-b")!;

    // 非該当 seriesId は参照を変えない
    act(() => {
      enrichmentScheduler.emitSeriesUpdated({
        series: createSampleSeriesRecord({ id: "series-unknown" }),
      });
    });
    expect(getActiveBooksStackItems()).toBe(beforeItems);

    // 同一値（重複更新・別配列インスタンス）では不要な再生成を行わない
    act(() => {
      enrichmentScheduler.emitSeriesUpdated({
        series: {
          ...seriesA,
          authors: ["旧著者"],
        },
      });
    });
    expect(getActiveBooksStackItems()).toBe(beforeItems);

    // 同一配列参照の重複更新でも不要な再生成を行わない
    act(() => {
      enrichmentScheduler.emitSeriesUpdated({
        series: seriesA,
      });
    });
    expect(getActiveBooksStackItems()).toBe(beforeItems);

    // 著者数変化・読み仮名変化をインプレース反映し、他カードの参照と Blob を維持
    const updatedSeriesA = {
      ...seriesA,
      titleReading: "さくひんえー",
      authors: ["新著者1", "新著者2"],
      metadataStatus: "resolved" as const,
    };
    act(() => {
      enrichmentScheduler.emitSeriesUpdated({ series: updatedSeriesA });
    });
    const afterItems1 = getActiveBooksStackItems();
    const afterCardA1 = afterItems1.find((i) => i.seriesId === "series-a")!;
    const afterCardB1 = afterItems1.find((i) => i.seriesId === "series-b")!;
    expect(afterCardA1.titleReading).toBe("さくひんえー");
    expect(afterCardA1.authors).toEqual(["新著者1", "新著者2"]);
    expect(afterCardB1).toBe(beforeCardB);
    expect(afterCardB1.representativeVolume.coverBlob).toBe(existingBlob);

    // 同じ著者数で値だけ変化した場合もインプレース反映される
    act(() => {
      enrichmentScheduler.emitSeriesUpdated({
        series: {
          ...updatedSeriesA,
          authors: ["新著者1", "改訂著者2"],
        },
      });
    });
    const afterCardA2 = getActiveBooksStackItems().find(
      (i) => i.seriesId === "series-a",
    )!;
    expect(afterCardA2.authors).toEqual(["新著者1", "改訂著者2"]);

    // タイトル変更のみでもインプレース反映される
    act(() => {
      enrichmentScheduler.emitSeriesUpdated({
        series: {
          ...updatedSeriesA,
          title: "作品A改",
          authors: ["新著者1", "改訂著者2"],
        },
      });
    });
    const afterCardA3 = getActiveBooksStackItems().find(
      (i) => i.seriesId === "series-a",
    )!;
    expect(afterCardA3.title).toBe("作品A改");

    // アンマウント後は購読解除されイベント発火しない
    const itemsBeforeUnmount = getActiveBooksStackItems();
    unmount();
    act(() => {
      enrichmentScheduler.emitSeriesUpdated({
        series: {
          ...updatedSeriesA,
          titleReading: "あんまうんとご",
        },
      });
    });
    expect(getActiveBooksStackItems()).toBe(itemsBeforeUnmount);
  });

  it("検索モーダル開閉・背面inert・onRegisterModalBack・フィルタ同期・本棚適用・0件案内・条件リセット/絞り込み解除が連動すること (AC-BS-14, AC-BS-15, AC-BS-16)", async () => {
    const scrollToSpy = vi
      .spyOn(window, "scrollTo")
      .mockImplementation(() => undefined);
    const onRegisterModalBack = vi.fn();

    const seriesA = createSampleSeriesRecord({
      id: "series-a",
      title: "葬送のフリーレン",
      titleReading: "そうそうのふりーれん",
      authors: ["山田鐘人"],
      publisher: "小学館",
      label: "少年サンデー",
      tags: ["ファンタジー", "冒険"],
      addedAt: 200,
    });
    const seriesB = createSampleSeriesRecord({
      id: "series-b",
      title: "AKIRA",
      titleReading: "あきら",
      authors: ["大友克洋"],
      publisher: "講談社",
      label: "KCデラックス",
      tags: ["SF"],
      addedAt: 100,
    });
    const volA = createSampleVolumeRecord({
      id: "vol-a1",
      seriesId: "series-a",
      rootFolderId: "root-1",
      addedAt: 200,
    });
    const volB = createSampleVolumeRecord({
      id: "vol-b1",
      seriesId: "series-b",
      rootFolderId: "root-2",
      addedAt: 100,
    });

    const { unmount } = await renderAndFlush(
      <TestServiceProvider
        driveSyncRootsRepo={createMockDriveSyncRootsRepo({
          listActive: vi.fn(async () => [
            {
              folderId: "root-1",
              folderName: "マンガ本棚",
              displayName: null,
              iconPreset: "manga" as const,
              themePreset: "amber" as const,
              enabled: 1 as const,
              metadataFetchEnabled: 1 as const,
              isSecret: 0 as const,
              addedAt: 1,
              updatedAt: 1,
              deletedAt: null,
            },
            {
              folderId: "root-2",
              folderName: "SF棚",
              displayName: null,
              iconPreset: "manga" as const,
              themePreset: "amber" as const,
              enabled: 1 as const,
              metadataFetchEnabled: 1 as const,
              isSecret: 0 as const,
              addedAt: 2,
              updatedAt: 2,
              deletedAt: null,
            },
          ]),
        })}
        seriesRepo={createMockSeriesRepo({
          listActive: vi.fn(async () => [seriesA, seriesB]),
        })}
        volumesRepo={createMockVolumesRepo({
          listVisibleByEnabledRoots: vi.fn(async () => [volA, volB]),
        })}
      >
        <RouterProvider initialPath="/">
          <BookshelfPage
            initialDriveSetupState={{ kind: "ready" }}
            initialRecentHistory={[]}
            onRegisterModalBack={onRegisterModalBack}
          />
        </RouterProvider>
      </TestServiceProvider>,
    );

    // 初期状態: モーダル閉鎖・inertなし・onRegisterModalBack(null)
    expect(getLatestSearchModalProps().isOpen).toBe(false);
    expect(
      screen.getByTestId("bookshelf-main-content").hasAttribute("inert"),
    ).toBe(false);
    expect(onRegisterModalBack).toHaveBeenLastCalledWith(null);
    expect(getLatestHeaderProps().canSearch).toBe(true);
    expect(getLatestHeaderProps().hasActiveFilter).toBe(false);

    // L0 エントランスから検索モーダルを開く -> 初期スコープは全館(null)・inert=true・優先度2戻るハンドラ登録
    act(() => {
      getLatestHeaderProps().onOpenSearch?.();
    });
    expect(getLatestSearchModalProps().isOpen).toBe(true);
    expect(getLatestSearchModalProps().criteria.rootFolderId).toBeNull();
    expect(
      screen.getByTestId("bookshelf-main-content").hasAttribute("inert"),
    ).toBe(true);
    const registeredBackHandler = onRegisterModalBack.mock.calls.at(-1)?.[0] as
      (() => void) | null;
    expect(typeof registeredBackHandler).toBe("function");

    // 検索下書きを変更するとプレビューのみ絞り込まれ、L0 エントランスのまま未適用
    act(() => {
      getLatestSearchModalProps().onChangeCriteria({
        query: "ふりーれん",
        rootFolderId: "root-1",
        readStatus: "all",
        tags: ["ファンタジー"],
      });
    });
    expect(
      getLatestSearchModalProps().matchedItems.map((i) => i.seriesId),
    ).toEqual(["series-a"]);
    expect(screen.getByTestId("library-entrance-view")).toBeInTheDocument();

    // ハードウェア戻るハンドラでモーダルを閉じる -> 下書き条件はストアに残る
    act(() => {
      registeredBackHandler?.();
    });
    expect(getLatestSearchModalProps().isOpen).toBe(false);
    expect(onRegisterModalBack).toHaveBeenLastCalledWith(null);
    expect(useBookshelfUiStateStore.getState().searchDraftFilter.query).toBe(
      "ふりーれん",
    );

    // 再度開いて「本棚に適用」 -> root-1 へ入館・appliedFilter正規化・モーダル閉鎖・window.scrollTo(0, 0)
    scrollToSpy.mockClear();
    act(() => {
      getLatestHeaderProps().onOpenSearch?.();
    });
    act(() => {
      getLatestSearchModalProps().onApplyToBookshelf();
    });
    expect(getLatestSearchModalProps().isOpen).toBe(false);
    expect(scrollToSpy).toHaveBeenCalledWith(0, 0);
    expect(useBookshelfUiStateStore.getState().viewMode).toEqual({
      kind: "wing",
      rootFolderId: "root-1",
    });
    expect(getLatestHeaderProps().hasActiveFilter).toBe(true);
    expect(getActiveBooksStackItems().map((i) => i.seriesId)).toEqual([
      "series-a",
    ]);
    expect(getLatestWingStatusStripProps().appliedFilter).toEqual({
      query: "ふりーれん",
      rootFolderId: null,
      readStatus: "all",
      tags: ["ファンタジー"],
    });

    // 検索下書きだけ空にして再オープンすると appliedFilter が下書きへ同期される
    act(() => {
      getLatestHeaderProps().onOpenSearch?.();
    });
    act(() => {
      getLatestSearchModalProps().onResetCriteria();
    });
    expect(useBookshelfUiStateStore.getState().searchDraftFilter).toEqual(
      EMPTY_BOOKSHELF_FILTER_CRITERIA,
    );
    act(() => {
      getLatestSearchModalProps().onClose();
    });
    act(() => {
      getLatestHeaderProps().onOpenSearch?.();
    });
    expect(useBookshelfUiStateStore.getState().searchDraftFilter.query).toBe(
      "ふりーれん",
    );

    // 編集済み下書きがある状態で開閉しても上書きされない
    act(() => {
      getLatestSearchModalProps().onChangeCriteria({
        query: "該当なしクエリ",
        rootFolderId: null,
        readStatus: "all",
        tags: [],
      });
    });
    act(() => {
      getLatestSearchModalProps().onClose();
    });
    act(() => {
      getLatestHeaderProps().onOpenSearch?.();
    });
    expect(useBookshelfUiStateStore.getState().searchDraftFilter.query).toBe(
      "該当なしクエリ",
    );

    // 0 件になる条件を「本棚に適用」 -> SeriesGridSection非表示・フィルタ0件案内表示
    seriesGridSpy.mockClear();
    act(() => {
      getLatestSearchModalProps().onApplyToBookshelf();
    });
    expect(seriesGridSpy).not.toHaveBeenCalled();
    expect(
      screen.getByTestId("bookshelf-filter-empty-state"),
    ).toBeInTheDocument();

    // フィルタ0件案内の「絞り込みを解除」ボタンで appliedFilter と searchDraftFilter 双方リセット
    fireEvent.click(screen.getByTestId("bookshelf-filter-empty-clear-button"));
    expect(useBookshelfUiStateStore.getState().appliedFilter).toEqual(
      EMPTY_BOOKSHELF_FILTER_CRITERIA,
    );
    expect(useBookshelfUiStateStore.getState().searchDraftFilter).toEqual(
      EMPTY_BOOKSHELF_FILTER_CRITERIA,
    );
    expect(getLatestSeriesGridProps().items).toHaveLength(2);

    // ツールバーの onClearFilter でも appliedFilter / searchDraftFilter 双方リセット
    act(() => {
      getLatestHeaderProps().onOpenSearch?.();
    });
    act(() => {
      getLatestSearchModalProps().onChangeCriteria({
        query: "AKIRA",
        rootFolderId: null,
        readStatus: "all",
        tags: [],
      });
    });
    act(() => {
      getLatestSearchModalProps().onApplyToBookshelf();
    });
    expect(getLatestSeriesGridProps().items.map((i) => i.seriesId)).toEqual([
      "series-b",
    ]);
    act(() => {
      getLatestToolbarProps().onClearFilter?.();
    });
    expect(useBookshelfUiStateStore.getState().appliedFilter).toEqual(
      EMPTY_BOOKSHELF_FILTER_CRITERIA,
    );
    expect(useBookshelfUiStateStore.getState().searchDraftFilter).toEqual(
      EMPTY_BOOKSHELF_FILTER_CRITERIA,
    );

    // モーダルを開いたままアンマウントすると onRegisterModalBack(null) が呼ばれる
    act(() => {
      getLatestHeaderProps().onOpenSearch?.();
    });
    onRegisterModalBack.mockClear();
    unmount();
    expect(onRegisterModalBack).toHaveBeenCalledWith(null);
  });

  it("検索モーダル内からのシリーズ詳細遷移(TR-01)およびクイック起動(TR-02b)でモーダル閉鎖・検索/ソート/スクロール保持・3スケジューラpauseが実行されること (AC-BS-15, AC-BS-10)", async () => {
    const coverScheduler = createMockCoverExtractionScheduler();
    const metadataController = new MetadataRequestController({
      httpClient: new MockMetadataHttpClient(),
    });
    const metadataPauseSpy = vi.spyOn(metadataController, "pause");
    const enrichmentScheduler = createMockMetadataEnrichmentScheduler();

    const seriesA = createSampleSeriesRecord({
      id: "series-a",
      title: "葬送のフリーレン",
      titleReading: "そうそうのふりーれん",
    });
    const volA = createSampleVolumeRecord({
      id: "vol-a1",
      seriesId: "series-a",
      rootFolderId: "root-1",
    });

    Object.defineProperty(window, "scrollY", {
      configurable: true,
      value: 420,
    });
    useBookshelfUiStateStore.getState().setSortOrder("authorAsc");
    useBookshelfUiStateStore.getState().setAppliedFilter({
      query: "フリーレン",
      rootFolderId: "root-1",
      readStatus: "all",
      tags: [],
    });
    useBookshelfUiStateStore.getState().setSearchDraftFilter({
      query: "ふりーれん",
      rootFolderId: "root-1",
      readStatus: "all",
      tags: [],
    });
    useBookshelfUiStateStore
      .getState()
      .saveSeriesDetailScroll("series-old", 300);

    await renderAndFlush(
      <TestServiceProvider
        driveSyncRootsRepo={createMockDriveSyncRootsRepo({
          listActive: vi.fn(async () => [
            {
              folderId: "root-1",
              folderName: "マンガ本棚",
              displayName: null,
              iconPreset: "manga" as const,
              themePreset: "amber" as const,
              enabled: 1 as const,
              metadataFetchEnabled: 1 as const,
              isSecret: 0 as const,
              addedAt: 1,
              updatedAt: 1,
              deletedAt: null,
            },
          ]),
        })}
        seriesRepo={createMockSeriesRepo({
          listActive: vi.fn(async () => [seriesA]),
        })}
        volumesRepo={createMockVolumesRepo({
          listVisibleByEnabledRoots: vi.fn(async () => [volA]),
        })}
        coverExtractionScheduler={coverScheduler}
        metadataRequestController={metadataController}
        metadataEnrichmentScheduler={enrichmentScheduler}
      >
        <RouterProvider initialPath="/">
          <BookshelfPage
            initialDriveSetupState={{ kind: "ready" }}
            initialRecentHistory={[]}
          />
        </RouterProvider>
      </TestServiceProvider>,
    );

    // 1. ダイアログを開いて詳細遷移 (TR-01)
    act(() => {
      getLatestHeaderProps().onOpenSearch?.();
    });
    expect(getLatestSearchModalProps().isOpen).toBe(true);

    act(() => {
      getLatestSearchModalProps().onOpenDetail("series-a");
    });
    expect(getLatestSearchModalProps().isOpen).toBe(false);
    expect(window.location.pathname).toBe("/series/series-a");
    expect(useBookshelfUiStateStore.getState().scrollY).toBe(420);
    expect(useBookshelfUiStateStore.getState().seriesDetailScroll).toBeNull();
    expect(useBookshelfUiStateStore.getState().sortOrder).toBe("authorAsc");
    expect(useBookshelfUiStateStore.getState().appliedFilter.query).toBe(
      "フリーレン",
    );
    expect(useBookshelfUiStateStore.getState().searchDraftFilter.query).toBe(
      "ふりーれん",
    );

    // 2. ダイアログを開いてクイック起動 (TR-02b)
    act(() => {
      getLatestHeaderProps().onOpenSearch?.();
    });
    expect(getLatestSearchModalProps().isOpen).toBe(true);

    act(() => {
      getLatestSearchModalProps().onQuickRead("series-a", "vol-a1");
    });
    expect(getLatestSearchModalProps().isOpen).toBe(false);
    expect(window.location.pathname).toBe("/read/volume/vol-a1");
    expect(window.history.state).toEqual(
      expect.objectContaining({
        readerOrigin: "bookshelf",
        seriesId: "series-a",
      }),
    );
    expect(coverScheduler.pause).toHaveBeenCalledWith("reader");
    expect(metadataPauseSpy).toHaveBeenCalledWith("reader");
    expect(enrichmentScheduler.pause).toHaveBeenCalledWith("reader");
    expect(useBookshelfUiStateStore.getState().appliedFilter.query).toBe(
      "フリーレン",
    );
    expect(useBookshelfUiStateStore.getState().searchDraftFilter.query).toBe(
      "ふりーれん",
    );
  });

  it("loadShelfDataで有効ルートのみactiveRootsに保持し、失効したappliedFilter/searchDraftFilterのrootFolderIdのみをnullへ自動正規化すること (AC-BS-14)", async () => {
    const seriesA = createSampleSeriesRecord({
      id: "series-a",
      title: "葬送のフリーレン",
      tags: ["ファンタジー"],
    });
    const volA = createSampleVolumeRecord({
      id: "vol-a1",
      seriesId: "series-a",
      rootFolderId: "root-active",
    });

    // appliedFilter は失効ルート、searchDraftFilter も失効ルートを指定した状態で起動
    useBookshelfUiStateStore.getState().setAppliedFilter({
      query: "フリーレン",
      rootFolderId: "root-disabled",
      readStatus: "unread",
      tags: ["ファンタジー"],
    });
    useBookshelfUiStateStore.getState().setSearchDraftFilter({
      query: "下書き",
      rootFolderId: "root-deleted",
      readStatus: "reading",
      tags: ["冒険"],
    });

    const { unmount } = await renderAndFlush(
      <TestServiceProvider
        driveSyncRootsRepo={createMockDriveSyncRootsRepo({
          listActive: vi.fn(async () => [
            {
              folderId: "root-active",
              folderName: "有効棚",
              displayName: null,
              iconPreset: "manga" as const,
              themePreset: "amber" as const,
              enabled: 1 as const,
              metadataFetchEnabled: 1 as const,
              isSecret: 0 as const,
              addedAt: 1,
              updatedAt: 1,
              deletedAt: null,
            },
            {
              folderId: "root-disabled",
              folderName: "無効棚",
              displayName: null,
              iconPreset: "manga" as const,
              themePreset: "amber" as const,
              enabled: 0 as const,
              metadataFetchEnabled: 1 as const,
              isSecret: 0 as const,
              addedAt: 2,
              updatedAt: 2,
              deletedAt: null,
            },
          ]),
        })}
        seriesRepo={createMockSeriesRepo({
          listActive: vi.fn(async () => [seriesA]),
        })}
        volumesRepo={createMockVolumesRepo({
          listVisibleByEnabledRoots: vi.fn(async () => [volA]),
        })}
      >
        <RouterProvider initialPath="/">
          <BookshelfPage
            initialDriveSetupState={{ kind: "ready" }}
            initialRecentHistory={[]}
          />
        </RouterProvider>
      </TestServiceProvider>,
    );

    // 失効した rootFolderId のみ null 化され、他条件は維持される
    expect(useBookshelfUiStateStore.getState().appliedFilter).toEqual({
      query: "フリーレン",
      rootFolderId: null,
      readStatus: "unread",
      tags: ["ファンタジー"],
    });
    expect(useBookshelfUiStateStore.getState().searchDraftFilter).toEqual({
      query: "下書き",
      rootFolderId: null,
      readStatus: "reading",
      tags: ["冒険"],
    });

    // activeRoots には enabled === 1 のルートのみ保持される
    expect(getLatestSearchModalProps().activeRoots).toEqual([
      {
        folderId: "root-active",
        folderName: "有効棚",
        displayName: null,
        resolvedName: "有効棚",
        iconPreset: "manga",
        themePreset: "amber",
        isSecret: false,
      },
    ]);
    act(() => {
      getLatestWingGateListProps().onSelectWing("root-active");
    });
    expect(getLatestWingStatusStripProps().activeRoots).toEqual([
      {
        folderId: "root-active",
        folderName: "有効棚",
        displayName: null,
        resolvedName: "有効棚",
        iconPreset: "manga",
        themePreset: "amber",
        isSecret: false,
      },
    ]);
    unmount();

    // 有効な rootFolderId を指定している場合はリセットされないこと
    useBookshelfUiStateStore.getState().setAppliedFilter({
      query: "",
      rootFolderId: "root-active",
      readStatus: "all",
      tags: [],
    });
    useBookshelfUiStateStore.getState().setSearchDraftFilter({
      query: "",
      rootFolderId: "root-active",
      readStatus: "all",
      tags: [],
    });

    await renderAndFlush(
      <TestServiceProvider
        driveSyncRootsRepo={createMockDriveSyncRootsRepo({
          listActive: vi.fn(async () => [
            {
              folderId: "root-active",
              folderName: "有効棚",
              displayName: null,
              iconPreset: "manga" as const,
              themePreset: "amber" as const,
              enabled: 1 as const,
              metadataFetchEnabled: 1 as const,
              isSecret: 0 as const,
              addedAt: 1,
              updatedAt: 1,
              deletedAt: null,
            },
          ]),
        })}
        seriesRepo={createMockSeriesRepo({
          listActive: vi.fn(async () => [seriesA]),
        })}
        volumesRepo={createMockVolumesRepo({
          listVisibleByEnabledRoots: vi.fn(async () => [volA]),
        })}
      >
        <RouterProvider initialPath="/">
          <BookshelfPage
            initialDriveSetupState={{ kind: "ready" }}
            initialRecentHistory={[]}
          />
        </RouterProvider>
      </TestServiceProvider>,
    );

    expect(useBookshelfUiStateStore.getState().appliedFilter.rootFolderId).toBe(
      "root-active",
    );
    expect(
      useBookshelfUiStateStore.getState().searchDraftFilter.rootFolderId,
    ).toBe("root-active");
  });

  it("subscribeSeriesUpdatedでpublisher・label・tagsをインプレース反映し検索インデックスに即時追従すること (AC-BS-14, AC-MD-12)", async () => {
    const seriesA = createSampleSeriesRecord({
      id: "series-a",
      title: "作品A",
      titleReading: "さくひんa",
      authors: ["著者A"],
      publisher: "旧出版社",
      label: "旧レーベル",
      tags: ["旧タグ"],
    });
    const volA = createSampleVolumeRecord({
      id: "vol-a1",
      seriesId: "series-a",
      rootFolderId: "root-1",
    });
    const enrichmentScheduler = createMockMetadataEnrichmentScheduler();

    await renderAndFlush(
      <TestServiceProvider
        driveSyncRootsRepo={createMockDriveSyncRootsRepo({
          listActive: vi.fn(async () => [
            {
              folderId: "root-1",
              folderName: "Comics",
              displayName: null,
              iconPreset: "manga" as const,
              themePreset: "amber" as const,
              enabled: 1 as const,
              metadataFetchEnabled: 1 as const,
              isSecret: 0 as const,
              addedAt: 1,
              updatedAt: 1,
              deletedAt: null,
            },
          ]),
        })}
        seriesRepo={createMockSeriesRepo({
          listActive: vi.fn(async () => [seriesA]),
        })}
        volumesRepo={createMockVolumesRepo({
          listVisibleByEnabledRoots: vi.fn(async () => [volA]),
        })}
        metadataEnrichmentScheduler={enrichmentScheduler}
      >
        <RouterProvider initialPath="/">
          <BookshelfPage
            initialDriveSetupState={{ kind: "ready" }}
            initialRecentHistory={[]}
          />
        </RouterProvider>
      </TestServiceProvider>,
    );

    act(() => {
      getLatestWingGateListProps().onSelectWing("root-1");
    });
    // 1. publisher のみ更新
    act(() => {
      enrichmentScheduler.emitSeriesUpdated({
        series: { ...seriesA, publisher: "新出版社" },
      });
    });
    expect(getActiveBooksStackItems()[0]!.publisher).toBe("新出版社");

    // 2. label のみ更新
    act(() => {
      enrichmentScheduler.emitSeriesUpdated({
        series: { ...seriesA, publisher: "新出版社", label: "新レーベル" },
      });
    });
    expect(getActiveBooksStackItems()[0]!.label).toBe("新レーベル");

    // 3. tags のみ更新（同じ長さで値変化＋長さ変化）し availableTags と検索に即反映
    act(() => {
      enrichmentScheduler.emitSeriesUpdated({
        series: {
          ...seriesA,
          publisher: "新出版社",
          label: "新レーベル",
          tags: ["新タグ"],
        },
      });
    });
    expect(getActiveBooksStackItems()[0]!.tags).toEqual(["新タグ"]);
    expect(getLatestSearchModalProps().availableTags).toEqual(["新タグ"]);

    act(() => {
      enrichmentScheduler.emitSeriesUpdated({
        series: {
          ...seriesA,
          publisher: "新出版社",
          label: "新レーベル",
          tags: ["新タグ", "追加タグ"],
        },
      });
    });
    expect(getActiveBooksStackItems()[0]!.tags).toEqual(["新タグ", "追加タグ"]);
    expect(getLatestSearchModalProps().availableTags).toEqual([
      "新タグ",
      "追加タグ",
    ]);

    // 4. 更新された publisher / label / tags で検索ヒットする
    act(() => {
      getLatestHeaderProps().onOpenSearch?.();
    });
    act(() => {
      getLatestSearchModalProps().onChangeCriteria({
        query: "新出版社 新レーベル",
        rootFolderId: null,
        readStatus: "all",
        tags: ["追加タグ"],
      });
    });
    expect(
      getLatestSearchModalProps().matchedItems.map((i) => i.seriesId),
    ).toEqual(["series-a"]);

    // 5. 背面 inert によるフォーカス喪失防止のため Header と SearchModal に同一の searchButtonRef が接続されること (AC-BS-16)
    const headerRef = getLatestHeaderProps().searchButtonRef;
    expect(headerRef).toBeDefined();
    expect(getLatestSearchModalProps().fallbackFocusRef).toBe(headerRef);
  });

  it("コレクション関連 Story（WithCollections / WithBrokenSmartCollection / WithCollectionManagerOpen）を同期描画し、破損警告・単一モーダル排他を検証する (AC-BS-18, AC-BS-20, AC-BS-21)", () => {
    const { unmount: unmountCol } = render(<WithCollections />);
    expect(getLatestKineticStageProps().depth).toBe(1);
    expect(getLatestQuickRailProps().activeStackId).toBe("my-shelves");
    unmountCol();

    const { unmount: unmountBroken } = render(<WithBrokenSmartCollection />);
    expect(getLatestKineticStageProps().depth).toBe(2);
    expect(getLatestQuickRailProps().activeStackId).toBe(
      "collection:col-smart-broken",
    );
    // 館内 L2 破損警告の「条件を編集」押下で編集モードの BookshelfSearchModal が開き、fallbackFocusRef は upLevelButtonRef になる
    act(() => {
      getLatestKineticStageProps().onEditBrokenSmartCollection?.(
        "col-smart-broken",
      );
    });
    expect(getLatestSearchModalProps().isOpen).toBe(true);
    expect(getLatestSearchModalProps().editingSmartCollection).toEqual({
      id: "col-smart-broken",
      name: "破損スマート棚",
    });
    expect(getLatestSearchModalProps().criteria).toEqual(
      EMPTY_BOOKSHELF_FILTER_CRITERIA,
    );
    expect(getLatestSearchModalProps().fallbackFocusRef).toBe(
      getLatestBreadcrumbProps().upLevelButtonRef,
    );
    act(() => {
      getLatestKineticStageProps().onRiseToL1();
    });
    expect(getLatestKineticStageProps().depth).toBe(1);
    unmountBroken();

    // all-filtered モードでの破損スマート棚 0件案内と fallbackFocusRef=searchButtonRef 確認
    const { unmount: unmountAllFilteredBroken } = render(
      <WithBrokenSmartCollection
        initialSnapshot={{
          ...stories.WithBrokenSmartCollection.args!.initialSnapshot!,
          initialViewMode: {
            kind: "all-filtered",
            returnToEntranceOnClear: false,
          },
        }}
      />,
    );
    expect(
      screen.getByTestId("bookshelf-filter-empty-state"),
    ).toBeInTheDocument();
    fireEvent.click(
      screen.getByTestId("bookshelf-broken-collection-edit-button"),
    );
    expect(getLatestSearchModalProps().isOpen).toBe(true);
    expect(getLatestSearchModalProps().fallbackFocusRef).toBe(
      getLatestHeaderProps().searchButtonRef,
    );
    fireEvent.click(
      screen.getByTestId("bookshelf-filter-empty-show-all-button"),
    );
    expect(getLatestCollectionBarProps().selectedCollectionId).toBeNull();
    unmountAllFilteredBroken();

    const { unmount: unmountManager } = render(<WithCollectionManagerOpen />);
    expect(getLatestCollectionManagerProps().isOpen).toBe(true);
    expect(
      screen.getByTestId("bookshelf-main-content").hasAttribute("inert"),
    ).toBe(true);
    unmountManager();
  });

  it("loadShelfDataでコレクション＆所属を並列読込し、破損WARN重複抑止・失効selectedCollectionId自動復帰・AND併用絞り込み・0件案内を検証する (AC-BS-18, AC-BS-20)", async () => {
    const seriesA = createSampleSeriesRecord({
      id: "series-a",
      title: "葬送のフリーレン",
      tags: ["ファンタジー"],
    });
    const seriesB = createSampleSeriesRecord({
      id: "series-b",
      title: "ダンジョン飯",
      tags: ["ファンタジー", "グルメ"],
    });
    const volA = createSampleVolumeRecord({
      id: "vol-a1",
      seriesId: "series-a",
      rootFolderId: "root-1",
    });
    const volB = createSampleVolumeRecord({
      id: "vol-b1",
      seriesId: "series-b",
      rootFolderId: "root-1",
    });

    const manualCol: CollectionRecord = {
      id: "col-manual",
      name: "お気に入り",
      kind: "manual",
      smartFilterJson: null,
      sortOrder: 0,
      createdAt: 1,
      updatedAt: 1,
      deletedAt: null,
    };
    const emptyManualCol: CollectionRecord = {
      id: "col-empty",
      name: "空の手動棚",
      kind: "manual",
      smartFilterJson: null,
      sortOrder: 1,
      createdAt: 2,
      updatedAt: 2,
      deletedAt: null,
    };
    const smartCol: CollectionRecord = {
      id: "col-smart",
      name: "ファンタジー棚",
      kind: "smart",
      smartFilterJson: JSON.stringify({
        version: 1,
        criteria: {
          query: "",
          rootFolderId: null,
          readStatus: "all",
          tags: ["ファンタジー"],
        },
      }),
      sortOrder: 2,
      createdAt: 3,
      updatedAt: 3,
      deletedAt: null,
    };
    const brokenSmartCol: CollectionRecord = {
      id: "col-broken",
      name: "壊れた棚",
      kind: "smart",
      smartFilterJson: "{broken",
      sortOrder: 3,
      createdAt: 4,
      updatedAt: 4,
      deletedAt: null,
    };
    const memberships: readonly SeriesCollectionRecord[] = [
      {
        id: "col-manual:series-a",
        collectionId: "col-manual",
        seriesId: "series-a",
        addedAt: 1,
        updatedAt: 1,
        deletedAt: null,
      },
    ];

    // 存在しない selectedCollectionId を事前セット -> loadShelfData で null へ自動復帰すること
    useBookshelfUiStateStore
      .getState()
      .setSelectedCollectionId("col-deleted-id");

    const collectionsRepo = createMockCollectionsRepo({
      listActiveCollections: vi.fn(async () => [
        manualCol,
        emptyManualCol,
        smartCol,
        brokenSmartCol,
      ]),
      listActiveMemberships: vi.fn(async () => memberships),
    });

    await renderAndFlush(
      <TestServiceProvider
        driveSyncRootsRepo={createMockDriveSyncRootsRepo({
          listActive: vi.fn(async () => [
            {
              folderId: "root-1",
              folderName: "Comics",
              displayName: null,
              iconPreset: "manga" as const,
              themePreset: "amber" as const,
              enabled: 1 as const,
              metadataFetchEnabled: 1 as const,
              isSecret: 0 as const,
              addedAt: 1,
              updatedAt: 1,
              deletedAt: null,
            },
          ]),
        })}
        seriesRepo={createMockSeriesRepo({
          listActive: vi.fn(async () => [seriesA, seriesB]),
        })}
        volumesRepo={createMockVolumesRepo({
          listVisibleByEnabledRoots: vi.fn(async () => [volA, volB]),
        })}
        collectionsRepo={collectionsRepo}
      >
        <RouterProvider initialPath="/">
          <BookshelfPage
            initialDriveSetupState={{ kind: "ready" }}
            initialRecentHistory={[]}
          />
        </RouterProvider>
      </TestServiceProvider>,
    );

    expect(useBookshelfUiStateStore.getState().selectedCollectionId).toBeNull();
    // 破損スマート棚の WARN が非機密フォーマットで 1 回記録されること（ID・名称を露出しない）
    const brokenWarns = diagnosticLogger
      .getEntries()
      .filter((entry) =>
        entry.message.includes("破損したスマートコレクション"),
      );
    expect(brokenWarns).toHaveLength(1);
    expect(brokenWarns[0].detail).toBe(
      "count=1, reason=invalid-smart-filter-json",
    );
    expect(brokenWarns[0].detail).not.toContain(brokenSmartCol.id);
    expect(brokenWarns[0].detail).not.toContain(brokenSmartCol.name);

    // 同一 updatedAt で再同期（completedSyncCount 増加）しても重複 WARN が出ないこと
    await act(async () => {
      useDriveSyncStateStore.setState((prev) => ({
        ...prev,
        completedSyncCount: prev.completedSyncCount + 1,
      }));
      await flushMicrotasks();
    });
    const brokenWarnsAfterReload = diagnosticLogger
      .getEntries()
      .filter((entry) =>
        entry.message.includes("破損したスマートコレクション"),
      );
    expect(brokenWarnsAfterReload).toHaveLength(1);

    // 全館絞り込みビューへ切り替え手動コレクション選択 -> series-a のみ表示・isCollectionFiltered=true
    act(() => {
      useBookshelfUiStateStore
        .getState()
        .enterAllFiltered(EMPTY_BOOKSHELF_FILTER_CRITERIA, false);
    });
    act(() => {
      getLatestCollectionBarProps().onSelectCollection("col-manual");
    });
    expect(getLatestToolbarProps().isCollectionFiltered).toBe(true);
    expect(getLatestSeriesGridProps().items.map((i) => i.seriesId)).toEqual([
      "series-a",
    ]);

    // 空手動コレクション選択（appliedFilter なし）-> 「すべての作品を表示」のみ表示
    act(() => {
      getLatestCollectionBarProps().onSelectCollection("col-empty");
    });
    expect(
      screen.getByTestId("bookshelf-filter-empty-show-all-button"),
    ).toBeInTheDocument();
    expect(
      screen.queryByTestId("bookshelf-filter-empty-clear-button"),
    ).toBeNull();

    // 「すべての作品を表示」押下で selectedCollectionId = null に復帰
    fireEvent.click(
      screen.getByTestId("bookshelf-filter-empty-show-all-button"),
    );
    expect(useBookshelfUiStateStore.getState().selectedCollectionId).toBeNull();
    expect(getLatestSeriesGridProps().items).toHaveLength(2);

    // スマートコレクション × appliedFilter の AND 併用（該当あり -> 該当なし）
    act(() => {
      getLatestCollectionBarProps().onSelectCollection("col-smart");
    });
    expect(getLatestSeriesGridProps().items).toHaveLength(2);

    act(() => {
      useBookshelfUiStateStore.getState().setAppliedFilter({
        query: "ダンジョン",
        rootFolderId: null,
        readStatus: "all",
        tags: [],
      });
    });
    expect(getLatestSeriesGridProps().items.map((i) => i.seriesId)).toEqual([
      "series-b",
    ]);

    // AND 併用で 0 件 -> 「絞り込みを解除」「すべての作品を表示」の双方を表示
    act(() => {
      useBookshelfUiStateStore.getState().setAppliedFilter({
        query: "一致しない作品",
        rootFolderId: null,
        readStatus: "all",
        tags: [],
      });
    });
    expect(
      screen.getByTestId("bookshelf-filter-empty-clear-button"),
    ).toBeInTheDocument();
    expect(
      screen.getByTestId("bookshelf-filter-empty-show-all-button"),
    ).toBeInTheDocument();
  });

  it("棚管理モーダル CRUD・スマート棚保存/編集（searchDraftFilter非汚染・単一モーダル排他）・優先度1/2戻る・エラー・アンマウント耐性を検証する (AC-BS-19, AC-BS-20, AC-BS-21)", async () => {
    const seriesA = createSampleSeriesRecord({
      id: "series-a",
      title: "葬送のフリーレン",
      tags: ["ファンタジー"],
    });
    const seriesB = createSampleSeriesRecord({
      id: "series-b",
      title: "AKIRA",
      tags: ["SF"],
    });
    const volA = createSampleVolumeRecord({
      id: "vol-a1",
      seriesId: "series-a",
      rootFolderId: "root-1",
    });
    const volB = createSampleVolumeRecord({
      id: "vol-b1",
      seriesId: "series-b",
      rootFolderId: "root-1",
    });

    const manualCol: CollectionRecord = {
      id: "col-manual",
      name: "お気に入り",
      kind: "manual",
      smartFilterJson: null,
      sortOrder: 0,
      createdAt: 1,
      updatedAt: 1,
      deletedAt: null,
    };
    const smartCol: CollectionRecord = {
      id: "col-smart",
      name: "ファンタジー棚",
      kind: "smart",
      smartFilterJson: JSON.stringify({
        version: 1,
        criteria: {
          query: "",
          rootFolderId: null,
          readStatus: "all",
          tags: ["ファンタジー"],
        },
      }),
      sortOrder: 1,
      createdAt: 2,
      updatedAt: 2,
      deletedAt: null,
    };

    let currentCollections: readonly CollectionRecord[] = [manualCol, smartCol];
    const onRegisterModalBack = vi.fn();

    const collectionsRepo = createMockCollectionsRepo({
      listActiveCollections: vi.fn(async () => currentCollections),
      listActiveMemberships: vi.fn(async () => []),
      createManualCollection: vi
        .fn()
        .mockImplementationOnce(async (name: string) => {
          const next: CollectionRecord = {
            ...manualCol,
            id: "col-created",
            name,
            sortOrder: 2,
          };
          currentCollections = [...currentCollections, next];
          return next;
        })
        .mockRejectedValueOnce(new Error("手動棚作成失敗")),
      renameCollection: vi.fn(async (id: string, name: string) => {
        currentCollections = currentCollections.map((c) =>
          c.id === id ? { ...c, name } : c,
        );
        return currentCollections.find((c) => c.id === id) ?? null;
      }),
      moveCollectionOrder: vi.fn(async () => true),
      softDeleteCollection: vi.fn(async (id: string) => {
        currentCollections = currentCollections.filter((c) => c.id !== id);
        return true;
      }),
      createSmartCollection: vi
        .fn()
        .mockImplementationOnce(async (name: string) => {
          const next: CollectionRecord = {
            ...smartCol,
            id: "col-smart-new",
            name,
            sortOrder: 3,
          };
          currentCollections = [...currentCollections, next];
          return next;
        })
        .mockRejectedValueOnce(new Error("スマート棚保存失敗")),
      updateSmartCollectionFilter: vi.fn(async () => smartCol),
    });

    const { unmount } = await renderAndFlush(
      <TestServiceProvider
        driveSyncRootsRepo={createMockDriveSyncRootsRepo({
          listActive: vi.fn(async () => [
            {
              folderId: "root-1",
              folderName: "Comics",
              displayName: null,
              iconPreset: "manga" as const,
              themePreset: "amber" as const,
              enabled: 1 as const,
              metadataFetchEnabled: 1 as const,
              isSecret: 0 as const,
              addedAt: 1,
              updatedAt: 1,
              deletedAt: null,
            },
          ]),
        })}
        seriesRepo={createMockSeriesRepo({
          listActive: vi.fn(async () => [seriesA, seriesB]),
        })}
        volumesRepo={createMockVolumesRepo({
          listVisibleByEnabledRoots: vi.fn(async () => [volA, volB]),
        })}
        collectionsRepo={collectionsRepo}
      >
        <RouterProvider initialPath="/">
          <BookshelfPage
            initialDriveSetupState={{ kind: "ready" }}
            initialRecentHistory={[]}
            onRegisterModalBack={onRegisterModalBack}
          />
        </RouterProvider>
      </TestServiceProvider>,
    );

    // 1. 館へ入館し棚管理モーダル開閉 & 優先度2戻る
    act(() => {
      getLatestWingGateListProps().onSelectWing("root-1");
    });
    act(() => {
      getLatestKineticStageProps().onOpenManageCollections();
    });
    expect(getLatestCollectionManagerProps().isOpen).toBe(true);
    expect(
      screen.getByTestId("bookshelf-main-content").hasAttribute("inert"),
    ).toBe(true);
    const managerBack = onRegisterModalBack.mock.calls.at(-1)?.[0] as
      (() => void) | null;
    act(() => {
      managerBack?.();
    });
    expect(getLatestCollectionManagerProps().isOpen).toBe(false);

    // 2. 棚管理モーダルでの作成・失敗/クリア・リネーム・並び替え・選択中削除（selectedCollectionId null 復帰）
    act(() => {
      useBookshelfUiStateStore.getState().setSelectedCollectionId("col-manual");
      getLatestKineticStageProps().onOpenManageCollections();
    });
    await act(async () => {
      await getLatestCollectionManagerProps().onCreateManual("新しい手動棚");
    });
    expect(collectionsRepo.createManualCollection).toHaveBeenCalledWith(
      "新しい手動棚",
    );

    await act(async () => {
      await expect(
        getLatestCollectionManagerProps().onCreateManual("失敗棚"),
      ).rejects.toThrow("手動棚作成失敗");
    });
    expect(getLatestCollectionManagerProps().errorMessage).toBe(
      "手動棚作成失敗",
    );
    act(() => {
      getLatestCollectionManagerProps().onClearError?.();
    });
    expect(getLatestCollectionManagerProps().errorMessage).toBeNull();

    await act(async () => {
      await getLatestCollectionManagerProps().onRename(
        "col-manual",
        "改名お気に入り",
      );
      await getLatestCollectionManagerProps().onMoveOrder("col-manual", "down");
      await getLatestCollectionManagerProps().onDelete("col-manual");
    });
    expect(useBookshelfUiStateStore.getState().selectedCollectionId).toBeNull();

    // 3. スマート棚編集モード起動（単一モーダル排他・searchDraftFilter 非汚染・プレビュー全件・更新）
    act(() => {
      useBookshelfUiStateStore.getState().setSearchDraftFilter({
        query: "既存下書き",
        rootFolderId: null,
        readStatus: "all",
        tags: [],
      });
    });

    // 存在しない ID や手動棚 ID での編集要求は無視されること
    act(() => {
      getLatestCollectionManagerProps().onEditSmartFilter("col-unknown");
    });
    expect(getLatestCollectionManagerProps().isOpen).toBe(true);

    // スマート棚 ID での編集起動 -> 管理モーダルが閉じ、検索モーダルが編集モードで開く
    act(() => {
      getLatestCollectionManagerProps().onEditSmartFilter("col-smart");
    });
    expect(getLatestCollectionManagerProps().isOpen).toBe(false);
    expect(getLatestSearchModalProps().isOpen).toBe(true);
    expect(getLatestSearchModalProps().editingSmartCollection).toEqual({
      id: "col-smart",
      name: "ファンタジー棚",
    });
    expect(getLatestSearchModalProps().criteria.tags).toEqual(["ファンタジー"]);
    expect(getLatestSearchModalProps().fallbackFocusRef).toBe(
      getLatestKineticStageProps().manageButtonRef,
    );

    // 編集モードでの条件変更・リセットが store.searchDraftFilter を汚染しないこと
    act(() => {
      getLatestSearchModalProps().onChangeCriteria({
        query: "AKIRA",
        rootFolderId: null,
        readStatus: "all",
        tags: [],
      });
    });
    expect(useBookshelfUiStateStore.getState().searchDraftFilter.query).toBe(
      "既存下書き",
    );
    expect(
      getLatestSearchModalProps().matchedItems.map((i) => i.seriesId),
    ).toEqual(["series-b"]);

    act(() => {
      getLatestSearchModalProps().onResetCriteria();
    });
    expect(getLatestSearchModalProps().criteria).toEqual(
      EMPTY_BOOKSHELF_FILTER_CRITERIA,
    );
    expect(useBookshelfUiStateStore.getState().searchDraftFilter.query).toBe(
      "既存下書き",
    );

    act(() => {
      getLatestSearchModalProps().onChangeCriteria({
        query: "フリーレン",
        rootFolderId: null,
        readStatus: "all",
        tags: [],
      });
    });
    await act(async () => {
      await getLatestSearchModalProps().onUpdateSmartCollection?.();
    });
    expect(collectionsRepo.updateSmartCollectionFilter).toHaveBeenCalledWith(
      "col-smart",
      expect.objectContaining({ query: "フリーレン" }),
    );
    expect(getLatestSearchModalProps().isOpen).toBe(false);
    expect(getLatestSearchModalProps().editingSmartCollection).toBeNull();

    // 4. 通常検索モードから「スマート棚として保存」（成功・失敗・エラークリア）
    act(() => {
      getLatestHeaderProps().onOpenSearch?.();
    });
    await act(async () => {
      await getLatestSearchModalProps().onSaveAsSmartCollection?.(
        "新スマート棚",
      );
    });
    expect(collectionsRepo.createSmartCollection).toHaveBeenCalledWith(
      "新スマート棚",
      expect.objectContaining({ query: "既存下書き" }),
    );
    expect(getLatestSearchModalProps().isOpen).toBe(false);

    act(() => {
      getLatestHeaderProps().onOpenSearch?.();
    });
    await act(async () => {
      await expect(
        getLatestSearchModalProps().onSaveAsSmartCollection?.("失敗スマート棚"),
      ).rejects.toThrow("スマート棚保存失敗");
    });
    expect(getLatestSearchModalProps().smartCollectionErrorMessage).toBe(
      "スマート棚保存失敗",
    );
    act(() => {
      getLatestSearchModalProps().onClearSmartCollectionError?.();
    });
    expect(getLatestSearchModalProps().smartCollectionErrorMessage).toBeNull();

    act(() => {
      getLatestCollectionManagerProps().onClose();
      getLatestSearchModalProps().onClose();
    });
    expect(getLatestSearchModalProps().isOpen).toBe(false);
    unmount();
  });

  it("コレクション保存中の優先度1ブロック・閉鎖抑止・二重送信抑止・アンマウント耐性を検証する (AC-BS-21)", async () => {
    const seriesA = createSampleSeriesRecord({ id: "series-a" });
    const volA = createSampleVolumeRecord({
      id: "vol-a1",
      seriesId: "series-a",
      rootFolderId: "root-1",
    });

    const createDeferred1 = createDeferred<CollectionRecord>();
    const createDeferred2 = createDeferred<CollectionRecord>();
    const onRegisterModalBack = vi.fn();

    const collectionsRepo = createMockCollectionsRepo({
      listActiveCollections: vi.fn(async () => []),
      listActiveMemberships: vi.fn(async () => []),
      createManualCollection: vi
        .fn()
        .mockReturnValueOnce(createDeferred1.promise)
        .mockReturnValueOnce(createDeferred2.promise),
    });

    const { unmount } = await renderAndFlush(
      <TestServiceProvider
        driveSyncRootsRepo={createMockDriveSyncRootsRepo({
          listActive: vi.fn(async () => [
            {
              folderId: "root-1",
              folderName: "Comics",
              displayName: null,
              iconPreset: "manga" as const,
              themePreset: "amber" as const,
              enabled: 1 as const,
              metadataFetchEnabled: 1 as const,
              isSecret: 0 as const,
              addedAt: 1,
              updatedAt: 1,
              deletedAt: null,
            },
          ]),
        })}
        seriesRepo={createMockSeriesRepo({
          listActive: vi.fn(async () => [seriesA]),
        })}
        volumesRepo={createMockVolumesRepo({
          listVisibleByEnabledRoots: vi.fn(async () => [volA]),
        })}
        collectionsRepo={collectionsRepo}
      >
        <RouterProvider initialPath="/">
          <BookshelfPage
            initialDriveSetupState={{ kind: "ready" }}
            initialRecentHistory={[]}
            onRegisterModalBack={onRegisterModalBack}
          />
        </RouterProvider>
      </TestServiceProvider>,
    );

    act(() => {
      getLatestWingGateListProps().onSelectWing("root-1");
    });
    act(() => {
      getLatestKineticStageProps().onOpenManageCollections();
    });

    // 保存開始 -> isSaving=true、保存中の閉鎖/優先度2戻る/二重実行がすべて抑止される
    let pendingPromise!: Promise<void> | void;
    act(() => {
      pendingPromise =
        getLatestCollectionManagerProps().onCreateManual("保存中棚");
    });
    expect(getLatestCollectionManagerProps().isSaving).toBe(true);

    const registeredBack = onRegisterModalBack.mock.calls.at(-1)?.[0] as
      (() => void) | null;
    act(() => {
      registeredBack?.();
      getLatestCollectionManagerProps().onClose();
      getLatestSearchModalProps().onClose();
      getLatestHeaderProps().onOpenSearch?.();
      getLatestKineticStageProps().onOpenManageCollections();
      void getLatestCollectionManagerProps().onCreateManual("二重送信");
    });
    expect(getLatestCollectionManagerProps().isOpen).toBe(true);
    expect(collectionsRepo.createManualCollection).toHaveBeenCalledTimes(1);

    await act(async () => {
      createDeferred1.resolve({
        id: "c1",
        name: "保存中棚",
        kind: "manual",
        smartFilterJson: null,
        sortOrder: 0,
        createdAt: 1,
        updatedAt: 1,
        deletedAt: null,
      });
      await pendingPromise;
    });
    expect(getLatestCollectionManagerProps().isSaving).toBe(false);

    // 非同期完了前にアンマウントしても安全（reject ＆ resolve 双方）
    act(() => {
      void getLatestCollectionManagerProps().onCreateManual("アンマウント棚");
    });
    unmount();
    await act(async () => {
      createDeferred2.reject(new Error("unmounted error"));
      await flushMicrotasks();
    });

    const createDeferred3 = createDeferred<CollectionRecord>();
    const collectionsRepoResolveUnmount = createMockCollectionsRepo({
      listActiveCollections: vi.fn(async () => []),
      listActiveMemberships: vi.fn(async () => []),
      createManualCollection: vi.fn(() => createDeferred3.promise),
    });
    const { unmount: unmount2 } = await renderAndFlush(
      <TestServiceProvider
        driveSyncRootsRepo={createMockDriveSyncRootsRepo({
          listActive: vi.fn(async () => [
            {
              folderId: "root-1",
              folderName: "Comics",
              displayName: null,
              iconPreset: "manga" as const,
              themePreset: "amber" as const,
              enabled: 1 as const,
              metadataFetchEnabled: 1 as const,
              isSecret: 0 as const,
              addedAt: 1,
              updatedAt: 1,
              deletedAt: null,
            },
          ]),
        })}
        seriesRepo={createMockSeriesRepo({
          listActive: vi.fn(async () => [seriesA]),
        })}
        volumesRepo={createMockVolumesRepo({
          listVisibleByEnabledRoots: vi.fn(async () => [volA]),
        })}
        collectionsRepo={collectionsRepoResolveUnmount}
      >
        <RouterProvider initialPath="/">
          <BookshelfPage
            initialDriveSetupState={{ kind: "ready" }}
            initialRecentHistory={[]}
          />
        </RouterProvider>
      </TestServiceProvider>,
    );
    act(() => {
      getLatestKineticStageProps().onOpenManageCollections();
    });
    act(() => {
      void getLatestCollectionManagerProps().onCreateManual(
        "解決前アンマウント",
      );
    });
    unmount2();
    await act(async () => {
      createDeferred3.resolve({
        id: "c3",
        name: "解決前アンマウント",
        kind: "manual",
        smartFilterJson: null,
        sortOrder: 0,
        createdAt: 1,
        updatedAt: 1,
        deletedAt: null,
      });
      await flushMicrotasks();
    });
  });

  it("SCR-01 の main 要素下部に Android Edge-to-Edge セーフエリアパディングが付与されていること (R1-21)", async () => {
    const { unmount } = await renderAndFlush(<LibraryEntrance />);
    const entranceMain = document.querySelector("main");
    expect(entranceMain).not.toBeNull();
    expect(entranceMain).toHaveStyle({
      paddingBottom: "calc(2rem + env(safe-area-inset-bottom, 0px))",
    });
    expect(entranceMain?.style.paddingBottom).toContain(
      "safe-area-inset-bottom",
    );
    unmount();

    await renderAndFlush(<WithSeriesGrid />);
    const wingMain = document.querySelector("main");
    expect(wingMain).not.toBeNull();
    expect(wingMain).toHaveStyle({
      paddingBottom: "env(safe-area-inset-bottom, 0px)",
    });
  });

  it("L0書庫エントランス↔館内・全館絞り込みの遷移・照明テーマ・onRegisterLayerBack・Escape復帰・全館解除自動復帰・L0同期エラー表示を検証すること (AC-BS-22, AC-BS-24, AC-BS-25)", async () => {
    const onRegisterLayerBack = vi.fn();
    const scrollToSpy = vi
      .spyOn(window, "scrollTo")
      .mockImplementation(() => {});

    const rootA: DriveSyncRootRecord = {
      folderId: "root-a",
      folderName: "Comics",
      displayName: "マンガ館",
      iconPreset: "manga",
      themePreset: "emerald",
      enabled: 1,
      metadataFetchEnabled: 1,
      isSecret: 0,
      addedAt: 1,
      updatedAt: 1,
      deletedAt: null,
    };
    const seriesA = createSampleSeriesRecord({
      id: "series-a",
      title: "ダンジョン飯",
      lastReadAt: 500,
    });
    const volA1 = createSampleVolumeRecord({
      id: "vol-a1",
      seriesId: "series-a",
      volumeNumber: 1,
      rootFolderId: "root-a",
      coverStatus: "ready",
      coverBlob: new Blob(["rep"]),
    });
    const volA2 = createSampleVolumeRecord({
      id: "vol-a2",
      seriesId: "series-a",
      volumeNumber: 2,
      volumeLabel: "第2巻",
      rootFolderId: "root-a",
      coverStatus: "pending",
    });
    const scheduler = createMockCoverExtractionScheduler();

    useDriveSyncStateStore.setState({
      phase: "error",
      errorMessage: "L0同期エラーテスト",
    });

    const { unmount } = await renderAndFlush(
      <TestServiceProvider
        driveSyncRootsRepo={createMockDriveSyncRootsRepo({
          listActive: vi.fn(async () => [rootA]),
          countEnabled: vi.fn(async () => 1),
        })}
        seriesRepo={createMockSeriesRepo({
          listActive: vi.fn(async () => [seriesA]),
        })}
        volumesRepo={createMockVolumesRepo({
          listVisibleByEnabledRoots: vi.fn(async () => [volA1, volA2]),
        })}
        readingProgressRepo={createMockReadingProgressRepo({
          listByVolumeIds: vi.fn(
            async () =>
              new Map([
                [
                  "vol-a1",
                  {
                    targetKey: "vol:vol-a1",
                    volumeId: "vol-a1",
                    rawFileName: null,
                    fileSize: null,
                    currentPageIndex: 19,
                    totalPageCount: 20,
                    readStatus: "completed" as const,
                    spreadPageOffset: 0 as const,
                    lastReadAt: 400,
                    updatedAt: 400,
                  },
                ],
                [
                  "vol-a2",
                  {
                    targetKey: "vol:vol-a2",
                    volumeId: "vol-a2",
                    rawFileName: null,
                    fileSize: null,
                    currentPageIndex: 5,
                    totalPageCount: 20,
                    readStatus: "reading" as const,
                    spreadPageOffset: 0 as const,
                    lastReadAt: 500,
                    updatedAt: 500,
                  },
                ],
              ]),
          ),
        })}
        coverExtractionScheduler={scheduler}
      >
        <RouterProvider initialPath="/">
          <BookshelfPage
            initialDriveSetupState={{ kind: "ready" }}
            initialRecentHistory={[]}
            onRegisterLayerBack={onRegisterLayerBack}
          />
        </RouterProvider>
      </TestServiceProvider>,
    );

    // L0 表示中: 同期エラーアラート・onRegisterLayerBack(null)・quickLaunchVolume(vol-a2) の pending 監視
    expect(screen.getByTestId("library-entrance-view")).toBeInTheDocument();
    expect(screen.getByTestId("bookshelf-sync-error")).toHaveTextContent(
      "L0同期エラーテスト",
    );
    expect(onRegisterLayerBack).toHaveBeenLastCalledWith(null);
    expect(viewportObserverSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({
        pendingVolumeIds: ["vol-a2"],
        scanKey: "entrance",
      }),
    );

    // subscribeVolumeUpdated で quickLaunchVolume (vol-a2) がインプレース更新されること
    const updatedQuickBlob = new Blob(["quick-webp"]);
    act(() => {
      scheduler.emitVolumeUpdated({
        volumeId: "vol-a2",
        seriesId: "series-a",
        coverStatus: "ready",
        coverBlob: updatedQuickBlob,
        coverUpdatedAt: 999,
      });
    });
    expect(getLatestQuickResumeBarProps().item?.volume.coverStatus).toBe(
      "ready",
    );
    expect(getLatestQuickResumeBarProps().item?.volume.coverBlob).toBe(
      updatedQuickBlob,
    );

    // representativeVolume (vol-a1) のみ一致する更新では quickLaunchVolume を保持したまま representativeVolume を更新すること
    const updatedRepBlob = new Blob(["rep-webp"]);
    act(() => {
      scheduler.emitVolumeUpdated({
        volumeId: "vol-a1",
        seriesId: "series-a",
        coverStatus: "ready",
        coverBlob: updatedRepBlob,
        coverUpdatedAt: 1000,
      });
    });
    expect(getLatestQuickResumeBarProps().item?.volume.coverBlob).toBe(
      updatedQuickBlob,
    );

    // 館へ入館 -> emerald テーマ適用・onRegisterLayerBack 登録・Escape キー復帰
    Object.defineProperty(window, "scrollY", {
      configurable: true,
      value: 240,
    });
    act(() => {
      getLatestWingGateListProps().onSelectWing("root-a");
    });
    expect(screen.getByTestId("bookshelf-page")).toHaveAttribute(
      "data-wing-mode",
      "wing",
    );
    expect(screen.getByTestId("bookshelf-page")).toHaveAttribute(
      "data-wing-theme",
      "emerald",
    );
    const registeredLayerBack = onRegisterLayerBack.mock.calls.at(-1)?.[0] as
      (() => void) | null;
    expect(typeof registeredLayerBack).toBe("function");

    // Enter キーは無視、Escape キーで L0 エントランスへ復帰＆entranceScrollY復元
    scrollToSpy.mockClear();
    fireEvent.keyDown(window, { key: "Enter" });
    expect(useBookshelfUiStateStore.getState().viewMode.kind).toBe("wing");
    fireEvent.keyDown(window, { key: "Escape" });
    expect(useBookshelfUiStateStore.getState().viewMode).toEqual({
      kind: "entrance",
    });
    expect(scrollToSpy).toHaveBeenCalledWith(0, 240);

    // L0 から全館検索を「本棚に適用」 -> all-filtered (returnToEntranceOnClear=true) -> 絞り込み解除で L0 自動復帰
    act(() => {
      getLatestHeaderProps().onOpenSearch?.();
    });
    act(() => {
      getLatestSearchModalProps().onChangeCriteria({
        query: "ダンジョン",
        rootFolderId: null,
        readStatus: "all",
        tags: [],
      });
    });
    act(() => {
      getLatestSearchModalProps().onApplyToBookshelf();
    });
    expect(useBookshelfUiStateStore.getState().viewMode).toEqual({
      kind: "all-filtered",
      returnToEntranceOnClear: true,
    });
    expect(getLatestBreadcrumbProps().mode).toBe("all-filtered");

    act(() => {
      getLatestToolbarProps().onClearFilter?.();
    });
    expect(useBookshelfUiStateStore.getState().viewMode).toEqual({
      kind: "entrance",
    });

    // 再度入館し、登録済み onRegisterLayerBack ハンドラ経由で L0 復帰できること
    act(() => {
      getLatestWingGateListProps().onSelectWing("root-a");
    });
    const layerBackHandler = onRegisterLayerBack.mock.calls.at(-1)?.[0] as
      (() => void) | null;
    act(() => {
      layerBackHandler?.();
    });
    expect(useBookshelfUiStateStore.getState().viewMode).toEqual({
      kind: "entrance",
    });
    unmount();
  });

  it("入館中のルートが無効化・削除されていた場合は loadShelfData 完了時に L0 エントランスへ安全フォールバックし、未知館スナップショットも安全描画すること (AC-BS-25)", async () => {
    const activeRoot: DriveSyncRootRecord = {
      folderId: "root-active",
      folderName: "有効館",
      displayName: null,
      iconPreset: "manga",
      themePreset: "amber",
      enabled: 1,
      metadataFetchEnabled: 1,
      isSecret: 0,
      addedAt: 1,
      updatedAt: 1,
      deletedAt: null,
    };
    const seriesA = createSampleSeriesRecord({ id: "series-a" });
    const volA = createSampleVolumeRecord({
      id: "vol-a1",
      seriesId: "series-a",
      rootFolderId: "root-active",
    });

    // 入館先 root-removed が無効化された状態で SCR-04 から復帰したケース
    useBookshelfUiStateStore.getState().enterWing("root-removed", {
      query: "旧検索",
      rootFolderId: "root-removed",
      readStatus: "reading",
      tags: [],
    });

    const { unmount } = await renderAndFlush(
      <TestServiceProvider
        driveSyncRootsRepo={createMockDriveSyncRootsRepo({
          listActive: vi.fn(async () => [activeRoot]),
          countEnabled: vi.fn(async () => 1),
        })}
        seriesRepo={createMockSeriesRepo({
          listActive: vi.fn(async () => [seriesA]),
        })}
        volumesRepo={createMockVolumesRepo({
          listVisibleByEnabledRoots: vi.fn(async () => [volA]),
        })}
      >
        <RouterProvider initialPath="/">
          <BookshelfPage
            initialDriveSetupState={{ kind: "ready" }}
            initialRecentHistory={[]}
          />
        </RouterProvider>
      </TestServiceProvider>,
    );

    expect(useBookshelfUiStateStore.getState().viewMode).toEqual({
      kind: "entrance",
    });
    expect(useBookshelfUiStateStore.getState().appliedFilter).toEqual(
      EMPTY_BOOKSHELF_FILTER_CRITERIA,
    );
    expect(screen.getByTestId("library-entrance-view")).toBeInTheDocument();
    unmount();

    // activeRoots に存在しない rootFolderId のスナップショットでもデフォルトアイコン・folderId名・amberテーマで安全描画すること
    await renderAndFlush(
      <TestServiceProvider>
        <RouterProvider initialPath="/">
          <BookshelfPage
            initialSnapshot={{
              driveSetupState: { kind: "ready" },
              initialViewMode: { kind: "wing", rootFolderId: "root-missing" },
              seriesItems: [
                {
                  seriesId: "s-1",
                  title: "作品A",
                  titleReading: "さくひんa",
                  authors: [],
                  publisher: "",
                  label: "",
                  tags: [],
                  rootFolderIds: ["root-missing"],
                  volumeCount: 1,
                  completedCount: 0,
                  readStatus: "unread",
                  lastReadAt: null,
                  latestVolumeAddedAt: 1,
                  seriesAddedAt: 1,
                  representativeVolume: volA,
                  quickLaunchVolume: volA,
                  quickLaunchVolumeId: volA.id,
                  quickLaunchKind: "start",
                  quickLaunchProgressPercent: null,
                  quickLaunchLabel: "読む (第1巻)",
                  volumeCountByRootFolderId: { "root-missing": 1 },
                },
              ],
              activeRoots: [],
              recentHistory: [],
            }}
          />
        </RouterProvider>
      </TestServiceProvider>,
    );
    expect(screen.getByTestId("bookshelf-page")).toHaveAttribute(
      "data-wing-theme",
      "amber",
    );
    expect(getLatestBreadcrumbProps()).toEqual({
      mode: "wing",
      wingIcon: "📚",
      wingName: "root-missing",
      activeL1Title: "閲覧デスク",
      activeL2Title: undefined,
      onReturnToEntrance: expect.any(Function),
      onRiseToWingRoot: expect.any(Function),
      onRiseToL1: expect.any(Function),
      upLevelButtonRef: expect.any(Object),
    });
  });

  it("館内3D集密書架のL1↔L2階層遷移・隣接ナビ・クイックレール・優先度4.5(L2→L1→L0)・キーボードガード・書架別スクロール往復復元を検証すること (AC-BS-26, AC-BS-27, AC-BS-28, AC-BS-29, AC-BS-30)", async () => {
    const root1: DriveSyncRootRecord = {
      folderId: "root-1",
      folderName: "マンガ本棚",
      displayName: "マンガ本館",
      iconPreset: "manga",
      themePreset: "amber",
      enabled: 1,
      metadataFetchEnabled: 1,
      isSecret: 0,
      addedAt: 1_730_000_000_000,
      updatedAt: 1_730_000_000_000,
      deletedAt: null,
    };
    const seriesA = createSampleSeriesRecord({
      id: "series-a",
      title: "葬送のフリーレン",
      titleReading: "そうそうのふりーれん",
      authors: ["山田鐘人"],
      publisher: "小学館",
      label: "少年サンデー",
      tags: ["ファンタジー", "冒険"],
    });
    const seriesB = createSampleSeriesRecord({
      id: "series-b",
      title: "AKIRA",
      titleReading: "あきら",
      authors: ["大友克洋"],
      publisher: "講談社",
      label: "KCデラックス",
      tags: ["SF"],
    });
    const volA = createSampleVolumeRecord({
      id: "vol-a1",
      seriesId: "series-a",
      rootFolderId: "root-1",
      coverStatus: "pending",
    });
    const volB = createSampleVolumeRecord({
      id: "vol-b1",
      seriesId: "series-b",
      rootFolderId: "root-1",
      coverStatus: "pending",
    });

    const onRegisterLayerBack = vi.fn();

    const { unmount } = await renderAndFlush(
      <TestServiceProvider
        driveSyncRootsRepo={createMockDriveSyncRootsRepo({
          listActive: vi.fn(async () => [root1]),
        })}
        seriesRepo={createMockSeriesRepo({
          listActive: vi.fn(async () => [seriesA, seriesB]),
        })}
        volumesRepo={createMockVolumesRepo({
          listVisibleByEnabledRoots: vi.fn(async () => [volA, volB]),
        })}
      >
        <RouterProvider initialPath="/">
          <BookshelfPage
            initialDriveSetupState={{ kind: "ready" }}
            initialRecentHistory={[]}
            onRegisterLayerBack={onRegisterLayerBack}
          />
        </RouterProvider>
      </TestServiceProvider>,
    );

    // L0 から入館すると L1 先頭（reading-desk）から開く
    act(() => {
      getLatestWingGateListProps().onSelectWing("root-1");
    });
    expect(getLatestKineticStageProps().depth).toBe(1);
    expect(getLatestKineticStageProps().activeIndex).toBe(0);
    expect(getLatestQuickRailProps().activeStackId).toBe("reading-desk");

    // 境界クランプ: 左端で onStepPrev / onStepStack(-1) しても変化しない
    act(() => {
      getLatestNeighborNavProps().onStepPrev();
      getLatestKineticStageProps().onStepStack(-1);
    });
    expect(getLatestQuickRailProps().activeStackId).toBe("reading-desk");

    // 隣接ナビ onStepNext でタイトル五十音書架へ移動
    act(() => {
      getLatestNeighborNavProps().onStepNext();
    });
    expect(getLatestQuickRailProps().activeStackId).toBe("title-kana");
    expect(getLatestNeighborNavProps().prevTitle).toBe("閲覧デスク");
    expect(getLatestNeighborNavProps().nextTitle).toBe("ジャンル書架");

    // ArrowRight / ArrowLeft キーボードで書架移動（修飾キー・IME・フォーム要素はガード）
    act(() => {
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowRight", ctrlKey: true }),
      );
      window.dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowRight", isComposing: true }),
      );
    });
    expect(getLatestQuickRailProps().activeStackId).toBe("title-kana");

    const inputEl = document.createElement("input");
    document.body.appendChild(inputEl);
    act(() => {
      fireEvent.keyDown(inputEl, { key: "ArrowRight" });
      fireEvent.keyDown(inputEl, { key: "Escape" });
    });
    expect(getLatestQuickRailProps().activeStackId).toBe("title-kana");
    inputEl.remove();

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight" }));
    });
    expect(getLatestQuickRailProps().activeStackId).toBe("genre");

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft" }));
    });
    expect(getLatestQuickRailProps().activeStackId).toBe("title-kana");

    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight" }));
    });
    expect(getLatestQuickRailProps().activeStackId).toBe("genre");

    // L1 書架のスクロール位置を保存し、L2 へダイブ
    act(() => {
      getLatestKineticStageProps().onShelfScrollTopChange?.(180);
    });
    expect(
      useBookshelfUiStateStore.getState().wingNavigation.shelfScrollPositions[
        "L1:genre"
      ],
    ).toBe(180);

    act(() => {
      getLatestKineticStageProps().onDiveIntoSubBay(
        "genre",
        "genre:ファンタジー",
      );
    });
    expect(getLatestKineticStageProps().depth).toBe(2);
    expect(getLatestBreadcrumbProps().activeL1Title).toBe("ジャンル書架");
    expect(getLatestBreadcrumbProps().activeL2Title).toBe("ファンタジー");
    expect(getLatestQuickRailProps().activeStackId).toBe("genre:ファンタジー");

    // 正面書架限定表紙監視: L2 genre:ファンタジー では series-a の vol-a1 のみ監視し scanKey が連動する
    expect(viewportObserverSpy.mock.calls.at(-1)?.[0]).toEqual(
      expect.objectContaining({
        pendingVolumeIds: ["vol-a1"],
        scanKey: "wing:root-1:L2:genre:ファンタジー:lastReadDesc:C0:T0-0",
      }),
    );

    // L2 同階層切替（クイックレール経由）＆ L2 スクロール保存
    act(() => {
      getLatestQuickRailProps().onSelectStack("genre:SF");
    });
    expect(getLatestQuickRailProps().activeStackId).toBe("genre:SF");
    expect(viewportObserverSpy.mock.calls.at(-1)?.[0]).toEqual(
      expect.objectContaining({
        pendingVolumeIds: ["vol-b1"],
        scanKey: "wing:root-1:L2:genre:SF:lastReadDesc:C0:T0-0",
      }),
    );

    act(() => {
      getLatestKineticStageProps().onShelfScrollTopChange?.(260);
    });
    expect(getLatestKineticStageProps().savedScrollTop).toBe(260);

    // 往復復元: SCR-02 等へ遷移して再マウントしても L2 パスと savedScrollTop(260) が復元される
    unmount();
    const { unmount: unmountReturn } = await renderAndFlush(
      <TestServiceProvider
        driveSyncRootsRepo={createMockDriveSyncRootsRepo({
          listActive: vi.fn(async () => [root1]),
        })}
        seriesRepo={createMockSeriesRepo({
          listActive: vi.fn(async () => [seriesA, seriesB]),
        })}
        volumesRepo={createMockVolumesRepo({
          listVisibleByEnabledRoots: vi.fn(async () => [volA, volB]),
        })}
      >
        <RouterProvider initialPath="/">
          <BookshelfPage
            initialDriveSetupState={{ kind: "ready" }}
            initialRecentHistory={[]}
            onRegisterLayerBack={onRegisterLayerBack}
          />
        </RouterProvider>
      </TestServiceProvider>,
    );
    expect(getLatestKineticStageProps().depth).toBe(2);
    expect(getLatestQuickRailProps().activeStackId).toBe("genre:SF");
    expect(getLatestKineticStageProps().savedScrollTop).toBe(260);

    // 優先度 4.5 (onRegisterLayerBack): L2 → 親 L1 へ浮上（L1 スクロール 180 も復元）
    const layerBackAtL2 = onRegisterLayerBack.mock.calls.at(-1)?.[0];
    expect(typeof layerBackAtL2).toBe("function");
    act(() => {
      layerBackAtL2();
    });
    expect(getLatestKineticStageProps().depth).toBe(1);
    expect(getLatestQuickRailProps().activeStackId).toBe("genre");
    expect(getLatestKineticStageProps().savedScrollTop).toBe(180);

    // L1 ディレクトリ書架の正面書架表紙監視: children の previewVolumes のみ監視
    expect(viewportObserverSpy.mock.calls.at(-1)?.[0]).toEqual(
      expect.objectContaining({
        pendingVolumeIds: expect.arrayContaining(["vol-a1", "vol-b1"]),
        scanKey: "wing:root-1:L1:genre:lastReadDesc:C0:T0-0",
      }),
    );

    // L2 へ再ダイブしてからパンくず館名クリック (onRiseToWingRoot) で閲覧デスクへ復帰
    act(() => {
      getLatestKineticStageProps().onDiveIntoSubBay("genre", "genre:SF");
    });
    expect(getLatestKineticStageProps().depth).toBe(2);
    act(() => {
      getLatestBreadcrumbProps().onRiseToWingRoot?.();
    });
    expect(getLatestKineticStageProps().depth).toBe(1);
    expect(getLatestQuickRailProps().activeStackId).toBe("reading-desk");

    // 再度 L2 へダイブして Escape キー 2 回で L2 → L1 → L0 へ段階復帰
    act(() => {
      getLatestKineticStageProps().onDiveIntoSubBay("genre", "genre:SF");
    });
    expect(getLatestKineticStageProps().depth).toBe(2);
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });
    expect(getLatestKineticStageProps().depth).toBe(1);
    expect(getLatestQuickRailProps().activeStackId).toBe("genre");
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });
    expect(screen.getByTestId("library-entrance-view")).toBeInTheDocument();
    expect(onRegisterLayerBack.mock.calls.at(-1)?.[0]).toBeNull();
    unmountReturn();
  });

  it("滞在中のL2/L1消滅時のreconcileWingNavigation安全フォールバック・破損スマート棚編集のfallbackFocusRef契約・prefersReducedMotionを検証すること (AC-BS-28, AC-BS-30)", async () => {
    const root1: DriveSyncRootRecord = {
      folderId: "root-1",
      folderName: "マンガ本棚",
      displayName: "マンガ本館",
      iconPreset: "manga",
      themePreset: "amber",
      enabled: 1,
      metadataFetchEnabled: 1,
      isSecret: 0,
      addedAt: 1_730_000_000_000,
      updatedAt: 1_730_000_000_000,
      deletedAt: null,
    };
    const seriesA = createSampleSeriesRecord({
      id: "series-a",
      title: "作品A",
      titleReading: "さくひんa",
      tags: [],
      authors: [],
    });
    const volA = createSampleVolumeRecord({
      id: "vol-a1",
      seriesId: "series-a",
      rootFolderId: "root-1",
      coverStatus: "ready",
    });
    const brokenCollection: CollectionRecord = {
      id: "col-broken",
      name: "破損スマート棚",
      kind: "smart",
      smartFilterJson: "{broken",
      sortOrder: 0,
      createdAt: 1_730_000_000_000,
      updatedAt: 1_730_000_000_000,
      deletedAt: null,
    };

    // matchMedia (prefers-reduced-motion: reduce) 変更購読を検証
    let mediaMatches = true;
    const listeners = new Set<() => void>();
    const originalMatchMedia = window.matchMedia;
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      writable: true,
      value: vi.fn((query: string) => ({
        get matches() {
          return query.includes("prefers-reduced-motion")
            ? mediaMatches
            : false;
        },
        media: query,
        addEventListener: (_: string, cb: () => void) => listeners.add(cb),
        removeEventListener: (_: string, cb: () => void) =>
          listeners.delete(cb),
      })),
    });

    try {
      // 存在しない L2 (genre:消滅済み) と 存在しない親 L1 (genre) をストアへ設定した状態で入館表示
      useBookshelfUiStateStore.getState().enterWing("root-1");
      useBookshelfUiStateStore
        .getState()
        .diveIntoL2Stack("genre", "genre:消滅済み");

      const { unmount } = await renderAndFlush(
        <TestServiceProvider
          driveSyncRootsRepo={createMockDriveSyncRootsRepo({
            listActive: vi.fn(async () => [root1]),
          })}
          seriesRepo={createMockSeriesRepo({
            listActive: vi.fn(async () => [seriesA]),
          })}
          volumesRepo={createMockVolumesRepo({
            listVisibleByEnabledRoots: vi.fn(async () => [volA]),
          })}
          collectionsRepo={createMockCollectionsRepo({
            listActiveCollections: vi.fn(async () => [brokenCollection]),
          })}
        >
          <RouterProvider initialPath="/">
            <BookshelfPage
              initialDriveSetupState={{ kind: "ready" }}
              initialRecentHistory={[]}
            />
          </RouterProvider>
        </TestServiceProvider>,
      );

      // genre L1 自体がタグ0件で消滅しているため reading-desk へ安全フォールバック＆ストア整合
      expect(getLatestKineticStageProps().depth).toBe(1);
      expect(getLatestQuickRailProps().activeStackId).toBe("reading-desk");
      expect(useBookshelfUiStateStore.getState().wingNavigation).toEqual(
        expect.objectContaining({
          activeL1StackId: "reading-desk",
          activeL2ParentStackId: null,
          activeL2StackId: null,
        }),
      );
      expect(getLatestKineticStageProps().prefersReducedMotion).toBe(true);
      expect(getLatestQuickRailProps().prefersReducedMotion).toBe(true);

      // prefers-reduced-motion が false へ変化した際の追従
      mediaMatches = false;
      act(() => {
        for (const cb of listeners) {
          cb();
        }
      });
      expect(getLatestKineticStageProps().prefersReducedMotion).toBe(false);

      // マイ書架 L2 破損スマート棚へダイブし、条件を編集起動時の fallbackFocusRef が upLevelButtonRef であること
      act(() => {
        getLatestKineticStageProps().onDiveIntoSubBay(
          "my-shelves",
          "collection:col-broken",
        );
      });
      expect(getLatestKineticStageProps().depth).toBe(2);
      act(() => {
        getLatestKineticStageProps().onEditBrokenSmartCollection?.(
          "col-broken",
        );
      });
      expect(getLatestSearchModalProps().isOpen).toBe(true);
      expect(getLatestSearchModalProps().fallbackFocusRef).toBe(
        getLatestBreadcrumbProps().upLevelButtonRef,
      );

      // 閉じて CollectionManagerModal 経由の編集起動では fallbackFocusRef が manageButtonRef であること
      act(() => {
        getLatestSearchModalProps().onClose();
      });
      act(() => {
        getLatestKineticStageProps().onOpenManageCollections();
      });
      act(() => {
        getLatestCollectionManagerProps().onEditSmartFilter("col-broken");
      });
      expect(getLatestSearchModalProps().fallbackFocusRef).toBe(
        getLatestCollectionManagerProps().fallbackFocusRef,
      );
      unmount();
    } finally {
      Object.defineProperty(window, "matchMedia", {
        configurable: true,
        writable: true,
        value: originalMatchMedia,
      });
    }
  });

  it("MK-4 新設 Story（WithBookPulloutPreview / WithWarpHighlight）を同期描画し、本引き抜きプレビューの背面inert・優先度2戻る・トリガー捕捉・ライブ反映・同期削除耐性を検証する (AC-BS-33, AC-BS-34)", async () => {
    // 1. WithBookPulloutPreview ストーリー描画検証
    const { unmount: unmountPreviewStory } = render(<WithBookPulloutPreview />);
    expect(screen.getByTestId("bookshelf-main-content")).toHaveAttribute(
      "inert",
    );
    expect(getLatestBookPulloutPreviewProps().item?.seriesId).toBe(
      "series-frieren",
    );
    expect(getLatestBookPulloutPreviewProps().wingName).toBe("マンガ本館");
    unmountPreviewStory();

    // 2. WithWarpHighlight ストーリー描画検証
    const { unmount: unmountWarpStory } = render(<WithWarpHighlight />);
    expect(screen.getByTestId("bookshelf-main-content")).not.toHaveAttribute(
      "inert",
    );
    expect(getLatestKineticStageProps().warpHighlightSeriesId).toBe(
      "series-dungeon",
    );
    expect(getLatestKineticStageProps().activeShelfKey).toBe(
      "L2:genre:genre:ファンタジー",
    );
    unmountWarpStory();

    // 3. 通常マウントでタイルタップ -> トリガー捕捉・ハイライト解除・プレビュー開閉・優先度2戻る・ライブ更新・同期削除耐性
    const root1: DriveSyncRootRecord = {
      folderId: "root-1",
      folderName: "マンガ本棚",
      displayName: "マンガ本館",
      iconPreset: "manga",
      themePreset: "amber",
      enabled: 1,
      metadataFetchEnabled: 1,
      isSecret: 0,
      addedAt: 1000,
      updatedAt: 1000,
      deletedAt: null,
    };
    const seriesA = createSampleSeriesRecord({
      id: "series-a",
      title: "葬送のフリーレン",
      tags: ["ファンタジー"],
    });
    const seriesB = createSampleSeriesRecord({
      id: "series-b",
      title: "ダンジョン飯",
      tags: ["ファンタジー"],
    });
    const volA = createSampleVolumeRecord({
      id: "vol-a1",
      seriesId: "series-a",
      rootFolderId: "root-1",
    });
    const volB = createSampleVolumeRecord({
      id: "vol-b1",
      seriesId: "series-b",
      rootFolderId: "root-1",
    });
    let currentSeries = [seriesA, seriesB];
    let currentVolumes = [volA, volB];
    const coverScheduler = createMockCoverExtractionScheduler();
    const enrichmentScheduler = createMockMetadataEnrichmentScheduler();
    const onRegisterModalBack = vi.fn();

    const { unmount } = await renderAndFlush(
      <TestServiceProvider
        driveSyncRootsRepo={createMockDriveSyncRootsRepo({
          listActive: vi.fn(async () => [root1]),
        })}
        seriesRepo={createMockSeriesRepo({
          listActive: vi.fn(async () => currentSeries),
        })}
        volumesRepo={createMockVolumesRepo({
          listVisibleByEnabledRoots: vi.fn(async () => currentVolumes),
        })}
        coverExtractionScheduler={coverScheduler}
        metadataEnrichmentScheduler={enrichmentScheduler}
      >
        <RouterProvider initialPath="/">
          <BookshelfPage
            initialDriveSetupState={{ kind: "ready" }}
            initialRecentHistory={[]}
            onRegisterModalBack={onRegisterModalBack}
          />
        </RouterProvider>
      </TestServiceProvider>,
    );

    // 館へ入館し、ワープハイライト状態を設定した上でタイルタップ
    act(() => {
      getLatestWingGateListProps().onSelectWing("root-1");
    });
    act(() => {
      useBookshelfUiStateStore.getState().warpToShelf({
        rootFolderId: "root-1",
        l1StackId: "genre",
        l2StackId: "genre:ファンタジー",
        seriesId: "series-a",
      });
    });
    expect(getLatestKineticStageProps().warpHighlightSeriesId).toBe("series-a");

    const triggerButton = document.createElement("button");
    document.body.appendChild(triggerButton);
    try {
      act(() => {
        getLatestKineticStageProps().onSelectBook("series-a", triggerButton);
      });
      // ハイライト解除・プレビュー表示・トリガー捕捉・背面 inert
      expect(getLatestKineticStageProps().warpHighlightSeriesId).toBeNull();
      expect(getLatestBookPulloutPreviewProps().item?.seriesId).toBe(
        "series-a",
      );
      expect(getLatestBookPulloutPreviewProps().fallbackFocusRef?.current).toBe(
        triggerButton,
      );
      expect(screen.getByTestId("bookshelf-main-content")).toHaveAttribute(
        "inert",
      );

      // プレビュー表示中に表紙抽出＆書誌補完イベントがライブ反映されること
      const readyBlob = new Blob(["webp"], { type: "image/webp" });
      act(() => {
        coverScheduler.emitVolumeUpdated({
          volumeId: "vol-a1",
          seriesId: "series-a",
          coverStatus: "ready",
          coverBlob: readyBlob,
          coverUpdatedAt: 3000,
        });
        enrichmentScheduler.emitSeriesUpdated({
          series: {
            ...seriesA,
            title: "葬送のフリーレン（補完済）",
          },
        });
      });
      expect(getLatestBookPulloutPreviewProps().item?.title).toBe(
        "葬送のフリーレン（補完済）",
      );
      expect(
        getLatestBookPulloutPreviewProps().item?.representativeVolume.coverBlob,
      ).toBe(readyBlob);

      // 優先度 2 モーダル戻るでプレビューが閉じて背面 inert 解除されること
      const modalBackHandler = onRegisterModalBack.mock.calls.at(-1)?.[0];
      expect(typeof modalBackHandler).toBe("function");
      act(() => {
        modalBackHandler();
      });
      expect(getLatestBookPulloutPreviewProps().item).toBeNull();
      expect(screen.getByTestId("bookshelf-main-content")).not.toHaveAttribute(
        "inert",
      );

      // triggerElement 省略時は document.activeElement（HTMLElement / 非HTMLElement）へフォールバックすること
      triggerButton.focus();
      act(() => {
        getLatestKineticStageProps().onSelectBook("series-a");
      });
      expect(getLatestBookPulloutPreviewProps().fallbackFocusRef?.current).toBe(
        triggerButton,
      );

      // バックグラウンド同期でプレビュー中の作品が削除された場合、item=null となり背面 inert が固着しないこと
      currentSeries = [seriesB];
      currentVolumes = [volB];
      await act(async () => {
        useDriveSyncStateStore.setState((state) => ({
          completedSyncCount: state.completedSyncCount + 1,
        }));
        await flushMicrotasks();
      });
      expect(getLatestBookPulloutPreviewProps().item).toBeNull();
      expect(screen.getByTestId("bookshelf-main-content")).not.toHaveAttribute(
        "inert",
      );

      // activeElement が非 HTMLElement (null) のときのフォールバック分岐
      const originalActiveElement = Object.getOwnPropertyDescriptor(
        Document.prototype,
        "activeElement",
      );
      Object.defineProperty(document, "activeElement", {
        configurable: true,
        get: () => null,
      });
      try {
        act(() => {
          getLatestKineticStageProps().onSelectBook("series-b");
        });
        expect(
          getLatestBookPulloutPreviewProps().fallbackFocusRef?.current,
        ).toBeNull();
        act(() => {
          getLatestBookPulloutPreviewProps().onClose();
        });
        expect(getLatestBookPulloutPreviewProps().item).toBeNull();
      } finally {
        if (originalActiveElement) {
          Object.defineProperty(
            document,
            "activeElement",
            originalActiveElement,
          );
        }
      }
    } finally {
      triggerButton.remove();
    }

    unmount();
  });

  it("検索モーダルからの「棚へ →」ワープ（L0起点・館内起点）で entranceScrollY 保存・モーダル閉鎖・L2ワープ・スクロール消費を検証する (AC-BS-34)", async () => {
    const root1: DriveSyncRootRecord = {
      folderId: "root-1",
      folderName: "マンガ本棚",
      displayName: "マンガ本館",
      iconPreset: "manga",
      themePreset: "amber",
      enabled: 1,
      metadataFetchEnabled: 1,
      isSecret: 0,
      addedAt: 1000,
      updatedAt: 1000,
      deletedAt: null,
    };
    const root2: DriveSyncRootRecord = {
      folderId: "root-2",
      folderName: "SF本棚",
      displayName: "SF特設館",
      iconPreset: "art",
      themePreset: "sapphire",
      enabled: 1,
      metadataFetchEnabled: 1,
      isSecret: 0,
      addedAt: 1001,
      updatedAt: 1001,
      deletedAt: null,
    };
    const seriesA = createSampleSeriesRecord({
      id: "series-a",
      title: "葬送のフリーレン",
      tags: ["ファンタジー"],
    });
    const seriesB = createSampleSeriesRecord({
      id: "series-b",
      title: "AKIRA",
      tags: ["SF"],
    });
    const volA = createSampleVolumeRecord({
      id: "vol-a1",
      seriesId: "series-a",
      rootFolderId: "root-1",
    });
    const volB = createSampleVolumeRecord({
      id: "vol-b1",
      seriesId: "series-b",
      rootFolderId: "root-2",
    });

    const scrollToSpy = vi.spyOn(window, "scrollTo");
    Object.defineProperty(window, "scrollY", {
      configurable: true,
      value: 240,
    });

    const { unmount } = await renderAndFlush(
      <TestServiceProvider
        driveSyncRootsRepo={createMockDriveSyncRootsRepo({
          listActive: vi.fn(async () => [root1, root2]),
        })}
        seriesRepo={createMockSeriesRepo({
          listActive: vi.fn(async () => [seriesA, seriesB]),
        })}
        volumesRepo={createMockVolumesRepo({
          listVisibleByEnabledRoots: vi.fn(async () => [volA, volB]),
        })}
      >
        <RouterProvider initialPath="/">
          <BookshelfPage
            initialDriveSetupState={{ kind: "ready" }}
            initialRecentHistory={[]}
          />
        </RouterProvider>
      </TestServiceProvider>,
    );

    // 1. L0 エントランスから検索を開き「棚へ →」ワープ -> entranceScrollY=240 保持・L2ワープ・window.scrollTo(0, 0)
    act(() => {
      getLatestHeaderProps().onOpenSearch?.();
    });
    expect(getLatestSearchModalProps().isOpen).toBe(true);
    scrollToSpy.mockClear();

    act(() => {
      getLatestSearchModalProps().onWarpToShelf?.({
        wingRootFolderId: "root-1",
        wingIcon: "📚",
        wingName: "マンガ本館",
        l1StackId: "genre",
        l1Title: "ジャンル書架",
        l2StackId: "genre:ファンタジー",
        l2Title: "ファンタジー",
        seriesId: "series-a",
        locationLabel: "📚 マンガ本館 › ジャンル書架 › ファンタジー",
      });
    });

    expect(getLatestSearchModalProps().isOpen).toBe(false);
    expect(useBookshelfUiStateStore.getState().entranceScrollY).toBe(240);
    expect(scrollToSpy).toHaveBeenCalledWith(0, 0);
    expect(getLatestKineticStageProps().depth).toBe(2);
    expect(getLatestKineticStageProps().activeShelfKey).toBe(
      "L2:genre:genre:ファンタジー",
    );
    expect(getLatestKineticStageProps().warpHighlightSeriesId).toBe("series-a");
    expect(getLatestKineticStageProps().pendingWarpScroll).toEqual(
      expect.objectContaining({
        shelfKey: "L2:genre:genre:ファンタジー",
        seriesId: "series-a",
      }),
    );

    // onConsumeWarpScroll で pendingWarpScroll のみ消費され、warpHighlightSeriesId は維持されること
    const nonce = getLatestKineticStageProps().pendingWarpScroll!.nonce;
    act(() => {
      getLatestKineticStageProps().onConsumeWarpScroll?.(nonce);
    });
    expect(getLatestKineticStageProps().pendingWarpScroll).toBeNull();
    expect(getLatestKineticStageProps().warpHighlightSeriesId).toBe("series-a");

    // 2. 館内から検索を開き別館 (root-2) へワープ -> entranceScrollY は 240 のまま上書きされないこと
    Object.defineProperty(window, "scrollY", {
      configurable: true,
      value: 0,
    });
    act(() => {
      getLatestHeaderProps().onOpenSearch?.();
    });
    act(() => {
      getLatestSearchModalProps().onWarpToShelf?.({
        wingRootFolderId: "root-2",
        wingIcon: "🚀",
        wingName: "SF特設館",
        l1StackId: "genre",
        l1Title: "ジャンル書架",
        l2StackId: "genre:SF",
        l2Title: "SF",
        seriesId: "series-b",
        locationLabel: "🚀 SF特設館 › ジャンル書架 › SF",
      });
    });
    expect(useBookshelfUiStateStore.getState().entranceScrollY).toBe(240);
    expect(getLatestKineticStageProps().activeShelfKey).toBe(
      "L2:genre:genre:SF",
    );
    expect(getLatestKineticStageProps().warpHighlightSeriesId).toBe("series-b");

    unmount();
  });

  it("破損スマート棚編集モードの fallbackFocusRefs へ brokenCollectionEditButtonRef → upLevelButtonRef/searchButtonRef が接続され、キャンセル残存時と更新消失時の双方を扱えること (AC-BS-16, AC-BS-20, R1-01)", async () => {
    const root: DriveSyncRootRecord = {
      folderId: "root-1",
      folderName: "マンガ本棚",
      displayName: "マンガ本館",
      iconPreset: "manga",
      themePreset: "amber",
      enabled: 1,
      metadataFetchEnabled: 1,
      isSecret: 0,
      addedAt: 1000,
      updatedAt: 1000,
      deletedAt: null,
    };
    const seriesA = createSampleSeriesRecord({
      id: "series-a",
      title: "葬送のフリーレン",
      tags: ["ファンタジー"],
    });
    const volA = createSampleVolumeRecord({
      id: "vol-a1",
      seriesId: "series-a",
      rootFolderId: "root-1",
    });
    let activeCollections: CollectionRecord[] = [
      {
        id: "col-broken",
        name: "破損スマート棚",
        kind: "smart",
        smartFilterJson: "{broken",
        sortOrder: 0,
        createdAt: 1000,
        updatedAt: 1000,
        deletedAt: null,
      },
    ];
    const collectionsRepo = createMockCollectionsRepo({
      listActiveCollections: vi.fn(async () => activeCollections),
      updateSmartCollectionFilter: vi.fn(async (id, filter) => {
        activeCollections = activeCollections.map((c) =>
          c.id === id
            ? {
                ...c,
                smartFilterJson: serializeSmartFilterJson(filter),
                updatedAt: 2000,
              }
            : c,
        );
        return activeCollections[0] ?? null;
      }),
    });

    // 1. 館内 L2 破損スマート棚: fallbackFocusRefs = [brokenCollectionEditButtonRef, upLevelButtonRef]
    useBookshelfUiStateStore.getState().enterWing("root-1");
    useBookshelfUiStateStore
      .getState()
      .diveIntoL2Stack("my-shelves", "collection:col-broken");

    const { unmount } = await renderAndFlush(
      <TestServiceProvider
        driveSyncRootsRepo={createMockDriveSyncRootsRepo({
          listActive: vi.fn(async () => [root]),
        })}
        seriesRepo={createMockSeriesRepo({
          listActive: vi.fn(async () => [seriesA]),
        })}
        volumesRepo={createMockVolumesRepo({
          listVisibleByEnabledRoots: vi.fn(async () => [volA]),
        })}
        collectionsRepo={collectionsRepo}
      >
        <RouterProvider initialPath="/">
          <BookshelfPage
            initialDriveSetupState={{ kind: "ready" }}
            initialRecentHistory={[]}
          />
        </RouterProvider>
      </TestServiceProvider>,
    );

    act(() => {
      getLatestKineticStageProps().onEditBrokenSmartCollection?.("col-broken");
    });
    expect(getLatestSearchModalProps().isOpen).toBe(true);
    expect(getLatestSearchModalProps().fallbackFocusRefs).toEqual([
      getLatestKineticStageProps().brokenCollectionEditButtonRef,
      getLatestBreadcrumbProps().upLevelButtonRef,
    ]);

    // キャンセル閉鎖時は broken-empty 状態が維持される
    act(() => {
      getLatestSearchModalProps().onClose();
    });
    expect(getLatestSearchModalProps().isOpen).toBe(false);

    // 2. all-filtered モードでの破損スマート棚: キャンセル残存時は brokenEditBtnRef.current が DOM 残存し、更新成功後は null 消失して第2候補 searchButtonRef が使われる
    act(() => {
      useBookshelfUiStateStore
        .getState()
        .enterAllFiltered(EMPTY_BOOKSHELF_FILTER_CRITERIA, false);
      useBookshelfUiStateStore.getState().setSelectedCollectionId("col-broken");
    });

    const editButtonInAllFiltered = screen.getByTestId(
      "bookshelf-broken-collection-edit-button",
    );
    fireEvent.click(editButtonInAllFiltered);

    const searchPropsAllFiltered = getLatestSearchModalProps();
    expect(searchPropsAllFiltered.isOpen).toBe(true);
    expect(searchPropsAllFiltered.fallbackFocusRefs).toEqual([
      expect.objectContaining({ current: editButtonInAllFiltered }),
      getLatestHeaderProps().searchButtonRef,
    ]);
    const brokenEditRef = searchPropsAllFiltered.fallbackFocusRefs?.[0];

    // キャンセル閉鎖: 第1候補ボタンが DOM に残存
    act(() => {
      getLatestSearchModalProps().onClose();
    });
    expect(brokenEditRef?.current).toBe(editButtonInAllFiltered);
    expect(brokenEditRef?.current?.isConnected).toBe(true);

    // 更新成功閉鎖: broken-empty が解消されて第1候補ボタンは消失（null）、第2候補 searchButtonRef が生存
    fireEvent.click(
      screen.getByTestId("bookshelf-broken-collection-edit-button"),
    );
    act(() => {
      getLatestSearchModalProps().onChangeCriteria({
        ...EMPTY_BOOKSHELF_FILTER_CRITERIA,
        query: "フリーレン",
      });
    });
    await act(async () => {
      await getLatestSearchModalProps().onUpdateSmartCollection?.();
    });
    expect(getLatestSearchModalProps().isOpen).toBe(false);
    expect(
      screen.queryByTestId("bookshelf-broken-collection-edit-button"),
    ).toBeNull();
    expect(brokenEditRef?.current).toBeNull();

    unmount();
  });

  it("handleReturnToEntrance は L0 DOM コミット後（h-[100dvh] overflow-hidden 解除後）の useLayoutEffect で entranceScrollY を復元し、通常初回ロードや L0 内再描画では発火しないこと (AC-BS-24, R1-11)", async () => {
    const root: DriveSyncRootRecord = {
      folderId: "root-1",
      folderName: "マンガ本棚",
      displayName: "マンガ本館",
      iconPreset: "manga",
      themePreset: "amber",
      enabled: 1,
      metadataFetchEnabled: 1,
      isSecret: 0,
      addedAt: 1000,
      updatedAt: 1000,
      deletedAt: null,
    };
    const seriesA = createSampleSeriesRecord({ id: "series-a" });
    const volA = createSampleVolumeRecord({
      id: "vol-a1",
      seriesId: "series-a",
      rootFolderId: "root-1",
      coverStatus: "pending",
    });
    const scheduler = createMockCoverExtractionScheduler();

    // 初回ロード時（scrollY=0）は entranceScrollY=180 がストアにあっても復帰要求なしでは 180 へ飛ばない
    useBookshelfUiStateStore.setState({ entranceScrollY: 180, scrollY: 0 });
    const scrollEvents: Array<{
      readonly y: number;
      readonly wingMode: string | null;
      readonly className: string;
      readonly hasEntranceView: boolean;
    }> = [];
    const scrollToSpy = vi
      .spyOn(window, "scrollTo")
      .mockImplementation((_xOrOptions: unknown, yArg?: number) => {
        const y = typeof yArg === "number" ? yArg : 0;
        const pageEl = screen.queryByTestId("bookshelf-page");
        scrollEvents.push({
          y,
          wingMode: pageEl?.getAttribute("data-wing-mode") ?? null,
          className: pageEl?.className ?? "",
          hasEntranceView:
            screen.queryByTestId("library-entrance-view") !== null,
        });
      });

    const { unmount } = await renderAndFlush(
      <TestServiceProvider
        driveSyncRootsRepo={createMockDriveSyncRootsRepo({
          listActive: vi.fn(async () => [root]),
        })}
        seriesRepo={createMockSeriesRepo({
          listActive: vi.fn(async () => [seriesA]),
        })}
        volumesRepo={createMockVolumesRepo({
          listVisibleByEnabledRoots: vi.fn(async () => [volA]),
        })}
        coverExtractionScheduler={scheduler}
      >
        <RouterProvider initialPath="/">
          <BookshelfPage
            initialDriveSetupState={{ kind: "ready" }}
            initialRecentHistory={[]}
          />
        </RouterProvider>
      </TestServiceProvider>,
    );

    expect(scrollEvents.some((ev) => ev.y === 180)).toBe(false);

    // L0 内での再描画（表紙完了）でも window.scrollTo は再実行されない
    scrollEvents.length = 0;
    scrollToSpy.mockClear();
    act(() => {
      scheduler.emitVolumeUpdated({
        volumeId: "vol-a1",
        seriesId: "series-a",
        coverStatus: "ready",
        coverBlob: new Blob(["webp"]),
        coverUpdatedAt: 2000,
      });
    });
    expect(scrollToSpy).not.toHaveBeenCalled();

    // L0 からスクロール 320px で入館し、L0 復帰すると h-[100dvh] overflow-hidden 解除後の DOM コミット済み状態で scrollTo(0, 320) が実行される
    Object.defineProperty(window, "scrollY", {
      configurable: true,
      value: 320,
    });
    act(() => {
      getLatestWingGateListProps().onSelectWing("root-1");
    });
    expect(screen.getByTestId("bookshelf-page")).toHaveClass(
      "h-[100dvh]",
      "overflow-hidden",
    );

    scrollEvents.length = 0;
    scrollToSpy.mockClear();
    act(() => {
      getLatestHeaderProps().onReturnToEntrance?.();
    });

    expect(scrollToSpy).toHaveBeenCalledTimes(1);
    expect(scrollToSpy).toHaveBeenCalledWith(0, 320);
    expect(scrollEvents).toEqual([
      {
        y: 320,
        wingMode: "entrance",
        className: expect.not.stringContaining("overflow-hidden"),
        hasEntranceView: true,
      },
    ]);
    expect(scrollEvents[0]?.className).not.toContain("h-[100dvh]");

    unmount();
  });

  it("表紙完了などの再計算時に非アクティブビュー・閉鎖検索モーダルの派生計算（buildSeriesSearchIndex二重実行等）を抑止すること (AC-BS-35, R1-14)", async () => {
    const root1: DriveSyncRootRecord = {
      folderId: "root-1",
      folderName: "マンガ本棚",
      displayName: "マンガ本館",
      iconPreset: "manga",
      themePreset: "amber",
      enabled: 1,
      metadataFetchEnabled: 1,
      isSecret: 0,
      addedAt: 1000,
      updatedAt: 1000,
      deletedAt: null,
    };
    const seriesA = createSampleSeriesRecord({
      id: "series-a",
      title: "葬送のフリーレン",
      tags: ["ファンタジー"],
    });
    const volA = createSampleVolumeRecord({
      id: "vol-a1",
      seriesId: "series-a",
      rootFolderId: "root-1",
      coverStatus: "pending",
    });
    const scheduler = createMockCoverExtractionScheduler();

    const buildIndexSpy = vi.spyOn(
      bookshelfSearchEngineModule,
      "buildSeriesSearchIndex",
    );
    const searchAndSortSpy = vi.spyOn(
      bookshelfSearchEngineModule,
      "searchAndSortSeries",
    );
    const filterByCollectionSpy = vi.spyOn(
      collectionEvaluationModule,
      "filterSeriesByCollectionAndCriteria",
    );
    const buildWingStacksSpy = vi.spyOn(
      libraryStackModelModule,
      "buildWingLibraryStacks",
    );
    const quickResumeSpy = vi.spyOn(
      bookshelfViewModelModule,
      "resolveEntranceQuickResume",
    );
    const wingGateItemsSpy = vi.spyOn(
      bookshelfViewModelModule,
      "buildLibraryWingGateItems",
    );

    const clearAllSpies = () => {
      buildIndexSpy.mockClear();
      searchAndSortSpy.mockClear();
      filterByCollectionSpy.mockClear();
      buildWingStacksSpy.mockClear();
      quickResumeSpy.mockClear();
      wingGateItemsSpy.mockClear();
    };

    const { unmount } = await renderAndFlush(
      <TestServiceProvider
        driveSyncRootsRepo={createMockDriveSyncRootsRepo({
          listActive: vi.fn(async () => [root1]),
        })}
        seriesRepo={createMockSeriesRepo({
          listActive: vi.fn(async () => [seriesA]),
        })}
        volumesRepo={createMockVolumesRepo({
          listVisibleByEnabledRoots: vi.fn(async () => [volA]),
        })}
        coverExtractionScheduler={scheduler}
      >
        <RouterProvider initialPath="/">
          <BookshelfPage
            initialDriveSetupState={{ kind: "ready" }}
            initialRecentHistory={[]}
          />
        </RouterProvider>
      </TestServiceProvider>,
    );

    // 1. L0 エントランス表示中（検索モーダル閉鎖）の表紙更新:
    //    buildSeriesSearchIndex は1回のみ、preview/wingStacks/all-filtered は0回、L0用のみ実行
    clearAllSpies();
    act(() => {
      scheduler.emitVolumeUpdated({
        volumeId: "vol-a1",
        seriesId: "series-a",
        coverStatus: "ready",
        coverBlob: new Blob(["c1"]),
        coverUpdatedAt: 1001,
      });
    });
    expect(buildIndexSpy).toHaveBeenCalledTimes(1);
    expect(searchAndSortSpy).not.toHaveBeenCalled();
    expect(buildWingStacksSpy).not.toHaveBeenCalled();
    expect(filterByCollectionSpy).not.toHaveBeenCalled();
    expect(quickResumeSpy).toHaveBeenCalledTimes(1);
    expect(wingGateItemsSpy).toHaveBeenCalledTimes(1);

    // 2. 検索モーダルを開くと previewSeriesItems の searchAndSortSeries が評価される
    clearAllSpies();
    act(() => {
      getLatestHeaderProps().onOpenSearch?.();
    });
    expect(searchAndSortSpy).toHaveBeenCalledTimes(1);
    act(() => {
      getLatestSearchModalProps().onClose();
    });

    // 3. 館内 3D 書架ビュー表示中（検索モーダル閉鎖）の表紙更新:
    //    wingStacks のみ構築（buildWingLibraryStacks 内部での searchAndSortSeries 1回のみ）で L0・all-filtered は0回
    act(() => {
      getLatestWingGateListProps().onSelectWing("root-1");
    });
    clearAllSpies();
    act(() => {
      scheduler.emitVolumeUpdated({
        volumeId: "vol-a1",
        seriesId: "series-a",
        coverStatus: "ready",
        coverBlob: new Blob(["c2"]),
        coverUpdatedAt: 1002,
      });
    });
    expect(buildWingStacksSpy).toHaveBeenCalledTimes(1);
    expect(searchAndSortSpy).toHaveBeenCalledTimes(1);
    expect(filterByCollectionSpy).not.toHaveBeenCalled();
    expect(quickResumeSpy).not.toHaveBeenCalled();
    expect(wingGateItemsSpy).not.toHaveBeenCalled();

    // 4. 全館絞り込みビュー表示中（検索モーダル閉鎖）の表紙更新:
    //    buildSeriesSearchIndex は1回のみ（searchIndex再利用）、filterSeriesByCollectionAndCriteria は1回、wingStacks/L0/preview は0回
    act(() => {
      useBookshelfUiStateStore
        .getState()
        .enterAllFiltered(EMPTY_BOOKSHELF_FILTER_CRITERIA, false);
    });
    clearAllSpies();
    act(() => {
      scheduler.emitVolumeUpdated({
        volumeId: "vol-a1",
        seriesId: "series-a",
        coverStatus: "ready",
        coverBlob: new Blob(["c3"]),
        coverUpdatedAt: 1003,
      });
    });
    expect(buildIndexSpy).toHaveBeenCalledTimes(1);
    expect(filterByCollectionSpy).toHaveBeenCalledTimes(1);
    // filterSeriesByCollectionAndCriteria 内部の 1 回のみ（previewSeriesItems の重複評価は抑止）
    expect(searchAndSortSpy).toHaveBeenCalledTimes(1);
    expect(buildWingStacksSpy).not.toHaveBeenCalled();
    expect(quickResumeSpy).not.toHaveBeenCalled();
    expect(wingGateItemsSpy).not.toHaveBeenCalled();

    unmount();
  });

  it("EntranceWithSecretModeOnストーリーでシークレット表示中バナーと鍵付き館カードを描画すること (AC-BS-39)", () => {
    render(<EntranceWithSecretModeOn />);

    const banner = screen.getByTestId("secret-mode-banner");
    expect(banner).toHaveTextContent("🔒 シークレット表示中");
    expect(screen.getByTestId("secret-mode-hide-button")).toHaveTextContent(
      "隠す",
    );
    expect(getLatestHeaderProps().canToggleSecretMode).toBe(true);
    expect(
      getLatestWingGateListProps().items.some(
        (item) => item.folderId === "root-secret" && item.isSecret === true,
      ),
    ).toBe(true);
  });

  it("シークレット館OFF時は作品・館・シークレット専用棚名・表紙抽出件数を完全隔離し、ON切替で統合表示＋バナー表示、ON→OFFでモーダル閉鎖＆安全復帰すること (AC-BS-38, AC-BS-39, AC-BS-40)", async () => {
    const scheduler = createMockCoverExtractionScheduler();
    const normalRoot: DriveSyncRootRecord = {
      folderId: "root-normal",
      folderName: "Normal",
      displayName: "通常館",
      iconPreset: "manga",
      themePreset: "amber",
      enabled: 1,
      metadataFetchEnabled: 1,
      isSecret: 0,
      addedAt: 1,
      updatedAt: 1,
      deletedAt: null,
    };
    const secretRoot: DriveSyncRootRecord = {
      folderId: "root-secret",
      folderName: "Secret",
      displayName: "奥書庫",
      iconPreset: "archive",
      themePreset: "violet",
      enabled: 1,
      metadataFetchEnabled: 0,
      isSecret: 1,
      addedAt: 2,
      updatedAt: 2,
      deletedAt: null,
    };
    const normalSeries = createSampleSeriesRecord({
      id: "series-normal",
      title: "通常作品",
      titleReading: "つうじょうさくひん",
    });
    const secretSeries = createSampleSeriesRecord({
      id: "series-secret",
      title: "秘密作品",
      titleReading: "ひみつさくひん",
    });
    const normalVol = createSampleVolumeRecord({
      id: "vol-normal-1",
      seriesId: "series-normal",
      rootFolderId: "root-normal",
      coverStatus: "ready",
    });
    const secretVol = createSampleVolumeRecord({
      id: "vol-secret-1",
      seriesId: "series-secret",
      rootFolderId: "root-secret",
      coverStatus: "pending",
    });
    const allVolumes = [normalVol, secretVol];

    const normalManualCol: CollectionRecord = {
      id: "col-normal",
      name: "通常お気に入り",
      kind: "manual",
      smartFilterJson: null,
      sortOrder: 0,
      createdAt: 1,
      updatedAt: 1,
      deletedAt: null,
    };
    const secretManualCol: CollectionRecord = {
      id: "col-secret-manual",
      name: "秘密専用手動棚",
      kind: "manual",
      smartFilterJson: null,
      sortOrder: 1,
      createdAt: 2,
      updatedAt: 2,
      deletedAt: null,
    };
    const secretSmartCol: CollectionRecord = {
      id: "col-secret-smart",
      name: "秘密専用スマート棚",
      kind: "smart",
      smartFilterJson: serializeSmartFilterJson({
        query: "",
        rootFolderId: "root-secret",
        readStatus: "all",
        tags: [],
      }),
      sortOrder: 2,
      createdAt: 3,
      updatedAt: 3,
      deletedAt: null,
    };
    const memberships: SeriesCollectionRecord[] = [
      {
        id: "col-normal:series-normal",
        collectionId: "col-normal",
        seriesId: "series-normal",
        addedAt: 1,
        updatedAt: 1,
        deletedAt: null,
      },
      {
        id: "col-secret-manual:series-secret",
        collectionId: "col-secret-manual",
        seriesId: "series-secret",
        addedAt: 2,
        updatedAt: 2,
        deletedAt: null,
      },
    ];

    useCoverExtractionStateStore.setState({
      phase: "running",
      totalCount: 2,
      readyCount: 1,
      pendingCount: 1,
      errorCount: 0,
      activeVolumeId: "vol-secret-1",
      pauseReasons: [],
    });

    const { unmount } = await renderAndFlush(
      <TestServiceProvider
        coverExtractionScheduler={scheduler}
        driveSyncRootsRepo={createMockDriveSyncRootsRepo({
          listActive: vi.fn(async () => [normalRoot, secretRoot]),
        })}
        seriesRepo={createMockSeriesRepo({
          listActive: vi.fn(async () => [normalSeries, secretSeries]),
        })}
        volumesRepo={createMockVolumesRepo({
          listVisibleByEnabledRoots: vi.fn(async (rootIds) =>
            allVolumes.filter((v) => rootIds.has(v.rootFolderId)),
          ),
        })}
        collectionsRepo={createMockCollectionsRepo({
          listActiveCollections: vi.fn(async () => [
            normalManualCol,
            secretManualCol,
            secretSmartCol,
          ]),
          listActiveMemberships: vi.fn(async () => memberships),
        })}
      >
        <RouterProvider initialPath="/">
          <BookshelfPage
            initialDriveSetupState={{ kind: "ready" }}
            initialRecentHistory={[]}
          />
        </RouterProvider>
      </TestServiceProvider>,
    );

    // 1. 初期状態（OFF）: シークレット館・作品・専用棚名が完全除外、バナー非表示
    expect(screen.queryByTestId("secret-mode-banner")).toBeNull();
    expect(getLatestHeaderProps().canToggleSecretMode).toBe(true);
    expect(
      getLatestWingGateListProps().items.map((item) => item.folderId),
    ).toEqual(["root-normal"]);
    expect(
      getLatestCollectionManagerProps().items.map((item) => item.collection.id),
    ).toEqual(["col-normal"]);

    // 通常館へ入館したとき、表紙抽出件数は通常館のみ（1/1 ready, pending=0, activeVolumeId=null）へ隔離される
    act(() => {
      getLatestWingGateListProps().onSelectWing("root-normal");
    });
    expect(getLatestWingStatusStripProps().coverExtractionState).toMatchObject({
      phase: "idle",
      totalCount: 1,
      readyCount: 1,
      pendingCount: 0,
      errorCount: 0,
      activeVolumeId: null,
    });

    // 通常館の表紙更新イベントは隔離集計にも反映され、シークレット巻のイベントや同ステータス重複は無視される
    act(() => {
      scheduler.emitVolumeUpdated({
        volumeId: "vol-normal-1",
        seriesId: "series-normal",
        coverStatus: "ready",
        coverBlob: null,
        coverUpdatedAt: 98,
      });
      scheduler.emitVolumeUpdated({
        volumeId: "vol-normal-1",
        seriesId: "series-normal",
        coverStatus: "pending",
        coverBlob: null,
        coverUpdatedAt: 99,
      });
      useCoverExtractionStateStore.setState({
        phase: "running",
        activeVolumeId: "vol-normal-1",
      });
    });
    expect(getLatestWingStatusStripProps().coverExtractionState).toMatchObject({
      phase: "running",
      totalCount: 1,
      readyCount: 0,
      pendingCount: 1,
      errorCount: 0,
      activeVolumeId: "vol-normal-1",
    });

    act(() => {
      scheduler.emitVolumeUpdated({
        volumeId: "vol-normal-1",
        seriesId: "series-normal",
        coverStatus: "error",
        coverBlob: null,
        coverUpdatedAt: 100,
      });
      scheduler.emitVolumeUpdated({
        volumeId: "vol-secret-1",
        seriesId: "series-secret",
        coverStatus: "error",
        coverBlob: null,
        coverUpdatedAt: 101,
      });
    });
    expect(getLatestWingStatusStripProps().coverExtractionState).toMatchObject({
      phase: "idle",
      totalCount: 1,
      readyCount: 0,
      pendingCount: 0,
      errorCount: 1,
    });

    // 2. ヘッダー長押しコールバックで ON 切替 -> バナー表示・シークレット館＆専用棚が統合表示
    act(() => {
      getLatestHeaderProps().onReturnToEntrance?.();
    });
    await act(async () => {
      getLatestHeaderProps().onToggleSecretMode?.();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(screen.getByTestId("secret-mode-banner")).toBeInTheDocument();
    expect(
      getLatestWingGateListProps().items.map((item) => item.folderId),
    ).toEqual(["root-normal", "root-secret"]);
    expect(
      getLatestCollectionManagerProps().items.map((item) => item.collection.id),
    ).toEqual(["col-normal", "col-secret-manual", "col-secret-smart"]);

    // シークレット館へ入館し、検索モーダルを開いた状態で「隠す」ボタン押下 -> モーダル閉鎖＆L0安全復帰
    act(() => {
      getLatestWingGateListProps().onSelectWing("root-secret");
    });
    act(() => {
      getLatestHeaderProps().onOpenSearch?.();
    });
    expect(getLatestSearchModalProps().isOpen).toBe(true);

    await act(async () => {
      fireEvent.click(screen.getByTestId("secret-mode-hide-button"));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(useSecretModeStore.getState().isSecretVisible).toBe(false);
    expect(screen.queryByTestId("secret-mode-banner")).toBeNull();
    expect(getLatestSearchModalProps().isOpen).toBe(false);
    expect(screen.getByTestId("bookshelf-page")).toHaveAttribute(
      "data-wing-mode",
      "entrance",
    );
    expect(
      getLatestWingGateListProps().items.map((item) => item.folderId),
    ).toEqual(["root-normal"]);

    // 3. ON 中に通常館滞在（シークレットフィルタなし）で OFF -> 通常館のまま維持
    await act(async () => {
      useSecretModeStore.getState().setSecretVisible(true);
      await Promise.resolve();
      await Promise.resolve();
    });
    act(() => {
      getLatestWingGateListProps().onSelectWing("root-normal");
    });
    await act(async () => {
      useSecretModeStore.getState().hideSecretMode();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(screen.getByTestId("bookshelf-page")).toHaveAttribute(
      "data-wing-mode",
      "wing",
    );

    // 4. ON 中に all-filtered 表示で OFF -> L0 エントランスへ安全復帰
    await act(async () => {
      useSecretModeStore.getState().setSecretVisible(true);
      await Promise.resolve();
      await Promise.resolve();
    });
    act(() => {
      useBookshelfUiStateStore
        .getState()
        .enterAllFiltered(EMPTY_BOOKSHELF_FILTER_CRITERIA, false);
    });
    await act(async () => {
      useSecretModeStore.getState().hideSecretMode();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(screen.getByTestId("bookshelf-page")).toHaveAttribute(
      "data-wing-mode",
      "entrance",
    );

    // 5. ON 中に appliedFilter にシークレット館指定がある状態で OFF -> L0 復帰＆フィルタ初期化
    await act(async () => {
      useSecretModeStore.getState().setSecretVisible(true);
      await Promise.resolve();
      await Promise.resolve();
    });
    act(() => {
      useBookshelfUiStateStore.getState().setAppliedFilter({
        ...EMPTY_BOOKSHELF_FILTER_CRITERIA,
        rootFolderId: "root-secret",
      });
    });
    await act(async () => {
      useSecretModeStore.getState().hideSecretMode();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(
      useBookshelfUiStateStore.getState().appliedFilter.rootFolderId,
    ).toBeNull();

    // 6. ON 中に searchDraftFilter にシークレット館指定がある状態で OFF -> L0 復帰＆フィルタ初期化
    await act(async () => {
      useSecretModeStore.getState().setSecretVisible(true);
      await Promise.resolve();
      await Promise.resolve();
    });
    act(() => {
      useBookshelfUiStateStore.getState().setSearchDraftFilter(
        {
          ...EMPTY_BOOKSHELF_FILTER_CRITERIA,
          rootFolderId: "root-secret",
        },
        { markEdited: true },
      );
    });
    await act(async () => {
      useSecretModeStore.getState().hideSecretMode();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(
      useBookshelfUiStateStore.getState().searchDraftFilter.rootFolderId,
    ).toBeNull();

    unmount();
  });

  it("有効ルートがシークレット館のみかつOFF時はDriveSyncEmptyStateではなくLocalArchiveEmptyStateを表示して存在を推測させないこと (AC-BS-38)", async () => {
    const secretRoot: DriveSyncRootRecord = {
      folderId: "root-secret",
      folderName: "SecretOnly",
      displayName: "秘密館のみ",
      iconPreset: "archive",
      themePreset: "violet",
      enabled: 1,
      metadataFetchEnabled: 0,
      isSecret: 1,
      addedAt: 1,
      updatedAt: 1,
      deletedAt: null,
    };
    const secretSeries = createSampleSeriesRecord({
      id: "series-secret",
      title: "秘密作品",
    });
    const secretVol = createSampleVolumeRecord({
      id: "vol-secret-1",
      seriesId: "series-secret",
      rootFolderId: "root-secret",
    });

    const { unmount } = await renderAndFlush(
      <TestServiceProvider
        driveSyncRootsRepo={createMockDriveSyncRootsRepo({
          listActive: vi.fn(async () => [secretRoot]),
        })}
        seriesRepo={createMockSeriesRepo({
          listActive: vi.fn(async () => [secretSeries]),
        })}
        volumesRepo={createMockVolumesRepo({
          listVisibleByEnabledRoots: vi.fn(async (rootIds) =>
            rootIds.has("root-secret") ? [secretVol] : [],
          ),
        })}
      >
        <RouterProvider initialPath="/">
          <BookshelfPage
            initialDriveSetupState={{ kind: "ready" }}
            initialRecentHistory={[]}
          />
        </RouterProvider>
      </TestServiceProvider>,
    );

    expect(driveEmptySpy).not.toHaveBeenCalled();
    expect(emptyStateSpy).toHaveBeenCalled();
    expect(screen.queryByTestId("secret-mode-banner")).toBeNull();
    expect(getLatestHeaderProps().canSync).toBe(false);

    // ON に切り替えるとシークレット館のエントランスが現れ同期ボタンも活性化する
    await act(async () => {
      getLatestHeaderProps().onToggleSecretMode?.();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(screen.getByTestId("secret-mode-banner")).toBeInTheDocument();
    expect(getLatestHeaderProps().canSync).toBe(true);
    expect(
      getLatestWingGateListProps().items.map((item) => item.folderId),
    ).toEqual(["root-secret"]);

    unmount();
  });

  it("スマホ横向き狭高の館内3D書架モードでは2ペイン横並びとしLibraryLandscapeSidebarを単独マウントして上部ヘッダー・パンくず・隣書架ナビ・下部レール・上部シークレット帯を非マウントにすること (AC-BS-37, AC-BS-39)", async () => {
    const activeRoot = WithSeriesGrid.args.initialSnapshot!.activeRoots![0]!;

    const { unmount } = render(
      <TestServiceProvider>
        <RouterProvider initialPath="/">
          <BookshelfPage
            isCompactLandscape={true}
            initialSnapshot={{
              ...WithSeriesGrid.args.initialSnapshot!,
              initialViewMode: {
                kind: "wing",
                rootFolderId: activeRoot.folderId,
              },
              initialWingNavigation: {
                activeL1StackId: "reading-desk",
                activeL2ParentStackId: null,
                activeL2StackId: null,
                shelfScrollPositions: {},
              },
              isSecretVisible: true,
              hasSecretRoots: true,
            }}
          />
        </RouterProvider>
      </TestServiceProvider>,
    );

    const mainContent = screen.getByTestId("bookshelf-main-content");
    expect(mainContent).toHaveClass("flex-row");
    expect(mainContent).not.toHaveClass("flex-col");

    expect(landscapeSidebarSpy).toHaveBeenCalled();
    expect(headerSpy).not.toHaveBeenCalled();
    expect(breadcrumbSpy).not.toHaveBeenCalled();
    expect(neighborNavSpy).not.toHaveBeenCalled();
    expect(quickRailSpy).not.toHaveBeenCalled();
    expect(screen.queryByTestId("secret-mode-banner")).toBeNull();

    const main = screen.getByRole("main");
    expect(main).toHaveClass("min-w-0", "flex-1", "min-h-0", "overflow-hidden");
    expect(main).toHaveStyle({
      paddingTop: "env(safe-area-inset-top, 0px)",
      paddingRight: "env(safe-area-inset-right, 0px)",
      paddingBottom: "env(safe-area-inset-bottom, 0px)",
    });

    expect(kineticStageSpy.mock.calls.at(-1)?.[0]).toEqual(
      expect.objectContaining({
        isCompactLandscape: true,
      }),
    );

    const l1Props = getLatestLandscapeSidebarProps();
    expect(l1Props.wingName).toBe(activeRoot.resolvedName);
    expect(l1Props.activeL1Title).toBeUndefined();
    expect(l1Props.activeL2Title).toBeUndefined();
    expect(l1Props.activeStackId).toBe("reading-desk");
    expect(l1Props.showSecretModeBanner).toBe(true);
    expect(l1Props.canToggleSecretMode).toBe(true);
    expect(l1Props.items[0]).toEqual({
      id: "reading-desk",
      title: "閲覧デスク",
      badgeLabel: String(
        WithSeriesGrid.args.initialSnapshot!.seriesItems.filter((item) =>
          item.rootFolderIds.includes(activeRoot.folderId),
        ).length,
      ),
    });
    const titleKanaItem = l1Props.items.find(
      (item) => item.id === "title-kana",
    );
    expect(titleKanaItem?.badgeLabel).toMatch(/^\d+棚$/);

    // L2 ダイブおよびサイドバーコールバックはストア連動の通常館内ビューで検証する
    unmount();

    const wingRoot: DriveSyncRootRecord = {
      folderId: "root-landscape",
      folderName: "LandscapeManga",
      displayName: "横向き書庫",
      iconPreset: "archive",
      themePreset: "amber",
      enabled: 1,
      metadataFetchEnabled: 0,
      isSecret: 0,
      addedAt: 1,
      updatedAt: 1,
      deletedAt: null,
    };
    const wingSeries = createSampleSeriesRecord({
      id: "series-landscape-1",
      title: "あいうえお物語",
      titleReading: "あいうえおものがたり",
    });
    const wingVol = createSampleVolumeRecord({
      id: "vol-landscape-1",
      seriesId: "series-landscape-1",
      rootFolderId: "root-landscape",
    });
    useBookshelfUiStateStore.getState().enterWing("root-landscape");

    landscapeSidebarSpy.mockClear();
    headerSpy.mockClear();
    const { unmount: unmountLive } = await renderAndFlush(
      <TestServiceProvider
        driveSyncRootsRepo={createMockDriveSyncRootsRepo({
          listActive: vi.fn(async () => [wingRoot]),
        })}
        seriesRepo={createMockSeriesRepo({
          listActive: vi.fn(async () => [wingSeries]),
        })}
        volumesRepo={createMockVolumesRepo({
          listVisibleByEnabledRoots: vi.fn(async () => [wingVol]),
        })}
      >
        <RouterProvider initialPath="/">
          <BookshelfPage
            isCompactLandscape={true}
            initialDriveSetupState={{ kind: "ready" }}
            initialRecentHistory={[]}
          />
        </RouterProvider>
      </TestServiceProvider>,
    );

    act(() => {
      getLatestLandscapeSidebarProps().onSelectStack("title-kana");
    });
    const dirStageProps = kineticStageSpy.mock.calls.at(-1)?.[0] as
      LibraryKineticStageModule.LibraryKineticStageProps | undefined;
    const titleKanaStack = dirStageProps!.visibleStacks.find(
      (stack) => stack.id === "title-kana",
    );
    expect(titleKanaStack?.kind).toBe("directory");
    const firstSubBay =
      titleKanaStack && titleKanaStack.kind === "directory"
        ? titleKanaStack.children[0]!
        : null;
    expect(firstSubBay).not.toBeNull();

    act(() => {
      dirStageProps!.onDiveIntoSubBay("title-kana", firstSubBay!.id);
    });

    const l2Props = getLatestLandscapeSidebarProps();
    expect(l2Props.activeL1Title).toBe("タイトル五十音書架");
    expect(l2Props.activeL2Title).toBe(firstSubBay!.title);
    expect(l2Props.activeStackId).toBe(firstSubBay!.id);
    expect(l2Props.items[0]?.badgeLabel).toBe("1");

    // サイドバーの ↑ 上へ / 館ルート復帰 / エントランス復帰 コールバックが動作する
    act(() => {
      l2Props.onRiseToL1?.();
    });
    expect(getLatestLandscapeSidebarProps().activeL2Title).toBeUndefined();

    act(() => {
      dirStageProps!.onDiveIntoSubBay("title-kana", firstSubBay!.id);
    });
    act(() => {
      getLatestLandscapeSidebarProps().onRiseToWingRoot?.();
    });
    expect(getLatestLandscapeSidebarProps().activeStackId).toBe("reading-desk");

    const onReturnToEntrance =
      getLatestLandscapeSidebarProps().onReturnToEntrance;
    headerSpy.mockClear();
    landscapeSidebarSpy.mockClear();
    act(() => {
      onReturnToEntrance();
    });
    // エントランス復帰後は上部 BookshelfHeader へ自動切替
    expect(headerSpy).toHaveBeenCalled();
    expect(landscapeSidebarSpy).not.toHaveBeenCalled();
    expect(screen.getByTestId("bookshelf-main-content")).toHaveClass(
      "flex-col",
    );

    unmountLive();
  });

  it("スマホ横向き狭高でもL0エントランス・空館・全館絞り込みでは左サイドバーを非適用とし上部BookshelfHeaderを維持すること (AC-BS-37)", () => {
    // 1. L0 エントランス
    const { unmount: unmountEntrance } = render(
      <TestServiceProvider>
        <RouterProvider initialPath="/">
          <BookshelfPage
            isCompactLandscape={true}
            initialSnapshot={LibraryEntrance.args.initialSnapshot!}
          />
        </RouterProvider>
      </TestServiceProvider>,
    );
    expect(headerSpy).toHaveBeenCalled();
    expect(landscapeSidebarSpy).not.toHaveBeenCalled();
    expect(screen.getByTestId("bookshelf-main-content")).toHaveClass(
      "flex-col",
    );
    unmountEntrance();

    // 2. 空館
    headerSpy.mockClear();
    landscapeSidebarSpy.mockClear();
    const { unmount: unmountEmptyWing } = render(
      <TestServiceProvider>
        <RouterProvider initialPath="/">
          <BookshelfPage
            isCompactLandscape={true}
            initialSnapshot={EmptyWing.args.initialSnapshot!}
          />
        </RouterProvider>
      </TestServiceProvider>,
    );
    expect(headerSpy).toHaveBeenCalled();
    expect(landscapeSidebarSpy).not.toHaveBeenCalled();
    unmountEmptyWing();

    // 3. 全館絞り込み
    headerSpy.mockClear();
    landscapeSidebarSpy.mockClear();
    const { unmount: unmountAllFiltered } = render(
      <TestServiceProvider>
        <RouterProvider initialPath="/">
          <BookshelfPage
            isCompactLandscape={true}
            initialSnapshot={WithActiveFilter.args.initialSnapshot!}
          />
        </RouterProvider>
      </TestServiceProvider>,
    );
    expect(headerSpy).toHaveBeenCalled();
    expect(landscapeSidebarSpy).not.toHaveBeenCalled();
    unmountAllFiltered();
  });

  it("isCompactLandscape未指定時にmatchMedia(COMPACT_LANDSCAPE_MEDIA_QUERY)の初期評価・動的change追従・アンマウント解放および非サポート環境フォールバックを行うこと (AC-BS-37)", () => {
    const originalMatchMedia = window.matchMedia;
    let compactMatches = false;
    let compactChangeListener: (() => void) | null = null;
    const compactRemoveListenerSpy = vi.fn();
    const matchMediaMock = vi.fn().mockImplementation((query: string) => {
      if (query === COMPACT_LANDSCAPE_MEDIA_QUERY) {
        return {
          get matches() {
            return compactMatches;
          },
          addEventListener: (_event: string, listener: () => void) => {
            compactChangeListener = listener;
          },
          removeEventListener: compactRemoveListenerSpy,
        };
      }
      return {
        matches: false,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      };
    });
    Object.defineProperty(window, "matchMedia", {
      configurable: true,
      writable: true,
      value: matchMediaMock,
    });

    try {
      const activeRoot = WithSeriesGrid.args.initialSnapshot!.activeRoots![0]!;
      const wingSnapshot = {
        ...WithSeriesGrid.args.initialSnapshot!,
        initialViewMode: {
          kind: "wing" as const,
          rootFolderId: activeRoot.folderId,
        },
      };

      const { unmount } = render(
        <TestServiceProvider>
          <RouterProvider initialPath="/">
            <BookshelfPage initialSnapshot={wingSnapshot} />
          </RouterProvider>
        </TestServiceProvider>,
      );

      expect(matchMediaMock).toHaveBeenCalledWith(
        COMPACT_LANDSCAPE_MEDIA_QUERY,
      );
      expect(headerSpy).toHaveBeenCalled();
      expect(landscapeSidebarSpy).not.toHaveBeenCalled();
      expect(compactChangeListener).not.toBeNull();

      // 横向き狭高へ回転 → サイドバーモードへ動的切替
      headerSpy.mockClear();
      landscapeSidebarSpy.mockClear();
      compactMatches = true;
      act(() => {
        compactChangeListener!();
      });
      expect(landscapeSidebarSpy).toHaveBeenCalled();
      expect(headerSpy).not.toHaveBeenCalled();

      // 縦画面へ復帰 → 上部ヘッダーへ動的復帰
      headerSpy.mockClear();
      landscapeSidebarSpy.mockClear();
      compactMatches = false;
      act(() => {
        compactChangeListener!();
      });
      expect(headerSpy).toHaveBeenCalled();
      expect(landscapeSidebarSpy).not.toHaveBeenCalled();

      unmount();
      expect(compactRemoveListenerSpy).toHaveBeenCalledWith(
        "change",
        compactChangeListener,
      );

      // matchMedia 非サポート環境フォールバック
      Object.defineProperty(window, "matchMedia", {
        configurable: true,
        writable: true,
        value: undefined,
      });
      headerSpy.mockClear();
      landscapeSidebarSpy.mockClear();
      const { unmount: unmountFallback } = render(
        <TestServiceProvider>
          <RouterProvider initialPath="/">
            <BookshelfPage initialSnapshot={wingSnapshot} />
          </RouterProvider>
        </TestServiceProvider>,
      );
      expect(headerSpy).toHaveBeenCalled();
      expect(landscapeSidebarSpy).not.toHaveBeenCalled();
      unmountFallback();
    } finally {
      Object.defineProperty(window, "matchMedia", {
        configurable: true,
        writable: true,
        value: originalMatchMedia,
      });
    }
  });

  it("無効化シークレット館（enabled=0, isSecret=1）に属する手動/スマート専用棚もOFF時に隔離され、長押しトリガーは有効シークレット館判定を維持すること (AC-BS-38, AC-BS-39)", async () => {
    const normalRoot: DriveSyncRootRecord = {
      folderId: "root-normal",
      folderName: "Normal",
      displayName: "通常館",
      iconPreset: "archive",
      themePreset: "amber",
      enabled: 1,
      metadataFetchEnabled: 1,
      isSecret: 0,
      addedAt: 1,
      updatedAt: 1,
      deletedAt: null,
    };
    const disabledSecretRoot: DriveSyncRootRecord = {
      folderId: "root-secret-disabled",
      folderName: "DisabledSecret",
      displayName: "無効化秘密館",
      iconPreset: "archive",
      themePreset: "violet",
      enabled: 0,
      metadataFetchEnabled: 0,
      isSecret: 1,
      addedAt: 2,
      updatedAt: 2,
      deletedAt: null,
    };
    const normalSeries = createSampleSeriesRecord({
      id: "series-normal",
      title: "通常作品",
    });
    const secretSeries = createSampleSeriesRecord({
      id: "series-secret-disabled",
      title: "無効化秘密作品",
    });
    const normalVol = createSampleVolumeRecord({
      id: "vol-normal-1",
      seriesId: "series-normal",
      rootFolderId: "root-normal",
    });
    const disabledSecretVol = createSampleVolumeRecord({
      id: "vol-secret-disabled-1",
      seriesId: "series-secret-disabled",
      rootFolderId: "root-secret-disabled",
    });
    const normalCollection: CollectionRecord = {
      id: "col-normal",
      name: "通常棚",
      kind: "manual",
      smartFilterJson: null,
      sortOrder: 0,
      createdAt: 1,
      updatedAt: 1,
      deletedAt: null,
    };
    const disabledSecretManualCollection: CollectionRecord = {
      id: "col-secret-disabled-manual",
      name: "無効化秘密手動棚",
      kind: "manual",
      smartFilterJson: null,
      sortOrder: 1,
      createdAt: 2,
      updatedAt: 2,
      deletedAt: null,
    };
    const disabledSecretSmartCollection: CollectionRecord = {
      id: "col-secret-disabled-smart",
      name: "無効化秘密スマート棚",
      kind: "smart",
      smartFilterJson: serializeSmartFilterJson({
        query: "",
        rootFolderId: "root-secret-disabled",
        readStatus: "all",
        tags: [],
      }),
      sortOrder: 2,
      createdAt: 3,
      updatedAt: 3,
      deletedAt: null,
    };

    const { unmount } = await renderAndFlush(
      <TestServiceProvider
        driveSyncRootsRepo={createMockDriveSyncRootsRepo({
          listActive: vi.fn(async () => [normalRoot, disabledSecretRoot]),
        })}
        seriesRepo={createMockSeriesRepo({
          listActive: vi.fn(async () => [normalSeries, secretSeries]),
        })}
        volumesRepo={createMockVolumesRepo({
          listVisibleByEnabledRoots: vi.fn(async (rootIds) =>
            [normalVol, disabledSecretVol].filter((volume) =>
              rootIds.has(volume.rootFolderId),
            ),
          ),
        })}
        collectionsRepo={createMockCollectionsRepo({
          listActiveCollections: vi.fn(async () => [
            normalCollection,
            disabledSecretManualCollection,
            disabledSecretSmartCollection,
          ]),
          listActiveMemberships: vi.fn(async () => [
            {
              id: "col-normal::series-normal",
              collectionId: "col-normal",
              seriesId: "series-normal",
              addedAt: 1,
              updatedAt: 1,
              deletedAt: null,
            },
            {
              id: "col-secret-disabled-manual::series-secret-disabled",
              collectionId: "col-secret-disabled-manual",
              seriesId: "series-secret-disabled",
              addedAt: 2,
              updatedAt: 2,
              deletedAt: null,
            },
          ]),
        })}
      >
        <RouterProvider initialPath="/">
          <BookshelfPage initialDriveSetupState={{ kind: "ready" }} />
        </RouterProvider>
      </TestServiceProvider>,
    );

    expect(getLatestHeaderProps().canToggleSecretMode).toBe(false);
    expect(
      getLatestCollectionManagerProps().items.map((item) => item.collection.id),
    ).toEqual(["col-normal"]);

    unmount();
  });

  it("シークレットON→OFF直後（再ロード未解決のpending Promise中）および再ロードreject時にもシークレット館ゲート・再開バー・総数・専用棚が1フレームも露出せず、検索下書きもクリアされること (AC-BS-38, AC-BS-40)", async () => {
    const normalRoot: DriveSyncRootRecord = {
      folderId: "root-normal",
      folderName: "Normal",
      displayName: "通常館",
      iconPreset: "archive",
      themePreset: "amber",
      enabled: 1,
      metadataFetchEnabled: 1,
      isSecret: 0,
      addedAt: 1,
      updatedAt: 1,
      deletedAt: null,
    };
    const secretRoot: DriveSyncRootRecord = {
      folderId: "root-secret",
      folderName: "Secret",
      displayName: "秘密館",
      iconPreset: "archive",
      themePreset: "violet",
      enabled: 1,
      metadataFetchEnabled: 0,
      isSecret: 1,
      addedAt: 2,
      updatedAt: 2,
      deletedAt: null,
    };
    const normalSeries = createSampleSeriesRecord({
      id: "series-normal",
      title: "通常作品",
      lastReadAt: 100,
    });
    const secretSeries = createSampleSeriesRecord({
      id: "series-secret",
      title: "秘密作品",
      lastReadAt: 500,
    });
    const normalVol = createSampleVolumeRecord({
      id: "vol-normal-1",
      seriesId: "series-normal",
      rootFolderId: "root-normal",
      coverStatus: "ready",
    });
    const secretVol = createSampleVolumeRecord({
      id: "vol-secret-1",
      seriesId: "series-secret",
      rootFolderId: "root-secret",
      coverStatus: "pending",
    });
    const normalCollection: CollectionRecord = {
      id: "col-normal",
      name: "通常棚",
      kind: "manual",
      smartFilterJson: null,
      sortOrder: 0,
      createdAt: 1,
      updatedAt: 1,
      deletedAt: null,
    };
    const secretManualCollection: CollectionRecord = {
      id: "col-secret-manual",
      name: "秘密手動棚",
      kind: "manual",
      smartFilterJson: null,
      sortOrder: 1,
      createdAt: 2,
      updatedAt: 2,
      deletedAt: null,
    };
    const secretSmartCollection: CollectionRecord = {
      id: "col-secret-smart",
      name: "秘密スマート棚",
      kind: "smart",
      smartFilterJson: serializeSmartFilterJson({
        query: "",
        rootFolderId: "root-secret",
        readStatus: "all",
        tags: [],
      }),
      sortOrder: 2,
      createdAt: 3,
      updatedAt: 3,
      deletedAt: null,
    };

    let rejectNextReload: ((reason?: unknown) => void) | null = null;
    const listActiveRootsMock = vi.fn<
      () => Promise<readonly DriveSyncRootRecord[]>
    >(async () => [normalRoot, secretRoot]);

    useSecretModeStore.getState().setSecretVisible(true);

    const { unmount } = await renderAndFlush(
      <TestServiceProvider
        driveSyncRootsRepo={createMockDriveSyncRootsRepo({
          listActive: listActiveRootsMock,
        })}
        seriesRepo={createMockSeriesRepo({
          listActive: vi.fn(async () => [normalSeries, secretSeries]),
        })}
        volumesRepo={createMockVolumesRepo({
          listVisibleByEnabledRoots: vi.fn(async (rootIds) =>
            [normalVol, secretVol].filter((volume) =>
              rootIds.has(volume.rootFolderId),
            ),
          ),
        })}
        readingProgressRepo={createMockReadingProgressRepo({
          listByVolumeIds: vi.fn(
            async () =>
              new Map([
                [
                  "vol-normal-1",
                  {
                    targetKey: "vol:vol-normal-1",
                    volumeId: "vol-normal-1",
                    currentPageIndex: 1,
                    totalPageCount: 20,
                    readStatus: "reading" as const,
                    spreadPageOffset: 0 as const,
                    lastReadAt: 100,
                    updatedAt: 100,
                  },
                ],
                [
                  "vol-secret-1",
                  {
                    targetKey: "vol:vol-secret-1",
                    volumeId: "vol-secret-1",
                    currentPageIndex: 5,
                    totalPageCount: 30,
                    readStatus: "reading" as const,
                    spreadPageOffset: 0 as const,
                    lastReadAt: 500,
                    updatedAt: 500,
                  },
                ],
              ]),
          ),
        })}
        collectionsRepo={createMockCollectionsRepo({
          listActiveCollections: vi.fn(async () => [
            normalCollection,
            secretManualCollection,
            secretSmartCollection,
          ]),
          listActiveMemberships: vi.fn(async () => [
            {
              id: "col-normal::series-normal",
              collectionId: "col-normal",
              seriesId: "series-normal",
              addedAt: 1,
              updatedAt: 1,
              deletedAt: null,
            },
            {
              id: "col-secret-manual::series-secret",
              collectionId: "col-secret-manual",
              seriesId: "series-secret",
              addedAt: 2,
              updatedAt: 2,
              deletedAt: null,
            },
          ]),
        })}
      >
        <RouterProvider initialPath="/">
          <BookshelfPage initialDriveSetupState={{ kind: "ready" }} />
        </RouterProvider>
      </TestServiceProvider>,
    );

    // ON 状態ではシークレット館・シークレット再開バー・シークレット専用棚が見えている
    expect(
      getLatestWingGateListProps().items.map((item) => item.folderId),
    ).toEqual(["root-normal", "root-secret"]);
    expect(getLatestQuickResumeBarProps().item?.seriesId).toBe("series-secret");
    expect(
      getLatestCollectionManagerProps().items.map((item) => item.collection.id),
    ).toEqual(["col-normal", "col-secret-manual", "col-secret-smart"]);

    // 検索下書きに秘匿キーワードを設定した状態で、次回の listActive を pending Promise にして OFF 切替
    act(() => {
      useBookshelfUiStateStore.getState().setSearchDraftFilter(
        {
          ...EMPTY_BOOKSHELF_FILTER_CRITERIA,
          query: "秘匿ワード",
        },
        { markEdited: true },
      );
    });

    listActiveRootsMock.mockImplementationOnce(
      () =>
        new Promise((_resolve, reject) => {
          rejectNextReload = reject;
        }),
    );

    act(() => {
      useSecretModeStore.getState().hideSecretMode();
    });

    // 1. pending Promise 中（再ロード未解決）でも同期レンダー時点でシークレット要素が一切露出しない
    expect(
      getLatestWingGateListProps().items.map((item) => item.folderId),
    ).toEqual(["root-normal"]);
    expect(getLatestWingGateListProps().totalSeriesCount).toBe(1);
    expect(getLatestWingGateListProps().totalVolumeCount).toBe(1);
    expect(getLatestQuickResumeBarProps().item?.seriesId).toBe("series-normal");
    expect(
      getLatestCollectionManagerProps().items.map((item) => item.collection.id),
    ).toEqual(["col-normal"]);
    expect(useBookshelfUiStateStore.getState().searchDraftFilter.query).toBe(
      "",
    );
    expect(useBookshelfUiStateStore.getState().hasSearchDraftEdits).toBe(false);

    // 2. pending Promise を reject して catch 節へ落としてもシークレット要素が復活しない
    await act(async () => {
      rejectNextReload?.(new Error("reload failed"));
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(
      getLatestWingGateListProps().items.map((item) => item.folderId),
    ).toEqual(["root-normal"]);
    expect(getLatestWingGateListProps().totalSeriesCount).toBe(1);
    expect(getLatestWingGateListProps().totalVolumeCount).toBe(1);
    expect(getLatestQuickResumeBarProps().item?.seriesId).toBe("series-normal");
    expect(
      getLatestCollectionManagerProps().items.map((item) => item.collection.id),
    ).toEqual(["col-normal"]);

    unmount();
  });

  it("シークレット館滞在中にisSecretVisibleがtrue→falseへ遷移した初回同期レンダー時点で空の館ビューを描画せずエントランスへフォールバックすること (PR#263-P2-1)", async () => {
    const normalRoot: DriveSyncRootRecord = {
      folderId: "root-normal",
      folderName: "通常館",
      displayName: null,
      iconPreset: "manga",
      themePreset: "amber",
      enabled: 1,
      metadataFetchEnabled: 1,
      isSecret: 0,
      addedAt: 1,
      updatedAt: 1,
      deletedAt: null,
    };
    const secretRoot: DriveSyncRootRecord = {
      folderId: "root-secret",
      folderName: "秘密館",
      displayName: null,
      iconPreset: "archive",
      themePreset: "violet",
      enabled: 1,
      metadataFetchEnabled: 0,
      isSecret: 1,
      addedAt: 2,
      updatedAt: 2,
      deletedAt: null,
    };
    const normalSeries = createSampleSeriesRecord({
      id: "series-normal",
      title: "通常作品",
    });
    const secretSeries = createSampleSeriesRecord({
      id: "series-secret",
      title: "秘密作品",
    });
    const normalVol = createSampleVolumeRecord({
      id: "vol-normal-1",
      seriesId: "series-normal",
      rootFolderId: "root-normal",
    });
    const secretVol = createSampleVolumeRecord({
      id: "vol-secret-1",
      seriesId: "series-secret",
      rootFolderId: "root-secret",
    });

    const listActiveRootsMock = vi.fn<
      () => Promise<readonly DriveSyncRootRecord[]>
    >(async () => [normalRoot, secretRoot]);

    useSecretModeStore.getState().setSecretVisible(true);
    useBookshelfUiStateStore.getState().enterWing("root-secret");

    const { unmount } = await renderAndFlush(
      <TestServiceProvider
        driveSyncRootsRepo={createMockDriveSyncRootsRepo({
          listActive: listActiveRootsMock,
        })}
        seriesRepo={createMockSeriesRepo({
          listActive: vi.fn(async () => [normalSeries, secretSeries]),
        })}
        volumesRepo={createMockVolumesRepo({
          listVisibleByEnabledRoots: vi.fn(async (rootIds) =>
            [normalVol, secretVol].filter((volume) =>
              rootIds.has(volume.rootFolderId),
            ),
          ),
        })}
      >
        <RouterProvider initialPath="/">
          <BookshelfPage initialDriveSetupState={{ kind: "ready" }} />
        </RouterProvider>
      </TestServiceProvider>,
    );

    // ON 状態ではシークレット館内に滞在している
    expect(getLatestBreadcrumbProps().wingName).toBe("秘密館");

    // 切替前のスパイ履歴をクリアし、次回の再読込を pending Promise にする
    breadcrumbSpy.mockClear();
    headerSpy.mockClear();
    wingGateListSpy.mockClear();
    listActiveRootsMock.mockImplementationOnce(() => new Promise(() => {}));

    act(() => {
      useSecretModeStore.getState().hideSecretMode();
    });

    // 初回同期レンダー（useEffect 実行前）を含め、1 フレームもシークレット館ビュー（folderId フォールバック含む）を描画しない
    expect(breadcrumbSpy).not.toHaveBeenCalled();
    expect(
      headerSpy.mock.calls.every(
        ([props]) => props.showEntranceButton === false,
      ),
    ).toBe(true);
    expect(wingGateListSpy).toHaveBeenCalled();
    expect(
      getLatestWingGateListProps().items.map((item) => item.folderId),
    ).toEqual(["root-normal"]);

    unmount();
  });

  it("シークレット表示ONの初期読込でも無効化シークレット館(enabled=0,isSecret=1)の巻を登録しON→OFF直後のpending/失敗時に当該手動棚を同期除外すること (PR#263-P2-2)", async () => {
    const normalRoot: DriveSyncRootRecord = {
      folderId: "root-normal",
      folderName: "通常館",
      displayName: null,
      iconPreset: "manga",
      themePreset: "amber",
      enabled: 1,
      metadataFetchEnabled: 1,
      isSecret: 0,
      addedAt: 1,
      updatedAt: 1,
      deletedAt: null,
    };
    const disabledSecretRoot: DriveSyncRootRecord = {
      folderId: "root-secret-disabled",
      folderName: "無効化秘密館",
      displayName: null,
      iconPreset: "archive",
      themePreset: "violet",
      enabled: 0,
      metadataFetchEnabled: 0,
      isSecret: 1,
      addedAt: 2,
      updatedAt: 2,
      deletedAt: null,
    };
    const normalSeries = createSampleSeriesRecord({
      id: "series-normal",
      title: "通常作品",
    });
    const disabledSecretSeries = createSampleSeriesRecord({
      id: "series-secret-disabled",
      title: "無効化秘密作品",
    });
    const normalVol = createSampleVolumeRecord({
      id: "vol-normal-1",
      seriesId: "series-normal",
      rootFolderId: "root-normal",
    });
    const disabledSecretVol = createSampleVolumeRecord({
      id: "vol-secret-disabled-1",
      seriesId: "series-secret-disabled",
      rootFolderId: "root-secret-disabled",
    });
    const normalCollection: CollectionRecord = {
      id: "col-normal",
      name: "通常棚",
      kind: "manual",
      smartFilterJson: null,
      sortOrder: 0,
      createdAt: 1,
      updatedAt: 1,
      deletedAt: null,
    };
    const disabledSecretManualCollection: CollectionRecord = {
      id: "col-disabled-secret-manual",
      name: "無効化秘密館の手動棚",
      kind: "manual",
      smartFilterJson: null,
      sortOrder: 1,
      createdAt: 2,
      updatedAt: 2,
      deletedAt: null,
    };

    let rejectNextReload: ((reason?: unknown) => void) | null = null;
    const listActiveRootsMock = vi.fn<
      () => Promise<readonly DriveSyncRootRecord[]>
    >(async () => [normalRoot, disabledSecretRoot]);

    useSecretModeStore.getState().setSecretVisible(true);

    const { unmount } = await renderAndFlush(
      <TestServiceProvider
        driveSyncRootsRepo={createMockDriveSyncRootsRepo({
          listActive: listActiveRootsMock,
        })}
        seriesRepo={createMockSeriesRepo({
          listActive: vi.fn(async () => [normalSeries, disabledSecretSeries]),
        })}
        volumesRepo={createMockVolumesRepo({
          listVisibleByEnabledRoots: vi.fn(async (rootIds) =>
            [normalVol, disabledSecretVol].filter((volume) =>
              rootIds.has(volume.rootFolderId),
            ),
          ),
        })}
        collectionsRepo={createMockCollectionsRepo({
          listActiveCollections: vi.fn(async () => [
            normalCollection,
            disabledSecretManualCollection,
          ]),
          listActiveMemberships: vi.fn(async () => [
            {
              id: "col-normal::series-normal",
              collectionId: "col-normal",
              seriesId: "series-normal",
              addedAt: 1,
              updatedAt: 1,
              deletedAt: null,
            },
            {
              id: "col-disabled-secret-manual::series-secret-disabled",
              collectionId: "col-disabled-secret-manual",
              seriesId: "series-secret-disabled",
              addedAt: 2,
              updatedAt: 2,
              deletedAt: null,
            },
          ]),
        })}
      >
        <RouterProvider initialPath="/">
          <BookshelfPage initialDriveSetupState={{ kind: "ready" }} />
        </RouterProvider>
      </TestServiceProvider>,
    );

    // ON 状態では無効化秘密館の手動棚も見えている
    expect(
      getLatestCollectionManagerProps().items.map((item) => item.collection.id),
    ).toEqual(["col-normal", "col-disabled-secret-manual"]);

    // 次回の listActive を pending Promise にして OFF 切替
    listActiveRootsMock.mockImplementationOnce(
      () =>
        new Promise((_resolve, reject) => {
          rejectNextReload = reject;
        }),
    );

    act(() => {
      useSecretModeStore.getState().hideSecretMode();
    });

    // pending 中も無効化シークレット館に紐づく手動棚が同期除外されること
    expect(
      getLatestCollectionManagerProps().items.map((item) => item.collection.id),
    ).toEqual(["col-normal"]);

    // reject 後も復活しないこと
    await act(async () => {
      rejectNextReload?.(new Error("reload failed"));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(
      getLatestCollectionManagerProps().items.map((item) => item.collection.id),
    ).toEqual(["col-normal"]);

    unmount();
  });

  it("L0エントランスでbookmarksRepo.listActive()並列読込・代表外巻カバー更新(ソート不変)・pendingViewportVolumeIds昇格・bookmark-jump直接起動(readingProgress非書込)を検証すること (AC-BS-41, TR-02b)", async () => {
    const root1: DriveSyncRootRecord = {
      folderId: "root-1",
      folderName: "マンガ本棚",
      displayName: "マンガ本館",
      iconPreset: "manga",
      themePreset: "amber",
      enabled: 1,
      metadataFetchEnabled: 1,
      isSecret: 0,
      addedAt: 1,
      updatedAt: 1,
      deletedAt: null,
    };
    const seriesA = createSampleSeriesRecord({
      id: "series-a",
      title: "葬送のフリーレン",
      lastReadAt: 9_000,
    });
    const seriesB = createSampleSeriesRecord({
      id: "series-b",
      title: "ダンジョン飯",
      lastReadAt: 5_000,
    });
    // vol-a1 は代表巻、vol-a2 は非代表巻かつ非クイック起動巻のしおり対象巻
    const volA1 = createSampleVolumeRecord({
      id: "vol-a1",
      seriesId: "series-a",
      volumeNumber: 1,
      volumeLabel: "第1巻",
      rootFolderId: "root-1",
      coverStatus: "ready",
    });
    const volA2 = createSampleVolumeRecord({
      id: "vol-a2",
      seriesId: "series-a",
      volumeNumber: 2,
      volumeLabel: "第2巻",
      rootFolderId: "root-1",
      coverStatus: "pending",
    });
    const volB1 = createSampleVolumeRecord({
      id: "vol-b1",
      seriesId: "series-b",
      volumeNumber: 1,
      volumeLabel: "第1巻",
      rootFolderId: "root-1",
      coverStatus: "pending",
    });

    const bmA2: BookmarkRecord = {
      id: "bm-a2",
      volumeId: "vol-a2",
      pageIndex: 14,
      note: "秘密の一言メモ",
      createdAt: 1_000,
      updatedAt: 1_000,
      deletedAt: null,
    };
    const bmB1: BookmarkRecord = {
      id: "bm-b1",
      volumeId: "vol-b1",
      pageIndex: 3,
      note: "",
      createdAt: 2_000,
      updatedAt: 2_000,
      deletedAt: null,
    };

    const scheduler = createMockCoverExtractionScheduler();
    const metadataController = new MetadataRequestController({
      httpClient: new MockMetadataHttpClient(),
    });
    const metadataPauseSpy = vi.spyOn(metadataController, "pause");
    const enrichmentScheduler = createMockMetadataEnrichmentScheduler();
    const readingProgressRepo = createMockReadingProgressRepo({
      listByVolumeIds: vi.fn(
        async () =>
          new Map([
            [
              "vol-a1",
              {
                targetKey: "vol:vol-a1",
                volumeId: "vol-a1",
                currentPageIndex: 5,
                totalPageCount: 20,
                readStatus: "reading" as const,
                spreadPageOffset: 0 as const,
                lastReadAt: 9_000,
                updatedAt: 9_000,
              },
            ],
            [
              "vol-b1",
              {
                targetKey: "vol:vol-b1",
                volumeId: "vol-b1",
                currentPageIndex: 1,
                totalPageCount: 20,
                readStatus: "reading" as const,
                spreadPageOffset: 0 as const,
                lastReadAt: 5_000,
                updatedAt: 5_000,
              },
            ],
          ]),
      ),
    });

    const { unmount } = await renderAndFlush(
      <TestServiceProvider
        driveSyncRootsRepo={createMockDriveSyncRootsRepo({
          listActive: vi.fn(async () => [root1]),
        })}
        seriesRepo={createMockSeriesRepo({
          listActive: vi.fn(async () => [seriesA, seriesB]),
        })}
        volumesRepo={createMockVolumesRepo({
          listVisibleByEnabledRoots: vi.fn(async () => [volA1, volA2, volB1]),
        })}
        readingProgressRepo={readingProgressRepo}
        bookmarksRepo={createMockBookmarksRepo({
          listActive: vi.fn(async () => [bmB1, bmA2]),
        })}
        coverExtractionScheduler={scheduler}
        metadataRequestController={metadataController}
        metadataEnrichmentScheduler={enrichmentScheduler}
      >
        <RouterProvider initialPath="/">
          <BookshelfPage
            initialDriveSetupState={{ kind: "ready" }}
            initialRecentHistory={[]}
          />
        </RouterProvider>
      </TestServiceProvider>,
    );

    // 1. L0 エントランスしおりが可視 lastReadAt 降順で並び、非代表巻 vol-a2 が pendingViewportVolumeIds に含まれる
    const initialProps = getLatestBookmarkShelfProps();
    expect(initialProps.items.map((item) => item.bookmark.id)).toEqual([
      "bm-a2",
      "bm-b1",
    ]);
    expect(viewportObserverSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({
        pendingVolumeIds: expect.arrayContaining(["vol-a2", "vol-b1"]),
        scanKey: "entrance:bm-a2,bm-b1",
      }),
    );

    // 2. 非代表巻 vol-a2 の subscribeVolumeUpdated でインプレース更新（他アイテム参照・ソート順非変更）
    const prevBmB1Item = initialProps.items[1];
    const updatedBlob = new Blob(["a2-cover"], { type: "image/webp" });
    act(() => {
      scheduler.emitVolumeUpdated({
        volumeId: "vol-a2",
        seriesId: "series-a",
        coverStatus: "ready",
        coverBlob: updatedBlob,
        coverUpdatedAt: 9_999,
      });
    });
    const afterCoverProps = getLatestBookmarkShelfProps();
    expect(afterCoverProps.items.map((item) => item.bookmark.id)).toEqual([
      "bm-a2",
      "bm-b1",
    ]);
    expect(afterCoverProps.items[0]?.volume.coverStatus).toBe("ready");
    expect(afterCoverProps.items[0]?.volume.coverBlob).toBe(updatedBlob);
    expect(afterCoverProps.items[1]).toBe(prevBmB1Item);

    // 3. 館内3D書架入館時は LibraryBookmarkShelfSection を描画しないこと
    bookmarkShelfSpy.mockClear();
    act(() => {
      getLatestWingGateListProps().onSelectWing("root-1");
    });
    expect(bookmarkShelfSpy).not.toHaveBeenCalled();

    // L0へ復帰し、直接ジャンプを起動（scrollY保存・プリエンプション3種・bookmark-jumpインテント・readingProgress非書込）
    act(() => {
      getLatestHeaderProps().onReturnToEntrance?.();
    });
    Object.defineProperty(window, "scrollY", {
      configurable: true,
      value: 310,
    });
    vi.mocked(scheduler.pause).mockClear();
    metadataPauseSpy.mockClear();
    vi.mocked(enrichmentScheduler.pause).mockClear();

    act(() => {
      getLatestBookmarkShelfProps().onOpenBookmark(
        getLatestBookmarkShelfProps().items[0]!,
      );
    });

    expect(useBookshelfUiStateStore.getState().scrollY).toBe(310);
    expect(scheduler.pause).toHaveBeenCalledWith("reader");
    expect(metadataPauseSpy).toHaveBeenCalledWith("reader");
    expect(enrichmentScheduler.pause).toHaveBeenCalledWith("reader");
    expect(useReaderNavigationIntentStore.getState().intent).toEqual({
      targetVolumeId: "vol-a2",
      kind: "bookmark-jump",
      initialPageIndex: 14,
    });
    expect(window.location.pathname).toBe("/read/volume/vol-a2");
    expect(window.history.state).toEqual(
      expect.objectContaining({
        readerOrigin: "bookshelf",
        seriesId: "series-a",
      }),
    );
    expect(readingProgressRepo.put).not.toHaveBeenCalled();

    unmount();
  });

  it("bookmarksRepo.listActive() 失敗時フォールバック(警告記録・画面継続)とアンマウント後拒否無視を検証すること (AC-BS-41)", async () => {
    const root1: DriveSyncRootRecord = {
      folderId: "root-1",
      folderName: "Comics",
      displayName: null,
      iconPreset: "manga",
      themePreset: "amber",
      enabled: 1,
      metadataFetchEnabled: 1,
      isSecret: 0,
      addedAt: 1,
      updatedAt: 1,
      deletedAt: null,
    };
    const seriesA = createSampleSeriesRecord({ id: "series-a" });
    const volA = createSampleVolumeRecord({
      id: "vol-a1",
      seriesId: "series-a",
      rootFolderId: "root-1",
    });

    const { unmount } = await renderAndFlush(
      <TestServiceProvider
        driveSyncRootsRepo={createMockDriveSyncRootsRepo({
          listActive: vi.fn(async () => [root1]),
        })}
        seriesRepo={createMockSeriesRepo({
          listActive: vi.fn(async () => [seriesA]),
        })}
        volumesRepo={createMockVolumesRepo({
          listVisibleByEnabledRoots: vi.fn(async () => [volA]),
        })}
        bookmarksRepo={createMockBookmarksRepo({
          listActive: vi.fn(async () => {
            throw new Error("bookmarks db error");
          }),
        })}
      >
        <RouterProvider initialPath="/">
          <BookshelfPage
            initialDriveSetupState={{ kind: "ready" }}
            initialRecentHistory={[]}
          />
        </RouterProvider>
      </TestServiceProvider>,
    );

    expect(screen.getByTestId("library-entrance-view")).toBeInTheDocument();
    expect(getLatestBookmarkShelfProps().items).toEqual([]);
    expect(getLatestWingGateListProps().items).toHaveLength(1);
    expect(diagnosticLogger.getEntries()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          level: "warn",
          scope: "bookshelf",
          detail: "bookmarks db error",
        }),
      ]),
    );
    unmount();

    // アンマウント後の bookmarksRepo.listActive() 遅延 reject を無視すること
    diagnosticLogger.clear();
    const deferredBookmarks = createDeferred<readonly BookmarkRecord[]>();
    const { unmount: unmountCancelled } = await renderAndFlush(
      <TestServiceProvider
        driveSyncRootsRepo={createMockDriveSyncRootsRepo({
          listActive: vi.fn(async () => [root1]),
        })}
        seriesRepo={createMockSeriesRepo({
          listActive: vi.fn(async () => [seriesA]),
        })}
        volumesRepo={createMockVolumesRepo({
          listVisibleByEnabledRoots: vi.fn(async () => [volA]),
        })}
        bookmarksRepo={createMockBookmarksRepo({
          listActive: vi.fn(() => deferredBookmarks.promise),
        })}
      >
        <RouterProvider initialPath="/">
          <BookshelfPage
            initialDriveSetupState={{ kind: "ready" }}
            initialRecentHistory={[]}
          />
        </RouterProvider>
      </TestServiceProvider>,
    );
    unmountCancelled();
    await act(async () => {
      deferredBookmarks.reject(new Error("late bookmarks fail"));
      await flushMicrotasks();
    });
    expect(diagnosticLogger.getEntries()).toEqual([]);
  });

  it("L0しおり1タップ削除の優先度1戻るガード・二重送信抑止・ジャンプ抑止・成功除去・失敗時エラー通知(秘匿配慮)・アンマウント安全性を検証すること (AC-BS-41)", async () => {
    const root1: DriveSyncRootRecord = {
      folderId: "root-1",
      folderName: "Comics",
      displayName: null,
      iconPreset: "manga",
      themePreset: "amber",
      enabled: 1,
      metadataFetchEnabled: 1,
      isSecret: 0,
      addedAt: 1,
      updatedAt: 1,
      deletedAt: null,
    };
    const seriesA = createSampleSeriesRecord({
      id: "series-a",
      title: "秘密作品タイトル",
      lastReadAt: 5_000,
    });
    const volA = createSampleVolumeRecord({
      id: "vol-a1",
      seriesId: "series-a",
      rootFolderId: "root-1",
    });
    const bm1: BookmarkRecord = {
      id: "bm-1",
      volumeId: "vol-a1",
      pageIndex: 4,
      note: "極秘しおりメモ",
      createdAt: 100,
      updatedAt: 200,
      deletedAt: null,
    };
    const bm2: BookmarkRecord = {
      id: "bm-2",
      volumeId: "vol-a1",
      pageIndex: 8,
      note: "メモ2",
      createdAt: 100,
      updatedAt: 150,
      deletedAt: null,
    };

    const deleteDeferred1 = createDeferred<boolean>();
    const deleteDeferred2 = createDeferred<boolean>();
    const softDeleteMock = vi
      .fn<(id: string) => Promise<boolean>>()
      .mockImplementationOnce(() => deleteDeferred1.promise)
      .mockImplementationOnce(() => deleteDeferred2.promise);

    let observedBackBlocked = false;
    function RouterBackProbe() {
      observedBackBlocked = useRouter().isBackBlocked;
      return null;
    }

    const { unmount } = await renderAndFlush(
      <TestServiceProvider
        driveSyncRootsRepo={createMockDriveSyncRootsRepo({
          listActive: vi.fn(async () => [root1]),
        })}
        seriesRepo={createMockSeriesRepo({
          listActive: vi.fn(async () => [seriesA]),
        })}
        volumesRepo={createMockVolumesRepo({
          listVisibleByEnabledRoots: vi.fn(async () => [volA]),
        })}
        bookmarksRepo={createMockBookmarksRepo({
          listActive: vi.fn(async () => [bm1, bm2]),
          softDeleteBookmark: softDeleteMock,
        })}
      >
        <RouterProvider initialPath="/">
          <RouterBackProbe />
          <BookshelfPage
            initialDriveSetupState={{ kind: "ready" }}
            initialRecentHistory={[]}
          />
        </RouterProvider>
      </TestServiceProvider>,
    );

    // 1. 削除開始 -> deletingBookmarkId 設定・優先度1 isBackBlocked=true・二重削除＆ジャンプ抑止
    let deletePromise1!: Promise<void> | void;
    act(() => {
      deletePromise1 = getLatestBookmarkShelfProps().onDeleteBookmark("bm-1");
    });
    expect(getLatestBookmarkShelfProps().deletingBookmarkId).toBe("bm-1");
    expect(observedBackBlocked).toBe(true);

    // 削除中に二重削除・ジャンプを発火しても無視されること
    act(() => {
      void getLatestBookmarkShelfProps().onDeleteBookmark("bm-2");
      getLatestBookmarkShelfProps().onOpenBookmark(
        getLatestBookmarkShelfProps().items[0]!,
      );
    });
    expect(softDeleteMock).toHaveBeenCalledTimes(1);
    expect(window.location.pathname).toBe("/");
    expect(useReaderNavigationIntentStore.getState().intent).toBeNull();

    // 失敗 (reject) -> bookmarkErrorMessage 表示・アイテム維持・秘匿語(メモ/タイトル)をログ記録しない・解除
    await act(async () => {
      deleteDeferred1.reject(new Error("delete write error"));
      await deletePromise1;
    });
    expect(getLatestBookmarkShelfProps().deletingBookmarkId).toBeNull();
    expect(observedBackBlocked).toBe(false);
    expect(getLatestBookmarkShelfProps().errorMessage).toBe(
      "しおりの削除に失敗しました",
    );
    expect(
      getLatestBookmarkShelfProps().items.map((i) => i.bookmark.id),
    ).toEqual(["bm-1", "bm-2"]);
    const warnLogsText = JSON.stringify(diagnosticLogger.getEntries());
    expect(warnLogsText).toContain("delete write error");
    expect(warnLogsText).not.toContain("極秘しおりメモ");
    expect(warnLogsText).not.toContain("秘密作品タイトル");

    // 2. 再削除成功 (resolve true) -> errorMessage クリア & bm-1 除去 & 解除
    let deletePromise2!: Promise<void> | void;
    act(() => {
      deletePromise2 = getLatestBookmarkShelfProps().onDeleteBookmark("bm-1");
    });
    expect(getLatestBookmarkShelfProps().errorMessage).toBeNull();
    await act(async () => {
      deleteDeferred2.resolve(true);
      await deletePromise2;
    });
    expect(getLatestBookmarkShelfProps().deletingBookmarkId).toBeNull();
    expect(observedBackBlocked).toBe(false);
    expect(
      getLatestBookmarkShelfProps().items.map((i) => i.bookmark.id),
    ).toEqual(["bm-2"]);

    // 3. アンマウント中の resolve / reject も安全無視すること
    const unmountResolve = createDeferred<boolean>();
    const unmountReject = createDeferred<boolean>();
    softDeleteMock
      .mockImplementationOnce(() => unmountResolve.promise)
      .mockImplementationOnce(() => unmountReject.promise);

    let pendingResolveOp!: Promise<void> | void;
    act(() => {
      pendingResolveOp = getLatestBookmarkShelfProps().onDeleteBookmark("bm-2");
    });
    unmount();
    await act(async () => {
      unmountResolve.resolve(true);
      await pendingResolveOp;
    });

    const { unmount: unmountForReject } = await renderAndFlush(
      <TestServiceProvider
        driveSyncRootsRepo={createMockDriveSyncRootsRepo({
          listActive: vi.fn(async () => [root1]),
        })}
        seriesRepo={createMockSeriesRepo({
          listActive: vi.fn(async () => [seriesA]),
        })}
        volumesRepo={createMockVolumesRepo({
          listVisibleByEnabledRoots: vi.fn(async () => [volA]),
        })}
        bookmarksRepo={createMockBookmarksRepo({
          listActive: vi.fn(async () => [bm2]),
          softDeleteBookmark: softDeleteMock,
        })}
      >
        <RouterProvider initialPath="/">
          <BookshelfPage
            initialDriveSetupState={{ kind: "ready" }}
            initialRecentHistory={[]}
          />
        </RouterProvider>
      </TestServiceProvider>,
    );
    diagnosticLogger.clear();
    let pendingRejectOp!: Promise<void> | void;
    act(() => {
      pendingRejectOp = getLatestBookmarkShelfProps().onDeleteBookmark("bm-2");
    });
    unmountForReject();
    await act(async () => {
      unmountReject.reject(new Error("late delete reject"));
      await pendingRejectOp;
    });
    expect(diagnosticLogger.getEntries()).toEqual([]);
  });

  it("シークレットON→OFF直後のpending/reject時もしおり枠からシークレット巻を1フレームも露出せず、エラー表示もクリアすること (AC-BS-38, AC-BS-40, AC-BS-41)", async () => {
    const normalRoot: DriveSyncRootRecord = {
      folderId: "root-normal",
      folderName: "Normal",
      displayName: "通常館",
      iconPreset: "manga",
      themePreset: "amber",
      enabled: 1,
      metadataFetchEnabled: 1,
      isSecret: 0,
      addedAt: 1,
      updatedAt: 1,
      deletedAt: null,
    };
    const secretRoot: DriveSyncRootRecord = {
      folderId: "root-secret",
      folderName: "Secret",
      displayName: "秘密館",
      iconPreset: "archive",
      themePreset: "violet",
      enabled: 1,
      metadataFetchEnabled: 0,
      isSecret: 1,
      addedAt: 2,
      updatedAt: 2,
      deletedAt: null,
    };
    const normalSeries = createSampleSeriesRecord({
      id: "series-normal",
      title: "通常作品",
      lastReadAt: 100,
    });
    const secretSeries = createSampleSeriesRecord({
      id: "series-secret",
      title: "秘密作品",
      lastReadAt: 500,
    });
    const normalVol = createSampleVolumeRecord({
      id: "vol-normal-1",
      seriesId: "series-normal",
      rootFolderId: "root-normal",
    });
    const secretVol = createSampleVolumeRecord({
      id: "vol-secret-1",
      seriesId: "series-secret",
      rootFolderId: "root-secret",
    });
    const bmNormal: BookmarkRecord = {
      id: "bm-normal",
      volumeId: "vol-normal-1",
      pageIndex: 1,
      note: "",
      createdAt: 1,
      updatedAt: 100,
      deletedAt: null,
    };
    const bmSecret: BookmarkRecord = {
      id: "bm-secret",
      volumeId: "vol-secret-1",
      pageIndex: 5,
      note: "秘密メモ",
      createdAt: 2,
      updatedAt: 500,
      deletedAt: null,
    };

    let rejectNextReload: ((reason?: unknown) => void) | null = null;
    const listActiveRootsMock = vi.fn<
      () => Promise<readonly DriveSyncRootRecord[]>
    >(async () => [normalRoot, secretRoot]);

    useSecretModeStore.getState().setSecretVisible(true);

    const { unmount } = await renderAndFlush(
      <TestServiceProvider
        driveSyncRootsRepo={createMockDriveSyncRootsRepo({
          listActive: listActiveRootsMock,
        })}
        seriesRepo={createMockSeriesRepo({
          listActive: vi.fn(async () => [normalSeries, secretSeries]),
        })}
        volumesRepo={createMockVolumesRepo({
          listVisibleByEnabledRoots: vi.fn(async (rootIds) =>
            [normalVol, secretVol].filter((v) => rootIds.has(v.rootFolderId)),
          ),
        })}
        bookmarksRepo={createMockBookmarksRepo({
          listActive: vi.fn(async () => [bmNormal, bmSecret]),
          softDeleteBookmark: vi.fn(async () => {
            throw new Error("secret delete fail");
          }),
        })}
      >
        <RouterProvider initialPath="/">
          <BookshelfPage
            initialDriveSetupState={{ kind: "ready" }}
            initialRecentHistory={[]}
          />
        </RouterProvider>
      </TestServiceProvider>,
    );

    // ON 状態: 両方見えている
    expect(
      getLatestBookmarkShelfProps().items.map((item) => item.bookmark.id),
    ).toEqual(["bm-secret", "bm-normal"]);

    // 秘密しおり削除失敗でエラー表示中に、次回のリロードを pending にして OFF 切替
    await act(async () => {
      await getLatestBookmarkShelfProps().onDeleteBookmark("bm-secret");
    });
    expect(getLatestBookmarkShelfProps().errorMessage).toBe(
      "しおりの削除に失敗しました",
    );

    listActiveRootsMock.mockImplementationOnce(
      () =>
        new Promise((_resolve, reject) => {
          rejectNextReload = reject;
        }),
    );

    act(() => {
      useSecretModeStore.getState().hideSecretMode();
    });

    // pending 中でも同期的に bm-secret 除外 & errorMessage クリア
    expect(
      getLatestBookmarkShelfProps().items.map((item) => item.bookmark.id),
    ).toEqual(["bm-normal"]);
    expect(getLatestBookmarkShelfProps().errorMessage).toBeNull();

    // reject 後も復活しないこと
    await act(async () => {
      rejectNextReload?.(new Error("reload failed"));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(
      getLatestBookmarkShelfProps().items.map((item) => item.bookmark.id),
    ).toEqual(["bm-normal"]);

    unmount();
  });

  it("initialSnapshot で bookmarks/visibleVolumes/deletingBookmarkId/bookmarkErrorMessage を決定論注入できること", async () => {
    const vol = createSampleVolumeRecord({
      id: "vol-snap-1",
      seriesId: "series-snap-1",
      rootFolderId: "root-1",
    });
    const seriesItem: bookshelfViewModelModule.BookshelfSeriesCardItem = {
      seriesId: "series-snap-1",
      title: "スナップショット作品",
      titleReading: "すなっぷしょっと",
      authors: [],
      publisher: "",
      label: "",
      tags: [],
      rootFolderIds: ["root-1"],
      volumeCount: 1,
      completedCount: 0,
      readStatus: "reading",
      lastReadAt: 1_000,
      latestVolumeAddedAt: 1_000,
      seriesAddedAt: 1_000,
      representativeVolume: vol,
      quickLaunchVolume: vol,
      quickLaunchVolumeId: vol.id,
      quickLaunchKind: "continue",
      quickLaunchProgressPercent: 50,
      quickLaunchLabel: "続きを読む (第1巻)",
      volumeCountByRootFolderId: { "root-1": 1 },
    };

    await renderAndFlush(
      <TestServiceProvider>
        <RouterProvider initialPath="/">
          <BookshelfPage
            initialSnapshot={{
              driveSetupState: { kind: "ready" },
              seriesItems: [seriesItem],
              visibleVolumes: [vol],
              bookmarks: [
                {
                  id: "bm-snap-1",
                  volumeId: "vol-snap-1",
                  pageIndex: 2,
                  note: "スナップショット",
                  createdAt: 500,
                  updatedAt: 500,
                  deletedAt: null,
                },
              ],
              deletingBookmarkId: "bm-snap-1",
              bookmarkErrorMessage: "注入エラー",
              activeRoots: [
                {
                  folderId: "root-1",
                  folderName: "Comics",
                  displayName: "マンガ館",
                  resolvedName: "マンガ館",
                  iconPreset: "manga",
                  themePreset: "amber",
                },
              ],
              recentHistory: [],
            }}
          />
        </RouterProvider>
      </TestServiceProvider>,
    );

    expect(getLatestBookmarkShelfProps()).toMatchObject({
      deletingBookmarkId: "bm-snap-1",
      errorMessage: "注入エラー",
    });
    expect(
      getLatestBookmarkShelfProps().items.map((item) => item.bookmark.id),
    ).toEqual(["bm-snap-1"]);
  });

  it("L0しおりの展開/折りたたみでviewportScanKeyを切替・非エントランス時リセットし、館移動/L0復帰/同期再読込で削除エラーをクリアすること (PR#295-P1, PR#295-P3)", async () => {
    const root1: DriveSyncRootRecord = {
      folderId: "root-1",
      folderName: "Comics",
      displayName: "マンガ館",
      iconPreset: "manga",
      themePreset: "amber",
      enabled: 1,
      metadataFetchEnabled: 1,
      isSecret: 0,
      addedAt: 1,
      updatedAt: 1,
      deletedAt: null,
    };
    const seriesA = createSampleSeriesRecord({
      id: "series-a",
      title: "テスト作品A",
      lastReadAt: 5_000,
    });
    const vol1 = createSampleVolumeRecord({
      id: "vol-1",
      seriesId: "series-a",
      rootFolderId: "root-1",
      coverStatus: "pending",
    });
    const bookmarks: BookmarkRecord[] = Array.from({ length: 6 }, (_, i) => ({
      id: `bm-${i + 1}`,
      volumeId: "vol-1",
      pageIndex: i + 1,
      note: "",
      createdAt: 100 + i,
      updatedAt: 100 + i,
      deletedAt: null,
    }));

    const softDeleteMock = vi.fn(async () => {
      throw new Error("delete failed");
    });

    const { unmount } = await renderAndFlush(
      <TestServiceProvider
        driveSyncRootsRepo={createMockDriveSyncRootsRepo({
          listActive: vi.fn(async () => [root1]),
        })}
        seriesRepo={createMockSeriesRepo({
          listActive: vi.fn(async () => [seriesA]),
        })}
        volumesRepo={createMockVolumesRepo({
          listVisibleByEnabledRoots: vi.fn(async () => [vol1]),
        })}
        bookmarksRepo={createMockBookmarksRepo({
          listActive: vi.fn(async () => bookmarks),
          softDeleteBookmark: softDeleteMock,
        })}
      >
        <RouterProvider initialPath="/">
          <BookshelfPage
            initialDriveSetupState={{ kind: "ready" }}
            initialRecentHistory={[]}
          />
        </RouterProvider>
      </TestServiceProvider>,
    );

    // PR#295-P1 / R1-04: 初期 L0 は scanKey === "entrance:bm-6,bm-5,bm-4,bm-3,bm-2"、展開で "entrance:expanded:bm-6,bm-5,bm-4,bm-3,bm-2,bm-1" へ切替
    expect(viewportObserverSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({
        scanKey: "entrance:bm-6,bm-5,bm-4,bm-3,bm-2",
      }),
    );

    act(() => {
      getLatestBookmarkShelfProps().onExpandedChange?.(true);
    });
    expect(viewportObserverSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({
        scanKey: "entrance:expanded:bm-6,bm-5,bm-4,bm-3,bm-2,bm-1",
      }),
    );

    act(() => {
      getLatestBookmarkShelfProps().onExpandedChange?.(false);
    });
    expect(viewportObserverSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({
        scanKey: "entrance:bm-6,bm-5,bm-4,bm-3,bm-2",
      }),
    );

    // 展開状態のまま館内へ移動 → L0復帰時は isBookmarkShelfExpanded が false へリセットされること
    act(() => {
      getLatestBookmarkShelfProps().onExpandedChange?.(true);
    });
    expect(viewportObserverSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({
        scanKey: "entrance:expanded:bm-6,bm-5,bm-4,bm-3,bm-2,bm-1",
      }),
    );

    // PR#295-P3 (1) handleEnterWing によるエラークリア＆展開リセット
    await act(async () => {
      await getLatestBookmarkShelfProps().onDeleteBookmark("bm-1");
    });
    expect(getLatestBookmarkShelfProps().errorMessage).toBe(
      "しおりの削除に失敗しました",
    );

    act(() => {
      getLatestWingGateListProps().onSelectWing("root-1");
    });
    act(() => {
      getLatestHeaderProps().onReturnToEntrance?.();
    });
    expect(getLatestBookmarkShelfProps().errorMessage).toBeNull();
    expect(viewportObserverSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({
        scanKey: "entrance:bm-6,bm-5,bm-4,bm-3,bm-2",
      }),
    );

    // PR#295-P3 (2) 検索遷移（all-filtered）後の handleReturnToEntrance でエラークリア
    await act(async () => {
      await getLatestBookmarkShelfProps().onDeleteBookmark("bm-1");
    });
    expect(getLatestBookmarkShelfProps().errorMessage).toBe(
      "しおりの削除に失敗しました",
    );
    act(() => {
      getLatestHeaderProps().onOpenSearch?.();
    });
    act(() => {
      getLatestSearchModalProps().onChangeCriteria({
        ...getLatestSearchModalProps().criteria,
        query: "テスト",
      });
    });
    act(() => {
      getLatestSearchModalProps().onApplyToBookshelf();
    });
    expect(screen.queryByTestId("library-entrance-view")).toBeNull();
    act(() => {
      getLatestHeaderProps().onReturnToEntrance?.();
    });
    expect(screen.getByTestId("library-entrance-view")).toBeInTheDocument();
    expect(getLatestBookmarkShelfProps().errorMessage).toBeNull();

    // PR#295-P3 (3) 同期完了リロード (loadShelfData) 完了時にエラークリア
    await act(async () => {
      await getLatestBookmarkShelfProps().onDeleteBookmark("bm-1");
    });
    expect(getLatestBookmarkShelfProps().errorMessage).toBe(
      "しおりの削除に失敗しました",
    );
    await act(async () => {
      useDriveSyncStateStore.setState((state) => ({
        completedSyncCount: state.completedSyncCount + 1,
      }));
      await flushMicrotasks();
    });
    expect(getLatestBookmarkShelfProps().errorMessage).toBeNull();

    unmount();
  });

  it("reuseUnchangedCoverBlobsが未変更readyカバーのBlob参照を再利用し、各種差分・境界値・同一参照時は新規VolumeRecordを維持すること (AC-BS-38)", () => {
    const blobKeepA = new Blob(["cover-a"], { type: "image/webp" });
    const blobKeepB = new Blob(["cover-a"], { type: "image/webp" });
    const blobSameRef = new Blob(["same-ref"], { type: "image/webp" });
    const blobOtherSize = new Blob(["cover-a-longer"], { type: "image/webp" });
    const blobOtherType = new Blob(["cover-a"], { type: "image/png" });
    const blobUpdated = new Blob(["cover-a"], { type: "image/webp" });
    const blobPrevPending = new Blob(["pending"], { type: "image/webp" });
    const blobLoadedPending = new Blob(["pending"], { type: "image/webp" });
    const blobPrevNullUpdatedAt = new Blob(["null-ts"], { type: "image/webp" });
    const blobLoadedNullUpdatedAt = new Blob(["null-ts"], {
      type: "image/webp",
    });

    const prevVolumes = [
      createSampleVolumeRecord({
        id: "vol-keep",
        coverStatus: "ready",
        coverBlob: blobKeepA,
        coverUpdatedAt: 1_000,
      }),
      createSampleVolumeRecord({
        id: "vol-same-ref",
        coverStatus: "ready",
        coverBlob: blobSameRef,
        coverUpdatedAt: 1_000,
      }),
      createSampleVolumeRecord({
        id: "vol-prev-pending",
        coverStatus: "pending",
        coverBlob: blobPrevPending,
        coverUpdatedAt: 1_000,
      }),
      createSampleVolumeRecord({
        id: "vol-next-error",
        coverStatus: "ready",
        coverBlob: blobKeepA,
        coverUpdatedAt: 1_000,
      }),
      createSampleVolumeRecord({
        id: "vol-prev-null-blob",
        coverStatus: "ready",
        coverBlob: null,
        coverUpdatedAt: 1_000,
      }),
      createSampleVolumeRecord({
        id: "vol-next-null-blob",
        coverStatus: "ready",
        coverBlob: blobKeepA,
        coverUpdatedAt: 1_000,
      }),
      createSampleVolumeRecord({
        id: "vol-prev-null-ts",
        coverStatus: "ready",
        coverBlob: blobPrevNullUpdatedAt,
        coverUpdatedAt: null,
      }),
      createSampleVolumeRecord({
        id: "vol-diff-ts",
        coverStatus: "ready",
        coverBlob: blobKeepA,
        coverUpdatedAt: 1_000,
      }),
      createSampleVolumeRecord({
        id: "vol-diff-size",
        coverStatus: "ready",
        coverBlob: blobKeepA,
        coverUpdatedAt: 1_000,
      }),
      createSampleVolumeRecord({
        id: "vol-diff-type",
        coverStatus: "ready",
        coverBlob: blobKeepA,
        coverUpdatedAt: 1_000,
      }),
    ];

    // 1. previousVolumes / loadedVolumes が空の場合は loadedVolumes をそのまま返す
    expect(reuseUnchangedCoverBlobs([], prevVolumes)).toBe(prevVolumes);
    const emptyLoaded: readonly VolumeRecord[] = [];
    expect(reuseUnchangedCoverBlobs(prevVolumes, emptyLoaded)).toBe(
      emptyLoaded,
    );

    // 2. 全て非再利用条件に該当し変更なしの場合は loadedVolumes 参照自体を返す
    const noReuseLoaded = [
      createSampleVolumeRecord({
        id: "vol-new",
        coverStatus: "ready",
        coverBlob: blobKeepB,
        coverUpdatedAt: 1_000,
      }),
      createSampleVolumeRecord({
        id: "vol-same-ref",
        coverStatus: "ready",
        coverBlob: blobSameRef,
        coverUpdatedAt: 1_000,
      }),
      createSampleVolumeRecord({
        id: "vol-prev-pending",
        coverStatus: "ready",
        coverBlob: blobLoadedPending,
        coverUpdatedAt: 1_000,
      }),
      createSampleVolumeRecord({
        id: "vol-next-error",
        coverStatus: "error",
        coverBlob: blobKeepB,
        coverUpdatedAt: 1_000,
      }),
      createSampleVolumeRecord({
        id: "vol-prev-null-blob",
        coverStatus: "ready",
        coverBlob: blobKeepB,
        coverUpdatedAt: 1_000,
      }),
      createSampleVolumeRecord({
        id: "vol-next-null-blob",
        coverStatus: "ready",
        coverBlob: null,
        coverUpdatedAt: 1_000,
      }),
      createSampleVolumeRecord({
        id: "vol-prev-null-ts",
        coverStatus: "ready",
        coverBlob: blobLoadedNullUpdatedAt,
        coverUpdatedAt: null,
      }),
      createSampleVolumeRecord({
        id: "vol-diff-ts",
        coverStatus: "ready",
        coverBlob: blobUpdated,
        coverUpdatedAt: 2_000,
      }),
      createSampleVolumeRecord({
        id: "vol-diff-size",
        coverStatus: "ready",
        coverBlob: blobOtherSize,
        coverUpdatedAt: 1_000,
      }),
      createSampleVolumeRecord({
        id: "vol-diff-type",
        coverStatus: "ready",
        coverBlob: blobOtherType,
        coverUpdatedAt: 1_000,
      }),
    ];
    expect(reuseUnchangedCoverBlobs(prevVolumes, noReuseLoaded)).toBe(
      noReuseLoaded,
    );
    expect(noReuseLoaded[0]!.coverBlob).toBe(blobKeepB);
    expect(noReuseLoaded[1]!.coverBlob).toBe(blobSameRef);
    expect(noReuseLoaded[2]!.coverBlob).toBe(blobLoadedPending);
    expect(noReuseLoaded[3]!.coverBlob).toBe(blobKeepB);
    expect(noReuseLoaded[4]!.coverBlob).toBe(blobKeepB);
    expect(noReuseLoaded[5]!.coverBlob).toBeNull();
    expect(noReuseLoaded[6]!.coverBlob).toBe(blobLoadedNullUpdatedAt);
    expect(noReuseLoaded[7]!.coverBlob).toBe(blobUpdated);
    expect(noReuseLoaded[8]!.coverBlob).toBe(blobOtherSize);
    expect(noReuseLoaded[9]!.coverBlob).toBe(blobOtherType);

    // 3. 未変更 ready カバーを含む場合は previous.coverBlob の参照だけを維持し、新メタデータは loaded 側を採用する
    const loadedWithUnchanged = [
      createSampleVolumeRecord({
        id: "vol-keep",
        volumeLabel: "第1巻改",
        coverStatus: "ready",
        coverBlob: blobKeepB,
        coverUpdatedAt: 1_000,
      }),
      ...noReuseLoaded,
    ];
    const stabilized = reuseUnchangedCoverBlobs(
      prevVolumes,
      loadedWithUnchanged,
    );
    expect(stabilized).not.toBe(loadedWithUnchanged);
    expect(stabilized[0]!.volumeLabel).toBe("第1巻改");
    expect(stabilized[0]!.coverBlob).toBe(blobKeepA);
    expect(stabilized[0]!.coverBlob).not.toBe(blobKeepB);
    expect(stabilized[1]).toBe(noReuseLoaded[0]);
  });

  it("BookshelfPageの連続リロードで未変更readyカバーのBlob参照を維持しCoverThumbnailのblob URL再発行・revokeObjectURLを防ぎ、更新時は差し替えること (AC-BS-38)", async () => {
    const rootNormal: DriveSyncRootRecord = {
      folderId: "root-1",
      folderName: "Comics",
      displayName: "マンガ館",
      iconPreset: "manga",
      themePreset: "amber",
      enabled: 1,
      metadataFetchEnabled: 1,
      isSecret: 0,
      addedAt: 1,
      updatedAt: 1,
      deletedAt: null,
    };
    const seriesA = createSampleSeriesRecord({
      id: "series-a",
      title: "テスト作品A",
      lastReadAt: 5_000,
    });
    const initialBlob = new Blob(["same-cover-bytes"], { type: "image/webp" });
    const clonedBlob = new Blob(["same-cover-bytes"], { type: "image/webp" });
    const updatedBlob = new Blob(["updated-cover-bytes"], {
      type: "image/webp",
    });

    let currentVol = createSampleVolumeRecord({
      id: "vol-1",
      seriesId: "series-a",
      rootFolderId: "root-1",
      coverStatus: "ready",
      coverBlob: initialBlob,
      coverUpdatedAt: 1_000,
    });
    const bm1: BookmarkRecord = {
      id: "bm-1",
      volumeId: "vol-1",
      pageIndex: 0,
      note: "1頁目",
      createdAt: 100,
      updatedAt: 100,
      deletedAt: null,
    };

    const listVisibleMock = vi.fn(async () => [{ ...currentVol }]);

    let urlSeq = 0;
    const originalCreateDescriptor = Object.getOwnPropertyDescriptor(
      URL,
      "createObjectURL",
    );
    const originalRevokeDescriptor = Object.getOwnPropertyDescriptor(
      URL,
      "revokeObjectURL",
    );
    const createObjectUrlSpy = vi.fn(() => `blob:test-cover-${++urlSeq}`);
    const revokeObjectUrlSpy = vi.fn();
    Object.defineProperty(URL, "createObjectURL", {
      configurable: true,
      writable: true,
      value: createObjectUrlSpy,
    });
    Object.defineProperty(URL, "revokeObjectURL", {
      configurable: true,
      writable: true,
      value: revokeObjectUrlSpy,
    });

    try {
      const { unmount } = await renderAndFlush(
        <TestServiceProvider
          driveSyncRootsRepo={createMockDriveSyncRootsRepo({
            listActive: vi.fn(async () => [rootNormal]),
          })}
          seriesRepo={createMockSeriesRepo({
            listActive: vi.fn(async () => [seriesA]),
          })}
          volumesRepo={createMockVolumesRepo({
            listVisibleByEnabledRoots: listVisibleMock,
          })}
          readingProgressRepo={createMockReadingProgressRepo({
            listByVolumeIds: vi.fn(
              async () =>
                new Map([
                  [
                    "vol-1",
                    {
                      targetKey: "vol:vol-1",
                      volumeId: "vol-1",
                      currentPageIndex: 2,
                      totalPageCount: 10,
                      readStatus: "reading" as const,
                      spreadPageOffset: 0 as const,
                      lastReadAt: 5_000,
                      updatedAt: 5_000,
                    },
                  ],
                ]),
            ),
          })}
          bookmarksRepo={createMockBookmarksRepo({
            listActive: vi.fn(async () => [bm1]),
          })}
        >
          <RouterProvider initialPath="/">
            <BookshelfPage
              initialDriveSetupState={{ kind: "ready" }}
              initialRecentHistory={[]}
            />
          </RouterProvider>
        </TestServiceProvider>,
      );

      const firstBookmarkBlob =
        getLatestBookmarkShelfProps().items[0]!.volume.coverBlob;
      const firstResumeBlob =
        getLatestQuickResumeBarProps().item!.volume.coverBlob;
      const firstGateBlob =
        getLatestWingGateListProps().items[0]!.previewVolumes[0]!.coverBlob;
      expect(firstBookmarkBlob).toBe(initialBlob);
      expect(firstResumeBlob).toBe(initialBlob);
      expect(firstGateBlob).toBe(initialBlob);

      // CoverThumbnail を初回描画（blob:test-cover-1 発行）
      const renderedThumb = render(
        <CoverThumbnail
          coverBlob={firstBookmarkBlob}
          coverStatus="ready"
          title="テスト作品A"
        />,
      );
      expect(createObjectUrlSpy).toHaveBeenCalledTimes(1);
      expect(revokeObjectUrlSpy).toHaveBeenCalledTimes(0);

      // IndexedDB からのクローン再読込相当（別 Blob インスタンスだが内容未変更）でシークレット切替＋同期リロード
      currentVol = { ...currentVol, coverBlob: clonedBlob };
      await act(async () => {
        useSecretModeStore.getState().setSecretVisible(true);
        await flushMicrotasks();
      });
      await act(async () => {
        useSecretModeStore.getState().hideSecretMode();
        await flushMicrotasks();
      });

      const reloadedBookmarkBlob =
        getLatestBookmarkShelfProps().items[0]!.volume.coverBlob;
      const reloadedResumeBlob =
        getLatestQuickResumeBarProps().item!.volume.coverBlob;
      const reloadedGateBlob =
        getLatestWingGateListProps().items[0]!.previewVolumes[0]!.coverBlob;
      expect(reloadedBookmarkBlob).toBe(initialBlob);
      expect(reloadedResumeBlob).toBe(initialBlob);
      expect(reloadedGateBlob).toBe(initialBlob);

      renderedThumb.rerender(
        <CoverThumbnail
          coverBlob={reloadedBookmarkBlob}
          coverStatus="ready"
          title="テスト作品A"
        />,
      );
      expect(createObjectUrlSpy).toHaveBeenCalledTimes(1);
      expect(revokeObjectUrlSpy).toHaveBeenCalledTimes(0);

      // coverUpdatedAt が更新された場合は新しい Blob を採用し、旧 blob URL を破棄して再発行する
      currentVol = {
        ...currentVol,
        coverBlob: updatedBlob,
        coverUpdatedAt: 2_000,
      };
      await act(async () => {
        useDriveSyncStateStore.setState((state) => ({
          completedSyncCount: state.completedSyncCount + 1,
        }));
        await flushMicrotasks();
      });

      const updatedBookmarkBlob =
        getLatestBookmarkShelfProps().items[0]!.volume.coverBlob;
      const updatedResumeBlob =
        getLatestQuickResumeBarProps().item!.volume.coverBlob;
      expect(updatedBookmarkBlob).toBe(updatedBlob);
      expect(updatedResumeBlob).toBe(updatedBlob);

      renderedThumb.rerender(
        <CoverThumbnail
          coverBlob={updatedBookmarkBlob}
          coverStatus="ready"
          title="テスト作品A"
        />,
      );
      expect(revokeObjectUrlSpy).toHaveBeenCalledTimes(1);
      expect(revokeObjectUrlSpy).toHaveBeenCalledWith("blob:test-cover-1");
      expect(createObjectUrlSpy).toHaveBeenCalledTimes(2);

      renderedThumb.unmount();
      unmount();
    } finally {
      if (originalCreateDescriptor) {
        Object.defineProperty(URL, "createObjectURL", originalCreateDescriptor);
      }
      if (originalRevokeDescriptor) {
        Object.defineProperty(URL, "revokeObjectURL", originalRevokeDescriptor);
      }
    }
  });

  it("L0しおり折りたたみ状態で先頭しおりを削除した際、6件目から繰り上がる未抽出表紙がpendingVolumeIdsとscanKey変化によりDOM再走査へ載ること (R1-04, AC-BS-41)", async () => {
    const root1: DriveSyncRootRecord = {
      folderId: "root-1",
      folderName: "Comics",
      displayName: "マンガ館",
      iconPreset: "manga",
      themePreset: "amber",
      enabled: 1,
      metadataFetchEnabled: 1,
      isSecret: 0,
      addedAt: 1,
      updatedAt: 1,
      deletedAt: null,
    };
    const seriesA = createSampleSeriesRecord({
      id: "series-a",
      title: "作品A",
      representativeVolumeId: "vol-a1",
      lastReadAt: 9_000,
    });
    const seriesB = createSampleSeriesRecord({
      id: "series-b",
      title: "作品B",
      representativeVolumeId: "vol-b1",
      lastReadAt: 5_000,
    });
    const volA1 = createSampleVolumeRecord({
      id: "vol-a1",
      seriesId: "series-a",
      volumeNumber: 1,
      volumeLabel: "第1巻",
      rootFolderId: "root-1",
      coverStatus: "ready",
    });
    const volA2 = createSampleVolumeRecord({
      id: "vol-a2",
      seriesId: "series-a",
      volumeNumber: 2,
      volumeLabel: "第2巻",
      rootFolderId: "root-1",
      coverStatus: "pending",
    });
    const volB1 = createSampleVolumeRecord({
      id: "vol-b1",
      seriesId: "series-b",
      volumeNumber: 1,
      volumeLabel: "第1巻",
      rootFolderId: "root-1",
      coverStatus: "pending",
    });

    const topReadyBookmarks: BookmarkRecord[] = Array.from(
      { length: 5 },
      (_, index) => ({
        id: `bm-${6 - index}`,
        volumeId: "vol-a1",
        pageIndex: index + 1,
        note: "",
        createdAt: 200 - index,
        updatedAt: 200 - index,
        deletedAt: null,
      }),
    );

    const readingProgressRepo = createMockReadingProgressRepo({
      listByVolumeIds: vi.fn(
        async () =>
          new Map([
            [
              "vol-a1",
              {
                targetKey: "vol:vol-a1",
                volumeId: "vol-a1",
                currentPageIndex: 5,
                totalPageCount: 20,
                readStatus: "reading" as const,
                spreadPageOffset: 0 as const,
                lastReadAt: 9_000,
                updatedAt: 9_000,
              },
            ],
          ]),
      ),
    });

    // 1. 6件目が非代表の独立 pending 巻 (vol-a2) の場合:
    //    初期折りたたみ状態では pendingVolumeIds に含まれず、先頭削除で 5 枠目に繰り上がると含まれること
    const uniqueSixthBookmark: BookmarkRecord = {
      id: "bm-1",
      volumeId: "vol-a2",
      pageIndex: 3,
      note: "",
      createdAt: 100,
      updatedAt: 100,
      deletedAt: null,
    };

    const { unmount: unmountUnique } = await renderAndFlush(
      <TestServiceProvider
        driveSyncRootsRepo={createMockDriveSyncRootsRepo({
          listActive: vi.fn(async () => [root1]),
        })}
        seriesRepo={createMockSeriesRepo({
          listActive: vi.fn(async () => [seriesA]),
        })}
        volumesRepo={createMockVolumesRepo({
          listVisibleByEnabledRoots: vi.fn(async () => [volA1, volA2]),
        })}
        readingProgressRepo={readingProgressRepo}
        bookmarksRepo={createMockBookmarksRepo({
          listActive: vi.fn(async () => [
            ...topReadyBookmarks,
            uniqueSixthBookmark,
          ]),
          softDeleteBookmark: vi.fn(async () => true),
        })}
      >
        <RouterProvider initialPath="/">
          <BookshelfPage
            initialDriveSetupState={{ kind: "ready" }}
            initialRecentHistory={[]}
          />
        </RouterProvider>
      </TestServiceProvider>,
    );

    expect(viewportObserverSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({
        pendingVolumeIds: [],
        scanKey: "entrance:bm-6,bm-5,bm-4,bm-3,bm-2",
      }),
    );

    await act(async () => {
      await getLatestBookmarkShelfProps().onDeleteBookmark("bm-6");
    });

    expect(
      getLatestBookmarkShelfProps().items.map((item) => item.bookmark.id),
    ).toEqual(["bm-5", "bm-4", "bm-3", "bm-2", "bm-1"]);
    expect(viewportObserverSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({
        pendingVolumeIds: ["vol-a2"],
        scanKey: "entrance:bm-5,bm-4,bm-3,bm-2,bm-1",
      }),
    );
    unmountUnique();

    // 2. 6件目が館ゲートプレビュー等と重複する pending 巻 (vol-b1) で pendingVolumeIds が不変でも、
    //    先頭削除による繰り上がりで scanKey が変化し DOM 再走査が発火すること
    const sharedSixthBookmark: BookmarkRecord = {
      id: "bm-1",
      volumeId: "vol-b1",
      pageIndex: 2,
      note: "",
      createdAt: 100,
      updatedAt: 100,
      deletedAt: null,
    };

    class MockIntersectionObserver implements IntersectionObserver {
      readonly root: Element | Document | null = null;
      readonly rootMargin = "200px 0px";
      readonly thresholds: ReadonlyArray<number> = [];
      observe = vi.fn();
      unobserve = vi.fn();
      disconnect = vi.fn();
      takeRecords(): IntersectionObserverEntry[] {
        return [];
      }
    }

    vi.stubGlobal("IntersectionObserver", MockIntersectionObserver);
    const querySelectorAllSpy = vi.spyOn(
      HTMLElement.prototype,
      "querySelectorAll",
    );

    try {
      const { unmount: unmountShared } = await renderAndFlush(
        <TestServiceProvider
          driveSyncRootsRepo={createMockDriveSyncRootsRepo({
            listActive: vi.fn(async () => [root1]),
          })}
          seriesRepo={createMockSeriesRepo({
            listActive: vi.fn(async () => [seriesA, seriesB]),
          })}
          volumesRepo={createMockVolumesRepo({
            listVisibleByEnabledRoots: vi.fn(async () => [volA1, volB1]),
          })}
          readingProgressRepo={readingProgressRepo}
          bookmarksRepo={createMockBookmarksRepo({
            listActive: vi.fn(async () => [
              ...topReadyBookmarks,
              sharedSixthBookmark,
            ]),
            softDeleteBookmark: vi.fn(async () => true),
          })}
        >
          <RouterProvider initialPath="/">
            <BookshelfPage
              initialDriveSetupState={{ kind: "ready" }}
              initialRecentHistory={[]}
            />
          </RouterProvider>
        </TestServiceProvider>,
      );

      expect(viewportObserverSpy).toHaveBeenLastCalledWith(
        expect.objectContaining({
          pendingVolumeIds: ["vol-b1"],
          scanKey: "entrance:bm-6,bm-5,bm-4,bm-3,bm-2",
        }),
      );

      querySelectorAllSpy.mockClear();

      await act(async () => {
        await getLatestBookmarkShelfProps().onDeleteBookmark("bm-6");
      });

      expect(viewportObserverSpy).toHaveBeenLastCalledWith(
        expect.objectContaining({
          pendingVolumeIds: ["vol-b1"],
          scanKey: "entrance:bm-5,bm-4,bm-3,bm-2,bm-1",
        }),
      );
      expect(querySelectorAllSpy).toHaveBeenCalledWith(
        "[data-cover-volume-id]",
      );

      unmountShared();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("L0しおり削除実行中（deletingBookmarkId !== null）は別画面遷移・検索・ローカルZIP起動をすべて抑止し、完了後に復帰すること (R1-05, AC-BS-41)", async () => {
    const root1: DriveSyncRootRecord = {
      folderId: "root-1",
      folderName: "Comics",
      displayName: "マンガ館",
      iconPreset: "manga",
      themePreset: "amber",
      enabled: 1,
      metadataFetchEnabled: 1,
      isSecret: 0,
      addedAt: 1,
      updatedAt: 1,
      deletedAt: null,
    };
    const seriesA = createSampleSeriesRecord({
      id: "series-a",
      title: "作品A",
      lastReadAt: 5_000,
    });
    const volA = createSampleVolumeRecord({
      id: "vol-a1",
      seriesId: "series-a",
      rootFolderId: "root-1",
      coverStatus: "ready",
    });
    const bm1: BookmarkRecord = {
      id: "bm-1",
      volumeId: "vol-a1",
      pageIndex: 4,
      note: "",
      createdAt: 100,
      updatedAt: 200,
      deletedAt: null,
    };

    const deleteDeferred = createDeferred<boolean>();
    const scheduler = createMockCoverExtractionScheduler();
    const metadataController = new MetadataRequestController({
      httpClient: new MockMetadataHttpClient(),
    });
    const metadataPauseSpy = vi.spyOn(metadataController, "pause");
    const enrichmentScheduler = createMockMetadataEnrichmentScheduler();

    const { unmount } = await renderAndFlush(
      <TestServiceProvider
        driveSyncRootsRepo={createMockDriveSyncRootsRepo({
          listActive: vi.fn(async () => [root1]),
        })}
        seriesRepo={createMockSeriesRepo({
          listActive: vi.fn(async () => [seriesA]),
        })}
        volumesRepo={createMockVolumesRepo({
          listVisibleByEnabledRoots: vi.fn(async () => [volA]),
        })}
        readingProgressRepo={createMockReadingProgressRepo({
          listByVolumeIds: vi.fn(
            async () =>
              new Map([
                [
                  "vol-a1",
                  {
                    targetKey: "vol:vol-a1",
                    volumeId: "vol-a1",
                    currentPageIndex: 5,
                    totalPageCount: 20,
                    readStatus: "reading" as const,
                    spreadPageOffset: 0 as const,
                    lastReadAt: 5_000,
                    updatedAt: 5_000,
                  },
                ],
              ]),
          ),
        })}
        bookmarksRepo={createMockBookmarksRepo({
          listActive: vi.fn(async () => [bm1]),
          softDeleteBookmark: vi.fn(() => deleteDeferred.promise),
        })}
        coverExtractionScheduler={scheduler}
        metadataRequestController={metadataController}
        metadataEnrichmentScheduler={enrichmentScheduler}
      >
        <RouterProvider initialPath="/">
          <BookshelfPage
            initialDriveSetupState={{ kind: "unauthenticated" }}
            initialRecentHistory={[]}
          />
        </RouterProvider>
      </TestServiceProvider>,
    );

    const fileInput = screen.getByTestId(
      "local-zip-file-input",
    ) as HTMLInputElement;
    const fileInputClickSpy = vi
      .spyOn(fileInput, "click")
      .mockImplementation(() => {});
    vi.mocked(scheduler.pause).mockClear();
    metadataPauseSpy.mockClear();
    vi.mocked(enrichmentScheduler.pause).mockClear();

    let deletePromise!: Promise<void> | void;
    act(() => {
      deletePromise = getLatestBookmarkShelfProps().onDeleteBookmark("bm-1");
    });
    expect(getLatestBookmarkShelfProps().deletingBookmarkId).toBe("bm-1");

    const mainEl = screen
      .getByTestId("bookshelf-main-content")
      .querySelector("main")!;
    const validZip = new File(["zip-bytes"], "sample.zip", {
      type: "application/zip",
    });

    // 削除中は handleQuickRead, handleEnterWing, handleOpenSettings, handleOpenSearch, handleOpenLocalZip, handleSelectedFile がすべて抑止される
    act(() => {
      getLatestQuickResumeBarProps().onQuickRead("series-a", "vol-a1");
      getLatestWingGateListProps().onSelectWing("root-1");
      getLatestHeaderProps().onOpenSettings?.();
      getLatestDriveBannerProps().onOpenSettings();
      getLatestHeaderProps().onOpenSearch?.();
      getLatestLocalArchiveCardProps().onOpenLocalZip();
      fireEvent.drop(mainEl, {
        dataTransfer: { files: [validZip] },
      });
    });

    expect(window.location.pathname).toBe("/");
    expect(useBookshelfUiStateStore.getState().viewMode).toEqual({
      kind: "entrance",
    });
    expect(getLatestSearchModalProps().isOpen).toBe(false);
    expect(fileInputClickSpy).not.toHaveBeenCalled();
    expect(useLocalReaderSessionStore.getState().session).toBeNull();
    expect(scheduler.pause).not.toHaveBeenCalledWith("reader");
    expect(metadataPauseSpy).not.toHaveBeenCalledWith("reader");
    expect(enrichmentScheduler.pause).not.toHaveBeenCalledWith("reader");

    await act(async () => {
      deleteDeferred.resolve(true);
      await deletePromise;
    });
    expect(getLatestBookmarkShelfProps().deletingBookmarkId).toBeNull();

    // 削除完了後は通常通り遷移・起動できること
    act(() => {
      getLatestLocalArchiveCardProps().onOpenLocalZip();
    });
    expect(fileInputClickSpy).toHaveBeenCalledTimes(1);

    act(() => {
      getLatestHeaderProps().onOpenSettings?.();
    });
    expect(window.location.pathname).toBe("/settings");
    unmount();
    window.history.replaceState(null, "", "/");

    // initialSnapshot で deletingBookmarkId 注入時の handleOpenSeriesDetail も抑止されること
    const seriesItem: bookshelfViewModelModule.BookshelfSeriesCardItem = {
      seriesId: "series-a",
      title: "作品A",
      titleReading: "さくひんa",
      authors: [],
      publisher: "",
      label: "",
      tags: [],
      rootFolderIds: ["root-1"],
      volumeCount: 1,
      completedCount: 0,
      readStatus: "reading",
      lastReadAt: 5_000,
      latestVolumeAddedAt: 1_000,
      seriesAddedAt: 1_000,
      representativeVolume: volA,
      quickLaunchVolume: volA,
      quickLaunchVolumeId: volA.id,
      quickLaunchKind: "continue",
      quickLaunchProgressPercent: 25,
      quickLaunchLabel: "続きを読む (第1巻)",
      volumeCountByRootFolderId: { "root-1": 1 },
    };
    const { unmount: unmountDetailGuard } = await renderAndFlush(
      <TestServiceProvider>
        <RouterProvider initialPath="/">
          <BookshelfPage
            initialSnapshot={{
              driveSetupState: { kind: "ready" },
              initialViewMode: {
                kind: "all-filtered",
                returnToEntranceOnClear: false,
              },
              seriesItems: [seriesItem],
              deletingBookmarkId: "bm-1",
              activeRoots: [
                {
                  folderId: "root-1",
                  folderName: "Comics",
                  displayName: "マンガ館",
                  resolvedName: "マンガ館",
                  iconPreset: "manga",
                  themePreset: "amber",
                },
              ],
            }}
          />
        </RouterProvider>
      </TestServiceProvider>,
    );

    act(() => {
      getLatestSeriesGridProps().onOpenDetail("series-a");
    });
    expect(window.location.pathname).toBe("/");
    unmountDetailGuard();
  });

  it("ストレージ障害ストーリー（db-error・migration-error）で最上部にエラーバナーとLibraryLocalArchiveCardのみ表示し、DriveSetupBanner・空状態を抑止してTR-03設定遷移できること (AC-BS-42)", async () => {
    // 1. StorageDatabaseError ストーリー
    driveBannerSpy.mockClear();
    driveEmptySpy.mockClear();
    emptyStateSpy.mockClear();
    recentHistorySpy.mockClear();
    localArchiveCardSpy.mockClear();

    const { unmount: unmountDbStory } = await renderAndFlush(
      <StorageDatabaseError />,
    );
    const dbBanner = screen.getByTestId("bookshelf-storage-error");
    expect(dbBanner).toHaveAttribute("role", "alert");
    expect(dbBanner).toHaveTextContent("読み込みエラー");
    expect(dbBanner).toHaveTextContent("自動削除されていません");
    expect(
      screen.getByTestId("bookshelf-storage-error-code"),
    ).toHaveTextContent("OpenFailedError");
    expect(driveBannerSpy).not.toHaveBeenCalled();
    expect(driveEmptySpy).not.toHaveBeenCalled();
    expect(emptyStateSpy).not.toHaveBeenCalled();
    expect(recentHistorySpy).not.toHaveBeenCalled();
    expect(localArchiveCardSpy).toHaveBeenCalled();

    // 設定遷移ボタン（TR-03）でスクロール位置を保存し /settings へ遷移すること
    Object.defineProperty(window, "scrollY", {
      configurable: true,
      value: 240,
    });
    fireEvent.click(
      screen.getByTestId("bookshelf-storage-error-settings-button"),
    );
    expect(useBookshelfUiStateStore.getState().scrollY).toBe(240);
    expect(window.location.pathname).toBe("/settings");
    unmountDbStory();

    // 2. StorageMigrationError ストーリー
    window.history.replaceState(null, "", "/");
    driveBannerSpy.mockClear();
    driveEmptySpy.mockClear();
    emptyStateSpy.mockClear();
    localArchiveCardSpy.mockClear();

    const { unmount: unmountMigStory } = await renderAndFlush(
      <StorageMigrationError />,
    );
    const migBanner = screen.getByTestId("bookshelf-storage-error");
    expect(migBanner).toHaveAttribute("role", "alert");
    expect(migBanner).toHaveTextContent("移行エラー");
    expect(migBanner).toHaveTextContent("自動削除されていません");
    expect(
      screen.getByTestId("bookshelf-storage-error-code"),
    ).toHaveTextContent("VersionError");
    expect(driveBannerSpy).not.toHaveBeenCalled();
    expect(driveEmptySpy).not.toHaveBeenCalled();
    expect(emptyStateSpy).not.toHaveBeenCalled();
    expect(localArchiveCardSpy).toHaveBeenCalled();
    unmountMigStory();
  });

  it("storageHealthStoreのdb-error/migration-error/empty-while-linkedとloadShelfData例外・再読込復帰・既存蔵書保持がAC-BS-42通りに動作すること (AC-BS-42)", async () => {
    // 1. storageHealthStore が empty-while-linked のとき SCR-01 にエラーバナーを出さない（#301 で接続）
    useStorageHealthStore.setState({
      phase: "ready",
      healthKind: "empty-while-linked",
      errorCode: null,
    });
    const { unmount: unmountEmptyLinked } = await renderAndFlush(
      <TestServiceProvider>
        <RouterProvider initialPath="/">
          <BookshelfPage
            initialDriveSetupState={{
              kind: "no-roots",
              email: "reader@example.com",
            }}
            initialRecentHistory={[]}
          />
        </RouterProvider>
      </TestServiceProvider>,
    );
    expect(screen.queryByTestId("bookshelf-storage-error")).toBeNull();
    expect(driveBannerSpy).toHaveBeenCalled();
    expect(emptyStateSpy).toHaveBeenCalled();
    unmountEmptyLinked();

    // 2. storageHealthStore が db-error（errorCode=null）かつ既存蔵書ありのとき、最上部にバナーを出しつつ既存本棚を維持する
    resetStorageHealthState();
    const volA = createSampleVolumeRecord({
      id: "vol-err-1",
      seriesId: "series-err-1",
    });
    const seriesA = createSampleSeriesRecord({
      id: "series-err-1",
      title: "既存蔵書A",
    });
    const rootA: DriveSyncRootRecord = {
      folderId: "root-1",
      folderName: "Comics",
      displayName: null,
      iconPreset: "manga",
      themePreset: "amber",
      enabled: 1,
      metadataFetchEnabled: 1,
      isSecret: 0,
      addedAt: 1_000,
      updatedAt: 1_000,
      deletedAt: null,
    };
    useStorageHealthStore.setState({
      phase: "error",
      healthKind: "db-error",
      errorCode: null,
    });
    driveBannerSpy.mockClear();
    wingGateListSpy.mockClear();
    const { unmount: unmountWithSeries } = await renderAndFlush(
      <TestServiceProvider
        driveSyncRootsRepo={createMockDriveSyncRootsRepo({
          listActive: vi.fn(async () => [rootA]),
        })}
        seriesRepo={createMockSeriesRepo({
          listActive: vi.fn(async () => [seriesA]),
        })}
        volumesRepo={createMockVolumesRepo({
          listVisibleByEnabledRoots: vi.fn(async () => [volA]),
        })}
      >
        <RouterProvider initialPath="/">
          <BookshelfPage
            initialDriveSetupState={{ kind: "ready" }}
            initialRecentHistory={[]}
          />
        </RouterProvider>
      </TestServiceProvider>,
    );
    expect(screen.getByTestId("bookshelf-storage-error")).toBeInTheDocument();
    expect(screen.queryByTestId("bookshelf-storage-error-code")).toBeNull();
    expect(driveBannerSpy).not.toHaveBeenCalled();
    expect(wingGateListSpy).toHaveBeenCalled();
    unmountWithSeries();

    // 3. loadShelfData() で VersionError 例外捕捉 -> migration-error バナー表示・空状態＆DriveSetupBanner抑止 -> 再読込成功で自動クリア
    resetStorageHealthState();
    diagnosticLogger.clear();
    const versionErr = new Error("schema mismatch secret-detail");
    versionErr.name = "VersionError";
    const listActiveMock = vi
      .fn<DriveSyncRootsRepository["listActive"]>()
      .mockRejectedValueOnce(versionErr)
      .mockResolvedValueOnce([]);

    driveBannerSpy.mockImplementation(
      () => (<div data-testid="mock-drive-setup-banner" />) as ReactElement,
    );
    driveEmptySpy.mockClear();
    emptyStateSpy.mockClear();
    localArchiveCardSpy.mockClear();

    const { unmount: unmountRecover } = await renderAndFlush(
      <TestServiceProvider
        driveSyncRootsRepo={createMockDriveSyncRootsRepo({
          listActive: listActiveMock,
        })}
      >
        <RouterProvider initialPath="/">
          <BookshelfPage
            initialDriveSetupState={{ kind: "ready" }}
            initialRecentHistory={[]}
          />
        </RouterProvider>
      </TestServiceProvider>,
    );
    const loadErrorBanner = screen.getByTestId("bookshelf-storage-error");
    expect(loadErrorBanner).toHaveTextContent("移行エラー");
    expect(
      screen.getByTestId("bookshelf-storage-error-code"),
    ).toHaveTextContent("VersionError");
    expect(screen.queryByTestId("mock-drive-setup-banner")).toBeNull();
    expect(driveEmptySpy).not.toHaveBeenCalled();
    expect(emptyStateSpy).not.toHaveBeenCalled();
    expect(localArchiveCardSpy).toHaveBeenCalled();
    expect(diagnosticLogger.getEntries()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          level: "error",
          scope: "storage",
        }),
      ]),
    );
    expect(diagnosticLogger.formatReport()).not.toContain("secret-detail");

    // 同期完了契機の再読込が成功すると shelfLoadError がクリアされ通常分岐へ復帰すること
    await act(async () => {
      useDriveSyncStateStore.setState((prev) => ({
        ...prev,
        completedSyncCount: prev.completedSyncCount + 1,
      }));
      await flushMicrotasks();
    });
    expect(screen.queryByTestId("bookshelf-storage-error")).toBeNull();
    expect(screen.getByTestId("mock-drive-setup-banner")).toBeInTheDocument();
    expect(driveEmptySpy).toHaveBeenCalled();
    unmountRecover();
  });

  it("loadShelfData()のlistVisibleByEnabledRoots完了後・listByVolumeIds解決前に発火したsubscribeVolumeUpdatedの表紙更新が破棄されずマージ反映され、未更新巻はそのまま維持されること (AC-BS-12, SCN-06)", async () => {
    const root1: DriveSyncRootRecord = {
      folderId: "root-race",
      folderName: "RaceComics",
      displayName: null,
      iconPreset: "manga",
      themePreset: "amber",
      enabled: 1,
      metadataFetchEnabled: 1,
      isSecret: 0,
      addedAt: 1,
      updatedAt: 1,
      deletedAt: null,
    };
    const series1 = createSampleSeriesRecord({
      id: "series-race-1",
      title: "レース作品A",
      addedAt: 200,
    });
    const series2 = createSampleSeriesRecord({
      id: "series-race-2",
      title: "レース作品B",
      addedAt: 100,
    });
    const vol1 = createSampleVolumeRecord({
      id: "vol-race-1",
      seriesId: "series-race-1",
      rootFolderId: "root-race",
      coverStatus: "pending",
      coverBlob: null,
      coverUpdatedAt: null,
    });
    const vol2 = createSampleVolumeRecord({
      id: "vol-race-2",
      seriesId: "series-race-2",
      rootFolderId: "root-race",
      coverStatus: "pending",
      coverBlob: null,
      coverUpdatedAt: null,
    });

    const progressDeferred =
      createDeferred<ReadonlyMap<string, ReadingProgressRecord>>();
    let markProgressStarted!: () => void;
    const progressStarted = new Promise<void>((resolve) => {
      markProgressStarted = resolve;
    });
    const scheduler = createMockCoverExtractionScheduler();

    useBookshelfUiStateStore.setState({
      viewMode: { kind: "all-filtered", returnToEntranceOnClear: false },
    });

    const { unmount } = render(
      <TestServiceProvider
        driveSyncRootsRepo={createMockDriveSyncRootsRepo({
          listActive: vi.fn(async () => [root1]),
        })}
        seriesRepo={createMockSeriesRepo({
          listActive: vi.fn(async () => [series1, series2]),
        })}
        volumesRepo={createMockVolumesRepo({
          listVisibleByEnabledRoots: vi.fn(async () => [vol1, vol2]),
        })}
        readingProgressRepo={createMockReadingProgressRepo({
          listByVolumeIds: vi.fn(() => {
            markProgressStarted();
            return progressDeferred.promise;
          }),
        })}
        coverExtractionScheduler={scheduler}
      >
        <RouterProvider initialPath="/">
          <BookshelfPage
            initialDriveSetupState={{ kind: "ready" }}
            initialRecentHistory={[]}
          />
        </RouterProvider>
      </TestServiceProvider>,
    );

    await progressStarted;

    // listVisibleByEnabledRoots 完了後・listByVolumeIds 解決前に vol-race-1 の抽出完了イベントが到着
    const extractedBlob = new Blob(["extracted-webp"], { type: "image/webp" });
    act(() => {
      scheduler.emitVolumeUpdated({
        volumeId: "vol-race-1",
        seriesId: "series-race-1",
        coverStatus: "ready",
        coverBlob: extractedBlob,
        coverUpdatedAt: 12_345,
      });
    });

    await act(async () => {
      progressDeferred.resolve(new Map());
      await flushMicrotasks();
      await flushMicrotasks();
    });

    const gridItems = getLatestSeriesGridProps().items;
    const item1 = gridItems.find((item) => item.seriesId === "series-race-1");
    const item2 = gridItems.find((item) => item.seriesId === "series-race-2");
    expect(item1?.representativeVolume.coverStatus).toBe("ready");
    expect(item1?.representativeVolume.coverBlob).toBe(extractedBlob);
    expect(item1?.representativeVolume.coverUpdatedAt).toBe(12_345);
    expect(item2?.representativeVolume.coverStatus).toBe("pending");
    expect(item2?.representativeVolume.coverBlob).toBeNull();
    expect(viewportObserverSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({
        pendingVolumeIds: ["vol-race-2"],
      }),
    );

    unmount();
  });

  it("しおり削除およびコレクション編集6操作の成功時にcloudBackupScheduler.notifyDataChanged()を通知すること (AC-BK-08)", async () => {
    const notifyDataChanged = vi.fn();
    const cloudBackupScheduler: CloudBackupScheduler = {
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
    };
    const root1: DriveSyncRootRecord = {
      folderId: "root-1",
      folderName: "館1",
      displayName: null,
      iconPreset: "manga",
      themePreset: "amber",
      enabled: 1,
      metadataFetchEnabled: 1,
      isSecret: 0,
      addedAt: 1,
      updatedAt: 1,
      deletedAt: null,
    };
    const series1 = createSampleSeriesRecord({
      id: "series-1",
      title: "作品A",
    });
    const vol1 = createSampleVolumeRecord({
      id: "vol-1",
      seriesId: "series-1",
      rootFolderId: "root-1",
    });
    const manualCol = {
      id: "col-manual",
      name: "手動棚",
      kind: "manual" as const,
      smartFilterJson: null,
      sortOrder: 0,
      createdAt: 1,
      updatedAt: 1,
      deletedAt: null,
    };
    const smartCol = {
      id: "col-smart",
      name: "スマート棚",
      kind: "smart" as const,
      smartFilterJson: JSON.stringify({
        version: 1,
        criteria: {
          query: "作品",
          rootFolderId: null,
          readStatus: "all",
          tags: [],
        },
      }),
      sortOrder: 1,
      createdAt: 1,
      updatedAt: 1,
      deletedAt: null,
    };
    const { unmount } = render(
      <TestServiceProvider
        driveSyncRootsRepo={createMockDriveSyncRootsRepo({
          listActive: vi.fn(async () => [root1]),
        })}
        seriesRepo={createMockSeriesRepo({
          listActive: vi.fn(async () => [series1]),
        })}
        volumesRepo={createMockVolumesRepo({
          listVisibleByEnabledRoots: vi.fn(async () => [vol1]),
        })}
        bookmarksRepo={createMockBookmarksRepo({
          listActive: vi.fn(async () => [
            {
              id: "bm-1",
              volumeId: "vol-1",
              pageIndex: 2,
              note: "メモ",
              createdAt: 1,
              updatedAt: 1,
              deletedAt: null,
            },
          ]),
          softDeleteBookmark: vi.fn(async () => true),
        })}
        collectionsRepo={createMockCollectionsRepo({
          listActiveCollections: vi.fn(async () => [manualCol, smartCol]),
          createManualCollection: vi.fn(async () => manualCol),
          renameCollection: vi.fn(async () => manualCol),
          moveCollectionOrder: vi.fn(async () => true),
          softDeleteCollection: vi.fn(async () => true),
          createSmartCollection: vi.fn(async () => smartCol),
          updateSmartCollectionFilter: vi.fn(async () => smartCol),
        })}
        cloudBackupScheduler={cloudBackupScheduler}
      >
        <RouterProvider initialPath="/">
          <BookshelfPage
            initialDriveSetupState={{ kind: "ready" }}
            initialRecentHistory={[]}
          />
        </RouterProvider>
      </TestServiceProvider>,
    );

    await act(async () => {
      await flushMicrotasks();
    });

    await act(async () => {
      await getLatestBookmarkShelfProps().onDeleteBookmark("bm-1");
    });
    expect(notifyDataChanged).toHaveBeenCalledTimes(1);

    act(() => {
      getLatestWingGateListProps().onSelectWing("root-1");
    });
    act(() => {
      getLatestKineticStageProps().onOpenManageCollections();
    });
    await act(async () => {
      await getLatestCollectionManagerProps().onCreateManual("新棚");
      await getLatestCollectionManagerProps().onRename("col-manual", "改名");
      await getLatestCollectionManagerProps().onMoveOrder("col-manual", "down");
      await getLatestCollectionManagerProps().onDelete("col-manual");
    });
    expect(notifyDataChanged).toHaveBeenCalledTimes(5);

    act(() => {
      getLatestHeaderProps().onOpenSearch?.();
    });
    await act(async () => {
      await getLatestSearchModalProps().onSaveAsSmartCollection?.("新スマート");
    });
    expect(notifyDataChanged).toHaveBeenCalledTimes(6);

    act(() => {
      getLatestKineticStageProps().onOpenManageCollections();
    });
    act(() => {
      getLatestCollectionManagerProps().onEditSmartFilter("col-smart");
    });
    await act(async () => {
      await getLatestSearchModalProps().onUpdateSmartCollection?.();
    });
    expect(notifyDataChanged).toHaveBeenCalledTimes(7);

    unmount();
  });

  it("CloudBackupRecoveryBannerVisibleストーリーでDriveSetupBanner直上へ復旧誘導バナーを配線し、復元導線でTR-03＋ワンショット意図設定・あとで非表示を行うこと (AC-BS-43)", async () => {
    const { unmount } = render(
      <TestServiceProvider>
        <RouterProvider initialPath="/">
          <CloudBackupRecoveryBannerVisible />
        </RouterProvider>
      </TestServiceProvider>,
    );

    expect(recoveryBannerSpy).toHaveBeenCalled();
    expect(driveBannerSpy).toHaveBeenCalled();
    expect(recoveryBannerSpy.mock.invocationCallOrder.at(-1)!).toBeLessThan(
      driveBannerSpy.mock.invocationCallOrder.at(-1)!,
    );
    expect(getLatestRecoveryBannerProps()).toMatchObject({
      backupCount: 2,
      latestBackup: expect.objectContaining({ fileId: "bk-recovery-1" }),
    });

    act(() => {
      getLatestRecoveryBannerProps().onDismiss();
    });
    expect(useCloudBackupStateStore.getState().recoveryDismissed).toBe(true);

    act(() => {
      getLatestRecoveryBannerProps().onOpenRestore();
    });
    expect(useSettingsNavigationIntentStore.getState().pendingSection).toBe(
      "cloud-backup",
    );
    expect(window.location.pathname).toBe("/settings");
    unmount();
  });

  it("連携＆drive.appdata許可済み空DBでのみ1回限りlistBackupsを照会し、蔵書あり・シークレット館のみ非表示・スコープ未許可・DB障害時は照会しないこと (AC-BS-38, AC-BS-43, NFR-03)", async () => {
    const sampleBackup: CloudBackupMetadata = {
      fileId: "bk-probe-1",
      name: "ex-libris-backup-manual-1764073800000-a1b2c3d4.json.gz",
      kind: "manual",
      schemaVersion: 1,
      appVersion: "0.7.0",
      createdAt: Date.UTC(2026, 10, 25, 12, 30, 0),
      byteSize: 4096,
      contentHash: "a".repeat(64),
      counts: {
        roots: 1,
        series: 2,
        volumes: 4,
        progress: 1,
        collections: 0,
        seriesCollections: 0,
        bookmarks: 0,
      },
    };
    const fullAuthSession: GoogleAuthSession = {
      email: "reader@example.com",
      accessToken: "ya29.full",
      expiresAt: Date.now() + 3_600_000,
      hasAppDataScope: true,
    };

    // 1. シークレット館のみ登録・表示 OFF（画面空でも DB 生件数 > 0）-> 照会も表示もゼロ (AC-BS-38)
    const secretOnlyListBackups = vi.fn(async () => [sampleBackup]);
    const secretRoot: DriveSyncRootRecord = {
      folderId: "secret-root-1",
      folderName: "秘密",
      displayName: null,
      iconPreset: "archive",
      themePreset: "violet",
      enabled: 1,
      metadataFetchEnabled: 0,
      isSecret: 1,
      addedAt: 100,
      updatedAt: 100,
      deletedAt: null,
    };
    const { unmount: uSecret } = render(
      <TestServiceProvider
        googleAuthBridge={createMockGoogleAuthBridge({
          getCachedSession: vi.fn(() => fullAuthSession),
        })}
        driveSyncRootsRepo={createMockDriveSyncRootsRepo({
          listActive: vi.fn(async () => [secretRoot]),
          countEnabled: vi.fn(async () => 1),
        })}
        driveAppDataClient={{
          listBackups: secretOnlyListBackups,
          uploadBackup: vi.fn(),
          downloadBackup: vi.fn(async () => new Uint8Array()),
          deleteBackup: vi.fn(async () => undefined),
          listCoverFiles: vi.fn(async () => []),
          uploadCoverFile: vi.fn(),
          downloadCoverFile: vi.fn(async () => new Uint8Array()),
          deleteCoverFile: vi.fn(async () => undefined),
        }}
      >
        <RouterProvider initialPath="/">
          <BookshelfPage />
        </RouterProvider>
      </TestServiceProvider>,
    );
    await act(async () => {
      await flushMicrotasks();
    });
    expect(secretOnlyListBackups).not.toHaveBeenCalled();
    expect(recoveryBannerSpy).not.toHaveBeenCalled();
    uSecret();

    // 2. hasAppDataScope === false -> 照会ゼロ
    const noScopeListBackups = vi.fn(async () => [sampleBackup]);
    const { unmount: uNoScope } = render(
      <TestServiceProvider
        googleAuthBridge={createMockGoogleAuthBridge({
          getCachedSession: vi.fn(() => ({
            ...fullAuthSession,
            hasAppDataScope: false,
          })),
        })}
        driveAppDataClient={{
          listBackups: noScopeListBackups,
          uploadBackup: vi.fn(),
          downloadBackup: vi.fn(async () => new Uint8Array()),
          deleteBackup: vi.fn(async () => undefined),
          listCoverFiles: vi.fn(async () => []),
          uploadCoverFile: vi.fn(),
          downloadCoverFile: vi.fn(async () => new Uint8Array()),
          deleteCoverFile: vi.fn(async () => undefined),
        }}
      >
        <RouterProvider initialPath="/">
          <BookshelfPage />
        </RouterProvider>
      </TestServiceProvider>,
    );
    await act(async () => {
      await flushMicrotasks();
    });
    expect(noScopeListBackups).not.toHaveBeenCalled();
    expect(recoveryBannerSpy).not.toHaveBeenCalled();
    uNoScope();

    // 3. 連携＆drive.appdata 許可済み＆空 DB -> 1 回だけ照会しバナー表示・再マウントでも同一キーは再照会ゼロ
    const emptyListBackups = vi.fn(async () => [sampleBackup]);
    const { unmount: uFirst } = render(
      <TestServiceProvider
        googleAuthBridge={createMockGoogleAuthBridge({
          getCachedSession: vi.fn(() => fullAuthSession),
        })}
        driveAppDataClient={{
          listBackups: emptyListBackups,
          uploadBackup: vi.fn(),
          downloadBackup: vi.fn(async () => new Uint8Array()),
          deleteBackup: vi.fn(async () => undefined),
          listCoverFiles: vi.fn(async () => []),
          uploadCoverFile: vi.fn(),
          downloadCoverFile: vi.fn(async () => new Uint8Array()),
          deleteCoverFile: vi.fn(async () => undefined),
        }}
      >
        <RouterProvider initialPath="/">
          <BookshelfPage />
        </RouterProvider>
      </TestServiceProvider>,
    );
    await act(async () => {
      await flushMicrotasks();
    });
    expect(emptyListBackups).toHaveBeenCalledTimes(1);
    expect(getLatestRecoveryBannerProps()).toMatchObject({
      backupCount: 1,
      latestBackup: sampleBackup,
    });
    uFirst();

    const { unmount: uSecond } = render(
      <TestServiceProvider
        googleAuthBridge={createMockGoogleAuthBridge({
          getCachedSession: vi.fn(() => fullAuthSession),
        })}
        driveAppDataClient={{
          listBackups: emptyListBackups,
          uploadBackup: vi.fn(),
          downloadBackup: vi.fn(async () => new Uint8Array()),
          deleteBackup: vi.fn(async () => undefined),
          listCoverFiles: vi.fn(async () => []),
          uploadCoverFile: vi.fn(),
          downloadCoverFile: vi.fn(async () => new Uint8Array()),
          deleteCoverFile: vi.fn(async () => undefined),
        }}
      >
        <RouterProvider initialPath="/">
          <BookshelfPage />
        </RouterProvider>
      </TestServiceProvider>,
    );
    await act(async () => {
      await flushMicrotasks();
    });
    expect(emptyListBackups).toHaveBeenCalledTimes(1);
    uSecond();

    // 4. 照会失敗時は非機密 [backup] warn ログのみで安全非表示（未処理 reject なし）
    resetCloudBackupState();
    recoveryBannerSpy.mockClear();
    const failingListBackups = vi
      .fn<DriveAppDataClient["listBackups"]>()
      .mockRejectedValueOnce(
        new CloudBackupError("NETWORK_ERROR", "leak-text"),
      );
    const { unmount: uFail } = render(
      <TestServiceProvider
        googleAuthBridge={createMockGoogleAuthBridge({
          getCachedSession: vi.fn(() => fullAuthSession),
        })}
        driveAppDataClient={{
          listBackups: failingListBackups,
          uploadBackup: vi.fn(),
          downloadBackup: vi.fn(async () => new Uint8Array()),
          deleteBackup: vi.fn(async () => undefined),
          listCoverFiles: vi.fn(async () => []),
          uploadCoverFile: vi.fn(),
          downloadCoverFile: vi.fn(async () => new Uint8Array()),
          deleteCoverFile: vi.fn(async () => undefined),
        }}
      >
        <RouterProvider initialPath="/">
          <BookshelfPage />
        </RouterProvider>
      </TestServiceProvider>,
    );
    await act(async () => {
      await flushMicrotasks();
    });
    expect(failingListBackups).toHaveBeenCalledTimes(1);
    expect(recoveryBannerSpy).not.toHaveBeenCalled();
    expect(
      diagnosticLogger
        .getEntries()
        .some(
          (entry) =>
            entry.level === "warn" &&
            entry.scope === "backup" &&
            entry.detail?.includes("errorCode=NETWORK_ERROR") === true &&
            !JSON.stringify(entry).includes("leak-text"),
        ),
    ).toBe(true);
    uFail();

    // 5. 未知例外・AbortError およびアンマウント後解決の保護
    resetCloudBackupState();
    const deferred = createDeferred<readonly CloudBackupMetadata[]>();
    const abortListBackups = vi.fn(() => deferred.promise);
    const { unmount: uAbort } = render(
      <TestServiceProvider
        googleAuthBridge={createMockGoogleAuthBridge({
          getCachedSession: vi.fn(() => fullAuthSession),
        })}
        driveAppDataClient={{
          listBackups: abortListBackups,
          uploadBackup: vi.fn(),
          downloadBackup: vi.fn(async () => new Uint8Array()),
          deleteBackup: vi.fn(async () => undefined),
          listCoverFiles: vi.fn(async () => []),
          uploadCoverFile: vi.fn(),
          downloadCoverFile: vi.fn(async () => new Uint8Array()),
          deleteCoverFile: vi.fn(async () => undefined),
        }}
      >
        <RouterProvider initialPath="/">
          <BookshelfPage />
        </RouterProvider>
      </TestServiceProvider>,
    );
    await act(async () => {
      await flushMicrotasks();
    });
    uAbort();
    await act(async () => {
      deferred.reject(new DOMException("aborted", "AbortError"));
      await flushMicrotasks();
    });

    // 6. getSession() 失敗経路でも照会されず安全に unauthenticated へ落ちること
    resetCloudBackupState();
    const unauthListBackups = vi.fn(async () => [sampleBackup]);
    const { unmount: uGetSessionFail } = render(
      <TestServiceProvider
        googleAuthBridge={createMockGoogleAuthBridge({
          getCachedSession: vi.fn(() => null),
          getSession: vi.fn(async () => {
            throw new Error("session-error");
          }),
        })}
        driveAppDataClient={{
          listBackups: unauthListBackups,
          uploadBackup: vi.fn(),
          downloadBackup: vi.fn(async () => new Uint8Array()),
          deleteBackup: vi.fn(async () => undefined),
          listCoverFiles: vi.fn(async () => []),
          uploadCoverFile: vi.fn(),
          downloadCoverFile: vi.fn(async () => new Uint8Array()),
          deleteCoverFile: vi.fn(async () => undefined),
        }}
      >
        <RouterProvider initialPath="/">
          <BookshelfPage />
        </RouterProvider>
      </TestServiceProvider>,
    );
    await act(async () => {
      await flushMicrotasks();
    });
    expect(unauthListBackups).not.toHaveBeenCalled();
    uGetSessionFail();

    // 7. ストレージ障害中は照会ゼロ
    resetCloudBackupState();
    recoveryBannerSpy.mockClear();
    useStorageHealthStore.setState({
      phase: "error",
      healthKind: "db-error",
      errorCode: "OpenFailedError",
    });
    const dbErrorListBackups = vi.fn(async () => [sampleBackup]);
    const { unmount: uDbErr } = render(
      <TestServiceProvider
        googleAuthBridge={createMockGoogleAuthBridge({
          getCachedSession: vi.fn(() => fullAuthSession),
        })}
        driveAppDataClient={{
          listBackups: dbErrorListBackups,
          uploadBackup: vi.fn(),
          downloadBackup: vi.fn(async () => new Uint8Array()),
          deleteBackup: vi.fn(async () => undefined),
          listCoverFiles: vi.fn(async () => []),
          uploadCoverFile: vi.fn(),
          downloadCoverFile: vi.fn(async () => new Uint8Array()),
          deleteCoverFile: vi.fn(async () => undefined),
        }}
      >
        <RouterProvider initialPath="/">
          <BookshelfPage />
        </RouterProvider>
      </TestServiceProvider>,
    );
    await act(async () => {
      await flushMicrotasks();
    });
    expect(dbErrorListBackups).not.toHaveBeenCalled();
    expect(recoveryBannerSpy).not.toHaveBeenCalled();
    uDbErr();

    // 8. 未知例外時の NETWORK_ERROR フォールバックとアンマウント後 resolve 保護
    resetStorageHealthState();
    resetCloudBackupState();
    const resolveAfterUnmountDeferred =
      createDeferred<readonly CloudBackupMetadata[]>();
    const { unmount: uResolveUnmount } = render(
      <TestServiceProvider
        googleAuthBridge={createMockGoogleAuthBridge({
          getCachedSession: vi.fn(() => fullAuthSession),
        })}
        driveAppDataClient={{
          listBackups: vi.fn(() => resolveAfterUnmountDeferred.promise),
          uploadBackup: vi.fn(),
          downloadBackup: vi.fn(async () => new Uint8Array()),
          deleteBackup: vi.fn(async () => undefined),
          listCoverFiles: vi.fn(async () => []),
          uploadCoverFile: vi.fn(),
          downloadCoverFile: vi.fn(async () => new Uint8Array()),
          deleteCoverFile: vi.fn(async () => undefined),
        }}
      >
        <RouterProvider initialPath="/">
          <BookshelfPage />
        </RouterProvider>
      </TestServiceProvider>,
    );
    await act(async () => {
      await flushMicrotasks();
    });
    uResolveUnmount();
    await act(async () => {
      resolveAfterUnmountDeferred.resolve([sampleBackup]);
      await flushMicrotasks();
    });
    expect(useCloudBackupStateStore.getState().recoveryBackupCount).toBe(0);

    resetCloudBackupState();
    const { unmount: uUnknownErr } = render(
      <TestServiceProvider
        googleAuthBridge={createMockGoogleAuthBridge({
          getCachedSession: vi.fn(() => fullAuthSession),
        })}
        driveAppDataClient={{
          listBackups: vi.fn(async () => {
            throw new Error("boom");
          }),
          uploadBackup: vi.fn(),
          downloadBackup: vi.fn(async () => new Uint8Array()),
          deleteBackup: vi.fn(async () => undefined),
          listCoverFiles: vi.fn(async () => []),
          uploadCoverFile: vi.fn(),
          downloadCoverFile: vi.fn(async () => new Uint8Array()),
          deleteCoverFile: vi.fn(async () => undefined),
        }}
      >
        <RouterProvider initialPath="/">
          <BookshelfPage />
        </RouterProvider>
      </TestServiceProvider>,
    );
    await act(async () => {
      await flushMicrotasks();
    });
    expect(useCloudBackupStateStore.getState().recoveryBackupCount).toBe(0);
    uUnknownErr();

    // 9. しおり削除中（deletingBookmarkId !== null）は復旧誘導の遷移を抑止する
    const { unmount: uDeleting } = render(
      <TestServiceProvider>
        <RouterProvider initialPath="/">
          <CloudBackupRecoveryBannerVisible
            initialSnapshot={{
              driveSetupState: {
                kind: "no-roots",
                email: "reader@example.com",
              },
              seriesItems: [],
              recentHistory: [],
              deletingBookmarkId: "bm-busy",
              cloudBackupRecoveryState: {
                latestBackup: sampleBackup,
                backupCount: 1,
              },
            }}
          />
        </RouterProvider>
      </TestServiceProvider>,
    );
    window.history.replaceState(null, "", "/");
    act(() => {
      getLatestRecoveryBannerProps().onOpenRestore();
    });
    expect(window.location.pathname).toBe("/");
    expect(
      useSettingsNavigationIntentStore.getState().pendingSection,
    ).toBeNull();
    uDeleting();

    // 10. ログアウト・hasAppDataScope 喪失・アカウント切替・getSession 失敗で recoveryState がクリアされること
    resetStorageHealthState();
    resetCloudBackupState();
    const sessionListeners = new Set<
      (session: GoogleAuthSession | null) => void
    >();
    const emitSession = (next: GoogleAuthSession | null) => {
      for (const listener of [...sessionListeners]) {
        listener(next);
      }
    };
    const { unmount: uClear } = render(
      <TestServiceProvider
        googleAuthBridge={createMockGoogleAuthBridge({
          getCachedSession: vi.fn(() => fullAuthSession),
          subscribeSession: vi.fn((listener) => {
            sessionListeners.add(listener);
            return () => {
              sessionListeners.delete(listener);
            };
          }),
        })}
        driveAppDataClient={{
          listBackups: vi.fn(async () => [sampleBackup]),
          uploadBackup: vi.fn(),
          downloadBackup: vi.fn(async () => new Uint8Array()),
          deleteBackup: vi.fn(async () => undefined),
          listCoverFiles: vi.fn(async () => []),
          uploadCoverFile: vi.fn(),
          downloadCoverFile: vi.fn(async () => new Uint8Array()),
          deleteCoverFile: vi.fn(async () => undefined),
        }}
      >
        <RouterProvider initialPath="/">
          <BookshelfPage />
        </RouterProvider>
      </TestServiceProvider>,
    );
    await act(async () => {
      await flushMicrotasks();
    });
    expect(useCloudBackupStateStore.getState().recoveryCheckKey).toBe(
      "reader@example.com:appdata",
    );
    act(() => {
      useCloudBackupStateStore.getState().dismissRecoveryBanner();
      emitSession(null);
    });
    expect(useCloudBackupStateStore.getState().recoveryCheckKey).toBeNull();
    expect(useCloudBackupStateStore.getState().recoveryBackupCount).toBe(0);
    expect(useCloudBackupStateStore.getState().recoveryDismissed).toBe(false);

    // スコープ喪失・アカウント切替でもクリア
    act(() => {
      useCloudBackupStateStore.getState().setRecoveryProbeResult({
        checkKey: "reader@example.com:appdata",
        latestBackup: sampleBackup,
        backupCount: 1,
      });
      emitSession({ ...fullAuthSession, hasAppDataScope: false });
    });
    expect(useCloudBackupStateStore.getState().recoveryCheckKey).toBeNull();

    act(() => {
      useCloudBackupStateStore.getState().setRecoveryProbeResult({
        checkKey: "reader@example.com:appdata",
        latestBackup: sampleBackup,
        backupCount: 1,
      });
      emitSession({ ...fullAuthSession, email: "other@example.com" });
    });
    await act(async () => {
      await flushMicrotasks();
    });
    expect(useCloudBackupStateStore.getState().recoveryCheckKey).toBe(
      "other@example.com:appdata",
    );
    uClear();

    // getSession 失敗時にも残留 recoveryState をクリア
    useCloudBackupStateStore.getState().setRecoveryProbeResult({
      checkKey: "stale@example.com:appdata",
      latestBackup: sampleBackup,
      backupCount: 2,
    });
    const { unmount: uFailClear } = render(
      <TestServiceProvider
        googleAuthBridge={createMockGoogleAuthBridge({
          getCachedSession: vi.fn(() => null),
          getSession: vi.fn(async () => {
            throw new Error("session-error");
          }),
        })}
        driveAppDataClient={{
          listBackups: vi.fn(async () => []),
          uploadBackup: vi.fn(),
          downloadBackup: vi.fn(async () => new Uint8Array()),
          deleteBackup: vi.fn(async () => undefined),
          listCoverFiles: vi.fn(async () => []),
          uploadCoverFile: vi.fn(),
          downloadCoverFile: vi.fn(async () => new Uint8Array()),
          deleteCoverFile: vi.fn(async () => undefined),
        }}
      >
        <RouterProvider initialPath="/">
          <BookshelfPage />
        </RouterProvider>
      </TestServiceProvider>,
    );
    await act(async () => {
      await flushMicrotasks();
    });
    expect(useCloudBackupStateStore.getState().recoveryCheckKey).toBeNull();
    expect(useCloudBackupStateStore.getState().recoveryBackupCount).toBe(0);
    uFailClear();
  });

  it("useViewportVolumeObserver へ secondaryScheduler: coverBackupScheduler を接続し、TR-02a/TR-02b 遷移で 5 種すべての pause('reader') と AC-BS-44/AC-BS-38 の cover-restore 可視件数伝達を行うこと (AC-BK-21, AC-BK-24, AC-BS-38, AC-BS-44, TR-02a, TR-02b)", async () => {
    const normalRoot: DriveSyncRootRecord = {
      folderId: "root-normal",
      folderName: "Comics",
      displayName: "マンガ館",
      iconPreset: "manga",
      themePreset: "amber",
      enabled: 1,
      metadataFetchEnabled: 1,
      isSecret: 0,
      addedAt: 100,
      updatedAt: 100,
      deletedAt: null,
    };
    const secretRoot: DriveSyncRootRecord = {
      folderId: "root-secret",
      folderName: "Secret",
      displayName: "秘密館",
      iconPreset: "manga",
      themePreset: "amber",
      enabled: 1,
      metadataFetchEnabled: 0,
      isSecret: 1,
      addedAt: 200,
      updatedAt: 200,
      deletedAt: null,
    };
    const normalSeries = createSampleSeriesRecord({
      id: "series-normal",
      title: "通常作品",
      titleReading: "つうじょうさくひん",
      addedAt: 200,
    });
    const secretSeries = createSampleSeriesRecord({
      id: "series-secret",
      title: "秘密作品",
      titleReading: "ひみつさくひん",
      addedAt: 100,
    });
    const volNormalReady = createSampleVolumeRecord({
      id: "vol-normal-1",
      seriesId: "series-normal",
      volumeNumber: 1,
      rootFolderId: "root-normal",
      coverStatus: "ready",
      coverBlob: new Blob(["ok"], { type: "image/webp" }),
    });
    const volNormalPending = createSampleVolumeRecord({
      id: "vol-normal-2",
      seriesId: "series-normal",
      volumeNumber: 2,
      rootFolderId: "root-normal",
      coverStatus: "pending",
      coverBlob: null,
    });
    const volSecretPending = createSampleVolumeRecord({
      id: "vol-secret-1",
      seriesId: "series-secret",
      volumeNumber: 1,
      rootFolderId: "root-secret",
      coverStatus: "pending",
      coverBlob: null,
    });

    const coverExtractionScheduler = createMockCoverExtractionScheduler({
      getSnapshot: vi.fn(() => ({
        phase: "paused" as const,
        totalCount: 3,
        readyCount: 1,
        pendingCount: 2,
        errorCount: 0,
        activeVolumeId: null,
        pauseReasons: ["cover-restore" as const],
      })),
    });
    const metadataRequestController = new MetadataRequestController({
      httpClient: new MockMetadataHttpClient(),
    });
    const metadataPauseSpy = vi.spyOn(metadataRequestController, "pause");
    const metadataEnrichmentScheduler = createMockMetadataEnrichmentScheduler();
    const cloudBackupScheduler: CloudBackupScheduler = {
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
    };
    const coverBackupScheduler: CoverBackupScheduler = {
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
    };

    const bookmark: BookmarkRecord = {
      id: "bm-1",
      volumeId: "vol-normal-1",
      pageIndex: 5,
      note: "名シーン",
      createdAt: 1000,
      updatedAt: 1000,
      deletedAt: null,
    };

    const { unmount } = render(
      <TestServiceProvider
        googleAuthBridge={createMockGoogleAuthBridge({
          getSession: vi.fn(async () => ({
            email: "reader@example.com",
            accessToken: "ya29.ok",
            expiresAt: Date.now() + 60_000,
            hasAppDataScope: true,
          })),
        })}
        driveSyncRootsRepo={createMockDriveSyncRootsRepo({
          listActive: vi.fn(async () => [normalRoot, secretRoot]),
          countEnabled: vi.fn(async () => 2),
        })}
        seriesRepo={createMockSeriesRepo({
          listActive: vi.fn(async () => [normalSeries, secretSeries]),
        })}
        volumesRepo={createMockVolumesRepo({
          listVisibleByEnabledRoots: vi.fn(async (rootIds) =>
            [volNormalReady, volNormalPending, volSecretPending].filter((v) =>
              rootIds.has(v.rootFolderId),
            ),
          ),
        })}
        bookmarksRepo={createMockBookmarksRepo({
          listActive: vi.fn(async () => [bookmark]),
        })}
        coverExtractionScheduler={coverExtractionScheduler}
        metadataRequestController={metadataRequestController}
        metadataEnrichmentScheduler={metadataEnrichmentScheduler}
        cloudBackupScheduler={cloudBackupScheduler}
        coverBackupScheduler={coverBackupScheduler}
      >
        <RouterProvider initialPath="/">
          <BookshelfPage />
        </RouterProvider>
      </TestServiceProvider>,
    );

    await act(async () => {
      await flushMicrotasks();
    });
    expect(getLatestWingGateListProps().items).toHaveLength(1);

    // 1. useViewportVolumeObserver へ secondaryScheduler: coverBackupScheduler が接続されること
    expect(viewportObserverSpy).toHaveBeenLastCalledWith(
      expect.objectContaining({
        screenKey: "bookshelf",
        scheduler: coverExtractionScheduler,
        secondaryScheduler: coverBackupScheduler,
        enabled: true,
      }),
    );

    // 2. AC-BS-44 & AC-BS-38: シークレット OFF 時は通常館可視冊数(1/2)と pauseReasons:["cover-restore"] のみを渡すこと
    act(() => {
      getLatestWingGateListProps().onSelectWing("root-normal");
    });
    expect(getLatestWingStatusStripProps().coverExtractionState).toMatchObject({
      phase: "paused",
      totalCount: 2,
      readyCount: 1,
      pendingCount: 1,
      errorCount: 0,
      pauseReasons: ["cover-restore"],
    });

    // 全館絞り込み（BookshelfToolbar）でも同様に非シークレット可視冊数と cover-restore を渡すこと
    act(() => {
      getLatestHeaderProps().onOpenSearch?.();
    });
    act(() => {
      getLatestSearchModalProps().onChangeCriteria({
        query: "通常",
        rootFolderId: null,
        readStatus: "all",
        tags: [],
      });
    });
    act(() => {
      getLatestSearchModalProps().onApplyToBookshelf();
    });
    expect(getLatestToolbarProps().coverExtractionState).toMatchObject({
      phase: "paused",
      totalCount: 2,
      readyCount: 1,
      pendingCount: 1,
      errorCount: 0,
      pauseReasons: ["cover-restore"],
    });

    // 通常巻がすべて ready になるとシークレット pending が残っていても pendingCount=0（非漏洩）
    act(() => {
      coverExtractionScheduler.emitVolumeUpdated({
        volumeId: "vol-normal-2",
        seriesId: "series-normal",
        coverStatus: "ready",
        coverBlob: new Blob(["restored"], { type: "image/webp" }),
        coverUpdatedAt: 2000,
      });
    });
    expect(getLatestToolbarProps().coverExtractionState).toMatchObject({
      totalCount: 2,
      readyCount: 2,
      pendingCount: 0,
      errorCount: 0,
      pauseReasons: ["cover-restore"],
    });

    // 3. TR-02b クイック起動（BookshelfSeriesGrid）で 5 種すべてに pause("reader") が同期発火すること
    const clearAllPauseSpies = () => {
      vi.mocked(coverExtractionScheduler.pause).mockClear();
      metadataPauseSpy.mockClear();
      vi.mocked(metadataEnrichmentScheduler.pause).mockClear();
      vi.mocked(cloudBackupScheduler.pause).mockClear();
      vi.mocked(coverBackupScheduler.pause).mockClear();
    };
    clearAllPauseSpies();
    act(() => {
      getLatestSeriesGridProps().onQuickRead("series-normal", "vol-normal-1");
    });
    expect(coverExtractionScheduler.pause).toHaveBeenCalledWith("reader");
    expect(metadataPauseSpy).toHaveBeenCalledWith("reader");
    expect(metadataEnrichmentScheduler.pause).toHaveBeenCalledWith("reader");
    expect(cloudBackupScheduler.pause).toHaveBeenCalledWith("reader");
    expect(coverBackupScheduler.pause).toHaveBeenCalledWith("reader");

    // 4. L0 エントランスしおりジャンプ（TR-02b）でも 5 種すべてに pause("reader") が同期発火すること
    act(() => {
      useBookshelfUiStateStore.getState().returnToEntrance();
    });
    clearAllPauseSpies();
    const entranceBookmark = getLatestBookmarkShelfProps().items[0]!;
    act(() => {
      getLatestBookmarkShelfProps().onOpenBookmark(entranceBookmark);
    });
    expect(coverExtractionScheduler.pause).toHaveBeenCalledWith("reader");
    expect(metadataPauseSpy).toHaveBeenCalledWith("reader");
    expect(metadataEnrichmentScheduler.pause).toHaveBeenCalledWith("reader");
    expect(cloudBackupScheduler.pause).toHaveBeenCalledWith("reader");
    expect(coverBackupScheduler.pause).toHaveBeenCalledWith("reader");

    // 5. TR-02a ローカル ZIP 選択でも 5 種すべてに pause("reader") が同期発火すること
    clearAllPauseSpies();
    const input = screen.getByTestId("local-zip-file-input");
    fireEvent.change(input, {
      target: {
        files: [new File(["zip"], "local.cbz", { type: "application/zip" })],
      },
    });
    expect(coverExtractionScheduler.pause).toHaveBeenCalledWith("reader");
    expect(metadataPauseSpy).toHaveBeenCalledWith("reader");
    expect(metadataEnrichmentScheduler.pause).toHaveBeenCalledWith("reader");
    expect(cloudBackupScheduler.pause).toHaveBeenCalledWith("reader");
    expect(coverBackupScheduler.pause).toHaveBeenCalledWith("reader");

    unmount();
  });
});
