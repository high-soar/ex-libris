import { create } from "zustand";
import type { CloudBackupProgressSnapshot } from "../../providers/sync/types";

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
  readonly applySnapshot: (snapshot: CloudBackupProgressSnapshot) => void;
}

export const useCloudBackupStateStore = create<CloudBackupState>((set) => ({
  ...INITIAL_CLOUD_BACKUP_SNAPSHOT,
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
}));

export function resetCloudBackupState(): void {
  useCloudBackupStateStore.setState({
    ...INITIAL_CLOUD_BACKUP_SNAPSHOT,
    pauseReasons: [],
    lastSuccessCounts: null,
  });
}
