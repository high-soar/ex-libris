import { composeStories } from "@storybook/react";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { type ReactElement } from "react";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  type MockInstance,
  vi,
} from "vitest";
import { ServiceProvider } from "../../app/ServiceProvider";
import { MockMetadataHttpClient } from "../../bridges/http/mockMetadataHttpClient";
import { GoogleAuthError } from "../../bridges/oauth/googleAuthErrors";
import type {
  AuthSessionListener,
  GoogleAuthBridge,
  GoogleAuthSession,
} from "../../bridges/oauth/types";
import {
  createDiagnosticLogger,
  diagnosticLogger,
} from "../../diagnostics/diagnosticLogger";
import type { CoverExtractionScheduler } from "../../engine/cover/types";
import { DriveApiError } from "../../providers/gdrive/driveApiErrors";
import type {
  DriveApiErrorCode,
  DriveFolderClient,
  DriveFolderPage,
  DriveSyncEngine,
} from "../../providers/gdrive/types";
import { MetadataRequestController } from "../../providers/metadata/metadataRequestController";
import type { MetadataEnrichmentScheduler } from "../../providers/metadata/types";
import * as cloudBackupRestoreModule from "../../providers/sync/cloudBackupRestore";
import { CloudBackupError } from "../../providers/sync/cloudBackupErrors";
import type { CoverBackupScheduler } from "../../providers/sync/coverPackTypes";
import type {
  CloudBackupMetadata,
  CloudBackupScheduler,
  DriveAppDataClient,
} from "../../providers/sync/types";
import {
  resetSecretModeState,
  useSecretModeStore,
} from "../../shared/bookshelf/secretModeStore";
import { RouterProvider } from "../../shared/router/RouterProvider";
import { useRouter } from "../../shared/router/routerContext";
import {
  INITIAL_CLOUD_BACKUP_SNAPSHOT,
  resetCloudBackupState,
  useCloudBackupStateStore,
} from "../../shared/sync/cloudBackupStateStore";
import {
  INITIAL_COVER_BACKUP_SNAPSHOT,
  resetCoverBackupState,
  useCoverBackupStateStore,
} from "../../shared/sync/coverBackupStateStore";
import {
  INITIAL_COVER_EXTRACTION_SNAPSHOT,
  resetCoverExtractionState,
} from "../../shared/sync/coverExtractionStateStore";
import {
  resetDriveSyncState,
  useDriveSyncStateStore,
} from "../../shared/sync/driveSyncStateStore";
import {
  INITIAL_METADATA_ENRICHMENT_SNAPSHOT,
  resetMetadataEnrichmentState,
  useMetadataEnrichmentStateStore,
} from "../../shared/sync/metadataEnrichmentStateStore";
import { DEFAULT_READER_SETTINGS } from "../../shared/reader/readerSettings";
import { DEFAULT_READER_INPUT_SETTINGS } from "../../shared/reader/tapZone";
import type {
  ReaderDefaultSettingsBundle,
  ReaderInputSettings,
} from "../../shared/reader/types";
import { resetTestDb } from "../../storage/db";
import type {
  CloudBackupSettings,
  CloudBackupSettingsRepository,
} from "../../storage/repositories/cloudBackupSettingsRepository";
import type { CoverBackupMetaRepository } from "../../storage/repositories/coverBackupMetaRepository";
import type { DriveSyncMetaRepository } from "../../storage/repositories/driveSyncMetaRepository";
import type { DriveSyncRootsRepository } from "../../storage/repositories/driveSyncRootsRepository";
import type { MetadataSettingsRepository } from "../../storage/repositories/metadataSettingsRepository";
import type { ReaderSettingsRepository } from "../../storage/repositories/readerSettingsRepository";
import type { SeriesRepository } from "../../storage/repositories/seriesRepository";
import type { VolumesRepository } from "../../storage/repositories/volumesRepository";
import type { ZipIndexCacheRepository } from "../../storage/repositories/zipIndexCacheRepository";
import {
  getStorageHealthSnapshot,
  resetStorageHealthState,
  useStorageHealthStore,
} from "../../storage/storageHealthStore";
import * as storagePersistenceModule from "../../storage/storagePersistence";
import type { DriveSyncRootRecord } from "../../storage/types";
import { DEFAULT_SHADER_CORRECTION_PARAMS } from "../../webgl/shaderParams";
import type { ReaderSettings } from "../../webgl/types";
import { resetBookshelfUiState } from "../bookshelf/bookshelfUiStateStore";
import { resetReaderNavigationIntent } from "../reader/readerNavigationIntentStore";
import * as AppInfoSectionModule from "./AppInfoSection";
import * as CloudBackupRestoreModalModule from "./CloudBackupRestoreModal";
import * as CloudBackupSectionModule from "./CloudBackupSection";
import * as CoverBackupDeleteModalModule from "./CoverBackupDeleteModal";
import * as CoverExtractionSectionModule from "./CoverExtractionSection";
import * as DiagnosticsSectionModule from "./DiagnosticsSection";
import * as DriveFolderPickerModalModule from "./DriveFolderPickerModal";
import * as DriveSyncExecutionSectionModule from "./DriveSyncExecutionSection";
import * as DriveSyncRootsSectionModule from "./DriveSyncRootsSection";
import * as GoogleAccountSectionModule from "./GoogleAccountSection";
import * as MetadataProviderSectionModule from "./MetadataProviderSection";
import * as ReaderDefaultSettingsSectionModule from "./ReaderDefaultSettingsSection";
import * as SettingsHeaderModule from "./SettingsHeader";
import { SettingsPage, type SettingsPageProps } from "./SettingsPage";
import * as stories from "./SettingsPage.stories";
import {
  resetSettingsNavigationIntent,
  useSettingsNavigationIntentStore,
} from "./settingsNavigationIntentStore";
import * as StorageCacheClearModalModule from "./StorageCacheClearModal";
import * as StorageDiagnosticsSectionModule from "./StorageDiagnosticsSection";

const {
  Unlinked,
  AuthProcessing,
  ConnectedWithRoots,
  Syncing,
  FolderPickerOpen,
  ErrorState,
  WingSettingsEditing,
  WithSecretWingVisible,
  ReaderDefaultSettingsConfigured,
  StorageCacheClearModalOpen,
  StorageDatabaseError,
  CloudBackupRestoreJumpAndList,
  CloudBackupRestoreModalOpen,
  CoverBackupRestoringAndSyncing,
  CoverBackupDeleteModalOpen,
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

function createSampleRoot(
  overrides: Partial<DriveSyncRootRecord> = {},
): DriveSyncRootRecord {
  return {
    folderId: "folder-comics",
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
    signIn: vi.fn(async () => ({
      email: "reader@example.com",
      accessToken: "ya29.signed-in",
      expiresAt: Date.now() + 3_600_000,
      hasAppDataScope: true,
    })),
    authorizeAppDataScope: vi.fn(async () => ({
      email: "reader@example.com",
      accessToken: "ya29.signed-in",
      expiresAt: Date.now() + 3_600_000,
      hasAppDataScope: true,
    })),
    signOut: vi.fn(async () => undefined),
    getValidAccessToken: vi.fn(async () => "ya29.valid"),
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

function createMockSyncRootsRepo(
  overrides: Partial<DriveSyncRootsRepository> = {},
): DriveSyncRootsRepository {
  return {
    listActive: vi.fn(async () => []),
    countEnabled: vi.fn(async () => 0),
    upsertRoot: vi.fn(async (input) =>
      createSampleRoot({
        folderId: input.folderId,
        folderName: input.folderName,
      }),
    ),
    setEnabled: vi.fn(async (folderId, enabled) =>
      createSampleRoot({ folderId, enabled: enabled ? 1 : 0 }),
    ),
    setMetadataFetchEnabled: vi.fn(async (folderId, enabled) =>
      createSampleRoot({ folderId, metadataFetchEnabled: enabled ? 1 : 0 }),
    ),
    setSecret: vi.fn(async (folderId, isSecret) =>
      createSampleRoot({
        folderId,
        isSecret: isSecret ? 1 : 0,
        ...(isSecret ? { metadataFetchEnabled: 0 } : {}),
      }),
    ),
    updateWingSettings: vi.fn(async (folderId, input) =>
      createSampleRoot({
        folderId,
        displayName: input.displayName,
        iconPreset: input.iconPreset,
        themePreset: input.themePreset,
      }),
    ),
    removeRoot: vi.fn(async () => undefined),
    ...overrides,
  };
}

function createMockDriveFolderClient(
  overrides: Partial<DriveFolderClient> = {},
): DriveFolderClient {
  return {
    resolveFolderById: vi.fn(async (folderId) => ({
      id: folderId,
      name: `Folder-${folderId}`,
    })),
    listChildFolders: vi.fn(async () => ({
      folders: [],
      nextPageToken: null,
    })),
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
      upsertedVolumes: 3,
      trashedVolumes: 0,
      invalidatedZipCaches: 0,
      syncedAt: Date.UTC(2026, 10, 25, 12, 30, 0),
    })),
    ...overrides,
  };
}

function createMockCoverExtractionScheduler(
  overrides: Partial<CoverExtractionScheduler> = {},
): CoverExtractionScheduler {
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
    subscribeVolumeUpdated: vi.fn(() => () => undefined),
    resetForTest: vi.fn(async () => undefined),
    dispose: vi.fn(),
    ...overrides,
  };
}

function createMockMetadataEnrichmentScheduler(
  overrides: Partial<MetadataEnrichmentScheduler> = {},
): MetadataEnrichmentScheduler {
  return {
    syncQueue: vi.fn(async () => undefined),
    pause: vi.fn(),
    resume: vi.fn(),
    retryNotFoundMetadata: vi.fn(async () => 0),
    getSnapshot: vi.fn(() => INITIAL_METADATA_ENRICHMENT_SNAPSHOT),
    subscribeProgress: vi.fn(() => () => undefined),
    subscribeSeriesUpdated: vi.fn(() => () => undefined),
    resetForTest: vi.fn(async () => undefined),
    dispose: vi.fn(),
    ...overrides,
  };
}

function createMockMetadataSettingsRepo(
  overrides: Partial<MetadataSettingsRepository> = {},
): MetadataSettingsRepository {
  return {
    getSettings: vi.fn(async () => ({ googleBooksApiKey: null })),
    saveGoogleBooksApiKey: vi.fn(async (apiKey) => ({
      googleBooksApiKey:
        apiKey !== null && apiKey.trim() !== "" ? apiKey.trim() : null,
    })),
    clearGoogleBooksApiKey: vi.fn(async () => ({ googleBooksApiKey: null })),
    ...overrides,
  };
}

function createMockReaderSettingsRepo(
  overrides: Partial<ReaderSettingsRepository> = {},
): ReaderSettingsRepository {
  return {
    getDefaultSettingsBundle: vi.fn(async () => ({
      settings: DEFAULT_READER_SETTINGS,
      input: DEFAULT_READER_INPUT_SETTINGS,
    })),
    saveDefaultSettingsBundle: vi.fn(async (bundle) => bundle),
    getDefaultSettings: vi.fn(async () => DEFAULT_READER_SETTINGS),
    saveDefaultSettings: vi.fn(async (settings) => settings),
    getInputSettings: vi.fn(async () => DEFAULT_READER_INPUT_SETTINGS),
    saveInputSettings: vi.fn(async (input) => input),
    getShaderDefaults: vi.fn(async () => DEFAULT_READER_SETTINGS.shader),
    saveShaderDefaults: vi.fn(async (params) => params),
    ...overrides,
  };
}

function createMockSeriesRepo(
  overrides: Partial<SeriesRepository> = {},
): SeriesRepository {
  return {
    getById: vi.fn(async () => null),
    listActive: vi.fn(async () => []),
    findOrCreateByParsedTitle: vi.fn(async () => {
      throw new Error("not implemented");
    }),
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
    upsertFromDriveSync: vi.fn(async () => {
      throw new Error("not implemented");
    }),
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

function createMockZipIndexCacheRepo(
  overrides: Partial<ZipIndexCacheRepository> = {},
): ZipIndexCacheRepository {
  return {
    get: vi.fn(async () => null),
    put: vi.fn(async () => undefined),
    delete: vi.fn(async () => undefined),
    clearAll: vi.fn(async () => 0),
    ...overrides,
  };
}

function createMockCloudBackupSettingsRepo(
  overrides: Partial<CloudBackupSettingsRepository> = {},
): CloudBackupSettingsRepository {
  const base: CloudBackupSettings = {
    autoBackupEnabled: true,
    includeSecretWings: true,
    coverBackupEnabled: true,
    lastSuccessAt: null,
    lastSuccessKind: null,
    lastSuccessByteSize: null,
    lastSuccessContentHash: null,
    lastSuccessCounts: null,
    lastCoverBackupAt: null,
    lastCoverBackupCount: null,
    lastCoverBackupBytes: null,
  };
  return {
    getSettings: vi.fn(async () => ({ ...base })),
    setAutoBackupEnabled: vi.fn(async (enabled) => ({
      ...base,
      autoBackupEnabled: enabled,
    })),
    setIncludeSecretWings: vi.fn(async (enabled) => ({
      ...base,
      includeSecretWings: enabled,
    })),
    setCoverBackupEnabled: vi.fn(async (enabled) => ({
      ...base,
      coverBackupEnabled: enabled,
    })),
    recordBackupSuccess: vi.fn(async (input) => ({
      ...base,
      ...input,
    })),
    clearLastBackupSuccess: vi.fn(async () => ({ ...base })),
    recordCoverBackupSuccess: vi.fn(async (input) => ({
      ...base,
      ...input,
    })),
    clearLastCoverBackupSuccess: vi.fn(async () => ({ ...base })),
    ...overrides,
  };
}

function createMockCloudBackupScheduler(
  overrides: Partial<CloudBackupScheduler> = {},
): CloudBackupScheduler {
  return {
    getSnapshot: vi.fn(() => INITIAL_CLOUD_BACKUP_SNAPSHOT),
    subscribeProgress: vi.fn(() => () => undefined),
    pause: vi.fn(),
    resume: vi.fn(),
    requestAutoBackup: vi.fn(),
    notifyDataChanged: vi.fn(),
    runManualBackup: vi.fn(async () => ({ status: "aborted" as const })),
    dispose: vi.fn(),
    resetForTest: vi.fn(async () => undefined),
    waitForIdle: vi.fn(async () => undefined),
    applyRestoredBaseline: vi.fn(async () => undefined),
    clearLastSuccess: vi.fn(async () => undefined),
    ...overrides,
  };
}

function createMockDriveAppDataClient(
  overrides: Partial<DriveAppDataClient> = {},
): DriveAppDataClient {
  return {
    listBackups: vi.fn(async () => []),
    uploadBackup: vi.fn(),
    downloadBackup: vi.fn(async () => new Uint8Array()),
    deleteBackup: vi.fn(async () => undefined),
    listCoverFiles: vi.fn(async () => []),
    uploadCoverFile: vi.fn(),
    downloadCoverFile: vi.fn(async () => new Uint8Array()),
    deleteCoverFile: vi.fn(async () => undefined),
    ...overrides,
  };
}

function createMockCoverBackupMetaRepo(
  overrides: Partial<CoverBackupMetaRepository> = {},
): CoverBackupMetaRepository {
  return {
    getLocalManifestCache: vi.fn(async () => null),
    saveLocalManifestCache: vi.fn(async (cache) => cache),
    setBucketManifestCache: vi.fn(async () => null),
    clearLocalManifestCache: vi.fn(async () => undefined),
    getPendingCoverRestore: vi.fn(async () => null),
    savePendingCoverRestore: vi.fn(async (state) => state),
    clearPendingCoverRestore: vi.fn(async () => undefined),
    clearAllForAccountChange: vi.fn(async () => undefined),
    ...overrides,
  };
}

function createMockCoverBackupScheduler(
  overrides: Partial<CoverBackupScheduler> = {},
): CoverBackupScheduler {
  return {
    getSnapshot: vi.fn(() => INITIAL_COVER_BACKUP_SNAPSHOT),
    subscribeProgress: vi.fn(() => () => undefined),
    pause: vi.fn(),
    resume: vi.fn(),
    setViewportVolumeIds: vi.fn(),
    notifyCoversChanged: vi.fn(),
    startManualUpload: vi.fn(),
    schedulePostMetaRestore: vi.fn(async () => undefined),
    startManualRestore: vi.fn(),
    cancelActiveOperation: vi.fn(async () => undefined),
    clearPendingRestore: vi.fn(async () => undefined),
    deleteAllCloudCovers: vi.fn(async () => ({ deletedFiles: 0 })),
    hydrateAndResume: vi.fn(async () => undefined),
    waitForIdle: vi.fn(async () => undefined),
    clearLocalStateForAccountChange: vi.fn(async () => undefined),
    resetForTest: vi.fn(async () => undefined),
    dispose: vi.fn(),
    ...overrides,
  };
}

describe("SettingsPage", () => {
  const originalClipboardDescriptor = Object.getOwnPropertyDescriptor(
    navigator,
    "clipboard",
  );
  const originalUrl = `${window.location.pathname}${window.location.search}${window.location.hash}`;

  let headerSpy: MockInstance<typeof SettingsHeaderModule.SettingsHeader>;
  let accountSpy: MockInstance<
    typeof GoogleAccountSectionModule.GoogleAccountSection
  >;
  let syncRootsSpy: MockInstance<
    typeof DriveSyncRootsSectionModule.DriveSyncRootsSection
  >;
  let syncExecSpy: MockInstance<
    typeof DriveSyncExecutionSectionModule.DriveSyncExecutionSection
  >;
  let coverExtractionSpy: MockInstance<
    typeof CoverExtractionSectionModule.CoverExtractionSection
  >;
  let metadataProviderSpy: MockInstance<
    typeof MetadataProviderSectionModule.MetadataProviderSection
  >;
  let readerDefaultSettingsSpy: MockInstance<
    typeof ReaderDefaultSettingsSectionModule.ReaderDefaultSettingsSection
  >;
  let storageDiagnosticsSpy: MockInstance<
    typeof StorageDiagnosticsSectionModule.StorageDiagnosticsSection
  >;
  let cloudBackupSpy: MockInstance<
    typeof CloudBackupSectionModule.CloudBackupSection
  >;
  let cloudBackupRestoreModalSpy: MockInstance<
    typeof CloudBackupRestoreModalModule.CloudBackupRestoreModal
  >;
  let coverBackupDeleteModalSpy: MockInstance<
    typeof CoverBackupDeleteModalModule.CoverBackupDeleteModal
  >;
  let storageCacheClearModalSpy: MockInstance<
    typeof StorageCacheClearModalModule.StorageCacheClearModal
  >;
  let pickerSpy: MockInstance<
    typeof DriveFolderPickerModalModule.DriveFolderPickerModal
  >;
  let diagnosticsSpy: MockInstance<
    typeof DiagnosticsSectionModule.DiagnosticsSection
  >;
  let appInfoSpy: MockInstance<typeof AppInfoSectionModule.AppInfoSection>;
  let refreshStorageDiagnosticsSpy: MockInstance<
    typeof storagePersistenceModule.refreshStorageDiagnostics
  >;

  beforeEach(async () => {
    await resetTestDb();
    diagnosticLogger.clear();
    resetDriveSyncState();
    resetCoverExtractionState();
    resetMetadataEnrichmentState();
    resetSecretModeState();
    resetStorageHealthState();
    resetCloudBackupState();
    resetCoverBackupState();
    resetSettingsNavigationIntent();
    resetBookshelfUiState();
    resetReaderNavigationIntent();
    window.history.replaceState(null, "", "/settings");
    refreshStorageDiagnosticsSpy = vi
      .spyOn(storagePersistenceModule, "refreshStorageDiagnostics")
      .mockImplementation(async (options) => {
        if (options?.isStillActive && !options.isStillActive()) {
          return null;
        }
        return getStorageHealthSnapshot();
      });
    headerSpy = vi
      .spyOn(SettingsHeaderModule, "SettingsHeader")
      .mockImplementation(() => null);
    accountSpy = vi
      .spyOn(GoogleAccountSectionModule, "GoogleAccountSection")
      .mockImplementation(() => null);
    syncRootsSpy = vi
      .spyOn(DriveSyncRootsSectionModule, "DriveSyncRootsSection")
      .mockImplementation(() => null);
    syncExecSpy = vi
      .spyOn(DriveSyncExecutionSectionModule, "DriveSyncExecutionSection")
      .mockImplementation(() => null);
    coverExtractionSpy = vi
      .spyOn(CoverExtractionSectionModule, "CoverExtractionSection")
      .mockImplementation(() => null);
    metadataProviderSpy = vi
      .spyOn(MetadataProviderSectionModule, "MetadataProviderSection")
      .mockImplementation(() => null);
    readerDefaultSettingsSpy = vi
      .spyOn(ReaderDefaultSettingsSectionModule, "ReaderDefaultSettingsSection")
      .mockImplementation(() => null);
    storageDiagnosticsSpy = vi
      .spyOn(StorageDiagnosticsSectionModule, "StorageDiagnosticsSection")
      .mockImplementation(() => null);
    cloudBackupSpy = vi
      .spyOn(CloudBackupSectionModule, "CloudBackupSection")
      .mockImplementation(() => null);
    cloudBackupRestoreModalSpy = vi
      .spyOn(CloudBackupRestoreModalModule, "CloudBackupRestoreModal")
      .mockImplementation(() => null);
    coverBackupDeleteModalSpy = vi
      .spyOn(CoverBackupDeleteModalModule, "CoverBackupDeleteModal")
      .mockImplementation(() => null);
    storageCacheClearModalSpy = vi
      .spyOn(StorageCacheClearModalModule, "StorageCacheClearModal")
      .mockImplementation(() => null);
    pickerSpy = vi
      .spyOn(DriveFolderPickerModalModule, "DriveFolderPickerModal")
      .mockImplementation(() => null);
    diagnosticsSpy = vi
      .spyOn(DiagnosticsSectionModule, "DiagnosticsSection")
      .mockImplementation(() => null);
    appInfoSpy = vi
      .spyOn(AppInfoSectionModule, "AppInfoSection")
      .mockImplementation(() => null);
  });

  afterEach(async () => {
    cleanup();
    vi.restoreAllMocks();
    await resetTestDb();
    resetDriveSyncState();
    resetCoverExtractionState();
    resetMetadataEnrichmentState();
    resetStorageHealthState();
    resetCloudBackupState();
    resetCoverBackupState();
    resetSettingsNavigationIntent();
    resetBookshelfUiState();
    resetReaderNavigationIntent();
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

  const getHeaderProps = (): SettingsHeaderModule.SettingsHeaderProps => {
    const call = headerSpy.mock.calls.at(-1);
    expect(call).toBeDefined();
    return call![0] as SettingsHeaderModule.SettingsHeaderProps;
  };

  const getAccountProps =
    (): GoogleAccountSectionModule.GoogleAccountSectionProps => {
      const call = accountSpy.mock.calls.at(-1);
      expect(call).toBeDefined();
      return call![0] as GoogleAccountSectionModule.GoogleAccountSectionProps;
    };

  const getSyncRootsProps =
    (): DriveSyncRootsSectionModule.DriveSyncRootsSectionProps => {
      const call = syncRootsSpy.mock.calls.at(-1);
      expect(call).toBeDefined();
      return call![0] as DriveSyncRootsSectionModule.DriveSyncRootsSectionProps;
    };

  const getSyncExecProps =
    (): DriveSyncExecutionSectionModule.DriveSyncExecutionSectionProps => {
      const call = syncExecSpy.mock.calls.at(-1);
      expect(call).toBeDefined();
      return call![0] as DriveSyncExecutionSectionModule.DriveSyncExecutionSectionProps;
    };

  const getCoverExtractionProps =
    (): CoverExtractionSectionModule.CoverExtractionSectionProps => {
      const call = coverExtractionSpy.mock.calls.at(-1);
      expect(call).toBeDefined();
      return call![0] as CoverExtractionSectionModule.CoverExtractionSectionProps;
    };

  const getMetadataProviderProps =
    (): MetadataProviderSectionModule.MetadataProviderSectionProps => {
      const call = metadataProviderSpy.mock.calls.at(-1);
      expect(call).toBeDefined();
      return call![0] as MetadataProviderSectionModule.MetadataProviderSectionProps;
    };

  const getReaderDefaultSettingsProps =
    (): ReaderDefaultSettingsSectionModule.ReaderDefaultSettingsSectionProps => {
      const call = readerDefaultSettingsSpy.mock.calls.at(-1);
      expect(call).toBeDefined();
      return call![0] as ReaderDefaultSettingsSectionModule.ReaderDefaultSettingsSectionProps;
    };

  const getStorageDiagnosticsProps =
    (): StorageDiagnosticsSectionModule.StorageDiagnosticsSectionProps => {
      const call = storageDiagnosticsSpy.mock.calls.at(-1);
      expect(call).toBeDefined();
      return call![0] as StorageDiagnosticsSectionModule.StorageDiagnosticsSectionProps;
    };

  const getCloudBackupProps =
    (): CloudBackupSectionModule.CloudBackupSectionProps => {
      const call = cloudBackupSpy.mock.calls.at(-1);
      expect(call).toBeDefined();
      return call![0] as CloudBackupSectionModule.CloudBackupSectionProps;
    };

  const getCloudBackupRestoreModalProps =
    (): CloudBackupRestoreModalModule.CloudBackupRestoreModalProps => {
      const call = cloudBackupRestoreModalSpy.mock.calls.at(-1);
      expect(call).toBeDefined();
      return call![0] as CloudBackupRestoreModalModule.CloudBackupRestoreModalProps;
    };

  const getCoverBackupDeleteModalProps =
    (): CoverBackupDeleteModalModule.CoverBackupDeleteModalProps => {
      const call = coverBackupDeleteModalSpy.mock.calls.at(-1);
      expect(call).toBeDefined();
      return call![0] as CoverBackupDeleteModalModule.CoverBackupDeleteModalProps;
    };

  const getStorageCacheClearModalProps =
    (): StorageCacheClearModalModule.StorageCacheClearModalProps => {
      const call = storageCacheClearModalSpy.mock.calls.at(-1);
      expect(call).toBeDefined();
      return call![0] as StorageCacheClearModalModule.StorageCacheClearModalProps;
    };

  const getPickerProps =
    (): DriveFolderPickerModalModule.DriveFolderPickerModalProps => {
      const call = pickerSpy.mock.calls.at(-1);
      expect(call).toBeDefined();
      return call![0] as DriveFolderPickerModalModule.DriveFolderPickerModalProps;
    };

  const getDiagnosticsProps =
    (): DiagnosticsSectionModule.DiagnosticsSectionProps => {
      const call = diagnosticsSpy.mock.calls.at(-1);
      expect(call).toBeDefined();
      return call![0] as DiagnosticsSectionModule.DiagnosticsSectionProps;
    };

  async function renderAndFlush(element: ReactElement) {
    let rendered!: ReturnType<typeof render>;
    await act(async () => {
      rendered = render(element);
      await flushMicrotasks();
    });
    return rendered;
  }

  async function renderSettings(
    deps: {
      readonly authBridge?: GoogleAuthBridge;
      readonly syncRootsRepo?: DriveSyncRootsRepository;
      readonly seriesRepo?: SeriesRepository;
      readonly volumesRepo?: VolumesRepository;
      readonly zipIndexCacheRepo?: ZipIndexCacheRepository;
      readonly folderClient?: DriveFolderClient;
      readonly syncMetaRepo?: DriveSyncMetaRepository;
      readonly syncEngine?: DriveSyncEngine;
      readonly coverExtractionScheduler?: CoverExtractionScheduler;
      readonly metadataRequestController?: MetadataRequestController;
      readonly metadataEnrichmentScheduler?: MetadataEnrichmentScheduler;
      readonly metadataSettingsRepo?: MetadataSettingsRepository;
      readonly readerSettingsRepo?: ReaderSettingsRepository;
      readonly cloudBackupSettingsRepo?: CloudBackupSettingsRepository;
      readonly driveAppDataClient?: DriveAppDataClient;
      readonly cloudBackupScheduler?: CloudBackupScheduler;
      readonly coverBackupMetaRepo?: CoverBackupMetaRepository;
      readonly coverBackupScheduler?: CoverBackupScheduler;
      readonly initialPath?: string;
      readonly routerProbe?: (blocked: boolean) => void;
    } = {},
    props: SettingsPageProps = {},
  ) {
    function RouterObserver() {
      const { isBackBlocked } = useRouter();
      deps.routerProbe?.(isBackBlocked);
      return null;
    }

    return renderAndFlush(
      <ServiceProvider
        googleAuthBridge={deps.authBridge ?? createMockGoogleAuthBridge()}
        driveSyncRootsRepo={deps.syncRootsRepo ?? createMockSyncRootsRepo()}
        seriesRepo={deps.seriesRepo ?? createMockSeriesRepo()}
        volumesRepo={deps.volumesRepo ?? createMockVolumesRepo()}
        zipIndexCacheRepo={
          deps.zipIndexCacheRepo ?? createMockZipIndexCacheRepo()
        }
        driveFolderClient={deps.folderClient ?? createMockDriveFolderClient()}
        driveSyncMetaRepo={deps.syncMetaRepo ?? createMockDriveSyncMetaRepo()}
        driveSyncEngine={deps.syncEngine ?? createMockDriveSyncEngine()}
        coverExtractionScheduler={
          deps.coverExtractionScheduler ?? createMockCoverExtractionScheduler()
        }
        metadataRequestController={deps.metadataRequestController}
        metadataEnrichmentScheduler={
          deps.metadataEnrichmentScheduler ??
          createMockMetadataEnrichmentScheduler()
        }
        metadataSettingsRepo={
          deps.metadataSettingsRepo ?? createMockMetadataSettingsRepo()
        }
        readerSettingsRepo={
          deps.readerSettingsRepo ?? createMockReaderSettingsRepo()
        }
        cloudBackupSettingsRepo={
          deps.cloudBackupSettingsRepo ?? createMockCloudBackupSettingsRepo()
        }
        driveAppDataClient={
          deps.driveAppDataClient ?? createMockDriveAppDataClient()
        }
        cloudBackupScheduler={
          deps.cloudBackupScheduler ?? createMockCloudBackupScheduler()
        }
        coverBackupMetaRepo={
          deps.coverBackupMetaRepo ?? createMockCoverBackupMetaRepo()
        }
        coverBackupScheduler={
          deps.coverBackupScheduler ?? createMockCoverBackupScheduler()
        }
      >
        <RouterProvider initialPath={deps.initialPath ?? "/settings"}>
          <RouterObserver />
          <SettingsPage {...props} />
        </RouterProvider>
      </ServiceProvider>,
    );
  }

  it("マウント時にwindow.scrollTo(0, 0)を呼び出して前画面のスクロール引き継ぎを防ぐこと (TR-03)", async () => {
    const scrollToSpy = vi.spyOn(window, "scrollTo");
    await renderSettings();
    expect(scrollToSpy).toHaveBeenCalledWith(0, 0);
  });

  it("全Storybookストーリーを描画し6つの直下子コンポーネントへPropsを正しく配線すること (AC-ST-07, AC-ST-08)", async () => {
    const { unmount: u1 } = await renderAndFlush(<Unlinked />);
    expect(screen.getByTestId("settings-main-content")).not.toHaveAttribute(
      "inert",
    );
    expect(getHeaderProps()).toEqual({
      isBackBlocked: false,
      onBack: expect.any(Function),
    });
    expect(getAccountProps()).toMatchObject({
      status: "unlinked",
      email: null,
      errorMessage: null,
    });
    expect(getSyncRootsProps()).toMatchObject({
      roots: [],
      isConnected: false,
      folderInput: "",
      isSubmitting: false,
      errorMessage: null,
    });
    expect(getPickerProps()).toMatchObject({
      isOpen: false,
    });
    expect(getSyncRootsProps().openFolderPickerButtonRef).toBeDefined();
    expect(getPickerProps().fallbackFocusRef).toBe(
      getSyncRootsProps().openFolderPickerButtonRef,
    );
    expect(getDiagnosticsProps().entries).toHaveLength(3);
    expect(appInfoSpy).toHaveBeenCalled();
    u1();

    const { unmount: u2 } = await renderAndFlush(<AuthProcessing />);
    expect(getHeaderProps().isBackBlocked).toBe(true);
    expect(getAccountProps().status).toBe("signing-in");
    u2();

    const { unmount: u3 } = await renderAndFlush(<ConnectedWithRoots />);
    expect(getAccountProps()).toMatchObject({
      status: "connected",
      email: "reader@example.com",
    });
    expect(getSyncRootsProps().roots).toHaveLength(2);
    expect(getSyncRootsProps().isConnected).toBe(true);
    expect(getDiagnosticsProps().copyStatus).toBe("copied");
    u3();

    const { unmount: u4 } = await renderAndFlush(<FolderPickerOpen />);
    expect(screen.getByTestId("settings-main-content")).toHaveAttribute(
      "inert",
    );
    expect(getPickerProps()).toMatchObject({
      isOpen: true,
      breadcrumbs: [
        { id: "root", name: "マイドライブ" },
        { id: "mock-folder-comics", name: "Comics" },
      ],
      nextPageToken: "next-page-token-2",
    });
    expect(getPickerProps().folders).toHaveLength(2);
    u4();

    const { unmount: u5 } = await renderAndFlush(<ErrorState />);
    expect(getAccountProps().errorMessage).toContain("通信に失敗");
    expect(getSyncRootsProps().errorMessage).toContain("マイドライブ直下");
    expect(getDiagnosticsProps().copyStatus).toBe("failed");
    u5();

    await renderSettings(
      {},
      {
        initialSnapshot: {
          authState: {
            status: "unlinked",
            email: null,
            errorMessage: null,
          },
          syncRoots: [],
        },
      },
    );
    expect(getDiagnosticsProps().entries).toEqual([]);
  });

  it("初期マウント時にcachedSession/getSession/listActiveを解決し、非同期競合や失敗時は安全フォールバックすること (AC-ST-01, AC-ST-04)", async () => {
    const cachedSession: GoogleAuthSession = {
      email: "cached@example.com",
      accessToken: "ya29.cached",
      expiresAt: Date.now() + 3_600_000,
      hasAppDataScope: true,
    };
    const rootA = createSampleRoot({ folderId: "f-a", folderName: "Manga A" });

    // 1. getCachedSession ヒット時は getSession() を呼ばず connected 初期化
    const cachedAuth = createMockGoogleAuthBridge({
      getCachedSession: vi.fn(() => cachedSession),
    });
    const repoOk = createMockSyncRootsRepo({
      listActive: vi.fn(async () => [rootA]),
    });
    const logger1 = createDiagnosticLogger(20);
    const { unmount: u1 } = await renderSettings(
      { authBridge: cachedAuth, syncRootsRepo: repoOk },
      { logger: logger1 },
    );
    expect(cachedAuth.getSession).not.toHaveBeenCalled();
    expect(getAccountProps()).toMatchObject({
      status: "connected",
      email: "cached@example.com",
    });
    expect(getSyncRootsProps().roots).toEqual([rootA]);

    // subscribeSession で null / 新セッションへ追従
    act(() => {
      cachedAuth.emitSession(null);
    });
    expect(getAccountProps().status).toBe("unlinked");
    act(() => {
      cachedAuth.emitSession({
        email: "next@example.com",
        accessToken: "ya29.next",
        expiresAt: Date.now() + 3_600_000,
        hasAppDataScope: true,
      });
    });
    expect(getAccountProps()).toMatchObject({
      status: "connected",
      email: "next@example.com",
    });
    u1();

    // 2. getCachedSession null -> getSession() 復元成功 & null 解決
    const asyncAuth = createMockGoogleAuthBridge({
      getSession: vi.fn(async () => cachedSession),
    });
    const { unmount: u2 } = await renderSettings({ authBridge: asyncAuth });
    expect(getAccountProps()).toMatchObject({
      status: "connected",
      email: "cached@example.com",
    });
    u2();

    // 3. getSession() 失敗 & listActive() 失敗時は警告ログ記録＋安全表示
    const logger3 = createDiagnosticLogger(20);
    const failAuth = createMockGoogleAuthBridge({
      getSession: vi.fn(async () => {
        throw new Error("restore err");
      }),
    });
    const failRepo = createMockSyncRootsRepo({
      listActive: vi.fn(async () => {
        throw "raw listActive err";
      }),
    });
    const { unmount: u3 } = await renderSettings(
      { authBridge: failAuth, syncRootsRepo: failRepo },
      { logger: logger3 },
    );
    expect(getAccountProps().status).toBe("unlinked");
    expect(getSyncRootsProps().errorMessage).toBe(
      "登録済みルートフォルダの読み込みに失敗しました。",
    );
    expect(logger3.getEntries().length).toBeGreaterThanOrEqual(2);
    u3();

    // 4. getSession() / listActive() 完了前のアンマウント・操作競合時は古い結果を破棄
    const getSessionDeferred = createDeferred<GoogleAuthSession | null>();
    const listActiveDeferred = createDeferred<readonly DriveSyncRootRecord[]>();
    const logger4 = createDiagnosticLogger(20);
    const staleAuth = createMockGoogleAuthBridge({
      getSession: vi.fn(() => getSessionDeferred.promise),
    });
    const staleRepo = createMockSyncRootsRepo({
      listActive: vi.fn(() => listActiveDeferred.promise),
    });

    const { unmount: u4 } = render(
      <ServiceProvider
        googleAuthBridge={staleAuth}
        driveSyncRootsRepo={staleRepo}
      >
        <RouterProvider initialPath="/settings">
          <SettingsPage logger={logger4} />
        </RouterProvider>
      </ServiceProvider>,
    );
    // signIn 開始で authFlowEpoch を進めた後に遅延 getSession が解決しても上書きしない
    const signInDeferred = createDeferred<GoogleAuthSession>();
    vi.mocked(staleAuth.signIn).mockImplementationOnce(
      () => signInDeferred.promise,
    );
    act(() => {
      getAccountProps().onSignIn();
    });
    await act(async () => {
      getSessionDeferred.resolve(cachedSession);
      await flushMicrotasks();
    });
    expect(getAccountProps().status).toBe("signing-in");

    u4();
    await act(async () => {
      signInDeferred.resolve(cachedSession);
      listActiveDeferred.resolve([rootA]);
      await flushMicrotasks();
    });

    // reject のアンマウント後破棄
    const getSessionRejectDeferred = createDeferred<GoogleAuthSession | null>();
    const listActiveRejectDeferred =
      createDeferred<readonly DriveSyncRootRecord[]>();
    const logger5 = createDiagnosticLogger(20);
    const staleAuth2 = createMockGoogleAuthBridge({
      getSession: vi.fn(() => getSessionRejectDeferred.promise),
    });
    const staleRepo2 = createMockSyncRootsRepo({
      listActive: vi.fn(() => listActiveRejectDeferred.promise),
    });
    const { unmount: u5 } = render(
      <ServiceProvider
        googleAuthBridge={staleAuth2}
        driveSyncRootsRepo={staleRepo2}
      >
        <RouterProvider initialPath="/settings">
          <SettingsPage logger={logger5} />
        </RouterProvider>
      </ServiceProvider>,
    );
    u5();
    await act(async () => {
      getSessionRejectDeferred.reject(new Error("late restore err"));
      listActiveRejectDeferred.reject(new Error("late list err"));
      await flushMicrotasks();
    });
    expect(logger5.getEntries()).toEqual([]);
  });

  it("Googleログイン/ログアウトのSingle-Flight・AUTH_CANCELLED無言復帰・各種エラー・ログアウト時ルート保持と戻るブロック同期が動作すること (AC-ST-01, AC-ST-04, AC-ST-06)", async () => {
    const blockedStates: boolean[] = [];
    const rootExisting = createSampleRoot();
    let cachedSession: GoogleAuthSession | null = null;
    const authBridge = createMockGoogleAuthBridge({
      getCachedSession: vi.fn(() => cachedSession),
    });
    const syncRootsRepo = createMockSyncRootsRepo({
      listActive: vi.fn(async () => [rootExisting]),
    });
    const logger = createDiagnosticLogger(20);

    const { rerender } = await renderSettings(
      {
        authBridge,
        syncRootsRepo,
        routerProbe: (b) => blockedStates.push(b),
      },
      { logger },
    );

    // 1. サインイン中: Single-Flight & isBackBlocked=true
    const signInDeferred = createDeferred<GoogleAuthSession>();
    vi.mocked(authBridge.signIn).mockImplementationOnce(
      () => signInDeferred.promise,
    );
    act(() => {
      getAccountProps().onSignIn();
      getAccountProps().onSignIn(); // 2回目はブロック
    });
    expect(authBridge.signIn).toHaveBeenCalledTimes(1);
    expect(getAccountProps().status).toBe("signing-in");
    expect(getHeaderProps().isBackBlocked).toBe(true);
    expect(blockedStates.at(-1)).toBe(true);

    // サインイン中に signOut 呼び出しもブロック
    act(() => {
      getAccountProps().onSignOut();
    });
    expect(authBridge.signOut).not.toHaveBeenCalled();

    const loggedInSession: GoogleAuthSession = {
      email: "reader@example.com",
      accessToken: "ya29.secret-login-token",
      expiresAt: Date.now() + 3_600_000,
      hasAppDataScope: true,
    };
    cachedSession = loggedInSession;
    await act(async () => {
      signInDeferred.resolve(loggedInSession);
      await flushMicrotasks();
    });
    expect(getAccountProps()).toMatchObject({
      status: "connected",
      email: "reader@example.com",
      errorMessage: null,
    });
    expect(getHeaderProps().isBackBlocked).toBe(false);
    expect(blockedStates.at(-1)).toBe(false);

    // 2. サインアウト中: subscribeSession による即 unlinked 化を抑止し、完了後も driveSyncRoots は保持
    const signOutDeferred = createDeferred<void>();
    vi.mocked(authBridge.signOut).mockImplementationOnce(
      () => signOutDeferred.promise,
    );
    act(() => {
      getAccountProps().onSignOut();
      authBridge.emitSession(null);
    });
    expect(getAccountProps().status).toBe("signing-out");
    expect(getHeaderProps().isBackBlocked).toBe(true);

    cachedSession = null;
    await act(async () => {
      signOutDeferred.resolve(undefined);
      await flushMicrotasks();
    });
    expect(getAccountProps().status).toBe("unlinked");
    expect(getSyncRootsProps().roots).toEqual([rootExisting]);
    expect(getHeaderProps().isBackBlocked).toBe(false);

    // 3. AUTH_CANCELLED -> 破壊的エラーアラートを出さず未連携維持
    vi.mocked(authBridge.signIn).mockRejectedValueOnce(
      new GoogleAuthError("AUTH_CANCELLED", "cancelled"),
    );
    await act(async () => {
      await getAccountProps().onSignIn();
    });
    expect(getAccountProps()).toMatchObject({
      status: "unlinked",
      errorMessage: null,
    });

    // 4. AUTH_NETWORK_ERROR / AUTH_REQUIRED / AUTH_FAILED (ya29.* マスク)
    vi.mocked(authBridge.signIn).mockRejectedValueOnce(
      new GoogleAuthError("AUTH_NETWORK_ERROR", "offline"),
    );
    await act(async () => {
      await getAccountProps().onSignIn();
    });
    expect(getAccountProps().errorMessage).toContain("通信に失敗しました");

    vi.mocked(authBridge.signIn).mockRejectedValueOnce(
      new GoogleAuthError("AUTH_REQUIRED", "reauth"),
    );
    await act(async () => {
      await getAccountProps().onSignIn();
    });
    expect(getAccountProps().errorMessage).toContain("再認証が必要です");

    vi.mocked(authBridge.signIn).mockRejectedValueOnce(
      new Error("OAuth failed with Bearer ya29.secret-auth-token-999"),
    );
    await act(async () => {
      await getAccountProps().onSignIn();
    });
    expect(getAccountProps().errorMessage).toContain("Bearer [REDACTED]");
    expect(getAccountProps().errorMessage).not.toContain("ya29.");

    // 5. signOut 失敗時のキャッシュ残存 / 消失分岐
    vi.mocked(authBridge.signIn).mockResolvedValueOnce({
      email: "reader@example.com",
      accessToken: "ya29.re",
      expiresAt: Date.now() + 3_600_000,
      hasAppDataScope: true,
    });
    await act(async () => {
      await getAccountProps().onSignIn();
    });

    // キャッシュありで signOut 失敗 -> connected 維持 + エラー表示
    cachedSession = {
      email: "reader@example.com",
      accessToken: "ya29.still",
      expiresAt: Date.now() + 3_600_000,
      hasAppDataScope: true,
    };
    vi.mocked(authBridge.signOut).mockRejectedValueOnce(
      new Error("signOut failed while cached"),
    );
    await act(async () => {
      await getAccountProps().onSignOut();
    });
    expect(getAccountProps()).toMatchObject({
      status: "connected",
      email: "reader@example.com",
      errorMessage: "signOut failed while cached",
    });

    // キャッシュ消失で signOut 失敗 -> unlinked + エラー表示
    cachedSession = null;
    vi.mocked(authBridge.signOut).mockRejectedValueOnce(
      new Error("signOut failed cleared"),
    );
    await act(async () => {
      await getAccountProps().onSignOut();
    });
    expect(getAccountProps()).toMatchObject({
      status: "unlinked",
      email: null,
      errorMessage: "signOut failed cleared",
    });

    // 6. アンマウント時の signIn/signOut 完了無視と setBackBlocked(false) 復元
    const pendingSignIn = createDeferred<GoogleAuthSession>();
    vi.mocked(authBridge.signIn).mockImplementationOnce(
      () => pendingSignIn.promise,
    );
    act(() => {
      getAccountProps().onSignIn();
    });
    expect(blockedStates.at(-1)).toBe(true);

    function KeepRouterObserver() {
      const { isBackBlocked } = useRouter();
      blockedStates.push(isBackBlocked);
      return null;
    }
    rerender(
      <ServiceProvider
        googleAuthBridge={authBridge}
        driveSyncRootsRepo={syncRootsRepo}
        driveFolderClient={createMockDriveFolderClient()}
      >
        <RouterProvider initialPath="/settings">
          <KeepRouterObserver />
        </RouterProvider>
      </ServiceProvider>,
    );
    expect(blockedStates.at(-1)).toBe(false);

    await act(async () => {
      pendingSignIn.reject(new Error("after unmount"));
      await flushMicrotasks();
    });

    // signOut 実行中アンマウント後の resolve / reject 無視
    const auth2 = createMockGoogleAuthBridge({
      getCachedSession: vi.fn(() => ({
        email: "u@example.com",
        accessToken: "ya29.u",
        expiresAt: Date.now() + 3_600_000,
        hasAppDataScope: true,
      })),
    });
    const pendingSignOut = createDeferred<void>();
    vi.mocked(auth2.signOut).mockImplementationOnce(
      () => pendingSignOut.promise,
    );
    const { unmount: u2 } = await renderSettings({ authBridge: auth2 });
    act(() => {
      getAccountProps().onSignOut();
    });
    u2();
    await act(async () => {
      pendingSignOut.resolve(undefined);
      await flushMicrotasks();
    });

    const pendingSignOutErr = createDeferred<void>();
    vi.mocked(auth2.signOut).mockImplementationOnce(
      () => pendingSignOutErr.promise,
    );
    const { unmount: u3 } = await renderSettings({ authBridge: auth2 });
    act(() => {
      getAccountProps().onSignOut();
    });
    u3();
    await act(async () => {
      pendingSignOutErr.reject(new Error("signout after unmount"));
      await flushMicrotasks();
    });
  });

  it("URL/ID直接登録（root拒否・検証・保存・全DriveApiError変換・中断）・有効/無効切替・削除とロールバックが動作すること (AC-ST-03, AC-ST-04, AC-ST-06)", async () => {
    const session: GoogleAuthSession = {
      email: "reader@example.com",
      accessToken: "ya29.ok",
      expiresAt: Date.now() + 3_600_000,
      hasAppDataScope: true,
    };
    let activeRoots: DriveSyncRootRecord[] = [];
    const syncRootsRepo = createMockSyncRootsRepo({
      listActive: vi.fn(async () => [...activeRoots]),
      upsertRoot: vi.fn(async (input) => {
        const rec = createSampleRoot({
          folderId: input.folderId,
          folderName: input.folderName,
        });
        activeRoots = [rec];
        return rec;
      }),
      setEnabled: vi.fn(async (folderId, enabled) => {
        activeRoots = activeRoots.map((r) =>
          r.folderId === folderId ? { ...r, enabled: enabled ? 1 : 0 } : r,
        );
        return activeRoots[0] ?? null;
      }),
      removeRoot: vi.fn(async (folderId) => {
        activeRoots = activeRoots.filter((r) => r.folderId !== folderId);
      }),
    });
    const folderClient = createMockDriveFolderClient({
      resolveFolderById: vi.fn(async (folderId) => ({
        id: folderId,
        name: "My Manga Root",
      })),
    });
    const logger = createDiagnosticLogger(30);

    // 未連携中は直接追加・ピッカー起動をブロック
    const unlinkedAuth = createMockGoogleAuthBridge();
    const { unmount: uUnlinked } = await renderSettings({
      authBridge: unlinkedAuth,
      syncRootsRepo,
      folderClient,
    });
    act(() => {
      getSyncRootsProps().onChangeFolderInput("validFolderId123");
    });
    await act(async () => {
      await getSyncRootsProps().onAddFolderByInput();
      getSyncRootsProps().onOpenFolderPicker();
    });
    expect(folderClient.resolveFolderById).not.toHaveBeenCalled();
    expect(getPickerProps().isOpen).toBe(false);
    uUnlinked();

    const authBridge = createMockGoogleAuthBridge({
      getCachedSession: vi.fn(() => session),
    });
    const { unmount } = await renderSettings(
      { authBridge, syncRootsRepo, folderClient },
      { logger },
    );

    // 1. 予約語 "root" や不正入力の拒否
    act(() => {
      getSyncRootsProps().onChangeFolderInput("root");
    });
    await act(async () => {
      await getSyncRootsProps().onAddFolderByInput();
    });
    expect(folderClient.resolveFolderById).not.toHaveBeenCalled();
    expect(getSyncRootsProps().errorMessage).toContain("マイドライブ直下");

    // 2. 有効 URL 追加成功 + Single-Flight + isBackBlocked=true 中のブロック
    const resolveDeferred = createDeferred<{ id: string; name: string }>();
    vi.mocked(folderClient.resolveFolderById).mockImplementationOnce(
      () => resolveDeferred.promise,
    );
    act(() => {
      getSyncRootsProps().onChangeFolderInput(
        "https://drive.google.com/drive/folders/folder-123?usp=sharing",
      );
    });
    let addPromise!: Promise<void>;
    act(() => {
      addPromise =
        getSyncRootsProps().onAddFolderByInput() as unknown as Promise<void>;
      void getSyncRootsProps().onAddFolderByInput();
    });
    expect(folderClient.resolveFolderById).toHaveBeenCalledTimes(1);
    expect(getSyncRootsProps().isSubmitting).toBe(true);
    expect(getHeaderProps().isBackBlocked).toBe(true);

    await act(async () => {
      resolveDeferred.resolve({ id: "folder-123", name: "My Manga Root" });
      await addPromise;
    });
    expect(getSyncRootsProps().isSubmitting).toBe(false);
    expect(getSyncRootsProps().folderInput).toBe("");
    expect(getSyncRootsProps().roots).toEqual([
      expect.objectContaining({
        folderId: "folder-123",
        folderName: "My Manga Root",
        enabled: 1,
      }),
    ]);

    // 3. 全 DriveApiErrorCode + 非DriveApiError のエラーメッセージ検証
    const errorCases: readonly [DriveApiErrorCode, string][] = [
      ["UNAUTHORIZED", "再認証が必要です"],
      ["FORBIDDEN", "権限がありません"],
      ["NOT_FOUND", "見つかりませんでした"],
      ["NOT_A_FOLDER", "フォルダではありません"],
      ["FOLDER_TRASHED", "ゴミ箱内のフォルダは登録できません"],
      ["RATE_LIMITED", "アクセス上限に達しました"],
      ["NETWORK_ERROR", "通信に失敗しました"],
    ];
    for (const [code, expectedText] of errorCases) {
      vi.mocked(folderClient.resolveFolderById).mockRejectedValueOnce(
        new DriveApiError(code, `err-${code}`),
      );
      act(() => {
        getSyncRootsProps().onChangeFolderInput("valid-folder-id");
      });
      await act(async () => {
        await getSyncRootsProps().onAddFolderByInput();
      });
      expect(getSyncRootsProps().errorMessage).toContain(expectedText);
    }

    vi.mocked(folderClient.resolveFolderById).mockRejectedValueOnce(
      new Error("unexpected resolve fail"),
    );
    await act(async () => {
      await getSyncRootsProps().onAddFolderByInput();
    });
    expect(getSyncRootsProps().errorMessage).toBe("unexpected resolve fail");

    // 4. トグル成功・失敗ロールバック、削除成功・失敗ロールバック
    await act(async () => {
      await getSyncRootsProps().onToggleRootEnabled("folder-123", false);
    });
    expect(getSyncRootsProps().roots[0]?.enabled).toBe(0);

    vi.mocked(syncRootsRepo.setEnabled).mockRejectedValueOnce(
      new Error("toggle db fail"),
    );
    await act(async () => {
      await getSyncRootsProps().onToggleRootEnabled("folder-123", true);
    });
    expect(getSyncRootsProps().roots[0]?.enabled).toBe(0);
    expect(getSyncRootsProps().errorMessage).toContain("有効状態更新に失敗");

    vi.mocked(syncRootsRepo.removeRoot).mockRejectedValueOnce(
      new Error("remove db fail"),
    );
    await act(async () => {
      await getSyncRootsProps().onRemoveRoot("folder-123");
    });
    expect(getSyncRootsProps().roots).toHaveLength(1);
    expect(getSyncRootsProps().errorMessage).toContain("削除に失敗");

    await act(async () => {
      await getSyncRootsProps().onRemoveRoot("folder-123");
    });
    expect(getSyncRootsProps().roots).toEqual([]);

    // 5. toggle / remove の競合世代 & アンマウントガード
    const toggleDeferred = createDeferred<DriveSyncRootRecord | null>();
    vi.mocked(syncRootsRepo.setEnabled).mockImplementationOnce(
      () => toggleDeferred.promise,
    );
    act(() => {
      void getSyncRootsProps().onToggleRootEnabled("folder-123", true);
      void getSyncRootsProps().onRemoveRoot("folder-123"); // mutationSeq を進める
    });
    await act(async () => {
      toggleDeferred.resolve(createSampleRoot({ folderId: "folder-123" }));
      await flushMicrotasks();
    });

    // 6. アンマウント時に進行中 resolveFolderById を abort し、以後の解決・AbortError・通常エラーを無視
    let capturedSignal: AbortSignal | undefined;
    const pendingResolve = createDeferred<{ id: string; name: string }>();
    vi.mocked(folderClient.resolveFolderById).mockImplementationOnce(
      (_id, signal) => {
        capturedSignal = signal;
        return pendingResolve.promise;
      },
    );
    act(() => {
      getSyncRootsProps().onChangeFolderInput("folder-abort");
    });
    act(() => {
      void getSyncRootsProps().onAddFolderByInput();
    });
    expect(capturedSignal?.aborted).toBe(false);
    unmount();
    expect(capturedSignal?.aborted).toBe(true);
    await act(async () => {
      pendingResolve.reject(new DOMException("aborted", "AbortError"));
      await flushMicrotasks();
    });

    // resolveFolderById 自体のアンマウント後 resolve 無視
    const lateResolve = createDeferred<{ id: string; name: string }>();
    const repoOk2 = createMockSyncRootsRepo({
      listActive: vi.fn(async () => []),
    });
    const fcLate = createMockDriveFolderClient({
      resolveFolderById: vi.fn(() => lateResolve.promise),
    });
    const { unmount: uStep1 } = await renderSettings({
      authBridge,
      syncRootsRepo: repoOk2,
      folderClient: fcLate,
    });
    act(() => {
      getSyncRootsProps().onChangeFolderInput("folder-step1");
    });
    act(() => {
      void getSyncRootsProps().onAddFolderByInput();
    });
    uStep1();
    await act(async () => {
      lateResolve.resolve({ id: "folder-step1", name: "Step1" });
      await flushMicrotasks();
    });

    // resolveFolderById 後の upsertRoot 中アンマウント、および upsertRoot 後 listActive 中アンマウント
    const upsertDeferred = createDeferred<DriveSyncRootRecord>();
    const listDeferred = createDeferred<readonly DriveSyncRootRecord[]>();
    const repoStale = createMockSyncRootsRepo({
      listActive: vi
        .fn()
        .mockResolvedValueOnce([])
        .mockImplementationOnce(() => listDeferred.promise),
      upsertRoot: vi.fn(() => upsertDeferred.promise),
    });
    const { unmount: uStep2 } = await renderSettings({
      authBridge,
      syncRootsRepo: repoStale,
      folderClient,
    });
    act(() => {
      getSyncRootsProps().onChangeFolderInput("folder-step2");
    });
    act(() => {
      void getSyncRootsProps().onAddFolderByInput();
    });
    await act(async () => {
      await flushMicrotasks();
    });
    uStep2();
    await act(async () => {
      upsertDeferred.resolve(createSampleRoot());
      await flushMicrotasks();
    });

    const listAfterUpsertDeferred =
      createDeferred<readonly DriveSyncRootRecord[]>();
    const repoStep3 = createMockSyncRootsRepo({
      listActive: vi
        .fn()
        .mockResolvedValueOnce([])
        .mockImplementationOnce(() => listAfterUpsertDeferred.promise),
      upsertRoot: vi.fn(async () => createSampleRoot()),
    });
    const { unmount: uStep3 } = await renderSettings({
      authBridge,
      syncRootsRepo: repoStep3,
      folderClient,
    });
    act(() => {
      getSyncRootsProps().onChangeFolderInput("folder-step3");
    });
    act(() => {
      void getSyncRootsProps().onAddFolderByInput();
    });
    await act(async () => {
      await flushMicrotasks();
    });
    uStep3();
    await act(async () => {
      listAfterUpsertDeferred.resolve([createSampleRoot()]);
      await flushMicrotasks();
    });

    // toggle (2件中の片側非一致分岐 + listActive 中アンマウント) / remove (アンマウント後 resolve)
    const toggleListDeferred = createDeferred<readonly DriveSyncRootRecord[]>();
    const repoToggleUnmount = createMockSyncRootsRepo({
      listActive: vi
        .fn()
        .mockResolvedValueOnce([
          createSampleRoot({ folderId: "folder-comics" }),
          createSampleRoot({ folderId: "folder-other", folderName: "Other" }),
        ])
        .mockImplementationOnce(() => toggleListDeferred.promise),
      setEnabled: vi.fn(async () => createSampleRoot()),
    });
    const { unmount: uToggleList } = await renderSettings({
      authBridge,
      syncRootsRepo: repoToggleUnmount,
      folderClient,
    });
    act(() => {
      void getSyncRootsProps().onToggleRootEnabled("folder-comics", false);
    });
    await act(async () => {
      await flushMicrotasks();
    });
    uToggleList();
    await act(async () => {
      toggleListDeferred.resolve([]);
      await flushMicrotasks();
    });

    const resolveRemoveOnly = createDeferred<void>();
    const repoRemoveStep1 = createMockSyncRootsRepo({
      listActive: vi.fn(async () => [createSampleRoot()]),
      removeRoot: vi.fn(() => resolveRemoveOnly.promise),
    });
    const { unmount: uRemove1 } = await renderSettings({
      authBridge,
      syncRootsRepo: repoRemoveStep1,
      folderClient,
    });
    act(() => {
      void getSyncRootsProps().onRemoveRoot("folder-comics");
    });
    uRemove1();
    await act(async () => {
      resolveRemoveOnly.resolve(undefined);
      await flushMicrotasks();
    });

    const listAfterRemoveDeferred =
      createDeferred<readonly DriveSyncRootRecord[]>();
    const repoRemoveStep2 = createMockSyncRootsRepo({
      listActive: vi
        .fn()
        .mockResolvedValueOnce([createSampleRoot()])
        .mockImplementationOnce(() => listAfterRemoveDeferred.promise),
      removeRoot: vi.fn(async () => undefined),
    });
    const { unmount: uRemove2 } = await renderSettings({
      authBridge,
      syncRootsRepo: repoRemoveStep2,
      folderClient,
    });
    act(() => {
      void getSyncRootsProps().onRemoveRoot("folder-comics");
    });
    await act(async () => {
      await flushMicrotasks();
    });
    uRemove2();
    await act(async () => {
      listAfterRemoveDeferred.resolve([]);
      await flushMicrotasks();
    });

    // toggle / remove のアンマウント後 reject 無視
    const rejectToggle = createDeferred<DriveSyncRootRecord | null>();
    const repoStaleToggle = createMockSyncRootsRepo({
      listActive: vi.fn(async () => [createSampleRoot()]),
      setEnabled: vi.fn(() => rejectToggle.promise),
    });
    const { unmount: uStaleToggle } = await renderSettings({
      authBridge,
      syncRootsRepo: repoStaleToggle,
      folderClient,
    });
    act(() => {
      void getSyncRootsProps().onToggleRootEnabled("folder-comics", false);
    });
    uStaleToggle();
    await act(async () => {
      rejectToggle.reject(new Error("late toggle err"));
      await flushMicrotasks();
    });

    const rejectRemove = createDeferred<void>();
    const repoStaleRemove = createMockSyncRootsRepo({
      listActive: vi.fn(async () => [createSampleRoot()]),
      removeRoot: vi.fn(() => rejectRemove.promise),
    });
    const { unmount: uStaleRemove } = await renderSettings({
      authBridge,
      syncRootsRepo: repoStaleRemove,
      folderClient,
    });
    act(() => {
      void getSyncRootsProps().onRemoveRoot("folder-comics");
    });
    uStaleRemove();
    await act(async () => {
      rejectRemove.reject(new Error("late remove err"));
      await flushMicrotasks();
    });
  });

  it("DriveFolderPickerModalの階層移動・パンくず・ページネーション・保存・エラー・Escape/戻る優先度2制御が動作すること (AC-ST-02, AC-ST-06)", async () => {
    const session: GoogleAuthSession = {
      email: "reader@example.com",
      accessToken: "ya29.ok",
      expiresAt: Date.now() + 3_600_000,
      hasAppDataScope: true,
    };
    const authBridge = createMockGoogleAuthBridge({
      getCachedSession: vi.fn(() => session),
    });
    let activeRoots: DriveSyncRootRecord[] = [];
    const syncRootsRepo = createMockSyncRootsRepo({
      listActive: vi.fn(async () => [...activeRoots]),
      upsertRoot: vi.fn(async (input) => {
        const rec = createSampleRoot({
          folderId: input.folderId,
          folderName: input.folderName,
        });
        activeRoots = [...activeRoots, rec];
        return rec;
      }),
    });
    const folderClient = createMockDriveFolderClient({
      listChildFolders: vi.fn(async (parentId, options) => {
        if (parentId === "root") {
          return options?.pageToken === "page-2"
            ? {
                folders: [{ id: "f-manga", name: "自炊マンガ" }],
                nextPageToken: null,
              }
            : {
                folders: [{ id: "f-comics", name: "Comics" }],
                nextPageToken: "page-2",
              };
        }
        return {
          folders: [{ id: "f-action", name: "アクション" }],
          nextPageToken: null,
        };
      }),
    });

    let registeredModalBack: (() => void) | null = null;
    const onRegisterModalBack = vi.fn((fn: (() => void) | null) => {
      registeredModalBack = fn;
    });

    const { unmount } = await renderSettings(
      { authBridge, syncRootsRepo, folderClient },
      { onRegisterModalBack },
    );

    expect(registeredModalBack).toBeNull();

    // 1. モーダルを開く -> root 読込 + onRegisterModalBack 登録
    await act(async () => {
      getSyncRootsProps().onOpenFolderPicker();
      await flushMicrotasks();
    });
    expect(getPickerProps().isOpen).toBe(true);
    expect(getPickerProps().folders).toEqual([
      { id: "f-comics", name: "Comics" },
    ]);
    expect(getPickerProps().nextPageToken).toBe("page-2");
    expect(registeredModalBack).toEqual(expect.any(Function));

    // 2. さらに読み込む (page-2)
    await act(async () => {
      getPickerProps().onLoadMore();
      await flushMicrotasks();
    });
    expect(getPickerProps().folders).toEqual([
      { id: "f-comics", name: "Comics" },
      { id: "f-manga", name: "自炊マンガ" },
    ]);
    expect(getPickerProps().nextPageToken).toBeNull();
    // nextPageToken=null 時の onLoadMore はノーオペ
    const callCountAfterLoadMore = vi.mocked(folderClient.listChildFolders).mock
      .calls.length;
    await act(async () => {
      getPickerProps().onLoadMore();
    });
    expect(folderClient.listChildFolders).toHaveBeenCalledTimes(
      callCountAfterLoadMore,
    );

    // 3. サブフォルダへドリルダウン & パンくず戻り (無効インデックス/末尾インデックスは無視)
    await act(async () => {
      getPickerProps().onOpenFolder({ id: "f-comics", name: "Comics" });
      await flushMicrotasks();
    });
    expect(getPickerProps().breadcrumbs).toEqual([
      { id: "root", name: "マイドライブ" },
      { id: "f-comics", name: "Comics" },
    ]);
    expect(getPickerProps().folders).toEqual([
      { id: "f-action", name: "アクション" },
    ]);

    act(() => {
      getPickerProps().onNavigateBreadcrumb(-1);
      getPickerProps().onNavigateBreadcrumb(1); // 現在階層
    });
    expect(getPickerProps().breadcrumbs).toHaveLength(2);

    await act(async () => {
      getPickerProps().onNavigateBreadcrumb(0);
      await flushMicrotasks();
    });
    expect(getPickerProps().breadcrumbs).toEqual([
      { id: "root", name: "マイドライブ" },
    ]);

    // 4. root 階層での onConfirmCurrentFolder は保存抑止（防御ガード）
    await act(async () => {
      await getPickerProps().onConfirmCurrentFolder();
    });
    expect(syncRootsRepo.upsertRoot).not.toHaveBeenCalled();

    // 5. サブ階層で「このフォルダを追加」確定保存（保存中閉鎖抑止＋Escape無視＋isBackBlocked）
    await act(async () => {
      getPickerProps().onOpenFolder({ id: "f-comics", name: "Comics" });
      await flushMicrotasks();
    });
    const upsertDeferred = createDeferred<DriveSyncRootRecord>();
    vi.mocked(syncRootsRepo.upsertRoot).mockImplementationOnce(
      async (input) => {
        const rec = await upsertDeferred.promise;
        activeRoots = [
          ...activeRoots,
          createSampleRoot({
            folderId: input.folderId,
            folderName: input.folderName,
          }),
        ];
        return rec;
      },
    );
    act(() => {
      void getPickerProps().onConfirmCurrentFolder();
      void getPickerProps().onSelectFolder({
        id: "f-action",
        name: "アクション",
      });
    });
    expect(getPickerProps().isSaving).toBe(true);
    expect(getHeaderProps().isBackBlocked).toBe(true);

    // 保存中は Escape / onClose / onOpenFolder / onNavigateBreadcrumb / onLoadMore をブロック
    fireEvent.keyDown(window, { key: "Enter" });
    fireEvent.keyDown(window, { key: "Escape" });
    act(() => {
      getPickerProps().onClose();
      getPickerProps().onNavigateBreadcrumb(0);
      getPickerProps().onOpenFolder({ id: "f-action", name: "アクション" });
      getPickerProps().onLoadMore();
    });
    expect(getPickerProps().isOpen).toBe(true);

    await act(async () => {
      upsertDeferred.resolve(createSampleRoot({ folderId: "f-comics" }));
      await flushMicrotasks();
    });
    expect(getPickerProps().isOpen).toBe(false);
    expect(registeredModalBack).toBeNull();
    expect(getSyncRootsProps().roots).toHaveLength(1);

    // 6. 保存失敗時はモーダルを開いたままエラー表示、onSelectFolder で再追加成功
    await act(async () => {
      getSyncRootsProps().onOpenFolderPicker();
      await flushMicrotasks();
    });
    vi.mocked(syncRootsRepo.upsertRoot).mockRejectedValueOnce(
      new Error("picker save failed"),
    );
    await act(async () => {
      await getPickerProps().onSelectFolder({ id: "f-comics", name: "Comics" });
    });
    expect(getPickerProps().isOpen).toBe(true);
    expect(getPickerProps().errorMessage).toContain("保存に失敗");

    // 7. Escape キーおよび登録済み onRegisterModalBack でモーダルのみ閉鎖
    fireEvent.keyDown(window, { key: "Escape" });
    expect(getPickerProps().isOpen).toBe(false);

    await act(async () => {
      getSyncRootsProps().onOpenFolderPicker();
      await flushMicrotasks();
    });
    expect(getPickerProps().isOpen).toBe(true);
    act(() => {
      registeredModalBack?.();
    });
    expect(getPickerProps().isOpen).toBe(false);

    // 8. listChildFolders 失敗時・読込中閉鎖による Abort / 古い応答破棄
    const delayedList = createDeferred<DriveFolderPage>();
    vi.mocked(folderClient.listChildFolders)
      .mockRejectedValueOnce(new DriveApiError("FORBIDDEN", "forbidden"))
      .mockImplementationOnce(() => delayedList.promise);

    await act(async () => {
      getSyncRootsProps().onOpenFolderPicker();
      await flushMicrotasks();
    });
    expect(getPickerProps().errorMessage).toContain("権限がありません");
    act(() => {
      getPickerProps().onClose();
    });

    act(() => {
      getSyncRootsProps().onOpenFolderPicker();
    });
    act(() => {
      getPickerProps().onClose();
    });
    await act(async () => {
      delayedList.reject(new DOMException("aborted", "AbortError"));
      await flushMicrotasks();
    });

    // 読込中の階層移動(前リクエストabort)と読込中フォルダ確定(savePickedFolder側abort)
    let firstListSignal: AbortSignal | undefined;
    let secondListSignal: AbortSignal | undefined;
    const firstListDeferred = createDeferred<DriveFolderPage>();
    const secondListDeferred = createDeferred<DriveFolderPage>();
    vi.mocked(folderClient.listChildFolders)
      .mockImplementationOnce((_id, options) => {
        firstListSignal = options?.signal;
        return firstListDeferred.promise;
      })
      .mockImplementationOnce((_id, options) => {
        secondListSignal = options?.signal;
        return secondListDeferred.promise;
      });
    act(() => {
      getSyncRootsProps().onOpenFolderPicker();
    });
    expect(firstListSignal?.aborted).toBe(false);
    act(() => {
      getPickerProps().onOpenFolder({ id: "f-race", name: "Race" });
    });
    expect(firstListSignal?.aborted).toBe(true);
    expect(secondListSignal?.aborted).toBe(false);
    await act(async () => {
      await getPickerProps().onSelectFolder({ id: "f-race", name: "Race" });
    });
    expect(secondListSignal?.aborted).toBe(true);
    expect(getPickerProps().isOpen).toBe(false);
    expect(getPickerProps().isLoading).toBe(false);
    expect(getPickerProps().isLoadingMore).toBe(false);

    // onLoadMore 待機中に別フォルダ移動・パンくず移動・選択保存しても isLoadingMore が固着しないこと (PR #82 P2)
    const staleLoadMoreDeferred = createDeferred<DriveFolderPage>();
    const staleLoadMoreForSave = createDeferred<DriveFolderPage>();
    vi.mocked(folderClient.listChildFolders)
      .mockResolvedValueOnce({
        folders: [{ id: "f-comics", name: "Comics" }],
        nextPageToken: "page-2",
      })
      .mockImplementationOnce(() => staleLoadMoreDeferred.promise)
      .mockResolvedValueOnce({
        folders: [{ id: "f-sub", name: "Sub" }],
        nextPageToken: "sub-p2",
      })
      .mockImplementationOnce(() => staleLoadMoreForSave.promise)
      .mockResolvedValueOnce({
        folders: [{ id: "f-reopen", name: "Reopened" }],
        nextPageToken: null,
      });

    await act(async () => {
      getSyncRootsProps().onOpenFolderPicker();
      await flushMicrotasks();
    });
    expect(getPickerProps().nextPageToken).toBe("page-2");

    act(() => {
      getPickerProps().onLoadMore();
    });
    expect(getPickerProps().isLoadingMore).toBe(true);

    // 1. loadMore 待機中に別階層へ移動すると即座に isLoadingMore が解除され、読込完了後も再操作可能
    act(() => {
      getPickerProps().onOpenFolder({ id: "f-comics", name: "Comics" });
    });
    expect(getPickerProps().isLoadingMore).toBe(false);
    await act(async () => {
      await flushMicrotasks();
    });
    expect(getPickerProps().isLoading).toBe(false);
    expect(getPickerProps().isLoadingMore).toBe(false);
    expect(getPickerProps().nextPageToken).toBe("sub-p2");
    await act(async () => {
      staleLoadMoreDeferred.reject(new DOMException("aborted", "AbortError"));
      await flushMicrotasks();
    });

    // 2. loadMore 待機中にフォルダを選択確定して閉じると、isLoadingMore/isLoading が確実に解除される
    act(() => {
      getPickerProps().onLoadMore();
    });
    expect(getPickerProps().isLoadingMore).toBe(true);
    await act(async () => {
      await getPickerProps().onSelectFolder({ id: "f-sub", name: "Sub" });
    });
    expect(getPickerProps().isOpen).toBe(false);
    expect(getPickerProps().isLoading).toBe(false);
    expect(getPickerProps().isLoadingMore).toBe(false);
    await act(async () => {
      staleLoadMoreForSave.reject(new DOMException("aborted", "AbortError"));
      await flushMicrotasks();
    });

    await act(async () => {
      getSyncRootsProps().onOpenFolderPicker();
      await flushMicrotasks();
    });
    expect(getPickerProps().isLoadingMore).toBe(false);
    act(() => {
      getPickerProps().onClose();
    });

    // 読込中のアンマウント後の resolve 無視
    const pendingListForUnmount = createDeferred<DriveFolderPage>();
    vi.mocked(folderClient.listChildFolders).mockImplementationOnce(
      () => pendingListForUnmount.promise,
    );
    act(() => {
      getSyncRootsProps().onOpenFolderPicker();
    });
    unmount();
    expect(registeredModalBack).toBeNull();
    await act(async () => {
      pendingListForUnmount.resolve({ folders: [], nextPageToken: null });
      await flushMicrotasks();
    });

    // savePickedFolder の upsertRoot / listActive / catch アンマウント後無視
    const pickerUpsertOk = createDeferred<DriveSyncRootRecord>();
    const repoPickerU1 = createMockSyncRootsRepo({
      listActive: vi.fn(async () => []),
      upsertRoot: vi.fn(() => pickerUpsertOk.promise),
    });
    const { unmount: uPicker1 } = await renderSettings({
      authBridge,
      syncRootsRepo: repoPickerU1,
      folderClient,
    });
    await act(async () => {
      getSyncRootsProps().onOpenFolderPicker();
      await flushMicrotasks();
    });
    act(() => {
      void getPickerProps().onSelectFolder({ id: "f-u1", name: "U1" });
    });
    uPicker1();
    await act(async () => {
      pickerUpsertOk.resolve(createSampleRoot());
      await flushMicrotasks();
    });

    const pickerListOk = createDeferred<readonly DriveSyncRootRecord[]>();
    const repoPickerU2 = createMockSyncRootsRepo({
      listActive: vi
        .fn()
        .mockResolvedValueOnce([])
        .mockImplementationOnce(() => pickerListOk.promise),
      upsertRoot: vi.fn(async () => createSampleRoot()),
    });
    const { unmount: uPicker2 } = await renderSettings({
      authBridge,
      syncRootsRepo: repoPickerU2,
      folderClient,
    });
    await act(async () => {
      getSyncRootsProps().onOpenFolderPicker();
      await flushMicrotasks();
    });
    act(() => {
      void getPickerProps().onSelectFolder({ id: "f-u2", name: "U2" });
    });
    await act(async () => {
      await flushMicrotasks();
    });
    uPicker2();
    await act(async () => {
      pickerListOk.resolve([createSampleRoot()]);
      await flushMicrotasks();
    });

    const pickerUpsertErr = createDeferred<DriveSyncRootRecord>();
    const repoPickerU3 = createMockSyncRootsRepo({
      listActive: vi.fn(async () => []),
      upsertRoot: vi.fn(() => pickerUpsertErr.promise),
    });
    const { unmount: uPicker3 } = await renderSettings({
      authBridge,
      syncRootsRepo: repoPickerU3,
      folderClient,
    });
    await act(async () => {
      getSyncRootsProps().onOpenFolderPicker();
      await flushMicrotasks();
    });
    act(() => {
      void getPickerProps().onSelectFolder({ id: "f-u3", name: "U3" });
    });
    uPicker3();
    await act(async () => {
      pickerUpsertErr.reject(new Error("late picker save fail"));
      await flushMicrotasks();
    });
  });

  it("DiagnosticsSectionへの一覧供給・クリップボードコピー(成功/不在/拒否)・クリアが動作すること (AC-ST-05)", async () => {
    const logger = createDiagnosticLogger(20);
    logger.info("app", "init");
    logger.warn("oauth", "token leaked", "Bearer ya29.secret-abc");

    const writeTextMock = vi.fn<(text: string) => Promise<void>>(
      async () => undefined,
    );
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: writeTextMock },
    });

    await renderSettings({}, { logger });
    expect(getDiagnosticsProps().entries).toHaveLength(2);
    expect(getDiagnosticsProps().copyStatus).toBe("idle");

    // 1. コピー成功
    await act(async () => {
      await getDiagnosticsProps().onCopyDiagnostics();
    });
    expect(writeTextMock).toHaveBeenCalledTimes(1);
    expect(writeTextMock.mock.calls[0]?.[0]).toContain("Bearer [REDACTED]");
    expect(writeTextMock.mock.calls[0]?.[0]).not.toContain("ya29.secret-abc");
    expect(getDiagnosticsProps().copyStatus).toBe("copied");

    // 2. ログクリア
    act(() => {
      getDiagnosticsProps().onClearDiagnostics();
    });
    expect(getDiagnosticsProps().entries).toEqual([]);
    expect(getDiagnosticsProps().copyStatus).toBe("idle");

    // 3. writeText 拒否 -> failed
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        writeText: vi.fn(async () => {
          throw new Error("clipboard denied");
        }),
      },
    });
    await act(async () => {
      await getDiagnosticsProps().onCopyDiagnostics();
    });
    expect(getDiagnosticsProps().copyStatus).toBe("failed");

    // 4. clipboard 不在 -> failed
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: undefined,
    });
    await act(async () => {
      await getDiagnosticsProps().onCopyDiagnostics();
    });
    expect(getDiagnosticsProps().copyStatus).toBe("failed");
  });

  it("Syncingストーリーおよび通常マウント時のDrive手動同期実行・排他保護・TR-09非ブロック継続を検証すること (AC-ST-08)", async () => {
    // 1. Syncing ストーリー: isSyncing=true が Account/Roots へ伝播しつつ isBackBlocked=false を維持
    const { unmount: unmountSyncing } = await renderAndFlush(<Syncing />);
    expect(getHeaderProps().isBackBlocked).toBe(false);
    expect(getAccountProps().isSyncing).toBe(true);
    expect(getSyncRootsProps().isSyncing).toBe(true);
    expect(getSyncExecProps()).toMatchObject({
      authStatus: "connected",
      enabledRootCount: 1,
      syncPhase: "syncing",
      activeMode: "incremental",
      isBackBlocked: false,
    });
    unmountSyncing();

    // 2. 通常マウント時: hydrateLastSyncedAt が呼ばれ、差分同期・強制フルスキャンが実行できること
    const syncDeferred = createDeferred<{
      mode: "incremental";
      scannedRoots: number;
      upsertedVolumes: number;
      trashedVolumes: number;
      invalidatedZipCaches: number;
      syncedAt: number;
    }>();
    const syncEngine = createMockDriveSyncEngine({
      sync: vi
        .fn()
        .mockImplementationOnce(() => syncDeferred.promise)
        .mockResolvedValueOnce({
          mode: "full",
          scannedRoots: 1,
          upsertedVolumes: 5,
          trashedVolumes: 0,
          invalidatedZipCaches: 0,
          syncedAt: Date.UTC(2026, 10, 25, 13, 0, 0),
        }),
    });
    const syncMetaRepo = createMockDriveSyncMetaRepo({
      getSyncState: vi.fn(async () => ({
        startPageToken: "tok-1",
        lastDriveSyncAt: Date.UTC(2026, 10, 25, 11, 0, 0),
        syncedRootFolderIds: ["folder-comics"],
        syncedFolderIds: null,
      })),
    });
    const authBridge = createMockGoogleAuthBridge({
      getCachedSession: vi.fn(() => ({
        email: "reader@example.com",
        accessToken: "ya29.ok",
        expiresAt: Date.now() + 3_600_000,
        hasAppDataScope: true,
      })),
    });
    const syncRootsRepo = createMockSyncRootsRepo({
      listActive: vi.fn(async () => [
        createSampleRoot({ folderId: "folder-comics", enabled: 1 }),
        createSampleRoot({ folderId: "folder-disabled", enabled: 0 }),
      ]),
    });

    let lastBackBlocked = false;
    await renderSettings({
      authBridge,
      syncRootsRepo,
      syncMetaRepo,
      syncEngine,
      routerProbe: (blocked) => {
        lastBackBlocked = blocked;
      },
    });

    expect(syncMetaRepo.getSyncState).toHaveBeenCalledTimes(1);
    expect(getSyncExecProps()).toMatchObject({
      authStatus: "connected",
      enabledRootCount: 1,
      syncPhase: "idle",
      lastSyncedAt: Date.UTC(2026, 10, 25, 11, 0, 0),
      isBackBlocked: false,
    });

    // 差分同期開始 -> syncing 中は isBackBlocked=false のままログアウト・ルート変更がガードされること
    act(() => {
      getSyncExecProps().onRunIncrementalSync();
    });
    expect(getSyncExecProps().syncPhase).toBe("syncing");
    expect(getAccountProps().isSyncing).toBe(true);
    expect(getSyncRootsProps().isSyncing).toBe(true);
    expect(lastBackBlocked).toBe(false);

    // 同期実行中の排他ガード確認（直接ハンドラ呼び出しでも通信・DB更新しないこと）
    await act(async () => {
      getAccountProps().onSignOut();
      getSyncRootsProps().onOpenFolderPicker();
      getSyncRootsProps().onAddFolderByInput();
      getSyncRootsProps().onToggleRootEnabled("folder-comics", false);
      getSyncRootsProps().onRemoveRoot("folder-comics");
      await flushMicrotasks();
    });
    expect(authBridge.signOut).not.toHaveBeenCalled();
    expect(syncRootsRepo.setEnabled).not.toHaveBeenCalled();
    expect(syncRootsRepo.removeRoot).not.toHaveBeenCalled();

    // 差分同期完了
    await act(async () => {
      syncDeferred.resolve({
        mode: "incremental",
        scannedRoots: 1,
        upsertedVolumes: 2,
        trashedVolumes: 0,
        invalidatedZipCaches: 0,
        syncedAt: Date.UTC(2026, 10, 25, 12, 0, 0),
      });
      await flushMicrotasks();
      await flushMicrotasks();
    });
    expect(syncEngine.sync).toHaveBeenNthCalledWith(1, {
      forceFullScan: false,
    });
    expect(useDriveSyncStateStore.getState().phase).toBe("completed");

    // 強制フルスキャン実行
    await act(async () => {
      getSyncExecProps().onRunFullScan();
      await flushMicrotasks();
      await flushMicrotasks();
    });
    expect(syncEngine.sync).toHaveBeenNthCalledWith(2, { forceFullScan: true });
    expect(getSyncExecProps().lastResult?.mode).toBe("full");
  });

  it("CoverExtractionSectionへストアおよびinitialSnapshotの表紙抽出状態を配線し、再試行操作とルート変更時のsyncQueue呼び出しを連携すること (AC-ST-04, AC-ST-09)", async () => {
    // 1. ConnectedWithRoots ストーリー: initialSnapshot.coverExtractionState が渡ること
    const { unmount: u1 } = await renderAndFlush(<ConnectedWithRoots />);
    expect(getCoverExtractionProps()).toMatchObject({
      authStatus: "connected",
      enabledRootCount: 1,
      syncPhase: "completed",
      isBackBlocked: false,
      extractionState: {
        phase: "running",
        totalCount: 12,
        readyCount: 8,
        pendingCount: 3,
        errorCount: 1,
      },
    });
    u1();

    // 2. Unlinked ストーリー: initialSnapshot.coverExtractionState 省略時は既定スナップショットへフォールバック
    const { unmount: u2 } = await renderAndFlush(<Unlinked />);
    expect(getCoverExtractionProps().extractionState).toEqual(
      INITIAL_COVER_EXTRACTION_SNAPSHOT,
    );
    u2();

    // 3. 通常マウント時: useCoverExtractionStateStore 参照・retryFailedCovers 呼出・ルート追加/切替/削除時の syncQueue 呼出
    const initialCoverSnapshot = {
      phase: "idle" as const,
      totalCount: 10,
      readyCount: 7,
      pendingCount: 0,
      errorCount: 3,
      activeVolumeId: null,
      pauseReasons: [],
    };
    const coverExtractionScheduler = createMockCoverExtractionScheduler({
      getSnapshot: vi.fn(() => initialCoverSnapshot),
    });
    const authBridge = createMockGoogleAuthBridge({
      getCachedSession: vi.fn(() => ({
        email: "reader@example.com",
        accessToken: "ya29.ok",
        expiresAt: Date.now() + 3_600_000,
        hasAppDataScope: true,
      })),
    });
    const syncRootsRepo = createMockSyncRootsRepo({
      listActive: vi
        .fn()
        .mockResolvedValueOnce([
          createSampleRoot({ folderId: "folder-a", enabled: 1 }),
        ])
        .mockResolvedValueOnce([
          createSampleRoot({ folderId: "folder-a", enabled: 1 }),
          createSampleRoot({ folderId: "folder-b", enabled: 1 }),
        ])
        .mockResolvedValueOnce([
          createSampleRoot({ folderId: "folder-a", enabled: 1 }),
          createSampleRoot({ folderId: "folder-b", enabled: 1 }),
          createSampleRoot({ folderId: "folder-c", enabled: 1 }),
        ])
        .mockResolvedValueOnce([
          createSampleRoot({ folderId: "folder-a", enabled: 0 }),
          createSampleRoot({ folderId: "folder-b", enabled: 1 }),
          createSampleRoot({ folderId: "folder-c", enabled: 1 }),
        ])
        .mockResolvedValueOnce([
          createSampleRoot({ folderId: "folder-b", enabled: 1 }),
          createSampleRoot({ folderId: "folder-c", enabled: 1 }),
        ]),
    });

    await renderSettings({
      authBridge,
      syncRootsRepo,
      coverExtractionScheduler,
    });

    expect(getCoverExtractionProps()).toMatchObject({
      authStatus: "connected",
      enabledRootCount: 1,
      extractionState: {
        phase: "idle",
        totalCount: 10,
        readyCount: 7,
        pendingCount: 0,
        errorCount: 3,
      },
    });

    // 再試行ボタンコールバック
    act(() => {
      getCoverExtractionProps().onRetryFailedCovers();
    });
    expect(coverExtractionScheduler.retryFailedCovers).toHaveBeenCalledTimes(1);

    const syncQueueMock = vi.mocked(coverExtractionScheduler.syncQueue);
    syncQueueMock.mockClear();

    // URL/ID によるルート追加 -> syncQueue
    act(() => {
      getSyncRootsProps().onChangeFolderInput("folder-b");
    });
    await act(async () => {
      getSyncRootsProps().onAddFolderByInput();
      await flushMicrotasks();
      await flushMicrotasks();
    });
    expect(syncQueueMock).toHaveBeenCalledTimes(1);

    // ピッカー確定によるルート追加 -> syncQueue
    await act(async () => {
      getPickerProps().onSelectFolder({ id: "folder-c", name: "Folder C" });
      await flushMicrotasks();
      await flushMicrotasks();
    });
    expect(syncQueueMock).toHaveBeenCalledTimes(2);

    // 有効/無効トグル -> syncQueue
    await act(async () => {
      getSyncRootsProps().onToggleRootEnabled("folder-a", false);
      await flushMicrotasks();
      await flushMicrotasks();
    });
    expect(syncQueueMock).toHaveBeenCalledTimes(3);

    // ルート登録解除 -> syncQueue
    await act(async () => {
      getSyncRootsProps().onRemoveRoot("folder-a");
      await flushMicrotasks();
      await flushMicrotasks();
    });
    expect(syncQueueMock).toHaveBeenCalledTimes(4);
  });

  it("DriveSyncRootsSectionの書誌連携ON/OFFトグルで楽観更新・DB永続化・失敗ロールバック・同期中排他・レース競合抑止が動作すること (AC-ST-10, AC-MD-09)", async () => {
    const initialRoots = [
      createSampleRoot({
        folderId: "folder-a",
        folderName: "Manga A",
        metadataFetchEnabled: 1,
      }),
      createSampleRoot({
        folderId: "folder-b",
        folderName: "CG B",
        metadataFetchEnabled: 0,
      }),
    ];
    const updatedRoots = [
      createSampleRoot({
        folderId: "folder-a",
        folderName: "Manga A",
        metadataFetchEnabled: 0,
      }),
      createSampleRoot({
        folderId: "folder-b",
        folderName: "CG B",
        metadataFetchEnabled: 0,
      }),
    ];

    const setMetaDeferred = createDeferred<DriveSyncRootRecord | null>();
    const listActiveMock = vi
      .fn<() => Promise<readonly DriveSyncRootRecord[]>>()
      .mockResolvedValueOnce(initialRoots)
      .mockResolvedValueOnce(updatedRoots);
    const setMetadataFetchEnabledMock = vi
      .fn<
        (
          folderId: string,
          enabled: boolean,
        ) => Promise<DriveSyncRootRecord | null>
      >()
      .mockImplementationOnce(() => setMetaDeferred.promise)
      .mockRejectedValueOnce(new Error("DB write failed"));

    const syncRootsRepo = createMockSyncRootsRepo({
      listActive: listActiveMock,
      setMetadataFetchEnabled: setMetadataFetchEnabledMock,
    });
    const logger = createDiagnosticLogger();

    const { unmount } = await renderSettings({ syncRootsRepo }, { logger });
    expect(getSyncRootsProps().roots).toEqual(initialRoots);

    // 1. 楽観更新 -> setMetadataFetchEnabled 完了 -> listActive 再反映
    act(() => {
      getSyncRootsProps().onToggleRootMetadataFetch("folder-a", false);
    });
    expect(getSyncRootsProps().roots[0].metadataFetchEnabled).toBe(0);
    expect(getSyncRootsProps().roots[1].metadataFetchEnabled).toBe(0);

    await act(async () => {
      setMetaDeferred.resolve(updatedRoots[0]);
      await flushMicrotasks();
      await flushMicrotasks();
    });
    expect(setMetadataFetchEnabledMock).toHaveBeenCalledWith("folder-a", false);
    expect(getSyncRootsProps().roots).toEqual(updatedRoots);
    expect(getSyncRootsProps().errorMessage).toBeNull();

    // 2. 更新失敗時は直前の状態へロールバックしエラー通知＆診断ログ記録
    await act(async () => {
      getSyncRootsProps().onToggleRootMetadataFetch("folder-b", true);
      await flushMicrotasks();
      await flushMicrotasks();
    });
    expect(setMetadataFetchEnabledMock).toHaveBeenCalledWith("folder-b", true);
    expect(getSyncRootsProps().roots).toEqual(updatedRoots);
    expect(getSyncRootsProps().errorMessage).toBe(
      "ルートフォルダの書誌連携設定更新に失敗しました。",
    );
    expect(
      logger
        .getEntries()
        .some((e) => e.message.includes("書誌連携設定更新に失敗")),
    ).toBe(true);

    // 3. Drive 同期中(isSyncing=true)は書誌連携トグルを抑止
    act(() => {
      useDriveSyncStateStore.setState({ phase: "syncing" });
    });
    setMetadataFetchEnabledMock.mockClear();
    await act(async () => {
      getSyncRootsProps().onToggleRootMetadataFetch("folder-a", true);
      await flushMicrotasks();
    });
    expect(setMetadataFetchEnabledMock).not.toHaveBeenCalled();

    // 4. stale mutation / unmount レースガード
    act(() => {
      useDriveSyncStateStore.setState({ phase: "idle" });
    });
    const lockDeferred = createDeferred<DriveSyncRootRecord | null>();
    const listDeferred = createDeferred<readonly DriveSyncRootRecord[]>();
    setMetadataFetchEnabledMock.mockImplementationOnce(
      () => lockDeferred.promise,
    );
    listActiveMock.mockImplementationOnce(() => listDeferred.promise);

    act(() => {
      getSyncRootsProps().onToggleRootMetadataFetch("folder-a", true);
    });
    // 排他ロック中の後続変更はガードされる
    const callCountBeforeGuard = setMetadataFetchEnabledMock.mock.calls.length;
    act(() => {
      getSyncRootsProps().onToggleRootMetadataFetch("folder-b", true);
    });
    expect(setMetadataFetchEnabledMock).toHaveBeenCalledTimes(
      callCountBeforeGuard,
    );

    // setMetadataFetchEnabled 解決後に listActive 待ちでアンマウントしても安全
    await act(async () => {
      lockDeferred.resolve(initialRoots[0]);
      await flushMicrotasks();
    });
    unmount();
    await act(async () => {
      listDeferred.resolve(updatedRoots);
      await flushMicrotasks();
    });

    // 5. setMetadataFetchEnabled の解決前/拒否前アンマウント耐性確認
    const unmountResolveDeferred = createDeferred<DriveSyncRootRecord | null>();
    const repoUnmountResolve = createMockSyncRootsRepo({
      listActive: vi.fn(async () => initialRoots),
      setMetadataFetchEnabled: vi.fn(() => unmountResolveDeferred.promise),
    });
    const { unmount: unmountResolve } = await renderSettings({
      syncRootsRepo: repoUnmountResolve,
    });
    act(() => {
      getSyncRootsProps().onToggleRootMetadataFetch("folder-a", false);
    });
    unmountResolve();
    await act(async () => {
      unmountResolveDeferred.resolve(initialRoots[0]);
      await flushMicrotasks();
    });

    const unmountRejectDeferred = createDeferred<DriveSyncRootRecord | null>();
    const repoUnmountReject = createMockSyncRootsRepo({
      listActive: vi.fn(async () => initialRoots),
      setMetadataFetchEnabled: vi.fn(() => unmountRejectDeferred.promise),
    });
    const { unmount: unmountReject } = await renderSettings({
      syncRootsRepo: repoUnmountReject,
    });
    act(() => {
      getSyncRootsProps().onToggleRootMetadataFetch("folder-a", false);
    });
    unmountReject();
    await act(async () => {
      unmountRejectDeferred.reject(new Error("late metadata failure"));
      await flushMicrotasks();
    });
  });

  it("MetadataProviderSectionへinitialSnapshot・初期読込・保存・削除・isBackBlocked(優先度1)・異常系を正しく配線すること (AC-ST-06, AC-ST-10, AC-MD-08, AC-MD-09)", async () => {
    // 1. Story snapshot 配線 (ConnectedWithRoots / ErrorState / Unlinked / isSaving)
    const { unmount: uConnected } = await renderAndFlush(
      <ConnectedWithRoots />,
    );
    expect(getMetadataProviderProps()).toMatchObject({
      hasGoogleBooksApiKey: true,
      apiKeyInput: "",
      isSaving: false,
      feedbackMessage: "Google Books API キーを端末ローカルに保存しました。",
      errorMessage: null,
    });
    uConnected();

    const { unmount: uError } = await renderAndFlush(<ErrorState />);
    expect(getMetadataProviderProps()).toMatchObject({
      hasGoogleBooksApiKey: false,
      errorMessage: "Google Books API キーの保存に失敗しました。",
    });
    uError();

    const { unmount: uUnlinked } = await renderAndFlush(<Unlinked />);
    expect(getMetadataProviderProps()).toMatchObject({
      hasGoogleBooksApiKey: false,
      apiKeyInput: "",
      isSaving: false,
      feedbackMessage: null,
      errorMessage: null,
    });
    uUnlinked();

    const { unmount: uSavingSnapshot } = await renderSettings(
      {},
      {
        initialSnapshot: {
          authState: { status: "unlinked", email: null },
          syncRoots: [],
          metadataSettingsState: {
            hasGoogleBooksApiKey: false,
            apiKeyInput: "temp",
            isSaving: true,
          },
        },
      },
    );
    expect(getHeaderProps().isBackBlocked).toBe(true);
    expect(getMetadataProviderProps()).toMatchObject({
      hasGoogleBooksApiKey: false,
      apiKeyInput: "temp",
      isSaving: true,
    });
    uSavingSnapshot();

    // 2. 通常マウント時の初期読込(設定済み) -> 入力変更 -> 保存成功(入力クリア & isBackBlocked 遷移) -> 削除成功
    const saveDeferred = createDeferred<{
      readonly googleBooksApiKey: string | null;
    }>();
    const clearDeferred = createDeferred<{
      readonly googleBooksApiKey: string | null;
    }>();
    const metadataSettingsRepo = createMockMetadataSettingsRepo({
      getSettings: vi.fn(async () => ({
        googleBooksApiKey: "AIzaSy-existing",
      })),
      saveGoogleBooksApiKey: vi
        .fn()
        .mockImplementationOnce(() => saveDeferred.promise)
        .mockRejectedValueOnce(new Error("save failed")),
      clearGoogleBooksApiKey: vi
        .fn()
        .mockImplementationOnce(() => clearDeferred.promise)
        .mockRejectedValueOnce(new Error("clear failed")),
    });
    const blockedHistory: boolean[] = [];
    const logger = createDiagnosticLogger();
    const metadataRequestController = new MetadataRequestController({
      httpClient: new MockMetadataHttpClient(),
    });
    const clearCooldownSpy = vi.spyOn(
      metadataRequestController,
      "clearCooldown",
    );

    const { unmount } = await renderSettings(
      {
        metadataSettingsRepo,
        metadataRequestController,
        routerProbe: (blocked) => blockedHistory.push(blocked),
      },
      { logger },
    );

    expect(getMetadataProviderProps().hasGoogleBooksApiKey).toBe(true);

    // 空白のみ入力の保存は抑止
    act(() => {
      getMetadataProviderProps().onChangeApiKeyInput("   ");
    });
    await act(async () => {
      getMetadataProviderProps().onSaveApiKey();
      await flushMicrotasks();
    });
    expect(metadataSettingsRepo.saveGoogleBooksApiKey).not.toHaveBeenCalled();

    // 有効なキーを入力して保存実行 -> 保存中は isBackBlocked=true、多重呼び出し抑止
    act(() => {
      getMetadataProviderProps().onChangeApiKeyInput("  AIzaSy-new-secret  ");
    });
    act(() => {
      getMetadataProviderProps().onSaveApiKey();
      getMetadataProviderProps().onSaveApiKey();
      getMetadataProviderProps().onClearApiKey();
    });
    expect(getMetadataProviderProps().isSaving).toBe(true);
    expect(getHeaderProps().isBackBlocked).toBe(true);
    expect(blockedHistory.at(-1)).toBe(true);
    expect(metadataSettingsRepo.saveGoogleBooksApiKey).toHaveBeenCalledTimes(1);
    expect(metadataSettingsRepo.saveGoogleBooksApiKey).toHaveBeenCalledWith(
      "AIzaSy-new-secret",
    );
    expect(metadataSettingsRepo.clearGoogleBooksApiKey).not.toHaveBeenCalled();

    await act(async () => {
      saveDeferred.resolve({ googleBooksApiKey: "AIzaSy-new-secret" });
      await flushMicrotasks();
    });
    expect(getMetadataProviderProps()).toMatchObject({
      hasGoogleBooksApiKey: true,
      apiKeyInput: "",
      isSaving: false,
      feedbackMessage: "Google Books API キーを端末ローカルに保存しました。",
      errorMessage: null,
    });
    expect(clearCooldownSpy).toHaveBeenCalledTimes(1);
    expect(clearCooldownSpy).toHaveBeenCalledWith("google-books");
    expect(getHeaderProps().isBackBlocked).toBe(false);
    // 診断ログに平文キーが露出していないこと
    expect(logger.formatReport()).not.toContain("AIzaSy-new-secret");

    // 入力変更時に feedbackMessage がクリアされること
    act(() => {
      getMetadataProviderProps().onChangeApiKeyInput("next-key");
    });
    expect(getMetadataProviderProps().feedbackMessage).toBeNull();

    // 保存失敗時はエラーメッセージを表示し入力は残す（clearCooldown は呼ばれない）
    await act(async () => {
      getMetadataProviderProps().onSaveApiKey();
      await flushMicrotasks();
    });
    expect(getMetadataProviderProps()).toMatchObject({
      isSaving: false,
      errorMessage: "Google Books API キーの保存に失敗しました。",
    });
    expect(clearCooldownSpy).toHaveBeenCalledTimes(1);

    // 削除実行 -> 処理中は isBackBlocked=true -> 完了後は未設定へ復帰
    act(() => {
      getMetadataProviderProps().onClearApiKey();
    });
    expect(getMetadataProviderProps().isSaving).toBe(true);
    expect(getHeaderProps().isBackBlocked).toBe(true);

    await act(async () => {
      clearDeferred.resolve({ googleBooksApiKey: null });
      await flushMicrotasks();
    });
    expect(getMetadataProviderProps()).toMatchObject({
      hasGoogleBooksApiKey: false,
      apiKeyInput: "",
      isSaving: false,
      feedbackMessage:
        "Google Books API キーを削除しました（キーレスモードへ復帰）。",
      errorMessage: null,
    });
    expect(clearCooldownSpy).toHaveBeenCalledTimes(2);
    expect(clearCooldownSpy).toHaveBeenLastCalledWith("google-books");
    expect(getHeaderProps().isBackBlocked).toBe(false);

    // 削除失敗時はエラーメッセージ表示（clearCooldown は呼ばれない）
    await act(async () => {
      getMetadataProviderProps().onClearApiKey();
      await flushMicrotasks();
    });
    expect(getMetadataProviderProps()).toMatchObject({
      isSaving: false,
      errorMessage: "Google Books API キーの削除に失敗しました。",
    });
    expect(clearCooldownSpy).toHaveBeenCalledTimes(2);

    unmount();

    // 3. 初期読込失敗および stale / unmount レースガード
    const failingMetaRepo = createMockMetadataSettingsRepo({
      getSettings: vi.fn(async () => {
        throw new Error("read failed");
      }),
    });
    const { unmount: uReadFail } = await renderSettings({
      metadataSettingsRepo: failingMetaRepo,
    });
    expect(getMetadataProviderProps().errorMessage).toBe(
      "書誌 API 設定の読み込みに失敗しました。",
    );
    uReadFail();

    // 初期読込中に保存が先行した場合、古い初期読込の resolve / reject は無視されること
    const slowGetResolve = createDeferred<{
      readonly googleBooksApiKey: string | null;
    }>();
    const raceMetaRepo1 = createMockMetadataSettingsRepo({
      getSettings: vi.fn(() => slowGetResolve.promise),
    });
    const { unmount: uRace1 } = await renderSettings({
      metadataSettingsRepo: raceMetaRepo1,
    });
    act(() => {
      getMetadataProviderProps().onChangeApiKeyInput("AIzaSy-fresh");
    });
    await act(async () => {
      getMetadataProviderProps().onSaveApiKey();
      await flushMicrotasks();
    });
    await act(async () => {
      slowGetResolve.resolve({ googleBooksApiKey: null });
      await flushMicrotasks();
    });
    expect(getMetadataProviderProps().hasGoogleBooksApiKey).toBe(true);
    uRace1();

    const slowGetReject = createDeferred<{
      readonly googleBooksApiKey: string | null;
    }>();
    const raceMetaRepo2 = createMockMetadataSettingsRepo({
      getSettings: vi.fn(() => slowGetReject.promise),
    });
    const { unmount: uRace2 } = await renderSettings({
      metadataSettingsRepo: raceMetaRepo2,
    });
    uRace2();
    await act(async () => {
      slowGetReject.reject(new Error("after unmount"));
      await flushMicrotasks();
    });

    // save / clear 中に unmount しても安全に終了すること (resolve & reject 両分岐)
    const unmountSaveResolve = createDeferred<{
      readonly googleBooksApiKey: string | null;
    }>();
    const unmountSaveRepo1 = createMockMetadataSettingsRepo({
      saveGoogleBooksApiKey: vi.fn(() => unmountSaveResolve.promise),
    });
    const { unmount: uSave1 } = await renderSettings({
      metadataSettingsRepo: unmountSaveRepo1,
    });
    act(() => {
      getMetadataProviderProps().onChangeApiKeyInput("AIzaSy-unmount");
    });
    act(() => {
      getMetadataProviderProps().onSaveApiKey();
    });
    uSave1();
    await act(async () => {
      unmountSaveResolve.resolve({ googleBooksApiKey: "AIzaSy-unmount" });
      await flushMicrotasks();
    });

    const unmountSaveReject = createDeferred<{
      readonly googleBooksApiKey: string | null;
    }>();
    const unmountSaveRepo2 = createMockMetadataSettingsRepo({
      saveGoogleBooksApiKey: vi.fn(() => unmountSaveReject.promise),
    });
    const { unmount: uSave2 } = await renderSettings({
      metadataSettingsRepo: unmountSaveRepo2,
    });
    act(() => {
      getMetadataProviderProps().onChangeApiKeyInput("AIzaSy-unmount-err");
    });
    act(() => {
      getMetadataProviderProps().onSaveApiKey();
    });
    uSave2();
    await act(async () => {
      unmountSaveReject.reject(new Error("unmount save err"));
      await flushMicrotasks();
    });

    const unmountClearResolve = createDeferred<{
      readonly googleBooksApiKey: string | null;
    }>();
    const unmountClearRepo1 = createMockMetadataSettingsRepo({
      clearGoogleBooksApiKey: vi.fn(() => unmountClearResolve.promise),
    });
    const { unmount: uClear1 } = await renderSettings({
      metadataSettingsRepo: unmountClearRepo1,
    });
    act(() => {
      getMetadataProviderProps().onClearApiKey();
    });
    uClear1();
    await act(async () => {
      unmountClearResolve.resolve({ googleBooksApiKey: null });
      await flushMicrotasks();
    });

    const unmountClearReject = createDeferred<{
      readonly googleBooksApiKey: string | null;
    }>();
    const unmountClearRepo2 = createMockMetadataSettingsRepo({
      clearGoogleBooksApiKey: vi.fn(() => unmountClearReject.promise),
    });
    const { unmount: uClear2 } = await renderSettings({
      metadataSettingsRepo: unmountClearRepo2,
    });
    act(() => {
      getMetadataProviderProps().onClearApiKey();
    });
    uClear2();
    await act(async () => {
      unmountClearReject.reject(new Error("unmount clear err"));
      await flushMicrotasks();
    });
  });

  it("MetadataProviderSectionへ書誌自動補完スナップショット/ストア状態・再照会ハンドラ・全ルート操作syncQueueを配線すること (AC-ST-10, AC-ST-11)", async () => {
    // 1. ConnectedWithRoots ストーリー: initialSnapshot.metadataEnrichmentState を伝達
    const { unmount: u1 } = await renderAndFlush(<ConnectedWithRoots />);
    expect(getMetadataProviderProps()).toMatchObject({
      syncPhase: "completed",
      isBackBlocked: false,
      enrichmentState: {
        phase: "idle",
        totalCount: 10,
        resolvedCount: 6,
        pendingCount: 1,
        notFoundCount: 2,
        lockedCount: 1,
      },
    });
    u1();

    // 2. Unlinked ストーリー: metadataEnrichmentState 省略時は既定スナップショットへフォールバック
    const { unmount: u2 } = await renderAndFlush(<Unlinked />);
    expect(getMetadataProviderProps().enrichmentState).toEqual(
      INITIAL_METADATA_ENRICHMENT_SNAPSHOT,
    );
    u2();

    // 3. 通常マウント時: useMetadataEnrichmentStateStore 購読・retryNotFoundMetadata 呼出・ルート5操作の syncQueue 呼出
    const initialEnrichmentSnapshot = {
      phase: "idle" as const,
      totalCount: 8,
      resolvedCount: 5,
      pendingCount: 0,
      notFoundCount: 2,
      lockedCount: 1,
      activeSeriesId: null,
      pauseReasons: [],
    };
    const metadataEnrichmentScheduler = createMockMetadataEnrichmentScheduler({
      getSnapshot: vi.fn(() => initialEnrichmentSnapshot),
    });
    const authBridge = createMockGoogleAuthBridge({
      getCachedSession: vi.fn(() => ({
        email: "reader@example.com",
        accessToken: "ya29.ok",
        expiresAt: Date.now() + 3_600_000,
        hasAppDataScope: true,
      })),
    });
    const syncRootsRepo = createMockSyncRootsRepo({
      listActive: vi
        .fn()
        .mockResolvedValueOnce([
          createSampleRoot({
            folderId: "folder-a",
            enabled: 1,
            metadataFetchEnabled: 1,
          }),
        ])
        .mockResolvedValueOnce([
          createSampleRoot({
            folderId: "folder-a",
            enabled: 1,
            metadataFetchEnabled: 1,
          }),
          createSampleRoot({
            folderId: "folder-b",
            enabled: 1,
            metadataFetchEnabled: 1,
          }),
        ])
        .mockResolvedValueOnce([
          createSampleRoot({
            folderId: "folder-a",
            enabled: 1,
            metadataFetchEnabled: 1,
          }),
          createSampleRoot({
            folderId: "folder-b",
            enabled: 1,
            metadataFetchEnabled: 1,
          }),
          createSampleRoot({
            folderId: "folder-c",
            enabled: 1,
            metadataFetchEnabled: 1,
          }),
        ])
        .mockResolvedValueOnce([
          createSampleRoot({
            folderId: "folder-a",
            enabled: 0,
            metadataFetchEnabled: 1,
          }),
          createSampleRoot({
            folderId: "folder-b",
            enabled: 1,
            metadataFetchEnabled: 1,
          }),
          createSampleRoot({
            folderId: "folder-c",
            enabled: 1,
            metadataFetchEnabled: 1,
          }),
        ])
        .mockResolvedValueOnce([
          createSampleRoot({
            folderId: "folder-a",
            enabled: 0,
            metadataFetchEnabled: 0,
          }),
          createSampleRoot({
            folderId: "folder-b",
            enabled: 1,
            metadataFetchEnabled: 1,
          }),
          createSampleRoot({
            folderId: "folder-c",
            enabled: 1,
            metadataFetchEnabled: 1,
          }),
        ])
        .mockResolvedValueOnce([
          createSampleRoot({
            folderId: "folder-b",
            enabled: 1,
            metadataFetchEnabled: 1,
          }),
          createSampleRoot({
            folderId: "folder-c",
            enabled: 1,
            metadataFetchEnabled: 1,
          }),
        ]),
    });

    await renderSettings({
      authBridge,
      syncRootsRepo,
      metadataEnrichmentScheduler,
    });

    expect(getMetadataProviderProps()).toMatchObject({
      syncPhase: "idle",
      isBackBlocked: false,
      enrichmentState: initialEnrichmentSnapshot,
    });

    // store 更新が即時反映されること
    act(() => {
      useMetadataEnrichmentStateStore.setState({
        phase: "running",
        pendingCount: 2,
        notFoundCount: 1,
        activeSeriesId: "series-2",
      });
      useDriveSyncStateStore.setState({ phase: "syncing" });
    });
    expect(getMetadataProviderProps()).toMatchObject({
      syncPhase: "syncing",
      enrichmentState: {
        phase: "running",
        totalCount: 8,
        resolvedCount: 5,
        pendingCount: 2,
        notFoundCount: 1,
        lockedCount: 1,
        activeSeriesId: "series-2",
        pauseReasons: [],
      },
    });

    act(() => {
      useDriveSyncStateStore.setState({ phase: "idle" });
    });

    // 再照会ボタンコールバック -> retryNotFoundMetadata()
    act(() => {
      getMetadataProviderProps().onRetryNotFoundMetadata();
    });
    expect(
      metadataEnrichmentScheduler.retryNotFoundMetadata,
    ).toHaveBeenCalledTimes(1);

    const syncQueueMock = vi.mocked(metadataEnrichmentScheduler.syncQueue);
    syncQueueMock.mockClear();

    // 1. URL/ID によるルート追加 -> syncQueue
    act(() => {
      getSyncRootsProps().onChangeFolderInput("folder-b");
    });
    await act(async () => {
      getSyncRootsProps().onAddFolderByInput();
      await flushMicrotasks();
      await flushMicrotasks();
    });
    expect(syncQueueMock).toHaveBeenCalledTimes(1);

    // 2. ピッカー確定によるルート追加 -> syncQueue
    await act(async () => {
      getPickerProps().onSelectFolder({ id: "folder-c", name: "Folder C" });
      await flushMicrotasks();
      await flushMicrotasks();
    });
    expect(syncQueueMock).toHaveBeenCalledTimes(2);

    // 3. 同期有効/無効トグル -> syncQueue
    await act(async () => {
      getSyncRootsProps().onToggleRootEnabled("folder-a", false);
      await flushMicrotasks();
      await flushMicrotasks();
    });
    expect(syncQueueMock).toHaveBeenCalledTimes(3);

    // 4. 書誌連携 ON/OFF トグル -> syncQueue
    await act(async () => {
      getSyncRootsProps().onToggleRootMetadataFetch("folder-a", false);
      await flushMicrotasks();
      await flushMicrotasks();
    });
    expect(syncQueueMock).toHaveBeenCalledTimes(4);

    // 5. ルート登録解除 -> syncQueue
    await act(async () => {
      getSyncRootsProps().onRemoveRoot("folder-a");
      await flushMicrotasks();
      await flushMicrotasks();
    });
    expect(syncQueueMock).toHaveBeenCalledTimes(5);
  });

  it("WingSettingsEditingストーリーの描画と、館メタ設定の開閉・保存(isBackBlocked連動)・null/例外ロールバック・排他ガードが動作すること (AC-ST-06, AC-ST-12)", async () => {
    // 1. WingSettingsEditing ストーリーで editingWingFolderId が子へ配線されること
    const { unmount: unmountStory } = await renderAndFlush(
      <WingSettingsEditing />,
    );
    expect(getSyncRootsProps().editingWingFolderId).toBe(
      "1AbCdEfGhIjKlMnOpQrStUvWxYz",
    );
    expect(getSyncRootsProps().isSavingSyncRoot).toBe(false);
    unmountStory();

    // 2. 実サービス統合: 未連携状態でも館設定の開閉・保存が動作すること
    const rootA = createSampleRoot({
      folderId: "folder-a",
      folderName: "Comics",
      displayName: null,
      iconPreset: "manga",
      themePreset: "amber",
    });
    const rootB = createSampleRoot({
      folderId: "folder-b",
      folderName: "Novels",
      displayName: null,
      iconPreset: "novel",
      themePreset: "emerald",
    });

    const updateDeferred = createDeferred<DriveSyncRootRecord | null>();
    const syncRootsRepo = createMockSyncRootsRepo({
      listActive: vi.fn(async () => [rootA, rootB]),
      updateWingSettings: vi.fn(() => updateDeferred.promise),
    });
    const logger = createDiagnosticLogger(20);
    const blockedStates: boolean[] = [];

    await renderSettings(
      {
        syncRootsRepo,
        routerProbe: (blocked) => blockedStates.push(blocked),
      },
      { logger },
    );

    expect(getSyncRootsProps().editingWingFolderId).toBeNull();

    // 展開トグル
    act(() => {
      getSyncRootsProps().onToggleWingEditor?.("folder-a");
    });
    expect(getSyncRootsProps().editingWingFolderId).toBe("folder-a");

    // 保存実行中: isSavingSyncRoot=true, isBackBlocked=true、再入・他操作がブロックされること
    act(() => {
      getSyncRootsProps().onSaveWingSettings?.("folder-a", {
        displayName: "少年マンガ館",
        iconPreset: "hall",
        themePreset: "sapphire",
      });
    });

    expect(getSyncRootsProps().isSavingSyncRoot).toBe(true);
    expect(getHeaderProps().isBackBlocked).toBe(true);
    expect(blockedStates.at(-1)).toBe(true);

    // 保存中の再入・開閉・他ルート操作はすべて抑止される
    act(() => {
      getSyncRootsProps().onToggleWingEditor?.(null);
      getSyncRootsProps().onSaveWingSettings?.("folder-a", {
        displayName: "重複送信",
        iconPreset: "star",
        themePreset: "rose",
      });
      getSyncRootsProps().onToggleRootEnabled("folder-a", false);
      getSyncRootsProps().onToggleRootMetadataFetch("folder-a", false);
      getSyncRootsProps().onRemoveRoot("folder-a");
    });
    expect(syncRootsRepo.updateWingSettings).toHaveBeenCalledTimes(1);
    expect(syncRootsRepo.setEnabled).not.toHaveBeenCalled();
    expect(syncRootsRepo.setMetadataFetchEnabled).not.toHaveBeenCalled();
    expect(syncRootsRepo.removeRoot).not.toHaveBeenCalled();

    // 保存成功: 更新後レコードが反映され、パネルが閉じ、isBackBlocked が解除される
    const updatedRootA: DriveSyncRootRecord = {
      ...rootA,
      displayName: "少年マンガ館",
      iconPreset: "hall",
      themePreset: "sapphire",
      updatedAt: 1_730_000_999_000,
    };
    await act(async () => {
      vi.mocked(syncRootsRepo.listActive).mockResolvedValueOnce([
        updatedRootA,
        rootB,
      ]);
      updateDeferred.resolve(updatedRootA);
      await flushMicrotasks();
      await flushMicrotasks();
    });

    expect(getSyncRootsProps().isSavingSyncRoot).toBe(false);
    expect(getHeaderProps().isBackBlocked).toBe(false);
    expect(getSyncRootsProps().editingWingFolderId).toBeNull();
    expect(getSyncRootsProps().errorMessage).toBeNull();
    expect(getSyncRootsProps().roots).toEqual([updatedRootA, rootB]);

    // 3. null 返却時: 直前の状態へロールバック＋エラー表示＋logger.warn 記録
    act(() => {
      getSyncRootsProps().onToggleWingEditor?.("folder-a");
    });
    vi.mocked(syncRootsRepo.updateWingSettings).mockResolvedValueOnce(null);
    await act(async () => {
      getSyncRootsProps().onSaveWingSettings?.("folder-a", {
        displayName: "消えた館",
        iconPreset: "star",
        themePreset: "rose",
      });
      await flushMicrotasks();
    });

    expect(getSyncRootsProps().roots).toEqual([updatedRootA, rootB]);
    expect(getSyncRootsProps().editingWingFolderId).toBe("folder-a");
    expect(getSyncRootsProps().errorMessage).toContain("館設定の保存に失敗");
    expect(logger.getEntries().some((entry) => entry.level === "warn")).toBe(
      true,
    );

    // 4. 例外送出時: 直前の状態へロールバック＋エラー表示＋logger.warn 記録
    vi.mocked(syncRootsRepo.updateWingSettings).mockRejectedValueOnce(
      new Error("DB write failed"),
    );
    await act(async () => {
      getSyncRootsProps().onSaveWingSettings?.("folder-a", {
        displayName: "例外の館",
        iconPreset: "art",
        themePreset: "violet",
      });
      await flushMicrotasks();
    });

    expect(getSyncRootsProps().roots).toEqual([updatedRootA, rootB]);
    expect(getSyncRootsProps().editingWingFolderId).toBe("folder-a");
    expect(getSyncRootsProps().errorMessage).toBe(
      "館設定の保存に失敗しました。",
    );

    // 5. 同期中 (isSyncing=true) は開閉・保存を抑止
    act(() => {
      useDriveSyncStateStore.setState({ phase: "syncing" });
    });
    act(() => {
      getSyncRootsProps().onToggleWingEditor?.(null);
      getSyncRootsProps().onSaveWingSettings?.("folder-a", {
        displayName: "同期中送信",
        iconPreset: "manga",
        themePreset: "amber",
      });
    });
    expect(getSyncRootsProps().editingWingFolderId).toBe("folder-a");
    expect(syncRootsRepo.updateWingSettings).toHaveBeenCalledTimes(3);

    act(() => {
      useDriveSyncStateStore.setState({ phase: "idle" });
    });

    // 6. 編集中ルートを削除した場合は編集パネルを閉じる（別ルート削除時は維持）
    vi.mocked(syncRootsRepo.listActive).mockResolvedValueOnce([updatedRootA]);
    await act(async () => {
      getSyncRootsProps().onRemoveRoot("folder-b");
      await flushMicrotasks();
      await flushMicrotasks();
    });
    expect(getSyncRootsProps().editingWingFolderId).toBe("folder-a");

    vi.mocked(syncRootsRepo.listActive).mockResolvedValueOnce([]);
    await act(async () => {
      getSyncRootsProps().onRemoveRoot("folder-a");
      await flushMicrotasks();
      await flushMicrotasks();
    });
    expect(getSyncRootsProps().editingWingFolderId).toBeNull();

    // 7. アンマウント後に updateWingSettings が resolve / reject しても安全に破棄される
    const lateResolve = createDeferred<DriveSyncRootRecord | null>();
    const lateRepo1 = createMockSyncRootsRepo({
      listActive: vi.fn(async () => [rootA]),
      updateWingSettings: vi.fn(() => lateResolve.promise),
    });
    const { unmount: unmount1 } = await renderSettings({
      syncRootsRepo: lateRepo1,
    });
    act(() => {
      getSyncRootsProps().onSaveWingSettings?.("folder-a", {
        displayName: "遅延成功",
        iconPreset: "manga",
        themePreset: "amber",
      });
    });
    unmount1();
    await act(async () => {
      lateResolve.resolve(updatedRootA);
      await flushMicrotasks();
    });

    const lateReject = createDeferred<DriveSyncRootRecord | null>();
    const lateRepo2 = createMockSyncRootsRepo({
      listActive: vi.fn(async () => [rootA]),
      updateWingSettings: vi.fn(() => lateReject.promise),
    });
    const { unmount: unmount2 } = await renderSettings({
      syncRootsRepo: lateRepo2,
    });
    act(() => {
      getSyncRootsProps().onSaveWingSettings?.("folder-a", {
        displayName: "遅延失敗",
        iconPreset: "manga",
        themePreset: "amber",
      });
    });
    unmount2();
    await act(async () => {
      lateReject.reject(new Error("late failure"));
      await flushMicrotasks();
    });
  });

  it("handleAddFolderByInput・handleOpenFolderPicker・savePickedFolder・handleUpdateWingSettings が同一ティック内でも isSavingSyncRootRef 基準で同期排他されること (AC-ST-06, R1-20)", async () => {
    const session: GoogleAuthSession = {
      email: "reader@example.com",
      accessToken: "ya29.ok",
      expiresAt: Date.now() + 3_600_000,
      hasAppDataScope: true,
    };
    const rootA = createSampleRoot({
      folderId: "folder-a",
      folderName: "Comics",
    });

    const wingDeferred = createDeferred<DriveSyncRootRecord | null>();
    const resolveDeferred = createDeferred<{ id: string; name: string }>();
    const upsertDeferred = createDeferred<DriveSyncRootRecord>();

    const authBridge = createMockGoogleAuthBridge({
      getCachedSession: vi.fn(() => session),
    });
    const syncRootsRepo = createMockSyncRootsRepo({
      listActive: vi.fn(async () => [rootA]),
      updateWingSettings: vi.fn(() => wingDeferred.promise),
      upsertRoot: vi.fn(() => upsertDeferred.promise),
    });
    const folderClient = createMockDriveFolderClient({
      resolveFolderById: vi.fn(() => resolveDeferred.promise),
    });

    await renderSettings({ authBridge, syncRootsRepo, folderClient });

    // 1. handleUpdateWingSettings 開始直後の同一ティックで他ルート操作・ピッカー起動がすべてブロックされる
    act(() => {
      getSyncRootsProps().onChangeFolderInput("folder-new");
    });
    act(() => {
      getSyncRootsProps().onSaveWingSettings?.("folder-a", {
        displayName: "更新中",
        iconPreset: "hall",
        themePreset: "sapphire",
      });
      void getSyncRootsProps().onAddFolderByInput();
      getSyncRootsProps().onOpenFolderPicker();
      getPickerProps().onSelectFolder({ id: "folder-picked", name: "Picked" });
    });
    expect(syncRootsRepo.updateWingSettings).toHaveBeenCalledTimes(1);
    expect(folderClient.resolveFolderById).not.toHaveBeenCalled();
    expect(getPickerProps().isOpen).toBe(false);
    expect(syncRootsRepo.upsertRoot).not.toHaveBeenCalled();

    await act(async () => {
      wingDeferred.resolve(rootA);
      await flushMicrotasks();
    });

    // 2. handleAddFolderByInput 開始直後の同一ティックでピッカー起動・館設定保存・ピッカー確定がブロックされる
    act(() => {
      void getSyncRootsProps().onAddFolderByInput();
      getSyncRootsProps().onOpenFolderPicker();
      getSyncRootsProps().onSaveWingSettings?.("folder-a", {
        displayName: "競合",
        iconPreset: "manga",
        themePreset: "amber",
      });
      getPickerProps().onSelectFolder({ id: "folder-picked", name: "Picked" });
    });
    expect(folderClient.resolveFolderById).toHaveBeenCalledTimes(1);
    expect(getPickerProps().isOpen).toBe(false);
    expect(syncRootsRepo.updateWingSettings).toHaveBeenCalledTimes(1);
    expect(syncRootsRepo.upsertRoot).not.toHaveBeenCalled();

    await act(async () => {
      resolveDeferred.resolve({ id: "folder-new", name: "Folder New" });
      await flushMicrotasks();
    });
    await act(async () => {
      upsertDeferred.resolve(createSampleRoot({ folderId: "folder-new" }));
      await flushMicrotasks();
    });

    // 3. savePickedFolder 開始直後の同一ティックで URL/ID 追加・ピッカー再起動・館設定保存・ピッカー閉鎖がブロックされる
    const pickerUpsertDeferred = createDeferred<DriveSyncRootRecord>();
    vi.mocked(syncRootsRepo.upsertRoot).mockImplementationOnce(
      () => pickerUpsertDeferred.promise,
    );
    await act(async () => {
      getSyncRootsProps().onOpenFolderPicker();
      await flushMicrotasks();
    });
    expect(getPickerProps().isOpen).toBe(true);

    act(() => {
      getSyncRootsProps().onChangeFolderInput("folder-race");
    });
    act(() => {
      getPickerProps().onSelectFolder({ id: "folder-picked", name: "Picked" });
      void getSyncRootsProps().onAddFolderByInput();
      getSyncRootsProps().onSaveWingSettings?.("folder-a", {
        displayName: "競合2",
        iconPreset: "manga",
        themePreset: "amber",
      });
      getPickerProps().onClose();
    });
    expect(syncRootsRepo.upsertRoot).toHaveBeenCalledTimes(2);
    expect(folderClient.resolveFolderById).toHaveBeenCalledTimes(1);
    expect(syncRootsRepo.updateWingSettings).toHaveBeenCalledTimes(1);
    expect(getPickerProps().isOpen).toBe(true);

    await act(async () => {
      pickerUpsertDeferred.resolve(
        createSampleRoot({ folderId: "folder-picked" }),
      );
      await flushMicrotasks();
    });
    expect(getPickerProps().isOpen).toBe(false);
  });

  it("WithSecretWingVisibleストーリーでinitialSnapshot.isSecretVisibleがDriveSyncRootsSectionへ決定論的に渡されること (AC-ST-14)", () => {
    render(<WithSecretWingVisible />);

    expect(getSyncRootsProps().isSecretVisible).toBe(true);
    expect(getSyncRootsProps().roots).toHaveLength(2);
    expect(getSyncRootsProps().roots[1]?.isSecret).toBe(1);
  });

  it("シークレット館ON/OFF切替（setSecret・保存中isBackBlocked・書誌キュー再同期・0件時hideSecretMode・失敗時ロールバック・アンマウント耐性）および削除時hideSecretMode連動が動作すること (AC-ST-14)", async () => {
    const rootA = createSampleRoot({
      folderId: "folder-a",
      folderName: "通常館A",
      metadataFetchEnabled: 1,
      isSecret: 0,
    });
    const rootB = createSampleRoot({
      folderId: "folder-b",
      folderName: "秘密館B",
      metadataFetchEnabled: 0,
      isSecret: 1,
    });

    const setSecretDeferred = createDeferred<DriveSyncRootRecord | null>();
    const setSecretMock = vi
      .fn<DriveSyncRootsRepository["setSecret"]>()
      .mockImplementationOnce(() => setSecretDeferred.promise);
    const listActiveMock = vi
      .fn<DriveSyncRootsRepository["listActive"]>()
      .mockResolvedValue([rootA, rootB]);

    const syncRootsRepo = createMockSyncRootsRepo({
      listActive: listActiveMock,
      setSecret: setSecretMock,
    });
    const enrichmentScheduler = createMockMetadataEnrichmentScheduler();

    const { unmount } = await renderSettings({
      syncRootsRepo,
      metadataEnrichmentScheduler: enrichmentScheduler,
    });
    vi.mocked(enrichmentScheduler.syncQueue).mockClear();

    // 1. onToggleSecretVisible で useSecretModeStore がトグルされる
    expect(getSyncRootsProps().isSecretVisible).toBe(false);
    act(() => {
      getSyncRootsProps().onToggleSecretVisible?.();
    });
    expect(useSecretModeStore.getState().isSecretVisible).toBe(true);
    expect(getSyncRootsProps().isSecretVisible).toBe(true);

    // 2. folder-a をシークレット ON へ切替（保存中 isSavingSyncRoot/isBackBlocked=true、書誌連携 OFF 連動）
    act(() => {
      void getSyncRootsProps().onToggleRootSecret?.("folder-a", true);
    });
    expect(getSyncRootsProps().isSavingSyncRoot).toBe(true);
    expect(getHeaderProps().isBackBlocked).toBe(true);
    expect(getSyncRootsProps().roots[0]).toMatchObject({
      folderId: "folder-a",
      isSecret: 1,
      metadataFetchEnabled: 0,
    });

    // 保存中の二重呼出はガードされる
    act(() => {
      void getSyncRootsProps().onToggleRootSecret?.("folder-b", false);
    });
    expect(setSecretMock).toHaveBeenCalledTimes(1);

    const rootASecretOn: DriveSyncRootRecord = {
      ...rootA,
      isSecret: 1,
      metadataFetchEnabled: 0,
      updatedAt: 2000,
    };
    listActiveMock.mockResolvedValueOnce([rootASecretOn, rootB]);
    await act(async () => {
      setSecretDeferred.resolve(rootASecretOn);
      await flushMicrotasks();
      await flushMicrotasks();
    });
    expect(getSyncRootsProps().isSavingSyncRoot).toBe(false);
    expect(getHeaderProps().isBackBlocked).toBe(false);
    expect(enrichmentScheduler.syncQueue).toHaveBeenCalledTimes(1);
    expect(useSecretModeStore.getState().isSecretVisible).toBe(true);

    // 3. 同期実行中は onToggleRootSecret がガードされる
    act(() => {
      useDriveSyncStateStore.setState({ phase: "syncing" });
    });
    act(() => {
      void getSyncRootsProps().onToggleRootSecret?.("folder-a", false);
    });
    expect(setSecretMock).toHaveBeenCalledTimes(1);
    act(() => {
      useDriveSyncStateStore.setState({ phase: "idle" });
    });

    // 4. setSecret が null を返した場合は直前の syncRoots へロールバック＋エラー通知
    setSecretMock.mockResolvedValueOnce(null);
    await act(async () => {
      await getSyncRootsProps().onToggleRootSecret?.("folder-a", false);
    });
    expect(getSyncRootsProps().roots[0]?.isSecret).toBe(1);
    expect(getSyncRootsProps().errorMessage).toContain(
      "対象フォルダが見つかりません",
    );

    // 5. setSecret が例外送出した場合はロールバック＋エラー通知
    setSecretMock.mockRejectedValueOnce(new Error("db write failed"));
    await act(async () => {
      await getSyncRootsProps().onToggleRootSecret?.("folder-a", false);
    });
    expect(getSyncRootsProps().roots[0]?.isSecret).toBe(1);
    expect(getSyncRootsProps().errorMessage).toBe(
      "ルートフォルダのシークレット館設定更新に失敗しました。",
    );

    // 6. folder-a を OFF に戻しても folder-b が残るため isSecretVisible は維持、
    //    さらに folder-b を削除して全ルートからシークレット館が 0 件になると hideSecretMode() で OFF へ戻る
    const rootASecretOff: DriveSyncRootRecord = {
      ...rootA,
      isSecret: 0,
      metadataFetchEnabled: 0,
      updatedAt: 3000,
    };
    setSecretMock.mockResolvedValueOnce(rootASecretOff);
    listActiveMock.mockResolvedValueOnce([rootASecretOff, rootB]);
    await act(async () => {
      await getSyncRootsProps().onToggleRootSecret?.("folder-a", false);
    });
    expect(useSecretModeStore.getState().isSecretVisible).toBe(true);

    listActiveMock.mockResolvedValueOnce([rootASecretOff]);
    await act(async () => {
      await getSyncRootsProps().onRemoveRoot("folder-b");
    });
    expect(useSecretModeStore.getState().isSecretVisible).toBe(false);

    // 7. 最後のシークレット館を setSecret(false) で OFF にした場合も hideSecretMode() で OFF へ戻る
    const rootASecretOnAgain: DriveSyncRootRecord = {
      ...rootA,
      isSecret: 1,
      metadataFetchEnabled: 0,
      updatedAt: 4000,
    };
    setSecretMock.mockResolvedValueOnce(rootASecretOnAgain);
    listActiveMock.mockResolvedValueOnce([rootASecretOnAgain]);
    await act(async () => {
      await getSyncRootsProps().onToggleRootSecret?.("folder-a", true);
    });
    act(() => {
      getSyncRootsProps().onToggleSecretVisible?.();
    });
    expect(useSecretModeStore.getState().isSecretVisible).toBe(true);

    const rootASecretOffFinal: DriveSyncRootRecord = {
      ...rootA,
      isSecret: 0,
      metadataFetchEnabled: 0,
      updatedAt: 5000,
    };
    setSecretMock.mockResolvedValueOnce(rootASecretOffFinal);
    listActiveMock.mockResolvedValueOnce([rootASecretOffFinal]);
    await act(async () => {
      await getSyncRootsProps().onToggleRootSecret?.("folder-a", false);
    });
    expect(useSecretModeStore.getState().isSecretVisible).toBe(false);

    // 8. 解決前アンマウント（resolve / reject）でエラーにならないこと
    const unmountResolveDeferred = createDeferred<DriveSyncRootRecord | null>();
    setSecretMock.mockImplementationOnce(() => unmountResolveDeferred.promise);
    act(() => {
      void getSyncRootsProps().onToggleRootSecret?.("folder-a", true);
    });
    unmount();
    await act(async () => {
      unmountResolveDeferred.resolve(rootA);
      await flushMicrotasks();
    });

    const unmountRejectDeferred = createDeferred<DriveSyncRootRecord | null>();
    const repo2 = createMockSyncRootsRepo({
      listActive: vi.fn(async () => [rootA]),
      setSecret: vi.fn(() => unmountRejectDeferred.promise),
    });
    const rendered2 = await renderSettings({ syncRootsRepo: repo2 });
    act(() => {
      void getSyncRootsProps().onToggleRootSecret?.("folder-a", true);
    });
    rendered2.unmount();
    await act(async () => {
      unmountRejectDeferred.reject(new Error("late failure"));
      await flushMicrotasks();
    });
  });

  it("全ルート更新ハンドラ（有効化・書誌連携・削除・シークレット・館設定）がisSavingSyncRootで排他ロック統一され、連続操作時もDB更新後のlistActive確定・キュー同期・hideSecretModeが欠落しないこと (R1-11)", async () => {
    const rootA = createSampleRoot({
      folderId: "folder-a",
      folderName: "通常館A",
      enabled: 1,
      metadataFetchEnabled: 1,
      isSecret: 0,
    });
    const rootB = createSampleRoot({
      folderId: "folder-b",
      folderName: "秘密館B",
      enabled: 1,
      metadataFetchEnabled: 0,
      isSecret: 1,
    });

    const setEnabledDeferred = createDeferred<DriveSyncRootRecord | null>();
    const setMetadataDeferred = createDeferred<DriveSyncRootRecord | null>();
    const removeDeferred = createDeferred<void>();

    const setEnabledMock = vi
      .fn<DriveSyncRootsRepository["setEnabled"]>()
      .mockImplementationOnce(() => setEnabledDeferred.promise);
    const setMetadataMock = vi
      .fn<DriveSyncRootsRepository["setMetadataFetchEnabled"]>()
      .mockImplementationOnce(() => setMetadataDeferred.promise);
    const removeRootMock = vi
      .fn<DriveSyncRootsRepository["removeRoot"]>()
      .mockImplementationOnce(() => removeDeferred.promise);
    const setSecretMock = vi
      .fn<DriveSyncRootsRepository["setSecret"]>()
      .mockResolvedValue({ ...rootA, isSecret: 1, metadataFetchEnabled: 0 });
    const updateWingMock = vi
      .fn<DriveSyncRootsRepository["updateWingSettings"]>()
      .mockResolvedValue({ ...rootA, displayName: "更新館A" });
    const listActiveMock = vi
      .fn<DriveSyncRootsRepository["listActive"]>()
      .mockResolvedValueOnce([rootA, rootB]);

    const syncRootsRepo = createMockSyncRootsRepo({
      listActive: listActiveMock,
      setEnabled: setEnabledMock,
      setMetadataFetchEnabled: setMetadataMock,
      removeRoot: removeRootMock,
      setSecret: setSecretMock,
      updateWingSettings: updateWingMock,
    });
    const coverScheduler = createMockCoverExtractionScheduler();
    const enrichmentScheduler = createMockMetadataEnrichmentScheduler();

    const { unmount } = await renderSettings({
      syncRootsRepo,
      coverExtractionScheduler: coverScheduler,
      metadataEnrichmentScheduler: enrichmentScheduler,
    });
    vi.mocked(coverScheduler.syncQueue).mockClear();
    vi.mocked(enrichmentScheduler.syncQueue).mockClear();

    // 1. handleToggleRootEnabled 実行中は isSavingSyncRoot/isBackBlocked=true で後続操作を排他ロックし、完了時に listActive & syncBackgroundQueues を必ず実行
    const afterToggleRoots = [{ ...rootA, enabled: 0 as const }, rootB];
    listActiveMock.mockResolvedValueOnce(afterToggleRoots);
    act(() => {
      void getSyncRootsProps().onToggleRootEnabled("folder-a", false);
    });
    expect(getSyncRootsProps().isSavingSyncRoot).toBe(true);
    expect(getHeaderProps().isBackBlocked).toBe(true);
    act(() => {
      void getSyncRootsProps().onRemoveRoot("folder-b");
      void getSyncRootsProps().onToggleRootSecret?.("folder-a", true);
    });
    expect(removeRootMock).not.toHaveBeenCalled();
    expect(setSecretMock).not.toHaveBeenCalled();

    await act(async () => {
      setEnabledDeferred.resolve(afterToggleRoots[0]);
      await flushMicrotasks();
      await flushMicrotasks();
    });
    expect(getSyncRootsProps().isSavingSyncRoot).toBe(false);
    expect(getSyncRootsProps().roots).toEqual(afterToggleRoots);
    expect(coverScheduler.syncQueue).toHaveBeenCalledTimes(1);
    expect(enrichmentScheduler.syncQueue).toHaveBeenCalledTimes(1);

    // 2. handleToggleRootMetadataFetch 実行中も排他ロックし、完了時に listActive & enrichment.syncQueue を実行
    const afterMetaRoots = [
      { ...afterToggleRoots[0], metadataFetchEnabled: 0 as const },
      rootB,
    ];
    listActiveMock.mockResolvedValueOnce(afterMetaRoots);
    act(() => {
      void getSyncRootsProps().onToggleRootMetadataFetch("folder-a", false);
    });
    expect(getSyncRootsProps().isSavingSyncRoot).toBe(true);
    act(() => {
      void getSyncRootsProps().onRemoveRoot("folder-b");
    });
    expect(removeRootMock).not.toHaveBeenCalled();

    await act(async () => {
      setMetadataDeferred.resolve(afterMetaRoots[0]);
      await flushMicrotasks();
      await flushMicrotasks();
    });
    expect(getSyncRootsProps().isSavingSyncRoot).toBe(false);
    expect(getSyncRootsProps().roots).toEqual(afterMetaRoots);
    expect(enrichmentScheduler.syncQueue).toHaveBeenCalledTimes(2);

    // 3. handleRemoveRoot 実行中も排他ロックし、完了時に listActive・syncBackgroundQueues・0件時 hideSecretMode を確実に実行
    act(() => {
      useSecretModeStore.getState().setSecretVisible(true);
    });
    const afterRemoveRoots = [afterMetaRoots[0]];
    listActiveMock.mockResolvedValueOnce(afterRemoveRoots);
    act(() => {
      void getSyncRootsProps().onRemoveRoot("folder-b");
    });
    expect(getSyncRootsProps().isSavingSyncRoot).toBe(true);
    act(() => {
      void getSyncRootsProps().onToggleRootEnabled("folder-a", true);
    });
    expect(setEnabledMock).toHaveBeenCalledTimes(1);

    await act(async () => {
      removeDeferred.resolve(undefined);
      await flushMicrotasks();
      await flushMicrotasks();
    });
    expect(getSyncRootsProps().isSavingSyncRoot).toBe(false);
    expect(getSyncRootsProps().roots).toEqual(afterRemoveRoots);
    expect(coverScheduler.syncQueue).toHaveBeenCalledTimes(2);
    expect(enrichmentScheduler.syncQueue).toHaveBeenCalledTimes(3);
    expect(useSecretModeStore.getState().isSecretVisible).toBe(false);

    // 4. handleToggleRootSecret / handleUpdateWingSettings 成功後も最新 listActive() で state 確定すること
    const authoritativeSecretRoots = [
      { ...afterRemoveRoots[0], isSecret: 1 as const, updatedAt: 9001 },
    ];
    listActiveMock.mockResolvedValueOnce(authoritativeSecretRoots);
    await act(async () => {
      await getSyncRootsProps().onToggleRootSecret?.("folder-a", true);
    });
    expect(getSyncRootsProps().roots).toEqual(authoritativeSecretRoots);

    const authoritativeWingRoots = [
      {
        ...authoritativeSecretRoots[0],
        displayName: "DB確定館名",
        updatedAt: 9002,
      },
    ];
    listActiveMock.mockResolvedValueOnce(authoritativeWingRoots);
    await act(async () => {
      await getSyncRootsProps().onSaveWingSettings?.("folder-a", {
        displayName: "更新館A",
        iconPreset: "archive",
        themePreset: "amber",
      });
    });
    expect(getSyncRootsProps().roots).toEqual(authoritativeWingRoots);

    // 5. handleToggleRootSecret / handleUpdateWingSettings の listActive() 待機中アンマウント耐性
    const secretListDeferred = createDeferred<readonly DriveSyncRootRecord[]>();
    listActiveMock.mockImplementationOnce(() => secretListDeferred.promise);
    act(() => {
      void getSyncRootsProps().onToggleRootSecret?.("folder-a", false);
    });
    await act(async () => {
      await flushMicrotasks();
    });
    unmount();
    await act(async () => {
      secretListDeferred.resolve(authoritativeWingRoots);
      await flushMicrotasks();
    });

    const wingListDeferred = createDeferred<readonly DriveSyncRootRecord[]>();
    const repoWingUnmount = createMockSyncRootsRepo({
      listActive: vi
        .fn<DriveSyncRootsRepository["listActive"]>()
        .mockResolvedValueOnce([rootA])
        .mockImplementationOnce(() => wingListDeferred.promise),
      updateWingSettings: vi.fn(async () => ({
        ...rootA,
        displayName: "アンマウント中",
      })),
    });
    const { unmount: unmountWing } = await renderSettings({
      syncRootsRepo: repoWingUnmount,
    });
    act(() => {
      void getSyncRootsProps().onSaveWingSettings?.("folder-a", {
        displayName: "アンマウント中",
        iconPreset: "archive",
        themePreset: "amber",
      });
    });
    await act(async () => {
      await flushMicrotasks();
    });
    unmountWing();
    await act(async () => {
      wingListDeferred.resolve([rootA]);
      await flushMicrotasks();
    });

    const toggleUnmountDeferred = createDeferred<DriveSyncRootRecord | null>();
    const repoToggleUnmount = createMockSyncRootsRepo({
      listActive: vi.fn(async () => [rootA]),
      setEnabled: vi.fn(() => toggleUnmountDeferred.promise),
    });
    const { unmount: unmountToggle } = await renderSettings({
      syncRootsRepo: repoToggleUnmount,
    });
    act(() => {
      void getSyncRootsProps().onToggleRootEnabled("folder-a", false);
    });
    unmountToggle();
    await act(async () => {
      toggleUnmountDeferred.resolve({ ...rootA, enabled: 0 });
      await flushMicrotasks();
    });
  });

  it("ReaderDefaultSettingsConfiguredストーリーとリーダー既定設定・操作設定バンドルの初期化・編集・初期値戻し・保存・優先度1ブロック・失敗/競合/アンマウント耐性を検証すること (AC-ST-06, AC-ST-15, AC-ST-16)", async () => {
    const customSettings: ReaderSettings = {
      readingDirection: "ltr",
      spreadMode: "single",
      splitSpreadPages: true,
      autoCrop: true,
      shader: {
        sharpness: 0.35,
        whitePoint: 0.94,
        blackPoint: 0.04,
        gamma: 0.9,
      },
    };
    const customInput: ReaderInputSettings = {
      tapPreset: "right-handed",
      customTapGrid: DEFAULT_READER_INPUT_SETTINGS.customTapGrid,
      volumeKeyPagingMode: "standard",
    };
    const editedSettings: ReaderSettings = {
      readingDirection: "rtl",
      spreadMode: "spread",
      splitSpreadPages: true,
      autoCrop: false,
      shader: {
        sharpness: 0.5,
        whitePoint: 0.9,
        blackPoint: 0.1,
        gamma: 1.15,
      },
    };
    const editedInput: ReaderInputSettings = {
      tapPreset: "custom",
      customTapGrid: [
        "none",
        "toggle-hud",
        "prev",
        "next",
        "toggle-hud",
        "prev",
        "next",
        "toggle-temp-spread",
        "none",
      ],
      volumeKeyPagingMode: "inverted",
    };

    // 1. Story 決定論スナップショット描画（input あり・input 省略補完）＆ isSaving: true 時の優先度 1 ブロック
    const { unmount: unmountStory } = await renderAndFlush(
      <ReaderDefaultSettingsConfigured />,
    );
    expect(getReaderDefaultSettingsProps()).toMatchObject({
      settings: customSettings,
      inputSettings: customInput,
      isLoading: false,
      isSaving: false,
      feedbackMessage: "リーダー既定設定を保存しました。",
      errorMessage: null,
    });
    expect(getHeaderProps().isBackBlocked).toBe(false);
    unmountStory();

    const routerBlockedStates: boolean[] = [];
    function SavingStoryObserver() {
      const { isBackBlocked } = useRouter();
      routerBlockedStates.push(isBackBlocked);
      return null;
    }
    const baseSnapshot = ReaderDefaultSettingsConfigured.args.initialSnapshot!;
    const { unmount: unmountSavingStory } = await renderAndFlush(
      <ServiceProvider
        googleAuthBridge={createMockGoogleAuthBridge()}
        driveSyncRootsRepo={createMockSyncRootsRepo()}
        driveFolderClient={createMockDriveFolderClient()}
        driveSyncMetaRepo={createMockDriveSyncMetaRepo()}
        driveSyncEngine={createMockDriveSyncEngine()}
        coverExtractionScheduler={createMockCoverExtractionScheduler()}
        metadataEnrichmentScheduler={createMockMetadataEnrichmentScheduler()}
        metadataSettingsRepo={createMockMetadataSettingsRepo()}
        readerSettingsRepo={createMockReaderSettingsRepo()}
      >
        <RouterProvider initialPath="/settings">
          <SavingStoryObserver />
          <SettingsPage
            initialSnapshot={{
              ...baseSnapshot,
              readerDefaultSettingsState: {
                settings: customSettings,
                isSaving: true,
                feedbackMessage: null,
                errorMessage: "テストエラー",
              },
            }}
          />
        </RouterProvider>
      </ServiceProvider>,
    );
    expect(getReaderDefaultSettingsProps()).toMatchObject({
      settings: customSettings,
      inputSettings: DEFAULT_READER_INPUT_SETTINGS,
      isLoading: false,
      isSaving: true,
      feedbackMessage: null,
      errorMessage: "テストエラー",
    });
    expect(getHeaderProps().isBackBlocked).toBe(true);
    expect(routerBlockedStates.at(-1)).toBe(true);
    unmountSavingStory();

    // 2. マウント読込成功(getDefaultSettingsBundle)・編集・初期値戻し・保存中ブロック(二重送信/編集中保護)・保存失敗・再試行成功(saveDefaultSettingsBundle)
    const logger = createDiagnosticLogger(40);
    const saveDeferred1 = createDeferred<ReaderDefaultSettingsBundle>();
    const saveBundleMock = vi
      .fn<ReaderSettingsRepository["saveDefaultSettingsBundle"]>()
      .mockRejectedValueOnce(new Error("IndexedDB reader save failed"))
      .mockImplementationOnce(() => saveDeferred1.promise);
    const readerRepo = createMockReaderSettingsRepo({
      getDefaultSettingsBundle: vi.fn(async () => ({
        settings: customSettings,
        input: customInput,
      })),
      saveDefaultSettingsBundle: saveBundleMock,
    });

    routerBlockedStates.length = 0;
    const { unmount } = await renderSettings(
      {
        readerSettingsRepo: readerRepo,
        routerProbe: (blocked) => routerBlockedStates.push(blocked),
      },
      { logger },
    );

    expect(readerRepo.getDefaultSettingsBundle).toHaveBeenCalledTimes(1);
    expect(getReaderDefaultSettingsProps().isLoading).toBe(false);
    expect(getReaderDefaultSettingsProps().settings).toEqual(customSettings);
    expect(getReaderDefaultSettingsProps().inputSettings).toEqual(customInput);
    expect(getHeaderProps().isBackBlocked).toBe(false);

    // 変更 -> 失敗保存 -> alert & logger.warn & diagnostics 同期
    act(() => {
      getReaderDefaultSettingsProps().onChangeSettings(editedSettings);
      getReaderDefaultSettingsProps().onChangeInputSettings(editedInput);
    });
    expect(getReaderDefaultSettingsProps().settings).toEqual(editedSettings);
    expect(getReaderDefaultSettingsProps().inputSettings).toEqual(editedInput);

    await act(async () => {
      getReaderDefaultSettingsProps().onSave();
      await flushMicrotasks();
    });
    expect(saveBundleMock).toHaveBeenNthCalledWith(1, {
      settings: editedSettings,
      input: editedInput,
    });
    expect(getReaderDefaultSettingsProps()).toMatchObject({
      settings: editedSettings,
      inputSettings: editedInput,
      isLoading: false,
      isSaving: false,
      feedbackMessage: null,
      errorMessage: "リーダー既定設定の保存に失敗しました。",
    });
    expect(getHeaderProps().isBackBlocked).toBe(false);
    expect(getDiagnosticsProps().entries).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          level: "warn",
          scope: "settings",
          detail: "IndexedDB reader save failed",
        }),
      ]),
    );

    // 画質を初期値に戻す -> エラー・フィードバックがクリアされ settings.shader のみ DEFAULT_SHADER_CORRECTION_PARAMS へ戻る（表示4項目・inputSettings は保持）
    act(() => {
      getReaderDefaultSettingsProps().onResetShader();
    });
    expect(getReaderDefaultSettingsProps()).toMatchObject({
      settings: {
        ...editedSettings,
        shader: DEFAULT_SHADER_CORRECTION_PARAMS,
      },
      inputSettings: editedInput,
      feedbackMessage: null,
      errorMessage: null,
    });

    // 再編集して保存開始 -> 保存中は isBackBlocked=true かつ二重保存/変更/画質リセット抑止
    act(() => {
      getReaderDefaultSettingsProps().onChangeSettings(editedSettings);
      getReaderDefaultSettingsProps().onChangeInputSettings(editedInput);
    });
    act(() => {
      getReaderDefaultSettingsProps().onSave();
    });
    expect(getReaderDefaultSettingsProps().isSaving).toBe(true);
    expect(getHeaderProps().isBackBlocked).toBe(true);
    expect(routerBlockedStates.at(-1)).toBe(true);

    act(() => {
      getReaderDefaultSettingsProps().onSave();
      getReaderDefaultSettingsProps().onChangeSettings(DEFAULT_READER_SETTINGS);
      getReaderDefaultSettingsProps().onChangeInputSettings(
        DEFAULT_READER_INPUT_SETTINGS,
      );
      getReaderDefaultSettingsProps().onResetShader();
    });
    expect(saveBundleMock).toHaveBeenCalledTimes(2);
    expect(saveBundleMock).toHaveBeenNthCalledWith(2, {
      settings: editedSettings,
      input: editedInput,
    });
    expect(getReaderDefaultSettingsProps().settings).toEqual(editedSettings);
    expect(getReaderDefaultSettingsProps().inputSettings).toEqual(editedInput);

    await act(async () => {
      saveDeferred1.resolve({
        settings: editedSettings,
        input: editedInput,
      });
      await flushMicrotasks();
    });
    expect(getReaderDefaultSettingsProps()).toMatchObject({
      settings: editedSettings,
      inputSettings: editedInput,
      isLoading: false,
      isSaving: false,
      feedbackMessage: "リーダー既定設定を保存しました。",
      errorMessage: null,
    });
    expect(getHeaderProps().isBackBlocked).toBe(false);
    expect(getDiagnosticsProps().entries).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          level: "info",
          scope: "settings",
          message: "リーダー既定設定を保存しました",
        }),
      ]),
    );
    unmount();

    // 3. マウント読込失敗時の warn & エラー表示 & isLoading 解除
    const loggerHydrateErr = createDiagnosticLogger(20);
    const { unmount: unmountHydrateErr } = await renderSettings(
      {
        readerSettingsRepo: createMockReaderSettingsRepo({
          getDefaultSettingsBundle: vi
            .fn()
            .mockRejectedValue(new Error("load reader settings failed")),
        }),
      },
      { logger: loggerHydrateErr },
    );
    expect(getReaderDefaultSettingsProps()).toMatchObject({
      settings: DEFAULT_READER_SETTINGS,
      inputSettings: DEFAULT_READER_INPUT_SETTINGS,
      isLoading: false,
      errorMessage: "リーダー既定設定の読み込みに失敗しました。",
    });
    expect(getDiagnosticsProps().entries).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          level: "warn",
          scope: "settings",
          detail: "load reader settings failed",
        }),
      ]),
    );
    unmountHydrateErr();

    // 4. 遅延読込の完了前（resolve/reject 前）は isLoading=true で変更・リセット・保存を抑止（isBackBlocked=false）し、完了後に編集・保存可能になること
    const lateResolveDeferred = createDeferred<ReaderDefaultSettingsBundle>();
    const saveAfterLoadMock = vi.fn<
      ReaderSettingsRepository["saveDefaultSettingsBundle"]
    >(async (bundle) => bundle);
    routerBlockedStates.length = 0;
    const { unmount: unmountLoadingResolve } = await renderSettings({
      readerSettingsRepo: createMockReaderSettingsRepo({
        getDefaultSettingsBundle: vi.fn(() => lateResolveDeferred.promise),
        saveDefaultSettingsBundle: saveAfterLoadMock,
      }),
      routerProbe: (blocked) => routerBlockedStates.push(blocked),
    });

    expect(getReaderDefaultSettingsProps().isLoading).toBe(true);
    expect(getHeaderProps().isBackBlocked).toBe(false);
    expect(routerBlockedStates.at(-1)).toBe(false);

    act(() => {
      getReaderDefaultSettingsProps().onChangeSettings(editedSettings);
      getReaderDefaultSettingsProps().onChangeInputSettings(editedInput);
      getReaderDefaultSettingsProps().onResetShader();
      getReaderDefaultSettingsProps().onSave();
    });
    expect(getReaderDefaultSettingsProps().settings).toEqual(
      DEFAULT_READER_SETTINGS,
    );
    expect(getReaderDefaultSettingsProps().inputSettings).toEqual(
      DEFAULT_READER_INPUT_SETTINGS,
    );
    expect(getReaderDefaultSettingsProps().isSaving).toBe(false);
    expect(saveAfterLoadMock).not.toHaveBeenCalled();

    await act(async () => {
      lateResolveDeferred.resolve({
        settings: customSettings,
        input: customInput,
      });
      await flushMicrotasks();
    });
    expect(getReaderDefaultSettingsProps().isLoading).toBe(false);
    expect(getReaderDefaultSettingsProps().settings).toEqual(customSettings);
    expect(getReaderDefaultSettingsProps().inputSettings).toEqual(customInput);

    act(() => {
      getReaderDefaultSettingsProps().onChangeSettings(editedSettings);
      getReaderDefaultSettingsProps().onChangeInputSettings(editedInput);
    });
    expect(getReaderDefaultSettingsProps().settings).toEqual(editedSettings);
    expect(getReaderDefaultSettingsProps().inputSettings).toEqual(editedInput);
    await act(async () => {
      getReaderDefaultSettingsProps().onSave();
      await flushMicrotasks();
    });
    expect(saveAfterLoadMock).toHaveBeenCalledTimes(1);
    expect(saveAfterLoadMock).toHaveBeenCalledWith({
      settings: editedSettings,
      input: editedInput,
    });
    unmountLoadingResolve();

    // 4b. 遅延読込の reject 前は編集・保存抑止、reject 後はエラー表示してブロック解除・再編集可能になること
    const lateRejectDeferred = createDeferred<ReaderDefaultSettingsBundle>();
    const saveAfterRejectMock = vi.fn<
      ReaderSettingsRepository["saveDefaultSettingsBundle"]
    >(async (bundle) => bundle);
    const { unmount: unmountLoadingReject } = await renderSettings({
      readerSettingsRepo: createMockReaderSettingsRepo({
        getDefaultSettingsBundle: vi.fn(() => lateRejectDeferred.promise),
        saveDefaultSettingsBundle: saveAfterRejectMock,
      }),
    });
    expect(getReaderDefaultSettingsProps().isLoading).toBe(true);
    expect(getHeaderProps().isBackBlocked).toBe(false);

    act(() => {
      getReaderDefaultSettingsProps().onResetShader();
      getReaderDefaultSettingsProps().onSave();
    });
    expect(saveAfterRejectMock).not.toHaveBeenCalled();

    await act(async () => {
      lateRejectDeferred.reject(new Error("late hydration error"));
      await flushMicrotasks();
    });
    expect(getReaderDefaultSettingsProps().isLoading).toBe(false);
    expect(getReaderDefaultSettingsProps().errorMessage).toBe(
      "リーダー既定設定の読み込みに失敗しました。",
    );
    expect(getHeaderProps().isBackBlocked).toBe(false);

    act(() => {
      getReaderDefaultSettingsProps().onChangeSettings(editedSettings);
    });
    expect(getReaderDefaultSettingsProps().settings).toEqual(editedSettings);
    expect(getReaderDefaultSettingsProps().errorMessage).toBeNull();
    await act(async () => {
      getReaderDefaultSettingsProps().onSave();
      await flushMicrotasks();
    });
    expect(saveAfterRejectMock).toHaveBeenCalledTimes(1);
    unmountLoadingReject();

    // 5. アンマウント後の getDefaultSettingsBundle / saveDefaultSettingsBundle resolve & reject 耐性
    const unmountGetResDeferred = createDeferred<ReaderDefaultSettingsBundle>();
    const { unmount: unmountGetRes } = await renderSettings({
      readerSettingsRepo: createMockReaderSettingsRepo({
        getDefaultSettingsBundle: vi.fn(() => unmountGetResDeferred.promise),
      }),
    });
    unmountGetRes();
    await act(async () => {
      unmountGetResDeferred.resolve({
        settings: customSettings,
        input: customInput,
      });
      await flushMicrotasks();
    });

    const unmountGetRejDeferred = createDeferred<ReaderDefaultSettingsBundle>();
    const { unmount: unmountGetRej } = await renderSettings({
      readerSettingsRepo: createMockReaderSettingsRepo({
        getDefaultSettingsBundle: vi.fn(() => unmountGetRejDeferred.promise),
      }),
    });
    unmountGetRej();
    await act(async () => {
      unmountGetRejDeferred.reject(new Error("unmount get fail"));
      await flushMicrotasks();
    });

    const unmountSaveResDeferred =
      createDeferred<ReaderDefaultSettingsBundle>();
    const { unmount: unmountSaveRes } = await renderSettings({
      readerSettingsRepo: createMockReaderSettingsRepo({
        saveDefaultSettingsBundle: vi.fn(() => unmountSaveResDeferred.promise),
      }),
    });
    act(() => {
      getReaderDefaultSettingsProps().onSave();
    });
    unmountSaveRes();
    await act(async () => {
      unmountSaveResDeferred.resolve({
        settings: editedSettings,
        input: editedInput,
      });
      await flushMicrotasks();
    });

    const unmountSaveRejDeferred =
      createDeferred<ReaderDefaultSettingsBundle>();
    const { unmount: unmountSaveRej } = await renderSettings({
      readerSettingsRepo: createMockReaderSettingsRepo({
        saveDefaultSettingsBundle: vi.fn(() => unmountSaveRejDeferred.promise),
      }),
    });
    act(() => {
      getReaderDefaultSettingsProps().onSave();
    });
    unmountSaveRej();
    await act(async () => {
      unmountSaveRejDeferred.reject(new Error("unmount save fail"));
      await flushMicrotasks();
    });
  });

  it("ストレージ診断・キャッシュクリアモーダルのStorybookストーリーとfallbackFocusRefs・背面inert配線を検証すること (AC-ST-07, AC-ST-17, AC-ST-18)", async () => {
    const { unmount: unmountModalStory } = await renderAndFlush(
      <StorageCacheClearModalOpen />,
    );
    expect(screen.getByTestId("settings-main-content")).toHaveAttribute(
      "inert",
    );
    const diagProps = getStorageDiagnosticsProps();
    const modalProps = getStorageCacheClearModalProps();
    expect(diagProps.snapshot.counts.cachedCoverCount).toBe(40);
    expect(diagProps.snapshot.counts.zipIndexCacheCount).toBe(12);
    expect(diagProps.refreshButtonRef).toBeDefined();
    expect(diagProps.clearCacheButtonRef).toBeDefined();
    expect(modalProps.isOpen).toBe(true);
    expect(modalProps.cachedCoverCount).toBe(40);
    expect(modalProps.zipIndexCacheCount).toBe(12);
    expect(modalProps.fallbackFocusRefs).toEqual([
      diagProps.clearCacheButtonRef,
      diagProps.refreshButtonRef,
    ]);
    unmountModalStory();

    const { unmount: unmountErrStory } = await renderAndFlush(
      <StorageDatabaseError />,
    );
    expect(screen.getByTestId("settings-main-content")).not.toHaveAttribute(
      "inert",
    );
    expect(getStorageDiagnosticsProps().snapshot).toMatchObject({
      phase: "error",
      healthKind: "migration-error",
      errorCode: "VersionError",
    });
    expect(getStorageCacheClearModalProps().isOpen).toBe(false);
    unmountErrStory();
  });

  it("ストレージ診断の6契機（マウント・URL追加・ピッカー選択/現在階層確定・ルート解除・Drive同期完了・状態更新ボタン）でrefreshStorageDiagnosticsが実行されること (AC-ST-17)", async () => {
    const connectedSession: GoogleAuthSession = {
      email: "reader@example.com",
      accessToken: "ya29.ok",
      expiresAt: Date.now() + 3_600_000,
      hasAppDataScope: true,
    };
    const authBridge = createMockGoogleAuthBridge({
      getCachedSession: vi.fn(() => connectedSession),
      getSession: vi.fn(async () => connectedSession),
    });
    const activeRoots: DriveSyncRootRecord[] = [];
    const syncRootsRepo = createMockSyncRootsRepo({
      listActive: vi.fn(async () => [...activeRoots]),
      upsertRoot: vi.fn(async (input) => {
        const created = createSampleRoot({
          folderId: input.folderId,
          folderName: input.folderName,
        });
        activeRoots.push(created);
        return created;
      }),
      removeRoot: vi.fn(async (folderId) => {
        const index = activeRoots.findIndex((r) => r.folderId === folderId);
        if (index >= 0) {
          activeRoots.splice(index, 1);
        }
      }),
    });
    const folderClient = createMockDriveFolderClient({
      resolveFolderById: vi.fn(async (id) => ({ id, name: `Folder-${id}` })),
      listChildFolders: vi.fn(async () => ({
        folders: [{ id: "folder-sub", name: "SubFolder" }],
        nextPageToken: null,
      })),
    });
    const refreshSpy = refreshStorageDiagnosticsSpy;

    const { unmount } = await renderSettings({
      authBridge,
      syncRootsRepo,
      folderClient,
    });

    // 1. マウント時
    expect(refreshSpy).toHaveBeenCalledTimes(1);
    refreshSpy.mockClear();

    // 2a. URL/ID 入力によるルート登録成功時
    act(() => {
      getSyncRootsProps().onChangeFolderInput("folder-input-1");
    });
    await act(async () => {
      await getSyncRootsProps().onAddFolderByInput();
      await flushMicrotasks();
    });
    expect(refreshSpy).toHaveBeenCalledTimes(1);
    refreshSpy.mockClear();

    // 2b. ピッカーのサブフォルダ直接選択によるルート登録成功時
    await act(async () => {
      getSyncRootsProps().onOpenFolderPicker();
      await flushMicrotasks();
    });
    await act(async () => {
      getPickerProps().onSelectFolder({ id: "folder-sub", name: "SubFolder" });
      await flushMicrotasks();
    });
    expect(refreshSpy).toHaveBeenCalledTimes(1);
    refreshSpy.mockClear();

    // 2c. ピッカーの現在階層確定によるルート登録成功時
    await act(async () => {
      getSyncRootsProps().onOpenFolderPicker();
      await flushMicrotasks();
    });
    await act(async () => {
      getPickerProps().onOpenFolder({ id: "folder-cur", name: "CurrentDir" });
      await flushMicrotasks();
    });
    await act(async () => {
      getPickerProps().onConfirmCurrentFolder();
      await flushMicrotasks();
    });
    expect(refreshSpy).toHaveBeenCalledTimes(1);
    refreshSpy.mockClear();

    // 3. ルート解除成功時
    await act(async () => {
      await getSyncRootsProps().onRemoveRoot("folder-input-1");
      await flushMicrotasks();
    });
    expect(refreshSpy).toHaveBeenCalledTimes(1);
    refreshSpy.mockClear();

    // 4. Drive 同期完了時（completedSyncCount 増分のみ発火し、非増分では発火しない）
    act(() => {
      useDriveSyncStateStore.setState({ phase: "syncing" });
    });
    expect(refreshSpy).not.toHaveBeenCalled();

    await act(async () => {
      useDriveSyncStateStore.setState((prev) => ({
        ...prev,
        phase: "completed",
        completedSyncCount: prev.completedSyncCount + 1,
      }));
      await flushMicrotasks();
    });
    expect(refreshSpy).toHaveBeenCalledTimes(1);
    refreshSpy.mockClear();

    // 5. useStorageHealthStore の更新が StorageDiagnosticsSection / StorageCacheClearModal へ反映されること
    act(() => {
      useStorageHealthStore.getState().applyDiagnosticsSnapshot({
        dbVersion: 5,
        persistence: "granted",
        usageBytes: 65_536,
        quotaBytes: 1_048_576,
        counts: {
          activeRootCount: 1,
          activeSeriesCount: 4,
          activeVolumeCount: 12,
          cachedCoverCount: 9,
          zipIndexCacheCount: 5,
        },
        checkedAt: 1_730_000_000_000,
      });
    });
    expect(getStorageDiagnosticsProps().snapshot.counts).toMatchObject({
      cachedCoverCount: 9,
      zipIndexCacheCount: 5,
    });
    expect(getStorageCacheClearModalProps()).toMatchObject({
      cachedCoverCount: 9,
      zipIndexCacheCount: 5,
    });

    // 6. 同期中(isSyncing)および他処理ブロック中(isBackBlocked)は onRefresh / onOpenClearCacheModal を抑止すること
    act(() => {
      useDriveSyncStateStore.setState({ phase: "syncing" });
    });
    act(() => {
      getStorageDiagnosticsProps().onRefresh();
      getStorageDiagnosticsProps().onOpenClearCacheModal();
    });
    expect(refreshSpy).not.toHaveBeenCalled();
    expect(getStorageCacheClearModalProps().isOpen).toBe(false);
    act(() => {
      useDriveSyncStateStore.setState({ phase: "idle" });
    });

    // 7. 「状態を更新」ボタン押下時（二重押下ガード＋重複更新シーケンス保護＋読込中アンマウント耐性含む）
    const manualRefreshDeferred =
      createDeferred<
        Awaited<
          ReturnType<typeof storagePersistenceModule.refreshStorageDiagnostics>
        >
      >();
    const overlappingSyncRefreshDeferred =
      createDeferred<
        Awaited<
          ReturnType<typeof storagePersistenceModule.refreshStorageDiagnostics>
        >
      >();
    refreshSpy
      .mockImplementationOnce(() => manualRefreshDeferred.promise)
      .mockImplementationOnce(() => overlappingSyncRefreshDeferred.promise);
    act(() => {
      getStorageDiagnosticsProps().onRefresh();
    });
    expect(getStorageDiagnosticsProps().isLoading).toBe(true);
    // 読込中の二重押下・モーダルオープンは無視される
    act(() => {
      getStorageDiagnosticsProps().onRefresh();
      getStorageDiagnosticsProps().onOpenClearCacheModal();
    });
    expect(refreshSpy).toHaveBeenCalledTimes(1);
    expect(getStorageCacheClearModalProps().isOpen).toBe(false);

    // 先行更新の実行中に同期完了による後続更新が重なった場合、先行完了では isLoading が解除されず後続完了で解除される
    act(() => {
      useDriveSyncStateStore.setState((prev) => ({
        ...prev,
        completedSyncCount: prev.completedSyncCount + 1,
      }));
    });
    expect(refreshSpy).toHaveBeenCalledTimes(2);
    await act(async () => {
      manualRefreshDeferred.resolve(useStorageHealthStore.getState());
      await flushMicrotasks();
    });
    expect(getStorageDiagnosticsProps().isLoading).toBe(true);
    await act(async () => {
      overlappingSyncRefreshDeferred.resolve(useStorageHealthStore.getState());
      await flushMicrotasks();
    });
    expect(getStorageDiagnosticsProps().isLoading).toBe(false);

    // 他クリティカル処理中（OAuth ログアウト実行中 = isBackBlocked=true, isClearing=false）も抑止される
    refreshSpy.mockClear();
    const signOutDeferred = createDeferred<void>();
    vi.mocked(authBridge.signOut).mockImplementationOnce(
      () => signOutDeferred.promise,
    );
    act(() => {
      void getAccountProps().onSignOut();
    });
    expect(getStorageDiagnosticsProps().isBackBlocked).toBe(true);
    act(() => {
      getStorageDiagnosticsProps().onRefresh();
      getStorageDiagnosticsProps().onOpenClearCacheModal();
    });
    expect(refreshSpy).not.toHaveBeenCalled();
    expect(getStorageCacheClearModalProps().isOpen).toBe(false);
    await act(async () => {
      signOutDeferred.resolve(undefined);
      await flushMicrotasks();
    });
    expect(getStorageDiagnosticsProps().isBackBlocked).toBe(false);

    // 読込中アンマウントでも安全
    const unmountRefreshDeferred =
      createDeferred<
        Awaited<
          ReturnType<typeof storagePersistenceModule.refreshStorageDiagnostics>
        >
      >();
    refreshSpy.mockImplementationOnce(() => unmountRefreshDeferred.promise);
    act(() => {
      getStorageDiagnosticsProps().onRefresh();
    });
    unmount();
    await act(async () => {
      unmountRefreshDeferred.resolve(null);
      await flushMicrotasks();
    });
  });

  it("removeRoot成功時にstorage-maintenance停止維持のままcoverBlob解放→syncQueue→診断再計測を実行し、解放失敗時もルート解除を維持、アンマウント時も無条件resumeすること (AC-ST-04, AC-ST-17)", async () => {
    const events: string[] = [];
    const rootA = createSampleRoot({ folderId: "folder-remove-a" });
    const activeRoots: DriveSyncRootRecord[] = [rootA];

    const syncRootsRepo = createMockSyncRootsRepo({
      listActive: vi.fn(async () => [...activeRoots]),
      removeRoot: vi.fn(async (folderId) => {
        events.push(`removeRoot:${folderId}`);
        activeRoots.length = 0;
      }),
    });
    const volumesRepo = createMockVolumesRepo({
      clearCoverBlobsByRootFolderId: vi.fn(async (folderId) => {
        events.push(`clearCoverBlobs:${folderId}`);
        return 5;
      }),
    });
    const coverScheduler = createMockCoverExtractionScheduler({
      pause: vi.fn((reason) => {
        events.push(`pause:${reason}`);
      }),
      resume: vi.fn((reason) => {
        events.push(`resume:${reason}`);
      }),
      syncQueue: vi.fn(async () => {
        events.push("cover:syncQueue");
      }),
    });
    const enrichmentScheduler = createMockMetadataEnrichmentScheduler({
      syncQueue: vi.fn(async () => {
        events.push("meta:syncQueue");
      }),
    });
    refreshStorageDiagnosticsSpy.mockImplementation(async (options) => {
      events.push("refreshStorageDiagnostics");
      if (options?.isStillActive && !options.isStillActive()) {
        return null;
      }
      return getStorageHealthSnapshot();
    });

    const logger1 = createDiagnosticLogger(20);
    const { unmount: u1 } = await renderSettings(
      {
        syncRootsRepo,
        volumesRepo,
        coverExtractionScheduler: coverScheduler,
        metadataEnrichmentScheduler: enrichmentScheduler,
      },
      { logger: logger1 },
    );
    events.length = 0;

    await act(async () => {
      await getSyncRootsProps().onRemoveRoot("folder-remove-a");
      await flushMicrotasks();
    });

    expect(events).toEqual([
      "removeRoot:folder-remove-a",
      "pause:storage-maintenance",
      "clearCoverBlobs:folder-remove-a",
      "cover:syncQueue",
      "meta:syncQueue",
      "refreshStorageDiagnostics",
      "resume:storage-maintenance",
    ]);
    expect(getSyncRootsProps().roots).toEqual([]);
    u1();

    // 2. clearCoverBlobsByRootFolderId 失敗時は storage warn を記録しつつルート解除自体と resume を維持する
    const rootB = createSampleRoot({ folderId: "folder-remove-b" });
    const activeRootsB: DriveSyncRootRecord[] = [rootB];
    const logger2 = createDiagnosticLogger(20);
    const resumeSpy2 = vi.fn();
    const { unmount: u2 } = await renderSettings(
      {
        syncRootsRepo: createMockSyncRootsRepo({
          listActive: vi.fn(async () => [...activeRootsB]),
          removeRoot: vi.fn(async () => {
            activeRootsB.length = 0;
          }),
        }),
        volumesRepo: createMockVolumesRepo({
          clearCoverBlobsByRootFolderId: vi.fn(async () => {
            const err = new Error("secret folder blob fail");
            err.name = "QuotaExceededError";
            throw err;
          }),
        }),
        coverExtractionScheduler: createMockCoverExtractionScheduler({
          resume: resumeSpy2,
        }),
      },
      { logger: logger2 },
    );

    await act(async () => {
      await getSyncRootsProps().onRemoveRoot("folder-remove-b");
      await flushMicrotasks();
    });
    expect(getSyncRootsProps().roots).toEqual([]);
    expect(getSyncRootsProps().errorMessage).toBeNull();
    expect(resumeSpy2).toHaveBeenCalledWith("storage-maintenance");
    expect(logger2.getEntries()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          level: "warn",
          scope: "storage",
          detail: "QuotaExceededError",
        }),
      ]),
    );
    expect(logger2.formatReport()).not.toContain("secret folder blob fail");
    u2();

    // 3. clearCoverBlobsByRootFolderId 待機中にアンマウントされても finally で無条件 resume("storage-maintenance") が呼ばれること
    const clearDeferred = createDeferred<number>();
    const resumeSpy3 = vi.fn();
    const { unmount: u3 } = await renderSettings({
      syncRootsRepo: createMockSyncRootsRepo({
        listActive: vi.fn(async () => [createSampleRoot({ folderId: "f-u" })]),
        removeRoot: vi.fn(async () => undefined),
      }),
      volumesRepo: createMockVolumesRepo({
        clearCoverBlobsByRootFolderId: vi.fn(() => clearDeferred.promise),
      }),
      coverExtractionScheduler: createMockCoverExtractionScheduler({
        resume: resumeSpy3,
      }),
    });

    act(() => {
      void getSyncRootsProps().onRemoveRoot("f-u");
    });
    await act(async () => {
      await flushMicrotasks();
    });
    u3();
    await act(async () => {
      clearDeferred.resolve(0);
      await flushMicrotasks();
    });
    expect(resumeSpy3).toHaveBeenCalledWith("storage-maintenance");
  });

  it("手動キャッシュクリアの確認モーダル開閉・優先度1/2戻る制御・pause/clear/syncQueue/refresh/無条件resume順序・失敗通知・アンマウント耐性を検証すること (AC-ST-06, AC-ST-18)", async () => {
    const events: string[] = [];
    const clearCoversDeferred = createDeferred<number>();
    const volumesRepo = createMockVolumesRepo({
      clearAllCoverBlobs: vi.fn(() => {
        events.push("clearAllCoverBlobs");
        return clearCoversDeferred.promise;
      }),
    });
    const zipIndexCacheRepo = createMockZipIndexCacheRepo({
      clearAll: vi.fn(async () => {
        events.push("zipIndexCache.clearAll");
        return 7;
      }),
    });
    const coverScheduler = createMockCoverExtractionScheduler({
      pause: vi.fn((reason) => {
        events.push(`pause:${reason}`);
      }),
      resume: vi.fn((reason) => {
        events.push(`resume:${reason}`);
      }),
      syncQueue: vi.fn(async () => {
        events.push("cover:syncQueue");
      }),
    });
    refreshStorageDiagnosticsSpy.mockImplementation(async (options) => {
      events.push("refreshStorageDiagnostics");
      if (options?.isStillActive && !options.isStillActive()) {
        return null;
      }
      return getStorageHealthSnapshot();
    });

    let latestBackBlocked = false;
    const modalBackHandlers: Array<(() => void) | null> = [];
    const logger1 = createDiagnosticLogger(30);
    const { unmount: u1 } = await renderSettings(
      {
        volumesRepo,
        zipIndexCacheRepo,
        coverExtractionScheduler: coverScheduler,
        routerProbe: (blocked) => {
          latestBackBlocked = blocked;
        },
      },
      {
        logger: logger1,
        onRegisterModalBack: (fn) => {
          modalBackHandlers.push(fn);
        },
      },
    );

    // 1. モーダルを開く -> 背面 inert + 優先度 2 ハンドラ登録 -> Escape / onRegisterModalBack で閉鎖可能
    act(() => {
      getStorageDiagnosticsProps().onOpenClearCacheModal();
    });
    expect(getStorageCacheClearModalProps().isOpen).toBe(true);
    expect(screen.getByTestId("settings-main-content")).toHaveAttribute(
      "inert",
    );
    expect(modalBackHandlers.at(-1)).toBeTypeOf("function");

    act(() => {
      modalBackHandlers.at(-1)?.();
    });
    expect(getStorageCacheClearModalProps().isOpen).toBe(false);

    // 再度開き Escape キーで閉じる
    act(() => {
      getStorageDiagnosticsProps().onOpenClearCacheModal();
    });
    expect(getStorageCacheClearModalProps().isOpen).toBe(true);
    fireEvent.keyDown(window, { key: "Enter" });
    expect(getStorageCacheClearModalProps().isOpen).toBe(true);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(getStorageCacheClearModalProps().isOpen).toBe(false);

    // 2. 再度開き確定 -> 実行中は isBackBlocked=true・isClearingStorageCache=true・閉鎖/再入/ルート操作抑止
    events.length = 0;
    act(() => {
      getStorageDiagnosticsProps().onOpenClearCacheModal();
    });
    await act(async () => {
      getStorageCacheClearModalProps().onConfirm();
      await flushMicrotasks();
    });
    expect(getStorageDiagnosticsProps().isClearing).toBe(true);
    expect(getStorageCacheClearModalProps().isClearing).toBe(true);
    expect(getSyncRootsProps().isClearingStorageCache).toBe(true);
    expect(getHeaderProps().isBackBlocked).toBe(true);
    expect(latestBackBlocked).toBe(true);

    // 実行中のモーダル閉鎖・Escape・二重確定・再計測・ルート操作はすべて抑止される
    act(() => {
      getStorageCacheClearModalProps().onClose();
      getStorageCacheClearModalProps().onConfirm();
      getStorageDiagnosticsProps().onRefresh();
      getStorageDiagnosticsProps().onOpenClearCacheModal();
      void getSyncRootsProps().onAddFolderByInput();
      void getSyncRootsProps().onToggleRootEnabled("f", false);
      void getSyncRootsProps().onToggleRootMetadataFetch("f", false);
      void getSyncRootsProps().onToggleRootSecret?.("f", true);
      getSyncRootsProps().onToggleWingEditor?.("f");
      void getSyncRootsProps().onSaveWingSettings?.("f", {
        displayName: "x",
        iconPreset: "manga",
        themePreset: "amber",
      });
      void getSyncRootsProps().onRemoveRoot("f");
      getSyncRootsProps().onOpenFolderPicker();
    });
    fireEvent.keyDown(window, { key: "Escape" });
    expect(getStorageCacheClearModalProps().isOpen).toBe(true);
    expect(volumesRepo.clearAllCoverBlobs).toHaveBeenCalledTimes(1);

    // 確定完了 -> 順序検証・モーダル閉鎖・フィードバック表示・診断ログ反映
    await act(async () => {
      clearCoversDeferred.resolve(12);
      await flushMicrotasks();
      await flushMicrotasks();
    });

    expect(events).toEqual([
      "pause:storage-maintenance",
      "clearAllCoverBlobs",
      "zipIndexCache.clearAll",
      "cover:syncQueue",
      "refreshStorageDiagnostics",
      "resume:storage-maintenance",
    ]);
    expect(getStorageCacheClearModalProps().isOpen).toBe(false);
    expect(getStorageDiagnosticsProps().isClearing).toBe(false);
    expect(getHeaderProps().isBackBlocked).toBe(false);
    expect(getStorageDiagnosticsProps().feedbackMessage).toBe(
      "キャッシュをクリアしました（表紙 12 冊 / ZIP 目次 7 件）。",
    );
    expect(getDiagnosticsProps().entries).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          level: "info",
          scope: "storage",
          message: "Storage cache cleared (covers=12, zipCache=7)",
        }),
      ]),
    );
    u1();

    // 3. クリア失敗時は role=alert エラー通知・モーダル閉鎖・storage warn 記録・無条件 resume
    const logger2 = createDiagnosticLogger(30);
    const resumeFailSpy = vi.fn();
    const { unmount: u2 } = await renderSettings(
      {
        volumesRepo: createMockVolumesRepo({
          clearAllCoverBlobs: vi.fn(async () => {
            const err = new Error("clear boom");
            err.name = "InvalidStateError";
            throw err;
          }),
        }),
        coverExtractionScheduler: createMockCoverExtractionScheduler({
          resume: resumeFailSpy,
        }),
      },
      { logger: logger2 },
    );

    act(() => {
      getStorageDiagnosticsProps().onOpenClearCacheModal();
    });
    await act(async () => {
      getStorageCacheClearModalProps().onConfirm();
      await flushMicrotasks();
    });
    expect(getStorageCacheClearModalProps().isOpen).toBe(false);
    expect(getStorageDiagnosticsProps().isClearing).toBe(false);
    expect(getStorageDiagnosticsProps().errorMessage).toContain(
      "キャッシュのクリアに失敗しました",
    );
    expect(resumeFailSpy).toHaveBeenCalledWith("storage-maintenance");
    expect(logger2.getEntries()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          level: "warn",
          scope: "storage",
          detail: "InvalidStateError",
        }),
      ]),
    );
    u2();

    // 4. クリア実行中のアンマウント（成功・失敗とも）で無条件 resume("storage-maintenance") が呼ばれること
    const unmountClearSuccess = createDeferred<number>();
    const resumeUnmountSuccessSpy = vi.fn();
    const { unmount: u3 } = await renderSettings({
      volumesRepo: createMockVolumesRepo({
        clearAllCoverBlobs: vi.fn(() => unmountClearSuccess.promise),
      }),
      coverExtractionScheduler: createMockCoverExtractionScheduler({
        resume: resumeUnmountSuccessSpy,
      }),
    });
    act(() => {
      getStorageDiagnosticsProps().onOpenClearCacheModal();
    });
    act(() => {
      getStorageCacheClearModalProps().onConfirm();
    });
    u3();
    await act(async () => {
      unmountClearSuccess.resolve(3);
      await flushMicrotasks();
      await flushMicrotasks();
    });
    expect(resumeUnmountSuccessSpy).toHaveBeenCalledWith("storage-maintenance");

    const unmountClearFail = createDeferred<number>();
    const resumeUnmountFailSpy = vi.fn();
    const syncQueueUnmountFailSpy = vi.fn(async () => undefined);
    const loggerUnmountFail = createDiagnosticLogger(20);
    const { unmount: u4 } = await renderSettings(
      {
        volumesRepo: createMockVolumesRepo({
          clearAllCoverBlobs: vi.fn(() => unmountClearFail.promise),
        }),
        coverExtractionScheduler: createMockCoverExtractionScheduler({
          syncQueue: syncQueueUnmountFailSpy,
          resume: resumeUnmountFailSpy,
        }),
      },
      { logger: loggerUnmountFail },
    );
    act(() => {
      getStorageDiagnosticsProps().onOpenClearCacheModal();
    });
    act(() => {
      getStorageCacheClearModalProps().onConfirm();
    });
    u4();
    await act(async () => {
      const lateErr = new Error("late clear failure");
      lateErr.name = "AbortError";
      unmountClearFail.reject(lateErr);
      await flushMicrotasks();
      await flushMicrotasks();
    });
    expect(syncQueueUnmountFailSpy).toHaveBeenCalledTimes(1);
    expect(resumeUnmountFailSpy).toHaveBeenCalledWith("storage-maintenance");
    expect(loggerUnmountFail.getEntries()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          level: "warn",
          scope: "storage",
          message: "ストレージキャッシュのクリアに失敗しました",
          detail: "AbortError",
        }),
      ]),
    );
  });

  it("手動キャッシュクリアの部分失敗（表紙解放成功・ZIP目次解放失敗）時もstorage-maintenance停止維持のままwarn記録→syncQueue→診断再計測→無条件resumeを実行し、syncQueue例外時も回復すること (AC-ST-18)", async () => {
    const partialEvents: string[] = [];
    const loggerPartial = createDiagnosticLogger(30);
    refreshStorageDiagnosticsSpy.mockImplementation(async (options) => {
      partialEvents.push("refreshStorageDiagnostics");
      if (options?.isStillActive && !options.isStillActive()) {
        return null;
      }
      return getStorageHealthSnapshot();
    });

    const { unmount: uPartial } = await renderSettings(
      {
        volumesRepo: createMockVolumesRepo({
          clearAllCoverBlobs: vi.fn(async () => {
            partialEvents.push("clearAllCoverBlobs");
            return 9;
          }),
        }),
        zipIndexCacheRepo: createMockZipIndexCacheRepo({
          clearAll: vi.fn(async () => {
            partialEvents.push("zipIndexCache.clearAll:fail");
            const err = new Error("zip clear failed");
            err.name = "QuotaExceededError";
            throw err;
          }),
        }),
        coverExtractionScheduler: createMockCoverExtractionScheduler({
          pause: vi.fn((reason) => {
            partialEvents.push(`pause:${reason}`);
          }),
          syncQueue: vi.fn(async () => {
            partialEvents.push("cover:syncQueue");
          }),
          resume: vi.fn((reason) => {
            partialEvents.push(`resume:${reason}`);
          }),
        }),
      },
      { logger: loggerPartial },
    );
    partialEvents.length = 0;

    act(() => {
      getStorageDiagnosticsProps().onOpenClearCacheModal();
    });
    await act(async () => {
      getStorageCacheClearModalProps().onConfirm();
      await flushMicrotasks();
      await flushMicrotasks();
    });

    expect(partialEvents).toEqual([
      "pause:storage-maintenance",
      "clearAllCoverBlobs",
      "zipIndexCache.clearAll:fail",
      "cover:syncQueue",
      "refreshStorageDiagnostics",
      "resume:storage-maintenance",
    ]);
    expect(getStorageCacheClearModalProps().isOpen).toBe(false);
    expect(getStorageDiagnosticsProps().isClearing).toBe(false);
    expect(getStorageDiagnosticsProps().errorMessage).toContain(
      "キャッシュのクリアに失敗しました",
    );
    expect(loggerPartial.getEntries()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          level: "warn",
          scope: "storage",
          message: "ストレージキャッシュのクリアに失敗しました",
          detail: "QuotaExceededError",
        }),
      ]),
    );
    uPartial();

    // syncQueue が万一例外を送出しても refreshStorageDiagnostics と無条件 resume が実行されること
    const syncFailEvents: string[] = [];
    const loggerSyncFail = createDiagnosticLogger(30);
    refreshStorageDiagnosticsSpy.mockImplementation(async (options) => {
      syncFailEvents.push("refreshStorageDiagnostics");
      if (options?.isStillActive && !options.isStillActive()) {
        return null;
      }
      return getStorageHealthSnapshot();
    });

    const { unmount: uSyncFail } = await renderSettings(
      {
        volumesRepo: createMockVolumesRepo({
          clearAllCoverBlobs: vi.fn(async () => 4),
        }),
        zipIndexCacheRepo: createMockZipIndexCacheRepo({
          clearAll: vi.fn(async () => {
            const err = new Error("zip fail");
            err.name = "UnknownError";
            throw err;
          }),
        }),
        coverExtractionScheduler: createMockCoverExtractionScheduler({
          pause: vi.fn((reason) => {
            syncFailEvents.push(`pause:${reason}`);
          }),
          syncQueue: vi.fn(async () => {
            syncFailEvents.push("cover:syncQueue:fail");
            const err = new Error("sync queue fail");
            err.name = "InvalidStateError";
            throw err;
          }),
          resume: vi.fn((reason) => {
            syncFailEvents.push(`resume:${reason}`);
          }),
        }),
      },
      { logger: loggerSyncFail },
    );
    syncFailEvents.length = 0;

    act(() => {
      getStorageDiagnosticsProps().onOpenClearCacheModal();
    });
    await act(async () => {
      getStorageCacheClearModalProps().onConfirm();
      await flushMicrotasks();
      await flushMicrotasks();
    });

    expect(syncFailEvents).toEqual([
      "pause:storage-maintenance",
      "cover:syncQueue:fail",
      "refreshStorageDiagnostics",
      "resume:storage-maintenance",
    ]);
    expect(loggerSyncFail.getEntries()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          level: "warn",
          scope: "storage",
          detail: "InvalidStateError",
        }),
      ]),
    );
    uSyncFail();
  });

  it("CloudBackupSectionをStorageDiagnosticsSection直下・DiagnosticsSection直上へ配置しStorybook初期スナップショットを正しく配線すること (AC-ST-19, AC-ST-20, AC-ST-21)", async () => {
    const { unmount: u1 } = await renderAndFlush(<Unlinked />);
    expect(storageDiagnosticsSpy.mock.invocationCallOrder.at(-1)!).toBeLessThan(
      cloudBackupSpy.mock.invocationCallOrder.at(-1)!,
    );
    expect(cloudBackupSpy.mock.invocationCallOrder.at(-1)!).toBeLessThan(
      diagnosticsSpy.mock.invocationCallOrder.at(-1)!,
    );
    expect(getCloudBackupProps()).toMatchObject({
      authStatus: "unlinked",
      hasAppDataScope: false,
      autoBackupEnabled: true,
      includeSecretWings: true,
      isLoadingSettings: false,
      isSavingSettings: false,
      isAuthorizingAppDataScope: false,
      isRunningManualBackup: false,
      lastSuccess: null,
      feedbackMessage: null,
      errorMessage: null,
    });
    u1();

    const { unmount: u2 } = await renderAndFlush(<ConnectedWithRoots />);
    expect(getCloudBackupProps()).toMatchObject({
      authStatus: "connected",
      hasAppDataScope: true,
      healthKind: "healthy",
      activeRootCount: 2,
      activeSeriesCount: 12,
      secretRootCount: 0,
      syncPhase: "completed",
      backupPhase: "completed",
      lastSuccess: {
        at: Date.UTC(2026, 10, 25, 12, 30, 0),
        kind: "manual",
        byteSize: 49_152,
        counts: {
          roots: 2,
          series: 12,
          volumes: 48,
          progress: 36,
          collections: 4,
          seriesCollections: 15,
          bookmarks: 7,
        },
      },
      autoBackupEnabled: true,
      includeSecretWings: true,
      feedbackMessage: "手動バックアップを Google Drive に保存しました。",
      errorMessage: null,
    });
    u2();

    const { unmount: u3 } = await renderAndFlush(<WithSecretWingVisible />);
    expect(getCloudBackupProps().secretRootCount).toBe(1);
    u3();
  });

  it("cloudBackupSettingsRepo水和・リロード時lastSuccess復元・store優先・水和失敗warn・読込中非ブロックを検証すること (AC-ST-20)", async () => {
    const settingsDeferred = createDeferred<CloudBackupSettings>();
    const { unmount: u1 } = await renderSettings({
      cloudBackupSettingsRepo: createMockCloudBackupSettingsRepo({
        getSettings: vi.fn(() => settingsDeferred.promise),
      }),
    });

    // 読込中はトグル操作を抑止しつつ戻る操作はブロックしない
    expect(getCloudBackupProps().isLoadingSettings).toBe(true);
    expect(getHeaderProps().isBackBlocked).toBe(false);

    const hydratedCounts = {
      roots: 2,
      series: 5,
      volumes: 14,
      progress: 9,
      collections: 1,
      seriesCollections: 3,
      bookmarks: 2,
    };
    await act(async () => {
      settingsDeferred.resolve({
        autoBackupEnabled: false,
        includeSecretWings: false,
        coverBackupEnabled: true,
        lastSuccessAt: Date.UTC(2026, 10, 20, 9, 0, 0),
        lastSuccessKind: "auto",
        lastSuccessByteSize: 8_192,
        lastSuccessContentHash: "a".repeat(64),
        lastSuccessCounts: hydratedCounts,
        lastCoverBackupAt: null,
        lastCoverBackupCount: null,
        lastCoverBackupBytes: null,
      });
      await flushMicrotasks();
    });

    expect(getCloudBackupProps()).toMatchObject({
      isLoadingSettings: false,
      autoBackupEnabled: false,
      includeSecretWings: false,
      lastSuccess: {
        at: Date.UTC(2026, 10, 20, 9, 0, 0),
        kind: "auto",
        byteSize: 8_192,
        counts: hydratedCounts,
      },
    });

    // ストア側に最新成功がある場合は水和値よりストア値を優先する
    act(() => {
      useCloudBackupStateStore.setState({
        phase: "completed",
        lastSuccessAt: Date.UTC(2026, 10, 25, 12, 30, 0),
        lastSuccessKind: "manual",
        lastSuccessByteSize: 16_384,
        lastSuccessCounts: {
          ...hydratedCounts,
          volumes: 20,
        },
      });
    });
    expect(getCloudBackupProps().lastSuccess).toMatchObject({
      at: Date.UTC(2026, 10, 25, 12, 30, 0),
      kind: "manual",
      byteSize: 16_384,
      counts: { volumes: 20 },
    });
    u1();

    // 水和失敗時は warn を記録しエラー表示・isLoadingSettings=false へ復帰する
    const loggerFail = createDiagnosticLogger(20);
    const { unmount: u2 } = await renderSettings(
      {
        cloudBackupSettingsRepo: createMockCloudBackupSettingsRepo({
          getSettings: vi.fn(async () => {
            throw new Error("backup settings read fail");
          }),
        }),
      },
      { logger: loggerFail },
    );
    expect(getCloudBackupProps().isLoadingSettings).toBe(false);
    expect(getCloudBackupProps().errorMessage).toBe(
      "バックアップ設定の読み込みに失敗しました。",
    );
    expect(loggerFail.getEntries()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          level: "warn",
          scope: "settings",
        }),
      ]),
    );
    u2();
  });

  it("drive.appdata増分認可の成功・キャンセル・失敗・排他ガードとhasAppDataScope同期を検証すること (AC-ST-19)", async () => {
    const authDeferred = createDeferred<GoogleAuthSession>();
    const authBridge = createMockGoogleAuthBridge({
      getCachedSession: vi.fn(() => ({
        email: "reader@example.com",
        accessToken: "ya29.readonly",
        expiresAt: Date.now() + 3_600_000,
        hasAppDataScope: false,
      })),
      authorizeAppDataScope: vi.fn(() => authDeferred.promise),
    });
    const logger = createDiagnosticLogger(30);
    let latestBackBlocked = false;

    const { unmount: u1 } = await renderSettings(
      {
        authBridge,
        routerProbe: (blocked) => {
          latestBackBlocked = blocked;
        },
      },
      { logger },
    );
    expect(getCloudBackupProps()).toMatchObject({
      authStatus: "connected",
      hasAppDataScope: false,
    });

    // 1. 増分認可実行中は isBackBlocked=true・ログアウト/ルート操作抑止・再入抑止
    act(() => {
      getCloudBackupProps().onAuthorizeAppDataScope();
    });
    expect(getCloudBackupProps().isAuthorizingAppDataScope).toBe(true);
    expect(getHeaderProps().isBackBlocked).toBe(true);
    expect(latestBackBlocked).toBe(true);
    expect(getAccountProps().isAuthorizingAppDataScope).toBe(true);
    expect(getAccountProps().isBackBlocked).toBe(true);
    expect(getSyncRootsProps().isAuthorizingAppDataScope).toBe(true);

    // 再入・ログアウト・subscribeSession 上書きをブロック
    act(() => {
      getCloudBackupProps().onAuthorizeAppDataScope();
      void getAccountProps().onSignOut();
      authBridge.emitSession(null);
    });
    expect(authBridge.authorizeAppDataScope).toHaveBeenCalledTimes(1);
    expect(authBridge.signOut).not.toHaveBeenCalled();

    // 成功で hasAppDataScope=true へ遷移しブロック解除
    await act(async () => {
      authDeferred.resolve({
        email: "reader@example.com",
        accessToken: "ya29.with-appdata",
        expiresAt: Date.now() + 3_600_000,
        hasAppDataScope: true,
      });
      await flushMicrotasks();
    });
    expect(getCloudBackupProps()).toMatchObject({
      authStatus: "connected",
      hasAppDataScope: true,
      isAuthorizingAppDataScope: false,
      feedbackMessage: "バックアップ権限を許可しました。",
      errorMessage: null,
    });
    expect(getHeaderProps().isBackBlocked).toBe(false);

    // 2. subscribeSession 経由で hasAppDataScope=false / null が反映されること
    act(() => {
      authBridge.emitSession({
        email: "reader@example.com",
        accessToken: "ya29.limited",
        expiresAt: Date.now() + 3_600_000,
        hasAppDataScope: false,
      });
    });
    expect(getCloudBackupProps().hasAppDataScope).toBe(false);

    // 3. AUTH_CANCELLED 時は info ログのみで既存 drive.readonly セッションを維持し破壊的エラーを出さない
    vi.mocked(authBridge.authorizeAppDataScope).mockRejectedValueOnce(
      new GoogleAuthError("AUTH_CANCELLED", "cancelled"),
    );
    await act(async () => {
      getCloudBackupProps().onAuthorizeAppDataScope();
      await flushMicrotasks();
    });
    expect(getAccountProps().status).toBe("connected");
    expect(getCloudBackupProps().hasAppDataScope).toBe(false);
    expect(getCloudBackupProps().errorMessage).toBeNull();
    expect(logger.getEntries()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          level: "info",
          scope: "oauth",
        }),
      ]),
    );

    // 3b. 個別スコープ同意で drive.appdata を見送った解決(hasAppDataScope: false)時は成功扱いせず非破壊案内・未許可ログへ分岐
    vi.mocked(authBridge.authorizeAppDataScope).mockResolvedValueOnce({
      email: "reader@example.com",
      accessToken: "ya29.limited-again",
      expiresAt: Date.now() + 3_600_000,
      hasAppDataScope: false,
    });
    logger.clear();
    await act(async () => {
      getCloudBackupProps().onAuthorizeAppDataScope();
      await flushMicrotasks();
    });
    expect(getAccountProps().status).toBe("connected");
    expect(getCloudBackupProps()).toMatchObject({
      hasAppDataScope: false,
      feedbackMessage:
        "バックアップ権限は許可されませんでした。既存の閲覧・同期は継続できます。",
      errorMessage: null,
    });
    expect(logger.getEntries()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          level: "info",
          scope: "oauth",
          message: "Google drive.appdata 権限は許可されませんでした",
        }),
      ]),
    );
    expect(logger.formatReport()).not.toContain(
      "Google drive.appdata 権限を許可しました",
    );

    // 4. 非キャンセルエラー時は warn ログとエラー表示を出しつつキャッシュセッションへ再同期（別セッション更新・null失効）
    vi.mocked(authBridge.getCachedSession).mockReturnValueOnce({
      email: "other@example.com",
      accessToken: "ya29.other",
      expiresAt: Date.now() + 3_600_000,
      hasAppDataScope: true,
    });
    vi.mocked(authBridge.authorizeAppDataScope).mockRejectedValueOnce(
      new GoogleAuthError("AUTH_NETWORK_ERROR", "offline"),
    );
    await act(async () => {
      getCloudBackupProps().onAuthorizeAppDataScope();
      await flushMicrotasks();
    });
    expect(getAccountProps()).toMatchObject({
      status: "connected",
      email: "other@example.com",
    });
    expect(getCloudBackupProps().hasAppDataScope).toBe(true);
    expect(getCloudBackupProps().errorMessage).toContain(
      "Google アカウントとの通信に失敗しました",
    );
    expect(logger.getEntries()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          level: "warn",
          scope: "oauth",
        }),
      ]),
    );

    // 4b. 待機中失効・サインアウト（getCachedSession() === null）時は catch 節で unlinked へ再同期
    vi.mocked(authBridge.getCachedSession).mockReturnValueOnce(null);
    vi.mocked(authBridge.authorizeAppDataScope).mockRejectedValueOnce(
      new GoogleAuthError("AUTH_REQUIRED", "expired"),
    );
    await act(async () => {
      getCloudBackupProps().onAuthorizeAppDataScope();
      await flushMicrotasks();
    });
    expect(getAccountProps()).toMatchObject({
      status: "unlinked",
      email: null,
    });
    expect(getCloudBackupProps().hasAppDataScope).toBe(false);

    // 5. signIn で再連携後に signOut で hasAppDataScope=false へ戻り、未連携時は authorize 抑止
    await act(async () => {
      await getAccountProps().onSignIn();
      await flushMicrotasks();
    });
    expect(getCloudBackupProps().hasAppDataScope).toBe(true);
    await act(async () => {
      await getAccountProps().onSignOut();
      await flushMicrotasks();
    });
    expect(getCloudBackupProps().hasAppDataScope).toBe(false);
    vi.mocked(authBridge.authorizeAppDataScope).mockClear();
    act(() => {
      getCloudBackupProps().onAuthorizeAppDataScope();
    });
    expect(authBridge.authorizeAppDataScope).not.toHaveBeenCalled();

    // 6. signIn 成功で session.hasAppDataScope を反映
    await act(async () => {
      await getAccountProps().onSignIn();
      await flushMicrotasks();
    });
    expect(getCloudBackupProps().hasAppDataScope).toBe(true);
    u1();
  });

  it("自動バックアップ／シークレット館包含トグルの保存・notifyDataChanged・失敗ロールバック・未連携操作可を検証すること (AC-ST-20)", async () => {
    const backupScheduler = createMockCloudBackupScheduler();
    const saveAutoDeferred = createDeferred<CloudBackupSettings>();
    const backupRepo = createMockCloudBackupSettingsRepo({
      setAutoBackupEnabled: vi.fn(() => saveAutoDeferred.promise),
      setIncludeSecretWings: vi.fn(async (enabled) => ({
        autoBackupEnabled: false,
        includeSecretWings: enabled,
        coverBackupEnabled: true,
        lastSuccessAt: null,
        lastSuccessKind: null,
        lastSuccessByteSize: null,
        lastSuccessContentHash: null,
        lastSuccessCounts: null,
        lastCoverBackupAt: null,
        lastCoverBackupCount: null,
        lastCoverBackupBytes: null,
      })),
    });

    const { unmount } = await renderSettings({
      cloudBackupSettingsRepo: backupRepo,
      cloudBackupScheduler: backupScheduler,
    });

    // 未連携時も切替可能。保存中は isBackBlocked=true
    act(() => {
      getCloudBackupProps().onToggleAutoBackup(false);
    });
    expect(getCloudBackupProps().isSavingSettings).toBe(true);
    expect(getHeaderProps().isBackBlocked).toBe(true);

    // 保存中の二重切替・他トグルを抑止
    act(() => {
      getCloudBackupProps().onToggleAutoBackup(true);
      getCloudBackupProps().onToggleIncludeSecretWings(false);
    });
    expect(backupRepo.setAutoBackupEnabled).toHaveBeenCalledTimes(1);
    expect(backupRepo.setIncludeSecretWings).not.toHaveBeenCalled();

    await act(async () => {
      saveAutoDeferred.resolve({
        autoBackupEnabled: false,
        includeSecretWings: true,
        coverBackupEnabled: true,
        lastSuccessAt: null,
        lastSuccessKind: null,
        lastSuccessByteSize: null,
        lastSuccessContentHash: null,
        lastSuccessCounts: null,
        lastCoverBackupAt: null,
        lastCoverBackupCount: null,
        lastCoverBackupBytes: null,
      });
      await flushMicrotasks();
    });
    expect(getCloudBackupProps().autoBackupEnabled).toBe(false);
    expect(getCloudBackupProps().isSavingSettings).toBe(false);
    expect(getHeaderProps().isBackBlocked).toBe(false);
    // autoBackupEnabled=false 時は不要な notifyDataChanged() を呼ばない
    expect(backupScheduler.notifyDataChanged).not.toHaveBeenCalled();

    // シークレット館を含めるトグル成功時は通知する
    await act(async () => {
      getCloudBackupProps().onToggleIncludeSecretWings(false);
      await flushMicrotasks();
    });
    expect(getCloudBackupProps().includeSecretWings).toBe(false);
    expect(backupScheduler.notifyDataChanged).toHaveBeenCalledTimes(1);

    // autoBackupEnabled=true への復帰時は通知する
    vi.mocked(backupRepo.setAutoBackupEnabled).mockResolvedValueOnce({
      autoBackupEnabled: true,
      includeSecretWings: false,
      coverBackupEnabled: true,
      lastSuccessAt: null,
      lastSuccessKind: null,
      lastSuccessByteSize: null,
      lastSuccessContentHash: null,
      lastSuccessCounts: null,
      lastCoverBackupAt: null,
      lastCoverBackupCount: null,
      lastCoverBackupBytes: null,
    });
    await act(async () => {
      getCloudBackupProps().onToggleAutoBackup(true);
      await flushMicrotasks();
    });
    expect(getCloudBackupProps().autoBackupEnabled).toBe(true);
    expect(backupScheduler.notifyDataChanged).toHaveBeenCalledTimes(2);

    // 保存失敗時は直前状態へロールバックしエラー表示
    vi.mocked(backupRepo.setIncludeSecretWings).mockRejectedValueOnce(
      new Error("save secret pref failed"),
    );
    await act(async () => {
      getCloudBackupProps().onToggleIncludeSecretWings(true);
      await flushMicrotasks();
    });
    expect(getCloudBackupProps().includeSecretWings).toBe(false);
    expect(getCloudBackupProps().errorMessage).toBe(
      "バックアップ設定の保存に失敗しました。",
    );
    unmount();
  });

  it("手動バックアップの成功・空DB中立文言・異常DB・エラー・aborted・排他ガードを検証すること (AC-ST-21)", async () => {
    const manualDeferred = createDeferred<{
      readonly status:
        | "uploaded"
        | "skipped-empty-db"
        | "skipped-unhealthy"
        | "aborted"
        | "error";
      readonly metadata?: {
        readonly fileId: string;
        readonly name: string;
        readonly kind: "manual";
        readonly schemaVersion: 1;
        readonly appVersion: string;
        readonly createdAt: number;
        readonly byteSize: number;
        readonly contentHash: string;
        readonly counts: {
          readonly roots: number;
          readonly series: number;
          readonly volumes: number;
          readonly progress: number;
          readonly collections: number;
          readonly seriesCollections: number;
          readonly bookmarks: number;
        };
      };
      readonly errorCode?:
        "EMPTY_DB_SKIPPED" | "STORAGE_UNHEALTHY" | "NETWORK_ERROR";
    }>();
    const backupScheduler = createMockCloudBackupScheduler({
      runManualBackup: vi.fn(() => manualDeferred.promise),
    });
    const authBridge = createMockGoogleAuthBridge({
      getCachedSession: vi.fn(() => ({
        email: "reader@example.com",
        accessToken: "ya29.full",
        expiresAt: Date.now() + 3_600_000,
        hasAppDataScope: true,
      })),
    });
    useStorageHealthStore.setState({
      phase: "ready",
      healthKind: "healthy",
      counts: {
        activeRootCount: 1,
        activeSeriesCount: 2,
        activeVolumeCount: 4,
        cachedCoverCount: 0,
        zipIndexCacheCount: 0,
      },
    });

    const { unmount } = await renderSettings({
      authBridge,
      cloudBackupScheduler: backupScheduler,
    });

    act(() => {
      getCloudBackupProps().onRunManualBackup();
    });
    expect(getCloudBackupProps().isRunningManualBackup).toBe(true);
    expect(getHeaderProps().isBackBlocked).toBe(true);
    expect(getAccountProps().isBackBlocked).toBe(true);
    expect(getSyncRootsProps().isRunningManualBackup).toBe(true);

    // 実行中の再入・ルート変更・ログアウトを抑止
    act(() => {
      getCloudBackupProps().onRunManualBackup();
      void getAccountProps().onSignOut();
      void getSyncRootsProps().onAddFolderByInput();
    });
    expect(backupScheduler.runManualBackup).toHaveBeenCalledTimes(1);
    expect(authBridge.signOut).not.toHaveBeenCalled();

    const uploadedMeta = {
      fileId: "file-1",
      name: "ex-libris-backup-manual.json.gz",
      kind: "manual" as const,
      schemaVersion: 1 as const,
      appVersion: "0.6.0",
      createdAt: Date.UTC(2026, 10, 25, 13, 0, 0),
      byteSize: 12_345,
      contentHash: "b".repeat(64),
      counts: {
        roots: 1,
        series: 2,
        volumes: 4,
        progress: 3,
        collections: 1,
        seriesCollections: 2,
        bookmarks: 1,
      },
    };
    await act(async () => {
      manualDeferred.resolve({ status: "uploaded", metadata: uploadedMeta });
      await flushMicrotasks();
    });
    expect(getCloudBackupProps()).toMatchObject({
      isRunningManualBackup: false,
      feedbackMessage: "手動バックアップを Google Drive に保存しました。",
      errorMessage: null,
      lastSuccess: {
        at: uploadedMeta.createdAt,
        kind: "manual",
        byteSize: 12_345,
        counts: uploadedMeta.counts,
      },
    });
    expect(getHeaderProps().isBackBlocked).toBe(false);

    // skipped-empty-db -> 中立文言
    vi.mocked(backupScheduler.runManualBackup).mockResolvedValueOnce({
      status: "skipped-empty-db",
      errorCode: "EMPTY_DB_SKIPPED",
    });
    await act(async () => {
      getCloudBackupProps().onRunManualBackup();
      await flushMicrotasks();
    });
    expect(getCloudBackupProps().errorMessage).toBe(
      "バックアップ対象データがありません",
    );
    expect(getCloudBackupProps().feedbackMessage).toBeNull();

    // skipped-unhealthy
    vi.mocked(backupScheduler.runManualBackup).mockResolvedValueOnce({
      status: "skipped-unhealthy",
      errorCode: "STORAGE_UNHEALTHY",
    });
    await act(async () => {
      getCloudBackupProps().onRunManualBackup();
      await flushMicrotasks();
    });
    expect(getCloudBackupProps().errorMessage).toBe(
      "ローカルデータベースの状態を確認できないためバックアップを中断しました",
    );

    // error
    vi.mocked(backupScheduler.runManualBackup).mockResolvedValueOnce({
      status: "error",
      errorCode: "NETWORK_ERROR",
    });
    await act(async () => {
      getCloudBackupProps().onRunManualBackup();
      await flushMicrotasks();
    });
    expect(getCloudBackupProps().errorMessage).toContain("通信");

    // aborted -> 非エラー
    vi.mocked(backupScheduler.runManualBackup).mockResolvedValueOnce({
      status: "aborted",
    });
    await act(async () => {
      getCloudBackupProps().onRunManualBackup();
      await flushMicrotasks();
    });
    expect(getCloudBackupProps().errorMessage).toBeNull();
    expect(getCloudBackupProps().feedbackMessage).toBeNull();
    unmount();
  });

  it("removeRoot・キャッシュクリアでcloudBackupScheduler.pause/resume('storage-maintenance')を対で呼び、全8箇所のnotifyDataChangedを通知すること (AC-ST-18, AC-BK-08)", async () => {
    const events: string[] = [];
    const rootA = createSampleRoot({ folderId: "folder-bk-a" });
    let activeRoots: DriveSyncRootRecord[] = [rootA];
    const notifyDataChanged = vi.fn(() => {
      events.push("backup:notifyDataChanged");
    });
    const backupScheduler = createMockCloudBackupScheduler({
      pause: vi.fn((reason) => {
        events.push(`backup:pause:${reason}`);
      }),
      resume: vi.fn((reason) => {
        events.push(`backup:resume:${reason}`);
      }),
      notifyDataChanged,
    });
    const authBridge = createMockGoogleAuthBridge({
      getCachedSession: vi.fn(() => ({
        email: "reader@example.com",
        accessToken: "ya29.full",
        expiresAt: Date.now() + 3_600_000,
        hasAppDataScope: true,
      })),
    });
    const syncRootsRepo = createMockSyncRootsRepo({
      listActive: vi.fn(async () => [...activeRoots]),
      upsertRoot: vi.fn(async (input) => {
        const added = createSampleRoot({
          folderId: input.folderId,
          folderName: input.folderName,
        });
        activeRoots = [...activeRoots, added];
        return added;
      }),
      removeRoot: vi.fn(async (folderId) => {
        events.push(`removeRoot:${folderId}`);
        activeRoots = activeRoots.filter((r) => r.folderId !== folderId);
      }),
    });
    const clearDeferred = createDeferred<number>();
    const volumesRepo = createMockVolumesRepo({
      clearAllCoverBlobs: vi.fn(() => {
        events.push("clearAllCoverBlobs");
        return clearDeferred.promise;
      }),
    });

    const { unmount } = await renderSettings({
      authBridge,
      syncRootsRepo,
      volumesRepo,
      cloudBackupScheduler: backupScheduler,
      folderClient: createMockDriveFolderClient({
        listChildFolders: vi.fn(async () => ({
          folders: [{ id: "picked-folder-1", name: "Picked" }],
          nextPageToken: null,
        })),
      }),
    });

    // 1. handleAddFolderByInput (upsertRoot)
    act(() => {
      getSyncRootsProps().onChangeFolderInput("folder-added-1");
    });
    await act(async () => {
      await getSyncRootsProps().onAddFolderByInput();
      await flushMicrotasks();
    });
    expect(notifyDataChanged).toHaveBeenCalledTimes(1);

    // 2. savePickedFolder (upsertRoot)
    await act(async () => {
      getSyncRootsProps().onOpenFolderPicker();
      await flushMicrotasks();
    });
    await act(async () => {
      getPickerProps().onSelectFolder({
        id: "picked-folder-1",
        name: "Picked",
      });
      await flushMicrotasks();
    });
    expect(notifyDataChanged).toHaveBeenCalledTimes(2);

    // 3. handleToggleRootEnabled
    await act(async () => {
      await getSyncRootsProps().onToggleRootEnabled("folder-bk-a", false);
      await flushMicrotasks();
    });
    expect(notifyDataChanged).toHaveBeenCalledTimes(3);

    // 4. handleToggleRootMetadataFetch
    await act(async () => {
      await getSyncRootsProps().onToggleRootMetadataFetch("folder-bk-a", false);
      await flushMicrotasks();
    });
    expect(notifyDataChanged).toHaveBeenCalledTimes(4);

    // 5. handleToggleRootSecret
    await act(async () => {
      await getSyncRootsProps().onToggleRootSecret?.("folder-bk-a", true);
      await flushMicrotasks();
    });
    expect(notifyDataChanged).toHaveBeenCalledTimes(5);

    // 6. handleUpdateWingSettings
    await act(async () => {
      await getSyncRootsProps().onSaveWingSettings?.("folder-bk-a", {
        displayName: "テスト館",
        iconPreset: "manga",
        themePreset: "amber",
      });
      await flushMicrotasks();
    });
    expect(notifyDataChanged).toHaveBeenCalledTimes(6);

    // 7. handleSaveReaderDefaultSettings
    await act(async () => {
      getReaderDefaultSettingsProps().onSave();
      await flushMicrotasks();
    });
    expect(notifyDataChanged).toHaveBeenCalledTimes(7);

    // 8. handleRemoveRoot -> pause("storage-maintenance") -> resume("storage-maintenance") -> notifyDataChanged()
    events.length = 0;
    await act(async () => {
      await getSyncRootsProps().onRemoveRoot("folder-bk-a");
      await flushMicrotasks();
    });
    expect(events).toEqual([
      "removeRoot:folder-bk-a",
      "backup:pause:storage-maintenance",
      "backup:resume:storage-maintenance",
      "backup:notifyDataChanged",
    ]);
    expect(notifyDataChanged).toHaveBeenCalledTimes(8);

    // 9. handleConfirmClearStorageCache 待機中アンマウントでも finally で無条件 resume("storage-maintenance")
    events.length = 0;
    act(() => {
      getStorageDiagnosticsProps().onOpenClearCacheModal();
    });
    await act(async () => {
      getStorageCacheClearModalProps().onConfirm();
      await flushMicrotasks();
    });
    expect(events).toEqual([
      "backup:pause:storage-maintenance",
      "clearAllCoverBlobs",
    ]);
    unmount();
    await act(async () => {
      clearDeferred.resolve(2);
      await flushMicrotasks();
    });
    expect(events).toContain("backup:resume:storage-maintenance");
  });

  it("クラウドバックアップ非同期処理中のアンマウント安全性と空DB抑止・errorCode省略フォールバックを検証すること (AC-ST-19, AC-ST-20, AC-ST-21)", async () => {
    // 1. getSettings() reject 待機中にアンマウントされても安全に破棄されること
    const settingsRejectDeferred = createDeferred<never>();
    const { unmount: uSettingsReject } = await renderSettings({
      cloudBackupSettingsRepo: createMockCloudBackupSettingsRepo({
        getSettings: vi.fn(() => settingsRejectDeferred.promise),
      }),
    });
    uSettingsReject();
    await act(async () => {
      settingsRejectDeferred.reject(new Error("late read error"));
      await flushMicrotasks();
    });

    // 2. authorizeAppDataScope の resolve / reject 待機中アンマウント
    const authResolveDeferred = createDeferred<GoogleAuthSession>();
    const { unmount: uAuthResolve } = await renderSettings({
      authBridge: createMockGoogleAuthBridge({
        getCachedSession: vi.fn(() => ({
          email: "reader@example.com",
          accessToken: "ya29.readonly",
          expiresAt: Date.now() + 3_600_000,
          hasAppDataScope: false,
        })),
        authorizeAppDataScope: vi.fn(() => authResolveDeferred.promise),
      }),
    });
    act(() => {
      getCloudBackupProps().onAuthorizeAppDataScope();
    });
    uAuthResolve();
    await act(async () => {
      authResolveDeferred.resolve({
        email: "reader@example.com",
        accessToken: "ya29.full",
        expiresAt: Date.now() + 3_600_000,
        hasAppDataScope: true,
      });
      await flushMicrotasks();
    });

    const authRejectDeferred = createDeferred<never>();
    const { unmount: uAuthReject } = await renderSettings({
      authBridge: createMockGoogleAuthBridge({
        getCachedSession: vi.fn(() => ({
          email: "reader@example.com",
          accessToken: "ya29.readonly",
          expiresAt: Date.now() + 3_600_000,
          hasAppDataScope: false,
        })),
        authorizeAppDataScope: vi.fn(() => authRejectDeferred.promise),
      }),
    });
    act(() => {
      getCloudBackupProps().onAuthorizeAppDataScope();
    });
    uAuthReject();
    await act(async () => {
      authRejectDeferred.reject(new Error("late auth error"));
      await flushMicrotasks();
    });

    // 3. persistCloudBackupToggle の resolve / reject 待機中アンマウント
    const toggleResolveDeferred = createDeferred<CloudBackupSettings>();
    const { unmount: uToggleResolve } = await renderSettings({
      cloudBackupSettingsRepo: createMockCloudBackupSettingsRepo({
        setAutoBackupEnabled: vi.fn(() => toggleResolveDeferred.promise),
      }),
    });
    act(() => {
      getCloudBackupProps().onToggleAutoBackup(false);
    });
    uToggleResolve();
    await act(async () => {
      toggleResolveDeferred.resolve({
        autoBackupEnabled: false,
        includeSecretWings: true,
        coverBackupEnabled: true,
        lastSuccessAt: null,
        lastSuccessKind: null,
        lastSuccessByteSize: null,
        lastSuccessContentHash: null,
        lastSuccessCounts: null,
        lastCoverBackupAt: null,
        lastCoverBackupCount: null,
        lastCoverBackupBytes: null,
      });
      await flushMicrotasks();
    });

    const toggleRejectDeferred = createDeferred<never>();
    const { unmount: uToggleReject } = await renderSettings({
      cloudBackupSettingsRepo: createMockCloudBackupSettingsRepo({
        setIncludeSecretWings: vi.fn(() => toggleRejectDeferred.promise),
      }),
    });
    act(() => {
      getCloudBackupProps().onToggleIncludeSecretWings(false);
    });
    uToggleReject();
    await act(async () => {
      toggleRejectDeferred.reject(new Error("late save error"));
      await flushMicrotasks();
    });

    // 4. 空 DB 時の手動バックアップ抑止、errorCode 省略時フォールバック、待機中アンマウント
    const authFullBridge = createMockGoogleAuthBridge({
      getCachedSession: vi.fn(() => ({
        email: "reader@example.com",
        accessToken: "ya29.full",
        expiresAt: Date.now() + 3_600_000,
        hasAppDataScope: true,
      })),
    });
    useStorageHealthStore.setState({
      phase: "ready",
      healthKind: "healthy",
      counts: {
        activeRootCount: 0,
        activeSeriesCount: 0,
        activeVolumeCount: 0,
        cachedCoverCount: 0,
        zipIndexCacheCount: 0,
      },
    });
    const emptyGuardScheduler = createMockCloudBackupScheduler();
    const { unmount: uEmptyGuard } = await renderSettings({
      authBridge: authFullBridge,
      cloudBackupScheduler: emptyGuardScheduler,
    });
    act(() => {
      getCloudBackupProps().onRunManualBackup();
    });
    expect(emptyGuardScheduler.runManualBackup).not.toHaveBeenCalled();
    uEmptyGuard();

    useStorageHealthStore.setState({
      phase: "ready",
      healthKind: "healthy",
      counts: {
        activeRootCount: 0,
        activeSeriesCount: 1,
        activeVolumeCount: 1,
        cachedCoverCount: 0,
        zipIndexCacheCount: 0,
      },
    });
    const manualUnmountDeferred = createDeferred<{
      readonly status: "aborted";
    }>();
    const errorNoCodeScheduler = createMockCloudBackupScheduler({
      runManualBackup: vi
        .fn()
        .mockResolvedValueOnce({ status: "error" })
        .mockImplementationOnce(() => manualUnmountDeferred.promise),
    });
    const { unmount: uManual } = await renderSettings({
      authBridge: authFullBridge,
      cloudBackupScheduler: errorNoCodeScheduler,
    });
    await act(async () => {
      getCloudBackupProps().onRunManualBackup();
      await flushMicrotasks();
    });
    expect(getCloudBackupProps().errorMessage).toContain("通信");

    act(() => {
      getCloudBackupProps().onRunManualBackup();
    });
    uManual();
    await act(async () => {
      manualUnmountDeferred.resolve({ status: "aborted" });
      await flushMicrotasks();
    });
  });

  const sampleRestoreBackup = (
    overrides: Partial<CloudBackupMetadata> = {},
  ): CloudBackupMetadata => ({
    fileId: "bk-restore-1",
    name: "ex-libris-backup-manual-1764073800000-a1b2c3d4.json.gz",
    kind: "manual",
    schemaVersion: 1,
    appVersion: "0.7.0",
    createdAt: Date.UTC(2026, 10, 25, 12, 30, 0),
    byteSize: 49_152,
    contentHash: "a".repeat(64),
    counts: {
      roots: 2,
      series: 12,
      volumes: 48,
      progress: 36,
      collections: 4,
      seriesCollections: 15,
      bookmarks: 7,
    },
    ...overrides,
  });

  it("CloudBackupRestoreJumpAndListおよびCloudBackupRestoreModalOpenストーリーのProps配線・inert・上部ジャンプ案内・シークレット非依存を検証すること (AC-ST-22, AC-ST-23)", async () => {
    const { unmount: u1 } = await renderAndFlush(
      <CloudBackupRestoreJumpAndList />,
    );
    const jumpBanner = screen.getByTestId(
      "settings-backup-restore-jump-banner",
    );
    expect(jumpBanner).toHaveTextContent("2 件");
    expect(accountSpy.mock.invocationCallOrder.at(-1)!).toBeLessThan(
      cloudBackupSpy.mock.invocationCallOrder.at(-1)!,
    );
    expect(getCloudBackupProps().backupList).toHaveLength(2);
    expect(getCloudBackupRestoreModalProps().target).toBeNull();
    expect(screen.getByTestId("settings-main-content")).not.toHaveAttribute(
      "inert",
    );

    const scrollIntoViewMock = vi.fn();
    Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
      configurable: true,
      value: scrollIntoViewMock,
    });
    const sectionEl = document.createElement("section");
    sectionEl.tabIndex = -1;
    const refreshBtnEl = document.createElement("button");
    document.body.append(sectionEl, refreshBtnEl);
    const focusSpy = vi.spyOn(sectionEl, "focus");
    const cbProps = getCloudBackupProps();
    if (cbProps.sectionRef) {
      cbProps.sectionRef.current = sectionEl;
    }
    if (cbProps.refreshBackupListButtonRef) {
      cbProps.refreshBackupListButtonRef.current = refreshBtnEl;
    }

    act(() => {
      screen.getByTestId("settings-backup-restore-jump-button").click();
    });
    expect(scrollIntoViewMock).toHaveBeenCalledWith({
      behavior: "smooth",
      block: "start",
    });
    expect(focusSpy).toHaveBeenCalledWith({ preventScroll: true });

    // scrollIntoView 非関数環境でも安全に動作すること
    Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
      configurable: true,
      value: undefined,
    });
    act(() => {
      screen.getByTestId("settings-backup-restore-jump-button").click();
    });
    sectionEl.remove();
    refreshBtnEl.remove();
    u1();

    const { unmount: u2 } = await renderAndFlush(
      <CloudBackupRestoreModalOpen />,
    );
    expect(
      screen.queryByTestId("settings-backup-restore-jump-banner"),
    ).not.toBeInTheDocument();
    expect(screen.getByTestId("settings-main-content")).toHaveAttribute(
      "inert",
    );
    expect(getCloudBackupRestoreModalProps()).toMatchObject({
      target: expect.objectContaining({ fileId: "bk-story-manual-1" }),
      currentActiveRootCount: 2,
      currentActiveSeriesCount: 12,
      currentActiveVolumeCount: 48,
      isRestoring: false,
    });
    u2();
  });

  it("settingsNavigationIntentStoreのワンショットcloud-backup意図を消費してscrollIntoViewし、initialSnapshot時はスキップすること (AC-ST-24)", async () => {
    const scrollIntoViewMock = vi.fn();
    Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
      configurable: true,
      value: scrollIntoViewMock,
    });
    useSettingsNavigationIntentStore
      .getState()
      .setPendingSection("cloud-backup");

    const { unmount: uSnap } = await renderAndFlush(<Unlinked />);
    expect(useSettingsNavigationIntentStore.getState().pendingSection).toBe(
      "cloud-backup",
    );
    uSnap();

    const { unmount: uLive } = await renderSettings();
    expect(
      useSettingsNavigationIntentStore.getState().pendingSection,
    ).toBeNull();
    uLive();

    // sectionRef に実要素が結びついている場合の scrollIntoView 呼び出しも確認
    useSettingsNavigationIntentStore
      .getState()
      .setPendingSection("cloud-backup");
    const sectionEl = document.createElement("section");
    document.body.append(sectionEl);
    cloudBackupSpy.mockImplementation((props) => {
      if (props.sectionRef) {
        props.sectionRef.current = sectionEl;
      }
      return null;
    });
    const { unmount: uWithEl } = await renderSettings();
    expect(scrollIntoViewMock).toHaveBeenCalledWith({
      behavior: "smooth",
      block: "start",
    });
    sectionEl.remove();
    uWithEl();
  });

  it("連携＆権限済み時にバックアップ一覧を自動1回取得・権限喪失時クリア・失敗時非機密warnログ・手動更新ガード・競合世代保護を行うこと (AC-ST-22)", async () => {
    const sessionListeners = new Set<AuthSessionListener>();
    const emitSession = (session: GoogleAuthSession | null) => {
      for (const listener of [...sessionListeners]) {
        listener(session);
      }
    };
    const currentSessionRef: { current: GoogleAuthSession | null } = {
      current: {
        email: "reader@example.com",
        accessToken: "ya29.full",
        expiresAt: Date.now() + 3_600_000,
        hasAppDataScope: true,
      },
    };
    const authBridge = createMockGoogleAuthBridge({
      getCachedSession: vi.fn(() => currentSessionRef.current),
      subscribeSession: vi.fn((listener) => {
        sessionListeners.add(listener);
        return () => {
          sessionListeners.delete(listener);
        };
      }),
      signOut: vi.fn(async () => {
        currentSessionRef.current = null;
      }),
    });

    const firstDeferred = createDeferred<readonly CloudBackupMetadata[]>();
    const secondDeferred = createDeferred<readonly CloudBackupMetadata[]>();
    const backup1 = sampleRestoreBackup({ fileId: "bk-1" });
    const backup2 = sampleRestoreBackup({ fileId: "bk-2" });
    const listBackups = vi
      .fn<DriveAppDataClient["listBackups"]>()
      .mockImplementationOnce(() => firstDeferred.promise)
      .mockImplementationOnce(() => secondDeferred.promise)
      .mockRejectedValueOnce(
        new CloudBackupError("NETWORK_ERROR", "secret-name"),
      )
      .mockRejectedValueOnce(new Error("unexpected-network"))
      .mockResolvedValueOnce([backup2]);

    const appDataClient = createMockDriveAppDataClient({ listBackups });
    const { unmount } = await renderSettings({
      authBridge,
      driveAppDataClient: appDataClient,
    });

    expect(listBackups).toHaveBeenCalledTimes(1);
    expect(getCloudBackupProps().isLoadingBackupList).toBe(true);

    // 取得中の手動更新は抑止されること
    act(() => {
      getCloudBackupProps().onRefreshBackupList();
    });
    expect(listBackups).toHaveBeenCalledTimes(1);

    // 権限喪失 -> 再連携で世代を進め、古い firstDeferred 解決は無視されること
    const fullSession: GoogleAuthSession = {
      email: "reader@example.com",
      accessToken: "ya29.full",
      expiresAt: Date.now() + 3_600_000,
      hasAppDataScope: true,
    };
    act(() => {
      currentSessionRef.current = null;
      emitSession(null);
    });
    await act(async () => {
      currentSessionRef.current = fullSession;
      emitSession(fullSession);
      await flushMicrotasks();
    });
    expect(listBackups).toHaveBeenCalledTimes(2);

    await act(async () => {
      firstDeferred.resolve([backup1]);
      await flushMicrotasks();
    });
    expect(getCloudBackupProps().backupList).toEqual([]);
    expect(getCloudBackupProps().isLoadingBackupList).toBe(true);

    await act(async () => {
      secondDeferred.resolve([backup2]);
      await flushMicrotasks();
    });
    expect(getCloudBackupProps().backupList).toEqual([backup2]);
    expect(getCloudBackupProps().isLoadingBackupList).toBe(false);

    // 失敗時（CloudBackupError）は非機密 [backup] warn ログのみ記録し本文メッセージを表示
    await act(async () => {
      getCloudBackupProps().onRefreshBackupList();
      await flushMicrotasks();
    });
    expect(getCloudBackupProps().backupListErrorMessage).toContain("通信");
    expect(
      diagnosticLogger
        .getEntries()
        .some(
          (entry) =>
            entry.level === "warn" &&
            entry.scope === "backup" &&
            entry.detail?.includes("errorCode=NETWORK_ERROR") === true &&
            !JSON.stringify(entry).includes("secret-name"),
        ),
    ).toBe(true);

    // 未知例外でも NETWORK_ERROR へ丸めて表示
    await act(async () => {
      getCloudBackupProps().onRefreshBackupList();
      await flushMicrotasks();
    });
    expect(getCloudBackupProps().backupListErrorMessage).toContain("通信");

    // 権限喪失（セッション null）時に一覧・エラーがクリアされること
    act(() => {
      currentSessionRef.current = null;
      emitSession(null);
    });
    expect(getCloudBackupProps().backupList).toEqual([]);
    expect(getCloudBackupProps().backupListErrorMessage).toBeNull();
    unmount();

    // アンマウント後の resolve/reject は安全無視
    const unmountDeferred = createDeferred<readonly CloudBackupMetadata[]>();
    const abortClient = createMockDriveAppDataClient({
      listBackups: vi.fn(() => unmountDeferred.promise),
    });
    const fullAuthBridge = createMockGoogleAuthBridge({
      getCachedSession: vi.fn(() => ({
        email: "reader@example.com",
        accessToken: "ya29.full",
        expiresAt: Date.now() + 3_600_000,
        hasAppDataScope: true,
      })),
    });
    const { unmount: uAbort } = await renderSettings({
      authBridge: fullAuthBridge,
      driveAppDataClient: abortClient,
    });
    uAbort();
    await act(async () => {
      unmountDeferred.reject(new DOMException("aborted", "AbortError"));
      await flushMicrotasks();
    });
  });

  it("権限許可直後および手動バックアップ成功後に一覧が再取得され、同期中・ブロック中は一覧更新を抑止すること (AC-ST-22)", async () => {
    let cachedSession: GoogleAuthSession | null = {
      email: "reader@example.com",
      accessToken: "ya29.readonly",
      expiresAt: Date.now() + 3_600_000,
      hasAppDataScope: false,
    };
    const authBridge = createMockGoogleAuthBridge({
      getCachedSession: vi.fn(() => cachedSession),
      authorizeAppDataScope: vi.fn(async () => {
        cachedSession = { ...cachedSession!, hasAppDataScope: true };
        return cachedSession;
      }),
    });
    const firstListDeferred = createDeferred<readonly CloudBackupMetadata[]>();
    const listBackups = vi
      .fn<DriveAppDataClient["listBackups"]>()
      .mockImplementationOnce(() => firstListDeferred.promise)
      .mockResolvedValueOnce([sampleRestoreBackup()]);
    const appDataClient = createMockDriveAppDataClient({ listBackups });
    const backupScheduler = createMockCloudBackupScheduler({
      runManualBackup: vi.fn(async () => ({
        status: "uploaded" as const,
        metadata: sampleRestoreBackup({ fileId: "bk-uploaded" }),
      })),
    });
    useStorageHealthStore.setState({
      phase: "ready",
      healthKind: "healthy",
      counts: {
        activeRootCount: 1,
        activeSeriesCount: 1,
        activeVolumeCount: 1,
        cachedCoverCount: 0,
        zipIndexCacheCount: 0,
      },
    });

    const { unmount } = await renderSettings({
      authBridge,
      driveAppDataClient: appDataClient,
      cloudBackupScheduler: backupScheduler,
    });
    expect(listBackups).not.toHaveBeenCalled();

    // 権限許可直後に自動 1 回取得
    await act(async () => {
      getCloudBackupProps().onAuthorizeAppDataScope();
      await flushMicrotasks();
    });
    expect(listBackups).toHaveBeenCalledTimes(1);

    // 手動バックアップ成功後に先行 listBackups を abort して一覧再取得
    await act(async () => {
      getCloudBackupProps().onRunManualBackup();
      await flushMicrotasks();
    });
    expect(listBackups).toHaveBeenCalledTimes(2);
    expect(listBackups.mock.calls[0]?.[0]?.aborted).toBe(true);
    await act(async () => {
      firstListDeferred.resolve([]);
      await flushMicrotasks();
    });

    // 同期中は手動更新抑止
    act(() => {
      useDriveSyncStateStore.setState({ phase: "syncing" });
    });
    act(() => {
      getCloudBackupProps().onRefreshBackupList();
    });
    expect(listBackups).toHaveBeenCalledTimes(2);
    unmount();
  });

  it("CloudBackupRestoreModalの開閉・優先度2戻り・復元実行中の優先度1ブロック・原子的復元成功/失敗/再読込失敗/ガード条件を検証すること (AC-ST-06, AC-ST-23)", async () => {
    useStorageHealthStore.setState({ phase: "ready", healthKind: "healthy" });
    const authBridge = createMockGoogleAuthBridge({
      getCachedSession: vi.fn(() => ({
        email: "reader@example.com",
        accessToken: "ya29.full",
        expiresAt: Date.now() + 3_600_000,
        hasAppDataScope: true,
      })),
    });
    const backup = sampleRestoreBackup({ fileId: "bk-restore-ok" });
    const appDataClient = createMockDriveAppDataClient({
      listBackups: vi.fn(async () => [backup]),
    });
    const syncRootsRepo = createMockSyncRootsRepo();
    const readerSettingsRepo = createMockReaderSettingsRepo();
    const cloudBackupSettingsRepo = createMockCloudBackupSettingsRepo();
    const backBlockedHistory: boolean[] = [];
    let registeredModalBack: (() => void) | null = null;

    useCloudBackupStateStore.getState().setRecoveryProbeResult({
      checkKey: "reader@example.com:appdata",
      latestBackup: backup,
      backupCount: 1,
    });
    useSecretModeStore.setState({ isSecretVisible: true });

    const restoreDeferred = createDeferred<{
      readonly counts: CloudBackupMetadata["counts"];
      readonly schemaVersion: 1;
      readonly appVersion: string;
      readonly kind: CloudBackupMetadata["kind"];
      readonly createdAt: number;
      readonly byteSize: number;
      readonly contentHash: string;
      readonly durationMs: number;
    }>();
    const runRestoreSpy = vi
      .spyOn(cloudBackupRestoreModule, "runCloudBackupRestore")
      .mockImplementationOnce(() => restoreDeferred.promise)
      .mockRejectedValueOnce(new CloudBackupError("NOT_FOUND", "not found"))
      .mockRejectedValueOnce(new Error("boom"));

    const { unmount } = await renderSettings(
      {
        authBridge,
        driveAppDataClient: appDataClient,
        syncRootsRepo,
        readerSettingsRepo,
        cloudBackupSettingsRepo,
        routerProbe: (blocked) => {
          backBlockedHistory.push(blocked);
        },
      },
      {
        onRegisterModalBack: (fn) => {
          registeredModalBack = fn;
        },
      },
    );

    // 対象未選択時の確認ガード
    await act(async () => {
      getCloudBackupRestoreModalProps().onConfirm();
      await flushMicrotasks();
    });
    expect(runRestoreSpy).not.toHaveBeenCalled();

    // 選択 -> モーダル表示・背面 inert・優先度2戻り閉鎖
    act(() => {
      getCloudBackupProps().onSelectRestoreBackup(backup);
    });
    expect(getCloudBackupRestoreModalProps().target).toEqual(backup);
    expect(screen.getByTestId("settings-main-content")).toHaveAttribute(
      "inert",
    );
    expect(registeredModalBack).not.toBeNull();

    act(() => {
      registeredModalBack?.();
    });
    expect(getCloudBackupRestoreModalProps().target).toBeNull();

    // 再度開き、Escape でも閉じること
    act(() => {
      getCloudBackupProps().onSelectRestoreBackup(backup);
    });
    act(() => {
      window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    });
    expect(getCloudBackupRestoreModalProps().target).toBeNull();

    // 復元実行 -> 優先度1ブロック・閉鎖抑止・DriveSyncRootsSection へ isRestoringBackup 伝播
    act(() => {
      getCloudBackupProps().onSelectRestoreBackup(backup);
    });
    act(() => {
      getCloudBackupRestoreModalProps().onConfirm();
    });
    expect(backBlockedHistory.at(-1)).toBe(true);
    expect(getHeaderProps().isBackBlocked).toBe(true);
    expect(getSyncRootsProps().isRestoringBackup).toBe(true);
    expect(getCloudBackupProps().isRestoringBackup).toBe(true);
    expect(getCloudBackupRestoreModalProps().isRestoring).toBe(true);

    // 実行中の閉鎖・再確認・各アクションはすべて抑止されること
    act(() => {
      getCloudBackupRestoreModalProps().onClose();
      getCloudBackupRestoreModalProps().onConfirm();
      getCloudBackupProps().onRefreshBackupList();
      getCloudBackupProps().onAuthorizeAppDataScope();
      getCloudBackupProps().onToggleAutoBackup(false);
      getCloudBackupProps().onRunManualBackup();
      getStorageDiagnosticsProps().onRefresh();
    });
    expect(getCloudBackupRestoreModalProps().target).toEqual(backup);
    expect(runRestoreSpy).toHaveBeenCalledTimes(1);

    // 注入されたコールバックを確認（hideSecretMode 等）
    const restoreArgs = runRestoreSpy.mock.calls[0]![0];
    act(() => {
      restoreArgs.hideSecretMode();
    });
    expect(useSecretModeStore.getState().isSecretVisible).toBe(false);
    await restoreArgs.refreshStorageDiagnostics();
    expect(refreshStorageDiagnosticsSpy).toHaveBeenCalled();

    // 復元完了 -> feedback・recovery クリア・再読込
    await act(async () => {
      restoreDeferred.resolve({
        counts: backup.counts,
        schemaVersion: 1,
        appVersion: backup.appVersion,
        kind: backup.kind,
        createdAt: backup.createdAt,
        byteSize: backup.byteSize,
        contentHash: backup.contentHash,
        durationMs: 42,
      });
      await flushMicrotasks();
    });
    expect(getCloudBackupRestoreModalProps().target).toBeNull();
    expect(getCloudBackupProps().isRestoringBackup).toBe(false);
    expect(useCloudBackupStateStore.getState().recoveryBackupCount).toBe(0);
    expect(getCloudBackupProps().feedbackMessage).toContain(
      "登録フォルダ 2 件",
    );
    expect(getCloudBackupProps().feedbackMessage).toContain("本棚へ戻る");
    expect(syncRootsRepo.listActive).toHaveBeenCalledTimes(2);
    expect(readerSettingsRepo.getDefaultSettingsBundle).toHaveBeenCalledTimes(
      2,
    );
    expect(cloudBackupSettingsRepo.getSettings).toHaveBeenCalledTimes(2);
    expect(appDataClient.listBackups).toHaveBeenCalledTimes(2);

    // 未知 schemaVersion 選択は抑止されること
    act(() => {
      getCloudBackupProps().onSelectRestoreBackup(
        sampleRestoreBackup({ fileId: "bk-v2", schemaVersion: 2 }),
      );
    });
    expect(getCloudBackupRestoreModalProps().target).toBeNull();

    // CloudBackupError 失敗時
    act(() => {
      getCloudBackupProps().onSelectRestoreBackup(backup);
    });
    await act(async () => {
      getCloudBackupRestoreModalProps().onConfirm();
      await flushMicrotasks();
    });
    expect(getCloudBackupRestoreModalProps().target).toBeNull();
    expect(getCloudBackupProps().errorMessage).toContain("見つかりません");

    // 未知例外失敗時は RESTORE_FAILED メッセージ表示
    act(() => {
      getCloudBackupProps().onSelectRestoreBackup(backup);
    });
    await act(async () => {
      getCloudBackupRestoreModalProps().onConfirm();
      await flushMicrotasks();
    });
    expect(getCloudBackupProps().errorMessage).toContain("復元に失敗");
    unmount();
  });

  it("復元成功後の再読込が個別失敗しても非機密warnログで安全継続すること、および復元中アンマウント耐性を検証すること (AC-ST-23)", async () => {
    useStorageHealthStore.setState({ phase: "ready", healthKind: "healthy" });
    const authBridge = createMockGoogleAuthBridge({
      getCachedSession: vi.fn(() => ({
        email: "reader@example.com",
        accessToken: "ya29.full",
        expiresAt: Date.now() + 3_600_000,
        hasAppDataScope: true,
      })),
    });
    const backup = sampleRestoreBackup({ fileId: "bk-reload-fail" });
    const appDataClient = createMockDriveAppDataClient({
      listBackups: vi.fn(async () => [backup]),
    });
    const syncRootsRepo = createMockSyncRootsRepo({
      listActive: vi
        .fn()
        .mockResolvedValueOnce([])
        .mockRejectedValueOnce(new Error("roots-fail")),
    });
    const readerSettingsRepo = createMockReaderSettingsRepo({
      getDefaultSettingsBundle: vi
        .fn()
        .mockResolvedValueOnce({
          settings: DEFAULT_READER_SETTINGS,
          input: DEFAULT_READER_INPUT_SETTINGS,
        })
        .mockRejectedValueOnce(new Error("reader-fail")),
    });
    const cloudBackupSettingsRepo = createMockCloudBackupSettingsRepo({
      getSettings: vi
        .fn()
        .mockResolvedValueOnce({
          autoBackupEnabled: true,
          includeSecretWings: true,
          lastSuccessAt: null,
          lastSuccessKind: null,
          lastSuccessByteSize: null,
          lastSuccessContentHash: null,
          lastSuccessCounts: null,
        })
        .mockRejectedValueOnce(new Error("backup-settings-fail")),
    });

    vi.spyOn(
      cloudBackupRestoreModule,
      "runCloudBackupRestore",
    ).mockResolvedValue({
      counts: backup.counts,
      schemaVersion: 1,
      appVersion: backup.appVersion,
      kind: backup.kind,
      createdAt: backup.createdAt,
      byteSize: backup.byteSize,
      contentHash: backup.contentHash,
      durationMs: 10,
    });

    const { unmount } = await renderSettings({
      authBridge,
      driveAppDataClient: appDataClient,
      syncRootsRepo,
      readerSettingsRepo,
      cloudBackupSettingsRepo,
    });

    act(() => {
      getCloudBackupProps().onSelectRestoreBackup(backup);
    });
    await act(async () => {
      getCloudBackupRestoreModalProps().onConfirm();
      await flushMicrotasks();
    });

    expect(getCloudBackupProps().feedbackMessage).toContain("復元しました");
    const warnings = diagnosticLogger
      .getEntries()
      .filter((entry) => entry.level === "warn" && entry.scope === "backup");
    expect(
      warnings.some((entry) => entry.detail === "reason=roots-reload"),
    ).toBe(true);
    expect(
      warnings.some(
        (entry) => entry.detail === "reason=reader-settings-reload",
      ),
    ).toBe(true);
    expect(
      warnings.some(
        (entry) => entry.detail === "reason=backup-settings-reload",
      ),
    ).toBe(true);
    unmount();

    // 1. 復元完了前のアンマウント耐性 + 復元失敗前のアンマウント耐性
    const resolveAfterUnmount = createDeferred<{
      readonly counts: CloudBackupMetadata["counts"];
      readonly schemaVersion: 1;
      readonly appVersion: string;
      readonly kind: CloudBackupMetadata["kind"];
      readonly createdAt: number;
      readonly byteSize: number;
      readonly contentHash: string;
      readonly durationMs: number;
    }>();
    const rejectAfterUnmount = createDeferred<never>();
    const reloadDeferred = createDeferred<readonly DriveSyncRootRecord[]>();
    const sessionListeners = new Set<AuthSessionListener>();
    const emitSession = (session: GoogleAuthSession | null) => {
      for (const listener of [...sessionListeners]) {
        listener(session);
      }
    };
    const logoutDuringReloadBridge = createMockGoogleAuthBridge({
      getCachedSession: vi.fn(() => ({
        email: "reader@example.com",
        accessToken: "ya29.full",
        expiresAt: Date.now() + 3_600_000,
        hasAppDataScope: true,
      })),
      subscribeSession: vi.fn((listener) => {
        sessionListeners.add(listener);
        return () => {
          sessionListeners.delete(listener);
        };
      }),
    });
    const runRestoreSpy = vi
      .spyOn(cloudBackupRestoreModule, "runCloudBackupRestore")
      .mockImplementationOnce(() => resolveAfterUnmount.promise)
      .mockImplementationOnce(() => rejectAfterUnmount.promise)
      .mockResolvedValueOnce({
        counts: backup.counts,
        schemaVersion: 1,
        appVersion: backup.appVersion,
        kind: backup.kind,
        createdAt: backup.createdAt,
        byteSize: backup.byteSize,
        contentHash: backup.contentHash,
        durationMs: 1,
      })
      .mockResolvedValueOnce({
        counts: backup.counts,
        schemaVersion: 1,
        appVersion: backup.appVersion,
        kind: backup.kind,
        createdAt: backup.createdAt,
        byteSize: backup.byteSize,
        contentHash: backup.contentHash,
        durationMs: 1,
      });

    const { unmount: u1 } = await renderSettings({
      authBridge,
      driveAppDataClient: appDataClient,
    });
    act(() => {
      getCloudBackupProps().onSelectRestoreBackup(backup);
    });
    act(() => {
      getCloudBackupRestoreModalProps().onConfirm();
    });
    u1();
    await act(async () => {
      resolveAfterUnmount.resolve({
        counts: backup.counts,
        schemaVersion: 1,
        appVersion: backup.appVersion,
        kind: backup.kind,
        createdAt: backup.createdAt,
        byteSize: backup.byteSize,
        contentHash: backup.contentHash,
        durationMs: 1,
      });
      await flushMicrotasks();
    });

    const { unmount: u2 } = await renderSettings({
      authBridge,
      driveAppDataClient: appDataClient,
    });
    act(() => {
      getCloudBackupProps().onSelectRestoreBackup(backup);
    });
    act(() => {
      getCloudBackupRestoreModalProps().onConfirm();
    });
    u2();
    await act(async () => {
      rejectAfterUnmount.reject(new Error("late-fail"));
      await flushMicrotasks();
    });

    // 2. 復元成功後の再読込待機中アンマウント耐性
    const slowRootsRepo = createMockSyncRootsRepo({
      listActive: vi
        .fn()
        .mockResolvedValueOnce([])
        .mockImplementationOnce(() => reloadDeferred.promise),
    });
    const { unmount: u3 } = await renderSettings({
      authBridge,
      driveAppDataClient: appDataClient,
      syncRootsRepo: slowRootsRepo,
    });
    act(() => {
      getCloudBackupProps().onSelectRestoreBackup(backup);
    });
    await act(async () => {
      getCloudBackupRestoreModalProps().onConfirm();
      await flushMicrotasks();
    });
    u3();
    await act(async () => {
      reloadDeferred.resolve([]);
      await flushMicrotasks();
    });

    // 3. 復元後の再読込中にログアウトされた場合は後続 loadBackupList がスキップされること
    const reloadLogoutDeferred =
      createDeferred<readonly DriveSyncRootRecord[]>();
    const logoutListBackups = vi.fn(async () => [backup]);
    const { unmount: uLogout } = await renderSettings({
      authBridge: logoutDuringReloadBridge,
      driveAppDataClient: createMockDriveAppDataClient({
        listBackups: logoutListBackups,
      }),
      syncRootsRepo: createMockSyncRootsRepo({
        listActive: vi
          .fn()
          .mockResolvedValueOnce([])
          .mockImplementationOnce(() => reloadLogoutDeferred.promise),
      }),
    });
    expect(logoutListBackups).toHaveBeenCalledTimes(1);
    act(() => {
      getCloudBackupProps().onSelectRestoreBackup(backup);
    });
    await act(async () => {
      getCloudBackupRestoreModalProps().onConfirm();
      await flushMicrotasks();
    });
    act(() => {
      emitSession(null);
    });
    await act(async () => {
      reloadLogoutDeferred.resolve([]);
      await flushMicrotasks();
    });
    expect(logoutListBackups).toHaveBeenCalledTimes(1);
    expect(runRestoreSpy).toHaveBeenCalledTimes(4);
    uLogout();

    // 4. loadBackupList() のアンマウント後 resolve 保護
    const listResolveDeferred =
      createDeferred<readonly CloudBackupMetadata[]>();
    const { unmount: u4 } = await renderSettings({
      authBridge,
      driveAppDataClient: createMockDriveAppDataClient({
        listBackups: vi.fn(() => listResolveDeferred.promise),
      }),
    });
    u4();
    await act(async () => {
      listResolveDeferred.resolve([backup]);
      await flushMicrotasks();
    });
  });

  it("Round 1 [P1][P2][P3]: 復元後listBackups完了までinert保持・失敗時非固着・復元中の設定抑止・recoveryStateクリア・アカウント切替再取得・初回読込世代ガードを検証すること", async () => {
    useStorageHealthStore.setState({ phase: "ready", healthKind: "healthy" });
    const aliceSession: GoogleAuthSession = {
      email: "alice@example.com",
      accessToken: "ya29.alice",
      expiresAt: Date.now() + 3_600_000,
      hasAppDataScope: true,
    };
    const bobSession: GoogleAuthSession = {
      email: "bob@example.com",
      accessToken: "ya29.bob",
      expiresAt: Date.now() + 3_600_000,
      hasAppDataScope: true,
    };
    const sessionListeners = new Set<AuthSessionListener>();
    const emitSession = (session: GoogleAuthSession | null) => {
      for (const listener of [...sessionListeners]) {
        listener(session);
      }
    };
    const authBridge = createMockGoogleAuthBridge({
      getCachedSession: vi.fn(() => aliceSession),
      subscribeSession: vi.fn((listener) => {
        sessionListeners.add(listener);
        return () => {
          sessionListeners.delete(listener);
        };
      }),
    });

    const backup = sampleRestoreBackup({ fileId: "bk-r1-1" });
    const bobBackup = sampleRestoreBackup({ fileId: "bk-bob-1" });
    const restoreListDeferred =
      createDeferred<readonly CloudBackupMetadata[]>();
    const restoreFailListDeferred =
      createDeferred<readonly CloudBackupMetadata[]>();
    const bobListDeferred = createDeferred<readonly CloudBackupMetadata[]>();
    const listBackups = vi
      .fn<(signal?: AbortSignal) => Promise<readonly CloudBackupMetadata[]>>()
      .mockResolvedValueOnce([backup])
      .mockImplementationOnce(() => restoreListDeferred.promise)
      .mockImplementationOnce(() => restoreFailListDeferred.promise)
      .mockImplementationOnce(() => bobListDeferred.promise);

    const restoreDeferred = createDeferred<{
      readonly counts: CloudBackupMetadata["counts"];
      readonly schemaVersion: 1;
      readonly appVersion: string;
      readonly kind: CloudBackupMetadata["kind"];
      readonly createdAt: number;
      readonly byteSize: number;
      readonly contentHash: string;
      readonly durationMs: number;
    }>();
    const runRestoreSpy = vi
      .spyOn(cloudBackupRestoreModule, "runCloudBackupRestore")
      .mockImplementationOnce(() => restoreDeferred.promise)
      .mockResolvedValueOnce({
        counts: backup.counts,
        schemaVersion: 1,
        appVersion: backup.appVersion,
        kind: backup.kind,
        createdAt: backup.createdAt,
        byteSize: backup.byteSize,
        contentHash: backup.contentHash,
        durationMs: 5,
      });

    const metadataSettingsRepo = createMockMetadataSettingsRepo({
      getSettings: vi.fn(async () => ({ googleBooksApiKey: "existing-key" })),
    });
    const readerSettingsRepo = createMockReaderSettingsRepo();
    const cloudBackupSettingsRepo = createMockCloudBackupSettingsRepo();

    const { unmount } = await renderSettings({
      authBridge,
      driveAppDataClient: createMockDriveAppDataClient({ listBackups }),
      metadataSettingsRepo,
      readerSettingsRepo,
      cloudBackupSettingsRepo,
    });

    // 1. 復元実行中: MetadataProviderSection / ReaderDefaultSettingsSection も抑止されハンドラも無視される
    act(() => {
      getCloudBackupProps().onSelectRestoreBackup(backup);
    });
    act(() => {
      getCloudBackupRestoreModalProps().onConfirm();
    });
    expect(getMetadataProviderProps().isRestoringBackup).toBe(true);
    expect(getReaderDefaultSettingsProps().isRestoringBackup).toBe(true);
    act(() => {
      getMetadataProviderProps().onChangeApiKeyInput("blocked-key");
      getMetadataProviderProps().onSaveApiKey();
      getMetadataProviderProps().onClearApiKey();
      getReaderDefaultSettingsProps().onChangeSettings({
        ...DEFAULT_READER_SETTINGS,
        readingDirection: "ltr",
      });
      getReaderDefaultSettingsProps().onChangeInputSettings({
        ...DEFAULT_READER_INPUT_SETTINGS,
        volumeKeyPagingMode: "inverted",
      });
      getReaderDefaultSettingsProps().onResetShader();
      getReaderDefaultSettingsProps().onSave();
    });
    expect(metadataSettingsRepo.saveGoogleBooksApiKey).not.toHaveBeenCalled();
    expect(metadataSettingsRepo.clearGoogleBooksApiKey).not.toHaveBeenCalled();
    expect(readerSettingsRepo.saveDefaultSettingsBundle).not.toHaveBeenCalled();
    expect(getMetadataProviderProps().apiKeyInput).toBe("");
    expect(getReaderDefaultSettingsProps().settings.readingDirection).toBe(
      "rtl",
    );

    // 2. [P1] 復元成功後も listBackups 完了まではモーダル・isRestoring・inert を維持する
    await act(async () => {
      restoreDeferred.resolve({
        counts: backup.counts,
        schemaVersion: 1,
        appVersion: backup.appVersion,
        kind: backup.kind,
        createdAt: backup.createdAt,
        byteSize: backup.byteSize,
        contentHash: backup.contentHash,
        durationMs: 12,
      });
      await flushMicrotasks();
    });
    expect(listBackups).toHaveBeenCalledTimes(2);
    expect(getCloudBackupProps().isLoadingBackupList).toBe(true);
    expect(getCloudBackupProps().isRestoringBackup).toBe(true);
    expect(getCloudBackupRestoreModalProps().target).toEqual(backup);
    expect(getCloudBackupRestoreModalProps().isRestoring).toBe(true);
    expect(screen.getByTestId("settings-main-content")).toHaveAttribute(
      "inert",
    );

    // listBackups 完了で同一コミット解除（inert 解除・モーダル閉鎖・isLoadingBackupList=false）
    await act(async () => {
      restoreListDeferred.resolve([backup]);
      await flushMicrotasks();
    });
    expect(getCloudBackupProps().isLoadingBackupList).toBe(false);
    expect(getCloudBackupProps().isRestoringBackup).toBe(false);
    expect(getCloudBackupRestoreModalProps().target).toBeNull();
    expect(getHeaderProps().isBackBlocked).toBe(false);
    expect(screen.getByTestId("settings-main-content")).not.toHaveAttribute(
      "inert",
    );

    // 3. [P1] 復元後 listBackups が失敗してもモーダルが固着せずエラー表示されること
    act(() => {
      getCloudBackupProps().onSelectRestoreBackup(backup);
    });
    await act(async () => {
      getCloudBackupRestoreModalProps().onConfirm();
      await flushMicrotasks();
    });
    expect(getCloudBackupRestoreModalProps().target).toEqual(backup);
    await act(async () => {
      restoreFailListDeferred.reject(new Error("list-failed"));
      await flushMicrotasks();
    });
    expect(getCloudBackupProps().isLoadingBackupList).toBe(false);
    expect(getCloudBackupProps().isRestoringBackup).toBe(false);
    expect(getCloudBackupRestoreModalProps().target).toBeNull();
    expect(getCloudBackupProps().backupListErrorMessage).not.toBeNull();
    expect(runRestoreSpy).toHaveBeenCalledTimes(2);

    // 4. [P2] & [P3] null 非経由アカウント切替で recoveryState クリア＋前アカウント一覧破棄＋再取得
    useCloudBackupStateStore.getState().setRecoveryProbeResult({
      checkKey: "alice@example.com:appdata",
      latestBackup: backup,
      backupCount: 1,
    });
    act(() => {
      emitSession(bobSession);
    });
    expect(useCloudBackupStateStore.getState().recoveryCheckKey).toBeNull();
    expect(listBackups).toHaveBeenCalledTimes(4);
    expect(getCloudBackupProps().backupList).toEqual([]);
    await act(async () => {
      bobListDeferred.resolve([bobBackup]);
      await flushMicrotasks();
    });
    expect(getCloudBackupProps().backupList).toEqual([bobBackup]);

    // スコープ喪失・ログアウトでも recoveryState がクリアされること
    useCloudBackupStateStore.getState().setRecoveryProbeResult({
      checkKey: "bob@example.com:appdata",
      latestBackup: bobBackup,
      backupCount: 1,
    });
    act(() => {
      emitSession({ ...bobSession, hasAppDataScope: false });
    });
    expect(useCloudBackupStateStore.getState().recoveryCheckKey).toBeNull();
    unmount();

    // 5. [P2] 遅延した初回マウント readerSettings / cloudBackupSettings 応答・拒否が復元後状態を上書きしないこと
    const initialReaderResolveDeferred = createDeferred<{
      readonly settings: ReaderSettings;
      readonly input: ReaderInputSettings;
    }>();
    const initialBackupResolveDeferred = createDeferred<CloudBackupSettings>();
    const restoredReaderBundle = {
      settings: {
        ...DEFAULT_READER_SETTINGS,
        readingDirection: "ltr" as const,
      },
      input: {
        ...DEFAULT_READER_INPUT_SETTINGS,
        volumeKeyPagingMode: "standard" as const,
      },
    };
    const restoredBackupSettings: CloudBackupSettings = {
      autoBackupEnabled: false,
      includeSecretWings: true,
      coverBackupEnabled: true,
      lastSuccessAt: 1_700_000_000_000,
      lastSuccessKind: "manual",
      lastSuccessByteSize: 512,
      lastSuccessContentHash: "c".repeat(64),
      lastSuccessCounts: backup.counts,
      lastCoverBackupAt: null,
      lastCoverBackupCount: null,
      lastCoverBackupBytes: null,
    };
    const seqReaderRepo = createMockReaderSettingsRepo({
      getDefaultSettingsBundle: vi
        .fn()
        .mockImplementationOnce(() => initialReaderResolveDeferred.promise)
        .mockResolvedValueOnce(restoredReaderBundle),
    });
    const seqBackupRepo = createMockCloudBackupSettingsRepo({
      getSettings: vi
        .fn()
        .mockImplementationOnce(() => initialBackupResolveDeferred.promise)
        .mockResolvedValueOnce(restoredBackupSettings),
    });
    vi.spyOn(
      cloudBackupRestoreModule,
      "runCloudBackupRestore",
    ).mockResolvedValue({
      counts: backup.counts,
      schemaVersion: 1,
      appVersion: backup.appVersion,
      kind: backup.kind,
      createdAt: backup.createdAt,
      byteSize: backup.byteSize,
      contentHash: backup.contentHash,
      durationMs: 3,
    });
    const seqAuthBridge = createMockGoogleAuthBridge({
      getCachedSession: vi.fn(() => aliceSession),
    });
    const seqAppDataClient = createMockDriveAppDataClient({
      listBackups: vi.fn(async () => [backup]),
    });

    const { unmount: uSeq1 } = await renderSettings({
      authBridge: seqAuthBridge,
      driveAppDataClient: seqAppDataClient,
      readerSettingsRepo: seqReaderRepo,
      cloudBackupSettingsRepo: seqBackupRepo,
    });
    act(() => {
      getCloudBackupProps().onSelectRestoreBackup(backup);
    });
    await act(async () => {
      getCloudBackupRestoreModalProps().onConfirm();
      await flushMicrotasks();
    });
    expect(getReaderDefaultSettingsProps().isLoading).toBe(false);
    expect(getCloudBackupProps().isLoadingSettings).toBe(false);
    expect(getReaderDefaultSettingsProps().settings.readingDirection).toBe(
      "ltr",
    );
    expect(getCloudBackupProps().autoBackupEnabled).toBe(false);

    // 遅延した初回マウント応答が後から resolve しても復元後状態を上書きしないこと
    await act(async () => {
      initialReaderResolveDeferred.resolve({
        settings: DEFAULT_READER_SETTINGS,
        input: DEFAULT_READER_INPUT_SETTINGS,
      });
      initialBackupResolveDeferred.resolve({
        autoBackupEnabled: true,
        includeSecretWings: false,
        coverBackupEnabled: true,
        lastSuccessAt: null,
        lastSuccessKind: null,
        lastSuccessByteSize: null,
        lastSuccessContentHash: null,
        lastSuccessCounts: null,
        lastCoverBackupAt: null,
        lastCoverBackupCount: null,
        lastCoverBackupBytes: null,
      });
      await flushMicrotasks();
    });
    expect(getReaderDefaultSettingsProps().settings.readingDirection).toBe(
      "ltr",
    );
    expect(getCloudBackupProps().autoBackupEnabled).toBe(false);
    expect(getCloudBackupProps().includeSecretWings).toBe(true);
    uSeq1();

    // 初回マウント読込が復元成功後に reject した場合もエラー表示しないこと
    const initialReaderRejectDeferred = createDeferred<never>();
    const initialBackupRejectDeferred = createDeferred<never>();
    const { unmount: uSeq2 } = await renderSettings({
      authBridge: seqAuthBridge,
      driveAppDataClient: seqAppDataClient,
      readerSettingsRepo: createMockReaderSettingsRepo({
        getDefaultSettingsBundle: vi
          .fn()
          .mockImplementationOnce(() => initialReaderRejectDeferred.promise)
          .mockResolvedValueOnce(restoredReaderBundle),
      }),
      cloudBackupSettingsRepo: createMockCloudBackupSettingsRepo({
        getSettings: vi
          .fn()
          .mockImplementationOnce(() => initialBackupRejectDeferred.promise)
          .mockResolvedValueOnce(restoredBackupSettings),
      }),
    });
    act(() => {
      getCloudBackupProps().onSelectRestoreBackup(backup);
    });
    await act(async () => {
      getCloudBackupRestoreModalProps().onConfirm();
      await flushMicrotasks();
    });
    await act(async () => {
      initialReaderRejectDeferred.reject(new Error("stale-reader-fail"));
      initialBackupRejectDeferred.reject(new Error("stale-backup-fail"));
      await flushMicrotasks();
    });
    expect(getReaderDefaultSettingsProps().errorMessage).toBeNull();
    expect(getCloudBackupProps().errorMessage).toBeNull();
    uSeq2();
  });

  it("R1-10: 復元完了後のrefreshStorageDiagnostics呼出へisStillActiveを渡さず、アンマウント後も最新化を継続すること", async () => {
    useStorageHealthStore.setState({ phase: "ready", healthKind: "healthy" });
    const backup = sampleRestoreBackup({ fileId: "bk-r1-10" });
    const runRestoreSpy = vi
      .spyOn(cloudBackupRestoreModule, "runCloudBackupRestore")
      .mockImplementationOnce(async (deps) => {
        await deps.refreshStorageDiagnostics();
        return {
          counts: backup.counts,
          schemaVersion: 1,
          appVersion: backup.appVersion,
          kind: backup.kind,
          createdAt: backup.createdAt,
          byteSize: backup.byteSize,
          contentHash: backup.contentHash,
          durationMs: 1,
        };
      });

    const authBridge = createMockGoogleAuthBridge({
      getCachedSession: vi.fn(() => ({
        email: "reader@example.com",
        accessToken: "ya29.full",
        expiresAt: Date.now() + 3_600_000,
        hasAppDataScope: true,
      })),
    });
    const appDataClient = createMockDriveAppDataClient({
      listBackups: vi.fn(async () => [backup]),
    });

    const { unmount } = await renderSettings({
      authBridge,
      driveAppDataClient: appDataClient,
    });
    refreshStorageDiagnosticsSpy.mockClear();

    act(() => {
      getCloudBackupProps().onSelectRestoreBackup(backup);
    });
    act(() => {
      getCloudBackupRestoreModalProps().onConfirm();
    });
    unmount();
    await act(async () => {
      await flushMicrotasks();
    });

    expect(runRestoreSpy).toHaveBeenCalledTimes(1);
    expect(refreshStorageDiagnosticsSpy).toHaveBeenCalledTimes(1);
    const callOptions = refreshStorageDiagnosticsSpy.mock.calls[0]?.[0];
    expect(callOptions?.isStillActive).toBeUndefined();
  });

  it("R1-11: storageHealthStore.phaseがinitializingの間はジャンプ案内を非表示にし復元選択・確定・手動バックアップを抑止すること", async () => {
    useStorageHealthStore.setState({
      phase: "initializing",
      healthKind: "healthy",
      counts: {
        activeRootCount: 0,
        activeSeriesCount: 0,
        activeVolumeCount: 0,
        cachedCoverCount: 0,
        zipIndexCacheCount: 0,
      },
    });
    const backup = sampleRestoreBackup({ fileId: "bk-r1-11" });
    const runRestoreSpy = vi.spyOn(
      cloudBackupRestoreModule,
      "runCloudBackupRestore",
    );
    const backupScheduler = createMockCloudBackupScheduler();
    const authBridge = createMockGoogleAuthBridge({
      getCachedSession: vi.fn(() => ({
        email: "reader@example.com",
        accessToken: "ya29.full",
        expiresAt: Date.now() + 3_600_000,
        hasAppDataScope: true,
      })),
    });
    const appDataClient = createMockDriveAppDataClient({
      listBackups: vi.fn(async () => [backup]),
    });

    const { unmount } = await renderSettings({
      authBridge,
      driveAppDataClient: appDataClient,
      cloudBackupScheduler: backupScheduler,
    });

    expect(getCloudBackupProps().storagePhase).toBe("initializing");
    expect(
      screen.queryByTestId("settings-backup-restore-jump-banner"),
    ).not.toBeInTheDocument();

    act(() => {
      getCloudBackupProps().onSelectRestoreBackup(backup);
      getCloudBackupProps().onRunManualBackup();
    });
    expect(getCloudBackupRestoreModalProps().target).toBeNull();
    expect(backupScheduler.runManualBackup).not.toHaveBeenCalled();

    // ready 時に開いた後、確定前に initializing へ戻った場合も確定を抑止すること
    act(() => {
      useStorageHealthStore.setState({ phase: "ready", healthKind: "healthy" });
    });
    act(() => {
      getCloudBackupProps().onSelectRestoreBackup(backup);
    });
    expect(getCloudBackupRestoreModalProps().target).toEqual(backup);
    act(() => {
      useStorageHealthStore.setState({
        phase: "initializing",
        healthKind: "healthy",
      });
    });
    await act(async () => {
      getCloudBackupRestoreModalProps().onConfirm();
      await flushMicrotasks();
    });
    expect(runRestoreSpy).not.toHaveBeenCalled();

    // ready になればジャンプ案内が表示されること
    act(() => {
      useStorageHealthStore.setState({ phase: "ready", healthKind: "healthy" });
    });
    expect(
      screen.getByTestId("settings-backup-restore-jump-banner"),
    ).toBeInTheDocument();
    expect(getCloudBackupProps().storagePhase).toBe("ready");
    unmount();
  });

  it("R1-12: 復元成功後に編集中館パネルとルート・リーダー既定設定の古いメッセージ/エラーをクリアすること", async () => {
    useStorageHealthStore.setState({ phase: "ready", healthKind: "healthy" });
    const root = createSampleRoot({ folderId: "folder-stale" });
    const backup = sampleRestoreBackup({ fileId: "bk-r1-12" });
    const syncRootsRepo = createMockSyncRootsRepo({
      listActive: vi.fn(async () => [root]),
    });
    const readerSettingsRepo = createMockReaderSettingsRepo({
      saveDefaultSettingsBundle: vi
        .fn()
        .mockResolvedValueOnce({
          settings: DEFAULT_READER_SETTINGS,
          input: DEFAULT_READER_INPUT_SETTINGS,
        })
        .mockRejectedValueOnce(new Error("save-fail")),
    });
    vi.spyOn(
      cloudBackupRestoreModule,
      "runCloudBackupRestore",
    ).mockResolvedValue({
      counts: backup.counts,
      schemaVersion: 1,
      appVersion: backup.appVersion,
      kind: backup.kind,
      createdAt: backup.createdAt,
      byteSize: backup.byteSize,
      contentHash: backup.contentHash,
      durationMs: 4,
    });
    const authBridge = createMockGoogleAuthBridge({
      getCachedSession: vi.fn(() => ({
        email: "reader@example.com",
        accessToken: "ya29.full",
        expiresAt: Date.now() + 3_600_000,
        hasAppDataScope: true,
      })),
    });

    const { unmount } = await renderSettings({
      authBridge,
      syncRootsRepo,
      readerSettingsRepo,
      driveAppDataClient: createMockDriveAppDataClient({
        listBackups: vi.fn(async () => [backup]),
      }),
    });

    // 館設定編集・ルートエラー・リーダー保存成功フィードバックを発生させる
    act(() => {
      getSyncRootsProps().onToggleWingEditor?.(root.folderId);
      getSyncRootsProps().onChangeFolderInput("root");
    });
    await act(async () => {
      getSyncRootsProps().onAddFolderByInput();
      await flushMicrotasks();
    });
    await act(async () => {
      getReaderDefaultSettingsProps().onSave();
      await flushMicrotasks();
    });
    expect(getSyncRootsProps().editingWingFolderId).toBe(root.folderId);
    expect(getSyncRootsProps().errorMessage).not.toBeNull();
    expect(getReaderDefaultSettingsProps().feedbackMessage).not.toBeNull();

    // 復元成功で feedback をクリア
    act(() => {
      getCloudBackupProps().onSelectRestoreBackup(backup);
    });
    await act(async () => {
      getCloudBackupRestoreModalProps().onConfirm();
      await flushMicrotasks();
    });
    expect(getSyncRootsProps().editingWingFolderId).toBeNull();
    expect(getSyncRootsProps().errorMessage).toBeNull();
    expect(getReaderDefaultSettingsProps().feedbackMessage).toBeNull();
    expect(getReaderDefaultSettingsProps().errorMessage).toBeNull();

    // リーダー保存エラーも復元成功でクリアされること
    await act(async () => {
      getReaderDefaultSettingsProps().onSave();
      await flushMicrotasks();
    });
    expect(getReaderDefaultSettingsProps().errorMessage).not.toBeNull();
    act(() => {
      getCloudBackupProps().onSelectRestoreBackup(backup);
    });
    await act(async () => {
      getCloudBackupRestoreModalProps().onConfirm();
      await flushMicrotasks();
    });
    expect(getReaderDefaultSettingsProps().errorMessage).toBeNull();
    unmount();
  });

  it("R1-13 & R1-03 UI連動: アカウント切替/サインイン/サインアウト時および空一覧取得時の通知・hydratedLastSuccess・clearLastSuccessガードを検証すること", async () => {
    const backup = sampleRestoreBackup({ fileId: "bk-r1-13" });
    const persistedSettings: CloudBackupSettings = {
      autoBackupEnabled: true,
      includeSecretWings: true,
      coverBackupEnabled: true,
      lastSuccessAt: 1_700_000_000_000,
      lastSuccessKind: "manual",
      lastSuccessByteSize: 1024,
      lastSuccessContentHash: "a".repeat(64),
      lastSuccessCounts: backup.counts,
      lastCoverBackupAt: null,
      lastCoverBackupCount: null,
      lastCoverBackupBytes: null,
    };

    // 1. 初回 null -> key（権限許可成功）ではフィードバックを保持し、その後のアカウント切替・サインアウト・サインインでクリアする
    const sessionListeners = new Set<AuthSessionListener>();
    let cachedSession: GoogleAuthSession | null = {
      email: "alice@example.com",
      accessToken: "ya29.alice-ro",
      expiresAt: Date.now() + 3_600_000,
      hasAppDataScope: false,
    };
    const emitSession = (next: GoogleAuthSession | null) => {
      cachedSession = next;
      for (const listener of [...sessionListeners]) {
        listener(next);
      }
    };
    const authBridge = createMockGoogleAuthBridge({
      getCachedSession: vi.fn(() => cachedSession),
      subscribeSession: vi.fn((listener) => {
        sessionListeners.add(listener);
        return () => {
          sessionListeners.delete(listener);
        };
      }),
      authorizeAppDataScope: vi.fn(async () => {
        cachedSession = {
          email: "alice@example.com",
          accessToken: "ya29.alice-full",
          expiresAt: Date.now() + 3_600_000,
          hasAppDataScope: true,
        };
        return cachedSession;
      }),
      signOut: vi.fn(async () => {
        cachedSession = null;
      }),
      signIn: vi.fn(async () => {
        cachedSession = {
          email: "carol@example.com",
          accessToken: "ya29.carol-ro",
          expiresAt: Date.now() + 3_600_000,
          hasAppDataScope: false,
        };
        return cachedSession;
      }),
    });

    const clearLastSuccess = vi.fn(async () => undefined);
    const schedulerSnapshotRef = {
      current: {
        ...createMockCloudBackupScheduler().getSnapshot(),
      },
    };
    const backupScheduler = createMockCloudBackupScheduler({
      getSnapshot: vi.fn(() => schedulerSnapshotRef.current),
      clearLastSuccess,
    });
    const listBackups = vi
      .fn<DriveAppDataClient["listBackups"]>()
      .mockResolvedValueOnce([backup])
      .mockResolvedValueOnce([backup])
      .mockResolvedValueOnce([backup]);
    const restoreDeferred = createDeferred<{
      readonly counts: CloudBackupMetadata["counts"];
      readonly schemaVersion: 1;
      readonly appVersion: string;
      readonly kind: CloudBackupMetadata["kind"];
      readonly createdAt: number;
      readonly byteSize: number;
      readonly contentHash: string;
      readonly durationMs: number;
    }>();
    vi.spyOn(
      cloudBackupRestoreModule,
      "runCloudBackupRestore",
    ).mockImplementationOnce(() => restoreDeferred.promise);

    useStorageHealthStore.setState({ phase: "ready", healthKind: "healthy" });
    const { unmount: u1 } = await renderSettings({
      authBridge,
      driveAppDataClient: createMockDriveAppDataClient({ listBackups }),
      cloudBackupScheduler: backupScheduler,
      cloudBackupSettingsRepo: createMockCloudBackupSettingsRepo({
        getSettings: vi.fn(async () => persistedSettings),
      }),
    });

    expect(getCloudBackupProps().lastSuccess?.at).toBe(1_700_000_000_000);

    // null -> alice:appdata（権限許可）ではフィードバック・lastSuccessを保持
    await act(async () => {
      getCloudBackupProps().onAuthorizeAppDataScope();
      await flushMicrotasks();
    });
    expect(getCloudBackupProps().feedbackMessage).toBe(
      "バックアップ権限を許可しました。",
    );
    expect(getCloudBackupProps().lastSuccess?.at).toBe(1_700_000_000_000);

    // 復元実行中のアカウント切替ではフィードバック・lastSuccess・restoreTargetを消さない
    act(() => {
      getCloudBackupProps().onSelectRestoreBackup(backup);
    });
    act(() => {
      getCloudBackupRestoreModalProps().onConfirm();
    });
    act(() => {
      emitSession({
        email: "bob@example.com",
        accessToken: "ya29.bob-full",
        expiresAt: Date.now() + 3_600_000,
        hasAppDataScope: true,
      });
    });
    expect(getCloudBackupRestoreModalProps().target).toEqual(backup);
    expect(getCloudBackupProps().lastSuccess?.at).toBe(1_700_000_000_000);

    // 復元失敗後、復元中に発生したアカウント切替のリセットが遅延実行されて通知・hydratedBackupLastSuccessをクリア
    await act(async () => {
      restoreDeferred.reject(new CloudBackupError("NOT_FOUND", "missing"));
      await flushMicrotasks();
    });
    expect(getCloudBackupProps().errorMessage).toBeNull();
    expect(getCloudBackupProps().feedbackMessage).toBeNull();
    expect(getCloudBackupProps().lastSuccess).toBeNull();

    // 非復元中のアカウント切替で通知とhydratedBackupLastSuccessをクリア
    act(() => {
      emitSession({
        email: "alice2@example.com",
        accessToken: "ya29.alice2-full",
        expiresAt: Date.now() + 3_600_000,
        hasAppDataScope: true,
      });
    });
    expect(getCloudBackupProps().feedbackMessage).toBeNull();
    expect(getCloudBackupProps().errorMessage).toBeNull();
    expect(getCloudBackupProps().lastSuccess).toBeNull();

    // handleSignOut 成功時に通知とhydratedBackupLastSuccessをクリア
    await act(async () => {
      getAccountProps().onSignOut();
      await flushMicrotasks();
    });
    expect(getCloudBackupProps().feedbackMessage).toBeNull();
    expect(getCloudBackupProps().errorMessage).toBeNull();
    expect(getCloudBackupProps().lastSuccess).toBeNull();

    // handleSignIn 成功時にも通知とhydratedBackupLastSuccessをクリア
    await act(async () => {
      getAccountProps().onSignIn();
      await flushMicrotasks();
    });
    expect(getCloudBackupProps().feedbackMessage).toBeNull();
    expect(getCloudBackupProps().errorMessage).toBeNull();
    expect(getCloudBackupProps().lastSuccess).toBeNull();
    u1();

    // 2. loadBackupList() が [] を返したときの clearLastSuccess 実行・ガード・失敗warnログ
    const emptyListDeferred1 = createDeferred<readonly CloudBackupMetadata[]>();
    const emptyListDeferred2 = createDeferred<readonly CloudBackupMetadata[]>();
    const emptyListDeferred3 = createDeferred<readonly CloudBackupMetadata[]>();
    const emptyListDeferred4 = createDeferred<readonly CloudBackupMetadata[]>();
    const emptyListDeferred5 = createDeferred<readonly CloudBackupMetadata[]>();
    const raceClient = createMockDriveAppDataClient({
      listBackups: vi
        .fn<DriveAppDataClient["listBackups"]>()
        .mockImplementationOnce(() => emptyListDeferred1.promise)
        .mockImplementationOnce(() => emptyListDeferred2.promise)
        .mockImplementationOnce(() => emptyListDeferred3.promise)
        .mockImplementationOnce(() => emptyListDeferred4.promise)
        .mockImplementationOnce(() => emptyListDeferred5.promise),
    });
    const clearMock = vi
      .fn<() => Promise<void>>()
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error("clear-secret-error"));
    const snapRef = {
      current: {
        ...createMockCloudBackupScheduler().getSnapshot(),
      },
    };
    const raceScheduler = createMockCloudBackupScheduler({
      getSnapshot: vi.fn(() => snapRef.current),
      clearLastSuccess: clearMock,
      runManualBackup: vi.fn(async () => {
        await new Promise(() => undefined);
        return { status: "aborted" as const };
      }),
    });
    const linkedBridge = createMockGoogleAuthBridge({
      getCachedSession: vi.fn(() => ({
        email: "alice@example.com",
        accessToken: "ya29.full",
        expiresAt: Date.now() + 3_600_000,
        hasAppDataScope: true,
      })),
    });
    useStorageHealthStore.setState({
      phase: "ready",
      healthKind: "healthy",
      counts: {
        activeRootCount: 1,
        activeSeriesCount: 1,
        activeVolumeCount: 1,
        cachedCoverCount: 0,
        zipIndexCacheCount: 0,
      },
    });
    const { unmount: u2 } = await renderSettings({
      authBridge: linkedBridge,
      driveAppDataClient: raceClient,
      cloudBackupScheduler: raceScheduler,
      cloudBackupSettingsRepo: createMockCloudBackupSettingsRepo({
        getSettings: vi.fn(async () => persistedSettings),
      }),
    });

    // (a) 正常に [] が返り非実行中・lastSuccessAt未変化・hydratedLastSuccess非null → clearLastSuccess呼出 & UIクリア
    await act(async () => {
      emptyListDeferred1.resolve([]);
      await flushMicrotasks();
    });
    expect(clearMock).toHaveBeenCalledTimes(1);
    expect(clearMock).toHaveBeenNthCalledWith(1, { onlyIfIdle: true });
    expect(getCloudBackupProps().lastSuccess).toBeNull();

    // (b) 既存lastSuccessがnullのときはclearLastSuccessを呼ばない
    act(() => {
      getCloudBackupProps().onRefreshBackupList();
    });
    await act(async () => {
      emptyListDeferred2.resolve([]);
      await flushMicrotasks();
    });
    expect(clearMock).toHaveBeenCalledTimes(1);

    // (c) listBackups中にschedulerがrunningへ遷移したときはclearLastSuccessを呼ばない
    snapRef.current = {
      ...snapRef.current,
      lastSuccessAt: 1_700_000_111_000,
      phase: "idle",
    };
    act(() => {
      getCloudBackupProps().onRefreshBackupList();
    });
    snapRef.current = {
      ...snapRef.current,
      phase: "running",
    };
    await act(async () => {
      emptyListDeferred3.resolve([]);
      await flushMicrotasks();
    });
    expect(clearMock).toHaveBeenCalledTimes(1);

    // (d) listBackups中にlastSuccessAtが変化（他ジョブ成功）したときはclearLastSuccessを呼ばない
    snapRef.current = {
      ...snapRef.current,
      phase: "idle",
      lastSuccessAt: 1_700_000_111_000,
    };
    act(() => {
      getCloudBackupProps().onRefreshBackupList();
    });
    snapRef.current = {
      ...snapRef.current,
      lastSuccessAt: 1_700_000_222_000,
    };
    await act(async () => {
      emptyListDeferred4.resolve([]);
      await flushMicrotasks();
    });
    expect(clearMock).toHaveBeenCalledTimes(1);

    // (e) clearLastSuccess失敗時は非機密warnログ（reason=clear-baseline-failed）を記録し安全継続
    act(() => {
      getCloudBackupProps().onRefreshBackupList();
    });
    await act(async () => {
      emptyListDeferred5.resolve([]);
      await flushMicrotasks();
    });
    expect(clearMock).toHaveBeenCalledTimes(2);
    expect(clearMock).toHaveBeenNthCalledWith(2, { onlyIfIdle: true });
    expect(
      diagnosticLogger
        .getEntries()
        .some(
          (entry) =>
            entry.level === "warn" &&
            entry.scope === "backup" &&
            entry.detail === "reason=clear-baseline-failed" &&
            !JSON.stringify(entry).includes("clear-secret-error"),
        ),
    ).toBe(true);
    u2();
  });

  it("R1-19: SCR-04の3セクション（ReaderDefaultSettings/GoogleAccount/DriveSyncRoots）間で相互排他制御が機能すること", async () => {
    const saveToggleDeferred = createDeferred<CloudBackupSettings>();
    const signInDeferred = createDeferred<GoogleAuthSession>();
    const root = createSampleRoot({ folderId: "folder-mutex" });

    const authBridge = createMockGoogleAuthBridge({
      getCachedSession: vi.fn(() => null),
      signIn: vi.fn(() => signInDeferred.promise),
    });
    const syncRootsRepo = createMockSyncRootsRepo({
      listActive: vi.fn(async () => [root]),
    });
    const readerSettingsRepo = createMockReaderSettingsRepo();
    const cloudBackupSettingsRepo = createMockCloudBackupSettingsRepo({
      setAutoBackupEnabled: vi.fn(() => saveToggleDeferred.promise),
    });

    const { unmount } = await renderSettings({
      authBridge,
      syncRootsRepo,
      readerSettingsRepo,
      cloudBackupSettingsRepo,
    });

    // 1. バックアップ設定保存中: ReaderDefaultSettings・GoogleAccount(signIn)・DriveSyncRoots の全操作を抑止
    act(() => {
      getCloudBackupProps().onToggleAutoBackup(false);
    });
    expect(getReaderDefaultSettingsProps().isBackBlocked).toBe(true);
    expect(getAccountProps().isBackBlocked).toBe(true);
    expect(getSyncRootsProps().isSavingCloudBackupSettings).toBe(true);

    await act(async () => {
      getReaderDefaultSettingsProps().onChangeSettings({
        ...DEFAULT_READER_SETTINGS,
        readingDirection: "ltr",
      });
      getReaderDefaultSettingsProps().onSave();
      getAccountProps().onSignIn();
      getSyncRootsProps().onToggleRootEnabled(root.folderId, false);
      await flushMicrotasks();
    });
    expect(getReaderDefaultSettingsProps().settings.readingDirection).toBe(
      "rtl",
    );
    expect(readerSettingsRepo.saveDefaultSettingsBundle).not.toHaveBeenCalled();
    expect(authBridge.signIn).not.toHaveBeenCalled();
    expect(syncRootsRepo.setEnabled).not.toHaveBeenCalled();

    await act(async () => {
      saveToggleDeferred.resolve({
        autoBackupEnabled: false,
        includeSecretWings: true,
        coverBackupEnabled: true,
        lastSuccessAt: null,
        lastSuccessKind: null,
        lastSuccessByteSize: null,
        lastSuccessContentHash: null,
        lastSuccessCounts: null,
        lastCoverBackupAt: null,
        lastCoverBackupCount: null,
        lastCoverBackupBytes: null,
      });
      await flushMicrotasks();
    });
    expect(getSyncRootsProps().isSavingCloudBackupSettings).toBe(false);
    expect(getReaderDefaultSettingsProps().isBackBlocked).toBe(false);

    // 2. サインイン中 (isAuthBusy): DriveSyncRoots へ伝播しルート変更を抑止
    act(() => {
      getAccountProps().onSignIn();
    });
    expect(getSyncRootsProps().isAuthBusy).toBe(true);
    await act(async () => {
      getSyncRootsProps().onToggleRootEnabled(root.folderId, false);
      await flushMicrotasks();
    });
    expect(syncRootsRepo.setEnabled).not.toHaveBeenCalled();

    await act(async () => {
      signInDeferred.resolve({
        email: "reader@example.com",
        accessToken: "ya29.ok",
        expiresAt: Date.now() + 3_600_000,
        hasAppDataScope: false,
      });
      await flushMicrotasks();
    });
    expect(getSyncRootsProps().isAuthBusy).toBe(false);
    unmount();
  });

  it("R1-20: 遅延listBackupsとinitializing->ready遷移下で安定フォーカスを維持しジャンプバナー挿入後にscrollIntoViewを再適用すること、および未許可時は即時適用すること", async () => {
    const scrollIntoViewMock = vi.fn();
    Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
      configurable: true,
      value: scrollIntoViewMock,
    });
    const backup = sampleRestoreBackup({ fileId: "bk-r1-20" });
    const listDeferred = createDeferred<readonly CloudBackupMetadata[]>();
    const sectionEl = document.createElement("section");
    sectionEl.tabIndex = -1;
    document.body.append(sectionEl);
    const focusSpy = vi.spyOn(sectionEl, "focus");
    cloudBackupSpy.mockImplementation((props) => {
      if (props.sectionRef) {
        props.sectionRef.current = sectionEl;
      }
      return null;
    });

    // 1. 連携済み・権限許可済・遅延 listBackups・initializing -> ready（ジャンプバナー挿入）
    useStorageHealthStore.setState({
      phase: "initializing",
      healthKind: "healthy",
      counts: {
        activeRootCount: 0,
        activeSeriesCount: 0,
        activeVolumeCount: 0,
        cachedCoverCount: 0,
        zipIndexCacheCount: 0,
      },
    });
    useSettingsNavigationIntentStore
      .getState()
      .setPendingSection("cloud-backup");
    const fullAuthBridge = createMockGoogleAuthBridge({
      getCachedSession: vi.fn(() => ({
        email: "reader@example.com",
        accessToken: "ya29.full",
        expiresAt: Date.now() + 3_600_000,
        hasAppDataScope: true,
      })),
    });
    const { unmount: u1 } = await renderSettings({
      authBridge: fullAuthBridge,
      driveAppDataClient: createMockDriveAppDataClient({
        listBackups: vi.fn(() => listDeferred.promise),
      }),
    });

    // listBackups 待機中もフォーカスは sectionEl（document.body ではない）
    expect(document.activeElement).toBe(sectionEl);
    expect(scrollIntoViewMock).toHaveBeenCalledTimes(1);
    expect(focusSpy).toHaveBeenCalledWith({ preventScroll: true });

    // listBackups 解決後、まだ initializing のため再適用待機
    await act(async () => {
      listDeferred.resolve([backup]);
      await flushMicrotasks();
    });
    expect(
      screen.queryByTestId("settings-backup-restore-jump-banner"),
    ).not.toBeInTheDocument();
    expect(scrollIntoViewMock).toHaveBeenCalledTimes(1);

    // storagePhase が ready になりジャンプバナーが挿入された直後に位置・フォーカスを再適用
    act(() => {
      useStorageHealthStore.setState({
        phase: "ready",
        healthKind: "empty-while-linked",
        counts: {
          activeRootCount: 0,
          activeSeriesCount: 0,
          activeVolumeCount: 0,
          cachedCoverCount: 0,
          zipIndexCacheCount: 0,
        },
      });
    });
    expect(
      screen.getByTestId("settings-backup-restore-jump-banner"),
    ).toBeInTheDocument();
    expect(scrollIntoViewMock).toHaveBeenCalledTimes(2);
    expect(document.activeElement).toBe(sectionEl);
    u1();

    // 2. drive.appdata 未許可で loadBackupList() が走らない場合は initializing 中でも即時 1 回適用
    scrollIntoViewMock.mockClear();
    focusSpy.mockClear();
    useStorageHealthStore.setState({
      phase: "initializing",
      healthKind: "healthy",
    });
    useSettingsNavigationIntentStore
      .getState()
      .setPendingSection("cloud-backup");
    const readonlyAuthBridge = createMockGoogleAuthBridge({
      getCachedSession: vi.fn(() => ({
        email: "reader@example.com",
        accessToken: "ya29.ro",
        expiresAt: Date.now() + 3_600_000,
        hasAppDataScope: false,
      })),
    });
    const { unmount: u2 } = await renderSettings({
      authBridge: readonlyAuthBridge,
    });
    expect(scrollIntoViewMock).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(sectionEl);
    act(() => {
      useStorageHealthStore.setState({ phase: "ready", healthKind: "healthy" });
    });
    expect(scrollIntoViewMock).toHaveBeenCalledTimes(1);
    u2();
    sectionEl.remove();
  });

  it("Round2 [P1][P2][P3]: 手動バックアップ直後の空リスト結果整合性保護・先行空リスト時のgetSettings後発クリア・readonly切替クリア・収束時モーダル展開中再適用スキップを検証すること", async () => {
    const backup = sampleRestoreBackup({ fileId: "bk-r2" });
    const persistedSettings: CloudBackupSettings = {
      autoBackupEnabled: true,
      includeSecretWings: true,
      coverBackupEnabled: true,
      lastSuccessAt: 1_700_000_000_000,
      lastSuccessKind: "manual",
      lastSuccessByteSize: 1024,
      lastSuccessContentHash: "a".repeat(64),
      lastSuccessCounts: backup.counts,
      lastCoverBackupAt: null,
      lastCoverBackupCount: null,
      lastCoverBackupBytes: null,
    };

    // 1. [P1] 手動バックアップ成功直後の listBackups() が結果整合性で [] を返しても clearLastSuccess を呼ばず lastSuccess を維持すること
    const clearMock1 = vi.fn<CloudBackupScheduler["clearLastSuccess"]>(
      async () => undefined,
    );
    const listBackups1 = vi
      .fn<DriveAppDataClient["listBackups"]>()
      .mockResolvedValueOnce([backup])
      .mockResolvedValueOnce([]);
    const manualScheduler = createMockCloudBackupScheduler({
      clearLastSuccess: clearMock1,
      runManualBackup: vi.fn(async () => ({
        status: "uploaded" as const,
        metadata: {
          ...backup,
          createdAt: 1_700_000_555_000,
        },
      })),
    });
    useStorageHealthStore.setState({
      phase: "ready",
      healthKind: "healthy",
      counts: {
        activeRootCount: 1,
        activeSeriesCount: 1,
        activeVolumeCount: 1,
        cachedCoverCount: 0,
        zipIndexCacheCount: 0,
      },
    });
    const fullBridge = createMockGoogleAuthBridge({
      getCachedSession: vi.fn(() => ({
        email: "alice@example.com",
        accessToken: "ya29.full",
        expiresAt: Date.now() + 3_600_000,
        hasAppDataScope: true,
      })),
    });
    const { unmount: u1 } = await renderSettings({
      authBridge: fullBridge,
      driveAppDataClient: createMockDriveAppDataClient({
        listBackups: listBackups1,
      }),
      cloudBackupScheduler: manualScheduler,
    });
    await act(async () => {
      getCloudBackupProps().onRunManualBackup();
      await flushMicrotasks();
    });
    expect(listBackups1).toHaveBeenCalledTimes(2);
    expect(clearMock1).not.toHaveBeenCalled();
    expect(getCloudBackupProps().lastSuccess?.at).toBe(1_700_000_555_000);
    u1();

    // 2. [P2] loadBackupList() が [] で先行解決した後から getSettings() が古い lastSuccess を返した場合、偽陽性表示を出さず clearLastSuccess({ onlyIfIdle: true }) を呼ぶこと
    const settingsDeferred = createDeferred<CloudBackupSettings>();
    const clearMock2 = vi.fn<CloudBackupScheduler["clearLastSuccess"]>(
      async () => undefined,
    );
    const { unmount: u2 } = await renderSettings({
      authBridge: fullBridge,
      driveAppDataClient: createMockDriveAppDataClient({
        listBackups: vi.fn(async () => []),
      }),
      cloudBackupScheduler: createMockCloudBackupScheduler({
        clearLastSuccess: clearMock2,
      }),
      cloudBackupSettingsRepo: createMockCloudBackupSettingsRepo({
        getSettings: vi.fn(() => settingsDeferred.promise),
      }),
    });
    expect(clearMock2).not.toHaveBeenCalled();
    await act(async () => {
      settingsDeferred.resolve(persistedSettings);
      await flushMicrotasks();
    });
    expect(clearMock2).toHaveBeenCalledTimes(1);
    expect(clearMock2).toHaveBeenCalledWith({ onlyIfIdle: true });
    expect(getCloudBackupProps().lastSuccess).toBeNull();
    u2();

    // 3. [P2] drive.readonly（backupListAccountKey === null）からのサインアウト・別アカウント直接切替でも hydratedBackupLastSuccess と通知がクリアされること
    const roListeners = new Set<AuthSessionListener>();
    const emitRoSession = (next: GoogleAuthSession | null) => {
      for (const listener of [...roListeners]) {
        listener(next);
      }
    };
    const roBridge = createMockGoogleAuthBridge({
      getCachedSession: vi.fn(() => ({
        email: "alice@example.com",
        accessToken: "ya29.ro",
        expiresAt: Date.now() + 3_600_000,
        hasAppDataScope: false,
      })),
      subscribeSession: vi.fn((listener) => {
        roListeners.add(listener);
        return () => {
          roListeners.delete(listener);
        };
      }),
    });
    const { unmount: u3 } = await renderSettings({
      authBridge: roBridge,
      cloudBackupSettingsRepo: createMockCloudBackupSettingsRepo({
        getSettings: vi.fn(async () => persistedSettings),
      }),
    });
    expect(getCloudBackupProps().lastSuccess?.at).toBe(1_700_000_000_000);
    act(() => {
      emitRoSession({
        email: "bob@example.com",
        accessToken: "ya29.bob-ro",
        expiresAt: Date.now() + 3_600_000,
        hasAppDataScope: false,
      });
    });
    expect(getCloudBackupProps().lastSuccess).toBeNull();
    act(() => {
      emitRoSession(null);
    });
    expect(getCloudBackupProps().lastSuccess).toBeNull();
    u3();

    // 4. [P3] 収束時にモーダル展開中の場合は遅延 scrollToCloudBackupSection() の再適用をスキップすること
    const scrollIntoViewMock = vi.fn();
    Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
      configurable: true,
      value: scrollIntoViewMock,
    });
    const listDeferred = createDeferred<readonly CloudBackupMetadata[]>();
    const sectionEl = document.createElement("section");
    sectionEl.tabIndex = -1;
    document.body.append(sectionEl);
    cloudBackupSpy.mockImplementation((props) => {
      if (props.sectionRef) {
        props.sectionRef.current = sectionEl;
      }
      return null;
    });
    useStorageHealthStore.setState({
      phase: "initializing",
      healthKind: "healthy",
    });
    useSettingsNavigationIntentStore
      .getState()
      .setPendingSection("cloud-backup");
    const { unmount: u4 } = await renderSettings({
      authBridge: fullBridge,
      driveAppDataClient: createMockDriveAppDataClient({
        listBackups: vi.fn(() => listDeferred.promise),
      }),
    });
    expect(scrollIntoViewMock).toHaveBeenCalledTimes(1);
    act(() => {
      useStorageHealthStore.setState({ phase: "ready", healthKind: "healthy" });
    });
    act(() => {
      getCloudBackupProps().onSelectRestoreBackup(backup);
    });
    await act(async () => {
      listDeferred.resolve([backup]);
      await flushMicrotasks();
    });
    expect(getCloudBackupRestoreModalProps().target).toEqual(backup);
    expect(scrollIntoViewMock).toHaveBeenCalledTimes(1);
    u4();
    sectionEl.remove();
  });

  it("表紙バックアップ新規Storybookストーリー（CoverBackupRestoringAndSyncing・CoverBackupDeleteModalOpen）とConnectedWithRootsのProps・inert・ref配線を検証すること (AC-ST-07, AC-ST-25, AC-ST-27)", async () => {
    const { unmount: uConnected } = await renderAndFlush(
      <ConnectedWithRoots />,
    );
    expect(getCloudBackupProps().coverBackupEnabled).toBe(true);
    expect(getCloudBackupProps().coverBackupState).toMatchObject({
      phase: "idle",
      syncedCoverCount: 40,
      syncedTotalBytes: 2_621_440,
    });
    expect(getCloudBackupProps().deleteCoverBackupButtonRef).toBeDefined();
    expect(getCoverBackupDeleteModalProps().fallbackFocusRefs).toEqual([
      getCloudBackupProps().deleteCoverBackupButtonRef,
    ]);
    uConnected();

    const { unmount: uRestoring } = await renderAndFlush(
      <CoverBackupRestoringAndSyncing />,
    );
    expect(getHeaderProps().isBackBlocked).toBe(false);
    expect(getCoverExtractionProps().extractionState.pauseReasons).toEqual([
      "cover-restore",
    ]);
    expect(getCloudBackupProps().coverBackupState).toMatchObject({
      phase: "restoring",
      processedCount: 16,
      totalCount: 48,
      pendingRestore: true,
    });
    expect(getCloudBackupProps().coverBackupFeedbackMessage).toContain(
      "表紙復元を開始",
    );
    expect(screen.getByTestId("settings-main-content")).not.toHaveAttribute(
      "inert",
    );
    uRestoring();

    const { unmount: uDeleteModal } = await renderAndFlush(
      <CoverBackupDeleteModalOpen />,
    );
    expect(screen.getByTestId("settings-main-content")).toHaveAttribute(
      "inert",
    );
    expect(getCoverBackupDeleteModalProps()).toMatchObject({
      isOpen: true,
      syncedCoverCount: 40,
      syncedTotalBytes: 2_621_440,
      isDeleting: false,
    });
    uDeleteModal();
  });

  it("表紙バックアップ設定の水和・useCoverBackupStateStore購読・coverBackupEnabled/includeSecretWingsトグル保存とnotifyCoversChanged連携を検証すること (AC-ST-25, AC-ST-28)", async () => {
    const coverBackupScheduler = createMockCoverBackupScheduler();
    const cloudBackupScheduler = createMockCloudBackupScheduler();
    const toggleDeferred = createDeferred<CloudBackupSettings>();
    const persisted: CloudBackupSettings = {
      autoBackupEnabled: true,
      includeSecretWings: true,
      coverBackupEnabled: false,
      lastSuccessAt: null,
      lastSuccessKind: null,
      lastSuccessByteSize: null,
      lastSuccessContentHash: null,
      lastSuccessCounts: null,
      lastCoverBackupAt: 1_764_073_800_000,
      lastCoverBackupCount: 25,
      lastCoverBackupBytes: 1_048_576,
    };
    const settingsRepo = createMockCloudBackupSettingsRepo({
      getSettings: vi.fn(async () => persisted),
      setCoverBackupEnabled: vi
        .fn()
        .mockImplementationOnce(() => toggleDeferred.promise)
        .mockResolvedValueOnce({ ...persisted, coverBackupEnabled: false })
        .mockRejectedValueOnce(new Error("save-cover-toggle-fail")),
      setIncludeSecretWings: vi.fn(async (enabled) => ({
        ...persisted,
        includeSecretWings: enabled,
      })),
    });

    const backBlockedHistory: boolean[] = [];
    const { unmount } = await renderSettings({
      cloudBackupSettingsRepo: settingsRepo,
      cloudBackupScheduler,
      coverBackupScheduler,
      routerProbe: (blocked) => {
        backBlockedHistory.push(blocked);
      },
    });

    // 初回水和: ストア未水和時は cloudBackupSettingsRepo の lastCoverBackup* と coverBackupEnabled を反映
    expect(getCloudBackupProps().coverBackupEnabled).toBe(false);
    expect(getCloudBackupProps().coverBackupState).toMatchObject({
      lastSuccessAt: 1_764_073_800_000,
      syncedCoverCount: 25,
      syncedTotalBytes: 1_048_576,
    });

    // ストアが更新された場合はストア値を優先反映すること
    act(() => {
      useCoverBackupStateStore.getState().applySnapshot({
        ...INITIAL_COVER_BACKUP_SNAPSHOT,
        phase: "idle",
        lastSuccessAt: 1_764_077_400_000,
        syncedCoverCount: 60,
        syncedTotalBytes: 3_145_728,
      });
    });
    expect(getCloudBackupProps().coverBackupState).toMatchObject({
      lastSuccessAt: 1_764_077_400_000,
      syncedCoverCount: 60,
      syncedTotalBytes: 3_145_728,
    });

    // coverBackupEnabled OFF -> ON: 保存中は Priority 1 isBackBlocked=true、成功時に notifyCoversChanged() 発火
    act(() => {
      getCloudBackupProps().onToggleCoverBackup(true);
    });
    expect(getHeaderProps().isBackBlocked).toBe(true);
    expect(backBlockedHistory.at(-1)).toBe(true);
    expect(getCloudBackupProps().coverBackupEnabled).toBe(true);

    await act(async () => {
      toggleDeferred.resolve({ ...persisted, coverBackupEnabled: true });
      await flushMicrotasks();
    });
    expect(getHeaderProps().isBackBlocked).toBe(false);
    expect(settingsRepo.setCoverBackupEnabled).toHaveBeenCalledWith(true);
    expect(coverBackupScheduler.notifyCoversChanged).toHaveBeenCalledTimes(1);

    // coverBackupEnabled ON -> OFF: notifyCoversChanged() は発火しない
    await act(async () => {
      getCloudBackupProps().onToggleCoverBackup(false);
      await flushMicrotasks();
    });
    expect(getCloudBackupProps().coverBackupEnabled).toBe(false);
    expect(coverBackupScheduler.notifyCoversChanged).toHaveBeenCalledTimes(1);

    // 保存失敗時はロールバックし coverBackupErrorMessage を表示
    await act(async () => {
      getCloudBackupProps().onToggleCoverBackup(true);
      await flushMicrotasks();
    });
    expect(getCloudBackupProps().coverBackupEnabled).toBe(false);
    expect(getCloudBackupProps().coverBackupErrorMessage).toContain(
      "バックアップ設定の保存に失敗しました",
    );

    // includeSecretWings ON -> OFF 変更保存時に coverBackupScheduler.notifyCoversChanged() も通知すること (AC-ST-28)
    await act(async () => {
      getCloudBackupProps().onToggleIncludeSecretWings(false);
      await flushMicrotasks();
    });
    expect(settingsRepo.setIncludeSecretWings).toHaveBeenCalledWith(false);
    expect(cloudBackupScheduler.notifyDataChanged).toHaveBeenCalledTimes(1);
    expect(coverBackupScheduler.notifyCoversChanged).toHaveBeenCalledTimes(2);
    unmount();
  });

  it("手動表紙バックアップ・手動表紙復元・中止/スキップが非ブロッキング（isBackBlocked=false）で動作し状態遷移とエラーガードを処理すること (AC-ST-06, AC-ST-26)", async () => {
    useStorageHealthStore.setState({
      phase: "ready",
      healthKind: "healthy",
      counts: {
        activeRootCount: 1,
        activeSeriesCount: 5,
        activeVolumeCount: 10,
        cachedCoverCount: 8,
        zipIndexCacheCount: 2,
      },
    });
    const authBridge = createMockGoogleAuthBridge({
      getCachedSession: vi.fn(() => ({
        email: "reader@example.com",
        accessToken: "ya29.full",
        expiresAt: Date.now() + 3_600_000,
        hasAppDataScope: true,
      })),
    });
    const cancelDeferred = createDeferred<void>();
    const coverBackupScheduler = createMockCoverBackupScheduler({
      cancelActiveOperation: vi
        .fn()
        .mockImplementationOnce(() => cancelDeferred.promise)
        .mockResolvedValueOnce(undefined)
        .mockRejectedValueOnce(new Error("cancel-failed")),
    });

    let latestBackBlocked = false;
    const { unmount } = await renderSettings({
      authBridge,
      coverBackupScheduler,
      routerProbe: (blocked) => {
        latestBackBlocked = blocked;
      },
    });

    // 1. 手動表紙バックアップ（非ブロッキング）
    act(() => {
      getCloudBackupProps().onStartManualCoverBackup();
    });
    expect(coverBackupScheduler.startManualUpload).toHaveBeenCalledTimes(1);
    expect(getHeaderProps().isBackBlocked).toBe(false);
    expect(latestBackBlocked).toBe(false);
    expect(getCloudBackupProps().coverBackupFeedbackMessage).toContain(
      "表紙のバックアップを開始しました",
    );

    // 進行中（uploading）は再発火をガードし、自然完了（uploading -> idle）で完了フィードバック表示
    act(() => {
      useCoverBackupStateStore.getState().applySnapshot({
        ...INITIAL_COVER_BACKUP_SNAPSHOT,
        phase: "uploading",
        mode: "manual",
        processedCount: 4,
        totalCount: 10,
      });
    });
    act(() => {
      getCloudBackupProps().onStartManualCoverBackup();
      getCloudBackupProps().onStartManualCoverRestore();
    });
    expect(coverBackupScheduler.startManualUpload).toHaveBeenCalledTimes(1);
    expect(coverBackupScheduler.startManualRestore).toHaveBeenCalledTimes(0);

    act(() => {
      useCoverBackupStateStore.getState().applySnapshot({
        ...INITIAL_COVER_BACKUP_SNAPSHOT,
        phase: "idle",
        lastSuccessAt: 1_764_073_800_000,
        syncedCoverCount: 10,
        syncedTotalBytes: 512_000,
      });
    });
    expect(getCloudBackupProps().coverBackupFeedbackMessage).toBe(
      "表紙のバックアップが完了しました。",
    );

    // 2. 手動表紙復元（非ブロッキング）と自然完了（restoring -> idle）
    act(() => {
      getCloudBackupProps().onStartManualCoverRestore();
    });
    expect(coverBackupScheduler.startManualRestore).toHaveBeenCalledTimes(1);
    expect(getHeaderProps().isBackBlocked).toBe(false);
    expect(getCloudBackupProps().coverBackupFeedbackMessage).toContain(
      "表紙復元を開始しました",
    );

    act(() => {
      useCoverBackupStateStore.getState().applySnapshot({
        ...INITIAL_COVER_BACKUP_SNAPSHOT,
        phase: "restoring",
        mode: "manual",
        processedCount: 5,
        totalCount: 10,
        pendingRestore: true,
      });
    });
    act(() => {
      useCoverBackupStateStore.getState().applySnapshot({
        ...INITIAL_COVER_BACKUP_SNAPSHOT,
        phase: "idle",
        pendingRestore: false,
      });
    });
    expect(getCloudBackupProps().coverBackupFeedbackMessage).toBe(
      "クラウドからの表紙復元が完了しました。",
    );

    // 3. アップロード中止（cancelActiveOperation）は二重押下を抑止し、完了フィードバック上書きを防ぐ
    act(() => {
      useCoverBackupStateStore.getState().applySnapshot({
        ...INITIAL_COVER_BACKUP_SNAPSHOT,
        phase: "uploading",
        mode: "manual",
        processedCount: 2,
        totalCount: 10,
      });
    });
    act(() => {
      getCloudBackupProps().onCancelCoverBackupOperation();
      getCloudBackupProps().onCancelCoverBackupOperation();
    });
    expect(coverBackupScheduler.cancelActiveOperation).toHaveBeenCalledTimes(1);
    expect(getHeaderProps().isBackBlocked).toBe(false);

    await act(async () => {
      useCoverBackupStateStore.getState().applySnapshot({
        ...INITIAL_COVER_BACKUP_SNAPSHOT,
        phase: "idle",
      });
      cancelDeferred.resolve(undefined);
      await flushMicrotasks();
    });
    expect(getCloudBackupProps().coverBackupFeedbackMessage).toBe(
      "表紙のバックアップを中止しました。",
    );

    // 4. 復元スキップ（restoring / pendingRestore）および失敗時エラー通知
    act(() => {
      useCoverBackupStateStore.getState().applySnapshot({
        ...INITIAL_COVER_BACKUP_SNAPSHOT,
        phase: "paused",
        pauseReasons: ["offline"],
        pendingRestore: true,
      });
    });
    await act(async () => {
      getCloudBackupProps().onCancelCoverBackupOperation();
      await flushMicrotasks();
    });
    expect(getCloudBackupProps().coverBackupFeedbackMessage).toContain(
      "クラウド表紙復元をスキップしました",
    );

    await act(async () => {
      getCloudBackupProps().onCancelCoverBackupOperation();
      await flushMicrotasks();
    });
    expect(getCloudBackupProps().coverBackupErrorMessage).toContain(
      "中止に失敗しました",
    );

    // 5. ストア phase="error" 遷移時に古い開始フィードバックをクリアすること
    act(() => {
      useCoverBackupStateStore.getState().applySnapshot({
        ...INITIAL_COVER_BACKUP_SNAPSHOT,
        phase: "idle",
      });
    });
    act(() => {
      getCloudBackupProps().onStartManualCoverBackup();
    });
    expect(getCloudBackupProps().coverBackupFeedbackMessage).not.toBeNull();
    act(() => {
      useCoverBackupStateStore.getState().applySnapshot({
        ...INITIAL_COVER_BACKUP_SNAPSHOT,
        phase: "error",
        errorCode: "NETWORK_ERROR",
        errorMessage: "Googleドライブとの通信に失敗しました",
      });
    });
    expect(getCloudBackupProps().coverBackupFeedbackMessage).toBeNull();

    // 6. 空DB・DB障害時は手動表紙バックアップ/復元がガードされること
    act(() => {
      useStorageHealthStore.setState({
        phase: "ready",
        healthKind: "healthy",
        counts: {
          activeRootCount: 0,
          activeSeriesCount: 0,
          activeVolumeCount: 0,
          cachedCoverCount: 0,
          zipIndexCacheCount: 0,
        },
      });
    });
    act(() => {
      getCloudBackupProps().onStartManualCoverBackup();
      getCloudBackupProps().onStartManualCoverRestore();
    });
    expect(coverBackupScheduler.startManualUpload).toHaveBeenCalledTimes(2);
    expect(coverBackupScheduler.startManualRestore).toHaveBeenCalledTimes(1);
    unmount();
  });

  it("CoverBackupDeleteModalの優先度1/2戻る制御・deleteAllCloudCovers実行・設定再読込・エラー表示・アカウント切替遅延・アンマウント耐性を検証すること (AC-ST-06, AC-ST-27)", async () => {
    useStorageHealthStore.setState({
      phase: "ready",
      healthKind: "healthy",
      counts: {
        activeRootCount: 1,
        activeSeriesCount: 3,
        activeVolumeCount: 12,
        cachedCoverCount: 12,
        zipIndexCacheCount: 4,
      },
    });
    const authBridge = createMockGoogleAuthBridge({
      getCachedSession: vi.fn(() => ({
        email: "reader@example.com",
        accessToken: "ya29.full",
        expiresAt: Date.now() + 3_600_000,
        hasAppDataScope: true,
      })),
    });
    const deleteDeferred = createDeferred<{ readonly deletedFiles: number }>();
    const coverBackupScheduler = createMockCoverBackupScheduler({
      deleteAllCloudCovers: vi
        .fn()
        .mockImplementationOnce(() => deleteDeferred.promise)
        .mockRejectedValueOnce(new CloudBackupError("FORBIDDEN", "forbidden"))
        .mockRejectedValueOnce(new Error("unexpected-delete-error")),
    });
    const settingsRepo = createMockCloudBackupSettingsRepo({
      getSettings: vi
        .fn()
        .mockResolvedValueOnce({
          autoBackupEnabled: true,
          includeSecretWings: true,
          coverBackupEnabled: true,
          lastSuccessAt: null,
          lastSuccessKind: null,
          lastSuccessByteSize: null,
          lastSuccessContentHash: null,
          lastSuccessCounts: null,
          lastCoverBackupAt: 1_764_073_800_000,
          lastCoverBackupCount: 12,
          lastCoverBackupBytes: 512_000,
        })
        .mockResolvedValueOnce({
          autoBackupEnabled: true,
          includeSecretWings: true,
          coverBackupEnabled: false,
          lastSuccessAt: null,
          lastSuccessKind: null,
          lastSuccessByteSize: null,
          lastSuccessContentHash: null,
          lastSuccessCounts: null,
          lastCoverBackupAt: null,
          lastCoverBackupCount: null,
          lastCoverBackupBytes: null,
        })
        .mockRejectedValueOnce(new Error("reload-settings-failed"))
        .mockResolvedValueOnce({
          autoBackupEnabled: true,
          includeSecretWings: true,
          coverBackupEnabled: false,
          lastSuccessAt: null,
          lastSuccessKind: null,
          lastSuccessByteSize: null,
          lastSuccessContentHash: null,
          lastSuccessCounts: null,
          lastCoverBackupAt: null,
          lastCoverBackupCount: null,
          lastCoverBackupBytes: null,
        }),
    });

    let registeredModalBack: (() => void) | null = null;
    let latestBackBlocked = false;
    const logger = createDiagnosticLogger(40);
    const { unmount } = await renderSettings(
      {
        authBridge,
        cloudBackupSettingsRepo: settingsRepo,
        coverBackupScheduler,
        routerProbe: (blocked) => {
          latestBackBlocked = blocked;
        },
      },
      {
        logger,
        onRegisterModalBack: (fn) => {
          registeredModalBack = fn;
        },
      },
    );

    // 1. モーダル展開 -> inert + 優先度 2 onRegisterModalBack / Escape で閉鎖
    act(() => {
      getCloudBackupProps().onOpenDeleteCoverBackupModal();
    });
    expect(getCoverBackupDeleteModalProps().isOpen).toBe(true);
    expect(screen.getByTestId("settings-main-content")).toHaveAttribute(
      "inert",
    );
    expect(registeredModalBack).not.toBeNull();

    act(() => {
      registeredModalBack?.();
    });
    expect(getCoverBackupDeleteModalProps().isOpen).toBe(false);

    act(() => {
      getCloudBackupProps().onOpenDeleteCoverBackupModal();
    });
    fireEvent.keyDown(window, { key: "Escape" });
    expect(getCoverBackupDeleteModalProps().isOpen).toBe(false);

    // 2. 削除確定（disableAutoUpload: true）-> Priority 1 isBackBlocked=true & 全ロック
    act(() => {
      getCloudBackupProps().onOpenDeleteCoverBackupModal();
    });
    act(() => {
      getCoverBackupDeleteModalProps().onConfirm({ disableAutoUpload: true });
    });
    expect(latestBackBlocked).toBe(true);
    expect(getHeaderProps().isBackBlocked).toBe(true);
    expect(getSyncRootsProps().isDeletingCloudCovers).toBe(true);
    expect(getCloudBackupProps().isDeletingCloudCovers).toBe(true);
    expect(getCoverBackupDeleteModalProps().isDeleting).toBe(true);

    // 削除中の閉鎖・Escape・再入・キャンセル・ルート操作・メタ復元はすべて抑止
    act(() => {
      getCoverBackupDeleteModalProps().onClose();
      getCoverBackupDeleteModalProps().onConfirm({ disableAutoUpload: false });
      getCloudBackupProps().onOpenDeleteCoverBackupModal();
      getCloudBackupProps().onCancelCoverBackupOperation();
      void getSyncRootsProps().onRemoveRoot("f1");
    });
    fireEvent.keyDown(window, { key: "Escape" });
    expect(getCoverBackupDeleteModalProps().isOpen).toBe(true);
    expect(coverBackupScheduler.deleteAllCloudCovers).toHaveBeenCalledTimes(1);
    expect(coverBackupScheduler.deleteAllCloudCovers).toHaveBeenCalledWith({
      disableAutoUpload: true,
    });

    // 成功完了 -> モーダル閉鎖・coverBackupEnabled=false反映・削除件数フィードバック
    await act(async () => {
      deleteDeferred.resolve({ deletedFiles: 7 });
      await flushMicrotasks();
      await flushMicrotasks();
    });
    expect(latestBackBlocked).toBe(false);
    expect(getCoverBackupDeleteModalProps().isOpen).toBe(false);
    expect(getCloudBackupProps().isDeletingCloudCovers).toBe(false);
    expect(getCloudBackupProps().coverBackupEnabled).toBe(false);
    expect(getCloudBackupProps().coverBackupFeedbackMessage).toContain(
      "7 ファイル",
    );

    // 3. CloudBackupError 失敗＋設定再読込失敗時 -> 非機密エラー表示＋warnログ
    act(() => {
      getCloudBackupProps().onOpenDeleteCoverBackupModal();
    });
    await act(async () => {
      getCoverBackupDeleteModalProps().onConfirm({ disableAutoUpload: false });
      await flushMicrotasks();
      await flushMicrotasks();
    });
    expect(getCoverBackupDeleteModalProps().isOpen).toBe(false);
    expect(getCloudBackupProps().coverBackupErrorMessage).toContain(
      "アクセスが拒否されました",
    );
    expect(logger.getEntries()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          scope: "backup",
          detail: "reason=backup-settings-reload",
        }),
      ]),
    );

    // 4. 未知例外失敗時は NETWORK_ERROR 非機密文言へ正規化
    act(() => {
      getCloudBackupProps().onOpenDeleteCoverBackupModal();
    });
    await act(async () => {
      getCoverBackupDeleteModalProps().onConfirm({ disableAutoUpload: false });
      await flushMicrotasks();
      await flushMicrotasks();
    });
    expect(getCloudBackupProps().coverBackupErrorMessage).toContain(
      "通信に失敗しました",
    );

    // 5. モーダル展開中のサインアウトでモーダル自動閉鎖、未連携時は展開抑止
    act(() => {
      getCloudBackupProps().onOpenDeleteCoverBackupModal();
    });
    expect(getCoverBackupDeleteModalProps().isOpen).toBe(true);
    act(() => {
      authBridge.emitSession(null);
    });
    expect(getCoverBackupDeleteModalProps().isOpen).toBe(false);
    act(() => {
      getCloudBackupProps().onOpenDeleteCoverBackupModal();
      getCoverBackupDeleteModalProps().onConfirm({ disableAutoUpload: true });
    });
    expect(getCoverBackupDeleteModalProps().isOpen).toBe(false);
    expect(coverBackupScheduler.deleteAllCloudCovers).toHaveBeenCalledTimes(3);
    unmount();

    // 6. 削除実行中のアカウント切替遅延リセットおよびアンマウント安全性
    const unmountDeleteDeferred = createDeferred<{
      readonly deletedFiles: number;
    }>();
    const authBridge2 = createMockGoogleAuthBridge({
      getCachedSession: vi.fn(() => ({
        email: "alice@example.com",
        accessToken: "ya29.alice",
        expiresAt: Date.now() + 3_600_000,
        hasAppDataScope: true,
      })),
    });
    const { unmount: u2 } = await renderSettings({
      authBridge: authBridge2,
      coverBackupScheduler: createMockCoverBackupScheduler({
        deleteAllCloudCovers: vi.fn(() => unmountDeleteDeferred.promise),
      }),
    });
    act(() => {
      getCloudBackupProps().onOpenDeleteCoverBackupModal();
    });
    act(() => {
      getCoverBackupDeleteModalProps().onConfirm({ disableAutoUpload: true });
    });
    act(() => {
      authBridge2.emitSession({
        email: "bob@example.com",
        accessToken: "ya29.bob",
        expiresAt: Date.now() + 3_600_000,
        hasAppDataScope: true,
      });
    });
    await act(async () => {
      unmountDeleteDeferred.resolve({ deletedFiles: 2 });
      await flushMicrotasks();
      await flushMicrotasks();
    });
    // アカウント切替遅延リセットによりフィードバックがクリアされていること
    expect(getCloudBackupProps().coverBackupFeedbackMessage).toBeNull();
    u2();

    // 7. 削除実行中・中止実行中（成功/失敗）のアンマウント安全性
    const unmountDeleteOnlyDeferred = createDeferred<{
      readonly deletedFiles: number;
    }>();
    const { unmount: u3 } = await renderSettings({
      authBridge: createMockGoogleAuthBridge({
        getCachedSession: vi.fn(() => ({
          email: "reader@example.com",
          accessToken: "ya29.full",
          expiresAt: Date.now() + 3_600_000,
          hasAppDataScope: true,
        })),
      }),
      coverBackupScheduler: createMockCoverBackupScheduler({
        deleteAllCloudCovers: vi.fn(() => unmountDeleteOnlyDeferred.promise),
      }),
    });
    act(() => {
      getCloudBackupProps().onOpenDeleteCoverBackupModal();
    });
    act(() => {
      getCoverBackupDeleteModalProps().onConfirm({ disableAutoUpload: true });
    });
    u3();
    await act(async () => {
      unmountDeleteOnlyDeferred.resolve({ deletedFiles: 1 });
      await flushMicrotasks();
      await flushMicrotasks();
    });

    const cancelResolveAfterUnmount = createDeferred<void>();
    const { unmount: u4 } = await renderSettings({
      coverBackupScheduler: createMockCoverBackupScheduler({
        cancelActiveOperation: vi.fn(() => cancelResolveAfterUnmount.promise),
      }),
    });
    act(() => {
      getCloudBackupProps().onCancelCoverBackupOperation();
    });
    u4();
    await act(async () => {
      cancelResolveAfterUnmount.resolve(undefined);
      await flushMicrotasks();
    });

    const cancelRejectAfterUnmount = createDeferred<void>();
    const { unmount: u5 } = await renderSettings({
      coverBackupScheduler: createMockCoverBackupScheduler({
        cancelActiveOperation: vi.fn(() => cancelRejectAfterUnmount.promise),
      }),
    });
    act(() => {
      getCloudBackupProps().onCancelCoverBackupOperation();
    });
    u5();
    await act(async () => {
      cancelRejectAfterUnmount.reject(new Error("cancel-after-unmount"));
      await flushMicrotasks();
    });
  });

  it("メタ復元へcoverBackupSchedulerを注入し、ルート変更・解除・キャッシュクリアの3スケジューラ排他とclearPendingCoverRestore連携を検証すること (AC-ST-04, AC-ST-18, AC-ST-23, AC-BK-14, AC-BK-25)", async () => {
    useStorageHealthStore.setState({
      phase: "ready",
      healthKind: "healthy",
      counts: {
        activeRootCount: 1,
        activeSeriesCount: 2,
        activeVolumeCount: 6,
        cachedCoverCount: 6,
        zipIndexCacheCount: 2,
      },
    });
    const authBridge = createMockGoogleAuthBridge({
      getCachedSession: vi.fn(() => ({
        email: "reader@example.com",
        accessToken: "ya29.full",
        expiresAt: Date.now() + 3_600_000,
        hasAppDataScope: true,
      })),
    });
    const events: string[] = [];
    const rootA = createSampleRoot({ folderId: "folder-cb-1" });
    const coverExtractionScheduler = createMockCoverExtractionScheduler({
      pause: vi.fn((r) => {
        events.push(`extract:pause:${r}`);
      }),
      resume: vi.fn((r) => {
        events.push(`extract:resume:${r}`);
      }),
      syncQueue: vi.fn(async () => {
        events.push("extract:syncQueue");
      }),
    });
    const cloudBackupScheduler = createMockCloudBackupScheduler({
      pause: vi.fn((r) => {
        events.push(`meta:pause:${r}`);
      }),
      resume: vi.fn((r) => {
        events.push(`meta:resume:${r}`);
      }),
    });
    const coverBackupScheduler = createMockCoverBackupScheduler({
      pause: vi.fn((r) => {
        events.push(`cover:pause:${r}`);
      }),
      resume: vi.fn((r) => {
        events.push(`cover:resume:${r}`);
      }),
      waitForIdle: vi.fn(async () => {
        events.push("cover:waitForIdle");
      }),
      clearPendingRestore: vi.fn(async () => {
        events.push("cover:clearPendingRestore");
      }),
      notifyCoversChanged: vi.fn(() => {
        events.push("cover:notifyCoversChanged");
      }),
    });
    const coverBackupMetaRepo = createMockCoverBackupMetaRepo({
      clearPendingCoverRestore: vi.fn(async () => {
        events.push("coverMeta:clearPendingCoverRestore");
      }),
    });
    const volumesRepo = createMockVolumesRepo({
      clearCoverBlobsByRootFolderId: vi.fn(async () => {
        events.push("volumes:clearByRoot");
        return 3;
      }),
      clearAllCoverBlobs: vi.fn(async () => {
        events.push("volumes:clearAll");
        return 6;
      }),
    });
    const zipIndexCacheRepo = createMockZipIndexCacheRepo({
      clearAll: vi.fn(async () => {
        events.push("zip:clearAll");
        return 2;
      }),
    });
    const syncRootsRepo = createMockSyncRootsRepo({
      listActive: vi.fn(async () => [rootA]),
    });
    const backup: CloudBackupMetadata = {
      fileId: "bk-meta-1",
      name: "ex-libris-backup-manual-1764073800000-a1b2c3d4.json.gz",
      kind: "manual",
      schemaVersion: 1,
      appVersion: "0.7.0",
      createdAt: Date.UTC(2026, 10, 25, 12, 30, 0),
      byteSize: 24_576,
      contentHash: "a".repeat(64),
      counts: {
        roots: 1,
        series: 2,
        volumes: 6,
        progress: 4,
        collections: 1,
        seriesCollections: 2,
        bookmarks: 1,
      },
    };
    const runRestoreSpy = vi
      .spyOn(cloudBackupRestoreModule, "runCloudBackupRestore")
      .mockResolvedValueOnce({
        counts: backup.counts,
        schemaVersion: 1,
        appVersion: backup.appVersion,
        kind: backup.kind,
        createdAt: backup.createdAt,
        byteSize: backup.byteSize,
        contentHash: backup.contentHash,
        durationMs: 12,
      });

    const { unmount } = await renderSettings({
      authBridge,
      syncRootsRepo,
      volumesRepo,
      zipIndexCacheRepo,
      coverExtractionScheduler,
      cloudBackupScheduler,
      coverBackupMetaRepo,
      coverBackupScheduler,
      driveAppDataClient: createMockDriveAppDataClient({
        listBackups: vi.fn(async () => [backup]),
      }),
    });

    // 1. ルート有効切替・シークレット切替で notifyCoversChanged が呼ばれること
    await act(async () => {
      await getSyncRootsProps().onToggleRootEnabled("folder-cb-1", false);
      await flushMicrotasks();
    });
    await act(async () => {
      await getSyncRootsProps().onToggleRootSecret?.("folder-cb-1", true);
      await flushMicrotasks();
    });
    expect(coverBackupScheduler.notifyCoversChanged).toHaveBeenCalledTimes(2);

    // 2. ルート解除: 3スケジューラ pause -> cover:waitForIdle -> clearByRoot -> 3スケジューラ resume -> notifyCoversChanged
    events.length = 0;
    await act(async () => {
      await getSyncRootsProps().onRemoveRoot("folder-cb-1");
      await flushMicrotasks();
    });
    expect(events).toEqual([
      "extract:pause:storage-maintenance",
      "meta:pause:storage-maintenance",
      "cover:pause:storage-maintenance",
      "cover:waitForIdle",
      "volumes:clearByRoot",
      "extract:syncQueue",
      "extract:resume:storage-maintenance",
      "meta:resume:storage-maintenance",
      "cover:resume:storage-maintenance",
      "cover:notifyCoversChanged",
    ]);

    // 3. キャッシュクリア (R1-01): 3スケジューラ pause -> cover:waitForIdle -> cover:clearPendingRestore -> clearAll -> zip:clearAll -> syncQueue -> 3スケジューラ resume（直接 repo/extraction 解除を行わない・クラウドパック非削除）
    events.length = 0;
    act(() => {
      getStorageDiagnosticsProps().onOpenClearCacheModal();
    });
    await act(async () => {
      getStorageCacheClearModalProps().onConfirm();
      await flushMicrotasks();
      await flushMicrotasks();
    });
    expect(events).toEqual([
      "extract:pause:storage-maintenance",
      "meta:pause:storage-maintenance",
      "cover:pause:storage-maintenance",
      "cover:waitForIdle",
      "cover:clearPendingRestore",
      "volumes:clearAll",
      "zip:clearAll",
      "extract:syncQueue",
      "extract:resume:storage-maintenance",
      "meta:resume:storage-maintenance",
      "cover:resume:storage-maintenance",
    ]);
    expect(coverBackupMetaRepo.clearPendingCoverRestore).not.toHaveBeenCalled();
    expect(coverBackupScheduler.deleteAllCloudCovers).not.toHaveBeenCalled();

    // 4. メタ復元へ coverBackupScheduler を注入し、フィードバックへ表紙順次復元案内を含めること
    act(() => {
      getCloudBackupProps().onSelectRestoreBackup(backup);
    });
    await act(async () => {
      getCloudBackupRestoreModalProps().onConfirm();
      await flushMicrotasks();
      await flushMicrotasks();
    });
    expect(runRestoreSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        coverBackupScheduler,
      }),
    );
    expect(getCloudBackupProps().feedbackMessage).toContain(
      "裏で表紙を順次復元します",
    );
    unmount();
  });

  it("Round 1 [P2][P3] (R1-03・R1-04・R1-06): 自動失敗・削除プリエンプション・error再失敗のフィードバック整合、ストアnullクリア後の古い水和サマリ非復活、isBackBlocked中キャンセル同期ガードを検証すること", async () => {
    useStorageHealthStore.setState({
      phase: "ready",
      healthKind: "healthy",
      counts: {
        activeRootCount: 1,
        activeSeriesCount: 4,
        activeVolumeCount: 10,
        cachedCoverCount: 8,
        zipIndexCacheCount: 2,
      },
    });
    const authBridge = createMockGoogleAuthBridge({
      getCachedSession: vi.fn(() => ({
        email: "reader@example.com",
        accessToken: "ya29.full",
        expiresAt: Date.now() + 3_600_000,
        hasAppDataScope: true,
      })),
    });
    const deleteDeferred = createDeferred<{ readonly deletedFiles: number }>();
    const saveToggleDeferred = createDeferred<CloudBackupSettings>();
    const persistedSettings: CloudBackupSettings = {
      autoBackupEnabled: true,
      includeSecretWings: true,
      coverBackupEnabled: true,
      lastSuccessAt: null,
      lastSuccessKind: null,
      lastSuccessByteSize: null,
      lastSuccessContentHash: null,
      lastSuccessCounts: null,
      lastCoverBackupAt: 1_764_073_800_000,
      lastCoverBackupCount: 25,
      lastCoverBackupBytes: 1_048_576,
    };
    const settingsRepo = createMockCloudBackupSettingsRepo({
      getSettings: vi.fn(async () => persistedSettings),
      setCoverBackupEnabled: vi.fn(() => saveToggleDeferred.promise),
    });
    const coverBackupScheduler = createMockCoverBackupScheduler({
      deleteAllCloudCovers: vi.fn(() => deleteDeferred.promise),
    });

    const { unmount } = await renderSettings({
      authBridge,
      cloudBackupSettingsRepo: settingsRepo,
      coverBackupScheduler,
    });

    // R1-04(1): ストア未水和時は初回水和サマリを表示し、pause("offline") による pauseReasons 変化では保持する
    expect(getCloudBackupProps().coverBackupState).toMatchObject({
      lastSuccessAt: 1_764_073_800_000,
      syncedCoverCount: 25,
      syncedTotalBytes: 1_048_576,
    });
    act(() => {
      useCoverBackupStateStore.getState().applySnapshot({
        ...INITIAL_COVER_BACKUP_SNAPSHOT,
        phase: "idle",
        pauseReasons: ["offline"],
      });
    });
    expect(getCloudBackupProps().coverBackupState).toMatchObject({
      lastSuccessAt: 1_764_073_800_000,
      syncedCoverCount: 25,
      syncedTotalBytes: 1_048_576,
    });

    // R1-04(2): pauseReasons 不変のままアカウント不一致/b1パージ相当で lastSuccessAt: null が通知されたら古い初回水和サマリを復活させない
    act(() => {
      useCoverBackupStateStore.getState().applySnapshot({
        ...INITIAL_COVER_BACKUP_SNAPSHOT,
        phase: "idle",
        pauseReasons: ["offline"],
        lastSuccessAt: null,
        syncedCoverCount: 0,
        syncedTotalBytes: 0,
      });
    });
    expect(getCloudBackupProps().coverBackupState).toMatchObject({
      lastSuccessAt: null,
      syncedCoverCount: 0,
      syncedTotalBytes: 0,
    });

    // R1-04(3): 非 null -> null 遷移（例: b1 パージ）でも古い初回水和サマリが復活しないこと
    act(() => {
      useCoverBackupStateStore.getState().applySnapshot({
        ...INITIAL_COVER_BACKUP_SNAPSHOT,
        phase: "idle",
        lastSuccessAt: 1_764_077_400_000,
        syncedCoverCount: 15,
        syncedTotalBytes: 768_000,
      });
    });
    expect(getCloudBackupProps().coverBackupState.syncedCoverCount).toBe(15);
    act(() => {
      useCoverBackupStateStore.getState().applySnapshot({
        ...INITIAL_COVER_BACKUP_SNAPSHOT,
        phase: "idle",
        lastSuccessAt: null,
        syncedCoverCount: 0,
        syncedTotalBytes: 0,
      });
    });
    expect(getCloudBackupProps().coverBackupState).toMatchObject({
      lastSuccessAt: null,
      syncedCoverCount: 0,
      syncedTotalBytes: 0,
    });

    // R1-03(1): 自動復元の一過性エラー（restoring -> idle かつ pendingRestore: true）で「復元が完了しました」を誤表示しない
    act(() => {
      useCoverBackupStateStore.getState().applySnapshot({
        ...INITIAL_COVER_BACKUP_SNAPSHOT,
        phase: "restoring",
        mode: "auto",
        processedCount: 2,
        totalCount: 10,
        pendingRestore: true,
      });
    });
    act(() => {
      useCoverBackupStateStore.getState().applySnapshot({
        ...INITIAL_COVER_BACKUP_SNAPSHOT,
        phase: "idle",
        mode: null,
        processedCount: 2,
        totalCount: 10,
        pendingRestore: true,
      });
    });
    expect(getCloudBackupProps().coverBackupFeedbackMessage).toBeNull();

    // R1-03(2): 自動アップロードの一過性エラー（uploading[mode=auto] -> idle）で「バックアップが完了しました」を誤表示しない
    act(() => {
      useCoverBackupStateStore.getState().applySnapshot({
        ...INITIAL_COVER_BACKUP_SNAPSHOT,
        phase: "uploading",
        mode: "auto",
        processedCount: 3,
        totalCount: 10,
      });
    });
    act(() => {
      useCoverBackupStateStore.getState().applySnapshot({
        ...INITIAL_COVER_BACKUP_SNAPSHOT,
        phase: "idle",
        mode: null,
        processedCount: 3,
        totalCount: 10,
      });
    });
    expect(getCloudBackupProps().coverBackupFeedbackMessage).toBeNull();

    // R1-03(4): phase === "error" からの手動再試行が uploading/restoring 突入前に再失敗（error -> error）した場合に古い開始フィードバックを確実にクリアすること
    act(() => {
      useCoverBackupStateStore.getState().applySnapshot({
        ...INITIAL_COVER_BACKUP_SNAPSHOT,
        phase: "error",
        errorCode: "NETWORK_ERROR",
        errorMessage: "通信に失敗しました",
      });
    });
    act(() => {
      getCloudBackupProps().onStartManualCoverBackup();
    });
    expect(getCloudBackupProps().coverBackupFeedbackMessage).toContain(
      "表紙のバックアップを開始しました",
    );
    act(() => {
      useCoverBackupStateStore.getState().applySnapshot({
        ...INITIAL_COVER_BACKUP_SNAPSHOT,
        phase: "error",
        errorCode: "STORAGE_UNHEALTHY",
        errorMessage: "ストレージ異常のため停止",
      });
    });
    expect(getCloudBackupProps().coverBackupFeedbackMessage).toBeNull();

    // R1-03(3): アップロード進行中の CoverBackupDeleteModal 確定で preemptActiveJob により一時 phase="idle" が通知されても誤完了表示しないこと
    act(() => {
      useCoverBackupStateStore.getState().applySnapshot({
        ...INITIAL_COVER_BACKUP_SNAPSHOT,
        phase: "uploading",
        mode: "manual",
        processedCount: 2,
        totalCount: 10,
      });
    });
    act(() => {
      getCloudBackupProps().onOpenDeleteCoverBackupModal();
    });
    act(() => {
      getCoverBackupDeleteModalProps().onConfirm({ disableAutoUpload: false });
    });
    act(() => {
      useCoverBackupStateStore.getState().applySnapshot({
        ...INITIAL_COVER_BACKUP_SNAPSHOT,
        phase: "idle",
        mode: null,
      });
    });
    expect(getCloudBackupProps().coverBackupFeedbackMessage).toBeNull();
    await act(async () => {
      deleteDeferred.resolve({ deletedFiles: 3 });
      await flushMicrotasks();
      await flushMicrotasks();
    });
    expect(getCloudBackupProps().coverBackupFeedbackMessage).toContain(
      "3 ファイル",
    );

    // R1-06: isBackBlocked=true（isDeletingCloudCovers=false、設定保存中等）では handleCancelCoverBackupOperation を同期ガードすること
    act(() => {
      getCloudBackupProps().onToggleCoverBackup(false);
    });
    expect(getHeaderProps().isBackBlocked).toBe(true);
    expect(getCloudBackupProps().isDeletingCloudCovers).toBe(false);
    act(() => {
      getCloudBackupProps().onCancelCoverBackupOperation();
    });
    expect(coverBackupScheduler.cancelActiveOperation).not.toHaveBeenCalled();
    await act(async () => {
      saveToggleDeferred.resolve({
        ...persistedSettings,
        coverBackupEnabled: false,
      });
      await flushMicrotasks();
    });
    unmount();

    // R1-04(4): 初回 getSettings() 解決前にストアが権威更新（lastSuccessAt 非 null）を受けた場合、遅延 getSettings() が古い値で上書きしないこと
    resetCoverBackupState();
    const lateSettingsDeferred = createDeferred<CloudBackupSettings>();
    const { unmount: uLate } = await renderSettings({
      authBridge,
      cloudBackupSettingsRepo: createMockCloudBackupSettingsRepo({
        getSettings: vi.fn(() => lateSettingsDeferred.promise),
      }),
    });
    act(() => {
      useCoverBackupStateStore.getState().applySnapshot({
        ...INITIAL_COVER_BACKUP_SNAPSHOT,
        phase: "idle",
        lastSuccessAt: 1_764_099_999_000,
        syncedCoverCount: 5,
        syncedTotalBytes: 256_000,
      });
    });
    act(() => {
      useCoverBackupStateStore.getState().applySnapshot({
        ...INITIAL_COVER_BACKUP_SNAPSHOT,
        phase: "idle",
        lastSuccessAt: null,
        syncedCoverCount: 0,
        syncedTotalBytes: 0,
      });
    });
    await act(async () => {
      lateSettingsDeferred.resolve(persistedSettings);
      await flushMicrotasks();
    });
    expect(getCloudBackupProps().coverBackupState).toMatchObject({
      lastSuccessAt: null,
      syncedCoverCount: 0,
      syncedTotalBytes: 0,
    });
    uLate();
  });
});
