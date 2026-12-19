import { composeStories } from "@storybook/react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useRef, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { StorageCacheClearModal } from "./StorageCacheClearModal";
import * as stories from "./StorageCacheClearModal.stories";

const { Open, Clearing, Closed } = composeStories(stories);

describe("StorageCacheClearModal", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("ClosedストーリーおよびisOpen=falseではnullを返しモーダルを描画しないこと", () => {
    const { unmount } = render(<Closed />);
    expect(screen.queryByTestId("storage-cache-clear-modal")).toBeNull();
    unmount();

    const { container } = render(
      <StorageCacheClearModal
        isOpen={false}
        cachedCoverCount={0}
        zipIndexCacheCount={0}
        isClearing={false}
        onConfirm={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    expect(container.firstChild).toBeNull();
  });

  it("Openストーリーで削除対象・保持対象を明記し、確定・キャンセル・バックドロップクリックのコールバックを呼び出すこと (AC-ST-18)", async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn();
    const onClose = vi.fn();

    render(<Open onConfirm={onConfirm} onClose={onClose} />);

    const dialog = screen.getByTestId("storage-cache-clear-modal");
    expect(dialog).toHaveAttribute("role", "dialog");
    expect(dialog).toHaveAttribute("aria-modal", "true");
    expect(dialog).toHaveClass(
      "max-h-[90dvh]",
      "overflow-y-auto",
      "overscroll-contain",
    );
    expect(dialog).toHaveTextContent("表紙サムネイルキャッシュ");
    expect(dialog).toHaveTextContent("840 冊");
    expect(dialog).toHaveTextContent("ZIP 目次キャッシュ");
    expect(dialog).toHaveTextContent("95 件");
    expect(dialog).toHaveTextContent("登録フォルダ");
    expect(dialog).toHaveTextContent("蔵書");
    expect(dialog).toHaveTextContent("読書進捗");
    expect(dialog).toHaveTextContent("コレクション");
    expect(dialog).toHaveTextContent("しおり");
    expect(dialog).toHaveTextContent("リーダー設定");

    const cancelButton = screen.getByTestId(
      "cancel-clear-storage-cache-button",
    );
    const confirmButton = screen.getByTestId(
      "confirm-clear-storage-cache-button",
    );
    expect(cancelButton).toBeEnabled();
    expect(confirmButton).toBeEnabled();

    await user.click(cancelButton);
    expect(onClose).toHaveBeenCalledTimes(1);

    await user.click(confirmButton);
    expect(onConfirm).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByTestId("storage-cache-clear-backdrop"));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it("Clearingストーリーでは両ボタンをdisabledにし、バックドロップクリックによる閉鎖を抑止すること (AC-ST-06, AC-ST-18)", () => {
    const onConfirm = vi.fn();
    const onClose = vi.fn();

    render(<Clearing onConfirm={onConfirm} onClose={onClose} />);

    const cancelButton = screen.getByTestId(
      "cancel-clear-storage-cache-button",
    );
    const confirmButton = screen.getByTestId(
      "confirm-clear-storage-cache-button",
    );
    expect(cancelButton).toBeDisabled();
    expect(confirmButton).toBeDisabled();
    expect(confirmButton).toHaveTextContent("クリア中...");

    fireEvent.click(screen.getByTestId("storage-cache-clear-backdrop"));
    expect(onClose).not.toHaveBeenCalled();
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("キャッシュクリア後に起動ボタンがdisabledになってもfallbackFocusRefs経由で安全にフォーカス復帰すること (AC-ST-18)", async () => {
    const user = userEvent.setup();

    function TestHost() {
      const [isOpen, setIsOpen] = useState(false);
      const [hasCache, setHasCache] = useState(true);
      const clearButtonRef = useRef<HTMLButtonElement | null>(null);
      const refreshButtonRef = useRef<HTMLButtonElement | null>(null);

      return (
        <div>
          <button
            ref={refreshButtonRef}
            type="button"
            data-testid="host-refresh-button"
          >
            状態を更新
          </button>
          <button
            ref={clearButtonRef}
            type="button"
            data-testid="host-clear-button"
            disabled={!hasCache}
            onClick={() => setIsOpen(true)}
          >
            キャッシュをクリア
          </button>
          <StorageCacheClearModal
            isOpen={isOpen}
            cachedCoverCount={hasCache ? 5 : 0}
            zipIndexCacheCount={0}
            isClearing={false}
            fallbackFocusRefs={[clearButtonRef, refreshButtonRef]}
            onConfirm={() => {
              setHasCache(false);
              setIsOpen(false);
            }}
            onClose={() => setIsOpen(false)}
          />
        </div>
      );
    }

    render(<TestHost />);

    const clearTrigger = screen.getByTestId("host-clear-button");
    const refreshTrigger = screen.getByTestId("host-refresh-button");
    clearTrigger.focus();
    await user.click(clearTrigger);

    expect(screen.getByTestId("storage-cache-clear-modal")).toBeInTheDocument();

    await user.click(screen.getByTestId("confirm-clear-storage-cache-button"));

    expect(screen.queryByTestId("storage-cache-clear-modal")).toBeNull();
    expect(clearTrigger).toBeDisabled();
    expect(document.activeElement).toBe(refreshTrigger);
  });
});
