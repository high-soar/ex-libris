import { expect, test, type Locator, type Page } from "@playwright/test";
import {
  buildFramedMixedSpreadAndSplitArchive,
  buildFramedPortraitArchive,
  enterWingFromEntrance,
  openDetailFromShelfTile,
  readPngPixelAtRatio,
  readReadingProgressRecord,
  readSyncMetaValue,
  resetTestDatabase,
  trackPageErrors,
  waitForServicesReady,
} from "./helpers";

interface DriveRangeLogEntry {
  readonly fileId: string;
  readonly range: string | null;
}

interface SeededDriveVolumeSpec {
  readonly id: string;
  readonly name: string;
  readonly parentId?: string;
  readonly bytes: Uint8Array;
  readonly modifiedTime?: number;
}

async function installDriveMediaRangeRoute(
  page: Page,
  fileBytesById: ReadonlyMap<string, Uint8Array>,
): Promise<DriveRangeLogEntry[]> {
  const requests: DriveRangeLogEntry[] = [];
  await page.route(
    "https://www.googleapis.com/drive/v3/files/**",
    async (route) => {
      const url = new URL(route.request().url());
      const match = /^\/drive\/v3\/files\/([^/]+)$/.exec(url.pathname);
      if (!match) {
        await route.abort();
        return;
      }
      const fileId = decodeURIComponent(match[1]);
      const data = fileBytesById.get(fileId);
      if (!data) {
        await route.fulfill({
          status: 404,
          contentType: "application/json",
          body: JSON.stringify({ error: { code: 404, message: "Not Found" } }),
        });
        return;
      }

      const rangeHeader =
        (await route.request().headerValue("range")) ??
        route.request().headers().range ??
        null;
      requests.push({ fileId, range: rangeHeader });

      const totalSize = data.byteLength;
      if (rangeHeader !== null) {
        const rangeMatch = /^bytes=(\d+)-(\d*)$/.exec(rangeHeader.trim());
        if (!rangeMatch) {
          await route.fulfill({
            status: 416,
            headers: { "Content-Range": `bytes */${totalSize}` },
          });
          return;
        }
        const start = Number.parseInt(rangeMatch[1], 10);
        const requestedEnd =
          rangeMatch[2].length > 0
            ? Number.parseInt(rangeMatch[2], 10)
            : totalSize - 1;
        const end = Math.min(requestedEnd, totalSize - 1);
        if (start >= totalSize || start > end) {
          await route.fulfill({
            status: 416,
            headers: { "Content-Range": `bytes */${totalSize}` },
          });
          return;
        }
        const slice = data.subarray(start, end + 1);
        await route.fulfill({
          status: 206,
          contentType: "application/zip",
          headers: {
            "Accept-Ranges": "bytes",
            "Content-Range": `bytes ${start}-${end}/${totalSize}`,
            "Content-Length": String(slice.byteLength),
          },
          body: Buffer.from(slice),
        });
        return;
      }

      await route.fulfill({
        status: 200,
        contentType: "application/zip",
        headers: {
          "Accept-Ranges": "bytes",
          "Content-Length": String(totalSize),
        },
        body: Buffer.from(data),
      });
    },
  );
  return requests;
}

async function setupDriveFolderWithVolumes(
  page: Page,
  volumes: readonly SeededDriveVolumeSpec[],
): Promise<DriveRangeLogEntry[]> {
  const filesMap = new Map<string, Uint8Array>();
  for (const volume of volumes) {
    filesMap.set(volume.id, volume.bytes);
  }
  const rangeRequests = await installDriveMediaRangeRoute(page, filesMap);

  await page.evaluate(
    (volumeInputs) => {
      const mockClient = window.__exLibrisServices?.mockDriveSyncClient;
      if (!mockClient) {
        throw new Error("mockDriveSyncClient is not initialized");
      }
      const baseTime = Date.parse("2026-12-01T10:00:00.000Z");
      mockClient.setItems([
        {
          id: "mock-folder-comics",
          name: "Comics",
          mimeType: "application/vnd.google-apps.folder",
          parents: ["root"],
          size: null,
          md5Checksum: null,
          modifiedTime: baseTime,
          trashed: false,
        },
        ...volumeInputs.map((item, idx) => ({
          id: item.id,
          name: item.name,
          mimeType: "application/zip",
          parents: [item.parentId],
          size: item.size,
          md5Checksum: `md5-${item.id}`,
          modifiedTime: item.modifiedTime ?? baseTime + (idx + 1) * 1_000,
          trashed: false,
        })),
      ]);
    },
    volumes.map((v) => ({
      id: v.id,
      name: v.name,
      parentId: v.parentId ?? "mock-folder-comics",
      size: v.bytes.byteLength,
      modifiedTime: v.modifiedTime,
    })),
  );

  await page.getByTestId("header-settings-button").click();
  await expect(page.getByTestId("google-signin-button")).toBeVisible();
  await page.getByTestId("google-signin-button").click();
  await expect(page.getByTestId("google-signout-button")).toBeVisible();

  await page.getByTestId("folder-input").fill("mock-folder-comics");
  await page.getByTestId("add-folder-by-input-button").click();
  await expect(page.getByTestId("sync-root-item")).toHaveCount(1);

  await page.getByTestId("settings-back-button").click();
  await expect(page.getByTestId("header-sync-drive-button")).toBeEnabled();
  await page.getByTestId("header-sync-drive-button").click();
  await expect(page.getByTestId("header-sync-spinner")).toHaveCount(0);

  return rangeRequests;
}

async function openLocalArchive(
  page: Page,
  archiveBytes: Uint8Array,
  fileName = "scn14-test.cbz",
): Promise<void> {
  await page.getByTestId("local-zip-file-input").setInputFiles({
    name: fileName,
    mimeType: "application/zip",
    buffer: Buffer.from(archiveBytes),
  });
  const canvas = page.getByTestId("reader-canvas");
  await expect(canvas).toBeVisible();
  await expect(canvas).toHaveAttribute("data-webgl-status", "ready");
  await expect(page.getByTestId("reader-loading")).toHaveCount(0);
}

async function tapInteractionRatio(
  surface: Locator,
  xRatio: number,
  yRatio: number,
): Promise<void> {
  const box = await surface.boundingBox();
  if (!box) {
    throw new Error("reader-interaction-surface boundingBox is null");
  }
  await surface
    .page()
    .mouse.click(box.x + box.width * xRatio, box.y + box.height * yRatio);
}

async function ensureHudOpen(page: Page): Promise<void> {
  const hudTop = page.getByTestId("reader-hud-top");
  if ((await hudTop.count()) === 0 || !(await hudTop.isVisible())) {
    await tapInteractionRatio(
      page.getByTestId("reader-interaction-surface"),
      0.5,
      0.45,
    );
    await expect(hudTop).toBeVisible();
  }
}

async function ensureHudClosed(page: Page): Promise<void> {
  const hudTop = page.getByTestId("reader-hud-top");
  if ((await hudTop.count()) > 0 && (await hudTop.isVisible())) {
    await tapInteractionRatio(
      page.getByTestId("reader-interaction-surface"),
      0.5,
      0.45,
    );
    await expect(hudTop).toHaveCount(0);
  }
}

async function openShaderSheet(page: Page): Promise<void> {
  const sheet = page.getByTestId("reader-shader-sheet");
  if ((await sheet.count()) > 0 && (await sheet.isVisible())) {
    return;
  }
  await ensureHudOpen(page);
  await page.getByTestId("reader-shader-button").click();
  await expect(sheet).toBeVisible();
}

async function closeShaderSheet(page: Page): Promise<void> {
  const sheet = page.getByTestId("reader-shader-sheet");
  if ((await sheet.count()) === 0 || !(await sheet.isVisible())) {
    return;
  }
  await page.getByTestId("shader-sheet-close-button").click();
  await expect(sheet).toHaveCount(0);
}

async function setTogglePressed(
  toggle: Locator,
  desiredPressed: boolean,
): Promise<void> {
  const current = await toggle.getAttribute("aria-pressed");
  const isPressed = current === "true";
  if (isPressed !== desiredPressed) {
    await toggle.click();
    await expect(toggle).toHaveAttribute(
      "aria-pressed",
      desiredPressed ? "true" : "false",
    );
  }
}

async function waitForCanvasStableEpoch(canvas: Locator): Promise<string> {
  let epoch = "";
  await expect
    .poll(async () => {
      const value = await canvas.getAttribute("data-rendered-epoch");
      const slots = await canvas.getAttribute("data-rendered-slots");
      if (value && Number.parseInt(value, 10) > 0 && slots !== "none") {
        epoch = value;
        return true;
      }
      return false;
    })
    .toBe(true);
  return epoch;
}

async function sampleCanvasRgbAtRatio(
  canvas: Locator,
  xRatio: number,
  yRatio: number,
): Promise<{ readonly r: number; readonly g: number; readonly b: number }> {
  const pngBytes = await canvas.screenshot();
  return readPngPixelAtRatio(pngBytes, xRatio, yRatio);
}

function expectRgbNear(
  actual: { readonly r: number; readonly g: number; readonly b: number },
  expected: readonly [number, number, number],
  tolerance = 28,
): void {
  expect(Math.abs(actual.r - expected[0])).toBeLessThanOrEqual(tolerance);
  expect(Math.abs(actual.g - expected[1])).toBeLessThanOrEqual(tolerance);
  expect(Math.abs(actual.b - expected[2])).toBeLessThanOrEqual(tolerance);
}

test.describe("SCN-14: 表示レイアウト拡張・半裁・ワンタップ一時見開き・オートクロップ・作品別プリセット", () => {
  test("SCN-14 ①: SCR-04 リーダー既定設定の保存・リロード復元・タップ図解連動とローカルZIP/未設定Drive巻への自動適用", async ({
    page,
  }) => {
    test.setTimeout(60_000);
    const pageErrors = trackPageErrors(page);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/");
    await waitForServicesReady(page);
    await resetTestDatabase(page);

    const portraitArchive = buildFramedPortraitArchive();
    await setupDriveFolderWithVolumes(page, [
      {
        id: "it-scn14-default-drive-v1",
        name: "[テスト作家] 既定テスト作品 第01巻.cbz",
        bytes: portraitArchive,
      },
    ]);

    // 初期値のままローカルZIPを開くと「初期値」バッジになること
    await openLocalArchive(page, portraitArchive, "initial-check.cbz");
    await openShaderSheet(page);
    await expect(page.getByTestId("reader-settings-source-badge")).toHaveText(
      "初期値",
    );
    await closeShaderSheet(page);
    await ensureHudOpen(page);
    await page.getByTestId("reader-back-button").click();
    await expect(page.getByTestId("header-settings-button")).toBeVisible();

    // SCR-04 でタップ図解の初期RTL表示とカスタマイズ・保存を確認
    await page.getByTestId("header-settings-button").click();
    await expect(
      page.getByTestId("reader-default-settings-section"),
    ).toBeVisible();

    const diagram = page.getByTestId("reader-tap-zone-diagram");
    await expect(diagram).toHaveAttribute("data-reading-direction", "rtl");
    await expect(diagram).toHaveAttribute("data-tap-preset", "standard");
    await expect(diagram).toHaveAttribute("data-interactive", "true");
    await expect(page.getByTestId("tap-zone-cell-0")).toHaveAttribute(
      "data-cell-action",
      "next",
    );
    await expect(page.getByTestId("tap-zone-cell-0")).toContainText("次へ");
    await expect(page.getByTestId("tap-zone-cell-2")).toHaveAttribute(
      "data-cell-action",
      "prev",
    );
    await expect(page.getByTestId("tap-zone-cell-2")).toContainText("前へ");
    await expect(page.getByTestId("tap-zone-cell-4")).toHaveAttribute(
      "data-cell-action",
      "toggle-hud",
    );
    await expect(page.getByTestId("tap-zone-cell-4")).toContainText("HUD開閉");
    await expect(page.getByTestId("tap-zone-cell-7")).toHaveAttribute(
      "data-cell-action",
      "toggle-temp-spread",
    );
    await expect(page.getByTestId("tap-zone-cell-7")).toContainText(
      "一時見開き",
    );

    // 全体既定を LTR / 単ページ / 半裁ON / オートクロップON / シェーダー変更へ設定
    await page.getByTestId("settings-reader-direction-ltr").click();
    await expect(diagram).toHaveAttribute("data-reading-direction", "ltr");
    await expect(page.getByTestId("tap-zone-cell-0")).toHaveAttribute(
      "data-cell-action",
      "prev",
    );
    await expect(page.getByTestId("tap-zone-cell-0")).toContainText("前へ");
    await expect(page.getByTestId("tap-zone-cell-2")).toHaveAttribute(
      "data-cell-action",
      "next",
    );
    await expect(page.getByTestId("tap-zone-cell-2")).toContainText("次へ");

    await page.getByTestId("settings-reader-spread-single").click();
    await setTogglePressed(
      page.getByTestId("settings-reader-split-spread-toggle"),
      true,
    );
    await setTogglePressed(
      page.getByTestId("settings-reader-auto-crop-toggle"),
      true,
    );

    const settingsSection = page.getByTestId("reader-default-settings-section");
    await page.getByTestId("settings-reader-sharpness-slider").fill("0.35");
    await expect(
      page.getByTestId("settings-reader-sharpness-slider"),
    ).toHaveValue("0.35");
    await expect(settingsSection).toContainText(/シャープネス\s*0\.35/);
    await page.getByTestId("settings-reader-white-point-slider").fill("0.95");
    await expect(
      page.getByTestId("settings-reader-white-point-slider"),
    ).toHaveValue("0.95");
    await expect(settingsSection).toContainText(
      /白レベル（黄ばみ除去）\s*0\.95/,
    );
    await page.getByTestId("settings-reader-black-point-slider").fill("0.05");
    await expect(
      page.getByTestId("settings-reader-black-point-slider"),
    ).toHaveValue("0.05");
    await expect(settingsSection).toContainText(
      /黒レベル（裏写り除去）\s*0\.05/,
    );
    await page.getByTestId("settings-reader-gamma-slider").fill("1.15");
    await expect(page.getByTestId("settings-reader-gamma-slider")).toHaveValue(
      "1.15",
    );
    await expect(settingsSection).toContainText(/ガンマ補正\s*1\.15/);

    await page.getByTestId("settings-reader-save-button").click();
    await expect(page.getByTestId("reader-settings-feedback")).toContainText(
      "リーダー既定設定を保存しました。",
    );

    const savedJson = await readSyncMetaValue(
      page,
      "defaultReaderSettingsJson",
    );
    expect(savedJson).not.toBeNull();
    const parsed = JSON.parse(savedJson!) as {
      readonly version: number;
      readonly readingDirection: string;
      readonly spreadMode: string;
      readonly splitSpreadPages: boolean;
      readonly autoCrop: boolean;
      readonly shader: {
        readonly sharpness: number;
        readonly whitePoint: number;
        readonly blackPoint: number;
        readonly gamma: number;
      };
      readonly input: {
        readonly tapPreset: string;
        readonly customTapGrid: readonly string[];
        readonly volumeKeyPagingMode: string;
      };
    };
    expect(parsed).toEqual({
      version: 3,
      readingDirection: "ltr",
      spreadMode: "single",
      splitSpreadPages: true,
      autoCrop: true,
      shader: {
        sharpness: 0.35,
        whitePoint: 0.95,
        blackPoint: 0.05,
        gamma: 1.15,
      },
      input: {
        tapPreset: "standard",
        customTapGrid: [
          "next",
          "toggle-hud",
          "prev",
          "next",
          "toggle-hud",
          "prev",
          "next",
          "toggle-temp-spread",
          "prev",
        ],
        volumeKeyPagingMode: "off",
      },
    });

    // リロード後も SCR-04 UI と TapZoneDiagram が保持されること
    await page.reload();
    await waitForServicesReady(page);
    await expect(
      page.getByTestId("reader-default-settings-section"),
    ).toBeVisible();
    await expect(page.getByTestId("reader-tap-zone-diagram")).toHaveAttribute(
      "data-reading-direction",
      "ltr",
    );
    await expect(page.getByTestId("tap-zone-cell-0")).toHaveAttribute(
      "data-cell-action",
      "prev",
    );
    await expect(page.getByTestId("tap-zone-cell-0")).toContainText("前へ");
    await expect(
      page.getByTestId("settings-reader-direction-ltr"),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(
      page.getByTestId("settings-reader-spread-single"),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(
      page.getByTestId("settings-reader-split-spread-toggle"),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(
      page.getByTestId("settings-reader-auto-crop-toggle"),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(
      page.getByTestId("settings-reader-sharpness-slider"),
    ).toHaveValue("0.35");
    await expect(
      page.getByTestId("reader-default-settings-section"),
    ).toContainText(/シャープネス\s*0\.35/);
    await expect(
      page.getByTestId("settings-reader-white-point-slider"),
    ).toHaveValue("0.95");
    await expect(
      page.getByTestId("reader-default-settings-section"),
    ).toContainText(/白レベル（黄ばみ除去）\s*0\.95/);
    await expect(
      page.getByTestId("settings-reader-black-point-slider"),
    ).toHaveValue("0.05");
    await expect(
      page.getByTestId("reader-default-settings-section"),
    ).toContainText(/黒レベル（裏写り除去）\s*0\.05/);
    await expect(page.getByTestId("settings-reader-gamma-slider")).toHaveValue(
      "1.15",
    );
    await expect(
      page.getByTestId("reader-default-settings-section"),
    ).toContainText(/ガンマ補正\s*1\.15/);

    // 「画質を初期値に戻す」ボタンで画質 4 スライダーのみ初期値へ戻り、表示 4 項目は保持（未保存時は DB 非上書き）
    const resetButton = page.getByTestId("settings-reader-reset-button");
    await expect(resetButton).toHaveText("画質を初期値に戻す");
    await resetButton.click();
    await expect(page.getByTestId("reader-tap-zone-diagram")).toHaveAttribute(
      "data-reading-direction",
      "ltr",
    );
    await expect(
      page.getByTestId("settings-reader-direction-ltr"),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(
      page.getByTestId("settings-reader-spread-single"),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(
      page.getByTestId("settings-reader-split-spread-toggle"),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(
      page.getByTestId("settings-reader-auto-crop-toggle"),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(
      page.getByTestId("settings-reader-sharpness-slider"),
    ).toHaveValue("0");
    await expect(settingsSection).toContainText(/シャープネス\s*0\.00/);
    await expect(
      page.getByTestId("settings-reader-white-point-slider"),
    ).toHaveValue("1");
    await expect(settingsSection).toContainText(
      /白レベル（黄ばみ除去）\s*1\.00/,
    );
    await expect(
      page.getByTestId("settings-reader-black-point-slider"),
    ).toHaveValue("0");
    await expect(settingsSection).toContainText(
      /黒レベル（裏写り除去）\s*0\.00/,
    );
    await expect(page.getByTestId("settings-reader-gamma-slider")).toHaveValue(
      "1",
    );
    await expect(settingsSection).toContainText(/ガンマ補正\s*1\.00/);
    await page.reload();
    await waitForServicesReady(page);
    await expect(
      page.getByTestId("settings-reader-direction-ltr"),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(
      page.getByTestId("settings-reader-sharpness-slider"),
    ).toHaveValue("0.35");

    // 本棚へ戻りローカル一時ZIPで全体既定が自動適用されること
    await page.getByTestId("settings-back-button").click();
    await openLocalArchive(page, portraitArchive, "default-applied.cbz");
    const localCanvas = page.getByTestId("reader-canvas");
    await expect(localCanvas).toHaveAttribute("data-auto-crop", "true");
    await expect(localCanvas).toHaveAttribute(
      "data-shader-params",
      "0.35,0.95,0.05,1.15",
    );
    await openShaderSheet(page);
    await expect(page.getByTestId("reader-settings-source-badge")).toHaveText(
      "全体既定",
    );
    await expect(
      page.getByTestId("reader-sheet-direction-ltr"),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(
      page.getByTestId("reader-sheet-spread-single"),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(
      page.getByTestId("reader-sheet-split-spread-toggle"),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(
      page.getByTestId("reader-sheet-auto-crop-toggle"),
    ).toHaveAttribute("aria-pressed", "true");
    await closeShaderSheet(page);
    await ensureHudOpen(page);
    await page.getByTestId("reader-back-button").click();

    // 作品別プリセット未設定の Drive 巻でも SCR-02 セクションは非表示で全体既定が適用されること
    await enterWingFromEntrance(page, "mock-folder-comics");
    await openDetailFromShelfTile(
      page,
      page.getByTestId("shelf-book-tile").first(),
    );
    await expect(page.getByTestId("series-reader-preset-section")).toHaveCount(
      0,
    );

    await page.getByTestId("series-detail-primary-read-button").click();
    const driveCanvas = page.getByTestId("reader-canvas");
    await expect(driveCanvas).toBeVisible();
    await expect(driveCanvas).toHaveAttribute("data-webgl-status", "ready");
    await expect(driveCanvas).toHaveAttribute("data-auto-crop", "true");
    await expect(driveCanvas).toHaveAttribute(
      "data-shader-params",
      "0.35,0.95,0.05,1.15",
    );
    await openShaderSheet(page);
    await expect(page.getByTestId("reader-settings-source-badge")).toHaveText(
      "全体既定",
    );
    await expect(
      page.getByTestId("reader-sheet-direction-ltr"),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(
      page.getByTestId("reader-sheet-spread-single"),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(
      page.getByTestId("reader-sheet-split-spread-toggle"),
    ).toHaveAttribute("aria-pressed", "true");

    expect(pageErrors).toEqual([]);
  });

  test("SCN-14 ②: 横長見開き半裁の2ステップ送りと最終頁読了判定、およびワンタップ一時見開きトグルと自動解除", async ({
    page,
  }) => {
    test.setTimeout(60_000);
    const pageErrors = trackPageErrors(page);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/");
    await waitForServicesReady(page);
    await resetTestDatabase(page);

    const mixedArchive = buildFramedMixedSpreadAndSplitArchive();
    await openLocalArchive(page, mixedArchive, "mixed-split-temp-spread.cbz");

    // 明確に単ページ＋半裁ON＋RTL＋クロップOFFで検証し、再オープン時自然適用のため全体既定にも保存
    await openShaderSheet(page);
    await page.getByTestId("reader-sheet-direction-rtl").click();
    await page.getByTestId("reader-sheet-spread-single").click();
    await setTogglePressed(
      page.getByTestId("reader-sheet-split-spread-toggle"),
      true,
    );
    await setTogglePressed(
      page.getByTestId("reader-sheet-auto-crop-toggle"),
      false,
    );
    await page.getByTestId("shader-save-default-button").click();
    await expect(page.getByTestId("shader-save-status")).toContainText(
      "デフォルト設定を保存しました",
    );
    await closeShaderSheet(page);

    const canvas = page.getByTestId("reader-canvas");
    const surface = page.getByTestId("reader-interaction-surface");
    const indicator = page.getByTestId("reader-page-indicator");

    // ページ0(単縦長) -> 1 -> 2 -> 3(横長見開き4番目: 右オレンジ / 左シアン)
    await ensureHudOpen(page);
    await expect(indicator).toHaveText("1 / 7");
    await page.getByTestId("reader-next-button").click();
    await expect(indicator).toHaveText("2 / 7");
    await page.getByTestId("reader-next-button").click();
    await expect(indicator).toHaveText("3 / 7");
    await page.getByTestId("reader-next-button").click();
    await expect(indicator).toHaveText("4 (1/2) / 7");

    // RTL 前半 1/2 は rightHalf (Orange [230,140,30])
    await expect(canvas).toHaveAttribute(
      "data-rendered-uv-rects",
      /^center:\d+=0\.500,0\.000,1\.000,1\.000$/,
    );
    expectRgbNear(
      await sampleCanvasRgbAtRatio(canvas, 0.5, 0.5),
      [230, 140, 30],
    );

    // RTL 後半 2/2 は leftHalf (Cyan [40,190,210])
    await page.getByTestId("reader-next-button").click();
    await expect(indicator).toHaveText("4 (2/2) / 7");
    await expect(canvas).toHaveAttribute(
      "data-rendered-uv-rects",
      /^center:\d+=0\.000,0\.000,0\.500,1\.000$/,
    );
    expectRgbNear(
      await sampleCanvasRgbAtRatio(canvas, 0.5, 0.5),
      [40, 190, 210],
    );

    // 次の横長ページ5へ進んだあと、前へで戻ると後半 2/2 に着地すること
    await page.getByTestId("reader-next-button").click();
    await expect(indicator).toHaveText("5 (1/2) / 7");
    await page.getByTestId("reader-prev-button").click();
    await expect(indicator).toHaveText("4 (2/2) / 7");
    await expect(canvas).toHaveAttribute(
      "data-rendered-uv-rects",
      /^center:\d+=0\.000,0\.000,0\.500,1\.000$/,
    );

    // LTR に切り替えると 前半 1/2 = leftHalf (Cyan), 後半 2/2 = rightHalf (Orange)
    await openShaderSheet(page);
    await page.getByTestId("reader-sheet-direction-ltr").click();
    await closeShaderSheet(page);
    await ensureHudOpen(page);
    await page.getByTestId("reader-prev-button").click();
    await expect(indicator).toHaveText("3 / 7");
    await page.getByTestId("reader-next-button").click();
    await expect(indicator).toHaveText("4 (1/2) / 7");
    await expect(canvas).toHaveAttribute(
      "data-rendered-uv-rects",
      /^center:\d+=0\.000,0\.000,0\.500,1\.000$/,
    );
    await page.getByTestId("reader-next-button").click();
    await expect(indicator).toHaveText("4 (2/2) / 7");
    await expect(canvas).toHaveAttribute(
      "data-rendered-uv-rects",
      /^center:\d+=0\.500,0\.000,1\.000,1\.000$/,
    );

    // 最終ページ(横長 7番目)の 1/2 到達時はまだ次へ有効 & 未読了、2/2 到達時点で次へ無効化 & completed
    await page.getByTestId("reader-next-button").click(); // 5 (1/2)
    await page.getByTestId("reader-next-button").click(); // 5 (2/2)
    await page.getByTestId("reader-next-button").click(); // 6
    await page.getByTestId("reader-next-button").click(); // 7 (1/2)
    await expect(indicator).toHaveText("7 (1/2) / 7");
    await expect(page.getByTestId("reader-next-button")).toBeEnabled();

    const targetKey = `local:mixed-split-temp-spread.cbz:${mixedArchive.byteLength}`;
    await expect
      .poll(async () => {
        const rec = await readReadingProgressRecord(page, targetKey);
        return rec?.readStatus ?? null;
      })
      .toBe("reading");

    await page.getByTestId("reader-next-button").click(); // 7 (2/2)
    await expect(indicator).toHaveText("7 (2/2) / 7");
    await expect(page.getByTestId("reader-next-button")).toBeDisabled();
    await expect
      .poll(async () => {
        const rec = await readReadingProgressRecord(page, targetKey);
        return rec?.readStatus ?? null;
      })
      .toBe("completed");

    // TR-08 で SCR-01 へ戻り、同一ローカルアーカイブを再オープンすると保存位置の 1/2 (7 (1/2) / 7) へレジューム着地すること
    await page.getByTestId("reader-back-button").click();
    await expect(page.getByTestId("local-zip-file-input")).toBeAttached();
    await openLocalArchive(page, mixedArchive, "mixed-split-temp-spread.cbz");
    await ensureHudOpen(page);
    await expect(indicator).toHaveText("7 (1/2) / 7");
    await expect(canvas).toHaveAttribute("data-rendered-page", "6");
    await expect(canvas).toHaveAttribute(
      "data-rendered-uv-rects",
      /^center:6=0\.500,0\.000,1\.000,1\.000$/,
    );
    await expect(page.getByTestId("reader-next-button")).toBeEnabled();

    // ページ0(表紙)へ戻り、ワンタップ一時見開きを検証
    const seekbar = page.getByTestId("reader-seekbar");
    await seekbar.evaluate((el) => {
      const input = el as HTMLInputElement;
      const setter = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )?.set;
      setter?.call(input, "0");
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
    });
    await expect(indicator).toHaveText("1 / 7");
    await expect(canvas).toHaveAttribute("data-rendered-pages", "0");

    // HUD を閉じて画面中央下部 (x=0.5, y=0.85) タップ -> 一時見開き ON (表紙でも 2枚見開き & オフセット有効)
    await ensureHudClosed(page);
    await tapInteractionRatio(surface, 0.5, 0.85);
    await expect(canvas).toHaveAttribute("data-rendered-pages", "0,1");

    await ensureHudOpen(page);
    await expect(page.getByTestId("reader-temp-spread-badge")).toHaveText(
      "一時見開き中",
    );
    await expect(page.getByTestId("reader-offset-toggle-button")).toBeEnabled();
    await page.getByTestId("reader-offset-toggle-button").click();
    await expect(canvas).toHaveAttribute("data-rendered-pages", "1,2");

    // 再タップで手動解除
    await ensureHudClosed(page);
    await tapInteractionRatio(surface, 0.5, 0.85);
    await expect(canvas).toHaveAttribute("data-rendered-pages", "1");
    await ensureHudOpen(page);
    await expect(page.getByTestId("reader-temp-spread-badge")).toHaveCount(0);

    // 2枚一時見開き中の次ページ移動で N+2 進みつつ自動解除されること
    await page.getByTestId("reader-prev-button").click();
    await expect(indicator).toHaveText("1 / 7");
    await ensureHudClosed(page);
    await tapInteractionRatio(surface, 0.5, 0.85);
    await expect(canvas).toHaveAttribute("data-rendered-pages", "0,1");
    await ensureHudOpen(page);
    await page.getByTestId("reader-next-button").click();
    await expect(indicator).toHaveText("3 / 7");
    await expect(canvas).toHaveAttribute("data-rendered-pages", "2");
    await expect(page.getByTestId("reader-temp-spread-badge")).toHaveCount(0);

    // 半裁対象横長ページ(3番目=index3)で一時見開き ON -> 分割一時解除の全体表示 & 次ページで5(1/2)へ自動解除
    await page.getByTestId("reader-next-button").click();
    await expect(indicator).toHaveText("4 (1/2) / 7");
    await ensureHudClosed(page);
    await tapInteractionRatio(surface, 0.5, 0.85);
    await expect(canvas).toHaveAttribute(
      "data-rendered-uv-rects",
      /^center:\d+=0\.000,0\.000,1\.000,1\.000$/,
    );
    await ensureHudOpen(page);
    await expect(page.getByTestId("reader-temp-spread-badge")).toHaveText(
      "一時見開き中",
    );
    await expect(indicator).toHaveText("4 / 7");

    await page.getByTestId("reader-next-button").click();
    await expect(indicator).toHaveText("5 (1/2) / 7");
    await expect(page.getByTestId("reader-temp-spread-badge")).toHaveCount(0);
    await expect(canvas).toHaveAttribute(
      "data-rendered-uv-rects",
      /^center:4=0\.500,0\.000,1\.000,1\.000$/,
    );

    // 一時見開き ON の状態で reader-prev-button 押下 -> 自動解除され前頁(4 (2/2) / 7)へ着地すること
    await ensureHudClosed(page);
    await tapInteractionRatio(surface, 0.5, 0.85);
    await expect(canvas).toHaveAttribute(
      "data-rendered-uv-rects",
      /^center:4=0\.000,0\.000,1\.000,1\.000$/,
    );
    await ensureHudOpen(page);
    await expect(page.getByTestId("reader-temp-spread-badge")).toHaveText(
      "一時見開き中",
    );
    await page.getByTestId("reader-prev-button").click();
    await expect(indicator).toHaveText("4 (2/2) / 7");
    await expect(page.getByTestId("reader-temp-spread-badge")).toHaveCount(0);

    // 一時見開き ON からのシーク操作で自動解除されること
    await ensureHudClosed(page);
    await tapInteractionRatio(surface, 0.5, 0.85);
    await expect(canvas).toHaveAttribute(
      "data-rendered-uv-rects",
      /^center:3=0\.000,0\.000,1\.000,1\.000$/,
    );
    await ensureHudOpen(page);
    await seekbar.evaluate((el) => {
      const input = el as HTMLInputElement;
      const setter = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )?.set;
      setter?.call(input, "0");
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
    });
    await expect(indicator).toHaveText("1 / 7");
    await expect(page.getByTestId("reader-temp-spread-badge")).toHaveCount(0);

    // 一時見開き ON のまま実効表示モードを「見開き (spread)」へ切り替えると一時見開きが自動解除されること
    await ensureHudClosed(page);
    await tapInteractionRatio(surface, 0.5, 0.85);
    await expect(canvas).toHaveAttribute("data-rendered-pages", "0,1");
    await ensureHudOpen(page);
    await expect(page.getByTestId("reader-temp-spread-badge")).toHaveText(
      "一時見開き中",
    );
    await openShaderSheet(page);
    await page.getByTestId("reader-sheet-spread-spread").click();
    await closeShaderSheet(page);
    await ensureHudOpen(page);
    await expect(page.getByTestId("reader-temp-spread-badge")).toHaveCount(0);

    // 常時見開き表示中の中央下部タップは HUD 開閉 (toggle-hud) になること
    await ensureHudClosed(page);
    await tapInteractionRatio(surface, 0.5, 0.85);
    await expect(page.getByTestId("reader-hud-top")).toBeVisible();
    await expect(page.getByTestId("reader-temp-spread-badge")).toHaveCount(0);

    expect(pageErrors).toEqual([]);
  });

  test("SCN-14 ③: オートクロップ即時反映（再オープン・再デコードなし）と15%上限ガード・ノド保護・半裁クロップ検証", async ({
    page,
  }) => {
    test.setTimeout(60_000);
    const pageErrors = trackPageErrors(page);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/");
    await waitForServicesReady(page);
    await resetTestDatabase(page);

    const mixedArchive = buildFramedMixedSpreadAndSplitArchive();
    const rangeRequests = await setupDriveFolderWithVolumes(page, [
      {
        id: "it-scn14-crop-drive-v1",
        name: "[テスト作家] オートクロップ検証.cbz",
        bytes: mixedArchive,
      },
    ]);

    await enterWingFromEntrance(page, "mock-folder-comics");
    await openDetailFromShelfTile(
      page,
      page.getByTestId("shelf-book-tile").first(),
    );
    await page.getByTestId("series-detail-primary-read-button").click();

    const canvas = page.getByTestId("reader-canvas");
    await expect(canvas).toBeVisible();
    await expect(canvas).toHaveAttribute("data-webgl-status", "ready");
    await waitForCanvasStableEpoch(canvas);

    // 初期設定: RTL / 単ページ / 半裁ON / オートクロップOFF
    await openShaderSheet(page);
    await page.getByTestId("reader-sheet-direction-rtl").click();
    await page.getByTestId("reader-sheet-spread-single").click();
    await setTogglePressed(
      page.getByTestId("reader-sheet-split-spread-toggle"),
      true,
    );
    await setTogglePressed(
      page.getByTestId("reader-sheet-auto-crop-toggle"),
      false,
    );
    await closeShaderSheet(page);

    // 全ページを事前ウォームしておき、その後の autoCrop 切替で追加 Range 通信が 0 であることを厳密検証する
    await ensureHudOpen(page);
    const indicator = page.getByTestId("reader-page-indicator");
    const expectedWarmIndicators = [
      "2 / 7",
      "3 / 7",
      "4 (1/2) / 7",
      "4 (2/2) / 7",
      "5 (1/2) / 7",
      "5 (2/2) / 7",
      "6 / 7",
      "7 (1/2) / 7",
      "7 (2/2) / 7",
    ];
    for (const expectedIndicator of expectedWarmIndicators) {
      await page.getByTestId("reader-next-button").click();
      await expect(indicator).toHaveText(expectedIndicator);
    }
    await expect(canvas).toHaveAttribute("data-rendered-page", "6");
    const seekbar = page.getByTestId("reader-seekbar");
    await seekbar.evaluate((el) => {
      const input = el as HTMLInputElement;
      const setter = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )?.set;
      setter?.call(input, "0");
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
    });
    await expect(indicator).toHaveText("1 / 7");
    await expect(canvas).toHaveAttribute("data-rendered-page", "0");

    // 1. 単ページ (Page 0 Red) での 15% 上限ガード + 即時反映 + Range/Epoch 不変
    await expect(canvas).toHaveAttribute("data-auto-crop", "false");
    await expect(canvas).toHaveAttribute(
      "data-rendered-uv-rects",
      /^center:\d+=0\.000,0\.000,1\.000,1\.000$/,
    );
    // クロップOFF時は上下端が黒縁 [10,10,10]
    expectRgbNear(
      await sampleCanvasRgbAtRatio(canvas, 0.5, 0.01),
      [10, 10, 10],
    );
    expectRgbNear(
      await sampleCanvasRgbAtRatio(canvas, 0.5, 0.99),
      [10, 10, 10],
    );

    const epochBeforeCropToggle = await canvas.getAttribute(
      "data-rendered-epoch",
    );
    expect(epochBeforeCropToggle).not.toBeNull();
    const requestCountBeforeCropToggle = rangeRequests.length;

    await openShaderSheet(page);
    await setTogglePressed(
      page.getByTestId("reader-sheet-auto-crop-toggle"),
      true,
    );
    await closeShaderSheet(page);
    await ensureHudClosed(page);

    await expect(canvas).toHaveAttribute("data-auto-crop", "true");
    // outer: left=0.100, top=0.115, right=1-0.110=0.890, bottom=min(0.15, 0.195)=>1-0.150=0.850
    await expect(canvas).toHaveAttribute(
      "data-rendered-uv-rects",
      /^center:\d+=0\.100,0\.115,0\.890,0\.850$/,
    );
    // 再オープン・再デコード(Epoch変化)・追加 Range リクエストが起きていないこと
    expect(await canvas.getAttribute("data-rendered-epoch")).toBe(
      epochBeforeCropToggle,
    );
    expect(rangeRequests.length).toBe(requestCountBeforeCropToggle);

    // 上端は黒+白余白が除去され赤色本文 [220,40,40]、下端は15%ガードにより白余白 [250,250,250] が残ること
    expectRgbNear(
      await sampleCanvasRgbAtRatio(canvas, 0.5, 0.01),
      [220, 40, 40],
    );
    expectRgbNear(
      await sampleCanvasRgbAtRatio(canvas, 0.5, 0.99),
      [250, 250, 250],
    );

    // 2. 2枚見開き ([1, 2] Green + Blue) のノド保護 (darkOnly) 検証
    await openShaderSheet(page);
    await page.getByTestId("reader-sheet-spread-spread").click();
    await closeShaderSheet(page);
    await ensureHudOpen(page);
    await page.getByTestId("reader-next-button").click();
    await expect(canvas).toHaveAttribute("data-rendered-pages", "1,2");
    await expect(canvas).toHaveAttribute(
      "data-rendered-slots",
      "left:2,right:1",
    );
    await ensureHudClosed(page);

    // left(Page2) は右端(ノド)が darkOnly.right=0.040 (u1=0.960), right(Page1) は左端(ノド)が darkOnly.left=0.030 (u0=0.030)
    await expect(canvas).toHaveAttribute(
      "data-rendered-uv-rects",
      /^left:2=0\.100,0\.115,0\.960,0\.850;right:1=0\.030,0\.115,0\.890,0\.850$/,
    );
    // 外側は本文色(左Blue [40,90,220], 右Green [40,180,60])、ノド境界左右は白余白 [250,250,250] が保護されること
    expectRgbNear(
      await sampleCanvasRgbAtRatio(canvas, 0.01, 0.5),
      [40, 90, 220],
    );
    expectRgbNear(
      await sampleCanvasRgbAtRatio(canvas, 0.99, 0.5),
      [40, 180, 60],
    );
    expectRgbNear(
      await sampleCanvasRgbAtRatio(canvas, 0.495, 0.5),
      [250, 250, 250],
    );
    expectRgbNear(
      await sampleCanvasRgbAtRatio(canvas, 0.505, 0.5),
      [250, 250, 250],
    );

    // オートクロップ OFF へ戻すと即座にノド端が黒影 [10,10,10] に戻る（Epoch & Range 不変）
    const epochBeforeOff = await canvas.getAttribute("data-rendered-epoch");
    expect(epochBeforeOff).not.toBeNull();
    const requestCountBeforeOff = rangeRequests.length;
    await openShaderSheet(page);
    await setTogglePressed(
      page.getByTestId("reader-sheet-auto-crop-toggle"),
      false,
    );
    await closeShaderSheet(page);
    await ensureHudClosed(page);

    await expect(canvas).toHaveAttribute("data-auto-crop", "false");
    await expect(canvas).toHaveAttribute(
      "data-rendered-uv-rects",
      /^left:2=0\.000,0\.000,1\.000,1\.000;right:1=0\.000,0\.000,1\.000,1\.000$/,
    );
    expect(await canvas.getAttribute("data-rendered-epoch")).toBe(
      epochBeforeOff,
    );
    expect(rangeRequests.length).toBe(requestCountBeforeOff);
    expectRgbNear(
      await sampleCanvasRgbAtRatio(canvas, 0.495, 0.5),
      [10, 10, 10],
    );
    expectRgbNear(
      await sampleCanvasRgbAtRatio(canvas, 0.505, 0.5),
      [10, 10, 10],
    );

    // 3. 横長半裁ページ (Page 3: rightHalf / leftHalf) の半面外周クロップと実ピクセル変化検証
    await openShaderSheet(page);
    await page.getByTestId("reader-sheet-spread-single").click();
    await setTogglePressed(
      page.getByTestId("reader-sheet-auto-crop-toggle"),
      false,
    );
    await closeShaderSheet(page);
    await ensureHudOpen(page);
    await page.getByTestId("reader-next-button").click();
    await expect(page.getByTestId("reader-page-indicator")).toHaveText("3 / 7");
    await page.getByTestId("reader-next-button").click(); // Page 3 (4 (1/2) / 7)
    await expect(page.getByTestId("reader-page-indicator")).toHaveText(
      "4 (1/2) / 7",
    );
    await ensureHudClosed(page);
    await expect(canvas).toHaveAttribute(
      "data-rendered-uv-rects",
      /^center:\d+=0\.500,0\.000,1\.000,1\.000$/,
    );
    expectRgbNear(
      await sampleCanvasRgbAtRatio(canvas, 0.5, 0.01),
      [10, 10, 10],
    );
    expectRgbNear(
      await sampleCanvasRgbAtRatio(canvas, 0.5, 0.99),
      [10, 10, 10],
    );

    // 半裁表示のまま autoCrop ON へ切り替えると上端余白が除去(Orange)・下端15%ガード(White)へ即時変化
    await openShaderSheet(page);
    await setTogglePressed(
      page.getByTestId("reader-sheet-auto-crop-toggle"),
      true,
    );
    await closeShaderSheet(page);
    await ensureHudClosed(page);
    await expect(canvas).toHaveAttribute("data-auto-crop", "true");
    await expect(canvas).toHaveAttribute(
      "data-rendered-uv-rects",
      /^center:\d+=0\.535,0\.095,0\.940,0\.850$/,
    );
    expectRgbNear(
      await sampleCanvasRgbAtRatio(canvas, 0.5, 0.02),
      [230, 140, 30],
    );
    expectRgbNear(
      await sampleCanvasRgbAtRatio(canvas, 0.5, 0.99),
      [250, 250, 250],
    );

    await ensureHudOpen(page);
    await page.getByTestId("reader-next-button").click(); // 4 (2/2) / 7
    await expect(page.getByTestId("reader-page-indicator")).toHaveText(
      "4 (2/2) / 7",
    );
    await ensureHudClosed(page);
    await expect(canvas).toHaveAttribute(
      "data-rendered-uv-rects",
      /^center:\d+=0\.060,0\.095,0\.465,0\.850$/,
    );
    expectRgbNear(
      await sampleCanvasRgbAtRatio(canvas, 0.5, 0.02),
      [40, 190, 210],
    );
    expectRgbNear(
      await sampleCanvasRgbAtRatio(canvas, 0.5, 0.99),
      [250, 250, 250],
    );

    expect(pageErrors).toEqual([]);
  });

  test("SCN-14 ④: 作品別プリセットの非汚染・保存時戻る抑止・3階層優先順位・解除および SCR-02 からのリセット", async ({
    page,
  }) => {
    const pageErrors = trackPageErrors(page);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/");
    await waitForServicesReady(page);
    await resetTestDatabase(page);

    const vol1Archive = buildFramedPortraitArchive();
    const vol2Archive = buildFramedMixedSpreadAndSplitArchive();
    await setupDriveFolderWithVolumes(page, [
      {
        id: "it-scn14-preset-v1",
        name: "[テスト作家B] プリセット作品 第01巻.cbz",
        bytes: vol1Archive,
      },
      {
        id: "it-scn14-preset-v2",
        name: "[テスト作家B] プリセット作品 第02巻.cbz",
        bytes: vol2Archive,
      },
    ]);

    // 全体既定を (LTR / 単ページ / 半裁OFF / クロップOFF / sharpness 0.20) で保存
    await page.getByTestId("header-settings-button").click();
    await page.getByTestId("settings-reader-direction-ltr").click();
    await page.getByTestId("settings-reader-spread-single").click();
    await setTogglePressed(
      page.getByTestId("settings-reader-split-spread-toggle"),
      false,
    );
    await setTogglePressed(
      page.getByTestId("settings-reader-auto-crop-toggle"),
      false,
    );
    await page.getByTestId("settings-reader-sharpness-slider").fill("0.20");
    await page.getByTestId("settings-reader-save-button").click();
    await expect(page.getByTestId("reader-settings-feedback")).toContainText(
      "リーダー既定設定を保存しました。",
    );
    await page.getByTestId("settings-back-button").click();

    await enterWingFromEntrance(page, "mock-folder-comics");
    await openDetailFromShelfTile(
      page,
      page.getByTestId("shelf-book-tile").first(),
    );
    await expect(page.getByTestId("series-reader-preset-section")).toHaveCount(
      0,
    );

    const seriesMeta = await page.evaluate(async () => {
      const vol =
        await window.__exLibrisServices?.volumesRepo?.getByDriveFileId(
          "it-scn14-preset-v1",
        );
      if (!vol) {
        throw new Error("volume not found");
      }
      const series = await window.__exLibrisServices?.seriesRepo?.getById(
        vol.seriesId,
      );
      if (!series) {
        throw new Error("series not found");
      }
      return {
        seriesId: series.id,
        updatedAt: series.updatedAt,
        readerPresetJson: series.readerPresetJson,
      };
    });
    expect(seriesMeta.readerPresetJson).toBeNull();

    // 1巻を開く -> 全体既定が適用され、シート内で変更しただけでは updatedAt / readerPresetJson 非汚染
    await page
      .getByTestId("series-volume-item")
      .nth(0)
      .getByTestId("open-volume-reader-button")
      .click();
    const canvas = page.getByTestId("reader-canvas");
    await expect(canvas).toBeVisible();
    await expect(canvas).toHaveAttribute("data-webgl-status", "ready");

    await openShaderSheet(page);
    await expect(page.getByTestId("reader-settings-source-badge")).toHaveText(
      "全体既定",
    );
    await page.getByTestId("reader-sheet-direction-rtl").click();
    await page.getByTestId("reader-sheet-spread-spread").click();
    await setTogglePressed(
      page.getByTestId("reader-sheet-auto-crop-toggle"),
      true,
    );
    await page.getByTestId("shader-sharpness-slider").fill("0.70");

    const afterSessionOnlyChange = await page.evaluate(async (id) => {
      const s = await window.__exLibrisServices?.seriesRepo?.getById(id);
      return {
        updatedAt: s?.updatedAt ?? -1,
        readerPresetJson: s ? s.readerPresetJson : "series-missing",
      };
    }, seriesMeta.seriesId);
    expect(afterSessionOnlyChange.updatedAt).toBe(seriesMeta.updatedAt);
    expect(afterSessionOnlyChange.readerPresetJson).toBeNull();

    // 「この作品に保存」処理中の優先度1戻る抑止（Escape / Backdrop / AppBridge Back）を検証
    await page.getByTestId("reader-sheet-direction-rtl").click();
    await page.getByTestId("reader-sheet-spread-spread").click();
    await setTogglePressed(
      page.getByTestId("reader-sheet-split-spread-toggle"),
      true,
    );
    await setTogglePressed(
      page.getByTestId("reader-sheet-auto-crop-toggle"),
      true,
    );
    await page.getByTestId("shader-sharpness-slider").fill("0.65");

    await page.evaluate(() => {
      const repo = window.__exLibrisServices?.seriesRepo;
      if (!repo) {
        throw new Error("seriesRepo missing");
      }
      const original = repo.setReaderPreset.bind(repo);
      let releaseSave: (() => void) | null = null;
      const gatePromise = new Promise<void>((resolve) => {
        releaseSave = resolve;
      });
      (
        window as unknown as {
          __scn14ReleasePresetSave?: () => void;
        }
      ).__scn14ReleasePresetSave = () => {
        releaseSave?.();
        repo.setReaderPreset = original;
      };
      repo.setReaderPreset = async (...args) => {
        await gatePromise;
        return await original(...args);
      };
    });

    await page.getByTestId("reader-save-series-preset-button").click();
    await expect(
      page.getByTestId("reader-save-series-preset-button"),
    ).toBeDisabled();

    // 保存中は Escape / バックドロップ / ハードウェア戻るキー / popstate でもシートやページが閉じないこと
    await page.keyboard.press("Escape");
    await page
      .getByTestId("reader-shader-backdrop")
      .click({ position: { x: 10, y: 10 }, force: true });
    await page.evaluate(async () => {
      const bridge = window.__exLibrisServices?.appBridge as
        { readonly triggerBackButton?: () => Promise<void> | void } | undefined;
      if (typeof bridge?.triggerBackButton !== "function") {
        throw new Error("appBridge.triggerBackButton is missing");
      }
      await bridge.triggerBackButton();
    });
    const urlBeforeBackBlock = page.url();
    await page.goBack();
    await expect(page).toHaveURL(/\/read\/volume\//);
    await expect(page).toHaveURL(urlBeforeBackBlock);
    await expect(page.getByTestId("reader-shader-sheet")).toBeVisible();

    await page.evaluate(() => {
      (
        window as unknown as { __scn14ReleasePresetSave?: () => void }
      ).__scn14ReleasePresetSave?.();
    });

    await expect(page.getByTestId("shader-save-status")).toContainText(
      "作品別設定を保存しました",
    );
    await expect(page.getByTestId("reader-settings-source-badge")).toHaveText(
      "作品別設定",
    );

    const savedSeriesMeta = await page.evaluate(async (id) => {
      const s = await window.__exLibrisServices?.seriesRepo?.getById(id);
      return {
        updatedAt: s?.updatedAt ?? -1,
        readerPresetJson: s?.readerPresetJson ?? null,
      };
    }, seriesMeta.seriesId);
    expect(savedSeriesMeta.updatedAt).toBeGreaterThan(seriesMeta.updatedAt);
    expect(savedSeriesMeta.readerPresetJson).not.toBeNull();

    // SCR-02 へ戻り、2巻を開いても 作品別プリセット > 全体既定 が最優先適用されること
    await closeShaderSheet(page);
    await ensureHudOpen(page);
    await page.getByTestId("reader-back-button").click();
    await expect(
      page.getByTestId("series-reader-preset-section"),
    ).toBeVisible();
    await expect(page.getByTestId("series-reader-preset-summary")).toHaveText(
      "右開き・見開き・半裁ON・余白カットON・画質調整あり",
    );

    await page
      .getByTestId("series-volume-item")
      .nth(1)
      .getByTestId("open-volume-reader-button")
      .click();
    const vol2Canvas = page.getByTestId("reader-canvas");
    await expect(vol2Canvas).toBeVisible();
    await expect(vol2Canvas).toHaveAttribute("data-webgl-status", "ready");
    await expect(page.getByTestId("reader-loading")).toHaveCount(0);
    await expect(vol2Canvas).toHaveAttribute("data-auto-crop", "true");
    await openShaderSheet(page);
    await expect(page.getByTestId("reader-settings-source-badge")).toHaveText(
      "作品別設定",
    );
    await expect(
      page.getByTestId("reader-sheet-direction-rtl"),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(
      page.getByTestId("reader-sheet-spread-spread"),
    ).toHaveAttribute("aria-pressed", "true");

    // 「作品設定を解除」で readerPresetJson=null となり即座に全体既定 (LTR / 単ページ / クロップOFF) へ戻ること
    await page.getByTestId("reader-clear-series-preset-button").click();
    await expect(page.getByTestId("shader-save-status")).toContainText(
      "作品別設定を解除しました",
    );
    await expect(page.getByTestId("reader-settings-source-badge")).toHaveText(
      "全体既定",
    );
    await expect(page.getByTestId("reader-canvas")).toHaveAttribute(
      "data-auto-crop",
      "false",
    );
    await expect(
      page.getByTestId("reader-sheet-direction-ltr"),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(
      page.getByTestId("reader-sheet-spread-single"),
    ).toHaveAttribute("aria-pressed", "true");

    // 再度保存して SCR-02 の「作品設定をリセット」ボタンによる解除を検証
    await page.getByTestId("reader-sheet-direction-rtl").click();
    await page.getByTestId("reader-sheet-spread-spread").click();
    await setTogglePressed(
      page.getByTestId("reader-sheet-auto-crop-toggle"),
      true,
    );
    await page.getByTestId("reader-save-series-preset-button").click();
    await expect(page.getByTestId("shader-save-status")).toContainText(
      "作品別設定を保存しました",
    );
    await closeShaderSheet(page);
    await ensureHudOpen(page);
    await page.getByTestId("reader-back-button").click();

    await expect(
      page.getByTestId("series-reader-preset-section"),
    ).toBeVisible();
    await page.getByTestId("series-reset-reader-preset-button").click();
    await expect(page.getByTestId("series-reader-preset-section")).toHaveCount(
      0,
    );

    const afterReset = await page.evaluate(async (id) => {
      const s = await window.__exLibrisServices?.seriesRepo?.getById(id);
      return s ? s.readerPresetJson : "series-missing";
    }, seriesMeta.seriesId);
    expect(afterReset).toBeNull();

    // 1巻を再オープンすると全体既定 (LTR / 単ページ / クロップOFF) が適用されること
    await page
      .getByTestId("series-volume-item")
      .nth(0)
      .getByTestId("open-volume-reader-button")
      .click();
    await expect(page.getByTestId("reader-canvas")).toBeVisible();
    await expect(page.getByTestId("reader-canvas")).toHaveAttribute(
      "data-auto-crop",
      "false",
    );
    await openShaderSheet(page);
    await expect(page.getByTestId("reader-settings-source-badge")).toHaveText(
      "全体既定",
    );

    expect(pageErrors).toEqual([]);
  });
});
