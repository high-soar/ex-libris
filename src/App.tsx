import { useCallback, useEffect, useLayoutEffect, useRef } from "react";
import { ServiceProvider } from "./app/ServiceProvider";
import type { CoordinatorSessionHandle } from "./app/coordinatorClient";
import { useServices } from "./app/serviceContext";
import type { AppBridge } from "./bridges/app/types";
import type {
  GoogleAuthBridge,
  GoogleAuthSession,
} from "./bridges/oauth/types";
import { diagnosticLogger } from "./diagnostics/diagnosticLogger";
import type { DiagnosticLogger } from "./diagnostics/types";
import type { CoverExtractionScheduler } from "./engine/cover/types";
import type { MetadataRequestController } from "./providers/metadata/metadataRequestController";
import type { MetadataEnrichmentScheduler } from "./providers/metadata/types";
import type { CoverBackupScheduler } from "./providers/sync/coverPackTypes";
import type { CloudBackupScheduler } from "./providers/sync/types";
import {
  BookshelfPage,
  type BookshelfPageInitialSnapshot,
} from "./features/bookshelf/BookshelfPage";
import { useBookshelfUiStateStore } from "./features/bookshelf/bookshelfUiStateStore";
import type { DriveSetupBannerState } from "./features/bookshelf/DriveSetupBanner";
import { ReaderPage } from "./features/reader/ReaderPage";
import { SeriesDetailPage } from "./features/series-detail/SeriesDetailPage";
import type { SeriesDetailPageInitialSnapshot } from "./features/series-detail/types";
import { SettingsPage } from "./features/settings/SettingsPage";
import type { SettingsPageInitialSnapshot } from "./features/settings/types";
import { useSecretModeStore } from "./shared/bookshelf/secretModeStore";
import { RouterProvider } from "./shared/router/RouterProvider";
import { useRouter } from "./shared/router/routerContext";
import { useDriveSyncStateStore } from "./shared/sync/driveSyncStateStore";
import { openDatabaseSafely } from "./storage/dbLifecycle";
import { useStorageHealthStore } from "./storage/storageHealthStore";
import {
  refreshStorageDiagnostics,
  reportStoragePersistenceAndSummary,
} from "./storage/storagePersistence";

export interface AppProps {
  readonly initialPath?: string;
  readonly appBridge?: AppBridge;
  readonly googleAuthBridge?: GoogleAuthBridge;
  readonly createCoordinatorSession?: () => CoordinatorSessionHandle;
  readonly coverExtractionScheduler?: CoverExtractionScheduler;
  readonly metadataRequestController?: MetadataRequestController;
  readonly metadataEnrichmentScheduler?: MetadataEnrichmentScheduler;
  readonly cloudBackupScheduler?: CloudBackupScheduler;
  readonly coverBackupScheduler?: CoverBackupScheduler;
  readonly initialDriveSetupState?: DriveSetupBannerState;
  readonly initialBookshelfSnapshot?: BookshelfPageInitialSnapshot;
  readonly initialSeriesDetailSnapshot?: SeriesDetailPageInitialSnapshot;
  readonly initialSettingsSnapshot?: SettingsPageInitialSnapshot;
  readonly settingsLogger?: DiagnosticLogger;
}

interface AppShellProps {
  readonly initialDriveSetupState?: DriveSetupBannerState;
  readonly initialBookshelfSnapshot?: BookshelfPageInitialSnapshot;
  readonly initialSeriesDetailSnapshot?: SeriesDetailPageInitialSnapshot;
  readonly initialSettingsSnapshot?: SettingsPageInitialSnapshot;
  readonly settingsLogger?: DiagnosticLogger;
}

function AppShell({
  initialDriveSetupState,
  initialBookshelfSnapshot,
  initialSeriesDetailSnapshot,
  initialSettingsSnapshot,
  settingsLogger,
}: AppShellProps) {
  const {
    appBridge,
    googleAuthBridge,
    coverExtractionScheduler,
    metadataRequestController,
    metadataEnrichmentScheduler,
    cloudBackupScheduler,
    coverBackupScheduler,
    driveSyncRootsRepo,
    seriesRepo,
  } = useServices();
  const { route, back, isBackBlocked } = useRouter();
  const readerExitRef = useRef<(() => void) | null>(null);
  const bookshelfModalBackRef = useRef<(() => void) | null>(null);
  const bookshelfLayerBackRef = useRef<(() => void) | null>(null);
  const seriesDetailModalBackRef = useRef<(() => void) | null>(null);
  const settingsModalBackRef = useRef<(() => void) | null>(null);
  const routeNameRef = useRef(route.name);
  routeNameRef.current = route.name;
  const prevRouteNameRef = useRef<typeof route.name | null>(null);
  const isBackBlockedRef = useRef(isBackBlocked);
  isBackBlockedRef.current = isBackBlocked;
  const backRef = useRef(back);
  backRef.current = back;
  const isAppForegroundRef = useRef(document.visibilityState !== "hidden");

  useLayoutEffect(() => {
    void openDatabaseSafely();
  }, []);

  useLayoutEffect(() => {
    const prevRouteName = prevRouteNameRef.current;
    prevRouteNameRef.current = route.name;
    if (route.name === "reader-local" || route.name === "reader-volume") {
      coverExtractionScheduler.pause("reader");
      metadataRequestController.pause("reader");
      metadataEnrichmentScheduler.pause("reader");
      cloudBackupScheduler.pause("reader");
      coverBackupScheduler.pause("reader");
      return;
    }
    coverExtractionScheduler.resume("reader");
    metadataRequestController.resume("reader");
    metadataEnrichmentScheduler.resume("reader");
    cloudBackupScheduler.resume("reader");
    coverBackupScheduler.resume("reader");
    if (prevRouteName === "reader-volume") {
      cloudBackupScheduler.requestAutoBackup("reader-exit");
    }
  }, [
    cloudBackupScheduler,
    coverBackupScheduler,
    coverExtractionScheduler,
    metadataEnrichmentScheduler,
    metadataRequestController,
    route.name,
  ]);

  useEffect(() => {
    diagnosticLogger.info("app", "ExLibris shell initialized");
    let isActive = true;
    let hasSignedOutSinceMount = false;
    const unsubscribeSession = googleAuthBridge.subscribeSession((session) => {
      if (session === null) {
        hasSignedOutSinceMount = true;
        useStorageHealthStore.getState().handleSessionSignedOut();
      }
    });
    void (async () => {
      let session: GoogleAuthSession | null = null;
      try {
        session = await googleAuthBridge.getSession();
      } catch {
        session = null;
      }
      if (!isActive) {
        return;
      }
      await reportStoragePersistenceAndSummary({
        driveSyncRootsRepo,
        seriesRepo,
        isStartupEvaluation: true,
        isGoogleLinked: !hasSignedOutSinceMount && session !== null,
        isStillActive: () => isActive,
      });
      if (hasSignedOutSinceMount) {
        useStorageHealthStore.getState().handleSessionSignedOut();
      }
    })();
    return () => {
      isActive = false;
      unsubscribeSession();
    };
  }, [driveSyncRootsRepo, googleAuthBridge, seriesRepo]);

  useEffect(() => {
    let isActive = true;
    let prevCompletedSyncCount =
      useDriveSyncStateStore.getState().completedSyncCount;
    const unsubscribe = useDriveSyncStateStore.subscribe((state) => {
      const nextCount = state.completedSyncCount;
      if (nextCount <= prevCompletedSyncCount) {
        prevCompletedSyncCount = nextCount;
        return;
      }
      prevCompletedSyncCount = nextCount;
      if (routeNameRef.current === "settings") {
        return;
      }
      void refreshStorageDiagnostics({
        driveSyncRootsRepo,
        seriesRepo,
        isStillActive: () => isActive,
      });
    });
    return () => {
      isActive = false;
      unsubscribe();
    };
  }, [driveSyncRootsRepo, seriesRepo]);

  useEffect(() => {
    return useSecretModeStore.subscribe((state, prevState) => {
      if (!prevState.isSecretVisible || state.isSecretVisible) {
        return;
      }
      const uiState = useBookshelfUiStateStore.getState();
      if (
        routeNameRef.current !== "bookshelf" ||
        uiState.viewMode.kind === "all-filtered"
      ) {
        uiState.setSelectedCollectionId(null);
        uiState.returnToEntrance();
        return;
      }
      uiState.resetSearchFilters();
    });
  }, []);

  useEffect(() => {
    const syncScreenPrivacy = (isSecretVisible: boolean) => {
      if (isSecretVisible) {
        void appBridge.setScreenPrivacyEnabled(true).catch(() => {});
        return;
      }
      if (isAppForegroundRef.current && document.visibilityState !== "hidden") {
        void appBridge.setScreenPrivacyEnabled(false).catch(() => {});
      }
    };

    syncScreenPrivacy(useSecretModeStore.getState().isSecretVisible);

    const unsubscribeSecretPrivacy = useSecretModeStore.subscribe(
      (state, prevState) => {
        if (state.isSecretVisible === prevState.isSecretVisible) {
          return;
        }
        syncScreenPrivacy(state.isSecretVisible);
      },
    );

    const unsubscribeAppState = appBridge.addAppStateChangeListener((event) => {
      isAppForegroundRef.current = event.isActive;
      if (!event.isActive) {
        useSecretModeStore.getState().hideSecretMode();
        return;
      }
      if (!useSecretModeStore.getState().isSecretVisible) {
        syncScreenPrivacy(false);
      }
    });
    const handleVisibilityChange = () => {
      const isVisible = document.visibilityState !== "hidden";
      isAppForegroundRef.current = isVisible;
      if (!isVisible) {
        useSecretModeStore.getState().hideSecretMode();
        return;
      }
      if (!useSecretModeStore.getState().isSecretVisible) {
        syncScreenPrivacy(false);
      }
    };
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      unsubscribeSecretPrivacy();
      unsubscribeAppState();
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [appBridge]);

  useEffect(() => {
    return appBridge.addBackButtonListener(() => {
      if (isBackBlockedRef.current) {
        return;
      }
      if (
        routeNameRef.current === "bookshelf" &&
        bookshelfModalBackRef.current
      ) {
        bookshelfModalBackRef.current();
        return;
      }
      if (routeNameRef.current === "settings" && settingsModalBackRef.current) {
        settingsModalBackRef.current();
        return;
      }
      if (
        routeNameRef.current === "series-detail" &&
        seriesDetailModalBackRef.current
      ) {
        seriesDetailModalBackRef.current();
        return;
      }
      if (
        routeNameRef.current === "reader-local" ||
        routeNameRef.current === "reader-volume"
      ) {
        readerExitRef.current?.();
        return;
      }
      if (
        routeNameRef.current === "settings" ||
        routeNameRef.current === "series-detail"
      ) {
        backRef.current();
        return;
      }
      if (
        routeNameRef.current === "bookshelf" &&
        bookshelfLayerBackRef.current
      ) {
        bookshelfLayerBackRef.current();
        return;
      }
      void appBridge.minimizeApp().catch(() => {});
    });
  }, [appBridge]);

  const handleRegisterReaderExit = useCallback(
    (exitFn: (() => void) | null) => {
      readerExitRef.current = exitFn;
    },
    [],
  );

  const handleRegisterBookshelfModalBack = useCallback(
    (closeModalFn: (() => void) | null) => {
      bookshelfModalBackRef.current = closeModalFn;
    },
    [],
  );

  const handleRegisterBookshelfLayerBack = useCallback(
    (layerBackFn: (() => void) | null) => {
      bookshelfLayerBackRef.current = layerBackFn;
    },
    [],
  );

  const handleRegisterSeriesDetailModalBack = useCallback(
    (closeModalFn: (() => void) | null) => {
      seriesDetailModalBackRef.current = closeModalFn;
    },
    [],
  );

  const handleRegisterSettingsModalBack = useCallback(
    (closeModalFn: (() => void) | null) => {
      settingsModalBackRef.current = closeModalFn;
    },
    [],
  );

  return (
    <div
      data-testid="app-root"
      data-app-ready="true"
      className="min-h-screen bg-slate-950 text-slate-100"
    >
      {route.name === "reader-local" || route.name === "reader-volume" ? (
        <ReaderPage
          key={route.path}
          onRegisterExit={handleRegisterReaderExit}
        />
      ) : route.name === "series-detail" ? (
        <SeriesDetailPage
          key={route.seriesId}
          seriesId={route.seriesId}
          onRegisterModalBack={handleRegisterSeriesDetailModalBack}
          {...(initialSeriesDetailSnapshot !== undefined
            ? { initialSnapshot: initialSeriesDetailSnapshot }
            : {})}
        />
      ) : route.name === "settings" ? (
        <SettingsPage
          onRegisterModalBack={handleRegisterSettingsModalBack}
          {...(initialSettingsSnapshot !== undefined
            ? { initialSnapshot: initialSettingsSnapshot }
            : {})}
          {...(settingsLogger !== undefined ? { logger: settingsLogger } : {})}
        />
      ) : (
        <BookshelfPage
          onRegisterModalBack={handleRegisterBookshelfModalBack}
          onRegisterLayerBack={handleRegisterBookshelfLayerBack}
          {...(initialDriveSetupState !== undefined
            ? { initialDriveSetupState }
            : {})}
          {...(initialBookshelfSnapshot !== undefined
            ? { initialSnapshot: initialBookshelfSnapshot }
            : {})}
        />
      )}
    </div>
  );
}

export function App({
  initialPath,
  appBridge,
  googleAuthBridge,
  createCoordinatorSession,
  coverExtractionScheduler,
  metadataRequestController,
  metadataEnrichmentScheduler,
  cloudBackupScheduler,
  coverBackupScheduler,
  initialDriveSetupState,
  initialBookshelfSnapshot,
  initialSeriesDetailSnapshot,
  initialSettingsSnapshot,
  settingsLogger,
}: AppProps) {
  return (
    <ServiceProvider
      appBridge={appBridge}
      googleAuthBridge={googleAuthBridge}
      createCoordinatorSession={createCoordinatorSession}
      coverExtractionScheduler={coverExtractionScheduler}
      metadataRequestController={metadataRequestController}
      metadataEnrichmentScheduler={metadataEnrichmentScheduler}
      cloudBackupScheduler={cloudBackupScheduler}
      coverBackupScheduler={coverBackupScheduler}
    >
      <RouterProvider initialPath={initialPath}>
        <AppShell
          initialDriveSetupState={initialDriveSetupState}
          initialBookshelfSnapshot={initialBookshelfSnapshot}
          initialSeriesDetailSnapshot={initialSeriesDetailSnapshot}
          initialSettingsSnapshot={initialSettingsSnapshot}
          settingsLogger={settingsLogger}
        />
      </RouterProvider>
    </ServiceProvider>
  );
}
