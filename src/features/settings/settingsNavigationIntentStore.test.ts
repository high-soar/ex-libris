import { afterEach, describe, expect, it } from "vitest";
import {
  resetSettingsNavigationIntent,
  useSettingsNavigationIntentStore,
} from "./settingsNavigationIntentStore";

describe("settingsNavigationIntentStore", () => {
  afterEach(() => {
    resetSettingsNavigationIntent();
  });

  it("初期状態ではpendingSectionがnullでconsumePendingSectionがfalseを返すこと (AC-ST-24)", () => {
    expect(
      useSettingsNavigationIntentStore.getState().pendingSection,
    ).toBeNull();
    expect(
      useSettingsNavigationIntentStore
        .getState()
        .consumePendingSection("cloud-backup"),
    ).toBe(false);
  });

  it("setPendingSectionで設定した意図をconsumePendingSectionで1回限り消費し2回目はfalseを返すこと (AC-ST-24)", () => {
    useSettingsNavigationIntentStore
      .getState()
      .setPendingSection("cloud-backup");
    expect(useSettingsNavigationIntentStore.getState().pendingSection).toBe(
      "cloud-backup",
    );

    expect(
      useSettingsNavigationIntentStore
        .getState()
        .consumePendingSection("cloud-backup"),
    ).toBe(true);
    expect(
      useSettingsNavigationIntentStore.getState().pendingSection,
    ).toBeNull();

    expect(
      useSettingsNavigationIntentStore
        .getState()
        .consumePendingSection("cloud-backup"),
    ).toBe(false);
  });

  it("setPendingSection(null)およびresetSettingsNavigationIntentで意図をクリアできること (AC-ST-24)", () => {
    useSettingsNavigationIntentStore
      .getState()
      .setPendingSection("cloud-backup");
    useSettingsNavigationIntentStore.getState().setPendingSection(null);
    expect(
      useSettingsNavigationIntentStore.getState().pendingSection,
    ).toBeNull();

    useSettingsNavigationIntentStore
      .getState()
      .setPendingSection("cloud-backup");
    resetSettingsNavigationIntent();
    expect(
      useSettingsNavigationIntentStore.getState().pendingSection,
    ).toBeNull();
  });
});
