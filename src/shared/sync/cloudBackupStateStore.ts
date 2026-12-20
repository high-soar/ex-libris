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

function cloneBackupMetadata(
  metadata: CloudBackupMetadata | null,
): CloudBackupMetadata | null {
  return metadata !== null
    ? { ...metadata, counts: { ...metadata.counts } }
    : null;
}

const INITIAL_RECOVERY_STATE = {
  recoveryCheckKey: null as string | null,
  recoveryLatestBackup: null as CloudBackupMetadata | null,
  recoveryBackupCount: 0,
  recoveryDismissed: false,
};

export const useCloudBackupStateStore = create<CloudBackupState>((set) => ({
  ...INITIAL_CLOUD_BACKUP_SNAPSHOT,
  ...INITIAL_RECOVERY_STATE,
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
  setRecoveryProbeResult: (input) => {
    set((state) => ({
      recoveryCheckKey: input.checkKey,
      recoveryLatestBackup: cloneBackupMetadata(input.latestBackup),
      recoveryBackupCount: input.backupCount,
      recoveryDismissed:
        state.recoveryCheckKey === input.checkKey
          ? state.recoveryDismissed
          : false,
    }));
  },
  dismissRecoveryBanner: () => {
    set({ recoveryDismissed: true });
  },
  clearRecoveryState: () => {
    set({ ...INITIAL_RECOVERY_STATE });
  },
}));

export function syncRecoveryStateForSession(
  session: { readonly email: string; readonly hasAppDataScope: boolean } | null,
): string | null {
  const nextKey =
    session !== null && session.hasAppDataScope
      ? `${session.email}:appdata`
      : null;
  const state = useCloudBackupStateStore.getState();
  const shouldClear =
    nextKey === null
      ? state.recoveryCheckKey !== null ||
        state.recoveryLatestBackup !== null ||
        state.recoveryBackupCount !== 0 ||
        state.recoveryDismissed
      : state.recoveryCheckKey !== null && state.recoveryCheckKey !== nextKey;
  if (shouldClear) {
    state.clearRecoveryState();
  }
  return nextKey;
}

export function resetCloudBackupState(): void {
  useCloudBackupStateStore.setState({
    ...INITIAL_CLOUD_BACKUP_SNAPSHOT,
    pauseReasons: [],
    lastSuccessCounts: null,
    ...INITIAL_RECOVERY_STATE,
  });
}
