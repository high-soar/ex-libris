import type { MouseEvent, ReactNode, SyntheticEvent } from "react";
import { MIN_ZOOM, formatZoomLabel } from "../../webgl/cameraTransform";

export interface ReaderZoomResetPillProps {
  readonly zoom: number;
  readonly isHudOpen: boolean;
  readonly onResetZoom: () => void;
}

const PILL_TOP_HUD_CLOSED = "calc(0.75rem + env(safe-area-inset-top, 0px))";
const PILL_TOP_HUD_OPEN = "calc(4.5rem + env(safe-area-inset-top, 0px))";

const PILL_BUTTON_CLASS =
  "absolute left-1/2 z-20 inline-flex -translate-x-1/2 items-center gap-1.5 whitespace-nowrap rounded-full border border-slate-700/80 bg-slate-900/85 px-3 py-1 text-xs font-medium text-slate-100 shadow-lg backdrop-blur-sm transition-colors hover:bg-slate-800/90 touch-manipulation";

function stopEventPropagation(event: SyntheticEvent<HTMLElement>): void {
  event.stopPropagation();
}

export function ReaderZoomResetPill({
  zoom,
  isHudOpen,
  onResetZoom,
}: ReaderZoomResetPillProps): ReactNode {
  if (!Number.isFinite(zoom) || zoom <= MIN_ZOOM) {
    return null;
  }

  const handleClick = (event: MouseEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    onResetZoom();
  };

  return (
    <button
      type="button"
      data-testid="reader-zoom-reset-pill"
      data-zoom={zoom.toFixed(2)}
      data-hud-offset={String(isHudOpen)}
      aria-label="等倍表示に戻す"
      onPointerDown={stopEventPropagation}
      onPointerMove={stopEventPropagation}
      onPointerUp={stopEventPropagation}
      onPointerCancel={stopEventPropagation}
      onWheel={stopEventPropagation}
      onClick={handleClick}
      style={{
        top: isHudOpen ? PILL_TOP_HUD_OPEN : PILL_TOP_HUD_CLOSED,
      }}
      className={PILL_BUTTON_CLASS}
    >
      <span className="font-mono font-semibold tabular-nums">
        {formatZoomLabel(zoom)}
      </span>
      <span className="text-slate-300">等倍</span>
    </button>
  );
}
