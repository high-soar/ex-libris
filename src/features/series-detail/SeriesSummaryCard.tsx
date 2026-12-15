import { type ReactNode, type RefObject, useEffect, useState } from "react";
import {
  formatReaderSettingsSummary,
  parseReaderPresetJson,
} from "../../shared/reader/readerSettings";
import { CoverThumbnail } from "../../shared/ui/CoverThumbnail";
import type {
  CollectionRecord,
  SeriesExternalIds,
  SeriesRecord,
  VolumeRecord,
} from "../../storage/types";
import type { ReaderSettings } from "../../webgl/types";
import type { QuickLaunchTarget } from "../bookshelf/bookshelfViewModel";
import {
  METADATA_PROVIDER_LABELS,
  formatPublisherAndLabel,
  getPublicationStatusDisplay,
} from "./metadataDisplay";

const SYNOPSIS_COLLAPSE_LENGTH = 120;

export interface SeriesSummaryCardProps {
  readonly series: SeriesRecord;
  readonly representativeVolume: VolumeRecord;
  readonly volumeCount: number;
  readonly completedCount: number;
  readonly quickLaunch: QuickLaunchTarget;
  readonly assignedCollections?: readonly CollectionRecord[];
  readonly isSavingMetadata?: boolean;
  readonly isSavingCollections?: boolean;
  readonly isSavingReaderPreset?: boolean;
  readonly isReadDisabled?: boolean;
  readonly metadataActionError?: string | null;
  readonly readerPresetActionError?: string | null;
  readonly collectionsButtonRef?: RefObject<HTMLButtonElement | null>;
  readonly openSearchButtonRef?: RefObject<HTMLButtonElement | null>;
  readonly openEditButtonRef?: RefObject<HTMLButtonElement | null>;
  readonly onQuickRead: (volumeId: string) => void;
  readonly onOpenCollections?: () => void;
  readonly onOpenMetadataSearch: () => void;
  readonly onOpenMetadataEdit: () => void;
  readonly onToggleMetadataLock: () => void;
  readonly onResetReaderPreset?: () => void;
}

function collectExternalSourceLabels(externalIds: SeriesExternalIds): string[] {
  const labels: string[] = [];
  if (externalIds.ndlId) {
    labels.push(METADATA_PROVIDER_LABELS.ndl);
  }
  if (externalIds.anilistId) {
    labels.push(METADATA_PROVIDER_LABELS.anilist);
  }
  if (externalIds.googleBooksId) {
    labels.push(METADATA_PROVIDER_LABELS["google-books"]);
  }
  return labels;
}

function SeriesReaderPresetSection({
  preset,
  isResetDisabled,
  errorMessage,
  onReset,
}: {
  readonly preset: ReaderSettings;
  readonly isResetDisabled: boolean;
  readonly errorMessage: string | null;
  readonly onReset?: () => void;
}): ReactNode {
  const hasError = errorMessage !== null && errorMessage.length > 0;
  return (
    <div
      data-testid="series-reader-preset-section"
      className="mt-3 rounded-xl border border-indigo-500/30 bg-slate-950/60 px-3 py-2.5"
    >
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0">
          <span className="text-[11px] font-semibold text-indigo-300">
            作品別リーダー設定
          </span>
          <p
            data-testid="series-reader-preset-summary"
            className="mt-0.5 break-words text-xs text-slate-200"
          >
            {formatReaderSettingsSummary(preset)}
          </p>
        </div>
        <button
          type="button"
          data-testid="series-reset-reader-preset-button"
          disabled={isResetDisabled}
          onClick={onReset}
          className="shrink-0 touch-manipulation rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:border-rose-500/50 hover:bg-rose-950/50 hover:text-rose-200 disabled:cursor-not-allowed disabled:opacity-40"
        >
          作品設定をリセット
        </button>
      </div>
      {hasError && (
        <p
          role="alert"
          data-testid="series-reader-preset-error"
          className="mt-2 rounded-lg border border-rose-500/40 bg-rose-950/50 px-3 py-2 text-xs font-medium text-rose-300"
        >
          {errorMessage}
        </p>
      )}
    </div>
  );
}

export function SeriesSummaryCard({
  series,
  representativeVolume,
  volumeCount,
  completedCount,
  quickLaunch,
  assignedCollections = [],
  isSavingMetadata = false,
  isSavingCollections = false,
  isSavingReaderPreset = false,
  isReadDisabled = false,
  metadataActionError = null,
  readerPresetActionError = null,
  collectionsButtonRef,
  openSearchButtonRef,
  openEditButtonRef,
  onQuickRead,
  onOpenCollections,
  onOpenMetadataSearch,
  onOpenMetadataEdit,
  onToggleMetadataLock,
  onResetReaderPreset,
}: SeriesSummaryCardProps): ReactNode {
  const [isSynopsisExpanded, setIsSynopsisExpanded] = useState<boolean>(false);

  useEffect(() => {
    setIsSynopsisExpanded(false);
  }, [series.id, series.synopsis]);

  const trimmedTitle = series.title.trim();
  const trimmedReading = series.titleReading.trim();
  const showReading =
    trimmedReading.length > 0 && trimmedReading !== trimmedTitle;
  const authorsLabel = series.authors.join(" / ");
  const publisherLabel = formatPublisherAndLabel(
    series.publisher,
    series.label,
  );
  const statusBadge = getPublicationStatusDisplay(series.publicationStatus);
  const externalSources = collectExternalSourceLabels(series.externalIds);
  const parsedReaderPreset = parseReaderPresetJson(series.readerPresetJson);
  const trimmedSynopsis = series.synopsis.trim();
  const isSynopsisCollapsible =
    trimmedSynopsis.length > SYNOPSIS_COLLAPSE_LENGTH;
  const displayedSynopsis =
    isSynopsisCollapsible && !isSynopsisExpanded
      ? `${trimmedSynopsis.slice(0, SYNOPSIS_COLLAPSE_LENGTH)}…`
      : trimmedSynopsis;
  const hasMetadataActionError =
    metadataActionError !== null && metadataActionError.length > 0;
  const isMetadataActionDisabled = isSavingMetadata || isSavingReaderPreset;
  const isCollectionOrPresetDisabled =
    isMetadataActionDisabled || isSavingCollections;

  return (
    <section
      data-testid="series-summary-card"
      data-cover-volume-id={
        representativeVolume.coverStatus === "pending"
          ? representativeVolume.id
          : undefined
      }
      className="rounded-2xl border border-slate-800 bg-slate-900 p-4 shadow-md sm:p-6"
    >
      <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:gap-6">
        <div className="w-32 shrink-0 self-center sm:w-40 sm:self-start">
          <CoverThumbnail
            coverBlob={representativeVolume.coverBlob}
            coverStatus={representativeVolume.coverStatus}
            title={series.title}
            badgeText={`全 ${volumeCount} 巻`}
          />
        </div>

        <div className="flex min-w-0 flex-1 flex-col">
          <h2
            data-testid="series-detail-title"
            className="break-words text-lg font-bold leading-snug text-white sm:text-2xl"
          >
            {series.title}
          </h2>

          {showReading && (
            <p
              data-testid="series-detail-reading"
              className="mt-0.5 break-words text-xs text-slate-400"
            >
              {trimmedReading}
            </p>
          )}

          {authorsLabel.length > 0 && (
            <p
              data-testid="series-detail-authors"
              className="mt-1.5 break-words text-xs text-slate-300 sm:text-sm"
            >
              {authorsLabel}
            </p>
          )}

          {publisherLabel.length > 0 && (
            <p
              data-testid="series-detail-publisher-label"
              className="mt-1 break-words text-xs text-slate-400"
            >
              {publisherLabel}
            </p>
          )}

          <div
            data-testid="series-detail-progress-summary"
            className="mt-3 flex flex-wrap items-center gap-2 text-xs"
          >
            <span className="rounded-full border border-slate-700 bg-slate-800/80 px-2.5 py-0.5 font-medium text-slate-200">
              全 {volumeCount} 巻
            </span>
            <span className="rounded-full border border-indigo-400/40 bg-indigo-500/15 px-2.5 py-0.5 font-medium text-indigo-200">
              {completedCount} / {volumeCount} 冊読了
            </span>
            {statusBadge !== null && (
              <span
                data-testid="series-publication-status-badge"
                className={`rounded-full border px-2.5 py-0.5 font-medium ${statusBadge.badgeClassName}`}
              >
                {statusBadge.label}
              </span>
            )}
            {series.knownTotalVolumes !== null && (
              <span
                data-testid="series-known-total-volumes-badge"
                className="rounded-full border border-slate-700 bg-slate-800/80 px-2.5 py-0.5 font-medium text-slate-300"
              >
                既刊 {series.knownTotalVolumes} 巻
              </span>
            )}
            {series.metadataLocked && (
              <span
                data-testid="series-metadata-locked-badge"
                className="rounded-full border border-amber-500/40 bg-amber-500/15 px-2.5 py-0.5 font-medium text-amber-200"
              >
                書誌ロック中
              </span>
            )}
          </div>

          {series.tags.length > 0 && (
            <ul
              data-testid="series-detail-tags"
              className="mt-3 flex flex-wrap gap-1.5"
            >
              {series.tags.map((tag) => (
                <li
                  key={tag}
                  className="rounded-md border border-slate-700/80 bg-slate-950/70 px-2 py-0.5 text-[11px] font-medium text-slate-300"
                >
                  {tag}
                </li>
              ))}
            </ul>
          )}

          {assignedCollections.length > 0 && (
            <ul
              data-testid="series-detail-collections"
              className="mt-2.5 flex flex-wrap items-center gap-1.5"
            >
              {assignedCollections.map((collection) => (
                <li
                  key={collection.id}
                  className="rounded-full border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-0.5 text-[11px] font-medium text-emerald-200"
                >
                  {collection.name}
                </li>
              ))}
            </ul>
          )}

          {trimmedSynopsis.length > 0 && (
            <div className="mt-3 rounded-xl border border-slate-800/90 bg-slate-950/50 px-3 py-2.5">
              <p
                data-testid="series-detail-synopsis"
                className="whitespace-pre-line break-words text-xs leading-relaxed text-slate-300"
              >
                {displayedSynopsis}
              </p>
              {isSynopsisCollapsible && (
                <button
                  type="button"
                  data-testid="series-synopsis-toggle-button"
                  aria-expanded={isSynopsisExpanded}
                  onClick={() => setIsSynopsisExpanded((prev) => !prev)}
                  className="mt-1.5 touch-manipulation text-xs font-medium text-indigo-300 transition-colors hover:text-indigo-200"
                >
                  {isSynopsisExpanded ? "閉じる" : "続きを読む"}
                </button>
              )}
            </div>
          )}

          {externalSources.length > 0 && (
            <div
              data-testid="series-detail-external-sources"
              className="mt-3 flex flex-wrap items-center gap-1.5 text-[11px]"
            >
              <span className="text-slate-400">取得元:</span>
              {externalSources.map((source) => (
                <span
                  key={source}
                  className="rounded border border-slate-700 bg-slate-800/80 px-1.5 py-0.5 font-medium text-slate-300"
                >
                  {source}
                </span>
              ))}
            </div>
          )}

          {parsedReaderPreset !== null && (
            <SeriesReaderPresetSection
              preset={parsedReaderPreset}
              isResetDisabled={isCollectionOrPresetDisabled}
              errorMessage={readerPresetActionError}
              onReset={onResetReaderPreset}
            />
          )}

          <div className="mt-4 flex flex-wrap items-center gap-2">
            <button
              type="button"
              data-testid="series-detail-primary-read-button"
              disabled={isCollectionOrPresetDisabled || isReadDisabled}
              onClick={() => onQuickRead(quickLaunch.volume.id)}
              className="w-full touch-manipulation rounded-xl bg-indigo-500 px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-indigo-400 disabled:cursor-not-allowed disabled:opacity-40 sm:w-auto"
            >
              {quickLaunch.seriesDetailLabel}
            </button>
            <button
              ref={collectionsButtonRef}
              type="button"
              data-testid="series-open-collections-button"
              disabled={isCollectionOrPresetDisabled}
              onClick={onOpenCollections}
              className="touch-manipulation rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-3.5 py-2.5 text-xs font-medium text-emerald-200 transition-colors hover:bg-emerald-500/25 disabled:cursor-not-allowed disabled:opacity-40 sm:text-sm"
            >
              コレクション設定
            </button>
            <button
              ref={openSearchButtonRef}
              type="button"
              data-testid="series-open-metadata-search-button"
              disabled={isMetadataActionDisabled}
              onClick={onOpenMetadataSearch}
              className="touch-manipulation rounded-xl border border-slate-700 bg-slate-800 px-3.5 py-2.5 text-xs font-medium text-slate-200 transition-colors hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-40 sm:text-sm"
            >
              書誌を再検索
            </button>
            <button
              ref={openEditButtonRef}
              type="button"
              data-testid="series-open-metadata-edit-button"
              disabled={isMetadataActionDisabled}
              onClick={onOpenMetadataEdit}
              className="touch-manipulation rounded-xl border border-slate-700 bg-slate-800 px-3.5 py-2.5 text-xs font-medium text-slate-200 transition-colors hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-40 sm:text-sm"
            >
              手動で編集
            </button>
            <button
              type="button"
              data-testid="series-toggle-metadata-lock-button"
              aria-pressed={series.metadataLocked}
              disabled={isMetadataActionDisabled}
              onClick={onToggleMetadataLock}
              className={`touch-manipulation rounded-xl border px-3.5 py-2.5 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40 sm:text-sm ${
                series.metadataLocked
                  ? "border-amber-500/40 bg-amber-500/20 text-amber-200 hover:bg-amber-500/30"
                  : "border-slate-700 bg-slate-800 text-slate-200 hover:bg-slate-700"
              }`}
            >
              {series.metadataLocked ? "ロック中（解除）" : "自動更新をロック"}
            </button>
          </div>

          {hasMetadataActionError && (
            <p
              role="alert"
              data-testid="series-metadata-action-error"
              className="mt-3 rounded-lg border border-rose-500/40 bg-rose-950/50 px-3 py-2 text-xs font-medium text-rose-300"
            >
              {metadataActionError}
            </p>
          )}
        </div>
      </div>
    </section>
  );
}
