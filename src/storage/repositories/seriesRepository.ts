import { diagnosticLogger } from "../../diagnostics/diagnosticLogger";
import type { DiagnosticLogger } from "../../diagnostics/types";
import {
  generateInitialTitleReading,
  normalizeSeriesTitleKey,
} from "../../providers/filename/textNormalization";
import type { MergedMetadataCandidate } from "../../providers/metadata/types";
import {
  parseReaderPresetJson,
  serializeReaderSettingsV2,
} from "../../shared/reader/readerSettings";
import type { ReaderSettings } from "../../webgl/types";
import { ExLibrisDatabase, db } from "../db";
import { logStorageCorruption } from "../storageDiagnostics";
import type {
  PublicationStatus,
  SeriesExternalIds,
  SeriesMetadataStatus,
  SeriesRecord,
} from "../types";

export interface FindOrCreateSeriesInput {
  readonly title: string;
  readonly titleReading: string;
  readonly authors: readonly string[];
  readonly refreshParsedTitleIfUnedited?: boolean;
}

export interface ApplyAutoEnrichedMetadataInput {
  readonly metadataStatus: "resolved" | "not_found";
  readonly titleReading?: string;
  readonly authors?: readonly string[];
  readonly publisher?: string;
  readonly label?: string;
  readonly tags?: readonly string[];
  readonly synopsis?: string;
  readonly publicationStatus?: PublicationStatus;
  readonly knownTotalVolumes?: number | null;
  readonly externalIds?: SeriesExternalIds;
}

export interface UpdateManualMetadataInput {
  readonly title: string;
  readonly titleReading: string;
  readonly authors: readonly string[];
  readonly publisher: string;
  readonly label: string;
  readonly tags: readonly string[];
  readonly synopsis: string;
  readonly publicationStatus: PublicationStatus;
  readonly knownTotalVolumes: number | null;
  readonly metadataLocked: boolean;
}

export interface SeriesRepository {
  getById(id: string): Promise<SeriesRecord | null>;
  listActive(): Promise<readonly SeriesRecord[]>;
  findOrCreateByParsedTitle(
    input: FindOrCreateSeriesInput,
  ): Promise<SeriesRecord>;
  mergeAuthorsIfUnlocked(
    seriesId: string,
    authors: readonly string[],
  ): Promise<SeriesRecord | null>;
  updateLastReadAt(
    seriesId: string,
    lastReadAt: number,
  ): Promise<SeriesRecord | null>;
  applyAutoEnrichedMetadata(
    seriesId: string,
    patch: ApplyAutoEnrichedMetadataInput,
  ): Promise<SeriesRecord | null>;
  applyMetadataCandidate(
    seriesId: string,
    candidate: MergedMetadataCandidate,
  ): Promise<SeriesRecord | null>;
  updateManualMetadata(
    seriesId: string,
    input: UpdateManualMetadataInput,
  ): Promise<SeriesRecord | null>;
  setMetadataLocked(
    seriesId: string,
    locked: boolean,
  ): Promise<SeriesRecord | null>;
  setRepresentativeVolumeId(
    seriesId: string,
    representativeVolumeId: string | null,
  ): Promise<SeriesRecord | null>;
  setReaderPreset(
    seriesId: string,
    preset: ReaderSettings | null,
  ): Promise<SeriesRecord | null>;
  resetNotFoundMetadataToPending(
    eligibleSeriesIds: ReadonlySet<string>,
  ): Promise<number>;
}

export interface DexieSeriesRepositoryOptions {
  readonly now?: () => number;
  readonly idGenerator?: () => string;
  readonly logger?: DiagnosticLogger;
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isStringArray(value: unknown): value is string[] {
  return (
    Array.isArray(value) && value.every((item) => typeof item === "string")
  );
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isNullableFiniteNumber(value: unknown): value is number | null {
  return value === null || Number.isFinite(value);
}

export function isValidSeriesRecord(record: SeriesRecord): boolean {
  return (
    isNonEmptyString(record.id) &&
    isNonEmptyString(record.title) &&
    typeof record.titleReading === "string" &&
    isStringArray(record.authors) &&
    typeof record.publisher === "string" &&
    typeof record.label === "string" &&
    isStringArray(record.tags) &&
    typeof record.synopsis === "string" &&
    (record.publicationStatus === "ongoing" ||
      record.publicationStatus === "completed" ||
      record.publicationStatus === "unknown") &&
    (record.knownTotalVolumes === null ||
      (Number.isSafeInteger(record.knownTotalVolumes) &&
        record.knownTotalVolumes >= 0)) &&
    isPlainObject(record.externalIds) &&
    (record.metadataStatus === "pending" ||
      record.metadataStatus === "resolved" ||
      record.metadataStatus === "not_found") &&
    isStringArray(record.sourceTitleKeys) &&
    typeof record.metadataLocked === "boolean" &&
    (record.representativeVolumeId === null ||
      typeof record.representativeVolumeId === "string") &&
    (record.readerPresetJson === null ||
      typeof record.readerPresetJson === "string") &&
    isNullableFiniteNumber(record.lastReadAt) &&
    Number.isFinite(record.addedAt) &&
    Number.isFinite(record.updatedAt) &&
    isNullableFiniteNumber(record.deletedAt)
  );
}

export function normalizeSeriesRecordOnRead(
  record: SeriesRecord,
): SeriesRecord {
  const raw = record as SeriesRecord & {
    metadataStatus?: unknown;
    sourceTitleKeys?: unknown;
  };
  const hasMetadataStatus = raw.metadataStatus !== undefined;
  const hasSourceTitleKeys = raw.sourceTitleKeys !== undefined;
  if (hasMetadataStatus && hasSourceTitleKeys) {
    return record;
  }

  const inferredStatus: SeriesMetadataStatus =
    (isPlainObject(raw.externalIds) &&
      Object.keys(raw.externalIds).length > 0) ||
    raw.metadataLocked === true
      ? "resolved"
      : "pending";
  const inferredTitleKeys = isNonEmptyString(raw.title)
    ? [normalizeSeriesTitleKey(raw.title)]
    : [];

  return {
    ...record,
    metadataStatus: hasMetadataStatus
      ? (raw.metadataStatus as SeriesMetadataStatus)
      : inferredStatus,
    sourceTitleKeys: hasSourceTitleKeys
      ? (raw.sourceTitleKeys as string[])
      : inferredTitleKeys,
  };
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

export function compareSeriesAsc(a: SeriesRecord, b: SeriesRecord): number {
  if (a.addedAt !== b.addedAt) {
    return a.addedAt - b.addedAt;
  }
  return compareStringsAsc(a.id, b.id);
}

function normalizeUniqueStrings(values: readonly string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const raw of values) {
    const trimmed = raw.trim();
    if (trimmed.length > 0 && !seen.has(trimmed)) {
      seen.add(trimmed);
      result.push(trimmed);
    }
  }
  return result;
}

function mergeUniqueStrings(
  existing: readonly string[],
  incoming: readonly string[],
): string[] {
  const seen = new Set(existing);
  const merged = [...existing];
  for (const item of incoming) {
    if (!seen.has(item)) {
      seen.add(item);
      merged.push(item);
    }
  }
  return merged;
}

function normalizeExternalIds(
  externalIds: SeriesExternalIds,
): SeriesExternalIds {
  const result: SeriesExternalIds = {};
  if (isNonEmptyString(externalIds.ndlId)) {
    result.ndlId = externalIds.ndlId.trim();
  }
  if (isNonEmptyString(externalIds.anilistId)) {
    result.anilistId = externalIds.anilistId.trim();
  }
  if (isNonEmptyString(externalIds.googleBooksId)) {
    result.googleBooksId = externalIds.googleBooksId.trim();
  }
  return result;
}

function normalizePositiveIntOrNull(value: number | null): number | null {
  return value !== null && Number.isSafeInteger(value) && value > 0
    ? value
    : null;
}

function mergeSourceTitleKeys(
  existingKeys: readonly string[],
  ...titles: readonly string[]
): string[] {
  const incomingKeys = titles
    .map((title) => normalizeSeriesTitleKey(title))
    .filter((key) => key.length > 0);
  return mergeUniqueStrings(existingKeys, incomingKeys);
}

function resolveNormalizedTitleReading(
  rawReading: string | null,
  fallbackTitle: string,
): string {
  const normalizedReading = rawReading
    ? generateInitialTitleReading(rawReading)
    : "";
  return normalizedReading.length > 0
    ? normalizedReading
    : generateInitialTitleReading(fallbackTitle);
}

export class DexieSeriesRepository implements SeriesRepository {
  private readonly database: ExLibrisDatabase;
  private readonly now: () => number;
  private readonly idGenerator: () => string;
  private readonly logger: DiagnosticLogger;
  private queue: Promise<void> = Promise.resolve();

  constructor(
    database: ExLibrisDatabase = db,
    options: DexieSeriesRepositoryOptions = {},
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

  private async loadValidRecords(): Promise<SeriesRecord[]> {
    const records = await this.database.series.toArray();
    const corruptKeys: string[] = [];
    const valid: SeriesRecord[] = [];
    let invalidPresetCount = 0;
    for (const record of records) {
      const normalized = normalizeSeriesRecordOnRead(record);
      if (!isValidSeriesRecord(normalized)) {
        corruptKeys.push(record.id);
        continue;
      }
      if (
        normalized.readerPresetJson !== null &&
        parseReaderPresetJson(normalized.readerPresetJson) === null
      ) {
        invalidPresetCount += 1;
      }
      valid.push(normalized);
    }
    if (corruptKeys.length > 0) {
      await this.database.series.bulkDelete(corruptKeys);
      logStorageCorruption({
        logger: this.logger,
        table: "series",
        count: corruptKeys.length,
        reason: "invalid-record",
        action: "deleted",
      });
    }
    if (invalidPresetCount > 0) {
      logStorageCorruption({
        logger: this.logger,
        table: "series",
        count: invalidPresetCount,
        reason: "invalid-json",
        action: "skipped",
      });
    }
    return valid;
  }

  private async loadValidSeriesById(
    normalizedId: string,
  ): Promise<SeriesRecord | null> {
    const existing = await this.database.series.get(normalizedId);
    if (!existing) {
      return null;
    }
    const normalized = normalizeSeriesRecordOnRead(existing);
    if (!isValidSeriesRecord(normalized)) {
      await this.database.series.delete(normalizedId);
      logStorageCorruption({
        logger: this.logger,
        table: "series",
        count: 1,
        reason: "invalid-record",
        action: "deleted",
      });
      return null;
    }
    if (
      normalized.readerPresetJson !== null &&
      parseReaderPresetJson(normalized.readerPresetJson) === null
    ) {
      logStorageCorruption({
        logger: this.logger,
        table: "series",
        count: 1,
        reason: "invalid-json",
        action: "skipped",
      });
    }
    return normalized;
  }

  private async findActiveMutableSeries(
    normalizedId: string,
  ): Promise<SeriesRecord | null> {
    const existing = await this.loadValidSeriesById(normalizedId);
    if (existing === null || existing.deletedAt !== null) {
      return null;
    }
    return existing;
  }

  getById(id: string): Promise<SeriesRecord | null> {
    return this.enqueue(async () => {
      const normalizedId = id.trim();
      if (normalizedId.length === 0) {
        return null;
      }
      return this.loadValidSeriesById(normalizedId);
    });
  }

  listActive(): Promise<readonly SeriesRecord[]> {
    return this.enqueue(async () => {
      const valid = await this.loadValidRecords();
      return valid
        .filter((record) => record.deletedAt === null)
        .sort(compareSeriesAsc);
    });
  }

  findOrCreateByParsedTitle(
    input: FindOrCreateSeriesInput,
  ): Promise<SeriesRecord> {
    return this.enqueue(async () => {
      const title = input.title.trim();
      if (title.length === 0) {
        throw new Error("title must not be empty");
      }
      const titleReading = input.titleReading.trim() || title;
      const incomingAuthors = normalizeUniqueStrings(input.authors);
      const targetKey = normalizeSeriesTitleKey(title);

      return this.database.transaction("rw", this.database.series, async () => {
        const valid = await this.loadValidRecords();
        const activeSorted = valid
          .filter((record) => record.deletedAt === null)
          .sort(compareSeriesAsc);

        const matched = activeSorted.find(
          (record) =>
            normalizeSeriesTitleKey(record.title) === targetKey ||
            record.sourceTitleKeys.includes(targetKey),
        );
        if (matched) {
          const mergedAuthors =
            !matched.metadataLocked && incomingAuthors.length > 0
              ? mergeUniqueStrings(matched.authors, incomingAuthors)
              : matched.authors;
          const authorsChanged = mergedAuthors.length > matched.authors.length;
          const shouldRefreshParsedTitle =
            input.refreshParsedTitleIfUnedited === true &&
            !matched.metadataLocked &&
            matched.updatedAt === matched.addedAt &&
            matched.title !== title;

          if (authorsChanged || shouldRefreshParsedTitle) {
            const updated: SeriesRecord = {
              ...matched,
              authors: mergedAuthors,
              ...(shouldRefreshParsedTitle
                ? {
                    title,
                    titleReading:
                      matched.metadataStatus !== "resolved"
                        ? titleReading
                        : matched.titleReading,
                    sourceTitleKeys: mergeSourceTitleKeys(
                      matched.sourceTitleKeys,
                      matched.title,
                      title,
                    ),
                    metadataStatus:
                      matched.metadataStatus === "not_found"
                        ? "pending"
                        : matched.metadataStatus,
                  }
                : {}),
            };
            await this.database.series.put(updated);
            return updated;
          }
          return matched;
        }

        const timestamp = this.now();
        const created: SeriesRecord = {
          id: this.idGenerator(),
          title,
          titleReading,
          authors: incomingAuthors,
          publisher: "",
          label: "",
          tags: [],
          synopsis: "",
          publicationStatus: "unknown",
          knownTotalVolumes: null,
          externalIds: {},
          metadataStatus: "pending",
          sourceTitleKeys: [targetKey],
          metadataLocked: false,
          representativeVolumeId: null,
          readerPresetJson: null,
          lastReadAt: null,
          addedAt: timestamp,
          updatedAt: timestamp,
          deletedAt: null,
        };
        await this.database.series.put(created);
        return created;
      });
    });
  }

  mergeAuthorsIfUnlocked(
    seriesId: string,
    authors: readonly string[],
  ): Promise<SeriesRecord | null> {
    return this.enqueue(async () => {
      const normalizedId = seriesId.trim();
      if (normalizedId.length === 0) {
        return null;
      }
      const incomingAuthors = normalizeUniqueStrings(authors);

      return this.database.transaction("rw", this.database.series, async () => {
        const existing = await this.findActiveMutableSeries(normalizedId);
        if (existing === null) {
          return null;
        }
        if (existing.metadataLocked || incomingAuthors.length === 0) {
          return existing;
        }
        const mergedAuthors = mergeUniqueStrings(
          existing.authors,
          incomingAuthors,
        );
        if (mergedAuthors.length === existing.authors.length) {
          return existing;
        }
        const updated: SeriesRecord = {
          ...existing,
          authors: mergedAuthors,
        };
        await this.database.series.put(updated);
        return updated;
      });
    });
  }

  updateLastReadAt(
    seriesId: string,
    lastReadAt: number,
  ): Promise<SeriesRecord | null> {
    return this.enqueue(async () => {
      const normalizedId = seriesId.trim();
      if (normalizedId.length === 0 || !Number.isFinite(lastReadAt)) {
        return null;
      }

      return this.database.transaction("rw", this.database.series, async () => {
        const existing = await this.findActiveMutableSeries(normalizedId);
        if (existing === null) {
          return null;
        }
        const updated: SeriesRecord = {
          ...existing,
          lastReadAt,
        };
        await this.database.series.put(updated);
        return updated;
      });
    });
  }

  applyAutoEnrichedMetadata(
    seriesId: string,
    patch: ApplyAutoEnrichedMetadataInput,
  ): Promise<SeriesRecord | null> {
    return this.enqueue(async () => {
      const normalizedId = seriesId.trim();
      if (normalizedId.length === 0) {
        return null;
      }

      return this.database.transaction("rw", this.database.series, async () => {
        const existing = await this.findActiveMutableSeries(normalizedId);
        if (
          existing === null ||
          existing.metadataLocked ||
          existing.metadataStatus !== "pending"
        ) {
          return null;
        }

        const nextTitleReading =
          patch.titleReading !== undefined &&
          patch.titleReading.trim().length > 0
            ? patch.titleReading.trim()
            : existing.titleReading;

        const updated: SeriesRecord = {
          ...existing,
          titleReading: nextTitleReading,
          authors:
            patch.authors !== undefined
              ? normalizeUniqueStrings(patch.authors)
              : existing.authors,
          publisher:
            patch.publisher !== undefined
              ? patch.publisher.trim()
              : existing.publisher,
          label:
            patch.label !== undefined ? patch.label.trim() : existing.label,
          tags:
            patch.tags !== undefined
              ? normalizeUniqueStrings(patch.tags)
              : existing.tags,
          synopsis:
            patch.synopsis !== undefined
              ? patch.synopsis.trim()
              : existing.synopsis,
          publicationStatus:
            patch.publicationStatus ?? existing.publicationStatus,
          knownTotalVolumes:
            patch.knownTotalVolumes !== undefined
              ? normalizePositiveIntOrNull(patch.knownTotalVolumes)
              : existing.knownTotalVolumes,
          externalIds:
            patch.externalIds !== undefined
              ? normalizeExternalIds(patch.externalIds)
              : existing.externalIds,
          metadataStatus: patch.metadataStatus,
        };
        await this.database.series.put(updated);
        return updated;
      });
    });
  }

  applyMetadataCandidate(
    seriesId: string,
    candidate: MergedMetadataCandidate,
  ): Promise<SeriesRecord | null> {
    return this.enqueue(async () => {
      const title = candidate.title.trim();
      if (title.length === 0) {
        throw new Error("title must not be empty");
      }
      const normalizedId = seriesId.trim();
      if (normalizedId.length === 0) {
        return null;
      }

      return this.database.transaction("rw", this.database.series, async () => {
        const existing = await this.findActiveMutableSeries(normalizedId);
        if (existing === null) {
          return null;
        }

        const updated: SeriesRecord = {
          ...existing,
          title,
          titleReading: resolveNormalizedTitleReading(
            candidate.titleReading,
            title,
          ),
          authors: normalizeUniqueStrings(candidate.authors),
          publisher: candidate.publisher?.trim() ?? "",
          label: candidate.label?.trim() ?? "",
          tags: normalizeUniqueStrings(candidate.tags),
          synopsis: candidate.synopsis?.trim() ?? "",
          publicationStatus: candidate.publicationStatus,
          knownTotalVolumes: normalizePositiveIntOrNull(
            candidate.knownTotalVolumes,
          ),
          externalIds: normalizeExternalIds(candidate.externalIds),
          metadataStatus: "resolved",
          sourceTitleKeys: mergeSourceTitleKeys(
            existing.sourceTitleKeys,
            existing.title,
            title,
          ),
          metadataLocked: true,
          updatedAt: this.now(),
        };
        await this.database.series.put(updated);
        return updated;
      });
    });
  }

  updateManualMetadata(
    seriesId: string,
    input: UpdateManualMetadataInput,
  ): Promise<SeriesRecord | null> {
    return this.enqueue(async () => {
      const title = input.title.trim();
      if (title.length === 0) {
        throw new Error("title must not be empty");
      }
      if (
        input.knownTotalVolumes !== null &&
        (!Number.isSafeInteger(input.knownTotalVolumes) ||
          input.knownTotalVolumes <= 0)
      ) {
        throw new Error("knownTotalVolumes must be a positive integer or null");
      }
      const normalizedId = seriesId.trim();
      if (normalizedId.length === 0) {
        return null;
      }

      return this.database.transaction("rw", this.database.series, async () => {
        const existing = await this.findActiveMutableSeries(normalizedId);
        if (existing === null) {
          return null;
        }

        const updated: SeriesRecord = {
          ...existing,
          title,
          titleReading: resolveNormalizedTitleReading(
            input.titleReading,
            title,
          ),
          authors: normalizeUniqueStrings(input.authors),
          publisher: input.publisher.trim(),
          label: input.label.trim(),
          tags: normalizeUniqueStrings(input.tags),
          synopsis: input.synopsis.trim(),
          publicationStatus: input.publicationStatus,
          knownTotalVolumes: input.knownTotalVolumes,
          metadataStatus: "resolved",
          sourceTitleKeys: mergeSourceTitleKeys(
            existing.sourceTitleKeys,
            existing.title,
            title,
          ),
          metadataLocked: input.metadataLocked,
          updatedAt: this.now(),
        };
        await this.database.series.put(updated);
        return updated;
      });
    });
  }

  setMetadataLocked(
    seriesId: string,
    locked: boolean,
  ): Promise<SeriesRecord | null> {
    return this.enqueue(async () => {
      const normalizedId = seriesId.trim();
      if (normalizedId.length === 0) {
        return null;
      }

      return this.database.transaction("rw", this.database.series, async () => {
        const existing = await this.findActiveMutableSeries(normalizedId);
        if (existing === null) {
          return null;
        }
        const updated: SeriesRecord = {
          ...existing,
          metadataLocked: locked,
          updatedAt: this.now(),
        };
        await this.database.series.put(updated);
        return updated;
      });
    });
  }

  setRepresentativeVolumeId(
    seriesId: string,
    representativeVolumeId: string | null,
  ): Promise<SeriesRecord | null> {
    return this.enqueue(async () => {
      const normalizedId = seriesId.trim();
      if (normalizedId.length === 0) {
        return null;
      }
      const normalizedRepId =
        representativeVolumeId === null
          ? null
          : representativeVolumeId.trim() || null;

      return this.database.transaction("rw", this.database.series, async () => {
        const existing = await this.findActiveMutableSeries(normalizedId);
        if (existing === null) {
          return null;
        }
        if (existing.representativeVolumeId === normalizedRepId) {
          return existing;
        }
        const updated: SeriesRecord = {
          ...existing,
          representativeVolumeId: normalizedRepId,
          updatedAt: this.now(),
        };
        await this.database.series.put(updated);
        return updated;
      });
    });
  }

  setReaderPreset(
    seriesId: string,
    preset: ReaderSettings | null,
  ): Promise<SeriesRecord | null> {
    return this.enqueue(async () => {
      const normalizedId = seriesId.trim();
      if (normalizedId.length === 0) {
        return null;
      }

      return this.database.transaction("rw", this.database.series, async () => {
        const existing = await this.findActiveMutableSeries(normalizedId);
        if (existing === null) {
          return null;
        }
        if (preset === null) {
          if (existing.readerPresetJson === null) {
            return existing;
          }
          const updated: SeriesRecord = {
            ...existing,
            readerPresetJson: null,
            updatedAt: this.now(),
          };
          await this.database.series.put(updated);
          return updated;
        }
        const updated: SeriesRecord = {
          ...existing,
          readerPresetJson: serializeReaderSettingsV2(preset),
          updatedAt: this.now(),
        };
        await this.database.series.put(updated);
        return updated;
      });
    });
  }

  resetNotFoundMetadataToPending(
    eligibleSeriesIds: ReadonlySet<string>,
  ): Promise<number> {
    return this.enqueue(async () => {
      if (eligibleSeriesIds.size === 0) {
        return 0;
      }

      return this.database.transaction("rw", this.database.series, async () => {
        const valid = await this.loadValidRecords();
        const targets = valid.filter(
          (record) =>
            eligibleSeriesIds.has(record.id) &&
            record.deletedAt === null &&
            !record.metadataLocked &&
            record.metadataStatus === "not_found",
        );
        if (targets.length === 0) {
          return 0;
        }
        await this.database.series.bulkPut(
          targets.map((record) => ({
            ...record,
            metadataStatus: "pending",
          })),
        );
        return targets.length;
      });
    });
  }
}
