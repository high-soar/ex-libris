import { beforeEach, describe, expect, it, vi } from "vitest";
import type { BackButtonEvent } from "./types";

const mockAppPlugin = vi.hoisted(() => ({
  addListener: vi.fn(),
  minimizeApp: vi.fn(),
}));

const mockScreenPrivacyPlugin = vi.hoisted(() => ({
  setEnabled: vi.fn(),
}));

const mockCapacitor = vi.hoisted(() => ({
  isNativePlatform: vi.fn(() => true),
}));

const mockRegisterPlugin = vi.hoisted(() =>
  vi.fn(() => mockScreenPrivacyPlugin),
);

vi.mock("@capacitor/app", () => ({
  App: mockAppPlugin,
}));

vi.mock("@capacitor/core", () => ({
  Capacitor: mockCapacitor,
  registerPlugin: mockRegisterPlugin,
}));

import { CapacitorAppBridge } from "./capacitorAppBridge";

function flushMicrotasks(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

describe("CapacitorAppBridge", () => {
  beforeEach(() => {
    mockAppPlugin.addListener.mockReset();
    mockAppPlugin.minimizeApp.mockReset();
    mockScreenPrivacyPlugin.setEnabled.mockReset();
    mockCapacitor.isNativePlatform.mockReset();
    mockCapacitor.isNativePlatform.mockReturnValue(true);
  });

  it("backButtonリスナーを登録し、イベント通知および重複解除耐性付きの解除が動作すること", async () => {
    const remove = vi.fn().mockResolvedValue(undefined);
    let capturedListener: ((event: BackButtonEvent) => void) | undefined;

    mockAppPlugin.addListener.mockImplementation(
      async (
        _eventName: string,
        listener: (event: BackButtonEvent) => void,
      ) => {
        capturedListener = listener;
        return { remove };
      },
    );

    const bridge = new CapacitorAppBridge();
    const userListener = vi.fn();
    const unsubscribe = bridge.addBackButtonListener(userListener);

    expect(mockAppPlugin.addListener).toHaveBeenCalledTimes(1);
    expect(mockAppPlugin.addListener).toHaveBeenCalledWith(
      "backButton",
      expect.any(Function),
    );

    await flushMicrotasks();
    capturedListener?.({ canGoBack: true });
    expect(userListener).toHaveBeenCalledWith({ canGoBack: true });

    // 1回目の解除で remove() が呼ばれ、2回目以降はノーオペであること
    unsubscribe();
    unsubscribe();
    await flushMicrotasks();
    expect(remove).toHaveBeenCalledTimes(1);
  });

  it("App.addListener解決前にunsubscribe()した後はネイティブbackButtonイベント発火でもuserListenerを呼ばないこと", async () => {
    const remove = vi.fn().mockResolvedValue(undefined);
    let resolveAddListener!: (value: { remove: () => Promise<void> }) => void;
    let capturedListener: ((event: BackButtonEvent) => void) | undefined;

    mockAppPlugin.addListener.mockImplementationOnce(
      (_eventName: string, listener: (event: BackButtonEvent) => void) => {
        capturedListener = listener;
        return new Promise<{ remove: () => Promise<void> }>((resolve) => {
          resolveAddListener = resolve;
        });
      },
    );

    const bridge = new CapacitorAppBridge();
    const userListener = vi.fn();
    const unsubscribe = bridge.addBackButtonListener(userListener);

    // addListener Promise が解決する前に解除する
    unsubscribe();

    // 未解決ウィンドウ中にネイティブイベントが発火しても userListener は呼ばれない
    capturedListener?.({ canGoBack: true });
    expect(userListener).not.toHaveBeenCalled();

    // 解決後は自動で remove() が呼ばれ、以降のイベントも無視される
    resolveAddListener({ remove });
    await flushMicrotasks();
    expect(remove).toHaveBeenCalledTimes(1);

    capturedListener?.({ canGoBack: false });
    expect(userListener).not.toHaveBeenCalled();
  });

  it("addListenerまたはhandle.removeが拒否されても未処理Promise拒否を発生させないこと", async () => {
    const unhandledRejections: unknown[] = [];
    const onUnhandled = (reason: unknown) => {
      unhandledRejections.push(reason);
    };
    process.on("unhandledRejection", onUnhandled);

    try {
      // 1. addListener 自体が拒否された場合
      mockAppPlugin.addListener.mockRejectedValueOnce(
        new Error("plugin unavailable"),
      );
      const bridge = new CapacitorAppBridge();
      const unsubscribeFailedAdd = bridge.addBackButtonListener(vi.fn());
      await flushMicrotasks();
      unsubscribeFailedAdd();
      await flushMicrotasks();

      // 2. handle.remove が拒否された場合
      const failingRemove = vi
        .fn()
        .mockRejectedValue(new Error("remove failed"));
      mockAppPlugin.addListener.mockResolvedValueOnce({
        remove: failingRemove,
      });
      const unsubscribeFailedRemove = bridge.addBackButtonListener(vi.fn());
      unsubscribeFailedRemove();
      await flushMicrotasks();

      expect(failingRemove).toHaveBeenCalledTimes(1);
      expect(unhandledRejections).toEqual([]);
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
  });

  it("minimizeApp()で@capacitor/appのApp.minimizeApp()を呼び出すこと", async () => {
    mockAppPlugin.minimizeApp.mockResolvedValueOnce(undefined);
    const bridge = new CapacitorAppBridge();

    await bridge.minimizeApp();

    expect(mockAppPlugin.minimizeApp).toHaveBeenCalledTimes(1);
  });

  it("appStateChangeリスナーを登録し、イベント通知・重複解除耐性・解決前解除・エラー抑止が動作すること (AC-BS-40)", async () => {
    const remove = vi.fn().mockResolvedValue(undefined);
    let capturedListener: ((event: { isActive: boolean }) => void) | undefined;

    mockAppPlugin.addListener.mockImplementationOnce(
      async (
        _eventName: string,
        listener: (event: { isActive: boolean }) => void,
      ) => {
        capturedListener = listener;
        return { remove };
      },
    );

    const bridge = new CapacitorAppBridge();
    const userListener = vi.fn();
    const unsubscribe = bridge.addAppStateChangeListener(userListener);

    expect(mockAppPlugin.addListener).toHaveBeenCalledWith(
      "appStateChange",
      expect.any(Function),
    );

    await flushMicrotasks();
    capturedListener?.({ isActive: false });
    capturedListener?.({ isActive: true });
    expect(userListener).toHaveBeenNthCalledWith(1, { isActive: false });
    expect(userListener).toHaveBeenNthCalledWith(2, { isActive: true });

    unsubscribe();
    unsubscribe();
    await flushMicrotasks();
    expect(remove).toHaveBeenCalledTimes(1);

    // 解決前解除でイベントを無視すること
    let resolveAdd!: (value: { remove: () => Promise<void> }) => void;
    let pendingListener: ((event: { isActive: boolean }) => void) | undefined;
    const removePending = vi.fn().mockResolvedValue(undefined);
    mockAppPlugin.addListener.mockImplementationOnce(
      (
        _eventName: string,
        listener: (event: { isActive: boolean }) => void,
      ) => {
        pendingListener = listener;
        return new Promise<{ remove: () => Promise<void> }>((resolve) => {
          resolveAdd = resolve;
        });
      },
    );

    const lateUserListener = vi.fn();
    const unsubscribePending =
      bridge.addAppStateChangeListener(lateUserListener);
    unsubscribePending();
    pendingListener?.({ isActive: false });
    expect(lateUserListener).not.toHaveBeenCalled();

    resolveAdd({ remove: removePending });
    await flushMicrotasks();
    expect(removePending).toHaveBeenCalledTimes(1);

    // addListener / handle.remove 拒否時も未処理拒否にならないこと
    const unhandledRejections: unknown[] = [];
    const onUnhandled = (reason: unknown) => {
      unhandledRejections.push(reason);
    };
    process.on("unhandledRejection", onUnhandled);
    try {
      mockAppPlugin.addListener.mockRejectedValueOnce(new Error("unavailable"));
      const unsubFailAdd = bridge.addAppStateChangeListener(vi.fn());
      await flushMicrotasks();
      unsubFailAdd();
      await flushMicrotasks();

      const failingRemove = vi
        .fn()
        .mockRejectedValue(new Error("remove failed"));
      mockAppPlugin.addListener.mockResolvedValueOnce({
        remove: failingRemove,
      });
      const unsubFailRemove = bridge.addAppStateChangeListener(vi.fn());
      unsubFailRemove();
      await flushMicrotasks();

      expect(failingRemove).toHaveBeenCalledTimes(1);
      expect(unhandledRejections).toEqual([]);
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
  });

  it("setScreenPrivacyEnabledはネイティブ環境でScreenPrivacyPlugin.setEnabledを呼び出し、非ネイティブ環境ではノーオペとなること", async () => {
    mockScreenPrivacyPlugin.setEnabled.mockResolvedValue(undefined);
    const bridge = new CapacitorAppBridge();

    expect(mockRegisterPlugin).toHaveBeenCalledWith("ScreenPrivacyPlugin");

    mockCapacitor.isNativePlatform.mockReturnValue(true);
    await bridge.setScreenPrivacyEnabled(true);
    await bridge.setScreenPrivacyEnabled(false);
    expect(mockScreenPrivacyPlugin.setEnabled).toHaveBeenNthCalledWith(1, {
      enabled: true,
    });
    expect(mockScreenPrivacyPlugin.setEnabled).toHaveBeenNthCalledWith(2, {
      enabled: false,
    });

    mockScreenPrivacyPlugin.setEnabled.mockClear();
    mockCapacitor.isNativePlatform.mockReturnValue(false);
    await bridge.setScreenPrivacyEnabled(true);
    await bridge.setScreenPrivacyEnabled(false);
    expect(mockScreenPrivacyPlugin.setEnabled).not.toHaveBeenCalled();
  });
});
