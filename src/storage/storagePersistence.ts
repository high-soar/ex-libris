import { diagnosticLogger } from "../diagnostics/diagnosticLogger";
import type { DiagnosticLogger } from "../diagnostics/types";
import { db } from "./db";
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
  const logger = params.logger ?? diagnosticLogger;
  const dbVersion = params.dbVersion ?? db.verno;
  const isStillActive = params.isStillActive ?? (() => true);

  if (!isStillActive()) {
    return;
  }

  let persisted: StoragePersistenceStatus = "unavailable";
  try {
    const storage =
      typeof navigator !== "undefined" ? navigator.storage : undefined;
    if (storage) {
      if (typeof storage.persist === "function") {
        persisted = Boolean(await storage.persist());
      } else if (typeof storage.persisted === "function") {
        persisted = Boolean(await storage.persisted());
      }
    }
  } catch {
    persisted = "unavailable";
  }

  if (!isStillActive()) {
    return;
  }

  try {
    const [roots, series] = await Promise.all([
      params.driveSyncRootsRepo.listActive(),
      params.seriesRepo.listActive(),
    ]);
    if (!isStillActive()) {
      return;
    }
    logger.info(
      "storage",
      `Storage initialized (db=v${dbVersion}, persisted=${String(persisted)}, roots=${roots.length}, series=${series.length})`,
    );
  } catch (error: unknown) {
    if (!isStillActive()) {
      return;
    }
    const detail = error instanceof Error ? error.message : String(error);
    logger.warn(
      "storage",
      `Storage summary failed (db=v${dbVersion}, persisted=${String(persisted)})`,
      detail,
    );
  }
}
