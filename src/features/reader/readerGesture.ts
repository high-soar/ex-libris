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

export function easeOutCubic(_t: number): number {
  throw new Error("Not implemented");
}

export function computeRubberBandOffsetPx(
  _rawDeltaPx: number,
  _viewportWidth: number,
): number {
  throw new Error("Not implemented");
}

export function getSlideSignForNavigation(
  _action: DirectionNavigationAction,
  _readingDirection: ReadingDirection,
): -1 | 1 {
  throw new Error("Not implemented");
}

export function resolveNavigationDirectionForDragX(
  _dragDeltaX: number,
  _readingDirection: ReadingDirection,
): DirectionNavigationAction | null {
  throw new Error("Not implemented");
}

export function computeDragSlideOffsetPx(
  _params: ComputeDragSlideOffsetParams,
): number {
  throw new Error("Not implemented");
}

export function evaluateSlideRelease(
  _params: EvaluateSlideReleaseParams,
): SlideReleaseOutcome {
  throw new Error("Not implemented");
}

export function computeRemainingSlideDurationMs(
  _params: ComputeRemainingSlideDurationParams,
): number {
  throw new Error("Not implemented");
}

export function interpolateCameraTransform(
  _from: ReaderCameraTransform,
  _to: ReaderCameraTransform,
  _t: number,
): ReaderCameraTransform {
  throw new Error("Not implemented");
}

export function computeWheelNextZoom(
  _currentZoom: number,
  _deltaY: number,
  _sensitivity = WHEEL_ZOOM_SENSITIVITY,
): number {
  throw new Error("Not implemented");
}

export function isWithinDoubleTapThreshold(
  _firstTap: TapPoint,
  _secondTap: TapPoint,
): boolean {
  throw new Error("Not implemented");
}

export function shouldSnapPinchZoomToOne(_zoom: number): boolean {
  throw new Error("Not implemented");
}
