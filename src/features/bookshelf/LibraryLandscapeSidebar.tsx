import type { ReactNode, RefObject } from "react";

export interface LibraryLandscapeSidebarStackItem {
  readonly id: string;
  readonly title: string;
  readonly badgeLabel: string;
}

export interface LibraryLandscapeSidebarProps {
  readonly wingIcon?: string;
  readonly wingName?: string;
  readonly activeL1Title?: string;
  readonly activeL2Title?: string;
  readonly items: readonly LibraryLandscapeSidebarStackItem[];
  readonly activeStackId: string;
  readonly prefersReducedMotion?: boolean;
  readonly canSync?: boolean;
  readonly isSyncing?: boolean;
  readonly canSearch?: boolean;
  readonly hasActiveFilter?: boolean;
  readonly canToggleSecretMode?: boolean;
  readonly showSecretModeBanner?: boolean;
  readonly searchButtonRef?: RefObject<HTMLButtonElement | null>;
  readonly upLevelButtonRef?: RefObject<HTMLButtonElement | null>;
  readonly onReturnToEntrance: () => void;
  readonly onOpenSearch?: () => void;
  readonly onSyncDrive?: () => void;
  readonly onOpenSettings?: () => void;
  readonly onToggleSecretMode?: () => void;
  readonly onHideSecretMode?: () => void;
  readonly onRiseToWingRoot?: () => void;
  readonly onRiseToL1?: () => void;
  readonly onSelectStack: (stackId: string) => void;
}

export function LibraryLandscapeSidebar(
  _props: LibraryLandscapeSidebarProps,
): ReactNode {
  return null;
}
