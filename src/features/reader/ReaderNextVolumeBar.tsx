import type { ReactNode } from "react";

export interface ReaderNextVolumeBarProps {
  readonly isVisible: boolean;
  readonly nextVolumeLabel: string | null;
  readonly disabled?: boolean;
  readonly onNavigateNextVolume: () => void;
  readonly onDismiss: () => void;
}

export function ReaderNextVolumeBar(
  _props: ReaderNextVolumeBarProps,
): ReactNode {
  return null;
}
