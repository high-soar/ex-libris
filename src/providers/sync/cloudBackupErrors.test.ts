import { describe, expect, it } from "vitest";
import {
  CloudBackupError,
  getCloudBackupErrorMessage,
} from "./cloudBackupErrors";
import type { CloudBackupErrorCode } from "./types";

const ALL_ERROR_CODES: readonly CloudBackupErrorCode[] = [
  "UNAUTHORIZED",
  "SCOPE_REQUIRED",
  "FORBIDDEN",
  "NOT_FOUND",
  "RATE_LIMITED",
  "NETWORK_ERROR",
  "PAYLOAD_INVALID",
  "UNSUPPORTED_SCHEMA",
  "EMPTY_DB_SKIPPED",
  "STORAGE_UNHEALTHY",
  "AUTH_CANCELLED",
  "RESTORE_FAILED",
];

describe("cloudBackupErrors", () => {
  it("CloudBackupErrorがcode・message・status・cause・nameを保持すること", () => {
    const rootCause = new Error("root cause");
    const errWithMeta = new CloudBackupError("RATE_LIMITED", "rate limited", {
      status: 429,
      cause: rootCause,
    });
    expect(errWithMeta).toBeInstanceOf(Error);
    expect(errWithMeta).toBeInstanceOf(CloudBackupError);
    expect(errWithMeta.name).toBe("CloudBackupError");
    expect(errWithMeta.code).toBe("RATE_LIMITED");
    expect(errWithMeta.message).toBe("rate limited");
    expect(errWithMeta.status).toBe(429);
    expect(errWithMeta.cause).toBe(rootCause);

    const errMinimal = new CloudBackupError("UNAUTHORIZED", "unauthorized");
    expect(errMinimal.status).toBeUndefined();
    expect(errMinimal.cause).toBeUndefined();
  });

  it("全エラーコードに対して非空かつ中立的な日本語メッセージを返すこと (AC-BK-08, AC-BK-10)", () => {
    for (const code of ALL_ERROR_CODES) {
      const message = getCloudBackupErrorMessage(code);
      expect(message.length).toBeGreaterThan(0);
      expect(message.startsWith("stub:")).toBe(false);
    }

    const emptyMessage = getCloudBackupErrorMessage("EMPTY_DB_SKIPPED");
    expect(emptyMessage).toBe("バックアップ対象データがありません");
    expect(emptyMessage).not.toMatch(/シークレット|secret/i);

    expect(getCloudBackupErrorMessage("RESTORE_FAILED")).toBe(
      "バックアップの復元に失敗しました（既存データは保持されています）",
    );
  });
});
