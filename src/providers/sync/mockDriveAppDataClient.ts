import { throwIfAborted } from "../gdrive/driveHttpClient";
import {
  type BackupAuthSessionProvider,
  CloudBackupError,
  ensureAppDataAuthSession,
  getCloudBackupErrorMessage,
} from "./cloudBackupErrors";
import { COVER_PACK_HARD_MAX_BYTES } from "./coverPackFormat";
import type {
  CloudCoverFileMetadata,
  ListCoverFilesOptions,
  UploadCoverFileInput,
} from "./coverPackTypes";
import {
  BACKUP_MAX_COMPRESSED_BYTES,
  type CloudBackupMetadata,
  type DriveAppDataClient,
  type UploadBackupInput,
} from "./types";

export interface MockBackupEntry {
  readonly metadata: CloudBackupMetadata;
  readonly gzipBytes: Uint8Array;
}

export interface MockCoverFileEntry {
  readonly metadata: CloudCoverFileMetadata;
  readonly bytes: Uint8Array;
}

export type MockDriveAppDataAuthSource = BackupAuthSessionProvider;

export interface MockDriveAppDataClientOptions {
  readonly authBridge?: MockDriveAppDataAuthSource;
}

export interface MockDriveAppDataCallCounts {
  readonly listBackups: number;
  readonly uploadBackup: number;
}

export interface MockDriveAppDataCoverCallCounts {
  readonly listCoverFiles: number;
  readonly uploadCoverFile: number;
  readonly downloadCoverFile: number;
  readonly deleteCoverFile: number;
}

function cloneMetadata(meta: CloudBackupMetadata): CloudBackupMetadata {
  return {
    ...meta,
    counts: { ...meta.counts },
  };
}

function cloneCoverFileMetadata(
  meta: CloudCoverFileMetadata,
): CloudCoverFileMetadata {
  return { ...meta };
}

function compareBackupMetadataDesc(
  a: CloudBackupMetadata,
  b: CloudBackupMetadata,
): number {
  if (a.createdAt !== b.createdAt) {
    return b.createdAt - a.createdAt;
  }
  return a.fileId > b.fileId ? -1 : 1;
}

function getCoverTimestamp(meta: CloudCoverFileMetadata): number {
  return meta.type === "cover-manifest" ? meta.updatedAt : meta.createdAt;
}

function compareCoverFileMetadataDesc(
  a: CloudCoverFileMetadata,
  b: CloudCoverFileMetadata,
): number {
  const diff = getCoverTimestamp(b) - getCoverTimestamp(a);
  if (diff !== 0) {
    return diff;
  }
  return a.fileId > b.fileId ? -1 : 1;
}

function matchesCoverFilter(
  meta: CloudCoverFileMetadata,
  options?: ListCoverFilesOptions,
): boolean {
  if (options?.type !== undefined && meta.type !== options.type) {
    return false;
  }
  if (options?.bucket !== undefined && meta.bucket !== options.bucket) {
    return false;
  }
  return true;
}

export class MockDriveAppDataClient implements DriveAppDataClient {
  private readonly store = new Map<string, MockBackupEntry>();
  private readonly coverStore = new Map<string, MockCoverFileEntry>();
  private readonly authBridge: MockDriveAppDataAuthSource | undefined;
  private sequence = 0;
  private coverSequence = 0;
  private listBackupsCallCount = 0;
  private uploadBackupCallCount = 0;
  private listCoverFilesCallCount = 0;
  private uploadCoverFileCallCount = 0;
  private downloadCoverFileCallCount = 0;
  private deleteCoverFileCallCount = 0;
  private nextError: Error | null = null;
  private nextListError: Error | null = null;
  private nextUploadError: Error | null = null;
  private nextDownloadError: Error | null = null;
  private nextDeleteError: Error | null = null;
  private nextCoverListError: Error | null = null;
  private nextCoverUploadError: Error | null = null;
  private nextCoverDownloadError: Error | null = null;
  private nextCoverDeleteError: Error | null = null;

  constructor(options: MockDriveAppDataClientOptions = {}) {
    this.authBridge = options.authBridge;
  }

  private async ensureSessionWithScope(): Promise<void> {
    if (this.authBridge === undefined) {
      return;
    }
    await ensureAppDataAuthSession(this.authBridge);
  }

  private consumeError(
    op:
      | "list"
      | "upload"
      | "download"
      | "delete"
      | "cover-list"
      | "cover-upload"
      | "cover-download"
      | "cover-delete",
  ): void {
    if (op === "list" && this.nextListError !== null) {
      const err = this.nextListError;
      this.nextListError = null;
      throw err;
    }
    if (op === "upload" && this.nextUploadError !== null) {
      const err = this.nextUploadError;
      this.nextUploadError = null;
      throw err;
    }
    if (op === "download" && this.nextDownloadError !== null) {
      const err = this.nextDownloadError;
      this.nextDownloadError = null;
      throw err;
    }
    if (op === "delete" && this.nextDeleteError !== null) {
      const err = this.nextDeleteError;
      this.nextDeleteError = null;
      throw err;
    }
    if (op === "cover-list" && this.nextCoverListError !== null) {
      const err = this.nextCoverListError;
      this.nextCoverListError = null;
      throw err;
    }
    if (op === "cover-upload" && this.nextCoverUploadError !== null) {
      const err = this.nextCoverUploadError;
      this.nextCoverUploadError = null;
      throw err;
    }
    if (op === "cover-download" && this.nextCoverDownloadError !== null) {
      const err = this.nextCoverDownloadError;
      this.nextCoverDownloadError = null;
      throw err;
    }
    if (op === "cover-delete" && this.nextCoverDeleteError !== null) {
      const err = this.nextCoverDeleteError;
      this.nextCoverDeleteError = null;
      throw err;
    }
    if (this.nextError !== null) {
      const err = this.nextError;
      this.nextError = null;
      throw err;
    }
  }

  async listBackups(
    signal?: AbortSignal,
  ): Promise<readonly CloudBackupMetadata[]> {
    throwIfAborted(signal);
    this.listBackupsCallCount += 1;
    await this.ensureSessionWithScope();
    throwIfAborted(signal);
    this.consumeError("list");
    return [...this.store.values()]
      .map((entry) => cloneMetadata(entry.metadata))
      .sort(compareBackupMetadataDesc);
  }

  async uploadBackup(
    input: UploadBackupInput,
    signal?: AbortSignal,
  ): Promise<CloudBackupMetadata> {
    if (input.gzipBytes.byteLength > BACKUP_MAX_COMPRESSED_BYTES) {
      throw new CloudBackupError(
        "PAYLOAD_INVALID",
        getCloudBackupErrorMessage("PAYLOAD_INVALID"),
      );
    }
    throwIfAborted(signal);
    this.uploadBackupCallCount += 1;
    await this.ensureSessionWithScope();
    throwIfAborted(signal);
    this.consumeError("upload");

    this.sequence += 1;
    const fileId = `mock-backup-${String(this.sequence).padStart(4, "0")}`;
    const bytesCopy = new Uint8Array(input.gzipBytes);
    const metadata: CloudBackupMetadata = {
      fileId,
      name: input.fileName,
      kind: input.kind,
      schemaVersion: input.schemaVersion,
      appVersion: input.appVersion,
      createdAt: input.createdAt,
      byteSize: bytesCopy.byteLength,
      contentHash: input.contentHash,
      counts: { ...input.counts },
    };
    this.store.set(fileId, { metadata, gzipBytes: bytesCopy });
    return cloneMetadata(metadata);
  }

  async downloadBackup(
    fileId: string,
    signal?: AbortSignal,
  ): Promise<Uint8Array> {
    throwIfAborted(signal);
    await this.ensureSessionWithScope();
    throwIfAborted(signal);
    this.consumeError("download");
    const entry = this.store.get(fileId);
    if (entry === undefined) {
      throw new CloudBackupError(
        "NOT_FOUND",
        getCloudBackupErrorMessage("NOT_FOUND"),
      );
    }
    return new Uint8Array(entry.gzipBytes);
  }

  async deleteBackup(fileId: string, signal?: AbortSignal): Promise<void> {
    throwIfAborted(signal);
    await this.ensureSessionWithScope();
    throwIfAborted(signal);
    this.consumeError("delete");
    this.store.delete(fileId);
  }

  async listCoverFiles(
    options?: ListCoverFilesOptions,
    signal?: AbortSignal,
  ): Promise<readonly CloudCoverFileMetadata[]> {
    throwIfAborted(signal);
    this.listCoverFilesCallCount += 1;
    await this.ensureSessionWithScope();
    throwIfAborted(signal);
    this.consumeError("cover-list");
    return [...this.coverStore.values()]
      .filter((entry) => matchesCoverFilter(entry.metadata, options))
      .map((entry) => cloneCoverFileMetadata(entry.metadata))
      .sort(compareCoverFileMetadataDesc);
  }

  async uploadCoverFile(
    input: UploadCoverFileInput,
    signal?: AbortSignal,
  ): Promise<CloudCoverFileMetadata> {
    const maxBytes =
      input.type === "cover-pack"
        ? COVER_PACK_HARD_MAX_BYTES
        : BACKUP_MAX_COMPRESSED_BYTES;
    if (input.bytes.byteLength > maxBytes) {
      throw new CloudBackupError(
        "PAYLOAD_INVALID",
        getCloudBackupErrorMessage("PAYLOAD_INVALID"),
      );
    }
    throwIfAborted(signal);
    this.uploadCoverFileCallCount += 1;
    await this.ensureSessionWithScope();
    throwIfAborted(signal);
    this.consumeError("cover-upload");

    this.coverSequence += 1;
    const prefix =
      input.type === "cover-manifest"
        ? "mock-cover-manifest"
        : "mock-cover-pack";
    const fileId = `${prefix}-${String(this.coverSequence).padStart(4, "0")}`;
    const bytesCopy = new Uint8Array(input.bytes);
    const metadata: CloudCoverFileMetadata =
      input.type === "cover-manifest"
        ? {
            type: "cover-manifest",
            fileId,
            name: input.fileName,
            schemaVersion: input.schemaVersion,
            bucket: input.bucket,
            updatedAt: input.updatedAt,
            byteSize: bytesCopy.byteLength,
            entryCount: input.entryCount,
            packCount: input.packCount,
            totalPackBytes: input.totalPackBytes,
            contentHash: input.contentHash,
          }
        : {
            type: "cover-pack",
            fileId,
            name: input.fileName,
            schemaVersion: input.schemaVersion,
            bucket: input.bucket,
            tier: input.tier,
            packId: input.packId,
            createdAt: input.createdAt,
            byteSize: bytesCopy.byteLength,
            entryCount: input.entryCount,
            sha256: input.sha256,
          };

    this.coverStore.set(fileId, { metadata, bytes: bytesCopy });
    return cloneCoverFileMetadata(metadata);
  }

  async downloadCoverFile(
    fileId: string,
    options: { readonly maxBytes: number },
    signal?: AbortSignal,
  ): Promise<Uint8Array> {
    if (!Number.isSafeInteger(options.maxBytes) || options.maxBytes < 1) {
      throw new CloudBackupError(
        "PAYLOAD_INVALID",
        getCloudBackupErrorMessage("PAYLOAD_INVALID"),
      );
    }
    throwIfAborted(signal);
    this.downloadCoverFileCallCount += 1;
    await this.ensureSessionWithScope();
    throwIfAborted(signal);
    this.consumeError("cover-download");

    const entry = this.coverStore.get(fileId);
    if (entry === undefined) {
      throw new CloudBackupError(
        "NOT_FOUND",
        getCloudBackupErrorMessage("NOT_FOUND"),
      );
    }
    if (entry.bytes.byteLength > options.maxBytes) {
      throw new CloudBackupError(
        "PAYLOAD_INVALID",
        getCloudBackupErrorMessage("PAYLOAD_INVALID"),
      );
    }
    return new Uint8Array(entry.bytes);
  }

  async deleteCoverFile(fileId: string, signal?: AbortSignal): Promise<void> {
    throwIfAborted(signal);
    this.deleteCoverFileCallCount += 1;
    await this.ensureSessionWithScope();
    throwIfAborted(signal);
    this.consumeError("cover-delete");
    this.coverStore.delete(fileId);
  }

  queueNextError(error: Error): void {
    this.nextError = error;
  }

  queueNextListError(error: Error): void {
    this.nextListError = error;
  }

  queueNextUploadError(error: Error): void {
    this.nextUploadError = error;
  }

  queueNextDownloadError(error: Error): void {
    this.nextDownloadError = error;
  }

  queueNextDeleteError(error: Error): void {
    this.nextDeleteError = error;
  }

  queueNextCoverListError(error: Error): void {
    this.nextCoverListError = error;
  }

  queueNextCoverUploadError(error: Error): void {
    this.nextCoverUploadError = error;
  }

  queueNextCoverDownloadError(error: Error): void {
    this.nextCoverDownloadError = error;
  }

  queueNextCoverDeleteError(error: Error): void {
    this.nextCoverDeleteError = error;
  }

  getRawBytes(fileId: string): Uint8Array | null {
    const entry = this.store.get(fileId);
    return entry !== undefined ? new Uint8Array(entry.gzipBytes) : null;
  }

  getRawCoverBytes(fileId: string): Uint8Array | null {
    const entry = this.coverStore.get(fileId);
    return entry !== undefined ? new Uint8Array(entry.bytes) : null;
  }

  getStoredEntries(): readonly MockBackupEntry[] {
    return [...this.store.values()]
      .map((entry) => ({
        metadata: cloneMetadata(entry.metadata),
        gzipBytes: new Uint8Array(entry.gzipBytes),
      }))
      .sort((a, b) => compareBackupMetadataDesc(a.metadata, b.metadata));
  }

  getStoredCoverFiles(
    options?: ListCoverFilesOptions,
  ): readonly MockCoverFileEntry[] {
    return [...this.coverStore.values()]
      .filter((entry) => matchesCoverFilter(entry.metadata, options))
      .map((entry) => ({
        metadata: cloneCoverFileMetadata(entry.metadata),
        bytes: new Uint8Array(entry.bytes),
      }))
      .sort((a, b) => compareCoverFileMetadataDesc(a.metadata, b.metadata));
  }

  getCallCounts(): MockDriveAppDataCallCounts {
    return {
      listBackups: this.listBackupsCallCount,
      uploadBackup: this.uploadBackupCallCount,
    };
  }

  getCoverCallCounts(): MockDriveAppDataCoverCallCounts {
    return {
      listCoverFiles: this.listCoverFilesCallCount,
      uploadCoverFile: this.uploadCoverFileCallCount,
      downloadCoverFile: this.downloadCoverFileCallCount,
      deleteCoverFile: this.deleteCoverFileCallCount,
    };
  }

  seedBackup(metadata: CloudBackupMetadata, gzipBytes: Uint8Array): void {
    this.store.set(metadata.fileId, {
      metadata: cloneMetadata(metadata),
      gzipBytes: new Uint8Array(gzipBytes),
    });
  }

  seedCoverFile(metadata: CloudCoverFileMetadata, bytes: Uint8Array): void {
    this.coverStore.set(metadata.fileId, {
      metadata: cloneCoverFileMetadata(metadata),
      bytes: new Uint8Array(bytes),
    });
  }

  reset(): void {
    this.store.clear();
    this.coverStore.clear();
    this.sequence = 0;
    this.coverSequence = 0;
    this.listBackupsCallCount = 0;
    this.uploadBackupCallCount = 0;
    this.listCoverFilesCallCount = 0;
    this.uploadCoverFileCallCount = 0;
    this.downloadCoverFileCallCount = 0;
    this.deleteCoverFileCallCount = 0;
    this.nextError = null;
    this.nextListError = null;
    this.nextUploadError = null;
    this.nextDownloadError = null;
    this.nextDeleteError = null;
    this.nextCoverListError = null;
    this.nextCoverUploadError = null;
    this.nextCoverDownloadError = null;
    this.nextCoverDeleteError = null;
  }
}
