import type { ReactNode } from "react";
import type { LibraryWingGateItem } from "./bookshelfViewModel";

export interface LibraryWingGateListProps {
  readonly items: readonly LibraryWingGateItem[];
  readonly totalSeriesCount: number;
  readonly totalVolumeCount: number;
  readonly onSelectWing: (folderId: string) => void;
}

export function LibraryWingGateList(
  props: LibraryWingGateListProps,
): ReactNode {
  void props;
  return null;
}
