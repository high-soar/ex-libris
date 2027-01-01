import { Capacitor } from "@capacitor/core";
import {
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { CapacitorAppBridge } from "../bridges/app/capacitorAppBridge";
import { MockAppBridge } from "../bridges/app/mockAppBridge";
import type { AppBridge } from "../bridges/app/types";
import { CapacitorMetadataHttpClient } from "../bridges/http/capacitorMetadataHttpClient";
import { MockMetadataHttpClient } from "../bridges/http/mockMetadataHttpClient";
import type { MetadataHttpClient } from "../bridges/http/types";
import { CapacitorGoogleAuthAdapter } from "../bridges/oauth/capacitorGoogleAuthAdapter";
import { GoogleAuthTokenManager } from "../bridges/oauth/googleAuthTokenManager";
import { MockGoogleAuthAdapter } from "../bridges/oauth/mockGoogleAuthAdapter";
import type {
  GoogleAuthBridge,
  GoogleAuthSession,
} from "../bridges/oauth/types";
import { CapacitorVolumeKeyBridge } from "../bridges/volume-key/capacitorVolumeKeyBridge";
import { MockVolumeKeyBridge } from "../bridges/volume-key/mockVolumeKeyBridge";
import type { VolumeKeyBridge } from "../bridges/volume-key/types";
import { diagnosticLogger } from "../diagnostics/diagnosticLogger";
import {
  CoverExtractionSchedulerCore,
  NoopCoverExtractionScheduler,
} from "../engine/cover/CoverExtractionSchedulerCore";
import { MockCoverArchiveRangeReader } from "../engine/cover/MockCoverArchiveRangeReader";
import type { CoverExtractionScheduler } from "../engine/cover/types";
import { GoogleDriveRangeReader } from "../engine/io/GoogleDriveRangeReader";
import { resetBookshelfUiState } from "../features/bookshelf/bookshelfUiStateStore";
import { resetReaderNavigationIntent } from "../features/reader/readerNavigationIntentStore";
import { DefaultDriveSyncEngine } from "../providers/gdrive/driveSyncEngine";
import { GoogleDriveFolderClient } from "../providers/gdrive/googleDriveFolderClient";
import { GoogleDriveSyncClient } from "../providers/gdrive/googleDriveSyncClient";
import { MockDriveFolderClient } from "../providers/gdrive/mockDriveFolderClient";
import { MockDriveSyncClient } from "../providers/gdrive/mockDriveSyncClient";
import type {
  DriveFolderClient,
  DriveSyncClient,
  DriveSyncEngine,
} from "../providers/gdrive/types";
import { AnilistMetadataClient } from "../providers/metadata/anilistMetadataClient";
import { GoogleBooksMetadataClient } from "../providers/metadata/googleBooksMetadataClient";
import { MetadataEnrichmentSchedulerCore } from "../providers/metadata/MetadataEnrichmentSchedulerCore";
import { MetadataRequestController } from "../providers/metadata/metadataRequestController";
import { NdlMetadataClient } from "../providers/metadata/ndlMetadataClient";
import type {
  MetadataEnrichmentScheduler,
  MetadataProviderClient,
} from "../providers/metadata/types";
import { CloudBackupSchedulerCore } from "../providers/sync/CloudBackupSchedulerCore";
import { CoverBackupSchedulerCore } from "../providers/sync/CoverBackupSchedulerCore";
import { readRawBackupSourceFromDatabase } from "../providers/sync/backupFormat";
import type { CoverBackupScheduler } from "../providers/sync/coverPackTypes";
import { GoogleDriveAppDataClient } from "../providers/sync/googleDriveAppDataClient";
import { MockDriveAppDataClient } from "../providers/sync/mockDriveAppDataClient";
import type {
  CloudBackupScheduler,
  DriveAppDataClient,
} from "../providers/sync/types";
import { resetSecretModeState } from "../shared/bookshelf/secretModeStore";
import { APP_VERSION } from "../shared/constants/app";
import {
  resetCloudBackupState,
  useCloudBackupStateStore,
} from "../shared/sync/cloudBackupStateStore";
import {
  resetCoverBackupState,
  useCoverBackupStateStore,
} from "../shared/sync/coverBackupStateStore";
import {
  resetCoverExtractionState,
  useCoverExtractionStateStore,
} from "../shared/sync/coverExtractionStateStore";
import {
  resetDriveSyncState,
  useDriveSyncStateStore,
} from "../shared/sync/driveSyncStateStore";
import {
  resetMetadataEnrichmentState,
  useMetadataEnrichmentStateStore,
} from "../shared/sync/metadataEnrichmentStateStore";
import { db, resetTestDb } from "../storage/db";
import { attachDatabaseLifecycleGuards } from "../storage/dbLifecycle";
import {
  getStorageHealthSnapshot,
  resetStorageHealthState,
  useStorageHealthStore,
} from "../storage/storageHealthStore";
import {
  DexieBookmarksRepository,
  type BookmarksRepository,
} from "../storage/repositories/bookmarksRepository";
import {
  DexieCloudBackupSettingsRepository,
  type CloudBackupSettingsRepository,
} from "../storage/repositories/cloudBackupSettingsRepository";
import {
  DexieCollectionsRepository,
  type CollectionsRepository,
} from "../storage/repositories/collectionsRepository";
import {
  DexieCoverBackupMetaRepository,
  type CoverBackupMetaRepository,
} from "../storage/repositories/coverBackupMetaRepository";
import {
  DexieDriveSyncMetaRepository,
  type DriveSyncMetaRepository,
} from "../storage/repositories/driveSyncMetaRepository";
import {
  DexieDriveSyncRootsRepository,
  type DriveSyncRootsRepository,
} from "../storage/repositories/driveSyncRootsRepository";
import {
  DexieMetadataSettingsRepository,
  type MetadataSettingsRepository,
} from "../storage/repositories/metadataSettingsRepository";
import {
  DexieReaderSettingsRepository,
  type ReaderSettingsRepository,
} from "../storage/repositories/readerSettingsRepository";
import {
  DexieReadingProgressRepository,
  type ReadingProgressRepository,
} from "../storage/repositories/readingProgressRepository";
import {
  DexieSeriesRepository,
  type SeriesRepository,
} from "../storage/repositories/seriesRepository";
import {
  DexieVolumesRepository,
  type VolumesRepository,
} from "../storage/repositories/volumesRepository";
import {
  DexieZipIndexCacheRepository,
  type ZipIndexCacheRepository,
} from "../storage/repositories/zipIndexCacheRepository";
import type { ExLibrisServicesState } from "../types";
import {
  createCoordinatorSession as defaultCreateCoordinatorSession,
  type CoordinatorSessionHandle,
} from "./coordinatorClient";
import { createCoverWorkerClient } from "./coverWorkerClient";
import { ServiceContext, type ServiceContextValue } from "./serviceContext";

export interface ServiceProviderProps {
  readonly children?: ReactNode;
  readonly appBridge?: AppBridge;
  readonly volumeKeyBridge?: VolumeKeyBridge;
  readonly createCoordinatorSession?: () => CoordinatorSessionHandle;
  readonly zipIndexCacheRepo?: ZipIndexCacheRepository;
  readonly readingProgressRepo?: ReadingProgressRepository;
  readonly readerSettingsRepo?: ReaderSettingsRepository;
  readonly googleAuthBridge?: GoogleAuthBridge;
  readonly driveSyncRootsRepo?: DriveSyncRootsRepository;
  readonly driveFolderClient?: DriveFolderClient;
  readonly seriesRepo?: SeriesRepository;
  readonly volumesRepo?: VolumesRepository;
  readonly bookmarksRepo?: BookmarksRepository;
  readonly collectionsRepo?: CollectionsRepository;
  readonly driveSyncMetaRepo?: DriveSyncMetaRepository;
  readonly driveSyncClient?: DriveSyncClient;
  readonly driveSyncEngine?: DriveSyncEngine;
  readonly coverExtractionScheduler?: CoverExtractionScheduler;
  readonly metadataSettingsRepo?: MetadataSettingsRepository;
  readonly metadataHttpClient?: MetadataHttpClient;
  readonly metadataRequestController?: MetadataRequestController;
  readonly ndlMetadataClient?: MetadataProviderClient;
  readonly anilistMetadataClient?: MetadataProviderClient;
  readonly googleBooksMetadataClient?: MetadataProviderClient;
  readonly metadataEnrichmentScheduler?: MetadataEnrichmentScheduler;
  readonly cloudBackupSettingsRepo?: CloudBackupSettingsRepository;
  readonly driveAppDataClient?: DriveAppDataClient;
  readonly cloudBackupScheduler?: CloudBackupScheduler;
  readonly coverBackupMetaRepo?: CoverBackupMetaRepository;
  readonly coverBackupScheduler?: CoverBackupScheduler;
}

export interface ResetTestDbExposureOptions {
  readonly isNativePlatform?: boolean;
  readonly isDev?: boolean;
  readonly mode?: string;
  readonly isWebDriver?: boolean;
}

interface DefaultGoogleAuthResources {
  readonly bridge: GoogleAuthBridge;
  readonly mockAdapter?: MockGoogleAuthAdapter;
}

interface GlobalServicesBuildParams {
  readonly appBridge: AppBridge;
  readonly volumeKeyBridge: VolumeKeyBridge;
  readonly mockVolumeKeyBridge?: MockVolumeKeyBridge;
  readonly googleAuthBridge: GoogleAuthBridge;
  readonly mockGoogleAuthAdapter?: MockGoogleAuthAdapter;
  readonly mockDriveFolderClient?: MockDriveFolderClient;
  readonly driveSyncEngine: DriveSyncEngine;
  readonly seriesRepo: SeriesRepository;
  readonly volumesRepo: VolumesRepository;
  readonly bookmarksRepo: BookmarksRepository;
  readonly collectionsRepo: CollectionsRepository;
  readonly driveSyncMetaRepo: DriveSyncMetaRepository;
  readonly mockDriveSyncClient?: MockDriveSyncClient;
  readonly coverExtractionScheduler: CoverExtractionScheduler;
  readonly mockMetadataHttpClient?: MockMetadataHttpClient;
  readonly metadataRequestController: MetadataRequestController;
  readonly googleBooksMetadataClient: MetadataProviderClient;
  readonly metadataEnrichmentScheduler: MetadataEnrichmentScheduler;
  readonly cloudBackupSettingsRepo: CloudBackupSettingsRepository;
  readonly mockDriveAppDataClient?: MockDriveAppDataClient;
  readonly cloudBackupScheduler: CloudBackupScheduler;
  readonly coverBackupMetaRepo: CoverBackupMetaRepository;
  readonly coverBackupScheduler: CoverBackupScheduler;
}

const TEST_MOCK_AUTH_STORAGE_KEY = "exLibris:test:mockGoogleAuthSession";
const TEST_COVER_EXTRACTION_AUTO_RUN_KEY =
  "exLibris:test:coverExtractionAutoRun";
const TEST_METADATA_ENRICHMENT_AUTO_RUN_KEY =
  "exLibris:test:metadataEnrichmentAutoRun";
const TEST_CLOUD_BACKUP_AUTO_RUN_KEY = "exLibris:test:cloudBackupAutoRun";
const TEST_COVER_BACKUP_AUTO_RUN_KEY = "exLibris:test:coverBackupAutoRun";

interface PersistedMockGoogleAuthSession {
  readonly email: string;
  readonly accessToken: string;
  readonly hasAppDataScope?: boolean;
}

function isWebDriverEnvironment(): boolean {
  return typeof navigator !== "undefined" && navigator.webdriver === true;
}

// eslint-disable-next-line react-refresh/only-export-components
export function shouldExposeResetTestDb(
  options: ResetTestDbExposureOptions = {},
): boolean {
  if (options.isNativePlatform ?? Capacitor.isNativePlatform()) {
    return false;
  }
  const isDev = options.isDev ?? import.meta.env.DEV;
  const mode = options.mode ?? import.meta.env.MODE;
  const isWebDriver = options.isWebDriver ?? isWebDriverEnvironment();
  return isDev || mode === "test" || isWebDriver;
}

function shouldPersistTestMockAuth(): boolean {
  return shouldExposeResetTestDb() && isWebDriverEnvironment();
}

function readPersistedMockAuthSession(): PersistedMockGoogleAuthSession | null {
  try {
    const raw = window.sessionStorage.getItem(TEST_MOCK_AUTH_STORAGE_KEY);
    if (!raw) {
      return null;
    }
    const parsed = JSON.parse(
      raw,
    ) as Partial<PersistedMockGoogleAuthSession> | null;
    if (
      parsed !== null &&
      typeof parsed === "object" &&
      typeof parsed.email === "string" &&
      typeof parsed.accessToken === "string"
    ) {
      return {
        email: parsed.email,
        accessToken: parsed.accessToken,
        ...(typeof parsed.hasAppDataScope === "boolean"
          ? { hasAppDataScope: parsed.hasAppDataScope }
          : {}),
      };
    }
    return null;
  } catch {
    return null;
  }
}

function writePersistedMockAuthSession(
  session: PersistedMockGoogleAuthSession | null,
): void {
  try {
    if (session === null) {
      window.sessionStorage.removeItem(TEST_MOCK_AUTH_STORAGE_KEY);
      return;
    }
    window.sessionStorage.setItem(
      TEST_MOCK_AUTH_STORAGE_KEY,
      JSON.stringify(session),
    );
  } catch {
    // ストレージアクセスが制限された環境では永続化をスキップする
  }
}

function readTestAutoRunFlag(storageKey: string): boolean {
  try {
    return window.sessionStorage.getItem(storageKey) === "1";
  } catch {
    return false;
  }
}

function writeTestAutoRunFlag(storageKey: string, enabled: boolean): void {
  try {
    if (enabled) {
      window.sessionStorage.setItem(storageKey, "1");
      return;
    }
    window.sessionStorage.removeItem(storageKey);
  } catch {
    // ストレージアクセスが制限された環境では永続化をスキップする
  }
}

interface TestHarnessControllableScheduler {
  pause(reason: "test-harness"): void;
  resume(reason: "test-harness"): void;
  syncQueue(): Promise<void>;
}

function createTestAutoRunToggle(
  storageKey: string,
  scheduler: TestHarnessControllableScheduler,
): (enabled: boolean) => void {
  return (enabled: boolean) => {
    writeTestAutoRunFlag(storageKey, enabled);
    if (enabled) {
      scheduler.resume("test-harness");
      void scheduler.syncQueue();
    } else {
      scheduler.pause("test-harness");
    }
  };
}

function createTestCloudBackupAutoRunToggle(
  scheduler: CloudBackupScheduler,
): (enabled: boolean) => void {
  return (enabled: boolean) => {
    writeTestAutoRunFlag(TEST_CLOUD_BACKUP_AUTO_RUN_KEY, enabled);
    if (enabled) {
      scheduler.resume("test-harness");
      scheduler.requestAutoBackup("app-resume");
    } else {
      scheduler.pause("test-harness");
    }
  };
}

function createTestCoverBackupAutoRunToggle(
  scheduler: CoverBackupScheduler,
): (enabled: boolean) => void {
  return (enabled: boolean) => {
    writeTestAutoRunFlag(TEST_COVER_BACKUP_AUTO_RUN_KEY, enabled);
    if (enabled) {
      scheduler.resume("test-harness");
    } else {
      scheduler.pause("test-harness");
    }
  };
}

function syncCloudBackupAuthPause(
  scheduler: CloudBackupScheduler,
  session: GoogleAuthSession | null,
  requestOnReady: boolean,
): void {
  if (session === null) {
    scheduler.pause("unauthenticated");
    return;
  }
  scheduler.resume("unauthenticated");
  if (!session.hasAppDataScope) {
    scheduler.pause("missing-scope");
    return;
  }
  scheduler.resume("missing-scope");
  if (requestOnReady) {
    scheduler.requestAutoBackup("app-resume");
  }
}

function syncCoverBackupAuthPause(
  scheduler: CoverBackupScheduler,
  session: GoogleAuthSession | null,
): void {
  if (session === null) {
    scheduler.pause("unauthenticated");
    return;
  }
  scheduler.resume("unauthenticated");
  if (!session.hasAppDataScope) {
    scheduler.pause("missing-scope");
    return;
  }
  scheduler.resume("missing-scope");
}

function buildGlobalServicesState(
  params: GlobalServicesBuildParams,
): ExLibrisServicesState {
  if (!shouldExposeResetTestDb()) {
    return {
      isReady: true,
      appBridge: params.appBridge,
    };
  }

  return {
    isReady: true,
    appBridge: params.appBridge,
    volumeKeyBridge: params.volumeKeyBridge,
    ...(params.mockVolumeKeyBridge !== undefined
      ? { mockVolumeKeyBridge: params.mockVolumeKeyBridge }
      : {}),
    resetTestDb: async () => {
      writePersistedMockAuthSession(null);
      writeTestAutoRunFlag(TEST_COVER_EXTRACTION_AUTO_RUN_KEY, false);
      writeTestAutoRunFlag(TEST_METADATA_ENRICHMENT_AUTO_RUN_KEY, false);
      writeTestAutoRunFlag(TEST_CLOUD_BACKUP_AUTO_RUN_KEY, false);
      writeTestAutoRunFlag(TEST_COVER_BACKUP_AUTO_RUN_KEY, false);
      await params.coverBackupScheduler.resetForTest();
      await params.coverExtractionScheduler.resetForTest();
      await params.metadataEnrichmentScheduler.resetForTest();
      await params.cloudBackupScheduler.resetForTest();
      if (isWebDriverEnvironment()) {
        params.coverExtractionScheduler.pause("test-harness");
        params.metadataEnrichmentScheduler.pause("test-harness");
        params.cloudBackupScheduler.pause("test-harness");
        params.coverBackupScheduler.pause("test-harness");
      }
      params.metadataRequestController.resetForTest();
      resetCoverExtractionState();
      resetMetadataEnrichmentState();
      resetCloudBackupState();
      resetCoverBackupState();
      resetBookshelfUiState();
      resetDriveSyncState();
      resetSecretModeState();
      resetReaderNavigationIntent();
      resetStorageHealthState();
      params.mockVolumeKeyBridge?.reset();
      if (params.mockGoogleAuthAdapter !== undefined) {
        params.mockGoogleAuthAdapter.reset();
        await params.googleAuthBridge.signOut();
      }
      params.mockDriveFolderClient?.reset();
      params.mockDriveSyncClient?.reset();
      params.mockMetadataHttpClient?.reset();
      params.mockDriveAppDataClient?.reset();
      const cachedSession = params.googleAuthBridge.getCachedSession();
      syncCloudBackupAuthPause(
        params.cloudBackupScheduler,
        cachedSession,
        false,
      );
      syncCoverBackupAuthPause(params.coverBackupScheduler, cachedSession);
      await resetTestDb();
    },
    ...(params.mockGoogleAuthAdapter !== undefined
      ? { mockGoogleAuthAdapter: params.mockGoogleAuthAdapter }
      : {}),
    ...(params.mockDriveFolderClient !== undefined
      ? { mockDriveFolderClient: params.mockDriveFolderClient }
      : {}),
    driveSyncEngine: params.driveSyncEngine,
    seriesRepo: params.seriesRepo,
    volumesRepo: params.volumesRepo,
    bookmarksRepo: params.bookmarksRepo,
    collectionsRepo: params.collectionsRepo,
    driveSyncMetaRepo: params.driveSyncMetaRepo,
    ...(params.mockDriveSyncClient !== undefined
      ? { mockDriveSyncClient: params.mockDriveSyncClient }
      : {}),
    coverExtractionScheduler: params.coverExtractionScheduler,
    ...(params.mockMetadataHttpClient !== undefined
      ? { mockMetadataHttpClient: params.mockMetadataHttpClient }
      : {}),
    metadataRequestController: params.metadataRequestController,
    googleBooksMetadataClient: params.googleBooksMetadataClient,
    setTestCoverExtractionAutoRun: createTestAutoRunToggle(
      TEST_COVER_EXTRACTION_AUTO_RUN_KEY,
      params.coverExtractionScheduler,
    ),
    metadataEnrichmentScheduler: params.metadataEnrichmentScheduler,
    setTestMetadataEnrichmentAutoRun: createTestAutoRunToggle(
      TEST_METADATA_ENRICHMENT_AUTO_RUN_KEY,
      params.metadataEnrichmentScheduler,
    ),
    cloudBackupSettingsRepo: params.cloudBackupSettingsRepo,
    ...(params.mockDriveAppDataClient !== undefined
      ? { mockDriveAppDataClient: params.mockDriveAppDataClient }
      : {}),
    cloudBackupScheduler: params.cloudBackupScheduler,
    setTestCloudBackupAutoRun: createTestCloudBackupAutoRunToggle(
      params.cloudBackupScheduler,
    ),
    coverBackupMetaRepo: params.coverBackupMetaRepo,
    coverBackupScheduler: params.coverBackupScheduler,
    setTestCoverBackupAutoRun: createTestCoverBackupAutoRunToggle(
      params.coverBackupScheduler,
    ),
  };
}

function createDefaultAppBridge(): AppBridge {
  return Capacitor.isNativePlatform()
    ? new CapacitorAppBridge()
    : new MockAppBridge();
}

function createDefaultZipIndexCacheRepo(): ZipIndexCacheRepository {
  return new DexieZipIndexCacheRepository(db);
}

function createDefaultReadingProgressRepo(): ReadingProgressRepository {
  return new DexieReadingProgressRepository(db);
}

function createDefaultReaderSettingsRepo(): ReaderSettingsRepository {
  return new DexieReaderSettingsRepository(db);
}

function createDefaultGoogleAuthResources(): DefaultGoogleAuthResources {
  if (Capacitor.isNativePlatform()) {
    return {
      bridge: new GoogleAuthTokenManager(new CapacitorGoogleAuthAdapter()),
    };
  }
  const persisted = shouldPersistTestMockAuth()
    ? readPersistedMockAuthSession()
    : null;
  const mockAdapter = new MockGoogleAuthAdapter(
    persisted !== null
      ? {
          initialLinked: true,
          email: persisted.email,
          initialAccessToken: persisted.accessToken,
          initialAppDataScopeGranted: persisted.hasAppDataScope ?? true,
        }
      : {},
  );
  return {
    bridge: new GoogleAuthTokenManager(mockAdapter),
    mockAdapter,
  };
}

function createDefaultDriveSyncRootsRepo(): DriveSyncRootsRepository {
  return new DexieDriveSyncRootsRepository(db);
}

function createDefaultDriveFolderClient(
  authBridge: GoogleAuthBridge,
): DriveFolderClient {
  return Capacitor.isNativePlatform()
    ? new GoogleDriveFolderClient({ authBridge })
    : new MockDriveFolderClient();
}

function createDefaultSeriesRepo(): SeriesRepository {
  return new DexieSeriesRepository(db);
}

function createDefaultVolumesRepo(): VolumesRepository {
  return new DexieVolumesRepository(db);
}

function createDefaultBookmarksRepo(): BookmarksRepository {
  return new DexieBookmarksRepository(db);
}

function createDefaultCollectionsRepo(): CollectionsRepository {
  return new DexieCollectionsRepository(db);
}

function createDefaultDriveSyncMetaRepo(): DriveSyncMetaRepository {
  return new DexieDriveSyncMetaRepository(db);
}

function createDefaultDriveSyncClient(
  authBridge: GoogleAuthBridge,
): DriveSyncClient {
  return Capacitor.isNativePlatform()
    ? new GoogleDriveSyncClient({ authBridge })
    : new MockDriveSyncClient();
}

function createDefaultCoverExtractionScheduler(params: {
  readonly driveSyncRootsRepo: DriveSyncRootsRepository;
  readonly seriesRepo: SeriesRepository;
  readonly volumesRepo: VolumesRepository;
  readonly zipIndexCacheRepo: ZipIndexCacheRepository;
  readonly googleAuthBridge: GoogleAuthBridge;
}): CoverExtractionScheduler {
  if (typeof Worker === "undefined") {
    return new NoopCoverExtractionScheduler();
  }

  const isNative = Capacitor.isNativePlatform();
  const isWebDriver = isWebDriverEnvironment();
  const useRealDriveReader = isNative || isWebDriver;

  const scheduler = new CoverExtractionSchedulerCore({
    driveSyncRootsRepo: params.driveSyncRootsRepo,
    seriesRepo: params.seriesRepo,
    volumesRepo: params.volumesRepo,
    zipIndexCacheRepo: params.zipIndexCacheRepo,
    googleAuthBridge: params.googleAuthBridge,
    createRangeReader: (volume) =>
      useRealDriveReader
        ? new GoogleDriveRangeReader({
            driveFileId: volume.driveFileId,
            totalSize: volume.fileSize,
            getAccessToken: (options) =>
              params.googleAuthBridge.getValidAccessToken(options),
            onDiagnostic: (level, message, detail) => {
              diagnosticLogger.log(level, "cover", message, detail);
            },
          })
        : new MockCoverArchiveRangeReader(volume.id),
    createWorkerClient: () => createCoverWorkerClient(),
  });

  if (
    !isNative &&
    isWebDriver &&
    !readTestAutoRunFlag(TEST_COVER_EXTRACTION_AUTO_RUN_KEY)
  ) {
    scheduler.pause("test-harness");
  }

  return scheduler;
}

function createDefaultMetadataSettingsRepo(): MetadataSettingsRepository {
  return new DexieMetadataSettingsRepository(db);
}

function createDefaultMetadataHttpClient(): MetadataHttpClient {
  return Capacitor.isNativePlatform()
    ? new CapacitorMetadataHttpClient()
    : new MockMetadataHttpClient();
}

function createDefaultMetadataEnrichmentScheduler(params: {
  readonly driveSyncRootsRepo: DriveSyncRootsRepository;
  readonly seriesRepo: SeriesRepository;
  readonly volumesRepo: VolumesRepository;
  readonly ndlClient: MetadataProviderClient;
  readonly anilistClient: MetadataProviderClient;
  readonly googleBooksClient: MetadataProviderClient;
  readonly requestController: MetadataRequestController;
}): MetadataEnrichmentScheduler {
  const scheduler = new MetadataEnrichmentSchedulerCore({
    driveSyncRootsRepo: params.driveSyncRootsRepo,
    seriesRepo: params.seriesRepo,
    volumesRepo: params.volumesRepo,
    ndlClient: params.ndlClient,
    anilistClient: params.anilistClient,
    googleBooksClient: params.googleBooksClient,
    requestController: params.requestController,
  });

  if (
    !Capacitor.isNativePlatform() &&
    isWebDriverEnvironment() &&
    !readTestAutoRunFlag(TEST_METADATA_ENRICHMENT_AUTO_RUN_KEY)
  ) {
    scheduler.pause("test-harness");
  }

  return scheduler;
}

function createDefaultCloudBackupSettingsRepo(): CloudBackupSettingsRepository {
  return new DexieCloudBackupSettingsRepository(db);
}

function createDefaultDriveAppDataClient(
  authBridge: GoogleAuthBridge,
): DriveAppDataClient {
  return Capacitor.isNativePlatform()
    ? new GoogleDriveAppDataClient({ authBridge })
    : new MockDriveAppDataClient({ authBridge });
}

function createDefaultCloudBackupScheduler(params: {
  readonly driveAppDataClient: DriveAppDataClient;
  readonly cloudBackupSettingsRepo: CloudBackupSettingsRepository;
}): CloudBackupScheduler {
  const scheduler = new CloudBackupSchedulerCore({
    driveAppDataClient: params.driveAppDataClient,
    cloudBackupSettingsRepo: params.cloudBackupSettingsRepo,
    readBackupSource: () => readRawBackupSourceFromDatabase(db),
    getStorageHealth: () => getStorageHealthSnapshot(),
    appVersion: APP_VERSION,
  });

  if (
    !Capacitor.isNativePlatform() &&
    isWebDriverEnvironment() &&
    !readTestAutoRunFlag(TEST_CLOUD_BACKUP_AUTO_RUN_KEY)
  ) {
    scheduler.pause("test-harness");
  }

  return scheduler;
}

function createDefaultCoverBackupMetaRepo(): CoverBackupMetaRepository {
  return new DexieCoverBackupMetaRepository(db);
}

function createDefaultCoverBackupScheduler(params: {
  readonly driveAppDataClient: DriveAppDataClient;
  readonly driveSyncRootsRepo: DriveSyncRootsRepository;
  readonly seriesRepo: SeriesRepository;
  readonly volumesRepo: VolumesRepository;
  readonly cloudBackupSettingsRepo: CloudBackupSettingsRepository;
  readonly coverBackupMetaRepo: CoverBackupMetaRepository;
  readonly coverExtractionScheduler: CoverExtractionScheduler;
  readonly googleAuthBridge: GoogleAuthBridge;
}): CoverBackupScheduler {
  const scheduler = new CoverBackupSchedulerCore({
    database: db,
    driveAppDataClient: params.driveAppDataClient,
    driveSyncRootsRepo: params.driveSyncRootsRepo,
    seriesRepo: params.seriesRepo,
    volumesRepo: params.volumesRepo,
    cloudBackupSettingsRepo: params.cloudBackupSettingsRepo,
    coverBackupMetaRepo: params.coverBackupMetaRepo,
    coverExtractionScheduler: params.coverExtractionScheduler,
    getStorageHealth: () => getStorageHealthSnapshot(),
    getAccountKey: () =>
      params.googleAuthBridge.getCachedSession()?.email ?? null,
  });

  if (
    !Capacitor.isNativePlatform() &&
    isWebDriverEnvironment() &&
    !readTestAutoRunFlag(TEST_COVER_BACKUP_AUTO_RUN_KEY)
  ) {
    scheduler.pause("test-harness");
  }

  return scheduler;
}

function useStableService<T>(
  provided: T | undefined,
  createDefault: () => T,
): T {
  const fallbackRef = useRef<T | null>(null);
  return useMemo(() => {
    if (provided) {
      return provided;
    }
    if (!fallbackRef.current) {
      fallbackRef.current = createDefault();
    }
    return fallbackRef.current;
  }, [createDefault, provided]);
}

function useOwnedScheduler<T extends { dispose(): void }>(
  provided: T | undefined,
  createDefault: () => T,
): T {
  const defaultRef = useRef<T | null>(null);
  const [version, setVersion] = useState(0);

  const resolved = useMemo<T>(() => {
    void version;
    if (provided) {
      return provided;
    }
    if (!defaultRef.current) {
      defaultRef.current = createDefault();
    }
    return defaultRef.current;
  }, [createDefault, provided, version]);

  useEffect(() => {
    if (provided !== undefined) {
      return undefined;
    }
    if (defaultRef.current === null) {
      defaultRef.current = createDefault();
      setVersion((v) => v + 1);
    }
    return () => {
      defaultRef.current?.dispose();
      defaultRef.current = null;
    };
  }, [createDefault, provided]);

  return resolved;
}

interface BackgroundResyncScheduler {
  pause(reason: "drive-sync"): void;
  resume(reason: "drive-sync"): void;
  syncQueue(): Promise<void>;
  getSnapshot(): {
    readonly phase: string;
    readonly pendingCount: number;
    readonly pauseReasons: readonly string[];
  };
}

function useBackgroundSchedulerResync(
  scheduler: BackgroundResyncScheduler,
  options?: { readonly handleOnlineEvent?: boolean },
): void {
  const handleOnlineEvent = options?.handleOnlineEvent ?? true;

  useEffect(() => {
    let prevPhase = useDriveSyncStateStore.getState().phase;
    if (prevPhase === "syncing") {
      scheduler.pause("drive-sync");
    }
    return useDriveSyncStateStore.subscribe((state) => {
      const nextPhase = state.phase;
      if (nextPhase === prevPhase) {
        return;
      }
      const wasSyncing = prevPhase === "syncing";
      prevPhase = nextPhase;
      if (nextPhase === "syncing") {
        scheduler.pause("drive-sync");
      } else if (wasSyncing) {
        scheduler.resume("drive-sync");
        void scheduler.syncQueue();
      }
    });
  }, [scheduler]);

  useEffect(() => {
    const handleOnline = (): void => {
      void scheduler.syncQueue();
    };
    const handleVisibilityChange = (): void => {
      if (document.visibilityState !== "visible") {
        return;
      }
      const snapshot = scheduler.getSnapshot();
      if (
        snapshot.phase === "idle" &&
        snapshot.pendingCount > 0 &&
        snapshot.pauseReasons.length === 0
      ) {
        void scheduler.syncQueue();
      }
    };
    if (handleOnlineEvent) {
      window.addEventListener("online", handleOnline);
    }
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      if (handleOnlineEvent) {
        window.removeEventListener("online", handleOnline);
      }
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [handleOnlineEvent, scheduler]);
}

function createDefaultVolumeKeyBridge(): VolumeKeyBridge {
  return Capacitor.isNativePlatform()
    ? new CapacitorVolumeKeyBridge()
    : new MockVolumeKeyBridge();
}

export function ServiceProvider({
  children,
  appBridge,
  volumeKeyBridge,
  createCoordinatorSession,
  zipIndexCacheRepo,
  readingProgressRepo,
  readerSettingsRepo,
  googleAuthBridge,
  driveSyncRootsRepo,
  driveFolderClient,
  seriesRepo,
  volumesRepo,
  bookmarksRepo,
  collectionsRepo,
  driveSyncMetaRepo,
  driveSyncClient,
  driveSyncEngine,
  coverExtractionScheduler,
  metadataSettingsRepo,
  metadataHttpClient,
  metadataRequestController,
  ndlMetadataClient,
  anilistMetadataClient,
  googleBooksMetadataClient,
  metadataEnrichmentScheduler,
  cloudBackupSettingsRepo,
  driveAppDataClient,
  cloudBackupScheduler,
  coverBackupMetaRepo,
  coverBackupScheduler,
}: ServiceProviderProps) {
  attachDatabaseLifecycleGuards({ database: db });

  const resolvedAppBridge = useStableService(appBridge, createDefaultAppBridge);
  const resolvedVolumeKeyBridge = useStableService(
    volumeKeyBridge,
    createDefaultVolumeKeyBridge,
  );
  const resolvedMockVolumeKeyBridge =
    resolvedVolumeKeyBridge instanceof MockVolumeKeyBridge
      ? resolvedVolumeKeyBridge
      : undefined;
  const resolvedZipIndexCacheRepo = useStableService(
    zipIndexCacheRepo,
    createDefaultZipIndexCacheRepo,
  );
  const resolvedReadingProgressRepo = useStableService(
    readingProgressRepo,
    createDefaultReadingProgressRepo,
  );
  const resolvedReaderSettingsRepo = useStableService(
    readerSettingsRepo,
    createDefaultReaderSettingsRepo,
  );

  const defaultAuthRef = useRef<DefaultGoogleAuthResources | null>(null);
  const {
    bridge: resolvedGoogleAuthBridge,
    mockAdapter: resolvedMockGoogleAuthAdapter,
  } = useMemo<DefaultGoogleAuthResources>(() => {
    if (googleAuthBridge) {
      return { bridge: googleAuthBridge };
    }
    if (!defaultAuthRef.current) {
      defaultAuthRef.current = createDefaultGoogleAuthResources();
    }
    return defaultAuthRef.current;
  }, [googleAuthBridge]);

  const resolvedDriveSyncRootsRepo = useStableService(
    driveSyncRootsRepo,
    createDefaultDriveSyncRootsRepo,
  );

  const createDefaultFolderClient = useCallback(
    () => createDefaultDriveFolderClient(resolvedGoogleAuthBridge),
    [resolvedGoogleAuthBridge],
  );
  const resolvedDriveFolderClient = useStableService(
    driveFolderClient,
    createDefaultFolderClient,
  );

  const resolvedMockDriveFolderClient =
    resolvedDriveFolderClient instanceof MockDriveFolderClient
      ? resolvedDriveFolderClient
      : undefined;

  const resolvedSeriesRepo = useStableService(
    seriesRepo,
    createDefaultSeriesRepo,
  );
  const resolvedVolumesRepo = useStableService(
    volumesRepo,
    createDefaultVolumesRepo,
  );
  const resolvedBookmarksRepo = useStableService(
    bookmarksRepo,
    createDefaultBookmarksRepo,
  );
  const resolvedCollectionsRepo = useStableService(
    collectionsRepo,
    createDefaultCollectionsRepo,
  );
  const resolvedDriveSyncMetaRepo = useStableService(
    driveSyncMetaRepo,
    createDefaultDriveSyncMetaRepo,
  );

  const createDefaultSyncClient = useCallback(
    () => createDefaultDriveSyncClient(resolvedGoogleAuthBridge),
    [resolvedGoogleAuthBridge],
  );
  const resolvedDriveSyncClient = useStableService(
    driveSyncClient,
    createDefaultSyncClient,
  );

  const resolvedMockDriveSyncClient =
    resolvedDriveSyncClient instanceof MockDriveSyncClient
      ? resolvedDriveSyncClient
      : undefined;

  const createDefaultSyncEngine = useCallback(
    () =>
      new DefaultDriveSyncEngine({
        driveSyncClient: resolvedDriveSyncClient,
        driveSyncRootsRepo: resolvedDriveSyncRootsRepo,
        driveSyncMetaRepo: resolvedDriveSyncMetaRepo,
        seriesRepo: resolvedSeriesRepo,
        volumesRepo: resolvedVolumesRepo,
        zipIndexCacheRepo: resolvedZipIndexCacheRepo,
        readingProgressRepo: resolvedReadingProgressRepo,
        collectionsRepo: resolvedCollectionsRepo,
      }),
    [
      resolvedDriveSyncClient,
      resolvedDriveSyncRootsRepo,
      resolvedDriveSyncMetaRepo,
      resolvedSeriesRepo,
      resolvedVolumesRepo,
      resolvedZipIndexCacheRepo,
      resolvedReadingProgressRepo,
      resolvedCollectionsRepo,
    ],
  );
  const resolvedDriveSyncEngine = useStableService(
    driveSyncEngine,
    createDefaultSyncEngine,
  );

  const createDefaultCoverScheduler = useCallback(
    () =>
      createDefaultCoverExtractionScheduler({
        driveSyncRootsRepo: resolvedDriveSyncRootsRepo,
        seriesRepo: resolvedSeriesRepo,
        volumesRepo: resolvedVolumesRepo,
        zipIndexCacheRepo: resolvedZipIndexCacheRepo,
        googleAuthBridge: resolvedGoogleAuthBridge,
      }),
    [
      resolvedDriveSyncRootsRepo,
      resolvedSeriesRepo,
      resolvedVolumesRepo,
      resolvedZipIndexCacheRepo,
      resolvedGoogleAuthBridge,
    ],
  );

  const resolvedCoverExtractionScheduler = useOwnedScheduler(
    coverExtractionScheduler,
    createDefaultCoverScheduler,
  );

  const resolvedCreateCoordinatorSession = useMemo(
    () =>
      createCoordinatorSession ??
      (() =>
        defaultCreateCoordinatorSession({
          authBridge: resolvedGoogleAuthBridge,
        })),
    [createCoordinatorSession, resolvedGoogleAuthBridge],
  );

  useEffect(() => {
    const applySnapshot = useCoverExtractionStateStore.getState().applySnapshot;
    applySnapshot(resolvedCoverExtractionScheduler.getSnapshot());
    return resolvedCoverExtractionScheduler.subscribeProgress(applySnapshot);
  }, [resolvedCoverExtractionScheduler]);

  useBackgroundSchedulerResync(resolvedCoverExtractionScheduler);

  const resolvedMetadataSettingsRepo = useStableService(
    metadataSettingsRepo,
    createDefaultMetadataSettingsRepo,
  );
  const resolvedMetadataHttpClient = useStableService(
    metadataHttpClient,
    createDefaultMetadataHttpClient,
  );
  const resolvedMockMetadataHttpClient =
    resolvedMetadataHttpClient instanceof MockMetadataHttpClient
      ? resolvedMetadataHttpClient
      : undefined;
  const createDefaultMetadataRequestController = useCallback(
    () =>
      new MetadataRequestController({
        httpClient: resolvedMetadataHttpClient,
      }),
    [resolvedMetadataHttpClient],
  );
  const resolvedMetadataRequestController = useStableService(
    metadataRequestController,
    createDefaultMetadataRequestController,
  );
  const createDefaultNdlMetadataClient = useCallback(
    () =>
      new NdlMetadataClient({
        requestController: resolvedMetadataRequestController,
      }),
    [resolvedMetadataRequestController],
  );
  const resolvedNdlMetadataClient = useStableService(
    ndlMetadataClient,
    createDefaultNdlMetadataClient,
  );
  const createDefaultAnilistMetadataClient = useCallback(
    () =>
      new AnilistMetadataClient({
        requestController: resolvedMetadataRequestController,
      }),
    [resolvedMetadataRequestController],
  );
  const resolvedAnilistMetadataClient = useStableService(
    anilistMetadataClient,
    createDefaultAnilistMetadataClient,
  );
  const createDefaultGoogleBooksMetadataClient = useCallback(
    () =>
      new GoogleBooksMetadataClient({
        requestController: resolvedMetadataRequestController,
        getApiKey: async () =>
          (await resolvedMetadataSettingsRepo.getSettings()).googleBooksApiKey,
      }),
    [resolvedMetadataRequestController, resolvedMetadataSettingsRepo],
  );
  const resolvedGoogleBooksMetadataClient = useStableService(
    googleBooksMetadataClient,
    createDefaultGoogleBooksMetadataClient,
  );

  const createDefaultEnrichmentScheduler = useCallback(
    () =>
      createDefaultMetadataEnrichmentScheduler({
        driveSyncRootsRepo: resolvedDriveSyncRootsRepo,
        seriesRepo: resolvedSeriesRepo,
        volumesRepo: resolvedVolumesRepo,
        ndlClient: resolvedNdlMetadataClient,
        anilistClient: resolvedAnilistMetadataClient,
        googleBooksClient: resolvedGoogleBooksMetadataClient,
        requestController: resolvedMetadataRequestController,
      }),
    [
      resolvedDriveSyncRootsRepo,
      resolvedSeriesRepo,
      resolvedVolumesRepo,
      resolvedNdlMetadataClient,
      resolvedAnilistMetadataClient,
      resolvedGoogleBooksMetadataClient,
      resolvedMetadataRequestController,
    ],
  );

  const resolvedMetadataEnrichmentScheduler = useOwnedScheduler(
    metadataEnrichmentScheduler,
    createDefaultEnrichmentScheduler,
  );

  useEffect(() => {
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      resolvedMetadataEnrichmentScheduler.pause("offline");
    }
    const handleOffline = (): void => {
      resolvedMetadataEnrichmentScheduler.pause("offline");
    };
    const handleOnline = (): void => {
      resolvedMetadataRequestController.clearAllBlockingCooldowns({
        includeActive: true,
      });
      resolvedMetadataEnrichmentScheduler.resume("offline");
      void resolvedMetadataEnrichmentScheduler.syncQueue();
    };
    window.addEventListener("offline", handleOffline);
    window.addEventListener("online", handleOnline);
    return () => {
      window.removeEventListener("offline", handleOffline);
      window.removeEventListener("online", handleOnline);
    };
  }, [resolvedMetadataEnrichmentScheduler, resolvedMetadataRequestController]);

  useEffect(() => {
    const applySnapshot =
      useMetadataEnrichmentStateStore.getState().applySnapshot;
    applySnapshot(resolvedMetadataEnrichmentScheduler.getSnapshot());
    const unsubscribe =
      resolvedMetadataEnrichmentScheduler.subscribeProgress(applySnapshot);
    void resolvedMetadataEnrichmentScheduler.syncQueue();
    return unsubscribe;
  }, [resolvedMetadataEnrichmentScheduler]);

  useBackgroundSchedulerResync(resolvedMetadataEnrichmentScheduler, {
    handleOnlineEvent: false,
  });

  const resolvedCloudBackupSettingsRepo = useStableService(
    cloudBackupSettingsRepo,
    createDefaultCloudBackupSettingsRepo,
  );
  const createDefaultBackupClient = useCallback(
    () => createDefaultDriveAppDataClient(resolvedGoogleAuthBridge),
    [resolvedGoogleAuthBridge],
  );
  const resolvedDriveAppDataClient = useStableService(
    driveAppDataClient,
    createDefaultBackupClient,
  );
  const resolvedMockDriveAppDataClient =
    resolvedDriveAppDataClient instanceof MockDriveAppDataClient
      ? resolvedDriveAppDataClient
      : undefined;
  const createDefaultBackupScheduler = useCallback(
    () =>
      createDefaultCloudBackupScheduler({
        driveAppDataClient: resolvedDriveAppDataClient,
        cloudBackupSettingsRepo: resolvedCloudBackupSettingsRepo,
      }),
    [resolvedDriveAppDataClient, resolvedCloudBackupSettingsRepo],
  );
  const resolvedCloudBackupScheduler = useOwnedScheduler(
    cloudBackupScheduler,
    createDefaultBackupScheduler,
  );

  useEffect(() => {
    const applySnapshot = useCloudBackupStateStore.getState().applySnapshot;
    applySnapshot(resolvedCloudBackupScheduler.getSnapshot());
    return resolvedCloudBackupScheduler.subscribeProgress(applySnapshot);
  }, [resolvedCloudBackupScheduler]);

  useEffect(() => {
    let active = true;
    let prevAccountKey: string | null = null;
    const applyAuthSession = (session: GoogleAuthSession | null): void => {
      const nextAccountKey = session !== null ? session.email : null;
      if (prevAccountKey !== null && prevAccountKey !== nextAccountKey) {
        void resolvedCloudBackupScheduler.clearLastSuccess().catch(() => {
          diagnosticLogger.warn(
            "backup",
            "Failed to clear backup baseline on account change",
            "reason=clear-baseline-failed",
          );
        });
      }
      prevAccountKey = nextAccountKey;
      syncCloudBackupAuthPause(resolvedCloudBackupScheduler, session, true);
    };

    const cached = resolvedGoogleAuthBridge.getCachedSession();
    if (cached !== null) {
      applyAuthSession(cached);
    } else {
      resolvedCloudBackupScheduler.pause("unauthenticated");
      void resolvedGoogleAuthBridge
        .getSession()
        .then((session) => {
          if (!active) {
            return;
          }
          applyAuthSession(session);
        })
        .catch(() => {
          if (!active) {
            return;
          }
          resolvedCloudBackupScheduler.pause("unauthenticated");
        });
    }

    const unsubscribe =
      resolvedGoogleAuthBridge.subscribeSession(applyAuthSession);
    return () => {
      active = false;
      unsubscribe();
    };
  }, [resolvedGoogleAuthBridge, resolvedCloudBackupScheduler]);

  useEffect(() => {
    const initialState = useDriveSyncStateStore.getState();
    let prevPhase = initialState.phase;
    let prevCompletedSyncCount = initialState.completedSyncCount;
    if (prevPhase === "syncing") {
      resolvedCloudBackupScheduler.pause("drive-sync");
    }
    return useDriveSyncStateStore.subscribe((state) => {
      const nextPhase = state.phase;
      const nextCompletedCount = state.completedSyncCount;
      const wasSyncing = prevPhase === "syncing";
      prevPhase = nextPhase;
      const completedIncreased = nextCompletedCount > prevCompletedSyncCount;
      prevCompletedSyncCount = nextCompletedCount;

      if (nextPhase === "syncing") {
        resolvedCloudBackupScheduler.pause("drive-sync");
      } else if (wasSyncing) {
        resolvedCloudBackupScheduler.resume("drive-sync");
      }
      if (completedIncreased && state.lastResult?.mode !== "skipped-no-roots") {
        resolvedCloudBackupScheduler.requestAutoBackup("drive-sync-completed");
      }
    });
  }, [resolvedCloudBackupScheduler]);

  useEffect(() => {
    const handleOnline = (): void => {
      resolvedCloudBackupScheduler.requestAutoBackup("app-resume");
    };
    const handleVisibilityChange = (): void => {
      if (document.visibilityState !== "visible") {
        return;
      }
      resolvedCloudBackupScheduler.requestAutoBackup("app-resume");
    };
    window.addEventListener("online", handleOnline);
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      window.removeEventListener("online", handleOnline);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [resolvedCloudBackupScheduler]);

  const resolvedCoverBackupMetaRepo = useStableService(
    coverBackupMetaRepo,
    createDefaultCoverBackupMetaRepo,
  );
  const createDefaultCoverBackup = useCallback(
    () =>
      createDefaultCoverBackupScheduler({
        driveAppDataClient: resolvedDriveAppDataClient,
        driveSyncRootsRepo: resolvedDriveSyncRootsRepo,
        seriesRepo: resolvedSeriesRepo,
        volumesRepo: resolvedVolumesRepo,
        cloudBackupSettingsRepo: resolvedCloudBackupSettingsRepo,
        coverBackupMetaRepo: resolvedCoverBackupMetaRepo,
        coverExtractionScheduler: resolvedCoverExtractionScheduler,
        googleAuthBridge: resolvedGoogleAuthBridge,
      }),
    [
      resolvedDriveAppDataClient,
      resolvedDriveSyncRootsRepo,
      resolvedSeriesRepo,
      resolvedVolumesRepo,
      resolvedCloudBackupSettingsRepo,
      resolvedCoverBackupMetaRepo,
      resolvedCoverExtractionScheduler,
      resolvedGoogleAuthBridge,
    ],
  );
  const resolvedCoverBackupScheduler = useOwnedScheduler(
    coverBackupScheduler,
    createDefaultCoverBackup,
  );

  useEffect(() => {
    const applySnapshot = useCoverBackupStateStore.getState().applySnapshot;
    applySnapshot(resolvedCoverBackupScheduler.getSnapshot());
    return resolvedCoverBackupScheduler.subscribeProgress(applySnapshot);
  }, [resolvedCoverBackupScheduler]);

  useEffect(() => {
    const initialState = useDriveSyncStateStore.getState();
    let prevPhase = initialState.phase;
    let prevCompletedSyncCount = initialState.completedSyncCount;
    if (prevPhase === "syncing") {
      resolvedCoverBackupScheduler.pause("drive-sync");
    }
    return useDriveSyncStateStore.subscribe((state) => {
      const nextPhase = state.phase;
      const nextCompletedCount = state.completedSyncCount;
      const wasSyncing = prevPhase === "syncing";
      prevPhase = nextPhase;
      const completedIncreased = nextCompletedCount > prevCompletedSyncCount;
      prevCompletedSyncCount = nextCompletedCount;

      if (nextPhase === "syncing") {
        resolvedCoverBackupScheduler.pause("drive-sync");
      } else if (wasSyncing) {
        resolvedCoverBackupScheduler.resume("drive-sync");
      }
      if (completedIncreased && state.lastResult?.mode !== "skipped-no-roots") {
        resolvedCoverBackupScheduler.notifyCoversChanged();
      }
    });
  }, [resolvedCoverBackupScheduler]);

  useEffect(() => {
    if (typeof navigator !== "undefined" && navigator.onLine === false) {
      resolvedCoverBackupScheduler.pause("offline");
    }
    const resumePendingRestoreIfReady = (): void => {
      const snapshot = resolvedCoverBackupScheduler.getSnapshot();
      if (
        snapshot.pendingRestore &&
        snapshot.phase === "idle" &&
        snapshot.pauseReasons.length === 0
      ) {
        void resolvedCoverBackupScheduler.hydrateAndResume().catch(() => {
          diagnosticLogger.warn(
            "backup",
            "Failed to resume pending cover restore",
            "reason=hydrate-cover-backup-failed",
          );
        });
      }
    };
    const handleOffline = (): void => {
      resolvedCoverBackupScheduler.pause("offline");
    };
    const handleOnline = (): void => {
      resolvedCoverBackupScheduler.resume("offline");
      resumePendingRestoreIfReady();
    };
    const handleVisibilityChange = (): void => {
      if (document.visibilityState !== "visible") {
        return;
      }
      resumePendingRestoreIfReady();
    };
    window.addEventListener("offline", handleOffline);
    window.addEventListener("online", handleOnline);
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      window.removeEventListener("offline", handleOffline);
      window.removeEventListener("online", handleOnline);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [resolvedCoverBackupScheduler]);

  useEffect(() => {
    let active = true;
    let authSeq = 0;
    let prevAccountKey: string | null = null;
    let hydratedAccountKey: string | null = null;
    let inflightHydratePromise: Promise<void> | null = null;

    const runHydrate = (): Promise<void> =>
      resolvedCoverBackupScheduler.hydrateAndResume().catch(() => {
        diagnosticLogger.warn(
          "backup",
          "Failed to hydrate cover backup scheduler",
          "reason=hydrate-cover-backup-failed",
        );
      });

    const releaseCoverExtraction = (): void => {
      resolvedCoverExtractionScheduler.resume("unauthenticated");
      void resolvedCoverExtractionScheduler.syncQueue();
    };

    const applyAuthSession = (session: GoogleAuthSession | null): void => {
      const seq = ++authSeq;
      const nextAccountKey = session !== null ? session.email : null;
      const accountChanged =
        prevAccountKey !== null && prevAccountKey !== nextAccountKey;
      if (accountChanged) {
        hydratedAccountKey = nextAccountKey;
        inflightHydratePromise = null;
        void resolvedCoverBackupScheduler
          .clearLocalStateForAccountChange()
          .catch(() => {
            diagnosticLogger.warn(
              "backup",
              "Failed to clear cover backup state on account change",
              "reason=clear-cover-state-failed",
            );
          });
      }
      prevAccountKey = nextAccountKey;
      syncCoverBackupAuthPause(resolvedCoverBackupScheduler, session);

      if (session === null) {
        inflightHydratePromise = null;
        resolvedCoverExtractionScheduler.pause("unauthenticated");
        return;
      }

      if (!accountChanged && hydratedAccountKey !== nextAccountKey) {
        // 起動／初回認証時は pendingCoverRestoreJson による "cover-restore" 獲得完了後に
        // coverExtractionScheduler を稼働させ、リロード直後の Drive ZIP 重複抽出レースを防ぐ (AC-BK-22, AC-COV-13)
        // 実 GoogleAuthTokenManager.runRestore() が subscribeSession -> getSession().then で
        // 同一セッションを 2 連続通知した場合も、完了前の inflightHydratePromise を共有待機する
        resolvedCoverExtractionScheduler.pause("unauthenticated");
        let promise = inflightHydratePromise;
        if (promise === null) {
          const startedPromise = runHydrate().then(() => {
            if (inflightHydratePromise === startedPromise) {
              inflightHydratePromise = null;
              if (active) {
                hydratedAccountKey = nextAccountKey;
              }
            }
          });
          inflightHydratePromise = startedPromise;
          promise = startedPromise;
        }
        void promise.then(() => {
          if (!active || authSeq !== seq) {
            return;
          }
          releaseCoverExtraction();
        });
        return;
      }

      releaseCoverExtraction();
    };

    const cached = resolvedGoogleAuthBridge.getCachedSession();
    if (cached !== null) {
      applyAuthSession(cached);
    } else {
      resolvedCoverExtractionScheduler.pause("unauthenticated");
      resolvedCoverBackupScheduler.pause("unauthenticated");
      void resolvedGoogleAuthBridge
        .getSession()
        .then((session) => {
          if (!active) {
            return;
          }
          applyAuthSession(session);
        })
        .catch(() => {
          if (!active) {
            return;
          }
          resolvedCoverExtractionScheduler.pause("unauthenticated");
          resolvedCoverBackupScheduler.pause("unauthenticated");
        });
    }

    const unsubscribeSession =
      resolvedGoogleAuthBridge.subscribeSession(applyAuthSession);

    let prevStoragePhase = useStorageHealthStore.getState().phase;
    const unsubscribeStorageHealth = useStorageHealthStore.subscribe(
      (state) => {
        const nextPhase = state.phase;
        const wasInitializing = prevStoragePhase === "initializing";
        prevStoragePhase = nextPhase;
        if (
          wasInitializing &&
          nextPhase !== "initializing" &&
          prevAccountKey !== null
        ) {
          void runHydrate();
        }
      },
    );

    return () => {
      active = false;
      unsubscribeSession();
      unsubscribeStorageHealth();
    };
  }, [
    resolvedGoogleAuthBridge,
    resolvedCoverExtractionScheduler,
    resolvedCoverBackupScheduler,
  ]);

  useEffect(() => {
    const isCoverRestoreActive = (): boolean =>
      resolvedCoverBackupScheduler.getSnapshot().phase === "restoring" ||
      resolvedCoverExtractionScheduler
        .getSnapshot()
        .pauseReasons.includes("cover-restore");

    const unsubscribeVolumeUpdated =
      resolvedCoverExtractionScheduler.subscribeVolumeUpdated((event) => {
        if (event.coverStatus !== "ready" || isCoverRestoreActive()) {
          return;
        }
        resolvedCoverBackupScheduler.notifyCoversChanged();
      });

    let prevExtractionPhase = useCoverExtractionStateStore.getState().phase;
    const unsubscribeProgress = useCoverExtractionStateStore.subscribe(
      (snapshot) => {
        const wasActive =
          prevExtractionPhase === "running" ||
          prevExtractionPhase === "backoff";
        prevExtractionPhase = snapshot.phase;
        if (
          wasActive &&
          snapshot.phase === "idle" &&
          snapshot.readyCount > 0 &&
          !isCoverRestoreActive()
        ) {
          resolvedCoverBackupScheduler.notifyCoversChanged();
        }
      },
    );

    return () => {
      unsubscribeVolumeUpdated();
      unsubscribeProgress();
    };
  }, [resolvedCoverBackupScheduler, resolvedCoverExtractionScheduler]);

  useEffect(() => {
    window.__exLibrisServices = buildGlobalServicesState({
      appBridge: resolvedAppBridge,
      volumeKeyBridge: resolvedVolumeKeyBridge,
      mockVolumeKeyBridge: resolvedMockVolumeKeyBridge,
      googleAuthBridge: resolvedGoogleAuthBridge,
      mockGoogleAuthAdapter: resolvedMockGoogleAuthAdapter,
      mockDriveFolderClient: resolvedMockDriveFolderClient,
      driveSyncEngine: resolvedDriveSyncEngine,
      seriesRepo: resolvedSeriesRepo,
      volumesRepo: resolvedVolumesRepo,
      bookmarksRepo: resolvedBookmarksRepo,
      collectionsRepo: resolvedCollectionsRepo,
      driveSyncMetaRepo: resolvedDriveSyncMetaRepo,
      mockDriveSyncClient: resolvedMockDriveSyncClient,
      coverExtractionScheduler: resolvedCoverExtractionScheduler,
      mockMetadataHttpClient: resolvedMockMetadataHttpClient,
      metadataRequestController: resolvedMetadataRequestController,
      googleBooksMetadataClient: resolvedGoogleBooksMetadataClient,
      metadataEnrichmentScheduler: resolvedMetadataEnrichmentScheduler,
      cloudBackupSettingsRepo: resolvedCloudBackupSettingsRepo,
      mockDriveAppDataClient: resolvedMockDriveAppDataClient,
      cloudBackupScheduler: resolvedCloudBackupScheduler,
      coverBackupMetaRepo: resolvedCoverBackupMetaRepo,
      coverBackupScheduler: resolvedCoverBackupScheduler,
    });
  }, [
    resolvedAppBridge,
    resolvedVolumeKeyBridge,
    resolvedMockVolumeKeyBridge,
    resolvedGoogleAuthBridge,
    resolvedMockGoogleAuthAdapter,
    resolvedMockDriveFolderClient,
    resolvedDriveSyncEngine,
    resolvedSeriesRepo,
    resolvedVolumesRepo,
    resolvedBookmarksRepo,
    resolvedCollectionsRepo,
    resolvedDriveSyncMetaRepo,
    resolvedMockDriveSyncClient,
    resolvedCoverExtractionScheduler,
    resolvedMockMetadataHttpClient,
    resolvedMetadataRequestController,
    resolvedGoogleBooksMetadataClient,
    resolvedMetadataEnrichmentScheduler,
    resolvedCloudBackupSettingsRepo,
    resolvedMockDriveAppDataClient,
    resolvedCloudBackupScheduler,
    resolvedCoverBackupMetaRepo,
    resolvedCoverBackupScheduler,
  ]);

  useEffect(() => {
    if (
      resolvedMockGoogleAuthAdapter === undefined ||
      !shouldPersistTestMockAuth()
    ) {
      return undefined;
    }
    return resolvedGoogleAuthBridge.subscribeSession((session) => {
      writePersistedMockAuthSession(
        session !== null
          ? {
              email: session.email,
              accessToken: session.accessToken,
              hasAppDataScope: session.hasAppDataScope,
            }
          : null,
      );
    });
  }, [resolvedGoogleAuthBridge, resolvedMockGoogleAuthAdapter]);

  const contextValue = useMemo<ServiceContextValue>(
    () => ({
      appBridge: resolvedAppBridge,
      volumeKeyBridge: resolvedVolumeKeyBridge,
      createCoordinatorSession: resolvedCreateCoordinatorSession,
      zipIndexCacheRepo: resolvedZipIndexCacheRepo,
      readingProgressRepo: resolvedReadingProgressRepo,
      readerSettingsRepo: resolvedReaderSettingsRepo,
      googleAuthBridge: resolvedGoogleAuthBridge,
      driveSyncRootsRepo: resolvedDriveSyncRootsRepo,
      driveFolderClient: resolvedDriveFolderClient,
      seriesRepo: resolvedSeriesRepo,
      volumesRepo: resolvedVolumesRepo,
      bookmarksRepo: resolvedBookmarksRepo,
      collectionsRepo: resolvedCollectionsRepo,
      driveSyncMetaRepo: resolvedDriveSyncMetaRepo,
      driveSyncClient: resolvedDriveSyncClient,
      driveSyncEngine: resolvedDriveSyncEngine,
      coverExtractionScheduler: resolvedCoverExtractionScheduler,
      metadataSettingsRepo: resolvedMetadataSettingsRepo,
      metadataHttpClient: resolvedMetadataHttpClient,
      metadataRequestController: resolvedMetadataRequestController,
      ndlMetadataClient: resolvedNdlMetadataClient,
      anilistMetadataClient: resolvedAnilistMetadataClient,
      googleBooksMetadataClient: resolvedGoogleBooksMetadataClient,
      metadataEnrichmentScheduler: resolvedMetadataEnrichmentScheduler,
      cloudBackupSettingsRepo: resolvedCloudBackupSettingsRepo,
      driveAppDataClient: resolvedDriveAppDataClient,
      cloudBackupScheduler: resolvedCloudBackupScheduler,
      coverBackupMetaRepo: resolvedCoverBackupMetaRepo,
      coverBackupScheduler: resolvedCoverBackupScheduler,
    }),
    [
      resolvedAppBridge,
      resolvedVolumeKeyBridge,
      resolvedCreateCoordinatorSession,
      resolvedZipIndexCacheRepo,
      resolvedReadingProgressRepo,
      resolvedReaderSettingsRepo,
      resolvedGoogleAuthBridge,
      resolvedDriveSyncRootsRepo,
      resolvedDriveFolderClient,
      resolvedSeriesRepo,
      resolvedVolumesRepo,
      resolvedBookmarksRepo,
      resolvedCollectionsRepo,
      resolvedDriveSyncMetaRepo,
      resolvedDriveSyncClient,
      resolvedDriveSyncEngine,
      resolvedCoverExtractionScheduler,
      resolvedMetadataSettingsRepo,
      resolvedMetadataHttpClient,
      resolvedMetadataRequestController,
      resolvedNdlMetadataClient,
      resolvedAnilistMetadataClient,
      resolvedGoogleBooksMetadataClient,
      resolvedMetadataEnrichmentScheduler,
      resolvedCloudBackupSettingsRepo,
      resolvedDriveAppDataClient,
      resolvedCloudBackupScheduler,
      resolvedCoverBackupMetaRepo,
      resolvedCoverBackupScheduler,
    ],
  );

  return (
    <ServiceContext.Provider value={contextValue}>
      {children}
    </ServiceContext.Provider>
  );
}
