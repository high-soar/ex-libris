import type { ReactNode, RefObject } from "react";
import { APP_NAME, APP_VERSION } from "../../shared/constants/app";

export interface BookshelfHeaderProps {
  readonly showEntranceButton?: boolean;
  readonly onReturnToEntrance?: () => void;
  readonly onOpenSettings?: () => void;
  readonly canSync?: boolean;
  readonly isSyncing?: boolean;
  readonly onSyncDrive?: () => void;
  readonly canSearch?: boolean;
  readonly hasActiveFilter?: boolean;
  readonly onOpenSearch?: () => void;
  readonly searchButtonRef?: RefObject<HTMLButtonElement | null>;
}

function SyncSpinner(): ReactNode {
  return (
    <svg
      data-testid="header-sync-spinner"
      aria-hidden="true"
      className="h-3.5 w-3.5 animate-spin"
      viewBox="0 0 24 24"
      fill="none"
    >
      <circle
        className="opacity-25"
        cx="12"
        cy="12"
        r="10"
        stroke="currentColor"
        strokeWidth="4"
      />
      <path
        className="opacity-75"
        fill="currentColor"
        d="M4 12a8 8 0 018-8v4a4 4 0 00-4 4H4z"
      />
    </svg>
  );
}

function SearchIcon(): ReactNode {
  return (
    <svg
      aria-hidden="true"
      className="h-3.5 w-3.5"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.5-3.5" />
    </svg>
  );
}

export function BookshelfHeader({
  showEntranceButton = false,
  onReturnToEntrance,
  onOpenSettings,
  canSync = false,
  isSyncing = false,
  onSyncDrive,
  canSearch = false,
  hasActiveFilter = false,
  onOpenSearch,
  searchButtonRef,
}: BookshelfHeaderProps): ReactNode {
  const isSyncDisabled = !canSync || isSyncing;

  return (
    <header
      style={{ paddingTop: "calc(1rem + env(safe-area-inset-top, 0px))" }}
      className="flex flex-wrap items-center justify-between gap-2.5 border-b border-slate-800/80 bg-slate-950/90 px-4 py-4 backdrop-blur-sm sm:gap-4 sm:px-6"
    >
      <div className="flex items-center gap-2.5">
        <span
          aria-hidden="true"
          className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-[#f6d59e]/75 text-xs font-extrabold tracking-tight text-[#161007] shadow-sm"
          style={{
            background:
              "linear-gradient(135deg, #e7bc7c 0%, #b67d39 48%, #8f5e24 100%)",
          }}
        >
          Ex
        </span>
        <h1 className="text-lg font-bold tracking-tight text-slate-100 sm:text-xl">
          {APP_NAME}
        </h1>
        <span
          data-testid="app-version"
          className="rounded-full border border-[#d9a05b]/35 bg-[#d9a05b]/15 px-2 py-0.5 font-mono text-[11px] font-medium text-amber-200"
        >
          v{APP_VERSION}
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
        {showEntranceButton && (
          <button
            type="button"
            data-testid="header-entrance-button"
            onClick={onReturnToEntrance}
            className="inline-flex items-center gap-1 touch-manipulation rounded-lg border border-[#d9a05b]/45 bg-[#d9a05b]/15 px-2.5 py-1.5 text-xs font-semibold text-amber-200 transition-colors hover:border-[#d9a05b]/80 hover:bg-[#d9a05b]/25"
          >
            <span aria-hidden="true">⌂</span>
            <span>エントランス</span>
          </button>
        )}
        <button
          ref={searchButtonRef}
          type="button"
          data-testid="header-search-button"
          aria-label="蔵書を検索"
          disabled={!canSearch}
          onClick={onOpenSearch}
          className={`inline-flex items-center gap-1.5 touch-manipulation rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-40 sm:px-3 ${
            hasActiveFilter
              ? "border-amber-400/70 bg-amber-500/20 text-amber-200 hover:bg-amber-500/30"
              : "border-slate-700 bg-slate-900/90 text-slate-200 hover:bg-slate-800"
          }`}
        >
          <SearchIcon />
          <span>検索</span>
          {hasActiveFilter && (
            <span
              data-testid="header-search-active-indicator"
              aria-hidden="true"
              className="h-2 w-2 rounded-full bg-amber-400"
            />
          )}
        </button>
        <button
          type="button"
          data-testid="header-sync-drive-button"
          disabled={isSyncDisabled}
          onClick={onSyncDrive}
          className="inline-flex items-center gap-1.5 touch-manipulation rounded-lg border border-indigo-400/50 bg-indigo-500/20 px-2.5 py-1.5 text-xs font-semibold text-indigo-200 transition-colors hover:bg-indigo-500/30 disabled:cursor-not-allowed disabled:opacity-40 sm:px-3"
        >
          {isSyncing ? <SyncSpinner /> : <span aria-hidden="true">↻</span>}
          <span>{isSyncing ? "同期中..." : "同期"}</span>
        </button>
        <button
          type="button"
          data-testid="header-settings-button"
          onClick={onOpenSettings}
          className="inline-flex items-center gap-1 touch-manipulation rounded-lg border border-slate-700 bg-slate-900/90 px-2.5 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:bg-slate-800 sm:px-3"
        >
          <span aria-hidden="true">⚙</span>
          <span>設定</span>
        </button>
      </div>
    </header>
  );
}
