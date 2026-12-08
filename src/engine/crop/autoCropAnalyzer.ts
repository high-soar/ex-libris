import type { CropEdgeInsets, PageCropMetrics } from "../types";

export const ZERO_CROP_INSETS: CropEdgeInsets = {
  left: 0,
  right: 0,
  top: 0,
  bottom: 0,
};

export function analyzePageCropMetrics(
  _rgba: Uint8ClampedArray | Uint8Array,
  _sampleWidth: number,
  _sampleHeight: number,
  _originalWidth: number,
  _originalHeight: number,
): PageCropMetrics {
  return {
    outer: { ...ZERO_CROP_INSETS },
    darkOnly: { ...ZERO_CROP_INSETS },
  };
}
