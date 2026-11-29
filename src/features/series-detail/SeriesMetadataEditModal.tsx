import {
  type FormEvent,
  type ReactNode,
  type RefObject,
  useEffect,
  useRef,
  useState,
} from "react";
import { generateInitialTitleReading } from "../../providers/filename/textNormalization";
import { useModalFocusTrap } from "../../shared/ui/useModalFocusTrap";
import type { UpdateManualMetadataInput } from "../../storage/repositories/seriesRepository";
import type { PublicationStatus, SeriesRecord } from "../../storage/types";

export interface SeriesMetadataEditModalProps {
  readonly isOpen: boolean;
  readonly series: SeriesRecord;
  readonly isSaving: boolean;
  readonly errorMessage: string | null;
  readonly fallbackFocusRef?: RefObject<HTMLElement | null>;
  readonly onSubmit: (input: UpdateManualMetadataInput) => void;
  readonly onClose: () => void;
}

const LIST_SPLIT_PATTERN = /[,，、\r\n]+/;

function splitUniqueList(raw: string): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  for (const part of raw.split(LIST_SPLIT_PATTERN)) {
    const trimmed = part.trim();
    if (trimmed.length > 0 && !seen.has(trimmed)) {
      seen.add(trimmed);
      result.push(trimmed);
    }
  }
  return result;
}

function parseKnownTotalVolumes(
  raw: string,
):
  | { readonly ok: true; readonly value: number | null }
  | { readonly ok: false } {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return { ok: true, value: null };
  }
  if (!/^\d+$/.test(trimmed)) {
    return { ok: false };
  }
  const parsed = Number(trimmed);
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    return { ok: false };
  }
  return { ok: true, value: parsed };
}

export function SeriesMetadataEditModal({
  isOpen,
  series,
  isSaving,
  errorMessage,
  fallbackFocusRef,
  onSubmit,
  onClose,
}: SeriesMetadataEditModalProps): ReactNode {
  const dialogRef = useRef<HTMLElement | null>(null);
  const prevOpenRef = useRef<boolean>(false);
  const prevSeriesIdRef = useRef<string>(series.id);

  const [titleInput, setTitleInput] = useState<string>(() => series.title);
  const [readingInput, setReadingInput] = useState<string>(
    () => series.titleReading,
  );
  const [authorsInput, setAuthorsInput] = useState<string>(() =>
    series.authors.join(", "),
  );
  const [publisherInput, setPublisherInput] = useState<string>(
    () => series.publisher,
  );
  const [labelInput, setLabelInput] = useState<string>(() => series.label);
  const [publicationStatus, setPublicationStatus] = useState<PublicationStatus>(
    () => series.publicationStatus,
  );
  const [knownVolumesInput, setKnownVolumesInput] = useState<string>(() =>
    series.knownTotalVolumes !== null ? String(series.knownTotalVolumes) : "",
  );
  const [tagsInput, setTagsInput] = useState<string>(() =>
    series.tags.join(", "),
  );
  const [synopsisInput, setSynopsisInput] = useState<string>(
    () => series.synopsis,
  );
  const [metadataLocked, setMetadataLocked] = useState<boolean>(true);
  const [validationError, setValidationError] = useState<string | null>(null);

  useModalFocusTrap({ isOpen, containerRef: dialogRef, fallbackFocusRef });

  useEffect(() => {
    const openedNow = isOpen && !prevOpenRef.current;
    const seriesChangedWhileOpen =
      isOpen && prevSeriesIdRef.current !== series.id;
    if (openedNow || seriesChangedWhileOpen) {
      setTitleInput(series.title);
      setReadingInput(series.titleReading);
      setAuthorsInput(series.authors.join(", "));
      setPublisherInput(series.publisher);
      setLabelInput(series.label);
      setPublicationStatus(series.publicationStatus);
      setKnownVolumesInput(
        series.knownTotalVolumes !== null
          ? String(series.knownTotalVolumes)
          : "",
      );
      setTagsInput(series.tags.join(", "));
      setSynopsisInput(series.synopsis);
      setMetadataLocked(true);
      setValidationError(null);
    }
    prevOpenRef.current = isOpen;
    prevSeriesIdRef.current = series.id;
  }, [isOpen, series]);

  useEffect(() => {
    if (!isOpen) {
      return;
    }
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== "Escape" || isSaving) {
        return;
      }
      event.preventDefault();
      onClose();
    };
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [isOpen, isSaving, onClose]);

  if (!isOpen) {
    return null;
  }

  const displayedError = validationError ?? errorMessage;
  const hasError = displayedError !== null && displayedError.length > 0;

  const handleSubmit = (event: FormEvent<HTMLFormElement>): void => {
    event.preventDefault();
    if (isSaving) {
      return;
    }

    const trimmedTitle = titleInput.trim();
    if (trimmedTitle.length === 0) {
      setValidationError("作品タイトルは必須です。");
      return;
    }

    const parsedVolumes = parseKnownTotalVolumes(knownVolumesInput);
    if (!parsedVolumes.ok) {
      setValidationError(
        "既刊巻数は 1 以上の整数または空欄で入力してください。",
      );
      return;
    }

    setValidationError(null);
    const normalizedReading =
      readingInput.trim().length > 0
        ? generateInitialTitleReading(readingInput)
        : generateInitialTitleReading(trimmedTitle);

    onSubmit({
      title: trimmedTitle,
      titleReading: normalizedReading,
      authors: splitUniqueList(authorsInput),
      publisher: publisherInput.trim(),
      label: labelInput.trim(),
      tags: splitUniqueList(tagsInput),
      synopsis: synopsisInput.trim(),
      publicationStatus,
      knownTotalVolumes: parsedVolumes.value,
      metadataLocked,
    });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div
        data-testid="metadata-edit-backdrop"
        aria-hidden="true"
        onClick={() => {
          if (!isSaving) {
            onClose();
          }
        }}
        className="fixed inset-0 bg-slate-950/80"
      />
      <section
        ref={dialogRef}
        tabIndex={-1}
        data-testid="series-metadata-edit-modal"
        role="dialog"
        aria-modal="true"
        aria-label="書誌情報を手動編集"
        style={{
          paddingBottom: "calc(1.25rem + env(safe-area-inset-bottom, 0px))",
        }}
        className="relative z-10 flex max-h-[85vh] w-full max-w-xl flex-col rounded-2xl border border-slate-700/80 bg-slate-900 p-5 text-slate-100 shadow-2xl focus:outline-none"
      >
        <div className="flex items-center justify-between gap-3">
          <h2 className="min-w-0 text-sm font-bold text-white sm:text-base">
            書誌情報を手動編集
          </h2>
          <button
            type="button"
            data-testid="close-metadata-edit-button"
            disabled={isSaving}
            onClick={onClose}
            className="shrink-0 whitespace-nowrap touch-manipulation rounded-lg border border-slate-700 bg-slate-800 px-3 py-1 text-xs font-medium text-slate-200 transition-colors hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-40"
          >
            閉じる
          </button>
        </div>

        <form
          data-testid="metadata-edit-form"
          onSubmit={handleSubmit}
          className="mt-3 flex min-h-0 flex-1 flex-col gap-3"
        >
          {hasError && (
            <p
              role="alert"
              data-testid="metadata-edit-error"
              className="rounded-lg border border-rose-500/40 bg-rose-950/50 px-3 py-2 text-xs font-medium text-rose-300"
            >
              {displayedError}
            </p>
          )}

          <div className="min-h-0 flex-1 space-y-3 overflow-y-auto pr-0.5">
            <div>
              <label
                htmlFor="metadata-edit-title-input"
                className="block text-[11px] font-medium text-slate-300"
              >
                作品タイトル（必須）
              </label>
              <input
                id="metadata-edit-title-input"
                type="text"
                data-testid="metadata-edit-title-input"
                value={titleInput}
                disabled={isSaving}
                onChange={(event) => {
                  setTitleInput(event.currentTarget.value);
                  if (validationError !== null) {
                    setValidationError(null);
                  }
                }}
                className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 focus:border-indigo-400 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50 sm:text-sm"
              />
            </div>

            <div>
              <label
                htmlFor="metadata-edit-reading-input"
                className="block text-[11px] font-medium text-slate-300"
              >
                読み仮名（ひらがな自動正規化・空欄時は自動生成）
              </label>
              <input
                id="metadata-edit-reading-input"
                type="text"
                data-testid="metadata-edit-reading-input"
                value={readingInput}
                disabled={isSaving}
                onChange={(event) => setReadingInput(event.currentTarget.value)}
                onBlur={() => {
                  if (readingInput.trim().length > 0) {
                    setReadingInput(generateInitialTitleReading(readingInput));
                  }
                }}
                className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 focus:border-indigo-400 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50 sm:text-sm"
              />
            </div>

            <div>
              <label
                htmlFor="metadata-edit-authors-input"
                className="block text-[11px] font-medium text-slate-300"
              >
                著者（カンマ／読点／改行区切り）
              </label>
              <textarea
                id="metadata-edit-authors-input"
                rows={2}
                data-testid="metadata-edit-authors-input"
                value={authorsInput}
                disabled={isSaving}
                onChange={(event) => setAuthorsInput(event.currentTarget.value)}
                className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 focus:border-indigo-400 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50 sm:text-sm"
              />
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="metadata-edit-publisher-input"
                  className="block text-[11px] font-medium text-slate-300"
                >
                  出版社
                </label>
                <input
                  id="metadata-edit-publisher-input"
                  type="text"
                  data-testid="metadata-edit-publisher-input"
                  value={publisherInput}
                  disabled={isSaving}
                  onChange={(event) =>
                    setPublisherInput(event.currentTarget.value)
                  }
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 focus:border-indigo-400 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50 sm:text-sm"
                />
              </div>

              <div>
                <label
                  htmlFor="metadata-edit-label-input"
                  className="block text-[11px] font-medium text-slate-300"
                >
                  レーベル
                </label>
                <input
                  id="metadata-edit-label-input"
                  type="text"
                  data-testid="metadata-edit-label-input"
                  value={labelInput}
                  disabled={isSaving}
                  onChange={(event) => setLabelInput(event.currentTarget.value)}
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 focus:border-indigo-400 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50 sm:text-sm"
                />
              </div>
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label
                  htmlFor="metadata-edit-status-select"
                  className="block text-[11px] font-medium text-slate-300"
                >
                  連載状況
                </label>
                <select
                  id="metadata-edit-status-select"
                  data-testid="metadata-edit-status-select"
                  value={publicationStatus}
                  disabled={isSaving}
                  onChange={(event) =>
                    setPublicationStatus(
                      event.currentTarget.value as PublicationStatus,
                    )
                  }
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 focus:border-indigo-400 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50 sm:text-sm"
                >
                  <option value="unknown">不明</option>
                  <option value="ongoing">連載中</option>
                  <option value="completed">完結</option>
                </select>
              </div>

              <div>
                <label
                  htmlFor="metadata-edit-known-volumes-input"
                  className="block text-[11px] font-medium text-slate-300"
                >
                  既刊巻数（1以上の整数または空欄）
                </label>
                <input
                  id="metadata-edit-known-volumes-input"
                  type="text"
                  inputMode="numeric"
                  data-testid="metadata-edit-known-volumes-input"
                  value={knownVolumesInput}
                  disabled={isSaving}
                  onChange={(event) => {
                    setKnownVolumesInput(event.currentTarget.value);
                    if (validationError !== null) {
                      setValidationError(null);
                    }
                  }}
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 focus:border-indigo-400 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50 sm:text-sm"
                />
              </div>
            </div>

            <div>
              <label
                htmlFor="metadata-edit-tags-input"
                className="block text-[11px] font-medium text-slate-300"
              >
                ジャンル・タグ（カンマ／読点／改行区切り）
              </label>
              <textarea
                id="metadata-edit-tags-input"
                rows={2}
                data-testid="metadata-edit-tags-input"
                value={tagsInput}
                disabled={isSaving}
                onChange={(event) => setTagsInput(event.currentTarget.value)}
                className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 focus:border-indigo-400 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50 sm:text-sm"
              />
            </div>

            <div>
              <label
                htmlFor="metadata-edit-synopsis-input"
                className="block text-[11px] font-medium text-slate-300"
              >
                あらすじ
              </label>
              <textarea
                id="metadata-edit-synopsis-input"
                rows={3}
                data-testid="metadata-edit-synopsis-input"
                value={synopsisInput}
                disabled={isSaving}
                onChange={(event) =>
                  setSynopsisInput(event.currentTarget.value)
                }
                className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 focus:border-indigo-400 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50 sm:text-sm"
              />
            </div>

            <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-slate-800 bg-slate-950/60 px-3 py-2 text-xs text-slate-200">
              <input
                type="checkbox"
                data-testid="metadata-edit-lock-checkbox"
                checked={metadataLocked}
                disabled={isSaving}
                onChange={(event) =>
                  setMetadataLocked(event.currentTarget.checked)
                }
                className="h-4 w-4 rounded border-slate-600 bg-slate-900 accent-indigo-500 disabled:cursor-not-allowed"
              />
              <span>自動書誌補完による上書きをロックする</span>
            </label>
          </div>

          <div className="flex items-center justify-end gap-2 border-t border-slate-800 pt-3">
            <button
              type="button"
              data-testid="metadata-edit-cancel-button"
              disabled={isSaving}
              onClick={onClose}
              className="touch-manipulation rounded-lg border border-slate-700 bg-slate-800 px-3.5 py-2 text-xs font-medium text-slate-200 transition-colors hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-40 sm:text-sm"
            >
              キャンセル
            </button>
            <button
              type="submit"
              data-testid="metadata-edit-submit-button"
              disabled={isSaving}
              className="touch-manipulation rounded-lg bg-indigo-500 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-indigo-400 disabled:cursor-not-allowed disabled:opacity-40 sm:text-sm"
            >
              {isSaving ? "保存中..." : "保存する"}
            </button>
          </div>
        </form>
      </section>
    </div>
  );
}
