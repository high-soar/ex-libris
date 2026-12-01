import type { ReactNode } from "react";

export interface LibraryBreadcrumbBarProps {
  readonly mode: "wing" | "all-filtered";
  readonly wingIcon?: string;
  readonly wingName?: string;
  readonly onReturnToEntrance: () => void;
}

export function LibraryBreadcrumbBar(
  props: LibraryBreadcrumbBarProps,
): ReactNode {
  void props;
  return null;
}
