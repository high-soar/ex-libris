import { ExLibrisDatabase, db } from "../db";
import type { BookmarkRecord } from "../types";

export const BOOKMARK_NOTE_MAX_LENGTH = 100;

export interface UpsertBookmarkInput {
  readonly volumeId: string;
  readonly pageIndex: number;
  readonly note: string;
}

export interface BookmarksRepository {
  listByVolumeId(volumeId: string): Promise<readonly BookmarkRecord[]>;
  listActive(): Promise<readonly BookmarkRecord[]>;
  upsertBookmark(input: UpsertBookmarkInput): Promise<BookmarkRecord>;
  softDeleteBookmark(id: string): Promise<boolean>;
}

export interface DexieBookmarksRepositoryOptions {
  readonly now?: () => number;
  readonly idGenerator?: () => string;
}

export function normalizeBookmarkNote(note: string): string {
  void note;
  throw new Error("normalizeBookmarkNote is not implemented");
}

export function isValidBookmarkRecord(record: BookmarkRecord): boolean {
  void record;
  return false;
}

export class DexieBookmarksRepository implements BookmarksRepository {
  private readonly database: ExLibrisDatabase;
  private readonly now: () => number;
  private readonly idGenerator: () => string;

  constructor(
    database: ExLibrisDatabase = db,
    options: DexieBookmarksRepositoryOptions = {},
  ) {
    this.database = database;
    this.now = options.now ?? Date.now;
    this.idGenerator = options.idGenerator ?? (() => crypto.randomUUID());
  }

  listByVolumeId(volumeId: string): Promise<readonly BookmarkRecord[]> {
    void this.database;
    void volumeId;
    return Promise.reject(new Error("listByVolumeId is not implemented"));
  }

  listActive(): Promise<readonly BookmarkRecord[]> {
    return Promise.reject(new Error("listActive is not implemented"));
  }

  upsertBookmark(input: UpsertBookmarkInput): Promise<BookmarkRecord> {
    void this.now;
    void this.idGenerator;
    void input;
    return Promise.reject(new Error("upsertBookmark is not implemented"));
  }

  softDeleteBookmark(id: string): Promise<boolean> {
    void id;
    return Promise.reject(new Error("softDeleteBookmark is not implemented"));
  }
}
