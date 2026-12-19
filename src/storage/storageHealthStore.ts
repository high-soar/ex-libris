import { create } from "zustand";
import type { DiagnosticLogger } from "../diagnostics/types";

export type StoragePersistenceState = "granted" | "denied" | "unavailable";

export type StorageHealthKind =
  "healthy" | "empty-while-linked" | "db-error" | "migration-error";

export interface StorageTableCounts {
  readonly activeRootCount: number;
  readonly activeSeriesCount: number;
  readonly activeVolumeCount: number;
  readonly cachedCoverCount: number;
  readonly zipIndexCacheCount: number;
}

export interface StorageHealthSnapshot {
  readonly phase: "initializing" | "ready" | "error";
  readonly healthKind: StorageHealthKind;
  readonly dbVersion: number;
  readonly persistence: StoragePersistenceState;
  readonly usageBytes: number | null;
  readonly quotaBytes: number | null;
  readonly counts: StorageTableCounts;
  readonly errorCode: string | null;
  readonly lastCheckedAt: number | null;
}

export interface ApplyStorageDiagnosticsInput {
  readonly dbVersion: number;
  readonly persistence: StoragePersistenceState;
  readonly usageBytes: number | null;
  readonly quotaBytes: number | null;
  readonly counts: StorageTableCounts;
  readonly checkedAt: number;
  readonly isStartupEvaluation?: boolean;
  readonly isGoogleLinked?: boolean;
  readonly logger?: DiagnosticLogger;
}

export interface RecordStorageDatabaseErrorInput {
  readonly healthKind: "db-error" | "migration-error";
  readonly errorCode: string;
  readonly dbVersion: number;
  readonly checkedAt: number;
  readonly persistence?: StoragePersistenceState;
  readonly usageBytes?: number | null;
  readonly quotaBytes?: number | null;
}

export const INITIAL_STORAGE_TABLE_COUNTS: StorageTableCounts = {
  activeRootCount: 0,
  activeSeriesCount: 0,
  activeVolumeCount: 0,
  cachedCoverCount: 0,
  zipIndexCacheCount: 0,
};

export const INITIAL_STORAGE_HEALTH_SNAPSHOT: StorageHealthSnapshot = {
  phase: "initializing",
  healthKind: "healthy",
  dbVersion: 5,
  persistence: "unavailable",
  usageBytes: null,
  quotaBytes: null,
  counts: { ...INITIAL_STORAGE_TABLE_COUNTS },
  errorCode: null,
  lastCheckedAt: null,
};

export interface StorageHealthState extends StorageHealthSnapshot {
  readonly applyDiagnosticsSnapshot: (
    input: ApplyStorageDiagnosticsInput,
  ) => void;
  readonly recordDatabaseError: (
    input: RecordStorageDatabaseErrorInput,
  ) => void;
  readonly handleSessionSignedOut: () => void;
}

export const useStorageHealthStore = create<StorageHealthState>(() => ({
  ...INITIAL_STORAGE_HEALTH_SNAPSHOT,
  counts: { ...INITIAL_STORAGE_TABLE_COUNTS },
  applyDiagnosticsSnapshot: () => {
    // TDD Red stub
  },
  recordDatabaseError: () => {
    // TDD Red stub
  },
  handleSessionSignedOut: () => {
    // TDD Red stub
  },
}));

export function getStorageHealthSnapshot(): StorageHealthSnapshot {
  const s = useStorageHealthStore.getState();
  return {
    phase: s.phase,
    healthKind: s.healthKind,
    dbVersion: s.dbVersion,
    persistence: s.persistence,
    usageBytes: s.usageBytes,
    quotaBytes: s.quotaBytes,
    counts: { ...s.counts },
    errorCode: s.errorCode,
    lastCheckedAt: s.lastCheckedAt,
  };
}

export function resetStorageHealthState(): void {
  // TDD Red stub
}
