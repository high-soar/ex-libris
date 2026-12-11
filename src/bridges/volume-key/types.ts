export type VolumeKeyDirection = "up" | "down";

export type VolumeKeyEventHandler = (direction: VolumeKeyDirection) => void;

export interface VolumeKeyBridge {
  setCaptureEnabled(enabled: boolean): Promise<void>;
  addListener(handler: VolumeKeyEventHandler): () => void;
}
