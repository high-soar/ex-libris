import { diagnosticLogger } from "../../diagnostics/diagnosticLogger";
import type { DiagnosticLogger } from "../../diagnostics/types";
import { ExLibrisDatabase, db } from "../db";
import { logStorageCorruption } from "../storageDiagnostics";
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
  readonly logger?: DiagnosticLogger;
}

const NEWLINE_TAB_RUN_PATTERN = /[\r\n\t]+/g;

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function stripControlCharacters(input: string): string {
  let result = "";
  for (let index = 0; index < input.length; index += 1) {
    const code = input.charCodeAt(index);
    if (code <= 0x1f || (code >= 0x7f && code <= 0x9f)) {
      continue;
    }
    result += input[index];
  }
  return result;
}

export function normalizeBookmarkNote(note: string): string {
  if (typeof note !== "string") {
    throw new Error("しおりメモは文字列で指定してください。");
  }
  const collapsed = note.replace(NEWLINE_TAB_RUN_PATTERN, " ");
  const normalized = stripControlCharacters(collapsed).trim();
  if (normalized.length > BOOKMARK_NOTE_MAX_LENGTH) {
    throw new Error(
      `しおりメモは${BOOKMARK_NOTE_MAX_LENGTH}文字以内で入力してください。`,
    );
  }
  return normalized;
}

export function isValidBookmarkRecord(record: BookmarkRecord): boolean {
  return (
    isNonEmptyString(record.id) &&
    isNonEmptyString(record.volumeId) &&
    Number.isSafeInteger(record.pageIndex) &&
    record.pageIndex >= 0 &&
    typeof record.note === "string" &&
    record.note.length <= BOOKMARK_NOTE_MAX_LENGTH &&
    Number.isFinite(record.createdAt) &&
    Number.isFinite(record.updatedAt) &&
    (record.deletedAt === null || Number.isFinite(record.deletedAt))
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

export function compareBookmarksByUpdatedDesc(
  a: BookmarkRecord,
  b: BookmarkRecord,
): number {
  if (a.updatedAt !== b.updatedAt) {
    return b.updatedAt - a.updatedAt;
  }
  return compareStringsAsc(a.id, b.id);
}

export function compareBookmarksByVolumePageAsc(
  a: BookmarkRecord,
  b: BookmarkRecord,
): number {
  if (a.pageIndex !== b.pageIndex) {
    return a.pageIndex - b.pageIndex;
  }
  return compareBookmarksByUpdatedDesc(a, b);
}

export class DexieBookmarksRepository implements BookmarksRepository {
  private readonly database: ExLibrisDatabase;
  private readonly now: () => number;
  private readonly idGenerator: () => string;
  private readonly logger: DiagnosticLogger;
  private queue: Promise<void> = Promise.resolve();

  constructor(
    database: ExLibrisDatabase = db,
    options: DexieBookmarksRepositoryOptions = {},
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

  private async filterAndPurgeCorrupt(
    records: readonly BookmarkRecord[],
  ): Promise<BookmarkRecord[]> {
    const corruptKeys: string[] = [];
    const valid: BookmarkRecord[] = [];
    for (const record of records) {
      if (!isValidBookmarkRecord(record)) {
        corruptKeys.push(record.id);
        continue;
      }
      valid.push(record);
    }
    if (corruptKeys.length > 0) {
      await this.database.bookmarks.bulkDelete(corruptKeys);
      logStorageCorruption({
        logger: this.logger,
        table: "bookmarks",
        count: corruptKeys.length,
        reason: "invalid-record",
        action: "deleted",
      });
    }
    return valid;
  }

  listByVolumeId(volumeId: string): Promise<readonly BookmarkRecord[]> {
    return this.enqueue(async () => {
      const normalizedVolumeId = volumeId.trim();
      if (normalizedVolumeId.length === 0) {
        return [];
      }
      const raw = await this.database.bookmarks
        .where("volumeId")
        .equals(normalizedVolumeId)
        .toArray();
      const valid = await this.filterAndPurgeCorrupt(raw);
      return valid
        .filter((record) => record.deletedAt === null)
        .sort(compareBookmarksByVolumePageAsc);
    });
  }

  listActive(): Promise<readonly BookmarkRecord[]> {
    return this.enqueue(async () => {
      const raw = await this.database.bookmarks.toArray();
      const valid = await this.filterAndPurgeCorrupt(raw);
      return valid
        .filter((record) => record.deletedAt === null)
        .sort(compareBookmarksByUpdatedDesc);
    });
  }

  upsertBookmark(input: UpsertBookmarkInput): Promise<BookmarkRecord> {
    return this.enqueue(async () => {
      if (!isNonEmptyString(input.volumeId)) {
        throw new Error("巻IDは空にできません。");
      }
      if (!Number.isSafeInteger(input.pageIndex) || input.pageIndex < 0) {
        throw new Error("ページ番号は0以上の整数で指定してください。");
      }
      const normalizedVolumeId = input.volumeId.trim();
      const normalizedNote = normalizeBookmarkNote(input.note);

      return this.database.transaction(
        "rw",
        this.database.bookmarks,
        async () => {
          const existingRaw = await this.database.bookmarks
            .where("[volumeId+pageIndex]")
            .equals([normalizedVolumeId, input.pageIndex])
            .toArray();
          const valid = await this.filterAndPurgeCorrupt(existingRaw);

          const activeRows = valid
            .filter((record) => record.deletedAt === null)
            .sort(compareBookmarksByUpdatedDesc);
          const timestamp = this.now();

          if (activeRows.length > 0) {
            const representative = activeRows[0]!;
            const updated: BookmarkRecord = {
              ...representative,
              note: normalizedNote,
              updatedAt: timestamp,
              deletedAt: null,
            };
            const toPut: BookmarkRecord[] = [updated];
            for (let i = 1; i < activeRows.length; i += 1) {
              toPut.push({
                ...activeRows[i]!,
                updatedAt: timestamp,
                deletedAt: timestamp,
              });
            }
            await this.database.bookmarks.bulkPut(toPut);
            return updated;
          }

          const tombstoneRows = valid
            .filter((record) => record.deletedAt !== null)
            .sort(compareBookmarksByUpdatedDesc);
          if (tombstoneRows.length > 0) {
            const latestTombstone = tombstoneRows[0]!;
            const revived: BookmarkRecord = {
              ...latestTombstone,
              note: normalizedNote,
              updatedAt: timestamp,
              deletedAt: null,
            };
            await this.database.bookmarks.put(revived);
            return revived;
          }

          const created: BookmarkRecord = {
            id: this.idGenerator(),
            volumeId: normalizedVolumeId,
            pageIndex: input.pageIndex,
            note: normalizedNote,
            createdAt: timestamp,
            updatedAt: timestamp,
            deletedAt: null,
          };
          await this.database.bookmarks.put(created);
          return created;
        },
      );
    });
  }

  softDeleteBookmark(id: string): Promise<boolean> {
    return this.enqueue(async () => {
      if (!isNonEmptyString(id)) {
        return false;
      }
      const normalizedId = id.trim();

      return this.database.transaction(
        "rw",
        this.database.bookmarks,
        async () => {
          const existing = await this.database.bookmarks.get(normalizedId);
          if (!existing) {
            return false;
          }
          if (!isValidBookmarkRecord(existing)) {
            await this.database.bookmarks.delete(normalizedId);
            logStorageCorruption({
              logger: this.logger,
              table: "bookmarks",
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
          await this.database.bookmarks.put({
            ...existing,
            updatedAt: timestamp,
            deletedAt: timestamp,
          });
          return true;
        },
      );
    });
  }
}
