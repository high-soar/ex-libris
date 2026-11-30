import {
  hasActiveBookshelfFilter,
  type BookshelfFilterCriteria,
  type BookshelfReadStatusFilter,
} from "./bookshelfSearchEngine";

export const SMART_FILTER_SCHEMA_VERSION = 1;
export const COLLECTION_NAME_MAX_LENGTH = 40;

const WHITESPACE_RUN_PATTERN = /\s+/g;
const FORBIDDEN_JSON_KEYS = new Set(["__proto__", "constructor", "prototype"]);
const VALID_READ_STATUS_FILTERS = new Set<string>([
  "all",
  "unread",
  "reading",
  "completed",
]);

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

function hasOwn(obj: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isValidReadStatusFilter(
  value: unknown,
): value is BookshelfReadStatusFilter {
  return typeof value === "string" && VALID_READ_STATUS_FILTERS.has(value);
}

function normalizeTagList(tags: readonly string[]): string[] {
  const seen = new Set<string>();
  const normalized: string[] = [];
  for (const tag of tags) {
    const trimmed = tag.trim();
    if (trimmed.length === 0 || seen.has(trimmed)) {
      continue;
    }
    seen.add(trimmed);
    normalized.push(trimmed);
  }
  return normalized;
}

export function normalizeCollectionNameKey(name: string): string {
  return name
    .normalize("NFKC")
    .replace(WHITESPACE_RUN_PATTERN, " ")
    .trim()
    .toLowerCase();
}

export function validateCollectionName(
  raw: string,
  existingActiveNames: readonly string[],
  excludeCurrentName?: string,
): CollectionNameValidationResult {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return {
      ok: false,
      error: "コレクション名を入力してください。",
    };
  }
  if (trimmed.length > COLLECTION_NAME_MAX_LENGTH) {
    return {
      ok: false,
      error: `コレクション名は${COLLECTION_NAME_MAX_LENGTH}文字以内で入力してください。`,
    };
  }

  const nameKey = normalizeCollectionNameKey(trimmed);
  const excludeKey =
    excludeCurrentName !== undefined
      ? normalizeCollectionNameKey(excludeCurrentName)
      : null;

  for (const existingName of existingActiveNames) {
    const existingKey = normalizeCollectionNameKey(existingName);
    if (excludeKey !== null && existingKey === excludeKey) {
      continue;
    }
    if (existingKey === nameKey) {
      return {
        ok: false,
        error: "同じ名前のコレクションが既に存在します。",
      };
    }
  }

  return {
    ok: true,
    normalizedName: trimmed,
    nameKey,
  };
}

export function serializeSmartFilterJson(
  criteria: BookshelfFilterCriteria,
): string {
  const normalizedRoot =
    criteria.rootFolderId !== null ? criteria.rootFolderId.trim() : "";
  const normalized: BookshelfFilterCriteria = {
    query: criteria.query.trim(),
    rootFolderId: normalizedRoot.length > 0 ? normalizedRoot : null,
    readStatus: criteria.readStatus,
    tags: normalizeTagList(criteria.tags),
  };

  if (!hasActiveBookshelfFilter(normalized)) {
    throw new Error(
      "スマートコレクションの保存には1つ以上の絞り込み条件が必要です。",
    );
  }

  return JSON.stringify({
    version: SMART_FILTER_SCHEMA_VERSION,
    criteria: normalized,
  });
}

export function parseSmartFilterJson(
  raw: string | null,
): SmartFilterParseResult {
  if (raw === null) {
    return { status: "invalid", reason: "null-input" };
  }

  let hasForbiddenKey = false;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw, (key, value: unknown) => {
      if (FORBIDDEN_JSON_KEYS.has(key)) {
        hasForbiddenKey = true;
      }
      return value;
    });
  } catch {
    return { status: "invalid", reason: "invalid-json" };
  }

  if (hasForbiddenKey) {
    return { status: "invalid", reason: "forbidden-key" };
  }

  if (!isPlainObject(parsed) || !hasOwn(parsed, "version")) {
    return { status: "invalid", reason: "invalid-structure" };
  }

  if (parsed.version !== SMART_FILTER_SCHEMA_VERSION) {
    return { status: "invalid", reason: "unsupported-version" };
  }

  if (!hasOwn(parsed, "criteria") || !isPlainObject(parsed.criteria)) {
    return { status: "invalid", reason: "invalid-criteria" };
  }

  const rawCriteria = parsed.criteria;
  if (
    !hasOwn(rawCriteria, "query") ||
    typeof rawCriteria.query !== "string" ||
    !hasOwn(rawCriteria, "rootFolderId") ||
    !hasOwn(rawCriteria, "readStatus") ||
    !isValidReadStatusFilter(rawCriteria.readStatus) ||
    !hasOwn(rawCriteria, "tags") ||
    !Array.isArray(rawCriteria.tags) ||
    !rawCriteria.tags.every((tag): tag is string => typeof tag === "string")
  ) {
    return { status: "invalid", reason: "invalid-criteria" };
  }

  const rawRootFolderId = rawCriteria.rootFolderId;
  let rootFolderId: string | null;
  if (rawRootFolderId === null) {
    rootFolderId = null;
  } else if (
    typeof rawRootFolderId === "string" &&
    rawRootFolderId.trim().length > 0
  ) {
    rootFolderId = rawRootFolderId.trim();
  } else {
    return { status: "invalid", reason: "invalid-criteria" };
  }

  const criteria: BookshelfFilterCriteria = {
    query: rawCriteria.query.trim(),
    rootFolderId,
    readStatus: rawCriteria.readStatus,
    tags: normalizeTagList(rawCriteria.tags),
  };

  if (!hasActiveBookshelfFilter(criteria)) {
    return { status: "invalid", reason: "empty-criteria" };
  }

  return { status: "valid", criteria };
}
