import type { ReactNode, RefObject } from "react";
import type { EvaluatedCollectionItem } from "../../shared/bookshelf/collectionEvaluation";

export interface BookshelfCollectionBarProps {
  readonly items: readonly EvaluatedCollectionItem[];
  readonly totalSeriesCount: number;
  readonly selectedCollectionId: string | null;
  readonly manageButtonRef?: RefObject<HTMLButtonElement | null>;
  readonly onSelectCollection: (collectionId: string | null) => void;
  readonly onOpenManager: () => void;
}

export function BookshelfCollectionBar({
  items,
  totalSeriesCount,
  selectedCollectionId,
  manageButtonRef,
  onSelectCollection,
  onOpenManager,
}: BookshelfCollectionBarProps): ReactNode {
  const isAllSelected = selectedCollectionId === null;

  return (
    <nav
      data-testid="bookshelf-collection-bar"
      aria-label="コレクション絞り込み"
      className="flex w-full items-center gap-2 rounded-2xl border border-slate-800 bg-slate-900/80 px-3 py-2.5 shadow-sm sm:px-4"
    >
      <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto pb-0.5">
        <button
          type="button"
          data-testid="collection-pill-all"
          aria-pressed={isAllSelected}
          onClick={() => onSelectCollection(null)}
          className={`inline-flex shrink-0 items-center gap-1.5 touch-manipulation whitespace-nowrap rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
            isAllSelected
              ? "border-indigo-400 bg-indigo-500/25 text-indigo-100"
              : "border-slate-700 bg-slate-950/70 text-slate-300 hover:bg-slate-800"
          }`}
        >
          <span>すべて</span>
          <span className="rounded-full bg-slate-950/60 px-1.5 py-0.5 text-[10px] font-semibold text-slate-200">
            {totalSeriesCount}
          </span>
        </button>

        {items.map((item) => {
          const isSelected = selectedCollectionId === item.collection.id;
          const isSmart = item.collection.kind === "smart";
          return (
            <button
              key={item.collection.id}
              type="button"
              data-testid="collection-pill"
              data-collection-id={item.collection.id}
              data-collection-kind={item.collection.kind}
              aria-pressed={isSelected}
              onClick={() => onSelectCollection(item.collection.id)}
              className={`inline-flex shrink-0 items-center gap-1.5 touch-manipulation whitespace-nowrap rounded-full border px-3 py-1 text-xs font-medium transition-colors ${
                isSelected
                  ? "border-indigo-400 bg-indigo-500/25 text-indigo-100"
                  : "border-slate-700 bg-slate-950/70 text-slate-300 hover:bg-slate-800"
              }`}
            >
              <span
                className={`rounded px-1 py-0.5 text-[10px] font-semibold ${
                  isSmart
                    ? "bg-sky-500/20 text-sky-200"
                    : "bg-slate-800 text-slate-300"
                }`}
              >
                {isSmart ? "スマート" : "手動"}
              </span>
              <span>{item.collection.name}</span>
              <span className="rounded-full bg-slate-950/60 px-1.5 py-0.5 text-[10px] font-semibold text-slate-200">
                {item.seriesCount}
              </span>
              {item.isBrokenSmartFilter && (
                <span
                  data-testid="collection-pill-broken-badge"
                  className="rounded-full border border-amber-500/50 bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-amber-200"
                >
                  条件破損
                </span>
              )}
            </button>
          );
        })}
      </div>

      <button
        ref={manageButtonRef}
        type="button"
        data-testid="bookshelf-manage-collections-button"
        onClick={onOpenManager}
        className="shrink-0 whitespace-nowrap touch-manipulation rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:bg-slate-700"
      >
        棚を管理
      </button>
    </nav>
  );
}
