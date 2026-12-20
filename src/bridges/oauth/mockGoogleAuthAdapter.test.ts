import { afterEach, describe, expect, it, vi } from "vitest";
import { GoogleAuthError } from "./googleAuthErrors";
import {
  DEFAULT_MOCK_GOOGLE_EMAIL,
  MockGoogleAuthAdapter,
} from "./mockGoogleAuthAdapter";

describe("MockGoogleAuthAdapter", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("ゼロコンフィグの未連携初期状態からサインイン・サイレント復元・トークンローテーション・サインアウトが動作すること (AC-GD-02)", async () => {
    expect(DEFAULT_MOCK_GOOGLE_EMAIL).toBe("reader@example.com");
    const adapter = new MockGoogleAuthAdapter();

    expect(adapter.getLinkedState()).toEqual({
      linked: false,
      email: "reader@example.com",
      currentAccessToken: null,
      hasAppDataScope: true,
      refreshCount: 0,
      lastRefreshOptions: null,
    });
    expect(await adapter.restoreSession()).toEqual({ status: "unlinked" });

    // 未連携時の refreshAccessToken は AUTH_REQUIRED
    await expect(
      adapter.refreshAccessToken({ previousToken: null, clearCache: false }),
    ).rejects.toMatchObject({
      name: "GoogleAuthError",
      code: "AUTH_REQUIRED",
    });

    // サインインでトークン発行・連携済み（drive.appdata 既定許可）へ遷移
    const signInRes = await adapter.signIn();
    expect(signInRes).toEqual({
      status: "connected",
      accessToken: "mock-drive-token-1",
      email: "reader@example.com",
      hasAppDataScope: true,
    });
    expect(await adapter.restoreSession()).toEqual(signInRes);

    // リフレッシュで自動ローテーションし、カスタム次期トークン指定も反映する
    const refresh1 = await adapter.refreshAccessToken({
      previousToken: "mock-drive-token-1",
      clearCache: true,
    });
    expect(refresh1).toEqual({
      accessToken: "mock-drive-token-2",
      email: "reader@example.com",
      hasAppDataScope: true,
    });

    adapter.setEmail("custom@example.com");
    adapter.setNextIssuedToken("custom-rotated-token");
    const refresh2 = await adapter.refreshAccessToken({
      previousToken: "mock-drive-token-2",
      clearCache: true,
    });
    expect(refresh2).toEqual({
      accessToken: "custom-rotated-token",
      email: "custom@example.com",
      hasAppDataScope: true,
    });
    expect(adapter.getLinkedState()).toEqual({
      linked: true,
      email: "custom@example.com",
      currentAccessToken: "custom-rotated-token",
      hasAppDataScope: true,
      refreshCount: 2,
      lastRefreshOptions: {
        previousToken: "mock-drive-token-2",
        clearCache: true,
      },
    });

    await adapter.signOut({ previousToken: "custom-rotated-token" });
    expect(await adapter.restoreSession()).toEqual({ status: "unlinked" });
    expect(adapter.getLinkedState().currentAccessToken).toBeNull();
  });

  it("シード初期化・キャンセル・遅延応答・各種エラー注入フックおよびresetが動作すること (AC-GD-02)", async () => {
    vi.useFakeTimers();
    const clock = 10_000;
    const adapter = new MockGoogleAuthAdapter({
      initialLinked: true,
      email: "seeded@example.com",
      initialAccessToken: "seeded-token-0",
      tokenTtlMs: 60_000,
      now: () => clock,
    });

    expect(await adapter.restoreSession()).toEqual({
      status: "connected",
      accessToken: "seeded-token-0",
      email: "seeded@example.com",
      expiresAt: 70_000,
      hasAppDataScope: true,
    });

    // 1回限りのサインインキャンセル注入
    adapter.queueNextSignInCancelled();
    expect(await adapter.signIn()).toEqual({ status: "cancelled" });
    expect((await adapter.signIn()).status).toBe("connected");

    // 遅延応答（優先度1戻るブロック検証向け）
    adapter.setOperationDelay("signIn", 500);
    let signInResolved = false;
    const delayedSignIn = adapter.signIn().then((res) => {
      signInResolved = true;
      return res;
    });
    await vi.advanceTimersByTimeAsync(499);
    expect(signInResolved).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(signInResolved).toBe(true);
    await delayedSignIn;
    adapter.setOperationDelay("signIn", 0);

    // 各操作へのエラー注入
    adapter.queueNextFailure("restoreSession", "AUTH_NETWORK_ERROR");
    await expect(adapter.restoreSession()).rejects.toMatchObject({
      code: "AUTH_NETWORK_ERROR",
    });

    adapter.queueNextFailure(
      "signIn",
      new GoogleAuthError("AUTH_FAILED", "injected sign-in error"),
    );
    await expect(adapter.signIn()).rejects.toMatchObject({
      code: "AUTH_FAILED",
      message: "injected sign-in error",
    });

    adapter.queueNextFailure("refreshAccessToken", "AUTH_REQUIRED");
    await expect(
      adapter.refreshAccessToken({ previousToken: "x", clearCache: true }),
    ).rejects.toMatchObject({
      code: "AUTH_REQUIRED",
    });
    // AUTH_REQUIRED 発生後は未連携状態へ戻ること
    expect(adapter.getLinkedState().linked).toBe(false);

    adapter.seedLinkedSession({
      email: "reseeded@example.com",
      accessToken: "reseeded-token",
    });
    expect(adapter.getLinkedState()).toMatchObject({
      linked: true,
      email: "reseeded@example.com",
      currentAccessToken: "reseeded-token",
      hasAppDataScope: true,
    });

    adapter.seedLinkedSession();
    expect(adapter.getLinkedState().linked).toBe(true);

    adapter.queueNextFailure("signOut", new Error("signout hook failure"));
    await expect(
      adapter.signOut({ previousToken: "reseeded-token" }),
    ).rejects.toMatchObject({
      code: "AUTH_FAILED",
    });

    // reset で全状態とフックを初期化すること
    adapter.reset();
    expect(adapter.getLinkedState()).toEqual({
      linked: false,
      email: "reader@example.com",
      currentAccessToken: null,
      hasAppDataScope: true,
      refreshCount: 0,
      lastRefreshOptions: null,
    });
    expect(await adapter.restoreSession()).toEqual({ status: "unlinked" });

    // initialLinked: true かつ initialAccessToken 省略時の自動採番
    const autoSeeded = new MockGoogleAuthAdapter({ initialLinked: true });
    expect(await autoSeeded.restoreSession()).toEqual({
      status: "connected",
      accessToken: "mock-drive-token-1",
      email: "reader@example.com",
      hasAppDataScope: true,
    });
  });

  it("drive.appdata スコープ初期値・切替・増分認可成功・キャンセル・個別拒否・エラー注入が既存セッションを保護しつつ動作すること (AC-GD-17)", async () => {
    const adapter = new MockGoogleAuthAdapter({
      initialLinked: true,
      email: "legacy@example.com",
      initialAccessToken: "legacy-readonly-token",
      initialAppDataScopeGranted: false,
    });

    expect(adapter.getLinkedState().hasAppDataScope).toBe(false);
    expect(await adapter.restoreSession()).toEqual({
      status: "connected",
      accessToken: "legacy-readonly-token",
      email: "legacy@example.com",
      hasAppDataScope: false,
    });

    // キャンセル時は既存セッションと hasAppDataScope: false を維持
    adapter.queueNextAppDataScopeCancelled();
    expect(await adapter.authorizeAppDataScope()).toEqual({
      status: "cancelled",
    });
    expect(adapter.getLinkedState()).toMatchObject({
      linked: true,
      currentAccessToken: "legacy-readonly-token",
      hasAppDataScope: false,
    });

    // エラー時も既存セッションと hasAppDataScope: false を維持
    adapter.queueNextFailure("authorizeAppDataScope", "AUTH_NETWORK_ERROR");
    await expect(adapter.authorizeAppDataScope()).rejects.toMatchObject({
      code: "AUTH_NETWORK_ERROR",
    });
    expect(adapter.getLinkedState()).toMatchObject({
      linked: true,
      currentAccessToken: "legacy-readonly-token",
      hasAppDataScope: false,
    });

    // 個別スコープ拒否（RESULT_OK だが hasAppDataScope: false）
    adapter.queueNextAppDataScopeDenied();
    expect(await adapter.authorizeAppDataScope()).toEqual({
      status: "connected",
      accessToken: "legacy-readonly-token",
      email: "legacy@example.com",
      hasAppDataScope: false,
    });
    expect(adapter.getLinkedState().hasAppDataScope).toBe(false);

    // 未連携状態で個別スコープ拒否が呼ばれてもトークンを発行して安全に返す
    const unlinkedAdapter = new MockGoogleAuthAdapter({
      initialAppDataScopeGranted: false,
    });
    unlinkedAdapter.queueNextAppDataScopeDenied();
    expect(await unlinkedAdapter.authorizeAppDataScope()).toEqual({
      status: "connected",
      accessToken: "mock-drive-token-1",
      email: "reader@example.com",
      hasAppDataScope: false,
    });

    // 増分認可成功で hasAppDataScope: true へ昇格
    const granted = await adapter.authorizeAppDataScope();
    expect(granted).toEqual({
      status: "connected",
      accessToken: "mock-drive-token-1",
      email: "legacy@example.com",
      hasAppDataScope: true,
    });
    expect(adapter.getLinkedState().hasAppDataScope).toBe(true);

    // setAppDataScopeGranted(false) で refreshAccessToken / restoreSession にも反映
    adapter.setAppDataScopeGranted(false);
    expect(
      await adapter.refreshAccessToken({
        previousToken: "mock-drive-token-1",
        clearCache: true,
      }),
    ).toMatchObject({
      hasAppDataScope: false,
    });
    expect(await adapter.restoreSession()).toMatchObject({
      hasAppDataScope: false,
    });

    // reset() は既定 hasAppDataScope: true に戻る
    adapter.reset();
    expect(adapter.getLinkedState().hasAppDataScope).toBe(true);
  });
});
