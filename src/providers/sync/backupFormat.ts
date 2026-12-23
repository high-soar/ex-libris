import { parseSmartFilterJson } from "../../shared/bookshelf/collectionFilterCodec";
import { parseStoredDefaultReaderSettingsBundleJson } from "../../shared/reader/readerSettings";
import type { ExLibrisDatabase } from "../../storage/db";
import { isValidBookmarkRecord } from "../../storage/repositories/bookmarksRepository";
import {
  isValidCollectionRecord,
  isValidSeriesCollectionRecord,
} from "../../storage/repositories/collectionsRepository";
import {
  isValidDriveSyncRootRecord,
  normalizeDriveSyncRootRecordOnRead,
} from "../../storage/repositories/driveSyncRootsRepository";
import { DEFAULT_READER_SETTINGS_META_KEY } from "../../storage/repositories/readerSettingsRepository";
import {
  isValidSeriesRecord,
  normalizeSeriesRecordOnRead,
} from "../../storage/repositories/seriesRepository";
import { isValidVolumeRecord } from "../../storage/repositories/volumesRepository";
import { logStorageCorruption } from "../../storage/storageDiagnostics";
import type {
  BookmarkRecord,
  CollectionRecord,
  CoverCropMode,
  DriveSyncRootRecord,
  ReadingProgressRecord,
  SeriesCollectionRecord,
  SeriesExternalIds,
  SeriesRecord,
  VolumeRecord,
} from "../../storage/types";
import {
  type DecompressBackupOptions,
  decompressBackupText,
} from "./backupCompression";
import { CloudBackupError } from "./cloudBackupErrors";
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

const CONTENT_HASH_PATTERN = /^[0-9a-f]{64}$/;
const FORBIDDEN_JSON_KEYS: ReadonlySet<string> = new Set([
  "__proto__",
  "constructor",
  "prototype",
]);
const EXTERNAL_ID_KEYS = ["ndlId", "anilistId", "googleBooksId"] as const;
const VALID_COVER_CROP_MODES: ReadonlySet<string> = new Set<CoverCropMode>([
  "auto",
  "full",
  "left-half",
  "right-half",
]);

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

function hasOwn(obj: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

export function isPlainObject(
  value: unknown,
): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isBinaryFlag(value: unknown): value is 0 | 1 {
  return value === 0 || value === 1;
}

function compareStringsAsc(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

function throwPayloadInvalid(message: string, cause?: unknown): never {
  throw new CloudBackupError(
    "PAYLOAD_INVALID",
    message,
    cause !== undefined ? { cause } : undefined,
  );
}

function assertPlainObjectWithKeys(
  raw: unknown,
  requiredKeys: readonly string[],
  label: string,
): Record<string, unknown> {
  if (!isPlainObject(raw)) {
    throwPayloadInvalid(`Invalid ${label}`);
  }
  for (const key of requiredKeys) {
    if (!hasOwn(raw, key)) {
      throwPayloadInvalid(`Missing ${label}.${key}`);
    }
  }
  return raw;
}

export function isValidVolumeReadingProgress(
  record: ReadingProgressRecord,
): boolean {
  return (
    typeof record.targetKey === "string" &&
    record.targetKey.startsWith("vol:") &&
    typeof record.volumeId === "string" &&
    record.volumeId.length > 0 &&
    record.targetKey === `vol:${record.volumeId}` &&
    Number.isSafeInteger(record.totalPageCount) &&
    record.totalPageCount >= 1 &&
    Number.isSafeInteger(record.currentPageIndex) &&
    record.currentPageIndex >= 0 &&
    record.currentPageIndex < record.totalPageCount &&
    (record.readStatus === "unread" ||
      record.readStatus === "reading" ||
      record.readStatus === "completed") &&
    isBinaryFlag(record.spreadPageOffset) &&
    Number.isFinite(record.lastReadAt) &&
    Number.isFinite(record.updatedAt)
  );
}

export function isValidDefaultReaderSettingsJson(raw: string): boolean {
  try {
    const parsed = parseJsonRejectingForbiddenKeys(
      raw,
      DEFAULT_READER_SETTINGS_META_KEY,
    );
    return (
      isPlainObject(parsed) &&
      parseStoredDefaultReaderSettingsBundleJson(raw) !== null
    );
  } catch {
    return false;
  }
}

export function isSecretScopedOrUnprovableSmartCollection(
  collection: CollectionRecord,
  secretRootIds: ReadonlySet<string>,
): boolean {
  if (collection.kind !== "smart") {
    return false;
  }
  const parsed = parseSmartFilterJson(collection.smartFilterJson);
  if (parsed.status === "invalid") {
    return true;
  }
  return (
    parsed.criteria.rootFolderId !== null &&
    secretRootIds.has(parsed.criteria.rootFolderId)
  );
}

function readValidatedDefaultReaderSettingsJson(
  record: { readonly value: unknown } | undefined,
): string | null {
  if (record === undefined || record.value === null) {
    return null;
  }
  if (
    typeof record.value !== "string" ||
    !isValidDefaultReaderSettingsJson(record.value)
  ) {
    logStorageCorruption({
      table: "syncMeta",
      count: 1,
      reason: "invalid-json",
      action: "skipped",
    });
    return null;
  }
  return record.value;
}

function projectSeriesExternalIds(
  externalIds: SeriesExternalIds,
): SeriesExternalIds {
  const projected: SeriesExternalIds = {};
  for (const key of EXTERNAL_ID_KEYS) {
    if (hasOwn(externalIds, key) && typeof externalIds[key] === "string") {
      projected[key] = externalIds[key];
    }
  }
  return projected;
}

function projectRootForBackup(root: DriveSyncRootRecord): DriveSyncRootRecord {
  return {
    folderId: root.folderId,
    folderName: root.folderName,
    displayName: root.displayName,
    iconPreset: root.iconPreset,
    themePreset: root.themePreset,
    enabled: root.enabled,
    metadataFetchEnabled: root.metadataFetchEnabled,
    isSecret: root.isSecret,
    addedAt: root.addedAt,
    updatedAt: root.updatedAt,
    deletedAt: root.deletedAt,
  };
}

function projectSeriesForBackup(series: SeriesRecord): SeriesRecord {
  return {
    id: series.id,
    title: series.title,
    titleReading: series.titleReading,
    authors: [...series.authors],
    publisher: series.publisher,
    label: series.label,
    tags: [...series.tags],
    synopsis: series.synopsis,
    publicationStatus: series.publicationStatus,
    knownTotalVolumes: series.knownTotalVolumes,
    externalIds: projectSeriesExternalIds(series.externalIds),
    metadataStatus: series.metadataStatus,
    sourceTitleKeys: [...series.sourceTitleKeys],
    metadataLocked: series.metadataLocked,
    representativeVolumeId: series.representativeVolumeId,
    readerPresetJson: series.readerPresetJson,
    lastReadAt: series.lastReadAt,
    addedAt: series.addedAt,
    updatedAt: series.updatedAt,
    deletedAt: series.deletedAt,
  };
}

export function projectVolumeForBackup(
  volume: VolumeRecord | CloudBackupVolumeRecord,
): CloudBackupVolumeRecord {
  return {
    id: volume.id,
    seriesId: volume.seriesId,
    volumeNumber: volume.volumeNumber,
    volumeLabel: volume.volumeLabel,
    rawFileName: volume.rawFileName,
    driveFileId: volume.driveFileId,
    parentFolderId: volume.parentFolderId,
    rootFolderId: volume.rootFolderId,
    fileSize: volume.fileSize,
    md5Checksum: volume.md5Checksum,
    driveModifiedTime: volume.driveModifiedTime,
    coverCropMode: volume.coverCropMode,
    coverPageIndex: volume.coverPageIndex,
    isTrashed: volume.isTrashed,
    addedAt: volume.addedAt,
    updatedAt: volume.updatedAt,
  };
}

function projectReadingProgressForBackup(
  progress: ReadingProgressRecord,
): ReadingProgressRecord {
  return {
    targetKey: progress.targetKey,
    volumeId: progress.volumeId,
    currentPageIndex: progress.currentPageIndex,
    totalPageCount: progress.totalPageCount,
    readStatus: progress.readStatus,
    spreadPageOffset: progress.spreadPageOffset,
    lastReadAt: progress.lastReadAt,
    updatedAt: progress.updatedAt,
  };
}

function projectCollectionForBackup(
  collection: CollectionRecord,
): CollectionRecord {
  return {
    id: collection.id,
    name: collection.name,
    kind: collection.kind,
    smartFilterJson: collection.smartFilterJson,
    sortOrder: collection.sortOrder,
    createdAt: collection.createdAt,
    updatedAt: collection.updatedAt,
    deletedAt: collection.deletedAt,
  };
}

function projectSeriesCollectionForBackup(
  seriesCollection: SeriesCollectionRecord,
): SeriesCollectionRecord {
  return {
    id: seriesCollection.id,
    collectionId: seriesCollection.collectionId,
    seriesId: seriesCollection.seriesId,
    addedAt: seriesCollection.addedAt,
    updatedAt: seriesCollection.updatedAt,
    deletedAt: seriesCollection.deletedAt,
  };
}

function projectBookmarkForBackup(bookmark: BookmarkRecord): BookmarkRecord {
  return {
    id: bookmark.id,
    volumeId: bookmark.volumeId,
    pageIndex: bookmark.pageIndex,
    note: bookmark.note,
    createdAt: bookmark.createdAt,
    updatedAt: bookmark.updatedAt,
    deletedAt: bookmark.deletedAt,
  };
}

export function buildBackupFileName(
  kind: CloudBackupKind,
  createdAt: number,
  idSeed?: string,
): string {
  const rawSeed = idSeed ?? globalThis.crypto.randomUUID();
  const cleaned = rawSeed
    .replace(/[^a-zA-Z0-9]/g, "")
    .toLowerCase()
    .slice(0, 8);
  const shortId = cleaned.length > 0 ? cleaned : "00000000";
  return `ex-libris-backup-${kind}-${createdAt}-${shortId}.json.gz`;
}

export async function readRawBackupSourceFromDatabase(
  database: ExLibrisDatabase,
): Promise<RawBackupSourceData> {
  return database.transaction(
    "r",
    [
      database.driveSyncRoots,
      database.series,
      database.volumes,
      database.readingProgress,
      database.collections,
      database.seriesCollections,
      database.bookmarks,
      database.syncMeta,
    ],
    async () => {
      const [
        rawRoots,
        rawSeries,
        rawProgress,
        rawCollections,
        rawSeriesCollections,
        rawBookmarks,
        defaultReaderSettingsRecord,
      ] = await Promise.all([
        database.driveSyncRoots.toArray(),
        database.series.toArray(),
        database.readingProgress.toArray(),
        database.collections.toArray(),
        database.seriesCollections.toArray(),
        database.bookmarks.toArray(),
        database.syncMeta.get(DEFAULT_READER_SETTINGS_META_KEY),
      ]);

      const volumes: CloudBackupVolumeRecord[] = [];
      await database.volumes.each((record) => {
        if (isValidVolumeRecord(record)) {
          volumes.push(projectVolumeForBackup(record));
        }
      });

      const driveSyncRoots: DriveSyncRootRecord[] = [];
      for (const record of rawRoots) {
        const normalized = normalizeDriveSyncRootRecordOnRead(record);
        if (normalized !== null) {
          driveSyncRoots.push(normalized);
        }
      }

      const series: SeriesRecord[] = [];
      for (const record of rawSeries) {
        const normalized = normalizeSeriesRecordOnRead(record);
        if (isValidSeriesRecord(normalized)) {
          series.push(normalized);
        }
      }

      const readingProgress = rawProgress.filter(isValidVolumeReadingProgress);
      const collections = rawCollections.filter(isValidCollectionRecord);
      const seriesCollections = rawSeriesCollections.filter(
        isValidSeriesCollectionRecord,
      );
      const bookmarks = rawBookmarks.filter(isValidBookmarkRecord);

      return {
        driveSyncRoots,
        series,
        volumes,
        readingProgress,
        collections,
        seriesCollections,
        bookmarks,
        defaultReaderSettingsJson: readValidatedDefaultReaderSettingsJson(
          defaultReaderSettingsRecord,
        ),
      };
    },
  );
}

export function normalizeBackupData(
  data: CloudBackupDataV1,
): CloudBackupDataV1 {
  return {
    driveSyncRoots: data.driveSyncRoots
      .map(projectRootForBackup)
      .sort((a, b) => compareStringsAsc(a.folderId, b.folderId)),
    series: data.series
      .map(projectSeriesForBackup)
      .sort((a, b) => compareStringsAsc(a.id, b.id)),
    volumes: data.volumes
      .map(projectVolumeForBackup)
      .sort((a, b) => compareStringsAsc(a.id, b.id)),
    readingProgress: data.readingProgress
      .map(projectReadingProgressForBackup)
      .sort((a, b) => compareStringsAsc(a.targetKey, b.targetKey)),
    collections: data.collections
      .map(projectCollectionForBackup)
      .sort((a, b) => compareStringsAsc(a.id, b.id)),
    seriesCollections: data.seriesCollections
      .map(projectSeriesCollectionForBackup)
      .sort((a, b) => compareStringsAsc(a.id, b.id)),
    bookmarks: data.bookmarks
      .map(projectBookmarkForBackup)
      .sort((a, b) => compareStringsAsc(a.id, b.id)),
    defaultReaderSettingsJson: data.defaultReaderSettingsJson,
  };
}

export function computeBackupCounts(
  data: CloudBackupDataV1,
): CloudBackupCounts {
  return {
    roots: data.driveSyncRoots.length,
    series: data.series.length,
    volumes: data.volumes.length,
    progress: data.readingProgress.length,
    collections: data.collections.length,
    seriesCollections: data.seriesCollections.length,
    bookmarks: data.bookmarks.length,
  };
}

export function extractBackupData(
  source: RawBackupSourceData,
  includeSecretWings: boolean,
): ExtractedBackupDataResult {
  const preFilterActiveRoots = source.driveSyncRoots.filter(
    (r) => r.deletedAt === null,
  ).length;
  const preFilterActiveSeries = source.series.filter(
    (s) => s.deletedAt === null,
  ).length;

  const secretRootIds = includeSecretWings
    ? new Set<string>()
    : new Set(
        source.driveSyncRoots
          .filter((r) => r.isSecret === 1)
          .map((r) => r.folderId),
      );

  const driveSyncRoots = source.driveSyncRoots.filter(
    (r) => !secretRootIds.has(r.folderId),
  );

  const excludedVolumeIds = new Set<string>();
  const includedVolumeIds = new Set<string>();
  const volumeStatsBySeriesId = new Map<
    string,
    { total: number; nonSecret: number }
  >();
  const volumes: CloudBackupVolumeRecord[] = [];

  for (const volume of source.volumes) {
    const stats = volumeStatsBySeriesId.get(volume.seriesId) ?? {
      total: 0,
      nonSecret: 0,
    };
    stats.total += 1;
    if (secretRootIds.has(volume.rootFolderId)) {
      excludedVolumeIds.add(volume.id);
    } else {
      stats.nonSecret += 1;
      includedVolumeIds.add(volume.id);
      volumes.push(projectVolumeForBackup(volume));
    }
    volumeStatsBySeriesId.set(volume.seriesId, stats);
  }

  const excludedSeriesIds = new Set<string>();
  const series: SeriesRecord[] = [];
  for (const item of source.series) {
    const stats = volumeStatsBySeriesId.get(item.id);
    if (!includeSecretWings && stats !== undefined && stats.nonSecret === 0) {
      excludedSeriesIds.add(item.id);
      continue;
    }
    const copy = projectSeriesForBackup(item);
    if (
      !includeSecretWings &&
      copy.representativeVolumeId !== null &&
      excludedVolumeIds.has(copy.representativeVolumeId)
    ) {
      copy.representativeVolumeId = null;
    }
    series.push(copy);
  }

  const readingProgress = source.readingProgress.filter(
    (p) =>
      isValidVolumeReadingProgress(p) &&
      p.volumeId !== null &&
      includedVolumeIds.has(p.volumeId),
  );

  const bookmarks = source.bookmarks.filter((b) =>
    includedVolumeIds.has(b.volumeId),
  );

  const seriesCollections = source.seriesCollections.filter(
    (sc) => !excludedSeriesIds.has(sc.seriesId),
  );

  const collections = source.collections.filter(
    (collection) =>
      includeSecretWings ||
      !isSecretScopedOrUnprovableSmartCollection(collection, secretRootIds),
  );

  const data = normalizeBackupData({
    driveSyncRoots,
    series,
    volumes,
    readingProgress,
    collections,
    seriesCollections,
    bookmarks,
    defaultReaderSettingsJson: source.defaultReaderSettingsJson,
  });

  return {
    data,
    counts: computeBackupCounts(data),
    preFilterActiveRoots,
    preFilterActiveSeries,
    activeRoots: data.driveSyncRoots.filter((r) => r.deletedAt === null).length,
    activeSeries: data.series.filter((s) => s.deletedAt === null).length,
  };
}

export async function computeBackupContentHash(
  includesSecretWings: boolean,
  data: CloudBackupDataV1,
): Promise<string> {
  const canonicalJson = JSON.stringify({
    includesSecretWings,
    data: normalizeBackupData(data),
  });
  const encoded = new TextEncoder().encode(canonicalJson);
  const digest = await globalThis.crypto.subtle.digest("SHA-256", encoded);
  const bytes = new Uint8Array(digest);
  let hex = "";
  for (const byte of bytes) {
    hex += byte.toString(16).padStart(2, "0");
  }
  return hex;
}

export async function buildBackupPayload(
  input: BuildBackupPayloadInput,
): Promise<CloudBackupPayloadV1> {
  const normalizedData = normalizeBackupData(input.data);
  const contentHash = await computeBackupContentHash(
    input.includesSecretWings,
    normalizedData,
  );
  return {
    format: BACKUP_FORMAT_ID,
    schemaVersion: BACKUP_SCHEMA_VERSION,
    appVersion: input.appVersion,
    kind: input.kind,
    createdAt: input.createdAt,
    includesSecretWings: input.includesSecretWings,
    contentHash,
    data: normalizedData,
  };
}

const ROOT_REQUIRED_KEYS = [
  "folderId",
  "folderName",
  "displayName",
  "iconPreset",
  "themePreset",
  "enabled",
  "metadataFetchEnabled",
  "isSecret",
  "addedAt",
  "updatedAt",
  "deletedAt",
] as const;

const SERIES_REQUIRED_KEYS = [
  "id",
  "title",
  "titleReading",
  "authors",
  "publisher",
  "label",
  "tags",
  "synopsis",
  "publicationStatus",
  "knownTotalVolumes",
  "externalIds",
  "metadataStatus",
  "sourceTitleKeys",
  "metadataLocked",
  "representativeVolumeId",
  "readerPresetJson",
  "lastReadAt",
  "addedAt",
  "updatedAt",
  "deletedAt",
] as const;

const VOLUME_REQUIRED_KEYS = [
  "id",
  "seriesId",
  "volumeNumber",
  "volumeLabel",
  "rawFileName",
  "driveFileId",
  "parentFolderId",
  "rootFolderId",
  "fileSize",
  "md5Checksum",
  "driveModifiedTime",
  "coverCropMode",
  "coverPageIndex",
  "isTrashed",
  "addedAt",
  "updatedAt",
] as const;

const PROGRESS_REQUIRED_KEYS = [
  "targetKey",
  "volumeId",
  "currentPageIndex",
  "totalPageCount",
  "readStatus",
  "spreadPageOffset",
  "lastReadAt",
  "updatedAt",
] as const;

const COLLECTION_REQUIRED_KEYS = [
  "id",
  "name",
  "kind",
  "smartFilterJson",
  "sortOrder",
  "createdAt",
  "updatedAt",
  "deletedAt",
] as const;

const SERIES_COLLECTION_REQUIRED_KEYS = [
  "id",
  "collectionId",
  "seriesId",
  "addedAt",
  "updatedAt",
  "deletedAt",
] as const;

const BOOKMARK_REQUIRED_KEYS = [
  "id",
  "volumeId",
  "pageIndex",
  "note",
  "createdAt",
  "updatedAt",
  "deletedAt",
] as const;

const DATA_REQUIRED_KEYS = [
  "driveSyncRoots",
  "series",
  "volumes",
  "readingProgress",
  "collections",
  "seriesCollections",
  "bookmarks",
  "defaultReaderSettingsJson",
] as const;

function parseRootEntry(raw: unknown): DriveSyncRootRecord {
  const obj = assertPlainObjectWithKeys(
    raw,
    ROOT_REQUIRED_KEYS,
    "driveSyncRoots",
  );
  const candidate = obj as unknown as DriveSyncRootRecord;
  if (!isValidDriveSyncRootRecord(candidate)) {
    throwPayloadInvalid("Invalid driveSyncRoots field value");
  }
  return projectRootForBackup(candidate);
}

function parseExternalIds(raw: unknown): SeriesExternalIds {
  if (!isPlainObject(raw)) {
    throwPayloadInvalid("Invalid series.externalIds");
  }
  const result: SeriesExternalIds = {};
  for (const key of EXTERNAL_ID_KEYS) {
    if (!hasOwn(raw, key)) {
      continue;
    }
    if (typeof raw[key] !== "string") {
      throwPayloadInvalid(`Invalid series.externalIds.${key}`);
    }
    result[key] = raw[key];
  }
  return result;
}

function parseSeriesEntry(raw: unknown): SeriesRecord {
  const obj = assertPlainObjectWithKeys(raw, SERIES_REQUIRED_KEYS, "series");
  const externalIds = parseExternalIds(obj.externalIds);
  const candidate = obj as unknown as SeriesRecord;
  if (!isValidSeriesRecord(candidate)) {
    throwPayloadInvalid("Invalid series field value");
  }
  return projectSeriesForBackup({ ...candidate, externalIds });
}

function parseVolumeEntry(raw: unknown): CloudBackupVolumeRecord {
  const obj = assertPlainObjectWithKeys(raw, VOLUME_REQUIRED_KEYS, "volumes");
  const candidate = obj as unknown as CloudBackupVolumeRecord;
  if (
    !isNonEmptyString(candidate.id) ||
    !isNonEmptyString(candidate.seriesId) ||
    !(
      candidate.volumeNumber === null ||
      (Number.isFinite(candidate.volumeNumber) && candidate.volumeNumber >= 0)
    ) ||
    typeof candidate.volumeLabel !== "string" ||
    !isNonEmptyString(candidate.rawFileName) ||
    !isNonEmptyString(candidate.driveFileId) ||
    !(
      candidate.parentFolderId === null ||
      isNonEmptyString(candidate.parentFolderId)
    ) ||
    !isNonEmptyString(candidate.rootFolderId) ||
    !Number.isSafeInteger(candidate.fileSize) ||
    candidate.fileSize < 0 ||
    !(
      candidate.md5Checksum === null || isNonEmptyString(candidate.md5Checksum)
    ) ||
    !Number.isFinite(candidate.driveModifiedTime) ||
    !VALID_COVER_CROP_MODES.has(candidate.coverCropMode) ||
    !Number.isSafeInteger(candidate.coverPageIndex) ||
    candidate.coverPageIndex < 0 ||
    !isBinaryFlag(candidate.isTrashed) ||
    !Number.isFinite(candidate.addedAt) ||
    !Number.isFinite(candidate.updatedAt)
  ) {
    throwPayloadInvalid("Invalid volumes field value");
  }
  return projectVolumeForBackup(candidate);
}

function parseReadingProgressEntry(raw: unknown): ReadingProgressRecord {
  const obj = assertPlainObjectWithKeys(
    raw,
    PROGRESS_REQUIRED_KEYS,
    "readingProgress",
  );
  const candidate = obj as unknown as ReadingProgressRecord;
  if (!isValidVolumeReadingProgress(candidate)) {
    throwPayloadInvalid("Invalid readingProgress field value");
  }
  return projectReadingProgressForBackup(candidate);
}

function parseCollectionEntry(raw: unknown): CollectionRecord {
  const obj = assertPlainObjectWithKeys(
    raw,
    COLLECTION_REQUIRED_KEYS,
    "collections",
  );
  const candidate = obj as unknown as CollectionRecord;
  if (!isValidCollectionRecord(candidate)) {
    throwPayloadInvalid("Invalid collections field value");
  }
  return projectCollectionForBackup(candidate);
}

function parseSeriesCollectionEntry(raw: unknown): SeriesCollectionRecord {
  const obj = assertPlainObjectWithKeys(
    raw,
    SERIES_COLLECTION_REQUIRED_KEYS,
    "seriesCollections",
  );
  const candidate = obj as unknown as SeriesCollectionRecord;
  if (!isValidSeriesCollectionRecord(candidate)) {
    throwPayloadInvalid("Invalid seriesCollections field value");
  }
  return projectSeriesCollectionForBackup(candidate);
}

function parseBookmarkEntry(raw: unknown): BookmarkRecord {
  const obj = assertPlainObjectWithKeys(
    raw,
    BOOKMARK_REQUIRED_KEYS,
    "bookmarks",
  );
  const candidate = obj as unknown as BookmarkRecord;
  if (!isValidBookmarkRecord(candidate)) {
    throwPayloadInvalid("Invalid bookmarks field value");
  }
  return projectBookmarkForBackup(candidate);
}

function parseArray<T>(
  raw: unknown,
  label: string,
  parser: (entry: unknown) => T,
): T[] {
  if (!Array.isArray(raw)) {
    throwPayloadInvalid(`Expected array for data.${label}`);
  }
  return raw.map(parser);
}

export function parseJsonRejectingForbiddenKeys(
  rawJson: string,
  label = "backup envelope",
): unknown {
  let hasForbiddenKey = false;
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson, (key, value: unknown) => {
      if (FORBIDDEN_JSON_KEYS.has(key)) {
        hasForbiddenKey = true;
      }
      return value;
    });
  } catch (error) {
    throwPayloadInvalid(`Invalid JSON in ${label}`, error);
  }

  if (hasForbiddenKey) {
    throwPayloadInvalid(`Forbidden key detected in ${label}`);
  }

  return parsed;
}

export function parseBackupEnvelope(rawJson: string): CloudBackupPayloadV1 {
  const parsed = parseJsonRejectingForbiddenKeys(rawJson, "backup envelope");

  if (!isPlainObject(parsed)) {
    throwPayloadInvalid("Backup envelope root must be a plain object");
  }

  if (!hasOwn(parsed, "format") || parsed.format !== BACKUP_FORMAT_ID) {
    throwPayloadInvalid("Invalid backup format identifier");
  }

  if (
    !hasOwn(parsed, "schemaVersion") ||
    typeof parsed.schemaVersion !== "number" ||
    !Number.isSafeInteger(parsed.schemaVersion) ||
    parsed.schemaVersion < 1
  ) {
    throwPayloadInvalid("Invalid backup schemaVersion");
  }

  if (parsed.schemaVersion !== BACKUP_SCHEMA_VERSION) {
    throw new CloudBackupError(
      "UNSUPPORTED_SCHEMA",
      `Unsupported backup schemaVersion: ${parsed.schemaVersion}`,
    );
  }

  if (!hasOwn(parsed, "appVersion") || !isNonEmptyString(parsed.appVersion)) {
    throwPayloadInvalid("Invalid backup appVersion");
  }

  if (
    !hasOwn(parsed, "kind") ||
    (parsed.kind !== "auto" && parsed.kind !== "manual")
  ) {
    throwPayloadInvalid("Invalid backup kind");
  }

  if (
    !hasOwn(parsed, "createdAt") ||
    typeof parsed.createdAt !== "number" ||
    !Number.isFinite(parsed.createdAt)
  ) {
    throwPayloadInvalid("Invalid backup createdAt");
  }

  if (
    !hasOwn(parsed, "includesSecretWings") ||
    typeof parsed.includesSecretWings !== "boolean"
  ) {
    throwPayloadInvalid("Invalid backup includesSecretWings");
  }

  if (
    !hasOwn(parsed, "contentHash") ||
    typeof parsed.contentHash !== "string" ||
    !CONTENT_HASH_PATTERN.test(parsed.contentHash)
  ) {
    throwPayloadInvalid("Invalid backup contentHash");
  }

  const rawData = assertPlainObjectWithKeys(
    hasOwn(parsed, "data") ? parsed.data : undefined,
    DATA_REQUIRED_KEYS,
    "data",
  );

  const rawDefaultReaderSettings = rawData.defaultReaderSettingsJson;
  if (
    rawDefaultReaderSettings !== null &&
    typeof rawDefaultReaderSettings !== "string"
  ) {
    throwPayloadInvalid("Invalid backup data.defaultReaderSettingsJson");
  }

  const data = normalizeBackupData({
    driveSyncRoots: parseArray(
      rawData.driveSyncRoots,
      "driveSyncRoots",
      parseRootEntry,
    ),
    series: parseArray(rawData.series, "series", parseSeriesEntry),
    volumes: parseArray(rawData.volumes, "volumes", parseVolumeEntry),
    readingProgress: parseArray(
      rawData.readingProgress,
      "readingProgress",
      parseReadingProgressEntry,
    ),
    collections: parseArray(
      rawData.collections,
      "collections",
      parseCollectionEntry,
    ),
    seriesCollections: parseArray(
      rawData.seriesCollections,
      "seriesCollections",
      parseSeriesCollectionEntry,
    ),
    bookmarks: parseArray(rawData.bookmarks, "bookmarks", parseBookmarkEntry),
    defaultReaderSettingsJson: rawDefaultReaderSettings,
  });

  return {
    format: BACKUP_FORMAT_ID,
    schemaVersion: BACKUP_SCHEMA_VERSION,
    appVersion: parsed.appVersion,
    kind: parsed.kind,
    createdAt: parsed.createdAt,
    includesSecretWings: parsed.includesSecretWings,
    contentHash: parsed.contentHash,
    data,
  };
}

export async function decompressAndParseBackup(
  bytes: Uint8Array,
  options?: DecompressBackupOptions,
): Promise<CloudBackupPayloadV1> {
  const rawJson = await decompressBackupText(bytes, options);
  const envelope = parseBackupEnvelope(rawJson);
  const recomputedHash = await computeBackupContentHash(
    envelope.includesSecretWings,
    envelope.data,
  );
  if (recomputedHash !== envelope.contentHash) {
    throwPayloadInvalid("Backup contentHash mismatch");
  }
  return envelope;
}
