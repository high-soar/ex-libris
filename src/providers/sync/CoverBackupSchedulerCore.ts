import type { DiagnosticLogger } from "../../diagnostics/types";
import type {
  CoverExtractionScheduler,
  CoverViewportScreenKey,
} from "../../engine/cover/types";
import { INITIAL_COVER_BACKUP_SNAPSHOT } from "../../shared/sync/coverBackupStateStore";
import type { ExLibrisDatabase } from "../../storage/db";
import type { CloudBackupSettingsRepository } from "../../storage/repositories/cloudBackupSettingsRepository";
import type { CoverBackupMetaRepository } from "../../storage/repositories/coverBackupMetaRepository";
import type { DriveSyncRootsRepository } from "../../storage/repositories/driveSyncRootsRepository";
import type { SeriesRepository } from "../../storage/repositories/seriesRepository";
import type { VolumesRepository } from "../../storage/repositories/volumesRepository";
import type { StorageHealthSnapshot } from "../../storage/storageHealthStore";
import type {
  CoverBackupPauseReason,
  CoverBackupProgressSnapshot,
  CoverBackupScheduler,
} from "./coverPackTypes";
import type { DriveAppDataClient } from "./types";

export interface CoverBackupSchedulerDeps {
  readonly database: ExLibrisDatabase;
  readonly driveAppDataClient: Pick<
    DriveAppDataClient,
    | "listCoverFiles"
    | "uploadCoverFile"
    | "downloadCoverFile"
    | "deleteCoverFile"
  >;
  readonly driveSyncRootsRepo: Pick<DriveSyncRootsRepository, "listActive">;
  readonly seriesRepo: Pick<SeriesRepository, "listActive">;
  readonly volumesRepo: Pick<VolumesRepository, "applyRestoredCoversBatch">;
  readonly cloudBackupSettingsRepo: Pick<
    CloudBackupSettingsRepository,
    | "getSettings"
    | "setCoverBackupEnabled"
    | "recordCoverBackupSuccess"
    | "clearLastCoverBackupSuccess"
  >;
  readonly coverBackupMetaRepo: CoverBackupMetaRepository;
  readonly coverExtractionScheduler: Pick<
    CoverExtractionScheduler,
    "getSnapshot" | "pause" | "resume" | "syncQueue" | "notifyVolumesRestored"
  >;
  readonly getStorageHealth: () => StorageHealthSnapshot;
  readonly getAccountKey?: () => string | null;
  readonly logger?: DiagnosticLogger;
  readonly now?: () => number;
  readonly idGenerator?: () => string;
  readonly batchMinCount?: number;
  readonly batchTargetBytes?: number;
  readonly batchCoalesceMs?: number;
  readonly remainderDebounceMs?: number;
  readonly minIntervalMs?: number;
  readonly compactLiveRatio?: number;
  readonly tinyPackMaxBytes?: number;
  readonly tinyCoalesceMinCount?: number;
  readonly maxCompactPacksPerRun?: number;
}

function cloneSnapshot(
  snapshot: CoverBackupProgressSnapshot,
): CoverBackupProgressSnapshot {
  return {
    ...snapshot,
    pauseReasons: [...snapshot.pauseReasons],
  };
}

export class CoverBackupSchedulerCore implements CoverBackupScheduler {
  private readonly snapshot: CoverBackupProgressSnapshot = cloneSnapshot(
    INITIAL_COVER_BACKUP_SNAPSHOT,
  );

  constructor(_deps: CoverBackupSchedulerDeps) {
    void _deps;
  }

  getSnapshot(): CoverBackupProgressSnapshot {
    return cloneSnapshot(this.snapshot);
  }

  subscribeProgress(
    _listener: (snapshot: CoverBackupProgressSnapshot) => void,
  ): () => void {
    void _listener;
    return () => undefined;
  }

  pause(_reason: CoverBackupPauseReason): void {
    void _reason;
  }

  resume(_reason: CoverBackupPauseReason): void {
    void _reason;
  }

  setViewportVolumeIds(
    _screen: CoverViewportScreenKey,
    _volumeIds: ReadonlySet<string>,
  ): void {
    void _screen;
    void _volumeIds;
  }

  notifyCoversChanged(): void {}

  startManualUpload(): void {}

  async schedulePostMetaRestore(_options: {
    readonly includeSecretBucket: boolean;
  }): Promise<void> {
    void _options;
  }

  startManualRestore(): void {}

  async cancelActiveOperation(): Promise<void> {}

  async deleteAllCloudCovers(_options: {
    readonly disableAutoUpload: boolean;
  }): Promise<{ readonly deletedFiles: number }> {
    void _options;
    return { deletedFiles: 0 };
  }

  async hydrateAndResume(): Promise<void> {}

  async waitForIdle(): Promise<void> {}

  async clearLocalStateForAccountChange(): Promise<void> {}

  async resetForTest(): Promise<void> {}

  dispose(): void {}
}

export class NoopCoverBackupScheduler implements CoverBackupScheduler {
  getSnapshot(): CoverBackupProgressSnapshot {
    return cloneSnapshot(INITIAL_COVER_BACKUP_SNAPSHOT);
  }

  subscribeProgress(
    _listener: (snapshot: CoverBackupProgressSnapshot) => void,
  ): () => void {
    void _listener;
    return () => undefined;
  }

  pause(_reason: CoverBackupPauseReason): void {
    void _reason;
  }

  resume(_reason: CoverBackupPauseReason): void {
    void _reason;
  }

  setViewportVolumeIds(
    _screen: CoverViewportScreenKey,
    _volumeIds: ReadonlySet<string>,
  ): void {
    void _screen;
    void _volumeIds;
  }

  notifyCoversChanged(): void {}

  startManualUpload(): void {}

  async schedulePostMetaRestore(_options: {
    readonly includeSecretBucket: boolean;
  }): Promise<void> {
    void _options;
  }

  startManualRestore(): void {}

  async cancelActiveOperation(): Promise<void> {}

  async deleteAllCloudCovers(_options: {
    readonly disableAutoUpload: boolean;
  }): Promise<{ readonly deletedFiles: number }> {
    void _options;
    return { deletedFiles: 0 };
  }

  async hydrateAndResume(): Promise<void> {}

  async waitForIdle(): Promise<void> {}

  async clearLocalStateForAccountChange(): Promise<void> {}

  async resetForTest(): Promise<void> {}

  dispose(): void {}
}
