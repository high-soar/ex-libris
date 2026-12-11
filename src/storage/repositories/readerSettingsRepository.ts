import {
  DEFAULT_READER_SETTINGS,
  normalizeDefaultReaderSettingsBundle,
  normalizeReaderSettings,
  parseStoredDefaultReaderSettingsBundleJson,
  parseStoredReaderSettingsJson,
  serializeDefaultReaderSettingsV3,
  serializeReaderSettingsV2,
} from "../../shared/reader/readerSettings";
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

  private async readStoredSettingsOrFallback(): Promise<ReaderSettings> {
    const record = await this.database.syncMeta.get(
      DEFAULT_READER_SETTINGS_META_KEY,
    );
    if (!record) {
      return normalizeReaderSettings(DEFAULT_READER_SETTINGS);
    }

    const parsed = parseStoredReaderSettingsJson(record.value);
    if (parsed === null) {
      await this.database.syncMeta.delete(DEFAULT_READER_SETTINGS_META_KEY);
      return normalizeReaderSettings(DEFAULT_READER_SETTINGS);
    }

    return parsed;
  }

  private async writeSettings(
    settings: ReaderSettings,
  ): Promise<ReaderSettings> {
    const normalized = normalizeReaderSettings(settings);
    await this.database.syncMeta.put({
      key: DEFAULT_READER_SETTINGS_META_KEY,
      value: serializeReaderSettingsV2(normalized),
    });
    return normalized;
  }

  getDefaultSettingsBundle(): Promise<ReaderDefaultSettingsBundle> {
    void normalizeDefaultReaderSettingsBundle;
    void parseStoredDefaultReaderSettingsBundleJson;
    return Promise.reject(new Error("Not implemented"));
  }

  saveDefaultSettingsBundle(
    _bundle: ReaderDefaultSettingsBundle,
  ): Promise<ReaderDefaultSettingsBundle> {
    void serializeDefaultReaderSettingsV3;
    return Promise.reject(new Error("Not implemented"));
  }

  getDefaultSettings(): Promise<ReaderSettings> {
    return this.enqueue(() => this.readStoredSettingsOrFallback());
  }

  saveDefaultSettings(settings: ReaderSettings): Promise<ReaderSettings> {
    return this.enqueue(() => this.writeSettings(settings));
  }

  getInputSettings(): Promise<ReaderInputSettings> {
    return Promise.reject(new Error("Not implemented"));
  }

  saveInputSettings(_input: ReaderInputSettings): Promise<ReaderInputSettings> {
    return Promise.reject(new Error("Not implemented"));
  }

  getShaderDefaults(): Promise<ShaderCorrectionParams> {
    return this.enqueue(async () => {
      const settings = await this.readStoredSettingsOrFallback();
      return { ...settings.shader };
    });
  }

  saveShaderDefaults(
    params: ShaderCorrectionParams,
  ): Promise<ShaderCorrectionParams> {
    return this.enqueue(async () => {
      const normalizedShader = normalizeShaderCorrectionParams(params);
      const current = await this.readStoredSettingsOrFallback();
      await this.writeSettings({
        ...current,
        shader: normalizedShader,
      });
      return normalizedShader;
    });
  }
}
