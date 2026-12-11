import { describe, expect, it } from "vitest";
import { MockVolumeKeyBridge } from "./mockVolumeKeyBridge";
import type { VolumeKeyDirection } from "./types";

describe("MockVolumeKeyBridge", () => {
  it("setCaptureEnabledの記録・captureEnabled中のみemitVolumeKey発火・重複解除耐性・reset初期化が動作すること (AC-RD-31)", async () => {
    const bridge = new MockVolumeKeyBridge();
    const firstDirections: VolumeKeyDirection[] = [];
    const secondDirections: VolumeKeyDirection[] = [];

    expect(bridge.isCaptureEnabled()).toBe(false);
    expect(bridge.captureEnabledCalls).toEqual([]);

    const unsubFirst = bridge.addListener((direction) => {
      firstDirections.push(direction);
    });
    const unsubSecond = bridge.addListener((direction) => {
      secondDirections.push(direction);
    });

    // !captureEnabled 時は false を返しリスナーを発火しない
    expect(bridge.emitVolumeKey("down")).toBe(false);
    expect(firstDirections).toEqual([]);
    expect(secondDirections).toEqual([]);

    await bridge.setCaptureEnabled(true);
    expect(bridge.isCaptureEnabled()).toBe(true);
    expect(bridge.captureEnabledCalls).toEqual([true]);

    expect(bridge.emitVolumeKey("down")).toBe(true);
    expect(bridge.emitVolumeKey("up")).toBe(true);
    expect(firstDirections).toEqual(["down", "up"]);
    expect(secondDirections).toEqual(["down", "up"]);

    // 1つ目のリスナーを二重解除しても安全で2つ目のみ発火継続
    unsubFirst();
    unsubFirst();
    expect(bridge.emitVolumeKey("down")).toBe(true);
    expect(firstDirections).toEqual(["down", "up"]);
    expect(secondDirections).toEqual(["down", "up", "down"]);

    // false に戻すと発火停止
    await bridge.setCaptureEnabled(false);
    expect(bridge.isCaptureEnabled()).toBe(false);
    expect(bridge.captureEnabledCalls).toEqual([true, false]);
    expect(bridge.emitVolumeKey("up")).toBe(false);
    expect(secondDirections).toEqual(["down", "up", "down"]);

    // reset で全状態・履歴・リスナーを初期化
    await bridge.setCaptureEnabled(true);
    bridge.reset();
    expect(bridge.isCaptureEnabled()).toBe(false);
    expect(bridge.captureEnabledCalls).toEqual([]);
    expect(bridge.emitVolumeKey("down")).toBe(false);

    await bridge.setCaptureEnabled(true);
    expect(bridge.emitVolumeKey("down")).toBe(true);
    expect(secondDirections).toEqual(["down", "up", "down"]);

    unsubSecond();
  });
});
