import type { ReactNode } from "react";
import type { EntranceQuickResumeItem } from "./bookshelfViewModel";

export interface LibraryQuickResumeBarProps {
  readonly item: EntranceQuickResumeItem | null;
  readonly onQuickRead: (seriesId: string, volumeId: string) => void;
}

export function LibraryQuickResumeBar(
  props: LibraryQuickResumeBarProps,
): ReactNode {
  void props;
  return null;
}
