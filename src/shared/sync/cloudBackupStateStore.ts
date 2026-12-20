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

export const useCloudBackupStateStore = create<CloudBackupState>(() => ({
  ...INITIAL_CLOUD_BACKUP_SNAPSHOT,
  applySnapshot: () => {
    throw new Error("Not implemented");
  },
}));

export function resetCloudBackupState(): void {
  throw new Error("Not implemented");
}
