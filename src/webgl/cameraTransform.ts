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

function normalizeZero(value: number): number {
  return value === 0 ? 0 : value;
}

function isPositiveFinite(value: number): boolean {
  return Number.isFinite(value) && value > 0;
}

function safeFinite(value: number | undefined): number {
  return value !== undefined && Number.isFinite(value)
    ? normalizeZero(value)
    : 0;
}

export function normalizeCameraTransform(
  raw?: Partial<ReaderCameraTransform> | null,
): ReaderCameraTransform {
  if (raw === undefined || raw === null) {
    return { ...DEFAULT_CAMERA_TRANSFORM };
  }
  const zoom =
    raw.zoom !== undefined && Number.isFinite(raw.zoom)
      ? Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, raw.zoom))
      : MIN_ZOOM;
  if (zoom <= MIN_ZOOM) {
    return {
      zoom: MIN_ZOOM,
      panX: 0,
      panY: 0,
      slideOffsetPx: safeFinite(raw.slideOffsetPx),
    };
  }
  return {
    zoom,
    panX: safeFinite(raw.panX),
    panY: safeFinite(raw.panY),
    slideOffsetPx: 0,
  };
}

export function areCameraTransformsEqual(
  a: ReaderCameraTransform,
  b: ReaderCameraTransform,
): boolean {
  return (
    a.zoom === b.zoom &&
    a.panX === b.panX &&
    a.panY === b.panY &&
    a.slideOffsetPx === b.slideOffsetPx
  );
}

export function isCameraZoomed(transform: ReaderCameraTransform): boolean {
  return transform.zoom > MIN_ZOOM;
}

export function computeFilmstripGutterPx(viewportWidth: number): number {
  if (!isPositiveFinite(viewportWidth)) {
    return 0;
  }
  return Math.min(
    FILMSTRIP_GUTTER_MAX_PX,
    Math.round(viewportWidth * FILMSTRIP_GUTTER_RATIO),
  );
}

export function computeFilmstripStridePx(viewportWidth: number): number {
  if (!isPositiveFinite(viewportWidth)) {
    return 0;
  }
  return viewportWidth + computeFilmstripGutterPx(viewportWidth);
}

export function clampPanToContentBounds(
  panX: number,
  panY: number,
  zoom: number,
  contentBounds: NormalizedContentBounds | null,
  viewportWidth: number,
  viewportHeight: number,
): ClampPanToContentBoundsResult {
  if (
    !Number.isFinite(zoom) ||
    zoom <= MIN_ZOOM ||
    contentBounds === null ||
    !isPositiveFinite(viewportWidth) ||
    !isPositiveFinite(viewportHeight)
  ) {
    return { panX: 0, panY: 0 };
  }

  const safePanX = Number.isFinite(panX) ? panX : 0;
  const safePanY = Number.isFinite(panY) ? panY : 0;

  const scaledXMin = contentBounds.xMin * zoom;
  const scaledXMax = contentBounds.xMax * zoom;
  const minPanNdcX = Math.min(0, 1 - scaledXMax);
  const maxPanNdcX = Math.max(0, -1 - scaledXMin);
  const rawNdcX = (safePanX * 2) / viewportWidth;
  const clampedNdcX = Math.min(maxPanNdcX, Math.max(minPanNdcX, rawNdcX));

  const scaledYMin = contentBounds.yMin * zoom;
  const scaledYMax = contentBounds.yMax * zoom;
  const minPanNdcY = Math.min(0, 1 - scaledYMax);
  const maxPanNdcY = Math.max(0, -1 - scaledYMin);
  const rawNdcY = (-safePanY * 2) / viewportHeight;
  const clampedNdcY = Math.min(maxPanNdcY, Math.max(minPanNdcY, rawNdcY));

  return {
    panX: normalizeZero((clampedNdcX * viewportWidth) / 2),
    panY: normalizeZero((-clampedNdcY * viewportHeight) / 2),
  };
}

export function computeZoomAroundFocalPoint(
  params: ComputeZoomAroundFocalPointParams,
): ReaderCameraTransform {
  const {
    current,
    nextZoom,
    focalX,
    focalY,
    viewportWidth,
    viewportHeight,
    contentBounds,
    targetFocalX,
    targetFocalY,
  } = params;

  const clampedZoom = Number.isFinite(nextZoom)
    ? Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, nextZoom))
    : MIN_ZOOM;
  if (clampedZoom <= MIN_ZOOM) {
    return { ...DEFAULT_CAMERA_TRANSFORM };
  }
  if (!isPositiveFinite(viewportWidth) || !isPositiveFinite(viewportHeight)) {
    return {
      zoom: clampedZoom,
      panX: 0,
      panY: 0,
      slideOffsetPx: 0,
    };
  }

  const normalizedCurrent = normalizeCameraTransform(current);
  const centerX = viewportWidth / 2;
  const centerY = viewportHeight / 2;
  const safeFocalX = Number.isFinite(focalX) ? focalX : centerX;
  const safeFocalY = Number.isFinite(focalY) ? focalY : centerY;
  const safeTargetX =
    targetFocalX !== undefined && Number.isFinite(targetFocalX)
      ? targetFocalX
      : safeFocalX;
  const safeTargetY =
    targetFocalY !== undefined && Number.isFinite(targetFocalY)
      ? targetFocalY
      : safeFocalY;

  const rawNextPanX =
    safeTargetX -
    centerX -
    ((safeFocalX - centerX - normalizedCurrent.panX) / normalizedCurrent.zoom) *
      clampedZoom;
  const rawNextPanY =
    safeTargetY -
    centerY -
    ((safeFocalY - centerY - normalizedCurrent.panY) / normalizedCurrent.zoom) *
      clampedZoom;

  const clampedPan = clampPanToContentBounds(
    rawNextPanX,
    rawNextPanY,
    clampedZoom,
    contentBounds,
    viewportWidth,
    viewportHeight,
  );
  return {
    zoom: clampedZoom,
    panX: clampedPan.panX,
    panY: clampedPan.panY,
    slideOffsetPx: 0,
  };
}

export function transformNdcRectForCamera(
  rect: {
    readonly xMin: number;
    readonly xMax: number;
    readonly yMin: number;
    readonly yMax: number;
  },
  camera: ReaderCameraTransform,
  cssWidth: number,
  cssHeight: number,
  viewOffsetPx = 0,
): NormalizedContentBounds {
  const normalized = normalizeCameraTransform(camera);
  const safeViewOffsetPx = Number.isFinite(viewOffsetPx) ? viewOffsetPx : 0;
  const totalShiftPxX =
    normalized.panX + normalized.slideOffsetPx + safeViewOffsetPx;
  const offsetNdcX = isPositiveFinite(cssWidth)
    ? (totalShiftPxX * 2) / cssWidth
    : 0;
  const offsetNdcY = isPositiveFinite(cssHeight)
    ? (-normalized.panY * 2) / cssHeight
    : 0;

  return {
    xMin: normalizeZero(rect.xMin * normalized.zoom + offsetNdcX),
    xMax: normalizeZero(rect.xMax * normalized.zoom + offsetNdcX),
    yMin: normalizeZero(rect.yMin * normalized.zoom + offsetNdcY),
    yMax: normalizeZero(rect.yMax * normalized.zoom + offsetNdcY),
  };
}

export function isRectVisibleInNdc(rect: {
  readonly xMin: number;
  readonly xMax: number;
  readonly yMin: number;
  readonly yMax: number;
}): boolean {
  if (![rect.xMin, rect.xMax, rect.yMin, rect.yMax].every(Number.isFinite)) {
    return false;
  }
  return (
    rect.xMax > rect.xMin &&
    rect.yMax > rect.yMin &&
    rect.xMax > -1 &&
    rect.xMin < 1 &&
    rect.yMax > -1 &&
    rect.yMin < 1
  );
}

export function formatZoomLabel(zoom: number): string {
  const clamped = Number.isFinite(zoom)
    ? Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, zoom))
    : MIN_ZOOM;
  return `${clamped.toFixed(1)}×`;
}
