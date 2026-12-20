import type { ExLibrisDatabase } from "../../storage/db";
import type {
  BookmarkRecord,
  CollectionRecord,
  DriveSyncRootRecord,
  ReadingProgressRecord,
  SeriesCollectionRecord,
  SeriesRecord,
  VolumeRecord,
} from "../../storage/types";
import type { DecompressBackupOptions } from "./backupCompression";
import {
  BACKUP_FORMAT_ID,
  BACKUP_SCHEMA_VERSION,
  type CloudBackupCounts,
  type CloudBackupDataV1,
  type CloudBackupKind,
  type CloudBackupPayloadV1,
  type CloudBackupVolumeRecord,
} from "./types";

export { BACKUP_FORMAT_ID, BACKUP_SCHEMA_VERSION };

export interface RawBackupSourceData {
  readonly driveSyncRoots: readonly DriveSyncRootRecord[];
  readonly series: readonly SeriesRecord[];
  readonly volumes: readonly (VolumeRecord | CloudBackupVolumeRecord)[];
  readonly readingProgress: readonly ReadingProgressRecord[];
  readonly collections: readonly CollectionRecord[];
  readonly seriesCollections: readonly SeriesCollectionRecord[];
  readonly bookmarks: readonly BookmarkRecord[];
  readonly defaultReaderSettingsJson: string | null;
}

export interface ExtractedBackupDataResult {
  readonly data: CloudBackupDataV1;
  readonly counts: CloudBackupCounts;
  readonly preFilterActiveRoots: number;
  readonly preFilterActiveSeries: number;
  readonly activeRoots: number;
  readonly activeSeries: number;
}

export interface BuildBackupPayloadInput {
  readonly data: CloudBackupDataV1;
  readonly includesSecretWings: boolean;
  readonly appVersion: string;
  readonly kind: CloudBackupKind;
  readonly createdAt: number;
}

export function buildBackupFileName(
  _kind: CloudBackupKind,
  _createdAt: number,
  _idSeed?: string,
): string {
  void _kind;
  void _createdAt;
  void _idSeed;
  throw new Error("Not implemented");
}

export function projectVolumeForBackup(
  _volume: VolumeRecord | CloudBackupVolumeRecord,
): CloudBackupVolumeRecord {
  void _volume;
  throw new Error("Not implemented");
}

export async function readRawBackupSourceFromDatabase(
  _database: ExLibrisDatabase,
): Promise<RawBackupSourceData> {
  void _database;
  throw new Error("Not implemented");
}

export function extractBackupData(
  _source: RawBackupSourceData,
  _includeSecretWings: boolean,
): ExtractedBackupDataResult {
  void _source;
  void _includeSecretWings;
  throw new Error("Not implemented");
}

export function computeBackupCounts(
  _data: CloudBackupDataV1,
): CloudBackupCounts {
  void _data;
  throw new Error("Not implemented");
}

export function normalizeBackupData(
  _data: CloudBackupDataV1,
): CloudBackupDataV1 {
  void _data;
  throw new Error("Not implemented");
}

export async function computeBackupContentHash(
  _includesSecretWings: boolean,
  _data: CloudBackupDataV1,
): Promise<string> {
  void _includesSecretWings;
  void _data;
  throw new Error("Not implemented");
}

export async function buildBackupPayload(
  _input: BuildBackupPayloadInput,
): Promise<CloudBackupPayloadV1> {
  void _input;
  throw new Error("Not implemented");
}

export function parseBackupEnvelope(_rawJson: string): CloudBackupPayloadV1 {
  void _rawJson;
  throw new Error("Not implemented");
}

export async function decompressAndParseBackup(
  _bytes: Uint8Array,
  _options?: DecompressBackupOptions,
): Promise<CloudBackupPayloadV1> {
  void _bytes;
  void _options;
  throw new Error("Not implemented");
}
