import type { ReactNode, RefObject } from "react";
import type { EvaluatedCollectionItem } from "../../shared/bookshelf/collectionEvaluation";

export interface BookshelfCollectionBarProps {
  readonly items: readonly EvaluatedCollectionItem[];
  readonly totalSeriesCount: number;
  readonly selectedCollectionId: string | null;
  readonly manageButtonRef?: RefObject<HTMLButtonElement | null>;
  readonly onSelectCollection: (collectionId: string | null) => void;
  readonly onOpenManager: () => void;
}

export function BookshelfCollectionBar(
  _props: BookshelfCollectionBarProps,
): ReactNode {
  return null;
}
