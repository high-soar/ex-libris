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

export const DEFAULT_READER_SETTINGS_META_KEY = "defaultReaderSettingsJson";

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
  private queue: Promise<void> = Promise.resolve();

  constructor(database: ExLibrisDatabase = db) {
    this.database = database;
  }

  private enqueue<T>(operation: () => Promise<T>): Promise<T> {
    const run = this.queue.then(operation);
    this.queue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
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
      await this.database.syncMeta.delete(DEFAULT_READER_SETTINGS_META_KEY);
      return normalizeDefaultReaderSettingsBundle(undefined);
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

  saveDefaultSettings(settings: ReaderSettings): Promise<ReaderSettings> {
    return this.enqueue(async () => {
      const current = await this.readStoredBundleOrFallback();
      const saved = await this.writeBundle({
        settings: normalizeReaderSettings(settings),
        input: current.input,
      });
      return saved.settings;
    });
  }

  getInputSettings(): Promise<ReaderInputSettings> {
    return this.enqueue(async () => {
      const bundle = await this.readStoredBundleOrFallback();
      return bundle.input;
    });
  }

  saveInputSettings(input: ReaderInputSettings): Promise<ReaderInputSettings> {
    return this.enqueue(async () => {
      const current = await this.readStoredBundleOrFallback();
      const saved = await this.writeBundle({
        settings: current.settings,
        input: normalizeReaderInputSettings(input),
      });
      return saved.input;
    });
  }

  getShaderDefaults(): Promise<ShaderCorrectionParams> {
    return this.enqueue(async () => {
      const bundle = await this.readStoredBundleOrFallback();
      return { ...bundle.settings.shader };
    });
  }

  saveShaderDefaults(
    params: ShaderCorrectionParams,
  ): Promise<ShaderCorrectionParams> {
    return this.enqueue(async () => {
      const normalizedShader = normalizeShaderCorrectionParams(params);
      const current = await this.readStoredBundleOrFallback();
      const saved = await this.writeBundle({
        settings: {
          ...current.settings,
          shader: normalizedShader,
        },
        input: current.input,
      });
      return { ...saved.settings.shader };
    });
  }
}
