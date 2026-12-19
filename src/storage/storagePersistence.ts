import type { DiagnosticLogger } from "../diagnostics/types";
import type { ExLibrisDatabase } from "./db";
import type { DriveSyncRootsRepository } from "./repositories/driveSyncRootsRepository";
import type { SeriesRepository } from "./repositories/seriesRepository";
import type {
  StorageHealthSnapshot,
  StoragePersistenceState,
  StorageTableCounts,
} from "./storageHealthStore";

export interface StorageEstimateResult {
  readonly usageBytes: number | null;
  readonly quotaBytes: number | null;
}

export interface CollectStorageDiagnosticsOptions {
  readonly database?: ExLibrisDatabase;
  readonly driveSyncRootsRepo?: Pick<DriveSyncRootsRepository, "listActive">;
  readonly seriesRepo?: Pick<SeriesRepository, "listActive">;
  readonly logger?: DiagnosticLogger;
  readonly now?: () => number;
}

export interface CollectedStorageDiagnosticsSnapshot {
  readonly dbVersion: number;
  readonly persistence: StoragePersistenceState;
  readonly usageBytes: number | null;
  readonly quotaBytes: number | null;
  readonly counts: StorageTableCounts;
  readonly checkedAt: number;
}

export interface RefreshStorageDiagnosticsOptions extends CollectStorageDiagnosticsOptions {
  readonly dbVersion?: number;
  readonly isStartupEvaluation?: boolean;
  readonly isGoogleLinked?: boolean;
  readonly isStillActive?: () => boolean;
}

export type ReportStoragePersistenceParams = RefreshStorageDiagnosticsOptions;

export async function resolveStoragePersistence(): Promise<StoragePersistenceState> {
  return "unavailable";
}

export async function resolveStorageEstimate(): Promise<StorageEstimateResult> {
  return { usageBytes: null, quotaBytes: null };
}

export async function collectStorageDiagnosticsSnapshot(
  _options: CollectStorageDiagnosticsOptions = {},
): Promise<CollectedStorageDiagnosticsSnapshot> {
  return {
    dbVersion: 0,
    persistence: "unavailable",
    usageBytes: null,
    quotaBytes: null,
    counts: {
      activeRootCount: 0,
      activeSeriesCount: 0,
      activeVolumeCount: 0,
      cachedCoverCount: 0,
      zipIndexCacheCount: 0,
    },
    checkedAt: 0,
  };
}

export async function refreshStorageDiagnostics(
  _options: RefreshStorageDiagnosticsOptions = {},
): Promise<StorageHealthSnapshot | null> {
  return null;
}

export function formatStorageInitializedSummary(
  _snapshot: Pick<
    StorageHealthSnapshot,
    "dbVersion" | "persistence" | "usageBytes" | "quotaBytes" | "counts"
  >,
): string {
  return "";
}

export async function reportStoragePersistenceAndSummary(
  _params: ReportStoragePersistenceParams = {},
): Promise<StorageHealthSnapshot | null> {
  return null;
}
