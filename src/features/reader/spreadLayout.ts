import type { VolumeKeyDirection } from "../../bridges/volume-key/types";
import { ENGINE_BUDGETS } from "../../engine/constants";
import type { VolumeKeyPagingMode } from "../../shared/reader/types";
import type {
  EffectiveSpreadMode,
  PageDimensions,
  ReadingDirection,
  SpreadMode,
  SpreadPageOffset,
  ViewportSlot,
  ViewportSlotLayout,
} from "../../webgl/types";

export type SplitHalfStep = 0 | 1;
export type SplitHalfPendingLanding = "second" | null;
export type DirectionNavigationAction = "next" | "prev";
export type TapDirectionAction =
  DirectionNavigationAction | "toggle-hud" | "toggle-temp-spread";
export type KeyDirectionAction = DirectionNavigationAction | "close";

export interface CandidateFetchPagesParams {
  readonly currentPageIndex: number;
  readonly totalPages: number;
  readonly effectiveSpreadMode: EffectiveSpreadMode;
  readonly spreadPageOffset: SpreadPageOffset;
  readonly knownDimensions?: ReadonlyMap<number, PageDimensions>;
  readonly isTempSpreadActive?: boolean;
  readonly splitSpreadPages?: boolean;
}

export interface ViewportSlotLayoutParams extends CandidateFetchPagesParams {
  readonly readingDirection: ReadingDirection;
  readonly splitHalfStep?: SplitHalfStep;
}

export interface SplitActiveCheckParams {
  readonly pageIndex: number;
  readonly totalPages: number;
  readonly effectiveSpreadMode: EffectiveSpreadMode;
  readonly splitSpreadPages: boolean;
  readonly isTempSpreadActive?: boolean;
  readonly knownDimensions?: ReadonlyMap<number, PageDimensions>;
}

export interface ReaderNavigationParams {
  readonly currentPageIndex: number;
  readonly totalPages: number;
  readonly effectiveSpreadMode: EffectiveSpreadMode;
  readonly spreadPageOffset: SpreadPageOffset;
  readonly knownDimensions?: ReadonlyMap<number, PageDimensions>;
  readonly splitSpreadPages?: boolean;
  readonly splitHalfStep?: SplitHalfStep;
  readonly isTempSpreadActive?: boolean;
}

export interface PrevReaderNavigationParams extends ReaderNavigationParams {
  readonly poppedSpreadAnchor?: number | null;
}

export interface ReaderNavigationTransition {
  readonly nextPageIndex: number;
  readonly nextSplitHalfStep: SplitHalfStep;
  readonly pendingSplitHalfLanding: SplitHalfPendingLanding;
  readonly nextIsTempSpreadActive: boolean;
  readonly pushSpreadHistoryPageIndex: number | null;
}

export interface ResolvePendingSplitHalfLandingParams {
  readonly pendingSplitHalfLanding: SplitHalfPendingLanding;
  readonly currentPageIndex: number;
  readonly totalPages: number;
  readonly effectiveSpreadMode: EffectiveSpreadMode;
  readonly splitSpreadPages: boolean;
  readonly isTempSpreadActive?: boolean;
  readonly knownDimensions?: ReadonlyMap<number, PageDimensions>;
}

export interface ResolvedPendingSplitHalfLanding {
  readonly resolvedSplitHalfStep: SplitHalfStep;
  readonly clearPending: boolean;
}

export interface ReadingProgressStatusParams {
  readonly currentPageIndex: number;
  readonly totalPages: number;
  readonly effectiveSpreadMode: EffectiveSpreadMode;
  readonly spreadPageOffset: SpreadPageOffset;
  readonly knownDimensions?: ReadonlyMap<number, PageDimensions>;
  readonly isTempSpreadActive?: boolean;
  readonly splitSpreadPages?: boolean;
  readonly splitHalfStep?: SplitHalfStep;
}

const TAP_LEFT_BOUNDARY = 0.3;
const TAP_RIGHT_BOUNDARY = 0.7;
const TAP_BOTTOM_TEMP_SPREAD_BOUNDARY = 0.7;
const SWIPE_THRESHOLD_PX = 40;
const PREFETCH_FORWARD_PAGES = 20;
const PREFETCH_BACKWARD_PAGES = 2;

function isPositiveFinite(value: number): boolean {
  return Number.isFinite(value) && value > 0;
}

function clampPageIndex(pageIndex: number, totalPages: number): number {
  if (!Number.isFinite(pageIndex)) {
    return 0;
  }
  return Math.min(totalPages - 1, Math.max(0, Math.floor(pageIndex)));
}

function isTempSpreadInSingleMode(
  effectiveSpreadMode: EffectiveSpreadMode,
  isTempSpreadActive?: boolean,
): boolean {
  return effectiveSpreadMode === "single" && isTempSpreadActive === true;
}

function isTwoPageWindowMode(
  effectiveSpreadMode: EffectiveSpreadMode,
  isTempSpreadActive?: boolean,
): boolean {
  return effectiveSpreadMode === "spread" || isTempSpreadActive === true;
}

function isSplitAllowedInSingleMode(
  totalPages: number,
  effectiveSpreadMode: EffectiveSpreadMode,
  splitSpreadPages: boolean,
  isTempSpreadActive?: boolean,
): boolean {
  return (
    totalPages > 0 &&
    effectiveSpreadMode === "single" &&
    splitSpreadPages &&
    isTempSpreadActive !== true
  );
}

function shouldUseSingleSlot(
  basePageIndex: number,
  totalPages: number,
  effectiveSpreadMode: EffectiveSpreadMode,
  spreadPageOffset: SpreadPageOffset,
  knownDimensions?: ReadonlyMap<number, PageDimensions>,
  isTempSpreadActive: boolean = false,
): boolean {
  const tempSpreadActive = isTempSpreadInSingleMode(
    effectiveSpreadMode,
    isTempSpreadActive,
  );
  if (effectiveSpreadMode === "single" && !tempSpreadActive) {
    return true;
  }
  if (!tempSpreadActive && basePageIndex === 0 && spreadPageOffset === 0) {
    return true;
  }
  if (basePageIndex + 1 >= totalPages) {
    return true;
  }
  return (
    isLandscapeDimensions(knownDimensions?.get(basePageIndex)) ||
    isLandscapeDimensions(knownDimensions?.get(basePageIndex + 1))
  );
}

export function resolveEffectiveSpreadMode(
  spreadMode: SpreadMode,
  viewportWidth: number,
  viewportHeight: number,
): EffectiveSpreadMode {
  if (spreadMode !== "auto") {
    return spreadMode;
  }
  if (
    isPositiveFinite(viewportWidth) &&
    isPositiveFinite(viewportHeight) &&
    viewportWidth > viewportHeight
  ) {
    return "spread";
  }
  return "single";
}

export function isLandscapeDimensions(
  dims: PageDimensions | null | undefined,
): boolean {
  if (dims === null || dims === undefined) {
    return false;
  }
  if (!isPositiveFinite(dims.width) || !isPositiveFinite(dims.height)) {
    return false;
  }
  return dims.width > dims.height;
}

export function getCandidateFetchPages(
  params: CandidateFetchPagesParams,
): number[] {
  const {
    currentPageIndex,
    totalPages,
    effectiveSpreadMode,
    spreadPageOffset,
    knownDimensions,
    isTempSpreadActive,
  } = params;

  if (totalPages <= 0) {
    return [];
  }

  const base = clampPageIndex(currentPageIndex, totalPages);
  if (
    shouldUseSingleSlot(
      base,
      totalPages,
      effectiveSpreadMode,
      spreadPageOffset,
      knownDimensions,
      isTempSpreadActive === true,
    )
  ) {
    return [base];
  }
  return [base, base + 1];
}

export function computeViewportSlotLayout(
  params: ViewportSlotLayoutParams,
): ViewportSlotLayout {
  const {
    currentPageIndex,
    totalPages,
    effectiveSpreadMode,
    readingDirection,
    spreadPageOffset,
    knownDimensions,
    isTempSpreadActive,
    splitSpreadPages,
    splitHalfStep,
  } = params;

  if (totalPages <= 0) {
    return { slots: [] };
  }

  const base = clampPageIndex(currentPageIndex, totalPages);
  if (
    shouldUseSingleSlot(
      base,
      totalPages,
      effectiveSpreadMode,
      spreadPageOffset,
      knownDimensions,
      isTempSpreadActive === true,
    )
  ) {
    if (
      effectiveSpreadMode === "single" &&
      splitSpreadPages === true &&
      isSplitSpreadEligible(knownDimensions?.get(base))
    ) {
      return {
        slots: [
          {
            pageIndex: base,
            position: "center",
            cropHalf:
              isTempSpreadActive === true
                ? "full"
                : resolveSplitCropHalf(readingDirection, splitHalfStep ?? 0),
          },
        ],
      };
    }
    return {
      slots: [{ pageIndex: base, position: "center" }],
    };
  }

  if (readingDirection === "rtl") {
    return {
      slots: [
        { pageIndex: base + 1, position: "left" },
        { pageIndex: base, position: "right" },
      ],
    };
  }

  return {
    slots: [
      { pageIndex: base, position: "left" },
      { pageIndex: base + 1, position: "right" },
    ],
  };
}

function resolveVisibleBounds(
  visiblePages: readonly number[],
  totalPages: number,
): { readonly first: number; readonly last: number } | null {
  if (totalPages <= 0 || visiblePages.length === 0) {
    return null;
  }
  return {
    first: Math.min(...visiblePages),
    last: Math.max(...visiblePages),
  };
}

export function buildSpreadProtectedWindow(
  visiblePages: readonly number[],
  effectiveSpreadMode: EffectiveSpreadMode,
  totalPages: number,
  isTempSpreadActive?: boolean,
): number[] {
  const bounds = resolveVisibleBounds(visiblePages, totalPages);
  if (bounds === null) {
    return [];
  }

  const { first, last } = bounds;
  const rawCandidates =
    isTwoPageWindowMode(effectiveSpreadMode, isTempSpreadActive) && last > first
      ? [first - 1, first, last, last + 1, last + 2]
      : [first - 1, first, first + 1, first + 2];

  return rawCandidates.filter(
    (candidate) => candidate >= 0 && candidate < totalPages,
  );
}

export function buildSpreadNeighborTargets(
  visiblePages: readonly number[],
  effectiveSpreadMode: EffectiveSpreadMode,
  totalPages: number,
  isTempSpreadActive?: boolean,
): number[] {
  const bounds = resolveVisibleBounds(visiblePages, totalPages);
  if (bounds === null) {
    return [];
  }

  const { first, last } = bounds;
  const rawCandidates = isTwoPageWindowMode(
    effectiveSpreadMode,
    isTempSpreadActive,
  )
    ? [last + 1, last + 2, first - 1]
    : [first + 1, first + 2, first - 1];

  return rawCandidates.filter(
    (candidate) => candidate >= 0 && candidate < totalPages,
  );
}

export function buildSpreadPrefetchTargets(
  visiblePages: readonly number[],
  totalPages: number,
): number[] {
  const bounds = resolveVisibleBounds(visiblePages, totalPages);
  if (bounds === null) {
    return [];
  }

  const { first, last } = bounds;
  const targets: number[] = [];

  for (let offset = 1; offset <= PREFETCH_FORWARD_PAGES; offset += 1) {
    const candidate = last + offset;
    if (candidate < totalPages) {
      targets.push(candidate);
    }
  }

  for (let offset = 1; offset <= PREFETCH_BACKWARD_PAGES; offset += 1) {
    const candidate = first - offset;
    if (candidate >= 0) {
      targets.push(candidate);
    }
  }

  return targets;
}

export function computePreviousAnchorIndex(
  currentPageIndex: number,
  effectiveSpreadMode: EffectiveSpreadMode,
  spreadPageOffset: SpreadPageOffset,
  knownDimensions?: ReadonlyMap<number, PageDimensions>,
): number {
  if (currentPageIndex <= 1) {
    return 0;
  }
  if (effectiveSpreadMode === "single") {
    return currentPageIndex - 1;
  }

  const prev1 = currentPageIndex - 1;
  const prev2 = currentPageIndex - 2;
  if (
    (prev2 === 0 && spreadPageOffset === 0) ||
    isLandscapeDimensions(knownDimensions?.get(prev1)) ||
    isLandscapeDimensions(knownDimensions?.get(prev2))
  ) {
    return prev1;
  }
  return prev2;
}

export function computeShiftedAnchorOnOffsetToggle(
  currentPageIndex: number,
  nextOffset: SpreadPageOffset,
  totalPages: number,
  isTempSpreadActive?: boolean,
): number {
  if (totalPages <= 1 || currentPageIndex <= 0) {
    if (isTempSpreadActive && nextOffset === 1 && totalPages >= 3) {
      return 1;
    }
    return 0;
  }

  const clamped = Math.min(totalPages - 1, currentPageIndex);
  if (nextOffset === 1) {
    return clamped + 1 < totalPages ? clamped + 1 : clamped - 1;
  }
  if (isTempSpreadActive === true && clamped === 1) {
    return 0;
  }
  if (clamped - 1 >= 1) {
    return clamped - 1;
  }
  return clamped + 1 < totalPages ? clamped + 1 : 0;
}

export function formatPageIndicator(
  slots: readonly ViewportSlot[],
  totalPages: number,
  fallbackPageIndex?: number,
  splitHalfStep?: SplitHalfStep,
): string {
  if (totalPages <= 0) {
    return "0 / 0";
  }

  if (slots.length === 0) {
    const fallback = clampPageIndex(fallbackPageIndex ?? 0, totalPages);
    return `${fallback + 1} / ${totalPages}`;
  }

  if (slots.length === 1) {
    const slot = slots[0];
    if (slot.cropHalf === "left" || slot.cropHalf === "right") {
      const halfLabel = (splitHalfStep ?? 0) === 1 ? "2/2" : "1/2";
      return `${slot.pageIndex + 1} (${halfLabel}) / ${totalPages}`;
    }
    return `${slot.pageIndex + 1} / ${totalPages}`;
  }

  const pageIndices = slots.map((slot) => slot.pageIndex);
  const minPage = Math.min(...pageIndices);
  const maxPage = Math.max(...pageIndices);
  if (minPage === maxPage) {
    return `${minPage + 1} / ${totalPages}`;
  }
  return `${minPage + 1}-${maxPage + 1} / ${totalPages}`;
}

export function resolveDirectionActionForTapRatio(
  ratio: number,
  readingDirection: ReadingDirection,
  yRatio: number = 0.5,
  effectiveSpreadMode: EffectiveSpreadMode = "spread",
): TapDirectionAction {
  if (!Number.isFinite(ratio)) {
    return "toggle-hud";
  }
  if (ratio < TAP_LEFT_BOUNDARY) {
    return readingDirection === "rtl" ? "next" : "prev";
  }
  if (ratio > TAP_RIGHT_BOUNDARY) {
    return readingDirection === "rtl" ? "prev" : "next";
  }
  if (
    effectiveSpreadMode === "single" &&
    Number.isFinite(yRatio) &&
    yRatio > TAP_BOTTOM_TEMP_SPREAD_BOUNDARY
  ) {
    return "toggle-temp-spread";
  }
  return "toggle-hud";
}

export function resolveDirectionActionForSwipe(
  dx: number,
  dy: number,
  readingDirection: ReadingDirection,
): DirectionNavigationAction | null {
  if (!Number.isFinite(dx) || !Number.isFinite(dy)) {
    return null;
  }
  if (Math.abs(dx) < SWIPE_THRESHOLD_PX || Math.abs(dx) <= Math.abs(dy)) {
    return null;
  }
  if (dx > 0) {
    return readingDirection === "rtl" ? "next" : "prev";
  }
  return readingDirection === "rtl" ? "prev" : "next";
}

export function resolveDirectionActionForKey(
  key: string,
  readingDirection: ReadingDirection,
): KeyDirectionAction | null {
  if (key === "Escape") {
    return "close";
  }
  if (key === "ArrowLeft") {
    return readingDirection === "rtl" ? "next" : "prev";
  }
  if (key === "ArrowRight") {
    return readingDirection === "rtl" ? "prev" : "next";
  }
  return null;
}

export function resolveVolumeKeyNavigationAction(
  direction: VolumeKeyDirection,
  mode: VolumeKeyPagingMode,
): DirectionNavigationAction | null {
  switch (mode) {
    case "off":
      return null;
    case "standard":
      return direction === "down" ? "next" : "prev";
    case "inverted":
      return direction === "up" ? "next" : "prev";
  }
}

export function isSplitSpreadEligible(
  dims: PageDimensions | null | undefined,
): boolean {
  if (dims === null || dims === undefined) {
    return false;
  }
  if (!isPositiveFinite(dims.width) || !isPositiveFinite(dims.height)) {
    return false;
  }
  return dims.width / dims.height >= ENGINE_BUDGETS.SPLIT_SPREAD_ASPECT_RATIO;
}

export function resolveSplitCropHalf(
  readingDirection: ReadingDirection,
  splitHalfStep: SplitHalfStep,
): "left" | "right" {
  if (readingDirection === "rtl") {
    return splitHalfStep === 0 ? "right" : "left";
  }
  return splitHalfStep === 0 ? "left" : "right";
}

export function isSplitActiveForPage(params: SplitActiveCheckParams): boolean {
  const {
    pageIndex,
    totalPages,
    effectiveSpreadMode,
    splitSpreadPages,
    isTempSpreadActive,
    knownDimensions,
  } = params;
  if (
    !isSplitAllowedInSingleMode(
      totalPages,
      effectiveSpreadMode,
      splitSpreadPages,
      isTempSpreadActive,
    )
  ) {
    return false;
  }
  const base = clampPageIndex(pageIndex, totalPages);
  return isSplitSpreadEligible(knownDimensions?.get(base));
}

function createNavigationTransition(
  nextPageIndex: number,
  options: {
    readonly nextSplitHalfStep?: SplitHalfStep;
    readonly pendingSplitHalfLanding?: SplitHalfPendingLanding;
    readonly pushSpreadHistoryPageIndex?: number | null;
  } = {},
): ReaderNavigationTransition {
  return {
    nextPageIndex,
    nextSplitHalfStep: options.nextSplitHalfStep ?? 0,
    pendingSplitHalfLanding: options.pendingSplitHalfLanding ?? null,
    nextIsTempSpreadActive: false,
    pushSpreadHistoryPageIndex: options.pushSpreadHistoryPageIndex ?? null,
  };
}

export function computeNextReaderNavigation(
  params: ReaderNavigationParams,
): ReaderNavigationTransition | null {
  const {
    currentPageIndex,
    totalPages,
    effectiveSpreadMode,
    spreadPageOffset,
    knownDimensions,
    splitSpreadPages,
    splitHalfStep,
    isTempSpreadActive,
  } = params;
  if (totalPages <= 0) {
    return null;
  }
  const base = clampPageIndex(currentPageIndex, totalPages);
  const splitActive = isSplitActiveForPage({
    pageIndex: base,
    totalPages,
    effectiveSpreadMode,
    splitSpreadPages: splitSpreadPages === true,
    isTempSpreadActive,
    knownDimensions,
  });
  if (splitActive && (splitHalfStep ?? 0) === 0) {
    return createNavigationTransition(base, { nextSplitHalfStep: 1 });
  }

  const displayedPages = getCandidateFetchPages({
    currentPageIndex: base,
    totalPages,
    effectiveSpreadMode,
    spreadPageOffset,
    knownDimensions,
    isTempSpreadActive,
  });
  const maxDisplayed = displayedPages[displayedPages.length - 1];
  if (maxDisplayed >= totalPages - 1) {
    return null;
  }

  return createNavigationTransition(maxDisplayed + 1, {
    pushSpreadHistoryPageIndex: effectiveSpreadMode === "spread" ? base : null,
  });
}

export function computePrevReaderNavigation(
  params: PrevReaderNavigationParams,
): ReaderNavigationTransition | null {
  const {
    currentPageIndex,
    totalPages,
    effectiveSpreadMode,
    spreadPageOffset,
    knownDimensions,
    splitSpreadPages,
    splitHalfStep,
    isTempSpreadActive,
    poppedSpreadAnchor,
  } = params;
  if (totalPages <= 0) {
    return null;
  }
  const base = clampPageIndex(currentPageIndex, totalPages);
  const splitActive = isSplitActiveForPage({
    pageIndex: base,
    totalPages,
    effectiveSpreadMode,
    splitSpreadPages: splitSpreadPages === true,
    isTempSpreadActive,
    knownDimensions,
  });
  if (splitActive && (splitHalfStep ?? 0) === 1) {
    return createNavigationTransition(base);
  }
  if (base <= 0) {
    return null;
  }
  if (effectiveSpreadMode === "spread") {
    const targetIndex =
      poppedSpreadAnchor !== null && poppedSpreadAnchor !== undefined
        ? clampPageIndex(poppedSpreadAnchor, totalPages)
        : computePreviousAnchorIndex(
            base,
            "spread",
            spreadPageOffset,
            knownDimensions,
          );
    return createNavigationTransition(targetIndex);
  }

  const targetIndex = base - 1;
  if (splitSpreadPages !== true) {
    return createNavigationTransition(targetIndex);
  }
  const prevDims = knownDimensions?.get(targetIndex);
  if (prevDims === undefined) {
    return createNavigationTransition(targetIndex, {
      pendingSplitHalfLanding: "second",
    });
  }
  return createNavigationTransition(targetIndex, {
    nextSplitHalfStep: isSplitSpreadEligible(prevDims) ? 1 : 0,
  });
}

export function resolvePendingSplitHalfLanding(
  params: ResolvePendingSplitHalfLandingParams,
): ResolvedPendingSplitHalfLanding | null {
  const {
    pendingSplitHalfLanding,
    currentPageIndex,
    totalPages,
    effectiveSpreadMode,
    splitSpreadPages,
    isTempSpreadActive,
    knownDimensions,
  } = params;
  if (pendingSplitHalfLanding !== "second") {
    return null;
  }
  if (
    !isSplitAllowedInSingleMode(
      totalPages,
      effectiveSpreadMode,
      splitSpreadPages,
      isTempSpreadActive,
    )
  ) {
    return {
      resolvedSplitHalfStep: 0,
      clearPending: true,
    };
  }
  const base = clampPageIndex(currentPageIndex, totalPages);
  const dims = knownDimensions?.get(base);
  if (dims === undefined) {
    return null;
  }
  return {
    resolvedSplitHalfStep: isSplitSpreadEligible(dims) ? 1 : 0,
    clearPending: true,
  };
}

export function canNavigateNextPage(params: ReaderNavigationParams): boolean {
  return computeNextReaderNavigation(params) !== null;
}

export function canNavigatePrevPage(params: ReaderNavigationParams): boolean {
  return computePrevReaderNavigation(params) !== null;
}

function isConfirmedPortraitOrSquareDimensions(
  dims: PageDimensions | undefined,
): boolean {
  if (dims === undefined) {
    return false;
  }
  if (!isPositiveFinite(dims.width) || !isPositiveFinite(dims.height)) {
    return false;
  }
  return dims.width <= dims.height;
}

export function computeConfirmedMaxDisplayedPageIndex(
  params: ReadingProgressStatusParams,
): number {
  const {
    currentPageIndex,
    totalPages,
    effectiveSpreadMode,
    spreadPageOffset,
    knownDimensions,
    isTempSpreadActive,
  } = params;
  if (totalPages <= 0) {
    return 0;
  }
  const base = clampPageIndex(currentPageIndex, totalPages);
  const isTwoPageEligible =
    (effectiveSpreadMode === "spread" &&
      !(base === 0 && spreadPageOffset === 0)) ||
    isTempSpreadInSingleMode(effectiveSpreadMode, isTempSpreadActive);
  if (
    isTwoPageEligible &&
    base + 1 < totalPages &&
    isConfirmedPortraitOrSquareDimensions(knownDimensions?.get(base)) &&
    isConfirmedPortraitOrSquareDimensions(knownDimensions?.get(base + 1))
  ) {
    return base + 1;
  }
  return base;
}

export function resolveReadingProgressStatus(
  params: ReadingProgressStatusParams,
): "reading" | "completed" {
  const {
    totalPages,
    effectiveSpreadMode,
    knownDimensions,
    isTempSpreadActive,
    splitSpreadPages,
    splitHalfStep,
  } = params;
  if (totalPages <= 0) {
    return "reading";
  }
  const confirmedMax = computeConfirmedMaxDisplayedPageIndex(params);
  if (confirmedMax < totalPages - 1) {
    return "reading";
  }
  if (
    isSplitActiveForPage({
      pageIndex: totalPages - 1,
      totalPages,
      effectiveSpreadMode,
      splitSpreadPages: splitSpreadPages === true,
      isTempSpreadActive,
      knownDimensions,
    }) &&
    (splitHalfStep ?? 0) === 0
  ) {
    return "reading";
  }
  return "completed";
}

export interface AdjacentViewportSlotsParams extends ViewportSlotLayoutParams {
  readonly peekedSpreadAnchor?: number | null;
}

export interface AdjacentViewportSlotsResult {
  readonly prevSlots: readonly ViewportSlot[];
  readonly nextSlots: readonly ViewportSlot[];
  readonly canNavigatePrev: boolean;
  readonly canNavigateNext: boolean;
  readonly leftNeighborSlots: readonly ViewportSlot[];
  readonly rightNeighborSlots: readonly ViewportSlot[];
}

function resolveTransitionSlots(
  params: AdjacentViewportSlotsParams,
  transition: ReaderNavigationTransition | null,
): readonly ViewportSlot[] {
  if (transition === null) {
    return [];
  }
  return computeViewportSlotLayout({
    currentPageIndex: transition.nextPageIndex,
    totalPages: params.totalPages,
    effectiveSpreadMode: params.effectiveSpreadMode,
    readingDirection: params.readingDirection,
    spreadPageOffset: params.spreadPageOffset,
    knownDimensions: params.knownDimensions,
    isTempSpreadActive: transition.nextIsTempSpreadActive,
    splitSpreadPages: params.splitSpreadPages,
    splitHalfStep: transition.nextSplitHalfStep,
  }).slots;
}

export function computeAdjacentViewportSlots(
  params: AdjacentViewportSlotsParams,
): AdjacentViewportSlotsResult {
  const nextTransition = computeNextReaderNavigation({
    currentPageIndex: params.currentPageIndex,
    totalPages: params.totalPages,
    effectiveSpreadMode: params.effectiveSpreadMode,
    spreadPageOffset: params.spreadPageOffset,
    knownDimensions: params.knownDimensions,
    splitSpreadPages: params.splitSpreadPages,
    splitHalfStep: params.splitHalfStep,
    isTempSpreadActive: params.isTempSpreadActive,
  });

  const prevTransition = computePrevReaderNavigation({
    currentPageIndex: params.currentPageIndex,
    totalPages: params.totalPages,
    effectiveSpreadMode: params.effectiveSpreadMode,
    spreadPageOffset: params.spreadPageOffset,
    knownDimensions: params.knownDimensions,
    splitSpreadPages: params.splitSpreadPages,
    splitHalfStep: params.splitHalfStep,
    isTempSpreadActive: params.isTempSpreadActive,
    poppedSpreadAnchor: params.peekedSpreadAnchor,
  });

  const nextSlots = resolveTransitionSlots(params, nextTransition);
  const prevSlots = resolveTransitionSlots(params, prevTransition);
  const canNavigatePrev = prevTransition !== null;
  const canNavigateNext = nextTransition !== null;

  if (params.readingDirection === "rtl") {
    return {
      prevSlots,
      nextSlots,
      canNavigatePrev,
      canNavigateNext,
      leftNeighborSlots: nextSlots,
      rightNeighborSlots: prevSlots,
    };
  }

  return {
    prevSlots,
    nextSlots,
    canNavigatePrev,
    canNavigateNext,
    leftNeighborSlots: prevSlots,
    rightNeighborSlots: nextSlots,
  };
}
