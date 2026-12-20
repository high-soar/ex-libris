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

export const useSettingsNavigationIntentStore =
  create<SettingsNavigationIntentState>((set, get) => ({
    pendingSection: null,
    setPendingSection: (section) => set({ pendingSection: section }),
    consumePendingSection: (section) => {
      if (get().pendingSection !== section) {
        return false;
      }
      set({ pendingSection: null });
      return true;
    },
  }));

export function resetSettingsNavigationIntent(): void {
  useSettingsNavigationIntentStore.setState({ pendingSection: null });
}
