import { describe, expect, it } from "vitest";
import { DEFAULT_CAMERA_TRANSFORM } from "../../webgl/cameraTransform";
import {
  DOUBLE_TAP_DELAY_MS,
  DOUBLE_TAP_MAX_DISTANCE_PX,
  PAN_DRAG_START_SLOP_PX,
  RUBBER_BAND_MAX_RATIO,
  SLIDE_ANIMATION_DURATION_MS,
  SLIDE_COMMIT_DISTANCE_RATIO,
  SLIDE_DRAG_START_SLOP_PX,
  SLIDE_FLICK_MIN_DISTANCE_PX,
  SLIDE_FLICK_VELOCITY_PX_PER_MS,
  WHEEL_ZOOM_SENSITIVITY,
  ZOOM_ANIMATION_DURATION_MS,
  computeDragSlideOffsetPx,
  computeRemainingSlideDurationMs,
  computeRubberBandOffsetPx,
  computeWheelNextZoom,
  easeOutCubic,
  evaluateSlideRelease,
  getSlideSignForNavigation,
  interpolateCameraTransform,
  isWithinDoubleTapThreshold,
  resolveNavigationDirectionForDragX,
  shouldSnapPinchZoomToOne,
} from "./readerGesture";

describe("readerGesture", () => {
  it("ジェスチャー関連定数が正本仕様の基準値と一致すること (AC-RD-26, AC-RD-27, AC-RD-28)", () => {
    expect(SLIDE_ANIMATION_DURATION_MS).toBe(190);
    expect(ZOOM_ANIMATION_DURATION_MS).toBe(180);
    expect(SLIDE_COMMIT_DISTANCE_RATIO).toBe(0.22);
    expect(SLIDE_FLICK_VELOCITY_PX_PER_MS).toBe(0.45);
    expect(SLIDE_FLICK_MIN_DISTANCE_PX).toBe(24);
    expect(SLIDE_DRAG_START_SLOP_PX).toBe(10);
    expect(PAN_DRAG_START_SLOP_PX).toBe(6);
    expect(RUBBER_BAND_MAX_RATIO).toBe(0.09);
    expect(DOUBLE_TAP_DELAY_MS).toBe(200);
    expect(DOUBLE_TAP_MAX_DISTANCE_PX).toBe(24);
    expect(WHEEL_ZOOM_SENSITIVITY).toBe(0.0025);
  });

  describe("easeOutCubic", () => {
    it("0〜1へクランプし非有限値を0としつつ3次イーズアウト補間値を返すこと (AC-RD-27)", () => {
      expect(easeOutCubic(Number.NaN)).toBe(0);
      expect(easeOutCubic(-0.5)).toBe(0);
      expect(easeOutCubic(0)).toBe(0);
      expect(easeOutCubic(0.5)).toBeCloseTo(0.875, 6);
      expect(easeOutCubic(1)).toBe(1);
      expect(easeOutCubic(1.5)).toBe(1);
    });
  });

  describe("computeRubberBandOffsetPx", () => {
    it("非正幅・0・非有限値で0を返し、通常ドラッグでは符号保持かつ幅の9%未満へ単調減衰すること (AC-RD-26)", () => {
      expect(computeRubberBandOffsetPx(0, 400)).toBe(0);
      expect(computeRubberBandOffsetPx(-0, 400)).toBe(0);
      expect(Object.is(computeRubberBandOffsetPx(-0, 400), 0)).toBe(true);
      expect(computeRubberBandOffsetPx(Number.NaN, 400)).toBe(0);
      expect(computeRubberBandOffsetPx(100, 0)).toBe(0);
      expect(computeRubberBandOffsetPx(100, -400)).toBe(0);

      const smallPos = computeRubberBandOffsetPx(30, 400);
      const largePos = computeRubberBandOffsetPx(300, 400);
      expect(smallPos).toBeGreaterThan(0);
      expect(smallPos).toBeLessThan(30);
      expect(largePos).toBeGreaterThan(smallPos);
      expect(largePos).toBeLessThanOrEqual(400 * RUBBER_BAND_MAX_RATIO);

      const neg = computeRubberBandOffsetPx(-120, 400);
      expect(neg).toBeLessThan(0);
      expect(Math.abs(neg)).toBeLessThanOrEqual(400 * RUBBER_BAND_MAX_RATIO);
    });
  });

  describe("getSlideSignForNavigation & resolveNavigationDirectionForDragX", () => {
    it("rtl/ltr に応じてページ送り方向とドラッグX符号を厳密に対称変換すること (AC-RD-26)", () => {
      expect(getSlideSignForNavigation("next", "rtl")).toBe(1);
      expect(getSlideSignForNavigation("prev", "rtl")).toBe(-1);
      expect(getSlideSignForNavigation("next", "ltr")).toBe(-1);
      expect(getSlideSignForNavigation("prev", "ltr")).toBe(1);

      expect(resolveNavigationDirectionForDragX(0, "rtl")).toBeNull();
      expect(resolveNavigationDirectionForDragX(Number.NaN, "ltr")).toBeNull();
      expect(resolveNavigationDirectionForDragX(40, "rtl")).toBe("next");
      expect(resolveNavigationDirectionForDragX(-40, "rtl")).toBe("prev");
      expect(resolveNavigationDirectionForDragX(-40, "ltr")).toBe("next");
      expect(resolveNavigationDirectionForDragX(40, "ltr")).toBe("prev");
    });
  });

  describe("computeDragSlideOffsetPx", () => {
    it("遷移可能方向はストライド上限付きで1:1追従し、先頭・末尾端方向は減衰ラバーバンド、0/非正幅は0を返すこと (AC-RD-26)", () => {
      expect(
        computeDragSlideOffsetPx({
          rawDeltaX: 120,
          readingDirection: "rtl",
          canNavigatePrev: true,
          canNavigateNext: true,
          viewportWidth: 0,
        }),
      ).toBe(0);
      expect(
        computeDragSlideOffsetPx({
          rawDeltaX: 0,
          readingDirection: "rtl",
          canNavigatePrev: true,
          canNavigateNext: true,
          viewportWidth: 400,
        }),
      ).toBe(0);

      // rtl next (dx > 0) 可能時 -> 1:1追従、ストライド(408)でクランプ
      expect(
        computeDragSlideOffsetPx({
          rawDeltaX: 120,
          readingDirection: "rtl",
          canNavigatePrev: true,
          canNavigateNext: true,
          viewportWidth: 400,
        }),
      ).toBe(120);
      expect(
        computeDragSlideOffsetPx({
          rawDeltaX: 600,
          readingDirection: "rtl",
          canNavigatePrev: true,
          canNavigateNext: true,
          viewportWidth: 400,
        }),
      ).toBe(408);

      // rtl prev 不可時 (dx < 0) -> 減衰ラバーバンド
      const rubberPrev = computeDragSlideOffsetPx({
        rawDeltaX: -120,
        readingDirection: "rtl",
        canNavigatePrev: false,
        canNavigateNext: true,
        viewportWidth: 400,
      });
      expect(rubberPrev).toBeLessThan(0);
      expect(Math.abs(rubberPrev)).toBeLessThanOrEqual(
        400 * RUBBER_BAND_MAX_RATIO,
      );

      // ltr next 不可時 (dx < 0) -> 減衰ラバーバンド
      const rubberLtrNext = computeDragSlideOffsetPx({
        rawDeltaX: -120,
        readingDirection: "ltr",
        canNavigatePrev: true,
        canNavigateNext: false,
        viewportWidth: 400,
      });
      expect(rubberLtrNext).toBeLessThan(0);
      expect(Math.abs(rubberLtrNext)).toBeLessThanOrEqual(
        400 * RUBBER_BAND_MAX_RATIO,
      );
    });
  });

  describe("evaluateSlideRelease", () => {
    it("幅22%以上・同方向フリック(>=0.45px/msかつ>=24px)・強い逆フリック取消・端ガード・境界未満復帰を厳密判定すること (AC-RD-26)", () => {
      // 不正幅・ゼロ移動・不可方向は常に復帰
      expect(
        evaluateSlideRelease({
          rawDeltaX: 150,
          velocityPxPerMs: 0,
          viewportWidth: 0,
          readingDirection: "rtl",
          canNavigatePrev: true,
          canNavigateNext: true,
        }),
      ).toEqual({ commit: false, action: null, targetOffsetPx: 0 });
      expect(
        evaluateSlideRelease({
          rawDeltaX: 0,
          velocityPxPerMs: 1,
          viewportWidth: 400,
          readingDirection: "rtl",
          canNavigatePrev: true,
          canNavigateNext: true,
        }),
      ).toEqual({ commit: false, action: null, targetOffsetPx: 0 });
      expect(
        evaluateSlideRelease({
          rawDeltaX: 200,
          velocityPxPerMs: 1,
          viewportWidth: 400,
          readingDirection: "rtl",
          canNavigatePrev: true,
          canNavigateNext: false,
        }),
      ).toEqual({ commit: false, action: null, targetOffsetPx: 0 });

      // 400px の 22% = 88px (速度0・非有限でも確定) -> stride 408
      expect(
        evaluateSlideRelease({
          rawDeltaX: 88,
          velocityPxPerMs: Number.NaN,
          viewportWidth: 400,
          readingDirection: "rtl",
          canNavigatePrev: true,
          canNavigateNext: true,
        }),
      ).toEqual({ commit: true, action: "next", targetOffsetPx: 408 });

      // 22%以上でも強い逆フリック (-0.45 px/ms) なら復帰
      expect(
        evaluateSlideRelease({
          rawDeltaX: 120,
          velocityPxPerMs: -0.45,
          viewportWidth: 400,
          readingDirection: "rtl",
          canNavigatePrev: true,
          canNavigateNext: true,
        }),
      ).toEqual({ commit: false, action: null, targetOffsetPx: 0 });

      // 22%未満かつ同方向フリック (>=24px かつ >=0.45px/ms) なら確定 (ltr next は dx<0)
      expect(
        evaluateSlideRelease({
          rawDeltaX: -24,
          velocityPxPerMs: -0.45,
          viewportWidth: 400,
          readingDirection: "ltr",
          canNavigatePrev: true,
          canNavigateNext: true,
        }),
      ).toEqual({ commit: true, action: "next", targetOffsetPx: -408 });

      // 24px未満 (23px) は高速フリックでも確定しない
      expect(
        evaluateSlideRelease({
          rawDeltaX: 23,
          velocityPxPerMs: 1.5,
          viewportWidth: 400,
          readingDirection: "rtl",
          canNavigatePrev: true,
          canNavigateNext: true,
        }),
      ).toEqual({ commit: false, action: null, targetOffsetPx: 0 });

      // 22%未満で速度も閾値未満なら復帰 (rtl prev 方向)
      expect(
        evaluateSlideRelease({
          rawDeltaX: -87,
          velocityPxPerMs: -0.44,
          viewportWidth: 400,
          readingDirection: "rtl",
          canNavigatePrev: true,
          canNavigateNext: true,
        }),
      ).toEqual({ commit: false, action: null, targetOffsetPx: 0 });
    });
  });

  describe("computeRemainingSlideDurationMs", () => {
    it("残距離比例の時間計算・reduced-motion時0ms・不正値/ゼロ距離0msを正しく返すこと (AC-RD-27)", () => {
      expect(
        computeRemainingSlideDurationMs({
          fromOffsetPx: 0,
          toOffsetPx: 408,
          viewportWidth: 400,
        }),
      ).toBe(190);
      expect(
        computeRemainingSlideDurationMs({
          fromOffsetPx: 204,
          toOffsetPx: 408,
          viewportWidth: 400,
        }),
      ).toBe(95);
      expect(
        computeRemainingSlideDurationMs({
          fromOffsetPx: 0,
          toOffsetPx: 408,
          viewportWidth: 400,
          prefersReducedMotion: true,
        }),
      ).toBe(0);
      expect(
        computeRemainingSlideDurationMs({
          fromOffsetPx: 100,
          toOffsetPx: 100,
          viewportWidth: 400,
        }),
      ).toBe(0);
      expect(
        computeRemainingSlideDurationMs({
          fromOffsetPx: 0,
          toOffsetPx: 408,
          viewportWidth: 0,
        }),
      ).toBe(0);
      expect(
        computeRemainingSlideDurationMs({
          fromOffsetPx: Number.NaN,
          toOffsetPx: 408,
          viewportWidth: 400,
        }),
      ).toBe(0);
      expect(
        computeRemainingSlideDurationMs({
          fromOffsetPx: 0,
          toOffsetPx: 408,
          viewportWidth: 400,
          baseDurationMs: 100,
        }),
      ).toBe(100);
      expect(
        computeRemainingSlideDurationMs({
          fromOffsetPx: 0,
          toOffsetPx: 408,
          viewportWidth: 400,
          baseDurationMs: Number.NaN,
        }),
      ).toBe(190);
      expect(
        computeRemainingSlideDurationMs({
          fromOffsetPx: 0,
          toOffsetPx: 408,
          viewportWidth: 400,
          baseDurationMs: 0,
        }),
      ).toBe(0);
      expect(
        computeRemainingSlideDurationMs({
          fromOffsetPx: -50,
          toOffsetPx: 408,
          viewportWidth: 400,
          prefersReducedMotion: false,
          baseDurationMs: -10,
        }),
      ).toBe(0);
      expect(
        computeRemainingSlideDurationMs({
          fromOffsetPx: -50,
          toOffsetPx: 408,
          viewportWidth: 400,
          prefersReducedMotion: false,
        }),
      ).toBe(190);
    });
  });

  describe("interpolateCameraTransform", () => {
    it("進捗0〜1でカメラ変換を補間し正規化不変条件を維持すること (AC-RD-27, AC-RD-28)", () => {
      const from = { zoom: 1, panX: 0, panY: 0, slideOffsetPx: 100 };
      const to = { zoom: 1, panX: 0, panY: 0, slideOffsetPx: 0 };
      expect(interpolateCameraTransform(from, to, Number.NaN)).toEqual(from);
      expect(interpolateCameraTransform(from, to, 0)).toEqual(from);
      expect(interpolateCameraTransform(from, to, 0.5)).toEqual({
        zoom: 1,
        panX: 0,
        panY: 0,
        slideOffsetPx: 50,
      });
      expect(interpolateCameraTransform(from, to, 1)).toEqual(to);
      expect(interpolateCameraTransform(from, to, 1.5)).toEqual(to);

      // ズーム補間中は slideOffsetPx=0 へ正規化
      expect(
        interpolateCameraTransform(
          DEFAULT_CAMERA_TRANSFORM,
          { zoom: 2, panX: -100, panY: 50, slideOffsetPx: 0 },
          0.5,
        ),
      ).toEqual({
        zoom: 1.5,
        panX: -50,
        panY: 25,
        slideOffsetPx: 0,
      });
    });
  });

  describe("computeWheelNextZoom", () => {
    it("Ctrl+Wheel の deltaY 符号に応じて[1.0, 4.0]範囲内で指数スケーリングすること (AC-RD-28)", () => {
      expect(computeWheelNextZoom(2, 0)).toBe(2);
      expect(computeWheelNextZoom(2, Number.NaN)).toBe(2);
      expect(computeWheelNextZoom(Number.NaN, 0)).toBe(1);

      const zoomedIn = computeWheelNextZoom(1, -100);
      expect(zoomedIn).toBeGreaterThan(1);
      expect(zoomedIn).toBeLessThan(4);

      // 同じ +100 戻しで元の倍率へ対称復帰すること
      expect(computeWheelNextZoom(zoomedIn, 100)).toBeCloseTo(1, 6);

      // 上限・下限クランプおよび不正 sensitivity フォールバック
      expect(computeWheelNextZoom(3.8, -500)).toBe(4);
      expect(computeWheelNextZoom(1.1, 500)).toBe(1);
      expect(computeWheelNextZoom(1, -100, Number.NaN)).toBeCloseTo(
        zoomedIn,
        6,
      );
    });
  });

  describe("isWithinDoubleTapThreshold & shouldSnapPinchZoomToOne", () => {
    it("200ms/24px以内の2打目のみダブルタップと判定し、不正値や負時刻差・範囲外を弾くこと (AC-RD-28)", () => {
      const first = { x: 100, y: 200, timeMs: 1000 };
      expect(
        isWithinDoubleTapThreshold(first, { x: 124, y: 200, timeMs: 1200 }),
      ).toBe(true);
      expect(
        isWithinDoubleTapThreshold(first, { x: 114, y: 219, timeMs: 1150 }),
      ).toBe(true);
      expect(
        isWithinDoubleTapThreshold(first, { x: 125, y: 200, timeMs: 1100 }),
      ).toBe(false);
      expect(
        isWithinDoubleTapThreshold(first, { x: 100, y: 200, timeMs: 1201 }),
      ).toBe(false);
      expect(
        isWithinDoubleTapThreshold(first, { x: 100, y: 200, timeMs: 999 }),
      ).toBe(false);
      expect(
        isWithinDoubleTapThreshold(
          { x: Number.NaN, y: 200, timeMs: 1000 },
          { x: 100, y: 200, timeMs: 1100 },
        ),
      ).toBe(false);
      expect(
        isWithinDoubleTapThreshold(first, {
          x: 100,
          y: Number.POSITIVE_INFINITY,
          timeMs: 1100,
        }),
      ).toBe(false);
    });

    it("ピンチ終了時zoom<1.05または非有限値のみ1.0xスナップ対象と判定すること (AC-RD-28)", () => {
      expect(shouldSnapPinchZoomToOne(1)).toBe(true);
      expect(shouldSnapPinchZoomToOne(1.049)).toBe(true);
      expect(shouldSnapPinchZoomToOne(1.05)).toBe(false);
      expect(shouldSnapPinchZoomToOne(2.2)).toBe(false);
      expect(shouldSnapPinchZoomToOne(Number.NaN)).toBe(true);
    });
  });
});
