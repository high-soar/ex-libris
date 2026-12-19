import { diagnosticLogger } from "../diagnostics/diagnosticLogger";
import type { DiagnosticLogger } from "../diagnostics/types";

export type StorageCorruptionTable =
  | "syncMeta"
  | "zipIndexCache"
  | "readingProgress"
  | "driveSyncRoots"
  | "series"
  | "volumes"
  | "collections"
  | "seriesCollections"
  | "bookmarks";

export type StorageCorruptionReason =
  | "invalid-record"
  | "invalid-json"
  | "invalid-schema"
  | "corrupt-entry"
  | "invalid-sync-meta";

export type StorageCorruptionAction = "deleted" | "skipped";

export interface LogStorageCorruptionParams {
  readonly logger?: DiagnosticLogger;
  readonly table: StorageCorruptionTable;
  readonly count: number;
  readonly reason: StorageCorruptionReason;
  readonly action: StorageCorruptionAction;
}

export function logStorageCorruption(params: LogStorageCorruptionParams): void {
  if (!Number.isFinite(params.count) || params.count <= 0) {
    return;
  }
  const logger = params.logger ?? diagnosticLogger;
  logger.warn(
    "storage",
    `Storage corruption detected (table=${params.table}, count=${params.count}, reason=${params.reason}, action=${params.action})`,
  );
}
