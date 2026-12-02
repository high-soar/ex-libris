import { describe, expect, it } from "vitest";
import {
  computeStackTransform,
  evaluateHorizontalSwipeDelta,
  resolveTouchSwipeAxisLock,
  SWIPE_AXIS_LOCK_HORIZONTAL_RATIO,
  SWIPE_AXIS_LOCK_THRESHOLD_PX,
  SWIPE_HORIZONTAL_RATIO,
  SWIPE_MIN_DISTANCE_PX,
} from "./kineticStageMath";

describe("kineticStageMath", () => {
  describe("computeStackTransform", () => {
    it("正面書架（offset=0）は画面幅によらず正面基準値（0deg / opacity:1 / zIndex:20 / brightness(1)）を返すこと (AC-BS-28)", () => {
      const mobile = computeStackTransform(0, false);
      const tablet = computeStackTransform(0, true);

      expect(mobile).toEqual({
        rel: "center",
        transform: "translateX(0%) translateZ(0px) rotateY(0deg)",
        opacity: 1,
        zIndex: 20,
        filter: "brightness(1)",
      });
      expect(tablet).toEqual(mobile);
    });

    it("左右隣接書架（offset=±1）はモバイル幅62%・タブレット幅64%の平行移動と±78deg回転・z=-135pxを返すこと (AC-BS-28)", () => {
      expect(computeStackTransform(-1, false)).toEqual({
        rel: "left",
        transform: "translateX(-62%) translateZ(-135px) rotateY(78deg)",
        opacity: 0.92,
        zIndex: 12,
        filter: "brightness(0.82)",
      });
      expect(computeStackTransform(1, false)).toEqual({
        rel: "right",
        transform: "translateX(62%) translateZ(-135px) rotateY(-78deg)",
        opacity: 0.92,
        zIndex: 12,
        filter: "brightness(0.82)",
      });
      expect(computeStackTransform(-1, true)).toEqual({
        rel: "left",
        transform: "translateX(-64%) translateZ(-135px) rotateY(78deg)",
        opacity: 0.92,
        zIndex: 12,
        filter: "brightness(0.82)",
      });
      expect(computeStackTransform(1, true)).toEqual({
        rel: "right",
        transform: "translateX(64%) translateZ(-135px) rotateY(-78deg)",
        opacity: 0.92,
        zIndex: 12,
        filter: "brightness(0.82)",
      });
    });

    it("遠方書架（|offset|>1）はextra=min(|offset|-1,3)で±84deg・段階的Z奥行き・不透明度下限0を返すこと (AC-BS-28)", () => {
      expect(computeStackTransform(-2, false)).toEqual({
        rel: "far-left",
        transform: "translateX(-76%) translateZ(-220px) rotateY(84deg)",
        opacity: 0.25,
        zIndex: 4,
        filter: "brightness(0.5)",
      });
      expect(computeStackTransform(3, true)).toEqual({
        rel: "far-right",
        transform: "translateX(92%) translateZ(-270px) rotateY(-84deg)",
        opacity: 0.05,
        zIndex: 3,
        filter: "brightness(0.5)",
      });
      // |offset|=4 および |offset|=8 では extra が 3 で上限クランプされ opacity=0・zIndex=2 となること
      expect(computeStackTransform(-4, false)).toEqual({
        rel: "far-left",
        transform: "translateX(-104%) translateZ(-320px) rotateY(84deg)",
        opacity: 0,
        zIndex: 2,
        filter: "brightness(0.5)",
      });
      expect(computeStackTransform(8, true)).toEqual({
        rel: "far-right",
        transform: "translateX(106%) translateZ(-320px) rotateY(-84deg)",
        opacity: 0,
        zIndex: 2,
        filter: "brightness(0.5)",
      });
    });
  });

  describe("evaluateHorizontalSwipeDelta", () => {
    it("定数閾値が48px・水平比率1.4であること (AC-BS-28)", () => {
      expect(SWIPE_MIN_DISTANCE_PX).toBe(48);
      expect(SWIPE_HORIZONTAL_RATIO).toBe(1.4);
    });

    it("左スワイプ（dx<0）で+1、右スワイプ（dx>0）で-1を返すこと (AC-BS-28)", () => {
      expect(evaluateHorizontalSwipeDelta(-49, 0)).toBe(1);
      expect(evaluateHorizontalSwipeDelta(-80, 30)).toBe(1);
      expect(evaluateHorizontalSwipeDelta(49, 0)).toBe(-1);
      expect(evaluateHorizontalSwipeDelta(80, -30)).toBe(-1);
    });

    it("移動距離48px以下・縦優勢・非有限値の場合は0を返すこと (AC-BS-28)", () => {
      // 境界値ちょうど 48px は非成立（> 48）
      expect(evaluateHorizontalSwipeDelta(-48, 0)).toBe(0);
      expect(evaluateHorizontalSwipeDelta(48, 0)).toBe(0);
      // 比率ちょうど 1.4（|dx| = 70, |dy| = 50 -> 70 > 70 は false）は非成立
      expect(evaluateHorizontalSwipeDelta(-70, 50)).toBe(0);
      expect(evaluateHorizontalSwipeDelta(70, -50)).toBe(0);
      // 縦スクロール優勢
      expect(evaluateHorizontalSwipeDelta(-60, 80)).toBe(0);
      // 非有限値
      expect(evaluateHorizontalSwipeDelta(Number.NaN, 0)).toBe(0);
      expect(evaluateHorizontalSwipeDelta(Number.POSITIVE_INFINITY, 0)).toBe(0);
      expect(evaluateHorizontalSwipeDelta(-100, Number.NaN)).toBe(0);
    });
  });

  describe("resolveTouchSwipeAxisLock", () => {
    it("定数閾値が10px・水平比率1.2であること (AC-BS-28)", () => {
      expect(SWIPE_AXIS_LOCK_THRESHOLD_PX).toBe(10);
      expect(SWIPE_AXIS_LOCK_HORIZONTAL_RATIO).toBe(1.2);
    });

    it("移動量10px未満および非有限値はnoneを返すこと (AC-BS-28)", () => {
      expect(resolveTouchSwipeAxisLock(0, 0)).toBe("none");
      expect(resolveTouchSwipeAxisLock(9.9, 0)).toBe("none");
      expect(resolveTouchSwipeAxisLock(-6, 6)).toBe("none");
      expect(resolveTouchSwipeAxisLock(Number.NaN, 0)).toBe("none");
      expect(resolveTouchSwipeAxisLock(0, Number.POSITIVE_INFINITY)).toBe(
        "none",
      );
    });

    it("移動量10px以上で水平優勢（|dx| > |dy| * 1.2）ならhorizontal、それ以外はverticalを返すこと (AC-BS-28)", () => {
      // 水平優勢
      expect(resolveTouchSwipeAxisLock(10, 0)).toBe("horizontal");
      expect(resolveTouchSwipeAxisLock(-12, 8)).toBe("horizontal");
      expect(resolveTouchSwipeAxisLock(13, -10)).toBe("horizontal");
      // 比率ちょうど 1.2（12 > 12 は false）および縦優勢は vertical
      expect(resolveTouchSwipeAxisLock(12, 10)).toBe("vertical");
      expect(resolveTouchSwipeAxisLock(-12, -10)).toBe("vertical");
      expect(resolveTouchSwipeAxisLock(0, 10)).toBe("vertical");
      expect(resolveTouchSwipeAxisLock(4, -15)).toBe("vertical");
    });
  });
});
