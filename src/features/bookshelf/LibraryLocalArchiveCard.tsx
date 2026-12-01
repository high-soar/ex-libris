import type { ReactNode } from "react";

export interface LibraryLocalArchiveCardProps {
  readonly isDragActive?: boolean;
  readonly onOpenLocalZip: () => void;
}

export function LibraryLocalArchiveCard({
  isDragActive = false,
  onOpenLocalZip,
}: LibraryLocalArchiveCardProps): ReactNode {
  const surfaceClass = isDragActive
    ? "border-[#d9a05b]/75 bg-[#d9a05b]/10"
    : "border-slate-800/90 bg-slate-900/60";

  return (
    <section
      data-testid="library-local-archive-card"
      data-drag-active={isDragActive ? "true" : "false"}
      className={`flex flex-col gap-3 rounded-xl border p-3.5 transition-colors sm:flex-row sm:items-center sm:justify-between sm:p-4 ${surfaceClass}`}
    >
      <div className="min-w-0">
        <p className="font-mono text-[10px] uppercase tracking-wider text-slate-400">
          LOCAL ARCHIVE
        </p>
        <p className="mt-0.5 text-xs font-medium text-slate-200">
          端末内のローカル書庫（.zip / .cbz）を一時閲覧
        </p>
      </div>
      <button
        type="button"
        data-testid="open-local-zip-button"
        onClick={onOpenLocalZip}
        className="w-full shrink-0 touch-manipulation rounded-lg border border-[#d9a05b]/40 bg-slate-950/80 px-3.5 py-2 text-xs font-semibold text-amber-200 transition-colors hover:border-[#d9a05b]/80 hover:bg-slate-800/90 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#d9a05b]/70 sm:w-auto"
      >
        端末内の ZIP / CBZ を開く
      </button>
    </section>
  );
}
