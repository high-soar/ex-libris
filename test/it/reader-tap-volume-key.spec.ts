import {
  expect,
  test,
  type BrowserContext,
  type Locator,
  type Page,
} from "@playwright/test";
import type { VolumeKeyDirection } from "../../src/bridges/volume-key/types";
import { buildSyntheticZip } from "../../src/engine/zip/__fixtures__/zipBuilder";
import {
  buildCorruptZipBytes,
  buildFramedMixedSpreadAndSplitArchive,
  createSyntheticPng,
  enterWingFromEntrance,
  quickReadFromShelfTile,
  readSyncMetaValue,
  resetTestDatabase,
  trackPageErrors,
  waitForServicesReady,
} from "./helpers";

function buildPortraitFivePageArchive(): Uint8Array {
  const pageSpecs: readonly {
    readonly name: string;
    readonly rgba: readonly [number, number, number, number];
  }[] = [
    { name: "001.png", rgba: [255, 0, 0, 255] },
    { name: "002.png", rgba: [0, 255, 0, 255] },
    { name: "003.png", rgba: [0, 0, 255, 255] },
    { name: "004.png", rgba: [255, 255, 0, 255] },
    { name: "005.png", rgba: [0, 255, 255, 255] },
  ];

  return buildSyntheticZip({
    entries: pageSpecs.map((page) => ({
      name: page.name,
      data: createSyntheticPng(page.rgba, 200, 250),
      compressionMethod: 0,
    })),
  });
}

interface RecordedDriveMediaRequest {
  readonly fileId: string;
  readonly status: number;
}

interface DriveMediaRouteController {
  readonly requests: RecordedDriveMediaRequest[];
  readonly clearRequests: () => void;
}

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Authorization, Range",
  "Access-Control-Expose-Headers":
    "Content-Range, Content-Length, Accept-Ranges",
};

function parseRangeHeader(
  rangeHeader: string | null,
  totalLength: number,
): { readonly start: number; readonly end: number } | null {
  if (!rangeHeader) {
    return null;
  }
  const match = /^bytes=(\d+)-(\d*)$/.exec(rangeHeader.trim());
  if (!match) {
    return null;
  }
  const start = Number(match[1]);
  const end = match[2] === "" ? totalLength - 1 : Number(match[2]);
  if (
    !Number.isFinite(start) ||
    !Number.isFinite(end) ||
    start < 0 ||
    end < start ||
    end >= totalLength
  ) {
    return null;
  }
  return { start, end };
}

async function installDriveMediaRangeRoute(
  context: BrowserContext,
  archivesByFileId: ReadonlyMap<string, Uint8Array>,
): Promise<DriveMediaRouteController> {
  const requests: RecordedDriveMediaRequest[] = [];

  await context.route(
    "https://www.googleapis.com/drive/v3/files/**",
    async (route) => {
      const request = route.request();
      const method = request.method();
      if (method === "OPTIONS") {
        await route.fulfill({ status: 204, headers: CORS_HEADERS });
        return;
      }

      const parsedUrl = new URL(request.url());
      const segments = parsedUrl.pathname.split("/").filter(Boolean);
      const fileId = decodeURIComponent(segments[segments.length - 1] ?? "");
      const archive = archivesByFileId.get(fileId);
      if (!archive) {
        requests.push({ fileId, status: 404 });
        await route.fulfill({
          status: 404,
          headers: CORS_HEADERS,
          body: "Not Found",
        });
        return;
      }

      const headers = await request.allHeaders();
      const parsedRange = parseRangeHeader(
        headers["range"] ?? null,
        archive.byteLength,
      );
      if (!parsedRange) {
        requests.push({ fileId, status: 416 });
        await route.fulfill({
          status: 416,
          headers: {
            ...CORS_HEADERS,
            "Content-Range": `bytes */${archive.byteLength}`,
          },
        });
        return;
      }

      const slice = archive.subarray(parsedRange.start, parsedRange.end + 1);
      requests.push({ fileId, status: 206 });
      await route.fulfill({
        status: 206,
        headers: {
          ...CORS_HEADERS,
          "Content-Type": "application/octet-stream",
          "Accept-Ranges": "bytes",
          "Content-Range": `bytes ${parsedRange.start}-${parsedRange.end}/${archive.byteLength}`,
          "Content-Length": String(slice.byteLength),
        },
        body: Buffer.from(slice),
      });
    },
  );

  return {
    requests,
    clearRequests: () => {
      requests.length = 0;
    },
  };
}

async function openLocalArchive(
  page: Page,
  archiveBytes: Uint8Array,
  fileName: string,
): Promise<Locator> {
  await expect(page.getByTestId("local-zip-file-input")).toBeAttached();
  await page.getByTestId("local-zip-file-input").setInputFiles({
    name: fileName,
    mimeType: "application/x-cbz",
    buffer: Buffer.from(archiveBytes),
  });
  await expect(page).toHaveURL(/\/read\/local$/);
  const canvas = page.getByTestId("reader-canvas");
  await expect(canvas).toBeVisible();
  await expect(canvas).toHaveAttribute("data-webgl-status", "ready");
  await expect(canvas).toHaveAttribute("data-rendered-page", /^\d+$/);
  await expect(page.getByTestId("reader-loading")).toHaveCount(0);
  return canvas;
}

async function getSurfaceBox(page: Page): Promise<{
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}> {
  const box = await page
    .getByTestId("reader-interaction-surface")
    .boundingBox();
  expect(box).not.toBeNull();
  return box!;
}

async function tapSurfaceRatio(
  page: Page,
  xRatio: number,
  yRatio: number,
): Promise<number> {
  const box = await getSurfaceBox(page);
  await page.mouse.click(
    box.x + box.width * xRatio,
    box.y + box.height * yRatio,
  );
  return page.evaluate(() => performance.now());
}

async function openHudFromCenter(page: Page): Promise<void> {
  await expect(page.getByTestId("reader-hud-top")).toHaveCount(0);
  await tapSurfaceRatio(page, 0.5, 0.5);
  await expect(page.getByTestId("reader-hud-top")).toBeVisible();
}

async function closeHudFromCenter(page: Page): Promise<void> {
  await expect(page.getByTestId("reader-hud-top")).toBeVisible();
  await tapSurfaceRatio(page, 0.5, 0.5);
  await expect(page.getByTestId("reader-hud-top")).toHaveCount(0);
}

async function openShaderSheetFromClosedHud(page: Page): Promise<void> {
  await expect(page.getByTestId("reader-shader-sheet")).toHaveCount(0);
  await openHudFromCenter(page);
  await page.getByTestId("reader-shader-button").click();
  await expect(page.getByTestId("reader-shader-sheet")).toBeVisible();
}

async function closeShaderSheet(page: Page): Promise<void> {
  await expect(page.getByTestId("reader-shader-sheet")).toBeVisible();
  await page.getByTestId("shader-sheet-close-button").click();
  await expect(page.getByTestId("reader-shader-sheet")).toHaveCount(0);
}

async function waitAtLeastFrom(
  page: Page,
  startPerfMs: number,
  delayMs: number,
): Promise<void> {
  await expect
    .poll(async () => page.evaluate(() => performance.now()), {
      timeout: Math.max(2_000, delayMs + 1_500),
      intervals: [30, 30, 40, 60],
    })
    .toBeGreaterThanOrEqual(startPerfMs + delayMs);
}

async function doubleTapCenterZoom2x(
  page: Page,
  canvas: Locator,
): Promise<void> {
  await expect(canvas).toHaveAttribute("data-zoom", "1.00");
  const box = await getSurfaceBox(page);
  const tapX = box.x + box.width * 0.5;
  const tapY = box.y + box.height * 0.5;

  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      }),
  );

  await page.evaluate(
    async ({ x, y }) => {
      const surface = document.querySelector(
        '[data-testid="reader-interaction-surface"]',
      );
      if (!surface) {
        throw new Error("reader-interaction-surface not found");
      }
      const dispatchPointer = (
        eventType: "pointerdown" | "pointerup",
      ): void => {
        surface.dispatchEvent(
          new PointerEvent(eventType, {
            bubbles: true,
            cancelable: true,
            pointerId: 1,
            pointerType: "touch",
            isPrimary: true,
            clientX: x,
            clientY: y,
          }),
        );
      };
      dispatchPointer("pointerdown");
      dispatchPointer("pointerup");
      await new Promise<void>((resolve) => {
        window.setTimeout(resolve, 20);
      });
      dispatchPointer("pointerdown");
      dispatchPointer("pointerup");
    },
    { x: tapX, y: tapY },
  );

  await expect(canvas).toHaveAttribute("data-zoom", "2.00");
  await expect(page.getByTestId("reader-zoom-reset-pill")).toBeVisible();
}

async function installSlideOffsetObserver(page: Page): Promise<void> {
  await page.evaluate(() => {
    const win = window as unknown as {
      __scn16SlideHistory?: number[];
      __scn16SlideObserver?: MutationObserver;
    };
    win.__scn16SlideObserver?.disconnect();
    const history: number[] = [];
    win.__scn16SlideHistory = history;
    const canvas = document.querySelector<HTMLElement>(
      '[data-testid="reader-canvas"]',
    );
    if (!canvas) {
      throw new Error("reader-canvas not found");
    }
    const observer = new MutationObserver(() => {
      const raw = canvas.getAttribute("data-slide-offset-px");
      if (raw !== null) {
        history.push(Number(raw));
      }
    });
    observer.observe(canvas, {
      attributes: true,
      attributeFilter: ["data-slide-offset-px"],
    });
    win.__scn16SlideObserver = observer;
  });
}

async function resetSlideOffsetHistory(page: Page): Promise<void> {
  await page.evaluate(() => {
    const win = window as unknown as { __scn16SlideHistory?: number[] };
    if (win.__scn16SlideHistory) {
      win.__scn16SlideHistory.length = 0;
    }
  });
}

async function readSlideOffsetHistory(page: Page): Promise<readonly number[]> {
  return page.evaluate(() => {
    const win = window as unknown as { __scn16SlideHistory?: number[] };
    return [...(win.__scn16SlideHistory ?? [])];
  });
}

async function expectTapZoneCells(
  page: Page,
  expectedActions: Readonly<Record<number, string>>,
): Promise<void> {
  for (const [indexText, expectedAction] of Object.entries(expectedActions)) {
    await expect(
      page.getByTestId(`tap-zone-cell-${indexText}`),
    ).toHaveAttribute("data-cell-action", expectedAction);
  }
}

async function isVolumeKeyCaptureEnabled(page: Page): Promise<boolean> {
  return page.evaluate(() => {
    const bridge = window.__exLibrisServices?.mockVolumeKeyBridge;
    if (!bridge) {
      throw new Error("mockVolumeKeyBridge is not available");
    }
    return bridge.isCaptureEnabled();
  });
}

async function emitMockVolumeKey(
  page: Page,
  direction: VolumeKeyDirection,
): Promise<boolean> {
  return page.evaluate((dir) => {
    const bridge = window.__exLibrisServices?.mockVolumeKeyBridge;
    if (!bridge) {
      throw new Error("mockVolumeKeyBridge is not available");
    }
    return bridge.emitVolumeKey(dir);
  }, direction);
}

async function setDocumentVisibility(
  page: Page,
  state: "hidden" | "visible",
): Promise<void> {
  await page.evaluate((nextState) => {
    const win = window as unknown as {
      __scn16VisibilityCleanup?: () => void;
    };
    if (nextState === "hidden") {
      if (!win.__scn16VisibilityCleanup) {
        const hadOwnDescriptor = Object.prototype.hasOwnProperty.call(
          document,
          "visibilityState",
        );
        const prevDescriptor = Object.getOwnPropertyDescriptor(
          document,
          "visibilityState",
        );
        win.__scn16VisibilityCleanup = () => {
          if (hadOwnDescriptor && prevDescriptor) {
            Object.defineProperty(document, "visibilityState", prevDescriptor);
          } else {
            delete (document as unknown as { visibilityState?: unknown })
              .visibilityState;
          }
          delete win.__scn16VisibilityCleanup;
        };
      }
      Object.defineProperty(document, "visibilityState", {
        configurable: true,
        get: () => "hidden",
      });
      document.dispatchEvent(new Event("visibilitychange"));
      return;
    }

    win.__scn16VisibilityCleanup?.();
    document.dispatchEvent(new Event("visibilitychange"));
  }, state);
}

interface ParsedDefaultSettingsBundleV3 {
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
}

async function readDefaultSettingsV3(
  page: Page,
): Promise<ParsedDefaultSettingsBundleV3> {
  const raw = await readSyncMetaValue(page, "defaultReaderSettingsJson");
  expect(raw).not.toBeNull();
  return JSON.parse(raw!) as ParsedDefaultSettingsBundleV3;
}

test.describe("SCN-16: 3×3タップ領域カスタマイズ＆Android物理音量ボタンページめくり結合検証", () => {
  test("SCN-16 ①: SCR-04 の 3×3 タップ領域 4 プリセット切替・custom 昇格・HUD 保護ガード・音量ボタン設定の保存/リロード永続化/リセットを検証 (AC-ST-16)", async ({
    page,
  }) => {
    const pageErrors = trackPageErrors(page);
    await page.setViewportSize({ width: 768, height: 1024 });
    await page.goto("/");
    await waitForServicesReady(page);
    await resetTestDatabase(page);

    await page.getByTestId("header-settings-button").click();
    await expect(page).toHaveURL(/\/settings$/);
    await expect(
      page.getByTestId("reader-default-settings-section"),
    ).toBeVisible();
    await expect(
      page.getByTestId("settings-reader-volume-key-notice"),
    ).toContainText("Android 実機でリーダー閲覧中のみ動作");

    const diagram = page.getByTestId("reader-tap-zone-diagram");
    await expect(diagram).toHaveAttribute("data-interactive", "true");
    await expect(diagram).toHaveAttribute("data-reading-direction", "rtl");

    // 1. タップ領域 4 プリセット（standard / right-handed / left-handed / custom）の切替確認
    await expect(
      page.getByTestId("settings-reader-tap-preset-standard"),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(diagram).toHaveAttribute("data-tap-preset", "standard");
    await expectTapZoneCells(page, {
      0: "next",
      1: "toggle-hud",
      2: "prev",
      4: "toggle-hud",
      7: "toggle-temp-spread",
    });

    await page.getByTestId("settings-reader-tap-preset-right-handed").click();
    await expect(
      page.getByTestId("settings-reader-tap-preset-right-handed"),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(diagram).toHaveAttribute("data-tap-preset", "right-handed");
    await expectTapZoneCells(page, {
      0: "prev",
      1: "toggle-temp-spread",
      2: "next",
      4: "toggle-hud",
      7: "next",
      8: "next",
    });

    await page.getByTestId("settings-reader-tap-preset-left-handed").click();
    await expect(
      page.getByTestId("settings-reader-tap-preset-left-handed"),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(diagram).toHaveAttribute("data-tap-preset", "left-handed");
    await expectTapZoneCells(page, {
      0: "next",
      1: "toggle-temp-spread",
      2: "prev",
      4: "toggle-hud",
      7: "next",
      8: "prev",
    });

    await page.getByTestId("settings-reader-tap-preset-custom").click();
    await expect(
      page.getByTestId("settings-reader-tap-preset-custom"),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(diagram).toHaveAttribute("data-tap-preset", "custom");
    await expectTapZoneCells(page, {
      0: "next",
      1: "toggle-hud",
      2: "prev",
      4: "toggle-hud",
      7: "toggle-temp-spread",
    });

    // 1b. standard のみ rtl/ltr で左右反転し、片手プリセットは綴じ方向非依存であること
    await page.getByTestId("settings-reader-direction-ltr").click();
    await expect(diagram).toHaveAttribute("data-reading-direction", "ltr");
    await page.getByTestId("settings-reader-tap-preset-standard").click();
    await expectTapZoneCells(page, {
      0: "prev",
      1: "toggle-hud",
      2: "next",
      4: "toggle-hud",
      7: "toggle-temp-spread",
    });
    await page.getByTestId("settings-reader-tap-preset-left-handed").click();
    await expectTapZoneCells(page, {
      0: "next",
      1: "toggle-temp-spread",
      2: "prev",
      4: "toggle-hud",
      7: "next",
      8: "prev",
    });
    await page.getByTestId("settings-reader-direction-rtl").click();
    await expect(diagram).toHaveAttribute("data-reading-direction", "rtl");

    // 2. 非カスタム (right-handed) 表示中のセルタップでシームレスに custom へ全9セル複製昇格＆循環更新されること
    await page.getByTestId("settings-reader-tap-preset-right-handed").click();
    await expect(diagram).toHaveAttribute("data-tap-preset", "right-handed");

    // right-handed のセル0 (prev) をタップ -> right-handed を複製して custom 昇格しつつ toggle-hud へ循環
    await page.getByTestId("tap-zone-cell-0").click();
    await expect(
      page.getByTestId("settings-reader-tap-preset-custom"),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(diagram).toHaveAttribute("data-tap-preset", "custom");
    await expectTapZoneCells(page, {
      0: "toggle-hud",
      1: "toggle-temp-spread",
      2: "next",
      3: "prev",
      4: "toggle-hud",
      5: "next",
      6: "prev",
      7: "next",
      8: "next",
    });

    // 3. 最後の toggle-hud セル変更拒否ガード（2個あるうちセル0の変更は許可→残り1個のセル4変更を試行して警告表示）
    await page.getByTestId("tap-zone-cell-0").click();
    await expect(page.getByTestId("tap-zone-cell-0")).toHaveAttribute(
      "data-cell-action",
      "toggle-temp-spread",
    );
    await expect(page.getByTestId("tap-zone-hud-guard-notice")).toHaveCount(0);

    // セル 1 を循環: toggle-temp-spread -> next-volume (次の巻) -> prev-volume (前の巻) -> none (無操作)
    await page.getByTestId("tap-zone-cell-1").click();
    await expect(page.getByTestId("tap-zone-cell-1")).toHaveAttribute(
      "data-cell-action",
      "next-volume",
    );
    await expect(page.getByTestId("tap-zone-cell-1")).toContainText("次の巻");

    await page.getByTestId("tap-zone-cell-1").click();
    await expect(page.getByTestId("tap-zone-cell-1")).toHaveAttribute(
      "data-cell-action",
      "prev-volume",
    );
    await expect(page.getByTestId("tap-zone-cell-1")).toContainText("前の巻");

    await page.getByTestId("tap-zone-cell-1").click();
    await expect(page.getByTestId("tap-zone-cell-1")).toHaveAttribute(
      "data-cell-action",
      "none",
    );
    await expect(page.getByTestId("tap-zone-cell-1")).toContainText("無操作");

    await page.getByTestId("tap-zone-cell-4").click();
    await expect(page.getByTestId("tap-zone-cell-4")).toHaveAttribute(
      "data-cell-action",
      "toggle-hud",
    );
    await expect(page.getByTestId("tap-zone-hud-guard-notice")).toBeVisible();
    await expect(page.getByTestId("tap-zone-hud-guard-notice")).toHaveText(
      "HUD開閉は最低1マス残す必要があります",
    );

    // 4. Android 音量ボタンモード (off / standard / inverted) 選択と一括保存 → syncMeta v3 ＆ リロード永続化
    await expect(
      page.getByTestId("settings-reader-volume-key-off"),
    ).toHaveAttribute("aria-pressed", "true");
    await page.getByTestId("settings-reader-volume-key-standard").click();
    await expect(
      page.getByTestId("settings-reader-volume-key-standard"),
    ).toHaveAttribute("aria-pressed", "true");
    await page.getByTestId("settings-reader-volume-key-inverted").click();
    await expect(
      page.getByTestId("settings-reader-volume-key-inverted"),
    ).toHaveAttribute("aria-pressed", "true");

    await page.getByTestId("settings-reader-save-button").click();
    await expect(page.getByTestId("reader-settings-feedback")).toContainText(
      "リーダー既定設定を保存しました。",
    );

    const savedV3 = await readDefaultSettingsV3(page);
    expect(savedV3.version).toBe(3);
    expect(savedV3.input).toEqual({
      tapPreset: "custom",
      customTapGrid: [
        "toggle-temp-spread",
        "none",
        "next",
        "prev",
        "toggle-hud",
        "next",
        "prev",
        "next",
        "next",
      ],
      volumeKeyPagingMode: "inverted",
    });

    await page.reload();
    await waitForServicesReady(page);
    await expect(
      page.getByTestId("settings-reader-tap-preset-custom"),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(diagram).toHaveAttribute("data-tap-preset", "custom");
    await expectTapZoneCells(page, {
      0: "toggle-temp-spread",
      1: "none",
      2: "next",
      4: "toggle-hud",
      7: "next",
      8: "next",
    });
    await expect(
      page.getByTestId("settings-reader-volume-key-inverted"),
    ).toHaveAttribute("aria-pressed", "true");

    // 5. 「画質を初期値に戻す」で画質 4 スライダーのみ初期値へ戻り、custom タップ・音量ボタン・表示設定は保持されること（保存で永続化も確認）
    await page.getByTestId("settings-reader-direction-ltr").click();
    await page.getByTestId("settings-reader-spread-single").click();
    await page.getByTestId("settings-reader-sharpness-slider").fill("0.45");
    await page.getByTestId("settings-reader-white-point-slider").fill("0.90");
    await page.getByTestId("settings-reader-black-point-slider").fill("0.10");
    await page.getByTestId("settings-reader-gamma-slider").fill("1.25");

    const resetButton = page.getByTestId("settings-reader-reset-button");
    await expect(resetButton).toHaveText("画質を初期値に戻す");
    await resetButton.click();

    await expect(
      page.getByTestId("settings-reader-sharpness-slider"),
    ).toHaveValue("0");
    await expect(
      page.getByTestId("settings-reader-white-point-slider"),
    ).toHaveValue("1");
    await expect(
      page.getByTestId("settings-reader-black-point-slider"),
    ).toHaveValue("0");
    await expect(page.getByTestId("settings-reader-gamma-slider")).toHaveValue(
      "1",
    );
    await expect(
      page.getByTestId("settings-reader-tap-preset-custom"),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(diagram).toHaveAttribute("data-tap-preset", "custom");
    await expect(diagram).toHaveAttribute("data-reading-direction", "ltr");
    await expectTapZoneCells(page, {
      0: "toggle-temp-spread",
      1: "none",
      2: "next",
      4: "toggle-hud",
      7: "next",
      8: "next",
    });
    await expect(
      page.getByTestId("settings-reader-volume-key-inverted"),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(
      page.getByTestId("settings-reader-direction-ltr"),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(
      page.getByTestId("settings-reader-spread-single"),
    ).toHaveAttribute("aria-pressed", "true");
    const beforeResetSaveV3 = await readDefaultSettingsV3(page);
    expect(beforeResetSaveV3.readingDirection).toBe("rtl");
    expect(beforeResetSaveV3.input.tapPreset).toBe("custom");
    expect(beforeResetSaveV3.input.volumeKeyPagingMode).toBe("inverted");

    await page.getByTestId("settings-reader-save-button").click();
    await expect(page.getByTestId("reader-settings-feedback")).toContainText(
      "リーダー既定設定を保存しました。",
    );
    const resetSavedV3 = await readDefaultSettingsV3(page);
    expect(resetSavedV3).toEqual({
      version: 3,
      readingDirection: "ltr",
      spreadMode: "single",
      splitSpreadPages: false,
      autoCrop: false,
      shader: {
        sharpness: 0,
        whitePoint: 1,
        blackPoint: 0,
        gamma: 1,
      },
      input: {
        tapPreset: "custom",
        customTapGrid: [
          "toggle-temp-spread",
          "none",
          "next",
          "prev",
          "toggle-hud",
          "next",
          "prev",
          "next",
          "next",
        ],
        volumeKeyPagingMode: "inverted",
      },
    });

    await page.reload();
    await waitForServicesReady(page);
    await expect(
      page.getByTestId("settings-reader-tap-preset-custom"),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(
      page.getByTestId("settings-reader-volume-key-inverted"),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(
      page.getByTestId("settings-reader-direction-ltr"),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(
      page.getByTestId("settings-reader-spread-single"),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(
      page.getByTestId("settings-reader-sharpness-slider"),
    ).toHaveValue("0");
    await expect(
      page.getByTestId("settings-reader-white-point-slider"),
    ).toHaveValue("1");
    await expect(
      page.getByTestId("settings-reader-black-point-slider"),
    ).toHaveValue("0");
    await expect(page.getByTestId("settings-reader-gamma-slider")).toHaveValue(
      "1",
    );

    expect(pageErrors).toEqual([]);
  });

  test("SCN-16 ②: SCR-03 の 3×3 (30/40/30%) カスタムタップ領域評価（next/prev スライド・toggle-hud・一時見開き/見開き時 HUD フォールバック・none 無反応・拡大中全域 HUD 固定）を検証 (AC-RD-30)", async ({
    page,
  }) => {
    test.setTimeout(60_000);
    const pageErrors = trackPageErrors(page);
    await page.setViewportSize({ width: 375, height: 667 });
    await page.goto("/");
    await waitForServicesReady(page);
    await resetTestDatabase(page);

    // SCR-04 で next / prev / toggle-hud / toggle-temp-spread / none を含むカスタム 3×3 と半裁 ON を保存
    await page.getByTestId("header-settings-button").click();
    await expect(page).toHaveURL(/\/settings$/);
    await page.getByTestId("settings-reader-split-spread-toggle").click();
    await expect(
      page.getByTestId("settings-reader-split-spread-toggle"),
    ).toHaveAttribute("aria-pressed", "true");

    // セル0 (0.15, 0.15): next -> prev
    await page.getByTestId("tap-zone-cell-0").click();
    // セル1 (0.50, 0.15): toggle-hud -> toggle-temp-spread
    await page.getByTestId("tap-zone-cell-1").click();
    // セル2 (0.85, 0.15): prev -> toggle-hud -> toggle-temp-spread -> next-volume -> prev-volume -> none -> next (6回)
    for (let i = 0; i < 6; i += 1) {
      await page.getByTestId("tap-zone-cell-2").click();
    }
    // セル5 (0.85, 0.50): prev -> toggle-hud -> toggle-temp-spread -> next-volume -> prev-volume -> none (5回)
    for (let i = 0; i < 5; i += 1) {
      await page.getByTestId("tap-zone-cell-5").click();
    }
    // セル7 (0.50, 0.85): toggle-temp-spread -> next-volume -> prev-volume -> none (3回)
    for (let i = 0; i < 3; i += 1) {
      await page.getByTestId("tap-zone-cell-7").click();
    }

    await expectTapZoneCells(page, {
      0: "prev",
      1: "toggle-temp-spread",
      2: "next",
      4: "toggle-hud",
      5: "none",
      7: "none",
    });

    await page.getByTestId("settings-reader-save-button").click();
    await expect(page.getByTestId("reader-settings-feedback")).toContainText(
      "リーダー既定設定を保存しました。",
    );
    await page.getByTestId("settings-back-button").click();
    await expect(page).toHaveURL(/\/$/);

    const mixedArchive = buildFramedMixedSpreadAndSplitArchive();
    const canvas = await openLocalArchive(
      page,
      mixedArchive,
      "scn16-custom-tap-zone.cbz",
    );
    await installSlideOffsetObserver(page);

    // 1. カスタム next (セル2: 0.85, 0.15) と prev (セル0: 0.15, 0.15) の固定速度スライド移動＋30/40/30% 境界座標確認
    await resetSlideOffsetHistory(page);
    await tapSurfaceRatio(page, 0.72, 0.28);
    await expect(canvas).toHaveAttribute("data-rendered-page", "1");
    expect((await readSlideOffsetHistory(page)).some((v) => v > 0)).toBe(true);

    await resetSlideOffsetHistory(page);
    await tapSurfaceRatio(page, 0.28, 0.28);
    await expect(canvas).toHaveAttribute("data-rendered-page", "0");
    expect((await readSlideOffsetHistory(page)).some((v) => v < 0)).toBe(true);

    // 2. 中間縦長ページ 1（prev / next / toggle-temp-spread / toggle-hud の全アクションが観測可能な状態）へ移動し、
    //    none セル (セル7: 0.50, 0.85 / セル5: 0.85, 0.50) の完全無反応を検証
    await tapSurfaceRatio(page, 0.72, 0.28);
    await expect(canvas).toHaveAttribute("data-rendered-page", "1");
    await expect(canvas).toHaveAttribute("data-rendered-pages", "1");
    await expect(canvas).toHaveAttribute("data-filmstrip-active", "false");
    await expect(canvas).toHaveAttribute("data-slide-offset-px", "0");

    await resetSlideOffsetHistory(page);
    const tapNoneBottomMs = await tapSurfaceRatio(page, 0.5, 0.85);
    await waitAtLeastFrom(page, tapNoneBottomMs, 420);
    await expect(canvas).toHaveAttribute("data-rendered-page", "1");
    await expect(canvas).toHaveAttribute("data-rendered-pages", "1");
    await expect(canvas).toHaveAttribute("data-filmstrip-active", "false");
    await expect(page.getByTestId("reader-hud-top")).toHaveCount(0);
    expect((await readSlideOffsetHistory(page)).every((v) => v === 0)).toBe(
      true,
    );

    await resetSlideOffsetHistory(page);
    const tapNoneRightMs = await tapSurfaceRatio(page, 0.85, 0.5);
    await waitAtLeastFrom(page, tapNoneRightMs, 420);
    await expect(canvas).toHaveAttribute("data-rendered-page", "1");
    await expect(canvas).toHaveAttribute("data-rendered-pages", "1");
    await expect(canvas).toHaveAttribute("data-filmstrip-active", "false");
    await expect(page.getByTestId("reader-hud-top")).toHaveCount(0);
    expect((await readSlideOffsetHistory(page)).every((v) => v === 0)).toBe(
      true,
    );

    // 3. toggle-hud セル (セル4: 0.32..0.68 境界内) の開閉確認（中間ページ 1 上で HUD 表示中の none セルも無反応）
    await expect(page.getByTestId("reader-hud-top")).toHaveCount(0);
    await tapSurfaceRatio(page, 0.32, 0.32);
    await expect(page.getByTestId("reader-hud-top")).toBeVisible();
    await expect(page.getByTestId("reader-page-indicator")).toHaveText("2 / 7");

    await resetSlideOffsetHistory(page);
    const tapNoneRightWhileHudOpenMs = await tapSurfaceRatio(page, 0.85, 0.5);
    await waitAtLeastFrom(page, tapNoneRightWhileHudOpenMs, 420);
    await expect(page.getByTestId("reader-hud-top")).toBeVisible();
    await expect(canvas).toHaveAttribute("data-rendered-page", "1");
    await expect(canvas).toHaveAttribute("data-rendered-pages", "1");
    await expect(canvas).toHaveAttribute("data-filmstrip-active", "false");
    expect((await readSlideOffsetHistory(page)).every((v) => v === 0)).toBe(
      true,
    );

    const surfaceBoxWhileHudOpen = await getSurfaceBox(page);
    const bottomHudBox = await page
      .getByTestId("reader-hud-bottom")
      .boundingBox();
    expect(bottomHudBox).not.toBeNull();
    expect(
      surfaceBoxWhileHudOpen.y + surfaceBoxWhileHudOpen.height * 0.72,
    ).toBeLessThan(bottomHudBox!.y);
    await resetSlideOffsetHistory(page);
    const tapNoneBottomWhileHudOpenMs = await tapSurfaceRatio(page, 0.5, 0.72);
    await waitAtLeastFrom(page, tapNoneBottomWhileHudOpenMs, 420);
    await expect(page.getByTestId("reader-hud-top")).toBeVisible();
    await expect(canvas).toHaveAttribute("data-rendered-page", "1");
    await expect(canvas).toHaveAttribute("data-rendered-pages", "1");
    await expect(canvas).toHaveAttribute("data-filmstrip-active", "false");
    expect((await readSlideOffsetHistory(page)).every((v) => v === 0)).toBe(
      true,
    );

    await tapSurfaceRatio(page, 0.68, 0.68);
    await expect(page.getByTestId("reader-hud-top")).toHaveCount(0);

    // 4. toggle-temp-spread (セル1: 0.50, 0.15) — 単ページ時（中間ページ 1）の一時見開きトグル
    await tapSurfaceRatio(page, 0.5, 0.15);
    await expect(canvas).toHaveAttribute("data-rendered-pages", "1,2");
    await openHudFromCenter(page);
    await expect(page.getByTestId("reader-temp-spread-badge")).toHaveText(
      "一時見開き中",
    );
    await expect(page.getByTestId("reader-page-indicator")).toHaveText(
      "2-3 / 7",
    );
    await closeHudFromCenter(page);

    await tapSurfaceRatio(page, 0.5, 0.15);
    await expect(canvas).toHaveAttribute("data-rendered-pages", "1");

    // 5. toggle-temp-spread (セル1: 0.50, 0.15) — 半裁表示時 (4 (1/2) / 7) の半裁一時解除トグル
    await openHudFromCenter(page);
    await page.getByTestId("reader-seekbar").evaluate((el) => {
      const input = el as HTMLInputElement;
      const setter = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )?.set;
      setter?.call(input, "3");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await expect(page.getByTestId("reader-page-indicator")).toHaveText(
      "4 (1/2) / 7",
    );
    await closeHudFromCenter(page);
    await expect(canvas).toHaveAttribute(
      "data-rendered-uv-rects",
      /^center:3=0\.500,0\.000,1\.000,1\.000$/,
    );

    await tapSurfaceRatio(page, 0.5, 0.15);
    await expect(canvas).toHaveAttribute(
      "data-rendered-uv-rects",
      /^center:3=0\.000,0\.000,1\.000,1\.000$/,
    );
    await openHudFromCenter(page);
    await expect(page.getByTestId("reader-temp-spread-badge")).toHaveText(
      "一時見開き中",
    );
    await expect(page.getByTestId("reader-page-indicator")).toHaveText("4 / 7");
    await closeHudFromCenter(page);

    await tapSurfaceRatio(page, 0.5, 0.15);
    await expect(canvas).toHaveAttribute(
      "data-rendered-uv-rects",
      /^center:3=0\.500,0\.000,1\.000,1\.000$/,
    );

    // 6. 見開き表示時 (1280×800 で auto -> spread) の toggle-temp-spread は toggle-hud へフォールバック
    await openHudFromCenter(page);
    await page.getByTestId("reader-seekbar").evaluate((el) => {
      const input = el as HTMLInputElement;
      const setter = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )?.set;
      setter?.call(input, "1");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await expect(page.getByTestId("reader-page-indicator")).toHaveText("2 / 7");
    await closeHudFromCenter(page);

    await page.setViewportSize({ width: 1280, height: 800 });
    await expect(canvas).toHaveAttribute("data-rendered-pages", "1,2");
    await expect(page.getByTestId("reader-hud-top")).toHaveCount(0);

    await tapSurfaceRatio(page, 0.5, 0.15);
    await expect(page.getByTestId("reader-hud-top")).toBeVisible();
    await expect(page.getByTestId("reader-temp-spread-badge")).toHaveCount(0);
    await expect(canvas).toHaveAttribute("data-rendered-pages", "1,2");
    await closeHudFromCenter(page);

    // 7. 拡大中 (zoom > 1.0) は none セルや next セルを含む全域シングルタップが toggle-hud のみに固定されること
    await page.setViewportSize({ width: 375, height: 667 });
    await expect(canvas).toHaveAttribute("data-rendered-pages", "1");
    await doubleTapCenterZoom2x(page, canvas);
    await expect(page.getByTestId("reader-hud-top")).toHaveCount(0);

    // none セル (0.50, 0.85) タップ -> HUD 開く
    await tapSurfaceRatio(page, 0.5, 0.85);
    await expect(page.getByTestId("reader-hud-top")).toBeVisible();
    await expect(canvas).toHaveAttribute("data-rendered-page", "1");
    await expect(canvas).toHaveAttribute("data-zoom", "2.00");
    await closeHudFromCenter(page);

    // next セル (0.85, 0.15) タップ -> めくりせず HUD 開く
    await tapSurfaceRatio(page, 0.85, 0.15);
    await expect(page.getByTestId("reader-hud-top")).toBeVisible();
    await expect(canvas).toHaveAttribute("data-rendered-page", "1");
    await expect(canvas).toHaveAttribute("data-zoom", "2.00");
    await closeHudFromCenter(page);

    // toggle-temp-spread セル (0.50, 0.15) タップ -> 一時見開きせず HUD 開く
    await tapSurfaceRatio(page, 0.5, 0.15);
    await expect(page.getByTestId("reader-hud-top")).toBeVisible();
    await expect(page.getByTestId("reader-temp-spread-badge")).toHaveCount(0);
    await expect(canvas).toHaveAttribute("data-rendered-pages", "1");
    await expect(canvas).toHaveAttribute("data-zoom", "2.00");

    expect(pageErrors).toEqual([]);
  });

  test("SCN-16 ③: ReaderShaderSheet の tapPreset / volumeKeyPagingMode 即時部分保存で未保存のセッション表示・画質や customTapGrid・既定5項目・series.readerPresetJson/updatedAt/settingsSource が汚染されないことを /read/local と /read/volume/:volumeId で検証 (AC-RD-30)", async ({
    context,
    page,
  }) => {
    test.setTimeout(60_000);
    const pageErrors = trackPageErrors(page);
    await page.setViewportSize({ width: 375, height: 667 });
    await page.goto("/");
    await waitForServicesReady(page);
    await resetTestDatabase(page);

    const archiveBytes = buildPortraitFivePageArchive();
    const routeController = await installDriveMediaRangeRoute(
      context,
      new Map([["scn16-drive-file-1", archiveBytes]]),
    );

    // SCR-04 で Google サインイン + 非初期値の既定5項目 + 非初期値 customTapGrid[0]="none" + tapPreset="standard" を保存
    await page.getByTestId("header-settings-button").click();
    await expect(page).toHaveURL(/\/settings$/);
    await page.getByTestId("google-signin-button").click();
    await expect(page.getByTestId("google-signout-button")).toBeVisible();

    await page.getByTestId("settings-reader-sharpness-slider").fill("0.25");
    await page.getByTestId("settings-reader-white-point-slider").fill("0.95");
    await page.getByTestId("settings-reader-black-point-slider").fill("0.05");
    await page.getByTestId("settings-reader-gamma-slider").fill("1.15");

    // セル0 を 6回タップ (next -> prev -> toggle-hud -> toggle-temp-spread -> next-volume -> prev-volume -> none) してから standard へ戻す
    for (let i = 0; i < 6; i += 1) {
      await page.getByTestId("tap-zone-cell-0").click();
    }
    await expect(page.getByTestId("tap-zone-cell-0")).toHaveAttribute(
      "data-cell-action",
      "none",
    );
    await page.getByTestId("settings-reader-tap-preset-standard").click();
    await expect(
      page.getByTestId("settings-reader-tap-preset-standard"),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(
      page.getByTestId("settings-reader-volume-key-off"),
    ).toHaveAttribute("aria-pressed", "true");

    await page.getByTestId("settings-reader-save-button").click();
    await expect(page.getByTestId("reader-settings-feedback")).toContainText(
      "リーダー既定設定を保存しました。",
    );

    const expectedBaseFiveSettings = {
      readingDirection: "rtl",
      spreadMode: "auto",
      splitSpreadPages: false,
      autoCrop: false,
      shader: {
        sharpness: 0.25,
        whitePoint: 0.95,
        blackPoint: 0.05,
        gamma: 1.15,
      },
    };
    const expectedCustomTapGrid = [
      "none",
      "toggle-hud",
      "prev",
      "next",
      "toggle-hud",
      "prev",
      "next",
      "toggle-temp-spread",
      "prev",
    ];

    const initialStored = await readDefaultSettingsV3(page);
    expect(initialStored).toEqual({
      version: 3,
      ...expectedBaseFiveSettings,
      input: {
        tapPreset: "standard",
        customTapGrid: expectedCustomTapGrid,
        volumeKeyPagingMode: "off",
      },
    });

    await page.getByTestId("settings-back-button").click();
    await expect(page).toHaveURL(/\/$/);

    // 1. /read/local (TR-02a) 経路での即時部分保存＆未保存セッション表示/画質の非汚染検証
    const localCanvas = await openLocalArchive(
      page,
      archiveBytes,
      "scn16-local-partial-save.cbz",
    );
    await openShaderSheetFromClosedHud(page);
    await expect(page.getByTestId("reader-settings-source-badge")).toHaveText(
      "全体既定",
    );

    // セッション表示・画質を未保存のまま変更（全体既定は押さない）
    await page.getByTestId("reader-sheet-direction-ltr").click();
    await page.getByTestId("reader-sheet-spread-single").click();
    await page.getByTestId("reader-sheet-split-spread-toggle").click();
    await page.getByTestId("reader-sheet-auto-crop-toggle").click();
    await page.getByTestId("shader-sharpness-slider").fill("0.80");
    await page.getByTestId("shader-white-point-slider").fill("0.85");
    await page.getByTestId("shader-black-point-slider").fill("0.15");
    await page.getByTestId("shader-gamma-slider").fill("1.40");

    // 1タップ即時切替: tapPreset -> right-handed, volumeKeyPagingMode -> standard
    await page.getByTestId("reader-sheet-tap-preset-right-handed").click();
    await expect(page.getByTestId("reader-input-save-status")).toHaveText(
      "操作設定を保存しました",
    );
    await expect(
      page.getByTestId("reader-sheet-tap-preset-right-handed"),
    ).toHaveAttribute("aria-pressed", "true");
    const sheetDiagram = page
      .getByTestId("reader-sheet-input-settings-section")
      .getByTestId("reader-tap-zone-diagram");
    await expect(sheetDiagram).toHaveAttribute("data-interactive", "false");
    await expect(sheetDiagram).toHaveAttribute(
      "data-tap-preset",
      "right-handed",
    );
    await expect(sheetDiagram).toHaveAttribute("data-reading-direction", "ltr");

    await page.getByTestId("reader-sheet-volume-key-standard").click();
    await expect(page.getByTestId("reader-input-save-status")).toHaveText(
      "操作設定を保存しました",
    );
    await expect(
      page.getByTestId("reader-sheet-volume-key-standard"),
    ).toHaveAttribute("aria-pressed", "true");

    await expect
      .poll(async () => readDefaultSettingsV3(page))
      .toEqual({
        version: 3,
        ...expectedBaseFiveSettings,
        input: {
          tapPreset: "right-handed",
          customTapGrid: expectedCustomTapGrid,
          volumeKeyPagingMode: "standard",
        },
      });

    // custom へ切替表示しても保存済み customTapGrid[0]="none" が維持されていること
    await page.getByTestId("reader-sheet-tap-preset-custom").click();
    await expect
      .poll(async () => (await readDefaultSettingsV3(page)).input.tapPreset)
      .toBe("custom");
    await expect(page.getByTestId("reader-input-save-status")).toHaveText(
      "操作設定を保存しました",
    );
    await expect(sheetDiagram.getByTestId("tap-zone-cell-0")).toHaveAttribute(
      "data-cell-action",
      "none",
    );

    // right-handed に戻して IndexedDB 確定・シート閉鎖後の即時タップ反映を確認してから TR-08 帰還
    await page.getByTestId("reader-sheet-tap-preset-right-handed").click();
    await expect
      .poll(async () => (await readDefaultSettingsV3(page)).input.tapPreset)
      .toBe("right-handed");
    await expect(page.getByTestId("reader-input-save-status")).toHaveText(
      "操作設定を保存しました",
    );
    await closeShaderSheet(page);
    await tapSurfaceRatio(page, 0.5, 0.85);
    await expect(localCanvas).toHaveAttribute("data-rendered-page", "1");
    await openHudFromCenter(page);
    await page.getByTestId("reader-back-button").click();
    await expect(page).toHaveURL(/\/$/);

    // 2. /read/volume/:volumeId (TR-02b) 経路: Drive 巻と既存 series.readerPresetJson / updatedAt をシード
    const seededSeriesUpdatedAt = 1_700_000_123_456;
    const seededSeriesPresetJson = JSON.stringify({
      version: 2,
      readingDirection: "rtl",
      spreadMode: "auto",
      splitSpreadPages: false,
      autoCrop: false,
      shader: {
        sharpness: 0.15,
        whitePoint: 0.96,
        blackPoint: 0.04,
        gamma: 1.05,
      },
    });

    await page.evaluate(
      async ({
        fileSize,
        seriesPresetJson,
        seriesUpdatedAt,
      }: {
        readonly fileSize: number;
        readonly seriesPresetJson: string;
        readonly seriesUpdatedAt: number;
      }) => {
        await new Promise<void>((resolve, reject) => {
          const request = indexedDB.open("ExLibrisDB");
          request.onerror = () => reject(request.error);
          request.onsuccess = () => {
            const idb = request.result;
            const tx = idb.transaction(
              ["driveSyncRoots", "series", "volumes"],
              "readwrite",
            );
            tx.oncomplete = () => {
              idb.close();
              resolve();
            };
            tx.onerror = () => {
              idb.close();
              reject(tx.error);
            };
            tx.objectStore("driveSyncRoots").put({
              folderId: "mock-folder-scn16",
              folderName: "SCN16書庫",
              displayName: null,
              iconPreset: "manga",
              themePreset: "amber",
              enabled: 1,
              metadataFetchEnabled: 0,
              isSecret: 0,
              addedAt: 1_700_000_000_000,
              updatedAt: 1_700_000_000_000,
              deletedAt: null,
            });
            tx.objectStore("series").put({
              id: "scn16-series-1",
              title: "操作設定シード作品",
              titleReading: "そうさせっていしーどさくひん",
              authors: ["テスト作家"],
              publisher: "",
              label: "",
              tags: [],
              synopsis: "",
              publicationStatus: "ongoing",
              knownTotalVolumes: null,
              externalIds: {},
              metadataStatus: "resolved",
              sourceTitleKeys: ["操作設定シード作品"],
              metadataLocked: false,
              representativeVolumeId: "scn16-volume-1",
              readerPresetJson: seriesPresetJson,
              lastReadAt: null,
              addedAt: 1_700_000_000_000,
              updatedAt: seriesUpdatedAt,
              deletedAt: null,
            });
            tx.objectStore("volumes").put({
              id: "scn16-volume-1",
              seriesId: "scn16-series-1",
              volumeNumber: 1,
              volumeLabel: "第01巻",
              rawFileName: "[テスト作家] 操作設定シード作品 第01巻.cbz",
              driveFileId: "scn16-drive-file-1",
              parentFolderId: "mock-folder-scn16",
              rootFolderId: "mock-folder-scn16",
              fileSize,
              md5Checksum: "md5-scn16-vol1",
              driveModifiedTime: 1_700_000_000_000,
              coverBlob: null,
              coverStatus: "pending",
              coverCropMode: "auto",
              coverPageIndex: 0,
              coverUpdatedAt: null,
              isTrashed: 0,
              addedAt: 1_700_000_000_000,
              updatedAt: 1_700_000_000_000,
            });
          };
        });
      },
      {
        fileSize: archiveBytes.byteLength,
        seriesPresetJson: seededSeriesPresetJson,
        seriesUpdatedAt: seededSeriesUpdatedAt,
      },
    );

    await page.reload();
    await waitForServicesReady(page);
    routeController.clearRequests();

    await enterWingFromEntrance(page, "mock-folder-scn16");
    await quickReadFromShelfTile(
      page,
      page.getByTestId("shelf-book-tile").first(),
    );
    await expect(page).toHaveURL(/\/read\/volume\/scn16-volume-1$/);

    const driveCanvas = page.getByTestId("reader-canvas");
    await expect(driveCanvas).toBeVisible();
    await expect(driveCanvas).toHaveAttribute("data-webgl-status", "ready");
    await expect(driveCanvas).toHaveAttribute("data-rendered-page", "0");
    await expect(page.getByTestId("reader-loading")).toHaveCount(0);
    expect(
      routeController.requests.some(
        (req) => req.fileId === "scn16-drive-file-1" && req.status === 206,
      ),
    ).toBe(true);

    await openShaderSheetFromClosedHud(page);
    await expect(page.getByTestId("reader-settings-source-badge")).toHaveText(
      "作品別設定",
    );
    await expect(page.getByTestId("shader-sharpness-slider")).toHaveValue(
      "0.15",
    );
    await expect(
      page.getByTestId("reader-sheet-tap-preset-right-handed"),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(
      page.getByTestId("reader-sheet-volume-key-standard"),
    ).toHaveAttribute("aria-pressed", "true");

    // セッション表示・画質を未保存のまま変更し、操作設定のみ即時切替
    await page.getByTestId("reader-sheet-direction-ltr").click();
    await page.getByTestId("reader-sheet-spread-single").click();
    await page.getByTestId("reader-sheet-split-spread-toggle").click();
    await page.getByTestId("reader-sheet-auto-crop-toggle").click();
    await page.getByTestId("shader-sharpness-slider").fill("0.90");
    await page.getByTestId("shader-gamma-slider").fill("1.50");

    await page.getByTestId("reader-sheet-tap-preset-left-handed").click();
    await expect(page.getByTestId("reader-input-save-status")).toHaveText(
      "操作設定を保存しました",
    );
    await page.getByTestId("reader-sheet-volume-key-inverted").click();
    await expect(page.getByTestId("reader-input-save-status")).toHaveText(
      "操作設定を保存しました",
    );

    await expect(page.getByTestId("reader-settings-source-badge")).toHaveText(
      "作品別設定",
    );

    const seriesAfterInputSave = await page.evaluate(async () => {
      const series =
        await window.__exLibrisServices?.seriesRepo?.getById("scn16-series-1");
      return {
        readerPresetJson: series?.readerPresetJson ?? null,
        updatedAt: series?.updatedAt ?? -1,
      };
    });
    expect(seriesAfterInputSave.readerPresetJson).toBe(seededSeriesPresetJson);
    expect(seriesAfterInputSave.updatedAt).toBe(seededSeriesUpdatedAt);

    await expect
      .poll(async () => readDefaultSettingsV3(page))
      .toEqual({
        version: 3,
        ...expectedBaseFiveSettings,
        input: {
          tapPreset: "left-handed",
          customTapGrid: expectedCustomTapGrid,
          volumeKeyPagingMode: "inverted",
        },
      });

    // TR-08 帰還 → 再度 TR-02b 起動で作品別設定維持＋操作設定永続化を確認
    await closeShaderSheet(page);
    await openHudFromCenter(page);
    await page.getByTestId("reader-back-button").click();
    await expect(page).toHaveURL(/\/$/);

    await quickReadFromShelfTile(
      page,
      page.getByTestId("shelf-book-tile").first(),
    );
    await expect(page).toHaveURL(/\/read\/volume\/scn16-volume-1$/);
    await expect(driveCanvas).toHaveAttribute("data-webgl-status", "ready");
    await expect(driveCanvas).toHaveAttribute("data-rendered-page", "0");

    await openShaderSheetFromClosedHud(page);
    await expect(page.getByTestId("reader-settings-source-badge")).toHaveText(
      "作品別設定",
    );
    await expect(page.getByTestId("shader-sharpness-slider")).toHaveValue(
      "0.15",
    );
    await expect(
      page.getByTestId("reader-sheet-direction-rtl"),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(
      page.getByTestId("reader-sheet-tap-preset-left-handed"),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(
      page.getByTestId("reader-sheet-volume-key-inverted"),
    ).toHaveAttribute("aria-pressed", "true");

    expect(pageErrors).toEqual([]);
  });

  test("SCN-16 ④: MockVolumeKeyBridge による Android 物理音量ボタン（off/standard/inverted・rtl/ltr 非依存・拡大中 1.0x リセット＋スライド・シート展開/エラー画面/visibilitychange/TR-08 捕捉ライフサイクル）を検証 (AC-RD-31)", async ({
    page,
  }) => {
    test.setTimeout(60_000);
    const pageErrors = trackPageErrors(page);
    await page.setViewportSize({ width: 375, height: 667 });
    await page.goto("/");
    await waitForServicesReady(page);
    await resetTestDatabase(page);

    // SCR-01 では捕捉無効
    expect(await isVolumeKeyCaptureEnabled(page)).toBe(false);
    expect(await emitMockVolumeKey(page, "down")).toBe(false);

    const fivePageArchive = buildPortraitFivePageArchive();
    const canvas = await openLocalArchive(
      page,
      fivePageArchive,
      "scn16-volume-key.cbz",
    );
    await installSlideOffsetObserver(page);

    // 1. off モード時は SCR-03 でも捕捉無効・無反応
    expect(await isVolumeKeyCaptureEnabled(page)).toBe(false);
    expect(await emitMockVolumeKey(page, "down")).toBe(false);
    expect(await emitMockVolumeKey(page, "up")).toBe(false);
    await expect(canvas).toHaveAttribute("data-rendered-page", "0");

    // 2. standard 設定へ変更: シート展開中は false、閉鎖で true 復帰
    await openShaderSheetFromClosedHud(page);
    await page.getByTestId("reader-sheet-volume-key-standard").click();
    await expect(page.getByTestId("reader-input-save-status")).toHaveText(
      "操作設定を保存しました",
    );
    expect(await isVolumeKeyCaptureEnabled(page)).toBe(false);
    expect(await emitMockVolumeKey(page, "down")).toBe(false);

    await closeShaderSheet(page);
    await expect.poll(() => isVolumeKeyCaptureEnabled(page)).toBe(true);

    // 3. standard (down=次, up=前) が RTL でスライド動作すること
    await resetSlideOffsetHistory(page);
    expect(await emitMockVolumeKey(page, "down")).toBe(true);
    await expect(canvas).toHaveAttribute("data-rendered-page", "1");
    expect((await readSlideOffsetHistory(page)).some((v) => v > 0)).toBe(true);

    await resetSlideOffsetHistory(page);
    expect(await emitMockVolumeKey(page, "up")).toBe(true);
    await expect(canvas).toHaveAttribute("data-rendered-page", "0");
    expect((await readSlideOffsetHistory(page)).some((v) => v < 0)).toBe(true);

    // 4. LTR へ切り替えても standard は綴じ方向非依存で down=次, up=前 のまま動作すること
    await openHudFromCenter(page);
    await page.getByTestId("reader-direction-button").click();
    await expect(page.getByTestId("reader-direction-button")).toHaveAttribute(
      "data-reading-direction",
      "ltr",
    );
    await closeHudFromCenter(page);

    await resetSlideOffsetHistory(page);
    expect(await emitMockVolumeKey(page, "down")).toBe(true);
    await expect(canvas).toHaveAttribute("data-rendered-page", "1");
    expect((await readSlideOffsetHistory(page)).some((v) => v < 0)).toBe(true);

    await resetSlideOffsetHistory(page);
    expect(await emitMockVolumeKey(page, "up")).toBe(true);
    await expect(canvas).toHaveAttribute("data-rendered-page", "0");
    expect((await readSlideOffsetHistory(page)).some((v) => v > 0)).toBe(true);

    // 5. ReaderShaderSheet 展開で即座に false → inverted 選択 → 閉鎖で true 復帰
    await openShaderSheetFromClosedHud(page);
    await expect.poll(() => isVolumeKeyCaptureEnabled(page)).toBe(false);
    await page.getByTestId("reader-sheet-volume-key-inverted").click();
    await expect(page.getByTestId("reader-input-save-status")).toHaveText(
      "操作設定を保存しました",
    );
    expect(await isVolumeKeyCaptureEnabled(page)).toBe(false);
    await closeShaderSheet(page);
    await expect.poll(() => isVolumeKeyCaptureEnabled(page)).toBe(true);

    // 6. inverted (up=次, down=前) が LTR・RTL どちらでも綴じ方向非依存で動作すること
    expect(await emitMockVolumeKey(page, "up")).toBe(true);
    await expect(canvas).toHaveAttribute("data-rendered-page", "1");
    expect(await emitMockVolumeKey(page, "down")).toBe(true);
    await expect(canvas).toHaveAttribute("data-rendered-page", "0");

    await openHudFromCenter(page);
    await page.getByTestId("reader-direction-button").click();
    await expect(page.getByTestId("reader-direction-button")).toHaveAttribute(
      "data-reading-direction",
      "rtl",
    );
    await closeHudFromCenter(page);

    expect(await emitMockVolumeKey(page, "up")).toBe(true);
    await expect(canvas).toHaveAttribute("data-rendered-page", "1");
    expect(await emitMockVolumeKey(page, "down")).toBe(true);
    await expect(canvas).toHaveAttribute("data-rendered-page", "0");

    // 7. 拡大中 (zoom > 1.0) の音量ボタン押下で 1.0x 自動リセット＋スライドページめくり
    await doubleTapCenterZoom2x(page, canvas);
    await resetSlideOffsetHistory(page);
    expect(await emitMockVolumeKey(page, "up")).toBe(true);
    await expect(canvas).toHaveAttribute("data-zoom", "1.00");
    await expect(page.getByTestId("reader-zoom-reset-pill")).toHaveCount(0);
    await expect(canvas).toHaveAttribute("data-rendered-page", "1");
    expect((await readSlideOffsetHistory(page)).some((v) => v > 0)).toBe(true);

    // 8. visibilitychange (hidden -> false / visible -> true) 捕捉ライフサイクル
    try {
      await setDocumentVisibility(page, "hidden");
      await expect.poll(() => isVolumeKeyCaptureEnabled(page)).toBe(false);
      expect(await emitMockVolumeKey(page, "up")).toBe(false);
      await expect(canvas).toHaveAttribute("data-rendered-page", "1");
    } finally {
      await setDocumentVisibility(page, "visible");
    }
    await expect.poll(() => isVolumeKeyCaptureEnabled(page)).toBe(true);
    expect(await emitMockVolumeKey(page, "up")).toBe(true);
    await expect(canvas).toHaveAttribute("data-rendered-page", "2");

    // 9. TR-08 退場 (SCR-01 帰還) で即座に false に戻ること
    await openHudFromCenter(page);
    await page.getByTestId("reader-back-button").click();
    await expect(page).toHaveURL(/\/$/);
    await expect.poll(() => isVolumeKeyCaptureEnabled(page)).toBe(false);
    expect(await emitMockVolumeKey(page, "up")).toBe(false);

    // 10. volumeKeyPagingMode="inverted" のまま破損アーカイブ読込致命エラー画面 (CORRUPT_ZIP) で false 維持
    await expect
      .poll(
        async () =>
          (await readDefaultSettingsV3(page)).input.volumeKeyPagingMode,
      )
      .toBe("inverted");
    await page.getByTestId("local-zip-file-input").setInputFiles({
      name: "scn16-corrupt.cbz",
      mimeType: "application/x-cbz",
      buffer: Buffer.from(buildCorruptZipBytes()),
    });
    await expect(page).toHaveURL(/\/read\/local$/);
    await expect(page.getByTestId("reader-error-view")).toBeVisible();
    await expect(page.getByTestId("reader-error-code")).toContainText(
      "CORRUPT_ZIP",
    );
    await expect.poll(() => isVolumeKeyCaptureEnabled(page)).toBe(false);
    expect(await emitMockVolumeKey(page, "up")).toBe(false);

    await page.getByTestId("reader-error-back-button").click();
    await expect(page).toHaveURL(/\/$/);
    await expect.poll(() => isVolumeKeyCaptureEnabled(page)).toBe(false);

    expect(pageErrors).toEqual([]);
  });
});
