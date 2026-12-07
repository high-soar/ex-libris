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
import { SECRET_LONG_PRESS_MS } from "./BookshelfHeader";

const SECRET_LONG_PRESS_MOVE_TOLERANCE_PX = 20;

export interface LibraryLandscapeSidebarStackItem {
  readonly id: string;
  readonly title: string;
  readonly badgeLabel: string;
}

export interface LibraryLandscapeSidebarProps {
  readonly wingIcon?: string;
  readonly wingName?: string;
  readonly activeL1Title?: string;
  readonly activeL2Title?: string;
  readonly items: readonly LibraryLandscapeSidebarStackItem[];
  readonly activeStackId: string;
  readonly prefersReducedMotion?: boolean;
  readonly canSync?: boolean;
  readonly isSyncing?: boolean;
  readonly canSearch?: boolean;
  readonly hasActiveFilter?: boolean;
  readonly canToggleSecretMode?: boolean;
  readonly showSecretModeBanner?: boolean;
  readonly searchButtonRef?: RefObject<HTMLButtonElement | null>;
  readonly upLevelButtonRef?: RefObject<HTMLButtonElement | null>;
  readonly onReturnToEntrance: () => void;
  readonly onOpenSearch?: () => void;
  readonly onSyncDrive?: () => void;
  readonly onOpenSettings?: () => void;
  readonly onToggleSecretMode?: () => void;
  readonly onHideSecretMode?: () => void;
  readonly onRiseToWingRoot?: () => void;
  readonly onRiseToL1?: () => void;
  readonly onSelectStack: (stackId: string) => void;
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

export function LibraryLandscapeSidebar({
  wingIcon,
  wingName,
  activeL1Title,
  activeL2Title,
  items,
  activeStackId,
  prefersReducedMotion = false,
  canSync = false,
  isSyncing = false,
  canSearch = false,
  hasActiveFilter = false,
  canToggleSecretMode = false,
  showSecretModeBanner = false,
  searchButtonRef,
  upLevelButtonRef,
  onReturnToEntrance,
  onOpenSearch,
  onSyncDrive,
  onOpenSettings,
  onToggleSecretMode,
  onHideSecretMode,
  onRiseToWingRoot,
  onRiseToL1,
  onSelectStack,
}: LibraryLandscapeSidebarProps): ReactNode {
  const isSyncDisabled = !canSync || isSyncing;
  const wingLabel = `${wingIcon ?? "📚"} ${wingName ?? ""}`.trim();
  const isWingL2 = activeL1Title !== undefined && activeL2Title !== undefined;

  const itemRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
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

  useEffect(() => {
    const activeButton = itemRefs.current.get(activeStackId);
    if (
      activeButton !== undefined &&
      typeof activeButton.scrollIntoView === "function"
    ) {
      activeButton.scrollIntoView({
        behavior: prefersReducedMotion ? "auto" : "smooth",
        block: "nearest",
        inline: "nearest",
      });
    }
  }, [activeStackId, prefersReducedMotion]);

  return (
    <aside
      aria-label="書庫サイドバー"
      data-testid="library-landscape-sidebar"
      style={{
        width: "calc(152px + env(safe-area-inset-left, 0px))",
        paddingLeft: "env(safe-area-inset-left, 0px)",
        paddingTop: "env(safe-area-inset-top, 0px)",
        paddingBottom: "env(safe-area-inset-bottom, 0px)",
      }}
      className="flex h-full shrink-0 flex-col border-r border-slate-800/90 bg-slate-950/95 backdrop-blur-sm"
    >
      <div className="flex shrink-0 flex-col gap-1.5 border-b border-slate-800/80 px-2 py-2">
        <div
          data-testid="header-brand-trigger"
          className="flex min-w-0 touch-none select-none items-center gap-1.5"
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
            className="flex h-5 w-5 shrink-0 items-center justify-center rounded-md border border-[#f6d59e]/75 text-[10px] font-extrabold tracking-tight text-[#161007] shadow-sm"
            style={{
              background:
                "linear-gradient(135deg, #e7bc7c 0%, #b67d39 48%, #8f5e24 100%)",
            }}
          >
            Ex
          </span>
          <h1 className="truncate whitespace-nowrap text-xs font-bold tracking-tight text-slate-100">
            {APP_NAME}
          </h1>
        </div>

        <button
          type="button"
          data-testid="header-entrance-button"
          aria-label="エントランスへ戻る"
          title="エントランス"
          onClick={onReturnToEntrance}
          className="inline-flex w-full items-center justify-center gap-1 whitespace-nowrap touch-manipulation rounded-lg border border-[#d9a05b]/45 bg-[#d9a05b]/15 px-2 py-1 text-[11px] font-semibold text-amber-200 transition-colors hover:border-[#d9a05b]/80 hover:bg-[#d9a05b]/25"
        >
          <span aria-hidden="true">⌂</span>
          <span>エントランス</span>
        </button>

        <div className="grid grid-cols-3 gap-1">
          <button
            ref={searchButtonRef}
            type="button"
            data-testid="header-search-button"
            aria-label="蔵書を検索"
            title="検索"
            disabled={!canSearch}
            onClick={onOpenSearch}
            className={`relative inline-flex items-center justify-center touch-manipulation rounded-lg border py-1.5 text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
              hasActiveFilter
                ? "border-amber-400/70 bg-amber-500/20 text-amber-200 hover:bg-amber-500/30"
                : "border-slate-700 bg-slate-900/90 text-slate-200 hover:bg-slate-800"
            }`}
          >
            <SearchIcon />
            {hasActiveFilter && (
              <span
                data-testid="header-search-active-indicator"
                aria-hidden="true"
                className="absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full bg-amber-400"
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
            className="inline-flex items-center justify-center touch-manipulation rounded-lg border border-indigo-400/50 bg-indigo-500/20 py-1.5 text-xs font-semibold text-indigo-200 transition-colors hover:bg-indigo-500/30 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {isSyncing ? <SyncSpinner /> : <span aria-hidden="true">↻</span>}
          </button>
          <button
            type="button"
            data-testid="header-settings-button"
            aria-label="設定を開く"
            title="設定"
            onClick={onOpenSettings}
            className="inline-flex items-center justify-center touch-manipulation rounded-lg border border-slate-700 bg-slate-900/90 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:bg-slate-800"
          >
            <span aria-hidden="true">⚙</span>
          </button>
        </div>

        {showSecretModeBanner && (
          <div
            data-testid="secret-mode-banner"
            role="status"
            className="flex items-center justify-between gap-1 rounded-md border border-violet-500/40 bg-violet-950/75 px-1.5 py-0.5 text-[10px] text-violet-100"
          >
            <span className="truncate font-medium">🔒 シークレット</span>
            <button
              type="button"
              data-testid="secret-mode-hide-button"
              onClick={onHideSecretMode}
              className="shrink-0 touch-manipulation rounded border border-violet-400/50 bg-violet-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-violet-100 transition-colors hover:bg-violet-500/35"
            >
              隠す
            </button>
          </div>
        )}
      </div>

      <div className="flex shrink-0 flex-col gap-1 border-b border-slate-800/80 px-2 py-1.5">
        {isWingL2 ? (
          <>
            <button
              type="button"
              data-testid="breadcrumb-wing-root-button"
              onClick={onRiseToWingRoot}
              className="truncate text-left text-[11px] font-medium text-slate-300 transition-colors hover:text-amber-200 touch-manipulation"
            >
              {wingLabel}
            </button>
            <div className="flex items-center justify-between gap-1">
              <span
                data-testid="landscape-sidebar-parent-l1"
                className="min-w-0 flex-1 truncate text-[10px] font-medium text-slate-400"
              >
                {activeL1Title}
              </span>
              <button
                ref={upLevelButtonRef}
                type="button"
                data-testid="breadcrumb-up-level-button"
                onClick={onRiseToL1}
                className="brass-plaque-dark shrink-0 touch-manipulation rounded px-1.5 py-0.5 text-[10px] font-medium transition-all hover:brightness-125 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#d9a05b]/70"
              >
                ↑ 上へ
              </button>
            </div>
          </>
        ) : (
          <div
            data-testid="landscape-sidebar-wing-label"
            className="truncate text-[11px] font-semibold text-slate-200"
          >
            {wingLabel}
          </div>
        )}
      </div>

      <nav
        aria-label="クイック書架レール"
        data-testid="library-quick-rail"
        className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto overscroll-contain px-1.5 py-1.5"
      >
        {items.map((item) => {
          const isActive = item.id === activeStackId;
          return (
            <button
              key={item.id}
              ref={(node) => {
                if (node !== null) {
                  itemRefs.current.set(item.id, node);
                } else {
                  itemRefs.current.delete(item.id);
                }
              }}
              type="button"
              data-testid="quick-rail-item"
              data-stack-id={item.id}
              aria-current={isActive ? "true" : undefined}
              onClick={() => onSelectStack(item.id)}
              className={`flex w-full shrink-0 touch-manipulation items-center justify-between gap-1.5 rounded-lg border px-2 py-1.5 text-left text-[11px] transition-all focus:outline-none focus-visible:ring-2 focus-visible:ring-[#d9a05b]/70 ${
                isActive
                  ? "brass-plaque shadow-md"
                  : "border-slate-800 bg-slate-900/90 text-slate-300 hover:border-[#d9a05b]/45 hover:text-amber-100"
              }`}
            >
              <span className="min-w-0 flex-1 truncate font-medium">
                {item.title}
              </span>
              <span
                data-testid="quick-rail-item-badge"
                className={`shrink-0 font-mono text-[10px] ${
                  isActive ? "text-[#2a1b0a]/80" : "text-slate-400"
                }`}
              >
                {item.badgeLabel}
              </span>
            </button>
          );
        })}
      </nav>
    </aside>
  );
}
