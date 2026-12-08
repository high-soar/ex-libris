export interface BackButtonEvent {
  canGoBack: boolean;
}

export type BackButtonListener = (
  event: BackButtonEvent,
) => void | Promise<void>;

export interface AppStateChangeEvent {
  readonly isActive: boolean;
}

export type AppStateChangeListener = (
  event: AppStateChangeEvent,
) => void | Promise<void>;

export interface AppBridge {
  addBackButtonListener(listener: BackButtonListener): () => void;
  addAppStateChangeListener(listener: AppStateChangeListener): () => void;
  minimizeApp(): Promise<void>;
  setScreenPrivacyEnabled(enabled: boolean): Promise<void>;
}
