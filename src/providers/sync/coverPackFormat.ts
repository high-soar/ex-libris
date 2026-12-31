import type { DiagnosticLogger } from "../../diagnostics/types";
import type {
  CompressBackupOptions,
  DecompressBackupOptions,
} from "./backupCompression";
import type {
  BuildCoverPackInput,
  BuiltCoverPack,
  CoverBackupBucket,
  CoverBackupGcPlan,
  CoverKeySource,
  CoverManifestEntryRecord,
  CoverManifestPackRecord,
  CoverManifestPayloadV1,
  CoverPackTier,
  EncodedCoverManifest,
  ExtractCoverPackResult,
  PackCoverEntriesInput,
  PackCoverEntriesResult,
  ParsedCoverPack,
  PlanCoverBackupGcInput,
  SelectCoverPackBatchCandidate,
  SelectCoverPackBatchOptions,
  SelectCoverPackBatchResult,
} from "./coverPackTypes";

export const COVER_PACK_MAGIC = "ELCP" as const;
export const COVER_PACK_FORMAT_VERSION = 1 as const;
export const COVER_PACK_FORMAT_ID = "ex-libris-cover-pack" as const;
export const COVER_MANIFEST_FORMAT_ID = "ex-libris-cover-manifest" as const;
export const COVER_MANIFEST_SCHEMA_VERSION = 1 as const;
export const COVER_PACK_APP_PROPERTY_TYPE = "cover-pack" as const;
export const COVER_MANIFEST_APP_PROPERTY_TYPE = "cover-manifest" as const;

export const COVER_PACK_TARGET_MAX_BYTES = 4_194_304;
export const COVER_PACK_HARD_MAX_BYTES = 5_242_880;
export const COVER_PACK_MAX_SINGLE_ENTRY_BYTES = 2_097_152;
export const COVER_PACK_MAX_HEADER_BYTES = 1_048_576;
export const COVER_PACK_MAX_ENTRIES_PER_PACK = 2_000;
export const COVER_PACK_MIME_TYPE = "application/octet-stream" as const;
export const COVER_MANIFEST_MIME_TYPE = "application/gzip" as const;

export const COVER_PACK_COMPACT_LIVE_RATIO = 0.5;
export const COVER_PACK_TINY_MAX_BYTES = 524_288;
export const COVER_PACK_TINY_COALESCE_MIN_COUNT = 3;
export const COVER_PACK_COMPACT_MAX_PER_RUN = 2;

export const COVER_BACKUP_BATCH_MIN_COUNT = 100;
export const COVER_BACKUP_BATCH_COALESCE_MS = 2_000;
export const COVER_BACKUP_REMAINDER_DEBOUNCE_MS = 10_000;
export const COVER_BACKUP_MIN_INTERVAL_MS = 15 * 60 * 1_000;

export function buildCoverFileFingerprint(
  _md5Checksum: string | null,
  _fileSize: number,
): string {
  throw new Error("Not implemented");
}

export function buildCoverKey(_source: CoverKeySource): string {
  throw new Error("Not implemented");
}

export async function computeSha256Hex(_bytes: Uint8Array): Promise<string> {
  throw new Error("Not implemented");
}

export function buildCoverPackId(_idSeed?: string): string {
  throw new Error("Not implemented");
}

export function buildCoverPackFileName(
  _bucket: CoverBackupBucket,
  _tier: CoverPackTier,
  _packId: string,
): string {
  throw new Error("Not implemented");
}

export function buildCoverManifestFileName(
  _bucket: CoverBackupBucket,
  _updatedAt: number,
  _idSeed?: string,
): string {
  throw new Error("Not implemented");
}

export function selectNextCoverPackBatch<
  T extends SelectCoverPackBatchCandidate,
>(
  _candidates: readonly T[],
  _options?: SelectCoverPackBatchOptions,
): SelectCoverPackBatchResult<T> {
  throw new Error("Not implemented");
}

export async function buildCoverPack(
  _input: BuildCoverPackInput,
  _options?: { readonly logger?: DiagnosticLogger },
): Promise<BuiltCoverPack> {
  throw new Error("Not implemented");
}

export async function packCoverEntriesIntoPacks(
  _input: PackCoverEntriesInput,
  _options?: { readonly logger?: DiagnosticLogger },
): Promise<PackCoverEntriesResult> {
  throw new Error("Not implemented");
}

export function parseCoverPack(_bytes: Uint8Array): ParsedCoverPack {
  throw new Error("Not implemented");
}

export async function extractVerifiedCoverPackEntries(
  _bytes: Uint8Array,
  _options?: { readonly logger?: DiagnosticLogger },
): Promise<ExtractCoverPackResult> {
  throw new Error("Not implemented");
}

export function validateCoverManifestPacksAndEntries(
  _rawPacks: unknown,
  _rawEntries: unknown,
): {
  readonly packs: readonly CoverManifestPackRecord[];
  readonly entries: readonly CoverManifestEntryRecord[];
} | null {
  throw new Error("Not implemented");
}

export function normalizeCoverManifest(
  _manifest: CoverManifestPayloadV1,
): CoverManifestPayloadV1 {
  throw new Error("Not implemented");
}

export async function computeCoverManifestContentHash(
  _manifest: CoverManifestPayloadV1,
): Promise<string> {
  throw new Error("Not implemented");
}

export async function encodeCoverManifest(
  _manifest: CoverManifestPayloadV1,
  _options?: CompressBackupOptions & { readonly idSeed?: string },
): Promise<EncodedCoverManifest> {
  throw new Error("Not implemented");
}

export function parseCoverManifest(_rawJson: string): CoverManifestPayloadV1 {
  throw new Error("Not implemented");
}

export async function decompressAndParseCoverManifest(
  _compressedBytes: Uint8Array,
  _options?: DecompressBackupOptions,
): Promise<CoverManifestPayloadV1> {
  throw new Error("Not implemented");
}

export function planCoverBackupGc(
  _input: PlanCoverBackupGcInput,
): CoverBackupGcPlan {
  throw new Error("Not implemented");
}
