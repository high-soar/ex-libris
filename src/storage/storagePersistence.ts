import type { DiagnosticLogger } from "../diagnostics/types";
import type { DriveSyncRootsRepository } from "./repositories/driveSyncRootsRepository";
import type { SeriesRepository } from "./repositories/seriesRepository";

export type StoragePersistenceStatus = boolean | "unavailable";

export interface ReportStoragePersistenceParams {
  readonly driveSyncRootsRepo: Pick<DriveSyncRootsRepository, "listActive">;
  readonly seriesRepo: Pick<SeriesRepository, "listActive">;
  readonly dbVersion?: number;
  readonly logger?: DiagnosticLogger;
  readonly isStillActive?: () => boolean;
}

export async function reportStoragePersistenceAndSummary(
  params: ReportStoragePersistenceParams,
): Promise<void> {
  void params;
}
