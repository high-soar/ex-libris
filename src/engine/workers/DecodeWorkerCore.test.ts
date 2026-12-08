import { deflateSync } from "fflate";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ZipArchiveError } from "../zip/errors";
import { DecodeWorkerCore } from "./DecodeWorkerCore";

function createFakeBitmap(width = 800, height = 1200): ImageBitmap {
  return {
    width,
    height,
    close: vi.fn(),
  } as unknown as ImageBitmap;
}

describe("DecodeWorkerCore", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("Store(0)圧縮データをそのままBlob化してImageBitmapへデコードできること (AC-ENG-06)", async () => {
    const rawImage = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4]);
    const fakeBitmap = createFakeBitmap(1024, 1536);
    const decodeSpy = vi.fn(async (blob: Blob) => {
      expect(new Uint8Array(await blob.arrayBuffer())).toEqual(rawImage);
      return fakeBitmap;
    });

    const core = new DecodeWorkerCore({ createImageBitmap: decodeSpy });
    const result = await core.decodePageSlice(rawImage, 0);

    expect(decodeSpy).toHaveBeenCalledTimes(1);
    expect(result).toEqual({
      bitmap: fakeBitmap,
      width: 1024,
      height: 1536,
    });
  });

  it("Deflate(8)をDecompressionStream('deflate-raw')優先で伸長してデコードできること (AC-ENG-06)", async () => {
    const rawImage = new Uint8Array([10, 20, 30, 40, 50, 60, 70, 80]);
    const deflated = deflateSync(rawImage);
    const fakeBitmap = createFakeBitmap(640, 960);

    const decodeSpy = vi.fn(async (blob: Blob) => {
      expect(new Uint8Array(await blob.arrayBuffer())).toEqual(rawImage);
      return fakeBitmap;
    });
    const streamSpy = vi.fn(
      (format: "deflate-raw") => new DecompressionStream(format),
    );

    const core = new DecodeWorkerCore({
      createImageBitmap: decodeSpy,
      createDecompressionStream: streamSpy,
    });
    const result = await core.decodePageSlice(deflated, 8);

    expect(streamSpy).toHaveBeenCalledWith("deflate-raw");
    expect(result).toEqual({
      bitmap: fakeBitmap,
      width: 640,
      height: 960,
    });

    const defaultStreamCore = new DecodeWorkerCore({
      createImageBitmap: decodeSpy,
    });
    const defaultResult = await defaultStreamCore.decodePageSlice(deflated, 8);
    expect(defaultResult.bitmap).toBe(fakeBitmap);
  });

  it("DecompressionStream非対応環境や失敗時はfflate.inflateSyncへフォールバックすること (AC-ENG-06)", async () => {
    const rawImage = new Uint8Array([1, 3, 5, 7, 9, 11, 13, 15]);
    const deflated = deflateSync(rawImage);
    const fakeBitmap = createFakeBitmap(500, 700);

    // 1. DecompressionStreamが存在しない環境 (globalThis stub)
    vi.stubGlobal("DecompressionStream", undefined);
    const globalStubDecode = vi.fn(async (blob: Blob) => {
      expect(new Uint8Array(await blob.arrayBuffer())).toEqual(rawImage);
      return fakeBitmap;
    });
    vi.stubGlobal("createImageBitmap", globalStubDecode);

    const noStreamCore = new DecodeWorkerCore();
    const res1 = await noStreamCore.decodePageSlice(deflated, 8);
    expect(res1.bitmap).toBe(fakeBitmap);

    // 2. createDecompressionStreamがnull注入された場合
    const nullStreamCore = new DecodeWorkerCore({
      createImageBitmap: globalStubDecode,
      createDecompressionStream: null,
    });
    const res2 = await nullStreamCore.decodePageSlice(deflated, 8);
    expect(res2.bitmap).toBe(fakeBitmap);

    // 3. DecompressionStream実行中にエラーとなった場合のフォールバック
    const failingStreamCore = new DecodeWorkerCore({
      createImageBitmap: globalStubDecode,
      createDecompressionStream: () => {
        throw new Error("deflate-raw unsupported");
      },
    });
    const res3 = await failingStreamCore.decodePageSlice(deflated, 8);
    expect(res3.bitmap).toBe(fakeBitmap);
  });

  it("伸長またはcreateImageBitmapに失敗した場合はZipArchiveError('DECODE_FAILED')を送出すること (AC-ENG-06)", async () => {
    const badDeflate = new Uint8Array([0xff, 0xff, 0xff, 0xff]);
    const core1 = new DecodeWorkerCore({
      createImageBitmap: vi.fn(async () => createFakeBitmap()),
      createDecompressionStream: null,
    });

    await expect(core1.decodePageSlice(badDeflate, 8)).rejects.toBeInstanceOf(
      ZipArchiveError,
    );
    await expect(core1.decodePageSlice(badDeflate, 8)).rejects.toMatchObject({
      code: "DECODE_FAILED",
    });

    const core2 = new DecodeWorkerCore({
      createImageBitmap: vi.fn(async () => {
        throw new Error("Invalid image data");
      }),
    });

    await expect(
      core2.decodePageSlice(new Uint8Array([1, 2, 3]), 0),
    ).rejects.toMatchObject({
      name: "ZipArchiveError",
      code: "DECODE_FAILED",
    });
  });

  it("expectedUncompressedSizeを大幅に超過するZip Bomb相当の圧縮スライスをDECODE_FAILEDで遮断すること (R1-11)", async () => {
    const bombPayload = new Uint8Array(16_384).fill(0x55);
    const deflatedBomb = deflateSync(bombPayload);
    const decodeSpy = vi.fn(async () => createFakeBitmap());
    const core = new DecodeWorkerCore({
      createImageBitmap: decodeSpy,
      createDecompressionStream: null,
    });

    await expect(
      core.decodePageSlice(deflatedBomb, 8, 512),
    ).rejects.toMatchObject({
      name: "ZipArchiveError",
      code: "DECODE_FAILED",
    });
    expect(decodeSpy).not.toHaveBeenCalled();
  });

  it("createOffscreenCanvasで長辺256px以下へ縮小解析してcropMetricsを返し、未対応・nullコンテキスト・非正寸法・例外時は失敗せずundefinedへ安全フォールバックすること (AC-ENG-08, AC-ENG-17)", async () => {
    const rawImage = new Uint8Array([1, 2, 3, 4]);
    const makeSpreadRgba = (w: number, h: number) => {
      const data = new Uint8ClampedArray(w * h * 4).fill(255);
      for (let y = 10; y < h - 10; y += 1) {
        for (let x = 20; x < w - 20; x += 1) {
          const offset = (y * w + x) * 4;
          data[offset] = 90;
          data[offset + 1] = 100;
          data[offset + 2] = 110;
          data[offset + 3] = 255;
        }
      }
      return data;
    };

    // 1. 注入 createOffscreenCanvas で長辺 256px に縮小描画し cropMetrics 算出
    const landscapeBitmap = createFakeBitmap(2000, 1000);
    const drawImageSpy = vi.fn();
    const getImageDataSpy = vi.fn(
      (_sx: number, _sy: number, sw: number, sh: number) => ({
        data: makeSpreadRgba(sw, sh),
      }),
    );
    const getContextSpy = vi.fn(() => ({
      drawImage: drawImageSpy,
      getImageData: getImageDataSpy,
    }));
    const createCanvasSpy = vi.fn(() => ({
      getContext: getContextSpy,
    }));
    const coreWithCanvas = new DecodeWorkerCore({
      createImageBitmap: vi.fn(async () => landscapeBitmap),
      createOffscreenCanvas: createCanvasSpy,
    });

    const spreadResult = await coreWithCanvas.decodePageSlice(rawImage, 0);
    expect(createCanvasSpy).toHaveBeenCalledWith(256, 128);
    expect(getContextSpy).toHaveBeenCalledWith("2d", {
      willReadFrequently: true,
    });
    expect(drawImageSpy).toHaveBeenCalledWith(landscapeBitmap, 0, 0, 256, 128);
    expect(getImageDataSpy).toHaveBeenCalledWith(0, 0, 256, 128);
    expect(spreadResult.cropMetrics).toBeDefined();
    expect(spreadResult.cropMetrics!.outer.left).toBeCloseTo(
      20 / 256 - 0.005,
      6,
    );
    expect(spreadResult.cropMetrics!.leftHalfOuter).toBeDefined();
    expect(spreadResult.cropMetrics!.rightHalfOuter).toBeDefined();

    // 2. 長辺 <= 256px の画像は拡大せず原寸のまま解析すること
    const smallBitmap = createFakeBitmap(160, 240);
    const smallCanvasSpy = vi.fn(() => ({
      getContext: vi.fn(() => ({
        drawImage: vi.fn(),
        getImageData: vi.fn(
          (_sx: number, _sy: number, sw: number, sh: number) => ({
            data: makeSpreadRgba(sw, sh),
          }),
        ),
      })),
    }));
    const smallCore = new DecodeWorkerCore({
      createImageBitmap: vi.fn(async () => smallBitmap),
      createOffscreenCanvas: smallCanvasSpy,
    });
    const smallResult = await smallCore.decodePageSlice(rawImage, 0);
    expect(smallCanvasSpy).toHaveBeenCalledWith(160, 240);
    expect(smallResult.cropMetrics?.leftHalfOuter).toBeUndefined();

    // 3. globalThis.OffscreenCanvas 既定経路
    const globalGetContextSpy = vi.fn(() => ({
      drawImage: vi.fn(),
      getImageData: vi.fn(
        (_sx: number, _sy: number, sw: number, sh: number) => ({
          data: makeSpreadRgba(sw, sh),
        }),
      ),
    }));
    class MockGlobalOffscreenCanvas {
      readonly width: number;
      readonly height: number;
      constructor(width: number, height: number) {
        this.width = width;
        this.height = height;
      }
      getContext = globalGetContextSpy;
    }
    vi.stubGlobal("OffscreenCanvas", MockGlobalOffscreenCanvas);
    const defaultCanvasCore = new DecodeWorkerCore({
      createImageBitmap: vi.fn(async () => createFakeBitmap(512, 1024)),
    });
    const defaultRes = await defaultCanvasCore.decodePageSlice(rawImage, 0);
    expect(defaultRes.cropMetrics).toBeDefined();
    expect(globalGetContextSpy).toHaveBeenCalledWith("2d", {
      willReadFrequently: true,
    });

    // 4. createOffscreenCanvas === null / getContext("2d") === null / 非正寸法 / 例外時はデコード成功のまま cropMetrics: undefined
    const nullCanvasCore = new DecodeWorkerCore({
      createImageBitmap: vi.fn(async () => createFakeBitmap(800, 1200)),
      createOffscreenCanvas: null,
    });
    expect(
      (await nullCanvasCore.decodePageSlice(rawImage, 0)).cropMetrics,
    ).toBeUndefined();

    const nullCtxCore = new DecodeWorkerCore({
      createImageBitmap: vi.fn(async () => createFakeBitmap(800, 1200)),
      createOffscreenCanvas: () => ({ getContext: () => null }),
    });
    expect(
      (await nullCtxCore.decodePageSlice(rawImage, 0)).cropMetrics,
    ).toBeUndefined();

    const zeroDimCore = new DecodeWorkerCore({
      createImageBitmap: vi.fn(async () => createFakeBitmap(0, 1200)),
      createOffscreenCanvas: createCanvasSpy,
    });
    const zeroDimResult = await zeroDimCore.decodePageSlice(rawImage, 0);
    expect(zeroDimResult.width).toBe(0);
    expect(zeroDimResult.cropMetrics).toBeUndefined();

    const throwingCore = new DecodeWorkerCore({
      createImageBitmap: vi.fn(async () => createFakeBitmap(800, 1200)),
      createOffscreenCanvas: () => {
        throw new Error("OffscreenCanvas failed");
      },
    });
    const throwingResult = await throwingCore.decodePageSlice(rawImage, 0);
    expect(throwingResult.width).toBe(800);
    expect(throwingResult.cropMetrics).toBeUndefined();
  });
});
