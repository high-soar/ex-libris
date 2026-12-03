import type { ReactNode, RefObject } from "react";
import type {
  LibraryL1StackId,
  LibrarySubBayItem,
} from "../../shared/bookshelf/libraryStackModel";
import {
  computeVirtualShelfWindow,
  DIRECTORY_SHELF_FOOTER_HEIGHT_PX,
  DIRECTORY_SHELF_TIER_HEIGHT_PX,
  type VirtualShelfWindow,
} from "../../shared/bookshelf/virtualShelfMath";
import { CoverThumbnail } from "../../shared/ui/CoverThumbnail";

export interface LibraryDirectoryBayListProps {
  readonly stackId: LibraryL1StackId;
  readonly subBays: readonly LibrarySubBayItem[];
  readonly virtualWindow?: VirtualShelfWindow;
  readonly observeCovers?: boolean;
  readonly hasActiveFilter?: boolean;
  readonly onSelectSubBay: (l2StackId: string) => void;
  readonly onOpenManageCollections?: () => void;
  readonly onClearFilter?: () => void;
  readonly manageButtonRef?: RefObject<HTMLButtonElement | null>;
}

export function LibraryDirectoryBayList({
  stackId,
  subBays,
  virtualWindow,
  observeCovers = true,
  hasActiveFilter = false,
  onSelectSubBay,
  onOpenManageCollections,
  onClearFilter,
  manageButtonRef,
}: LibraryDirectoryBayListProps): ReactNode {
  if (subBays.length === 0) {
    return (
      <div
        data-testid="library-directory-bay-list"
        className="flex min-h-[220px] items-center justify-center p-4"
      >
        <div
          data-testid="library-directory-empty-state"
          className="flex max-w-md flex-col items-center gap-3 rounded-2xl border border-slate-800/90 bg-slate-950/70 px-6 py-7 text-center"
        >
          {stackId === "my-shelves" ? (
            <>
              <p className="text-sm font-semibold text-slate-100">
                まだマイ書架（コレクション）がありません
              </p>
              <p className="text-xs leading-relaxed text-slate-400">
                カスタム棚の作成や検索条件からのスマート棚保存で、お気に入りの小書架をまとめられます。
              </p>
              <button
                ref={manageButtonRef}
                type="button"
                data-testid="bookshelf-manage-collections-button"
                onClick={onOpenManageCollections}
                className="brass-plaque touch-manipulation rounded-xl px-4 py-2 text-xs transition-all hover:brightness-110 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#d9a05b]/70"
              >
                棚を管理
              </button>
            </>
          ) : hasActiveFilter ? (
            <>
              <p className="text-sm font-semibold text-slate-100">
                絞り込み条件に一致する詳細棚がありません
              </p>
              <p className="text-xs leading-relaxed text-slate-400">
                検索フィルタを解除すると、この書架の全詳細棚を再表示できます。
              </p>
              <button
                type="button"
                data-testid="bookshelf-filter-empty-clear-button"
                onClick={onClearFilter}
                className="touch-manipulation rounded-xl border border-slate-700 bg-slate-800 px-4 py-2 text-xs font-medium text-slate-100 transition-colors hover:bg-slate-700"
              >
                絞り込みを解除
              </button>
            </>
          ) : (
            <p className="text-xs text-slate-400">
              この書架に表示できる詳細棚がありません。
            </p>
          )}
        </div>
      </div>
    );
  }

  const effectiveWindow =
    virtualWindow ??
    computeVirtualShelfWindow({
      totalItemCount: subBays.length,
      columns: 1,
      tierHeightPx: DIRECTORY_SHELF_TIER_HEIGHT_PX,
      scrollTop: 0,
      viewportHeightPx: subBays.length * DIRECTORY_SHELF_TIER_HEIGHT_PX,
      overscanTiers: 0,
      footerHeightPx: DIRECTORY_SHELF_FOOTER_HEIGHT_PX,
    });

  const tierIndices: number[] = [];
  for (
    let tierIndex = effectiveWindow.startTier;
    tierIndex <= effectiveWindow.endTier;
    tierIndex += 1
  ) {
    tierIndices.push(tierIndex);
  }

  return (
    <div
      data-testid="library-directory-bay-list"
      className="relative w-full"
      style={{ height: effectiveWindow.totalHeightPx }}
    >
      <div
        style={{ transform: `translateY(${effectiveWindow.offsetTopPx}px)` }}
      >
        {tierIndices.map((tierIndex) => {
          const startIdx = tierIndex * effectiveWindow.columns;
          const tierBays = subBays.slice(
            startIdx,
            startIdx + effectiveWindow.columns,
          );

          return (
            <div
              key={tierIndex}
              data-testid="directory-shelf-tier"
              data-tier-index={tierIndex}
              className="shelf-tier"
              style={{ height: effectiveWindow.tierHeightPx }}
            >
              <div
                className="grid gap-3 pb-[5px]"
                style={{
                  gridTemplateColumns: `repeat(${effectiveWindow.columns}, minmax(0, 1fr))`,
                }}
              >
                {tierBays.map((bay) => {
                  const previews = bay.previewVolumes.slice(0, 3);
                  const collectionMeta = bay.collectionMeta;

                  return (
                    <button
                      key={bay.id}
                      type="button"
                      data-testid="library-sub-bay-card"
                      data-l2-stack-id={bay.id}
                      onClick={() => onSelectSubBay(bay.id)}
                      className="group flex h-[84px] w-full touch-manipulation items-center gap-3 rounded-xl border border-[#d9a05b]/25 bg-gradient-to-b from-[#1c2434]/95 to-[#111722]/95 px-3 py-2 text-left shadow-lg transition-all hover:-translate-y-0.5 hover:border-[#d9a05b]/60 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#d9a05b]/70 active:scale-[0.985]"
                    >
                      {previews.length > 0 ? (
                        <div className="flex shrink-0 -space-x-3 pr-2">
                          {previews.map((vol) => (
                            <div
                              key={vol.id}
                              className="w-9 shrink-0 shadow-md sm:w-10"
                              {...(observeCovers &&
                              vol.coverStatus === "pending"
                                ? { "data-cover-volume-id": vol.id }
                                : {})}
                            >
                              <CoverThumbnail
                                coverBlob={vol.coverBlob}
                                coverStatus={vol.coverStatus}
                                title={vol.volumeLabel}
                              />
                            </div>
                          ))}
                        </div>
                      ) : (
                        <div
                          data-testid="library-sub-bay-empty-preview"
                          className="flex aspect-[5/7] w-10 shrink-0 items-center justify-center rounded-lg border border-dashed border-slate-700/80 bg-slate-950/70 font-mono text-[10px] text-slate-500"
                        >
                          0冊
                        </div>
                      )}

                      <div className="min-w-0 flex-1">
                        <div className="mb-1 flex flex-wrap items-center gap-1.5">
                          <span className="brass-plaque-dark rounded px-1.5 py-0.5 font-mono text-[10px] font-semibold">
                            {bay.code}
                          </span>
                          <span className="font-mono text-[11px] text-amber-200/85">
                            {bay.countLabel}
                          </span>
                          {collectionMeta !== undefined && (
                            <span className="rounded border border-slate-700 bg-slate-900 px-1.5 py-0.5 text-[10px] font-medium text-slate-300">
                              {collectionMeta.collectionKind === "smart"
                                ? "スマート"
                                : "手動"}
                            </span>
                          )}
                          {collectionMeta?.isBrokenSmartFilter === true && (
                            <span
                              data-testid="library-sub-bay-broken-badge"
                              className="rounded border border-rose-500/50 bg-rose-950/70 px-1.5 py-0.5 text-[10px] font-semibold text-rose-200"
                            >
                              条件破損
                            </span>
                          )}
                        </div>
                        <div className="truncate text-sm font-bold text-slate-100">
                          {bay.title}
                        </div>
                        <div className="mt-0.5 truncate text-[11px] text-slate-400">
                          {bay.description}
                        </div>
                      </div>

                      <span
                        aria-hidden="true"
                        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-[#d9a05b]/30 bg-[#d9a05b]/10 text-xs text-amber-200 transition-transform group-hover:translate-x-0.5"
                      >
                        →
                      </span>
                    </button>
                  );
                })}
              </div>
              <div aria-hidden="true" className="shelf-plank" />
            </div>
          );
        })}
      </div>
    </div>
  );
}
