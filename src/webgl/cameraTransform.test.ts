import { describe, expect, it } from "vitest";
import {
  DEFAULT_CAMERA_TRANSFORM,
  DOUBLE_TAP_ZOOM,
  FILMSTRIP_GUTTER_MAX_PX,
  FILMSTRIP_GUTTER_RATIO,
  MAX_ZOOM,
  MIN_ZOOM,
  PINCH_SNAP_TO_ONE_THRESHOLD,
  areCameraTransformsEqual,
  clampPanToContentBounds,
  computeFilmstripGutterPx,
  computeFilmstripStridePx,
  computeZoomAroundFocalPoint,
  formatZoomLabel,
  isCameraZoomed,
  isRectVisibleInNdc,
  normalizeCameraTransform,
  transformNdcRectForCamera,
} from "./cameraTransform";
import type { NormalizedContentBounds, ReaderCameraTransform } from "./types";

describe("cameraTransform", () => {
  it("カメラ定数とDEFAULT_CAMERA_TRANSFORMが正本仕様と一致すること (AC-GL-11)", () => {
    expect(MIN_ZOOM).toBe(1);
    expect(MAX_ZOOM).toBe(4);
    expect(DOUBLE_TAP_ZOOM).toBe(2);
    expect(PINCH_SNAP_TO_ONE_THRESHOLD).toBe(1.05);
    expect(FILMSTRIP_GUTTER_RATIO).toBe(0.02);
    expect(FILMSTRIP_GUTTER_MAX_PX).toBe(24);
    expect(DEFAULT_CAMERA_TRANSFORM).toEqual({
      zoom: 1,
      panX: 0,
      panY: 0,
      slideOffsetPx: 0,
    });
  });

  describe("normalizeCameraTransform", () => {
    it("未指定・null・非有限値をデフォルトまたは有限範囲に正規化し、等倍時はpanを0・拡大時はslideOffsetPxを0にする相互排他不変条件を満たすこと (AC-GL-11)", () => {
      expect(normalizeCameraTransform()).toEqual(DEFAULT_CAMERA_TRANSFORM);
      expect(normalizeCameraTransform(null)).toEqual(DEFAULT_CAMERA_TRANSFORM);
      expect(normalizeCameraTransform({ panX: 25 })).toEqual(
        DEFAULT_CAMERA_TRANSFORM,
      );

      // 等倍以下クランプ & panX/panY 強制ゼロ化 & -0 正規化
      const atMin = normalizeCameraTransform({
        zoom: 0.5,
        panX: 120,
        panY: -80,
        slideOffsetPx: -0,
      });
      expect(atMin).toEqual({ zoom: 1, panX: 0, panY: 0, slideOffsetPx: 0 });
      expect(Object.is(atMin.slideOffsetPx, 0)).toBe(true);

      // 非有限 zoom は MIN_ZOOM 扱い & 有限 slideOffsetPx 維持
      expect(
        normalizeCameraTransform({
          zoom: Number.NaN,
          panX: 40,
          panY: 50,
          slideOffsetPx: -125,
        }),
      ).toEqual({
        zoom: 1,
        panX: 0,
        panY: 0,
        slideOffsetPx: -125,
      });

      // 非有限 slideOffsetPx は 0 へフォールバック
      expect(
        normalizeCameraTransform({
          zoom: 1,
          slideOffsetPx: Number.POSITIVE_INFINITY,
        }),
      ).toEqual(DEFAULT_CAMERA_TRANSFORM);

      // 拡大時は上限クランプ・slideOffsetPx 強制ゼロ化・非有限 pan は 0・-0 正規化
      const zoomed = normalizeCameraTransform({
        zoom: 6,
        panX: -0,
        panY: 45,
        slideOffsetPx: 200,
      });
      expect(zoomed).toEqual({ zoom: 4, panX: 0, panY: 45, slideOffsetPx: 0 });
      expect(Object.is(zoomed.panX, 0)).toBe(true);

      expect(
        normalizeCameraTransform({
          zoom: 2.5,
          panX: Number.NaN,
          panY: Number.NEGATIVE_INFINITY,
          slideOffsetPx: 80,
        }),
      ).toEqual({
        zoom: 2.5,
        panX: 0,
        panY: 0,
        slideOffsetPx: 0,
      });
    });
  });

  describe("areCameraTransformsEqual & isCameraZoomed", () => {
    it("全4フィールド一致判定と拡大判定を正確に行うこと (AC-GL-11)", () => {
      const base: ReaderCameraTransform = {
        zoom: 2,
        panX: 10,
        panY: -20,
        slideOffsetPx: 0,
      };
      expect(areCameraTransformsEqual(base, { ...base })).toBe(true);
      expect(areCameraTransformsEqual(base, { ...base, zoom: 2.1 })).toBe(
        false,
      );
      expect(areCameraTransformsEqual(base, { ...base, panX: 11 })).toBe(false);
      expect(areCameraTransformsEqual(base, { ...base, panY: -21 })).toBe(
        false,
      );
      expect(
        areCameraTransformsEqual(
          { zoom: 1, panX: 0, panY: 0, slideOffsetPx: 0 },
          { zoom: 1, panX: 0, panY: 0, slideOffsetPx: 12 },
        ),
      ).toBe(false);

      expect(isCameraZoomed(DEFAULT_CAMERA_TRANSFORM)).toBe(false);
      expect(
        isCameraZoomed({ zoom: 1.01, panX: 0, panY: 0, slideOffsetPx: 0 }),
      ).toBe(true);
    });
  });

  describe("computeFilmstripGutterPx & computeFilmstripStridePx", () => {
    it("正の有限幅ではmin(24, round(W*0.02))ガターとW+ガターのストライドを返し、非正・非有限幅は0を返すこと (AC-GL-11)", () => {
      expect(computeFilmstripGutterPx(0)).toBe(0);
      expect(computeFilmstripGutterPx(-375)).toBe(0);
      expect(computeFilmstripGutterPx(Number.NaN)).toBe(0);
      expect(computeFilmstripGutterPx(Number.POSITIVE_INFINITY)).toBe(0);

      expect(computeFilmstripStridePx(0)).toBe(0);
      expect(computeFilmstripStridePx(-100)).toBe(0);
      expect(computeFilmstripStridePx(Number.NaN)).toBe(0);

      // 375 * 0.02 = 7.5 -> 8px
      expect(computeFilmstripGutterPx(375)).toBe(8);
      expect(computeFilmstripStridePx(375)).toBe(383);

      // 1280 * 0.02 = 25.6 -> capped at 24px
      expect(computeFilmstripGutterPx(1280)).toBe(24);
      expect(computeFilmstripStridePx(1280)).toBe(1304);
    });
  });

  describe("clampPanToContentBounds", () => {
    const portraitBounds: NormalizedContentBounds = {
      xMin: -0.5,
      xMax: 0.5,
      yMin: -1,
      yMax: 1,
    };

    it("等倍・非有限zoom・null境界・非正ビューポートでは{panX:0, panY:0}を返すこと (AC-GL-11)", () => {
      expect(
        clampPanToContentBounds(50, 50, 1, portraitBounds, 400, 600),
      ).toEqual({ panX: 0, panY: 0 });
      expect(
        clampPanToContentBounds(50, 50, Number.NaN, portraitBounds, 400, 600),
      ).toEqual({ panX: 0, panY: 0 });
      expect(clampPanToContentBounds(50, 50, 2, null, 400, 600)).toEqual({
        panX: 0,
        panY: 0,
      });
      expect(
        clampPanToContentBounds(50, 50, 2, portraitBounds, 0, 600),
      ).toEqual({ panX: 0, panY: 0 });
      expect(
        clampPanToContentBounds(50, 50, 2, portraitBounds, 400, -10),
      ).toEqual({ panX: 0, panY: 0 });
      expect(
        clampPanToContentBounds(50, 50, 2, portraitBounds, Number.NaN, 600),
      ).toEqual({ panX: 0, panY: 0 });
    });

    it("コンテンツ拡大後外接矩形が画面内に収まる軸はパン0固定、はみ出す軸は境界端で厳密クランプすること (AC-GL-11)", () => {
      // zoom=1.5: x=[-0.75, 0.75] (画面内なのでpanX=0固定), y=[-1.5, 1.5] -> ndcY [-0.5, 0.5] -> ±150px
      expect(
        clampPanToContentBounds(100, 500, 1.5, portraitBounds, 400, 600),
      ).toEqual({ panX: 0, panY: 150 });
      expect(
        clampPanToContentBounds(-100, -500, 1.5, portraitBounds, 400, 600),
      ).toEqual({ panX: 0, panY: -150 });

      // zoom=2.0 on [-0.8, 0.8] x [-0.8, 0.8], 400x600 -> x/yとも [-1.6, 1.6] -> maxNdc=0.6 -> panX=±120, panY=±180
      const insetBounds: NormalizedContentBounds = {
        xMin: -0.8,
        xMax: 0.8,
        yMin: -0.8,
        yMax: 0.8,
      };
      expect(
        clampPanToContentBounds(40, -60, 2, insetBounds, 400, 600),
      ).toEqual({ panX: 40, panY: -60 });
      const clampedInset = clampPanToContentBounds(
        999,
        -999,
        2,
        insetBounds,
        400,
        600,
      );
      expect(clampedInset.panX).toBeCloseTo(120, 6);
      expect(clampedInset.panY).toBeCloseTo(-180, 6);

      // 片側半画面見開き [-0.8, 0] at zoom=2 -> x=[-1.6, 0] -> minPanNdcX=0, maxPanNdcX=+0.6 -> panX in [0, 120]
      const halfBounds: NormalizedContentBounds = {
        xMin: -0.8,
        xMax: 0,
        yMin: -1,
        yMax: 1,
      };
      expect(clampPanToContentBounds(-80, 0, 2, halfBounds, 400, 600)).toEqual({
        panX: 0,
        panY: 0,
      });
      const clampedHalf = clampPanToContentBounds(
        200,
        0,
        2,
        halfBounds,
        400,
        600,
      );
      expect(clampedHalf.panX).toBeCloseTo(120, 6);
      expect(clampedHalf.panY).toBe(0);

      // 非有限 panX / panY 入力および -0 の正規化
      const nonFiniteRes = clampPanToContentBounds(
        Number.NaN,
        Number.POSITIVE_INFINITY,
        2,
        insetBounds,
        400,
        600,
      );
      expect(nonFiniteRes).toEqual({ panX: 0, panY: 0 });
      expect(Object.is(nonFiniteRes.panX, 0)).toBe(true);
      expect(Object.is(nonFiniteRes.panY, 0)).toBe(true);
    });
  });

  describe("computeZoomAroundFocalPoint", () => {
    const fullBounds: NormalizedContentBounds = {
      xMin: -1,
      xMax: 1,
      yMin: -1,
      yMax: 1,
    };

    it("等倍以下または非有限nextZoom時はDEFAULT_CAMERA_TRANSFORMを返し、非正ビューポートではpan=0で倍率のみ反映すること (AC-GL-11)", () => {
      expect(
        computeZoomAroundFocalPoint({
          current: { zoom: 2, panX: 30, panY: 40, slideOffsetPx: 0 },
          nextZoom: 1,
          focalX: 200,
          focalY: 300,
          viewportWidth: 400,
          viewportHeight: 600,
          contentBounds: fullBounds,
        }),
      ).toEqual(DEFAULT_CAMERA_TRANSFORM);

      expect(
        computeZoomAroundFocalPoint({
          current: DEFAULT_CAMERA_TRANSFORM,
          nextZoom: Number.NaN,
          focalX: 200,
          focalY: 300,
          viewportWidth: 400,
          viewportHeight: 600,
          contentBounds: fullBounds,
        }),
      ).toEqual(DEFAULT_CAMERA_TRANSFORM);

      expect(
        computeZoomAroundFocalPoint({
          current: DEFAULT_CAMERA_TRANSFORM,
          nextZoom: 5,
          focalX: 100,
          focalY: 100,
          viewportWidth: 0,
          viewportHeight: 600,
          contentBounds: fullBounds,
        }),
      ).toEqual({ zoom: 4, panX: 0, panY: 0, slideOffsetPx: 0 });
    });

    it("焦点座標を保持したまま倍率変更・パン境界クランプ・同時ピンチ平行移動を計算できること (AC-GL-11)", () => {
      // 1.0x -> 2.0x 焦点 (300, 450) in 400x600 (center 200, 300) -> pan=(-100, -150)
      const zoomed = computeZoomAroundFocalPoint({
        current: { zoom: 1, panX: 0, panY: 0, slideOffsetPx: 50 },
        nextZoom: 2,
        focalX: 300,
        focalY: 450,
        viewportWidth: 400,
        viewportHeight: 600,
        contentBounds: fullBounds,
      });
      expect(zoomed).toEqual({
        zoom: 2,
        panX: -100,
        panY: -150,
        slideOffsetPx: 0,
      });

      // 連続ズーム (2.0x -> 3.0x) でも焦点 (300, 450) 位置が維持される
      const zoomedMore = computeZoomAroundFocalPoint({
        current: zoomed,
        nextZoom: 3,
        focalX: 300,
        focalY: 450,
        viewportWidth: 400,
        viewportHeight: 600,
        contentBounds: fullBounds,
      });
      expect(zoomedMore).toEqual({
        zoom: 3,
        panX: -200,
        panY: -300,
        slideOffsetPx: 0,
      });

      // 端タップではコンテンツ境界内にクランプされる
      const clampedCorner = computeZoomAroundFocalPoint({
        current: DEFAULT_CAMERA_TRANSFORM,
        nextZoom: 2,
        focalX: 0,
        focalY: 0,
        viewportWidth: 400,
        viewportHeight: 600,
        contentBounds: { xMin: -0.8, xMax: 0.8, yMin: -0.8, yMax: 0.8 },
      });
      expect(clampedCorner.zoom).toBe(2);
      expect(clampedCorner.panX).toBeCloseTo(120, 6);
      expect(clampedCorner.panY).toBeCloseTo(180, 6);
      expect(clampedCorner.slideOffsetPx).toBe(0);

      // targetFocalX/Y による2本指ピンチ中点移動同時追従
      const pinchMoved = computeZoomAroundFocalPoint({
        current: { zoom: 2, panX: 0, panY: 0, slideOffsetPx: 0 },
        nextZoom: 2,
        focalX: 200,
        focalY: 300,
        targetFocalX: 240,
        targetFocalY: 270,
        viewportWidth: 400,
        viewportHeight: 600,
        contentBounds: fullBounds,
      });
      expect(pinchMoved).toEqual({
        zoom: 2,
        panX: 40,
        panY: -30,
        slideOffsetPx: 0,
      });

      // 非有限 focal 入力時はビューポート中央にフォールバックする
      const fallbackFocal = computeZoomAroundFocalPoint({
        current: DEFAULT_CAMERA_TRANSFORM,
        nextZoom: 2,
        focalX: Number.NaN,
        focalY: Number.POSITIVE_INFINITY,
        targetFocalX: Number.NaN,
        targetFocalY: Number.NaN,
        viewportWidth: 400,
        viewportHeight: 600,
        contentBounds: fullBounds,
      });
      expect(fallbackFocal).toEqual({
        zoom: 2,
        panX: 0,
        panY: 0,
        slideOffsetPx: 0,
      });
    });
  });

  describe("transformNdcRectForCamera & isRectVisibleInNdc", () => {
    it("拡大パンおよびフィルムストリップスライド+viewOffsetPxをCSSピクセル基準でNDC変換すること (AC-GL-11)", () => {
      const unitRect = { xMin: -1, xMax: 1, yMin: -1, yMax: 1 };
      expect(
        transformNdcRectForCamera(unitRect, DEFAULT_CAMERA_TRANSFORM, 400, 600),
      ).toEqual(unitRect);

      // ズーム2.0 + panX=50, panY=-30 on 400x600 -> offsetNdcX=+0.25, offsetNdcY=+0.1
      const zoomedRect = transformNdcRectForCamera(
        { xMin: -0.5, xMax: 0.5, yMin: -0.8, yMax: 0.8 },
        { zoom: 2, panX: 50, panY: -30, slideOffsetPx: 0 },
        400,
        600,
      );
      expect(zoomedRect.xMin).toBeCloseTo(-0.75, 6);
      expect(zoomedRect.xMax).toBeCloseTo(1.25, 6);
      expect(zoomedRect.yMin).toBeCloseTo(-1.5, 6);
      expect(zoomedRect.yMax).toBeCloseTo(1.7, 6);

      // フィルムストリップ: slideOffsetPx=100, viewOffsetPx=-408 on 400px -> totalShift=-308px -> -1.54 NDC
      const leftNeighbor = transformNdcRectForCamera(
        unitRect,
        { zoom: 1, panX: 0, panY: 0, slideOffsetPx: 100 },
        400,
        600,
        -408,
      );
      expect(leftNeighbor.xMin).toBeCloseTo(-2.54, 6);
      expect(leftNeighbor.xMax).toBeCloseTo(-0.54, 6);

      // 非正CSSサイズや非有限viewOffsetPxでもNaNを出さないこと & -0正規化
      const safeFallback = transformNdcRectForCamera(
        { xMin: -0, xMax: 0, yMin: -0, yMax: 0 },
        { zoom: 1, panX: 0, panY: 0, slideOffsetPx: 100 },
        0,
        -10,
        Number.NaN,
      );
      expect(safeFallback).toEqual({ xMin: 0, xMax: 0, yMin: 0, yMax: 0 });
      expect(Object.is(safeFallback.xMin, 0)).toBe(true);
    });

    it("NDC範囲[-1, 1]との交差・境界・退化・非有限矩形の可視判定を正確に行うこと (AC-GL-11)", () => {
      expect(
        isRectVisibleInNdc({ xMin: -0.5, xMax: 0.5, yMin: -0.5, yMax: 0.5 }),
      ).toBe(true);
      expect(
        isRectVisibleInNdc({ xMin: -2, xMax: -0.99, yMin: -1, yMax: 1 }),
      ).toBe(true);
      expect(
        isRectVisibleInNdc({ xMin: -2, xMax: -1, yMin: -1, yMax: 1 }),
      ).toBe(false);
      expect(isRectVisibleInNdc({ xMin: 1, xMax: 2, yMin: -1, yMax: 1 })).toBe(
        false,
      );
      expect(
        isRectVisibleInNdc({ xMin: -1, xMax: 1, yMin: -2, yMax: -1 }),
      ).toBe(false);
      expect(isRectVisibleInNdc({ xMin: -1, xMax: 1, yMin: 1, yMax: 2 })).toBe(
        false,
      );
      expect(
        isRectVisibleInNdc({ xMin: 0.5, xMax: 0.5, yMin: -1, yMax: 1 }),
      ).toBe(false);
      expect(
        isRectVisibleInNdc({ xMin: -1, xMax: 1, yMin: 0.5, yMax: 0.2 }),
      ).toBe(false);
      expect(
        isRectVisibleInNdc({
          xMin: Number.NaN,
          xMax: 1,
          yMin: -1,
          yMax: 1,
        }),
      ).toBe(false);
    });
  });

  describe("formatZoomLabel", () => {
    it("ズーム倍率を[1.0, 4.0]にクランプして小数1桁の倍率ラベルへ整形すること (AC-GL-11)", () => {
      expect(formatZoomLabel(1)).toBe("1.0×");
      expect(formatZoomLabel(2)).toBe("2.0×");
      expect(formatZoomLabel(2.34)).toBe("2.3×");
      expect(formatZoomLabel(0.5)).toBe("1.0×");
      expect(formatZoomLabel(5.5)).toBe("4.0×");
      expect(formatZoomLabel(Number.NaN)).toBe("1.0×");
    });
  });
});
