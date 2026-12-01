import { composeStories } from "@storybook/react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { APP_NAME, APP_VERSION } from "../../shared/constants/app";
import { BookshelfHeader } from "./BookshelfHeader";
import * as stories from "./BookshelfHeader.stories";

const { Default, InWing, SearchFilterActive, SyncDisabled, Syncing } =
  composeStories(stories);

describe("BookshelfHeader", () => {
  it("Defaultストーリーで真鍮エンブレム・タイトル・バージョン・検索・同期・設定のみを表示しエントランスボタンと旧導線を非表示にすること (AC-BS-05, AC-BS-07, AC-BS-08, AC-BS-14)", () => {
    render(<Default />);

    expect(screen.getByRole("banner")).toHaveClass(
      "border-b",
      "border-slate-800/80",
      "bg-slate-950/90",
    );
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
      APP_NAME,
    );
    expect(screen.getByTestId("app-version")).toHaveTextContent(
      `v${APP_VERSION}`,
    );
    expect(screen.queryByTestId("header-entrance-button")).toBeNull();
    expect(screen.queryByTestId("header-open-local-zip-button")).toBeNull();
    expect(screen.queryByTestId("copy-diagnostics-button")).toBeNull();
    expect(screen.queryByTestId("copy-diagnostics-status")).toBeNull();

    const searchButton = screen.getByTestId("header-search-button");
    expect(searchButton).toHaveAttribute("aria-label", "蔵書を検索");
    expect(searchButton).toBeEnabled();
    expect(
      screen.queryByTestId("header-search-active-indicator"),
    ).not.toBeInTheDocument();

    const syncButton = screen.getByTestId("header-sync-drive-button");
    expect(syncButton).toHaveTextContent("同期");
    expect(syncButton).toBeEnabled();

    expect(screen.getByTestId("header-settings-button")).toHaveTextContent(
      "設定",
    );
  });

  it("InWingストーリーで⌂エントランスボタンを表示し押下でonReturnToEntranceが呼ばれること (AC-BS-05, AC-BS-24)", async () => {
    const user = userEvent.setup();
    const onReturnToEntrance = vi.fn();

    render(<InWing onReturnToEntrance={onReturnToEntrance} />);

    const entranceButton = screen.getByTestId("header-entrance-button");
    expect(entranceButton).toHaveTextContent("エントランス");
    expect(entranceButton).toHaveClass("touch-manipulation");

    await user.click(entranceButton);
    expect(onReturnToEntrance).toHaveBeenCalledTimes(1);
  });

  it("SearchFilterActiveストーリーでフィルタ適用中の視覚強調とインジケータドットを表示すること (AC-BS-14, AC-BS-15)", () => {
    render(<SearchFilterActive />);
    const searchButton = screen.getByTestId("header-search-button");
    expect(searchButton).toBeEnabled();
    expect(searchButton).toHaveClass("border-amber-400/70");
    expect(
      screen.getByTestId("header-search-active-indicator"),
    ).toBeInTheDocument();
  });

  it("SyncDisabledおよびSyncingストーリーで同期・検索ボタンの活性制御とスピナー表示を行うこと (AC-BS-08, AC-BS-14)", () => {
    const { unmount } = render(<SyncDisabled />);
    const disabledButton = screen.getByTestId("header-sync-drive-button");
    expect(disabledButton).toBeDisabled();
    expect(disabledButton).toHaveTextContent("同期");
    expect(screen.queryByTestId("header-sync-spinner")).toBeNull();
    expect(screen.getByTestId("header-search-button")).toBeDisabled();
    unmount();

    render(<Syncing />);
    const syncingButton = screen.getByTestId("header-sync-drive-button");
    expect(syncingButton).toBeDisabled();
    expect(syncingButton).toHaveTextContent("同期中...");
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

  it("ヘッダーがセーフエリア上余白を確保し全アクションボタンにtouch-manipulationクラスが付与されていること (AC-BS-05, AC-BS-07, AC-BS-08, AC-BS-14)", () => {
    render(<InWing />);

    const header = screen.getByRole("banner");
    expect(header).toHaveStyle({
      paddingTop: "calc(1rem + env(safe-area-inset-top, 0px))",
    });
    expect(header.style.paddingTop).toContain("safe-area-inset-top");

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
