import { expect, test, type Locator, type Page } from "@playwright/test";
import type { MockAppBridge } from "../../src/bridges/app/mockAppBridge";
import { buildSyntheticZip } from "../../src/engine/zip/__fixtures__/zipBuilder";
import {
  buildSyntheticMixedSpreadArchive,
  createSplitColorPng,
  createSyntheticPng,
  encodeRgbaPng,
  readPngPixelAtRatio,
  resetTestDatabase,
  trackPageErrors,
  waitForServicesReady,
} from "./helpers";

function buildSlideZoomFivePageArchive(): Uint8Array {
  const pageSpecs: readonly {
    readonly name: string;
    readonly rgba: readonly [number, number, number, number];
  }[] = [
    { name: "001.png", rgba: [255, 0, 0, 255] }, // 0: 赤
    { name: "002.png", rgba: [0, 255, 0, 255] }, // 1: 緑
    { name: "003.png", rgba: [0, 0, 255, 255] }, // 2: 青
    { name: "004.png", rgba: [255, 255, 0, 255] }, // 3: 黄
    { name: "005.png", rgba: [0, 255, 255, 255] }, // 4: シアン
  ];

  return buildSyntheticZip({
    entries: pageSpecs.map((page) => ({
      name: page.name,
      data: createSyntheticPng(page.rgba, 320, 200),
      compressionMethod: 0,
    })),
  });
}

function buildSplitAndTempSpreadSlideArchive(): Uint8Array {
  const pages: readonly { readonly name: string; readonly data: Uint8Array }[] =
    [
      {
        name: "001.png",
        data: createSyntheticPng([255, 0, 0, 255], 64, 96),
      }, // 0: 縦(赤)
      {
        name: "002.png",
        data: createSyntheticPng([0, 255, 0, 255], 64, 96),
      }, // 1: 縦(緑)
      {
        name: "003.png",
        data: createSplitColorPng(
          [0, 0, 255, 255],
          [255, 255, 0, 255],
          320,
          200,
        ),
      }, // 2: 横長半裁(左=青, 右=黄)
      {
        name: "004.png",
        data: createSplitColorPng(
          [0, 255, 255, 255],
          [255, 0, 255, 255],
          320,
          200,
        ),
      }, // 3: 横長半裁(左=シアン, 右=マゼンタ)
    ];
  return buildSyntheticZip({
    entries: pages.map((page) => ({
      name: page.name,
      data: page.data,
      compressionMethod: 0,
    })),
  });
}

function createQuadrantPatternLandscapePng(): Uint8Array {
  return encodeRgbaPng(320, 200, (x, y) => {
    if (x < 80 && y < 50) {
      return [255, 255, 0, 255]; // 左上コーナーマーカー: 黄
    }
    if (x < 160 && y < 100) {
      return [255, 0, 0, 255]; // 左上: 赤
    }
    if (x >= 160 && y < 100) {
      return [0, 255, 0, 255]; // 右上: 緑
    }
    if (x < 160 && y >= 100) {
      return [0, 0, 255, 255]; // 左下: 青
    }
    return [255, 0, 255, 255]; // 右下: マゼンタ
  });
}

function buildPatternedZoomArchive(): Uint8Array {
  return buildSyntheticZip({
    entries: [
      {
        name: "001_pattern.png",
        data: createQuadrantPatternLandscapePng(),
        compressionMethod: 0,
      },
      {
        name: "002.png",
        data: createSyntheticPng([0, 255, 0, 255], 320, 200),
        compressionMethod: 0,
      },
      {
        name: "003.png",
        data: createSyntheticPng([0, 0, 255, 255], 320, 200),
        compressionMethod: 0,
      },
    ],
  });
}

async function openLocalArchive(
  page: Page,
  archiveBytes: Uint8Array,
  fileName: string,
): Promise<Locator> {
  await page.getByTestId("local-zip-file-input").setInputFiles({
    name: fileName,
    mimeType: "application/x-cbz",
    buffer: Buffer.from(archiveBytes),
  });
  await expect(page).toHaveURL(/\/read\/local$/);
  const canvas = page.getByTestId("reader-canvas");
  await expect(canvas).toBeVisible();
  await expect(canvas).toHaveAttribute("data-webgl-status", "ready");
  await expect(canvas).toHaveAttribute("data-rendered-page", "0");
  await expect(page.getByTestId("reader-loading")).toBeHidden();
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

async function ensureHudOpen(page: Page): Promise<void> {
  const hudTop = page.getByTestId("reader-hud-top");
  if ((await hudTop.count()) === 0 || !(await hudTop.isVisible())) {
    const box = await getSurfaceBox(page);
    await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.45);
    await expect(hudTop).toBeVisible();
  }
}

async function ensureHudClosed(page: Page): Promise<void> {
  const hudTop = page.getByTestId("reader-hud-top");
  if ((await hudTop.count()) > 0 && (await hudTop.isVisible())) {
    const box = await getSurfaceBox(page);
    await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.45);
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

async function doubleTapAt(
  page: Page,
  x: number,
  y: number,
  delayMs = 12,
): Promise<number> {
  return page.evaluate(
    async ({ tapX, tapY, gapMs }) => {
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
            clientX: tapX,
            clientY: tapY,
          }),
        );
      };
      dispatchPointer("pointerdown");
      dispatchPointer("pointerup");
      const firstUpMs = performance.now();
      await new Promise<void>((resolve) => {
        window.setTimeout(resolve, gapMs);
      });
      dispatchPointer("pointerdown");
      dispatchPointer("pointerup");
      const secondUpMs = performance.now();
      return secondUpMs - firstUpMs;
    },
    { tapX: x, tapY: y, gapMs: delayMs },
  );
}

interface DeterministicDragStep {
  readonly x: number;
  readonly y: number;
  readonly delayBeforeMs?: number;
}

async function dispatchDeterministicPointerDrag(
  page: Page,
  startX: number,
  startY: number,
  steps: readonly DeterministicDragStep[],
  releaseDelayMs = 0,
): Promise<void> {
  await page.evaluate(
    async ({ sX, sY, dragSteps, relDelay }) => {
      const surface = document.querySelector(
        '[data-testid="reader-interaction-surface"]',
      );
      if (!surface) {
        throw new Error("reader-interaction-surface not found");
      }
      const dispatchPointer = (
        eventType: "pointerdown" | "pointermove" | "pointerup",
        clientX: number,
        clientY: number,
      ): void => {
        surface.dispatchEvent(
          new PointerEvent(eventType, {
            bubbles: true,
            cancelable: true,
            pointerId: 1,
            pointerType: "touch",
            isPrimary: true,
            clientX,
            clientY,
          }),
        );
      };
      dispatchPointer("pointerdown", sX, sY);
      let lastX = sX;
      let lastY = sY;
      for (const step of dragSteps) {
        if ((step.delayBeforeMs ?? 0) > 0) {
          await new Promise<void>((resolve) => {
            window.setTimeout(resolve, step.delayBeforeMs);
          });
        }
        dispatchPointer("pointermove", step.x, step.y);
        lastX = step.x;
        lastY = step.y;
      }
      if (relDelay > 0) {
        await new Promise<void>((resolve) => {
          window.setTimeout(resolve, relDelay);
        });
      }
      dispatchPointer("pointerup", lastX, lastY);
    },
    { sX: startX, sY: startY, dragSteps: steps, relDelay: releaseDelayMs },
  );
}

async function measureSingleTapArbitrationDelay(
  page: Page,
  x: number,
  y: number,
): Promise<{
  readonly immediatePage: string | null;
  readonly immediateFilmstrip: string | null;
  readonly slideStartDelayMs: number;
}> {
  return page.evaluate(
    async ({ tapX, tapY }) => {
      const surface = document.querySelector(
        '[data-testid="reader-interaction-surface"]',
      );
      const canvas = document.querySelector('[data-testid="reader-canvas"]');
      if (!surface || !canvas) {
        throw new Error("reader interaction surface or canvas not found");
      }
      let startMs = 0;
      let initialPage: string | null = null;
      const delayPromise = new Promise<number>((resolve, reject) => {
        const timeoutId = window.setTimeout(() => {
          observer.disconnect();
          reject(
            new Error(
              "Timed out waiting for single-tap arbitration slide start",
            ),
          );
        }, 3000);
        const observer = new MutationObserver(() => {
          const active = canvas.getAttribute("data-filmstrip-active");
          const offset = canvas.getAttribute("data-slide-offset-px");
          const renderedPage = canvas.getAttribute("data-rendered-page");
          if (
            active === "true" ||
            (offset !== null && offset !== "0") ||
            (initialPage !== null && renderedPage !== initialPage)
          ) {
            window.clearTimeout(timeoutId);
            observer.disconnect();
            resolve(performance.now() - startMs);
          }
        });
        observer.observe(canvas, {
          attributes: true,
          attributeFilter: [
            "data-filmstrip-active",
            "data-slide-offset-px",
            "data-rendered-page",
          ],
        });
      });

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
            clientX: tapX,
            clientY: tapY,
          }),
        );
      };
      dispatchPointer("pointerdown");
      dispatchPointer("pointerup");
      startMs = performance.now();
      const immediatePage = canvas.getAttribute("data-rendered-page");
      initialPage = immediatePage;
      const immediateFilmstrip = canvas.getAttribute("data-filmstrip-active");
      const slideStartDelayMs = await delayPromise;
      return {
        immediatePage,
        immediateFilmstrip,
        slideStartDelayMs,
      };
    },
    { tapX: x, tapY: y },
  );
}

async function dispatchDistantTwoTaps(
  page: Page,
  firstX: number,
  firstY: number,
  secondX: number,
  secondY: number,
): Promise<{
  readonly intervalMs: number;
  readonly flushedOnSecondTap: boolean;
}> {
  return page.evaluate(
    async ({ x1, y1, x2, y2 }) => {
      const surface = document.querySelector(
        '[data-testid="reader-interaction-surface"]',
      );
      const canvas = document.querySelector('[data-testid="reader-canvas"]');
      if (!surface || !canvas) {
        throw new Error("reader interaction surface or canvas not found");
      }
      const initialPage = canvas.getAttribute("data-rendered-page");
      const dispatchPointer = (
        eventType: "pointerdown" | "pointerup",
        clientX: number,
        clientY: number,
      ): void => {
        surface.dispatchEvent(
          new PointerEvent(eventType, {
            bubbles: true,
            cancelable: true,
            pointerId: 1,
            pointerType: "touch",
            isPrimary: true,
            clientX,
            clientY,
          }),
        );
      };

      dispatchPointer("pointerdown", x1, y1);
      dispatchPointer("pointerup", x1, y1);
      const firstUpMs = performance.now();
      await new Promise<void>((resolve) => {
        window.setTimeout(resolve, 32);
      });

      const flushPromise = new Promise<boolean>((resolve) => {
        const timeoutId = window.setTimeout(() => {
          observer.disconnect();
          resolve(false);
        }, 220);
        const observer = new MutationObserver(() => {
          const active = canvas.getAttribute("data-filmstrip-active");
          const offset = canvas.getAttribute("data-slide-offset-px");
          const renderedPage = canvas.getAttribute("data-rendered-page");
          if (
            active === "true" ||
            (offset !== null && offset !== "0") ||
            renderedPage !== initialPage
          ) {
            window.clearTimeout(timeoutId);
            observer.disconnect();
            resolve(performance.now() - firstUpMs < 260);
          }
        });
        observer.observe(canvas, {
          attributes: true,
          attributeFilter: [
            "data-filmstrip-active",
            "data-slide-offset-px",
            "data-rendered-page",
          ],
        });
      });

      dispatchPointer("pointerdown", x2, y2);
      dispatchPointer("pointerup", x2, y2);
      const secondUpMs = performance.now();
      const flushedOnSecondTap = await flushPromise;
      return {
        intervalMs: secondUpMs - firstUpMs,
        flushedOnSecondTap,
      };
    },
    { x1: firstX, y1: firstY, x2: secondX, y2: secondY },
  );
}

async function triggerMidSlideKeyInterruption(
  page: Page,
  key: "ArrowLeft" | "ArrowRight",
  expectedStartPage: string,
): Promise<{
  readonly sawMidSlideFilmstrip: boolean;
  readonly pageBeforeSecondPress: string | null;
}> {
  return page.evaluate(
    async ({ keyName, startPage }) => {
      const canvas = document.querySelector('[data-testid="reader-canvas"]');
      if (!canvas) {
        throw new Error("reader-canvas not found");
      }
      if (canvas.getAttribute("data-rendered-page") !== startPage) {
        throw new Error(
          `Expected start page ${startPage}, got ${canvas.getAttribute("data-rendered-page")}`,
        );
      }
      const interruptPromise = new Promise<{
        readonly sawMidSlideFilmstrip: boolean;
        readonly pageBeforeSecondPress: string | null;
      }>((resolve, reject) => {
        const timeoutId = window.setTimeout(() => {
          observer.disconnect();
          reject(
            new Error(
              `Timed out waiting for mid-slide filmstrip on ${keyName}`,
            ),
          );
        }, 2500);
        const observer = new MutationObserver(() => {
          if (canvas.getAttribute("data-filmstrip-active") === "true") {
            const pageBeforeSecondPress =
              canvas.getAttribute("data-rendered-page");
            window.clearTimeout(timeoutId);
            observer.disconnect();
            window.dispatchEvent(
              new KeyboardEvent("keydown", {
                key: keyName,
                bubbles: true,
                cancelable: true,
              }),
            );
            resolve({
              sawMidSlideFilmstrip: true,
              pageBeforeSecondPress,
            });
          }
        });
        observer.observe(canvas, {
          attributes: true,
          attributeFilter: ["data-filmstrip-active", "data-rendered-page"],
        });
      });

      window.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: keyName,
          bubbles: true,
          cancelable: true,
        }),
      );
      return interruptPromise;
    },
    { keyName: key, startPage: expectedStartPage },
  );
}

async function ensureZoom2x(page: Page, canvas: Locator): Promise<void> {
  const box = await getSurfaceBox(page);
  const currentZoom = await canvas.getAttribute("data-zoom");
  if (currentZoom !== "2.00") {
    await page.evaluate(
      () =>
        new Promise<void>((resolve) => {
          requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
        }),
    );
    await doubleTapAt(page, box.x + box.width * 0.5, box.y + box.height * 0.5);
    await expect(canvas).toHaveAttribute("data-zoom", "2.00");
    await expect(page.getByTestId("reader-zoom-reset-pill")).toBeVisible();
  }
}

function expectRed(rgb: { r: number; g: number; b: number }): void {
  expect(rgb.r).toBeGreaterThan(200);
  expect(rgb.g).toBeLessThan(30);
  expect(rgb.b).toBeLessThan(30);
}

function expectGreen(rgb: { r: number; g: number; b: number }): void {
  expect(rgb.g).toBeGreaterThan(200);
  expect(rgb.r).toBeLessThan(30);
  expect(rgb.b).toBeLessThan(30);
}

function expectBlue(rgb: { r: number; g: number; b: number }): void {
  expect(rgb.b).toBeGreaterThan(200);
  expect(rgb.r).toBeLessThan(30);
  expect(rgb.g).toBeLessThan(30);
}

function expectYellow(rgb: { r: number; g: number; b: number }): void {
  expect(rgb.r).toBeGreaterThan(200);
  expect(rgb.g).toBeGreaterThan(200);
  expect(rgb.b).toBeLessThan(30);
}

function expectMagenta(rgb: { r: number; g: number; b: number }): void {
  expect(rgb.r).toBeGreaterThan(200);
  expect(rgb.g).toBeLessThan(30);
  expect(rgb.b).toBeGreaterThan(200);
}

function expectBlackGutter(rgb: { r: number; g: number; b: number }): void {
  expect(rgb.r).toBeLessThan(20);
  expect(rgb.g).toBeLessThan(20);
  expect(rgb.b).toBeLessThan(20);
}

async function installSlideOffsetObserver(page: Page): Promise<void> {
  await page.evaluate(() => {
    const win = window as unknown as {
      __scn15SlideHistory?: number[];
      __scn15SlideObserver?: MutationObserver;
    };
    win.__scn15SlideObserver?.disconnect();
    const history: number[] = [];
    win.__scn15SlideHistory = history;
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
    win.__scn15SlideObserver = observer;
  });
}

async function resetSlideOffsetHistory(page: Page): Promise<void> {
  await page.evaluate(() => {
    const win = window as unknown as { __scn15SlideHistory?: number[] };
    if (win.__scn15SlideHistory) {
      win.__scn15SlideHistory.length = 0;
    }
  });
}

async function readSlideOffsetHistory(page: Page): Promise<readonly number[]> {
  return page.evaluate(() => {
    const win = window as unknown as { __scn15SlideHistory?: number[] };
    return [...(win.__scn15SlideHistory ?? [])];
  });
}

async function dispatchTwoFingerPointer(
  page: Page,
  type: "pointerdown" | "pointermove" | "pointerup",
  pointerId: number,
  clientX: number,
  clientY: number,
  isPrimary = pointerId === 1,
): Promise<void> {
  await page.evaluate(
    ({ eventType, id, x, y, primary }) => {
      const surface = document.querySelector(
        '[data-testid="reader-interaction-surface"]',
      );
      if (!surface) {
        throw new Error("reader-interaction-surface not found");
      }
      surface.dispatchEvent(
        new PointerEvent(eventType, {
          bubbles: true,
          cancelable: true,
          pointerId: id,
          pointerType: "touch",
          isPrimary: primary,
          clientX: x,
          clientY: y,
        }),
      );
    },
    {
      eventType: type,
      id: pointerId,
      x: clientX,
      y: clientY,
      primary: isPrimary,
    },
  );
}

async function dispatchCtrlWheel(
  page: Page,
  clientX: number,
  clientY: number,
  deltaY: number,
): Promise<boolean> {
  return page.evaluate(
    ({ x, y, dy }) => {
      const surface = document.querySelector(
        '[data-testid="reader-interaction-surface"]',
      );
      if (!surface) {
        throw new Error("reader-interaction-surface not found");
      }
      const event = new WheelEvent("wheel", {
        bubbles: true,
        cancelable: true,
        ctrlKey: true,
        deltaY: dy,
        clientX: x,
        clientY: y,
      });
      surface.dispatchEvent(event);
      return event.defaultPrevented;
    },
    { x: clientX, y: clientY, dy: deltaY },
  );
}

test.describe("SCN-15: Kindle風指追従スライドめくり＆ピンチ/ダブルタップ拡大・パン・戻る優先度2.5結合検証", () => {
  test("SCN-15 ①: 16:10合成CBZ(375×667・1280×800単頁強制)での指追従スライド黒ガター実ピクセル、閾値/フリック/逆フリック/端ラバーバンドを検証 (AC-GL-11, AC-RD-26)", async ({
    page,
  }) => {
    test.setTimeout(60_000);
    const pageErrors = trackPageErrors(page);
    await page.setViewportSize({ width: 375, height: 667 });
    await page.goto("/");
    await waitForServicesReady(page);
    await resetTestDatabase(page);

    const archiveBytes = buildSlideZoomFivePageArchive();
    const canvas = await openLocalArchive(
      page,
      archiveBytes,
      "scn15-filmstrip-rtl.cbz",
    );

    // L1(5枚)に 0..4 全ページをウォームしてから 0 へ戻し、隣接スロットを即時描画可能にする
    for (let nextPage = 1; nextPage <= 4; nextPage += 1) {
      await page.keyboard.press("ArrowLeft");
      await expect(canvas).toHaveAttribute(
        "data-rendered-page",
        String(nextPage),
      );
    }
    for (let prevPage = 3; prevPage >= 0; prevPage -= 1) {
      await page.keyboard.press("ArrowRight");
      await expect(canvas).toHaveAttribute(
        "data-rendered-page",
        String(prevPage),
      );
    }
    await expect(page.getByTestId("reader-loading")).toBeHidden();

    const portraitBox = await getSurfaceBox(page);
    const midY = portraitBox.y + portraitBox.height * 0.5;

    // 1. 375×667 右開き(rtl)ドラッグ途中で [左隣: 緑 | 純黒ガター | 現在: 赤] の3領域実ピクセルを検証
    await page.mouse.move(portraitBox.x + 40, midY);
    await page.mouse.down();
    await page.mouse.move(portraitBox.x + 56, midY);
    await page.mouse.move(portraitBox.x + 100, midY, { steps: 4 }); // dx = +60px (< 22% of 375 = 82.5px)
    const afterDragMoveMs = await page.evaluate(() => performance.now());

    await expect(canvas).toHaveAttribute("data-filmstrip-active", "true");
    const dragOffsetPortrait = Number(
      await canvas.getAttribute("data-slide-offset-px"),
    );
    expect(dragOffsetPortrait).toBeGreaterThan(20);
    expect(dragOffsetPortrait).toBeLessThan(80);

    const portraitGutterPx = Math.min(24, Math.round(375 * 0.02));
    const portraitShot = await canvas.screenshot();
    const leftRatioPortrait = (dragOffsetPortrait - portraitGutterPx) / 2 / 375;
    const gutterRatioPortrait =
      (dragOffsetPortrait - portraitGutterPx / 2) / 375;
    const currentRatioPortrait =
      (dragOffsetPortrait + (375 - dragOffsetPortrait) * 0.5) / 375;

    expectGreen(readPngPixelAtRatio(portraitShot, leftRatioPortrait, 0.5));
    expectBlackGutter(
      readPngPixelAtRatio(portraitShot, gutterRatioPortrait, 0.5),
    );
    expectRed(readPngPixelAtRatio(portraitShot, currentRatioPortrait, 0.5));

    // 2. < 22% 緩慢ドラッグ復帰（速度ウィンドウ 100ms 経過後リリースで元ページ 0 へスナップ復帰）
    await waitAtLeastFrom(page, afterDragMoveMs, 120);
    await page.mouse.up();
    await expect(canvas).toHaveAttribute("data-filmstrip-active", "false");
    await expect(canvas).toHaveAttribute("data-slide-offset-px", "0");
    await expect(canvas).toHaveAttribute("data-rendered-page", "0");

    // 3. 先頭ページ(0) 端方向へのドラッグで減衰ラバーバンド (|slideOffsetPx| <= ceil(375 * 0.09) + 2) → 離すと 0 復帰
    await page.mouse.move(portraitBox.x + 260, midY);
    await page.mouse.down();
    await page.mouse.move(portraitBox.x + 100, midY, { steps: 5 });
    await expect(canvas).toHaveAttribute("data-filmstrip-active", "true");
    const headRubberOffset = Number(
      await canvas.getAttribute("data-slide-offset-px"),
    );
    expect(headRubberOffset).toBeLessThan(0);
    expect(Math.abs(headRubberOffset)).toBeLessThanOrEqual(
      Math.ceil(375 * 0.09) + 2,
    );
    await page.mouse.up();
    await expect(canvas).toHaveAttribute("data-filmstrip-active", "false");
    await expect(canvas).toHaveAttribute("data-slide-offset-px", "0");
    await expect(canvas).toHaveAttribute("data-rendered-page", "0");

    // 4. >= 22% 緩慢ドラッグ確定（次頁 0 -> 1 および前頁 1 -> 0 -> 1）
    await page.mouse.move(portraitBox.x + 40, midY);
    await page.mouse.down();
    await page.mouse.move(portraitBox.x + 155, midY, { steps: 5 }); // dx = +115 >= 82.5
    const slowCommitMoveMs = await page.evaluate(() => performance.now());
    await waitAtLeastFrom(page, slowCommitMoveMs, 120);
    await page.evaluate(() => {
      const win = window as unknown as {
        __scn15FlickerObserver?: MutationObserver;
        __scn15StaleAtZero?: string | null;
      };
      win.__scn15StaleAtZero = null;
      const canvas = document.querySelector('[data-testid="reader-canvas"]');
      if (!canvas) {
        throw new Error("reader-canvas not found");
      }
      let sawNonZeroOffset =
        canvas.getAttribute("data-slide-offset-px") !== "0";
      const observer = new MutationObserver(() => {
        const offset = canvas.getAttribute("data-slide-offset-px");
        const renderedPage = canvas.getAttribute("data-rendered-page");
        if (offset !== null && offset !== "0") {
          sawNonZeroOffset = true;
          return;
        }
        if (
          sawNonZeroOffset &&
          offset === "0" &&
          renderedPage !== null &&
          renderedPage !== "1"
        ) {
          win.__scn15StaleAtZero = `${renderedPage}@offset=0`;
        }
      });
      observer.observe(canvas, {
        attributes: true,
        attributeFilter: ["data-rendered-page", "data-slide-offset-px"],
      });
      win.__scn15FlickerObserver = observer;
    });
    await page.mouse.up();
    await expect(canvas).toHaveAttribute("data-rendered-page", "1");
    await expect(canvas).toHaveAttribute("data-slide-offset-px", "0");
    await expect(canvas).toHaveAttribute("data-filmstrip-active", "false");
    const staleAtZero = await page.evaluate(() => {
      const win = window as unknown as {
        __scn15FlickerObserver?: MutationObserver;
        __scn15StaleAtZero?: string | null;
      };
      win.__scn15FlickerObserver?.disconnect();
      win.__scn15FlickerObserver = undefined;
      return win.__scn15StaleAtZero ?? null;
    });
    expect(staleAtZero).toBeNull();

    await page.mouse.move(portraitBox.x + 260, midY);
    await page.mouse.down();
    await page.mouse.move(portraitBox.x + 145, midY, { steps: 5 }); // dx = -115 <= -82.5
    const slowPrevCommitMs = await page.evaluate(() => performance.now());
    await waitAtLeastFrom(page, slowPrevCommitMs, 120);
    await page.mouse.up();
    await expect(canvas).toHaveAttribute("data-rendered-page", "0");

    await page.mouse.move(portraitBox.x + 40, midY);
    await page.mouse.down();
    await page.mouse.move(portraitBox.x + 155, midY, { steps: 5 });
    const slowReNextCommitMs = await page.evaluate(() => performance.now());
    await waitAtLeastFrom(page, slowReNextCommitMs, 120);
    await page.mouse.up();
    await expect(canvas).toHaveAttribute("data-rendered-page", "1");

    // 5. 高速フリック (>= 0.45 px/ms && >= 24px, < 22%) で次ページ確定 (1 -> 2)
    await dispatchDeterministicPointerDrag(page, portraitBox.x + 80, midY, [
      { x: portraitBox.x + 145, y: midY, delayBeforeMs: 12 }, // dx = +65px (< 82.5px)
    ]);
    await expect(canvas).toHaveAttribute("data-rendered-page", "2");
    await expect(canvas).toHaveAttribute("data-slide-offset-px", "0");

    // 6. >= 22% まで引いた後、強い逆フリックで取消復帰 (Page 2 維持)
    await dispatchDeterministicPointerDrag(page, portraitBox.x + 40, midY, [
      { x: portraitBox.x + 125, y: midY, delayBeforeMs: 8 },
      { x: portraitBox.x + 210, y: midY, delayBeforeMs: 8 }, // dx = +170
      { x: portraitBox.x + 205, y: midY, delayBeforeMs: 120 }, // 100ms ウィンドウクリア後のアンカー
      { x: portraitBox.x + 135, y: midY, delayBeforeMs: 12 }, // 依然 dx = +95 (>= 82.5) だが強逆フリック (-70px)
    ]);
    await expect(canvas).toHaveAttribute("data-slide-offset-px", "0");
    await expect(canvas).toHaveAttribute("data-filmstrip-active", "false");
    await expect(canvas).toHaveAttribute("data-rendered-page", "2");

    // 7. 最終ページ(4) へ進み、端方向ドラッグで減衰ラバーバンド → 0 復帰
    await page.keyboard.press("ArrowLeft");
    await expect(canvas).toHaveAttribute("data-rendered-page", "3");
    await page.keyboard.press("ArrowLeft");
    await expect(canvas).toHaveAttribute("data-rendered-page", "4");

    await page.mouse.move(portraitBox.x + 40, midY);
    await page.mouse.down();
    await page.mouse.move(portraitBox.x + 220, midY, { steps: 5 });
    await expect(canvas).toHaveAttribute("data-filmstrip-active", "true");
    const tailRubberOffset = Number(
      await canvas.getAttribute("data-slide-offset-px"),
    );
    expect(tailRubberOffset).toBeGreaterThan(0);
    expect(tailRubberOffset).toBeLessThanOrEqual(Math.ceil(375 * 0.09) + 2);
    await page.mouse.up();
    await expect(canvas).toHaveAttribute("data-slide-offset-px", "0");
    await expect(canvas).toHaveAttribute("data-rendered-page", "4");

    // 8. 1280×800（単頁強制・16:10ゼロレターボックス）での3領域ピクセル検証＆>=22%確定
    await page.setViewportSize({ width: 1280, height: 800 });
    await openShaderSheet(page);
    await page.getByTestId("reader-sheet-spread-single").click();
    await closeShaderSheet(page);
    await ensureHudOpen(page);
    await page.getByTestId("reader-seekbar").evaluate((el) => {
      const input = el as HTMLInputElement;
      const setter = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )?.set;
      setter?.call(input, "0");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await expect(canvas).toHaveAttribute("data-rendered-page", "0");
    await ensureHudClosed(page);

    const wideBox = await getSurfaceBox(page);
    const wideMidY = wideBox.y + wideBox.height * 0.5;
    await page.mouse.move(wideBox.x + 100, wideMidY);
    await page.mouse.down();
    await page.mouse.move(wideBox.x + 120, wideMidY);
    await page.mouse.move(wideBox.x + 300, wideMidY, { steps: 5 }); // dx = +200 (< 22% of 1280 = 281.6px)
    const afterWideMoveMs = await page.evaluate(() => performance.now());

    await expect(canvas).toHaveAttribute("data-filmstrip-active", "true");
    const dragOffsetWide = Number(
      await canvas.getAttribute("data-slide-offset-px"),
    );
    expect(dragOffsetWide).toBeGreaterThan(100);
    expect(dragOffsetWide).toBeLessThan(280);

    const wideGutterPx = Math.min(24, Math.round(1280 * 0.02));
    expect(wideGutterPx).toBe(24);
    const wideShot = await canvas.screenshot();
    const leftRatioWide = (dragOffsetWide - wideGutterPx) / 2 / 1280;
    const gutterRatioWide = (dragOffsetWide - wideGutterPx / 2) / 1280;
    const currentRatioWide =
      (dragOffsetWide + (1280 - dragOffsetWide) * 0.5) / 1280;

    expectGreen(readPngPixelAtRatio(wideShot, leftRatioWide, 0.5));
    expectBlackGutter(readPngPixelAtRatio(wideShot, gutterRatioWide, 0.5));
    expectRed(readPngPixelAtRatio(wideShot, currentRatioWide, 0.5));
    // 16:10 ゼロレターボックス確認（上下端でも赤）
    expectRed(readPngPixelAtRatio(wideShot, currentRatioWide, 0.05));
    expectRed(readPngPixelAtRatio(wideShot, currentRatioWide, 0.95));

    await waitAtLeastFrom(page, afterWideMoveMs, 120);
    await page.mouse.up();
    await expect(canvas).toHaveAttribute("data-slide-offset-px", "0");
    await expect(canvas).toHaveAttribute("data-rendered-page", "0");

    // 1280×800 で >= 22% ドラッグ確定 (0 -> 1)
    await page.mouse.move(wideBox.x + 100, wideMidY);
    await page.mouse.down();
    await page.mouse.move(wideBox.x + 440, wideMidY, { steps: 6 }); // dx = +340 (>= 281.6)
    const wideCommitMs = await page.evaluate(() => performance.now());
    await waitAtLeastFrom(page, wideCommitMs, 120);
    await page.mouse.up();
    await expect(canvas).toHaveAttribute("data-rendered-page", "1");

    expect(pageErrors).toEqual([]);
  });

  test("SCN-15 ②: ltr反転対称性・見開き(spreadHistory非破壊往復)・1ページずらし・半裁(1/2↔2/2・前後頁)・一時見開き(自動解除後スロット)でのスライド整合を検証 (AC-GL-11, AC-RD-26)", async ({
    page,
  }) => {
    test.setTimeout(60_000);
    const pageErrors = trackPageErrors(page);
    await page.setViewportSize({ width: 375, height: 667 });
    await page.goto("/");
    await waitForServicesReady(page);
    await resetTestDatabase(page);

    // Part A: ltr（左開き）対称性検証
    const canvas = await openLocalArchive(
      page,
      buildSlideZoomFivePageArchive(),
      "scn15-ltr-symmetry.cbz",
    );
    await page.keyboard.press("ArrowLeft");
    await expect(canvas).toHaveAttribute("data-rendered-page", "1");
    await page.keyboard.press("ArrowRight");
    await expect(canvas).toHaveAttribute("data-rendered-page", "0");

    await ensureHudOpen(page);
    await page.getByTestId("reader-direction-button").click();
    await expect(page.getByTestId("reader-direction-button")).toHaveText(
      "左開き",
    );
    await ensureHudClosed(page);

    const portraitBox = await getSurfaceBox(page);
    const pMidY = portraitBox.y + portraitBox.height * 0.5;

    // ltr Page 0 で左→右 (prev 方向) はラバーバンド復帰
    await page.mouse.move(portraitBox.x + 80, pMidY);
    await page.mouse.down();
    await page.mouse.move(portraitBox.x + 240, pMidY, { steps: 5 });
    const ltrHeadRubber = Number(
      await canvas.getAttribute("data-slide-offset-px"),
    );
    expect(ltrHeadRubber).toBeGreaterThan(0);
    expect(ltrHeadRubber).toBeLessThanOrEqual(Math.ceil(375 * 0.09) + 2);
    await page.mouse.up();
    await expect(canvas).toHaveAttribute("data-slide-offset-px", "0");
    await expect(canvas).toHaveAttribute("data-rendered-page", "0");

    // ltr Page 0 で右→左 (dx = -60 < 22%) 中に [現在: 赤 | 黒ガター | 右隣: 緑] が同時描画される
    await page.mouse.move(portraitBox.x + 260, pMidY);
    await page.mouse.down();
    await page.mouse.move(portraitBox.x + 240, pMidY);
    await page.mouse.move(portraitBox.x + 200, pMidY, { steps: 4 });
    const afterLtrMoveMs = await page.evaluate(() => performance.now());

    const ltrDragOffset = Number(
      await canvas.getAttribute("data-slide-offset-px"),
    );
    expect(ltrDragOffset).toBeLessThan(-20);
    const absOff = Math.abs(ltrDragOffset);
    const pGutter = Math.min(24, Math.round(375 * 0.02));
    const ltrShot = await canvas.screenshot();
    const curLtrRatio = ((375 - absOff) * 0.5) / 375;
    const gutLtrRatio = (375 - absOff + pGutter / 2) / 375;
    const rightLtrRatio =
      (375 - absOff + pGutter + (absOff - pGutter) * 0.5) / 375;
    expectRed(readPngPixelAtRatio(ltrShot, curLtrRatio, 0.5));
    expectBlackGutter(readPngPixelAtRatio(ltrShot, gutLtrRatio, 0.5));
    expectGreen(readPngPixelAtRatio(ltrShot, rightLtrRatio, 0.5));

    await waitAtLeastFrom(page, afterLtrMoveMs, 120);
    await page.mouse.up();
    await expect(canvas).toHaveAttribute("data-rendered-page", "0");

    // ltr >= 22% 右→左で次 (0 -> 1)、左→右で前 (1 -> 0)
    await page.mouse.move(portraitBox.x + 280, pMidY);
    await page.mouse.down();
    await page.mouse.move(portraitBox.x + 165, pMidY, { steps: 5 });
    const ltrNextMs = await page.evaluate(() => performance.now());
    await waitAtLeastFrom(page, ltrNextMs, 120);
    await page.mouse.up();
    await expect(canvas).toHaveAttribute("data-rendered-page", "1");

    await page.mouse.move(portraitBox.x + 80, pMidY);
    await page.mouse.down();
    await page.mouse.move(portraitBox.x + 195, pMidY, { steps: 5 });
    const ltrPrevMs = await page.evaluate(() => performance.now());
    await waitAtLeastFrom(page, ltrPrevMs, 120);
    await page.mouse.up();
    await expect(canvas).toHaveAttribute("data-rendered-page", "0");

    // Part B: 1280×800 見開き（spreadHistory 非破壊往復）＋ 1 ページずらし整合
    await page.keyboard.press("Escape");
    await expect(page).toHaveURL(/\/$/);
    await page.setViewportSize({ width: 1280, height: 800 });
    await resetTestDatabase(page);

    const spreadCanvas = await openLocalArchive(
      page,
      buildSyntheticMixedSpreadArchive(),
      "scn15-spread-history.cbz",
    );
    await expect(spreadCanvas).toHaveAttribute(
      "data-rendered-slots",
      "center:0",
    );

    await page.keyboard.press("ArrowLeft");
    await expect(spreadCanvas).toHaveAttribute(
      "data-rendered-slots",
      "left:2,right:1",
    );
    await page.keyboard.press("ArrowLeft");
    await expect(spreadCanvas).toHaveAttribute(
      "data-rendered-slots",
      "center:3",
    );
    await page.keyboard.press("ArrowLeft");
    await expect(spreadCanvas).toHaveAttribute(
      "data-rendered-slots",
      "left:5,right:4",
    );

    const wideBox = await getSurfaceBox(page);
    const wMidY = wideBox.y + wideBox.height * 0.5;

    // [4,5] から前方向へ < 22% ドラッグして途中で [右隣: 3 (黄)] 描画確認 → キャンセルしても spreadHistory は破壊されない
    await page.mouse.move(wideBox.x + 700, wMidY);
    await page.mouse.down();
    await page.mouse.move(wideBox.x + 500, wMidY, { steps: 5 }); // dx = -200
    const spreadCancelMs = await page.evaluate(() => performance.now());
    await expect(spreadCanvas).toHaveAttribute("data-filmstrip-active", "true");
    const spreadPreviewShot = await spreadCanvas.screenshot();
    expectYellow(readPngPixelAtRatio(spreadPreviewShot, 1190 / 1280, 0.5));
    expectBlackGutter(readPngPixelAtRatio(spreadPreviewShot, 1092 / 1280, 0.5));
    await waitAtLeastFrom(page, spreadCancelMs, 120);
    await page.mouse.up();
    await expect(spreadCanvas).toHaveAttribute(
      "data-rendered-slots",
      "left:5,right:4",
    );

    // 確定ドラッグで spreadHistory 通り [4,5] -> 3 -> [1,2] -> 0 へ往復復帰
    for (const expectedSlots of ["center:3", "left:2,right:1", "center:0"]) {
      await page.mouse.move(wideBox.x + 700, wMidY);
      await page.mouse.down();
      await page.mouse.move(wideBox.x + 360, wMidY, { steps: 6 }); // dx = -340 >= 281.6
      const commitMs = await page.evaluate(() => performance.now());
      await waitAtLeastFrom(page, commitMs, 120);
      await page.mouse.up();
      await expect(spreadCanvas).toHaveAttribute(
        "data-rendered-slots",
        expectedSlots,
      );
    }

    // 1ページずらし ON (left:1,right:0) からのスライド確定で center:2 → 前へで left:1,right:0 へ戻る
    await ensureHudOpen(page);
    await page.getByTestId("reader-offset-toggle-button").click();
    await expect(spreadCanvas).toHaveAttribute(
      "data-rendered-slots",
      "left:1,right:0",
    );
    await ensureHudClosed(page);

    await page.mouse.move(wideBox.x + 200, wMidY);
    await page.mouse.down();
    await page.mouse.move(wideBox.x + 540, wMidY, { steps: 6 });
    const offsetNextMs = await page.evaluate(() => performance.now());
    await waitAtLeastFrom(page, offsetNextMs, 120);
    await page.mouse.up();
    await expect(spreadCanvas).toHaveAttribute(
      "data-rendered-slots",
      "center:2",
    );

    await page.mouse.move(wideBox.x + 700, wMidY);
    await page.mouse.down();
    await page.mouse.move(wideBox.x + 360, wMidY, { steps: 6 });
    const offsetPrevMs = await page.evaluate(() => performance.now());
    await waitAtLeastFrom(page, offsetPrevMs, 120);
    await page.mouse.up();
    await expect(spreadCanvas).toHaveAttribute(
      "data-rendered-slots",
      "left:1,right:0",
    );

    // Part C: splitSpreadPages 半裁（1/2 ↔ 2/2・前後物理頁）＆ 一時見開き自動解除後スロット整合
    await page.keyboard.press("Escape");
    await expect(page).toHaveURL(/\/$/);
    await page.setViewportSize({ width: 375, height: 667 });
    await resetTestDatabase(page);

    const splitCanvas = await openLocalArchive(
      page,
      buildSplitAndTempSpreadSlideArchive(),
      "scn15-split-temp-spread.cbz",
    );
    await openShaderSheet(page);
    await page.getByTestId("reader-sheet-direction-rtl").click();
    await page.getByTestId("reader-sheet-spread-single").click();
    await page.getByTestId("reader-sheet-split-spread-toggle").click();
    await expect(
      page.getByTestId("reader-sheet-split-spread-toggle"),
    ).toHaveAttribute("aria-pressed", "true");
    await closeShaderSheet(page);

    // 0..3 全ページウォームして 2 (1/2) (黄) へ着地
    const warmSteps = [
      { key: "ArrowLeft", page: "1", indicator: "2 / 4" },
      { key: "ArrowLeft", page: "2", indicator: "3 (1/2) / 4" },
      { key: "ArrowLeft", page: "2", indicator: "3 (2/2) / 4" },
      { key: "ArrowLeft", page: "3", indicator: "4 (1/2) / 4" },
      { key: "ArrowLeft", page: "3", indicator: "4 (2/2) / 4" },
      { key: "ArrowRight", page: "3", indicator: "4 (1/2) / 4" },
      { key: "ArrowRight", page: "2", indicator: "3 (2/2) / 4" },
      { key: "ArrowRight", page: "2", indicator: "3 (1/2) / 4" },
    ];
    for (const step of warmSteps) {
      await page.keyboard.press(step.key);
      await expect(splitCanvas).toHaveAttribute(
        "data-rendered-page",
        step.page,
      );
      await expect(splitCanvas).toHaveAttribute(
        "data-rendered-uv-rects",
        step.indicator.includes("2/2")
          ? new RegExp(`^center:${step.page}=0\\.000`)
          : step.indicator.includes("1/2")
            ? new RegExp(`^center:${step.page}=0\\.500`)
            : new RegExp(`^center:${step.page}=`),
      );
    }

    const splitBox = await getSurfaceBox(page);
    const sMidY = splitBox.y + splitBox.height * 0.5;

    // 同一物理頁 2 (1/2) [黄] -> ドラッグ途中で左隣に 2 (2/2) [青] が出現することをピクセル検証
    await page.mouse.move(splitBox.x + 40, sMidY);
    await page.mouse.down();
    await page.mouse.move(splitBox.x + 100, sMidY, { steps: 4 }); // dx = +60
    const splitDragOff = Number(
      await splitCanvas.getAttribute("data-slide-offset-px"),
    );
    const splitShot = await splitCanvas.screenshot();
    expectBlue(
      readPngPixelAtRatio(splitShot, (splitDragOff - pGutter) / 2 / 375, 0.5),
    );
    expectBlackGutter(
      readPngPixelAtRatio(splitShot, (splitDragOff - pGutter / 2) / 375, 0.5),
    );
    expectYellow(
      readPngPixelAtRatio(
        splitShot,
        (splitDragOff + (375 - splitDragOff) * 0.5) / 375,
        0.5,
      ),
    );
    // >= 22% まで引き切って 2 (2/2) へ確定
    await page.mouse.move(splitBox.x + 155, sMidY, { steps: 4 });
    const splitPreviewMs = await page.evaluate(() => performance.now());
    await waitAtLeastFrom(page, splitPreviewMs, 120);
    await page.mouse.up();
    await expect(splitCanvas).toHaveAttribute(
      "data-rendered-uv-rects",
      /^center:2=0\.000,0\.000,0\.500,1\.000$/,
    );

    // 2 (2/2) -> 次頁 3 (1/2) (マゼンタ) -> 前頁戻りで 2 (2/2) 着地確認
    await page.mouse.move(splitBox.x + 40, sMidY);
    await page.mouse.down();
    await page.mouse.move(splitBox.x + 155, sMidY, { steps: 5 });
    const splitNextPhysMs = await page.evaluate(() => performance.now());
    await waitAtLeastFrom(page, splitNextPhysMs, 120);
    await page.mouse.up();
    await expect(splitCanvas).toHaveAttribute("data-rendered-page", "3");
    await expect(splitCanvas).toHaveAttribute(
      "data-rendered-uv-rects",
      /^center:3=0\.500,0\.000,1\.000,1\.000$/,
    );

    await page.mouse.move(splitBox.x + 260, sMidY);
    await page.mouse.down();
    await page.mouse.move(splitBox.x + 145, sMidY, { steps: 5 });
    const splitPrevPhysMs = await page.evaluate(() => performance.now());
    await waitAtLeastFrom(page, splitPrevPhysMs, 120);
    await page.mouse.up();
    await expect(splitCanvas).toHaveAttribute("data-rendered-page", "2");
    await expect(splitCanvas).toHaveAttribute(
      "data-rendered-uv-rects",
      /^center:2=0\.000,0\.000,0\.500,1\.000$/,
    );

    // 一時見開き ON (半裁対象頁2の全幅表示) -> 次ページスライドで自動解除され 3 (1/2) へ着地
    await page.mouse.click(
      splitBox.x + splitBox.width * 0.5,
      splitBox.y + splitBox.height * 0.85,
    );
    await expect(splitCanvas).toHaveAttribute(
      "data-rendered-uv-rects",
      /^center:2=0\.000,0\.000,1\.000,1\.000$/,
    );

    await page.mouse.move(splitBox.x + 40, sMidY);
    await page.mouse.down();
    await page.mouse.move(splitBox.x + 100, sMidY, { steps: 4 });
    const tempHalfOff = Number(
      await splitCanvas.getAttribute("data-slide-offset-px"),
    );
    const tempHalfShot = await splitCanvas.screenshot();
    // 自動解除後の次スロットは 3 (1/2) = マゼンタ
    expectMagenta(
      readPngPixelAtRatio(tempHalfShot, (tempHalfOff - pGutter) / 2 / 375, 0.5),
    );
    await page.mouse.move(splitBox.x + 155, sMidY, { steps: 4 });
    const tempHalfPreviewMs = await page.evaluate(() => performance.now());
    await waitAtLeastFrom(page, tempHalfPreviewMs, 120);
    await page.mouse.up();
    await expect(splitCanvas).toHaveAttribute("data-rendered-page", "3");
    await expect(splitCanvas).toHaveAttribute(
      "data-rendered-uv-rects",
      /^center:3=0\.500,0\.000,1\.000,1\.000$/,
    );
    await ensureHudOpen(page);
    await expect(page.getByTestId("reader-temp-spread-badge")).toHaveCount(0);

    // 先頭ページ0に戻し、2枚一時見開き [0, 1] -> 次スライドで自動解除され 2 (1/2) へ着地
    await page.getByTestId("reader-seekbar").evaluate((el) => {
      const input = el as HTMLInputElement;
      const setter = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )?.set;
      setter?.call(input, "0");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await expect(splitCanvas).toHaveAttribute("data-rendered-pages", "0");
    await ensureHudClosed(page);

    await page.mouse.click(
      splitBox.x + splitBox.width * 0.5,
      splitBox.y + splitBox.height * 0.85,
    );
    await expect(splitCanvas).toHaveAttribute("data-rendered-pages", "0,1");

    await page.mouse.move(splitBox.x + 40, sMidY);
    await page.mouse.down();
    await page.mouse.move(splitBox.x + 155, sMidY, { steps: 5 });
    const tempTwoPageMs = await page.evaluate(() => performance.now());
    await waitAtLeastFrom(page, tempTwoPageMs, 120);
    await page.mouse.up();
    await expect(splitCanvas).toHaveAttribute("data-rendered-pages", "2");
    await expect(splitCanvas).toHaveAttribute(
      "data-rendered-uv-rects",
      /^center:2=0\.500,0\.000,1\.000,1\.000$/,
    );

    // 2 (1/2) から一時見開き ON (全幅 2) -> 前遷移スライドで自動解除され単頁 1 へ着地
    await page.mouse.click(
      splitBox.x + splitBox.width * 0.5,
      splitBox.y + splitBox.height * 0.85,
    );
    await expect(splitCanvas).toHaveAttribute(
      "data-rendered-uv-rects",
      /^center:2=0\.000,0\.000,1\.000,1\.000$/,
    );
    await page.mouse.move(splitBox.x + 260, sMidY);
    await page.mouse.down();
    await page.mouse.move(splitBox.x + 145, sMidY, { steps: 5 });
    const tempPrevMs = await page.evaluate(() => performance.now());
    await waitAtLeastFrom(page, tempPrevMs, 120);
    await page.mouse.up();
    await expect(splitCanvas).toHaveAttribute("data-rendered-pages", "1");
    await ensureHudOpen(page);
    await expect(page.getByTestId("reader-temp-spread-badge")).toHaveCount(0);

    expect(pageErrors).toEqual([]);
  });

  test("SCN-15 ③: 固定速度スライドアニメ(タップ/HUD/矢印キー)・連打即時確定・prefers-reduced-motion: reduce 0ms・シークバー0ms即時切替を検証 (AC-RD-27)", async ({
    page,
  }) => {
    const pageErrors = trackPageErrors(page);
    await page.setViewportSize({ width: 375, height: 667 });
    await page.goto("/");
    await waitForServicesReady(page);
    await resetTestDatabase(page);

    const canvas = await openLocalArchive(
      page,
      buildSlideZoomFivePageArchive(),
      "scn15-animation-seek.cbz",
    );
    // 0..4 をウォーム
    for (let next = 1; next <= 4; next += 1) {
      await page.keyboard.press("ArrowLeft");
      await expect(canvas).toHaveAttribute("data-rendered-page", String(next));
    }
    for (let prev = 3; prev >= 0; prev -= 1) {
      await page.keyboard.press("ArrowRight");
      await expect(canvas).toHaveAttribute("data-rendered-page", String(prev));
    }

    await installSlideOffsetObserver(page);
    const box = await getSurfaceBox(page);

    // 1. タップ（左30%/右30%）での固定速度スライドアニメ遷移
    await resetSlideOffsetHistory(page);
    await page.mouse.click(box.x + box.width * 0.15, box.y + box.height * 0.5);
    await expect(canvas).toHaveAttribute("data-rendered-page", "1");
    await expect(canvas).toHaveAttribute("data-slide-offset-px", "0");
    expect((await readSlideOffsetHistory(page)).some((v) => v > 0)).toBe(true);

    await resetSlideOffsetHistory(page);
    await page.mouse.click(box.x + box.width * 0.85, box.y + box.height * 0.5);
    await expect(canvas).toHaveAttribute("data-rendered-page", "0");
    expect((await readSlideOffsetHistory(page)).some((v) => v < 0)).toBe(true);

    // 2. HUD「次へ／前へ」ボタンでの固定速度スライドアニメ遷移
    await ensureHudOpen(page);
    await resetSlideOffsetHistory(page);
    await page.getByTestId("reader-next-button").click();
    await expect(canvas).toHaveAttribute("data-rendered-page", "1");
    expect((await readSlideOffsetHistory(page)).some((v) => v > 0)).toBe(true);

    await resetSlideOffsetHistory(page);
    await page.getByTestId("reader-prev-button").click();
    await expect(canvas).toHaveAttribute("data-rendered-page", "0");
    expect((await readSlideOffsetHistory(page)).some((v) => v < 0)).toBe(true);
    await ensureHudClosed(page);

    // 3. ArrowLeft/ArrowRight 固定速度スライドアニメ遷移 ＋ ArrowLeft 連打で取りこぼしなく 2 ページ先へ即時確定
    await resetSlideOffsetHistory(page);
    await page.keyboard.press("ArrowLeft");
    await expect(canvas).toHaveAttribute("data-rendered-page", "1");
    expect((await readSlideOffsetHistory(page)).some((v) => v > 0)).toBe(true);

    await resetSlideOffsetHistory(page);
    await page.keyboard.press("ArrowRight");
    await expect(canvas).toHaveAttribute("data-rendered-page", "0");
    expect((await readSlideOffsetHistory(page)).some((v) => v < 0)).toBe(true);

    const leftInterrupt = await triggerMidSlideKeyInterruption(
      page,
      "ArrowLeft",
      "0",
    );
    expect(leftInterrupt.sawMidSlideFilmstrip).toBe(true);
    expect(leftInterrupt.pageBeforeSecondPress).toBe("0");
    await expect(canvas).toHaveAttribute("data-rendered-page", "2");
    await expect(canvas).toHaveAttribute("data-slide-offset-px", "0");

    const rightInterrupt = await triggerMidSlideKeyInterruption(
      page,
      "ArrowRight",
      "2",
    );
    expect(rightInterrupt.sawMidSlideFilmstrip).toBe(true);
    expect(rightInterrupt.pageBeforeSecondPress).toBe("2");
    await expect(canvas).toHaveAttribute("data-rendered-page", "0");

    // 4. prefers-reduced-motion: reduce 時は矢印キー／タップとも 0ms 即時確定 (非0スライドなし)
    await page.emulateMedia({ reducedMotion: "reduce" });
    await resetSlideOffsetHistory(page);
    await page.keyboard.press("ArrowLeft");
    await expect(canvas).toHaveAttribute("data-rendered-page", "1");
    expect((await readSlideOffsetHistory(page)).every((v) => v === 0)).toBe(
      true,
    );

    await resetSlideOffsetHistory(page);
    await page.mouse.click(box.x + box.width * 0.15, box.y + box.height * 0.5);
    await expect(canvas).toHaveAttribute("data-rendered-page", "2");
    expect((await readSlideOffsetHistory(page)).every((v) => v === 0)).toBe(
      true,
    );

    // 5. 通常モーションに戻し、シークバー確定ジャンプのみ 0ms 即時切替（slideOffsetPx 非発生）
    await page.emulateMedia({ reducedMotion: "no-preference" });
    await ensureHudOpen(page);
    await resetSlideOffsetHistory(page);
    const seekbar = page.getByTestId("reader-seekbar");
    await seekbar.evaluate((el) => {
      const input = el as HTMLInputElement;
      input.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
      const setter = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )?.set;
      setter?.call(input, "4");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await expect(page.getByTestId("reader-page-indicator")).toHaveAttribute(
      "data-seek-preview",
      "true",
    );
    await page.evaluate(() => {
      window.dispatchEvent(new PointerEvent("pointerup", { bubbles: true }));
    });
    await expect(canvas).toHaveAttribute("data-rendered-page", "4");
    await expect(canvas).toHaveAttribute("data-filmstrip-active", "false");
    expect((await readSlideOffsetHistory(page)).every((v) => v === 0)).toBe(
      true,
    );

    expect(pageErrors).toEqual([]);
  });

  test("SCN-15 ④: 画面全域ダブルタップ(左30%含む)・300ms/36px調停・2本指ピンチ(4.0xクランプ/<1.05吸着)・Ctrl+Wheel焦点ズームを検証 (AC-GL-11, AC-RD-28)", async ({
    page,
  }) => {
    const pageErrors = trackPageErrors(page);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/");
    await waitForServicesReady(page);
    await resetTestDatabase(page);

    const canvas = await openLocalArchive(
      page,
      buildPatternedZoomArchive(),
      "scn15-zoom-gestures.cbz",
    );
    await openShaderSheet(page);
    await page.getByTestId("reader-sheet-spread-single").click();
    await closeShaderSheet(page);

    const box = await getSurfaceBox(page);
    // 初期状態 (zoom=1.00): 右上 (0.60, 0.30) は緑、左上マーカー (0.12, 0.12) は黄
    await expect(canvas).toHaveAttribute("data-zoom", "1.00");
    const initShot = await canvas.screenshot();
    expectGreen(readPngPixelAtRatio(initShot, 0.6, 0.3));
    expectYellow(readPngPixelAtRatio(initShot, 0.12, 0.12));

    // 1. 左30%めくり領域上 (0.12, 0.12) で 240ms 間隔のダブルタップ (<= 300ms, <= 36px) -> めくり不発で 2.00 焦点拡大
    const tapX = box.x + box.width * 0.12;
    const tapY = box.y + box.height * 0.12;
    const dblDurationMs = await doubleTapAt(page, tapX, tapY, 240);
    expect(dblDurationMs).toBeGreaterThanOrEqual(210);
    expect(dblDurationMs).toBeLessThanOrEqual(300);

    await expect(canvas).toHaveAttribute("data-zoom", "2.00");
    await expect(canvas).toHaveAttribute("data-rendered-page", "0");
    expect(Number(await canvas.getAttribute("data-pan-x"))).toBeGreaterThan(
      400,
    );
    expect(Number(await canvas.getAttribute("data-pan-y"))).toBeGreaterThan(
      250,
    );

    // 焦点拡大により (0.60, 0.30) の描画ピクセルが 緑 -> 赤 へ変化し、焦点 (0.12, 0.12) は黄を維持
    const zoomedShot = await canvas.screenshot();
    expectRed(readPngPixelAtRatio(zoomedShot, 0.6, 0.3));
    expectYellow(readPngPixelAtRatio(zoomedShot, 0.12, 0.12));

    // 2. 再ダブルタップで 1.00 へ一発復帰・元ピクセル (緑) へ戻る
    await doubleTapAt(page, box.x + box.width * 0.5, box.y + box.height * 0.5);
    await expect(canvas).toHaveAttribute("data-zoom", "1.00");
    await expect(canvas).toHaveAttribute("data-pan-x", "0");
    await expect(canvas).toHaveAttribute("data-pan-y", "0");
    expectGreen(readPngPixelAtRatio(await canvas.screenshot(), 0.6, 0.3));

    // 3. シングルタップは 300ms 調停待機後に確定（即時では未遷移、約300ms後にスライド開始→確定）
    const singleTapTiming = await measureSingleTapArbitrationDelay(
      page,
      box.x + box.width * 0.15,
      box.y + box.height * 0.5,
    );
    expect(singleTapTiming.immediatePage).toBe("0");
    expect(singleTapTiming.immediateFilmstrip).toBe("false");
    expect(singleTapTiming.slideStartDelayMs).toBeGreaterThanOrEqual(260);
    await expect(canvas).toHaveAttribute("data-rendered-page", "1");

    // ページ0へ戻し、36px超別座標の2打目 (< 300ms) で1打目シングルが即時確定することも確認
    await page.keyboard.press("ArrowRight");
    await expect(canvas).toHaveAttribute("data-rendered-page", "0");
    const distantTapResult = await dispatchDistantTwoTaps(
      page,
      box.x + box.width * 0.15,
      box.y + box.height * 0.5,
      box.x + box.width * 0.5,
      box.y + box.height * 0.5,
    );
    expect(distantTapResult.intervalMs).toBeLessThan(300);
    expect(distantTapResult.flushedOnSecondTap).toBe(true);
    await expect(canvas).toHaveAttribute("data-rendered-page", "1");
    await expect(canvas).toHaveAttribute("data-zoom", "1.00");
    await expect(page.getByTestId("reader-hud-top")).toBeVisible();
    await page.getByTestId("reader-prev-button").click();
    await expect(canvas).toHaveAttribute("data-rendered-page", "0");
    await ensureHudClosed(page);

    // 4. 合成2本指ポインターイベントによるピンチズーム (1.00 < zoom <= 4.00 クランプ & 1.03 リリース吸着)
    const cx = box.x + box.width * 0.5;
    const cy = box.y + box.height * 0.5;
    await dispatchTwoFingerPointer(page, "pointerdown", 1, cx - 30, cy);
    await dispatchTwoFingerPointer(page, "pointerdown", 2, cx + 30, cy);
    await dispatchTwoFingerPointer(page, "pointermove", 1, cx - 90, cy);
    await dispatchTwoFingerPointer(page, "pointermove", 2, cx + 90, cy);
    await expect(canvas).toHaveAttribute("data-zoom", "3.00");

    // 大きく広げて最大 4.00 クランプを確認
    await dispatchTwoFingerPointer(page, "pointermove", 1, cx - 180, cy);
    await dispatchTwoFingerPointer(page, "pointermove", 2, cx + 180, cy);
    await expect(canvas).toHaveAttribute("data-zoom", "4.00");

    // 1.03 付近まで狭めて指を離すと 1.00 へ自動吸着し、残指解放でもページめくりが起きない
    await dispatchTwoFingerPointer(page, "pointermove", 1, cx - 46.35, cy);
    await dispatchTwoFingerPointer(page, "pointermove", 2, cx + 46.35, cy);
    await expect(canvas).toHaveAttribute("data-zoom", "1.03");

    await dispatchTwoFingerPointer(page, "pointerup", 2, cx + 46.35, cy);
    await dispatchTwoFingerPointer(page, "pointerup", 1, cx - 46.35, cy);
    await expect(canvas).toHaveAttribute("data-zoom", "1.00");
    await expect(canvas).toHaveAttribute("data-rendered-page", "0");

    // 5. 非パッシブ Ctrl + Wheel (カーソル座標焦点ズーム & ブラウザズーム非破壊)
    const wheelDefaultPrevented = await dispatchCtrlWheel(
      page,
      box.x + box.width * 0.25,
      box.y + box.height * 0.25,
      -200,
    );
    expect(wheelDefaultPrevented).toBe(true);
    const wheelZoom = Number(await canvas.getAttribute("data-zoom"));
    expect(wheelZoom).toBeGreaterThan(1.4);
    expect(wheelZoom).toBeLessThanOrEqual(4.0);
    expect(Number(await canvas.getAttribute("data-pan-x"))).toBeGreaterThan(0);
    expect(Number(await canvas.getAttribute("data-pan-y"))).toBeGreaterThan(0);
    expect(await page.evaluate(() => window.visualViewport?.scale ?? 1)).toBe(
      1,
    );

    expect(pageErrors).toEqual([]);
  });

  test("SCN-15 ⑤: 拡大中パン・端クランプ停止(めくり非発火)・HUD限定タップ(左端/中央下)・倍率ピル位置シフト/タップ復帰・ジェスチャー時HUD自動非表示を検証 (AC-RD-29)", async ({
    page,
  }) => {
    test.setTimeout(60_000);
    const pageErrors = trackPageErrors(page);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/");
    await waitForServicesReady(page);
    await resetTestDatabase(page);

    const canvas = await openLocalArchive(
      page,
      buildSlideZoomFivePageArchive(),
      "scn15-pan-pill-hud.cbz",
    );
    const wideBox = await getSurfaceBox(page);

    // 1. 1280×800 で 2.0x 拡大 → 1本指パン移動＆端クランプ停止 (端で引っ張ってもめくり非発火)
    await ensureZoom2x(page, canvas);
    await expect(canvas).toHaveAttribute("data-pan-x", "0");
    await expect(canvas).toHaveAttribute("data-pan-y", "0");

    await page.mouse.move(wideBox.x + 200, wideBox.y + 200);
    await page.mouse.down();
    await page.mouse.move(wideBox.x + 1100, wideBox.y + 700, { steps: 6 });
    await page.mouse.up();
    await expect(canvas).toHaveAttribute("data-pan-x", "640");
    await expect(canvas).toHaveAttribute("data-pan-y", "400");
    await expect(canvas).toHaveAttribute("data-rendered-page", "0");
    await expect(canvas).toHaveAttribute("data-filmstrip-active", "false");

    // 端クランプ状態でさらに同方向へドラッグしてもページ遷移しない
    await page.mouse.move(wideBox.x + 200, wideBox.y + 400);
    await page.mouse.down();
    await page.mouse.move(wideBox.x + 560, wideBox.y + 400, { steps: 5 });
    await page.mouse.up();
    await expect(canvas).toHaveAttribute("data-pan-x", "640");
    await expect(canvas).toHaveAttribute("data-rendered-page", "0");
    await expect(canvas).toHaveAttribute("data-filmstrip-active", "false");

    // 逆端 (-640, -400) へパン移動（+640/+400 から 2回パンして端クランプまで移動）
    await page.mouse.move(wideBox.x + 1100, wideBox.y + 700);
    await page.mouse.down();
    await page.mouse.move(wideBox.x + 100, wideBox.y + 100, { steps: 6 });
    await page.mouse.up();
    await expect(canvas).toHaveAttribute("data-pan-x", "-360");
    await page.mouse.move(wideBox.x + 1100, wideBox.y + 700);
    await page.mouse.down();
    await page.mouse.move(wideBox.x + 400, wideBox.y + 200, { steps: 6 });
    await page.mouse.up();
    await expect(canvas).toHaveAttribute("data-pan-x", "-640");
    await expect(canvas).toHaveAttribute("data-pan-y", "-400");
    await expect(canvas).toHaveAttribute("data-rendered-page", "0");

    // 2. 倍率リセットピル表示 (2.0×) ＆ HUD 表示時の縦位置シフト (boundingBox().y 比較)
    const pill = page.getByTestId("reader-zoom-reset-pill");
    await expect(pill).toBeVisible();
    await expect(pill).toContainText("2.0×");
    await expect(pill).toHaveAttribute("data-hud-offset", "false");
    const closedPillBox = await pill.boundingBox();
    expect(closedPillBox).not.toBeNull();

    await ensureHudOpen(page);
    await expect(pill).toHaveAttribute("data-hud-offset", "true");
    const openPillBox = await pill.boundingBox();
    expect(openPillBox).not.toBeNull();
    expect(openPillBox!.y).toBeGreaterThan(closedPillBox!.y);
    const hudTopBox = await page.getByTestId("reader-hud-top").boundingBox();
    expect(hudTopBox).not.toBeNull();
    expect(openPillBox!.y).toBeGreaterThanOrEqual(
      hudTopBox!.y + hudTopBox!.height,
    );

    // 3. HUD 表示中に各種ジェスチャーを開始すると HUD が自動非表示になること
    // 3-a) 拡大中パン開始で HUD 非表示
    await page.mouse.move(wideBox.x + 400, wideBox.y + 400);
    await page.mouse.down();
    await page.mouse.move(wideBox.x + 425, wideBox.y + 400, { steps: 2 });
    await expect(page.getByTestId("reader-hud-top")).toBeHidden();
    await page.mouse.up();

    // 3-b) ピルタップで 1.00 へ復帰しピル消滅
    await expect(pill).toBeVisible();
    await pill.click();
    await expect(canvas).toHaveAttribute("data-zoom", "1.00");
    await expect(pill).toHaveCount(0);

    // 3-c) 等倍 HUD 表示中にスライドドラッグ開始で HUD 自動非表示
    await ensureHudOpen(page);
    await page.mouse.move(wideBox.x + 300, wideBox.y + 400);
    await page.mouse.down();
    await page.mouse.move(wideBox.x + 360, wideBox.y + 400, { steps: 3 });
    const afterHudSlideMs = await page.evaluate(() => performance.now());
    await expect(page.getByTestId("reader-hud-top")).toBeHidden();
    await waitAtLeastFrom(page, afterHudSlideMs, 120);
    await page.mouse.up();
    await expect(canvas).toHaveAttribute("data-rendered-page", "0");

    // 3-d) HUD 表示中にダブルタップで HUD 自動非表示 & 2.00 拡大
    await ensureHudOpen(page);
    await doubleTapAt(
      page,
      wideBox.x + wideBox.width * 0.5,
      wideBox.y + wideBox.height * 0.5,
    );
    await expect(page.getByTestId("reader-hud-top")).toBeHidden();
    await expect(canvas).toHaveAttribute("data-zoom", "2.00");

    // 3-e) HUD 表示中に2本指ピンチ開始で HUD 自動非表示
    await ensureHudOpen(page);
    const cx = wideBox.x + wideBox.width * 0.5;
    const cy = wideBox.y + wideBox.height * 0.5;
    await dispatchTwoFingerPointer(page, "pointerdown", 1, cx - 40, cy);
    await dispatchTwoFingerPointer(page, "pointerdown", 2, cx + 40, cy);
    await expect(page.getByTestId("reader-hud-top")).toBeHidden();
    await dispatchTwoFingerPointer(page, "pointerup", 2, cx + 40, cy);
    await dispatchTwoFingerPointer(page, "pointerup", 1, cx - 40, cy);

    // 3-f) HUD 表示中に Ctrl + Wheel で HUD 自動非表示
    await ensureHudOpen(page);
    await dispatchCtrlWheel(page, cx, cy, -100);
    await expect(page.getByTestId("reader-hud-top")).toBeHidden();

    // 4. 375×667 単ページモードにて拡大中の画面左端(30%) / 中央下(一時見開き領域)タップが toggle-hud のみになること
    await page.setViewportSize({ width: 375, height: 667 });
    await expect(canvas).toHaveAttribute("data-zoom", "1.00");
    await ensureZoom2x(page, canvas);
    await expect(page.getByTestId("reader-hud-top")).toBeHidden();

    const pBox = await getSurfaceBox(page);
    // 左30% シングルタップ -> ページめくりせず HUD 開く
    await page.mouse.click(
      pBox.x + pBox.width * 0.15,
      pBox.y + pBox.height * 0.5,
    );
    await expect(page.getByTestId("reader-hud-top")).toBeVisible();
    await expect(canvas).toHaveAttribute("data-rendered-page", "0");

    // HUD を閉じた上で、中央下 (0.5, 0.85: 等倍時は一時見開き領域) シングルタップ -> 一時見開きではなく HUD 開く
    await ensureHudClosed(page);
    await page.mouse.click(
      pBox.x + pBox.width * 0.5,
      pBox.y + pBox.height * 0.85,
    );
    await expect(page.getByTestId("reader-hud-top")).toBeVisible();
    await expect(canvas).toHaveAttribute("data-rendered-pages", "0");
    await expect(page.getByTestId("reader-temp-spread-badge")).toHaveCount(0);

    expect(pageErrors).toEqual([]);
  });

  test("SCN-15 ⑥: 拡大中の画質4スライダー維持・ページ移動/レイアウト変更/リサイズ時自動リセット・戻る優先度2→2.5→3・拡大中HUD戻る即時退場を検証 (AC-RD-29)", async ({
    page,
  }) => {
    test.setTimeout(60_000);
    const pageErrors = trackPageErrors(page);
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.goto("/");
    await waitForServicesReady(page);
    await resetTestDatabase(page);

    const archiveBytes = buildSlideZoomFivePageArchive();

    // 1. 4画質スライダー操作中の zoom 維持 ＋ Escape 優先度 2(シート閉鎖) -> 2.5(1.0x復帰) -> 3(SCR-03退場)
    const canvas = await openLocalArchive(
      page,
      archiveBytes,
      "scn15-priority-and-shader.cbz",
    );
    await ensureZoom2x(page, canvas);
    await openShaderSheet(page);
    await expect(canvas).toHaveAttribute("data-zoom", "2.00");

    await page.getByTestId("shader-sharpness-slider").fill("0.50");
    await expect(canvas).toHaveAttribute("data-zoom", "2.00");
    await page.getByTestId("shader-white-point-slider").fill("0.90");
    await expect(canvas).toHaveAttribute("data-zoom", "2.00");
    await page.getByTestId("shader-black-point-slider").fill("0.10");
    await expect(canvas).toHaveAttribute("data-zoom", "2.00");
    await page.getByTestId("shader-gamma-slider").fill("1.25");
    await expect(canvas).toHaveAttribute("data-zoom", "2.00");
    await expect(page.getByTestId("reader-zoom-reset-pill")).toBeVisible();

    // 優先度2: Escape でシートのみ閉鎖（zoom=2.00 維持）
    await page.keyboard.press("Escape");
    await expect(page.getByTestId("reader-shader-sheet")).toHaveCount(0);
    await expect(page).toHaveURL(/\/read\/local$/);
    await expect(canvas).toHaveAttribute("data-zoom", "2.00");

    // 優先度2.5: Escape で 1.0x 等倍復帰（/read/local 維持）
    await page.keyboard.press("Escape");
    await expect(page).toHaveURL(/\/read\/local$/);
    await expect(canvas).toHaveAttribute("data-zoom", "1.00");
    await expect(page.getByTestId("reader-zoom-reset-pill")).toHaveCount(0);

    // 優先度3: Escape で SCR-03 終了 ('/' 復帰)
    await page.keyboard.press("Escape");
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByTestId("local-zip-file-input")).toBeAttached();

    // 2. 拡大中 (zoom = 2.00) に HUD「戻る」ボタン押下時は確認なく即 '/' へ戻る
    const hudBackCanvas = await openLocalArchive(
      page,
      archiveBytes,
      "scn15-hud-back-zoomed.cbz",
    );
    await ensureZoom2x(page, hudBackCanvas);
    await ensureHudOpen(page);
    await page.getByTestId("reader-back-button").click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByTestId("local-zip-file-input")).toBeAttached();

    // 3. ページ移動・レイアウト変更・リサイズでの 1.00 自動リセット ＋ Android ハードウェア戻る優先度 2.5 -> 3
    const resetCanvas = await openLocalArchive(
      page,
      archiveBytes,
      "scn15-auto-reset-all.cbz",
    );

    // 3-a) HUD「次へ」ボタンで 1.00 リセット
    await ensureZoom2x(page, resetCanvas);
    await ensureHudOpen(page);
    await page.getByTestId("reader-next-button").click();
    await expect(resetCanvas).toHaveAttribute("data-rendered-page", "1");
    await expect(resetCanvas).toHaveAttribute("data-zoom", "1.00");
    await expect(page.getByTestId("reader-zoom-reset-pill")).toHaveCount(0);

    // 3-b) ArrowLeft キーで 1.00 リセット
    await ensureZoom2x(page, resetCanvas);
    await page.keyboard.press("ArrowLeft");
    await expect(resetCanvas).toHaveAttribute("data-rendered-page", "2");
    await expect(resetCanvas).toHaveAttribute("data-zoom", "1.00");
    await expect(page.getByTestId("reader-zoom-reset-pill")).toHaveCount(0);

    // 3-c) シークバー確定で 1.00 リセット
    await ensureZoom2x(page, resetCanvas);
    await ensureHudOpen(page);
    await page.getByTestId("reader-seekbar").evaluate((el) => {
      const input = el as HTMLInputElement;
      const setter = Object.getOwnPropertyDescriptor(
        HTMLInputElement.prototype,
        "value",
      )?.set;
      setter?.call(input, "4");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await expect(resetCanvas).toHaveAttribute("data-rendered-page", "4");
    await expect(resetCanvas).toHaveAttribute("data-zoom", "1.00");
    await expect(page.getByTestId("reader-zoom-reset-pill")).toHaveCount(0);

    // 3-d) 綴じ方向切替で 1.00 リセット
    await ensureZoom2x(page, resetCanvas);
    await ensureHudOpen(page);
    await page.getByTestId("reader-direction-button").click();
    await expect(resetCanvas).toHaveAttribute("data-zoom", "1.00");
    await expect(page.getByTestId("reader-zoom-reset-pill")).toHaveCount(0);

    // 3-d2) 1ページずらし切替（spreadPageOffset）で 1.00 リセット
    await ensureZoom2x(page, resetCanvas);
    await ensureHudOpen(page);
    await page.getByTestId("reader-offset-toggle-button").click();
    await expect(resetCanvas).toHaveAttribute("data-zoom", "1.00");
    await expect(page.getByTestId("reader-zoom-reset-pill")).toHaveCount(0);

    // 3-e) 表示モード循環で 1.00 リセット
    await ensureZoom2x(page, resetCanvas);
    await ensureHudOpen(page);
    await page.getByTestId("reader-spread-mode-button").click();
    await expect(resetCanvas).toHaveAttribute("data-zoom", "1.00");
    await expect(page.getByTestId("reader-zoom-reset-pill")).toHaveCount(0);

    // 3-f) 半裁トグル変更で 1.00 リセット
    await ensureZoom2x(page, resetCanvas);
    await openShaderSheet(page);
    await page.getByTestId("reader-sheet-split-spread-toggle").click();
    await expect(resetCanvas).toHaveAttribute("data-zoom", "1.00");
    await closeShaderSheet(page);

    // 3-g) オートクロップトグル変更で 1.00 リセット
    await ensureZoom2x(page, resetCanvas);
    await openShaderSheet(page);
    await page.getByTestId("reader-sheet-auto-crop-toggle").click();
    await expect(resetCanvas).toHaveAttribute("data-zoom", "1.00");
    await closeShaderSheet(page);

    // 3-h) ビューポートリサイズで 1.00 リセット
    await ensureZoom2x(page, resetCanvas);
    await page.setViewportSize({ width: 375, height: 667 });
    await expect(resetCanvas).toHaveAttribute("data-zoom", "1.00");
    await expect(page.getByTestId("reader-zoom-reset-pill")).toHaveCount(0);

    // 4. Android ハードウェア戻るボタンでも優先度 2.5 -> 3 が動作する
    await ensureZoom2x(page, resetCanvas);
    await page.evaluate(async () => {
      const bridge = window.__exLibrisServices?.appBridge as
        MockAppBridge | undefined;
      if (!bridge) {
        throw new Error("MockAppBridge is not available");
      }
      await bridge.triggerBackButton();
    });
    await expect(page).toHaveURL(/\/read\/local$/);
    await expect(resetCanvas).toHaveAttribute("data-zoom", "1.00");

    await page.evaluate(async () => {
      const bridge = window.__exLibrisServices?.appBridge as
        MockAppBridge | undefined;
      if (!bridge) {
        throw new Error("MockAppBridge is not available");
      }
      await bridge.triggerBackButton();
    });
    await expect(page).toHaveURL(/\/$/);

    expect(pageErrors).toEqual([]);
  });
});
