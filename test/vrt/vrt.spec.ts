import { expect, test } from "@playwright/test";
import fs from "node:fs";
import path from "node:path";

interface StoryEntry {
  id: string;
  title: string;
  name: string;
  type?: string;
  tags?: string[];
}

interface StorybookIndex {
  entries?: Record<string, StoryEntry>;
  stories?: Record<string, StoryEntry>;
}

const indexPath = path.resolve(process.cwd(), "storybook-static/index.json");
const indexData: StorybookIndex = fs.existsSync(indexPath)
  ? (JSON.parse(fs.readFileSync(indexPath, "utf-8")) as StorybookIndex)
  : { entries: {} };

const rawEntries = indexData.entries ?? indexData.stories ?? {};
const stories = Object.values(rawEntries).filter(
  (entry) => entry.type !== "docs" && !entry.tags?.includes("skip-vrt"),
);

const VIEWPORT_MOBILE_PORTRAIT = {
  name: "375px",
  width: 375,
  height: 667,
} as const;
const VIEWPORT_TABLET_PORTRAIT = {
  name: "768px",
  width: 768,
  height: 1024,
} as const;
const VIEWPORT_TABLET_LANDSCAPE = {
  name: "1280px",
  width: 1280,
  height: 800,
} as const;

type VrtViewport =
  | typeof VIEWPORT_MOBILE_PORTRAIT
  | typeof VIEWPORT_TABLET_PORTRAIT
  | typeof VIEWPORT_TABLET_LANDSCAPE;

function getViewportsForStory(
  story: StoryEntry,
): readonly [VrtViewport, VrtViewport] {
  if (story.title.startsWith("Reader/") || story.title.startsWith("WebGL/")) {
    return [VIEWPORT_TABLET_LANDSCAPE, VIEWPORT_MOBILE_PORTRAIT];
  }
  return [VIEWPORT_TABLET_PORTRAIT, VIEWPORT_MOBILE_PORTRAIT];
}

test.describe("Storybook VRT (2-Pattern: 768px/1280px & 375px)", () => {
  test("Storybook index にストーリーが存在すること（0件空振り防止）", () => {
    expect(stories.length).toBeGreaterThan(0);
  });

  test("VRT スナップショットディレクトリに孤児ファイルが存在しないこと（1対1対応の保証）", () => {
    const snapshotsDir = path.resolve(process.cwd(), "test/vrt/snapshots");
    if (!fs.existsSync(snapshotsDir)) return;
    const actualFiles = fs
      .readdirSync(snapshotsDir)
      .filter((file) => file.endsWith(".png"));
    const expectedFiles = new Set<string>();
    for (const story of stories) {
      for (const viewport of getViewportsForStory(story)) {
        expectedFiles.add(`${story.id}-${viewport.name}.png`);
      }
    }
    const orphanedFiles = actualFiles.filter(
      (file) => !expectedFiles.has(file),
    );
    expect(
      orphanedFiles,
      `Orphaned VRT snapshots found: ${orphanedFiles.join(", ")}`,
    ).toEqual([]);
  });

  for (const story of stories) {
    for (const viewport of getViewportsForStory(story)) {
      test(`${story.id} [${viewport.name}]`, async ({ page }) => {
        await page.setViewportSize({
          width: viewport.width,
          height: viewport.height,
        });

        await page.goto(
          `/iframe.html?id=${encodeURIComponent(story.id)}&viewMode=story`,
          { waitUntil: "networkidle" },
        );

        const root = page.locator("#storybook-root");
        await expect(root).toBeVisible();

        await page.evaluate(() => document.fonts.ready);
        await root.locator(":scope > *").first().waitFor({ state: "visible" });

        await expect(page).toHaveScreenshot(
          `${story.id}-${viewport.name}.png`,
          {
            maxDiffPixelRatio: 0.001,
            animations: "disabled",
            timeout: 15_000,
          },
        );
      });
    }
  }
});
