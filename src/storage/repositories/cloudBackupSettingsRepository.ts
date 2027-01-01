import { diagnosticLogger } from "../../diagnostics/diagnosticLogger";
import type { DiagnosticLogger } from "../../diagnostics/types";
import type { RecordCoverBackupSuccessInput } from "../../providers/sync/coverPackTypes";
import type {
  CloudBackupCounts,
  CloudBackupKind,
  RecordBackupSuccessInput,
} from "../../providers/sync/types";
import { ExLibrisDatabase, db } from "../db";
import {
  type StorageCorruptionReason,
  logStorageCorruption,
} from "../storageDiagnostics";

export type { RecordBackupSuccessInput, RecordCoverBackupSuccessInput };

export const CLOUD_BACKUP_SETTINGS_META_KEY = "cloudBackupSettingsJson";
export const CLOUD_BACKUP_SETTINGS_SCHEMA_VERSION = 1;

const CONTENT_HASH_PATTERN = /^[0-9a-f]{64}$/;
const COUNT_KEYS = [
  "roots",
  "series",
  "volumes",
  "progress",
  "collections",
  "seriesCollections",
  "bookmarks",
] as const;

export interface CloudBackupSettings {
  readonly autoBackupEnabled: boolean;
  readonly includeSecretWings: boolean;
  readonly coverBackupEnabled: boolean;
  readonly lastSuccessAt: number | null;
  readonly lastSuccessKind: CloudBackupKind | null;
  readonly lastSuccessByteSize: number | null;
  readonly lastSuccessContentHash: string | null;
  readonly lastSuccessCounts: CloudBackupCounts | null;
  readonly lastCoverBackupAt: number | null;
  readonly lastCoverBackupCount: number | null;
  readonly lastCoverBackupBytes: number | null;
}

export const DEFAULT_CLOUD_BACKUP_SETTINGS: CloudBackupSettings = {
  autoBackupEnabled: true,
  includeSecretWings: true,
  coverBackupEnabled: true,
  lastSuccessAt: null,
  lastSuccessKind: null,
  lastSuccessByteSize: null,
  lastSuccessContentHash: null,
  lastSuccessCounts: null,
  lastCoverBackupAt: null,
  lastCoverBackupCount: null,
  lastCoverBackupBytes: null,
};

export interface CloudBackupSettingsRepository {
  getSettings(): Promise<CloudBackupSettings>;
  setAutoBackupEnabled(enabled: boolean): Promise<CloudBackupSettings>;
  setIncludeSecretWings(enabled: boolean): Promise<CloudBackupSettings>;
  setCoverBackupEnabled(enabled: boolean): Promise<CloudBackupSettings>;
  recordBackupSuccess(
    input: RecordBackupSuccessInput,
  ): Promise<CloudBackupSettings>;
  clearLastBackupSuccess(): Promise<CloudBackupSettings>;
  recordCoverBackupSuccess(
    input: RecordCoverBackupSuccessInput,
  ): Promise<CloudBackupSettings>;
  clearLastCoverBackupSuccess(): Promise<CloudBackupSettings>;
}

export interface DexieCloudBackupSettingsRepositoryOptions {
  readonly logger?: DiagnosticLogger;
}

function hasOwn(obj: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function cloneSettings(settings: CloudBackupSettings): CloudBackupSettings {
  return {
    ...settings,
    lastSuccessCounts:
      settings.lastSuccessCounts !== null
        ? { ...settings.lastSuccessCounts }
        : null,
  };
}

function parseCounts(raw: unknown): CloudBackupCounts | null {
  if (!isPlainObject(raw)) {
    return null;
  }
  for (const key of COUNT_KEYS) {
    if (
      !hasOwn(raw, key) ||
      typeof raw[key] !== "number" ||
      !Number.isSafeInteger(raw[key]) ||
      raw[key] < 0
    ) {
      return null;
    }
  }
  return {
    roots: raw.roots as number,
    series: raw.series as number,
    volumes: raw.volumes as number,
    progress: raw.progress as number,
    collections: raw.collections as number,
    seriesCollections: raw.seriesCollections as number,
    bookmarks: raw.bookmarks as number,
  };
}

function parseStoredSettings(
  rawValue: string,
):
  | { readonly ok: true; readonly settings: CloudBackupSettings }
  | { readonly ok: false; readonly reason: StorageCorruptionReason } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawValue);
  } catch {
    return { ok: false, reason: "invalid-json" };
  }

  if (
    !isPlainObject(parsed) ||
    !hasOwn(parsed, "version") ||
    parsed.version !== CLOUD_BACKUP_SETTINGS_SCHEMA_VERSION
  ) {
    return { ok: false, reason: "invalid-schema" };
  }

  const requiredKeys = [
    "autoBackupEnabled",
    "includeSecretWings",
    "lastSuccessAt",
    "lastSuccessKind",
    "lastSuccessByteSize",
    "lastSuccessContentHash",
    "lastSuccessCounts",
  ] as const;
  for (const key of requiredKeys) {
    if (!hasOwn(parsed, key)) {
      return { ok: false, reason: "invalid-schema" };
    }
  }

  if (
    typeof parsed.autoBackupEnabled !== "boolean" ||
    typeof parsed.includeSecretWings !== "boolean"
  ) {
    return { ok: false, reason: "invalid-schema" };
  }

  const lastSuccessAt = parsed.lastSuccessAt;
  if (
    lastSuccessAt !== null &&
    (typeof lastSuccessAt !== "number" ||
      !Number.isFinite(lastSuccessAt) ||
      lastSuccessAt < 0)
  ) {
    return { ok: false, reason: "invalid-schema" };
  }

  const lastSuccessKind = parsed.lastSuccessKind;
  if (
    lastSuccessKind !== null &&
    lastSuccessKind !== "auto" &&
    lastSuccessKind !== "manual"
  ) {
    return { ok: false, reason: "invalid-schema" };
  }

  const lastSuccessByteSize = parsed.lastSuccessByteSize;
  if (
    lastSuccessByteSize !== null &&
    (typeof lastSuccessByteSize !== "number" ||
      !Number.isSafeInteger(lastSuccessByteSize) ||
      lastSuccessByteSize < 0)
  ) {
    return { ok: false, reason: "invalid-schema" };
  }

  const lastSuccessContentHash = parsed.lastSuccessContentHash;
  if (
    lastSuccessContentHash !== null &&
    (typeof lastSuccessContentHash !== "string" ||
      !CONTENT_HASH_PATTERN.test(lastSuccessContentHash))
  ) {
    return { ok: false, reason: "invalid-schema" };
  }

  let lastSuccessCounts: CloudBackupCounts | null = null;
  if (parsed.lastSuccessCounts !== null) {
    const parsedCounts = parseCounts(parsed.lastSuccessCounts);
    if (parsedCounts === null) {
      return { ok: false, reason: "invalid-schema" };
    }
    lastSuccessCounts = parsedCounts;
  }

  return {
    ok: true,
    settings: {
      autoBackupEnabled: parsed.autoBackupEnabled,
      includeSecretWings: parsed.includeSecretWings,
      coverBackupEnabled: true,
      lastSuccessAt,
      lastSuccessKind,
      lastSuccessByteSize,
      lastSuccessContentHash,
      lastSuccessCounts,
      lastCoverBackupAt: null,
      lastCoverBackupCount: null,
      lastCoverBackupBytes: null,
    },
  };
}

export class DexieCloudBackupSettingsRepository implements CloudBackupSettingsRepository {
  private readonly database: ExLibrisDatabase;
  private readonly logger: DiagnosticLogger;
  private queue: Promise<void> = Promise.resolve();

  constructor(
    database: ExLibrisDatabase = db,
    options: DexieCloudBackupSettingsRepositoryOptions = {},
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

  private async deleteCorruptedAndFallback(
    reason: StorageCorruptionReason,
  ): Promise<CloudBackupSettings> {
    await this.database.syncMeta.delete(CLOUD_BACKUP_SETTINGS_META_KEY);
    logStorageCorruption({
      logger: this.logger,
      table: "syncMeta",
      count: 1,
      reason,
      action: "deleted",
    });
    return cloneSettings(DEFAULT_CLOUD_BACKUP_SETTINGS);
  }

  private async readSettingsInternal(): Promise<CloudBackupSettings> {
    const record = await this.database.syncMeta.get(
      CLOUD_BACKUP_SETTINGS_META_KEY,
    );
    if (!record) {
      return cloneSettings(DEFAULT_CLOUD_BACKUP_SETTINGS);
    }
    const parsed = parseStoredSettings(record.value);
    if (!parsed.ok) {
      return this.deleteCorruptedAndFallback(parsed.reason);
    }
    return cloneSettings(parsed.settings);
  }

  private async writeSettingsInternal(
    settings: CloudBackupSettings,
  ): Promise<CloudBackupSettings> {
    const normalized = cloneSettings(settings);
    await this.database.syncMeta.put({
      key: CLOUD_BACKUP_SETTINGS_META_KEY,
      value: JSON.stringify({
        version: CLOUD_BACKUP_SETTINGS_SCHEMA_VERSION,
        ...normalized,
      }),
    });
    return normalized;
  }

  getSettings(): Promise<CloudBackupSettings> {
    return this.enqueue(() => this.readSettingsInternal());
  }

  setAutoBackupEnabled(enabled: boolean): Promise<CloudBackupSettings> {
    return this.enqueue(async () => {
      const current = await this.readSettingsInternal();
      return this.writeSettingsInternal({
        ...current,
        autoBackupEnabled: enabled,
      });
    });
  }

  setIncludeSecretWings(enabled: boolean): Promise<CloudBackupSettings> {
    return this.enqueue(async () => {
      const current = await this.readSettingsInternal();
      return this.writeSettingsInternal({
        ...current,
        includeSecretWings: enabled,
      });
    });
  }

  async setCoverBackupEnabled(_enabled: boolean): Promise<CloudBackupSettings> {
    throw new Error("Not implemented");
  }

  recordBackupSuccess(
    input: RecordBackupSuccessInput,
  ): Promise<CloudBackupSettings> {
    return this.enqueue(async () => {
      const current = await this.readSettingsInternal();
      return this.writeSettingsInternal({
        ...current,
        lastSuccessAt: input.lastSuccessAt,
        lastSuccessKind: input.lastSuccessKind,
        lastSuccessByteSize: input.lastSuccessByteSize,
        lastSuccessContentHash: input.lastSuccessContentHash,
        lastSuccessCounts: { ...input.lastSuccessCounts },
      });
    });
  }

  clearLastBackupSuccess(): Promise<CloudBackupSettings> {
    return this.enqueue(async () => {
      const current = await this.readSettingsInternal();
      const hasAnyLastSuccess = [
        current.lastSuccessAt,
        current.lastSuccessKind,
        current.lastSuccessByteSize,
        current.lastSuccessContentHash,
        current.lastSuccessCounts,
      ].some((value) => value !== null);
      if (!hasAnyLastSuccess) {
        return current;
      }
      return this.writeSettingsInternal({
        ...current,
        lastSuccessAt: null,
        lastSuccessKind: null,
        lastSuccessByteSize: null,
        lastSuccessContentHash: null,
        lastSuccessCounts: null,
      });
    });
  }

  async recordCoverBackupSuccess(
    _input: RecordCoverBackupSuccessInput,
  ): Promise<CloudBackupSettings> {
    throw new Error("Not implemented");
  }

  async clearLastCoverBackupSuccess(): Promise<CloudBackupSettings> {
    throw new Error("Not implemented");
  }
}
