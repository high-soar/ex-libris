import { create } from "zustand";
import type {
  CloudBackupMetadata,
  CloudBackupProgressSnapshot,
} from "../../providers/sync/types";

export interface RecoveryProbeResultInput {
  readonly checkKey: string;
  readonly latestBackup: CloudBackupMetadata | null;
  readonly backupCount: number;
}

export const INITIAL_CLOUD_BACKUP_SNAPSHOT: CloudBackupProgressSnapshot = {
  phase: "idle",
  activeKind: null,
  pauseReasons: [],
  lastSuccessAt: null,
  lastSuccessKind: null,
  lastSuccessByteSize: null,
  lastSuccessCounts: null,
  errorCode: null,
  errorMessage: null,
};

export interface CloudBackupState extends CloudBackupProgressSnapshot {
  readonly recoveryCheckKey: string | null;
  readonly recoveryLatestBackup: CloudBackupMetadata | null;
  readonly recoveryBackupCount: number;
  readonly recoveryDismissed: boolean;
  readonly applySnapshot: (snapshot: CloudBackupProgressSnapshot) => void;
  readonly setRecoveryProbeResult: (input: RecoveryProbeResultInput) => void;
  readonly dismissRecoveryBanner: () => void;
  readonly clearRecoveryState: () => void;
}

export const useCloudBackupStateStore = create<CloudBackupState>((set) => ({
  ...INITIAL_CLOUD_BACKUP_SNAPSHOT,
  recoveryCheckKey: null,
  recoveryLatestBackup: null,
  recoveryBackupCount: 0,
  recoveryDismissed: false,
  applySnapshot: (snapshot) => {
    set({
      phase: snapshot.phase,
      activeKind: snapshot.activeKind,
      pauseReasons: [...snapshot.pauseReasons],
      lastSuccessAt: snapshot.lastSuccessAt,
      lastSuccessKind: snapshot.lastSuccessKind,
      lastSuccessByteSize: snapshot.lastSuccessByteSize,
      lastSuccessCounts:
        snapshot.lastSuccessCounts !== null
          ? { ...snapshot.lastSuccessCounts }
          : null,
      errorCode: snapshot.errorCode,
      errorMessage: snapshot.errorMessage,
    });
  },
  setRecoveryProbeResult: (_input) => {
    void _input;
  },
  dismissRecoveryBanner: () => {},
  clearRecoveryState: () => {},
}));

export function resetCloudBackupState(): void {
  useCloudBackupStateStore.setState({
    ...INITIAL_CLOUD_BACKUP_SNAPSHOT,
    pauseReasons: [],
    lastSuccessCounts: null,
  });
}
