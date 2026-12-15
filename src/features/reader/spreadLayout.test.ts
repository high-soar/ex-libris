import { describe, expect, it } from "vitest";
import type { PageDimensions } from "../../webgl/types";
import {
  buildSpreadNeighborTargets,
  buildSpreadPrefetchTargets,
  buildSpreadProtectedWindow,
  canNavigateNextPage,
  canNavigatePrevPage,
  computeAdjacentViewportSlots,
  computeConfirmedMaxDisplayedPageIndex,
  computeNextReaderNavigation,
  computePrevReaderNavigation,
  computePreviousAnchorIndex,
  computeShiftedAnchorOnOffsetToggle,
  computeViewportSlotLayout,
  formatPageIndicator,
  getCandidateFetchPages,
  isLandscapeDimensions,
  isSplitActiveForPage,
  isSplitSpreadEligible,
  resolveDirectionActionForKey,
  resolveDirectionActionForSwipe,
  resolveDirectionActionForTapRatio,
  resolveEffectiveSpreadMode,
  resolvePendingSplitHalfLanding,
  resolveReadingProgressStatus,
  resolveSplitCropHalf,
  resolveVolumeKeyNavigationAction,
} from "./spreadLayout";

describe("spreadLayout", () => {
  describe("resolveEffectiveSpreadMode", () => {
    it("autoモード時は正の有限寸法で横長ならspread、縦長・正方形・不正寸法ならsingleを返すこと (AC-RD-10)", () => {
      expect(resolveEffectiveSpreadMode("auto", 1280, 800)).toBe("spread");
      expect(resolveEffectiveSpreadMode("auto", 375, 667)).toBe("single");
      expect(resolveEffectiveSpreadMode("auto", 800, 800)).toBe("single");
      expect(resolveEffectiveSpreadMode("auto", 0, 800)).toBe("single");
      expect(resolveEffectiveSpreadMode("auto", 1280, 0)).toBe("single");
      expect(resolveEffectiveSpreadMode("auto", -1280, 800)).toBe("single");
      expect(resolveEffectiveSpreadMode("auto", 1280, -800)).toBe("single");
      expect(resolveEffectiveSpreadMode("auto", Number.NaN, 800)).toBe(
        "single",
      );
      expect(
        resolveEffectiveSpreadMode("auto", Number.POSITIVE_INFINITY, 800),
      ).toBe("single");
      expect(
        resolveEffectiveSpreadMode("auto", 1280, Number.POSITIVE_INFINITY),
      ).toBe("single");
    });

    it("singleおよびspread明示指定時はビューポート寸法に依存せず固定値を返すこと (AC-RD-10)", () => {
      expect(resolveEffectiveSpreadMode("single", 1280, 800)).toBe("single");
      expect(resolveEffectiveSpreadMode("spread", 375, 667)).toBe("spread");
      expect(resolveEffectiveSpreadMode("spread", 0, 0)).toBe("spread");
    });
  });

  describe("isLandscapeDimensions", () => {
    it("正の有限寸法でwidth > heightのときのみtrueを返し、正方形・縦長・不正値・未定義はfalseを返すこと (AC-RD-10)", () => {
      expect(isLandscapeDimensions({ width: 1600, height: 1200 })).toBe(true);
      expect(isLandscapeDimensions({ width: 1200, height: 1200 })).toBe(false);
      expect(isLandscapeDimensions({ width: 800, height: 1200 })).toBe(false);
      expect(isLandscapeDimensions(undefined)).toBe(false);
      expect(isLandscapeDimensions(null)).toBe(false);
      expect(isLandscapeDimensions({ width: 0, height: 1200 })).toBe(false);
      expect(isLandscapeDimensions({ width: 1200, height: 0 })).toBe(false);
      expect(isLandscapeDimensions({ width: -100, height: 100 })).toBe(false);
      expect(isLandscapeDimensions({ width: Number.NaN, height: 100 })).toBe(
        false,
      );
      expect(
        isLandscapeDimensions({
          width: 1200,
          height: Number.POSITIVE_INFINITY,
        }),
      ).toBe(false);
    });
  });

  describe("computeViewportSlotLayout & getCandidateFetchPages", () => {
    it("totalPages<=0時は空配列を返し、単ページ時や境界外インデックスは安全に単一centerスロットを返すこと", () => {
      expect(
        computeViewportSlotLayout({
          currentPageIndex: 0,
          totalPages: 0,
          effectiveSpreadMode: "spread",
          readingDirection: "rtl",
          spreadPageOffset: 0,
        }),
      ).toEqual({ slots: [] });
      expect(
        getCandidateFetchPages({
          currentPageIndex: 0,
          totalPages: 0,
          effectiveSpreadMode: "spread",
          spreadPageOffset: 0,
        }),
      ).toEqual([]);

      expect(
        computeViewportSlotLayout({
          currentPageIndex: 3,
          totalPages: 10,
          effectiveSpreadMode: "single",
          readingDirection: "rtl",
          spreadPageOffset: 0,
        }),
      ).toEqual({ slots: [{ pageIndex: 3, position: "center" }] });

      expect(
        computeViewportSlotLayout({
          currentPageIndex: -2,
          totalPages: 5,
          effectiveSpreadMode: "single",
          readingDirection: "ltr",
          spreadPageOffset: 0,
        }),
      ).toEqual({ slots: [{ pageIndex: 0, position: "center" }] });

      expect(
        computeViewportSlotLayout({
          currentPageIndex: 99,
          totalPages: 5,
          effectiveSpreadMode: "single",
          readingDirection: "ltr",
          spreadPageOffset: 0,
        }),
      ).toEqual({ slots: [{ pageIndex: 4, position: "center" }] });

      expect(
        computeViewportSlotLayout({
          currentPageIndex: Number.NaN,
          totalPages: 5,
          effectiveSpreadMode: "single",
          readingDirection: "rtl",
          spreadPageOffset: 0,
        }),
      ).toEqual({ slots: [{ pageIndex: 0, position: "center" }] });
    });

    it("表紙先頭・自身横長・相方横長・末尾頁では単一centerスロット、通常2頁見開きはrtl/ltrで左右配置を反転すること (AC-RD-10)", () => {
      const dimensions = new Map<number, PageDimensions>([
        [0, { width: 800, height: 1200 }],
        [1, { width: 800, height: 1200 }],
        [2, { width: 800, height: 1200 }],
        [3, { width: 1000, height: 1000 }], // 正方形は縦長扱い
        [4, { width: 1600, height: 1000 }], // 横長スキャン
        [5, { width: 800, height: 1200 }],
        [6, { width: 800, height: 1200 }],
      ]);

      // 1. 表紙先頭 (0 && offset===0) -> 単独中央 & 取得候補 [0]
      expect(
        computeViewportSlotLayout({
          currentPageIndex: 0,
          totalPages: 7,
          effectiveSpreadMode: "spread",
          readingDirection: "rtl",
          spreadPageOffset: 0,
          knownDimensions: dimensions,
        }),
      ).toEqual({ slots: [{ pageIndex: 0, position: "center" }] });
      expect(
        getCandidateFetchPages({
          currentPageIndex: 0,
          totalPages: 7,
          effectiveSpreadMode: "spread",
          spreadPageOffset: 0,
          knownDimensions: dimensions,
        }),
      ).toEqual([0]);

      // 2. 表紙先頭でも offset===1 なら [0, 1] 見開き
      expect(
        computeViewportSlotLayout({
          currentPageIndex: 0,
          totalPages: 7,
          effectiveSpreadMode: "spread",
          readingDirection: "rtl",
          spreadPageOffset: 1,
          knownDimensions: dimensions,
        }),
      ).toEqual({
        slots: [
          { pageIndex: 1, position: "left" },
          { pageIndex: 0, position: "right" },
        ],
      });
      expect(
        getCandidateFetchPages({
          currentPageIndex: 0,
          totalPages: 7,
          effectiveSpreadMode: "spread",
          spreadPageOffset: 1,
          knownDimensions: dimensions,
        }),
      ).toEqual([0, 1]);

      // 3. 通常見開き (rtl: [N+1@left, N@right], ltr: [N@left, N+1@right])
      expect(
        computeViewportSlotLayout({
          currentPageIndex: 1,
          totalPages: 7,
          effectiveSpreadMode: "spread",
          readingDirection: "rtl",
          spreadPageOffset: 0,
          knownDimensions: dimensions,
        }),
      ).toEqual({
        slots: [
          { pageIndex: 2, position: "left" },
          { pageIndex: 1, position: "right" },
        ],
      });
      expect(
        computeViewportSlotLayout({
          currentPageIndex: 1,
          totalPages: 7,
          effectiveSpreadMode: "spread",
          readingDirection: "ltr",
          spreadPageOffset: 0,
          knownDimensions: dimensions,
        }),
      ).toEqual({
        slots: [
          { pageIndex: 1, position: "left" },
          { pageIndex: 2, position: "right" },
        ],
      });

      // 4. 相方 (page 4) が横長なので page 3 (正方形) は単独中央表示
      expect(
        computeViewportSlotLayout({
          currentPageIndex: 3,
          totalPages: 7,
          effectiveSpreadMode: "spread",
          readingDirection: "rtl",
          spreadPageOffset: 0,
          knownDimensions: dimensions,
        }),
      ).toEqual({ slots: [{ pageIndex: 3, position: "center" }] });
      expect(
        getCandidateFetchPages({
          currentPageIndex: 3,
          totalPages: 7,
          effectiveSpreadMode: "spread",
          spreadPageOffset: 0,
          knownDimensions: dimensions,
        }),
      ).toEqual([3]);

      // 5. 自身 (page 4) が横長なので単独中央表示
      expect(
        computeViewportSlotLayout({
          currentPageIndex: 4,
          totalPages: 7,
          effectiveSpreadMode: "spread",
          readingDirection: "ltr",
          spreadPageOffset: 0,
          knownDimensions: dimensions,
        }),
      ).toEqual({ slots: [{ pageIndex: 4, position: "center" }] });

      // 6. 後続ページ (page 5-6) は自動的に再ペアリングされる
      expect(
        computeViewportSlotLayout({
          currentPageIndex: 5,
          totalPages: 7,
          effectiveSpreadMode: "spread",
          readingDirection: "rtl",
          spreadPageOffset: 0,
          knownDimensions: dimensions,
        }),
      ).toEqual({
        slots: [
          { pageIndex: 6, position: "left" },
          { pageIndex: 5, position: "right" },
        ],
      });

      // 7. 末尾頁 (page 6) は次頁が存在しないため単独中央表示
      expect(
        computeViewportSlotLayout({
          currentPageIndex: 6,
          totalPages: 7,
          effectiveSpreadMode: "spread",
          readingDirection: "rtl",
          spreadPageOffset: 0,
          knownDimensions: dimensions,
        }),
      ).toEqual({ slots: [{ pageIndex: 6, position: "center" }] });
    });
  });

  describe("buildSpreadProtectedWindow / Neighbor / Prefetch", () => {
    it("L1保護ウィンドウが単枚時最大4枚・見開き時最大5枚(L1_MAX_PAGES)を昇順端基準で構築すること (AC-RD-12)", () => {
      // totalPages<=0 または visiblePages 空時は空配列
      expect(buildSpreadProtectedWindow([], "spread", 10)).toEqual([]);
      expect(buildSpreadProtectedWindow([0], "single", 0)).toEqual([]);

      // 単ページ時: [N-1, N, N+1, N+2] 最大4枚
      expect(buildSpreadProtectedWindow([0], "single", 10)).toEqual([0, 1, 2]);
      expect(buildSpreadProtectedWindow([3], "single", 10)).toEqual([
        2, 3, 4, 5,
      ]);
      expect(buildSpreadProtectedWindow([9], "single", 10)).toEqual([8, 9]);

      // 見開きモードで単独表示（表紙0 / 横長N）時は [N-1, N, N+1, N+2] 最大4枚
      expect(buildSpreadProtectedWindow([0], "spread", 10)).toEqual([0, 1, 2]);
      expect(buildSpreadProtectedWindow([4], "spread", 10)).toEqual([
        3, 4, 5, 6,
      ]);

      // 見開き2頁時（rtl配列順 [2, 1] でも昇順端 first=1, last=2 基準）: [0, 1, 2, 3, 4] 最大5枚
      expect(buildSpreadProtectedWindow([2, 1], "spread", 10)).toEqual([
        0, 1, 2, 3, 4,
      ]);
      expect(buildSpreadProtectedWindow([8, 9], "spread", 10)).toEqual([
        7, 8, 9,
      ]);
    });

    it("近傍ターゲットおよび20件前方+2件後方の先読みターゲットを構築すること (AC-RD-12)", () => {
      expect(buildSpreadNeighborTargets([], "spread", 10)).toEqual([]);
      expect(buildSpreadNeighborTargets([0], "single", 0)).toEqual([]);
      expect(buildSpreadNeighborTargets([3], "single", 10)).toEqual([4, 5, 2]);
      expect(buildSpreadNeighborTargets([0], "spread", 10)).toEqual([1, 2]);
      expect(buildSpreadNeighborTargets([2, 1], "spread", 10)).toEqual([
        3, 4, 0,
      ]);
      expect(buildSpreadNeighborTargets([8, 9], "spread", 10)).toEqual([7]);

      expect(buildSpreadPrefetchTargets([], 10)).toEqual([]);
      expect(buildSpreadPrefetchTargets([0], 0)).toEqual([]);
      expect(buildSpreadPrefetchTargets([2, 1], 30)).toEqual([
        3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22,
        0,
      ]);
      expect(buildSpreadPrefetchTargets([3, 4], 7)).toEqual([5, 6, 2, 1]);
    });
  });

  describe("computePreviousAnchorIndex", () => {
    it("単ページ・先頭ガード(<=1)・通常2頁戻り・表紙/横長画像跨ぎの1頁戻りを決定論的に計算すること (AC-RD-10)", () => {
      expect(computePreviousAnchorIndex(0, "spread", 0)).toBe(0);
      expect(computePreviousAnchorIndex(1, "spread", 0)).toBe(0);
      expect(computePreviousAnchorIndex(1, "spread", 1)).toBe(0);
      expect(computePreviousAnchorIndex(3, "single", 0)).toBe(2);

      const dims = new Map<number, PageDimensions>([
        [3, { width: 1600, height: 1000 }], // 横長
      ]);

      // 通常見開き: 3 -> 1, 5 -> 3 (4・3の判定: 3が横長なら4)
      expect(computePreviousAnchorIndex(3, "spread", 0)).toBe(1);
      // offset=0 で index=2 から戻る場合は prev2=0 が表紙単独のため prev1=1 へ
      expect(computePreviousAnchorIndex(2, "spread", 0)).toBe(1);
      // offset=1 で index=2 から戻る場合は 0-1 ペアがあるため 0 へ
      expect(computePreviousAnchorIndex(2, "spread", 1)).toBe(0);
      // prev1 (page 3) が横長なら 4 -> 3
      expect(computePreviousAnchorIndex(4, "spread", 0, dims)).toBe(3);
      // prev2 (page 3) が横長なら 5 -> 4
      expect(computePreviousAnchorIndex(5, "spread", 0, dims)).toBe(4);
    });
  });

  describe("computeShiftedAnchorOnOffsetToggle", () => {
    it("1ページずらし切替時の境界・可逆シフト・1頁目3頁以上特例を厳密計算すること (AC-RD-10)", () => {
      // 0〜1ページ本・表紙0ページ目
      expect(computeShiftedAnchorOnOffsetToggle(0, 1, 0)).toBe(0);
      expect(computeShiftedAnchorOnOffsetToggle(0, 1, 1)).toBe(0);
      expect(computeShiftedAnchorOnOffsetToggle(0, 1, 10)).toBe(0);
      expect(computeShiftedAnchorOnOffsetToggle(0, 0, 10)).toBe(0);

      // nextOffset === 1: 原則 +1、最終頁のみ -1
      expect(computeShiftedAnchorOnOffsetToggle(1, 1, 5)).toBe(2);
      expect(computeShiftedAnchorOnOffsetToggle(3, 1, 5)).toBe(4);
      expect(computeShiftedAnchorOnOffsetToggle(4, 1, 5)).toBe(3);
      expect(computeShiftedAnchorOnOffsetToggle(1, 1, 2)).toBe(0);

      // nextOffset === 0: 原則 -1、currentPageIndex===1 は3頁以上なら2・2頁本なら0
      expect(computeShiftedAnchorOnOffsetToggle(2, 0, 5)).toBe(1);
      expect(computeShiftedAnchorOnOffsetToggle(4, 0, 5)).toBe(3);
      expect(computeShiftedAnchorOnOffsetToggle(1, 0, 5)).toBe(2);
      expect(computeShiftedAnchorOnOffsetToggle(1, 0, 2)).toBe(0);

      // 境界外クランプ安全性
      expect(computeShiftedAnchorOnOffsetToggle(99, 1, 5)).toBe(3);
    });
  });

  describe("formatPageIndicator", () => {
    it("単頁・見開き(rtl/ltr双方昇順)・0頁・未ロードフォールバックの表記を整形すること (AC-RD-04)", () => {
      expect(formatPageIndicator([], 0)).toBe("0 / 0");
      expect(formatPageIndicator([], 24)).toBe("1 / 24");
      expect(formatPageIndicator([], 24, 5)).toBe("6 / 24");
      expect(
        formatPageIndicator([{ pageIndex: 0, position: "center" }], 24),
      ).toBe("1 / 24");
      // rtl スロット順でも昇順 "2-3 / 24"
      expect(
        formatPageIndicator(
          [
            { pageIndex: 2, position: "left" },
            { pageIndex: 1, position: "right" },
          ],
          24,
        ),
      ).toBe("2-3 / 24");
      // ltr スロット順でも昇順 "2-3 / 24"
      expect(
        formatPageIndicator(
          [
            { pageIndex: 1, position: "left" },
            { pageIndex: 2, position: "right" },
          ],
          24,
        ),
      ).toBe("2-3 / 24");
      // 同一ページ番号の重複スロットは単表記
      expect(
        formatPageIndicator(
          [
            { pageIndex: 4, position: "left" },
            { pageIndex: 4, position: "right" },
          ],
          24,
        ),
      ).toBe("5 / 24");
    });
  });

  describe("rtl/ltr 入力判定関数群", () => {
    it("タップ位置比率をrtl/ltrに応じて次頁・前頁・HUD切替へ判定すること (AC-RD-03)", () => {
      // rtl: 左30%次、中央40%HUD、右30%前
      expect(resolveDirectionActionForTapRatio(0, "rtl")).toBe("next");
      expect(resolveDirectionActionForTapRatio(0.29, "rtl")).toBe("next");
      expect(resolveDirectionActionForTapRatio(0.3, "rtl")).toBe("toggle-hud");
      expect(resolveDirectionActionForTapRatio(0.5, "rtl")).toBe("toggle-hud");
      expect(resolveDirectionActionForTapRatio(0.7, "rtl")).toBe("toggle-hud");
      expect(resolveDirectionActionForTapRatio(0.71, "rtl")).toBe("prev");
      expect(resolveDirectionActionForTapRatio(1, "rtl")).toBe("prev");

      // ltr: 左30%前、中央40%HUD、右30%次
      expect(resolveDirectionActionForTapRatio(0.1, "ltr")).toBe("prev");
      expect(resolveDirectionActionForTapRatio(0.5, "ltr")).toBe("toggle-hud");
      expect(resolveDirectionActionForTapRatio(0.9, "ltr")).toBe("next");

      // 非有限比率は安全に HUD 切替
      expect(resolveDirectionActionForTapRatio(Number.NaN, "rtl")).toBe(
        "toggle-hud",
      );
    });

    it("横スワイプをrtl/ltrに応じて判定し閾値未満・縦移動優位・非有限値を無効化すること (AC-RD-03)", () => {
      expect(resolveDirectionActionForSwipe(40, 0, "rtl")).toBe("next");
      expect(resolveDirectionActionForSwipe(-40, 10, "rtl")).toBe("prev");
      expect(resolveDirectionActionForSwipe(-40, 0, "ltr")).toBe("next");
      expect(resolveDirectionActionForSwipe(40, -10, "ltr")).toBe("prev");

      expect(resolveDirectionActionForSwipe(39, 0, "rtl")).toBeNull();
      expect(resolveDirectionActionForSwipe(50, 50, "rtl")).toBeNull();
      expect(resolveDirectionActionForSwipe(50, -60, "ltr")).toBeNull();
      expect(resolveDirectionActionForSwipe(Number.NaN, 0, "rtl")).toBeNull();
      expect(resolveDirectionActionForSwipe(50, Number.NaN, "ltr")).toBeNull();
    });

    it("キーボード入力をrtl/ltrに応じて次頁・前頁・終了・無関係キーへ判定すること (AC-RD-03)", () => {
      expect(resolveDirectionActionForKey("ArrowLeft", "rtl")).toBe("next");
      expect(resolveDirectionActionForKey("ArrowRight", "rtl")).toBe("prev");
      expect(resolveDirectionActionForKey("ArrowLeft", "ltr")).toBe("prev");
      expect(resolveDirectionActionForKey("ArrowRight", "ltr")).toBe("next");
      expect(resolveDirectionActionForKey("Escape", "rtl")).toBe("close");
      expect(resolveDirectionActionForKey("Escape", "ltr")).toBe("close");
      expect(resolveDirectionActionForKey("Enter", "rtl")).toBeNull();
    });

    it("Android音量ボタン入力をoff/standard/invertedに応じて次頁・前頁・無効へ判定すること (AC-RD-31)", () => {
      expect(resolveVolumeKeyNavigationAction("up", "off")).toBeNull();
      expect(resolveVolumeKeyNavigationAction("down", "off")).toBeNull();

      expect(resolveVolumeKeyNavigationAction("down", "standard")).toBe("next");
      expect(resolveVolumeKeyNavigationAction("up", "standard")).toBe("prev");

      expect(resolveVolumeKeyNavigationAction("up", "inverted")).toBe("next");
      expect(resolveVolumeKeyNavigationAction("down", "inverted")).toBe("prev");
    });
  });

  describe("半裁判定と cropHalf 解決", () => {
    it("isSplitSpreadEligible はアスペクト比1.2以上かつ正の有限寸法のみ true を返すこと (AC-RD-22)", () => {
      expect(isSplitSpreadEligible(undefined)).toBe(false);
      expect(isSplitSpreadEligible(null)).toBe(false);
      expect(isSplitSpreadEligible({ width: 0, height: 1000 })).toBe(false);
      expect(isSplitSpreadEligible({ width: 1200, height: 0 })).toBe(false);
      expect(isSplitSpreadEligible({ width: Number.NaN, height: 1000 })).toBe(
        false,
      );
      expect(
        isSplitSpreadEligible({
          width: Number.POSITIVE_INFINITY,
          height: 1000,
        }),
      ).toBe(false);
      expect(isSplitSpreadEligible({ width: 800, height: 1200 })).toBe(false);
      expect(isSplitSpreadEligible({ width: 1000, height: 1000 })).toBe(false);
      expect(isSplitSpreadEligible({ width: 1199, height: 1000 })).toBe(false);
      expect(isSplitSpreadEligible({ width: 1200, height: 1000 })).toBe(true);
      expect(isSplitSpreadEligible({ width: 1600, height: 1000 })).toBe(true);
    });

    it("resolveSplitCropHalf は読み方向とステップに応じて right/left を正しく返すこと (AC-RD-22)", () => {
      expect(resolveSplitCropHalf("rtl", 0)).toBe("right");
      expect(resolveSplitCropHalf("rtl", 1)).toBe("left");
      expect(resolveSplitCropHalf("ltr", 0)).toBe("left");
      expect(resolveSplitCropHalf("ltr", 1)).toBe("right");
    });
  });

  describe("半裁・一時見開きレイアウトとウィンドウ計算", () => {
    it("単ページ+半裁ON時は横長ページの1/2・2/2へ cropHalf を付与し縦長や見開きモードでは付与しないこと (AC-RD-22)", () => {
      const dims = new Map<number, PageDimensions>([
        [4, { width: 1200, height: 1000 }],
        [5, { width: 800, height: 1200 }],
      ]);

      expect(
        getCandidateFetchPages({
          currentPageIndex: 4,
          totalPages: 10,
          effectiveSpreadMode: "single",
          spreadPageOffset: 0,
          knownDimensions: dims,
          splitSpreadPages: true,
        }),
      ).toEqual([4]);

      expect(
        computeViewportSlotLayout({
          currentPageIndex: 4,
          totalPages: 10,
          effectiveSpreadMode: "single",
          readingDirection: "rtl",
          spreadPageOffset: 0,
          knownDimensions: dims,
          splitSpreadPages: true,
          splitHalfStep: 0,
        }),
      ).toEqual({
        slots: [{ pageIndex: 4, position: "center", cropHalf: "right" }],
      });

      expect(
        computeViewportSlotLayout({
          currentPageIndex: 4,
          totalPages: 10,
          effectiveSpreadMode: "single",
          readingDirection: "rtl",
          spreadPageOffset: 0,
          knownDimensions: dims,
          splitSpreadPages: true,
          splitHalfStep: 1,
        }),
      ).toEqual({
        slots: [{ pageIndex: 4, position: "center", cropHalf: "left" }],
      });

      expect(
        computeViewportSlotLayout({
          currentPageIndex: 4,
          totalPages: 10,
          effectiveSpreadMode: "single",
          readingDirection: "ltr",
          spreadPageOffset: 0,
          knownDimensions: dims,
          splitSpreadPages: true,
        }),
      ).toEqual({
        slots: [{ pageIndex: 4, position: "center", cropHalf: "left" }],
      });

      expect(
        computeViewportSlotLayout({
          currentPageIndex: 5,
          totalPages: 10,
          effectiveSpreadMode: "single",
          readingDirection: "rtl",
          spreadPageOffset: 0,
          knownDimensions: dims,
          splitSpreadPages: true,
          splitHalfStep: 0,
        }),
      ).toEqual({
        slots: [{ pageIndex: 5, position: "center" }],
      });

      expect(
        computeViewportSlotLayout({
          currentPageIndex: 4,
          totalPages: 10,
          effectiveSpreadMode: "spread",
          readingDirection: "rtl",
          spreadPageOffset: 0,
          knownDimensions: dims,
          splitSpreadPages: true,
          splitHalfStep: 0,
        }),
      ).toEqual({
        slots: [{ pageIndex: 4, position: "center" }],
      });
    });

    it("単ページ+一時見開きON時は表紙単独強制なしで2頁組版し最終頁・横長頁では単一表示+半裁一時解除(full)を行うこと (AC-RD-23)", () => {
      const dims = new Map<number, PageDimensions>([
        [0, { width: 800, height: 1200 }],
        [1, { width: 800, height: 1200 }],
        [4, { width: 1600, height: 1000 }],
        [5, { width: 800, height: 1200 }],
        [6, { width: 1600, height: 1000 }],
        [9, { width: 800, height: 1200 }],
      ]);

      expect(
        getCandidateFetchPages({
          currentPageIndex: 0,
          totalPages: 10,
          effectiveSpreadMode: "single",
          spreadPageOffset: 0,
          knownDimensions: dims,
          isTempSpreadActive: true,
        }),
      ).toEqual([0, 1]);

      expect(
        computeViewportSlotLayout({
          currentPageIndex: 0,
          totalPages: 10,
          effectiveSpreadMode: "single",
          readingDirection: "rtl",
          spreadPageOffset: 0,
          knownDimensions: dims,
          isTempSpreadActive: true,
        }),
      ).toEqual({
        slots: [
          { pageIndex: 1, position: "left" },
          { pageIndex: 0, position: "right" },
        ],
      });

      expect(
        computeViewportSlotLayout({
          currentPageIndex: 0,
          totalPages: 10,
          effectiveSpreadMode: "single",
          readingDirection: "ltr",
          spreadPageOffset: 0,
          knownDimensions: dims,
          isTempSpreadActive: true,
        }),
      ).toEqual({
        slots: [
          { pageIndex: 0, position: "left" },
          { pageIndex: 1, position: "right" },
        ],
      });

      // 横長単頁 + 半裁ON中に一時見開きON -> 半裁を一時解除して cropHalf: "full"
      expect(
        computeViewportSlotLayout({
          currentPageIndex: 4,
          totalPages: 10,
          effectiveSpreadMode: "single",
          readingDirection: "rtl",
          spreadPageOffset: 0,
          knownDimensions: dims,
          isTempSpreadActive: true,
          splitSpreadPages: true,
          splitHalfStep: 1,
        }),
      ).toEqual({
        slots: [{ pageIndex: 4, position: "center", cropHalf: "full" }],
      });

      // 半裁OFF時は横長単頁一時見開きでも cropHalf なし
      expect(
        computeViewportSlotLayout({
          currentPageIndex: 4,
          totalPages: 10,
          effectiveSpreadMode: "single",
          readingDirection: "rtl",
          spreadPageOffset: 0,
          knownDimensions: dims,
          isTempSpreadActive: true,
          splitSpreadPages: false,
        }),
      ).toEqual({
        slots: [{ pageIndex: 4, position: "center" }],
      });

      // 次頁(6)が横長なら [5] 単頁表示
      expect(
        getCandidateFetchPages({
          currentPageIndex: 5,
          totalPages: 10,
          effectiveSpreadMode: "single",
          spreadPageOffset: 0,
          knownDimensions: dims,
          isTempSpreadActive: true,
        }),
      ).toEqual([5]);

      // 最終頁(9)は単頁表示
      expect(
        computeViewportSlotLayout({
          currentPageIndex: 9,
          totalPages: 10,
          effectiveSpreadMode: "single",
          readingDirection: "rtl",
          spreadPageOffset: 0,
          knownDimensions: dims,
          isTempSpreadActive: true,
        }),
      ).toEqual({
        slots: [{ pageIndex: 9, position: "center" }],
      });
    });

    it("一時見開き中の保護ウィンドウ・近傍先読み・オフセット切替・インジケータ表示を正しく計算すること (AC-RD-22, AC-RD-23)", () => {
      expect(buildSpreadProtectedWindow([4, 5], "single", 10, true)).toEqual([
        3, 4, 5, 6, 7,
      ]);
      expect(buildSpreadProtectedWindow([4], "single", 10, true)).toEqual([
        3, 4, 5, 6,
      ]);
      expect(buildSpreadNeighborTargets([4, 5], "single", 10, true)).toEqual([
        6, 7, 3,
      ]);

      expect(computeShiftedAnchorOnOffsetToggle(0, 1, 5, true)).toBe(1);
      expect(computeShiftedAnchorOnOffsetToggle(1, 0, 5, true)).toBe(0);
      expect(computeShiftedAnchorOnOffsetToggle(2, 0, 5, true)).toBe(1);
      const anchorAfterOffsetOne = computeShiftedAnchorOnOffsetToggle(
        0,
        1,
        3,
        true,
      );
      expect(anchorAfterOffsetOne).toBe(1);
      expect(
        computeShiftedAnchorOnOffsetToggle(anchorAfterOffsetOne, 0, 3, true),
      ).toBe(0);
      expect(computeShiftedAnchorOnOffsetToggle(0, 1, 2, true)).toBe(0);
      expect(computeShiftedAnchorOnOffsetToggle(0, 0, 5, true)).toBe(0);
      expect(computeShiftedAnchorOnOffsetToggle(0, 1, 5, false)).toBe(0);
      expect(computeShiftedAnchorOnOffsetToggle(1, 0, 5, false)).toBe(2);
      expect(computeShiftedAnchorOnOffsetToggle(2, 1, 10, true)).toBe(3);

      expect(
        formatPageIndicator(
          [{ pageIndex: 4, position: "center", cropHalf: "right" }],
          120,
          undefined,
          0,
        ),
      ).toBe("5 (1/2) / 120");
      expect(
        formatPageIndicator(
          [{ pageIndex: 4, position: "center", cropHalf: "left" }],
          120,
          undefined,
          1,
        ),
      ).toBe("5 (2/2) / 120");
      expect(
        formatPageIndicator(
          [{ pageIndex: 4, position: "center", cropHalf: "left" }],
          120,
        ),
      ).toBe("5 (1/2) / 120");
      expect(
        formatPageIndicator(
          [{ pageIndex: 4, position: "center", cropHalf: "full" }],
          120,
          undefined,
          1,
        ),
      ).toBe("5 / 120");
    });

    it("2D固定タップ領域が単ページ中央下部(y>0.7)で toggle-temp-spread を返し見開き時は toggle-hud を返すこと (AC-RD-23)", () => {
      expect(
        resolveDirectionActionForTapRatio(0.5, "rtl", 0.71, "single"),
      ).toBe("toggle-temp-spread");
      expect(
        resolveDirectionActionForTapRatio(0.3, "ltr", 0.85, "single"),
      ).toBe("toggle-temp-spread");
      expect(
        resolveDirectionActionForTapRatio(0.7, "rtl", 0.85, "single"),
      ).toBe("toggle-temp-spread");
      expect(resolveDirectionActionForTapRatio(0.5, "rtl", 0.7, "single")).toBe(
        "toggle-hud",
      );
      expect(resolveDirectionActionForTapRatio(0.5, "rtl", 0.9, "spread")).toBe(
        "toggle-hud",
      );
      expect(
        resolveDirectionActionForTapRatio(0.5, "rtl", Number.NaN, "single"),
      ).toBe("toggle-hud");
      expect(
        resolveDirectionActionForTapRatio(Number.NaN, "rtl", 0.9, "single"),
      ).toBe("toggle-hud");
      expect(
        resolveDirectionActionForTapRatio(0.25, "rtl", 0.9, "single"),
      ).toBe("next");
      expect(
        resolveDirectionActionForTapRatio(0.75, "rtl", 0.9, "single"),
      ).toBe("prev");
    });
  });

  describe("半裁・一時見開きの前後移動・境界・読了ステータス判定", () => {
    it("isSplitActiveForPage が単ページ+半裁ON+一時見開きOFF+横長頁のみ true を返すこと", () => {
      const dims = new Map<number, PageDimensions>([
        [0, { width: 1400, height: 1000 }],
        [1, { width: 800, height: 1200 }],
      ]);

      expect(
        isSplitActiveForPage({
          pageIndex: 0,
          totalPages: 0,
          effectiveSpreadMode: "single",
          splitSpreadPages: true,
          knownDimensions: dims,
        }),
      ).toBe(false);
      expect(
        isSplitActiveForPage({
          pageIndex: 0,
          totalPages: 2,
          effectiveSpreadMode: "spread",
          splitSpreadPages: true,
          knownDimensions: dims,
        }),
      ).toBe(false);
      expect(
        isSplitActiveForPage({
          pageIndex: 0,
          totalPages: 2,
          effectiveSpreadMode: "single",
          splitSpreadPages: false,
          knownDimensions: dims,
        }),
      ).toBe(false);
      expect(
        isSplitActiveForPage({
          pageIndex: 0,
          totalPages: 2,
          effectiveSpreadMode: "single",
          splitSpreadPages: true,
          isTempSpreadActive: true,
          knownDimensions: dims,
        }),
      ).toBe(false);
      expect(
        isSplitActiveForPage({
          pageIndex: 1,
          totalPages: 2,
          effectiveSpreadMode: "single",
          splitSpreadPages: true,
          knownDimensions: dims,
        }),
      ).toBe(false);
      expect(
        isSplitActiveForPage({
          pageIndex: 0,
          totalPages: 2,
          effectiveSpreadMode: "single",
          splitSpreadPages: true,
          knownDimensions: dims,
        }),
      ).toBe(true);
    });

    it("computeNextReaderNavigation と canNavigateNextPage が半裁 1/2->2/2・最終半裁・一時見開き自動解除を処理すること", () => {
      const dims = new Map<number, PageDimensions>([
        [2, { width: 1500, height: 1000 }],
        [4, { width: 800, height: 1200 }],
        [5, { width: 800, height: 1200 }],
        [8, { width: 800, height: 1200 }],
        [9, { width: 1500, height: 1000 }],
      ]);

      expect(
        canNavigateNextPage({
          currentPageIndex: 0,
          totalPages: 0,
          effectiveSpreadMode: "single",
          spreadPageOffset: 0,
        }),
      ).toBe(false);
      expect(
        computeNextReaderNavigation({
          currentPageIndex: 0,
          totalPages: 0,
          effectiveSpreadMode: "single",
          spreadPageOffset: 0,
        }),
      ).toBeNull();

      // 半裁 1/2 -> 2/2 (通常頁および最終頁でも 2/2 へ進める)
      expect(
        computeNextReaderNavigation({
          currentPageIndex: 2,
          totalPages: 10,
          effectiveSpreadMode: "single",
          spreadPageOffset: 0,
          knownDimensions: dims,
          splitSpreadPages: true,
          splitHalfStep: 0,
        }),
      ).toEqual({
        nextPageIndex: 2,
        nextSplitHalfStep: 1,
        pendingSplitHalfLanding: null,
        nextIsTempSpreadActive: false,
        pushSpreadHistoryPageIndex: null,
      });

      expect(
        canNavigateNextPage({
          currentPageIndex: 9,
          totalPages: 10,
          effectiveSpreadMode: "single",
          spreadPageOffset: 0,
          knownDimensions: dims,
          splitSpreadPages: true,
        }),
      ).toBe(true);
      expect(
        computeNextReaderNavigation({
          currentPageIndex: 9,
          totalPages: 10,
          effectiveSpreadMode: "single",
          spreadPageOffset: 0,
          knownDimensions: dims,
          splitSpreadPages: true,
          splitHalfStep: 0,
        }),
      ).toEqual({
        nextPageIndex: 9,
        nextSplitHalfStep: 1,
        pendingSplitHalfLanding: null,
        nextIsTempSpreadActive: false,
        pushSpreadHistoryPageIndex: null,
      });

      // 最終頁 2/2 では次頁無効
      expect(
        canNavigateNextPage({
          currentPageIndex: 9,
          totalPages: 10,
          effectiveSpreadMode: "single",
          spreadPageOffset: 0,
          knownDimensions: dims,
          splitSpreadPages: true,
          splitHalfStep: 1,
        }),
      ).toBe(false);

      // 半裁 2/2 -> 次頁(3)
      expect(
        computeNextReaderNavigation({
          currentPageIndex: 2,
          totalPages: 10,
          effectiveSpreadMode: "single",
          spreadPageOffset: 0,
          knownDimensions: dims,
          splitSpreadPages: true,
          splitHalfStep: 1,
        }),
      ).toEqual({
        nextPageIndex: 3,
        nextSplitHalfStep: 0,
        pendingSplitHalfLanding: null,
        nextIsTempSpreadActive: false,
        pushSpreadHistoryPageIndex: null,
      });

      // 一時見開き [4, 5] -> 次頁(6) + 一時見開き自動解除
      expect(
        computeNextReaderNavigation({
          currentPageIndex: 4,
          totalPages: 10,
          effectiveSpreadMode: "single",
          spreadPageOffset: 0,
          knownDimensions: dims,
          isTempSpreadActive: true,
        }),
      ).toEqual({
        nextPageIndex: 6,
        nextSplitHalfStep: 0,
        pendingSplitHalfLanding: null,
        nextIsTempSpreadActive: false,
        pushSpreadHistoryPageIndex: null,
      });

      // 一時見開き終端 [8, 9] (9が縦長の場合)
      const portraitEnd = new Map<number, PageDimensions>([
        [8, { width: 800, height: 1200 }],
        [9, { width: 800, height: 1200 }],
      ]);
      expect(
        canNavigateNextPage({
          currentPageIndex: 8,
          totalPages: 10,
          effectiveSpreadMode: "single",
          spreadPageOffset: 0,
          knownDimensions: portraitEnd,
          isTempSpreadActive: true,
        }),
      ).toBe(false);

      // 通常見開きモードでは履歴アンカーを返す
      expect(
        computeNextReaderNavigation({
          currentPageIndex: 4,
          totalPages: 10,
          effectiveSpreadMode: "spread",
          spreadPageOffset: 0,
          knownDimensions: dims,
        }),
      ).toEqual({
        nextPageIndex: 6,
        nextSplitHalfStep: 0,
        pendingSplitHalfLanding: null,
        nextIsTempSpreadActive: false,
        pushSpreadHistoryPageIndex: 4,
      });
    });

    it("computePrevReaderNavigation / canNavigatePrevPage / resolvePendingSplitHalfLanding が半裁2/2->1/2・未知寸法の遅延2/2着地・一時見開き解除を処理すること", () => {
      const dims = new Map<number, PageDimensions>([
        [0, { width: 1500, height: 1000 }],
        [2, { width: 1500, height: 1000 }],
        [3, { width: 800, height: 1200 }],
      ]);

      expect(
        canNavigatePrevPage({
          currentPageIndex: 0,
          totalPages: 0,
          effectiveSpreadMode: "single",
          spreadPageOffset: 0,
        }),
      ).toBe(false);
      expect(
        computePrevReaderNavigation({
          currentPageIndex: 0,
          totalPages: 10,
          effectiveSpreadMode: "single",
          spreadPageOffset: 0,
          knownDimensions: dims,
          splitSpreadPages: true,
        }),
      ).toBeNull();

      // 先頭頁(0)の 2/2 からは 1/2 へ戻れる
      expect(
        canNavigatePrevPage({
          currentPageIndex: 0,
          totalPages: 10,
          effectiveSpreadMode: "single",
          spreadPageOffset: 0,
          knownDimensions: dims,
          splitSpreadPages: true,
          splitHalfStep: 1,
        }),
      ).toBe(true);
      expect(
        computePrevReaderNavigation({
          currentPageIndex: 0,
          totalPages: 10,
          effectiveSpreadMode: "single",
          spreadPageOffset: 0,
          knownDimensions: dims,
          splitSpreadPages: true,
          splitHalfStep: 1,
        }),
      ).toEqual({
        nextPageIndex: 0,
        nextSplitHalfStep: 0,
        pendingSplitHalfLanding: null,
        nextIsTempSpreadActive: false,
        pushSpreadHistoryPageIndex: null,
      });

      // 前頁(2)が確定横長なら 2/2 へ直接着地
      expect(
        computePrevReaderNavigation({
          currentPageIndex: 3,
          totalPages: 10,
          effectiveSpreadMode: "single",
          spreadPageOffset: 0,
          knownDimensions: dims,
          splitSpreadPages: true,
        }),
      ).toEqual({
        nextPageIndex: 2,
        nextSplitHalfStep: 1,
        pendingSplitHalfLanding: null,
        nextIsTempSpreadActive: false,
        pushSpreadHistoryPageIndex: null,
      });

      // 前頁(3)が確定縦長なら step 0
      expect(
        computePrevReaderNavigation({
          currentPageIndex: 4,
          totalPages: 10,
          effectiveSpreadMode: "single",
          spreadPageOffset: 0,
          knownDimensions: dims,
          splitSpreadPages: true,
        }),
      ).toEqual({
        nextPageIndex: 3,
        nextSplitHalfStep: 0,
        pendingSplitHalfLanding: null,
        nextIsTempSpreadActive: false,
        pushSpreadHistoryPageIndex: null,
      });

      // 前頁(1)が未デコードなら pendingSplitHalfLanding: "second" を返す
      expect(
        computePrevReaderNavigation({
          currentPageIndex: 2,
          totalPages: 10,
          effectiveSpreadMode: "single",
          spreadPageOffset: 0,
          knownDimensions: dims,
          splitSpreadPages: true,
          isTempSpreadActive: true,
        }),
      ).toEqual({
        nextPageIndex: 1,
        nextSplitHalfStep: 0,
        pendingSplitHalfLanding: "second",
        nextIsTempSpreadActive: false,
        pushSpreadHistoryPageIndex: null,
      });

      // 半裁OFF時は単純に前頁へ戻る
      expect(
        computePrevReaderNavigation({
          currentPageIndex: 3,
          totalPages: 10,
          effectiveSpreadMode: "single",
          spreadPageOffset: 0,
          knownDimensions: dims,
          splitSpreadPages: false,
        }),
      ).toEqual({
        nextPageIndex: 2,
        nextSplitHalfStep: 0,
        pendingSplitHalfLanding: null,
        nextIsTempSpreadActive: false,
        pushSpreadHistoryPageIndex: null,
      });

      // 見開きモードでは履歴またはフォールバック前頁へ戻る
      expect(
        computePrevReaderNavigation({
          currentPageIndex: 4,
          totalPages: 10,
          effectiveSpreadMode: "spread",
          spreadPageOffset: 0,
          knownDimensions: dims,
          poppedSpreadAnchor: 2,
        }),
      ).toEqual({
        nextPageIndex: 2,
        nextSplitHalfStep: 0,
        pendingSplitHalfLanding: null,
        nextIsTempSpreadActive: false,
        pushSpreadHistoryPageIndex: null,
      });
      expect(
        computePrevReaderNavigation({
          currentPageIndex: 4,
          totalPages: 10,
          effectiveSpreadMode: "spread",
          spreadPageOffset: 0,
          knownDimensions: dims,
        }),
      ).toEqual({
        nextPageIndex: 3,
        nextSplitHalfStep: 0,
        pendingSplitHalfLanding: null,
        nextIsTempSpreadActive: false,
        pushSpreadHistoryPageIndex: null,
      });

      // pendingSplitHalfLanding の遅延解決
      expect(
        resolvePendingSplitHalfLanding({
          pendingSplitHalfLanding: null,
          currentPageIndex: 1,
          totalPages: 10,
          effectiveSpreadMode: "single",
          splitSpreadPages: true,
          knownDimensions: dims,
        }),
      ).toBeNull();
      expect(
        resolvePendingSplitHalfLanding({
          pendingSplitHalfLanding: "second",
          currentPageIndex: 1,
          totalPages: 10,
          effectiveSpreadMode: "single",
          splitSpreadPages: true,
          knownDimensions: dims,
        }),
      ).toBeNull();
      expect(
        resolvePendingSplitHalfLanding({
          pendingSplitHalfLanding: "second",
          currentPageIndex: 2,
          totalPages: 10,
          effectiveSpreadMode: "single",
          splitSpreadPages: true,
          knownDimensions: dims,
        }),
      ).toEqual({ resolvedSplitHalfStep: 1, clearPending: true });
      expect(
        resolvePendingSplitHalfLanding({
          pendingSplitHalfLanding: "second",
          currentPageIndex: 3,
          totalPages: 10,
          effectiveSpreadMode: "single",
          splitSpreadPages: true,
          knownDimensions: dims,
        }),
      ).toEqual({ resolvedSplitHalfStep: 0, clearPending: true });
      expect(
        resolvePendingSplitHalfLanding({
          pendingSplitHalfLanding: "second",
          currentPageIndex: 2,
          totalPages: 10,
          effectiveSpreadMode: "spread",
          splitSpreadPages: true,
          knownDimensions: dims,
        }),
      ).toEqual({ resolvedSplitHalfStep: 0, clearPending: true });
    });

    it("computeConfirmedMaxDisplayedPageIndex と resolveReadingProgressStatus が半裁2/2到達や一時見開き表示完了を正しく判定すること (db-schema §3.3)", () => {
      const portraitPair = new Map<number, PageDimensions>([
        [8, { width: 800, height: 1200 }],
        [9, { width: 800, height: 1200 }],
      ]);
      const wideEnd = new Map<number, PageDimensions>([
        [8, { width: 800, height: 1200 }],
        [9, { width: 1600, height: 1000 }],
      ]);

      expect(
        computeConfirmedMaxDisplayedPageIndex({
          currentPageIndex: 0,
          totalPages: 0,
          effectiveSpreadMode: "single",
          spreadPageOffset: 0,
        }),
      ).toBe(0);
      expect(
        resolveReadingProgressStatus({
          currentPageIndex: 0,
          totalPages: 0,
          effectiveSpreadMode: "single",
          spreadPageOffset: 0,
        }),
      ).toBe("reading");

      // 最終横長頁の 1/2 は reading、2/2 および一時見開き全画面は completed
      expect(
        resolveReadingProgressStatus({
          currentPageIndex: 9,
          totalPages: 10,
          effectiveSpreadMode: "single",
          spreadPageOffset: 0,
          knownDimensions: wideEnd,
          splitSpreadPages: true,
        }),
      ).toBe("reading");
      expect(
        resolveReadingProgressStatus({
          currentPageIndex: 9,
          totalPages: 10,
          effectiveSpreadMode: "single",
          spreadPageOffset: 0,
          knownDimensions: wideEnd,
          splitSpreadPages: true,
          splitHalfStep: 0,
        }),
      ).toBe("reading");
      expect(
        resolveReadingProgressStatus({
          currentPageIndex: 9,
          totalPages: 10,
          effectiveSpreadMode: "single",
          spreadPageOffset: 0,
          knownDimensions: wideEnd,
          splitSpreadPages: true,
          splitHalfStep: 1,
        }),
      ).toBe("completed");
      expect(
        resolveReadingProgressStatus({
          currentPageIndex: 9,
          totalPages: 10,
          effectiveSpreadMode: "single",
          spreadPageOffset: 0,
          knownDimensions: wideEnd,
          splitSpreadPages: true,
          splitHalfStep: 0,
          isTempSpreadActive: true,
        }),
      ).toBe("completed");

      // 一時見開き [8, 9]: 両頁縦長確定なら 9 まで確認済み completed
      expect(
        computeConfirmedMaxDisplayedPageIndex({
          currentPageIndex: 8,
          totalPages: 10,
          effectiveSpreadMode: "single",
          spreadPageOffset: 0,
          knownDimensions: portraitPair,
          isTempSpreadActive: true,
        }),
      ).toBe(9);
      expect(
        resolveReadingProgressStatus({
          currentPageIndex: 8,
          totalPages: 10,
          effectiveSpreadMode: "single",
          spreadPageOffset: 0,
          knownDimensions: portraitPair,
          isTempSpreadActive: true,
        }),
      ).toBe("completed");

      // 次頁(9)が未知・不正・横長なら 8 まで確認 -> reading
      expect(
        computeConfirmedMaxDisplayedPageIndex({
          currentPageIndex: 8,
          totalPages: 10,
          effectiveSpreadMode: "single",
          spreadPageOffset: 0,
          knownDimensions: new Map([[8, { width: 800, height: 1200 }]]),
          isTempSpreadActive: true,
        }),
      ).toBe(8);
      expect(
        computeConfirmedMaxDisplayedPageIndex({
          currentPageIndex: 8,
          totalPages: 10,
          effectiveSpreadMode: "single",
          spreadPageOffset: 0,
          knownDimensions: new Map([
            [8, { width: 0, height: 1200 }],
            [9, { width: 800, height: 1200 }],
          ]),
          isTempSpreadActive: true,
        }),
      ).toBe(8);
      expect(
        computeConfirmedMaxDisplayedPageIndex({
          currentPageIndex: 8,
          totalPages: 10,
          effectiveSpreadMode: "single",
          spreadPageOffset: 0,
          knownDimensions: new Map([
            [8, { width: 800, height: 0 }],
            [9, { width: 800, height: 1200 }],
          ]),
          isTempSpreadActive: true,
        }),
      ).toBe(8);
      expect(
        computeConfirmedMaxDisplayedPageIndex({
          currentPageIndex: 8,
          totalPages: 10,
          effectiveSpreadMode: "single",
          spreadPageOffset: 0,
          knownDimensions: wideEnd,
          isTempSpreadActive: true,
        }),
      ).toBe(8);
      expect(
        resolveReadingProgressStatus({
          currentPageIndex: 8,
          totalPages: 10,
          effectiveSpreadMode: "single",
          spreadPageOffset: 0,
          knownDimensions: wideEnd,
          isTempSpreadActive: true,
        }),
      ).toBe("reading");

      // 通常見開きで offset=0 表紙単独(page 0, total 2)はペア確認しない
      expect(
        computeConfirmedMaxDisplayedPageIndex({
          currentPageIndex: 0,
          totalPages: 2,
          effectiveSpreadMode: "spread",
          spreadPageOffset: 0,
          knownDimensions: new Map([
            [0, { width: 800, height: 1200 }],
            [1, { width: 800, height: 1200 }],
          ]),
        }),
      ).toBe(0);
      expect(
        computeConfirmedMaxDisplayedPageIndex({
          currentPageIndex: 0,
          totalPages: 2,
          effectiveSpreadMode: "spread",
          spreadPageOffset: 1,
          knownDimensions: new Map([
            [0, { width: 800, height: 1200 }],
            [1, { width: 800, height: 1200 }],
          ]),
        }),
      ).toBe(1);
    });
  });

  describe("computeAdjacentViewportSlots", () => {
    it("totalPages<=0時は全スロット空かつ前後遷移不可を返すこと (AC-RD-26)", () => {
      expect(
        computeAdjacentViewportSlots({
          currentPageIndex: 0,
          totalPages: 0,
          effectiveSpreadMode: "single",
          readingDirection: "rtl",
          spreadPageOffset: 0,
        }),
      ).toEqual({
        prevSlots: [],
        nextSlots: [],
        canNavigatePrev: false,
        canNavigateNext: false,
        leftNeighborSlots: [],
        rightNeighborSlots: [],
      });
    });

    it("単ページモードでrtl/ltrに応じてleft/rightNeighborSlotsを反転し、先頭・末尾境界を正しく判定すること (AC-RD-26)", () => {
      const rtlStart = computeAdjacentViewportSlots({
        currentPageIndex: 0,
        totalPages: 3,
        effectiveSpreadMode: "single",
        readingDirection: "rtl",
        spreadPageOffset: 0,
      });
      expect(rtlStart).toEqual({
        prevSlots: [],
        nextSlots: [{ pageIndex: 1, position: "center" }],
        canNavigatePrev: false,
        canNavigateNext: true,
        leftNeighborSlots: [{ pageIndex: 1, position: "center" }],
        rightNeighborSlots: [],
      });

      const ltrEnd = computeAdjacentViewportSlots({
        currentPageIndex: 2,
        totalPages: 3,
        effectiveSpreadMode: "single",
        readingDirection: "ltr",
        spreadPageOffset: 0,
      });
      expect(ltrEnd).toEqual({
        prevSlots: [{ pageIndex: 1, position: "center" }],
        nextSlots: [],
        canNavigatePrev: true,
        canNavigateNext: false,
        leftNeighborSlots: [{ pageIndex: 1, position: "center" }],
        rightNeighborSlots: [],
      });
    });

    it("見開きモードでpeekedSpreadAnchorの非破壊参照・表紙/横長再ペアリング・1ページずらしを反映すること (AC-RD-26)", () => {
      const dims = new Map<number, PageDimensions>([
        [0, { width: 800, height: 1200 }],
        [1, { width: 800, height: 1200 }],
        [2, { width: 800, height: 1200 }],
        [3, { width: 1600, height: 1000 }], // 横長単独
        [4, { width: 800, height: 1200 }],
        [5, { width: 800, height: 1200 }],
      ]);

      // page 4-5 から peekedSpreadAnchor=3 で戻る先は横長単独 [3]
      const resRtl = computeAdjacentViewportSlots({
        currentPageIndex: 4,
        totalPages: 6,
        effectiveSpreadMode: "spread",
        readingDirection: "rtl",
        spreadPageOffset: 0,
        knownDimensions: dims,
        peekedSpreadAnchor: 3,
      });
      expect(resRtl).toEqual({
        prevSlots: [{ pageIndex: 3, position: "center" }],
        nextSlots: [],
        canNavigatePrev: true,
        canNavigateNext: false,
        leftNeighborSlots: [],
        rightNeighborSlots: [{ pageIndex: 3, position: "center" }],
      });

      // 表紙 0 (offset=0) -> rtl next=[2@left, 1@right], offset=1 なら 0-1 -> next=[3@left, 2@right]
      const coverNextLtr = computeAdjacentViewportSlots({
        currentPageIndex: 0,
        totalPages: 6,
        effectiveSpreadMode: "spread",
        readingDirection: "ltr",
        spreadPageOffset: 0,
        knownDimensions: dims,
      });
      expect(coverNextLtr.nextSlots).toEqual([
        { pageIndex: 1, position: "left" },
        { pageIndex: 2, position: "right" },
      ]);
      expect(coverNextLtr.rightNeighborSlots).toEqual(coverNextLtr.nextSlots);

      const offsetOne = computeAdjacentViewportSlots({
        currentPageIndex: 0,
        totalPages: 6,
        effectiveSpreadMode: "spread",
        readingDirection: "rtl",
        spreadPageOffset: 1,
        knownDimensions: dims,
      });
      expect(offsetOne.nextSlots).toEqual([
        { pageIndex: 2, position: "center" },
      ]);
    });

    it("半裁(1/2<->2/2・前後物理頁)およびワンタップ一時見開き解除後スロットと完全一致すること (AC-RD-26)", () => {
      const dims = new Map<number, PageDimensions>([
        [0, { width: 800, height: 1200 }],
        [1, { width: 1600, height: 1000 }], // 半裁対象
        [2, { width: 1600, height: 1000 }], // 半裁対象
        [3, { width: 800, height: 1200 }],
        [4, { width: 800, height: 1200 }],
        [5, { width: 800, height: 1200 }],
      ]);

      // page 2 (1/2, rtl) -> prev は page 1 の 2/2 (left), next は page 2 の 2/2 (left)
      const splitFirstRtl = computeAdjacentViewportSlots({
        currentPageIndex: 2,
        totalPages: 6,
        effectiveSpreadMode: "single",
        readingDirection: "rtl",
        spreadPageOffset: 0,
        knownDimensions: dims,
        splitSpreadPages: true,
        splitHalfStep: 0,
      });
      expect(splitFirstRtl).toEqual({
        prevSlots: [{ pageIndex: 1, position: "center", cropHalf: "left" }],
        nextSlots: [{ pageIndex: 2, position: "center", cropHalf: "left" }],
        canNavigatePrev: true,
        canNavigateNext: true,
        leftNeighborSlots: [
          { pageIndex: 2, position: "center", cropHalf: "left" },
        ],
        rightNeighborSlots: [
          { pageIndex: 1, position: "center", cropHalf: "left" },
        ],
      });

      // page 2 (2/2, ltr) -> prev は page 2 の 1/2 (left), next は page 3 (通常center)
      const splitSecondLtr = computeAdjacentViewportSlots({
        currentPageIndex: 2,
        totalPages: 6,
        effectiveSpreadMode: "single",
        readingDirection: "ltr",
        spreadPageOffset: 0,
        knownDimensions: dims,
        splitSpreadPages: true,
        splitHalfStep: 1,
      });
      expect(splitSecondLtr).toEqual({
        prevSlots: [{ pageIndex: 2, position: "center", cropHalf: "left" }],
        nextSlots: [{ pageIndex: 3, position: "center" }],
        canNavigatePrev: true,
        canNavigateNext: true,
        leftNeighborSlots: [
          { pageIndex: 2, position: "center", cropHalf: "left" },
        ],
        rightNeighborSlots: [{ pageIndex: 3, position: "center" }],
      });

      // 一時見開き [3, 4] -> next は page 5 (単ページ自動解除)、prev は page 2 の 2/2 (単ページ自動解除)
      const tempSpread = computeAdjacentViewportSlots({
        currentPageIndex: 3,
        totalPages: 6,
        effectiveSpreadMode: "single",
        readingDirection: "rtl",
        spreadPageOffset: 0,
        knownDimensions: dims,
        splitSpreadPages: true,
        isTempSpreadActive: true,
      });
      expect(tempSpread).toEqual({
        prevSlots: [{ pageIndex: 2, position: "center", cropHalf: "left" }],
        nextSlots: [{ pageIndex: 5, position: "center" }],
        canNavigatePrev: true,
        canNavigateNext: true,
        leftNeighborSlots: [{ pageIndex: 5, position: "center" }],
        rightNeighborSlots: [
          { pageIndex: 2, position: "center", cropHalf: "left" },
        ],
      });

      // 横長全幅一時見開き [2] -> next は [3] (自動単頁解除), prev は [1] (2/2)
      const fullWidthTempSpread = computeAdjacentViewportSlots({
        currentPageIndex: 2,
        totalPages: 6,
        effectiveSpreadMode: "single",
        readingDirection: "rtl",
        spreadPageOffset: 0,
        knownDimensions: dims,
        splitSpreadPages: true,
        isTempSpreadActive: true,
      });
      expect(fullWidthTempSpread.nextSlots).toEqual([
        { pageIndex: 3, position: "center" },
      ]);
      expect(fullWidthTempSpread.prevSlots).toEqual([
        { pageIndex: 1, position: "center", cropHalf: "left" },
      ]);

      // 前頁(0)の寸法未知時は pendingSplitHalfLanding 経由で安全に単一通常スロットを返すこと
      const unknownPrevDims = new Map<number, PageDimensions>([
        [1, { width: 1600, height: 1000 }],
      ]);
      const unknownPrev = computeAdjacentViewportSlots({
        currentPageIndex: 1,
        totalPages: 6,
        effectiveSpreadMode: "single",
        readingDirection: "rtl",
        spreadPageOffset: 0,
        knownDimensions: unknownPrevDims,
        splitSpreadPages: true,
        splitHalfStep: 0,
      });
      expect(unknownPrev.prevSlots).toEqual([
        { pageIndex: 0, position: "center" },
      ]);
    });
  });
});
