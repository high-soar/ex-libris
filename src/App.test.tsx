import { composeStories } from "@storybook/react";
import { act, cleanup, render, screen } from "@testing-library/react";
import { type ReactElement, useEffect } from "react";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  type MockInstance,
  vi,
} from "vitest";
import { App } from "./App";
import * as stories from "./App.stories";
import { useServices } from "./app/serviceContext";
import type { CoordinatorSessionHandle } from "./app/coordinatorClient";
import { MockAppBridge } from "./bridges/app/mockAppBridge";
import { MockMetadataHttpClient } from "./bridges/http/mockMetadataHttpClient";
import type {
  AuthSessionListener,
  GoogleAuthBridge,
  GoogleAuthSession,
} from "./bridges/oauth/types";
import {
  createDiagnosticLogger,
  diagnosticLogger,
} from "./diagnostics/diagnosticLogger";
import type { CoverExtractionScheduler } from "./engine/cover/types";
import type { CoordinatorWorkerApi } from "./engine/types";
import * as BookshelfPageModule from "./features/bookshelf/BookshelfPage";
import * as ReaderPageModule from "./features/reader/ReaderPage";
import { MetadataRequestController } from "./providers/metadata/metadataRequestController";
import type { MetadataEnrichmentScheduler } from "./providers/metadata/types";
import type { CoverBackupScheduler } from "./providers/sync/coverPackTypes";
import type { CloudBackupScheduler } from "./providers/sync/types";
import * as SeriesDetailPageModule from "./features/series-detail/SeriesDetailPage";
import * as SettingsPageModule from "./features/settings/SettingsPage";
import {
  resetBookshelfUiState,
  useBookshelfUiStateStore,
} from "./features/bookshelf/bookshelfUiStateStore";
import { EMPTY_BOOKSHELF_FILTER_CRITERIA } from "./shared/bookshelf/bookshelfSearchEngine";
import {
  resetSecretModeState,
  useSecretModeStore,
} from "./shared/bookshelf/secretModeStore";
import { useRouter } from "./shared/router/routerContext";
import { INITIAL_COVER_BACKUP_SNAPSHOT } from "./shared/sync/coverBackupStateStore";
import {
  resetDriveSyncState,
  useDriveSyncStateStore,
} from "./shared/sync/driveSyncStateStore";
import { db, resetTestDb } from "./storage/db";
import * as dbLifecycleModule from "./storage/dbLifecycle";
import { DexieDriveSyncRootsRepository } from "./storage/repositories/driveSyncRootsRepository";
import {
  resetStorageHealthState,
  useStorageHealthStore,
} from "./storage/storageHealthStore";
import * as storagePersistenceModule from "./storage/storagePersistence";
import type { DriveSyncRootRecord } from "./storage/types";

const { Default, SettingsRoute, ReaderLocalFallback, SeriesDetailRoute } =
  composeStories(stories);

function createDeferred<T>() {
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

describe("App", () => {
  const originalUrl = `${window.location.pathname}${window.location.search}${window.location.hash}`;

  let bookshelfSpy: MockInstance<typeof BookshelfPageModule.BookshelfPage>;
  let readerSpy: MockInstance<typeof ReaderPageModule.ReaderPage>;
  let seriesDetailSpy: MockInstance<
    typeof SeriesDetailPageModule.SeriesDetailPage
  >;
  let settingsSpy: MockInstance<typeof SettingsPageModule.SettingsPage>;

  beforeEach(async () => {
    await resetTestDb();
    diagnosticLogger.clear();
    resetSecretModeState();
    resetBookshelfUiState();
    resetDriveSyncState();
    resetStorageHealthState();
    delete window.__exLibrisServices;
    window.history.replaceState(null, "", "/");

    bookshelfSpy = vi
      .spyOn(BookshelfPageModule, "BookshelfPage")
      .mockImplementation(() => null as unknown as ReactElement);
    readerSpy = vi
      .spyOn(ReaderPageModule, "ReaderPage")
      .mockImplementation(() => null);
    seriesDetailSpy = vi
      .spyOn(SeriesDetailPageModule, "SeriesDetailPage")
      .mockImplementation(() => null);
    settingsSpy = vi
      .spyOn(SettingsPageModule, "SettingsPage")
      .mockImplementation(() => null);
  });

  afterEach(async () => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    await resetTestDb();
    resetDriveSyncState();
    resetStorageHealthState();
    window.history.replaceState(null, "", originalUrl || "/");
    delete window.__exLibrisServices;
  });

  const getLatestBookshelfProps =
    (): BookshelfPageModule.BookshelfPageProps => {
      const lastCall = bookshelfSpy.mock.calls.at(-1);
      expect(lastCall).toBeDefined();
      return lastCall![0] as BookshelfPageModule.BookshelfPageProps;
    };

  const getLatestReaderProps = (): ReaderPageModule.ReaderPageProps => {
    const lastCall = readerSpy.mock.calls.at(-1);
    expect(lastCall).toBeDefined();
    return lastCall![0] as ReaderPageModule.ReaderPageProps;
  };

  const getLatestSeriesDetailProps =
    (): SeriesDetailPageModule.SeriesDetailPageProps => {
      const lastCall = seriesDetailSpy.mock.calls.at(-1);
      expect(lastCall).toBeDefined();
      return lastCall![0] as SeriesDetailPageModule.SeriesDetailPageProps;
    };

  const getLatestSettingsProps = (): SettingsPageModule.SettingsPageProps => {
    const lastCall = settingsSpy.mock.calls.at(-1);
    expect(lastCall).toBeDefined();
    return lastCall![0] as SettingsPageModule.SettingsPageProps;
  };

  it("全Storybookストーリーを描画しルートに応じた子PageへPropsを正しく渡すこと", () => {
    const { unmount: unmountDefault } = render(<Default />);
    expect(screen.getByTestId("app-root")).toHaveAttribute(
      "data-app-ready",
      "true",
    );
    expect(window.__exLibrisServices?.isReady).toBe(true);
    expect(getLatestBookshelfProps()).toEqual({
      onRegisterModalBack: expect.any(Function),
      onRegisterLayerBack: expect.any(Function),
      initialSnapshot: {
        driveSetupState: { kind: "ready" },
        seriesItems: [],
        recentHistory: [],
      },
    });
    expect(readerSpy).not.toHaveBeenCalled();
    expect(settingsSpy).not.toHaveBeenCalled();
    expect(diagnosticLogger.getEntries()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          level: "info",
          scope: "app",
        }),
      ]),
    );
    unmountDefault();

    bookshelfSpy.mockClear();
    settingsSpy.mockClear();
    const { unmount: unmountSettings } = render(<SettingsRoute />);
    expect(settingsSpy).toHaveBeenCalledTimes(1);
    expect(bookshelfSpy).not.toHaveBeenCalled();
    expect(getLatestSettingsProps()).toEqual({
      onRegisterModalBack: expect.any(Function),
      initialSnapshot: expect.objectContaining({
        authState: expect.objectContaining({ status: "connected" }),
      }),
    });
    unmountSettings();

    bookshelfSpy.mockClear();
    readerSpy.mockClear();
    seriesDetailSpy.mockClear();
    settingsSpy.mockClear();
    const { unmount: unmountLocal } = render(<ReaderLocalFallback />);
    expect(readerSpy).toHaveBeenCalledTimes(1);
    expect(getLatestReaderProps()).toEqual({
      onRegisterExit: expect.any(Function),
    });
    expect(bookshelfSpy).not.toHaveBeenCalled();
    unmountLocal();

    bookshelfSpy.mockClear();
    readerSpy.mockClear();
    seriesDetailSpy.mockClear();
    settingsSpy.mockClear();
    render(<SeriesDetailRoute />);
    expect(seriesDetailSpy).toHaveBeenCalledTimes(1);
    expect(getLatestSeriesDetailProps()).toEqual({
      seriesId: "series-dungeon",
      onRegisterModalBack: expect.any(Function),
      initialSnapshot: expect.objectContaining({ kind: "ready" }),
    });
    expect(bookshelfSpy).not.toHaveBeenCalled();
  });

  it("ルートパス（'/'・'/settings'・'/read/local'・未知パス）に応じてBookshelfPage・SettingsPage・ReaderPageを切り替えること", () => {
    let triggerNavigate: ((to: string) => void) | null = null;
    bookshelfSpy.mockImplementation(() => {
      const { navigate } = useRouter();
      triggerNavigate = navigate;
      return null as unknown as ReactElement;
    });

    const { unmount: unmountUnknown } = render(
      <App initialPath="/unknown/path" />,
    );
    expect(bookshelfSpy).toHaveBeenCalledTimes(1);
    expect(getLatestBookshelfProps()).toEqual({
      onRegisterModalBack: expect.any(Function),
      onRegisterLayerBack: expect.any(Function),
    });
    expect(readerSpy).not.toHaveBeenCalled();
    expect(settingsSpy).not.toHaveBeenCalled();

    // Bookshelf -> /settings への遷移で SettingsPage へ切り替わる
    act(() => {
      triggerNavigate?.("/settings");
    });
    expect(settingsSpy).toHaveBeenCalledTimes(1);

    // /settings -> /read/local への遷移で ReaderPage へ切り替わる
    act(() => {
      triggerNavigate?.("/read/local");
    });
    expect(readerSpy).toHaveBeenCalledTimes(1);
    unmountUnknown();

    const customLogger = createDiagnosticLogger(10);
    bookshelfSpy.mockClear();
    readerSpy.mockClear();
    settingsSpy.mockClear();
    render(<App initialPath="/settings" settingsLogger={customLogger} />);
    expect(settingsSpy).toHaveBeenCalledTimes(1);
    expect(getLatestSettingsProps()).toEqual({
      onRegisterModalBack: expect.any(Function),
      logger: customLogger,
    });

    bookshelfSpy.mockClear();
    render(
      <App
        initialPath="/"
        initialDriveSetupState={{ kind: "unauthenticated" }}
      />,
    );
    expect(getLatestBookshelfProps()).toEqual({
      onRegisterModalBack: expect.any(Function),
      onRegisterLayerBack: expect.any(Function),
      initialDriveSetupState: { kind: "unauthenticated" },
    });

    bookshelfSpy.mockClear();
    readerSpy.mockClear();
    settingsSpy.mockClear();
    render(<App initialPath="/read/local" />);
    expect(readerSpy).toHaveBeenCalledTimes(1);
    expect(bookshelfSpy).not.toHaveBeenCalled();
  });

  it("AppBridgeのハードウェア戻るボタンで優先度1(isBackBlocked)・2(Settingsモーダル)・3(TR-08終了)・4(/settings復帰)・5(minimizeApp)を実行しアンマウント時に解除すること", async () => {
    const bridge = new MockAppBridge();
    const customSessionFactory = vi.fn((): CoordinatorSessionHandle => ({
      api: {} as CoordinatorWorkerApi,
      dispose: vi.fn(),
    }));

    let capturedFactory: (() => CoordinatorSessionHandle) | null = null;
    let triggerNavigate: ((to: string) => void) | null = null;
    let setBackBlockedRef: ((blocked: boolean) => void) | null = null;
    let currentRoutePath = "/";

    bookshelfSpy.mockImplementation(() => {
      const services = useServices();
      const router = useRouter();
      capturedFactory = services.createCoordinatorSession;
      triggerNavigate = router.navigate;
      setBackBlockedRef = router.setBackBlocked;
      currentRoutePath = router.route.path;
      return null as unknown as ReactElement;
    });
    settingsSpy.mockImplementation(() => {
      const router = useRouter();
      triggerNavigate = router.navigate;
      setBackBlockedRef = router.setBackBlocked;
      currentRoutePath = router.route.path;
      return null;
    });

    const { unmount } = render(
      <App
        initialPath="/"
        appBridge={bridge}
        createCoordinatorSession={customSessionFactory}
      />,
    );

    expect(window.__exLibrisServices?.appBridge).toBe(bridge);
    expect(capturedFactory).toBe(customSessionFactory);

    // 優先度 5: SCR-01 表示中に戻るボタン押下 -> minimizeApp() 実行
    await act(async () => {
      await bridge.triggerBackButton();
    });
    expect(bridge.getMinimizeAppCallCount()).toBe(1);

    // 優先度 1 + 2 + 4: /settings へ遷移
    act(() => {
      triggerNavigate?.("/settings");
    });
    expect(currentRoutePath).toBe("/settings");

    const modalBackSpy = vi.fn();
    act(() => {
      getLatestSettingsProps().onRegisterModalBack?.(modalBackSpy);
      setBackBlockedRef?.(true);
    });

    // 優先度 1: isBackBlocked=true 中はモーダル閉鎖・戻る遷移・minimize いずれも発火しない
    await act(async () => {
      await bridge.triggerBackButton();
    });
    expect(modalBackSpy).not.toHaveBeenCalled();
    expect(currentRoutePath).toBe("/settings");
    expect(bridge.getMinimizeAppCallCount()).toBe(1);

    // 優先度 2: isBackBlocked=false かつモーダル登録あり -> モーダルのみ閉鎖し /settings に留まる
    act(() => {
      setBackBlockedRef?.(false);
    });
    await act(async () => {
      await bridge.triggerBackButton();
    });
    expect(modalBackSpy).toHaveBeenCalledTimes(1);
    expect(currentRoutePath).toBe("/settings");
    expect(bridge.getMinimizeAppCallCount()).toBe(1);

    // 優先度 4: モーダル登録解除後 -> /settings から前画面 '/' へ復帰 (TR-09)
    act(() => {
      getLatestSettingsProps().onRegisterModalBack?.(null);
    });
    await act(async () => {
      await bridge.triggerBackButton();
    });
    await act(async () => {
      await vi.waitFor(() => {
        expect(currentRoutePath).toBe("/");
      });
    });
    expect(bridge.getMinimizeAppCallCount()).toBe(1);

    // 優先度 3: /read/local 遷移後、登録された exit コールバックを実行（未登録時は安全にノーオペ）
    act(() => {
      triggerNavigate?.("/read/local");
    });
    await act(async () => {
      await bridge.triggerBackButton();
    });
    expect(bridge.getMinimizeAppCallCount()).toBe(1);

    const exitSpy = vi.fn();
    act(() => {
      getLatestReaderProps().onRegisterExit?.(exitSpy);
    });
    await act(async () => {
      await bridge.triggerBackButton();
    });
    expect(exitSpy).toHaveBeenCalledTimes(1);
    expect(bridge.getMinimizeAppCallCount()).toBe(1);

    // 登録解除 (null) 後の backButton は安全にノーオペとなること
    act(() => {
      getLatestReaderProps().onRegisterExit?.(null);
    });
    await act(async () => {
      await bridge.triggerBackButton();
    });
    expect(exitSpy).toHaveBeenCalledTimes(1);
    expect(bridge.getMinimizeAppCallCount()).toBe(1);

    // アンマウント後はバックキーリスナーが解除されること
    unmount();
    await act(async () => {
      await bridge.triggerBackButton();
    });
    expect(exitSpy).toHaveBeenCalledTimes(1);
    expect(bridge.getMinimizeAppCallCount()).toBe(1);
  });

  it("minimizeAppが拒否されても未処理Promise拒否を発生させないこと", async () => {
    const bridge = new MockAppBridge();
    vi.spyOn(bridge, "minimizeApp").mockRejectedValue(
      new Error("minimize failed"),
    );

    const unhandledRejections: unknown[] = [];
    const onUnhandled = (reason: unknown) => {
      unhandledRejections.push(reason);
    };
    process.on("unhandledRejection", onUnhandled);

    try {
      render(<App initialPath="/" appBridge={bridge} />);
      await act(async () => {
        await bridge.triggerBackButton();
        await flushMicrotasks();
      });
      expect(bridge.minimizeApp).toHaveBeenCalledTimes(1);
      expect(unhandledRejections).toEqual([]);
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
  });

  it("5ルート(/series/:seriesId・/read/volume/:volumeId)を描画切替し、ハードウェア戻るボタン優先度3(reader-volume)および4(series-detail)を実行すること (AC-SD-05, AC-RD-18)", async () => {
    const bridge = new MockAppBridge();
    let triggerNavigate: ((to: string) => void) | null = null;
    let currentRoutePath = "/";

    let setSeriesDetailBackBlockedRef: ((blocked: boolean) => void) | null =
      null;
    bookshelfSpy.mockImplementation(() => {
      const router = useRouter();
      triggerNavigate = router.navigate;
      currentRoutePath = router.route.path;
      return null as unknown as ReactElement;
    });
    seriesDetailSpy.mockImplementation(() => {
      const router = useRouter();
      triggerNavigate = router.navigate;
      setSeriesDetailBackBlockedRef = router.setBackBlocked;
      currentRoutePath = router.route.path;
      return null;
    });
    readerSpy.mockImplementation(() => {
      const router = useRouter();
      triggerNavigate = router.navigate;
      currentRoutePath = router.route.path;
      return null;
    });

    const { unmount } = render(<App initialPath="/" appBridge={bridge} />);

    // SCR-01 -> SCR-02 (/series/s-1)
    act(() => {
      triggerNavigate?.("/series/s-1");
    });
    expect(currentRoutePath).toBe("/series/s-1");
    expect(seriesDetailSpy).toHaveBeenCalledTimes(1);
    expect(getLatestSeriesDetailProps()).toEqual({
      seriesId: "s-1",
      onRegisterModalBack: expect.any(Function),
    });

    // 優先度 1 & 2: SCR-02 でモーダル登録時は isBackBlocked でブロック、解除時はモーダルのみ閉鎖
    const seriesModalBackSpy = vi.fn();
    act(() => {
      getLatestSeriesDetailProps().onRegisterModalBack?.(seriesModalBackSpy);
      setSeriesDetailBackBlockedRef?.(true);
    });
    await act(async () => {
      await bridge.triggerBackButton();
    });
    expect(seriesModalBackSpy).not.toHaveBeenCalled();
    expect(currentRoutePath).toBe("/series/s-1");

    act(() => {
      setSeriesDetailBackBlockedRef?.(false);
    });
    await act(async () => {
      await bridge.triggerBackButton();
    });
    expect(seriesModalBackSpy).toHaveBeenCalledTimes(1);
    expect(currentRoutePath).toBe("/series/s-1");
    expect(bridge.getMinimizeAppCallCount()).toBe(0);

    // モーダル登録解除 (null) 後に通常遷移へ進む
    act(() => {
      getLatestSeriesDetailProps().onRegisterModalBack?.(null);
    });

    // SCR-02 -> SCR-03 Drive 巻 (/read/volume/v-1)
    act(() => {
      triggerNavigate?.("/read/volume/v-1");
    });
    expect(currentRoutePath).toBe("/read/volume/v-1");
    expect(readerSpy).toHaveBeenCalledTimes(1);

    // 優先度 3: reader-volume 表示中の戻るボタンは登録済み exit コールバックを実行
    const exitSpy = vi.fn();
    act(() => {
      getLatestReaderProps().onRegisterExit?.(exitSpy);
    });
    await act(async () => {
      await bridge.triggerBackButton();
    });
    expect(exitSpy).toHaveBeenCalledTimes(1);
    expect(bridge.getMinimizeAppCallCount()).toBe(0);

    // SCR-02 (/series/s-1) へ戻り、優先度 4: ハードウェア戻るで '/' へ復帰 (TR-05)
    act(() => {
      triggerNavigate?.("/series/s-1");
    });
    expect(currentRoutePath).toBe("/series/s-1");
    await act(async () => {
      await bridge.triggerBackButton();
    });
    await act(async () => {
      await vi.waitFor(() => {
        expect(currentRoutePath).toBe("/");
      });
    });
    expect(bridge.getMinimizeAppCallCount()).toBe(0);
    unmount();
  });

  it("AppShellのuseLayoutEffectで直接URL・ルート遷移・popstate時にReaderPageのuseEffectより前にpause('reader')を同期発火し、非リーダー復帰時にresume('reader')すること (AC-COV-07, AC-RD-20)", () => {
    const events: string[] = [];
    const scheduler: CoverExtractionScheduler = {
      syncQueue: vi.fn(async () => {}),
      setViewportVolumeIds: vi.fn(),
      pause: vi.fn((reason) => {
        events.push(`pause:${reason}`);
      }),
      resume: vi.fn((reason) => {
        events.push(`resume:${reason}`);
      }),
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

    readerSpy.mockImplementation(() => {
      useEffect(() => {
        events.push("reader-effect");
      }, []);
      return null;
    });

    // 1. 直接 URL (/read/volume/v-1) で ReaderPage useEffect より前に pause("reader") が同期発火すること
    const { unmount: unmountDirectVolume } = render(
      <App
        initialPath="/read/volume/v-1"
        coverExtractionScheduler={scheduler}
      />,
    );
    expect(events.indexOf("pause:reader")).toBeGreaterThanOrEqual(0);
    expect(events.indexOf("reader-effect")).toBeGreaterThan(
      events.indexOf("pause:reader"),
    );
    unmountDirectVolume();

    // 2. 直接 URL (/read/local) でも同様に pause("reader") が同期発火すること
    events.length = 0;
    const { unmount: unmountDirectLocal } = render(
      <App initialPath="/read/local" coverExtractionScheduler={scheduler} />,
    );
    expect(events.indexOf("pause:reader")).toBeGreaterThanOrEqual(0);
    expect(events.indexOf("reader-effect")).toBeGreaterThan(
      events.indexOf("pause:reader"),
    );
    unmountDirectLocal();

    // 3. SCR-01 -> navigate(/read/volume/v-1) -> navigate(/series/s-1) -> popstate(/read/local) -> popstate(/)
    events.length = 0;
    let triggerNavigate: ((to: string) => void) | null = null;
    bookshelfSpy.mockImplementation(() => {
      const router = useRouter();
      triggerNavigate = router.navigate;
      return null as unknown as ReactElement;
    });
    seriesDetailSpy.mockImplementation(() => {
      const router = useRouter();
      triggerNavigate = router.navigate;
      return null;
    });

    const { unmount } = render(
      <App initialPath="/" coverExtractionScheduler={scheduler} />,
    );
    expect(scheduler.resume).toHaveBeenCalledWith("reader");

    events.length = 0;
    act(() => {
      triggerNavigate?.("/read/volume/v-1");
    });
    expect(events.indexOf("pause:reader")).toBeGreaterThanOrEqual(0);
    expect(events.indexOf("reader-effect")).toBeGreaterThan(
      events.indexOf("pause:reader"),
    );

    events.length = 0;
    act(() => {
      triggerNavigate?.("/series/s-1");
    });
    expect(events).toContain("resume:reader");

    // popstate で /read/local へ直接戻った場合も ReaderPage useEffect より前に pause("reader")
    events.length = 0;
    act(() => {
      window.history.pushState(null, "", "/read/local");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    expect(events.indexOf("pause:reader")).toBeGreaterThanOrEqual(0);
    expect(events.indexOf("reader-effect")).toBeGreaterThan(
      events.indexOf("pause:reader"),
    );

    // popstate で / へ戻ると resume("reader")
    events.length = 0;
    act(() => {
      window.history.pushState(null, "", "/");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    expect(events).toContain("resume:reader");
    unmount();
  });

  it("AppShellのuseLayoutEffectでルート変更に応じてmetadataRequestController.pause/resume('reader')が同期連動すること (AC-MD-05)", () => {
    const events: string[] = [];
    const metadataController = new MetadataRequestController({
      httpClient: new MockMetadataHttpClient(),
    });
    vi.spyOn(metadataController, "pause").mockImplementation((reason) => {
      events.push(`metadata-pause:${reason}`);
    });
    vi.spyOn(metadataController, "resume").mockImplementation((reason) => {
      events.push(`metadata-resume:${reason}`);
    });

    readerSpy.mockImplementation(() => {
      useEffect(() => {
        events.push("reader-effect");
      }, []);
      return null;
    });

    // 1. 直接 URL (/read/volume/v-1) で ReaderPage useEffect より前に pause("reader") が同期発火すること
    const { unmount: unmountDirectVolume } = render(
      <App
        initialPath="/read/volume/v-1"
        metadataRequestController={metadataController}
      />,
    );
    expect(events.indexOf("metadata-pause:reader")).toBeGreaterThanOrEqual(0);
    expect(events.indexOf("reader-effect")).toBeGreaterThan(
      events.indexOf("metadata-pause:reader"),
    );
    unmountDirectVolume();

    // 2. 直接 URL (/read/local) でも同様に pause("reader") が同期発火すること
    events.length = 0;
    const { unmount: unmountDirectLocal } = render(
      <App
        initialPath="/read/local"
        metadataRequestController={metadataController}
      />,
    );
    expect(events.indexOf("metadata-pause:reader")).toBeGreaterThanOrEqual(0);
    expect(events.indexOf("reader-effect")).toBeGreaterThan(
      events.indexOf("metadata-pause:reader"),
    );
    unmountDirectLocal();

    // 3. SCR-01 -> navigate(/read/volume/v-1) -> navigate(/series/s-1) -> popstate(/read/local) -> popstate(/)
    events.length = 0;
    let triggerNavigate: ((to: string) => void) | null = null;
    bookshelfSpy.mockImplementation(() => {
      const router = useRouter();
      triggerNavigate = router.navigate;
      return null as unknown as ReactElement;
    });
    seriesDetailSpy.mockImplementation(() => {
      const router = useRouter();
      triggerNavigate = router.navigate;
      return null;
    });

    const { unmount } = render(
      <App initialPath="/" metadataRequestController={metadataController} />,
    );
    expect(events).toContain("metadata-resume:reader");

    events.length = 0;
    act(() => {
      triggerNavigate?.("/read/volume/v-1");
    });
    expect(events.indexOf("metadata-pause:reader")).toBeGreaterThanOrEqual(0);
    expect(events.indexOf("reader-effect")).toBeGreaterThan(
      events.indexOf("metadata-pause:reader"),
    );

    events.length = 0;
    act(() => {
      triggerNavigate?.("/series/s-1");
    });
    expect(events).toContain("metadata-resume:reader");

    events.length = 0;
    act(() => {
      window.history.pushState(null, "", "/read/local");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    expect(events.indexOf("metadata-pause:reader")).toBeGreaterThanOrEqual(0);
    expect(events.indexOf("reader-effect")).toBeGreaterThan(
      events.indexOf("metadata-pause:reader"),
    );

    events.length = 0;
    act(() => {
      window.history.pushState(null, "", "/");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    expect(events).toContain("metadata-resume:reader");
    unmount();
  });

  it("AppShellのuseLayoutEffectでルート変更に応じてmetadataEnrichmentScheduler.pause/resume('reader')が同期連動すること (AC-MD-14)", () => {
    const events: string[] = [];
    const enrichmentScheduler: MetadataEnrichmentScheduler = {
      syncQueue: vi.fn(async () => {}),
      pause: vi.fn((reason) => {
        events.push(`enrichment-pause:${reason}`);
      }),
      resume: vi.fn((reason) => {
        events.push(`enrichment-resume:${reason}`);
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

    readerSpy.mockImplementation(() => {
      useEffect(() => {
        events.push("reader-effect");
      }, []);
      return null;
    });

    // 1. 直接 URL (/read/volume/v-1) で ReaderPage useEffect より前に pause("reader") が同期発火
    const { unmount: unmountDirectVolume } = render(
      <App
        initialPath="/read/volume/v-1"
        metadataEnrichmentScheduler={enrichmentScheduler}
      />,
    );
    expect(events.indexOf("enrichment-pause:reader")).toBeGreaterThanOrEqual(0);
    expect(events.indexOf("reader-effect")).toBeGreaterThan(
      events.indexOf("enrichment-pause:reader"),
    );
    unmountDirectVolume();

    // 2. 直接 URL (/read/local) でも同様に pause("reader") が同期発火
    events.length = 0;
    const { unmount: unmountDirectLocal } = render(
      <App
        initialPath="/read/local"
        metadataEnrichmentScheduler={enrichmentScheduler}
      />,
    );
    expect(events.indexOf("enrichment-pause:reader")).toBeGreaterThanOrEqual(0);
    expect(events.indexOf("reader-effect")).toBeGreaterThan(
      events.indexOf("enrichment-pause:reader"),
    );
    unmountDirectLocal();

    // 3. SCR-01 -> navigate(/read/volume/v-1) -> navigate(/series/s-1) -> popstate(/read/local) -> popstate(/)
    events.length = 0;
    let triggerNavigate: ((to: string) => void) | null = null;
    bookshelfSpy.mockImplementation(() => {
      const router = useRouter();
      triggerNavigate = router.navigate;
      return null as unknown as ReactElement;
    });
    seriesDetailSpy.mockImplementation(() => {
      const router = useRouter();
      triggerNavigate = router.navigate;
      return null;
    });

    const { unmount } = render(
      <App initialPath="/" metadataEnrichmentScheduler={enrichmentScheduler} />,
    );
    expect(events).toContain("enrichment-resume:reader");

    events.length = 0;
    act(() => {
      triggerNavigate?.("/read/volume/v-1");
    });
    expect(events.indexOf("enrichment-pause:reader")).toBeGreaterThanOrEqual(0);
    expect(events.indexOf("reader-effect")).toBeGreaterThan(
      events.indexOf("enrichment-pause:reader"),
    );

    events.length = 0;
    act(() => {
      triggerNavigate?.("/series/s-1");
    });
    expect(events).toContain("enrichment-resume:reader");

    events.length = 0;
    act(() => {
      window.history.pushState(null, "", "/read/local");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    expect(events.indexOf("enrichment-pause:reader")).toBeGreaterThanOrEqual(0);
    expect(events.indexOf("reader-effect")).toBeGreaterThan(
      events.indexOf("enrichment-pause:reader"),
    );

    events.length = 0;
    act(() => {
      window.history.pushState(null, "", "/");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    expect(events).toContain("enrichment-resume:reader");
    unmount();
  });

  it("SCR-01で優先度1(isBackBlocked)・2(モーダル閉鎖)・4.5(館内→L0階層戻る)・5(minimizeApp)が順序通りに動作すること (AC-BS-16, AC-BS-24)", async () => {
    const bridge = new MockAppBridge();
    let setBackBlockedRef: ((blocked: boolean) => void) | null = null;

    bookshelfSpy.mockImplementation(() => {
      const router = useRouter();
      setBackBlockedRef = router.setBackBlocked;
      return null as unknown as ReactElement;
    });

    const { unmount } = render(<App initialPath="/" appBridge={bridge} />);

    const bookshelfModalBackSpy = vi.fn();
    const bookshelfLayerBackSpy = vi.fn();
    act(() => {
      getLatestBookshelfProps().onRegisterModalBack?.(bookshelfModalBackSpy);
      getLatestBookshelfProps().onRegisterLayerBack?.(bookshelfLayerBackSpy);
      setBackBlockedRef?.(true);
    });

    // 優先度 1: isBackBlocked=true 中はモーダル閉鎖・階層戻る・minimizeApp のいずれも実行しない
    await act(async () => {
      await bridge.triggerBackButton();
    });
    expect(bookshelfModalBackSpy).not.toHaveBeenCalled();
    expect(bookshelfLayerBackSpy).not.toHaveBeenCalled();
    expect(bridge.getMinimizeAppCallCount()).toBe(0);

    // 優先度 2: isBackBlocked=false かつモーダル登録中はモーダル閉鎖ハンドラのみ実行（階層戻るは未実行）
    act(() => {
      setBackBlockedRef?.(false);
    });
    await act(async () => {
      await bridge.triggerBackButton();
    });
    expect(bookshelfModalBackSpy).toHaveBeenCalledTimes(1);
    expect(bookshelfLayerBackSpy).not.toHaveBeenCalled();
    expect(bridge.getMinimizeAppCallCount()).toBe(0);

    // 優先度 4.5: モーダル登録解除後かつ階層戻る登録中は L0 エントランス復帰を実行し minimizeApp は呼ばない
    act(() => {
      getLatestBookshelfProps().onRegisterModalBack?.(null);
    });
    await act(async () => {
      await bridge.triggerBackButton();
    });
    expect(bookshelfModalBackSpy).toHaveBeenCalledTimes(1);
    expect(bookshelfLayerBackSpy).toHaveBeenCalledTimes(1);
    expect(bridge.getMinimizeAppCallCount()).toBe(0);

    // 優先度 5: 階層戻る登録解除後（L0 エントランス表示中）のみ minimizeApp を実行
    act(() => {
      getLatestBookshelfProps().onRegisterLayerBack?.(null);
    });
    await act(async () => {
      await bridge.triggerBackButton();
    });
    expect(bookshelfModalBackSpy).toHaveBeenCalledTimes(1);
    expect(bookshelfLayerBackSpy).toHaveBeenCalledTimes(1);
    expect(bridge.getMinimizeAppCallCount()).toBe(1);

    unmount();
  });

  it("AppShellがappStateChange(isActive=false)およびvisibilitychange(hidden)でシークレット表示を自動OFFし、アンマウント時にリスナーを解除すること (AC-BS-40)", () => {
    const bridge = new MockAppBridge();
    const { unmount } = render(<App initialPath="/" appBridge={bridge} />);

    // 1. appStateChange(isActive=true) は維持、isActive=false で自動 OFF
    useSecretModeStore.getState().setSecretVisible(true);
    act(() => {
      bridge.emitAppStateChange(true);
    });
    expect(useSecretModeStore.getState().isSecretVisible).toBe(true);

    act(() => {
      bridge.emitAppStateChange(false);
    });
    expect(useSecretModeStore.getState().isSecretVisible).toBe(false);

    // 2. visibilitychange(visible) は維持、hidden で自動 OFF
    const originalVisibilityDescriptor = Object.getOwnPropertyDescriptor(
      document,
      "visibilityState",
    );
    try {
      useSecretModeStore.getState().setSecretVisible(true);
      Object.defineProperty(document, "visibilityState", {
        configurable: true,
        get: () => "visible",
      });
      act(() => {
        document.dispatchEvent(new Event("visibilitychange"));
      });
      expect(useSecretModeStore.getState().isSecretVisible).toBe(true);

      Object.defineProperty(document, "visibilityState", {
        configurable: true,
        get: () => "hidden",
      });
      act(() => {
        document.dispatchEvent(new Event("visibilitychange"));
      });
      expect(useSecretModeStore.getState().isSecretVisible).toBe(false);

      // 3. アンマウント後は両リスナーが解除される
      unmount();
      useSecretModeStore.getState().setSecretVisible(true);
      act(() => {
        bridge.emitAppStateChange(false);
        document.dispatchEvent(new Event("visibilitychange"));
      });
      expect(useSecretModeStore.getState().isSecretVisible).toBe(true);
    } finally {
      if (originalVisibilityDescriptor !== undefined) {
        Object.defineProperty(
          document,
          "visibilityState",
          originalVisibilityDescriptor,
        );
      } else {
        delete (document as unknown as Record<string, unknown>).visibilityState;
      }
    }
  });

  it("BookshelfPage非マウント中（SCR-04/SCR-02/SCR-03滞在）のON→OFF遷移でuseBookshelfUiStateStoreのall-filtered・検索クエリ・下書き・館滞在を即座に安全化し、Bookshelf滞在中の通常館は維持しつつ検索下書きをクリアすること (AC-BS-40)", () => {
    const bridge = new MockAppBridge();

    // 1. SCR-04 設定画面表示中にシークレット ON -> OFF 切替（all-filtered + 検索下書き + コレクション選択が残存）
    useSecretModeStore.getState().setSecretVisible(true);
    useBookshelfUiStateStore.getState().enterAllFiltered(
      {
        ...EMPTY_BOOKSHELF_FILTER_CRITERIA,
        query: "秘密キーワード",
        tags: ["秘匿タグ"],
      },
      true,
    );
    useBookshelfUiStateStore.getState().setSearchDraftFilter(
      {
        ...EMPTY_BOOKSHELF_FILTER_CRITERIA,
        query: "秘匿下書き",
        rootFolderId: "root-secret",
      },
      { markEdited: true },
    );
    useBookshelfUiStateStore.getState().setSelectedCollectionId("col-secret");

    const { unmount: unmountSettings } = render(
      <App initialPath="/settings" appBridge={bridge} />,
    );
    act(() => {
      useSecretModeStore.getState().hideSecretMode();
    });

    expect(useBookshelfUiStateStore.getState().viewMode).toEqual({
      kind: "entrance",
    });
    expect(useBookshelfUiStateStore.getState().appliedFilter).toEqual(
      EMPTY_BOOKSHELF_FILTER_CRITERIA,
    );
    expect(useBookshelfUiStateStore.getState().searchDraftFilter).toEqual(
      EMPTY_BOOKSHELF_FILTER_CRITERIA,
    );
    expect(useBookshelfUiStateStore.getState().hasSearchDraftEdits).toBe(false);
    expect(useBookshelfUiStateStore.getState().selectedCollectionId).toBeNull();
    unmountSettings();

    // 2. SCR-02 通常作品滞在中にバックグラウンド自動 OFF（シークレット館滞在＋下書きが残存）
    useSecretModeStore.getState().setSecretVisible(true);
    useBookshelfUiStateStore.getState().enterWing("root-secret");
    useBookshelfUiStateStore.getState().setSearchDraftFilter(
      {
        ...EMPTY_BOOKSHELF_FILTER_CRITERIA,
        query: "裏検索",
      },
      { markEdited: true },
    );
    const { unmount: unmountDetail } = render(
      <App initialPath="/series/series-normal" appBridge={bridge} />,
    );
    act(() => {
      bridge.emitAppStateChange(false);
    });
    expect(useSecretModeStore.getState().isSecretVisible).toBe(false);
    expect(useBookshelfUiStateStore.getState().viewMode).toEqual({
      kind: "entrance",
    });
    expect(useBookshelfUiStateStore.getState().searchDraftFilter).toEqual(
      EMPTY_BOOKSHELF_FILTER_CRITERIA,
    );
    expect(useBookshelfUiStateStore.getState().hasSearchDraftEdits).toBe(false);
    unmountDetail();

    // 3. BookshelfPage マウント中の通常館滞在で ON -> OFF -> 通常館滞在を維持しつつ検索下書きをクリア
    useSecretModeStore.getState().setSecretVisible(true);
    useBookshelfUiStateStore.getState().enterWing("root-normal");
    useBookshelfUiStateStore.getState().setSearchDraftFilter(
      {
        ...EMPTY_BOOKSHELF_FILTER_CRITERIA,
        query: "下書き残骸",
      },
      { markEdited: true },
    );
    const { unmount: unmountBookshelf } = render(
      <App initialPath="/" appBridge={bridge} />,
    );
    act(() => {
      useSecretModeStore.getState().hideSecretMode();
    });
    expect(useBookshelfUiStateStore.getState().viewMode).toEqual({
      kind: "wing",
      rootFolderId: "root-normal",
    });
    expect(useBookshelfUiStateStore.getState().searchDraftFilter).toEqual(
      EMPTY_BOOKSHELF_FILTER_CRITERIA,
    );
    expect(useBookshelfUiStateStore.getState().hasSearchDraftEdits).toBe(false);

    // 4. BookshelfPage マウント中の all-filtered 滞在で ON -> OFF -> L0 エントランス復帰
    act(() => {
      useSecretModeStore.getState().setSecretVisible(true);
    });
    act(() => {
      useBookshelfUiStateStore.getState().enterAllFiltered(
        {
          ...EMPTY_BOOKSHELF_FILTER_CRITERIA,
          query: "全件検索シークレット",
        },
        true,
      );
    });
    act(() => {
      useSecretModeStore.getState().hideSecretMode();
    });
    expect(useBookshelfUiStateStore.getState().viewMode).toEqual({
      kind: "entrance",
    });
    expect(useBookshelfUiStateStore.getState().appliedFilter).toEqual(
      EMPTY_BOOKSHELF_FILTER_CRITERIA,
    );
    unmountBookshelf();
  });

  it("AppShellがシークレットON時にsetScreenPrivacyEnabled(true)を即座に呼び出し、フォアグラウンド手動OFF時は即座に解除、バックグラウンド自動OFF時は復帰後まで保護を維持すること (AC-BS-40)", () => {
    const bridge = new MockAppBridge();
    const setPrivacySpy = vi.spyOn(bridge, "setScreenPrivacyEnabled");
    const originalVisibilityDescriptor = Object.getOwnPropertyDescriptor(
      document,
      "visibilityState",
    );

    try {
      Object.defineProperty(document, "visibilityState", {
        configurable: true,
        get: () => "visible",
      });

      const { unmount } = render(<App initialPath="/" appBridge={bridge} />);
      setPrivacySpy.mockClear();

      // 1. シークレット ON -> 即座に setScreenPrivacyEnabled(true)
      act(() => {
        useSecretModeStore.getState().setSecretVisible(true);
      });
      expect(setPrivacySpy).toHaveBeenCalledTimes(1);
      expect(setPrivacySpy).toHaveBeenLastCalledWith(true);
      expect(bridge.isScreenPrivacyEnabled).toBe(true);

      // 同一値再設定時は冗長呼び出ししない
      act(() => {
        useSecretModeStore.getState().setSecretVisible(true);
      });
      expect(setPrivacySpy).toHaveBeenCalledTimes(1);

      // 2. フォアグラウンドでの手動 OFF -> 即座に setScreenPrivacyEnabled(false)
      act(() => {
        useSecretModeStore.getState().hideSecretMode();
      });
      expect(setPrivacySpy).toHaveBeenCalledTimes(2);
      expect(setPrivacySpy).toHaveBeenLastCalledWith(false);
      expect(bridge.isScreenPrivacyEnabled).toBe(false);

      // 3. appStateChange(isActive: false) によるバックグラウンド自動 OFF ->
      //    バックグラウンド中は解除せず true 維持、isActive: true 復帰後に false 解除
      setPrivacySpy.mockClear();
      act(() => {
        useSecretModeStore.getState().setSecretVisible(true);
      });
      expect(setPrivacySpy).toHaveBeenCalledTimes(1);
      expect(bridge.isScreenPrivacyEnabled).toBe(true);

      act(() => {
        void bridge.emitAppStateChange(false);
      });
      expect(useSecretModeStore.getState().isSecretVisible).toBe(false);
      expect(setPrivacySpy).toHaveBeenCalledTimes(1);
      expect(bridge.isScreenPrivacyEnabled).toBe(true);

      act(() => {
        void bridge.emitAppStateChange(true);
      });
      expect(setPrivacySpy).toHaveBeenCalledTimes(2);
      expect(setPrivacySpy).toHaveBeenLastCalledWith(false);
      expect(bridge.isScreenPrivacyEnabled).toBe(false);

      // 4. visibilitychange(hidden) によるバックグラウンド自動 OFF ->
      //    hidden 中は解除せず true 維持（hidden 中の isActive: true 先着でも維持）、
      //    visibilitychange(visible) 復帰後に false 解除
      setPrivacySpy.mockClear();
      act(() => {
        useSecretModeStore.getState().setSecretVisible(true);
      });
      expect(setPrivacySpy).toHaveBeenCalledTimes(1);
      expect(bridge.isScreenPrivacyEnabled).toBe(true);

      Object.defineProperty(document, "visibilityState", {
        configurable: true,
        get: () => "hidden",
      });
      act(() => {
        document.dispatchEvent(new Event("visibilitychange"));
      });
      expect(useSecretModeStore.getState().isSecretVisible).toBe(false);
      expect(setPrivacySpy).toHaveBeenCalledTimes(1);
      expect(bridge.isScreenPrivacyEnabled).toBe(true);

      // hidden のまま appStateChange(isActive: true) が先着しても解除しない
      act(() => {
        void bridge.emitAppStateChange(true);
      });
      expect(setPrivacySpy).toHaveBeenCalledTimes(1);
      expect(bridge.isScreenPrivacyEnabled).toBe(true);

      // visible 復帰後に false 解除される
      Object.defineProperty(document, "visibilityState", {
        configurable: true,
        get: () => "visible",
      });
      act(() => {
        document.dispatchEvent(new Event("visibilitychange"));
      });
      expect(setPrivacySpy).toHaveBeenCalledTimes(2);
      expect(setPrivacySpy).toHaveBeenLastCalledWith(false);
      expect(bridge.isScreenPrivacyEnabled).toBe(false);

      unmount();
    } finally {
      if (originalVisibilityDescriptor !== undefined) {
        Object.defineProperty(
          document,
          "visibilityState",
          originalVisibilityDescriptor,
        );
      } else {
        delete (document as unknown as Record<string, unknown>).visibilityState;
      }
    }
  });

  it("setScreenPrivacyEnabledが拒否されても未処理Promise拒否を発生させないこと", async () => {
    const bridge = new MockAppBridge();
    vi.spyOn(bridge, "setScreenPrivacyEnabled").mockRejectedValue(
      new Error("screen privacy failed"),
    );

    const unhandledRejections: unknown[] = [];
    const onUnhandled = (reason: unknown) => {
      unhandledRejections.push(reason);
    };
    process.on("unhandledRejection", onUnhandled);

    try {
      const { unmount } = render(<App initialPath="/" appBridge={bridge} />);
      await act(async () => {
        useSecretModeStore.getState().setSecretVisible(true);
        await flushMicrotasks();
      });
      await act(async () => {
        useSecretModeStore.getState().hideSecretMode();
        await flushMicrotasks();
      });

      expect(bridge.setScreenPrivacyEnabled).toHaveBeenCalledWith(true);
      expect(bridge.setScreenPrivacyEnabled).toHaveBeenCalledWith(false);
      expect(unhandledRejections).toEqual([]);
      unmount();
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
  });

  it("起動時にnavigator.storage.persist()と[storage]診断要約ログを記録し、アンマウント時はログ出力を抑止すること", async () => {
    const originalStorageDescriptor = Object.getOwnPropertyDescriptor(
      navigator,
      "storage",
    );

    try {
      await db.driveSyncRoots.bulkPut([
        {
          folderId: "root-active",
          folderName: "秘匿フォルダ名",
          displayName: "極秘館名",
          iconPreset: "manga",
          themePreset: "amber",
          enabled: 1,
          metadataFetchEnabled: 1,
          isSecret: 0,
          addedAt: 1_000,
          updatedAt: 1_000,
          deletedAt: null,
        },
        {
          folderId: "root-deleted",
          folderName: "削除済みフォルダ",
          displayName: null,
          iconPreset: "manga",
          themePreset: "amber",
          enabled: 0,
          metadataFetchEnabled: 1,
          isSecret: 0,
          addedAt: 1_000,
          updatedAt: 2_000,
          deletedAt: 2_000,
        },
      ]);
      await db.series.bulkPut([
        {
          id: "series-1",
          title: "極秘シリーズA",
          titleReading: "ごくひしりーずa",
          authors: ["著者A"],
          publisher: "出版社",
          label: "レーベル",
          tags: [],
          synopsis: "",
          publicationStatus: "unknown",
          knownTotalVolumes: null,
          externalIds: {},
          metadataStatus: "pending",
          sourceTitleKeys: ["極秘シリーズA"],
          metadataLocked: false,
          representativeVolumeId: null,
          readerPresetJson: null,
          lastReadAt: null,
          addedAt: 1_000,
          updatedAt: 1_000,
          deletedAt: null,
        },
        {
          id: "series-2",
          title: "極秘シリーズB",
          titleReading: "ごくひしりーずb",
          authors: ["著者B"],
          publisher: "出版社",
          label: "レーベル",
          tags: [],
          synopsis: "",
          publicationStatus: "unknown",
          knownTotalVolumes: null,
          externalIds: {},
          metadataStatus: "pending",
          sourceTitleKeys: ["極秘シリーズB"],
          metadataLocked: false,
          representativeVolumeId: null,
          readerPresetJson: null,
          lastReadAt: null,
          addedAt: 1_000,
          updatedAt: 1_000,
          deletedAt: null,
        },
        {
          id: "series-deleted",
          title: "削除済みシリーズ",
          titleReading: "さくじょずみ",
          authors: [],
          publisher: "",
          label: "",
          tags: [],
          synopsis: "",
          publicationStatus: "unknown",
          knownTotalVolumes: null,
          externalIds: {},
          metadataStatus: "pending",
          sourceTitleKeys: ["削除済みシリーズ"],
          metadataLocked: false,
          representativeVolumeId: null,
          readerPresetJson: null,
          lastReadAt: null,
          addedAt: 1_000,
          updatedAt: 2_000,
          deletedAt: 2_000,
        },
      ]);

      const persistSpy = vi.fn(async () => true);
      Object.defineProperty(navigator, "storage", {
        configurable: true,
        value: { persist: persistSpy },
      });

      const { unmount } = render(<App initialPath="/" />);

      await vi.waitFor(() => {
        expect(diagnosticLogger.getEntries()).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              level: "info",
              scope: "app",
              message: "ExLibris shell initialized",
            }),
            expect.objectContaining({
              level: "info",
              scope: "storage",
              message:
                "Storage initialized (db=v5, persisted=true, usage=unavailable, quota=unavailable, roots=1, series=2, volumes=0, covers=0, zipCache=0)",
            }),
          ]),
        );
      });
      expect(persistSpy).toHaveBeenCalledTimes(1);
      const report = diagnosticLogger.formatReport();
      expect(report).not.toContain("秘匿フォルダ名");
      expect(report).not.toContain("極秘館名");
      expect(report).not.toContain("極秘シリーズA");
      expect(report).not.toContain("極秘シリーズB");
      unmount();

      // DB 参照中のアンマウントで [storage] ログが出力されないこと
      diagnosticLogger.clear();
      const rootsDeferred = createDeferred<readonly DriveSyncRootRecord[]>();
      const listActiveSpy = vi
        .spyOn(DexieDriveSyncRootsRepository.prototype, "listActive")
        .mockImplementationOnce(() => rootsDeferred.promise);
      const { unmount: unmountDuringDb } = render(<App initialPath="/" />);
      await vi.waitFor(() => {
        expect(listActiveSpy).toHaveBeenCalledTimes(1);
      });
      unmountDuringDb();
      await act(async () => {
        rootsDeferred.resolve([]);
        await flushMicrotasks();
      });
      expect(
        diagnosticLogger
          .getEntries()
          .filter((entry) => entry.scope === "storage"),
      ).toEqual([]);

      // persist() 待機中のアンマウントでも [storage] ログが出力されないこと
      diagnosticLogger.clear();
      const persistDeferred = createDeferred<boolean>();
      Object.defineProperty(navigator, "storage", {
        configurable: true,
        value: { persist: vi.fn(() => persistDeferred.promise) },
      });
      const { unmount: unmountDuringPersist } = render(<App initialPath="/" />);
      unmountDuringPersist();
      await act(async () => {
        persistDeferred.resolve(true);
        await flushMicrotasks();
      });
      expect(
        diagnosticLogger
          .getEntries()
          .filter((entry) => entry.scope === "storage"),
      ).toEqual([]);
    } finally {
      if (originalStorageDescriptor !== undefined) {
        Object.defineProperty(navigator, "storage", originalStorageDescriptor);
      } else {
        Reflect.deleteProperty(navigator, "storage");
      }
    }
  });

  it("AppShellのuseLayoutEffectで子画面のuseEffectより先にopenDatabaseSafely()を開始すること (AC-BS-42)", () => {
    const events: string[] = [];
    const originalOpen = dbLifecycleModule.openDatabaseSafely;
    vi.spyOn(dbLifecycleModule, "openDatabaseSafely").mockImplementation(
      (options) => {
        events.push("open-database-safely");
        return originalOpen(options);
      },
    );
    bookshelfSpy.mockImplementation(() => {
      useEffect(() => {
        events.push("bookshelf-effect");
      }, []);
      return null as unknown as ReactElement;
    });

    const { unmount } = render(<App initialPath="/" />);
    expect(events.indexOf("open-database-safely")).toBeGreaterThanOrEqual(0);
    expect(events.indexOf("bookshelf-effect")).toBeGreaterThan(
      events.indexOf("open-database-safely"),
    );
    unmount();
  });

  it("起動時初回評価で連携済み空DBのときempty-while-linkedを検知し、シークレット館のみ存在・未連携・getSession例外・アンマウント時は誤検知せず、signOutで即時解除すること (AC-BS-38, AC-BS-42)", async () => {
    const linkedSession: GoogleAuthSession = {
      email: "reader@example.com",
      accessToken: "ya29.linked",
      expiresAt: Date.now() + 3_600_000,
      hasAppDataScope: true,
    };

    // 1. 連携済み＋DB 空（roots=0, series=0） -> empty-while-linked + [storage] warn 1 回
    const linkedAuth = createMockGoogleAuthBridge({
      getSession: vi.fn(async () => linkedSession),
    });
    const { unmount: unmountEmpty } = render(
      <App initialPath="/" googleAuthBridge={linkedAuth} />,
    );

    await vi.waitFor(() => {
      expect(useStorageHealthStore.getState().phase).toBe("ready");
    });
    expect(useStorageHealthStore.getState().healthKind).toBe(
      "empty-while-linked",
    );
    const emptyWarns = diagnosticLogger
      .getEntries()
      .filter((entry) => entry.scope === "storage" && entry.level === "warn");
    expect(emptyWarns).toHaveLength(1);

    // 2. 非 null セッション通知では解除されず、signOut (null) 通知で即座に healthy へ解除
    act(() => {
      linkedAuth.emitSession(linkedSession);
    });
    expect(useStorageHealthStore.getState().healthKind).toBe(
      "empty-while-linked",
    );
    act(() => {
      linkedAuth.emitSession(null);
    });
    expect(useStorageHealthStore.getState().healthKind).toBe("healthy");
    unmountEmpty();

    // 3. シークレット館のみ登録・表示 OFF 状態では DB 生件数 roots=1 により誤検知しない (AC-BS-38)
    resetStorageHealthState();
    diagnosticLogger.clear();
    await db.driveSyncRoots.put({
      folderId: "root-secret-only",
      folderName: "秘密の館フォルダ",
      displayName: "秘匿書庫",
      iconPreset: "archive",
      themePreset: "violet",
      enabled: 1,
      metadataFetchEnabled: 0,
      isSecret: 1,
      addedAt: 1_000,
      updatedAt: 1_000,
      deletedAt: null,
    });
    const secretLinkedAuth = createMockGoogleAuthBridge({
      getSession: vi.fn(async () => linkedSession),
    });
    const { unmount: unmountSecret } = render(
      <App initialPath="/" googleAuthBridge={secretLinkedAuth} />,
    );
    await vi.waitFor(() => {
      expect(useStorageHealthStore.getState().phase).toBe("ready");
    });
    expect(useStorageHealthStore.getState().healthKind).toBe("healthy");
    expect(useStorageHealthStore.getState().counts.activeRootCount).toBe(1);
    expect(
      diagnosticLogger
        .getEntries()
        .filter((entry) => entry.scope === "storage" && entry.level === "warn"),
    ).toHaveLength(0);
    expect(diagnosticLogger.formatReport()).not.toContain("秘密の館フォルダ");
    expect(diagnosticLogger.formatReport()).not.toContain("秘匿書庫");
    unmountSecret();

    // 4. getSession() が例外を投げた場合は null フォールバックで healthy のまま完了
    await resetTestDb();
    resetStorageHealthState();
    diagnosticLogger.clear();
    const failingAuth = createMockGoogleAuthBridge({
      getSession: vi.fn(async () => {
        throw new Error("auth restore boom");
      }),
    });
    const { unmount: unmountFailingAuth } = render(
      <App initialPath="/" googleAuthBridge={failingAuth} />,
    );
    await vi.waitFor(() => {
      expect(useStorageHealthStore.getState().phase).toBe("ready");
    });
    expect(useStorageHealthStore.getState().healthKind).toBe("healthy");
    unmountFailingAuth();

    // 5. getSession() 解決前にアンマウントされた場合は初回評価を実行しない
    resetStorageHealthState();
    const sessionDeferred = createDeferred<GoogleAuthSession | null>();
    const reportSpy = vi.spyOn(
      storagePersistenceModule,
      "reportStoragePersistenceAndSummary",
    );
    const pendingAuth = createMockGoogleAuthBridge({
      getSession: vi.fn(() => sessionDeferred.promise),
    });
    const { unmount: unmountPending } = render(
      <App initialPath="/" googleAuthBridge={pendingAuth} />,
    );
    unmountPending();
    await act(async () => {
      sessionDeferred.resolve(linkedSession);
      await flushMicrotasks();
    });
    expect(reportSpy).not.toHaveBeenCalled();
    expect(useStorageHealthStore.getState().phase).toBe("initializing");
  });

  it("completedSyncCount増分時にrefreshStorageDiagnosticsを実行してempty-while-linkedからhealthyへ復帰・件数更新し、非増分やアンマウント後は実行しないこと (AC-ST-17)", async () => {
    const linkedSession: GoogleAuthSession = {
      email: "reader@example.com",
      accessToken: "ya29.linked",
      expiresAt: Date.now() + 3_600_000,
      hasAppDataScope: true,
    };
    const linkedAuth = createMockGoogleAuthBridge({
      getSession: vi.fn(async () => linkedSession),
    });
    const refreshSpy = vi.spyOn(
      storagePersistenceModule,
      "refreshStorageDiagnostics",
    );

    const { unmount } = render(
      <App initialPath="/" googleAuthBridge={linkedAuth} />,
    );
    await vi.waitFor(() => {
      expect(useStorageHealthStore.getState().healthKind).toBe(
        "empty-while-linked",
      );
    });
    refreshSpy.mockClear();

    // completedSyncCount が増えていないストア更新（syncing 等）では再計測しない
    act(() => {
      useDriveSyncStateStore.setState({ phase: "syncing" });
    });
    expect(refreshSpy).not.toHaveBeenCalled();

    // 同期完了により DB にルートと作品が入り completedSyncCount が増分 -> healthy 復帰・件数最新化
    await db.driveSyncRoots.put({
      folderId: "root-synced",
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
    });
    await db.series.put({
      id: "series-synced",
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
      representativeVolumeId: null,
      readerPresetJson: null,
      lastReadAt: null,
      addedAt: 1_000,
      updatedAt: 1_000,
      deletedAt: null,
    });

    act(() => {
      useDriveSyncStateStore.setState((prev) => ({
        ...prev,
        phase: "completed",
        completedSyncCount: prev.completedSyncCount + 1,
      }));
    });

    await vi.waitFor(() => {
      expect(useStorageHealthStore.getState().healthKind).toBe("healthy");
      expect(useStorageHealthStore.getState().counts.activeRootCount).toBe(1);
      expect(useStorageHealthStore.getState().counts.activeSeriesCount).toBe(1);
    });
    expect(refreshSpy).toHaveBeenCalledTimes(1);

    // アンマウント後の completedSyncCount 更新では再計測されない
    refreshSpy.mockClear();
    unmount();
    act(() => {
      useDriveSyncStateStore.setState((prev) => ({
        ...prev,
        completedSyncCount: prev.completedSyncCount + 1,
      }));
    });
    expect(refreshSpy).not.toHaveBeenCalled();

    // /settings 滞在中の completedSyncCount 増分は SettingsPage 側へ委譲し AppShell 側では重複実行しない
    resetStorageHealthState();
    const { unmount: unmountSettings } = render(
      <App initialPath="/settings" googleAuthBridge={linkedAuth} />,
    );
    await vi.waitFor(() => {
      expect(useStorageHealthStore.getState().phase).toBe("ready");
    });
    refreshSpy.mockClear();

    act(() => {
      useDriveSyncStateStore.setState((prev) => ({
        ...prev,
        phase: "completed",
        completedSyncCount: prev.completedSyncCount + 1,
      }));
    });
    expect(refreshSpy).not.toHaveBeenCalled();
    unmountSettings();
  });

  it("起動時初回評価のgetSession待機中またはreportStoragePersistenceAndSummary進行中にログアウトが発生しても未連携状態へempty-while-linkedが残留しないこと (AC-BS-42)", async () => {
    const linkedSession: GoogleAuthSession = {
      email: "reader@example.com",
      accessToken: "ya29.linked",
      expiresAt: Date.now() + 3_600_000,
      hasAppDataScope: true,
    };

    // 1. getSession() 待機中にログアウト通知 -> isGoogleLinked=false で評価され healthy のまま（warn なし）
    const sessionDeferred = createDeferred<GoogleAuthSession | null>();
    const authDuringGetSession = createMockGoogleAuthBridge({
      getSession: vi.fn(() => sessionDeferred.promise),
    });
    const { unmount: unmountGetSessionRace } = render(
      <App initialPath="/" googleAuthBridge={authDuringGetSession} />,
    );

    act(() => {
      authDuringGetSession.emitSession(null);
    });
    await act(async () => {
      sessionDeferred.resolve(linkedSession);
      await flushMicrotasks();
    });

    await vi.waitFor(() => {
      expect(useStorageHealthStore.getState().phase).toBe("ready");
    });
    expect(useStorageHealthStore.getState().healthKind).toBe("healthy");
    expect(
      diagnosticLogger
        .getEntries()
        .filter((entry) => entry.scope === "storage" && entry.level === "warn"),
    ).toHaveLength(0);
    unmountGetSessionRace();

    // 2. reportStoragePersistenceAndSummary() 進行中にログアウト通知 -> 完了直後に handleSessionSignedOut で healthy 復帰
    resetStorageHealthState();
    diagnosticLogger.clear();
    const persistDeferred = createDeferred<boolean>();
    let markPersistStarted!: () => void;
    const persistStarted = new Promise<void>((resolve) => {
      markPersistStarted = resolve;
    });
    const originalStorageDescriptor = Object.getOwnPropertyDescriptor(
      navigator,
      "storage",
    );
    Object.defineProperty(navigator, "storage", {
      configurable: true,
      value: {
        persist: vi.fn(() => {
          markPersistStarted();
          return persistDeferred.promise;
        }),
        estimate: vi.fn(async () => ({ usage: 0, quota: 1_000_000 })),
      },
    });

    try {
      const authDuringSummary = createMockGoogleAuthBridge({
        getSession: vi.fn(async () => linkedSession),
      });
      const { unmount: unmountSummaryRace } = render(
        <App initialPath="/" googleAuthBridge={authDuringSummary} />,
      );

      await persistStarted;
      act(() => {
        authDuringSummary.emitSession(null);
      });
      await act(async () => {
        persistDeferred.resolve(true);
        await flushMicrotasks();
      });

      await vi.waitFor(() => {
        expect(useStorageHealthStore.getState().phase).toBe("ready");
        expect(useStorageHealthStore.getState().healthKind).toBe("healthy");
      });
      unmountSummaryRace();
    } finally {
      if (originalStorageDescriptor) {
        Object.defineProperty(navigator, "storage", originalStorageDescriptor);
      } else {
        Reflect.deleteProperty(navigator, "storage");
      }
    }
  });

  it("AppShellのuseLayoutEffectでcloudBackupSchedulerのpause/resume('reader')とreader-volume離脱時のみreader-exitが発火すること (TR-02a, TR-02b, TR-04, TR-06, TR-07, TR-08, TR-10)", () => {
    const events: string[] = [];
    const cloudBackupScheduler: CloudBackupScheduler = {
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
      pause: vi.fn((reason) => {
        events.push(`backup-pause:${reason}`);
      }),
      resume: vi.fn((reason) => {
        events.push(`backup-resume:${reason}`);
      }),
      requestAutoBackup: vi.fn((trigger) => {
        events.push(`backup-auto:${trigger}`);
      }),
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

    let triggerNavigate: ((to: string) => void) | null = null;
    let triggerReplace: ((to: string) => void) | null = null;
    const CaptureRouter = () => {
      const router = useRouter();
      triggerNavigate = router.navigate;
      triggerReplace = router.replace;
      return null as unknown as ReactElement;
    };
    bookshelfSpy.mockImplementation(CaptureRouter);
    seriesDetailSpy.mockImplementation(CaptureRouter);
    readerSpy.mockImplementation(() => {
      const router = useRouter();
      triggerNavigate = router.navigate;
      triggerReplace = router.replace;
      useEffect(() => {
        events.push("reader-effect");
      }, []);
      return null;
    });

    // 1. 初期マウント / では reader-exit を誤発火しない
    const { unmount } = render(
      <App initialPath="/" cloudBackupScheduler={cloudBackupScheduler} />,
    );
    expect(events).toContain("backup-resume:reader");
    expect(events).not.toContain("backup-pause:reader");
    expect(events).not.toContain("backup-auto:reader-exit");

    // 2. / -> /read/volume/v-1（useEffect より先に pause("reader")）
    events.length = 0;
    act(() => {
      triggerNavigate?.("/read/volume/v-1");
    });
    expect(events.indexOf("backup-pause:reader")).toBeGreaterThanOrEqual(0);
    expect(events.indexOf("reader-effect")).toBeGreaterThan(
      events.indexOf("backup-pause:reader"),
    );
    expect(events).not.toContain("backup-auto:reader-exit");

    // 3. TR-06: /read/volume/v-1 -> /read/volume/v-2 は route.name 不変で一時停止継続・reader-exit 非発火
    events.length = 0;
    act(() => {
      triggerReplace?.("/read/volume/v-2");
    });
    expect(events).toContain("reader-effect");
    expect(events).not.toContain("backup-resume:reader");
    expect(events).not.toContain("backup-auto:reader-exit");

    // 4. TR-07: /read/volume/v-2 -> /series/s-1 で resume("reader") + requestAutoBackup("reader-exit")
    events.length = 0;
    act(() => {
      triggerNavigate?.("/series/s-1");
    });
    expect(events).toEqual(["backup-resume:reader", "backup-auto:reader-exit"]);

    // 5. /series/s-1 -> /read/local -> / では resume("reader") のみで reader-exit 非発火
    events.length = 0;
    act(() => {
      triggerNavigate?.("/read/local");
    });
    expect(events).toContain("backup-pause:reader");
    events.length = 0;
    act(() => {
      triggerNavigate?.("/");
    });
    expect(events).toEqual(["backup-resume:reader"]);

    unmount();
  });

  it("AppShellのuseLayoutEffectで直接URL・遷移・popstate時にReaderPage useEffectより前にcoverBackupScheduler.pause('reader')を同期発火し、TR-06継続・非リーダー離脱時にresume('reader')すること (AC-BK-24, TR-02a, TR-02b, TR-04, TR-06, TR-07, TR-08)", () => {
    const events: string[] = [];
    const coverBackupScheduler: CoverBackupScheduler = {
      getSnapshot: vi.fn(() => ({ ...INITIAL_COVER_BACKUP_SNAPSHOT })),
      subscribeProgress: vi.fn(() => () => undefined),
      pause: vi.fn((reason) => {
        events.push(`cover-backup-pause:${reason}`);
      }),
      resume: vi.fn((reason) => {
        events.push(`cover-backup-resume:${reason}`);
      }),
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

    let triggerNavigate: ((to: string) => void) | null = null;
    let triggerReplace: ((to: string) => void) | null = null;
    const CaptureRouter = () => {
      const router = useRouter();
      triggerNavigate = router.navigate;
      triggerReplace = router.replace;
      return null as unknown as ReactElement;
    };
    bookshelfSpy.mockImplementation(CaptureRouter);
    seriesDetailSpy.mockImplementation(CaptureRouter);
    readerSpy.mockImplementation(() => {
      const router = useRouter();
      triggerNavigate = router.navigate;
      triggerReplace = router.replace;
      useEffect(() => {
        events.push("reader-effect");
      }, []);
      return null;
    });

    // 1. 直接 URL (/read/volume/v-1) で ReaderPage useEffect より前に pause("reader")
    const { unmount: unmountDirectVolume } = render(
      <App
        initialPath="/read/volume/v-1"
        coverBackupScheduler={coverBackupScheduler}
      />,
    );
    expect(events.indexOf("cover-backup-pause:reader")).toBeGreaterThanOrEqual(
      0,
    );
    expect(events.indexOf("reader-effect")).toBeGreaterThan(
      events.indexOf("cover-backup-pause:reader"),
    );
    unmountDirectVolume();

    // 2. 直接 URL (/read/local) でも同様に pause("reader")
    events.length = 0;
    const { unmount: unmountDirectLocal } = render(
      <App
        initialPath="/read/local"
        coverBackupScheduler={coverBackupScheduler}
      />,
    );
    expect(events.indexOf("cover-backup-pause:reader")).toBeGreaterThanOrEqual(
      0,
    );
    expect(events.indexOf("reader-effect")).toBeGreaterThan(
      events.indexOf("cover-backup-pause:reader"),
    );
    unmountDirectLocal();

    // 3. / -> /read/volume/v-1 -> TR-06 replace /read/volume/v-2 -> TR-07 /series/s-1 -> popstate /read/local -> popstate /
    events.length = 0;
    const { unmount } = render(
      <App initialPath="/" coverBackupScheduler={coverBackupScheduler} />,
    );
    expect(events).toContain("cover-backup-resume:reader");
    expect(events).not.toContain("cover-backup-pause:reader");

    events.length = 0;
    act(() => {
      triggerNavigate?.("/read/volume/v-1");
    });
    expect(events.indexOf("cover-backup-pause:reader")).toBeGreaterThanOrEqual(
      0,
    );
    expect(events.indexOf("reader-effect")).toBeGreaterThan(
      events.indexOf("cover-backup-pause:reader"),
    );

    // TR-06: 同一 route.name 置換時は一時停止を維持
    events.length = 0;
    act(() => {
      triggerReplace?.("/read/volume/v-2");
    });
    expect(events).toContain("reader-effect");
    expect(events).not.toContain("cover-backup-resume:reader");

    // TR-07: /series/s-1 復帰で resume("reader")
    events.length = 0;
    act(() => {
      triggerNavigate?.("/series/s-1");
    });
    expect(events).toEqual(["cover-backup-resume:reader"]);

    // popstate で /read/local へ移動時は ReaderPage useEffect より前に pause("reader")
    events.length = 0;
    act(() => {
      window.history.pushState(null, "", "/read/local");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    expect(events.indexOf("cover-backup-pause:reader")).toBeGreaterThanOrEqual(
      0,
    );
    expect(events.indexOf("reader-effect")).toBeGreaterThan(
      events.indexOf("cover-backup-pause:reader"),
    );

    // popstate で / へ戻ると resume("reader")
    events.length = 0;
    act(() => {
      window.history.pushState(null, "", "/");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    expect(events).toEqual(["cover-backup-resume:reader"]);

    unmount();
  });
});
