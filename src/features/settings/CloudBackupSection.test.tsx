import { composeStories } from "@storybook/react";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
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
    isLoadingSettings: false,
    isSavingSettings: false,
    isAuthorizingAppDataScope: false,
    isRunningManualBackup: false,
    isClearingStorageCache: false,
    isBackBlocked: false,
    backupList: [],
    isLoadingBackupList: false,
    backupListErrorMessage: null,
    isRestoringBackup: false,
    feedbackMessage: null,
    errorMessage: null,
    onAuthorizeAppDataScope: vi.fn(),
    onToggleAutoBackup: vi.fn(),
    onToggleIncludeSecretWings: vi.fn(),
    onRunManualBackup: vi.fn(),
    onRefreshBackupList: vi.fn(),
    onSelectRestoreBackup: vi.fn(),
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
});
