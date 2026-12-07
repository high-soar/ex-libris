import { describe, expect, it } from "vitest";
import {
  BOOK_SHELF_COLUMN_GAP_PX,
  BOOK_SHELF_COMPACT_LANDSCAPE_FIVE_COL_WIDTH_PX,
  BOOK_SHELF_COMPACT_LANDSCAPE_FOUR_COL_WIDTH_PX,
  BOOK_SHELF_COVER_ASPECT_HEIGHT_RATIO,
  BOOK_SHELF_FOOTER_HEIGHT_PX,
  BOOK_SHELF_HORIZONTAL_PADDING_PX,
  BOOK_SHELF_MIN_TILE_WIDTH_PX,
  BOOK_SHELF_TABLET_WIDTH_PX,
  BOOK_SHELF_TIER_CHROME_PX,
  BOOK_SHELF_WIDE_WIDTH_PX,
  COMPACT_LANDSCAPE_MEDIA_QUERY,
  DIRECTORY_SHELF_FOOTER_HEIGHT_PX,
  DIRECTORY_SHELF_TIER_HEIGHT_PX,
  DIRECTORY_SHELF_TWO_COL_WIDTH_PX,
  VIRTUAL_SHELF_OVERSCAN_TIERS,
  computeBookShelfTierHeightPx,
  computeScrollTopForItemIndex,
  computeVirtualShelfWindow,
  getFallbackShelfViewportSize,
  resolveBookShelfColumns,
  resolveDirectoryShelfColumns,
} from "./virtualShelfMath";

describe("virtualShelfMath", () => {
  describe("定数およびフォールバック寸法", () => {
    it("仕様通りの棚段仮想化・列数ブレイクポイント定数を公開していること (AC-BS-32, AC-BS-37)", () => {
      expect(VIRTUAL_SHELF_OVERSCAN_TIERS).toBe(2);
      expect(BOOK_SHELF_TABLET_WIDTH_PX).toBe(480);
      expect(BOOK_SHELF_COMPACT_LANDSCAPE_FOUR_COL_WIDTH_PX).toBe(400);
      expect(BOOK_SHELF_COMPACT_LANDSCAPE_FIVE_COL_WIDTH_PX).toBe(480);
      expect(BOOK_SHELF_WIDE_WIDTH_PX).toBe(720);
      expect(COMPACT_LANDSCAPE_MEDIA_QUERY).toBe(
        "(orientation: landscape) and (max-height: 500px)",
      );
      expect(BOOK_SHELF_HORIZONTAL_PADDING_PX).toBe(16);
      expect(BOOK_SHELF_COLUMN_GAP_PX).toBe(10);
      expect(BOOK_SHELF_MIN_TILE_WIDTH_PX).toBe(64);
      expect(BOOK_SHELF_COVER_ASPECT_HEIGHT_RATIO).toBe(7 / 5);
      expect(BOOK_SHELF_TIER_CHROME_PX).toBe(29);
      expect(BOOK_SHELF_FOOTER_HEIGHT_PX).toBe(36);
      expect(DIRECTORY_SHELF_TWO_COL_WIDTH_PX).toBe(520);
      expect(DIRECTORY_SHELF_TIER_HEIGHT_PX).toBe(112);
      expect(DIRECTORY_SHELF_FOOTER_HEIGHT_PX).toBe(16);
    });

    it("getFallbackShelfViewportSizeがタブレット以上とスマホで既定寸法を返すこと (AC-BS-32)", () => {
      expect(getFallbackShelfViewportSize(true)).toEqual({
        widthPx: 560,
        heightPx: 760,
      });
      expect(getFallbackShelfViewportSize(false)).toEqual({
        widthPx: 310,
        heightPx: 520,
      });
    });
  });

  describe("列数判定（resolveBookShelfColumns / resolveDirectoryShelfColumns）", () => {
    it("作品書架のコンテナ幅に応じて3列・4列・5列を判定し非有限・0以下は安全に3列へフォールバックすること (AC-BS-32)", () => {
      expect(resolveBookShelfColumns(Number.NaN)).toBe(3);
      expect(resolveBookShelfColumns(Number.POSITIVE_INFINITY)).toBe(3);
      expect(resolveBookShelfColumns(Number.NEGATIVE_INFINITY)).toBe(3);
      expect(resolveBookShelfColumns(-100)).toBe(3);
      expect(resolveBookShelfColumns(0)).toBe(3);
      expect(resolveBookShelfColumns(310)).toBe(3);
      expect(resolveBookShelfColumns(479)).toBe(3);
      expect(resolveBookShelfColumns(480)).toBe(4);
      expect(resolveBookShelfColumns(560)).toBe(4);
      expect(resolveBookShelfColumns(719)).toBe(4);
      expect(resolveBookShelfColumns(720)).toBe(5);
      expect(resolveBookShelfColumns(1024)).toBe(5);
    });

    it("横向き狭高フラグ（isCompactLandscape）の有無と境界幅（399/400/479/480/719/720）に応じて4列・5列化を判定すること (AC-BS-37)", () => {
      // isCompactLandscape = false（通常時 480px / 720px 維持）
      expect(resolveBookShelfColumns(399, false)).toBe(3);
      expect(resolveBookShelfColumns(400, false)).toBe(3);
      expect(resolveBookShelfColumns(479, false)).toBe(3);
      expect(resolveBookShelfColumns(480, false)).toBe(4);
      expect(resolveBookShelfColumns(520, false)).toBe(4);
      expect(resolveBookShelfColumns(719, false)).toBe(4);
      expect(resolveBookShelfColumns(720, false)).toBe(5);

      // isCompactLandscape = true（横向き狭高時 >=400px で 4 列、>=480px で 5 列）
      expect(resolveBookShelfColumns(Number.NaN, true)).toBe(3);
      expect(resolveBookShelfColumns(0, true)).toBe(3);
      expect(resolveBookShelfColumns(-10, true)).toBe(3);
      expect(resolveBookShelfColumns(399, true)).toBe(3);
      expect(resolveBookShelfColumns(400, true)).toBe(4);
      expect(resolveBookShelfColumns(479, true)).toBe(4);
      expect(resolveBookShelfColumns(480, true)).toBe(5);
      expect(resolveBookShelfColumns(520, true)).toBe(5);
      expect(resolveBookShelfColumns(719, true)).toBe(5);
      expect(resolveBookShelfColumns(720, true)).toBe(5);
    });

    it("ディレクトリ書架のコンテナ幅に応じて1列・2列を判定し非有限・0以下は安全に1列へフォールバックすること (AC-BS-32)", () => {
      expect(resolveDirectoryShelfColumns(Number.NaN)).toBe(1);
      expect(resolveDirectoryShelfColumns(Number.POSITIVE_INFINITY)).toBe(1);
      expect(resolveDirectoryShelfColumns(-50)).toBe(1);
      expect(resolveDirectoryShelfColumns(0)).toBe(1);
      expect(resolveDirectoryShelfColumns(519)).toBe(1);
      expect(resolveDirectoryShelfColumns(520)).toBe(2);
      expect(resolveDirectoryShelfColumns(800)).toBe(2);
    });
  });

  describe("computeBookShelfTierHeightPx", () => {
    it("コンテナ幅と列数から表紙アスペクト比5:7＋棚板クローム高を算出し、狭幅・非有限時は最小タイル幅64pxで下限クランプすること (AC-BS-32)", () => {
      // スマホ 310px / 3列: usable=294, tileWidth=(294-20)/3=91.333..., ceil(91.333... * 1.4)=128, +29=157
      expect(computeBookShelfTierHeightPx(310, 3)).toBe(157);
      // タブレット 560px / 4列: usable=544, tileWidth=(544-30)/4=128.5, ceil(128.5 * 1.4)=180, +29=209
      expect(computeBookShelfTierHeightPx(560, 4)).toBe(209);
      // ワイド 800px / 5列: usable=784, tileWidth=(784-40)/5=148.8, ceil(148.8 * 1.4)=209, +29=238
      expect(computeBookShelfTierHeightPx(800, 5)).toBe(238);

      // 最小タイル幅 64px 下限クランプ: ceil(64 * 1.4) + 29 = 90 + 29 = 119
      expect(computeBookShelfTierHeightPx(100, 3)).toBe(119);
      expect(computeBookShelfTierHeightPx(0, 3)).toBe(119);
      expect(computeBookShelfTierHeightPx(-200, 4)).toBe(119);
      expect(computeBookShelfTierHeightPx(Number.NaN, 5)).toBe(119);
      expect(computeBookShelfTierHeightPx(Number.POSITIVE_INFINITY, 3)).toBe(
        119,
      );
    });
  });

  describe("computeVirtualShelfWindow", () => {
    it("0件および負数・非有限件数では空ウィンドウを返すこと (AC-BS-32)", () => {
      const empty = computeVirtualShelfWindow({
        totalItemCount: 0,
        columns: 4,
        tierHeightPx: 200,
        scrollTop: 500,
        viewportHeightPx: 600,
        footerHeightPx: 36,
      });
      expect(empty).toEqual({
        columns: 4,
        tierCount: 0,
        tierHeightPx: 200,
        startTier: 0,
        endTier: -1,
        offsetTopPx: 0,
        totalHeightPx: 0,
        visibleItemStartIndex: 0,
        visibleItemEndIndex: -1,
      });

      const negative = computeVirtualShelfWindow({
        totalItemCount: -5,
        columns: 0,
        tierHeightPx: 0,
        scrollTop: Number.NaN,
        viewportHeightPx: -10,
      });
      expect(negative).toEqual({
        columns: 1,
        tierCount: 0,
        tierHeightPx: 1,
        startTier: 0,
        endTier: -1,
        offsetTopPx: 0,
        totalHeightPx: 0,
        visibleItemStartIndex: 0,
        visibleItemEndIndex: -1,
      });
    });

    it("先頭・中盤・末尾スクロールで上下オーバースキャン付き可視棚段とオフセット・総高を正しく算出すること (AC-BS-32)", () => {
      // 100作品 / 4列 = 25段, tierHeight=200, viewport=600, overscan=2, footer=36
      const topWindow = computeVirtualShelfWindow({
        totalItemCount: 100,
        columns: 4,
        tierHeightPx: 200,
        scrollTop: 0,
        viewportHeightPx: 600,
        footerHeightPx: BOOK_SHELF_FOOTER_HEIGHT_PX,
      });
      expect(topWindow).toEqual({
        columns: 4,
        tierCount: 25,
        tierHeightPx: 200,
        startTier: 0,
        endTier: 4, // 可視 0..2 + overscan 2
        offsetTopPx: 0,
        totalHeightPx: 25 * 200 + 36,
        visibleItemStartIndex: 0,
        visibleItemEndIndex: 19,
      });

      // 中盤スクロール: scrollTop=2000 (tier 10..12 が可視) -> overscan 2 で 8..14
      const midWindow = computeVirtualShelfWindow({
        totalItemCount: 100,
        columns: 4,
        tierHeightPx: 200,
        scrollTop: 2000,
        viewportHeightPx: 600,
        overscanTiers: 2,
        footerHeightPx: BOOK_SHELF_FOOTER_HEIGHT_PX,
      });
      expect(midWindow).toEqual({
        columns: 4,
        tierCount: 25,
        tierHeightPx: 200,
        startTier: 8,
        endTier: 14,
        offsetTopPx: 8 * 200,
        totalHeightPx: 5036,
        visibleItemStartIndex: 32,
        visibleItemEndIndex: 59,
      });

      // 末尾スクロール（端数段あり: 10作品 / 3列 = 4段, 最終段は index 9 のみ）
      const endWindow = computeVirtualShelfWindow({
        totalItemCount: 10,
        columns: 3,
        tierHeightPx: 150,
        scrollTop: 450,
        viewportHeightPx: 150,
        overscanTiers: 0,
      });
      expect(endWindow).toEqual({
        columns: 3,
        tierCount: 4,
        tierHeightPx: 150,
        startTier: 3,
        endTier: 3,
        offsetTopPx: 450,
        totalHeightPx: 600,
        visibleItemStartIndex: 9,
        visibleItemEndIndex: 9,
      });
    });

    it("scrollTop・viewportHeightPx・overscanTiers・footerHeightPxの負値・NaN・非有限値および超過スクロールをmaxScrollTop基準で安全に防御すること (AC-BS-32)", () => {
      // 負のバウンススクロール・NaN・負の overscan / footer
      const defensive = computeVirtualShelfWindow({
        totalItemCount: 20,
        columns: 4,
        tierHeightPx: 100,
        scrollTop: -120,
        viewportHeightPx: Number.NaN,
        overscanTiers: -3,
        footerHeightPx: -50,
      });
      expect(defensive).toEqual({
        columns: 4,
        tierCount: 5,
        tierHeightPx: 100,
        startTier: 0,
        endTier: 0,
        offsetTopPx: 0,
        totalHeightPx: 500,
        visibleItemStartIndex: 0,
        visibleItemEndIndex: 3,
      });

      // 非有限 overscanTiers はデフォルト(2)へ、超過 scrollTop=99999 は maxScrollTop=300(500-200) へクランプされ可視段3..4＋上overscan2でstartTier=1になること
      const clamped = computeVirtualShelfWindow({
        totalItemCount: 20,
        columns: 4,
        tierHeightPx: 100,
        scrollTop: 99999,
        viewportHeightPx: 200,
        overscanTiers: Number.POSITIVE_INFINITY,
        footerHeightPx: Number.NaN,
      });
      expect(clamped).toEqual({
        columns: 4,
        tierCount: 5,
        tierHeightPx: 100,
        startTier: 1,
        endTier: 4,
        offsetTopPx: 100,
        totalHeightPx: 500,
        visibleItemStartIndex: 4,
        visibleItemEndIndex: 19,
      });
    });

    it("棚縮小や列数増加（3列→4列）後に旧scrollTopが残存してもeffectiveScrollTopがmaxScrollTopへクランプされ上部棚段が消滅しないこと (AC-BS-32)", () => {
      // 3列 (24作品 -> 8段 * 150 + 36 = 1236, viewport=600 -> maxScrollTop=636) で最下部付近までスクロール後、
      // 4列・高ビューポート (6段 * 150 + 36 = 936, viewport=800 -> maxScrollTop=136) へ回転した場合
      const afterRotate = computeVirtualShelfWindow({
        totalItemCount: 24,
        columns: 4,
        tierHeightPx: 150,
        scrollTop: 636,
        viewportHeightPx: 800,
        overscanTiers: 2,
        footerHeightPx: BOOK_SHELF_FOOTER_HEIGHT_PX,
      });
      expect(afterRotate).toEqual({
        columns: 4,
        tierCount: 6,
        tierHeightPx: 150,
        startTier: 0,
        endTier: 5,
        offsetTopPx: 0,
        totalHeightPx: 936,
        visibleItemStartIndex: 0,
        visibleItemEndIndex: 23,
      });

      // 棚縮小により totalHeightPx <= viewportHeightPx (maxScrollTop=0) になった場合でも先頭段(0)から描画されること
      const afterShrink = computeVirtualShelfWindow({
        totalItemCount: 6,
        columns: 3,
        tierHeightPx: 150,
        scrollTop: 2000,
        viewportHeightPx: 600,
        overscanTiers: 0,
        footerHeightPx: BOOK_SHELF_FOOTER_HEIGHT_PX,
      });
      expect(afterShrink).toEqual({
        columns: 3,
        tierCount: 2,
        tierHeightPx: 150,
        startTier: 0,
        endTier: 1,
        offsetTopPx: 0,
        totalHeightPx: 336,
        visibleItemStartIndex: 0,
        visibleItemEndIndex: 5,
      });
    });
  });

  describe("computeScrollTopForItemIndex", () => {
    it("0件・非有限・負数インデックスや端クランプを含め対象棚段を可能な限りビューポート中央へ配置するscrollTopを返すこと (AC-BS-34)", () => {
      // 0件時は 0
      expect(
        computeScrollTopForItemIndex({
          itemIndex: 5,
          totalItemCount: 0,
          columns: 4,
          tierHeightPx: 200,
          viewportHeightPx: 600,
        }),
      ).toBe(0);

      // 100作品 / 4列 = 25段, tierHeight=200, totalHeight=5036, viewport=600, maxScrollTop=4436
      // 中盤 itemIndex=42 -> tierIndex=10 -> tierTop=2000 -> center offset=(600-200)/2=200 -> 1800
      expect(
        computeScrollTopForItemIndex({
          itemIndex: 42,
          totalItemCount: 100,
          columns: 4,
          tierHeightPx: 200,
          viewportHeightPx: 600,
          footerHeightPx: 36,
        }),
      ).toBe(1800);

      // 先頭付近 itemIndex=0 -> 0 へ下限クランプ
      expect(
        computeScrollTopForItemIndex({
          itemIndex: 0,
          totalItemCount: 100,
          columns: 4,
          tierHeightPx: 200,
          viewportHeightPx: 600,
          footerHeightPx: 36,
        }),
      ).toBe(0);

      // 末尾付近・範囲外インデックス itemIndex=999 -> tierIndex=24 -> maxScrollTop=4436 へ上限クランプ
      expect(
        computeScrollTopForItemIndex({
          itemIndex: 999,
          totalItemCount: 100,
          columns: 4,
          tierHeightPx: 200,
          viewportHeightPx: 600,
          footerHeightPx: 36,
        }),
      ).toBe(4436);

      // 負の itemIndex・NaN・非正 columns/tierHeight・狭小ビューポート（viewport < tierHeight）防御
      expect(
        computeScrollTopForItemIndex({
          itemIndex: Number.NaN,
          totalItemCount: 10,
          columns: 0,
          tierHeightPx: 0,
          viewportHeightPx: -100,
        }),
      ).toBe(0);

      expect(
        computeScrollTopForItemIndex({
          itemIndex: 12,
          totalItemCount: 20,
          columns: 4,
          tierHeightPx: 200,
          viewportHeightPx: 150,
        }),
      ).toBe(600); // tierIndex=3 -> tierTop=600, viewport < tierHeight のため上端合わせ
    });
  });

  describe("1,000作品規模 UT ベンチマーク (HO-15 / NFR-03)", () => {
    it("1,000作品に対する仮想窓計算およびターゲットスクロール位置計算が50ms未満で完了すること (AC-BS-35)", () => {
      const totalItemCount = 1000;
      const columns = resolveBookShelfColumns(560);
      const tierHeightPx = computeBookShelfTierHeightPx(560, columns);

      const startedAt = performance.now();
      let lastWindowEndIndex = -1;
      let lastScrollTop = 0;
      for (let index = 0; index < totalItemCount; index += 1) {
        const targetScrollTop = computeScrollTopForItemIndex({
          itemIndex: index,
          totalItemCount,
          columns,
          tierHeightPx,
          viewportHeightPx: 760,
          footerHeightPx: BOOK_SHELF_FOOTER_HEIGHT_PX,
        });
        const window = computeVirtualShelfWindow({
          totalItemCount,
          columns,
          tierHeightPx,
          scrollTop: targetScrollTop,
          viewportHeightPx: 760,
          footerHeightPx: BOOK_SHELF_FOOTER_HEIGHT_PX,
        });
        lastWindowEndIndex = window.visibleItemEndIndex;
        lastScrollTop = targetScrollTop;
      }
      const elapsedMs = performance.now() - startedAt;

      expect(lastWindowEndIndex).toBe(999);
      expect(lastScrollTop).toBeGreaterThan(0);
      expect(elapsedMs).toBeLessThan(50);
    });
  });
});
