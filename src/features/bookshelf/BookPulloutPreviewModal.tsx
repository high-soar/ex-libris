import { type ReactNode, type RefObject, useEffect, useRef } from "react";
import { CoverThumbnail } from "../../shared/ui/CoverThumbnail";
import { useModalFocusTrap } from "../../shared/ui/useModalFocusTrap";
import type { BookshelfSeriesCardItem } from "./bookshelfViewModel";

export interface BookPulloutPreviewModalProps {
  readonly item: BookshelfSeriesCardItem | null;
  readonly wingName: string;
  readonly fallbackFocusRef?: RefObject<HTMLElement | null>;
  readonly onQuickRead: (seriesId: string, volumeId: string) => void;
  readonly onOpenDetail: (seriesId: string) => void;
  readonly onClose: () => void;
}

const TITLE_ID = "book-pullout-preview-title";
const MAX_PREVIEW_TAGS = 3;

function formatReadStatusBadge(item: BookshelfSeriesCardItem): {
  readonly label: string;
  readonly className: string;
} {
  if (item.readStatus === "completed") {
    return {
      label: `読了 (${item.volumeCount}/${item.volumeCount}巻)`,
      className: "border-emerald-500/40 bg-emerald-500/15 text-emerald-300",
    };
  }
  if (item.readStatus === "reading") {
    const progressSuffix =
      item.quickLaunchProgressPercent !== null
        ? `・${item.quickLaunchVolume.volumeLabel} ${item.quickLaunchProgressPercent}%`
        : "";
    return {
      label: `読書中 (${item.completedCount}/${item.volumeCount}巻${progressSuffix})`,
      className: "border-amber-400/45 bg-amber-500/15 text-amber-200",
    };
  }
  return {
    label: "未読",
    className: "border-slate-700 bg-slate-800/80 text-slate-300",
  };
}

export function BookPulloutPreviewModal({
  item,
  wingName,
  fallbackFocusRef,
  onQuickRead,
  onOpenDetail,
  onClose,
}: BookPulloutPreviewModalProps): ReactNode {
  const isOpen = item !== null;
  const dialogRef = useRef<HTMLElement | null>(null);

  useModalFocusTrap({ isOpen, containerRef: dialogRef, fallbackFocusRef });

  useEffect(() => {
    if (!isOpen) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== "Escape") {
        return;
      }
      event.preventDefault();
      onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [isOpen, onClose]);

  if (item === null) {
    return null;
  }

  const displayedTags = item.tags
    .map((tag) => tag.trim())
    .filter((tag) => tag.length > 0)
    .slice(0, MAX_PREVIEW_TAGS);
  const authorsLabel = item.authors.join(" / ");
  const statusBadge = formatReadStatusBadge(item);

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center p-0 sm:p-4">
      <div
        data-testid="book-pullout-preview-backdrop"
        aria-hidden="true"
        onClick={onClose}
        className="fixed inset-0 touch-none bg-slate-950/80"
      />
      <section
        ref={dialogRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby={TITLE_ID}
        data-testid="book-pullout-preview-modal"
        data-series-id={item.seriesId}
        style={{
          paddingBottom: "calc(1.25rem + env(safe-area-inset-bottom, 0px))",
        }}
        className="relative z-10 w-full max-w-lg overflow-hidden overscroll-contain rounded-t-2xl border border-[#d9a05b]/35 bg-gradient-to-b from-[#1a2232] to-[#0f1520] px-5 pt-3.5 text-slate-100 shadow-2xl focus:outline-none sm:rounded-2xl"
      >
        <div
          aria-hidden="true"
          className="mx-auto mb-3.5 h-1 w-10 rounded-full bg-amber-200/25"
        />

        <div className="flex items-start gap-4">
          <div className="w-24 shrink-0">
            <CoverThumbnail
              coverBlob={item.representativeVolume.coverBlob}
              coverStatus={item.representativeVolume.coverStatus}
              title={item.title}
            />
          </div>

          <div className="min-w-0 flex-1">
            <div
              data-testid="book-pullout-preview-meta-header"
              className="flex flex-wrap items-center gap-1.5"
            >
              <span className="brass-plaque-dark rounded px-1.5 py-0.5 text-[10px] font-semibold">
                {wingName}
              </span>
              {displayedTags.map((tag) => (
                <span
                  key={tag}
                  className="rounded border border-slate-700/80 bg-slate-900/90 px-1.5 py-0.5 text-[10px] font-medium text-slate-300"
                >
                  #{tag}
                </span>
              ))}
            </div>

            <h2
              id={TITLE_ID}
              data-testid="book-pullout-preview-title"
              className="mt-1.5 line-clamp-2 text-base font-bold leading-snug text-white"
            >
              {item.title}
            </h2>

            {authorsLabel.length > 0 && (
              <p
                data-testid="book-pullout-preview-authors"
                className="mt-1 truncate text-xs text-slate-300"
              >
                {authorsLabel}
              </p>
            )}

            <div
              data-testid="book-pullout-preview-badges"
              className="mt-2.5 flex flex-wrap items-center gap-1.5 text-[11px]"
            >
              <span className="rounded-full border border-slate-700 bg-slate-900/80 px-2 py-0.5 font-mono text-slate-200">
                全 {item.volumeCount} 巻
              </span>
              <span
                className={`rounded-full border px-2 py-0.5 font-medium ${statusBadge.className}`}
              >
                {statusBadge.label}
              </span>
            </div>
          </div>
        </div>

        <div className="mt-4 flex flex-col gap-2">
          <button
            type="button"
            data-testid="book-pullout-preview-quick-read"
            onClick={() => onQuickRead(item.seriesId, item.quickLaunchVolumeId)}
            className="brass-plaque w-full touch-manipulation rounded-xl px-4 py-2.5 text-sm transition-all hover:brightness-110 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#f6d59e]"
          >
            ▶ {item.quickLaunchLabel}
          </button>

          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              data-testid="book-pullout-preview-open-detail"
              onClick={() => onOpenDetail(item.seriesId)}
              className="touch-manipulation rounded-xl border border-slate-700 bg-slate-800/90 px-3 py-2 text-xs font-semibold text-slate-100 transition-colors hover:bg-slate-700 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400"
            >
              詳細・巻一覧
            </button>
            <button
              type="button"
              data-testid="book-pullout-preview-close"
              onClick={onClose}
              className="touch-manipulation rounded-xl border border-slate-700/80 bg-slate-900/90 px-3 py-2 text-xs font-medium text-slate-300 transition-colors hover:bg-slate-800 hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-slate-400"
            >
              棚に戻す
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}
