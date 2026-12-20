import type { ReactNode } from "react";
import type { CloudBackupMetadata } from "../../providers/sync/types";

export interface CloudBackupRecoveryBannerProps {
  readonly latestBackup: CloudBackupMetadata | null;
  readonly backupCount: number;
  readonly onOpenRestore: () => void;
  readonly onDismiss: () => void;
}

/** Red 用スタブ: Green で空 DB 復旧誘導バナー本体を実装する */
export function CloudBackupRecoveryBanner(
  _props: CloudBackupRecoveryBannerProps,
): ReactNode {
  return null;
}
