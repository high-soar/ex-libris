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

export class DexieMetadataSettingsRepository implements MetadataSettingsRepository {
  constructor(
    _database: ExLibrisDatabase = db,
    _options: DexieMetadataSettingsRepositoryOptions = {},
  ) {}

  getSettings(): Promise<MetadataSettings> {
    return Promise.resolve({ googleBooksApiKey: "stub" });
  }

  saveGoogleBooksApiKey(_apiKey: string | null): Promise<MetadataSettings> {
    return Promise.resolve({ googleBooksApiKey: "stub" });
  }

  clearGoogleBooksApiKey(): Promise<MetadataSettings> {
    return Promise.resolve({ googleBooksApiKey: "stub" });
  }
}
