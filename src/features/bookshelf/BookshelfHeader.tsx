import {
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useRef,
} from "react";
import { APP_NAME } from "../../shared/constants/app";

export const SECRET_LONG_PRESS_MS = 800;
const SECRET_LONG_PRESS_MOVE_TOLERANCE_PX = 20;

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
  readonly canToggleSecretMode?: boolean;
  readonly onToggleSecretMode?: () => void;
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
  canToggleSecretMode = false,
  onToggleSecretMode,
}: BookshelfHeaderProps): ReactNode {
  const isSyncDisabled = !canSync || isSyncing;
  const longPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const startPointRef = useRef<{ x: number; y: number } | null>(null);

  const cancelLongPress = useCallback(() => {
    if (longPressTimerRef.current !== null) {
      clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    startPointRef.current = null;
  }, []);

  useEffect(() => cancelLongPress, [cancelLongPress]);

  const handleBrandPointerDown = useCallback(
    (event: PointerEvent<HTMLDivElement>) => {
      if (!canToggleSecretMode || onToggleSecretMode === undefined) {
        return;
      }
      cancelLongPress();
      startPointRef.current = { x: event.clientX, y: event.clientY };
      longPressTimerRef.current = setTimeout(() => {
        longPressTimerRef.current = null;
        startPointRef.current = null;
        onToggleSecretMode();
      }, SECRET_LONG_PRESS_MS);
    },
    [canToggleSecretMode, cancelLongPress, onToggleSecretMode],
  );

  const handleBrandPointerMove = useCallback(
    (event: PointerEvent<HTMLDivElement>) => {
      if (startPointRef.current === null) {
        return;
      }
      const dx = event.clientX - startPointRef.current.x;
      const dy = event.clientY - startPointRef.current.y;
      if (Math.hypot(dx, dy) > SECRET_LONG_PRESS_MOVE_TOLERANCE_PX) {
        cancelLongPress();
      }
    },
    [cancelLongPress],
  );

  const handleBrandPointerLeave = useCallback(
    (event: PointerEvent<HTMLDivElement>) => {
      if (event.pointerType === "touch") {
        return;
      }
      cancelLongPress();
    },
    [cancelLongPress],
  );

  const handleBrandContextMenu = useCallback(
    (event: MouseEvent<HTMLDivElement>) => {
      if (canToggleSecretMode) {
        event.preventDefault();
      }
    },
    [canToggleSecretMode],
  );

  return (
    <header
      style={{
        paddingTop:
          "calc(var(--bookshelf-header-py, 0.625rem) + env(safe-area-inset-top, 0px))",
        paddingBottom: "var(--bookshelf-header-py, 0.625rem)",
        paddingLeft:
          "calc(var(--bookshelf-header-px, 0.75rem) + env(safe-area-inset-left, 0px))",
        paddingRight:
          "calc(var(--bookshelf-header-px, 0.75rem) + env(safe-area-inset-right, 0px))",
      }}
      className="bookshelf-header flex flex-nowrap items-center justify-between gap-2 border-b border-slate-800/80 bg-slate-950/90 backdrop-blur-sm sm:gap-4"
    >
      <div
        data-testid="header-brand-trigger"
        className="flex min-w-0 touch-none select-none items-center gap-2 sm:gap-2.5"
        style={{ WebkitTouchCallout: "none", WebkitUserSelect: "none" }}
        onPointerDown={handleBrandPointerDown}
        onPointerMove={handleBrandPointerMove}
        onPointerUp={cancelLongPress}
        onPointerCancel={cancelLongPress}
        onPointerLeave={handleBrandPointerLeave}
        onContextMenu={handleBrandContextMenu}
      >
        <span
          aria-hidden="true"
          className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg border border-[#f6d59e]/75 text-xs font-extrabold tracking-tight text-[#161007] shadow-sm sm:h-7 sm:w-7"
          style={{
            background:
              "linear-gradient(135deg, #e7bc7c 0%, #b67d39 48%, #8f5e24 100%)",
          }}
        >
          Ex
        </span>
        <h1 className="whitespace-nowrap text-base font-bold tracking-tight text-slate-100 sm:text-xl">
          {APP_NAME}
        </h1>
      </div>
      <div className="flex shrink-0 items-center gap-1 sm:gap-2">
        {showEntranceButton && (
          <button
            type="button"
            data-testid="header-entrance-button"
            aria-label="エントランスへ戻る"
            title="エントランス"
            onClick={onReturnToEntrance}
            className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap touch-manipulation rounded-lg border border-[#d9a05b]/45 bg-[#d9a05b]/15 px-2 py-1.5 text-[11px] font-semibold text-amber-200 transition-colors hover:border-[#d9a05b]/80 hover:bg-[#d9a05b]/25 sm:px-2.5 sm:text-xs"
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
          title="検索"
          disabled={!canSearch}
          onClick={onOpenSearch}
          className={`relative inline-flex shrink-0 items-center gap-1.5 touch-manipulation rounded-lg border px-2 py-1.5 text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-40 sm:px-3 ${
            hasActiveFilter
              ? "border-amber-400/70 bg-amber-500/20 text-amber-200 hover:bg-amber-500/30"
              : "border-slate-700 bg-slate-900/90 text-slate-200 hover:bg-slate-800"
          }`}
        >
          <SearchIcon />
          <span className="hidden sm:inline">検索</span>
          {hasActiveFilter && (
            <span
              data-testid="header-search-active-indicator"
              aria-hidden="true"
              className="absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full bg-amber-400 sm:static"
            />
          )}
        </button>
        <button
          type="button"
          data-testid="header-sync-drive-button"
          aria-label={isSyncing ? "同期中..." : "Google Drive と同期"}
          title={isSyncing ? "同期中..." : "同期"}
          disabled={isSyncDisabled}
          onClick={onSyncDrive}
          className="inline-flex shrink-0 items-center gap-1.5 touch-manipulation rounded-lg border border-indigo-400/50 bg-indigo-500/20 px-2 py-1.5 text-xs font-semibold text-indigo-200 transition-colors hover:bg-indigo-500/30 disabled:cursor-not-allowed disabled:opacity-40 sm:px-3"
        >
          {isSyncing ? <SyncSpinner /> : <span aria-hidden="true">↻</span>}
          <span className="hidden sm:inline">
            {isSyncing ? "同期中..." : "同期"}
          </span>
        </button>
        <button
          type="button"
          data-testid="header-settings-button"
          aria-label="設定を開く"
          title="設定"
          onClick={onOpenSettings}
          className="inline-flex shrink-0 items-center gap-1 touch-manipulation rounded-lg border border-slate-700 bg-slate-900/90 px-2 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:bg-slate-800 sm:px-3"
        >
          <span aria-hidden="true">⚙</span>
          <span className="hidden sm:inline">設定</span>
        </button>
      </div>
    </header>
  );
}
