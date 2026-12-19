import { diagnosticLogger } from "../../diagnostics/diagnosticLogger";
import type { DiagnosticLogger } from "../../diagnostics/types";
import type { BookshelfFilterCriteria } from "../../shared/bookshelf/bookshelfSearchEngine";
import {
  serializeSmartFilterJson,
  validateCollectionName,
} from "../../shared/bookshelf/collectionFilterCodec";
import { ExLibrisDatabase, db } from "../db";
import { logStorageCorruption } from "../storageDiagnostics";
import type { CollectionRecord, SeriesCollectionRecord } from "../types";

export type CollectionMoveDirection = "up" | "down";

export interface CollectionsRepository {
  listActiveCollections(): Promise<readonly CollectionRecord[]>;
  createManualCollection(name: string): Promise<CollectionRecord>;
  createSmartCollection(
    name: string,
    criteria: BookshelfFilterCriteria,
  ): Promise<CollectionRecord>;
  renameCollection(id: string, name: string): Promise<CollectionRecord | null>;
  updateSmartCollectionFilter(
    id: string,
    criteria: BookshelfFilterCriteria,
  ): Promise<CollectionRecord | null>;
  moveCollectionOrder(
    id: string,
    direction: CollectionMoveDirection,
  ): Promise<boolean>;
  softDeleteCollection(id: string): Promise<boolean>;
  listActiveMemberships(): Promise<readonly SeriesCollectionRecord[]>;
  listCollectionIdsBySeriesId(seriesId: string): Promise<readonly string[]>;
  setSeriesCollections(
    seriesId: string,
    targetCollectionIds: readonly string[],
  ): Promise<readonly string[]>;
}

export interface DexieCollectionsRepositoryOptions {
  readonly now?: () => number;
  readonly idGenerator?: () => string;
  readonly logger?: DiagnosticLogger;
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

export function isValidCollectionRecord(record: CollectionRecord): boolean {
  return (
    isNonEmptyString(record.id) &&
    isNonEmptyString(record.name) &&
    (record.kind === "manual" || record.kind === "smart") &&
    (record.smartFilterJson === null ||
      typeof record.smartFilterJson === "string") &&
    Number.isFinite(record.sortOrder) &&
    Number.isFinite(record.createdAt) &&
    Number.isFinite(record.updatedAt) &&
    (record.deletedAt === null || Number.isFinite(record.deletedAt))
  );
}

export function isValidSeriesCollectionRecord(
  record: SeriesCollectionRecord,
): boolean {
  return (
    isNonEmptyString(record.id) &&
    isNonEmptyString(record.collectionId) &&
    isNonEmptyString(record.seriesId) &&
    record.id === `${record.collectionId}:${record.seriesId}` &&
    Number.isFinite(record.addedAt) &&
    Number.isFinite(record.updatedAt) &&
    (record.deletedAt === null || Number.isFinite(record.deletedAt))
  );
}

export function compareCollectionsAsc(
  a: CollectionRecord,
  b: CollectionRecord,
): number {
  if (a.sortOrder !== b.sortOrder) {
    return a.sortOrder - b.sortOrder;
  }
  if (a.createdAt !== b.createdAt) {
    return a.createdAt - b.createdAt;
  }
  if (a.id < b.id) {
    return -1;
  }
  if (a.id > b.id) {
    return 1;
  }
  return 0;
}

export function compareMembershipsAsc(
  a: SeriesCollectionRecord,
  b: SeriesCollectionRecord,
): number {
  if (a.addedAt !== b.addedAt) {
    return a.addedAt - b.addedAt;
  }
  if (a.id < b.id) {
    return -1;
  }
  if (a.id > b.id) {
    return 1;
  }
  return 0;
}

export class DexieCollectionsRepository implements CollectionsRepository {
  private readonly database: ExLibrisDatabase;
  private readonly now: () => number;
  private readonly idGenerator: () => string;
  private readonly logger: DiagnosticLogger;
  private queue: Promise<void> = Promise.resolve();

  constructor(
    database: ExLibrisDatabase = db,
    options: DexieCollectionsRepositoryOptions = {},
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

  private async loadValidActiveCollections(): Promise<CollectionRecord[]> {
    const records = await this.database.collections.toArray();
    const corruptKeys: string[] = [];
    const active: CollectionRecord[] = [];
    for (const record of records) {
      if (!isValidCollectionRecord(record)) {
        corruptKeys.push(record.id);
        continue;
      }
      if (record.deletedAt === null) {
        active.push(record);
      }
    }
    if (corruptKeys.length > 0) {
      await this.database.collections.bulkDelete(corruptKeys);
      logStorageCorruption({
        logger: this.logger,
        table: "collections",
        count: corruptKeys.length,
        reason: "invalid-record",
        action: "deleted",
      });
    }
    return active.sort(compareCollectionsAsc);
  }

  private async loadValidMemberships(
    records: SeriesCollectionRecord[],
  ): Promise<SeriesCollectionRecord[]> {
    const corruptKeys: string[] = [];
    const valid: SeriesCollectionRecord[] = [];
    for (const record of records) {
      if (!isValidSeriesCollectionRecord(record)) {
        corruptKeys.push(record.id);
        continue;
      }
      valid.push(record);
    }
    if (corruptKeys.length > 0) {
      await this.database.seriesCollections.bulkDelete(corruptKeys);
      logStorageCorruption({
        logger: this.logger,
        table: "seriesCollections",
        count: corruptKeys.length,
        reason: "invalid-record",
        action: "deleted",
      });
    }
    return valid;
  }

  private nextSortOrder(active: readonly CollectionRecord[]): number {
    if (active.length === 0) {
      return 0;
    }
    let maxOrder = active[0]!.sortOrder;
    for (let i = 1; i < active.length; i += 1) {
      if (active[i]!.sortOrder > maxOrder) {
        maxOrder = active[i]!.sortOrder;
      }
    }
    return maxOrder + 1;
  }

  listActiveCollections(): Promise<readonly CollectionRecord[]> {
    return this.enqueue(() => this.loadValidActiveCollections());
  }

  createManualCollection(name: string): Promise<CollectionRecord> {
    return this.enqueue(() =>
      this.database.transaction("rw", this.database.collections, async () => {
        const active = await this.loadValidActiveCollections();
        const validation = validateCollectionName(
          name,
          active.map((item) => item.name),
        );
        if (!validation.ok) {
          throw new Error(validation.error);
        }

        const timestamp = this.now();
        const record: CollectionRecord = {
          id: this.idGenerator(),
          name: validation.normalizedName,
          kind: "manual",
          smartFilterJson: null,
          sortOrder: this.nextSortOrder(active),
          createdAt: timestamp,
          updatedAt: timestamp,
          deletedAt: null,
        };
        await this.database.collections.put(record);
        return record;
      }),
    );
  }

  createSmartCollection(
    name: string,
    criteria: BookshelfFilterCriteria,
  ): Promise<CollectionRecord> {
    return this.enqueue(() =>
      this.database.transaction("rw", this.database.collections, async () => {
        const smartFilterJson = serializeSmartFilterJson(criteria);
        const active = await this.loadValidActiveCollections();
        const validation = validateCollectionName(
          name,
          active.map((item) => item.name),
        );
        if (!validation.ok) {
          throw new Error(validation.error);
        }

        const timestamp = this.now();
        const record: CollectionRecord = {
          id: this.idGenerator(),
          name: validation.normalizedName,
          kind: "smart",
          smartFilterJson,
          sortOrder: this.nextSortOrder(active),
          createdAt: timestamp,
          updatedAt: timestamp,
          deletedAt: null,
        };
        await this.database.collections.put(record);
        return record;
      }),
    );
  }

  renameCollection(id: string, name: string): Promise<CollectionRecord | null> {
    return this.enqueue(async () => {
      const normalizedId = id.trim();
      if (normalizedId.length === 0) {
        return null;
      }

      return this.database.transaction(
        "rw",
        this.database.collections,
        async () => {
          const active = await this.loadValidActiveCollections();
          const target = active.find((item) => item.id === normalizedId);
          if (!target) {
            return null;
          }

          const validation = validateCollectionName(
            name,
            active.map((item) => item.name),
            target.name,
          );
          if (!validation.ok) {
            throw new Error(validation.error);
          }

          const updated: CollectionRecord = {
            ...target,
            name: validation.normalizedName,
            updatedAt: this.now(),
          };
          await this.database.collections.put(updated);
          return updated;
        },
      );
    });
  }

  updateSmartCollectionFilter(
    id: string,
    criteria: BookshelfFilterCriteria,
  ): Promise<CollectionRecord | null> {
    return this.enqueue(async () => {
      const normalizedId = id.trim();
      if (normalizedId.length === 0) {
        return null;
      }

      return this.database.transaction(
        "rw",
        this.database.collections,
        async () => {
          const active = await this.loadValidActiveCollections();
          const target = active.find((item) => item.id === normalizedId);
          if (!target) {
            return null;
          }
          if (target.kind !== "smart") {
            throw new Error("手動コレクションの検索条件は更新できません。");
          }

          const smartFilterJson = serializeSmartFilterJson(criteria);
          const updated: CollectionRecord = {
            ...target,
            smartFilterJson,
            updatedAt: this.now(),
          };
          await this.database.collections.put(updated);
          return updated;
        },
      );
    });
  }

  moveCollectionOrder(
    id: string,
    direction: CollectionMoveDirection,
  ): Promise<boolean> {
    return this.enqueue(async () => {
      const normalizedId = id.trim();
      if (normalizedId.length === 0) {
        return false;
      }

      return this.database.transaction(
        "rw",
        this.database.collections,
        async () => {
          const active = await this.loadValidActiveCollections();
          const currentIndex = active.findIndex(
            (item) => item.id === normalizedId,
          );
          if (currentIndex === -1) {
            return false;
          }

          const targetIndex =
            direction === "up" ? currentIndex - 1 : currentIndex + 1;
          if (targetIndex < 0 || targetIndex >= active.length) {
            return false;
          }

          const current = active[currentIndex]!;
          const adjacent = active[targetIndex]!;
          const timestamp = this.now();

          if (current.sortOrder !== adjacent.sortOrder) {
            await this.database.collections.bulkPut([
              {
                ...current,
                sortOrder: adjacent.sortOrder,
                updatedAt: timestamp,
              },
              {
                ...adjacent,
                sortOrder: current.sortOrder,
                updatedAt: timestamp,
              },
            ]);
            return true;
          }

          // 隣接2行の sortOrder が同値の場合は全体を 0, 1, 2... へ連番正規化しつつ対象2行を入替
          const reordered = [...active];
          reordered[currentIndex] = adjacent;
          reordered[targetIndex] = current;

          const toUpdate: CollectionRecord[] = [];
          for (let i = 0; i < reordered.length; i += 1) {
            const item = reordered[i]!;
            const isSwappedPair =
              item.id === current.id || item.id === adjacent.id;
            if (isSwappedPair || item.sortOrder !== i) {
              toUpdate.push({
                ...item,
                sortOrder: i,
                updatedAt: timestamp,
              });
            }
          }
          await this.database.collections.bulkPut(toUpdate);
          return true;
        },
      );
    });
  }

  softDeleteCollection(id: string): Promise<boolean> {
    return this.enqueue(async () => {
      const normalizedId = id.trim();
      if (normalizedId.length === 0) {
        return false;
      }

      return this.database.transaction(
        "rw",
        this.database.collections,
        this.database.seriesCollections,
        async () => {
          const existing = await this.database.collections.get(normalizedId);
          if (!existing) {
            return false;
          }
          if (!isValidCollectionRecord(existing)) {
            await this.database.collections.delete(normalizedId);
            logStorageCorruption({
              logger: this.logger,
              table: "collections",
              count: 1,
              reason: "invalid-record",
              action: "deleted",
            });
            return false;
          }
          if (existing.deletedAt !== null) {
            return false;
          }

          const timestamp = this.now();
          await this.database.collections.put({
            ...existing,
            updatedAt: timestamp,
            deletedAt: timestamp,
          });

          const relatedRaw = await this.database.seriesCollections
            .where("collectionId")
            .equals(normalizedId)
            .toArray();
          const relatedValid = await this.loadValidMemberships(relatedRaw);
          const membershipsToDelete: SeriesCollectionRecord[] = [];
          for (const membership of relatedValid) {
            if (membership.deletedAt === null) {
              membershipsToDelete.push({
                ...membership,
                updatedAt: timestamp,
                deletedAt: timestamp,
              });
            }
          }
          if (membershipsToDelete.length > 0) {
            await this.database.seriesCollections.bulkPut(membershipsToDelete);
          }

          return true;
        },
      );
    });
  }

  listActiveMemberships(): Promise<readonly SeriesCollectionRecord[]> {
    return this.enqueue(async () => {
      const raw = await this.database.seriesCollections.toArray();
      const valid = await this.loadValidMemberships(raw);
      return valid
        .filter((item) => item.deletedAt === null)
        .sort(compareMembershipsAsc);
    });
  }

  listCollectionIdsBySeriesId(seriesId: string): Promise<readonly string[]> {
    return this.enqueue(async () => {
      const normalizedSeriesId = seriesId.trim();
      if (normalizedSeriesId.length === 0) {
        return [];
      }

      const raw = await this.database.seriesCollections
        .where("seriesId")
        .equals(normalizedSeriesId)
        .toArray();
      const valid = await this.loadValidMemberships(raw);
      return valid
        .filter((item) => item.deletedAt === null)
        .sort(compareMembershipsAsc)
        .map((item) => item.collectionId);
    });
  }

  setSeriesCollections(
    seriesId: string,
    targetCollectionIds: readonly string[],
  ): Promise<readonly string[]> {
    return this.enqueue(async () => {
      const normalizedSeriesId = seriesId.trim();
      if (normalizedSeriesId.length === 0) {
        return [];
      }

      return this.database.transaction(
        "rw",
        this.database.collections,
        this.database.seriesCollections,
        async () => {
          const activeCollections = await this.loadValidActiveCollections();
          const activeManualIds = new Set(
            activeCollections
              .filter((item) => item.kind === "manual")
              .map((item) => item.id),
          );

          const desiredIds = new Set<string>();
          for (const rawId of targetCollectionIds) {
            const trimmedId = rawId.trim();
            if (activeManualIds.has(trimmedId)) {
              desiredIds.add(trimmedId);
            }
          }

          const existingRaw = await this.database.seriesCollections
            .where("seriesId")
            .equals(normalizedSeriesId)
            .toArray();
          const existingValid = await this.loadValidMemberships(existingRaw);
          const existingByCollectionId = new Map<
            string,
            SeriesCollectionRecord
          >();
          for (const record of existingValid) {
            existingByCollectionId.set(record.collectionId, record);
          }

          const timestamp = this.now();
          const toPut: SeriesCollectionRecord[] = [];

          for (const collectionId of desiredIds) {
            const existing = existingByCollectionId.get(collectionId);
            if (!existing) {
              toPut.push({
                id: `${collectionId}:${normalizedSeriesId}`,
                collectionId,
                seriesId: normalizedSeriesId,
                addedAt: timestamp,
                updatedAt: timestamp,
                deletedAt: null,
              });
            } else if (existing.deletedAt !== null) {
              // Tombstone 復活時は元の addedAt を維持する
              toPut.push({
                ...existing,
                updatedAt: timestamp,
                deletedAt: null,
              });
            }
          }

          for (const existing of existingValid) {
            if (
              existing.deletedAt === null &&
              !desiredIds.has(existing.collectionId)
            ) {
              toPut.push({
                ...existing,
                updatedAt: timestamp,
                deletedAt: timestamp,
              });
            }
          }

          if (toPut.length > 0) {
            await this.database.seriesCollections.bulkPut(toPut);
          }

          return Array.from(desiredIds);
        },
      );
    });
  }
}
