import { composeStories } from "@storybook/react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { APP_NAME } from "../../shared/constants/app";
import { BookshelfHeader } from "./BookshelfHeader";
import * as stories from "./BookshelfHeader.stories";

const { Default, InWing, SearchFilterActive, SyncDisabled, Syncing } =
  composeStories(stories);

describe("BookshelfHeader", () => {
  it("Defaultストーリーで真鍮エンブレム・タイトル・検索・同期・設定を1行表示しバージョン・エントランスボタン・旧導線を非表示にすること (AC-BS-05, AC-BS-07, AC-BS-08, AC-BS-14, AC-ST-13)", () => {
    render(<Default />);

    const header = screen.getByRole("banner");
    expect(header).toHaveClass(
      "bookshelf-header",
      "flex",
      "flex-nowrap",
      "items-center",
      "justify-between",
      "border-b",
      "border-slate-800/80",
      "bg-slate-950/90",
    );
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
      APP_NAME,
    );
    expect(screen.getByRole("heading", { level: 1 })).toHaveClass(
      "whitespace-nowrap",
    );
    expect(screen.queryByTestId("app-version")).toBeNull();
    expect(screen.queryByTestId("header-entrance-button")).toBeNull();
    expect(screen.queryByTestId("header-open-local-zip-button")).toBeNull();
    expect(screen.queryByTestId("copy-diagnostics-button")).toBeNull();
    expect(screen.queryByTestId("copy-diagnostics-status")).toBeNull();

    const searchButton = screen.getByTestId("header-search-button");
    expect(searchButton).toHaveAttribute("aria-label", "蔵書を検索");
    expect(searchButton).toHaveAttribute("title", "検索");
    expect(searchButton).toHaveClass("relative");
    expect(searchButton).toBeEnabled();
    expect(screen.getByText("検索")).toHaveClass("hidden", "sm:inline");
    expect(
      screen.queryByTestId("header-search-active-indicator"),
    ).not.toBeInTheDocument();

    const syncButton = screen.getByTestId("header-sync-drive-button");
    expect(syncButton).toHaveAttribute("aria-label", "Google Drive と同期");
    expect(syncButton).toHaveAttribute("title", "同期");
    expect(syncButton).toHaveTextContent("同期");
    expect(screen.getByText("同期")).toHaveClass("hidden", "sm:inline");
    expect(syncButton).toBeEnabled();

    const settingsButton = screen.getByTestId("header-settings-button");
    expect(settingsButton).toHaveAttribute("aria-label", "設定を開く");
    expect(settingsButton).toHaveAttribute("title", "設定");
    expect(settingsButton).toHaveTextContent("設定");
    expect(screen.getByText("設定")).toHaveClass("hidden", "sm:inline");
  });

  it("InWingストーリーで⌂エントランスボタンを標準ラベル付きで表示し押下でonReturnToEntranceが呼ばれること (AC-BS-05, AC-BS-24)", async () => {
    const user = userEvent.setup();
    const onReturnToEntrance = vi.fn();

    render(<InWing onReturnToEntrance={onReturnToEntrance} />);

    const entranceButton = screen.getByTestId("header-entrance-button");
    expect(entranceButton).toHaveAttribute("aria-label", "エントランスへ戻る");
    expect(entranceButton).toHaveAttribute("title", "エントランス");
    expect(entranceButton).toHaveTextContent("エントランス");
    expect(entranceButton).toHaveClass(
      "shrink-0",
      "whitespace-nowrap",
      "touch-manipulation",
    );

    await user.click(entranceButton);
    expect(onReturnToEntrance).toHaveBeenCalledTimes(1);
  });

  it("SearchFilterActiveストーリーでフィルタ適用中の視覚強調と狭幅角インジケータドットを表示すること (AC-BS-14, AC-BS-15)", () => {
    render(<SearchFilterActive />);
    const searchButton = screen.getByTestId("header-search-button");
    expect(searchButton).toBeEnabled();
    expect(searchButton).toHaveClass("border-amber-400/70");
    const indicator = screen.getByTestId("header-search-active-indicator");
    expect(indicator).toBeInTheDocument();
    expect(indicator).toHaveClass(
      "absolute",
      "-right-0.5",
      "-top-0.5",
      "sm:static",
    );
  });

  it("SyncDisabledおよびSyncingストーリーで同期・検索ボタンの活性制御とスピナー・aria-label表示を行うこと (AC-BS-08, AC-BS-14)", () => {
    const { unmount } = render(<SyncDisabled />);
    const disabledButton = screen.getByTestId("header-sync-drive-button");
    expect(disabledButton).toBeDisabled();
    expect(disabledButton).toHaveAttribute("aria-label", "Google Drive と同期");
    expect(disabledButton).toHaveAttribute("title", "同期");
    expect(disabledButton).toHaveTextContent("同期");
    expect(screen.queryByTestId("header-sync-spinner")).toBeNull();
    expect(screen.getByTestId("header-search-button")).toBeDisabled();
    unmount();

    render(<Syncing />);
    const syncingButton = screen.getByTestId("header-sync-drive-button");
    expect(syncingButton).toBeDisabled();
    expect(syncingButton).toHaveAttribute("aria-label", "同期中...");
    expect(syncingButton).toHaveAttribute("title", "同期中...");
    expect(syncingButton).toHaveTextContent("同期中...");
    expect(screen.getByText("同期中...")).toHaveClass("hidden", "sm:inline");
    expect(screen.getByTestId("header-sync-spinner")).toBeInTheDocument();
  });

  it("検索・同期・設定ボタン押下で対応コールバックが呼ばれ、任意Props省略時も安全に動作すること (AC-BS-05, AC-BS-07, AC-BS-08, AC-BS-14)", async () => {
    const user = userEvent.setup();
    const onOpenSearch = vi.fn();
    const onSyncDrive = vi.fn();
    const onOpenSettings = vi.fn();

    const { unmount } = render(
      <Default
        onOpenSearch={onOpenSearch}
        onSyncDrive={onSyncDrive}
        onOpenSettings={onOpenSettings}
      />,
    );

    await user.click(screen.getByTestId("header-search-button"));
    expect(onOpenSearch).toHaveBeenCalledTimes(1);

    await user.click(screen.getByTestId("header-sync-drive-button"));
    expect(onSyncDrive).toHaveBeenCalledTimes(1);

    await user.click(screen.getByTestId("header-settings-button"));
    expect(onOpenSettings).toHaveBeenCalledTimes(1);
    unmount();

    render(<BookshelfHeader />);
    expect(screen.queryByTestId("header-entrance-button")).toBeNull();
    expect(screen.getByTestId("header-search-button")).toBeDisabled();
    expect(screen.getByTestId("header-sync-drive-button")).toBeDisabled();
    await user.click(screen.getByTestId("header-settings-button"));
  });

  it("ヘッダーが--bookshelf-header-py連動のセーフエリア上下余白を確保し全アクションボタンにtouch-manipulationクラスが付与されていること (AC-BS-05, AC-BS-07, AC-BS-08, AC-BS-14)", () => {
    render(<InWing />);

    const header = screen.getByRole("banner");
    expect(header.style.paddingTop).toBe(
      "calc(var(--bookshelf-header-py, 0.625rem) + env(safe-area-inset-top, 0px))",
    );
    expect(header.style.paddingBottom).toBe(
      "var(--bookshelf-header-py, 0.625rem)",
    );

    expect(screen.getByTestId("header-entrance-button")).toHaveClass(
      "touch-manipulation",
    );
    expect(screen.getByTestId("header-search-button")).toHaveClass(
      "touch-manipulation",
    );
    expect(screen.getByTestId("header-sync-drive-button")).toHaveClass(
      "touch-manipulation",
    );
    expect(screen.getByTestId("header-settings-button")).toHaveClass(
      "touch-manipulation",
    );
  });
});
