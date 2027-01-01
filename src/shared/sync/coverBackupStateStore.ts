import { create } from "zustand";
import type { CoverBackupProgressSnapshot } from "../../providers/sync/coverPackTypes";

export const INITIAL_COVER_BACKUP_SNAPSHOT: CoverBackupProgressSnapshot = {
  phase: "idle",
  mode: null,
  pauseReasons: [],
  processedCount: 0,
  totalCount: 0,
  syncedCoverCount: 0,
  syncedTotalBytes: 0,
  lastSuccessAt: null,
  pendingRestore: false,
  errorCode: null,
  errorMessage: null,
};

export interface CoverBackupState extends CoverBackupProgressSnapshot {
  readonly applySnapshot: (snapshot: CoverBackupProgressSnapshot) => void;
}

export const useCoverBackupStateStore = create<CoverBackupState>(() => ({
  ...INITIAL_COVER_BACKUP_SNAPSHOT,
  applySnapshot: () => {
    throw new Error("Not implemented");
  },
}));

export function resetCoverBackupState(): void {
  throw new Error("Not implemented");
}
