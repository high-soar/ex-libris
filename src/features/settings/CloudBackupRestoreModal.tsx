import type { ReactNode, RefObject } from "react";
import type { CloudBackupMetadata } from "../../providers/sync/types";

export interface CloudBackupRestoreModalProps {
  readonly target: CloudBackupMetadata | null;
  readonly currentActiveRootCount: number;
  readonly currentActiveSeriesCount: number;
  readonly currentActiveVolumeCount: number;
  readonly isRestoring: boolean;
  readonly fallbackFocusRefs?: ReadonlyArray<
    RefObject<HTMLElement | null> | undefined
  >;
  readonly onConfirm: () => void;
  readonly onClose: () => void;
}

/** Red 用スタブ: Green で復元確認モーダル本体を実装する */
export function CloudBackupRestoreModal(
  _props: CloudBackupRestoreModalProps,
): ReactNode {
  return null;
}
