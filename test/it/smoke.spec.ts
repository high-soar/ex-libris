import { expect, test } from "@playwright/test";
import { APP_VERSION } from "../../src/shared/constants/app";
import {
  buildSyntheticThreePageArchive,
  createFileDataTransfer,
  resetTestDatabase,
  trackPageErrors,
  waitForServicesReady,
} from "./helpers";

test.describe("SCN-01: 初期シェル起動・WebGL2環境・診断ログ・ローカルZIP導線検証", () => {
  test("初期シェルがゼロコンフィグで起動しWebGL2コンテキスト・空状態CTAからのfilechooser非対応拡張子警告・SCR-04経由の診断ログコピーが動作すること", async ({
    context,
    page,
  }) => {
    const pageErrors = trackPageErrors(page);
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.goto("/");
    await waitForServicesReady(page);
    await resetTestDatabase(page);

    await expect(page.getByTestId("app-root")).toHaveAttribute(
      "data-app-ready",
      "true",
    );
    await expect(page.getByTestId("app-version")).toHaveCount(0);
    await expect(page.getByTestId("bookshelf-empty")).toBeVisible();
    await expect(page.getByTestId("bookshelf-empty")).toHaveAttribute(
      "data-drag-active",
      "false",
    );
    await expect(page.getByTestId("recent-local-history-section")).toHaveCount(
      0,
    );
    await expect(page.getByTestId("header-entrance-button")).toHaveCount(0);
    await expect(page.getByTestId("header-open-local-zip-button")).toHaveCount(
      0,
    );
    await expect(page.getByTestId("copy-diagnostics-button")).toHaveCount(0);
    await expect(page.getByTestId("header-search-button")).toBeVisible();
    await expect(page.getByTestId("header-sync-drive-button")).toBeVisible();
    await expect(page.getByTestId("header-settings-button")).toBeVisible();
    await expect(page.getByTestId("open-local-zip-button")).toBeVisible();

    const setupBanner = page.getByTestId("drive-setup-banner");
    await expect(setupBanner).toBeVisible();
    await expect(setupBanner).toHaveAttribute(
      "data-banner-kind",
      "unauthenticated",
    );
    await expect(page.getByTestId("drive-setup-banner-cta")).toBeVisible();

    const hasWebGL2 = await page.evaluate(() => {
      const canvas = document.createElement("canvas");
      return canvas.getContext("webgl2") !== null;
    });
    expect(hasWebGL2).toBe(true);

    const [cardFileChooser] = await Promise.all([
      page.waitForEvent("filechooser"),
      page.getByTestId("open-local-zip-button").click(),
    ]);
    await cardFileChooser.setFiles({
      name: "unsupported.pdf",
      mimeType: "application/pdf",
      buffer: Buffer.from("%PDF-1.4\n"),
    });

    await expect(page).toHaveURL(/\/$/);
    const errorAlert = page.getByTestId("local-zip-error");
    await expect(errorAlert).toBeVisible();
    await expect(errorAlert).toHaveAttribute("role", "alert");
    await expect(errorAlert).toContainText(
      "対応形式は .zip または .cbz ファイルのみです",
    );

    await page.getByTestId("header-settings-button").click();
    await expect(page).toHaveURL(/\/settings$/);
    await expect(
      page.getByTestId("app-info-section").getByTestId("settings-app-version"),
    ).toHaveText(`v${APP_VERSION}`);
    await expect
      .poll(async () => {
        await page.getByTestId("settings-copy-diagnostics-button").click();
        return page.evaluate(() => navigator.clipboard.readText());
      })
      .toContain("[INFO] [storage] Storage initialized (db=v5, persisted=");
    await expect
      .poll(async () => page.evaluate(() => navigator.clipboard.readText()))
      .toContain("[WARN] [bookshelf] Unsupported archive extension");
    const updatedClipboardText = await page.evaluate(() =>
      navigator.clipboard.readText(),
    );
    expect(updatedClipboardText).toContain("# ExLibris Diagnostic Report");
    expect(updatedClipboardText).toContain(
      "[INFO] [app] ExLibris shell initialized",
    );
    expect(updatedClipboardText).toContain(
      "[INFO] [storage] Storage initialized (db=v5, persisted=",
    );
    expect(updatedClipboardText).toContain(
      "[WARN] [bookshelf] Unsupported archive extension",
    );
    expect(updatedClipboardText).toContain("unsupported.pdf");

    expect(pageErrors).toEqual([]);
  });

  test("メインカードCTA押下からのfilechooserで有効.zip選択時に/read/localへ遷移(TR-02a)すること (AC-BS-01, AC-BS-04)", async ({
    page,
  }) => {
    const pageErrors = trackPageErrors(page);
    await page.goto("/");
    await waitForServicesReady(page);
    await resetTestDatabase(page);

    const [cardFileChooser] = await Promise.all([
      page.waitForEvent("filechooser"),
      page.getByTestId("open-local-zip-button").click(),
    ]);
    await cardFileChooser.setFiles({
      name: "cta-sample.zip",
      mimeType: "application/zip",
      buffer: Buffer.from(buildSyntheticThreePageArchive()),
    });

    await expect(page).toHaveURL(/\/read\/local$/);
    const canvas = page.getByTestId("reader-canvas");
    await expect(canvas).toHaveAttribute("data-webgl-status", "ready");
    await expect(canvas).toHaveAttribute("data-rendered-page", "0");
    await expect(page.getByTestId("reader-loading")).toBeHidden();

    expect(pageErrors).toEqual([]);
  });

  test("メインドロップゾーンへのdragoverハイライト・非対応.txtドロップ警告・有効.cbzドロップ起動(TR-02a)が動作すること (AC-BS-02, AC-BS-03, AC-BS-04)", async ({
    page,
  }) => {
    const pageErrors = trackPageErrors(page);
    await page.goto("/");
    await waitForServicesReady(page);
    await resetTestDatabase(page);

    const mainDropZone = page.locator("main");
    const emptyCard = page.getByTestId("bookshelf-empty");
    await expect(emptyCard).toHaveAttribute("data-drag-active", "false");

    const unsupportedTransfer = await createFileDataTransfer(page, {
      name: "unsupported.txt",
      mimeType: "text/plain",
      bytes: new TextEncoder().encode("not a comic archive"),
    });
    await mainDropZone.dispatchEvent("dragover", {
      dataTransfer: unsupportedTransfer,
    });
    await expect(emptyCard).toHaveAttribute("data-drag-active", "true");

    await mainDropZone.dispatchEvent("drop", {
      dataTransfer: unsupportedTransfer,
    });
    await unsupportedTransfer.dispose();

    await expect(emptyCard).toHaveAttribute("data-drag-active", "false");
    await expect(page).toHaveURL(/\/$/);
    const errorAlert = page.getByTestId("local-zip-error");
    await expect(errorAlert).toBeVisible();
    await expect(errorAlert).toHaveAttribute("role", "alert");
    await expect(errorAlert).toContainText(
      "対応形式は .zip または .cbz ファイルのみです",
    );

    const validTransfer = await createFileDataTransfer(page, {
      name: "dropped-comic.cbz",
      mimeType: "application/x-cbz",
      bytes: buildSyntheticThreePageArchive(),
    });
    await mainDropZone.dispatchEvent("dragover", {
      dataTransfer: validTransfer,
    });
    await expect(emptyCard).toHaveAttribute("data-drag-active", "true");

    await mainDropZone.dispatchEvent("drop", {
      dataTransfer: validTransfer,
    });
    await validTransfer.dispose();

    await expect(page).toHaveURL(/\/read\/local$/);
    const canvas = page.getByTestId("reader-canvas");
    await expect(canvas).toHaveAttribute("data-webgl-status", "ready");
    await expect(canvas).toHaveAttribute("data-rendered-page", "0");
    await expect(page.getByTestId("reader-loading")).toBeHidden();

    expect(pageErrors).toEqual([]);
  });

  test("未知パス(/unknown-route)へ直接アクセスしても例外なくSCR-01へ安全フォールバックすること", async ({
    page,
  }) => {
    const pageErrors = trackPageErrors(page);
    await page.goto("/unknown-route");
    await waitForServicesReady(page);
    await resetTestDatabase(page);

    await expect(page.getByTestId("app-root")).toHaveAttribute(
      "data-app-ready",
      "true",
    );
    await expect(page.getByTestId("bookshelf-empty")).toBeVisible();
    await expect(page.getByTestId("reader-page")).toHaveCount(0);
    await expect(page.getByTestId("reader-error-view")).toHaveCount(0);

    expect(pageErrors).toEqual([]);
  });

  test(`375×667でBookshelfHeaderが1行非折り返し・app-version不在であり、SCR-04最下部app-info-sectionにv${APP_VERSION}が表示されること (AC-BS-05, AC-ST-13)`, async ({
    page,
  }) => {
    const pageErrors = trackPageErrors(page);
    await page.setViewportSize({ width: 375, height: 667 });
    await page.goto("/");
    await waitForServicesReady(page);
    await resetTestDatabase(page);

    await expect(page.getByTestId("app-version")).toHaveCount(0);

    const header = page.locator("header.bookshelf-header");
    const headerTitle = header.locator("h1");
    const settingsButton = page.getByTestId("header-settings-button");
    await expect(header).toBeVisible();
    await expect(headerTitle).toBeVisible();
    await expect(settingsButton).toBeVisible();

    const headerBox = await header.boundingBox();
    const titleBox = await headerTitle.boundingBox();
    const settingsBox = await settingsButton.boundingBox();
    expect(headerBox).not.toBeNull();
    expect(titleBox).not.toBeNull();
    expect(settingsBox).not.toBeNull();
    if (headerBox && titleBox && settingsBox) {
      expect(headerBox.height).toBeLessThanOrEqual(64);
      const titleCenterY = titleBox.y + titleBox.height / 2;
      const settingsCenterY = settingsBox.y + settingsBox.height / 2;
      expect(Math.abs(titleCenterY - settingsCenterY)).toBeLessThanOrEqual(12);
    }

    await settingsButton.click();
    await expect(page).toHaveURL(/\/settings$/);
    await expect(
      page.getByTestId("app-info-section").getByTestId("settings-app-version"),
    ).toHaveText(`v${APP_VERSION}`);

    expect(pageErrors).toEqual([]);
  });
});
