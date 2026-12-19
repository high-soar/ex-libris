import type Dexie from "dexie";
import { diagnosticLogger } from "../diagnostics/diagnosticLogger";
import type { DiagnosticLogger } from "../diagnostics/types";
import { ExLibrisDatabase, db } from "./db";

export type DatabaseOpenFailureHealthKind = "migration-error" | "db-error";

export interface ClassifiedDatabaseOpenError {
  readonly healthKind: DatabaseOpenFailureHealthKind;
  readonly errorCode: string;
}

export type DatabaseOpenResult =
  | {
      readonly ok: true;
      readonly dbVersion: number;
    }
  | {
      readonly ok: false;
      readonly dbVersion: number;
      readonly healthKind: DatabaseOpenFailureHealthKind;
      readonly errorCode: string;
    };

export interface AttachDatabaseLifecycleGuardsOptions {
  readonly database?: ExLibrisDatabase;
  readonly logger?: DiagnosticLogger;
}

export interface OpenDatabaseSafelyOptions {
  readonly database?: ExLibrisDatabase;
  readonly logger?: DiagnosticLogger;
}

const MIGRATION_ERROR_NAMES: ReadonlySet<string> = new Set([
  "VersionError",
  "UpgradeError",
  "SchemaError",
]);

const guardedDatabases = new WeakSet<Dexie>();
const inFlightOpens = new WeakMap<Dexie, Promise<DatabaseOpenResult>>();

function extractErrorName(value: unknown): string | null {
  if (typeof value !== "object" || value === null) {
    return null;
  }
  const candidate = (value as { name?: unknown }).name;
  return typeof candidate === "string" && candidate.trim().length > 0
    ? candidate.trim()
    : null;
}

function extractInnerError(value: unknown): unknown {
  if (typeof value !== "object" || value === null) {
    return undefined;
  }
  return (value as { inner?: unknown }).inner;
}

export function classifyDatabaseOpenError(
  error: unknown,
): ClassifiedDatabaseOpenError {
  const primaryName = extractErrorName(error);
  const innerName = extractErrorName(extractInnerError(error));

  if (primaryName !== null && MIGRATION_ERROR_NAMES.has(primaryName)) {
    return { healthKind: "migration-error", errorCode: primaryName };
  }
  if (innerName !== null && MIGRATION_ERROR_NAMES.has(innerName)) {
    return { healthKind: "migration-error", errorCode: innerName };
  }
  return {
    healthKind: "db-error",
    errorCode: primaryName ?? innerName ?? "UnknownDatabaseError",
  };
}

export function attachDatabaseLifecycleGuards(
  options: AttachDatabaseLifecycleGuardsOptions = {},
): void {
  const database = options.database ?? db;
  if (guardedDatabases.has(database)) {
    return;
  }
  guardedDatabases.add(database);

  const logger = options.logger ?? diagnosticLogger;

  database.on("blocked", () => {
    logger.warn(
      "storage",
      "IndexedDB upgrade blocked by another connection",
      `db=v${database.verno}`,
    );
  });

  database.on("versionchange", () => {
    logger.warn(
      "storage",
      "IndexedDB versionchange detected; closing connection safely",
      `db=v${database.verno}`,
    );
    database.close({ disableAutoOpen: false });
    return false;
  });
}

export function openDatabaseSafely(
  options: OpenDatabaseSafelyOptions = {},
): Promise<DatabaseOpenResult> {
  const database = options.database ?? db;
  const logger = options.logger ?? diagnosticLogger;

  attachDatabaseLifecycleGuards({ database, logger });

  const existing = inFlightOpens.get(database);
  if (existing !== undefined) {
    return existing;
  }

  const run = (async (): Promise<DatabaseOpenResult> => {
    try {
      await database.open();
      return {
        ok: true,
        dbVersion: database.verno,
      };
    } catch (error: unknown) {
      const classified = classifyDatabaseOpenError(error);
      logger.error(
        "storage",
        `IndexedDB open failed (kind=${classified.healthKind}, code=${classified.errorCode}, db=v${database.verno})`,
      );
      return {
        ok: false,
        dbVersion: database.verno,
        healthKind: classified.healthKind,
        errorCode: classified.errorCode,
      };
    }
  })().finally(() => {
    inFlightOpens.delete(database);
  });

  inFlightOpens.set(database, run);
  return run;
}
