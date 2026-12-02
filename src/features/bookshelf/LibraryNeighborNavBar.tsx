import type { ReactNode } from "react";

export interface LibraryNeighborNavBarProps {
  readonly prevTitle: string | null;
  readonly nextTitle: string | null;
  readonly onStepPrev: () => void;
  readonly onStepNext: () => void;
}

export function LibraryNeighborNavBar({
  prevTitle,
  nextTitle,
  onStepPrev,
  onStepNext,
}: LibraryNeighborNavBarProps): ReactNode {
  return (
    <div
      data-testid="library-neighbor-nav"
      className="neighbor-nav shrink-0 px-3 py-1.5 sm:px-6"
    >
      <div className="mx-auto grid max-w-6xl grid-cols-[1fr_auto_1fr] items-center gap-2 text-xs">
        <button
          type="button"
          data-testid="neighbor-nav-prev"
          disabled={prevTitle === null}
          aria-label={
            prevTitle !== null ? `前の書架「${prevTitle}」へ` : "左端の書架です"
          }
          onClick={onStepPrev}
          className="flex min-w-0 touch-manipulation items-center gap-1.5 rounded px-2 py-1 text-left text-slate-300 transition-colors hover:bg-slate-800/60 hover:text-amber-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#d9a05b]/70 disabled:cursor-not-allowed disabled:text-slate-600 disabled:hover:bg-transparent disabled:hover:text-slate-600"
        >
          {prevTitle !== null ? (
            <>
              <span aria-hidden="true" className="shrink-0 text-amber-300/90">
                ‹
              </span>
              <span className="truncate font-medium">{prevTitle}</span>
            </>
          ) : (
            <span className="truncate font-mono text-[11px]">— 左端 —</span>
          )}
        </button>

        <span
          aria-hidden="true"
          className="h-3.5 w-px shrink-0 bg-[#d9a05b]/25"
        />

        <button
          type="button"
          data-testid="neighbor-nav-next"
          disabled={nextTitle === null}
          aria-label={
            nextTitle !== null ? `次の書架「${nextTitle}」へ` : "右端の書架です"
          }
          onClick={onStepNext}
          className="flex min-w-0 touch-manipulation items-center justify-end gap-1.5 rounded px-2 py-1 text-right text-slate-300 transition-colors hover:bg-slate-800/60 hover:text-amber-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#d9a05b]/70 disabled:cursor-not-allowed disabled:text-slate-600 disabled:hover:bg-transparent disabled:hover:text-slate-600"
        >
          {nextTitle !== null ? (
            <>
              <span className="truncate font-medium">{nextTitle}</span>
              <span aria-hidden="true" className="shrink-0 text-amber-300/90">
                ›
              </span>
            </>
          ) : (
            <span className="truncate font-mono text-[11px]">— 右端 —</span>
          )}
        </button>
      </div>
    </div>
  );
}
