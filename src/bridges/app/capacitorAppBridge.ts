import { App } from "@capacitor/app";
import type {
  AppBridge,
  AppStateChangeListener,
  BackButtonListener,
} from "./types";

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

  async setScreenPrivacyEnabled(_enabled: boolean): Promise<void> {
    // Red phase stub
  }
}
