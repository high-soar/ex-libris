import {
  type FormEvent,
  type ReactNode,
  type RefObject,
  useEffect,
  useRef,
  useState,
} from "react";
import type { EvaluatedCollectionItem } from "../../shared/bookshelf/collectionEvaluation";
import {
  COLLECTION_NAME_MAX_LENGTH,
  validateCollectionName,
} from "../../shared/bookshelf/collectionFilterCodec";
import { useModalFocusTrap } from "../../shared/ui/useModalFocusTrap";

export interface CollectionManagerModalProps {
  readonly isOpen: boolean;
  readonly items: readonly EvaluatedCollectionItem[];
  readonly isSaving: boolean;
  readonly errorMessage: string | null;
  readonly fallbackFocusRef?: RefObject<HTMLElement | null>;
  readonly onCreateManual: (name: string) => void | Promise<void>;
  readonly onRename: (id: string, name: string) => void | Promise<void>;
  readonly onMoveOrder: (
    id: string,
    direction: "up" | "down",
  ) => void | Promise<void>;
  readonly onDelete: (id: string) => void | Promise<void>;
  readonly onEditSmartFilter: (collectionId: string) => void;
  readonly onClearError?: () => void;
  readonly onClose: () => void;
}

function toErrorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function CollectionManagerModal({
  isOpen,
  items,
  isSaving,
  errorMessage,
  fallbackFocusRef,
  onCreateManual,
  onRename,
  onMoveOrder,
  onDelete,
  onEditSmartFilter,
  onClearError,
  onClose,
}: CollectionManagerModalProps): ReactNode {
  const dialogRef = useRef<HTMLElement | null>(null);
  const prevOpenRef = useRef<boolean>(false);

  const [createName, setCreateName] = useState<string>("");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState<string>("");
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);

  useModalFocusTrap({ isOpen, containerRef: dialogRef, fallbackFocusRef });

  useEffect(() => {
    const openedNow = isOpen && !prevOpenRef.current;
    if (openedNow) {
      setCreateName("");
      setEditingId(null);
      setEditingName("");
      setConfirmDeleteId(null);
      setLocalError(null);
    }
    prevOpenRef.current = isOpen;
  }, [isOpen]);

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

  const existingActiveNames = items.map((item) => item.collection.name);
  const displayedError = localError ?? errorMessage;
  const hasError = displayedError !== null && displayedError.length > 0;

  const clearErrors = (): void => {
    setLocalError(null);
    onClearError?.();
  };

  const handleCreateSubmit = async (
    event: FormEvent<HTMLFormElement>,
  ): Promise<void> => {
    event.preventDefault();
    if (isSaving) {
      return;
    }

    const validation = validateCollectionName(createName, existingActiveNames);
    if (!validation.ok) {
      setLocalError(validation.error);
      return;
    }

    clearErrors();
    try {
      await onCreateManual(validation.normalizedName);
      setCreateName("");
    } catch (error) {
      setLocalError(toErrorMessage(error));
    }
  };

  const handleStartRename = (item: EvaluatedCollectionItem): void => {
    clearErrors();
    setConfirmDeleteId(null);
    setEditingId(item.collection.id);
    setEditingName(item.collection.name);
  };

  const handleRenameSubmit = async (
    event: FormEvent<HTMLFormElement>,
    item: EvaluatedCollectionItem,
  ): Promise<void> => {
    event.preventDefault();
    const validation = validateCollectionName(
      editingName,
      existingActiveNames,
      item.collection.name,
    );
    if (!validation.ok) {
      setLocalError(validation.error);
      return;
    }

    clearErrors();
    try {
      await onRename(item.collection.id, validation.normalizedName);
      setEditingId(null);
      setEditingName("");
    } catch (error) {
      setLocalError(toErrorMessage(error));
    }
  };

  const handleMoveOrder = async (
    id: string,
    direction: "up" | "down",
  ): Promise<void> => {
    clearErrors();
    try {
      await onMoveOrder(id, direction);
    } catch (error) {
      setLocalError(toErrorMessage(error));
    }
  };

  const handleConfirmDelete = async (id: string): Promise<void> => {
    clearErrors();
    try {
      await onDelete(id);
      setConfirmDeleteId(null);
    } catch (error) {
      setLocalError(toErrorMessage(error));
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
      <div
        data-testid="collection-manager-backdrop"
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
        data-testid="collection-manager-modal"
        role="dialog"
        aria-modal="true"
        aria-label="コレクションを管理"
        style={{
          paddingBottom: "calc(1.25rem + env(safe-area-inset-bottom, 0px))",
        }}
        className="relative z-10 flex max-h-[85vh] w-full max-w-xl flex-col rounded-2xl border border-slate-700/80 bg-slate-900 p-5 text-slate-100 shadow-2xl focus:outline-none"
      >
        <div className="flex items-center justify-between gap-3">
          <h2 className="min-w-0 text-sm font-bold text-white sm:text-base">
            コレクションを管理
          </h2>
          <button
            type="button"
            data-testid="collection-manager-close-button"
            disabled={isSaving}
            onClick={onClose}
            className="shrink-0 whitespace-nowrap touch-manipulation rounded-lg border border-slate-700 bg-slate-800 px-3 py-1 text-xs font-medium text-slate-200 transition-colors hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-40"
          >
            閉じる
          </button>
        </div>

        <form
          data-testid="collection-create-form"
          onSubmit={(event) => {
            void handleCreateSubmit(event);
          }}
          className="mt-3 flex flex-col gap-2 sm:flex-row"
        >
          <input
            type="text"
            data-testid="collection-create-name-input"
            aria-label="新しい手動コレクション名"
            maxLength={COLLECTION_NAME_MAX_LENGTH}
            disabled={isSaving}
            value={createName}
            onChange={(event) => {
              setCreateName(event.currentTarget.value);
              if (localError !== null) {
                setLocalError(null);
              }
            }}
            placeholder="新しい手動コレクション名（1〜40文字）"
            className="min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:border-indigo-400 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50 sm:text-sm"
          />
          <button
            type="submit"
            data-testid="collection-create-submit-button"
            disabled={isSaving}
            className="shrink-0 touch-manipulation rounded-lg bg-indigo-500 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-indigo-400 disabled:cursor-not-allowed disabled:opacity-40 sm:text-sm"
          >
            {isSaving ? "保存中..." : "手動棚を追加"}
          </button>
        </form>

        {hasError && (
          <p
            role="alert"
            data-testid="collection-manager-error"
            className="mt-3 rounded-lg border border-rose-500/40 bg-rose-950/50 px-3 py-2 text-xs font-medium text-rose-300"
          >
            {displayedError}
          </p>
        )}

        <div className="mt-4 min-h-0 flex-1 overflow-y-auto pr-0.5">
          {items.length === 0 ? (
            <p
              data-testid="collection-manager-empty"
              className="rounded-xl border border-dashed border-slate-800 bg-slate-950/40 px-4 py-8 text-center text-xs text-slate-400"
            >
              登録済みのコレクションはまだありません。上のフォームから手動棚を追加するか、検索ダイアログからスマート棚を保存してください。
            </p>
          ) : (
            <ul className="space-y-2.5">
              {items.map((item, index) => {
                const isSmart = item.collection.kind === "smart";
                const isEditing = editingId === item.collection.id;
                const isConfirmingDelete =
                  confirmDeleteId === item.collection.id;

                return (
                  <li
                    key={item.collection.id}
                    data-testid="collection-manager-item"
                    data-collection-id={item.collection.id}
                    className="rounded-xl border border-slate-800 bg-slate-950/60 p-3"
                  >
                    {isEditing ? (
                      <form
                        onSubmit={(event) => {
                          void handleRenameSubmit(event, item);
                        }}
                        className="flex flex-col gap-2 sm:flex-row sm:items-center"
                      >
                        <input
                          type="text"
                          data-testid="collection-rename-input"
                          aria-label="コレクション名を変更"
                          maxLength={COLLECTION_NAME_MAX_LENGTH}
                          disabled={isSaving}
                          value={editingName}
                          onChange={(event) =>
                            setEditingName(event.currentTarget.value)
                          }
                          className="min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-100 focus:border-indigo-400 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50"
                        />
                        <div className="flex shrink-0 items-center gap-1.5">
                          <button
                            type="submit"
                            data-testid="collection-rename-save-button"
                            disabled={isSaving}
                            className="touch-manipulation rounded-lg bg-indigo-500 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-indigo-400 disabled:cursor-not-allowed disabled:opacity-40"
                          >
                            保存
                          </button>
                          <button
                            type="button"
                            data-testid="collection-rename-cancel-button"
                            disabled={isSaving}
                            onClick={() => {
                              setEditingId(null);
                              setEditingName("");
                              setLocalError(null);
                            }}
                            className="touch-manipulation rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-40"
                          >
                            キャンセル
                          </button>
                        </div>
                      </form>
                    ) : (
                      <div className="flex flex-col gap-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                            <span
                              className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                                isSmart
                                  ? "bg-sky-500/20 text-sky-200"
                                  : "bg-slate-800 text-slate-300"
                              }`}
                            >
                              {isSmart ? "スマート" : "手動"}
                            </span>
                            <span className="truncate text-sm font-semibold text-white">
                              {item.collection.name}
                            </span>
                            <span className="text-xs text-slate-400">
                              {item.seriesCount} 作品
                            </span>
                            {item.isBrokenSmartFilter && (
                              <span
                                data-testid="collection-manager-broken-badge"
                                className="rounded-full border border-amber-500/50 bg-amber-500/20 px-2 py-0.5 text-[10px] font-semibold text-amber-200"
                              >
                                条件破損
                              </span>
                            )}
                          </div>

                          <div className="flex shrink-0 items-center gap-1">
                            <button
                              type="button"
                              data-testid="collection-move-up-button"
                              aria-label={`${item.collection.name}を上へ移動`}
                              disabled={isSaving || index === 0}
                              onClick={() => {
                                void handleMoveOrder(item.collection.id, "up");
                              }}
                              className="touch-manipulation rounded-lg border border-slate-700 bg-slate-800 px-2 py-1 text-xs font-medium text-slate-200 transition-colors hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-35"
                            >
                              ↑
                            </button>
                            <button
                              type="button"
                              data-testid="collection-move-down-button"
                              aria-label={`${item.collection.name}を下へ移動`}
                              disabled={isSaving || index === items.length - 1}
                              onClick={() => {
                                void handleMoveOrder(
                                  item.collection.id,
                                  "down",
                                );
                              }}
                              className="touch-manipulation rounded-lg border border-slate-700 bg-slate-800 px-2 py-1 text-xs font-medium text-slate-200 transition-colors hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-35"
                            >
                              ↓
                            </button>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center justify-end gap-1.5">
                          <button
                            type="button"
                            data-testid="collection-rename-button"
                            disabled={isSaving}
                            onClick={() => handleStartRename(item)}
                            className="touch-manipulation rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs font-medium text-slate-200 transition-colors hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-40"
                          >
                            名前変更
                          </button>

                          {isSmart && (
                            <button
                              type="button"
                              data-testid="collection-edit-filter-button"
                              disabled={isSaving}
                              onClick={() =>
                                onEditSmartFilter(item.collection.id)
                              }
                              className="touch-manipulation rounded-lg border border-sky-500/40 bg-sky-500/15 px-2.5 py-1 text-xs font-medium text-sky-200 transition-colors hover:bg-sky-500/25 disabled:cursor-not-allowed disabled:opacity-40"
                            >
                              条件を編集
                            </button>
                          )}

                          {isConfirmingDelete ? (
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                data-testid="collection-confirm-delete-button"
                                disabled={isSaving}
                                onClick={() => {
                                  void handleConfirmDelete(item.collection.id);
                                }}
                                className="touch-manipulation rounded-lg border border-rose-500/60 bg-rose-600 px-2.5 py-1 text-xs font-semibold text-white transition-colors hover:bg-rose-500 disabled:cursor-not-allowed disabled:opacity-40"
                              >
                                本当に削除
                              </button>
                              <button
                                type="button"
                                data-testid="collection-cancel-delete-button"
                                disabled={isSaving}
                                onClick={() => setConfirmDeleteId(null)}
                                className="touch-manipulation rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs font-medium text-slate-200 transition-colors hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-40"
                              >
                                キャンセル
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              data-testid="collection-delete-button"
                              disabled={isSaving}
                              onClick={() => {
                                clearErrors();
                                setEditingId(null);
                                setConfirmDeleteId(item.collection.id);
                              }}
                              className="touch-manipulation rounded-lg border border-rose-500/40 bg-rose-500/15 px-2.5 py-1 text-xs font-medium text-rose-200 transition-colors hover:bg-rose-500/25 disabled:cursor-not-allowed disabled:opacity-40"
                            >
                              削除
                            </button>
                          )}
                        </div>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </section>
    </div>
  );
}
