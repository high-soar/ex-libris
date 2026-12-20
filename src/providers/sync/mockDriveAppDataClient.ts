import type {
  CloudBackupMetadata,
  DriveAppDataClient,
  UploadBackupInput,
} from "./types";

export interface MockBackupEntry {
  readonly metadata: CloudBackupMetadata;
  readonly gzipBytes: Uint8Array;
}

export class MockDriveAppDataClient implements DriveAppDataClient {
  async listBackups(
    _signal?: AbortSignal,
  ): Promise<readonly CloudBackupMetadata[]> {
    void _signal;
    throw new Error("Not implemented");
  }

  async uploadBackup(
    _input: UploadBackupInput,
    _signal?: AbortSignal,
  ): Promise<CloudBackupMetadata> {
    void _input;
    void _signal;
    throw new Error("Not implemented");
  }

  async deleteBackup(_fileId: string, _signal?: AbortSignal): Promise<void> {
    void _fileId;
    void _signal;
    throw new Error("Not implemented");
  }

  queueNextError(_error: Error): void {
    void _error;
    throw new Error("Not implemented");
  }

  queueNextListError(_error: Error): void {
    void _error;
    throw new Error("Not implemented");
  }

  queueNextUploadError(_error: Error): void {
    void _error;
    throw new Error("Not implemented");
  }

  queueNextDeleteError(_error: Error): void {
    void _error;
    throw new Error("Not implemented");
  }

  getRawBytes(_fileId: string): Uint8Array | null {
    void _fileId;
    throw new Error("Not implemented");
  }

  seedBackup(_metadata: CloudBackupMetadata, _gzipBytes: Uint8Array): void {
    void _metadata;
    void _gzipBytes;
    throw new Error("Not implemented");
  }

  reset(): void {
    throw new Error("Not implemented");
  }
}
