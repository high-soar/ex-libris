import {
  type FormEvent,
  type ReactNode,
  type RefObject,
  useEffect,
  useRef,
  useState,
} from "react";
import { CoverThumbnail } from "../../shared/ui/CoverThumbnail";
import { useModalFocusTrap } from "../../shared/ui/useModalFocusTrap";
import type { CoverCropMode } from "../../storage/types";
import type { SeriesDetailVolumeItem } from "../bookshelf/bookshelfViewModel";

export interface VolumeCoverSettingsSubmitInput {
  readonly coverCropMode: CoverCropMode;
  readonly coverPageIndex: number;
  readonly applyToSeries: boolean;
  readonly setAsRepresentative: boolean;
}

export interface VolumeCoverSettingsModalProps {
  readonly isOpen: boolean;
  readonly volumeItem: SeriesDetailVolumeItem | null;
  readonly volumeCount: number;
  readonly knownTotalPages: number | null;
  readonly isExplicitRepresentative: boolean;
  readonly isSaving: boolean;
  readonly errorMessage: string | null;
  readonly fallbackFocusRef?: RefObject<HTMLElement | null>;
  readonly onSubmit: (
    input: VolumeCoverSettingsSubmitInput,
  ) => void | Promise<void>;
  readonly onClearError?: () => void;
  readonly onClose: () => void;
}

const CROP_MODE_OPTIONS: readonly {
  readonly mode: CoverCropMode;
  readonly label: string;
  readonly description: string;
  readonly testId: string;
}[] = [
  {
    mode: "auto",
    label: "自動",
    description: "見開き時は左半分",
    testId: "cover-crop-mode-auto",
  },
  {
    mode: "full",
    label: "全体",
    description: "切り抜きなし",
    testId: "cover-crop-mode-full",
  },
  {
    mode: "left-half",
    label: "左半分",
    description: "右開き表紙向け",
    testId: "cover-crop-mode-left-half",
  },
  {
    mode: "right-half",
    label: "右半分",
    description: "左開き表紙向け",
    testId: "cover-crop-mode-right-half",
  },
];

const PAGE_PRESETS = [1, 2, 3, 4, 5] as const;

function toErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function parsePositivePageNumber(raw: string): number | null {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) {
    return null;
  }
  const value = Number(trimmed);
  if (!Number.isSafeInteger(value) || value < 1) {
    return null;
  }
  return value;
}

export function VolumeCoverSettingsModal({
  isOpen,
  volumeItem,
  volumeCount,
  knownTotalPages,
  isExplicitRepresentative,
  isSaving,
  errorMessage,
  fallbackFocusRef,
  onSubmit,
  onClearError,
  onClose,
}: VolumeCoverSettingsModalProps): ReactNode {
  const dialogRef = useRef<HTMLElement | null>(null);
  const prevOpenVolumeIdRef = useRef<string | null>(null);
  const isActive = isOpen && volumeItem !== null;

  const [draftCropMode, setDraftCropMode] = useState<CoverCropMode>(
    () => volumeItem?.volume.coverCropMode ?? "auto",
  );
  const [draftPageNumberInput, setDraftPageNumberInput] = useState<string>(() =>
    String((volumeItem?.volume.coverPageIndex ?? 0) + 1),
  );
  const [draftApplyToSeries, setDraftApplyToSeries] = useState<boolean>(false);
  const [draftSetAsRepresentative, setDraftSetAsRepresentative] =
    useState<boolean>(() => isExplicitRepresentative);
  const [localError, setLocalError] = useState<string | null>(null);

  useModalFocusTrap({
    isOpen: isActive,
    containerRef: dialogRef,
    fallbackFocusRef,
  });

  useEffect(() => {
    const activeVolumeId = isActive ? volumeItem.volume.id : null;
    if (
      activeVolumeId !== null &&
      prevOpenVolumeIdRef.current !== activeVolumeId
    ) {
      setDraftCropMode(volumeItem!.volume.coverCropMode);
      setDraftPageNumberInput(String(volumeItem!.volume.coverPageIndex + 1));
      setDraftApplyToSeries(false);
      setDraftSetAsRepresentative(isExplicitRepresentative);
      setLocalError(null);
    }
    prevOpenVolumeIdRef.current = activeVolumeId;
  }, [isActive, isExplicitRepresentative, volumeItem]);

  useEffect(() => {
    if (!isActive) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== "Escape" || isSaving) {
        return;
      }
      event.preventDefault();
      setLocalError(null);
      onClearError?.();
      onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [isActive, isSaving, onClearError, onClose]);

  if (!isActive) {
    return null;
  }

  const parsedPageNumber = parsePositivePageNumber(draftPageNumberInput);
  const displayedError = localError ?? errorMessage;
  const hasError = displayedError !== null && displayedError.length > 0;

  const clearErrors = (): void => {
    setLocalError(null);
    onClearError?.();
  };

  const handleCloseRequest = (): void => {
    if (isSaving) {
      return;
    }
    clearErrors();
    onClose();
  };

  const handleStepPage = (delta: -1 | 1): void => {
    clearErrors();
    const basePage = parsedPageNumber ?? 1;
    const nextPage = Math.max(1, basePage + delta);
    setDraftPageNumberInput(String(nextPage));
  };

  const handleFormSubmit = async (
    event: FormEvent<HTMLFormElement>,
  ): Promise<void> => {
    event.preventDefault();
    if (isSaving) {
      return;
    }
    if (parsedPageNumber === null) {
      setLocalError("表紙ページ番号は 1 以上の整数で入力してください。");
      return;
    }
    if (knownTotalPages !== null && parsedPageNumber > knownTotalPages) {
      setLocalError(
        `表紙ページ番号は全 ${knownTotalPages} ページ以内で指定してください。`,
      );
      return;
    }

    clearErrors();
    try {
      await onSubmit({
        coverCropMode: draftCropMode,
        coverPageIndex: parsedPageNumber - 1,
        applyToSeries: volumeCount > 1 && draftApplyToSeries,
        setAsRepresentative: draftSetAsRepresentative,
      });
    } catch (error) {
      setLocalError(toErrorMessage(error));
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div
        data-testid="volume-cover-settings-backdrop"
        aria-hidden="true"
        onClick={handleCloseRequest}
        className="fixed inset-0 bg-slate-950/80"
      />
      <section
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="表紙設定"
        data-testid="volume-cover-settings-modal"
        tabIndex={-1}
        className="relative z-10 flex max-h-[90vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-slate-700 bg-slate-900 shadow-2xl"
      >
        <header className="flex items-start justify-between gap-3 border-b border-slate-800 px-5 py-4">
          <div className="flex min-w-0 items-center gap-3">
            <div className="w-12 shrink-0">
              <CoverThumbnail
                coverBlob={volumeItem.volume.coverBlob}
                coverStatus={volumeItem.volume.coverStatus}
                title={volumeItem.volume.volumeLabel}
              />
            </div>
            <div className="min-w-0">
              <h2 className="text-base font-bold text-white">表紙設定</h2>
              <p className="mt-0.5 truncate text-xs font-semibold text-amber-200">
                {volumeItem.volume.volumeLabel}
              </p>
              <p className="truncate text-[11px] text-slate-400">
                {volumeItem.volume.rawFileName}（{volumeItem.fileSizeLabel}）
              </p>
            </div>
          </div>
          <button
            type="button"
            data-testid="volume-cover-settings-close-button"
            disabled={isSaving}
            onClick={handleCloseRequest}
            className="shrink-0 touch-manipulation rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-40"
          >
            閉じる
          </button>
        </header>

        <form
          id="volume-cover-settings-form"
          noValidate
          onSubmit={(event) => {
            void handleFormSubmit(event);
          }}
          className="flex min-h-0 flex-1 flex-col"
        >
          <div className="flex-1 space-y-5 overflow-y-auto px-5 py-4">
            <div className="space-y-2">
              <p className="text-xs font-semibold text-slate-200">
                クロップ方式
              </p>
              <div className="grid grid-cols-2 gap-2">
                {CROP_MODE_OPTIONS.map((option) => {
                  const isSelected = draftCropMode === option.mode;
                  return (
                    <button
                      key={option.mode}
                      type="button"
                      data-testid={option.testId}
                      aria-pressed={isSelected}
                      disabled={isSaving}
                      onClick={() => {
                        setDraftCropMode(option.mode);
                        clearErrors();
                      }}
                      className={`touch-manipulation rounded-xl border px-3 py-2 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
                        isSelected
                          ? "border-amber-400/70 bg-amber-500/20 text-amber-100"
                          : "border-slate-800 bg-slate-950/60 text-slate-200 hover:border-slate-700"
                      }`}
                    >
                      <span className="block text-xs font-semibold">
                        {option.label}
                      </span>
                      <span className="mt-0.5 block text-[11px] text-slate-400">
                        {option.description}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="cover-page-input"
                  className="text-xs font-semibold text-slate-200"
                >
                  表紙ページ番号
                </label>
                {knownTotalPages !== null && (
                  <span className="font-mono text-[11px] text-slate-400">
                    全 {knownTotalPages} ページ
                  </span>
                )}
              </div>

              <div className="flex flex-wrap gap-1.5">
                {PAGE_PRESETS.map((presetPage) => {
                  const isExceeded =
                    knownTotalPages !== null && presetPage > knownTotalPages;
                  const isSelected = parsedPageNumber === presetPage;
                  return (
                    <button
                      key={presetPage}
                      type="button"
                      data-testid={`cover-page-preset-${presetPage}`}
                      aria-pressed={isSelected}
                      disabled={isSaving || isExceeded}
                      onClick={() => {
                        setDraftPageNumberInput(String(presetPage));
                        clearErrors();
                      }}
                      className={`touch-manipulation rounded-lg border px-3 py-1.5 font-mono text-xs font-semibold transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
                        isSelected
                          ? "border-amber-400/70 bg-amber-500/20 text-amber-100"
                          : "border-slate-700 bg-slate-950/60 text-slate-200 hover:border-slate-600"
                      }`}
                    >
                      {presetPage}P
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  data-testid="cover-page-decrement"
                  aria-label="前のページ"
                  disabled={
                    isSaving ||
                    parsedPageNumber === null ||
                    parsedPageNumber <= 1
                  }
                  onClick={() => handleStepPage(-1)}
                  className="touch-manipulation rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-xs font-bold text-slate-100 transition-colors hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  −
                </button>
                <input
                  id="cover-page-input"
                  type="number"
                  inputMode="numeric"
                  min={1}
                  max={knownTotalPages ?? undefined}
                  data-testid="cover-page-input"
                  value={draftPageNumberInput}
                  disabled={isSaving}
                  onChange={(event) => {
                    setDraftPageNumberInput(event.target.value);
                    clearErrors();
                  }}
                  className="w-24 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-center font-mono text-xs text-slate-100 focus:border-amber-400 focus:outline-none disabled:opacity-50"
                />
                <button
                  type="button"
                  data-testid="cover-page-increment"
                  aria-label="次のページ"
                  disabled={
                    isSaving ||
                    (knownTotalPages !== null &&
                      parsedPageNumber !== null &&
                      parsedPageNumber >= knownTotalPages)
                  }
                  onClick={() => handleStepPage(1)}
                  className="touch-manipulation rounded-lg border border-slate-700 bg-slate-800 px-3 py-2 text-xs font-bold text-slate-100 transition-colors hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  ＋
                </button>
                <span className="text-xs text-slate-400">ページ目</span>
              </div>
            </div>

            <div className="space-y-2.5 rounded-xl border border-slate-800 bg-slate-950/50 p-3.5">
              {volumeCount > 1 && (
                <label className="flex cursor-pointer items-start gap-2.5">
                  <input
                    type="checkbox"
                    data-testid="cover-apply-to-series-checkbox"
                    checked={draftApplyToSeries}
                    disabled={isSaving}
                    onChange={(event) => {
                      setDraftApplyToSeries(event.target.checked);
                      clearErrors();
                    }}
                    className="mt-0.5 h-4 w-4 rounded border-slate-600 bg-slate-900 text-amber-500 focus:ring-amber-400 disabled:opacity-50"
                  />
                  <span className="text-xs text-slate-200">
                    このシリーズの全巻（{volumeCount}{" "}
                    巻）に同じクロップ・ページ設定を適用
                  </span>
                </label>
              )}

              <label className="flex cursor-pointer items-start gap-2.5">
                <input
                  type="checkbox"
                  data-testid="cover-set-representative-checkbox"
                  checked={draftSetAsRepresentative}
                  disabled={isSaving}
                  onChange={(event) => {
                    setDraftSetAsRepresentative(event.target.checked);
                    clearErrors();
                  }}
                  className="mt-0.5 h-4 w-4 rounded border-slate-600 bg-slate-900 text-amber-500 focus:ring-amber-400 disabled:opacity-50"
                />
                <span className="text-xs text-slate-200">
                  この巻を作品の代表表紙に設定する
                </span>
              </label>
            </div>

            {hasError && (
              <p
                role="alert"
                data-testid="volume-cover-settings-error"
                className="rounded-lg border border-rose-500/40 bg-rose-950/50 px-3 py-2 text-xs font-medium text-rose-300"
              >
                {displayedError}
              </p>
            )}
          </div>

          <footer
            style={{
              paddingBottom: "calc(1.25rem + env(safe-area-inset-bottom, 0px))",
            }}
            className="flex items-center justify-end gap-2 border-t border-slate-800 px-5 pt-3.5"
          >
            <button
              type="button"
              data-testid="volume-cover-settings-cancel-button"
              disabled={isSaving}
              onClick={handleCloseRequest}
              className="touch-manipulation rounded-lg border border-slate-700 bg-slate-800 px-4 py-2 text-xs font-medium text-slate-200 transition-colors hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-40"
            >
              キャンセル
            </button>
            <button
              type="submit"
              data-testid="volume-cover-settings-save-button"
              disabled={isSaving}
              className="touch-manipulation rounded-lg bg-amber-500 px-4 py-2 text-xs font-semibold text-slate-950 transition-colors hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-40"
            >
              {isSaving ? "保存中..." : "保存して反映"}
            </button>
          </footer>
        </form>
      </section>
    </div>
  );
}
