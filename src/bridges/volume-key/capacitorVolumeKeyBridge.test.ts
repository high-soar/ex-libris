import { beforeEach, describe, expect, it, vi } from "vitest";
import type { VolumeKeyEventHandler } from "./types";

const mockVolumeKeyPlugin = vi.hoisted(() => ({
  setCaptureEnabled: vi.fn(),
  addListener: vi.fn(),
}));

const mockCapacitor = vi.hoisted(() => ({
  isNativePlatform: vi.fn(() => true),
}));

const mockRegisterPlugin = vi.hoisted(() => vi.fn(() => mockVolumeKeyPlugin));

vi.mock("@capacitor/core", () => ({
  Capacitor: mockCapacitor,
  registerPlugin: mockRegisterPlugin,
}));

import { CapacitorVolumeKeyBridge } from "./capacitorVolumeKeyBridge";

function flushMicrotasks(): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, 0);
  });
}

describe("CapacitorVolumeKeyBridge", () => {
  beforeEach(() => {
    mockVolumeKeyPlugin.setCaptureEnabled.mockReset();
    mockVolumeKeyPlugin.addListener.mockReset();
    mockCapacitor.isNativePlatform.mockReset();
    mockCapacitor.isNativePlatform.mockReturnValue(true);
  });

  it("setCaptureEnabledがネイティブ環境でVolumeKeyPluginへ委譲し、非ネイティブ環境ではノーオペとなること (AC-RD-31)", async () => {
    mockVolumeKeyPlugin.setCaptureEnabled.mockResolvedValue(undefined);
    const bridge = new CapacitorVolumeKeyBridge();

    expect(mockRegisterPlugin).toHaveBeenCalledWith("VolumeKeyPlugin");

    mockCapacitor.isNativePlatform.mockReturnValue(true);
    await bridge.setCaptureEnabled(true);
    await bridge.setCaptureEnabled(false);
    expect(mockVolumeKeyPlugin.setCaptureEnabled).toHaveBeenNthCalledWith(1, {
      enabled: true,
    });
    expect(mockVolumeKeyPlugin.setCaptureEnabled).toHaveBeenNthCalledWith(2, {
      enabled: false,
    });

    mockVolumeKeyPlugin.setCaptureEnabled.mockClear();
    mockCapacitor.isNativePlatform.mockReturnValue(false);
    await bridge.setCaptureEnabled(true);
    await bridge.setCaptureEnabled(false);
    expect(mockVolumeKeyPlugin.setCaptureEnabled).not.toHaveBeenCalled();
  });

  it("addListenerが非ネイティブ環境で安全にノーオペとなり、ネイティブ環境で有効direction通知・不正direction無視・重複解除耐性を満たすこと (AC-RD-31)", async () => {
    const bridge = new CapacitorVolumeKeyBridge();

    // 非ネイティブ環境ではネイティブプラグインへ登録せず no-op 解除関数を返す
    mockCapacitor.isNativePlatform.mockReturnValue(false);
    const webHandler = vi.fn<VolumeKeyEventHandler>();
    const unsubscribeWeb = bridge.addListener(webHandler);
    expect(mockVolumeKeyPlugin.addListener).not.toHaveBeenCalled();
    unsubscribeWeb();

    // ネイティブ環境では volumeKeyPressed を購読
    mockCapacitor.isNativePlatform.mockReturnValue(true);
    const remove = vi.fn().mockResolvedValue(undefined);
    let capturedListener: ((event: unknown) => void) | undefined;
    mockVolumeKeyPlugin.addListener.mockImplementationOnce(
      async (_eventName: string, listener: (event: unknown) => void) => {
        capturedListener = listener;
        return { remove };
      },
    );

    const nativeHandler = vi.fn<VolumeKeyEventHandler>();
    const unsubscribe = bridge.addListener(nativeHandler);

    expect(mockVolumeKeyPlugin.addListener).toHaveBeenCalledWith(
      "volumeKeyPressed",
      expect.any(Function),
    );

    await flushMicrotasks();
    capturedListener?.({ direction: "up" });
    capturedListener?.({ direction: "down" });
    // 不正 direction / null / undefined は無視
    capturedListener?.({ direction: "left" });
    capturedListener?.({ direction: 123 });
    capturedListener?.({});
    capturedListener?.(null);
    capturedListener?.(undefined);

    expect(nativeHandler).toHaveBeenCalledTimes(2);
    expect(nativeHandler).toHaveBeenNthCalledWith(1, "up");
    expect(nativeHandler).toHaveBeenNthCalledWith(2, "down");

    unsubscribe();
    unsubscribe();
    await flushMicrotasks();
    expect(remove).toHaveBeenCalledTimes(1);
  });

  it("addListener解決前にunsubscribeした際の非同期解除レースガードおよびPromise拒否抑止が動作すること (AC-RD-31)", async () => {
    const bridge = new CapacitorVolumeKeyBridge();

    // 1. 解決前解除
    const removePending = vi.fn().mockResolvedValue(undefined);
    let resolveAdd!: (handle: { remove: () => Promise<void> }) => void;
    let pendingListener: ((event: unknown) => void) | undefined;
    mockVolumeKeyPlugin.addListener.mockImplementationOnce(
      (_eventName: string, listener: (event: unknown) => void) => {
        pendingListener = listener;
        return new Promise<{ remove: () => Promise<void> }>((resolve) => {
          resolveAdd = resolve;
        });
      },
    );

    const handler = vi.fn<VolumeKeyEventHandler>();
    const unsubscribePending = bridge.addListener(handler);
    unsubscribePending();

    pendingListener?.({ direction: "down" });
    expect(handler).not.toHaveBeenCalled();

    resolveAdd({ remove: removePending });
    await flushMicrotasks();
    expect(removePending).toHaveBeenCalledTimes(1);

    pendingListener?.({ direction: "up" });
    expect(handler).not.toHaveBeenCalled();

    // 2. addListener / handle.remove 拒否時も unhandledRejection を発生させない
    const unhandledRejections: unknown[] = [];
    const onUnhandled = (reason: unknown) => {
      unhandledRejections.push(reason);
    };
    process.on("unhandledRejection", onUnhandled);

    try {
      mockVolumeKeyPlugin.addListener.mockRejectedValueOnce(
        new Error("plugin unavailable"),
      );
      const unsubFailAdd = bridge.addListener(vi.fn());
      await flushMicrotasks();
      unsubFailAdd();
      await flushMicrotasks();

      const failingRemove = vi
        .fn()
        .mockRejectedValue(new Error("remove failed"));
      mockVolumeKeyPlugin.addListener.mockResolvedValueOnce({
        remove: failingRemove,
      });
      const unsubFailRemove = bridge.addListener(vi.fn());
      unsubFailRemove();
      await flushMicrotasks();

      expect(failingRemove).toHaveBeenCalledTimes(1);
      expect(unhandledRejections).toEqual([]);
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
  });
});
