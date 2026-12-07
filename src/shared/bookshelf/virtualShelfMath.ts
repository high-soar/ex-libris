export const VIRTUAL_SHELF_OVERSCAN_TIERS = 2;
export const BOOK_SHELF_TABLET_WIDTH_PX = 480;
export const BOOK_SHELF_COMPACT_LANDSCAPE_FOUR_COL_WIDTH_PX = 400;
export const BOOK_SHELF_COMPACT_LANDSCAPE_FIVE_COL_WIDTH_PX = 480;
export const BOOK_SHELF_WIDE_WIDTH_PX = 720;
export const COMPACT_LANDSCAPE_MEDIA_QUERY =
  "(orientation: landscape) and (max-height: 500px)";
export const BOOK_SHELF_HORIZONTAL_PADDING_PX = 16;
export const BOOK_SHELF_COLUMN_GAP_PX = 10;
export const BOOK_SHELF_MIN_TILE_WIDTH_PX = 64;
export const BOOK_SHELF_COVER_ASPECT_HEIGHT_RATIO = 7 / 5;
export const BOOK_SHELF_TIER_CHROME_PX = 29;
export const BOOK_SHELF_FOOTER_HEIGHT_PX = 36;
export const DIRECTORY_SHELF_TWO_COL_WIDTH_PX = 520;
export const DIRECTORY_SHELF_TIER_HEIGHT_PX = 112;
export const DIRECTORY_SHELF_FOOTER_HEIGHT_PX = 16;

export interface ShelfViewportSize {
  readonly widthPx: number;
  readonly heightPx: number;
}

export interface ComputeVirtualShelfWindowInput {
  readonly totalItemCount: number;
  readonly columns: number;
  readonly tierHeightPx: number;
  readonly scrollTop: number;
  readonly viewportHeightPx: number;
  readonly overscanTiers?: number;
  readonly footerHeightPx?: number;
}

export interface VirtualShelfWindow {
  readonly columns: number;
  readonly tierCount: number;
  readonly tierHeightPx: number;
  readonly startTier: number;
  readonly endTier: number;
  readonly offsetTopPx: number;
  readonly totalHeightPx: number;
  readonly visibleItemStartIndex: number;
  readonly visibleItemEndIndex: number;
}

export interface ComputeScrollTopForItemIndexInput {
  readonly itemIndex: number;
  readonly totalItemCount: number;
  readonly columns: number;
  readonly tierHeightPx: number;
  readonly viewportHeightPx: number;
  readonly footerHeightPx?: number;
}

function normalizePositiveInt(value: number, fallback: number): number {
  return Number.isFinite(value) && value >= 1 ? Math.floor(value) : fallback;
}

function normalizePositiveNumber(value: number, fallback: number): number {
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

function normalizeNonNegativeNumber(value: number): number {
  return Number.isFinite(value) && value > 0 ? value : 0;
}

function normalizeOverscanTiers(value: number | undefined): number {
  if (value === undefined || !Number.isFinite(value)) {
    return VIRTUAL_SHELF_OVERSCAN_TIERS;
  }
  return value > 0 ? Math.floor(value) : 0;
}

function computeMaxScrollTop(
  totalHeightPx: number,
  safeViewportHeight: number,
): number {
  return Math.max(0, totalHeightPx - safeViewportHeight);
}

export function getFallbackShelfViewportSize(
  isTabletOrWider: boolean,
): ShelfViewportSize {
  return isTabletOrWider
    ? { widthPx: 560, heightPx: 760 }
    : { widthPx: 310, heightPx: 520 };
}

export function resolveBookShelfColumns(
  containerWidthPx: number,
  isCompactLandscape = false,
): 3 | 4 | 5 {
  if (!Number.isFinite(containerWidthPx) || containerWidthPx <= 0) {
    return 3;
  }
  if (containerWidthPx >= BOOK_SHELF_WIDE_WIDTH_PX) {
    return 5;
  }
  if (isCompactLandscape) {
    if (containerWidthPx >= BOOK_SHELF_COMPACT_LANDSCAPE_FIVE_COL_WIDTH_PX) {
      return 5;
    }
    if (containerWidthPx >= BOOK_SHELF_COMPACT_LANDSCAPE_FOUR_COL_WIDTH_PX) {
      return 4;
    }
    return 3;
  }
  if (containerWidthPx >= BOOK_SHELF_TABLET_WIDTH_PX) {
    return 4;
  }
  return 3;
}

export function resolveDirectoryShelfColumns(containerWidthPx: number): 1 | 2 {
  if (!Number.isFinite(containerWidthPx) || containerWidthPx <= 0) {
    return 1;
  }
  return containerWidthPx >= DIRECTORY_SHELF_TWO_COL_WIDTH_PX ? 2 : 1;
}

export function computeBookShelfTierHeightPx(
  containerWidthPx: number,
  columns: 3 | 4 | 5,
): number {
  const safeWidth = normalizeNonNegativeNumber(containerWidthPx);
  const usableWidth = Math.max(0, safeWidth - BOOK_SHELF_HORIZONTAL_PADDING_PX);
  const tileWidth = Math.max(
    BOOK_SHELF_MIN_TILE_WIDTH_PX,
    (usableWidth - BOOK_SHELF_COLUMN_GAP_PX * (columns - 1)) / columns,
  );
  return (
    Math.ceil(tileWidth * BOOK_SHELF_COVER_ASPECT_HEIGHT_RATIO) +
    BOOK_SHELF_TIER_CHROME_PX
  );
}

export function computeVirtualShelfWindow(
  input: ComputeVirtualShelfWindowInput,
): VirtualShelfWindow {
  const safeColumns = normalizePositiveInt(input.columns, 1);
  const safeTierHeightPx = normalizePositiveNumber(input.tierHeightPx, 1);
  const safeTotalItemCount =
    Number.isFinite(input.totalItemCount) && input.totalItemCount > 0
      ? Math.floor(input.totalItemCount)
      : 0;

  if (safeTotalItemCount === 0) {
    return {
      columns: safeColumns,
      tierCount: 0,
      tierHeightPx: safeTierHeightPx,
      startTier: 0,
      endTier: -1,
      offsetTopPx: 0,
      totalHeightPx: 0,
      visibleItemStartIndex: 0,
      visibleItemEndIndex: -1,
    };
  }

  const tierCount = Math.ceil(safeTotalItemCount / safeColumns);
  const safeScrollTop = normalizeNonNegativeNumber(input.scrollTop);
  const safeViewportHeight = normalizeNonNegativeNumber(input.viewportHeightPx);
  const safeOverscan = normalizeOverscanTiers(input.overscanTiers);
  const safeFooterHeight = normalizeNonNegativeNumber(
    input.footerHeightPx ?? 0,
  );
  const totalHeightPx = tierCount * safeTierHeightPx + safeFooterHeight;
  const maxScrollTop = computeMaxScrollTop(totalHeightPx, safeViewportHeight);
  const effectiveScrollTop = Math.min(safeScrollTop, maxScrollTop);

  const firstVisibleTier = Math.floor(effectiveScrollTop / safeTierHeightPx);
  const lastVisibleTier = Math.max(
    firstVisibleTier,
    Math.ceil((effectiveScrollTop + safeViewportHeight) / safeTierHeightPx) - 1,
  );

  const startTier = Math.min(
    tierCount - 1,
    Math.max(0, firstVisibleTier - safeOverscan),
  );
  const endTier = Math.min(tierCount - 1, lastVisibleTier + safeOverscan);

  return {
    columns: safeColumns,
    tierCount,
    tierHeightPx: safeTierHeightPx,
    startTier,
    endTier,
    offsetTopPx: startTier * safeTierHeightPx,
    totalHeightPx,
    visibleItemStartIndex: startTier * safeColumns,
    visibleItemEndIndex: Math.min(
      safeTotalItemCount - 1,
      (endTier + 1) * safeColumns - 1,
    ),
  };
}

export function computeScrollTopForItemIndex(
  input: ComputeScrollTopForItemIndexInput,
): number {
  const safeTotalItemCount =
    Number.isFinite(input.totalItemCount) && input.totalItemCount > 0
      ? Math.floor(input.totalItemCount)
      : 0;
  if (safeTotalItemCount === 0) {
    return 0;
  }

  const safeColumns = normalizePositiveInt(input.columns, 1);
  const safeTierHeightPx = normalizePositiveNumber(input.tierHeightPx, 1);
  const safeViewportHeight = normalizeNonNegativeNumber(input.viewportHeightPx);
  const safeFooterHeight = normalizeNonNegativeNumber(
    input.footerHeightPx ?? 0,
  );

  const rawItemIndex = Number.isFinite(input.itemIndex)
    ? Math.floor(input.itemIndex)
    : 0;
  const clampedIndex = Math.min(
    safeTotalItemCount - 1,
    Math.max(0, rawItemIndex),
  );
  const tierIndex = Math.floor(clampedIndex / safeColumns);
  const tierCount = Math.ceil(safeTotalItemCount / safeColumns);
  const totalHeightPx = tierCount * safeTierHeightPx + safeFooterHeight;
  const maxScrollTop = computeMaxScrollTop(totalHeightPx, safeViewportHeight);

  const tierTopPx = tierIndex * safeTierHeightPx;
  const centerOffsetPx = Math.max(
    0,
    (safeViewportHeight - safeTierHeightPx) / 2,
  );
  return Math.min(
    maxScrollTop,
    Math.max(0, Math.round(tierTopPx - centerOffsetPx)),
  );
}
