import type { GoogleAuthBridge } from "../../bridges/oauth/types";
import { throwIfAborted } from "../gdrive/driveHttpClient";
import {
  CloudBackupError,
  getCloudBackupErrorMessage,
} from "./cloudBackupErrors";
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

export type MockDriveAppDataAuthSource = Pick<
  GoogleAuthBridge,
  "getSession" | "getCachedSession"
>;

export interface MockDriveAppDataClientOptions {
  readonly authBridge?: MockDriveAppDataAuthSource;
}

export interface MockDriveAppDataCallCounts {
  readonly listBackups: number;
  readonly uploadBackup: number;
}

function cloneMetadata(meta: CloudBackupMetadata): CloudBackupMetadata {
  return {
    ...meta,
    counts: { ...meta.counts },
  };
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

export class MockDriveAppDataClient implements DriveAppDataClient {
  private readonly store = new Map<string, MockBackupEntry>();
  private sequence = 0;
  private nextError: Error | null = null;
  private nextListError: Error | null = null;
  private nextUploadError: Error | null = null;
  private nextDownloadError: Error | null = null;
  private nextDeleteError: Error | null = null;

  constructor(options: MockDriveAppDataClientOptions = {}) {
    void options;
  }

  private consumeError(op: "list" | "upload" | "download" | "delete"): void {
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
    this.consumeError("list");
    return [...this.store.values()]
      .map((entry) => cloneMetadata(entry.metadata))
      .sort(compareBackupMetadataDesc);
  }

  async uploadBackup(
    input: UploadBackupInput,
    signal?: AbortSignal,
  ): Promise<CloudBackupMetadata> {
    throwIfAborted(signal);
    if (input.gzipBytes.byteLength > BACKUP_MAX_COMPRESSED_BYTES) {
      throw new CloudBackupError(
        "PAYLOAD_INVALID",
        getCloudBackupErrorMessage("PAYLOAD_INVALID"),
      );
    }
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
    this.consumeError("delete");
    this.store.delete(fileId);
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

  getRawBytes(fileId: string): Uint8Array | null {
    const entry = this.store.get(fileId);
    return entry !== undefined ? new Uint8Array(entry.gzipBytes) : null;
  }

  getStoredEntries(): readonly MockBackupEntry[] {
    return [];
  }

  getCallCounts(): MockDriveAppDataCallCounts {
    return {
      listBackups: 0,
      uploadBackup: 0,
    };
  }

  seedBackup(metadata: CloudBackupMetadata, gzipBytes: Uint8Array): void {
    this.store.set(metadata.fileId, {
      metadata: cloneMetadata(metadata),
      gzipBytes: new Uint8Array(gzipBytes),
    });
  }

  reset(): void {
    this.store.clear();
    this.sequence = 0;
    this.nextError = null;
    this.nextListError = null;
    this.nextUploadError = null;
    this.nextDownloadError = null;
    this.nextDeleteError = null;
  }
}
