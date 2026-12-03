import type { ReactNode, RefObject } from "react";
import type { BookshelfSeriesCardItem } from "./bookshelfViewModel";

export interface BookPulloutPreviewModalProps {
  readonly item: BookshelfSeriesCardItem | null;
  readonly wingName: string;
  readonly fallbackFocusRef?: RefObject<HTMLElement | null>;
  readonly onQuickRead: (seriesId: string, volumeId: string) => void;
  readonly onOpenDetail: (seriesId: string) => void;
  readonly onClose: () => void;
}

export function BookPulloutPreviewModal(
  _props: BookPulloutPreviewModalProps,
): ReactNode {
  return null;
}
