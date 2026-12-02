import type { ReactNode } from "react";
import type { CoverExtractionProgressSnapshot } from "../../engine/cover/types";
import type { BookshelfFilterCriteria } from "../../shared/bookshelf/bookshelfSearchEngine";
import type { BookshelfRootOption } from "./bookshelfViewModel";

export interface BookshelfWingStatusStripProps {
  readonly appliedFilter?: BookshelfFilterCriteria;
  readonly activeRoots?: readonly BookshelfRootOption[];
  readonly onClearFilter?: () => void;
  readonly coverExtractionState?: CoverExtractionProgressSnapshot;
  readonly canRetryCovers?: boolean;
  readonly onRetryFailedCovers?: () => void;
  readonly syncErrorMessage?: string | null;
}

export function BookshelfWingStatusStrip(
  _props: BookshelfWingStatusStripProps,
): ReactNode {
  return null;
}
