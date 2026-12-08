import { ENGINE_BUDGETS } from "../constants";
import { analyzePageCropMetrics } from "../crop/autoCropAnalyzer";
import type {
  DecodeWorkerApi,
  PageCropMetrics,
  ZipCompressionMethod,
} from "../types";
import {
  computeMaxDecompressedBytes,
  decompressZipSlice,
  type DecompressZipSliceDeps,
} from "../zip/decompressSlice";
import { ZipArchiveError } from "../zip/errors";

export interface DecodeCropCanvas2DContextLike {
  drawImage(
    image: ImageBitmap,
    dx: number,
    dy: number,
    dw: number,
    dh: number,
  ): void;
  getImageData(
    sx: number,
    sy: number,
    sw: number,
    sh: number,
  ): {
    readonly data: Uint8ClampedArray | Uint8Array;
  };
}

export interface DecodeOffscreenCanvasLike {
  getContext(
    contextId: "2d",
    options?: { readonly willReadFrequently?: boolean },
  ): DecodeCropCanvas2DContextLike | null;
}

export interface DecodeWorkerDeps extends DecompressZipSliceDeps {
  readonly createImageBitmap?: (blob: Blob) => Promise<ImageBitmap>;
  readonly createOffscreenCanvas?:
    ((width: number, height: number) => DecodeOffscreenCanvasLike) | null;
}

export class DecodeWorkerCore implements DecodeWorkerApi {
  private readonly decodeBitmap: (blob: Blob) => Promise<ImageBitmap>;
  private readonly createOffscreenCanvas?: (
    width: number,
    height: number,
  ) => DecodeOffscreenCanvasLike;
  private readonly decompressDeps: DecompressZipSliceDeps;

  constructor(deps: DecodeWorkerDeps = {}) {
    this.decodeBitmap =
      deps.createImageBitmap ?? ((blob) => createImageBitmap(blob));
    this.createOffscreenCanvas =
      deps.createOffscreenCanvas !== undefined
        ? (deps.createOffscreenCanvas ?? undefined)
        : typeof OffscreenCanvas !== "undefined"
          ? (width, height) => new OffscreenCanvas(width, height)
          : undefined;
    this.decompressDeps = {
      createDecompressionStream: deps.createDecompressionStream,
    };
  }

  private analyzeBitmapCropMetrics(
    bitmap: ImageBitmap,
  ): PageCropMetrics | undefined {
    if (this.createOffscreenCanvas === undefined) {
      return undefined;
    }
    if (
      !Number.isFinite(bitmap.width) ||
      !Number.isFinite(bitmap.height) ||
      bitmap.width <= 0 ||
      bitmap.height <= 0
    ) {
      return undefined;
    }

    try {
      const longEdge = Math.max(bitmap.width, bitmap.height);
      const scale =
        longEdge > ENGINE_BUDGETS.AUTO_CROP_MAX_ANALYSIS_EDGE_PX
          ? ENGINE_BUDGETS.AUTO_CROP_MAX_ANALYSIS_EDGE_PX / longEdge
          : 1;
      const sampleWidth = Math.max(1, Math.round(bitmap.width * scale));
      const sampleHeight = Math.max(1, Math.round(bitmap.height * scale));
      const canvas = this.createOffscreenCanvas(sampleWidth, sampleHeight);
      const ctx = canvas.getContext("2d", { willReadFrequently: true });
      if (ctx === null) {
        return undefined;
      }
      ctx.drawImage(bitmap, 0, 0, sampleWidth, sampleHeight);
      const imageData = ctx.getImageData(0, 0, sampleWidth, sampleHeight);
      return analyzePageCropMetrics(
        imageData.data,
        sampleWidth,
        sampleHeight,
        bitmap.width,
        bitmap.height,
      );
    } catch {
      return undefined;
    }
  }

  async decodePageSlice(
    compressedData: Uint8Array,
    compressionMethod: ZipCompressionMethod,
    expectedUncompressedSize?: number,
  ): Promise<{
    bitmap: ImageBitmap;
    width: number;
    height: number;
    readonly cropMetrics?: PageCropMetrics;
  }> {
    try {
      const rawBytes = await decompressZipSlice(
        compressedData,
        compressionMethod,
        {
          ...this.decompressDeps,
          maxUncompressedBytes: computeMaxDecompressedBytes(
            expectedUncompressedSize,
          ),
        },
      );
      const blob = new Blob([rawBytes as Uint8Array<ArrayBuffer>]);
      const bitmap = await this.decodeBitmap(blob);
      const cropMetrics = this.analyzeBitmapCropMetrics(bitmap);

      return {
        bitmap,
        width: bitmap.width,
        height: bitmap.height,
        ...(cropMetrics !== undefined ? { cropMetrics } : {}),
      };
    } catch (error) {
      throw new ZipArchiveError(
        "DECODE_FAILED",
        "画像ページの伸長またはデコードに失敗しました",
        error,
      );
    }
  }
}
