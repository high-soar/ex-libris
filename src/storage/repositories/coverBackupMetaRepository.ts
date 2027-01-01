import type { DiagnosticLogger } from "../../diagnostics/types";
import type {
  CoverBackupBucket,
  CoverManifestEntryRecord,
  CoverManifestPackRecord,
} from "../../providers/sync/coverPackTypes";
import { ExLibrisDatabase, db } from "../db";

export const COVER_BACKUP_LOCAL_MANIFEST_META_KEY =
  "coverBackupLocalManifestJson";
export const PENDING_COVER_RESTORE_META_KEY = "pendingCoverRestoreJson";
export const COVER_BACKUP_META_SCHEMA_VERSION = 1;

export interface LocalCoverBucketManifestCache {
  readonly manifestFileId: string;
  readonly updatedAt: number;
  readonly packs: readonly CoverManifestPackRecord[];
  readonly entries: readonly CoverManifestEntryRecord[];
}

export interface CoverBackupLocalManifestCache {
  readonly accountKey: string | null;
  readonly buckets: {
    readonly b0?: LocalCoverBucketManifestCache;
    readonly b1?: LocalCoverBucketManifestCache;
  };
}

export type PendingCoverRestoreSource = "meta-restore" | "manual";

export interface PendingCoverRestoreState {
  readonly includeSecretBucket: boolean;
  readonly requestedAt: number;
  readonly source: PendingCoverRestoreSource;
}

export interface CoverBackupMetaRepository {
  getLocalManifestCache(): Promise<CoverBackupLocalManifestCache | null>;
  saveLocalManifestCache(
    cache: CoverBackupLocalManifestCache,
  ): Promise<CoverBackupLocalManifestCache>;
  setBucketManifestCache(
    accountKey: string | null,
    bucket: CoverBackupBucket,
    bucketCache: LocalCoverBucketManifestCache | null,
  ): Promise<CoverBackupLocalManifestCache | null>;
  clearLocalManifestCache(): Promise<void>;
  getPendingCoverRestore(): Promise<PendingCoverRestoreState | null>;
  savePendingCoverRestore(
    state: PendingCoverRestoreState,
  ): Promise<PendingCoverRestoreState>;
  clearPendingCoverRestore(): Promise<void>;
  clearAllForAccountChange(): Promise<void>;
}

export interface DexieCoverBackupMetaRepositoryOptions {
  readonly logger?: DiagnosticLogger;
}

export class DexieCoverBackupMetaRepository implements CoverBackupMetaRepository {
  constructor(
    _database: ExLibrisDatabase = db,
    _options: DexieCoverBackupMetaRepositoryOptions = {},
  ) {}

  async getLocalManifestCache(): Promise<CoverBackupLocalManifestCache | null> {
    throw new Error("Not implemented");
  }

  async saveLocalManifestCache(
    _cache: CoverBackupLocalManifestCache,
  ): Promise<CoverBackupLocalManifestCache> {
    throw new Error("Not implemented");
  }

  async setBucketManifestCache(
    _accountKey: string | null,
    _bucket: CoverBackupBucket,
    _bucketCache: LocalCoverBucketManifestCache | null,
  ): Promise<CoverBackupLocalManifestCache | null> {
    throw new Error("Not implemented");
  }

  async clearLocalManifestCache(): Promise<void> {
    throw new Error("Not implemented");
  }

  async getPendingCoverRestore(): Promise<PendingCoverRestoreState | null> {
    throw new Error("Not implemented");
  }

  async savePendingCoverRestore(
    _state: PendingCoverRestoreState,
  ): Promise<PendingCoverRestoreState> {
    throw new Error("Not implemented");
  }

  async clearPendingCoverRestore(): Promise<void> {
    throw new Error("Not implemented");
  }

  async clearAllForAccountChange(): Promise<void> {
    throw new Error("Not implemented");
  }
}
