import { afterEach, describe, expect, it } from "vitest";
import { resetSecretModeState, useSecretModeStore } from "./secretModeStore";

describe("secretModeStore", () => {
  afterEach(() => {
    resetSecretModeState();
  });

  it("初期状態はisSecretVisible=falseであり、setSecretVisible/toggleSecretVisible/hideSecretMode/resetSecretModeStateが正しく動作すること (AC-BS-38, AC-BS-39, AC-BS-40)", () => {
    expect(useSecretModeStore.getState().isSecretVisible).toBe(false);

    useSecretModeStore.getState().setSecretVisible(true);
    expect(useSecretModeStore.getState().isSecretVisible).toBe(true);

    useSecretModeStore.getState().setSecretVisible(false);
    expect(useSecretModeStore.getState().isSecretVisible).toBe(false);

    useSecretModeStore.getState().toggleSecretVisible();
    expect(useSecretModeStore.getState().isSecretVisible).toBe(true);

    useSecretModeStore.getState().toggleSecretVisible();
    expect(useSecretModeStore.getState().isSecretVisible).toBe(false);

    useSecretModeStore.getState().setSecretVisible(true);
    useSecretModeStore.getState().hideSecretMode();
    expect(useSecretModeStore.getState().isSecretVisible).toBe(false);

    useSecretModeStore.getState().setSecretVisible(true);
    resetSecretModeState();
    expect(useSecretModeStore.getState().isSecretVisible).toBe(false);
  });
});
