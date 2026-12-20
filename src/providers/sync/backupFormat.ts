import { parseSmartFilterJson } from "../../shared/bookshelf/collectionFilterCodec";
import {
  WING_DISPLAY_NAME_MAX_LENGTH,
  isWingIconPreset,
  isWingThemePreset,
} from "../../shared/bookshelf/wingTheme";
import type { ExLibrisDatabase } from "../../storage/db";
import {
  BOOKMARK_NOTE_MAX_LENGTH,
  isValidBookmarkRecord,
} from "../../storage/repositories/bookmarksRepository";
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

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isStringArray(value: unknown): value is string[] {
  return (
    Array.isArray(value) && value.every((item) => typeof item === "string")
  );
}

function isNullableFiniteNumber(value: unknown): value is number | null {
  return value === null || Number.isFinite(value);
}

function isBinaryFlag(value: unknown): value is 0 | 1 {
  return value === 0 || value === 1;
}

function isCoverCropMode(value: unknown): value is CoverCropMode {
  return (
    value === "auto" ||
    value === "full" ||
    value === "left-half" ||
    value === "right-half"
  );
}

function compareStringsAsc(a: string, b: string): number {
  if (a < b) {
    return -1;
  }
  if (a > b) {
    return 1;
  }
  return 0;
}

function throwPayloadInvalid(message: string, cause?: unknown): never {
  throw new CloudBackupError(
    "PAYLOAD_INVALID",
    message,
    cause !== undefined ? { cause } : undefined,
  );
}

function isValidVolumeReadingProgress(record: ReadingProgressRecord): boolean {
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
        defaultReaderSettingsJson:
          defaultReaderSettingsRecord !== undefined
            ? defaultReaderSettingsRecord.value
            : null,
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

  const collections = source.collections.filter((collection) => {
    if (includeSecretWings || collection.kind !== "smart") {
      return true;
    }
    const parsed = parseSmartFilterJson(collection.smartFilterJson);
    if (parsed.status === "invalid") {
      return false;
    }
    return !(
      parsed.criteria.rootFolderId !== null &&
      secretRootIds.has(parsed.criteria.rootFolderId)
    );
  });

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

function parseRootEntry(raw: unknown): DriveSyncRootRecord {
  if (!isPlainObject(raw)) {
    throwPayloadInvalid("Invalid driveSyncRoots entry");
  }
  const requiredKeys = [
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
  for (const key of requiredKeys) {
    if (!hasOwn(raw, key)) {
      throwPayloadInvalid(`Missing driveSyncRoots.${key}`);
    }
  }
  const candidate = raw as unknown as DriveSyncRootRecord;
  if (
    !isValidDriveSyncRootRecord(candidate) ||
    !isWingIconPreset(raw.iconPreset) ||
    !isWingThemePreset(raw.themePreset) ||
    (raw.displayName !== null &&
      (typeof raw.displayName !== "string" ||
        raw.displayName.trim().length === 0 ||
        raw.displayName.trim().length > WING_DISPLAY_NAME_MAX_LENGTH))
  ) {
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
    if (!hasOwn(raw, key) || raw[key] === undefined) {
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
  if (!isPlainObject(raw)) {
    throwPayloadInvalid("Invalid series entry");
  }
  const requiredKeys = [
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
  for (const key of requiredKeys) {
    if (!hasOwn(raw, key)) {
      throwPayloadInvalid(`Missing series.${key}`);
    }
  }
  const externalIds = parseExternalIds(raw.externalIds);
  const candidate = raw as unknown as SeriesRecord;
  if (
    !isValidSeriesRecord(candidate) ||
    !isStringArray(raw.authors) ||
    !isStringArray(raw.tags) ||
    !isStringArray(raw.sourceTitleKeys)
  ) {
    throwPayloadInvalid("Invalid series field value");
  }
  return projectSeriesForBackup({ ...candidate, externalIds });
}

function parseVolumeEntry(raw: unknown): CloudBackupVolumeRecord {
  if (!isPlainObject(raw)) {
    throwPayloadInvalid("Invalid volumes entry");
  }
  const requiredKeys = [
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
  for (const key of requiredKeys) {
    if (!hasOwn(raw, key)) {
      throwPayloadInvalid(`Missing volumes.${key}`);
    }
  }
  const candidate = raw as unknown as CloudBackupVolumeRecord;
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
    !isCoverCropMode(candidate.coverCropMode) ||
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
  if (!isPlainObject(raw)) {
    throwPayloadInvalid("Invalid readingProgress entry");
  }
  const requiredKeys = [
    "targetKey",
    "volumeId",
    "currentPageIndex",
    "totalPageCount",
    "readStatus",
    "spreadPageOffset",
    "lastReadAt",
    "updatedAt",
  ] as const;
  for (const key of requiredKeys) {
    if (!hasOwn(raw, key)) {
      throwPayloadInvalid(`Missing readingProgress.${key}`);
    }
  }
  const candidate = raw as unknown as ReadingProgressRecord;
  if (!isValidVolumeReadingProgress(candidate)) {
    throwPayloadInvalid("Invalid readingProgress field value");
  }
  return projectReadingProgressForBackup(candidate);
}

function parseCollectionEntry(raw: unknown): CollectionRecord {
  if (!isPlainObject(raw)) {
    throwPayloadInvalid("Invalid collections entry");
  }
  const requiredKeys = [
    "id",
    "name",
    "kind",
    "smartFilterJson",
    "sortOrder",
    "createdAt",
    "updatedAt",
    "deletedAt",
  ] as const;
  for (const key of requiredKeys) {
    if (!hasOwn(raw, key)) {
      throwPayloadInvalid(`Missing collections.${key}`);
    }
  }
  const candidate = raw as unknown as CollectionRecord;
  if (!isValidCollectionRecord(candidate)) {
    throwPayloadInvalid("Invalid collections field value");
  }
  return projectCollectionForBackup(candidate);
}

function parseSeriesCollectionEntry(raw: unknown): SeriesCollectionRecord {
  if (!isPlainObject(raw)) {
    throwPayloadInvalid("Invalid seriesCollections entry");
  }
  const requiredKeys = [
    "id",
    "collectionId",
    "seriesId",
    "addedAt",
    "updatedAt",
    "deletedAt",
  ] as const;
  for (const key of requiredKeys) {
    if (!hasOwn(raw, key)) {
      throwPayloadInvalid(`Missing seriesCollections.${key}`);
    }
  }
  const candidate = raw as unknown as SeriesCollectionRecord;
  if (!isValidSeriesCollectionRecord(candidate)) {
    throwPayloadInvalid("Invalid seriesCollections field value");
  }
  return projectSeriesCollectionForBackup(candidate);
}

function parseBookmarkEntry(raw: unknown): BookmarkRecord {
  if (!isPlainObject(raw)) {
    throwPayloadInvalid("Invalid bookmarks entry");
  }
  const requiredKeys = [
    "id",
    "volumeId",
    "pageIndex",
    "note",
    "createdAt",
    "updatedAt",
    "deletedAt",
  ] as const;
  for (const key of requiredKeys) {
    if (!hasOwn(raw, key)) {
      throwPayloadInvalid(`Missing bookmarks.${key}`);
    }
  }
  const candidate = raw as unknown as BookmarkRecord;
  if (
    !isValidBookmarkRecord(candidate) ||
    candidate.note.length > BOOKMARK_NOTE_MAX_LENGTH ||
    !isNullableFiniteNumber(candidate.deletedAt)
  ) {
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

export function parseBackupEnvelope(rawJson: string): CloudBackupPayloadV1 {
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
    throwPayloadInvalid("Backup envelope JSON parse failed", error);
  }

  if (hasForbiddenKey) {
    throwPayloadInvalid("Forbidden key detected in backup envelope");
  }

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

  if (!hasOwn(parsed, "data") || !isPlainObject(parsed.data)) {
    throwPayloadInvalid("Invalid backup data object");
  }

  const rawData = parsed.data;
  const requiredDataKeys = [
    "driveSyncRoots",
    "series",
    "volumes",
    "readingProgress",
    "collections",
    "seriesCollections",
    "bookmarks",
    "defaultReaderSettingsJson",
  ] as const;
  for (const key of requiredDataKeys) {
    if (!hasOwn(rawData, key)) {
      throwPayloadInvalid(`Missing backup data.${key}`);
    }
  }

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
