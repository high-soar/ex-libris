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

function isMarginLine(
  rgba: Uint8ClampedArray | Uint8Array,
  startOffset: number,
  byteStep: number,
  length: number,
  mode: "dark" | "light",
): boolean {
  let matched = 0;
  let offset = startOffset;
  for (let i = 0; i < length; i += 1) {
    const r = rgba[offset];
    const g = rgba[offset + 1];
    const b = rgba[offset + 2];
    const a = rgba[offset + 3];
    if (mode === "dark") {
      if (a !== 0) {
        const lum = 0.299 * r + 0.587 * g + 0.114 * b;
        if (lum <= DARK_LUMINANCE_THRESHOLD) {
          matched += 1;
        }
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

function scanRowMargins(
  rgba: Uint8ClampedArray | Uint8Array,
  sampleWidth: number,
  yStart: number,
  yEnd: number,
  xStart: number,
  xEnd: number,
  mode: "dark" | "light",
): { readonly leading: number; readonly trailing: number } {
  const rowWidth = xEnd - xStart;
  let leading = 0;
  for (let y = yStart; y < yEnd; y += 1) {
    if (
      !isMarginLine(rgba, (y * sampleWidth + xStart) * 4, 4, rowWidth, mode)
    ) {
      break;
    }
    leading += 1;
  }
  let trailing = 0;
  for (let y = yEnd - 1; y >= yStart + leading; y -= 1) {
    if (
      !isMarginLine(rgba, (y * sampleWidth + xStart) * 4, 4, rowWidth, mode)
    ) {
      break;
    }
    trailing += 1;
  }
  return { leading, trailing };
}

function scanColMargins(
  rgba: Uint8ClampedArray | Uint8Array,
  sampleWidth: number,
  xStart: number,
  xEnd: number,
  yStart: number,
  yEnd: number,
  mode: "dark" | "light",
): { readonly leading: number; readonly trailing: number } {
  const colHeight = yEnd - yStart;
  const colStep = sampleWidth * 4;
  let leading = 0;
  for (let x = xStart; x < xEnd; x += 1) {
    if (
      !isMarginLine(
        rgba,
        (yStart * sampleWidth + x) * 4,
        colStep,
        colHeight,
        mode,
      )
    ) {
      break;
    }
    leading += 1;
  }
  let trailing = 0;
  for (let x = xEnd - 1; x >= xStart + leading; x -= 1) {
    if (
      !isMarginLine(
        rgba,
        (yStart * sampleWidth + x) * 4,
        colStep,
        colHeight,
        mode,
      )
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

function analyzeRegion(
  rgba: Uint8ClampedArray | Uint8Array,
  sampleWidth: number,
  sampleHeight: number,
  xStart: number,
  xEnd: number,
): { readonly outer: CropEdgeInsets; readonly darkOnly: CropEdgeInsets } {
  const regionWidth = xEnd - xStart;
  const regionHeight = sampleHeight;

  const darkY = scanRowMargins(
    rgba,
    sampleWidth,
    0,
    regionHeight,
    xStart,
    xEnd,
    "dark",
  );
  const darkX = scanColMargins(
    rgba,
    sampleWidth,
    xStart,
    xEnd,
    0,
    regionHeight,
    "dark",
  );

  if (
    darkY.leading + darkY.trailing >= regionHeight ||
    darkX.leading + darkX.trailing >= regionWidth
  ) {
    return {
      outer: { ...ZERO_CROP_INSETS },
      darkOnly: { ...ZERO_CROP_INSETS },
    };
  }

  const innerXStart = xStart + darkX.leading;
  const innerXEnd = xEnd - darkX.trailing;
  const innerYStart = darkY.leading;
  const innerYEnd = regionHeight - darkY.trailing;
  const innerWidth = innerXEnd - innerXStart;
  const innerHeight = innerYEnd - innerYStart;

  const lightY = scanRowMargins(
    rgba,
    sampleWidth,
    innerYStart,
    innerYEnd,
    innerXStart,
    innerXEnd,
    "light",
  );
  const lightX = scanColMargins(
    rgba,
    sampleWidth,
    innerXStart,
    innerXEnd,
    innerYStart,
    innerYEnd,
    "light",
  );

  if (
    lightY.leading + lightY.trailing >= innerHeight ||
    lightX.leading + lightX.trailing >= innerWidth
  ) {
    return {
      outer: { ...ZERO_CROP_INSETS },
      darkOnly: { ...ZERO_CROP_INSETS },
    };
  }

  const darkOnly: CropEdgeInsets = {
    left: clampEdgeRatio(darkX.leading / regionWidth),
    right: clampEdgeRatio(darkX.trailing / regionWidth),
    top: clampEdgeRatio(darkY.leading / regionHeight),
    bottom: clampEdgeRatio(darkY.trailing / regionHeight),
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
      regionHeight,
      darkOnly.top,
    ),
    bottom: computeOuterInset(
      darkY.trailing,
      lightY.trailing,
      regionHeight,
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
    return {
      outer: { ...ZERO_CROP_INSETS },
      darkOnly: { ...ZERO_CROP_INSETS },
    };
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
