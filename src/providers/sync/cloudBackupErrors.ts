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

const CLOUD_BACKUP_ERROR_MESSAGES: Readonly<
  Record<CloudBackupErrorCode, string>
> = {
  UNAUTHORIZED: "Googleアカウントの再認証が必要です",
  SCOPE_REQUIRED: "バックアップ用のGoogleドライブ権限が必要です",
  FORBIDDEN: "Googleドライブへのアクセスが拒否されました",
  NOT_FOUND: "バックアップファイルが見つかりません",
  RATE_LIMITED:
    "Googleドライブの通信制限中です。しばらく待ってから再試行してください",
  NETWORK_ERROR: "Googleドライブとの通信に失敗しました",
  PAYLOAD_INVALID: "バックアップデータが破損しているか上限を超えています",
  UNSUPPORTED_SCHEMA: "未対応のバックアップ形式バージョンです",
  EMPTY_DB_SKIPPED: "バックアップ対象データがありません",
  STORAGE_UNHEALTHY:
    "ローカルデータベースの状態を確認できないためバックアップを中断しました",
  AUTH_CANCELLED: "Googleアカウントの認証がキャンセルされました",
  RESTORE_FAILED:
    "バックアップの復元に失敗しました（既存データは保持されています）",
};

export function getCloudBackupErrorMessage(code: CloudBackupErrorCode): string {
  return CLOUD_BACKUP_ERROR_MESSAGES[code];
}
