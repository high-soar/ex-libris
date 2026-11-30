import type { BookshelfFilterCriteria } from "./bookshelfSearchEngine";

export const SMART_FILTER_SCHEMA_VERSION = 1;
export const COLLECTION_NAME_MAX_LENGTH = 40;

export type CollectionNameValidationResult =
  | {
      readonly ok: true;
      readonly normalizedName: string;
      readonly nameKey: string;
    }
  | {
      readonly ok: false;
      readonly error: string;
    };

export type SmartFilterInvalidReason =
  | "null-input"
  | "invalid-json"
  | "forbidden-key"
  | "invalid-structure"
  | "unsupported-version"
  | "invalid-criteria"
  | "empty-criteria";

export type SmartFilterParseResult =
  | {
      readonly status: "valid";
      readonly criteria: BookshelfFilterCriteria;
    }
  | {
      readonly status: "invalid";
      readonly reason: SmartFilterInvalidReason;
    };

export function normalizeCollectionNameKey(name: string): string {
  void name;
  return "";
}

export function validateCollectionName(
  raw: string,
  existingActiveNames: readonly string[],
  excludeCurrentName?: string,
): CollectionNameValidationResult {
  void raw;
  void existingActiveNames;
  void excludeCurrentName;
  return { ok: false, error: "not implemented" };
}

export function serializeSmartFilterJson(
  criteria: BookshelfFilterCriteria,
): string {
  void criteria;
  return "";
}

export function parseSmartFilterJson(
  raw: string | null,
): SmartFilterParseResult {
  void raw;
  return { status: "invalid", reason: "null-input" };
}
