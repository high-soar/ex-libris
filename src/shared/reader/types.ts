import type { ReaderSettings } from "../../webgl/types";

export type TapZonePreset =
  "standard" | "right-handed" | "left-handed" | "custom";

export type TapZoneCellAction =
  | "next"
  | "prev"
  | "toggle-hud"
  | "toggle-temp-spread"
  | "next-volume"
  | "prev-volume"
  | "none";

export type TapZoneGrid = readonly [
  TapZoneCellAction,
  TapZoneCellAction,
  TapZoneCellAction,
  TapZoneCellAction,
  TapZoneCellAction,
  TapZoneCellAction,
  TapZoneCellAction,
  TapZoneCellAction,
  TapZoneCellAction,
];

export type VolumeKeyPagingMode = "off" | "standard" | "inverted";

export interface ReaderInputSettings {
  readonly tapPreset: TapZonePreset;
  readonly customTapGrid: TapZoneGrid;
  readonly volumeKeyPagingMode: VolumeKeyPagingMode;
}

export interface ReaderDefaultSettingsBundle {
  readonly settings: ReaderSettings;
  readonly input: ReaderInputSettings;
}
