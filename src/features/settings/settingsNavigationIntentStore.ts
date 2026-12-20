import { create } from "zustand";

export type SettingsNavigationSection = "cloud-backup";

export interface SettingsNavigationIntentState {
  readonly pendingSection: SettingsNavigationSection | null;
  readonly setPendingSection: (
    section: SettingsNavigationSection | null,
  ) => void;
  readonly consumePendingSection: (
    section: SettingsNavigationSection,
  ) => boolean;
}

/** Red 用スタブ: Green でワンショット消費を実装する */
export const useSettingsNavigationIntentStore =
  create<SettingsNavigationIntentState>(() => ({
    pendingSection: null,
    setPendingSection: () => undefined,
    consumePendingSection: () => false,
  }));

/** Red 用スタブ: Green でリセット処理を実装する */
export function resetSettingsNavigationIntent(): void {
  // no-op (Red)
}
