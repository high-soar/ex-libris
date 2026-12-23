import { GoogleAuthError } from "../../bridges/oauth/googleAuthErrors";
import type {
  GoogleAuthBridge,
  GoogleAuthSession,
} from "../../bridges/oauth/types";
import type { CloudBackupErrorCode } from "./types";

export interface CloudBackupErrorOptions {
  readonly status?: number;
  readonly cause?: unknown;
}

export type BackupAuthSessionProvider = Pick<
  GoogleAuthBridge,
  "getSession" | "getCachedSession"
>;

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

export function mapGoogleAuthErrorToCloudBackupError(
  error: unknown,
): CloudBackupError {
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

export async function ensureAppDataAuthSession(
  authBridge: BackupAuthSessionProvider,
): Promise<void> {
  const cached = authBridge.getCachedSession();
  let session: GoogleAuthSession | null;
  if (cached !== null) {
    session = cached;
  } else {
    try {
      session = await authBridge.getSession();
    } catch (error) {
      throw mapGoogleAuthErrorToCloudBackupError(error);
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
