import type { DiagnosticLogger } from "../../diagnostics/types";
import type { CoverExtractionScheduler } from "../../engine/cover/types";
import type { ExLibrisDatabase } from "../../storage/db";
import type { StorageHealthSnapshot } from "../../storage/storageHealthStore";
import type { MetadataEnrichmentScheduler } from "../metadata/types";
import type { DecompressBackupOptions } from "./backupCompression";
import type {
  CloudBackupCounts,
  CloudBackupDataV1,
  CloudBackupMetadata,
  CloudBackupPayloadV1,
  CloudBackupRestoreResult,
  CloudBackupScheduler,
  DriveAppDataClient,
} from "./types";

export interface CloudBackupRestoreDeps {
  readonly metadata: CloudBackupMetadata;
  readonly database: ExLibrisDatabase;
  readonly driveAppDataClient: Pick<DriveAppDataClient, "downloadBackup">;
  readonly cloudBackupScheduler: Pick<
    CloudBackupScheduler,
    "pause" | "resume" | "waitForIdle" | "applyRestoredBaseline"
  >;
  readonly coverExtractionScheduler: Pick<
    CoverExtractionScheduler,
    "pause" | "resume" | "syncQueue"
  >;
  readonly metadataEnrichmentScheduler: Pick<
    MetadataEnrichmentScheduler,
    "pause" | "resume" | "syncQueue"
  >;
  readonly getStorageHealth: () => StorageHealthSnapshot;
  readonly hideSecretMode: () => void;
  readonly resetBookshelfUiState: () => void;
  readonly resetDriveSyncState: () => void;
  readonly resetReaderNavigationIntent: () => void;
  readonly refreshStorageDiagnostics: () => Promise<unknown>;
  readonly signal?: AbortSignal;
  readonly logger?: DiagnosticLogger;
  readonly now?: () => number;
  readonly decompressOptions?: DecompressBackupOptions;
}

export function validateBackupDataForRestore(_data: CloudBackupDataV1): void {
  void _data;
  throw new Error("not implemented");
}

export async function restoreBackupPayloadToDatabase(
  _database: ExLibrisDatabase,
  _payload: CloudBackupPayloadV1,
): Promise<CloudBackupCounts> {
  void _database;
  void _payload;
  throw new Error("not implemented");
}

export async function runCloudBackupRestore(
  _deps: CloudBackupRestoreDeps,
): Promise<CloudBackupRestoreResult> {
  void _deps;
  throw new Error("not implemented");
}
