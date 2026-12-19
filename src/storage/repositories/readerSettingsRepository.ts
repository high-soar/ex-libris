import { diagnosticLogger } from "../../diagnostics/diagnosticLogger";
import type { DiagnosticLogger } from "../../diagnostics/types";
import {
  normalizeDefaultReaderSettingsBundle,
  normalizeReaderSettings,
  parseStoredDefaultReaderSettingsBundleJson,
  serializeDefaultReaderSettingsV3,
} from "../../shared/reader/readerSettings";
import { normalizeReaderInputSettings } from "../../shared/reader/tapZone";
import type {
  ReaderDefaultSettingsBundle,
  ReaderInputSettings,
} from "../../shared/reader/types";
import { normalizeShaderCorrectionParams } from "../../webgl/shaderParams";
import type { ReaderSettings, ShaderCorrectionParams } from "../../webgl/types";
import { ExLibrisDatabase, db } from "../db";
import { logStorageCorruption } from "../storageDiagnostics";

export const DEFAULT_READER_SETTINGS_META_KEY = "defaultReaderSettingsJson";

export interface DexieReaderSettingsRepositoryOptions {
  readonly logger?: DiagnosticLogger;
}

export interface ReaderSettingsRepository {
  getDefaultSettingsBundle(): Promise<ReaderDefaultSettingsBundle>;
  saveDefaultSettingsBundle(
    bundle: ReaderDefaultSettingsBundle,
  ): Promise<ReaderDefaultSettingsBundle>;
  getDefaultSettings(): Promise<ReaderSettings>;
  saveDefaultSettings(settings: ReaderSettings): Promise<ReaderSettings>;
  getInputSettings(): Promise<ReaderInputSettings>;
  saveInputSettings(input: ReaderInputSettings): Promise<ReaderInputSettings>;
  getShaderDefaults(): Promise<ShaderCorrectionParams>;
  saveShaderDefaults(
    params: ShaderCorrectionParams,
  ): Promise<ShaderCorrectionParams>;
}

export class DexieReaderSettingsRepository implements ReaderSettingsRepository {
  private readonly database: ExLibrisDatabase;
  private readonly logger: DiagnosticLogger;
  private queue: Promise<void> = Promise.resolve();

  constructor(
    database: ExLibrisDatabase = db,
    options: DexieReaderSettingsRepositoryOptions = {},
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

  private async deleteCorruptedAndFallback(): Promise<ReaderDefaultSettingsBundle> {
    await this.database.syncMeta.delete(DEFAULT_READER_SETTINGS_META_KEY);
    logStorageCorruption({
      logger: this.logger,
      table: "syncMeta",
      count: 1,
      reason: "invalid-json",
      action: "deleted",
    });
    return normalizeDefaultReaderSettingsBundle(undefined);
  }

  private async readStoredBundleOrFallback(): Promise<ReaderDefaultSettingsBundle> {
    const record = await this.database.syncMeta.get(
      DEFAULT_READER_SETTINGS_META_KEY,
    );
    if (!record) {
      return normalizeDefaultReaderSettingsBundle(undefined);
    }

    const parsed = parseStoredDefaultReaderSettingsBundleJson(record.value);
    if (parsed === null) {
      return this.deleteCorruptedAndFallback();
    }

    return parsed;
  }

  private async writeBundle(
    bundle: ReaderDefaultSettingsBundle,
  ): Promise<ReaderDefaultSettingsBundle> {
    const normalized = normalizeDefaultReaderSettingsBundle(bundle);
    await this.database.syncMeta.put({
      key: DEFAULT_READER_SETTINGS_META_KEY,
      value: serializeDefaultReaderSettingsV3(normalized),
    });
    return normalized;
  }

  private updateBundle(
    updater: (
      current: ReaderDefaultSettingsBundle,
    ) => ReaderDefaultSettingsBundle,
  ): Promise<ReaderDefaultSettingsBundle> {
    return this.enqueue(async () => {
      const current = await this.readStoredBundleOrFallback();
      return this.writeBundle(updater(current));
    });
  }

  getDefaultSettingsBundle(): Promise<ReaderDefaultSettingsBundle> {
    return this.enqueue(() => this.readStoredBundleOrFallback());
  }

  saveDefaultSettingsBundle(
    bundle: ReaderDefaultSettingsBundle,
  ): Promise<ReaderDefaultSettingsBundle> {
    return this.enqueue(() => this.writeBundle(bundle));
  }

  getDefaultSettings(): Promise<ReaderSettings> {
    return this.enqueue(async () => {
      const bundle = await this.readStoredBundleOrFallback();
      return bundle.settings;
    });
  }

  async saveDefaultSettings(settings: ReaderSettings): Promise<ReaderSettings> {
    const saved = await this.updateBundle((current) => ({
      settings: normalizeReaderSettings(settings),
      input: current.input,
    }));
    return saved.settings;
  }

  getInputSettings(): Promise<ReaderInputSettings> {
    return this.enqueue(async () => {
      const bundle = await this.readStoredBundleOrFallback();
      return bundle.input;
    });
  }

  async saveInputSettings(
    input: ReaderInputSettings,
  ): Promise<ReaderInputSettings> {
    const saved = await this.updateBundle((current) => ({
      settings: current.settings,
      input: normalizeReaderInputSettings(input),
    }));
    return saved.input;
  }

  getShaderDefaults(): Promise<ShaderCorrectionParams> {
    return this.enqueue(async () => {
      const bundle = await this.readStoredBundleOrFallback();
      return { ...bundle.settings.shader };
    });
  }

  async saveShaderDefaults(
    params: ShaderCorrectionParams,
  ): Promise<ShaderCorrectionParams> {
    const saved = await this.updateBundle((current) => ({
      settings: {
        ...current.settings,
        shader: normalizeShaderCorrectionParams(params),
      },
      input: current.input,
    }));
    return { ...saved.settings.shader };
  }
}
