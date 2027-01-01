import { renderHook } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { describe, expect, it, vi } from "vitest";
import { MockAppBridge } from "../bridges/app/mockAppBridge";
import { MockMetadataHttpClient } from "../bridges/http/mockMetadataHttpClient";
import type { GoogleAuthBridge } from "../bridges/oauth/types";
import { MockVolumeKeyBridge } from "../bridges/volume-key/mockVolumeKeyBridge";
import type { CoordinatorWorkerApi } from "../engine/types";
import type {
  DriveFolderClient,
  DriveSyncClient,
  DriveSyncEngine,
} from "../providers/gdrive/types";
import { NoopMetadataEnrichmentScheduler } from "../providers/metadata/MetadataEnrichmentSchedulerCore";
import { MetadataRequestController } from "../providers/metadata/metadataRequestController";
import type { MetadataProviderClient } from "../providers/metadata/types";
import { NoopCoverBackupScheduler } from "../providers/sync/CoverBackupSchedulerCore";
import { DEFAULT_READER_INPUT_SETTINGS } from "../shared/reader/tapZone";
import type { BookmarksRepository } from "../storage/repositories/bookmarksRepository";
import type { CollectionsRepository } from "../storage/repositories/collectionsRepository";
import type { DriveSyncMetaRepository } from "../storage/repositories/driveSyncMetaRepository";
import type { DriveSyncRootsRepository } from "../storage/repositories/driveSyncRootsRepository";
import type { MetadataSettingsRepository } from "../storage/repositories/metadataSettingsRepository";
import type { SeriesRepository } from "../storage/repositories/seriesRepository";
import type { VolumesRepository } from "../storage/repositories/volumesRepository";
import { DEFAULT_SHADER_CORRECTION_PARAMS } from "../webgl/shaderParams";
import {
  ServiceContext,
  type ServiceContextValue,
  useServices,
} from "./serviceContext";

describe("serviceContext", () => {
  it("ServiceProvider外でuseServicesを呼び出した場合はエラーを送出すること", () => {
    expect(() => renderHook(() => useServices())).toThrow(
      "useServices must be used within a ServiceProvider",
    );
  });

  it("ServiceContext.Provider配下ではサービスコンテキスト値を返却すること", () => {
    const googleAuthBridge: GoogleAuthBridge = {
      getCachedSession: vi.fn(() => null),
      getSession: vi.fn(async () => null),
      signIn: vi.fn(),
      authorizeAppDataScope: vi.fn(),
      signOut: vi.fn(async () => {}),
      getValidAccessToken: vi.fn(async () => "ya29.test"),
      subscribeSession: vi.fn(() => () => {}),
    };
    const driveSyncRootsRepo: DriveSyncRootsRepository = {
      listActive: vi.fn(async () => []),
      countEnabled: vi.fn(async () => 0),
      upsertRoot: vi.fn(),
      setEnabled: vi.fn(async () => null),
      setMetadataFetchEnabled: vi.fn(async () => null),
      setSecret: vi.fn(async () => null),
      updateWingSettings: vi.fn(async () => null),
      removeRoot: vi.fn(async () => {}),
    };
    const driveFolderClient: DriveFolderClient = {
      resolveFolderById: vi.fn(),
      listChildFolders: vi.fn(async () => ({
        folders: [],
        nextPageToken: null,
      })),
    };
    const seriesRepo: SeriesRepository = {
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
    };
    const volumesRepo: VolumesRepository = {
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
    };
    const bookmarksRepo: BookmarksRepository = {
      listByVolumeId: vi.fn(async () => []),
      listActive: vi.fn(async () => []),
      upsertBookmark: vi.fn(),
      softDeleteBookmark: vi.fn(async () => false),
    };
    const collectionsRepo: CollectionsRepository = {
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
    };
    const driveSyncMetaRepo: DriveSyncMetaRepository = {
      getSyncState: vi.fn(async () => ({
        startPageToken: null,
        lastDriveSyncAt: null,
        syncedRootFolderIds: [],
        syncedFolderIds: null,
      })),
      saveSyncState: vi.fn(),
      clearSyncState: vi.fn(async () => {}),
    };
    const driveSyncClient: DriveSyncClient = {
      getStartPageToken: vi.fn(async () => "1"),
      listItemsInParents: vi.fn(async () => ({
        files: [],
        nextPageToken: null,
      })),
      getFileMetadata: vi.fn(async () => null),
      listChanges: vi.fn(async () => ({
        changes: [],
        nextPageToken: null,
        newStartPageToken: "1",
      })),
    };
    const driveSyncEngine: DriveSyncEngine = {
      sync: vi.fn(async () => ({
        mode: "skipped-no-roots" as const,
        scannedRoots: 0,
        upsertedVolumes: 0,
        trashedVolumes: 0,
        invalidatedZipCaches: 0,
        syncedAt: 0,
      })),
    };
    const metadataSettingsRepo: MetadataSettingsRepository = {
      getSettings: vi.fn(async () => ({ googleBooksApiKey: null })),
      saveGoogleBooksApiKey: vi.fn(async () => ({ googleBooksApiKey: null })),
      clearGoogleBooksApiKey: vi.fn(async () => ({ googleBooksApiKey: null })),
    };
    const metadataHttpClient = new MockMetadataHttpClient();
    const metadataRequestController = new MetadataRequestController({
      httpClient: metadataHttpClient,
    });
    const ndlMetadataClient: MetadataProviderClient = {
      providerId: "ndl",
      search: vi.fn(async () => []),
    };
    const anilistMetadataClient: MetadataProviderClient = {
      providerId: "anilist",
      search: vi.fn(async () => []),
    };
    const googleBooksMetadataClient: MetadataProviderClient = {
      providerId: "google-books",
      search: vi.fn(async () => []),
    };
    const metadataEnrichmentScheduler = new NoopMetadataEnrichmentScheduler();

    const value: ServiceContextValue = {
      appBridge: new MockAppBridge(),
      volumeKeyBridge: new MockVolumeKeyBridge(),
      createCoordinatorSession: () => ({
        api: {} as CoordinatorWorkerApi,
        dispose: vi.fn(),
      }),
      zipIndexCacheRepo: {
        get: vi.fn(async () => null),
        put: vi.fn(async () => {}),
        delete: vi.fn(async () => {}),
        clearAll: vi.fn(async () => 0),
      },
      readingProgressRepo: {
        get: vi.fn(async () => null),
        put: vi.fn(async () => {}),
        listByVolumeIds: vi.fn(async () => new Map()),
        listRecentLocal: vi.fn(async () => []),
        delete: vi.fn(async () => {}),
        clearLocal: vi.fn(async () => {}),
      },
      readerSettingsRepo: {
        getDefaultSettingsBundle: vi.fn(async () => ({
          settings: {
            readingDirection: "rtl" as const,
            spreadMode: "auto" as const,
            splitSpreadPages: false,
            autoCrop: false,
            shader: { ...DEFAULT_SHADER_CORRECTION_PARAMS },
          },
          input: {
            ...DEFAULT_READER_INPUT_SETTINGS,
          },
        })),
        saveDefaultSettingsBundle: vi.fn(async (bundle) => ({
          settings: {
            ...bundle.settings,
            shader: { ...bundle.settings.shader },
          },
          input: {
            ...bundle.input,
          },
        })),
        getDefaultSettings: vi.fn(async () => ({
          readingDirection: "rtl" as const,
          spreadMode: "auto" as const,
          splitSpreadPages: false,
          autoCrop: false,
          shader: { ...DEFAULT_SHADER_CORRECTION_PARAMS },
        })),
        saveDefaultSettings: vi.fn(async (settings) => ({
          ...settings,
          shader: { ...settings.shader },
        })),
        getInputSettings: vi.fn(async () => ({
          ...DEFAULT_READER_INPUT_SETTINGS,
        })),
        saveInputSettings: vi.fn(async (input) => ({
          ...input,
        })),
        getShaderDefaults: vi.fn(async () => ({
          ...DEFAULT_SHADER_CORRECTION_PARAMS,
        })),
        saveShaderDefaults: vi.fn(async (params) => ({ ...params })),
      },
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
      coverExtractionScheduler: {
        syncQueue: vi.fn(async () => {}),
        setViewportVolumeIds: vi.fn(),
        pause: vi.fn(),
        resume: vi.fn(),
        retryFailedCovers: vi.fn(async () => 0),
        reextractSeriesCovers: vi.fn(async () => 0),
        notifyVolumesPending: vi.fn(async () => {}),
        notifyVolumesRestored: vi.fn(),
        getSnapshot: vi.fn(() => ({
          phase: "idle" as const,
          totalCount: 0,
          readyCount: 0,
          pendingCount: 0,
          errorCount: 0,
          activeVolumeId: null,
          pauseReasons: [],
        })),
        subscribeProgress: vi.fn(() => () => {}),
        subscribeVolumeUpdated: vi.fn(() => () => {}),
        resetForTest: vi.fn(async () => {}),
        dispose: vi.fn(),
      },
      metadataSettingsRepo,
      metadataHttpClient,
      metadataRequestController,
      ndlMetadataClient,
      anilistMetadataClient,
      googleBooksMetadataClient,
      metadataEnrichmentScheduler,
      cloudBackupSettingsRepo: {
        getSettings: vi.fn(async () => ({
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
        })),
        setAutoBackupEnabled: vi.fn(async (enabled) => ({
          autoBackupEnabled: enabled,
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
        })),
        setIncludeSecretWings: vi.fn(async (enabled) => ({
          autoBackupEnabled: true,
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
        setCoverBackupEnabled: vi.fn(async (enabled) => ({
          autoBackupEnabled: true,
          includeSecretWings: true,
          coverBackupEnabled: enabled,
          lastSuccessAt: null,
          lastSuccessKind: null,
          lastSuccessByteSize: null,
          lastSuccessContentHash: null,
          lastSuccessCounts: null,
          lastCoverBackupAt: null,
          lastCoverBackupCount: null,
          lastCoverBackupBytes: null,
        })),
        recordBackupSuccess: vi.fn(async (input) => ({
          autoBackupEnabled: true,
          includeSecretWings: true,
          coverBackupEnabled: true,
          ...input,
          lastCoverBackupAt: null,
          lastCoverBackupCount: null,
          lastCoverBackupBytes: null,
        })),
        clearLastBackupSuccess: vi.fn(async () => ({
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
        })),
        recordCoverBackupSuccess: vi.fn(async (input) => ({
          autoBackupEnabled: true,
          includeSecretWings: true,
          coverBackupEnabled: true,
          lastSuccessAt: null,
          lastSuccessKind: null,
          lastSuccessByteSize: null,
          lastSuccessContentHash: null,
          lastSuccessCounts: null,
          ...input,
        })),
        clearLastCoverBackupSuccess: vi.fn(async () => ({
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
        })),
      },
      driveAppDataClient: {
        listBackups: vi.fn(async () => []),
        uploadBackup: vi.fn(),
        downloadBackup: vi.fn(async () => new Uint8Array()),
        deleteBackup: vi.fn(async () => {}),
        listCoverFiles: vi.fn(async () => []),
        uploadCoverFile: vi.fn(),
        downloadCoverFile: vi.fn(async () => new Uint8Array()),
        deleteCoverFile: vi.fn(async () => {}),
      },
      cloudBackupScheduler: {
        getSnapshot: vi.fn(() => ({
          phase: "idle" as const,
          activeKind: null,
          pauseReasons: [],
          lastSuccessAt: null,
          lastSuccessKind: null,
          lastSuccessByteSize: null,
          lastSuccessCounts: null,
          errorCode: null,
          errorMessage: null,
        })),
        subscribeProgress: vi.fn(() => () => {}),
        pause: vi.fn(),
        resume: vi.fn(),
        requestAutoBackup: vi.fn(),
        notifyDataChanged: vi.fn(),
        runManualBackup: vi.fn(async () => ({
          status: "skipped-disabled" as const,
        })),
        dispose: vi.fn(),
        resetForTest: vi.fn(async () => {}),
        waitForIdle: vi.fn(async () => {}),
        applyRestoredBaseline: vi.fn(async () => {}),
        clearLastSuccess: vi.fn(async () => {}),
      },
      coverBackupMetaRepo: {
        getLocalManifestCache: vi.fn(async () => null),
        saveLocalManifestCache: vi.fn(async (cache) => cache),
        setBucketManifestCache: vi.fn(async () => null),
        clearLocalManifestCache: vi.fn(async () => {}),
        getPendingCoverRestore: vi.fn(async () => null),
        savePendingCoverRestore: vi.fn(async (state) => state),
        clearPendingCoverRestore: vi.fn(async () => {}),
        clearAllForAccountChange: vi.fn(async () => {}),
      },
      coverBackupScheduler: new NoopCoverBackupScheduler(),
    };

    const wrapper = ({ children }: { children: ReactNode }) =>
      createElement(ServiceContext.Provider, { value }, children);

    const { result } = renderHook(() => useServices(), { wrapper });
    expect(result.current).toBe(value);
  });
});
