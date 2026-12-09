import { diagnosticLogger } from "../diagnostics/diagnosticLogger";
import { ENGINE_BUDGETS } from "../engine/constants";
import type {
  CropEdgeInsets,
  DecodedPageFrame,
  PageCropMetrics,
} from "../engine/types";
import {
  DEFAULT_CAMERA_TRANSFORM,
  MIN_ZOOM,
  areCameraTransformsEqual,
  computeFilmstripStridePx,
  isRectVisibleInNdc,
  normalizeCameraTransform,
  transformNdcRectForCamera,
} from "./cameraTransform";
import type { ReadyPageFrame } from "./l1PageCache";
import {
  DEFAULT_SHADER_CORRECTION_PARAMS,
  areShaderParamsEqual,
  normalizeShaderCorrectionParams,
} from "./shaderParams";
import { FRAGMENT_SHADER_SOURCE, VERTEX_SHADER_SOURCE } from "./shaders";
import type {
  NormalizedContentBounds,
  NormalizedUvRect,
  PageDimensions,
  ReaderCameraTransform,
  ReaderRenderScene,
  RenderSlotFrame,
  ShaderCorrectionParams,
  ViewportSlot,
} from "./types";

export type BitmapCropper = (
  bitmap: ImageBitmap,
  sx: number,
  sy: number,
  sw: number,
  sh: number,
) => Promise<ImageBitmap>;

export type BitmapResizer = (
  bitmap: ImageBitmap,
  resizeWidth: number,
  resizeHeight: number,
) => Promise<ImageBitmap>;

export interface WebGLRendererCoreOptions {
  readonly onAsyncTextureReady?: (pageIndex: number) => void;
  readonly bitmapCropper?: BitmapCropper;
  readonly bitmapResizer?: BitmapResizer;
}

export class WebGLInitError extends Error {
  readonly code = "WEBGL_INIT_FAILED" as const;

  constructor(message: string, cause?: unknown) {
    super(message, cause !== undefined ? { cause } : undefined);
    this.name = "WebGLInitError";
  }
}

export interface ViewportDimensions {
  readonly width: number;
  readonly height: number;
}

interface WebGLPipeline {
  readonly program: WebGLProgram;
  readonly vao: WebGLVertexArrayObject;
  readonly vbo: WebGLBuffer;
  readonly scaleLoc: WebGLUniformLocation;
  readonly offsetLoc: WebGLUniformLocation;
  readonly uvScaleLoc: WebGLUniformLocation;
  readonly uvOffsetLoc: WebGLUniformLocation;
  readonly textureLoc: WebGLUniformLocation;
  readonly sharpnessLoc: WebGLUniformLocation;
  readonly whitePointLoc: WebGLUniformLocation;
  readonly blackPointLoc: WebGLUniformLocation;
  readonly gammaLoc: WebGLUniformLocation;
}

interface TileTexture {
  readonly texture: WebGLTexture;
  readonly xFrac: number;
  readonly yFrac: number;
  readonly wFrac: number;
  readonly hFrac: number;
}

interface TextureEntry {
  readonly bitmap: ImageBitmap;
  readonly tiles: readonly TileTexture[];
}

interface NdcRect {
  readonly xMin: number;
  readonly xMax: number;
  readonly yMin: number;
  readonly yMax: number;
}

interface SlotDrawJob {
  readonly slot: ViewportSlot;
  readonly frame: ReadyPageFrame;
  readonly uvRect: NormalizedUvRect;
  readonly rect: NdcRect;
}

interface TileDrawParams {
  readonly scaleX: number;
  readonly scaleY: number;
  readonly offsetX: number;
  readonly offsetY: number;
  readonly uvScaleX: number;
  readonly uvScaleY: number;
  readonly uvOffsetX: number;
  readonly uvOffsetY: number;
}

const DEFAULT_MAX_TEXTURE_SIZE = 4096;
const MAX_SPLIT_TILES = 16;
const UV_INTERSECTION_EPSILON = 1e-9;

const QUAD_VERTICES = new Float32Array([
  -1, 1, 0, 0, -1, -1, 0, 1, 1, 1, 1, 0, 1, -1, 1, 1,
]);

function isPositiveFinite(value: number): boolean {
  return Number.isFinite(value) && value > 0;
}

function normalizeMaxTextureSize(rawValue: unknown): number {
  if (
    typeof rawValue === "number" &&
    Number.isFinite(rawValue) &&
    rawValue >= 1
  ) {
    return Math.floor(rawValue);
  }
  return DEFAULT_MAX_TEXTURE_SIZE;
}

function computeResizedDimensions(
  width: number,
  height: number,
  maxTextureSize: number,
): { readonly resizeWidth: number; readonly resizeHeight: number } {
  const scale = Math.min(maxTextureSize / width, maxTextureSize / height);
  return {
    resizeWidth: Math.max(
      1,
      Math.min(maxTextureSize, Math.floor(width * scale)),
    ),
    resizeHeight: Math.max(
      1,
      Math.min(maxTextureSize, Math.floor(height * scale)),
    ),
  };
}

function isReadyFrame(frame: DecodedPageFrame | null): frame is ReadyPageFrame {
  return frame !== null && frame.status === "ready";
}

function defaultBitmapCropper(
  bitmap: ImageBitmap,
  sx: number,
  sy: number,
  sw: number,
  sh: number,
): Promise<ImageBitmap> {
  return createImageBitmap(bitmap, sx, sy, sw, sh);
}

function defaultBitmapResizer(
  bitmap: ImageBitmap,
  resizeWidth: number,
  resizeHeight: number,
): Promise<ImageBitmap> {
  return createImageBitmap(bitmap, {
    resizeWidth,
    resizeHeight,
    resizeQuality: "high",
  });
}

export function computeAspectFitScale(
  imageWidth: number,
  imageHeight: number,
  viewportWidth: number,
  viewportHeight: number,
): readonly [number, number] {
  if (
    ![imageWidth, imageHeight, viewportWidth, viewportHeight].every(
      isPositiveFinite,
    )
  ) {
    return [1, 1];
  }

  const imageAspect = imageWidth / imageHeight;
  const viewportAspect = viewportWidth / viewportHeight;

  if (imageAspect > viewportAspect) {
    return [1, viewportAspect / imageAspect];
  }
  return [imageAspect / viewportAspect, 1];
}

export function clampViewportDimensions(
  cssWidth: number,
  cssHeight: number,
  dpr: number,
  maxViewportDims: ArrayLike<number> | null | undefined,
): ViewportDimensions {
  const safeDpr = isPositiveFinite(dpr) ? dpr : 1;
  const rawWidth = isPositiveFinite(cssWidth)
    ? Math.max(1, Math.round(cssWidth * safeDpr))
    : 1;
  const rawHeight = isPositiveFinite(cssHeight)
    ? Math.max(1, Math.round(cssHeight * safeDpr))
    : 1;

  const rawMaxW = maxViewportDims?.[0];
  const rawMaxH = maxViewportDims?.[1];
  const limitWidth =
    rawMaxW !== undefined && isPositiveFinite(rawMaxW)
      ? Math.max(1, Math.floor(rawMaxW))
      : rawWidth;
  const limitHeight =
    rawMaxH !== undefined && isPositiveFinite(rawMaxH)
      ? Math.max(1, Math.floor(rawMaxH))
      : rawHeight;

  const scale = Math.min(1, limitWidth / rawWidth, limitHeight / rawHeight);
  return {
    width: Math.max(1, Math.floor(rawWidth * scale)),
    height: Math.max(1, Math.floor(rawHeight * scale)),
  };
}

function clampAutoCropInset(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.min(ENGINE_BUDGETS.AUTO_CROP_MAX_EDGE_RATIO, Math.max(0, value));
}

function applyInsetsToUvRange(
  baseUMin: number,
  baseUMax: number,
  insets: CropEdgeInsets,
): NormalizedUvRect {
  const spanU = baseUMax - baseUMin;
  const left = clampAutoCropInset(insets.left);
  const right = clampAutoCropInset(insets.right);
  const top = clampAutoCropInset(insets.top);
  const bottom = clampAutoCropInset(insets.bottom);
  return {
    uMin: baseUMin + left * spanU,
    vMin: top,
    uMax: baseUMax - right * spanU,
    vMax: 1 - bottom,
  };
}

export function resolveSlotUvRect(
  slot: ViewportSlot,
  cropMetrics: PageCropMetrics | undefined,
  autoCrop: boolean,
): NormalizedUvRect {
  const cropHalf = slot.cropHalf ?? "full";
  const baseUMin = cropHalf === "right" ? 0.5 : 0;
  const baseUMax = cropHalf === "left" ? 0.5 : 1;

  if (!autoCrop || cropMetrics === undefined) {
    return {
      uMin: baseUMin,
      vMin: 0,
      uMax: baseUMax,
      vMax: 1,
    };
  }

  if (cropHalf === "left") {
    if (cropMetrics.leftHalfOuter === undefined) {
      return { uMin: 0, vMin: 0, uMax: 0.5, vMax: 1 };
    }
    return applyInsetsToUvRange(baseUMin, baseUMax, cropMetrics.leftHalfOuter);
  }

  if (cropHalf === "right") {
    if (cropMetrics.rightHalfOuter === undefined) {
      return { uMin: 0.5, vMin: 0, uMax: 1, vMax: 1 };
    }
    return applyInsetsToUvRange(baseUMin, baseUMax, cropMetrics.rightHalfOuter);
  }

  const insets: CropEdgeInsets =
    slot.position === "left"
      ? {
          left: cropMetrics.outer.left,
          right: cropMetrics.darkOnly.right,
          top: cropMetrics.outer.top,
          bottom: cropMetrics.outer.bottom,
        }
      : slot.position === "right"
        ? {
            left: cropMetrics.darkOnly.left,
            right: cropMetrics.outer.right,
            top: cropMetrics.outer.top,
            bottom: cropMetrics.outer.bottom,
          }
        : cropMetrics.outer;

  return applyInsetsToUvRange(baseUMin, baseUMax, insets);
}

export function formatRenderedUvRectsAttribute(
  renderedSlots: readonly ViewportSlot[],
  sourceSlots: readonly RenderSlotFrame[],
  autoCrop: boolean,
): string {
  if (renderedSlots.length === 0) {
    return "";
  }

  const frameBySlotKey = new Map<string, ReadyPageFrame>();
  for (const entry of sourceSlots) {
    if (isReadyFrame(entry.frame)) {
      frameBySlotKey.set(
        `${entry.slot.position}:${entry.slot.pageIndex}`,
        entry.frame,
      );
    }
  }

  return renderedSlots
    .map((slot) => {
      const frame = frameBySlotKey.get(`${slot.position}:${slot.pageIndex}`);
      const uv = resolveSlotUvRect(slot, frame?.cropMetrics, autoCrop);
      return `${slot.position}:${slot.pageIndex}=${uv.uMin.toFixed(3)},${uv.vMin.toFixed(3)},${uv.uMax.toFixed(3)},${uv.vMax.toFixed(3)}`;
    })
    .join(";");
}

function computeEffectiveDimensions(
  frame: ReadyPageFrame,
  uvRect: NormalizedUvRect,
): PageDimensions {
  return {
    width: frame.width * (uvRect.uMax - uvRect.uMin),
    height: frame.height * (uvRect.vMax - uvRect.vMin),
  };
}

function computeCenteredSlotRect(
  imageWidth: number,
  imageHeight: number,
  vpWidth: number,
  vpHeight: number,
): NdcRect {
  const [scaleX, scaleY] = computeAspectFitScale(
    imageWidth,
    imageHeight,
    vpWidth,
    vpHeight,
  );
  return {
    xMin: -scaleX,
    xMax: scaleX,
    yMin: -scaleY,
    yMax: scaleY,
  };
}

function computeHalfScreenSlotRect(
  imageWidth: number,
  imageHeight: number,
  vpWidth: number,
  vpHeight: number,
  position: "left" | "right",
): NdcRect {
  const [halfScaleX, halfScaleY] = computeAspectFitScale(
    imageWidth,
    imageHeight,
    vpWidth / 2,
    vpHeight,
  );
  if (position === "left") {
    return {
      xMin: -halfScaleX,
      xMax: 0,
      yMin: -halfScaleY,
      yMax: halfScaleY,
    };
  }
  return {
    xMin: 0,
    xMax: halfScaleX,
    yMin: -halfScaleY,
    yMax: halfScaleY,
  };
}

function computeCombinedSpreadRects(
  leftDims: PageDimensions,
  rightDims: PageDimensions,
  vpWidth: number,
  vpHeight: number,
): { readonly left: NdcRect; readonly right: NdcRect } {
  const normWidthL =
    isPositiveFinite(leftDims.width) && isPositiveFinite(leftDims.height)
      ? leftDims.width / leftDims.height
      : 1;
  const normWidthR =
    isPositiveFinite(rightDims.width) && isPositiveFinite(rightDims.height)
      ? rightDims.width / rightDims.height
      : 1;
  const combinedAspect = normWidthL + normWidthR;
  const [totalScaleX, totalScaleY] = computeAspectFitScale(
    combinedAspect,
    1,
    vpWidth,
    vpHeight,
  );
  const seamX = -totalScaleX + (2 * totalScaleX * normWidthL) / combinedAspect;

  return {
    left: {
      xMin: -totalScaleX,
      xMax: seamX,
      yMin: -totalScaleY,
      yMax: totalScaleY,
    },
    right: {
      xMin: seamX,
      xMax: totalScaleX,
      yMin: -totalScaleY,
      yMax: totalScaleY,
    },
  };
}

function computeTileDrawParams(
  tile: TileTexture,
  rect: NdcRect,
  uvRect: NormalizedUvRect,
  slotWidth: number,
  slotHeight: number,
  uvSpanU: number,
  uvSpanV: number,
): TileDrawParams | null {
  const interU0 = Math.max(uvRect.uMin, tile.xFrac);
  const interU1 = Math.min(uvRect.uMax, tile.xFrac + tile.wFrac);
  const interV0 = Math.max(uvRect.vMin, tile.yFrac);
  const interV1 = Math.min(uvRect.vMax, tile.yFrac + tile.hFrac);
  if (
    interU1 - interU0 <= UV_INTERSECTION_EPSILON ||
    interV1 - interV0 <= UV_INTERSECTION_EPSILON
  ) {
    return null;
  }

  const relU0 = (interU0 - uvRect.uMin) / uvSpanU;
  const relU1 = (interU1 - uvRect.uMin) / uvSpanU;
  const relV0 = (interV0 - uvRect.vMin) / uvSpanV;
  const relV1 = (interV1 - uvRect.vMin) / uvSpanV;

  const tileXMin = rect.xMin + relU0 * slotWidth;
  const tileXMax = rect.xMin + relU1 * slotWidth;
  const tileYMax = rect.yMax - relV0 * slotHeight;
  const tileYMin = rect.yMax - relV1 * slotHeight;

  const localU0 = (interU0 - tile.xFrac) / tile.wFrac;
  const localU1 = (interU1 - tile.xFrac) / tile.wFrac;
  const localV0 = (interV0 - tile.yFrac) / tile.hFrac;
  const localV1 = (interV1 - tile.yFrac) / tile.hFrac;

  return {
    scaleX: (tileXMax - tileXMin) / 2,
    scaleY: (tileYMax - tileYMin) / 2,
    offsetX: (tileXMin + tileXMax) / 2,
    offsetY: (tileYMin + tileYMax) / 2,
    uvScaleX: localU1 - localU0,
    uvScaleY: localV1 - localV0,
    uvOffsetX: localU0,
    uvOffsetY: localV0,
  };
}

function buildAlignedSlotDrawJob(
  slot: ViewportSlot,
  frame: ReadyPageFrame,
  vpWidth: number,
  vpHeight: number,
  autoCrop: boolean,
  forceCentered = false,
): SlotDrawJob {
  const uvRect = resolveSlotUvRect(slot, frame.cropMetrics, autoCrop);
  const dims = computeEffectiveDimensions(frame, uvRect);
  const rect =
    forceCentered || slot.position === "center"
      ? computeCenteredSlotRect(dims.width, dims.height, vpWidth, vpHeight)
      : computeHalfScreenSlotRect(
          dims.width,
          dims.height,
          vpWidth,
          vpHeight,
          slot.position,
        );
  return { slot, frame, uvRect, rect };
}

function resolveSlotDrawJobs(
  slots: readonly RenderSlotFrame[],
  vpWidth: number,
  vpHeight: number,
  autoCrop: boolean,
): SlotDrawJob[] {
  if (slots.length === 1) {
    const entry = slots[0];
    if (!isReadyFrame(entry.frame)) {
      return [];
    }
    return [
      buildAlignedSlotDrawJob(
        entry.slot,
        entry.frame,
        vpWidth,
        vpHeight,
        autoCrop,
      ),
    ];
  }

  const leftEntry = slots.find((item) => item.slot.position === "left");
  const rightEntry = slots.find((item) => item.slot.position === "right");
  if (leftEntry !== undefined && rightEntry !== undefined) {
    const leftReady = isReadyFrame(leftEntry.frame) ? leftEntry.frame : null;
    const rightReady = isReadyFrame(rightEntry.frame) ? rightEntry.frame : null;

    if (leftReady !== null && rightReady !== null) {
      const leftUvRect = resolveSlotUvRect(
        leftEntry.slot,
        leftReady.cropMetrics,
        autoCrop,
      );
      const rightUvRect = resolveSlotUvRect(
        rightEntry.slot,
        rightReady.cropMetrics,
        autoCrop,
      );
      const rects = computeCombinedSpreadRects(
        computeEffectiveDimensions(leftReady, leftUvRect),
        computeEffectiveDimensions(rightReady, rightUvRect),
        vpWidth,
        vpHeight,
      );
      const leftJob: SlotDrawJob = {
        slot: leftEntry.slot,
        frame: leftReady,
        uvRect: leftUvRect,
        rect: rects.left,
      };
      const rightJob: SlotDrawJob = {
        slot: rightEntry.slot,
        frame: rightReady,
        uvRect: rightUvRect,
        rect: rects.right,
      };
      return slots.indexOf(leftEntry) <= slots.indexOf(rightEntry)
        ? [leftJob, rightJob]
        : [rightJob, leftJob];
    }

    if (leftReady !== null) {
      return [
        buildAlignedSlotDrawJob(
          leftEntry.slot,
          leftReady,
          vpWidth,
          vpHeight,
          autoCrop,
        ),
      ];
    }

    if (rightReady !== null) {
      return [
        buildAlignedSlotDrawJob(
          rightEntry.slot,
          rightReady,
          vpWidth,
          vpHeight,
          autoCrop,
        ),
      ];
    }

    return [];
  }

  const firstReady = slots.find((item) => isReadyFrame(item.frame));
  if (firstReady === undefined) {
    return [];
  }
  return [
    buildAlignedSlotDrawJob(
      firstReady.slot,
      firstReady.frame as ReadyPageFrame,
      vpWidth,
      vpHeight,
      autoCrop,
      true,
    ),
  ];
}

export function computeSlotsContentBounds(
  slots: readonly RenderSlotFrame[],
  viewportWidth: number,
  viewportHeight: number,
  autoCrop: boolean,
): NormalizedContentBounds | null {
  if (
    slots.length === 0 ||
    !isPositiveFinite(viewportWidth) ||
    !isPositiveFinite(viewportHeight)
  ) {
    return null;
  }

  const drawJobs = resolveSlotDrawJobs(
    slots,
    viewportWidth,
    viewportHeight,
    autoCrop,
  );
  if (drawJobs.length === 0) {
    return null;
  }

  let xMin = drawJobs[0].rect.xMin;
  let xMax = drawJobs[0].rect.xMax;
  let yMin = drawJobs[0].rect.yMin;
  let yMax = drawJobs[0].rect.yMax;
  for (let i = 1; i < drawJobs.length; i += 1) {
    const rect = drawJobs[i].rect;
    xMin = Math.min(xMin, rect.xMin);
    xMax = Math.max(xMax, rect.xMax);
    yMin = Math.min(yMin, rect.yMin);
    yMax = Math.max(yMax, rect.yMax);
  }
  return { xMin, xMax, yMin, yMax };
}

export class WebGLRendererCore {
  private readonly gl: WebGL2RenderingContext;
  private readonly onAsyncTextureReady?: (pageIndex: number) => void;
  private readonly bitmapCropper: BitmapCropper;
  private readonly bitmapResizer: BitmapResizer;
  private pipeline: WebGLPipeline | null = null;
  private maxViewportDims: ArrayLike<number> | null = null;
  private maxTextureSize = DEFAULT_MAX_TEXTURE_SIZE;
  private viewportWidth = 0;
  private viewportHeight = 0;
  private cssWidth = 0;
  private cssHeight = 0;
  private contextGeneration = 0;
  private disposed = false;
  private readonly textures = new Map<number, TextureEntry>();
  private readonly pendingBitmaps = new Map<number, ImageBitmap>();
  private readonly failedOversizedBitmaps = new Map<number, ImageBitmap>();
  private shaderParams: ShaderCorrectionParams = {
    ...DEFAULT_SHADER_CORRECTION_PARAMS,
  };
  private autoCrop = false;
  private cameraTransform: ReaderCameraTransform = {
    ...DEFAULT_CAMERA_TRANSFORM,
  };

  constructor(
    gl: WebGL2RenderingContext,
    options: WebGLRendererCoreOptions = {},
  ) {
    this.gl = gl;
    this.onAsyncTextureReady = options.onAsyncTextureReady;
    this.bitmapCropper = options.bitmapCropper ?? defaultBitmapCropper;
    this.bitmapResizer = options.bitmapResizer ?? defaultBitmapResizer;
    this.initPipeline();
  }

  getMaxTextureSize(): number {
    return this.maxTextureSize;
  }

  getShaderParams(): ShaderCorrectionParams {
    return { ...this.shaderParams };
  }

  setShaderParams(params: ShaderCorrectionParams): boolean {
    const next = normalizeShaderCorrectionParams(params);
    if (areShaderParamsEqual(this.shaderParams, next)) {
      return false;
    }
    this.shaderParams = next;
    return true;
  }

  getAutoCrop(): boolean {
    return this.autoCrop;
  }

  setAutoCrop(enabled: boolean): boolean {
    if (this.autoCrop === enabled) {
      return false;
    }
    this.autoCrop = enabled;
    return true;
  }

  getCameraTransform(): ReaderCameraTransform {
    return { ...this.cameraTransform };
  }

  setCameraTransform(transform: ReaderCameraTransform): boolean {
    const next = normalizeCameraTransform(transform);
    if (areCameraTransformsEqual(this.cameraTransform, next)) {
      return false;
    }
    this.cameraTransform = next;
    return true;
  }

  notifyContextLost(): void {
    if (this.disposed) {
      return;
    }
    this.contextGeneration += 1;
    this.pendingBitmaps.clear();
    this.textures.clear();
    this.failedOversizedBitmaps.clear();
    this.pipeline = null;
  }

  resize(cssWidth: number, cssHeight: number, dpr: number): boolean {
    if (this.disposed) {
      return false;
    }

    const nextCssWidth = isPositiveFinite(cssWidth) ? cssWidth : 0;
    const nextCssHeight = isPositiveFinite(cssHeight) ? cssHeight : 0;
    const { width, height } = clampViewportDimensions(
      cssWidth,
      cssHeight,
      dpr,
      this.maxViewportDims,
    );

    if (
      this.viewportWidth === width &&
      this.viewportHeight === height &&
      this.cssWidth === nextCssWidth &&
      this.cssHeight === nextCssHeight
    ) {
      return false;
    }

    this.cssWidth = nextCssWidth;
    this.cssHeight = nextCssHeight;
    this.viewportWidth = width;
    this.viewportHeight = height;

    if (this.gl.canvas.width !== width || this.gl.canvas.height !== height) {
      this.gl.canvas.width = width;
      this.gl.canvas.height = height;
    }
    this.gl.viewport(0, 0, width, height);
    return true;
  }

  renderScene(scene: ReaderRenderScene): readonly ViewportSlot[] {
    if (
      this.disposed ||
      this.pipeline === null ||
      (this.gl.isContextLost?.() ?? false)
    ) {
      return [];
    }

    this.gl.clearColor(0, 0, 0, 1);
    this.gl.clear(this.gl.COLOR_BUFFER_BIT);

    const vpWidth =
      this.viewportWidth > 0 ? this.viewportWidth : this.gl.canvas.width;
    const vpHeight =
      this.viewportHeight > 0 ? this.viewportHeight : this.gl.canvas.height;
    const refCssWidth = this.cssWidth > 0 ? this.cssWidth : vpWidth;
    const refCssHeight = this.cssHeight > 0 ? this.cssHeight : vpHeight;

    const sceneJobs: Array<
      SlotDrawJob & {
        readonly viewOffsetPx: number;
        readonly isCurrent: boolean;
      }
    > = [];

    if (scene.currentSlots.length > 0) {
      const currentJobs = resolveSlotDrawJobs(
        scene.currentSlots,
        refCssWidth,
        refCssHeight,
        this.autoCrop,
      );
      for (const job of currentJobs) {
        sceneJobs.push({ ...job, viewOffsetPx: 0, isCurrent: true });
      }
    }

    if (
      this.cameraTransform.zoom === MIN_ZOOM &&
      this.cameraTransform.slideOffsetPx !== 0
    ) {
      const stridePx = computeFilmstripStridePx(refCssWidth);
      const isSlidingRight = this.cameraTransform.slideOffsetPx > 0;
      const neighborSlots = isSlidingRight
        ? scene.leftNeighborSlots
        : scene.rightNeighborSlots;
      if (neighborSlots !== undefined && neighborSlots.length > 0) {
        const neighborOffsetPx = isSlidingRight ? -stridePx : stridePx;
        const neighborJobs = resolveSlotDrawJobs(
          neighborSlots,
          refCssWidth,
          refCssHeight,
          this.autoCrop,
        );
        for (const job of neighborJobs) {
          sceneJobs.push({
            ...job,
            viewOffsetPx: neighborOffsetPx,
            isCurrent: false,
          });
        }
      }
    }

    if (sceneJobs.length === 0) {
      return [];
    }

    const preparedJobs: Array<{
      readonly slot: ViewportSlot;
      readonly tiles: readonly TileTexture[];
      readonly rect: NdcRect;
      readonly uvRect: NormalizedUvRect;
      readonly isCurrent: boolean;
    }> = [];

    for (const job of sceneJobs) {
      const transformedRect = transformNdcRectForCamera(
        job.rect,
        this.cameraTransform,
        refCssWidth,
        refCssHeight,
        job.viewOffsetPx,
      );
      if (!isRectVisibleInNdc(transformedRect)) {
        continue;
      }
      const tiles = this.ensurePageTexture(job.frame);
      if (tiles !== null) {
        preparedJobs.push({
          slot: job.slot,
          tiles,
          rect: transformedRect,
          uvRect: job.uvRect,
          isCurrent: job.isCurrent,
        });
      }
    }

    if (preparedJobs.length === 0) {
      return [];
    }

    this.gl.useProgram(this.pipeline.program);
    this.gl.bindVertexArray(this.pipeline.vao);
    this.gl.activeTexture(this.gl.TEXTURE0);
    this.gl.uniform1i(this.pipeline.textureLoc, 0);
    this.bindShaderUniforms(this.pipeline);

    const renderedSlots: ViewportSlot[] = [];
    for (const prepared of preparedJobs) {
      this.drawTilesInRect(
        this.pipeline,
        prepared.tiles,
        prepared.rect,
        prepared.uvRect,
      );
      if (prepared.isCurrent) {
        renderedSlots.push(prepared.slot);
      }
    }

    this.gl.bindVertexArray(null);
    return renderedSlots;
  }

  renderSlots(slots: readonly RenderSlotFrame[]): readonly ViewportSlot[] {
    return this.renderScene({ currentSlots: slots });
  }

  renderFrame(frame: DecodedPageFrame | null): void {
    const pageIndex = frame !== null ? frame.pageIndex : 0;
    this.renderSlots([
      {
        slot: { pageIndex, position: "center" },
        frame,
      },
    ]);
  }

  deletePageTexture(pageIndex: number): void {
    this.pendingBitmaps.delete(pageIndex);
    this.failedOversizedBitmaps.delete(pageIndex);
    const entry = this.textures.get(pageIndex);
    if (entry !== undefined) {
      this.textures.delete(pageIndex);
      for (const tile of entry.tiles) {
        this.gl.deleteTexture(tile.texture);
      }
    }
  }

  clearAllTextures(): void {
    this.pendingBitmaps.clear();
    this.failedOversizedBitmaps.clear();
    for (const entry of this.textures.values()) {
      for (const tile of entry.tiles) {
        this.gl.deleteTexture(tile.texture);
      }
    }
    this.textures.clear();
  }

  reinitializeAfterContextLost(): void {
    if (this.disposed) {
      return;
    }
    this.contextGeneration += 1;
    this.pendingBitmaps.clear();
    this.textures.clear();
    this.failedOversizedBitmaps.clear();
    this.pipeline = null;
    this.initPipeline();
    if (this.viewportWidth > 0) {
      this.gl.viewport(0, 0, this.viewportWidth, this.viewportHeight);
    }
  }

  dispose(): void {
    if (this.disposed) {
      return;
    }
    this.disposed = true;
    this.contextGeneration += 1;
    this.clearAllTextures();
    if (this.pipeline !== null) {
      this.gl.deleteVertexArray(this.pipeline.vao);
      this.gl.deleteBuffer(this.pipeline.vbo);
      this.gl.deleteProgram(this.pipeline.program);
      this.pipeline = null;
    }
  }

  private bindShaderUniforms(pipeline: WebGLPipeline): void {
    this.gl.uniform1f(pipeline.sharpnessLoc, this.shaderParams.sharpness);
    this.gl.uniform1f(pipeline.whitePointLoc, this.shaderParams.whitePoint);
    this.gl.uniform1f(pipeline.blackPointLoc, this.shaderParams.blackPoint);
    this.gl.uniform1f(pipeline.gammaLoc, this.shaderParams.gamma);
  }

  private drawTilesInRect(
    pipeline: WebGLPipeline,
    tiles: readonly TileTexture[],
    rect: NdcRect,
    uvRect: NormalizedUvRect,
  ): void {
    const slotWidth = rect.xMax - rect.xMin;
    const slotHeight = rect.yMax - rect.yMin;
    const uvSpanU = uvRect.uMax - uvRect.uMin;
    const uvSpanV = uvRect.vMax - uvRect.vMin;

    for (const tile of tiles) {
      const drawParams = computeTileDrawParams(
        tile,
        rect,
        uvRect,
        slotWidth,
        slotHeight,
        uvSpanU,
        uvSpanV,
      );
      if (drawParams === null) {
        continue;
      }

      this.gl.bindTexture(this.gl.TEXTURE_2D, tile.texture);
      this.gl.uniform2f(
        pipeline.scaleLoc,
        drawParams.scaleX,
        drawParams.scaleY,
      );
      this.gl.uniform2f(
        pipeline.offsetLoc,
        drawParams.offsetX,
        drawParams.offsetY,
      );
      this.gl.uniform2f(
        pipeline.uvScaleLoc,
        drawParams.uvScaleX,
        drawParams.uvScaleY,
      );
      this.gl.uniform2f(
        pipeline.uvOffsetLoc,
        drawParams.uvOffsetX,
        drawParams.uvOffsetY,
      );
      this.gl.drawArrays(this.gl.TRIANGLE_STRIP, 0, 4);
    }
  }

  private isAsyncPrepValid(
    pageIndex: number,
    bitmap: ImageBitmap,
    capturedGen: number,
  ): boolean {
    return (
      !this.disposed &&
      this.contextGeneration === capturedGen &&
      this.pendingBitmaps.get(pageIndex) === bitmap &&
      !(this.gl.isContextLost?.() ?? false)
    );
  }

  private deleteTextureList(textures: WebGLTexture[]): void {
    for (const texture of textures) {
      this.gl.deleteTexture(texture);
    }
    textures.length = 0;
  }

  private handleOversizedFailure(
    frame: ReadyPageFrame,
    createdTextures: WebGLTexture[],
    detail: string,
  ): void {
    this.deleteTextureList(createdTextures);
    this.pendingBitmaps.delete(frame.pageIndex);
    this.failedOversizedBitmaps.set(frame.pageIndex, frame.bitmap);
    diagnosticLogger.error(
      "webgl2",
      "MAX_TEXTURE_SIZE 超過画像のテクスチャ準備に失敗しました",
      `page=${frame.pageIndex}, image=${frame.bitmap.width}x${frame.bitmap.height}, maxTextureSize=${this.maxTextureSize}: ${detail}`,
    );
  }

  private async prepareTiledTextures(
    frame: ReadyPageFrame,
    capturedGen: number,
    capturedMaxTex: number,
    createdTextures: WebGLTexture[],
  ): Promise<
    | { readonly cancelled: true }
    | { readonly cancelled: false; readonly tiles: TileTexture[] | null }
  > {
    const bw = frame.bitmap.width;
    const bh = frame.bitmap.height;
    const cols = Math.ceil(bw / capturedMaxTex);
    const rows = Math.ceil(bh / capturedMaxTex);
    const splitTiles: TileTexture[] = [];

    for (let row = 0; row < rows; row += 1) {
      for (let col = 0; col < cols; col += 1) {
        if (
          !this.isAsyncPrepValid(frame.pageIndex, frame.bitmap, capturedGen)
        ) {
          return { cancelled: true };
        }

        const sx = col * capturedMaxTex;
        const sy = row * capturedMaxTex;
        const sw = Math.min(capturedMaxTex, bw - sx);
        const sh = Math.min(capturedMaxTex, bh - sy);

        let tileBitmap: ImageBitmap | null = null;
        try {
          tileBitmap = await this.bitmapCropper(frame.bitmap, sx, sy, sw, sh);
          if (
            !this.isAsyncPrepValid(frame.pageIndex, frame.bitmap, capturedGen)
          ) {
            return { cancelled: true };
          }
          const texture = this.uploadBitmapToTexture(tileBitmap);
          if (!texture) {
            if (
              !this.isAsyncPrepValid(frame.pageIndex, frame.bitmap, capturedGen)
            ) {
              return { cancelled: true };
            }
            return { cancelled: false, tiles: null };
          }
          createdTextures.push(texture);
          splitTiles.push({
            texture,
            xFrac: sx / bw,
            yFrac: sy / bh,
            wFrac: sw / bw,
            hFrac: sh / bh,
          });
        } catch {
          if (
            !this.isAsyncPrepValid(frame.pageIndex, frame.bitmap, capturedGen)
          ) {
            return { cancelled: true };
          }
          return { cancelled: false, tiles: null };
        } finally {
          tileBitmap?.close();
        }
      }
    }

    return { cancelled: false, tiles: splitTiles };
  }

  private async prepareResizedTexture(
    frame: ReadyPageFrame,
    capturedGen: number,
    capturedMaxTex: number,
    createdTextures: WebGLTexture[],
  ): Promise<TileTexture[] | null> {
    const { resizeWidth, resizeHeight } = computeResizedDimensions(
      frame.bitmap.width,
      frame.bitmap.height,
      capturedMaxTex,
    );
    let resizedBitmap: ImageBitmap | null = null;
    let result: TileTexture[] | null = null;

    try {
      resizedBitmap = await this.bitmapResizer(
        frame.bitmap,
        resizeWidth,
        resizeHeight,
      );
      if (!this.isAsyncPrepValid(frame.pageIndex, frame.bitmap, capturedGen)) {
        this.deleteTextureList(createdTextures);
        return null;
      }
      const texture = this.uploadBitmapToTexture(resizedBitmap);
      if (!texture) {
        if (
          !this.isAsyncPrepValid(frame.pageIndex, frame.bitmap, capturedGen)
        ) {
          this.deleteTextureList(createdTextures);
          return null;
        }
        this.handleOversizedFailure(
          frame,
          createdTextures,
          "createTexture returned null during resize fallback",
        );
        return null;
      }
      createdTextures.push(texture);
      result = [{ texture, xFrac: 0, yFrac: 0, wFrac: 1, hFrac: 1 }];
    } catch (error) {
      if (!this.isAsyncPrepValid(frame.pageIndex, frame.bitmap, capturedGen)) {
        this.deleteTextureList(createdTextures);
        return null;
      }
      const detail = error instanceof Error ? error.message : String(error);
      this.handleOversizedFailure(frame, createdTextures, detail);
      return null;
    } finally {
      resizedBitmap?.close();
    }

    return result;
  }

  private async prepareOversizedTexture(
    frame: ReadyPageFrame,
    capturedGen: number,
    capturedMaxTex: number,
  ): Promise<void> {
    const bw = frame.bitmap.width;
    const bh = frame.bitmap.height;
    const tileCount =
      Math.ceil(bw / capturedMaxTex) * Math.ceil(bh / capturedMaxTex);
    const createdTextures: WebGLTexture[] = [];

    let tiles: TileTexture[] | null = null;
    if (tileCount <= MAX_SPLIT_TILES) {
      const splitResult = await this.prepareTiledTextures(
        frame,
        capturedGen,
        capturedMaxTex,
        createdTextures,
      );
      if (splitResult.cancelled) {
        this.deleteTextureList(createdTextures);
        return;
      }
      if (splitResult.tiles === null) {
        this.deleteTextureList(createdTextures);
      } else {
        tiles = splitResult.tiles;
      }
    }

    if (tiles === null) {
      tiles = await this.prepareResizedTexture(
        frame,
        capturedGen,
        capturedMaxTex,
        createdTextures,
      );
      if (tiles === null) {
        return;
      }
    }

    this.pendingBitmaps.delete(frame.pageIndex);
    this.textures.set(frame.pageIndex, {
      bitmap: frame.bitmap,
      tiles,
    });
    this.onAsyncTextureReady?.(frame.pageIndex);
  }

  private ensurePageTexture(
    frame: ReadyPageFrame,
  ): readonly TileTexture[] | null {
    const existing = this.textures.get(frame.pageIndex);
    if (existing !== undefined && existing.bitmap === frame.bitmap) {
      return existing.tiles;
    }

    if (existing !== undefined) {
      for (const tile of existing.tiles) {
        this.gl.deleteTexture(tile.texture);
      }
      this.textures.delete(frame.pageIndex);
    }

    const pending = this.pendingBitmaps.get(frame.pageIndex);
    if (pending === frame.bitmap) {
      return null;
    }
    if (pending !== undefined) {
      this.pendingBitmaps.delete(frame.pageIndex);
    }

    if (this.failedOversizedBitmaps.get(frame.pageIndex) === frame.bitmap) {
      return null;
    }
    this.failedOversizedBitmaps.delete(frame.pageIndex);

    const bw = frame.bitmap.width;
    const bh = frame.bitmap.height;
    if (bw > this.maxTextureSize || bh > this.maxTextureSize) {
      const cols = Math.ceil(bw / this.maxTextureSize);
      const rows = Math.ceil(bh / this.maxTextureSize);
      const tileCount = cols * rows;
      const strategy =
        tileCount <= MAX_SPLIT_TILES
          ? `tile-split (${cols}x${rows}=${tileCount})`
          : `resize-fallback (tiles=${tileCount} > ${MAX_SPLIT_TILES})`;
      diagnosticLogger.warn(
        "webgl2",
        "画像サイズが MAX_TEXTURE_SIZE を超過したため分割/縮小フォールバックを実行します",
        `page=${frame.pageIndex}, image=${bw}x${bh}, maxTextureSize=${this.maxTextureSize}, strategy=${strategy}`,
      );
      this.pendingBitmaps.set(frame.pageIndex, frame.bitmap);
      void this.prepareOversizedTexture(
        frame,
        this.contextGeneration,
        this.maxTextureSize,
      );
      return null;
    }

    const texture = this.uploadBitmapToTexture(frame.bitmap);
    if (!texture) {
      return null;
    }
    const tiles: readonly TileTexture[] = [
      { texture, xFrac: 0, yFrac: 0, wFrac: 1, hFrac: 1 },
    ];
    this.textures.set(frame.pageIndex, {
      bitmap: frame.bitmap,
      tiles,
    });
    return tiles;
  }

  private uploadBitmapToTexture(bitmap: ImageBitmap): WebGLTexture | null {
    const texture = this.gl.createTexture();
    if (!texture) {
      return null;
    }

    this.gl.activeTexture(this.gl.TEXTURE0);
    this.gl.bindTexture(this.gl.TEXTURE_2D, texture);
    this.gl.pixelStorei(this.gl.UNPACK_ALIGNMENT, 1);
    this.gl.texImage2D(
      this.gl.TEXTURE_2D,
      0,
      this.gl.RGBA,
      this.gl.RGBA,
      this.gl.UNSIGNED_BYTE,
      bitmap,
    );
    this.gl.generateMipmap(this.gl.TEXTURE_2D);
    this.gl.texParameteri(
      this.gl.TEXTURE_2D,
      this.gl.TEXTURE_MIN_FILTER,
      this.gl.LINEAR_MIPMAP_LINEAR,
    );
    this.gl.texParameteri(
      this.gl.TEXTURE_2D,
      this.gl.TEXTURE_MAG_FILTER,
      this.gl.LINEAR,
    );
    this.gl.texParameteri(
      this.gl.TEXTURE_2D,
      this.gl.TEXTURE_WRAP_S,
      this.gl.CLAMP_TO_EDGE,
    );
    this.gl.texParameteri(
      this.gl.TEXTURE_2D,
      this.gl.TEXTURE_WRAP_T,
      this.gl.CLAMP_TO_EDGE,
    );
    return texture;
  }

  private compileShader(type: number, source: string): WebGLShader {
    const shader = this.gl.createShader(type);
    if (!shader) {
      throw new WebGLInitError(
        `シェーダーオブジェクトの生成に失敗しました (type=${type})`,
      );
    }
    this.gl.shaderSource(shader, source);
    this.gl.compileShader(shader);
    if (!this.gl.getShaderParameter(shader, this.gl.COMPILE_STATUS)) {
      const info = this.gl.getShaderInfoLog(shader) ?? "unknown error";
      this.gl.deleteShader(shader);
      throw new WebGLInitError(`シェーダーのコンパイルに失敗しました: ${info}`);
    }
    return shader;
  }

  private setupQuadGeometry(
    positionLoc: number,
    texCoordLoc: number,
  ): { vao: WebGLVertexArrayObject; vbo: WebGLBuffer } {
    const vao = this.gl.createVertexArray();
    const vbo = this.gl.createBuffer();
    if (!vao || !vbo) {
      if (vao) {
        this.gl.deleteVertexArray(vao);
      }
      if (vbo) {
        this.gl.deleteBuffer(vbo);
      }
      throw new WebGLInitError("VAOまたはVBOの生成に失敗しました");
    }

    const stride = 4 * Float32Array.BYTES_PER_ELEMENT;
    this.gl.bindVertexArray(vao);
    this.gl.bindBuffer(this.gl.ARRAY_BUFFER, vbo);
    this.gl.bufferData(
      this.gl.ARRAY_BUFFER,
      QUAD_VERTICES,
      this.gl.STATIC_DRAW,
    );
    this.gl.enableVertexAttribArray(positionLoc);
    this.gl.vertexAttribPointer(
      positionLoc,
      2,
      this.gl.FLOAT,
      false,
      stride,
      0,
    );
    this.gl.enableVertexAttribArray(texCoordLoc);
    this.gl.vertexAttribPointer(
      texCoordLoc,
      2,
      this.gl.FLOAT,
      false,
      stride,
      2 * Float32Array.BYTES_PER_ELEMENT,
    );
    this.gl.bindVertexArray(null);
    this.gl.bindBuffer(this.gl.ARRAY_BUFFER, null);

    return { vao, vbo };
  }

  private initPipeline(): void {
    const vertexShader = this.compileShader(
      this.gl.VERTEX_SHADER,
      VERTEX_SHADER_SOURCE,
    );
    let fragmentShader: WebGLShader | null = null;
    let program: WebGLProgram | null = null;

    try {
      fragmentShader = this.compileShader(
        this.gl.FRAGMENT_SHADER,
        FRAGMENT_SHADER_SOURCE,
      );
      program = this.gl.createProgram();
      if (!program) {
        throw new WebGLInitError("WebGLプログラムの生成に失敗しました");
      }

      this.gl.attachShader(program, vertexShader);
      this.gl.attachShader(program, fragmentShader);
      this.gl.linkProgram(program);
      if (!this.gl.getProgramParameter(program, this.gl.LINK_STATUS)) {
        const info = this.gl.getProgramInfoLog(program) ?? "unknown error";
        throw new WebGLInitError(
          `WebGLプログラムのリンクに失敗しました: ${info}`,
        );
      }

      const positionLoc = this.gl.getAttribLocation(program, "a_position");
      const texCoordLoc = this.gl.getAttribLocation(program, "a_texCoord");
      const scaleLoc = this.gl.getUniformLocation(program, "u_scale");
      const offsetLoc = this.gl.getUniformLocation(program, "u_offset");
      const uvScaleLoc = this.gl.getUniformLocation(program, "u_uvScale");
      const uvOffsetLoc = this.gl.getUniformLocation(program, "u_uvOffset");
      const textureLoc = this.gl.getUniformLocation(program, "u_texture");
      const sharpnessLoc = this.gl.getUniformLocation(program, "u_sharpness");
      const whitePointLoc = this.gl.getUniformLocation(program, "u_whitePoint");
      const blackPointLoc = this.gl.getUniformLocation(program, "u_blackPoint");
      const gammaLoc = this.gl.getUniformLocation(program, "u_gamma");
      if (
        positionLoc < 0 ||
        texCoordLoc < 0 ||
        scaleLoc === null ||
        offsetLoc === null ||
        uvScaleLoc === null ||
        uvOffsetLoc === null ||
        textureLoc === null ||
        sharpnessLoc === null ||
        whitePointLoc === null ||
        blackPointLoc === null ||
        gammaLoc === null
      ) {
        throw new WebGLInitError(
          "シェーダーのattribute/uniformロケーション取得に失敗しました",
        );
      }

      const { vao, vbo } = this.setupQuadGeometry(positionLoc, texCoordLoc);

      this.gl.deleteShader(vertexShader);
      this.gl.deleteShader(fragmentShader);

      this.pipeline = {
        program,
        vao,
        vbo,
        scaleLoc,
        offsetLoc,
        uvScaleLoc,
        uvOffsetLoc,
        textureLoc,
        sharpnessLoc,
        whitePointLoc,
        blackPointLoc,
        gammaLoc,
      };
      this.maxViewportDims = this.gl.getParameter(
        this.gl.MAX_VIEWPORT_DIMS,
      ) as ArrayLike<number> | null;
      this.maxTextureSize = normalizeMaxTextureSize(
        this.gl.getParameter(this.gl.MAX_TEXTURE_SIZE),
      );
      this.gl.clearColor(0, 0, 0, 1);
    } catch (error) {
      if (program) {
        this.gl.deleteProgram(program);
      }
      this.gl.deleteShader(vertexShader);
      if (fragmentShader) {
        this.gl.deleteShader(fragmentShader);
      }
      throw error;
    }
  }
}
