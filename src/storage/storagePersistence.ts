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

async function resolveStoragePersistence(): Promise<StoragePersistenceStatus> {
  try {
    const storage =
      typeof navigator !== "undefined" ? navigator.storage : undefined;
    if (!storage) {
      return "unavailable";
    }
    if (typeof storage.persist === "function") {
      return Boolean(await storage.persist());
    }
    if (typeof storage.persisted === "function") {
      return Boolean(await storage.persisted());
    }
    return "unavailable";
  } catch {
    return "unavailable";
  }
}

function formatStorageErrorDetail(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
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

  const persisted = await resolveStoragePersistence();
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
    logger.warn(
      "storage",
      `Storage summary failed (db=v${dbVersion}, persisted=${String(persisted)})`,
      formatStorageErrorDetail(error),
    );
  }
}
