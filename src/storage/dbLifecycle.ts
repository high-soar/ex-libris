import type { DiagnosticLogger } from "../diagnostics/types";
import type { ExLibrisDatabase } from "./db";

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

export function classifyDatabaseOpenError(
  _error: unknown,
): ClassifiedDatabaseOpenError {
  return { healthKind: "db-error", errorCode: "StubError" };
}

export function attachDatabaseLifecycleGuards(
  _options: AttachDatabaseLifecycleGuardsOptions = {},
): void {
  // TDD Red stub
}

export async function openDatabaseSafely(
  _options: OpenDatabaseSafelyOptions = {},
): Promise<DatabaseOpenResult> {
  return { ok: true, dbVersion: 0 };
}
