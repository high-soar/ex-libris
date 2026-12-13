import type { ReactNode, SyntheticEvent } from "react";

export interface ReaderNextVolumeBarProps {
  readonly isVisible: boolean;
  readonly nextVolumeLabel: string | null;
  readonly disabled?: boolean;
  readonly onNavigateNextVolume: () => void;
  readonly onDismiss: () => void;
}

function stopEventPropagation(event: SyntheticEvent<HTMLElement>): void {
  event.stopPropagation();
}

const STOP_SURFACE_PROPAGATION_HANDLERS = {
  onClick: stopEventPropagation,
  onPointerDown: stopEventPropagation,
  onPointerMove: stopEventPropagation,
  onPointerUp: stopEventPropagation,
  onPointerCancel: stopEventPropagation,
  onWheel: stopEventPropagation,
} as const;

export function ReaderNextVolumeBar({
  isVisible,
  nextVolumeLabel,
  disabled = false,
  onNavigateNextVolume,
  onDismiss,
}: ReaderNextVolumeBarProps): ReactNode {
  if (!isVisible || nextVolumeLabel === null) {
    return null;
  }

  const ctaLabel = `次の巻へ：${nextVolumeLabel}`;

  return (
    <div
      data-testid="reader-next-volume-bar"
      {...STOP_SURFACE_PROPAGATION_HANDLERS}
      style={{
        paddingBottom: "calc(1rem + env(safe-area-inset-bottom, 0px))",
      }}
      className="absolute bottom-0 left-1/2 z-20 flex w-max max-w-[calc(100%-2rem)] -translate-x-1/2 items-center"
    >
      <div className="flex min-w-0 max-w-full items-center gap-1.5 rounded-full border border-slate-700/85 bg-slate-900/95 p-1.5 shadow-2xl backdrop-blur-md">
        <button
          type="button"
          data-testid="reader-next-volume-cta"
          title={ctaLabel}
          disabled={disabled}
          onClick={onNavigateNextVolume}
          className="min-w-0 truncate touch-manipulation rounded-full bg-indigo-500 px-4 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-indigo-400 disabled:cursor-not-allowed disabled:opacity-40 sm:text-sm"
        >
          {ctaLabel}
        </button>
        <button
          type="button"
          data-testid="reader-next-volume-dismiss"
          aria-label="次の巻バーを閉じる"
          disabled={disabled}
          onClick={onDismiss}
          className="shrink-0 touch-manipulation rounded-full border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs font-semibold text-slate-200 transition-colors hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-40 sm:text-sm"
        >
          ×
        </button>
      </div>
    </div>
  );
}
