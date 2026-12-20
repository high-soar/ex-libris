import {
  BACKUP_MAX_COMPRESSED_BYTES,
  BACKUP_MAX_DECOMPRESSED_BYTES,
} from "./types";

export { BACKUP_MAX_COMPRESSED_BYTES, BACKUP_MAX_DECOMPRESSED_BYTES };

export interface CompressBackupOptions {
  readonly maxCompressedBytes?: number;
}

export interface DecompressBackupOptions {
  readonly maxCompressedBytes?: number;
  readonly maxDecompressedBytes?: number;
  readonly fallbackChunkSize?: number;
}

export async function compressBackupBytes(
  _rawBytes: Uint8Array,
  _options?: CompressBackupOptions,
): Promise<Uint8Array> {
  void _rawBytes;
  void _options;
  throw new Error("Not implemented");
}

export async function decompressBackupBytes(
  _compressedBytes: Uint8Array,
  _options?: DecompressBackupOptions,
): Promise<Uint8Array> {
  void _compressedBytes;
  void _options;
  throw new Error("Not implemented");
}

export async function compressBackupText(
  _text: string,
  _options?: CompressBackupOptions,
): Promise<Uint8Array> {
  void _text;
  void _options;
  throw new Error("Not implemented");
}

export async function decompressBackupText(
  _compressedBytes: Uint8Array,
  _options?: DecompressBackupOptions,
): Promise<string> {
  void _compressedBytes;
  void _options;
  throw new Error("Not implemented");
}
