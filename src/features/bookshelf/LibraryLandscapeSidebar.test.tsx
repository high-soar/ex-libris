import { composeStories } from "@storybook/react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createRef } from "react";
import { describe, expect, it, vi } from "vitest";
import { APP_NAME } from "../../shared/constants/app";
import { SECRET_LONG_PRESS_MS } from "./BookshelfHeader";
import { LibraryLandscapeSidebar } from "./LibraryLandscapeSidebar";
import * as stories from "./LibraryLandscapeSidebar.stories";

const { L1Default, L2Dive, SecretModeVisible, FilterActiveAndSyncing } =
  composeStories(stories);

function dispatchPointer(
  target: HTMLElement,
  type: "pointerdown" | "pointermove" | "pointerleave",
  clientX: number,
  clientY: number,
  pointerType: "mouse" | "touch" = "mouse",
): void {
  const domEventType = type === "pointerleave" ? "pointerout" : type;
  const event = new MouseEvent(domEventType, {
    bubbles: true,
    cancelable: true,
    clientX,
    clientY,
  });
  Object.defineProperty(event, "pointerType", { value: pointerType });
  fireEvent(target, event);
}

describe("LibraryLandscapeSidebar", () => {
  it("L1Defaultストーリーで左固定幅・セーフエリア余白・上部ブランド/エントランス/3アイコン・館名・縦型書架クイックリストを描画すること (AC-BS-37)", async () => {
    const user = userEvent.setup();
    const onReturnToEntrance = vi.fn();
    const onOpenSearch = vi.fn();
    const onSyncDrive = vi.fn();
    const onOpenSettings = vi.fn();
    const onSelectStack = vi.fn();
    const searchButtonRef = createRef<HTMLButtonElement>();

    render(
      <L1Default
        searchButtonRef={searchButtonRef}
        onReturnToEntrance={onReturnToEntrance}
        onOpenSearch={onOpenSearch}
        onSyncDrive={onSyncDrive}
        onOpenSettings={onOpenSettings}
        onSelectStack={onSelectStack}
      />,
    );

    const sidebar = screen.getByTestId("library-landscape-sidebar");
    expect(sidebar).toHaveAttribute("aria-label", "書庫サイドバー");
    expect(sidebar).toHaveStyle({
      width: "calc(152px + env(safe-area-inset-left, 0px))",
      paddingLeft: "env(safe-area-inset-left, 0px)",
      paddingTop: "env(safe-area-inset-top, 0px)",
      paddingBottom: "env(safe-area-inset-bottom, 0px)",
    });
    expect(sidebar.style.width).toContain("152px");
    expect(sidebar.style.width).toContain("safe-area-inset-left");

    expect(screen.getByTestId("header-brand-trigger")).toHaveTextContent(
      APP_NAME,
    );
    expect(screen.queryByTestId("secret-mode-banner")).toBeNull();

    const entranceButton = screen.getByTestId("header-entrance-button");
    expect(entranceButton).toHaveAttribute("aria-label", "エントランスへ戻る");
    expect(entranceButton).toHaveAttribute("title", "エントランス");
    await user.click(entranceButton);
    expect(onReturnToEntrance).toHaveBeenCalledTimes(1);

    const searchButton = screen.getByTestId("header-search-button");
    expect(searchButtonRef.current).toBe(searchButton);
    expect(searchButton).toHaveAttribute("aria-label", "蔵書を検索");
    expect(searchButton).toHaveAttribute("title", "検索");
    expect(searchButton).toBeEnabled();
    expect(screen.queryByTestId("header-search-active-indicator")).toBeNull();
    await user.click(searchButton);
    expect(onOpenSearch).toHaveBeenCalledTimes(1);

    const syncButton = screen.getByTestId("header-sync-drive-button");
    expect(syncButton).toHaveAttribute("aria-label", "Google Drive と同期");
    expect(syncButton).toHaveAttribute("title", "同期");
    expect(syncButton).toBeEnabled();
    expect(screen.queryByTestId("header-sync-spinner")).toBeNull();
    await user.click(syncButton);
    expect(onSyncDrive).toHaveBeenCalledTimes(1);

    const settingsButton = screen.getByTestId("header-settings-button");
    expect(settingsButton).toHaveAttribute("aria-label", "設定を開く");
    expect(settingsButton).toHaveAttribute("title", "設定");
    await user.click(settingsButton);
    expect(onOpenSettings).toHaveBeenCalledTimes(1);

    expect(
      screen.getByTestId("landscape-sidebar-wing-label"),
    ).toHaveTextContent("🏛️ 少年漫画館");
    expect(screen.queryByTestId("breadcrumb-wing-root-button")).toBeNull();
    expect(screen.queryByTestId("landscape-sidebar-parent-l1")).toBeNull();
    expect(screen.queryByTestId("breadcrumb-up-level-button")).toBeNull();

    const rail = screen.getByTestId("library-quick-rail");
    expect(rail).toHaveAttribute("aria-label", "クイック書架レール");
    const items = screen.getAllByTestId("quick-rail-item");
    expect(items).toHaveLength(6);
    expect(items[0]).toHaveAttribute("data-stack-id", "reading-desk");
    expect(items[0]).toHaveAttribute("aria-current", "true");
    expect(items[1]).not.toHaveAttribute("aria-current");

    const badges = screen.getAllByTestId("quick-rail-item-badge");
    expect(badges[0]).toHaveTextContent("12");
    expect(badges[1]).toHaveTextContent("5棚");

    await user.click(items[2]!);
    expect(onSelectStack).toHaveBeenCalledWith("genre");
  });

  it("L2Diveストーリーで館ルート復帰ボタン・親L1名・↑上へボタンとL2一覧を表示しクリックで復帰コールバックを呼ぶこと (AC-BS-37)", async () => {
    const user = userEvent.setup();
    const onRiseToWingRoot = vi.fn();
    const onRiseToL1 = vi.fn();
    const onSelectStack = vi.fn();
    const upLevelButtonRef = createRef<HTMLButtonElement>();

    render(
      <L2Dive
        upLevelButtonRef={upLevelButtonRef}
        onRiseToWingRoot={onRiseToWingRoot}
        onRiseToL1={onRiseToL1}
        onSelectStack={onSelectStack}
      />,
    );

    expect(screen.queryByTestId("landscape-sidebar-wing-label")).toBeNull();

    const wingRootButton = screen.getByTestId("breadcrumb-wing-root-button");
    expect(wingRootButton).toHaveTextContent("🏛️ 少年漫画館");
    await user.click(wingRootButton);
    expect(onRiseToWingRoot).toHaveBeenCalledTimes(1);

    expect(screen.getByTestId("landscape-sidebar-parent-l1")).toHaveTextContent(
      "ジャンル書架",
    );

    const upButton = screen.getByTestId("breadcrumb-up-level-button");
    expect(upLevelButtonRef.current).toBe(upButton);
    expect(upButton).toHaveTextContent("↑ 上へ");
    await user.click(upButton);
    expect(onRiseToL1).toHaveBeenCalledTimes(1);

    const items = screen.getAllByTestId("quick-rail-item");
    expect(items).toHaveLength(4);
    expect(items[1]).toHaveAttribute("data-stack-id", "genre:SF");
    expect(items[1]).toHaveAttribute("aria-current", "true");

    await user.click(items[0]!);
    expect(onSelectStack).toHaveBeenCalledWith("genre:ファンタジー");
  });

  it("SecretModeVisibleストーリーでシークレット表示中バーを表示し隠すボタン押下でonHideSecretModeを呼ぶこと (AC-BS-37, AC-BS-39)", async () => {
    const user = userEvent.setup();
    const onHideSecretMode = vi.fn();

    render(<SecretModeVisible onHideSecretMode={onHideSecretMode} />);

    const banner = screen.getByTestId("secret-mode-banner");
    expect(banner).toHaveAttribute("role", "status");
    expect(banner).toHaveTextContent("🔒 シークレット");

    await user.click(screen.getByTestId("secret-mode-hide-button"));
    expect(onHideSecretMode).toHaveBeenCalledTimes(1);
  });

  it("FilterActiveAndSyncingストーリーでフィルタ適用インジケータと同期中スピナー・非活性制御を行うこと (AC-BS-37)", () => {
    render(<FilterActiveAndSyncing />);

    const searchButton = screen.getByTestId("header-search-button");
    expect(searchButton).toHaveClass("border-amber-400/70");
    expect(
      screen.getByTestId("header-search-active-indicator"),
    ).toBeInTheDocument();

    const syncButton = screen.getByTestId("header-sync-drive-button");
    expect(syncButton).toBeDisabled();
    expect(syncButton).toHaveAttribute("aria-label", "同期中...");
    expect(syncButton).toHaveAttribute("title", "同期中...");
    expect(screen.getByTestId("header-sync-spinner")).toBeInTheDocument();
  });

  it("任意Props省略時のデフォルト値（検索/同期非活性・館名フォールバック）とアクティブ項目変更時のscrollIntoView動作（smooth/auto・未定義安全スキップ）を検証すること (AC-BS-37)", () => {
    const scrollIntoViewMock = vi.fn();
    const originalScrollIntoView = HTMLElement.prototype.scrollIntoView;
    HTMLElement.prototype.scrollIntoView = scrollIntoViewMock;

    try {
      const items = [
        { id: "reading-desk", title: "閲覧デスク", badgeLabel: "10" },
        { id: "genre", title: "ジャンル書架", badgeLabel: "3棚" },
      ];
      const { rerender, unmount } = render(
        <LibraryLandscapeSidebar
          items={items}
          activeStackId="reading-desk"
          onReturnToEntrance={vi.fn()}
          onSelectStack={vi.fn()}
        />,
      );

      expect(screen.getByTestId("header-search-button")).toBeDisabled();
      expect(screen.getByTestId("header-sync-drive-button")).toBeDisabled();
      expect(
        screen.getByTestId("landscape-sidebar-wing-label"),
      ).toHaveTextContent("📚");
      expect(scrollIntoViewMock).toHaveBeenCalledWith({
        behavior: "smooth",
        block: "nearest",
        inline: "nearest",
      });

      scrollIntoViewMock.mockClear();
      rerender(
        <LibraryLandscapeSidebar
          items={items}
          activeStackId="genre"
          prefersReducedMotion={true}
          onReturnToEntrance={vi.fn()}
          onSelectStack={vi.fn()}
        />,
      );
      expect(scrollIntoViewMock).toHaveBeenCalledWith({
        behavior: "auto",
        block: "nearest",
        inline: "nearest",
      });

      // scrollIntoView 非実装環境および一致ID不在時もエラーにならないこと
      HTMLElement.prototype.scrollIntoView =
        undefined as unknown as typeof HTMLElement.prototype.scrollIntoView;
      rerender(
        <LibraryLandscapeSidebar
          items={items}
          activeStackId="unknown-id"
          onReturnToEntrance={vi.fn()}
          onSelectStack={vi.fn()}
        />,
      );
      unmount();
    } finally {
      HTMLElement.prototype.scrollIntoView = originalScrollIntoView;
    }
  });

  it("ブランド領域の800ms長押しステルス切替（20px以内移動・タッチ時pointerleave継続・contextmenu抑止・各種キャンセル・無効時無反応）がBookshelfHeaderと同等に動作すること (AC-BS-37, AC-BS-39)", () => {
    vi.useFakeTimers();
    try {
      const onToggleSecretMode = vi.fn();
      const { unmount: unmountEnabled } = render(
        <L1Default
          canToggleSecretMode={true}
          onToggleSecretMode={onToggleSecretMode}
        />,
      );

      const trigger = screen.getByTestId("header-brand-trigger");
      expect(trigger).toHaveClass("touch-none", "select-none");

      const contextMenuEvent = new MouseEvent("contextmenu", {
        bubbles: true,
        cancelable: true,
      });
      trigger.dispatchEvent(contextMenuEvent);
      expect(contextMenuEvent.defaultPrevented).toBe(true);

      dispatchPointer(trigger, "pointerdown", 20, 20, "touch");
      dispatchPointer(trigger, "pointermove", 40, 20, "touch");
      dispatchPointer(trigger, "pointerleave", 40, 50, "touch");
      act(() => {
        vi.advanceTimersByTime(SECRET_LONG_PRESS_MS - 1);
      });
      expect(onToggleSecretMode).not.toHaveBeenCalled();

      act(() => {
        vi.advanceTimersByTime(1);
      });
      expect(onToggleSecretMode).toHaveBeenCalledTimes(1);

      // 発火後の移動・pointerUpで二重発火しない
      dispatchPointer(trigger, "pointermove", 100, 100, "touch");
      fireEvent.pointerUp(trigger);
      expect(onToggleSecretMode).toHaveBeenCalledTimes(1);

      // 20px超移動でキャンセル
      dispatchPointer(trigger, "pointerdown", 10, 10);
      dispatchPointer(trigger, "pointermove", 31, 10);
      act(() => {
        vi.advanceTimersByTime(SECRET_LONG_PRESS_MS);
      });
      expect(onToggleSecretMode).toHaveBeenCalledTimes(1);

      // pointerUp / pointerCancel / マウス pointerLeave でキャンセル
      dispatchPointer(trigger, "pointerdown", 10, 10);
      fireEvent.pointerUp(trigger);
      dispatchPointer(trigger, "pointerdown", 10, 10);
      fireEvent.pointerCancel(trigger);
      dispatchPointer(trigger, "pointerdown", 10, 10, "mouse");
      dispatchPointer(trigger, "pointerleave", 10, 10, "mouse");
      act(() => {
        vi.advanceTimersByTime(SECRET_LONG_PRESS_MS);
      });
      expect(onToggleSecretMode).toHaveBeenCalledTimes(1);

      // アンマウント時キャンセル
      dispatchPointer(trigger, "pointerdown", 10, 10);
      unmountEnabled();
      act(() => {
        vi.advanceTimersByTime(SECRET_LONG_PRESS_MS);
      });
      expect(onToggleSecretMode).toHaveBeenCalledTimes(1);

      // canToggleSecretMode=false および onToggleSecretMode 未指定時は無反応
      const { unmount: unmountDisabled } = render(
        <L1Default
          canToggleSecretMode={false}
          onToggleSecretMode={onToggleSecretMode}
        />,
      );
      const disabledTrigger = screen.getByTestId("header-brand-trigger");
      const allowedContextMenu = new MouseEvent("contextmenu", {
        bubbles: true,
        cancelable: true,
      });
      disabledTrigger.dispatchEvent(allowedContextMenu);
      expect(allowedContextMenu.defaultPrevented).toBe(false);
      dispatchPointer(disabledTrigger, "pointerdown", 10, 10);
      act(() => {
        vi.advanceTimersByTime(SECRET_LONG_PRESS_MS + 100);
      });
      expect(onToggleSecretMode).toHaveBeenCalledTimes(1);
      unmountDisabled();

      render(
        <LibraryLandscapeSidebar
          items={[]}
          activeStackId=""
          canToggleSecretMode={true}
          onReturnToEntrance={vi.fn()}
          onSelectStack={vi.fn()}
        />,
      );
      dispatchPointer(
        screen.getByTestId("header-brand-trigger"),
        "pointerdown",
        10,
        10,
      );
      act(() => {
        vi.advanceTimersByTime(SECRET_LONG_PRESS_MS + 100);
      });
      expect(onToggleSecretMode).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });
});
