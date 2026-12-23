import { GoogleAuthError } from "../../bridges/oauth/googleAuthErrors";
import type {
  GoogleAuthBridge,
  GoogleAuthSession,
} from "../../bridges/oauth/types";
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

function mapAuthErrorToCloudBackupError(error: unknown): CloudBackupError {
  if (error instanceof GoogleAuthError) {
    if (error.code === "AUTH_CANCELLED") {
      return new CloudBackupError(
        "AUTH_CANCELLED",
        getCloudBackupErrorMessage("AUTH_CANCELLED"),
        { cause: error },
      );
    }
    if (error.code === "AUTH_NETWORK_ERROR") {
      return new CloudBackupError(
        "NETWORK_ERROR",
        getCloudBackupErrorMessage("NETWORK_ERROR"),
        { cause: error },
      );
    }
  }
  return new CloudBackupError(
    "UNAUTHORIZED",
    getCloudBackupErrorMessage("UNAUTHORIZED"),
    { cause: error },
  );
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
  private readonly authBridge: MockDriveAppDataAuthSource | undefined;
  private sequence = 0;
  private listBackupsCallCount = 0;
  private uploadBackupCallCount = 0;
  private nextError: Error | null = null;
  private nextListError: Error | null = null;
  private nextUploadError: Error | null = null;
  private nextDownloadError: Error | null = null;
  private nextDeleteError: Error | null = null;

  constructor(options: MockDriveAppDataClientOptions = {}) {
    this.authBridge = options.authBridge;
  }

  private async ensureSessionWithScope(): Promise<void> {
    if (this.authBridge === undefined) {
      return;
    }
    const cached = this.authBridge.getCachedSession();
    let session: GoogleAuthSession | null;
    if (cached !== null) {
      session = cached;
    } else {
      try {
        session = await this.authBridge.getSession();
      } catch (error) {
        throw mapAuthErrorToCloudBackupError(error);
      }
    }
    if (session === null) {
      throw new CloudBackupError(
        "UNAUTHORIZED",
        getCloudBackupErrorMessage("UNAUTHORIZED"),
      );
    }
    if (!session.hasAppDataScope) {
      throw new CloudBackupError(
        "SCOPE_REQUIRED",
        getCloudBackupErrorMessage("SCOPE_REQUIRED"),
      );
    }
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
    throwIfAborted(signal);
    this.uploadBackupCallCount += 1;
    if (input.gzipBytes.byteLength > BACKUP_MAX_COMPRESSED_BYTES) {
      throw new CloudBackupError(
        "PAYLOAD_INVALID",
        getCloudBackupErrorMessage("PAYLOAD_INVALID"),
      );
    }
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
    return [...this.store.values()]
      .map((entry) => ({
        metadata: cloneMetadata(entry.metadata),
        gzipBytes: new Uint8Array(entry.gzipBytes),
      }))
      .sort((a, b) => compareBackupMetadataDesc(a.metadata, b.metadata));
  }

  getCallCounts(): MockDriveAppDataCallCounts {
    return {
      listBackups: this.listBackupsCallCount,
      uploadBackup: this.uploadBackupCallCount,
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
    this.listBackupsCallCount = 0;
    this.uploadBackupCallCount = 0;
    this.nextError = null;
    this.nextListError = null;
    this.nextUploadError = null;
    this.nextDownloadError = null;
    this.nextDeleteError = null;
  }
}
