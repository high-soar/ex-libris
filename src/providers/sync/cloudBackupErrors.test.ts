import { describe, expect, it, vi } from "vitest";
import { GoogleAuthError } from "../../bridges/oauth/googleAuthErrors";
import type { GoogleAuthSession } from "../../bridges/oauth/types";
import {
  CloudBackupError,
  ensureAppDataAuthSession,
  getCloudBackupErrorMessage,
  mapGoogleAuthErrorToCloudBackupError,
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

  it("mapGoogleAuthErrorToCloudBackupErrorがGoogleAuthErrorおよび一般例外をcause保持で正規化すること (AC-BK-06)", () => {
    const cancelErr = new GoogleAuthError("AUTH_CANCELLED", "cancelled");
    expect(mapGoogleAuthErrorToCloudBackupError(cancelErr)).toMatchObject({
      code: "AUTH_CANCELLED",
      cause: cancelErr,
    });

    const netErr = new GoogleAuthError("AUTH_NETWORK_ERROR", "offline");
    expect(mapGoogleAuthErrorToCloudBackupError(netErr)).toMatchObject({
      code: "NETWORK_ERROR",
      cause: netErr,
    });

    const reqErr = new GoogleAuthError("AUTH_REQUIRED", "required");
    expect(mapGoogleAuthErrorToCloudBackupError(reqErr)).toMatchObject({
      code: "UNAUTHORIZED",
      cause: reqErr,
    });

    const genericErr = new Error("boom");
    expect(mapGoogleAuthErrorToCloudBackupError(genericErr)).toMatchObject({
      code: "UNAUTHORIZED",
      cause: genericErr,
    });
  });

  it("ensureAppDataAuthSessionがキャッシュ優先・getSessionフォールバック・例外正規化・スコープ検証を行うこと (AC-BK-06, AC-BK-11)", async () => {
    const validSession: GoogleAuthSession = {
      email: "user@example.com",
      accessToken: "ya29.token",
      expiresAt: Date.now() + 60_000,
      hasAppDataScope: true,
    };
    const cachedGetSession = vi.fn(async () => null);
    await expect(
      ensureAppDataAuthSession({
        getCachedSession: () => validSession,
        getSession: cachedGetSession,
      }),
    ).resolves.toBeUndefined();
    expect(cachedGetSession).not.toHaveBeenCalled();

    await expect(
      ensureAppDataAuthSession({
        getCachedSession: () => null,
        getSession: async () => null,
      }),
    ).rejects.toMatchObject({ code: "UNAUTHORIZED" });

    await expect(
      ensureAppDataAuthSession({
        getCachedSession: () => null,
        getSession: async () => ({ ...validSession, hasAppDataScope: false }),
      }),
    ).rejects.toMatchObject({ code: "SCOPE_REQUIRED" });

    const offlineErr = new GoogleAuthError("AUTH_NETWORK_ERROR", "offline");
    await expect(
      ensureAppDataAuthSession({
        getCachedSession: () => null,
        getSession: async () => {
          throw offlineErr;
        },
      }),
    ).rejects.toSatisfy(
      (err: unknown) =>
        err instanceof CloudBackupError &&
        err.code === "NETWORK_ERROR" &&
        err.cause === offlineErr,
    );
  });
});
