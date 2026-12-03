import type { ReactNode } from "react";
import {
  BOOK_SHELF_COLUMN_GAP_PX,
  type VirtualShelfWindow,
} from "../../shared/bookshelf/virtualShelfMath";
import { CoverThumbnail } from "../../shared/ui/CoverThumbnail";
import type { BookshelfSeriesCardItem } from "./bookshelfViewModel";

export interface VirtualBookShelfTiersProps {
  readonly items: readonly BookshelfSeriesCardItem[];
  readonly virtualWindow: VirtualShelfWindow;
  readonly warpHighlightSeriesId?: string | null;
  readonly onSelectSeries: (
    seriesId: string,
    triggerElement?: HTMLElement | null,
  ) => void;
}

function resolveTileProgressPercent(
  item: BookshelfSeriesCardItem,
): number | null {
  if (item.readStatus === "completed") {
    return 100;
  }
  if (item.readStatus === "reading") {
    const rawPercent =
      item.quickLaunchProgressPercent ??
      (item.volumeCount > 0
        ? Math.round((item.completedCount / item.volumeCount) * 100)
        : 0);
    return Math.min(100, Math.max(0, rawPercent));
  }
  return null;
}

export function VirtualBookShelfTiers({
  items,
  virtualWindow,
  warpHighlightSeriesId = null,
  onSelectSeries,
}: VirtualBookShelfTiersProps): ReactNode {
  const tierIndices: number[] = [];
  for (
    let tierIndex = virtualWindow.startTier;
    tierIndex <= virtualWindow.endTier;
    tierIndex += 1
  ) {
    tierIndices.push(tierIndex);
  }

  const showBottomMarker =
    virtualWindow.tierCount > 0 &&
    virtualWindow.endTier === virtualWindow.tierCount - 1;

  return (
    <div
      data-testid="virtual-book-shelf"
      className="relative w-full"
      style={{ height: virtualWindow.totalHeightPx }}
    >
      <div style={{ transform: `translateY(${virtualWindow.offsetTopPx}px)` }}>
        {tierIndices.map((tierIndex) => {
          const startIdx = tierIndex * virtualWindow.columns;
          const tierItems = items.slice(
            startIdx,
            startIdx + virtualWindow.columns,
          );

          return (
            <div
              key={tierIndex}
              data-testid="shelf-tier"
              data-tier-index={tierIndex}
              className="shelf-tier"
              style={{ height: virtualWindow.tierHeightPx }}
            >
              <div
                className="grid items-end pb-[6px]"
                style={{
                  gridTemplateColumns: `repeat(${virtualWindow.columns}, minmax(0, 1fr))`,
                  gap: `${BOOK_SHELF_COLUMN_GAP_PX}px`,
                }}
              >
                {tierItems.map((item) => {
                  const isHighlighted = warpHighlightSeriesId === item.seriesId;
                  const progressPercent = resolveTileProgressPercent(item);

                  return (
                    <button
                      key={item.seriesId}
                      type="button"
                      data-testid="shelf-book-tile"
                      data-series-id={item.seriesId}
                      data-warp-highlighted={isHighlighted ? "true" : undefined}
                      data-cover-volume-id={
                        item.representativeVolume.coverStatus === "pending"
                          ? item.representativeVolume.id
                          : undefined
                      }
                      aria-label={item.title}
                      onClick={(event) =>
                        onSelectSeries(item.seriesId, event.currentTarget)
                      }
                      className={`book-cover-frame group block aspect-[5/7] w-full touch-manipulation text-left transition-transform duration-150 hover:-translate-y-1 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#f6d59e] active:scale-[0.98] ${
                        isHighlighted ? "book-tile-warp-highlight" : ""
                      }`}
                    >
                      <CoverThumbnail
                        coverBlob={item.representativeVolume.coverBlob}
                        coverStatus={item.representativeVolume.coverStatus}
                        title={item.title}
                        variant="shelf-tile"
                      />
                      <span
                        data-testid="shelf-book-volume-count"
                        className="pointer-events-none absolute left-1 top-1 rounded bg-slate-950/85 px-1.5 py-0.5 font-mono text-[10px] font-semibold leading-none text-amber-100 shadow-sm"
                      >
                        全{item.volumeCount}巻
                      </span>
                      {item.readStatus === "completed" && (
                        <span
                          data-testid="shelf-book-completed-badge"
                          className="pointer-events-none absolute right-1 top-1 rounded bg-emerald-500/90 px-1.5 py-0.5 text-[10px] font-bold leading-none text-slate-950 shadow-sm"
                        >
                          済
                        </span>
                      )}
                      <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-slate-950/95 via-slate-950/80 to-transparent px-1.5 pb-2 pt-5">
                        <p className="line-clamp-2 break-words text-[11px] font-semibold leading-tight text-slate-100 drop-shadow">
                          {item.title}
                        </p>
                      </div>
                      {progressPercent !== null && (
                        <div
                          data-testid="shelf-book-progress-bar"
                          aria-hidden="true"
                          className="pointer-events-none absolute inset-x-0 bottom-0 h-1 bg-slate-950/75"
                        >
                          <div
                            data-testid="shelf-book-progress-fill"
                            style={{ width: `${progressPercent}%` }}
                            className={`h-full ${
                              item.readStatus === "completed"
                                ? "bg-emerald-400"
                                : "bg-amber-400"
                            }`}
                          />
                        </div>
                      )}
                    </button>
                  );
                })}
              </div>
              <div aria-hidden="true" className="shelf-plank" />
            </div>
          );
        })}
        {showBottomMarker && (
          <div
            data-testid="shelf-bottom-marker"
            className="flex h-9 items-center justify-center font-mono text-[11px] tracking-widest text-amber-200/55"
          >
            — 棚の最下段 —
          </div>
        )}
      </div>
    </div>
  );
}
