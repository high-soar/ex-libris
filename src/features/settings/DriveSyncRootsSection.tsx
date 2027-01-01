import {
  type FormEvent,
  type ReactNode,
  type RefObject,
  useEffect,
  useRef,
  useState,
} from "react";
import { hasAnySecretRoot } from "../../shared/bookshelf/secretIsolation";
import {
  WING_DISPLAY_NAME_MAX_LENGTH,
  WING_ICON_PRESETS,
  WING_THEME_PRESETS,
  type WingIconPreset,
  type WingThemePreset,
  getWingIconPresetMeta,
  getWingThemePresetMeta,
  normalizeWingDisplayNameInput,
  resolveWingDisplayName,
} from "../../shared/bookshelf/wingTheme";
import type {
  DriveSyncRootRecord,
  UpdateWingSettingsInput,
} from "../../storage/types";

export interface DriveSyncRootsSectionProps {
  readonly roots: readonly DriveSyncRootRecord[];
  readonly isConnected: boolean;
  readonly folderInput: string;
  readonly isSubmitting: boolean;
  readonly isAuthBusy?: boolean;
  readonly isSyncing?: boolean;
  readonly isSavingSyncRoot?: boolean;
  readonly isClearingStorageCache?: boolean;
  readonly isRunningManualBackup?: boolean;
  readonly isSavingCloudBackupSettings?: boolean;
  readonly isRestoringBackup?: boolean;
  readonly isDeletingCloudCovers?: boolean;
  readonly isAuthorizingAppDataScope?: boolean;
  readonly isSecretVisible?: boolean;
  readonly editingWingFolderId?: string | null;
  readonly errorMessage: string | null;
  readonly openFolderPickerButtonRef?: RefObject<HTMLButtonElement | null>;
  readonly onChangeFolderInput: (value: string) => void;
  readonly onAddFolderByInput: () => void;
  readonly onOpenFolderPicker: () => void;
  readonly onToggleRootEnabled: (
    folderId: string,
    nextEnabled: boolean,
  ) => void;
  readonly onToggleRootMetadataFetch: (
    folderId: string,
    nextEnabled: boolean,
  ) => void;
  readonly onToggleRootSecret?: (folderId: string, nextSecret: boolean) => void;
  readonly onToggleSecretVisible?: () => void;
  readonly onToggleWingEditor?: (folderId: string | null) => void;
  readonly onSaveWingSettings?: (
    folderId: string,
    input: UpdateWingSettingsInput,
  ) => void;
  readonly onRemoveRoot: (folderId: string) => void;
}

function WingSettingsEditor({
  root,
  isDisabled,
  isSaving,
  validationError,
  onValidationError,
  onSave,
  onCancel,
}: {
  readonly root: DriveSyncRootRecord;
  readonly isDisabled: boolean;
  readonly isSaving: boolean;
  readonly validationError: string | null;
  readonly onValidationError: (message: string | null) => void;
  readonly onSave: (input: UpdateWingSettingsInput) => void;
  readonly onCancel: () => void;
}): ReactNode {
  const [displayNameInput, setDisplayNameInput] = useState<string>(
    root.displayName ?? "",
  );
  const [iconPreset, setIconPreset] = useState<WingIconPreset>(root.iconPreset);
  const [themePreset, setThemePreset] = useState<WingThemePreset>(
    root.themePreset,
  );
  const nameInputRef = useRef<HTMLInputElement | null>(null);

  const inputId = `wing-display-name-${root.folderId}`;
  const errorId = `wing-display-name-error-${root.folderId}`;
  const hasValidationError = validationError !== null;

  const handleSaveClick = () => {
    const validation = normalizeWingDisplayNameInput(displayNameInput);
    if (!validation.ok) {
      onValidationError(validation.error);
      const nameInput = nameInputRef.current!;
      if (typeof nameInput.scrollIntoView === "function") {
        nameInput.scrollIntoView({ behavior: "smooth", block: "center" });
      }
      nameInput.focus({ preventScroll: true });
      return;
    }
    onValidationError(null);
    onSave({
      displayName: validation.value,
      iconPreset,
      themePreset,
    });
  };

  const handleCancelClick = () => {
    onValidationError(null);
    onCancel();
  };

  return (
    <div
      data-testid="wing-settings-editor"
      className="space-y-4 rounded-lg border border-slate-800 bg-slate-900/90 p-3.5 sm:p-4"
    >
      <div>
        <label
          htmlFor={inputId}
          className="block text-xs font-semibold text-slate-200"
        >
          館表示名（任意・最大 {WING_DISPLAY_NAME_MAX_LENGTH} 文字）
        </label>
        <input
          ref={nameInputRef}
          id={inputId}
          type="text"
          data-testid="wing-display-name-input"
          placeholder={`${root.folderName}（未入力時はフォルダ名を使用）`}
          value={displayNameInput}
          disabled={isDisabled}
          aria-invalid={hasValidationError}
          aria-describedby={hasValidationError ? errorId : undefined}
          onChange={(event) => {
            setDisplayNameInput(event.currentTarget.value);
            onValidationError(null);
          }}
          className={`mt-1.5 w-full rounded-lg border bg-slate-950 px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50 sm:text-sm ${
            hasValidationError
              ? "border-rose-500/80 focus:border-rose-400"
              : "border-slate-700 focus:border-amber-400"
          }`}
        />
        {hasValidationError && (
          <p
            id={errorId}
            role="alert"
            data-testid="wing-display-name-error"
            className="mt-1.5 text-xs font-medium text-rose-300"
          >
            {validationError}
          </p>
        )}
      </div>

      <div>
        <p className="text-xs font-semibold text-slate-200">
          館アイコンプリセット
        </p>
        <div
          role="group"
          aria-label="館アイコンプリセット"
          className="mt-1.5 flex flex-wrap gap-2"
        >
          {WING_ICON_PRESETS.map((preset) => {
            const isSelected = iconPreset === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                data-testid="wing-icon-preset-button"
                data-icon-preset={preset.id}
                aria-pressed={isSelected}
                disabled={isDisabled}
                onClick={() => setIconPreset(preset.id)}
                className={`touch-manipulation inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
                  isSelected
                    ? "border-amber-400/60 bg-amber-500/20 text-amber-100"
                    : "border-slate-700 bg-slate-950 text-slate-300 hover:bg-slate-800"
                }`}
              >
                <span aria-hidden="true">{preset.emoji}</span>
                <span>{preset.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div>
        <p className="text-xs font-semibold text-slate-200">
          館照明カラープリセット
        </p>
        <div
          role="group"
          aria-label="館照明カラープリセット"
          className="mt-1.5 flex flex-wrap gap-2"
        >
          {WING_THEME_PRESETS.map((preset) => {
            const isSelected = themePreset === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                data-testid="wing-theme-preset-button"
                data-theme-preset={preset.id}
                aria-pressed={isSelected}
                disabled={isDisabled}
                onClick={() => setThemePreset(preset.id)}
                className={`touch-manipulation inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
                  isSelected
                    ? "border-amber-400/60 bg-slate-800 text-white"
                    : "border-slate-700 bg-slate-950 text-slate-300 hover:bg-slate-800"
                }`}
              >
                <span
                  aria-hidden="true"
                  className="h-2.5 w-2.5 shrink-0 rounded-full"
                  style={{ backgroundColor: preset.accentColor }}
                />
                <span>{preset.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
        <button
          type="button"
          data-testid="cancel-wing-settings-button"
          disabled={isDisabled}
          onClick={handleCancelClick}
          className="touch-manipulation rounded-lg border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 transition-colors hover:bg-slate-700 disabled:cursor-not-allowed disabled:opacity-40"
        >
          キャンセル
        </button>
        <button
          type="button"
          data-testid="save-wing-settings-button"
          disabled={isDisabled}
          onClick={handleSaveClick}
          className="touch-manipulation rounded-lg bg-amber-500 px-3.5 py-1.5 text-xs font-semibold text-slate-950 transition-colors hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-40"
        >
          {isSaving ? "保存中..." : "保存"}
        </button>
      </div>
    </div>
  );
}

function SyncRootRow({
  root,
  isRowActionsDisabled,
  isSavingSyncRoot,
  isExpanded,
  validationError,
  onToggleRootEnabled,
  onToggleRootMetadataFetch,
  onToggleRootSecret,
  onToggleWingEditor,
  onSaveWingSettings,
  onValidationError,
  onRemoveRoot,
}: {
  readonly root: DriveSyncRootRecord;
  readonly isRowActionsDisabled: boolean;
  readonly isSavingSyncRoot: boolean;
  readonly isExpanded: boolean;
  readonly validationError: string | null;
  readonly onToggleRootEnabled: (
    folderId: string,
    nextEnabled: boolean,
  ) => void;
  readonly onToggleRootMetadataFetch: (
    folderId: string,
    nextEnabled: boolean,
  ) => void;
  readonly onToggleRootSecret: (folderId: string, nextSecret: boolean) => void;
  readonly onToggleWingEditor: (folderId: string | null) => void;
  readonly onSaveWingSettings: (
    folderId: string,
    input: UpdateWingSettingsInput,
  ) => void;
  readonly onValidationError: (
    folderId: string,
    message: string | null,
  ) => void;
  readonly onRemoveRoot: (folderId: string) => void;
}): ReactNode {
  const isEnabled = root.enabled === 1;
  const isMetadataFetchEnabled = root.metadataFetchEnabled === 1;
  const isSecret = root.isSecret === 1;
  const iconMeta = getWingIconPresetMeta(root.iconPreset);
  const themeMeta = getWingThemePresetMeta(root.themePreset);
  const resolvedWingName = resolveWingDisplayName(root);

  return (
    <li
      data-testid="sync-root-item"
      className="flex flex-col gap-3 rounded-xl border border-slate-800 bg-slate-950/60 px-4 py-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span
              aria-hidden="true"
              className="shrink-0 text-base leading-none"
            >
              {iconMeta.emoji}
            </span>
            <span
              data-testid="sync-root-theme-dot"
              aria-hidden="true"
              className="h-2.5 w-2.5 shrink-0 rounded-full"
              style={{ backgroundColor: themeMeta.accentColor }}
            />
            <p
              title={resolvedWingName}
              className="truncate text-sm font-semibold text-slate-100"
            >
              {resolvedWingName}
            </p>
            {isSecret && (
              <span
                data-testid="sync-root-secret-badge"
                className="shrink-0 rounded-full border border-violet-400/40 bg-violet-500/20 px-2 py-0.5 text-[11px] font-medium text-violet-200"
              >
                🔒 シークレット
              </span>
            )}
          </div>
          {root.displayName !== null && (
            <p
              title={root.folderName}
              className="mt-0.5 truncate text-xs text-slate-300"
            >
              フォルダ: {root.folderName}
            </p>
          )}
          <p
            title={root.folderId}
            className="mt-0.5 truncate font-mono text-xs text-slate-400"
          >
            {root.folderId}
          </p>
        </div>
        <div className="flex max-w-full flex-wrap items-center gap-2">
          <button
            type="button"
            data-testid="edit-wing-settings-button"
            aria-expanded={isExpanded}
            aria-label={`${root.folderName} の館設定を${isExpanded ? "閉じる" : "開く"}`}
            disabled={isRowActionsDisabled}
            onClick={() => {
              onValidationError(root.folderId, null);
              onToggleWingEditor(isExpanded ? null : root.folderId);
            }}
            className={`touch-manipulation rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
              isExpanded
                ? "border-amber-400/50 bg-amber-500/20 text-amber-200 hover:bg-amber-500/30"
                : "border-slate-700 bg-slate-800 text-slate-200 hover:bg-slate-700"
            }`}
          >
            館設定
          </button>
          <button
            type="button"
            data-testid="toggle-sync-root-button"
            aria-pressed={isEnabled}
            aria-label={`${root.folderName} の同期を${isEnabled ? "無効" : "有効"}にする`}
            disabled={isRowActionsDisabled}
            onClick={() => onToggleRootEnabled(root.folderId, !isEnabled)}
            className={`touch-manipulation rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
              isEnabled
                ? "border-emerald-500/40 bg-emerald-500/20 text-emerald-200 hover:bg-emerald-500/30"
                : "border-slate-700 bg-slate-800 text-slate-300 hover:bg-slate-700"
            }`}
          >
            {isEnabled ? "同期: 有効" : "同期: 無効"}
          </button>
          <button
            type="button"
            data-testid="toggle-metadata-fetch-button"
            aria-pressed={isMetadataFetchEnabled}
            aria-label={`${root.folderName} の書誌自動取得を${isMetadataFetchEnabled ? "OFF" : "ON"}にする`}
            disabled={isRowActionsDisabled}
            onClick={() =>
              onToggleRootMetadataFetch(root.folderId, !isMetadataFetchEnabled)
            }
            className={`touch-manipulation rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
              isMetadataFetchEnabled
                ? "border-sky-500/40 bg-sky-500/20 text-sky-200 hover:bg-sky-500/30"
                : "border-slate-700 bg-slate-800 text-slate-300 hover:bg-slate-700"
            }`}
          >
            {isMetadataFetchEnabled ? "書誌連携: ON" : "書誌連携: OFF"}
          </button>
          <button
            type="button"
            data-testid="toggle-secret-root-button"
            aria-pressed={isSecret}
            aria-label={`${root.folderName} のシークレット館設定を${isSecret ? "OFF" : "ON"}にする`}
            disabled={isRowActionsDisabled}
            onClick={() => onToggleRootSecret(root.folderId, !isSecret)}
            className={`touch-manipulation rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${
              isSecret
                ? "border-violet-500/40 bg-violet-500/20 text-violet-200 hover:bg-violet-500/30"
                : "border-slate-700 bg-slate-800 text-slate-300 hover:bg-slate-700"
            }`}
          >
            {isSecret ? "シークレット: ON" : "シークレット: OFF"}
          </button>
          <button
            type="button"
            data-testid="remove-sync-root-button"
            aria-label={`${root.folderName} を削除`}
            disabled={isRowActionsDisabled}
            onClick={() => onRemoveRoot(root.folderId)}
            className="touch-manipulation rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-300 transition-colors hover:border-rose-500/50 hover:bg-rose-950/50 hover:text-rose-200 disabled:cursor-not-allowed disabled:opacity-40"
          >
            削除
          </button>
        </div>
      </div>

      {isExpanded && (
        <WingSettingsEditor
          key={root.folderId}
          root={root}
          isDisabled={isRowActionsDisabled}
          isSaving={isSavingSyncRoot}
          validationError={validationError}
          onValidationError={(message) =>
            onValidationError(root.folderId, message)
          }
          onSave={(input) => onSaveWingSettings(root.folderId, input)}
          onCancel={() => onToggleWingEditor(null)}
        />
      )}
    </li>
  );
}

interface WingValidationErrorState {
  readonly folderId: string;
  readonly message: string;
}

export function DriveSyncRootsSection({
  roots,
  isConnected,
  folderInput,
  isSubmitting,
  isAuthBusy = false,
  isSyncing = false,
  isSavingSyncRoot = false,
  isClearingStorageCache = false,
  isRunningManualBackup = false,
  isSavingCloudBackupSettings = false,
  isRestoringBackup = false,
  isDeletingCloudCovers = false,
  isAuthorizingAppDataScope = false,
  isSecretVisible = false,
  editingWingFolderId = null,
  errorMessage,
  openFolderPickerButtonRef,
  onChangeFolderInput,
  onAddFolderByInput,
  onOpenFolderPicker,
  onToggleRootEnabled,
  onToggleRootMetadataFetch,
  onToggleRootSecret,
  onToggleSecretVisible,
  onToggleWingEditor,
  onSaveWingSettings,
  onRemoveRoot,
}: DriveSyncRootsSectionProps): ReactNode {
  const [wingValidationError, setWingValidationError] =
    useState<WingValidationErrorState | null>(null);

  useEffect(() => {
    setWingValidationError(null);
  }, [editingWingFolderId]);

  useEffect(() => {
    setWingValidationError((prev) =>
      prev !== null && roots.some((root) => root.folderId === prev.folderId)
        ? prev
        : null,
    );
  }, [roots]);

  const isSavingAny = isSubmitting || isSavingSyncRoot;
  const isExternalBusy =
    isAuthBusy ||
    isSyncing ||
    isClearingStorageCache ||
    isRunningManualBackup ||
    isSavingCloudBackupSettings ||
    isRestoringBackup ||
    isDeletingCloudCovers ||
    isAuthorizingAppDataScope;
  const isRowActionsDisabled = isSavingAny || isExternalBusy;
  const isAdditionDisabled = !isConnected || isSavingAny || isExternalBusy;
  const isSubmitDisabled =
    isAdditionDisabled || folderInput.trim().length === 0;
  const activeWingValidationError =
    wingValidationError !== null &&
    wingValidationError.folderId === editingWingFolderId
      ? wingValidationError.message
      : null;
  const hasError = errorMessage !== null && errorMessage.length > 0;
  const hasSecretRoot = hasAnySecretRoot(roots);

  const handleSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (isSubmitDisabled) {
      return;
    }
    setWingValidationError(null);
    onAddFolderByInput();
  };

  const handleWingValidationError = (
    folderId: string,
    message: string | null,
  ) => {
    setWingValidationError(message === null ? null : { folderId, message });
  };

  const handleRemoveRoot = (folderId: string) => {
    setWingValidationError(null);
    onRemoveRoot(folderId);
  };

  const handleToggleWingEditor = (folderId: string | null) => {
    onToggleWingEditor?.(folderId);
  };

  const handleSaveWingSettings = (
    folderId: string,
    input: UpdateWingSettingsInput,
  ) => {
    onSaveWingSettings?.(folderId, input);
  };

  const handleToggleRootSecret = (folderId: string, nextSecret: boolean) => {
    onToggleRootSecret?.(folderId, nextSecret);
  };

  const handleToggleSecretVisible = () => {
    onToggleSecretVisible?.();
  };

  return (
    <section
      data-testid="drive-sync-roots-section"
      aria-labelledby="drive-sync-roots-heading"
      className="rounded-2xl border border-slate-800 bg-slate-900 p-5 shadow-lg sm:p-6"
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2
            id="drive-sync-roots-heading"
            className="text-base font-bold text-white sm:text-lg"
          >
            マンガ保管ルートフォルダ
          </h2>
          <p className="mt-1 text-xs leading-relaxed text-slate-400 sm:text-sm">
            同期対象にする Google Drive
            フォルダを指定します（サブフォルダ配下も対象になります）。
          </p>
        </div>
        <button
          ref={openFolderPickerButtonRef}
          type="button"
          data-testid="open-folder-picker-button"
          disabled={isAdditionDisabled}
          onClick={onOpenFolderPicker}
          className="shrink-0 touch-manipulation rounded-lg border border-indigo-400/50 bg-indigo-500/20 px-3.5 py-2 text-xs font-semibold text-indigo-200 transition-colors hover:bg-indigo-500/30 disabled:cursor-not-allowed disabled:opacity-40 sm:text-sm"
        >
          Drive からフォルダを選択
        </button>
      </div>

      {hasSecretRoot && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-violet-500/30 bg-violet-950/30 px-3.5 py-2.5">
          <div className="min-w-0 flex-1">
            <p className="text-xs font-semibold text-violet-100">
              シークレット館の表示切替
            </p>
            <p className="mt-0.5 text-[11px] leading-relaxed text-violet-200/80">
              ON
              にすると本棚にシークレット館を表示します（アプリ再起動・バックグラウンド遷移で自動的に
              OFF に戻ります）。
            </p>
          </div>
          <button
            type="button"
            data-testid="toggle-secret-mode-button"
            aria-pressed={isSecretVisible}
            onClick={handleToggleSecretVisible}
            className={`shrink-0 touch-manipulation rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${
              isSecretVisible
                ? "border-violet-400/60 bg-violet-500/30 text-violet-100 hover:bg-violet-500/40"
                : "border-slate-700 bg-slate-800 text-slate-200 hover:bg-slate-700"
            }`}
          >
            {isSecretVisible
              ? "シークレット館の表示: ON"
              : "シークレット館の表示: OFF"}
          </button>
        </div>
      )}

      {!isConnected && (
        <p
          data-testid="sync-roots-unlinked-notice"
          className="mt-3 rounded-lg border border-slate-700/80 bg-slate-950/60 px-3 py-2 text-xs text-slate-300"
        >
          フォルダを追加するには先に Google アカウントと連携してください
        </p>
      )}

      <form
        onSubmit={handleSubmit}
        className="mt-4 flex flex-col gap-2 sm:flex-row"
      >
        <input
          type="text"
          data-testid="folder-input"
          aria-label="Google Drive フォルダ URL または ID"
          placeholder="https://drive.google.com/drive/folders/... または フォルダ ID"
          value={folderInput}
          disabled={isAdditionDisabled}
          onChange={(event) => {
            setWingValidationError(null);
            onChangeFolderInput(event.currentTarget.value);
          }}
          className="min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 placeholder:text-slate-500 focus:border-indigo-400 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50 sm:text-sm"
        />
        <button
          type="submit"
          data-testid="add-folder-by-input-button"
          disabled={isSubmitDisabled}
          className="shrink-0 touch-manipulation rounded-lg bg-indigo-500 px-3.5 py-2 text-xs font-semibold text-white transition-colors hover:bg-indigo-400 disabled:cursor-not-allowed disabled:opacity-40 sm:text-sm"
        >
          {isSubmitting ? "追加中..." : "URL / ID で追加"}
        </button>
      </form>

      {hasError && (
        <p
          role="alert"
          data-testid="sync-roots-error"
          className="mt-3 rounded-lg border border-rose-500/40 bg-rose-950/50 px-3 py-2 text-xs font-medium text-rose-300"
        >
          {errorMessage}
        </p>
      )}

      {roots.length === 0 ? (
        <p
          data-testid="sync-roots-empty"
          className="mt-4 rounded-xl border border-dashed border-slate-800 bg-slate-950/40 px-4 py-6 text-center text-xs text-slate-400"
        >
          登録済みのマンガ保管フォルダはありません
        </p>
      ) : (
        <ul data-testid="sync-roots-list" className="mt-4 space-y-2.5">
          {roots.map((root) => (
            <SyncRootRow
              key={root.folderId}
              root={root}
              isRowActionsDisabled={isRowActionsDisabled}
              isSavingSyncRoot={isSavingSyncRoot}
              isExpanded={editingWingFolderId === root.folderId}
              validationError={activeWingValidationError}
              onToggleRootEnabled={onToggleRootEnabled}
              onToggleRootMetadataFetch={onToggleRootMetadataFetch}
              onToggleRootSecret={handleToggleRootSecret}
              onToggleWingEditor={handleToggleWingEditor}
              onSaveWingSettings={handleSaveWingSettings}
              onValidationError={handleWingValidationError}
              onRemoveRoot={handleRemoveRoot}
            />
          ))}
        </ul>
      )}
    </section>
  );
}
