import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { diagnosticLogger } from "../diagnostics/diagnosticLogger";
import type { DecodedPageFrame, PageCropMetrics } from "../engine/types";
import {
  WebGLInitError,
  WebGLRendererCore,
  clampViewportDimensions,
  computeAspectFitScale,
  computeSlotsContentBounds,
  formatRenderedUvRectsAttribute,
  resolveSlotUvRect,
} from "./WebGLRendererCore";
import { DEFAULT_CAMERA_TRANSFORM } from "./cameraTransform";
import { DEFAULT_SHADER_CORRECTION_PARAMS } from "./shaderParams";
import type {
  ReaderCameraTransform,
  RenderSlotFrame,
  ShaderCorrectionParams,
} from "./types";

function createFakeBitmap(width = 800, height = 1200): ImageBitmap {
  return {
    width,
    height,
    close: vi.fn(),
  } as unknown as ImageBitmap;
}

function createReadyFrame(
  pageIndex: number,
  bitmap = createFakeBitmap(),
  epoch = 1,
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
  epoch = 1,
): Extract<DecodedPageFrame, { status: "error" }> {
  return {
    status: "error",
    pageIndex,
    epoch,
    errorCode: "DECODE_FAILED",
    message: `page ${pageIndex} error`,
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

interface MockGLOverrides {
  canvasWidth?: number;
  canvasHeight?: number;
  maxViewportDims?: ArrayLike<number> | null;
  maxTextureSize?: unknown;
  omitIsContextLost?: boolean;
  isContextLost?: () => boolean;
  createShader?: (type: number) => WebGLShader | null;
  compileStatus?: (shader: WebGLShader) => boolean;
  shaderInfoLog?: string | null;
  createProgram?: () => WebGLProgram | null;
  linkStatus?: boolean;
  programInfoLog?: string | null;
  attribLocations?: Record<string, number>;
  uniformLocations?: Record<string, WebGLUniformLocation | null>;
  createVertexArray?: () => WebGLVertexArrayObject | null;
  createBuffer?: () => WebGLBuffer | null;
  createTexture?: () => WebGLTexture | null;
  onTexImage2D?: () => void;
}

function createMockWebGL2Context(overrides: MockGLOverrides = {}) {
  let shaderSeq = 0;
  let programSeq = 0;
  let vaoSeq = 0;
  let bufferSeq = 0;
  let textureSeq = 0;
  const shaderTypes = new Map<WebGLShader, number>();

  const canvas = {
    width: overrides.canvasWidth ?? 300,
    height: overrides.canvasHeight ?? 150,
  };

  const gl: Record<string, unknown> = {
    VERTEX_SHADER: 0x8b31,
    FRAGMENT_SHADER: 0x8b30,
    COMPILE_STATUS: 0x8b81,
    LINK_STATUS: 0x8b82,
    ARRAY_BUFFER: 0x8892,
    STATIC_DRAW: 0x88e4,
    FLOAT: 0x1406,
    MAX_VIEWPORT_DIMS: 0x0d3a,
    MAX_TEXTURE_SIZE: 0x0d33,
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
    canvas,
    createShader: vi.fn((type: number) => {
      if (overrides.createShader) {
        return overrides.createShader(type);
      }
      shaderSeq += 1;
      const shader = { id: shaderSeq, type } as unknown as WebGLShader;
      shaderTypes.set(shader, type);
      return shader;
    }),
    shaderSource: vi.fn(),
    compileShader: vi.fn(),
    getShaderParameter: vi.fn((shader: WebGLShader, pname: number) => {
      if (pname === 0x8b81 && overrides.compileStatus) {
        return overrides.compileStatus(shader);
      }
      return true;
    }),
    getShaderInfoLog: vi.fn(() =>
      overrides.shaderInfoLog !== undefined
        ? overrides.shaderInfoLog
        : "shader compile failed",
    ),
    deleteShader: vi.fn(),
    createProgram: vi.fn(() => {
      if (overrides.createProgram) {
        return overrides.createProgram();
      }
      programSeq += 1;
      return { id: programSeq } as unknown as WebGLProgram;
    }),
    attachShader: vi.fn(),
    linkProgram: vi.fn(),
    getProgramParameter: vi.fn((_program: WebGLProgram, pname: number) => {
      if (pname === 0x8b82 && overrides.linkStatus !== undefined) {
        return overrides.linkStatus;
      }
      return true;
    }),
    getProgramInfoLog: vi.fn(() =>
      overrides.programInfoLog !== undefined
        ? overrides.programInfoLog
        : "program link failed",
    ),
    deleteProgram: vi.fn(),
    getAttribLocation: vi.fn((_program: WebGLProgram, name: string) => {
      if (overrides.attribLocations && name in overrides.attribLocations) {
        return overrides.attribLocations[name]!;
      }
      return name === "a_position" ? 0 : 1;
    }),
    getUniformLocation: vi.fn((_program: WebGLProgram, name: string) => {
      if (overrides.uniformLocations && name in overrides.uniformLocations) {
        return overrides.uniformLocations[name]!;
      }
      return { name } as unknown as WebGLUniformLocation;
    }),
    createVertexArray: vi.fn(() => {
      if (overrides.createVertexArray) {
        return overrides.createVertexArray();
      }
      vaoSeq += 1;
      return { id: vaoSeq } as unknown as WebGLVertexArrayObject;
    }),
    deleteVertexArray: vi.fn(),
    bindVertexArray: vi.fn(),
    createBuffer: vi.fn(() => {
      if (overrides.createBuffer) {
        return overrides.createBuffer();
      }
      bufferSeq += 1;
      return { id: bufferSeq } as unknown as WebGLBuffer;
    }),
    deleteBuffer: vi.fn(),
    bindBuffer: vi.fn(),
    bufferData: vi.fn(),
    enableVertexAttribArray: vi.fn(),
    vertexAttribPointer: vi.fn(),
    getParameter: vi.fn((pname: number) => {
      if (pname === 0x0d3a) {
        return overrides.maxViewportDims !== undefined
          ? overrides.maxViewportDims
          : new Int32Array([4096, 4096]);
      }
      if (pname === 0x0d33) {
        return overrides.maxTextureSize !== undefined
          ? overrides.maxTextureSize
          : 4096;
      }
      return null;
    }),
    clearColor: vi.fn(),
    clear: vi.fn(),
    viewport: vi.fn(),
    createTexture: vi.fn(() => {
      if (overrides.createTexture) {
        return overrides.createTexture();
      }
      textureSeq += 1;
      return { id: textureSeq } as unknown as WebGLTexture;
    }),
    deleteTexture: vi.fn(),
    activeTexture: vi.fn(),
    bindTexture: vi.fn(),
    pixelStorei: vi.fn(),
    texImage2D: vi.fn(() => {
      overrides.onTexImage2D?.();
    }),
    generateMipmap: vi.fn(),
    texParameteri: vi.fn(),
    useProgram: vi.fn(),
    uniform2f: vi.fn(),
    uniform1f: vi.fn(),
    uniform1i: vi.fn(),
    drawArrays: vi.fn(),
  };

  if (!overrides.omitIsContextLost) {
    gl.isContextLost = vi.fn(() =>
      overrides.isContextLost ? overrides.isContextLost() : false,
    );
  }

  return {
    gl: gl as unknown as WebGL2RenderingContext,
    mocks: gl as Record<string, ReturnType<typeof vi.fn>> & {
      canvas: typeof canvas;
      TEXTURE_2D: number;
      UNPACK_ALIGNMENT: number;
      RGBA: number;
      UNSIGNED_BYTE: number;
      TEXTURE_MIN_FILTER: number;
      TEXTURE_MAG_FILTER: number;
      TEXTURE_WRAP_S: number;
      TEXTURE_WRAP_T: number;
      LINEAR_MIPMAP_LINEAR: number;
      LINEAR: number;
      CLAMP_TO_EDGE: number;
      TRIANGLE_STRIP: number;
      COLOR_BUFFER_BIT: number;
    },
    shaderTypes,
  };
}

describe("computeAspectFitScale", () => {
  it("画像とビューポートのアスペクト比に応じて中央内接スケールを計算すること (AC-GL-02)", () => {
    const [sx1, sy1] = computeAspectFitScale(800, 1200, 1200, 1200);
    expect(sx1).toBeCloseTo(2 / 3);
    expect(sy1).toBe(1);

    const [sx2, sy2] = computeAspectFitScale(1600, 800, 1000, 1000);
    expect(sx2).toBe(1);
    expect(sy2).toBeCloseTo(0.5);

    expect(computeAspectFitScale(800, 1200, 400, 600)).toEqual([1, 1]);
  });

  it("0以下や非有限のサイズ入力に対して安全なフォールバック[1, 1]を返すこと", () => {
    expect(computeAspectFitScale(0, 1200, 800, 600)).toEqual([1, 1]);
    expect(computeAspectFitScale(800, -10, 800, 600)).toEqual([1, 1]);
    expect(computeAspectFitScale(800, 1200, 0, 600)).toEqual([1, 1]);
    expect(computeAspectFitScale(800, 1200, 800, Number.NaN)).toEqual([1, 1]);
  });
});

describe("clampViewportDimensions", () => {
  it("CSSサイズとDPRを乗算しMAX_VIEWPORT_DIMS超過時はアスペクト比を維持してクランプすること (AC-GL-04)", () => {
    expect(clampViewportDimensions(400, 600, 2, [4096, 4096])).toEqual({
      width: 800,
      height: 1200,
    });

    expect(clampViewportDimensions(3000, 2000, 2, [4096, 4096])).toEqual({
      width: 4096,
      height: 2730,
    });

    expect(clampViewportDimensions(1000, 3000, 2, [4096, 4096])).toEqual({
      width: 1365,
      height: 4096,
    });
  });

  it("0以下・非有限値・無効なMAX_VIEWPORT_DIMSに対して最小1へ安全にクランプすること", () => {
    expect(clampViewportDimensions(0, -20, 0, [4096, 4096])).toEqual({
      width: 1,
      height: 1,
    });

    expect(clampViewportDimensions(0.1, 0.2, Number.NaN, [4096, 4096])).toEqual(
      {
        width: 1,
        height: 1,
      },
    );

    expect(clampViewportDimensions(800, 600, 1, null)).toEqual({
      width: 800,
      height: 600,
    });

    expect(clampViewportDimensions(800, 600, 1, [0, -1])).toEqual({
      width: 800,
      height: 600,
    });
  });
});

describe("WebGLRendererCore", () => {
  beforeEach(() => {
    diagnosticLogger.clear();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("WebGLInitErrorがWEBGL_INIT_FAILEDコードと任意causeを保持すること", () => {
    const err1 = new WebGLInitError("初期化失敗");
    expect(err1.name).toBe("WebGLInitError");
    expect(err1.code).toBe("WEBGL_INIT_FAILED");
    expect(err1.cause).toBeUndefined();

    const rootCause = new Error("root");
    const err2 = new WebGLInitError("詳細失敗", rootCause);
    expect(err2.cause).toBe(rootCause);
  });

  it("シェーダー・プログラム・ロケーション・VAO/VBO生成失敗時にリソースを解放してWebGLInitErrorを送出すること", () => {
    const { gl: gl1 } = createMockWebGL2Context({
      createShader: () => null,
    });
    expect(() => new WebGLRendererCore(gl1)).toThrow(WebGLInitError);

    const { gl: gl2, mocks: m2 } = createMockWebGL2Context({
      compileStatus: () => false,
      shaderInfoLog: null,
    });
    expect(() => new WebGLRendererCore(gl2)).toThrow(WebGLInitError);
    expect(m2.deleteShader).toHaveBeenCalledTimes(1);

    const { gl: gl3, mocks: m3 } = createMockWebGL2Context({
      createShader: (type) =>
        type === 0x8b31 ? ({ id: 1 } as unknown as WebGLShader) : null,
    });
    expect(() => new WebGLRendererCore(gl3)).toThrow(WebGLInitError);
    expect(m3.deleteShader).toHaveBeenCalledTimes(1);

    const {
      gl: gl4,
      mocks: m4,
      shaderTypes: st4,
    } = createMockWebGL2Context({
      compileStatus: (shader) => st4.get(shader) === 0x8b31,
    });
    expect(() => new WebGLRendererCore(gl4)).toThrow(WebGLInitError);
    expect(m4.deleteShader).toHaveBeenCalledTimes(2);

    const { gl: gl5, mocks: m5 } = createMockWebGL2Context({
      createProgram: () => null,
    });
    expect(() => new WebGLRendererCore(gl5)).toThrow(WebGLInitError);
    expect(m5.deleteShader).toHaveBeenCalledTimes(2);

    const { gl: gl6, mocks: m6 } = createMockWebGL2Context({
      linkStatus: false,
      programInfoLog: null,
    });
    expect(() => new WebGLRendererCore(gl6)).toThrow(WebGLInitError);
    expect(m6.deleteProgram).toHaveBeenCalledTimes(1);
    expect(m6.deleteShader).toHaveBeenCalledTimes(2);

    const badLocationCases: MockGLOverrides[] = [
      { attribLocations: { a_position: -1 } },
      { attribLocations: { a_texCoord: -1 } },
      { uniformLocations: { u_scale: null } },
      { uniformLocations: { u_offset: null } },
      { uniformLocations: { u_uvScale: null } },
      { uniformLocations: { u_uvOffset: null } },
      { uniformLocations: { u_texture: null } },
      { uniformLocations: { u_sharpness: null } },
      { uniformLocations: { u_whitePoint: null } },
      { uniformLocations: { u_blackPoint: null } },
      { uniformLocations: { u_gamma: null } },
    ];
    for (const badOverrides of badLocationCases) {
      const { gl: glLoc, mocks: mLoc } = createMockWebGL2Context(badOverrides);
      expect(() => new WebGLRendererCore(glLoc)).toThrow(WebGLInitError);
      expect(mLoc.deleteProgram).toHaveBeenCalledTimes(1);
      expect(mLoc.deleteShader).toHaveBeenCalledTimes(2);
    }

    const { gl: gl8, mocks: m8 } = createMockWebGL2Context({
      createVertexArray: () => null,
    });
    expect(() => new WebGLRendererCore(gl8)).toThrow(WebGLInitError);
    expect(m8.deleteBuffer).toHaveBeenCalledTimes(1);
    expect(m8.deleteVertexArray).not.toHaveBeenCalled();
    expect(m8.deleteProgram).toHaveBeenCalledTimes(1);

    const { gl: gl9, mocks: m9 } = createMockWebGL2Context({
      createBuffer: () => null,
    });
    expect(() => new WebGLRendererCore(gl9)).toThrow(WebGLInitError);
    expect(m9.deleteVertexArray).toHaveBeenCalledTimes(1);
    expect(m9.deleteBuffer).not.toHaveBeenCalled();
    expect(m9.deleteProgram).toHaveBeenCalledTimes(1);
  });

  it("MAX_TEXTURE_SIZEを取得・正規化してgetMaxTextureSizeで公開し不正値時は安全デフォルト4096を用いること (AC-GL-07)", () => {
    const { gl: glValid } = createMockWebGL2Context({ maxTextureSize: 8192.9 });
    const rendererValid = new WebGLRendererCore(glValid);
    expect(rendererValid.getMaxTextureSize()).toBe(8192);

    const invalidValues: unknown[] = [
      null,
      0,
      -512,
      Number.NaN,
      Number.POSITIVE_INFINITY,
      "4096",
    ];
    for (const invalidValue of invalidValues) {
      const { gl: glInvalid } = createMockWebGL2Context({
        maxTextureSize: invalidValue,
      });
      const rendererInvalid = new WebGLRendererCore(glInvalid);
      expect(rendererInvalid.getMaxTextureSize()).toBe(4096);
    }
  });

  it("resizeが実変更時のみcanvasサイズとgl.viewportを更新すること (AC-GL-04)", () => {
    const { gl, mocks } = createMockWebGL2Context({
      canvasWidth: 300,
      canvasHeight: 150,
    });
    const renderer = new WebGLRendererCore(gl);

    expect(renderer.resize(300, 150, 1)).toBe(true);
    expect(mocks.viewport).toHaveBeenCalledWith(0, 0, 300, 150);

    mocks.viewport.mockClear();
    expect(renderer.resize(300, 150, 1)).toBe(false);
    expect(mocks.viewport).not.toHaveBeenCalled();

    expect(renderer.resize(800, 600, 2)).toBe(true);
    expect(mocks.canvas.width).toBe(1600);
    expect(mocks.canvas.height).toBe(1200);
    expect(mocks.viewport).toHaveBeenCalledWith(0, 0, 1600, 1200);

    expect(renderer.resize(800, 500, 2)).toBe(true);
    expect(mocks.canvas.width).toBe(1600);
    expect(mocks.canvas.height).toBe(1000);
    expect(mocks.viewport).toHaveBeenCalledWith(0, 0, 1600, 1000);
  });

  it("renderFrameが純黒クリア・UNPACK_ALIGNMENT=1・generateMipmap・LINEAR_MIPMAP_LINEAR・u_offset=[0,0]で単一描画を行うこと (AC-GL-02, AC-GL-03)", () => {
    const { gl, mocks } = createMockWebGL2Context({
      canvasWidth: 1000,
      canvasHeight: 1000,
    });
    const renderer = new WebGLRendererCore(gl);

    renderer.renderFrame(null);
    expect(mocks.clearColor).toHaveBeenCalledWith(0, 0, 0, 1);
    expect(mocks.clear).toHaveBeenCalledWith(mocks.COLOR_BUFFER_BIT);
    expect(mocks.drawArrays).not.toHaveBeenCalled();

    renderer.renderFrame(createErrorFrame(0));
    expect(mocks.drawArrays).not.toHaveBeenCalled();

    renderer.resize(1200, 1200, 1);
    const bitmap0 = createFakeBitmap(800, 1200);
    const frame0 = createReadyFrame(0, bitmap0);
    renderer.renderFrame(frame0);

    expect(mocks.pixelStorei).toHaveBeenCalledWith(mocks.UNPACK_ALIGNMENT, 1);
    expect(mocks.texImage2D).toHaveBeenCalledWith(
      mocks.TEXTURE_2D,
      0,
      mocks.RGBA,
      mocks.RGBA,
      mocks.UNSIGNED_BYTE,
      bitmap0,
    );
    expect(mocks.generateMipmap).toHaveBeenCalledWith(mocks.TEXTURE_2D);
    expect(mocks.texParameteri).toHaveBeenCalledWith(
      mocks.TEXTURE_2D,
      mocks.TEXTURE_MIN_FILTER,
      mocks.LINEAR_MIPMAP_LINEAR,
    );
    expect(mocks.texParameteri).toHaveBeenCalledWith(
      mocks.TEXTURE_2D,
      mocks.TEXTURE_MAG_FILTER,
      mocks.LINEAR,
    );
    expect(mocks.texParameteri).toHaveBeenCalledWith(
      mocks.TEXTURE_2D,
      mocks.TEXTURE_WRAP_S,
      mocks.CLAMP_TO_EDGE,
    );
    expect(mocks.texParameteri).toHaveBeenCalledWith(
      mocks.TEXTURE_2D,
      mocks.TEXTURE_WRAP_T,
      mocks.CLAMP_TO_EDGE,
    );
    expect(mocks.uniform2f).toHaveBeenCalledWith(
      expect.objectContaining({ name: "u_scale" }),
      expect.closeTo(2 / 3, 5),
      1,
    );
    expect(mocks.uniform2f).toHaveBeenCalledWith(
      expect.objectContaining({ name: "u_offset" }),
      0,
      0,
    );
    expect(mocks.uniform1i).toHaveBeenCalledWith(expect.anything(), 0);
    expect(mocks.drawArrays).toHaveBeenCalledWith(mocks.TRIANGLE_STRIP, 0, 4);

    // 同一 bitmap での再描画はテクスチャを再利用して再転送しない
    mocks.texImage2D.mockClear();
    mocks.generateMipmap.mockClear();
    renderer.renderFrame(frame0);
    expect(mocks.texImage2D).not.toHaveBeenCalled();
    expect(mocks.generateMipmap).not.toHaveBeenCalled();
    expect(mocks.drawArrays).toHaveBeenCalledTimes(2);

    // 同一 pageIndex へ別 bitmap を描画すると旧テクスチャを解放して再アップロードする
    const bitmap0Next = createFakeBitmap(800, 1200);
    renderer.renderFrame(createReadyFrame(0, bitmap0Next));
    expect(mocks.deleteTexture).toHaveBeenCalledTimes(1);
    expect(mocks.texImage2D).toHaveBeenCalledTimes(1);
    expect(mocks.generateMipmap).toHaveBeenCalledTimes(1);
  });

  it("createTextureがnullを返した場合も安全に中断すること", () => {
    const { gl, mocks } = createMockWebGL2Context({
      createTexture: () => null,
    });
    const renderer = new WebGLRendererCore(gl);

    expect(
      renderer.renderSlots([
        {
          slot: { pageIndex: 0, position: "center" },
          frame: createReadyFrame(0),
        },
      ]),
    ).toEqual([]);
    expect(mocks.clear).toHaveBeenCalledTimes(1);
    expect(mocks.drawArrays).not.toHaveBeenCalled();
  });

  it("renderSlotsが2スロット見開きで高さ揃え背表紙密着フィット描画・片側欠損時半面背表紙寄せ描画を行うこと (AC-GL-08)", () => {
    const { gl, mocks } = createMockWebGL2Context({
      canvasWidth: 1600,
      canvasHeight: 1200,
    });
    const renderer = new WebGLRendererCore(gl);
    renderer.resize(1600, 1200, 1);

    // 空スロット配列は黒クリアのみ
    expect(renderer.renderSlots([])).toEqual([]);
    expect(mocks.drawArrays).not.toHaveBeenCalled();

    // 1. 両側 ready（左右非対称寸法: 左 600x1200 [normW=0.5], 右 900x1200 [normW=0.75]）
    // ビューポート 1250x1000 (aspect=1.25 = 0.5+0.75) -> 左 [-1, -0.2], 右 [-0.2, +1] で隙間ゼロ・高さ1.0
    renderer.resize(1250, 1000, 1);
    const leftBitmap = createFakeBitmap(600, 1200);
    const rightBitmap = createFakeBitmap(900, 1200);
    const twoSlots: RenderSlotFrame[] = [
      {
        slot: { pageIndex: 2, position: "left" },
        frame: createReadyFrame(2, leftBitmap),
      },
      {
        slot: { pageIndex: 1, position: "right" },
        frame: createReadyFrame(1, rightBitmap),
      },
    ];
    mocks.uniform2f.mockClear();
    mocks.drawArrays.mockClear();

    const renderedTwo = renderer.renderSlots(twoSlots);
    expect(renderedTwo).toEqual([
      { pageIndex: 2, position: "left" },
      { pageIndex: 1, position: "right" },
    ]);
    expect(mocks.drawArrays).toHaveBeenCalledTimes(2);
    // 左スロット scale=(0.4, 1), offset=(-0.6, 0) -> x範囲 [-1.0, -0.2]
    expect(mocks.uniform2f).toHaveBeenCalledWith(
      expect.objectContaining({ name: "u_scale" }),
      expect.closeTo(0.4, 5),
      expect.closeTo(1, 5),
    );
    expect(mocks.uniform2f).toHaveBeenCalledWith(
      expect.objectContaining({ name: "u_offset" }),
      expect.closeTo(-0.6, 5),
      expect.closeTo(0, 5),
    );
    // 右スロット scale=(0.6, 1), offset=(0.4, 0) -> x範囲 [-0.2, 1.0]
    expect(mocks.uniform2f).toHaveBeenCalledWith(
      expect.objectContaining({ name: "u_scale" }),
      expect.closeTo(0.6, 5),
      expect.closeTo(1, 5),
    );
    expect(mocks.uniform2f).toHaveBeenCalledWith(
      expect.objectContaining({ name: "u_offset" }),
      expect.closeTo(0.4, 5),
      expect.closeTo(0, 5),
    );

    // 2. 片側 error（右が error・左が ready）-> 左半画面 [-1, 0] の背表紙 x=0 寄せ
    renderer.resize(1200, 800, 1); // 半画面 600x800 (aspect=0.75)
    mocks.uniform2f.mockClear();
    mocks.drawArrays.mockClear();
    const leftOnlyResult = renderer.renderSlots([
      {
        slot: { pageIndex: 2, position: "left" },
        frame: createReadyFrame(2, createFakeBitmap(800, 1200)), // aspect=2/3 -> halfScaleX=8/9
      },
      {
        slot: { pageIndex: 1, position: "right" },
        frame: createErrorFrame(1),
      },
    ]);
    expect(leftOnlyResult).toEqual([{ pageIndex: 2, position: "left" }]);
    expect(mocks.drawArrays).toHaveBeenCalledTimes(1);
    expect(mocks.uniform2f).toHaveBeenCalledWith(
      expect.objectContaining({ name: "u_scale" }),
      expect.closeTo(4 / 9, 5),
      expect.closeTo(1, 5),
    );
    expect(mocks.uniform2f).toHaveBeenCalledWith(
      expect.objectContaining({ name: "u_offset" }),
      expect.closeTo(-4 / 9, 5),
      expect.closeTo(0, 5),
    );

    // 3. 左が null・右が ready -> 右半画面 [0, 1] の背表紙 x=0 寄せ（縦長狭い画面 800x1200）
    renderer.resize(800, 1200, 1); // 半画面 400x1200 (aspect=1/3), 画像 800x1200 (aspect=2/3) -> halfScaleX=1, halfScaleY=0.5
    mocks.uniform2f.mockClear();
    mocks.drawArrays.mockClear();
    const rightOnlyResult = renderer.renderSlots([
      { slot: { pageIndex: 2, position: "left" }, frame: null },
      {
        slot: { pageIndex: 1, position: "right" },
        frame: createReadyFrame(1, createFakeBitmap(800, 1200)),
      },
    ]);
    expect(rightOnlyResult).toEqual([{ pageIndex: 1, position: "right" }]);
    expect(mocks.drawArrays).toHaveBeenCalledTimes(1);
    expect(mocks.uniform2f).toHaveBeenCalledWith(
      expect.objectContaining({ name: "u_scale" }),
      expect.closeTo(0.5, 5),
      expect.closeTo(0.5, 5),
    );
    expect(mocks.uniform2f).toHaveBeenCalledWith(
      expect.objectContaining({ name: "u_offset" }),
      expect.closeTo(0.5, 5),
      expect.closeTo(0, 5),
    );

    // 4. 両側とも null/error -> 空配列
    expect(
      renderer.renderSlots([
        {
          slot: { pageIndex: 2, position: "left" },
          frame: createErrorFrame(2),
        },
        { slot: { pageIndex: 1, position: "right" }, frame: null },
      ]),
    ).toEqual([]);

    // 5. 単スロットに left / right を渡した場合も半画面描画・異常寸法フォールバックもクラッシュしない
    expect(
      renderer.renderSlots([
        {
          slot: { pageIndex: 3, position: "left" },
          frame: createReadyFrame(3, createFakeBitmap(800, 1200)),
        },
      ]),
    ).toEqual([{ pageIndex: 3, position: "left" }]);

    expect(
      renderer.renderSlots([
        {
          slot: { pageIndex: 4, position: "left" },
          frame: {
            status: "ready",
            pageIndex: 4,
            epoch: 1,
            width: 0,
            height: 100,
            bitmap: createFakeBitmap(100, 100),
          },
        },
        {
          slot: { pageIndex: 5, position: "right" },
          frame: {
            status: "ready",
            pageIndex: 5,
            epoch: 1,
            width: 100,
            height: 0,
            bitmap: createFakeBitmap(100, 100),
          },
        },
      ]),
    ).toEqual([
      { pageIndex: 4, position: "left" },
      { pageIndex: 5, position: "right" },
    ]);

    // 6. [right, left] 配列順で渡した場合も左右配置が正しく維持されること
    expect(
      renderer.renderSlots([
        {
          slot: { pageIndex: 1, position: "right" },
          frame: createReadyFrame(1, createFakeBitmap(800, 1200)),
        },
        {
          slot: { pageIndex: 2, position: "left" },
          frame: createReadyFrame(2, createFakeBitmap(800, 1200)),
        },
      ]),
    ).toEqual([
      { pageIndex: 1, position: "right" },
      { pageIndex: 2, position: "left" },
    ]);

    // 7. 2要素とも center のような非標準入力（ready あり／なし双方）でも安全にフォールバック処理すること
    expect(
      renderer.renderSlots([
        {
          slot: { pageIndex: 6, position: "center" },
          frame: createReadyFrame(6, createFakeBitmap(800, 1200)),
        },
        {
          slot: { pageIndex: 7, position: "center" },
          frame: createReadyFrame(7, createFakeBitmap(800, 1200)),
        },
      ]),
    ).toEqual([{ pageIndex: 6, position: "center" }]);

    expect(
      renderer.renderSlots([
        {
          slot: { pageIndex: 6, position: "center" },
          frame: null,
        },
        {
          slot: { pageIndex: 7, position: "center" },
          frame: createErrorFrame(7),
        },
      ]),
    ).toEqual([]);
  });

  it("MAX_TEXTURE_SIZE超過画像を非同期タイル分割し一時bitmap.close()・連続描画・片側待機結合配置維持を実行すること (AC-GL-07, AC-GL-08)", async () => {
    const croppedBitmaps: ImageBitmap[] = [];
    const cropCalls: Array<{
      sx: number;
      sy: number;
      sw: number;
      sh: number;
    }> = [];
    const createImageBitmapMock = vi.fn(
      async (
        _source: ImageBitmap,
        sx: number,
        sy: number,
        sw: number,
        sh: number,
      ) => {
        cropCalls.push({ sx, sy, sw, sh });
        const tile = createFakeBitmap(sw, sh);
        croppedBitmaps.push(tile);
        return tile;
      },
    );
    vi.stubGlobal("createImageBitmap", createImageBitmapMock);

    const { gl, mocks } = createMockWebGL2Context({
      canvasWidth: 1000,
      canvasHeight: 1000,
      maxTextureSize: 100,
    });
    const readyCallback = vi.fn();
    const renderer = new WebGLRendererCore(gl, {
      onAsyncTextureReady: readyCallback,
    });
    renderer.resize(1000, 1000, 1);

    // 左スロット: 通常 (50x100), 右スロット: 超過 (150x120 -> 2x2=4タイル)
    const normalLeftBitmap = createFakeBitmap(50, 100);
    const oversizedRightBitmap = createFakeBitmap(150, 120);
    const slots: RenderSlotFrame[] = [
      {
        slot: { pageIndex: 1, position: "left" },
        frame: createReadyFrame(1, normalLeftBitmap),
      },
      {
        slot: { pageIndex: 0, position: "right" },
        frame: createReadyFrame(0, oversizedRightBitmap),
      },
    ];

    // 初回描画: 右は非同期準備中のため左のみ完了。ただし結合配置 (normW_L=0.5, normW_R=1.25 -> combined=1.75) を維持！
    const firstResult = renderer.renderSlots(slots);
    expect(firstResult).toEqual([{ pageIndex: 1, position: "left" }]);
    expect(mocks.drawArrays).toHaveBeenCalledTimes(1);
    const leftScaleCall = mocks.uniform2f.mock.calls.find(
      (call) => (call[0] as { name: string }).name === "u_scale",
    );
    expect(leftScaleCall?.[1]).toBeCloseTo(0.5 / 1.75, 5);

    // 準備中の再呼出で warn ログおよび createImageBitmap が重複発火しないこと
    renderer.renderSlots(slots);
    const warns = diagnosticLogger
      .getEntries()
      .filter((e) => e.level === "warn" && e.scope === "webgl2");
    expect(warns).toHaveLength(1);

    await flushMicrotasks();

    expect(cropCalls).toEqual([
      { sx: 0, sy: 0, sw: 100, sh: 100 },
      { sx: 100, sy: 0, sw: 50, sh: 100 },
      { sx: 0, sy: 100, sw: 100, sh: 20 },
      { sx: 100, sy: 100, sw: 50, sh: 20 },
    ]);
    expect(croppedBitmaps).toHaveLength(4);
    for (const tileBitmap of croppedBitmaps) {
      expect(tileBitmap.close).toHaveBeenCalledTimes(1);
    }
    expect(readyCallback).toHaveBeenCalledWith(0);

    // 再描画で左・右双方描画され、右は4タイル分 drawArrays される（計 1 + 4 = 5 回）
    mocks.drawArrays.mockClear();
    mocks.uniform2f.mockClear();
    const secondResult = renderer.renderSlots(slots);
    expect(secondResult).toEqual([
      { pageIndex: 1, position: "left" },
      { pageIndex: 0, position: "right" },
    ]);
    expect(mocks.drawArrays).toHaveBeenCalledTimes(5);

    // 同一座標系（左の u_scale が初回と一致）
    const secondLeftScaleCall = mocks.uniform2f.mock.calls.find(
      (call) => (call[0] as { name: string }).name === "u_scale",
    );
    expect(secondLeftScaleCall?.[1]).toBeCloseTo(0.5 / 1.75, 5);

    // deletePageTexture(0) で右4タイルすべての WebGLTexture が破棄される
    mocks.deleteTexture.mockClear();
    renderer.deletePageTexture(0);
    expect(mocks.deleteTexture).toHaveBeenCalledTimes(4);
  });

  it("16タイル超過時および分割失敗時に上限内安全リサイズへフォールバックし、双方失敗時のみerror記録と再試行抑止を行うこと (AC-GL-07)", async () => {
    // 1. 16タイル超過 (500x400 with maxTextureSize=100 -> 5x4=20 > 16) -> default createImageBitmap リサイズ経路
    const resizedTemp = createFakeBitmap(100, 80);
    const resizeCalls: Array<{
      resizeWidth: number;
      resizeHeight: number;
      resizeQuality: string;
    }> = [];
    vi.stubGlobal(
      "createImageBitmap",
      vi.fn(
        async (
          _bitmap: ImageBitmap,
          opts: {
            resizeWidth: number;
            resizeHeight: number;
            resizeQuality: string;
          },
        ) => {
          resizeCalls.push(opts);
          return resizedTemp;
        },
      ),
    );

    const { gl: gl1 } = createMockWebGL2Context({ maxTextureSize: 100 });
    const onReady1 = vi.fn();
    const renderer1 = new WebGLRendererCore(gl1, {
      onAsyncTextureReady: onReady1,
    });
    const hugeBitmap = createFakeBitmap(500, 400);
    renderer1.renderSlots([
      {
        slot: { pageIndex: 0, position: "center" },
        frame: createReadyFrame(0, hugeBitmap),
      },
    ]);
    await flushMicrotasks();

    expect(resizeCalls).toEqual([
      { resizeWidth: 100, resizeHeight: 80, resizeQuality: "high" },
    ]);
    expect(resizedTemp.close).toHaveBeenCalledTimes(1);
    expect(onReady1).toHaveBeenCalledWith(0);

    // 2. 極端縦横比 (50000x10 with max=100) で短辺が最小1にクランプされること＋分割失敗時の途中タイル破棄
    let cropCallIndex = 0;
    const partialTile = createFakeBitmap(100, 10);
    const resizedExtreme = createFakeBitmap(100, 1);
    const { gl: gl2, mocks: m2 } = createMockWebGL2Context({
      maxTextureSize: 100,
    });
    const onReady2 = vi.fn();
    const resizerMock2 = vi.fn(async () => resizedExtreme);
    const renderer2 = new WebGLRendererCore(gl2, {
      onAsyncTextureReady: onReady2,
      bitmapCropper: async () => {
        cropCallIndex += 1;
        if (cropCallIndex === 1) {
          return partialTile;
        }
        throw new Error("crop failed");
      },
      bitmapResizer: resizerMock2,
    });
    // 200x10 (2x1=2タイル): 1枚目成功して texture 作成後、2枚目で失敗 -> 途中 texture を deleteTexture してリサイズへ
    renderer2.renderSlots([
      {
        slot: { pageIndex: 0, position: "center" },
        frame: createReadyFrame(0, createFakeBitmap(200, 10)),
      },
    ]);
    await flushMicrotasks();
    expect(partialTile.close).toHaveBeenCalledTimes(1);
    expect(m2.deleteTexture).toHaveBeenCalledTimes(1);
    expect(resizerMock2).toHaveBeenCalledWith(expect.anything(), 100, 5);
    expect(resizedExtreme.close).toHaveBeenCalledTimes(1);
    expect(onReady2).toHaveBeenCalledWith(0);

    // 極端アスペクト (10000x10 with max=100 -> tiles=100 > 16 -> resize 100x1)
    const resizerMockExtreme = vi.fn(async () => createFakeBitmap(100, 1));
    const rendererExtreme = new WebGLRendererCore(gl2, {
      bitmapResizer: resizerMockExtreme,
    });
    rendererExtreme.renderSlots([
      {
        slot: { pageIndex: 1, position: "center" },
        frame: createReadyFrame(1, createFakeBitmap(10000, 10)),
      },
    ]);
    await flushMicrotasks();
    expect(resizerMockExtreme).toHaveBeenCalledWith(expect.anything(), 100, 1);

    // 3. 分割の createTexture null 失敗 -> リサイズも文字列非Errorで失敗 -> 双方失敗時のみ error 記録＆無限リトライ抑止
    diagnosticLogger.clear();
    const tileFailTex = createFakeBitmap(100, 100);
    const { gl: gl3, mocks: m3 } = createMockWebGL2Context({
      maxTextureSize: 100,
      createTexture: () => null,
    });
    const resizerFail = vi.fn(async () => {
      throw "resize string error";
    });
    const renderer3 = new WebGLRendererCore(gl3, {
      bitmapCropper: async () => tileFailTex,
      bitmapResizer: resizerFail,
    });
    const brokenOversized = createFakeBitmap(200, 100);
    renderer3.renderSlots([
      {
        slot: { pageIndex: 3, position: "center" },
        frame: createReadyFrame(3, brokenOversized),
      },
    ]);
    await flushMicrotasks();

    expect(tileFailTex.close).toHaveBeenCalledTimes(1);
    expect(resizerFail).toHaveBeenCalledTimes(1);
    const errors = diagnosticLogger
      .getEntries()
      .filter((e) => e.level === "error" && e.scope === "webgl2");
    expect(errors).toHaveLength(1);

    // 同一 bitmap を再描画しても再試行しない（warn/error 増えない）
    resizerFail.mockClear();
    renderer3.renderSlots([
      {
        slot: { pageIndex: 3, position: "center" },
        frame: createReadyFrame(3, brokenOversized),
      },
    ]);
    await flushMicrotasks();
    expect(resizerFail).not.toHaveBeenCalled();
    expect(
      diagnosticLogger.getEntries().filter((e) => e.level === "error"),
    ).toHaveLength(1);

    // 4. リサイズ側 Error インスタンス送出および createTexture null 失敗も安全に失敗ガード登録・error記録すること
    diagnosticLogger.clear();
    const { gl: gl4Err } = createMockWebGL2Context({ maxTextureSize: 100 });
    const renderer4Err = new WebGLRendererCore(gl4Err, {
      bitmapResizer: async () => {
        throw new Error("resize Error instance");
      },
    });
    renderer4Err.renderSlots([
      {
        slot: { pageIndex: 4, position: "center" },
        frame: createReadyFrame(4, createFakeBitmap(2000, 1000)),
      },
    ]);
    await flushMicrotasks();
    const errorEntries4 = diagnosticLogger
      .getEntries()
      .filter((e) => e.level === "error" && e.scope === "webgl2");
    expect(errorEntries4).toHaveLength(1);
    expect(errorEntries4[0]?.detail).toContain("resize Error instance");

    diagnosticLogger.clear();
    const resizedTempNull = createFakeBitmap(100, 50);
    const renderer4 = new WebGLRendererCore(gl3, {
      bitmapResizer: async () => resizedTempNull,
    });
    renderer4.renderSlots([
      {
        slot: { pageIndex: 4, position: "center" },
        frame: createReadyFrame(4, createFakeBitmap(2000, 1000)),
      },
    ]);
    await flushMicrotasks();
    expect(resizedTempNull.close).toHaveBeenCalledTimes(1);
    expect(
      diagnosticLogger.getEntries().filter((e) => e.level === "error"),
    ).toHaveLength(1);
    expect(m3.drawArrays).not.toHaveBeenCalled();
  });

  it("非同期準備中のキャンセル（deletePageTexture / notifyContextLost / 上書き / dispose / isContextLost）で一時bitmapと途中テクスチャを即解放しリサイズやerrorログを出さないこと (AC-GL-05, AC-GL-07)", async () => {
    // 1. deletePageTexture による await 解決時キャンセル（途中タイル破棄＆リサイズ抑止）
    const d1Tile1 = createDeferred<ImageBitmap>();
    const d1Tile2 = createDeferred<ImageBitmap>();
    let seq1 = 0;
    const { gl: gl1, mocks: m1 } = createMockWebGL2Context({
      maxTextureSize: 100,
    });
    const resizer1 = vi.fn();
    const onReady1 = vi.fn();
    const renderer1 = new WebGLRendererCore(gl1, {
      onAsyncTextureReady: onReady1,
      bitmapCropper: () => {
        seq1 += 1;
        return seq1 === 1 ? d1Tile1.promise : d1Tile2.promise;
      },
      bitmapResizer: resizer1,
    });
    renderer1.renderSlots([
      {
        slot: { pageIndex: 0, position: "center" },
        frame: createReadyFrame(0, createFakeBitmap(200, 100)),
      },
    ]);
    const b1 = createFakeBitmap(100, 100);
    d1Tile1.resolve(b1);
    await flushMicrotasks();

    // 2枚目 await 中に deletePageTexture(0)
    renderer1.deletePageTexture(0);
    const b2 = createFakeBitmap(100, 100);
    d1Tile2.resolve(b2);
    await flushMicrotasks();

    expect(b1.close).toHaveBeenCalledTimes(1);
    expect(b2.close).toHaveBeenCalledTimes(1);
    expect(m1.deleteTexture).toHaveBeenCalledTimes(1);
    expect(resizer1).not.toHaveBeenCalled();
    expect(onReady1).not.toHaveBeenCalled();
    expect(
      diagnosticLogger.getEntries().filter((e) => e.level === "error"),
    ).toHaveLength(0);

    // 2. notifyContextLost による非同期 reject 時のキャンセル（リサイズ・errorログなし）＋ 同一ページ別画像上書きキャンセル
    const d2 = createDeferred<ImageBitmap>();
    const { gl: gl2 } = createMockWebGL2Context({ maxTextureSize: 100 });
    const resizer2 = vi.fn();
    const renderer2 = new WebGLRendererCore(gl2, {
      bitmapCropper: () => d2.promise,
      bitmapResizer: resizer2,
    });
    renderer2.renderSlots([
      {
        slot: { pageIndex: 0, position: "center" },
        frame: createReadyFrame(0, createFakeBitmap(200, 100)),
      },
    ]);
    renderer2.notifyContextLost();
    d2.reject(new Error("cancelled after context lost"));
    await flushMicrotasks();
    expect(resizer2).not.toHaveBeenCalled();
    expect(
      diagnosticLogger.getEntries().filter((e) => e.level === "error"),
    ).toHaveLength(0);
    // dispose 済み notifyContextLost も無害
    renderer2.dispose();
    renderer2.notifyContextLost();

    // 3. texImage2D 同期中に context lost になった場合の次タイル pre-await 再検証キャンセル
    let lostFlag = false;
    let texCount = 0;
    const { gl: gl3, mocks: m3 } = createMockWebGL2Context({
      maxTextureSize: 100,
      isContextLost: () => lostFlag,
      onTexImage2D: () => {
        texCount += 1;
        if (texCount === 1) {
          lostFlag = true;
        }
      },
    });
    const cropper3 = vi.fn(async () => createFakeBitmap(100, 100));
    const resizer3 = vi.fn();
    const renderer3 = new WebGLRendererCore(gl3, {
      bitmapCropper: cropper3,
      bitmapResizer: resizer3,
    });
    renderer3.renderSlots([
      {
        slot: { pageIndex: 1, position: "center" },
        frame: createReadyFrame(1, createFakeBitmap(200, 100)),
      },
    ]);
    await flushMicrotasks();
    expect(cropper3).toHaveBeenCalledTimes(1);
    expect(m3.deleteTexture).toHaveBeenCalledTimes(1);
    expect(resizer3).not.toHaveBeenCalled();

    // 4. リサイズ fallback 中のキャンセル（解決時および reject 時）
    const d4Resolve = createDeferred<ImageBitmap>();
    const { gl: gl4 } = createMockWebGL2Context({ maxTextureSize: 100 });
    const renderer4 = new WebGLRendererCore(gl4, {
      bitmapResizer: () => d4Resolve.promise,
    });
    renderer4.renderSlots([
      {
        slot: { pageIndex: 2, position: "center" },
        frame: createReadyFrame(2, createFakeBitmap(2000, 1000)),
      },
    ]);
    renderer4.clearAllTextures();
    const r4Bitmap = createFakeBitmap(100, 50);
    d4Resolve.resolve(r4Bitmap);
    await flushMicrotasks();
    expect(r4Bitmap.close).toHaveBeenCalledTimes(1);
    expect(
      diagnosticLogger.getEntries().filter((e) => e.level === "error"),
    ).toHaveLength(0);

    const d4Reject = createDeferred<ImageBitmap>();
    const renderer5 = new WebGLRendererCore(gl4, {
      bitmapResizer: () => d4Reject.promise,
    });
    renderer5.renderSlots([
      {
        slot: { pageIndex: 2, position: "center" },
        frame: createReadyFrame(2, createFakeBitmap(2000, 1000)),
      },
    ]);
    // 別通常ページで上書きキャンセル
    renderer5.renderSlots([
      {
        slot: { pageIndex: 2, position: "center" },
        frame: createReadyFrame(2, createFakeBitmap(50, 50)),
      },
    ]);
    d4Reject.reject(new Error("late resize error"));
    await flushMicrotasks();
    expect(
      diagnosticLogger.getEntries().filter((e) => e.level === "error"),
    ).toHaveLength(0);

    // 5. createTexture null 時に context lost 済みだった場合は error 記録せず終了すること
    let lostOnCreateTex = false;
    const { gl: gl6 } = createMockWebGL2Context({
      maxTextureSize: 100,
      omitIsContextLost: false,
      isContextLost: () => lostOnCreateTex,
      createTexture: () => {
        lostOnCreateTex = true;
        return null;
      },
    });
    const renderer6 = new WebGLRendererCore(gl6, {
      bitmapCropper: async () => createFakeBitmap(100, 100),
      bitmapResizer: async () => createFakeBitmap(100, 50),
    });
    renderer6.renderSlots([
      {
        slot: { pageIndex: 5, position: "center" },
        frame: createReadyFrame(5, createFakeBitmap(200, 100)),
      },
    ]);
    await flushMicrotasks();
    lostOnCreateTex = false;
    renderer6.renderSlots([
      {
        slot: { pageIndex: 6, position: "center" },
        frame: createReadyFrame(6, createFakeBitmap(2000, 1000)),
      },
    ]);
    await flushMicrotasks();
    expect(
      diagnosticLogger.getEntries().filter((e) => e.level === "error"),
    ).toHaveLength(0);

    // 6. gl.isContextLost 未定義環境かつ gl.isContextLost()===true 時の renderSlots スキップ
    const { gl: glNoMethod } = createMockWebGL2Context({
      maxTextureSize: 100,
      omitIsContextLost: true,
    });
    const onReadyNoMethod = vi.fn();
    const rendererNoMethod = new WebGLRendererCore(glNoMethod, {
      onAsyncTextureReady: onReadyNoMethod,
      bitmapCropper: async () => createFakeBitmap(100, 100),
    });
    expect(
      rendererNoMethod.renderSlots([
        {
          slot: { pageIndex: 0, position: "center" },
          frame: createReadyFrame(0, createFakeBitmap(50, 50)),
        },
      ]),
    ).toEqual([{ pageIndex: 0, position: "center" }]);
    rendererNoMethod.renderSlots([
      {
        slot: { pageIndex: 1, position: "center" },
        frame: createReadyFrame(1, createFakeBitmap(200, 100)),
      },
    ]);
    await flushMicrotasks();
    expect(onReadyNoMethod).toHaveBeenCalledWith(1);

    const { gl: glLost } = createMockWebGL2Context({
      isContextLost: () => true,
    });
    const rendererLost = new WebGLRendererCore(glLost);
    expect(
      rendererLost.renderSlots([
        {
          slot: { pageIndex: 0, position: "center" },
          frame: createReadyFrame(0),
        },
      ]),
    ).toEqual([]);
  });

  it("deletePageTexture・clearAllTextures・reinitializeAfterContextLost・disposeが適切にリソースを管理すること (AC-GL-05)", () => {
    const { gl, mocks } = createMockWebGL2Context();
    const renderer = new WebGLRendererCore(gl);

    renderer.renderFrame(createReadyFrame(0));
    renderer.renderFrame(createReadyFrame(1));

    renderer.deletePageTexture(99);
    expect(mocks.deleteTexture).not.toHaveBeenCalled();

    renderer.deletePageTexture(0);
    expect(mocks.deleteTexture).toHaveBeenCalledTimes(1);

    renderer.clearAllTextures();
    expect(mocks.deleteTexture).toHaveBeenCalledTimes(2);

    const bitmap2 = createFakeBitmap();
    renderer.renderFrame(createReadyFrame(2, bitmap2));
    renderer.resize(640, 480, 1);
    mocks.viewport.mockClear();
    mocks.texImage2D.mockClear();

    renderer.reinitializeAfterContextLost();
    expect(mocks.viewport).toHaveBeenCalledWith(0, 0, 640, 480);

    renderer.renderFrame(createReadyFrame(2, bitmap2));
    expect(mocks.texImage2D).toHaveBeenCalledTimes(1);
    expect(mocks.generateMipmap).toHaveBeenCalled();

    renderer.dispose();
    expect(mocks.deleteVertexArray).toHaveBeenCalledTimes(1);
    expect(mocks.deleteBuffer).toHaveBeenCalledTimes(1);
    expect(mocks.deleteProgram).toHaveBeenCalledTimes(1);

    renderer.dispose();
    expect(renderer.resize(800, 600, 1)).toBe(false);
    renderer.renderFrame(createReadyFrame(3));
    renderer.reinitializeAfterContextLost();
  });

  it("resize前のreinitializeAfterContextLostと、再初期化失敗後のrenderFrame・disposeが安全に動作すること", () => {
    let shouldFailNextProgram = false;
    const { gl, mocks } = createMockWebGL2Context({
      createProgram: () =>
        shouldFailNextProgram ? null : ({ id: 1 } as unknown as WebGLProgram),
    });
    const renderer = new WebGLRendererCore(gl);

    renderer.reinitializeAfterContextLost();
    expect(mocks.viewport).not.toHaveBeenCalled();

    shouldFailNextProgram = true;
    expect(() => renderer.reinitializeAfterContextLost()).toThrow(
      WebGLInitError,
    );

    renderer.renderFrame(createReadyFrame(0));
    renderer.dispose();
    expect(mocks.deleteProgram).not.toHaveBeenCalled();
  });

  it("setShaderParamsで正規化更新と同一値スキップを行い、renderSlotsでuniform1fバインドおよびcontextlost/restored跨ぎ保持を行うこと (AC-GL-05, AC-GL-09)", () => {
    const { gl, mocks } = createMockWebGL2Context();
    const renderer = new WebGLRendererCore(gl);

    const initial = renderer.getShaderParams();
    expect(initial).toEqual(DEFAULT_SHADER_CORRECTION_PARAMS);
    // getShaderParams は外部変更から内部状態を保護するコピーを返すこと
    (initial as { sharpness: number }).sharpness = 0.9;
    expect(renderer.getShaderParams()).toEqual(
      DEFAULT_SHADER_CORRECTION_PARAMS,
    );

    // 同一値（正規化後に一致する値を含む）は false を返すこと
    expect(renderer.setShaderParams(DEFAULT_SHADER_CORRECTION_PARAMS)).toBe(
      false,
    );
    expect(
      renderer.setShaderParams({
        sharpness: -0.01,
        whitePoint: 1.5,
        blackPoint: -0,
        gamma: 1.001,
      }),
    ).toBe(false);

    // 各項目を個別に変化させた場合のみ true を返すこと
    expect(
      renderer.setShaderParams({
        ...DEFAULT_SHADER_CORRECTION_PARAMS,
        sharpness: 0.354,
      }),
    ).toBe(true);
    expect(renderer.getShaderParams()).toEqual({
      sharpness: 0.35,
      whitePoint: 1,
      blackPoint: 0,
      gamma: 1,
    });
    expect(
      renderer.setShaderParams({
        sharpness: 0.35,
        whitePoint: 0.92,
        blackPoint: 0,
        gamma: 1,
      }),
    ).toBe(true);
    expect(
      renderer.setShaderParams({
        sharpness: 0.35,
        whitePoint: 0.92,
        blackPoint: 0.12,
        gamma: 1,
      }),
    ).toBe(true);
    expect(
      renderer.setShaderParams({
        sharpness: 0.35,
        whitePoint: 0.92,
        blackPoint: 0.12,
        gamma: 0.85,
      }),
    ).toBe(true);

    const expectedParams: ShaderCorrectionParams = {
      sharpness: 0.35,
      whitePoint: 0.92,
      blackPoint: 0.12,
      gamma: 0.85,
    };
    expect(renderer.getShaderParams()).toEqual(expectedParams);

    // renderSlots 実行時に 4 Uniform が uniform1f でバインドされること
    const bitmap = createFakeBitmap(800, 1200);
    const frame = createReadyFrame(0, bitmap);
    renderer.renderFrame(frame);

    expect(mocks.uniform1f).toHaveBeenCalledWith(
      expect.objectContaining({ name: "u_sharpness" }),
      0.35,
    );
    expect(mocks.uniform1f).toHaveBeenCalledWith(
      expect.objectContaining({ name: "u_whitePoint" }),
      0.92,
    );
    expect(mocks.uniform1f).toHaveBeenCalledWith(
      expect.objectContaining({ name: "u_blackPoint" }),
      0.12,
    );
    expect(mocks.uniform1f).toHaveBeenCalledWith(
      expect.objectContaining({ name: "u_gamma" }),
      0.85,
    );

    // パラメータ変更後の再描画ではテクスチャ再転送なしで Uniform のみ更新されること
    mocks.texImage2D.mockClear();
    mocks.generateMipmap.mockClear();
    mocks.uniform1f.mockClear();
    expect(
      renderer.setShaderParams({
        sharpness: 0.5,
        whitePoint: 0.9,
        blackPoint: 0.1,
        gamma: 1.2,
      }),
    ).toBe(true);
    renderer.renderFrame(frame);
    expect(mocks.texImage2D).not.toHaveBeenCalled();
    expect(mocks.generateMipmap).not.toHaveBeenCalled();
    expect(mocks.uniform1f).toHaveBeenCalledWith(
      expect.objectContaining({ name: "u_sharpness" }),
      0.5,
    );
    expect(mocks.uniform1f).toHaveBeenCalledWith(
      expect.objectContaining({ name: "u_gamma" }),
      1.2,
    );

    // notifyContextLost / reinitializeAfterContextLost を跨いでも shaderParams が維持されること
    renderer.notifyContextLost();
    expect(renderer.getShaderParams()).toEqual({
      sharpness: 0.5,
      whitePoint: 0.9,
      blackPoint: 0.1,
      gamma: 1.2,
    });
    mocks.uniform1f.mockClear();
    renderer.reinitializeAfterContextLost();
    expect(renderer.getShaderParams()).toEqual({
      sharpness: 0.5,
      whitePoint: 0.9,
      blackPoint: 0.1,
      gamma: 1.2,
    });
    renderer.renderFrame(frame);
    expect(mocks.uniform1f).toHaveBeenCalledWith(
      expect.objectContaining({ name: "u_sharpness" }),
      0.5,
    );
    expect(mocks.uniform1f).toHaveBeenCalledWith(
      expect.objectContaining({ name: "u_whitePoint" }),
      0.9,
    );
    expect(mocks.uniform1f).toHaveBeenCalledWith(
      expect.objectContaining({ name: "u_blackPoint" }),
      0.1,
    );
    expect(mocks.uniform1f).toHaveBeenCalledWith(
      expect.objectContaining({ name: "u_gamma" }),
      1.2,
    );
  });

  it("setAutoCropで状態変化時のみtrueを返し、texImage2D再転送なし・contextlost/restored跨ぎ保持を行うこと (AC-GL-05, AC-GL-10)", () => {
    const { gl, mocks } = createMockWebGL2Context({
      canvasWidth: 1000,
      canvasHeight: 1000,
    });
    const renderer = new WebGLRendererCore(gl);
    renderer.resize(1000, 1000, 1);

    expect(renderer.getAutoCrop()).toBe(false);
    expect(renderer.setAutoCrop(false)).toBe(false);
    expect(renderer.setAutoCrop(true)).toBe(true);
    expect(renderer.getAutoCrop()).toBe(true);
    expect(renderer.setAutoCrop(true)).toBe(false);

    const metrics: PageCropMetrics = {
      outer: { left: 0.1, right: 0.1, top: 0, bottom: 0 },
      darkOnly: { left: 0.02, right: 0.02, top: 0, bottom: 0 },
    };
    const frame = createReadyFrame(0, createFakeBitmap(1000, 1000), 1, metrics);

    renderer.setAutoCrop(false);
    renderer.renderFrame(frame);
    expect(mocks.texImage2D).toHaveBeenCalledTimes(1);
    expect(mocks.uniform2f).toHaveBeenCalledWith(
      expect.objectContaining({ name: "u_uvScale" }),
      1,
      1,
    );
    expect(mocks.uniform2f).toHaveBeenCalledWith(
      expect.objectContaining({ name: "u_uvOffset" }),
      0,
      0,
    );

    // autoCrop ON 切替時は texImage2D / generateMipmap ゼロで即時 UV ＆有効アスペクト比反映
    mocks.texImage2D.mockClear();
    mocks.generateMipmap.mockClear();
    mocks.uniform2f.mockClear();
    expect(renderer.setAutoCrop(true)).toBe(true);
    renderer.renderFrame(frame);

    expect(mocks.texImage2D).not.toHaveBeenCalled();
    expect(mocks.generateMipmap).not.toHaveBeenCalled();
    expect(mocks.uniform2f).toHaveBeenCalledWith(
      expect.objectContaining({ name: "u_scale" }),
      expect.closeTo(0.8, 5),
      1,
    );
    expect(mocks.uniform2f).toHaveBeenCalledWith(
      expect.objectContaining({ name: "u_uvScale" }),
      expect.closeTo(0.8, 5),
      1,
    );
    expect(mocks.uniform2f).toHaveBeenCalledWith(
      expect.objectContaining({ name: "u_uvOffset" }),
      expect.closeTo(0.1, 5),
      0,
    );

    // contextlost / reinitializeAfterContextLost を跨いでも autoCrop が維持される
    renderer.notifyContextLost();
    expect(renderer.getAutoCrop()).toBe(true);
    mocks.uniform2f.mockClear();
    renderer.reinitializeAfterContextLost();
    expect(renderer.getAutoCrop()).toBe(true);
    renderer.renderFrame(frame);
    expect(mocks.uniform2f).toHaveBeenCalledWith(
      expect.objectContaining({ name: "u_uvScale" }),
      expect.closeTo(0.8, 5),
      1,
    );
    expect(mocks.uniform2f).toHaveBeenCalledWith(
      expect.objectContaining({ name: "u_uvOffset" }),
      expect.closeTo(0.1, 5),
      0,
    );

    expect(renderer.setAutoCrop(false)).toBe(true);
    expect(renderer.getAutoCrop()).toBe(false);
  });

  it("半裁(cropHalf)・オートクロップ有効寸法を単頁・2頁見開き・片側欠損・フォールバック配置フィットへ反映すること (AC-GL-08, AC-GL-10)", () => {
    const { gl, mocks } = createMockWebGL2Context({
      canvasWidth: 1200,
      canvasHeight: 1200,
    });
    const renderer = new WebGLRendererCore(gl);
    renderer.resize(1200, 1200, 1);

    // 1. 半裁 cropHalf: "right" (1600x1200 -> 有効 800x1200) は縦長単頁 2:3 として中央フィット
    mocks.uniform2f.mockClear();
    const spreadScanBitmap = createFakeBitmap(1600, 1200);
    renderer.renderSlots([
      {
        slot: { pageIndex: 4, position: "center", cropHalf: "right" },
        frame: createReadyFrame(4, spreadScanBitmap, 1),
      },
    ]);
    expect(mocks.uniform2f).toHaveBeenCalledWith(
      expect.objectContaining({ name: "u_scale" }),
      expect.closeTo(2 / 3, 5),
      1,
    );
    expect(mocks.uniform2f).toHaveBeenCalledWith(
      expect.objectContaining({ name: "u_uvScale" }),
      0.5,
      1,
    );
    expect(mocks.uniform2f).toHaveBeenCalledWith(
      expect.objectContaining({ name: "u_uvOffset" }),
      0.5,
      0,
    );

    // 2. 2頁見開き + autoCrop ON: 左は外辺outer+右ノドdarkOnly、右は左ノドdarkOnly+外辺outerで有効寸法正規化・背表紙密着
    renderer.setAutoCrop(true);
    renderer.resize(1200, 1000, 1); // vpAspect = 1.2
    const leftMetrics: PageCropMetrics = {
      outer: { left: 0.1, right: 0.15, top: 0.1, bottom: 0.1 },
      darkOnly: { left: 0.02, right: 0.05, top: 0.02, bottom: 0.02 },
    };
    const rightMetrics: PageCropMetrics = {
      outer: { left: 0.15, right: 0.1, top: 0, bottom: 0 },
      darkOnly: { left: 0.05, right: 0.02, top: 0, bottom: 0 },
    };
    // left: 600x1200 -> uvSpan=(0.85, 0.8) -> eff=510x960 (normW=0.53125)
    // right: 900x1200 -> uvSpan=(0.85, 1.0) -> eff=765x1200 (normW=0.6375)
    const normWL = (600 * 0.85) / (1200 * 0.8);
    const normWR = (900 * 0.85) / 1200;
    const combined = normWL + normWR; // 1.16875 < 1.2 -> totalScaleY=1, totalScaleX=combined/1.2
    const expectedTotalScaleX = combined / 1.2;
    const expectedLeftScaleX = (expectedTotalScaleX * normWL) / combined;
    const expectedRightScaleX = (expectedTotalScaleX * normWR) / combined;
    const expectedSeamX = -expectedTotalScaleX + 2 * expectedLeftScaleX;

    mocks.uniform2f.mockClear();
    renderer.renderSlots([
      {
        slot: { pageIndex: 2, position: "left" },
        frame: createReadyFrame(2, createFakeBitmap(600, 1200), 1, leftMetrics),
      },
      {
        slot: { pageIndex: 1, position: "right" },
        frame: createReadyFrame(
          1,
          createFakeBitmap(900, 1200),
          1,
          rightMetrics,
        ),
      },
    ]);
    expect(mocks.uniform2f).toHaveBeenCalledWith(
      expect.objectContaining({ name: "u_scale" }),
      expect.closeTo(expectedLeftScaleX, 5),
      1,
    );
    expect(mocks.uniform2f).toHaveBeenCalledWith(
      expect.objectContaining({ name: "u_offset" }),
      expect.closeTo((-expectedTotalScaleX + expectedSeamX) / 2, 5),
      0,
    );
    expect(mocks.uniform2f).toHaveBeenCalledWith(
      expect.objectContaining({ name: "u_uvScale" }),
      expect.closeTo(0.85, 5),
      expect.closeTo(0.8, 5),
    );
    expect(mocks.uniform2f).toHaveBeenCalledWith(
      expect.objectContaining({ name: "u_uvOffset" }),
      expect.closeTo(0.1, 5),
      expect.closeTo(0.1, 5),
    );
    expect(mocks.uniform2f).toHaveBeenCalledWith(
      expect.objectContaining({ name: "u_scale" }),
      expect.closeTo(expectedRightScaleX, 5),
      1,
    );
    expect(mocks.uniform2f).toHaveBeenCalledWith(
      expect.objectContaining({ name: "u_offset" }),
      expect.closeTo((expectedSeamX + expectedTotalScaleX) / 2, 5),
      0,
    );
    expect(mocks.uniform2f).toHaveBeenCalledWith(
      expect.objectContaining({ name: "u_uvScale" }),
      expect.closeTo(0.85, 5),
      1,
    );
    expect(mocks.uniform2f).toHaveBeenCalledWith(
      expect.objectContaining({ name: "u_uvOffset" }),
      expect.closeTo(0.05, 5),
      0,
    );

    // 3. 片側欠損・エラー時も有効寸法で半画面背表紙寄せし、フォールバック [center, center] でも反映される
    renderer.resize(1200, 800, 1); // 半画面 600x800 (aspect=0.75)
    mocks.uniform2f.mockClear();
    // left: 1000x1000, outer.left=0.15, darkOnly.right=0.05, top=0, bottom=0 -> effW=800, effH=1000 (aspect=0.8 > 0.75) -> halfScaleX=1, halfScaleY=0.75/0.8=0.9375
    renderer.renderSlots([
      {
        slot: { pageIndex: 3, position: "left" },
        frame: createReadyFrame(3, createFakeBitmap(1000, 1000), 1, {
          outer: { left: 0.15, right: 0.15, top: 0, bottom: 0 },
          darkOnly: { left: 0.05, right: 0.05, top: 0, bottom: 0 },
        }),
      },
      {
        slot: { pageIndex: 2, position: "right" },
        frame: createErrorFrame(2),
      },
    ]);
    expect(mocks.uniform2f).toHaveBeenCalledWith(
      expect.objectContaining({ name: "u_scale" }),
      0.5,
      expect.closeTo(0.75 / 0.8, 5),
    );

    mocks.uniform2f.mockClear();
    renderer.renderSlots([
      { slot: { pageIndex: 4, position: "left" }, frame: null },
      {
        slot: { pageIndex: 5, position: "right" },
        frame: createReadyFrame(
          5,
          createFakeBitmap(1000, 1000),
          1,
          rightMetrics,
        ),
      },
    ]);
    expect(mocks.uniform2f).toHaveBeenCalledWith(
      expect.objectContaining({ name: "u_uvScale" }),
      expect.closeTo(0.85, 5),
      1,
    );

    mocks.uniform2f.mockClear();
    renderer.renderSlots([
      {
        slot: { pageIndex: 6, position: "center" },
        frame: createReadyFrame(
          6,
          createFakeBitmap(1000, 1000),
          1,
          leftMetrics,
        ),
      },
      {
        slot: { pageIndex: 7, position: "center" },
        frame: createReadyFrame(7, createFakeBitmap(1000, 1000), 1),
      },
    ]);
    expect(mocks.uniform2f).toHaveBeenCalledWith(
      expect.objectContaining({ name: "u_uvScale" }),
      expect.closeTo(0.75, 5),
      expect.closeTo(0.8, 5),
    );
  });

  it("MAX_TEXTURE_SIZE複数タイル分割時にUVサブ矩形と交差するタイルのみ相対NDC＋タイル局所UVで描画し非交差タイルをスキップすること (AC-GL-07, AC-GL-10)", async () => {
    vi.stubGlobal(
      "createImageBitmap",
      vi.fn(
        async (
          _src: ImageBitmap,
          _sx: number,
          _sy: number,
          sw: number,
          sh: number,
        ) => createFakeBitmap(sw, sh),
      ),
    );

    const { gl, mocks } = createMockWebGL2Context({
      canvasWidth: 800,
      canvasHeight: 1600,
      maxTextureSize: 100,
    });
    const renderer = new WebGLRendererCore(gl);
    renderer.resize(800, 1600, 1); // aspect = 0.5
    renderer.setAutoCrop(true);

    // Case 1: 200x200 (2x2タイル) + cropHalf: "right" + rightHalfOuter(0.1全辺)
    // uvRect = [0.55, 0.95] x [0.1, 0.9] -> eff = 80x160 (aspect = 0.5 == vpAspect -> rect=[-1,1]x[-1,1])
    // 左列タイル (x=[0,0.5]) は非交差でスキップされ、右列2タイルのみ描画される
    const metrics2x2: PageCropMetrics = {
      outer: { left: 0, right: 0, top: 0, bottom: 0 },
      darkOnly: { left: 0, right: 0, top: 0, bottom: 0 },
      rightHalfOuter: { left: 0.1, right: 0.1, top: 0.1, bottom: 0.1 },
    };
    const slot2x2: RenderSlotFrame[] = [
      {
        slot: { pageIndex: 0, position: "center", cropHalf: "right" },
        frame: createReadyFrame(0, createFakeBitmap(200, 200), 1, metrics2x2),
      },
    ];
    renderer.renderSlots(slot2x2);
    await flushMicrotasks();

    mocks.drawArrays.mockClear();
    mocks.uniform2f.mockClear();
    renderer.renderSlots(slot2x2);

    expect(mocks.drawArrays).toHaveBeenCalledTimes(2);
    // 右上タイル: interU=[0.55,0.95], interV=[0.1,0.5] -> relV=[0,0.5] -> NDC y=[0,1] (scaleY=0.5, offsetY=0.5)
    // localU=[0.1,0.9] (scale=0.8, offset=0.1), localV=[0.2,1.0] (scale=0.8, offset=0.2)
    expect(mocks.uniform2f).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ name: "u_scale" }),
      expect.closeTo(1, 5),
      expect.closeTo(0.5, 5),
    );
    expect(mocks.uniform2f).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ name: "u_offset" }),
      expect.closeTo(0, 5),
      expect.closeTo(0.5, 5),
    );
    expect(mocks.uniform2f).toHaveBeenNthCalledWith(
      3,
      expect.objectContaining({ name: "u_uvScale" }),
      expect.closeTo(0.8, 5),
      expect.closeTo(0.8, 5),
    );
    expect(mocks.uniform2f).toHaveBeenNthCalledWith(
      4,
      expect.objectContaining({ name: "u_uvOffset" }),
      expect.closeTo(0.1, 5),
      expect.closeTo(0.2, 5),
    );
    // 右下タイル: interV=[0.5,0.9] -> relV=[0.5,1.0] -> NDC y=[-1,0] (scaleY=0.5, offsetY=-0.5)
    // localV=[0,0.8] (scale=0.8, offset=0)
    expect(mocks.uniform2f).toHaveBeenNthCalledWith(
      6,
      expect.objectContaining({ name: "u_offset" }),
      expect.closeTo(0, 5),
      expect.closeTo(-0.5, 5),
    );
    expect(mocks.uniform2f).toHaveBeenNthCalledWith(
      7,
      expect.objectContaining({ name: "u_uvScale" }),
      expect.closeTo(0.8, 5),
      expect.closeTo(0.8, 5),
    );
    expect(mocks.uniform2f).toHaveBeenNthCalledWith(
      8,
      expect.objectContaining({ name: "u_uvOffset" }),
      expect.closeTo(0.1, 5),
      expect.closeTo(0, 5),
    );

    // Case 2: 100x1000 (1x10縦分割タイル) + outer top=0.15, bottom=0.15 -> uvRect V=[0.15, 0.85]
    // 上端タイル [0, 0.1] と下端タイル [0.9, 1.0] は縦方向非交差でスキップされ、残り 8 タイルのみ描画される
    const verticalSlot: RenderSlotFrame[] = [
      {
        slot: { pageIndex: 1, position: "center" },
        frame: createReadyFrame(1, createFakeBitmap(100, 1000), 1, {
          outer: { left: 0, right: 0, top: 0.15, bottom: 0.15 },
          darkOnly: { left: 0, right: 0, top: 0, bottom: 0 },
        }),
      },
    ];
    renderer.renderSlots(verticalSlot);
    await flushMicrotasks();

    mocks.drawArrays.mockClear();
    mocks.uniform2f.mockClear();
    renderer.renderSlots(verticalSlot);
    expect(mocks.drawArrays).toHaveBeenCalledTimes(8);
    // 先頭交差タイル (row=1, [0.1,0.2]) -> interV=[0.15,0.2] -> localV=[0.5,1.0] (scaleY=0.5, offsetY=0.5)
    expect(mocks.uniform2f).toHaveBeenNthCalledWith(
      3,
      expect.objectContaining({ name: "u_uvScale" }),
      expect.closeTo(1, 5),
      expect.closeTo(0.5, 5),
    );
    expect(mocks.uniform2f).toHaveBeenNthCalledWith(
      4,
      expect.objectContaining({ name: "u_uvOffset" }),
      expect.closeTo(0, 5),
      expect.closeTo(0.5, 5),
    );
    // 末尾交差タイル (row=8, [0.8,0.9]) -> interV=[0.8,0.85] -> localV=[0,0.5] (scaleY=0.5, offsetY=0)
    expect(mocks.uniform2f).toHaveBeenNthCalledWith(
      31,
      expect.objectContaining({ name: "u_uvScale" }),
      expect.closeTo(1, 5),
      expect.closeTo(0.5, 5),
    );
    expect(mocks.uniform2f).toHaveBeenNthCalledWith(
      32,
      expect.objectContaining({ name: "u_uvOffset" }),
      expect.closeTo(0, 5),
      expect.closeTo(0, 5),
    );
  });

  it("computeSlotsContentBoundsが単頁・半裁・autoCrop・2頁見開き・片側欠損のNDC外接矩形を算出し、無効入力時はnullを返すこと (AC-GL-11)", () => {
    expect(computeSlotsContentBounds([], 400, 600, false)).toBeNull();
    expect(
      computeSlotsContentBounds(
        [{ slot: { pageIndex: 0, position: "center" }, frame: null }],
        400,
        600,
        false,
      ),
    ).toBeNull();
    expect(
      computeSlotsContentBounds(
        [
          {
            slot: { pageIndex: 0, position: "center" },
            frame: createErrorFrame(0),
          },
        ],
        400,
        600,
        false,
      ),
    ).toBeNull();
    expect(
      computeSlotsContentBounds(
        [
          {
            slot: { pageIndex: 0, position: "center" },
            frame: createReadyFrame(0, createFakeBitmap(800, 1200)),
          },
        ],
        0,
        600,
        false,
      ),
    ).toBeNull();
    expect(
      computeSlotsContentBounds(
        [
          {
            slot: { pageIndex: 0, position: "center" },
            frame: createReadyFrame(0, createFakeBitmap(800, 1200)),
          },
        ],
        400,
        Number.NaN,
        false,
      ),
    ).toBeNull();

    // 単頁 800x1200 in 1200x1200 -> [-2/3, 2/3] x [-1, 1]
    const singleBounds = computeSlotsContentBounds(
      [
        {
          slot: { pageIndex: 0, position: "center" },
          frame: createReadyFrame(0, createFakeBitmap(800, 1200)),
        },
      ],
      1200,
      1200,
      false,
    );
    expect(singleBounds).not.toBeNull();
    expect(singleBounds!.xMin).toBeCloseTo(-2 / 3, 5);
    expect(singleBounds!.xMax).toBeCloseTo(2 / 3, 5);
    expect(singleBounds!.yMin).toBe(-1);
    expect(singleBounds!.yMax).toBe(1);

    // 2スロット見開き (左 600x1200, 右 900x1200 in 1250x1000) -> 結合 [-1, 1] x [-1, 1]
    const spreadBounds = computeSlotsContentBounds(
      [
        {
          slot: { pageIndex: 2, position: "left" },
          frame: createReadyFrame(2, createFakeBitmap(600, 1200)),
        },
        {
          slot: { pageIndex: 1, position: "right" },
          frame: createReadyFrame(1, createFakeBitmap(900, 1200)),
        },
      ],
      1250,
      1000,
      false,
    );
    expect(spreadBounds).toEqual({ xMin: -1, xMax: 1, yMin: -1, yMax: 1 });

    // 片側欠損時は有効側半画面矩形のみ
    const leftOnlyBounds = computeSlotsContentBounds(
      [
        {
          slot: { pageIndex: 2, position: "left" },
          frame: createReadyFrame(2, createFakeBitmap(800, 1200)),
        },
        { slot: { pageIndex: 1, position: "right" }, frame: null },
      ],
      1200,
      800,
      false,
    );
    expect(leftOnlyBounds!.xMin).toBeCloseTo(-8 / 9, 5);
    expect(leftOnlyBounds!.xMax).toBe(0);

    // 半裁 + autoCrop ON の有効アスペクト比反映 (2000x1000 -> left half 1000x1000 -> leftHalfOuter 0.1/0.1/0/0 -> 800x1000 in 1000x1000 -> [-0.8, 0.8])
    const autoCropSplitBounds = computeSlotsContentBounds(
      [
        {
          slot: { pageIndex: 3, position: "center", cropHalf: "left" },
          frame: createReadyFrame(3, createFakeBitmap(2000, 1000), 1, {
            outer: { left: 0, right: 0, top: 0, bottom: 0 },
            darkOnly: { left: 0, right: 0, top: 0, bottom: 0 },
            leftHalfOuter: { left: 0.1, right: 0.1, top: 0, bottom: 0 },
          }),
        },
      ],
      1000,
      1000,
      true,
    );
    expect(autoCropSplitBounds).not.toBeNull();
    expect(autoCropSplitBounds!.xMin).toBeCloseTo(-0.8, 5);
    expect(autoCropSplitBounds!.xMax).toBeCloseTo(0.8, 5);
  });

  it("setCameraTransform/getCameraTransformとresizeのCSS寸法保持が正規化・変化判定・contextlost跨ぎ保持を満たすこと (AC-GL-05, AC-GL-11)", () => {
    const { gl, mocks } = createMockWebGL2Context({
      canvasWidth: 400,
      canvasHeight: 600,
    });
    const renderer = new WebGLRendererCore(gl);

    const initialCam = renderer.getCameraTransform();
    expect(initialCam).toEqual(DEFAULT_CAMERA_TRANSFORM);
    (initialCam as { zoom: number }).zoom = 3;
    expect(renderer.getCameraTransform()).toEqual(DEFAULT_CAMERA_TRANSFORM);

    // 正規化後に同一値なら false
    expect(renderer.setCameraTransform(DEFAULT_CAMERA_TRANSFORM)).toBe(false);
    expect(
      renderer.setCameraTransform({
        zoom: 0.5,
        panX: 50,
        panY: -50,
        slideOffsetPx: -0,
      }),
    ).toBe(false);

    // 変化時のみ true & 相互排他正規化
    const nextZoomed: ReaderCameraTransform = {
      zoom: 2,
      panX: 40,
      panY: -20,
      slideOffsetPx: 99,
    };
    expect(renderer.setCameraTransform(nextZoomed)).toBe(true);
    expect(renderer.getCameraTransform()).toEqual({
      zoom: 2,
      panX: 40,
      panY: -20,
      slideOffsetPx: 0,
    });
    expect(
      renderer.setCameraTransform({
        zoom: 2,
        panX: 40,
        panY: -20,
        slideOffsetPx: 0,
      }),
    ).toBe(false);

    // contextlost / restored を跨いでも cameraTransform が保持されること
    renderer.notifyContextLost();
    expect(renderer.getCameraTransform()).toEqual({
      zoom: 2,
      panX: 40,
      panY: -20,
      slideOffsetPx: 0,
    });
    renderer.reinitializeAfterContextLost();
    expect(renderer.getCameraTransform()).toEqual({
      zoom: 2,
      panX: 40,
      panY: -20,
      slideOffsetPx: 0,
    });

    // 物理サイズが同じでも CSS 寸法 (400x600@2x -> 800x1200@1x) が変われば resize が true を返すこと
    expect(renderer.resize(400, 600, 2)).toBe(true);
    expect(mocks.canvas.width).toBe(800);
    expect(mocks.canvas.height).toBe(1200);
    expect(renderer.resize(800, 1200, 1)).toBe(true);
    expect(renderer.resize(800, 1200, 1)).toBe(false);

    // 非正 CSS 寸法時は cssWidth/cssHeight を 0 に正規化し、renderScene で物理サイズへフォールバックすること
    expect(renderer.resize(0, -10, 1)).toBe(true);
    renderer.setCameraTransform({
      zoom: 1,
      panX: 0,
      panY: 0,
      slideOffsetPx: 0,
    });
    expect(
      renderer.renderScene({
        currentSlots: [
          {
            slot: { pageIndex: 0, position: "center" },
            frame: createReadyFrame(0, createFakeBitmap(100, 100)),
          },
        ],
      }),
    ).toEqual([{ pageIndex: 0, position: "center" }]);
  });

  it("renderSceneがdpr=3環境でCSS基準のズーム/パン変換・コンテキスト復帰描画・カリング・半裁同一テクスチャ再利用・隣接L1未着挙動を正しく実行すること (AC-GL-05, AC-GL-11)", () => {
    const { gl, mocks } = createMockWebGL2Context({
      canvasWidth: 400,
      canvasHeight: 600,
    });
    const renderer = new WebGLRendererCore(gl);

    // 1. dpr=3 (CSS 400x600 -> 物理 1200x1800) で zoom=2, panX=50, panY=-30 -> CSS基準 NDC (+0.25, +0.10)
    renderer.resize(400, 600, 3);
    expect(mocks.canvas.width).toBe(1200);
    expect(mocks.canvas.height).toBe(1800);
    const frame0 = createReadyFrame(0, createFakeBitmap(400, 600));
    renderer.setCameraTransform({
      zoom: 2,
      panX: 50,
      panY: -30,
      slideOffsetPx: 0,
    });
    mocks.uniform2f.mockClear();
    mocks.drawArrays.mockClear();
    expect(
      renderer.renderScene({
        currentSlots: [
          { slot: { pageIndex: 0, position: "center" }, frame: frame0 },
        ],
      }),
    ).toEqual([{ pageIndex: 0, position: "center" }]);
    expect(mocks.uniform2f).toHaveBeenCalledWith(
      expect.objectContaining({ name: "u_scale" }),
      expect.closeTo(2, 5),
      expect.closeTo(2, 5),
    );
    expect(mocks.uniform2f).toHaveBeenCalledWith(
      expect.objectContaining({ name: "u_offset" }),
      expect.closeTo(0.25, 5),
      expect.closeTo(0.1, 5),
    );

    // 2. contextlost / restored 後も保持中の cameraTransform (zoom=2, pan) で再描画されること
    renderer.notifyContextLost();
    renderer.reinitializeAfterContextLost();
    mocks.uniform2f.mockClear();
    renderer.renderScene({
      currentSlots: [
        { slot: { pageIndex: 0, position: "center" }, frame: frame0 },
      ],
    });
    expect(mocks.uniform2f).toHaveBeenCalledWith(
      expect.objectContaining({ name: "u_scale" }),
      expect.closeTo(2, 5),
      expect.closeTo(2, 5),
    );
    expect(mocks.uniform2f).toHaveBeenCalledWith(
      expect.objectContaining({ name: "u_offset" }),
      expect.closeTo(0.25, 5),
      expect.closeTo(0.1, 5),
    );

    // 3. フィルムストリップ並列描画: slideOffsetPx=+100 (leftNeighbor 描画・黒ガター 8px・current のみ返却)
    const leftBitmap = createFakeBitmap(400, 600);
    const rightBitmap = createFakeBitmap(400, 600);
    const leftSlotFrame: RenderSlotFrame = {
      slot: { pageIndex: 1, position: "center" },
      frame: createReadyFrame(1, leftBitmap),
    };
    const rightSlotFrame: RenderSlotFrame = {
      slot: { pageIndex: 2, position: "center" },
      frame: createReadyFrame(2, rightBitmap),
    };
    const currentSlotFrame: RenderSlotFrame = {
      slot: { pageIndex: 0, position: "center" },
      frame: frame0,
    };

    renderer.setCameraTransform({
      zoom: 1,
      panX: 0,
      panY: 0,
      slideOffsetPx: 100,
    });
    mocks.drawArrays.mockClear();
    mocks.uniform2f.mockClear();
    const slideRightRes = renderer.renderScene({
      currentSlots: [currentSlotFrame],
      leftNeighborSlots: [leftSlotFrame],
      rightNeighborSlots: [rightSlotFrame],
    });
    expect(slideRightRes).toEqual([{ pageIndex: 0, position: "center" }]);
    expect(mocks.drawArrays).toHaveBeenCalledTimes(2);
    // current: +100px -> +0.5 NDC, leftNeighbor: +100 - 408 = -308px -> -1.54 NDC
    expect(mocks.uniform2f).toHaveBeenCalledWith(
      expect.objectContaining({ name: "u_offset" }),
      expect.closeTo(0.5, 5),
      0,
    );
    expect(mocks.uniform2f).toHaveBeenCalledWith(
      expect.objectContaining({ name: "u_offset" }),
      expect.closeTo(-1.54, 5),
      0,
    );

    // 4. slideOffsetPx=-100 (rightNeighbor 描画・+408 stride)
    renderer.setCameraTransform({
      zoom: 1,
      panX: 0,
      panY: 0,
      slideOffsetPx: -100,
    });
    mocks.drawArrays.mockClear();
    mocks.uniform2f.mockClear();
    const slideLeftRes = renderer.renderScene({
      currentSlots: [currentSlotFrame],
      leftNeighborSlots: [leftSlotFrame],
      rightNeighborSlots: [rightSlotFrame],
    });
    expect(slideLeftRes).toEqual([{ pageIndex: 0, position: "center" }]);
    expect(mocks.drawArrays).toHaveBeenCalledTimes(2);
    expect(mocks.uniform2f).toHaveBeenCalledWith(
      expect.objectContaining({ name: "u_offset" }),
      expect.closeTo(-0.5, 5),
      0,
    );
    expect(mocks.uniform2f).toHaveBeenCalledWith(
      expect.objectContaining({ name: "u_offset" }),
      expect.closeTo(1.54, 5),
      0,
    );

    // 5. 画面外カリング: ガター幅内の狭い隣接スライド (slideOffsetPx=+5, 隣接は幅50%=[-0.5,0.5]) は非可視スキップ
    const narrowBitmap = createFakeBitmap(200, 600);
    renderer.setCameraTransform({
      zoom: 1,
      panX: 0,
      panY: 0,
      slideOffsetPx: 5,
    });
    mocks.drawArrays.mockClear();
    mocks.texImage2D.mockClear();
    expect(
      renderer.renderScene({
        currentSlots: [currentSlotFrame],
        leftNeighborSlots: [
          {
            slot: { pageIndex: 9, position: "center" },
            frame: createReadyFrame(9, narrowBitmap),
          },
        ],
      }),
    ).toEqual([{ pageIndex: 0, position: "center" }]);
    expect(mocks.drawArrays).toHaveBeenCalledTimes(1);
    expect(mocks.texImage2D).not.toHaveBeenCalled();

    // 6. 半裁 1/2 <-> 2/2 スライドで同一 pageIndex・同一 bitmap は gl.texImage2D を 0 回再呼び出し
    const splitBitmap = createFakeBitmap(800, 600);
    const splitFrame = createReadyFrame(4, splitBitmap);
    renderer.setCameraTransform(DEFAULT_CAMERA_TRANSFORM);
    renderer.renderScene({
      currentSlots: [
        {
          slot: { pageIndex: 4, position: "center", cropHalf: "right" },
          frame: splitFrame,
        },
      ],
    });
    mocks.texImage2D.mockClear();
    mocks.drawArrays.mockClear();
    renderer.setCameraTransform({
      zoom: 1,
      panX: 0,
      panY: 0,
      slideOffsetPx: 120,
    });
    expect(
      renderer.renderScene({
        currentSlots: [
          {
            slot: { pageIndex: 4, position: "center", cropHalf: "right" },
            frame: splitFrame,
          },
        ],
        leftNeighborSlots: [
          {
            slot: { pageIndex: 4, position: "center", cropHalf: "left" },
            frame: splitFrame,
          },
        ],
      }),
    ).toEqual([{ pageIndex: 4, position: "center", cropHalf: "right" }]);
    expect(mocks.texImage2D).not.toHaveBeenCalled();
    expect(mocks.drawArrays).toHaveBeenCalledTimes(2);

    // 7. 隣接L1未着（null / error / undefined）時は current のみ描画返却、current 空・未準備は [] 返却
    mocks.drawArrays.mockClear();
    expect(
      renderer.renderScene({
        currentSlots: [currentSlotFrame],
        leftNeighborSlots: [
          { slot: { pageIndex: 1, position: "center" }, frame: null },
        ],
      }),
    ).toEqual([{ pageIndex: 0, position: "center" }]);
    expect(mocks.drawArrays).toHaveBeenCalledTimes(1);

    mocks.drawArrays.mockClear();
    expect(
      renderer.renderScene({
        currentSlots: [currentSlotFrame],
      }),
    ).toEqual([{ pageIndex: 0, position: "center" }]);
    expect(mocks.drawArrays).toHaveBeenCalledTimes(1);

    expect(
      renderer.renderScene({
        currentSlots: [],
        leftNeighborSlots: [leftSlotFrame],
      }),
    ).toEqual([]);
    expect(
      renderer.renderScene({
        currentSlots: [
          { slot: { pageIndex: 0, position: "center" }, frame: null },
        ],
      }),
    ).toEqual([]);

    // 8. zoom > 1 時は隣接スロットが渡されても描画されないこと & 空配列隣接スロットの安全処理
    renderer.setCameraTransform({
      zoom: 2,
      panX: 0,
      panY: 0,
      slideOffsetPx: 0,
    });
    mocks.drawArrays.mockClear();
    expect(
      renderer.renderScene({
        currentSlots: [currentSlotFrame],
        leftNeighborSlots: [leftSlotFrame],
        rightNeighborSlots: [rightSlotFrame],
      }),
    ).toEqual([{ pageIndex: 0, position: "center" }]);
    expect(mocks.drawArrays).toHaveBeenCalledTimes(1);

    renderer.setCameraTransform({
      zoom: 1,
      panX: 0,
      panY: 0,
      slideOffsetPx: 100,
    });
    mocks.drawArrays.mockClear();
    expect(
      renderer.renderScene({
        currentSlots: [currentSlotFrame],
        leftNeighborSlots: [],
      }),
    ).toEqual([{ pageIndex: 0, position: "center" }]);
    expect(mocks.drawArrays).toHaveBeenCalledTimes(1);

    // 9. current が画面外カリングされた場合も戻り値には含まれない
    renderer.setCameraTransform({
      zoom: 1,
      panX: 0,
      panY: 0,
      slideOffsetPx: 500,
    });
    expect(
      renderer.renderScene({
        currentSlots: [currentSlotFrame],
        leftNeighborSlots: [leftSlotFrame],
      }),
    ).toEqual([]);
  });
});

describe("resolveSlotUvRect", () => {
  const sampleMetrics: PageCropMetrics = {
    outer: { left: 0.1, right: 0.12, top: 0.08, bottom: 0.06 },
    darkOnly: { left: 0.03, right: 0.04, top: 0.02, bottom: 0.01 },
    leftHalfOuter: { left: 0.1, right: 0.04, top: 0.06, bottom: 0.08 },
    rightHalfOuter: { left: 0.02, right: 0.12, top: 0.05, bottom: 0.07 },
  };

  it("autoCrop無効時またはcropMetrics不在時はcropHalf基準領域をそのまま返すこと (AC-GL-10)", () => {
    expect(
      resolveSlotUvRect(
        { pageIndex: 0, position: "center" },
        sampleMetrics,
        false,
      ),
    ).toEqual({ uMin: 0, vMin: 0, uMax: 1, vMax: 1 });

    expect(
      resolveSlotUvRect(
        { pageIndex: 0, position: "center", cropHalf: "full" },
        undefined,
        true,
      ),
    ).toEqual({ uMin: 0, vMin: 0, uMax: 1, vMax: 1 });

    expect(
      resolveSlotUvRect(
        { pageIndex: 1, position: "center", cropHalf: "left" },
        sampleMetrics,
        false,
      ),
    ).toEqual({ uMin: 0, vMin: 0, uMax: 0.5, vMax: 1 });

    expect(
      resolveSlotUvRect(
        { pageIndex: 1, position: "center", cropHalf: "right" },
        undefined,
        true,
      ),
    ).toEqual({ uMin: 0.5, vMin: 0, uMax: 1, vMax: 1 });
  });

  it("autoCrop有効時に単頁outer・半裁left/rightHalfOuter・見開きノド保護darkOnlyを正確に適用すること (AC-GL-10)", () => {
    const centerUv = resolveSlotUvRect(
      { pageIndex: 0, position: "center" },
      sampleMetrics,
      true,
    );
    expect(centerUv.uMin).toBeCloseTo(0.1, 6);
    expect(centerUv.vMin).toBeCloseTo(0.08, 6);
    expect(centerUv.uMax).toBeCloseTo(0.88, 6);
    expect(centerUv.vMax).toBeCloseTo(0.94, 6);

    const spreadLeftUv = resolveSlotUvRect(
      { pageIndex: 2, position: "left" },
      sampleMetrics,
      true,
    );
    expect(spreadLeftUv.uMin).toBeCloseTo(0.1, 6);
    expect(spreadLeftUv.uMax).toBeCloseTo(0.96, 6); // 1 - darkOnly.right (0.04)
    expect(spreadLeftUv.vMin).toBeCloseTo(0.08, 6);
    expect(spreadLeftUv.vMax).toBeCloseTo(0.94, 6);

    const spreadRightUv = resolveSlotUvRect(
      { pageIndex: 1, position: "right" },
      sampleMetrics,
      true,
    );
    expect(spreadRightUv.uMin).toBeCloseTo(0.03, 6); // darkOnly.left (0.03)
    expect(spreadRightUv.uMax).toBeCloseTo(0.88, 6);
    expect(spreadRightUv.vMin).toBeCloseTo(0.08, 6);
    expect(spreadRightUv.vMax).toBeCloseTo(0.94, 6);

    const splitLeftUv = resolveSlotUvRect(
      { pageIndex: 4, position: "center", cropHalf: "left" },
      sampleMetrics,
      true,
    );
    expect(splitLeftUv.uMin).toBeCloseTo(0.05, 6); // 0.1 * 0.5
    expect(splitLeftUv.uMax).toBeCloseTo(0.48, 6); // 0.5 - 0.04 * 0.5
    expect(splitLeftUv.vMin).toBeCloseTo(0.06, 6);
    expect(splitLeftUv.vMax).toBeCloseTo(0.92, 6);

    const splitRightUv = resolveSlotUvRect(
      { pageIndex: 4, position: "center", cropHalf: "right" },
      sampleMetrics,
      true,
    );
    expect(splitRightUv.uMin).toBeCloseTo(0.51, 6); // 0.5 + 0.02 * 0.5
    expect(splitRightUv.uMax).toBeCloseTo(0.94, 6); // 1 - 0.12 * 0.5
    expect(splitRightUv.vMin).toBeCloseTo(0.05, 6);
    expect(splitRightUv.vMax).toBeCloseTo(0.93, 6);

    // leftHalfOuter / rightHalfOuter 未設定時は該当半面領域へフォールバックする
    const withoutHalfMetrics: PageCropMetrics = {
      outer: sampleMetrics.outer,
      darkOnly: sampleMetrics.darkOnly,
    };
    expect(
      resolveSlotUvRect(
        { pageIndex: 4, position: "center", cropHalf: "left" },
        withoutHalfMetrics,
        true,
      ),
    ).toEqual({ uMin: 0, vMin: 0, uMax: 0.5, vMax: 1 });
    expect(
      resolveSlotUvRect(
        { pageIndex: 4, position: "center", cropHalf: "right" },
        withoutHalfMetrics,
        true,
      ),
    ).toEqual({ uMin: 0.5, vMin: 0, uMax: 1, vMax: 1 });
  });

  it("各辺インセットを[0, 0.15]へ安全クランプし非有限値でも0<=uMin<uMax<=1かつ0<=vMin<vMax<=1を保証すること", () => {
    const extremeMetrics: PageCropMetrics = {
      outer: {
        left: 0.45,
        right: Number.POSITIVE_INFINITY,
        top: -0.2,
        bottom: Number.NaN,
      },
      darkOnly: { left: 0, right: 0, top: 0, bottom: 0 },
    };
    const rect = resolveSlotUvRect(
      { pageIndex: 0, position: "center" },
      extremeMetrics,
      true,
    );
    expect(rect.uMin).toBeCloseTo(0.15, 6);
    expect(rect.uMax).toBe(1);
    expect(rect.vMin).toBe(0);
    expect(rect.vMax).toBe(1);
    expect(rect.uMin).toBeLessThan(rect.uMax);
    expect(rect.vMin).toBeLessThan(rect.vMax);
  });
});

describe("formatRenderedUvRectsAttribute", () => {
  it("未描画時は空文字を返し、描画済み時はスロット配列順・小数3桁のセミコロン区切り文字列を返すこと", () => {
    expect(formatRenderedUvRectsAttribute([], [], false)).toBe("");

    const metrics: PageCropMetrics = {
      outer: { left: 0.1, right: 0.12, top: 0.08, bottom: 0.04 },
      darkOnly: { left: 0.02, right: 0.03, top: 0.01, bottom: 0.01 },
    };

    const slots: RenderSlotFrame[] = [
      {
        slot: { pageIndex: 2, position: "left" },
        frame: createReadyFrame(2, createFakeBitmap(600, 900), 1, metrics),
      },
      {
        slot: { pageIndex: 1, position: "right" },
        frame: createReadyFrame(1, createFakeBitmap(600, 900), 1, metrics),
      },
      {
        slot: { pageIndex: 3, position: "center" },
        frame: createErrorFrame(3),
      },
    ];

    expect(
      formatRenderedUvRectsAttribute(
        [
          { pageIndex: 2, position: "left" },
          { pageIndex: 1, position: "right" },
        ],
        slots,
        true,
      ),
    ).toBe("left:2=0.100,0.080,0.970,0.960;right:1=0.020,0.080,0.880,0.960");

    // sourceSlots に一致フレームが無い場合も cropMetrics 未定義として基準UVを返す
    expect(
      formatRenderedUvRectsAttribute(
        [{ pageIndex: 5, position: "center", cropHalf: "left" }],
        [],
        true,
      ),
    ).toBe("center:5=0.000,0.000,0.500,1.000");
  });
});
