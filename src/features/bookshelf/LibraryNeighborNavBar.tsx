import type { ReactNode } from "react";

export interface LibraryNeighborNavBarProps {
  readonly prevTitle: string | null;
  readonly nextTitle: string | null;
  readonly onStepPrev: () => void;
  readonly onStepNext: () => void;
}

export function LibraryNeighborNavBar(
  _props: LibraryNeighborNavBarProps,
): ReactNode {
  return null;
}
