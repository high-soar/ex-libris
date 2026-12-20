import type { ReactNode } from "react";
import type {
  CloudBackupCounts,
  CloudBackupKind,
  CloudBackupUiPhase,
} from "../../providers/sync/types";
import type { DriveSyncUiPhase } from "../../shared/sync/driveSyncStateStore";
import type { StorageHealthKind } from "../../storage/storageHealthStore";
import type { GoogleAccountAuthStatus } from "./types";

export interface CloudBackupLastSuccessSummary {
  readonly at: number;
  readonly kind: CloudBackupKind;
  readonly byteSize: number;
  readonly counts: CloudBackupCounts;
}

export interface CloudBackupSectionProps {
  readonly authStatus: GoogleAccountAuthStatus;
  readonly hasAppDataScope: boolean;
  readonly healthKind: StorageHealthKind;
  readonly activeRootCount: number;
  readonly activeSeriesCount: number;
  readonly secretRootCount: number;
  readonly syncPhase: DriveSyncUiPhase;
  readonly backupPhase: CloudBackupUiPhase;
  readonly lastSuccess: CloudBackupLastSuccessSummary | null;
  readonly autoBackupEnabled: boolean;
  readonly includeSecretWings: boolean;
  readonly isLoadingSettings?: boolean;
  readonly isSavingSettings: boolean;
  readonly isAuthorizingAppDataScope: boolean;
  readonly isRunningManualBackup: boolean;
  readonly isClearingStorageCache: boolean;
  readonly isBackBlocked: boolean;
  readonly feedbackMessage: string | null;
  readonly errorMessage: string | null;
  readonly onAuthorizeAppDataScope: () => void;
  readonly onToggleAutoBackup: (nextEnabled: boolean) => void;
  readonly onToggleIncludeSecretWings: (nextEnabled: boolean) => void;
  readonly onRunManualBackup: () => void;
}

export function CloudBackupSection(_props: CloudBackupSectionProps): ReactNode {
  void _props;
  return <section data-testid="cloud-backup-section" />;
}
