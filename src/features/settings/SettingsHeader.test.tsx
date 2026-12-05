import { composeStories } from "@storybook/react";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { SettingsHeader } from "./SettingsHeader";
import * as stories from "./SettingsHeader.stories";

const { Default, BackBlocked } = composeStories(stories);

describe("SettingsHeader", () => {
  it("Defaultストーリーでセーフエリア対応1行ヘッダー・戻るボタン・1行省略見出しを表示しバージョンバッジを非表示にすること (AC-ST-01, AC-ST-06, AC-ST-13)", async () => {
    const user = userEvent.setup();
    const onBack = vi.fn();

    render(<Default onBack={onBack} />);

    const header = screen.getByRole("banner");
    expect(header).toHaveClass(
      "flex",
      "items-center",
      "gap-3",
      "border-b",
      "border-slate-800",
      "bg-slate-900/90",
      "px-4",
      "py-2.5",
      "sm:px-6",
    );
    expect(header).toHaveStyle({
      paddingTop: "calc(0.625rem + env(safe-area-inset-top, 0px))",
    });
    expect(header.style.paddingTop).toContain("safe-area-inset-top");

    const backButton = screen.getByTestId("settings-back-button");
    expect(backButton).toHaveTextContent("本棚へ戻る");
    expect(backButton).toBeEnabled();
    expect(backButton).toHaveClass("shrink-0", "touch-manipulation");

    const heading = screen.getByRole("heading", { level: 1 });
    expect(heading).toHaveTextContent("ストレージ連携・設定");
    expect(heading).toHaveClass("min-w-0", "truncate");
    expect(screen.queryByTestId("settings-app-version")).toBeNull();

    await user.click(backButton);
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it("BackBlockedストーリーでは戻るボタンが非活性となり押下してもonBackが呼ばれないこと (AC-ST-06)", async () => {
    const user = userEvent.setup();
    const onBack = vi.fn();

    render(<BackBlocked onBack={onBack} />);

    const backButton = screen.getByTestId("settings-back-button");
    expect(backButton).toBeDisabled();

    await user.click(backButton);
    expect(onBack).not.toHaveBeenCalled();
  });

  it("isBackBlocked省略時はデフォルトfalseとして戻るボタンが有効であること (AC-ST-06)", () => {
    render(<SettingsHeader onBack={vi.fn()} />);

    expect(screen.getByTestId("settings-back-button")).toBeEnabled();
  });
});
