import { composeStories } from "@storybook/react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useRef, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { CoverBackupDeleteModal } from "./CoverBackupDeleteModal";
import * as stories from "./CoverBackupDeleteModal.stories";

const { Closed, Open, OpenEmptySummary, Deleting } = composeStories(stories);

describe("CoverBackupDeleteModal", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("ClosedストーリーおよびisOpen=falseではnullを返しモーダルを描画しないこと (AC-ST-27)", () => {
    const { unmount } = render(<Closed />);
    expect(screen.queryByTestId("cover-backup-delete-modal")).toBeNull();
    unmount();

    const { container } = render(
      <CoverBackupDeleteModal
        isOpen={false}
        syncedCoverCount={0}
        syncedTotalBytes={0}
        isDeleting={false}
        onConfirm={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    expect(container.firstChild).toBeNull();
  });

  it("Openストーリーで削除対象・保持対象・合算サマリ・自動バックアップOFFチェック(既定ON)を表示し、シークレット内訳を非表示にすること (AC-ST-27, AC-BS-38)", async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn();
    const onClose = vi.fn();

    render(<Open onConfirm={onConfirm} onClose={onClose} />);

    const dialog = screen.getByTestId("cover-backup-delete-modal");
    expect(dialog).toHaveAttribute("role", "dialog");
    expect(dialog).toHaveAttribute("aria-modal", "true");
    expect(dialog).toHaveAttribute(
      "aria-label",
      "クラウド上の表紙データを削除",
    );
    expect(dialog).toHaveClass(
      "max-h-[90dvh]",
      "overflow-y-auto",
      "overscroll-contain",
    );
    expect(dialog).toHaveTextContent("表紙差分パック");
    expect(dialog).toHaveTextContent("表紙マニフェスト");
    expect(dialog).toHaveTextContent("120 冊 / 8.0 MB");
    expect(dialog).toHaveTextContent("軽量メタバックアップ");
    expect(dialog).toHaveTextContent(".json.gz");
    expect(dialog).toHaveTextContent("端末ローカルの表紙サムネイルキャッシュ");
    expect(dialog).not.toHaveTextContent("b0");
    expect(dialog).not.toHaveTextContent("b1");
    expect(dialog).not.toHaveTextContent("シークレット");

    const checkbox = screen.getByTestId(
      "cover-backup-delete-disable-auto-checkbox",
    );
    expect(checkbox).toBeChecked();
    expect(checkbox).toBeEnabled();

    const confirmButton = screen.getByTestId(
      "confirm-delete-cover-backup-button",
    );
    const cancelButton = screen.getByTestId(
      "cancel-delete-cover-backup-button",
    );
    expect(confirmButton).toBeEnabled();
    expect(confirmButton).toHaveTextContent("クラウド表紙を削除する");
    expect(cancelButton).toBeEnabled();

    // 既定 ON のまま確定
    await user.click(confirmButton);
    expect(onConfirm).toHaveBeenLastCalledWith({ disableAutoUpload: true });

    // チェックを OFF にして確定
    await user.click(checkbox);
    expect(checkbox).not.toBeChecked();
    await user.click(confirmButton);
    expect(onConfirm).toHaveBeenLastCalledWith({ disableAutoUpload: false });

    // キャンセルおよびバックドロップで閉鎖
    await user.click(cancelButton);
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTestId("cover-backup-delete-backdrop"));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it("OpenEmptySummaryストーリーおよびサイズのみ非ゼロ時のサマリ表示分岐を検証すること (AC-ST-27)", () => {
    const { rerender } = render(<OpenEmptySummary />);
    const dialog = screen.getByTestId("cover-backup-delete-modal");
    expect(dialog).not.toHaveTextContent("現在の保存サマリ");

    rerender(
      <CoverBackupDeleteModal
        isOpen={true}
        syncedCoverCount={0}
        syncedTotalBytes={2048}
        isDeleting={false}
        onConfirm={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByTestId("cover-backup-delete-modal")).toHaveTextContent(
      "0 冊 / 2.0 KB",
    );
  });

  it("Deletingストーリーではチェックボックスと両ボタンをdisabledにし、バックドロップクリックによる閉鎖を抑止すること (AC-ST-06, AC-ST-27)", () => {
    const onConfirm = vi.fn();
    const onClose = vi.fn();

    render(<Deleting onConfirm={onConfirm} onClose={onClose} />);

    expect(
      screen.getByTestId("cover-backup-delete-disable-auto-checkbox"),
    ).toBeDisabled();
    expect(
      screen.getByTestId("cancel-delete-cover-backup-button"),
    ).toBeDisabled();
    const confirmButton = screen.getByTestId(
      "confirm-delete-cover-backup-button",
    );
    expect(confirmButton).toBeDisabled();
    expect(confirmButton).toHaveTextContent("削除中...");

    fireEvent.click(screen.getByTestId("cover-backup-delete-backdrop"));
    expect(onClose).not.toHaveBeenCalled();
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("モーダル再展開時に自動バックアップOFFチェックが既定ONへ初期化され、閉鎖時にfallbackFocusRefsへ安全にフォーカス復帰すること (AC-ST-27)", async () => {
    const user = userEvent.setup();

    function TestHost() {
      const [isOpen, setIsOpen] = useState(false);
      const triggerRef = useRef<HTMLButtonElement | null>(null);
      return (
        <div>
          <button
            ref={triggerRef}
            type="button"
            data-testid="delete-cover-trigger"
            onClick={() => setIsOpen(true)}
          >
            クラウド表紙データを削除
          </button>
          <CoverBackupDeleteModal
            isOpen={isOpen}
            syncedCoverCount={10}
            syncedTotalBytes={4096}
            isDeleting={false}
            fallbackFocusRefs={[triggerRef]}
            onConfirm={() => setIsOpen(false)}
            onClose={() => setIsOpen(false)}
          />
        </div>
      );
    }

    render(<TestHost />);

    const trigger = screen.getByTestId("delete-cover-trigger");
    trigger.focus();
    await user.click(trigger);

    const checkbox = screen.getByTestId(
      "cover-backup-delete-disable-auto-checkbox",
    );
    expect(checkbox).toBeChecked();
    await user.click(checkbox);
    expect(checkbox).not.toBeChecked();

    await user.click(screen.getByTestId("cancel-delete-cover-backup-button"));
    expect(screen.queryByTestId("cover-backup-delete-modal")).toBeNull();
    expect(document.activeElement).toBe(trigger);

    // 再度開くと既定 ON へ戻る
    await user.click(trigger);
    expect(
      screen.getByTestId("cover-backup-delete-disable-auto-checkbox"),
    ).toBeChecked();
  });
});
