import type { CloudBackupErrorCode } from "./types";

export interface CloudBackupErrorOptions {
  readonly status?: number;
  readonly cause?: unknown;
}

export class CloudBackupError extends Error {
  readonly code: CloudBackupErrorCode;
  readonly status?: number;

  constructor(
    code: CloudBackupErrorCode,
    message: string,
    options?: CloudBackupErrorOptions,
  ) {
    super(
      message,
      options?.cause !== undefined ? { cause: options.cause } : undefined,
    );
    this.name = "CloudBackupError";
    this.code = code;
    this.status = options?.status;
  }
}

export function getCloudBackupErrorMessage(code: CloudBackupErrorCode): string {
  return `stub:${code}`;
}
