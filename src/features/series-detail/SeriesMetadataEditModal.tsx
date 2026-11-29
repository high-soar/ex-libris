import type { ReactNode, RefObject } from "react";
import type { UpdateManualMetadataInput } from "../../storage/repositories/seriesRepository";
import type { SeriesRecord } from "../../storage/types";

export interface SeriesMetadataEditModalProps {
  readonly isOpen: boolean;
  readonly series: SeriesRecord;
  readonly isSaving: boolean;
  readonly errorMessage: string | null;
  readonly fallbackFocusRef?: RefObject<HTMLElement | null>;
  readonly onSubmit: (input: UpdateManualMetadataInput) => void;
  readonly onClose: () => void;
}

export function SeriesMetadataEditModal({
  isOpen,
}: SeriesMetadataEditModalProps): ReactNode {
  if (!isOpen) {
    return null;
  }
  return <div data-testid="series-metadata-edit-modal" />;
}
