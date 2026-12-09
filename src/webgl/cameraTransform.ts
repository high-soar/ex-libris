import type { NormalizedContentBounds, ReaderCameraTransform } from "./types";

export const MIN_ZOOM = 1;
export const MAX_ZOOM = 4;
export const DOUBLE_TAP_ZOOM = 2;
export const PINCH_SNAP_TO_ONE_THRESHOLD = 1.05;
export const FILMSTRIP_GUTTER_RATIO = 0.02;
export const FILMSTRIP_GUTTER_MAX_PX = 24;

export const DEFAULT_CAMERA_TRANSFORM: ReaderCameraTransform = {
  zoom: 1,
  panX: 0,
  panY: 0,
  slideOffsetPx: 0,
};

export interface ClampPanToContentBoundsResult {
  readonly panX: number;
  readonly panY: number;
}

export interface ComputeZoomAroundFocalPointParams {
  readonly current: ReaderCameraTransform;
  readonly nextZoom: number;
  readonly focalX: number;
  readonly focalY: number;
  readonly viewportWidth: number;
  readonly viewportHeight: number;
  readonly contentBounds: NormalizedContentBounds | null;
  readonly targetFocalX?: number;
  readonly targetFocalY?: number;
}

export function normalizeCameraTransform(
  _raw?: Partial<ReaderCameraTransform> | null,
): ReaderCameraTransform {
  throw new Error("Not implemented");
}

export function areCameraTransformsEqual(
  _a: ReaderCameraTransform,
  _b: ReaderCameraTransform,
): boolean {
  throw new Error("Not implemented");
}

export function isCameraZoomed(_transform: ReaderCameraTransform): boolean {
  throw new Error("Not implemented");
}

export function computeFilmstripGutterPx(_viewportWidth: number): number {
  throw new Error("Not implemented");
}

export function computeFilmstripStridePx(_viewportWidth: number): number {
  throw new Error("Not implemented");
}

export function clampPanToContentBounds(
  _panX: number,
  _panY: number,
  _zoom: number,
  _contentBounds: NormalizedContentBounds | null,
  _viewportWidth: number,
  _viewportHeight: number,
): ClampPanToContentBoundsResult {
  throw new Error("Not implemented");
}

export function computeZoomAroundFocalPoint(
  _params: ComputeZoomAroundFocalPointParams,
): ReaderCameraTransform {
  throw new Error("Not implemented");
}

export function transformNdcRectForCamera(
  _rect: {
    readonly xMin: number;
    readonly xMax: number;
    readonly yMin: number;
    readonly yMax: number;
  },
  _camera: ReaderCameraTransform,
  _cssWidth: number,
  _cssHeight: number,
  _viewOffsetPx = 0,
): NormalizedContentBounds {
  throw new Error("Not implemented");
}

export function isRectVisibleInNdc(_rect: {
  readonly xMin: number;
  readonly xMax: number;
  readonly yMin: number;
  readonly yMax: number;
}): boolean {
  throw new Error("Not implemented");
}

export function formatZoomLabel(_zoom: number): string {
  throw new Error("Not implemented");
}
