import { create } from "zustand";

export interface SecretModeState {
  readonly isSecretVisible: boolean;
  setSecretVisible: (visible: boolean) => void;
  toggleSecretVisible: () => void;
  hideSecretMode: () => void;
}

export const useSecretModeStore = create<SecretModeState>()((set) => ({
  isSecretVisible: false,
  setSecretVisible: (visible: boolean) => {
    set({ isSecretVisible: visible });
  },
  toggleSecretVisible: () => {
    set((state) => ({ isSecretVisible: !state.isSecretVisible }));
  },
  hideSecretMode: () => {
    set({ isSecretVisible: false });
  },
}));

export function resetSecretModeState(): void {
  useSecretModeStore.setState({ isSecretVisible: false });
}
