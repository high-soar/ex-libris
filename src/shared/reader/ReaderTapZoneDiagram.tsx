import type { ReactNode } from "react";
import type { ReadingDirection } from "../../webgl/types";
import {
  DEFAULT_CUSTOM_TAP_GRID,
  formatTapZoneCellLabel,
  formatTapZonePresetLabel,
  resolvePresetTapGrid,
} from "./tapZone";
import type { TapZoneCellAction, TapZoneGrid, TapZonePreset } from "./types";

export interface ReaderTapZoneDiagramProps {
  readonly readingDirection: ReadingDirection;
  readonly tapPreset?: TapZonePreset;
  readonly customTapGrid?: TapZoneGrid;
  readonly showTempSpreadHint?: boolean;
  readonly interactive?: boolean;
  readonly disabled?: boolean;
  readonly hudGuardMessage?: string | null;
  readonly onTapCell?: (cellIndex: number) => void;
}

const CELL_TONE_CLASS: Record<TapZoneCellAction, string> = {
  next: "bg-indigo-500/20 text-indigo-200",
  prev: "bg-slate-800/60 text-slate-200",
  "toggle-hud": "bg-slate-900/70 text-slate-100",
  "toggle-temp-spread": "bg-amber-500/15 text-amber-200",
  "next-volume": "bg-emerald-500/20 text-emerald-200",
  "prev-volume": "bg-sky-500/20 text-sky-200",
  none: "bg-slate-950/90 text-slate-500",
};

const BASE_CELL_CLASS =
  "flex min-w-0 min-h-0 flex-col items-center justify-center px-1 py-1";

function resolveTapZoneDisplayAction(
  rawAction: TapZoneCellAction,
  showTempSpreadHint: boolean,
): TapZoneCellAction {
  return !showTempSpreadHint && rawAction === "toggle-temp-spread"
    ? "toggle-hud"
    : rawAction;
}

function resolveTapZoneCellBorderClass(cellIndex: number): string {
  const col = cellIndex % 3;
  const row = Math.floor(cellIndex / 3);
  return `${col < 2 ? "border-r " : ""}${row < 2 ? "border-b " : ""}border-slate-700/80`;
}

function TapZoneCell({
  cellIndex,
  displayAction,
  interactive,
  disabled,
  onTapCell,
}: {
  readonly cellIndex: number;
  readonly displayAction: TapZoneCellAction;
  readonly interactive: boolean;
  readonly disabled: boolean;
  readonly onTapCell?: (cellIndex: number) => void;
}): ReactNode {
  const label = formatTapZoneCellLabel(displayAction);
  const toneClass = CELL_TONE_CLASS[displayAction];
  const borderClass = resolveTapZoneCellBorderClass(cellIndex);
  const cellContent = (
    <span className="text-[11px] font-semibold leading-tight break-words sm:text-xs">
      {label}
    </span>
  );

  if (interactive) {
    return (
      <button
        type="button"
        data-testid={`tap-zone-cell-${cellIndex}`}
        data-cell-action={displayAction}
        disabled={disabled}
        aria-label={`セル${cellIndex + 1}: ${label}`}
        onClick={() => onTapCell?.(cellIndex)}
        className={`${BASE_CELL_CLASS} touch-manipulation transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-indigo-400 disabled:cursor-not-allowed disabled:opacity-50 ${borderClass} ${toneClass}${!disabled ? " hover:brightness-125" : ""}`}
      >
        {cellContent}
      </button>
    );
  }

  return (
    <div
      data-testid={`tap-zone-cell-${cellIndex}`}
      data-cell-action={displayAction}
      className={`${BASE_CELL_CLASS} ${borderClass} ${toneClass}`}
    >
      {cellContent}
    </div>
  );
}

export function ReaderTapZoneDiagram({
  readingDirection,
  tapPreset = "standard",
  customTapGrid = DEFAULT_CUSTOM_TAP_GRID,
  showTempSpreadHint = true,
  interactive = false,
  disabled = false,
  hudGuardMessage = null,
  onTapCell,
}: ReaderTapZoneDiagramProps): ReactNode {
  const grid = resolvePresetTapGrid(tapPreset, readingDirection, customTapGrid);
  const directionBadge =
    readingDirection === "rtl" ? "右開き (RTL)" : "左開き (LTR)";
  const presetLabel = formatTapZonePresetLabel(tapPreset);
  const hasHudGuardNotice =
    hudGuardMessage !== null && hudGuardMessage.length > 0;

  return (
    <div
      data-testid="reader-tap-zone-diagram"
      data-tap-preset={tapPreset}
      data-reading-direction={readingDirection}
      data-interactive={interactive ? "true" : "false"}
      className="rounded-xl border border-slate-800 bg-slate-900/70 p-3 text-slate-200"
    >
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-300">
        <span className="font-semibold text-slate-100">
          {interactive
            ? "タップ操作領域（セルをタップして変更）"
            : "タップ操作領域"}
        </span>
        <div className="flex shrink-0 items-center gap-1.5">
          <span className="rounded-md border border-slate-700 bg-slate-800 px-2 py-0.5 font-medium text-slate-200">
            {presetLabel}
          </span>
          <span className="rounded-md border border-slate-700 bg-slate-800 px-2 py-0.5 font-medium text-indigo-300">
            {directionBadge}
          </span>
        </div>
      </div>

      <div className="grid h-44 grid-cols-[30%_40%_30%] grid-rows-[30%_40%_30%] overflow-hidden rounded-lg border border-slate-700/80 bg-slate-950/80 text-center">
        {grid.map((rawAction, cellIndex) => (
          <TapZoneCell
            key={cellIndex}
            cellIndex={cellIndex}
            displayAction={resolveTapZoneDisplayAction(
              rawAction,
              showTempSpreadHint,
            )}
            interactive={interactive}
            disabled={disabled}
            onTapCell={onTapCell}
          />
        ))}
      </div>

      {hasHudGuardNotice && (
        <p
          data-testid="tap-zone-hud-guard-notice"
          role="status"
          className="mt-2 rounded-lg border border-amber-500/40 bg-amber-950/40 px-2.5 py-1.5 text-[11px] font-medium text-amber-200"
        >
          {hudGuardMessage}
        </p>
      )}

      {showTempSpreadHint && (
        <p className="mt-2 text-[11px] leading-relaxed text-slate-400">
          ※ 「一時見開き」は単ページ表示時のみ有効です（見開き時はHUD開閉）
        </p>
      )}
    </div>
  );
}
