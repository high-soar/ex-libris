import {
  MAX_ZOOM,
  MIN_ZOOM,
  PINCH_SNAP_TO_ONE_THRESHOLD,
  computeFilmstripStridePx,
  normalizeCameraTransform,
} from "../../webgl/cameraTransform";
import type {
  ReaderCameraTransform,
  ReadingDirection,
} from "../../webgl/types";
import type { DirectionNavigationAction } from "./spreadLayout";

export const SLIDE_ANIMATION_DURATION_MS = 190;
export const ZOOM_ANIMATION_DURATION_MS = 180;
export const SLIDE_COMMIT_DISTANCE_RATIO = 0.22;
export const SLIDE_FLICK_VELOCITY_PX_PER_MS = 0.45;
export const SLIDE_FLICK_MIN_DISTANCE_PX = 24;
export const SLIDE_DRAG_START_SLOP_PX = 10;
export const PAN_DRAG_START_SLOP_PX = 6;
export const RUBBER_BAND_MAX_RATIO = 0.09;
export const DOUBLE_TAP_DELAY_MS = 200;
export const DOUBLE_TAP_MAX_DISTANCE_PX = 24;
export const WHEEL_ZOOM_SENSITIVITY = 0.0025;

const RUBBER_BAND_RESISTANCE = 0.5;

export interface ComputeDragSlideOffsetParams {
  readonly rawDeltaX: number;
  readonly readingDirection: ReadingDirection;
  readonly canNavigatePrev: boolean;
  readonly canNavigateNext: boolean;
  readonly viewportWidth: number;
}

export interface EvaluateSlideReleaseParams {
  readonly rawDeltaX: number;
  readonly velocityPxPerMs: number;
  readonly viewportWidth: number;
  readonly readingDirection: ReadingDirection;
  readonly canNavigatePrev: boolean;
  readonly canNavigateNext: boolean;
}

export type SlideReleaseOutcome =
  | {
      readonly commit: true;
      readonly action: DirectionNavigationAction;
      readonly targetOffsetPx: number;
    }
  | {
      readonly commit: false;
      readonly action: null;
      readonly targetOffsetPx: 0;
    };

export interface ComputeRemainingSlideDurationParams {
  readonly fromOffsetPx: number;
  readonly toOffsetPx: number;
  readonly viewportWidth: number;
  readonly prefersReducedMotion?: boolean;
  readonly baseDurationMs?: number;
}

export interface TapPoint {
  readonly x: number;
  readonly y: number;
  readonly timeMs: number;
}

function isPositiveFinite(value: number): boolean {
  return Number.isFinite(value) && value > 0;
}

function normalizeZero(value: number): number {
  return value === 0 ? 0 : value;
}

export function easeOutCubic(t: number): number {
  if (!Number.isFinite(t) || t <= 0) {
    return 0;
  }
  if (t >= 1) {
    return 1;
  }
  const inv = 1 - t;
  return 1 - inv * inv * inv;
}

export function computeRubberBandOffsetPx(
  rawDeltaPx: number,
  viewportWidth: number,
): number {
  if (
    !Number.isFinite(rawDeltaPx) ||
    !isPositiveFinite(viewportWidth) ||
    rawDeltaPx === 0
  ) {
    return 0;
  }
  const maxOffset = viewportWidth * RUBBER_BAND_MAX_RATIO;
  const absDelta = Math.abs(rawDeltaPx);
  const damped =
    (maxOffset * absDelta * RUBBER_BAND_RESISTANCE) /
    (maxOffset + absDelta * RUBBER_BAND_RESISTANCE);
  return normalizeZero(rawDeltaPx > 0 ? damped : -damped);
}

export function getSlideSignForNavigation(
  action: DirectionNavigationAction,
  readingDirection: ReadingDirection,
): -1 | 1 {
  if (readingDirection === "rtl") {
    return action === "next" ? 1 : -1;
  }
  return action === "next" ? -1 : 1;
}

export function resolveNavigationDirectionForDragX(
  dragDeltaX: number,
  readingDirection: ReadingDirection,
): DirectionNavigationAction | null {
  if (!Number.isFinite(dragDeltaX) || dragDeltaX === 0) {
    return null;
  }
  if (dragDeltaX > 0) {
    return readingDirection === "rtl" ? "next" : "prev";
  }
  return readingDirection === "rtl" ? "prev" : "next";
}

export function computeDragSlideOffsetPx(
  params: ComputeDragSlideOffsetParams,
): number {
  const {
    rawDeltaX,
    readingDirection,
    canNavigatePrev,
    canNavigateNext,
    viewportWidth,
  } = params;
  if (!isPositiveFinite(viewportWidth)) {
    return 0;
  }
  const direction = resolveNavigationDirectionForDragX(
    rawDeltaX,
    readingDirection,
  );
  if (direction === null) {
    return 0;
  }
  const canNavigate = direction === "next" ? canNavigateNext : canNavigatePrev;
  if (!canNavigate) {
    return computeRubberBandOffsetPx(rawDeltaX, viewportWidth);
  }
  const stridePx = computeFilmstripStridePx(viewportWidth);
  return normalizeZero(Math.max(-stridePx, Math.min(stridePx, rawDeltaX)));
}

export function evaluateSlideRelease(
  params: EvaluateSlideReleaseParams,
): SlideReleaseOutcome {
  const {
    rawDeltaX,
    velocityPxPerMs,
    viewportWidth,
    readingDirection,
    canNavigatePrev,
    canNavigateNext,
  } = params;
  if (!isPositiveFinite(viewportWidth)) {
    return { commit: false, action: null, targetOffsetPx: 0 };
  }
  const action = resolveNavigationDirectionForDragX(
    rawDeltaX,
    readingDirection,
  );
  if (action === null) {
    return { commit: false, action: null, targetOffsetPx: 0 };
  }
  const canNavigate = action === "next" ? canNavigateNext : canNavigatePrev;
  if (!canNavigate) {
    return { commit: false, action: null, targetOffsetPx: 0 };
  }

  const sign = getSlideSignForNavigation(action, readingDirection);
  const safeVelocity = Number.isFinite(velocityPxPerMs) ? velocityPxPerMs : 0;
  const sameDirectionVelocity = safeVelocity * sign;
  const oppositeVelocity = -sameDirectionVelocity;
  const absDelta = Math.abs(rawDeltaX);
  const distanceThreshold = viewportWidth * SLIDE_COMMIT_DISTANCE_RATIO;

  const isSameDirectionFlick =
    absDelta >= SLIDE_FLICK_MIN_DISTANCE_PX &&
    sameDirectionVelocity >= SLIDE_FLICK_VELOCITY_PX_PER_MS;
  const isDistanceCommitted =
    absDelta >= distanceThreshold &&
    oppositeVelocity < SLIDE_FLICK_VELOCITY_PX_PER_MS;

  if (isSameDirectionFlick || isDistanceCommitted) {
    return {
      commit: true,
      action,
      targetOffsetPx: sign * computeFilmstripStridePx(viewportWidth),
    };
  }
  return { commit: false, action: null, targetOffsetPx: 0 };
}

export function computeRemainingSlideDurationMs(
  params: ComputeRemainingSlideDurationParams,
): number {
  const {
    fromOffsetPx,
    toOffsetPx,
    viewportWidth,
    prefersReducedMotion,
    baseDurationMs,
  } = params;
  if (
    prefersReducedMotion === true ||
    !Number.isFinite(fromOffsetPx) ||
    !Number.isFinite(toOffsetPx) ||
    !isPositiveFinite(viewportWidth)
  ) {
    return 0;
  }
  const safeBase =
    baseDurationMs !== undefined && Number.isFinite(baseDurationMs)
      ? Math.max(0, baseDurationMs)
      : SLIDE_ANIMATION_DURATION_MS;
  if (safeBase === 0) {
    return 0;
  }
  const distance = Math.abs(toOffsetPx - fromOffsetPx);
  if (distance === 0) {
    return 0;
  }
  const stridePx = computeFilmstripStridePx(viewportWidth);
  const ratio = Math.min(1, distance / stridePx);
  return Math.round(safeBase * ratio);
}

/**
 * 2つのカメラ状態を補間係数 t (0..1、通常は easeOutCubic 適用済み) で補間する。
 */
export function interpolateCameraTransform(
  from: ReaderCameraTransform,
  to: ReaderCameraTransform,
  t: number,
): ReaderCameraTransform {
  const safeFrom = normalizeCameraTransform(from);
  const safeTo = normalizeCameraTransform(to);
  if (!Number.isFinite(t) || t <= 0) {
    return safeFrom;
  }
  if (t >= 1) {
    return safeTo;
  }
  return normalizeCameraTransform({
    zoom: safeFrom.zoom + (safeTo.zoom - safeFrom.zoom) * t,
    panX: safeFrom.panX + (safeTo.panX - safeFrom.panX) * t,
    panY: safeFrom.panY + (safeTo.panY - safeFrom.panY) * t,
    slideOffsetPx:
      safeFrom.slideOffsetPx +
      (safeTo.slideOffsetPx - safeFrom.slideOffsetPx) * t,
  });
}

export function computeWheelNextZoom(
  currentZoom: number,
  deltaY: number,
  sensitivity = WHEEL_ZOOM_SENSITIVITY,
): number {
  const safeCurrent = Number.isFinite(currentZoom)
    ? Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, currentZoom))
    : MIN_ZOOM;
  if (!Number.isFinite(deltaY) || deltaY === 0) {
    return safeCurrent;
  }
  const safeSensitivity =
    Number.isFinite(sensitivity) && sensitivity >= 0
      ? sensitivity
      : WHEEL_ZOOM_SENSITIVITY;
  const rawNext = safeCurrent * Math.exp(-deltaY * safeSensitivity);
  return Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, rawNext));
}

export function isWithinDoubleTapThreshold(
  firstTap: TapPoint,
  secondTap: TapPoint,
): boolean {
  if (
    ![
      firstTap.x,
      firstTap.y,
      firstTap.timeMs,
      secondTap.x,
      secondTap.y,
      secondTap.timeMs,
    ].every(Number.isFinite)
  ) {
    return false;
  }
  const dt = secondTap.timeMs - firstTap.timeMs;
  if (dt < 0 || dt > DOUBLE_TAP_DELAY_MS) {
    return false;
  }
  return (
    Math.hypot(secondTap.x - firstTap.x, secondTap.y - firstTap.y) <=
    DOUBLE_TAP_MAX_DISTANCE_PX
  );
}

export function shouldSnapPinchZoomToOne(zoom: number): boolean {
  if (!Number.isFinite(zoom)) {
    return true;
  }
  return zoom < PINCH_SNAP_TO_ONE_THRESHOLD;
}
