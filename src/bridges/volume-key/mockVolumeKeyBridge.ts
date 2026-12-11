import type {
  VolumeKeyBridge,
  VolumeKeyDirection,
  VolumeKeyEventHandler,
} from "./types";

export class MockVolumeKeyBridge implements VolumeKeyBridge {
  isCaptureEnabled(): boolean {
    throw new Error("Not implemented");
  }

  get captureEnabledCalls(): readonly boolean[] {
    throw new Error("Not implemented");
  }

  async setCaptureEnabled(_enabled: boolean): Promise<void> {
    throw new Error("Not implemented");
  }

  addListener(_handler: VolumeKeyEventHandler): () => void {
    throw new Error("Not implemented");
  }

  emitVolumeKey(_direction: VolumeKeyDirection): boolean {
    throw new Error("Not implemented");
  }

  reset(): void {
    throw new Error("Not implemented");
  }
}
