import type { ReactNode, RefObject } from "react";

export interface CoverBackupDeleteModalProps {
  readonly isOpen: boolean;
  readonly syncedCoverCount: number;
  readonly syncedTotalBytes: number;
  readonly isDeleting: boolean;
  readonly fallbackFocusRefs?: ReadonlyArray<
    RefObject<HTMLElement | null> | undefined
  >;
  readonly onConfirm: (options: {
    readonly disableAutoUpload: boolean;
  }) => void;
  readonly onClose: () => void;
}

export function CoverBackupDeleteModal(
  _props: CoverBackupDeleteModalProps,
): ReactNode {
  return null;
}
