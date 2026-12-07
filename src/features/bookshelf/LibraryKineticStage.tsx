import {
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  computeStackTransform,
  evaluateHorizontalSwipeDelta,
  resolveTouchSwipeAxisLock,
  type TouchSwipeAxisLock,
} from "../../shared/bookshelf/kineticStageMath";
import {
  formatShelfScrollKey,
  type LibraryBooksStack,
  type LibraryL1Stack,
  type LibraryL1StackId,
  type LibrarySubBayItem,
} from "../../shared/bookshelf/libraryStackModel";
import {
  BOOK_SHELF_FOOTER_HEIGHT_PX,
  COMPACT_LANDSCAPE_MEDIA_QUERY,
  computeBookShelfTierHeightPx,
  computeScrollTopForItemIndex,
  computeVirtualShelfWindow,
  DIRECTORY_SHELF_FOOTER_HEIGHT_PX,
  DIRECTORY_SHELF_TIER_HEIGHT_PX,
  getFallbackShelfViewportSize,
  resolveBookShelfColumns,
  resolveDirectoryShelfColumns,
  type ShelfViewportSize,
  type VirtualShelfWindow,
} from "../../shared/bookshelf/virtualShelfMath";
import type { PendingWarpScrollRequest } from "./bookshelfUiStateStore";
import type { BookshelfSortOrder } from "./bookshelfViewModel";
import { LibraryDirectoryBayList } from "./LibraryDirectoryBayList";
import { VirtualBookShelfTiers } from "./VirtualBookShelfTiers";

export interface LibraryKineticStageProps {
  readonly depth: 1 | 2;
  readonly visibleStacks: readonly (LibraryL1Stack | LibrarySubBayItem)[];
  readonly activeIndex: number;
  readonly activeShelfKey?: string;
  readonly sortOrder: BookshelfSortOrder;
  readonly hasActiveFilter?: boolean;
  readonly savedScrollTop?: number;
  readonly prefersReducedMotion?: boolean;
  readonly isTabletOrWider?: boolean;
  readonly isCompactLandscape?: boolean;
  readonly warpHighlightSeriesId?: string | null;
  readonly pendingWarpScroll?: PendingWarpScrollRequest | null;
  readonly manageButtonRef?: RefObject<HTMLButtonElement | null>;
  readonly brokenCollectionEditButtonRef?: RefObject<HTMLButtonElement | null>;
  readonly onSelectStack: (stackId: string) => void;
  readonly onStepStack: (delta: -1 | 1) => void;
  readonly onDiveIntoSubBay: (
    parentStackId: LibraryL1StackId,
    l2StackId: string,
  ) => void;
  readonly onRiseToL1: () => void;
  readonly onChangeSortOrder: (sortOrder: BookshelfSortOrder) => void;
  readonly onSelectBook: (
    seriesId: string,
    triggerElement?: HTMLElement | null,
  ) => void;
  readonly onConsumeWarpScroll?: (nonce: number) => void;
  readonly onVisibleWindowKeyChange?: (windowKey: string) => void;
  readonly onOpenManageCollections: () => void;
  readonly onEditBrokenSmartCollection?: (collectionId: string) => void;
  readonly onClearFilter?: () => void;
  readonly onShelfScrollTopChange?: (scrollTop: number) => void;
}

const SORT_OPTIONS: readonly {
  readonly value: BookshelfSortOrder;
  readonly label: string;
}[] = [
  { value: "lastReadDesc", label: "最近読んだ順" },
  { value: "addedDesc", label: "追加日順" },
  { value: "titleAsc", label: "五十音順（あ→ん）" },
  { value: "titleDesc", label: "五十音逆順（ん→あ）" },
  { value: "authorAsc", label: "作者順（あ→ん）" },
  { value: "volumeCountDesc", label: "巻数が多い順" },
];

interface PointerStartState {
  readonly pointerId: number;
  readonly startX: number;
  readonly startY: number;
}

interface TouchSwipeState {
  readonly touchId: number;
  readonly startX: number;
  readonly startY: number;
  lastX: number;
  lastY: number;
  axisLock: TouchSwipeAxisLock;
}

function isSwipeExcludedTarget(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) {
    return false;
  }
  return target.closest("select, input, textarea, option") !== null;
}

function findTouchById(touches: TouchList, touchId: number): Touch | null {
  for (let index = 0; index < touches.length; index += 1) {
    const touch = touches[index]!;
    if (touch.identifier === touchId) {
      return touch;
    }
  }
  return null;
}

function formatStackSummaryCount(
  stack: LibraryL1Stack | LibrarySubBayItem,
): string {
  return stack.kind === "books"
    ? `${stack.items.length} 作品`
    : `${stack.children.length} 棚`;
}

function measureShelfViewportSize(
  container: HTMLDivElement | null,
  isTabletOrWider: boolean,
): ShelfViewportSize {
  if (
    container !== null &&
    container.clientWidth > 0 &&
    container.clientHeight > 0
  ) {
    return {
      widthPx: container.clientWidth,
      heightPx: container.clientHeight,
    };
  }
  return getFallbackShelfViewportSize(isTabletOrWider);
}

function isSameShelfViewportSize(
  a: ShelfViewportSize,
  b: ShelfViewportSize,
): boolean {
  return a.widthPx === b.widthPx && a.heightPx === b.heightPx;
}

function clampShelfScrollTop(scrollTop: number, maxScrollTop: number): number {
  const safeScrollTop = scrollTop > 0 ? scrollTop : 0;
  return Math.min(safeScrollTop, maxScrollTop);
}

function computeStackRenderRange(
  activeIndex: number,
  stackCount: number,
): { readonly startIndex: number; readonly endIndex: number } {
  return {
    startIndex: Math.max(0, activeIndex - MAX_RENDERED_STACK_OFFSET),
    endIndex: Math.min(stackCount - 1, activeIndex + MAX_RENDERED_STACK_OFFSET),
  };
}

function ActiveStackHeader({
  stack,
  countLabel,
  sortOrder,
  manageButtonRef,
  onChangeSortOrder,
  onOpenManageCollections,
}: {
  readonly stack: LibraryL1Stack | LibrarySubBayItem;
  readonly countLabel: string;
  readonly sortOrder: BookshelfSortOrder;
  readonly manageButtonRef?: RefObject<HTMLButtonElement | null>;
  readonly onChangeSortOrder: (sortOrder: BookshelfSortOrder) => void;
  readonly onOpenManageCollections: () => void;
}): ReactNode {
  return (
    <header className="active-stack-header flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-slate-800/90 bg-slate-950/75 px-3.5 py-2.5 sm:px-5">
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="brass-plaque rounded px-1.5 py-0.5 font-mono text-[10px]">
            {stack.code}
          </span>
          <h2 className="truncate text-sm font-bold text-slate-100 sm:text-base">
            {stack.title}
          </h2>
          <span
            data-testid="bookshelf-series-count"
            className="shrink-0 rounded-full border border-[#d9a05b]/30 bg-[#d9a05b]/10 px-2 py-0.5 font-mono text-[11px] font-medium text-amber-200"
          >
            {countLabel}
          </span>
        </div>
        <p className="active-stack-subtitle mt-0.5 truncate text-[11px] text-slate-400">
          {stack.subtitle}
        </p>
      </div>

      {stack.kind === "books" && (
        <label className="flex shrink-0 items-center gap-1.5 text-[11px] font-medium text-slate-300">
          <span className="sr-only">並び順</span>
          <select
            data-testid="bookshelf-sort-select"
            aria-label="並び順"
            value={sortOrder}
            onChange={(event) =>
              onChangeSortOrder(event.currentTarget.value as BookshelfSortOrder)
            }
            className="rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-xs font-medium text-slate-100 focus:border-[#d9a05b] focus:outline-none"
          >
            {SORT_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </label>
      )}

      {stack.kind === "directory" &&
        stack.id === "my-shelves" &&
        stack.children.length > 0 && (
          <button
            ref={manageButtonRef}
            type="button"
            data-testid="bookshelf-manage-collections-button"
            onClick={onOpenManageCollections}
            className="brass-plaque-dark shrink-0 touch-manipulation rounded-lg px-2.5 py-1 text-xs font-medium transition-all hover:brightness-125 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#d9a05b]/70"
          >
            棚を管理
          </button>
        )}
    </header>
  );
}

const MAX_RENDERED_STACK_OFFSET = 4;

function WaitingStackContent({
  stack,
  countLabel,
  isHidden,
  onSelectStack,
}: {
  readonly stack: LibraryL1Stack | LibrarySubBayItem;
  readonly countLabel: string;
  readonly isHidden: boolean;
  readonly onSelectStack: (stackId: string) => void;
}): ReactNode {
  return (
    <>
      <div
        inert={true}
        className="pointer-events-none flex min-h-0 flex-1 flex-col opacity-15"
      >
        <div className="border-b border-slate-800/80 px-4 py-3">
          <span className="font-mono text-[10px] text-amber-200/70">
            {stack.code}
          </span>
          <p className="truncate text-sm font-bold text-slate-200">
            {stack.title}
          </p>
        </div>
      </div>

      <button
        type="button"
        data-testid="library-stack-side-panel"
        data-stack-id={stack.id}
        aria-label={`書架「${stack.title}」へ切り替え`}
        disabled={isHidden}
        tabIndex={isHidden ? -1 : undefined}
        onClick={() => onSelectStack(stack.id)}
        className={`stack-side-panel touch-manipulation focus:outline-none focus-visible:ring-2 focus-visible:ring-[#d9a05b]/70 ${
          isHidden ? "pointer-events-none" : "cursor-pointer"
        }`}
      >
        <span className="brass-plaque rounded px-2 py-0.5 font-mono text-[10px]">
          {stack.code}
        </span>
        <span className="mt-3 max-w-full truncate text-sm font-bold text-slate-100">
          {stack.title}
        </span>
        <span className="mt-1 font-mono text-[11px] text-amber-200/80">
          {countLabel}
        </span>
      </button>
    </>
  );
}

function ActiveBooksEmptyState({
  stack,
  depth,
  hasActiveFilter,
  manageButtonRef,
  brokenCollectionEditButtonRef,
  onEditBrokenSmartCollection,
  onClearFilter,
  onOpenManageCollections,
  onRiseToL1,
}: {
  readonly stack: LibraryBooksStack;
  readonly depth: 1 | 2;
  readonly hasActiveFilter: boolean;
  readonly manageButtonRef?: RefObject<HTMLButtonElement | null>;
  readonly brokenCollectionEditButtonRef?: RefObject<HTMLButtonElement | null>;
  readonly onEditBrokenSmartCollection?: (collectionId: string) => void;
  readonly onClearFilter?: () => void;
  readonly onOpenManageCollections: () => void;
  readonly onRiseToL1: () => void;
}): ReactNode {
  const collectionMeta = stack.collectionMeta;

  if (collectionMeta?.isBrokenSmartFilter === true) {
    return (
      <div
        data-testid="bookshelf-filter-empty-state"
        className="mx-auto my-8 flex max-w-md flex-col items-center gap-3 rounded-2xl border border-rose-500/35 bg-rose-950/25 px-6 py-7 text-center"
      >
        <p className="text-sm font-semibold text-rose-200">
          このスマート棚の検索条件が破損しています
        </p>
        <p className="text-xs leading-relaxed text-slate-300">
          条件を再編集すると、一致する作品をこの棚へ復元できます。
        </p>
        <div className="flex flex-wrap items-center justify-center gap-2">
          <button
            ref={brokenCollectionEditButtonRef}
            type="button"
            data-testid="bookshelf-broken-collection-edit-button"
            onClick={() =>
              onEditBrokenSmartCollection?.(collectionMeta.collectionId)
            }
            className="brass-plaque touch-manipulation rounded-xl px-4 py-2 text-xs transition-all hover:brightness-110"
          >
            条件を編集
          </button>
          <button
            type="button"
            data-testid="bookshelf-filter-empty-show-all-button"
            onClick={onRiseToL1}
            className="touch-manipulation rounded-xl border border-slate-700 bg-slate-800 px-4 py-2 text-xs font-medium text-slate-100 transition-colors hover:bg-slate-700"
          >
            親書架へ戻る
          </button>
        </div>
      </div>
    );
  }

  if (hasActiveFilter) {
    return (
      <div
        data-testid="bookshelf-filter-empty-state"
        className="mx-auto my-8 flex max-w-md flex-col items-center gap-3 rounded-2xl border border-slate-800 bg-slate-950/70 px-6 py-7 text-center"
      >
        <p className="text-sm font-semibold text-slate-100">
          絞り込み条件に一致する作品がありません
        </p>
        <p className="text-xs leading-relaxed text-slate-400">
          条件を解除するか、親書架へ戻って別の棚を開いてください。
        </p>
        <div className="flex flex-wrap items-center justify-center gap-2">
          <button
            type="button"
            data-testid="bookshelf-filter-empty-clear-button"
            onClick={onClearFilter}
            className="brass-plaque touch-manipulation rounded-xl px-4 py-2 text-xs transition-all hover:brightness-110"
          >
            絞り込みを解除
          </button>
          {depth === 2 && (
            <button
              type="button"
              data-testid="bookshelf-filter-empty-show-all-button"
              onClick={onRiseToL1}
              className="touch-manipulation rounded-xl border border-slate-700 bg-slate-800 px-4 py-2 text-xs font-medium text-slate-100 transition-colors hover:bg-slate-700"
            >
              親書架へ戻る
            </button>
          )}
        </div>
      </div>
    );
  }

  if (collectionMeta !== undefined) {
    return (
      <div
        data-testid="bookshelf-filter-empty-state"
        className="mx-auto my-8 flex max-w-md flex-col items-center gap-3 rounded-2xl border border-slate-800 bg-slate-950/70 px-6 py-7 text-center"
      >
        <p className="text-sm font-semibold text-slate-100">
          この館に登録されている作品がありません
        </p>
        <p className="text-xs leading-relaxed text-slate-400">
          作品詳細から棚へ追加するか、棚の管理から条件を確認してください。
        </p>
        <div className="flex flex-wrap items-center justify-center gap-2">
          <button
            ref={manageButtonRef}
            type="button"
            data-testid="bookshelf-manage-collections-button"
            onClick={onOpenManageCollections}
            className="brass-plaque touch-manipulation rounded-xl px-4 py-2 text-xs transition-all hover:brightness-110"
          >
            棚を管理
          </button>
          <button
            type="button"
            data-testid="bookshelf-filter-empty-show-all-button"
            onClick={onRiseToL1}
            className="touch-manipulation rounded-xl border border-slate-700 bg-slate-800 px-4 py-2 text-xs font-medium text-slate-100 transition-colors hover:bg-slate-700"
          >
            親書架へ戻る
          </button>
        </div>
      </div>
    );
  }

  return (
    <div
      data-testid="bookshelf-filter-empty-state"
      className="mx-auto my-8 flex max-w-md flex-col items-center gap-2 rounded-2xl border border-slate-800 bg-slate-950/70 px-6 py-7 text-center"
    >
      <p className="text-xs text-slate-400">表示できる作品がありません。</p>
    </div>
  );
}

export function LibraryKineticStage({
  depth,
  visibleStacks,
  activeIndex,
  activeShelfKey,
  sortOrder,
  hasActiveFilter = false,
  savedScrollTop = 0,
  prefersReducedMotion = false,
  isTabletOrWider,
  isCompactLandscape,
  warpHighlightSeriesId = null,
  pendingWarpScroll = null,
  manageButtonRef,
  brokenCollectionEditButtonRef,
  onSelectStack,
  onStepStack,
  onDiveIntoSubBay,
  onRiseToL1,
  onChangeSortOrder,
  onSelectBook,
  onConsumeWarpScroll,
  onVisibleWindowKeyChange,
  onOpenManageCollections,
  onEditBrokenSmartCollection,
  onClearFilter,
  onShelfScrollTopChange,
}: LibraryKineticStageProps): ReactNode {
  const [viewportIsTablet, setViewportIsTablet] = useState<boolean>(() =>
    typeof window.matchMedia === "function"
      ? window.matchMedia("(min-width: 768px)").matches
      : false,
  );
  const resolvedIsTabletOrWider = isTabletOrWider ?? viewportIsTablet;

  useEffect(() => {
    if (
      isTabletOrWider !== undefined ||
      typeof window.matchMedia !== "function"
    ) {
      return;
    }
    const queryList = window.matchMedia("(min-width: 768px)");
    const handleChange = () => {
      setViewportIsTablet(queryList.matches);
    };
    queryList.addEventListener("change", handleChange);
    return () => {
      queryList.removeEventListener("change", handleChange);
    };
  }, [isTabletOrWider]);

  const [viewportIsCompactLandscape, setViewportIsCompactLandscape] =
    useState<boolean>(() =>
      typeof window.matchMedia === "function"
        ? window.matchMedia(COMPACT_LANDSCAPE_MEDIA_QUERY).matches
        : false,
    );
  const resolvedIsCompactLandscape =
    isCompactLandscape ?? viewportIsCompactLandscape;

  useEffect(() => {
    if (
      isCompactLandscape !== undefined ||
      typeof window.matchMedia !== "function"
    ) {
      return;
    }
    const queryList = window.matchMedia(COMPACT_LANDSCAPE_MEDIA_QUERY);
    const handleChange = () => {
      setViewportIsCompactLandscape(queryList.matches);
    };
    queryList.addEventListener("change", handleChange);
    return () => {
      queryList.removeEventListener("change", handleChange);
    };
  }, [isCompactLandscape]);

  const prevDepthRef = useRef<1 | 2>(depth);
  const [layerAnimClass, setLayerAnimClass] = useState<string>("");

  useEffect(() => {
    if (prevDepthRef.current === depth) {
      return;
    }
    const nextAnimClass =
      depth === 2 ? "anim-dive-in-start" : "anim-rise-in-start";
    prevDepthRef.current = depth;
    if (prefersReducedMotion) {
      setLayerAnimClass("");
      return;
    }
    setLayerAnimClass(nextAnimClass);
    const frameId = window.requestAnimationFrame(() => {
      setLayerAnimClass("");
    });
    return () => {
      window.cancelAnimationFrame(frameId);
    };
  }, [depth, prefersReducedMotion]);

  const activeStack = visibleStacks[activeIndex];
  const resolvedActiveShelfKey =
    activeShelfKey ??
    (activeStack !== undefined
      ? formatShelfScrollKey(depth, activeStack.id)
      : "");
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const lastReportedScrollRef = useRef<{
    readonly shelfKey: string;
    readonly scrollTop: number;
  } | null>(null);
  const appliedWarpScrollNonceRef = useRef<number | null>(null);
  const lastNotifiedWindowKeyRef = useRef<string | null>(null);
  const onShelfScrollTopChangeRef = useRef(onShelfScrollTopChange);
  onShelfScrollTopChangeRef.current = onShelfScrollTopChange;
  const onConsumeWarpScrollRef = useRef(onConsumeWarpScroll);
  onConsumeWarpScrollRef.current = onConsumeWarpScroll;
  const onVisibleWindowKeyChangeRef = useRef(onVisibleWindowKeyChange);
  onVisibleWindowKeyChangeRef.current = onVisibleWindowKeyChange;

  const [viewportSize, setViewportSize] = useState<ShelfViewportSize>(() =>
    getFallbackShelfViewportSize(resolvedIsTabletOrWider),
  );
  const [scrollTop, setScrollTop] = useState<number>(savedScrollTop);
  const scrollTopRef = useRef<number>(scrollTop);
  scrollTopRef.current = scrollTop;

  const activeVirtualWindow = useMemo<VirtualShelfWindow | null>(() => {
    if (activeStack === undefined) {
      return null;
    }
    if (activeStack.kind === "books") {
      if (activeStack.items.length === 0) {
        return null;
      }
      const columns = resolveBookShelfColumns(
        viewportSize.widthPx,
        resolvedIsCompactLandscape,
      );
      const tierHeightPx = computeBookShelfTierHeightPx(
        viewportSize.widthPx,
        columns,
      );
      return computeVirtualShelfWindow({
        totalItemCount: activeStack.items.length,
        columns,
        tierHeightPx,
        scrollTop,
        viewportHeightPx: viewportSize.heightPx,
        footerHeightPx: BOOK_SHELF_FOOTER_HEIGHT_PX,
      });
    }
    if (activeStack.children.length === 0) {
      return null;
    }
    const columns = resolveDirectoryShelfColumns(viewportSize.widthPx);
    return computeVirtualShelfWindow({
      totalItemCount: activeStack.children.length,
      columns,
      tierHeightPx: DIRECTORY_SHELF_TIER_HEIGHT_PX,
      scrollTop,
      viewportHeightPx: viewportSize.heightPx,
      footerHeightPx: DIRECTORY_SHELF_FOOTER_HEIGHT_PX,
    });
  }, [
    activeStack,
    resolvedIsCompactLandscape,
    scrollTop,
    viewportSize.heightPx,
    viewportSize.widthPx,
  ]);

  const maxScrollTop =
    activeVirtualWindow !== null
      ? Math.max(0, activeVirtualWindow.totalHeightPx - viewportSize.heightPx)
      : 0;

  useLayoutEffect(() => {
    const container = scrollContainerRef.current;
    const syncViewportSize = () => {
      const nextSize = measureShelfViewportSize(
        container,
        resolvedIsTabletOrWider,
      );
      setViewportSize((prev) =>
        isSameShelfViewportSize(prev, nextSize) ? prev : nextSize,
      );
    };
    syncViewportSize();
    if (container === null || typeof ResizeObserver !== "function") {
      return;
    }
    const observer = new ResizeObserver(syncViewportSize);
    observer.observe(container);
    return () => {
      observer.disconnect();
    };
  }, [resolvedActiveShelfKey, resolvedIsTabletOrWider]);

  useLayoutEffect(() => {
    const container = scrollContainerRef.current;
    if (container === null) {
      return;
    }
    const measuredSize = measureShelfViewportSize(
      container,
      resolvedIsTabletOrWider,
    );
    if (!isSameShelfViewportSize(measuredSize, viewportSize)) {
      return;
    }

    const clampedSavedScrollTop = clampShelfScrollTop(
      savedScrollTop,
      maxScrollTop,
    );
    const lastReported = lastReportedScrollRef.current;
    if (
      lastReported !== null &&
      lastReported.shelfKey === resolvedActiveShelfKey &&
      lastReported.scrollTop === savedScrollTop
    ) {
      if (scrollTopRef.current > maxScrollTop) {
        lastReportedScrollRef.current = {
          shelfKey: resolvedActiveShelfKey,
          scrollTop: maxScrollTop,
        };
        container.scrollTop = maxScrollTop;
        setScrollTop(maxScrollTop);
        onShelfScrollTopChangeRef.current?.(maxScrollTop);
      }
      return;
    }

    lastReportedScrollRef.current =
      clampedSavedScrollTop !== savedScrollTop
        ? {
            shelfKey: resolvedActiveShelfKey,
            scrollTop: clampedSavedScrollTop,
          }
        : null;
    container.scrollTop = clampedSavedScrollTop;
    setScrollTop(clampedSavedScrollTop);
    if (clampedSavedScrollTop !== savedScrollTop) {
      onShelfScrollTopChangeRef.current?.(clampedSavedScrollTop);
    }
  }, [
    maxScrollTop,
    resolvedActiveShelfKey,
    resolvedIsTabletOrWider,
    savedScrollTop,
    viewportSize,
  ]);

  const activeBooksStack =
    activeStack !== undefined && activeStack.kind === "books"
      ? activeStack
      : null;
  const matchingWarpItemIndex =
    pendingWarpScroll !== null &&
    pendingWarpScroll.shelfKey === resolvedActiveShelfKey &&
    activeBooksStack !== null
      ? activeBooksStack.items.findIndex(
          (item) => item.seriesId === pendingWarpScroll.seriesId,
        )
      : null;

  useLayoutEffect(() => {
    if (
      pendingWarpScroll === null ||
      activeBooksStack === null ||
      matchingWarpItemIndex === null ||
      matchingWarpItemIndex < 0 ||
      appliedWarpScrollNonceRef.current === pendingWarpScroll.nonce
    ) {
      return;
    }
    const container = scrollContainerRef.current!;
    const measuredSize = measureShelfViewportSize(
      container,
      resolvedIsTabletOrWider,
    );
    if (!isSameShelfViewportSize(measuredSize, viewportSize)) {
      return;
    }
    const columns = resolveBookShelfColumns(
      measuredSize.widthPx,
      resolvedIsCompactLandscape,
    );
    const tierHeightPx = computeBookShelfTierHeightPx(
      measuredSize.widthPx,
      columns,
    );
    const targetScrollTop = computeScrollTopForItemIndex({
      itemIndex: matchingWarpItemIndex,
      totalItemCount: activeBooksStack.items.length,
      columns,
      tierHeightPx,
      viewportHeightPx: measuredSize.heightPx,
      footerHeightPx: BOOK_SHELF_FOOTER_HEIGHT_PX,
    });
    appliedWarpScrollNonceRef.current = pendingWarpScroll.nonce;
    lastReportedScrollRef.current = {
      shelfKey: resolvedActiveShelfKey,
      scrollTop: targetScrollTop,
    };
    container.scrollTop = targetScrollTop;
    setScrollTop(targetScrollTop);
    onShelfScrollTopChangeRef.current?.(targetScrollTop);
  }, [
    activeBooksStack,
    matchingWarpItemIndex,
    pendingWarpScroll,
    resolvedActiveShelfKey,
    resolvedIsCompactLandscape,
    resolvedIsTabletOrWider,
    viewportSize,
  ]);

  const visibleWindowKey =
    activeVirtualWindow !== null
      ? `C${activeVirtualWindow.columns}:T${activeVirtualWindow.startTier}-${activeVirtualWindow.endTier}`
      : null;

  useEffect(() => {
    if (
      visibleWindowKey === null ||
      lastNotifiedWindowKeyRef.current === visibleWindowKey
    ) {
      return;
    }
    lastNotifiedWindowKeyRef.current = visibleWindowKey;
    onVisibleWindowKeyChangeRef.current?.(visibleWindowKey);
  }, [visibleWindowKey]);

  useEffect(() => {
    if (pendingWarpScroll === null || matchingWarpItemIndex === null) {
      return;
    }
    if (matchingWarpItemIndex < 0) {
      onConsumeWarpScrollRef.current?.(pendingWarpScroll.nonce);
      return;
    }
    if (appliedWarpScrollNonceRef.current !== pendingWarpScroll.nonce) {
      return;
    }
    const container = scrollContainerRef.current!;
    const tiles = container.querySelectorAll<HTMLElement>(
      '[data-testid="shelf-book-tile"]',
    );
    let targetTile: HTMLElement | null = null;
    for (const tile of tiles) {
      if (tile.dataset.seriesId === pendingWarpScroll.seriesId) {
        targetTile = tile;
        break;
      }
    }
    if (targetTile === null) {
      return;
    }
    targetTile.focus({ preventScroll: true });
    onConsumeWarpScrollRef.current?.(pendingWarpScroll.nonce);
  }, [
    matchingWarpItemIndex,
    pendingWarpScroll,
    viewportSize,
    visibleWindowKey,
  ]);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const pointerStartRef = useRef<PointerStartState | null>(null);
  const touchSwipeRef = useRef<TouchSwipeState | null>(null);
  const suppressNextClickRef = useRef<boolean>(false);
  const suppressClickTimerRef = useRef<number | null>(null);
  const onStepStackRef = useRef(onStepStack);
  onStepStackRef.current = onStepStack;
  const hasActiveStack = activeStack !== undefined;

  const clearSuppressNextClick = useCallback(() => {
    suppressNextClickRef.current = false;
    if (suppressClickTimerRef.current !== null) {
      window.clearTimeout(suppressClickTimerRef.current);
      suppressClickTimerRef.current = null;
    }
  }, []);

  const scheduleSuppressNextClick = useCallback(() => {
    clearSuppressNextClick();
    suppressNextClickRef.current = true;
    suppressClickTimerRef.current = window.setTimeout(() => {
      suppressNextClickRef.current = false;
      suppressClickTimerRef.current = null;
    }, 0);
  }, [clearSuppressNextClick]);

  useEffect(() => {
    const stage = stageRef.current;
    if (stage === null) {
      return;
    }

    const handleTouchStart = (event: TouchEvent) => {
      clearSuppressNextClick();
      if (event.touches.length !== 1 || isSwipeExcludedTarget(event.target)) {
        touchSwipeRef.current = null;
        return;
      }
      const touch = event.touches[0]!;
      touchSwipeRef.current = {
        touchId: touch.identifier,
        startX: touch.clientX,
        startY: touch.clientY,
        lastX: touch.clientX,
        lastY: touch.clientY,
        axisLock: "none",
      };
    };

    const handleTouchMove = (event: TouchEvent) => {
      const state = touchSwipeRef.current;
      if (state === null) {
        return;
      }
      if (event.touches.length !== 1) {
        touchSwipeRef.current = null;
        return;
      }
      const touch = findTouchById(event.touches, state.touchId);
      if (touch === null) {
        return;
      }
      state.lastX = touch.clientX;
      state.lastY = touch.clientY;
      if (state.axisLock === "none") {
        state.axisLock = resolveTouchSwipeAxisLock(
          touch.clientX - state.startX,
          touch.clientY - state.startY,
        );
      }
      if (state.axisLock === "horizontal") {
        event.preventDefault();
      }
    };

    const handleTouchEnd = (event: TouchEvent) => {
      const state = touchSwipeRef.current;
      if (state === null) {
        return;
      }
      const touch = findTouchById(event.changedTouches, state.touchId);
      if (touch === null) {
        return;
      }
      touchSwipeRef.current = null;
      if (state.axisLock === "vertical") {
        return;
      }
      const delta = evaluateHorizontalSwipeDelta(
        touch.clientX - state.startX,
        touch.clientY - state.startY,
      );
      if (delta !== 0) {
        scheduleSuppressNextClick();
        onStepStackRef.current(delta);
      }
    };

    const handleTouchCancel = () => {
      touchSwipeRef.current = null;
    };

    const handleWindowPointerEnd = (event: globalThis.PointerEvent) => {
      const start = pointerStartRef.current;
      if (start !== null && start.pointerId === event.pointerId) {
        pointerStartRef.current = null;
      }
    };

    stage.addEventListener("touchstart", handleTouchStart, { passive: true });
    stage.addEventListener("touchmove", handleTouchMove, { passive: false });
    stage.addEventListener("touchend", handleTouchEnd, { passive: true });
    stage.addEventListener("touchcancel", handleTouchCancel, { passive: true });
    window.addEventListener("pointerup", handleWindowPointerEnd);
    window.addEventListener("pointercancel", handleWindowPointerEnd);
    return () => {
      stage.removeEventListener("touchstart", handleTouchStart);
      stage.removeEventListener("touchmove", handleTouchMove);
      stage.removeEventListener("touchend", handleTouchEnd);
      stage.removeEventListener("touchcancel", handleTouchCancel);
      window.removeEventListener("pointerup", handleWindowPointerEnd);
      window.removeEventListener("pointercancel", handleWindowPointerEnd);
      pointerStartRef.current = null;
      clearSuppressNextClick();
    };
  }, [clearSuppressNextClick, hasActiveStack, scheduleSuppressNextClick]);

  if (activeStack === undefined) {
    return null;
  }

  const { startIndex: stackWindowStart, endIndex: stackWindowEnd } =
    computeStackRenderRange(activeIndex, visibleStacks.length);

  const handlePointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.pointerType === "touch" || event.button !== 0) {
      pointerStartRef.current = null;
      return;
    }
    clearSuppressNextClick();
    if (isSwipeExcludedTarget(event.target)) {
      pointerStartRef.current = null;
      return;
    }
    pointerStartRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
    };
  };

  const handlePointerUp = (event: PointerEvent<HTMLDivElement>) => {
    const start = pointerStartRef.current;
    if (start === null || start.pointerId !== event.pointerId) {
      return;
    }
    pointerStartRef.current = null;
    const delta = evaluateHorizontalSwipeDelta(
      event.clientX - start.startX,
      event.clientY - start.startY,
    );
    if (delta !== 0) {
      scheduleSuppressNextClick();
      onStepStack(delta);
    }
  };

  const handlePointerCancel = () => {
    pointerStartRef.current = null;
  };

  const handleClickCapture = (event: MouseEvent<HTMLDivElement>) => {
    if (event.detail === 0) {
      return;
    }
    if (suppressNextClickRef.current) {
      clearSuppressNextClick();
      event.preventDefault();
      event.stopPropagation();
    }
  };

  return (
    <div
      ref={stageRef}
      data-testid="library-kinetic-stage"
      data-layer-depth={depth}
      data-active-stack-id={activeStack.id}
      data-reduced-motion={String(prefersReducedMotion)}
      onPointerDown={handlePointerDown}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerCancel}
      onClickCapture={handleClickCapture}
      className="library-stage min-h-0 flex-1"
    >
      <div aria-hidden="true" className="floor-rails" />

      <div
        className={`stacks-layer ${layerAnimClass}`.trim()}
        data-testid="library-stacks-layer"
      >
        {visibleStacks
          .slice(stackWindowStart, stackWindowEnd + 1)
          .map((stack, localIndex) => {
            const index = stackWindowStart + localIndex;
            const offset = index - activeIndex;
            const pos = computeStackTransform(offset, resolvedIsTabletOrWider);
            const isActive = offset === 0;
            const isHidden = pos.opacity === 0;
            const countLabel = formatStackSummaryCount(stack);

            return (
              <section
                key={stack.id}
                data-testid="library-stack-unit"
                data-stack-id={stack.id}
                data-rel={pos.rel}
                aria-label={stack.title}
                inert={isHidden ? true : undefined}
                className={`stack-unit${isHidden ? " pointer-events-none" : ""}`}
                style={{
                  transform: pos.transform,
                  opacity: pos.opacity,
                  zIndex: pos.zIndex,
                  filter: pos.filter,
                  willChange: isHidden ? undefined : "transform, opacity",
                }}
              >
                <div className="stack-front">
                  <div aria-hidden="true" className="stack-top-light" />

                  {isActive ? (
                    <div className="flex min-h-0 flex-1 flex-col">
                      <ActiveStackHeader
                        stack={stack}
                        countLabel={countLabel}
                        sortOrder={sortOrder}
                        manageButtonRef={manageButtonRef}
                        onChangeSortOrder={onChangeSortOrder}
                        onOpenManageCollections={onOpenManageCollections}
                      />

                      <div
                        ref={scrollContainerRef}
                        data-testid="library-active-shelf-scroll"
                        onScroll={(event) => {
                          const nextScrollTop = clampShelfScrollTop(
                            event.currentTarget.scrollTop,
                            maxScrollTop,
                          );
                          lastReportedScrollRef.current = {
                            shelfKey: resolvedActiveShelfKey,
                            scrollTop: nextScrollTop,
                          };
                          setScrollTop(nextScrollTop);
                          onShelfScrollTopChange?.(nextScrollTop);
                        }}
                        className={`min-h-0 flex-1 touch-pan-y overflow-y-auto overscroll-contain ${
                          activeVirtualWindow !== null ? "p-0" : "p-3 sm:p-4"
                        }`}
                      >
                        {stack.kind === "books" ? (
                          stack.items.length > 0 ? (
                            <VirtualBookShelfTiers
                              items={stack.items}
                              virtualWindow={activeVirtualWindow!}
                              warpHighlightSeriesId={warpHighlightSeriesId}
                              onSelectSeries={onSelectBook}
                            />
                          ) : (
                            <ActiveBooksEmptyState
                              stack={stack}
                              depth={depth}
                              hasActiveFilter={hasActiveFilter}
                              manageButtonRef={manageButtonRef}
                              brokenCollectionEditButtonRef={
                                brokenCollectionEditButtonRef
                              }
                              onEditBrokenSmartCollection={
                                onEditBrokenSmartCollection
                              }
                              onClearFilter={onClearFilter}
                              onOpenManageCollections={onOpenManageCollections}
                              onRiseToL1={onRiseToL1}
                            />
                          )
                        ) : (
                          <LibraryDirectoryBayList
                            stackId={stack.id}
                            subBays={stack.children}
                            virtualWindow={activeVirtualWindow ?? undefined}
                            observeCovers={true}
                            hasActiveFilter={hasActiveFilter}
                            onSelectSubBay={(l2StackId) =>
                              onDiveIntoSubBay(stack.id, l2StackId)
                            }
                            onOpenManageCollections={onOpenManageCollections}
                            onClearFilter={onClearFilter}
                            manageButtonRef={manageButtonRef}
                          />
                        )}
                      </div>
                    </div>
                  ) : (
                    <WaitingStackContent
                      stack={stack}
                      countLabel={countLabel}
                      isHidden={isHidden}
                      onSelectStack={onSelectStack}
                    />
                  )}
                </div>
              </section>
            );
          })}
      </div>

      <button
        type="button"
        data-testid="stage-nav-prev"
        aria-label="前の書架へ"
        disabled={activeIndex <= 0}
        onClick={() => onStepStack(-1)}
        className="stage-floating-nav absolute left-2 top-1/2 z-30 hidden h-12 w-9 -translate-y-1/2 touch-manipulation items-center justify-center rounded-xl border border-[#d9a05b]/35 bg-slate-950/80 text-lg text-amber-200 shadow-lg transition-all hover:border-[#d9a05b]/70 hover:bg-slate-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#d9a05b]/70 disabled:cursor-not-allowed disabled:opacity-30 md:flex"
      >
        ‹
      </button>

      <button
        type="button"
        data-testid="stage-nav-next"
        aria-label="次の書架へ"
        disabled={activeIndex >= visibleStacks.length - 1}
        onClick={() => onStepStack(1)}
        className="stage-floating-nav absolute right-2 top-1/2 z-30 hidden h-12 w-9 -translate-y-1/2 touch-manipulation items-center justify-center rounded-xl border border-[#d9a05b]/35 bg-slate-950/80 text-lg text-amber-200 shadow-lg transition-all hover:border-[#d9a05b]/70 hover:bg-slate-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#d9a05b]/70 disabled:cursor-not-allowed disabled:opacity-30 md:flex"
      >
        ›
      </button>
    </div>
  );
}
