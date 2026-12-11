import type { VolumeKeyBridge, VolumeKeyEventHandler } from "./types";

export class CapacitorVolumeKeyBridge implements VolumeKeyBridge {
  async setCaptureEnabled(_enabled: boolean): Promise<void> {
    throw new Error("Not implemented");
  }

  addListener(_handler: VolumeKeyEventHandler): () => void {
    throw new Error("Not implemented");
  }
}
