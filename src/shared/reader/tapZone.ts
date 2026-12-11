import type { EffectiveSpreadMode, ReadingDirection } from "../../webgl/types";
import type {
  ReaderInputSettings,
  TapZoneCellAction,
  TapZoneGrid,
  TapZonePreset,
  VolumeKeyPagingMode,
} from "./types";

export const TAP_ZONE_BOUNDARY_LOW = 0.3;
export const TAP_ZONE_BOUNDARY_HIGH = 0.7;
export const TAP_ZONE_CELL_ACTION_ORDER = [
  "next",
  "prev",
  "toggle-hud",
  "toggle-temp-spread",
  "none",
] as const;

export const DEFAULT_CUSTOM_TAP_GRID: TapZoneGrid = [
  "next",
  "toggle-hud",
  "prev",
  "next",
  "toggle-hud",
  "prev",
  "next",
  "toggle-temp-spread",
  "prev",
];

export const DEFAULT_READER_INPUT_SETTINGS: ReaderInputSettings = {
  tapPreset: "standard",
  customTapGrid: DEFAULT_CUSTOM_TAP_GRID,
  volumeKeyPagingMode: "off",
};

export interface CycleTapZoneCellResult {
  readonly grid: TapZoneGrid;
  readonly blockedByHudGuard: boolean;
}

export interface ResolveTapZoneActionOptions {
  readonly readingDirection: ReadingDirection;
  readonly effectiveSpreadMode: EffectiveSpreadMode;
  readonly input: ReaderInputSettings;
}

export function resolvePresetTapGrid(
  _preset: TapZonePreset,
  _readingDirection: ReadingDirection,
  _customTapGrid?: TapZoneGrid,
): TapZoneGrid {
  throw new Error("Not implemented");
}

export function ensureHudToggleInTapGrid(_grid: TapZoneGrid): TapZoneGrid {
  throw new Error("Not implemented");
}

export function normalizeTapZoneGrid(_raw: unknown): TapZoneGrid {
  throw new Error("Not implemented");
}

export function normalizeReaderInputSettings(
  _raw: unknown,
): ReaderInputSettings {
  throw new Error("Not implemented");
}

export function areTapZoneGridsEqual(
  _a: TapZoneGrid,
  _b: TapZoneGrid,
): boolean {
  throw new Error("Not implemented");
}

export function areReaderInputSettingsEqual(
  _a: ReaderInputSettings,
  _b: ReaderInputSettings,
): boolean {
  throw new Error("Not implemented");
}

export function cycleTapZoneCellAction(
  _grid: TapZoneGrid,
  _cellIndex: number,
): CycleTapZoneCellResult {
  throw new Error("Not implemented");
}

export function resolveTapZoneCellIndex(
  _xRatio: number,
  _yRatio: number,
): number {
  throw new Error("Not implemented");
}

export function resolveTapZoneActionFromNormalizedPoint(
  _xRatio: number,
  _yRatio: number,
  _options: ResolveTapZoneActionOptions,
): TapZoneCellAction {
  throw new Error("Not implemented");
}

export function formatTapZoneCellLabel(_action: TapZoneCellAction): string {
  throw new Error("Not implemented");
}

export function formatTapZonePresetLabel(_preset: TapZonePreset): string {
  throw new Error("Not implemented");
}

export function formatVolumeKeyPagingModeLabel(
  _mode: VolumeKeyPagingMode,
): string {
  throw new Error("Not implemented");
}
