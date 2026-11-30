import type { ReactNode, RefObject } from "react";
import type { CollectionRecord } from "../../storage/types";

export interface SeriesCollectionsModalProps {
  readonly isOpen: boolean;
  readonly seriesTitle: string;
  readonly manualCollections: readonly CollectionRecord[];
  readonly assignedCollectionIds: readonly string[];
  readonly isSaving: boolean;
  readonly errorMessage: string | null;
  readonly fallbackFocusRef?: RefObject<HTMLElement | null>;
  readonly onQuickCreateManualCollection: (
    name: string,
  ) => Promise<CollectionRecord | null> | CollectionRecord | null;
  readonly onSave: (
    selectedCollectionIds: readonly string[],
  ) => void | Promise<void>;
  readonly onClearError?: () => void;
  readonly onClose: () => void;
}

export function SeriesCollectionsModal(
  _props: SeriesCollectionsModalProps,
): ReactNode {
  return null;
}
