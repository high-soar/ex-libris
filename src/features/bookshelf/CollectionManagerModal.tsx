import type { ReactNode, RefObject } from "react";
import type { EvaluatedCollectionItem } from "../../shared/bookshelf/collectionEvaluation";

export interface CollectionManagerModalProps {
  readonly isOpen: boolean;
  readonly items: readonly EvaluatedCollectionItem[];
  readonly isSaving: boolean;
  readonly errorMessage: string | null;
  readonly fallbackFocusRef?: RefObject<HTMLElement | null>;
  readonly onCreateManual: (name: string) => void | Promise<void>;
  readonly onRename: (id: string, name: string) => void | Promise<void>;
  readonly onMoveOrder: (
    id: string,
    direction: "up" | "down",
  ) => void | Promise<void>;
  readonly onDelete: (id: string) => void | Promise<void>;
  readonly onEditSmartFilter: (collectionId: string) => void;
  readonly onClearError?: () => void;
  readonly onClose: () => void;
}

export function CollectionManagerModal(
  _props: CollectionManagerModalProps,
): ReactNode {
  return null;
}
