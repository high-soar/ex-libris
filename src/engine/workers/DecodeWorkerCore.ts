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
  getContext(contextId: "2d"): DecodeCropCanvas2DContextLike | null;
}

export interface DecodeWorkerDeps extends DecompressZipSliceDeps {
  readonly createImageBitmap?: (blob: Blob) => Promise<ImageBitmap>;
  readonly createOffscreenCanvas?:
    ((width: number, height: number) => DecodeOffscreenCanvasLike) | null;
}

export class DecodeWorkerCore implements DecodeWorkerApi {
  private readonly decodeBitmap: (blob: Blob) => Promise<ImageBitmap>;
  private readonly decompressDeps: DecompressZipSliceDeps;

  constructor(deps: DecodeWorkerDeps = {}) {
    this.decodeBitmap =
      deps.createImageBitmap ?? ((blob) => createImageBitmap(blob));
    this.decompressDeps = {
      createDecompressionStream: deps.createDecompressionStream,
    };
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

      return {
        bitmap,
        width: bitmap.width,
        height: bitmap.height,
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
