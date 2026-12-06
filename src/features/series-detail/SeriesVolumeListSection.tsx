import {
  type CSSProperties,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  BOOK_SHELF_COLUMN_GAP_PX,
  COMPACT_LANDSCAPE_MEDIA_QUERY,
  getFallbackShelfViewportSize,
  resolveBookShelfColumns,
} from "../../shared/bookshelf/virtualShelfMath";
import {
  getWingThemePresetMeta,
  type WingThemePreset,
} from "../../shared/bookshelf/wingTheme";
import { CoverThumbnail } from "../../shared/ui/CoverThumbnail";
import type { CoverCropMode, ReadStatus } from "../../storage/types";
import type { SeriesVolumeDisplayMode } from "../bookshelf/bookshelfUiStateStore";
import type { SeriesDetailVolumeItem } from "../bookshelf/bookshelfViewModel";

export interface SeriesVolumeListSectionProps {
  readonly volumes: readonly SeriesDetailVolumeItem[];
  readonly displayMode?: SeriesVolumeDisplayMode;
  readonly isCoverEditMode?: boolean;
  readonly representativeVolumeId?: string | null;
  readonly wingThemePreset?: WingThemePreset;
  readonly isSavingCoverSettings?: boolean;
  readonly shelfWidthPx?: number;
  readonly isCompactLandscape?: boolean;
  readonly canRetryCovers?: boolean;
  readonly onRetryFailedCovers?: () => void;
  readonly onChangeDisplayMode?: (mode: SeriesVolumeDisplayMode) => void;
  readonly onToggleCoverEditMode?: () => void;
  readonly onOpenVolumeCoverSettings?: (
    volumeId: string,
    triggerElement?: HTMLElement | null,
  ) => void;
  readonly onReextractAllCovers?: () => void;
  readonly onSelectVolume: (volumeId: string) => void;
}

const READ_STATUS_BADGE: Record<
  ReadStatus,
  { readonly label: string; readonly className: string }
> = {
  unread: {
    label: "未読",
    className: "border-slate-700 bg-slate-800/80 text-slate-300",
  },
  reading: {
    label: "読書中",
    className: "border-indigo-400/40 bg-indigo-500/20 text-indigo-200",
  },
  completed: {
    label: "読了",
    className: "border-emerald-500/40 bg-emerald-500/15 text-emerald-300",
  },
};

const COVER_CROP_SHORT_LABEL: Record<Exclude<CoverCropMode, "auto">, string> = {
  full: "全体",
  "left-half": "左半",
  "right-half": "右半",
};

function formatCoverCustomBadge(
  cropMode: CoverCropMode,
  coverPageIndex: number,
): string | null {
  const parts: string[] = [];
  if (coverPageIndex > 0) {
    parts.push(`${coverPageIndex + 1}P`);
  }
  if (cropMode !== "auto") {
    parts.push(COVER_CROP_SHORT_LABEL[cropMode]);
  }
  return parts.length > 0 ? parts.join("・") : null;
}

function resolveShelfTileProgressPercent(
  item: SeriesDetailVolumeItem,
): number | null {
  if (item.readStatus === "completed") {
    return 100;
  }
  if (item.readStatus === "reading") {
    return item.progressPercent ?? 0;
  }
  return null;
}

function readMediaQueryMatch(query: string): boolean {
  return typeof window.matchMedia === "function"
    ? window.matchMedia(query).matches
    : false;
}

export function SeriesVolumeListSection({
  volumes,
  displayMode = "shelf",
  isCoverEditMode = false,
  representativeVolumeId = null,
  wingThemePreset = "amber",
  isSavingCoverSettings = false,
  shelfWidthPx,
  isCompactLandscape,
  canRetryCovers = false,
  onRetryFailedCovers,
  onChangeDisplayMode,
  onToggleCoverEditMode,
  onOpenVolumeCoverSettings,
  onReextractAllCovers,
  onSelectVolume,
}: SeriesVolumeListSectionProps): ReactNode {
  const shelfContainerRef = useRef<HTMLDivElement | null>(null);
  const [measuredShelfWidthPx, setMeasuredShelfWidthPx] = useState<
    number | null
  >(null);
  const [viewportIsTablet, setViewportIsTablet] = useState<boolean>(() =>
    readMediaQueryMatch("(min-width: 768px)"),
  );
  const [viewportIsCompactLandscape, setViewportIsCompactLandscape] =
    useState<boolean>(() => readMediaQueryMatch(COMPACT_LANDSCAPE_MEDIA_QUERY));

  useEffect(() => {
    if (shelfWidthPx !== undefined || typeof window.matchMedia !== "function") {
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
  }, [shelfWidthPx]);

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

  useLayoutEffect(() => {
    const container = shelfContainerRef.current;
    if (
      displayMode !== "shelf" ||
      shelfWidthPx !== undefined ||
      container === null
    ) {
      return;
    }
    const updateWidth = (width: number) => {
      const next = width > 0 ? width : null;
      setMeasuredShelfWidthPx((prev) => (prev === next ? prev : next));
    };
    updateWidth(container.clientWidth);
    if (typeof ResizeObserver !== "function") {
      return;
    }
    const observer = new ResizeObserver((entries) => {
      const entryWidth = entries[0]?.contentRect.width ?? 0;
      updateWidth(entryWidth);
    });
    observer.observe(container);
    return () => {
      observer.disconnect();
    };
  }, [displayMode, shelfWidthPx]);

  const resolvedShelfWidthPx =
    shelfWidthPx ??
    measuredShelfWidthPx ??
    getFallbackShelfViewportSize(viewportIsTablet).widthPx;
  const resolvedIsCompactLandscape =
    isCompactLandscape ?? viewportIsCompactLandscape;
  const columns = resolveBookShelfColumns(
    resolvedShelfWidthPx,
    resolvedIsCompactLandscape,
  );
  const themeMeta = getWingThemePresetMeta(wingThemePreset);
  const shelfStyle = {
    "--wing-accent": themeMeta.accentColor,
    "--wing-light": themeMeta.wingLight,
  } as CSSProperties;

  const errorCount = volumes.filter(
    (item) => item.volume.coverStatus === "error",
  ).length;

  const tiers: (readonly SeriesDetailVolumeItem[])[] = [];
  for (let start = 0; start < volumes.length; start += columns) {
    tiers.push(volumes.slice(start, start + columns));
  }

  return (
    <section data-testid="series-volume-list" className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold text-slate-200 sm:text-base">
          収録巻（{volumes.length} 巻）
        </h2>

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-lg border border-slate-700 bg-slate-900 p-0.5">
            <button
              type="button"
              data-testid="series-volume-mode-shelf"
              aria-pressed={displayMode === "shelf"}
              onClick={() => onChangeDisplayMode?.("shelf")}
              className={`touch-manipulation rounded-md px-2.5 py-1 text-xs font-semibold transition-colors ${
                displayMode === "shelf"
                  ? "bg-amber-500/25 text-amber-100"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              本棚
            </button>
            <button
              type="button"
              data-testid="series-volume-mode-list"
              aria-pressed={displayMode === "list"}
              onClick={() => onChangeDisplayMode?.("list")}
              className={`touch-manipulation rounded-md px-2.5 py-1 text-xs font-semibold transition-colors ${
                displayMode === "list"
                  ? "bg-indigo-500/25 text-indigo-100"
                  : "text-slate-400 hover:text-slate-200"
              }`}
            >
              リスト
            </button>
          </div>

          {displayMode === "shelf" && (
            <button
              type="button"
              data-testid="series-cover-edit-mode-button"
              aria-pressed={isCoverEditMode}
              disabled={isSavingCoverSettings}
              onClick={onToggleCoverEditMode}
              className={`touch-manipulation rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
                isCoverEditMode
                  ? "border-amber-400/70 bg-amber-500/25 text-amber-100 hover:bg-amber-500/35"
                  : "border-slate-700 bg-slate-900 text-slate-200 hover:border-slate-600 hover:bg-slate-800"
              }`}
            >
              {isCoverEditMode ? "表紙を調整中" : "表紙を調整"}
            </button>
          )}
        </div>
      </div>

      {displayMode === "shelf" && isCoverEditMode && (
        <div
          data-testid="series-cover-edit-banner"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-400/40 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-100"
        >
          <span>
            巻をタップして表紙のクロップ・ページ番号・代表表紙を変更できます
          </span>
          <button
            type="button"
            data-testid="series-reextract-all-covers-button"
            disabled={!canRetryCovers || isSavingCoverSettings}
            onClick={onReextractAllCovers}
            className="inline-flex shrink-0 touch-manipulation items-center justify-center rounded-lg border border-amber-400/50 bg-amber-500/20 px-3 py-1.5 text-xs font-semibold text-amber-100 transition-colors hover:bg-amber-500/30 disabled:cursor-not-allowed disabled:opacity-40"
          >
            この作品の表紙をすべて再抽出
          </button>
        </div>
      )}

      {errorCount > 0 && (
        <div
          data-testid="series-cover-error-banner"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/40 bg-amber-500/10 px-3.5 py-2.5 text-xs text-amber-200"
        >
          <span className="font-medium">
            {errorCount} 冊の表紙取得に失敗しました
          </span>
          <button
            type="button"
            data-testid="series-retry-failed-covers-button"
            disabled={!canRetryCovers}
            onClick={onRetryFailedCovers}
            className="inline-flex shrink-0 touch-manipulation items-center justify-center rounded-lg border border-amber-400/50 bg-amber-500/20 px-3 py-1.5 text-xs font-semibold text-amber-100 transition-colors hover:bg-amber-500/30 disabled:cursor-not-allowed disabled:opacity-40"
          >
            表紙を再試行
          </button>
        </div>
      )}

      {displayMode === "shelf" ? (
        <div
          ref={shelfContainerRef}
          data-testid="series-volume-shelf"
          data-wing-theme={wingThemePreset}
          style={shelfStyle}
          className="overflow-hidden rounded-2xl border border-slate-800/90 bg-[#111622]"
        >
          {tiers.map((tierItems, tierIndex) => (
            <div
              key={tierIndex}
              data-testid="series-shelf-tier"
              data-tier-index={tierIndex}
              className="shelf-tier"
            >
              <div
                className="grid items-end pb-[6px]"
                style={{
                  gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
                  gap: `${BOOK_SHELF_COLUMN_GAP_PX}px`,
                }}
              >
                {tierItems.map((item) => {
                  const isRepresentative =
                    representativeVolumeId === item.volume.id;
                  const customBadge = formatCoverCustomBadge(
                    item.volume.coverCropMode,
                    item.volume.coverPageIndex,
                  );
                  const tileProgressPercent =
                    resolveShelfTileProgressPercent(item);

                  return (
                    <div
                      key={item.volume.id}
                      data-testid="series-volume-item"
                      data-volume-id={item.volume.id}
                      data-cover-volume-id={
                        item.volume.coverStatus === "pending"
                          ? item.volume.id
                          : undefined
                      }
                    >
                      {isCoverEditMode ? (
                        <button
                          type="button"
                          data-testid="edit-volume-cover-button"
                          disabled={isSavingCoverSettings}
                          onClick={(event) =>
                            onOpenVolumeCoverSettings?.(
                              item.volume.id,
                              event.currentTarget,
                            )
                          }
                          className="book-cover-frame group block aspect-[5/7] w-full touch-manipulation text-left ring-2 ring-amber-400/80 transition-transform duration-150 hover:-translate-y-1 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-300 disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          <CoverThumbnail
                            coverBlob={item.volume.coverBlob}
                            coverStatus={item.volume.coverStatus}
                            title={item.volume.volumeLabel}
                            variant="shelf-tile"
                          />
                          {isRepresentative && (
                            <span
                              data-testid="volume-representative-badge"
                              className="pointer-events-none absolute left-1 top-1 rounded bg-amber-400/95 px-1.5 py-0.5 text-[10px] font-bold leading-none text-slate-950 shadow-sm"
                            >
                              代表
                            </span>
                          )}
                          {customBadge !== null && (
                            <span
                              data-testid="volume-cover-custom-badge"
                              className="pointer-events-none absolute right-1 top-1 rounded bg-slate-950/90 px-1.5 py-0.5 font-mono text-[10px] font-semibold leading-none text-amber-200 ring-1 ring-amber-400/50 shadow-sm"
                            >
                              {customBadge}
                            </span>
                          )}
                          <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-slate-950/95 via-slate-950/80 to-transparent px-1.5 pb-2 pt-5">
                            <p
                              data-testid="volume-label"
                              className="line-clamp-2 break-words text-[11px] font-semibold leading-tight text-slate-100 drop-shadow"
                            >
                              {item.volume.volumeLabel}
                            </p>
                          </div>
                        </button>
                      ) : (
                        <button
                          type="button"
                          data-testid="open-volume-reader-button"
                          onClick={() => onSelectVolume(item.volume.id)}
                          className="book-cover-frame group block aspect-[5/7] w-full touch-manipulation text-left transition-transform duration-150 hover:-translate-y-1 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#f6d59e] active:scale-[0.98]"
                        >
                          <CoverThumbnail
                            coverBlob={item.volume.coverBlob}
                            coverStatus={item.volume.coverStatus}
                            title={item.volume.volumeLabel}
                            variant="shelf-tile"
                          />
                          {item.isOmnibus && (
                            <span
                              data-testid="volume-omnibus-badge"
                              className="pointer-events-none absolute left-1 top-1 rounded bg-amber-500/90 px-1.5 py-0.5 text-[10px] font-bold leading-none text-slate-950 shadow-sm"
                            >
                              合本
                            </span>
                          )}
                          {item.readStatus === "completed" && (
                            <span
                              data-testid="volume-completed-badge"
                              className="pointer-events-none absolute right-1 top-1 rounded bg-emerald-500/90 px-1.5 py-0.5 text-[10px] font-bold leading-none text-slate-950 shadow-sm"
                            >
                              済
                            </span>
                          )}
                          <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-slate-950/95 via-slate-950/80 to-transparent px-1.5 pb-2 pt-5">
                            <p
                              data-testid="volume-label"
                              className="line-clamp-2 break-words text-[11px] font-semibold leading-tight text-slate-100 drop-shadow"
                            >
                              {item.volume.volumeLabel}
                            </p>
                          </div>
                          {tileProgressPercent !== null && (
                            <div
                              aria-hidden="true"
                              className="pointer-events-none absolute inset-x-0 bottom-0 h-1 bg-slate-950/75"
                            >
                              <div
                                data-testid="volume-progress-bar"
                                style={{ width: `${tileProgressPercent}%` }}
                                className={`h-full ${
                                  item.readStatus === "completed"
                                    ? "bg-emerald-400"
                                    : "bg-amber-400"
                                }`}
                              />
                            </div>
                          )}
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
              <div aria-hidden="true" className="shelf-plank" />
            </div>
          ))}
          {volumes.length > 0 && (
            <div
              data-testid="series-shelf-bottom-marker"
              className="flex h-9 items-center justify-center font-mono text-[11px] tracking-widest text-amber-200/55"
            >
              — 棚の最下段 —
            </div>
          )}
        </div>
      ) : (
        <ul className="space-y-2.5">
          {volumes.map((item) => {
            const statusMeta = READ_STATUS_BADGE[item.readStatus];
            const isRepresentative = representativeVolumeId === item.volume.id;
            return (
              <li
                key={item.volume.id}
                data-testid="series-volume-item"
                data-volume-id={item.volume.id}
                data-cover-volume-id={
                  item.volume.coverStatus === "pending"
                    ? item.volume.id
                    : undefined
                }
                className="flex items-stretch gap-2 rounded-xl border border-slate-800 bg-slate-900 transition-colors hover:border-indigo-400/50"
              >
                <button
                  type="button"
                  data-testid="open-volume-reader-button"
                  onClick={() => onSelectVolume(item.volume.id)}
                  className="flex min-w-0 flex-1 touch-manipulation items-center gap-3 rounded-l-xl p-3 text-left transition-colors hover:bg-slate-900/80 focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 sm:gap-4 sm:p-4"
                >
                  <div className="w-14 shrink-0 sm:w-16">
                    <CoverThumbnail
                      coverBlob={item.volume.coverBlob}
                      coverStatus={item.volume.coverStatus}
                      title={item.volume.volumeLabel}
                    />
                  </div>

                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                        <span
                          data-testid="volume-label"
                          className="text-sm font-semibold text-white sm:text-base"
                        >
                          {item.volume.volumeLabel}
                        </span>
                        {item.isOmnibus && (
                          <span
                            data-testid="volume-omnibus-badge"
                            className="rounded-md border border-amber-400/40 bg-amber-500/15 px-1.5 py-0.5 text-[11px] font-semibold text-amber-200"
                          >
                            合本
                          </span>
                        )}
                        {isRepresentative && (
                          <span
                            data-testid="volume-representative-badge"
                            className="rounded-md border border-amber-400/50 bg-amber-500/20 px-1.5 py-0.5 text-[11px] font-semibold text-amber-100"
                          >
                            代表
                          </span>
                        )}
                      </div>
                      <span
                        data-testid="volume-read-status"
                        className={`shrink-0 rounded-full border px-2 py-0.5 text-[11px] font-medium ${statusMeta.className}`}
                      >
                        {statusMeta.label}
                      </span>
                    </div>

                    <div className="flex items-center justify-between gap-2 text-xs text-slate-400">
                      <span
                        data-testid="volume-raw-filename"
                        className="min-w-0 truncate"
                      >
                        {item.volume.rawFileName}
                      </span>
                      <span
                        data-testid="volume-file-size"
                        className="shrink-0 font-mono text-[11px] text-slate-400"
                      >
                        {item.fileSizeLabel}
                      </span>
                    </div>

                    {item.progress !== null &&
                      item.progressPercent !== null && (
                        <div
                          data-testid="volume-progress"
                          className="space-y-1 pt-0.5"
                        >
                          <div className="flex items-center justify-between text-[11px] text-slate-300">
                            <span data-testid="volume-progress-text">
                              {item.progress.currentPageIndex + 1} /{" "}
                              {item.progress.totalPageCount} ページ
                            </span>
                            <span>{item.progressPercent}%</span>
                          </div>
                          <div
                            className="h-1.5 w-full overflow-hidden rounded-full bg-slate-800"
                            role="progressbar"
                            aria-valuenow={item.progressPercent}
                            aria-valuemin={0}
                            aria-valuemax={100}
                            aria-label={`${item.volume.volumeLabel} の読書進捗`}
                          >
                            <div
                              data-testid="volume-progress-bar"
                              className={
                                item.readStatus === "completed"
                                  ? "h-full rounded-full bg-emerald-400"
                                  : "h-full rounded-full bg-indigo-400"
                              }
                              style={{ width: `${item.progressPercent}%` }}
                            />
                          </div>
                        </div>
                      )}
                  </div>
                </button>

                <div className="flex shrink-0 items-center border-l border-slate-800/80 pr-2.5 pl-2">
                  <button
                    type="button"
                    data-testid="open-volume-cover-settings-button"
                    disabled={isSavingCoverSettings}
                    onClick={(event) =>
                      onOpenVolumeCoverSettings?.(
                        item.volume.id,
                        event.currentTarget,
                      )
                    }
                    className="touch-manipulation rounded-lg border border-slate-700 bg-slate-800/80 px-2.5 py-2 text-xs font-medium text-slate-200 transition-colors hover:border-amber-400/50 hover:bg-slate-700 hover:text-amber-100 disabled:cursor-not-allowed disabled:opacity-40"
                  >
                    表紙設定
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
