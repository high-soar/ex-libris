import type { ReactNode, RefObject } from "react";
import type { CoverCropMode } from "../../storage/types";
import type { SeriesDetailVolumeItem } from "../bookshelf/bookshelfViewModel";

export interface VolumeCoverSettingsSubmitInput {
  readonly coverCropMode: CoverCropMode;
  readonly coverPageIndex: number;
  readonly applyToSeries: boolean;
  readonly setAsRepresentative: boolean;
}

export interface VolumeCoverSettingsModalProps {
  readonly isOpen: boolean;
  readonly volumeItem: SeriesDetailVolumeItem | null;
  readonly volumeCount: number;
  readonly knownTotalPages: number | null;
  readonly isExplicitRepresentative: boolean;
  readonly isSaving: boolean;
  readonly errorMessage: string | null;
  readonly fallbackFocusRef?: RefObject<HTMLElement | null>;
  readonly onSubmit: (
    input: VolumeCoverSettingsSubmitInput,
  ) => void | Promise<void>;
  readonly onClearError?: () => void;
  readonly onClose: () => void;
}

export function VolumeCoverSettingsModal(
  _props: VolumeCoverSettingsModalProps,
): ReactNode {
  return null;
}
