import type { DiagnosticLogger } from "../../diagnostics/types";
import type {
  CloudBackupCounts,
  CloudBackupKind,
} from "../../providers/sync/types";
import type { ExLibrisDatabase } from "../db";
import { db } from "../db";

export const CLOUD_BACKUP_SETTINGS_META_KEY = "cloudBackupSettingsJson";
export const CLOUD_BACKUP_SETTINGS_SCHEMA_VERSION = 1;

export interface CloudBackupSettings {
  readonly autoBackupEnabled: boolean;
  readonly includeSecretWings: boolean;
  readonly lastSuccessAt: number | null;
  readonly lastSuccessKind: CloudBackupKind | null;
  readonly lastSuccessByteSize: number | null;
  readonly lastSuccessContentHash: string | null;
  readonly lastSuccessCounts: CloudBackupCounts | null;
}

export interface RecordBackupSuccessInput {
  readonly lastSuccessAt: number;
  readonly lastSuccessKind: CloudBackupKind;
  readonly lastSuccessByteSize: number;
  readonly lastSuccessContentHash: string;
  readonly lastSuccessCounts: CloudBackupCounts;
}

export const DEFAULT_CLOUD_BACKUP_SETTINGS: CloudBackupSettings = {
  autoBackupEnabled: true,
  includeSecretWings: true,
  lastSuccessAt: null,
  lastSuccessKind: null,
  lastSuccessByteSize: null,
  lastSuccessContentHash: null,
  lastSuccessCounts: null,
};

export interface CloudBackupSettingsRepository {
  getSettings(): Promise<CloudBackupSettings>;
  setAutoBackupEnabled(enabled: boolean): Promise<CloudBackupSettings>;
  setIncludeSecretWings(enabled: boolean): Promise<CloudBackupSettings>;
  recordBackupSuccess(
    input: RecordBackupSuccessInput,
  ): Promise<CloudBackupSettings>;
}

export interface DexieCloudBackupSettingsRepositoryOptions {
  readonly logger?: DiagnosticLogger;
}

export class DexieCloudBackupSettingsRepository implements CloudBackupSettingsRepository {
  constructor(
    _database: ExLibrisDatabase = db,
    _options: DexieCloudBackupSettingsRepositoryOptions = {},
  ) {
    void _database;
    void _options;
  }

  async getSettings(): Promise<CloudBackupSettings> {
    throw new Error("Not implemented");
  }

  async setAutoBackupEnabled(_enabled: boolean): Promise<CloudBackupSettings> {
    void _enabled;
    throw new Error("Not implemented");
  }

  async setIncludeSecretWings(_enabled: boolean): Promise<CloudBackupSettings> {
    void _enabled;
    throw new Error("Not implemented");
  }

  async recordBackupSuccess(
    _input: RecordBackupSuccessInput,
  ): Promise<CloudBackupSettings> {
    void _input;
    throw new Error("Not implemented");
  }
}
