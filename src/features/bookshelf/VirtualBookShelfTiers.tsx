import type { ReactNode } from "react";
import type { VirtualShelfWindow } from "../../shared/bookshelf/virtualShelfMath";
import type { BookshelfSeriesCardItem } from "./bookshelfViewModel";

export interface VirtualBookShelfTiersProps {
  readonly items: readonly BookshelfSeriesCardItem[];
  readonly virtualWindow: VirtualShelfWindow;
  readonly warpHighlightSeriesId?: string | null;
  readonly onSelectSeries: (
    seriesId: string,
    triggerElement?: HTMLElement | null,
  ) => void;
}

export function VirtualBookShelfTiers(
  _props: VirtualBookShelfTiersProps,
): ReactNode {
  return null;
}
