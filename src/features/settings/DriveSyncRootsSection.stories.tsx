import type { Meta, StoryObj } from "@storybook/react";
import type { DriveSyncRootRecord } from "../../storage/types";
import { DriveSyncRootsSection } from "./DriveSyncRootsSection";

const MIXED_SYNC_ROOTS: readonly DriveSyncRootRecord[] = [
  {
    folderId: "1AbCdEfGhIjKlMnOpQrStUvWxYz",
    folderName: "自炊マンガ（完結）",
    displayName: "少年・青年マンガ館",
    iconPreset: "manga",
    themePreset: "amber",
    enabled: 1,
    metadataFetchEnabled: 1,
    isSecret: 0,
    addedAt: 1_730_000_000_000,
    updatedAt: 1_730_000_000_000,
    deletedAt: null,
  },
  {
    folderId: "2ZyXwVuTsRqPoNmLkJiHgFeDcBa",
    folderName: "週刊誌・定期購読フォルダ（長期タイトル確認用のサンプル表示）",
    displayName: null,
    iconPreset: "novel",
    themePreset: "emerald",
    enabled: 0,
    metadataFetchEnabled: 0,
    isSecret: 0,
    addedAt: 1_730_000_100_000,
    updatedAt: 1_730_000_200_000,
    deletedAt: null,
  },
];

const meta: Meta<typeof DriveSyncRootsSection> = {
  title: "Settings/DriveSyncRootsSection",
  component: DriveSyncRootsSection,
  parameters: {
    layout: "fullscreen",
  },
  decorators: [
    (Story) => (
      <div className="min-h-screen bg-slate-950 p-6 text-slate-100">
        <div className="mx-auto max-w-3xl">
          <Story />
        </div>
      </div>
    ),
  ],
  args: {
    roots: [],
    isConnected: false,
    folderInput: "",
    isSubmitting: false,
    isSyncing: false,
    isSavingSyncRoot: false,
    isSecretVisible: false,
    editingWingFolderId: null,
    errorMessage: null,
    onChangeFolderInput: () => {},
    onAddFolderByInput: () => {},
    onOpenFolderPicker: () => {},
    onToggleRootEnabled: () => {},
    onToggleRootMetadataFetch: () => {},
    onToggleRootSecret: () => {},
    onToggleSecretVisible: () => {},
    onToggleWingEditor: () => {},
    onSaveWingSettings: () => {},
    onRemoveRoot: () => {},
  },
};

export default meta;
type Story = StoryObj<typeof DriveSyncRootsSection>;

/** Google アカウント未連携かつ登録済みフォルダ0件の状態 */
export const UnlinkedEmpty: Story = {
  name: "未連携（登録なし）",
};

/** Google アカウント未連携だが既存登録済みフォルダを保持表示している状態 */
export const UnlinkedWithExistingRoots: Story = {
  name: "未連携（既存フォルダあり）",
  args: {
    roots: MIXED_SYNC_ROOTS,
  },
};

/** Google アカウント連携済みかつ登録済みフォルダ0件の状態 */
export const ConnectedEmpty: Story = {
  name: "連携済み（登録なし）",
  args: {
    isConnected: true,
  },
};

/** Google アカウント連携済みで有効・無効および書誌連携 ON/OFF が混在した状態 */
export const ConnectedWithMixedRoots: Story = {
  name: "連携済み（複数件・有効無効と書誌連携混在）",
  args: {
    isConnected: true,
    roots: MIXED_SYNC_ROOTS,
  },
};

/** 登録済みルート行の館設定インライン編集パネルを展開している状態 */
export const EditingWingSettings: Story = {
  name: "館設定インライン編集中",
  args: {
    isConnected: true,
    roots: MIXED_SYNC_ROOTS,
    editingWingFolderId: MIXED_SYNC_ROOTS[0].folderId,
  },
};

/** 館メタ設定を保存中で全ルート行アクションと編集パネル内全要素が排他保護された状態 */
export const SavingWingSettings: Story = {
  name: "館設定保存中（排他保護）",
  args: {
    isConnected: true,
    isSavingSyncRoot: true,
    roots: MIXED_SYNC_ROOTS,
    editingWingFolderId: MIXED_SYNC_ROOTS[0].folderId,
  },
};

/** Google Drive 同期実行中でルート追加・切替・削除・館設定が排他保護された状態 */
export const Syncing: Story = {
  name: "同期実行中（排他保護）",
  args: {
    isConnected: true,
    isSyncing: true,
    roots: MIXED_SYNC_ROOTS,
    editingWingFolderId: MIXED_SYNC_ROOTS[0].folderId,
  },
};

/** フォルダ URL / ID 検証および保存の追加処理中状態 */
export const Submitting: Story = {
  name: "追加処理中",
  args: {
    isConnected: true,
    folderInput: "https://drive.google.com/drive/folders/3NewFolderId123",
    isSubmitting: true,
    roots: MIXED_SYNC_ROOTS,
  },
};

/** 不正なフォルダ URL / ID または API エラー時の警告表示状態 */
export const ErrorState: Story = {
  name: "エラー表示状態",
  args: {
    isConnected: true,
    folderInput: "https://drive.google.com/drive/folders/root",
    errorMessage:
      "マイドライブ直下（root）や無効なフォルダ URL / ID は登録できません。",
    roots: MIXED_SYNC_ROOTS,
  },
};

const SECRET_MIXED_SYNC_ROOTS: readonly DriveSyncRootRecord[] = [
  MIXED_SYNC_ROOTS[0],
  {
    folderId: "3SecretWingFolderId999",
    folderName: "秘密の書庫フォルダ",
    displayName: "プライベート館",
    iconPreset: "archive",
    themePreset: "violet",
    enabled: 1,
    metadataFetchEnabled: 0,
    isSecret: 1,
    addedAt: 1_730_000_300_000,
    updatedAt: 1_730_000_400_000,
    deletedAt: null,
  },
];

/** シークレット館設定済みルートが存在しシークレット館の表示が ON の状態 */
export const WithSecretWingVisible: Story = {
  name: "シークレット館設定済み（表示ON）",
  args: {
    isConnected: true,
    isSecretVisible: true,
    roots: SECRET_MIXED_SYNC_ROOTS,
  },
};
