import { composeStories } from "@storybook/react";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import * as stories from "./CloudBackupRecoveryBanner.stories";

const { Hidden, WithLatestBackup, WithoutLatestDetail } =
  composeStories(stories);

describe("CloudBackupRecoveryBanner", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("Hiddenストーリーでは何も描画しないこと (AC-BS-43)", () => {
    const { container } = render(<Hidden />);
    expect(container.firstElementChild).toBeEmptyDOMElement();
    expect(
      screen.queryByTestId("cloud-backup-recovery-banner"),
    ).not.toBeInTheDocument();
  });

  it("WithLatestBackupストーリーで非機密サマリ・CTAを表示し押下コールバックを呼ぶこと (AC-BS-43)", async () => {
    const user = userEvent.setup();
    const onOpenRestore = vi.fn();
    const onDismiss = vi.fn();

    render(
      <WithLatestBackup onOpenRestore={onOpenRestore} onDismiss={onDismiss} />,
    );

    const banner = screen.getByTestId("cloud-backup-recovery-banner");
    expect(banner).toHaveTextContent("appDataFolder");
    expect(banner).toHaveTextContent("3 件");
    expect(banner).toHaveTextContent("2026/11/25 21:30");
    expect(banner).toHaveTextContent("手動");
    expect(banner).toHaveTextContent("48.0 KB");
    expect(banner).toHaveTextContent("作品 12 件");
    expect(banner).toHaveTextContent("巻 48 冊");
    expect(banner).not.toHaveTextContent("シークレット");
    expect(banner).not.toHaveTextContent("includesSecretWings");

    await user.click(
      screen.getByTestId("cloud-backup-recovery-restore-button"),
    );
    expect(onOpenRestore).toHaveBeenCalledTimes(1);

    await user.click(
      screen.getByTestId("cloud-backup-recovery-dismiss-button"),
    );
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it("WithoutLatestDetailストーリーで最新メタデータ不在時も件数案内と両ボタンを表示すること (AC-BS-43)", () => {
    render(<WithoutLatestDetail />);

    const banner = screen.getByTestId("cloud-backup-recovery-banner");
    expect(banner).toHaveTextContent("1 件");
    expect(banner).toHaveTextContent("appDataFolder");
    expect(
      screen.getByTestId("cloud-backup-recovery-restore-button"),
    ).toBeEnabled();
    expect(
      screen.getByTestId("cloud-backup-recovery-dismiss-button"),
    ).toBeEnabled();
  });

  it("最新バックアップが自動種別の場合に自動と表示すること (AC-BS-43)", () => {
    render(
      <WithLatestBackup
        latestBackup={{
          fileId: "bk-auto",
          name: "auto.json.gz",
          kind: "auto",
          schemaVersion: 1,
          appVersion: "0.7.0",
          createdAt: Date.UTC(2026, 10, 25, 12, 30, 0),
          byteSize: 2048,
          contentHash: "b".repeat(64),
          counts: {
            roots: 1,
            series: 3,
            volumes: 9,
            progress: 2,
            collections: 0,
            seriesCollections: 0,
            bookmarks: 0,
          },
        }}
      />,
    );
    expect(
      screen.getByTestId("cloud-backup-recovery-banner"),
    ).toHaveTextContent("自動");
  });
});
