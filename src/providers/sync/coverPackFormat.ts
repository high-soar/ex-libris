import { diagnosticLogger } from "../../diagnostics/diagnosticLogger";
import type { DiagnosticLogger } from "../../diagnostics/types";
import {
  type CompressBackupOptions,
  type DecompressBackupOptions,
  compressBackupText,
  decompressBackupText,
} from "./backupCompression";
import { isPlainObject, parseJsonRejectingForbiddenKeys } from "./backupFormat";
import { CloudBackupError } from "./cloudBackupErrors";
import {
  type BuildCoverPackInput,
  type BuiltCoverPack,
  type BuiltCoverPackEntryMeta,
  COVER_BACKUP_BATCH_COALESCE_MS,
  COVER_BACKUP_BATCH_MIN_COUNT,
  COVER_BACKUP_MIN_INTERVAL_MS,
  COVER_BACKUP_REMAINDER_DEBOUNCE_MS,
  COVER_MANIFEST_APP_PROPERTY_TYPE,
  COVER_MANIFEST_FORMAT_ID,
  COVER_MANIFEST_MIME_TYPE,
  COVER_MANIFEST_SCHEMA_VERSION,
  COVER_PACK_APP_PROPERTY_TYPE,
  COVER_PACK_COMPACT_LIVE_RATIO,
  COVER_PACK_COMPACT_MAX_PER_RUN,
  COVER_PACK_FORMAT_ID,
  COVER_PACK_FORMAT_VERSION,
  COVER_PACK_HARD_MAX_BYTES,
  COVER_PACK_MAGIC,
  COVER_PACK_MAX_ENTRIES_PER_PACK,
  COVER_PACK_MAX_HEADER_BYTES,
  COVER_PACK_MAX_SINGLE_ENTRY_BYTES,
  COVER_PACK_MIME_TYPE,
  COVER_PACK_TARGET_MAX_BYTES,
  COVER_PACK_TINY_COALESCE_MIN_COUNT,
  COVER_PACK_TINY_MAX_BYTES,
  type CoverBackupBucket,
  type CoverBackupGcPlan,
  type CoverKeySource,
  type CoverManifestEntryRecord,
  type CoverManifestPackRecord,
  type CoverManifestPayloadV1,
  type CoverPackCompactionTask,
  type CoverPackHeaderEntryV1,
  type CoverPackHeaderV1,
  type CoverPackInputEntry,
  type CoverPackTier,
  type EncodedCoverManifest,
  type ExtractCoverPackResult,
  type ExtractedCoverPackEntry,
  type PackCoverEntriesInput,
  type PackCoverEntriesResult,
  type ParsedCoverPack,
  type PlanCoverBackupGcInput,
  type SelectCoverPackBatchCandidate,
  type SelectCoverPackBatchOptions,
  type SelectCoverPackBatchResult,
} from "./coverPackTypes";

export {
  COVER_BACKUP_BATCH_COALESCE_MS,
  COVER_BACKUP_BATCH_MIN_COUNT,
  COVER_BACKUP_MIN_INTERVAL_MS,
  COVER_BACKUP_REMAINDER_DEBOUNCE_MS,
  COVER_MANIFEST_APP_PROPERTY_TYPE,
  COVER_MANIFEST_FORMAT_ID,
  COVER_MANIFEST_MIME_TYPE,
  COVER_MANIFEST_SCHEMA_VERSION,
  COVER_PACK_APP_PROPERTY_TYPE,
  COVER_PACK_COMPACT_LIVE_RATIO,
  COVER_PACK_COMPACT_MAX_PER_RUN,
  COVER_PACK_FORMAT_ID,
  COVER_PACK_FORMAT_VERSION,
  COVER_PACK_HARD_MAX_BYTES,
  COVER_PACK_MAGIC,
  COVER_PACK_MAX_ENTRIES_PER_PACK,
  COVER_PACK_MAX_HEADER_BYTES,
  COVER_PACK_MAX_SINGLE_ENTRY_BYTES,
  COVER_PACK_MIME_TYPE,
  COVER_PACK_TARGET_MAX_BYTES,
  COVER_PACK_TINY_COALESCE_MIN_COUNT,
  COVER_PACK_TINY_MAX_BYTES,
};

const ELCP_PREFIX_BYTES = 12;
const ELCP_MAGIC_BYTES = [0x45, 0x4c, 0x43, 0x50] as const;
const SHA256_PATTERN = /^[0-9a-f]{64}$/;
const ZERO_SHA256 = "0".repeat(64);
const PLACEHOLDER_PACK_ID = "0".repeat(16);
const PLACEHOLDER_CREATED_AT = 9_999_999_999_999;

const TEXT_ENCODER = new TextEncoder();
const PACK_HEADER_REQUIRED_KEYS = [
  "format",
  "schemaVersion",
  "packId",
  "tier",
  "createdAt",
  "entries",
] as const;
const PACK_HEADER_ENTRY_REQUIRED_KEYS = [
  "coverKey",
  "byteOffset",
  "byteLength",
  "sha256",
] as const;
const MANIFEST_PACK_REQUIRED_KEYS = [
  "packId",
  "fileId",
  "tier",
  "byteSize",
  "totalEntryCount",
  "sha256",
  "createdAt",
] as const;
const MANIFEST_ENTRY_REQUIRED_KEYS = [
  "coverKey",
  "packId",
  "byteSize",
  "sha256",
] as const;

function hasOwn(obj: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isCoverBackupBucket(value: unknown): value is CoverBackupBucket {
  return value === "b0" || value === "b1";
}

function isCoverPackTier(value: unknown): value is CoverPackTier {
  return value === "rep" || value === "other";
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

function hasAllOwnKeys(
  obj: Record<string, unknown>,
  keys: readonly string[],
): boolean {
  for (const key of keys) {
    if (!hasOwn(obj, key)) {
      return false;
    }
  }
  return true;
}

function utf8ByteLength(text: string): number {
  return TEXT_ENCODER.encode(text).byteLength;
}

function estimateBaseHeaderBytes(
  packId: string,
  tier: CoverPackTier,
  createdAt: number,
): number {
  return utf8ByteLength(
    JSON.stringify({
      format: COVER_PACK_FORMAT_ID,
      schemaVersion: COVER_PACK_FORMAT_VERSION,
      packId,
      tier,
      createdAt,
      entries: [],
    }),
  );
}

function estimateHeaderEntryBytes(
  coverKey: string,
  byteOffset: number,
  byteLength: number,
): number {
  return utf8ByteLength(
    JSON.stringify({
      coverKey,
      byteOffset,
      byteLength,
      sha256: ZERO_SHA256,
    }),
  );
}

interface PackSizeState {
  readonly entryCount: number;
  readonly headerBytes: number;
  readonly payloadBytes: number;
  readonly totalBytes: number;
}

function createInitialPackSizeState(
  packId: string,
  tier: CoverPackTier,
  createdAt: number,
): PackSizeState {
  const headerBytes = estimateBaseHeaderBytes(packId, tier, createdAt);
  return {
    entryCount: 0,
    headerBytes,
    payloadBytes: 0,
    totalBytes: ELCP_PREFIX_BYTES + headerBytes,
  };
}

function appendEntryToPackSize(
  state: PackSizeState,
  coverKey: string,
  byteSize: number,
): PackSizeState {
  const entryHeaderBytes = estimateHeaderEntryBytes(
    coverKey,
    state.payloadBytes,
    byteSize,
  );
  const commaBytes = state.entryCount > 0 ? 1 : 0;
  const headerBytes = state.headerBytes + commaBytes + entryHeaderBytes;
  const payloadBytes = state.payloadBytes + byteSize;
  return {
    entryCount: state.entryCount + 1,
    headerBytes,
    payloadBytes,
    totalBytes: ELCP_PREFIX_BYTES + headerBytes + payloadBytes,
  };
}

function exceedsPackCapacity(
  nextState: PackSizeState,
  limits: {
    readonly maxTotalBytes: number;
    readonly maxEntries: number;
    readonly maxHeaderBytes: number;
  },
): boolean {
  return (
    nextState.totalBytes > limits.maxTotalBytes ||
    nextState.entryCount > limits.maxEntries ||
    nextState.headerBytes > limits.maxHeaderBytes
  );
}

export function buildCoverFileFingerprint(
  md5Checksum: string | null,
  fileSize: number,
): string {
  if (md5Checksum !== null && md5Checksum.trim().length > 0) {
    return `md5:${md5Checksum.trim()}`;
  }
  return `size:${String(fileSize)}`;
}

export function buildCoverKey(source: CoverKeySource): string {
  const fingerprint = buildCoverFileFingerprint(
    source.md5Checksum,
    source.fileSize,
  );
  return `${encodeURIComponent(source.driveFileId)}|${fingerprint}|${source.coverCropMode}|${source.coverPageIndex}`;
}

export async function computeSha256Hex(bytes: Uint8Array): Promise<string> {
  const view = new Uint8Array(
    bytes.buffer as ArrayBuffer,
    bytes.byteOffset,
    bytes.byteLength,
  );
  const digest = await globalThis.crypto.subtle.digest("SHA-256", view);
  const hashBytes = new Uint8Array(digest);
  let hex = "";
  for (const byte of hashBytes) {
    hex += byte.toString(16).padStart(2, "0");
  }
  return hex;
}

export function buildCoverPackId(idSeed?: string): string {
  const rawSeed = idSeed ?? globalThis.crypto.randomUUID();
  const cleaned = rawSeed
    .replace(/[^a-zA-Z0-9]/g, "")
    .toLowerCase()
    .slice(0, 16);
  return cleaned.length > 0 ? cleaned : "00000000";
}

export function buildCoverPackFileName(
  bucket: CoverBackupBucket,
  tier: CoverPackTier,
  packId: string,
): string {
  return `ex-libris-cover-pack-${bucket}-${tier}-${packId}.bin`;
}

export function buildCoverManifestFileName(
  bucket: CoverBackupBucket,
  updatedAt: number,
  idSeed?: string,
): string {
  const rawSeed = idSeed ?? globalThis.crypto.randomUUID();
  const cleaned = rawSeed
    .replace(/[^a-zA-Z0-9]/g, "")
    .toLowerCase()
    .slice(0, 8);
  const shortId = cleaned.length > 0 ? cleaned : "00000000";
  return `ex-libris-cover-manifest-${bucket}-${updatedAt}-${shortId}.json.gz`;
}

export function selectNextCoverPackBatch<
  T extends SelectCoverPackBatchCandidate,
>(
  candidates: readonly T[],
  options: SelectCoverPackBatchOptions = {},
): SelectCoverPackBatchResult<T> {
  const tier = options.tier ?? "rep";
  const maxTotalBytes = options.targetMaxBytes ?? COVER_PACK_TARGET_MAX_BYTES;
  const maxSingleEntryBytes =
    options.maxSingleEntryBytes ?? COVER_PACK_MAX_SINGLE_ENTRY_BYTES;
  const maxEntries =
    options.maxEntriesPerPack ?? COVER_PACK_MAX_ENTRIES_PER_PACK;
  const maxHeaderBytes = options.maxHeaderBytes ?? COVER_PACK_MAX_HEADER_BYTES;

  const selected: T[] = [];
  let remaining: readonly T[] = [];
  let skippedInvalidCount = 0;
  let sizeState = createInitialPackSizeState(
    PLACEHOLDER_PACK_ID,
    tier,
    PLACEHOLDER_CREATED_AT,
  );
  let estimatedPackBytes = 0;

  for (let i = 0; i < candidates.length; i += 1) {
    const candidate = candidates[i]!;
    if (
      !Number.isSafeInteger(candidate.byteSize) ||
      candidate.byteSize <= 0 ||
      candidate.byteSize > maxSingleEntryBytes
    ) {
      skippedInvalidCount += 1;
      continue;
    }

    const nextState = appendEntryToPackSize(
      sizeState,
      candidate.coverKey,
      candidate.byteSize,
    );
    if (
      selected.length > 0 &&
      exceedsPackCapacity(nextState, {
        maxTotalBytes,
        maxEntries,
        maxHeaderBytes,
      })
    ) {
      remaining = candidates.slice(i);
      break;
    }

    selected.push(candidate);
    sizeState = nextState;
    estimatedPackBytes = nextState.totalBytes;
  }

  return {
    selected,
    remaining,
    skippedInvalidCount,
    estimatedPackBytes,
  };
}

export async function buildCoverPack(
  input: BuildCoverPackInput,
  options: { readonly logger?: DiagnosticLogger } = {},
): Promise<BuiltCoverPack> {
  const logger = options.logger ?? diagnosticLogger;
  const maxPackBytes = input.maxPackBytes ?? COVER_PACK_HARD_MAX_BYTES;
  const maxHeaderBytes = input.maxHeaderBytes ?? COVER_PACK_MAX_HEADER_BYTES;

  if (!isNonEmptyString(input.packId)) {
    throwPayloadInvalid("Invalid cover pack packId");
  }
  if (!Number.isFinite(input.createdAt) || input.createdAt < 0) {
    throwPayloadInvalid("Invalid cover pack createdAt");
  }

  const validEntries: CoverPackInputEntry[] = [];
  const seenKeys = new Set<string>();
  let skippedCount = 0;

  for (const entry of input.entries) {
    if (!isNonEmptyString(entry.coverKey)) {
      throwPayloadInvalid("Invalid cover pack entry coverKey");
    }
    if (
      entry.bytes.byteLength === 0 ||
      entry.bytes.byteLength > COVER_PACK_MAX_SINGLE_ENTRY_BYTES
    ) {
      skippedCount += 1;
      logger.warn(
        "backup",
        "Skipped invalid cover entry while packing",
        "reason=entry-size-out-of-bounds",
      );
      continue;
    }
    if (seenKeys.has(entry.coverKey)) {
      throwPayloadInvalid("Duplicate coverKey in cover pack");
    }
    seenKeys.add(entry.coverKey);
    validEntries.push(entry);
  }

  if (
    validEntries.length === 0 ||
    validEntries.length > COVER_PACK_MAX_ENTRIES_PER_PACK
  ) {
    throwPayloadInvalid("Cover pack entry count out of bounds");
  }

  const headerEntries: CoverPackHeaderEntryV1[] = [];
  const builtEntries: BuiltCoverPackEntryMeta[] = [];
  let payloadOffset = 0;

  for (const entry of validEntries) {
    const sha256 = await computeSha256Hex(entry.bytes);
    const byteLength = entry.bytes.byteLength;
    headerEntries.push({
      coverKey: entry.coverKey,
      byteOffset: payloadOffset,
      byteLength,
      sha256,
    });
    builtEntries.push({
      coverKey: entry.coverKey,
      byteSize: byteLength,
      sha256,
    });
    payloadOffset += byteLength;
  }

  const header: CoverPackHeaderV1 = {
    format: COVER_PACK_FORMAT_ID,
    schemaVersion: COVER_PACK_FORMAT_VERSION,
    packId: input.packId,
    tier: input.tier,
    createdAt: input.createdAt,
    entries: headerEntries,
  };

  const headerBytes = TEXT_ENCODER.encode(JSON.stringify(header));
  if (headerBytes.byteLength > maxHeaderBytes) {
    throwPayloadInvalid("Cover pack header exceeds maximum allowed bytes");
  }

  const totalBytes = ELCP_PREFIX_BYTES + headerBytes.byteLength + payloadOffset;
  if (totalBytes > maxPackBytes) {
    throwPayloadInvalid("Cover pack exceeds maximum allowed bytes");
  }

  const packBytes = new Uint8Array(totalBytes);
  packBytes.set(ELCP_MAGIC_BYTES, 0);
  const view = new DataView(
    packBytes.buffer,
    packBytes.byteOffset,
    packBytes.byteLength,
  );
  view.setUint16(4, COVER_PACK_FORMAT_VERSION, false);
  view.setUint16(6, 0, false);
  view.setUint32(8, headerBytes.byteLength, false);
  packBytes.set(headerBytes, ELCP_PREFIX_BYTES);

  let writeOffset = ELCP_PREFIX_BYTES + headerBytes.byteLength;
  for (const entry of validEntries) {
    packBytes.set(entry.bytes, writeOffset);
    writeOffset += entry.bytes.byteLength;
  }

  const sha256 = await computeSha256Hex(packBytes);

  return {
    packId: input.packId,
    tier: input.tier,
    createdAt: input.createdAt,
    bytes: packBytes,
    byteSize: packBytes.byteLength,
    sha256,
    header,
    entries: builtEntries,
    skippedCount,
  };
}

export async function packCoverEntriesIntoPacks(
  input: PackCoverEntriesInput,
  options: { readonly logger?: DiagnosticLogger } = {},
): Promise<PackCoverEntriesResult> {
  const logger = options.logger ?? diagnosticLogger;
  const maxTotalBytes = input.targetMaxBytes ?? COVER_PACK_TARGET_MAX_BYTES;
  const hardMaxBytes = input.hardMaxBytes ?? COVER_PACK_HARD_MAX_BYTES;
  const maxEntries = input.maxEntriesPerPack ?? COVER_PACK_MAX_ENTRIES_PER_PACK;
  const maxHeaderBytes = input.maxHeaderBytes ?? COVER_PACK_MAX_HEADER_BYTES;
  const packIdGenerator = input.packIdGenerator ?? (() => buildCoverPackId());

  const validEntries: CoverPackInputEntry[] = [];
  let skippedCount = 0;

  for (const entry of input.entries) {
    if (
      entry.bytes.byteLength === 0 ||
      entry.bytes.byteLength > COVER_PACK_MAX_SINGLE_ENTRY_BYTES
    ) {
      skippedCount += 1;
      logger.warn(
        "backup",
        "Skipped invalid cover entry while packing",
        "reason=entry-size-out-of-bounds",
      );
      continue;
    }
    validEntries.push(entry);
  }

  const packs: BuiltCoverPack[] = [];
  let currentEntries: CoverPackInputEntry[] = [];
  let currentPackId = packIdGenerator(0);
  let sizeState = createInitialPackSizeState(
    currentPackId,
    input.tier,
    input.createdAt,
  );

  const flushPack = async () => {
    const built = await buildCoverPack(
      {
        packId: currentPackId,
        tier: input.tier,
        createdAt: input.createdAt,
        entries: currentEntries,
        maxPackBytes: hardMaxBytes,
        maxHeaderBytes,
      },
      { logger },
    );
    packs.push(built);
  };

  for (const entry of validEntries) {
    let nextState = appendEntryToPackSize(
      sizeState,
      entry.coverKey,
      entry.bytes.byteLength,
    );
    if (
      currentEntries.length > 0 &&
      exceedsPackCapacity(nextState, {
        maxTotalBytes,
        maxEntries,
        maxHeaderBytes,
      })
    ) {
      await flushPack();
      currentEntries = [];
      currentPackId = packIdGenerator(packs.length);
      sizeState = createInitialPackSizeState(
        currentPackId,
        input.tier,
        input.createdAt,
      );
      nextState = appendEntryToPackSize(
        sizeState,
        entry.coverKey,
        entry.bytes.byteLength,
      );
    }

    sizeState = nextState;
    currentEntries.push(entry);
  }

  if (currentEntries.length > 0) {
    await flushPack();
  }

  return { packs, skippedCount };
}

function parsePackHeaderEntry(
  raw: unknown,
  payloadLength: number,
): CoverPackHeaderEntryV1 {
  if (
    !isPlainObject(raw) ||
    !hasAllOwnKeys(raw, PACK_HEADER_ENTRY_REQUIRED_KEYS)
  ) {
    throwPayloadInvalid("Invalid cover pack header entry");
  }
  const coverKey = raw.coverKey;
  const byteOffset = raw.byteOffset;
  const byteLength = raw.byteLength;
  const sha256 = raw.sha256;

  if (
    !isNonEmptyString(coverKey) ||
    typeof byteOffset !== "number" ||
    !Number.isSafeInteger(byteOffset) ||
    byteOffset < 0 ||
    typeof byteLength !== "number" ||
    !Number.isSafeInteger(byteLength) ||
    byteLength < 0 ||
    byteLength > COVER_PACK_MAX_SINGLE_ENTRY_BYTES ||
    byteOffset + byteLength > payloadLength ||
    typeof sha256 !== "string" ||
    !SHA256_PATTERN.test(sha256)
  ) {
    throwPayloadInvalid("Invalid cover pack header entry fields");
  }

  return {
    coverKey,
    byteOffset,
    byteLength,
    sha256,
  };
}

export function parseCoverPack(bytes: Uint8Array): ParsedCoverPack {
  if (
    bytes.byteLength < ELCP_PREFIX_BYTES ||
    bytes.byteLength > COVER_PACK_HARD_MAX_BYTES
  ) {
    throwPayloadInvalid("Cover pack size out of bounds");
  }

  for (let i = 0; i < ELCP_MAGIC_BYTES.length; i += 1) {
    if (bytes[i] !== ELCP_MAGIC_BYTES[i]) {
      throwPayloadInvalid("Invalid cover pack magic");
    }
  }

  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const binaryVersion = view.getUint16(4, false);
  if (binaryVersion === 0) {
    throwPayloadInvalid("Invalid cover pack binary version 0");
  }
  if (binaryVersion !== COVER_PACK_FORMAT_VERSION) {
    throw new CloudBackupError(
      "UNSUPPORTED_SCHEMA",
      `Unsupported cover pack binary version: ${binaryVersion}`,
    );
  }

  const reservedFlags = view.getUint16(6, false);
  if (reservedFlags !== 0) {
    throwPayloadInvalid("Unsupported cover pack reserved flags");
  }

  const headerByteLength = view.getUint32(8, false);
  if (
    headerByteLength < 1 ||
    headerByteLength > COVER_PACK_MAX_HEADER_BYTES ||
    ELCP_PREFIX_BYTES + headerByteLength > bytes.byteLength
  ) {
    throwPayloadInvalid("Invalid cover pack headerByteLength");
  }

  const payloadOffset = ELCP_PREFIX_BYTES + headerByteLength;
  const payloadLength = bytes.byteLength - payloadOffset;

  let headerText: string;
  try {
    headerText = new TextDecoder("utf-8", { fatal: true }).decode(
      bytes.subarray(ELCP_PREFIX_BYTES, payloadOffset),
    );
  } catch (error) {
    throwPayloadInvalid("Invalid UTF-8 in cover pack header", error);
  }

  const parsed = parseJsonRejectingForbiddenKeys(
    headerText,
    "cover pack header",
  );
  if (
    !isPlainObject(parsed) ||
    !hasAllOwnKeys(parsed, PACK_HEADER_REQUIRED_KEYS)
  ) {
    throwPayloadInvalid("Invalid cover pack header root");
  }
  if (parsed.format !== COVER_PACK_FORMAT_ID) {
    throwPayloadInvalid("Invalid cover pack header format");
  }
  if (
    typeof parsed.schemaVersion !== "number" ||
    !Number.isSafeInteger(parsed.schemaVersion) ||
    parsed.schemaVersion < 1
  ) {
    throwPayloadInvalid("Invalid cover pack header schemaVersion");
  }
  if (parsed.schemaVersion !== COVER_PACK_FORMAT_VERSION) {
    throw new CloudBackupError(
      "UNSUPPORTED_SCHEMA",
      `Unsupported cover pack schemaVersion: ${parsed.schemaVersion}`,
    );
  }
  if (
    !isNonEmptyString(parsed.packId) ||
    !isCoverPackTier(parsed.tier) ||
    typeof parsed.createdAt !== "number" ||
    !Number.isFinite(parsed.createdAt) ||
    parsed.createdAt < 0 ||
    !Array.isArray(parsed.entries) ||
    parsed.entries.length === 0 ||
    parsed.entries.length > COVER_PACK_MAX_ENTRIES_PER_PACK
  ) {
    throwPayloadInvalid("Invalid cover pack header fields");
  }

  const entries: CoverPackHeaderEntryV1[] = [];
  const seenKeys = new Set<string>();
  const nonEmptyIntervals: { readonly start: number; readonly end: number }[] =
    [];

  for (const rawEntry of parsed.entries) {
    const entry = parsePackHeaderEntry(rawEntry, payloadLength);
    if (seenKeys.has(entry.coverKey)) {
      throwPayloadInvalid("Duplicate coverKey in cover pack header");
    }
    seenKeys.add(entry.coverKey);
    entries.push(entry);
    if (entry.byteLength > 0) {
      nonEmptyIntervals.push({
        start: entry.byteOffset,
        end: entry.byteOffset + entry.byteLength,
      });
    }
  }

  nonEmptyIntervals.sort((a, b) => a.start - b.start);
  for (let i = 1; i < nonEmptyIntervals.length; i += 1) {
    if (nonEmptyIntervals[i - 1]!.end > nonEmptyIntervals[i]!.start) {
      throwPayloadInvalid("Overlapping byte ranges in cover pack header");
    }
  }

  return {
    header: {
      format: COVER_PACK_FORMAT_ID,
      schemaVersion: COVER_PACK_FORMAT_VERSION,
      packId: parsed.packId,
      tier: parsed.tier,
      createdAt: parsed.createdAt,
      entries,
    },
    payloadOffset,
    bytes,
  };
}

export async function extractVerifiedCoverPackEntries(
  bytes: Uint8Array,
  options: { readonly logger?: DiagnosticLogger } = {},
): Promise<ExtractCoverPackResult> {
  const logger = options.logger ?? diagnosticLogger;
  const { header, payloadOffset } = parseCoverPack(bytes);

  const entries: ExtractedCoverPackEntry[] = [];
  let skippedCorruptCount = 0;

  for (const entry of header.entries) {
    if (entry.byteLength === 0) {
      skippedCorruptCount += 1;
      logger.warn(
        "backup",
        "Skipped corrupt cover pack entry",
        "reason=entry-hash-mismatch",
      );
      continue;
    }

    const slice = bytes.subarray(
      payloadOffset + entry.byteOffset,
      payloadOffset + entry.byteOffset + entry.byteLength,
    );
    const actualSha256 = await computeSha256Hex(slice);
    if (actualSha256 !== entry.sha256) {
      skippedCorruptCount += 1;
      logger.warn(
        "backup",
        "Skipped corrupt cover pack entry",
        "reason=entry-hash-mismatch",
      );
      continue;
    }

    entries.push({
      coverKey: entry.coverKey,
      bytes: slice,
      byteSize: entry.byteLength,
      sha256: entry.sha256,
    });
  }

  return {
    header,
    entries,
    skippedCorruptCount,
  };
}

function projectManifestPack(
  pack: CoverManifestPackRecord,
): CoverManifestPackRecord {
  return {
    packId: pack.packId,
    fileId: pack.fileId,
    tier: pack.tier,
    byteSize: pack.byteSize,
    totalEntryCount: pack.totalEntryCount,
    sha256: pack.sha256,
    createdAt: pack.createdAt,
  };
}

function projectManifestEntry(
  entry: CoverManifestEntryRecord,
): CoverManifestEntryRecord {
  return {
    coverKey: entry.coverKey,
    packId: entry.packId,
    byteSize: entry.byteSize,
    sha256: entry.sha256,
  };
}

export function validateCoverManifestPacksAndEntries(
  rawPacks: unknown,
  rawEntries: unknown,
): {
  readonly packs: readonly CoverManifestPackRecord[];
  readonly entries: readonly CoverManifestEntryRecord[];
} | null {
  if (!Array.isArray(rawPacks) || !Array.isArray(rawEntries)) {
    return null;
  }

  const packs: CoverManifestPackRecord[] = [];
  const packIds = new Set<string>();

  for (const rawPack of rawPacks) {
    if (
      !isPlainObject(rawPack) ||
      !hasAllOwnKeys(rawPack, MANIFEST_PACK_REQUIRED_KEYS)
    ) {
      return null;
    }
    const {
      packId,
      fileId,
      tier,
      byteSize,
      totalEntryCount,
      sha256,
      createdAt,
    } = rawPack;
    if (
      !isNonEmptyString(packId) ||
      packIds.has(packId) ||
      !isNonEmptyString(fileId) ||
      !isCoverPackTier(tier) ||
      typeof byteSize !== "number" ||
      !Number.isSafeInteger(byteSize) ||
      byteSize <= 0 ||
      byteSize > COVER_PACK_HARD_MAX_BYTES ||
      typeof totalEntryCount !== "number" ||
      !Number.isSafeInteger(totalEntryCount) ||
      totalEntryCount < 1 ||
      totalEntryCount > COVER_PACK_MAX_ENTRIES_PER_PACK ||
      typeof sha256 !== "string" ||
      !SHA256_PATTERN.test(sha256) ||
      typeof createdAt !== "number" ||
      !Number.isFinite(createdAt) ||
      createdAt < 0
    ) {
      return null;
    }
    packIds.add(packId);
    packs.push({
      packId,
      fileId,
      tier,
      byteSize,
      totalEntryCount,
      sha256,
      createdAt,
    });
  }

  const entries: CoverManifestEntryRecord[] = [];
  const coverKeys = new Set<string>();

  for (const rawEntry of rawEntries) {
    if (
      !isPlainObject(rawEntry) ||
      !hasAllOwnKeys(rawEntry, MANIFEST_ENTRY_REQUIRED_KEYS)
    ) {
      return null;
    }
    const { coverKey, packId, byteSize, sha256 } = rawEntry;
    if (
      !isNonEmptyString(coverKey) ||
      coverKeys.has(coverKey) ||
      !isNonEmptyString(packId) ||
      !packIds.has(packId) ||
      typeof byteSize !== "number" ||
      !Number.isSafeInteger(byteSize) ||
      byteSize <= 0 ||
      byteSize > COVER_PACK_MAX_SINGLE_ENTRY_BYTES ||
      typeof sha256 !== "string" ||
      !SHA256_PATTERN.test(sha256)
    ) {
      return null;
    }
    coverKeys.add(coverKey);
    entries.push({
      coverKey,
      packId,
      byteSize,
      sha256,
    });
  }

  return { packs, entries };
}

export function normalizeCoverManifest(
  manifest: CoverManifestPayloadV1,
): CoverManifestPayloadV1 {
  return {
    format: COVER_MANIFEST_FORMAT_ID,
    schemaVersion: COVER_MANIFEST_SCHEMA_VERSION,
    bucket: manifest.bucket,
    updatedAt: manifest.updatedAt,
    packs: manifest.packs
      .map(projectManifestPack)
      .sort((a, b) => compareStringsAsc(a.packId, b.packId)),
    entries: manifest.entries
      .map(projectManifestEntry)
      .sort((a, b) => compareStringsAsc(a.coverKey, b.coverKey)),
  };
}

export async function computeCoverManifestContentHash(
  manifest: CoverManifestPayloadV1,
): Promise<string> {
  const normalized = normalizeCoverManifest(manifest);
  const canonicalJson = JSON.stringify({
    format: normalized.format,
    schemaVersion: normalized.schemaVersion,
    bucket: normalized.bucket,
    packs: normalized.packs,
    entries: normalized.entries,
  });
  return computeSha256Hex(TEXT_ENCODER.encode(canonicalJson));
}

export async function encodeCoverManifest(
  manifest: CoverManifestPayloadV1,
  options: CompressBackupOptions & { readonly idSeed?: string } = {},
): Promise<EncodedCoverManifest> {
  const normalized = normalizeCoverManifest(manifest);
  const [contentHash, gzipBytes] = await Promise.all([
    computeCoverManifestContentHash(normalized),
    compressBackupText(JSON.stringify(normalized), options),
  ]);
  const totalPackBytes = normalized.packs.reduce(
    (sum, pack) => sum + pack.byteSize,
    0,
  );
  return {
    fileName: buildCoverManifestFileName(
      normalized.bucket,
      normalized.updatedAt,
      options.idSeed,
    ),
    gzipBytes,
    contentHash,
    packCount: normalized.packs.length,
    entryCount: normalized.entries.length,
    totalPackBytes,
    manifest: normalized,
  };
}

export function parseCoverManifest(rawJson: string): CoverManifestPayloadV1 {
  const parsed = parseJsonRejectingForbiddenKeys(rawJson, "cover manifest");
  if (!isPlainObject(parsed)) {
    throwPayloadInvalid("Cover manifest root must be a plain object");
  }
  if (!hasOwn(parsed, "format") || parsed.format !== COVER_MANIFEST_FORMAT_ID) {
    throwPayloadInvalid("Invalid cover manifest format");
  }
  if (
    !hasOwn(parsed, "schemaVersion") ||
    typeof parsed.schemaVersion !== "number" ||
    !Number.isSafeInteger(parsed.schemaVersion) ||
    parsed.schemaVersion < 1
  ) {
    throwPayloadInvalid("Invalid cover manifest schemaVersion");
  }
  if (parsed.schemaVersion !== COVER_MANIFEST_SCHEMA_VERSION) {
    throw new CloudBackupError(
      "UNSUPPORTED_SCHEMA",
      `Unsupported cover manifest schemaVersion: ${parsed.schemaVersion}`,
    );
  }
  if (!hasOwn(parsed, "bucket") || !isCoverBackupBucket(parsed.bucket)) {
    throwPayloadInvalid("Invalid cover manifest bucket");
  }
  if (
    !hasOwn(parsed, "updatedAt") ||
    typeof parsed.updatedAt !== "number" ||
    !Number.isFinite(parsed.updatedAt) ||
    parsed.updatedAt < 0
  ) {
    throwPayloadInvalid("Invalid cover manifest updatedAt");
  }

  const validated = validateCoverManifestPacksAndEntries(
    hasOwn(parsed, "packs") ? parsed.packs : undefined,
    hasOwn(parsed, "entries") ? parsed.entries : undefined,
  );
  if (validated === null) {
    throwPayloadInvalid("Invalid cover manifest packs or entries");
  }

  return normalizeCoverManifest({
    format: COVER_MANIFEST_FORMAT_ID,
    schemaVersion: COVER_MANIFEST_SCHEMA_VERSION,
    bucket: parsed.bucket,
    updatedAt: parsed.updatedAt,
    packs: validated.packs,
    entries: validated.entries,
  });
}

export async function decompressAndParseCoverManifest(
  compressedBytes: Uint8Array,
  options?: DecompressBackupOptions,
): Promise<CoverManifestPayloadV1> {
  const rawJson = await decompressBackupText(compressedBytes, options);
  return parseCoverManifest(rawJson);
}

export function planCoverBackupGc(
  input: PlanCoverBackupGcInput,
): CoverBackupGcPlan {
  const compactLiveRatio =
    input.compactLiveRatio ?? COVER_PACK_COMPACT_LIVE_RATIO;
  const tinyPackMaxBytes = input.tinyPackMaxBytes ?? COVER_PACK_TINY_MAX_BYTES;
  const tinyCoalesceMinCount =
    input.tinyCoalesceMinCount ?? COVER_PACK_TINY_COALESCE_MIN_COUNT;
  const maxCompactPacksPerRun =
    input.maxCompactPacksPerRun ?? COVER_PACK_COMPACT_MAX_PER_RUN;
  const targetPackMaxBytes =
    input.targetPackMaxBytes ?? COVER_PACK_TARGET_MAX_BYTES;

  const { manifest, activeCoverKeys } = input;
  const survivingEntries: CoverManifestEntryRecord[] = [];
  const liveEntriesByPackId = new Map<string, CoverManifestEntryRecord[]>();

  for (const entry of manifest.entries) {
    if (!activeCoverKeys.has(entry.coverKey)) {
      continue;
    }
    const projected = projectManifestEntry(entry);
    survivingEntries.push(projected);
    const list = liveEntriesByPackId.get(projected.packId);
    if (list !== undefined) {
      list.push(projected);
    } else {
      liveEntriesByPackId.set(projected.packId, [projected]);
    }
  }

  const prunedEntryCount = manifest.entries.length - survivingEntries.length;
  const survivingPacks: CoverManifestPackRecord[] = [];
  const stage1DeadPacks: CoverManifestPackRecord[] = [];
  const survivingFileIds = new Set<string>();
  const stage1DeleteFileIdSet = new Set<string>();

  for (const pack of manifest.packs) {
    const projected = projectManifestPack(pack);
    const liveEntries = liveEntriesByPackId.get(projected.packId);
    if (liveEntries === undefined || liveEntries.length === 0) {
      stage1DeadPacks.push(projected);
      stage1DeleteFileIdSet.add(projected.fileId);
    } else {
      survivingPacks.push(projected);
      survivingFileIds.add(projected.fileId);
    }
  }

  const orphanRemotePackFileIds: string[] = [];
  for (const remotePack of input.remotePackFiles ?? []) {
    if (remotePack.bucket !== manifest.bucket) {
      continue;
    }
    if (
      !survivingFileIds.has(remotePack.fileId) &&
      !stage1DeleteFileIdSet.has(remotePack.fileId)
    ) {
      orphanRemotePackFileIds.push(remotePack.fileId);
      stage1DeleteFileIdSet.add(remotePack.fileId);
    }
  }

  const stage2CompactionTasks: CoverPackCompactionTask[] = [];
  const selectedPackIds = new Set<string>();

  // Stage 2a: 劣化パック（liveEntryCount / totalEntryCount < compactLiveRatio）を最悪有効率優先で選択
  const degradedCandidates = survivingPacks
    .map((pack) => {
      const liveEntries = liveEntriesByPackId.get(pack.packId)!;
      return {
        pack,
        liveEntries,
        liveRatio: liveEntries.length / pack.totalEntryCount,
      };
    })
    .filter((item) => item.liveRatio < compactLiveRatio)
    .sort((a, b) => {
      if (a.liveRatio !== b.liveRatio) {
        return a.liveRatio - b.liveRatio;
      }
      if (a.pack.tier !== b.pack.tier) {
        return a.pack.tier === "rep" ? -1 : 1;
      }
      if (a.pack.createdAt !== b.pack.createdAt) {
        return a.pack.createdAt - b.pack.createdAt;
      }
      return compareStringsAsc(a.pack.packId, b.pack.packId);
    });

  for (const item of degradedCandidates) {
    if (stage2CompactionTasks.length >= maxCompactPacksPerRun) {
      break;
    }
    selectedPackIds.add(item.pack.packId);
    stage2CompactionTasks.push({
      reason: "degraded",
      bucket: manifest.bucket,
      tier: item.pack.tier,
      sourcePacks: [item.pack],
      liveEntries: item.liveEntries,
    });
  }

  // Stage 2b: 同バケット・同ティアで極小パックが tinyCoalesceMinCount 以上並存するグループを 4 MiB 上限で結合
  for (const tier of ["rep", "other"] as const) {
    if (stage2CompactionTasks.length >= maxCompactPacksPerRun) {
      break;
    }
    let tinyPool = survivingPacks
      .filter(
        (pack) =>
          pack.tier === tier &&
          !selectedPackIds.has(pack.packId) &&
          pack.byteSize < tinyPackMaxBytes,
      )
      .sort((a, b) => {
        if (a.createdAt !== b.createdAt) {
          return a.createdAt - b.createdAt;
        }
        return compareStringsAsc(a.packId, b.packId);
      });

    while (
      stage2CompactionTasks.length < maxCompactPacksPerRun &&
      tinyPool.length >= tinyCoalesceMinCount
    ) {
      const batchPacks: CoverManifestPackRecord[] = [];
      const batchEntries: CoverManifestEntryRecord[] = [];
      let sizeState = createInitialPackSizeState(
        PLACEHOLDER_PACK_ID,
        tier,
        PLACEHOLDER_CREATED_AT,
      );

      for (const pack of tinyPool) {
        const packEntries = liveEntriesByPackId.get(pack.packId)!;
        let nextState = sizeState;
        for (const entry of packEntries) {
          nextState = appendEntryToPackSize(
            nextState,
            entry.coverKey,
            entry.byteSize,
          );
        }

        if (
          batchPacks.length > 0 &&
          exceedsPackCapacity(nextState, {
            maxTotalBytes: targetPackMaxBytes,
            maxEntries: COVER_PACK_MAX_ENTRIES_PER_PACK,
            maxHeaderBytes: COVER_PACK_MAX_HEADER_BYTES,
          })
        ) {
          break;
        }

        batchPacks.push(pack);
        batchEntries.push(...packEntries);
        sizeState = nextState;
      }

      if (batchPacks.length < 2) {
        break;
      }

      for (const pack of batchPacks) {
        selectedPackIds.add(pack.packId);
      }
      stage2CompactionTasks.push({
        reason: "tiny-coalesce",
        bucket: manifest.bucket,
        tier,
        sourcePacks: batchPacks,
        liveEntries: batchEntries,
      });
      tinyPool = tinyPool.slice(batchPacks.length);
    }
  }

  return {
    bucket: manifest.bucket,
    survivingEntries,
    survivingPacks,
    prunedEntryCount,
    needsManifestUpdate: prunedEntryCount > 0 || stage1DeadPacks.length > 0,
    stage1DeadPacks,
    orphanRemotePackFileIds,
    stage1DeletePackFileIds: [...stage1DeleteFileIdSet],
    stage2CompactionTasks,
  };
}
