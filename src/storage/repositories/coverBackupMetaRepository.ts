import { diagnosticLogger } from "../../diagnostics/diagnosticLogger";
import type { DiagnosticLogger } from "../../diagnostics/types";
import { validateCoverManifestPacksAndEntries } from "../../providers/sync/coverPackFormat";
import type {
  CoverBackupBucket,
  CoverManifestEntryRecord,
  CoverManifestPackRecord,
} from "../../providers/sync/coverPackTypes";
import { ExLibrisDatabase, db } from "../db";
import {
  type StorageCorruptionReason,
  logStorageCorruption,
} from "../storageDiagnostics";

export const COVER_BACKUP_LOCAL_MANIFEST_META_KEY =
  "coverBackupLocalManifestJson";
export const PENDING_COVER_RESTORE_META_KEY = "pendingCoverRestoreJson";
export const COVER_BACKUP_META_SCHEMA_VERSION = 1;

const FORBIDDEN_JSON_KEYS: ReadonlySet<string> = new Set([
  "__proto__",
  "constructor",
  "prototype",
]);
const ALLOWED_BUCKET_KEYS: ReadonlySet<string> = new Set<CoverBackupBucket>([
  "b0",
  "b1",
]);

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

function hasOwn(obj: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

function hasAllOwnKeys(
  obj: Record<string, unknown>,
  keys: readonly string[],
): boolean {
  for (const key of keys) {
    if (!hasOwn(obj, key)) {
      return false;
    }
  }
  return true;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function cloneBucketCache(
  cache: LocalCoverBucketManifestCache,
): LocalCoverBucketManifestCache {
  return {
    manifestFileId: cache.manifestFileId,
    updatedAt: cache.updatedAt,
    packs: cache.packs.map((pack) => ({ ...pack })),
    entries: cache.entries.map((entry) => ({ ...entry })),
  };
}

function cloneLocalManifestCache(
  cache: CoverBackupLocalManifestCache,
): CoverBackupLocalManifestCache {
  const buckets: {
    b0?: LocalCoverBucketManifestCache;
    b1?: LocalCoverBucketManifestCache;
  } = {};
  if (cache.buckets.b0 !== undefined) {
    buckets.b0 = cloneBucketCache(cache.buckets.b0);
  }
  if (cache.buckets.b1 !== undefined) {
    buckets.b1 = cloneBucketCache(cache.buckets.b1);
  }
  return {
    accountKey: cache.accountKey,
    buckets,
  };
}

function parseJsonSafe(
  rawValue: string,
):
  | { readonly ok: true; readonly parsed: unknown }
  | { readonly ok: false; readonly reason: StorageCorruptionReason } {
  let hasForbiddenKey = false;
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawValue, (key, value: unknown) => {
      if (FORBIDDEN_JSON_KEYS.has(key)) {
        hasForbiddenKey = true;
      }
      return value;
    });
  } catch {
    return { ok: false, reason: "invalid-json" };
  }
  if (hasForbiddenKey) {
    return { ok: false, reason: "invalid-schema" };
  }
  return { ok: true, parsed };
}

function parseBucketCache(raw: unknown): LocalCoverBucketManifestCache | null {
  if (
    !isPlainObject(raw) ||
    !hasAllOwnKeys(raw, ["manifestFileId", "updatedAt", "packs", "entries"])
  ) {
    return null;
  }
  const { manifestFileId, updatedAt, packs, entries } = raw;
  if (
    !isNonEmptyString(manifestFileId) ||
    typeof updatedAt !== "number" ||
    !Number.isFinite(updatedAt) ||
    updatedAt < 0
  ) {
    return null;
  }

  const validated = validateCoverManifestPacksAndEntries(packs, entries);
  if (validated === null) {
    return null;
  }

  return {
    manifestFileId,
    updatedAt,
    packs: validated.packs,
    entries: validated.entries,
  };
}

function parseStoredLocalManifestCache(
  rawValue: string,
):
  | { readonly ok: true; readonly cache: CoverBackupLocalManifestCache }
  | { readonly ok: false; readonly reason: StorageCorruptionReason } {
  const jsonResult = parseJsonSafe(rawValue);
  if (!jsonResult.ok) {
    return jsonResult;
  }
  const parsed = jsonResult.parsed;
  if (
    !isPlainObject(parsed) ||
    !hasAllOwnKeys(parsed, ["version", "accountKey", "buckets"]) ||
    parsed.version !== COVER_BACKUP_META_SCHEMA_VERSION
  ) {
    return { ok: false, reason: "invalid-schema" };
  }

  const accountKey = parsed.accountKey;
  if (accountKey !== null && !isNonEmptyString(accountKey)) {
    return { ok: false, reason: "invalid-schema" };
  }

  const rawBuckets = parsed.buckets;
  if (!isPlainObject(rawBuckets)) {
    return { ok: false, reason: "invalid-schema" };
  }

  const buckets: {
    b0?: LocalCoverBucketManifestCache;
    b1?: LocalCoverBucketManifestCache;
  } = {};
  for (const key of Object.keys(rawBuckets)) {
    if (!ALLOWED_BUCKET_KEYS.has(key)) {
      return { ok: false, reason: "invalid-schema" };
    }
    const parsedBucket = parseBucketCache(rawBuckets[key]);
    if (parsedBucket === null) {
      return { ok: false, reason: "invalid-schema" };
    }
    buckets[key as CoverBackupBucket] = parsedBucket;
  }

  return {
    ok: true,
    cache: {
      accountKey,
      buckets,
    },
  };
}

function parseStoredPendingCoverRestore(
  rawValue: string,
):
  | { readonly ok: true; readonly state: PendingCoverRestoreState }
  | { readonly ok: false; readonly reason: StorageCorruptionReason } {
  const jsonResult = parseJsonSafe(rawValue);
  if (!jsonResult.ok) {
    return jsonResult;
  }
  const parsed = jsonResult.parsed;
  if (
    !isPlainObject(parsed) ||
    !hasAllOwnKeys(parsed, [
      "version",
      "includeSecretBucket",
      "requestedAt",
      "source",
    ]) ||
    parsed.version !== COVER_BACKUP_META_SCHEMA_VERSION
  ) {
    return { ok: false, reason: "invalid-schema" };
  }

  if (
    typeof parsed.includeSecretBucket !== "boolean" ||
    typeof parsed.requestedAt !== "number" ||
    !Number.isFinite(parsed.requestedAt) ||
    parsed.requestedAt < 0 ||
    (parsed.source !== "meta-restore" && parsed.source !== "manual")
  ) {
    return { ok: false, reason: "invalid-schema" };
  }

  return {
    ok: true,
    state: {
      includeSecretBucket: parsed.includeSecretBucket,
      requestedAt: parsed.requestedAt,
      source: parsed.source,
    },
  };
}

export class DexieCoverBackupMetaRepository implements CoverBackupMetaRepository {
  private readonly database: ExLibrisDatabase;
  private readonly logger: DiagnosticLogger;
  private queue: Promise<void> = Promise.resolve();

  constructor(
    database: ExLibrisDatabase = db,
    options: DexieCoverBackupMetaRepositoryOptions = {},
  ) {
    this.database = database;
    this.logger = options.logger ?? diagnosticLogger;
  }

  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const run = this.queue.then(operation);
    this.queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  }

  private async deleteCorruptedKey(
    metaKey: string,
    reason: StorageCorruptionReason,
  ): Promise<null> {
    await this.database.syncMeta.delete(metaKey);
    logStorageCorruption({
      logger: this.logger,
      table: "syncMeta",
      count: 1,
      reason,
      action: "deleted",
    });
    return null;
  }

  private async readLocalManifestCacheInternal(): Promise<CoverBackupLocalManifestCache | null> {
    const record = await this.database.syncMeta.get(
      COVER_BACKUP_LOCAL_MANIFEST_META_KEY,
    );
    if (!record) {
      return null;
    }
    const parsed = parseStoredLocalManifestCache(record.value);
    if (!parsed.ok) {
      return this.deleteCorruptedKey(
        COVER_BACKUP_LOCAL_MANIFEST_META_KEY,
        parsed.reason,
      );
    }
    return cloneLocalManifestCache(parsed.cache);
  }

  private async writeLocalManifestCacheInternal(
    cache: CoverBackupLocalManifestCache,
  ): Promise<CoverBackupLocalManifestCache> {
    const normalized = cloneLocalManifestCache(cache);
    await this.database.syncMeta.put({
      key: COVER_BACKUP_LOCAL_MANIFEST_META_KEY,
      value: JSON.stringify({
        version: COVER_BACKUP_META_SCHEMA_VERSION,
        ...normalized,
      }),
    });
    return normalized;
  }

  getLocalManifestCache(): Promise<CoverBackupLocalManifestCache | null> {
    return this.enqueue(() => this.readLocalManifestCacheInternal());
  }

  saveLocalManifestCache(
    cache: CoverBackupLocalManifestCache,
  ): Promise<CoverBackupLocalManifestCache> {
    return this.enqueue(() => this.writeLocalManifestCacheInternal(cache));
  }

  setBucketManifestCache(
    accountKey: string | null,
    bucket: CoverBackupBucket,
    bucketCache: LocalCoverBucketManifestCache | null,
  ): Promise<CoverBackupLocalManifestCache | null> {
    return this.enqueue(async () => {
      const existing = await this.readLocalManifestCacheInternal();
      const nextBuckets: {
        b0?: LocalCoverBucketManifestCache;
        b1?: LocalCoverBucketManifestCache;
      } =
        existing !== null && existing.accountKey === accountKey
          ? { ...existing.buckets }
          : {};

      if (bucketCache === null) {
        delete nextBuckets[bucket];
      } else {
        nextBuckets[bucket] = cloneBucketCache(bucketCache);
      }

      if (nextBuckets.b0 === undefined && nextBuckets.b1 === undefined) {
        await this.database.syncMeta.delete(
          COVER_BACKUP_LOCAL_MANIFEST_META_KEY,
        );
        return null;
      }

      return this.writeLocalManifestCacheInternal({
        accountKey,
        buckets: nextBuckets,
      });
    });
  }

  clearLocalManifestCache(): Promise<void> {
    return this.enqueue(async () => {
      await this.database.syncMeta.delete(COVER_BACKUP_LOCAL_MANIFEST_META_KEY);
    });
  }

  getPendingCoverRestore(): Promise<PendingCoverRestoreState | null> {
    return this.enqueue(async () => {
      const record = await this.database.syncMeta.get(
        PENDING_COVER_RESTORE_META_KEY,
      );
      if (!record) {
        return null;
      }
      const parsed = parseStoredPendingCoverRestore(record.value);
      if (!parsed.ok) {
        return this.deleteCorruptedKey(
          PENDING_COVER_RESTORE_META_KEY,
          parsed.reason,
        );
      }
      return { ...parsed.state };
    });
  }

  savePendingCoverRestore(
    state: PendingCoverRestoreState,
  ): Promise<PendingCoverRestoreState> {
    return this.enqueue(async () => {
      const normalized: PendingCoverRestoreState = {
        includeSecretBucket: state.includeSecretBucket,
        requestedAt: state.requestedAt,
        source: state.source,
      };
      await this.database.syncMeta.put({
        key: PENDING_COVER_RESTORE_META_KEY,
        value: JSON.stringify({
          version: COVER_BACKUP_META_SCHEMA_VERSION,
          ...normalized,
        }),
      });
      return normalized;
    });
  }

  clearPendingCoverRestore(): Promise<void> {
    return this.enqueue(async () => {
      await this.database.syncMeta.delete(PENDING_COVER_RESTORE_META_KEY);
    });
  }

  clearAllForAccountChange(): Promise<void> {
    return this.enqueue(async () => {
      await this.database.transaction(
        "rw",
        this.database.syncMeta,
        async () => {
          await this.database.syncMeta.bulkDelete([
            COVER_BACKUP_LOCAL_MANIFEST_META_KEY,
            PENDING_COVER_RESTORE_META_KEY,
          ]);
        },
      );
    });
  }
}
