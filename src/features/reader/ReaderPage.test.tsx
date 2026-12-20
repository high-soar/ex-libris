import { composeStories } from "@storybook/react";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import {
  type ReactElement,
  StrictMode,
  useEffect,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";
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
import type { CoordinatorSessionHandle } from "../../app/coordinatorClient";
import {
  ServiceContext,
  type ServiceContextValue,
} from "../../app/serviceContext";
import { MockAppBridge } from "../../bridges/app/mockAppBridge";
import type { GoogleAuthSession } from "../../bridges/oauth/types";
import { MockVolumeKeyBridge } from "../../bridges/volume-key/mockVolumeKeyBridge";
import type { VolumeKeyBridge } from "../../bridges/volume-key/types";
import { diagnosticLogger } from "../../diagnostics/diagnosticLogger";
import { ENGINE_BUDGETS } from "../../engine/constants";
import type {
  CoordinatorWorkerApi,
  DecodedPageFrame,
  OpenArchiveResult,
  ZipErrorCode,
  ZipPageEntry,
} from "../../engine/types";
import { ZipArchiveError } from "../../engine/zip/errors";
import { NoopCloudBackupScheduler } from "../../providers/sync/CloudBackupSchedulerCore";
import { buildReaderVolumePath } from "../../shared/router/routeMatcher";
import { RouterProvider } from "../../shared/router/RouterProvider";
import {
  RouterContext,
  type RouterContextValue,
  useRouter,
} from "../../shared/router/routerContext";
import { resetTestDb } from "../../storage/db";
import type { BookmarksRepository } from "../../storage/repositories/bookmarksRepository";
import type { ReaderSettingsRepository } from "../../storage/repositories/readerSettingsRepository";
import type { ReadingProgressRepository } from "../../storage/repositories/readingProgressRepository";
import type { ZipIndexCacheRepository } from "../../storage/repositories/zipIndexCacheRepository";
import type {
  BookmarkRecord,
  DriveSyncRootRecord,
  ReadingProgressRecord,
  SeriesRecord,
  VolumeRecord,
} from "../../storage/types";
import * as ReaderCanvasModule from "../../webgl/ReaderCanvas";
import {
  DEFAULT_CAMERA_TRANSFORM,
  computeFilmstripStridePx,
  formatZoomLabel,
} from "../../webgl/cameraTransform";
import { L1PageCache } from "../../webgl/l1PageCache";
import { DEFAULT_SHADER_CORRECTION_PARAMS } from "../../webgl/shaderParams";
import type { ReaderSettings, ShaderCorrectionParams } from "../../webgl/types";
import {
  DEFAULT_READER_SETTINGS,
  serializeReaderSettingsV2,
} from "../../shared/reader/readerSettings";
import {
  DEFAULT_CUSTOM_TAP_GRID,
  DEFAULT_READER_INPUT_SETTINGS,
} from "../../shared/reader/tapZone";
import type {
  ReaderDefaultSettingsBundle,
  ReaderInputSettings,
  TapZoneGrid,
} from "../../shared/reader/types";
import {
  resetSecretModeState,
  useSecretModeStore,
} from "../../shared/bookshelf/secretModeStore";
import {
  resetBookshelfUiState,
  useBookshelfUiStateStore,
} from "../bookshelf/bookshelfUiStateStore";
import * as ReaderBookmarkSheetModule from "./ReaderBookmarkSheet";
import * as ReaderErrorViewModule from "./ReaderErrorView";
import * as ReaderHudOverlayModule from "./ReaderHudOverlay";
import * as ReaderNextVolumeBarModule from "./ReaderNextVolumeBar";
import { ReaderPage, type ReaderPageProps } from "./ReaderPage";
import * as stories from "./ReaderPage.stories";
import * as ReaderShaderSheetModule from "./ReaderShaderSheet";
import * as ReaderZoomResetPillModule from "./ReaderZoomResetPill";
import { useLocalReaderSessionStore } from "./localReaderSessionStore";
import {
  resetReaderNavigationIntent,
  useReaderNavigationIntentStore,
} from "./readerNavigationIntentStore";

const {
  FullscreenCanvas,
  HudOpen,
  ArchiveError,
  PageError,
  SpreadRtlHudOpen,
  SpreadLtrOffsetOnHudOpen,
  LandscapeAutoSingle,
  PortraitAutoSingle,
  PartialSpreadError,
  ShaderSheetOpen,
  DriveVolumeHudOpen,
  SplitHalfHudOpen,
  TempSpreadHudOpen,
  SeriesPresetSheetOpen,
  Zoomed2xWithPill,
  Zoomed2xWithHudOpen,
  FilmstripSlidePreview,
  RightHandedSheetOpen,
  NextVolumeBarVisible,
  BookmarkSheetOpen,
  HudWithUndoAndVolumes,
} = composeStories(stories);

function createFakeBitmap(width = 800, height = 1200): ImageBitmap {
  return {
    width,
    height,
    close: vi.fn(),
  } as unknown as ImageBitmap;
}

function createReadyFrame(
  pageIndex: number,
  epoch: number,
  bitmap = createFakeBitmap(),
): Extract<DecodedPageFrame, { status: "ready" }> {
  return {
    status: "ready",
    pageIndex,
    epoch,
    width: bitmap.width,
    height: bitmap.height,
    bitmap,
  };
}

function createErrorFrame(
  pageIndex: number,
  epoch: number,
  errorCode: ZipErrorCode = "DECODE_FAILED",
  message = `page ${pageIndex} decode failed`,
): Extract<DecodedPageFrame, { status: "error" }> {
  return {
    status: "error",
    pageIndex,
    epoch,
    errorCode,
    message,
  };
}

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
  if (vi.isFakeTimers()) {
    return vi.advanceTimersByTimeAsync(0).then(() => undefined);
  }
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

function enableGestureFakeTimers(): void {
  vi.useFakeTimers({
    toFake: [
      "setTimeout",
      "clearTimeout",
      "requestAnimationFrame",
      "cancelAnimationFrame",
      "performance",
    ],
  });
}

async function advanceGestureTimers(ms: number): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

async function advanceTapDelay(): Promise<void> {
  await advanceGestureTimers(310);
}

async function advanceSlideAnimation(): Promise<void> {
  await advanceGestureTimers(210);
}

async function advanceTapAndSlide(): Promise<void> {
  await advanceGestureTimers(530);
}

function createSampleZipEntries(count = 2): ZipPageEntry[] {
  return Array.from({ length: count }, (_, pageIndex) => ({
    pageIndex,
    entryName: `${String(pageIndex + 1).padStart(3, "0")}.jpg`,
    entryNameByteLength: 7,
    compressionMethod: 0,
    compressedSize: 128,
    uncompressedSize: 128,
    localHeaderOffset: pageIndex * 200,
    physicalEnd: pageIndex * 200 + 180,
    crc32: 0x12340000 + pageIndex,
  }));
}

function createMockZipIndexCacheRepo(
  overrides: Partial<ZipIndexCacheRepository> = {},
): ZipIndexCacheRepository {
  return {
    get: vi.fn(async () => null),
    put: vi.fn(async () => {}),
    delete: vi.fn(async () => {}),
    clearAll: vi.fn(async () => 0),
    ...overrides,
  };
}

function createMockReadingProgressRepo(
  overrides: Partial<ReadingProgressRepository> = {},
): ReadingProgressRepository {
  return {
    get: vi.fn(async () => null),
    put: vi.fn(async () => {}),
    listByVolumeIds: vi.fn(async () => new Map()),
    listRecentLocal: vi.fn(async () => []),
    delete: vi.fn(async () => {}),
    clearLocal: vi.fn(async () => {}),
    ...overrides,
  };
}

function createMockBookmarksRepo(
  overrides: Partial<BookmarksRepository> = {},
): BookmarksRepository {
  return {
    listByVolumeId: vi.fn(async () => []),
    listActive: vi.fn(async () => []),
    upsertBookmark: vi.fn(
      async (input: {
        readonly volumeId: string;
        readonly pageIndex: number;
        readonly note: string;
      }): Promise<BookmarkRecord> => ({
        id: `bm-${input.volumeId}-${input.pageIndex}`,
        volumeId: input.volumeId,
        pageIndex: input.pageIndex,
        note: input.note,
        createdAt: 1000,
        updatedAt: 1000,
        deletedAt: null,
      }),
    ),
    softDeleteBookmark: vi.fn(async () => true),
    ...overrides,
  };
}

function createSettingsBundle(
  settings: ReaderSettings = DEFAULT_READER_SETTINGS,
  input: ReaderInputSettings = DEFAULT_READER_INPUT_SETTINGS,
): ReaderDefaultSettingsBundle {
  return {
    settings: {
      ...settings,
      shader: { ...settings.shader },
    },
    input: {
      ...input,
      customTapGrid: [
        ...input.customTapGrid,
      ] as ReaderInputSettings["customTapGrid"],
    },
  };
}

function createMockReaderSettingsRepo(
  overrides: Partial<ReaderSettingsRepository> = {},
): ReaderSettingsRepository {
  return {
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
    ...overrides,
  };
}

function dispatchPointer(
  target: HTMLElement,
  type: "pointerdown" | "pointermove" | "pointerup" | "pointercancel",
  coords: { clientX?: number; clientY?: number; pointerId?: number } = {},
): void {
  const event = new MouseEvent(type, {
    bubbles: true,
    cancelable: true,
    clientX: coords.clientX ?? 0,
    clientY: coords.clientY ?? 0,
  });
  if (coords.pointerId !== undefined) {
    Object.defineProperty(event, "pointerId", {
      configurable: true,
      value: coords.pointerId,
    });
  }
  fireEvent(target, event);
}

function createMockCoordinatorSession(
  overrides: Partial<CoordinatorWorkerApi> = {},
) {
  const openArchive = vi.fn<CoordinatorWorkerApi["openArchive"]>(
    overrides.openArchive ??
      (async (): Promise<OpenArchiveResult> => ({
        pageCount: 6,
        entries: [],
        fromIndexCache: false,
      })),
  );
  const requestVisiblePages = vi.fn<
    CoordinatorWorkerApi["requestVisiblePages"]
  >(
    overrides.requestVisiblePages ??
      (async (
        pageIndices: readonly number[],
        _prefetch: readonly number[],
        epoch: number,
      ) => pageIndices.map((pageIndex) => createReadyFrame(pageIndex, epoch))),
  );
  const updateAccessToken = vi.fn<CoordinatorWorkerApi["updateAccessToken"]>(
    overrides.updateAccessToken,
  );
  const setHostCallbacks = vi.fn<CoordinatorWorkerApi["setHostCallbacks"]>(
    overrides.setHostCallbacks,
  );
  const cancelEpochBelow = vi.fn<CoordinatorWorkerApi["cancelEpochBelow"]>(
    overrides.cancelEpochBelow,
  );
  const closeArchive = vi.fn<CoordinatorWorkerApi["closeArchive"]>(
    overrides.closeArchive ?? (async () => {}),
  );

  const api = {
    openArchive,
    requestVisiblePages,
    updateAccessToken,
    setHostCallbacks,
    cancelEpochBelow,
    closeArchive,
  };
  const dispose = vi.fn();
  const handle: CoordinatorSessionHandle = { api, dispose };
  return { api, dispose, handle };
}

function mockSurfaceRect(
  surface: HTMLElement,
  rect: { left: number; width: number; top?: number; height?: number },
): void {
  const top = rect.top ?? 0;
  const height = rect.height ?? 800;
  vi.spyOn(surface, "getBoundingClientRect").mockReturnValue({
    left: rect.left,
    top,
    right: rect.left + rect.width,
    bottom: top + height,
    width: rect.width,
    height,
    x: rect.left,
    y: top,
    toJSON: () => ({}),
  });
}

function setWindowSize(width: number, height: number): void {
  Object.defineProperty(window, "innerWidth", {
    configurable: true,
    value: width,
  });
  Object.defineProperty(window, "innerHeight", {
    configurable: true,
    value: height,
  });
}

describe("ReaderPage", () => {
  const originalUrl = `${window.location.pathname}${window.location.search}${window.location.hash}`;
  const originalInnerWidth = Object.getOwnPropertyDescriptor(
    window,
    "innerWidth",
  );
  const originalInnerHeight = Object.getOwnPropertyDescriptor(
    window,
    "innerHeight",
  );

  let canvasSpy: MockInstance<typeof ReaderCanvasModule.ReaderCanvas>;
  let hudSpy: MockInstance<typeof ReaderHudOverlayModule.ReaderHudOverlay>;
  let shaderSheetSpy: MockInstance<
    typeof ReaderShaderSheetModule.ReaderShaderSheet
  >;
  let errorViewSpy: MockInstance<typeof ReaderErrorViewModule.ReaderErrorView>;
  let zoomResetPillSpy: MockInstance<
    typeof ReaderZoomResetPillModule.ReaderZoomResetPill
  >;
  let nextVolumeBarSpy: MockInstance<
    typeof ReaderNextVolumeBarModule.ReaderNextVolumeBar
  >;
  let bookmarkSheetSpy: MockInstance<
    typeof ReaderBookmarkSheetModule.ReaderBookmarkSheet
  >;

  beforeEach(async () => {
    await resetTestDb();
    diagnosticLogger.clear();
    resetSecretModeState();
    resetBookshelfUiState();
    resetReaderNavigationIntent();
    useLocalReaderSessionStore.setState({ session: null });
    window.history.replaceState(null, "", "/read/local");
    setWindowSize(1024, 768);

    canvasSpy = vi
      .spyOn(ReaderCanvasModule, "ReaderCanvas")
      .mockImplementation(() => null as unknown as ReactElement);
    hudSpy = vi
      .spyOn(ReaderHudOverlayModule, "ReaderHudOverlay")
      .mockImplementation(() => null);
    shaderSheetSpy = vi
      .spyOn(ReaderShaderSheetModule, "ReaderShaderSheet")
      .mockImplementation(() => null);
    errorViewSpy = vi
      .spyOn(ReaderErrorViewModule, "ReaderErrorView")
      .mockImplementation(() => null);
    zoomResetPillSpy = vi
      .spyOn(ReaderZoomResetPillModule, "ReaderZoomResetPill")
      .mockImplementation(() => null);
    nextVolumeBarSpy = vi
      .spyOn(ReaderNextVolumeBarModule, "ReaderNextVolumeBar")
      .mockImplementation(() => null);
    bookmarkSheetSpy = vi
      .spyOn(ReaderBookmarkSheetModule, "ReaderBookmarkSheet")
      .mockImplementation(() => null);
  });

  afterEach(async () => {
    vi.useRealTimers();
    cleanup();
    resetReaderNavigationIntent();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    if (originalInnerWidth) {
      Object.defineProperty(window, "innerWidth", originalInnerWidth);
    }
    if (originalInnerHeight) {
      Object.defineProperty(window, "innerHeight", originalInnerHeight);
    }
    useLocalReaderSessionStore.setState({ session: null });
    window.history.replaceState(null, "", originalUrl || "/");
    await resetTestDb();
  });

  const getLatestCanvasProps = (): ReaderCanvasModule.ReaderCanvasProps => {
    const lastCall = canvasSpy.mock.calls.at(-1);
    expect(lastCall).toBeDefined();
    return lastCall![0] as ReaderCanvasModule.ReaderCanvasProps;
  };

  const getLatestHudProps =
    (): ReaderHudOverlayModule.ReaderHudOverlayProps => {
      const lastCall = hudSpy.mock.calls.at(-1);
      expect(lastCall).toBeDefined();
      return lastCall![0] as ReaderHudOverlayModule.ReaderHudOverlayProps;
    };

  const getLatestShaderSheetProps =
    (): ReaderShaderSheetModule.ReaderShaderSheetProps => {
      const lastCall = shaderSheetSpy.mock.calls.at(-1);
      expect(lastCall).toBeDefined();
      return lastCall![0] as ReaderShaderSheetModule.ReaderShaderSheetProps;
    };

  const getLatestErrorViewProps =
    (): ReaderErrorViewModule.ReaderErrorViewProps => {
      const lastCall = errorViewSpy.mock.calls.at(-1);
      expect(lastCall).toBeDefined();
      return lastCall![0] as ReaderErrorViewModule.ReaderErrorViewProps;
    };

  const getLatestZoomPillProps =
    (): ReaderZoomResetPillModule.ReaderZoomResetPillProps => {
      const lastCall = zoomResetPillSpy.mock.calls.at(-1);
      expect(lastCall).toBeDefined();
      return lastCall![0] as ReaderZoomResetPillModule.ReaderZoomResetPillProps;
    };

  const getLatestNextVolumeBarProps =
    (): ReaderNextVolumeBarModule.ReaderNextVolumeBarProps => {
      const lastCall = nextVolumeBarSpy.mock.calls.at(-1);
      expect(lastCall).toBeDefined();
      return lastCall![0] as ReaderNextVolumeBarModule.ReaderNextVolumeBarProps;
    };

  const getLatestBookmarkSheetProps =
    (): ReaderBookmarkSheetModule.ReaderBookmarkSheetProps => {
      const lastCall = bookmarkSheetSpy.mock.calls.at(-1);
      expect(lastCall).toBeDefined();
      return lastCall![0] as ReaderBookmarkSheetModule.ReaderBookmarkSheetProps;
    };

  const renderWithSession = (
    props: ReaderPageProps = {},
    sessionFactory?: () => CoordinatorSessionHandle,
    file = new File(["zip-bytes"], "comic-vol01.cbz", {
      type: "application/x-cbz",
    }),
    zipIndexCacheRepo?: ZipIndexCacheRepository,
    readingProgressRepo: ReadingProgressRepository = createMockReadingProgressRepo(),
    readerSettingsRepo: ReaderSettingsRepository = createMockReaderSettingsRepo(),
    appBridge: MockAppBridge = new MockAppBridge(),
    volumeKeyBridge: VolumeKeyBridge = new MockVolumeKeyBridge(),
  ) => {
    useLocalReaderSessionStore.getState().openLocalFile(file);
    return render(
      <ServiceProvider
        appBridge={appBridge}
        volumeKeyBridge={volumeKeyBridge}
        createCoordinatorSession={sessionFactory}
        zipIndexCacheRepo={zipIndexCacheRepo}
        readingProgressRepo={readingProgressRepo}
        readerSettingsRepo={readerSettingsRepo}
      >
        <RouterProvider initialPath="/read/local">
          <ReaderPage {...props} />
        </RouterProvider>
      </ServiceProvider>,
    );
  };

  it("全Storybookストーリーを決定論的に描画し直下子コンポーネントへ期待Propsを渡すこと (AC-RD-02, AC-RD-06, AC-RD-07, AC-RD-10, AC-RD-11, AC-RD-12, AC-RD-13, AC-RD-22, AC-RD-23, AC-RD-25, AC-RD-26, AC-RD-29, AC-RD-30, AC-RD-31)", async () => {
    const { unmount: unmountFullscreen } = render(<FullscreenCanvas />);
    expect(screen.getByTestId("reader-page")).toBeVisible();
    expect(screen.getByTestId("reader-loading")).toBeVisible();
    expect(getLatestCanvasProps().slots).toEqual([
      { slot: { pageIndex: 0, position: "center" }, frame: null },
    ]);
    expect(getLatestCanvasProps().cameraTransform).toEqual(
      DEFAULT_CAMERA_TRANSFORM,
    );
    expect(getLatestCanvasProps().shaderParams).toEqual(
      DEFAULT_SHADER_CORRECTION_PARAMS,
    );
    expect(getLatestCanvasProps().autoCrop).toBe(false);
    expect(getLatestZoomPillProps()).toEqual({
      zoom: 1,
      isHudOpen: false,
      onResetZoom: expect.any(Function),
    });
    expect(getLatestHudProps()).toEqual({
      isOpen: false,
      fileName: "sample-comic-vol01.cbz",
      currentPageIndex: 0,
      totalPages: 24,
      onClose: expect.any(Function),
      onNextPage: expect.any(Function),
      onPrevPage: expect.any(Function),
      readingDirection: "rtl",
      spreadMode: "auto",
      effectiveSpreadMode: "spread",
      spreadPageOffset: 0,
      pageIndicatorText: "1 / 24",
      maxDisplayedPageIndex: 0,
      onCycleSpreadMode: expect.any(Function),
      onToggleSpreadPageOffset: expect.any(Function),
      onToggleReadingDirection: expect.any(Function),
      shaderModified: false,
      isTempSpreadActive: false,
      isPrevDisabled: true,
      isNextDisabled: false,
      onOpenShaderSheet: expect.any(Function),
      onCommitSeek: expect.any(Function),
      showBookmarkButton: false,
      isCurrentPageBookmarked: false,
      onOpenBookmarkSheet: expect.any(Function),
      undoJumpPageIndex: null,
      onUndoJump: expect.any(Function),
      prevVolumeLabel: null,
      nextVolumeLabel: null,
      onNavigatePrevVolume: expect.any(Function),
      onNavigateNextVolume: expect.any(Function),
    });
    expect(getLatestNextVolumeBarProps()).toEqual({
      isVisible: false,
      nextVolumeLabel: null,
      disabled: false,
      onNavigateNextVolume: expect.any(Function),
      onDismiss: expect.any(Function),
    });
    expect(getLatestBookmarkSheetProps()).toEqual({
      isOpen: false,
      currentPageIndex: 0,
      bookmarks: [],
      isSavingBookmark: false,
      deletingBookmarkId: null,
      statusMessage: null,
      errorMessage: null,
      onSaveBookmark: expect.any(Function),
      onDeleteBookmark: expect.any(Function),
      onJumpToBookmark: expect.any(Function),
      onClose: expect.any(Function),
    });
    expect(getLatestShaderSheetProps()).toEqual({
      isOpen: false,
      shaderParams: DEFAULT_SHADER_CORRECTION_PARAMS,
      saveStatus: "idle",
      saveStatusMessage: null,
      readingDirection: "rtl",
      spreadMode: "auto",
      splitSpreadPages: false,
      autoCrop: false,
      settingsSource: "system",
      hasSeriesPreset: false,
      canSaveSeriesPreset: false,
      isSavingSettings: false,
      inputSettings: DEFAULT_READER_INPUT_SETTINGS,
      inputSaveStatus: "idle",
      inputSaveStatusMessage: null,
      showTempSpreadHint: false,
      onChangeShaderParams: expect.any(Function),
      onChangeReadingDirection: expect.any(Function),
      onChangeSpreadMode: expect.any(Function),
      onToggleSplitSpreadPages: expect.any(Function),
      onToggleAutoCrop: expect.any(Function),
      onSelectTapPreset: expect.any(Function),
      onSelectVolumeKeyPagingMode: expect.any(Function),
      onSaveSeriesPreset: expect.any(Function),
      onClearSeriesPreset: expect.any(Function),
      onReset: expect.any(Function),
      onSaveDefault: expect.any(Function),
      onClose: expect.any(Function),
    });
    expect(errorViewSpy).not.toHaveBeenCalled();
    unmountFullscreen();

    errorViewSpy.mockClear();
    enableGestureFakeTimers();
    const { unmount: unmountHud } = render(<HudOpen />);
    expect(getLatestHudProps()).toMatchObject({
      isOpen: true,
      fileName: "sample-comic-vol01.cbz",
      currentPageIndex: 11,
      maxDisplayedPageIndex: 12,
      pageIndicatorText: "12-13 / 24",
      totalPages: 24,
      spreadMode: "auto",
      effectiveSpreadMode: "spread",
      isPrevDisabled: false,
      isNextDisabled: false,
    });
    act(() => {
      getLatestHudProps().onNextPage();
    });
    await advanceSlideAnimation();
    expect(getLatestHudProps().currentPageIndex).toBe(13);
    unmountHud();
    vi.useRealTimers();

    errorViewSpy.mockClear();
    const { unmount: unmountArchiveError } = render(<ArchiveError />);
    expect(screen.queryByTestId("reader-loading")).not.toBeInTheDocument();
    expect(getLatestHudProps().isOpen).toBe(false);
    expect(getLatestShaderSheetProps().isOpen).toBe(false);
    expect(getLatestZoomPillProps()).toEqual({
      zoom: 1,
      isHudOpen: false,
      onResetZoom: expect.any(Function),
    });
    expect(getLatestErrorViewProps()).toEqual({
      mode: "archive",
      message: "ZIP ファイルが破損しているため開けませんでした",
      errorCode: "CORRUPT_ZIP",
      onBackToHome: expect.any(Function),
    });
    unmountArchiveError();

    errorViewSpy.mockClear();
    const { unmount: unmountPageError } = render(<PageError />);
    expect(screen.queryByTestId("reader-loading")).not.toBeInTheDocument();
    expect(getLatestErrorViewProps()).toEqual({
      mode: "page",
      slotPosition: "center",
      message: "ページの画像デコードに失敗しました",
      errorCode: "DECODE_FAILED",
    });
    unmountPageError();

    errorViewSpy.mockClear();
    const { unmount: unmountSpreadRtl } = render(<SpreadRtlHudOpen />);
    expect(screen.queryByTestId("reader-loading")).not.toBeInTheDocument();
    expect(getLatestCanvasProps().slots).toEqual([
      {
        slot: { pageIndex: 2, position: "left" },
        frame: expect.objectContaining({ status: "ready", pageIndex: 2 }),
      },
      {
        slot: { pageIndex: 1, position: "right" },
        frame: expect.objectContaining({ status: "ready", pageIndex: 1 }),
      },
    ]);
    expect(getLatestHudProps()).toMatchObject({
      isOpen: true,
      readingDirection: "rtl",
      spreadMode: "spread",
      effectiveSpreadMode: "spread",
      spreadPageOffset: 0,
      pageIndicatorText: "2-3 / 24",
      maxDisplayedPageIndex: 2,
    });
    unmountSpreadRtl();

    const { unmount: unmountSpreadLtr } = render(<SpreadLtrOffsetOnHudOpen />);
    expect(getLatestCanvasProps().slots).toEqual([
      {
        slot: { pageIndex: 2, position: "left" },
        frame: expect.objectContaining({ status: "ready", pageIndex: 2 }),
      },
      {
        slot: { pageIndex: 3, position: "right" },
        frame: expect.objectContaining({ status: "ready", pageIndex: 3 }),
      },
    ]);
    expect(getLatestHudProps()).toMatchObject({
      isOpen: true,
      readingDirection: "ltr",
      spreadMode: "spread",
      effectiveSpreadMode: "spread",
      spreadPageOffset: 1,
      pageIndicatorText: "3-4 / 24",
      maxDisplayedPageIndex: 3,
    });
    unmountSpreadLtr();

    const { unmount: unmountLandscape } = render(<LandscapeAutoSingle />);
    expect(getLatestCanvasProps().slots).toEqual([
      {
        slot: { pageIndex: 4, position: "center" },
        frame: expect.objectContaining({ status: "ready", pageIndex: 4 }),
      },
    ]);
    expect(getLatestHudProps().pageIndicatorText).toBe("5 / 24");
    unmountLandscape();

    const { unmount: unmountPortrait } = render(<PortraitAutoSingle />);
    expect(getLatestCanvasProps().slots).toEqual([
      {
        slot: { pageIndex: 1, position: "center" },
        frame: expect.objectContaining({ status: "ready", pageIndex: 1 }),
      },
    ]);
    expect(getLatestHudProps()).toMatchObject({
      spreadMode: "auto",
      effectiveSpreadMode: "single",
      pageIndicatorText: "2 / 24",
    });
    unmountPortrait();

    errorViewSpy.mockClear();
    const { unmount: unmountPartial } = render(<PartialSpreadError />);
    expect(screen.queryByTestId("reader-loading")).not.toBeInTheDocument();
    expect(getLatestCanvasProps().slots).toEqual([
      {
        slot: { pageIndex: 2, position: "left" },
        frame: expect.objectContaining({ status: "error", pageIndex: 2 }),
      },
      {
        slot: { pageIndex: 1, position: "right" },
        frame: expect.objectContaining({ status: "ready", pageIndex: 1 }),
      },
    ]);
    expect(getLatestErrorViewProps()).toEqual({
      mode: "page",
      slotPosition: "left",
      pageNumber: 3,
      message: "ページの画像デコードに失敗しました",
      errorCode: "DECODE_FAILED",
    });
    unmountPartial();

    errorViewSpy.mockClear();
    const { unmount: unmountShaderSheet } = render(<ShaderSheetOpen />);
    expect(getLatestCanvasProps().shaderParams).toEqual({
      sharpness: 0.45,
      whitePoint: 0.92,
      blackPoint: 0.08,
      gamma: 0.85,
    });
    expect(getLatestHudProps()).toMatchObject({
      isOpen: false,
      shaderModified: true,
    });
    expect(getLatestShaderSheetProps()).toEqual({
      isOpen: true,
      shaderParams: {
        sharpness: 0.45,
        whitePoint: 0.92,
        blackPoint: 0.08,
        gamma: 0.85,
      },
      saveStatus: "saved",
      saveStatusMessage: null,
      readingDirection: "rtl",
      spreadMode: "spread",
      splitSpreadPages: false,
      autoCrop: false,
      settingsSource: "system",
      hasSeriesPreset: false,
      canSaveSeriesPreset: false,
      isSavingSettings: false,
      inputSettings: DEFAULT_READER_INPUT_SETTINGS,
      inputSaveStatus: "idle",
      inputSaveStatusMessage: null,
      showTempSpreadHint: false,
      onChangeShaderParams: expect.any(Function),
      onChangeReadingDirection: expect.any(Function),
      onChangeSpreadMode: expect.any(Function),
      onToggleSplitSpreadPages: expect.any(Function),
      onToggleAutoCrop: expect.any(Function),
      onSelectTapPreset: expect.any(Function),
      onSelectVolumeKeyPagingMode: expect.any(Function),
      onSaveSeriesPreset: expect.any(Function),
      onClearSeriesPreset: expect.any(Function),
      onReset: expect.any(Function),
      onSaveDefault: expect.any(Function),
      onClose: expect.any(Function),
    });
    unmountShaderSheet();

    const { unmount: unmountSplitHalf } = render(<SplitHalfHudOpen />);
    expect(getLatestCanvasProps().slots).toEqual([
      {
        slot: { pageIndex: 4, position: "center", cropHalf: "right" },
        frame: expect.objectContaining({ status: "ready", pageIndex: 4 }),
      },
    ]);
    expect(getLatestHudProps()).toMatchObject({
      isOpen: true,
      spreadMode: "single",
      effectiveSpreadMode: "single",
      pageIndicatorText: "5 (1/2) / 24",
      shaderModified: true,
      isTempSpreadActive: false,
    });
    unmountSplitHalf();

    const { unmount: unmountTempSpread } = render(<TempSpreadHudOpen />);
    expect(getLatestCanvasProps().slots).toEqual([
      {
        slot: { pageIndex: 1, position: "left" },
        frame: expect.objectContaining({ status: "ready", pageIndex: 1 }),
      },
      {
        slot: { pageIndex: 0, position: "right" },
        frame: expect.objectContaining({ status: "ready", pageIndex: 0 }),
      },
    ]);
    expect(getLatestHudProps()).toMatchObject({
      isOpen: true,
      spreadMode: "single",
      effectiveSpreadMode: "single",
      pageIndicatorText: "1-2 / 24",
      isTempSpreadActive: true,
      isPrevDisabled: true,
      isNextDisabled: false,
    });
    unmountTempSpread();

    const { unmount: unmountSeriesPreset } = render(<SeriesPresetSheetOpen />);
    expect(getLatestCanvasProps().autoCrop).toBe(true);
    expect(getLatestHudProps()).toMatchObject({
      isOpen: false,
      fileName: "ダンジョン飯 第02巻",
      shaderModified: true,
    });
    expect(getLatestShaderSheetProps()).toMatchObject({
      isOpen: true,
      readingDirection: "ltr",
      spreadMode: "single",
      splitSpreadPages: true,
      autoCrop: true,
      settingsSource: "series",
      hasSeriesPreset: true,
      canSaveSeriesPreset: true,
      isSavingSettings: false,
      saveStatus: "saved",
      saveStatusMessage: "作品別設定を保存しました",
    });
    unmountSeriesPreset();

    const { unmount: unmountZoomedPill } = render(<Zoomed2xWithPill />);
    expect(getLatestCanvasProps().cameraTransform).toEqual({
      zoom: 2,
      panX: -70,
      panY: 60,
      slideOffsetPx: 0,
    });
    expect(getLatestZoomPillProps()).toEqual({
      zoom: 2,
      isHudOpen: false,
      onResetZoom: expect.any(Function),
    });
    unmountZoomedPill();

    const { unmount: unmountZoomedHud } = render(<Zoomed2xWithHudOpen />);
    expect(getLatestCanvasProps().cameraTransform).toEqual({
      zoom: 2,
      panX: -70,
      panY: 60,
      slideOffsetPx: 0,
    });
    expect(getLatestHudProps().isOpen).toBe(true);
    expect(getLatestZoomPillProps()).toEqual({
      zoom: 2,
      isHudOpen: true,
      onResetZoom: expect.any(Function),
    });
    unmountZoomedHud();

    const { unmount: unmountFilmstrip } = render(<FilmstripSlidePreview />);
    expect(getLatestCanvasProps().cameraTransform).toEqual({
      zoom: 1,
      panX: 0,
      panY: 0,
      slideOffsetPx: 260,
    });
    expect(getLatestCanvasProps().leftNeighborSlots).toEqual([
      {
        slot: { pageIndex: 1, position: "center" },
        frame: expect.objectContaining({ status: "ready", pageIndex: 1 }),
      },
    ]);
    expect(getLatestCanvasProps().rightNeighborSlots).toEqual([]);
    expect(getLatestZoomPillProps()).toEqual({
      zoom: 1,
      isHudOpen: false,
      onResetZoom: expect.any(Function),
    });
    unmountFilmstrip();

    render(<RightHandedSheetOpen />);
    expect(getLatestShaderSheetProps()).toMatchObject({
      isOpen: true,
      readingDirection: "rtl",
      spreadMode: "single",
      settingsSource: "default",
      inputSettings: {
        tapPreset: "right-handed",
        customTapGrid: DEFAULT_CUSTOM_TAP_GRID,
        volumeKeyPagingMode: "standard",
      },
      inputSaveStatus: "saved",
      inputSaveStatusMessage: "操作設定を保存しました",
      showTempSpreadHint: true,
      onSelectTapPreset: expect.any(Function),
      onSelectVolumeKeyPagingMode: expect.any(Function),
    });
  });

  it("ローカルセッション不在時はWorkerを起動せずnullを返して'/'へ即時フォールバックすること (AC-RD-01, TR-10)", () => {
    const createSession = vi.fn();
    const { container } = render(
      <ServiceProvider createCoordinatorSession={createSession}>
        <RouterProvider initialPath="/read/local">
          <ReaderPage />
        </RouterProvider>
      </ServiceProvider>,
    );

    expect(container).toBeEmptyDOMElement();
    expect(createSession).not.toHaveBeenCalled();
    expect(window.location.pathname).toBe("/");
  });

  it("StrictMode二重マウントのアンマウント時はWorker停止とL1解放のみ行いZustandセッションを保持すること", async () => {
    const session1 = createMockCoordinatorSession();
    const session2 = createMockCoordinatorSession();
    const sessions = [session1, session2];
    let callIndex = 0;
    const createSession = vi.fn(() => {
      const target = sessions[callIndex] ?? session2;
      callIndex += 1;
      return target.handle;
    });

    const clearAllTextures = vi.fn();
    const deletePageTexture = vi.fn();
    const file = new File(["zip"], "strict-mode.zip", {
      type: "application/zip",
    });
    useLocalReaderSessionStore.getState().openLocalFile(file);

    render(
      <StrictMode>
        <ServiceProvider createCoordinatorSession={createSession}>
          <RouterProvider initialPath="/read/local">
            <ReaderPage />
          </RouterProvider>
        </ServiceProvider>
      </StrictMode>,
    );

    await waitFor(() => {
      expect(session2.api.openArchive).toHaveBeenCalledTimes(1);
      expect(getLatestCanvasProps().slots).toEqual([
        {
          slot: { pageIndex: 0, position: "center" },
          frame: expect.objectContaining({ status: "ready", pageIndex: 0 }),
        },
      ]);
    });

    expect(session1.api.cancelEpochBelow).toHaveBeenCalled();
    expect(session1.api.closeArchive).toHaveBeenCalledTimes(1);
    expect(session1.dispose).toHaveBeenCalledTimes(1);
    expect(useLocalReaderSessionStore.getState().session?.file).toBe(file);
    expect(window.location.pathname).toBe("/read/local");

    act(() => {
      getLatestCanvasProps().onRendererReady?.({
        deletePageTexture,
        clearAllTextures,
        setCameraTransform: vi.fn(),
      });
    });
    expect(clearAllTextures).not.toHaveBeenCalled();
  });

  it("見開きFast-Path([N,N+1])・L1保護窓・近傍バッチ・全ヒット時L2補充が見開きと単頁双方で連携すること (AC-RD-05, AC-RD-12)", async () => {
    // 1. 縦向き(375x667 -> single) での単ページ Fast-Path と L1 5枚窓
    setWindowSize(375, 667);
    const openDeferred = createDeferred<OpenArchiveResult>();
    const page0Deferred = createDeferred<DecodedPageFrame[]>();
    const neighbors0Deferred = createDeferred<DecodedPageFrame[]>();
    const page3Deferred = createDeferred<DecodedPageFrame[]>();

    const frame0 = createReadyFrame(0, 1);
    const frame1 = createReadyFrame(1, 1);
    const frame2 = createReadyFrame(2, 1);
    const frame3 = createReadyFrame(3, 2);

    const singleSession = createMockCoordinatorSession({
      openArchive: vi.fn(() => openDeferred.promise),
      requestVisiblePages: vi.fn((pageIndices) => {
        if (pageIndices.length === 1 && pageIndices[0] === 0) {
          return page0Deferred.promise;
        }
        if (pageIndices.length === 2 && pageIndices[0] === 1) {
          return neighbors0Deferred.promise;
        }
        return page3Deferred.promise;
      }),
    });

    const { unmount: unmountSingle } = renderWithSession(
      {},
      () => singleSession.handle,
    );
    expect(screen.getByTestId("reader-loading")).toBeVisible();
    await waitFor(() => {
      expect(singleSession.api.openArchive).toHaveBeenCalledTimes(1);
    });

    await act(async () => {
      openDeferred.resolve({
        pageCount: 6,
        entries: [],
        fromIndexCache: false,
      });
      await flushMicrotasks();
    });
    expect(singleSession.api.requestVisiblePages).toHaveBeenNthCalledWith(
      1,
      [0],
      [1, 2, 3, 4, 5],
      1,
      { visiblePageIndices: [0] },
    );

    await act(async () => {
      page0Deferred.resolve([frame0]);
      await flushMicrotasks();
    });
    expect(screen.queryByTestId("reader-loading")).not.toBeInTheDocument();
    expect(getLatestCanvasProps().slots).toEqual([
      { slot: { pageIndex: 0, position: "center" }, frame: frame0 },
    ]);
    expect(singleSession.api.requestVisiblePages).toHaveBeenNthCalledWith(
      2,
      [1, 2],
      [],
      1,
      { visiblePageIndices: [0] },
    );

    await act(async () => {
      neighbors0Deferred.resolve([frame1, frame2]);
      await flushMicrotasks();
    });

    enableGestureFakeTimers();
    act(() => {
      getLatestHudProps().onNextPage();
    });
    await advanceSlideAnimation();
    expect(singleSession.api.cancelEpochBelow).toHaveBeenCalledWith(2);
    expect(getLatestCanvasProps().slots).toEqual([
      { slot: { pageIndex: 1, position: "center" }, frame: frame1 },
    ]);
    expect(singleSession.api.requestVisiblePages).toHaveBeenNthCalledWith(
      3,
      [3],
      [2, 3, 4, 5, 0],
      2,
      { visiblePageIndices: [1] },
    );
    await act(async () => {
      page3Deferred.resolve([frame3]);
      await flushMicrotasks();
    });
    unmountSingle();
    vi.useRealTimers();

    // 2. 横向き(1280x800 -> spread) で見開き候補 [3, 4] の 1バッチ Fast-Path ＆ L1全ヒット補充を検証
    setWindowSize(1280, 800);
    const spreadSession = createMockCoordinatorSession({
      openArchive: vi.fn(async () => ({
        pageCount: 10,
        entries: [],
        fromIndexCache: false,
      })),
    });
    renderWithSession({}, () => spreadSession.handle);

    await waitFor(() => {
      expect(getLatestHudProps().effectiveSpreadMode).toBe("spread");
      expect(spreadSession.api.requestVisiblePages).toHaveBeenCalledTimes(2);
    });
    // 表紙0は単独 [0] で取得し、近傍 [1, 2] を取得
    expect(spreadSession.api.requestVisiblePages).toHaveBeenNthCalledWith(
      1,
      [0],
      [1, 2, 3, 4, 5, 6, 7, 8, 9],
      1,
      { visiblePageIndices: [0] },
    );
    expect(spreadSession.api.requestVisiblePages).toHaveBeenNthCalledWith(
      2,
      [1, 2],
      [],
      1,
      { visiblePageIndices: [0] },
    );

    // 0 -> [1, 2] へ移動: [1, 2] はL1全ヒットのため即描画＆近傍 [3, 4] と先読み [3..9, 0] を1回で要求
    enableGestureFakeTimers();
    act(() => {
      getLatestHudProps().onNextPage();
    });
    await advanceSlideAnimation();
    await act(async () => {
      await flushMicrotasks();
    });
    expect(getLatestHudProps().pageIndicatorText).toBe("2-3 / 10");
    expect(getLatestCanvasProps().slots).toEqual([
      {
        slot: { pageIndex: 2, position: "left" },
        frame: expect.objectContaining({ status: "ready", pageIndex: 2 }),
      },
      {
        slot: { pageIndex: 1, position: "right" },
        frame: expect.objectContaining({ status: "ready", pageIndex: 1 }),
      },
    ]);
    expect(spreadSession.api.requestVisiblePages).toHaveBeenNthCalledWith(
      3,
      [3, 4],
      [3, 4, 5, 6, 7, 8, 9, 0],
      2,
      { visiblePageIndices: [1, 2] },
    );
  });

  it("ResizeObserverとwindow.resizeでautoモードの縦横向きに追従し、同向き内リサイズ時は再同期せず、向き変化時は同一ページでも新epochで再同期すること (AC-RD-10)", async () => {
    let observerCallback: ResizeObserverCallback | null = null;
    const observeSpy = vi.fn();
    const disconnectSpy = vi.fn();
    class MockResizeObserver {
      constructor(callback: ResizeObserverCallback) {
        observerCallback = callback;
      }
      observe = observeSpy;
      unobserve = vi.fn();
      disconnect = disconnectSpy;
    }
    vi.stubGlobal("ResizeObserver", MockResizeObserver);

    setWindowSize(375, 667);
    const mockSession = createMockCoordinatorSession({
      openArchive: vi.fn(async () => ({
        pageCount: 6,
        entries: [],
        fromIndexCache: false,
      })),
    });

    const { unmount } = renderWithSession({}, () => mockSession.handle);

    await waitFor(() => {
      expect(getLatestCanvasProps().slots).toHaveLength(1);
    });
    expect(observeSpy).toHaveBeenCalledTimes(1);
    expect(getLatestHudProps().effectiveSpreadMode).toBe("single");

    // ページ 0 -> 1 へ移動（singleモード）
    enableGestureFakeTimers();
    act(() => {
      getLatestHudProps().onNextPage();
    });
    await advanceSlideAnimation();
    await act(async () => {
      await flushMicrotasks();
    });
    vi.useRealTimers();
    expect(getLatestHudProps().currentPageIndex).toBe(1);
    expect(getLatestHudProps().pageIndicatorText).toBe("2 / 6");

    // 同一寸法通知では何もしない
    const callsBeforeSameSize =
      mockSession.api.requestVisiblePages.mock.calls.length;
    act(() => {
      observerCallback?.(
        [{ contentRect: { width: 375, height: 667 } } as ResizeObserverEntry],
        {} as ResizeObserver,
      );
    });
    expect(mockSession.api.requestVisiblePages).toHaveBeenCalledTimes(
      callsBeforeSameSize,
    );

    // 同向き内のリサイズ (375x667 -> 400x800, 依然 single) -> cancelEpochBelow / loadPageWindow を再発火しない
    const cancelCountBeforeSameOrientation =
      mockSession.api.cancelEpochBelow.mock.calls.length;
    act(() => {
      observerCallback?.(
        [{ contentRect: { width: 400, height: 800 } } as ResizeObserverEntry],
        {} as ResizeObserver,
      );
    });
    expect(mockSession.api.cancelEpochBelow).toHaveBeenCalledTimes(
      cancelCountBeforeSameOrientation,
    );
    expect(getLatestHudProps().effectiveSpreadMode).toBe("single");

    // 縦->横回転 (400x800 -> 1280x800, single -> spread) -> 同一 currentPageIndex=1 でも新 epoch で再同期
    await act(async () => {
      observerCallback?.(
        [{ contentRect: { width: 1280, height: 800 } } as ResizeObserverEntry],
        {} as ResizeObserver,
      );
      await flushMicrotasks();
    });
    expect(getLatestHudProps().effectiveSpreadMode).toBe("spread");
    expect(getLatestHudProps().currentPageIndex).toBe(1);
    expect(getLatestHudProps().pageIndicatorText).toBe("2-3 / 6");
    expect(mockSession.api.cancelEpochBelow).toHaveBeenCalledTimes(
      cancelCountBeforeSameOrientation + 1,
    );

    // 回転後の横向き同向きリサイズ (1280x800 -> 1000x700) -> 再同期しない
    const cancelCountLandscape =
      mockSession.api.cancelEpochBelow.mock.calls.length;
    act(() => {
      observerCallback?.(
        [{ contentRect: { width: 1000, height: 700 } } as ResizeObserverEntry],
        {} as ResizeObserver,
      );
    });
    expect(mockSession.api.cancelEpochBelow).toHaveBeenCalledTimes(
      cancelCountLandscape,
    );

    // window.resize イベント（空 entries 時と同様に window.innerWidth/Height をフォールバック参照）で横->縦へ回転
    setWindowSize(390, 844);
    vi.spyOn(
      screen.getByTestId("reader-page"),
      "getBoundingClientRect",
    ).mockReturnValue({
      width: 0,
      height: 0,
      top: 0,
      left: 0,
      bottom: 0,
      right: 0,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });
    await act(async () => {
      window.dispatchEvent(new Event("resize"));
      await flushMicrotasks();
    });
    expect(getLatestHudProps().effectiveSpreadMode).toBe("single");
    expect(mockSession.api.cancelEpochBelow).toHaveBeenCalledTimes(
      cancelCountLandscape + 1,
    );

    unmount();
    expect(disconnectSpy).toHaveBeenCalledTimes(1);

    // ResizeObserver 未定義環境でも window.resize で動作すること
    vi.stubGlobal("ResizeObserver", undefined);
    setWindowSize(1280, 800);
    const noObserverSession = createMockCoordinatorSession();
    const { unmount: unmountNoObs } = renderWithSession(
      {},
      () => noObserverSession.handle,
    );
    await waitFor(() => {
      expect(getLatestHudProps().effectiveSpreadMode).toBe("spread");
    });
    setWindowSize(360, 640);
    await act(async () => {
      window.dispatchEvent(new Event("resize"));
      await flushMicrotasks();
    });
    expect(getLatestHudProps().effectiveSpreadMode).toBe("single");
    unmountNoObs();

    // openArchive 待機中 (isOpening=true) の向き変化・表示モード切替は resyncCurrentWindow ガードで RPC を発火しない
    const pendingOpen = createDeferred<OpenArchiveResult>();
    const openingSession = createMockCoordinatorSession({
      openArchive: vi.fn(() => pendingOpen.promise),
    });
    setWindowSize(1280, 800);
    const { unmount: unmountOpening } = renderWithSession(
      {},
      () => openingSession.handle,
    );
    await waitFor(() => {
      expect(openingSession.api.openArchive).toHaveBeenCalledTimes(1);
    });
    setWindowSize(375, 667);
    act(() => {
      window.dispatchEvent(new Event("resize"));
      getLatestHudProps().onCycleSpreadMode?.(); // auto -> spread
      getLatestHudProps().onCycleSpreadMode?.(); // spread -> single
    });
    expect(getLatestHudProps().effectiveSpreadMode).toBe("single");
    expect(openingSession.api.cancelEpochBelow).not.toHaveBeenCalled();
    expect(openingSession.api.requestVisiblePages).not.toHaveBeenCalled();
    unmountOpening();
  });

  it("横長画像(width>height)の自動単独中央表示・後続自動再ペアリング・spreadHistory戻りと最終見開き全入力no-op境界を検証すること (AC-RD-10)", async () => {
    setWindowSize(1280, 800);
    // 7ページ構成: 0=表紙(800x1200), 1,2=縦(800x1200), 3=縦(800x1200), 4=横長(1600x1000), 5,6=縦(800x1200)
    const mockSession = createMockCoordinatorSession({
      openArchive: vi.fn(async () => ({
        pageCount: 7,
        entries: [],
        fromIndexCache: false,
      })),
      requestVisiblePages: vi.fn(
        async (
          pageIndices: readonly number[],
          _prefetch: readonly number[],
          epoch: number,
        ) =>
          pageIndices.map((idx: number) =>
            createReadyFrame(
              idx,
              epoch,
              idx === 4
                ? createFakeBitmap(1600, 1000)
                : createFakeBitmap(800, 1200),
            ),
          ),
      ),
    });

    const { unmount } = renderWithSession({}, () => mockSession.handle);

    await waitFor(() => {
      expect(getLatestCanvasProps().slots).toEqual([
        {
          slot: { pageIndex: 0, position: "center" },
          frame: expect.objectContaining({ status: "ready", pageIndex: 0 }),
        },
      ]);
    });

    enableGestureFakeTimers();

    // 0 -> [1, 2]
    act(() => {
      getLatestHudProps().onNextPage();
    });
    await advanceSlideAnimation();
    expect(getLatestHudProps().pageIndicatorText).toBe("2-3 / 7");

    // [1, 2] -> 3 (Fast-Path [3, 4] 要求後、4が横長のため 3単独表示へフォールバック)
    act(() => {
      getLatestHudProps().onNextPage();
    });
    await advanceSlideAnimation();
    expect(getLatestHudProps().currentPageIndex).toBe(3);
    expect(getLatestHudProps().pageIndicatorText).toBe("4 / 7");
    expect(getLatestCanvasProps().slots).toEqual([
      {
        slot: { pageIndex: 3, position: "center" },
        frame: expect.objectContaining({ status: "ready", pageIndex: 3 }),
      },
    ]);

    // 3 -> 4 (横長画像自身も単独中央表示)
    act(() => {
      getLatestHudProps().onNextPage();
    });
    await advanceSlideAnimation();
    expect(getLatestHudProps().currentPageIndex).toBe(4);
    expect(getLatestHudProps().pageIndicatorText).toBe("5 / 7");
    expect(getLatestCanvasProps().slots).toEqual([
      {
        slot: { pageIndex: 4, position: "center" },
        frame: expect.objectContaining({ status: "ready", pageIndex: 4 }),
      },
    ]);

    // 4 -> [5, 6] (自動再ペアリング、maxDisplayedPageIndex = 6 === totalPages - 1)
    act(() => {
      getLatestHudProps().onNextPage();
    });
    await advanceSlideAnimation();
    expect(getLatestHudProps().currentPageIndex).toBe(5);
    expect(getLatestHudProps().maxDisplayedPageIndex).toBe(6);
    expect(getLatestHudProps().pageIndicatorText).toBe("6-7 / 7");

    // 最終見開き表示中は HUD/タップ/スワイプ/ArrowLeft 全入力による次頁移動が完全 no-op
    const epochCallsAtEnd = mockSession.api.cancelEpochBelow.mock.calls.length;
    const surface = screen.getByTestId("reader-interaction-surface");
    mockSurfaceRect(surface, { left: 0, width: 1000 });
    act(() => {
      getLatestHudProps().onNextPage();
      fireEvent.click(surface, { clientX: 100 }); // rtl 左タップ=next
      dispatchPointer(surface, "pointerdown", { clientX: 200, clientY: 200 });
      dispatchPointer(surface, "pointerup", { clientX: 300, clientY: 200 }); // rtl 左→右=next
      fireEvent.keyDown(window, { key: "ArrowLeft" }); // rtl ArrowLeft=next
    });
    await advanceTapAndSlide();
    expect(getLatestHudProps().currentPageIndex).toBe(5);
    expect(mockSession.api.cancelEpochBelow).toHaveBeenCalledTimes(
      epochCallsAtEnd,
    );

    // 戻る操作で spreadHistory により往路厳密一致で戻る (5 -> 4 -> 3 -> 1 -> 0)
    for (const expectedPrev of [4, 3, 1, 0]) {
      act(() => {
        getLatestHudProps().onPrevPage();
      });
      await advanceSlideAnimation();
      expect(getLatestHudProps().currentPageIndex).toBe(expectedPrev);
    }

    // single切替で履歴クリア後に再見開き戻した際は computePreviousAnchorIndex で戻る
    act(() => {
      getLatestHudProps().onNextPage(); // 0 -> 1
    });
    await advanceSlideAnimation();
    act(() => {
      getLatestHudProps().onNextPage(); // 1 -> 3 (history: [0, 1])
    });
    await advanceSlideAnimation();
    expect(getLatestHudProps().currentPageIndex).toBe(3);

    // spread -> single -> auto(spread) で履歴クリア
    await act(async () => {
      getLatestHudProps().onCycleSpreadMode?.(); // auto -> spread (同実効のため維持)
      getLatestHudProps().onCycleSpreadMode?.(); // spread -> single (履歴クリア)
      await flushMicrotasks();
      getLatestHudProps().onCycleSpreadMode?.(); // single -> auto (spread)
      await flushMicrotasks();
    });
    act(() => {
      getLatestHudProps().onPrevPage(); // computePreviousAnchorIndex(3, "spread", 0) -> 1
    });
    await advanceSlideAnimation();
    expect(getLatestHudProps().currentPageIndex).toBe(1);
    unmount();
    vi.useRealTimers();

    // 5ページ本最終見開き [3, 4] でも全入力次頁 no-op
    const fiveSession = createMockCoordinatorSession({
      openArchive: vi.fn(async () => ({
        pageCount: 5,
        entries: [],
        fromIndexCache: false,
      })),
    });
    renderWithSession({}, () => fiveSession.handle);
    await waitFor(() => {
      expect(getLatestCanvasProps().slots).toHaveLength(1);
    });
    enableGestureFakeTimers();
    act(() => {
      getLatestHudProps().onNextPage(); // 0 -> 1
    });
    await advanceSlideAnimation();
    act(() => {
      getLatestHudProps().onNextPage(); // 1 -> 3 ([3,4], maxDisplayed=4)
    });
    await advanceSlideAnimation();
    expect(getLatestHudProps().currentPageIndex).toBe(3);
    expect(getLatestHudProps().maxDisplayedPageIndex).toBe(4);
    act(() => {
      getLatestHudProps().onNextPage();
    });
    await advanceSlideAnimation();
    expect(getLatestHudProps().currentPageIndex).toBe(3);
  });

  it("1ページずらし・表示モード循環・右/左開き即時再配置・ltr全入力反転が仕様通り動作すること (AC-RD-03, AC-RD-10, AC-RD-11)", async () => {
    setWindowSize(1280, 800);
    const mockSession = createMockCoordinatorSession({
      openArchive: vi.fn(async () => ({
        pageCount: 6,
        entries: [],
        fromIndexCache: false,
      })),
    });

    const { unmount } = renderWithSession({}, () => mockSession.handle);
    await waitFor(() => {
      expect(getLatestCanvasProps().slots).toHaveLength(1);
    });

    // 1. 表紙(0)で 1ページずらし ON (0->1): currentPageIndex=0のまま新epochで [0, 1] へ再同期
    const cancelCount0 = mockSession.api.cancelEpochBelow.mock.calls.length;
    await act(async () => {
      getLatestHudProps().onToggleSpreadPageOffset?.();
      await flushMicrotasks();
    });
    expect(getLatestHudProps().currentPageIndex).toBe(0);
    expect(getLatestHudProps().spreadPageOffset).toBe(1);
    expect(getLatestHudProps().pageIndicatorText).toBe("1-2 / 6");
    expect(mockSession.api.cancelEpochBelow).toHaveBeenCalledTimes(
      cancelCount0 + 1,
    );
    expect(getLatestCanvasProps().slots).toEqual([
      {
        slot: { pageIndex: 1, position: "left" },
        frame: expect.objectContaining({ pageIndex: 1 }),
      },
      {
        slot: { pageIndex: 0, position: "right" },
        frame: expect.objectContaining({ pageIndex: 0 }),
      },
    ]);

    // 2. 右開き -> 左開き切替: Worker RPC を追加発行せず即座に左右スロット反転 ([left:0, right:1])
    const rpcCountBeforeDir =
      mockSession.api.requestVisiblePages.mock.calls.length;
    act(() => {
      getLatestHudProps().onToggleReadingDirection?.();
    });
    expect(getLatestHudProps().readingDirection).toBe("ltr");
    expect(mockSession.api.requestVisiblePages).toHaveBeenCalledTimes(
      rpcCountBeforeDir,
    );
    expect(getLatestCanvasProps().slots).toEqual([
      {
        slot: { pageIndex: 0, position: "left" },
        frame: expect.objectContaining({ pageIndex: 0 }),
      },
      {
        slot: { pageIndex: 1, position: "right" },
        frame: expect.objectContaining({ pageIndex: 1 }),
      },
    ]);

    // 3. 左開き (ltr) 入力反転（右タップ=次、左タップ=前、右→左スワイプ=次、左→右スワイプ=前、ArrowRight=次、ArrowLeft=前）
    enableGestureFakeTimers();
    const surface = screen.getByTestId("reader-interaction-surface");
    mockSurfaceRect(surface, { left: 0, width: 1000 });

    // 右タップ (clientX=850) -> 次 ([0,1] -> [2,3])
    fireEvent.click(surface, { clientX: 850 });
    await advanceTapAndSlide();
    expect(getLatestHudProps().currentPageIndex).toBe(2);

    // 左タップ (clientX=150) -> 前 ([2,3] -> [0,1])
    fireEvent.click(surface, { clientX: 150 });
    await advanceTapAndSlide();
    expect(getLatestHudProps().currentPageIndex).toBe(0);

    // 右→左スワイプ (dx=-60) -> 次 ([0,1] -> [2,3])
    dispatchPointer(surface, "pointerdown", { clientX: 600, clientY: 300 });
    dispatchPointer(surface, "pointerup", { clientX: 540, clientY: 305 });
    await advanceSlideAnimation();
    expect(getLatestHudProps().currentPageIndex).toBe(2);

    // 左→右スワイプ (dx=+60) -> 前 ([2,3] -> [0,1])
    dispatchPointer(surface, "pointerdown", { clientX: 500, clientY: 300 });
    dispatchPointer(surface, "pointerup", { clientX: 560, clientY: 305 });
    await advanceSlideAnimation();
    expect(getLatestHudProps().currentPageIndex).toBe(0);

    // ArrowRight -> 次 ([0,1] -> [2,3]), ArrowLeft -> 前 ([2,3] -> [0,1])
    fireEvent.keyDown(window, { key: "ArrowRight" });
    await advanceSlideAnimation();
    expect(getLatestHudProps().currentPageIndex).toBe(2);

    // 4. 中間ページ(2)で1ページずらし OFF (1->0): 2 -> 1 へシフトし履歴もクリアされる
    await act(async () => {
      getLatestHudProps().onToggleSpreadPageOffset?.();
      await flushMicrotasks();
    });
    expect(getLatestHudProps().spreadPageOffset).toBe(0);
    expect(getLatestHudProps().currentPageIndex).toBe(1);

    // singleモード時および1ページ本では onToggleSpreadPageOffset がガードされること
    await act(async () => {
      getLatestHudProps().onCycleSpreadMode?.(); // auto -> spread
      getLatestHudProps().onCycleSpreadMode?.(); // spread -> single
      await flushMicrotasks();
    });
    expect(getLatestHudProps().effectiveSpreadMode).toBe("single");
    act(() => {
      getLatestHudProps().onToggleSpreadPageOffset?.();
    });
    expect(getLatestHudProps().spreadPageOffset).toBe(0);

    // single モードで左右開きトグルしても安全に反転すること
    act(() => {
      getLatestHudProps().onToggleReadingDirection?.();
    });
    expect(getLatestHudProps().readingDirection).toBe("rtl");
    unmount();
    vi.useRealTimers();

    // 1ページ本での onToggleSpreadPageOffset ガード
    const onePageSession = createMockCoordinatorSession({
      openArchive: vi.fn(async () => ({
        pageCount: 1,
        entries: [],
        fromIndexCache: false,
      })),
    });
    renderWithSession({}, () => onePageSession.handle);
    await waitFor(() => {
      expect(getLatestHudProps().totalPages).toBe(1);
    });
    act(() => {
      getLatestHudProps().onToggleSpreadPageOffset?.();
    });
    expect(getLatestHudProps().spreadPageOffset).toBe(0);
  });

  it("連続めくり時の古いepoch遅延到着フレームはL1登録前にbitmap.close()し、L1退避時もdeletePageTextureとclose()を呼ぶこと (AC-RD-05)", async () => {
    setWindowSize(375, 667);
    const deletePageTexture = vi.fn();
    const clearAllTextures = vi.fn();

    const frame0 = createReadyFrame(0, 1);
    const frame1 = createReadyFrame(1, 2);
    const frame2 = createReadyFrame(2, 3);
    const frame3 = createReadyFrame(3, 4);
    const frame4 = createReadyFrame(4, 5);
    const frame5 = createReadyFrame(5, 6);
    const frame6 = createReadyFrame(6, 7);

    const stalePrefetchDeferred = createDeferred<DecodedPageFrame[]>();
    const staleReadyBitmap = createFakeBitmap();
    const staleReadyFrame = createReadyFrame(1, 1, staleReadyBitmap);
    const staleErrorDeferred = createDeferred<DecodedPageFrame[]>();
    const staleInnerEpochBitmap = createFakeBitmap();

    const mockSession = createMockCoordinatorSession({
      openArchive: vi.fn(async () => ({
        pageCount: 8,
        entries: [],
        fromIndexCache: false,
      })),
      requestVisiblePages: vi.fn(async (pageIndices, _prefetch, epoch) => {
        if (pageIndices.length === 1 && pageIndices[0] === 0 && epoch === 1) {
          return [frame0];
        }
        if (pageIndices.length === 2 && pageIndices[0] === 1 && epoch === 1) {
          return stalePrefetchDeferred.promise;
        }
        if (pageIndices.length === 1 && pageIndices[0] === 1 && epoch === 2) {
          return [frame1];
        }
        if (pageIndices.length === 2 && pageIndices[0] === 2 && epoch === 2) {
          return staleErrorDeferred.promise;
        }
        if (pageIndices.length === 1 && pageIndices[0] === 2 && epoch === 3) {
          return [frame2];
        }
        if (pageIndices.length === 1 && pageIndices[0] === 3 && epoch === 4) {
          return [frame3];
        }
        if (pageIndices.length === 1 && pageIndices[0] === 4 && epoch === 5) {
          return [frame4];
        }
        if (pageIndices.length === 1 && pageIndices[0] === 5 && epoch === 6) {
          return [frame5];
        }
        if (pageIndices.length === 1 && pageIndices[0] === 6 && epoch === 7) {
          return [frame6];
        }
        if (pageIndices.length === 1 && pageIndices[0] === 7 && epoch === 7) {
          return [createReadyFrame(7, 1, staleInnerEpochBitmap)];
        }
        return [];
      }),
    });

    const { unmount } = renderWithSession({}, () => mockSession.handle);

    act(() => {
      getLatestCanvasProps().onRendererReady?.({
        deletePageTexture,
        clearAllTextures,
        setCameraTransform: vi.fn(),
      });
    });

    await waitFor(() => {
      expect(getLatestCanvasProps().slots).toEqual([
        { slot: { pageIndex: 0, position: "center" }, frame: frame0 },
      ]);
    });

    enableGestureFakeTimers();
    act(() => {
      getLatestHudProps().onNextPage();
    });
    await advanceSlideAnimation();
    expect(getLatestCanvasProps().slots).toEqual([
      { slot: { pageIndex: 1, position: "center" }, frame: frame1 },
    ]);

    act(() => {
      getLatestHudProps().onNextPage();
    });
    await advanceSlideAnimation();
    expect(getLatestCanvasProps().slots).toEqual([
      { slot: { pageIndex: 2, position: "center" }, frame: frame2 },
    ]);

    await act(async () => {
      stalePrefetchDeferred.resolve([staleReadyFrame]);
      staleErrorDeferred.resolve([createErrorFrame(2, 2)]);
      await flushMicrotasks();
    });
    expect(staleReadyBitmap.close).toHaveBeenCalledTimes(1);

    for (const expectedPage of [3, 4, 5, 6]) {
      act(() => {
        getLatestHudProps().onNextPage();
      });
      await advanceSlideAnimation();
      expect(getLatestHudProps().currentPageIndex).toBe(expectedPage);
    }

    expect(deletePageTexture).toHaveBeenCalledWith(0);
    expect(frame0.bitmap.close).toHaveBeenCalledTimes(1);
    expect(staleInnerEpochBitmap.close).toHaveBeenCalledTimes(1);

    unmount();
    expect(frame6.bitmap.close).toHaveBeenCalledTimes(1);
    expect(clearAllTextures).toHaveBeenCalledTimes(1);
  });

  it("右開き操作（タップ30/40/30%・rect幅0フォールバック・二重発火抑止・スワイプ・pointercancel・キーボード）が仕様通り動作すること (AC-RD-02, AC-RD-03)", async () => {
    setWindowSize(375, 667);
    const mockSession = createMockCoordinatorSession({
      openArchive: vi.fn(async () => ({
        pageCount: 4,
        entries: [],
        fromIndexCache: false,
      })),
    });

    const onRegisterExit = vi.fn();
    renderWithSession({ onRegisterExit }, () => mockSession.handle);

    await waitFor(() => {
      expect(getLatestHudProps().totalPages).toBe(4);
      expect(screen.queryByTestId("reader-loading")).not.toBeInTheDocument();
    });

    enableGestureFakeTimers();
    const surface = screen.getByTestId("reader-interaction-surface");

    mockSurfaceRect(surface, { left: 0, width: 0 });
    fireEvent.click(surface, { clientX: 10 });
    await advanceTapDelay();
    expect(getLatestHudProps().isOpen).toBe(true);

    mockSurfaceRect(surface, { left: 100, width: 1000 });

    fireEvent.click(surface, { clientX: 399 });
    await advanceTapAndSlide();
    expect(getLatestHudProps().currentPageIndex).toBe(1);

    fireEvent.click(surface, { clientX: 400 });
    await advanceTapDelay();
    expect(getLatestHudProps().isOpen).toBe(false);
    fireEvent.click(surface, { clientX: 800 });
    await advanceTapDelay();
    expect(getLatestHudProps().isOpen).toBe(true);

    fireEvent.click(surface, { clientX: 801 });
    await advanceTapAndSlide();
    expect(getLatestHudProps().currentPageIndex).toBe(0);

    fireEvent.click(surface, { clientX: 900 });
    await advanceTapDelay();
    expect(getLatestHudProps().currentPageIndex).toBe(0);

    dispatchPointer(surface, "pointerdown", { clientX: 200, clientY: 300 });
    dispatchPointer(surface, "pointerup", { clientX: 205, clientY: 302 });
    fireEvent.click(surface, { clientX: 205, clientY: 302 });
    await advanceTapAndSlide();
    expect(getLatestHudProps().currentPageIndex).toBe(1);

    dispatchPointer(surface, "pointerdown", { clientX: 200, clientY: 300 });
    dispatchPointer(surface, "pointercancel");
    dispatchPointer(surface, "pointerup", { clientX: 350, clientY: 300 });
    await advanceTapDelay();
    expect(getLatestHudProps().currentPageIndex).toBe(1);

    dispatchPointer(surface, "pointerdown", { clientX: 500, clientY: 300 });
    dispatchPointer(surface, "pointerup", { clientX: 560, clientY: 310 });
    await advanceSlideAnimation();
    expect(getLatestHudProps().currentPageIndex).toBe(2);

    dispatchPointer(surface, "pointerdown", { clientX: 560, clientY: 300 });
    dispatchPointer(surface, "pointerup", { clientX: 500, clientY: 310 });
    await advanceSlideAnimation();
    expect(getLatestHudProps().currentPageIndex).toBe(1);

    dispatchPointer(surface, "pointerdown", { clientX: 600, clientY: 200 });
    dispatchPointer(surface, "pointerup", { clientX: 650, clientY: 260 });
    await advanceTapDelay();
    expect(getLatestHudProps().isOpen).toBe(false);

    fireEvent.keyDown(window, { key: "Enter" });
    expect(getLatestHudProps().currentPageIndex).toBe(1);

    fireEvent.keyDown(window, { key: "ArrowLeft" });
    await advanceSlideAnimation();
    expect(getLatestHudProps().currentPageIndex).toBe(2);
    fireEvent.keyDown(window, { key: "ArrowLeft" });
    await advanceSlideAnimation();
    expect(getLatestHudProps().currentPageIndex).toBe(3);
    fireEvent.keyDown(window, { key: "ArrowLeft" });
    await advanceSlideAnimation();
    expect(getLatestHudProps().currentPageIndex).toBe(3);

    fireEvent.keyDown(window, { key: "ArrowRight" });
    await advanceSlideAnimation();
    expect(getLatestHudProps().currentPageIndex).toBe(2);
  });

  it("TR-08終了（HUD戻る・Escape・エラー戻る・onRegisterExit）で全リソース解放とclearSession・'/'遷移を行い重複実行を防止すること (AC-RD-08)", async () => {
    const deletePageTexture = vi.fn();
    const clearAllTextures = vi.fn();
    const closeArchive = vi.fn().mockRejectedValue(new Error("close failed"));
    const mockSession = createMockCoordinatorSession({ closeArchive });
    const onRegisterExit = vi.fn();

    const unhandledRejections: unknown[] = [];
    const onUnhandled = (reason: unknown) => {
      unhandledRejections.push(reason);
    };
    process.on("unhandledRejection", onUnhandled);

    try {
      const { unmount } = renderWithSession(
        { onRegisterExit },
        () => mockSession.handle,
      );

      expect(onRegisterExit).toHaveBeenCalledWith(expect.any(Function));

      act(() => {
        getLatestCanvasProps().onRendererReady?.({
          deletePageTexture,
          clearAllTextures,
          setCameraTransform: vi.fn(),
        });
      });

      await waitFor(() => {
        expect(mockSession.api.openArchive).toHaveBeenCalledTimes(1);
      });

      act(() => {
        fireEvent.keyDown(window, { key: "Escape" });
        getLatestHudProps().onClose();
      });
      await act(async () => {
        await flushMicrotasks();
      });

      expect(mockSession.api.cancelEpochBelow).toHaveBeenCalledTimes(1);
      expect(mockSession.api.closeArchive).toHaveBeenCalledTimes(1);
      expect(clearAllTextures).toHaveBeenCalledTimes(1);
      expect(mockSession.dispose).toHaveBeenCalledTimes(1);
      expect(useLocalReaderSessionStore.getState().session).toBeNull();
      expect(window.location.pathname).toBe("/");
      expect(unhandledRejections).toEqual([]);

      unmount();
      expect(onRegisterExit).toHaveBeenLastCalledWith(null);

      window.history.replaceState(null, "", "/read/local");
      const snapshotClearAllTextures = vi.fn();
      const registeredExit: { current: (() => void) | null } = {
        current: null,
      };
      renderWithSession({
        onRegisterExit: (fn) => {
          registeredExit.current = fn;
        },
        initialSnapshot: {
          totalPages: 5,
          currentPageIndex: 1,
          isOpening: false,
          isHudOpen: false,
        },
      });
      act(() => {
        getLatestCanvasProps().onRendererReady?.({
          deletePageTexture: vi.fn(),
          clearAllTextures: snapshotClearAllTextures,
          setCameraTransform: vi.fn(),
        });
      });
      expect(registeredExit.current).not.toBeNull();
      act(() => {
        registeredExit.current?.();
      });
      expect(snapshotClearAllTextures).toHaveBeenCalledTimes(1);
      expect(useLocalReaderSessionStore.getState().session).toBeNull();
      expect(window.location.pathname).toBe("/");
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
  });

  it("個別ページエラー時（単ページ・見開き片側のみ・見開き両側エラー代表選出）に適切にReaderErrorViewを配置し移動継続できること (AC-RD-07, AC-RD-12)", async () => {
    // 1. 単ページモードでの単頁エラーと非中断reject
    setWindowSize(375, 667);
    const frame0 = createErrorFrame(0, 1, "DECODE_FAILED", "raw decode error");
    const frame2 = createReadyFrame(2, 3);
    const mockSession = createMockCoordinatorSession({
      openArchive: vi.fn(async () => ({
        pageCount: 3,
        entries: [],
        fromIndexCache: false,
      })),
      requestVisiblePages: vi.fn(async (pageIndices, _prefetch, epoch) => {
        if (pageIndices.length === 2) {
          return [];
        }
        const target = pageIndices[0];
        if (target === 0) return [frame0];
        if (target === 1) {
          throw new ZipArchiveError("CORRUPT_ZIP", "page 1 corrupt");
        }
        return [createReadyFrame(target, epoch, frame2.bitmap)];
      }),
    });

    const { unmount: unmountSingle } = renderWithSession(
      {},
      () => mockSession.handle,
    );

    await waitFor(() => {
      expect(errorViewSpy).toHaveBeenCalled();
    });
    expect(getLatestErrorViewProps()).toEqual({
      mode: "page",
      slotPosition: "center",
      message: "ページの画像デコードに失敗しました",
      errorCode: "DECODE_FAILED",
    });
    enableGestureFakeTimers();

    act(() => {
      getLatestHudProps().onNextPage();
    });
    await advanceSlideAnimation();
    await act(async () => {
      await flushMicrotasks();
    });
    expect(getLatestHudProps().currentPageIndex).toBe(1);
    expect(getLatestErrorViewProps()).toEqual({
      mode: "page",
      slotPosition: "center",
      message: "ZIP ファイルが破損しているため開けませんでした",
      errorCode: "CORRUPT_ZIP",
    });

    act(() => {
      getLatestHudProps().onNextPage();
    });
    await advanceSlideAnimation();
    await act(async () => {
      await flushMicrotasks();
    });
    expect(getLatestHudProps().currentPageIndex).toBe(2);
    expect(getLatestCanvasProps().slots).toEqual([
      {
        slot: { pageIndex: 2, position: "center" },
        frame: expect.objectContaining({ status: "ready", pageIndex: 2 }),
      },
    ]);
    unmountSingle();
    vi.useRealTimers();

    // 2. 見開き片側エラー (rtl: left=page 2 error, right=page 1 ready) & 両側エラー (center代表選出)
    setWindowSize(1280, 800);
    errorViewSpy.mockClear();
    const spreadErrorSession = createMockCoordinatorSession({
      openArchive: vi.fn(async () => ({
        pageCount: 5,
        entries: [],
        fromIndexCache: false,
      })),
      requestVisiblePages: vi.fn(
        async (
          pageIndices: readonly number[],
          _prefetch: readonly number[],
          epoch: number,
        ) => {
          return pageIndices.map((idx: number) => {
            if (idx === 2) {
              return createErrorFrame(2, epoch, "DECODE_FAILED", "p2 fail");
            }
            if (idx === 3) {
              return createErrorFrame(3, epoch, "CORRUPT_ZIP", "p3 fail");
            }
            if (idx === 4) {
              return createErrorFrame(4, epoch, "READ_ERROR", "p4 fail");
            }
            return createReadyFrame(idx, epoch);
          });
        },
      ),
    });

    const { unmount: unmountSpread } = renderWithSession(
      {},
      () => spreadErrorSession.handle,
    );
    await waitFor(() => {
      expect(getLatestCanvasProps().slots).toHaveLength(1);
    });
    enableGestureFakeTimers();

    // 0 -> [1 (ready), 2 (error)] -> left半面エラー (p.3) + right正常描画
    errorViewSpy.mockClear();
    act(() => {
      getLatestHudProps().onNextPage();
    });
    await advanceSlideAnimation();
    await act(async () => {
      await flushMicrotasks();
    });
    expect(getLatestCanvasProps().slots).toEqual([
      {
        slot: { pageIndex: 2, position: "left" },
        frame: expect.objectContaining({ status: "error", pageIndex: 2 }),
      },
      {
        slot: { pageIndex: 1, position: "right" },
        frame: expect.objectContaining({ status: "ready", pageIndex: 1 }),
      },
    ]);
    expect(errorViewSpy).toHaveBeenCalledTimes(1);
    expect(getLatestErrorViewProps()).toEqual({
      mode: "page",
      slotPosition: "left",
      pageNumber: 3,
      message: "ページの画像デコードに失敗しました",
      errorCode: "DECODE_FAILED",
    });

    // [1, 2] -> [3 (error), 4 (error)] -> 全スロットエラーのため center (pageNumber 省略、基準ページ3=CORRUPT_ZIP代表) を1枚表示
    errorViewSpy.mockClear();
    act(() => {
      getLatestHudProps().onNextPage();
    });
    await advanceSlideAnimation();
    await act(async () => {
      await flushMicrotasks();
    });
    expect(errorViewSpy).toHaveBeenCalledTimes(1);
    expect(getLatestErrorViewProps()).toEqual({
      mode: "page",
      slotPosition: "center",
      message: "ZIP ファイルが破損しているため開けませんでした",
      errorCode: "CORRUPT_ZIP",
    });
    unmountSpread();
    vi.useRealTimers();

    // 3. initialSnapshot 境界外 currentPageIndex 時も errorSlots[0] フォールバックが安全動作すること
    errorViewSpy.mockClear();
    renderWithSession({
      initialSnapshot: {
        totalPages: 2,
        currentPageIndex: 99,
        spreadMode: "single",
        framesByPage: {
          1: createErrorFrame(1, 1, "READ_ERROR", "out of range fallback"),
        },
        isOpening: false,
      },
    });
    expect(getLatestErrorViewProps()).toEqual({
      mode: "page",
      slotPosition: "center",
      message:
        "ファイルの読み込みに失敗しました（アクセス権限またはストレージ状態を確認してください）",
      errorCode: "READ_ERROR",
    });
  });

  it("openArchive失敗・0ページ・WebGL2致命的エラー時は診断ログ記録とarchiveエラー表示を行い操作を遮断すること (AC-RD-06)", async () => {
    const failingSession = createMockCoordinatorSession({
      openArchive: vi.fn(async () => {
        throw new ZipArchiveError("ENCRYPTED_ZIP", "encrypted");
      }),
    });
    const { unmount: unmountEncrypted } = renderWithSession(
      {},
      () => failingSession.handle,
    );

    await waitFor(() => {
      expect(errorViewSpy).toHaveBeenCalled();
    });

    expect(getLatestErrorViewProps()).toEqual({
      mode: "archive",
      message:
        "パスワード保護（暗号化）された ZIP ファイルには対応していません",
      errorCode: "ENCRYPTED_ZIP",
      onBackToHome: expect.any(Function),
    });
    expect(diagnosticLogger.getEntries()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          level: "error",
          scope: "reader",
        }),
      ]),
    );

    fireEvent.click(screen.getByTestId("reader-interaction-surface"));
    fireEvent.keyDown(window, { key: "ArrowLeft" });
    expect(getLatestHudProps().isOpen).toBe(false);
    unmountEncrypted();

    errorViewSpy.mockClear();
    const emptySession = createMockCoordinatorSession({
      openArchive: vi.fn(async () => ({
        pageCount: 0,
        entries: [],
        fromIndexCache: false,
      })),
    });
    const { unmount: unmountEmpty } = renderWithSession(
      {},
      () => emptySession.handle,
    );
    await waitFor(() => {
      expect(errorViewSpy).toHaveBeenCalled();
    });
    expect(getLatestErrorViewProps()).toMatchObject({
      mode: "archive",
      errorCode: "EMPTY_ARCHIVE",
    });
    unmountEmpty();

    errorViewSpy.mockClear();
    const openDeferred = createDeferred<OpenArchiveResult>();
    const abortSession = createMockCoordinatorSession({
      openArchive: vi.fn(async () => {
        throw new DOMException("Aborted", "AbortError");
      }),
    });
    const { unmount: unmountAbort } = renderWithSession(
      {},
      () => abortSession.handle,
    );
    await waitFor(() => {
      expect(abortSession.api.openArchive).toHaveBeenCalledTimes(1);
    });
    await act(async () => {
      await flushMicrotasks();
    });
    expect(errorViewSpy).not.toHaveBeenCalled();
    unmountAbort();

    const lateOpenSession = createMockCoordinatorSession({
      openArchive: vi.fn(() => openDeferred.promise),
    });
    const { unmount: unmountLate } = renderWithSession(
      {},
      () => lateOpenSession.handle,
    );
    await waitFor(() => {
      expect(lateOpenSession.api.openArchive).toHaveBeenCalledTimes(1);
    });
    unmountLate();
    await act(async () => {
      openDeferred.resolve({
        pageCount: 3,
        entries: [],
        fromIndexCache: false,
      });
      await flushMicrotasks();
    });
    expect(lateOpenSession.api.requestVisiblePages).not.toHaveBeenCalled();

    const { unmount: unmountWebgl } = renderWithSession({
      initialSnapshot: {
        totalPages: 5,
        isOpening: true,
      },
    });
    expect(screen.getByTestId("reader-loading")).toBeVisible();
    fireEvent.keyDown(window, { key: "ArrowLeft" });
    expect(getLatestHudProps().currentPageIndex).toBe(0);

    act(() => {
      getLatestCanvasProps().onFatalError?.(
        "WEBGL_UNSUPPORTED",
        "WebGL2 context unavailable",
      );
    });
    expect(getLatestErrorViewProps()).toEqual({
      mode: "archive",
      message: "WebGL2 描画の初期化に失敗しました",
      errorCode: "WEBGL_UNSUPPORTED",
      onBackToHome: expect.any(Function),
    });
    unmountWebgl();

    renderWithSession({
      initialSnapshot: {
        totalPages: 0,
      },
    });
    fireEvent.keyDown(window, { key: "ArrowLeft" });
    expect(getLatestHudProps().currentPageIndex).toBe(0);
  });

  it("requestVisiblePagesのAbortError・アンマウント後の遅延reject/resolveを安全に破棄すること", async () => {
    const delayedPage = createDeferred<DecodedPageFrame[]>();
    const lateRejectPage = createDeferred<DecodedPageFrame[]>();
    const lateBitmap = createFakeBitmap();

    const session1 = createMockCoordinatorSession({
      openArchive: vi.fn(async () => ({
        pageCount: 4,
        entries: [],
        fromIndexCache: false,
      })),
      requestVisiblePages: vi.fn((pageIndices) => {
        if (pageIndices[0] === 0) return delayedPage.promise;
        return Promise.reject(new DOMException("Aborted", "AbortError"));
      }),
    });

    const { unmount: unmount1 } = renderWithSession({}, () => session1.handle);
    await waitFor(() => {
      expect(session1.api.requestVisiblePages).toHaveBeenCalledTimes(1);
    });

    unmount1();
    await act(async () => {
      delayedPage.resolve([createReadyFrame(0, 1, lateBitmap)]);
      await flushMicrotasks();
    });
    expect(lateBitmap.close).toHaveBeenCalledTimes(1);

    const session2 = createMockCoordinatorSession({
      openArchive: vi.fn(async () => ({
        pageCount: 2,
        entries: [],
        fromIndexCache: false,
      })),
      requestVisiblePages: vi.fn((pageIndices) => {
        if (pageIndices[0] === 0) {
          return Promise.reject(new DOMException("Aborted", "AbortError"));
        }
        return lateRejectPage.promise;
      }),
    });

    errorViewSpy.mockClear();
    const { unmount: unmount2 } = renderWithSession({}, () => session2.handle);
    await waitFor(() => {
      expect(session2.api.requestVisiblePages).toHaveBeenCalledTimes(2);
    });
    expect(errorViewSpy).not.toHaveBeenCalled();

    unmount2();
    await act(async () => {
      lateRejectPage.reject(new Error("late failure"));
      await flushMicrotasks();
    });
    expect(errorViewSpy).not.toHaveBeenCalled();
  });

  it("initialSnapshotなしの通常マウント経路で子ReaderCanvas初回マウント時に同期onFatalError('WEBGL_UNSUPPORTED')が発火した場合、Worker未起動かつエラー表示維持・ローディング非表示となること (AC-RD-06)", async () => {
    function FailingMountCanvas({
      onFatalError,
    }: ReaderCanvasModule.ReaderCanvasProps) {
      const triggeredRef = useRef(false);
      useEffect(() => {
        if (!triggeredRef.current) {
          triggeredRef.current = true;
          onFatalError?.("WEBGL_UNSUPPORTED", "WebGL2 context unavailable");
        }
      }, [onFatalError]);
      return null;
    }

    canvasSpy.mockImplementation(
      (props) => (<FailingMountCanvas {...props} />) as unknown as ReactElement,
    );

    const createSession = vi.fn(() => createMockCoordinatorSession().handle);
    renderWithSession({}, createSession);

    await act(async () => {
      await flushMicrotasks();
    });

    expect(createSession).not.toHaveBeenCalled();
    expect(screen.queryByTestId("reader-loading")).not.toBeInTheDocument();
    expect(getLatestHudProps().isOpen).toBe(false);
    expect(getLatestErrorViewProps()).toEqual({
      mode: "archive",
      message: "WebGL2 描画の初期化に失敗しました",
      errorCode: "WEBGL_UNSUPPORTED",
      onBackToHome: expect.any(Function),
    });

    fireEvent.click(screen.getByTestId("reader-interaction-surface"));
    fireEvent.keyDown(window, { key: "ArrowLeft" });
    expect(getLatestHudProps().isOpen).toBe(false);
    expect(getLatestHudProps().currentPageIndex).toBe(0);
  });

  it("稼働中onFatalError('WEBGL_INIT_FAILED')発火時にruntimeがreleaseRuntime解放されること (AC-RD-06)", async () => {
    const deletePageTexture = vi.fn();
    const clearAllTextures = vi.fn();
    const frame0 = createReadyFrame(0, 1);
    const mockSession = createMockCoordinatorSession({
      openArchive: vi.fn(async () => ({
        pageCount: 3,
        entries: [],
        fromIndexCache: false,
      })),
      requestVisiblePages: vi.fn(
        async (
          pageIndices: readonly number[],
          _prefetch: readonly number[],
          epoch: number,
        ) => {
          if (pageIndices[0] === 0) return [frame0];
          return pageIndices.map((index) => createReadyFrame(index, epoch));
        },
      ),
    });

    renderWithSession({}, () => mockSession.handle);

    act(() => {
      getLatestCanvasProps().onRendererReady?.({
        deletePageTexture,
        clearAllTextures,
        setCameraTransform: vi.fn(),
      });
    });

    await waitFor(() => {
      expect(getLatestCanvasProps().slots).toEqual([
        { slot: { pageIndex: 0, position: "center" }, frame: frame0 },
      ]);
    });

    act(() => {
      getLatestCanvasProps().onFatalError?.(
        "WEBGL_INIT_FAILED",
        "再初期化失敗",
      );
    });

    expect(mockSession.api.cancelEpochBelow).toHaveBeenCalledTimes(1);
    expect(mockSession.api.closeArchive).toHaveBeenCalledTimes(1);
    expect(frame0.bitmap.close).toHaveBeenCalledTimes(1);
    expect(clearAllTextures).toHaveBeenCalledTimes(1);
    expect(mockSession.dispose).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId("reader-loading")).not.toBeInTheDocument();
    expect(getLatestErrorViewProps()).toEqual({
      mode: "archive",
      message: "WebGL2 描画の初期化に失敗しました",
      errorCode: "WEBGL_INIT_FAILED",
      onBackToHome: expect.any(Function),
    });
  });

  it("popstateによる'/'復帰時にreleaseRuntimeとclearSession()を実行し、同一ルートpopstateでは維持しWebGLエラー後のpopstateでもclearSession()を実行すること", async () => {
    const deletePageTexture = vi.fn();
    const clearAllTextures = vi.fn();
    const frame0 = createReadyFrame(0, 1);
    const mockSession = createMockCoordinatorSession({
      requestVisiblePages: vi.fn(
        async (
          pageIndices: readonly number[],
          _prefetch: readonly number[],
          epoch: number,
        ) => {
          if (pageIndices[0] === 0) return [frame0];
          return pageIndices.map((index) => createReadyFrame(index, epoch));
        },
      ),
    });

    const { unmount } = renderWithSession({}, () => mockSession.handle);

    act(() => {
      getLatestCanvasProps().onRendererReady?.({
        deletePageTexture,
        clearAllTextures,
        setCameraTransform: vi.fn(),
      });
    });

    await waitFor(() => {
      expect(getLatestCanvasProps().slots).toEqual([
        { slot: { pageIndex: 0, position: "center" }, frame: frame0 },
      ]);
    });

    act(() => {
      window.history.replaceState(null, "", "/read/local?page=2");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    expect(useLocalReaderSessionStore.getState().session).not.toBeNull();
    expect(mockSession.dispose).not.toHaveBeenCalled();

    window.history.replaceState(null, "", "/");
    const replaceStateSpy = vi.spyOn(window.history, "replaceState");
    act(() => {
      window.dispatchEvent(new PopStateEvent("popstate"));
    });

    expect(mockSession.api.cancelEpochBelow).toHaveBeenCalledTimes(1);
    expect(mockSession.api.closeArchive).toHaveBeenCalledTimes(1);
    expect(frame0.bitmap.close).toHaveBeenCalledTimes(1);
    expect(clearAllTextures).toHaveBeenCalledTimes(1);
    expect(mockSession.dispose).toHaveBeenCalledTimes(1);
    expect(useLocalReaderSessionStore.getState().session).toBeNull();
    expect(replaceStateSpy).not.toHaveBeenCalled();
    unmount();

    replaceStateSpy.mockRestore();
    window.history.replaceState(null, "", "/read/local");
    const errorClearTextures = vi.fn();
    const errorFallbackSession = createMockCoordinatorSession();
    renderWithSession({}, () => errorFallbackSession.handle);
    await waitFor(() => {
      expect(errorFallbackSession.api.requestVisiblePages).toHaveBeenCalled();
    });
    act(() => {
      getLatestCanvasProps().onFatalError?.(
        "WEBGL_INIT_FAILED",
        "再初期化失敗",
      );
      getLatestCanvasProps().onRendererReady?.({
        deletePageTexture: vi.fn(),
        clearAllTextures: errorClearTextures,
        setCameraTransform: vi.fn(),
      });
    });
    expect(useLocalReaderSessionStore.getState().session).not.toBeNull();

    window.history.replaceState(null, "", "/");
    act(() => {
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    expect(errorClearTextures).toHaveBeenCalledTimes(1);
    expect(useLocalReaderSessionStore.getState().session).toBeNull();
  });

  it("pushState経由で/read/localへ遷移後のhandleClose()がwindow.history.back()で二重'/'を作らずTR-10のreplace('/')も割り込まないこと (AC-RD-08)", async () => {
    const deletePageTexture = vi.fn();
    const clearAllTextures = vi.fn();
    const mockSession = createMockCoordinatorSession();
    const file = new File(["zip-bytes"], "push-history.cbz", {
      type: "application/x-cbz",
    });

    window.history.replaceState(null, "", "/");
    window.history.pushState({ exLibrisCanGoBackFrom: "/" }, "", "/read/local");
    useLocalReaderSessionStore.getState().openLocalFile(file);

    render(
      <ServiceProvider createCoordinatorSession={() => mockSession.handle}>
        <RouterProvider>
          <ReaderPage />
        </RouterProvider>
      </ServiceProvider>,
    );

    act(() => {
      getLatestCanvasProps().onRendererReady?.({
        deletePageTexture,
        clearAllTextures,
        setCameraTransform: vi.fn(),
      });
    });

    await waitFor(() => {
      expect(mockSession.api.openArchive).toHaveBeenCalledTimes(1);
    });

    const historyBackSpy = vi.spyOn(window.history, "back");
    const replaceStateSpy = vi.spyOn(window.history, "replaceState");
    const pushStateSpy = vi.spyOn(window.history, "pushState");
    const popstatePromise = new Promise<void>((resolve) => {
      window.addEventListener("popstate", () => resolve(), { once: true });
    });

    act(() => {
      getLatestHudProps().onClose();
    });

    expect(historyBackSpy).toHaveBeenCalledTimes(1);
    expect(replaceStateSpy).not.toHaveBeenCalled();
    expect(pushStateSpy).not.toHaveBeenCalled();
    expect(useLocalReaderSessionStore.getState().session).toBeNull();

    await act(async () => {
      await popstatePromise;
    });

    expect(window.location.pathname).toBe("/");
    expect(replaceStateSpy).not.toHaveBeenCalled();
    expect(mockSession.api.closeArchive).toHaveBeenCalledTimes(1);
    expect(mockSession.dispose).toHaveBeenCalledTimes(1);
  });

  it("popstateで親ルーターがReaderPageのpopstateリスナー発火前にReaderPageをアンマウントした場合でもセッションとリソースが解放されること (R1-15)", async () => {
    const deletePageTexture = vi.fn();
    const clearAllTextures = vi.fn();
    const frame0 = createReadyFrame(0, 1);
    const mockSession = createMockCoordinatorSession({
      requestVisiblePages: vi.fn(
        async (
          pageIndices: readonly number[],
          _prefetch: readonly number[],
          epoch: number,
        ) => {
          if (pageIndices[0] === 0) return [frame0];
          return pageIndices.map((index) => createReadyFrame(index, epoch));
        },
      ),
    });

    const file = new File(["zip-bytes"], "parent-unmount-popstate.cbz", {
      type: "application/x-cbz",
    });
    window.history.replaceState(null, "", "/");

    function ParentRouteHost() {
      const [isReaderActive, setIsReaderActive] = useState(false);

      useEffect(() => {
        const handleParentPopState = () => {
          if (window.location.pathname !== "/read/local") {
            flushSync(() => {
              setIsReaderActive(false);
            });
          }
        };
        window.addEventListener("popstate", handleParentPopState);
        return () => {
          window.removeEventListener("popstate", handleParentPopState);
        };
      }, []);

      return isReaderActive ? (
        <ReaderPage />
      ) : (
        <button
          type="button"
          data-testid="open-reader-stub"
          onClick={() => {
            useLocalReaderSessionStore.getState().openLocalFile(file);
            window.history.pushState(
              { exLibrisCanGoBackFrom: "/" },
              "",
              "/read/local",
            );
            setIsReaderActive(true);
          }}
        >
          bookshelf
        </button>
      );
    }

    render(
      <ServiceProvider createCoordinatorSession={() => mockSession.handle}>
        <RouterProvider>
          <ParentRouteHost />
        </RouterProvider>
      </ServiceProvider>,
    );

    fireEvent.click(screen.getByTestId("open-reader-stub"));

    act(() => {
      getLatestCanvasProps().onRendererReady?.({
        deletePageTexture,
        clearAllTextures,
        setCameraTransform: vi.fn(),
      });
    });

    await waitFor(() => {
      expect(getLatestCanvasProps().slots).toEqual([
        { slot: { pageIndex: 0, position: "center" }, frame: frame0 },
      ]);
    });

    expect(useLocalReaderSessionStore.getState().session).not.toBeNull();

    const popstatePromise = new Promise<void>((resolve) => {
      window.addEventListener("popstate", () => resolve(), { once: true });
    });

    await act(async () => {
      window.history.back();
      await popstatePromise;
    });

    expect(screen.getByTestId("open-reader-stub")).toBeVisible();
    expect(window.location.pathname).toBe("/");
    expect(mockSession.api.cancelEpochBelow).toHaveBeenCalledTimes(1);
    expect(mockSession.api.closeArchive).toHaveBeenCalledTimes(1);
    expect(frame0.bitmap.close).toHaveBeenCalledTimes(1);
    expect(clearAllTextures).toHaveBeenCalled();
    expect(mockSession.dispose).toHaveBeenCalledTimes(1);
    expect(useLocalReaderSessionStore.getState().session).toBeNull();
  });

  it("zipIndexCacheヒット時はcachedEntriesをopenArchiveへ渡してputせず、ミス時はputで保存し診断ログへfromIndexCacheを記録すること (AC-ENG-11)", async () => {
    const cachedEntries = createSampleZipEntries(2);
    const file = new File(["zip-bytes"], "cached-vol01.cbz", {
      type: "application/x-cbz",
    });
    const expectedCacheKey = `local:${file.name}:${file.size}`;

    const hitRepo = createMockZipIndexCacheRepo({
      get: vi.fn(async () => cachedEntries),
    });
    const hitSession = createMockCoordinatorSession({
      openArchive: vi.fn(async () => ({
        pageCount: cachedEntries.length,
        entries: cachedEntries,
        fromIndexCache: true,
      })),
    });

    const { unmount: unmountHit } = renderWithSession(
      {},
      () => hitSession.handle,
      file,
      hitRepo,
    );

    await waitFor(() => {
      expect(getLatestCanvasProps().slots).toEqual([
        {
          slot: { pageIndex: 0, position: "center" },
          frame: expect.objectContaining({ status: "ready", pageIndex: 0 }),
        },
      ]);
    });

    expect(hitRepo.get).toHaveBeenCalledWith(expectedCacheKey);
    expect(hitSession.api.openArchive).toHaveBeenCalledWith(
      expect.objectContaining({ indexCacheKey: expectedCacheKey }),
      cachedEntries,
      1,
    );
    expect(hitRepo.put).not.toHaveBeenCalled();
    expect(diagnosticLogger.getEntries()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          level: "info",
          scope: "reader",
          detail: expect.stringContaining("fromIndexCache=true"),
        }),
      ]),
    );
    unmountHit();

    diagnosticLogger.clear();
    const missEntries = createSampleZipEntries(3);
    const missRepo = createMockZipIndexCacheRepo({
      get: vi.fn(async () => null),
    });
    const missSession = createMockCoordinatorSession({
      openArchive: vi.fn(async () => ({
        pageCount: missEntries.length,
        entries: missEntries,
        fromIndexCache: false,
      })),
    });

    renderWithSession({}, () => missSession.handle, file, missRepo);

    await waitFor(() => {
      expect(missRepo.put).toHaveBeenCalledWith(expectedCacheKey, missEntries);
    });
    expect(missSession.api.openArchive).toHaveBeenCalledWith(
      expect.objectContaining({ indexCacheKey: expectedCacheKey }),
      null,
      1,
    );
    expect(diagnosticLogger.getEntries()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          level: "info",
          scope: "reader",
          detail: expect.stringContaining("fromIndexCache=false"),
        }),
      ]),
    );
  });

  it("zipIndexCacheのget例外・put例外時はwarnログのみ記録して通常オープン・ページ閲覧を透過継続すること (AC-ENG-11)", async () => {
    const file = new File(["zip-bytes"], "cache-error.cbz", {
      type: "application/x-cbz",
    });
    const entries = createSampleZipEntries(2);
    const unhandledRejections: unknown[] = [];
    const onUnhandled = (reason: unknown) => {
      unhandledRejections.push(reason);
    };
    process.on("unhandledRejection", onUnhandled);

    try {
      const errorRepo = createMockZipIndexCacheRepo({
        get: vi.fn(async () => {
          throw new Error("indexeddb get failed");
        }),
        put: vi.fn(async () => {
          throw "indexeddb put string failure";
        }),
      });
      const mockSession = createMockCoordinatorSession({
        openArchive: vi.fn(async () => ({
          pageCount: entries.length,
          entries,
          fromIndexCache: false,
        })),
      });

      renderWithSession({}, () => mockSession.handle, file, errorRepo);

      await waitFor(() => {
        expect(getLatestCanvasProps().slots).toEqual([
          {
            slot: { pageIndex: 0, position: "center" },
            frame: expect.objectContaining({ status: "ready", pageIndex: 0 }),
          },
        ]);
      });
      await act(async () => {
        await flushMicrotasks();
      });

      expect(mockSession.api.openArchive).toHaveBeenCalledWith(
        expect.objectContaining({ rawFileName: "cache-error.cbz" }),
        null,
        1,
      );
      expect(errorViewSpy).not.toHaveBeenCalled();
      expect(unhandledRejections).toEqual([]);
      expect(diagnosticLogger.getEntries()).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            level: "warn",
            scope: "reader",
            detail: expect.stringContaining("indexeddb get failed"),
          }),
          expect.objectContaining({
            level: "warn",
            scope: "reader",
            detail: expect.stringContaining("indexeddb put string failure"),
          }),
        ]),
      );
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
  });

  it("zipIndexCache.get待機中にTR-08終了またはアンマウントされた場合は後続のopenArchiveやwarn記録を行わないこと", async () => {
    const file = new File(["zip-bytes"], "cache-race.cbz", {
      type: "application/x-cbz",
    });

    const getDeferred1 = createDeferred<readonly ZipPageEntry[] | null>();
    const repo1 = createMockZipIndexCacheRepo({
      get: vi.fn(() => getDeferred1.promise),
    });
    const session1 = createMockCoordinatorSession();
    const registeredExit: { current: (() => void) | null } = { current: null };

    const { unmount: unmountRace1 } = renderWithSession(
      {
        onRegisterExit: (fn) => {
          registeredExit.current = fn;
        },
      },
      () => session1.handle,
      file,
      repo1,
    );

    await waitFor(() => {
      expect(repo1.get).toHaveBeenCalledTimes(1);
    });
    act(() => {
      registeredExit.current?.();
    });

    await act(async () => {
      getDeferred1.resolve(createSampleZipEntries(2));
      await flushMicrotasks();
    });

    expect(session1.api.openArchive).not.toHaveBeenCalled();
    expect(repo1.put).not.toHaveBeenCalled();
    unmountRace1();

    window.history.replaceState(null, "", "/read/local");
    diagnosticLogger.clear();
    errorViewSpy.mockClear();
    const getDeferred2 = createDeferred<readonly ZipPageEntry[] | null>();
    const repo2 = createMockZipIndexCacheRepo({
      get: vi.fn(() => getDeferred2.promise),
    });
    const session2 = createMockCoordinatorSession();

    const { unmount } = renderWithSession(
      {},
      () => session2.handle,
      file,
      repo2,
    );
    await waitFor(() => {
      expect(repo2.get).toHaveBeenCalledTimes(1);
    });
    unmount();

    await act(async () => {
      getDeferred2.reject(new Error("late cache failure"));
      await flushMicrotasks();
    });

    expect(session2.api.openArchive).not.toHaveBeenCalled();
    expect(errorViewSpy).not.toHaveBeenCalled();
    expect(diagnosticLogger.getEntries()).toEqual([]);
  });

  it("デフォルトServiceProvider(DexieZipIndexCacheRepository)経由の2回目オープンで保存済み目次がopenArchiveへ引き渡されること (AC-ENG-11)", async () => {
    const file = new File(["dexie-roundtrip"], "dexie-0rtt.cbz", {
      type: "application/x-cbz",
    });
    const entries = createSampleZipEntries(2);

    const session1 = createMockCoordinatorSession({
      openArchive: vi.fn(async () => ({
        pageCount: entries.length,
        entries,
        fromIndexCache: false,
      })),
    });

    const { unmount: unmount1 } = renderWithSession(
      {},
      () => session1.handle,
      file,
    );

    await waitFor(() => {
      expect(getLatestCanvasProps().slots).toEqual([
        {
          slot: { pageIndex: 0, position: "center" },
          frame: expect.objectContaining({ status: "ready", pageIndex: 0 }),
        },
      ]);
    });
    unmount1();

    const session2 = createMockCoordinatorSession({
      openArchive: vi.fn(async (_source, cached) => ({
        pageCount: cached?.length ?? 0,
        entries: cached ?? [],
        fromIndexCache: cached !== null,
      })),
    });

    renderWithSession({}, () => session2.handle, file);

    await waitFor(() => {
      expect(getLatestCanvasProps().slots).toEqual([
        {
          slot: { pageIndex: 0, position: "center" },
          frame: expect.objectContaining({ status: "ready", pageIndex: 0 }),
        },
      ]);
    });
    expect(session2.api.openArchive).toHaveBeenCalledWith(
      expect.objectContaining({
        indexCacheKey: `local:${file.name}:${file.size}`,
      }),
      entries,
      1,
    );
  });

  it("buildSpreadPrefetchTargets(+1..+20,-1..-2)が常時{visiblePageIndices}と共に渡され、1ページ時・L1全ヒット時に正しく連携すること (AC-RD-05, AC-RD-12)", async () => {
    setWindowSize(375, 667);
    const mockSession30 = createMockCoordinatorSession({
      openArchive: vi.fn(async () => ({
        pageCount: 30,
        entries: [],
        fromIndexCache: false,
      })),
      requestVisiblePages: vi.fn(async (pageIndices, _prefetch, epoch) => {
        if (pageIndices.length === 1) {
          return [createReadyFrame(pageIndices[0], epoch)];
        }
        return [];
      }),
    });

    const { unmount: unmount30 } = renderWithSession(
      {},
      () => mockSession30.handle,
    );

    await waitFor(() => {
      expect(mockSession30.api.requestVisiblePages).toHaveBeenCalledTimes(2);
    });
    expect(mockSession30.api.requestVisiblePages).toHaveBeenNthCalledWith(
      1,
      [0],
      Array.from({ length: 20 }, (_, i) => i + 1),
      1,
      { visiblePageIndices: [0] },
    );
    expect(mockSession30.api.requestVisiblePages).toHaveBeenNthCalledWith(
      2,
      [1, 2],
      [],
      1,
      { visiblePageIndices: [0] },
    );
    enableGestureFakeTimers();

    for (const targetPage of [1, 2, 3]) {
      act(() => {
        getLatestHudProps().onNextPage();
      });
      await advanceSlideAnimation();
      await act(async () => {
        await flushMicrotasks();
      });
      expect(getLatestHudProps().currentPageIndex).toBe(targetPage);
    }

    const expectedAtPage3 = [
      ...Array.from({ length: 20 }, (_, i) => i + 4),
      2,
      1,
    ];
    expect(mockSession30.api.requestVisiblePages).toHaveBeenCalledWith(
      [3],
      expectedAtPage3,
      4,
      { visiblePageIndices: [3] },
    );
    unmount30();
    vi.useRealTimers();

    const frame0 = createReadyFrame(0, 1);
    const frame1 = createReadyFrame(1, 1);
    const frame2 = createReadyFrame(2, 1);
    const frame3 = createReadyFrame(3, 2);

    const hitSession = createMockCoordinatorSession({
      openArchive: vi.fn(async () => ({
        pageCount: 4,
        entries: [],
        fromIndexCache: false,
      })),
      requestVisiblePages: vi.fn(async (pageIndices) => {
        if (pageIndices.length === 1 && pageIndices[0] === 0) return [frame0];
        if (pageIndices.length === 2 && pageIndices[0] === 1) {
          return [frame1, frame2];
        }
        if (pageIndices.length === 1 && pageIndices[0] === 3) return [frame3];
        return [];
      }),
    });

    const { unmount: unmountHit } = renderWithSession(
      {},
      () => hitSession.handle,
    );
    await waitFor(() => {
      expect(hitSession.api.requestVisiblePages).toHaveBeenCalledTimes(2);
    });
    await act(async () => {
      await flushMicrotasks();
    });
    enableGestureFakeTimers();

    act(() => {
      getLatestHudProps().onNextPage();
    });
    await advanceSlideAnimation();
    await act(async () => {
      await flushMicrotasks();
    });
    expect(hitSession.api.requestVisiblePages).toHaveBeenNthCalledWith(
      3,
      [3],
      [2, 3, 0],
      2,
      { visiblePageIndices: [1] },
    );

    act(() => {
      getLatestHudProps().onNextPage();
    });
    await advanceSlideAnimation();
    await act(async () => {
      await flushMicrotasks();
    });
    expect(getLatestCanvasProps().slots).toEqual([
      { slot: { pageIndex: 2, position: "center" }, frame: frame2 },
    ]);
    expect(hitSession.api.requestVisiblePages).toHaveBeenNthCalledWith(
      4,
      [],
      [3, 1, 0],
      3,
      { visiblePageIndices: [2] },
    );
    unmountHit();
    vi.useRealTimers();

    // 1ページL1ヒット時はRPCを呼ばない
    const spyCachedFrame = createReadyFrame(0, 1);
    vi.spyOn(L1PageCache.prototype, "get").mockReturnValueOnce(spyCachedFrame);
    const mockSingleHitSession = createMockCoordinatorSession({
      openArchive: vi.fn(async () => ({
        pageCount: 1,
        entries: [],
        fromIndexCache: false,
      })),
    });
    renderWithSession({}, () => mockSingleHitSession.handle);
    await waitFor(() => {
      expect(getLatestCanvasProps().slots).toEqual([
        { slot: { pageIndex: 0, position: "center" }, frame: spyCachedFrame },
      ]);
    });
    expect(mockSingleHitSession.api.requestVisiblePages).not.toHaveBeenCalled();
  });

  it("近傍バッチの部分エラーおよびRPC非中断reject時にL1へ全対象ページのエラーを格納し遷移時に表示すること (AC-RD-07)", async () => {
    setWindowSize(375, 667);
    const frame0 = createReadyFrame(0, 1);
    const batchFailSession = createMockCoordinatorSession({
      openArchive: vi.fn(async () => ({
        pageCount: 4,
        entries: [],
        fromIndexCache: false,
      })),
      requestVisiblePages: vi.fn(
        async (
          pageIndices: readonly number[],
          _prefetch: readonly number[],
          epoch: number,
        ) => {
          if (pageIndices.length === 1 && pageIndices[0] === 0) return [frame0];
          if (pageIndices.length === 2 && pageIndices[0] === 1) {
            throw new ZipArchiveError(
              "READ_ERROR",
              "neighbor batch read error",
            );
          }
          return pageIndices.map((idx) => createReadyFrame(idx, epoch));
        },
      ),
    });

    const { unmount } = renderWithSession({}, () => batchFailSession.handle);

    await waitFor(() => {
      expect(batchFailSession.api.requestVisiblePages).toHaveBeenCalledTimes(2);
    });
    await act(async () => {
      await flushMicrotasks();
    });

    expect(diagnosticLogger.getEntries()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          level: "error",
          scope: "reader",
          detail: "READ_ERROR: page 2",
        }),
        expect.objectContaining({
          level: "error",
          scope: "reader",
          detail: "READ_ERROR: page 3",
        }),
      ]),
    );

    enableGestureFakeTimers();
    act(() => {
      getLatestHudProps().onNextPage();
    });
    await advanceSlideAnimation();
    await act(async () => {
      await flushMicrotasks();
    });
    expect(getLatestErrorViewProps()).toEqual({
      mode: "page",
      slotPosition: "center",
      message:
        "ファイルの読み込みに失敗しました（アクセス権限またはストレージ状態を確認してください）",
      errorCode: "READ_ERROR",
    });

    act(() => {
      getLatestHudProps().onNextPage();
    });
    await advanceSlideAnimation();
    await act(async () => {
      await flushMicrotasks();
    });
    expect(getLatestErrorViewProps()).toEqual({
      mode: "page",
      slotPosition: "center",
      message:
        "ファイルの読み込みに失敗しました（アクセス権限またはストレージ状態を確認してください）",
      errorCode: "READ_ERROR",
    });
    unmount();
    vi.useRealTimers();

    diagnosticLogger.clear();
    errorViewSpy.mockClear();
    const partialSession = createMockCoordinatorSession({
      openArchive: vi.fn(async () => ({
        pageCount: 4,
        entries: [],
        fromIndexCache: false,
      })),
      requestVisiblePages: vi.fn(
        async (
          pageIndices: readonly number[],
          _prefetch: readonly number[],
          epoch: number,
        ) => {
          if (pageIndices.length === 1 && pageIndices[0] === 0) return [frame0];
          if (pageIndices.length === 2 && pageIndices[0] === 1) {
            return [
              createReadyFrame(1, epoch),
              createErrorFrame(2, epoch, "DECODE_FAILED"),
            ];
          }
          return pageIndices.map((idx) => createReadyFrame(idx, epoch));
        },
      ),
    });
    const { unmount: unmountPartial } = renderWithSession(
      {},
      () => partialSession.handle,
    );
    await waitFor(() => {
      expect(partialSession.api.requestVisiblePages).toHaveBeenCalledTimes(2);
    });
    await act(async () => {
      await flushMicrotasks();
    });

    enableGestureFakeTimers();
    act(() => {
      getLatestHudProps().onNextPage();
    });
    await advanceSlideAnimation();
    await act(async () => {
      await flushMicrotasks();
    });
    expect(getLatestCanvasProps().slots).toEqual([
      {
        slot: { pageIndex: 1, position: "center" },
        frame: expect.objectContaining({ status: "ready", pageIndex: 1 }),
      },
    ]);
    expect(errorViewSpy).not.toHaveBeenCalled();

    act(() => {
      getLatestHudProps().onNextPage();
    });
    await advanceSlideAnimation();
    await act(async () => {
      await flushMicrotasks();
    });
    expect(getLatestErrorViewProps()).toEqual({
      mode: "page",
      slotPosition: "center",
      message: "ページの画像デコードに失敗しました",
      errorCode: "DECODE_FAILED",
    });
    unmountPartial();
    vi.useRealTimers();
  });

  it("リーダー既定設定読込・手動変更先行保護・リセット・保存(成功/失敗/アンマウント)とHUD連携が仕様通り動作すること (AC-RD-13, AC-RD-25)", async () => {
    // 1. 非ブロッキング読込成功・手動変更上書き保護・変更/リセット/保存/エラー
    const defaultsDeferred = createDeferred<ReaderDefaultSettingsBundle>();
    const saveDeferred = createDeferred<ReaderSettings>();
    const settingsRepo1 = createMockReaderSettingsRepo({
      getDefaultSettingsBundle: vi.fn(() => defaultsDeferred.promise),
      saveDefaultSettings: vi.fn(() => saveDeferred.promise),
    });
    const session1 = createMockCoordinatorSession();

    const { unmount: unmount1 } = renderWithSession(
      {},
      () => session1.handle,
      undefined,
      undefined,
      undefined,
      settingsRepo1,
    );

    // openArchive は getDefaultSettingsBundle 完了を待たずに開始される
    await waitFor(() => {
      expect(session1.api.openArchive).toHaveBeenCalledTimes(1);
    });
    expect(getLatestCanvasProps().shaderParams).toEqual(
      DEFAULT_SHADER_CORRECTION_PARAMS,
    );

    // 読込完了前にユーザーがシートを開いてスライダー変更した場合、後から届いたデフォルト値で上書きしない
    expect(
      screen.getByTestId("reader-interaction-surface"),
    ).not.toHaveAttribute("inert");
    act(() => {
      getLatestHudProps().onOpenShaderSheet?.();
    });
    expect(getLatestHudProps().isOpen).toBe(false);
    expect(getLatestShaderSheetProps().isOpen).toBe(true);
    expect(screen.getByTestId("reader-interaction-surface")).toHaveAttribute(
      "inert",
    );
    expect(getLatestShaderSheetProps().saveStatus).toBe("idle");

    const manualParams: ShaderCorrectionParams = {
      sharpness: 0.5,
      whitePoint: 0.9,
      blackPoint: 0.05,
      gamma: 0.8,
    };
    act(() => {
      getLatestShaderSheetProps().onChangeShaderParams(manualParams);
    });
    expect(getLatestCanvasProps().shaderParams).toEqual(manualParams);
    expect(getLatestHudProps().shaderModified).toBe(true);

    await act(async () => {
      defaultsDeferred.resolve(
        createSettingsBundle({
          ...DEFAULT_READER_SETTINGS,
          shader: {
            sharpness: 0.1,
            whitePoint: 0.99,
            blackPoint: 0.01,
            gamma: 1.2,
          },
        }),
      );
      await flushMicrotasks();
    });
    expect(getLatestCanvasProps().shaderParams).toEqual(manualParams);

    // リセットでニュートラルへ戻り shaderModified が false になる
    act(() => {
      getLatestShaderSheetProps().onReset();
    });
    expect(getLatestCanvasProps().shaderParams).toEqual(
      DEFAULT_SHADER_CORRECTION_PARAMS,
    );
    expect(getLatestHudProps().shaderModified).toBe(false);
    expect(getLatestShaderSheetProps().saveStatus).toBe("idle");

    // 再度変更し「全体既定に保存」成功で正規化反映＋savedステータス・settingsSource="default"
    act(() => {
      getLatestShaderSheetProps().onChangeShaderParams({
        sharpness: 0.3,
        whitePoint: 0.94,
        blackPoint: 0.04,
        gamma: 0.9,
      });
    });
    act(() => {
      void getLatestShaderSheetProps().onSaveDefault();
    });
    await act(async () => {
      saveDeferred.resolve({
        ...DEFAULT_READER_SETTINGS,
        shader: {
          sharpness: 0.304,
          whitePoint: 0.94,
          blackPoint: 0.04,
          gamma: 0.9,
        },
      });
      await flushMicrotasks();
    });
    expect(settingsRepo1.saveDefaultSettings).toHaveBeenCalledWith({
      ...DEFAULT_READER_SETTINGS,
      shader: {
        sharpness: 0.3,
        whitePoint: 0.94,
        blackPoint: 0.04,
        gamma: 0.9,
      },
    });
    expect(getLatestCanvasProps().shaderParams).toEqual({
      sharpness: 0.3,
      whitePoint: 0.94,
      blackPoint: 0.04,
      gamma: 0.9,
    });
    expect(getLatestShaderSheetProps().saveStatus).toBe("saved");
    expect(getLatestShaderSheetProps().saveStatusMessage).toBeNull();
    expect(getLatestShaderSheetProps().settingsSource).toBe("default");

    // 再度シートを開くと saveStatus が idle へリセットされ、閉じるで false になる
    act(() => {
      getLatestShaderSheetProps().onClose();
    });
    expect(getLatestShaderSheetProps().isOpen).toBe(false);
    expect(
      screen.getByTestId("reader-interaction-surface"),
    ).not.toHaveAttribute("inert");
    act(() => {
      getLatestHudProps().onOpenShaderSheet?.();
    });
    expect(getLatestShaderSheetProps().isOpen).toBe(true);
    expect(screen.getByTestId("reader-interaction-surface")).toHaveAttribute(
      "inert",
    );
    expect(getLatestShaderSheetProps().saveStatus).toBe("idle");

    // 全体既定保存失敗時は警告ログ記録＋errorステータス
    const saveErrorDeferred = createDeferred<ReaderSettings>();
    vi.mocked(settingsRepo1.saveDefaultSettings).mockImplementationOnce(
      () => saveErrorDeferred.promise,
    );
    act(() => {
      void getLatestShaderSheetProps().onSaveDefault();
    });
    await act(async () => {
      saveErrorDeferred.reject(new Error("save failed"));
      await flushMicrotasks();
    });
    expect(getLatestShaderSheetProps().saveStatus).toBe("error");
    expect(getLatestShaderSheetProps().saveStatusMessage).toBeNull();
    expect(diagnosticLogger.getEntries()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          level: "warn",
          scope: "reader",
          detail: expect.stringContaining("save failed"),
        }),
      ]),
    );
    unmount1();

    // 2. getDefaultSettings 正常適用（未操作時）および保存待機中アンマウントの安全ガード
    diagnosticLogger.clear();
    const customDefaults: ReaderSettings = {
      ...DEFAULT_READER_SETTINGS,
      shader: {
        sharpness: 0.4,
        whitePoint: 0.92,
        blackPoint: 0.06,
        gamma: 0.85,
      },
    };
    const pendingSaveAfterUnmountSuccess = createDeferred<ReaderSettings>();
    const settingsRepo2 = createMockReaderSettingsRepo({
      getDefaultSettingsBundle: vi.fn(async () =>
        createSettingsBundle(customDefaults),
      ),
      saveDefaultSettings: vi.fn(() => pendingSaveAfterUnmountSuccess.promise),
    });
    const session2 = createMockCoordinatorSession();
    const { unmount: unmount2 } = renderWithSession(
      {},
      () => session2.handle,
      undefined,
      undefined,
      undefined,
      settingsRepo2,
    );
    await waitFor(() => {
      expect(getLatestCanvasProps().shaderParams).toEqual(
        customDefaults.shader,
      );
      expect(getLatestHudProps().shaderModified).toBe(true);
      expect(getLatestShaderSheetProps().settingsSource).toBe("default");
    });
    act(() => {
      void getLatestShaderSheetProps().onSaveDefault();
    });
    unmount2();
    await act(async () => {
      pendingSaveAfterUnmountSuccess.resolve(customDefaults);
      await flushMicrotasks();
    });

    // saveDefaultSettings reject 前のアンマウント時（warn 記録せずクラッシュしない）
    diagnosticLogger.clear();
    const pendingSaveAfterUnmountReject = createDeferred<ReaderSettings>();
    const settingsRepo3 = createMockReaderSettingsRepo({
      saveDefaultSettings: vi.fn(() => pendingSaveAfterUnmountReject.promise),
    });
    const session3 = createMockCoordinatorSession();
    const { unmount: unmount3 } = renderWithSession(
      {},
      () => session3.handle,
      undefined,
      undefined,
      undefined,
      settingsRepo3,
    );
    await waitFor(() => {
      expect(session3.api.openArchive).toHaveBeenCalledTimes(1);
    });
    diagnosticLogger.clear();
    act(() => {
      void getLatestShaderSheetProps().onSaveDefault();
    });
    unmount3();
    await act(async () => {
      pendingSaveAfterUnmountReject.reject(new Error("unmounted save err"));
      await flushMicrotasks();
    });
    expect(diagnosticLogger.getEntries()).toEqual([]);

    // 3. getDefaultSettingsBundle 失敗時（稼働中は warn＋システム初期値維持、アンマウント後は無記録）
    const failActiveDeferred = createDeferred<ReaderDefaultSettingsBundle>();
    const settingsRepo4 = createMockReaderSettingsRepo({
      getDefaultSettingsBundle: vi.fn(() => failActiveDeferred.promise),
    });
    const session4 = createMockCoordinatorSession();
    const { unmount: unmount4 } = renderWithSession(
      {},
      () => session4.handle,
      undefined,
      undefined,
      undefined,
      settingsRepo4,
    );
    await act(async () => {
      failActiveDeferred.reject("settings read failed");
      await flushMicrotasks();
    });
    expect(getLatestCanvasProps().shaderParams).toEqual(
      DEFAULT_SHADER_CORRECTION_PARAMS,
    );
    expect(getLatestShaderSheetProps().settingsSource).toBe("system");
    expect(diagnosticLogger.getEntries()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          level: "warn",
          scope: "reader",
          detail: expect.stringContaining("settings read failed"),
        }),
      ]),
    );
    unmount4();

    diagnosticLogger.clear();
    const staleSettingsDeferred = createDeferred<ReaderDefaultSettingsBundle>();
    const settingsRepo5 = createMockReaderSettingsRepo({
      getDefaultSettingsBundle: vi.fn(() => staleSettingsDeferred.promise),
    });
    const session5 = createMockCoordinatorSession();
    const { unmount: unmount5 } = renderWithSession(
      {},
      () => session5.handle,
      undefined,
      undefined,
      undefined,
      settingsRepo5,
    );
    await waitFor(() => {
      expect(settingsRepo5.getDefaultSettingsBundle).toHaveBeenCalledTimes(1);
    });
    unmount5();
    diagnosticLogger.clear();
    await act(async () => {
      staleSettingsDeferred.reject(new Error("late settings reject"));
      await flushMicrotasks();
    });
    expect(diagnosticLogger.getEntries()).toEqual([]);
  });

  it("getDefaultSettingsBundle()保留中にopenArchive完了およびページ遷移(epochRef更新)が発生しても未手動操作時は解決後に適用され、TR-08終了後や別セッション切替後の遅延解決は適用されないこと (R1-01)", async () => {
    setWindowSize(375, 667);

    // 1. getDefaultSettingsBundle() 保留中に openArchive 完了 -> ページ遷移(epoch=1 -> 2)後も未手動操作なら適用される
    const defaultsDeferred1 = createDeferred<ReaderDefaultSettingsBundle>();
    const settingsRepo1 = createMockReaderSettingsRepo({
      getDefaultSettingsBundle: vi.fn(() => defaultsDeferred1.promise),
    });
    const session1 = createMockCoordinatorSession({
      openArchive: vi.fn(async () => ({
        pageCount: 4,
        entries: [],
        fromIndexCache: false,
      })),
    });

    const { unmount: unmount1 } = renderWithSession(
      {},
      () => session1.handle,
      new File(["r1-01-a"], "r1-01-a.cbz"),
      undefined,
      undefined,
      settingsRepo1,
    );

    await waitFor(() => {
      expect(getLatestCanvasProps().slots).toEqual([
        {
          slot: { pageIndex: 0, position: "center" },
          frame: expect.objectContaining({ status: "ready", pageIndex: 0 }),
        },
      ]);
    });
    expect(getLatestCanvasProps().shaderParams).toEqual(
      DEFAULT_SHADER_CORRECTION_PARAMS,
    );
    enableGestureFakeTimers();

    // ページ遷移で epochRef を 1 -> 2 へ進める
    act(() => {
      getLatestHudProps().onNextPage();
    });
    await advanceSlideAnimation();
    await act(async () => {
      await flushMicrotasks();
    });
    expect(getLatestHudProps().currentPageIndex).toBe(1);
    expect(session1.api.cancelEpochBelow).toHaveBeenCalledWith(2);

    const savedDefaults1: ReaderSettings = {
      ...DEFAULT_READER_SETTINGS,
      shader: {
        sharpness: 0.55,
        whitePoint: 0.91,
        blackPoint: 0.07,
        gamma: 0.85,
      },
    };
    await act(async () => {
      defaultsDeferred1.resolve(createSettingsBundle(savedDefaults1));
      await flushMicrotasks();
    });

    expect(getLatestCanvasProps().shaderParams).toEqual(savedDefaults1.shader);
    expect(getLatestHudProps().shaderModified).toBe(true);
    unmount1();
    vi.useRealTimers();

    // 2. TR-08 (onClose) でセッション終了後の遅延 resolve / reject は適用も警告ログ記録も行わない
    window.history.replaceState(null, "", "/read/local");
    diagnosticLogger.clear();
    const defaultsDeferred2 = createDeferred<ReaderDefaultSettingsBundle>();
    const settingsRepo2 = createMockReaderSettingsRepo({
      getDefaultSettingsBundle: vi.fn(() => defaultsDeferred2.promise),
    });
    const session2 = createMockCoordinatorSession();
    const { unmount: unmount2 } = renderWithSession(
      {},
      () => session2.handle,
      new File(["r1-01-b"], "r1-01-b.cbz"),
      undefined,
      undefined,
      settingsRepo2,
    );

    await waitFor(() => {
      expect(settingsRepo2.getDefaultSettingsBundle).toHaveBeenCalledTimes(1);
    });
    const canvasCallCountBeforeClose = canvasSpy.mock.calls.length;
    act(() => {
      getLatestHudProps().onClose();
    });
    expect(useLocalReaderSessionStore.getState().session).toBeNull();

    await act(async () => {
      defaultsDeferred2.resolve(
        createSettingsBundle({
          ...DEFAULT_READER_SETTINGS,
          shader: {
            sharpness: 0.9,
            whitePoint: 0.85,
            blackPoint: 0.15,
            gamma: 0.7,
          },
        }),
      );
      await flushMicrotasks();
    });
    expect(canvasSpy.mock.calls.length).toBe(canvasCallCountBeforeClose);
    unmount2();

    window.history.replaceState(null, "", "/read/local");
    diagnosticLogger.clear();
    const defaultsRejectDeferred =
      createDeferred<ReaderDefaultSettingsBundle>();
    const settingsRepoReject = createMockReaderSettingsRepo({
      getDefaultSettingsBundle: vi.fn(() => defaultsRejectDeferred.promise),
    });
    const sessionReject = createMockCoordinatorSession();
    const { unmount: unmountReject } = renderWithSession(
      {},
      () => sessionReject.handle,
      new File(["r1-01-c"], "r1-01-c.cbz"),
      undefined,
      undefined,
      settingsRepoReject,
    );
    await waitFor(() => {
      expect(settingsRepoReject.getDefaultSettingsBundle).toHaveBeenCalledTimes(
        1,
      );
    });
    act(() => {
      getLatestHudProps().onClose();
    });
    diagnosticLogger.clear();
    await act(async () => {
      defaultsRejectDeferred.reject(new Error("after TR-08 reject"));
      await flushMicrotasks();
    });
    expect(diagnosticLogger.getEntries()).toEqual([]);
    unmountReject();

    // 3. セッション A 終了→別セッション B へ切替後にセッション A の保留結果が遅延解決しても上書きしない
    window.history.replaceState(null, "", "/read/local");
    const staleSessionADeferred = createDeferred<ReaderDefaultSettingsBundle>();
    const sessionBDeferred = createDeferred<ReaderDefaultSettingsBundle>();
    let getCallCount = 0;
    const switchSettingsRepo = createMockReaderSettingsRepo({
      getDefaultSettingsBundle: vi.fn(() => {
        getCallCount += 1;
        return getCallCount === 1
          ? staleSessionADeferred.promise
          : sessionBDeferred.promise;
      }),
    });
    const sessionA = createMockCoordinatorSession();
    const sessionB = createMockCoordinatorSession();
    let sessionCallCount = 0;

    function SessionSwitchHost() {
      const { route, navigate } = useRouter();
      return route.name === "reader-local" ? (
        <ReaderPage />
      ) : (
        <button
          type="button"
          data-testid="open-session-b"
          onClick={() => {
            useLocalReaderSessionStore
              .getState()
              .openLocalFile(new File(["b"], "session-b.cbz"));
            navigate("/read/local");
          }}
        >
          open-b
        </button>
      );
    }

    useLocalReaderSessionStore
      .getState()
      .openLocalFile(new File(["a"], "session-a.cbz"));
    render(
      <ServiceProvider
        createCoordinatorSession={() => {
          sessionCallCount += 1;
          return sessionCallCount === 1 ? sessionA.handle : sessionB.handle;
        }}
        readingProgressRepo={createMockReadingProgressRepo()}
        readerSettingsRepo={switchSettingsRepo}
      >
        <RouterProvider initialPath="/read/local">
          <SessionSwitchHost />
        </RouterProvider>
      </ServiceProvider>,
    );

    await waitFor(() => {
      expect(sessionA.api.openArchive).toHaveBeenCalledTimes(1);
    });
    act(() => {
      getLatestHudProps().onClose();
    });
    await waitFor(() => {
      expect(screen.getByTestId("open-session-b")).toBeVisible();
    });

    fireEvent.click(screen.getByTestId("open-session-b"));
    await waitFor(() => {
      expect(sessionB.api.openArchive).toHaveBeenCalledTimes(1);
    });
    expect(getLatestCanvasProps().shaderParams).toEqual(
      DEFAULT_SHADER_CORRECTION_PARAMS,
    );

    // セッション A の古い結果が遅れて解決してもセッション B へ適用されない
    await act(async () => {
      staleSessionADeferred.resolve(
        createSettingsBundle({
          ...DEFAULT_READER_SETTINGS,
          shader: {
            sharpness: 0.95,
            whitePoint: 0.82,
            blackPoint: 0.2,
            gamma: 0.65,
          },
        }),
      );
      await flushMicrotasks();
    });
    expect(getLatestCanvasProps().shaderParams).toEqual(
      DEFAULT_SHADER_CORRECTION_PARAMS,
    );
    expect(getLatestHudProps().shaderModified).toBe(false);

    // セッション B 自身のデフォルト解決は正常に適用される
    const sessionBDefaults: ReaderSettings = {
      ...DEFAULT_READER_SETTINGS,
      shader: {
        sharpness: 0.25,
        whitePoint: 0.96,
        blackPoint: 0.02,
        gamma: 0.95,
      },
    };
    await act(async () => {
      sessionBDeferred.resolve(createSettingsBundle(sessionBDefaults));
      await flushMicrotasks();
    });
    expect(getLatestCanvasProps().shaderParams).toEqual(
      sessionBDefaults.shader,
    );
    expect(getLatestHudProps().shaderModified).toBe(true);
  });

  it("優先度2戻る制御・致命的エラー時のシート閉鎖・inputフォーカス/シート表示中のキーボード競合保護が動作すること (AC-RD-13)", async () => {
    setWindowSize(375, 667);
    const mockSession = createMockCoordinatorSession();
    const registeredExit: { current: (() => void) | null } = { current: null };

    // 1. HTMLInputElement フォーカス中の ArrowLeft/ArrowRight 保護検証用に一時 input を描画
    hudSpy.mockImplementation((props) => {
      if (!props.isOpen) return null;
      return (
        <input type="range" data-testid="mock-seek-input" />
      ) as unknown as ReactElement;
    });

    const { unmount: unmountNormal } = renderWithSession(
      {
        onRegisterExit: (fn) => {
          registeredExit.current = fn;
        },
      },
      () => mockSession.handle,
    );

    await waitFor(() => {
      expect(getLatestCanvasProps().slots).toHaveLength(1);
    });
    enableGestureFakeTimers();

    // HUD を開いて input フォーカス時の ArrowLeft でページ送り・preventDefault が起きないこと
    fireEvent.click(screen.getByTestId("reader-interaction-surface"), {
      clientX: 180,
    });
    await advanceTapDelay();
    vi.useRealTimers();
    expect(getLatestHudProps().isOpen).toBe(true);
    const mockInput = screen.getByTestId("mock-seek-input");
    const inputArrowEvent = new KeyboardEvent("keydown", {
      key: "ArrowLeft",
      bubbles: true,
      cancelable: true,
    });
    mockInput.dispatchEvent(inputArrowEvent);
    expect(inputArrowEvent.defaultPrevented).toBe(false);
    expect(getLatestHudProps().currentPageIndex).toBe(0);

    // 画質補正シートを開く（HUD閉鎖・シート表示）
    act(() => {
      getLatestHudProps().onOpenShaderSheet?.();
    });
    expect(getLatestShaderSheetProps().isOpen).toBe(true);

    // シート表示中は ArrowLeft / ArrowRight でページ送りしない
    act(() => {
      fireEvent.keyDown(window, { key: "ArrowLeft" });
      fireEvent.keyDown(window, { key: "ArrowRight" });
    });
    expect(getLatestHudProps().currentPageIndex).toBe(0);

    // 優先度 2 (Escape): シートのみ閉鎖し SCR-03 に留まる
    act(() => {
      fireEvent.keyDown(window, { key: "Escape" });
    });
    expect(getLatestShaderSheetProps().isOpen).toBe(false);
    expect(window.location.pathname).toBe("/read/local");
    expect(useLocalReaderSessionStore.getState().session).not.toBeNull();
    expect(mockSession.dispose).not.toHaveBeenCalled();

    // 優先度 2 (Android backButton -> onRegisterExit): シート再表示中に呼ぶとシートのみ閉鎖
    act(() => {
      getLatestHudProps().onOpenShaderSheet?.();
    });
    expect(getLatestShaderSheetProps().isOpen).toBe(true);
    act(() => {
      registeredExit.current?.();
    });
    expect(getLatestShaderSheetProps().isOpen).toBe(false);
    expect(window.location.pathname).toBe("/read/local");

    // 優先度 3: シート閉鎖状態での onRegisterExit で TR-08 終了
    act(() => {
      registeredExit.current?.();
    });
    expect(window.location.pathname).toBe("/");
    expect(mockSession.dispose).toHaveBeenCalledTimes(1);
    unmountNormal();

    // 2. アーカイブエラー発生時は開いていたシート/HUDを閉鎖し Escape が TR-08 (優先度3) になること
    window.history.replaceState(null, "", "/read/local");
    const openErrorDeferred = createDeferred<OpenArchiveResult>();
    const failArchiveSession = createMockCoordinatorSession({
      openArchive: vi.fn(() => openErrorDeferred.promise),
    });
    const { unmount: unmountArchiveErr } = renderWithSession(
      {},
      () => failArchiveSession.handle,
    );
    await waitFor(() => {
      expect(failArchiveSession.api.openArchive).toHaveBeenCalledTimes(1);
    });
    act(() => {
      getLatestHudProps().onOpenShaderSheet?.();
    });
    expect(getLatestShaderSheetProps().isOpen).toBe(true);

    await act(async () => {
      openErrorDeferred.reject(new ZipArchiveError("CORRUPT_ZIP", "corrupt"));
      await flushMicrotasks();
    });
    expect(getLatestShaderSheetProps().isOpen).toBe(false);
    expect(getLatestHudProps().isOpen).toBe(false);

    act(() => {
      fireEvent.keyDown(window, { key: "Escape" });
    });
    expect(window.location.pathname).toBe("/");
    unmountArchiveErr();

    // 3. WebGL致命的エラー発生時も開いていたシート/HUDを閉鎖し onRegisterExit が TR-08 になること
    window.history.replaceState(null, "", "/read/local");
    const webglErrExit: { current: (() => void) | null } = { current: null };
    const webglErrSession = createMockCoordinatorSession();
    renderWithSession(
      {
        onRegisterExit: (fn) => {
          webglErrExit.current = fn;
        },
      },
      () => webglErrSession.handle,
    );
    await waitFor(() => {
      expect(webglErrSession.api.openArchive).toHaveBeenCalledTimes(1);
    });
    act(() => {
      getLatestHudProps().onOpenShaderSheet?.();
    });
    expect(getLatestShaderSheetProps().isOpen).toBe(true);

    act(() => {
      getLatestCanvasProps().onFatalError?.(
        "WEBGL_INIT_FAILED",
        "context fatal",
      );
    });
    expect(getLatestShaderSheetProps().isOpen).toBe(false);
    expect(getLatestHudProps().isOpen).toBe(false);

    act(() => {
      webglErrExit.current?.();
    });
    expect(window.location.pathname).toBe("/");
  });

  it("シークバー確定ジャンプ(onCommitSeek)でspreadHistoryをクリアしつつspreadPageOffsetを維持して新Epoch描画し、操作不可時はガードすること (AC-RD-14)", async () => {
    setWindowSize(1280, 800);
    const setCameraTransform = vi.fn();
    const pendingOpen = createDeferred<OpenArchiveResult>();
    const mockSession = createMockCoordinatorSession({
      openArchive: vi.fn(() => pendingOpen.promise),
    });

    renderWithSession({}, () => mockSession.handle);

    // isOpening 中は onCommitSeek がガードされる
    act(() => {
      getLatestHudProps().onCommitSeek?.(3);
    });
    expect(getLatestHudProps().currentPageIndex).toBe(0);
    expect(mockSession.api.cancelEpochBelow).not.toHaveBeenCalled();

    await act(async () => {
      pendingOpen.resolve({
        pageCount: 8,
        entries: [],
        fromIndexCache: false,
      });
      await flushMicrotasks();
    });
    await waitFor(() => {
      expect(getLatestCanvasProps().slots).toHaveLength(1);
    });
    act(() => {
      getLatestCanvasProps().onRendererReady?.({
        deletePageTexture: vi.fn(),
        clearAllTextures: vi.fn(),
        setCameraTransform,
      });
    });
    enableGestureFakeTimers();

    // 1ページずらし ON、かつ 0 -> 2 -> 4 へ進めて spreadHistory を積む
    await act(async () => {
      getLatestHudProps().onToggleSpreadPageOffset?.();
      await flushMicrotasks();
    });
    expect(getLatestHudProps().spreadPageOffset).toBe(1);
    act(() => {
      getLatestHudProps().onNextPage(); // 0 -> 2
    });
    await advanceSlideAnimation();
    await act(async () => {
      await flushMicrotasks();
    });
    act(() => {
      getLatestHudProps().onNextPage(); // 2 -> 4 (history: [0, 2])
    });
    await advanceSlideAnimation();
    await act(async () => {
      await flushMicrotasks();
    });
    expect(getLatestHudProps().currentPageIndex).toBe(4);

    // シークで 3 へジャンプ（spreadPageOffset=1維持、spreadHistoryクリア、新epochで[3,4]描画＋scene原子的渡し）
    setCameraTransform.mockClear();
    const cancelCountBeforeSeek =
      mockSession.api.cancelEpochBelow.mock.calls.length;
    await act(async () => {
      getLatestHudProps().onCommitSeek?.(3);
      await flushMicrotasks();
    });
    expect(getLatestHudProps().currentPageIndex).toBe(3);
    expect(getLatestHudProps().spreadPageOffset).toBe(1);
    expect(getLatestHudProps().pageIndicatorText).toBe("4-5 / 8");
    expect(setCameraTransform).toHaveBeenCalledWith(
      DEFAULT_CAMERA_TRANSFORM,
      expect.objectContaining({
        currentSlots: [
          expect.objectContaining({
            slot: { pageIndex: 4, position: "left" },
          }),
          expect.objectContaining({
            slot: { pageIndex: 3, position: "right" },
          }),
        ],
      }),
    );
    expect(mockSession.api.cancelEpochBelow).toHaveBeenCalledTimes(
      cancelCountBeforeSeek + 1,
    );

    // シークで履歴クリアされたため onPrevPage は computePreviousAnchorIndex(3, "spread", 1) -> 1 へ戻る
    act(() => {
      getLatestHudProps().onPrevPage();
    });
    await advanceSlideAnimation();
    await act(async () => {
      await flushMicrotasks();
    });
    expect(getLatestHudProps().currentPageIndex).toBe(1);
    vi.useRealTimers();
  });

  it("readingProgress自動レジュームでreading/completed双方・1頁本ずらし正規化・取得失敗フォールバック・レース中止を正しく処理すること (AC-RD-15)", async () => {
    setWindowSize(1280, 800);

    // 1. readStatus="reading", currentPageIndex=3, spreadPageOffset=1 の復元
    const savedReading: ReadingProgressRecord = {
      targetKey: "local:resume-reading.cbz:9",
      volumeId: null,
      currentPageIndex: 3,
      totalPageCount: 8,
      readStatus: "reading",
      spreadPageOffset: 1,
      lastReadAt: 1000,
      updatedAt: 1000,
    };
    const progressRepo1 = createMockReadingProgressRepo({
      get: vi.fn(async () => savedReading),
    });
    const session1 = createMockCoordinatorSession({
      openArchive: vi.fn(async () => ({
        pageCount: 8,
        entries: [],
        fromIndexCache: false,
      })),
    });
    const file1 = new File(["123456789"], "resume-reading.cbz", {
      type: "application/x-cbz",
    });

    const { unmount: unmount1 } = renderWithSession(
      {},
      () => session1.handle,
      file1,
      undefined,
      progressRepo1,
    );
    await waitFor(() => {
      expect(getLatestCanvasProps().slots).toEqual([
        {
          slot: { pageIndex: 4, position: "left" },
          frame: expect.objectContaining({ pageIndex: 4 }),
        },
        {
          slot: { pageIndex: 3, position: "right" },
          frame: expect.objectContaining({ pageIndex: 3 }),
        },
      ]);
    });
    expect(progressRepo1.get).toHaveBeenCalledWith(
      "local:resume-reading.cbz:9",
    );
    expect(getLatestHudProps().currentPageIndex).toBe(3);
    expect(getLatestHudProps().spreadPageOffset).toBe(1);
    unmount1();

    // 2. readStatus="completed" でも保存ページから忠実にレジュームし、範囲外はクランプする
    const savedCompleted: ReadingProgressRecord = {
      targetKey: "local:resume-completed.cbz:9",
      volumeId: null,
      currentPageIndex: 5,
      totalPageCount: 6,
      readStatus: "completed",
      spreadPageOffset: 0,
      lastReadAt: 2000,
      updatedAt: 2000,
    };
    const progressRepo2 = createMockReadingProgressRepo({
      get: vi.fn(async () => savedCompleted),
    });
    const session2 = createMockCoordinatorSession({
      openArchive: vi.fn(async () => ({
        pageCount: 6,
        entries: [],
        fromIndexCache: false,
      })),
    });
    const { unmount: unmount2 } = renderWithSession(
      {},
      () => session2.handle,
      new File(["123456789"], "resume-completed.cbz"),
      undefined,
      progressRepo2,
    );
    await waitFor(() => {
      expect(getLatestHudProps().currentPageIndex).toBe(5);
      expect(getLatestHudProps().spreadPageOffset).toBe(0);
    });
    unmount2();

    // 3. 1ページ本(pageCount=1)では保存済み spreadPageOffset=1 を 0 へ正規化し、ページも 0 へクランプする
    const savedOnePage: ReadingProgressRecord = {
      targetKey: "local:one-page.cbz:3",
      volumeId: null,
      currentPageIndex: 5,
      totalPageCount: 6,
      readStatus: "reading",
      spreadPageOffset: 1,
      lastReadAt: 2000,
      updatedAt: 2000,
    };
    const progressRepo3 = createMockReadingProgressRepo({
      get: vi.fn(async () => savedOnePage),
    });
    const session3 = createMockCoordinatorSession({
      openArchive: vi.fn(async () => ({
        pageCount: 1,
        entries: [],
        fromIndexCache: false,
      })),
    });
    const { unmount: unmount3 } = renderWithSession(
      {},
      () => session3.handle,
      new File(["one"], "one-page.cbz"),
      undefined,
      progressRepo3,
    );
    await waitFor(() => {
      expect(getLatestCanvasProps().slots).toHaveLength(1);
    });
    expect(getLatestHudProps().currentPageIndex).toBe(0);
    expect(getLatestHudProps().spreadPageOffset).toBe(0);
    unmount3();

    // 4. readingProgressRepo.get 失敗時は warn ログのみ記録して 0 ページから開く
    diagnosticLogger.clear();
    const progressRepo4 = createMockReadingProgressRepo({
      get: vi.fn(async () => {
        throw new Error("progress read error");
      }),
    });
    const session4 = createMockCoordinatorSession();
    const { unmount: unmount4 } = renderWithSession(
      {},
      () => session4.handle,
      undefined,
      undefined,
      progressRepo4,
    );
    await waitFor(() => {
      expect(getLatestCanvasProps().slots).toHaveLength(1);
    });
    expect(getLatestHudProps().currentPageIndex).toBe(0);
    expect(diagnosticLogger.getEntries()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          level: "warn",
          scope: "reader",
          detail: expect.stringContaining("progress read error"),
        }),
      ]),
    );
    unmount4();

    // 5. openArchive 完了後・readingProgressRepo.get 待機中にアンマウントされた場合は loadPageWindow や warn を行わない
    const progressDeferred = createDeferred<ReadingProgressRecord | null>();
    const progressRepo5 = createMockReadingProgressRepo({
      get: vi.fn(() => progressDeferred.promise),
    });
    const session5 = createMockCoordinatorSession();
    const { unmount: unmount5 } = renderWithSession(
      {},
      () => session5.handle,
      undefined,
      undefined,
      progressRepo5,
    );
    await waitFor(() => {
      expect(session5.api.openArchive).toHaveBeenCalledTimes(1);
    });
    diagnosticLogger.clear();
    unmount5();
    await act(async () => {
      progressDeferred.reject(new Error("late progress err"));
      await flushMicrotasks();
    });
    expect(session5.api.requestVisiblePages).not.toHaveBeenCalled();
    expect(diagnosticLogger.getEntries()).toEqual([]);
  });

  it("寸法確定ベースのreadStatus判定と全保存トリガー(確定/移動/ずらし/TR-08/popstate/pagehide/visibilitychange)およびDexie往復復元が動作すること (AC-RD-15)", async () => {
    setWindowSize(1280, 800);

    // 1. 4ページ見開きで、ページ2..3の寸法確定前は "reading"、両頁非横長確定後のみ "completed" になること
    const page23Deferred = createDeferred<DecodedPageFrame[]>();
    const putCalls: Array<{
      readonly currentPageIndex: number;
      readonly readStatus: string;
      readonly spreadPageOffset: number;
    }> = [];
    const progressRepo1 = createMockReadingProgressRepo({
      put: vi.fn(async (input) => {
        putCalls.push({
          currentPageIndex: input.currentPageIndex,
          readStatus: input.readStatus,
          spreadPageOffset: input.spreadPageOffset,
        });
      }),
    });
    const session1 = createMockCoordinatorSession({
      openArchive: vi.fn(async () => ({
        pageCount: 4,
        entries: [],
        fromIndexCache: false,
      })),
      requestVisiblePages: vi.fn((pageIndices, _prefetch, epoch) => {
        if (pageIndices.includes(2) && epoch > 1) {
          return page23Deferred.promise;
        }
        return Promise.resolve(
          pageIndices.map((idx: number) =>
            createReadyFrame(idx, epoch, createFakeBitmap(800, 1200)),
          ),
        );
      }),
    });

    const { unmount: unmount1 } = renderWithSession(
      {},
      () => session1.handle,
      new File(["book"], "status-check.cbz"),
      undefined,
      progressRepo1,
    );

    await waitFor(() => {
      expect(putCalls).toHaveLength(1);
    });
    expect(putCalls[0]).toEqual({
      currentPageIndex: 0,
      readStatus: "reading",
      spreadPageOffset: 0,
    });

    // シークで 2 へジャンプした直後（2,3の寸法未確定）は "reading" で保存され早期 completed にならない
    act(() => {
      getLatestHudProps().onCommitSeek?.(2);
    });
    expect(putCalls.at(-1)).toEqual({
      currentPageIndex: 2,
      readStatus: "reading",
      spreadPageOffset: 0,
    });

    // 片方(3)が横長だった場合（または未確定）は "reading" のまま、両方縦長確定で "completed"
    await act(async () => {
      page23Deferred.resolve([
        createReadyFrame(2, 2, createFakeBitmap(800, 1200)),
        createReadyFrame(3, 2, createFakeBitmap(800, 1200)),
      ]);
      await flushMicrotasks();
    });
    expect(putCalls.at(-1)).toEqual({
      currentPageIndex: 2,
      readStatus: "completed",
      spreadPageOffset: 0,
    });

    // 横長ページを含む場合は 2スロットにならないため base のみ基準で "reading" になる
    await act(async () => {
      getLatestHudProps().onCommitSeek?.(1);
      await flushMicrotasks();
    });
    expect(putCalls.at(-1)).toEqual({
      currentPageIndex: 1,
      readStatus: "reading",
      spreadPageOffset: 0,
    });

    // pagehide および visibilitychange(hidden) で保存し、visible では保存しない
    const countBeforeVisibility = putCalls.length;
    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "visible",
    });
    document.dispatchEvent(new Event("visibilitychange"));
    expect(putCalls).toHaveLength(countBeforeVisibility);

    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "hidden",
    });
    document.dispatchEvent(new Event("visibilitychange"));
    expect(putCalls).toHaveLength(countBeforeVisibility + 1);

    window.dispatchEvent(new Event("pagehide"));
    expect(putCalls).toHaveLength(countBeforeVisibility + 2);

    Object.defineProperty(document, "visibilityState", {
      configurable: true,
      value: "visible",
    });

    // 1ページずらし直後・TR-08終了時（releaseResources / clearSession より先）に保存されること
    const countBeforeOffset = putCalls.length;
    await act(async () => {
      getLatestHudProps().onToggleSpreadPageOffset?.();
      await flushMicrotasks();
    });
    expect(putCalls.length).toBeGreaterThanOrEqual(countBeforeOffset + 1);
    expect(putCalls.at(-1)?.spreadPageOffset).toBe(1);

    const countBeforeClose = putCalls.length;
    act(() => {
      getLatestHudProps().onClose();
    });
    expect(putCalls).toHaveLength(countBeforeClose + 1);
    expect(progressRepo1.put).toHaveBeenLastCalledWith(
      expect.objectContaining({
        targetKey: "local:status-check.cbz:4",
        volumeId: null,
        spreadPageOffset: 1,
      }),
    );
    unmount1();

    // 2. 横長ベースページ(0が横長、1が縦長、totalPages=2, offset=1) で dims.width <= dims.height false 側を検証
    const landscapeBasePutCalls: string[] = [];
    const progressRepoLandscape = createMockReadingProgressRepo({
      put: vi.fn(async (input) => {
        landscapeBasePutCalls.push(input.readStatus);
      }),
    });
    const sessionLandscape = createMockCoordinatorSession({
      openArchive: vi.fn(async () => ({
        pageCount: 2,
        entries: [],
        fromIndexCache: false,
      })),
      requestVisiblePages: vi.fn(async (pageIndices, _prefetch, epoch) =>
        pageIndices.map((idx: number) =>
          createReadyFrame(
            idx,
            epoch,
            idx === 0
              ? createFakeBitmap(1600, 1000)
              : createFakeBitmap(800, 1200),
          ),
        ),
      ),
    });
    const { unmount: unmountLandscape } = renderWithSession(
      {},
      () => sessionLandscape.handle,
      new File(["ls"], "landscape-base.cbz"),
      undefined,
      progressRepoLandscape,
    );
    await waitFor(() => {
      expect(landscapeBasePutCalls.length).toBeGreaterThanOrEqual(1);
    });
    await act(async () => {
      getLatestHudProps().onToggleSpreadPageOffset?.();
      await flushMicrotasks();
    });
    expect(landscapeBasePutCalls.at(-1)).toBe("reading");
    unmountLandscape();

    // 2b. ベース縦長・次頁横長 (2=800x1200, 3=1600x1000, totalPages=4) および 次頁のみ未確定時も "reading" になること
    const nextLandscapePutCalls: string[] = [];
    const page3Deferred = createDeferred<DecodedPageFrame[]>();
    const progressRepoNextLandscape = createMockReadingProgressRepo({
      put: vi.fn(async (input) => {
        nextLandscapePutCalls.push(input.readStatus);
      }),
    });
    const sessionNextLandscape = createMockCoordinatorSession({
      openArchive: vi.fn(async () => ({
        pageCount: 4,
        entries: [],
        fromIndexCache: false,
      })),
      requestVisiblePages: vi.fn((pageIndices, _prefetch, epoch) => {
        if (pageIndices.length === 1 && pageIndices[0] === 3) {
          return page3Deferred.promise;
        }
        return Promise.resolve(
          pageIndices.map((idx: number) =>
            createReadyFrame(idx, epoch, createFakeBitmap(800, 1200)),
          ),
        );
      }),
    });
    const { unmount: unmountNextLandscape } = renderWithSession(
      {},
      () => sessionNextLandscape.handle,
      new File(["nls"], "next-landscape.cbz"),
      undefined,
      progressRepoNextLandscape,
    );
    await waitFor(() => {
      expect(
        sessionNextLandscape.api.requestVisiblePages,
      ).toHaveBeenCalledTimes(2);
    });
    await act(async () => {
      await flushMicrotasks();
    });
    // ページ2は近傍取得済み縦長、ページ3は未確定の状態で2へシーク -> nextDims undefined のため "reading"
    act(() => {
      getLatestHudProps().onCommitSeek?.(2);
    });
    expect(nextLandscapePutCalls.at(-1)).toBe("reading");

    // ページ3が横長(1600x1000)で解決 -> nextDims.width > height のため "reading" 維持
    await act(async () => {
      page3Deferred.resolve([
        createReadyFrame(3, 2, createFakeBitmap(1600, 1000)),
      ]);
      await flushMicrotasks();
    });
    expect(nextLandscapePutCalls.at(-1)).toBe("reading");
    unmountNextLandscape();

    // 3. put 失敗時警告ログ記録、および popstate / 離脱時は clearSession 前に保存、opening中は保存スキップ
    diagnosticLogger.clear();
    window.history.replaceState(null, "", "/read/local");
    const putFailDeferred = createDeferred<OpenArchiveResult>();
    const progressRepoFail = createMockReadingProgressRepo({
      put: vi.fn(async () => {
        throw new Error("progress write failed");
      }),
    });
    const failSession = createMockCoordinatorSession({
      openArchive: vi.fn(() => putFailDeferred.promise),
    });
    const { unmount: unmountFail } = renderWithSession(
      {},
      () => failSession.handle,
      new File(["pf"], "put-fail.cbz"),
      undefined,
      progressRepoFail,
    );
    // isOpening 中は pagehide / TR-08 で put を呼ばない
    window.dispatchEvent(new Event("pagehide"));
    expect(progressRepoFail.put).not.toHaveBeenCalled();

    await act(async () => {
      putFailDeferred.resolve({
        pageCount: 3,
        entries: [],
        fromIndexCache: false,
      });
      await flushMicrotasks();
    });
    expect(diagnosticLogger.getEntries()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          level: "warn",
          scope: "reader",
          detail: expect.stringContaining("progress write failed"),
        }),
      ]),
    );
    // popstate 離脱でも保存実行
    const putCallsBeforePop = vi.mocked(progressRepoFail.put).mock.calls.length;
    window.history.replaceState(null, "", "/");
    act(() => {
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    expect(vi.mocked(progressRepoFail.put).mock.calls.length).toBe(
      putCallsBeforePop + 1,
    );
    unmountFail();

    // 4. デフォルト Dexie ServiceProvider 往復: ページ2 + spreadPageOffset=1 で終了し再オープン時に自動レジューム
    window.history.replaceState(null, "", "/read/local");
    const roundtripFile = new File(["dexie-resume"], "dexie-resume.cbz", {
      type: "application/x-cbz",
    });
    let sessionCallCount = 0;
    const roundtripSession1 = createMockCoordinatorSession({
      openArchive: vi.fn(async () => ({
        pageCount: 6,
        entries: [],
        fromIndexCache: false,
      })),
    });
    const roundtripSession2 = createMockCoordinatorSession({
      openArchive: vi.fn(async () => ({
        pageCount: 6,
        entries: [],
        fromIndexCache: false,
      })),
    });

    function DexieRoundtripHost() {
      const { route, navigate } = useRouter();
      return route.name === "reader-local" ? (
        <ReaderPage />
      ) : (
        <button
          type="button"
          data-testid="reopen-roundtrip"
          onClick={() => {
            useLocalReaderSessionStore.getState().openLocalFile(roundtripFile);
            navigate("/read/local");
          }}
        >
          reopen
        </button>
      );
    }

    useLocalReaderSessionStore.getState().openLocalFile(roundtripFile);
    const { unmount: unmountRoundtrip } = render(
      <ServiceProvider
        createCoordinatorSession={() => {
          sessionCallCount += 1;
          return sessionCallCount === 1
            ? roundtripSession1.handle
            : roundtripSession2.handle;
        }}
      >
        <RouterProvider initialPath="/read/local">
          <DexieRoundtripHost />
        </RouterProvider>
      </ServiceProvider>,
    );

    await waitFor(() => {
      expect(getLatestCanvasProps().slots).toHaveLength(1);
    });
    enableGestureFakeTimers();
    act(() => {
      getLatestHudProps().onNextPage(); // 0 -> 1
    });
    await advanceSlideAnimation();
    await act(async () => {
      await flushMicrotasks();
      getLatestHudProps().onToggleSpreadPageOffset?.(); // offset=1, page=2
      await flushMicrotasks();
    });
    expect(getLatestHudProps().currentPageIndex).toBe(2);
    expect(getLatestHudProps().spreadPageOffset).toBe(1);
    vi.useRealTimers();

    // onClose -> "/" へ戻り、同一 ServiceProvider (FIFO 直列化済み DexieReadingProgressRepository) 上で再オープン
    act(() => {
      getLatestHudProps().onClose();
    });
    await waitFor(() => {
      expect(screen.getByTestId("reopen-roundtrip")).toBeVisible();
    });

    // 同 ServiceProvider 上で同じファイルを再オープン -> page=2, offset=1 が自動レジュームされる
    fireEvent.click(screen.getByTestId("reopen-roundtrip"));
    await waitFor(() => {
      expect(getLatestCanvasProps().slots).toHaveLength(2);
      expect(getLatestHudProps().currentPageIndex).toBe(2);
      expect(getLatestHudProps().spreadPageOffset).toBe(1);
    });
    unmountRoundtrip();
    await act(async () => {
      await flushMicrotasks();
    });
  });

  it("zipIndexCache由来(fromIndexCache=true)でCORRUPT_ZIPまたはDECODE_FAILED検知時に1回限り自己修復を実行し、Ready混在解放・テクスチャ消去・キャッシュ削除再解析・再エラー時ループ抑止を行うこと (R1-06)", async () => {
    // 1. CORRUPT_ZIP エラーフレーム検知時の自己修復成功 (単ページ)
    setWindowSize(375, 667);
    const staleEntries1 = createSampleZipEntries(3);
    const freshEntries1 = createSampleZipEntries(3);
    const file1 = new File(["repair-corrupt"], "repair-corrupt.cbz");
    const cacheKey1 = `local:${file1.name}:${file1.size}`;
    const deleteDeferred1 = createDeferred<void>();
    const repairOpenDeferred1 = createDeferred<OpenArchiveResult>();
    const repo1 = createMockZipIndexCacheRepo({
      get: vi.fn(async () => staleEntries1),
      delete: vi.fn(() => deleteDeferred1.promise),
    });

    let openCount1 = 0;
    const session1 = createMockCoordinatorSession({
      openArchive: vi.fn(async () => {
        openCount1 += 1;
        if (openCount1 === 1) {
          return {
            pageCount: staleEntries1.length,
            entries: staleEntries1,
            fromIndexCache: true,
          };
        }
        return repairOpenDeferred1.promise;
      }),
      requestVisiblePages: vi.fn(async (pageIndices, _prefetch, epoch) => {
        if (epoch === 1) {
          return pageIndices.map((idx: number) =>
            createErrorFrame(idx, epoch, "CORRUPT_ZIP", "stale lfh offset"),
          );
        }
        return pageIndices.map((idx: number) => createReadyFrame(idx, epoch));
      }),
    });

    const { unmount: unmount1 } = renderWithSession(
      {},
      () => session1.handle,
      file1,
      repo1,
    );

    await waitFor(() => {
      expect(repo1.delete).toHaveBeenCalledWith(cacheKey1);
    });
    // 同期リセット・ローディング復帰・warn 記録・旧 epoch 破棄を確認
    expect(session1.api.cancelEpochBelow).toHaveBeenCalledWith(2);
    expect(screen.getByTestId("reader-loading")).toBeVisible();
    expect(errorViewSpy).not.toHaveBeenCalled();
    expect(diagnosticLogger.getEntries()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          level: "warn",
          scope: "reader",
          detail: expect.stringContaining("CORRUPT_ZIP"),
        }),
      ]),
    );

    await act(async () => {
      deleteDeferred1.resolve();
      await flushMicrotasks();
    });
    expect(session1.api.openArchive).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ indexCacheKey: cacheKey1 }),
      null,
      2,
    );

    await act(async () => {
      repairOpenDeferred1.resolve({
        pageCount: freshEntries1.length,
        entries: freshEntries1,
        fromIndexCache: false,
      });
      await flushMicrotasks();
    });

    await waitFor(() => {
      expect(getLatestCanvasProps().slots).toEqual([
        {
          slot: { pageIndex: 0, position: "center" },
          frame: expect.objectContaining({ status: "ready", pageIndex: 0 }),
        },
      ]);
    });
    expect(repo1.put).toHaveBeenCalledWith(cacheKey1, freshEntries1);
    expect(errorViewSpy).not.toHaveBeenCalled();
    unmount1();

    // 2. DECODE_FAILED エラーフレーム(見開き Ready 混在)で L1・同バッチReady・テクスチャ全解放、および修復後再エラー時ループ抑止
    setWindowSize(1280, 800);
    diagnosticLogger.clear();
    errorViewSpy.mockClear();
    const clearAllTextures = vi.fn();
    const deletePageTexture = vi.fn();
    const page0Bitmap = createFakeBitmap(800, 1200);
    const mixedReadyBitmap = createFakeBitmap(800, 1200);
    const staleEntries2 = createSampleZipEntries(4);
    const freshEntries2 = createSampleZipEntries(4);
    const file2 = new File(["repair-decode"], "repair-decode.cbz");
    const cacheKey2 = `local:${file2.name}:${file2.size}`;
    const repo2 = createMockZipIndexCacheRepo({
      get: vi.fn(async () => staleEntries2),
    });
    const progressPutCalls2: number[] = [];
    const progressRepo2 = createMockReadingProgressRepo({
      put: vi.fn(async (input) => {
        progressPutCalls2.push(input.currentPageIndex);
      }),
    });

    let openCount2 = 0;
    const session2 = createMockCoordinatorSession({
      openArchive: vi.fn(async () => {
        openCount2 += 1;
        return openCount2 === 1
          ? {
              pageCount: staleEntries2.length,
              entries: staleEntries2,
              fromIndexCache: true,
            }
          : {
              pageCount: freshEntries2.length,
              entries: freshEntries2,
              fromIndexCache: false,
            };
      }),
      requestVisiblePages: vi.fn(async (pageIndices, _prefetch, epoch) => {
        if (epoch === 1 && pageIndices.includes(0)) {
          return [createReadyFrame(0, epoch, page0Bitmap)];
        }
        if (epoch === 1 && pageIndices.length === 2 && pageIndices[0] === 1) {
          return [];
        }
        if (epoch === 2) {
          // 1ページ目は Ready、2ページ目は DECODE_FAILED の混在バッチ
          return [
            createReadyFrame(1, epoch, mixedReadyBitmap),
            createErrorFrame(2, epoch, "DECODE_FAILED", "bad compressed slice"),
          ];
        }
        // 修復後 (fromIndexCache=false, epoch=3): 依然として DECODE_FAILED が返っても2回目修復へ入らない
        return pageIndices.map((idx: number) =>
          idx === 2
            ? createErrorFrame(idx, epoch, "DECODE_FAILED", "still corrupt")
            : createReadyFrame(idx, epoch),
        );
      }),
    });

    const { unmount: unmount2 } = renderWithSession(
      {},
      () => session2.handle,
      file2,
      repo2,
      progressRepo2,
    );
    act(() => {
      getLatestCanvasProps().onRendererReady?.({
        deletePageTexture,
        clearAllTextures,
        setCameraTransform: vi.fn(),
      });
    });

    await waitFor(() => {
      expect(getLatestCanvasProps().slots).toEqual([
        {
          slot: { pageIndex: 0, position: "center" },
          frame: expect.objectContaining({ status: "ready", pageIndex: 0 }),
        },
      ]);
    });
    enableGestureFakeTimers();

    const putCallsBeforeMove = progressPutCalls2.length;
    act(() => {
      getLatestHudProps().onNextPage(); // 0 -> [1, 2]
    });
    await advanceSlideAnimation();
    await act(async () => {
      await flushMicrotasks();
    });

    // 同バッチの Ready と L1 内 page0 の両方が close() され、clearAllTextures() も実行済み
    expect(mixedReadyBitmap.close).toHaveBeenCalledTimes(1);
    expect(page0Bitmap.close).toHaveBeenCalledTimes(1);
    expect(clearAllTextures).toHaveBeenCalledTimes(1);
    expect(repo2.delete).toHaveBeenCalledTimes(1);
    expect(repo2.delete).toHaveBeenCalledWith(cacheKey2);
    expect(session2.api.openArchive).toHaveBeenCalledTimes(2);
    expect(session2.api.openArchive).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ indexCacheKey: cacheKey2 }),
      null,
      3,
    );
    expect(repo2.put).toHaveBeenCalledWith(cacheKey2, freshEntries2);

    // 修復後の fromIndexCache=false 実行で再エラー時は2回目の自己修復へ入らず通常の片側エラー表示
    expect(getLatestErrorViewProps()).toEqual({
      mode: "page",
      slotPosition: "left",
      pageNumber: 3,
      message: "ページの画像デコードに失敗しました",
      errorCode: "DECODE_FAILED",
    });
    // 外側の旧 epoch loadPageWindow が完了時保存を実行せず、修復後の再ロード確定時のみ進捗更新される
    expect(progressPutCalls2.slice(putCallsBeforeMove)).toEqual([1, 1]);
    unmount2();
    vi.useRealTimers();

    // 3. requestVisiblePages 例外(ZipArchiveError CORRUPT_ZIP)検知での自己修復、修復後例外のループ抑止、および READ_ERROR 非トリガー検証
    setWindowSize(375, 667);
    errorViewSpy.mockClear();
    const staleEntries3 = createSampleZipEntries(3);
    const freshEntries3 = createSampleZipEntries(3);
    const repo3 = createMockZipIndexCacheRepo({
      get: vi.fn(async () => staleEntries3),
    });
    let openCount3 = 0;
    const session3 = createMockCoordinatorSession({
      openArchive: vi.fn(async () => {
        openCount3 += 1;
        return openCount3 === 1
          ? {
              pageCount: staleEntries3.length,
              entries: staleEntries3,
              fromIndexCache: true,
            }
          : {
              pageCount: freshEntries3.length,
              entries: freshEntries3,
              fromIndexCache: false,
            };
      }),
      requestVisiblePages: vi.fn(async (pageIndices, _prefetch, epoch) => {
        if (epoch === 1) {
          throw new ZipArchiveError("CORRUPT_ZIP", "throw trigger");
        }
        if (pageIndices[0] === 0) {
          throw new ZipArchiveError("DECODE_FAILED", "re-throw after repair");
        }
        return pageIndices.map((idx: number) => createReadyFrame(idx, epoch));
      }),
    });

    const { unmount: unmount3 } = renderWithSession(
      {},
      () => session3.handle,
      new File(["throw-repair"], "throw-repair.cbz"),
      repo3,
    );
    await waitFor(() => {
      expect(errorViewSpy).toHaveBeenCalled();
    });
    expect(repo3.delete).toHaveBeenCalledTimes(1);
    expect(session3.api.openArchive).toHaveBeenCalledTimes(2);
    expect(getLatestErrorViewProps()).toEqual({
      mode: "page",
      slotPosition: "center",
      message: "ページの画像デコードに失敗しました",
      errorCode: "DECODE_FAILED",
    });
    unmount3();

    // fromIndexCache=true でも READ_ERROR フレーム / 例外では自己修復に入らない
    errorViewSpy.mockClear();
    const repo4 = createMockZipIndexCacheRepo({
      get: vi.fn(async () => staleEntries3),
    });
    const session4 = createMockCoordinatorSession({
      openArchive: vi.fn(async () => ({
        pageCount: 2,
        entries: staleEntries3.slice(0, 2),
        fromIndexCache: true,
      })),
      requestVisiblePages: vi.fn(async (pageIndices, _prefetch, epoch) => {
        if (pageIndices[0] === 0) {
          return [createErrorFrame(0, epoch, "READ_ERROR", "io error")];
        }
        throw new ZipArchiveError("READ_ERROR", "io throw");
      }),
    });
    const { unmount: unmount4 } = renderWithSession(
      {},
      () => session4.handle,
      new File(["non-repair"], "non-repair.cbz"),
      repo4,
    );
    await waitFor(() => {
      expect(errorViewSpy).toHaveBeenCalled();
    });
    enableGestureFakeTimers();
    act(() => {
      getLatestHudProps().onNextPage();
    });
    await advanceSlideAnimation();
    await act(async () => {
      await flushMicrotasks();
    });
    expect(repo4.delete).not.toHaveBeenCalled();
    expect(session4.api.openArchive).toHaveBeenCalledTimes(1);
    unmount4();
    vi.useRealTimers();
  });

  it("zipIndexCache自己修復時のdelete失敗続行・ページ数減少クランプ(spreadPageOffset正規化含む)・openArchive失敗/0頁/Abort処理を検証すること (R1-06)", async () => {
    // 1. delete 失敗時は warn のみ記録して再オープン続行、spreadHistory リセット＆ページ数減少クランプ (pageCount=6 -> 2, current=3 -> 1, pageCount > 1 で offset=0維持)
    setWindowSize(1280, 800);
    const stale6 = createSampleZipEntries(6);
    const fresh2 = createSampleZipEntries(2);
    const repoClamp1 = createMockZipIndexCacheRepo({
      get: vi.fn(async () => stale6),
      delete: vi.fn(async () => {
        throw new Error("delete failed");
      }),
    });
    let openCount1 = 0;
    const sessionClamp1 = createMockCoordinatorSession({
      openArchive: vi.fn(async () => {
        openCount1 += 1;
        return openCount1 === 1
          ? { pageCount: 6, entries: stale6, fromIndexCache: true }
          : { pageCount: 2, entries: fresh2, fromIndexCache: false };
      }),
      requestVisiblePages: vi.fn(async (pageIndices, _prefetch, epoch) => {
        if (epoch < 3 && pageIndices.includes(3)) {
          return [];
        }
        if (epoch === 3 && pageIndices.includes(3)) {
          return [
            createErrorFrame(3, epoch, "CORRUPT_ZIP", "stale page 3"),
            createReadyFrame(4, epoch),
          ];
        }
        return pageIndices.map((idx: number) => createReadyFrame(idx, epoch));
      }),
    });

    const { unmount: unmountClamp1 } = renderWithSession(
      {},
      () => sessionClamp1.handle,
      new File(["clamp1"], "clamp1.cbz"),
      repoClamp1,
    );
    await waitFor(() => {
      expect(getLatestCanvasProps().slots).toHaveLength(1);
    });
    enableGestureFakeTimers();

    // 0 -> 1 -> 3 (spreadHistory に [0, 1] を積む) -> epoch=3 で修復発火
    act(() => {
      getLatestHudProps().onNextPage(); // 0 -> 1 (epoch=2)
    });
    await advanceSlideAnimation();
    await act(async () => {
      await flushMicrotasks();
    });
    act(() => {
      getLatestHudProps().onNextPage(); // 1 -> 3 (epoch=3 -> CORRUPT_ZIP 修復 -> epoch=4)
    });
    await advanceSlideAnimation();
    await act(async () => {
      await flushMicrotasks();
    });

    expect(diagnosticLogger.getEntries()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          level: "warn",
          scope: "reader",
          detail: expect.stringContaining("delete failed"),
        }),
      ]),
    );
    expect(getLatestHudProps().totalPages).toBe(2);
    expect(getLatestHudProps().currentPageIndex).toBe(1);

    // spreadHistory がリセットされているため onPrevPage() は computePreviousAnchorIndex(1) -> 0 へ戻る (旧履歴 1 に留まらない)
    act(() => {
      getLatestHudProps().onPrevPage();
    });
    await advanceSlideAnimation();
    await act(async () => {
      await flushMicrotasks();
    });
    expect(getLatestHudProps().currentPageIndex).toBe(0);
    unmountClamp1();
    vi.useRealTimers();

    // 2. 修復後 pageCount === 1 のときは currentPageIndex=0 かつ spreadPageOffset=0 へ正規化されること
    const stale4 = createSampleZipEntries(4);
    const fresh1 = createSampleZipEntries(1);
    const repoClampOnePage = createMockZipIndexCacheRepo({
      get: vi.fn(async () => stale4),
    });
    let openCount2 = 0;
    const sessionClampOnePage = createMockCoordinatorSession({
      openArchive: vi.fn(async () => {
        openCount2 += 1;
        return openCount2 === 1
          ? { pageCount: 4, entries: stale4, fromIndexCache: true }
          : { pageCount: 1, entries: fresh1, fromIndexCache: false };
      }),
      requestVisiblePages: vi.fn(async (pageIndices, _prefetch, epoch) => {
        if (epoch < 3 && pageIndices.includes(2)) {
          return [];
        }
        if (epoch === 3 && pageIndices.includes(2)) {
          return [createErrorFrame(2, epoch, "DECODE_FAILED", "stale")];
        }
        return pageIndices.map((idx: number) => createReadyFrame(idx, epoch));
      }),
    });

    const { unmount: unmountClampOne } = renderWithSession(
      {},
      () => sessionClampOnePage.handle,
      new File(["clamp-one"], "clamp-one.cbz"),
      repoClampOnePage,
    );
    await waitFor(() => {
      expect(getLatestCanvasProps().slots).toHaveLength(1);
    });
    enableGestureFakeTimers();
    await act(async () => {
      getLatestHudProps().onToggleSpreadPageOffset?.(); // offset=1, page=0 (epoch=2)
      await flushMicrotasks();
    });
    expect(getLatestHudProps().spreadPageOffset).toBe(1);
    act(() => {
      getLatestHudProps().onNextPage(); // 0 -> 2 (epoch=3 -> DECODE_FAILED 修復 -> pageCount=1)
    });
    await advanceSlideAnimation();
    await act(async () => {
      await flushMicrotasks();
    });
    expect(getLatestHudProps().totalPages).toBe(1);
    expect(getLatestHudProps().currentPageIndex).toBe(0);
    expect(getLatestHudProps().spreadPageOffset).toBe(0);
    unmountClampOne();
    vi.useRealTimers();

    // 3. 修復時 openArchive が pageCount=0 のとき EMPTY_ARCHIVE エラー画面を表示する
    errorViewSpy.mockClear();
    const repoEmpty = createMockZipIndexCacheRepo({
      get: vi.fn(async () => stale4),
    });
    let openEmptyCount = 0;
    const sessionEmpty = createMockCoordinatorSession({
      openArchive: vi.fn(async () => {
        openEmptyCount += 1;
        return openEmptyCount === 1
          ? { pageCount: 4, entries: stale4, fromIndexCache: true }
          : { pageCount: 0, entries: [], fromIndexCache: false };
      }),
      requestVisiblePages: vi.fn(async (_pages, _pre, epoch) => [
        createErrorFrame(0, epoch, "CORRUPT_ZIP"),
      ]),
    });
    const { unmount: unmountEmpty } = renderWithSession(
      {},
      () => sessionEmpty.handle,
      new File(["empty-repair"], "empty-repair.cbz"),
      repoEmpty,
    );
    await waitFor(() => {
      expect(errorViewSpy).toHaveBeenCalled();
    });
    expect(getLatestErrorViewProps()).toMatchObject({
      mode: "archive",
      errorCode: "EMPTY_ARCHIVE",
    });
    unmountEmpty();

    // 4. 修復時 openArchive が失敗 (CORRUPT_ZIP) したときは reportArchiveError でアーカイブエラー画面を表示する
    errorViewSpy.mockClear();
    const repoFail = createMockZipIndexCacheRepo({
      get: vi.fn(async () => stale4),
    });
    let openFailCount = 0;
    const sessionFail = createMockCoordinatorSession({
      openArchive: vi.fn(async () => {
        openFailCount += 1;
        if (openFailCount === 1) {
          return { pageCount: 4, entries: stale4, fromIndexCache: true };
        }
        throw new ZipArchiveError("CORRUPT_ZIP", "really corrupt");
      }),
      requestVisiblePages: vi.fn(async (_pages, _pre, epoch) => [
        createErrorFrame(0, epoch, "DECODE_FAILED"),
      ]),
    });
    const { unmount: unmountFail } = renderWithSession(
      {},
      () => sessionFail.handle,
      new File(["fail-repair"], "fail-repair.cbz"),
      repoFail,
    );
    await waitFor(() => {
      expect(errorViewSpy).toHaveBeenCalled();
    });
    expect(getLatestErrorViewProps()).toMatchObject({
      mode: "archive",
      errorCode: "CORRUPT_ZIP",
    });
    unmountFail();

    // 5. 修復時 openArchive が AbortError で中断された場合はアーカイブエラー表示を行わない
    errorViewSpy.mockClear();
    const repoAbort = createMockZipIndexCacheRepo({
      get: vi.fn(async () => stale4),
    });
    let openAbortCount = 0;
    const sessionAbort = createMockCoordinatorSession({
      openArchive: vi.fn(async () => {
        openAbortCount += 1;
        if (openAbortCount === 1) {
          return { pageCount: 4, entries: stale4, fromIndexCache: true };
        }
        throw new DOMException("Aborted", "AbortError");
      }),
      requestVisiblePages: vi.fn(async (_pages, _pre, epoch) => [
        createErrorFrame(0, epoch, "CORRUPT_ZIP"),
      ]),
    });
    const { unmount: unmountAbort } = renderWithSession(
      {},
      () => sessionAbort.handle,
      new File(["abort-repair"], "abort-repair.cbz"),
      repoAbort,
    );
    await waitFor(() => {
      expect(sessionAbort.api.openArchive).toHaveBeenCalledTimes(2);
    });
    await act(async () => {
      await flushMicrotasks();
    });
    expect(errorViewSpy).not.toHaveBeenCalled();
    unmountAbort();
  });

  it("zipIndexCache自己修復のdelete待機中または再openArchive待機中にTR-08終了・アンマウントされた場合は後続処理を安全に中断すること (R1-06)", async () => {
    const staleEntries = createSampleZipEntries(3);

    // 1. delete 解決前に TR-08 (onClose) 終了 -> 再 openArchive を呼ばない
    const deleteDeferred1 = createDeferred<void>();
    const repo1 = createMockZipIndexCacheRepo({
      get: vi.fn(async () => staleEntries),
      delete: vi.fn(() => deleteDeferred1.promise),
    });
    const session1 = createMockCoordinatorSession({
      openArchive: vi.fn(async () => ({
        pageCount: 3,
        entries: staleEntries,
        fromIndexCache: true,
      })),
      requestVisiblePages: vi.fn(async (_pages, _pre, epoch) => [
        createErrorFrame(0, epoch, "CORRUPT_ZIP"),
      ]),
    });
    const { unmount: unmount1 } = renderWithSession(
      {},
      () => session1.handle,
      new File(["race1"], "race1.cbz"),
      repo1,
    );
    await waitFor(() => {
      expect(repo1.delete).toHaveBeenCalledTimes(1);
    });
    act(() => {
      getLatestHudProps().onClose();
    });
    await act(async () => {
      deleteDeferred1.resolve();
      await flushMicrotasks();
    });
    expect(session1.api.openArchive).toHaveBeenCalledTimes(1);
    unmount1();

    // 2. delete 拒否前にアンマウント -> warn ログ追加・再 openArchive 呼び出しを行わない
    window.history.replaceState(null, "", "/read/local");
    const deleteDeferred2 = createDeferred<void>();
    const repo2 = createMockZipIndexCacheRepo({
      get: vi.fn(async () => staleEntries),
      delete: vi.fn(() => deleteDeferred2.promise),
    });
    const session2 = createMockCoordinatorSession({
      openArchive: vi.fn(async () => ({
        pageCount: 3,
        entries: staleEntries,
        fromIndexCache: true,
      })),
      requestVisiblePages: vi.fn(async (_pages, _pre, epoch) => [
        createErrorFrame(0, epoch, "DECODE_FAILED"),
      ]),
    });
    const { unmount: unmount2 } = renderWithSession(
      {},
      () => session2.handle,
      new File(["race2"], "race2.cbz"),
      repo2,
    );
    await waitFor(() => {
      expect(repo2.delete).toHaveBeenCalledTimes(1);
    });
    diagnosticLogger.clear();
    unmount2();
    await act(async () => {
      deleteDeferred2.reject(new Error("late delete fail"));
      await flushMicrotasks();
    });
    expect(diagnosticLogger.getEntries()).toEqual([]);
    expect(session2.api.openArchive).toHaveBeenCalledTimes(1);

    // 3. 再 openArchive 解決前に TR-08 終了 -> loadPageWindow (2回目 requestVisiblePages) を呼ばない
    window.history.replaceState(null, "", "/read/local");
    const repairOpenDeferred3 = createDeferred<OpenArchiveResult>();
    const repo3 = createMockZipIndexCacheRepo({
      get: vi.fn(async () => staleEntries),
    });
    let openCount3 = 0;
    const session3 = createMockCoordinatorSession({
      openArchive: vi.fn(async () => {
        openCount3 += 1;
        if (openCount3 === 1) {
          return {
            pageCount: 3,
            entries: staleEntries,
            fromIndexCache: true,
          };
        }
        return repairOpenDeferred3.promise;
      }),
      requestVisiblePages: vi.fn(async (_pages, _pre, epoch) => [
        createErrorFrame(0, epoch, "CORRUPT_ZIP"),
      ]),
    });
    const { unmount: unmount3 } = renderWithSession(
      {},
      () => session3.handle,
      new File(["race3"], "race3.cbz"),
      repo3,
    );
    await waitFor(() => {
      expect(session3.api.openArchive).toHaveBeenCalledTimes(2);
    });
    act(() => {
      getLatestHudProps().onClose();
    });
    await act(async () => {
      repairOpenDeferred3.resolve({
        pageCount: 3,
        entries: staleEntries,
        fromIndexCache: false,
      });
      await flushMicrotasks();
    });
    expect(session3.api.requestVisiblePages).toHaveBeenCalledTimes(1);
    unmount3();

    // 4. 再 openArchive 拒否前にアンマウント -> reportArchiveError を呼ばない
    window.history.replaceState(null, "", "/read/local");
    errorViewSpy.mockClear();
    const repairOpenDeferred4 = createDeferred<OpenArchiveResult>();
    const repo4 = createMockZipIndexCacheRepo({
      get: vi.fn(async () => staleEntries),
    });
    let openCount4 = 0;
    const session4 = createMockCoordinatorSession({
      openArchive: vi.fn(async () => {
        openCount4 += 1;
        if (openCount4 === 1) {
          return {
            pageCount: 3,
            entries: staleEntries,
            fromIndexCache: true,
          };
        }
        return repairOpenDeferred4.promise;
      }),
      requestVisiblePages: vi.fn(async (_pages, _pre, epoch) => [
        createErrorFrame(0, epoch, "DECODE_FAILED"),
      ]),
    });
    const { unmount: unmount4 } = renderWithSession(
      {},
      () => session4.handle,
      new File(["race4"], "race4.cbz"),
      repo4,
    );
    await waitFor(() => {
      expect(session4.api.openArchive).toHaveBeenCalledTimes(2);
    });
    unmount4();
    await act(async () => {
      repairOpenDeferred4.reject(
        new ZipArchiveError("CORRUPT_ZIP", "late repair error"),
      );
      await flushMicrotasks();
    });
    expect(errorViewSpy).not.toHaveBeenCalled();
  });

  it("DriveVolumeHudOpenストーリーで作品名＋巻ラベルをHUDへ渡して描画すること (AC-RD-09, AC-RD-16)", () => {
    render(<DriveVolumeHudOpen />);
    expect(getLatestHudProps()).toEqual(
      expect.objectContaining({
        isOpen: true,
        fileName: "ダンジョン飯 第02巻",
        totalPages: 192,
      }),
    );
  });

  it("Drive巻ルート(/read/volume/:volumeId)で事前検証・gdriveソース構築・HUD作品名表示・同一同期ティックvol:*＆series.lastReadAt並列保存・TR-07終了を実行すること (AC-RD-16, AC-RD-17, AC-RD-18)", async () => {
    setWindowSize(375, 667);
    const sampleVolume: VolumeRecord = {
      id: "vol-1",
      seriesId: "series-1",
      volumeNumber: 1,
      volumeLabel: "第01巻",
      rawFileName: "[九井諒子] ダンジョン飯 第01巻.zip",
      driveFileId: "drive-file-1",
      parentFolderId: "root-1",
      rootFolderId: "root-1",
      fileSize: 50_000_000,
      md5Checksum: "md5-abc",
      driveModifiedTime: 1_730_000_000_000,
      coverBlob: null,
      coverStatus: "pending",
      coverCropMode: "auto",
      coverPageIndex: 0,
      coverUpdatedAt: null,
      isTrashed: 0,
      addedAt: 1_730_000_000_000,
      updatedAt: 1_730_000_000_000,
    };
    const sampleSeries: SeriesRecord = {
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
    };
    const activeRoot: DriveSyncRootRecord = {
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
    const authSession: GoogleAuthSession = {
      email: "reader@example.com",
      accessToken: "token-1",
      expiresAt: Date.now() + 3_600_000,
      hasAppDataScope: true,
    };

    const pendingPut = createDeferred<void>();
    const putMock = vi.fn(() => pendingPut.promise);
    const updateLastReadAtMock = vi.fn().mockResolvedValue(sampleSeries);
    const nowSpy = vi.spyOn(Date, "now").mockReturnValue(1_730_123_456_000);

    const mockSession = createMockCoordinatorSession({
      openArchive: vi.fn(async () => ({
        pageCount: 5,
        entries: createSampleZipEntries(5),
        fromIndexCache: false,
      })),
      requestVisiblePages: vi.fn(
        async (
          pages: readonly number[],
          _pre: readonly number[],
          epoch: number,
        ) => pages.map((idx) => createReadyFrame(idx, epoch)),
      ),
    });

    const services: ServiceContextValue = {
      createCoordinatorSession: vi.fn(() => mockSession.handle),
      zipIndexCacheRepo: createMockZipIndexCacheRepo(),
      readingProgressRepo: createMockReadingProgressRepo({ put: putMock }),
      readerSettingsRepo: createMockReaderSettingsRepo(),
      volumesRepo: {
        getById: vi.fn().mockResolvedValue(sampleVolume),
        getByDriveFileId: vi.fn(),
        listBySeriesId: vi.fn().mockResolvedValue([]),
        listVisibleByRootIds: vi.fn(),
        upsertByDriveFileId: vi.fn(),
        markTrashedByDriveFileId: vi.fn(),
        markTrashedMissingInRoot: vi.fn(),
        listPendingCovers: vi.fn(),
        updateCover: vi.fn(),
      },
      seriesRepo: {
        getById: vi.fn().mockResolvedValue(sampleSeries),
        listActive: vi.fn(),
        findOrCreateByParsedTitle: vi.fn(),
        mergeAuthorsIfUnlocked: vi.fn(),
        updateLastReadAt: updateLastReadAtMock,
      },
      driveSyncRootsRepo: {
        listActive: vi.fn().mockResolvedValue([activeRoot]),
        countEnabled: vi.fn(),
        upsertRoot: vi.fn(),
        setEnabled: vi.fn(),
        setMetadataFetchEnabled: vi.fn(),
        setSecret: vi.fn(),
        removeRoot: vi.fn(),
      },
      googleAuthBridge: {
        getCachedSession: vi.fn().mockReturnValue(authSession),
        getSession: vi.fn().mockResolvedValue(authSession),
        signIn: vi.fn(),
        signOut: vi.fn(),
        refreshAccessToken: vi.fn(),
      },
      bookmarksRepo: createMockBookmarksRepo(),
      appBridge: new MockAppBridge(),
      volumeKeyBridge: new MockVolumeKeyBridge(),
      cloudBackupScheduler: new NoopCloudBackupScheduler(),
    } as unknown as ServiceContextValue;

    const router: RouterContextValue = {
      currentPath: "/read/volume/vol-1",
      route: {
        name: "reader-volume",
        path: "/read/volume/vol-1",
        volumeId: "vol-1",
      },
      readerOriginState: {
        readerOrigin: "series-detail",
        seriesId: "series-1",
        canGoBackFrom: "/series/series-1",
      },
      navigate: vi.fn(),
      replace: vi.fn(),
      back: vi.fn(),
      exitReader: vi.fn(),
      isBackBlocked: false,
      setBackBlocked: vi.fn(),
    };

    window.history.replaceState(null, "", "/read/volume/vol-1");
    useLocalReaderSessionStore.getState().clearSession();

    const { unmount } = render(
      <ServiceContext.Provider value={services}>
        <RouterContext.Provider value={router}>
          <ReaderPage />
        </RouterContext.Provider>
      </ServiceContext.Provider>,
    );

    await waitFor(() => {
      expect(mockSession.api.openArchive).toHaveBeenCalledTimes(1);
    });

    expect(mockSession.api.openArchive).toHaveBeenCalledWith(
      {
        kind: "gdrive",
        volumeId: "vol-1",
        driveFileId: "drive-file-1",
        fileSize: 50_000_000,
        md5Checksum: "md5-abc",
        indexCacheKey: "gdrive:drive-file-1:md5-abc",
        progressTargetKey: "vol:vol-1",
      },
      null,
      1,
    );

    await waitFor(() => {
      expect(getLatestHudProps().fileName).toBe("ダンジョン飯 第01巻");
    });

    // readingProgressRepo.put が未解決のままでも、同一同期ティック内で seriesRepo.updateLastReadAt が即座に呼ばれること
    await waitFor(() => {
      expect(putMock).toHaveBeenCalledWith({
        targetKey: "vol:vol-1",
        volumeId: "vol-1",
        currentPageIndex: 0,
        totalPageCount: 5,
        readStatus: "reading",
        spreadPageOffset: 0,
      });
    });
    expect(updateLastReadAtMock).toHaveBeenCalledWith(
      "series-1",
      1_730_123_456_000,
    );

    // 終了操作時は exitReader("series-1") を呼び出す
    act(() => {
      getLatestHudProps().onClose();
    });
    expect(router.exitReader).toHaveBeenCalledWith("series-1");
    expect(router.back).not.toHaveBeenCalled();

    pendingPut.resolve(undefined);
    nowSpy.mockRestore();
    unmount();
  });

  it("Drive巻ルートで事前検証3種(VOLUME_NOT_FOUND / VOLUME_UNAVAILABLE / AUTH_REQUIRED)失敗時はWorkerを起動せず理由別エラーと起点別backLabelを表示すること (AC-RD-18, AC-RD-19)", async () => {
    const baseVolume: VolumeRecord = {
      id: "vol-1",
      seriesId: "series-1",
      volumeNumber: 1,
      volumeLabel: "第01巻",
      rawFileName: "test-vol01.zip",
      driveFileId: "drive-1",
      parentFolderId: "root-1",
      rootFolderId: "root-1",
      fileSize: 1024,
      md5Checksum: null,
      driveModifiedTime: 1_730_000_000_000,
      coverBlob: null,
      coverStatus: "pending",
      coverCropMode: "auto",
      coverPageIndex: 0,
      coverUpdatedAt: null,
      isTrashed: 0,
      addedAt: 1_730_000_000_000,
      updatedAt: 1_730_000_000_000,
    };
    const activeRoot: DriveSyncRootRecord = {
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

    const renderDriveVolume = (
      serviceOverrides: Partial<ServiceContextValue>,
      originOverrides: Partial<RouterContextValue["readerOriginState"]> = {},
    ) => {
      const createCoordinatorSession = vi.fn();
      const exitReader = vi.fn();
      const readerSettingsRepo = createMockReaderSettingsRepo();
      const services = {
        createCoordinatorSession,
        zipIndexCacheRepo: createMockZipIndexCacheRepo(),
        readingProgressRepo: createMockReadingProgressRepo(),
        readerSettingsRepo,
        volumesRepo: {
          getById: vi.fn().mockResolvedValue(baseVolume),
          listBySeriesId: vi.fn().mockResolvedValue([]),
        },
        seriesRepo: {
          getById: vi.fn().mockResolvedValue(null),
          updateLastReadAt: vi.fn().mockResolvedValue(null),
        },
        driveSyncRootsRepo: {
          listActive: vi.fn().mockResolvedValue([activeRoot]),
        },
        googleAuthBridge: {
          getCachedSession: vi.fn().mockReturnValue(null),
          getSession: vi.fn().mockResolvedValue(null),
        },
        bookmarksRepo: createMockBookmarksRepo(),
        appBridge: new MockAppBridge(),
        volumeKeyBridge: new MockVolumeKeyBridge(),
        cloudBackupScheduler: new NoopCloudBackupScheduler(),
        ...serviceOverrides,
      } as unknown as ServiceContextValue;

      const router: RouterContextValue = {
        currentPath: "/read/volume/vol-1",
        route: {
          name: "reader-volume",
          path: "/read/volume/vol-1",
          volumeId: "vol-1",
        },
        readerOriginState: {
          readerOrigin: null,
          seriesId: null,
          canGoBackFrom: null,
          ...originOverrides,
        },
        navigate: vi.fn(),
        replace: vi.fn(),
        back: vi.fn(),
        exitReader,
        isBackBlocked: false,
        setBackBlocked: vi.fn(),
      };

      const result = render(
        <ServiceContext.Provider value={services}>
          <RouterContext.Provider value={router}>
            <ReaderPage />
          </RouterContext.Provider>
        </ServiceContext.Provider>,
      );
      return {
        ...result,
        createCoordinatorSession,
        exitReader,
        readerSettingsRepo,
      };
    };

    // 1. VOLUME_NOT_FOUND (直接 URL アクセス -> ホームへ戻る)
    errorViewSpy.mockClear();
    const case1 = renderDriveVolume({
      volumesRepo: {
        getById: vi.fn().mockResolvedValue(null),
      } as unknown as ServiceContextValue["volumesRepo"],
    });
    await waitFor(() => {
      expect(errorViewSpy).toHaveBeenCalled();
    });
    expect(case1.createCoordinatorSession).not.toHaveBeenCalled();
    expect(
      case1.readerSettingsRepo.getDefaultSettingsBundle,
    ).not.toHaveBeenCalled();
    expect(getLatestErrorViewProps()).toEqual(
      expect.objectContaining({
        mode: "archive",
        errorCode: "VOLUME_NOT_FOUND",
        backLabel: "ホームへ戻る",
      }),
    );
    act(() => {
      getLatestErrorViewProps().onBackToHome?.();
    });
    expect(case1.exitReader).toHaveBeenCalledWith(null);
    case1.unmount();

    // 2. VOLUME_UNAVAILABLE (ゴミ箱化、直接 URL -> fallbackSeriesId でシリーズ詳細へ戻る)
    errorViewSpy.mockClear();
    const case2 = renderDriveVolume({
      volumesRepo: {
        getById: vi.fn().mockResolvedValue({ ...baseVolume, isTrashed: 1 }),
      } as unknown as ServiceContextValue["volumesRepo"],
    });
    await waitFor(() => {
      expect(errorViewSpy).toHaveBeenCalled();
    });
    expect(case2.createCoordinatorSession).not.toHaveBeenCalled();
    expect(
      case2.readerSettingsRepo.getDefaultSettingsBundle,
    ).not.toHaveBeenCalled();
    expect(getLatestErrorViewProps()).toEqual(
      expect.objectContaining({
        mode: "archive",
        errorCode: "VOLUME_UNAVAILABLE",
        backLabel: "シリーズ詳細へ戻る",
      }),
    );
    act(() => {
      getLatestErrorViewProps().onBackToHome?.();
    });
    expect(case2.exitReader).toHaveBeenCalledWith("series-1");
    case2.unmount();

    // 3. VOLUME_UNAVAILABLE (無効ルート配下、bookshelf 起点 -> ホームへ戻る)
    errorViewSpy.mockClear();
    const case3 = renderDriveVolume(
      {
        driveSyncRootsRepo: {
          listActive: vi
            .fn()
            .mockResolvedValue([{ ...activeRoot, enabled: 0 }]),
        } as unknown as ServiceContextValue["driveSyncRootsRepo"],
      },
      { readerOrigin: "bookshelf", seriesId: "series-1", canGoBackFrom: "/" },
    );
    await waitFor(() => {
      expect(errorViewSpy).toHaveBeenCalled();
    });
    expect(case3.createCoordinatorSession).not.toHaveBeenCalled();
    expect(
      case3.readerSettingsRepo.getDefaultSettingsBundle,
    ).not.toHaveBeenCalled();
    expect(getLatestErrorViewProps()).toEqual(
      expect.objectContaining({
        mode: "archive",
        errorCode: "VOLUME_UNAVAILABLE",
        backLabel: "ホームへ戻る",
      }),
    );
    case3.unmount();

    // 4. AUTH_REQUIRED (Google未連携、series-detail 起点 -> シリーズ詳細へ戻る)
    errorViewSpy.mockClear();
    const case4 = renderDriveVolume(
      {},
      {
        readerOrigin: "series-detail",
        seriesId: "series-1",
        canGoBackFrom: "/series/series-1",
      },
    );
    await waitFor(() => {
      expect(errorViewSpy).toHaveBeenCalled();
    });
    expect(case4.createCoordinatorSession).not.toHaveBeenCalled();
    expect(
      case4.readerSettingsRepo.getDefaultSettingsBundle,
    ).not.toHaveBeenCalled();
    expect(getLatestErrorViewProps()).toEqual(
      expect.objectContaining({
        mode: "archive",
        errorCode: "AUTH_REQUIRED",
        backLabel: "シリーズ詳細へ戻る",
      }),
    );
    case4.unmount();
  });

  it("Drive巻ルートでmd5Checksum=null・HUDタイトルフォールバック・進捗/lastReadAt保存失敗・popstate離脱・series-detail起点backLabel境界を正しく処理すること (AC-RD-16, AC-RD-17, AC-RD-18)", async () => {
    setWindowSize(375, 667);
    const baseVolume: VolumeRecord = {
      id: "vol-2",
      seriesId: "series-2",
      volumeNumber: 2,
      volumeLabel: "   ",
      rawFileName: "raw-fallback-vol02.cbz",
      driveFileId: "drive-file-2",
      parentFolderId: "root-1",
      rootFolderId: "root-1",
      fileSize: 12_345,
      md5Checksum: null,
      driveModifiedTime: 1_730_000_000_000,
      coverBlob: null,
      coverStatus: "pending",
      coverCropMode: "auto",
      coverPageIndex: 0,
      coverUpdatedAt: null,
      isTrashed: 0,
      addedAt: 1_730_000_000_000,
      updatedAt: 1_730_000_000_000,
    };
    const activeSeries: SeriesRecord = {
      id: "series-2",
      title: "空白ラベル作品",
      titleReading: "くうはくらべるさくひん",
      authors: [],
      publisher: "",
      label: "",
      tags: [],
      synopsis: "",
      publicationStatus: "unknown",
      knownTotalVolumes: null,
      externalIds: {},
      metadataStatus: "pending",
      sourceTitleKeys: ["空白ラベル作品"],
      metadataLocked: false,
      representativeVolumeId: null,
      readerPresetJson: null,
      lastReadAt: null,
      addedAt: 1_730_000_000_000,
      updatedAt: 1_730_000_000_000,
      deletedAt: null,
    };
    const activeRoot: DriveSyncRootRecord = {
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
    const authSession: GoogleAuthSession = {
      email: "reader@example.com",
      accessToken: "token-2",
      expiresAt: Date.now() + 3_600_000,
      hasAppDataScope: true,
    };

    const createDriveServices = (
      seriesGetById: ReturnType<typeof vi.fn>,
      sessionHandle: CoordinatorSessionHandle,
      putImpl: ReturnType<typeof vi.fn>,
      updateLastReadAtImpl: ReturnType<typeof vi.fn>,
    ): ServiceContextValue =>
      ({
        createCoordinatorSession: vi.fn(() => sessionHandle),
        zipIndexCacheRepo: createMockZipIndexCacheRepo(),
        readingProgressRepo: createMockReadingProgressRepo({ put: putImpl }),
        readerSettingsRepo: createMockReaderSettingsRepo(),
        volumesRepo: {
          getById: vi.fn().mockResolvedValue(baseVolume),
          listBySeriesId: vi.fn().mockResolvedValue([]),
        },
        seriesRepo: {
          getById: seriesGetById,
          updateLastReadAt: updateLastReadAtImpl,
        },
        driveSyncRootsRepo: {
          listActive: vi.fn().mockResolvedValue([activeRoot]),
        },
        googleAuthBridge: {
          getCachedSession: vi.fn().mockReturnValue(null),
          getSession: vi.fn().mockResolvedValue(authSession),
        },
        bookmarksRepo: createMockBookmarksRepo(),
        appBridge: new MockAppBridge(),
        volumeKeyBridge: new MockVolumeKeyBridge(),
        cloudBackupScheduler: new NoopCloudBackupScheduler(),
      }) as unknown as ServiceContextValue;

    const router: RouterContextValue = {
      currentPath: "/read/volume/vol-2",
      route: {
        name: "reader-volume",
        path: "/read/volume/vol-2",
        volumeId: "vol-2",
      },
      readerOriginState: {
        readerOrigin: "series-detail",
        seriesId: null,
        canGoBackFrom: null,
      },
      navigate: vi.fn(),
      replace: vi.fn(),
      back: vi.fn(),
      exitReader: vi.fn(),
      isBackBlocked: false,
      setBackBlocked: vi.fn(),
    };

    // 1. md5Checksum=null -> fileSize が indexCacheKey に使われ、空白 volumeLabel 時は activeSeries.title、保存失敗時も warn のみで閲覧継続、popstate 離脱で解放
    window.history.replaceState(null, "", "/read/volume/vol-2");
    const mockSession1 = createMockCoordinatorSession({
      openArchive: vi.fn(async () => ({
        pageCount: 2,
        entries: createSampleZipEntries(2),
        fromIndexCache: false,
      })),
      requestVisiblePages: vi.fn(
        async (
          pages: readonly number[],
          _pre: readonly number[],
          epoch: number,
        ) => pages.map((idx) => createReadyFrame(idx, epoch)),
      ),
    });
    const putFailMock = vi
      .fn()
      .mockRejectedValue(new Error("progress put failed"));
    const updateLastReadFailMock = vi
      .fn()
      .mockRejectedValue(new Error("lastReadAt update failed"));

    const services1 = createDriveServices(
      vi.fn().mockResolvedValue(activeSeries),
      mockSession1.handle,
      putFailMock,
      updateLastReadFailMock,
    );
    const { unmount: unmount1 } = render(
      <ServiceContext.Provider value={services1}>
        <RouterContext.Provider value={router}>
          <ReaderPage />
        </RouterContext.Provider>
      </ServiceContext.Provider>,
    );

    await waitFor(() => {
      expect(mockSession1.api.openArchive).toHaveBeenCalledWith(
        expect.objectContaining({
          indexCacheKey: "gdrive:drive-file-2:12345",
        }),
        null,
        1,
      );
    });
    await waitFor(() => {
      expect(getLatestHudProps().fileName).toBe("空白ラベル作品");
    });
    await act(async () => {
      await flushMicrotasks();
    });
    expect(diagnosticLogger.getEntries()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          level: "warn",
          scope: "reader",
          message: "読書進捗の保存に失敗しました",
        }),
        expect.objectContaining({
          level: "warn",
          scope: "reader",
          message: "シリーズ最終読書日時の更新に失敗しました",
        }),
      ]),
    );

    // 同一巻ルート上の popstate は無視、別ルートへの popstate で解放（clearSessionは呼ばない）
    act(() => {
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    expect(mockSession1.dispose).not.toHaveBeenCalled();

    window.history.replaceState(null, "", "/series/series-2");
    act(() => {
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    expect(mockSession1.dispose).toHaveBeenCalledTimes(1);
    unmount1();

    // 2. seriesRepo.getById が例外 / Tombstone 時は rawFileName フォールバック
    diagnosticLogger.clear();
    window.history.replaceState(null, "", "/read/volume/vol-2");
    const mockSession2 = createMockCoordinatorSession({
      openArchive: vi.fn(async () => ({
        pageCount: 2,
        entries: createSampleZipEntries(2),
        fromIndexCache: false,
      })),
      requestVisiblePages: vi.fn(
        async (
          pages: readonly number[],
          _pre: readonly number[],
          epoch: number,
        ) => pages.map((idx) => createReadyFrame(idx, epoch)),
      ),
    });
    const services2 = createDriveServices(
      vi.fn().mockRejectedValue(new Error("series db error")),
      mockSession2.handle,
      vi.fn().mockResolvedValue(undefined),
      vi.fn().mockResolvedValue(null),
    );
    const { unmount: unmount2 } = render(
      <ServiceContext.Provider value={services2}>
        <RouterContext.Provider value={router}>
          <ReaderPage />
        </RouterContext.Provider>
      </ServiceContext.Provider>,
    );
    await waitFor(() => {
      expect(getLatestHudProps().fileName).toBe("raw-fallback-vol02.cbz");
    });
    expect(diagnosticLogger.getEntries()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          level: "warn",
          scope: "reader",
          message: "シリーズ情報の取得に失敗しました",
        }),
      ]),
    );
    unmount2();

    // 3. Tombstone シリーズも rawFileName フォールバック
    window.history.replaceState(null, "", "/read/volume/vol-2");
    const mockSession3 = createMockCoordinatorSession({
      openArchive: vi.fn(async () => ({
        pageCount: 2,
        entries: createSampleZipEntries(2),
        fromIndexCache: false,
      })),
      requestVisiblePages: vi.fn(
        async (
          pages: readonly number[],
          _pre: readonly number[],
          epoch: number,
        ) => pages.map((idx) => createReadyFrame(idx, epoch)),
      ),
    });
    const services3 = createDriveServices(
      vi.fn().mockResolvedValue({ ...activeSeries, deletedAt: 1_730_000_999 }),
      mockSession3.handle,
      vi.fn().mockResolvedValue(undefined),
      vi.fn().mockResolvedValue(null),
    );
    const { unmount: unmount3 } = render(
      <ServiceContext.Provider value={services3}>
        <RouterContext.Provider value={router}>
          <ReaderPage />
        </RouterContext.Provider>
      </ServiceContext.Provider>,
    );
    await waitFor(() => {
      expect(getLatestHudProps().fileName).toBe("raw-fallback-vol02.cbz");
    });
    unmount3();

    // 4. series-detail 起点で canGoBackFrom=null かつ seriesId=null かつ fallbackSeriesId=null -> ホームへ戻る / seriesIdあり -> シリーズ詳細へ戻る
    errorViewSpy.mockClear();
    const notFoundServices = {
      ...services1,
      volumesRepo: { getById: vi.fn().mockResolvedValue(null) },
    } as unknown as ServiceContextValue;
    const { unmount: unmountOriginNull } = render(
      <ServiceContext.Provider value={notFoundServices}>
        <RouterContext.Provider value={router}>
          <ReaderPage />
        </RouterContext.Provider>
      </ServiceContext.Provider>,
    );
    await waitFor(() => {
      expect(errorViewSpy).toHaveBeenCalled();
    });
    expect(getLatestErrorViewProps().backLabel).toBe("ホームへ戻る");
    unmountOriginNull();

    errorViewSpy.mockClear();
    const { unmount: unmountOriginWithSeriesId } = render(
      <ServiceContext.Provider value={notFoundServices}>
        <RouterContext.Provider
          value={{
            ...router,
            readerOriginState: {
              readerOrigin: "series-detail",
              seriesId: "series-2",
              canGoBackFrom: null,
            },
          }}
        >
          <ReaderPage />
        </RouterContext.Provider>
      </ServiceContext.Provider>,
    );
    await waitFor(() => {
      expect(errorViewSpy).toHaveBeenCalled();
    });
    expect(getLatestErrorViewProps().backLabel).toBe("シリーズ詳細へ戻る");
    unmountOriginWithSeriesId();
  });

  it("Drive巻ルート事前検証中のアンマウント中断および予期せぬ例外を安全に処理すること (AC-RD-19)", async () => {
    const baseVolume: VolumeRecord = {
      id: "vol-race",
      seriesId: "series-race",
      volumeNumber: 1,
      volumeLabel: "第01巻",
      rawFileName: "race.zip",
      driveFileId: "drive-race",
      parentFolderId: "root-1",
      rootFolderId: "root-1",
      fileSize: 1024,
      md5Checksum: "md5",
      driveModifiedTime: 1_730_000_000_000,
      coverBlob: null,
      coverStatus: "pending",
      coverCropMode: "auto",
      coverPageIndex: 0,
      coverUpdatedAt: null,
      isTrashed: 0,
      addedAt: 1_730_000_000_000,
      updatedAt: 1_730_000_000_000,
    };
    const activeRoot: DriveSyncRootRecord = {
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
    const authSession: GoogleAuthSession = {
      email: "reader@example.com",
      accessToken: "token-r",
      expiresAt: Date.now() + 3_600_000,
      hasAppDataScope: true,
    };
    const router: RouterContextValue = {
      currentPath: "/read/volume/vol-race",
      route: {
        name: "reader-volume",
        path: "/read/volume/vol-race",
        volumeId: "vol-race",
      },
      readerOriginState: {
        readerOrigin: null,
        seriesId: null,
        canGoBackFrom: null,
      },
      navigate: vi.fn(),
      replace: vi.fn(),
      back: vi.fn(),
      exitReader: vi.fn(),
      isBackBlocked: false,
      setBackBlocked: vi.fn(),
    };

    const mountWith = (overrides: Partial<ServiceContextValue>) => {
      const createCoordinatorSession = vi.fn();
      const services = {
        createCoordinatorSession,
        zipIndexCacheRepo: createMockZipIndexCacheRepo(),
        readingProgressRepo: createMockReadingProgressRepo(),
        readerSettingsRepo: createMockReaderSettingsRepo(),
        volumesRepo: {
          getById: vi.fn().mockResolvedValue(baseVolume),
          listBySeriesId: vi.fn().mockResolvedValue([]),
        },
        seriesRepo: {
          getById: vi.fn().mockResolvedValue(null),
          updateLastReadAt: vi.fn(),
        },
        driveSyncRootsRepo: {
          listActive: vi.fn().mockResolvedValue([activeRoot]),
        },
        googleAuthBridge: {
          getCachedSession: vi.fn().mockReturnValue(null),
          getSession: vi.fn().mockResolvedValue(authSession),
        },
        bookmarksRepo: createMockBookmarksRepo(),
        appBridge: new MockAppBridge(),
        volumeKeyBridge: new MockVolumeKeyBridge(),
        cloudBackupScheduler: new NoopCloudBackupScheduler(),
        ...overrides,
      } as unknown as ServiceContextValue;
      const rendered = render(
        <ServiceContext.Provider value={services}>
          <RouterContext.Provider value={router}>
            <ReaderPage />
          </RouterContext.Provider>
        </ServiceContext.Provider>,
      );
      return { ...rendered, createCoordinatorSession };
    };

    // 1. volumesRepo.getById 待機中にアンマウント
    const d1 = createDeferred<VolumeRecord | null>();
    const r1 = mountWith({
      volumesRepo: {
        getById: vi.fn(() => d1.promise),
      } as unknown as ServiceContextValue["volumesRepo"],
    });
    r1.unmount();
    await act(async () => {
      d1.resolve(baseVolume);
      await flushMicrotasks();
    });
    expect(r1.createCoordinatorSession).not.toHaveBeenCalled();

    // 2. driveSyncRootsRepo.listActive 待機中にアンマウント
    const d2 = createDeferred<readonly DriveSyncRootRecord[]>();
    const r2 = mountWith({
      driveSyncRootsRepo: {
        listActive: vi.fn(() => d2.promise),
      } as unknown as ServiceContextValue["driveSyncRootsRepo"],
    });
    await act(async () => {
      await flushMicrotasks();
    });
    r2.unmount();
    await act(async () => {
      d2.resolve([activeRoot]);
      await flushMicrotasks();
    });
    expect(r2.createCoordinatorSession).not.toHaveBeenCalled();

    // 3. googleAuthBridge.getSession 待機中にアンマウント
    const d3 = createDeferred<GoogleAuthSession | null>();
    const r3 = mountWith({
      googleAuthBridge: {
        getCachedSession: vi.fn().mockReturnValue(null),
        getSession: vi.fn(() => d3.promise),
      } as unknown as ServiceContextValue["googleAuthBridge"],
    });
    await act(async () => {
      await flushMicrotasks();
    });
    r3.unmount();
    await act(async () => {
      d3.resolve(authSession);
      await flushMicrotasks();
    });
    expect(r3.createCoordinatorSession).not.toHaveBeenCalled();

    // 4. seriesRepo.getById 待機中にアンマウント（解決＆拒否双方）
    const d4 = createDeferred<SeriesRecord | null>();
    const r4 = mountWith({
      seriesRepo: {
        getById: vi.fn(() => d4.promise),
        updateLastReadAt: vi.fn(),
      } as unknown as ServiceContextValue["seriesRepo"],
    });
    await act(async () => {
      await flushMicrotasks();
    });
    r4.unmount();
    await act(async () => {
      d4.resolve(null);
      await flushMicrotasks();
    });
    expect(r4.createCoordinatorSession).not.toHaveBeenCalled();

    diagnosticLogger.clear();
    const d4Err = createDeferred<SeriesRecord | null>();
    const r4Err = mountWith({
      seriesRepo: {
        getById: vi.fn(() => d4Err.promise),
        updateLastReadAt: vi.fn(),
      } as unknown as ServiceContextValue["seriesRepo"],
    });
    await act(async () => {
      await flushMicrotasks();
    });
    r4Err.unmount();
    await act(async () => {
      d4Err.reject(new Error("late series error"));
      await flushMicrotasks();
    });
    expect(diagnosticLogger.getEntries()).toHaveLength(0);

    // 5. volumesRepo.getById が予期せぬ例外を投げた場合（アクティブ時 -> READ_ERROR、アンマウント後 -> 無視）
    errorViewSpy.mockClear();
    const r5 = mountWith({
      volumesRepo: {
        getById: vi.fn().mockRejectedValue(new Error("unexpected idb failure")),
      } as unknown as ServiceContextValue["volumesRepo"],
    });
    await waitFor(() => {
      expect(errorViewSpy).toHaveBeenCalled();
    });
    expect(getLatestErrorViewProps().errorCode).toBe("READ_ERROR");
    expect(r5.createCoordinatorSession).not.toHaveBeenCalled();
    r5.unmount();

    errorViewSpy.mockClear();
    const d6 = createDeferred<VolumeRecord | null>();
    const r6 = mountWith({
      volumesRepo: {
        getById: vi.fn(() => d6.promise),
      } as unknown as ServiceContextValue["volumesRepo"],
    });
    r6.unmount();
    await act(async () => {
      d6.reject(new Error("late unexpected failure"));
      await flushMicrotasks();
    });
    expect(errorViewSpy).not.toHaveBeenCalled();
  });

  it("シークレット表示OFF時のシークレット巻直アクセスはWorker未起動でVOLUME_UNAVAILABLE（戻り先/固定）を表示し、ON閲覧中の診断ログに作品名を露出せず、自動OFF時に進捗保存・全解放・L0退避すること (AC-RD-21)", async () => {
    const secretRoot: DriveSyncRootRecord = {
      folderId: "root-secret",
      folderName: "SecretArchive",
      displayName: "奥書庫",
      iconPreset: "archive",
      themePreset: "violet",
      enabled: 1,
      metadataFetchEnabled: 0,
      isSecret: 1,
      addedAt: 1,
      updatedAt: 1,
      deletedAt: null,
    };
    const secretVolume: VolumeRecord = {
      id: "vol-secret-1",
      seriesId: "series-secret-1",
      volumeNumber: 1,
      volumeLabel: "第1巻",
      rawFileName: "秘密のタイトル_01.cbz",
      driveFileId: "drive-secret-1",
      parentFolderId: "root-secret",
      rootFolderId: "root-secret",
      fileSize: 2048,
      md5Checksum: "md5-secret-1",
      driveModifiedTime: 100,
      coverBlob: null,
      coverStatus: "pending",
      coverCropMode: "auto",
      coverPageIndex: 0,
      coverUpdatedAt: null,
      isTrashed: 0,
      addedAt: 1,
      updatedAt: 1,
    };
    const secretSeries: SeriesRecord = {
      id: "series-secret-1",
      title: "秘密のタイトル",
      titleReading: "ひみつのたいとる",
      authors: [],
      publisher: "",
      label: "",
      tags: [],
      synopsis: "",
      publicationStatus: "unknown",
      knownTotalVolumes: null,
      externalIds: {},
      metadataStatus: "pending",
      sourceTitleKeys: ["秘密のタイトル"],
      metadataLocked: false,
      representativeVolumeId: "vol-secret-1",
      readerPresetJson: null,
      lastReadAt: null,
      addedAt: 1,
      updatedAt: 1,
      deletedAt: null,
    };
    const authSession: GoogleAuthSession = {
      accessToken: "token-secret",
      expiresAt: Date.now() + 60_000,
      hasAppDataScope: true,
      email: "reader@example.com",
    };

    const createRouter = (): RouterContextValue => ({
      currentPath: "/read/volume/vol-secret-1",
      route: {
        name: "reader-volume",
        path: "/read/volume/vol-secret-1",
        volumeId: "vol-secret-1",
      },
      readerOriginState: {
        readerOrigin: null,
        seriesId: null,
        canGoBackFrom: null,
      },
      navigate: vi.fn(),
      replace: vi.fn(),
      back: vi.fn(),
      exitReader: vi.fn(),
      isBackBlocked: false,
      setBackBlocked: vi.fn(),
    });

    // 1. OFF 時の直アクセス -> Worker 未起動で VOLUME_UNAVAILABLE、戻り先は "/" 固定（fallbackSeriesId = null）
    const router1 = createRouter();
    const createCoordinator1 = vi.fn();
    const services1 = {
      createCoordinatorSession: createCoordinator1,
      zipIndexCacheRepo: createMockZipIndexCacheRepo(),
      readingProgressRepo: createMockReadingProgressRepo(),
      readerSettingsRepo: createMockReaderSettingsRepo(),
      volumesRepo: {
        getById: vi.fn().mockResolvedValue(secretVolume),
        listBySeriesId: vi.fn().mockResolvedValue([]),
      },
      seriesRepo: {
        getById: vi.fn().mockResolvedValue(secretSeries),
        updateLastReadAt: vi.fn().mockResolvedValue(undefined),
      },
      driveSyncRootsRepo: {
        listActive: vi.fn().mockResolvedValue([secretRoot]),
      },
      googleAuthBridge: {
        getCachedSession: vi.fn().mockReturnValue(authSession),
        getSession: vi.fn().mockResolvedValue(authSession),
      },
      bookmarksRepo: createMockBookmarksRepo(),
      appBridge: new MockAppBridge(),
      volumeKeyBridge: new MockVolumeKeyBridge(),
      cloudBackupScheduler: new NoopCloudBackupScheduler(),
    } as unknown as ServiceContextValue;

    const { unmount: unmount1 } = render(
      <ServiceContext.Provider value={services1}>
        <RouterContext.Provider value={router1}>
          <ReaderPage />
        </RouterContext.Provider>
      </ServiceContext.Provider>,
    );

    await waitFor(() => expect(errorViewSpy).toHaveBeenCalled());
    expect(getLatestErrorViewProps().errorCode).toBe("VOLUME_UNAVAILABLE");
    expect(getLatestErrorViewProps().backLabel).toBe("ホームへ戻る");
    expect(createCoordinator1).not.toHaveBeenCalled();

    act(() => {
      getLatestErrorViewProps().onBackToHome?.();
    });
    expect(router1.exitReader).toHaveBeenCalledWith(null);
    unmount1();

    // 2. ON 時にオープン失敗した場合も診断ログ詳細に作品タイトル・ファイル名を露出しない
    diagnosticLogger.clear();
    useSecretModeStore.getState().setSecretVisible(true);
    const router2 = createRouter();
    const failingSession = createMockCoordinatorSession({
      openArchive: vi
        .fn()
        .mockRejectedValue(new ZipArchiveError("CORRUPT_ZIP", "破損")),
    });
    const services2 = {
      ...services1,
      createCoordinatorSession: vi.fn(() => failingSession.handle),
    } as unknown as ServiceContextValue;

    const { unmount: unmount2 } = render(
      <ServiceContext.Provider value={services2}>
        <RouterContext.Provider value={router2}>
          <ReaderPage />
        </RouterContext.Provider>
      </ServiceContext.Provider>,
    );

    await waitFor(() =>
      expect(getLatestErrorViewProps().errorCode).toBe("CORRUPT_ZIP"),
    );
    const errorEntries = diagnosticLogger.getEntries();
    expect(errorEntries.some((e) => e.detail?.includes("秘密のタイトル"))).toBe(
      false,
    );
    expect(
      errorEntries.some((e) => e.detail?.includes("volumeId=vol-secret-1")),
    ).toBe(true);
    unmount2();

    // 3. ON 閲覧中に自動 OFF 発火 -> 進捗フラッシュ保存・L1 bitmap.close・Coordinator 停止・L0 退避
    useSecretModeStore.getState().setSecretVisible(true);
    useBookshelfUiStateStore.getState().enterWing("root-secret");
    const bitmap = createFakeBitmap();
    const activeSession = createMockCoordinatorSession({
      openArchive: vi.fn(async () => ({
        pageCount: 5,
        entries: [],
        fromIndexCache: false,
      })),
      requestVisiblePages: vi.fn(
        async (indices: readonly number[], _prefetch, epoch: number) =>
          indices.map((i: number) =>
            createReadyFrame(i, epoch, i === 0 ? bitmap : createFakeBitmap()),
          ),
      ),
    });
    const progressPut = vi.fn().mockResolvedValue(undefined);
    const updateLastReadAt = vi.fn().mockResolvedValue(undefined);
    const router3 = createRouter();
    const services3 = {
      ...services1,
      createCoordinatorSession: vi.fn(() => activeSession.handle),
      readingProgressRepo: createMockReadingProgressRepo({ put: progressPut }),
      seriesRepo: {
        getById: vi.fn().mockResolvedValue(secretSeries),
        updateLastReadAt,
      },
    } as unknown as ServiceContextValue;

    const { unmount: unmount3 } = render(
      <ServiceContext.Provider value={services3}>
        <RouterContext.Provider value={router3}>
          <ReaderPage />
        </RouterContext.Provider>
      </ServiceContext.Provider>,
    );

    await waitFor(() =>
      expect(getLatestCanvasProps().slots).toEqual([
        expect.objectContaining({
          frame: expect.objectContaining({ status: "ready", pageIndex: 0 }),
        }),
      ]),
    );
    progressPut.mockClear();
    updateLastReadAt.mockClear();
    canvasSpy.mockClear();
    hudSpy.mockClear();
    shaderSheetSpy.mockClear();

    act(() => {
      useSecretModeStore.getState().hideSecretMode();
    });

    expect(screen.getByTestId("reader-page")).toBeInTheDocument();
    expect(canvasSpy).not.toHaveBeenCalled();
    expect(hudSpy).not.toHaveBeenCalled();
    expect(shaderSheetSpy).not.toHaveBeenCalled();
    expect(progressPut).toHaveBeenCalledTimes(1);
    expect(updateLastReadAt).toHaveBeenCalledTimes(1);
    expect(bitmap.close).toHaveBeenCalledTimes(1);
    expect(activeSession.api.closeArchive).toHaveBeenCalledTimes(1);
    expect(activeSession.dispose).toHaveBeenCalledTimes(1);
    expect(useBookshelfUiStateStore.getState().viewMode).toEqual({
      kind: "entrance",
    });
    expect(router3.replace).toHaveBeenCalledWith("/");
    unmount3();
  });

  it("シークレット巻のプリバリデーション待機中（getSession / readActiveSeriesSafely）に自動OFFが発火した場合はWorker未起動・タイトル未設定で/へ二重退避なく退避すること (AC-RD-21)", async () => {
    const secretRoot: DriveSyncRootRecord = {
      folderId: "root-secret",
      folderName: "SecretArchive",
      displayName: "奥書庫",
      iconPreset: "archive",
      themePreset: "violet",
      enabled: 1,
      metadataFetchEnabled: 0,
      isSecret: 1,
      addedAt: 1,
      updatedAt: 1,
      deletedAt: null,
    };
    const secretVolume: VolumeRecord = {
      id: "vol-secret-race",
      seriesId: "series-secret-race",
      volumeNumber: 1,
      volumeLabel: "第1巻",
      rawFileName: "競合秘密_01.cbz",
      driveFileId: "drive-secret-race",
      parentFolderId: "root-secret",
      rootFolderId: "root-secret",
      fileSize: 2048,
      md5Checksum: "md5-secret-race",
      driveModifiedTime: 100,
      coverBlob: null,
      coverStatus: "pending",
      coverCropMode: "auto",
      coverPageIndex: 0,
      coverUpdatedAt: null,
      isTrashed: 0,
      addedAt: 1,
      updatedAt: 1,
    };
    const secretSeries: SeriesRecord = {
      id: "series-secret-race",
      title: "競合秘密タイトル",
      titleReading: "きょうごうひみつたいとる",
      authors: [],
      publisher: "",
      label: "",
      tags: [],
      synopsis: "",
      publicationStatus: "unknown",
      knownTotalVolumes: null,
      externalIds: {},
      metadataStatus: "pending",
      sourceTitleKeys: ["競合秘密タイトル"],
      metadataLocked: false,
      representativeVolumeId: "vol-secret-race",
      readerPresetJson: null,
      lastReadAt: null,
      addedAt: 1,
      updatedAt: 1,
      deletedAt: null,
    };
    const authSession: GoogleAuthSession = {
      accessToken: "token-secret-race",
      expiresAt: Date.now() + 60_000,
      hasAppDataScope: true,
      email: "reader@example.com",
    };
    const createRouter = (): RouterContextValue => ({
      currentPath: "/read/volume/vol-secret-race",
      route: {
        name: "reader-volume",
        path: "/read/volume/vol-secret-race",
        volumeId: "vol-secret-race",
      },
      readerOriginState: {
        readerOrigin: null,
        seriesId: null,
        canGoBackFrom: null,
      },
      navigate: vi.fn(),
      replace: vi.fn(),
      back: vi.fn(),
      exitReader: vi.fn(),
      isBackBlocked: false,
      setBackBlocked: vi.fn(),
    });

    // 1. getSession() 待機中に effect フラッシュ付きで hideSecretMode() -> 即時退避し、後続解決でも Worker 未起動・二重退避なし
    useSecretModeStore.getState().setSecretVisible(true);
    useBookshelfUiStateStore.getState().enterWing("root-secret");
    let resolveSession1!: (value: GoogleAuthSession | null) => void;
    const getSession1 = vi.fn(
      () =>
        new Promise<GoogleAuthSession | null>((resolve) => {
          resolveSession1 = resolve;
        }),
    );
    const createCoordinator1 = vi.fn();
    const seriesGetById1 = vi.fn().mockResolvedValue(secretSeries);
    const router1 = createRouter();
    const services1 = {
      createCoordinatorSession: createCoordinator1,
      zipIndexCacheRepo: createMockZipIndexCacheRepo(),
      readingProgressRepo: createMockReadingProgressRepo(),
      readerSettingsRepo: createMockReaderSettingsRepo(),
      volumesRepo: {
        getById: vi.fn().mockResolvedValue(secretVolume),
        listBySeriesId: vi.fn().mockResolvedValue([]),
      },
      seriesRepo: {
        getById: seriesGetById1,
        updateLastReadAt: vi.fn().mockResolvedValue(undefined),
      },
      driveSyncRootsRepo: {
        listActive: vi.fn().mockResolvedValue([secretRoot]),
      },
      googleAuthBridge: {
        getCachedSession: vi.fn().mockReturnValue(null),
        getSession: getSession1,
      },
      bookmarksRepo: createMockBookmarksRepo(),
      appBridge: new MockAppBridge(),
      volumeKeyBridge: new MockVolumeKeyBridge(),
      cloudBackupScheduler: new NoopCloudBackupScheduler(),
    } as unknown as ServiceContextValue;

    const { unmount: unmount1 } = render(
      <ServiceContext.Provider value={services1}>
        <RouterContext.Provider value={router1}>
          <ReaderPage />
        </RouterContext.Provider>
      </ServiceContext.Provider>,
    );

    await waitFor(() => expect(getSession1).toHaveBeenCalledTimes(1));
    act(() => {
      useSecretModeStore.getState().hideSecretMode();
    });
    expect(router1.replace).toHaveBeenCalledTimes(1);
    expect(router1.replace).toHaveBeenCalledWith("/");
    expect(useBookshelfUiStateStore.getState().viewMode).toEqual({
      kind: "entrance",
    });

    await act(async () => {
      resolveSession1(authSession);
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(seriesGetById1).not.toHaveBeenCalled();
    expect(createCoordinator1).not.toHaveBeenCalled();
    expect(router1.replace).toHaveBeenCalledTimes(1);
    unmount1();

    // 2. getSession() 解決と同一マイクロタスクで hideSecretMode()（effect 発火前）-> evictIfSecretHidden で退避し二重退避なし
    useSecretModeStore.getState().setSecretVisible(true);
    useBookshelfUiStateStore.getState().enterWing("root-secret");
    let resolveSession2!: (value: GoogleAuthSession | null) => void;
    const getSession2 = vi.fn(
      () =>
        new Promise<GoogleAuthSession | null>((resolve) => {
          resolveSession2 = resolve;
        }),
    );
    const createCoordinator2 = vi.fn();
    const seriesGetById2 = vi.fn().mockResolvedValue(secretSeries);
    const router2 = createRouter();
    const services2 = {
      ...services1,
      createCoordinatorSession: createCoordinator2,
      seriesRepo: {
        getById: seriesGetById2,
        updateLastReadAt: vi.fn().mockResolvedValue(undefined),
      },
      googleAuthBridge: {
        getCachedSession: vi.fn().mockReturnValue(null),
        getSession: getSession2,
      },
    } as unknown as ServiceContextValue;

    const { unmount: unmount2 } = render(
      <ServiceContext.Provider value={services2}>
        <RouterContext.Provider value={router2}>
          <ReaderPage />
        </RouterContext.Provider>
      </ServiceContext.Provider>,
    );

    await waitFor(() => expect(getSession2).toHaveBeenCalledTimes(1));
    await act(async () => {
      resolveSession2(authSession);
      useSecretModeStore.getState().hideSecretMode();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(seriesGetById2).not.toHaveBeenCalled();
    expect(createCoordinator2).not.toHaveBeenCalled();
    expect(useBookshelfUiStateStore.getState().viewMode).toEqual({
      kind: "entrance",
    });
    expect(router2.replace).toHaveBeenCalledTimes(1);
    expect(router2.replace).toHaveBeenCalledWith("/");
    unmount2();

    // 3. readActiveSeriesSafely() 解決と同一マイクロタスクで hideSecretMode() -> タイトル未設定・Worker未起動で退避し二重退避なし
    useSecretModeStore.getState().setSecretVisible(true);
    useBookshelfUiStateStore.getState().enterWing("root-secret");
    let resolveSeries3!: (value: SeriesRecord | null) => void;
    const seriesGetById3 = vi.fn(
      () =>
        new Promise<SeriesRecord | null>((resolve) => {
          resolveSeries3 = resolve;
        }),
    );
    const createCoordinator3 = vi.fn();
    const router3 = createRouter();
    const services3 = {
      ...services1,
      createCoordinatorSession: createCoordinator3,
      seriesRepo: {
        getById: seriesGetById3,
        updateLastReadAt: vi.fn().mockResolvedValue(undefined),
      },
      googleAuthBridge: {
        getCachedSession: vi.fn().mockReturnValue(authSession),
        getSession: vi.fn().mockResolvedValue(authSession),
      },
    } as unknown as ServiceContextValue;

    const { unmount: unmount3 } = render(
      <ServiceContext.Provider value={services3}>
        <RouterContext.Provider value={router3}>
          <ReaderPage />
        </RouterContext.Provider>
      </ServiceContext.Provider>,
    );

    await waitFor(() => expect(seriesGetById3).toHaveBeenCalledTimes(1));
    await act(async () => {
      resolveSeries3(secretSeries);
      useSecretModeStore.getState().hideSecretMode();
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(createCoordinator3).not.toHaveBeenCalled();
    expect(useBookshelfUiStateStore.getState().viewMode).toEqual({
      kind: "entrance",
    });
    expect(router3.replace).toHaveBeenCalledTimes(1);
    expect(router3.replace).toHaveBeenCalledWith("/");
    unmount3();
  });

  it("3段階設定プリセット解決（series > default > system・ローカル非適用・取得前操作保護・resyncCurrentWindow・手動保存優先）が仕様通り動作すること (AC-RD-25)", async () => {
    const createDriveFixture = (options: {
      readonly seriesPresetJson?: string | null;
      readonly readerSettingsRepo?: ReaderSettingsRepository;
      readonly mockSession?: ReturnType<typeof createMockCoordinatorSession>;
      readonly seriesGetById?: ReturnType<typeof vi.fn>;
    }) => {
      const sampleVolume: VolumeRecord = {
        id: "vol-preset-1",
        seriesId: "series-preset-1",
        volumeNumber: 1,
        volumeLabel: "第01巻",
        rawFileName: "preset-vol01.cbz",
        driveFileId: "drive-preset-1",
        parentFolderId: "root-1",
        rootFolderId: "root-1",
        fileSize: 1024,
        md5Checksum: "md5-preset-1",
        driveModifiedTime: 100,
        coverBlob: null,
        coverStatus: "pending",
        coverCropMode: "auto",
        coverPageIndex: 0,
        coverUpdatedAt: null,
        isTrashed: 0,
        addedAt: 1,
        updatedAt: 1,
      };
      const sampleSeries: SeriesRecord = {
        id: "series-preset-1",
        title: "プリセット検証作品",
        titleReading: "ぷりせっとけんしょうさくひん",
        authors: [],
        publisher: "",
        label: "",
        tags: [],
        synopsis: "",
        publicationStatus: "unknown",
        knownTotalVolumes: null,
        externalIds: {},
        metadataStatus: "pending",
        sourceTitleKeys: ["プリセット検証作品"],
        metadataLocked: false,
        representativeVolumeId: "vol-preset-1",
        readerPresetJson: options.seriesPresetJson ?? null,
        lastReadAt: null,
        addedAt: 1,
        updatedAt: 1,
        deletedAt: null,
      };
      const activeRoot: DriveSyncRootRecord = {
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
      const authSession: GoogleAuthSession = {
        email: "reader@example.com",
        accessToken: "token-preset",
        expiresAt: Date.now() + 60_000,
        hasAppDataScope: true,
      };
      const session = options.mockSession ?? createMockCoordinatorSession();
      const setReaderPreset = vi.fn().mockResolvedValue(sampleSeries);
      const seriesGetById =
        options.seriesGetById ?? vi.fn().mockResolvedValue(sampleSeries);
      const readerSettingsRepo =
        options.readerSettingsRepo ?? createMockReaderSettingsRepo();
      const services = {
        createCoordinatorSession: vi.fn(() => session.handle),
        zipIndexCacheRepo: createMockZipIndexCacheRepo(),
        readingProgressRepo: createMockReadingProgressRepo(),
        readerSettingsRepo,
        volumesRepo: {
          getById: vi.fn().mockResolvedValue(sampleVolume),
          listBySeriesId: vi.fn().mockResolvedValue([]),
        },
        seriesRepo: {
          getById: seriesGetById,
          updateLastReadAt: vi.fn().mockResolvedValue(sampleSeries),
          setReaderPreset,
        },
        driveSyncRootsRepo: {
          listActive: vi.fn().mockResolvedValue([activeRoot]),
        },
        googleAuthBridge: {
          getCachedSession: vi.fn().mockReturnValue(authSession),
          getSession: vi.fn().mockResolvedValue(authSession),
        },
        bookmarksRepo: createMockBookmarksRepo(),
        appBridge: new MockAppBridge(),
        volumeKeyBridge: new MockVolumeKeyBridge(),
        cloudBackupScheduler: new NoopCloudBackupScheduler(),
      } as unknown as ServiceContextValue;
      const router: RouterContextValue = {
        currentPath: "/read/volume/vol-preset-1",
        route: {
          name: "reader-volume",
          path: "/read/volume/vol-preset-1",
          volumeId: "vol-preset-1",
        },
        readerOriginState: {
          readerOrigin: "series-detail",
          seriesId: "series-preset-1",
          canGoBackFrom: "/series/series-preset-1",
        },
        navigate: vi.fn(),
        replace: vi.fn(),
        back: vi.fn(),
        exitReader: vi.fn(),
        isBackBlocked: false,
        setBackBlocked: vi.fn(),
      };
      window.history.replaceState(null, "", "/read/volume/vol-preset-1");
      useLocalReaderSessionStore.getState().clearSession();
      const rendered = render(
        <ServiceContext.Provider value={services}>
          <RouterContext.Provider value={router}>
            <ReaderPage />
          </RouterContext.Provider>
        </ServiceContext.Provider>,
      );
      return {
        ...rendered,
        session,
        router,
        setReaderPreset,
        seriesGetById,
        readerSettingsRepo,
        sampleSeries,
      };
    };

    // 1. Drive巻: 作品プリセットが全体既定に優先適用される (series > default > system)
    setWindowSize(1280, 800);
    const seriesPreset: ReaderSettings = {
      readingDirection: "ltr",
      spreadMode: "single",
      splitSpreadPages: true,
      autoCrop: true,
      shader: {
        sharpness: 0.35,
        whitePoint: 0.9,
        blackPoint: 0.05,
        gamma: 0.9,
      },
    };
    const defaultSettings: ReaderSettings = {
      readingDirection: "rtl",
      spreadMode: "spread",
      splitSpreadPages: false,
      autoCrop: false,
      shader: {
        sharpness: 0.1,
        whitePoint: 0.98,
        blackPoint: 0.01,
        gamma: 1.1,
      },
    };
    const driveCase1 = createDriveFixture({
      seriesPresetJson: serializeReaderSettingsV2(seriesPreset),
      readerSettingsRepo: createMockReaderSettingsRepo({
        getDefaultSettingsBundle: vi.fn(async () =>
          createSettingsBundle(defaultSettings),
        ),
      }),
    });
    await waitFor(() => {
      expect(getLatestShaderSheetProps()).toMatchObject({
        readingDirection: "ltr",
        spreadMode: "single",
        splitSpreadPages: true,
        autoCrop: true,
        shaderParams: seriesPreset.shader,
        settingsSource: "series",
        hasSeriesPreset: true,
        canSaveSeriesPreset: true,
      });
    });
    expect(getLatestCanvasProps().autoCrop).toBe(true);
    expect(getLatestHudProps()).toMatchObject({
      readingDirection: "ltr",
      spreadMode: "single",
      effectiveSpreadMode: "single",
      shaderModified: true,
    });
    driveCase1.unmount();

    // 2. Drive巻で getDefaultSettingsBundle 失敗時も作品プリセットがあれば warn 上で series プリセットを維持する
    diagnosticLogger.clear();
    const driveCaseFailDefault = createDriveFixture({
      seriesPresetJson: serializeReaderSettingsV2(seriesPreset),
      readerSettingsRepo: createMockReaderSettingsRepo({
        getDefaultSettingsBundle: vi.fn(async () => {
          throw new Error("default settings failed");
        }),
      }),
    });
    await waitFor(() => {
      expect(getLatestShaderSheetProps().settingsSource).toBe("series");
      expect(getLatestShaderSheetProps().hasSeriesPreset).toBe(true);
    });
    expect(diagnosticLogger.getEntries()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          level: "warn",
          scope: "reader",
          detail: expect.stringContaining("default settings failed"),
        }),
      ]),
    );
    driveCaseFailDefault.unmount();

    // 3. ローカル一時ZIPでは defaultSettings が適用され、作品プリセット機能は無効 (canSaveSeriesPreset=false)
    window.history.replaceState(null, "", "/read/local");
    const localSession = createMockCoordinatorSession();
    const { unmount: unmountLocal } = renderWithSession(
      {},
      () => localSession.handle,
      undefined,
      undefined,
      undefined,
      createMockReaderSettingsRepo({
        getDefaultSettingsBundle: vi.fn(async () =>
          createSettingsBundle(defaultSettings),
        ),
      }),
    );
    await waitFor(() => {
      expect(getLatestShaderSheetProps()).toMatchObject({
        readingDirection: "rtl",
        spreadMode: "spread",
        settingsSource: "default",
        hasSeriesPreset: false,
        canSaveSeriesPreset: false,
      });
    });
    unmountLocal();

    // 4. 取得完了前のユーザー操作保護 (readingDirection, splitSpreadPages, autoCrop を保護し、未操作 spreadMode/shader は解決適用＋resyncCurrentWindow)
    setWindowSize(1280, 800);
    const pendingDefaults1 = createDeferred<ReaderDefaultSettingsBundle>();
    const sessionPre1 = createMockCoordinatorSession({
      openArchive: vi.fn(async () => ({
        pageCount: 6,
        entries: [],
        fromIndexCache: false,
      })),
    });
    const { unmount: unmountPre1 } = renderWithSession(
      {},
      () => sessionPre1.handle,
      new File(["pre1"], "pre1.cbz"),
      undefined,
      undefined,
      createMockReaderSettingsRepo({
        getDefaultSettingsBundle: vi.fn(() => pendingDefaults1.promise),
      }),
    );
    await waitFor(() => {
      expect(getLatestCanvasProps().slots).toHaveLength(1);
    });
    act(() => {
      getLatestShaderSheetProps().onChangeReadingDirection?.("ltr");
      getLatestShaderSheetProps().onToggleSplitSpreadPages?.();
      getLatestShaderSheetProps().onToggleAutoCrop?.();
    });
    const cancelBeforeResolve1 =
      sessionPre1.api.cancelEpochBelow.mock.calls.length;
    await act(async () => {
      pendingDefaults1.resolve(
        createSettingsBundle({
          readingDirection: "rtl",
          spreadMode: "single",
          splitSpreadPages: false,
          autoCrop: false,
          shader: {
            sharpness: 0.4,
            whitePoint: 0.9,
            blackPoint: 0.05,
            gamma: 0.8,
          },
        }),
      );
      await flushMicrotasks();
    });
    expect(getLatestShaderSheetProps()).toMatchObject({
      readingDirection: "ltr",
      spreadMode: "single",
      splitSpreadPages: true,
      autoCrop: true,
      shaderParams: {
        sharpness: 0.4,
        whitePoint: 0.9,
        blackPoint: 0.05,
        gamma: 0.8,
      },
      settingsSource: "default",
    });
    expect(getLatestHudProps().effectiveSpreadMode).toBe("single");
    expect(sessionPre1.api.cancelEpochBelow).toHaveBeenCalledTimes(
      cancelBeforeResolve1 + 1,
    );
    unmountPre1();

    // 5a. 取得完了前に spreadMode と shader のみ手動変更（保存アクションなし）-> 遅延解決で未変更項目のみ適用＆resyncCurrentWindow
    setWindowSize(375, 667);
    const pendingDefaults2 = createDeferred<ReaderDefaultSettingsBundle>();
    const sessionPre2 = createMockCoordinatorSession({
      openArchive: vi.fn(async () => ({
        pageCount: 6,
        entries: [],
        fromIndexCache: false,
      })),
    });
    const { unmount: unmountPre2 } = renderWithSession(
      {},
      () => sessionPre2.handle,
      new File(["pre2"], "pre2.cbz"),
      undefined,
      undefined,
      createMockReaderSettingsRepo({
        getDefaultSettingsBundle: vi.fn(() => pendingDefaults2.promise),
      }),
    );
    await waitFor(() => {
      expect(getLatestCanvasProps().slots).toHaveLength(1);
    });
    act(() => {
      getLatestShaderSheetProps().onChangeSpreadMode?.("single");
      getLatestShaderSheetProps().onChangeShaderParams({
        sharpness: 0.7,
        whitePoint: 0.88,
        blackPoint: 0.1,
        gamma: 0.75,
      });
    });
    const cancelBeforeResolve2 =
      sessionPre2.api.cancelEpochBelow.mock.calls.length;
    await act(async () => {
      pendingDefaults2.resolve(
        createSettingsBundle({
          readingDirection: "ltr",
          spreadMode: "spread",
          splitSpreadPages: true,
          autoCrop: true,
          shader: {
            sharpness: 0.1,
            whitePoint: 0.95,
            blackPoint: 0.02,
            gamma: 1.1,
          },
        }),
      );
      await flushMicrotasks();
    });
    expect(getLatestShaderSheetProps()).toMatchObject({
      readingDirection: "ltr",
      spreadMode: "single",
      splitSpreadPages: true,
      autoCrop: true,
      shaderParams: {
        sharpness: 0.7,
        whitePoint: 0.88,
        blackPoint: 0.1,
        gamma: 0.75,
      },
      settingsSource: "default",
    });
    expect(sessionPre2.api.cancelEpochBelow).toHaveBeenCalledTimes(
      cancelBeforeResolve2 + 1,
    );
    unmountPre2();

    // 5b. getDefaultSettingsBundle() 解決前に手動保存（または解除）を実行 -> 遅延解決してもセッション設定・settingsSource・hasSeriesPreset が上書きされず不要な resync も走らない
    // 5b-1: ローカル全体既定保存後に初期 getDefaultSettingsBundle() が遅延解決
    window.history.replaceState(null, "", "/read/local");
    setWindowSize(375, 667);
    const pendingDefaultsSaveLocal =
      createDeferred<ReaderDefaultSettingsBundle>();
    const sessionSaveLocal = createMockCoordinatorSession({
      openArchive: vi.fn(async () => ({
        pageCount: 6,
        entries: [],
        fromIndexCache: false,
      })),
    });
    const { unmount: unmountSaveLocal } = renderWithSession(
      {},
      () => sessionSaveLocal.handle,
      new File(["pre2-save"], "pre2-save.cbz"),
      undefined,
      undefined,
      createMockReaderSettingsRepo({
        getDefaultSettingsBundle: vi.fn(() => pendingDefaultsSaveLocal.promise),
        saveDefaultSettings: vi.fn(async (s) => s),
      }),
    );
    await waitFor(() => {
      expect(getLatestCanvasProps().slots).toHaveLength(1);
    });
    await act(async () => {
      getLatestShaderSheetProps().onChangeSpreadMode?.("single");
      getLatestShaderSheetProps().onChangeShaderParams({
        sharpness: 0.7,
        whitePoint: 0.88,
        blackPoint: 0.1,
        gamma: 0.75,
      });
      await getLatestShaderSheetProps().onSaveDefault();
    });
    const cancelBeforeResolveSaveLocal =
      sessionSaveLocal.api.cancelEpochBelow.mock.calls.length;
    await act(async () => {
      pendingDefaultsSaveLocal.resolve(
        createSettingsBundle({
          readingDirection: "ltr",
          spreadMode: "spread",
          splitSpreadPages: true,
          autoCrop: true,
          shader: {
            sharpness: 0.1,
            whitePoint: 0.95,
            blackPoint: 0.02,
            gamma: 1.1,
          },
        }),
      );
      await flushMicrotasks();
    });
    expect(getLatestShaderSheetProps()).toMatchObject({
      readingDirection: "rtl",
      spreadMode: "single",
      splitSpreadPages: false,
      autoCrop: false,
      shaderParams: {
        sharpness: 0.7,
        whitePoint: 0.88,
        blackPoint: 0.1,
        gamma: 0.75,
      },
      settingsSource: "default",
      hasSeriesPreset: false,
    });
    expect(sessionSaveLocal.api.cancelEpochBelow).toHaveBeenCalledTimes(
      cancelBeforeResolveSaveLocal,
    );
    unmountSaveLocal();

    // 5b-2: Drive巻で作品別保存後に初期 getDefaultSettingsBundle() が遅延解決
    setWindowSize(1280, 800);
    const pendingDefaultsDriveSave =
      createDeferred<ReaderDefaultSettingsBundle>();
    const sessionDriveSave = createMockCoordinatorSession({
      openArchive: vi.fn(async () => ({
        pageCount: 6,
        entries: [],
        fromIndexCache: false,
      })),
    });
    const driveSaveCtx = createDriveFixture({
      seriesPresetJson: null,
      mockSession: sessionDriveSave,
      readerSettingsRepo: createMockReaderSettingsRepo({
        getDefaultSettingsBundle: vi.fn(() => pendingDefaultsDriveSave.promise),
      }),
    });
    await waitFor(() => {
      expect(getLatestCanvasProps().slots).toHaveLength(1);
    });
    await act(async () => {
      getLatestShaderSheetProps().onChangeShaderParams({
        sharpness: 0.65,
        whitePoint: 0.92,
        blackPoint: 0.04,
        gamma: 0.95,
      });
      await getLatestShaderSheetProps().onSaveSeriesPreset?.();
    });
    expect(getLatestShaderSheetProps()).toMatchObject({
      hasSeriesPreset: true,
      settingsSource: "series",
    });
    const cancelBeforeDriveSaveResolve =
      sessionDriveSave.api.cancelEpochBelow.mock.calls.length;
    await act(async () => {
      pendingDefaultsDriveSave.resolve(
        createSettingsBundle({
          readingDirection: "ltr",
          spreadMode: "single",
          splitSpreadPages: true,
          autoCrop: true,
          shader: DEFAULT_SHADER_CORRECTION_PARAMS,
        }),
      );
      await flushMicrotasks();
    });
    expect(getLatestShaderSheetProps()).toMatchObject({
      readingDirection: "rtl",
      spreadMode: "auto",
      splitSpreadPages: false,
      autoCrop: false,
      shaderParams: {
        sharpness: 0.65,
        whitePoint: 0.92,
        blackPoint: 0.04,
        gamma: 0.95,
      },
      hasSeriesPreset: true,
      settingsSource: "series",
    });
    expect(sessionDriveSave.api.cancelEpochBelow).toHaveBeenCalledTimes(
      cancelBeforeDriveSaveResolve,
    );
    driveSaveCtx.unmount();

    // 5b-3: Drive巻（作品プリセットあり）で初期 getDefaultSettingsBundle() 解決前に作品別設定を解除 -> 遅延解決で古いプリセットに戻らない
    const pendingDefaultsDriveClear =
      createDeferred<ReaderDefaultSettingsBundle>();
    const clearedFallbackDefaults: ReaderSettings = {
      readingDirection: "rtl",
      spreadMode: "auto",
      splitSpreadPages: false,
      autoCrop: true,
      shader: DEFAULT_SHADER_CORRECTION_PARAMS,
    };
    const sessionDriveClear = createMockCoordinatorSession({
      openArchive: vi.fn(async () => ({
        pageCount: 6,
        entries: [],
        fromIndexCache: false,
      })),
    });
    const driveClearCtx = createDriveFixture({
      seriesPresetJson: serializeReaderSettingsV2(seriesPreset),
      mockSession: sessionDriveClear,
      readerSettingsRepo: createMockReaderSettingsRepo({
        getDefaultSettingsBundle: vi.fn(
          () => pendingDefaultsDriveClear.promise,
        ),
        getDefaultSettings: vi
          .fn()
          .mockResolvedValueOnce(clearedFallbackDefaults),
      }),
    });
    await waitFor(() => {
      expect(getLatestCanvasProps().slots).toHaveLength(1);
    });
    await act(async () => {
      await getLatestShaderSheetProps().onClearSeriesPreset?.();
    });
    expect(getLatestShaderSheetProps()).toMatchObject({
      hasSeriesPreset: false,
      settingsSource: "default",
      readingDirection: "rtl",
      spreadMode: "auto",
      splitSpreadPages: false,
      autoCrop: true,
    });
    const cancelBeforeDriveClearResolve =
      sessionDriveClear.api.cancelEpochBelow.mock.calls.length;
    await act(async () => {
      pendingDefaultsDriveClear.resolve(createSettingsBundle(defaultSettings));
      await flushMicrotasks();
    });
    expect(getLatestShaderSheetProps()).toMatchObject({
      hasSeriesPreset: false,
      settingsSource: "default",
      readingDirection: "rtl",
      spreadMode: "auto",
      splitSpreadPages: false,
      autoCrop: true,
    });
    expect(sessionDriveClear.api.cancelEpochBelow).toHaveBeenCalledTimes(
      cancelBeforeDriveClearResolve,
    );
    driveClearCtx.unmount();

    // 5b-4: Drive事前検証中に onSaveDefault() を実行済みの場合、seriesPresetJson 解決後の startArchiveRuntime でも上書きしない
    const pendingSeriesForManualSave = createDeferred<SeriesRecord | null>();
    const drivePreSaveSeries: SeriesRecord = {
      id: "series-preset-1",
      title: "プリセット検証作品",
      titleReading: "ぷりせっとけんしょうさくひん",
      authors: [],
      publisher: "",
      label: "",
      tags: [],
      synopsis: "",
      publicationStatus: "unknown",
      knownTotalVolumes: null,
      externalIds: {},
      metadataStatus: "pending",
      sourceTitleKeys: ["プリセット検証作品"],
      metadataLocked: false,
      representativeVolumeId: "vol-preset-1",
      readerPresetJson: serializeReaderSettingsV2(seriesPreset),
      lastReadAt: null,
      addedAt: 1,
      updatedAt: 1,
      deletedAt: null,
    };
    const drivePreSaveCtx = createDriveFixture({
      seriesGetById: vi.fn(() => pendingSeriesForManualSave.promise),
      readerSettingsRepo: createMockReaderSettingsRepo({
        getDefaultSettingsBundle: vi.fn(async () =>
          createSettingsBundle(defaultSettings),
        ),
        saveDefaultSettings: vi.fn(async (s) => s),
      }),
    });
    await waitFor(() => {
      expect(drivePreSaveCtx.seriesGetById).toHaveBeenCalledTimes(1);
    });
    await act(async () => {
      getLatestShaderSheetProps().onChangeSpreadMode?.("spread");
      await getLatestShaderSheetProps().onSaveDefault();
    });
    await act(async () => {
      pendingSeriesForManualSave.resolve(drivePreSaveSeries);
      await flushMicrotasks();
    });
    await waitFor(() => {
      expect(drivePreSaveCtx.session.api.openArchive).toHaveBeenCalledTimes(1);
    });
    expect(getLatestShaderSheetProps()).toMatchObject({
      readingDirection: "rtl",
      spreadMode: "spread",
      splitSpreadPages: false,
      autoCrop: false,
      hasSeriesPreset: false,
      settingsSource: "default",
    });
    drivePreSaveCtx.unmount();

    // 6. tempSpreadActive 中に getDefaultSettingsBundle が spreadMode: "spread" で解決 -> tempSpreadActive=false 正規化＆resync
    window.history.replaceState(null, "", "/read/local");
    setWindowSize(375, 667);
    const pendingDefaults3 = createDeferred<ReaderDefaultSettingsBundle>();
    const sessionPre3 = createMockCoordinatorSession({
      openArchive: vi.fn(async () => ({
        pageCount: 4,
        entries: [],
        fromIndexCache: false,
      })),
    });
    const { unmount: unmountPre3 } = renderWithSession(
      {},
      () => sessionPre3.handle,
      new File(["pre3"], "pre3.cbz"),
      undefined,
      undefined,
      createMockReaderSettingsRepo({
        getDefaultSettingsBundle: vi.fn(() => pendingDefaults3.promise),
      }),
    );
    await waitFor(() => {
      expect(getLatestCanvasProps().slots).toHaveLength(1);
    });
    enableGestureFakeTimers();
    const surface3 = screen.getByTestId("reader-interaction-surface");
    mockSurfaceRect(surface3, { left: 0, width: 375, top: 0, height: 667 });
    fireEvent.click(surface3, { clientX: 187, clientY: 560 });
    await advanceTapDelay();
    await act(async () => {
      await flushMicrotasks();
    });
    expect(getLatestHudProps().isTempSpreadActive).toBe(true);
    await act(async () => {
      pendingDefaults3.resolve(
        createSettingsBundle({
          ...DEFAULT_READER_SETTINGS,
          spreadMode: "spread",
        }),
      );
      await flushMicrotasks();
    });
    expect(getLatestHudProps().effectiveSpreadMode).toBe("spread");
    expect(getLatestHudProps().isTempSpreadActive).toBe(false);
    unmountPre3();
    vi.useRealTimers();
  });

  it("Drive巻オープン時にgetDefaultSettings()がseriesRepo.getByIdと並行起動され、有効な作品別プリセットが未解決段階から即時適用されて重複resyncが発生しないこと (AC-RD-25)", async () => {
    setWindowSize(1280, 800);
    const sampleVolume: VolumeRecord = {
      id: "vol-parallel-1",
      seriesId: "series-parallel-1",
      volumeNumber: 1,
      volumeLabel: "第01巻",
      rawFileName: "parallel-vol01.cbz",
      driveFileId: "drive-parallel-1",
      parentFolderId: "root-1",
      rootFolderId: "root-1",
      fileSize: 2048,
      md5Checksum: "md5-parallel-1",
      driveModifiedTime: 100,
      coverBlob: null,
      coverStatus: "pending",
      coverCropMode: "auto",
      coverPageIndex: 0,
      coverUpdatedAt: null,
      isTrashed: 0,
      addedAt: 1,
      updatedAt: 1,
    };
    const baseSeries: SeriesRecord = {
      id: "series-parallel-1",
      title: "並行設定検証作品",
      titleReading: "へいこうせっていけんしょうさくひん",
      authors: [],
      publisher: "",
      label: "",
      tags: [],
      synopsis: "",
      publicationStatus: "unknown",
      knownTotalVolumes: null,
      externalIds: {},
      metadataStatus: "pending",
      sourceTitleKeys: ["並行設定検証作品"],
      metadataLocked: false,
      representativeVolumeId: "vol-parallel-1",
      readerPresetJson: null,
      lastReadAt: null,
      addedAt: 1,
      updatedAt: 1,
      deletedAt: null,
    };
    const activeRoot: DriveSyncRootRecord = {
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
    const authSession: GoogleAuthSession = {
      email: "reader@example.com",
      accessToken: "token-parallel",
      expiresAt: Date.now() + 60_000,
      hasAppDataScope: true,
    };
    const seriesPreset: ReaderSettings = {
      readingDirection: "ltr",
      spreadMode: "single",
      splitSpreadPages: true,
      autoCrop: true,
      shader: {
        sharpness: 0.45,
        whitePoint: 0.91,
        blackPoint: 0.04,
        gamma: 0.85,
      },
    };
    const otherDefaults: ReaderSettings = {
      readingDirection: "rtl",
      spreadMode: "spread",
      splitSpreadPages: false,
      autoCrop: false,
      shader: {
        sharpness: 0.15,
        whitePoint: 0.97,
        blackPoint: 0.01,
        gamma: 1.15,
      },
    };

    const mountParallelDrive = (options: {
      readonly seriesGetById: ReturnType<typeof vi.fn>;
      readonly getDefaultSettingsBundle: ReturnType<typeof vi.fn>;
      readonly mockSession?: ReturnType<typeof createMockCoordinatorSession>;
    }) => {
      const session = options.mockSession ?? createMockCoordinatorSession();
      const services = {
        createCoordinatorSession: vi.fn(() => session.handle),
        zipIndexCacheRepo: createMockZipIndexCacheRepo(),
        readingProgressRepo: createMockReadingProgressRepo(),
        readerSettingsRepo: createMockReaderSettingsRepo({
          getDefaultSettingsBundle: options.getDefaultSettingsBundle,
        }),
        volumesRepo: {
          getById: vi.fn().mockResolvedValue(sampleVolume),
          listBySeriesId: vi.fn().mockResolvedValue([]),
        },
        seriesRepo: {
          getById: options.seriesGetById,
          updateLastReadAt: vi.fn().mockResolvedValue(baseSeries),
        },
        driveSyncRootsRepo: {
          listActive: vi.fn().mockResolvedValue([activeRoot]),
        },
        googleAuthBridge: {
          getCachedSession: vi.fn().mockReturnValue(authSession),
          getSession: vi.fn().mockResolvedValue(authSession),
        },
        bookmarksRepo: createMockBookmarksRepo(),
        appBridge: new MockAppBridge(),
        volumeKeyBridge: new MockVolumeKeyBridge(),
        cloudBackupScheduler: new NoopCloudBackupScheduler(),
      } as unknown as ServiceContextValue;
      const router: RouterContextValue = {
        currentPath: "/read/volume/vol-parallel-1",
        route: {
          name: "reader-volume",
          path: "/read/volume/vol-parallel-1",
          volumeId: "vol-parallel-1",
        },
        readerOriginState: {
          readerOrigin: "bookshelf",
          seriesId: null,
          canGoBackFrom: "/",
        },
        navigate: vi.fn(),
        replace: vi.fn(),
        back: vi.fn(),
        exitReader: vi.fn(),
        isBackBlocked: false,
        setBackBlocked: vi.fn(),
      };
      window.history.replaceState(null, "", "/read/volume/vol-parallel-1");
      useLocalReaderSessionStore.getState().clearSession();
      const rendered = render(
        <ServiceContext.Provider value={services}>
          <RouterContext.Provider value={router}>
            <ReaderPage />
          </RouterContext.Provider>
        </ServiceContext.Provider>,
      );
      return { ...rendered, session };
    };

    // 1. seriesRepo.getById 解決前から getDefaultSettingsBundle() が並行起動され、有効な作品別プリセットが未解決段階から即時適用・重複resyncなし
    const pendingSeries1 = createDeferred<SeriesRecord | null>();
    const pendingDefaults1 = createDeferred<ReaderDefaultSettingsBundle>();
    const getDefaultSettingsBundle1 = vi.fn(() => pendingDefaults1.promise);
    const seriesGetById1 = vi.fn(() => pendingSeries1.promise);
    const session1 = createMockCoordinatorSession({
      openArchive: vi.fn(async () => ({
        pageCount: 6,
        entries: [],
        fromIndexCache: false,
      })),
    });
    const ctx1 = mountParallelDrive({
      seriesGetById: seriesGetById1,
      getDefaultSettingsBundle: getDefaultSettingsBundle1,
      mockSession: session1,
    });

    await waitFor(() => {
      expect(seriesGetById1).toHaveBeenCalledTimes(1);
    });
    // seriesRepo.getById がまだ未解決の時点で getDefaultSettingsBundle() が既に起動していること
    expect(getDefaultSettingsBundle1).toHaveBeenCalledTimes(1);

    await act(async () => {
      pendingSeries1.resolve({
        ...baseSeries,
        readerPresetJson: serializeReaderSettingsV2(seriesPreset),
      });
      await flushMicrotasks();
    });
    await waitFor(() => {
      expect(getLatestCanvasProps().slots).toHaveLength(1);
    });

    // getDefaultSettingsBundle() 未解決のまま、作品別プリセット設定が初回描画から即時適用されていること
    expect(getLatestShaderSheetProps()).toMatchObject({
      readingDirection: "ltr",
      spreadMode: "single",
      splitSpreadPages: true,
      autoCrop: true,
      shaderParams: seriesPreset.shader,
      settingsSource: "series",
      hasSeriesPreset: true,
    });
    expect(getLatestHudProps()).toMatchObject({
      readingDirection: "ltr",
      spreadMode: "single",
      effectiveSpreadMode: "single",
      shaderModified: true,
    });
    expect(getLatestCanvasProps().autoCrop).toBe(true);

    const cancelBeforeLateDefault =
      session1.api.cancelEpochBelow.mock.calls.length;
    await act(async () => {
      pendingDefaults1.resolve(createSettingsBundle(otherDefaults));
      await flushMicrotasks();
    });
    expect(getLatestShaderSheetProps()).toMatchObject({
      readingDirection: "ltr",
      spreadMode: "single",
      splitSpreadPages: true,
      autoCrop: true,
      shaderParams: seriesPreset.shader,
      settingsSource: "series",
      hasSeriesPreset: true,
    });
    expect(session1.api.cancelEpochBelow).toHaveBeenCalledTimes(
      cancelBeforeLateDefault,
    );
    ctx1.unmount();

    // 2. 作品プリセット未設定のDrive巻では getDefaultSettingsBundle() 未解決でもオープンがブロックされず、解決後に全体既定を適用＋resyncすること
    const pendingDefaults2 = createDeferred<ReaderDefaultSettingsBundle>();
    const session2 = createMockCoordinatorSession({
      openArchive: vi.fn(async () => ({
        pageCount: 6,
        entries: [],
        fromIndexCache: false,
      })),
    });
    const ctx2 = mountParallelDrive({
      seriesGetById: vi.fn().mockResolvedValue(baseSeries),
      getDefaultSettingsBundle: vi.fn(() => pendingDefaults2.promise),
      mockSession: session2,
    });
    await waitFor(() => {
      expect(getLatestCanvasProps().slots).toHaveLength(1);
    });
    expect(getLatestShaderSheetProps()).toMatchObject({
      readingDirection: "rtl",
      spreadMode: "auto",
      settingsSource: "system",
      hasSeriesPreset: false,
    });
    const cancelBeforeDefaults2 =
      session2.api.cancelEpochBelow.mock.calls.length;
    await act(async () => {
      pendingDefaults2.resolve(
        createSettingsBundle({
          ...otherDefaults,
          spreadMode: "single",
          readingDirection: "ltr",
        }),
      );
      await flushMicrotasks();
    });
    expect(getLatestShaderSheetProps()).toMatchObject({
      readingDirection: "ltr",
      spreadMode: "single",
      settingsSource: "default",
      hasSeriesPreset: false,
    });
    expect(session2.api.cancelEpochBelow).toHaveBeenCalledTimes(
      cancelBeforeDefaults2 + 1,
    );
    ctx2.unmount();

    // 3. 事前検証中の早期手動操作保護（autoCrop）＋ 事前検証中/ランタイム開始後の getDefaultSettingsBundle() reject ガード分岐
    diagnosticLogger.clear();
    const pendingSeries3 = createDeferred<SeriesRecord | null>();
    const pendingDefaultsFailActive =
      createDeferred<ReaderDefaultSettingsBundle>();
    const ctx3 = mountParallelDrive({
      seriesGetById: vi.fn(() => pendingSeries3.promise),
      getDefaultSettingsBundle: vi.fn(() => pendingDefaultsFailActive.promise),
    });
    await waitFor(() => {
      expect(getLatestShaderSheetProps().isOpen).toBe(false);
    });
    // 事前検証中に autoCrop を手動操作（false -> true）
    act(() => {
      getLatestShaderSheetProps().onToggleAutoCrop?.();
    });
    // 事前検証稼働中に getDefaultSettingsBundle() が失敗 -> warn 記録し続行
    await act(async () => {
      pendingDefaultsFailActive.reject(new Error("prevalidation fail"));
      await flushMicrotasks();
    });
    expect(diagnosticLogger.getEntries()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          level: "warn",
          scope: "reader",
          detail: expect.stringContaining("prevalidation fail"),
        }),
      ]),
    );
    await act(async () => {
      pendingSeries3.resolve({
        ...baseSeries,
        readerPresetJson: serializeReaderSettingsV2({
          ...seriesPreset,
          autoCrop: false,
        }),
      });
      await flushMicrotasks();
    });
    await waitFor(() => {
      expect(getLatestCanvasProps().slots).toHaveLength(1);
    });
    expect(getLatestShaderSheetProps()).toMatchObject({
      readingDirection: "ltr",
      autoCrop: true,
      settingsSource: "series",
      hasSeriesPreset: true,
    });
    ctx3.unmount();

    // 事前検証中にアンマウント後の reject -> warn 記録なし
    diagnosticLogger.clear();
    const pendingSeries4 = createDeferred<SeriesRecord | null>();
    const pendingDefaultsFailUnmount =
      createDeferred<ReaderDefaultSettingsBundle>();
    const ctx4 = mountParallelDrive({
      seriesGetById: vi.fn(() => pendingSeries4.promise),
      getDefaultSettingsBundle: vi.fn(() => pendingDefaultsFailUnmount.promise),
    });
    await waitFor(() => {
      expect(ctx4.container).toBeTruthy();
    });
    await act(async () => {
      await flushMicrotasks();
    });
    ctx4.unmount();
    await act(async () => {
      pendingDefaultsFailUnmount.reject(new Error("unmounted prevalidation"));
      await flushMicrotasks();
    });
    expect(diagnosticLogger.getEntries()).toEqual([]);

    // ランタイム起動後 TR-08 終了後の reject -> warn 記録なし
    diagnosticLogger.clear();
    const pendingDefaultsFailAfterClose =
      createDeferred<ReaderDefaultSettingsBundle>();
    const ctx5 = mountParallelDrive({
      seriesGetById: vi.fn().mockResolvedValue(baseSeries),
      getDefaultSettingsBundle: vi.fn(
        () => pendingDefaultsFailAfterClose.promise,
      ),
    });
    await waitFor(() => {
      expect(getLatestCanvasProps().slots).toHaveLength(1);
    });
    act(() => {
      getLatestHudProps().onClose();
    });
    diagnosticLogger.clear();
    await act(async () => {
      pendingDefaultsFailAfterClose.reject(new Error("after close reject"));
      await flushMicrotasks();
    });
    expect(diagnosticLogger.getEntries()).toEqual([]);
    ctx5.unmount();
  });

  it("splitSpreadPages半裁表示・1/2↔2/2ゼロRPC切替・前頁未知寸法の遅延2/2着地・最終頁2/2完了境界・レジューム1/2着地が仕様通り動作すること (AC-RD-22)", async () => {
    setWindowSize(375, 667);
    const pageBitmaps = new Map<number, ImageBitmap>([
      [0, createFakeBitmap(1600, 1000)], // 半裁対象 (1.6 >= 1.2)
      [1, createFakeBitmap(800, 1200)], // 縦長 (非半裁)
      [2, createFakeBitmap(1400, 1000)], // 半裁対象 (1.4 >= 1.2)
      [3, createFakeBitmap(1500, 1000)], // 最終頁・半裁対象
    ]);
    const staleCachedEntries = createSampleZipEntries(4);
    const freshEntries = createSampleZipEntries(4);
    const putCalls: Array<{
      readonly currentPageIndex: number;
      readonly readStatus: string;
    }> = [];
    const progressRepo = createMockReadingProgressRepo({
      get: vi.fn(async () => ({
        targetKey: "local:split-half.cbz:10",
        volumeId: null,
        currentPageIndex: 0,
        totalPageCount: 4,
        readStatus: "reading" as const,
        spreadPageOffset: 0 as const,
        lastReadAt: 1000,
        updatedAt: 1000,
      })),
      put: vi.fn(async (input) => {
        putCalls.push({
          currentPageIndex: input.currentPageIndex,
          readStatus: input.readStatus,
        });
      }),
    });
    const settingsRepo = createMockReaderSettingsRepo({
      getDefaultSettingsBundle: vi.fn(async () =>
        createSettingsBundle({
          ...DEFAULT_READER_SETTINGS,
          splitSpreadPages: true,
        }),
      ),
    });
    const mockSession = createMockCoordinatorSession({
      openArchive: vi.fn(async () => ({
        pageCount: 4,
        entries: freshEntries,
        fromIndexCache: false,
      })),
      requestVisiblePages: vi.fn(async (pageIndices, _prefetch, epoch) =>
        pageIndices.map((idx: number) =>
          createReadyFrame(idx, epoch, pageBitmaps.get(idx)),
        ),
      ),
    });

    const { unmount } = renderWithSession(
      {},
      () => mockSession.handle,
      new File(["split-half"], "split-half.cbz"),
      undefined,
      progressRepo,
      settingsRepo,
    );

    // 1. レジューム復帰時: ページ0 (1/2, rtl -> cropHalf: "right")、前へ無効、次へ有効
    await waitFor(() => {
      expect(getLatestCanvasProps().slots).toEqual([
        {
          slot: { pageIndex: 0, position: "center", cropHalf: "right" },
          frame: expect.objectContaining({ status: "ready", pageIndex: 0 }),
        },
      ]);
    });
    expect(getLatestHudProps()).toMatchObject({
      currentPageIndex: 0,
      pageIndicatorText: "1 (1/2) / 4",
      isPrevDisabled: true,
      isNextDisabled: false,
    });
    enableGestureFakeTimers();

    // 2. 1/2 -> 2/2: Worker 通信ゼロの UV 切替 (cropHalf: "left"), 先頭頁でも 2/2 は前へ有効
    const rpcBeforeHalf = mockSession.api.requestVisiblePages.mock.calls.length;
    const cancelBeforeHalf = mockSession.api.cancelEpochBelow.mock.calls.length;
    const putBeforeHalf = putCalls.length;
    act(() => {
      getLatestHudProps().onNextPage();
    });
    await advanceSlideAnimation();
    expect(mockSession.api.requestVisiblePages).toHaveBeenCalledTimes(
      rpcBeforeHalf,
    );
    expect(mockSession.api.cancelEpochBelow).toHaveBeenCalledTimes(
      cancelBeforeHalf,
    );
    expect(getLatestCanvasProps().slots).toEqual([
      {
        slot: { pageIndex: 0, position: "center", cropHalf: "left" },
        frame: expect.objectContaining({ status: "ready", pageIndex: 0 }),
      },
    ]);
    expect(getLatestHudProps()).toMatchObject({
      currentPageIndex: 0,
      pageIndicatorText: "1 (2/2) / 4",
      isPrevDisabled: false,
      isNextDisabled: false,
    });
    expect(putCalls).toHaveLength(putBeforeHalf + 1);

    // 3. 2/2 -> 1/2 戻りも Worker 通信ゼロ
    act(() => {
      getLatestHudProps().onPrevPage();
    });
    await advanceSlideAnimation();
    expect(mockSession.api.requestVisiblePages).toHaveBeenCalledTimes(
      rpcBeforeHalf,
    );
    expect(getLatestHudProps().pageIndicatorText).toBe("1 (1/2) / 4");
    expect(getLatestHudProps().isPrevDisabled).toBe(true);

    // 4. 半裁設定リセット/トグル・rtl/ltr 切替で splitHalfStep=0 へ正規化 (Worker RPC なし)
    act(() => {
      getLatestHudProps().onNextPage(); // 0 (2/2)
    });
    await advanceSlideAnimation();
    expect(getLatestHudProps().pageIndicatorText).toBe("1 (2/2) / 4");
    act(() => {
      getLatestHudProps().onToggleReadingDirection?.(); // rtl -> ltr -> step 0 ("left")
    });
    expect(getLatestHudProps().pageIndicatorText).toBe("1 (1/2) / 4");
    expect(getLatestCanvasProps().slots[0]?.slot.cropHalf).toBe("left");
    act(() => {
      getLatestShaderSheetProps().onChangeReadingDirection?.("ltr"); // 同一方向は no-op
    });
    act(() => {
      getLatestShaderSheetProps().onToggleSplitSpreadPages?.(); // OFF -> step 0
    });
    expect(getLatestHudProps().pageIndicatorText).toBe("1 / 4");
    act(() => {
      getLatestShaderSheetProps().onToggleSplitSpreadPages?.(); // ON -> step 0
      getLatestHudProps().onToggleReadingDirection?.(); // ltr -> rtl
    });
    expect(getLatestHudProps().pageIndicatorText).toBe("1 (1/2) / 4");
    unmount();
    vi.useRealTimers();

    // 5. 未知寸法の前頁戻り遅延 2/2 着地 & 最終頁 1/2->2/2 完了境界 & L1キャッシュヒット遅延解決 & repairFromIndexCache リセット
    window.history.replaceState(null, "", "/read/local");
    const putCalls2: Array<{
      readonly currentPageIndex: number;
      readonly readStatus: string;
    }> = [];
    const progressRepo2 = createMockReadingProgressRepo({
      get: vi.fn(async () => ({
        targetKey: "local:split-jump.cbz:10",
        volumeId: null,
        currentPageIndex: 3,
        totalPageCount: 4,
        readStatus: "reading" as const,
        spreadPageOffset: 0 as const,
        lastReadAt: 1000,
        updatedAt: 1000,
      })),
      put: vi.fn(async (input) => {
        putCalls2.push({
          currentPageIndex: input.currentPageIndex,
          readStatus: input.readStatus,
        });
      }),
    });
    const session2 = createMockCoordinatorSession({
      openArchive: vi.fn(async () => ({
        pageCount: 4,
        entries: freshEntries,
        fromIndexCache: false,
      })),
      requestVisiblePages: vi.fn(async (pageIndices, _prefetch, epoch) => {
        // page 2 を最初の近傍先読みでは空にし、未知寸法のままにする
        if (
          epoch === 1 &&
          pageIndices.includes(2) &&
          pageIndices.length === 1
        ) {
          return [];
        }
        return pageIndices.map((idx: number) =>
          createReadyFrame(idx, epoch, pageBitmaps.get(idx)),
        );
      }),
    });

    const { unmount: unmount2 } = renderWithSession(
      {},
      () => session2.handle,
      new File(["split-jump"], "split-jump.cbz"),
      undefined,
      progressRepo2,
      settingsRepo,
    );

    // 最終頁 3 (1/2): readStatus="reading", 次へ有効
    await waitFor(() => {
      expect(getLatestCanvasProps().slots).toEqual([
        {
          slot: { pageIndex: 3, position: "center", cropHalf: "right" },
          frame: expect.objectContaining({ status: "ready", pageIndex: 3 }),
        },
      ]);
    });
    expect(getLatestHudProps()).toMatchObject({
      currentPageIndex: 3,
      pageIndicatorText: "4 (1/2) / 4",
      isNextDisabled: false,
    });
    expect(putCalls2.at(-1)).toEqual({
      currentPageIndex: 3,
      readStatus: "reading",
    });
    enableGestureFakeTimers();

    // 最終頁 3 (1/2) -> 3 (2/2): completed かつ 次へ disabled
    act(() => {
      getLatestHudProps().onNextPage();
    });
    await advanceSlideAnimation();
    expect(getLatestHudProps()).toMatchObject({
      currentPageIndex: 3,
      pageIndicatorText: "4 (2/2) / 4",
      isNextDisabled: true,
    });
    expect(putCalls2.at(-1)).toEqual({
      currentPageIndex: 3,
      readStatus: "completed",
    });

    // 3 (2/2) -> 3 (1/2) -> 未知寸法だった page 2 へ前戻り -> 遅延 2/2 着地 ("3 (2/2) / 4")
    act(() => {
      getLatestHudProps().onPrevPage(); // 3 (1/2)
    });
    await advanceSlideAnimation();
    act(() => {
      getLatestHudProps().onPrevPage(); // -> 2 (pendingSplitHalfLanding="second" -> resolved step=1)
    });
    await advanceSlideAnimation();
    await act(async () => {
      await flushMicrotasks();
    });
    expect(getLatestHudProps()).toMatchObject({
      currentPageIndex: 2,
      pageIndicatorText: "3 (2/2) / 4",
    });

    // 2 (2/2) -> 2 (1/2) -> 未知寸法だった page 1 (縦長) へ前戻り -> pending 解決で step=0 ("2 / 4")
    act(() => {
      getLatestHudProps().onPrevPage(); // 2 (1/2)
    });
    await advanceSlideAnimation();
    act(() => {
      getLatestHudProps().onPrevPage(); // -> 1 (800x1200 portrait -> step=0)
    });
    await advanceSlideAnimation();
    await act(async () => {
      await flushMicrotasks();
    });
    expect(getLatestHudProps()).toMatchObject({
      currentPageIndex: 1,
      pageIndicatorText: "2 / 4",
    });

    // 1 -> 0: L1 キャッシュヒット経路の resolvePendingSplitHalfLanding も検証
    const spyL1Page0 = createReadyFrame(0, 1, createFakeBitmap(1600, 1000));
    vi.spyOn(L1PageCache.prototype, "get").mockReturnValueOnce(spyL1Page0);
    act(() => {
      getLatestHudProps().onPrevPage(); // -> 0 (L1ヒット -> step=1 "1 (2/2) / 4")
    });
    await advanceSlideAnimation();
    await act(async () => {
      await flushMicrotasks();
    });
    expect(getLatestHudProps().pageIndicatorText).toBe("1 (2/2) / 4");
    unmount2();
    vi.useRealTimers();

    // 6. repairFromIndexCache 時に splitHalfStep=0 へリセットされること
    window.history.replaceState(null, "", "/read/local");
    let repairOpenCount = 0;
    const repairRepo = createMockZipIndexCacheRepo({
      get: vi.fn(async () => staleCachedEntries),
    });
    const repairSession = createMockCoordinatorSession({
      openArchive: vi.fn(async () => {
        repairOpenCount += 1;
        return repairOpenCount === 1
          ? { pageCount: 4, entries: staleCachedEntries, fromIndexCache: true }
          : { pageCount: 4, entries: freshEntries, fromIndexCache: false };
      }),
      requestVisiblePages: vi.fn(async (pageIndices, _prefetch, epoch) => {
        if (epoch === 2 && pageIndices.includes(1)) {
          return [createErrorFrame(1, epoch, "CORRUPT_ZIP", "stale")];
        }
        return pageIndices.map((idx: number) =>
          createReadyFrame(idx, epoch, pageBitmaps.get(idx)),
        );
      }),
    });
    renderWithSession(
      {},
      () => repairSession.handle,
      new File(["split-repair"], "split-repair.cbz"),
      repairRepo,
      undefined,
      settingsRepo,
    );
    await waitFor(() => {
      expect(getLatestCanvasProps().slots).toHaveLength(1);
    });
    enableGestureFakeTimers();
    act(() => {
      getLatestHudProps().onNextPage(); // 0 (2/2)
    });
    await advanceSlideAnimation();
    expect(getLatestHudProps().pageIndicatorText).toBe("1 (2/2) / 4");
    act(() => {
      getLatestHudProps().onNextPage(); // -> 1 (CORRUPT_ZIP -> repair -> step=0)
    });
    await advanceSlideAnimation();
    await act(async () => {
      await flushMicrotasks();
    });
    expect(getLatestHudProps().currentPageIndex).toBe(1);
    vi.useRealTimers();
  });

  it("2D固定タップ領域とワンタップ一時見開き（表紙強制ペア・1ページずらし・半裁一時解除・手動復帰・自動解除・isOpeningガード）が仕様通り動作すること (AC-RD-23)", async () => {
    setWindowSize(375, 667);
    const openDeferred = createDeferred<OpenArchiveResult>();
    const pageBitmaps = new Map<number, ImageBitmap>([
      [0, createFakeBitmap(800, 1200)],
      [1, createFakeBitmap(800, 1200)],
      [2, createFakeBitmap(800, 1200)],
      [3, createFakeBitmap(1600, 1000)], // 半裁対象
      [4, createFakeBitmap(800, 1200)],
      [5, createFakeBitmap(800, 1200)],
    ]);
    const mockSession = createMockCoordinatorSession({
      openArchive: vi.fn(() => openDeferred.promise),
      requestVisiblePages: vi.fn(async (pageIndices, _prefetch, epoch) =>
        pageIndices.map((idx: number) =>
          createReadyFrame(idx, epoch, pageBitmaps.get(idx)),
        ),
      ),
    });
    const settingsRepo = createMockReaderSettingsRepo({
      getDefaultSettingsBundle: vi.fn(async () =>
        createSettingsBundle({
          ...DEFAULT_READER_SETTINGS,
          splitSpreadPages: true,
        }),
      ),
    });

    const { unmount } = renderWithSession(
      {},
      () => mockSession.handle,
      new File(["temp-spread"], "temp-spread.cbz"),
      undefined,
      undefined,
      settingsRepo,
    );

    const surface = screen.getByTestId("reader-interaction-surface");
    mockSurfaceRect(surface, { left: 0, width: 375, top: 0, height: 667 });

    // 1. isOpening 中は中央下部タップの一時見開きトグルとページ戻りをガードする
    fireEvent.click(surface, { clientX: 187, clientY: 560 });
    getLatestHudProps().onPrevPage();
    expect(getLatestHudProps().isTempSpreadActive).toBe(false);
    expect(getLatestHudProps().currentPageIndex).toBe(0);

    await act(async () => {
      openDeferred.resolve({
        pageCount: 6,
        entries: [],
        fromIndexCache: false,
      });
      await flushMicrotasks();
    });
    await waitFor(() => {
      expect(getLatestCanvasProps().slots).toHaveLength(1);
    });
    enableGestureFakeTimers();

    // 2. 単ページ中: 中央上部(y=0.5)タップ -> HUD開閉、中央下部(y=0.85)タップ -> 一時見開きON ([1, 0])
    fireEvent.click(surface, { clientX: 187, clientY: 300 });
    await advanceTapDelay();
    expect(getLatestHudProps().isOpen).toBe(true);
    expect(getLatestHudProps().isTempSpreadActive).toBe(false);

    mockSession.api.requestVisiblePages.mockClear();
    fireEvent.click(surface, { clientX: 187, clientY: 560 });
    await advanceTapDelay();
    await act(async () => {
      await flushMicrotasks();
    });
    expect(getLatestHudProps()).toMatchObject({
      isTempSpreadActive: true,
      pageIndicatorText: "1-2 / 6",
    });
    expect(mockSession.api.requestVisiblePages).toHaveBeenCalledWith(
      [3],
      [2, 3, 4, 5],
      expect.any(Number),
      { visiblePageIndices: [0, 1] },
    );
    expect(getLatestCanvasProps().slots).toEqual([
      {
        slot: { pageIndex: 1, position: "left" },
        frame: expect.objectContaining({ pageIndex: 1 }),
      },
      {
        slot: { pageIndex: 0, position: "right" },
        frame: expect.objectContaining({ pageIndex: 0 }),
      },
    ]);

    // 3. 一時見開き中の表紙0から「1ページずらし」ON -> 1 ([1, 2]) へシフト
    mockSession.api.requestVisiblePages.mockClear();
    await act(async () => {
      getLatestHudProps().onToggleSpreadPageOffset?.();
      await flushMicrotasks();
    });
    expect(getLatestHudProps()).toMatchObject({
      currentPageIndex: 1,
      spreadPageOffset: 1,
      isTempSpreadActive: true,
      pageIndicatorText: "2-3 / 6",
    });
    expect(mockSession.api.requestVisiblePages).toHaveBeenCalledWith(
      [4],
      [3, 4, 5, 0],
      expect.any(Number),
      { visiblePageIndices: [1, 2] },
    );

    // 再タップで手動解除 -> 単ページ [1] へ戻る
    fireEvent.click(surface, { clientX: 187, clientY: 560 });
    await advanceTapDelay();
    await act(async () => {
      await flushMicrotasks();
    });
    expect(getLatestHudProps()).toMatchObject({
      currentPageIndex: 1,
      isTempSpreadActive: false,
      pageIndicatorText: "2 / 6",
    });

    // 4. 半裁ページ 3 (2/2) で一時見開きON -> 半裁解除全幅 ("full") -> 手動解除で 2/2 へ復帰
    await act(async () => {
      getLatestHudProps().onCommitSeek?.(3);
      await flushMicrotasks();
    });
    act(() => {
      getLatestHudProps().onNextPage(); // 3 (2/2)
    });
    await advanceSlideAnimation();
    expect(getLatestHudProps().pageIndicatorText).toBe("4 (2/2) / 6");

    fireEvent.click(surface, { clientX: 187, clientY: 560 });
    await advanceTapDelay();
    await act(async () => {
      await flushMicrotasks();
    });
    expect(getLatestHudProps().isTempSpreadActive).toBe(true);
    expect(getLatestCanvasProps().slots).toEqual([
      {
        slot: { pageIndex: 3, position: "center", cropHalf: "full" },
        frame: expect.objectContaining({ pageIndex: 3 }),
      },
    ]);

    fireEvent.click(surface, { clientX: 187, clientY: 560 });
    await advanceTapDelay();
    await act(async () => {
      await flushMicrotasks();
    });
    expect(getLatestHudProps()).toMatchObject({
      isTempSpreadActive: false,
      pageIndicatorText: "4 (2/2) / 6",
    });
    expect(getLatestCanvasProps().slots[0]?.slot.cropHalf).toBe("left");

    // 5. 半裁ページで一時見開きON -> 次へで page 4 進みつつ自動解除
    fireEvent.click(surface, { clientX: 187, clientY: 560 });
    await advanceTapDelay();
    await act(async () => {
      await flushMicrotasks();
    });
    act(() => {
      getLatestHudProps().onNextPage();
    });
    await advanceSlideAnimation();
    await act(async () => {
      await flushMicrotasks();
    });
    expect(getLatestHudProps()).toMatchObject({
      currentPageIndex: 4,
      isTempSpreadActive: false,
      pageIndicatorText: "5 / 6",
    });

    // 6. 2枚一時見開き [4, 5] 中に前へ -> page 3 (2/2) へ移動し自動解除、シークでも自動解除
    fireEvent.click(surface, { clientX: 187, clientY: 560 });
    await advanceTapDelay();
    await act(async () => {
      await flushMicrotasks();
    });
    expect(getLatestHudProps().pageIndicatorText).toBe("5-6 / 6");
    act(() => {
      getLatestHudProps().onPrevPage();
    });
    await advanceSlideAnimation();
    await act(async () => {
      await flushMicrotasks();
    });
    expect(getLatestHudProps()).toMatchObject({
      currentPageIndex: 3,
      isTempSpreadActive: false,
      pageIndicatorText: "4 (2/2) / 6",
    });

    fireEvent.click(surface, { clientX: 187, clientY: 560 });
    await advanceTapDelay();
    await act(async () => {
      await flushMicrotasks();
    });
    await act(async () => {
      getLatestHudProps().onCommitSeek?.(0);
      await flushMicrotasks();
    });
    expect(getLatestHudProps()).toMatchObject({
      currentPageIndex: 0,
      isTempSpreadActive: false,
    });

    // 7. 一時見開き中に表示モード循環で spread へ切替 -> 自動解除、見開き中の中央下部タップは HUD 開閉
    fireEvent.click(surface, { clientX: 187, clientY: 560 });
    await advanceTapDelay();
    await act(async () => {
      await flushMicrotasks();
    });
    expect(getLatestHudProps().isTempSpreadActive).toBe(true);
    await act(async () => {
      getLatestHudProps().onCycleSpreadMode?.(); // auto(single) -> spread
      await flushMicrotasks();
    });
    expect(getLatestHudProps()).toMatchObject({
      effectiveSpreadMode: "spread",
      isTempSpreadActive: false,
    });
    const hudBeforeSpreadBottomTap = getLatestHudProps().isOpen;
    fireEvent.click(surface, { clientX: 187, clientY: 560 });
    await advanceTapDelay();
    expect(getLatestHudProps().isTempSpreadActive).toBe(false);
    expect(getLatestHudProps().isOpen).toBe(!hudBeforeSpreadBottomTap);

    // 8. ResizeObserver で single(一時見開きON) -> spread 回転時も自動解除される
    await act(async () => {
      getLatestHudProps().onCycleSpreadMode?.(); // spread -> single
      await flushMicrotasks();
    });
    fireEvent.click(surface, { clientX: 187, clientY: 560 });
    await advanceTapDelay();
    await act(async () => {
      await flushMicrotasks();
    });
    expect(getLatestHudProps().isTempSpreadActive).toBe(true);
    await act(async () => {
      getLatestHudProps().onCycleSpreadMode?.(); // single -> auto (375x667 -> single維持)
      setWindowSize(1280, 800);
      window.dispatchEvent(new Event("resize"));
      await flushMicrotasks();
    });
    expect(getLatestHudProps()).toMatchObject({
      effectiveSpreadMode: "spread",
      isTempSpreadActive: false,
    });
    unmount();
    vi.useRealTimers();

    // 9. 一時見開き中の近傍先読み last+2 (N+3) と 5 枚保護ウィンドウ (L1_MAX_PAGES) 維持を検証
    setWindowSize(375, 667);
    const bitmaps8 = new Map<number, ImageBitmap>(
      Array.from({ length: 8 }, (_, idx) => [idx, createFakeBitmap(800, 1200)]),
    );
    const sessionHit8 = createMockCoordinatorSession({
      openArchive: vi.fn(async () => ({
        pageCount: 8,
        entries: [],
        fromIndexCache: false,
      })),
      requestVisiblePages: vi.fn(async (pageIndices, _prefetch, epoch) =>
        pageIndices.map((idx: number) =>
          createReadyFrame(idx, epoch, bitmaps8.get(idx)),
        ),
      ),
    });
    const { unmount: unmountHit8 } = renderWithSession(
      {},
      () => sessionHit8.handle,
      new File(["temp-l1-hit"], "temp-l1-hit.cbz"),
    );
    await waitFor(() => {
      expect(sessionHit8.api.requestVisiblePages).toHaveBeenCalledTimes(2);
    });
    await act(async () => {
      await flushMicrotasks();
    });
    // page 2 へシーク -> L1 に [0, 1, 2, 3, 4] (5枚) を保持
    await act(async () => {
      getLatestHudProps().onCommitSeek?.(2);
      await flushMicrotasks();
    });
    enableGestureFakeTimers();
    const putSpyHit = vi.spyOn(L1PageCache.prototype, "put");
    sessionHit8.api.requestVisiblePages.mockClear();
    const surfaceHit8 = screen.getByTestId("reader-interaction-surface");
    mockSurfaceRect(surfaceHit8, { left: 0, width: 375, top: 0, height: 667 });
    fireEvent.click(surfaceHit8, { clientX: 187, clientY: 560 });
    await advanceTapDelay();
    await act(async () => {
      await flushMicrotasks();
    });
    expect(sessionHit8.api.requestVisiblePages).toHaveBeenCalledWith(
      [5],
      [4, 5, 6, 7, 1, 0],
      expect.any(Number),
      { visiblePageIndices: [2, 3] },
    );
    const hitPutProtected = putSpyHit.mock.calls[0]?.[1];
    expect(Array.from(hitPutProtected ?? [])).toEqual([1, 2, 3, 4, 5]);
    expect(Array.from(hitPutProtected ?? [])).toHaveLength(
      ENGINE_BUDGETS.L1_MAX_PAGES,
    );
    expect(bitmaps8.get(0)!.close).toHaveBeenCalledTimes(1);
    for (const protectedPage of [1, 2, 3, 4, 5]) {
      expect(bitmaps8.get(protectedPage)!.close).not.toHaveBeenCalled();
    }
    putSpyHit.mockRestore();
    unmountHit8();
    vi.useRealTimers();

    // 9b. missingVisible 経路 (preliminaryProtected) でも 5 枚保護ウィンドウが維持され last+2 が退避されないこと
    setWindowSize(375, 667);
    const bitmapsPrelim = new Map<number, ImageBitmap>(
      Array.from({ length: 8 }, (_, idx) => [idx, createFakeBitmap(800, 1200)]),
    );
    let allowNeighborFetch = false;
    const sessionPrelim = createMockCoordinatorSession({
      openArchive: vi.fn(async () => ({
        pageCount: 8,
        entries: [],
        fromIndexCache: false,
      })),
      requestVisiblePages: vi.fn(async (pageIndices, prefetch, epoch) => {
        if (!allowNeighborFetch && prefetch.length === 0) {
          return [];
        }
        return pageIndices.map((idx: number) =>
          createReadyFrame(idx, epoch, bitmapsPrelim.get(idx)),
        );
      }),
    });
    const { unmount: unmountPrelim } = renderWithSession(
      {},
      () => sessionPrelim.handle,
      new File(["temp-l1-prelim"], "temp-l1-prelim.cbz"),
    );
    await waitFor(() => {
      expect(getLatestCanvasProps().slots).toHaveLength(1);
    });
    for (const seekPage of [5, 6, 7, 4, 2]) {
      await act(async () => {
        getLatestHudProps().onCommitSeek?.(seekPage);
        await flushMicrotasks();
      });
    }
    // L1 は [5, 6, 7, 4, 2] を保持（5 が最古、3 が未取得）
    expect(bitmapsPrelim.get(0)!.close).toHaveBeenCalledTimes(1);
    expect(bitmapsPrelim.get(5)!.close).not.toHaveBeenCalled();

    enableGestureFakeTimers();
    allowNeighborFetch = true;
    const putSpyPrelim = vi.spyOn(L1PageCache.prototype, "put");
    const surfacePrelim = screen.getByTestId("reader-interaction-surface");
    mockSurfaceRect(surfacePrelim, {
      left: 0,
      width: 375,
      top: 0,
      height: 667,
    });
    fireEvent.click(surfacePrelim, { clientX: 187, clientY: 560 });
    await advanceTapDelay();
    await act(async () => {
      await flushMicrotasks();
    });
    expect(Array.from(putSpyPrelim.mock.calls[0]?.[1] ?? [])).toEqual([
      1, 2, 3, 4, 5,
    ]);
    expect(Array.from(putSpyPrelim.mock.calls[0]?.[1] ?? [])).toHaveLength(
      ENGINE_BUDGETS.L1_MAX_PAGES,
    );
    expect(bitmapsPrelim.get(6)!.close).toHaveBeenCalledTimes(1);
    expect(bitmapsPrelim.get(7)!.close).toHaveBeenCalledTimes(1);
    for (const protectedPage of [1, 2, 3, 4, 5]) {
      expect(bitmapsPrelim.get(protectedPage)!.close).not.toHaveBeenCalled();
    }
    putSpyPrelim.mockRestore();
    unmountPrelim();
    vi.useRealTimers();
  });

  it("表示・画質設定シート統合（autoCrop即時反映・全項目変更・リセット・作品別保存/解除・失敗/アンマウント・優先度1戻るブロック）が仕様通り動作すること (AC-RD-24, AC-RD-25)", async () => {
    setWindowSize(1280, 800);
    const sampleVolume: VolumeRecord = {
      id: "vol-sheet-1",
      seriesId: "series-sheet-1",
      volumeNumber: 1,
      volumeLabel: "第01巻",
      rawFileName: "sheet-vol01.cbz",
      driveFileId: "drive-sheet-1",
      parentFolderId: "root-1",
      rootFolderId: "root-1",
      fileSize: 1024,
      md5Checksum: "md5-sheet-1",
      driveModifiedTime: 100,
      coverBlob: null,
      coverStatus: "pending",
      coverCropMode: "auto",
      coverPageIndex: 0,
      coverUpdatedAt: null,
      isTrashed: 0,
      addedAt: 1,
      updatedAt: 1,
    };
    const sampleSeries: SeriesRecord = {
      id: "series-sheet-1",
      title: "設定シート作品",
      titleReading: "せっていしーとさくひん",
      authors: [],
      publisher: "",
      label: "",
      tags: [],
      synopsis: "",
      publicationStatus: "unknown",
      knownTotalVolumes: null,
      externalIds: {},
      metadataStatus: "pending",
      sourceTitleKeys: ["設定シート作品"],
      metadataLocked: false,
      representativeVolumeId: "vol-sheet-1",
      readerPresetJson: null,
      lastReadAt: null,
      addedAt: 1,
      updatedAt: 1,
      deletedAt: null,
    };
    const activeRoot: DriveSyncRootRecord = {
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
    const authSession: GoogleAuthSession = {
      email: "reader@example.com",
      accessToken: "token-sheet",
      expiresAt: Date.now() + 60_000,
      hasAppDataScope: true,
    };

    const mountDriveReader = (
      options: {
        readonly setReaderPreset?: ReturnType<typeof vi.fn>;
        readonly readerSettingsRepo?: ReaderSettingsRepository;
        readonly seriesPresetJson?: string | null;
      } = {},
    ) => {
      const mockSession = createMockCoordinatorSession({
        openArchive: vi.fn(async () => ({
          pageCount: 6,
          entries: [],
          fromIndexCache: false,
        })),
      });
      const setReaderPreset =
        options.setReaderPreset ?? vi.fn().mockResolvedValue(sampleSeries);
      const updateLastReadAt = vi.fn().mockResolvedValue(sampleSeries);
      const services = {
        createCoordinatorSession: vi.fn(() => mockSession.handle),
        zipIndexCacheRepo: createMockZipIndexCacheRepo(),
        readingProgressRepo: createMockReadingProgressRepo(),
        readerSettingsRepo:
          options.readerSettingsRepo ?? createMockReaderSettingsRepo(),
        volumesRepo: {
          getById: vi.fn().mockResolvedValue(sampleVolume),
          listBySeriesId: vi.fn().mockResolvedValue([]),
        },
        seriesRepo: {
          getById: vi.fn().mockResolvedValue({
            ...sampleSeries,
            readerPresetJson: options.seriesPresetJson ?? null,
          }),
          updateLastReadAt,
          setReaderPreset,
        },
        driveSyncRootsRepo: {
          listActive: vi.fn().mockResolvedValue([activeRoot]),
        },
        googleAuthBridge: {
          getCachedSession: vi.fn().mockReturnValue(authSession),
          getSession: vi.fn().mockResolvedValue(authSession),
        },
        bookmarksRepo: createMockBookmarksRepo(),
        appBridge: new MockAppBridge(),
        volumeKeyBridge: new MockVolumeKeyBridge(),
        cloudBackupScheduler: new NoopCloudBackupScheduler(),
      } as unknown as ServiceContextValue;
      const setBackBlocked = vi.fn();
      const exitReader = vi.fn();
      const router: RouterContextValue = {
        currentPath: "/read/volume/vol-sheet-1",
        route: {
          name: "reader-volume",
          path: "/read/volume/vol-sheet-1",
          volumeId: "vol-sheet-1",
        },
        readerOriginState: {
          readerOrigin: "series-detail",
          seriesId: "series-sheet-1",
          canGoBackFrom: "/series/series-sheet-1",
        },
        navigate: vi.fn(),
        replace: vi.fn(),
        back: vi.fn(),
        exitReader,
        isBackBlocked: false,
        setBackBlocked,
      };
      const registeredExit: { current: (() => void) | null } = {
        current: null,
      };
      window.history.replaceState(null, "", "/read/volume/vol-sheet-1");
      useLocalReaderSessionStore.getState().clearSession();
      const rendered = render(
        <ServiceContext.Provider value={services}>
          <RouterContext.Provider value={router}>
            <ReaderPage
              onRegisterExit={(fn) => {
                registeredExit.current = fn;
              }}
            />
          </RouterContext.Provider>
        </ServiceContext.Provider>,
      );
      return {
        ...rendered,
        mockSession,
        setReaderPreset,
        updateLastReadAt,
        setBackBlocked,
        exitReader,
        registeredExit,
      };
    };

    // 1. セッション変更（autoCrop/半裁/方向/モード/リセット）、作品別保存・全体既定保存・作品設定解除・優先度1戻るブロック
    const savePresetDeferred = createDeferred<SeriesRecord | null>();
    const clearPresetDeferred = createDeferred<SeriesRecord | null>();
    const setReaderPresetMock = vi
      .fn()
      .mockImplementationOnce(() => savePresetDeferred.promise)
      .mockImplementationOnce(() => clearPresetDeferred.promise);
    const defaultAfterClear: ReaderSettings = {
      readingDirection: "rtl",
      spreadMode: "auto",
      splitSpreadPages: false,
      autoCrop: true,
      shader: {
        sharpness: 0.2,
        whitePoint: 0.96,
        blackPoint: 0.02,
        gamma: 0.95,
      },
    };
    const settingsRepo1 = createMockReaderSettingsRepo({
      getDefaultSettingsBundle: vi.fn(async () =>
        createSettingsBundle(DEFAULT_READER_SETTINGS),
      ),
      getDefaultSettings: vi.fn().mockResolvedValueOnce(defaultAfterClear),
      saveDefaultSettings: vi.fn(async (s) => s),
    });
    const ctx1 = mountDriveReader({
      setReaderPreset: setReaderPresetMock,
      readerSettingsRepo: settingsRepo1,
    });

    await waitFor(() => {
      expect(getLatestCanvasProps().slots).toHaveLength(1);
    });
    act(() => {
      getLatestHudProps().onOpenShaderSheet?.();
    });
    ctx1.updateLastReadAt.mockClear();

    // autoCrop / splitSpreadPages / readingDirection 変更および画質変更時は Worker 再デコードゼロ
    const rpcCountBeforeSessionEdits =
      ctx1.mockSession.api.requestVisiblePages.mock.calls.length;
    const cancelCountBeforeSessionEdits =
      ctx1.mockSession.api.cancelEpochBelow.mock.calls.length;
    act(() => {
      getLatestShaderSheetProps().onToggleAutoCrop?.();
      getLatestShaderSheetProps().onToggleSplitSpreadPages?.();
      getLatestShaderSheetProps().onChangeReadingDirection?.("ltr");
      getLatestShaderSheetProps().onChangeShaderParams({
        sharpness: 0.45,
        whitePoint: 0.9,
        blackPoint: 0.1,
        gamma: 1.2,
      });
    });
    expect(getLatestCanvasProps().autoCrop).toBe(true);
    expect(getLatestShaderSheetProps()).toMatchObject({
      autoCrop: true,
      splitSpreadPages: true,
      readingDirection: "ltr",
      shaderParams: {
        sharpness: 0.45,
        whitePoint: 0.9,
        blackPoint: 0.1,
        gamma: 1.2,
      },
    });
    expect(ctx1.mockSession.api.requestVisiblePages).toHaveBeenCalledTimes(
      rpcCountBeforeSessionEdits,
    );
    expect(setReaderPresetMock).not.toHaveBeenCalled();
    expect(ctx1.updateLastReadAt).not.toHaveBeenCalled();

    // 画質リセット（shaderParams のみ DEFAULT_SHADER_CORRECTION_PARAMS へ戻し、表示4項目を保持・Worker RPC ゼロ）
    act(() => {
      getLatestShaderSheetProps().onReset();
    });
    expect(getLatestShaderSheetProps()).toMatchObject({
      readingDirection: "ltr",
      spreadMode: "auto",
      splitSpreadPages: true,
      autoCrop: true,
      shaderParams: DEFAULT_SHADER_CORRECTION_PARAMS,
    });
    expect(ctx1.mockSession.api.requestVisiblePages).toHaveBeenCalledTimes(
      rpcCountBeforeSessionEdits,
    );
    expect(ctx1.mockSession.api.cancelEpochBelow).toHaveBeenCalledTimes(
      cancelCountBeforeSessionEdits,
    );

    // 未解除状態では onClearSeriesPreset はガードされ無反応
    act(() => {
      void getLatestShaderSheetProps().onClearSeriesPreset?.();
    });
    expect(setReaderPresetMock).not.toHaveBeenCalled();

    // spreadMode="single" へ変更し、再変更の後に「この作品に保存」-> 優先度1戻るブロック検証
    await act(async () => {
      getLatestShaderSheetProps().onChangeSpreadMode?.("single");
      getLatestShaderSheetProps().onToggleSplitSpreadPages?.();
      getLatestShaderSheetProps().onToggleAutoCrop?.();
      getLatestShaderSheetProps().onChangeReadingDirection?.("ltr");
      await flushMicrotasks();
    });
    act(() => {
      void getLatestShaderSheetProps().onSaveSeriesPreset?.();
    });
    expect(getLatestShaderSheetProps().isSavingSettings).toBe(true);
    expect(ctx1.setBackBlocked).toHaveBeenLastCalledWith(true);

    // 優先度 1: isSavingSettings=true 中は閉じる・Escape・backButton・onClose・二重保存をすべて抑止
    act(() => {
      getLatestShaderSheetProps().onClose();
      fireEvent.keyDown(window, { key: "Escape" });
      ctx1.registeredExit.current?.();
      getLatestHudProps().onClose();
      void getLatestShaderSheetProps().onSaveSeriesPreset?.();
      void getLatestShaderSheetProps().onSaveDefault();
    });
    expect(getLatestShaderSheetProps().isOpen).toBe(true);
    expect(ctx1.exitReader).not.toHaveBeenCalled();
    expect(setReaderPresetMock).toHaveBeenCalledTimes(1);

    await act(async () => {
      savePresetDeferred.resolve(sampleSeries);
      await flushMicrotasks();
    });
    expect(ctx1.setBackBlocked).toHaveBeenLastCalledWith(false);
    expect(getLatestShaderSheetProps()).toMatchObject({
      isSavingSettings: false,
      hasSeriesPreset: true,
      settingsSource: "series",
      saveStatus: "saved",
      saveStatusMessage: "作品別設定を保存しました",
    });

    // hasSeriesPreset=true 中に「全体既定に保存」しても settingsSource は "series" のまま維持
    await act(async () => {
      await getLatestShaderSheetProps().onSaveDefault();
    });
    expect(getLatestShaderSheetProps()).toMatchObject({
      settingsSource: "series",
      hasSeriesPreset: true,
      saveStatus: "saved",
      saveStatusMessage: null,
    });

    // 「作品設定を解除」-> setBackBlocked(true) -> getDefaultSettings() へ復帰し effectiveSpreadMode="spread" へ resync
    const cancelBeforeClear =
      ctx1.mockSession.api.cancelEpochBelow.mock.calls.length;
    act(() => {
      void getLatestShaderSheetProps().onClearSeriesPreset?.();
    });
    expect(getLatestShaderSheetProps().isSavingSettings).toBe(true);
    expect(ctx1.setBackBlocked).toHaveBeenLastCalledWith(true);
    await act(async () => {
      clearPresetDeferred.resolve({ ...sampleSeries, readerPresetJson: null });
      await flushMicrotasks();
    });
    expect(ctx1.setBackBlocked).toHaveBeenLastCalledWith(false);
    expect(getLatestShaderSheetProps()).toMatchObject({
      isSavingSettings: false,
      hasSeriesPreset: false,
      settingsSource: "default",
      readingDirection: "rtl",
      spreadMode: "auto",
      splitSpreadPages: false,
      autoCrop: true,
      shaderParams: defaultAfterClear.shader,
      saveStatus: "saved",
      saveStatusMessage: "作品別設定を解除しました",
    });
    expect(ctx1.mockSession.api.cancelEpochBelow).toHaveBeenCalledTimes(
      cancelBeforeClear + 1,
    );
    // spreadMode="single" で onReset() しても spreadMode は維持され resync 発火せず shaderParams のみ戻る。
    // その後 onChangeSpreadMode("auto") による "single" -> "auto" 切替で resync が発火すること。
    await act(async () => {
      getLatestShaderSheetProps().onChangeSpreadMode?.("single");
      await flushMicrotasks();
    });
    const cancelAfterSingle =
      ctx1.mockSession.api.cancelEpochBelow.mock.calls.length;
    const rpcAfterSingle =
      ctx1.mockSession.api.requestVisiblePages.mock.calls.length;
    await act(async () => {
      getLatestShaderSheetProps().onReset();
      await flushMicrotasks();
    });
    expect(getLatestShaderSheetProps()).toMatchObject({
      spreadMode: "single",
      autoCrop: true,
      shaderParams: DEFAULT_SHADER_CORRECTION_PARAMS,
    });
    expect(ctx1.mockSession.api.cancelEpochBelow).toHaveBeenCalledTimes(
      cancelAfterSingle,
    );
    expect(ctx1.mockSession.api.requestVisiblePages).toHaveBeenCalledTimes(
      rpcAfterSingle,
    );

    await act(async () => {
      getLatestShaderSheetProps().onChangeSpreadMode?.("auto");
      await flushMicrotasks();
    });
    expect(ctx1.mockSession.api.cancelEpochBelow).toHaveBeenCalledTimes(
      cancelAfterSingle + 1,
    );
    ctx1.unmount();

    // 2. 作品保存/解除の null 返却・例外・clear内getDefaultSettings失敗・初期値saveDefault時source="system"
    diagnosticLogger.clear();
    const errPresetMock = vi
      .fn()
      .mockResolvedValueOnce(null) // save -> null
      .mockRejectedValueOnce(new Error("save preset fail")) // save -> throw
      .mockResolvedValueOnce(null) // clear -> null
      .mockRejectedValueOnce(new Error("clear preset fail")) // clear -> throw
      .mockResolvedValueOnce({ ...sampleSeries, readerPresetJson: null }); // clear -> ok (then getDefaultSettings fails)
    const settingsRepo2 = createMockReaderSettingsRepo({
      getDefaultSettingsBundle: vi.fn(async () =>
        createSettingsBundle(DEFAULT_READER_SETTINGS),
      ),
      getDefaultSettings: vi
        .fn()
        .mockRejectedValueOnce(new Error("default after clear fail")),
      saveDefaultSettings: vi.fn(async (s) => s),
    });
    const ctx2 = mountDriveReader({
      seriesPresetJson: serializeReaderSettingsV2(DEFAULT_READER_SETTINGS),
      setReaderPreset: errPresetMock,
      readerSettingsRepo: settingsRepo2,
    });
    await waitFor(() => {
      expect(getLatestShaderSheetProps().hasSeriesPreset).toBe(true);
    });
    await act(async () => {
      await getLatestShaderSheetProps().onSaveSeriesPreset?.(); // null
    });
    expect(getLatestShaderSheetProps()).toMatchObject({
      saveStatus: "error",
      saveStatusMessage: "作品別設定の保存に失敗しました",
    });
    await act(async () => {
      await getLatestShaderSheetProps().onSaveSeriesPreset?.(); // reject
    });
    expect(getLatestShaderSheetProps()).toMatchObject({
      saveStatus: "error",
      saveStatusMessage: "作品別設定の保存に失敗しました",
    });
    await act(async () => {
      await getLatestShaderSheetProps().onClearSeriesPreset?.(); // null
    });
    expect(getLatestShaderSheetProps()).toMatchObject({
      saveStatus: "error",
      saveStatusMessage: "作品別設定の解除に失敗しました",
    });
    await act(async () => {
      await getLatestShaderSheetProps().onClearSeriesPreset?.(); // reject
    });
    expect(getLatestShaderSheetProps()).toMatchObject({
      saveStatus: "error",
      saveStatusMessage: "作品別設定の解除に失敗しました",
    });
    await act(async () => {
      await getLatestShaderSheetProps().onClearSeriesPreset?.(); // success + getDefaultSettings fallback
    });
    expect(getLatestShaderSheetProps()).toMatchObject({
      hasSeriesPreset: false,
      settingsSource: "system",
      saveStatus: "saved",
      saveStatusMessage: "作品別設定を解除しました",
    });
    // !hasSeriesPreset 時にシステム初期値そのままを saveDefaultSettings すると settingsSource="system"
    await act(async () => {
      await getLatestShaderSheetProps().onSaveDefault();
    });
    expect(getLatestShaderSheetProps().settingsSource).toBe("system");
    ctx2.unmount();

    // 3. 保存/解除待機中アンマウント・ローカルルート時の onSaveSeriesPreset / onClearSeriesPreset ガード
    const pendingSaveUnmount1 = createDeferred<SeriesRecord | null>();
    const pendingSaveUnmount2 = createDeferred<SeriesRecord | null>();
    const pendingClearUnmount1 = createDeferred<SeriesRecord | null>();
    const pendingClearUnmount2 = createDeferred<SeriesRecord | null>();
    const pendingClearDefaultUnmount = createDeferred<ReaderSettings>();

    const ctxUnmount1 = mountDriveReader({
      setReaderPreset: vi.fn(() => pendingSaveUnmount1.promise),
    });
    await waitFor(() => {
      expect(getLatestShaderSheetProps().canSaveSeriesPreset).toBe(true);
    });
    act(() => {
      void getLatestShaderSheetProps().onSaveSeriesPreset?.();
    });
    ctxUnmount1.unmount();
    expect(ctxUnmount1.setBackBlocked).toHaveBeenLastCalledWith(false);
    await act(async () => {
      pendingSaveUnmount1.resolve(sampleSeries);
      await flushMicrotasks();
    });

    const ctxUnmount2 = mountDriveReader({
      setReaderPreset: vi.fn(() => pendingSaveUnmount2.promise),
    });
    await waitFor(() => {
      expect(getLatestShaderSheetProps().canSaveSeriesPreset).toBe(true);
    });
    diagnosticLogger.clear();
    act(() => {
      void getLatestShaderSheetProps().onSaveSeriesPreset?.();
    });
    ctxUnmount2.unmount();
    await act(async () => {
      pendingSaveUnmount2.reject(new Error("late save error"));
      await flushMicrotasks();
    });
    expect(diagnosticLogger.getEntries()).toEqual([]);

    const ctxUnmount3 = mountDriveReader({
      seriesPresetJson: serializeReaderSettingsV2(DEFAULT_READER_SETTINGS),
      setReaderPreset: vi.fn(() => pendingClearUnmount1.promise),
    });
    await waitFor(() => {
      expect(getLatestShaderSheetProps().hasSeriesPreset).toBe(true);
    });
    act(() => {
      void getLatestShaderSheetProps().onClearSeriesPreset?.();
    });
    ctxUnmount3.unmount();
    await act(async () => {
      pendingClearUnmount1.resolve(sampleSeries);
      await flushMicrotasks();
    });

    const ctxUnmount4 = mountDriveReader({
      seriesPresetJson: serializeReaderSettingsV2(DEFAULT_READER_SETTINGS),
      setReaderPreset: vi.fn(() => pendingClearUnmount2.promise),
    });
    await waitFor(() => {
      expect(getLatestShaderSheetProps().hasSeriesPreset).toBe(true);
    });
    diagnosticLogger.clear();
    act(() => {
      void getLatestShaderSheetProps().onClearSeriesPreset?.();
    });
    ctxUnmount4.unmount();
    await act(async () => {
      pendingClearUnmount2.reject(new Error("late clear error"));
      await flushMicrotasks();
    });
    expect(diagnosticLogger.getEntries()).toEqual([]);

    const ctxUnmount5 = mountDriveReader({
      seriesPresetJson: serializeReaderSettingsV2(DEFAULT_READER_SETTINGS),
      setReaderPreset: vi.fn().mockResolvedValue(sampleSeries),
      readerSettingsRepo: createMockReaderSettingsRepo({
        getDefaultSettingsBundle: vi.fn(async () =>
          createSettingsBundle(DEFAULT_READER_SETTINGS),
        ),
        getDefaultSettings: vi.fn(() => pendingClearDefaultUnmount.promise),
      }),
    });
    await waitFor(() => {
      expect(getLatestShaderSheetProps().hasSeriesPreset).toBe(true);
    });
    act(() => {
      void getLatestShaderSheetProps().onClearSeriesPreset?.();
    });
    await act(async () => {
      await flushMicrotasks();
    });
    ctxUnmount5.unmount();
    await act(async () => {
      pendingClearDefaultUnmount.resolve(DEFAULT_READER_SETTINGS);
      await flushMicrotasks();
    });

    // ローカルセッション時に直接 onSaveSeriesPreset / onClearSeriesPreset を呼んでも安全に no-op
    window.history.replaceState(null, "", "/read/local");
    const localSession = createMockCoordinatorSession();
    renderWithSession({}, () => localSession.handle);
    await waitFor(() => {
      expect(localSession.api.openArchive).toHaveBeenCalledTimes(1);
    });
    await act(async () => {
      await getLatestShaderSheetProps().onSaveSeriesPreset?.();
      await getLatestShaderSheetProps().onClearSeriesPreset?.();
    });
    expect(getLatestShaderSheetProps().canSaveSeriesPreset).toBe(false);
  });

  it("L1スナップショット共有でバックグラウンド隣接フレーム到着が即座に隣接スロットへ反映され、アンマウント・エポック失効・runtime置換時は安全に無視されること (AC-RD-26)", async () => {
    setWindowSize(375, 667);
    const frame0 = createReadyFrame(0, 1, createFakeBitmap(800, 1200));
    const frame1 = createReadyFrame(1, 1, createFakeBitmap(800, 1200));
    const frame2 = createReadyFrame(2, 1, createFakeBitmap(800, 1200));
    const frame3 = createReadyFrame(3, 1, createFakeBitmap(1600, 1000));
    const frame4 = createReadyFrame(4, 2, createFakeBitmap(800, 1200));
    const neighborDeferred1 = createDeferred<DecodedPageFrame[]>();
    const staleNeighborDeferred = createDeferred<DecodedPageFrame[]>();

    let neighborRequestCount = 0;
    const mockSession = createMockCoordinatorSession({
      openArchive: vi.fn(async () => ({
        pageCount: 6,
        entries: [],
        fromIndexCache: false,
      })),
      requestVisiblePages: vi.fn(async (pageIndices, prefetch, epoch) => {
        if (epoch === 1 && pageIndices.length === 1 && pageIndices[0] === 0) {
          return [frame0];
        }
        if (epoch === 1 && prefetch.length === 0) {
          neighborRequestCount += 1;
          return neighborRequestCount === 1
            ? neighborDeferred1.promise
            : staleNeighborDeferred.promise;
        }
        if (epoch === 2 && prefetch.length === 0) {
          return staleNeighborDeferred.promise;
        }
        return pageIndices.map((idx: number) =>
          createReadyFrame(
            idx,
            epoch,
            idx === 3 ? frame3.bitmap : idx === 4 ? frame4.bitmap : undefined,
          ),
        );
      }),
    });

    const { unmount } = renderWithSession({}, () => mockSession.handle);

    // 1. page 0 到着時点で隣接スロット枠は確保され、frame は null のまま先に描画される
    await waitFor(() => {
      expect(mockSession.api.requestVisiblePages).toHaveBeenCalledTimes(2);
    });
    expect(getLatestCanvasProps().leftNeighborSlots).toEqual([
      { slot: { pageIndex: 1, position: "center" }, frame: null },
    ]);
    expect(getLatestCanvasProps().rightNeighborSlots).toEqual([]);

    // 2. バックグラウンド neighbor 解決と同時に再描画され leftNeighborSlots へ frame1 が即反映される
    await act(async () => {
      neighborDeferred1.resolve([frame1, frame2]);
      await flushMicrotasks();
    });
    expect(getLatestCanvasProps().leftNeighborSlots).toEqual([
      { slot: { pageIndex: 1, position: "center" }, frame: frame1 },
    ]);

    // 3. 見開き + 1ページずらし / 一時見開き / 半裁時の隣接スロット連動確認
    enableGestureFakeTimers();
    const surface = screen.getByTestId("reader-interaction-surface");
    mockSurfaceRect(surface, { left: 0, width: 375, top: 0, height: 667 });
    fireEvent.click(surface, { clientX: 187, clientY: 560 }); // 表紙0で一時見開き [1, 0] (epoch=2)
    await advanceTapDelay();
    await act(async () => {
      await flushMicrotasks();
    });
    expect(getLatestCanvasProps().leftNeighborSlots).toEqual([
      { slot: { pageIndex: 2, position: "center" }, frame: frame2 },
    ]);

    // 半裁 ON にして page 3 (1/2) へ移動 (epoch=3) -> leftNeighbor は同一頁の cropHalf: "left"
    act(() => {
      getLatestShaderSheetProps().onToggleSplitSpreadPages?.();
    });
    await act(async () => {
      getLatestHudProps().onCommitSeek?.(3);
      await flushMicrotasks();
    });
    expect(getLatestCanvasProps().leftNeighborSlots).toEqual([
      {
        slot: { pageIndex: 3, position: "center", cropHalf: "left" },
        frame: expect.objectContaining({ status: "ready", pageIndex: 3 }),
      },
    ]);
    expect(getLatestCanvasProps().rightNeighborSlots).toEqual([
      {
        slot: { pageIndex: 2, position: "center" },
        frame: frame2,
      },
    ]);

    // 4. Epoch 変化後に旧 neighbor promise が解決しても現在 snapshot を汚染しない
    const slotsBeforeStale = getLatestCanvasProps().slots;
    await act(async () => {
      staleNeighborDeferred.resolve([createReadyFrame(5, 2)]);
      await flushMicrotasks();
    });
    expect(getLatestCanvasProps().slots).toBe(slotsBeforeStale);

    // 4b. 見開きモード (spread) では隣接スロットに 2 枚ペア ([2, 1]) や横長見開き単独頁 ([3]) が正しく渡されること
    act(() => {
      getLatestShaderSheetProps().onToggleSplitSpreadPages?.();
      getLatestHudProps().onCycleSpreadMode?.(); // auto -> spread
    });
    await act(async () => {
      getLatestHudProps().onCommitSeek?.(0); // cover [0]
      await flushMicrotasks();
    });
    expect(getLatestCanvasProps().leftNeighborSlots).toEqual([
      { slot: { pageIndex: 2, position: "left" }, frame: frame2 },
      { slot: { pageIndex: 1, position: "right" }, frame: frame1 },
    ]);
    expect(getLatestCanvasProps().rightNeighborSlots).toEqual([]);

    act(() => {
      getLatestHudProps().onNextPage(); // [0] -> [2, 1]
    });
    await advanceSlideAnimation();
    await act(async () => {
      await flushMicrotasks();
    });
    expect(getLatestCanvasProps().leftNeighborSlots).toEqual([
      {
        slot: { pageIndex: 3, position: "center" },
        frame: expect.objectContaining({ status: "ready", pageIndex: 3 }),
      },
    ]);
    expect(getLatestCanvasProps().rightNeighborSlots).toEqual([
      {
        slot: { pageIndex: 0, position: "center" },
        frame: expect.objectContaining({ status: "ready", pageIndex: 0 }),
      },
    ]);

    // 5. runtime 解放（エラー終了等）後に遅延 neighbor promise が解決しても安全に無視される
    const lateNeighbor1 = createDeferred<DecodedPageFrame[]>();
    const lateSession = createMockCoordinatorSession({
      requestVisiblePages: vi.fn(async (pageIndices, prefetch, epoch) => {
        if (prefetch.length === 0) return lateNeighbor1.promise;
        return pageIndices.map((idx: number) => createReadyFrame(idx, epoch));
      }),
    });
    unmount();
    vi.useRealTimers();

    window.history.replaceState(null, "", "/read/local");
    const { unmount: unmountLate } = renderWithSession(
      {},
      () => lateSession.handle,
    );
    await waitFor(() => {
      expect(lateSession.api.requestVisiblePages).toHaveBeenCalledTimes(2);
    });
    act(() => {
      getLatestCanvasProps().onFatalError?.("WEBGL_INIT_FAILED", "lost");
    });
    await act(async () => {
      lateNeighbor1.resolve([createReadyFrame(1, 1)]);
      await flushMicrotasks();
    });
    unmountLate();

    // 6. アンマウント後に遅延 neighbor promise が解決しても安全に無視される
    const unmountNeighbor = createDeferred<DecodedPageFrame[]>();
    const unmountSession = createMockCoordinatorSession({
      requestVisiblePages: vi.fn(async (pageIndices, prefetch, epoch) => {
        if (prefetch.length === 0) return unmountNeighbor.promise;
        return pageIndices.map((idx: number) => createReadyFrame(idx, epoch));
      }),
    });
    window.history.replaceState(null, "", "/read/local");
    const { unmount: unmountAfterRender } = renderWithSession(
      {},
      () => unmountSession.handle,
    );
    await waitFor(() => {
      expect(unmountSession.api.requestVisiblePages).toHaveBeenCalledTimes(2);
    });
    unmountAfterRender();
    await act(async () => {
      unmountNeighbor.resolve([createReadyFrame(1, 1)]);
      await flushMicrotasks();
    });
  });

  it("指追従フィルムストリップスライド（RTL/LTR方向・22%確定・速度フリック・取消復帰・端ラバーバンド・縦操作無視・pointercancel・連打即時確定・reduced-motion/シーク0ms）を検証すること (AC-RD-26)", async () => {
    setWindowSize(375, 667);
    const setCameraTransform = vi.fn();
    const mockSession = createMockCoordinatorSession({
      openArchive: vi.fn(async () => ({
        pageCount: 3,
        entries: [],
        fromIndexCache: false,
      })),
    });

    renderWithSession({}, () => mockSession.handle);
    act(() => {
      getLatestCanvasProps().onRendererReady?.({
        deletePageTexture: vi.fn(),
        clearAllTextures: vi.fn(),
        setCameraTransform,
      });
    });
    await waitFor(() => {
      expect(getLatestCanvasProps().slots).toHaveLength(1);
    });
    expect(getLatestCanvasProps().cameraTransform).toEqual(
      DEFAULT_CAMERA_TRANSFORM,
    );

    const surface = screen.getByTestId("reader-interaction-surface");
    mockSurfaceRect(surface, { left: 0, width: 375, top: 0, height: 667 });
    enableGestureFakeTimers();

    // 1. HUDを開いてから右ドラッグ開始（RTL次ページ方向）でHUD自動非表示 & 1:1追従 & 22%超え確定
    fireEvent.click(surface, { clientX: 187, clientY: 300 });
    await advanceTapDelay();
    expect(getLatestHudProps().isOpen).toBe(true);

    setCameraTransform.mockClear();
    dispatchPointer(surface, "pointerdown", {
      pointerId: 1,
      clientX: 100,
      clientY: 300,
    });
    dispatchPointer(surface, "pointermove", {
      pointerId: 1,
      clientX: 115,
      clientY: 300,
    });
    expect(getLatestHudProps().isOpen).toBe(false);
    expect(setCameraTransform).toHaveBeenLastCalledWith({
      zoom: 1,
      panX: 0,
      panY: 0,
      slideOffsetPx: 15,
    });

    await advanceGestureTimers(250);
    dispatchPointer(surface, "pointermove", {
      pointerId: 1,
      clientX: 200,
      clientY: 300,
    });
    dispatchPointer(surface, "pointerup", {
      pointerId: 1,
      clientX: 200,
      clientY: 300,
    });
    // 途中フレームに中間オフセットが流れた後、完了時にページ1へ確定しカメラ0リセットされる
    await advanceGestureTimers(80);
    const midSlideCall = setCameraTransform.mock.calls
      .map((c) => c[0] as { slideOffsetPx: number })
      .find(
        (t) =>
          t.slideOffsetPx > 100 &&
          t.slideOffsetPx < computeFilmstripStridePx(375),
      );
    expect(midSlideCall).toBeDefined();

    await advanceGestureTimers(140);
    await act(async () => {
      await flushMicrotasks();
    });
    expect(getLatestHudProps().currentPageIndex).toBe(1);
    expect(setCameraTransform).toHaveBeenLastCalledWith(
      DEFAULT_CAMERA_TRANSFORM,
      expect.objectContaining({
        currentSlots: [
          expect.objectContaining({
            slot: { pageIndex: 1, position: "center" },
          }),
        ],
      }),
    );
    const staleSingleArgResetCalls = setCameraTransform.mock.calls.filter(
      (call) =>
        call.length === 1 &&
        call[0].zoom === 1 &&
        call[0].panX === 0 &&
        call[0].panY === 0 &&
        call[0].slideOffsetPx === 0,
    );
    expect(staleSingleArgResetCalls).toEqual([]);

    // 2. 低距離でも同方向高速フリックでRTL前ページ (1 -> 0) 確定
    dispatchPointer(surface, "pointerdown", {
      pointerId: 1,
      clientX: 200,
      clientY: 300,
    });
    await advanceGestureTimers(10);
    dispatchPointer(surface, "pointermove", {
      pointerId: 1,
      clientX: 160,
      clientY: 300,
    });
    dispatchPointer(surface, "pointerup", {
      pointerId: 1,
      clientX: 150,
      clientY: 300,
    });
    await advanceSlideAnimation();
    await act(async () => {
      await flushMicrotasks();
    });
    expect(getLatestHudProps().currentPageIndex).toBe(0);

    // 3. 境界端（page 0 で RTL prev 方向＝左へドラッグ）はラバーバンド減衰＋離すと 0 復帰
    setCameraTransform.mockClear();
    dispatchPointer(surface, "pointerdown", {
      pointerId: 1,
      clientX: 300,
      clientY: 300,
    });
    await advanceGestureTimers(200);
    dispatchPointer(surface, "pointermove", {
      pointerId: 1,
      clientX: 150,
      clientY: 300,
    });
    const edgeTransform = setCameraTransform.mock.calls.at(-1)?.[0] as {
      slideOffsetPx: number;
    };
    expect(edgeTransform.slideOffsetPx).toBeLessThan(0);
    expect(edgeTransform.slideOffsetPx).toBeGreaterThan(-150);
    dispatchPointer(surface, "pointerup", {
      pointerId: 1,
      clientX: 150,
      clientY: 300,
    });
    await advanceSlideAnimation();
    expect(getLatestHudProps().currentPageIndex).toBe(0);
    expect(setCameraTransform).toHaveBeenLastCalledWith(
      DEFAULT_CAMERA_TRANSFORM,
    );

    // 4. 22%超ドラッグでも逆方向フリック時はキャンセル復帰アニメでページ unchanged
    dispatchPointer(surface, "pointerdown", {
      pointerId: 1,
      clientX: 50,
      clientY: 300,
    });
    await advanceGestureTimers(300);
    dispatchPointer(surface, "pointermove", {
      pointerId: 1,
      clientX: 160,
      clientY: 300,
    });
    await advanceGestureTimers(10);
    dispatchPointer(surface, "pointermove", {
      pointerId: 1,
      clientX: 140,
      clientY: 300,
    });
    dispatchPointer(surface, "pointerup", {
      pointerId: 1,
      clientX: 140,
      clientY: 300,
    });
    await advanceSlideAnimation();
    expect(getLatestHudProps().currentPageIndex).toBe(0);

    // 5. pointercancel 中断時も安全にスライド戻し
    dispatchPointer(surface, "pointerdown", {
      pointerId: 1,
      clientX: 100,
      clientY: 300,
    });
    dispatchPointer(surface, "pointermove", {
      pointerId: 1,
      clientX: 170,
      clientY: 300,
    });
    dispatchPointer(surface, "pointercancel", { pointerId: 1 });
    await advanceSlideAnimation();
    expect(getLatestHudProps().currentPageIndex).toBe(0);
    expect(setCameraTransform).toHaveBeenLastCalledWith(
      DEFAULT_CAMERA_TRANSFORM,
    );

    // 6. 縦方向優位ドラッグは vertical-ignore となりスライドもタップも発火しない
    dispatchPointer(surface, "pointerdown", {
      pointerId: 1,
      clientX: 200,
      clientY: 200,
    });
    dispatchPointer(surface, "pointermove", {
      pointerId: 1,
      clientX: 205,
      clientY: 225,
    });
    dispatchPointer(surface, "pointermove", {
      pointerId: 1,
      clientX: 280,
      clientY: 230,
    });
    dispatchPointer(surface, "pointerup", {
      pointerId: 1,
      clientX: 280,
      clientY: 230,
    });
    await advanceTapDelay();
    expect(getLatestHudProps().currentPageIndex).toBe(0);
    expect(getLatestHudProps().isOpen).toBe(false);

    // 7. LTR へ切替時は左ドラッグ (dx < 0) が次ページ確定になる
    act(() => {
      getLatestHudProps().onToggleReadingDirection?.();
    });
    expect(getLatestHudProps().readingDirection).toBe("ltr");
    dispatchPointer(surface, "pointerdown", {
      pointerId: 1,
      clientX: 250,
      clientY: 300,
    });
    await advanceGestureTimers(250);
    dispatchPointer(surface, "pointermove", {
      pointerId: 1,
      clientX: 150,
      clientY: 300,
    });
    dispatchPointer(surface, "pointerup", {
      pointerId: 1,
      clientX: 150,
      clientY: 300,
    });
    await advanceSlideAnimation();
    await act(async () => {
      await flushMicrotasks();
    });
    expect(getLatestHudProps().currentPageIndex).toBe(1);

    // 8. スライドアニメ中の連打（1->2 進行中に再度 next -> 即 1->2 確定し、さらに境界端なら no-op）と 0->2 連打即時確定
    act(() => {
      getLatestHudProps().onCommitSeek?.(0);
    });
    await act(async () => {
      await flushMicrotasks();
    });
    expect(getLatestHudProps().currentPageIndex).toBe(0);
    act(() => {
      getLatestHudProps().onNextPage(); // 0->1 アニメ開始
      getLatestHudProps().onNextPage(); // 即 1 確定 & 1->2 アニメ開始
    });
    await act(async () => {
      await flushMicrotasks();
    });
    expect(getLatestHudProps().currentPageIndex).toBe(1);
    act(() => {
      getLatestHudProps().onNextPage(); // 即 2 確定、最終頁なので次ステップなし
    });
    await act(async () => {
      await flushMicrotasks();
    });
    expect(getLatestHudProps().currentPageIndex).toBe(2);

    // 9. prefers-reduced-motion: reduce 時は 0ms 即確定（slide/cancel/zoom/シークバー）
    vi.stubGlobal(
      "matchMedia",
      (query: string) =>
        ({
          matches: query === "(prefers-reduced-motion: reduce)",
          media: query,
          onchange: null,
          addListener: vi.fn(),
          removeListener: vi.fn(),
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
          dispatchEvent: vi.fn(),
        }) as unknown as MediaQueryList,
    );
    try {
      act(() => {
        getLatestHudProps().onPrevPage();
      });
      await act(async () => {
        await flushMicrotasks();
      });
      expect(getLatestHudProps().currentPageIndex).toBe(1);
      act(() => {
        getLatestHudProps().onCommitSeek?.(0);
      });
      await act(async () => {
        await flushMicrotasks();
      });
      expect(getLatestHudProps().currentPageIndex).toBe(0);

      // reduced-motion 中の小ドラッグキャンセルとピルリセットも 0ms 即時完了
      dispatchPointer(surface, "pointerdown", {
        pointerId: 1,
        clientX: 200,
        clientY: 300,
      });
      dispatchPointer(surface, "pointermove", {
        pointerId: 1,
        clientX: 185,
        clientY: 300,
      });
      dispatchPointer(surface, "pointerup", {
        pointerId: 1,
        clientX: 185,
        clientY: 300,
      });
      expect(setCameraTransform).toHaveBeenLastCalledWith(
        DEFAULT_CAMERA_TRANSFORM,
      );

      act(() => {
        getLatestZoomPillProps().onResetZoom();
      });
      expect(getLatestZoomPillProps().zoom).toBe(1);
    } finally {
      vi.unstubAllGlobals();
    }
    vi.useRealTimers();
  });

  it("画面全域ダブルタップ（300ms・36px以内で1.0x⇔2.0x切替）と36px超分離タップの先行確定・ズーム中全域HUDトグル・拡大中一時見開き抑制を検証すること (AC-RD-27)", async () => {
    setWindowSize(375, 667);
    const setCameraTransform = vi.fn();
    renderWithSession({}, () => createMockCoordinatorSession().handle);
    act(() => {
      getLatestCanvasProps().onRendererReady?.({
        deletePageTexture: vi.fn(),
        clearAllTextures: vi.fn(),
        setCameraTransform,
      });
    });
    await waitFor(() => {
      expect(getLatestCanvasProps().slots).toHaveLength(1);
    });

    const surface = screen.getByTestId("reader-interaction-surface");
    mockSurfaceRect(surface, { left: 0, width: 375, top: 0, height: 667 });
    enableGestureFakeTimers();

    // 1. 左端（通常タップではページ送り領域）でのダブルタップ（250ms・30pxズレ）でページ移動せず 2.0x へ拡大アニメ
    fireEvent.click(surface, { clientX: 30, clientY: 300 });
    await advanceGestureTimers(250);
    fireEvent.click(surface, { clientX: 54, clientY: 318 });
    await advanceGestureTimers(200);
    expect(getLatestHudProps().currentPageIndex).toBe(0);
    expect(
      (setCameraTransform.mock.calls.at(-1)?.[0] as { zoom: number }).zoom,
    ).toBeCloseTo(2, 5);
    expect(formatZoomLabel(getLatestZoomPillProps().zoom)).toBe("2.0×");
    expect(getLatestZoomPillProps().isHudOpen).toBe(false);

    // 2. ズーム中 (> 1.0x) は左端・右端・中央下部どこをタップしても HUD トグルのみ（ページ送り・一時見開き不可）
    fireEvent.click(surface, { clientX: 25, clientY: 300 });
    await advanceTapDelay();
    expect(getLatestHudProps().isOpen).toBe(true);
    expect(getLatestHudProps().currentPageIndex).toBe(0);

    fireEvent.click(surface, { clientX: 187, clientY: 600 });
    await advanceTapDelay();
    expect(getLatestHudProps().isOpen).toBe(false);
    expect(getLatestHudProps().isTempSpreadActive).toBe(false);

    // 3. ズーム中のダブルタップで 1.0x リセット（かつHUD自動非表示）
    fireEvent.click(surface, { clientX: 187, clientY: 300 });
    await advanceTapDelay();
    expect(getLatestHudProps().isOpen).toBe(true);

    dispatchPointer(surface, "pointerdown", {
      pointerId: 1,
      clientX: 180,
      clientY: 400,
    });
    dispatchPointer(surface, "pointerup", {
      pointerId: 1,
      clientX: 180,
      clientY: 400,
    });
    await advanceGestureTimers(80);
    dispatchPointer(surface, "pointerdown", {
      pointerId: 1,
      clientX: 184,
      clientY: 402,
    });
    dispatchPointer(surface, "pointerup", {
      pointerId: 1,
      clientX: 184,
      clientY: 402,
    });
    await advanceGestureTimers(200);
    expect(getLatestZoomPillProps().zoom).toBe(1);
    expect(getLatestHudProps().isOpen).toBe(false);

    // 4. <= 300ms かつ > 36px 離れた 2 打目は先行シングルタップを即時実行し、2 打目が新規 300ms 待機になる
    fireEvent.click(surface, { clientX: 187, clientY: 300 }); // 1打目: 中央 -> HUD ON 予定
    await advanceGestureTimers(50);
    fireEvent.click(surface, { clientX: 30, clientY: 300 }); // 2打目 (距離157px > 36px): 先行 HUD ON 即時確定
    expect(getLatestHudProps().isOpen).toBe(true);
    expect(getLatestHudProps().currentPageIndex).toBe(0);

    await advanceTapAndSlide(); // 2打目確定 -> 左端 RTL next でページ 1 へ
    await act(async () => {
      await flushMicrotasks();
    });
    expect(getLatestHudProps().currentPageIndex).toBe(1);
    vi.useRealTimers();
  });

  it("2本指ピンチ（1.0x〜4.0x範囲・1.05未満吸着・残指誤操作抑止・setPointerCapture例外許容）および非パッシブCtrl+Wheel（カーソル中心拡大縮小・HUD/ピル/シート/エラー上除外）が仕様通り動作すること (AC-RD-28)", async () => {
    setWindowSize(375, 667);
    const setCameraTransform = vi.fn();
    renderWithSession({}, () => createMockCoordinatorSession().handle);
    act(() => {
      getLatestCanvasProps().onRendererReady?.({
        deletePageTexture: vi.fn(),
        clearAllTextures: vi.fn(),
        setCameraTransform,
      });
    });
    await waitFor(() => {
      expect(getLatestCanvasProps().slots).toHaveLength(1);
    });

    const surface = screen.getByTestId("reader-interaction-surface");
    mockSurfaceRect(surface, { left: 0, width: 375, top: 0, height: 667 });
    surface.setPointerCapture = vi.fn(() => {
      throw new DOMException("no active pointer", "NotFoundError");
    });
    enableGestureFakeTimers();

    // 1. 1本目待機タイマー中に 2 本目着地でピンチ開始・HUD自動非表示・setPointerCapture例外無視・距離0保護
    fireEvent.click(surface, { clientX: 187, clientY: 300 });
    await advanceTapDelay();
    expect(getLatestHudProps().isOpen).toBe(true);

    dispatchPointer(surface, "pointerdown", {
      pointerId: 1,
      clientX: 150,
      clientY: 300,
    });
    dispatchPointer(surface, "pointerdown", {
      pointerId: 2,
      clientX: 225,
      clientY: 300,
    });
    expect(getLatestHudProps().isOpen).toBe(false);

    // 2点距離を 75 -> 150 (2.0x) に拡大
    dispatchPointer(surface, "pointermove", {
      pointerId: 1,
      clientX: 112.5,
      clientY: 300,
    });
    dispatchPointer(surface, "pointermove", {
      pointerId: 2,
      clientX: 262.5,
      clientY: 300,
    });
    expect(getLatestZoomPillProps().zoom).toBeCloseTo(2, 5);

    // 1本離しても zoom >= 1.05 は維持、残指の移動・離脱は ignoreUntilAllPointersUp で無反応
    dispatchPointer(surface, "pointerup", {
      pointerId: 1,
      clientX: 112.5,
      clientY: 300,
    });
    const zoomAfterFirstLift = (
      setCameraTransform.mock.calls.at(-1)?.[0] as { zoom: number }
    ).zoom;
    expect(zoomAfterFirstLift).toBeGreaterThanOrEqual(1.05);
    dispatchPointer(surface, "pointermove", {
      pointerId: 2,
      clientX: 350,
      clientY: 300,
    });
    dispatchPointer(surface, "pointerup", {
      pointerId: 2,
      clientX: 350,
      clientY: 300,
    });
    expect(getLatestHudProps().currentPageIndex).toBe(0);
    expect(getLatestHudProps().isOpen).toBe(false);

    // 未知 pointerId の move/up/cancel は安全に無視
    dispatchPointer(surface, "pointermove", {
      pointerId: 99,
      clientX: 10,
      clientY: 10,
    });
    dispatchPointer(surface, "pointerup", {
      pointerId: 99,
      clientX: 10,
      clientY: 10,
    });
    dispatchPointer(surface, "pointercancel", { pointerId: 99 });

    // 2. ピンチ縮小で 1.05 未満 (例: 1.02x) にすると離指時に 1.0x へスナップ吸着
    // 2.0x から 150 -> 76.5 へ縮小 (2 * 76.5 / 150 = 1.02)
    dispatchPointer(surface, "pointerdown", {
      pointerId: 3,
      clientX: 112.5,
      clientY: 300,
    });
    dispatchPointer(surface, "pointerdown", {
      pointerId: 4,
      clientX: 262.5,
      clientY: 300,
    });
    dispatchPointer(surface, "pointermove", {
      pointerId: 3,
      clientX: 186,
      clientY: 300,
    });
    dispatchPointer(surface, "pointerup", {
      pointerId: 3,
      clientX: 186,
      clientY: 300,
    });
    dispatchPointer(surface, "pointerup", {
      pointerId: 4,
      clientX: 262.5,
      clientY: 300,
    });
    await advanceGestureTimers(200);
    expect(getLatestZoomPillProps().zoom).toBe(1);

    // 2点同一座標 (prevDist === 0) 開始からのピンチ移動も安全処理
    dispatchPointer(surface, "pointerdown", {
      pointerId: 5,
      clientX: 187,
      clientY: 300,
    });
    dispatchPointer(surface, "pointerdown", {
      pointerId: 6,
      clientX: 187,
      clientY: 300,
    });
    dispatchPointer(surface, "pointermove", {
      pointerId: 6,
      clientX: 227,
      clientY: 300,
    });
    dispatchPointer(surface, "pointerup", {
      pointerId: 5,
      clientX: 187,
      clientY: 300,
    });
    dispatchPointer(surface, "pointerup", {
      pointerId: 6,
      clientX: 227,
      clientY: 300,
    });

    // 3. 非パッシブ Ctrl + Wheel（通常ホイールは無視、Ctrl+Wheel は preventDefault してカーソル中心拡大、HUD/ピル/シート上は無視）
    const plainWheel = new WheelEvent("wheel", {
      bubbles: true,
      cancelable: true,
      ctrlKey: false,
      deltaY: -120,
    });
    act(() => {
      surface.dispatchEvent(plainWheel);
    });
    expect(plainWheel.defaultPrevented).toBe(false);
    expect(getLatestZoomPillProps().zoom).toBe(1);

    const ctrlWheelZoomIn = new WheelEvent("wheel", {
      bubbles: true,
      cancelable: true,
      ctrlKey: true,
      deltaY: -120,
      clientX: 250,
      clientY: 200,
    });
    act(() => {
      surface.dispatchEvent(ctrlWheelZoomIn);
    });
    expect(ctrlWheelZoomIn.defaultPrevented).toBe(true);
    expect(getLatestZoomPillProps().zoom).toBeGreaterThan(1);

    // ピル要素上の Ctrl+Wheel はネイティブバブリング段階でも無視する
    zoomResetPillSpy.mockImplementation((props) => (
      <button
        data-testid="reader-zoom-reset-pill"
        type="button"
        onClick={props.onResetZoom}
      >
        {`${props.zoom.toFixed(1)}x`}
      </button>
    ));
    act(() => {
      getLatestHudProps().onToggleReadingDirection?.(); // 描画更新してモックピルをマウント（ついでに自動リセット確認）
    });
    const zoomAfterReset = getLatestZoomPillProps().zoom;
    expect(zoomAfterReset).toBe(1);
    const pillWheel = new WheelEvent("wheel", {
      bubbles: true,
      cancelable: true,
      ctrlKey: true,
      deltaY: -120,
    });
    act(() => {
      screen.getByTestId("reader-zoom-reset-pill").dispatchEvent(pillWheel);
    });
    expect(pillWheel.defaultPrevented).toBe(false);
    expect(getLatestZoomPillProps().zoom).toBe(1);
    zoomResetPillSpy.mockImplementation(() => null);

    // シート表示中・致命的エラー時は Ctrl+Wheel を無視
    act(() => {
      getLatestHudProps().onOpenShaderSheet?.();
    });
    const sheetWheel = new WheelEvent("wheel", {
      bubbles: true,
      cancelable: true,
      ctrlKey: true,
      deltaY: -120,
    });
    act(() => {
      surface.dispatchEvent(sheetWheel);
    });
    expect(sheetWheel.defaultPrevented).toBe(false);
    vi.useRealTimers();
  });

  it("拡大パン（端クランプ・端到達時ページめくり抑止）・ズームピルクリックリセット・設定変更/リサイズ時自動リセット（画質4スライダー維持）・優先度2.5戻る（連続押下直接終了含む）・HUD戻る即時終了を検証すること (AC-RD-28, AC-RD-29)", async () => {
    setWindowSize(375, 667);
    const setCameraTransform = vi.fn();
    const mockSession = createMockCoordinatorSession({
      openArchive: vi.fn(async () => ({
        pageCount: 4,
        entries: [],
        fromIndexCache: false,
      })),
    });
    const { unmount } = renderWithSession({}, () => mockSession.handle);
    act(() => {
      getLatestCanvasProps().onRendererReady?.({
        deletePageTexture: vi.fn(),
        clearAllTextures: vi.fn(),
        setCameraTransform,
      });
    });
    await waitFor(() => {
      expect(getLatestCanvasProps().slots).toHaveLength(1);
    });

    const surface = screen.getByTestId("reader-interaction-surface");
    mockSurfaceRect(surface, { left: 0, width: 375, top: 0, height: 667 });
    enableGestureFakeTimers();

    // 1. 2.0x へダブルタップズーム -> 1本指パンドラッグ（6px超でHUD非表示・端クランプ・離指でめくらない）
    const zoomTo2x = async () => {
      fireEvent.click(surface, { clientX: 187, clientY: 333 });
      await advanceGestureTimers(60);
      fireEvent.click(surface, { clientX: 187, clientY: 333 });
      await advanceGestureTimers(200);
      expect(
        (setCameraTransform.mock.calls.at(-1)?.[0] as { zoom: number }).zoom,
      ).toBeCloseTo(2, 5);
      expect(formatZoomLabel(getLatestZoomPillProps().zoom)).toBe("2.0×");
    };
    await zoomTo2x();

    fireEvent.click(surface, { clientX: 187, clientY: 333 });
    await advanceTapDelay();
    expect(getLatestHudProps().isOpen).toBe(true);

    dispatchPointer(surface, "pointerdown", {
      pointerId: 1,
      clientX: 180,
      clientY: 300,
    });
    dispatchPointer(surface, "pointermove", {
      pointerId: 1,
      clientX: 195,
      clientY: 300,
    });
    expect(getLatestHudProps().isOpen).toBe(false);
    dispatchPointer(surface, "pointermove", {
      pointerId: 1,
      clientX: 2500,
      clientY: 300,
    });
    const clampedPan = setCameraTransform.mock.calls.at(-1)?.[0] as {
      panX: number;
      zoom: number;
    };
    expect(clampedPan.zoom).toBeCloseTo(2, 5);
    expect(clampedPan.panX).toBeLessThan(1000);
    dispatchPointer(surface, "pointerup", {
      pointerId: 1,
      clientX: 2500,
      clientY: 300,
    });
    await advanceSlideAnimation();
    expect(getLatestHudProps().currentPageIndex).toBe(0);

    // 2. 倍率ピルクリックで 1.0x 復帰
    act(() => {
      getLatestZoomPillProps().onResetZoom();
    });
    await advanceGestureTimers(200);
    expect(getLatestZoomPillProps().zoom).toBe(1);

    // 3. 画質補正 4 スライダー単体変更・画質初期値リセットではズーム維持、レイアウト/方向/offset/split/autoCrop/リサイズで自動リセット
    await zoomTo2x();
    act(() => {
      getLatestShaderSheetProps().onChangeShaderParams({
        sharpness: 0.4,
        whitePoint: 0.9,
        blackPoint: 0.1,
        gamma: 0.95,
      });
    });
    expect(formatZoomLabel(getLatestZoomPillProps().zoom)).toBe("2.0×");

    setCameraTransform.mockClear();
    act(() => {
      getLatestShaderSheetProps().onToggleAutoCrop?.();
    });
    expect(getLatestZoomPillProps().zoom).toBe(1);
    expect(setCameraTransform).toHaveBeenLastCalledWith(
      DEFAULT_CAMERA_TRANSFORM,
      expect.objectContaining({ currentSlots: expect.any(Array) }),
    );

    await zoomTo2x();
    setCameraTransform.mockClear();
    act(() => {
      getLatestShaderSheetProps().onToggleSplitSpreadPages?.();
    });
    expect(getLatestZoomPillProps().zoom).toBe(1);
    expect(setCameraTransform).toHaveBeenLastCalledWith(
      DEFAULT_CAMERA_TRANSFORM,
      expect.objectContaining({ currentSlots: expect.any(Array) }),
    );

    await zoomTo2x();
    setCameraTransform.mockClear();
    act(() => {
      getLatestHudProps().onCycleSpreadMode?.(); // auto -> spread
    });
    expect(getLatestZoomPillProps().zoom).toBe(1);
    expect(setCameraTransform).toHaveBeenLastCalledWith(
      DEFAULT_CAMERA_TRANSFORM,
      expect.objectContaining({ currentSlots: expect.any(Array) }),
    );

    await zoomTo2x();
    setCameraTransform.mockClear();
    act(() => {
      getLatestHudProps().onToggleSpreadPageOffset?.();
    });
    expect(getLatestZoomPillProps().zoom).toBe(1);
    expect(setCameraTransform).toHaveBeenLastCalledWith(
      DEFAULT_CAMERA_TRANSFORM,
      expect.objectContaining({ currentSlots: expect.any(Array) }),
    );

    // 画質初期値リセットではズーム 2.0× と表示4項目を維持し、shaderParams のみ戻る
    await zoomTo2x();
    setCameraTransform.mockClear();
    act(() => {
      getLatestShaderSheetProps().onReset();
    });
    expect(formatZoomLabel(getLatestZoomPillProps().zoom)).toBe("2.0×");
    expect(setCameraTransform).not.toHaveBeenCalled();
    expect(getLatestShaderSheetProps()).toMatchObject({
      readingDirection: "rtl",
      spreadMode: "spread",
      splitSpreadPages: true,
      autoCrop: true,
      shaderParams: DEFAULT_SHADER_CORRECTION_PARAMS,
    });

    // すでに 2.0× 拡大中のままリサイズすると 1.0× へ自動リセットされる
    setCameraTransform.mockClear();
    act(() => {
      setWindowSize(800, 1200);
      window.dispatchEvent(new Event("resize"));
    });
    expect(getLatestZoomPillProps().zoom).toBe(1);
    expect(setCameraTransform).toHaveBeenLastCalledWith(
      DEFAULT_CAMERA_TRANSFORM,
      expect.objectContaining({ currentSlots: expect.any(Array) }),
    );

    // 4. 優先度 2（シート閉） -> 優先度 2.5（1.0xリセットアニメ開始） -> 縮小アニメ中の連続戻るで優先度 3 直接終了
    setWindowSize(375, 667);
    act(() => {
      window.dispatchEvent(new Event("resize"));
    });
    await zoomTo2x();
    act(() => {
      getLatestHudProps().onOpenShaderSheet?.();
    });
    expect(getLatestShaderSheetProps().isOpen).toBe(true);

    const pushStateSpy = vi.spyOn(window.history, "back");
    act(() => {
      fireEvent.keyDown(window, { key: "Escape" }); // 優先度2: シートを閉じる
    });
    expect(getLatestShaderSheetProps().isOpen).toBe(false);
    expect(formatZoomLabel(getLatestZoomPillProps().zoom)).toBe("2.0×");

    act(() => {
      fireEvent.keyDown(window, { key: "Escape" }); // 優先度2.5: 1.0x縮小アニメ開始
    });
    expect(mockSession.api.closeArchive).not.toHaveBeenCalled();
    await advanceGestureTimers(60); // アニメ途中 (isZoomResetAnimatingRef === true)

    act(() => {
      fireEvent.keyDown(window, { key: "Escape" }); // 縮小アニメ中の連続戻る -> 直接終了 (優先度3)
    });
    expect(mockSession.api.closeArchive).toHaveBeenCalledTimes(1);
    pushStateSpy.mockRestore();
    unmount();
    vi.useRealTimers();

    // 5. 縮小アニメ完了後の再戻る ＆ 上部HUD「戻る」ボタンは拡大中でも直接終了
    window.history.replaceState(null, "", "/read/local");
    const mockSession2 = createMockCoordinatorSession();
    const { unmount: unmount2 } = renderWithSession(
      {},
      () => mockSession2.handle,
    );
    await waitFor(() => {
      expect(getLatestCanvasProps().slots).toHaveLength(1);
    });
    const surface2 = screen.getByTestId("reader-interaction-surface");
    mockSurfaceRect(surface2, { left: 0, width: 375, top: 0, height: 667 });
    enableGestureFakeTimers();
    fireEvent.click(surface2, { clientX: 187, clientY: 333 });
    await advanceGestureTimers(60);
    fireEvent.click(surface2, { clientX: 187, clientY: 333 });
    await advanceGestureTimers(200);
    expect(formatZoomLabel(getLatestZoomPillProps().zoom)).toBe("2.0×");

    act(() => {
      getLatestHudProps().onClose();
    });
    expect(mockSession2.api.closeArchive).toHaveBeenCalledTimes(1);
    unmount2();
    vi.useRealTimers();
  });

  it("ジェスチャー競合・スロップ未達・ブロック中タイマー発火・サイズ0矩形・アンマウント時の全防御分岐を網羅すること (AC-RD-26, AC-RD-27, AC-RD-28, AC-RD-29)", async () => {
    setWindowSize(375, 667);
    const setCameraTransform = vi.fn();
    const { unmount } = renderWithSession(
      {},
      () => createMockCoordinatorSession().handle,
    );
    act(() => {
      getLatestCanvasProps().onRendererReady?.({
        deletePageTexture: vi.fn(),
        clearAllTextures: vi.fn(),
        setCameraTransform,
      });
    });
    await waitFor(() => {
      expect(getLatestCanvasProps().slots).toHaveLength(1);
    });

    const surface = screen.getByTestId("reader-interaction-surface");
    enableGestureFakeTimers();

    // 1. rect.width=0 / height=0 の場合のフォールバック寸法計算 (Ctrl+Wheel)
    mockSurfaceRect(surface, { left: 0, width: 0, top: 0, height: 0 });
    act(() => {
      surface.dispatchEvent(
        new WheelEvent("wheel", {
          bubbles: true,
          cancelable: true,
          ctrlKey: true,
          deltaY: -120,
          clientX: 187,
          clientY: 333,
        }),
      );
    });
    expect(getLatestZoomPillProps().zoom).toBeGreaterThan(1);

    mockSurfaceRect(surface, { left: 0, width: 375, top: 0, height: 667 });

    // 2. 拡大中に ArrowLeft / HUD 次へ -> 即座に 1.0x へリセットしてからスライドページ送り
    fireEvent.keyDown(window, { key: "ArrowLeft" });
    await advanceSlideAnimation();
    await act(async () => {
      await flushMicrotasks();
    });
    expect(getLatestZoomPillProps().zoom).toBe(1);
    expect(getLatestHudProps().currentPageIndex).toBe(1);

    // 3. 等倍でのスロップ未達 move (<= 10px) -> 離指時にタップとして確定
    dispatchPointer(surface, "pointerdown", {
      pointerId: 1,
      clientX: 187,
      clientY: 300,
    });
    dispatchPointer(surface, "pointermove", {
      pointerId: 1,
      clientX: 192,
      clientY: 302,
    });
    dispatchPointer(surface, "pointerup", {
      pointerId: 1,
      clientX: 192,
      clientY: 302,
    });
    await advanceTapDelay();
    expect(getLatestHudProps().isOpen).toBe(true);

    // 4. スライド中 (slideOffsetPx !== 0) に2本目着地 -> slideOffsetPx=0 へリセットしピンチ移行
    dispatchPointer(surface, "pointerdown", {
      pointerId: 1,
      clientX: 100,
      clientY: 300,
    });
    dispatchPointer(surface, "pointermove", {
      pointerId: 1,
      clientX: 145,
      clientY: 300,
    });
    expect(
      (setCameraTransform.mock.calls.at(-1)?.[0] as { slideOffsetPx: number })
        .slideOffsetPx,
    ).not.toBe(0);
    dispatchPointer(surface, "pointerdown", {
      pointerId: 2,
      clientX: 250,
      clientY: 300,
    });
    expect(
      (setCameraTransform.mock.calls.at(-1)?.[0] as { slideOffsetPx: number })
        .slideOffsetPx,
    ).toBe(0);
    dispatchPointer(surface, "pointerup", {
      pointerId: 1,
      clientX: 145,
      clientY: 300,
    });
    dispatchPointer(surface, "pointerup", {
      pointerId: 2,
      clientX: 250,
      clientY: 300,
    });

    // 5. slide-cancel アニメ途中で 1 本指タッチ -> slide-cancel 即停止
    dispatchPointer(surface, "pointerdown", {
      pointerId: 1,
      clientX: 100,
      clientY: 300,
    });
    dispatchPointer(surface, "pointermove", {
      pointerId: 1,
      clientX: 180,
      clientY: 300,
    });
    dispatchPointer(surface, "pointerup", {
      pointerId: 1,
      clientX: 180,
      clientY: 300,
    });
    await advanceGestureTimers(16);
    dispatchPointer(surface, "pointerdown", {
      pointerId: 1,
      clientX: 187,
      clientY: 300,
    });
    dispatchPointer(surface, "pointerup", {
      pointerId: 1,
      clientX: 187,
      clientY: 300,
    });
    await advanceTapDelay();

    // 6. slide-commit アニメ途中で1本指スライドドラッグ開始 -> 先行コミット即時確定してから新スライドへ移行
    act(() => {
      getLatestHudProps().onNextPage(); // 1 -> 2 slide-commit 開始
    });
    await advanceGestureTimers(32);
    dispatchPointer(surface, "pointerdown", {
      pointerId: 1,
      clientX: 200,
      clientY: 300,
    });
    dispatchPointer(surface, "pointermove", {
      pointerId: 1,
      clientX: 185,
      clientY: 300,
    });
    expect(getLatestHudProps().currentPageIndex).toBe(2);
    dispatchPointer(surface, "pointerup", {
      pointerId: 1,
      clientX: 185,
      clientY: 300,
    });
    await advanceSlideAnimation();
    await act(async () => {
      await flushMicrotasks();
    });

    // 7. ズーム中のスロップ未達 move (<= 6px) -> タップとして HUD トグルのみ
    fireEvent.click(surface, { clientX: 187, clientY: 300 });
    await advanceGestureTimers(60);
    fireEvent.click(surface, { clientX: 187, clientY: 300 });
    await advanceGestureTimers(200);
    const hudBeforeSmallZoomTap = getLatestHudProps().isOpen;
    dispatchPointer(surface, "pointerdown", {
      pointerId: 1,
      clientX: 187,
      clientY: 300,
    });
    dispatchPointer(surface, "pointermove", {
      pointerId: 1,
      clientX: 189,
      clientY: 301,
    });
    dispatchPointer(surface, "pointerup", {
      pointerId: 1,
      clientX: 189,
      clientY: 301,
    });
    await advanceTapDelay();
    expect(getLatestHudProps().isOpen).toBe(!hudBeforeSmallZoomTap);

    // 8. 保留シングルタップ発火前にシートを開いた場合タイマー発火がブロックされ、シート表示中の pointerdown も無視される
    fireEvent.click(surface, { clientX: 187, clientY: 300 });
    act(() => {
      getLatestHudProps().onOpenShaderSheet?.();
    });
    expect(getLatestHudProps().isOpen).toBe(false);
    dispatchPointer(surface, "pointerdown", {
      pointerId: 1,
      clientX: 187,
      clientY: 300,
    });
    await advanceTapDelay();
    expect(getLatestHudProps().isOpen).toBe(false);
    act(() => {
      getLatestShaderSheetProps().onClose();
    });

    // 9. rAF アニメーションと保留タップタイマーが同時に生存した状態で unmount -> クリーンアップ実行
    act(() => {
      getLatestHudProps().onNextPage(); // slide-commit rAF 起動
    });
    fireEvent.click(surface, { clientX: 187, clientY: 300 }); // pendingTap タイマー起動
    unmount();
    vi.useRealTimers();

    // 10. totalPages === 0 かつ !isOpening 時の中央下部タップは canNavigatePages()=false で安全に no-op
    window.history.replaceState(null, "", "/read/local");
    const { unmount: unmountZero } = renderWithSession({
      initialSnapshot: {
        totalPages: 0,
        isOpening: false,
      },
    });
    const surfaceZero = screen.getByTestId("reader-interaction-surface");
    mockSurfaceRect(surfaceZero, { left: 0, width: 375, top: 0, height: 667 });
    enableGestureFakeTimers();
    fireEvent.click(surfaceZero, { clientX: 187, clientY: 560 });
    await advanceTapDelay();
    expect(getLatestHudProps().isTempSpreadActive).toBe(false);
    unmountZero();
    vi.useRealTimers();
  });

  it("設定バンドル並行水和と手動操作保護・作品設定解除時の操作設定分離維持が仕様通り動作すること (AC-RD-30, AC-RD-31)", async () => {
    setWindowSize(375, 667);
    const customGridA: TapZoneGrid = [
      "none",
      "toggle-temp-spread",
      "prev",
      "next",
      "toggle-hud",
      "prev",
      "next",
      "none",
      "prev",
    ];
    const resolvedBundleA: ReaderDefaultSettingsBundle = {
      settings: {
        ...DEFAULT_READER_SETTINGS,
        readingDirection: "ltr",
      },
      input: {
        tapPreset: "custom",
        customTapGrid: customGridA,
        volumeKeyPagingMode: "inverted",
      },
    };

    // 1. ローカルセッションでバンドル水和・showTempSpreadHint（single=true / spread=false）
    const sessionLocal = createMockCoordinatorSession();
    const { unmount: unmountLocal } = renderWithSession(
      {},
      () => sessionLocal.handle,
      new File(["bundle-local"], "bundle-local.cbz"),
      undefined,
      undefined,
      createMockReaderSettingsRepo({
        getDefaultSettingsBundle: vi.fn(async () => resolvedBundleA),
      }),
    );
    await waitFor(() => {
      expect(getLatestShaderSheetProps().inputSettings).toEqual(
        resolvedBundleA.input,
      );
    });
    expect(getLatestShaderSheetProps().showTempSpreadHint).toBe(true);
    act(() => {
      getLatestShaderSheetProps().onChangeSpreadMode?.("spread");
    });
    expect(getLatestShaderSheetProps().showTempSpreadHint).toBe(false);
    unmountLocal();

    // 2. Drive巻で作品プリセットありでも端末共通 inputSettings は並行水和され、作品設定解除後も保持される
    const seriesPreset: ReaderSettings = {
      ...DEFAULT_READER_SETTINGS,
      readingDirection: "ltr",
      spreadMode: "single",
    };
    const driveInput: ReaderInputSettings = {
      tapPreset: "right-handed",
      customTapGrid: customGridA,
      volumeKeyPagingMode: "standard",
    };
    const activeRoot: DriveSyncRootRecord = {
      folderId: "root-bundle",
      folderName: "書庫",
      displayName: "書庫",
      iconPreset: "manga",
      themePreset: "amber",
      isSecret: 0,
      enabled: 1,
      metadataFetchEnabled: 1,
      addedAt: 1,
      updatedAt: 1,
      deletedAt: null,
    };
    const authSession: GoogleAuthSession = {
      accessToken: "bundle-token",
      email: "user@example.com",
      expiresAt: Date.now() + 60_000,
      hasAppDataScope: true,
    };
    const driveVolume: VolumeRecord = {
      id: "vol-bundle-1",
      seriesId: "series-bundle-1",
      volumeNumber: 1,
      volumeLabel: "第1巻",
      rawFileName: "bundle-vol01.cbz",
      driveFileId: "drive-bundle-1",
      parentFolderId: "root-bundle",
      rootFolderId: "root-bundle",
      fileSize: 1024,
      md5Checksum: "md5-bundle",
      driveModifiedTime: 100,
      coverBlob: null,
      coverStatus: "pending",
      coverCropMode: "auto",
      coverPageIndex: 0,
      coverUpdatedAt: null,
      addedAt: 1,
      updatedAt: 1,
      isTrashed: 0,
    };
    const driveSeries: SeriesRecord = {
      id: "series-bundle-1",
      title: "バンドル検証作品",
      titleReading: "ばんどるけんしょうさくひん",
      authors: [],
      publisher: "",
      label: "",
      tags: [],
      synopsis: "",
      publicationStatus: "unknown",
      knownTotalVolumes: null,
      externalIds: {},
      metadataStatus: "pending",
      sourceTitleKeys: ["バンドル検証作品"],
      metadataLocked: false,
      representativeVolumeId: "vol-bundle-1",
      readerPresetJson: serializeReaderSettingsV2(seriesPreset),
      lastReadAt: null,
      addedAt: 1,
      updatedAt: 1,
      deletedAt: null,
    };
    const driveSession = createMockCoordinatorSession();
    const driveRepo = createMockReaderSettingsRepo({
      getDefaultSettingsBundle: vi.fn(async () => ({
        settings: DEFAULT_READER_SETTINGS,
        input: driveInput,
      })),
      getDefaultSettings: vi.fn(async () => ({
        ...DEFAULT_READER_SETTINGS,
        autoCrop: true,
      })),
    });
    const driveServices = {
      createCoordinatorSession: vi.fn(() => driveSession.handle),
      zipIndexCacheRepo: createMockZipIndexCacheRepo(),
      readingProgressRepo: createMockReadingProgressRepo(),
      readerSettingsRepo: driveRepo,
      volumesRepo: {
        getById: vi.fn().mockResolvedValue(driveVolume),
        listBySeriesId: vi.fn().mockResolvedValue([]),
      },
      seriesRepo: {
        getById: vi.fn().mockResolvedValue(driveSeries),
        updateLastReadAt: vi.fn().mockResolvedValue(driveSeries),
        setReaderPreset: vi
          .fn()
          .mockResolvedValue({ ...driveSeries, readerPresetJson: null }),
      },
      driveSyncRootsRepo: {
        listActive: vi.fn().mockResolvedValue([activeRoot]),
      },
      googleAuthBridge: {
        getCachedSession: vi.fn().mockReturnValue(authSession),
        getSession: vi.fn().mockResolvedValue(authSession),
      },
      bookmarksRepo: createMockBookmarksRepo(),
      appBridge: new MockAppBridge(),
      volumeKeyBridge: new MockVolumeKeyBridge(),
      cloudBackupScheduler: new NoopCloudBackupScheduler(),
    } as unknown as ServiceContextValue;
    const driveRouter: RouterContextValue = {
      currentPath: "/read/volume/vol-bundle-1",
      route: {
        name: "reader-volume",
        path: "/read/volume/vol-bundle-1",
        volumeId: "vol-bundle-1",
      },
      readerOriginState: {
        readerOrigin: "series-detail",
        seriesId: "series-bundle-1",
        canGoBackFrom: "/series/series-bundle-1",
      },
      navigate: vi.fn(),
      replace: vi.fn(),
      back: vi.fn(),
      exitReader: vi.fn(),
      isBackBlocked: false,
      setBackBlocked: vi.fn(),
    };
    window.history.replaceState(null, "", "/read/volume/vol-bundle-1");
    useLocalReaderSessionStore.getState().clearSession();
    const { unmount: unmountDrive } = render(
      <ServiceContext.Provider value={driveServices}>
        <RouterContext.Provider value={driveRouter}>
          <ReaderPage />
        </RouterContext.Provider>
      </ServiceContext.Provider>,
    );
    await waitFor(() => {
      expect(getLatestShaderSheetProps()).toMatchObject({
        hasSeriesPreset: true,
        settingsSource: "series",
        inputSettings: driveInput,
      });
    });
    await act(async () => {
      await getLatestShaderSheetProps().onClearSeriesPreset?.();
    });
    expect(getLatestShaderSheetProps()).toMatchObject({
      hasSeriesPreset: false,
      settingsSource: "default",
      autoCrop: true,
      inputSettings: driveInput,
    });
    unmountDrive();

    // 3. 手動変更先行保護（Case A: tapPreset 先行変更 / Case B: volumeKeyPagingMode 先行変更）
    window.history.replaceState(null, "", "/read/local");
    const deferredA = createDeferred<ReaderDefaultSettingsBundle>();
    const sessionA = createMockCoordinatorSession();
    const repoA = createMockReaderSettingsRepo({
      getDefaultSettingsBundle: vi.fn(() => deferredA.promise),
    });
    const { unmount: unmountA } = renderWithSession(
      {},
      () => sessionA.handle,
      new File(["manual-a"], "manual-a.cbz"),
      undefined,
      undefined,
      repoA,
    );
    await waitFor(() => {
      expect(getLatestCanvasProps().slots).toHaveLength(1);
    });
    await act(async () => {
      getLatestShaderSheetProps().onSelectTapPreset?.("left-handed");
      await flushMicrotasks();
    });
    expect(repoA.saveInputSettings).not.toHaveBeenCalled();
    expect(getLatestShaderSheetProps().inputSettings?.tapPreset).toBe(
      "left-handed",
    );
    await act(async () => {
      deferredA.resolve(resolvedBundleA);
      await flushMicrotasks();
    });
    expect(repoA.saveInputSettings).toHaveBeenCalledTimes(1);
    expect(repoA.saveInputSettings).toHaveBeenCalledWith({
      tapPreset: "left-handed",
      customTapGrid: customGridA,
      volumeKeyPagingMode: "inverted",
    });
    expect(getLatestShaderSheetProps()).toMatchObject({
      inputSaveStatus: "saved",
      inputSaveStatusMessage: "操作設定を保存しました",
      inputSettings: {
        tapPreset: "left-handed",
        customTapGrid: customGridA,
        volumeKeyPagingMode: "inverted",
      },
    });
    unmountA();

    const deferredB = createDeferred<ReaderDefaultSettingsBundle>();
    const sessionB = createMockCoordinatorSession();
    const repoB = createMockReaderSettingsRepo({
      getDefaultSettingsBundle: vi.fn(() => deferredB.promise),
    });
    const { unmount: unmountB } = renderWithSession(
      {},
      () => sessionB.handle,
      new File(["manual-b"], "manual-b.cbz"),
      undefined,
      undefined,
      repoB,
    );
    await waitFor(() => {
      expect(getLatestCanvasProps().slots).toHaveLength(1);
    });
    await act(async () => {
      getLatestShaderSheetProps().onSelectVolumeKeyPagingMode?.("standard");
      await flushMicrotasks();
    });
    expect(repoB.saveInputSettings).not.toHaveBeenCalled();
    expect(getLatestShaderSheetProps().inputSettings?.volumeKeyPagingMode).toBe(
      "standard",
    );
    await act(async () => {
      deferredB.resolve(resolvedBundleA);
      await flushMicrotasks();
    });
    expect(repoB.saveInputSettings).toHaveBeenCalledTimes(1);
    expect(repoB.saveInputSettings).toHaveBeenCalledWith({
      tapPreset: "custom",
      customTapGrid: customGridA,
      volumeKeyPagingMode: "standard",
    });
    expect(getLatestShaderSheetProps()).toMatchObject({
      inputSaveStatus: "saved",
      inputSaveStatusMessage: "操作設定を保存しました",
      inputSettings: {
        tapPreset: "custom",
        customTapGrid: customGridA,
        volumeKeyPagingMode: "standard",
      },
    });
    unmountB();
  });

  it("ReaderShaderSheetでのタッププリセット・音量ボタン設定変更が即時部分保存され、順序逆転保護・ズーム維持・リセット分離・エラー処理が動作すること (AC-RD-30, AC-RD-31)", async () => {
    setWindowSize(375, 667);
    const saveDeferred1 = createDeferred<ReaderInputSettings>();
    const saveDeferred2 = createDeferred<ReaderInputSettings>();
    const saveDeferred3 = createDeferred<ReaderInputSettings>();
    const saveDeferred4 = createDeferred<ReaderInputSettings>();
    const saveDeferred5 = createDeferred<ReaderInputSettings>();
    const saveDeferredUnmountResolve = createDeferred<ReaderInputSettings>();
    const saveDeferredUnmountReject = createDeferred<ReaderInputSettings>();
    const saveInputSettingsMock = vi
      .fn()
      .mockImplementationOnce(() => saveDeferred1.promise)
      .mockImplementationOnce(() => saveDeferred2.promise)
      .mockImplementationOnce(() => saveDeferred3.promise)
      .mockImplementationOnce(() => saveDeferred4.promise)
      .mockImplementationOnce(() => saveDeferred5.promise)
      .mockRejectedValueOnce(new Error("input save failed"));

    const saveDefaultSettingsMock = vi.fn(async (s) => s);
    const saveDefaultSettingsBundleMock = vi.fn(async (b) => b);
    const setReaderPresetMock = vi.fn();
    const updateLastReadAtMock = vi.fn().mockResolvedValue(null);

    const activeRoot: DriveSyncRootRecord = {
      folderId: "root-sheet",
      folderName: "書庫",
      displayName: "書庫",
      iconPreset: "manga",
      themePreset: "amber",
      isSecret: 0,
      enabled: 1,
      metadataFetchEnabled: 1,
      addedAt: 1,
      updatedAt: 1,
      deletedAt: null,
    };
    const authSession: GoogleAuthSession = {
      accessToken: "sheet-token",
      email: "user@example.com",
      expiresAt: Date.now() + 60_000,
      hasAppDataScope: true,
    };
    const driveVolume: VolumeRecord = {
      id: "vol-input-1",
      seriesId: "series-input-1",
      volumeNumber: 1,
      volumeLabel: "第1巻",
      rawFileName: "input-vol01.cbz",
      driveFileId: "drive-input-1",
      parentFolderId: "root-sheet",
      rootFolderId: "root-sheet",
      fileSize: 1024,
      md5Checksum: "md5-input",
      driveModifiedTime: 100,
      coverBlob: null,
      coverStatus: "pending",
      coverCropMode: "auto",
      coverPageIndex: 0,
      coverUpdatedAt: null,
      addedAt: 1,
      updatedAt: 1,
      isTrashed: 0,
    };
    const driveSeries: SeriesRecord = {
      id: "series-input-1",
      title: "操作設定分離テスト",
      titleReading: "そうさせっていぶんりてすと",
      authors: [],
      publisher: "",
      label: "",
      tags: [],
      synopsis: "",
      publicationStatus: "unknown",
      knownTotalVolumes: null,
      externalIds: {},
      metadataStatus: "pending",
      sourceTitleKeys: ["操作設定分離テスト"],
      metadataLocked: false,
      representativeVolumeId: "vol-input-1",
      readerPresetJson: serializeReaderSettingsV2({
        ...DEFAULT_READER_SETTINGS,
        readingDirection: "ltr",
      }),
      lastReadAt: null,
      addedAt: 1,
      updatedAt: 1,
      deletedAt: null,
    };
    const driveSession = createMockCoordinatorSession();
    const driveServices = {
      createCoordinatorSession: vi.fn(() => driveSession.handle),
      zipIndexCacheRepo: createMockZipIndexCacheRepo(),
      readingProgressRepo: createMockReadingProgressRepo(),
      readerSettingsRepo: createMockReaderSettingsRepo({
        saveInputSettings: saveInputSettingsMock,
        saveDefaultSettings: saveDefaultSettingsMock,
        saveDefaultSettingsBundle: saveDefaultSettingsBundleMock,
      }),
      volumesRepo: {
        getById: vi.fn().mockResolvedValue(driveVolume),
        listBySeriesId: vi.fn().mockResolvedValue([]),
      },
      seriesRepo: {
        getById: vi.fn().mockResolvedValue(driveSeries),
        updateLastReadAt: updateLastReadAtMock,
        setReaderPreset: setReaderPresetMock,
      },
      driveSyncRootsRepo: {
        listActive: vi.fn().mockResolvedValue([activeRoot]),
      },
      googleAuthBridge: {
        getCachedSession: vi.fn().mockReturnValue(authSession),
        getSession: vi.fn().mockResolvedValue(authSession),
      },
      bookmarksRepo: createMockBookmarksRepo(),
      appBridge: new MockAppBridge(),
      volumeKeyBridge: new MockVolumeKeyBridge(),
      cloudBackupScheduler: new NoopCloudBackupScheduler(),
    } as unknown as ServiceContextValue;
    const driveRouter: RouterContextValue = {
      currentPath: "/read/volume/vol-input-1",
      route: {
        name: "reader-volume",
        path: "/read/volume/vol-input-1",
        volumeId: "vol-input-1",
      },
      readerOriginState: {
        readerOrigin: "series-detail",
        seriesId: "series-input-1",
        canGoBackFrom: "/series/series-input-1",
      },
      navigate: vi.fn(),
      replace: vi.fn(),
      back: vi.fn(),
      exitReader: vi.fn(),
      isBackBlocked: false,
      setBackBlocked: vi.fn(),
    };
    window.history.replaceState(null, "", "/read/volume/vol-input-1");
    useLocalReaderSessionStore.getState().clearSession();
    const { unmount } = render(
      <ServiceContext.Provider value={driveServices}>
        <RouterContext.Provider value={driveRouter}>
          <ReaderPage />
        </RouterContext.Provider>
      </ServiceContext.Provider>,
    );
    await waitFor(() => {
      expect(getLatestCanvasProps().slots).toHaveLength(1);
    });
    updateLastReadAtMock.mockClear();

    // ズーム 2.0x に拡大した状態で操作設定を変更してもズームが維持される
    const surface = screen.getByTestId("reader-interaction-surface");
    mockSurfaceRect(surface, { left: 0, width: 375, top: 0, height: 667 });
    enableGestureFakeTimers();
    fireEvent.click(surface, { clientX: 187, clientY: 333 });
    await advanceGestureTimers(60);
    fireEvent.click(surface, { clientX: 187, clientY: 333 });
    await advanceGestureTimers(300);
    const zoomedValue = getLatestZoomPillProps().zoom;
    expect(formatZoomLabel(zoomedValue)).toBe("2.0×");

    act(() => {
      getLatestHudProps().onOpenShaderSheet?.();
    });

    // 1. 正常保存＋作品別/5要素設定の非汚染
    act(() => {
      getLatestShaderSheetProps().onSelectTapPreset?.("right-handed");
    });
    expect(getLatestZoomPillProps().zoom).toBe(zoomedValue);
    expect(getLatestShaderSheetProps().inputSettings?.tapPreset).toBe(
      "right-handed",
    );
    expect(saveInputSettingsMock).toHaveBeenCalledWith({
      ...DEFAULT_READER_INPUT_SETTINGS,
      tapPreset: "right-handed",
    });
    await act(async () => {
      saveDeferred1.resolve({
        ...DEFAULT_READER_INPUT_SETTINGS,
        tapPreset: "right-handed",
      });
      await flushMicrotasks();
    });
    expect(getLatestShaderSheetProps()).toMatchObject({
      inputSaveStatus: "saved",
      inputSaveStatusMessage: "操作設定を保存しました",
      settingsSource: "series",
      hasSeriesPreset: true,
      readingDirection: "ltr",
    });
    expect(saveDefaultSettingsMock).not.toHaveBeenCalled();
    expect(saveDefaultSettingsBundleMock).not.toHaveBeenCalled();
    expect(setReaderPresetMock).not.toHaveBeenCalled();
    expect(updateLastReadAtMock).not.toHaveBeenCalled();

    // 2. シート再オープンで操作設定フィードバックが idle へクリアされる
    act(() => {
      getLatestShaderSheetProps().onClose();
      getLatestHudProps().onOpenShaderSheet?.();
    });
    expect(getLatestShaderSheetProps()).toMatchObject({
      inputSaveStatus: "idle",
      inputSaveStatusMessage: null,
    });

    // 3. inputSaveSeqRef 順序逆転保護（後発 resolve 先着後の先発 resolve/reject 無視）
    act(() => {
      getLatestShaderSheetProps().onSelectTapPreset?.("left-handed");
      getLatestShaderSheetProps().onSelectVolumeKeyPagingMode?.("inverted");
    });
    await act(async () => {
      saveDeferred3.resolve({
        tapPreset: "left-handed",
        customTapGrid: DEFAULT_CUSTOM_TAP_GRID,
        volumeKeyPagingMode: "inverted",
      });
      await flushMicrotasks();
    });
    await act(async () => {
      saveDeferred2.resolve({
        tapPreset: "standard",
        customTapGrid: DEFAULT_CUSTOM_TAP_GRID,
        volumeKeyPagingMode: "off",
      });
      await flushMicrotasks();
    });
    expect(getLatestShaderSheetProps().inputSettings).toEqual({
      tapPreset: "left-handed",
      customTapGrid: DEFAULT_CUSTOM_TAP_GRID,
      volumeKeyPagingMode: "inverted",
    });

    diagnosticLogger.clear();
    act(() => {
      getLatestShaderSheetProps().onSelectTapPreset?.("custom");
      getLatestShaderSheetProps().onSelectTapPreset?.("standard");
    });
    await act(async () => {
      saveDeferred5.resolve({
        tapPreset: "standard",
        customTapGrid: DEFAULT_CUSTOM_TAP_GRID,
        volumeKeyPagingMode: "inverted",
      });
      await flushMicrotasks();
    });
    await act(async () => {
      saveDeferred4.reject(new Error("stale save reject"));
      await flushMicrotasks();
    });
    expect(getLatestShaderSheetProps()).toMatchObject({
      inputSaveStatus: "saved",
      inputSaveStatusMessage: "操作設定を保存しました",
      inputSettings: {
        tapPreset: "standard",
        customTapGrid: DEFAULT_CUSTOM_TAP_GRID,
        volumeKeyPagingMode: "inverted",
      },
    });
    expect(diagnosticLogger.getEntries()).toEqual([]);

    // 4. 保存失敗時は warn ログ＋エラーメッセージ
    await act(async () => {
      getLatestShaderSheetProps().onSelectVolumeKeyPagingMode?.("standard");
      await flushMicrotasks();
    });
    expect(getLatestShaderSheetProps()).toMatchObject({
      inputSaveStatus: "error",
      inputSaveStatusMessage: "操作設定の保存に失敗しました",
    });
    expect(diagnosticLogger.getEntries()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          level: "warn",
          scope: "reader",
        }),
      ]),
    );

    // 5. 「画質を初期値に戻す」は画質 4 スライダーのみ戻し、表示設定・端末共通操作設定・拡大率を維持する
    act(() => {
      getLatestShaderSheetProps().onChangeShaderParams({
        sharpness: 0.4,
        whitePoint: 0.85,
        blackPoint: 0.1,
        gamma: 1.2,
      });
    });
    expect(getLatestShaderSheetProps().shaderParams).toEqual({
      sharpness: 0.4,
      whitePoint: 0.85,
      blackPoint: 0.1,
      gamma: 1.2,
    });
    act(() => {
      getLatestShaderSheetProps().onReset();
    });
    expect(getLatestShaderSheetProps().shaderParams).toEqual(
      DEFAULT_SHADER_CORRECTION_PARAMS,
    );
    expect(getLatestShaderSheetProps().readingDirection).toBe("ltr");
    expect(getLatestShaderSheetProps().inputSettings).toEqual({
      tapPreset: "standard",
      customTapGrid: DEFAULT_CUSTOM_TAP_GRID,
      volumeKeyPagingMode: "standard",
    });
    expect(formatZoomLabel(getLatestZoomPillProps().zoom)).toBe("2.0×");
    unmount();
    vi.useRealTimers();

    // 6. saveInputSettings 待機中のアンマウント（resolve / reject）安全ガード
    window.history.replaceState(null, "", "/read/local");
    const sessionU1 = createMockCoordinatorSession();
    const { unmount: unmountU1 } = renderWithSession(
      {},
      () => sessionU1.handle,
      new File(["u1"], "u1.cbz"),
      undefined,
      undefined,
      createMockReaderSettingsRepo({
        saveInputSettings: vi.fn(() => saveDeferredUnmountResolve.promise),
      }),
    );
    await waitFor(() => {
      expect(sessionU1.api.openArchive).toHaveBeenCalledTimes(1);
    });
    act(() => {
      getLatestShaderSheetProps().onSelectTapPreset?.("right-handed");
    });
    unmountU1();
    await act(async () => {
      saveDeferredUnmountResolve.resolve(DEFAULT_READER_INPUT_SETTINGS);
      await flushMicrotasks();
    });

    const sessionU2 = createMockCoordinatorSession();
    const { unmount: unmountU2 } = renderWithSession(
      {},
      () => sessionU2.handle,
      new File(["u2"], "u2.cbz"),
      undefined,
      undefined,
      createMockReaderSettingsRepo({
        saveInputSettings: vi.fn(() => saveDeferredUnmountReject.promise),
      }),
    );
    await waitFor(() => {
      expect(getLatestCanvasProps().slots).toHaveLength(1);
    });
    diagnosticLogger.clear();
    act(() => {
      getLatestShaderSheetProps().onSelectVolumeKeyPagingMode?.("inverted");
    });
    unmountU2();
    await act(async () => {
      saveDeferredUnmountReject.reject(new Error("late unmount save error"));
      await flushMicrotasks();
    });
    expect(diagnosticLogger.getEntries()).toEqual([]);
  });

  it("非同期水和と操作設定即時部分保存の競合（customTapGrid・未操作側維持・待機中連打saveSeqスキップ・水和失敗フォールバック・待機中アンマウント・Drive事前検証中操作）が安全に処理されること (AC-RD-30, AC-RD-31)", async () => {
    setWindowSize(375, 667);
    const savedCustomGrid: TapZoneGrid = [
      "next",
      "toggle-temp-spread",
      "prev",
      "none",
      "toggle-hud",
      "prev",
      "next",
      "none",
      "prev",
    ];
    const savedBundle: ReaderDefaultSettingsBundle = {
      settings: DEFAULT_READER_SETTINGS,
      input: {
        tapPreset: "custom",
        customTapGrid: savedCustomGrid,
        volumeKeyPagingMode: "off",
      },
    };

    // 1. 水和完了前に tapPreset -> volumeKeyPagingMode を連打: 先行 saveSeq はスキップされ、両操作と customTapGrid を維持して 1 回だけ保存される
    window.history.replaceState(null, "", "/read/local");
    const deferredSeq = createDeferred<ReaderDefaultSettingsBundle>();
    const repoSeq = createMockReaderSettingsRepo({
      getDefaultSettingsBundle: vi.fn(() => deferredSeq.promise),
    });
    const sessionSeq = createMockCoordinatorSession();
    const { unmount: unmountSeq } = renderWithSession(
      {},
      () => sessionSeq.handle,
      new File(["seq-race"], "seq-race.cbz"),
      undefined,
      undefined,
      repoSeq,
    );
    await waitFor(() => {
      expect(getLatestCanvasProps().slots).toHaveLength(1);
    });
    act(() => {
      getLatestShaderSheetProps().onSelectTapPreset?.("right-handed");
      getLatestShaderSheetProps().onSelectVolumeKeyPagingMode?.("inverted");
    });
    expect(repoSeq.saveInputSettings).not.toHaveBeenCalled();
    expect(getLatestShaderSheetProps().inputSettings).toEqual({
      tapPreset: "right-handed",
      customTapGrid: DEFAULT_CUSTOM_TAP_GRID,
      volumeKeyPagingMode: "inverted",
    });

    await act(async () => {
      deferredSeq.resolve(savedBundle);
      await flushMicrotasks();
    });
    expect(repoSeq.saveInputSettings).toHaveBeenCalledTimes(1);
    expect(repoSeq.saveInputSettings).toHaveBeenCalledWith({
      tapPreset: "right-handed",
      customTapGrid: savedCustomGrid,
      volumeKeyPagingMode: "inverted",
    });
    expect(getLatestShaderSheetProps()).toMatchObject({
      inputSaveStatus: "saved",
      inputSaveStatusMessage: "操作設定を保存しました",
      inputSettings: {
        tapPreset: "right-handed",
        customTapGrid: savedCustomGrid,
        volumeKeyPagingMode: "inverted",
      },
    });
    unmountSeq();

    // 2. 水和失敗時（getDefaultSettingsBundle reject）でも null 安全処理でフォールバック保存される
    diagnosticLogger.clear();
    window.history.replaceState(null, "", "/read/local");
    const deferredFail = createDeferred<ReaderDefaultSettingsBundle>();
    const repoFail = createMockReaderSettingsRepo({
      getDefaultSettingsBundle: vi.fn(() => deferredFail.promise),
    });
    const sessionFail = createMockCoordinatorSession();
    const { unmount: unmountFail } = renderWithSession(
      {},
      () => sessionFail.handle,
      new File(["fail-hydrate"], "fail-hydrate.cbz"),
      undefined,
      undefined,
      repoFail,
    );
    await waitFor(() => {
      expect(getLatestCanvasProps().slots).toHaveLength(1);
    });
    act(() => {
      getLatestShaderSheetProps().onSelectTapPreset?.("left-handed");
    });
    expect(repoFail.saveInputSettings).not.toHaveBeenCalled();

    await act(async () => {
      deferredFail.reject(new Error("hydration bundle error"));
      await flushMicrotasks();
    });
    expect(diagnosticLogger.getEntries()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          level: "warn",
          scope: "reader",
        }),
      ]),
    );
    expect(repoFail.saveInputSettings).toHaveBeenCalledTimes(1);
    expect(repoFail.saveInputSettings).toHaveBeenCalledWith({
      tapPreset: "left-handed",
      customTapGrid: DEFAULT_CUSTOM_TAP_GRID,
      volumeKeyPagingMode: "off",
    });
    expect(getLatestShaderSheetProps()).toMatchObject({
      inputSaveStatus: "saved",
      inputSettings: {
        tapPreset: "left-handed",
        customTapGrid: DEFAULT_CUSTOM_TAP_GRID,
        volumeKeyPagingMode: "off",
      },
    });
    unmountFail();

    // 3. 水和待機中にアンマウントされた場合は saveInputSettings を呼ばずに安全終了する
    window.history.replaceState(null, "", "/read/local");
    const deferredUnmount = createDeferred<ReaderDefaultSettingsBundle>();
    const repoUnmount = createMockReaderSettingsRepo({
      getDefaultSettingsBundle: vi.fn(() => deferredUnmount.promise),
    });
    const sessionUnmount = createMockCoordinatorSession();
    const { unmount: unmountEarly } = renderWithSession(
      {},
      () => sessionUnmount.handle,
      new File(["unmount-hydrate"], "unmount-hydrate.cbz"),
      undefined,
      undefined,
      repoUnmount,
    );
    await waitFor(() => {
      expect(getLatestCanvasProps().slots).toHaveLength(1);
    });
    act(() => {
      getLatestShaderSheetProps().onSelectTapPreset?.("right-handed");
    });
    expect(repoUnmount.saveInputSettings).not.toHaveBeenCalled();
    unmountEarly();
    await act(async () => {
      deferredUnmount.resolve(savedBundle);
      await flushMicrotasks();
    });
    expect(repoUnmount.saveInputSettings).not.toHaveBeenCalled();

    // 4. Drive プレバリデーション中の getDefaultSettingsBundle 待機中に tapPreset 変更しても customTapGrid と volumeKeyPagingMode を破壊しない
    const activeRoot: DriveSyncRootRecord = {
      folderId: "root-preval",
      folderName: "書庫",
      displayName: "書庫",
      iconPreset: "manga",
      themePreset: "amber",
      isSecret: 0,
      enabled: 1,
      metadataFetchEnabled: 1,
      addedAt: 1,
      updatedAt: 1,
      deletedAt: null,
    };
    const authSession: GoogleAuthSession = {
      accessToken: "preval-token",
      email: "user@example.com",
      expiresAt: Date.now() + 60_000,
      hasAppDataScope: true,
    };
    const driveVolume: VolumeRecord = {
      id: "vol-preval-1",
      seriesId: "series-preval-1",
      volumeNumber: 1,
      volumeLabel: "第1巻",
      rawFileName: "preval-vol01.cbz",
      driveFileId: "drive-preval-1",
      parentFolderId: "root-preval",
      rootFolderId: "root-preval",
      fileSize: 1024,
      md5Checksum: "md5-preval",
      driveModifiedTime: 100,
      coverBlob: null,
      coverStatus: "pending",
      coverCropMode: "auto",
      coverPageIndex: 0,
      coverUpdatedAt: null,
      addedAt: 1,
      updatedAt: 1,
      isTrashed: 0,
    };
    const driveSeries: SeriesRecord = {
      id: "series-preval-1",
      title: "事前検証競合テスト",
      titleReading: "じぜんけんしょうきょうごうてすと",
      authors: [],
      publisher: "",
      label: "",
      tags: [],
      synopsis: "",
      publicationStatus: "unknown",
      knownTotalVolumes: null,
      externalIds: {},
      metadataStatus: "pending",
      sourceTitleKeys: ["事前検証競合テスト"],
      metadataLocked: false,
      representativeVolumeId: "vol-preval-1",
      readerPresetJson: null,
      lastReadAt: null,
      addedAt: 1,
      updatedAt: 1,
      deletedAt: null,
    };
    const pendingDriveSeries = createDeferred<SeriesRecord | null>();
    const pendingDriveBundle = createDeferred<ReaderDefaultSettingsBundle>();
    const repoDrive = createMockReaderSettingsRepo({
      getDefaultSettingsBundle: vi.fn(() => pendingDriveBundle.promise),
    });
    const driveSession = createMockCoordinatorSession();
    const driveServices = {
      createCoordinatorSession: vi.fn(() => driveSession.handle),
      zipIndexCacheRepo: createMockZipIndexCacheRepo(),
      readingProgressRepo: createMockReadingProgressRepo(),
      readerSettingsRepo: repoDrive,
      volumesRepo: {
        getById: vi.fn().mockResolvedValue(driveVolume),
        listBySeriesId: vi.fn().mockResolvedValue([]),
      },
      seriesRepo: {
        getById: vi.fn(() => pendingDriveSeries.promise),
        updateLastReadAt: vi.fn().mockResolvedValue(driveSeries),
      },
      driveSyncRootsRepo: {
        listActive: vi.fn().mockResolvedValue([activeRoot]),
      },
      googleAuthBridge: {
        getCachedSession: vi.fn().mockReturnValue(authSession),
        getSession: vi.fn().mockResolvedValue(authSession),
      },
      bookmarksRepo: createMockBookmarksRepo(),
      appBridge: new MockAppBridge(),
      volumeKeyBridge: new MockVolumeKeyBridge(),
      cloudBackupScheduler: new NoopCloudBackupScheduler(),
    } as unknown as ServiceContextValue;
    const driveRouter: RouterContextValue = {
      currentPath: "/read/volume/vol-preval-1",
      route: {
        name: "reader-volume",
        path: "/read/volume/vol-preval-1",
        volumeId: "vol-preval-1",
      },
      readerOriginState: {
        readerOrigin: "series-detail",
        seriesId: "series-preval-1",
        canGoBackFrom: "/series/series-preval-1",
      },
      navigate: vi.fn(),
      replace: vi.fn(),
      back: vi.fn(),
      exitReader: vi.fn(),
      isBackBlocked: false,
      setBackBlocked: vi.fn(),
    };
    window.history.replaceState(null, "", "/read/volume/vol-preval-1");
    useLocalReaderSessionStore.getState().clearSession();
    const { unmount: unmountDrivePreval } = render(
      <ServiceContext.Provider value={driveServices}>
        <RouterContext.Provider value={driveRouter}>
          <ReaderPage />
        </RouterContext.Provider>
      </ServiceContext.Provider>,
    );
    await waitFor(() => {
      expect(repoDrive.getDefaultSettingsBundle).toHaveBeenCalledTimes(1);
    });
    act(() => {
      getLatestShaderSheetProps().onSelectTapPreset?.("left-handed");
    });
    expect(repoDrive.saveInputSettings).not.toHaveBeenCalled();

    await act(async () => {
      pendingDriveBundle.resolve({
        settings: DEFAULT_READER_SETTINGS,
        input: {
          tapPreset: "custom",
          customTapGrid: savedCustomGrid,
          volumeKeyPagingMode: "inverted",
        },
      });
      await flushMicrotasks();
    });
    expect(repoDrive.saveInputSettings).toHaveBeenCalledTimes(1);
    expect(repoDrive.saveInputSettings).toHaveBeenCalledWith({
      tapPreset: "left-handed",
      customTapGrid: savedCustomGrid,
      volumeKeyPagingMode: "inverted",
    });

    await act(async () => {
      pendingDriveSeries.resolve(driveSeries);
      await flushMicrotasks();
    });
    await waitFor(() => {
      expect(getLatestCanvasProps().slots).toHaveLength(1);
    });
    expect(getLatestShaderSheetProps()).toMatchObject({
      inputSaveStatus: "saved",
      inputSettings: {
        tapPreset: "left-handed",
        customTapGrid: savedCustomGrid,
        volumeKeyPagingMode: "inverted",
      },
    });
    unmountDrivePreval();
  });

  it("3x3タップ領域評価（right-handed / left-handed / custom none 無操作 / 拡大時HUD固定トグル）が仕様通り動作すること (AC-RD-30)", async () => {
    setWindowSize(375, 667);
    const customNoneGrid: TapZoneGrid = [
      "next",
      "toggle-temp-spread",
      "prev",
      "none",
      "toggle-hud",
      "next-volume",
      "next",
      "none",
      "prev-volume",
    ];
    const mockSession = createMockCoordinatorSession({
      openArchive: vi.fn(async () => ({
        pageCount: 6,
        entries: [],
        fromIndexCache: false,
      })),
    });
    const { unmount } = renderWithSession(
      {},
      () => mockSession.handle,
      new File(["tap-3x3"], "tap-3x3.cbz"),
      undefined,
      undefined,
      createMockReaderSettingsRepo({
        getDefaultSettingsBundle: vi.fn(async () =>
          createSettingsBundle(DEFAULT_READER_SETTINGS, {
            tapPreset: "custom",
            customTapGrid: customNoneGrid,
            volumeKeyPagingMode: "off",
          }),
        ),
      }),
    );
    await waitFor(() => {
      expect(getLatestCanvasProps().slots).toHaveLength(1);
    });
    const surface = screen.getByTestId("reader-interaction-surface");
    mockSurfaceRect(surface, { left: 0, width: 375, top: 0, height: 667 });
    enableGestureFakeTimers();

    // 1. custom の "none" / "next-volume" / "prev-volume" セルは等倍時に HUD 開閉へ誤フォールバックしないこと
    fireEvent.click(surface, { clientX: 40, clientY: 333 });
    await advanceTapDelay();
    expect(getLatestHudProps().isOpen).toBe(false);
    expect(getLatestHudProps().currentPageIndex).toBe(0);
    expect(getLatestHudProps().isTempSpreadActive).toBe(false);

    fireEvent.click(surface, { clientX: 330, clientY: 333 });
    await advanceTapDelay();
    expect(getLatestHudProps().isOpen).toBe(false);
    expect(getLatestHudProps().currentPageIndex).toBe(0);
    expect(getLatestHudProps().isTempSpreadActive).toBe(false);

    fireEvent.click(surface, { clientX: 330, clientY: 560 });
    await advanceTapDelay();
    expect(getLatestHudProps().isOpen).toBe(false);
    expect(getLatestHudProps().currentPageIndex).toBe(0);
    expect(getLatestHudProps().isTempSpreadActive).toBe(false);

    // 2. right-handed へ切替: 上段中央は一時見開き、下段中央は次へ
    act(() => {
      getLatestShaderSheetProps().onSelectTapPreset?.("right-handed");
    });
    fireEvent.click(surface, { clientX: 187, clientY: 100 });
    await advanceTapDelay();
    await act(async () => {
      await flushMicrotasks();
    });
    expect(getLatestHudProps().isTempSpreadActive).toBe(true);
    fireEvent.click(surface, { clientX: 187, clientY: 100 });
    await advanceTapDelay();
    await act(async () => {
      await flushMicrotasks();
    });
    expect(getLatestHudProps().isTempSpreadActive).toBe(false);

    fireEvent.click(surface, { clientX: 187, clientY: 560 });
    await advanceTapAndSlide();
    expect(getLatestHudProps().currentPageIndex).toBe(1);

    // 3. left-handed へ切替: 上段左は次へ、下段右は前へ
    act(() => {
      getLatestShaderSheetProps().onSelectTapPreset?.("left-handed");
    });
    fireEvent.click(surface, { clientX: 40, clientY: 100 });
    await advanceTapAndSlide();
    expect(getLatestHudProps().currentPageIndex).toBe(2);

    fireEvent.click(surface, { clientX: 330, clientY: 560 });
    await advanceTapAndSlide();
    expect(getLatestHudProps().currentPageIndex).toBe(1);

    // 4. custom へ戻し拡大(2.0x)中は、"none" セルでも "next" セルでも常に HUD トグルのみ
    act(() => {
      getLatestShaderSheetProps().onSelectTapPreset?.("custom");
    });
    fireEvent.click(surface, { clientX: 187, clientY: 333 });
    await advanceGestureTimers(60);
    fireEvent.click(surface, { clientX: 187, clientY: 333 });
    await advanceGestureTimers(300);
    expect(formatZoomLabel(getLatestZoomPillProps().zoom)).toBe("2.0×");

    fireEvent.click(surface, { clientX: 40, clientY: 333 }); // 等倍時 none -> 拡大中は HUD 開く
    await advanceTapDelay();
    expect(getLatestHudProps().isOpen).toBe(true);
    expect(getLatestHudProps().currentPageIndex).toBe(1);

    fireEvent.click(surface, { clientX: 40, clientY: 100 }); // 等倍時 next -> 拡大中は HUD 閉じるのみ
    await advanceTapDelay();
    expect(getLatestHudProps().isOpen).toBe(false);
    expect(getLatestHudProps().currentPageIndex).toBe(1);

    unmount();
    vi.useRealTimers();
  });

  it("Android音量ボタン捕捉ライフサイクル（有効化条件・標準/反転・LTR独立・ズーム自動リセット・シート/OS/エラー/終了/競合ガード）が仕様通り動作すること (AC-RD-31)", async () => {
    const originalVisibilityDescriptor = Object.getOwnPropertyDescriptor(
      document,
      "visibilityState",
    );

    try {
      // 1. initialSnapshot 描画時はブリッジ購読・setCaptureEnabled をスキップ
      const snapshotAppBridge = new MockAppBridge();
      const snapshotVolumeBridge = new MockVolumeKeyBridge();
      const snapSetSpy = vi.spyOn(snapshotVolumeBridge, "setCaptureEnabled");
      const snapAddSpy = vi.spyOn(snapshotVolumeBridge, "addListener");
      const snapAppSpy = vi.spyOn(
        snapshotAppBridge,
        "addAppStateChangeListener",
      );
      const { unmount: unmountSnap } = renderWithSession(
        {
          initialSnapshot: {
            totalPages: 6,
            inputSettings: {
              tapPreset: "standard",
              customTapGrid: DEFAULT_CUSTOM_TAP_GRID,
              volumeKeyPagingMode: "standard",
            },
          },
        },
        undefined,
        undefined,
        undefined,
        undefined,
        undefined,
        snapshotAppBridge,
        snapshotVolumeBridge,
      );
      expect(snapSetSpy).not.toHaveBeenCalled();
      expect(snapAddSpy).not.toHaveBeenCalled();
      expect(snapAppSpy).not.toHaveBeenCalled();
      unmountSnap();

      // 2. 標準/反転・LTR独立・ズーム自動リセット・シート・OS状態・visibility・競合ガード
      setWindowSize(375, 667);
      const appBridge = new MockAppBridge();
      const volumeKeyBridge = new MockVolumeKeyBridge();
      let capturedListener:
        Parameters<VolumeKeyBridge["addListener"]>[0] | null = null;
      const originalAddListener =
        volumeKeyBridge.addListener.bind(volumeKeyBridge);
      const addListenerSpy = vi
        .spyOn(volumeKeyBridge, "addListener")
        .mockImplementation((handler) => {
          capturedListener = handler;
          return originalAddListener(handler);
        });
      const setCaptureEnabledSpy = vi.spyOn(
        volumeKeyBridge,
        "setCaptureEnabled",
      );

      const pendingOpenDeferred = createDeferred<OpenArchiveResult>();
      const mockSession = createMockCoordinatorSession({
        openArchive: vi.fn(() => pendingOpenDeferred.promise),
      });
      const { unmount } = renderWithSession(
        {},
        () => mockSession.handle,
        new File(["volume-key"], "volume-key.cbz"),
        undefined,
        undefined,
        createMockReaderSettingsRepo({
          getDefaultSettingsBundle: vi.fn(async () =>
            createSettingsBundle(
              { ...DEFAULT_READER_SETTINGS, readingDirection: "ltr" },
              {
                tapPreset: "standard",
                customTapGrid: DEFAULT_CUSTOM_TAP_GRID,
                volumeKeyPagingMode: "off",
              },
            ),
          ),
        }),
        appBridge,
        volumeKeyBridge,
      );
      await waitFor(() => {
        expect(mockSession.api.openArchive).toHaveBeenCalledTimes(1);
      });
      // addListener が setCaptureEnabled より先行登録されていること
      expect(addListenerSpy.mock.invocationCallOrder[0]).toBeLessThan(
        setCaptureEnabledSpy.mock.invocationCallOrder[0],
      );
      // openArchive 保留中 (!canNavigatePages) にリスナー直接発火しても無操作
      expect(capturedListener).not.toBeNull();
      act(() => {
        capturedListener?.("down");
      });
      expect(volumeKeyBridge.isCaptureEnabled()).toBe(false);

      await act(async () => {
        pendingOpenDeferred.resolve({
          pageCount: 6,
          entries: [],
          fromIndexCache: false,
        });
        await flushMicrotasks();
      });
      await waitFor(() => {
        expect(getLatestCanvasProps().slots).toHaveLength(1);
      });
      const surface = screen.getByTestId("reader-interaction-surface");
      mockSurfaceRect(surface, { left: 0, width: 375, top: 0, height: 667 });
      enableGestureFakeTimers();

      // off 時は capture 無効・直コールしても無操作
      expect(volumeKeyBridge.isCaptureEnabled()).toBe(false);
      expect(volumeKeyBridge.emitVolumeKey("down")).toBe(false);
      act(() => {
        capturedListener?.("down");
      });
      expect(getLatestHudProps().currentPageIndex).toBe(0);

      // standard へ切替 -> capture 有効化・LTR でも下=次へ / 上=前へ
      act(() => {
        getLatestShaderSheetProps().onSelectVolumeKeyPagingMode?.("standard");
      });
      expect(volumeKeyBridge.isCaptureEnabled()).toBe(true);
      act(() => {
        expect(volumeKeyBridge.emitVolumeKey("down")).toBe(true);
      });
      await advanceSlideAnimation();
      await act(async () => {
        await flushMicrotasks();
      });
      expect(getLatestHudProps().currentPageIndex).toBe(1);

      act(() => {
        expect(volumeKeyBridge.emitVolumeKey("up")).toBe(true);
      });
      await advanceSlideAnimation();
      await act(async () => {
        await flushMicrotasks();
      });
      expect(getLatestHudProps().currentPageIndex).toBe(0);

      // ズーム 2.0x 中でも音量キーでページ送りすると 1.0x へ自動リセット
      fireEvent.click(surface, { clientX: 187, clientY: 333 });
      await advanceGestureTimers(60);
      fireEvent.click(surface, { clientX: 187, clientY: 333 });
      await advanceGestureTimers(300);
      expect(formatZoomLabel(getLatestZoomPillProps().zoom)).toBe("2.0×");
      act(() => {
        expect(volumeKeyBridge.emitVolumeKey("down")).toBe(true);
      });
      await advanceSlideAnimation();
      await act(async () => {
        await flushMicrotasks();
      });
      expect(getLatestZoomPillProps().zoom).toBe(1);
      expect(getLatestHudProps().currentPageIndex).toBe(1);

      // inverted へ切替 -> 上=次へ / 下=前へ
      act(() => {
        getLatestShaderSheetProps().onSelectVolumeKeyPagingMode?.("inverted");
      });
      act(() => {
        expect(volumeKeyBridge.emitVolumeKey("up")).toBe(true);
      });
      await advanceSlideAnimation();
      await act(async () => {
        await flushMicrotasks();
      });
      expect(getLatestHudProps().currentPageIndex).toBe(2);
      act(() => {
        expect(volumeKeyBridge.emitVolumeKey("down")).toBe(true);
      });
      await advanceSlideAnimation();
      await act(async () => {
        await flushMicrotasks();
      });
      expect(getLatestHudProps().currentPageIndex).toBe(1);

      // 設定シート開時は捕捉解除＆直コール無操作、閉じると復帰
      act(() => {
        getLatestHudProps().onOpenShaderSheet?.();
      });
      expect(volumeKeyBridge.isCaptureEnabled()).toBe(false);
      act(() => {
        capturedListener?.("up");
      });
      expect(getLatestHudProps().currentPageIndex).toBe(1);
      act(() => {
        getLatestShaderSheetProps().onClose();
      });
      expect(volumeKeyBridge.isCaptureEnabled()).toBe(true);

      // appStateChange(false) -> OS 音量操作復帰、直コール無操作
      await act(async () => {
        await appBridge.emitAppStateChange(false);
      });
      expect(volumeKeyBridge.isCaptureEnabled()).toBe(false);
      act(() => {
        capturedListener?.("up");
      });
      expect(getLatestHudProps().currentPageIndex).toBe(1);

      // isAppActive=false のまま visibilitychange(visible) が先着しても捕捉復帰しない
      Object.defineProperty(document, "visibilityState", {
        configurable: true,
        get: () => "hidden",
      });
      act(() => {
        document.dispatchEvent(new Event("visibilitychange"));
      });
      Object.defineProperty(document, "visibilityState", {
        configurable: true,
        get: () => "visible",
      });
      act(() => {
        document.dispatchEvent(new Event("visibilitychange"));
      });
      expect(volumeKeyBridge.isCaptureEnabled()).toBe(false);

      // hidden 中に isActive: true が先着しても捕捉復帰しない
      Object.defineProperty(document, "visibilityState", {
        configurable: true,
        get: () => "hidden",
      });
      act(() => {
        document.dispatchEvent(new Event("visibilitychange"));
      });
      await act(async () => {
        await appBridge.emitAppStateChange(true);
      });
      expect(volumeKeyBridge.isCaptureEnabled()).toBe(false);

      // visible 復帰で再び capture 有効化
      Object.defineProperty(document, "visibilityState", {
        configurable: true,
        get: () => "visible",
      });
      act(() => {
        document.dispatchEvent(new Event("visibilitychange"));
      });
      expect(volumeKeyBridge.isCaptureEnabled()).toBe(true);

      // TR-08 閉鎖時に setCaptureEnabled(false) が発行され、閉鎖中の直コールは無視される
      act(() => {
        getLatestHudProps().onClose();
      });
      expect(volumeKeyBridge.isCaptureEnabled()).toBe(false);
      act(() => {
        capturedListener?.("up");
      });
      unmount();
      vi.useRealTimers();

      // 3. fatal error 時・unmount 時・setCaptureEnabled 拒否時の安全性
      window.history.replaceState(null, "", "/read/local");
      const errAppBridge = new MockAppBridge();
      const errVolumeBridge = new MockVolumeKeyBridge();
      const failingSession = createMockCoordinatorSession({
        openArchive: vi
          .fn()
          .mockRejectedValue(new ZipArchiveError("CORRUPT_ZIP", "破損")),
      });
      const { unmount: unmountErr } = renderWithSession(
        {},
        () => failingSession.handle,
        new File(["bad"], "bad.cbz"),
        undefined,
        undefined,
        createMockReaderSettingsRepo({
          getDefaultSettingsBundle: vi.fn(async () =>
            createSettingsBundle(DEFAULT_READER_SETTINGS, {
              tapPreset: "standard",
              customTapGrid: DEFAULT_CUSTOM_TAP_GRID,
              volumeKeyPagingMode: "standard",
            }),
          ),
        }),
        errAppBridge,
        errVolumeBridge,
      );
      await waitFor(() => {
        expect(getLatestErrorViewProps().errorCode).toBe("CORRUPT_ZIP");
      });
      expect(errVolumeBridge.isCaptureEnabled()).toBe(false);
      unmountErr();

      // 4. setCaptureEnabled が拒否されても unhandledRejection を出さない (.catch(() => {}) の検証)
      window.history.replaceState(null, "", "/read/local");
      const rejectAppBridge = new MockAppBridge();
      const rejectVolumeBridge = new MockVolumeKeyBridge();
      vi.spyOn(rejectVolumeBridge, "setCaptureEnabled").mockRejectedValue(
        new Error("native volume capture failed"),
      );
      const unhandledRejections: unknown[] = [];
      const onUnhandled = (reason: unknown) => {
        unhandledRejections.push(reason);
      };
      process.on("unhandledRejection", onUnhandled);
      try {
        const rejectSession = createMockCoordinatorSession();
        const { unmount: unmountReject } = renderWithSession(
          {},
          () => rejectSession.handle,
          new File(["rej"], "rej.cbz"),
          undefined,
          undefined,
          createMockReaderSettingsRepo({
            getDefaultSettingsBundle: vi.fn(async () =>
              createSettingsBundle(DEFAULT_READER_SETTINGS, {
                tapPreset: "standard",
                customTapGrid: DEFAULT_CUSTOM_TAP_GRID,
                volumeKeyPagingMode: "standard",
              }),
            ),
          }),
          rejectAppBridge,
          rejectVolumeBridge,
        );
        await waitFor(() => {
          expect(getLatestCanvasProps().slots).toHaveLength(1);
        });
        act(() => {
          getLatestHudProps().onClose();
        });
        unmountReject();
        await act(async () => {
          await flushMicrotasks();
        });
        expect(unhandledRejections).toEqual([]);
      } finally {
        process.off("unhandledRejection", onUnhandled);
      }
    } finally {
      vi.useRealTimers();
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

  describe("MK-3: TR-06連続巻遷移・しおりシート・Undo Jump統合 (AC-RD-32, AC-RD-33, AC-RD-34)", () => {
    const activeRoot: DriveSyncRootRecord = {
      folderId: "root-1",
      folderName: "MangaLibrary",
      displayName: "本棚",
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
      ...activeRoot,
      folderId: "root-secret",
      folderName: "SecretArchive",
      displayName: "奥書庫",
      isSecret: 1,
    };

    const makeVolume = (
      id: string,
      volumeNumber: number | null,
      volumeLabel: string,
      overrides: Partial<VolumeRecord> = {},
    ): VolumeRecord => ({
      id,
      seriesId: "series-1",
      volumeNumber,
      volumeLabel,
      rawFileName: `sample-${id}.cbz`,
      driveFileId: `drive-${id}`,
      parentFolderId: "folder-1",
      rootFolderId: "root-1",
      fileSize: 2048,
      md5Checksum: `md5-${id}`,
      driveModifiedTime: 1000,
      coverBlob: null,
      coverStatus: "ready",
      coverCropMode: "auto",
      coverPageIndex: 0,
      coverUpdatedAt: null,
      isTrashed: 0,
      addedAt: 1,
      updatedAt: 1,
      ...overrides,
    });

    const defaultSeries: SeriesRecord = {
      id: "series-1",
      title: "テストシリーズ",
      titleReading: "てすとしりーず",
      authors: ["テスト作者"],
      publisher: "テスト社",
      label: "",
      tags: [],
      synopsis: "",
      publicationStatus: "ongoing",
      knownTotalVolumes: 3,
      externalIds: {},
      metadataStatus: "resolved",
      sourceTitleKeys: ["テストシリーズ"],
      metadataLocked: false,
      representativeVolumeId: "vol-1",
      readerPresetJson: null,
      lastReadAt: null,
      addedAt: 1,
      updatedAt: 1,
      deletedAt: null,
    };

    const authSession: GoogleAuthSession = {
      email: "reader@example.com",
      accessToken: "token-mk3",
      expiresAt: Date.now() + 3_600_000,
      hasAppDataScope: true,
    };

    const mountDriveScene = (options?: {
      readonly volumeId?: string;
      readonly volumes?: readonly VolumeRecord[];
      readonly series?: SeriesRecord | null;
      readonly roots?: readonly DriveSyncRootRecord[];
      readonly bookmarksRepo?: BookmarksRepository;
      readonly listBySeriesId?: ReturnType<typeof vi.fn>;
      readonly readingProgressRepo?: ReadingProgressRepository;
      readonly readerSettingsRepo?: ReaderSettingsRepository;
      readonly session?: ReturnType<typeof createMockCoordinatorSession>;
      readonly strictMode?: boolean;
      readonly onRegisterExit?: ReaderPageProps["onRegisterExit"];
      readonly pageProps?: ReaderPageProps;
    }) => {
      const volumeId = options?.volumeId ?? "vol-2";
      const volumes = options?.volumes ?? [
        makeVolume("vol-1", 1, "第01巻"),
        makeVolume("vol-2", 2, "第02巻"),
        makeVolume("vol-3", 3, "第03巻"),
      ];
      const currentVolume =
        volumes.find((item) => item.id === volumeId) ?? volumes[0];
      const session = options?.session ?? createMockCoordinatorSession();
      const readingProgressRepo =
        options?.readingProgressRepo ?? createMockReadingProgressRepo();
      const bookmarksRepo = options?.bookmarksRepo ?? createMockBookmarksRepo();
      const readerSettingsRepo =
        options?.readerSettingsRepo ?? createMockReaderSettingsRepo();
      const updateLastReadAt = vi
        .fn()
        .mockResolvedValue(options?.series ?? defaultSeries);
      const listBySeriesId =
        options?.listBySeriesId ?? vi.fn().mockResolvedValue([...volumes]);
      const navigate = vi.fn((path: string) => {
        window.history.replaceState(null, "", path);
      });
      const exitReader = vi.fn();
      const setBackBlocked = vi.fn();

      window.history.replaceState(null, "", `/read/volume/${volumeId}`);

      const services = {
        createCoordinatorSession: vi.fn(() => session.handle),
        zipIndexCacheRepo: createMockZipIndexCacheRepo(),
        readingProgressRepo,
        readerSettingsRepo,
        bookmarksRepo,
        volumesRepo: {
          getById: vi.fn().mockResolvedValue(currentVolume),
          listBySeriesId,
        },
        seriesRepo: {
          getById: vi
            .fn()
            .mockResolvedValue(
              options?.series === undefined ? defaultSeries : options.series,
            ),
          updateLastReadAt,
        },
        driveSyncRootsRepo: {
          listActive: vi.fn().mockResolvedValue(options?.roots ?? [activeRoot]),
        },
        googleAuthBridge: {
          getCachedSession: vi.fn().mockReturnValue(authSession),
          getSession: vi.fn().mockResolvedValue(authSession),
        },
        appBridge: new MockAppBridge(),
        volumeKeyBridge: new MockVolumeKeyBridge(),
        cloudBackupScheduler: new NoopCloudBackupScheduler(),
      } as unknown as ServiceContextValue;

      const makeRouter = (targetVolumeId: string): RouterContextValue => ({
        currentPath: `/read/volume/${targetVolumeId}`,
        route: {
          name: "reader-volume",
          path: `/read/volume/${targetVolumeId}`,
          volumeId: targetVolumeId,
        },
        readerOriginState: {
          readerOrigin: "series-detail",
          seriesId: defaultSeries.id,
          canGoBackFrom: `/series/${defaultSeries.id}`,
        },
        navigate,
        replace: vi.fn(),
        back: vi.fn(),
        exitReader,
        isBackBlocked: false,
        setBackBlocked,
      });

      const router = makeRouter(volumeId);
      const tree = (
        <ServiceContext.Provider value={services}>
          <RouterContext.Provider value={router}>
            <ReaderPage
              onRegisterExit={options?.onRegisterExit}
              {...options?.pageProps}
            />
          </RouterContext.Provider>
        </ServiceContext.Provider>
      );

      const rendered = render(
        options?.strictMode ? <StrictMode>{tree}</StrictMode> : tree,
      );

      return {
        ...rendered,
        session,
        services,
        readingProgressRepo,
        bookmarksRepo,
        readerSettingsRepo,
        updateLastReadAt,
        listBySeriesId,
        navigate,
        exitReader,
        setBackBlocked,
        makeRouter,
      };
    };

    it("Storybookの新規3ストーリー（NextVolumeBarVisible, BookmarkSheetOpen, HudWithUndoAndVolumes）を検証する", () => {
      const { unmount: unmountNext } = render(<NextVolumeBarVisible />);
      expect(getLatestNextVolumeBarProps()).toEqual({
        isVisible: true,
        nextVolumeLabel: "第03巻",
        disabled: false,
        onNavigateNextVolume: expect.any(Function),
        onDismiss: expect.any(Function),
      });
      act(() => {
        getLatestNextVolumeBarProps().onDismiss();
      });
      expect(getLatestNextVolumeBarProps().isVisible).toBe(false);
      unmountNext();

      const { unmount: unmountSheet } = render(<BookmarkSheetOpen />);
      expect(getLatestBookmarkSheetProps()).toEqual({
        isOpen: true,
        currentPageIndex: 1,
        bookmarks: expect.arrayContaining([
          expect.objectContaining({ id: "bm-story-1", pageIndex: 1 }),
          expect.objectContaining({ id: "bm-story-2", pageIndex: 11 }),
        ]),
        isSavingBookmark: false,
        deletingBookmarkId: null,
        statusMessage: null,
        errorMessage: null,
        onSaveBookmark: expect.any(Function),
        onDeleteBookmark: expect.any(Function),
        onJumpToBookmark: expect.any(Function),
        onClose: expect.any(Function),
      });
      expect(screen.getByTestId("reader-interaction-surface")).toHaveAttribute(
        "inert",
      );
      act(() => {
        getLatestBookmarkSheetProps().onSaveBookmark("local no-op");
        getLatestBookmarkSheetProps().onDeleteBookmark("bm-story-1");
      });
      expect(getLatestBookmarkSheetProps().isSavingBookmark).toBe(false);
      unmountSheet();

      const { unmount: unmountHud } = render(<HudWithUndoAndVolumes />);
      expect(getLatestHudProps()).toEqual(
        expect.objectContaining({
          isOpen: true,
          showBookmarkButton: true,
          isCurrentPageBookmarked: true,
          undoJumpPageIndex: 11,
          prevVolumeLabel: "第01巻",
          nextVolumeLabel: "第03巻",
        }),
      );
      act(() => {
        getLatestHudProps().onUndoJump?.();
      });
      expect(getLatestHudProps().currentPageIndex).toBe(11);
      expect(getLatestHudProps().undoJumpPageIndex).toBeNull();
      unmountHud();
    });

    it("StrictMode二重評価下でもopenArchive後に安全にインテント消費し、しおり起動・TR-06・DB読込フォールバックとシークレット秘匿を検証する", async () => {
      const savedProgress: ReadingProgressRecord = {
        targetKey: "drive:vol-2",
        volumeId: "vol-2",
        currentPageIndex: 1,
        totalPageCount: 6,
        readStatus: "reading",
        spreadPageOffset: 1,
        lastReadAt: 500,
        updatedAt: 500,
      };
      useReaderNavigationIntentStore
        .getState()
        .setBookmarkJumpIntent("vol-2", 4);

      const strictScene = mountDriveScene({
        strictMode: true,
        volumes: [
          makeVolume("vol-1", 1, "   "),
          makeVolume("vol-2", 2, "第02巻"),
          makeVolume("vol-3", 3, "第03巻"),
        ],
        readingProgressRepo: createMockReadingProgressRepo({
          get: vi.fn(async () => savedProgress),
        }),
        bookmarksRepo: createMockBookmarksRepo({
          listByVolumeId: vi.fn(async () => [
            {
              id: "bm-4",
              volumeId: "vol-2",
              pageIndex: 4,
              note: "しおり位置",
              createdAt: 100,
              updatedAt: 100,
              deletedAt: null,
            },
          ]),
        }),
      });

      await waitFor(() => {
        expect(getLatestCanvasProps().slots.length).toBeGreaterThan(0);
      });
      expect(getLatestHudProps()).toEqual(
        expect.objectContaining({
          currentPageIndex: 4,
          showBookmarkButton: true,
          isCurrentPageBookmarked: true,
          undoJumpPageIndex: 1,
          prevVolumeLabel: "sample-vol-1.cbz",
          nextVolumeLabel: "第03巻",
        }),
      );
      expect(useReaderNavigationIntentStore.getState().intent).toBeNull();

      // Undo Jumpでしおり起動前の保存位置（pageIndex=1, spreadPageOffset=1）へ復元
      act(() => {
        getLatestHudProps().onUndoJump?.();
      });
      expect(getLatestHudProps().currentPageIndex).toBe(1);
      expect(getLatestHudProps().spreadPageOffset).toBe(1);
      expect(getLatestHudProps().undoJumpPageIndex).toBeNull();
      strictScene.unmount();

      // tr06-next は completed の巻なら P.1 (pageIndex 0) から開始
      useReaderNavigationIntentStore.getState().setIntent({
        targetVolumeId: "vol-3",
        kind: "tr06-next",
      });
      const completedNextScene = mountDriveScene({
        volumeId: "vol-3",
        readingProgressRepo: createMockReadingProgressRepo({
          get: vi.fn(async (): Promise<ReadingProgressRecord> => ({
            ...savedProgress,
            targetKey: "drive:vol-3",
            volumeId: "vol-3",
            currentPageIndex: 5,
            readStatus: "completed",
          })),
        }),
      });
      await waitFor(() => {
        expect(getLatestCanvasProps().slots.length).toBeGreaterThan(0);
      });
      expect(getLatestHudProps().currentPageIndex).toBe(0);
      expect(getLatestHudProps().undoJumpPageIndex).toBeNull();
      completedNextScene.unmount();

      // listBySeriesId・listByVolumeId失敗時も安全に起動し、シークレット作品のタイトル・ファイル名を診断ログへ漏らさない
      diagnosticLogger.clear();
      useSecretModeStore.setState({ isSecretVisible: true });
      const secretTitle = "極秘タイトルZ";
      const secretFileName = "secret-raw-file.cbz";
      const secretFallbackScene = mountDriveScene({
        volumes: [
          makeVolume("vol-2", 2, "第02巻", {
            rootFolderId: "root-secret",
            rawFileName: secretFileName,
          }),
        ],
        roots: [secretRoot],
        series: {
          ...defaultSeries,
          title: secretTitle,
        },
        listBySeriesId: vi
          .fn()
          .mockRejectedValue(new Error("adjacent query error")),
        bookmarksRepo: createMockBookmarksRepo({
          listByVolumeId: vi
            .fn()
            .mockRejectedValue(new Error("bookmark query error")),
        }),
      });
      await waitFor(() => {
        expect(getLatestCanvasProps().slots.length).toBeGreaterThan(0);
      });
      expect(getLatestHudProps()).toEqual(
        expect.objectContaining({
          prevVolumeLabel: null,
          nextVolumeLabel: null,
          showBookmarkButton: true,
          isCurrentPageBookmarked: false,
        }),
      );
      const serializedLogs = JSON.stringify(diagnosticLogger.getEntries());
      expect(serializedLogs).toContain("volumeId=vol-2");
      expect(serializedLogs).not.toContain(secretTitle);
      expect(serializedLogs).not.toContain(secretFileName);
      act(() => {
        getLatestHudProps().onNavigateNextVolume?.();
        getLatestHudProps().onNavigatePrevVolume?.();
      });
      expect(secretFallbackScene.navigate).not.toHaveBeenCalled();
      secretFallbackScene.unmount();
    });

    it("ReaderNextVolumeBarの表示条件（見開き最終頁・半裁first/second・HUD/シート/ズーム/閉じる・離脱復帰）を検証する", async () => {
      const splitSession = createMockCoordinatorSession({
        openArchive: vi.fn(async () => ({
          pageCount: 2,
          entries: [],
          fromIndexCache: false,
        })),
        requestVisiblePages: vi.fn(
          async (
            pageIndices: readonly number[],
            _prefetch: readonly number[],
            epoch: number,
          ) =>
            pageIndices.map((idx: number) =>
              createReadyFrame(
                idx,
                epoch,
                createFakeBitmap(idx === 1 ? 1600 : 800, 1200),
              ),
            ),
        ),
      });
      const settingsRepo = createMockReaderSettingsRepo({
        getDefaultSettingsBundle: vi.fn(async () =>
          createSettingsBundle({
            ...DEFAULT_READER_SETTINGS,
            spreadMode: "single",
            splitSpreadPages: true,
          }),
        ),
      });

      const scene = mountDriveScene({
        session: splitSession,
        readerSettingsRepo: settingsRepo,
      });
      await waitFor(() => {
        expect(getLatestCanvasProps().slots.length).toBe(1);
      });
      // P.1 では非表示
      expect(getLatestNextVolumeBarProps().isVisible).toBe(false);

      // P.2（横長・半裁 first step）では未だ最終表示ステップでないため非表示
      enableGestureFakeTimers();
      act(() => {
        getLatestHudProps().onNextPage();
      });
      await advanceSlideAnimation();
      await act(async () => {
        await flushMicrotasks();
      });
      expect(getLatestHudProps().currentPageIndex).toBe(1);
      expect(getLatestCanvasProps().slots[0]?.slot.cropHalf).toBe("right");
      expect(getLatestNextVolumeBarProps().isVisible).toBe(false);

      // 半裁 second step 到達で自動表示
      act(() => {
        getLatestHudProps().onNextPage();
      });
      await advanceSlideAnimation();
      expect(getLatestCanvasProps().slots[0]?.slot.cropHalf).toBe("left");
      expect(getLatestNextVolumeBarProps().isVisible).toBe(true);
      expect(getLatestNextVolumeBarProps().nextVolumeLabel).toBe("第03巻");

      // HUD/シート開放時は非表示、閉鎖で再表示
      const surface = screen.getByTestId("reader-interaction-surface");
      mockSurfaceRect(surface, { left: 0, width: 1024, height: 800 });
      act(() => {
        getLatestHudProps().onOpenBookmarkSheet?.();
      });
      expect(getLatestNextVolumeBarProps().isVisible).toBe(false);
      act(() => {
        getLatestBookmarkSheetProps().onClose();
      });
      expect(getLatestNextVolumeBarProps().isVisible).toBe(true);

      // Ctrl+Wheel ズーム拡大中も非表示、リセットで再表示
      act(() => {
        surface.dispatchEvent(
          new WheelEvent("wheel", {
            bubbles: true,
            cancelable: true,
            ctrlKey: true,
            deltaY: -200,
            clientX: 512,
            clientY: 400,
          }),
        );
      });
      expect(getLatestZoomPillProps().zoom).toBeGreaterThan(1);
      expect(getLatestNextVolumeBarProps().isVisible).toBe(false);

      act(() => {
        getLatestZoomPillProps().onResetZoom();
      });
      await advanceGestureTimers(300);
      expect(getLatestZoomPillProps().zoom).toBe(1);
      expect(getLatestNextVolumeBarProps().isVisible).toBe(true);

      // ×で閉じると非表示、非最終ページへ戻ってから再到達すると再表示
      act(() => {
        getLatestNextVolumeBarProps().onDismiss();
      });
      expect(getLatestNextVolumeBarProps().isVisible).toBe(false);

      act(() => {
        getLatestHudProps().onPrevPage();
      });
      await advanceSlideAnimation();
      expect(getLatestNextVolumeBarProps().isVisible).toBe(false);
      act(() => {
        getLatestHudProps().onNextPage();
      });
      await advanceSlideAnimation();
      expect(getLatestNextVolumeBarProps().isVisible).toBe(true);
      vi.useRealTimers();
      scene.unmount();
    });

    it("TR-06連続巻遷移（次巻バー・HUD・3x3タップ・先行保存・cleanupスキップ・通常終了clearIntent・ガード）を検証する", async () => {
      const putProgress = vi.fn(async () => {});
      const callOrder: string[] = [];
      const putOrdered = vi.fn(async () => {
        callOrder.push("persist");
      });
      const closeArchiveOrdered = vi.fn(async () => {
        callOrder.push("closeArchive");
      });
      const customGrid: TapZoneGrid = [
        "next-volume",
        "toggle-hud",
        "prev-volume",
        "next",
        "toggle-hud",
        "prev",
        "next",
        "toggle-hud",
        "prev",
      ];
      const session = createMockCoordinatorSession({
        openArchive: vi.fn(async () => ({
          pageCount: 2,
          entries: [],
          fromIndexCache: false,
        })),
        closeArchive: closeArchiveOrdered,
      });

      const scene = mountDriveScene({
        session,
        readingProgressRepo: createMockReadingProgressRepo({
          put: vi.fn(async () => {
            await putProgress();
            await putOrdered();
          }),
        }),
        readerSettingsRepo: createMockReaderSettingsRepo({
          getDefaultSettingsBundle: vi.fn(async () =>
            createSettingsBundle(
              { ...DEFAULT_READER_SETTINGS, spreadMode: "single" },
              {
                tapPreset: "custom",
                customTapGrid: customGrid,
                volumeKeyPagingMode: "standard",
              },
            ),
          ),
        }),
      });
      await waitFor(() => {
        expect(getLatestCanvasProps().slots.length).toBe(1);
      });

      // 3x3 タップゾーンはズーム > 1.0 で無効
      const surface = screen.getByTestId("reader-interaction-surface");
      mockSurfaceRect(surface, { left: 0, width: 900, height: 900 });
      act(() => {
        surface.dispatchEvent(
          new WheelEvent("wheel", {
            bubbles: true,
            cancelable: true,
            ctrlKey: true,
            deltaY: -200,
            clientX: 450,
            clientY: 450,
          }),
        );
      });
      expect(getLatestZoomPillProps().zoom).toBeGreaterThan(1);
      enableGestureFakeTimers();
      dispatchPointer(surface, "pointerdown", {
        pointerId: 1,
        clientX: 100,
        clientY: 100,
      });
      dispatchPointer(surface, "pointerup", {
        pointerId: 1,
        clientX: 100,
        clientY: 100,
      });
      await advanceTapDelay();
      expect(scene.navigate).not.toHaveBeenCalled();

      // 等倍へ戻し、HUD 隣接巻行から前の巻 (vol-1) へ遷移
      act(() => {
        getLatestZoomPillProps().onResetZoom();
      });
      await advanceGestureTimers(300);
      vi.useRealTimers();
      expect(getLatestZoomPillProps().zoom).toBe(1);

      act(() => {
        getLatestHudProps().onNavigatePrevVolume?.();
      });

      expect(callOrder.indexOf("persist")).toBeGreaterThanOrEqual(0);
      expect(callOrder.indexOf("closeArchive")).toBeGreaterThan(
        callOrder.indexOf("persist"),
      );
      expect(scene.updateLastReadAt).toHaveBeenCalledWith(
        "series-1",
        expect.any(Number),
      );
      expect(useReaderNavigationIntentStore.getState().intent).toEqual({
        targetVolumeId: "vol-1",
        kind: "tr06-prev",
      });
      expect(scene.navigate).toHaveBeenCalledWith(
        buildReaderVolumePath("vol-1"),
        { replace: true, preserveReaderOrigin: true },
      );
      // 連続巻遷移中重複実行は無視される
      act(() => {
        getLatestHudProps().onNavigateNextVolume?.();
      });
      expect(scene.navigate).toHaveBeenCalledTimes(1);

      // window.location が /read/volume/vol-1 に変わって unmount されても cleanupIfLeftReaderRoute は intent を消さない
      scene.unmount();
      expect(useReaderNavigationIntentStore.getState().intent).toEqual({
        targetVolumeId: "vol-1",
        kind: "tr06-prev",
      });

      // 新規マウントで 3x3 タップ ("next-volume") からの遷移と、ReaderNextVolumeBar からの遷移も確認
      useReaderNavigationIntentStore.getState().clearIntent();
      const scene2 = mountDriveScene({
        volumeId: "vol-2",
        readerSettingsRepo: createMockReaderSettingsRepo({
          getDefaultSettingsBundle: vi.fn(async () =>
            createSettingsBundle(
              { ...DEFAULT_READER_SETTINGS, spreadMode: "single" },
              {
                tapPreset: "custom",
                customTapGrid: customGrid,
                volumeKeyPagingMode: "standard",
              },
            ),
          ),
        }),
      });
      await waitFor(() => {
        expect(getLatestCanvasProps().slots.length).toBe(1);
      });
      const surface2 = screen.getByTestId("reader-interaction-surface");
      mockSurfaceRect(surface2, { left: 0, width: 900, height: 900 });
      enableGestureFakeTimers();
      dispatchPointer(surface2, "pointerdown", {
        pointerId: 1,
        clientX: 100,
        clientY: 100,
      });
      dispatchPointer(surface2, "pointerup", {
        pointerId: 1,
        clientX: 100,
        clientY: 100,
      });
      await advanceTapDelay();
      vi.useRealTimers();
      expect(scene2.navigate).toHaveBeenCalledWith(
        buildReaderVolumePath("vol-3"),
        { replace: true, preserveReaderOrigin: true },
      );
      expect(useReaderNavigationIntentStore.getState().intent).toEqual({
        targetVolumeId: "vol-3",
        kind: "tr06-next",
      });
      scene2.unmount();

      // ReaderNextVolumeBar 経由の遷移、および通常終了時は clearIntent されること
      useReaderNavigationIntentStore.getState().clearIntent();
      const scene3 = mountDriveScene({ volumeId: "vol-2" });
      await waitFor(() => {
        expect(getLatestCanvasProps().slots.length).toBeGreaterThan(0);
      });
      act(() => {
        getLatestHudProps().onCommitSeek?.(5);
      });
      expect(getLatestNextVolumeBarProps().isVisible).toBe(true);
      act(() => {
        getLatestNextVolumeBarProps().onNavigateNextVolume();
      });
      expect(scene3.navigate).toHaveBeenCalledWith(
        buildReaderVolumePath("vol-3"),
        { replace: true, preserveReaderOrigin: true },
      );
      scene3.unmount();

      // 通常終了 (onClose) で tr06-* intent や undoJumpTarget が残らないこと
      const scene4 = mountDriveScene({ volumeId: "vol-2" });
      await waitFor(() => {
        expect(getLatestCanvasProps().slots.length).toBeGreaterThan(0);
      });
      act(() => {
        getLatestHudProps().onClose();
      });
      expect(useReaderNavigationIntentStore.getState().intent).toBeNull();
      scene4.unmount();

      // /read/local では隣接巻バー・HUD巻行を出さないこと
      window.history.replaceState(null, "", "/read/local");
      useLocalReaderSessionStore
        .getState()
        .openLocalFile(new File(["local"], "local.cbz"));
      const localSession = createMockCoordinatorSession();
      const localScene = renderWithSession({}, () => localSession.handle);
      await waitFor(() => {
        expect(getLatestCanvasProps().slots.length).toBeGreaterThan(0);
      });
      expect(getLatestHudProps().showBookmarkButton).toBe(false);
      expect(getLatestHudProps().prevVolumeLabel).toBeNull();
      expect(getLatestHudProps().nextVolumeLabel).toBeNull();
      expect(getLatestNextVolumeBarProps().isVisible).toBe(false);
      localScene.unmount();
    });

    it("ReaderBookmarkSheetの保存・削除・相互排他・戻る優先度1/2・入力抑止・非同期競合・ログ秘匿を検証する", async () => {
      let exitHandler: (() => void) | null = null;
      const saveDeferred = createDeferred<BookmarkRecord>();
      const deleteDeferred = createDeferred<boolean>();
      const upsertBookmark = vi.fn(() => saveDeferred.promise);
      const softDeleteBookmark = vi.fn(() => deleteDeferred.promise);

      const scene = mountDriveScene({
        onRegisterExit: (handler) => {
          exitHandler = handler;
        },
        bookmarksRepo: createMockBookmarksRepo({
          listByVolumeId: vi.fn(async () => [
            {
              id: "bm-old",
              volumeId: "vol-2",
              pageIndex: 3,
              note: "既存しおり",
              createdAt: 100,
              updatedAt: 100,
              deletedAt: null,
            },
          ]),
          upsertBookmark,
          softDeleteBookmark,
        }),
      });
      await waitFor(() => {
        expect(getLatestCanvasProps().slots.length).toBeGreaterThan(0);
      });

      // 相互排他：設定シートを開いている状態からしおりシートを開くと設定シートが閉じる
      act(() => {
        getLatestHudProps().onOpenShaderSheet?.();
      });
      expect(getLatestShaderSheetProps().isOpen).toBe(true);
      act(() => {
        getLatestHudProps().onOpenBookmarkSheet?.();
      });
      expect(getLatestShaderSheetProps().isOpen).toBe(false);
      expect(getLatestBookmarkSheetProps().isOpen).toBe(true);
      expect(screen.getByTestId("reader-interaction-surface")).toHaveAttribute(
        "inert",
      );

      // シート開放中は音量キー抑止・Arrowキーめくり抑止
      const volumeBridge = scene.services
        .volumeKeyBridge as MockVolumeKeyBridge;
      expect(volumeBridge.isCaptureEnabled()).toBe(false);
      const textarea = document.createElement("textarea");
      document.body.appendChild(textarea);
      act(() => {
        fireEvent.keyDown(textarea, { key: "ArrowLeft" });
        fireEvent.keyDown(window, { key: "ArrowLeft" });
      });
      textarea.remove();
      expect(getLatestHudProps().currentPageIndex).toBe(0);

      // 優先度 2：保存中でなければ戻る操作でしおりシートを閉じる
      act(() => {
        exitHandler?.();
      });
      expect(getLatestBookmarkSheetProps().isOpen).toBe(false);
      expect(scene.exitReader).not.toHaveBeenCalled();

      // 保存中は優先度 1 により setBackBlocked(true) & 閉じる要求・戻る・TR-06 が抑止される
      act(() => {
        getLatestHudProps().onOpenBookmarkSheet?.();
      });
      act(() => {
        getLatestBookmarkSheetProps().onSaveBookmark("秘密のメモ文字列");
      });
      expect(getLatestBookmarkSheetProps().isSavingBookmark).toBe(true);
      expect(scene.setBackBlocked).toHaveBeenLastCalledWith(true);
      act(() => {
        exitHandler?.();
        getLatestBookmarkSheetProps().onClose();
        getLatestHudProps().onClose();
        getLatestHudProps().onNavigateNextVolume?.();
        getLatestHudProps().onOpenShaderSheet?.();
        getLatestBookmarkSheetProps().onSaveBookmark("多重保存抑止");
        getLatestBookmarkSheetProps().onDeleteBookmark("bm-old");
        getLatestBookmarkSheetProps().onJumpToBookmark(3);
      });
      expect(getLatestBookmarkSheetProps().isOpen).toBe(true);
      expect(getLatestShaderSheetProps().isOpen).toBe(false);
      expect(getLatestHudProps().currentPageIndex).toBe(0);
      expect(upsertBookmark).toHaveBeenCalledTimes(1);
      expect(softDeleteBookmark).not.toHaveBeenCalled();
      expect(scene.exitReader).not.toHaveBeenCalled();
      expect(scene.navigate).not.toHaveBeenCalled();

      // 保存完了で状態更新・優先度1解除（同一ページ更新も検証）
      await act(async () => {
        saveDeferred.resolve({
          id: "bm-new",
          volumeId: "vol-2",
          pageIndex: 0,
          note: "秘密のメモ文字列",
          createdAt: 200,
          updatedAt: 200,
          deletedAt: null,
        });
        await flushMicrotasks();
      });
      expect(getLatestBookmarkSheetProps().isSavingBookmark).toBe(false);
      expect(getLatestBookmarkSheetProps().statusMessage).toBe(
        "しおりを保存しました",
      );
      expect(getLatestHudProps().isCurrentPageBookmarked).toBe(true);
      expect(scene.setBackBlocked).toHaveBeenLastCalledWith(false);

      await act(async () => {
        upsertBookmark.mockResolvedValueOnce({
          id: "bm-new",
          volumeId: "vol-2",
          pageIndex: 0,
          note: "更新メモ",
          createdAt: 200,
          updatedAt: 300,
          deletedAt: null,
        });
        getLatestBookmarkSheetProps().onSaveBookmark("更新メモ");
        await flushMicrotasks();
      });
      expect(
        getLatestBookmarkSheetProps().bookmarks.filter(
          (item) => item.pageIndex === 0,
        ),
      ).toHaveLength(1);

      // 削除実行（非同期ロック → 削除完了）
      act(() => {
        getLatestBookmarkSheetProps().onDeleteBookmark("bm-new");
      });
      expect(getLatestBookmarkSheetProps().isSavingBookmark).toBe(true);
      expect(getLatestBookmarkSheetProps().deletingBookmarkId).toBe("bm-new");
      await act(async () => {
        deleteDeferred.resolve(true);
        await flushMicrotasks();
      });
      expect(getLatestBookmarkSheetProps().isSavingBookmark).toBe(false);
      expect(getLatestBookmarkSheetProps().deletingBookmarkId).toBeNull();
      expect(getLatestBookmarkSheetProps().statusMessage).toBe(
        "しおりを削除しました",
      );
      expect(getLatestHudProps().isCurrentPageBookmarked).toBe(false);

      // 保存エラー・削除エラー時の診断ログにしおりメモ文字列や秘密タイトルを出さない
      diagnosticLogger.clear();
      useSecretModeStore.setState({ isSecretVisible: true });
      await act(async () => {
        upsertBookmark.mockImplementationOnce(() =>
          Promise.reject(new Error("idb write failed")),
        );
        getLatestBookmarkSheetProps().onSaveBookmark("絶対に漏らさないメモ");
        await flushMicrotasks();
      });
      expect(getLatestBookmarkSheetProps().errorMessage).toBe(
        "しおりの保存に失敗しました",
      );
      const logs = JSON.stringify(diagnosticLogger.getEntries());
      expect(logs).not.toContain("絶対に漏らさないメモ");

      await act(async () => {
        softDeleteBookmark.mockImplementationOnce(() =>
          Promise.reject(new Error("idb delete failed")),
        );
        getLatestBookmarkSheetProps().onDeleteBookmark("bm-old");
        await flushMicrotasks();
      });
      expect(getLatestBookmarkSheetProps().errorMessage).toBe(
        "しおりの削除に失敗しました",
      );

      // しおりシート開から設定シートを開くとしおりシートが閉じる（相互排他逆方向）
      act(() => {
        getLatestHudProps().onOpenShaderSheet?.();
      });
      expect(getLatestBookmarkSheetProps().isOpen).toBe(false);
      expect(getLatestShaderSheetProps().isOpen).toBe(true);

      // アンマウント後の遅延保存/削除 resolve・reject は無視される
      const staleSaveResolve = createDeferred<BookmarkRecord>();
      upsertBookmark.mockImplementationOnce(() => staleSaveResolve.promise);
      act(() => {
        getLatestHudProps().onOpenBookmarkSheet?.();
      });
      act(() => {
        getLatestBookmarkSheetProps().onSaveBookmark("stale");
      });
      scene.unmount();
      await act(async () => {
        staleSaveResolve.resolve({
          id: "bm-stale",
          volumeId: "vol-2",
          pageIndex: 0,
          note: "stale",
          createdAt: 400,
          updatedAt: 400,
          deletedAt: null,
        });
        await flushMicrotasks();
      });

      const staleSaveReject = createDeferred<BookmarkRecord>();
      const staleDeleteResolve = createDeferred<boolean>();
      const staleDeleteReject = createDeferred<boolean>();
      const pendingSaveSettings = createDeferred<ReaderDefaultSettingsBundle>();

      const staleSaveScene = mountDriveScene({
        bookmarksRepo: createMockBookmarksRepo({
          upsertBookmark: vi.fn(() => staleSaveReject.promise),
          softDeleteBookmark: vi
            .fn()
            .mockImplementationOnce(() => staleDeleteResolve.promise)
            .mockImplementationOnce(() => staleDeleteReject.promise),
        }),
        readerSettingsRepo: createMockReaderSettingsRepo({
          saveDefaultSettingsBundle: vi.fn(() => pendingSaveSettings.promise),
        }),
      });
      await waitFor(() => {
        expect(getLatestCanvasProps().slots.length).toBeGreaterThan(0);
      });
      // isSavingSettings 中はしおりシート開放を抑止する
      act(() => {
        getLatestHudProps().onOpenShaderSheet?.();
      });
      act(() => {
        getLatestShaderSheetProps().onSaveDefault?.();
      });
      act(() => {
        getLatestHudProps().onOpenBookmarkSheet?.();
      });
      expect(getLatestBookmarkSheetProps().isOpen).toBe(false);
      await act(async () => {
        pendingSaveSettings.resolve(createSettingsBundle());
        await flushMicrotasks();
      });
      act(() => {
        getLatestShaderSheetProps().onClose();
        getLatestHudProps().onOpenBookmarkSheet?.();
      });
      act(() => {
        getLatestBookmarkSheetProps().onSaveBookmark("stale-rej");
      });
      staleSaveScene.unmount();
      await act(async () => {
        staleSaveReject.reject(new Error("late save error"));
        await flushMicrotasks();
      });

      const staleDelScene1 = mountDriveScene({
        bookmarksRepo: createMockBookmarksRepo({
          softDeleteBookmark: vi.fn(() => staleDeleteResolve.promise),
        }),
      });
      await waitFor(() => {
        expect(getLatestCanvasProps().slots.length).toBeGreaterThan(0);
      });
      act(() => {
        getLatestBookmarkSheetProps().onDeleteBookmark("bm-del-1");
      });
      staleDelScene1.unmount();
      await act(async () => {
        staleDeleteResolve.resolve(true);
        await flushMicrotasks();
      });

      const staleDelScene2 = mountDriveScene({
        bookmarksRepo: createMockBookmarksRepo({
          softDeleteBookmark: vi.fn(() => staleDeleteReject.promise),
        }),
      });
      await waitFor(() => {
        expect(getLatestCanvasProps().slots.length).toBeGreaterThan(0);
      });
      act(() => {
        getLatestBookmarkSheetProps().onDeleteBookmark("bm-del-2");
      });
      staleDelScene2.unmount();
      await act(async () => {
        staleDeleteReject.reject(new Error("late delete error"));
        await flushMicrotasks();
      });
    });

    it("Undo Jumpの3経路記録・維持・上書き・同ページ異ずらし/半裁0ms復元・致命エラー/キャッシュ修復クリアを検証する", async () => {
      const putProgress = vi.fn(async () => {});
      const session = createMockCoordinatorSession({
        openArchive: vi.fn(async () => ({
          pageCount: 6,
          entries: [],
          fromIndexCache: false,
        })),
        requestVisiblePages: vi.fn(
          async (
            pageIndices: readonly number[],
            _prefetch: readonly number[],
            epoch: number,
          ) =>
            pageIndices.map((idx: number) =>
              createReadyFrame(
                idx,
                epoch,
                createFakeBitmap(idx === 1 ? 1600 : 800, 1200),
              ),
            ),
        ),
      });
      const scene = mountDriveScene({
        session,
        readingProgressRepo: createMockReadingProgressRepo({
          put: putProgress,
        }),
        readerSettingsRepo: createMockReaderSettingsRepo({
          getDefaultSettingsBundle: vi.fn(async () =>
            createSettingsBundle({
              ...DEFAULT_READER_SETTINGS,
              spreadMode: "single",
              splitSpreadPages: true,
            }),
          ),
        }),
        bookmarksRepo: createMockBookmarksRepo({
          listByVolumeId: vi.fn(async () => [
            {
              id: "bm-5",
              volumeId: "vol-2",
              pageIndex: 4,
              note: "P.5へ",
              createdAt: 100,
              updatedAt: 100,
              deletedAt: null,
            },
          ]),
        }),
      });
      await waitFor(() => {
        expect(getLatestCanvasProps().slots.length).toBeGreaterThan(0);
      });

      // P.2（横長見開きページ）の half=second 状態まで進める
      enableGestureFakeTimers();
      act(() => {
        getLatestHudProps().onNextPage();
      });
      await advanceSlideAnimation();
      await act(async () => {
        await flushMicrotasks();
      });
      expect(getLatestHudProps().currentPageIndex).toBe(1);
      expect(getLatestCanvasProps().slots[0]?.slot.cropHalf).toBe("right");

      act(() => {
        getLatestHudProps().onNextPage();
      });
      await advanceSlideAnimation();
      expect(getLatestCanvasProps().slots[0]?.slot.cropHalf).toBe("left");

      // シークバー移動 -> undoJumpTarget 記録（pageIndex=1, splitHalfStep="second"）
      act(() => {
        getLatestHudProps().onCommitSeek?.(5);
      });
      expect(getLatestHudProps().currentPageIndex).toBe(5);
      expect(getLatestHudProps().undoJumpPageIndex).toBe(1);

      // 通常めくり・HUD切替では維持される
      act(() => {
        getLatestHudProps().onPrevPage();
      });
      await advanceSlideAnimation();
      expect(getLatestHudProps().undoJumpPageIndex).toBe(1);

      // Ctrl+Wheel 拡大中に Undo Jump 実行 -> 0ms で半裁位置 P.2 (2/2) と等倍 1.0x を復元・進捗保存
      const surface = screen.getByTestId("reader-interaction-surface");
      mockSurfaceRect(surface, { left: 0, width: 1024, height: 800 });
      act(() => {
        surface.dispatchEvent(
          new WheelEvent("wheel", {
            bubbles: true,
            cancelable: true,
            ctrlKey: true,
            deltaY: -200,
            clientX: 400,
            clientY: 300,
          }),
        );
      });
      expect(getLatestZoomPillProps().zoom).toBeGreaterThan(1);

      putProgress.mockClear();
      act(() => {
        getLatestHudProps().onUndoJump?.();
      });
      expect(getLatestHudProps().currentPageIndex).toBe(1);
      expect(getLatestCanvasProps().slots[0]?.slot.cropHalf).toBe("left");
      expect(getLatestHudProps().undoJumpPageIndex).toBeNull();
      expect(getLatestZoomPillProps().zoom).toBe(1);
      expect(getLatestCanvasProps().cameraTransform).toEqual(
        DEFAULT_CAMERA_TRANSFORM,
      );
      expect(putProgress).toHaveBeenCalled();

      // しおり一覧ジャンプでの記録・上書き、および WebGL 致命エラー時のリセット
      act(() => {
        getLatestHudProps().onOpenBookmarkSheet?.();
      });
      act(() => {
        getLatestBookmarkSheetProps().onJumpToBookmark(0);
      });
      expect(getLatestBookmarkSheetProps().isOpen).toBe(false);
      expect(getLatestHudProps().currentPageIndex).toBe(0);
      expect(getLatestHudProps().undoJumpPageIndex).toBe(1);

      act(() => {
        getLatestHudProps().onCommitSeek?.(4);
        getLatestHudProps().onOpenBookmarkSheet?.();
      });
      expect(getLatestHudProps().undoJumpPageIndex).toBe(0);
      expect(getLatestBookmarkSheetProps().isOpen).toBe(true);
      act(() => {
        getLatestCanvasProps().onFatalError?.(
          "WEBGL_INIT_FAILED",
          "webgl init failed",
        );
      });
      expect(getLatestBookmarkSheetProps().isOpen).toBe(false);
      expect(getLatestHudProps().undoJumpPageIndex).toBeNull();
      vi.useRealTimers();
      scene.unmount();

      // 見開きモードで pageIndex が同一かつ spreadPageOffset のみ異なる状態からの 0ms Undo 復元を検証
      const spreadScene = mountDriveScene({
        readerSettingsRepo: createMockReaderSettingsRepo({
          getDefaultSettingsBundle: vi.fn(async () =>
            createSettingsBundle({
              ...DEFAULT_READER_SETTINGS,
              spreadMode: "auto",
            }),
          ),
        }),
      });
      await waitFor(() => {
        expect(getLatestCanvasProps().slots.length).toBeGreaterThan(0);
      });
      enableGestureFakeTimers();
      act(() => {
        getLatestHudProps().onCommitSeek?.(2);
      });
      expect(getLatestHudProps().currentPageIndex).toBe(2);
      expect(getLatestHudProps().spreadPageOffset).toBe(0);

      // P.3 (page=2, offset=0) から P.6 へシーク (undo target = { pageIndex: 2, spreadPageOffset: 0 })
      act(() => {
        getLatestHudProps().onCommitSeek?.(5);
      });
      expect(getLatestHudProps().undoJumpPageIndex).toBe(2);

      // P.6 で offset=1 へ切り替えたあと前へ戻し、pageIndex=2 同一のまま offset のみ異なる状態で Undo 実行
      act(() => {
        getLatestHudProps().onToggleSpreadPageOffset?.();
      });
      expect(getLatestHudProps().spreadPageOffset).toBe(1);
      act(() => {
        getLatestHudProps().onPrevPage();
      });
      await advanceSlideAnimation();
      expect(getLatestHudProps().currentPageIndex).toBe(2);
      expect(getLatestHudProps().spreadPageOffset).toBe(1);

      act(() => {
        getLatestHudProps().onUndoJump?.();
      });
      expect(getLatestHudProps().currentPageIndex).toBe(2);
      expect(getLatestHudProps().spreadPageOffset).toBe(0);
      expect(getLatestHudProps().undoJumpPageIndex).toBeNull();

      // undoJumpTarget が null のときの呼び出しは無操作
      act(() => {
        getLatestHudProps().onUndoJump?.();
      });
      expect(getLatestHudProps().currentPageIndex).toBe(2);
      vi.useRealTimers();
      spreadScene.unmount();

      // 1ページ本での Undo Jump は spreadPageOffset=0 へ正規化され、一時見開き中の同頁 Undo は一時見開きを解除する
      const { unmount: unmountSinglePage } = render(
        <HudWithUndoAndVolumes
          initialSnapshot={{
            totalPages: 1,
            currentPageIndex: 0,
            undoJumpTarget: {
              pageIndex: 0,
              spreadPageOffset: 1,
              splitHalfStep: 0,
            },
            framesByPage: { 0: createReadyFrame(0, 1) },
          }}
        />,
      );
      act(() => {
        getLatestHudProps().onUndoJump?.();
      });
      expect(getLatestHudProps().spreadPageOffset).toBe(0);
      expect(getLatestHudProps().undoJumpPageIndex).toBeNull();
      unmountSinglePage();

      const { unmount: unmountTempSpread } = render(
        <HudWithUndoAndVolumes
          initialSnapshot={{
            totalPages: 6,
            currentPageIndex: 1,
            spreadMode: "single",
            isTempSpreadActive: true,
            undoJumpTarget: {
              pageIndex: 1,
              spreadPageOffset: 0,
              splitHalfStep: 0,
            },
            framesByPage: {
              1: createReadyFrame(1, 1),
              2: createReadyFrame(2, 1),
            },
          }}
        />,
      );
      act(() => {
        getLatestHudProps().onUndoJump?.();
      });
      expect(getLatestHudProps().isTempSpreadActive).toBe(false);
      expect(getLatestHudProps().undoJumpPageIndex).toBeNull();
      unmountTempSpread();
    });

    it("優先度 1 保存中（isSavingBookmark / isSavingSettings）に親 RouterProvider より先に子 ReaderPage の popstate が発火してもクリーンアップが暴発しないこと (PR #296 P1)", async () => {
      const saveBookmarkDeferred = createDeferred<BookmarkRecord>();
      const saveDefaultSettingsDeferred = createDeferred<ReaderSettings>();
      const session = createMockCoordinatorSession();
      const putProgress = vi.fn(async () => {});
      const readingProgressRepo = createMockReadingProgressRepo({
        put: putProgress,
      });
      const bookmarksRepo = createMockBookmarksRepo({
        upsertBookmark: vi.fn().mockReturnValue(saveBookmarkDeferred.promise),
      });
      const readerSettingsRepo = createMockReaderSettingsRepo({
        saveDefaultSettings: vi
          .fn()
          .mockReturnValue(saveDefaultSettingsDeferred.promise),
      });
      const services = {
        createCoordinatorSession: vi.fn(() => session.handle),
        zipIndexCacheRepo: createMockZipIndexCacheRepo(),
        readingProgressRepo,
        readerSettingsRepo,
        bookmarksRepo,
        volumesRepo: {
          getById: vi.fn().mockResolvedValue(makeVolume("vol-2", 2, "第02巻")),
          listBySeriesId: vi
            .fn()
            .mockResolvedValue([makeVolume("vol-2", 2, "第02巻")]),
        },
        seriesRepo: {
          getById: vi.fn().mockResolvedValue(defaultSeries),
          updateLastReadAt: vi.fn().mockResolvedValue(defaultSeries),
        },
        driveSyncRootsRepo: {
          listActive: vi.fn().mockResolvedValue([activeRoot]),
        },
        googleAuthBridge: {
          getCachedSession: vi.fn().mockReturnValue(authSession),
          getSession: vi.fn().mockResolvedValue(authSession),
        },
        appBridge: new MockAppBridge(),
        volumeKeyBridge: new MockVolumeKeyBridge(),
        cloudBackupScheduler: new NoopCloudBackupScheduler(),
      } as unknown as ServiceContextValue;

      function RealRouterHost() {
        const { route } = useRouter();
        return route.name === "reader-volume" ? (
          <ReaderPage />
        ) : (
          <div data-testid="left-reader-route">{route.path}</div>
        );
      }

      window.history.replaceState(null, "", "/");
      window.history.pushState(
        { exLibrisCanGoBackFrom: "/" },
        "",
        "/read/volume/vol-2",
      );

      const { unmount } = render(
        <ServiceContext.Provider value={services}>
          <RouterProvider>
            <RealRouterHost />
          </RouterProvider>
        </ServiceContext.Provider>,
      );

      await waitFor(() => {
        expect(getLatestCanvasProps().slots.length).toBeGreaterThan(0);
      });
      putProgress.mockClear();

      // 1. isSavingBookmark === true 中は親より先に popstate を受けても解放・シート閉鎖しない
      act(() => {
        getLatestHudProps().onOpenBookmarkSheet?.();
      });
      expect(getLatestBookmarkSheetProps().isOpen).toBe(true);
      act(() => {
        getLatestBookmarkSheetProps().onSaveBookmark("保存中popstate検証");
      });
      expect(getLatestBookmarkSheetProps().isSavingBookmark).toBe(true);

      const blockedBookmarkPopstate = new Promise<void>((resolve) => {
        window.addEventListener("popstate", () => resolve(), { once: true });
      });
      await act(async () => {
        window.history.back();
        await blockedBookmarkPopstate;
        await flushMicrotasks();
      });
      expect(window.location.pathname).toBe("/read/volume/vol-2");
      expect(getLatestBookmarkSheetProps().isOpen).toBe(true);
      expect(getLatestBookmarkSheetProps().isSavingBookmark).toBe(true);
      expect(session.api.closeArchive).not.toHaveBeenCalled();
      expect(session.handle.dispose).not.toHaveBeenCalled();
      expect(putProgress).not.toHaveBeenCalled();

      await act(async () => {
        saveBookmarkDeferred.resolve({
          id: "bm-popstate",
          volumeId: "vol-2",
          pageIndex: 0,
          note: "保存中popstate検証",
          createdAt: 100,
          updatedAt: 100,
          deletedAt: null,
        });
        await flushMicrotasks();
      });
      expect(getLatestBookmarkSheetProps().isSavingBookmark).toBe(false);

      // 2. isSavingSettings === true 中も同様に popstate で解放・シート閉鎖せず、保存完了後は正常退場する
      act(() => {
        getLatestHudProps().onOpenShaderSheet?.();
      });
      expect(getLatestBookmarkSheetProps().isOpen).toBe(false);
      expect(getLatestShaderSheetProps().isOpen).toBe(true);
      act(() => {
        void getLatestShaderSheetProps().onSaveDefault();
      });
      expect(getLatestShaderSheetProps().isSavingSettings).toBe(true);

      const blockedSettingsPopstate = new Promise<void>((resolve) => {
        window.addEventListener("popstate", () => resolve(), { once: true });
      });
      await act(async () => {
        window.history.back();
        await blockedSettingsPopstate;
        await flushMicrotasks();
      });
      expect(window.location.pathname).toBe("/read/volume/vol-2");
      expect(getLatestShaderSheetProps().isOpen).toBe(true);
      expect(getLatestShaderSheetProps().isSavingSettings).toBe(true);
      expect(session.api.closeArchive).not.toHaveBeenCalled();
      expect(session.handle.dispose).not.toHaveBeenCalled();
      expect(putProgress).not.toHaveBeenCalled();

      await act(async () => {
        saveDefaultSettingsDeferred.resolve(DEFAULT_READER_SETTINGS);
        await flushMicrotasks();
      });
      expect(getLatestShaderSheetProps().isSavingSettings).toBe(false);

      // 保存完了後は通常の popstate で "/" へ退場しリソースを解放する
      const exitPopstate = new Promise<void>((resolve) => {
        window.addEventListener("popstate", () => resolve(), { once: true });
      });
      await act(async () => {
        window.history.back();
        await exitPopstate;
        await flushMicrotasks();
      });
      expect(window.location.pathname).toBe("/");
      expect(screen.getByTestId("left-reader-route")).toHaveTextContent("/");
      expect(putProgress).toHaveBeenCalledTimes(1);
      expect(session.api.closeArchive).toHaveBeenCalledTimes(1);
      expect(session.handle.dispose).toHaveBeenCalledTimes(1);
      unmount();
    });
  });

  it("しおり作成/更新/削除・操作設定保存・既定設定保存・作品別プリセット保存/解除の成功時にcloudBackupScheduler.notifyDataChanged()を通知すること (AC-BK-08)", async () => {
    const notifyDataChanged = vi.fn();
    const savedBookmark = {
      id: "bm-notify-1",
      volumeId: "vol-2",
      pageIndex: 0,
      note: "通知テスト",
      createdAt: 100,
      updatedAt: 100,
      deletedAt: null,
    };
    const authSession: GoogleAuthSession = {
      email: "reader@example.com",
      accessToken: "ya29.token",
      expiresAt: Date.now() + 3_600_000,
      hasAppDataScope: true,
    };
    const activeRoot = {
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
    };
    const defaultSeries = {
      id: "series-1",
      title: "テスト作品",
      titleReading: "てすとさくひん",
      authors: [],
      publisher: "",
      label: "",
      tags: [],
      synopsis: "",
      publicationStatus: "unknown" as const,
      knownTotalVolumes: null,
      externalIds: {},
      metadataStatus: "resolved" as const,
      sourceTitleKeys: ["てすとさくひん"],
      metadataLocked: false,
      representativeVolumeId: null,
      readerPresetJson: null,
      lastReadAt: null,
      addedAt: 1,
      updatedAt: 1,
      deletedAt: null,
    };
    const vol = {
      id: "vol-2",
      seriesId: "series-1",
      volumeNumber: 2,
      volumeLabel: "第02巻",
      rawFileName: "test_02.zip",
      driveFileId: "drive-vol-2",
      parentFolderId: "root-1",
      rootFolderId: "root-1",
      fileSize: 100,
      md5Checksum: null,
      driveModifiedTime: 1,
      coverBlob: null,
      coverStatus: "pending" as const,
      coverCropMode: "auto" as const,
      coverPageIndex: 0,
      coverUpdatedAt: null,
      isTrashed: 0 as const,
      addedAt: 1,
      updatedAt: 1,
    };
    const session = createMockCoordinatorSession();
    const services = {
      createCoordinatorSession: vi.fn(() => session.handle),
      zipIndexCacheRepo: createMockZipIndexCacheRepo(),
      readingProgressRepo: createMockReadingProgressRepo(),
      readerSettingsRepo: createMockReaderSettingsRepo(),
      bookmarksRepo: createMockBookmarksRepo({
        upsertBookmark: vi.fn(async () => savedBookmark),
        softDeleteBookmark: vi.fn(async () => true),
      }),
      volumesRepo: {
        getById: vi.fn().mockResolvedValue(vol),
        listBySeriesId: vi.fn().mockResolvedValue([vol]),
      },
      seriesRepo: {
        getById: vi.fn().mockResolvedValue(defaultSeries),
        updateLastReadAt: vi.fn().mockResolvedValue(defaultSeries),
        setReaderPreset: vi.fn().mockResolvedValue(defaultSeries),
      },
      driveSyncRootsRepo: {
        listActive: vi.fn().mockResolvedValue([activeRoot]),
      },
      googleAuthBridge: {
        getCachedSession: vi.fn().mockReturnValue(authSession),
        getSession: vi.fn().mockResolvedValue(authSession),
      },
      appBridge: new MockAppBridge(),
      volumeKeyBridge: new MockVolumeKeyBridge(),
      cloudBackupScheduler: {
        ...new NoopCloudBackupScheduler(),
        notifyDataChanged,
      },
    } as unknown as ServiceContextValue;

    const router: RouterContextValue = {
      currentPath: "/read/volume/vol-2",
      route: {
        name: "reader-volume",
        path: "/read/volume/vol-2",
        volumeId: "vol-2",
      },
      readerOriginState: {
        readerOrigin: "bookshelf",
        seriesId: "series-1",
        canGoBackFrom: "/",
      },
      navigate: vi.fn(),
      replace: vi.fn(),
      back: vi.fn(),
      exitReader: vi.fn(),
      isBackBlocked: false,
      setBackBlocked: vi.fn(),
    };

    const { unmount } = render(
      <ServiceContext.Provider value={services}>
        <RouterContext.Provider value={router}>
          <ReaderPage />
        </RouterContext.Provider>
      </ServiceContext.Provider>,
    );

    await waitFor(() => {
      expect(getLatestCanvasProps().slots.length).toBeGreaterThan(0);
    });

    // 1. しおり保存・削除
    act(() => {
      getLatestHudProps().onOpenBookmarkSheet?.();
    });
    await act(async () => {
      getLatestBookmarkSheetProps().onSaveBookmark("通知テスト");
      await flushMicrotasks();
    });
    expect(notifyDataChanged).toHaveBeenCalledTimes(1);

    await act(async () => {
      getLatestBookmarkSheetProps().onDeleteBookmark("bm-notify-1");
      await flushMicrotasks();
    });
    expect(notifyDataChanged).toHaveBeenCalledTimes(2);

    // 2. 操作設定・既定設定・作品別プリセット保存/解除
    act(() => {
      getLatestHudProps().onOpenShaderSheet?.();
    });
    await act(async () => {
      getLatestShaderSheetProps().onSelectTapPreset?.("right-handed");
      await flushMicrotasks();
    });
    expect(notifyDataChanged).toHaveBeenCalledTimes(3);

    await act(async () => {
      await getLatestShaderSheetProps().onSaveDefault();
    });
    expect(notifyDataChanged).toHaveBeenCalledTimes(4);

    await act(async () => {
      await getLatestShaderSheetProps().onSaveSeriesPreset?.();
    });
    expect(notifyDataChanged).toHaveBeenCalledTimes(5);

    await act(async () => {
      await getLatestShaderSheetProps().onClearSeriesPreset?.();
    });
    expect(notifyDataChanged).toHaveBeenCalledTimes(6);

    unmount();
  });
});
