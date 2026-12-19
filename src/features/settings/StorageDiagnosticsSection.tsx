import type { ReactNode, RefObject } from "react";
import type { StorageHealthSnapshot } from "../../storage/storageHealthStore";

export interface StorageDiagnosticsSectionProps {
  readonly snapshot: StorageHealthSnapshot;
  readonly isLoading: boolean;
  readonly isClearing: boolean;
  readonly isSyncing: boolean;
  readonly isBackBlocked: boolean;
  readonly feedbackMessage: string | null;
  readonly errorMessage: string | null;
  readonly refreshButtonRef?: RefObject<HTMLButtonElement | null>;
  readonly clearCacheButtonRef?: RefObject<HTMLButtonElement | null>;
  readonly onRefresh: () => void;
  readonly onOpenClearCacheModal: () => void;
}

export function StorageDiagnosticsSection(
  _props: StorageDiagnosticsSectionProps,
): ReactNode {
  return null;
}
