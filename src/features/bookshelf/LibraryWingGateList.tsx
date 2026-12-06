import type { ReactNode } from "react";
import {
  getWingIconPresetMeta,
  getWingThemePresetMeta,
} from "../../shared/bookshelf/wingTheme";
import { CoverThumbnail } from "../../shared/ui/CoverThumbnail";
import type { LibraryWingGateItem } from "./bookshelfViewModel";

export interface LibraryWingGateListProps {
  readonly items: readonly LibraryWingGateItem[];
  readonly totalSeriesCount: number;
  readonly totalVolumeCount: number;
  readonly onSelectWing: (folderId: string) => void;
}

export function LibraryWingGateList({
  items,
  totalSeriesCount,
  totalVolumeCount,
  onSelectWing,
}: LibraryWingGateListProps): ReactNode {
  return (
    <section
      data-testid="library-wing-gate-list"
      className="flex flex-col gap-4"
    >
      <div className="flex flex-wrap items-end justify-between gap-2">
        <div className="min-w-0">
          <p className="font-mono text-[10px] uppercase tracking-widest text-[#d9a05b]/85">
            PRIVATE HIGH-SPEED LIBRARY
          </p>
          <h1 className="mt-0.5 text-lg font-bold tracking-tight text-slate-100 sm:text-xl">
            書庫エントランス
          </h1>
          <p className="mt-0.5 text-xs text-slate-400">
            入りたい館（ルートフォルダ）を選んでください
          </p>
        </div>
        <span
          data-testid="library-entrance-total-badge"
          className="shrink-0 rounded-full border border-[#d9a05b]/35 bg-[#d9a05b]/10 px-3 py-1 font-mono text-xs font-medium text-amber-200/90"
        >
          全 {totalSeriesCount} 作品 / {totalVolumeCount} 冊
        </span>
      </div>

      <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2">
        {items.map((item) => {
          const themeMeta = getWingThemePresetMeta(item.themePreset);
          const iconMeta = getWingIconPresetMeta(item.iconPreset);
          const previews = item.previewVolumes.slice(0, 3);

          return (
            <button
              key={item.folderId}
              type="button"
              data-testid="library-wing-gate-card"
              data-root-folder-id={item.folderId}
              onClick={() => onSelectWing(item.folderId)}
              className="group relative flex w-full touch-manipulation flex-col overflow-hidden rounded-2xl border bg-gradient-to-br from-[#1a2230]/95 to-[#0d121c] text-left shadow-xl transition-all hover:-translate-y-0.5 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#d9a05b]/70 active:scale-[0.985]"
              style={{
                borderColor: themeMeta.gateGlow,
                boxShadow: `0 14px 28px rgba(0, 0, 0, 0.55), 0 0 18px ${themeMeta.wingLight}`,
              }}
            >
              <div
                aria-hidden="true"
                className="h-[3px] w-full shrink-0 opacity-90"
                style={{
                  background: `linear-gradient(90deg, transparent 5%, ${themeMeta.accentColor} 35%, #fff5df 50%, ${themeMeta.accentColor} 65%, transparent 95%)`,
                }}
              />
              <div className="flex w-full items-center gap-3 p-3.5 sm:gap-4 sm:p-4">
                {previews.length > 0 ? (
                  <div className="flex shrink-0 -space-x-3 pr-2">
                    {previews.map((vol) => (
                      <div
                        key={vol.id}
                        className="w-10 shrink-0 shadow-md sm:w-11"
                        {...(vol.coverStatus === "pending"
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
                    data-testid="library-wing-gate-empty-preview"
                    className="flex aspect-[5/7] w-11 shrink-0 items-center justify-center rounded-lg border border-dashed border-slate-700/80 bg-slate-950/70 text-[10px] font-mono text-slate-500"
                  >
                    0冊
                  </div>
                )}

                <div className="min-w-0 flex-1">
                  <div className="mb-1 flex flex-wrap items-center gap-1.5">
                    <span
                      className="rounded border border-white/10 bg-black/50 px-1.5 py-0.5 font-mono text-[9px] tracking-wider"
                      style={{ color: themeMeta.accentColor }}
                    >
                      {iconMeta.plateLabel}
                    </span>
                    {item.isSecret === true && (
                      <span
                        data-testid="library-wing-secret-badge"
                        className="rounded border border-violet-400/40 bg-violet-500/15 px-1.5 py-0.5 text-[10px] font-semibold text-violet-200"
                      >
                        🔒 シークレット
                      </span>
                    )}
                    <span className="font-mono text-[10px] text-slate-400">
                      {item.seriesCount} 作品 / {item.volumeCount} 冊
                    </span>
                  </div>
                  <div className="truncate text-base font-bold text-slate-100">
                    {iconMeta.emoji} {item.resolvedName}
                  </div>
                  <div className="mt-1 truncate font-mono text-[10px] text-slate-500">
                    Root: {item.folderName}
                  </div>
                </div>

                <span
                  aria-hidden="true"
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-white/15 bg-white/5 text-sm transition-transform group-hover:translate-x-0.5"
                  style={{ color: themeMeta.accentColor }}
                >
                  →
                </span>
              </div>
            </button>
          );
        })}
      </div>
    </section>
  );
}
