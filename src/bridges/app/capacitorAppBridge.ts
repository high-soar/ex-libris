import { App } from "@capacitor/app";
import { Capacitor, registerPlugin } from "@capacitor/core";
import type {
  AppBridge,
  AppStateChangeListener,
  BackButtonListener,
} from "./types";

interface ScreenPrivacyPluginApi {
  setEnabled(options: { readonly enabled: boolean }): Promise<void>;
}

const ScreenPrivacyPlugin = registerPlugin<ScreenPrivacyPluginApi>(
  "ScreenPrivacyPlugin",
);

export class CapacitorAppBridge implements AppBridge {
  addBackButtonListener(listener: BackButtonListener): () => void {
    let isRemoved = false;
    const handlePromise = App.addListener("backButton", (event) => {
      if (!isRemoved) {
        listener(event);
      }
    });
    void handlePromise.catch(() => {});

    return () => {
      if (isRemoved) {
        return;
      }
      isRemoved = true;
      void handlePromise
        .then((handle) => {
          void handle.remove().catch(() => {});
        })
        .catch(() => {});
    };
  }

  addAppStateChangeListener(listener: AppStateChangeListener): () => void {
    let isRemoved = false;
    const handlePromise = App.addListener("appStateChange", (event) => {
      if (!isRemoved) {
        listener({ isActive: event.isActive });
      }
    });
    void handlePromise.catch(() => {});

    return () => {
      if (isRemoved) {
        return;
      }
      isRemoved = true;
      void handlePromise
        .then((handle) => {
          void handle.remove().catch(() => {});
        })
        .catch(() => {});
    };
  }

  async minimizeApp(): Promise<void> {
    await App.minimizeApp();
  }

  async setScreenPrivacyEnabled(enabled: boolean): Promise<void> {
    if (!Capacitor.isNativePlatform()) {
      return;
    }
    await ScreenPrivacyPlugin.setEnabled({ enabled });
  }
}
