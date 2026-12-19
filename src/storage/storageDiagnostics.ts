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

export function logStorageCorruption(
  _params: LogStorageCorruptionParams,
): void {
  // TDD Red stub
}
