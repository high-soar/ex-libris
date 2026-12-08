import type {
  AppBridge,
  AppStateChangeEvent,
  AppStateChangeListener,
  BackButtonEvent,
  BackButtonListener,
} from "./types";

export class MockAppBridge implements AppBridge {
  private readonly listeners = new Set<BackButtonListener>();
  private readonly appStateChangeListeners = new Set<AppStateChangeListener>();
  minimizeAppCalled = false;
  private minimizeAppCount = 0;
  isScreenPrivacyEnabled = false;
  private screenPrivacyCallHistory: boolean[] = [];

  addBackButtonListener(listener: BackButtonListener): () => void {
    this.listeners.add(listener);
    let isRemoved = false;
    return () => {
      if (isRemoved) {
        return;
      }
      isRemoved = true;
      this.listeners.delete(listener);
    };
  }

  addAppStateChangeListener(listener: AppStateChangeListener): () => void {
    this.appStateChangeListeners.add(listener);
    let isRemoved = false;
    return () => {
      if (isRemoved) {
        return;
      }
      isRemoved = true;
      this.appStateChangeListeners.delete(listener);
    };
  }

  async minimizeApp(): Promise<void> {
    this.minimizeAppCalled = true;
    this.minimizeAppCount += 1;
  }

  async setScreenPrivacyEnabled(enabled: boolean): Promise<void> {
    this.isScreenPrivacyEnabled = enabled;
    this.screenPrivacyCallHistory.push(enabled);
  }

  getScreenPrivacyCallHistory(): readonly boolean[] {
    return [...this.screenPrivacyCallHistory];
  }

  getMinimizeAppCallCount(): number {
    return this.minimizeAppCount;
  }

  async triggerBackButton(canGoBack = false): Promise<void> {
    const event: BackButtonEvent = { canGoBack };
    for (const listener of Array.from(this.listeners)) {
      await listener(event);
    }
  }

  async emitAppStateChange(isActive: boolean): Promise<void> {
    const event: AppStateChangeEvent = { isActive };
    for (const listener of Array.from(this.appStateChangeListeners)) {
      await listener(event);
    }
  }

  reset(): void {
    this.listeners.clear();
    this.appStateChangeListeners.clear();
    this.minimizeAppCalled = false;
    this.minimizeAppCount = 0;
    this.isScreenPrivacyEnabled = false;
    this.screenPrivacyCallHistory = [];
  }
}
