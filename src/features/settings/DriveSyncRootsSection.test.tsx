import { composeStories } from "@storybook/react";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DriveSyncRootsSection } from "./DriveSyncRootsSection";
import * as stories from "./DriveSyncRootsSection.stories";

const {
  UnlinkedEmpty,
  UnlinkedWithExistingRoots,
  ConnectedEmpty,
  ConnectedWithMixedRoots,
  EditingWingSettings,
  SavingWingSettings,
  Syncing,
  Submitting,
  ErrorState,
  WithSecretWingVisible,
} = composeStories(stories);

describe("DriveSyncRootsSection", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("UnlinkedEmptyストーリーで未連携案内・追加系ボタン非活性・登録0件メッセージを表示すること (AC-ST-04)", () => {
    render(<UnlinkedEmpty />);

    expect(screen.getByTestId("drive-sync-roots-section")).toHaveClass(
      "bg-slate-900",
      "border",
      "border-slate-800",
    );
    expect(screen.getByTestId("sync-roots-unlinked-notice")).toHaveTextContent(
      "フォルダを追加するには先に Google アカウントと連携してください",
    );
    expect(screen.getByTestId("open-folder-picker-button")).toBeDisabled();
    expect(screen.getByTestId("folder-input")).toBeDisabled();
    expect(screen.getByTestId("add-folder-by-input-button")).toBeDisabled();
    expect(screen.getByTestId("sync-roots-empty")).toBeVisible();
    expect(screen.queryByTestId("sync-roots-error")).not.toBeInTheDocument();
  });

  it("UnlinkedWithExistingRootsストーリーでは追加操作を非活性にしつつ既存フォルダの館設定・同期トグル・書誌連携トグル・削除操作を許可すること (AC-ST-04, AC-ST-10, AC-ST-12, AC-MD-09)", async () => {
    const user = userEvent.setup();
    const onToggleRootEnabled = vi.fn();
    const onToggleRootMetadataFetch = vi.fn();
    const onToggleWingEditor = vi.fn();
    const onRemoveRoot = vi.fn();

    render(
      <UnlinkedWithExistingRoots
        onToggleRootEnabled={onToggleRootEnabled}
        onToggleRootMetadataFetch={onToggleRootMetadataFetch}
        onToggleWingEditor={onToggleWingEditor}
        onRemoveRoot={onRemoveRoot}
      />,
    );

    expect(screen.getByTestId("open-folder-picker-button")).toBeDisabled();
    expect(screen.getByTestId("folder-input")).toBeDisabled();
    expect(screen.getByTestId("add-folder-by-input-button")).toBeDisabled();

    const rows = screen.getAllByTestId("sync-root-item");
    expect(rows).toHaveLength(2);

    const editWing0 = within(rows[0]).getByTestId("edit-wing-settings-button");
    const toggle0 = within(rows[0]).getByTestId("toggle-sync-root-button");
    const metadataToggle0 = within(rows[0]).getByTestId(
      "toggle-metadata-fetch-button",
    );
    const remove0 = within(rows[0]).getByTestId("remove-sync-root-button");

    expect(editWing0).toBeEnabled();
    expect(editWing0).toHaveAttribute("aria-expanded", "false");
    expect(editWing0).toHaveTextContent("館設定");
    expect(editWing0).toHaveClass("touch-manipulation");

    expect(toggle0).toHaveAttribute("aria-pressed", "true");
    expect(toggle0).toHaveTextContent("同期: 有効");
    expect(toggle0).toBeEnabled();
    expect(toggle0).toHaveClass("touch-manipulation");

    expect(metadataToggle0).toHaveAttribute("aria-pressed", "true");
    expect(metadataToggle0).toHaveAttribute(
      "aria-label",
      "自炊マンガ（完結） の書誌自動取得をOFFにする",
    );
    expect(metadataToggle0).toHaveTextContent("書誌連携: ON");
    expect(metadataToggle0).toBeEnabled();
    expect(metadataToggle0).toHaveClass("touch-manipulation");

    expect(remove0).toBeEnabled();
    expect(remove0).toHaveClass("touch-manipulation");

    await user.click(editWing0);
    expect(onToggleWingEditor).toHaveBeenCalledWith(
      "1AbCdEfGhIjKlMnOpQrStUvWxYz",
    );

    await user.click(toggle0);
    expect(onToggleRootEnabled).toHaveBeenCalledWith(
      "1AbCdEfGhIjKlMnOpQrStUvWxYz",
      false,
    );

    await user.click(metadataToggle0);
    expect(onToggleRootMetadataFetch).toHaveBeenCalledWith(
      "1AbCdEfGhIjKlMnOpQrStUvWxYz",
      false,
    );

    await user.click(remove0);
    expect(onRemoveRoot).toHaveBeenCalledWith("1AbCdEfGhIjKlMnOpQrStUvWxYz");
  });

  it("ConnectedEmptyストーリーでピッカー・入力欄を有効化し空入力フォーム送信を抑止すること (AC-ST-02, AC-ST-03)", async () => {
    const user = userEvent.setup();
    const onOpenFolderPicker = vi.fn();
    const onChangeFolderInput = vi.fn();
    const onAddFolderByInput = vi.fn();

    const openFolderPickerButtonRef = {
      current: null as HTMLButtonElement | null,
    };

    render(
      <ConnectedEmpty
        openFolderPickerButtonRef={openFolderPickerButtonRef}
        onOpenFolderPicker={onOpenFolderPicker}
        onChangeFolderInput={onChangeFolderInput}
        onAddFolderByInput={onAddFolderByInput}
      />,
    );

    expect(
      screen.queryByTestId("sync-roots-unlinked-notice"),
    ).not.toBeInTheDocument();

    const pickerBtn = screen.getByTestId("open-folder-picker-button");
    const input = screen.getByTestId("folder-input");
    const addBtn = screen.getByTestId("add-folder-by-input-button");

    expect(openFolderPickerButtonRef.current).toBe(pickerBtn);
    expect(pickerBtn).toBeEnabled();
    expect(pickerBtn).toHaveClass("touch-manipulation");
    expect(input).toBeEnabled();
    expect(addBtn).toBeDisabled();
    expect(addBtn).toHaveClass("touch-manipulation");

    await user.click(pickerBtn);
    expect(onOpenFolderPicker).toHaveBeenCalledTimes(1);

    await user.type(input, "A");
    expect(onChangeFolderInput).toHaveBeenCalledWith("A");

    // フォームの空送信や空白のみ送信は onAddFolderByInput を呼ばない
    const form = input.closest("form")!;
    const submitEvent = new Event("submit", {
      bubbles: true,
      cancelable: true,
    });
    fireEvent(form, submitEvent);
    expect(submitEvent.defaultPrevented).toBe(true);
    expect(onAddFolderByInput).not.toHaveBeenCalled();
  });

  it("ConnectedWithMixedRootsストーリーで館アイコン・照明ドット・解決済み館表示名・フォルダ名併記および各種トグルが動作すること (AC-ST-03, AC-ST-04, AC-ST-10, AC-ST-12, AC-MD-09)", async () => {
    const user = userEvent.setup();
    const onToggleRootEnabled = vi.fn();
    const onToggleRootMetadataFetch = vi.fn();
    const onAddFolderByInput = vi.fn();

    render(
      <ConnectedWithMixedRoots
        folderInput="https://drive.google.com/drive/folders/folder-xyz"
        onToggleRootEnabled={onToggleRootEnabled}
        onToggleRootMetadataFetch={onToggleRootMetadataFetch}
        onAddFolderByInput={onAddFolderByInput}
      />,
    );

    const rows = screen.getAllByTestId("sync-root-item");
    expect(rows).toHaveLength(2);

    // 1行目: displayName !== null なので館表示名＋実フォルダ名併記＋アイコン＋照明カラードット
    expect(rows[0]).toHaveTextContent("📚");
    expect(rows[0]).toHaveTextContent("少年・青年マンガ館");
    expect(rows[0]).toHaveTextContent("フォルダ: 自炊マンガ（完結）");
    expect(rows[0]).toHaveTextContent("1AbCdEfGhIjKlMnOpQrStUvWxYz");
    expect(within(rows[0]).getByTestId("sync-root-theme-dot")).toHaveStyle({
      backgroundColor: "#d9a05b",
    });

    // 2行目: displayName === null なので folderName を館表示名とし、実フォルダ名併記は出さない
    expect(rows[1]).toHaveTextContent("📖");
    expect(rows[1]).toHaveTextContent(
      "週刊誌・定期購読フォルダ（長期タイトル確認用のサンプル表示）",
    );
    expect(rows[1]).not.toHaveTextContent("フォルダ:");
    expect(within(rows[1]).getByTestId("sync-root-theme-dot")).toHaveStyle({
      backgroundColor: "#7cc49b",
    });

    expect(
      within(rows[0]).getByTestId("toggle-sync-root-button"),
    ).toHaveAttribute("aria-pressed", "true");
    expect(
      within(rows[0]).getByTestId("toggle-sync-root-button"),
    ).toHaveTextContent("同期: 有効");
    expect(
      within(rows[0]).getByTestId("toggle-metadata-fetch-button"),
    ).toHaveAttribute("aria-pressed", "true");
    expect(
      within(rows[0]).getByTestId("toggle-metadata-fetch-button"),
    ).toHaveTextContent("書誌連携: ON");

    const toggle1 = within(rows[1]).getByTestId("toggle-sync-root-button");
    expect(toggle1).toHaveAttribute("aria-pressed", "false");
    expect(toggle1).toHaveTextContent("同期: 無効");
    await user.click(toggle1);
    expect(onToggleRootEnabled).toHaveBeenCalledWith(
      "2ZyXwVuTsRqPoNmLkJiHgFeDcBa",
      true,
    );

    const metadataToggle1 = within(rows[1]).getByTestId(
      "toggle-metadata-fetch-button",
    );
    expect(metadataToggle1).toHaveAttribute("aria-pressed", "false");
    expect(metadataToggle1).toHaveAttribute(
      "aria-label",
      "週刊誌・定期購読フォルダ（長期タイトル確認用のサンプル表示） の書誌自動取得をONにする",
    );
    expect(metadataToggle1).toHaveTextContent("書誌連携: OFF");
    await user.click(metadataToggle1);
    expect(onToggleRootMetadataFetch).toHaveBeenCalledWith(
      "2ZyXwVuTsRqPoNmLkJiHgFeDcBa",
      true,
    );

    const addBtn = screen.getByTestId("add-folder-by-input-button");
    expect(addBtn).toBeEnabled();
    await user.click(addBtn);
    expect(onAddFolderByInput).toHaveBeenCalledTimes(1);
  });

  it("EditingWingSettingsストーリーでインライン編集パネルの入力・6種アイコン・5色照明選択・保存・空欄フォールバック・30文字超過バリデーション・キャンセルが動作すること (AC-ST-12)", async () => {
    const user = userEvent.setup();
    const onToggleWingEditor = vi.fn();
    const onSaveWingSettings = vi.fn();

    render(
      <EditingWingSettings
        onToggleWingEditor={onToggleWingEditor}
        onSaveWingSettings={onSaveWingSettings}
      />,
    );

    const rows = screen.getAllByTestId("sync-root-item");
    expect(
      within(rows[0]).getByTestId("edit-wing-settings-button"),
    ).toHaveAttribute("aria-expanded", "true");
    expect(
      within(rows[1]).getByTestId("edit-wing-settings-button"),
    ).toHaveAttribute("aria-expanded", "false");

    // 展開中行のみにインラインパネルが表示される（単一行アコーディオン）
    const editors = screen.getAllByTestId("wing-settings-editor");
    expect(editors).toHaveLength(1);
    const editor = within(rows[0]).getByTestId("wing-settings-editor");

    const nameInput = within(editor).getByTestId("wing-display-name-input");
    expect(nameInput).toHaveValue("少年・青年マンガ館");
    expect(nameInput).not.toHaveAttribute("maxLength");
    expect(nameInput).toHaveAttribute("aria-invalid", "false");
    expect(nameInput).not.toHaveAttribute("aria-describedby");
    expect(nameInput).toHaveClass("border-slate-700");
    expect(
      within(editor).queryByTestId("wing-display-name-error"),
    ).not.toBeInTheDocument();
    expect(nameInput).toHaveAttribute(
      "placeholder",
      "自炊マンガ（完結）（未入力時はフォルダ名を使用）",
    );

    const iconButtons = within(editor).getAllByTestId(
      "wing-icon-preset-button",
    );
    expect(iconButtons).toHaveLength(6);
    expect(
      iconButtons.find(
        (btn) => btn.getAttribute("data-icon-preset") === "manga",
      ),
    ).toHaveAttribute("aria-pressed", "true");

    const themeButtons = within(editor).getAllByTestId(
      "wing-theme-preset-button",
    );
    expect(themeButtons).toHaveLength(5);
    expect(
      themeButtons.find(
        (btn) => btn.getAttribute("data-theme-preset") === "amber",
      ),
    ).toHaveAttribute("aria-pressed", "true");

    // 31文字以上入力しても切り詰められず、保存押下時にインラインバリデーションエラー（wing-display-name-error）を入力欄直下へ表示し、上部 sync-roots-error には出さず onSaveWingSettings を呼ばない
    const focusSpy = vi.spyOn(HTMLElement.prototype, "focus");
    await user.clear(nameInput);
    await user.type(nameInput, "あ".repeat(31));
    expect(nameInput).toHaveValue("あ".repeat(31));
    await user.click(within(editor).getByTestId("save-wing-settings-button"));
    const expectedErrorId =
      "wing-display-name-error-1AbCdEfGhIjKlMnOpQrStUvWxYz";
    const validationAlert = within(editor).getByTestId(
      "wing-display-name-error",
    );
    expect(validationAlert).toHaveAttribute("id", expectedErrorId);
    expect(validationAlert).toHaveAttribute("role", "alert");
    expect(validationAlert).toHaveTextContent(
      "館表示名は30文字以内で入力してください。",
    );
    expect(nameInput.nextElementSibling).toBe(validationAlert);
    expect(nameInput).toHaveAttribute("aria-invalid", "true");
    expect(nameInput).toHaveAttribute("aria-describedby", expectedErrorId);
    expect(nameInput).toHaveClass("border-rose-500/80");
    expect(focusSpy).toHaveBeenLastCalledWith({ preventScroll: true });
    expect(nameInput).toHaveFocus();
    expect(screen.queryByTestId("sync-roots-error")).not.toBeInTheDocument();
    expect(onSaveWingSettings).not.toHaveBeenCalled();

    // 入力修正でバリデーションエラーがクリアされ、アイコン・照明変更後に保存が実行される
    await user.clear(nameInput);
    expect(
      within(editor).queryByTestId("wing-display-name-error"),
    ).not.toBeInTheDocument();
    expect(nameInput).toHaveAttribute("aria-invalid", "false");
    expect(nameInput).not.toHaveAttribute("aria-describedby");
    expect(nameInput).toHaveClass("border-slate-700");
    await user.type(nameInput, "  特設画集館  ");

    const artBtn = iconButtons.find(
      (btn) => btn.getAttribute("data-icon-preset") === "art",
    )!;
    const violetBtn = themeButtons.find(
      (btn) => btn.getAttribute("data-theme-preset") === "violet",
    )!;
    await user.click(artBtn);
    await user.click(violetBtn);
    expect(artBtn).toHaveAttribute("aria-pressed", "true");
    expect(violetBtn).toHaveAttribute("aria-pressed", "true");

    await user.click(within(editor).getByTestId("save-wing-settings-button"));
    expect(onSaveWingSettings).toHaveBeenCalledWith(
      "1AbCdEfGhIjKlMnOpQrStUvWxYz",
      {
        displayName: "特設画集館",
        iconPreset: "art",
        themePreset: "violet",
      },
    );

    // 空欄保存で displayName: null（folderName フォールバック）を渡す
    await user.clear(nameInput);
    await user.click(within(editor).getByTestId("save-wing-settings-button"));
    expect(onSaveWingSettings).toHaveBeenLastCalledWith(
      "1AbCdEfGhIjKlMnOpQrStUvWxYz",
      {
        displayName: null,
        iconPreset: "art",
        themePreset: "violet",
      },
    );

    // キャンセルボタンと展開中トグルボタン再押下で null（閉じる）を通知
    await user.click(within(editor).getByTestId("cancel-wing-settings-button"));
    expect(onToggleWingEditor).toHaveBeenCalledWith(null);

    await user.click(within(rows[0]).getByTestId("edit-wing-settings-button"));
    expect(onToggleWingEditor).toHaveBeenLastCalledWith(null);

    // displayName === null のルートを展開した場合は空文字で初期化される
    cleanup();
    render(
      <EditingWingSettings editingWingFolderId="2ZyXwVuTsRqPoNmLkJiHgFeDcBa" />,
    );
    expect(screen.getByTestId("wing-display-name-input")).toHaveValue("");
  });

  it("SavingWingSettingsストーリー(isSavingSyncRoot=true)で全ルート行アクションと展開中パネル内全要素がdisabledになること (AC-ST-06, AC-ST-12)", async () => {
    const user = userEvent.setup();
    const onToggleWingEditor = vi.fn();
    const onSaveWingSettings = vi.fn();

    render(
      <SavingWingSettings
        onToggleWingEditor={onToggleWingEditor}
        onSaveWingSettings={onSaveWingSettings}
      />,
    );

    expect(screen.getByTestId("open-folder-picker-button")).toBeDisabled();
    expect(screen.getByTestId("folder-input")).toBeDisabled();
    expect(screen.getByTestId("add-folder-by-input-button")).toBeDisabled();

    for (const row of screen.getAllByTestId("sync-root-item")) {
      expect(
        within(row).getByTestId("edit-wing-settings-button"),
      ).toBeDisabled();
      expect(within(row).getByTestId("toggle-sync-root-button")).toBeDisabled();
      expect(
        within(row).getByTestId("toggle-metadata-fetch-button"),
      ).toBeDisabled();
      expect(within(row).getByTestId("remove-sync-root-button")).toBeDisabled();
    }

    const editor = screen.getByTestId("wing-settings-editor");
    expect(
      within(editor).getByTestId("wing-display-name-input"),
    ).toBeDisabled();
    for (const btn of within(editor).getAllByTestId(
      "wing-icon-preset-button",
    )) {
      expect(btn).toBeDisabled();
    }
    for (const btn of within(editor).getAllByTestId(
      "wing-theme-preset-button",
    )) {
      expect(btn).toBeDisabled();
    }
    const saveBtn = within(editor).getByTestId("save-wing-settings-button");
    const cancelBtn = within(editor).getByTestId("cancel-wing-settings-button");
    expect(saveBtn).toBeDisabled();
    expect(saveBtn).toHaveTextContent("保存中");
    expect(cancelBtn).toBeDisabled();

    await user.click(saveBtn);
    await user.click(cancelBtn);
    expect(onSaveWingSettings).not.toHaveBeenCalled();
    expect(onToggleWingEditor).not.toHaveBeenCalled();
  });

  it("Submittingストーリーで追加処理中表示・入力抑止を行い、ErrorStateでrole='alert'を表示すること (AC-ST-03)", () => {
    const { unmount } = render(<Submitting />);

    expect(screen.getByTestId("open-folder-picker-button")).toBeDisabled();
    expect(screen.getByTestId("folder-input")).toBeDisabled();
    const submitBtn = screen.getByTestId("add-folder-by-input-button");
    expect(submitBtn).toBeDisabled();
    expect(submitBtn).toHaveTextContent("追加中");

    // 送信中フォーム submit でも抑止
    const onAddFolderByInput = vi.fn();
    unmount();
    const { unmount: unmountSubmittingCb } = render(
      <Submitting onAddFolderByInput={onAddFolderByInput} />,
    );
    fireEvent.submit(screen.getByTestId("folder-input").closest("form")!);
    expect(onAddFolderByInput).not.toHaveBeenCalled();
    unmountSubmittingCb();

    const { unmount: unmountErr } = render(<ErrorState />);
    const alert = screen.getByTestId("sync-roots-error");
    expect(alert).toHaveAttribute("role", "alert");
    expect(alert).toHaveTextContent("マイドライブ直下（root）");
    unmountErr();

    // 空文字エラー時はアラート非表示
    render(
      <DriveSyncRootsSection
        roots={[]}
        isConnected={true}
        folderInput="   "
        isSubmitting={false}
        errorMessage=""
        onChangeFolderInput={vi.fn()}
        onAddFolderByInput={vi.fn()}
        onOpenFolderPicker={vi.fn()}
        onToggleRootEnabled={vi.fn()}
        onToggleRootMetadataFetch={vi.fn()}
        onRemoveRoot={vi.fn()}
      />,
    );
    expect(screen.queryByTestId("sync-roots-error")).not.toBeInTheDocument();
  });

  it("Syncingストーリー(isSyncing=true)はフォルダ追加・ピッカー・館設定・同期切替・書誌連携切替・削除・展開パネル内全要素をすべてdisabledで排他保護すること (AC-ST-08, AC-ST-10, AC-ST-12)", async () => {
    const user = userEvent.setup();
    const onToggleRootEnabled = vi.fn();
    const onToggleRootMetadataFetch = vi.fn();
    const onToggleWingEditor = vi.fn();
    const onSaveWingSettings = vi.fn();
    const onRemoveRoot = vi.fn();

    render(
      <Syncing
        folderInput="folder-abc"
        onToggleRootEnabled={onToggleRootEnabled}
        onToggleRootMetadataFetch={onToggleRootMetadataFetch}
        onToggleWingEditor={onToggleWingEditor}
        onSaveWingSettings={onSaveWingSettings}
        onRemoveRoot={onRemoveRoot}
      />,
    );

    expect(screen.getByTestId("open-folder-picker-button")).toBeDisabled();
    expect(screen.getByTestId("folder-input")).toBeDisabled();
    expect(screen.getByTestId("add-folder-by-input-button")).toBeDisabled();

    const rows = screen.getAllByTestId("sync-root-item");
    for (const row of rows) {
      const editWing = within(row).getByTestId("edit-wing-settings-button");
      const toggle = within(row).getByTestId("toggle-sync-root-button");
      const metadataToggle = within(row).getByTestId(
        "toggle-metadata-fetch-button",
      );
      const remove = within(row).getByTestId("remove-sync-root-button");
      expect(editWing).toBeDisabled();
      expect(toggle).toBeDisabled();
      expect(metadataToggle).toBeDisabled();
      expect(remove).toBeDisabled();
      await user.click(editWing);
      await user.click(toggle);
      await user.click(metadataToggle);
      await user.click(remove);
    }

    const editor = screen.getByTestId("wing-settings-editor");
    expect(
      within(editor).getByTestId("wing-display-name-input"),
    ).toBeDisabled();
    expect(
      within(editor).getByTestId("save-wing-settings-button"),
    ).toBeDisabled();
    expect(
      within(editor).getByTestId("cancel-wing-settings-button"),
    ).toBeDisabled();

    expect(onToggleWingEditor).not.toHaveBeenCalled();
    expect(onSaveWingSettings).not.toHaveBeenCalled();
    expect(onToggleRootEnabled).not.toHaveBeenCalled();
    expect(onToggleRootMetadataFetch).not.toHaveBeenCalled();
    expect(onRemoveRoot).not.toHaveBeenCalled();
  });

  it("館設定バリデーションエラーは対象 editingWingFolderId と一致する間のみ表示され、別行切替・キャンセル・フォルダ入力変更・追加・削除・親roots更新時にクリアされること (AC-ST-12, R1-15)", async () => {
    const user = userEvent.setup();
    const onChangeFolderInput = vi.fn();
    const onAddFolderByInput = vi.fn();
    const onToggleWingEditor = vi.fn();
    const onRemoveRoot = vi.fn();

    const baseRoots = EditingWingSettings.args.roots!;
    const { rerender } = render(
      <EditingWingSettings
        folderInput="folder-new"
        editingWingFolderId="1AbCdEfGhIjKlMnOpQrStUvWxYz"
        onChangeFolderInput={onChangeFolderInput}
        onAddFolderByInput={onAddFolderByInput}
        onToggleWingEditor={onToggleWingEditor}
        onRemoveRoot={onRemoveRoot}
      />,
    );

    const triggerValidationError = async () => {
      const editor = screen.getByTestId("wing-settings-editor");
      const nameInput = within(editor).getByTestId("wing-display-name-input");
      fireEvent.change(nameInput, { target: { value: "あ".repeat(31) } });
      await user.click(within(editor).getByTestId("save-wing-settings-button"));
      expect(
        within(editor).getByTestId("wing-display-name-error"),
      ).toHaveTextContent("30文字以内");
      expect(screen.queryByTestId("sync-roots-error")).not.toBeInTheDocument();
    };

    // 1. 親の editingWingFolderId が別行または null へ切り替わると旧行のバリデーションエラーは非表示となり、再展開しても復活しない
    await triggerValidationError();
    rerender(
      <EditingWingSettings
        folderInput="folder-new"
        editingWingFolderId="2ZyXwVuTsRqPoNmLkJiHgFeDcBa"
        onChangeFolderInput={onChangeFolderInput}
        onAddFolderByInput={onAddFolderByInput}
        onToggleWingEditor={onToggleWingEditor}
        onRemoveRoot={onRemoveRoot}
      />,
    );
    expect(
      screen.queryByTestId("wing-display-name-error"),
    ).not.toBeInTheDocument();

    rerender(
      <EditingWingSettings
        folderInput="folder-new"
        editingWingFolderId={null}
        onChangeFolderInput={onChangeFolderInput}
        onAddFolderByInput={onAddFolderByInput}
        onToggleWingEditor={onToggleWingEditor}
        onRemoveRoot={onRemoveRoot}
      />,
    );
    expect(
      screen.queryByTestId("wing-display-name-error"),
    ).not.toBeInTheDocument();

    rerender(
      <EditingWingSettings
        folderInput="folder-new"
        editingWingFolderId="1AbCdEfGhIjKlMnOpQrStUvWxYz"
        onChangeFolderInput={onChangeFolderInput}
        onAddFolderByInput={onAddFolderByInput}
        onToggleWingEditor={onToggleWingEditor}
        onRemoveRoot={onRemoveRoot}
      />,
    );
    expect(screen.queryByRole("alert")).toBeNull();
    expect(
      screen.queryByTestId("wing-display-name-error"),
    ).not.toBeInTheDocument();

    // 2. folder-input 変更時に wingValidationError がクリアされること
    await triggerValidationError();
    await user.type(screen.getByTestId("folder-input"), "x");
    expect(onChangeFolderInput).toHaveBeenCalled();
    expect(
      screen.queryByTestId("wing-display-name-error"),
    ).not.toBeInTheDocument();

    // 3. onAddFolderByInput 実行時に wingValidationError がクリアされること
    await triggerValidationError();
    await user.click(screen.getByTestId("add-folder-by-input-button"));
    expect(onAddFolderByInput).toHaveBeenCalledTimes(1);
    expect(
      screen.queryByTestId("wing-display-name-error"),
    ).not.toBeInTheDocument();

    // 4. onRemoveRoot 実行時に wingValidationError がクリアされること
    await triggerValidationError();
    const rows = screen.getAllByTestId("sync-root-item");
    await user.click(within(rows[0]).getByTestId("remove-sync-root-button"));
    expect(onRemoveRoot).toHaveBeenCalledWith("1AbCdEfGhIjKlMnOpQrStUvWxYz");
    expect(
      screen.queryByTestId("wing-display-name-error"),
    ).not.toBeInTheDocument();

    // 5. キャンセルボタン押下時に wingValidationError がクリアされること
    await triggerValidationError();
    await user.click(screen.getByTestId("cancel-wing-settings-button"));
    expect(onToggleWingEditor).toHaveBeenCalledWith(null);
    expect(
      screen.queryByTestId("wing-display-name-error"),
    ).not.toBeInTheDocument();

    // 6. 親 roots 更新で編集中ルートが維持される間はエラーを保持し、対象ルートが消滅した後の再登場では復活しないこと
    await triggerValidationError();
    rerender(
      <EditingWingSettings
        folderInput="folder-new"
        roots={[
          baseRoots[0],
          { ...baseRoots[1], enabled: baseRoots[1].enabled === 1 ? 0 : 1 },
        ]}
        editingWingFolderId="1AbCdEfGhIjKlMnOpQrStUvWxYz"
        onChangeFolderInput={onChangeFolderInput}
        onAddFolderByInput={onAddFolderByInput}
        onToggleWingEditor={onToggleWingEditor}
        onRemoveRoot={onRemoveRoot}
      />,
    );
    expect(screen.getByTestId("wing-display-name-error")).toHaveTextContent(
      "30文字以内",
    );

    rerender(
      <EditingWingSettings
        folderInput="folder-new"
        roots={[baseRoots[1]]}
        editingWingFolderId="1AbCdEfGhIjKlMnOpQrStUvWxYz"
        onChangeFolderInput={onChangeFolderInput}
        onAddFolderByInput={onAddFolderByInput}
        onToggleWingEditor={onToggleWingEditor}
        onRemoveRoot={onRemoveRoot}
      />,
    );
    expect(
      screen.queryByTestId("wing-display-name-error"),
    ).not.toBeInTheDocument();

    rerender(
      <EditingWingSettings
        folderInput="folder-new"
        roots={baseRoots}
        editingWingFolderId="1AbCdEfGhIjKlMnOpQrStUvWxYz"
        onChangeFolderInput={onChangeFolderInput}
        onAddFolderByInput={onAddFolderByInput}
        onToggleWingEditor={onToggleWingEditor}
        onRemoveRoot={onRemoveRoot}
      />,
    );
    expect(
      screen.queryByTestId("wing-display-name-error"),
    ).not.toBeInTheDocument();
  });

  it("保存押下時の館表示名バリデーションエラーで scrollIntoView（定義済み/未定義双方）と focus({ preventScroll: true }) を呼び出すこと (AC-ST-12)", async () => {
    const user = userEvent.setup();
    const originalScrollIntoViewDescriptor = Object.getOwnPropertyDescriptor(
      HTMLElement.prototype,
      "scrollIntoView",
    );
    const focusSpy = vi.spyOn(HTMLElement.prototype, "focus");

    // 1. JSDOM 既定（scrollIntoView 未定義）でも例外にならず focus({ preventScroll: true }) とエラー表示が動作する
    Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
    try {
      const { unmount } = render(<EditingWingSettings />);
      const editor = screen.getByTestId("wing-settings-editor");
      const nameInput = within(editor).getByTestId("wing-display-name-input");
      fireEvent.change(nameInput, { target: { value: "あ".repeat(31) } });
      await user.click(within(editor).getByTestId("save-wing-settings-button"));

      expect(
        within(editor).getByTestId("wing-display-name-error"),
      ).toHaveTextContent("館表示名は30文字以内で入力してください。");
      expect(focusSpy).toHaveBeenLastCalledWith({ preventScroll: true });
      expect(nameInput).toHaveFocus();
      unmount();

      // 2. scrollIntoView 定義済み環境では behavior: "smooth", block: "center" で scrollIntoView と focus({ preventScroll: true }) が呼ばれる
      const scrollIntoViewMock = vi.fn();
      Object.defineProperty(HTMLElement.prototype, "scrollIntoView", {
        configurable: true,
        writable: true,
        value: scrollIntoViewMock,
      });
      focusSpy.mockClear();

      render(<EditingWingSettings />);
      const editor2 = screen.getByTestId("wing-settings-editor");
      const nameInput2 = within(editor2).getByTestId("wing-display-name-input");
      fireEvent.change(nameInput2, { target: { value: "い".repeat(31) } });
      await user.click(
        within(editor2).getByTestId("save-wing-settings-button"),
      );

      expect(scrollIntoViewMock).toHaveBeenCalledTimes(1);
      expect(scrollIntoViewMock.mock.instances[0]).toBe(nameInput2);
      expect(scrollIntoViewMock).toHaveBeenCalledWith({
        behavior: "smooth",
        block: "center",
      });
      expect(focusSpy).toHaveBeenLastCalledWith({ preventScroll: true });
      expect(nameInput2).toHaveFocus();
    } finally {
      if (originalScrollIntoViewDescriptor) {
        Object.defineProperty(
          HTMLElement.prototype,
          "scrollIntoView",
          originalScrollIntoViewDescriptor,
        );
      } else {
        Reflect.deleteProperty(HTMLElement.prototype, "scrollIntoView");
      }
    }
  });

  it("インライン館表示名バリデーションエラーと親からの sync-roots-error（同期・DB保存エラー等）が競合せず独立表示されること (AC-ST-12)", async () => {
    const user = userEvent.setup();
    render(
      <EditingWingSettings errorMessage="館設定の保存に失敗しました（DB エラー）。" />,
    );

    const topAlert = screen.getByTestId("sync-roots-error");
    expect(topAlert).toHaveRole("alert");
    expect(topAlert).toHaveTextContent(
      "館設定の保存に失敗しました（DB エラー）。",
    );

    const editor = screen.getByTestId("wing-settings-editor");
    const nameInput = within(editor).getByTestId("wing-display-name-input");
    fireEvent.change(nameInput, { target: { value: "う".repeat(31) } });
    await user.click(within(editor).getByTestId("save-wing-settings-button"));

    const inlineAlert = within(editor).getByTestId("wing-display-name-error");
    expect(inlineAlert).toHaveRole("alert");
    expect(inlineAlert).toHaveTextContent(
      "館表示名は30文字以内で入力してください。",
    );
    expect(screen.getByTestId("sync-roots-error")).toHaveTextContent(
      "館設定の保存に失敗しました（DB エラー）。",
    );

    // 入力変更でインラインエラーのみが消え、親の errorMessage は維持される
    await user.type(nameInput, "a");
    expect(
      within(editor).queryByTestId("wing-display-name-error"),
    ).not.toBeInTheDocument();
    expect(screen.getByTestId("sync-roots-error")).toHaveTextContent(
      "館設定の保存に失敗しました（DB エラー）。",
    );
  });

  it("シークレット館0件時は表示切替トグル・鍵バッジを非表示とし、1件以上あるWithSecretWingVisibleで表示切替・シークレット館ON/OFF・排他保護が動作すること (AC-ST-14)", async () => {
    const user = userEvent.setup();

    // 1. シークレット館 0 件時は上部表示切替トグル・鍵バッジ非表示
    const { unmount } = render(<ConnectedWithMixedRoots />);
    expect(
      screen.queryByTestId("toggle-secret-mode-button"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByTestId("sync-root-secret-badge"),
    ).not.toBeInTheDocument();
    unmount();

    // 2. WithSecretWingVisible（表示 ON・通常館＋シークレット館）
    const onToggleSecretVisible = vi.fn();
    const onToggleRootSecret = vi.fn();
    const { rerender } = render(
      <WithSecretWingVisible
        onToggleSecretVisible={onToggleSecretVisible}
        onToggleRootSecret={onToggleRootSecret}
      />,
    );

    const modeButton = screen.getByTestId("toggle-secret-mode-button");
    expect(modeButton).toHaveAttribute("aria-pressed", "true");
    expect(modeButton).toHaveTextContent("シークレット館の表示: ON");
    expect(modeButton).toBeEnabled();
    expect(
      screen.getByText(/アプリ再起動・バックグラウンド遷移/),
    ).toBeVisible();

    await user.click(modeButton);
    expect(onToggleSecretVisible).toHaveBeenCalledTimes(1);

    const rows = screen.getAllByTestId("sync-root-item");
    expect(rows).toHaveLength(2);
    expect(
      within(rows[0]).queryByTestId("sync-root-secret-badge"),
    ).not.toBeInTheDocument();
    expect(
      within(rows[1]).getByTestId("sync-root-secret-badge"),
    ).toHaveTextContent("🔒 シークレット");

    const secretBtn0 = within(rows[0]).getByTestId("toggle-secret-root-button");
    const secretBtn1 = within(rows[1]).getByTestId("toggle-secret-root-button");
    expect(secretBtn0).toHaveAttribute("aria-pressed", "false");
    expect(secretBtn0).toHaveTextContent("シークレット: OFF");
    expect(secretBtn0).toHaveAttribute(
      "aria-label",
      "自炊マンガ（完結） のシークレット館設定をONにする",
    );
    expect(secretBtn1).toHaveAttribute("aria-pressed", "true");
    expect(secretBtn1).toHaveTextContent("シークレット: ON");
    expect(secretBtn1).toHaveAttribute(
      "aria-label",
      "秘密の書庫フォルダ のシークレット館設定をOFFにする",
    );

    await user.click(secretBtn0);
    expect(onToggleRootSecret).toHaveBeenNthCalledWith(
      1,
      "1AbCdEfGhIjKlMnOpQrStUvWxYz",
      true,
    );
    await user.click(secretBtn1);
    expect(onToggleRootSecret).toHaveBeenNthCalledWith(
      2,
      "3SecretWingFolderId999",
      false,
    );

    // 3. 表示 OFF かつ同期中・未連携でも上部表示切替トグルは活性、行のシークレット切替は disabled
    rerender(
      <WithSecretWingVisible
        isConnected={false}
        isSyncing={true}
        isSecretVisible={false}
        onToggleSecretVisible={undefined}
        onToggleRootSecret={undefined}
      />,
    );
    const modeBtnOff = screen.getByTestId("toggle-secret-mode-button");
    expect(modeBtnOff).toHaveAttribute("aria-pressed", "false");
    expect(modeBtnOff).toHaveTextContent("シークレット館の表示: OFF");
    expect(modeBtnOff).toBeEnabled();
    await user.click(modeBtnOff);

    for (const row of screen.getAllByTestId("sync-root-item")) {
      expect(
        within(row).getByTestId("toggle-secret-root-button"),
      ).toBeDisabled();
    }

    // 4. オプショナル onToggleRootSecret 未指定時も安全にクリック可能
    rerender(
      <WithSecretWingVisible
        isSyncing={false}
        onToggleSecretVisible={undefined}
        onToggleRootSecret={undefined}
      />,
    );
    await user.click(
      within(screen.getAllByTestId("sync-root-item")[0]).getByTestId(
        "toggle-secret-root-button",
      ),
    );
  });

  it("isClearingStorageCache=trueのときフォルダ追加・全ルート行アクション・展開中館設定編集パネルがすべてdisabledになること (AC-ST-06, AC-ST-18)", () => {
    render(
      <EditingWingSettings
        folderInput="folder-id-123"
        isClearingStorageCache={true}
      />,
    );

    expect(screen.getByTestId("open-folder-picker-button")).toBeDisabled();
    expect(screen.getByTestId("folder-input")).toBeDisabled();
    expect(screen.getByTestId("add-folder-by-input-button")).toBeDisabled();

    for (const row of screen.getAllByTestId("sync-root-item")) {
      expect(
        within(row).getByTestId("edit-wing-settings-button"),
      ).toBeDisabled();
      expect(within(row).getByTestId("toggle-sync-root-button")).toBeDisabled();
      expect(
        within(row).getByTestId("toggle-metadata-fetch-button"),
      ).toBeDisabled();
      expect(
        within(row).getByTestId("toggle-secret-root-button"),
      ).toBeDisabled();
      expect(within(row).getByTestId("remove-sync-root-button")).toBeDisabled();
    }

    const editor = screen.getByTestId("wing-settings-editor");
    expect(
      within(editor).getByTestId("wing-display-name-input"),
    ).toBeDisabled();
    expect(
      within(editor).getByTestId("save-wing-settings-button"),
    ).toBeDisabled();
    expect(
      within(editor).getByTestId("save-wing-settings-button"),
    ).toHaveTextContent("保存");
    expect(
      within(editor).getByTestId("cancel-wing-settings-button"),
    ).toBeDisabled();
  });

  it("isRunningManualBackup=trueまたはisAuthorizingAppDataScope=trueのときフォルダ追加・全ルート行アクション・展開中館設定編集パネルがすべてdisabledになること (AC-ST-19, AC-ST-21)", () => {
    const cases = [
      { isRunningManualBackup: true, isAuthorizingAppDataScope: false },
      { isRunningManualBackup: false, isAuthorizingAppDataScope: true },
    ] as const;

    for (const flags of cases) {
      const { unmount } = render(
        <EditingWingSettings
          folderInput="folder-id-123"
          isRunningManualBackup={flags.isRunningManualBackup}
          isAuthorizingAppDataScope={flags.isAuthorizingAppDataScope}
        />,
      );

      expect(screen.getByTestId("open-folder-picker-button")).toBeDisabled();
      expect(screen.getByTestId("folder-input")).toBeDisabled();
      expect(screen.getByTestId("add-folder-by-input-button")).toBeDisabled();

      for (const row of screen.getAllByTestId("sync-root-item")) {
        expect(
          within(row).getByTestId("edit-wing-settings-button"),
        ).toBeDisabled();
        expect(
          within(row).getByTestId("toggle-sync-root-button"),
        ).toBeDisabled();
        expect(
          within(row).getByTestId("toggle-metadata-fetch-button"),
        ).toBeDisabled();
        expect(
          within(row).getByTestId("toggle-secret-root-button"),
        ).toBeDisabled();
        expect(
          within(row).getByTestId("remove-sync-root-button"),
        ).toBeDisabled();
      }

      const editor = screen.getByTestId("wing-settings-editor");
      expect(
        within(editor).getByTestId("wing-display-name-input"),
      ).toBeDisabled();
      expect(
        within(editor).getByTestId("save-wing-settings-button"),
      ).toBeDisabled();
      expect(
        within(editor).getByTestId("cancel-wing-settings-button"),
      ).toBeDisabled();
      unmount();
    }
  });

  it("isRestoringBackup=trueのときフォルダ追加・全ルート行アクション・展開中館設定編集パネルがすべてdisabledになること (AC-ST-06, AC-ST-23)", () => {
    render(
      <EditingWingSettings
        folderInput="folder-id-123"
        isRestoringBackup={true}
      />,
    );

    expect(screen.getByTestId("open-folder-picker-button")).toBeDisabled();
    expect(screen.getByTestId("folder-input")).toBeDisabled();
    expect(screen.getByTestId("add-folder-by-input-button")).toBeDisabled();

    for (const row of screen.getAllByTestId("sync-root-item")) {
      expect(
        within(row).getByTestId("edit-wing-settings-button"),
      ).toBeDisabled();
      expect(within(row).getByTestId("toggle-sync-root-button")).toBeDisabled();
      expect(
        within(row).getByTestId("toggle-metadata-fetch-button"),
      ).toBeDisabled();
      expect(
        within(row).getByTestId("toggle-secret-root-button"),
      ).toBeDisabled();
      expect(within(row).getByTestId("remove-sync-root-button")).toBeDisabled();
    }

    const editor = screen.getByTestId("wing-settings-editor");
    expect(
      within(editor).getByTestId("wing-display-name-input"),
    ).toBeDisabled();
    expect(
      within(editor).getByTestId("save-wing-settings-button"),
    ).toBeDisabled();
    expect(
      within(editor).getByTestId("cancel-wing-settings-button"),
    ).toBeDisabled();
  });

  it("isDeletingCloudCovers=trueのときフォルダ追加・全ルート行アクション・展開中館設定編集パネルがすべてdisabledになること (AC-ST-06, AC-ST-27)", () => {
    render(
      <EditingWingSettings
        folderInput="folder-id-123"
        isDeletingCloudCovers={true}
      />,
    );

    expect(screen.getByTestId("open-folder-picker-button")).toBeDisabled();
    expect(screen.getByTestId("folder-input")).toBeDisabled();
    expect(screen.getByTestId("add-folder-by-input-button")).toBeDisabled();

    for (const row of screen.getAllByTestId("sync-root-item")) {
      expect(
        within(row).getByTestId("edit-wing-settings-button"),
      ).toBeDisabled();
      expect(within(row).getByTestId("toggle-sync-root-button")).toBeDisabled();
      expect(
        within(row).getByTestId("toggle-metadata-fetch-button"),
      ).toBeDisabled();
      expect(
        within(row).getByTestId("toggle-secret-root-button"),
      ).toBeDisabled();
      expect(within(row).getByTestId("remove-sync-root-button")).toBeDisabled();
    }

    const editor = screen.getByTestId("wing-settings-editor");
    expect(
      within(editor).getByTestId("wing-display-name-input"),
    ).toBeDisabled();
    expect(
      within(editor).getByTestId("save-wing-settings-button"),
    ).toBeDisabled();
    expect(
      within(editor).getByTestId("cancel-wing-settings-button"),
    ).toBeDisabled();
  });

  it("isAuthBusy=trueまたはisSavingCloudBackupSettings=trueのときフォルダ追加・全ルート行アクション・展開中館設定編集パネルがすべてdisabledになること (R1-19)", () => {
    const cases = [
      { isAuthBusy: true, isSavingCloudBackupSettings: false },
      { isAuthBusy: false, isSavingCloudBackupSettings: true },
    ] as const;

    for (const flags of cases) {
      const { unmount } = render(
        <EditingWingSettings
          folderInput="folder-id-123"
          isAuthBusy={flags.isAuthBusy}
          isSavingCloudBackupSettings={flags.isSavingCloudBackupSettings}
        />,
      );

      expect(screen.getByTestId("open-folder-picker-button")).toBeDisabled();
      expect(screen.getByTestId("folder-input")).toBeDisabled();
      expect(screen.getByTestId("add-folder-by-input-button")).toBeDisabled();

      for (const row of screen.getAllByTestId("sync-root-item")) {
        expect(
          within(row).getByTestId("edit-wing-settings-button"),
        ).toBeDisabled();
        expect(
          within(row).getByTestId("toggle-sync-root-button"),
        ).toBeDisabled();
        expect(
          within(row).getByTestId("toggle-metadata-fetch-button"),
        ).toBeDisabled();
        expect(
          within(row).getByTestId("toggle-secret-root-button"),
        ).toBeDisabled();
        expect(
          within(row).getByTestId("remove-sync-root-button"),
        ).toBeDisabled();
      }

      const editor = screen.getByTestId("wing-settings-editor");
      expect(
        within(editor).getByTestId("wing-display-name-input"),
      ).toBeDisabled();
      expect(
        within(editor).getByTestId("save-wing-settings-button"),
      ).toBeDisabled();
      expect(
        within(editor).getByTestId("cancel-wing-settings-button"),
      ).toBeDisabled();
      unmount();
    }
  });
});
