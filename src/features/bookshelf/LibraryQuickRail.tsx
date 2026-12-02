import type { ReactNode } from "react";

export interface LibraryQuickRailItem {
  readonly id: string;
  readonly code: string;
  readonly title: string;
}

export interface LibraryQuickRailProps {
  readonly items: readonly LibraryQuickRailItem[];
  readonly activeStackId: string;
  readonly prefersReducedMotion?: boolean;
  readonly onSelectStack: (stackId: string) => void;
}

export function LibraryQuickRail(_props: LibraryQuickRailProps): ReactNode {
  return null;
}
