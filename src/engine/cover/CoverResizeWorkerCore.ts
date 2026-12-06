import type { CoverCropMode } from "../../storage/types";
import { ENGINE_BUDGETS } from "../constants";
import type { ZipCompressionMethod } from "../types";
import {
  computeMaxDecompressedBytes,
  decompressZipSlice,
  type DecompressZipSliceDeps,
} from "../zip/decompressSlice";
import { ZipArchiveError } from "../zip/errors";
import type {
  CoverResizeWorkerApi,
  EncodeCoverWebpOptions,
  EncodeCoverWebpResult,
} from "./types";

export interface CoverCropRect {
  readonly sx: number;
  readonly sy: number;
  readonly sw: number;
  readonly sh: number;
}

export function resolveCoverCropRect(
  sourceWidth: number,
  sourceHeight: number,
  cropMode: CoverCropMode = "auto",
): CoverCropRect {
  const effectiveMode =
    cropMode === "auto"
      ? sourceWidth / sourceHeight >=
        ENGINE_BUDGETS.COVER_AUTO_SPREAD_ASPECT_RATIO
        ? "left-half"
        : "full"
      : cropMode;
  if (effectiveMode === "full" || sourceWidth <= 1) {
    return { sx: 0, sy: 0, sw: sourceWidth, sh: sourceHeight };
  }
  const halfWidth = Math.floor(sourceWidth / 2);
  if (effectiveMode === "left-half") {
    return { sx: 0, sy: 0, sw: halfWidth, sh: sourceHeight };
  }
  return {
    sx: halfWidth,
    sy: 0,
    sw: sourceWidth - halfWidth,
    sh: sourceHeight,
  };
}

export interface CoverCanvas2DContextLike {
  imageSmoothingEnabled: boolean;
  imageSmoothingQuality: ImageSmoothingQuality;
  drawImage(
    image: ImageBitmap,
    sx: number,
    sy: number,
    sw: number,
    sh: number,
    dx: number,
    dy: number,
    dw: number,
    dh: number,
  ): void;
}

export interface CoverOffscreenCanvasLike {
  getContext(contextId: "2d"): CoverCanvas2DContextLike | null;
  convertToBlob(options?: ImageEncodeOptions): Promise<Blob>;
}

export interface CoverResizeWorkerDeps extends DecompressZipSliceDeps {
  readonly createImageBitmap?: (blob: Blob) => Promise<ImageBitmap>;
  readonly createOffscreenCanvas?: (
    width: number,
    height: number,
  ) => CoverOffscreenCanvasLike;
}

export class CoverResizeWorkerCore implements CoverResizeWorkerApi {
  private readonly decodeBitmap: (blob: Blob) => Promise<ImageBitmap>;
  private readonly createOffscreenCanvas: (
    width: number,
    height: number,
  ) => CoverOffscreenCanvasLike;
  private readonly decompressDeps: DecompressZipSliceDeps;

  constructor(deps: CoverResizeWorkerDeps = {}) {
    this.decodeBitmap =
      deps.createImageBitmap ?? ((blob) => createImageBitmap(blob));
    this.createOffscreenCanvas =
      deps.createOffscreenCanvas ??
      ((width, height) => new OffscreenCanvas(width, height));
    this.decompressDeps = {
      createDecompressionStream: deps.createDecompressionStream,
    };
  }

  async encodeCoverWebp(
    compressedData: Uint8Array,
    compressionMethod: ZipCompressionMethod,
    options?: EncodeCoverWebpOptions,
  ): Promise<EncodeCoverWebpResult> {
    try {
      const rawBytes = await decompressZipSlice(
        compressedData,
        compressionMethod,
        {
          ...this.decompressDeps,
          maxUncompressedBytes: computeMaxDecompressedBytes(
            options?.expectedUncompressedSize,
          ),
        },
      );
      const sourceBlob = new Blob([rawBytes as Uint8Array<ArrayBuffer>]);
      const bitmap = await this.decodeBitmap(sourceBlob);

      try {
        if (
          !Number.isFinite(bitmap.width) ||
          !Number.isFinite(bitmap.height) ||
          bitmap.width <= 0 ||
          bitmap.height <= 0
        ) {
          throw new ZipArchiveError(
            "DECODE_FAILED",
            `不正な表紙画像サイズです: width=${bitmap.width}, height=${bitmap.height}`,
          );
        }

        const cropRect = resolveCoverCropRect(
          bitmap.width,
          bitmap.height,
          options?.cropMode,
        );
        const maxLongEdge =
          options?.maxLongEdgePx ?? ENGINE_BUDGETS.COVER_MAX_LONG_EDGE_PX;
        const longEdge = Math.max(cropRect.sw, cropRect.sh);
        const scale = longEdge > maxLongEdge ? maxLongEdge / longEdge : 1;
        const targetWidth = Math.max(1, Math.round(cropRect.sw * scale));
        const targetHeight = Math.max(1, Math.round(cropRect.sh * scale));

        const canvas = this.createOffscreenCanvas(targetWidth, targetHeight);
        const ctx = canvas.getContext("2d");
        if (ctx === null) {
          throw new ZipArchiveError(
            "DECODE_FAILED",
            "表紙縮小用2Dコンテキストの取得に失敗しました",
          );
        }

        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = "high";
        ctx.drawImage(
          bitmap,
          cropRect.sx,
          cropRect.sy,
          cropRect.sw,
          cropRect.sh,
          0,
          0,
          targetWidth,
          targetHeight,
        );

        const webpQuality =
          options?.webpQuality ?? ENGINE_BUDGETS.COVER_WEBP_QUALITY;
        const webpBlob = await canvas.convertToBlob({
          type: "image/webp",
          quality: webpQuality,
        });
        if (webpBlob.size <= 0) {
          throw new ZipArchiveError(
            "DECODE_FAILED",
            "空の表紙WebPが生成されました",
          );
        }

        return {
          blob: webpBlob,
          width: targetWidth,
          height: targetHeight,
        };
      } finally {
        bitmap.close();
      }
    } catch (error) {
      if (error instanceof ZipArchiveError) {
        throw error;
      }
      throw new ZipArchiveError(
        "DECODE_FAILED",
        "表紙画像の伸長またはWebP縮小変換に失敗しました",
        error,
      );
    }
  }
}
