import type { ReactNode, RefObject } from "react";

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
  onReturnToEntrance,
}: LibraryBreadcrumbBarProps): ReactNode {
  const currentLabel =
    mode === "wing"
      ? `${wingIcon ?? "📚"} ${wingName ?? ""}`.trim()
      : "🔍 全館絞り込み";

  return (
    <nav
      aria-label="書庫ナビゲーション"
      data-testid="library-breadcrumb-bar"
      className="flex items-center gap-1.5 overflow-x-auto whitespace-nowrap border-b border-slate-800/80 bg-slate-950/70 px-4 py-2 text-xs backdrop-blur-sm sm:px-6"
    >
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
      <span
        aria-current="page"
        className="min-w-0 truncate font-semibold text-slate-100"
      >
        {currentLabel}
      </span>
    </nav>
  );
}
