import type {
  VolumeKeyBridge,
  VolumeKeyDirection,
  VolumeKeyEventHandler,
} from "./types";

export class MockVolumeKeyBridge implements VolumeKeyBridge {
  private captureEnabled = false;
  private recordedCaptureEnabledCalls: boolean[] = [];
  private readonly listeners = new Set<VolumeKeyEventHandler>();

  isCaptureEnabled(): boolean {
    return this.captureEnabled;
  }

  get captureEnabledCalls(): readonly boolean[] {
    return this.recordedCaptureEnabledCalls;
  }

  async setCaptureEnabled(enabled: boolean): Promise<void> {
    this.captureEnabled = enabled;
    this.recordedCaptureEnabledCalls.push(enabled);
  }

  addListener(handler: VolumeKeyEventHandler): () => void {
    this.listeners.add(handler);
    let isRemoved = false;
    return () => {
      if (isRemoved) {
        return;
      }
      isRemoved = true;
      this.listeners.delete(handler);
    };
  }

  emitVolumeKey(direction: VolumeKeyDirection): boolean {
    if (!this.captureEnabled) {
      return false;
    }
    for (const listener of [...this.listeners]) {
      listener(direction);
    }
    return true;
  }

  reset(): void {
    this.captureEnabled = false;
    this.recordedCaptureEnabledCalls = [];
    this.listeners.clear();
  }
}
