import type { BookshelfFilterCriteria } from "../../shared/bookshelf/bookshelfSearchEngine";
import { ExLibrisDatabase, db } from "../db";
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
}

export function isValidCollectionRecord(record: CollectionRecord): boolean {
  void record;
  return false;
}

export function isValidSeriesCollectionRecord(
  record: SeriesCollectionRecord,
): boolean {
  void record;
  return false;
}

export function compareCollectionsAsc(
  a: CollectionRecord,
  b: CollectionRecord,
): number {
  void a;
  void b;
  return 0;
}

export class DexieCollectionsRepository implements CollectionsRepository {
  constructor(
    database: ExLibrisDatabase = db,
    options: DexieCollectionsRepositoryOptions = {},
  ) {
    void database;
    void options;
  }

  async listActiveCollections(): Promise<readonly CollectionRecord[]> {
    return [];
  }

  async createManualCollection(name: string): Promise<CollectionRecord> {
    void name;
    throw new Error("not implemented");
  }

  async createSmartCollection(
    name: string,
    criteria: BookshelfFilterCriteria,
  ): Promise<CollectionRecord> {
    void name;
    void criteria;
    throw new Error("not implemented");
  }

  async renameCollection(
    id: string,
    name: string,
  ): Promise<CollectionRecord | null> {
    void id;
    void name;
    return null;
  }

  async updateSmartCollectionFilter(
    id: string,
    criteria: BookshelfFilterCriteria,
  ): Promise<CollectionRecord | null> {
    void id;
    void criteria;
    return null;
  }

  async moveCollectionOrder(
    id: string,
    direction: CollectionMoveDirection,
  ): Promise<boolean> {
    void id;
    void direction;
    return false;
  }

  async softDeleteCollection(id: string): Promise<boolean> {
    void id;
    return false;
  }

  async listActiveMemberships(): Promise<readonly SeriesCollectionRecord[]> {
    return [];
  }

  async listCollectionIdsBySeriesId(
    seriesId: string,
  ): Promise<readonly string[]> {
    void seriesId;
    return [];
  }

  async setSeriesCollections(
    seriesId: string,
    targetCollectionIds: readonly string[],
  ): Promise<readonly string[]> {
    void seriesId;
    void targetCollectionIds;
    return [];
  }
}
