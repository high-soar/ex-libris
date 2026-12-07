import { composeStories } from "@storybook/react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { APP_NAME } from "../../shared/constants/app";
import { BookshelfHeader, SECRET_LONG_PRESS_MS } from "./BookshelfHeader";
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

  it("ヘッダーが--bookshelf-header-py/px連動のセーフエリア上下左右余白を確保し全アクションボタンにtouch-manipulationクラスが付与されていること (AC-BS-05, AC-BS-07, AC-BS-08, AC-BS-14, AC-BS-37)", () => {
    render(<InWing />);

    const header = screen.getByRole("banner");
    expect(header.style.paddingTop).toBe(
      "calc(var(--bookshelf-header-py, 0.625rem) + env(safe-area-inset-top, 0px))",
    );
    expect(header.style.paddingBottom).toBe(
      "var(--bookshelf-header-py, 0.625rem)",
    );
    expect(header.style.paddingLeft).toBe(
      "calc(var(--bookshelf-header-px, 0.75rem) + env(safe-area-inset-left, 0px))",
    );
    expect(header.style.paddingRight).toBe(
      "calc(var(--bookshelf-header-px, 0.75rem) + env(safe-area-inset-right, 0px))",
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

  it("canToggleSecretMode=trueのとき左側ブランド領域の800ms長押し（20px以内移動・タッチ時pointerleave継続含む）でonToggleSecretModeを発火しcontextmenuとタッチ操作を抑止すること (AC-BS-39)", () => {
    vi.useFakeTimers();
    const dispatchPointer = (
      target: HTMLElement,
      type: "pointerdown" | "pointermove" | "pointerleave",
      clientX: number,
      clientY: number,
      pointerType: "mouse" | "touch" = "mouse",
    ) => {
      const domEventType = type === "pointerleave" ? "pointerout" : type;
      const event = new MouseEvent(domEventType, {
        bubbles: true,
        cancelable: true,
        clientX,
        clientY,
      });
      Object.defineProperty(event, "pointerType", { value: pointerType });
      fireEvent(target, event);
    };
    try {
      const onToggleSecretMode = vi.fn();
      render(
        <BookshelfHeader
          canToggleSecretMode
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
      // 20px以内の微移動（ちょうど20px）はキャンセルされない
      dispatchPointer(trigger, "pointermove", 40, 20, "touch");
      // タッチ時は狭幅ターゲットから指の腹が外れて pointerleave が発火してもキャンセルされない
      dispatchPointer(trigger, "pointerleave", 40, 50, "touch");
      act(() => {
        vi.advanceTimersByTime(SECRET_LONG_PRESS_MS - 1);
      });
      expect(onToggleSecretMode).not.toHaveBeenCalled();

      act(() => {
        vi.advanceTimersByTime(1);
      });
      expect(onToggleSecretMode).toHaveBeenCalledTimes(1);

      // 発火後のpointerMoveやpointerUpでエラーや二重発火が起きないこと
      dispatchPointer(trigger, "pointermove", 100, 100, "touch");
      fireEvent.pointerUp(trigger);
      expect(onToggleSecretMode).toHaveBeenCalledTimes(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("20px超移動・pointerUp・pointerCancel・マウス時pointerLeave・アンマウント時に長押しタイマーがキャンセルされ、無効時やコールバック未指定時は無反応であること (AC-BS-39)", () => {
    vi.useFakeTimers();
    const dispatchPointer = (
      target: HTMLElement,
      type: "pointerdown" | "pointermove" | "pointerleave",
      clientX: number,
      clientY: number,
      pointerType: "mouse" | "touch" = "mouse",
    ) => {
      const domEventType = type === "pointerleave" ? "pointerout" : type;
      const event = new MouseEvent(domEventType, {
        bubbles: true,
        cancelable: true,
        clientX,
        clientY,
      });
      Object.defineProperty(event, "pointerType", { value: pointerType });
      fireEvent(target, event);
    };
    try {
      const onToggleSecretMode = vi.fn();

      // 1. canToggleSecretMode=false（既定）時は無反応かつcontextmenu未抑止
      const { unmount: unmountDisabled } = render(
        <BookshelfHeader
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
      expect(onToggleSecretMode).not.toHaveBeenCalled();
      unmountDisabled();

      // 2. onToggleSecretMode未指定時も無反応
      const { unmount: unmountNoCallback } = render(
        <BookshelfHeader canToggleSecretMode />,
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
      unmountNoCallback();

      // 3. 各種キャンセル経路
      const { unmount } = render(
        <BookshelfHeader
          canToggleSecretMode
          onToggleSecretMode={onToggleSecretMode}
        />,
      );
      const trigger = screen.getByTestId("header-brand-trigger");

      // 20px超移動（21px）
      dispatchPointer(trigger, "pointerdown", 10, 10);
      dispatchPointer(trigger, "pointermove", 31, 10);
      act(() => {
        vi.advanceTimersByTime(SECRET_LONG_PRESS_MS);
      });
      expect(onToggleSecretMode).not.toHaveBeenCalled();

      // pointerUp
      dispatchPointer(trigger, "pointerdown", 10, 10);
      act(() => {
        vi.advanceTimersByTime(400);
      });
      fireEvent.pointerUp(trigger);
      act(() => {
        vi.advanceTimersByTime(SECRET_LONG_PRESS_MS);
      });
      expect(onToggleSecretMode).not.toHaveBeenCalled();

      // pointerCancel
      dispatchPointer(trigger, "pointerdown", 10, 10);
      fireEvent.pointerCancel(trigger);
      act(() => {
        vi.advanceTimersByTime(SECRET_LONG_PRESS_MS);
      });
      expect(onToggleSecretMode).not.toHaveBeenCalled();

      // マウス時 pointerLeave
      dispatchPointer(trigger, "pointerdown", 10, 10, "mouse");
      dispatchPointer(trigger, "pointerleave", 10, 10, "mouse");
      act(() => {
        vi.advanceTimersByTime(SECRET_LONG_PRESS_MS);
      });
      expect(onToggleSecretMode).not.toHaveBeenCalled();

      // アンマウント時
      dispatchPointer(trigger, "pointerdown", 10, 10);
      unmount();
      act(() => {
        vi.advanceTimersByTime(SECRET_LONG_PRESS_MS);
      });
      expect(onToggleSecretMode).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });
});
