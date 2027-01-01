import { composeStories } from "@storybook/react";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useRef, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  CloudBackupRestoreModal,
  type CloudBackupRestoreModalProps,
} from "./CloudBackupRestoreModal";
import * as stories from "./CloudBackupRestoreModal.stories";

const { Closed, OpenEmptyDb, OpenOverwriteWarning, Restoring } =
  composeStories(stories);

describe("CloudBackupRestoreModal", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("Closedストーリーでは何も描画しないこと (AC-ST-23)", () => {
    const { container } = render(<Closed />);
    expect(container.firstElementChild).toBeEmptyDOMElement();
    expect(
      screen.queryByTestId("cloud-backup-restore-modal"),
    ).not.toBeInTheDocument();
  });

  it("OpenEmptyDbストーリーで対象情報・全7件数・置換/保持対象・注意事項を表示し、シークレット有無を非表示にすること (AC-ST-23)", async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn();
    const onClose = vi.fn();

    render(<OpenEmptyDb onConfirm={onConfirm} onClose={onClose} />);

    const dialog = screen.getByTestId("cloud-backup-restore-modal");
    expect(dialog).toHaveAttribute("role", "dialog");
    expect(dialog).toHaveAttribute("aria-modal", "true");
    expect(dialog).toHaveTextContent("手動");
    expect(dialog).toHaveTextContent("2026/11/25 21:30");
    expect(dialog).toHaveTextContent("v0.7.0");
    expect(dialog).toHaveTextContent("48.0 KB");
    expect(dialog).toHaveTextContent("登録フォルダ 2 件");
    expect(dialog).toHaveTextContent("作品 12 件");
    expect(dialog).toHaveTextContent("巻 48 冊");
    expect(dialog).toHaveTextContent("進捗 36 件");
    expect(dialog).toHaveTextContent("棚 4 件");
    expect(dialog).toHaveTextContent("棚所属 15 件");
    expect(dialog).toHaveTextContent("しおり 7 件");
    expect(dialog).not.toHaveTextContent("includesSecretWings");
    expect(dialog).not.toHaveTextContent("シークレット館を含む");
    expect(dialog).not.toHaveTextContent("シークレット館を除外");
    expect(dialog).toHaveTextContent("ZIP 目次キャッシュ");
    expect(dialog).toHaveTextContent("ローカル一時 ZIP 履歴");
    expect(dialog).toHaveTextContent("Google Books API キー");
    expect(dialog).toHaveTextContent("クラウドバックアップ設定");
    expect(dialog).toHaveTextContent("Drive 同期カーソル");
    expect(dialog).toHaveTextContent("シークレット館表示 OFF");
    expect(dialog).toHaveTextContent("自動起動せず");
    expect(dialog).toHaveTextContent("クラウド表紙パックから段階復元を試行");
    expect(dialog).toHaveTextContent(
      "バックグラウンドで表紙の段階復元を自動開始",
    );

    expect(
      screen.queryByTestId("cloud-backup-restore-overwrite-warning"),
    ).not.toBeInTheDocument();

    await user.click(screen.getByTestId("confirm-restore-cloud-backup-button"));
    expect(onConfirm).toHaveBeenCalledTimes(1);

    await user.click(screen.getByTestId("cancel-restore-cloud-backup-button"));
    expect(onClose).toHaveBeenCalledTimes(1);

    await user.click(screen.getByTestId("cloud-backup-restore-backdrop"));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it("OpenOverwriteWarningストーリーで自動種別・MBサイズ・非空DB上書き警告と現在件数を表示すること (AC-ST-23)", () => {
    render(<OpenOverwriteWarning />);

    const dialog = screen.getByTestId("cloud-backup-restore-modal");
    expect(dialog).toHaveTextContent("自動");
    expect(dialog).toHaveTextContent("1.5 MB");

    const warning = screen.getByTestId(
      "cloud-backup-restore-overwrite-warning",
    );
    expect(warning).toHaveTextContent("登録フォルダ 2 件");
    expect(warning).toHaveTextContent("作品 10 件");
    expect(warning).toHaveTextContent("巻 32 冊");
  });

  it("現在DBがルートのみ・作品のみ・巻のみ存在する場合も上書き警告を表示すること (AC-ST-23)", () => {
    const baseProps: Pick<
      CloudBackupRestoreModalProps,
      "target" | "isRestoring" | "onConfirm" | "onClose"
    > = {
      target: {
        fileId: "bk-1",
        name: "bk.json.gz",
        kind: "manual",
        schemaVersion: 1,
        appVersion: "0.7.0",
        createdAt: Date.UTC(2026, 10, 25, 12, 30, 0),
        byteSize: 512,
        contentHash: "c".repeat(64),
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
      isRestoring: false,
      onConfirm: vi.fn(),
      onClose: vi.fn(),
    };

    const { rerender } = render(
      <CloudBackupRestoreModal
        {...baseProps}
        currentActiveRootCount={1}
        currentActiveSeriesCount={0}
        currentActiveVolumeCount={0}
      />,
    );
    expect(
      screen.getByTestId("cloud-backup-restore-overwrite-warning"),
    ).toBeInTheDocument();

    rerender(
      <CloudBackupRestoreModal
        {...baseProps}
        currentActiveRootCount={0}
        currentActiveSeriesCount={1}
        currentActiveVolumeCount={0}
      />,
    );
    expect(
      screen.getByTestId("cloud-backup-restore-overwrite-warning"),
    ).toBeInTheDocument();

    rerender(
      <CloudBackupRestoreModal
        {...baseProps}
        currentActiveRootCount={0}
        currentActiveSeriesCount={0}
        currentActiveVolumeCount={1}
      />,
    );
    expect(
      screen.getByTestId("cloud-backup-restore-overwrite-warning"),
    ).toBeInTheDocument();
  });

  it("Restoringストーリーでは両ボタンがdisabled・実行中ラベル表示となりバックドロップ押下で閉じないこと (AC-ST-06, AC-ST-23)", async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn();
    const onClose = vi.fn();

    render(<Restoring onConfirm={onConfirm} onClose={onClose} />);

    const cancelButton = screen.getByTestId(
      "cancel-restore-cloud-backup-button",
    );
    const confirmButton = screen.getByTestId(
      "confirm-restore-cloud-backup-button",
    );
    expect(cancelButton).toBeDisabled();
    expect(confirmButton).toBeDisabled();
    expect(confirmButton).toHaveTextContent("復元中...");

    await user.click(screen.getByTestId("cloud-backup-restore-backdrop"));
    expect(onClose).not.toHaveBeenCalled();
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it("モーダル閉鎖時にfallbackFocusRefsへ安全にフォーカス復帰すること (AC-ST-23)", async () => {
    const user = userEvent.setup();
    function Harness() {
      const [open, setOpen] = useState(false);
      const fallbackRef = useRef<HTMLButtonElement | null>(null);
      return (
        <div>
          <button
            ref={fallbackRef}
            type="button"
            data-testid="fallback-trigger"
            onClick={() => setOpen(true)}
          >
            一覧を更新
          </button>
          <CloudBackupRestoreModal
            target={
              open
                ? {
                    fileId: "bk-focus",
                    name: "bk.json.gz",
                    kind: "manual",
                    schemaVersion: 1,
                    appVersion: "0.7.0",
                    createdAt: Date.UTC(2026, 10, 25, 12, 30, 0),
                    byteSize: 1024,
                    contentHash: "d".repeat(64),
                    counts: {
                      roots: 1,
                      series: 1,
                      volumes: 1,
                      progress: 0,
                      collections: 0,
                      seriesCollections: 0,
                      bookmarks: 0,
                    },
                  }
                : null
            }
            currentActiveRootCount={0}
            currentActiveSeriesCount={0}
            currentActiveVolumeCount={0}
            isRestoring={false}
            fallbackFocusRefs={[fallbackRef]}
            onConfirm={() => setOpen(false)}
            onClose={() => setOpen(false)}
          />
        </div>
      );
    }

    render(<Harness />);
    await user.click(screen.getByTestId("fallback-trigger"));
    expect(
      screen.getByTestId("cloud-backup-restore-modal"),
    ).toBeInTheDocument();

    await user.click(screen.getByTestId("cancel-restore-cloud-backup-button"));
    expect(screen.getByTestId("fallback-trigger")).toHaveFocus();
  });
});
