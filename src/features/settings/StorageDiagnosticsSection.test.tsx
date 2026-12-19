import { composeStories } from "@storybook/react";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { StorageHealthSnapshot } from "../../storage/storageHealthStore";
import { StorageDiagnosticsSection } from "./StorageDiagnosticsSection";
import * as stories from "./StorageDiagnosticsSection.stories";

const {
  HealthyWithCache,
  EmptyWhileLinkedAndDenied,
  MigrationError,
  DatabaseError,
  CacheClearedFeedback,
  ClearingAndError,
} = composeStories(stories);

function createSnapshot(
  overrides: Partial<StorageHealthSnapshot> = {},
): StorageHealthSnapshot {
  return {
    phase: "ready",
    healthKind: "healthy",
    dbVersion: 5,
    persistence: "granted",
    usageBytes: 10_485_760,
    quotaBytes: 104_857_600,
    counts: {
      activeRootCount: 1,
      activeSeriesCount: 10,
      activeVolumeCount: 40,
      cachedCoverCount: 25,
      zipIndexCacheCount: 5,
    },
    errorCode: null,
    lastCheckedAt: 1_730_000_000_000,
    ...overrides,
  };
}

describe("StorageDiagnosticsSection", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("正常・キャッシュありストーリーで健全性・DBバージョン・永続化・使用量・件数・操作ボタンを表示すること (AC-ST-17, AC-ST-18)", async () => {
    const user = userEvent.setup();
    const onRefresh = vi.fn();
    const onOpenClearCacheModal = vi.fn();
    const refreshButtonRef = createRef<HTMLButtonElement>();
    const clearCacheButtonRef = createRef<HTMLButtonElement>();

    render(
      <HealthyWithCache
        refreshButtonRef={refreshButtonRef}
        clearCacheButtonRef={clearCacheButtonRef}
        onRefresh={onRefresh}
        onOpenClearCacheModal={onOpenClearCacheModal}
      />,
    );

    expect(
      screen.getByTestId("storage-diagnostics-section"),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: "ストレージ保護・診断" }),
    ).toBeInTheDocument();
    expect(
      screen.getByTestId("settings-storage-health-badge"),
    ).toHaveTextContent("正常");
    expect(screen.getByTestId("settings-storage-db-version")).toHaveTextContent(
      "v5",
    );
    expect(
      screen.getByTestId("settings-storage-persistence"),
    ).toHaveTextContent("永続化許可 (persisted=true)");
    expect(
      screen.queryByTestId("settings-storage-persistence-note"),
    ).toBeNull();
    expect(screen.getByTestId("settings-storage-estimate")).toHaveTextContent(
      "128.0 MB / 2.00 GB (6.3%)",
    );

    const counts = screen.getByTestId("settings-storage-counts");
    expect(counts).toHaveTextContent("登録フォルダ 2 件");
    expect(counts).toHaveTextContent("作品 128 件");
    expect(counts).toHaveTextContent("巻 1024 冊");
    expect(counts).toHaveTextContent("キャッシュ済表紙 840 冊");
    expect(counts).toHaveTextContent("ZIP 目次キャッシュ 95 件");

    const refreshButton = screen.getByTestId("settings-storage-refresh-button");
    const clearButton = screen.getByTestId(
      "settings-storage-clear-cache-button",
    );
    expect(refreshButtonRef.current).toBe(refreshButton);
    expect(clearCacheButtonRef.current).toBe(clearButton);
    expect(refreshButton).toBeEnabled();
    expect(clearButton).toBeEnabled();

    await user.click(refreshButton);
    await user.click(clearButton);
    expect(onRefresh).toHaveBeenCalledTimes(1);
    expect(onOpenClearCacheModal).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId("storage-diagnostics-feedback")).toBeNull();
    expect(screen.queryByTestId("storage-diagnostics-error")).toBeNull();
    expect(
      screen.queryByTestId("settings-storage-health-error-detail"),
    ).toBeNull();
  });

  it("要確認（DB空）・永続化拒否ストーリーで警告バッジ・ベストエフォート補足注記を表示しキャッシュ0件でクリアボタンを非活性化すること (AC-ST-17, AC-ST-18)", () => {
    render(<EmptyWhileLinkedAndDenied />);

    expect(
      screen.getByTestId("settings-storage-health-badge"),
    ).toHaveTextContent("要確認（DB空）");
    expect(
      screen.getByTestId("settings-storage-empty-linked-notice"),
    ).toBeInTheDocument();
    expect(
      screen.getByTestId("settings-storage-persistence"),
    ).toHaveTextContent("ベストエフォート (persisted=false)");
    expect(
      screen.getByTestId("settings-storage-persistence-note"),
    ).toHaveTextContent("OS");
    expect(screen.getByTestId("settings-storage-estimate")).toHaveTextContent(
      "2.0 KB / 500.0 MB",
    );
    expect(
      screen.getByTestId("settings-storage-clear-cache-button"),
    ).toBeDisabled();
    expect(screen.getByTestId("settings-storage-refresh-button")).toBeEnabled();
  });

  it("移行エラーおよびDB障害ストーリーでエラーコード・非自動削除案内を表示し、キャッシュがあってもクリアボタンを非活性化すること (AC-ST-17, AC-ST-18)", () => {
    const { unmount } = render(<MigrationError />);

    expect(
      screen.getByTestId("settings-storage-health-badge"),
    ).toHaveTextContent("移行エラー");
    expect(
      screen.getByTestId("settings-storage-persistence"),
    ).toHaveTextContent("未対応");
    expect(screen.getByTestId("settings-storage-estimate")).toHaveTextContent(
      "取得不可",
    );
    const migrationDetail = screen.getByTestId(
      "settings-storage-health-error-detail",
    );
    expect(migrationDetail).toHaveTextContent("VersionError");
    expect(migrationDetail).toHaveTextContent("自動削除されていません");
    expect(
      screen.getByTestId("settings-storage-clear-cache-button"),
    ).toBeDisabled();
    expect(screen.getByTestId("settings-storage-refresh-button")).toBeEnabled();
    unmount();

    render(<DatabaseError />);
    expect(
      screen.getByTestId("settings-storage-health-badge"),
    ).toHaveTextContent("DB 障害");
    const dbDetail = screen.getByTestId("settings-storage-health-error-detail");
    expect(dbDetail).toHaveTextContent("OpenFailedError");
    expect(dbDetail).toHaveTextContent("自動削除されていません");
    expect(screen.getByTestId("settings-storage-estimate")).toHaveTextContent(
      "512 B / 1.0 MB",
    );
    expect(
      screen.getByTestId("settings-storage-clear-cache-button"),
    ).toBeDisabled();
  });

  it("完了フィードバックおよびクリア実行中・エラー表示ストーリーでrole=status/role=alertとボタンロックを反映すること (AC-ST-18)", () => {
    const { unmount } = render(<CacheClearedFeedback />);
    const feedback = screen.getByTestId("storage-diagnostics-feedback");
    expect(feedback).toHaveAttribute("role", "status");
    expect(feedback).toHaveTextContent("表紙 840 冊 / ZIP 目次 95 件");
    expect(
      screen.getByTestId("settings-storage-clear-cache-button"),
    ).toBeDisabled();
    unmount();

    render(<ClearingAndError />);
    const errorAlert = screen.getByTestId("storage-diagnostics-error");
    expect(errorAlert).toHaveAttribute("role", "alert");
    expect(errorAlert).toHaveTextContent("キャッシュのクリアに失敗しました");
    expect(
      screen.getByTestId("settings-storage-refresh-button"),
    ).toBeDisabled();
    expect(
      screen.getByTestId("settings-storage-clear-cache-button"),
    ).toBeDisabled();
    expect(
      screen.getByTestId("settings-storage-clear-cache-button"),
    ).toHaveTextContent("クリア中...");
  });

  it("ボタン活性境界（表紙のみ・ZIP目次のみ・読込中・同期中・isBackBlocked・quota=0・エラーコードnull）を網羅すること (AC-ST-17, AC-ST-18)", () => {
    const baseProps = {
      isLoading: false,
      isClearing: false,
      isSyncing: false,
      isBackBlocked: false,
      feedbackMessage: "",
      errorMessage: "",
      onRefresh: vi.fn(),
      onOpenClearCacheModal: vi.fn(),
    };

    // 1. ZIP 目次キャッシュのみ > 0 で活性・quotaBytes=0 でも 0 除算しない
    const { rerender } = render(
      <StorageDiagnosticsSection
        {...baseProps}
        snapshot={createSnapshot({
          usageBytes: 0,
          quotaBytes: 0,
          counts: {
            activeRootCount: 0,
            activeSeriesCount: 0,
            activeVolumeCount: 0,
            cachedCoverCount: 0,
            zipIndexCacheCount: 3,
          },
        })}
      />,
    );
    expect(screen.getByTestId("settings-storage-estimate")).toHaveTextContent(
      "0 B / 0 B",
    );
    expect(
      screen.getByTestId("settings-storage-clear-cache-button"),
    ).toBeEnabled();
    expect(screen.queryByTestId("storage-diagnostics-feedback")).toBeNull();
    expect(screen.queryByTestId("storage-diagnostics-error")).toBeNull();

    // 2. usageBytes のみ非 null / quotaBytes が null -> 取得不可
    rerender(
      <StorageDiagnosticsSection
        {...baseProps}
        snapshot={createSnapshot({ usageBytes: 100, quotaBytes: null })}
      />,
    );
    expect(screen.getByTestId("settings-storage-estimate")).toHaveTextContent(
      "取得不可",
    );

    // 3. isLoading=true の間は両ボタン disabled かつ更新中ラベル表示
    rerender(
      <StorageDiagnosticsSection
        {...baseProps}
        isLoading={true}
        snapshot={createSnapshot()}
      />,
    );
    expect(
      screen.getByTestId("settings-storage-refresh-button"),
    ).toBeDisabled();
    expect(
      screen.getByTestId("settings-storage-refresh-button"),
    ).toHaveTextContent("更新中...");
    expect(
      screen.getByTestId("settings-storage-clear-cache-button"),
    ).toBeDisabled();

    // 4. isSyncing=true / isBackBlocked=true でも両ボタン disabled
    rerender(
      <StorageDiagnosticsSection
        {...baseProps}
        isSyncing={true}
        snapshot={createSnapshot()}
      />,
    );
    expect(
      screen.getByTestId("settings-storage-refresh-button"),
    ).toBeDisabled();
    expect(
      screen.getByTestId("settings-storage-clear-cache-button"),
    ).toBeDisabled();

    rerender(
      <StorageDiagnosticsSection
        {...baseProps}
        isBackBlocked={true}
        snapshot={createSnapshot()}
      />,
    );
    expect(
      screen.getByTestId("settings-storage-refresh-button"),
    ).toBeDisabled();
    expect(
      screen.getByTestId("settings-storage-clear-cache-button"),
    ).toBeDisabled();

    // 5. db-error かつ errorCode === null でもエラーコード欄なしに非自動削除案内を表示
    rerender(
      <StorageDiagnosticsSection
        {...baseProps}
        snapshot={createSnapshot({
          phase: "error",
          healthKind: "db-error",
          errorCode: null,
        })}
      />,
    );
    expect(
      screen.getByTestId("settings-storage-health-error-detail"),
    ).toHaveTextContent("自動削除されていません");
    expect(
      screen.queryByTestId("settings-storage-health-error-code"),
    ).toBeNull();
  });
});
