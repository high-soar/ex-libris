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
  readonly snapshotRevision: number;
  readonly applySnapshot: (snapshot: CoverBackupProgressSnapshot) => void;
}

export const useCoverBackupStateStore = create<CoverBackupState>((set) => ({
  ...INITIAL_COVER_BACKUP_SNAPSHOT,
  snapshotRevision: 0,
  applySnapshot: (snapshot) => {
    set((state) => ({
      phase: snapshot.phase,
      mode: snapshot.mode,
      pauseReasons: [...snapshot.pauseReasons],
      processedCount: snapshot.processedCount,
      totalCount: snapshot.totalCount,
      syncedCoverCount: snapshot.syncedCoverCount,
      syncedTotalBytes: snapshot.syncedTotalBytes,
      lastSuccessAt: snapshot.lastSuccessAt,
      pendingRestore: snapshot.pendingRestore,
      errorCode: snapshot.errorCode,
      errorMessage: snapshot.errorMessage,
      snapshotRevision: state.snapshotRevision + 1,
    }));
  },
}));

export function resetCoverBackupState(): void {
  useCoverBackupStateStore.setState({
    ...INITIAL_COVER_BACKUP_SNAPSHOT,
    pauseReasons: [],
    snapshotRevision: 0,
  });
}
