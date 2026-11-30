import {
  type FormEvent,
  type ReactNode,
  type RefObject,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  COLLECTION_NAME_MAX_LENGTH,
  validateCollectionName,
} from "../../shared/bookshelf/collectionFilterCodec";
import { useModalFocusTrap } from "../../shared/ui/useModalFocusTrap";
import type { CollectionRecord } from "../../storage/types";

export interface SeriesCollectionsModalProps {
  readonly isOpen: boolean;
  readonly seriesTitle: string;
  readonly manualCollections: readonly CollectionRecord[];
  readonly assignedCollectionIds: readonly string[];
  readonly isSaving: boolean;
  readonly errorMessage: string | null;
  readonly fallbackFocusRef?: RefObject<HTMLElement | null>;
  readonly onQuickCreateManualCollection: (
    name: string,
  ) => Promise<CollectionRecord | null> | CollectionRecord | null;
  readonly onSave: (
    selectedCollectionIds: readonly string[],
  ) => void | Promise<void>;
  readonly onClearError?: () => void;
  readonly onClose: () => void;
}

function toErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function SeriesCollectionsModal({
  isOpen,
  seriesTitle,
  manualCollections,
  assignedCollectionIds,
  isSaving,
  errorMessage,
  fallbackFocusRef,
  onQuickCreateManualCollection,
  onSave,
  onClearError,
  onClose,
}: SeriesCollectionsModalProps): ReactNode {
  const dialogRef = useRef<HTMLElement | null>(null);
  const prevOpenRef = useRef<boolean>(false);

  const [draftSelectedIds, setDraftSelectedIds] = useState<readonly string[]>(
    () => [...assignedCollectionIds],
  );
  const [quickCreateName, setQuickCreateName] = useState<string>("");
  const [localError, setLocalError] = useState<string | null>(null);

  useModalFocusTrap({ isOpen, containerRef: dialogRef, fallbackFocusRef });

  useEffect(() => {
    const openedNow = isOpen && !prevOpenRef.current;
    if (openedNow) {
      setDraftSelectedIds([...assignedCollectionIds]);
      setQuickCreateName("");
      setLocalError(null);
    }
    prevOpenRef.current = isOpen;
  }, [assignedCollectionIds, isOpen]);

  useEffect(() => {
    if (!isOpen) {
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
  }, [isOpen, isSaving, onClearError, onClose]);

  if (!isOpen) {
    return null;
  }

  const existingManualNames = manualCollections.map(
    (collection) => collection.name,
  );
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

  const handleToggleCollection = (collectionId: string): void => {
    clearErrors();
    setDraftSelectedIds((prev) =>
      prev.includes(collectionId)
        ? prev.filter((id) => id !== collectionId)
        : [...prev, collectionId],
    );
  };

  const handleQuickCreateSubmit = async (
    event: FormEvent<HTMLFormElement>,
  ): Promise<void> => {
    event.preventDefault();
    if (isSaving) {
      return;
    }

    const validation = validateCollectionName(
      quickCreateName,
      existingManualNames,
    );
    if (!validation.ok) {
      setLocalError(validation.error);
      return;
    }

    clearErrors();
    try {
      const created = await onQuickCreateManualCollection(
        validation.normalizedName,
      );
      if (created !== null) {
        setQuickCreateName("");
        setDraftSelectedIds((prev) =>
          prev.includes(created.id) ? prev : [...prev, created.id],
        );
      }
    } catch (error) {
      setLocalError(toErrorMessage(error));
    }
  };

  const handleSaveClick = async (): Promise<void> => {
    clearErrors();
    try {
      await onSave(draftSelectedIds);
    } catch (error) {
      setLocalError(toErrorMessage(error));
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div
        data-testid="series-collections-backdrop"
        aria-hidden="true"
        onClick={handleCloseRequest}
        className="fixed inset-0 bg-slate-950/80"
      />
      <section
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="コレクション設定"
        tabIndex={-1}
        className="relative z-10 flex max-h-[90vh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-slate-700 bg-slate-900 shadow-2xl"
      >
        <header className="flex items-start justify-between gap-3 border-b border-slate-800 px-5 py-4">
          <div className="min-w-0">
            <h2 className="text-base font-bold text-white">コレクション設定</h2>
            <p className="mt-0.5 truncate text-xs text-slate-400">
              {seriesTitle}
            </p>
          </div>
          <button
            type="button"
            data-testid="series-collections-close-button"
            disabled={isSaving}
            onClick={handleCloseRequest}
            className="shrink-0 touch-manipulation rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-40"
          >
            閉じる
          </button>
        </header>

        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
          <form
            onSubmit={(event) => {
              void handleQuickCreateSubmit(event);
            }}
            className="space-y-2 rounded-xl border border-slate-800 bg-slate-950/60 p-3.5"
          >
            <label
              htmlFor="series-collections-quick-create-input"
              className="block text-xs font-semibold text-slate-200"
            >
              新しい手動コレクションを作成して追加
            </label>
            <div className="flex flex-col gap-2 sm:flex-row">
              <input
                id="series-collections-quick-create-input"
                type="text"
                data-testid="series-collections-quick-create-input"
                value={quickCreateName}
                maxLength={COLLECTION_NAME_MAX_LENGTH}
                disabled={isSaving}
                onChange={(event) => {
                  setQuickCreateName(event.target.value);
                  clearErrors();
                }}
                placeholder="例: 週末イッキ読み（1〜40文字）"
                className="min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:border-indigo-400 focus:outline-none disabled:opacity-50"
              />
              <button
                type="submit"
                data-testid="series-collections-quick-create-button"
                disabled={isSaving}
                className="shrink-0 touch-manipulation rounded-lg bg-indigo-500 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-indigo-400 disabled:cursor-not-allowed disabled:opacity-40"
              >
                作成してチェック
              </button>
            </div>
          </form>

          {hasError && (
            <p
              role="alert"
              data-testid="series-collections-error"
              className="rounded-lg border border-rose-500/40 bg-rose-950/50 px-3 py-2 text-xs font-medium text-rose-300"
            >
              {displayedError}
            </p>
          )}

          {manualCollections.length === 0 ? (
            <div
              data-testid="series-collections-empty"
              className="rounded-xl border border-dashed border-slate-700 bg-slate-950/40 px-4 py-8 text-center text-xs text-slate-400"
            >
              手動コレクションがまだありません。上のフォームから新しいコレクションを作成できます。
            </div>
          ) : (
            <ul className="space-y-2">
              {manualCollections.map((collection) => {
                const isChecked = draftSelectedIds.includes(collection.id);
                return (
                  <li key={collection.id}>
                    <label className="flex cursor-pointer items-center gap-3 rounded-xl border border-slate-800 bg-slate-950/50 px-3.5 py-2.5 transition-colors hover:border-slate-700">
                      <input
                        type="checkbox"
                        data-testid="series-collections-checkbox"
                        data-collection-id={collection.id}
                        checked={isChecked}
                        disabled={isSaving}
                        onChange={() => handleToggleCollection(collection.id)}
                        className="h-4 w-4 rounded border-slate-600 bg-slate-900 text-indigo-500 focus:ring-indigo-400 disabled:opacity-50"
                      />
                      <span className="min-w-0 flex-1 truncate text-sm font-medium text-slate-100">
                        {collection.name}
                      </span>
                    </label>
                  </li>
                );
              })}
            </ul>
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
            data-testid="series-collections-cancel-button"
            disabled={isSaving}
            onClick={handleCloseRequest}
            className="touch-manipulation rounded-lg border border-slate-700 bg-slate-800 px-4 py-2 text-xs font-medium text-slate-200 transition-colors hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-40"
          >
            キャンセル
          </button>
          <button
            type="button"
            data-testid="series-collections-save-button"
            disabled={isSaving}
            onClick={() => {
              void handleSaveClick();
            }}
            className="touch-manipulation rounded-lg bg-indigo-500 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-indigo-400 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {isSaving ? "保存中..." : "保存"}
          </button>
        </footer>
      </section>
    </div>
  );
}
