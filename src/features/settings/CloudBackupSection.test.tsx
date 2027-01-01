import { composeStories } from "@storybook/react";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { INITIAL_COVER_BACKUP_SNAPSHOT } from "../../shared/sync/coverBackupStateStore";
import {
  CloudBackupSection,
  type CloudBackupSectionProps,
} from "./CloudBackupSection";
import * as stories from "./CloudBackupSection.stories";

const {
  Unlinked,
  ScopeRequired,
  EmptyDbSkipped,
  SavedWithSecretToggle,
  Running,
  StorageUnhealthy,
  ErrorWithSecretExcluded,
  EmptyWhileLinkedWithBackups,
  LoadingBackupList,
  RestoringBackup,
  InitializingStorage,
  CoverBackupUploading,
  CoverBackupRestoring,
  CoverBackupPausedPendingRestore,
  DeletingCloudCovers,
} = composeStories(stories);

function createBaseProps(
  overrides: Partial<CloudBackupSectionProps> = {},
): CloudBackupSectionProps {
  return {
    authStatus: "connected",
    hasAppDataScope: true,
    storagePhase: "ready",
    healthKind: "healthy",
    activeRootCount: 2,
    activeSeriesCount: 12,
    secretRootCount: 0,
    syncPhase: "idle",
    backupPhase: "idle",
    lastSuccess: null,
    autoBackupEnabled: true,
    includeSecretWings: true,
    coverBackupEnabled: true,
    coverBackupState: INITIAL_COVER_BACKUP_SNAPSHOT,
    isLoadingSettings: false,
    isSavingSettings: false,
    isAuthorizingAppDataScope: false,
    isRunningManualBackup: false,
    isClearingStorageCache: false,
    isDeletingCloudCovers: false,
    isBackBlocked: false,
    backupList: [],
    isLoadingBackupList: false,
    backupListErrorMessage: null,
    isRestoringBackup: false,
    feedbackMessage: null,
    errorMessage: null,
    coverBackupFeedbackMessage: null,
    coverBackupErrorMessage: null,
    onAuthorizeAppDataScope: vi.fn(),
    onToggleAutoBackup: vi.fn(),
    onToggleIncludeSecretWings: vi.fn(),
    onToggleCoverBackup: vi.fn(),
    onRunManualBackup: vi.fn(),
    onRefreshBackupList: vi.fn(),
    onSelectRestoreBackup: vi.fn(),
    onStartManualCoverBackup: vi.fn(),
    onStartManualCoverRestore: vi.fn(),
    onCancelCoverBackupOperation: vi.fn(),
    onOpenDeleteCoverBackupModal: vi.fn(),
    ...overrides,
  };
}

describe("CloudBackupSection", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("Unlinkedストーリーで未連携バッジ・未実行表示・今すぐバックアップ非活性および未連携時も自動設定トグルが操作可能なこと (AC-ST-20)", async () => {
    const user = userEvent.setup();
    const onToggleAutoBackup = vi.fn();

    render(<Unlinked onToggleAutoBackup={onToggleAutoBackup} />);

    expect(screen.getByTestId("cloud-backup-section")).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "クラウドバックアップ" }),
    ).toBeInTheDocument();
    expect(
      screen.getByTestId("settings-backup-status-badge"),
    ).toHaveTextContent("未連携");
    expect(
      screen.getByTestId("settings-backup-last-summary"),
    ).toHaveTextContent("未実行");
    expect(
      screen.queryByTestId("settings-backup-authorize-button"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByTestId("settings-backup-include-secret-toggle"),
    ).not.toBeInTheDocument();
    expect(screen.getByTestId("settings-backup-run-now-button")).toBeDisabled();

    const autoToggle = screen.getByTestId("settings-backup-auto-toggle");
    expect(autoToggle).toBeEnabled();
    expect(autoToggle).toHaveAttribute("aria-pressed", "true");
    await user.click(autoToggle);
    expect(onToggleAutoBackup).toHaveBeenCalledWith(false);
  });

  it("ScopeRequiredストーリーで権限未許可バッジ・既存閲覧維持案内・権限許可ボタンを表示しクリックでコールバックを呼ぶこと (AC-ST-19)", async () => {
    const user = userEvent.setup();
    const onAuthorizeAppDataScope = vi.fn();

    render(<ScopeRequired onAuthorizeAppDataScope={onAuthorizeAppDataScope} />);

    expect(
      screen.getByTestId("settings-backup-status-badge"),
    ).toHaveTextContent("権限未許可");
    const authorizeButton = screen.getByTestId(
      "settings-backup-authorize-button",
    );
    expect(authorizeButton).toBeEnabled();
    expect(authorizeButton).toHaveTextContent("バックアップ権限を許可");
    expect(screen.getByTestId("settings-backup-run-now-button")).toBeDisabled();
    expect(screen.getByTestId("cloud-backup-section")).toHaveTextContent(
      "閲覧・同期は維持",
    );

    await user.click(authorizeButton);
    expect(onAuthorizeAppDataScope).toHaveBeenCalledTimes(1);
  });

  it("EmptyDbSkippedストーリーで空DBバッジと中立エラー文言を表示し手動ボタンを非活性化すること (AC-ST-21)", () => {
    render(<EmptyDbSkipped />);

    expect(
      screen.getByTestId("settings-backup-status-badge"),
    ).toHaveTextContent("空DB（スキップ）");
    expect(screen.getByTestId("settings-backup-run-now-button")).toBeDisabled();

    const errorAlert = screen.getByTestId("cloud-backup-error");
    expect(errorAlert).toHaveAttribute("role", "alert");
    expect(errorAlert).toHaveTextContent("バックアップ対象データがありません");
    expect(errorAlert).not.toHaveTextContent("シークレット");
  });

  it("SavedWithSecretToggleストーリーでAsia/Tokyo日時・種別・サイズ・棚所属を含む全7件数・シークレット館トグル・role=statusを表示すること (AC-ST-20, AC-ST-21)", async () => {
    const user = userEvent.setup();
    const onToggleIncludeSecretWings = vi.fn();
    const onRunManualBackup = vi.fn();

    render(
      <SavedWithSecretToggle
        onToggleIncludeSecretWings={onToggleIncludeSecretWings}
        onRunManualBackup={onRunManualBackup}
      />,
    );

    expect(
      screen.getByTestId("settings-backup-status-badge"),
    ).toHaveTextContent("保存済み");

    const summary = screen.getByTestId("settings-backup-last-summary");
    expect(summary).toHaveTextContent("2026/11/25 21:30");
    expect(summary).toHaveTextContent("手動");
    expect(summary).toHaveTextContent("24.0 KB");
    expect(summary).toHaveTextContent("登録フォルダ 2 件");
    expect(summary).toHaveTextContent("作品 12 件");
    expect(summary).toHaveTextContent("巻 48 冊");
    expect(summary).toHaveTextContent("進捗 24 件");
    expect(summary).toHaveTextContent("棚 3 件");
    expect(summary).toHaveTextContent("棚所属 15 件");
    expect(summary).toHaveTextContent("しおり 7 件");

    const feedback = screen.getByTestId("cloud-backup-feedback");
    expect(feedback).toHaveAttribute("role", "status");
    expect(feedback).toHaveTextContent("バックアップを保存しました。");

    const secretToggle = screen.getByTestId(
      "settings-backup-include-secret-toggle",
    );
    expect(secretToggle).toBeEnabled();
    expect(secretToggle).toHaveAttribute("aria-pressed", "true");
    await user.click(secretToggle);
    expect(onToggleIncludeSecretWings).toHaveBeenCalledWith(false);

    const runButton = screen.getByTestId("settings-backup-run-now-button");
    expect(runButton).toBeEnabled();
    await user.click(runButton);
    expect(onRunManualBackup).toHaveBeenCalledTimes(1);
  });

  it("Runningストーリーでバックアップ中バッジ・スピナー・自動種別・MBサイズ・全操作排他ロックを表示すること (AC-ST-20, AC-ST-21)", () => {
    render(<Running />);

    expect(
      screen.getByTestId("settings-backup-status-badge"),
    ).toHaveTextContent("バックアップ中");
    expect(screen.getByTestId("settings-backup-spinner")).toBeInTheDocument();

    const summary = screen.getByTestId("settings-backup-last-summary");
    expect(summary).toHaveTextContent("自動");
    expect(summary).toHaveTextContent("1.5 MB");

    expect(screen.getByTestId("settings-backup-auto-toggle")).toBeDisabled();
    expect(
      screen.getByTestId("settings-backup-include-secret-toggle"),
    ).toBeDisabled();
    const runButton = screen.getByTestId("settings-backup-run-now-button");
    expect(runButton).toBeDisabled();
    expect(runButton).toHaveTextContent("バックアップ中...");
  });

  it("StorageUnhealthyおよびErrorWithSecretExcludedストーリーで状態優先順位・OFF状態・エラーアラートを表示すること (AC-ST-20, AC-ST-21)", () => {
    const { unmount } = render(<StorageUnhealthy />);
    expect(
      screen.getByTestId("settings-backup-status-badge"),
    ).toHaveTextContent("DB障害のため停止");
    expect(screen.getByTestId("settings-backup-run-now-button")).toBeDisabled();
    expect(screen.getByTestId("cloud-backup-error")).toHaveAttribute(
      "role",
      "alert",
    );
    unmount();

    render(<ErrorWithSecretExcluded />);
    expect(
      screen.getByTestId("settings-backup-status-badge"),
    ).toHaveTextContent("エラー");
    expect(screen.getByTestId("settings-backup-auto-toggle")).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    expect(
      screen.getByTestId("settings-backup-include-secret-toggle"),
    ).toHaveAttribute("aria-pressed", "false");
    expect(
      screen.getByTestId("settings-backup-last-summary"),
    ).toHaveTextContent("512 B");
    expect(screen.getByTestId("cloud-backup-error")).toHaveTextContent(
      "Googleドライブとの通信に失敗しました",
    );
  });

  it("バッジ優先順位①〜⑧および権限許可ボタン・トグル・手動ボタンの全活性境界を網羅すること (AC-ST-19, AC-ST-20, AC-ST-21)", () => {
    // 1. 待機中（連携済・権限あり・健全・非空DB・履歴なし）
    const { rerender } = render(
      <CloudBackupSection
        {...createBaseProps({
          feedbackMessage: "",
          errorMessage: "",
        })}
      />,
    );
    expect(
      screen.getByTestId("settings-backup-status-badge"),
    ).toHaveTextContent("待機中");
    expect(screen.getByTestId("settings-backup-run-now-button")).toBeEnabled();
    expect(screen.queryByTestId("cloud-backup-feedback")).toBeNull();
    expect(screen.queryByTestId("cloud-backup-error")).toBeNull();

    // 2. activeRootCount=0 でも activeSeriesCount>0 なら非空扱い
    rerender(
      <CloudBackupSection
        {...createBaseProps({
          activeRootCount: 0,
          activeSeriesCount: 1,
        })}
      />,
    );
    expect(
      screen.getByTestId("settings-backup-status-badge"),
    ).toHaveTextContent("待機中");
    expect(screen.getByTestId("settings-backup-run-now-button")).toBeEnabled();

    // 3. activeRootCount>0 かつ activeSeriesCount=0 でも非空扱い
    rerender(
      <CloudBackupSection
        {...createBaseProps({
          activeRootCount: 1,
          activeSeriesCount: 0,
        })}
      />,
    );
    expect(screen.getByTestId("settings-backup-run-now-button")).toBeEnabled();

    // 4. 権限許可ボタンの disabled 境界（isAuthorizing / syncing / runningManual / clearing / isBackBlocked）
    rerender(
      <CloudBackupSection
        {...createBaseProps({
          hasAppDataScope: false,
          isAuthorizingAppDataScope: true,
        })}
      />,
    );
    expect(
      screen.getByTestId("settings-backup-authorize-button"),
    ).toBeDisabled();
    expect(
      screen.getByTestId("settings-backup-authorize-button"),
    ).toHaveTextContent("権限を確認中...");

    rerender(
      <CloudBackupSection
        {...createBaseProps({
          hasAppDataScope: false,
          syncPhase: "syncing",
        })}
      />,
    );
    expect(
      screen.getByTestId("settings-backup-authorize-button"),
    ).toBeDisabled();
    expect(screen.getByTestId("settings-backup-auto-toggle")).toBeDisabled();

    rerender(
      <CloudBackupSection
        {...createBaseProps({
          hasAppDataScope: false,
          isRunningManualBackup: true,
        })}
      />,
    );
    expect(
      screen.getByTestId("settings-backup-authorize-button"),
    ).toBeDisabled();

    rerender(
      <CloudBackupSection
        {...createBaseProps({
          hasAppDataScope: false,
          isClearingStorageCache: true,
        })}
      />,
    );
    expect(
      screen.getByTestId("settings-backup-authorize-button"),
    ).toBeDisabled();
    expect(screen.getByTestId("settings-backup-auto-toggle")).toBeDisabled();
    expect(screen.getByTestId("settings-backup-run-now-button")).toBeDisabled();

    rerender(
      <CloudBackupSection
        {...createBaseProps({
          hasAppDataScope: false,
          isBackBlocked: true,
        })}
      />,
    );
    expect(
      screen.getByTestId("settings-backup-authorize-button"),
    ).toBeDisabled();
    expect(screen.getByTestId("settings-backup-auto-toggle")).toBeDisabled();

    // 5. isLoadingSettings / isSavingSettings でトグル disabled
    rerender(
      <CloudBackupSection
        {...createBaseProps({
          isLoadingSettings: true,
          secretRootCount: 1,
        })}
      />,
    );
    expect(screen.getByTestId("settings-backup-auto-toggle")).toBeDisabled();
    expect(
      screen.getByTestId("settings-backup-include-secret-toggle"),
    ).toBeDisabled();

    rerender(
      <CloudBackupSection
        {...createBaseProps({
          isSavingSettings: true,
          secretRootCount: 1,
        })}
      />,
    );
    expect(screen.getByTestId("settings-backup-auto-toggle")).toBeDisabled();
    expect(
      screen.getByTestId("settings-backup-include-secret-toggle"),
    ).toBeDisabled();

    // 6. isBackBlocked / syncPhase=syncing で手動バックアップボタン disabled
    rerender(
      <CloudBackupSection
        {...createBaseProps({
          isBackBlocked: true,
        })}
      />,
    );
    expect(screen.getByTestId("settings-backup-run-now-button")).toBeDisabled();

    rerender(
      <CloudBackupSection
        {...createBaseProps({
          syncPhase: "syncing",
        })}
      />,
    );
    expect(screen.getByTestId("settings-backup-run-now-button")).toBeDisabled();
    expect(
      screen.getByTestId("settings-backup-status-badge"),
    ).toHaveTextContent("待機中");
  });

  it("EmptyWhileLinkedWithBackupsストーリーで未知バージョン警告・非活性と対応バージョンの復元活性・シークレット非表示・一覧更新を検証すること (AC-ST-22)", async () => {
    const user = userEvent.setup();
    const onRefreshBackupList = vi.fn();
    const onSelectRestoreBackup = vi.fn();

    render(
      <EmptyWhileLinkedWithBackups
        onRefreshBackupList={onRefreshBackupList}
        onSelectRestoreBackup={onSelectRestoreBackup}
      />,
    );

    expect(
      screen.getByTestId("settings-backup-status-badge"),
    ).toHaveTextContent("空DB（スキップ）");
    expect(screen.getByTestId("settings-backup-run-now-button")).toBeDisabled();

    const panel = screen.getByTestId("settings-backup-list-panel");
    expect(panel).toBeInTheDocument();
    expect(panel).not.toHaveTextContent("削除");
    expect(panel).not.toHaveTextContent("includesSecretWings");
    expect(panel).not.toHaveTextContent("シークレット");

    const refreshButton = screen.getByTestId(
      "settings-backup-refresh-list-button",
    );
    expect(refreshButton).toBeEnabled();
    await user.click(refreshButton);
    expect(onRefreshBackupList).toHaveBeenCalledTimes(1);

    const items = screen.getAllByTestId("settings-backup-list-item");
    expect(items).toHaveLength(3);

    expect(items[0]).toHaveAttribute("data-backup-id", "bk-future-1");
    expect(
      within(items[0]).getByTestId("settings-backup-unsupported-badge"),
    ).toHaveTextContent("未対応バージョン（v2）");
    expect(
      within(items[0]).getByTestId("settings-backup-restore-button"),
    ).toBeDisabled();

    expect(items[1]).toHaveAttribute("data-backup-id", "bk-manual-1");
    expect(items[1]).toHaveTextContent("手動");
    expect(items[1]).toHaveTextContent("2026/11/25 21:30");
    expect(items[1]).toHaveTextContent("v0.7.0");
    expect(items[1]).toHaveTextContent("24.0 KB");
    expect(items[1]).toHaveTextContent("登録フォルダ 2 件");
    expect(items[1]).toHaveTextContent("作品 12 件");
    expect(items[1]).toHaveTextContent("巻 48 冊");
    expect(items[1]).toHaveTextContent("進捗 24 件");
    expect(items[1]).toHaveTextContent("棚 3 件");
    expect(items[1]).toHaveTextContent("棚所属 15 件");
    expect(items[1]).toHaveTextContent("しおり 7 件");

    const restoreButton = within(items[1]).getByTestId(
      "settings-backup-restore-button",
    );
    expect(restoreButton).toBeEnabled();
    await user.click(restoreButton);
    expect(onSelectRestoreBackup).toHaveBeenCalledTimes(1);
    expect(onSelectRestoreBackup).toHaveBeenCalledWith(
      expect.objectContaining({ fileId: "bk-manual-1" }),
    );
  });

  it("LoadingBackupList・一覧エラー・空一覧およびRestoringBackupストーリーとバッジ優先順を検証すること (AC-ST-22, AC-ST-23)", () => {
    const { rerender } = render(<LoadingBackupList />);
    expect(
      screen.getByTestId("settings-backup-list-loading"),
    ).toBeInTheDocument();
    expect(
      screen.getByTestId("settings-backup-refresh-list-button"),
    ).toBeDisabled();

    rerender(<RestoringBackup />);
    expect(
      screen.getByTestId("settings-backup-status-badge"),
    ).toHaveTextContent("復元中");
    expect(screen.getByTestId("settings-backup-spinner")).toBeInTheDocument();
    expect(screen.getByTestId("settings-backup-auto-toggle")).toBeDisabled();
    expect(
      screen.getByTestId("settings-backup-include-secret-toggle"),
    ).toBeDisabled();
    expect(screen.getByTestId("settings-backup-run-now-button")).toBeDisabled();
    expect(
      screen.getByTestId("settings-backup-refresh-list-button"),
    ).toBeDisabled();
    for (const button of screen.getAllByTestId(
      "settings-backup-restore-button",
    )) {
      expect(button).toBeDisabled();
    }

    rerender(<Unlinked />);
    expect(screen.getByTestId("settings-backup-list-empty")).toHaveTextContent(
      "保存済みバックアップはまだありません",
    );
    expect(
      screen.getByTestId("settings-backup-refresh-list-button"),
    ).toBeDisabled();

    rerender(<ErrorWithSecretExcluded />);
    expect(screen.getByTestId("settings-backup-list-error")).toHaveAttribute(
      "role",
      "alert",
    );

    rerender(<StorageUnhealthy />);
    expect(
      screen.getByTestId("settings-backup-status-badge"),
    ).toHaveTextContent("DB障害のため停止");
    for (const button of screen.getAllByTestId(
      "settings-backup-restore-button",
    )) {
      expect(button).toBeDisabled();
    }

    rerender(
      <CloudBackupSection
        {...createBaseProps({
          healthKind: "migration-error",
          backupList: [
            {
              fileId: "bk-mig",
              name: "bk.json.gz",
              kind: "auto",
              schemaVersion: 1,
              appVersion: "0.7.0",
              createdAt: Date.UTC(2026, 10, 25, 12, 30, 0),
              byteSize: 1024,
              contentHash: "a".repeat(64),
              counts: {
                roots: 1,
                series: 1,
                volumes: 1,
                progress: 0,
                collections: 0,
                seriesCollections: 0,
                bookmarks: 0,
              },
            },
          ],
        })}
      />,
    );
    expect(
      screen.getByTestId("settings-backup-status-badge"),
    ).toHaveTextContent("DB障害のため停止");
    expect(screen.getByTestId("settings-backup-restore-button")).toBeDisabled();

    rerender(
      <CloudBackupSection
        {...createBaseProps({
          hasAppDataScope: false,
          isRestoringBackup: true,
        })}
      />,
    );
    expect(
      screen.getByTestId("settings-backup-authorize-button"),
    ).toBeDisabled();
  });

  it("InitializingStorageストーリーでは空DB誤認せず手動バックアップ・復元を非活性とし、セクション本体が安定フォーカス先tabIndex=-1を持つこと (R1-11, R1-20)", () => {
    render(<InitializingStorage />);

    const section = screen.getByTestId("cloud-backup-section");
    expect(section).toHaveAttribute("tabindex", "-1");
    expect(
      screen.getByTestId("settings-backup-status-badge"),
    ).toHaveTextContent("待機中");
    expect(
      screen.getByTestId("settings-backup-status-badge"),
    ).not.toHaveTextContent("空DB");
    expect(screen.getByTestId("settings-backup-run-now-button")).toBeDisabled();
    for (const button of screen.getAllByTestId(
      "settings-backup-restore-button",
    )) {
      expect(button).toBeDisabled();
    }
  });

  it("表紙差分バックアップサブパネルで状態バッジ・合算サマリ・ON/OFFトグル・手動バックアップ/復元/削除ボタンが動作しシークレット内訳やb0/b1を非表示にすること (AC-ST-25, AC-ST-26, AC-ST-27, AC-ST-28, AC-BS-38)", async () => {
    const user = userEvent.setup();
    const onToggleCoverBackup = vi.fn();
    const onStartManualCoverBackup = vi.fn();
    const onStartManualCoverRestore = vi.fn();
    const onOpenDeleteCoverBackupModal = vi.fn();

    render(
      <SavedWithSecretToggle
        onToggleCoverBackup={onToggleCoverBackup}
        onStartManualCoverBackup={onStartManualCoverBackup}
        onStartManualCoverRestore={onStartManualCoverRestore}
        onOpenDeleteCoverBackupModal={onOpenDeleteCoverBackupModal}
      />,
    );

    const subpanel = screen.getByTestId("settings-cover-backup-subpanel");
    expect(subpanel).toBeInTheDocument();
    expect(subpanel).not.toHaveTextContent("b0");
    expect(subpanel).not.toHaveTextContent("b1");
    expect(subpanel).not.toHaveTextContent("シークレット");

    expect(
      screen.getByTestId("settings-cover-backup-status-badge"),
    ).toHaveTextContent("同期済み");
    expect(
      screen.getByTestId("settings-cover-backup-summary"),
    ).toHaveTextContent("2026/11/25 21:30");
    expect(
      screen.getByTestId("settings-cover-backup-summary"),
    ).toHaveTextContent("48 冊 / 2.5 MB");
    expect(
      screen.queryByTestId("settings-cover-backup-progress"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByTestId("settings-cover-backup-cancel-button"),
    ).not.toBeInTheDocument();

    // シークレット館トグルの説明にクラウド表紙自動削除（ローカル保持）が記載されること
    expect(screen.getByTestId("cloud-backup-section")).toHaveTextContent(
      "クラウド上のシークレット館の表紙データも自動削除",
    );

    const coverToggle = screen.getByTestId("settings-cover-backup-toggle");
    expect(coverToggle).toBeEnabled();
    expect(coverToggle).toHaveAttribute("aria-pressed", "true");
    await user.click(coverToggle);
    expect(onToggleCoverBackup).toHaveBeenCalledWith(false);

    const uploadButton = screen.getByTestId(
      "settings-cover-backup-upload-button",
    );
    expect(uploadButton).toBeEnabled();
    await user.click(uploadButton);
    expect(onStartManualCoverBackup).toHaveBeenCalledTimes(1);

    const restoreButton = screen.getByTestId(
      "settings-cover-backup-restore-button",
    );
    expect(restoreButton).toBeEnabled();
    await user.click(restoreButton);
    expect(onStartManualCoverRestore).toHaveBeenCalledTimes(1);

    const deleteButton = screen.getByTestId(
      "settings-cover-backup-delete-button",
    );
    expect(deleteButton).toBeEnabled();
    await user.click(deleteButton);
    expect(onOpenDeleteCoverBackupModal).toHaveBeenCalledTimes(1);
  });

  it("CoverBackupUploading・CoverBackupRestoring・CoverBackupPausedPendingRestoreストーリーでリアルタイム進捗・中止/スキップ・フィードバックを検証すること (AC-ST-25, AC-ST-26)", async () => {
    const user = userEvent.setup();
    const onCancel = vi.fn();

    const { rerender } = render(
      <CoverBackupUploading onCancelCoverBackupOperation={onCancel} />,
    );
    expect(
      screen.getByTestId("settings-cover-backup-status-badge"),
    ).toHaveTextContent("表紙をバックアップ中");
    expect(
      screen.getByTestId("settings-cover-backup-spinner"),
    ).toBeInTheDocument();
    const progressUp = screen.getByTestId("settings-cover-backup-progress");
    expect(progressUp).toHaveTextContent("表紙をバックアップ中: 18 / 48 冊");
    expect(progressUp).toHaveTextContent("38%");
    expect(
      screen.getByTestId("settings-cover-backup-upload-button"),
    ).toBeDisabled();
    expect(
      screen.getByTestId("settings-cover-backup-restore-button"),
    ).toBeDisabled();
    const cancelUp = screen.getByTestId("settings-cover-backup-cancel-button");
    expect(cancelUp).toBeEnabled();
    expect(cancelUp).toHaveTextContent("バックアップを中止");
    await user.click(cancelUp);
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId("cover-backup-feedback")).toHaveAttribute(
      "role",
      "status",
    );

    rerender(<CoverBackupRestoring onCancelCoverBackupOperation={onCancel} />);
    expect(
      screen.getByTestId("settings-cover-backup-status-badge"),
    ).toHaveTextContent("表紙を復元中");
    expect(
      screen.getByTestId("settings-cover-backup-progress"),
    ).toHaveTextContent("表紙を復元中: 12 / 48 冊");
    expect(
      screen.getByTestId("settings-cover-backup-upload-button"),
    ).toBeDisabled();
    expect(
      screen.getByTestId("settings-cover-backup-restore-button"),
    ).toBeDisabled();
    const skipRestore = screen.getByTestId(
      "settings-cover-backup-cancel-button",
    );
    expect(skipRestore).toBeEnabled();
    expect(skipRestore).toHaveTextContent("復元をスキップ");
    await user.click(skipRestore);
    expect(onCancel).toHaveBeenCalledTimes(2);

    rerender(
      <CoverBackupPausedPendingRestore
        onCancelCoverBackupOperation={onCancel}
      />,
    );
    expect(
      screen.getByTestId("settings-cover-backup-status-badge"),
    ).toHaveTextContent("一時停止中");
    expect(
      screen.queryByTestId("settings-cover-backup-progress"),
    ).not.toBeInTheDocument();
    expect(
      screen.getByTestId("settings-cover-backup-pending-restore-notice"),
    ).toBeInTheDocument();
    const skipPaused = screen.getByTestId(
      "settings-cover-backup-cancel-button",
    );
    expect(skipPaused).toBeEnabled();
    await user.click(skipPaused);
    expect(onCancel).toHaveBeenCalledTimes(3);
  });

  it("DeletingCloudCoversストーリーおよび全活性境界（未連携・権限未許可・DB障害・空DB・削除中・OFF・エラー表示）を網羅検証すること (AC-ST-25, AC-ST-26, AC-ST-27)", () => {
    const { rerender } = render(<DeletingCloudCovers />);
    expect(
      screen.getByTestId("settings-cover-backup-status-badge"),
    ).toHaveTextContent("削除中");
    expect(
      screen.getByTestId("settings-cover-backup-spinner"),
    ).toBeInTheDocument();
    expect(screen.getByTestId("settings-backup-auto-toggle")).toBeDisabled();
    expect(
      screen.getByTestId("settings-backup-include-secret-toggle"),
    ).toBeDisabled();
    expect(screen.getByTestId("settings-backup-run-now-button")).toBeDisabled();
    expect(
      screen.getByTestId("settings-backup-refresh-list-button"),
    ).toBeDisabled();
    for (const btn of screen.getAllByTestId("settings-backup-restore-button")) {
      expect(btn).toBeDisabled();
    }
    expect(screen.getByTestId("settings-cover-backup-toggle")).toBeDisabled();
    expect(
      screen.getByTestId("settings-cover-backup-upload-button"),
    ).toBeDisabled();
    expect(
      screen.getByTestId("settings-cover-backup-restore-button"),
    ).toBeDisabled();
    const deleteBtn = screen.getByTestId("settings-cover-backup-delete-button");
    expect(deleteBtn).toBeDisabled();
    expect(deleteBtn).toHaveTextContent("クラウド表紙を削除中...");

    // 権限未許可 + 削除中でも権限許可ボタンは disabled
    rerender(
      <CloudBackupSection
        {...createBaseProps({
          hasAppDataScope: false,
          isDeletingCloudCovers: true,
        })}
      />,
    );
    expect(
      screen.getByTestId("settings-backup-authorize-button"),
    ).toBeDisabled();

    // 未連携時: 表紙自動バックアップトグルのみ操作可、手動3ボタンは非活性、サマリは未実行
    rerender(<Unlinked />);
    expect(
      screen.getByTestId("settings-cover-backup-status-badge"),
    ).toHaveTextContent("未連携");
    expect(
      screen.getByTestId("settings-cover-backup-summary"),
    ).toHaveTextContent("未実行");
    expect(screen.getByTestId("settings-cover-backup-toggle")).toBeEnabled();
    expect(
      screen.getByTestId("settings-cover-backup-upload-button"),
    ).toBeDisabled();
    expect(
      screen.getByTestId("settings-cover-backup-restore-button"),
    ).toBeDisabled();
    expect(
      screen.getByTestId("settings-cover-backup-delete-button"),
    ).toBeDisabled();

    // ErrorWithSecretExcluded: 表紙エラー表示 & OFF状態トグル
    rerender(<ErrorWithSecretExcluded />);
    expect(
      screen.getByTestId("settings-cover-backup-status-badge"),
    ).toHaveTextContent("エラー");
    expect(screen.getByTestId("settings-cover-backup-toggle")).toHaveAttribute(
      "aria-pressed",
      "false",
    );
    expect(screen.getByTestId("cover-backup-error")).toHaveAttribute(
      "role",
      "alert",
    );

    // 進行中 + isBackBlocked では中止ボタンが disabled
    rerender(
      <CloudBackupSection
        {...createBaseProps({
          isBackBlocked: true,
          coverBackupState: {
            ...INITIAL_COVER_BACKUP_SNAPSHOT,
            phase: "uploading",
            processedCount: 1,
            totalCount: 5,
          },
          coverBackupFeedbackMessage: "",
          coverBackupErrorMessage: "削除エラー",
        })}
      />,
    );
    expect(
      screen.getByTestId("settings-cover-backup-cancel-button"),
    ).toBeDisabled();
    expect(screen.queryByTestId("cover-backup-feedback")).toBeNull();
    expect(screen.getByTestId("cover-backup-error")).toHaveTextContent(
      "削除エラー",
    );

    // empty-while-linked: アップロード/復元は空DB不可だが、クラウド表紙データ削除は活性
    rerender(<EmptyWhileLinkedWithBackups />);
    expect(
      screen.getByTestId("settings-cover-backup-upload-button"),
    ).toBeDisabled();
    expect(
      screen.getByTestId("settings-cover-backup-restore-button"),
    ).toBeDisabled();
    expect(
      screen.getByTestId("settings-cover-backup-delete-button"),
    ).toBeEnabled();

    // DB障害時は削除も含め全非活性
    rerender(<StorageUnhealthy />);
    expect(
      screen.getByTestId("settings-cover-backup-delete-button"),
    ).toBeDisabled();
  });
});
