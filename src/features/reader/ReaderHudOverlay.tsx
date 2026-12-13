import {
  type ChangeEvent,
  type ReactNode,
  type SyntheticEvent,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type {
  EffectiveSpreadMode,
  ReadingDirection,
  SpreadMode,
  SpreadPageOffset,
} from "../../webgl/types";

export interface ReaderHudOverlayProps {
  readonly isOpen: boolean;
  readonly fileName: string;
  readonly currentPageIndex: number;
  readonly totalPages: number;
  readonly onClose: () => void;
  readonly onNextPage: () => void;
  readonly onPrevPage: () => void;
  readonly readingDirection?: ReadingDirection;
  readonly spreadMode?: SpreadMode;
  readonly effectiveSpreadMode?: EffectiveSpreadMode;
  readonly spreadPageOffset?: SpreadPageOffset;
  readonly pageIndicatorText?: string;
  readonly maxDisplayedPageIndex?: number;
  readonly onCycleSpreadMode?: () => void;
  readonly onToggleSpreadPageOffset?: () => void;
  readonly onToggleReadingDirection?: () => void;
  readonly shaderModified?: boolean;
  readonly isTempSpreadActive?: boolean;
  readonly isPrevDisabled?: boolean;
  readonly isNextDisabled?: boolean;
  readonly onOpenShaderSheet?: () => void;
  readonly onCommitSeek?: (targetPageIndex: number) => void;
  readonly showBookmarkButton?: boolean;
  readonly isCurrentPageBookmarked?: boolean;
  readonly onOpenBookmarkSheet?: () => void;
  readonly undoJumpPageIndex?: number | null;
  readonly onUndoJump?: () => void;
  readonly prevVolumeLabel?: string | null;
  readonly nextVolumeLabel?: string | null;
  readonly onNavigatePrevVolume?: () => void;
  readonly onNavigateNextVolume?: () => void;
}

const DEFAULT_BUTTON_COLOR_CLASS =
  "border-slate-700 bg-slate-800 text-slate-100 hover:bg-slate-700";

const ACTIVE_BUTTON_COLOR_CLASS =
  "border-indigo-400 bg-indigo-500/30 text-indigo-100 hover:bg-indigo-500/40";

const BOOKMARK_ACTIVE_BUTTON_COLOR_CLASS =
  "border-amber-400 bg-amber-500/30 text-amber-100 hover:bg-amber-500/40";

const NAV_BUTTON_CLASS = `shrink-0 whitespace-nowrap touch-manipulation rounded-lg border ${DEFAULT_BUTTON_COLOR_CLASS} px-3 py-1.5 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40 sm:px-3.5 sm:text-sm`;

const CONTROL_BUTTON_BASE_CLASS =
  "shrink-0 whitespace-nowrap touch-manipulation rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40 sm:px-3 sm:text-sm";

const VOLUME_BUTTON_CLASS = `min-w-0 flex-1 truncate touch-manipulation rounded-lg border ${DEFAULT_BUTTON_COLOR_CLASS} px-2.5 py-1.5 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40 sm:px-3 sm:text-sm`;

function formatVolumeNavigationLabel(
  kind: "prev" | "next",
  label: string | null,
  isRtl: boolean,
): string {
  if (kind === "prev") {
    if (isRtl) {
      return label !== null ? `前の巻 (${label}) →` : "前の巻なし →";
    }
    return label !== null ? `← 前の巻 (${label})` : "← 前の巻なし";
  }
  if (isRtl) {
    return label !== null ? `← 次の巻 (${label})` : "← 次の巻なし";
  }
  return label !== null ? `次の巻 (${label}) →` : "次の巻なし →";
}

function stopEventPropagation(event: SyntheticEvent<HTMLElement>): void {
  event.stopPropagation();
}

const STOP_SURFACE_PROPAGATION_HANDLERS = {
  onClick: stopEventPropagation,
  onPointerDown: stopEventPropagation,
  onPointerMove: stopEventPropagation,
  onPointerUp: stopEventPropagation,
  onPointerCancel: stopEventPropagation,
  onWheel: stopEventPropagation,
} as const;

function getSpreadModeLabel(
  spreadMode: SpreadMode,
  effectiveSpreadMode: EffectiveSpreadMode,
): string {
  if (spreadMode === "auto") {
    return effectiveSpreadMode === "spread" ? "自動(見開き)" : "自動(単頁)";
  }
  return spreadMode === "spread" ? "見開き" : "単ページ";
}

function clampSeekPageIndex(pageIndex: number, maxSeekIndex: number): number {
  return Math.min(maxSeekIndex, Math.max(0, pageIndex));
}

function formatHudIndicatorText(input: {
  readonly seekPreviewIndex: number | null;
  readonly currentPageIndex: number;
  readonly totalPages: number;
  readonly pageIndicatorText?: string;
}): string {
  if (input.seekPreviewIndex !== null) {
    return `${input.seekPreviewIndex + 1} / ${input.totalPages}`;
  }
  const displayPage = input.totalPages > 0 ? input.currentPageIndex + 1 : 0;
  return input.pageIndicatorText ?? `${displayPage} / ${input.totalPages}`;
}

function useSeekbarDrag(input: {
  readonly isOpen: boolean;
  readonly totalPages: number;
  readonly clampedCurrentPageIndex: number;
  readonly onCommitSeek?: (targetPageIndex: number) => void;
}) {
  const [seekPreviewIndex, setSeekPreviewIndex] = useState<number | null>(null);
  const seekPreviewRef = useRef<number | null>(null);
  const currentPageIndexRef = useRef(input.clampedCurrentPageIndex);
  currentPageIndexRef.current = input.clampedCurrentPageIndex;
  const onCommitSeekRef = useRef(input.onCommitSeek);
  onCommitSeekRef.current = input.onCommitSeek;

  const controller = useMemo(() => {
    const detach = () => {
      window.removeEventListener("pointerup", onPointerEnd, true);
      window.removeEventListener("pointercancel", onPointerEnd, true);
    };

    function onPointerEnd(event: { readonly type: string }) {
      const targetIndex = seekPreviewRef.current;
      if (targetIndex === null) {
        return;
      }
      seekPreviewRef.current = null;
      detach();
      setSeekPreviewIndex(null);
      if (
        event.type === "pointerup" &&
        targetIndex !== currentPageIndexRef.current
      ) {
        onCommitSeekRef.current?.(targetIndex);
      }
    }

    const attach = () => {
      window.addEventListener("pointerup", onPointerEnd, true);
      window.addEventListener("pointercancel", onPointerEnd, true);
    };

    return { attach, detach, onPointerEnd };
  }, []);

  useEffect(() => {
    if (!input.isOpen || input.totalPages <= 1) {
      seekPreviewRef.current = null;
      controller.detach();
      setSeekPreviewIndex(null);
    }
  }, [controller, input.isOpen, input.totalPages]);

  useEffect(() => {
    return () => {
      seekPreviewRef.current = null;
      controller.detach();
    };
  }, [controller]);

  const handlePointerDown = () => {
    if (input.totalPages <= 1) {
      return;
    }
    seekPreviewRef.current = input.clampedCurrentPageIndex;
    setSeekPreviewIndex(input.clampedCurrentPageIndex);
    controller.attach();
  };

  const handleChange = (event: ChangeEvent<HTMLInputElement>) => {
    const nextIndex = Number(event.currentTarget.value);
    if (seekPreviewRef.current !== null) {
      seekPreviewRef.current = nextIndex;
      setSeekPreviewIndex(nextIndex);
      return;
    }
    if (nextIndex !== input.clampedCurrentPageIndex) {
      input.onCommitSeek?.(nextIndex);
    }
  };

  return {
    seekPreviewIndex,
    handlePointerDown,
    handlePointerEnd: controller.onPointerEnd,
    handleChange,
  };
}

function resolveHudNavigationState(input: {
  readonly totalPages: number;
  readonly currentPageIndex: number;
  readonly maxDisplayedPageIndex?: number;
  readonly effectiveSpreadMode: EffectiveSpreadMode;
  readonly isTempSpreadActive: boolean;
  readonly isPrevDisabled?: boolean;
  readonly isNextDisabled?: boolean;
}) {
  const prevDisabled =
    input.isPrevDisabled ??
    (input.totalPages === 0 || input.currentPageIndex <= 0);
  const nextDisabled =
    input.isNextDisabled ??
    (input.totalPages === 0 ||
      (input.maxDisplayedPageIndex ?? input.currentPageIndex) >=
        input.totalPages - 1);
  const offsetToggleDisabled =
    input.totalPages <= 1 ||
    (input.effectiveSpreadMode === "single" && !input.isTempSpreadActive);
  return {
    prevDisabled,
    nextDisabled,
    offsetToggleDisabled,
  };
}

export function ReaderHudOverlay({
  isOpen,
  fileName,
  currentPageIndex,
  totalPages,
  onClose,
  onNextPage,
  onPrevPage,
  readingDirection = "rtl",
  spreadMode = "auto",
  effectiveSpreadMode = "single",
  spreadPageOffset = 0,
  pageIndicatorText,
  maxDisplayedPageIndex,
  onCycleSpreadMode,
  onToggleSpreadPageOffset,
  onToggleReadingDirection,
  shaderModified = false,
  isTempSpreadActive = false,
  isPrevDisabled,
  isNextDisabled,
  onOpenShaderSheet,
  onCommitSeek,
  showBookmarkButton = false,
  isCurrentPageBookmarked = false,
  onOpenBookmarkSheet,
  undoJumpPageIndex = null,
  onUndoJump,
  prevVolumeLabel = null,
  nextVolumeLabel = null,
  onNavigatePrevVolume,
  onNavigateNextVolume,
}: ReaderHudOverlayProps): ReactNode {
  const maxSeekIndex = Math.max(0, totalPages - 1);
  const clampedCurrentPageIndex = clampSeekPageIndex(
    currentPageIndex,
    maxSeekIndex,
  );
  const {
    seekPreviewIndex,
    handlePointerDown,
    handlePointerEnd,
    handleChange,
  } = useSeekbarDrag({
    isOpen,
    totalPages,
    clampedCurrentPageIndex,
    onCommitSeek,
  });

  if (!isOpen) {
    return null;
  }

  const {
    prevDisabled: resolvedPrevDisabled,
    nextDisabled: resolvedNextDisabled,
    offsetToggleDisabled: isOffsetToggleDisabled,
  } = resolveHudNavigationState({
    totalPages,
    currentPageIndex,
    maxDisplayedPageIndex,
    effectiveSpreadMode,
    isTempSpreadActive,
    isPrevDisabled,
    isNextDisabled,
  });
  const isSeekPreview = seekPreviewIndex !== null;
  const indicatorText = formatHudIndicatorText({
    seekPreviewIndex,
    currentPageIndex,
    totalPages,
    pageIndicatorText,
  });
  const activeSeekIndex = seekPreviewIndex ?? clampedCurrentPageIndex;
  const isOffsetActive = spreadPageOffset === 1;
  const spreadModeLabel = getSpreadModeLabel(spreadMode, effectiveSpreadMode);
  const isRtl = readingDirection === "rtl";
  const directionLabel = isRtl ? "右開き" : "左開き";

  const nextButton = (
    <button
      key="next"
      type="button"
      data-testid="reader-next-button"
      disabled={resolvedNextDisabled}
      onClick={onNextPage}
      className={NAV_BUTTON_CLASS}
    >
      {isRtl ? "← 次へ" : "次へ →"}
    </button>
  );

  const prevButton = (
    <button
      key="prev"
      type="button"
      data-testid="reader-prev-button"
      disabled={resolvedPrevDisabled}
      onClick={onPrevPage}
      className={NAV_BUTTON_CLASS}
    >
      {isRtl ? "前へ →" : "← 前へ"}
    </button>
  );

  const pageIndicator = (
    <span
      key="indicator"
      data-testid="reader-page-indicator"
      data-seek-preview={String(isSeekPreview)}
      className={`whitespace-nowrap font-mono text-xs font-medium tabular-nums sm:text-sm ${
        isSeekPreview ? "text-indigo-300" : "text-slate-200"
      }`}
    >
      {indicatorText}
    </span>
  );

  return (
    <>
      <header
        data-testid="reader-hud-top"
        {...STOP_SURFACE_PROPAGATION_HANDLERS}
        style={{ paddingTop: "calc(0.75rem + env(safe-area-inset-top, 0px))" }}
        className="absolute inset-x-0 top-0 z-20 flex items-center gap-2 border-b border-slate-800/80 bg-slate-950/90 px-4 py-3 text-slate-100 backdrop-blur-sm sm:gap-3"
      >
        <button
          type="button"
          data-testid="reader-back-button"
          onClick={onClose}
          className={`shrink-0 whitespace-nowrap touch-manipulation rounded-lg border ${DEFAULT_BUTTON_COLOR_CLASS} px-3 py-1.5 text-sm font-medium transition-colors`}
        >
          戻る
        </button>
        <p
          data-testid="reader-file-name"
          title={fileName}
          className="min-w-0 flex-1 truncate text-sm font-medium text-slate-200"
        >
          {fileName}
        </p>
        {isTempSpreadActive && (
          <span
            data-testid="reader-temp-spread-badge"
            className="shrink-0 whitespace-nowrap rounded-full border border-amber-400/60 bg-amber-500/20 px-2 py-0.5 text-[11px] font-medium text-amber-200"
          >
            一時見開き中
          </span>
        )}
        {showBookmarkButton && (
          <button
            type="button"
            data-testid="reader-bookmark-button"
            data-bookmarked={String(isCurrentPageBookmarked)}
            aria-pressed={isCurrentPageBookmarked}
            onClick={onOpenBookmarkSheet}
            className={`${CONTROL_BUTTON_BASE_CLASS} inline-flex items-center gap-1 ${
              isCurrentPageBookmarked
                ? BOOKMARK_ACTIVE_BUTTON_COLOR_CLASS
                : DEFAULT_BUTTON_COLOR_CLASS
            }`}
          >
            <svg
              viewBox="0 0 20 20"
              fill={isCurrentPageBookmarked ? "currentColor" : "none"}
              stroke="currentColor"
              strokeWidth={1.8}
              className="h-3.5 w-3.5 shrink-0"
              aria-hidden="true"
            >
              <path
                strokeLinecap="round"
                strokeLinejoin="round"
                d="M5 3.75A1.75 1.75 0 0 1 6.75 2h6.5A1.75 1.75 0 0 1 15 3.75v14.25l-5-3.2-5 3.2V3.75Z"
              />
            </svg>
            <span>しおり</span>
          </button>
        )}
        <button
          type="button"
          data-testid="reader-shader-button"
          data-shader-modified={String(shaderModified)}
          onClick={onOpenShaderSheet}
          className={`${CONTROL_BUTTON_BASE_CLASS} ${
            shaderModified
              ? ACTIVE_BUTTON_COLOR_CLASS
              : DEFAULT_BUTTON_COLOR_CLASS
          }`}
        >
          表示・画質
        </button>
      </header>

      <footer
        data-testid="reader-hud-bottom"
        {...STOP_SURFACE_PROPAGATION_HANDLERS}
        style={{
          paddingBottom: "calc(0.75rem + env(safe-area-inset-bottom, 0px))",
        }}
        className="absolute inset-x-0 bottom-0 z-20 flex flex-col gap-2 border-t border-slate-800/80 bg-slate-950/90 px-3 py-2.5 text-slate-100 backdrop-blur-sm sm:px-4 sm:py-3"
      >
        {undoJumpPageIndex !== null && (
          <div
            data-testid="reader-hud-undo-jump-row"
            className="flex w-full items-center justify-center"
          >
            <button
              type="button"
              data-testid="reader-undo-jump-button"
              onClick={onUndoJump}
              className={`${CONTROL_BUTTON_BASE_CLASS} border-sky-400/60 bg-sky-500/20 text-sky-100 hover:bg-sky-500/30`}
            >
              {`↩ P.${undoJumpPageIndex + 1} へ戻る`}
            </button>
          </div>
        )}
        <div
          data-testid="reader-hud-seek-row"
          className="flex w-full items-center px-0.5"
        >
          <input
            type="range"
            data-testid="reader-seekbar"
            aria-label="ページシークバー"
            min={0}
            max={maxSeekIndex}
            step={1}
            value={activeSeekIndex}
            dir={readingDirection}
            data-reading-direction={readingDirection}
            disabled={totalPages <= 1}
            onPointerDown={handlePointerDown}
            onPointerUp={handlePointerEnd}
            onPointerCancel={handlePointerEnd}
            onChange={handleChange}
            className="w-full cursor-pointer accent-indigo-400 touch-manipulation disabled:cursor-not-allowed disabled:opacity-40"
          />
        </div>

        <div
          data-testid="reader-hud-nav-row"
          className="flex w-full items-center justify-between gap-2 sm:gap-3"
        >
          {isRtl ? nextButton : prevButton}
          {pageIndicator}
          {isRtl ? prevButton : nextButton}
        </div>

        <div
          data-testid="reader-hud-controls-row"
          className="flex w-full items-center justify-center gap-1.5 sm:gap-3"
        >
          <button
            type="button"
            data-testid="reader-spread-mode-button"
            data-spread-mode={spreadMode}
            data-effective-spread-mode={effectiveSpreadMode}
            onClick={onCycleSpreadMode}
            className={`${CONTROL_BUTTON_BASE_CLASS} ${DEFAULT_BUTTON_COLOR_CLASS}`}
          >
            {spreadModeLabel}
          </button>
          <button
            type="button"
            data-testid="reader-offset-toggle-button"
            aria-pressed={isOffsetActive}
            disabled={isOffsetToggleDisabled}
            onClick={onToggleSpreadPageOffset}
            className={`${CONTROL_BUTTON_BASE_CLASS} ${
              isOffsetActive
                ? ACTIVE_BUTTON_COLOR_CLASS
                : DEFAULT_BUTTON_COLOR_CLASS
            }`}
          >
            1ページずらし
          </button>
          <button
            type="button"
            data-testid="reader-direction-button"
            data-reading-direction={readingDirection}
            onClick={onToggleReadingDirection}
            className={`${CONTROL_BUTTON_BASE_CLASS} ${DEFAULT_BUTTON_COLOR_CLASS}`}
          >
            {directionLabel}
          </button>
        </div>

        {(prevVolumeLabel !== null || nextVolumeLabel !== null) && (
          <div
            data-testid="reader-hud-volume-row"
            className="flex w-full items-center justify-between gap-2"
          >
            {isRtl ? (
              <>
                <button
                  type="button"
                  data-testid="reader-hud-next-volume-button"
                  disabled={nextVolumeLabel === null}
                  title={nextVolumeLabel ?? "次の巻なし"}
                  onClick={onNavigateNextVolume}
                  className={VOLUME_BUTTON_CLASS}
                >
                  {formatVolumeNavigationLabel("next", nextVolumeLabel, isRtl)}
                </button>
                <button
                  type="button"
                  data-testid="reader-hud-prev-volume-button"
                  disabled={prevVolumeLabel === null}
                  title={prevVolumeLabel ?? "前の巻なし"}
                  onClick={onNavigatePrevVolume}
                  className={VOLUME_BUTTON_CLASS}
                >
                  {formatVolumeNavigationLabel("prev", prevVolumeLabel, isRtl)}
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  data-testid="reader-hud-prev-volume-button"
                  disabled={prevVolumeLabel === null}
                  title={prevVolumeLabel ?? "前の巻なし"}
                  onClick={onNavigatePrevVolume}
                  className={VOLUME_BUTTON_CLASS}
                >
                  {formatVolumeNavigationLabel("prev", prevVolumeLabel, isRtl)}
                </button>
                <button
                  type="button"
                  data-testid="reader-hud-next-volume-button"
                  disabled={nextVolumeLabel === null}
                  title={nextVolumeLabel ?? "次の巻なし"}
                  onClick={onNavigateNextVolume}
                  className={VOLUME_BUTTON_CLASS}
                >
                  {formatVolumeNavigationLabel("next", nextVolumeLabel, isRtl)}
                </button>
              </>
            )}
          </div>
        )}
      </footer>
    </>
  );
}
