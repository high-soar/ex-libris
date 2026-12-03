export const VIRTUAL_SHELF_OVERSCAN_TIERS = 2;
export const BOOK_SHELF_TABLET_WIDTH_PX = 480;
export const BOOK_SHELF_WIDE_WIDTH_PX = 720;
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

export function getFallbackShelfViewportSize(
  _isTabletOrWider: boolean,
): ShelfViewportSize {
  return { widthPx: 0, heightPx: 0 };
}

export function resolveBookShelfColumns(_containerWidthPx: number): 3 | 4 | 5 {
  return 3;
}

export function resolveDirectoryShelfColumns(_containerWidthPx: number): 1 | 2 {
  return 1;
}

export function computeBookShelfTierHeightPx(
  _containerWidthPx: number,
  _columns: 3 | 4 | 5,
): number {
  return 0;
}

export function computeVirtualShelfWindow(
  _input: ComputeVirtualShelfWindowInput,
): VirtualShelfWindow {
  return {
    columns: 1,
    tierCount: 0,
    tierHeightPx: 1,
    startTier: 0,
    endTier: -1,
    offsetTopPx: 0,
    totalHeightPx: 0,
    visibleItemStartIndex: 0,
    visibleItemEndIndex: -1,
  };
}

export function computeScrollTopForItemIndex(
  _input: ComputeScrollTopForItemIndexInput,
): number {
  return -1;
}
