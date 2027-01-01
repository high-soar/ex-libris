import { diagnosticLogger } from "../../diagnostics/diagnosticLogger";
import type { DiagnosticLogger } from "../../diagnostics/types";
import type { CoverExtractionVolumeUpdateEvent } from "../../engine/cover/types";
import { ExLibrisDatabase, db } from "../db";
import { logStorageCorruption } from "../storageDiagnostics";
import type { CoverCropMode, VolumeRecord } from "../types";

export interface UpsertVolumeFromDriveSyncInput {
  readonly seriesId: string;
  readonly volumeNumber: number | null;
  readonly volumeLabel: string;
  readonly rawFileName: string;
  readonly driveFileId: string;
  readonly parentFolderId: string | null;
  readonly rootFolderId: string;
  readonly fileSize: number;
  readonly md5Checksum: string | null;
  readonly driveModifiedTime: number;
  readonly isTrashed?: 0 | 1;
}

export interface UpsertVolumeFromDriveSyncResult {
  readonly volume: VolumeRecord;
  readonly created: boolean;
  readonly invalidatedCacheKey: string | null;
}

export interface SaveCoverReadyInput {
  readonly volumeId: string;
  readonly expectedMd5Checksum: string | null;
  readonly expectedFileSize: number;
  readonly expectedCoverCropMode?: CoverCropMode;
  readonly expectedCoverPageIndex?: number;
  readonly coverBlob: Blob;
  readonly coverUpdatedAt?: number;
}

export interface SaveCoverErrorInput {
  readonly volumeId: string;
  readonly expectedMd5Checksum: string | null;
  readonly expectedFileSize: number;
  readonly expectedCoverCropMode?: CoverCropMode;
  readonly expectedCoverPageIndex?: number;
  readonly coverUpdatedAt?: number;
}

export interface ResetErrorCoversToPendingInput {
  readonly enabledRootIds: ReadonlySet<string>;
  readonly seriesId?: string;
}

export interface UpdateVolumeCoverSettingsInput {
  readonly volumeId: string;
  readonly coverCropMode: CoverCropMode;
  readonly coverPageIndex: number;
  readonly applyToSeries?: boolean;
  readonly enabledRootIds?: ReadonlySet<string>;
}

export interface ResetSeriesCoversToPendingInput {
  readonly seriesId: string;
  readonly enabledRootIds: ReadonlySet<string>;
}

export interface RestoredCoverBatchEntry {
  readonly volumeId: string;
  readonly expectedDriveFileId?: string;
  readonly expectedMd5Checksum: string | null;
  readonly expectedFileSize: number;
  readonly expectedCoverCropMode: CoverCropMode;
  readonly expectedCoverPageIndex: number;
  readonly coverBlob: Blob;
  readonly coverUpdatedAt?: number;
}

export interface VolumesRepository {
  getById(id: string): Promise<VolumeRecord | null>;
  getByDriveFileId(driveFileId: string): Promise<VolumeRecord | null>;
  listBySeriesId(seriesId: string): Promise<readonly VolumeRecord[]>;
  listVisibleByEnabledRoots(
    enabledRootIds: ReadonlySet<string>,
  ): Promise<readonly VolumeRecord[]>;
  listByRootFolderIds(
    rootFolderIds: ReadonlySet<string>,
  ): Promise<readonly VolumeRecord[]>;
  upsertFromDriveSync(
    input: UpsertVolumeFromDriveSyncInput,
  ): Promise<UpsertVolumeFromDriveSyncResult>;
  markTrashedByDriveFileIds(driveFileIds: readonly string[]): Promise<number>;
  saveCoverReady(input: SaveCoverReadyInput): Promise<VolumeRecord | null>;
  saveCoverError(input: SaveCoverErrorInput): Promise<VolumeRecord | null>;
  resetErrorCoversToPending(
    input: ResetErrorCoversToPendingInput,
  ): Promise<readonly VolumeRecord[]>;
  updateCoverSettings(
    input: UpdateVolumeCoverSettingsInput,
  ): Promise<readonly VolumeRecord[]>;
  resetSeriesCoversToPending(
    input: ResetSeriesCoversToPendingInput,
  ): Promise<readonly VolumeRecord[]>;
  applyRestoredCoversBatch(
    entries: readonly RestoredCoverBatchEntry[],
  ): Promise<readonly CoverExtractionVolumeUpdateEvent[]>;
  clearCoverBlobsByRootFolderId(rootFolderId: string): Promise<number>;
  clearAllCoverBlobs(): Promise<number>;
}

export interface DexieVolumesRepositoryOptions {
  readonly now?: () => number;
  readonly idGenerator?: () => string;
  readonly logger?: DiagnosticLogger;
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isBlobLike(value: unknown): value is Blob {
  return typeof value === "object" && value !== null && !Array.isArray(value);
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

function isValidCoverCropMode(value: unknown): value is CoverCropMode {
  return (
    value === "auto" ||
    value === "full" ||
    value === "left-half" ||
    value === "right-half"
  );
}

function resetVolumeCoverToPending(record: VolumeRecord): VolumeRecord {
  return {
    ...record,
    coverBlob: null,
    coverStatus: "pending",
    coverUpdatedAt: null,
  };
}

interface CoverCasExpectation {
  readonly requirePending?: boolean;
  readonly expectedDriveFileId?: string;
  readonly expectedMd5Checksum: string | null;
  readonly expectedFileSize: number;
  readonly expectedCoverCropMode?: CoverCropMode;
  readonly expectedCoverPageIndex?: number;
}

function matchesCoverCasGuard(
  existing: VolumeRecord,
  expected: CoverCasExpectation,
): boolean {
  if (existing.isTrashed !== 0) {
    return false;
  }
  if (expected.requirePending === true && existing.coverStatus !== "pending") {
    return false;
  }
  if (
    expected.expectedDriveFileId !== undefined &&
    existing.driveFileId !== expected.expectedDriveFileId.trim()
  ) {
    return false;
  }
  if (
    existing.md5Checksum !==
      normalizeNullableString(expected.expectedMd5Checksum) ||
    existing.fileSize !== expected.expectedFileSize
  ) {
    return false;
  }
  if (
    expected.expectedCoverCropMode !== undefined &&
    existing.coverCropMode !== expected.expectedCoverCropMode
  ) {
    return false;
  }
  if (
    expected.expectedCoverPageIndex !== undefined &&
    existing.coverPageIndex !== expected.expectedCoverPageIndex
  ) {
    return false;
  }
  return true;
}

export function isValidVolumeRecord(record: VolumeRecord): boolean {
  return (
    isNonEmptyString(record.id) &&
    isNonEmptyString(record.seriesId) &&
    (record.volumeNumber === null ||
      (Number.isFinite(record.volumeNumber) && record.volumeNumber >= 0)) &&
    typeof record.volumeLabel === "string" &&
    isNonEmptyString(record.rawFileName) &&
    isNonEmptyString(record.driveFileId) &&
    (record.parentFolderId === null ||
      isNonEmptyString(record.parentFolderId)) &&
    isNonEmptyString(record.rootFolderId) &&
    Number.isSafeInteger(record.fileSize) &&
    record.fileSize >= 0 &&
    (record.md5Checksum === null || isNonEmptyString(record.md5Checksum)) &&
    Number.isFinite(record.driveModifiedTime) &&
    (record.coverBlob === null || isBlobLike(record.coverBlob)) &&
    (record.coverStatus === "pending" ||
      record.coverStatus === "ready" ||
      record.coverStatus === "error") &&
    isValidCoverCropMode(record.coverCropMode) &&
    Number.isSafeInteger(record.coverPageIndex) &&
    record.coverPageIndex >= 0 &&
    (record.coverUpdatedAt === null ||
      Number.isFinite(record.coverUpdatedAt)) &&
    (record.isTrashed === 0 || record.isTrashed === 1) &&
    Number.isFinite(record.addedAt) &&
    Number.isFinite(record.updatedAt)
  );
}

export function compareVolumesForDisplay(
  a: Pick<VolumeRecord, "volumeNumber" | "volumeLabel" | "rawFileName" | "id">,
  b: Pick<VolumeRecord, "volumeNumber" | "volumeLabel" | "rawFileName" | "id">,
): number {
  if (a.volumeNumber !== b.volumeNumber) {
    if (a.volumeNumber === null) {
      return 1;
    }
    if (b.volumeNumber === null) {
      return -1;
    }
    return a.volumeNumber - b.volumeNumber;
  }

  const aOmnibus = a.volumeLabel.includes("合本");
  const bOmnibus = b.volumeLabel.includes("合本");
  if (aOmnibus !== bOmnibus) {
    return aOmnibus ? 1 : -1;
  }

  const labelDiff = compareStringsAsc(a.volumeLabel, b.volumeLabel);
  if (labelDiff !== 0) {
    return labelDiff;
  }

  const fileDiff = compareStringsAsc(a.rawFileName, b.rawFileName);
  if (fileDiff !== 0) {
    return fileDiff;
  }

  return compareStringsAsc(a.id, b.id);
}

function normalizeNullableString(value: string | null): string | null {
  if (value === null) {
    return null;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export class DexieVolumesRepository implements VolumesRepository {
  private readonly database: ExLibrisDatabase;
  private readonly now: () => number;
  private readonly idGenerator: () => string;
  private readonly logger: DiagnosticLogger;
  private queue: Promise<void> = Promise.resolve();

  constructor(
    database: ExLibrisDatabase = db,
    options: DexieVolumesRepositoryOptions = {},
  ) {
    this.database = database;
    this.now = options.now ?? Date.now;
    this.idGenerator = options.idGenerator ?? (() => crypto.randomUUID());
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

  private logCorruptDeleted(count: number): void {
    logStorageCorruption({
      logger: this.logger,
      table: "volumes",
      count,
      reason: "invalid-record",
      action: "deleted",
    });
  }

  private async filterAndPurgeCorrupt(
    records: readonly VolumeRecord[],
  ): Promise<VolumeRecord[]> {
    const corruptKeys: string[] = [];
    const valid: VolumeRecord[] = [];
    for (const record of records) {
      if (!isValidVolumeRecord(record)) {
        corruptKeys.push(record.id);
        continue;
      }
      valid.push(record);
    }
    if (corruptKeys.length > 0) {
      await this.database.volumes.bulkDelete(corruptKeys);
      this.logCorruptDeleted(corruptKeys.length);
    }
    return valid;
  }

  getById(id: string): Promise<VolumeRecord | null> {
    return this.enqueue(async () => {
      const normalizedId = id.trim();
      if (normalizedId.length === 0) {
        return null;
      }
      const existing = await this.database.volumes.get(normalizedId);
      if (!existing) {
        return null;
      }
      if (!isValidVolumeRecord(existing)) {
        await this.database.volumes.delete(normalizedId);
        this.logCorruptDeleted(1);
        return null;
      }
      return existing;
    });
  }

  getByDriveFileId(driveFileId: string): Promise<VolumeRecord | null> {
    return this.enqueue(async () => {
      const normalizedId = driveFileId.trim();
      if (normalizedId.length === 0) {
        return null;
      }
      const existing = await this.database.volumes
        .where("driveFileId")
        .equals(normalizedId)
        .first();
      if (!existing) {
        return null;
      }
      if (!isValidVolumeRecord(existing)) {
        await this.database.volumes.delete(existing.id);
        this.logCorruptDeleted(1);
        return null;
      }
      return existing;
    });
  }

  listBySeriesId(seriesId: string): Promise<readonly VolumeRecord[]> {
    return this.enqueue(async () => {
      const normalizedId = seriesId.trim();
      if (normalizedId.length === 0) {
        return [];
      }
      const records = await this.database.volumes
        .where("seriesId")
        .equals(normalizedId)
        .toArray();
      const valid = await this.filterAndPurgeCorrupt(records);
      return valid
        .filter((record) => record.isTrashed === 0)
        .sort(compareVolumesForDisplay);
    });
  }

  listVisibleByEnabledRoots(
    enabledRootIds: ReadonlySet<string>,
  ): Promise<readonly VolumeRecord[]> {
    return this.enqueue(async () => {
      if (enabledRootIds.size === 0) {
        return [];
      }
      const records = await this.database.volumes.toArray();
      const valid = await this.filterAndPurgeCorrupt(records);
      return valid
        .filter(
          (record) =>
            enabledRootIds.has(record.rootFolderId) && record.isTrashed === 0,
        )
        .sort(compareVolumesForDisplay);
    });
  }

  listByRootFolderIds(
    rootFolderIds: ReadonlySet<string>,
  ): Promise<readonly VolumeRecord[]> {
    return this.enqueue(async () => {
      if (rootFolderIds.size === 0) {
        return [];
      }
      const records = await this.database.volumes.toArray();
      const valid = await this.filterAndPurgeCorrupt(records);
      return valid
        .filter((record) => rootFolderIds.has(record.rootFolderId))
        .sort(compareVolumesForDisplay);
    });
  }

  upsertFromDriveSync(
    input: UpsertVolumeFromDriveSyncInput,
  ): Promise<UpsertVolumeFromDriveSyncResult> {
    return this.enqueue(async () => {
      const seriesId = input.seriesId.trim();
      const rawFileName = input.rawFileName.trim();
      const driveFileId = input.driveFileId.trim();
      const rootFolderId = input.rootFolderId.trim();
      if (
        seriesId.length === 0 ||
        rawFileName.length === 0 ||
        driveFileId.length === 0 ||
        rootFolderId.length === 0
      ) {
        throw new Error(
          "seriesId, rawFileName, driveFileId, and rootFolderId must not be empty",
        );
      }
      if (
        input.volumeNumber !== null &&
        (!Number.isFinite(input.volumeNumber) || input.volumeNumber < 0)
      ) {
        throw new Error(
          "volumeNumber must be null or a non-negative finite number",
        );
      }
      if (!Number.isSafeInteger(input.fileSize) || input.fileSize < 0) {
        throw new Error("fileSize must be a non-negative safe integer");
      }
      if (!Number.isFinite(input.driveModifiedTime)) {
        throw new Error("driveModifiedTime must be a finite number");
      }

      const parentFolderId = normalizeNullableString(input.parentFolderId);
      const md5Checksum = normalizeNullableString(input.md5Checksum);
      const isTrashed: 0 | 1 = input.isTrashed ?? 0;

      return this.database.transaction(
        "rw",
        this.database.volumes,
        async () => {
          const existingRaw = await this.database.volumes
            .where("driveFileId")
            .equals(driveFileId)
            .first();
          let existing: VolumeRecord | null = null;
          if (existingRaw) {
            if (isValidVolumeRecord(existingRaw)) {
              existing = existingRaw;
            } else {
              await this.database.volumes.delete(existingRaw.id);
              this.logCorruptDeleted(1);
            }
          }

          if (existing !== null) {
            const binaryChanged =
              existing.md5Checksum !== md5Checksum ||
              existing.fileSize !== input.fileSize;
            const invalidatedCacheKey = binaryChanged
              ? `gdrive:${driveFileId}:${existing.md5Checksum ?? existing.fileSize}`
              : null;

            const updated: VolumeRecord = {
              ...existing,
              seriesId,
              volumeNumber: input.volumeNumber,
              volumeLabel: input.volumeLabel,
              rawFileName,
              driveFileId,
              parentFolderId,
              rootFolderId,
              fileSize: input.fileSize,
              md5Checksum,
              driveModifiedTime: input.driveModifiedTime,
              coverBlob: binaryChanged ? null : existing.coverBlob,
              coverStatus: binaryChanged ? "pending" : existing.coverStatus,
              coverUpdatedAt: binaryChanged ? null : existing.coverUpdatedAt,
              isTrashed,
            };
            await this.database.volumes.put(updated);
            return {
              volume: updated,
              created: false,
              invalidatedCacheKey,
            };
          }

          const timestamp = this.now();
          const created: VolumeRecord = {
            id: this.idGenerator(),
            seriesId,
            volumeNumber: input.volumeNumber,
            volumeLabel: input.volumeLabel,
            rawFileName,
            driveFileId,
            parentFolderId,
            rootFolderId,
            fileSize: input.fileSize,
            md5Checksum,
            driveModifiedTime: input.driveModifiedTime,
            coverBlob: null,
            coverStatus: "pending",
            coverCropMode: "auto",
            coverPageIndex: 0,
            coverUpdatedAt: null,
            isTrashed,
            addedAt: timestamp,
            updatedAt: timestamp,
          };
          await this.database.volumes.put(created);
          return {
            volume: created,
            created: true,
            invalidatedCacheKey: null,
          };
        },
      );
    });
  }

  markTrashedByDriveFileIds(driveFileIds: readonly string[]): Promise<number> {
    return this.enqueue(async () => {
      const uniqueIds = new Set<string>();
      for (const rawId of driveFileIds) {
        const trimmed = rawId.trim();
        if (trimmed.length > 0) {
          uniqueIds.add(trimmed);
        }
      }
      if (uniqueIds.size === 0) {
        return 0;
      }

      return this.database.transaction(
        "rw",
        this.database.volumes,
        async () => {
          let updatedCount = 0;
          let corruptCount = 0;
          for (const driveFileId of uniqueIds) {
            const existing = await this.database.volumes
              .where("driveFileId")
              .equals(driveFileId)
              .first();
            if (!existing) {
              continue;
            }
            if (!isValidVolumeRecord(existing)) {
              await this.database.volumes.delete(existing.id);
              corruptCount += 1;
              continue;
            }
            if (existing.isTrashed === 1) {
              continue;
            }
            await this.database.volumes.put({
              ...resetVolumeCoverToPending(existing),
              isTrashed: 1,
            });
            updatedCount += 1;
          }
          if (corruptCount > 0) {
            this.logCorruptDeleted(corruptCount);
          }
          return updatedCount;
        },
      );
    });
  }

  private updateCoverWithGuard(
    volumeId: string,
    expectedMd5Checksum: string | null,
    expectedFileSize: number,
    coverStatus: "ready" | "error",
    coverBlob: Blob | null,
    coverUpdatedAt?: number,
    expectedCoverCropMode?: CoverCropMode,
    expectedCoverPageIndex?: number,
  ): Promise<VolumeRecord | null> {
    return this.enqueue(async () => {
      const normalizedId = volumeId.trim();
      if (normalizedId.length === 0) {
        return null;
      }
      return this.database.transaction(
        "rw",
        this.database.volumes,
        async () => {
          const existing = await this.database.volumes.get(normalizedId);
          if (!existing) {
            return null;
          }
          if (!isValidVolumeRecord(existing)) {
            await this.database.volumes.delete(normalizedId);
            this.logCorruptDeleted(1);
            return null;
          }
          if (
            !matchesCoverCasGuard(existing, {
              expectedMd5Checksum,
              expectedFileSize,
              expectedCoverCropMode,
              expectedCoverPageIndex,
            })
          ) {
            return null;
          }

          const updated: VolumeRecord = {
            ...existing,
            coverBlob,
            coverStatus,
            coverUpdatedAt: coverUpdatedAt ?? this.now(),
          };
          await this.database.volumes.put(updated);
          return updated;
        },
      );
    });
  }

  saveCoverReady(input: SaveCoverReadyInput): Promise<VolumeRecord | null> {
    return this.updateCoverWithGuard(
      input.volumeId,
      input.expectedMd5Checksum,
      input.expectedFileSize,
      "ready",
      input.coverBlob,
      input.coverUpdatedAt,
      input.expectedCoverCropMode,
      input.expectedCoverPageIndex,
    );
  }

  saveCoverError(input: SaveCoverErrorInput): Promise<VolumeRecord | null> {
    return this.updateCoverWithGuard(
      input.volumeId,
      input.expectedMd5Checksum,
      input.expectedFileSize,
      "error",
      null,
      input.coverUpdatedAt,
      input.expectedCoverCropMode,
      input.expectedCoverPageIndex,
    );
  }

  resetErrorCoversToPending(
    input: ResetErrorCoversToPendingInput,
  ): Promise<readonly VolumeRecord[]> {
    return this.enqueue(async () => {
      if (input.enabledRootIds.size === 0) {
        return [];
      }
      let normalizedSeriesId: string | null = null;
      if (input.seriesId !== undefined) {
        normalizedSeriesId = input.seriesId.trim();
        if (normalizedSeriesId.length === 0) {
          return [];
        }
      }

      return this.database.transaction(
        "rw",
        this.database.volumes,
        async () => {
          const records = await this.database.volumes.toArray();
          const valid = await this.filterAndPurgeCorrupt(records);
          const targets = valid
            .filter(
              (record) =>
                record.isTrashed === 0 &&
                input.enabledRootIds.has(record.rootFolderId) &&
                record.coverStatus === "error" &&
                (normalizedSeriesId === null ||
                  record.seriesId === normalizedSeriesId),
            )
            .sort(compareVolumesForDisplay);

          if (targets.length === 0) {
            return [];
          }

          const updated: VolumeRecord[] = targets.map(
            resetVolumeCoverToPending,
          );
          await this.database.volumes.bulkPut(updated);
          return updated;
        },
      );
    });
  }

  updateCoverSettings(
    input: UpdateVolumeCoverSettingsInput,
  ): Promise<readonly VolumeRecord[]> {
    return this.enqueue(async () => {
      if (!isValidCoverCropMode(input.coverCropMode)) {
        throw new Error(
          "coverCropMode must be auto, full, left-half, or right-half",
        );
      }
      if (
        !Number.isSafeInteger(input.coverPageIndex) ||
        input.coverPageIndex < 0
      ) {
        throw new Error("coverPageIndex must be a non-negative safe integer");
      }
      const normalizedId = input.volumeId.trim();
      if (normalizedId.length === 0) {
        return [];
      }

      return this.database.transaction(
        "rw",
        this.database.volumes,
        async () => {
          const baseRecord = await this.database.volumes.get(normalizedId);
          if (!baseRecord) {
            return [];
          }
          if (!isValidVolumeRecord(baseRecord)) {
            await this.database.volumes.delete(normalizedId);
            this.logCorruptDeleted(1);
            return [];
          }
          if (baseRecord.isTrashed !== 0) {
            return [];
          }

          let targets: VolumeRecord[];
          if (input.applyToSeries === true) {
            const seriesRecords = await this.database.volumes
              .where("seriesId")
              .equals(baseRecord.seriesId)
              .toArray();
            const valid = await this.filterAndPurgeCorrupt(seriesRecords);
            targets = valid
              .filter(
                (record) =>
                  record.isTrashed === 0 &&
                  (input.enabledRootIds === undefined ||
                    input.enabledRootIds.has(record.rootFolderId)),
              )
              .sort(compareVolumesForDisplay);
          } else {
            targets = [baseRecord];
          }

          if (targets.length === 0) {
            return [];
          }

          const timestamp = this.now();
          const updated: VolumeRecord[] = targets.map((record) => {
            const settingsChanged =
              record.coverCropMode !== input.coverCropMode ||
              record.coverPageIndex !== input.coverPageIndex;
            return {
              ...resetVolumeCoverToPending(record),
              coverCropMode: input.coverCropMode,
              coverPageIndex: input.coverPageIndex,
              updatedAt: settingsChanged ? timestamp : record.updatedAt,
            };
          });
          await this.database.volumes.bulkPut(updated);
          return updated;
        },
      );
    });
  }

  resetSeriesCoversToPending(
    input: ResetSeriesCoversToPendingInput,
  ): Promise<readonly VolumeRecord[]> {
    return this.enqueue(async () => {
      const normalizedSeriesId = input.seriesId.trim();
      if (normalizedSeriesId.length === 0 || input.enabledRootIds.size === 0) {
        return [];
      }

      return this.database.transaction(
        "rw",
        this.database.volumes,
        async () => {
          const records = await this.database.volumes
            .where("seriesId")
            .equals(normalizedSeriesId)
            .toArray();
          const valid = await this.filterAndPurgeCorrupt(records);
          const targets = valid
            .filter(
              (record) =>
                record.isTrashed === 0 &&
                input.enabledRootIds.has(record.rootFolderId),
            )
            .sort(compareVolumesForDisplay);

          if (targets.length === 0) {
            return [];
          }

          const updated: VolumeRecord[] = targets.map(
            resetVolumeCoverToPending,
          );
          await this.database.volumes.bulkPut(updated);
          return updated;
        },
      );
    });
  }

  private async releaseCoversWithCursor(
    forEachRecord: (callback: (record: VolumeRecord) => void) => Promise<void>,
  ): Promise<number> {
    const corruptKeys: string[] = [];
    const targetIds: string[] = [];
    await forEachRecord((record) => {
      if (!isValidVolumeRecord(record)) {
        corruptKeys.push(record.id);
        return;
      }
      if (record.coverBlob !== null || record.coverStatus === "ready") {
        targetIds.push(record.id);
      }
    });
    if (corruptKeys.length > 0) {
      await this.database.volumes.bulkDelete(corruptKeys);
      this.logCorruptDeleted(corruptKeys.length);
    }
    for (const id of targetIds) {
      await this.database.volumes.update(id, {
        coverBlob: null,
        coverStatus: "pending",
        coverUpdatedAt: null,
      });
    }
    return targetIds.length;
  }

  clearCoverBlobsByRootFolderId(rootFolderId: string): Promise<number> {
    return this.enqueue(async () => {
      const normalizedRootId = rootFolderId.trim();
      if (normalizedRootId.length === 0) {
        return 0;
      }
      return this.database.transaction("rw", this.database.volumes, async () =>
        this.releaseCoversWithCursor((callback) =>
          this.database.volumes
            .where("rootFolderId")
            .equals(normalizedRootId)
            .each(callback),
        ),
      );
    });
  }

  applyRestoredCoversBatch(
    entries: readonly RestoredCoverBatchEntry[],
  ): Promise<readonly CoverExtractionVolumeUpdateEvent[]> {
    return this.enqueue(async () => {
      const uniqueIds: string[] = [];
      const seenIds = new Set<string>();
      for (const entry of entries) {
        const normalizedId = entry.volumeId.trim();
        if (normalizedId.length > 0 && !seenIds.has(normalizedId)) {
          seenIds.add(normalizedId);
          uniqueIds.push(normalizedId);
        }
      }
      if (uniqueIds.length === 0) {
        return [];
      }

      return this.database.transaction(
        "rw",
        this.database.volumes,
        async () => {
          const fetched = await this.database.volumes.bulkGet(uniqueIds);
          const validById = new Map<string, VolumeRecord>();
          const corruptIds: string[] = [];

          for (let index = 0; index < uniqueIds.length; index += 1) {
            const existing = fetched[index];
            if (!existing) {
              continue;
            }
            if (!isValidVolumeRecord(existing)) {
              corruptIds.push(uniqueIds[index]);
              continue;
            }
            validById.set(existing.id, existing);
          }

          if (corruptIds.length > 0) {
            await this.database.volumes.bulkDelete(corruptIds);
            this.logCorruptDeleted(corruptIds.length);
          }

          const timestamp = this.now();
          const recordsToPut: VolumeRecord[] = [];
          const appliedEvents: CoverExtractionVolumeUpdateEvent[] = [];

          for (const entry of entries) {
            const normalizedId = entry.volumeId.trim();
            if (normalizedId.length === 0) {
              continue;
            }
            const existing = validById.get(normalizedId);
            if (
              !existing ||
              !matchesCoverCasGuard(existing, {
                requirePending: true,
                expectedDriveFileId: entry.expectedDriveFileId,
                expectedMd5Checksum: entry.expectedMd5Checksum,
                expectedFileSize: entry.expectedFileSize,
                expectedCoverCropMode: entry.expectedCoverCropMode,
                expectedCoverPageIndex: entry.expectedCoverPageIndex,
              })
            ) {
              continue;
            }

            const updated: VolumeRecord = {
              ...existing,
              coverBlob: entry.coverBlob,
              coverStatus: "ready",
              coverUpdatedAt: entry.coverUpdatedAt ?? timestamp,
            };
            validById.set(normalizedId, updated);
            recordsToPut.push(updated);
            appliedEvents.push({
              volumeId: updated.id,
              seriesId: updated.seriesId,
              coverStatus: "ready",
              coverBlob: updated.coverBlob,
              coverUpdatedAt: updated.coverUpdatedAt,
            });
          }

          if (recordsToPut.length > 0) {
            await this.database.volumes.bulkPut(recordsToPut);
          }
          return appliedEvents;
        },
      );
    });
  }

  clearAllCoverBlobs(): Promise<number> {
    return this.enqueue(async () =>
      this.database.transaction("rw", this.database.volumes, async () =>
        this.releaseCoversWithCursor((callback) =>
          this.database.volumes.each(callback),
        ),
      ),
    );
  }
}
