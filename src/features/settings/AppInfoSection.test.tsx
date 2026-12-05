import { composeStories } from "@storybook/react";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { APP_NAME, APP_VERSION } from "../../shared/constants/app";
import * as stories from "./AppInfoSection.stories";

const { Default } = composeStories(stories);

describe("AppInfoSection", () => {
  it("Defaultストーリーでアプリ情報カードの見出し・アプリ名・バージョンを表示すること (AC-ST-07, AC-ST-13)", () => {
    render(<Default />);

    const section = screen.getByTestId("app-info-section");
    expect(section).toHaveAttribute("aria-labelledby", "app-info-heading");

    const heading = screen.getByRole("heading", { level: 2 });
    expect(heading).toHaveAttribute("id", "app-info-heading");
    expect(heading).toHaveTextContent("アプリ情報");

    expect(section).toHaveTextContent(APP_NAME);
    expect(screen.getByTestId("settings-app-version")).toHaveTextContent(
      `v${APP_VERSION}`,
    );
  });
});
