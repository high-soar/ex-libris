import { useCallback, useLayoutEffect, useMemo, useRef, useState } from "react";
import { diagnosticLogger } from "../diagnostics/diagnosticLogger";
import {
  WebGLRendererCore,
  formatRenderedUvRectsAttribute,
} from "./WebGLRendererCore";
import {
  MIN_ZOOM,
  areCameraTransformsEqual,
  normalizeCameraTransform,
} from "./cameraTransform";
import type { ReadyPageFrame } from "./l1PageCache";
import {
  formatShaderParamsAttribute,
  normalizeShaderCorrectionParams,
} from "./shaderParams";
import type {
  ReaderCameraTransform,
  ReaderRenderScene,
  RenderSlotFrame,
  ShaderCorrectionParams,
  ViewportSlot,
} from "./types";

export type WebGLStatus = "initializing" | "ready" | "context-lost" | "error";
export type WebGLFatalErrorCode = "WEBGL_UNSUPPORTED" | "WEBGL_INIT_FAILED";

export interface ReaderCanvasHandle {
  deletePageTexture: (pageIndex: number) => void;
  clearAllTextures: () => void;
  setCameraTransform: (
    transform: ReaderCameraTransform,
    scene?: ReaderRenderScene,
  ) => void;
}

export interface ReaderCanvasProps {
  readonly slots: readonly RenderSlotFrame[];
  readonly leftNeighborSlots?: readonly RenderSlotFrame[];
  readonly rightNeighborSlots?: readonly RenderSlotFrame[];
  readonly cameraTransform?: ReaderCameraTransform;
  readonly shaderParams?: ShaderCorrectionParams;
  readonly autoCrop?: boolean;
  readonly onRendererReady?: (handle: ReaderCanvasHandle | null) => void;
  readonly onFatalError?: (code: WebGLFatalErrorCode, message: string) => void;
  readonly getWebGL2Context?: (
    canvas: HTMLCanvasElement,
  ) => WebGL2RenderingContext | null;
}

interface RenderedState {
  readonly page: string;
  readonly pages: string;
  readonly slots: string;
  readonly uvRects: string;
  readonly epoch: string;
}

const EMPTY_RENDERED: RenderedState = {
  page: "",
  pages: "",
  slots: "",
  uvRects: "",
  epoch: "",
};
const DEFAULT_INIT_ERROR_MESSAGE = "WebGL2 描画の初期化に失敗しました";

function defaultGetWebGL2Context(
  canvas: HTMLCanvasElement,
): WebGL2RenderingContext | null {
  return canvas.getContext("webgl2", {
    alpha: false,
    antialias: false,
    depth: false,
    stencil: false,
    preserveDrawingBuffer: false,
    powerPreference: "high-performance",
  });
}

function getWebGLInitErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : DEFAULT_INIT_ERROR_MESSAGE;
}

function readElementCssSize(
  canvas: HTMLCanvasElement,
  observerEntry?: ResizeObserverEntry,
): { width: number; height: number } {
  const rect = observerEntry
    ? observerEntry.contentRect
    : canvas.getBoundingClientRect();
  return {
    width: rect.width > 0 ? rect.width : canvas.clientWidth,
    height: rect.height > 0 ? rect.height : canvas.clientHeight,
  };
}

function syncCanvasCameraAttributes(
  canvas: HTMLCanvasElement,
  camera: ReaderCameraTransform,
): void {
  const normalized = normalizeCameraTransform(camera);
  const roundedSlideOffsetPx = Math.round(normalized.slideOffsetPx);
  canvas.setAttribute("data-zoom", normalized.zoom.toFixed(2));
  canvas.setAttribute("data-pan-x", String(Math.round(normalized.panX)));
  canvas.setAttribute("data-pan-y", String(Math.round(normalized.panY)));
  canvas.setAttribute("data-slide-offset-px", String(roundedSlideOffsetPx));
  canvas.setAttribute(
    "data-filmstrip-active",
    String(normalized.zoom === MIN_ZOOM && roundedSlideOffsetPx !== 0),
  );
}

function syncCanvasRenderedAttributes(
  canvas: HTMLCanvasElement,
  state: RenderedState,
): void {
  canvas.setAttribute("data-rendered-page", state.page);
  canvas.setAttribute("data-rendered-pages", state.pages);
  canvas.setAttribute("data-rendered-slots", state.slots);
  canvas.setAttribute("data-rendered-uv-rects", state.uvRects);
  canvas.setAttribute("data-rendered-epoch", state.epoch);
}

function createRendererHandle(
  renderer: WebGLRendererCore,
  onSetCameraTransform: (
    next: ReaderCameraTransform,
    scene?: ReaderRenderScene,
  ) => void,
): ReaderCanvasHandle {
  return {
    deletePageTexture: (pageIndex) => {
      renderer.deletePageTexture(pageIndex);
    },
    clearAllTextures: () => {
      renderer.clearAllTextures();
    },
    setCameraTransform: onSetCameraTransform,
  };
}

function isReadySlotFrame(
  entry: RenderSlotFrame,
): entry is { readonly slot: ViewportSlot; readonly frame: ReadyPageFrame } {
  return entry.frame !== null && entry.frame.status === "ready";
}

function buildRenderedState(
  renderedSlots: readonly ViewportSlot[],
  sourceSlots: readonly RenderSlotFrame[],
  autoCrop: boolean,
): RenderedState {
  const uniqueSortedPages = Array.from(
    new Set(renderedSlots.map((slot) => slot.pageIndex)),
  ).sort((a, b) => a - b);

  const renderedKeys = new Set(
    renderedSlots.map((slot) => `${slot.position}:${slot.pageIndex}`),
  );
  const renderedEpochs = sourceSlots
    .filter(isReadySlotFrame)
    .filter((entry) =>
      renderedKeys.has(`${entry.slot.position}:${entry.slot.pageIndex}`),
    )
    .map((entry) => entry.frame.epoch);

  return {
    page: String(uniqueSortedPages[0]),
    pages: uniqueSortedPages.join(","),
    slots: renderedSlots
      .map((slot) => `${slot.position}:${slot.pageIndex}`)
      .join(","),
    uvRects: formatRenderedUvRectsAttribute(
      renderedSlots,
      sourceSlots,
      autoCrop,
    ),
    epoch: String(Math.max(...renderedEpochs)),
  };
}

function useNormalizedShaderParams(
  shaderParams: ShaderCorrectionParams | undefined,
): ShaderCorrectionParams {
  const { sharpness, whitePoint, blackPoint, gamma } =
    normalizeShaderCorrectionParams(shaderParams);
  return useMemo<ShaderCorrectionParams>(
    () => ({ sharpness, whitePoint, blackPoint, gamma }),
    [sharpness, whitePoint, blackPoint, gamma],
  );
}

function useNormalizedCameraTransform(
  cameraTransform: ReaderCameraTransform | undefined,
): ReaderCameraTransform {
  const { zoom, panX, panY, slideOffsetPx } =
    normalizeCameraTransform(cameraTransform);
  return useMemo<ReaderCameraTransform>(
    () => ({ zoom, panX, panY, slideOffsetPx }),
    [zoom, panX, panY, slideOffsetPx],
  );
}

export function ReaderCanvas({
  slots,
  leftNeighborSlots,
  rightNeighborSlots,
  cameraTransform,
  shaderParams,
  autoCrop = false,
  onRendererReady,
  onFatalError,
  getWebGL2Context,
}: ReaderCanvasProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const rendererRef = useRef<WebGLRendererCore | null>(null);
  const isContextLostRef = useRef(false);
  const lastRenderedKeyRef = useRef("");

  const normalizedShaderParams = useNormalizedShaderParams(shaderParams);
  const shaderParamsRef = useRef(normalizedShaderParams);
  shaderParamsRef.current = normalizedShaderParams;
  const autoCropRef = useRef(autoCrop);
  autoCropRef.current = autoCrop;

  const normalizedCameraProp = useNormalizedCameraTransform(cameraTransform);
  const liveCameraRef = useRef<ReaderCameraTransform>(normalizedCameraProp);
  const prevCameraPropRef = useRef<ReaderCameraTransform>(normalizedCameraProp);

  const slotsRef = useRef(slots);
  const leftNeighborSlotsRef = useRef(leftNeighborSlots);
  const rightNeighborSlotsRef = useRef(rightNeighborSlots);
  const onRendererReadyRef = useRef(onRendererReady);
  onRendererReadyRef.current = onRendererReady;
  const onFatalErrorRef = useRef(onFatalError);
  onFatalErrorRef.current = onFatalError;
  const getWebGL2ContextRef = useRef(getWebGL2Context);
  getWebGL2ContextRef.current = getWebGL2Context;

  const [status, setStatus] = useState<WebGLStatus>("initializing");

  const syncLiveCameraAttributes = useCallback(() => {
    if (canvasRef.current !== null) {
      syncCanvasCameraAttributes(canvasRef.current, liveCameraRef.current);
    }
  }, []);

  const syncRenderedAttributes = useCallback((state: RenderedState) => {
    if (canvasRef.current !== null) {
      syncCanvasRenderedAttributes(canvasRef.current, state);
    }
  }, []);

  const clearRenderedState = useCallback(() => {
    if (lastRenderedKeyRef.current !== "") {
      lastRenderedKeyRef.current = "";
      syncRenderedAttributes(EMPTY_RENDERED);
    }
  }, [syncRenderedAttributes]);

  const applyScene = useCallback(
    (renderer: WebGLRendererCore) => {
      const currentSlots = slotsRef.current;
      const renderedSlots = renderer.renderScene({
        currentSlots,
        leftNeighborSlots: leftNeighborSlotsRef.current,
        rightNeighborSlots: rightNeighborSlotsRef.current,
      });
      if (renderedSlots.length === 0) {
        clearRenderedState();
        return;
      }

      const nextState = buildRenderedState(
        renderedSlots,
        currentSlots,
        renderer.getAutoCrop(),
      );
      const nextKey = `${nextState.page}|${nextState.pages}|${nextState.slots}|${nextState.uvRects}|${nextState.epoch}`;
      if (lastRenderedKeyRef.current !== nextKey) {
        lastRenderedKeyRef.current = nextKey;
        syncRenderedAttributes(nextState);
      }
    },
    [clearRenderedState, syncRenderedAttributes],
  );

  useLayoutEffect(() => {
    const canvas = canvasRef.current as HTMLCanvasElement;
    lastRenderedKeyRef.current = "";
    syncCanvasCameraAttributes(canvas, liveCameraRef.current);
    syncCanvasRenderedAttributes(canvas, EMPTY_RENDERED);

    const reportFatalError = (
      code: WebGLFatalErrorCode,
      logMessage: string,
      detail: string,
      userMessage: string,
    ) => {
      diagnosticLogger.error("webgl2", logMessage, detail);
      setStatus("error");
      onRendererReadyRef.current?.(null);
      onFatalErrorRef.current?.(code, userMessage);
    };

    const resolveContext =
      getWebGL2ContextRef.current ?? defaultGetWebGL2Context;
    const gl = resolveContext(canvas);

    if (!gl) {
      reportFatalError(
        "WEBGL_UNSUPPORTED",
        DEFAULT_INIT_ERROR_MESSAGE,
        "WebGL2 context unavailable",
        DEFAULT_INIT_ERROR_MESSAGE,
      );
      return;
    }

    let renderer: WebGLRendererCore;
    try {
      renderer = new WebGLRendererCore(gl, {
        onAsyncTextureReady: () => {
          if (rendererRef.current !== renderer || isContextLostRef.current) {
            return;
          }
          applyScene(renderer);
        },
      });
    } catch (error) {
      const message = getWebGLInitErrorMessage(error);
      reportFatalError(
        "WEBGL_INIT_FAILED",
        "WebGLRendererCore initialization failed",
        message,
        message,
      );
      return;
    }

    renderer.setShaderParams(shaderParamsRef.current);
    renderer.setAutoCrop(autoCropRef.current);
    renderer.setCameraTransform(liveCameraRef.current);
    rendererRef.current = renderer;
    isContextLostRef.current = false;

    const handle = createRendererHandle(renderer, (next, scene) => {
      const normalized = normalizeCameraTransform(next);
      liveCameraRef.current = normalized;
      if (scene !== undefined) {
        slotsRef.current = scene.currentSlots;
        leftNeighborSlotsRef.current = scene.leftNeighborSlots;
        rightNeighborSlotsRef.current = scene.rightNeighborSlots;
      }
      renderer.setCameraTransform(normalized);
      if (!isContextLostRef.current) {
        applyScene(renderer);
      }
      syncLiveCameraAttributes();
    });
    const readDpr = (): number =>
      window.devicePixelRatio > 0 ? window.devicePixelRatio : 1;
    const syncSize = (entry?: ResizeObserverEntry): boolean => {
      const { width, height } = readElementCssSize(canvas, entry);
      return renderer.resize(width, height, readDpr());
    };

    syncSize();
    setStatus("ready");
    onRendererReadyRef.current?.(handle);

    const handleContextLost = (event: Event) => {
      event.preventDefault();
      isContextLostRef.current = true;
      renderer.notifyContextLost();
      diagnosticLogger.warn(
        "webgl2",
        "WebGL2 コンテキストがロストしました（自動復帰待機）",
      );
      setStatus("context-lost");
      clearRenderedState();
      onRendererReadyRef.current?.(null);
    };

    const handleContextRestored = () => {
      try {
        renderer.reinitializeAfterContextLost();
      } catch (error) {
        const message = getWebGLInitErrorMessage(error);
        reportFatalError(
          "WEBGL_INIT_FAILED",
          "WebGL2 context restoration failed",
          message,
          message,
        );
        return;
      }

      isContextLostRef.current = false;
      syncSize();
      applyScene(renderer);
      setStatus("ready");
      onRendererReadyRef.current?.(handle);
    };

    canvas.addEventListener("webglcontextlost", handleContextLost);
    canvas.addEventListener("webglcontextrestored", handleContextRestored);

    let observer: ResizeObserver | null = null;
    if (typeof ResizeObserver !== "undefined") {
      observer = new ResizeObserver((entries) => {
        if (isContextLostRef.current) {
          return;
        }
        const resized = syncSize(entries[0]);
        if (resized) {
          applyScene(renderer);
        }
      });
      observer.observe(canvas);
    }

    let dprMediaQueryList: MediaQueryList | null = null;
    function cleanupDprListener(): void {
      if (dprMediaQueryList !== null) {
        dprMediaQueryList.removeEventListener("change", handleDprChange);
        dprMediaQueryList = null;
      }
    }
    function handleDprChange(): void {
      bindDprListener();
      if (!isContextLostRef.current && syncSize()) {
        applyScene(renderer);
      }
    }
    function bindDprListener(): void {
      cleanupDprListener();
      dprMediaQueryList = window.matchMedia(`(resolution: ${readDpr()}dppx)`);
      dprMediaQueryList.addEventListener("change", handleDprChange);
    }
    if (typeof window.matchMedia === "function") {
      bindDprListener();
    }

    return () => {
      cleanupDprListener();
      observer?.disconnect();
      canvas.removeEventListener("webglcontextlost", handleContextLost);
      canvas.removeEventListener("webglcontextrestored", handleContextRestored);
      rendererRef.current = null;
      renderer.dispose();
      onRendererReadyRef.current?.(null);
    };
  }, [applyScene, clearRenderedState, syncLiveCameraAttributes]);

  useLayoutEffect(() => {
    slotsRef.current = slots;
    leftNeighborSlotsRef.current = leftNeighborSlots;
    rightNeighborSlotsRef.current = rightNeighborSlots;
    if (
      !areCameraTransformsEqual(prevCameraPropRef.current, normalizedCameraProp)
    ) {
      prevCameraPropRef.current = normalizedCameraProp;
      liveCameraRef.current = normalizedCameraProp;
    }
    syncLiveCameraAttributes();

    const renderer = rendererRef.current;
    if (renderer === null) {
      return;
    }
    renderer.setShaderParams(normalizedShaderParams);
    renderer.setAutoCrop(autoCrop);
    renderer.setCameraTransform(liveCameraRef.current);
    if (!isContextLostRef.current) {
      applyScene(renderer);
    }
  }, [
    applyScene,
    autoCrop,
    leftNeighborSlots,
    normalizedCameraProp,
    normalizedShaderParams,
    rightNeighborSlots,
    slots,
    syncLiveCameraAttributes,
  ]);

  return (
    <canvas
      ref={canvasRef}
      data-testid="reader-canvas"
      data-webgl-status={status}
      data-shader-params={formatShaderParamsAttribute(normalizedShaderParams)}
      data-auto-crop={String(autoCrop)}
      className="block h-full w-full bg-black"
    />
  );
}
