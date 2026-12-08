import { describe, expect, it } from "vitest";
import { ENGINE_BUDGETS } from "../constants";
import { ZERO_CROP_INSETS, analyzePageCropMetrics } from "./autoCropAnalyzer";

interface RgbaColor {
  readonly r: number;
  readonly g: number;
  readonly b: number;
  readonly a?: number;
}

function createSolidRgba(
  width: number,
  height: number,
  color: RgbaColor,
): Uint8ClampedArray {
  const buf = new Uint8ClampedArray(width * height * 4);
  const alpha = color.a ?? 255;
  for (let i = 0; i < width * height; i += 1) {
    const offset = i * 4;
    buf[offset] = color.r;
    buf[offset + 1] = color.g;
    buf[offset + 2] = color.b;
    buf[offset + 3] = alpha;
  }
  return buf;
}

function fillRect(
  buf: Uint8ClampedArray,
  width: number,
  height: number,
  x0: number,
  y0: number,
  w: number,
  h: number,
  color: RgbaColor,
): void {
  const alpha = color.a ?? 255;
  const xEnd = Math.min(width, x0 + w);
  const yEnd = Math.min(height, y0 + h);
  for (let y = Math.max(0, y0); y < yEnd; y += 1) {
    for (let x = Math.max(0, x0); x < xEnd; x += 1) {
      const offset = (y * width + x) * 4;
      buf[offset] = color.r;
      buf[offset + 1] = color.g;
      buf[offset + 2] = color.b;
      buf[offset + 3] = alpha;
    }
  }
}

describe("autoCropAnalyzer", () => {
  it("ZERO_CROP_INSETS が全辺0を保持し、不正サイズ・バッファ不足時にゼロメトリクスを返すこと (AC-ENG-17)", () => {
    expect(ZERO_CROP_INSETS).toEqual({
      left: 0,
      right: 0,
      top: 0,
      bottom: 0,
    });

    const validBuf = createSolidRgba(10, 10, { r: 255, g: 255, b: 255 });
    const zeroResult = {
      outer: ZERO_CROP_INSETS,
      darkOnly: ZERO_CROP_INSETS,
    };

    expect(analyzePageCropMetrics(validBuf, 0, 10, 100, 100)).toEqual(
      zeroResult,
    );
    expect(analyzePageCropMetrics(validBuf, 10, -1, 100, 100)).toEqual(
      zeroResult,
    );
    expect(analyzePageCropMetrics(validBuf, 10.5, 10, 100, 100)).toEqual(
      zeroResult,
    );
    expect(analyzePageCropMetrics(validBuf, 10, 10, 0, 100)).toEqual(
      zeroResult,
    );
    expect(analyzePageCropMetrics(validBuf, 10, 10, 100, Number.NaN)).toEqual(
      zeroResult,
    );
    expect(
      analyzePageCropMetrics(validBuf, 10, 10, Number.POSITIVE_INFINITY, 100),
    ).toEqual(zeroResult);
    expect(
      analyzePageCropMetrics(new Uint8ClampedArray(399), 10, 10, 100, 100),
    ).toEqual(zeroResult);
  });

  it("全黒・白紙・透過白紙・単色・余白のみ構成のページで過拡大防止ガードによりゼロ返却すること (AC-ENG-17)", () => {
    const allBlack = createSolidRgba(40, 60, { r: 10, g: 10, b: 10 });
    expect(analyzePageCropMetrics(allBlack, 40, 60, 800, 1200)).toEqual({
      outer: ZERO_CROP_INSETS,
      darkOnly: ZERO_CROP_INSETS,
    });

    const allWhite = createSolidRgba(40, 60, { r: 255, g: 255, b: 255 });
    expect(analyzePageCropMetrics(allWhite, 40, 60, 800, 1200)).toEqual({
      outer: ZERO_CROP_INSETS,
      darkOnly: ZERO_CROP_INSETS,
    });

    const allTransparent = createSolidRgba(40, 60, {
      r: 0,
      g: 0,
      b: 0,
      a: 0,
    });
    expect(analyzePageCropMetrics(allTransparent, 40, 60, 800, 1200)).toEqual({
      outer: ZERO_CROP_INSETS,
      darkOnly: ZERO_CROP_INSETS,
    });

    const solidColor = createSolidRgba(40, 60, { r: 190, g: 80, b: 80 });
    expect(analyzePageCropMetrics(solidColor, 40, 60, 800, 1200)).toEqual({
      outer: ZERO_CROP_INSETS,
      darkOnly: ZERO_CROP_INSETS,
    });

    // 黒帯＋白紙のみで非余白コンテンツが皆無な場合もゼロ返却
    const splitBands = createSolidRgba(40, 60, { r: 255, g: 255, b: 255 });
    fillRect(splitBands, 40, 60, 0, 0, 40, 30, { r: 0, g: 0, b: 0 });
    expect(analyzePageCropMetrics(splitBands, 40, 60, 800, 1200)).toEqual({
      outer: ZERO_CROP_INSETS,
      darkOnly: ZERO_CROP_INSETS,
    });

    // 4辺黒枠内が空の白紙である場合も過拡大せずゼロ返却
    const framedBlank = createSolidRgba(100, 100, { r: 255, g: 255, b: 255 });
    fillRect(framedBlank, 100, 100, 0, 0, 100, 5, { r: 0, g: 0, b: 0 });
    fillRect(framedBlank, 100, 100, 0, 95, 100, 5, { r: 0, g: 0, b: 0 });
    fillRect(framedBlank, 100, 100, 0, 0, 5, 100, { r: 0, g: 0, b: 0 });
    fillRect(framedBlank, 100, 100, 95, 0, 5, 100, { r: 0, g: 0, b: 0 });
    expect(analyzePageCropMetrics(framedBlank, 100, 100, 1000, 1000)).toEqual({
      outer: ZERO_CROP_INSETS,
      darkOnly: ZERO_CROP_INSETS,
    });
  });

  it("暗影(lum<=48 92%以上・a===0白扱い)のみ検知時はdarkOnlyとouterを同一比率で算出しパディング減算しないこと (AC-ENG-17)", () => {
    // 100x100 本文灰色(lum=128)
    const buf = createSolidRgba(100, 100, { r: 128, g: 128, b: 128 });
    // 左辺4列: 100%暗影
    fillRect(buf, 100, 100, 0, 0, 4, 100, { r: 20, g: 20, b: 20 });
    // 右辺20列: 100%暗影 (上限 0.15 でクランプされる)
    fillRect(buf, 100, 100, 80, 0, 20, 100, { r: 0, g: 0, b: 0 });
    // 上辺5行: x=0..71 + x=80..99 = 92pxが暗影(lum=48) + 8px(x=72..79)が灰色 -> 92% >= 92%
    fillRect(buf, 100, 100, 4, 0, 68, 5, { r: 48, g: 48, b: 48 });
    // 6行目: x=0..70 + x=80..99 = 91pxが暗影 + 9px(x=71..79)が灰色 -> 91% < 92% で停止
    fillRect(buf, 100, 100, 4, 5, 67, 1, { r: 48, g: 48, b: 48 });
    // 下辺2列: 透過(a===0, RGB=0,0,0)は白扱いなので暗影にならない
    fillRect(buf, 100, 100, 0, 98, 100, 2, { r: 0, g: 0, b: 0, a: 0 });

    const metrics = analyzePageCropMetrics(buf, 100, 100, 800, 800);
    expect(metrics.darkOnly).toEqual({
      left: 0.04,
      right: ENGINE_BUDGETS.AUTO_CROP_MAX_EDGE_RATIO,
      top: 0.05,
      bottom: 0,
    });
    expect(metrics.outer).toEqual({
      left: 0.04,
      right: ENGINE_BUDGETS.AUTO_CROP_MAX_EDGE_RATIO,
      top: 0.05,
      bottom: 0.015, // 0.02 - 0.005 (透過白余白扱い)
    });
    expect(metrics.leftHalfOuter).toBeUndefined();
    expect(metrics.rightHalfOuter).toBeUndefined();
  });

  it("白/黄ばみ紙余白(lum>=215 && chroma<=32 98%以上)と4辺暗影+余白複合を安全パディング0.005・上限0.15付きで正確に算出し、彩度高ピクセル・外周後の黒枠線を保護すること (AC-ENG-17)", () => {
    // 200x200 ベース: 鮮やかな水色/灰色コンテンツ領域
    const buf = createSolidRgba(200, 200, { r: 200, g: 230, b: 255 }); // lum≈224, chroma=55 > 32 (余白でない)

    // 外周4辺に暗影(6px = 0.03)
    fillRect(buf, 200, 200, 0, 0, 200, 6, { r: 10, g: 10, b: 10 });
    fillRect(buf, 200, 200, 0, 194, 200, 6, { r: 10, g: 10, b: 10 });
    fillRect(buf, 200, 200, 0, 0, 6, 200, { r: 10, g: 10, b: 10 });
    fillRect(buf, 200, 200, 194, 0, 6, 200, { r: 10, g: 10, b: 10 });

    // 暗影の内側に黄ばみ紙余白(lum=235.69>=215, chroma=30<=32)を配置
    // top: 14px (y=6..19), bottom: 40px (y=154..193 -> 合計46px=0.23, 上限0.15), left: 10px (x=6..15), right: 1px (x=193)
    const yellowedPaper = { r: 245, g: 235, b: 215 };
    fillRect(buf, 200, 200, 6, 6, 188, 14, yellowedPaper);
    fillRect(buf, 200, 200, 6, 154, 188, 40, yellowedPaper);
    fillRect(buf, 200, 200, 6, 20, 10, 134, yellowedPaper);
    fillRect(buf, 200, 200, 193, 20, 1, 134, yellowedPaper);

    // top余白の直後(y=20..21)に全幅の黒いコマ枠線があっても、白余白スキャンが黒枠線を越えて削らないこと
    fillRect(buf, 200, 200, 16, 20, 177, 2, { r: 0, g: 0, b: 0 });

    // bottom余白の検証用: 98%以上の閾値テストのため、y=154 に98%黄ばみ+2%暗点(188中3px≒1.6%<2%)は余白扱い
    fillRect(buf, 200, 200, 16, 154, 3, 1, { r: 100, g: 100, b: 100 });

    const metrics = analyzePageCropMetrics(buf, 200, 200, 1000, 1200);

    expect(metrics.darkOnly).toEqual({
      left: 0.03,
      right: 0.03,
      top: 0.03,
      bottom: 0.03,
    });
    expect(metrics.outer.left).toBeCloseTo(0.08 - 0.005, 6);
    // right: dark=6 (0.03), light=1 (0.005) -> 0.035 - 0.005 = 0.03 = darkOnly.right (暗影を再露出させない)
    expect(metrics.outer.right).toBeCloseTo(0.03, 6);
    expect(metrics.outer.top).toBeCloseTo(0.1 - 0.005, 6);
    expect(metrics.outer.bottom).toBe(ENGINE_BUDGETS.AUTO_CROP_MAX_EDGE_RATIO);
  });

  it("横長見開きページ(width/height >= 1.2 && sampleWidth >= 2)でmidX分割のleftHalfOuter/rightHalfOuterを算出し、片側白紙時は該当半面のみゼロガードすること (AC-ENG-17)", () => {
    // 201x100 (original 2010x1000 -> ratio 2.01 >= 1.2), midX = 100 (left: 100px, right: 101px)
    const buf = createSolidRgba(201, 100, { r: 255, g: 255, b: 255 });
    // 左半面は白紙のまま（コンテンツ皆無 -> leftHalfOuter はゼロ保護）
    // 右半面(x=100..200)のみ中央に漫画コマ(x=115..185, y=12..88)を配置
    fillRect(buf, 201, 100, 115, 12, 70, 76, { r: 100, g: 120, b: 140 });

    const metrics = analyzePageCropMetrics(buf, 201, 100, 2010, 1000);
    expect(metrics.leftHalfOuter).toEqual(ZERO_CROP_INSETS);
    expect(metrics.rightHalfOuter).toBeDefined();
    expect(metrics.rightHalfOuter!.left).toBeCloseTo(15 / 101 - 0.005, 6);
    expect(metrics.rightHalfOuter!.right).toBeCloseTo(
      ENGINE_BUDGETS.AUTO_CROP_MAX_EDGE_RATIO,
      6,
    ); // 16/101 = 0.1584 -> 0.1584 - 0.005 = 0.1534 -> clamped 0.15
    expect(metrics.rightHalfOuter!.top).toBeCloseTo(12 / 100 - 0.005, 6);
    expect(metrics.rightHalfOuter!.bottom).toBeCloseTo(12 / 100 - 0.005, 6);

    // sampleWidth === 1 の場合は横長アスペクト比でも half フィールドを付与しない
    const onePxWide = createSolidRgba(1, 10, { r: 120, g: 120, b: 120 });
    const onePxMetrics = analyzePageCropMetrics(onePxWide, 1, 10, 1200, 1000);
    expect(onePxMetrics.leftHalfOuter).toBeUndefined();
    expect(onePxMetrics.rightHalfOuter).toBeUndefined();

    // 98%以上は余白判定・97%以下で停止する境界確認
    const thresholdBuf = createSolidRgba(100, 50, { r: 120, g: 120, b: 120 });
    fillRect(thresholdBuf, 100, 50, 0, 0, 98, 4, { r: 255, g: 255, b: 255 });
    fillRect(thresholdBuf, 100, 50, 0, 4, 97, 1, { r: 255, g: 255, b: 255 });
    const thresholdMetrics = analyzePageCropMetrics(
      thresholdBuf,
      100,
      50,
      800,
      1000,
    );
    expect(thresholdMetrics.outer.top).toBeCloseTo(4 / 50 - 0.005, 6);
  });
});
