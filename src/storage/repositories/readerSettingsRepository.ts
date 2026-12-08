import {
  DEFAULT_READER_SETTINGS,
  normalizeReaderSettings,
} from "../../shared/reader/readerSettings";
import {
  DEFAULT_SHADER_CORRECTION_PARAMS,
  normalizeShaderCorrectionParams,
} from "../../webgl/shaderParams";
import type { ReaderSettings, ShaderCorrectionParams } from "../../webgl/types";
import { ExLibrisDatabase, db } from "../db";

export const DEFAULT_READER_SETTINGS_META_KEY = "defaultReaderSettingsJson";

export interface ReaderSettingsRepository {
  getDefaultSettings(): Promise<ReaderSettings>;
  saveDefaultSettings(settings: ReaderSettings): Promise<ReaderSettings>;
  getShaderDefaults(): Promise<ShaderCorrectionParams>;
  saveShaderDefaults(
    params: ShaderCorrectionParams,
  ): Promise<ShaderCorrectionParams>;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export class DexieReaderSettingsRepository implements ReaderSettingsRepository {
  private readonly database: ExLibrisDatabase;

  constructor(database: ExLibrisDatabase = db) {
    this.database = database;
  }

  async getDefaultSettings(): Promise<ReaderSettings> {
    return normalizeReaderSettings(DEFAULT_READER_SETTINGS);
  }

  async saveDefaultSettings(
    _settings: ReaderSettings,
  ): Promise<ReaderSettings> {
    return normalizeReaderSettings(DEFAULT_READER_SETTINGS);
  }

  private async deleteCorruptedAndFallback(): Promise<ShaderCorrectionParams> {
    await this.database.syncMeta.delete(DEFAULT_READER_SETTINGS_META_KEY);
    return { ...DEFAULT_SHADER_CORRECTION_PARAMS };
  }

  async getShaderDefaults(): Promise<ShaderCorrectionParams> {
    const record = await this.database.syncMeta.get(
      DEFAULT_READER_SETTINGS_META_KEY,
    );
    if (!record) {
      return { ...DEFAULT_SHADER_CORRECTION_PARAMS };
    }

    let parsed: unknown;
    try {
      parsed = JSON.parse(record.value);
    } catch {
      return this.deleteCorruptedAndFallback();
    }

    if (!isPlainObject(parsed)) {
      return this.deleteCorruptedAndFallback();
    }

    if (Object.prototype.hasOwnProperty.call(parsed, "shader")) {
      if (!isPlainObject(parsed.shader)) {
        return this.deleteCorruptedAndFallback();
      }
      return normalizeShaderCorrectionParams(parsed.shader);
    }

    return normalizeShaderCorrectionParams(parsed);
  }

  async saveShaderDefaults(
    params: ShaderCorrectionParams,
  ): Promise<ShaderCorrectionParams> {
    const normalized = normalizeShaderCorrectionParams(params);
    await this.database.syncMeta.put({
      key: DEFAULT_READER_SETTINGS_META_KEY,
      value: JSON.stringify({
        version: 1,
        shader: normalized,
      }),
    });
    return normalized;
  }
}
