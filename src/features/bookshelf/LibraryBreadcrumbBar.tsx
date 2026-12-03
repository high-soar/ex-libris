import type { ReactNode, RefObject } from "react";

export interface BreadcrumbScrollOverflowState {
  readonly hasLeftOverflow: boolean;
  readonly hasRightOverflow: boolean;
}

export function computeBreadcrumbScrollOverflow(_metrics: {
  readonly scrollLeft: number;
  readonly clientWidth: number;
  readonly scrollWidth: number;
}): BreadcrumbScrollOverflowState {
  void _metrics;
  return {
    hasLeftOverflow: false,
    hasRightOverflow: false,
  };
}

export interface LibraryBreadcrumbBarProps {
  readonly mode: "wing" | "all-filtered";
  readonly wingIcon?: string;
  readonly wingName?: string;
  readonly activeL1Title?: string;
  readonly activeL2Title?: string;
  readonly onReturnToEntrance: () => void;
  readonly onRiseToWingRoot?: () => void;
  readonly onRiseToL1?: () => void;
  readonly upLevelButtonRef?: RefObject<HTMLButtonElement | null>;
}

export function LibraryBreadcrumbBar({
  mode,
  wingIcon,
  wingName,
  activeL1Title,
  activeL2Title,
  onReturnToEntrance,
  onRiseToWingRoot,
  onRiseToL1,
  upLevelButtonRef,
}: LibraryBreadcrumbBarProps): ReactNode {
  const wingLabel = `${wingIcon ?? "📚"} ${wingName ?? ""}`.trim();
  const isWingL2 =
    mode === "wing" &&
    activeL1Title !== undefined &&
    activeL2Title !== undefined;
  const isWingL1 =
    mode === "wing" &&
    activeL1Title !== undefined &&
    activeL2Title === undefined;

  return (
    <nav
      aria-label="書庫ナビゲーション"
      data-testid="library-breadcrumb-bar"
      className="flex items-center justify-between gap-2 border-b border-slate-800/80 bg-slate-950/70 px-4 py-2 text-xs backdrop-blur-sm sm:px-6"
    >
      <div className="flex min-w-0 items-center gap-1.5 overflow-x-auto whitespace-nowrap">
        <button
          type="button"
          data-testid="breadcrumb-entrance-button"
          onClick={onReturnToEntrance}
          className="shrink-0 touch-manipulation rounded-md border border-[#d9a05b]/35 bg-[#d9a05b]/10 px-2 py-0.5 font-medium text-amber-200 transition-colors hover:border-[#d9a05b]/70 hover:bg-[#d9a05b]/20 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#d9a05b]/70"
        >
          エントランス
        </button>
        <span aria-hidden="true" className="shrink-0 text-slate-500">
          ›
        </span>

        {mode === "all-filtered" && (
          <span
            aria-current="page"
            className="min-w-0 truncate font-semibold text-slate-100"
          >
            🔍 全館絞り込み
          </span>
        )}

        {mode === "wing" && !isWingL1 && !isWingL2 && (
          <span
            aria-current="page"
            className="min-w-0 truncate font-semibold text-slate-100"
          >
            {wingLabel}
          </span>
        )}

        {isWingL1 && (
          <>
            <span className="shrink-0 text-slate-300">{wingLabel}</span>
            <span aria-hidden="true" className="shrink-0 text-slate-500">
              ›
            </span>
            <span
              aria-current="page"
              className="min-w-0 truncate font-semibold text-slate-100"
            >
              {activeL1Title}
            </span>
          </>
        )}

        {isWingL2 && (
          <>
            <button
              type="button"
              data-testid="breadcrumb-wing-root-button"
              onClick={onRiseToWingRoot}
              className="shrink-0 touch-manipulation rounded px-1 py-0.5 text-slate-300 transition-colors hover:bg-slate-800/80 hover:text-amber-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#d9a05b]/70"
            >
              {wingLabel}
            </button>
            <span aria-hidden="true" className="shrink-0 text-slate-500">
              ›
            </span>
            <button
              type="button"
              data-testid="breadcrumb-parent-stack-button"
              onClick={onRiseToL1}
              className="shrink-0 touch-manipulation rounded px-1 py-0.5 text-slate-300 transition-colors hover:bg-slate-800/80 hover:text-amber-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#d9a05b]/70"
            >
              {activeL1Title}
            </button>
            <span aria-hidden="true" className="shrink-0 text-slate-500">
              ›
            </span>
            <span
              aria-current="page"
              className="min-w-0 truncate font-semibold text-slate-100"
            >
              {activeL2Title}
            </span>
          </>
        )}
      </div>

      {isWingL2 && (
        <button
          ref={upLevelButtonRef}
          type="button"
          data-testid="breadcrumb-up-level-button"
          onClick={onRiseToL1}
          className="brass-plaque-dark shrink-0 touch-manipulation rounded-md px-2 py-0.5 text-[11px] font-medium transition-all hover:brightness-125 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#d9a05b]/70"
        >
          ↑ 上へ
        </button>
      )}
    </nav>
  );
}
