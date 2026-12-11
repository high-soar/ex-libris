import {
  Capacitor,
  type PluginListenerHandle,
  registerPlugin,
} from "@capacitor/core";
import type {
  VolumeKeyBridge,
  VolumeKeyDirection,
  VolumeKeyEventHandler,
} from "./types";

interface VolumeKeyPressedEvent {
  readonly direction?: unknown;
}

interface VolumeKeyPluginApi {
  setCaptureEnabled(options: { readonly enabled: boolean }): Promise<void>;
  addListener(
    eventName: "volumeKeyPressed",
    listenerFunc: (event: VolumeKeyPressedEvent) => void,
  ): Promise<PluginListenerHandle>;
}

const VolumeKeyPlugin = registerPlugin<VolumeKeyPluginApi>("VolumeKeyPlugin");

function parseVolumeKeyDirection(event: unknown): VolumeKeyDirection | null {
  if (typeof event !== "object" || event === null) {
    return null;
  }
  const direction = (event as VolumeKeyPressedEvent).direction;
  if (direction === "up" || direction === "down") {
    return direction;
  }
  return null;
}

export class CapacitorVolumeKeyBridge implements VolumeKeyBridge {
  async setCaptureEnabled(enabled: boolean): Promise<void> {
    if (!Capacitor.isNativePlatform()) {
      return;
    }
    await VolumeKeyPlugin.setCaptureEnabled({ enabled });
  }

  addListener(handler: VolumeKeyEventHandler): () => void {
    if (!Capacitor.isNativePlatform()) {
      return () => {};
    }

    let isRemoved = false;
    const handlePromise = VolumeKeyPlugin.addListener(
      "volumeKeyPressed",
      (event) => {
        if (isRemoved) {
          return;
        }
        const direction = parseVolumeKeyDirection(event);
        if (direction !== null) {
          handler(direction);
        }
      },
    );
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
}
