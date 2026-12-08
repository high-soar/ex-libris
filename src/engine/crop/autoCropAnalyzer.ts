import { ENGINE_BUDGETS } from "../constants";
import type { CropEdgeInsets, PageCropMetrics } from "../types";

export const ZERO_CROP_INSETS: CropEdgeInsets = {
  left: 0,
  right: 0,
  top: 0,
  bottom: 0,
};

const DARK_LUMINANCE_THRESHOLD = 48;
const LIGHT_LUMINANCE_THRESHOLD = 215;
const LIGHT_CHROMA_THRESHOLD = 32;
const DARK_LINE_PERCENT = 92;
const LIGHT_LINE_PERCENT = 98;

type MarginMode = "dark" | "light";

interface AxisScanResult {
  readonly leading: number;
  readonly trailing: number;
}

function isMarginLine(
  rgba: Uint8ClampedArray | Uint8Array,
  startOffset: number,
  byteStep: number,
  length: number,
  mode: MarginMode,
): boolean {
  let matched = 0;
  let offset = startOffset;
  for (let i = 0; i < length; i += 1) {
    const r = rgba[offset];
    const g = rgba[offset + 1];
    const b = rgba[offset + 2];
    const a = rgba[offset + 3];
    if (mode === "dark") {
      if (
        a !== 0 &&
        0.299 * r + 0.587 * g + 0.114 * b <= DARK_LUMINANCE_THRESHOLD
      ) {
        matched += 1;
      }
    } else if (a === 0) {
      matched += 1;
    } else {
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      const chroma = Math.max(r, g, b) - Math.min(r, g, b);
      if (
        lum >= LIGHT_LUMINANCE_THRESHOLD &&
        chroma <= LIGHT_CHROMA_THRESHOLD
      ) {
        matched += 1;
      }
    }
    offset += byteStep;
  }
  const threshold = mode === "dark" ? DARK_LINE_PERCENT : LIGHT_LINE_PERCENT;
  return matched * 100 >= length * threshold;
}

function scanAxisMargins(
  rgba: Uint8ClampedArray | Uint8Array,
  start: number,
  end: number,
  byteStep: number,
  lineLength: number,
  mode: MarginMode,
  getStartOffset: (coord: number) => number,
): AxisScanResult {
  let leading = 0;
  for (let coord = start; coord < end; coord += 1) {
    if (
      !isMarginLine(rgba, getStartOffset(coord), byteStep, lineLength, mode)
    ) {
      break;
    }
    leading += 1;
  }
  let trailing = 0;
  for (let coord = end - 1; coord >= start + leading; coord -= 1) {
    if (
      !isMarginLine(rgba, getStartOffset(coord), byteStep, lineLength, mode)
    ) {
      break;
    }
    trailing += 1;
  }
  return { leading, trailing };
}

function clampEdgeRatio(ratio: number): number {
  return Math.min(ENGINE_BUDGETS.AUTO_CROP_MAX_EDGE_RATIO, Math.max(0, ratio));
}

function computeOuterInset(
  darkLines: number,
  lightLines: number,
  dimension: number,
  darkInset: number,
): number {
  if (lightLines <= 0) {
    return darkInset;
  }
  const rawOuterRatio = (darkLines + lightLines) / dimension;
  return clampEdgeRatio(
    Math.max(
      darkInset,
      rawOuterRatio - ENGINE_BUDGETS.AUTO_CROP_SAFETY_PADDING,
    ),
  );
}

function zeroCropMetrics(): PageCropMetrics {
  return {
    outer: { ...ZERO_CROP_INSETS },
    darkOnly: { ...ZERO_CROP_INSETS },
  };
}

function analyzeRegion(
  rgba: Uint8ClampedArray | Uint8Array,
  sampleWidth: number,
  sampleHeight: number,
  xStart: number,
  xEnd: number,
): PageCropMetrics {
  const regionWidth = xEnd - xStart;
  const rowByteStride = sampleWidth * 4;

  const darkY = scanAxisMargins(
    rgba,
    0,
    sampleHeight,
    4,
    regionWidth,
    "dark",
    (y) => (y * sampleWidth + xStart) * 4,
  );
  const darkX = scanAxisMargins(
    rgba,
    xStart,
    xEnd,
    rowByteStride,
    sampleHeight,
    "dark",
    (x) => x * 4,
  );

  if (
    darkY.leading + darkY.trailing >= sampleHeight ||
    darkX.leading + darkX.trailing >= regionWidth
  ) {
    return zeroCropMetrics();
  }

  const innerXStart = xStart + darkX.leading;
  const innerXEnd = xEnd - darkX.trailing;
  const innerYStart = darkY.leading;
  const innerYEnd = sampleHeight - darkY.trailing;
  const innerWidth = innerXEnd - innerXStart;
  const innerHeight = innerYEnd - innerYStart;

  const lightY = scanAxisMargins(
    rgba,
    innerYStart,
    innerYEnd,
    4,
    innerWidth,
    "light",
    (y) => (y * sampleWidth + innerXStart) * 4,
  );
  const lightX = scanAxisMargins(
    rgba,
    innerXStart,
    innerXEnd,
    rowByteStride,
    innerHeight,
    "light",
    (x) => (innerYStart * sampleWidth + x) * 4,
  );

  if (
    lightY.leading + lightY.trailing >= innerHeight ||
    lightX.leading + lightX.trailing >= innerWidth
  ) {
    return zeroCropMetrics();
  }

  const darkOnly: CropEdgeInsets = {
    left: clampEdgeRatio(darkX.leading / regionWidth),
    right: clampEdgeRatio(darkX.trailing / regionWidth),
    top: clampEdgeRatio(darkY.leading / sampleHeight),
    bottom: clampEdgeRatio(darkY.trailing / sampleHeight),
  };

  const outer: CropEdgeInsets = {
    left: computeOuterInset(
      darkX.leading,
      lightX.leading,
      regionWidth,
      darkOnly.left,
    ),
    right: computeOuterInset(
      darkX.trailing,
      lightX.trailing,
      regionWidth,
      darkOnly.right,
    ),
    top: computeOuterInset(
      darkY.leading,
      lightY.leading,
      sampleHeight,
      darkOnly.top,
    ),
    bottom: computeOuterInset(
      darkY.trailing,
      lightY.trailing,
      sampleHeight,
      darkOnly.bottom,
    ),
  };

  return { outer, darkOnly };
}

export function analyzePageCropMetrics(
  rgba: Uint8ClampedArray | Uint8Array,
  sampleWidth: number,
  sampleHeight: number,
  originalWidth: number,
  originalHeight: number,
): PageCropMetrics {
  if (
    !Number.isSafeInteger(sampleWidth) ||
    sampleWidth <= 0 ||
    !Number.isSafeInteger(sampleHeight) ||
    sampleHeight <= 0 ||
    !Number.isFinite(originalWidth) ||
    originalWidth <= 0 ||
    !Number.isFinite(originalHeight) ||
    originalHeight <= 0 ||
    rgba.length < sampleWidth * sampleHeight * 4
  ) {
    return zeroCropMetrics();
  }

  const fullMetrics = analyzeRegion(
    rgba,
    sampleWidth,
    sampleHeight,
    0,
    sampleWidth,
  );

  if (
    originalWidth / originalHeight >=
      ENGINE_BUDGETS.SPLIT_SPREAD_ASPECT_RATIO &&
    sampleWidth >= 2
  ) {
    const midX = Math.floor(sampleWidth / 2);
    const leftMetrics = analyzeRegion(rgba, sampleWidth, sampleHeight, 0, midX);
    const rightMetrics = analyzeRegion(
      rgba,
      sampleWidth,
      sampleHeight,
      midX,
      sampleWidth,
    );
    return {
      outer: fullMetrics.outer,
      darkOnly: fullMetrics.darkOnly,
      leftHalfOuter: leftMetrics.outer,
      rightHalfOuter: rightMetrics.outer,
    };
  }

  return fullMetrics;
}
