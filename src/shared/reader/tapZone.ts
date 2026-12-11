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

const STANDARD_RTL_TAP_GRID: TapZoneGrid = [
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

const STANDARD_LTR_TAP_GRID: TapZoneGrid = [
  "prev",
  "toggle-hud",
  "next",
  "prev",
  "toggle-hud",
  "next",
  "prev",
  "toggle-temp-spread",
  "next",
];

const RIGHT_HANDED_TAP_GRID: TapZoneGrid = [
  "prev",
  "toggle-temp-spread",
  "next",
  "prev",
  "toggle-hud",
  "next",
  "prev",
  "next",
  "next",
];

const LEFT_HANDED_TAP_GRID: TapZoneGrid = [
  "next",
  "toggle-temp-spread",
  "prev",
  "next",
  "toggle-hud",
  "prev",
  "next",
  "next",
  "prev",
];

const TAP_ZONE_CELL_ACTION_SET = new Set<unknown>(TAP_ZONE_CELL_ACTION_ORDER);
const TAP_ZONE_PRESET_SET = new Set<unknown>([
  "standard",
  "right-handed",
  "left-handed",
  "custom",
]);
const VOLUME_KEY_PAGING_MODE_SET = new Set<unknown>([
  "off",
  "standard",
  "inverted",
]);

const TAP_ZONE_CELL_LABELS: Record<TapZoneCellAction, string> = {
  next: "次へ",
  prev: "前へ",
  "toggle-hud": "HUD開閉",
  "toggle-temp-spread": "一時見開き",
  none: "無操作",
};

const TAP_ZONE_PRESET_LABELS: Record<TapZonePreset, string> = {
  standard: "標準",
  "right-handed": "右手片手",
  "left-handed": "左手片手",
  custom: "カスタム",
};

const VOLUME_KEY_PAGING_MODE_LABELS: Record<VolumeKeyPagingMode, string> = {
  off: "OFF",
  standard: "標準（音量-で次 / 音量+で前）",
  inverted: "反転（音量+で次 / 音量-で前）",
};

function hasOwn(obj: object, key: string | number): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

function readOwnProperty(obj: Record<string, unknown>, key: string): unknown {
  return hasOwn(obj, key) ? obj[key] : undefined;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isValidTapZoneCellAction(value: unknown): value is TapZoneCellAction {
  return TAP_ZONE_CELL_ACTION_SET.has(value);
}

function isValidTapZonePreset(value: unknown): value is TapZonePreset {
  return TAP_ZONE_PRESET_SET.has(value);
}

function isValidVolumeKeyPagingMode(
  value: unknown,
): value is VolumeKeyPagingMode {
  return VOLUME_KEY_PAGING_MODE_SET.has(value);
}

function cloneMutableTapZoneGrid(
  grid: TapZoneGrid,
): [
  TapZoneCellAction,
  TapZoneCellAction,
  TapZoneCellAction,
  TapZoneCellAction,
  TapZoneCellAction,
  TapZoneCellAction,
  TapZoneCellAction,
  TapZoneCellAction,
  TapZoneCellAction,
] {
  return [
    grid[0],
    grid[1],
    grid[2],
    grid[3],
    grid[4],
    grid[5],
    grid[6],
    grid[7],
    grid[8],
  ];
}

export function resolvePresetTapGrid(
  preset: TapZonePreset,
  readingDirection: ReadingDirection,
  customTapGrid?: TapZoneGrid,
): TapZoneGrid {
  switch (preset) {
    case "standard":
      return cloneMutableTapZoneGrid(
        readingDirection === "rtl"
          ? STANDARD_RTL_TAP_GRID
          : STANDARD_LTR_TAP_GRID,
      );
    case "right-handed":
      return cloneMutableTapZoneGrid(RIGHT_HANDED_TAP_GRID);
    case "left-handed":
      return cloneMutableTapZoneGrid(LEFT_HANDED_TAP_GRID);
    case "custom":
      return normalizeTapZoneGrid(customTapGrid);
  }
}

export function ensureHudToggleInTapGrid(grid: TapZoneGrid): TapZoneGrid {
  const next = cloneMutableTapZoneGrid(grid);
  if (!next.includes("toggle-hud")) {
    next[4] = "toggle-hud";
  }
  return next;
}

export function normalizeTapZoneGrid(raw: unknown): TapZoneGrid {
  if (!Array.isArray(raw)) {
    return cloneMutableTapZoneGrid(DEFAULT_CUSTOM_TAP_GRID);
  }
  const cells = cloneMutableTapZoneGrid(DEFAULT_CUSTOM_TAP_GRID);
  for (let i = 0; i < 9; i += 1) {
    if (hasOwn(raw, i) && isValidTapZoneCellAction(raw[i])) {
      cells[i] = raw[i];
    }
  }
  return ensureHudToggleInTapGrid(cells);
}

export function normalizeReaderInputSettings(
  raw: unknown,
): ReaderInputSettings {
  if (!isPlainObject(raw)) {
    return {
      tapPreset: DEFAULT_READER_INPUT_SETTINGS.tapPreset,
      customTapGrid: cloneMutableTapZoneGrid(DEFAULT_CUSTOM_TAP_GRID),
      volumeKeyPagingMode: DEFAULT_READER_INPUT_SETTINGS.volumeKeyPagingMode,
    };
  }
  const rawTapPreset = readOwnProperty(raw, "tapPreset");
  const rawCustomTapGrid = readOwnProperty(raw, "customTapGrid");
  const rawVolumeKeyPagingMode = readOwnProperty(raw, "volumeKeyPagingMode");

  return {
    tapPreset: isValidTapZonePreset(rawTapPreset)
      ? rawTapPreset
      : DEFAULT_READER_INPUT_SETTINGS.tapPreset,
    customTapGrid: normalizeTapZoneGrid(rawCustomTapGrid),
    volumeKeyPagingMode: isValidVolumeKeyPagingMode(rawVolumeKeyPagingMode)
      ? rawVolumeKeyPagingMode
      : DEFAULT_READER_INPUT_SETTINGS.volumeKeyPagingMode,
  };
}

export function areTapZoneGridsEqual(a: TapZoneGrid, b: TapZoneGrid): boolean {
  for (let i = 0; i < 9; i += 1) {
    if (a[i] !== b[i]) {
      return false;
    }
  }
  return true;
}

export function areReaderInputSettingsEqual(
  a: ReaderInputSettings,
  b: ReaderInputSettings,
): boolean {
  return (
    a.tapPreset === b.tapPreset &&
    a.volumeKeyPagingMode === b.volumeKeyPagingMode &&
    areTapZoneGridsEqual(a.customTapGrid, b.customTapGrid)
  );
}

export function cycleTapZoneCellAction(
  grid: TapZoneGrid,
  cellIndex: number,
): CycleTapZoneCellResult {
  const normalized = ensureHudToggleInTapGrid(normalizeTapZoneGrid(grid));
  if (!Number.isInteger(cellIndex) || cellIndex < 0 || cellIndex >= 9) {
    return {
      grid: normalized,
      blockedByHudGuard: false,
    };
  }

  const currentAction = normalized[cellIndex];
  if (currentAction === "toggle-hud") {
    let hudCount = 0;
    for (const action of normalized) {
      if (action === "toggle-hud") {
        hudCount += 1;
      }
    }
    if (hudCount <= 1) {
      return {
        grid: normalized,
        blockedByHudGuard: true,
      };
    }
  }

  const currentOrderIndex = TAP_ZONE_CELL_ACTION_ORDER.indexOf(currentAction);
  const nextAction =
    TAP_ZONE_CELL_ACTION_ORDER[
      (currentOrderIndex + 1) % TAP_ZONE_CELL_ACTION_ORDER.length
    ];
  const nextGrid = cloneMutableTapZoneGrid(normalized);
  nextGrid[cellIndex] = nextAction;
  return {
    grid: nextGrid,
    blockedByHudGuard: false,
  };
}

export function resolveTapZoneCellIndex(
  xRatio: number,
  yRatio: number,
): number {
  if (!Number.isFinite(xRatio) || !Number.isFinite(yRatio)) {
    return 4;
  }
  const col =
    xRatio < TAP_ZONE_BOUNDARY_LOW
      ? 0
      : xRatio > TAP_ZONE_BOUNDARY_HIGH
        ? 2
        : 1;
  const row =
    yRatio < TAP_ZONE_BOUNDARY_LOW
      ? 0
      : yRatio > TAP_ZONE_BOUNDARY_HIGH
        ? 2
        : 1;
  return row * 3 + col;
}

export function resolveTapZoneActionFromNormalizedPoint(
  xRatio: number,
  yRatio: number,
  options: ResolveTapZoneActionOptions,
): TapZoneCellAction {
  const cellIndex = resolveTapZoneCellIndex(xRatio, yRatio);
  const grid = resolvePresetTapGrid(
    options.input.tapPreset,
    options.readingDirection,
    options.input.customTapGrid,
  );
  const action = grid[cellIndex];
  if (
    action === "toggle-temp-spread" &&
    options.effectiveSpreadMode !== "single"
  ) {
    return "toggle-hud";
  }
  return action;
}

export function formatTapZoneCellLabel(action: TapZoneCellAction): string {
  return TAP_ZONE_CELL_LABELS[action];
}

export function formatTapZonePresetLabel(preset: TapZonePreset): string {
  return TAP_ZONE_PRESET_LABELS[preset];
}

export function formatVolumeKeyPagingModeLabel(
  mode: VolumeKeyPagingMode,
): string {
  return VOLUME_KEY_PAGING_MODE_LABELS[mode];
}
