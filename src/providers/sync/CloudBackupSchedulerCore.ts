import type { DiagnosticLogger } from "../../diagnostics/types";
import type { CloudBackupSettingsRepository } from "../../storage/repositories/cloudBackupSettingsRepository";
import type { StorageHealthSnapshot } from "../../storage/storageHealthStore";
import type { RawBackupSourceData } from "./backupFormat";
import {
  BACKUP_AUTO_DEBOUNCE_MS,
  BACKUP_AUTO_KEEP_COUNT,
  BACKUP_AUTO_MIN_INTERVAL_MS,
  BACKUP_MANUAL_KEEP_COUNT,
  type CloudBackupAutoTrigger,
  type CloudBackupPauseReason,
  type CloudBackupProgressSnapshot,
  type CloudBackupRunResult,
  type CloudBackupScheduler,
  type DriveAppDataClient,
} from "./types";

export {
  BACKUP_AUTO_DEBOUNCE_MS,
  BACKUP_AUTO_KEEP_COUNT,
  BACKUP_AUTO_MIN_INTERVAL_MS,
  BACKUP_MANUAL_KEEP_COUNT,
};

export interface CloudBackupSchedulerDeps {
  readonly driveAppDataClient: DriveAppDataClient;
  readonly cloudBackupSettingsRepo: CloudBackupSettingsRepository;
  readonly readBackupSource: () => Promise<RawBackupSourceData>;
  readonly getStorageHealth: () => StorageHealthSnapshot;
  readonly appVersion: string;
  readonly logger?: DiagnosticLogger;
  readonly now?: () => number;
  readonly idGenerator?: () => string;
  readonly debounceMs?: number;
  readonly minIntervalMs?: number;
  readonly autoKeepCount?: number;
  readonly manualKeepCount?: number;
}

export class CloudBackupSchedulerCore implements CloudBackupScheduler {
  constructor(_deps: CloudBackupSchedulerDeps) {
    void _deps;
  }

  getSnapshot(): CloudBackupProgressSnapshot {
    throw new Error("Not implemented");
  }

  subscribeProgress(
    _listener: (snapshot: CloudBackupProgressSnapshot) => void,
  ): () => void {
    void _listener;
    throw new Error("Not implemented");
  }

  pause(_reason: CloudBackupPauseReason): void {
    void _reason;
    throw new Error("Not implemented");
  }

  resume(_reason: CloudBackupPauseReason): void {
    void _reason;
    throw new Error("Not implemented");
  }

  requestAutoBackup(_trigger: CloudBackupAutoTrigger): void {
    void _trigger;
    throw new Error("Not implemented");
  }

  notifyDataChanged(): void {
    throw new Error("Not implemented");
  }

  async runManualBackup(): Promise<CloudBackupRunResult> {
    throw new Error("Not implemented");
  }

  dispose(): void {
    throw new Error("Not implemented");
  }

  async resetForTest(): Promise<void> {
    throw new Error("Not implemented");
  }
}
