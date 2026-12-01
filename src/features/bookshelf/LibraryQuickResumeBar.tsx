import type { ReactNode } from "react";
import { CoverThumbnail } from "../../shared/ui/CoverThumbnail";
import type { EntranceQuickResumeItem } from "./bookshelfViewModel";

export interface LibraryQuickResumeBarProps {
  readonly item: EntranceQuickResumeItem | null;
  readonly onQuickRead: (seriesId: string, volumeId: string) => void;
}

export function LibraryQuickResumeBar({
  item,
  onQuickRead,
}: LibraryQuickResumeBarProps): ReactNode {
  if (item === null) {
    return null;
  }

  const progressText =
    item.kind === "continue"
      ? item.progressPercent !== null
        ? `進捗 ${item.progressPercent}%`
        : "読書中"
      : "前巻読了 ・ 次巻";

  const actionLabel = item.kind === "continue" ? "▶ 続き" : "▶ 次巻";

  return (
    <button
      type="button"
      data-testid="library-quick-resume-bar"
      onClick={() => onQuickRead(item.seriesId, item.volume.id)}
      className="group flex w-full touch-manipulation items-center gap-3 rounded-xl border border-[#d9a05b]/40 bg-slate-900/90 p-2.5 text-left shadow-lg transition-all hover:border-[#d9a05b]/75 hover:bg-slate-900 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#d9a05b]/70 active:scale-[0.99] sm:gap-3.5 sm:p-3"
    >
      <div
        className="w-10 shrink-0 sm:w-11"
        {...(item.volume.coverStatus === "pending"
          ? { "data-cover-volume-id": item.volume.id }
          : {})}
      >
        <CoverThumbnail
          coverBlob={item.volume.coverBlob}
          coverStatus={item.volume.coverStatus}
          title={item.seriesTitle}
        />
      </div>
      <div className="min-w-0 flex-1">
        <div className="truncate font-mono text-[10px] tracking-wide text-amber-300/90">
          さっき読んでいた本（1タップ再開）
        </div>
        <div className="mt-0.5 truncate text-xs font-bold text-slate-100 sm:text-sm">
          {item.seriesTitle} {item.volume.volumeLabel}
        </div>
        <div className="mt-0.5 truncate text-[11px] text-slate-400">
          {item.wingName} ・ {progressText}
        </div>
      </div>
      <span
        className="shrink-0 whitespace-nowrap rounded-lg border border-[#f6d59e] px-2.5 py-1.5 text-[11px] font-bold tracking-wide text-[#161007] shadow-md transition-transform group-hover:brightness-110 sm:px-3"
        style={{
          background:
            "linear-gradient(135deg, #e7bc7c 0%, #b67d39 48%, #8f5e24 100%)",
        }}
      >
        {actionLabel}
      </span>
    </button>
  );
}
