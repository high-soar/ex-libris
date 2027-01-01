import { Capacitor } from "@capacitor/core";
import { composeStories } from "@storybook/react";
import { act, render, screen } from "@testing-library/react";
import * as Comlink from "comlink";
import { StrictMode, useEffect } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CapacitorAppBridge } from "../bridges/app/capacitorAppBridge";
import { MockAppBridge } from "../bridges/app/mockAppBridge";
import type { AppBridge } from "../bridges/app/types";
import { CapacitorMetadataHttpClient } from "../bridges/http/capacitorMetadataHttpClient";
import { MockMetadataHttpClient } from "../bridges/http/mockMetadataHttpClient";
import type { MetadataHttpClient } from "../bridges/http/types";
import { CapacitorGoogleAuthAdapter } from "../bridges/oauth/capacitorGoogleAuthAdapter";
import { GoogleAuthError } from "../bridges/oauth/googleAuthErrors";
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
import type {
  CoverExtractionProgressSnapshot,
  CoverExtractionScheduler,
  CoverExtractionVolumeUpdateEvent,
  CoverResizeWorkerApi,
} from "../engine/cover/types";
import type {
  CoordinatorHostCallbacks,
  CoordinatorWorkerApi,
} from "../engine/types";
import { useBookshelfUiStateStore } from "../features/bookshelf/bookshelfUiStateStore";
import { useReaderNavigationIntentStore } from "../features/reader/readerNavigationIntentStore";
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
  MetadataEnrichmentProgressSnapshot,
  MetadataEnrichmentScheduler,
  MetadataProviderClient,
} from "../providers/metadata/types";
import { CloudBackupSchedulerCore } from "../providers/sync/CloudBackupSchedulerCore";
import { CoverBackupSchedulerCore } from "../providers/sync/CoverBackupSchedulerCore";
import { CloudBackupError } from "../providers/sync/cloudBackupErrors";
import type {
  CoverBackupProgressSnapshot,
  CoverBackupScheduler,
} from "../providers/sync/coverPackTypes";
import { GoogleDriveAppDataClient } from "../providers/sync/googleDriveAppDataClient";
import { MockDriveAppDataClient } from "../providers/sync/mockDriveAppDataClient";
import type {
  CloudBackupProgressSnapshot,
  CloudBackupScheduler,
  DriveAppDataClient,
} from "../providers/sync/types";
import { useSecretModeStore } from "../shared/bookshelf/secretModeStore";
import {
  INITIAL_CLOUD_BACKUP_SNAPSHOT,
  resetCloudBackupState,
  useCloudBackupStateStore,
} from "../shared/sync/cloudBackupStateStore";
import {
  INITIAL_COVER_BACKUP_SNAPSHOT,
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
import * as dbLifecycle from "../storage/dbLifecycle";
import {
  INITIAL_STORAGE_HEALTH_SNAPSHOT,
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
import { DEFAULT_READER_INPUT_SETTINGS } from "../shared/reader/tapZone";
import { DEFAULT_SHADER_CORRECTION_PARAMS } from "../webgl/shaderParams";
import { ServiceProvider, shouldExposeResetTestDb } from "./ServiceProvider";
import * as stories from "./ServiceProvider.stories";
import type { CoordinatorSessionHandle } from "./coordinatorClient";
import { type ServiceContextValue, useServices } from "./serviceContext";

const { Default, InjectedServices } = composeStories(stories);

function ServicesProbe({
  onCapture,
}: {
  onCapture: (services: ServiceContextValue) => void;
}) {
  const services = useServices();
  onCapture(services);
  return <div data-testid="services-probe-ready">ready</div>;
}

function resetGlobalServices(): void {
  delete window.__exLibrisServices;
}

describe("ServiceProvider", () => {
  beforeEach(async () => {
    diagnosticLogger.clear();
    resetCoverExtractionState();
    resetMetadataEnrichmentState();
    resetCloudBackupState();
    resetCoverBackupState();
    resetDriveSyncState();
    resetStorageHealthState();
    window.sessionStorage.clear();
    resetGlobalServices();
    await resetTestDb();
  });

  afterEach(async () => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    resetCoverExtractionState();
    resetMetadataEnrichmentState();
    resetCloudBackupState();
    resetCoverBackupState();
    resetDriveSyncState();
    resetStorageHealthState();
    window.sessionStorage.clear();
    resetGlobalServices();
    await resetTestDb();
  });

  it("DefaultおよびInjectedServicesストーリーを描画しグローバル初期化フラグを設定すること", () => {
    const { unmount } = render(<Default />);
    expect(screen.getByTestId("story-bridge-kind")).toHaveTextContent(
      "MockAppBridge",
    );
    expect(screen.getByTestId("story-session-factory")).toHaveTextContent(
      "function",
    );
    expect(window.__exLibrisServices?.isReady).toBe(true);
    expect(window.__exLibrisServices?.appBridge).toBeInstanceOf(MockAppBridge);
    expect(window.__exLibrisServices?.resetTestDb).toEqual(
      expect.any(Function),
    );
    unmount();

    resetGlobalServices();

    render(<InjectedServices />);
    expect(screen.getByTestId("story-bridge-kind")).toHaveTextContent(
      "CustomAppBridge",
    );
    expect(window.__exLibrisServices?.isReady).toBe(true);
    expect(window.__exLibrisServices?.appBridge).toBeDefined();
    expect(window.__exLibrisServices?.appBridge).not.toBeInstanceOf(
      MockAppBridge,
    );
    expect(window.__exLibrisServices?.resetTestDb).toEqual(
      expect.any(Function),
    );
  });

  it("Capacitor.isNativePlatform()がfalseのときはMockアダプタとDexie各Repositoryを自動構築し参照維持・CoordinatorへauthBridge結線すること", async () => {
    vi.spyOn(Capacitor, "isNativePlatform").mockReturnValue(false);
    const captured: ServiceContextValue[] = [];

    const { rerender } = render(
      <ServiceProvider>
        <ServicesProbe onCapture={(s) => captured.push(s)} />
      </ServiceProvider>,
    );

    expect(screen.getByTestId("services-probe-ready")).toBeVisible();
    expect(captured).toHaveLength(1);
    expect(captured[0]?.appBridge).toBeInstanceOf(MockAppBridge);
    expect(captured[0]?.volumeKeyBridge).toBeInstanceOf(MockVolumeKeyBridge);
    expect(captured[0]?.createCoordinatorSession).toEqual(expect.any(Function));
    expect(captured[0]?.zipIndexCacheRepo).toBeInstanceOf(
      DexieZipIndexCacheRepository,
    );
    expect(captured[0]?.readingProgressRepo).toBeInstanceOf(
      DexieReadingProgressRepository,
    );
    expect(captured[0]?.readerSettingsRepo).toBeInstanceOf(
      DexieReaderSettingsRepository,
    );
    expect(captured[0]?.googleAuthBridge).toBeInstanceOf(
      GoogleAuthTokenManager,
    );
    expect(captured[0]?.driveSyncRootsRepo).toBeInstanceOf(
      DexieDriveSyncRootsRepository,
    );
    expect(captured[0]?.driveFolderClient).toBeInstanceOf(
      MockDriveFolderClient,
    );
    expect(captured[0]?.seriesRepo).toBeInstanceOf(DexieSeriesRepository);
    expect(captured[0]?.volumesRepo).toBeInstanceOf(DexieVolumesRepository);
    expect(captured[0]?.bookmarksRepo).toBeInstanceOf(DexieBookmarksRepository);
    expect(captured[0]?.collectionsRepo).toBeInstanceOf(
      DexieCollectionsRepository,
    );
    expect(captured[0]?.driveSyncMetaRepo).toBeInstanceOf(
      DexieDriveSyncMetaRepository,
    );
    expect(captured[0]?.driveSyncClient).toBeInstanceOf(MockDriveSyncClient);
    expect(captured[0]?.driveSyncEngine).toBeInstanceOf(DefaultDriveSyncEngine);
    expect(captured[0]?.coverExtractionScheduler).toBeInstanceOf(
      NoopCoverExtractionScheduler,
    );
    expect(captured[0]?.metadataEnrichmentScheduler).toBeInstanceOf(
      MetadataEnrichmentSchedulerCore,
    );
    expect(captured[0]?.cloudBackupSettingsRepo).toBeInstanceOf(
      DexieCloudBackupSettingsRepository,
    );
    expect(captured[0]?.driveAppDataClient).toBeInstanceOf(
      MockDriveAppDataClient,
    );
    expect(captured[0]?.cloudBackupScheduler).toBeInstanceOf(
      CloudBackupSchedulerCore,
    );
    expect(captured[0]?.coverBackupMetaRepo).toBeInstanceOf(
      DexieCoverBackupMetaRepository,
    );
    expect(captured[0]?.coverBackupScheduler).toBeInstanceOf(
      CoverBackupSchedulerCore,
    );
    expect(window.__exLibrisServices).toEqual({
      isReady: true,
      appBridge: captured[0]?.appBridge,
      volumeKeyBridge: captured[0]?.volumeKeyBridge,
      mockVolumeKeyBridge: captured[0]?.volumeKeyBridge,
      resetTestDb: expect.any(Function),
      mockGoogleAuthAdapter: expect.any(MockGoogleAuthAdapter),
      mockDriveFolderClient: captured[0]?.driveFolderClient,
      driveSyncEngine: captured[0]?.driveSyncEngine,
      seriesRepo: captured[0]?.seriesRepo,
      volumesRepo: captured[0]?.volumesRepo,
      bookmarksRepo: captured[0]?.bookmarksRepo,
      collectionsRepo: captured[0]?.collectionsRepo,
      driveSyncMetaRepo: captured[0]?.driveSyncMetaRepo,
      mockDriveSyncClient: captured[0]?.driveSyncClient,
      coverExtractionScheduler: captured[0]?.coverExtractionScheduler,
      mockMetadataHttpClient: captured[0]?.metadataHttpClient,
      metadataRequestController: captured[0]?.metadataRequestController,
      googleBooksMetadataClient: captured[0]?.googleBooksMetadataClient,
      setTestCoverExtractionAutoRun: expect.any(Function),
      metadataEnrichmentScheduler: captured[0]?.metadataEnrichmentScheduler,
      setTestMetadataEnrichmentAutoRun: expect.any(Function),
      cloudBackupSettingsRepo: captured[0]?.cloudBackupSettingsRepo,
      mockDriveAppDataClient: captured[0]?.driveAppDataClient,
      cloudBackupScheduler: captured[0]?.cloudBackupScheduler,
      setTestCloudBackupAutoRun: expect.any(Function),
      coverBackupMetaRepo: captured[0]?.coverBackupMetaRepo,
      coverBackupScheduler: captured[0]?.coverBackupScheduler,
      setTestCoverBackupAutoRun: expect.any(Function),
    });

    // 再レンダー時も同一のサービスインスタンスを維持すること
    rerender(
      <ServiceProvider>
        <ServicesProbe onCapture={(s) => captured.push(s)} />
      </ServiceProvider>,
    );
    expect(captured).toHaveLength(2);
    expect(captured[1]?.appBridge).toBe(captured[0]?.appBridge);
    expect(captured[1]?.volumeKeyBridge).toBe(captured[0]?.volumeKeyBridge);
    expect(captured[1]?.createCoordinatorSession).toBe(
      captured[0]?.createCoordinatorSession,
    );
    expect(captured[1]?.zipIndexCacheRepo).toBe(captured[0]?.zipIndexCacheRepo);
    expect(captured[1]?.readingProgressRepo).toBe(
      captured[0]?.readingProgressRepo,
    );
    expect(captured[1]?.readerSettingsRepo).toBe(
      captured[0]?.readerSettingsRepo,
    );
    expect(captured[1]?.googleAuthBridge).toBe(captured[0]?.googleAuthBridge);
    expect(captured[1]?.driveSyncRootsRepo).toBe(
      captured[0]?.driveSyncRootsRepo,
    );
    expect(captured[1]?.driveFolderClient).toBe(captured[0]?.driveFolderClient);
    expect(captured[1]?.seriesRepo).toBe(captured[0]?.seriesRepo);
    expect(captured[1]?.volumesRepo).toBe(captured[0]?.volumesRepo);
    expect(captured[1]?.bookmarksRepo).toBe(captured[0]?.bookmarksRepo);
    expect(captured[1]?.collectionsRepo).toBe(captured[0]?.collectionsRepo);
    expect(captured[1]?.driveSyncMetaRepo).toBe(captured[0]?.driveSyncMetaRepo);
    expect(captured[1]?.driveSyncClient).toBe(captured[0]?.driveSyncClient);
    expect(captured[1]?.driveSyncEngine).toBe(captured[0]?.driveSyncEngine);
    expect(captured[1]?.coverExtractionScheduler).toBe(
      captured[0]?.coverExtractionScheduler,
    );

    // 公開モック経由のシード後に createCoordinatorSession() を呼ぶと authBridge 経由でトークンが Worker へ同期されること
    window.__exLibrisServices!.mockGoogleAuthAdapter!.seedLinkedSession({
      email: "it@example.com",
      accessToken: "ya29.seeded-provider",
    });
    await expect(
      captured[0]!.googleAuthBridge.getSession(),
    ).resolves.toMatchObject({
      email: "it@example.com",
      accessToken: "ya29.seeded-provider",
    });

    const receivedTokens: Array<string | null> = [];
    let receivedCallbacks: CoordinatorHostCallbacks | null = null;
    class ProviderMockWorker {
      private readonly port1: MessagePort;
      private readonly port2: MessagePort;

      constructor() {
        const channel = new MessageChannel();
        this.port1 = channel.port1;
        this.port2 = channel.port2;
        this.port2.start();
        const remoteImpl: CoordinatorWorkerApi = {
          async openArchive() {
            return { pageCount: 0, entries: [], fromIndexCache: false };
          },
          async requestVisiblePages() {
            return [];
          },
          updateAccessToken(token) {
            receivedTokens.push(token);
          },
          setHostCallbacks(callbacks) {
            receivedCallbacks = callbacks;
          },
          cancelEpochBelow() {},
          async closeArchive() {},
        };
        Comlink.expose(remoteImpl, this.port1);
      }

      postMessage(message: unknown, transfer: Transferable[] = []): void {
        this.port2.postMessage(message, transfer);
      }

      addEventListener(
        type: string,
        listener: EventListenerOrEventListenerObject,
      ): void {
        this.port2.addEventListener(type, listener);
      }

      removeEventListener(
        type: string,
        listener: EventListenerOrEventListenerObject,
      ): void {
        this.port2.removeEventListener(type, listener);
      }

      terminate(): void {
        this.port1.close();
        this.port2.close();
      }
    }

    vi.stubGlobal("Worker", ProviderMockWorker);
    const session = captured[0]!.createCoordinatorSession();
    await vi.waitFor(() => {
      expect(receivedCallbacks).not.toBeNull();
      expect(receivedTokens).toEqual(["ya29.seeded-provider"]);
    });
    session.dispose();
  });

  it("Capacitor.isNativePlatform()がtrueのときはネイティブアダプタを構築しテスト用フックを公開しないこと (R1-12)", async () => {
    vi.spyOn(Capacitor, "isNativePlatform").mockReturnValue(true);
    const restoreSpy = vi
      .spyOn(CapacitorGoogleAuthAdapter.prototype, "restoreSession")
      .mockResolvedValueOnce({ status: "unlinked" });
    const captured: ServiceContextValue[] = [];

    render(
      <ServiceProvider>
        <ServicesProbe onCapture={(s) => captured.push(s)} />
      </ServiceProvider>,
    );

    const capturedServices = captured[0];
    expect(capturedServices?.appBridge).toBeInstanceOf(CapacitorAppBridge);
    expect(capturedServices?.volumeKeyBridge).toBeInstanceOf(
      CapacitorVolumeKeyBridge,
    );
    expect(capturedServices?.googleAuthBridge).toBeInstanceOf(
      GoogleAuthTokenManager,
    );
    expect(capturedServices?.driveFolderClient).toBeInstanceOf(
      GoogleDriveFolderClient,
    );
    expect(capturedServices?.driveSyncClient).toBeInstanceOf(
      GoogleDriveSyncClient,
    );
    expect(capturedServices?.driveSyncEngine).toBeInstanceOf(
      DefaultDriveSyncEngine,
    );
    expect(capturedServices?.driveSyncRootsRepo).toBeInstanceOf(
      DexieDriveSyncRootsRepository,
    );
    await expect(
      capturedServices!.googleAuthBridge.getSession(),
    ).resolves.toBeNull();
    expect(restoreSpy).toHaveBeenCalledTimes(1);

    expect(window.__exLibrisServices).toEqual({
      isReady: true,
      appBridge: capturedServices?.appBridge,
    });
    expect(window.__exLibrisServices?.resetTestDb).toBeUndefined();
    expect("resetTestDb" in window.__exLibrisServices!).toBe(false);
    expect("volumeKeyBridge" in window.__exLibrisServices!).toBe(false);
    expect("mockVolumeKeyBridge" in window.__exLibrisServices!).toBe(false);
    expect("mockGoogleAuthAdapter" in window.__exLibrisServices!).toBe(false);
    expect("mockDriveFolderClient" in window.__exLibrisServices!).toBe(false);
    expect("mockDriveSyncClient" in window.__exLibrisServices!).toBe(false);
    expect("driveSyncEngine" in window.__exLibrisServices!).toBe(false);
    expect("seriesRepo" in window.__exLibrisServices!).toBe(false);
    expect("volumesRepo" in window.__exLibrisServices!).toBe(false);
    expect("bookmarksRepo" in window.__exLibrisServices!).toBe(false);
    expect("collectionsRepo" in window.__exLibrisServices!).toBe(false);
    expect("driveSyncMetaRepo" in window.__exLibrisServices!).toBe(false);
    expect("coverExtractionScheduler" in window.__exLibrisServices!).toBe(
      false,
    );
    expect("setTestCoverExtractionAutoRun" in window.__exLibrisServices!).toBe(
      false,
    );
    expect(capturedServices?.driveAppDataClient).toBeInstanceOf(
      GoogleDriveAppDataClient,
    );
    expect("metadataEnrichmentScheduler" in window.__exLibrisServices!).toBe(
      false,
    );
    expect(
      "setTestMetadataEnrichmentAutoRun" in window.__exLibrisServices!,
    ).toBe(false);
    expect("cloudBackupSettingsRepo" in window.__exLibrisServices!).toBe(false);
    expect("mockDriveAppDataClient" in window.__exLibrisServices!).toBe(false);
    expect("cloudBackupScheduler" in window.__exLibrisServices!).toBe(false);
    expect("setTestCloudBackupAutoRun" in window.__exLibrisServices!).toBe(
      false,
    );
  });

  it("DI props指定時は注入された各種Bridge・Repository・Clientを使用・更新しモック非該当時はグローバル公開しないこと", () => {
    const customBridge1: AppBridge = {
      addBackButtonListener: vi.fn(() => () => {}),
      addAppStateChangeListener: vi.fn(() => () => {}),
      minimizeApp: vi.fn(async () => {}),
      setScreenPrivacyEnabled: vi.fn(async () => {}),
    };
    const customBridge2: AppBridge = {
      addBackButtonListener: vi.fn(() => () => {}),
      addAppStateChangeListener: vi.fn(() => () => {}),
      minimizeApp: vi.fn(async () => {}),
      setScreenPrivacyEnabled: vi.fn(async () => {}),
    };
    const customVolumeKeyBridge1: VolumeKeyBridge = {
      setCaptureEnabled: vi.fn(async () => {}),
      addListener: vi.fn(() => () => {}),
    };
    const customVolumeKeyBridge2 = new MockVolumeKeyBridge();
    const customFactory = vi.fn((): CoordinatorSessionHandle => ({
      api: {} as CoordinatorWorkerApi,
      dispose: vi.fn(),
    }));
    const customRepo1: ZipIndexCacheRepository = {
      get: vi.fn(async () => null),
      put: vi.fn(async () => {}),
      delete: vi.fn(async () => {}),
      clearAll: vi.fn(async () => 0),
    };
    const customRepo2: ZipIndexCacheRepository = {
      get: vi.fn(async () => null),
      put: vi.fn(async () => {}),
      delete: vi.fn(async () => {}),
      clearAll: vi.fn(async () => 0),
    };
    const customProgressRepo1: ReadingProgressRepository = {
      get: vi.fn(async () => null),
      put: vi.fn(async () => {}),
      listByVolumeIds: vi.fn(async () => new Map()),
      listRecentLocal: vi.fn(async () => []),
      delete: vi.fn(async () => {}),
      clearLocal: vi.fn(async () => {}),
    };
    const customProgressRepo2: ReadingProgressRepository = {
      get: vi.fn(async () => null),
      put: vi.fn(async () => {}),
      listByVolumeIds: vi.fn(async () => new Map()),
      listRecentLocal: vi.fn(async () => []),
      delete: vi.fn(async () => {}),
      clearLocal: vi.fn(async () => {}),
    };
    const customSettingsRepo1: ReaderSettingsRepository = {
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
    };
    const customSettingsRepo2: ReaderSettingsRepository = {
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
    };
    const customAuthBridge1: GoogleAuthBridge = {
      getCachedSession: vi.fn(() => null),
      getSession: vi.fn(async () => null),
      signIn: vi.fn(),
      authorizeAppDataScope: vi.fn(),
      signOut: vi.fn(async () => {}),
      getValidAccessToken: vi.fn(async () => "ya29.custom-1"),
      subscribeSession: vi.fn(() => () => {}),
    };
    const customAuthBridge2: GoogleAuthBridge = {
      ...customAuthBridge1,
      getValidAccessToken: vi.fn(async () => "ya29.custom-2"),
    };
    const customSyncRootsRepo1: DriveSyncRootsRepository = {
      listActive: vi.fn(async () => []),
      countEnabled: vi.fn(async () => 0),
      upsertRoot: vi.fn(),
      setEnabled: vi.fn(async () => null),
      setMetadataFetchEnabled: vi.fn(async () => null),
      setSecret: vi.fn(async () => null),
      updateWingSettings: vi.fn(async () => null),
      removeRoot: vi.fn(async () => {}),
    };
    const customSyncRootsRepo2: DriveSyncRootsRepository = {
      listActive: vi.fn(async () => []),
      countEnabled: vi.fn(async () => 1),
      upsertRoot: vi.fn(),
      setEnabled: vi.fn(async () => null),
      setMetadataFetchEnabled: vi.fn(async () => null),
      setSecret: vi.fn(async () => null),
      updateWingSettings: vi.fn(async () => null),
      removeRoot: vi.fn(async () => {}),
    };
    const customFolderClient1: DriveFolderClient = {
      resolveFolderById: vi.fn(),
      listChildFolders: vi.fn(async () => ({
        folders: [],
        nextPageToken: null,
      })),
    };
    const customFolderClient2 = new MockDriveFolderClient();
    const customSeriesRepo1: SeriesRepository = {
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
    const customSeriesRepo2: SeriesRepository = {
      ...customSeriesRepo1,
      listActive: vi.fn(async () => []),
    };
    const customVolumesRepo1: VolumesRepository = {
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
    const customVolumesRepo2: VolumesRepository = {
      ...customVolumesRepo1,
      markTrashedByDriveFileIds: vi.fn(async () => 1),
    };
    const customBookmarksRepo1: BookmarksRepository = {
      listByVolumeId: vi.fn(async () => []),
      listActive: vi.fn(async () => []),
      upsertBookmark: vi.fn(),
      softDeleteBookmark: vi.fn(async () => false),
    };
    const customBookmarksRepo2: BookmarksRepository = {
      ...customBookmarksRepo1,
      softDeleteBookmark: vi.fn(async () => true),
    };
    const customCollectionsRepo1: CollectionsRepository = {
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
    const customCollectionsRepo2: CollectionsRepository = {
      ...customCollectionsRepo1,
      softDeleteCollection: vi.fn(async () => true),
    };
    const customSyncMetaRepo1: DriveSyncMetaRepository = {
      getSyncState: vi.fn(async () => ({
        startPageToken: null,
        lastDriveSyncAt: null,
        syncedRootFolderIds: [],
        syncedFolderIds: null,
      })),
      saveSyncState: vi.fn(),
      clearSyncState: vi.fn(async () => {}),
    };
    const customSyncMetaRepo2: DriveSyncMetaRepository = {
      ...customSyncMetaRepo1,
      clearSyncState: vi.fn(async () => {}),
    };
    const customSyncClient1: DriveSyncClient = {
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
    const customSyncClient2 = new MockDriveSyncClient();
    const customSyncEngine1: DriveSyncEngine = {
      sync: vi.fn(async () => ({
        mode: "skipped-no-roots" as const,
        scannedRoots: 0,
        upsertedVolumes: 0,
        trashedVolumes: 0,
        invalidatedZipCaches: 0,
        syncedAt: 0,
      })),
    };
    const customSyncEngine2: DriveSyncEngine = {
      sync: vi.fn(async () => ({
        mode: "full" as const,
        scannedRoots: 1,
        upsertedVolumes: 0,
        trashedVolumes: 0,
        invalidatedZipCaches: 0,
        syncedAt: 1,
      })),
    };
    const createMockCoverScheduler = (): CoverExtractionScheduler => ({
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
    });
    const customCoverScheduler1 = createMockCoverScheduler();
    const customCoverScheduler2 = createMockCoverScheduler();
    const createMockEnrichmentScheduler = (): MetadataEnrichmentScheduler => ({
      syncQueue: vi.fn(async () => {}),
      pause: vi.fn(),
      resume: vi.fn(),
      retryNotFoundMetadata: vi.fn(async () => 0),
      getSnapshot: vi.fn(() => ({
        phase: "idle" as const,
        totalCount: 0,
        resolvedCount: 0,
        pendingCount: 0,
        notFoundCount: 0,
        lockedCount: 0,
        activeSeriesId: null,
        pauseReasons: [],
      })),
      subscribeProgress: vi.fn(() => () => {}),
      subscribeSeriesUpdated: vi.fn(() => () => {}),
      resetForTest: vi.fn(async () => {}),
      dispose: vi.fn(),
    });
    const customEnrichmentScheduler1 = createMockEnrichmentScheduler();
    const customEnrichmentScheduler2 = createMockEnrichmentScheduler();

    const captured: ServiceContextValue[] = [];

    const { rerender, unmount } = render(
      <ServiceProvider
        appBridge={customBridge1}
        volumeKeyBridge={customVolumeKeyBridge1}
        createCoordinatorSession={customFactory}
        zipIndexCacheRepo={customRepo1}
        readingProgressRepo={customProgressRepo1}
        readerSettingsRepo={customSettingsRepo1}
        googleAuthBridge={customAuthBridge1}
        driveSyncRootsRepo={customSyncRootsRepo1}
        driveFolderClient={customFolderClient1}
        seriesRepo={customSeriesRepo1}
        volumesRepo={customVolumesRepo1}
        bookmarksRepo={customBookmarksRepo1}
        collectionsRepo={customCollectionsRepo1}
        driveSyncMetaRepo={customSyncMetaRepo1}
        driveSyncClient={customSyncClient1}
        driveSyncEngine={customSyncEngine1}
        coverExtractionScheduler={customCoverScheduler1}
        metadataEnrichmentScheduler={customEnrichmentScheduler1}
      >
        <ServicesProbe onCapture={(s) => captured.push(s)} />
      </ServiceProvider>,
    );

    expect(captured[0]?.appBridge).toBe(customBridge1);
    expect(captured[0]?.volumeKeyBridge).toBe(customVolumeKeyBridge1);
    expect(captured[0]?.createCoordinatorSession).toBe(customFactory);
    expect(captured[0]?.zipIndexCacheRepo).toBe(customRepo1);
    expect(captured[0]?.readingProgressRepo).toBe(customProgressRepo1);
    expect(captured[0]?.readerSettingsRepo).toBe(customSettingsRepo1);
    expect(captured[0]?.googleAuthBridge).toBe(customAuthBridge1);
    expect(captured[0]?.driveSyncRootsRepo).toBe(customSyncRootsRepo1);
    expect(captured[0]?.driveFolderClient).toBe(customFolderClient1);
    expect(captured[0]?.seriesRepo).toBe(customSeriesRepo1);
    expect(captured[0]?.volumesRepo).toBe(customVolumesRepo1);
    expect(captured[0]?.bookmarksRepo).toBe(customBookmarksRepo1);
    expect(captured[0]?.collectionsRepo).toBe(customCollectionsRepo1);
    expect(captured[0]?.driveSyncMetaRepo).toBe(customSyncMetaRepo1);
    expect(captured[0]?.driveSyncClient).toBe(customSyncClient1);
    expect(captured[0]?.driveSyncEngine).toBe(customSyncEngine1);
    expect(captured[0]?.coverExtractionScheduler).toBe(customCoverScheduler1);
    expect(captured[0]?.metadataEnrichmentScheduler).toBe(
      customEnrichmentScheduler1,
    );
    expect(window.__exLibrisServices).toEqual({
      isReady: true,
      appBridge: customBridge1,
      volumeKeyBridge: customVolumeKeyBridge1,
      resetTestDb: expect.any(Function),
      driveSyncEngine: customSyncEngine1,
      seriesRepo: customSeriesRepo1,
      volumesRepo: customVolumesRepo1,
      bookmarksRepo: customBookmarksRepo1,
      collectionsRepo: customCollectionsRepo1,
      driveSyncMetaRepo: customSyncMetaRepo1,
      coverExtractionScheduler: customCoverScheduler1,
      mockMetadataHttpClient: captured[0]?.metadataHttpClient,
      metadataRequestController: captured[0]?.metadataRequestController,
      googleBooksMetadataClient: captured[0]?.googleBooksMetadataClient,
      setTestCoverExtractionAutoRun: expect.any(Function),
      metadataEnrichmentScheduler: customEnrichmentScheduler1,
      setTestMetadataEnrichmentAutoRun: expect.any(Function),
      cloudBackupSettingsRepo: captured[0]?.cloudBackupSettingsRepo,
      mockDriveAppDataClient: captured[0]?.driveAppDataClient,
      cloudBackupScheduler: captured[0]?.cloudBackupScheduler,
      setTestCloudBackupAutoRun: expect.any(Function),
      coverBackupMetaRepo: captured[0]?.coverBackupMetaRepo,
      coverBackupScheduler: captured[0]?.coverBackupScheduler,
      setTestCoverBackupAutoRun: expect.any(Function),
    });
    expect("mockVolumeKeyBridge" in window.__exLibrisServices!).toBe(false);
    expect("mockGoogleAuthAdapter" in window.__exLibrisServices!).toBe(false);
    expect("mockDriveFolderClient" in window.__exLibrisServices!).toBe(false);
    expect("mockDriveSyncClient" in window.__exLibrisServices!).toBe(false);

    rerender(
      <ServiceProvider
        appBridge={customBridge2}
        volumeKeyBridge={customVolumeKeyBridge2}
        createCoordinatorSession={customFactory}
        zipIndexCacheRepo={customRepo2}
        readingProgressRepo={customProgressRepo2}
        readerSettingsRepo={customSettingsRepo2}
        googleAuthBridge={customAuthBridge2}
        driveSyncRootsRepo={customSyncRootsRepo2}
        driveFolderClient={customFolderClient2}
        seriesRepo={customSeriesRepo2}
        volumesRepo={customVolumesRepo2}
        bookmarksRepo={customBookmarksRepo2}
        collectionsRepo={customCollectionsRepo2}
        driveSyncMetaRepo={customSyncMetaRepo2}
        driveSyncClient={customSyncClient2}
        driveSyncEngine={customSyncEngine2}
        coverExtractionScheduler={customCoverScheduler2}
        metadataEnrichmentScheduler={customEnrichmentScheduler2}
      >
        <ServicesProbe onCapture={(s) => captured.push(s)} />
      </ServiceProvider>,
    );

    const latest = captured.at(-1);
    expect(latest?.appBridge).toBe(customBridge2);
    expect(latest?.volumeKeyBridge).toBe(customVolumeKeyBridge2);
    expect(latest?.zipIndexCacheRepo).toBe(customRepo2);
    expect(latest?.readingProgressRepo).toBe(customProgressRepo2);
    expect(latest?.readerSettingsRepo).toBe(customSettingsRepo2);
    expect(latest?.googleAuthBridge).toBe(customAuthBridge2);
    expect(latest?.driveSyncRootsRepo).toBe(customSyncRootsRepo2);
    expect(latest?.driveFolderClient).toBe(customFolderClient2);
    expect(latest?.seriesRepo).toBe(customSeriesRepo2);
    expect(latest?.volumesRepo).toBe(customVolumesRepo2);
    expect(latest?.bookmarksRepo).toBe(customBookmarksRepo2);
    expect(latest?.collectionsRepo).toBe(customCollectionsRepo2);
    expect(latest?.driveSyncMetaRepo).toBe(customSyncMetaRepo2);
    expect(latest?.driveSyncClient).toBe(customSyncClient2);
    expect(latest?.driveSyncEngine).toBe(customSyncEngine2);
    expect(latest?.coverExtractionScheduler).toBe(customCoverScheduler2);
    expect(latest?.metadataEnrichmentScheduler).toBe(
      customEnrichmentScheduler2,
    );
    expect(window.__exLibrisServices).toEqual({
      isReady: true,
      appBridge: customBridge2,
      volumeKeyBridge: customVolumeKeyBridge2,
      mockVolumeKeyBridge: customVolumeKeyBridge2,
      resetTestDb: expect.any(Function),
      mockDriveFolderClient: customFolderClient2,
      driveSyncEngine: customSyncEngine2,
      seriesRepo: customSeriesRepo2,
      volumesRepo: customVolumesRepo2,
      bookmarksRepo: customBookmarksRepo2,
      collectionsRepo: customCollectionsRepo2,
      driveSyncMetaRepo: customSyncMetaRepo2,
      mockDriveSyncClient: customSyncClient2,
      coverExtractionScheduler: customCoverScheduler2,
      mockMetadataHttpClient: latest?.metadataHttpClient,
      metadataRequestController: latest?.metadataRequestController,
      googleBooksMetadataClient: latest?.googleBooksMetadataClient,
      setTestCoverExtractionAutoRun: expect.any(Function),
      metadataEnrichmentScheduler: customEnrichmentScheduler2,
      setTestMetadataEnrichmentAutoRun: expect.any(Function),
      cloudBackupSettingsRepo: latest?.cloudBackupSettingsRepo,
      mockDriveAppDataClient: latest?.driveAppDataClient,
      cloudBackupScheduler: latest?.cloudBackupScheduler,
      setTestCloudBackupAutoRun: expect.any(Function),
      coverBackupMetaRepo: latest?.coverBackupMetaRepo,
      coverBackupScheduler: latest?.coverBackupScheduler,
      setTestCoverBackupAutoRun: expect.any(Function),
    });
    expect("mockGoogleAuthAdapter" in window.__exLibrisServices!).toBe(false);

    // 外部注入されたスケジューラはアンマウント時に勝手に dispose しないこと
    unmount();
    expect(customCoverScheduler1.dispose).not.toHaveBeenCalled();
    expect(customCoverScheduler2.dispose).not.toHaveBeenCalled();
    expect(customEnrichmentScheduler1.dispose).not.toHaveBeenCalled();
    expect(customEnrichmentScheduler2.dispose).not.toHaveBeenCalled();
  });

  it("window.__exLibrisServices.resetTestDbが公開され呼び出しによりsyncMeta等のDBテーブル・mockDriveSyncClient・UI/同期/表紙ストアを初期化できること (R1-17)", async () => {
    render(
      <ServiceProvider>
        <div>ready</div>
      </ServiceProvider>,
    );

    await db.syncMeta.put({
      key: "itPollutionGuard",
      value: "stale-record",
    });
    window.sessionStorage.setItem("exLibris:test:coverExtractionAutoRun", "1");
    window.sessionStorage.setItem(
      "exLibris:test:metadataEnrichmentAutoRun",
      "1",
    );
    useCoverExtractionStateStore.getState().applySnapshot({
      phase: "running",
      totalCount: 5,
      readyCount: 2,
      pendingCount: 2,
      errorCount: 1,
      activeVolumeId: "vol-1",
      pauseReasons: [],
    });
    useMetadataEnrichmentStateStore.getState().applySnapshot({
      phase: "running",
      totalCount: 4,
      resolvedCount: 1,
      pendingCount: 2,
      notFoundCount: 1,
      lockedCount: 0,
      activeSeriesId: "series-1",
      pauseReasons: [],
    });
    useBookshelfUiStateStore.setState({
      scrollY: 320,
      sortOrder: "titleAsc",
      seriesDetailScroll: { seriesId: "s-stale", scrollY: 150 },
    });
    useDriveSyncStateStore.setState({
      phase: "completed",
      lastSyncedAt: 1_700_000_000_000,
      isLastSyncedAtLoaded: true,
      completedSyncCount: 3,
    });
    useSecretModeStore.getState().setSecretVisible(true);
    expect(useSecretModeStore.getState().isSecretVisible).toBe(true);
    useReaderNavigationIntentStore
      .getState()
      .setBookmarkJumpIntent("vol-reset", 9);
    expect(useReaderNavigationIntentStore.getState().intent).not.toBeNull();
    await window.__exLibrisServices!.mockVolumeKeyBridge!.setCaptureEnabled(
      true,
    );
    expect(
      window.__exLibrisServices!.mockVolumeKeyBridge!.isCaptureEnabled(),
    ).toBe(true);
    expect(await db.syncMeta.count()).toBe(1);
    const mockVolumeKeyResetSpy = vi.spyOn(
      window.__exLibrisServices!.mockVolumeKeyBridge!,
      "reset",
    );
    const mockSyncResetSpy = vi.spyOn(
      window.__exLibrisServices!.mockDriveSyncClient!,
      "reset",
    );
    const schedulerResetSpy = vi.spyOn(
      window.__exLibrisServices!.coverExtractionScheduler!,
      "resetForTest",
    );
    const enrichmentResetSpy = vi.spyOn(
      window.__exLibrisServices!.metadataEnrichmentScheduler!,
      "resetForTest",
    );

    const resetFn = window.__exLibrisServices?.resetTestDb;
    expect(resetFn).toEqual(expect.any(Function));
    await resetFn!();

    expect(await db.syncMeta.count()).toBe(0);
    expect(
      window.sessionStorage.getItem("exLibris:test:coverExtractionAutoRun"),
    ).toBeNull();
    expect(
      window.sessionStorage.getItem("exLibris:test:metadataEnrichmentAutoRun"),
    ).toBeNull();
    expect(mockVolumeKeyResetSpy).toHaveBeenCalledTimes(1);
    expect(
      window.__exLibrisServices!.mockVolumeKeyBridge!.isCaptureEnabled(),
    ).toBe(false);
    expect(
      window.__exLibrisServices!.mockVolumeKeyBridge!.captureEnabledCalls,
    ).toEqual([]);
    expect(schedulerResetSpy).toHaveBeenCalledTimes(1);
    expect(enrichmentResetSpy).toHaveBeenCalledTimes(1);
    expect(mockSyncResetSpy).toHaveBeenCalledTimes(1);
    expect(useCoverExtractionStateStore.getState()).toMatchObject({
      phase: "idle",
      totalCount: 0,
      readyCount: 0,
      pendingCount: 0,
      errorCount: 0,
      activeVolumeId: null,
      pauseReasons: [],
    });
    expect(useMetadataEnrichmentStateStore.getState()).toMatchObject({
      phase: "idle",
      totalCount: 0,
      resolvedCount: 0,
      pendingCount: 0,
      notFoundCount: 0,
      lockedCount: 0,
      activeSeriesId: null,
      pauseReasons: [],
    });
    expect(useBookshelfUiStateStore.getState()).toMatchObject({
      scrollY: 0,
      sortOrder: "lastReadDesc",
      seriesDetailScroll: null,
    });
    expect(useDriveSyncStateStore.getState()).toMatchObject({
      phase: "idle",
      lastSyncedAt: null,
      isLastSyncedAtLoaded: false,
      completedSyncCount: 0,
    });
    expect(useSecretModeStore.getState().isSecretVisible).toBe(false);
    expect(useReaderNavigationIntentStore.getState().intent).toBeNull();
  });

  it("shouldExposeResetTestDbがネイティブ実機および通常本番ブラウザではfalse、非ネイティブかつDEV/test/WebDriverではtrueを返すこと (R1-12)", () => {
    // 1. ネイティブ実機は DEV / test / WebDriver が true でも必ず false
    expect(
      shouldExposeResetTestDb({
        isNativePlatform: true,
        isDev: true,
        mode: "test",
        isWebDriver: true,
      }),
    ).toBe(false);

    // 2. 非ネイティブ環境で DEV / mode==="test" / isWebDriver のいずれかが true なら true
    expect(
      shouldExposeResetTestDb({
        isNativePlatform: false,
        isDev: true,
        mode: "production",
        isWebDriver: false,
      }),
    ).toBe(true);
    expect(
      shouldExposeResetTestDb({
        isNativePlatform: false,
        isDev: false,
        mode: "test",
        isWebDriver: false,
      }),
    ).toBe(true);
    expect(
      shouldExposeResetTestDb({
        isNativePlatform: false,
        isDev: false,
        mode: "production",
        isWebDriver: true,
      }),
    ).toBe(true);

    // 3. 非ネイティブの通常本番ブラウザ (DEV=false, mode="production", isWebDriver=false) は false
    expect(
      shouldExposeResetTestDb({
        isNativePlatform: false,
        isDev: false,
        mode: "production",
        isWebDriver: false,
      }),
    ).toBe(false);

    // 4. navigator フォールバック判定 (undefined / webdriver=false / webdriver=true)
    vi.stubGlobal("navigator", undefined);
    expect(
      shouldExposeResetTestDb({
        isNativePlatform: false,
        isDev: false,
        mode: "production",
      }),
    ).toBe(false);

    vi.stubGlobal("navigator", { webdriver: false });
    expect(
      shouldExposeResetTestDb({
        isNativePlatform: false,
        isDev: false,
        mode: "production",
      }),
    ).toBe(false);

    vi.stubGlobal("navigator", { webdriver: true });
    expect(
      shouldExposeResetTestDb({
        isNativePlatform: false,
        isDev: false,
        mode: "production",
      }),
    ).toBe(true);

    // 5. 引数省略時のデフォルト環境判定
    vi.spyOn(Capacitor, "isNativePlatform").mockReturnValue(false);
    expect(shouldExposeResetTestDb()).toBe(true);
    vi.spyOn(Capacitor, "isNativePlatform").mockReturnValue(true);
    expect(shouldExposeResetTestDb()).toBe(false);
  });

  it("WebDriver環境でMockGoogleAuthAdapterのサインイン/サインアウトをsessionStorageへ永続化しリロード時にサイレント復元、resetTestDbで初期化すること", async () => {
    vi.spyOn(Capacitor, "isNativePlatform").mockReturnValue(false);
    vi.stubGlobal("navigator", { webdriver: true });

    // 1. サインインすると sessionStorage へ永続化され、再マウント後も復元されること
    const captured1: ServiceContextValue[] = [];
    const { unmount: unmount1 } = render(
      <ServiceProvider>
        <ServicesProbe onCapture={(s) => captured1.push(s)} />
      </ServiceProvider>,
    );
    const signedIn = await captured1[0]!.googleAuthBridge.signIn();
    expect(signedIn.email).toBe("reader@example.com");
    unmount1();

    const captured2: ServiceContextValue[] = [];
    const { unmount: unmount2 } = render(
      <ServiceProvider>
        <ServicesProbe onCapture={(s) => captured2.push(s)} />
      </ServiceProvider>,
    );
    const restored = await captured2[0]!.googleAuthBridge.getSession();
    expect(restored).toMatchObject({
      email: "reader@example.com",
      accessToken: signedIn.accessToken,
      hasAppDataScope: true,
    });

    // 1b. hasAppDataScope: false の永続化・復元
    window.sessionStorage.setItem(
      "exLibris:test:mockGoogleAuthSession",
      JSON.stringify({
        email: "legacy-scope@example.com",
        accessToken: "tok-readonly-only",
        hasAppDataScope: false,
      }),
    );
    const capturedReadonly: ServiceContextValue[] = [];
    const { unmount: unmountReadonly } = render(
      <ServiceProvider>
        <ServicesProbe onCapture={(s) => capturedReadonly.push(s)} />
      </ServiceProvider>,
    );
    expect(
      await capturedReadonly[0]!.googleAuthBridge.getSession(),
    ).toMatchObject({
      email: "legacy-scope@example.com",
      accessToken: "tok-readonly-only",
      hasAppDataScope: false,
    });
    unmountReadonly();

    // 1c. 旧フォーマット（hasAppDataScope 省略）および非 boolean 値は true へ後方互換補完
    for (const compatPayload of [
      { email: "compat@example.com", accessToken: "tok-compat" },
      {
        email: "compat-bad@example.com",
        accessToken: "tok-compat-bad",
        hasAppDataScope: "yes",
      },
    ]) {
      window.sessionStorage.setItem(
        "exLibris:test:mockGoogleAuthSession",
        JSON.stringify(compatPayload),
      );
      const capturedCompat: ServiceContextValue[] = [];
      const { unmount: unmountCompat } = render(
        <ServiceProvider>
          <ServicesProbe onCapture={(s) => capturedCompat.push(s)} />
        </ServiceProvider>,
      );
      expect(
        await capturedCompat[0]!.googleAuthBridge.getSession(),
      ).toMatchObject({
        email: compatPayload.email,
        accessToken: compatPayload.accessToken,
        hasAppDataScope: true,
      });
      unmountCompat();
    }

    // 1d. 増分認可のキャンセル/成功後も sessionStorage の hasAppDataScope が同期されること
    window.sessionStorage.setItem(
      "exLibris:test:mockGoogleAuthSession",
      JSON.stringify({
        email: "upgrade@example.com",
        accessToken: "tok-before",
        hasAppDataScope: false,
      }),
    );
    const capturedUpgrade: ServiceContextValue[] = [];
    const { unmount: unmountUpgrade } = render(
      <ServiceProvider>
        <ServicesProbe onCapture={(s) => capturedUpgrade.push(s)} />
      </ServiceProvider>,
    );
    const upgraded =
      await capturedUpgrade[0]!.googleAuthBridge.authorizeAppDataScope();
    expect(upgraded.hasAppDataScope).toBe(true);
    expect(
      JSON.parse(
        window.sessionStorage.getItem("exLibris:test:mockGoogleAuthSession") ??
          "{}",
      ),
    ).toMatchObject({
      email: "upgrade@example.com",
      accessToken: upgraded.accessToken,
      hasAppDataScope: true,
    });
    unmountUpgrade();

    // 2. resetTestDb() で DB・モックアダプタ・sessionStorage がまとめて初期化されること
    await db.syncMeta.put({ key: "authResetCheck", value: "1" });
    await window.__exLibrisServices?.resetTestDb?.();
    expect(await db.syncMeta.count()).toBe(0);
    expect(
      window.__exLibrisServices?.mockGoogleAuthAdapter?.getLinkedState().linked,
    ).toBe(false);
    expect(capturedUpgrade[0]!.googleAuthBridge.getCachedSession()).toBeNull();
    expect(
      capturedUpgrade[0]!.cloudBackupScheduler.getSnapshot().pauseReasons,
    ).toContain("unauthenticated");
    unmount2();

    const captured3: ServiceContextValue[] = [];
    const { unmount: unmount3 } = render(
      <ServiceProvider>
        <ServicesProbe onCapture={(s) => captured3.push(s)} />
      </ServiceProvider>,
    );
    expect(await captured3[0]!.googleAuthBridge.getSession()).toBeNull();

    // 3. サインイン後のサインアウトで永続状態が削除されること
    await captured3[0]!.googleAuthBridge.signIn();
    await captured3[0]!.googleAuthBridge.signOut();
    unmount3();

    const captured4: ServiceContextValue[] = [];
    const { unmount: unmount4 } = render(
      <ServiceProvider>
        <ServicesProbe onCapture={(s) => captured4.push(s)} />
      </ServiceProvider>,
    );
    expect(await captured4[0]!.googleAuthBridge.getSession()).toBeNull();
    unmount4();

    // 4. 不正 JSON や null / 非オブジェクト / 必須フィールド欠損値、sessionStorage 例外時は安全に未連携開始となること
    for (const invalidPayload of [
      "{bad",
      "null",
      "123",
      JSON.stringify({ email: 123, accessToken: "tok" }),
      JSON.stringify({ email: "only@example.com" }),
    ]) {
      window.sessionStorage.setItem(
        "exLibris:test:mockGoogleAuthSession",
        invalidPayload,
      );
      const capturedInvalid: ServiceContextValue[] = [];
      const { unmount: unmountInvalid } = render(
        <ServiceProvider>
          <ServicesProbe onCapture={(s) => capturedInvalid.push(s)} />
        </ServiceProvider>,
      );
      expect(
        await capturedInvalid[0]!.googleAuthBridge.getSession(),
      ).toBeNull();
      unmountInvalid();
    }

    const getItemSpy = vi
      .spyOn(Storage.prototype, "getItem")
      .mockImplementation(() => {
        throw new Error("storage blocked");
      });
    const setItemSpy = vi
      .spyOn(Storage.prototype, "setItem")
      .mockImplementation(() => {
        throw new Error("storage quota");
      });
    const capturedErr: ServiceContextValue[] = [];
    const { unmount: unmountErr } = render(
      <ServiceProvider>
        <ServicesProbe onCapture={(s) => capturedErr.push(s)} />
      </ServiceProvider>,
    );
    expect(await capturedErr[0]!.googleAuthBridge.getSession()).toBeNull();
    await capturedErr[0]!.googleAuthBridge.signIn();
    unmountErr();
    getItemSpy.mockRestore();
    setItemSpy.mockRestore();

    // 5. 非 WebDriver 環境では sessionStorage に保存済みでも復元せず書き込まないこと
    window.sessionStorage.setItem(
      "exLibris:test:mockGoogleAuthSession",
      JSON.stringify({ email: "ignored@example.com", accessToken: "tok" }),
    );
    vi.stubGlobal("navigator", { webdriver: false });
    const capturedNonWd: ServiceContextValue[] = [];
    const { unmount: unmountNonWd } = render(
      <ServiceProvider>
        <ServicesProbe onCapture={(s) => capturedNonWd.push(s)} />
      </ServiceProvider>,
    );
    expect(await capturedNonWd[0]!.googleAuthBridge.getSession()).toBeNull();
    unmountNonWd();

    // 6. カスタム googleAuthBridge / driveFolderClient 指定時の resetTestDb() もエラーなく動作すること
    const customAuth: GoogleAuthBridge = {
      getCachedSession: vi.fn(() => null),
      getSession: vi.fn(async () => null),
      signIn: vi.fn(async () => {
        throw new Error("unused");
      }),
      authorizeAppDataScope: vi.fn(async () => {
        throw new Error("unused");
      }),
      signOut: vi.fn(async () => undefined),
      getValidAccessToken: vi.fn(async () => "tok"),
      subscribeSession: vi.fn(() => () => undefined),
    };
    const customFolderClient: DriveFolderClient = {
      listChildFolders: vi.fn(async () => ({
        folders: [],
        nextPageToken: null,
      })),
      resolveFolderById: vi.fn(async () => ({ id: "f1", name: "Folder 1" })),
    };
    render(
      <ServiceProvider
        googleAuthBridge={customAuth}
        driveFolderClient={customFolderClient}
      >
        <div>custom</div>
      </ServiceProvider>,
    );
    await window.__exLibrisServices?.resetTestDb?.();
  });

  it("Worker利用可能環境でネイティブ・通常Webプレビュー・WebDriver別のCoverExtractionSchedulerを構築し、アンマウント解放およびWebDriver制御を行うこと (AC-COV-02, AC-COV-07)", async () => {
    const coverBlob = new Blob(["webp-bytes"], { type: "image/webp" });
    let workerCreatedCount = 0;
    let workerTerminatedCount = 0;

    class MockCoverWorker {
      private readonly port1: MessagePort;
      private readonly port2: MessagePort;

      constructor() {
        workerCreatedCount += 1;
        const channel = new MessageChannel();
        this.port1 = channel.port1;
        this.port2 = channel.port2;
        this.port2.start();
        const remoteImpl: CoverResizeWorkerApi = {
          async encodeCoverWebp() {
            return { blob: coverBlob, width: 1, height: 1 };
          },
        };
        Comlink.expose(remoteImpl, this.port1);
      }

      postMessage(message: unknown, transfer: Transferable[] = []): void {
        this.port2.postMessage(message, transfer);
      }

      addEventListener(
        type: string,
        listener: EventListenerOrEventListenerObject,
      ): void {
        this.port2.addEventListener(type, listener);
      }

      removeEventListener(
        type: string,
        listener: EventListenerOrEventListenerObject,
      ): void {
        this.port2.removeEventListener(type, listener);
      }

      terminate(): void {
        workerTerminatedCount += 1;
        this.port1.close();
        this.port2.close();
      }
    }

    vi.stubGlobal("Worker", MockCoverWorker);
    const fetchSpy = vi.fn<typeof fetch>();
    vi.stubGlobal("fetch", fetchSpy);

    const seedOnePendingVolume = async () => {
      await db.driveSyncRoots.put({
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
      });
      await db.series.put({
        id: "series-1",
        title: "テスト作品",
        titleReading: "てすとさくひん",
        authors: [],
        publisher: "",
        label: "",
        tags: [],
        synopsis: "",
        publicationStatus: "unknown",
        knownTotalVolumes: null,
        externalIds: {},
        metadataStatus: "pending",
        sourceTitleKeys: ["テスト作品"],
        metadataLocked: false,
        representativeVolumeId: "vol-1",
        readerPresetJson: null,
        lastReadAt: null,
        addedAt: 1,
        updatedAt: 1,
        deletedAt: null,
      });
      await db.volumes.put({
        id: "vol-1",
        seriesId: "series-1",
        volumeNumber: 1,
        volumeLabel: "第01巻",
        rawFileName: "test_01.zip",
        driveFileId: "drive-file-1",
        parentFolderId: "root-1",
        rootFolderId: "root-1",
        fileSize: 4096,
        md5Checksum: "md5-1",
        driveModifiedTime: 1,
        coverBlob: null,
        coverStatus: "pending",
        coverCropMode: "auto",
        coverPageIndex: 0,
        coverUpdatedAt: null,
        isTrashed: 0,
        addedAt: 1,
        updatedAt: 1,
      });
    };

    const linkedSession: GoogleAuthSession = {
      email: "reader@example.com",
      accessToken: "ya29.cover-token",
      expiresAt: Date.now() + 3_600_000,
      hasAppDataScope: true,
    };
    const createLinkedAuth = (): GoogleAuthBridge => ({
      getCachedSession: vi.fn(() => linkedSession),
      getSession: vi.fn(async () => linkedSession),
      signIn: vi.fn(async () => linkedSession),
      authorizeAppDataScope: vi.fn(async () => linkedSession),
      signOut: vi.fn(async () => {}),
      getValidAccessToken: vi.fn(async () => linkedSession.accessToken),
      subscribeSession: vi.fn(() => () => {}),
    });

    // 1. 通常 Web プレビュー (!isNative && !webdriver): MockCoverArchiveRangeReader で fetch ゼロ完結 + StrictMode 再生成・アンマウント dispose
    vi.spyOn(Capacitor, "isNativePlatform").mockReturnValue(false);
    vi.stubGlobal("navigator", { webdriver: false });
    await seedOnePendingVolume();

    const capturedWeb: ServiceContextValue[] = [];
    const { unmount: unmountWeb } = render(
      <StrictMode>
        <ServiceProvider googleAuthBridge={createLinkedAuth()}>
          <ServicesProbe onCapture={(s) => capturedWeb.push(s)} />
        </ServiceProvider>
      </StrictMode>,
    );

    const webScheduler = capturedWeb.at(-1)!.coverExtractionScheduler;
    expect(webScheduler).toBeInstanceOf(CoverExtractionSchedulerCore);
    await vi.waitFor(async () => {
      const vol = await db.volumes.get("vol-1");
      expect(vol?.coverStatus).toBe("ready");
    });
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(workerCreatedCount).toBeGreaterThanOrEqual(1);

    const disposeSpy = vi.spyOn(webScheduler, "dispose");
    unmountWeb();
    expect(disposeSpy).toHaveBeenCalledTimes(1);
    expect(workerTerminatedCount).toBe(workerCreatedCount);

    // 2. WebDriver 環境 (!isNative && webdriver=true): 初期 pause("test-harness") -> setTestCoverExtractionAutoRun(true/false) -> reload 継続 -> resetTestDb 再適用
    await resetTestDb();
    await seedOnePendingVolume();
    vi.stubGlobal("navigator", { webdriver: true });
    fetchSpy.mockResolvedValue(new Response("not-found", { status: 404 }));

    const capturedWd: ServiceContextValue[] = [];
    const { unmount: unmountWd } = render(
      <ServiceProvider googleAuthBridge={createLinkedAuth()}>
        <ServicesProbe onCapture={(s) => capturedWd.push(s)} />
      </ServiceProvider>,
    );

    const wdScheduler = capturedWd[0]!.coverExtractionScheduler;
    expect(wdScheduler).toBeInstanceOf(CoverExtractionSchedulerCore);
    await vi.waitFor(() => {
      expect(wdScheduler.getSnapshot().pauseReasons).toContain("test-harness");
    });
    expect(fetchSpy).not.toHaveBeenCalled();

    // setTestCoverExtractionAutoRun(true) で sessionStorage 保存 + resume("test-harness") + syncQueue -> 実 GoogleDriveRangeReader 発火 + diagnosticLogger 記録
    act(() => {
      window.__exLibrisServices!.setTestCoverExtractionAutoRun!(true);
    });
    expect(
      window.sessionStorage.getItem("exLibris:test:coverExtractionAutoRun"),
    ).toBe("1");
    await vi.waitFor(async () => {
      const vol = await db.volumes.get("vol-1");
      expect(vol?.coverStatus).toBe("error");
    });
    expect(fetchSpy).toHaveBeenCalled();
    expect(
      diagnosticLogger
        .getEntries()
        .some((entry) => entry.scope === "cover" && entry.level === "error"),
    ).toBe(true);

    // reload 相当の再マウント時は sessionStorage="1" により test-harness なしで起動すること
    unmountWd();
    const capturedReload: ServiceContextValue[] = [];
    const { unmount: unmountReload } = render(
      <ServiceProvider googleAuthBridge={createLinkedAuth()}>
        <ServicesProbe onCapture={(s) => capturedReload.push(s)} />
      </ServiceProvider>,
    );
    expect(
      capturedReload[0]!.coverExtractionScheduler.getSnapshot().pauseReasons,
    ).not.toContain("test-harness");

    // setTestCoverExtractionAutoRun(false) でフラグ削除 + pause("test-harness")
    act(() => {
      window.__exLibrisServices!.setTestCoverExtractionAutoRun!(false);
    });
    expect(
      window.sessionStorage.getItem("exLibris:test:coverExtractionAutoRun"),
    ).toBeNull();
    expect(
      capturedReload[0]!.coverExtractionScheduler.getSnapshot().pauseReasons,
    ).toContain("test-harness");

    // resetTestDb() でフラグ消去・resetForTest・WebDriver 時 pause("test-harness") 再適用
    window.sessionStorage.setItem("exLibris:test:coverExtractionAutoRun", "1");
    await window.__exLibrisServices!.resetTestDb!();
    expect(
      window.sessionStorage.getItem("exLibris:test:coverExtractionAutoRun"),
    ).toBeNull();
    expect(
      capturedReload[0]!.coverExtractionScheduler.getSnapshot().pauseReasons,
    ).toContain("test-harness");
    unmountReload();

    // 3. Android ネイティブ環境 (isNative=true): 実 GoogleDriveRangeReader が構築され test-harness なしで稼働すること
    await resetTestDb();
    await seedOnePendingVolume();
    fetchSpy.mockClear();
    fetchSpy.mockResolvedValue(new Response("not-found", { status: 404 }));
    vi.spyOn(Capacitor, "isNativePlatform").mockReturnValue(true);

    const capturedNative: ServiceContextValue[] = [];
    const { unmount: unmountNative } = render(
      <ServiceProvider googleAuthBridge={createLinkedAuth()}>
        <ServicesProbe onCapture={(s) => capturedNative.push(s)} />
      </ServiceProvider>,
    );
    expect(capturedNative[0]!.coverExtractionScheduler).toBeInstanceOf(
      CoverExtractionSchedulerCore,
    );
    expect(
      capturedNative[0]!.coverExtractionScheduler.getSnapshot().pauseReasons,
    ).not.toContain("test-harness");
    await vi.waitFor(async () => {
      const vol = await db.volumes.get("vol-1");
      expect(vol?.coverStatus).toBe("error");
    });
    expect(fetchSpy).toHaveBeenCalled();
    unmountNative();

    // 4. sessionStorage 例外時も安全にフォールバックすること
    vi.spyOn(Capacitor, "isNativePlatform").mockReturnValue(false);
    vi.stubGlobal("navigator", { webdriver: true });
    const getItemSpy = vi
      .spyOn(Storage.prototype, "getItem")
      .mockImplementation(() => {
        throw new Error("blocked");
      });
    const setItemSpy = vi
      .spyOn(Storage.prototype, "setItem")
      .mockImplementation(() => {
        throw new Error("blocked");
      });
    const removeItemSpy = vi
      .spyOn(Storage.prototype, "removeItem")
      .mockImplementation(() => {
        throw new Error("blocked");
      });
    const { unmount: unmountStorageErr } = render(
      <ServiceProvider googleAuthBridge={createLinkedAuth()}>
        <div>storage-err</div>
      </ServiceProvider>,
    );
    window.__exLibrisServices!.setTestCoverExtractionAutoRun!(true);
    window.__exLibrisServices!.setTestCoverExtractionAutoRun!(false);
    unmountStorageErr();
    getItemSpy.mockRestore();
    setItemSpy.mockRestore();
    removeItemSpy.mockRestore();
  });

  it("coverExtractionStateStore・GoogleAuthBridge・driveSyncStateStoreの変化をcoverExtractionSchedulerへ自動連携すること (AC-COV-02, AC-COV-07)", async () => {
    let progressListener:
      ((snapshot: CoverExtractionProgressSnapshot) => void) | null = null;
    const initialSnapshot: CoverExtractionProgressSnapshot = {
      phase: "paused",
      totalCount: 3,
      readyCount: 1,
      pendingCount: 2,
      errorCount: 0,
      activeVolumeId: null,
      pauseReasons: ["unauthenticated"],
    };
    const scheduler: CoverExtractionScheduler = {
      syncQueue: vi.fn(async () => {}),
      setViewportVolumeIds: vi.fn(),
      pause: vi.fn(),
      resume: vi.fn(),
      retryFailedCovers: vi.fn(async () => 0),
      reextractSeriesCovers: vi.fn(async () => 0),
      notifyVolumesPending: vi.fn(async () => {}),
      notifyVolumesRestored: vi.fn(),
      getSnapshot: vi.fn(() => initialSnapshot),
      subscribeProgress: vi.fn((listener) => {
        progressListener = listener;
        return () => {
          progressListener = null;
        };
      }),
      subscribeVolumeUpdated: vi.fn(() => () => {}),
      resetForTest: vi.fn(async () => {}),
      dispose: vi.fn(),
    };

    const sessionA: GoogleAuthSession = {
      email: "user@example.com",
      accessToken: "ya29.auth",
      expiresAt: Date.now() + 3_600_000,
      hasAppDataScope: true,
    };
    const authListeners = new Set<
      (session: GoogleAuthSession | null) => void
    >();
    const emitAuth = (session: GoogleAuthSession | null) => {
      for (const listener of [...authListeners]) {
        listener(session);
      }
    };
    let resolveInitialSession!: (session: GoogleAuthSession | null) => void;
    const initialSessionPromise = new Promise<GoogleAuthSession | null>(
      (resolve) => {
        resolveInitialSession = resolve;
      },
    );
    const authBridge: GoogleAuthBridge = {
      getCachedSession: vi.fn(() => null),
      getSession: vi.fn(() => initialSessionPromise),
      signIn: vi.fn(async () => sessionA),
      authorizeAppDataScope: vi.fn(async () => sessionA),
      signOut: vi.fn(async () => {}),
      getValidAccessToken: vi.fn(async () => sessionA.accessToken),
      subscribeSession: vi.fn((listener) => {
        authListeners.add(listener);
        return () => {
          authListeners.delete(listener);
        };
      }),
    };

    // 初期 syncing 状態からマウント
    useDriveSyncStateStore.setState({ phase: "syncing" });

    const { unmount } = render(
      <ServiceProvider
        googleAuthBridge={authBridge}
        coverExtractionScheduler={scheduler}
      >
        <div>sync-test</div>
      </ServiceProvider>,
    );

    // 1. 初期スナップショット即時反映 + 以降の進捗通知反映
    expect(useCoverExtractionStateStore.getState()).toMatchObject(
      initialSnapshot,
    );
    act(() => {
      progressListener?.({
        phase: "running",
        totalCount: 3,
        readyCount: 2,
        pendingCount: 1,
        errorCount: 0,
        activeVolumeId: "vol-2",
        pauseReasons: [],
      });
    });
    expect(useCoverExtractionStateStore.getState()).toMatchObject({
      phase: "running",
      readyCount: 2,
      pendingCount: 1,
      activeVolumeId: "vol-2",
    });

    // 2. 初期 syncing による pause("drive-sync") と syncing -> completed -> idle の遷移
    expect(scheduler.pause).toHaveBeenCalledWith("drive-sync");
    act(() => {
      useDriveSyncStateStore.setState({ phase: "completed" });
    });
    expect(scheduler.resume).toHaveBeenCalledWith("drive-sync");
    expect(scheduler.syncQueue).toHaveBeenCalledTimes(1);

    // 非 syncing 間の遷移 (completed -> idle) では不要な pause/resume を呼ばない
    act(() => {
      useDriveSyncStateStore.setState({ phase: "idle" });
    });
    expect(scheduler.syncQueue).toHaveBeenCalledTimes(1);

    // idle -> syncing で再度 pause("drive-sync")
    act(() => {
      useDriveSyncStateStore.setState({ phase: "syncing" });
    });
    expect(scheduler.pause).toHaveBeenLastCalledWith("drive-sync");

    // 3. 初期未認証キャッシュ時の pause("unauthenticated") -> getSession 解決で hydrateAndResume 完了後に resume + syncQueue
    expect(scheduler.pause).toHaveBeenCalledWith("unauthenticated");
    await act(async () => {
      resolveInitialSession(sessionA);
      await initialSessionPromise;
    });
    await vi.waitFor(() => {
      expect(scheduler.resume).toHaveBeenCalledWith("unauthenticated");
      expect(scheduler.syncQueue).toHaveBeenCalledTimes(2);
    });

    // subscribeSession によるログアウト/再ログイン
    act(() => {
      emitAuth(null);
    });
    expect(scheduler.pause).toHaveBeenLastCalledWith("unauthenticated");
    vi.mocked(scheduler.resume).mockClear();
    act(() => {
      emitAuth(sessionA);
    });
    await vi.waitFor(() => {
      expect(scheduler.resume).toHaveBeenLastCalledWith("unauthenticated");
      expect(scheduler.syncQueue).toHaveBeenCalledTimes(3);
    });

    unmount();
    expect(progressListener).toBeNull();
    expect(authListeners.size).toBe(0);

    // 4. getSession() が null 解決・失敗・アンマウント後解決のケース
    resetDriveSyncState();
    const scheduler2: CoverExtractionScheduler = {
      ...scheduler,
      pause: vi.fn(),
      resume: vi.fn(),
      syncQueue: vi.fn(async () => {}),
    };
    const failingAuth: GoogleAuthBridge = {
      ...authBridge,
      getCachedSession: vi.fn(() => null),
      getSession: vi.fn(async () => {
        throw new Error("auth failed");
      }),
      subscribeSession: vi.fn(() => () => {}),
    };
    const { unmount: unmountFail } = render(
      <ServiceProvider
        googleAuthBridge={failingAuth}
        coverExtractionScheduler={scheduler2}
      >
        <div>fail</div>
      </ServiceProvider>,
    );
    await vi.waitFor(() => {
      expect(scheduler2.pause).toHaveBeenCalledTimes(2);
    });
    expect(scheduler2.pause).toHaveBeenNthCalledWith(1, "unauthenticated");
    expect(scheduler2.pause).toHaveBeenNthCalledWith(2, "unauthenticated");
    expect(scheduler2.resume).not.toHaveBeenCalledWith("unauthenticated");
    unmountFail();

    // アンマウント後の遅延 getSession resolve / reject は無視されること
    const scheduler3: CoverExtractionScheduler = {
      ...scheduler,
      pause: vi.fn(),
      resume: vi.fn(),
      syncQueue: vi.fn(async () => {}),
    };
    let resolveLate!: (s: GoogleAuthSession | null) => void;
    const latePromise = new Promise<GoogleAuthSession | null>((r) => {
      resolveLate = r;
    });
    const lateAuth: GoogleAuthBridge = {
      ...authBridge,
      getCachedSession: vi.fn(() => null),
      getSession: vi.fn(() => latePromise),
      subscribeSession: vi.fn(() => () => {}),
    };
    const { unmount: unmountLate } = render(
      <ServiceProvider
        googleAuthBridge={lateAuth}
        coverExtractionScheduler={scheduler3}
      >
        <div>late</div>
      </ServiceProvider>,
    );
    unmountLate();
    await act(async () => {
      resolveLate(sessionA);
      await latePromise;
    });
    expect(scheduler3.resume).not.toHaveBeenCalled();

    let rejectLate!: (err: Error) => void;
    const lateRejectPromise = new Promise<GoogleAuthSession | null>(
      (_, rej) => {
        rejectLate = rej;
      },
    );
    const lateRejectAuth: GoogleAuthBridge = {
      ...authBridge,
      getCachedSession: vi.fn(() => null),
      getSession: vi.fn(() => lateRejectPromise),
      subscribeSession: vi.fn(() => () => {}),
    };
    const scheduler4: CoverExtractionScheduler = {
      ...scheduler,
      pause: vi.fn(),
      resume: vi.fn(),
      syncQueue: vi.fn(async () => {}),
    };
    const { unmount: unmountLateReject } = render(
      <ServiceProvider
        googleAuthBridge={lateRejectAuth}
        coverExtractionScheduler={scheduler4}
      >
        <div>late-reject</div>
      </ServiceProvider>,
    );
    unmountLateReject();
    await act(async () => {
      rejectLate(new Error("late boom"));
      await lateRejectPromise.catch(() => {});
    });
    expect(scheduler4.pause).toHaveBeenCalledTimes(1);
  });

  it("端末オンライン復帰（window onlineイベント）時にcoverExtractionScheduler.syncQueue()が自動呼出され、アンマウント後は解除されること (AC-COV-06)", async () => {
    const syncQueue = vi.fn(async () => {});
    const scheduler: CoverExtractionScheduler = {
      syncQueue,
      setViewportVolumeIds: vi.fn(),
      pause: vi.fn(),
      resume: vi.fn(),
      retryFailedCovers: vi.fn(async () => 0),
      reextractSeriesCovers: vi.fn(async () => 0),
      notifyVolumesPending: vi.fn(async () => {}),
      notifyVolumesRestored: vi.fn(),
      getSnapshot: vi.fn(() => ({
        phase: "idle" as const,
        totalCount: 1,
        readyCount: 0,
        pendingCount: 1,
        errorCount: 0,
        activeVolumeId: null,
        pauseReasons: [],
      })),
      subscribeProgress: vi.fn(() => () => {}),
      subscribeVolumeUpdated: vi.fn(() => () => {}),
      resetForTest: vi.fn(async () => {}),
      dispose: vi.fn(),
    };

    const { unmount } = render(
      <ServiceProvider coverExtractionScheduler={scheduler}>
        <div>online-resume</div>
      </ServiceProvider>,
    );

    await act(async () => {
      await Promise.resolve();
    });
    syncQueue.mockClear();

    window.dispatchEvent(new Event("online"));
    expect(syncQueue).toHaveBeenCalledTimes(1);

    unmount();
    window.dispatchEvent(new Event("online"));
    expect(syncQueue).toHaveBeenCalledTimes(1);
  });

  it("アプリフォアグラウンド復帰（visibilitychange）時に一時待機停止中（idle・pending残・非pause）ならcoverExtractionScheduler.syncQueue()が自動呼出され、それ以外やアンマウント後は呼ばれないこと (AC-COV-06)", async () => {
    const syncQueue = vi.fn(async () => {});
    let snapshot: CoverExtractionProgressSnapshot = {
      phase: "idle",
      totalCount: 2,
      readyCount: 1,
      pendingCount: 1,
      errorCount: 0,
      activeVolumeId: null,
      pauseReasons: [],
    };
    const scheduler: CoverExtractionScheduler = {
      syncQueue,
      setViewportVolumeIds: vi.fn(),
      pause: vi.fn(),
      resume: vi.fn(),
      retryFailedCovers: vi.fn(async () => 0),
      reextractSeriesCovers: vi.fn(async () => 0),
      notifyVolumesPending: vi.fn(async () => {}),
      notifyVolumesRestored: vi.fn(),
      getSnapshot: vi.fn(() => snapshot),
      subscribeProgress: vi.fn(() => () => {}),
      subscribeVolumeUpdated: vi.fn(() => () => {}),
      resetForTest: vi.fn(async () => {}),
      dispose: vi.fn(),
    };

    const originalVisibility = Object.getOwnPropertyDescriptor(
      document,
      "visibilityState",
    );
    const setVisibility = (state: DocumentVisibilityState): void => {
      Object.defineProperty(document, "visibilityState", {
        configurable: true,
        get: () => state,
      });
    };

    try {
      const { unmount } = render(
        <ServiceProvider coverExtractionScheduler={scheduler}>
          <div>visibility-resume</div>
        </ServiceProvider>,
      );
      await act(async () => {
        await Promise.resolve();
      });
      syncQueue.mockClear();

      // hidden 時は発火しない
      setVisibility("hidden");
      document.dispatchEvent(new Event("visibilitychange"));
      expect(syncQueue).not.toHaveBeenCalled();

      // visible かつ idle・pending > 0・pauseReasons 空なら自動再開
      setVisibility("visible");
      document.dispatchEvent(new Event("visibilitychange"));
      expect(syncQueue).toHaveBeenCalledTimes(1);

      // すでに running 中・pending 0・pause 中は不要な再同期を行わない
      snapshot = { ...snapshot, phase: "running" };
      document.dispatchEvent(new Event("visibilitychange"));
      snapshot = { ...snapshot, phase: "idle", pendingCount: 0 };
      document.dispatchEvent(new Event("visibilitychange"));
      snapshot = {
        ...snapshot,
        phase: "idle",
        pendingCount: 1,
        pauseReasons: ["reader"],
      };
      document.dispatchEvent(new Event("visibilitychange"));
      expect(syncQueue).toHaveBeenCalledTimes(1);

      // アンマウント後は発火しない
      snapshot = {
        ...snapshot,
        phase: "idle",
        pendingCount: 1,
        pauseReasons: [],
      };
      unmount();
      document.dispatchEvent(new Event("visibilitychange"));
      expect(syncQueue).toHaveBeenCalledTimes(1);
    } finally {
      if (originalVisibility) {
        Object.defineProperty(document, "visibilityState", originalVisibility);
      } else {
        delete (document as unknown as { visibilityState?: unknown })
          .visibilityState;
      }
    }
  });

  it("非ネイティブ環境で書誌APIサービス群・APIキー参照・window.__exLibrisServices・resetTestDb一括初期化が結線されること (AC-MD-01, AC-MD-05, AC-MD-08)", async () => {
    vi.spyOn(Capacitor, "isNativePlatform").mockReturnValue(false);
    const captured: ServiceContextValue[] = [];

    render(
      <ServiceProvider>
        <ServicesProbe onCapture={(svc) => captured.push(svc)} />
      </ServiceProvider>,
    );

    const services = captured[captured.length - 1]!;
    expect(services.metadataSettingsRepo).toBeInstanceOf(
      DexieMetadataSettingsRepository,
    );
    expect(services.metadataHttpClient).toBeInstanceOf(MockMetadataHttpClient);
    expect(services.metadataRequestController).toBeInstanceOf(
      MetadataRequestController,
    );
    expect(services.ndlMetadataClient).toBeInstanceOf(NdlMetadataClient);
    expect(services.anilistMetadataClient).toBeInstanceOf(
      AnilistMetadataClient,
    );
    expect(services.googleBooksMetadataClient).toBeInstanceOf(
      GoogleBooksMetadataClient,
    );

    expect(window.__exLibrisServices?.mockMetadataHttpClient).toBe(
      services.metadataHttpClient,
    );
    expect(window.__exLibrisServices?.metadataRequestController).toBe(
      services.metadataRequestController,
    );
    expect(window.__exLibrisServices?.googleBooksMetadataClient).toBe(
      services.googleBooksMetadataClient,
    );

    // metadataSettingsRepo へ保存した Google Books API キーが googleBooksMetadataClient へ自動伝播すること
    const mockHttp = services.metadataHttpClient as MockMetadataHttpClient;
    mockHttp.setResponse(/^https:\/\/www\.googleapis\.com\/books\//, {
      status: 200,
      bodyText: JSON.stringify({ items: [] }),
    });
    await services.metadataSettingsRepo.saveGoogleBooksApiKey(
      "AIzaWiredKey999",
    );
    await services.googleBooksMetadataClient.search({ title: "テスト作品" });
    expect(mockHttp.getRequests()).toHaveLength(1);
    expect(mockHttp.getRequests()[0]?.url).toContain("key=AIzaWiredKey999");

    // pause("reader") 中の状態で resetTestDb() を呼ぶとモック・コントローラ・DBが一括初期化されること
    services.metadataRequestController.pause("reader");
    expect(services.metadataRequestController.isPaused()).toBe(true);

    await window.__exLibrisServices?.resetTestDb?.();

    expect(services.metadataRequestController.isPaused()).toBe(false);
    expect(mockHttp.getRequests()).toHaveLength(0);
    expect(await services.metadataSettingsRepo.getSettings()).toEqual({
      googleBooksApiKey: null,
    });
  });

  it("ネイティブ環境ではCapacitorMetadataHttpClientが注入されテストフックが非公開になり、カスタムDI差し替えも機能すること (AC-MD-01)", () => {
    vi.spyOn(Capacitor, "isNativePlatform").mockReturnValue(true);
    const capturedNative: ServiceContextValue[] = [];

    const { unmount } = render(
      <ServiceProvider>
        <ServicesProbe onCapture={(svc) => capturedNative.push(svc)} />
      </ServiceProvider>,
    );

    expect(capturedNative[0]?.metadataHttpClient).toBeInstanceOf(
      CapacitorMetadataHttpClient,
    );
    expect(window.__exLibrisServices?.mockMetadataHttpClient).toBeUndefined();
    expect(
      window.__exLibrisServices?.metadataRequestController,
    ).toBeUndefined();
    expect(
      window.__exLibrisServices?.googleBooksMetadataClient,
    ).toBeUndefined();
    unmount();

    // 非ネイティブ環境でカスタム HTTP クライアント（非 MockMetadataHttpClient）や各クライアントを注入できること
    vi.spyOn(Capacitor, "isNativePlatform").mockReturnValue(false);
    const customSettingsRepo: MetadataSettingsRepository = {
      getSettings: vi.fn(async () => ({ googleBooksApiKey: null })),
      saveGoogleBooksApiKey: vi.fn(async () => ({ googleBooksApiKey: null })),
      clearGoogleBooksApiKey: vi.fn(async () => ({ googleBooksApiKey: null })),
    };
    const customHttpClient: MetadataHttpClient = {
      request: vi.fn(),
    };
    const customController = new MetadataRequestController({
      httpClient: customHttpClient,
    });
    const customNdl: MetadataProviderClient = {
      providerId: "ndl",
      search: vi.fn(async () => []),
    };
    const customAnilist: MetadataProviderClient = {
      providerId: "anilist",
      search: vi.fn(async () => []),
    };
    const customGoogleBooks: MetadataProviderClient = {
      providerId: "google-books",
      search: vi.fn(async () => []),
    };
    const capturedCustom: ServiceContextValue[] = [];

    render(
      <ServiceProvider
        metadataSettingsRepo={customSettingsRepo}
        metadataHttpClient={customHttpClient}
        metadataRequestController={customController}
        ndlMetadataClient={customNdl}
        anilistMetadataClient={customAnilist}
        googleBooksMetadataClient={customGoogleBooks}
      >
        <ServicesProbe onCapture={(svc) => capturedCustom.push(svc)} />
      </ServiceProvider>,
    );

    expect(capturedCustom[0]?.metadataSettingsRepo).toBe(customSettingsRepo);
    expect(capturedCustom[0]?.metadataHttpClient).toBe(customHttpClient);
    expect(capturedCustom[0]?.metadataRequestController).toBe(customController);
    expect(capturedCustom[0]?.ndlMetadataClient).toBe(customNdl);
    expect(capturedCustom[0]?.anilistMetadataClient).toBe(customAnilist);
    expect(capturedCustom[0]?.googleBooksMetadataClient).toBe(
      customGoogleBooks,
    );
    expect(window.__exLibrisServices?.mockMetadataHttpClient).toBeUndefined();
    expect(window.__exLibrisServices?.metadataRequestController).toBe(
      customController,
    );
    expect(window.__exLibrisServices?.googleBooksMetadataClient).toBe(
      customGoogleBooks,
    );
  });

  it("MetadataEnrichmentSchedulerCoreのStrictMode再生成・アンマウントdispose・WebDriver既定test-harness・setTestMetadataEnrichmentAutoRun・resetTestDb再適用を行うこと (AC-MD-14)", async () => {
    const seedPendingSeries = async () => {
      await db.driveSyncRoots.put({
        folderId: "root-meta",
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
      });
      await db.series.put({
        id: "series-meta-1",
        title: "自動補完テスト作品",
        titleReading: "じどうほかんてすとさくひん",
        authors: [],
        publisher: "",
        label: "",
        tags: [],
        synopsis: "",
        publicationStatus: "unknown",
        knownTotalVolumes: null,
        externalIds: {},
        metadataStatus: "pending",
        sourceTitleKeys: ["自動補完テスト作品"],
        metadataLocked: false,
        representativeVolumeId: "vol-meta-1",
        readerPresetJson: null,
        lastReadAt: null,
        addedAt: 1,
        updatedAt: 1,
        deletedAt: null,
      });
      await db.volumes.put({
        id: "vol-meta-1",
        seriesId: "series-meta-1",
        volumeNumber: 1,
        volumeLabel: "第01巻",
        rawFileName: "auto_01.zip",
        driveFileId: "drive-meta-1",
        parentFolderId: "root-meta",
        rootFolderId: "root-meta",
        fileSize: 1024,
        md5Checksum: "md5-meta-1",
        driveModifiedTime: 1,
        coverBlob: null,
        coverStatus: "ready",
        coverCropMode: "auto",
        coverPageIndex: 0,
        coverUpdatedAt: 1,
        isTrashed: 0,
        addedAt: 1,
        updatedAt: 1,
      });
    };

    // 1. 通常 Web 環境 (!isNative && !webdriver): StrictMode 再生成後に自動実行され、アンマウント時に dispose() されること
    vi.spyOn(Capacitor, "isNativePlatform").mockReturnValue(false);
    vi.stubGlobal("navigator", { webdriver: false });
    await seedPendingSeries();

    const capturedWeb: ServiceContextValue[] = [];
    const { unmount: unmountWeb } = render(
      <StrictMode>
        <ServiceProvider>
          <ServicesProbe onCapture={(s) => capturedWeb.push(s)} />
        </ServiceProvider>
      </StrictMode>,
    );

    const webScheduler = capturedWeb.at(-1)!.metadataEnrichmentScheduler;
    expect(webScheduler).toBeInstanceOf(MetadataEnrichmentSchedulerCore);
    await vi.waitFor(async () => {
      const updated = await db.series.get("series-meta-1");
      expect(updated?.metadataStatus).toBe("not_found");
    });

    const disposeSpy = vi.spyOn(webScheduler, "dispose");
    unmountWeb();
    expect(disposeSpy).toHaveBeenCalledTimes(1);

    // 2. WebDriver 環境 (!isNative && webdriver=true): 初期 pause("test-harness") -> setTestMetadataEnrichmentAutoRun(true/false) -> reload 継続 -> resetTestDb 再適用
    await resetTestDb();
    await seedPendingSeries();
    vi.stubGlobal("navigator", { webdriver: true });

    const capturedWd: ServiceContextValue[] = [];
    const { unmount: unmountWd } = render(
      <ServiceProvider>
        <ServicesProbe onCapture={(s) => capturedWd.push(s)} />
      </ServiceProvider>,
    );

    const wdScheduler = capturedWd[0]!.metadataEnrichmentScheduler;
    expect(wdScheduler).toBeInstanceOf(MetadataEnrichmentSchedulerCore);
    await vi.waitFor(() => {
      expect(wdScheduler.getSnapshot().pauseReasons).toContain("test-harness");
    });
    expect((await db.series.get("series-meta-1"))?.metadataStatus).toBe(
      "pending",
    );

    act(() => {
      window.__exLibrisServices!.setTestMetadataEnrichmentAutoRun!(true);
    });
    expect(
      window.sessionStorage.getItem("exLibris:test:metadataEnrichmentAutoRun"),
    ).toBe("1");
    await vi.waitFor(async () => {
      const updated = await db.series.get("series-meta-1");
      expect(updated?.metadataStatus).toBe("not_found");
    });

    // reload 相当の再マウント時は sessionStorage="1" により test-harness なしで起動すること
    unmountWd();
    const capturedReload: ServiceContextValue[] = [];
    const { unmount: unmountReload } = render(
      <ServiceProvider>
        <ServicesProbe onCapture={(s) => capturedReload.push(s)} />
      </ServiceProvider>,
    );
    expect(
      capturedReload[0]!.metadataEnrichmentScheduler.getSnapshot().pauseReasons,
    ).not.toContain("test-harness");

    act(() => {
      window.__exLibrisServices!.setTestMetadataEnrichmentAutoRun!(false);
    });
    expect(
      window.sessionStorage.getItem("exLibris:test:metadataEnrichmentAutoRun"),
    ).toBeNull();
    expect(
      capturedReload[0]!.metadataEnrichmentScheduler.getSnapshot().pauseReasons,
    ).toContain("test-harness");

    window.sessionStorage.setItem(
      "exLibris:test:metadataEnrichmentAutoRun",
      "1",
    );
    await window.__exLibrisServices!.resetTestDb!();
    expect(
      window.sessionStorage.getItem("exLibris:test:metadataEnrichmentAutoRun"),
    ).toBeNull();
    expect(
      capturedReload[0]!.metadataEnrichmentScheduler.getSnapshot().pauseReasons,
    ).toContain("test-harness");
    unmountReload();

    // 3. sessionStorage 例外時も安全にフォールバックすること
    const getItemSpy = vi
      .spyOn(Storage.prototype, "getItem")
      .mockImplementation(() => {
        throw new Error("blocked");
      });
    const setItemSpy = vi
      .spyOn(Storage.prototype, "setItem")
      .mockImplementation(() => {
        throw new Error("blocked");
      });
    const removeItemSpy = vi
      .spyOn(Storage.prototype, "removeItem")
      .mockImplementation(() => {
        throw new Error("blocked");
      });
    const { unmount: unmountStorageErr } = render(
      <ServiceProvider>
        <div>meta-storage-err</div>
      </ServiceProvider>,
    );
    window.__exLibrisServices!.setTestMetadataEnrichmentAutoRun!(true);
    window.__exLibrisServices!.setTestMetadataEnrichmentAutoRun!(false);
    unmountStorageErr();
    getItemSpy.mockRestore();
    setItemSpy.mockRestore();
    removeItemSpy.mockRestore();
  });

  it("metadataEnrichmentStateStoreとdriveSyncStateStoreの変化をmetadataEnrichmentSchedulerへ自動連携すること (AC-MD-14)", async () => {
    let progressListener:
      ((snapshot: MetadataEnrichmentProgressSnapshot) => void) | null = null;
    const initialSnapshot: MetadataEnrichmentProgressSnapshot = {
      phase: "paused",
      totalCount: 4,
      resolvedCount: 1,
      pendingCount: 2,
      notFoundCount: 1,
      lockedCount: 0,
      activeSeriesId: null,
      pauseReasons: ["drive-sync"],
    };
    const scheduler: MetadataEnrichmentScheduler = {
      syncQueue: vi.fn(async () => {}),
      pause: vi.fn(),
      resume: vi.fn(),
      retryNotFoundMetadata: vi.fn(async () => 0),
      getSnapshot: vi.fn(() => initialSnapshot),
      subscribeProgress: vi.fn((listener) => {
        progressListener = listener;
        return () => {
          progressListener = null;
        };
      }),
      subscribeSeriesUpdated: vi.fn(() => () => {}),
      resetForTest: vi.fn(async () => {}),
      dispose: vi.fn(),
    };

    useDriveSyncStateStore.setState({ phase: "syncing" });

    const { unmount } = render(
      <ServiceProvider metadataEnrichmentScheduler={scheduler}>
        <div>meta-sync-test</div>
      </ServiceProvider>,
    );

    expect(scheduler.syncQueue).toHaveBeenCalledTimes(1);
    expect(useMetadataEnrichmentStateStore.getState()).toMatchObject(
      initialSnapshot,
    );
    act(() => {
      progressListener?.({
        phase: "running",
        totalCount: 4,
        resolvedCount: 2,
        pendingCount: 1,
        notFoundCount: 1,
        lockedCount: 0,
        activeSeriesId: "series-2",
        pauseReasons: [],
      });
    });
    expect(useMetadataEnrichmentStateStore.getState()).toMatchObject({
      phase: "running",
      resolvedCount: 2,
      pendingCount: 1,
      activeSeriesId: "series-2",
    });

    // 初期 syncing による pause("drive-sync") -> completed で resume + syncQueue
    expect(scheduler.pause).toHaveBeenCalledWith("drive-sync");
    act(() => {
      useDriveSyncStateStore.setState({ phase: "completed" });
    });
    expect(scheduler.resume).toHaveBeenCalledWith("drive-sync");
    expect(scheduler.syncQueue).toHaveBeenCalledTimes(2);

    // 非 syncing 間の遷移 (completed -> idle) では不要な pause/resume/syncQueue を呼ばない
    act(() => {
      useDriveSyncStateStore.setState({ phase: "idle" });
    });
    expect(scheduler.syncQueue).toHaveBeenCalledTimes(2);

    // idle -> syncing で再度 pause("drive-sync")
    act(() => {
      useDriveSyncStateStore.setState({ phase: "syncing" });
    });
    expect(scheduler.pause).toHaveBeenLastCalledWith("drive-sync");

    unmount();
    expect(progressListener).toBeNull();
  });

  it("端末オンライン復帰（window online）およびフォアグラウンド復帰（visibilitychange）でmetadataEnrichmentScheduler.syncQueue()が自動再開されること (AC-MD-14)", async () => {
    const syncQueue = vi.fn(async () => {});
    let snapshot: MetadataEnrichmentProgressSnapshot = {
      phase: "idle",
      totalCount: 2,
      resolvedCount: 1,
      pendingCount: 1,
      notFoundCount: 0,
      lockedCount: 0,
      activeSeriesId: null,
      pauseReasons: [],
    };
    const scheduler: MetadataEnrichmentScheduler = {
      syncQueue,
      pause: vi.fn(),
      resume: vi.fn(),
      retryNotFoundMetadata: vi.fn(async () => 0),
      getSnapshot: vi.fn(() => snapshot),
      subscribeProgress: vi.fn(() => () => {}),
      subscribeSeriesUpdated: vi.fn(() => () => {}),
      resetForTest: vi.fn(async () => {}),
      dispose: vi.fn(),
    };

    const originalVisibility = Object.getOwnPropertyDescriptor(
      document,
      "visibilityState",
    );
    const setVisibility = (state: DocumentVisibilityState): void => {
      Object.defineProperty(document, "visibilityState", {
        configurable: true,
        get: () => state,
      });
    };

    try {
      const { unmount } = render(
        <ServiceProvider metadataEnrichmentScheduler={scheduler}>
          <div>meta-resume</div>
        </ServiceProvider>,
      );
      await act(async () => {
        await Promise.resolve();
      });
      syncQueue.mockClear();

      // online で clearAllBlockingCooldowns({ includeActive: true }) -> resume("offline") -> syncQueue() の順に 1 回だけ呼ばれる
      const callOrder: string[] = [];
      const customController = new MetadataRequestController({
        httpClient: new MockMetadataHttpClient(),
      });
      const clearSpy = vi
        .spyOn(customController, "clearAllBlockingCooldowns")
        .mockImplementation((options) => {
          callOrder.push(
            `clearAllBlockingCooldowns:${options?.includeActive === true ? "all" : "exhausted"}`,
          );
        });
      vi.mocked(scheduler.resume).mockImplementation((reason) => {
        callOrder.push(`resume:${reason}`);
      });
      syncQueue.mockImplementation(async () => {
        callOrder.push("syncQueue");
      });

      unmount();
      const { unmount: unmountWithController } = render(
        <ServiceProvider
          metadataEnrichmentScheduler={scheduler}
          metadataRequestController={customController}
        >
          <div>meta-resume-controller</div>
        </ServiceProvider>,
      );
      await act(async () => {
        await Promise.resolve();
      });
      syncQueue.mockClear();
      clearSpy.mockClear();
      callOrder.length = 0;

      window.dispatchEvent(new Event("offline"));
      expect(scheduler.pause).toHaveBeenCalledWith("offline");

      window.dispatchEvent(new Event("online"));
      expect(syncQueue).toHaveBeenCalledTimes(1);
      expect(callOrder).toEqual([
        "clearAllBlockingCooldowns:all",
        "resume:offline",
        "syncQueue",
      ]);

      // hidden 時は発火しない
      setVisibility("hidden");
      document.dispatchEvent(new Event("visibilitychange"));
      expect(syncQueue).toHaveBeenCalledTimes(1);

      // visible かつ idle・pending > 0・pauseReasons 空なら自動再開（clearAllBlockingCooldowns は直接呼ばない）
      setVisibility("visible");
      document.dispatchEvent(new Event("visibilitychange"));
      expect(syncQueue).toHaveBeenCalledTimes(2);
      expect(clearSpy).toHaveBeenCalledTimes(1);

      // running 中・pending 0・pause 中は再同期しない
      snapshot = { ...snapshot, phase: "running" };
      document.dispatchEvent(new Event("visibilitychange"));
      snapshot = { ...snapshot, phase: "idle", pendingCount: 0 };
      document.dispatchEvent(new Event("visibilitychange"));
      snapshot = {
        ...snapshot,
        phase: "idle",
        pendingCount: 1,
        pauseReasons: ["reader"],
      };
      document.dispatchEvent(new Event("visibilitychange"));
      expect(syncQueue).toHaveBeenCalledTimes(2);

      // アンマウント後は発火しない
      snapshot = {
        ...snapshot,
        phase: "idle",
        pendingCount: 1,
        pauseReasons: [],
      };
      unmountWithController();
      vi.mocked(scheduler.pause).mockClear();
      window.dispatchEvent(new Event("offline"));
      window.dispatchEvent(new Event("online"));
      document.dispatchEvent(new Event("visibilitychange"));
      expect(scheduler.pause).not.toHaveBeenCalled();
      expect(clearSpy).toHaveBeenCalledTimes(1);
      expect(syncQueue).toHaveBeenCalledTimes(2);
    } finally {
      if (originalVisibility) {
        Object.defineProperty(document, "visibilityState", originalVisibility);
      } else {
        delete (document as unknown as { visibilityState?: unknown })
          .visibilityState;
      }
    }
  });

  it("初期マウント時 navigator.onLine === false で metadataEnrichmentScheduler.pause('offline') を同期実行し、デフォルトスケジューラへ metadataRequestController を注入すること (AC-MD-14, AC-MD-16)", async () => {
    const events: string[] = [];
    const customEnrichment: MetadataEnrichmentScheduler = {
      syncQueue: vi.fn(async () => {
        events.push("enrichment:syncQueue");
      }),
      pause: vi.fn((reason) => {
        events.push(`enrichment:pause:${reason}`);
      }),
      resume: vi.fn((reason) => {
        events.push(`enrichment:resume:${reason}`);
      }),
      retryNotFoundMetadata: vi.fn(async () => 0),
      getSnapshot: vi.fn(() => ({
        phase: "idle" as const,
        totalCount: 0,
        resolvedCount: 0,
        pendingCount: 0,
        notFoundCount: 0,
        lockedCount: 0,
        activeSeriesId: null,
        pauseReasons: [],
      })),
      subscribeProgress: vi.fn(() => () => {}),
      subscribeSeriesUpdated: vi.fn(() => () => {}),
      resetForTest: vi.fn(async () => {}),
      dispose: vi.fn(),
    };
    const customCoverPause = vi.fn();
    const customCover: CoverExtractionScheduler = {
      syncQueue: vi.fn(async () => {}),
      setViewportVolumeIds: vi.fn(),
      pause: customCoverPause,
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
    };

    try {
      // 1. 初期オフライン状態: syncQueue より前に pause("offline") が呼ばれ、CoverExtractionScheduler には影響しない
      vi.stubGlobal("navigator", { onLine: false, webdriver: false });
      const { unmount: unmountOffline } = render(
        <ServiceProvider
          coverExtractionScheduler={customCover}
          metadataEnrichmentScheduler={customEnrichment}
        >
          <div>initial-offline</div>
        </ServiceProvider>,
      );
      await act(async () => {
        await Promise.resolve();
      });
      expect(events[0]).toBe("enrichment:pause:offline");
      expect(events).toContain("enrichment:syncQueue");
      expect(customCoverPause).not.toHaveBeenCalledWith("offline");
      unmountOffline();

      // 2. navigator が undefined でも例外なくオンライン扱いとなる
      vi.stubGlobal("navigator", undefined);
      vi.mocked(customEnrichment.pause).mockClear();
      const { unmount: unmountNoNav } = render(
        <ServiceProvider metadataEnrichmentScheduler={customEnrichment}>
          <div>no-navigator</div>
        </ServiceProvider>,
      );
      await act(async () => {
        await Promise.resolve();
      });
      expect(customEnrichment.pause).not.toHaveBeenCalledWith("offline");
      unmountNoNav();

      // 3. デフォルト MetadataEnrichmentSchedulerCore へ resolvedMetadataRequestController が注入されており、
      // 通常 syncQueue では getBlockingCooldownSummary を参照しつつアクティブクールダウンを破棄せず、
      // online イベント時にのみ includeActive: true で解除すること
      vi.stubGlobal("navigator", { onLine: true, webdriver: false });
      const mockHttp = new MockMetadataHttpClient();
      const customController = new MetadataRequestController({
        httpClient: mockHttp,
        rateLimits: { ndl: 0, anilist: 0, "google-books": 0 },
      });
      const summarySpy = vi.spyOn(
        customController,
        "getBlockingCooldownSummary",
      );
      const clearSpy = vi.spyOn(customController, "clearAllBlockingCooldowns");

      const captured: ServiceContextValue[] = [];
      const { unmount: unmountDefault } = render(
        <ServiceProvider
          metadataHttpClient={mockHttp}
          metadataRequestController={customController}
        >
          <ServicesProbe onCapture={(svc) => captured.push(svc)} />
        </ServiceProvider>,
      );
      await act(async () => {
        await captured.at(-1)!.metadataEnrichmentScheduler.syncQueue();
      });
      expect(summarySpy).toHaveBeenCalled();
      expect(clearSpy).not.toHaveBeenCalled();

      act(() => {
        window.dispatchEvent(new Event("online"));
      });
      expect(clearSpy).toHaveBeenCalledWith({ includeActive: true });
      unmountDefault();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("attachDatabaseLifecycleGuards(db)を子useEffectより先行する同期タイミングで実行し、resetTestDb内でresetStorageHealthState()を同時実行すること", async () => {
    const order: string[] = [];
    const guardSpy = vi
      .spyOn(dbLifecycle, "attachDatabaseLifecycleGuards")
      .mockImplementation((options) => {
        order.push(
          `guard:${options?.database === db ? "default-db" : "other"}`,
        );
      });

    function ChildEffectProbe() {
      useEffect(() => {
        order.push("child-effect");
      }, []);
      return <div data-testid="child-effect-probe">child</div>;
    }

    render(
      <ServiceProvider>
        <ChildEffectProbe />
      </ServiceProvider>,
    );

    expect(guardSpy).toHaveBeenCalledWith({ database: db });
    expect(order[0]).toBe("guard:default-db");
    expect(order).toContain("child-effect");
    expect(order.indexOf("guard:default-db")).toBeLessThan(
      order.indexOf("child-effect"),
    );

    // resetTestDb() が storageHealthStore も完全初期化すること
    useStorageHealthStore.getState().recordDatabaseError({
      healthKind: "migration-error",
      errorCode: "VersionError",
      dbVersion: 5,
      checkedAt: 12_345,
    });
    expect(getStorageHealthSnapshot().phase).toBe("error");

    await window.__exLibrisServices!.resetTestDb!();

    expect(getStorageHealthSnapshot()).toEqual(INITIAL_STORAGE_HEALTH_SNAPSHOT);
  });

  it("cloudBackupSchedulerのDI・所有dispose・store購読・auth遷移・drive-sync遷移(error/idle含む無条件resume・skipped-no-roots除外)・online/visibilitychange・WebDriver専用トグル・resetTestDbが契約どおり動作すること (AC-BK-08, AC-BK-11)", async () => {
    const createMockBackupScheduler = () => {
      const progressListeners = new Set<
        (snapshot: CloudBackupProgressSnapshot) => void
      >();
      let snapshot: CloudBackupProgressSnapshot = {
        ...INITIAL_CLOUD_BACKUP_SNAPSHOT,
      };
      const scheduler: CloudBackupScheduler = {
        getSnapshot: vi.fn(() => snapshot),
        subscribeProgress: vi.fn((listener) => {
          progressListeners.add(listener);
          return () => {
            progressListeners.delete(listener);
          };
        }),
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
      };
      return {
        scheduler,
        emitSnapshot: (next: CloudBackupProgressSnapshot) => {
          snapshot = next;
          for (const listener of [...progressListeners]) {
            listener(next);
          }
        },
      };
    };

    const backupMock = createMockBackupScheduler();
    const defaultBackupSettings = {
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
    const customSettingsRepo: CloudBackupSettingsRepository = {
      getSettings: vi.fn(async () => ({ ...defaultBackupSettings })),
      setAutoBackupEnabled: vi.fn(async (enabled) => ({
        ...defaultBackupSettings,
        autoBackupEnabled: enabled,
      })),
      setIncludeSecretWings: vi.fn(async (enabled) => ({
        ...defaultBackupSettings,
        includeSecretWings: enabled,
      })),
      setCoverBackupEnabled: vi.fn(async (enabled) => ({
        ...defaultBackupSettings,
        coverBackupEnabled: enabled,
      })),
      recordBackupSuccess: vi.fn(async (input) => ({
        ...defaultBackupSettings,
        ...input,
      })),
      clearLastBackupSuccess: vi.fn(async () => ({ ...defaultBackupSettings })),
      recordCoverBackupSuccess: vi.fn(async (input) => ({
        ...defaultBackupSettings,
        ...input,
      })),
      clearLastCoverBackupSuccess: vi.fn(async () => ({
        ...defaultBackupSettings,
      })),
    };
    const customClient: DriveAppDataClient = {
      listBackups: vi.fn(async () => []),
      uploadBackup: vi.fn(),
      downloadBackup: vi.fn(async () => new Uint8Array()),
      deleteBackup: vi.fn(async () => {}),
      listCoverFiles: vi.fn(async () => []),
      uploadCoverFile: vi.fn(),
      downloadCoverFile: vi.fn(async () => new Uint8Array()),
      deleteCoverFile: vi.fn(async () => {}),
    };
    const mockAuthAdapter = new MockGoogleAuthAdapter();
    const authBridge = new GoogleAuthTokenManager(mockAuthAdapter);

    // 1. 初期状態 drive-sync="syncing" でマウント時に pause("drive-sync")、auth null で pause("unauthenticated")
    useDriveSyncStateStore.setState({
      phase: "syncing",
      activeMode: "incremental",
      lastSyncedAt: null,
      lastResult: null,
      errorMessage: null,
      completedSyncCount: 0,
    });

    const originalVisibility = Object.getOwnPropertyDescriptor(
      document,
      "visibilityState",
    );
    const originalWebDriver = Object.getOwnPropertyDescriptor(
      navigator,
      "webdriver",
    );
    Object.defineProperty(navigator, "webdriver", {
      configurable: true,
      get: () => true,
    });
    const captured: ServiceContextValue[] = [];
    const { unmount } = render(
      <ServiceProvider
        googleAuthBridge={authBridge}
        cloudBackupSettingsRepo={customSettingsRepo}
        driveAppDataClient={customClient}
        cloudBackupScheduler={backupMock.scheduler}
      >
        <ServicesProbe onCapture={(s) => captured.push(s)} />
      </ServiceProvider>,
    );

    expect(captured[0]?.cloudBackupSettingsRepo).toBe(customSettingsRepo);
    expect(captured[0]?.driveAppDataClient).toBe(customClient);
    expect(captured[0]?.cloudBackupScheduler).toBe(backupMock.scheduler);
    expect("mockDriveAppDataClient" in window.__exLibrisServices!).toBe(false);
    expect(backupMock.scheduler.pause).toHaveBeenCalledWith("drive-sync");
    expect(backupMock.scheduler.pause).toHaveBeenCalledWith("unauthenticated");

    // 2. store 購読反映
    act(() => {
      backupMock.emitSnapshot({
        ...INITIAL_CLOUD_BACKUP_SNAPSHOT,
        phase: "running",
        activeKind: "manual",
      });
    });
    expect(useCloudBackupStateStore.getState().phase).toBe("running");
    expect(useCloudBackupStateStore.getState().activeKind).toBe("manual");

    // 3. auth 遷移: hasAppDataScope=false -> resume("unauthenticated") + pause("missing-scope")
    vi.mocked(backupMock.scheduler.pause).mockClear();
    vi.mocked(backupMock.scheduler.resume).mockClear();
    vi.mocked(backupMock.scheduler.requestAutoBackup).mockClear();
    mockAuthAdapter.setAppDataScopeGranted(false);
    mockAuthAdapter.seedLinkedSession({
      email: "reader@example.com",
      accessToken: "ya29.limited",
    });
    await act(async () => {
      await authBridge.getSession();
    });
    expect(backupMock.scheduler.resume).toHaveBeenCalledWith("unauthenticated");
    expect(backupMock.scheduler.pause).toHaveBeenCalledWith("missing-scope");
    expect(backupMock.scheduler.requestAutoBackup).not.toHaveBeenCalled();

    // hasAppDataScope=true -> 両解除 + requestAutoBackup("app-resume")
    vi.mocked(backupMock.scheduler.resume).mockClear();
    vi.mocked(backupMock.scheduler.requestAutoBackup).mockClear();
    await act(async () => {
      await authBridge.authorizeAppDataScope();
    });
    expect(backupMock.scheduler.resume).toHaveBeenCalledWith("unauthenticated");
    expect(backupMock.scheduler.resume).toHaveBeenCalledWith("missing-scope");
    expect(backupMock.scheduler.requestAutoBackup).toHaveBeenCalledWith(
      "app-resume",
    );

    // 4. drive-sync 遷移: completed (skipped-no-roots) -> resume のみ / completed (incremental) -> resume + drive-sync-completed / error & idle -> 無条件 resume のみ
    vi.mocked(backupMock.scheduler.resume).mockClear();
    vi.mocked(backupMock.scheduler.requestAutoBackup).mockClear();
    act(() => {
      useDriveSyncStateStore.setState({
        phase: "completed",
        completedSyncCount: 1,
        lastResult: {
          mode: "skipped-no-roots",
          scannedRoots: 0,
          upsertedVolumes: 0,
          trashedVolumes: 0,
          invalidatedZipCaches: 0,
          syncedAt: 1,
        },
      });
    });
    expect(backupMock.scheduler.resume).toHaveBeenCalledWith("drive-sync");
    expect(backupMock.scheduler.requestAutoBackup).not.toHaveBeenCalled();

    vi.mocked(backupMock.scheduler.resume).mockClear();
    vi.mocked(backupMock.scheduler.requestAutoBackup).mockClear();
    act(() => {
      useDriveSyncStateStore.setState({ phase: "syncing" });
      useDriveSyncStateStore.setState({
        phase: "completed",
        completedSyncCount: 2,
        lastResult: {
          mode: "incremental",
          scannedRoots: 1,
          upsertedVolumes: 1,
          trashedVolumes: 0,
          invalidatedZipCaches: 0,
          syncedAt: 2,
        },
      });
    });
    expect(backupMock.scheduler.resume).toHaveBeenCalledWith("drive-sync");
    expect(backupMock.scheduler.requestAutoBackup).toHaveBeenCalledWith(
      "drive-sync-completed",
    );

    vi.mocked(backupMock.scheduler.resume).mockClear();
    vi.mocked(backupMock.scheduler.requestAutoBackup).mockClear();
    act(() => {
      useDriveSyncStateStore.setState({ phase: "syncing" });
      useDriveSyncStateStore.setState({ phase: "error", errorMessage: "boom" });
    });
    expect(backupMock.scheduler.resume).toHaveBeenCalledWith("drive-sync");
    expect(backupMock.scheduler.requestAutoBackup).not.toHaveBeenCalled();

    vi.mocked(backupMock.scheduler.resume).mockClear();
    act(() => {
      useDriveSyncStateStore.setState({ phase: "syncing" });
      useDriveSyncStateStore.setState({ phase: "idle" });
    });
    expect(backupMock.scheduler.resume).toHaveBeenCalledWith("drive-sync");

    // 5. online / visibilitychange (visible のみ app-resume)
    vi.mocked(backupMock.scheduler.requestAutoBackup).mockClear();
    window.dispatchEvent(new Event("online"));
    expect(backupMock.scheduler.requestAutoBackup).toHaveBeenCalledTimes(1);
    expect(backupMock.scheduler.requestAutoBackup).toHaveBeenLastCalledWith(
      "app-resume",
    );
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => "hidden",
    });
    document.dispatchEvent(new Event("visibilitychange"));
    expect(backupMock.scheduler.requestAutoBackup).toHaveBeenCalledTimes(1);
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => "visible",
    });
    document.dispatchEvent(new Event("visibilitychange"));
    expect(backupMock.scheduler.requestAutoBackup).toHaveBeenCalledTimes(2);

    // 6. WebDriver 専用 setTestCloudBackupAutoRun（requestAutoBackup("app-resume") を呼び syncQueue を使わない）
    vi.mocked(backupMock.scheduler.pause).mockClear();
    vi.mocked(backupMock.scheduler.resume).mockClear();
    vi.mocked(backupMock.scheduler.requestAutoBackup).mockClear();
    window.__exLibrisServices!.setTestCloudBackupAutoRun!(true);
    expect(
      window.sessionStorage.getItem("exLibris:test:cloudBackupAutoRun"),
    ).toBe("1");
    expect(backupMock.scheduler.resume).toHaveBeenCalledWith("test-harness");
    expect(backupMock.scheduler.requestAutoBackup).toHaveBeenCalledWith(
      "app-resume",
    );

    window.__exLibrisServices!.setTestCloudBackupAutoRun!(false);
    expect(
      window.sessionStorage.getItem("exLibris:test:cloudBackupAutoRun"),
    ).toBeNull();
    expect(backupMock.scheduler.pause).toHaveBeenCalledWith("test-harness");

    // 7. resetTestDb() でフラグ・ストア・scheduler resetForTest・WebDriver test-harness 再pause・auth pauseReasons 再付与
    await act(async () => {
      await authBridge.signOut();
    });
    mockAuthAdapter.setAppDataScopeGranted(false);
    mockAuthAdapter.seedLinkedSession({
      email: "reader@example.com",
      accessToken: "ya29.limited-reset",
    });
    await act(async () => {
      await authBridge.getSession();
    });
    window.sessionStorage.setItem("exLibris:test:cloudBackupAutoRun", "1");
    vi.mocked(backupMock.scheduler.pause).mockClear();
    vi.mocked(backupMock.scheduler.resume).mockClear();
    vi.mocked(backupMock.scheduler.requestAutoBackup).mockClear();
    await window.__exLibrisServices!.resetTestDb!();
    expect(
      window.sessionStorage.getItem("exLibris:test:cloudBackupAutoRun"),
    ).toBeNull();
    expect(backupMock.scheduler.resetForTest).toHaveBeenCalledTimes(1);
    expect(backupMock.scheduler.pause).toHaveBeenCalledWith("test-harness");
    expect(backupMock.scheduler.pause).toHaveBeenCalledWith("missing-scope");
    expect(backupMock.scheduler.requestAutoBackup).not.toHaveBeenCalled();
    expect(useCloudBackupStateStore.getState()).toMatchObject(
      INITIAL_CLOUD_BACKUP_SNAPSHOT,
    );

    // full scope 保持時も resetTestDb() では requestAutoBackup を自動発火しないこと
    await act(async () => {
      await authBridge.authorizeAppDataScope();
    });
    vi.mocked(backupMock.scheduler.resume).mockClear();
    vi.mocked(backupMock.scheduler.requestAutoBackup).mockClear();
    await window.__exLibrisServices!.resetTestDb!();
    expect(backupMock.scheduler.resume).toHaveBeenCalledWith("unauthenticated");
    expect(backupMock.scheduler.resume).toHaveBeenCalledWith("missing-scope");
    expect(backupMock.scheduler.requestAutoBackup).not.toHaveBeenCalled();

    // 未連携(null)時は resetTestDb() 後に pause("unauthenticated") を再付与すること
    await act(async () => {
      await authBridge.signOut();
    });
    vi.mocked(backupMock.scheduler.pause).mockClear();
    await window.__exLibrisServices!.resetTestDb!();
    expect(backupMock.scheduler.pause).toHaveBeenCalledWith("test-harness");
    expect(backupMock.scheduler.pause).toHaveBeenCalledWith("unauthenticated");

    unmount();
    expect(backupMock.scheduler.dispose).not.toHaveBeenCalled();

    // 8. デフォルト生成 scheduler は WebDriver 既定で test-harness pause、アンマウント時に dispose、getSession 失敗で unauthenticated pause
    const failingAuthBridge = {
      getCachedSession: vi.fn(() => null),
      getSession: vi.fn(async () => {
        throw new Error("auth failed");
      }),
      signIn: vi.fn(),
      authorizeAppDataScope: vi.fn(),
      signOut: vi.fn(),
      getValidAccessToken: vi.fn(),
      subscribeSession: vi.fn(() => () => {}),
    } as unknown as GoogleAuthBridge;
    const defaultCaptured: ServiceContextValue[] = [];
    const { unmount: unmountDefault } = render(
      <ServiceProvider googleAuthBridge={failingAuthBridge}>
        <ServicesProbe onCapture={(s) => defaultCaptured.push(s)} />
      </ServiceProvider>,
    );
    expect(
      defaultCaptured[0]?.cloudBackupScheduler.getSnapshot().pauseReasons,
    ).toContain("test-harness");
    expect(
      defaultCaptured[0]?.cloudBackupScheduler.getSnapshot().pauseReasons,
    ).toContain("unauthenticated");
    const ownedDisposeSpy = vi.spyOn(
      defaultCaptured[0]!.cloudBackupScheduler,
      "dispose",
    );
    const mockClient = defaultCaptured[0]!
      .driveAppDataClient as MockDriveAppDataClient;
    const mockClientResetSpy = vi.spyOn(mockClient, "reset");
    useStorageHealthStore.setState({
      phase: "ready",
      healthKind: "healthy",
    });
    const emptyManualResult =
      await defaultCaptured[0]!.cloudBackupScheduler.runManualBackup();
    expect(emptyManualResult).toEqual({
      status: "skipped-empty-db",
      errorCode: "EMPTY_DB_SKIPPED",
    });
    await window.__exLibrisServices!.resetTestDb!();
    expect(mockClientResetSpy).toHaveBeenCalledTimes(1);
    unmountDefault();
    expect(ownedDisposeSpy).toHaveBeenCalledTimes(1);

    if (originalVisibility) {
      Object.defineProperty(document, "visibilityState", originalVisibility);
    } else {
      delete (document as unknown as { visibilityState?: unknown })
        .visibilityState;
    }
    if (originalWebDriver) {
      Object.defineProperty(navigator, "webdriver", originalWebDriver);
    } else {
      delete (navigator as unknown as { webdriver?: unknown }).webdriver;
    }
  });

  it("R1-03: アカウント切替・サインアウト時のみclearLastSuccessを呼び出し、初回null->keyや同一アカウント更新では呼ばないこと (AC-BK-08, AC-BK-09)", async () => {
    const clearLastSuccess = vi.fn(async () => {});
    const mockScheduler: CloudBackupScheduler = {
      getSnapshot: vi.fn(() => ({ ...INITIAL_CLOUD_BACKUP_SNAPSHOT })),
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
      clearLastSuccess,
    };

    const listeners = new Set<(session: GoogleAuthSession | null) => void>();
    const emitSession = (session: GoogleAuthSession | null): void => {
      for (const listener of [...listeners]) {
        listener(session);
      }
    };
    const authBridge: GoogleAuthBridge = {
      getCachedSession: vi.fn(() => null),
      getSession: vi.fn(async () => null),
      signIn: vi.fn(),
      authorizeAppDataScope: vi.fn(),
      signOut: vi.fn(async () => {}),
      getValidAccessToken: vi.fn(async () => "ya29.unused"),
      subscribeSession: vi.fn((listener) => {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      }),
    };

    render(
      <ServiceProvider
        googleAuthBridge={authBridge}
        cloudBackupScheduler={mockScheduler}
      >
        <ServicesProbe onCapture={() => {}} />
      </ServiceProvider>,
    );

    // 初回 null -> account-a ではクリアしない
    act(() => {
      emitSession({
        email: "account-a@example.com",
        accessToken: "ya29.a-1",
        expiresAt: Date.now() + 60_000,
        hasAppDataScope: false,
      });
    });
    expect(clearLastSuccess).not.toHaveBeenCalled();

    // 同一アカウントのスコープ付与 (account-a -> account-a) ではクリアしない
    act(() => {
      emitSession({
        email: "account-a@example.com",
        accessToken: "ya29.a-2",
        expiresAt: Date.now() + 60_000,
        hasAppDataScope: true,
      });
    });
    expect(clearLastSuccess).not.toHaveBeenCalled();

    // 別アカウント切替 (account-a -> account-b) でクリアする
    act(() => {
      emitSession({
        email: "account-b@example.com",
        accessToken: "ya29.b-1",
        expiresAt: Date.now() + 60_000,
        hasAppDataScope: true,
      });
    });
    expect(clearLastSuccess).toHaveBeenCalledTimes(1);

    // サインアウト (account-b -> null) でクリアする
    clearLastSuccess.mockRejectedValueOnce(new Error("clear fail secret-msg"));
    act(() => {
      emitSession(null);
    });
    await vi.waitFor(() => {
      expect(clearLastSuccess).toHaveBeenCalledTimes(2);
    });
    await vi.waitFor(() => {
      expect(
        diagnosticLogger
          .getEntries()
          .some(
            (e) =>
              e.scope === "backup" &&
              e.level === "warn" &&
              e.detail?.includes("reason=clear-baseline-failed"),
          ),
      ).toBe(true);
    });
    expect(diagnosticLogger.formatReport()).not.toContain("secret-msg");
  });

  it("R1-06: デフォルト生成MockDriveAppDataClientへgoogleAuthBridgeを接続し未認証・スコープ不足・getSession失敗・許可済みを実クライアント契約通りに判定すること (AC-BK-06, AC-BK-11)", async () => {
    vi.spyOn(Capacitor, "isNativePlatform").mockReturnValue(false);

    let cachedSession: GoogleAuthSession | null = null;
    let getSessionImpl: () => Promise<GoogleAuthSession | null> = async () =>
      null;
    const authBridge: GoogleAuthBridge = {
      getCachedSession: vi.fn(() => cachedSession),
      getSession: vi.fn(() => getSessionImpl()),
      signIn: vi.fn(),
      authorizeAppDataScope: vi.fn(),
      signOut: vi.fn(async () => {}),
      getValidAccessToken: vi.fn(async () => "ya29.unused"),
      subscribeSession: vi.fn(() => () => {}),
    };

    const captured: ServiceContextValue[] = [];
    render(
      <ServiceProvider googleAuthBridge={authBridge}>
        <ServicesProbe onCapture={(s) => captured.push(s)} />
      </ServiceProvider>,
    );

    const mockClient = captured[0]?.driveAppDataClient;
    expect(mockClient).toBeInstanceOf(MockDriveAppDataClient);

    // 1. キャッシュなし + getSession() => null -> UNAUTHORIZED
    await expect(mockClient!.listBackups()).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof CloudBackupError && err.code === "UNAUTHORIZED",
    );

    // 2. キャッシュなし + getSession() => hasAppDataScope: false -> SCOPE_REQUIRED
    getSessionImpl = async () => ({
      email: "user@example.com",
      accessToken: "ya29.no-scope",
      expiresAt: Date.now() + 60_000,
      hasAppDataScope: false,
    });
    await expect(mockClient!.listBackups()).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof CloudBackupError && err.code === "SCOPE_REQUIRED",
    );

    // 3. キャッシュなし + getSession() reject -> NETWORK_ERROR 正規化
    const networkErr = new GoogleAuthError("AUTH_NETWORK_ERROR", "offline");
    getSessionImpl = async () => {
      throw networkErr;
    };
    await expect(mockClient!.listBackups()).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof CloudBackupError &&
        err.code === "NETWORK_ERROR" &&
        err.cause === networkErr,
    );

    // 4. キャッシュ済み許可セッション時は getSession() を追加呼出せずに成功すること
    const callsBeforeCached = vi.mocked(authBridge.getSession).mock.calls
      .length;
    cachedSession = {
      email: "user@example.com",
      accessToken: "ya29.ok",
      expiresAt: Date.now() + 60_000,
      hasAppDataScope: true,
    };
    await expect(mockClient!.listBackups()).resolves.toEqual([]);
    expect(authBridge.getSession).toHaveBeenCalledTimes(callsBeforeCached);
  });

  it("coverBackupMetaRepo・coverBackupSchedulerのDI・所有dispose・非ネイティブ公開/ネイティブ非公開・store購読・auth/storageHealth連動・drive-sync・offline/online・WebDriverトグル・resetTestDbが契約どおり動作すること (AC-BK-18, AC-BK-22, AC-BK-24)", async () => {
    const createMockCoverBackupScheduler = () => {
      const progressListeners = new Set<
        (snapshot: CoverBackupProgressSnapshot) => void
      >();
      let snapshot: CoverBackupProgressSnapshot = {
        ...INITIAL_COVER_BACKUP_SNAPSHOT,
      };
      const scheduler: CoverBackupScheduler = {
        getSnapshot: vi.fn(() => snapshot),
        subscribeProgress: vi.fn((listener) => {
          progressListeners.add(listener);
          return () => {
            progressListeners.delete(listener);
          };
        }),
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
      return {
        scheduler,
        emitSnapshot: (next: CoverBackupProgressSnapshot) => {
          snapshot = next;
          for (const listener of [...progressListeners]) {
            listener(next);
          }
        },
      };
    };

    const customMetaRepo: CoverBackupMetaRepository = {
      getLocalManifestCache: vi.fn(async () => null),
      saveLocalManifestCache: vi.fn(async (cache) => cache),
      setBucketManifestCache: vi.fn(async () => null),
      clearLocalManifestCache: vi.fn(async () => undefined),
      getPendingCoverRestore: vi.fn(async () => null),
      savePendingCoverRestore: vi.fn(async (state) => state),
      clearPendingCoverRestore: vi.fn(async () => undefined),
      clearAllForAccountChange: vi.fn(async () => undefined),
    };
    const coverBackupMock = createMockCoverBackupScheduler();
    const extractionResetOrder: string[] = [];
    vi.mocked(coverBackupMock.scheduler.resetForTest).mockImplementation(
      async () => {
        extractionResetOrder.push("cover-backup");
      },
    );
    const extractionMock: CoverExtractionScheduler = {
      syncQueue: vi.fn(async () => undefined),
      setViewportVolumeIds: vi.fn(),
      pause: vi.fn(),
      resume: vi.fn(),
      retryFailedCovers: vi.fn(async () => 0),
      reextractSeriesCovers: vi.fn(async () => 0),
      notifyVolumesPending: vi.fn(async () => undefined),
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
      subscribeProgress: vi.fn(() => () => undefined),
      subscribeVolumeUpdated: vi.fn(() => () => undefined),
      resetForTest: vi.fn(async () => {
        extractionResetOrder.push("cover-extraction");
      }),
      dispose: vi.fn(),
    };

    const mockAuthAdapter = new MockGoogleAuthAdapter();
    const authBridge = new GoogleAuthTokenManager(mockAuthAdapter);

    // 1. 初期状態 drive-sync="syncing"・navigator.onLine=false・auth=null でマウント
    useDriveSyncStateStore.setState({
      phase: "syncing",
      activeMode: "incremental",
      lastSyncedAt: null,
      lastResult: null,
      errorMessage: null,
      completedSyncCount: 0,
    });
    const originalWebDriver = Object.getOwnPropertyDescriptor(
      navigator,
      "webdriver",
    );
    const originalOnLine = Object.getOwnPropertyDescriptor(navigator, "onLine");
    Object.defineProperty(navigator, "webdriver", {
      configurable: true,
      get: () => true,
    });
    Object.defineProperty(navigator, "onLine", {
      configurable: true,
      get: () => false,
    });

    const captured: ServiceContextValue[] = [];
    const { unmount } = render(
      <ServiceProvider
        googleAuthBridge={authBridge}
        coverExtractionScheduler={extractionMock}
        coverBackupMetaRepo={customMetaRepo}
        coverBackupScheduler={coverBackupMock.scheduler}
      >
        <ServicesProbe onCapture={(s) => captured.push(s)} />
      </ServiceProvider>,
    );

    expect(captured[0]?.coverBackupMetaRepo).toBe(customMetaRepo);
    expect(captured[0]?.coverBackupScheduler).toBe(coverBackupMock.scheduler);
    expect(window.__exLibrisServices?.coverBackupMetaRepo).toBe(customMetaRepo);
    expect(window.__exLibrisServices?.coverBackupScheduler).toBe(
      coverBackupMock.scheduler,
    );
    expect(window.__exLibrisServices?.setTestCoverBackupAutoRun).toEqual(
      expect.any(Function),
    );
    expect(coverBackupMock.scheduler.pause).toHaveBeenCalledWith("drive-sync");
    expect(coverBackupMock.scheduler.pause).toHaveBeenCalledWith("offline");
    expect(coverBackupMock.scheduler.pause).toHaveBeenCalledWith(
      "unauthenticated",
    );
    expect(coverBackupMock.scheduler.hydrateAndResume).not.toHaveBeenCalled();

    // 未認証中に storageHealth が initializing -> ready 遷移しても hydrateAndResume しない
    act(() => {
      useStorageHealthStore.setState({ phase: "ready", healthKind: "healthy" });
    });
    expect(coverBackupMock.scheduler.hydrateAndResume).not.toHaveBeenCalled();

    // 2. store 購読反映
    act(() => {
      coverBackupMock.emitSnapshot({
        ...INITIAL_COVER_BACKUP_SNAPSHOT,
        phase: "uploading",
        mode: "auto",
        processedCount: 3,
        totalCount: 10,
      });
    });
    expect(useCoverBackupStateStore.getState()).toMatchObject({
      phase: "uploading",
      mode: "auto",
      processedCount: 3,
      totalCount: 10,
    });

    // 3. window online / offline 連動
    vi.mocked(coverBackupMock.scheduler.pause).mockClear();
    vi.mocked(coverBackupMock.scheduler.resume).mockClear();
    window.dispatchEvent(new Event("online"));
    expect(coverBackupMock.scheduler.resume).toHaveBeenCalledWith("offline");
    window.dispatchEvent(new Event("offline"));
    expect(coverBackupMock.scheduler.pause).toHaveBeenCalledWith("offline");

    // 4. auth 遷移: hasAppDataScope=false -> resume("unauthenticated") + pause("missing-scope") + 初回 hydrateAndResume()
    resetStorageHealthState();
    vi.mocked(coverBackupMock.scheduler.pause).mockClear();
    vi.mocked(coverBackupMock.scheduler.resume).mockClear();
    vi.mocked(coverBackupMock.scheduler.hydrateAndResume).mockClear();
    mockAuthAdapter.setAppDataScopeGranted(false);
    mockAuthAdapter.seedLinkedSession({
      email: "reader@example.com",
      accessToken: "ya29.limited",
    });
    await act(async () => {
      await authBridge.getSession();
    });
    expect(coverBackupMock.scheduler.resume).toHaveBeenCalledWith(
      "unauthenticated",
    );
    expect(coverBackupMock.scheduler.pause).toHaveBeenCalledWith(
      "missing-scope",
    );
    expect(coverBackupMock.scheduler.hydrateAndResume).toHaveBeenCalledTimes(1);

    // 同一アカウントのスコープ付与では hydrateAndResume を重複呼出しない
    vi.mocked(coverBackupMock.scheduler.resume).mockClear();
    await act(async () => {
      await authBridge.authorizeAppDataScope();
    });
    expect(coverBackupMock.scheduler.resume).toHaveBeenCalledWith(
      "unauthenticated",
    );
    expect(coverBackupMock.scheduler.resume).toHaveBeenCalledWith(
      "missing-scope",
    );
    expect(coverBackupMock.scheduler.hydrateAndResume).toHaveBeenCalledTimes(1);

    // 認証済み状態で storageHealth が initializing -> ready 遷移すると再 hydrateAndResume() される
    act(() => {
      useStorageHealthStore.setState({ phase: "ready", healthKind: "healthy" });
    });
    expect(coverBackupMock.scheduler.hydrateAndResume).toHaveBeenCalledTimes(2);
    // ready -> ready への再更新では重複呼出しない
    act(() => {
      useStorageHealthStore.setState({
        phase: "ready",
        healthKind: "empty-while-linked",
      });
    });
    expect(coverBackupMock.scheduler.hydrateAndResume).toHaveBeenCalledTimes(2);

    // 5. drive-sync 遷移: skipped-no-roots は resume のみ / incremental は resume + notifyCoversChanged / error & idle は無条件 resume のみ
    vi.mocked(coverBackupMock.scheduler.resume).mockClear();
    vi.mocked(coverBackupMock.scheduler.notifyCoversChanged).mockClear();
    act(() => {
      useDriveSyncStateStore.setState({
        phase: "completed",
        completedSyncCount: 1,
        lastResult: {
          mode: "skipped-no-roots",
          scannedRoots: 0,
          upsertedVolumes: 0,
          trashedVolumes: 0,
          invalidatedZipCaches: 0,
          syncedAt: 1,
        },
      });
    });
    expect(coverBackupMock.scheduler.resume).toHaveBeenCalledWith("drive-sync");
    expect(
      coverBackupMock.scheduler.notifyCoversChanged,
    ).not.toHaveBeenCalled();

    vi.mocked(coverBackupMock.scheduler.resume).mockClear();
    act(() => {
      useDriveSyncStateStore.setState({ phase: "syncing" });
      useDriveSyncStateStore.setState({
        phase: "completed",
        completedSyncCount: 2,
        lastResult: {
          mode: "incremental",
          scannedRoots: 1,
          upsertedVolumes: 1,
          trashedVolumes: 0,
          invalidatedZipCaches: 0,
          syncedAt: 2,
        },
      });
    });
    expect(coverBackupMock.scheduler.resume).toHaveBeenCalledWith("drive-sync");
    expect(coverBackupMock.scheduler.notifyCoversChanged).toHaveBeenCalledTimes(
      1,
    );

    vi.mocked(coverBackupMock.scheduler.resume).mockClear();
    vi.mocked(coverBackupMock.scheduler.notifyCoversChanged).mockClear();
    act(() => {
      useDriveSyncStateStore.setState({ phase: "syncing" });
      useDriveSyncStateStore.setState({ phase: "error", errorMessage: "boom" });
    });
    expect(coverBackupMock.scheduler.resume).toHaveBeenCalledWith("drive-sync");
    expect(
      coverBackupMock.scheduler.notifyCoversChanged,
    ).not.toHaveBeenCalled();

    vi.mocked(coverBackupMock.scheduler.resume).mockClear();
    act(() => {
      useDriveSyncStateStore.setState({ phase: "syncing" });
      useDriveSyncStateStore.setState({ phase: "idle" });
    });
    expect(coverBackupMock.scheduler.resume).toHaveBeenCalledWith("drive-sync");

    // 6. WebDriver 専用 setTestCoverBackupAutoRun
    vi.mocked(coverBackupMock.scheduler.pause).mockClear();
    vi.mocked(coverBackupMock.scheduler.resume).mockClear();
    window.__exLibrisServices!.setTestCoverBackupAutoRun!(true);
    expect(
      window.sessionStorage.getItem("exLibris:test:coverBackupAutoRun"),
    ).toBe("1");
    expect(coverBackupMock.scheduler.resume).toHaveBeenCalledWith(
      "test-harness",
    );
    window.__exLibrisServices!.setTestCoverBackupAutoRun!(false);
    expect(
      window.sessionStorage.getItem("exLibris:test:coverBackupAutoRun"),
    ).toBeNull();
    expect(coverBackupMock.scheduler.pause).toHaveBeenCalledWith(
      "test-harness",
    );

    // 7. resetTestDb() で順序（coverBackup -> coverExtraction）・フラグ・ストア・test-harness・auth 再同期
    window.sessionStorage.setItem("exLibris:test:coverBackupAutoRun", "1");
    extractionResetOrder.length = 0;
    vi.mocked(coverBackupMock.scheduler.pause).mockClear();
    vi.mocked(coverBackupMock.scheduler.resume).mockClear();
    await window.__exLibrisServices!.resetTestDb!();
    expect(extractionResetOrder).toEqual(["cover-backup", "cover-extraction"]);
    expect(
      window.sessionStorage.getItem("exLibris:test:coverBackupAutoRun"),
    ).toBeNull();
    expect(coverBackupMock.scheduler.pause).toHaveBeenCalledWith(
      "test-harness",
    );
    expect(coverBackupMock.scheduler.resume).toHaveBeenCalledWith(
      "unauthenticated",
    );
    expect(coverBackupMock.scheduler.resume).toHaveBeenCalledWith(
      "missing-scope",
    );
    expect(useCoverBackupStateStore.getState()).toMatchObject(
      INITIAL_COVER_BACKUP_SNAPSHOT,
    );

    // 注入された外部インスタンスは unmount 時に dispose されない
    unmount();
    expect(coverBackupMock.scheduler.dispose).not.toHaveBeenCalled();

    // 8. デフォルト生成（DexieCoverBackupMetaRepository / CoverBackupSchedulerCore / WebDriver test-harness / getAccountKey / getStorageHealth / dispose）とネイティブ非公開
    Object.defineProperty(navigator, "onLine", {
      configurable: true,
      get: () => true,
    });
    const linkedAuthAdapter = new MockGoogleAuthAdapter({
      initialLinked: true,
      email: "owner@example.com",
      initialAccessToken: "ya29.owner",
      initialAppDataScopeGranted: true,
    });
    const linkedAuthBridge = new GoogleAuthTokenManager(linkedAuthAdapter);
    await linkedAuthBridge.getSession();

    const defaultCaptured: ServiceContextValue[] = [];
    const { rerender: rerenderDefault, unmount: unmountDefault } = render(
      <ServiceProvider googleAuthBridge={linkedAuthBridge}>
        <ServicesProbe onCapture={(s) => defaultCaptured.push(s)} />
      </ServiceProvider>,
    );
    expect(defaultCaptured[0]?.coverBackupMetaRepo).toBeInstanceOf(
      DexieCoverBackupMetaRepository,
    );
    expect(defaultCaptured[0]?.coverBackupScheduler).toBeInstanceOf(
      CoverBackupSchedulerCore,
    );
    expect(
      defaultCaptured[0]?.coverBackupScheduler.getSnapshot().pauseReasons,
    ).toContain("test-harness");
    // 再描画で参照安定
    rerenderDefault(
      <ServiceProvider googleAuthBridge={linkedAuthBridge}>
        <ServicesProbe onCapture={(s) => defaultCaptured.push(s)} />
      </ServiceProvider>,
    );
    expect(defaultCaptured[1]?.coverBackupMetaRepo).toBe(
      defaultCaptured[0]?.coverBackupMetaRepo,
    );
    expect(defaultCaptured[1]?.coverBackupScheduler).toBe(
      defaultCaptured[0]?.coverBackupScheduler,
    );

    // デフォルト scheduler の getStorageHealth / getAccountKey 結線を実動作で検証
    useStorageHealthStore.setState({ phase: "ready", healthKind: "healthy" });
    await defaultCaptured[0]!.coverBackupScheduler.hydrateAndResume();
    defaultCaptured[0]!.coverBackupScheduler.startManualUpload();
    await defaultCaptured[0]!.coverBackupScheduler.waitForIdle();
    await linkedAuthBridge.signOut();
    await defaultCaptured[0]!.coverBackupScheduler.hydrateAndResume();
    const ownedDisposeSpy = vi.spyOn(
      defaultCaptured[0]!.coverBackupScheduler,
      "dispose",
    );
    unmountDefault();
    expect(ownedDisposeSpy).toHaveBeenCalledTimes(1);

    // ネイティブ環境では __exLibrisServices へ coverBackup 系を公開せず test-harness 停止しないこと
    vi.spyOn(Capacitor, "isNativePlatform").mockReturnValue(true);
    const nativeCaptured: ServiceContextValue[] = [];
    const { unmount: unmountNative } = render(
      <ServiceProvider>
        <ServicesProbe onCapture={(s) => nativeCaptured.push(s)} />
      </ServiceProvider>,
    );
    expect(
      nativeCaptured[0]?.coverBackupScheduler.getSnapshot().pauseReasons,
    ).not.toContain("test-harness");
    expect(window.__exLibrisServices?.coverBackupMetaRepo).toBeUndefined();
    expect(window.__exLibrisServices?.coverBackupScheduler).toBeUndefined();
    expect(
      window.__exLibrisServices?.setTestCoverBackupAutoRun,
    ).toBeUndefined();
    unmountNative();

    if (originalWebDriver) {
      Object.defineProperty(navigator, "webdriver", originalWebDriver);
    } else {
      delete (navigator as unknown as { webdriver?: unknown }).webdriver;
    }
    if (originalOnLine) {
      Object.defineProperty(navigator, "onLine", originalOnLine);
    } else {
      delete (navigator as unknown as { onLine?: unknown }).onLine;
    }
  });

  it("coverBackupSchedulerのアカウント切替・サインアウト時クリア・エラー非機密ログ・アンマウント後遅延認証無視・抽出完了の非再帰notifyCoversChangedが動作すること (AC-BK-10, AC-BK-18, AC-BK-21, AC-BK-22)", async () => {
    let coverBackupSnapshot: CoverBackupProgressSnapshot = {
      ...INITIAL_COVER_BACKUP_SNAPSHOT,
    };
    const clearLocalStateForAccountChange = vi.fn(async () => undefined);
    const hydrateAndResume = vi.fn(async () => undefined);
    const notifyCoversChanged = vi.fn();
    const coverBackupScheduler: CoverBackupScheduler = {
      getSnapshot: vi.fn(() => coverBackupSnapshot),
      subscribeProgress: vi.fn(() => () => undefined),
      pause: vi.fn(),
      resume: vi.fn(),
      setViewportVolumeIds: vi.fn(),
      notifyCoversChanged,
      startManualUpload: vi.fn(),
      startManualRestore: vi.fn(),
      schedulePostMetaRestore: vi.fn(async () => undefined),
      cancelActiveOperation: vi.fn(async () => undefined),
      clearPendingRestore: vi.fn(async () => undefined),
      deleteAllCloudCovers: vi.fn(async () => ({
        deletedFiles: 0,
        failedFiles: 0,
      })),
      hydrateAndResume,
      waitForIdle: vi.fn(async () => undefined),
      clearLocalStateForAccountChange,
      resetForTest: vi.fn(async () => undefined),
      dispose: vi.fn(),
    };

    let extractionSnapshot: CoverExtractionProgressSnapshot = {
      phase: "running",
      totalCount: 3,
      readyCount: 0,
      pendingCount: 3,
      errorCount: 0,
      activeVolumeId: "vol-1",
      pauseReasons: [],
    };
    const volumeUpdatedListeners = new Set<
      (event: CoverExtractionVolumeUpdateEvent) => void
    >();
    const progressListeners = new Set<
      (snapshot: CoverExtractionProgressSnapshot) => void
    >();
    const coverExtractionScheduler: CoverExtractionScheduler = {
      syncQueue: vi.fn(async () => undefined),
      setViewportVolumeIds: vi.fn(),
      pause: vi.fn(),
      resume: vi.fn(),
      retryFailedCovers: vi.fn(async () => 0),
      reextractSeriesCovers: vi.fn(async () => 0),
      notifyVolumesPending: vi.fn(async () => undefined),
      notifyVolumesRestored: vi.fn(),
      getSnapshot: vi.fn(() => extractionSnapshot),
      subscribeProgress: vi.fn((listener) => {
        progressListeners.add(listener);
        return () => {
          progressListeners.delete(listener);
        };
      }),
      subscribeVolumeUpdated: vi.fn((listener) => {
        volumeUpdatedListeners.add(listener);
        return () => {
          volumeUpdatedListeners.delete(listener);
        };
      }),
      resetForTest: vi.fn(async () => undefined),
      dispose: vi.fn(),
    };
    const emitVolumeUpdated = (event: CoverExtractionVolumeUpdateEvent) => {
      for (const listener of [...volumeUpdatedListeners]) {
        listener(event);
      }
    };
    const emitExtractionProgress = (next: CoverExtractionProgressSnapshot) => {
      extractionSnapshot = next;
      for (const listener of [...progressListeners]) {
        listener(next);
      }
    };

    const authListeners = new Set<
      (session: GoogleAuthSession | null) => void
    >();
    const emitAuth = (session: GoogleAuthSession | null) => {
      for (const listener of [...authListeners]) {
        listener(session);
      }
    };
    const authBridge: GoogleAuthBridge = {
      getCachedSession: vi.fn(() => null),
      getSession: vi.fn(async () => null),
      signIn: vi.fn(),
      authorizeAppDataScope: vi.fn(),
      signOut: vi.fn(async () => undefined),
      getValidAccessToken: vi.fn(async () => "ya29.unused"),
      subscribeSession: vi.fn((listener) => {
        authListeners.add(listener);
        return () => {
          authListeners.delete(listener);
        };
      }),
    };

    const { unmount } = render(
      <ServiceProvider
        googleAuthBridge={authBridge}
        coverExtractionScheduler={coverExtractionScheduler}
        coverBackupScheduler={coverBackupScheduler}
      >
        <ServicesProbe onCapture={() => {}} />
      </ServiceProvider>,
    );

    // 1. 抽出完了 volumeUpdated("ready") のみ notifyCoversChanged、復元中・cover-restore 中は完全抑止（再帰防止）
    act(() => {
      emitVolumeUpdated({
        volumeId: "vol-1",
        seriesId: "s-1",
        coverStatus: "pending",
        coverBlob: null,
        coverUpdatedAt: 1,
      });
      emitVolumeUpdated({
        volumeId: "vol-1",
        seriesId: "s-1",
        coverStatus: "error",
        coverBlob: null,
        coverUpdatedAt: 2,
      });
    });
    expect(notifyCoversChanged).not.toHaveBeenCalled();

    act(() => {
      emitVolumeUpdated({
        volumeId: "vol-1",
        seriesId: "s-1",
        coverStatus: "ready",
        coverBlob: new Blob(["webp"], { type: "image/webp" }),
        coverUpdatedAt: 3,
      });
    });
    expect(notifyCoversChanged).toHaveBeenCalledTimes(1);

    // coverBackupScheduler.phase === "restoring" 中は抑止
    coverBackupSnapshot = {
      ...INITIAL_COVER_BACKUP_SNAPSHOT,
      phase: "restoring",
    };
    act(() => {
      emitVolumeUpdated({
        volumeId: "vol-2",
        seriesId: "s-1",
        coverStatus: "ready",
        coverBlob: new Blob(["webp"], { type: "image/webp" }),
        coverUpdatedAt: 4,
      });
    });
    expect(notifyCoversChanged).toHaveBeenCalledTimes(1);

    // coverExtractionScheduler が cover-restore 一時停止中も抑止
    coverBackupSnapshot = { ...INITIAL_COVER_BACKUP_SNAPSHOT, phase: "idle" };
    extractionSnapshot = {
      ...extractionSnapshot,
      pauseReasons: ["cover-restore"],
    };
    act(() => {
      emitVolumeUpdated({
        volumeId: "vol-2",
        seriesId: "s-1",
        coverStatus: "ready",
        coverBlob: new Blob(["webp"], { type: "image/webp" }),
        coverUpdatedAt: 5,
      });
    });
    expect(notifyCoversChanged).toHaveBeenCalledTimes(1);

    // 2. 抽出進捗 running/backoff -> idle 完了時の端数フラッシュ（readyCount > 0 かつ非復元中のみ）
    extractionSnapshot = {
      ...extractionSnapshot,
      phase: "running",
      pauseReasons: [],
    };
    act(() => {
      emitExtractionProgress({
        phase: "idle",
        totalCount: 3,
        readyCount: 2,
        pendingCount: 0,
        errorCount: 1,
        activeVolumeId: null,
        pauseReasons: [],
      });
    });
    expect(notifyCoversChanged).toHaveBeenCalledTimes(2);

    // backoff -> idle（readyCount > 0）でもフラッシュ
    act(() => {
      emitExtractionProgress({
        phase: "backoff",
        totalCount: 3,
        readyCount: 2,
        pendingCount: 1,
        errorCount: 0,
        activeVolumeId: null,
        pauseReasons: [],
      });
      emitExtractionProgress({
        phase: "idle",
        totalCount: 3,
        readyCount: 2,
        pendingCount: 0,
        errorCount: 1,
        activeVolumeId: null,
        pauseReasons: [],
      });
    });
    expect(notifyCoversChanged).toHaveBeenCalledTimes(3);

    // readyCount === 0 または復元中はフラッシュしない
    act(() => {
      emitExtractionProgress({
        phase: "running",
        totalCount: 1,
        readyCount: 0,
        pendingCount: 1,
        errorCount: 0,
        activeVolumeId: "vol-err",
        pauseReasons: [],
      });
      emitExtractionProgress({
        phase: "idle",
        totalCount: 1,
        readyCount: 0,
        pendingCount: 0,
        errorCount: 1,
        activeVolumeId: null,
        pauseReasons: [],
      });
    });
    expect(notifyCoversChanged).toHaveBeenCalledTimes(3);

    // 3. アカウント遷移（null->A: hydrate / A->A: no clear / A->B: clear のみ / B->null: clear + 失敗時非機密 warn / null->A 再ログイン: hydrate 失敗時非機密 warn）
    act(() => {
      emitAuth({
        email: "acc-a@example.com",
        accessToken: "ya29.a1",
        expiresAt: Date.now() + 60_000,
        hasAppDataScope: true,
      });
    });
    expect(clearLocalStateForAccountChange).not.toHaveBeenCalled();
    expect(hydrateAndResume).toHaveBeenCalledTimes(1);

    act(() => {
      emitAuth({
        email: "acc-a@example.com",
        accessToken: "ya29.a2",
        expiresAt: Date.now() + 60_000,
        hasAppDataScope: true,
      });
    });
    expect(clearLocalStateForAccountChange).not.toHaveBeenCalled();
    expect(hydrateAndResume).toHaveBeenCalledTimes(1);

    act(() => {
      emitAuth({
        email: "acc-b@example.com",
        accessToken: "ya29.b1",
        expiresAt: Date.now() + 60_000,
        hasAppDataScope: true,
      });
    });
    expect(clearLocalStateForAccountChange).toHaveBeenCalledTimes(1);
    expect(hydrateAndResume).toHaveBeenCalledTimes(1);

    clearLocalStateForAccountChange.mockRejectedValueOnce(
      new Error("clear-secret-token"),
    );
    act(() => {
      emitAuth(null);
    });
    await vi.waitFor(() => {
      expect(clearLocalStateForAccountChange).toHaveBeenCalledTimes(2);
      expect(
        diagnosticLogger
          .getEntries()
          .some(
            (e) =>
              e.scope === "backup" &&
              e.level === "warn" &&
              e.detail?.includes("reason=clear-cover-state-failed"),
          ),
      ).toBe(true);
    });
    expect(diagnosticLogger.formatReport()).not.toContain("clear-secret-token");

    hydrateAndResume.mockRejectedValueOnce(new Error("hydrate-secret-token"));
    act(() => {
      emitAuth({
        email: "acc-a@example.com",
        accessToken: "ya29.a3",
        expiresAt: Date.now() + 60_000,
        hasAppDataScope: true,
      });
    });
    await vi.waitFor(() => {
      expect(hydrateAndResume).toHaveBeenCalledTimes(2);
      expect(
        diagnosticLogger
          .getEntries()
          .some(
            (e) =>
              e.scope === "backup" &&
              e.level === "warn" &&
              e.detail?.includes("reason=hydrate-cover-backup-failed"),
          ),
      ).toBe(true);
    });
    expect(diagnosticLogger.formatReport()).not.toContain(
      "hydrate-secret-token",
    );

    unmount();

    // 4. getSession() 失敗・アンマウント後の遅延 resolve / reject は安全に無視されること
    const failScheduler: CoverBackupScheduler = {
      ...coverBackupScheduler,
      pause: vi.fn(),
      resume: vi.fn(),
      hydrateAndResume: vi.fn(async () => undefined),
    };
    const failAuth: GoogleAuthBridge = {
      ...authBridge,
      getCachedSession: vi.fn(() => null),
      getSession: vi.fn(async () => {
        throw new Error("auth boom");
      }),
      subscribeSession: vi.fn(() => () => undefined),
    };
    const { unmount: unmountFail } = render(
      <ServiceProvider
        googleAuthBridge={failAuth}
        coverBackupScheduler={failScheduler}
      >
        <div>fail</div>
      </ServiceProvider>,
    );
    await vi.waitFor(() => {
      expect(failScheduler.pause).toHaveBeenCalledTimes(2);
    });
    expect(failScheduler.pause).toHaveBeenNthCalledWith(1, "unauthenticated");
    expect(failScheduler.pause).toHaveBeenNthCalledWith(2, "unauthenticated");
    unmountFail();

    let resolveLate!: (s: GoogleAuthSession | null) => void;
    const lateResolvePromise = new Promise<GoogleAuthSession | null>((r) => {
      resolveLate = r;
    });
    const lateResolveScheduler: CoverBackupScheduler = {
      ...coverBackupScheduler,
      pause: vi.fn(),
      resume: vi.fn(),
      hydrateAndResume: vi.fn(async () => undefined),
    };
    const { unmount: unmountLateResolve } = render(
      <ServiceProvider
        googleAuthBridge={{
          ...authBridge,
          getCachedSession: vi.fn(() => null),
          getSession: vi.fn(() => lateResolvePromise),
          subscribeSession: vi.fn(() => () => undefined),
        }}
        coverBackupScheduler={lateResolveScheduler}
      >
        <div>late-resolve</div>
      </ServiceProvider>,
    );
    unmountLateResolve();
    await act(async () => {
      resolveLate({
        email: "late@example.com",
        accessToken: "ya29.late",
        expiresAt: Date.now() + 60_000,
        hasAppDataScope: true,
      });
      await lateResolvePromise;
    });
    expect(lateResolveScheduler.resume).not.toHaveBeenCalled();

    let rejectLate!: (err: Error) => void;
    const lateRejectPromise = new Promise<GoogleAuthSession | null>(
      (_, rej) => {
        rejectLate = rej;
      },
    );
    const lateRejectScheduler: CoverBackupScheduler = {
      ...coverBackupScheduler,
      pause: vi.fn(),
      resume: vi.fn(),
      hydrateAndResume: vi.fn(async () => undefined),
    };
    const { unmount: unmountLateReject } = render(
      <ServiceProvider
        googleAuthBridge={{
          ...authBridge,
          getCachedSession: vi.fn(() => null),
          getSession: vi.fn(() => lateRejectPromise),
          subscribeSession: vi.fn(() => () => undefined),
        }}
        coverBackupScheduler={lateRejectScheduler}
      >
        <div>late-reject</div>
      </ServiceProvider>,
    );
    unmountLateReject();
    await act(async () => {
      rejectLate(new Error("late boom"));
      await lateRejectPromise.catch(() => undefined);
    });
    expect(lateRejectScheduler.pause).toHaveBeenCalledTimes(1);
  });

  it("R1-05: online復帰およびvisibilitychange(visible)時に待機中pendingCoverRestoreを自動再開し、停止理由・非idle・hidden時は抑止すること (AC-BK-22)", async () => {
    let snapshot: CoverBackupProgressSnapshot = {
      ...INITIAL_COVER_BACKUP_SNAPSHOT,
      phase: "idle",
      pendingRestore: true,
      pauseReasons: [],
    };
    const hydrateAndResume = vi.fn(async () => undefined);
    const resume = vi.fn();
    const coverBackupScheduler: CoverBackupScheduler = {
      getSnapshot: vi.fn(() => snapshot),
      subscribeProgress: vi.fn(() => () => undefined),
      pause: vi.fn(),
      resume,
      setViewportVolumeIds: vi.fn(),
      notifyCoversChanged: vi.fn(),
      startManualUpload: vi.fn(),
      startManualRestore: vi.fn(),
      schedulePostMetaRestore: vi.fn(async () => undefined),
      cancelActiveOperation: vi.fn(async () => undefined),
      clearPendingRestore: vi.fn(async () => undefined),
      deleteAllCloudCovers: vi.fn(async () => ({ deletedFiles: 0 })),
      hydrateAndResume,
      waitForIdle: vi.fn(async () => undefined),
      clearLocalStateForAccountChange: vi.fn(async () => undefined),
      resetForTest: vi.fn(async () => undefined),
      dispose: vi.fn(),
    };
    const authBridge: GoogleAuthBridge = {
      getCachedSession: vi.fn(() => ({
        email: "resume@example.com",
        accessToken: "ya29.resume",
        expiresAt: Date.now() + 60_000,
        hasAppDataScope: true,
      })),
      getSession: vi.fn(async () => ({
        email: "resume@example.com",
        accessToken: "ya29.resume",
        expiresAt: Date.now() + 60_000,
        hasAppDataScope: true,
      })),
      signIn: vi.fn(),
      authorizeAppDataScope: vi.fn(),
      signOut: vi.fn(async () => undefined),
      getValidAccessToken: vi.fn(async () => "ya29.resume"),
      subscribeSession: vi.fn(() => () => undefined),
    };

    const originalVisibility = Object.getOwnPropertyDescriptor(
      document,
      "visibilityState",
    );
    let currentVisibility: DocumentVisibilityState = "visible";
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      get: () => currentVisibility,
    });

    try {
      const { unmount } = render(
        <ServiceProvider
          googleAuthBridge={authBridge}
          coverBackupScheduler={coverBackupScheduler}
        >
          <div>resume-probe</div>
        </ServiceProvider>,
      );

      // 初回認証水和 1 回目をクリア
      expect(hydrateAndResume).toHaveBeenCalledTimes(1);
      hydrateAndResume.mockClear();
      resume.mockClear();

      // 1. online 復帰: pendingRestore=true & phase="idle" & pauseReasons=[] -> resume("offline") + hydrateAndResume()
      act(() => {
        window.dispatchEvent(new Event("online"));
      });
      expect(resume).toHaveBeenCalledWith("offline");
      expect(hydrateAndResume).toHaveBeenCalledTimes(1);

      // 2. visibilitychange(hidden) は抑止、visible は自動再開
      currentVisibility = "hidden";
      act(() => {
        document.dispatchEvent(new Event("visibilitychange"));
      });
      expect(hydrateAndResume).toHaveBeenCalledTimes(1);

      currentVisibility = "visible";
      act(() => {
        document.dispatchEvent(new Event("visibilitychange"));
      });
      expect(hydrateAndResume).toHaveBeenCalledTimes(2);

      // 3. ガード条件: pauseReasons あり / phase !== "idle" / pendingRestore=false の場合は抑止
      snapshot = {
        ...INITIAL_COVER_BACKUP_SNAPSHOT,
        phase: "idle",
        pendingRestore: true,
        pauseReasons: ["test-harness"],
      };
      act(() => {
        window.dispatchEvent(new Event("online"));
        document.dispatchEvent(new Event("visibilitychange"));
      });
      expect(hydrateAndResume).toHaveBeenCalledTimes(2);

      snapshot = {
        ...INITIAL_COVER_BACKUP_SNAPSHOT,
        phase: "restoring",
        pendingRestore: true,
        pauseReasons: [],
      };
      act(() => {
        document.dispatchEvent(new Event("visibilitychange"));
      });
      expect(hydrateAndResume).toHaveBeenCalledTimes(2);

      snapshot = {
        ...INITIAL_COVER_BACKUP_SNAPSHOT,
        phase: "idle",
        pendingRestore: false,
        pauseReasons: [],
      };
      act(() => {
        window.dispatchEvent(new Event("online"));
        document.dispatchEvent(new Event("visibilitychange"));
      });
      expect(hydrateAndResume).toHaveBeenCalledTimes(2);

      // 4. 再開失敗時は非機密 warn ログを記録
      snapshot = {
        ...INITIAL_COVER_BACKUP_SNAPSHOT,
        phase: "idle",
        pendingRestore: true,
        pauseReasons: [],
      };
      hydrateAndResume.mockRejectedValueOnce(new Error("secret-resume-error"));
      act(() => {
        document.dispatchEvent(new Event("visibilitychange"));
      });
      await vi.waitFor(() => {
        expect(hydrateAndResume).toHaveBeenCalledTimes(3);
        expect(
          diagnosticLogger
            .getEntries()
            .some(
              (e) =>
                e.scope === "backup" &&
                e.level === "warn" &&
                e.detail?.includes("reason=hydrate-cover-backup-failed"),
            ),
        ).toBe(true);
      });
      expect(diagnosticLogger.formatReport()).not.toContain(
        "secret-resume-error",
      );

      // 5. unmount 後はリスナー解除されること
      unmount();
      act(() => {
        window.dispatchEvent(new Event("online"));
        document.dispatchEvent(new Event("visibilitychange"));
      });
      expect(hydrateAndResume).toHaveBeenCalledTimes(3);
    } finally {
      if (originalVisibility) {
        Object.defineProperty(document, "visibilityState", originalVisibility);
      } else {
        delete (document as unknown as { visibilityState?: unknown })
          .visibilityState;
      }
    }
  });

  it("初回認証水和時はcoverBackupScheduler.hydrateAndResume完了後にcoverExtractionSchedulerをresume/syncQueueし、水和中のサインアウト・アンマウント・水和失敗を安全に処理すること (AC-BK-22, AC-COV-13)", async () => {
    const events: string[] = [];
    const sessionA: GoogleAuthSession = {
      email: "startup@example.com",
      accessToken: "ya29.startup",
      expiresAt: Date.now() + 60_000,
      hasAppDataScope: true,
    };

    const createSchedulers = () => {
      let resolveHydrate!: () => void;
      let rejectHydrate!: (error: Error) => void;
      const hydratePromise = new Promise<void>((resolve, reject) => {
        resolveHydrate = resolve;
        rejectHydrate = reject;
      });
      const extraction: CoverExtractionScheduler = {
        syncQueue: vi.fn(async () => {
          events.push("extract:syncQueue");
        }),
        setViewportVolumeIds: vi.fn(),
        pause: vi.fn((reason) => {
          events.push(`extract:pause:${reason}`);
        }),
        resume: vi.fn((reason) => {
          events.push(`extract:resume:${reason}`);
        }),
        retryFailedCovers: vi.fn(async () => 0),
        reextractSeriesCovers: vi.fn(async () => 0),
        notifyVolumesPending: vi.fn(async () => undefined),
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
        subscribeProgress: vi.fn(() => () => undefined),
        subscribeVolumeUpdated: vi.fn(() => () => undefined),
        resetForTest: vi.fn(async () => undefined),
        dispose: vi.fn(),
      };
      const coverBackup: CoverBackupScheduler = {
        getSnapshot: vi.fn(() => ({ ...INITIAL_COVER_BACKUP_SNAPSHOT })),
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
        deleteAllCloudCovers: vi.fn(async () => ({ deletedFiles: 0 })),
        hydrateAndResume: vi.fn(async () => {
          events.push("backup:hydrate:start");
          await hydratePromise;
          extraction.pause("cover-restore");
          events.push("backup:hydrate:done");
        }),
        waitForIdle: vi.fn(async () => undefined),
        clearLocalStateForAccountChange: vi.fn(async () => undefined),
        resetForTest: vi.fn(async () => undefined),
        dispose: vi.fn(),
      };
      return {
        extraction,
        coverBackup,
        resolveHydrate,
        rejectHydrate,
        hydratePromise,
      };
    };

    // 1. cached === null -> getSession() 解決時: hydrateAndResume が cover-restore を獲得するまで extraction は resume/syncQueue されない
    const authListeners1 = new Set<
      (session: GoogleAuthSession | null) => void
    >();
    let resolveSession1!: (session: GoogleAuthSession | null) => void;
    const sessionPromise1 = new Promise<GoogleAuthSession | null>((resolve) => {
      resolveSession1 = resolve;
    });
    const authBridge1: GoogleAuthBridge = {
      getCachedSession: vi.fn(() => null),
      getSession: vi.fn(() => sessionPromise1),
      signIn: vi.fn(),
      authorizeAppDataScope: vi.fn(),
      signOut: vi.fn(async () => undefined),
      getValidAccessToken: vi.fn(async () => sessionA.accessToken),
      subscribeSession: vi.fn((listener) => {
        authListeners1.add(listener);
        return () => {
          authListeners1.delete(listener);
        };
      }),
    };
    const s1 = createSchedulers();
    const { unmount: unmount1 } = render(
      <ServiceProvider
        googleAuthBridge={authBridge1}
        coverExtractionScheduler={s1.extraction}
        coverBackupScheduler={s1.coverBackup}
      >
        <div>startup-order</div>
      </ServiceProvider>,
    );

    await act(async () => {
      resolveSession1(sessionA);
      await sessionPromise1;
    });
    expect(s1.coverBackup.hydrateAndResume).toHaveBeenCalledTimes(1);
    expect(s1.extraction.resume).not.toHaveBeenCalled();
    expect(s1.extraction.syncQueue).not.toHaveBeenCalled();

    await act(async () => {
      s1.resolveHydrate();
      await s1.hydratePromise;
    });
    await vi.waitFor(() => {
      expect(s1.extraction.syncQueue).toHaveBeenCalledTimes(1);
    });
    expect(events.indexOf("extract:pause:cover-restore")).toBeGreaterThan(-1);
    expect(events.indexOf("extract:pause:cover-restore")).toBeLessThan(
      events.indexOf("extract:resume:unauthenticated"),
    );
    expect(events.indexOf("extract:resume:unauthenticated")).toBeLessThan(
      events.indexOf("extract:syncQueue"),
    );
    unmount1();

    // 2. 水和進行中にサインアウト（authSeq 変化）した場合、古い水和解決で extraction が resume されないこと
    events.length = 0;
    const authListeners2 = new Set<
      (session: GoogleAuthSession | null) => void
    >();
    const authBridge2: GoogleAuthBridge = {
      ...authBridge1,
      getCachedSession: vi.fn(() => sessionA),
      getSession: vi.fn(async () => sessionA),
      subscribeSession: vi.fn((listener) => {
        authListeners2.add(listener);
        return () => {
          authListeners2.delete(listener);
        };
      }),
    };
    const s2 = createSchedulers();
    const { unmount: unmount2 } = render(
      <ServiceProvider
        googleAuthBridge={authBridge2}
        coverExtractionScheduler={s2.extraction}
        coverBackupScheduler={s2.coverBackup}
      >
        <div>signout-during-hydrate</div>
      </ServiceProvider>,
    );
    expect(s2.extraction.pause).toHaveBeenCalledWith("unauthenticated");
    expect(s2.extraction.resume).not.toHaveBeenCalled();
    act(() => {
      for (const listener of [...authListeners2]) {
        listener(null);
      }
    });
    await act(async () => {
      s2.resolveHydrate();
      await s2.hydratePromise;
    });
    expect(s2.extraction.resume).not.toHaveBeenCalled();
    expect(s2.extraction.syncQueue).not.toHaveBeenCalled();
    unmount2();

    // 3. 水和進行中にアンマウント（!active）した場合も古い水和解決で extraction が resume されないこと
    const s3 = createSchedulers();
    const { unmount: unmount3 } = render(
      <ServiceProvider
        googleAuthBridge={authBridge2}
        coverExtractionScheduler={s3.extraction}
        coverBackupScheduler={s3.coverBackup}
      >
        <div>unmount-during-hydrate</div>
      </ServiceProvider>,
    );
    unmount3();
    await act(async () => {
      s3.resolveHydrate();
      await s3.hydratePromise;
    });
    expect(s3.extraction.resume).not.toHaveBeenCalled();
    expect(s3.extraction.syncQueue).not.toHaveBeenCalled();

    // 4. hydrateAndResume が失敗しても非機密 warn を記録しつつ extraction は安全に解放されること
    const s4 = createSchedulers();
    const { unmount: unmount4 } = render(
      <ServiceProvider
        googleAuthBridge={authBridge2}
        coverExtractionScheduler={s4.extraction}
        coverBackupScheduler={s4.coverBackup}
      >
        <div>hydrate-error-recovery</div>
      </ServiceProvider>,
    );
    await act(async () => {
      s4.rejectHydrate(new Error("hydrate-startup-secret-failure"));
      await s4.hydratePromise.catch(() => undefined);
    });
    await vi.waitFor(() => {
      expect(s4.extraction.resume).toHaveBeenCalledWith("unauthenticated");
      expect(s4.extraction.syncQueue).toHaveBeenCalledTimes(1);
    });
    expect(diagnosticLogger.formatReport()).not.toContain(
      "hydrate-startup-secret-failure",
    );
    unmount4();

    // 5. 実 GoogleAuthTokenManager.runRestore() の subscribeSession 同期発火 -> getSession().then 連続2重通知および
    //    水和中の同一アカウント再通知でもバイパスせず inflightHydratePromise を共有待機し、完了後に 1 回だけ解放すること (R2-01)
    events.length = 0;
    const realAdapter = new MockGoogleAuthAdapter({
      initialLinked: true,
      email: "startup@example.com",
      initialAccessToken: "ya29.restore-real",
      initialAppDataScopeGranted: true,
    });
    const realTokenManager = new GoogleAuthTokenManager(realAdapter);
    const s5 = createSchedulers();
    const { unmount: unmount5 } = render(
      <ServiceProvider
        googleAuthBridge={realTokenManager}
        coverExtractionScheduler={s5.extraction}
        coverBackupScheduler={s5.coverBackup}
      >
        <div>real-token-manager-double-notify</div>
      </ServiceProvider>,
    );

    await vi.waitFor(() => {
      expect(s5.coverBackup.hydrateAndResume).toHaveBeenCalledTimes(1);
    });
    // getSession().then の 2 回目通知まで消化しても hydrateAndResume 解決前は未解放であること
    await act(async () => {
      await realTokenManager.getSession();
      await Promise.resolve();
    });
    expect(s5.coverBackup.hydrateAndResume).toHaveBeenCalledTimes(1);
    expect(s5.extraction.resume).not.toHaveBeenCalled();
    expect(s5.extraction.syncQueue).not.toHaveBeenCalled();

    // 水和中に同一アカウントの再通知（スコープ更新等）が来ても重複 hydrate や先行解放しないこと
    await act(async () => {
      await realTokenManager.authorizeAppDataScope();
      await Promise.resolve();
    });
    expect(s5.coverBackup.hydrateAndResume).toHaveBeenCalledTimes(1);
    expect(s5.extraction.resume).not.toHaveBeenCalled();
    expect(s5.extraction.syncQueue).not.toHaveBeenCalled();

    // hydrateAndResume 完了後、cover-restore 獲得に続いて 1 回だけ resume("unauthenticated") + syncQueue() が実行されること
    await act(async () => {
      s5.resolveHydrate();
      await s5.hydratePromise;
    });
    await vi.waitFor(() => {
      expect(s5.extraction.resume).toHaveBeenCalledTimes(1);
      expect(s5.extraction.syncQueue).toHaveBeenCalledTimes(1);
    });
    expect(s5.extraction.resume).toHaveBeenCalledWith("unauthenticated");
    expect(events.indexOf("extract:pause:cover-restore")).toBeGreaterThan(-1);
    expect(events.indexOf("extract:pause:cover-restore")).toBeLessThan(
      events.indexOf("extract:resume:unauthenticated"),
    );
    expect(events.indexOf("extract:resume:unauthenticated")).toBeLessThan(
      events.indexOf("extract:syncQueue"),
    );

    // 水和完了後の同一アカウント更新では hydratedAccountKey 確定済みのため再 hydrate せず即時解放されること
    await act(async () => {
      await realTokenManager.authorizeAppDataScope();
    });
    expect(s5.coverBackup.hydrateAndResume).toHaveBeenCalledTimes(1);
    expect(s5.extraction.syncQueue).toHaveBeenCalledTimes(2);
    unmount5();
  });
});
