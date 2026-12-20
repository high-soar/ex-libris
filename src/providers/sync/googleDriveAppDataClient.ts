import type { GoogleAuthBridge } from "../../bridges/oauth/types";
import type { DiagnosticLogger } from "../../diagnostics/types";
import type { SleepFn } from "../gdrive/driveHttpClient";
import type {
  CloudBackupMetadata,
  DriveAppDataClient,
  UploadBackupInput,
} from "./types";

export interface GoogleDriveAppDataClientOptions {
  readonly authBridge: GoogleAuthBridge;
  readonly fetchFn?: typeof fetch;
  readonly logger?: DiagnosticLogger;
  readonly maxRetries?: number;
  readonly baseBackoffMs?: number;
  readonly maxListPages?: number;
  readonly sleepFn?: SleepFn;
  readonly boundaryGenerator?: () => string;
}

export class GoogleDriveAppDataClient implements DriveAppDataClient {
  constructor(_options: GoogleDriveAppDataClientOptions) {
    void _options;
  }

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
}
