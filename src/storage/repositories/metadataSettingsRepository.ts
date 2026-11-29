import { diagnosticLogger } from "../../diagnostics/diagnosticLogger";
import type { DiagnosticLogger } from "../../diagnostics/types";
import { ExLibrisDatabase, db } from "../db";

export const METADATA_SETTINGS_META_KEY = "metadataSettingsJson";

export interface MetadataSettings {
  readonly googleBooksApiKey: string | null;
}

export interface MetadataSettingsRepository {
  getSettings(): Promise<MetadataSettings>;
  saveGoogleBooksApiKey(apiKey: string | null): Promise<MetadataSettings>;
  clearGoogleBooksApiKey(): Promise<MetadataSettings>;
}

export interface DexieMetadataSettingsRepositoryOptions {
  readonly logger?: DiagnosticLogger;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizeApiKey(apiKey: string | null): string | null {
  if (apiKey === null) {
    return null;
  }
  const trimmed = apiKey.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export class DexieMetadataSettingsRepository implements MetadataSettingsRepository {
  private readonly database: ExLibrisDatabase;
  private readonly logger: DiagnosticLogger;
  private queue: Promise<void> = Promise.resolve();

  constructor(
    database: ExLibrisDatabase = db,
    options: DexieMetadataSettingsRepositoryOptions = {},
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
    reason: string,
  ): Promise<MetadataSettings> {
    await this.database.syncMeta.delete(METADATA_SETTINGS_META_KEY);
    this.logger.warn(
      "metadata",
      "破損した書誌設定レコードを削除して初期値へフォールバックしました",
      reason,
    );
    return { googleBooksApiKey: null };
  }

  getSettings(): Promise<MetadataSettings> {
    return this.enqueue(async () => {
      const record = await this.database.syncMeta.get(
        METADATA_SETTINGS_META_KEY,
      );
      if (!record) {
        return { googleBooksApiKey: null };
      }

      let parsed: unknown;
      try {
        parsed = JSON.parse(record.value);
      } catch {
        return this.deleteCorruptedAndFallback("invalid-json");
      }

      if (!isPlainObject(parsed)) {
        return this.deleteCorruptedAndFallback("non-plain-object");
      }

      if (!Object.prototype.hasOwnProperty.call(parsed, "googleBooksApiKey")) {
        return this.deleteCorruptedAndFallback("missing-googleBooksApiKey");
      }

      const rawKey = parsed.googleBooksApiKey;
      if (rawKey !== null && typeof rawKey !== "string") {
        return this.deleteCorruptedAndFallback("invalid-googleBooksApiKey");
      }

      return { googleBooksApiKey: normalizeApiKey(rawKey) };
    });
  }

  saveGoogleBooksApiKey(apiKey: string | null): Promise<MetadataSettings> {
    return this.enqueue(async () => {
      const normalized = normalizeApiKey(apiKey);
      await this.database.syncMeta.put({
        key: METADATA_SETTINGS_META_KEY,
        value: JSON.stringify({
          version: 1,
          googleBooksApiKey: normalized,
        }),
      });
      return { googleBooksApiKey: normalized };
    });
  }

  clearGoogleBooksApiKey(): Promise<MetadataSettings> {
    return this.saveGoogleBooksApiKey(null);
  }
}
