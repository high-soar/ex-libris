import { cleanup, render } from "@testing-library/react";
import { createElement, useRef } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
  CoverExtractionScheduler,
  CoverViewportScreenKey,
} from "../../engine/cover/types";
import {
  COVER_VOLUME_ID_ATTRIBUTE,
  VIEWPORT_OBSERVER_ROOT_MARGIN,
  useViewportVolumeObserver,
} from "./useViewportVolumeObserver";

interface MockObserverRecord {
  readonly callback: IntersectionObserverCallback;
  readonly options: IntersectionObserverInit | undefined;
  readonly observed: Set<Element>;
  readonly observeSpy: ReturnType<typeof vi.fn>;
  readonly unobserveSpy: ReturnType<typeof vi.fn>;
  readonly disconnectSpy: ReturnType<typeof vi.fn>;
  trigger: (
    entries: Array<{ target: Element; isIntersecting: boolean }>,
  ) => void;
}

function installMockIntersectionObserver(): MockObserverRecord[] {
  const instances: MockObserverRecord[] = [];

  class MockIntersectionObserver implements IntersectionObserver {
    readonly root: Element | Document | null = null;
    readonly rootMargin: string;
    readonly thresholds: ReadonlyArray<number> = [];
    private readonly record: MockObserverRecord;

    constructor(
      callback: IntersectionObserverCallback,
      options?: IntersectionObserverInit,
    ) {
      this.rootMargin = options?.rootMargin ?? "0px";
      const observed = new Set<Element>();
      const observeSpy = vi.fn((element: Element) => {
        observed.add(element);
      });
      const unobserveSpy = vi.fn((element: Element) => {
        observed.delete(element);
      });
      const disconnectSpy = vi.fn(() => {
        observed.clear();
      });

      this.record = {
        callback,
        options,
        observed,
        observeSpy,
        unobserveSpy,
        disconnectSpy,
        trigger: (entries) => {
          callback(
            entries.map(
              (item) =>
                ({
                  target: item.target,
                  isIntersecting: item.isIntersecting,
                }) as IntersectionObserverEntry,
            ),
            this,
          );
        },
      };
      instances.push(this.record);
    }

    observe(target: Element): void {
      this.record.observeSpy(target);
    }

    unobserve(target: Element): void {
      this.record.unobserveSpy(target);
    }

    disconnect(): void {
      this.record.disconnectSpy();
    }

    takeRecords(): IntersectionObserverEntry[] {
      return [];
    }
  }

  vi.stubGlobal("IntersectionObserver", MockIntersectionObserver);
  return instances;
}

interface HarnessProps {
  readonly screenKey?: CoverViewportScreenKey;
  readonly scheduler: Pick<CoverExtractionScheduler, "setViewportVolumeIds">;
  readonly secondaryScheduler?: Pick<
    CoverExtractionScheduler,
    "setViewportVolumeIds"
  >;
  readonly pendingVolumeIds: readonly string[];
  readonly renderedItems: ReadonlyArray<{
    readonly key: string;
    readonly coverVolumeId?: string;
  }>;
  readonly enabled?: boolean;
  readonly scanKey?: string;
  readonly mountContainer?: boolean;
}

function ObserverHarness({
  screenKey = "bookshelf",
  scheduler,
  secondaryScheduler,
  pendingVolumeIds,
  renderedItems,
  enabled,
  scanKey,
  mountContainer = true,
}: HarnessProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  useViewportVolumeObserver({
    containerRef,
    screenKey,
    scheduler,
    secondaryScheduler,
    pendingVolumeIds,
    enabled,
    scanKey,
  });

  if (!mountContainer) {
    return null;
  }

  return createElement(
    "div",
    { ref: containerRef, "data-testid": "observer-container" },
    renderedItems.map((item) =>
      createElement("div", {
        key: item.key,
        "data-testid": `item-${item.key}`,
        ...(item.coverVolumeId !== undefined
          ? { [COVER_VOLUME_ID_ATTRIBUTE]: item.coverVolumeId }
          : {}),
      }),
    ),
  );
}

describe("useViewportVolumeObserver", () => {
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("IntersectionObserver 未定義環境および enabled=false・container未マウント時は安全に no-op で終了すること (AC-COV-03)", () => {
    vi.stubGlobal("IntersectionObserver", undefined);
    const setViewportVolumeIds = vi.fn();

    const { unmount } = render(
      createElement(ObserverHarness, {
        scheduler: { setViewportVolumeIds },
        pendingVolumeIds: ["v1"],
        renderedItems: [{ key: "v1", coverVolumeId: "v1" }],
      }),
    );
    expect(setViewportVolumeIds).not.toHaveBeenCalled();
    unmount();

    const observers = installMockIntersectionObserver();
    const { unmount: unmountDisabled } = render(
      createElement(ObserverHarness, {
        scheduler: { setViewportVolumeIds },
        pendingVolumeIds: ["v1"],
        renderedItems: [{ key: "v1", coverVolumeId: "v1" }],
        enabled: false,
      }),
    );
    expect(observers).toHaveLength(0);
    expect(setViewportVolumeIds).not.toHaveBeenCalled();
    unmountDisabled();

    const { unmount: unmountNoContainer } = render(
      createElement(ObserverHarness, {
        scheduler: { setViewportVolumeIds },
        pendingVolumeIds: ["v1"],
        renderedItems: [],
        mountContainer: false,
      }),
    );
    expect(observers).toHaveLength(1);
    expect(observers[0]?.observeSpy).not.toHaveBeenCalled();
    unmountNoContainer();
    expect(observers[0]?.disconnectSpy).toHaveBeenCalledTimes(1);
    expect(setViewportVolumeIds).toHaveBeenCalledWith("bookshelf", new Set());
  });

  it("rootMargin 200px 0px で pending 要素を監視し、交差変化・再走査・非 pending 除外・アンマウントクリアを通知すること (AC-COV-03)", () => {
    const observers = installMockIntersectionObserver();
    const setViewportVolumeIds = vi.fn();
    const scheduler = { setViewportVolumeIds };

    const { getByTestId, rerender, unmount } = render(
      createElement(ObserverHarness, {
        screenKey: "series-detail",
        scheduler,
        pendingVolumeIds: ["v1", "v2"],
        renderedItems: [
          { key: "v1", coverVolumeId: "v1" },
          { key: "v2", coverVolumeId: "v2" },
          { key: "ready", coverVolumeId: "v-ready" },
          { key: "empty", coverVolumeId: "" },
        ],
      }),
    );

    expect(observers).toHaveLength(1);
    const observer = observers[0]!;
    expect(observer.options).toEqual({
      rootMargin: VIEWPORT_OBSERVER_ROOT_MARGIN,
    });

    const el1 = getByTestId("item-v1");
    const el2 = getByTestId("item-v2");
    const elReady = getByTestId("item-ready");
    const elEmpty = getByTestId("item-empty");

    expect(observer.observed.has(el1)).toBe(true);
    expect(observer.observed.has(el2)).toBe(true);
    expect(observer.observed.has(elReady)).toBe(false);
    expect(observer.observed.has(elEmpty)).toBe(false);

    // 交差開始（重複通知・属性なし要素・未交差要素の離脱は無視されること）
    observer.trigger([
      { target: el1, isIntersecting: true },
      { target: el2, isIntersecting: true },
      { target: elEmpty, isIntersecting: true },
    ]);
    expect(setViewportVolumeIds).toHaveBeenCalledTimes(1);
    expect(setViewportVolumeIds).toHaveBeenLastCalledWith(
      "series-detail",
      new Set(["v1", "v2"]),
    );

    observer.trigger([
      { target: el1, isIntersecting: true },
      { target: elReady, isIntersecting: false },
    ]);
    expect(setViewportVolumeIds).toHaveBeenCalledTimes(1);

    // 画面外離脱
    observer.trigger([{ target: el2, isIntersecting: false }]);
    expect(setViewportVolumeIds).toHaveBeenCalledTimes(2);
    expect(setViewportVolumeIds).toHaveBeenLastCalledWith(
      "series-detail",
      new Set(["v1"]),
    );

    // v1 が抽出完了して非 pending 化し、v3 がエラー再試行で pending 復帰した場合の再走査
    rerender(
      createElement(ObserverHarness, {
        screenKey: "series-detail",
        scheduler,
        pendingVolumeIds: ["v2", "v3"],
        renderedItems: [
          { key: "v1" },
          { key: "v2", coverVolumeId: "v2" },
          { key: "v3", coverVolumeId: "v3" },
        ],
      }),
    );

    const el3 = getByTestId("item-v3");
    expect(observer.unobserveSpy).toHaveBeenCalledWith(el1);
    expect(observer.observeSpy).toHaveBeenCalledWith(el3);
    expect(observer.observed.has(el2)).toBe(true);
    expect(observer.observed.has(el3)).toBe(true);
    // 非 pending 化した v1 が可視集合から即時除外されること
    expect(setViewportVolumeIds).toHaveBeenCalledTimes(3);
    expect(setViewportVolumeIds).toHaveBeenLastCalledWith(
      "series-detail",
      new Set(),
    );

    // v2 を可視にした後、v4 を追加しても既存の可視 v2 が維持され不要な通知が起きないこと
    observer.trigger([{ target: el2, isIntersecting: true }]);
    expect(setViewportVolumeIds).toHaveBeenCalledTimes(4);
    expect(setViewportVolumeIds).toHaveBeenLastCalledWith(
      "series-detail",
      new Set(["v2"]),
    );

    rerender(
      createElement(ObserverHarness, {
        screenKey: "series-detail",
        scheduler,
        pendingVolumeIds: ["v2", "v3", "v4"],
        renderedItems: [
          { key: "v2", coverVolumeId: "v2" },
          { key: "v3", coverVolumeId: "v3" },
          { key: "v4", coverVolumeId: "v4" },
        ],
      }),
    );
    expect(setViewportVolumeIds).toHaveBeenCalledTimes(4);

    // アンマウント時に disconnect + 空 Set でクリア
    unmount();
    expect(observer.disconnectSpy).toHaveBeenCalledTimes(1);
    expect(setViewportVolumeIds).toHaveBeenCalledTimes(5);
    expect(setViewportVolumeIds).toHaveBeenLastCalledWith(
      "series-detail",
      new Set(),
    );
  });

  it("同一 data-cover-volume-id を持つ複数要素のうち片側が画面外になっても他方が可視なら維持し、全要素が画面外になった時点で除外すること (AC-COV-03)", () => {
    const observers = installMockIntersectionObserver();
    const setViewportVolumeIds = vi.fn();
    const scheduler = { setViewportVolumeIds };

    const { getByTestId, rerender } = render(
      createElement(ObserverHarness, {
        screenKey: "series-detail",
        scheduler,
        pendingVolumeIds: ["vol-1", "vol-2"],
        renderedItems: [
          { key: "summary-vol-1", coverVolumeId: "vol-1" },
          { key: "row-vol-1", coverVolumeId: "vol-1" },
          { key: "row-vol-2", coverVolumeId: "vol-2" },
        ],
      }),
    );

    const observer = observers[0]!;
    const summaryEl = getByTestId("item-summary-vol-1");
    const rowEl = getByTestId("item-row-vol-1");
    const row2El = getByTestId("item-row-vol-2");

    expect(observer.observed.has(summaryEl)).toBe(true);
    expect(observer.observed.has(rowEl)).toBe(true);

    // 初期バッチで [el1: true, el2: false] が同時に届いても "vol-1" が可視として通知されること
    observer.trigger([
      { target: summaryEl, isIntersecting: true },
      { target: rowEl, isIntersecting: false },
    ]);
    expect(setViewportVolumeIds).toHaveBeenCalledTimes(1);
    expect(setViewportVolumeIds).toHaveBeenLastCalledWith(
      "series-detail",
      new Set(["vol-1"]),
    );

    // もう一方の要素も可視になった場合は重複通知しないこと
    observer.trigger([{ target: rowEl, isIntersecting: true }]);
    expect(setViewportVolumeIds).toHaveBeenCalledTimes(1);

    // 片側が画面外に出ても他方が可視である限り "vol-1" が維持されること
    observer.trigger([{ target: summaryEl, isIntersecting: false }]);
    expect(setViewportVolumeIds).toHaveBeenCalledTimes(1);

    // 両方が画面外になった時点で "vol-1" が除外されること
    observer.trigger([{ target: rowEl, isIntersecting: false }]);
    expect(setViewportVolumeIds).toHaveBeenCalledTimes(2);
    expect(setViewportVolumeIds).toHaveBeenLastCalledWith(
      "series-detail",
      new Set(),
    );

    // 同サイズの別集合へ 1 バッチで入れ替わった場合も差分通知されること
    observer.trigger([{ target: summaryEl, isIntersecting: true }]);
    expect(setViewportVolumeIds).toHaveBeenCalledTimes(3);
    expect(setViewportVolumeIds).toHaveBeenLastCalledWith(
      "series-detail",
      new Set(["vol-1"]),
    );
    observer.trigger([
      { target: summaryEl, isIntersecting: false },
      { target: row2El, isIntersecting: true },
    ]);
    expect(setViewportVolumeIds).toHaveBeenCalledTimes(4);
    expect(setViewportVolumeIds).toHaveBeenLastCalledWith(
      "series-detail",
      new Set(["vol-2"]),
    );

    // 両要素が可視の状態で再走査により片側要素だけ除去されても他方要素で "vol-1" を維持すること
    observer.trigger([
      { target: summaryEl, isIntersecting: true },
      { target: rowEl, isIntersecting: true },
      { target: row2El, isIntersecting: false },
    ]);
    expect(setViewportVolumeIds).toHaveBeenCalledTimes(5);
    expect(setViewportVolumeIds).toHaveBeenLastCalledWith(
      "series-detail",
      new Set(["vol-1"]),
    );

    rerender(
      createElement(ObserverHarness, {
        screenKey: "series-detail",
        scheduler,
        pendingVolumeIds: ["vol-1"],
        renderedItems: [{ key: "row-vol-1", coverVolumeId: "vol-1" }],
      }),
    );
    expect(observer.unobserveSpy).toHaveBeenCalledWith(summaryEl);
    expect(setViewportVolumeIds).toHaveBeenCalledTimes(5);

    // 残存要素も画面外になれば除外されること
    observer.trigger([{ target: rowEl, isIntersecting: false }]);
    expect(setViewportVolumeIds).toHaveBeenCalledTimes(6);
    expect(setViewportVolumeIds).toHaveBeenLastCalledWith(
      "series-detail",
      new Set(),
    );
  });

  it("pendingVolumeIds が同一のまま scanKey が変化した場合に DOM を再走査し旧要素の監視解除と新要素の再監視を行うこと (AC-COV-03)", () => {
    const observers = installMockIntersectionObserver();
    const setViewportVolumeIds = vi.fn();
    const scheduler = { setViewportVolumeIds };

    const { getByTestId, rerender } = render(
      createElement(ObserverHarness, {
        screenKey: "bookshelf",
        scheduler,
        pendingVolumeIds: ["vol-1"],
        scanKey: "entrance",
        renderedItems: [{ key: "entrance-vol-1", coverVolumeId: "vol-1" }],
      }),
    );

    const observer = observers[0]!;
    const entranceEl = getByTestId("item-entrance-vol-1");
    expect(observer.observed.has(entranceEl)).toBe(true);

    observer.trigger([{ target: entranceEl, isIntersecting: true }]);
    expect(setViewportVolumeIds).toHaveBeenCalledTimes(1);
    expect(setViewportVolumeIds).toHaveBeenLastCalledWith(
      "bookshelf",
      new Set(["vol-1"]),
    );

    // pendingVolumeIds は同一 ["vol-1"] のまま、レイヤー切替により scanKey と DOM 要素が差し替わる
    rerender(
      createElement(ObserverHarness, {
        screenKey: "bookshelf",
        scheduler,
        pendingVolumeIds: ["vol-1"],
        scanKey: "wing:root-manga",
        renderedItems: [{ key: "wing-vol-1", coverVolumeId: "vol-1" }],
      }),
    );

    const wingEl = getByTestId("item-wing-vol-1");
    expect(observer.unobserveSpy).toHaveBeenCalledWith(entranceEl);
    expect(observer.observeSpy).toHaveBeenCalledWith(wingEl);
    expect(observer.observed.has(entranceEl)).toBe(false);
    expect(observer.observed.has(wingEl)).toBe(true);
    // 旧要素の可視状態がクリアされ、新要素が交差した際に再通知されること
    expect(setViewportVolumeIds).toHaveBeenCalledTimes(2);
    expect(setViewportVolumeIds).toHaveBeenLastCalledWith(
      "bookshelf",
      new Set(),
    );

    observer.trigger([{ target: wingEl, isIntersecting: true }]);
    expect(setViewportVolumeIds).toHaveBeenCalledTimes(3);
    expect(setViewportVolumeIds).toHaveBeenLastCalledWith(
      "bookshelf",
      new Set(["vol-1"]),
    );
  });

  it("secondaryScheduler指定時は可視pending巻集合・再走査変化・アンマウント空集合を主スケジューラと同時に転送すること (AC-BK-21)", () => {
    const observers = installMockIntersectionObserver();
    const primarySet = vi.fn();
    const secondarySet = vi.fn();
    const scheduler = { setViewportVolumeIds: primarySet };
    const secondaryScheduler = { setViewportVolumeIds: secondarySet };

    const { getByTestId, rerender, unmount } = render(
      createElement(ObserverHarness, {
        screenKey: "bookshelf",
        scheduler,
        secondaryScheduler,
        pendingVolumeIds: ["vol-1", "vol-2"],
        scanKey: "entrance",
        renderedItems: [
          { key: "vol-1", coverVolumeId: "vol-1" },
          { key: "vol-2", coverVolumeId: "vol-2" },
        ],
      }),
    );

    const observer = observers[0]!;
    const el1 = getByTestId("item-vol-1");
    const el2 = getByTestId("item-vol-2");

    // 交差開始で主・副スケジューラ両方へ同一内容かつ独立 Set インスタンスで同時通知されること
    observer.trigger([
      { target: el1, isIntersecting: true },
      { target: el2, isIntersecting: true },
    ]);
    expect(primarySet).toHaveBeenCalledTimes(1);
    expect(secondarySet).toHaveBeenCalledTimes(1);
    expect(primarySet).toHaveBeenLastCalledWith(
      "bookshelf",
      new Set(["vol-1", "vol-2"]),
    );
    expect(secondarySet).toHaveBeenLastCalledWith(
      "bookshelf",
      new Set(["vol-1", "vol-2"]),
    );
    expect(primarySet.mock.calls[0]?.[1]).not.toBe(
      secondarySet.mock.calls[0]?.[1],
    );

    // 同一集合の重複通知は双方ともスキップされること
    observer.trigger([{ target: el1, isIntersecting: true }]);
    expect(primarySet).toHaveBeenCalledTimes(1);
    expect(secondarySet).toHaveBeenCalledTimes(1);

    // 再走査（vol-1 完了で非 pending 化）でも双方へ差分通知されること
    rerender(
      createElement(ObserverHarness, {
        screenKey: "bookshelf",
        scheduler,
        secondaryScheduler,
        pendingVolumeIds: ["vol-2"],
        scanKey: "entrance",
        renderedItems: [
          { key: "vol-1" },
          { key: "vol-2", coverVolumeId: "vol-2" },
        ],
      }),
    );
    expect(primarySet).toHaveBeenCalledTimes(2);
    expect(secondarySet).toHaveBeenCalledTimes(2);
    expect(primarySet).toHaveBeenLastCalledWith(
      "bookshelf",
      new Set(["vol-2"]),
    );
    expect(secondarySet).toHaveBeenLastCalledWith(
      "bookshelf",
      new Set(["vol-2"]),
    );

    // アンマウント時は双方へ空 Set を通知してクリアすること
    unmount();
    expect(primarySet).toHaveBeenCalledTimes(3);
    expect(secondarySet).toHaveBeenCalledTimes(3);
    expect(primarySet).toHaveBeenLastCalledWith("bookshelf", new Set());
    expect(secondarySet).toHaveBeenLastCalledWith("bookshelf", new Set());
  });
});
