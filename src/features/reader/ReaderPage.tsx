import {
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
  useCallback,
  useEffect,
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
import { matchRoute } from "../../shared/router/routeMatcher";
import {
  type ReaderOriginState,
  useRouter,
} from "../../shared/router/routerContext";
import { useBookshelfUiStateStore } from "../bookshelf/bookshelfUiStateStore";
import type { ReaderSettingsRepository } from "../../storage/repositories/readerSettingsRepository";
import type { ReadingProgressRepository } from "../../storage/repositories/readingProgressRepository";
import type { SeriesRepository } from "../../storage/repositories/seriesRepository";
import type { ZipIndexCacheRepository } from "../../storage/repositories/zipIndexCacheRepository";
import type {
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
import { L1PageCache } from "../../webgl/l1PageCache";
import {
  DEFAULT_SHADER_CORRECTION_PARAMS,
  normalizeShaderCorrectionParams,
} from "../../webgl/shaderParams";
import type {
  EffectiveSpreadMode,
  PageDimensions,
  ReaderCameraTransform,
  ReaderSettings,
  ReadingDirection,
  RenderSlotFrame,
  ShaderCorrectionParams,
  SlotPosition,
  SpreadMode,
  SpreadPageOffset,
  ViewportSlot,
} from "../../webgl/types";
import { ReaderErrorView } from "./ReaderErrorView";
import { ReaderHudOverlay } from "./ReaderHudOverlay";
import { ReaderShaderSheet, type ShaderSaveStatus } from "./ReaderShaderSheet";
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
  computeNextReaderNavigation,
  computePrevReaderNavigation,
  computeShiftedAnchorOnOffsetToggle,
  computeViewportSlotLayout,
  formatPageIndicator,
  getCandidateFetchPages,
  resolveDirectionActionForKey,
  resolveDirectionActionForSwipe,
  resolveDirectionActionForTapRatio,
  resolveEffectiveSpreadMode,
  resolvePendingSplitHalfLanding,
  resolveReadingProgressStatus,
} from "./spreadLayout";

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
  readonly displayTitle?: string;
  readonly errorBackLabel?: string;
  readonly cameraTransform?: ReaderCameraTransform;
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
      readonly defaultSettingsPromise: Promise<ReaderSettings | null>;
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

function buildFramesRecord(
  pageIndices: readonly number[],
  lookupFrame: (pageIndex: number) => DecodedPageFrame | undefined,
): Record<number, DecodedPageFrame> {
  const frames: Record<number, DecodedPageFrame> = {};
  for (const pageIndex of pageIndices) {
    const frame = lookupFrame(pageIndex);
    if (frame !== undefined) {
      frames[pageIndex] = frame;
    }
  }
  return frames;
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

function resolveRestoredProgressAnchor(
  savedProgress: ReadingProgressRecord | null,
  pageCount: number,
): {
  readonly pageIndex: number;
  readonly spreadPageOffset: SpreadPageOffset;
} {
  if (savedProgress === null) {
    return { pageIndex: 0, spreadPageOffset: 0 };
  }
  return clampAnchorForPageCount(
    savedProgress.currentPageIndex,
    savedProgress.spreadPageOffset,
    pageCount,
  );
}

export function ReaderPage({
  onRegisterExit,
  initialSnapshot,
}: ReaderPageProps): ReactNode {
  const {
    createCoordinatorSession,
    zipIndexCacheRepo,
    readingProgressRepo,
    readerSettingsRepo,
    volumesRepo,
    seriesRepo,
    driveSyncRootsRepo,
    googleAuthBridge,
  } = useServices();
  const {
    route,
    readerOriginState,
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

  const effectiveSpreadMode = resolveEffectiveSpreadMode(
    spreadMode,
    viewportSize.width,
    viewportSize.height,
  );

  const containerRef = useRef<HTMLDivElement | null>(null);
  const runtimeRef = useRef<ReaderRuntime | null>(null);
  const fallbackSeriesIdRef = useRef<string | null>(null);
  const rendererHandleRef = useRef<ReaderCanvasHandle | null>(null);
  const epochRef = useRef(0);
  const isClosingRef = useRef(false);
  const isMountedRef = useRef(true);
  const pointerStartRef = useRef<{ x: number; y: number } | null>(null);
  const suppressNextClickRef = useRef(false);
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

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    setBackBlocked(isSavingSettings);
    return () => {
      setBackBlocked(false);
    };
  }, [isSavingSettings, setBackBlocked]);

  const clearSheetFeedback = useCallback(() => {
    setShaderSaveStatus("idle");
    setSaveStatusMessage(null);
  }, []);

  const resetSplitStepState = useCallback(() => {
    splitHalfStepRef.current = 0;
    setSplitHalfStep(0);
    pendingSplitHalfLandingRef.current = null;
  }, []);

  const normalizeStateForEffectiveSpreadChange = useCallback(
    (nextEffective: EffectiveSpreadMode) => {
      if (nextEffective === "single") {
        spreadHistoryRef.current = [];
      } else {
        isTempSpreadActiveRef.current = false;
        setIsTempSpreadActive(false);
        resetSplitStepState();
      }
    },
    [resetSplitStepState],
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
    runtime.l1Cache.setMinActiveEpoch(invalidateEpoch);
    runtime.coordinator.api.cancelEpochBelow(invalidateEpoch);
    void runtime.coordinator.api.closeArchive().catch(() => {});
    runtime.l1Cache.clear();
    rendererHandleRef.current?.clearAllTextures();
    runtime.coordinator.dispose();
  }, []);

  const releaseResources = useCallback(() => {
    const runtime = runtimeRef.current;
    if (runtime !== null) {
      releaseRuntime(runtime);
    } else {
      epochRef.current += 1;
      rendererHandleRef.current?.clearAllTextures();
    }
  }, [releaseRuntime]);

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
    },
    [],
  );

  const handleClose = useCallback(() => {
    if (isClosingRef.current || isSavingSettingsRef.current) {
      return;
    }
    isClosingRef.current = true;
    persistCurrentProgress();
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
  ]);

  const handleCloseShaderSheet = useCallback(() => {
    if (isSavingSettingsRef.current) {
      return;
    }
    isShaderSheetOpenRef.current = false;
    setIsShaderSheetOpen(false);
  }, []);

  const handleExitRequest = useCallback(() => {
    if (isSavingSettingsRef.current) {
      return;
    }
    if (
      webglFatalErrorRef.current === null &&
      archiveErrorRef.current === null &&
      isShaderSheetOpenRef.current
    ) {
      handleCloseShaderSheet();
      return;
    }
    handleClose();
  }, [handleClose, handleCloseShaderSheet]);

  const handleOpenShaderSheet = useCallback(() => {
    setIsHudOpen(false);
    clearSheetFeedback();
    isShaderSheetOpenRef.current = true;
    setIsShaderSheetOpen(true);
  }, [clearSheetFeedback]);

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
      setFramesByPage({});
      spreadHistoryRef.current = [];
      resetSplitStepState();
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
      reportArchiveError,
      resetSplitStepState,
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

      const scheduleVisibleWindowAndNeighbors = (
        includePrefetch: boolean,
        lookupFrame: (targetPageIndex: number) => DecodedPageFrame | undefined,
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
        setFramesByPage(buildFramesRecord(visiblePageIndices, lookupFrame));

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
          );
        }
      };

      if (missingVisible.length === 0) {
        applyPendingLandingIfNeeded();
        scheduleVisibleWindowAndNeighbors(
          true,
          (targetPageIndex) => cachedFrames[targetPageIndex],
        );
        persistCurrentProgress();
        return;
      }

      setFramesByPage({});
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
      scheduleVisibleWindowAndNeighbors(false, (targetPageIndex) =>
        runtime.l1Cache.peek(targetPageIndex),
      );
      persistCurrentProgress();
    },
    [fetchAndStorePages, persistCurrentProgress],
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
      const prevSplitSpreadPages = splitSpreadPagesRef.current;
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
    },
    [
      normalizeStateForEffectiveSpreadChange,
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
    },
    [clearSheetFeedback, resetSplitStepState],
  );

  const applySpreadMode = useCallback(
    (nextMode: SpreadMode) => {
      modifiedFieldsRef.current.add("spreadMode");
      clearSheetFeedback();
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
    },
    [
      clearSheetFeedback,
      normalizeStateForEffectiveSpreadChange,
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
  }, [clearSheetFeedback, resetSplitStepState]);

  const handleToggleAutoCrop = useCallback(() => {
    modifiedFieldsRef.current.add("autoCrop");
    clearSheetFeedback();
    const next = !autoCropRef.current;
    autoCropRef.current = next;
    setAutoCrop(next);
  }, [clearSheetFeedback]);

  const handleResetReaderSettings = useCallback(() => {
    modifiedFieldsRef.current.add("readingDirection");
    modifiedFieldsRef.current.add("spreadMode");
    modifiedFieldsRef.current.add("splitSpreadPages");
    modifiedFieldsRef.current.add("autoCrop");
    modifiedFieldsRef.current.add("shader");
    clearSheetFeedback();
    applySessionReaderSettings(DEFAULT_READER_SETTINGS, false);
  }, [applySessionReaderSettings, clearSheetFeedback]);

  const handleSaveDefaultSettings = useCallback(async () => {
    await runExclusiveSettingsSave(async () => {
      try {
        const saved = await readerSettingsRepo.saveDefaultSettings(
          buildCurrentReaderSettings(),
        );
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
  }, [buildCurrentReaderSettings, runExclusiveSettingsSave, seriesRepo]);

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
    hasActiveReaderTarget,
    initialSnapshot?.viewportSize,
    normalizeStateForEffectiveSpreadChange,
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
    archiveErrorRef.current = null;
    setArchiveError(null);
    fallbackSeriesIdRef.current = null;
    setFallbackSeriesId(null);
    isSecretVolumeRef.current = false;
    isShaderSheetOpenRef.current = false;
    setIsShaderSheetOpen(false);
    clearSheetFeedback();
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
    spreadHistoryRef.current = [];
    knownDimensionsRef.current = new Map();
    setKnownDimensions(new Map());
    setFramesByPage({});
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

      const defaultSettingsPromise =
        activeSource.kind === "gdrive"
          ? activeSource.defaultSettingsPromise
          : readDefaultSettingsSafely(readerSettingsRepo, isCurrentRuntime);

      void (async () => {
        const defaultSettings = await defaultSettingsPromise;
        if (
          !isCurrentRuntime() ||
          hasManualPresetActionRef.current ||
          immediateSeriesPreset !== null
        ) {
          return;
        }
        applyResolvedSourceSettings(
          resolveSourceReaderSettings(activeSource, defaultSettings),
          true,
        );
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

        const { pageIndex: restoredPage, spreadPageOffset: restoredOffset } =
          resolveRestoredProgressAnchor(savedProgress, result.pageCount);

        applyOpenedArchiveAnchor(
          restoredPage,
          result.pageCount,
          restoredOffset,
        );
        await loadPageWindow(
          runtime,
          restoredPage,
          result.pageCount,
          openEpoch,
          effectiveSpreadModeRef.current,
          restoredOffset,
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

          const defaultSettingsPromise = readDefaultSettingsSafely(
            readerSettingsRepo,
            () =>
              createdRuntime !== null
                ? runtimeRef.current === createdRuntime
                : isPrevalidationActive(),
          );
          const activeSeries = await readActiveSeriesSafely(
            seriesRepo,
            volume.seriesId,
            isPrevalidationActive,
          );
          if (!isPrevalidationActive() || evictIfSecretHidden()) {
            return;
          }

          const resolvedTitle = formatDriveVolumeTitle(activeSeries, volume);
          setDisplayTitle(resolvedTitle);
          activeSeriesIdRef.current = volume.seriesId;
          setActiveSeriesId(volume.seriesId);

          await startArchiveRuntime({
            kind: "gdrive",
            descriptor: buildDriveArchiveSource(volume),
            seriesId: volume.seriesId,
            seriesPresetJson: activeSeries?.readerPresetJson ?? null,
            defaultSettingsPromise,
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
    buildCurrentReaderSettings,
    clearSheetFeedback,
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
    releaseResources();
    useBookshelfUiStateStore.getState().returnToEntrance();
    replace("/");
  }, [
    initialSnapshot,
    isSecretVisible,
    persistCurrentProgress,
    releaseResources,
    replace,
  ]);

  useEffect(() => {
    if (initialSnapshot !== undefined || !hasActiveReaderTarget) {
      return;
    }

    const cleanupIfLeftReaderRoute = () => {
      const windowPath = `${window.location.pathname}${window.location.search}`;
      const matched = matchRoute(windowPath);
      const leftReaderRoute = isVolumeRoute
        ? matched.name !== "reader-volume" || matched.volumeId !== volumeId
        : matched.name !== "reader-local";
      if (leftReaderRoute && !isClosingRef.current) {
        isClosingRef.current = true;
        persistCurrentProgress();
        releaseResources();
        if (!isVolumeRoute) {
          clearSession();
        }
      }
    };

    window.addEventListener("popstate", cleanupIfLeftReaderRoute);
    return () => {
      window.removeEventListener("popstate", cleanupIfLeftReaderRoute);
      cleanupIfLeftReaderRoute();
    };
  }, [
    clearSession,
    hasActiveReaderTarget,
    initialSnapshot,
    isVolumeRoute,
    persistCurrentProgress,
    releaseResources,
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

  const goNextPage = useCallback(() => {
    if (!canNavigatePages()) {
      return;
    }
    const transition = computeNextReaderNavigation({
      currentPageIndex: currentPageIndexRef.current,
      totalPages: totalPagesRef.current,
      effectiveSpreadMode: effectiveSpreadModeRef.current,
      isTempSpreadActive: isTempSpreadActiveRef.current,
      spreadPageOffset: spreadPageOffsetRef.current,
      splitSpreadPages: splitSpreadPagesRef.current,
      splitHalfStep: splitHalfStepRef.current,
      knownDimensions: knownDimensionsRef.current,
    });
    if (transition === null) {
      return;
    }
    if (transition.pushSpreadHistoryPageIndex !== null) {
      spreadHistoryRef.current.push(transition.pushSpreadHistoryPageIndex);
    } else if (effectiveSpreadModeRef.current === "single") {
      spreadHistoryRef.current = [];
    }
    applyNavigationTransition(transition);
  }, [applyNavigationTransition, canNavigatePages]);

  const goPrevPage = useCallback(() => {
    if (!canNavigatePages()) {
      return;
    }
    const poppedSpreadAnchor =
      effectiveSpreadModeRef.current === "spread"
        ? spreadHistoryRef.current.pop()
        : undefined;
    if (effectiveSpreadModeRef.current === "single") {
      spreadHistoryRef.current = [];
    }
    const transition = computePrevReaderNavigation({
      currentPageIndex: currentPageIndexRef.current,
      totalPages: totalPagesRef.current,
      effectiveSpreadMode: effectiveSpreadModeRef.current,
      isTempSpreadActive: isTempSpreadActiveRef.current,
      spreadPageOffset: spreadPageOffsetRef.current,
      splitSpreadPages: splitSpreadPagesRef.current,
      splitHalfStep: splitHalfStepRef.current,
      knownDimensions: knownDimensionsRef.current,
      poppedSpreadAnchor,
    });
    if (transition === null) {
      return;
    }
    applyNavigationTransition(transition);
  }, [applyNavigationTransition, canNavigatePages]);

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
    spreadHistoryRef.current = [];
    resetSplitStepState();
    spreadPageOffsetRef.current = nextOffset;
    setSpreadPageOffset(nextOffset);
    currentPageIndexRef.current = nextAnchor;
    setCurrentPageIndex(nextAnchor);
    persistCurrentProgress();
    resyncCurrentWindow(nextAnchor, effectiveSpreadModeRef.current, nextOffset);
  }, [
    canNavigatePages,
    persistCurrentProgress,
    resetSplitStepState,
    resyncCurrentWindow,
  ]);

  const handleCommitSeek = useCallback(
    (targetIndex: number) => {
      if (!canNavigatePages()) {
        return;
      }
      const total = totalPagesRef.current;
      const clamped = Math.min(total - 1, Math.max(0, targetIndex));
      spreadHistoryRef.current = [];
      applyNavigationTransition({
        nextPageIndex: clamped,
        nextSplitHalfStep: 0,
        pendingSplitHalfLanding: null,
        nextIsTempSpreadActive: false,
        pushSpreadHistoryPageIndex: null,
      });
    },
    [applyNavigationTransition, canNavigatePages],
  );

  const handleToggleReadingDirection = useCallback(() => {
    applyReadingDirection(
      readingDirectionRef.current === "rtl" ? "ltr" : "rtl",
    );
  }, [applyReadingDirection]);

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
          isShaderSheetOpenRef.current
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

  const handleTapAt = useCallback(
    (clientX: number, clientY: number, rect: DOMRect) => {
      if (
        webglFatalErrorRef.current !== null ||
        archiveErrorRef.current !== null
      ) {
        return;
      }
      const xRatio = resolveAxisTapRatio(clientX, rect.left, rect.width);
      const yRatio = resolveAxisTapRatio(clientY, rect.top, rect.height);
      const action = resolveDirectionActionForTapRatio(
        xRatio,
        readingDirectionRef.current,
        yRatio,
        effectiveSpreadModeRef.current,
      );
      if (action === "next") {
        goNextPage();
        return;
      }
      if (action === "prev") {
        goPrevPage();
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
      setIsHudOpen((prev) => !prev);
    },
    [canNavigatePages, goNextPage, goPrevPage, resyncCurrentWindow],
  );

  const handlePointerDown = useCallback(
    (event: PointerEvent<HTMLDivElement>) => {
      suppressNextClickRef.current = false;
      pointerStartRef.current = { x: event.clientX, y: event.clientY };
    },
    [],
  );

  const handlePointerCancel = useCallback(() => {
    pointerStartRef.current = null;
  }, []);

  const handlePointerUp = useCallback(
    (event: PointerEvent<HTMLDivElement>) => {
      const start = pointerStartRef.current;
      pointerStartRef.current = null;
      if (start === null) {
        return;
      }

      suppressNextClickRef.current = true;
      const dx = event.clientX - start.x;
      const dy = event.clientY - start.y;
      const swipeAction = resolveDirectionActionForSwipe(
        dx,
        dy,
        readingDirectionRef.current,
      );
      if (swipeAction === "next") {
        goNextPage();
        return;
      }
      if (swipeAction === "prev") {
        goPrevPage();
        return;
      }

      handleTapAt(
        event.clientX,
        event.clientY,
        event.currentTarget.getBoundingClientRect(),
      );
    },
    [goNextPage, goPrevPage, handleTapAt],
  );

  const handleClick = useCallback(
    (event: MouseEvent<HTMLDivElement>) => {
      if (suppressNextClickRef.current) {
        suppressNextClickRef.current = false;
        return;
      }
      handleTapAt(
        event.clientX,
        event.clientY,
        event.currentTarget.getBoundingClientRect(),
      );
    },
    [handleTapAt],
  );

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
      const runtime = runtimeRef.current;
      if (runtime !== null) {
        releaseRuntime(runtime);
      }
    },
    [releaseRuntime],
  );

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
        data-testid="reader-interaction-surface"
        inert={isShaderSheetVisible}
        onPointerDown={handlePointerDown}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerCancel}
        onClick={handleClick}
        className="relative h-full w-full touch-none"
      >
        <ReaderCanvas
          slots={renderSlots}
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
        onChangeShaderParams={handleChangeShaderParams}
        onChangeReadingDirection={applyReadingDirection}
        onChangeSpreadMode={applySpreadMode}
        onToggleSplitSpreadPages={handleToggleSplitSpreadPages}
        onToggleAutoCrop={handleToggleAutoCrop}
        onReset={handleResetReaderSettings}
        onSaveDefault={handleSaveDefaultSettings}
        onSaveSeriesPreset={handleSaveSeriesPreset}
        onClearSeriesPreset={handleClearSeriesPreset}
        onClose={handleCloseShaderSheet}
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
