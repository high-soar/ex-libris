import { composeStories } from "@storybook/react";
import { act, render, screen, waitFor } from "@testing-library/react";
import { Profiler, StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { diagnosticLogger } from "../diagnostics/diagnosticLogger";
import type { DecodedPageFrame, PageCropMetrics } from "../engine/types";
import { ReaderCanvas, type ReaderCanvasHandle } from "./ReaderCanvas";
import * as stories from "./ReaderCanvas.stories";
import * as WebGLRendererCoreModule from "./WebGLRendererCore";
import { DEFAULT_CAMERA_TRANSFORM } from "./cameraTransform";
import { DEFAULT_SHADER_CORRECTION_PARAMS } from "./shaderParams";
import type {
  ReaderCameraTransform,
  RenderSlotFrame,
  ShaderCorrectionParams,
} from "./types";

const {
  Default,
  SingleSlot,
  SplitHalfSlot,
  WithAutoCrop,
  WithShaderCorrection,
  Zoomed2x,
  FilmstripMidSlide,
  SpreadSlots,
  AsyncOversizedPending,
  ContextLost,
  UnsupportedEnvironment,
} = composeStories(stories);

function createFakeBitmap(width = 800, height = 1200): ImageBitmap {
  return {
    width,
    height,
    close: vi.fn(),
  } as unknown as ImageBitmap;
}

function createReadyFrame(
  pageIndex: number,
  epoch: number,
  bitmap = createFakeBitmap(),
  cropMetrics?: PageCropMetrics,
): Extract<DecodedPageFrame, { status: "ready" }> {
  return {
    status: "ready",
    pageIndex,
    epoch,
    width: bitmap.width,
    height: bitmap.height,
    bitmap,
    ...(cropMetrics !== undefined ? { cropMetrics } : {}),
  };
}

function createErrorFrame(
  pageIndex: number,
  epoch: number,
): Extract<DecodedPageFrame, { status: "error" }> {
  return {
    status: "error",
    pageIndex,
    epoch,
    errorCode: "DECODE_FAILED",
    message: "decode failed",
  };
}

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function flushMicrotasks(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

function mockCanvasBoundingRect(width: number, height: number) {
  return vi
    .spyOn(HTMLCanvasElement.prototype, "getBoundingClientRect")
    .mockReturnValue({
      width,
      height,
      top: 0,
      left: 0,
      bottom: height,
      right: width,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });
}

interface MockCanvasGLOptions {
  failCompile?: boolean;
  throwNonErrorOnCreateShader?: boolean;
  failOnSecondInit?: boolean;
  maxTextureSize?: number;
}

function createMockWebGL2Context(options: MockCanvasGLOptions = {}) {
  let shaderInitCount = 0;
  let textureSeq = 0;
  const canvasState = { width: 300, height: 150 };
  const MAX_TEXTURE_SIZE = 0x0d33;

  const gl = {
    VERTEX_SHADER: 0x8b31,
    FRAGMENT_SHADER: 0x8b30,
    COMPILE_STATUS: 0x8b81,
    LINK_STATUS: 0x8b82,
    ARRAY_BUFFER: 0x8892,
    STATIC_DRAW: 0x88e4,
    FLOAT: 0x1406,
    MAX_VIEWPORT_DIMS: 0x0d3a,
    MAX_TEXTURE_SIZE,
    COLOR_BUFFER_BIT: 0x4000,
    TEXTURE0: 0x84c0,
    TEXTURE_2D: 0x0de1,
    UNPACK_ALIGNMENT: 0x0cf5,
    RGBA: 0x1908,
    UNSIGNED_BYTE: 0x1401,
    TEXTURE_MIN_FILTER: 0x2801,
    TEXTURE_MAG_FILTER: 0x2800,
    TEXTURE_WRAP_S: 0x2802,
    TEXTURE_WRAP_T: 0x2803,
    LINEAR_MIPMAP_LINEAR: 0x2703,
    LINEAR: 0x2601,
    CLAMP_TO_EDGE: 0x812f,
    TRIANGLE_STRIP: 0x0005,
    canvas: canvasState,
    isContextLost: vi.fn(() => false),
    createShader: vi.fn((type: number) => {
      if (type === 0x8b31) {
        shaderInitCount += 1;
      }
      if (options.throwNonErrorOnCreateShader) {
        throw "raw shader string error";
      }
      if (options.failOnSecondInit && shaderInitCount >= 2) {
        throw new Error("再初期化失敗");
      }
      return { type } as unknown as WebGLShader;
    }),
    shaderSource: vi.fn(),
    compileShader: vi.fn(),
    getShaderParameter: vi.fn(() => !options.failCompile),
    getShaderInfoLog: vi.fn(() => "compile error"),
    deleteShader: vi.fn(),
    createProgram: vi.fn(() => ({}) as WebGLProgram),
    attachShader: vi.fn(),
    linkProgram: vi.fn(),
    getProgramParameter: vi.fn(() => true),
    getProgramInfoLog: vi.fn(() => ""),
    deleteProgram: vi.fn(),
    getAttribLocation: vi.fn((_p: WebGLProgram, name: string) =>
      name === "a_position" ? 0 : 1,
    ),
    getUniformLocation: vi.fn((_p: WebGLProgram, name: string) => ({
      name,
    })) as unknown as (
      program: WebGLProgram,
      name: string,
    ) => WebGLUniformLocation,
    createVertexArray: vi.fn(() => ({}) as WebGLVertexArrayObject),
    deleteVertexArray: vi.fn(),
    bindVertexArray: vi.fn(),
    createBuffer: vi.fn(() => ({}) as WebGLBuffer),
    deleteBuffer: vi.fn(),
    bindBuffer: vi.fn(),
    bufferData: vi.fn(),
    enableVertexAttribArray: vi.fn(),
    vertexAttribPointer: vi.fn(),
    getParameter: vi.fn((pname: number) =>
      pname === MAX_TEXTURE_SIZE
        ? (options.maxTextureSize ?? 4096)
        : new Int32Array([4096, 4096]),
    ),
    clearColor: vi.fn(),
    clear: vi.fn(),
    viewport: vi.fn(),
    createTexture: vi.fn(() => {
      textureSeq += 1;
      return { id: textureSeq } as unknown as WebGLTexture;
    }),
    deleteTexture: vi.fn(),
    activeTexture: vi.fn(),
    bindTexture: vi.fn(),
    pixelStorei: vi.fn(),
    texImage2D: vi.fn(),
    generateMipmap: vi.fn(),
    texParameteri: vi.fn(),
    useProgram: vi.fn(),
    uniform2f: vi.fn(),
    uniform1f: vi.fn(),
    uniform1i: vi.fn(),
    drawArrays: vi.fn(),
  };

  return {
    gl: gl as unknown as WebGL2RenderingContext,
    mocks: gl,
  };
}

describe("ReaderCanvas", () => {
  const originalDprDescriptor = Object.getOwnPropertyDescriptor(
    window,
    "devicePixelRatio",
  );

  beforeEach(() => {
    diagnosticLogger.clear();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    if (originalDprDescriptor) {
      Object.defineProperty(window, "devicePixelRatio", originalDprDescriptor);
    } else {
      Reflect.deleteProperty(window, "devicePixelRatio");
    }
  });

  it("全Storybookストーリーを描画でき2スロット見開き・非同期待機・コンテキストロスト・非対応状態を検証すること (AC-GL-02, AC-GL-05, AC-GL-07, AC-GL-08)", async () => {
    const getContextSpy = vi
      .spyOn(HTMLCanvasElement.prototype, "getContext")
      .mockReturnValue(null);

    const { unmount: unmountDefault } = render(<Default />);
    const defaultCanvas = screen.getByTestId("reader-canvas");
    expect(defaultCanvas).toHaveAttribute("data-webgl-status", "error");
    expect(defaultCanvas).toHaveAttribute(
      "data-shader-params",
      "0.00,1.00,0.00,1.00",
    );
    expect(defaultCanvas).toHaveAttribute("data-auto-crop", "false");
    expect(defaultCanvas).toHaveAttribute("data-zoom", "1.00");
    expect(defaultCanvas).toHaveAttribute("data-pan-x", "0");
    expect(defaultCanvas).toHaveAttribute("data-pan-y", "0");
    expect(defaultCanvas).toHaveAttribute("data-slide-offset-px", "0");
    expect(defaultCanvas).toHaveAttribute("data-filmstrip-active", "false");
    expect(defaultCanvas).toHaveAttribute("data-rendered-page", "");
    expect(defaultCanvas).toHaveAttribute("data-rendered-pages", "");
    expect(defaultCanvas).toHaveAttribute("data-rendered-slots", "");
    expect(defaultCanvas).toHaveAttribute("data-rendered-uv-rects", "");
    expect(defaultCanvas).toHaveAttribute("data-rendered-epoch", "");
    expect(getContextSpy).toHaveBeenCalledWith(
      "webgl2",
      expect.objectContaining({ alpha: false }),
    );
    unmountDefault();

    const { gl: glSingle } = createMockWebGL2Context();
    const { unmount: unmountSingle } = render(
      <SingleSlot getWebGL2Context={() => glSingle} />,
    );
    const singleCanvas = screen.getByTestId("reader-canvas");
    expect(singleCanvas).toHaveAttribute("data-webgl-status", "ready");
    expect(singleCanvas).toHaveAttribute(
      "data-shader-params",
      "0.00,1.00,0.00,1.00",
    );
    expect(singleCanvas).toHaveAttribute("data-auto-crop", "false");
    expect(singleCanvas).toHaveAttribute("data-zoom", "1.00");
    expect(singleCanvas).toHaveAttribute("data-pan-x", "0");
    expect(singleCanvas).toHaveAttribute("data-pan-y", "0");
    expect(singleCanvas).toHaveAttribute("data-slide-offset-px", "0");
    expect(singleCanvas).toHaveAttribute("data-filmstrip-active", "false");
    expect(singleCanvas).toHaveAttribute("data-rendered-page", "0");
    expect(singleCanvas).toHaveAttribute("data-rendered-pages", "0");
    expect(singleCanvas).toHaveAttribute("data-rendered-slots", "center:0");
    expect(singleCanvas).toHaveAttribute(
      "data-rendered-uv-rects",
      "center:0=0.000,0.000,1.000,1.000",
    );
    expect(singleCanvas).toHaveAttribute("data-rendered-epoch", "1");
    unmountSingle();

    const { gl: glSplit, mocks: mocksSplit } = createMockWebGL2Context();
    const { unmount: unmountSplit } = render(
      <SplitHalfSlot getWebGL2Context={() => glSplit} />,
    );
    const splitCanvas = screen.getByTestId("reader-canvas");
    expect(splitCanvas).toHaveAttribute("data-webgl-status", "ready");
    expect(splitCanvas).toHaveAttribute("data-auto-crop", "false");
    expect(splitCanvas).toHaveAttribute("data-rendered-page", "4");
    expect(splitCanvas).toHaveAttribute("data-rendered-slots", "center:4");
    expect(splitCanvas).toHaveAttribute(
      "data-rendered-uv-rects",
      "center:4=0.500,0.000,1.000,1.000",
    );
    expect(mocksSplit.uniform2f).toHaveBeenCalledWith(
      { name: "u_uvScale" },
      0.5,
      1,
    );
    expect(mocksSplit.uniform2f).toHaveBeenCalledWith(
      { name: "u_uvOffset" },
      0.5,
      0,
    );
    unmountSplit();

    const { gl: glAutoCrop, mocks: mocksAutoCrop } = createMockWebGL2Context();
    const { unmount: unmountAutoCrop } = render(
      <WithAutoCrop getWebGL2Context={() => glAutoCrop} />,
    );
    const autoCropCanvas = screen.getByTestId("reader-canvas");
    expect(autoCropCanvas).toHaveAttribute("data-webgl-status", "ready");
    expect(autoCropCanvas).toHaveAttribute("data-auto-crop", "true");
    expect(autoCropCanvas).toHaveAttribute("data-rendered-slots", "center:0");
    expect(autoCropCanvas).toHaveAttribute(
      "data-rendered-uv-rects",
      "center:0=0.100,0.100,0.900,0.900",
    );
    expect(mocksAutoCrop.uniform2f).toHaveBeenCalledWith(
      { name: "u_uvScale" },
      expect.closeTo(0.8, 5),
      expect.closeTo(0.8, 5),
    );
    expect(mocksAutoCrop.uniform2f).toHaveBeenCalledWith(
      { name: "u_uvOffset" },
      expect.closeTo(0.1, 5),
      expect.closeTo(0.1, 5),
    );
    unmountAutoCrop();

    const { gl: glShader, mocks: mocksShader } = createMockWebGL2Context();
    const { unmount: unmountShader } = render(
      <WithShaderCorrection getWebGL2Context={() => glShader} />,
    );
    const shaderCanvas = screen.getByTestId("reader-canvas");
    expect(shaderCanvas).toHaveAttribute("data-webgl-status", "ready");
    expect(shaderCanvas).toHaveAttribute(
      "data-shader-params",
      "0.60,0.88,0.12,0.80",
    );
    expect(shaderCanvas).toHaveAttribute("data-rendered-slots", "center:0");
    expect(mocksShader.uniform1f).toHaveBeenCalledWith(
      { name: "u_sharpness" },
      0.6,
    );
    expect(mocksShader.uniform1f).toHaveBeenCalledWith(
      { name: "u_whitePoint" },
      0.88,
    );
    expect(mocksShader.uniform1f).toHaveBeenCalledWith(
      { name: "u_blackPoint" },
      0.12,
    );
    expect(mocksShader.uniform1f).toHaveBeenCalledWith(
      { name: "u_gamma" },
      0.8,
    );
    unmountShader();

    const zoomRectSpy = mockCanvasBoundingRect(1280, 800);
    const { gl: glZoomed, mocks: mocksZoomed } = createMockWebGL2Context();
    const { unmount: unmountZoomed } = render(
      <Zoomed2x getWebGL2Context={() => glZoomed} />,
    );
    const zoomedCanvas = screen.getByTestId("reader-canvas");
    expect(zoomedCanvas).toHaveAttribute("data-webgl-status", "ready");
    expect(zoomedCanvas).toHaveAttribute("data-zoom", "2.00");
    expect(zoomedCanvas).toHaveAttribute("data-pan-x", "-70");
    expect(zoomedCanvas).toHaveAttribute("data-pan-y", "60");
    expect(zoomedCanvas).toHaveAttribute("data-slide-offset-px", "0");
    expect(zoomedCanvas).toHaveAttribute("data-filmstrip-active", "false");
    expect(zoomedCanvas).toHaveAttribute("data-rendered-page", "0");
    expect(zoomedCanvas).toHaveAttribute("data-rendered-slots", "center:0");
    expect(mocksZoomed.drawArrays).toHaveBeenCalledTimes(1);
    unmountZoomed();
    zoomRectSpy.mockRestore();

    for (const [vw, vh] of [
      [1280, 800],
      [375, 667],
    ] as const) {
      const rectSpy = mockCanvasBoundingRect(vw, vh);
      const { gl: glFilmstrip, mocks: mocksFilmstrip } =
        createMockWebGL2Context();
      const { unmount: unmountFilmstrip } = render(
        <FilmstripMidSlide getWebGL2Context={() => glFilmstrip} />,
      );
      const filmstripCanvas = screen.getByTestId("reader-canvas");
      expect(filmstripCanvas).toHaveAttribute("data-webgl-status", "ready");
      expect(filmstripCanvas).toHaveAttribute("data-zoom", "1.00");
      expect(filmstripCanvas).toHaveAttribute("data-pan-x", "0");
      expect(filmstripCanvas).toHaveAttribute("data-pan-y", "0");
      expect(filmstripCanvas).toHaveAttribute("data-slide-offset-px", "260");
      expect(filmstripCanvas).toHaveAttribute("data-filmstrip-active", "true");
      expect(filmstripCanvas).toHaveAttribute("data-rendered-page", "0");
      expect(filmstripCanvas).toHaveAttribute("data-rendered-pages", "0");
      expect(filmstripCanvas).toHaveAttribute(
        "data-rendered-slots",
        "center:0",
      );
      expect(mocksFilmstrip.drawArrays).toHaveBeenCalledTimes(2);
      unmountFilmstrip();
      rectSpy.mockRestore();
    }

    const { gl: glSpread } = createMockWebGL2Context();
    const { unmount: unmountSpread } = render(
      <SpreadSlots getWebGL2Context={() => glSpread} />,
    );
    const spreadCanvas = screen.getByTestId("reader-canvas");
    expect(spreadCanvas).toHaveAttribute("data-webgl-status", "ready");
    expect(spreadCanvas).toHaveAttribute("data-rendered-page", "1");
    expect(spreadCanvas).toHaveAttribute("data-rendered-pages", "1,2");
    expect(spreadCanvas).toHaveAttribute(
      "data-rendered-slots",
      "left:2,right:1",
    );
    expect(spreadCanvas).toHaveAttribute(
      "data-rendered-uv-rects",
      "left:2=0.000,0.000,1.000,1.000;right:1=0.000,0.000,1.000,1.000",
    );
    expect(spreadCanvas).toHaveAttribute("data-rendered-epoch", "2");
    unmountSpread();

    const deferredTile = createDeferred<ImageBitmap>();
    vi.stubGlobal(
      "createImageBitmap",
      vi.fn((source: unknown) =>
        source instanceof HTMLCanvasElement
          ? Promise.resolve(createFakeBitmap(200, 100))
          : deferredTile.promise,
      ),
    );
    const { unmount: unmountAsync } = render(<AsyncOversizedPending />);
    await waitFor(() => {
      expect(screen.getByTestId("reader-canvas")).toHaveAttribute(
        "data-webgl-status",
        "ready",
      );
    });
    const asyncCanvas = screen.getByTestId("reader-canvas");
    expect(asyncCanvas).toHaveAttribute("data-rendered-slots", "");
    expect(asyncCanvas).toHaveAttribute("data-rendered-uv-rects", "");
    await act(async () => {
      deferredTile.resolve(createFakeBitmap(100, 100));
      await flushMicrotasks();
    });
    expect(asyncCanvas).toHaveAttribute("data-rendered-slots", "center:0");
    expect(asyncCanvas).toHaveAttribute(
      "data-rendered-uv-rects",
      "center:0=0.000,0.000,1.000,1.000",
    );
    unmountAsync();

    const { unmount: unmountLost } = render(<ContextLost />);
    const lostCanvas = screen.getByTestId("reader-canvas");
    expect(lostCanvas).toHaveAttribute("data-webgl-status", "context-lost");
    expect(lostCanvas).toHaveAttribute("data-rendered-page", "");
    expect(lostCanvas).toHaveAttribute("data-rendered-pages", "");
    expect(lostCanvas).toHaveAttribute("data-rendered-slots", "");
    expect(lostCanvas).toHaveAttribute("data-rendered-uv-rects", "");
    expect(lostCanvas).toHaveAttribute("data-rendered-epoch", "");
    unmountLost();

    const onFatalError = vi.fn();
    const onRendererReady = vi.fn();
    render(
      <UnsupportedEnvironment
        onFatalError={onFatalError}
        onRendererReady={onRendererReady}
      />,
    );
    const unsupportedCanvas = screen.getByTestId("reader-canvas");
    expect(unsupportedCanvas).toHaveAttribute("data-webgl-status", "error");
    expect(onRendererReady).toHaveBeenCalledWith(null);
    expect(onFatalError).toHaveBeenCalledWith(
      "WEBGL_UNSUPPORTED",
      expect.any(String),
    );
  });

  it("WebGL2初期化成功時に単スロット/2スロット描画・混合epoch・部分エラー属性出力・ハンドル操作・破棄を行えること (AC-GL-02, AC-GL-03, AC-GL-08)", () => {
    const { gl, mocks } = createMockWebGL2Context();
    const handleRef: { current: ReaderCanvasHandle | null } = { current: null };
    const onRendererReady = vi.fn((handle: ReaderCanvasHandle | null) => {
      handleRef.current = handle;
    });

    const { rerender, unmount } = render(
      <ReaderCanvas
        slots={[]}
        getWebGL2Context={() => gl}
        onRendererReady={onRendererReady}
      />,
    );

    const canvas = screen.getByTestId("reader-canvas");
    expect(canvas).toHaveAttribute("data-webgl-status", "ready");
    expect(canvas).toHaveAttribute("data-rendered-page", "");
    expect(canvas).toHaveAttribute("data-rendered-pages", "");
    expect(canvas).toHaveAttribute("data-rendered-slots", "");
    expect(canvas).toHaveAttribute("data-rendered-epoch", "");
    expect(handleRef.current).not.toBeNull();

    // 単スロット ready フレームを描画すると属性と WebGL 描画が更新される
    const frame0 = createReadyFrame(0, 1);
    rerender(
      <ReaderCanvas
        slots={[{ slot: { pageIndex: 0, position: "center" }, frame: frame0 }]}
        getWebGL2Context={() => gl}
        onRendererReady={onRendererReady}
      />,
    );
    expect(canvas).toHaveAttribute("data-rendered-page", "0");
    expect(canvas).toHaveAttribute("data-rendered-pages", "0");
    expect(canvas).toHaveAttribute("data-rendered-slots", "center:0");
    expect(canvas).toHaveAttribute("data-rendered-epoch", "1");
    expect(mocks.drawArrays).toHaveBeenCalledTimes(1);

    // 2スロット見開き (rtl: left:2 [epoch 2], right:1 [epoch 4]) -> 最小頁 "1", 昇順 "1,2", スロット順 "left:2,right:1", 最大epoch "4"
    const spreadSlots: RenderSlotFrame[] = [
      {
        slot: { pageIndex: 2, position: "left" },
        frame: createReadyFrame(2, 2),
      },
      {
        slot: { pageIndex: 1, position: "right" },
        frame: createReadyFrame(1, 4),
      },
    ];
    rerender(
      <ReaderCanvas
        slots={spreadSlots}
        getWebGL2Context={() => gl}
        onRendererReady={onRendererReady}
      />,
    );
    expect(canvas).toHaveAttribute("data-rendered-page", "1");
    expect(canvas).toHaveAttribute("data-rendered-pages", "1,2");
    expect(canvas).toHaveAttribute("data-rendered-slots", "left:2,right:1");
    expect(canvas).toHaveAttribute("data-rendered-epoch", "4");

    // 2スロット片側エラー・片側null混在時は健全側スロットのみ出力する
    rerender(
      <ReaderCanvas
        slots={[
          {
            slot: { pageIndex: 3, position: "left" },
            frame: createErrorFrame(3, 5),
          },
          {
            slot: { pageIndex: 2, position: "right" },
            frame: createReadyFrame(2, 5),
          },
        ]}
        getWebGL2Context={() => gl}
        onRendererReady={onRendererReady}
      />,
    );
    expect(canvas).toHaveAttribute("data-rendered-page", "2");
    expect(canvas).toHaveAttribute("data-rendered-pages", "2");
    expect(canvas).toHaveAttribute("data-rendered-slots", "right:2");
    expect(canvas).toHaveAttribute("data-rendered-epoch", "5");

    // 公開ハンドル経由で個別テクスチャ破棄と全テクスチャ破棄を実行できる
    mocks.deleteTexture.mockClear();
    handleRef.current?.deletePageTexture(0);
    expect(mocks.deleteTexture).toHaveBeenCalledTimes(1);

    handleRef.current?.clearAllTextures();
    expect(mocks.deleteTexture).toHaveBeenCalledTimes(3);

    // 全スロット error / null 時は描画済み属性を空に戻す
    rerender(
      <ReaderCanvas
        slots={[
          {
            slot: { pageIndex: 4, position: "left" },
            frame: createErrorFrame(4, 6),
          },
          { slot: { pageIndex: 3, position: "right" }, frame: null },
        ]}
        getWebGL2Context={() => gl}
        onRendererReady={onRendererReady}
      />,
    );
    expect(canvas).toHaveAttribute("data-rendered-page", "");
    expect(canvas).toHaveAttribute("data-rendered-pages", "");
    expect(canvas).toHaveAttribute("data-rendered-slots", "");
    expect(canvas).toHaveAttribute("data-rendered-epoch", "");

    // アンマウント時にハンドルを null 通知し、renderer を dispose する
    unmount();
    expect(onRendererReady).toHaveBeenLastCalledWith(null);
    expect(mocks.deleteProgram).toHaveBeenCalledTimes(1);
  });

  it("MAX_TEXTURE_SIZE超過スロットの非同期準備完了時に最新のslotsRefを再描画しDOM属性を更新すること (AC-GL-07, AC-GL-08)", async () => {
    const tile1 = createDeferred<ImageBitmap>();
    const tile2 = createDeferred<ImageBitmap>();
    let cropCall = 0;
    vi.stubGlobal(
      "createImageBitmap",
      vi.fn(() => {
        cropCall += 1;
        return cropCall === 1 ? tile1.promise : tile2.promise;
      }),
    );

    const { gl } = createMockWebGL2Context({ maxTextureSize: 100 });
    const leftNormal = createReadyFrame(1, 2, createFakeBitmap(50, 100));
    const rightOversized = createReadyFrame(0, 3, createFakeBitmap(150, 100));

    render(
      <ReaderCanvas
        slots={[
          { slot: { pageIndex: 1, position: "left" }, frame: leftNormal },
          { slot: { pageIndex: 0, position: "right" }, frame: rightOversized },
        ]}
        getWebGL2Context={() => gl}
      />,
    );

    const canvas = screen.getByTestId("reader-canvas");
    // 初回同期描画では通常サイズ側 left:1 のみ完了
    expect(canvas).toHaveAttribute("data-rendered-page", "1");
    expect(canvas).toHaveAttribute("data-rendered-pages", "1");
    expect(canvas).toHaveAttribute("data-rendered-slots", "left:1");
    expect(canvas).toHaveAttribute("data-rendered-epoch", "2");

    // 2枚のタイル生成完了後、onAsyncTextureReady で最新 slotsRef が再描画される
    await act(async () => {
      tile1.resolve(createFakeBitmap(100, 100));
      tile2.resolve(createFakeBitmap(50, 100));
      await flushMicrotasks();
    });

    expect(canvas).toHaveAttribute("data-rendered-page", "0");
    expect(canvas).toHaveAttribute("data-rendered-pages", "0,1");
    expect(canvas).toHaveAttribute("data-rendered-slots", "left:1,right:0");
    expect(canvas).toHaveAttribute("data-rendered-epoch", "3");
  });

  it("onAsyncTextureReadyがcontext-lost後およびunmount/dispose後に発火しても安全ガードで再描画しないこと (AC-GL-05, AC-GL-07)", () => {
    const renderSceneSpy = vi.spyOn(
      WebGLRendererCoreModule.WebGLRendererCore.prototype,
      "renderScene",
    );

    const { gl } = createMockWebGL2Context();
    const frame0 = createReadyFrame(0, 1);

    const { unmount } = render(
      <ReaderCanvas
        slots={[{ slot: { pageIndex: 0, position: "center" }, frame: frame0 }]}
        getWebGL2Context={() => gl}
      />,
    );

    const instance = renderSceneSpy.mock.instances[0] as unknown as
      { onAsyncTextureReady?: (pageIndex: number) => void } | undefined;
    const callback = instance?.onAsyncTextureReady;
    expect(callback).toBeTypeOf("function");
    expect(renderSceneSpy).toHaveBeenCalledTimes(1);

    // 1. context-lost 中の onAsyncTextureReady はガードによりスキップ
    const canvas = screen.getByTestId("reader-canvas");
    act(() => {
      canvas.dispatchEvent(new Event("webglcontextlost", { cancelable: true }));
    });
    renderSceneSpy.mockClear();
    act(() => {
      callback?.(0);
    });
    expect(renderSceneSpy).not.toHaveBeenCalled();

    // 2. context-restored 後は再び onAsyncTextureReady が動作する
    act(() => {
      canvas.dispatchEvent(new Event("webglcontextrestored"));
    });
    renderSceneSpy.mockClear();
    act(() => {
      callback?.(0);
    });
    expect(renderSceneSpy).toHaveBeenCalledTimes(1);

    // 3. unmount / dispose 後の onAsyncTextureReady もガードによりスキップ
    unmount();
    renderSceneSpy.mockClear();
    callback?.(0);
    expect(renderSceneSpy).not.toHaveBeenCalled();
  });

  it("WebGLRendererCore初期化失敗時にWEBGL_INIT_FAILEDを通知すること（Errorおよび非Error送出含む）", () => {
    const { gl: glFailCompile } = createMockWebGL2Context({
      failCompile: true,
    });
    const onFatalError = vi.fn();
    const onRendererReady = vi.fn();

    const { unmount } = render(
      <ReaderCanvas
        slots={[]}
        getWebGL2Context={() => glFailCompile}
        onFatalError={onFatalError}
        onRendererReady={onRendererReady}
      />,
    );

    expect(screen.getByTestId("reader-canvas")).toHaveAttribute(
      "data-webgl-status",
      "error",
    );
    expect(onRendererReady).toHaveBeenCalledWith(null);
    expect(onFatalError).toHaveBeenCalledWith(
      "WEBGL_INIT_FAILED",
      expect.stringContaining("コンパイル"),
    );
    unmount();

    const { gl: glNonError } = createMockWebGL2Context({
      throwNonErrorOnCreateShader: true,
    });
    const onFatalError2 = vi.fn();
    render(
      <ReaderCanvas
        slots={[
          {
            slot: { pageIndex: 0, position: "center" },
            frame: createReadyFrame(0, 1),
          },
        ]}
        getWebGL2Context={() => glNonError}
        onFatalError={onFatalError2}
      />,
    );
    expect(screen.getByTestId("reader-canvas")).toHaveAttribute(
      "data-webgl-status",
      "error",
    );
    expect(onFatalError2).toHaveBeenCalledWith(
      "WEBGL_INIT_FAILED",
      "WebGL2 描画の初期化に失敗しました",
    );
  });

  it("ResizeObserverとdevicePixelRatioに追従してバッファサイズと現在スロットを再描画すること (AC-GL-04)", () => {
    let observerCallback: ResizeObserverCallback | null = null;
    const disconnectSpy = vi.fn();
    const observeSpy = vi.fn();

    class MockResizeObserver {
      constructor(callback: ResizeObserverCallback) {
        observerCallback = callback;
      }
      observe = observeSpy;
      unobserve = vi.fn();
      disconnect = disconnectSpy;
    }

    vi.stubGlobal("ResizeObserver", MockResizeObserver);
    Object.defineProperty(window, "devicePixelRatio", {
      configurable: true,
      value: 2,
    });

    const { gl, mocks } = createMockWebGL2Context();
    const slots: RenderSlotFrame[] = [
      {
        slot: { pageIndex: 1, position: "left" },
        frame: createReadyFrame(1, 1),
      },
      {
        slot: { pageIndex: 0, position: "right" },
        frame: createReadyFrame(0, 1),
      },
    ];

    const { unmount } = render(
      <ReaderCanvas slots={slots} getWebGL2Context={() => gl} />,
    );

    expect(observeSpy).toHaveBeenCalledTimes(1);
    mocks.viewport.mockClear();
    mocks.drawArrays.mockClear();

    act(() => {
      observerCallback?.(
        [
          {
            contentRect: { width: 500, height: 700 },
          } as ResizeObserverEntry,
        ],
        {} as ResizeObserver,
      );
    });
    expect(mocks.viewport).toHaveBeenCalledWith(0, 0, 1000, 1400);
    expect(mocks.drawArrays).toHaveBeenCalledTimes(2);

    mocks.viewport.mockClear();
    mocks.drawArrays.mockClear();
    act(() => {
      observerCallback?.(
        [
          {
            contentRect: { width: 500, height: 700 },
          } as ResizeObserverEntry,
        ],
        {} as ResizeObserver,
      );
    });
    expect(mocks.viewport).not.toHaveBeenCalled();
    expect(mocks.drawArrays).not.toHaveBeenCalled();

    const canvas = screen.getByTestId("reader-canvas");
    vi.spyOn(canvas, "getBoundingClientRect").mockReturnValue({
      width: 600,
      height: 800,
      top: 0,
      left: 0,
      bottom: 800,
      right: 600,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });
    Object.defineProperty(window, "devicePixelRatio", {
      configurable: true,
      value: 0,
    });
    act(() => {
      observerCallback?.([], {} as ResizeObserver);
    });
    expect(mocks.viewport).toHaveBeenCalledWith(0, 0, 600, 800);
    expect(mocks.drawArrays).toHaveBeenCalledTimes(2);

    unmount();
    expect(disconnectSpy).toHaveBeenCalledTimes(1);
  });

  it("webglcontextlostでdispose前にnotifyContextLost()を同期呼び出しし、非同期タイル競合遮断とwebglcontextrestored自動再描画復帰を行うこと (AC-GL-05, AC-GL-07)", async () => {
    let observerCallback: ResizeObserverCallback | null = null;
    class MockResizeObserver {
      constructor(callback: ResizeObserverCallback) {
        observerCallback = callback;
      }
      observe = vi.fn();
      unobserve = vi.fn();
      disconnect = vi.fn();
    }
    vi.stubGlobal("ResizeObserver", MockResizeObserver);

    const pendingTile = createDeferred<ImageBitmap>();
    vi.stubGlobal(
      "createImageBitmap",
      vi.fn(() => pendingTile.promise),
    );

    const notifySpy = vi.spyOn(
      WebGLRendererCoreModule.WebGLRendererCore.prototype,
      "notifyContextLost",
    );
    const disposeSpy = vi.spyOn(
      WebGLRendererCoreModule.WebGLRendererCore.prototype,
      "dispose",
    );

    const { gl, mocks } = createMockWebGL2Context({ maxTextureSize: 100 });
    const onRendererReady = vi.fn();
    const oversizedSlot: RenderSlotFrame = {
      slot: { pageIndex: 2, position: "center" },
      frame: createReadyFrame(2, 5, createFakeBitmap(200, 100)),
    };

    const { rerender, unmount } = render(
      <ReaderCanvas
        slots={[oversizedSlot]}
        getWebGL2Context={() => gl}
        onRendererReady={onRendererReady}
      />,
    );

    const canvas = screen.getByTestId("reader-canvas");
    expect(canvas).toHaveAttribute("data-webgl-status", "ready");

    // 1. webglcontextlost 発火 -> dispose前に notifyContextLost() が同期呼び出しされる
    const lostEvent = new Event("webglcontextlost", { cancelable: true });
    act(() => {
      canvas.dispatchEvent(lostEvent);
    });

    expect(lostEvent.defaultPrevented).toBe(true);
    expect(notifySpy).toHaveBeenCalledTimes(1);
    expect(disposeSpy).not.toHaveBeenCalled();
    expect(canvas).toHaveAttribute("data-webgl-status", "context-lost");
    expect(canvas).toHaveAttribute("data-rendered-page", "");
    expect(canvas).toHaveAttribute("data-rendered-pages", "");
    expect(canvas).toHaveAttribute("data-rendered-slots", "");
    expect(onRendererReady).toHaveBeenLastCalledWith(null);
    expect(diagnosticLogger.getEntries()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          level: "warn",
          scope: "webgl2",
          message: expect.stringContaining("ロスト"),
        }),
      ]),
    );

    // ロスト中に古い非同期タイルが解決してもキャンセル・破棄され、errorログや再描画は発生しない
    const staleTile = createFakeBitmap(100, 100);
    await act(async () => {
      pendingTile.resolve(staleTile);
      await flushMicrotasks();
    });
    expect(staleTile.close).toHaveBeenCalledTimes(1);
    expect(
      diagnosticLogger.getEntries().filter((e) => e.level === "error"),
    ).toHaveLength(0);

    // ロスト中は ResizeObserver やスロット更新が描画をスキップすること
    mocks.drawArrays.mockClear();
    mocks.viewport.mockClear();
    act(() => {
      observerCallback?.(
        [{ contentRect: { width: 400, height: 600 } } as ResizeObserverEntry],
        {} as ResizeObserver,
      );
    });
    rerender(
      <ReaderCanvas
        slots={[
          {
            slot: { pageIndex: 3, position: "left" },
            frame: createReadyFrame(3, 6, createFakeBitmap(80, 100)),
          },
          {
            slot: { pageIndex: 2, position: "right" },
            frame: createReadyFrame(2, 6, createFakeBitmap(80, 100)),
          },
        ]}
        getWebGL2Context={() => gl}
        onRendererReady={onRendererReady}
      />,
    );
    expect(mocks.drawArrays).not.toHaveBeenCalled();

    // 2. webglcontextrestored 発火 -> 再初期化・現在スロット再描画・status=ready復帰
    act(() => {
      canvas.dispatchEvent(new Event("webglcontextrestored"));
    });

    expect(canvas).toHaveAttribute("data-webgl-status", "ready");
    expect(canvas).toHaveAttribute("data-rendered-page", "2");
    expect(canvas).toHaveAttribute("data-rendered-pages", "2,3");
    expect(canvas).toHaveAttribute("data-rendered-slots", "left:3,right:2");
    expect(canvas).toHaveAttribute("data-rendered-epoch", "6");
    expect(mocks.texImage2D).toHaveBeenCalled();
    expect(mocks.drawArrays).toHaveBeenCalledTimes(2);
    expect(onRendererReady).toHaveBeenLastCalledWith(
      expect.objectContaining({
        deletePageTexture: expect.any(Function),
        clearAllTextures: expect.any(Function),
        setCameraTransform: expect.any(Function),
      }),
    );

    unmount();
    expect(disposeSpy).toHaveBeenCalledTimes(1);
    expect(notifySpy.mock.invocationCallOrder[0]).toBeLessThan(
      disposeSpy.mock.invocationCallOrder[0],
    );
  });

  it("webglcontextrestored時の再初期化失敗でWEBGL_INIT_FAILEDを通知すること", () => {
    const { gl } = createMockWebGL2Context({ failOnSecondInit: true });
    const onFatalError = vi.fn();
    const onRendererReady = vi.fn();

    render(
      <ReaderCanvas
        slots={[
          {
            slot: { pageIndex: 0, position: "center" },
            frame: createReadyFrame(0, 1),
          },
        ]}
        getWebGL2Context={() => gl}
        onFatalError={onFatalError}
        onRendererReady={onRendererReady}
      />,
    );

    const canvas = screen.getByTestId("reader-canvas");
    act(() => {
      canvas.dispatchEvent(new Event("webglcontextlost", { cancelable: true }));
      canvas.dispatchEvent(new Event("webglcontextrestored"));
    });

    expect(canvas).toHaveAttribute("data-webgl-status", "error");
    expect(onFatalError).toHaveBeenCalledWith(
      "WEBGL_INIT_FAILED",
      "再初期化失敗",
    );
    expect(onRendererReady).toHaveBeenLastCalledWith(null);
  });

  it("window.matchMediaでDPR単独変化を追従してviewport更新と現在スロット再描画を行い、コンテキストロスト中はスキップしアンマウント時に解除すること (AC-GL-04)", () => {
    interface MockMediaQueryEntry {
      listeners: Set<() => void>;
      addEventListener: ReturnType<typeof vi.fn>;
      removeEventListener: ReturnType<typeof vi.fn>;
    }

    const mediaQueryEntries = new Map<string, MockMediaQueryEntry>();
    const matchMediaMock = vi.fn((query: string) => {
      let entry = mediaQueryEntries.get(query);
      if (!entry) {
        const listeners = new Set<() => void>();
        entry = {
          listeners,
          addEventListener: vi.fn(
            (type: string, listener: EventListenerOrEventListenerObject) => {
              if (type === "change" && typeof listener === "function") {
                listeners.add(listener as () => void);
              }
            },
          ),
          removeEventListener: vi.fn(
            (type: string, listener: EventListenerOrEventListenerObject) => {
              if (type === "change" && typeof listener === "function") {
                listeners.delete(listener as () => void);
              }
            },
          ),
        };
        mediaQueryEntries.set(query, entry);
      }

      return {
        media: query,
        matches: true,
        onchange: null,
        addEventListener: entry.addEventListener,
        removeEventListener: entry.removeEventListener,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        dispatchEvent: vi.fn(() => true),
      } as unknown as MediaQueryList;
    });

    vi.stubGlobal("matchMedia", matchMediaMock);
    Object.defineProperty(window, "devicePixelRatio", {
      configurable: true,
      value: 1,
    });

    const { gl, mocks } = createMockWebGL2Context();
    const frame0 = createReadyFrame(0, 1);

    const { unmount } = render(
      <ReaderCanvas
        slots={[{ slot: { pageIndex: 0, position: "center" }, frame: frame0 }]}
        getWebGL2Context={() => gl}
      />,
    );

    const canvas = screen.getByTestId("reader-canvas");
    vi.spyOn(canvas, "getBoundingClientRect").mockReturnValue({
      width: 400,
      height: 600,
      top: 0,
      left: 0,
      bottom: 600,
      right: 400,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    });

    expect(matchMediaMock).toHaveBeenCalledWith("(resolution: 1dppx)");
    const dpr1Entry = mediaQueryEntries.get("(resolution: 1dppx)");
    expect(dpr1Entry?.listeners.size).toBe(1);

    mocks.viewport.mockClear();
    mocks.drawArrays.mockClear();
    Object.defineProperty(window, "devicePixelRatio", {
      configurable: true,
      value: 2,
    });

    act(() => {
      for (const listener of [...(dpr1Entry?.listeners ?? [])]) {
        listener();
      }
    });

    expect(dpr1Entry?.removeEventListener).toHaveBeenCalledWith(
      "change",
      expect.any(Function),
    );
    expect(matchMediaMock).toHaveBeenCalledWith("(resolution: 2dppx)");
    expect(mocks.viewport).toHaveBeenCalledWith(0, 0, 800, 1200);
    expect(mocks.drawArrays).toHaveBeenCalledTimes(1);

    const dpr2Entry = mediaQueryEntries.get("(resolution: 2dppx)");
    mocks.viewport.mockClear();
    mocks.drawArrays.mockClear();
    act(() => {
      for (const listener of [...(dpr2Entry?.listeners ?? [])]) {
        listener();
      }
    });
    expect(mocks.viewport).not.toHaveBeenCalled();
    expect(mocks.drawArrays).not.toHaveBeenCalled();

    act(() => {
      canvas.dispatchEvent(new Event("webglcontextlost", { cancelable: true }));
    });
    mocks.viewport.mockClear();
    mocks.drawArrays.mockClear();
    Object.defineProperty(window, "devicePixelRatio", {
      configurable: true,
      value: 1.5,
    });
    act(() => {
      for (const listener of [...(dpr2Entry?.listeners ?? [])]) {
        listener();
      }
    });
    expect(mocks.viewport).not.toHaveBeenCalled();
    expect(mocks.drawArrays).not.toHaveBeenCalled();
    expect(matchMediaMock).toHaveBeenCalledWith("(resolution: 1.5dppx)");

    const dpr15Entry = mediaQueryEntries.get("(resolution: 1.5dppx)");
    expect(dpr15Entry?.listeners.size).toBe(1);
    unmount();
    expect(dpr15Entry?.removeEventListener).toHaveBeenCalledWith(
      "change",
      expect.any(Function),
    );
    expect(dpr15Entry?.listeners.size).toBe(0);
  });

  it("shaderParamsの初期化正規化・テクスチャ再転送なしの即時Uniform再描画・同値スキップ・ロスト中常時同期と復帰描画を行うこと (AC-GL-05, AC-GL-09)", () => {
    const setShaderParamsSpy = vi.spyOn(
      WebGLRendererCoreModule.WebGLRendererCore.prototype,
      "setShaderParams",
    );

    const { gl, mocks } = createMockWebGL2Context();
    const outOfRangeParams: ShaderCorrectionParams = {
      sharpness: 1.8,
      whitePoint: 0.5,
      blackPoint: -0.2,
      gamma: 3.0,
    };
    const slot0: RenderSlotFrame = {
      slot: { pageIndex: 0, position: "center" },
      frame: createReadyFrame(0, 1),
    };
    const slots: readonly RenderSlotFrame[] = [slot0];

    const { rerender } = render(
      <ReaderCanvas
        slots={slots}
        shaderParams={outOfRangeParams}
        getWebGL2Context={() => gl}
      />,
    );

    const canvas = screen.getByTestId("reader-canvas");
    expect(canvas).toHaveAttribute("data-shader-params", "1.00,0.80,0.00,1.60");
    expect(setShaderParamsSpy).toHaveBeenCalledWith({
      sharpness: 1,
      whitePoint: 0.8,
      blackPoint: 0,
      gamma: 1.6,
    });
    expect(mocks.uniform1f).toHaveBeenCalledWith({ name: "u_sharpness" }, 1);
    expect(mocks.uniform1f).toHaveBeenCalledWith({ name: "u_whitePoint" }, 0.8);
    expect(mocks.uniform1f).toHaveBeenCalledWith({ name: "u_blackPoint" }, 0);
    expect(mocks.uniform1f).toHaveBeenCalledWith({ name: "u_gamma" }, 1.6);

    // 同一正規化値への再レンダーでは再描画を発生させない
    mocks.texImage2D.mockClear();
    mocks.drawArrays.mockClear();
    rerender(
      <ReaderCanvas
        slots={slots}
        shaderParams={{
          sharpness: 2.5,
          whitePoint: 0.79,
          blackPoint: -1,
          gamma: 2.0,
        }}
        getWebGL2Context={() => gl}
      />,
    );
    expect(mocks.drawArrays).not.toHaveBeenCalled();

    // 有効な shaderParams 変更時はテクスチャ再転送(texImage2D)なしで即時に uniform1f と drawArrays を再実行する
    mocks.texImage2D.mockClear();
    mocks.uniform1f.mockClear();
    mocks.drawArrays.mockClear();
    const updatedParams: ShaderCorrectionParams = {
      sharpness: 0.35,
      whitePoint: 0.94,
      blackPoint: 0.05,
      gamma: 0.9,
    };
    rerender(
      <ReaderCanvas
        slots={slots}
        shaderParams={updatedParams}
        getWebGL2Context={() => gl}
      />,
    );
    expect(canvas).toHaveAttribute("data-shader-params", "0.35,0.94,0.05,0.90");
    expect(mocks.texImage2D).not.toHaveBeenCalled();
    expect(mocks.drawArrays).toHaveBeenCalledTimes(1);
    expect(mocks.uniform1f).toHaveBeenCalledWith({ name: "u_sharpness" }, 0.35);
    expect(mocks.uniform1f).toHaveBeenCalledWith(
      { name: "u_whitePoint" },
      0.94,
    );
    expect(mocks.uniform1f).toHaveBeenCalledWith(
      { name: "u_blackPoint" },
      0.05,
    );
    expect(mocks.uniform1f).toHaveBeenCalledWith({ name: "u_gamma" }, 0.9);

    // コンテキストロスト中も data-shader-params と renderer.setShaderParams を常時同期し、drawArrays はスキップする
    act(() => {
      canvas.dispatchEvent(new Event("webglcontextlost", { cancelable: true }));
    });
    expect(canvas).toHaveAttribute("data-webgl-status", "context-lost");

    setShaderParamsSpy.mockClear();
    mocks.drawArrays.mockClear();
    mocks.uniform1f.mockClear();
    const paramsWhileLost: ShaderCorrectionParams = {
      sharpness: 0.55,
      whitePoint: 0.9,
      blackPoint: 0.1,
      gamma: 0.75,
    };
    rerender(
      <ReaderCanvas
        slots={slots}
        shaderParams={paramsWhileLost}
        getWebGL2Context={() => gl}
      />,
    );
    expect(canvas).toHaveAttribute("data-shader-params", "0.55,0.90,0.10,0.75");
    expect(setShaderParamsSpy).toHaveBeenCalledWith(paramsWhileLost);
    expect(mocks.drawArrays).not.toHaveBeenCalled();

    // webglcontextrestored 復帰時にロスト中に更新された最新パラメータで再描画される
    act(() => {
      canvas.dispatchEvent(new Event("webglcontextrestored"));
    });
    expect(canvas).toHaveAttribute("data-webgl-status", "ready");
    expect(mocks.drawArrays).toHaveBeenCalledTimes(1);
    expect(mocks.uniform1f).toHaveBeenCalledWith({ name: "u_sharpness" }, 0.55);
    expect(mocks.uniform1f).toHaveBeenCalledWith({ name: "u_whitePoint" }, 0.9);
    expect(mocks.uniform1f).toHaveBeenCalledWith({ name: "u_blackPoint" }, 0.1);
    expect(mocks.uniform1f).toHaveBeenCalledWith({ name: "u_gamma" }, 0.75);

    // 初期値へ戻す場合も即時反映される
    mocks.drawArrays.mockClear();
    rerender(
      <ReaderCanvas
        slots={slots}
        shaderParams={DEFAULT_SHADER_CORRECTION_PARAMS}
        getWebGL2Context={() => gl}
      />,
    );
    expect(canvas).toHaveAttribute("data-shader-params", "0.00,1.00,0.00,1.00");
    expect(mocks.drawArrays).toHaveBeenCalledTimes(1);
  });

  it("autoCropの初期同期・テクスチャ再転送なしの即時切替・同値スキップ・contextlost中同期と復帰描画・非同期完了時UV属性更新を行うこと (AC-GL-05, AC-GL-07, AC-GL-10)", async () => {
    const setAutoCropSpy = vi.spyOn(
      WebGLRendererCoreModule.WebGLRendererCore.prototype,
      "setAutoCrop",
    );

    const deferredTile = createDeferred<ImageBitmap>();
    vi.stubGlobal(
      "createImageBitmap",
      vi.fn(() => deferredTile.promise),
    );

    const { gl, mocks } = createMockWebGL2Context({ maxTextureSize: 100 });
    const metrics: PageCropMetrics = {
      outer: { left: 0.1, right: 0.1, top: 0.1, bottom: 0.1 },
      darkOnly: { left: 0.02, right: 0.02, top: 0.02, bottom: 0.02 },
    };
    const normalSlots: readonly RenderSlotFrame[] = [
      {
        slot: { pageIndex: 0, position: "center" },
        frame: createReadyFrame(0, 1, createFakeBitmap(80, 100), metrics),
      },
    ];

    const { rerender } = render(
      <ReaderCanvas slots={normalSlots} getWebGL2Context={() => gl} />,
    );

    const canvas = screen.getByTestId("reader-canvas");
    expect(canvas).toHaveAttribute("data-auto-crop", "false");
    expect(canvas).toHaveAttribute(
      "data-rendered-uv-rects",
      "center:0=0.000,0.000,1.000,1.000",
    );
    expect(setAutoCropSpy).toHaveBeenCalledWith(false);

    // autoCrop={true} への切替は texImage2D ゼロで即時に data-auto-crop・data-rendered-uv-rects・u_uvScale/u_uvOffset を更新する
    mocks.texImage2D.mockClear();
    mocks.uniform2f.mockClear();
    mocks.drawArrays.mockClear();
    rerender(
      <ReaderCanvas
        slots={normalSlots}
        autoCrop={true}
        getWebGL2Context={() => gl}
      />,
    );
    expect(canvas).toHaveAttribute("data-auto-crop", "true");
    expect(canvas).toHaveAttribute(
      "data-rendered-uv-rects",
      "center:0=0.100,0.100,0.900,0.900",
    );
    expect(mocks.texImage2D).not.toHaveBeenCalled();
    expect(mocks.drawArrays).toHaveBeenCalledTimes(1);
    expect(mocks.uniform2f).toHaveBeenCalledWith(
      { name: "u_uvScale" },
      expect.closeTo(0.8, 5),
      expect.closeTo(0.8, 5),
    );
    expect(mocks.uniform2f).toHaveBeenCalledWith(
      { name: "u_uvOffset" },
      expect.closeTo(0.1, 5),
      expect.closeTo(0.1, 5),
    );

    // 同一 autoCrop 値での再レンダーでは再描画を発生させない
    mocks.drawArrays.mockClear();
    rerender(
      <ReaderCanvas
        slots={normalSlots}
        autoCrop={true}
        getWebGL2Context={() => gl}
      />,
    );
    expect(mocks.drawArrays).not.toHaveBeenCalled();

    // webglcontextlost 中の autoCrop 変更も setAutoCrop と data-auto-crop を同期し、復帰描画へ反映する
    act(() => {
      canvas.dispatchEvent(new Event("webglcontextlost", { cancelable: true }));
    });
    expect(canvas).toHaveAttribute("data-webgl-status", "context-lost");
    expect(canvas).toHaveAttribute("data-rendered-uv-rects", "");

    setAutoCropSpy.mockClear();
    mocks.drawArrays.mockClear();
    rerender(
      <ReaderCanvas
        slots={normalSlots}
        autoCrop={false}
        getWebGL2Context={() => gl}
      />,
    );
    expect(canvas).toHaveAttribute("data-auto-crop", "false");
    expect(setAutoCropSpy).toHaveBeenCalledWith(false);
    expect(mocks.drawArrays).not.toHaveBeenCalled();

    rerender(
      <ReaderCanvas
        slots={normalSlots}
        autoCrop={true}
        getWebGL2Context={() => gl}
      />,
    );
    expect(canvas).toHaveAttribute("data-auto-crop", "true");
    expect(setAutoCropSpy).toHaveBeenCalledWith(true);

    act(() => {
      canvas.dispatchEvent(new Event("webglcontextrestored"));
    });
    expect(canvas).toHaveAttribute("data-webgl-status", "ready");
    expect(canvas).toHaveAttribute(
      "data-rendered-uv-rects",
      "center:0=0.100,0.100,0.900,0.900",
    );
    expect(mocks.drawArrays).toHaveBeenCalledTimes(1);

    // 超過画像非同期準備中 -> 完了時にも autoCrop に応じた data-rendered-uv-rects が確定する
    rerender(
      <ReaderCanvas
        slots={[
          {
            slot: { pageIndex: 1, position: "center" },
            frame: createReadyFrame(1, 2, createFakeBitmap(200, 100), metrics),
          },
        ]}
        autoCrop={true}
        getWebGL2Context={() => gl}
      />,
    );
    expect(canvas).toHaveAttribute("data-rendered-uv-rects", "");

    await act(async () => {
      deferredTile.resolve(createFakeBitmap(100, 100));
      await flushMicrotasks();
    });
    expect(canvas).toHaveAttribute(
      "data-rendered-uv-rects",
      "center:1=0.100,0.100,0.900,0.900",
    );
  });

  it("handle.setCameraTransformでReact再レンダーゼロの60fps命令的カメラ更新・DOM属性即時同期・renderScene再描画・アンマウント後安全呼び出しを行えること (AC-GL-11)", () => {
    mockCanvasBoundingRect(400, 600);

    const renderSceneSpy = vi.spyOn(
      WebGLRendererCoreModule.WebGLRendererCore.prototype,
      "renderScene",
    );

    const { gl, mocks } = createMockWebGL2Context();
    const handleRef: { current: ReaderCanvasHandle | null } = { current: null };
    const onRendererReady = vi.fn((handle: ReaderCanvasHandle | null) => {
      handleRef.current = handle;
    });
    const onProfilerRender = vi.fn();

    const currentSlots: readonly RenderSlotFrame[] = [
      {
        slot: { pageIndex: 0, position: "center" },
        frame: createReadyFrame(0, 1, createFakeBitmap(400, 600)),
      },
    ];
    const leftSlots: readonly RenderSlotFrame[] = [
      {
        slot: { pageIndex: 1, position: "center" },
        frame: createReadyFrame(1, 1, createFakeBitmap(400, 600)),
      },
    ];
    const rightSlots: readonly RenderSlotFrame[] = [
      {
        slot: { pageIndex: 2, position: "center" },
        frame: createReadyFrame(2, 1, createFakeBitmap(400, 600)),
      },
    ];

    const { unmount } = render(
      <Profiler id="reader-canvas" onRender={onProfilerRender}>
        <ReaderCanvas
          slots={currentSlots}
          leftNeighborSlots={leftSlots}
          rightNeighborSlots={rightSlots}
          getWebGL2Context={() => gl}
          onRendererReady={onRendererReady}
        />
      </Profiler>,
    );

    const canvas = screen.getByTestId("reader-canvas");
    expect(canvas).toHaveAttribute("data-zoom", "1.00");
    expect(canvas).toHaveAttribute("data-pan-x", "0");
    expect(canvas).toHaveAttribute("data-pan-y", "0");
    expect(canvas).toHaveAttribute("data-slide-offset-px", "0");
    expect(canvas).toHaveAttribute("data-filmstrip-active", "false");
    expect(handleRef.current).not.toBeNull();

    // 命令的カメラ更新中は React 再レンダー (Profiler onRender) および texImage2D を発生させない
    onProfilerRender.mockClear();
    mocks.texImage2D.mockClear();
    mocks.drawArrays.mockClear();
    renderSceneSpy.mockClear();

    handleRef.current?.setCameraTransform({
      zoom: 2.25,
      panX: -120.4,
      panY: 60.6,
      slideOffsetPx: 99,
    });

    expect(onProfilerRender).not.toHaveBeenCalled();
    expect(mocks.texImage2D).not.toHaveBeenCalled();
    expect(renderSceneSpy).toHaveBeenCalledTimes(1);
    expect(renderSceneSpy).toHaveBeenCalledWith({
      currentSlots,
      leftNeighborSlots: leftSlots,
      rightNeighborSlots: rightSlots,
    });
    expect(mocks.drawArrays).toHaveBeenCalledTimes(1);
    expect(canvas).toHaveAttribute("data-zoom", "2.25");
    expect(canvas).toHaveAttribute("data-pan-x", "-120");
    expect(canvas).toHaveAttribute("data-pan-y", "61");
    expect(canvas).toHaveAttribute("data-slide-offset-px", "0");
    expect(canvas).toHaveAttribute("data-filmstrip-active", "false");

    // フィルムストリップ等倍スライド時も React 再レンダーゼロで現在頁＋左隣接スロットを並列描画する
    // （初出現の左隣接スロットのみ初回アップロードされ、以降の 60fps スライドフレームでは texImage2D 0 回）
    mocks.drawArrays.mockClear();
    handleRef.current?.setCameraTransform({
      zoom: 1,
      panX: 50,
      panY: -50,
      slideOffsetPx: 140.4,
    });

    expect(onProfilerRender).not.toHaveBeenCalled();
    expect(mocks.texImage2D).toHaveBeenCalledTimes(1);
    expect(mocks.drawArrays).toHaveBeenCalledTimes(2);
    expect(canvas).toHaveAttribute("data-zoom", "1.00");
    expect(canvas).toHaveAttribute("data-pan-x", "0");
    expect(canvas).toHaveAttribute("data-pan-y", "0");
    expect(canvas).toHaveAttribute("data-slide-offset-px", "140");
    expect(canvas).toHaveAttribute("data-filmstrip-active", "true");
    expect(canvas).toHaveAttribute("data-rendered-slots", "center:0");

    mocks.texImage2D.mockClear();
    mocks.drawArrays.mockClear();
    handleRef.current?.setCameraTransform({
      zoom: 1,
      panX: 0,
      panY: 0,
      slideOffsetPx: 180,
    });
    expect(onProfilerRender).not.toHaveBeenCalled();
    expect(mocks.texImage2D).not.toHaveBeenCalled();
    expect(mocks.drawArrays).toHaveBeenCalledTimes(2);
    expect(canvas).toHaveAttribute("data-slide-offset-px", "180");
    expect(canvas).toHaveAttribute("data-filmstrip-active", "true");

    // 四捨五入で 0px となる微小スライド時は data-filmstrip-active="false"
    handleRef.current?.setCameraTransform({
      zoom: 1,
      panX: 0,
      panY: 0,
      slideOffsetPx: 0.4,
    });
    expect(onProfilerRender).not.toHaveBeenCalled();
    expect(canvas).toHaveAttribute("data-slide-offset-px", "0");
    expect(canvas).toHaveAttribute("data-filmstrip-active", "false");

    // アンマウント後（canvasRef.current === null）に呼ばれても安全に完了する
    const savedHandle = handleRef.current;
    unmount();
    expect(() => {
      savedHandle?.setCameraTransform({
        zoom: 2,
        panX: 10,
        panY: 10,
        slideOffsetPx: 0,
      });
    }).not.toThrow();
  });

  it("liveCameraRefとprevCameraPropRefによりslots・隣接スロット更新時のカメラ巻き戻りを防ぎつつcameraTransform Prop変更時のみ追従すること (AC-GL-11)", () => {
    mockCanvasBoundingRect(400, 600);

    const renderSceneSpy = vi.spyOn(
      WebGLRendererCoreModule.WebGLRendererCore.prototype,
      "renderScene",
    );

    const { gl, mocks } = createMockWebGL2Context();
    const handleRef: { current: ReaderCanvasHandle | null } = { current: null };
    const onRendererReady = vi.fn((handle: ReaderCanvasHandle | null) => {
      handleRef.current = handle;
    });

    const slot0: readonly RenderSlotFrame[] = [
      {
        slot: { pageIndex: 0, position: "center" },
        frame: createReadyFrame(0, 1, createFakeBitmap(400, 600)),
      },
    ];
    const slot1: readonly RenderSlotFrame[] = [
      {
        slot: { pageIndex: 1, position: "center" },
        frame: createReadyFrame(1, 2, createFakeBitmap(400, 600)),
      },
    ];
    const leftMissing: readonly RenderSlotFrame[] = [
      { slot: { pageIndex: 2, position: "center" }, frame: null },
    ];
    const leftReady: readonly RenderSlotFrame[] = [
      {
        slot: { pageIndex: 2, position: "center" },
        frame: createReadyFrame(2, 2, createFakeBitmap(400, 600)),
      },
    ];
    const rightReady: readonly RenderSlotFrame[] = [
      {
        slot: { pageIndex: 3, position: "center" },
        frame: createReadyFrame(3, 2, createFakeBitmap(400, 600)),
      },
    ];

    const { rerender } = render(
      <ReaderCanvas
        slots={slot0}
        leftNeighborSlots={leftMissing}
        cameraTransform={DEFAULT_CAMERA_TRANSFORM}
        getWebGL2Context={() => gl}
        onRendererReady={onRendererReady}
      />,
    );

    const canvas = screen.getByTestId("reader-canvas");
    handleRef.current?.setCameraTransform({
      zoom: 2,
      panX: -80,
      panY: 40,
      slideOffsetPx: 0,
    });
    expect(canvas).toHaveAttribute("data-zoom", "2.00");
    expect(canvas).toHaveAttribute("data-pan-x", "-80");
    expect(canvas).toHaveAttribute("data-pan-y", "40");

    // slots / 隣接スロットだけ更新され cameraTransform Prop が同じ正規化値のままなら liveCameraRef を巻き戻さない
    renderSceneSpy.mockClear();
    rerender(
      <ReaderCanvas
        slots={slot1}
        leftNeighborSlots={leftReady}
        rightNeighborSlots={rightReady}
        cameraTransform={{ ...DEFAULT_CAMERA_TRANSFORM }}
        getWebGL2Context={() => gl}
        onRendererReady={onRendererReady}
      />,
    );

    expect(canvas).toHaveAttribute("data-zoom", "2.00");
    expect(canvas).toHaveAttribute("data-pan-x", "-80");
    expect(canvas).toHaveAttribute("data-pan-y", "40");
    expect(canvas).toHaveAttribute("data-slide-offset-px", "0");
    expect(canvas).toHaveAttribute("data-filmstrip-active", "false");
    expect(canvas).toHaveAttribute("data-rendered-slots", "center:1");
    expect(renderSceneSpy).toHaveBeenCalledWith({
      currentSlots: slot1,
      leftNeighborSlots: leftReady,
      rightNeighborSlots: rightReady,
    });

    // ドラッグ途中（slideOffsetPx=180）に隣接スロットが L1 到着で更新されてもスライド量は巻き戻らず即並列描画する
    rerender(
      <ReaderCanvas
        slots={slot1}
        leftNeighborSlots={leftMissing}
        cameraTransform={DEFAULT_CAMERA_TRANSFORM}
        getWebGL2Context={() => gl}
        onRendererReady={onRendererReady}
      />,
    );
    handleRef.current?.setCameraTransform({
      zoom: 1,
      panX: 0,
      panY: 0,
      slideOffsetPx: 180,
    });
    expect(canvas).toHaveAttribute("data-slide-offset-px", "180");
    expect(canvas).toHaveAttribute("data-filmstrip-active", "true");

    mocks.drawArrays.mockClear();
    rerender(
      <ReaderCanvas
        slots={slot1}
        leftNeighborSlots={leftReady}
        cameraTransform={DEFAULT_CAMERA_TRANSFORM}
        getWebGL2Context={() => gl}
        onRendererReady={onRendererReady}
      />,
    );
    expect(canvas).toHaveAttribute("data-slide-offset-px", "180");
    expect(canvas).toHaveAttribute("data-filmstrip-active", "true");
    expect(mocks.drawArrays).toHaveBeenCalledTimes(2);

    // cameraTransform Prop 自体が変化したときだけ新しい Prop 値へ更新される
    const nextPropTransform: ReaderCameraTransform = {
      zoom: 1.5,
      panX: 25,
      panY: -15,
      slideOffsetPx: 0,
    };
    rerender(
      <ReaderCanvas
        slots={slot1}
        leftNeighborSlots={leftReady}
        cameraTransform={nextPropTransform}
        getWebGL2Context={() => gl}
        onRendererReady={onRendererReady}
      />,
    );
    expect(canvas).toHaveAttribute("data-zoom", "1.50");
    expect(canvas).toHaveAttribute("data-pan-x", "25");
    expect(canvas).toHaveAttribute("data-pan-y", "-15");
    expect(canvas).toHaveAttribute("data-slide-offset-px", "0");
    expect(canvas).toHaveAttribute("data-filmstrip-active", "false");

    // 正規化後が同一な cameraTransform Prop 変化では不要な再描画をスキップする
    mocks.drawArrays.mockClear();
    rerender(
      <ReaderCanvas
        slots={slot1}
        leftNeighborSlots={leftReady}
        cameraTransform={{
          zoom: 1.5,
          panX: 25,
          panY: -15,
          slideOffsetPx: 99,
        }}
        getWebGL2Context={() => gl}
        onRendererReady={onRendererReady}
      />,
    );
    expect(mocks.drawArrays).not.toHaveBeenCalled();

    // Prop が等倍に戻ったときのみリセットされる
    rerender(
      <ReaderCanvas
        slots={slot1}
        leftNeighborSlots={leftReady}
        cameraTransform={DEFAULT_CAMERA_TRANSFORM}
        getWebGL2Context={() => gl}
        onRendererReady={onRendererReady}
      />,
    );
    expect(canvas).toHaveAttribute("data-zoom", "1.00");
    expect(canvas).toHaveAttribute("data-pan-x", "0");
    expect(canvas).toHaveAttribute("data-pan-y", "0");
    expect(canvas).toHaveAttribute("data-slide-offset-px", "0");
    expect(canvas).toHaveAttribute("data-filmstrip-active", "false");
  });

  it("handle.setCameraTransform(next, scene)が次シーンとカメラを1回のrenderSceneかつReact再レンダーゼロで原子的更新し内部状態再レンダーでも旧slots Propへ戻らないこと (AC-GL-11, HO-29)", () => {
    mockCanvasBoundingRect(400, 600);

    const renderSceneSpy = vi.spyOn(
      WebGLRendererCoreModule.WebGLRendererCore.prototype,
      "renderScene",
    );

    const { gl } = createMockWebGL2Context();
    const handleRef: { current: ReaderCanvasHandle | null } = { current: null };
    const onRendererReady = vi.fn((handle: ReaderCanvasHandle | null) => {
      handleRef.current = handle;
    });
    const onProfilerRender = vi.fn();

    const slot0: readonly RenderSlotFrame[] = [
      {
        slot: { pageIndex: 0, position: "center" },
        frame: createReadyFrame(0, 1, createFakeBitmap(400, 600)),
      },
    ];
    const slot1: readonly RenderSlotFrame[] = [
      {
        slot: { pageIndex: 1, position: "center" },
        frame: createReadyFrame(1, 2, createFakeBitmap(400, 600)),
      },
    ];
    const nextLeft: readonly RenderSlotFrame[] = [
      {
        slot: { pageIndex: 2, position: "center" },
        frame: createReadyFrame(2, 2, createFakeBitmap(400, 600)),
      },
    ];
    const nextRight: readonly RenderSlotFrame[] = [
      {
        slot: { pageIndex: 0, position: "center" },
        frame: createReadyFrame(0, 1, createFakeBitmap(400, 600)),
      },
    ];

    const { rerender, unmount } = render(
      <Profiler id="reader-canvas-atomic" onRender={onProfilerRender}>
        <ReaderCanvas
          slots={slot0}
          leftNeighborSlots={slot1}
          cameraTransform={DEFAULT_CAMERA_TRANSFORM}
          getWebGL2Context={() => gl}
          onRendererReady={onRendererReady}
        />
      </Profiler>,
    );

    const canvas = screen.getByTestId("reader-canvas");
    expect(canvas).toHaveAttribute("data-rendered-page", "0");

    handleRef.current?.setCameraTransform({
      zoom: 1,
      panX: 0,
      panY: 0,
      slideOffsetPx: 140,
    });
    expect(canvas).toHaveAttribute("data-filmstrip-active", "true");

    onProfilerRender.mockClear();
    renderSceneSpy.mockClear();
    handleRef.current?.setCameraTransform(DEFAULT_CAMERA_TRANSFORM, {
      currentSlots: slot1,
      leftNeighborSlots: nextLeft,
      rightNeighborSlots: nextRight,
    });

    // React 再レンダーゼロかつ1回の renderScene で slot1 が slideOffsetPx=0 として直接描画され、slot0 は再描画されない
    expect(onProfilerRender).not.toHaveBeenCalled();
    expect(renderSceneSpy).toHaveBeenCalledTimes(1);
    expect(renderSceneSpy).toHaveBeenCalledWith({
      currentSlots: slot1,
      leftNeighborSlots: nextLeft,
      rightNeighborSlots: nextRight,
    });
    expect(canvas).toHaveAttribute("data-rendered-page", "1");
    expect(canvas).toHaveAttribute("data-rendered-slots", "center:1");
    expect(canvas).toHaveAttribute("data-slide-offset-px", "0");
    expect(canvas).toHaveAttribute("data-filmstrip-active", "false");

    // 同じ次シーンで続けて命令更新しても先祖返りせず React 再レンダーも起きない
    renderSceneSpy.mockClear();
    handleRef.current?.setCameraTransform({
      zoom: 1.25,
      panX: 0,
      panY: 0,
      slideOffsetPx: 0,
    });
    expect(onProfilerRender).not.toHaveBeenCalled();
    expect(renderSceneSpy).toHaveBeenCalledTimes(1);
    expect(renderSceneSpy).toHaveBeenCalledWith({
      currentSlots: slot1,
      leftNeighborSlots: nextLeft,
      rightNeighborSlots: nextRight,
    });
    expect(canvas).toHaveAttribute("data-rendered-page", "1");
    expect(canvas).toHaveAttribute("data-zoom", "1.25");

    // 親が新しい slot1 Prop で再レンダーすると useLayoutEffect で正規同期される
    rerender(
      <Profiler id="reader-canvas-atomic" onRender={onProfilerRender}>
        <ReaderCanvas
          slots={slot1}
          leftNeighborSlots={nextLeft}
          rightNeighborSlots={nextRight}
          cameraTransform={DEFAULT_CAMERA_TRANSFORM}
          getWebGL2Context={() => gl}
          onRendererReady={onRendererReady}
        />
      </Profiler>,
    );
    expect(canvas).toHaveAttribute("data-rendered-page", "1");

    // アンマウント後に空シーン付きで呼ばれても null canvas ガードにより安全終了する
    const savedHandle = handleRef.current;
    unmount();
    expect(() => {
      savedHandle?.setCameraTransform(DEFAULT_CAMERA_TRANSFORM, {
        currentSlots: [],
      });
    }).not.toThrow();
  });

  it("React StrictMode の二重マウント・再マウント後も data-rendered-* DOM 属性が正しく復元されること (AC-GL-05)", () => {
    mockCanvasBoundingRect(400, 600);
    const { gl } = createMockWebGL2Context();
    const slot0: readonly RenderSlotFrame[] = [
      {
        slot: { pageIndex: 0, position: "center" },
        frame: createReadyFrame(0, 1, createFakeBitmap(400, 600)),
      },
    ];

    render(
      <StrictMode>
        <ReaderCanvas slots={slot0} getWebGL2Context={() => gl} />
      </StrictMode>,
    );

    const canvas = screen.getByTestId("reader-canvas");
    expect(canvas).toHaveAttribute("data-webgl-status", "ready");
    expect(canvas).toHaveAttribute("data-rendered-page", "0");
    expect(canvas).toHaveAttribute("data-rendered-slots", "center:0");
    expect(canvas).toHaveAttribute("data-rendered-epoch", "1");
  });

  it("webglcontextlost中のcameraTransform・setCameraTransform同期とwebglcontextrestored自動再描画復帰およびgl=null時カメラ属性同期を行うこと (AC-GL-05, AC-GL-11)", () => {
    mockCanvasBoundingRect(400, 600);

    const setCameraSpy = vi.spyOn(
      WebGLRendererCoreModule.WebGLRendererCore.prototype,
      "setCameraTransform",
    );

    const { gl, mocks } = createMockWebGL2Context();
    const handleRef: { current: ReaderCanvasHandle | null } = { current: null };
    const onRendererReady = vi.fn((handle: ReaderCanvasHandle | null) => {
      handleRef.current = handle;
    });

    const slots: readonly RenderSlotFrame[] = [
      {
        slot: { pageIndex: 0, position: "center" },
        frame: createReadyFrame(0, 1, createFakeBitmap(400, 600)),
      },
    ];
    const leftSlots: readonly RenderSlotFrame[] = [
      {
        slot: { pageIndex: 1, position: "center" },
        frame: createReadyFrame(1, 1, createFakeBitmap(400, 600)),
      },
    ];

    const { rerender, unmount } = render(
      <ReaderCanvas
        slots={slots}
        leftNeighborSlots={leftSlots}
        cameraTransform={{ zoom: 2, panX: -50, panY: 20, slideOffsetPx: 0 }}
        getWebGL2Context={() => gl}
        onRendererReady={onRendererReady}
      />,
    );

    const canvas = screen.getByTestId("reader-canvas");
    const savedHandle = handleRef.current;
    expect(canvas).toHaveAttribute("data-zoom", "2.00");

    // 1. webglcontextlost 発火後もカメラ DOM 属性は維持される
    act(() => {
      canvas.dispatchEvent(new Event("webglcontextlost", { cancelable: true }));
    });
    expect(canvas).toHaveAttribute("data-webgl-status", "context-lost");
    expect(canvas).toHaveAttribute("data-zoom", "2.00");

    // ロスト中にハンドル経由で setCameraTransform しても drawArrays は走らず状態・DOM のみ同期
    setCameraSpy.mockClear();
    mocks.drawArrays.mockClear();
    savedHandle?.setCameraTransform({
      zoom: 1,
      panX: 0,
      panY: 0,
      slideOffsetPx: 150,
    });
    expect(setCameraSpy).toHaveBeenCalledWith({
      zoom: 1,
      panX: 0,
      panY: 0,
      slideOffsetPx: 150,
    });
    expect(canvas).toHaveAttribute("data-zoom", "1.00");
    expect(canvas).toHaveAttribute("data-slide-offset-px", "150");
    expect(canvas).toHaveAttribute("data-filmstrip-active", "true");
    expect(mocks.drawArrays).not.toHaveBeenCalled();

    // ロスト中に Prop 経由で cameraTransform を更新しても setCameraTransform と DOM 属性のみ同期
    setCameraSpy.mockClear();
    rerender(
      <ReaderCanvas
        slots={slots}
        leftNeighborSlots={leftSlots}
        cameraTransform={{ zoom: 2.5, panX: 40, panY: -30, slideOffsetPx: 0 }}
        getWebGL2Context={() => gl}
        onRendererReady={onRendererReady}
      />,
    );
    expect(setCameraSpy).toHaveBeenCalledWith({
      zoom: 2.5,
      panX: 40,
      panY: -30,
      slideOffsetPx: 0,
    });
    expect(canvas).toHaveAttribute("data-zoom", "2.50");
    expect(canvas).toHaveAttribute("data-pan-x", "40");
    expect(canvas).toHaveAttribute("data-pan-y", "-30");
    expect(canvas).toHaveAttribute("data-slide-offset-px", "0");
    expect(canvas).toHaveAttribute("data-filmstrip-active", "false");
    expect(mocks.drawArrays).not.toHaveBeenCalled();

    // 2. webglcontextrestored 発火時にロスト中に同期された最新 cameraTransform (2.5x, +40, -30) で自動再描画される
    mocks.uniform2f.mockClear();
    act(() => {
      canvas.dispatchEvent(new Event("webglcontextrestored"));
    });
    expect(canvas).toHaveAttribute("data-webgl-status", "ready");
    expect(canvas).toHaveAttribute("data-rendered-slots", "center:0");
    expect(mocks.drawArrays).toHaveBeenCalledTimes(1);
    expect(mocks.uniform2f).toHaveBeenCalledWith(
      { name: "u_scale" },
      expect.closeTo(2.5, 5),
      expect.closeTo(2.5, 5),
    );
    expect(mocks.uniform2f).toHaveBeenCalledWith(
      { name: "u_offset" },
      expect.closeTo(0.2, 5),
      expect.closeTo(0.1, 5),
    );
    unmount();

    // 3. gl === null（renderer === null）時も初期・Prop変更でカメラ DOM 属性が同期される
    const { rerender: rerenderNoGl } = render(
      <ReaderCanvas
        slots={[]}
        cameraTransform={{ zoom: 3, panX: 10, panY: -20, slideOffsetPx: 0 }}
        getWebGL2Context={() => null}
      />,
    );
    const noGlCanvas = screen.getByTestId("reader-canvas");
    expect(noGlCanvas).toHaveAttribute("data-webgl-status", "error");
    expect(noGlCanvas).toHaveAttribute("data-zoom", "3.00");
    expect(noGlCanvas).toHaveAttribute("data-pan-x", "10");
    expect(noGlCanvas).toHaveAttribute("data-pan-y", "-20");

    rerenderNoGl(
      <ReaderCanvas
        slots={[]}
        cameraTransform={{ zoom: 1, panX: 0, panY: 0, slideOffsetPx: 90 }}
        getWebGL2Context={() => null}
      />,
    );
    expect(noGlCanvas).toHaveAttribute("data-zoom", "1.00");
    expect(noGlCanvas).toHaveAttribute("data-slide-offset-px", "90");
    expect(noGlCanvas).toHaveAttribute("data-filmstrip-active", "true");
  });
});
