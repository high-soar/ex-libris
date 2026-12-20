import {
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { CoordinatorSessionHandle } from "../../app/coordinatorClient";
import { useServices } from "../../app/serviceContext";
import { diagnosticLogger } from "../../diagnostics/diagnosticLogger";
import type {
  ArchiveSourceDescriptor,
  DecodedPageFrame,
  ZipErrorCode,
  ZipPageEntry,
} from "../../engine/types";
import { ZipArchiveError, isAbortError } from "../../engine/zip/errors";
import { resolveVisibleRootIds } from "../../shared/bookshelf/secretIsolation";
import { useSecretModeStore } from "../../shared/bookshelf/secretModeStore";
import {
  buildReaderVolumePath,
  matchRoute,
} from "../../shared/router/routeMatcher";
import {
  type ReaderOriginState,
  useRouter,
} from "../../shared/router/routerContext";
import { useBookshelfUiStateStore } from "../bookshelf/bookshelfUiStateStore";
import type { BookmarksRepository } from "../../storage/repositories/bookmarksRepository";
import type { ReaderSettingsRepository } from "../../storage/repositories/readerSettingsRepository";
import type { ReadingProgressRepository } from "../../storage/repositories/readingProgressRepository";
import type { SeriesRepository } from "../../storage/repositories/seriesRepository";
import type { VolumesRepository } from "../../storage/repositories/volumesRepository";
import type { ZipIndexCacheRepository } from "../../storage/repositories/zipIndexCacheRepository";
import type {
  BookmarkRecord,
  ReadStatus,
  ReadingProgressRecord,
  SeriesRecord,
  VolumeRecord,
} from "../../storage/types";
import {
  ReaderCanvas,
  type ReaderCanvasHandle,
  type WebGLFatalErrorCode,
} from "../../webgl/ReaderCanvas";
import { computeSlotsContentBounds } from "../../webgl/WebGLRendererCore";
import {
  DEFAULT_CAMERA_TRANSFORM,
  DOUBLE_TAP_ZOOM,
  MIN_ZOOM,
  clampPanToContentBounds,
  computeFilmstripStridePx,
  computeZoomAroundFocalPoint,
  formatZoomLabel,
  normalizeCameraTransform,
} from "../../webgl/cameraTransform";
import { L1PageCache } from "../../webgl/l1PageCache";
import {
  DEFAULT_SHADER_CORRECTION_PARAMS,
  normalizeShaderCorrectionParams,
} from "../../webgl/shaderParams";
import type {
  EffectiveSpreadMode,
  PageDimensions,
  ReaderCameraTransform,
  ReaderRenderScene,
  ReaderSettings,
  ReadingDirection,
  RenderSlotFrame,
  ShaderCorrectionParams,
  SlotPosition,
  SpreadMode,
  SpreadPageOffset,
  ViewportSlot,
} from "../../webgl/types";
import { ReaderBookmarkSheet } from "./ReaderBookmarkSheet";
import { ReaderErrorView } from "./ReaderErrorView";
import { ReaderHudOverlay } from "./ReaderHudOverlay";
import { ReaderNextVolumeBar } from "./ReaderNextVolumeBar";
import { ReaderShaderSheet, type ShaderSaveStatus } from "./ReaderShaderSheet";
import { ReaderZoomResetPill } from "./ReaderZoomResetPill";
import {
  type LocalReaderSession,
  useLocalReaderSessionStore,
} from "./localReaderSessionStore";
import {
  type ExtractedReaderError,
  type ReaderFatalErrorCode,
  extractReaderError,
  getReaderErrorMessage,
} from "./readerErrors";
import {
  DOUBLE_TAP_DELAY_MS,
  PAN_DRAG_START_SLOP_PX,
  SLIDE_DRAG_START_SLOP_PX,
  SLIDE_FLICK_MIN_DISTANCE_PX,
  ZOOM_ANIMATION_DURATION_MS,
  computeDragSlideOffsetPx,
  computeRemainingSlideDurationMs,
  computeWheelNextZoom,
  easeOutCubic,
  evaluateSlideRelease,
  getSlideSignForNavigation,
  interpolateCameraTransform,
  isWithinDoubleTapThreshold,
  resolveNavigationDirectionForDragX,
  shouldSnapPinchZoomToOne,
} from "./readerGesture";
import {
  DEFAULT_READER_INPUT_SETTINGS,
  normalizeReaderInputSettings,
  resolveTapZoneActionFromNormalizedPoint,
} from "../../shared/reader/tapZone";
import type {
  ReaderDefaultSettingsBundle,
  ReaderInputSettings,
  TapZonePreset,
  VolumeKeyPagingMode,
} from "../../shared/reader/types";
import {
  DEFAULT_READER_SETTINGS,
  type ReaderSettingsSource,
  type ResolvedReaderSettings,
  isDefaultReaderSettings,
  normalizeReaderSettings,
  resolveEffectiveReaderSettings,
} from "../../shared/reader/readerSettings";
import {
  type ReaderNavigationTransition,
  type SplitHalfPendingLanding,
  type SplitHalfStep,
  buildSpreadNeighborTargets,
  buildSpreadPrefetchTargets,
  buildSpreadProtectedWindow,
  canNavigateNextPage,
  canNavigatePrevPage,
  computeAdjacentViewportSlots,
  computeNextReaderNavigation,
  computePrevReaderNavigation,
  computeShiftedAnchorOnOffsetToggle,
  computeViewportSlotLayout,
  formatPageIndicator,
  getCandidateFetchPages,
  isSplitActiveForPage,
  resolveDirectionActionForKey,
  resolveEffectiveSpreadMode,
  resolvePendingSplitHalfLanding,
  resolveReadingProgressStatus,
  resolveVolumeKeyNavigationAction,
} from "./spreadLayout";
import {
  type UndoJumpTarget,
  resolveInitialReaderAnchor,
  useReaderNavigationIntentStore,
} from "./readerNavigationIntentStore";
import {
  type AdjacentVolumesResult,
  clampReaderPageIndex,
  resolveAdjacentVolumes,
} from "./readerVolumeNavigation";

export interface ReaderPageInitialSnapshot {
  readonly totalPages: number;
  readonly currentPageIndex?: number;
  readonly framesByPage?: Readonly<Record<number, DecodedPageFrame>>;
  readonly archiveError?: ExtractedReaderError | null;
  readonly isOpening?: boolean;
  readonly isHudOpen?: boolean;
  readonly readingDirection?: ReadingDirection;
  readonly spreadMode?: SpreadMode;
  readonly spreadPageOffset?: SpreadPageOffset;
  readonly splitSpreadPages?: boolean;
  readonly autoCrop?: boolean;
  readonly splitHalfStep?: SplitHalfStep;
  readonly isTempSpreadActive?: boolean;
  readonly settingsSource?: ReaderSettingsSource;
  readonly hasSeriesPreset?: boolean;
  readonly canSaveSeriesPreset?: boolean;
  readonly isSavingSettings?: boolean;
  readonly saveStatusMessage?: string | null;
  readonly viewportSize?: { readonly width: number; readonly height: number };
  readonly shaderParams?: ShaderCorrectionParams;
  readonly isShaderSheetOpen?: boolean;
  readonly shaderSaveStatus?: ShaderSaveStatus;
  readonly inputSettings?: ReaderInputSettings;
  readonly inputSaveStatus?: ShaderSaveStatus;
  readonly inputSaveStatusMessage?: string | null;
  readonly displayTitle?: string;
  readonly errorBackLabel?: string;
  readonly cameraTransform?: ReaderCameraTransform;
  readonly prevVolumeLabel?: string | null;
  readonly nextVolumeLabel?: string | null;
  readonly bookmarks?: readonly BookmarkRecord[];
  readonly isBookmarkSheetOpen?: boolean;
  readonly undoJumpTarget?: UndoJumpTarget | null;
  readonly isNextVolumeBarDismissed?: boolean;
}

export interface ReaderPageProps {
  readonly onRegisterExit?: (exitFn: (() => void) | null) => void;
  readonly initialSnapshot?: ReaderPageInitialSnapshot;
}

type LocalArchiveSource = Extract<
  ArchiveSourceDescriptor,
  { kind: "local-session" }
>;

type DriveArchiveSource = Extract<ArchiveSourceDescriptor, { kind: "gdrive" }>;

type ActiveReaderSource =
  | {
      readonly kind: "local-session";
      readonly descriptor: LocalArchiveSource;
      readonly displayLabel: string;
      readonly logLabel: string;
    }
  | {
      readonly kind: "gdrive";
      readonly descriptor: DriveArchiveSource;
      readonly seriesId: string;
      readonly seriesPresetJson: string | null;
      readonly defaultBundlePromise: Promise<ReaderDefaultSettingsBundle | null>;
      readonly displayLabel: string;
      readonly logLabel: string;
    };

interface ReaderRuntime {
  readonly coordinator: CoordinatorSessionHandle;
  readonly l1Cache: L1PageCache;
  readonly activeSource: ActiveReaderSource;
}

interface PageErrorDescriptor {
  readonly key: string;
  readonly slotPosition: SlotPosition;
  readonly pageNumber?: number;
  readonly message: string;
  readonly errorCode: ZipErrorCode;
}

const NEXT_SPREAD_MODE: Record<SpreadMode, SpreadMode> = {
  auto: "spread",
  spread: "single",
  single: "auto",
};

const PAGE_ERROR_CODE_MAP: Record<ReaderFatalErrorCode, ZipErrorCode> = {
  VOLUME_NOT_FOUND: "READ_ERROR",
  VOLUME_UNAVAILABLE: "READ_ERROR",
  AUTH_REQUIRED: "READ_ERROR",
  CORRUPT_ZIP: "CORRUPT_ZIP",
  EMPTY_ARCHIVE: "EMPTY_ARCHIVE",
  ENCRYPTED_ZIP: "ENCRYPTED_ZIP",
  UNSUPPORTED_COMPRESSION: "UNSUPPORTED_COMPRESSION",
  DECODE_FAILED: "DECODE_FAILED",
  READ_ERROR: "READ_ERROR",
  WEBGL_UNSUPPORTED: "READ_ERROR",
  WEBGL_INIT_FAILED: "READ_ERROR",
};

function buildLocalArchiveSource(
  session: LocalReaderSession,
): LocalArchiveSource {
  const sessionKey = `local:${session.fileName}:${session.fileSize}`;
  return {
    kind: "local-session",
    file: session.file,
    rawFileName: session.fileName,
    fileSize: session.fileSize,
    indexCacheKey: sessionKey,
    progressTargetKey: sessionKey,
  };
}

function buildDriveArchiveSource(volume: VolumeRecord): DriveArchiveSource {
  return {
    kind: "gdrive",
    volumeId: volume.id,
    driveFileId: volume.driveFileId,
    fileSize: volume.fileSize,
    md5Checksum: volume.md5Checksum,
    indexCacheKey: `gdrive:${volume.driveFileId}:${volume.md5Checksum ?? volume.fileSize}`,
    progressTargetKey: `vol:${volume.id}`,
  };
}

function formatDriveVolumeTitle(
  activeSeries: SeriesRecord | null,
  volume: Pick<VolumeRecord, "volumeLabel" | "rawFileName">,
): string {
  if (activeSeries !== null) {
    const trimmedLabel = volume.volumeLabel.trim();
    return trimmedLabel.length > 0
      ? `${activeSeries.title} ${trimmedLabel}`
      : activeSeries.title;
  }
  return volume.rawFileName;
}

function resolveErrorBackLabel(
  readerOriginState: ReaderOriginState,
  fallbackSeriesId: string | null,
): string {
  if (readerOriginState.readerOrigin === "bookshelf") {
    return "ホームへ戻る";
  }
  if (readerOriginState.readerOrigin === "series-detail") {
    const hasSeriesTarget =
      (readerOriginState.canGoBackFrom?.startsWith("/series/") ?? false) ||
      (readerOriginState.seriesId ?? fallbackSeriesId) !== null;
    return hasSeriesTarget ? "シリーズ詳細へ戻る" : "ホームへ戻る";
  }
  return fallbackSeriesId !== null ? "シリーズ詳細へ戻る" : "ホームへ戻る";
}

function collectMissingNeighbors(
  l1Cache: L1PageCache,
  neighbors: readonly number[],
): number[] {
  return neighbors.filter((neighbor) => l1Cache.peek(neighbor) === undefined);
}

function resolveSortedVisiblePages(input: {
  readonly currentPageIndex: number;
  readonly totalPages: number;
  readonly effectiveSpreadMode: EffectiveSpreadMode;
  readonly isTempSpreadActive: boolean;
  readonly readingDirection: ReadingDirection;
  readonly spreadPageOffset: SpreadPageOffset;
  readonly splitSpreadPages: boolean;
  readonly splitHalfStep: SplitHalfStep;
  readonly knownDimensions: ReadonlyMap<number, PageDimensions>;
}): number[] {
  const resolvedLayout = computeViewportSlotLayout(input);
  return resolvedLayout.slots
    .map((slot) => slot.pageIndex)
    .sort((a, b) => a - b);
}

const VELOCITY_WINDOW_MS = 100;

interface ActivePointerPoint {
  readonly pointerId: number;
  readonly startX: number;
  readonly startY: number;
  readonly x: number;
  readonly y: number;
}

interface PinchTrackState {
  readonly prevMidX: number;
  readonly prevMidY: number;
  readonly prevDistance: number;
}

interface GestureSessionState {
  readonly activePointers: Map<number, ActivePointerPoint>;
  mode: "idle" | "pending" | "slide" | "pan" | "pinch" | "vertical-ignore";
  ignoreUntilAllPointersUp: boolean;
  panOrigin: {
    readonly x: number;
    readonly y: number;
    readonly panX: number;
    readonly panY: number;
  } | null;
  slideSamples: Array<{ readonly x: number; readonly timeMs: number }>;
  pinchState: PinchTrackState | null;
}

interface PendingTapState {
  readonly x: number;
  readonly y: number;
  readonly timeMs: number;
  readonly rect: DOMRect;
  readonly timerId: number;
}

type CameraAnimationState =
  | {
      readonly kind: "slide-commit";
      rafId: number;
      readonly action: "next" | "prev";
      readonly transition: ReaderNavigationTransition;
    }
  | {
      readonly kind: "slide-cancel";
      rafId: number;
    }
  | {
      readonly kind: "zoom";
      rafId: number;
    };

function isReducedMotionPreferred(): boolean {
  return (
    typeof window.matchMedia === "function" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

function isInteractiveOverlayTarget(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    target.closest(
      '[data-testid="reader-hud-top"], [data-testid="reader-hud-bottom"], [data-testid="reader-zoom-reset-pill"], [data-testid="reader-next-volume-bar"]',
    ) !== null
  );
}

function resolveSurfaceViewportDimensions(
  rect: DOMRect,
  fallbackSize: { readonly width: number; readonly height: number },
): { readonly width: number; readonly height: number } {
  return {
    width: rect.width > 0 ? rect.width : Math.max(1, fallbackSize.width),
    height: rect.height > 0 ? rect.height : Math.max(1, fallbackSize.height),
  };
}

function pushVelocitySample(
  samples: Array<{ readonly x: number; readonly timeMs: number }>,
  x: number,
  timeMs: number,
): void {
  samples.push({ x, timeMs });
  const cutoff = timeMs - VELOCITY_WINDOW_MS;
  while (samples.length > 1 && samples[0].timeMs < cutoff) {
    samples.shift();
  }
}

function resolveAxisTapRatio(
  coord: number,
  origin: number,
  size: number,
): number {
  if (size <= 0) {
    return 0.5;
  }
  const raw = (coord - origin) / size;
  return Math.min(1, Math.max(0, raw));
}

function closeReadyFrames(frames: readonly DecodedPageFrame[]): void {
  for (const frame of frames) {
    if (frame.status === "ready") {
      frame.bitmap.close();
    }
  }
}

function formatErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function extractDimensionsFromFrames(
  framesByPage?: Readonly<Record<number, DecodedPageFrame>>,
): Map<number, PageDimensions> {
  const dimensions = new Map<number, PageDimensions>();
  if (framesByPage !== undefined) {
    for (const frame of Object.values(framesByPage)) {
      if (frame.status === "ready") {
        dimensions.set(frame.pageIndex, {
          width: frame.width,
          height: frame.height,
        });
      }
    }
  }
  return dimensions;
}

function readViewportSize(
  container: HTMLElement,
  observerEntry?: ResizeObserverEntry,
): { readonly width: number; readonly height: number } {
  const rect = observerEntry
    ? observerEntry.contentRect
    : container.getBoundingClientRect();
  if (rect.width > 0 && rect.height > 0) {
    return { width: rect.width, height: rect.height };
  }
  return {
    width: window.innerWidth,
    height: window.innerHeight,
  };
}

function isErrorSlotFrame(entry: RenderSlotFrame): entry is {
  readonly slot: ViewportSlot;
  readonly frame: Extract<DecodedPageFrame, { status: "error" }>;
} {
  return entry.frame !== null && entry.frame.status === "error";
}

function buildPageErrorDescriptors(
  renderSlots: readonly RenderSlotFrame[],
  currentPageIndex: number,
): readonly PageErrorDescriptor[] {
  const errorSlots = renderSlots.filter(isErrorSlotFrame);
  if (errorSlots.length === 0) {
    return [];
  }
  if (errorSlots.length === renderSlots.length) {
    const representative =
      errorSlots.find((entry) => entry.slot.pageIndex === currentPageIndex) ??
      errorSlots[0];
    return [
      {
        key: "center",
        slotPosition: "center",
        message: getReaderErrorMessage(representative.frame.errorCode),
        errorCode: representative.frame.errorCode,
      },
    ];
  }
  return errorSlots.map((entry) => ({
    key: `${entry.slot.position}-${entry.slot.pageIndex}`,
    slotPosition: entry.slot.position,
    pageNumber: entry.slot.pageIndex + 1,
    message: getReaderErrorMessage(entry.frame.errorCode),
    errorCode: entry.frame.errorCode,
  }));
}

async function readZipIndexCacheSafely(
  repo: ZipIndexCacheRepository,
  cacheKey: string,
  isCurrentAttempt: () => boolean,
): Promise<readonly ZipPageEntry[] | null> {
  try {
    return await repo.get(cacheKey);
  } catch (cacheError) {
    if (isCurrentAttempt()) {
      diagnosticLogger.warn(
        "reader",
        "目次キャッシュの取得に失敗しました",
        `${cacheKey}: ${formatErrorMessage(cacheError)}`,
      );
    }
    return null;
  }
}

function isCacheRepairTriggerCode(code: ZipErrorCode): boolean {
  return code === "CORRUPT_ZIP" || code === "DECODE_FAILED";
}

function findCacheRepairTriggerFrame(
  frames: readonly DecodedPageFrame[],
): Extract<DecodedPageFrame, { status: "error" }> | undefined {
  return frames.find(
    (frame): frame is Extract<DecodedPageFrame, { status: "error" }> =>
      frame.status === "error" && isCacheRepairTriggerCode(frame.errorCode),
  );
}

function persistZipIndexCacheSafely(
  repo: ZipIndexCacheRepository,
  cacheKey: string,
  entries: readonly ZipPageEntry[],
): void {
  void repo.put(cacheKey, entries).catch((cacheError: unknown) => {
    diagnosticLogger.warn(
      "reader",
      "目次キャッシュの保存に失敗しました",
      `${cacheKey}: ${formatErrorMessage(cacheError)}`,
    );
  });
}

async function deleteZipIndexCacheSafely(
  repo: ZipIndexCacheRepository,
  cacheKey: string,
  isCurrentAttempt: () => boolean,
): Promise<void> {
  try {
    await repo.delete(cacheKey);
  } catch (deleteError) {
    if (isCurrentAttempt()) {
      diagnosticLogger.warn(
        "reader",
        "目次キャッシュの削除に失敗しました",
        `${cacheKey}: ${formatErrorMessage(deleteError)}`,
      );
    }
  }
}

async function readReadingProgressSafely(
  repo: ReadingProgressRepository,
  targetKey: string,
  isCurrentAttempt: () => boolean,
): Promise<ReadingProgressRecord | null> {
  try {
    return await repo.get(targetKey);
  } catch (progressError) {
    if (isCurrentAttempt()) {
      diagnosticLogger.warn(
        "reader",
        "読書進捗の取得に失敗しました",
        `${targetKey}: ${formatErrorMessage(progressError)}`,
      );
    }
    return null;
  }
}

type ReaderSettingField =
  | "readingDirection"
  | "spreadMode"
  | "splitSpreadPages"
  | "autoCrop"
  | "shader";

function resolveSourceReaderSettings(
  activeSource: ActiveReaderSource,
  defaultSettings: ReaderSettings | null,
): ResolvedReaderSettings {
  return resolveEffectiveReaderSettings(
    activeSource.kind === "gdrive"
      ? {
          isLocal: false,
          seriesPresetJson: activeSource.seriesPresetJson,
          defaultSettings,
        }
      : {
          isLocal: true,
          seriesPresetJson: null,
          defaultSettings,
        },
  );
}

function mergeModifiedReaderSettings(
  resolvedSettings: ReaderSettings,
  currentSettings: ReaderSettings,
  modifiedFields: ReadonlySet<ReaderSettingField>,
): ReaderSettings {
  return {
    readingDirection: modifiedFields.has("readingDirection")
      ? currentSettings.readingDirection
      : resolvedSettings.readingDirection,
    spreadMode: modifiedFields.has("spreadMode")
      ? currentSettings.spreadMode
      : resolvedSettings.spreadMode,
    splitSpreadPages: modifiedFields.has("splitSpreadPages")
      ? currentSettings.splitSpreadPages
      : resolvedSettings.splitSpreadPages,
    autoCrop: modifiedFields.has("autoCrop")
      ? currentSettings.autoCrop
      : resolvedSettings.autoCrop,
    shader: modifiedFields.has("shader")
      ? currentSettings.shader
      : resolvedSettings.shader,
  };
}

function mergeHydratedReaderInputSettings(
  resolvedInput: ReaderInputSettings,
  currentInput: ReaderInputSettings,
  hasManualTapPreset: boolean,
  hasManualVolumeKeyMode: boolean,
): ReaderInputSettings {
  return {
    tapPreset: hasManualTapPreset
      ? currentInput.tapPreset
      : resolvedInput.tapPreset,
    customTapGrid: resolvedInput.customTapGrid,
    volumeKeyPagingMode: hasManualVolumeKeyMode
      ? currentInput.volumeKeyPagingMode
      : resolvedInput.volumeKeyPagingMode,
  };
}

async function readDefaultSettingsSafely(
  repo: ReaderSettingsRepository,
  isCurrentRuntime: () => boolean,
): Promise<ReaderSettings | null> {
  try {
    return await repo.getDefaultSettings();
  } catch (settingsError) {
    if (isCurrentRuntime()) {
      diagnosticLogger.warn(
        "reader",
        "表示・画質デフォルト設定の取得に失敗しました",
        formatErrorMessage(settingsError),
      );
    }
    return null;
  }
}

async function readDefaultSettingsBundleSafely(
  repo: ReaderSettingsRepository,
  isCurrentRuntime: () => boolean,
): Promise<ReaderDefaultSettingsBundle | null> {
  try {
    return await repo.getDefaultSettingsBundle();
  } catch (settingsError) {
    if (isCurrentRuntime()) {
      diagnosticLogger.warn(
        "reader",
        "表示・操作デフォルト設定の取得に失敗しました",
        formatErrorMessage(settingsError),
      );
    }
    return null;
  }
}

async function readActiveSeriesSafely(
  repo: SeriesRepository,
  seriesId: string,
  isCurrentAttempt: () => boolean,
): Promise<SeriesRecord | null> {
  try {
    const rawSeries = await repo.getById(seriesId);
    return rawSeries !== null && rawSeries.deletedAt === null
      ? rawSeries
      : null;
  } catch (seriesError) {
    if (isCurrentAttempt()) {
      diagnosticLogger.warn(
        "reader",
        "シリーズ情報の取得に失敗しました",
        `${seriesId}: ${formatErrorMessage(seriesError)}`,
      );
    }
    return null;
  }
}

function clampAnchorForPageCount(
  pageIndex: number,
  spreadPageOffset: SpreadPageOffset,
  pageCount: number,
): {
  readonly pageIndex: number;
  readonly spreadPageOffset: SpreadPageOffset;
} {
  return {
    pageIndex: Math.min(pageCount - 1, Math.max(0, pageIndex)),
    spreadPageOffset: pageCount > 1 ? spreadPageOffset : 0,
  };
}

function upsertSortedBookmark(
  bookmarks: readonly BookmarkRecord[],
  saved: BookmarkRecord,
): BookmarkRecord[] {
  return [
    ...bookmarks.filter((item) => item.pageIndex !== saved.pageIndex),
    saved,
  ].sort((a, b) => a.pageIndex - b.pageIndex);
}

function formatAdjacentVolumeLabel(volume: VolumeRecord | null): string | null {
  if (volume === null) {
    return null;
  }
  const trimmed = volume.volumeLabel.trim();
  return trimmed.length > 0 ? trimmed : volume.rawFileName;
}

async function readAdjacentVolumesSafely(
  repo: VolumesRepository,
  seriesId: string,
  currentVolumeId: string,
  visibleRootIds: ReadonlySet<string>,
  isCurrentAttempt: () => boolean,
): Promise<AdjacentVolumesResult> {
  try {
    const seriesVolumes = await repo.listBySeriesId(seriesId);
    return resolveAdjacentVolumes(
      seriesVolumes,
      currentVolumeId,
      visibleRootIds,
    );
  } catch (adjacentError) {
    if (isCurrentAttempt()) {
      diagnosticLogger.warn(
        "reader",
        "隣接巻情報の取得に失敗しました",
        `volumeId=${currentVolumeId}: ${formatErrorMessage(adjacentError)}`,
      );
    }
    return { prevVolume: null, nextVolume: null };
  }
}

async function readVolumeBookmarksSafely(
  repo: BookmarksRepository,
  volumeId: string,
  isCurrentAttempt: () => boolean,
): Promise<readonly BookmarkRecord[]> {
  try {
    return await repo.listByVolumeId(volumeId);
  } catch (bookmarksError) {
    if (isCurrentAttempt()) {
      diagnosticLogger.warn(
        "reader",
        "しおり情報の取得に失敗しました",
        `volumeId=${volumeId}: ${formatErrorMessage(bookmarksError)}`,
      );
    }
    return [];
  }
}

export function ReaderPage({
  onRegisterExit,
  initialSnapshot,
}: ReaderPageProps): ReactNode {
  const {
    appBridge,
    volumeKeyBridge,
    createCoordinatorSession,
    zipIndexCacheRepo,
    readingProgressRepo,
    readerSettingsRepo,
    bookmarksRepo,
    volumesRepo,
    seriesRepo,
    driveSyncRootsRepo,
    googleAuthBridge,
    cloudBackupScheduler,
  } = useServices();
  const {
    route,
    readerOriginState,
    navigate,
    replace,
    back,
    exitReader,
    setBackBlocked,
  } = useRouter();
  const session = useLocalReaderSessionStore((state) => state.session);
  const clearSession = useLocalReaderSessionStore(
    (state) => state.clearSession,
  );
  const isVolumeRoute = route.name === "reader-volume";
  const volumeId = route.name === "reader-volume" ? route.volumeId : null;
  const hasActiveReaderTarget = isVolumeRoute || session !== null;

  const [displayTitle, setDisplayTitle] = useState<string>(
    initialSnapshot?.displayTitle ?? session?.fileName ?? "",
  );
  const [fallbackSeriesId, setFallbackSeriesId] = useState<string | null>(null);
  const [totalPages, setTotalPages] = useState<number>(
    initialSnapshot?.totalPages ?? 0,
  );
  const [currentPageIndex, setCurrentPageIndex] = useState<number>(
    initialSnapshot?.currentPageIndex ?? 0,
  );
  const [framesByPage, setFramesByPage] = useState<
    Readonly<Record<number, DecodedPageFrame>>
  >(initialSnapshot?.framesByPage ?? {});
  const framesByPageRef = useRef(framesByPage);
  const updateFramesByPage = useCallback(
    (next: Readonly<Record<number, DecodedPageFrame>>) => {
      framesByPageRef.current = next;
      setFramesByPage(next);
    },
    [],
  );
  const [archiveError, setArchiveError] = useState<ExtractedReaderError | null>(
    initialSnapshot?.archiveError ?? null,
  );
  const [webglFatalError, setWebglFatalError] =
    useState<ExtractedReaderError | null>(null);
  const [isOpening, setIsOpening] = useState<boolean>(
    initialSnapshot !== undefined ? (initialSnapshot.isOpening ?? false) : true,
  );
  const [isHudOpen, setIsHudOpen] = useState<boolean>(
    initialSnapshot?.isHudOpen ?? false,
  );
  const [readingDirection, setReadingDirection] = useState<ReadingDirection>(
    initialSnapshot?.readingDirection ??
      DEFAULT_READER_SETTINGS.readingDirection,
  );
  const [spreadMode, setSpreadMode] = useState<SpreadMode>(
    initialSnapshot?.spreadMode ?? DEFAULT_READER_SETTINGS.spreadMode,
  );
  const [spreadPageOffset, setSpreadPageOffset] = useState<SpreadPageOffset>(
    initialSnapshot?.spreadPageOffset ?? 0,
  );
  const [splitSpreadPages, setSplitSpreadPages] = useState<boolean>(
    initialSnapshot?.splitSpreadPages ??
      DEFAULT_READER_SETTINGS.splitSpreadPages,
  );
  const [autoCrop, setAutoCrop] = useState<boolean>(
    initialSnapshot?.autoCrop ?? DEFAULT_READER_SETTINGS.autoCrop,
  );
  const [splitHalfStep, setSplitHalfStep] = useState<SplitHalfStep>(
    initialSnapshot?.splitHalfStep ?? 0,
  );
  const [isTempSpreadActive, setIsTempSpreadActive] = useState<boolean>(
    initialSnapshot?.isTempSpreadActive ?? false,
  );
  const [viewportSize, setViewportSize] = useState<{
    readonly width: number;
    readonly height: number;
  }>(() => ({
    width: initialSnapshot?.viewportSize?.width ?? window.innerWidth,
    height: initialSnapshot?.viewportSize?.height ?? window.innerHeight,
  }));
  const [knownDimensions, setKnownDimensions] = useState<
    ReadonlyMap<number, PageDimensions>
  >(() => extractDimensionsFromFrames(initialSnapshot?.framesByPage));
  const [shaderParams, setShaderParams] = useState<ShaderCorrectionParams>(() =>
    normalizeShaderCorrectionParams(
      initialSnapshot?.shaderParams ?? DEFAULT_SHADER_CORRECTION_PARAMS,
    ),
  );
  const [isShaderSheetOpen, setIsShaderSheetOpen] = useState<boolean>(
    initialSnapshot?.isShaderSheetOpen ?? false,
  );
  const [shaderSaveStatus, setShaderSaveStatus] = useState<ShaderSaveStatus>(
    initialSnapshot?.shaderSaveStatus ?? "idle",
  );
  const [settingsSource, setSettingsSource] = useState<ReaderSettingsSource>(
    initialSnapshot?.settingsSource ?? "system",
  );
  const [hasSeriesPreset, setHasSeriesPreset] = useState<boolean>(
    initialSnapshot?.hasSeriesPreset ?? false,
  );
  const [activeSeriesId, setActiveSeriesId] = useState<string | null>(null);
  const [isSavingSettings, setIsSavingSettings] = useState<boolean>(
    initialSnapshot?.isSavingSettings ?? false,
  );
  const [saveStatusMessage, setSaveStatusMessage] = useState<string | null>(
    initialSnapshot?.saveStatusMessage ?? null,
  );
  const [inputSettings, setInputSettings] = useState<ReaderInputSettings>(() =>
    normalizeReaderInputSettings(
      initialSnapshot?.inputSettings ?? DEFAULT_READER_INPUT_SETTINGS,
    ),
  );
  const [inputSaveStatus, setInputSaveStatus] = useState<ShaderSaveStatus>(
    initialSnapshot?.inputSaveStatus ?? "idle",
  );
  const [inputSaveStatusMessage, setInputSaveStatusMessage] = useState<
    string | null
  >(initialSnapshot?.inputSaveStatusMessage ?? null);
  const [isAppForeground, setIsAppForeground] = useState<boolean>(
    () => document.visibilityState !== "hidden",
  );
  const [adjacentVolumes, setAdjacentVolumes] = useState<AdjacentVolumesResult>(
    {
      prevVolume: null,
      nextVolume: null,
    },
  );
  const [bookmarks, setBookmarks] = useState<readonly BookmarkRecord[]>(
    () => initialSnapshot?.bookmarks ?? [],
  );
  const [isBookmarkSheetOpen, setIsBookmarkSheetOpen] = useState<boolean>(
    initialSnapshot?.isBookmarkSheetOpen ?? false,
  );
  const [isSavingBookmark, setIsSavingBookmark] = useState<boolean>(false);
  const [deletingBookmarkId, setDeletingBookmarkId] = useState<string | null>(
    null,
  );
  const [bookmarkStatusMessage, setBookmarkStatusMessage] = useState<
    string | null
  >(null);
  const [bookmarkErrorMessage, setBookmarkErrorMessage] = useState<
    string | null
  >(null);
  const [undoJumpTarget, setUndoJumpTarget] = useState<UndoJumpTarget | null>(
    initialSnapshot?.undoJumpTarget ?? null,
  );
  const [isNextVolumeBarDismissed, setIsNextVolumeBarDismissed] =
    useState<boolean>(initialSnapshot?.isNextVolumeBarDismissed ?? false);

  const initialCameraTransform = useMemo(
    () => normalizeCameraTransform(initialSnapshot?.cameraTransform),
    [initialSnapshot?.cameraTransform],
  );
  const [zoomPillValue, setZoomPillValue] = useState<number>(
    initialCameraTransform.zoom,
  );
  const [peekedSpreadAnchor, setPeekedSpreadAnchor] = useState<number | null>(
    null,
  );

  const effectiveSpreadMode = resolveEffectiveSpreadMode(
    spreadMode,
    viewportSize.width,
    viewportSize.height,
  );

  const containerRef = useRef<HTMLDivElement | null>(null);
  const surfaceRef = useRef<HTMLDivElement | null>(null);
  const runtimeRef = useRef<ReaderRuntime | null>(null);
  const fallbackSeriesIdRef = useRef<string | null>(null);
  const rendererHandleRef = useRef<ReaderCanvasHandle | null>(null);
  const epochRef = useRef(0);
  const isClosingRef = useRef(false);
  const isMountedRef = useRef(true);
  const cameraRef = useRef<ReaderCameraTransform>(initialCameraTransform);
  const zoomPillValueRef = useRef<number>(initialCameraTransform.zoom);
  const cameraAnimationRef = useRef<CameraAnimationState | null>(null);
  const isZoomResetAnimatingRef = useRef(false);
  const pendingTapRef = useRef<PendingTapState | null>(null);
  const suppressClickDeadlineRef = useRef<number | null>(null);
  const renderSlotsRef = useRef<readonly RenderSlotFrame[]>([]);
  const gestureRef = useRef<GestureSessionState>({
    activePointers: new Map(),
    mode: "idle",
    ignoreUntilAllPointersUp: false,
    panOrigin: null,
    slideSamples: [],
    pinchState: null,
  });
  const spreadHistoryRef = useRef<number[]>([]);
  const knownDimensionsRef = useRef<Map<number, PageDimensions>>(
    extractDimensionsFromFrames(initialSnapshot?.framesByPage),
  );
  const modifiedFieldsRef = useRef<Set<ReaderSettingField>>(new Set());
  const hasManualPresetActionRef = useRef(false);
  const pendingSplitHalfLandingRef = useRef<SplitHalfPendingLanding | null>(
    null,
  );
  const openedFromIndexCacheRef = useRef(false);
  const hasAttemptedCacheRepairRef = useRef(false);
  const loadPageWindowRef = useRef<
    | ((
        runtime: ReaderRuntime,
        pageIndex: number,
        pageTotal: number,
        epoch: number,
        effectiveMode: EffectiveSpreadMode,
        offset: SpreadPageOffset,
      ) => Promise<void>)
    | null
  >(null);

  const isSecretVisible = useSecretModeStore((state) => state.isSecretVisible);
  const isSecretVolumeRef = useRef(false);
  const prevSecretVisibleRef = useRef(isSecretVisible);

  const totalPagesRef = useRef(totalPages);
  totalPagesRef.current = totalPages;
  const currentPageIndexRef = useRef(currentPageIndex);
  currentPageIndexRef.current = currentPageIndex;
  const archiveErrorRef = useRef(archiveError);
  archiveErrorRef.current = archiveError;
  const webglFatalErrorRef = useRef<ExtractedReaderError | null>(null);
  const isOpeningRef = useRef(isOpening);
  isOpeningRef.current = isOpening;
  const readingDirectionRef = useRef(readingDirection);
  readingDirectionRef.current = readingDirection;
  const spreadModeRef = useRef(spreadMode);
  spreadModeRef.current = spreadMode;
  const spreadPageOffsetRef = useRef(spreadPageOffset);
  spreadPageOffsetRef.current = spreadPageOffset;
  const splitSpreadPagesRef = useRef(splitSpreadPages);
  splitSpreadPagesRef.current = splitSpreadPages;
  const autoCropRef = useRef(autoCrop);
  autoCropRef.current = autoCrop;
  const splitHalfStepRef = useRef(splitHalfStep);
  splitHalfStepRef.current = splitHalfStep;
  const isTempSpreadActiveRef = useRef(isTempSpreadActive);
  isTempSpreadActiveRef.current = isTempSpreadActive;
  const viewportSizeRef = useRef(viewportSize);
  viewportSizeRef.current = viewportSize;
  const effectiveSpreadModeRef = useRef(effectiveSpreadMode);
  effectiveSpreadModeRef.current = effectiveSpreadMode;
  const shaderParamsRef = useRef(shaderParams);
  shaderParamsRef.current = shaderParams;
  const isShaderSheetOpenRef = useRef(isShaderSheetOpen);
  isShaderSheetOpenRef.current = isShaderSheetOpen;
  const activeSeriesIdRef = useRef(activeSeriesId);
  activeSeriesIdRef.current = activeSeriesId;
  const hasSeriesPresetRef = useRef(hasSeriesPreset);
  hasSeriesPresetRef.current = hasSeriesPreset;
  const isSavingSettingsRef = useRef(isSavingSettings);
  isSavingSettingsRef.current = isSavingSettings;
  const hasManualTapPresetRef = useRef(false);
  const hasManualVolumeKeyModeRef = useRef(false);
  const inputSaveSeqRef = useRef(0);
  const pendingDefaultBundlePromiseRef =
    useRef<Promise<ReaderDefaultSettingsBundle | null> | null>(null);
  const isAppActiveRef = useRef(true);
  const isAppForegroundRef = useRef(isAppForeground);
  isAppForegroundRef.current = isAppForeground;
  const inputSettingsRef = useRef(inputSettings);
  inputSettingsRef.current = inputSettings;
  const adjacentVolumesRef = useRef(adjacentVolumes);
  adjacentVolumesRef.current = adjacentVolumes;
  const isBookmarkSheetOpenRef = useRef(isBookmarkSheetOpen);
  isBookmarkSheetOpenRef.current = isBookmarkSheetOpen;
  const isSavingBookmarkRef = useRef(isSavingBookmark);
  isSavingBookmarkRef.current = isSavingBookmark;
  const undoJumpTargetRef = useRef(undoJumpTarget);
  undoJumpTargetRef.current = undoJumpTarget;
  const isTransitioningVolumeRef = useRef(false);
  const bookmarkMutationSeqRef = useRef(0);

  useEffect(() => {
    setBackBlocked(isSavingSettings || isSavingBookmark);
    return () => {
      setBackBlocked(false);
    };
  }, [isSavingBookmark, isSavingSettings, setBackBlocked]);

  const clearSheetFeedback = useCallback(() => {
    setShaderSaveStatus("idle");
    setSaveStatusMessage(null);
  }, []);

  const clearBookmarkFeedback = useCallback(() => {
    setBookmarkStatusMessage(null);
    setBookmarkErrorMessage(null);
  }, []);

  const resetTransientBookmarkAndUndoUi = useCallback(() => {
    bookmarkMutationSeqRef.current += 1;
    isBookmarkSheetOpenRef.current = false;
    setIsBookmarkSheetOpen(false);
    isSavingBookmarkRef.current = false;
    setIsSavingBookmark(false);
    setDeletingBookmarkId(null);
    clearBookmarkFeedback();
    undoJumpTargetRef.current = null;
    setUndoJumpTarget(null);
    setIsNextVolumeBarDismissed(false);
  }, [clearBookmarkFeedback]);

  const clearInputFeedback = useCallback(() => {
    setInputSaveStatus("idle");
    setInputSaveStatusMessage(null);
  }, []);

  const resetSplitStepState = useCallback(() => {
    splitHalfStepRef.current = 0;
    setSplitHalfStep(0);
    pendingSplitHalfLandingRef.current = null;
  }, []);

  const clearSpreadHistory = useCallback(() => {
    spreadHistoryRef.current = [];
    setPeekedSpreadAnchor(null);
  }, []);

  const pushSpreadHistory = useCallback((anchor: number) => {
    spreadHistoryRef.current.push(anchor);
    setPeekedSpreadAnchor(anchor);
  }, []);

  const popSpreadHistory = useCallback((): number | undefined => {
    const popped = spreadHistoryRef.current.pop();
    setPeekedSpreadAnchor(spreadHistoryRef.current.at(-1) ?? null);
    return popped;
  }, []);

  const cancelCameraAnimation = useCallback(() => {
    if (cameraAnimationRef.current !== null) {
      window.cancelAnimationFrame(cameraAnimationRef.current.rafId);
      cameraAnimationRef.current = null;
    }
    isZoomResetAnimatingRef.current = false;
  }, []);

  const clearPendingTapTimer = useCallback(() => {
    if (pendingTapRef.current !== null) {
      window.clearTimeout(pendingTapRef.current.timerId);
      pendingTapRef.current = null;
    }
  }, []);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      cancelCameraAnimation();
      clearPendingTapTimer();
    };
  }, [cancelCameraAnimation, clearPendingTapTimer]);

  const buildRenderSceneFromRefs = useCallback((): ReaderRenderScene => {
    const currentFrames = framesByPageRef.current;
    const effectiveMode = effectiveSpreadModeRef.current;
    const anchorPage = currentPageIndexRef.current;
    const total = totalPagesRef.current;
    const tempSpread = isTempSpreadActiveRef.current;
    const direction = readingDirectionRef.current;
    const offset = spreadPageOffsetRef.current;
    const splitEnabled = splitSpreadPagesRef.current;
    const splitStep = splitHalfStepRef.current;
    const dimensions = knownDimensionsRef.current;
    const peekedAnchor =
      effectiveMode === "spread"
        ? (spreadHistoryRef.current.at(-1) ?? null)
        : null;

    const currentLayout = computeViewportSlotLayout({
      currentPageIndex: anchorPage,
      totalPages: total,
      effectiveSpreadMode: effectiveMode,
      isTempSpreadActive: tempSpread,
      readingDirection: direction,
      spreadPageOffset: offset,
      splitSpreadPages: splitEnabled,
      splitHalfStep: splitStep,
      knownDimensions: dimensions,
    });
    const adjacent = computeAdjacentViewportSlots({
      currentPageIndex: anchorPage,
      totalPages: total,
      effectiveSpreadMode: effectiveMode,
      readingDirection: direction,
      spreadPageOffset: offset,
      knownDimensions: dimensions,
      isTempSpreadActive: tempSpread,
      splitSpreadPages: splitEnabled,
      splitHalfStep: splitStep,
      peekedSpreadAnchor: peekedAnchor,
    });
    const mapSlotsToFrames = (
      slots: readonly ViewportSlot[],
    ): RenderSlotFrame[] =>
      slots.map((slot) => ({
        slot,
        frame: currentFrames[slot.pageIndex] ?? null,
      }));

    return {
      currentSlots: mapSlotsToFrames(currentLayout.slots),
      leftNeighborSlots: mapSlotsToFrames(adjacent.leftNeighborSlots),
      rightNeighborSlots: mapSlotsToFrames(adjacent.rightNeighborSlots),
    };
  }, []);

  const applyLiveCamera = useCallback(
    (nextRaw: ReaderCameraTransform, scene?: ReaderRenderScene) => {
      const next = normalizeCameraTransform(nextRaw);
      const prevZoom = cameraRef.current.zoom;
      cameraRef.current = next;
      if (scene !== undefined) {
        renderSlotsRef.current = scene.currentSlots;
        rendererHandleRef.current?.setCameraTransform(next, scene);
      } else {
        rendererHandleRef.current?.setCameraTransform(next);
      }

      const wasZoomed = prevZoom > MIN_ZOOM;
      const isZoomed = next.zoom > MIN_ZOOM;
      if (
        wasZoomed !== isZoomed ||
        formatZoomLabel(zoomPillValueRef.current) !== formatZoomLabel(next.zoom)
      ) {
        zoomPillValueRef.current = next.zoom;
        setZoomPillValue(next.zoom);
      }
    },
    [],
  );

  const resetCameraImmediate = useCallback(
    (scene?: ReaderRenderScene) => {
      cancelCameraAnimation();
      clearPendingTapTimer();
      const g = gestureRef.current;
      g.activePointers.clear();
      g.mode = "idle";
      g.ignoreUntilAllPointersUp = false;
      g.panOrigin = null;
      g.slideSamples = [];
      g.pinchState = null;
      applyLiveCamera(DEFAULT_CAMERA_TRANSFORM, scene);
    },
    [applyLiveCamera, cancelCameraAnimation, clearPendingTapTimer],
  );

  const startCameraRafAnimation = useCallback(
    (params: {
      readonly animState: CameraAnimationState;
      readonly fromCamera: ReaderCameraTransform;
      readonly targetCamera: ReaderCameraTransform;
      readonly durationMs: number;
      readonly isZoomReset?: boolean;
      readonly onComplete?: () => void;
    }) => {
      isZoomResetAnimatingRef.current = params.isZoomReset === true;
      const startTime = performance.now();
      cameraAnimationRef.current = params.animState;

      const step = (now: number) => {
        const progress = Math.min(
          1,
          Math.max(0, (now - startTime) / params.durationMs),
        );
        if (progress >= 1) {
          cameraAnimationRef.current = null;
          isZoomResetAnimatingRef.current = false;
          if (params.onComplete !== undefined) {
            params.onComplete();
          } else {
            applyLiveCamera(params.targetCamera);
          }
          return;
        }
        applyLiveCamera(
          interpolateCameraTransform(
            params.fromCamera,
            params.targetCamera,
            easeOutCubic(progress),
          ),
        );
        params.animState.rafId = window.requestAnimationFrame(step);
      };

      params.animState.rafId = window.requestAnimationFrame(step);
    },
    [applyLiveCamera],
  );

  const startZoomAnimation = useCallback(
    (targetCamera: ReaderCameraTransform, isZoomReset: boolean) => {
      cancelCameraAnimation();
      const fromCamera = cameraRef.current;
      if (isReducedMotionPreferred()) {
        applyLiveCamera(targetCamera);
        return;
      }

      startCameraRafAnimation({
        animState: {
          kind: "zoom",
          rafId: 0,
        },
        fromCamera,
        targetCamera,
        durationMs: ZOOM_ANIMATION_DURATION_MS,
        isZoomReset,
      });
    },
    [applyLiveCamera, cancelCameraAnimation, startCameraRafAnimation],
  );

  const isSurfaceGestureBlocked = useCallback((): boolean => {
    return (
      webglFatalErrorRef.current !== null ||
      archiveErrorRef.current !== null ||
      isOpeningRef.current ||
      isShaderSheetOpenRef.current ||
      isBookmarkSheetOpenRef.current
    );
  }, []);

  const normalizeStateForEffectiveSpreadChange = useCallback(
    (nextEffective: EffectiveSpreadMode) => {
      if (nextEffective === "single") {
        clearSpreadHistory();
      } else {
        isTempSpreadActiveRef.current = false;
        setIsTempSpreadActive(false);
        resetSplitStepState();
      }
    },
    [clearSpreadHistory, resetSplitStepState],
  );

  const runExclusiveSettingsSave = useCallback(
    async (task: () => Promise<void>): Promise<void> => {
      if (isSavingSettingsRef.current) {
        return;
      }
      hasManualPresetActionRef.current = true;
      isSavingSettingsRef.current = true;
      setIsSavingSettings(true);
      try {
        await task();
      } finally {
        isSavingSettingsRef.current = false;
        if (isMountedRef.current) {
          setIsSavingSettings(false);
        }
      }
    },
    [],
  );

  const canNavigatePages = useCallback((): boolean => {
    return (
      webglFatalErrorRef.current === null &&
      archiveErrorRef.current === null &&
      !isOpeningRef.current &&
      totalPagesRef.current > 0
    );
  }, []);

  const persistCurrentProgress = useCallback(() => {
    const runtime = runtimeRef.current;
    const total = totalPagesRef.current;
    if (
      initialSnapshot !== undefined ||
      runtime === null ||
      isOpeningRef.current ||
      total <= 0 ||
      archiveErrorRef.current !== null ||
      webglFatalErrorRef.current !== null
    ) {
      return;
    }

    const current = currentPageIndexRef.current;
    const offset = spreadPageOffsetRef.current;
    const readStatus: ReadStatus = resolveReadingProgressStatus({
      currentPageIndex: current,
      totalPages: total,
      effectiveSpreadMode: effectiveSpreadModeRef.current,
      isTempSpreadActive: isTempSpreadActiveRef.current,
      spreadPageOffset: offset,
      splitSpreadPages: splitSpreadPagesRef.current,
      splitHalfStep: splitHalfStepRef.current,
      knownDimensions: knownDimensionsRef.current,
    });

    const { activeSource } = runtime;
    if (activeSource.kind === "gdrive") {
      const now = Date.now();
      void readingProgressRepo
        .put({
          targetKey: activeSource.descriptor.progressTargetKey,
          volumeId: activeSource.descriptor.volumeId,
          currentPageIndex: current,
          totalPageCount: total,
          readStatus,
          spreadPageOffset: offset,
        })
        .catch((progressError: unknown) => {
          diagnosticLogger.warn(
            "reader",
            "読書進捗の保存に失敗しました",
            `${activeSource.logLabel}: ${formatErrorMessage(progressError)}`,
          );
        });
      void seriesRepo
        .updateLastReadAt(activeSource.seriesId, now)
        .catch((seriesError: unknown) => {
          diagnosticLogger.warn(
            "reader",
            "シリーズ最終読書日時の更新に失敗しました",
            `${activeSource.seriesId}: ${formatErrorMessage(seriesError)}`,
          );
        });
      return;
    }

    void readingProgressRepo
      .put({
        targetKey: activeSource.descriptor.progressTargetKey,
        volumeId: null,
        currentPageIndex: current,
        totalPageCount: total,
        readStatus,
        spreadPageOffset: offset,
      })
      .catch((progressError: unknown) => {
        diagnosticLogger.warn(
          "reader",
          "読書進捗の保存に失敗しました",
          `${activeSource.logLabel}: ${formatErrorMessage(progressError)}`,
        );
      });
  }, [initialSnapshot, readingProgressRepo, seriesRepo]);

  const releaseRuntime = useCallback((runtime: ReaderRuntime) => {
    epochRef.current += 1;
    const invalidateEpoch = epochRef.current;
    runtimeRef.current = null;
    pendingDefaultBundlePromiseRef.current = null;
    runtime.l1Cache.setMinActiveEpoch(invalidateEpoch);
    runtime.coordinator.api.cancelEpochBelow(invalidateEpoch);
    void runtime.coordinator.api.closeArchive().catch(() => {});
    runtime.l1Cache.clear();
    rendererHandleRef.current?.clearAllTextures();
    runtime.coordinator.dispose();
  }, []);

  const releaseResources = useCallback(() => {
    pendingDefaultBundlePromiseRef.current = null;
    if (initialSnapshot === undefined) {
      void volumeKeyBridge.setCaptureEnabled(false).catch(() => {});
    }
    resetCameraImmediate();
    const runtime = runtimeRef.current;
    if (runtime !== null) {
      releaseRuntime(runtime);
    } else {
      epochRef.current += 1;
      rendererHandleRef.current?.clearAllTextures();
    }
  }, [initialSnapshot, releaseRuntime, resetCameraImmediate, volumeKeyBridge]);

  const reportArchiveError = useCallback(
    (errorState: ExtractedReaderError, detail: string) => {
      diagnosticLogger.error("reader", errorState.message, detail);
      archiveErrorRef.current = errorState;
      setArchiveError(errorState);
      isOpeningRef.current = false;
      setIsOpening(false);
      setIsHudOpen(false);
      isShaderSheetOpenRef.current = false;
      setIsShaderSheetOpen(false);
      resetTransientBookmarkAndUndoUi();
      useReaderNavigationIntentStore.getState().clearIntent();
    },
    [resetTransientBookmarkAndUndoUi],
  );

  const handleClose = useCallback(() => {
    if (
      isClosingRef.current ||
      isSavingSettingsRef.current ||
      isSavingBookmarkRef.current
    ) {
      return;
    }
    isClosingRef.current = true;
    persistCurrentProgress();
    resetTransientBookmarkAndUndoUi();
    useReaderNavigationIntentStore.getState().clearIntent();
    releaseResources();
    if (isVolumeRoute) {
      exitReader(fallbackSeriesIdRef.current);
      return;
    }
    clearSession();
    back();
  }, [
    back,
    clearSession,
    exitReader,
    isVolumeRoute,
    persistCurrentProgress,
    releaseResources,
    resetTransientBookmarkAndUndoUi,
  ]);

  const handleCloseShaderSheet = useCallback(() => {
    if (isSavingSettingsRef.current) {
      return;
    }
    isShaderSheetOpenRef.current = false;
    setIsShaderSheetOpen(false);
  }, []);

  const handleCloseBookmarkSheet = useCallback(() => {
    if (isSavingBookmarkRef.current) {
      return;
    }
    isBookmarkSheetOpenRef.current = false;
    setIsBookmarkSheetOpen(false);
    clearBookmarkFeedback();
  }, [clearBookmarkFeedback]);

  const handleExitRequest = useCallback(() => {
    if (isSavingSettingsRef.current || isSavingBookmarkRef.current) {
      return;
    }
    const noFatalError =
      webglFatalErrorRef.current === null && archiveErrorRef.current === null;
    if (noFatalError && isShaderSheetOpenRef.current) {
      handleCloseShaderSheet();
      return;
    }
    if (noFatalError && isBookmarkSheetOpenRef.current) {
      handleCloseBookmarkSheet();
      return;
    }
    if (
      noFatalError &&
      cameraRef.current.zoom > MIN_ZOOM &&
      !isZoomResetAnimatingRef.current
    ) {
      startZoomAnimation(DEFAULT_CAMERA_TRANSFORM, true);
      return;
    }
    handleClose();
  }, [
    handleClose,
    handleCloseBookmarkSheet,
    handleCloseShaderSheet,
    startZoomAnimation,
  ]);

  const handleOpenShaderSheet = useCallback(() => {
    if (isSavingBookmarkRef.current) {
      return;
    }
    setIsHudOpen(false);
    isBookmarkSheetOpenRef.current = false;
    setIsBookmarkSheetOpen(false);
    clearBookmarkFeedback();
    clearSheetFeedback();
    clearInputFeedback();
    isShaderSheetOpenRef.current = true;
    setIsShaderSheetOpen(true);
  }, [clearBookmarkFeedback, clearInputFeedback, clearSheetFeedback]);

  const handleOpenBookmarkSheet = useCallback(() => {
    if (isSavingSettingsRef.current) {
      return;
    }
    setIsHudOpen(false);
    isShaderSheetOpenRef.current = false;
    setIsShaderSheetOpen(false);
    clearBookmarkFeedback();
    isBookmarkSheetOpenRef.current = true;
    setIsBookmarkSheetOpen(true);
  }, [clearBookmarkFeedback]);

  useEffect(() => {
    onRegisterExit?.(handleExitRequest);
    return () => {
      onRegisterExit?.(null);
    };
  }, [onRegisterExit, handleExitRequest]);

  const applyOpenedArchiveAnchor = useCallback(
    (
      pageIndex: number,
      pageCount: number,
      spreadPageOffsetValue: SpreadPageOffset,
    ) => {
      spreadPageOffsetRef.current = spreadPageOffsetValue;
      setSpreadPageOffset(spreadPageOffsetValue);
      currentPageIndexRef.current = pageIndex;
      setCurrentPageIndex(pageIndex);
      totalPagesRef.current = pageCount;
      setTotalPages(pageCount);
      isOpeningRef.current = false;
      setIsOpening(false);
    },
    [],
  );

  const repairFromIndexCache = useCallback(
    async (
      runtime: ReaderRuntime,
      triggerCode: ZipErrorCode,
    ): Promise<void> => {
      hasAttemptedCacheRepairRef.current = true;
      openedFromIndexCacheRef.current = false;

      const repairEpoch = epochRef.current + 1;
      epochRef.current = repairEpoch;
      runtime.l1Cache.setMinActiveEpoch(repairEpoch);
      runtime.coordinator.api.cancelEpochBelow(repairEpoch);
      runtime.l1Cache.clear();
      rendererHandleRef.current?.clearAllTextures();
      knownDimensionsRef.current = new Map();
      setKnownDimensions(new Map());
      updateFramesByPage({});
      clearSpreadHistory();
      resetSplitStepState();
      resetTransientBookmarkAndUndoUi();
      isOpeningRef.current = true;
      setIsOpening(true);

      const descriptor = runtime.activeSource.descriptor;
      diagnosticLogger.warn(
        "reader",
        "古いまたは不整合な目次キャッシュを破棄してアーカイブを再解析します",
        `${descriptor.indexCacheKey}: ${triggerCode}`,
      );

      const isRepairActive = () =>
        runtimeRef.current === runtime && epochRef.current === repairEpoch;

      await deleteZipIndexCacheSafely(
        zipIndexCacheRepo,
        descriptor.indexCacheKey,
        isRepairActive,
      );

      if (!isRepairActive()) {
        return;
      }

      try {
        const result = await runtime.coordinator.api.openArchive(
          descriptor,
          null,
          repairEpoch,
        );
        if (!isRepairActive()) {
          return;
        }
        if (result.pageCount <= 0) {
          throw new ZipArchiveError(
            "EMPTY_ARCHIVE",
            "表示できる画像ファイルが見つかりませんでした",
          );
        }

        diagnosticLogger.info(
          "reader",
          "Central Directory解析でアーカイブを開きました",
          `${descriptor.indexCacheKey} (pages=${result.pageCount}, fromIndexCache=${String(result.fromIndexCache)})`,
        );

        persistZipIndexCacheSafely(
          zipIndexCacheRepo,
          descriptor.indexCacheKey,
          result.entries,
        );

        const { pageIndex: clampedPage, spreadPageOffset: clampedOffset } =
          clampAnchorForPageCount(
            currentPageIndexRef.current,
            spreadPageOffsetRef.current,
            result.pageCount,
          );

        applyOpenedArchiveAnchor(clampedPage, result.pageCount, clampedOffset);
        await loadPageWindowRef.current!(
          runtime,
          clampedPage,
          result.pageCount,
          repairEpoch,
          effectiveSpreadModeRef.current,
          clampedOffset,
        );
      } catch (repairError) {
        if (isAbortError(repairError) || !isRepairActive()) {
          return;
        }
        const extracted = extractReaderError(repairError);
        reportArchiveError(
          extracted,
          `${extracted.code}: ${runtime.activeSource.logLabel}`,
        );
      }
    },
    [
      applyOpenedArchiveAnchor,
      clearSpreadHistory,
      reportArchiveError,
      resetSplitStepState,
      resetTransientBookmarkAndUndoUi,
      updateFramesByPage,
      zipIndexCacheRepo,
    ],
  );

  const fetchAndStorePages = useCallback(
    async (
      runtime: ReaderRuntime,
      targetPages: readonly number[],
      prefetchTargets: readonly number[],
      epoch: number,
      protectedPages: readonly number[],
      visiblePageIndices: readonly number[],
    ): Promise<DecodedPageFrame[]> => {
      let frames: DecodedPageFrame[];
      try {
        frames = await runtime.coordinator.api.requestVisiblePages(
          targetPages,
          prefetchTargets,
          epoch,
          { visiblePageIndices },
        );
      } catch (error) {
        if (
          isAbortError(error) ||
          runtimeRef.current !== runtime ||
          epoch !== epochRef.current
        ) {
          return [];
        }

        const extracted = extractReaderError(error);
        const pageErrorCode = PAGE_ERROR_CODE_MAP[extracted.code];
        if (
          isCacheRepairTriggerCode(pageErrorCode) &&
          !hasAttemptedCacheRepairRef.current &&
          openedFromIndexCacheRef.current
        ) {
          await repairFromIndexCache(runtime, pageErrorCode);
          return [];
        }

        const errorFrames: DecodedPageFrame[] = [];

        for (const targetPage of targetPages) {
          diagnosticLogger.error(
            "reader",
            extracted.message,
            `${pageErrorCode}: page ${targetPage + 1}`,
          );

          const errorFrame: DecodedPageFrame = {
            status: "error",
            pageIndex: targetPage,
            epoch,
            errorCode: pageErrorCode,
            message: extracted.message,
          };
          runtime.l1Cache.put(errorFrame, protectedPages);
          errorFrames.push(errorFrame);
        }

        return errorFrames;
      }

      if (runtimeRef.current !== runtime || epoch !== epochRef.current) {
        closeReadyFrames(frames);
        return [];
      }

      const repairTriggerFrame = findCacheRepairTriggerFrame(frames);
      if (
        repairTriggerFrame !== undefined &&
        !hasAttemptedCacheRepairRef.current &&
        openedFromIndexCacheRef.current
      ) {
        closeReadyFrames(frames);
        await repairFromIndexCache(runtime, repairTriggerFrame.errorCode);
        return [];
      }

      const acceptedFrames: DecodedPageFrame[] = [];
      let hasReadyFrame = false;
      for (const frame of frames) {
        if (!runtime.l1Cache.put(frame, protectedPages)) {
          continue;
        }
        if (frame.status === "ready") {
          knownDimensionsRef.current.set(frame.pageIndex, {
            width: frame.width,
            height: frame.height,
          });
          hasReadyFrame = true;
        } else {
          diagnosticLogger.error(
            "reader",
            getReaderErrorMessage(frame.errorCode),
            `${frame.errorCode}: page ${frame.pageIndex + 1} (${frame.message})`,
          );
        }
        acceptedFrames.push(frame);
      }
      if (hasReadyFrame) {
        setKnownDimensions(new Map(knownDimensionsRef.current));
      }

      return acceptedFrames;
    },
    [repairFromIndexCache],
  );

  const loadPageWindow = useCallback(
    async (
      runtime: ReaderRuntime,
      pageIndex: number,
      pageTotal: number,
      epoch: number,
      effectiveMode: EffectiveSpreadMode,
      offset: SpreadPageOffset,
    ): Promise<void> => {
      const candidatePages = getCandidateFetchPages({
        currentPageIndex: pageIndex,
        totalPages: pageTotal,
        effectiveSpreadMode: effectiveMode,
        isTempSpreadActive: isTempSpreadActiveRef.current,
        spreadPageOffset: offset,
        knownDimensions: knownDimensionsRef.current,
      });

      const cachedFrames: Record<number, DecodedPageFrame> = {};
      const missingVisible: number[] = [];
      let cachedReadyUpdated = false;

      for (const candidatePage of candidatePages) {
        const cached = runtime.l1Cache.get(candidatePage);
        if (cached !== undefined) {
          cachedFrames[candidatePage] = cached;
          if (cached.status === "ready") {
            knownDimensionsRef.current.set(cached.pageIndex, {
              width: cached.width,
              height: cached.height,
            });
            cachedReadyUpdated = true;
          }
        } else {
          missingVisible.push(candidatePage);
        }
      }
      if (cachedReadyUpdated) {
        setKnownDimensions(new Map(knownDimensionsRef.current));
      }

      const applyPendingLandingIfNeeded = () => {
        const resolvedLanding = resolvePendingSplitHalfLanding({
          pendingSplitHalfLanding: pendingSplitHalfLandingRef.current,
          currentPageIndex: pageIndex,
          totalPages: pageTotal,
          effectiveSpreadMode: effectiveMode,
          isTempSpreadActive: isTempSpreadActiveRef.current,
          splitSpreadPages: splitSpreadPagesRef.current,
          knownDimensions: knownDimensionsRef.current,
        });
        if (resolvedLanding !== null) {
          pendingSplitHalfLandingRef.current = null;
          splitHalfStepRef.current = resolvedLanding.resolvedSplitHalfStep;
          setSplitHalfStep(resolvedLanding.resolvedSplitHalfStep);
        }
      };

      const applyL1Snapshot = (
        fallbackFrames?: Readonly<Record<number, DecodedPageFrame>>,
      ) => {
        const snapshot = runtime.l1Cache.getSnapshot();
        updateFramesByPage(
          fallbackFrames !== undefined
            ? { ...fallbackFrames, ...snapshot }
            : snapshot,
        );
      };

      const scheduleVisibleWindowAndNeighbors = (
        includePrefetch: boolean,
        fallbackFrames?: Readonly<Record<number, DecodedPageFrame>>,
      ) => {
        const visiblePageIndices = resolveSortedVisiblePages({
          currentPageIndex: pageIndex,
          totalPages: pageTotal,
          effectiveSpreadMode: effectiveMode,
          isTempSpreadActive: isTempSpreadActiveRef.current,
          readingDirection: readingDirectionRef.current,
          spreadPageOffset: offset,
          splitSpreadPages: splitSpreadPagesRef.current,
          splitHalfStep: splitHalfStepRef.current,
          knownDimensions: knownDimensionsRef.current,
        });
        applyL1Snapshot(fallbackFrames);

        const protectedPages = buildSpreadProtectedWindow(
          visiblePageIndices,
          effectiveMode,
          pageTotal,
          isTempSpreadActiveRef.current,
        );
        const neighbors = buildSpreadNeighborTargets(
          visiblePageIndices,
          effectiveMode,
          pageTotal,
          isTempSpreadActiveRef.current,
        );
        const prefetchTargets = includePrefetch
          ? buildSpreadPrefetchTargets(visiblePageIndices, pageTotal)
          : [];
        const missingNeighbors = collectMissingNeighbors(
          runtime.l1Cache,
          neighbors,
        );
        if (missingNeighbors.length > 0 || prefetchTargets.length > 0) {
          void fetchAndStorePages(
            runtime,
            missingNeighbors,
            prefetchTargets,
            epoch,
            protectedPages,
            visiblePageIndices,
          ).then(() => {
            if (
              isMountedRef.current &&
              runtimeRef.current === runtime &&
              epoch === epochRef.current
            ) {
              applyL1Snapshot(fallbackFrames);
            }
          });
        }
      };

      if (missingVisible.length === 0) {
        applyPendingLandingIfNeeded();
        scheduleVisibleWindowAndNeighbors(true, cachedFrames);
        persistCurrentProgress();
        return;
      }

      updateFramesByPage({});
      const preliminaryProtected = buildSpreadProtectedWindow(
        candidatePages,
        effectiveMode,
        pageTotal,
        isTempSpreadActiveRef.current,
      );
      const preliminaryPrefetch = buildSpreadPrefetchTargets(
        candidatePages,
        pageTotal,
      );
      await fetchAndStorePages(
        runtime,
        missingVisible,
        preliminaryPrefetch,
        epoch,
        preliminaryProtected,
        candidatePages,
      );
      if (runtimeRef.current !== runtime || epoch !== epochRef.current) {
        return;
      }

      applyPendingLandingIfNeeded();
      scheduleVisibleWindowAndNeighbors(false);
      persistCurrentProgress();
    },
    [fetchAndStorePages, persistCurrentProgress, updateFramesByPage],
  );
  loadPageWindowRef.current = loadPageWindow;

  const resyncCurrentWindow = useCallback(
    (
      pageIndex: number,
      effectiveMode: EffectiveSpreadMode,
      offset: SpreadPageOffset,
    ) => {
      if (!canNavigatePages()) {
        return;
      }
      const runtime = runtimeRef.current;
      if (runtime === null) {
        return;
      }
      const nextEpoch = epochRef.current + 1;
      epochRef.current = nextEpoch;
      runtime.l1Cache.setMinActiveEpoch(nextEpoch);
      runtime.coordinator.api.cancelEpochBelow(nextEpoch);
      void loadPageWindow(
        runtime,
        pageIndex,
        totalPagesRef.current,
        nextEpoch,
        effectiveMode,
        offset,
      );
    },
    [canNavigatePages, loadPageWindow],
  );

  const buildCurrentReaderSettings = useCallback((): ReaderSettings => {
    return {
      readingDirection: readingDirectionRef.current,
      spreadMode: spreadModeRef.current,
      splitSpreadPages: splitSpreadPagesRef.current,
      autoCrop: autoCropRef.current,
      shader: shaderParamsRef.current,
    };
  }, []);

  const applySessionReaderSettings = useCallback(
    (nextSettings: ReaderSettings, resyncOnDirectionOrSplitChange: boolean) => {
      const normalized = normalizeReaderSettings(nextSettings);
      const prevDirection = readingDirectionRef.current;
      const prevSpreadMode = spreadModeRef.current;
      const prevSplitSpreadPages = splitSpreadPagesRef.current;
      const prevAutoCrop = autoCropRef.current;
      const prevEffective = effectiveSpreadModeRef.current;
      const nextEffective = resolveEffectiveSpreadMode(
        normalized.spreadMode,
        viewportSizeRef.current.width,
        viewportSizeRef.current.height,
      );

      readingDirectionRef.current = normalized.readingDirection;
      setReadingDirection(normalized.readingDirection);
      spreadModeRef.current = normalized.spreadMode;
      setSpreadMode(normalized.spreadMode);
      splitSpreadPagesRef.current = normalized.splitSpreadPages;
      setSplitSpreadPages(normalized.splitSpreadPages);
      autoCropRef.current = normalized.autoCrop;
      setAutoCrop(normalized.autoCrop);
      shaderParamsRef.current = normalized.shader;
      setShaderParams(normalized.shader);
      effectiveSpreadModeRef.current = nextEffective;

      const layoutChanged =
        normalized.readingDirection !== prevDirection ||
        normalized.spreadMode !== prevSpreadMode ||
        normalized.splitSpreadPages !== prevSplitSpreadPages ||
        normalized.autoCrop !== prevAutoCrop ||
        nextEffective !== prevEffective;

      if (nextEffective !== prevEffective) {
        normalizeStateForEffectiveSpreadChange(nextEffective);
      }
      if (
        !normalized.splitSpreadPages ||
        normalized.readingDirection !== prevDirection
      ) {
        resetSplitStepState();
      }

      const shouldResync =
        nextEffective !== prevEffective ||
        (resyncOnDirectionOrSplitChange &&
          (normalized.readingDirection !== prevDirection ||
            normalized.splitSpreadPages !== prevSplitSpreadPages));
      if (shouldResync) {
        resyncCurrentWindow(
          currentPageIndexRef.current,
          nextEffective,
          spreadPageOffsetRef.current,
        );
      }

      if (layoutChanged) {
        resetCameraImmediate(buildRenderSceneFromRefs());
      }
    },
    [
      buildRenderSceneFromRefs,
      normalizeStateForEffectiveSpreadChange,
      resetCameraImmediate,
      resetSplitStepState,
      resyncCurrentWindow,
    ],
  );

  const handleChangeShaderParams = useCallback(
    (next: ShaderCorrectionParams) => {
      modifiedFieldsRef.current.add("shader");
      clearSheetFeedback();
      const normalized = normalizeShaderCorrectionParams(next);
      shaderParamsRef.current = normalized;
      setShaderParams(normalized);
    },
    [clearSheetFeedback],
  );

  const applyReadingDirection = useCallback(
    (nextDirection: ReadingDirection) => {
      if (nextDirection === readingDirectionRef.current) {
        return;
      }
      modifiedFieldsRef.current.add("readingDirection");
      clearSheetFeedback();
      readingDirectionRef.current = nextDirection;
      setReadingDirection(nextDirection);
      resetSplitStepState();
      resetCameraImmediate(buildRenderSceneFromRefs());
    },
    [
      buildRenderSceneFromRefs,
      clearSheetFeedback,
      resetCameraImmediate,
      resetSplitStepState,
    ],
  );

  const applySpreadMode = useCallback(
    (nextMode: SpreadMode) => {
      modifiedFieldsRef.current.add("spreadMode");
      clearSheetFeedback();
      const modeChanged = nextMode !== spreadModeRef.current;
      const prevEffective = effectiveSpreadModeRef.current;
      const nextEffective = resolveEffectiveSpreadMode(
        nextMode,
        viewportSizeRef.current.width,
        viewportSizeRef.current.height,
      );
      spreadModeRef.current = nextMode;
      setSpreadMode(nextMode);
      if (nextEffective !== prevEffective) {
        effectiveSpreadModeRef.current = nextEffective;
        normalizeStateForEffectiveSpreadChange(nextEffective);
        resyncCurrentWindow(
          currentPageIndexRef.current,
          nextEffective,
          spreadPageOffsetRef.current,
        );
      }
      if (modeChanged) {
        resetCameraImmediate(buildRenderSceneFromRefs());
      }
    },
    [
      buildRenderSceneFromRefs,
      clearSheetFeedback,
      normalizeStateForEffectiveSpreadChange,
      resetCameraImmediate,
      resyncCurrentWindow,
    ],
  );

  const handleToggleSplitSpreadPages = useCallback(() => {
    modifiedFieldsRef.current.add("splitSpreadPages");
    clearSheetFeedback();
    const next = !splitSpreadPagesRef.current;
    splitSpreadPagesRef.current = next;
    setSplitSpreadPages(next);
    resetSplitStepState();
    resetCameraImmediate(buildRenderSceneFromRefs());
  }, [
    buildRenderSceneFromRefs,
    clearSheetFeedback,
    resetCameraImmediate,
    resetSplitStepState,
  ]);

  const handleToggleAutoCrop = useCallback(() => {
    modifiedFieldsRef.current.add("autoCrop");
    clearSheetFeedback();
    const next = !autoCropRef.current;
    autoCropRef.current = next;
    setAutoCrop(next);
    resetCameraImmediate(buildRenderSceneFromRefs());
  }, [buildRenderSceneFromRefs, clearSheetFeedback, resetCameraImmediate]);

  const handleResetShaderParams = useCallback(() => {
    modifiedFieldsRef.current.add("shader");
    clearSheetFeedback();
    const next = { ...DEFAULT_SHADER_CORRECTION_PARAMS };
    shaderParamsRef.current = next;
    setShaderParams(next);
  }, [clearSheetFeedback]);

  const persistInputSettings = useCallback(
    (nextInput: ReaderInputSettings) => {
      const normalized = normalizeReaderInputSettings(nextInput);
      inputSettingsRef.current = normalized;
      setInputSettings(normalized);
      setInputSaveStatus("idle");
      setInputSaveStatusMessage(null);

      inputSaveSeqRef.current += 1;
      const saveSeq = inputSaveSeqRef.current;
      const pendingBundlePromise = pendingDefaultBundlePromiseRef.current;

      const executeSave = async (): Promise<void> => {
        try {
          let payloadToSave = normalized;
          if (pendingBundlePromise !== null) {
            const hydratedBundle = await pendingBundlePromise;
            if (!isMountedRef.current || inputSaveSeqRef.current !== saveSeq) {
              return;
            }
            if (hydratedBundle !== null) {
              payloadToSave = mergeHydratedReaderInputSettings(
                normalizeReaderInputSettings(hydratedBundle.input),
                inputSettingsRef.current,
                hasManualTapPresetRef.current,
                hasManualVolumeKeyModeRef.current,
              );
              inputSettingsRef.current = payloadToSave;
              setInputSettings(payloadToSave);
            }
          }
          const saved =
            await readerSettingsRepo.saveInputSettings(payloadToSave);
          cloudBackupScheduler.notifyDataChanged();
          if (!isMountedRef.current || inputSaveSeqRef.current !== saveSeq) {
            return;
          }
          const normalizedSaved = normalizeReaderInputSettings(saved);
          inputSettingsRef.current = normalizedSaved;
          setInputSettings(normalizedSaved);
          setInputSaveStatus("saved");
          setInputSaveStatusMessage("操作設定を保存しました");
        } catch (error: unknown) {
          if (!isMountedRef.current || inputSaveSeqRef.current !== saveSeq) {
            return;
          }
          diagnosticLogger.warn(
            "reader",
            "操作設定の保存に失敗しました",
            formatErrorMessage(error),
          );
          setInputSaveStatus("error");
          setInputSaveStatusMessage("操作設定の保存に失敗しました");
        }
      };

      void executeSave();
    },
    [cloudBackupScheduler, readerSettingsRepo],
  );

  const handleSelectTapPreset = useCallback(
    (preset: TapZonePreset) => {
      hasManualTapPresetRef.current = true;
      persistInputSettings({
        ...inputSettingsRef.current,
        tapPreset: preset,
      });
    },
    [persistInputSettings],
  );

  const handleSelectVolumeKeyPagingMode = useCallback(
    (mode: VolumeKeyPagingMode) => {
      hasManualVolumeKeyModeRef.current = true;
      persistInputSettings({
        ...inputSettingsRef.current,
        volumeKeyPagingMode: mode,
      });
    },
    [persistInputSettings],
  );

  const handleSaveDefaultSettings = useCallback(async () => {
    await runExclusiveSettingsSave(async () => {
      try {
        const saved = await readerSettingsRepo.saveDefaultSettings(
          buildCurrentReaderSettings(),
        );
        cloudBackupScheduler.notifyDataChanged();
        if (!isMountedRef.current) {
          return;
        }
        applySessionReaderSettings(saved, false);
        if (!hasSeriesPresetRef.current) {
          const nextSource = resolveEffectiveReaderSettings({
            isLocal: false,
            seriesPresetJson: null,
            defaultSettings: saved,
          }).source;
          setSettingsSource(nextSource);
        }
        setShaderSaveStatus("saved");
        setSaveStatusMessage(null);
      } catch (error) {
        if (!isMountedRef.current) {
          return;
        }
        diagnosticLogger.warn(
          "reader",
          "表示・画質デフォルト設定の保存に失敗しました",
          formatErrorMessage(error),
        );
        setShaderSaveStatus("error");
        setSaveStatusMessage(null);
      }
    });
  }, [
    applySessionReaderSettings,
    buildCurrentReaderSettings,
    cloudBackupScheduler,
    readerSettingsRepo,
    runExclusiveSettingsSave,
  ]);

  const handleSaveSeriesPreset = useCallback(async () => {
    const seriesId = activeSeriesIdRef.current;
    if (seriesId === null) {
      return;
    }
    await runExclusiveSettingsSave(async () => {
      try {
        const updatedSeries = await seriesRepo.setReaderPreset(
          seriesId,
          buildCurrentReaderSettings(),
        );
        if (!isMountedRef.current) {
          return;
        }
        if (updatedSeries === null) {
          diagnosticLogger.warn(
            "reader",
            "作品別表示設定の保存に失敗しました",
            `series not found: ${seriesId}`,
          );
          setShaderSaveStatus("error");
          setSaveStatusMessage("作品別設定の保存に失敗しました");
          return;
        }
        cloudBackupScheduler.notifyDataChanged();
        hasSeriesPresetRef.current = true;
        setHasSeriesPreset(true);
        setSettingsSource("series");
        setShaderSaveStatus("saved");
        setSaveStatusMessage("作品別設定を保存しました");
      } catch (error) {
        if (!isMountedRef.current) {
          return;
        }
        diagnosticLogger.warn(
          "reader",
          "作品別表示設定の保存に失敗しました",
          formatErrorMessage(error),
        );
        setShaderSaveStatus("error");
        setSaveStatusMessage("作品別設定の保存に失敗しました");
      }
    });
  }, [
    buildCurrentReaderSettings,
    cloudBackupScheduler,
    runExclusiveSettingsSave,
    seriesRepo,
  ]);

  const handleClearSeriesPreset = useCallback(async () => {
    const seriesId = activeSeriesIdRef.current;
    if (seriesId === null || !hasSeriesPresetRef.current) {
      return;
    }
    await runExclusiveSettingsSave(async () => {
      try {
        const updatedSeries = await seriesRepo.setReaderPreset(seriesId, null);
        if (!isMountedRef.current) {
          return;
        }
        if (updatedSeries === null) {
          diagnosticLogger.warn(
            "reader",
            "作品別表示設定の解除に失敗しました",
            `series not found: ${seriesId}`,
          );
          setShaderSaveStatus("error");
          setSaveStatusMessage("作品別設定の解除に失敗しました");
          return;
        }
        cloudBackupScheduler.notifyDataChanged();
        const defaultSettings = await readDefaultSettingsSafely(
          readerSettingsRepo,
          () => isMountedRef.current,
        );
        if (!isMountedRef.current) {
          return;
        }
        const resolved = resolveEffectiveReaderSettings({
          isLocal: false,
          seriesPresetJson: null,
          defaultSettings,
        });
        hasSeriesPresetRef.current = false;
        setHasSeriesPreset(false);
        setSettingsSource(resolved.source);
        applySessionReaderSettings(resolved.settings, false);
        setShaderSaveStatus("saved");
        setSaveStatusMessage("作品別設定を解除しました");
      } catch (error) {
        if (!isMountedRef.current) {
          return;
        }
        diagnosticLogger.warn(
          "reader",
          "作品別表示設定の解除に失敗しました",
          formatErrorMessage(error),
        );
        setShaderSaveStatus("error");
        setSaveStatusMessage("作品別設定の解除に失敗しました");
      }
    });
  }, [
    applySessionReaderSettings,
    cloudBackupScheduler,
    readerSettingsRepo,
    runExclusiveSettingsSave,
    seriesRepo,
  ]);

  useEffect(() => {
    if (!hasActiveReaderTarget || initialSnapshot?.viewportSize !== undefined) {
      return;
    }
    const container = containerRef.current as HTMLDivElement;

    const applyViewportSize = (entry?: ResizeObserverEntry) => {
      const nextSize = readViewportSize(container, entry);
      const prevSize = viewportSizeRef.current;
      if (
        prevSize.width === nextSize.width &&
        prevSize.height === nextSize.height
      ) {
        return;
      }
      viewportSizeRef.current = nextSize;
      setViewportSize(nextSize);

      const prevEffective = effectiveSpreadModeRef.current;
      const nextEffective = resolveEffectiveSpreadMode(
        spreadModeRef.current,
        nextSize.width,
        nextSize.height,
      );
      if (nextEffective !== prevEffective) {
        effectiveSpreadModeRef.current = nextEffective;
        normalizeStateForEffectiveSpreadChange(nextEffective);
        resyncCurrentWindow(
          currentPageIndexRef.current,
          nextEffective,
          spreadPageOffsetRef.current,
        );
      }
      resetCameraImmediate(buildRenderSceneFromRefs());
    };

    applyViewportSize();

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      observer = new ResizeObserver((entries) => {
        applyViewportSize(entries[0]);
      });
      observer.observe(container);
    }

    const handleWindowResize = () => {
      applyViewportSize();
    };
    window.addEventListener("resize", handleWindowResize);

    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", handleWindowResize);
    };
  }, [
    buildRenderSceneFromRefs,
    hasActiveReaderTarget,
    initialSnapshot?.viewportSize,
    normalizeStateForEffectiveSpreadChange,
    resetCameraImmediate,
    resyncCurrentWindow,
  ]);

  useEffect(() => {
    if (!isVolumeRoute && session === null) {
      if (!isClosingRef.current) {
        replace("/");
      }
      return;
    }

    if (initialSnapshot !== undefined) {
      return;
    }

    isClosingRef.current = false;

    if (webglFatalErrorRef.current !== null) {
      isOpeningRef.current = false;
      setIsOpening(false);
      return;
    }

    const openEpoch = epochRef.current + 1;
    epochRef.current = openEpoch;
    let isCancelled = false;
    let createdRuntime: ReaderRuntime | null = null;

    isOpeningRef.current = true;
    setIsOpening(true);
    isTransitioningVolumeRef.current = false;
    archiveErrorRef.current = null;
    setArchiveError(null);
    fallbackSeriesIdRef.current = null;
    setFallbackSeriesId(null);
    isSecretVolumeRef.current = false;
    isShaderSheetOpenRef.current = false;
    setIsShaderSheetOpen(false);
    clearSheetFeedback();
    clearInputFeedback();
    adjacentVolumesRef.current = { prevVolume: null, nextVolume: null };
    setAdjacentVolumes({ prevVolume: null, nextVolume: null });
    setBookmarks([]);
    resetTransientBookmarkAndUndoUi();
    inputSaveSeqRef.current += 1;
    pendingDefaultBundlePromiseRef.current = null;
    hasManualTapPresetRef.current = false;
    hasManualVolumeKeyModeRef.current = false;
    inputSettingsRef.current = DEFAULT_READER_INPUT_SETTINGS;
    setInputSettings(DEFAULT_READER_INPUT_SETTINGS);
    isSavingSettingsRef.current = false;
    setIsSavingSettings(false);
    activeSeriesIdRef.current = null;
    setActiveSeriesId(null);
    hasSeriesPresetRef.current = false;
    setHasSeriesPreset(false);
    setSettingsSource("system");
    modifiedFieldsRef.current = new Set();
    hasManualPresetActionRef.current = false;
    openedFromIndexCacheRef.current = false;
    hasAttemptedCacheRepairRef.current = false;
    readingDirectionRef.current = DEFAULT_READER_SETTINGS.readingDirection;
    setReadingDirection(DEFAULT_READER_SETTINGS.readingDirection);
    spreadModeRef.current = DEFAULT_READER_SETTINGS.spreadMode;
    setSpreadMode(DEFAULT_READER_SETTINGS.spreadMode);
    splitSpreadPagesRef.current = DEFAULT_READER_SETTINGS.splitSpreadPages;
    setSplitSpreadPages(DEFAULT_READER_SETTINGS.splitSpreadPages);
    autoCropRef.current = DEFAULT_READER_SETTINGS.autoCrop;
    setAutoCrop(DEFAULT_READER_SETTINGS.autoCrop);
    shaderParamsRef.current = DEFAULT_READER_SETTINGS.shader;
    setShaderParams(DEFAULT_READER_SETTINGS.shader);
    effectiveSpreadModeRef.current = resolveEffectiveSpreadMode(
      DEFAULT_READER_SETTINGS.spreadMode,
      viewportSizeRef.current.width,
      viewportSizeRef.current.height,
    );
    resetSplitStepState();
    isTempSpreadActiveRef.current = false;
    setIsTempSpreadActive(false);
    clearSpreadHistory();
    knownDimensionsRef.current = new Map();
    setKnownDimensions(new Map());
    updateFramesByPage({});
    spreadPageOffsetRef.current = 0;
    setSpreadPageOffset(0);
    currentPageIndexRef.current = 0;
    setCurrentPageIndex(0);
    totalPagesRef.current = 0;
    setTotalPages(0);

    const startArchiveRuntime = async (activeSource: ActiveReaderSource) => {
      const coordinator = createCoordinatorSession();
      const l1Cache = new L1PageCache({
        onEvictTexture: (evictedPageIndex) => {
          rendererHandleRef.current?.deletePageTexture(evictedPageIndex);
        },
      });
      const runtime: ReaderRuntime = { coordinator, l1Cache, activeSource };
      createdRuntime = runtime;
      runtimeRef.current = runtime;
      l1Cache.setMinActiveEpoch(openEpoch);

      const isCurrentRuntime = () => runtimeRef.current === runtime;
      const isCurrentAttempt = () =>
        isCurrentRuntime() && epochRef.current === openEpoch;

      const applyResolvedSourceSettings = (
        resolved: ResolvedReaderSettings,
        resyncOnDirectionOrSplitChange: boolean,
      ) => {
        hasSeriesPresetRef.current = resolved.hasSeriesPreset;
        setHasSeriesPreset(resolved.hasSeriesPreset);
        setSettingsSource(resolved.source);
        applySessionReaderSettings(
          mergeModifiedReaderSettings(
            resolved.settings,
            buildCurrentReaderSettings(),
            modifiedFieldsRef.current,
          ),
          resyncOnDirectionOrSplitChange,
        );
      };

      const immediateSeriesResolution =
        activeSource.kind === "gdrive"
          ? resolveSourceReaderSettings(activeSource, null)
          : null;
      const immediateSeriesPreset =
        immediateSeriesResolution?.hasSeriesPreset === true
          ? immediateSeriesResolution
          : null;

      if (immediateSeriesPreset !== null && !hasManualPresetActionRef.current) {
        applyResolvedSourceSettings(immediateSeriesPreset, false);
      }

      const defaultBundlePromise =
        activeSource.kind === "gdrive"
          ? activeSource.defaultBundlePromise
          : readDefaultSettingsBundleSafely(
              readerSettingsRepo,
              isCurrentRuntime,
            );
      pendingDefaultBundlePromiseRef.current = defaultBundlePromise;

      void (async () => {
        try {
          const defaultBundle = await defaultBundlePromise;
          if (!isCurrentRuntime()) {
            return;
          }
          if (defaultBundle !== null) {
            const mergedInput = mergeHydratedReaderInputSettings(
              normalizeReaderInputSettings(defaultBundle.input),
              inputSettingsRef.current,
              hasManualTapPresetRef.current,
              hasManualVolumeKeyModeRef.current,
            );
            inputSettingsRef.current = mergedInput;
            setInputSettings(mergedInput);
          }
          if (
            hasManualPresetActionRef.current ||
            immediateSeriesPreset !== null
          ) {
            return;
          }
          applyResolvedSourceSettings(
            resolveSourceReaderSettings(
              activeSource,
              defaultBundle?.settings ?? null,
            ),
            true,
          );
        } finally {
          if (pendingDefaultBundlePromiseRef.current === defaultBundlePromise) {
            pendingDefaultBundlePromiseRef.current = null;
          }
        }
      })();

      const { descriptor } = activeSource;
      try {
        const cachedEntries = await readZipIndexCacheSafely(
          zipIndexCacheRepo,
          descriptor.indexCacheKey,
          isCurrentAttempt,
        );
        if (!isCurrentAttempt()) {
          return;
        }

        const progressPromise = readReadingProgressSafely(
          readingProgressRepo,
          descriptor.progressTargetKey,
          isCurrentAttempt,
        );
        const result = await coordinator.api.openArchive(
          descriptor,
          cachedEntries,
          openEpoch,
        );
        if (!isCurrentAttempt()) {
          return;
        }
        if (result.pageCount <= 0) {
          throw new ZipArchiveError(
            "EMPTY_ARCHIVE",
            "表示できる画像ファイルが見つかりませんでした",
          );
        }

        openedFromIndexCacheRef.current = result.fromIndexCache;

        diagnosticLogger.info(
          "reader",
          result.fromIndexCache
            ? "目次キャッシュからアーカイブを開きました (0RTT)"
            : "Central Directory解析でアーカイブを開きました",
          `${descriptor.indexCacheKey} (pages=${result.pageCount}, fromIndexCache=${String(result.fromIndexCache)})`,
        );

        if (!result.fromIndexCache) {
          persistZipIndexCacheSafely(
            zipIndexCacheRepo,
            descriptor.indexCacheKey,
            result.entries,
          );
        }

        const savedProgress = await progressPromise;
        if (!isCurrentAttempt()) {
          return;
        }

        const consumedIntent =
          activeSource.kind === "gdrive"
            ? useReaderNavigationIntentStore
                .getState()
                .consumeForVolume(activeSource.descriptor.volumeId)
            : null;
        const initialAnchor = resolveInitialReaderAnchor(
          result.pageCount,
          savedProgress,
          consumedIntent,
        );
        undoJumpTargetRef.current = initialAnchor.initialUndoJumpTarget;
        setUndoJumpTarget(initialAnchor.initialUndoJumpTarget);

        applyOpenedArchiveAnchor(
          initialAnchor.initialPageIndex,
          result.pageCount,
          initialAnchor.initialSpreadPageOffset,
        );
        await loadPageWindow(
          runtime,
          initialAnchor.initialPageIndex,
          result.pageCount,
          openEpoch,
          effectiveSpreadModeRef.current,
          initialAnchor.initialSpreadPageOffset,
        );
      } catch (error) {
        if (isAbortError(error) || !isCurrentAttempt()) {
          return;
        }
        const extracted = extractReaderError(error);
        reportArchiveError(
          extracted,
          `${extracted.code}: ${activeSource.logLabel}`,
        );
      }
    };

    if (!isVolumeRoute) {
      const activeSession = session!;
      setDisplayTitle(activeSession.fileName);
      void startArchiveRuntime({
        kind: "local-session",
        descriptor: buildLocalArchiveSource(activeSession),
        displayLabel: activeSession.fileName,
        logLabel: activeSession.fileName,
      });
    } else {
      const targetVolumeId = volumeId!;
      setDisplayTitle("");
      const isPrevalidationActive = () =>
        !isCancelled &&
        epochRef.current === openEpoch &&
        webglFatalErrorRef.current === null;

      void (async () => {
        try {
          const volume = await volumesRepo.getById(targetVolumeId);
          if (!isPrevalidationActive()) {
            return;
          }
          if (volume === null) {
            reportArchiveError(
              {
                code: "VOLUME_NOT_FOUND",
                message: getReaderErrorMessage("VOLUME_NOT_FOUND"),
              },
              `VOLUME_NOT_FOUND: ${targetVolumeId}`,
            );
            return;
          }

          fallbackSeriesIdRef.current = volume.seriesId;
          setFallbackSeriesId(volume.seriesId);

          const roots = await driveSyncRootsRepo.listActive();
          if (!isPrevalidationActive()) {
            return;
          }
          const matchedRoot = roots.find(
            (root) => root.folderId === volume.rootFolderId,
          );
          const isSecretVolume = matchedRoot?.isSecret === 1;
          const isCurrentlySecretVisible =
            useSecretModeStore.getState().isSecretVisible;
          const visibleRootIds = resolveVisibleRootIds(
            roots,
            isCurrentlySecretVisible,
          );
          if (
            volume.isTrashed === 1 ||
            !visibleRootIds.has(volume.rootFolderId)
          ) {
            if (isSecretVolume && !isCurrentlySecretVisible) {
              fallbackSeriesIdRef.current = null;
              setFallbackSeriesId(null);
            }
            reportArchiveError(
              {
                code: "VOLUME_UNAVAILABLE",
                message: getReaderErrorMessage("VOLUME_UNAVAILABLE"),
              },
              `VOLUME_UNAVAILABLE: ${volume.id}`,
            );
            return;
          }

          isSecretVolumeRef.current = isSecretVolume;

          const evictIfSecretHidden = (): boolean => {
            if (
              !isSecretVolume ||
              useSecretModeStore.getState().isSecretVisible
            ) {
              return false;
            }
            isClosingRef.current = true;
            resetTransientBookmarkAndUndoUi();
            useReaderNavigationIntentStore.getState().clearIntent();
            releaseResources();
            useBookshelfUiStateStore.getState().returnToEntrance();
            replace("/");
            return true;
          };

          const authSession =
            googleAuthBridge.getCachedSession() ??
            (await googleAuthBridge.getSession());
          if (!isPrevalidationActive() || evictIfSecretHidden()) {
            return;
          }
          if (authSession === null) {
            reportArchiveError(
              {
                code: "AUTH_REQUIRED",
                message: getReaderErrorMessage("AUTH_REQUIRED"),
              },
              `AUTH_REQUIRED: ${volume.id}`,
            );
            return;
          }

          const defaultBundlePromise = readDefaultSettingsBundleSafely(
            readerSettingsRepo,
            () =>
              createdRuntime !== null
                ? runtimeRef.current === createdRuntime
                : isPrevalidationActive(),
          );
          pendingDefaultBundlePromiseRef.current = defaultBundlePromise;
          const [activeSeries, resolvedAdjacentVolumes, resolvedBookmarks] =
            await Promise.all([
              readActiveSeriesSafely(
                seriesRepo,
                volume.seriesId,
                isPrevalidationActive,
              ),
              readAdjacentVolumesSafely(
                volumesRepo,
                volume.seriesId,
                volume.id,
                visibleRootIds,
                isPrevalidationActive,
              ),
              readVolumeBookmarksSafely(
                bookmarksRepo,
                volume.id,
                isPrevalidationActive,
              ),
            ]);
          if (!isPrevalidationActive() || evictIfSecretHidden()) {
            return;
          }

          adjacentVolumesRef.current = resolvedAdjacentVolumes;
          setAdjacentVolumes(resolvedAdjacentVolumes);
          setBookmarks(resolvedBookmarks);

          const resolvedTitle = formatDriveVolumeTitle(activeSeries, volume);
          setDisplayTitle(resolvedTitle);
          activeSeriesIdRef.current = volume.seriesId;
          setActiveSeriesId(volume.seriesId);

          await startArchiveRuntime({
            kind: "gdrive",
            descriptor: buildDriveArchiveSource(volume),
            seriesId: volume.seriesId,
            seriesPresetJson: activeSeries?.readerPresetJson ?? null,
            defaultBundlePromise,
            displayLabel: resolvedTitle,
            logLabel: isSecretVolume ? `volumeId=${volume.id}` : resolvedTitle,
          });
        } catch (error) {
          if (!isPrevalidationActive()) {
            return;
          }
          const extracted = extractReaderError(error);
          reportArchiveError(extracted, `${extracted.code}: ${targetVolumeId}`);
        }
      })();
    }

    return () => {
      isCancelled = true;
      pendingDefaultBundlePromiseRef.current = null;
      if (createdRuntime !== null && runtimeRef.current === createdRuntime) {
        releaseRuntime(createdRuntime);
      }
    };
  }, [
    isVolumeRoute,
    volumeId,
    session,
    initialSnapshot,
    applyOpenedArchiveAnchor,
    applySessionReaderSettings,
    bookmarksRepo,
    buildCurrentReaderSettings,
    clearInputFeedback,
    clearSheetFeedback,
    clearSpreadHistory,
    createCoordinatorSession,
    zipIndexCacheRepo,
    readingProgressRepo,
    readerSettingsRepo,
    volumesRepo,
    seriesRepo,
    driveSyncRootsRepo,
    googleAuthBridge,
    loadPageWindow,
    releaseResources,
    releaseRuntime,
    replace,
    reportArchiveError,
    resetSplitStepState,
    resetTransientBookmarkAndUndoUi,
    updateFramesByPage,
  ]);

  useEffect(() => {
    if (initialSnapshot !== undefined) {
      return;
    }
    const wasVisible = prevSecretVisibleRef.current;
    prevSecretVisibleRef.current = isSecretVisible;
    if (
      !wasVisible ||
      isSecretVisible ||
      !isSecretVolumeRef.current ||
      isClosingRef.current
    ) {
      return;
    }
    isClosingRef.current = true;
    persistCurrentProgress();
    resetTransientBookmarkAndUndoUi();
    useReaderNavigationIntentStore.getState().clearIntent();
    releaseResources();
    useBookshelfUiStateStore.getState().returnToEntrance();
    replace("/");
  }, [
    initialSnapshot,
    isSecretVisible,
    persistCurrentProgress,
    releaseResources,
    replace,
    resetTransientBookmarkAndUndoUi,
  ]);

  useEffect(() => {
    if (initialSnapshot !== undefined || !hasActiveReaderTarget) {
      return;
    }

    const cleanupIfLeftReaderRoute = () => {
      const windowPath = `${window.location.pathname}${window.location.search}`;
      const matched = matchRoute(windowPath);
      if (
        isTransitioningVolumeRef.current &&
        matched.name === "reader-volume"
      ) {
        return;
      }
      const leftReaderRoute = isVolumeRoute
        ? matched.name !== "reader-volume" || matched.volumeId !== volumeId
        : matched.name !== "reader-local";
      if (leftReaderRoute && !isClosingRef.current) {
        isClosingRef.current = true;
        persistCurrentProgress();
        resetTransientBookmarkAndUndoUi();
        useReaderNavigationIntentStore.getState().clearIntent();
        releaseResources();
        if (!isVolumeRoute) {
          clearSession();
        }
      }
    };

    const handlePopState = () => {
      if (isSavingSettingsRef.current || isSavingBookmarkRef.current) {
        return;
      }
      cleanupIfLeftReaderRoute();
    };

    window.addEventListener("popstate", handlePopState);
    return () => {
      window.removeEventListener("popstate", handlePopState);
      cleanupIfLeftReaderRoute();
    };
  }, [
    clearSession,
    hasActiveReaderTarget,
    initialSnapshot,
    isVolumeRoute,
    persistCurrentProgress,
    releaseResources,
    resetTransientBookmarkAndUndoUi,
    volumeId,
  ]);

  useEffect(() => {
    if (initialSnapshot !== undefined || !hasActiveReaderTarget) {
      return;
    }

    const handlePageHide = () => {
      persistCurrentProgress();
    };
    const handleVisibilityChange = () => {
      if (document.visibilityState === "hidden") {
        persistCurrentProgress();
      }
    };

    window.addEventListener("pagehide", handlePageHide);
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      window.removeEventListener("pagehide", handlePageHide);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [hasActiveReaderTarget, initialSnapshot, persistCurrentProgress]);

  const applyNavigationTransition = useCallback(
    (transition: ReaderNavigationTransition) => {
      const pageChanged =
        transition.nextPageIndex !== currentPageIndexRef.current;
      const tempSpreadChanged =
        transition.nextIsTempSpreadActive !== isTempSpreadActiveRef.current;

      pendingSplitHalfLandingRef.current = transition.pendingSplitHalfLanding;
      splitHalfStepRef.current = transition.nextSplitHalfStep;
      setSplitHalfStep(transition.nextSplitHalfStep);
      isTempSpreadActiveRef.current = transition.nextIsTempSpreadActive;
      setIsTempSpreadActive(transition.nextIsTempSpreadActive);
      currentPageIndexRef.current = transition.nextPageIndex;
      setCurrentPageIndex(transition.nextPageIndex);

      persistCurrentProgress();
      if (pageChanged || tempSpreadChanged) {
        resyncCurrentWindow(
          transition.nextPageIndex,
          effectiveSpreadModeRef.current,
          spreadPageOffsetRef.current,
        );
      }
    },
    [persistCurrentProgress, resyncCurrentWindow],
  );

  const buildNavInputFromRefs = useCallback(
    () => ({
      currentPageIndex: currentPageIndexRef.current,
      totalPages: totalPagesRef.current,
      effectiveSpreadMode: effectiveSpreadModeRef.current,
      isTempSpreadActive: isTempSpreadActiveRef.current,
      spreadPageOffset: spreadPageOffsetRef.current,
      splitSpreadPages: splitSpreadPagesRef.current,
      splitHalfStep: splitHalfStepRef.current,
      knownDimensions: knownDimensionsRef.current,
    }),
    [],
  );

  const resolveNavigationStep = useCallback(
    (action: "next" | "prev"): ReaderNavigationTransition | null => {
      if (!canNavigatePages()) {
        return null;
      }
      const baseInput = buildNavInputFromRefs();
      if (action === "next") {
        return computeNextReaderNavigation(baseInput);
      }
      const peekedAnchor =
        effectiveSpreadModeRef.current === "spread"
          ? spreadHistoryRef.current.at(-1)
          : undefined;
      return computePrevReaderNavigation({
        ...baseInput,
        poppedSpreadAnchor: peekedAnchor,
      });
    },
    [buildNavInputFromRefs, canNavigatePages],
  );

  const applyResolvedNavigation = useCallback(
    (action: "next" | "prev", transition: ReaderNavigationTransition) => {
      if (action === "next") {
        if (transition.pushSpreadHistoryPageIndex !== null) {
          pushSpreadHistory(transition.pushSpreadHistoryPageIndex);
        } else if (effectiveSpreadModeRef.current === "single") {
          clearSpreadHistory();
        }
      } else if (effectiveSpreadModeRef.current === "spread") {
        popSpreadHistory();
      } else {
        clearSpreadHistory();
      }
      applyNavigationTransition(transition);
      applyLiveCamera(DEFAULT_CAMERA_TRANSFORM, buildRenderSceneFromRefs());
    },
    [
      applyLiveCamera,
      applyNavigationTransition,
      buildRenderSceneFromRefs,
      clearSpreadHistory,
      popSpreadHistory,
      pushSpreadHistory,
    ],
  );

  const flushInFlightSlideCommitIfNeeded = useCallback(() => {
    const activeAnim = cameraAnimationRef.current;
    if (activeAnim?.kind === "slide-commit") {
      cancelCameraAnimation();
      applyResolvedNavigation(activeAnim.action, activeAnim.transition);
      return true;
    }
    return false;
  }, [applyResolvedNavigation, cancelCameraAnimation]);

  const startSlideNavigation = useCallback(
    (action: "next" | "prev", startOffsetPx = 0) => {
      const committedInFlight = flushInFlightSlideCommitIfNeeded();
      if (!committedInFlight) {
        cancelCameraAnimation();
      }

      const transition = resolveNavigationStep(action);
      if (transition === null) {
        return;
      }
      if (cameraRef.current.zoom > MIN_ZOOM) {
        resetCameraImmediate();
      }

      const viewportWidth = Math.max(1, viewportSizeRef.current.width);
      const stridePx = computeFilmstripStridePx(viewportWidth);
      const targetOffsetPx =
        getSlideSignForNavigation(action, readingDirectionRef.current) *
        stridePx;
      const durationMs = computeRemainingSlideDurationMs({
        fromOffsetPx: startOffsetPx,
        toOffsetPx: targetOffsetPx,
        viewportWidth,
        prefersReducedMotion: isReducedMotionPreferred(),
      });
      if (durationMs <= 0) {
        applyResolvedNavigation(action, transition);
        return;
      }

      startCameraRafAnimation({
        animState: {
          kind: "slide-commit",
          rafId: 0,
          action,
          transition,
        },
        fromCamera: {
          ...DEFAULT_CAMERA_TRANSFORM,
          slideOffsetPx: startOffsetPx,
        },
        targetCamera: {
          ...DEFAULT_CAMERA_TRANSFORM,
          slideOffsetPx: targetOffsetPx,
        },
        durationMs,
        onComplete: () => {
          applyResolvedNavigation(action, transition);
        },
      });
    },
    [
      applyResolvedNavigation,
      cancelCameraAnimation,
      flushInFlightSlideCommitIfNeeded,
      resetCameraImmediate,
      resolveNavigationStep,
      startCameraRafAnimation,
    ],
  );

  const startSlideCancelAnimation = useCallback(
    (fromOffsetPx: number) => {
      cancelCameraAnimation();
      const durationMs = computeRemainingSlideDurationMs({
        fromOffsetPx,
        toOffsetPx: 0,
        viewportWidth: Math.max(1, viewportSizeRef.current.width),
        prefersReducedMotion: isReducedMotionPreferred(),
      });
      if (durationMs <= 0) {
        applyLiveCamera(DEFAULT_CAMERA_TRANSFORM);
        return;
      }

      startCameraRafAnimation({
        animState: {
          kind: "slide-cancel",
          rafId: 0,
        },
        fromCamera: {
          ...DEFAULT_CAMERA_TRANSFORM,
          slideOffsetPx: fromOffsetPx,
        },
        targetCamera: DEFAULT_CAMERA_TRANSFORM,
        durationMs,
      });
    },
    [applyLiveCamera, cancelCameraAnimation, startCameraRafAnimation],
  );

  const goNextPage = useCallback(() => {
    startSlideNavigation("next");
  }, [startSlideNavigation]);

  const goPrevPage = useCallback(() => {
    startSlideNavigation("prev");
  }, [startSlideNavigation]);

  const handleCycleSpreadMode = useCallback(() => {
    applySpreadMode(NEXT_SPREAD_MODE[spreadModeRef.current]);
  }, [applySpreadMode]);

  const handleToggleSpreadPageOffset = useCallback(() => {
    if (
      !canNavigatePages() ||
      totalPagesRef.current <= 1 ||
      (effectiveSpreadModeRef.current === "single" &&
        !isTempSpreadActiveRef.current)
    ) {
      return;
    }
    const nextOffset: SpreadPageOffset =
      spreadPageOffsetRef.current === 0 ? 1 : 0;
    const nextAnchor = computeShiftedAnchorOnOffsetToggle(
      currentPageIndexRef.current,
      nextOffset,
      totalPagesRef.current,
      isTempSpreadActiveRef.current,
    );
    clearSpreadHistory();
    resetSplitStepState();
    spreadPageOffsetRef.current = nextOffset;
    setSpreadPageOffset(nextOffset);
    currentPageIndexRef.current = nextAnchor;
    setCurrentPageIndex(nextAnchor);
    persistCurrentProgress();
    resyncCurrentWindow(nextAnchor, effectiveSpreadModeRef.current, nextOffset);
    resetCameraImmediate(buildRenderSceneFromRefs());
  }, [
    buildRenderSceneFromRefs,
    canNavigatePages,
    clearSpreadHistory,
    persistCurrentProgress,
    resetCameraImmediate,
    resetSplitStepState,
    resyncCurrentWindow,
  ]);

  const handleCommitSeek = useCallback(
    (targetIndex: number) => {
      if (!canNavigatePages()) {
        return;
      }
      const clamped = clampReaderPageIndex(targetIndex, totalPagesRef.current);
      if (clamped !== currentPageIndexRef.current) {
        const nextUndoTarget: UndoJumpTarget = {
          pageIndex: currentPageIndexRef.current,
          spreadPageOffset: spreadPageOffsetRef.current,
          splitHalfStep: splitHalfStepRef.current,
        };
        undoJumpTargetRef.current = nextUndoTarget;
        setUndoJumpTarget(nextUndoTarget);
      }
      clearSpreadHistory();
      applyNavigationTransition({
        nextPageIndex: clamped,
        nextSplitHalfStep: 0,
        pendingSplitHalfLanding: null,
        nextIsTempSpreadActive: false,
        pushSpreadHistoryPageIndex: null,
      });
      resetCameraImmediate(buildRenderSceneFromRefs());
    },
    [
      applyNavigationTransition,
      buildRenderSceneFromRefs,
      canNavigatePages,
      clearSpreadHistory,
      resetCameraImmediate,
    ],
  );

  const handleUndoJump = useCallback(() => {
    const target = undoJumpTargetRef.current;
    if (target === null || !canNavigatePages()) {
      return;
    }
    const total = totalPagesRef.current;
    const restoredPage = clampReaderPageIndex(target.pageIndex, total);
    const restoredOffset: SpreadPageOffset =
      total > 1 ? target.spreadPageOffset : 0;
    const pageOrOffsetOrTempChanged =
      restoredPage !== currentPageIndexRef.current ||
      restoredOffset !== spreadPageOffsetRef.current ||
      isTempSpreadActiveRef.current;
    const splitActiveAtTarget = isSplitActiveForPage({
      pageIndex: restoredPage,
      totalPages: total,
      effectiveSpreadMode: effectiveSpreadModeRef.current,
      splitSpreadPages: splitSpreadPagesRef.current,
      isTempSpreadActive: false,
      knownDimensions: knownDimensionsRef.current,
    });
    const restoredSplitStep: SplitHalfStep = splitActiveAtTarget
      ? target.splitHalfStep
      : 0;

    clearSpreadHistory();
    pendingSplitHalfLandingRef.current = null;
    splitHalfStepRef.current = restoredSplitStep;
    setSplitHalfStep(restoredSplitStep);
    isTempSpreadActiveRef.current = false;
    setIsTempSpreadActive(false);
    spreadPageOffsetRef.current = restoredOffset;
    setSpreadPageOffset(restoredOffset);
    currentPageIndexRef.current = restoredPage;
    setCurrentPageIndex(restoredPage);
    undoJumpTargetRef.current = null;
    setUndoJumpTarget(null);
    persistCurrentProgress();
    if (pageOrOffsetOrTempChanged) {
      resyncCurrentWindow(
        restoredPage,
        effectiveSpreadModeRef.current,
        restoredOffset,
      );
    }
    resetCameraImmediate(buildRenderSceneFromRefs());
  }, [
    buildRenderSceneFromRefs,
    canNavigatePages,
    clearSpreadHistory,
    persistCurrentProgress,
    resetCameraImmediate,
    resyncCurrentWindow,
  ]);

  const handleNavigateVolume = useCallback(
    (direction: "next" | "prev") => {
      if (
        initialSnapshot !== undefined ||
        volumeId === null ||
        !canNavigatePages() ||
        isClosingRef.current ||
        isSavingSettingsRef.current ||
        isSavingBookmarkRef.current ||
        isTransitioningVolumeRef.current
      ) {
        return;
      }
      const target =
        direction === "next"
          ? adjacentVolumesRef.current.nextVolume
          : adjacentVolumesRef.current.prevVolume;
      if (target === null) {
        return;
      }
      isTransitioningVolumeRef.current = true;
      bookmarkMutationSeqRef.current += 1;
      setIsHudOpen(false);
      isShaderSheetOpenRef.current = false;
      setIsShaderSheetOpen(false);
      resetTransientBookmarkAndUndoUi();
      persistCurrentProgress();
      releaseResources();
      useReaderNavigationIntentStore.getState().setIntent({
        targetVolumeId: target.id,
        kind: direction === "next" ? "tr06-next" : "tr06-prev",
      });
      navigate(buildReaderVolumePath(target.id), {
        replace: true,
        preserveReaderOrigin: true,
      });
    },
    [
      canNavigatePages,
      initialSnapshot,
      navigate,
      persistCurrentProgress,
      releaseResources,
      resetTransientBookmarkAndUndoUi,
      volumeId,
    ],
  );

  const handleNavigatePrevVolume = useCallback(() => {
    handleNavigateVolume("prev");
  }, [handleNavigateVolume]);

  const handleNavigateNextVolume = useCallback(() => {
    handleNavigateVolume("next");
  }, [handleNavigateVolume]);

  const runExclusiveBookmarkMutation = useCallback(
    async (
      deletingId: string | null,
      fallbackErrorMessage: string,
      execute: (
        targetVolumeId: string,
        isMutationActive: () => boolean,
      ) => Promise<void>,
      formatDetail: (targetVolumeId: string) => string,
    ): Promise<void> => {
      if (
        volumeId === null ||
        isSavingBookmarkRef.current ||
        isClosingRef.current ||
        isTransitioningVolumeRef.current
      ) {
        return;
      }
      const targetVolumeId = volumeId;
      const mutationSeq = bookmarkMutationSeqRef.current + 1;
      bookmarkMutationSeqRef.current = mutationSeq;
      const isMutationActive = () =>
        isMountedRef.current &&
        bookmarkMutationSeqRef.current === mutationSeq &&
        !isClosingRef.current &&
        !isTransitioningVolumeRef.current;

      isSavingBookmarkRef.current = true;
      setIsSavingBookmark(true);
      setDeletingBookmarkId(deletingId);
      clearBookmarkFeedback();
      try {
        await execute(targetVolumeId, isMutationActive);
      } catch (mutationError) {
        if (!isMutationActive()) {
          return;
        }
        diagnosticLogger.warn(
          "reader",
          fallbackErrorMessage,
          `${formatDetail(targetVolumeId)}: ${formatErrorMessage(mutationError)}`,
        );
        setBookmarkErrorMessage(fallbackErrorMessage);
      } finally {
        if (
          isMountedRef.current &&
          bookmarkMutationSeqRef.current === mutationSeq
        ) {
          isSavingBookmarkRef.current = false;
          setIsSavingBookmark(false);
          setDeletingBookmarkId(null);
        }
      }
    },
    [clearBookmarkFeedback, volumeId],
  );

  const handleSaveBookmark = useCallback(
    async (note: string) => {
      const targetPageIndex = currentPageIndexRef.current;
      await runExclusiveBookmarkMutation(
        null,
        "しおりの保存に失敗しました",
        async (targetVolumeId, isMutationActive) => {
          const saved = await bookmarksRepo.upsertBookmark({
            volumeId: targetVolumeId,
            pageIndex: targetPageIndex,
            note,
          });
          cloudBackupScheduler.notifyDataChanged();
          if (!isMutationActive()) {
            return;
          }
          setBookmarks((prev) => upsertSortedBookmark(prev, saved));
          setBookmarkStatusMessage("しおりを保存しました");
        },
        (targetVolumeId) =>
          `volumeId=${targetVolumeId} (page=${targetPageIndex})`,
      );
    },
    [bookmarksRepo, cloudBackupScheduler, runExclusiveBookmarkMutation],
  );

  const handleDeleteBookmark = useCallback(
    async (bookmarkId: string) => {
      await runExclusiveBookmarkMutation(
        bookmarkId,
        "しおりの削除に失敗しました",
        async (_targetVolumeId, isMutationActive) => {
          await bookmarksRepo.softDeleteBookmark(bookmarkId);
          cloudBackupScheduler.notifyDataChanged();
          if (!isMutationActive()) {
            return;
          }
          setBookmarks((prev) => prev.filter((item) => item.id !== bookmarkId));
          setBookmarkStatusMessage("しおりを削除しました");
        },
        (targetVolumeId) => `volumeId=${targetVolumeId}`,
      );
    },
    [bookmarksRepo, cloudBackupScheduler, runExclusiveBookmarkMutation],
  );

  const handleJumpToBookmark = useCallback(
    (targetPageIndex: number) => {
      if (isSavingBookmarkRef.current || !canNavigatePages()) {
        return;
      }
      const clamped = clampReaderPageIndex(
        targetPageIndex,
        totalPagesRef.current,
      );
      if (clamped !== currentPageIndexRef.current) {
        const nextUndoTarget: UndoJumpTarget = {
          pageIndex: currentPageIndexRef.current,
          spreadPageOffset: spreadPageOffsetRef.current,
          splitHalfStep: splitHalfStepRef.current,
        };
        undoJumpTargetRef.current = nextUndoTarget;
        setUndoJumpTarget(nextUndoTarget);
        clearSpreadHistory();
        applyNavigationTransition({
          nextPageIndex: clamped,
          nextSplitHalfStep: 0,
          pendingSplitHalfLanding: null,
          nextIsTempSpreadActive: false,
          pushSpreadHistoryPageIndex: null,
        });
        resetCameraImmediate(buildRenderSceneFromRefs());
      }
      isBookmarkSheetOpenRef.current = false;
      setIsBookmarkSheetOpen(false);
      clearBookmarkFeedback();
    },
    [
      applyNavigationTransition,
      buildRenderSceneFromRefs,
      canNavigatePages,
      clearBookmarkFeedback,
      clearSpreadHistory,
      resetCameraImmediate,
    ],
  );

  const handleDismissNextVolumeBar = useCallback(() => {
    setIsNextVolumeBarDismissed(true);
  }, []);

  const handleToggleReadingDirection = useCallback(() => {
    applyReadingDirection(
      readingDirectionRef.current === "rtl" ? "ltr" : "rtl",
    );
  }, [applyReadingDirection]);

  const handleResetZoomFromPill = useCallback(() => {
    clearPendingTapTimer();
    startZoomAnimation(DEFAULT_CAMERA_TRANSFORM, true);
  }, [clearPendingTapTimer, startZoomAnimation]);

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      const action = resolveDirectionActionForKey(
        event.key,
        readingDirectionRef.current,
      );
      if (action === "close") {
        event.preventDefault();
        handleExitRequest();
        return;
      }
      if (action === "next" || action === "prev") {
        if (
          event.target instanceof HTMLInputElement ||
          event.target instanceof HTMLTextAreaElement ||
          isShaderSheetOpenRef.current ||
          isBookmarkSheetOpenRef.current
        ) {
          return;
        }
        event.preventDefault();
        if (action === "next") {
          goNextPage();
        } else {
          goPrevPage();
        }
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [goNextPage, goPrevPage, handleExitRequest]);

  useEffect(() => {
    if (initialSnapshot !== undefined) {
      return;
    }
    const syncForegroundState = () => {
      const nextForeground =
        isAppActiveRef.current && document.visibilityState !== "hidden";
      isAppForegroundRef.current = nextForeground;
      setIsAppForeground(nextForeground);
    };
    syncForegroundState();
    const unsubscribeAppState = appBridge.addAppStateChangeListener((event) => {
      isAppActiveRef.current = event.isActive;
      syncForegroundState();
    });
    const handleVisibilityChange = () => {
      syncForegroundState();
    };
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      unsubscribeAppState();
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, [appBridge, initialSnapshot]);

  const hasFatalError = webglFatalError !== null || archiveError !== null;
  const shouldCaptureVolumeKeys =
    initialSnapshot === undefined &&
    hasActiveReaderTarget &&
    !hasFatalError &&
    totalPages > 0 &&
    !isOpening &&
    !isShaderSheetOpen &&
    !isBookmarkSheetOpen &&
    isAppForeground &&
    inputSettings.volumeKeyPagingMode !== "off";

  useEffect(() => {
    if (initialSnapshot !== undefined) {
      return;
    }
    return volumeKeyBridge.addListener((direction) => {
      if (
        isClosingRef.current ||
        isShaderSheetOpenRef.current ||
        isBookmarkSheetOpenRef.current ||
        !isAppForegroundRef.current ||
        !canNavigatePages()
      ) {
        return;
      }
      const action = resolveVolumeKeyNavigationAction(
        direction,
        inputSettingsRef.current.volumeKeyPagingMode,
      );
      if (action === null) {
        return;
      }
      if (action === "next") {
        goNextPage();
        return;
      }
      goPrevPage();
    });
  }, [
    canNavigatePages,
    goNextPage,
    goPrevPage,
    initialSnapshot,
    volumeKeyBridge,
  ]);

  useEffect(() => {
    if (initialSnapshot !== undefined) {
      return;
    }
    void volumeKeyBridge
      .setCaptureEnabled(shouldCaptureVolumeKeys)
      .catch(() => {});
    return () => {
      void volumeKeyBridge.setCaptureEnabled(false).catch(() => {});
    };
  }, [initialSnapshot, shouldCaptureVolumeKeys, volumeKeyBridge]);

  const executeConfirmedSingleTap = useCallback(
    (clientX: number, clientY: number, rect: DOMRect) => {
      if (isSurfaceGestureBlocked()) {
        return;
      }
      if (cameraRef.current.zoom > MIN_ZOOM) {
        setIsHudOpen((prev) => !prev);
        return;
      }
      const xRatio = resolveAxisTapRatio(clientX, rect.left, rect.width);
      const yRatio = resolveAxisTapRatio(clientY, rect.top, rect.height);
      const action = resolveTapZoneActionFromNormalizedPoint(xRatio, yRatio, {
        readingDirection: readingDirectionRef.current,
        effectiveSpreadMode: effectiveSpreadModeRef.current,
        input: inputSettingsRef.current,
      });
      if (action === "next") {
        startSlideNavigation("next");
        return;
      }
      if (action === "prev") {
        startSlideNavigation("prev");
        return;
      }
      if (action === "next-volume") {
        handleNavigateVolume("next");
        return;
      }
      if (action === "prev-volume") {
        handleNavigateVolume("prev");
        return;
      }
      if (action === "toggle-temp-spread") {
        if (!canNavigatePages()) {
          return;
        }
        const nextTempSpread = !isTempSpreadActiveRef.current;
        isTempSpreadActiveRef.current = nextTempSpread;
        setIsTempSpreadActive(nextTempSpread);
        resyncCurrentWindow(
          currentPageIndexRef.current,
          effectiveSpreadModeRef.current,
          spreadPageOffsetRef.current,
        );
        return;
      }
      if (action === "toggle-hud") {
        setIsHudOpen((prev) => !prev);
      }
    },
    [
      canNavigatePages,
      handleNavigateVolume,
      isSurfaceGestureBlocked,
      resyncCurrentWindow,
      startSlideNavigation,
    ],
  );

  const executeDoubleTapZoom = useCallback(
    (clientX: number, clientY: number, rect: DOMRect) => {
      setIsHudOpen(false);
      if (cameraRef.current.zoom > MIN_ZOOM) {
        startZoomAnimation(DEFAULT_CAMERA_TRANSFORM, true);
        return;
      }
      const viewport = resolveSurfaceViewportDimensions(
        rect,
        viewportSizeRef.current,
      );
      const contentBounds = computeSlotsContentBounds(
        renderSlotsRef.current,
        viewport.width,
        viewport.height,
        autoCropRef.current,
      );
      const targetCamera = computeZoomAroundFocalPoint({
        current: cameraRef.current,
        nextZoom: DOUBLE_TAP_ZOOM,
        focalX: clientX - rect.left,
        focalY: clientY - rect.top,
        viewportWidth: viewport.width,
        viewportHeight: viewport.height,
        contentBounds,
      });
      startZoomAnimation(targetCamera, false);
    },
    [startZoomAnimation],
  );

  const handleTapCandidate = useCallback(
    (clientX: number, clientY: number, rect: DOMRect) => {
      const now = performance.now();
      const pending = pendingTapRef.current;
      if (pending !== null) {
        window.clearTimeout(pending.timerId);
        pendingTapRef.current = null;
        if (
          isWithinDoubleTapThreshold(
            { x: pending.x, y: pending.y, timeMs: pending.timeMs },
            { x: clientX, y: clientY, timeMs: now },
          )
        ) {
          executeDoubleTapZoom(clientX, clientY, rect);
          return;
        }
        executeConfirmedSingleTap(pending.x, pending.y, pending.rect);
      }

      const timerId = window.setTimeout(() => {
        pendingTapRef.current = null;
        executeConfirmedSingleTap(clientX, clientY, rect);
      }, DOUBLE_TAP_DELAY_MS);
      pendingTapRef.current = {
        x: clientX,
        y: clientY,
        timeMs: now,
        rect,
        timerId,
      };
    },
    [executeConfirmedSingleTap, executeDoubleTapZoom],
  );

  const handlePointerDown = useCallback(
    (event: PointerEvent<HTMLDivElement>) => {
      suppressClickDeadlineRef.current = null;
      if (isSurfaceGestureBlocked()) {
        return;
      }
      try {
        event.currentTarget.setPointerCapture?.(event.pointerId);
      } catch {
        // 合成ポインターイベントや JSDOM 環境では setPointerCapture が失敗する場合がある
      }

      const g = gestureRef.current;
      g.activePointers.set(event.pointerId, {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        x: event.clientX,
        y: event.clientY,
      });

      if (g.activePointers.size >= 2) {
        clearPendingTapTimer();
        cancelCameraAnimation();
        if (cameraRef.current.slideOffsetPx !== 0) {
          applyLiveCamera({ ...cameraRef.current, slideOffsetPx: 0 });
        }
        setIsHudOpen(false);
        g.mode = "pinch";
        g.ignoreUntilAllPointersUp = false;
        g.panOrigin = null;
        const [p1, p2] = Array.from(g.activePointers.values());
        g.pinchState = {
          prevMidX: (p1.x + p2.x) / 2,
          prevMidY: (p1.y + p2.y) / 2,
          prevDistance: Math.hypot(p2.x - p1.x, p2.y - p1.y),
        };
        return;
      }

      if (cameraAnimationRef.current?.kind === "slide-cancel") {
        cancelCameraAnimation();
      }
      g.mode = "pending";
      g.panOrigin = null;
      g.pinchState = null;
      g.slideSamples = [{ x: event.clientX, timeMs: performance.now() }];
    },
    [
      applyLiveCamera,
      cancelCameraAnimation,
      clearPendingTapTimer,
      isSurfaceGestureBlocked,
    ],
  );

  const handlePointerMove = useCallback(
    (event: PointerEvent<HTMLDivElement>) => {
      const g = gestureRef.current;
      const tracked = g.activePointers.get(event.pointerId);
      if (tracked === undefined || isSurfaceGestureBlocked()) {
        return;
      }

      const updated: ActivePointerPoint = {
        ...tracked,
        x: event.clientX,
        y: event.clientY,
      };
      g.activePointers.set(event.pointerId, updated);

      if (g.ignoreUntilAllPointersUp || g.mode === "vertical-ignore") {
        return;
      }

      if (g.mode === "pinch") {
        const [p1, p2] = Array.from(g.activePointers.values());
        const prev = g.pinchState!;
        const currMidX = (p1.x + p2.x) / 2;
        const currMidY = (p1.y + p2.y) / 2;
        const currDist = Math.hypot(p2.x - p1.x, p2.y - p1.y);
        if (prev.prevDistance > 0 && currDist > 0) {
          const rect = event.currentTarget.getBoundingClientRect();
          const viewport = resolveSurfaceViewportDimensions(
            rect,
            viewportSizeRef.current,
          );
          const nextZoom =
            cameraRef.current.zoom * (currDist / prev.prevDistance);
          const contentBounds = computeSlotsContentBounds(
            renderSlotsRef.current,
            viewport.width,
            viewport.height,
            autoCropRef.current,
          );
          const nextCamera = computeZoomAroundFocalPoint({
            current: cameraRef.current,
            nextZoom,
            focalX: prev.prevMidX - rect.left,
            focalY: prev.prevMidY - rect.top,
            targetFocalX: currMidX - rect.left,
            targetFocalY: currMidY - rect.top,
            viewportWidth: viewport.width,
            viewportHeight: viewport.height,
            contentBounds,
          });
          applyLiveCamera(nextCamera);
        }
        g.pinchState = {
          prevMidX: currMidX,
          prevMidY: currMidY,
          prevDistance: currDist,
        };
        return;
      }

      const dx = event.clientX - updated.startX;
      const dy = event.clientY - updated.startY;
      if (g.mode === "pending") {
        if (cameraRef.current.zoom > MIN_ZOOM) {
          if (Math.hypot(dx, dy) > PAN_DRAG_START_SLOP_PX) {
            clearPendingTapTimer();
            cancelCameraAnimation();
            setIsHudOpen(false);
            g.mode = "pan";
            g.panOrigin = {
              x: updated.startX,
              y: updated.startY,
              panX: cameraRef.current.panX,
              panY: cameraRef.current.panY,
            };
          } else {
            return;
          }
        } else {
          if (
            Math.abs(dy) > SLIDE_DRAG_START_SLOP_PX &&
            Math.abs(dy) >= Math.abs(dx)
          ) {
            clearPendingTapTimer();
            g.mode = "vertical-ignore";
            return;
          }
          if (
            Math.abs(dx) > SLIDE_DRAG_START_SLOP_PX &&
            Math.abs(dx) > Math.abs(dy)
          ) {
            clearPendingTapTimer();
            if (!flushInFlightSlideCommitIfNeeded()) {
              cancelCameraAnimation();
            }
            setIsHudOpen(false);
            g.mode = "slide";
          } else {
            return;
          }
        }
      }

      if (g.mode === "pan") {
        const origin = g.panOrigin!;
        const rect = event.currentTarget.getBoundingClientRect();
        const viewport = resolveSurfaceViewportDimensions(
          rect,
          viewportSizeRef.current,
        );
        const contentBounds = computeSlotsContentBounds(
          renderSlotsRef.current,
          viewport.width,
          viewport.height,
          autoCropRef.current,
        );
        const clamped = clampPanToContentBounds(
          origin.panX + (event.clientX - origin.x),
          origin.panY + (event.clientY - origin.y),
          cameraRef.current.zoom,
          contentBounds,
          viewport.width,
          viewport.height,
        );
        applyLiveCamera({
          ...cameraRef.current,
          panX: clamped.panX,
          panY: clamped.panY,
          slideOffsetPx: 0,
        });
        return;
      }

      const now = performance.now();
      pushVelocitySample(g.slideSamples, event.clientX, now);
      const rect = event.currentTarget.getBoundingClientRect();
      const viewport = resolveSurfaceViewportDimensions(
        rect,
        viewportSizeRef.current,
      );
      const navInput = buildNavInputFromRefs();
      const offsetPx = computeDragSlideOffsetPx({
        rawDeltaX: dx,
        readingDirection: readingDirectionRef.current,
        canNavigatePrev: canNavigatePrevPage(navInput),
        canNavigateNext: canNavigateNextPage(navInput),
        viewportWidth: viewport.width,
      });
      applyLiveCamera({ ...DEFAULT_CAMERA_TRANSFORM, slideOffsetPx: offsetPx });
    },
    [
      applyLiveCamera,
      buildNavInputFromRefs,
      cancelCameraAnimation,
      clearPendingTapTimer,
      flushInFlightSlideCommitIfNeeded,
      isSurfaceGestureBlocked,
    ],
  );

  const finishPointerGesture = useCallback(
    (event: PointerEvent<HTMLDivElement>, isCancel: boolean) => {
      const g = gestureRef.current;
      const tracked = g.activePointers.get(event.pointerId);
      if (tracked === undefined) {
        return;
      }
      g.activePointers.delete(event.pointerId);

      if (!isCancel) {
        suppressClickDeadlineRef.current = performance.now() + 50;
      }

      if (g.mode === "pinch") {
        if (g.activePointers.size < 2) {
          g.pinchState = null;
          if (shouldSnapPinchZoomToOne(cameraRef.current.zoom)) {
            startZoomAnimation(DEFAULT_CAMERA_TRANSFORM, true);
          }
          g.ignoreUntilAllPointersUp = g.activePointers.size > 0;
          g.mode = "idle";
        }
        return;
      }

      if (g.ignoreUntilAllPointersUp) {
        g.ignoreUntilAllPointersUp = false;
        g.mode = "idle";
        return;
      }

      const previousMode = g.mode;
      g.mode = "idle";
      g.panOrigin = null;

      if (isCancel) {
        if (previousMode === "slide") {
          startSlideCancelAnimation(cameraRef.current.slideOffsetPx);
        }
        return;
      }

      if (previousMode === "vertical-ignore" || previousMode === "pan") {
        return;
      }

      if (previousMode === "slide") {
        const now = performance.now();
        pushVelocitySample(g.slideSamples, event.clientX, now);
        const first = g.slideSamples[0];
        const last = g.slideSamples[g.slideSamples.length - 1];
        const dt = last.timeMs - first.timeMs;
        const velocityPxPerMs = dt > 0 ? (last.x - first.x) / dt : 0;
        const rect = event.currentTarget.getBoundingClientRect();
        const viewport = resolveSurfaceViewportDimensions(
          rect,
          viewportSizeRef.current,
        );
        const navInput = buildNavInputFromRefs();
        const decision = evaluateSlideRelease({
          rawDeltaX: event.clientX - tracked.startX,
          velocityPxPerMs,
          viewportWidth: viewport.width,
          readingDirection: readingDirectionRef.current,
          canNavigatePrev: canNavigatePrevPage(navInput),
          canNavigateNext: canNavigateNextPage(navInput),
        });
        if (decision.commit) {
          startSlideNavigation(
            decision.action,
            cameraRef.current.slideOffsetPx,
          );
        } else {
          startSlideCancelAnimation(cameraRef.current.slideOffsetPx);
        }
        return;
      }

      const dx = event.clientX - tracked.startX;
      const dy = event.clientY - tracked.startY;
      if (cameraRef.current.zoom <= MIN_ZOOM) {
        if (
          Math.abs(dy) > SLIDE_DRAG_START_SLOP_PX &&
          Math.abs(dy) >= Math.abs(dx)
        ) {
          return;
        }
        if (
          Math.abs(dx) >= SLIDE_FLICK_MIN_DISTANCE_PX &&
          Math.abs(dx) > Math.abs(dy)
        ) {
          clearPendingTapTimer();
          setIsHudOpen(false);
          startSlideNavigation(
            resolveNavigationDirectionForDragX(
              dx,
              readingDirectionRef.current,
            )!,
          );
          return;
        }
      }

      handleTapCandidate(
        event.clientX,
        event.clientY,
        event.currentTarget.getBoundingClientRect(),
      );
    },
    [
      buildNavInputFromRefs,
      clearPendingTapTimer,
      handleTapCandidate,
      startSlideCancelAnimation,
      startSlideNavigation,
      startZoomAnimation,
    ],
  );

  const handlePointerUp = useCallback(
    (event: PointerEvent<HTMLDivElement>) => {
      finishPointerGesture(event, false);
    },
    [finishPointerGesture],
  );

  const handlePointerCancel = useCallback(
    (event: PointerEvent<HTMLDivElement>) => {
      finishPointerGesture(event, true);
    },
    [finishPointerGesture],
  );

  const handleClick = useCallback(
    (event: MouseEvent<HTMLDivElement>) => {
      const deadline = suppressClickDeadlineRef.current;
      suppressClickDeadlineRef.current = null;
      if (deadline !== null && performance.now() <= deadline) {
        return;
      }
      if (isSurfaceGestureBlocked()) {
        return;
      }
      handleTapCandidate(
        event.clientX,
        event.clientY,
        event.currentTarget.getBoundingClientRect(),
      );
    },
    [handleTapCandidate, isSurfaceGestureBlocked],
  );

  useEffect(() => {
    const surface = surfaceRef.current;
    if (!hasActiveReaderTarget || surface === null) {
      return;
    }

    const handleNativeWheel = (event: WheelEvent) => {
      if (
        !event.ctrlKey ||
        isSurfaceGestureBlocked() ||
        isInteractiveOverlayTarget(event.target)
      ) {
        return;
      }
      event.preventDefault();
      clearPendingTapTimer();
      cancelCameraAnimation();
      setIsHudOpen(false);

      const current = cameraRef.current;
      const nextZoom = computeWheelNextZoom(current.zoom, event.deltaY);
      const rect = surface.getBoundingClientRect();
      const viewport = resolveSurfaceViewportDimensions(
        rect,
        viewportSizeRef.current,
      );
      const contentBounds = computeSlotsContentBounds(
        renderSlotsRef.current,
        viewport.width,
        viewport.height,
        autoCropRef.current,
      );
      const nextCamera = computeZoomAroundFocalPoint({
        current,
        nextZoom,
        focalX: event.clientX - rect.left,
        focalY: event.clientY - rect.top,
        viewportWidth: viewport.width,
        viewportHeight: viewport.height,
        contentBounds,
      });
      applyLiveCamera(nextCamera);
    };

    surface.addEventListener("wheel", handleNativeWheel, { passive: false });
    return () => {
      surface.removeEventListener("wheel", handleNativeWheel);
    };
  }, [
    applyLiveCamera,
    cancelCameraAnimation,
    clearPendingTapTimer,
    hasActiveReaderTarget,
    isSecretVisible,
    isSurfaceGestureBlocked,
  ]);

  const handleRendererReady = useCallback(
    (handle: ReaderCanvasHandle | null) => {
      rendererHandleRef.current = handle;
    },
    [],
  );

  const handleWebGLFatalError = useCallback(
    (code: WebGLFatalErrorCode, message: string) => {
      const errorState: ExtractedReaderError = {
        code,
        message: getReaderErrorMessage(code),
      };
      diagnosticLogger.error(
        "reader",
        errorState.message,
        `${code}: ${message}`,
      );
      webglFatalErrorRef.current = errorState;
      setWebglFatalError(errorState);
      isOpeningRef.current = false;
      setIsOpening(false);
      setIsHudOpen(false);
      isShaderSheetOpenRef.current = false;
      setIsShaderSheetOpen(false);
      resetTransientBookmarkAndUndoUi();
      useReaderNavigationIntentStore.getState().clearIntent();
      pendingDefaultBundlePromiseRef.current = null;
      const runtime = runtimeRef.current;
      if (runtime !== null) {
        releaseRuntime(runtime);
      }
    },
    [releaseRuntime, resetTransientBookmarkAndUndoUi],
  );

  const navDisabledInput = {
    currentPageIndex,
    totalPages,
    effectiveSpreadMode,
    isTempSpreadActive,
    spreadPageOffset,
    splitSpreadPages,
    splitHalfStep,
    knownDimensions,
  };
  const isPrevDisabled = !canNavigatePrevPage(navDisabledInput);
  const isNextDisabled = !canNavigateNextPage(navDisabledInput);
  const isAtLastPage = totalPages > 0 && isNextDisabled;

  useEffect(() => {
    if (!isAtLastPage) {
      setIsNextVolumeBarDismissed(false);
    }
  }, [isAtLastPage]);

  if (!hasActiveReaderTarget) {
    return null;
  }

  if (
    initialSnapshot === undefined &&
    !isSecretVisible &&
    isSecretVolumeRef.current
  ) {
    return (
      <div data-testid="reader-page" className="h-screen w-screen bg-black" />
    );
  }

  const slotLayout = computeViewportSlotLayout({
    currentPageIndex,
    totalPages,
    effectiveSpreadMode,
    isTempSpreadActive,
    readingDirection,
    spreadPageOffset,
    splitSpreadPages,
    splitHalfStep,
    knownDimensions,
  });
  const renderSlots: RenderSlotFrame[] = slotLayout.slots.map((slot) => ({
    slot,
    frame: framesByPage[slot.pageIndex] ?? null,
  }));
  renderSlotsRef.current = renderSlots;

  const adjacentLayout = computeAdjacentViewportSlots({
    currentPageIndex,
    totalPages,
    effectiveSpreadMode,
    readingDirection,
    spreadPageOffset,
    knownDimensions,
    isTempSpreadActive,
    splitSpreadPages,
    splitHalfStep,
    peekedSpreadAnchor,
  });
  const leftNeighborSlotFrames: RenderSlotFrame[] =
    adjacentLayout.leftNeighborSlots.map((slot) => ({
      slot,
      frame: framesByPage[slot.pageIndex] ?? null,
    }));
  const rightNeighborSlotFrames: RenderSlotFrame[] =
    adjacentLayout.rightNeighborSlots.map((slot) => ({
      slot,
      frame: framesByPage[slot.pageIndex] ?? null,
    }));

  const pageIndicatorText = formatPageIndicator(
    slotLayout.slots,
    totalPages,
    currentPageIndex,
    splitHalfStep,
  );
  const maxDisplayedPageIndex =
    slotLayout.slots.length > 0
      ? Math.max(...slotLayout.slots.map((slot) => slot.pageIndex))
      : currentPageIndex;
  const activeFatalError = webglFatalError ?? archiveError;
  const hasMissingSlotFrame =
    slotLayout.slots.length === 0 ||
    slotLayout.slots.some((slot) => framesByPage[slot.pageIndex] === undefined);
  const showLoading =
    activeFatalError === null && (isOpening || hasMissingSlotFrame);
  const pageErrors =
    activeFatalError === null && !showLoading
      ? buildPageErrorDescriptors(renderSlots, currentPageIndex)
      : [];
  const hudFileName =
    initialSnapshot?.displayTitle ??
    (isVolumeRoute ? displayTitle : session!.fileName);
  const archiveErrorBackLabel =
    initialSnapshot?.errorBackLabel ??
    (isVolumeRoute
      ? resolveErrorBackLabel(readerOriginState, fallbackSeriesId)
      : undefined);

  const isShaderSheetVisible = activeFatalError === null && isShaderSheetOpen;
  const isBookmarkSheetVisible =
    activeFatalError === null && isBookmarkSheetOpen;
  const isBookmarkFeatureEnabled =
    isVolumeRoute || initialSnapshot?.bookmarks !== undefined;
  const hasVolumeNavigationContext =
    isVolumeRoute || initialSnapshot?.nextVolumeLabel !== undefined;
  const resolvedPrevVolumeLabel =
    initialSnapshot?.prevVolumeLabel !== undefined
      ? initialSnapshot.prevVolumeLabel
      : formatAdjacentVolumeLabel(adjacentVolumes.prevVolume);
  const resolvedNextVolumeLabel =
    initialSnapshot?.nextVolumeLabel !== undefined
      ? initialSnapshot.nextVolumeLabel
      : formatAdjacentVolumeLabel(adjacentVolumes.nextVolume);
  const isCurrentPageBookmarked = bookmarks.some(
    (bookmark) => bookmark.pageIndex === currentPageIndex,
  );
  const isNextVolumeBarVisible =
    hasVolumeNavigationContext &&
    resolvedNextVolumeLabel !== null &&
    isAtLastPage &&
    activeFatalError === null &&
    !isOpening &&
    !isHudOpen &&
    !isShaderSheetVisible &&
    !isBookmarkSheetVisible &&
    zoomPillValue <= MIN_ZOOM &&
    !isNextVolumeBarDismissed;
  const canSaveSeriesPreset =
    initialSnapshot?.canSaveSeriesPreset ?? activeSeriesId !== null;
  const currentReaderSettings: ReaderSettings = {
    readingDirection,
    spreadMode,
    splitSpreadPages,
    autoCrop,
    shader: shaderParams,
  };

  return (
    <div
      ref={containerRef}
      data-testid="reader-page"
      className="relative h-screen w-screen overflow-hidden bg-black select-none"
    >
      <div
        ref={surfaceRef}
        data-testid="reader-interaction-surface"
        inert={isShaderSheetVisible || isBookmarkSheetVisible}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerCancel}
        onClick={handleClick}
        className="relative h-full w-full touch-none"
      >
        <ReaderCanvas
          slots={renderSlots}
          leftNeighborSlots={leftNeighborSlotFrames}
          rightNeighborSlots={rightNeighborSlotFrames}
          cameraTransform={initialCameraTransform}
          shaderParams={shaderParams}
          autoCrop={autoCrop}
          onRendererReady={handleRendererReady}
          onFatalError={handleWebGLFatalError}
        />

        {showLoading && (
          <div
            data-testid="reader-loading"
            role="status"
            aria-live="polite"
            className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center"
          >
            <div className="rounded-full border border-slate-700/80 bg-slate-900/80 px-4 py-2 text-xs font-medium tracking-wide text-slate-200 shadow-lg backdrop-blur-sm">
              ページを読み込み中...
            </div>
          </div>
        )}

        {pageErrors.map((err) => (
          <ReaderErrorView
            key={err.key}
            mode="page"
            slotPosition={err.slotPosition}
            {...(err.pageNumber !== undefined
              ? { pageNumber: err.pageNumber }
              : {})}
            message={err.message}
            errorCode={err.errorCode}
          />
        ))}

        <ReaderHudOverlay
          isOpen={activeFatalError === null && isHudOpen}
          fileName={hudFileName}
          currentPageIndex={currentPageIndex}
          totalPages={totalPages}
          onClose={handleClose}
          onNextPage={goNextPage}
          onPrevPage={goPrevPage}
          readingDirection={readingDirection}
          spreadMode={spreadMode}
          effectiveSpreadMode={effectiveSpreadMode}
          isTempSpreadActive={isTempSpreadActive}
          spreadPageOffset={spreadPageOffset}
          pageIndicatorText={pageIndicatorText}
          maxDisplayedPageIndex={maxDisplayedPageIndex}
          isPrevDisabled={isPrevDisabled}
          isNextDisabled={isNextDisabled}
          onCycleSpreadMode={handleCycleSpreadMode}
          onToggleSpreadPageOffset={handleToggleSpreadPageOffset}
          onToggleReadingDirection={handleToggleReadingDirection}
          shaderModified={
            !isDefaultReaderSettings(currentReaderSettings) || hasSeriesPreset
          }
          onOpenShaderSheet={handleOpenShaderSheet}
          onCommitSeek={handleCommitSeek}
          showBookmarkButton={isBookmarkFeatureEnabled}
          isCurrentPageBookmarked={isCurrentPageBookmarked}
          onOpenBookmarkSheet={handleOpenBookmarkSheet}
          undoJumpPageIndex={undoJumpTarget?.pageIndex ?? null}
          onUndoJump={handleUndoJump}
          prevVolumeLabel={resolvedPrevVolumeLabel}
          nextVolumeLabel={resolvedNextVolumeLabel}
          onNavigatePrevVolume={handleNavigatePrevVolume}
          onNavigateNextVolume={handleNavigateNextVolume}
        />

        <ReaderNextVolumeBar
          isVisible={isNextVolumeBarVisible}
          nextVolumeLabel={resolvedNextVolumeLabel}
          disabled={isSavingSettings || isSavingBookmark}
          onNavigateNextVolume={handleNavigateNextVolume}
          onDismiss={handleDismissNextVolumeBar}
        />

        <ReaderZoomResetPill
          zoom={zoomPillValue}
          isHudOpen={activeFatalError === null && isHudOpen}
          onResetZoom={handleResetZoomFromPill}
        />
      </div>

      <ReaderShaderSheet
        isOpen={isShaderSheetVisible}
        shaderParams={shaderParams}
        saveStatus={shaderSaveStatus}
        saveStatusMessage={saveStatusMessage}
        readingDirection={readingDirection}
        spreadMode={spreadMode}
        splitSpreadPages={splitSpreadPages}
        autoCrop={autoCrop}
        settingsSource={settingsSource}
        hasSeriesPreset={hasSeriesPreset}
        canSaveSeriesPreset={canSaveSeriesPreset}
        isSavingSettings={isSavingSettings}
        inputSettings={inputSettings}
        inputSaveStatus={inputSaveStatus}
        inputSaveStatusMessage={inputSaveStatusMessage}
        showTempSpreadHint={effectiveSpreadMode === "single"}
        onChangeShaderParams={handleChangeShaderParams}
        onChangeReadingDirection={applyReadingDirection}
        onChangeSpreadMode={applySpreadMode}
        onToggleSplitSpreadPages={handleToggleSplitSpreadPages}
        onToggleAutoCrop={handleToggleAutoCrop}
        onSelectTapPreset={handleSelectTapPreset}
        onSelectVolumeKeyPagingMode={handleSelectVolumeKeyPagingMode}
        onReset={handleResetShaderParams}
        onSaveDefault={handleSaveDefaultSettings}
        onSaveSeriesPreset={handleSaveSeriesPreset}
        onClearSeriesPreset={handleClearSeriesPreset}
        onClose={handleCloseShaderSheet}
      />

      <ReaderBookmarkSheet
        isOpen={isBookmarkSheetVisible}
        currentPageIndex={currentPageIndex}
        bookmarks={bookmarks}
        isSavingBookmark={isSavingBookmark}
        deletingBookmarkId={deletingBookmarkId}
        statusMessage={bookmarkStatusMessage}
        errorMessage={bookmarkErrorMessage}
        onSaveBookmark={handleSaveBookmark}
        onDeleteBookmark={handleDeleteBookmark}
        onJumpToBookmark={handleJumpToBookmark}
        onClose={handleCloseBookmarkSheet}
      />

      {activeFatalError !== null && (
        <ReaderErrorView
          mode="archive"
          message={activeFatalError.message}
          errorCode={activeFatalError.code}
          {...(archiveErrorBackLabel !== undefined
            ? { backLabel: archiveErrorBackLabel }
            : {})}
          onBackToHome={handleClose}
        />
      )}
    </div>
  );
}
