import { Gunzip, gzipSync } from "fflate";
import { CloudBackupError } from "./cloudBackupErrors";
import {
  BACKUP_MAX_COMPRESSED_BYTES,
  BACKUP_MAX_DECOMPRESSED_BYTES,
} from "./types";

export { BACKUP_MAX_COMPRESSED_BYTES, BACKUP_MAX_DECOMPRESSED_BYTES };

const DEFAULT_FALLBACK_CHUNK_SIZE = 65_536;
const MIN_GZIP_BYTES = 18;

export interface CompressBackupOptions {
  readonly maxCompressedBytes?: number;
}

export interface DecompressBackupOptions {
  readonly maxCompressedBytes?: number;
  readonly maxDecompressedBytes?: number;
  readonly fallbackChunkSize?: number;
}

function toArrayBufferView(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy;
}

function concatChunks(
  chunks: readonly Uint8Array[],
  totalBytes: number,
): Uint8Array {
  const output = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    output.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return output;
}

async function readStreamWithLimit(
  readable: ReadableStream<Uint8Array>,
  maxBytes: number,
  limitMessage: string,
): Promise<Uint8Array> {
  const reader = readable.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) {
      break;
    }
    totalBytes += value.byteLength;
    if (totalBytes > maxBytes) {
      await reader.cancel().catch(() => undefined);
      throw new CloudBackupError("PAYLOAD_INVALID", limitMessage);
    }
    chunks.push(value);
  }
  return concatChunks(chunks, totalBytes);
}

async function compressWithStream(
  rawBytes: Uint8Array,
  maxCompressedBytes: number,
): Promise<Uint8Array> {
  const stream = new CompressionStream("gzip");
  const writer = stream.writable.getWriter();
  const writePromise = writer
    .write(toArrayBufferView(rawBytes))
    .then(() => writer.close())
    .catch(() => undefined);
  try {
    const result = await readStreamWithLimit(
      stream.readable,
      maxCompressedBytes,
      `Compressed backup exceeds ${maxCompressedBytes} bytes`,
    );
    await writePromise;
    return result;
  } catch (error) {
    if (error instanceof CloudBackupError) {
      throw error;
    }
    throw new CloudBackupError(
      "PAYLOAD_INVALID",
      "Failed to compress backup payload",
      { cause: error },
    );
  }
}

async function decompressWithStream(
  compressedBytes: Uint8Array,
  maxDecompressedBytes: number,
): Promise<Uint8Array> {
  const stream = new DecompressionStream("gzip");
  const writer = stream.writable.getWriter();
  const writePromise = writer
    .write(toArrayBufferView(compressedBytes))
    .then(() => writer.close())
    .catch(() => undefined);
  try {
    const result = await readStreamWithLimit(
      stream.readable,
      maxDecompressedBytes,
      `Decompressed backup exceeds ${maxDecompressedBytes} bytes`,
    );
    await writePromise;
    return result;
  } catch (error) {
    if (error instanceof CloudBackupError) {
      throw error;
    }
    throw new CloudBackupError(
      "PAYLOAD_INVALID",
      "Failed to decompress gzip backup payload",
      { cause: error },
    );
  }
}

function decompressWithGunzipFallback(
  compressedBytes: Uint8Array,
  maxDecompressedBytes: number,
  chunkSize: number,
): Uint8Array {
  if (
    compressedBytes.byteLength < MIN_GZIP_BYTES ||
    compressedBytes[0] !== 0x1f ||
    compressedBytes[1] !== 0x8b ||
    compressedBytes[2] !== 0x08
  ) {
    throw new CloudBackupError("PAYLOAD_INVALID", "Invalid gzip header");
  }

  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  const gunzip = new Gunzip((chunk) => {
    totalBytes += chunk.byteLength;
    if (totalBytes > maxDecompressedBytes) {
      chunks.length = 0;
      throw new CloudBackupError(
        "PAYLOAD_INVALID",
        `Decompressed backup exceeds ${maxDecompressedBytes} bytes`,
      );
    }
    chunks.push(chunk);
  });

  try {
    for (
      let offset = 0;
      offset < compressedBytes.byteLength;
      offset += chunkSize
    ) {
      const end = Math.min(offset + chunkSize, compressedBytes.byteLength);
      const isFinal = end === compressedBytes.byteLength;
      gunzip.push(compressedBytes.subarray(offset, end), isFinal);
    }
  } catch (error) {
    if (error instanceof CloudBackupError) {
      throw error;
    }
    throw new CloudBackupError(
      "PAYLOAD_INVALID",
      "Failed to decompress gzip backup payload",
      { cause: error },
    );
  }

  return concatChunks(chunks, totalBytes);
}

export async function compressBackupBytes(
  rawBytes: Uint8Array,
  options: CompressBackupOptions = {},
): Promise<Uint8Array> {
  const maxCompressedBytes =
    options.maxCompressedBytes ?? BACKUP_MAX_COMPRESSED_BYTES;
  if (typeof globalThis.CompressionStream === "function") {
    return compressWithStream(rawBytes, maxCompressedBytes);
  }
  const compressed = gzipSync(rawBytes);
  if (compressed.byteLength > maxCompressedBytes) {
    throw new CloudBackupError(
      "PAYLOAD_INVALID",
      `Compressed backup exceeds ${maxCompressedBytes} bytes`,
    );
  }
  return compressed;
}

export async function decompressBackupBytes(
  compressedBytes: Uint8Array,
  options: DecompressBackupOptions = {},
): Promise<Uint8Array> {
  const maxCompressedBytes =
    options.maxCompressedBytes ?? BACKUP_MAX_COMPRESSED_BYTES;
  const maxDecompressedBytes =
    options.maxDecompressedBytes ?? BACKUP_MAX_DECOMPRESSED_BYTES;
  const rawChunkSize = options.fallbackChunkSize;
  const chunkSize =
    rawChunkSize !== undefined &&
    Number.isSafeInteger(rawChunkSize) &&
    rawChunkSize > 0
      ? rawChunkSize
      : DEFAULT_FALLBACK_CHUNK_SIZE;

  if (compressedBytes.byteLength > maxCompressedBytes) {
    throw new CloudBackupError(
      "PAYLOAD_INVALID",
      `Compressed backup exceeds ${maxCompressedBytes} bytes`,
    );
  }

  if (typeof globalThis.DecompressionStream === "function") {
    return decompressWithStream(compressedBytes, maxDecompressedBytes);
  }

  return decompressWithGunzipFallback(
    compressedBytes,
    maxDecompressedBytes,
    chunkSize,
  );
}

export async function compressBackupText(
  text: string,
  options?: CompressBackupOptions,
): Promise<Uint8Array> {
  const encoder = new TextEncoder();
  return compressBackupBytes(encoder.encode(text), options);
}

export async function decompressBackupText(
  compressedBytes: Uint8Array,
  options?: DecompressBackupOptions,
): Promise<string> {
  const decompressed = await decompressBackupBytes(compressedBytes, options);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(decompressed);
  } catch (error) {
    throw new CloudBackupError(
      "PAYLOAD_INVALID",
      "Invalid UTF-8 encoding in backup payload",
      { cause: error },
    );
  }
}
