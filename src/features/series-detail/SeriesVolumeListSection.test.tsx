import { composeStories } from "@storybook/react";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  type MockInstance,
  vi,
} from "vitest";
import { COMPACT_LANDSCAPE_MEDIA_QUERY } from "../../shared/bookshelf/virtualShelfMath";
import { getWingThemePresetMeta } from "../../shared/bookshelf/wingTheme";
import * as CoverThumbnailModule from "../../shared/ui/CoverThumbnail";
import type { SeriesDetailVolumeItem } from "../bookshelf/bookshelfViewModel";
import { SeriesVolumeListSection } from "./SeriesVolumeListSection";
import * as stories from "./SeriesVolumeListSection.stories";

const {
  MixedVolumes,
  CoverEditMode,
  ListView,
  WithCoverErrors,
  WithCoverErrorsDisabled,
} = composeStories(stories);

interface MockMediaQueryList {
  matches: boolean;
  media: string;
  addEventListener: ReturnType<typeof vi.fn>;
  removeEventListener: ReturnType<typeof vi.fn>;
  triggerChange: (nextMatches: boolean) => void;
}

function createMockMatchMedia(
  initialMatches: Readonly<Record<string, boolean>> = {},
) {
  const lists = new Map<string, MockMediaQueryList>();

  const matchMediaMock = vi.fn((query: string) => {
    const existing = lists.get(query);
    if (existing !== undefined) {
      return existing as unknown as MediaQueryList;
    }
    const listeners = new Set<() => void>();
    const mql: MockMediaQueryList = {
      matches: initialMatches[query] ?? false,
      media: query,
      addEventListener: vi.fn((_event: string, listener: () => void) => {
        listeners.add(listener);
      }),
      removeEventListener: vi.fn((_event: string, listener: () => void) => {
        listeners.delete(listener);
      }),
      triggerChange: (nextMatches: boolean) => {
        mql.matches = nextMatches;
        for (const listener of listeners) {
          listener();
        }
      },
    };
    lists.set(query, mql);
    return mql as unknown as MediaQueryList;
  });

  return { matchMediaMock, lists };
}

describe("SeriesVolumeListSection", () => {
  let coverSpy: MockInstance<typeof CoverThumbnailModule.CoverThumbnail>;
  const originalMatchMedia = window.matchMedia;
  const originalResizeObserver = globalThis.ResizeObserver;

  beforeEach(() => {
    coverSpy = vi
      .spyOn(CoverThumbnailModule, "CoverThumbnail")
      .mockImplementation(() => null);
  });

  afterEach(() => {
    cleanup();
    window.matchMedia = originalMatchMedia;
    globalThis.ResizeObserver = originalResizeObserver;
    vi.restoreAllMocks();
  });

  it("既定の木製本棚モードで館照明テーマ・棚段・最下段マーカー・合本/読了/進捗バーを描画し、タップでリーダーを起動する (AC-SD-02, AC-SD-03, AC-SD-06, AC-SD-15)", () => {
    const onSelectVolume = vi.fn();
    const onChangeDisplayMode = vi.fn();
    const onToggleCoverEditMode = vi.fn();

    render(
      <MixedVolumes
        shelfWidthPx={360}
        isCompactLandscape={false}
        onSelectVolume={onSelectVolume}
        onChangeDisplayMode={onChangeDisplayMode}
        onToggleCoverEditMode={onToggleCoverEditMode}
      />,
    );

    expect(screen.getByTestId("series-volume-list")).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 2 })).toHaveTextContent(
      "収録巻（5 巻）",
    );
    expect(screen.queryByTestId("series-cover-error-banner")).toBeNull();
    expect(screen.queryByTestId("series-cover-edit-banner")).toBeNull();

    // 表示切替トグルと表紙調整ボタンの初期状態
    const shelfBtn = screen.getByTestId("series-volume-mode-shelf");
    const listBtn = screen.getByTestId("series-volume-mode-list");
    const editBtn = screen.getByTestId("series-cover-edit-mode-button");
    expect(shelfBtn).toHaveAttribute("aria-pressed", "true");
    expect(listBtn).toHaveAttribute("aria-pressed", "false");
    expect(editBtn).toHaveAttribute("aria-pressed", "false");
    expect(editBtn).toBeEnabled();

    fireEvent.click(listBtn);
    expect(onChangeDisplayMode).toHaveBeenCalledWith("list");
    fireEvent.click(shelfBtn);
    expect(onChangeDisplayMode).toHaveBeenCalledWith("shelf");
    fireEvent.click(editBtn);
    expect(onToggleCoverEditMode).toHaveBeenCalledTimes(1);

    // 棚コンテナの館照明テーマ CSS 変数注入
    const shelf = screen.getByTestId("series-volume-shelf");
    const amberMeta = getWingThemePresetMeta("amber");
    expect(shelf).toHaveAttribute("data-wing-theme", "amber");
    expect(shelf.style.getPropertyValue("--wing-accent")).toBe(
      amberMeta.accentColor,
    );
    expect(shelf.style.getPropertyValue("--wing-light")).toBe(
      amberMeta.wingLight,
    );

    // 幅 360px → 3 列なので 5 巻 = 2 段 + 最下段マーカー
    const tiers = screen.getAllByTestId("series-shelf-tier");
    expect(tiers).toHaveLength(2);
    expect(screen.getByTestId("series-shelf-bottom-marker")).toHaveTextContent(
      "— 棚の最下段 —",
    );

    const items = screen.getAllByTestId("series-volume-item");
    expect(items).toHaveLength(5);
    expect(coverSpy).toHaveBeenCalledTimes(5);
    expect(coverSpy.mock.calls[0]?.[0]).toMatchObject({
      title: "第01巻",
      variant: "shelf-tile",
    });

    // 1巻: 読了・100%・済バッジあり・合本なし・通常本棚では代表バッジ非表示・pending のため data-cover-volume-id 付与
    const first = within(items[0]!);
    expect(items[0]).toHaveAttribute("data-volume-id", "vol-1");
    expect(items[0]).toHaveAttribute("data-cover-volume-id", "vol-1");
    expect(first.getByTestId("volume-label")).toHaveTextContent("第01巻");
    expect(first.queryByTestId("volume-omnibus-badge")).toBeNull();
    expect(first.getByTestId("volume-completed-badge")).toHaveTextContent("済");
    expect(first.queryByTestId("volume-representative-badge")).toBeNull();
    expect(first.getByTestId("volume-progress-bar")).toHaveStyle({
      width: "100%",
    });

    // 2巻: 読書中・25%・済バッジなし
    const second = within(items[1]!);
    expect(second.queryByTestId("volume-completed-badge")).toBeNull();
    expect(second.getByTestId("volume-progress-bar")).toHaveStyle({
      width: "25%",
    });

    // 3巻: 合本・未読・進捗バーなし
    const third = within(items[2]!);
    expect(third.getByTestId("volume-label")).toHaveTextContent(
      "第03-05巻 合本",
    );
    expect(third.getByTestId("volume-omnibus-badge")).toHaveTextContent("合本");
    expect(third.queryByTestId("volume-progress-bar")).toBeNull();

    // 通常タップで即座に onSelectVolume 発火
    const openButtons = screen.getAllByTestId("open-volume-reader-button");
    fireEvent.click(openButtons[2]!);
    expect(onSelectVolume).toHaveBeenCalledWith("vol-omnibus");
  });

  it("表紙調整モードで補助バナー・一括再抽出ボタン・代表バッジ・カスタム設定要約バッジを表示し、タップで設定モーダルコールバックを呼ぶ (AC-SD-16)", () => {
    const onOpenVolumeCoverSettings = vi.fn();
    const onReextractAllCovers = vi.fn();

    render(
      <CoverEditMode
        shelfWidthPx={600}
        onOpenVolumeCoverSettings={onOpenVolumeCoverSettings}
        onReextractAllCovers={onReextractAllCovers}
      />,
    );

    // 補助バナーと一括再抽出ボタン
    const editBanner = screen.getByTestId("series-cover-edit-banner");
    expect(editBanner).toBeInTheDocument();
    const reextractBtn = screen.getByTestId(
      "series-reextract-all-covers-button",
    );
    expect(reextractBtn).toBeEnabled();
    fireEvent.click(reextractBtn);
    expect(onReextractAllCovers).toHaveBeenCalledTimes(1);

    // エメラルド館テーマ連動 & 幅 600px (4列) → 5巻は2段
    const shelf = screen.getByTestId("series-volume-shelf");
    const emeraldMeta = getWingThemePresetMeta("emerald");
    expect(shelf).toHaveAttribute("data-wing-theme", "emerald");
    expect(shelf.style.getPropertyValue("--wing-accent")).toBe(
      emeraldMeta.accentColor,
    );
    expect(screen.getAllByTestId("series-shelf-tier")).toHaveLength(2);

    // 通常リーダー起動ボタンは出ず、表紙編集ボタンが出る
    expect(screen.queryAllByTestId("open-volume-reader-button")).toHaveLength(
      0,
    );
    const editButtons = screen.getAllByTestId("edit-volume-cover-button");
    expect(editButtons).toHaveLength(5);

    const items = screen.getAllByTestId("series-volume-item");
    // 1巻: 代表あり・カスタム設定なし（auto + 0）
    expect(
      within(items[0]!).getByTestId("volume-representative-badge"),
    ).toHaveTextContent("代表");
    expect(
      within(items[0]!).queryByTestId("volume-cover-custom-badge"),
    ).toBeNull();

    // 2巻: left-half + pageIndex 1 (2P) → "2P・左半"
    expect(
      within(items[1]!).queryByTestId("volume-representative-badge"),
    ).toBeNull();
    expect(
      within(items[1]!).getByTestId("volume-cover-custom-badge"),
    ).toHaveTextContent("2P・左半");

    // 3巻: full + pageIndex 0 → "全体"
    expect(
      within(items[2]!).getByTestId("volume-cover-custom-badge"),
    ).toHaveTextContent("全体");

    // 4巻: right-half + pageIndex 0 → "右半"
    expect(
      within(items[3]!).getByTestId("volume-cover-custom-badge"),
    ).toHaveTextContent("右半");

    // 5巻: auto + pageIndex 2 (3P) → "3P"
    expect(
      within(items[4]!).getByTestId("volume-cover-custom-badge"),
    ).toHaveTextContent("3P");

    // タイルクリックで volumeId と triggerElement を通知
    fireEvent.click(editButtons[1]!);
    expect(onOpenVolumeCoverSettings).toHaveBeenCalledWith(
      "vol-2",
      editButtons[1],
    );
  });

  it("表紙設定保存中や再抽出不可時に表紙調整ボタン・一括再抽出ボタン・編集タイルを無効化する (AC-SD-16)", () => {
    render(
      <SeriesVolumeListSection
        volumes={MixedVolumes.args.volumes!}
        displayMode="shelf"
        isCoverEditMode={true}
        isSavingCoverSettings={true}
        canRetryCovers={true}
        shelfWidthPx={760}
        onSelectVolume={vi.fn()}
      />,
    );

    // 幅 760px → 5 列なので 5 巻 = 1 段
    expect(screen.getAllByTestId("series-shelf-tier")).toHaveLength(1);
    expect(screen.getByTestId("series-cover-edit-mode-button")).toBeDisabled();
    expect(
      screen.getByTestId("series-reextract-all-covers-button"),
    ).toBeDisabled();
    for (const btn of screen.getAllByTestId("edit-volume-cover-button")) {
      expect(btn).toBeDisabled();
    }
  });

  it("リスト表示モードで横長カード・代表バッジ・常設の表紙設定ボタンを兄弟要素で描画し、各コールバックを呼び出す (AC-SD-02, AC-SD-15)", () => {
    const onSelectVolume = vi.fn();
    const onOpenVolumeCoverSettings = vi.fn();

    render(
      <ListView
        onSelectVolume={onSelectVolume}
        onOpenVolumeCoverSettings={onOpenVolumeCoverSettings}
      />,
    );

    // リストモードでは本棚コンテナ・表紙調整ボタン・調整バナーは非表示
    expect(screen.queryByTestId("series-volume-shelf")).toBeNull();
    expect(screen.queryByTestId("series-cover-edit-mode-button")).toBeNull();
    expect(screen.queryByTestId("series-cover-edit-banner")).toBeNull();
    expect(screen.getByTestId("series-volume-mode-list")).toHaveAttribute(
      "aria-pressed",
      "true",
    );

    const items = screen.getAllByTestId("series-volume-item");
    expect(items).toHaveLength(3);

    // 1巻: 読了・100%・代表バッジあり・ファイル名・サイズ・詳細進捗
    const first = within(items[0]!);
    expect(first.getByTestId("volume-label")).toHaveTextContent("第01巻");
    expect(first.getByTestId("volume-representative-badge")).toHaveTextContent(
      "代表",
    );
    expect(first.getByTestId("volume-read-status")).toHaveTextContent("読了");
    expect(first.getByTestId("volume-raw-filename")).toHaveTextContent(
      "[九井諒子] ダンジョン飯 第01巻.zip",
    );
    expect(first.getByTestId("volume-file-size")).toHaveTextContent("46.0 MB");
    expect(first.getByTestId("volume-progress-text")).toHaveTextContent(
      "192 / 192 ページ",
    );
    expect(first.getByTestId("volume-progress-bar")).toHaveStyle({
      width: "100%",
    });

    // 2巻: 読書中・25%・代表バッジなし
    const second = within(items[1]!);
    expect(second.queryByTestId("volume-representative-badge")).toBeNull();
    expect(second.getByTestId("volume-read-status")).toHaveTextContent(
      "読書中",
    );
    expect(second.getByTestId("volume-progress-text")).toHaveTextContent(
      "48 / 192 ページ",
    );
    expect(second.getByTestId("volume-progress-bar")).toHaveStyle({
      width: "25%",
    });

    // 3巻: 合本・未読・進捗なし
    const third = within(items[2]!);
    expect(third.getByTestId("volume-omnibus-badge")).toHaveTextContent("合本");
    expect(third.getByTestId("volume-read-status")).toHaveTextContent("未読");
    expect(third.queryByTestId("volume-progress")).toBeNull();

    // メインのリーダー起動ボタンと右端の表紙設定ボタンが独立して機能すること
    const openBtns = screen.getAllByTestId("open-volume-reader-button");
    const coverSettingBtns = screen.getAllByTestId(
      "open-volume-cover-settings-button",
    );
    expect(coverSettingBtns).toHaveLength(3);

    fireEvent.click(openBtns[0]!);
    expect(onSelectVolume).toHaveBeenCalledWith("vol-1");
    expect(onOpenVolumeCoverSettings).not.toHaveBeenCalled();

    fireEvent.click(coverSettingBtns[1]!);
    expect(onOpenVolumeCoverSettings).toHaveBeenCalledWith(
      "vol-2",
      coverSettingBtns[1],
    );
    expect(onSelectVolume).toHaveBeenCalledTimes(1);
  });

  it("リスト表示モードで表紙設定保存中は各巻の表紙設定ボタンを無効化し、非pending巻にはdata-cover-volume-idを付与しない", () => {
    render(
      <ListView
        volumes={MixedVolumes.args.volumes!}
        isSavingCoverSettings={true}
      />,
    );

    const items = screen.getAllByTestId("series-volume-item");
    expect(items[0]).toHaveAttribute("data-cover-volume-id", "vol-1");
    expect(items[3]).not.toHaveAttribute("data-cover-volume-id");

    for (const btn of screen.getAllByTestId(
      "open-volume-cover-settings-button",
    )) {
      expect(btn).toBeDisabled();
    }
  });

  it("表紙エラー巻があるときのみ再試行バーを表示し、活性制御・コールバック・非pending行の属性除外を検証する (AC-SD-07)", () => {
    const onRetryFailedCovers = vi.fn();
    const { unmount } = render(
      <WithCoverErrors onRetryFailedCovers={onRetryFailedCovers} />,
    );

    const banner = screen.getByTestId("series-cover-error-banner");
    expect(banner).toHaveTextContent("2 冊の表紙取得に失敗しました");
    const retryButton = screen.getByTestId("series-retry-failed-covers-button");
    expect(retryButton).toBeEnabled();
    fireEvent.click(retryButton);
    expect(onRetryFailedCovers).toHaveBeenCalledTimes(1);

    // ready / error の巻には data-cover-volume-id が付与されないこと
    const items = screen.getAllByTestId("series-volume-item");
    for (const item of items) {
      expect(item).not.toHaveAttribute("data-cover-volume-id");
    }
    unmount();

    render(<WithCoverErrorsDisabled />);
    expect(
      screen.getByTestId("series-retry-failed-covers-button"),
    ).toBeDisabled();
  });

  it("shelfWidthPx未指定時にResizeObserver・clientWidth・matchMedia(compactLandscape/tablet)で列数を決定しフォールバックも動作する (AC-SD-15)", () => {
    const { matchMediaMock, lists } = createMockMatchMedia({
      "(min-width: 768px)": true,
      [COMPACT_LANDSCAPE_MEDIA_QUERY]: false,
    });
    window.matchMedia = matchMediaMock;

    let observerCallback: ResizeObserverCallback | null = null;
    const disconnectSpy = vi.fn();
    const observeSpy = vi.fn();

    class MockResizeObserver {
      constructor(callback: ResizeObserverCallback) {
        observerCallback = callback;
      }
      observe = observeSpy;
      unobserve = vi.fn();
      disconnect = disconnectSpy;
    }
    globalThis.ResizeObserver =
      MockResizeObserver as unknown as typeof ResizeObserver;

    const { unmount } = render(
      <SeriesVolumeListSection
        volumes={MixedVolumes.args.volumes!}
        displayMode="shelf"
        onSelectVolume={vi.fn()}
      />,
    );

    // clientWidth === 0 のためタブレットフォールバック幅 560px → 4 列 → 5 巻 = 2 段
    expect(observeSpy).toHaveBeenCalledTimes(1);
    expect(screen.getAllByTestId("series-shelf-tier")).toHaveLength(2);

    // ResizeObserver が 540px を通知＋compactLandscape ON → 5 列 → 5 巻 = 1 段
    act(() => {
      observerCallback?.(
        [
          {
            contentRect: { width: 540 } as DOMRectReadOnly,
          } as ResizeObserverEntry,
        ],
        {} as ResizeObserver,
      );
    });
    // まだ compactLandscape false なので 540px は 4 列 (2段)
    expect(screen.getAllByTestId("series-shelf-tier")).toHaveLength(2);

    act(() => {
      lists.get(COMPACT_LANDSCAPE_MEDIA_QUERY)?.triggerChange(true);
    });
    // compactLandscape true + 540px >= 480px → 5 列 (1段)
    expect(screen.getAllByTestId("series-shelf-tier")).toHaveLength(1);

    // ResizeObserver が空配列や width 0 を通知した場合はフォールバック維持（tablet=false → 310px → 3 列 → 2 段）
    act(() => {
      lists.get("(min-width: 768px)")?.triggerChange(false);
      observerCallback?.([], {} as ResizeObserver);
    });
    expect(screen.getAllByTestId("series-shelf-tier")).toHaveLength(2);

    unmount();
    expect(disconnectSpy).toHaveBeenCalledTimes(1);
  });

  it("ResizeObserver非対応環境・matchMedia非対応環境・clientWidth正値・読書中progressPercent=null・0巻の境界条件を安全に処理する", () => {
    // matchMedia なし & ResizeObserver なし
    window.matchMedia = undefined as unknown as typeof window.matchMedia;
    globalThis.ResizeObserver = undefined as unknown as typeof ResizeObserver;

    const clientWidthSpy = vi
      .spyOn(HTMLElement.prototype, "clientWidth", "get")
      .mockReturnValue(740);

    const readingWithoutPercent: SeriesDetailVolumeItem = {
      ...MixedVolumes.args.volumes![1]!,
      progress: null,
      progressPercent: null,
      readStatus: "reading",
    };

    const { rerender } = render(
      <SeriesVolumeListSection
        volumes={[
          readingWithoutPercent,
          MixedVolumes.args.volumes![0]!,
          MixedVolumes.args.volumes![2]!,
          MixedVolumes.args.volumes![3]!,
          MixedVolumes.args.volumes![4]!,
        ]}
        displayMode="shelf"
        onSelectVolume={vi.fn()}
      />,
    );

    // clientWidth=740 → 5 列 → 5 巻 = 1 段
    expect(screen.getAllByTestId("series-shelf-tier")).toHaveLength(1);
    // reading かつ progressPercent=null → 0% バー
    const firstItem = screen.getAllByTestId("series-volume-item")[0]!;
    expect(within(firstItem).getByTestId("volume-progress-bar")).toHaveStyle({
      width: "0%",
    });

    // 0 巻時は棚段・最下段マーカーを出さない
    rerender(
      <SeriesVolumeListSection
        volumes={[]}
        displayMode="shelf"
        onSelectVolume={vi.fn()}
      />,
    );
    expect(screen.queryAllByTestId("series-shelf-tier")).toHaveLength(0);
    expect(screen.queryByTestId("series-shelf-bottom-marker")).toBeNull();

    clientWidthSpy.mockRestore();
  });

  it("isReadDisabled=true 時は木製本棚モード・リストモード双方のリーダー起動ボタンを無効化する (R1-05, AC-SD-03)", () => {
    const onSelectVolume = vi.fn();

    // 1. 木製本棚モード
    const { rerender, unmount } = render(
      <MixedVolumes
        shelfWidthPx={600}
        isReadDisabled={true}
        onSelectVolume={onSelectVolume}
      />,
    );
    for (const btn of screen.getAllByTestId("open-volume-reader-button")) {
      expect(btn).toBeDisabled();
      fireEvent.click(btn);
    }
    expect(onSelectVolume).not.toHaveBeenCalled();

    rerender(
      <MixedVolumes
        shelfWidthPx={600}
        isReadDisabled={false}
        onSelectVolume={onSelectVolume}
      />,
    );
    const shelfButtons = screen.getAllByTestId("open-volume-reader-button");
    expect(shelfButtons[0]).toBeEnabled();
    fireEvent.click(shelfButtons[0]!);
    expect(onSelectVolume).toHaveBeenCalledTimes(1);
    unmount();

    // 2. リスト表示モード
    onSelectVolume.mockClear();
    const { rerender: rerenderList } = render(
      <ListView isReadDisabled={true} onSelectVolume={onSelectVolume} />,
    );
    for (const btn of screen.getAllByTestId("open-volume-reader-button")) {
      expect(btn).toBeDisabled();
      fireEvent.click(btn);
    }
    expect(onSelectVolume).not.toHaveBeenCalled();

    rerenderList(
      <ListView isReadDisabled={false} onSelectVolume={onSelectVolume} />,
    );
    const listButtons = screen.getAllByTestId("open-volume-reader-button");
    expect(listButtons[0]).toBeEnabled();
    fireEvent.click(listButtons[0]!);
    expect(onSelectVolume).toHaveBeenCalledTimes(1);
  });
});
