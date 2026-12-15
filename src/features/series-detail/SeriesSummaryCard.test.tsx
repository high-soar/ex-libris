import { composeStories } from "@storybook/react";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { createRef } from "react";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  type MockInstance,
  vi,
} from "vitest";
import * as CoverThumbnailModule from "../../shared/ui/CoverThumbnail";
import { SeriesSummaryCard } from "./SeriesSummaryCard";
import * as stories from "./SeriesSummaryCard.stories";

const {
  Reading,
  CompletedNoAuthors,
  EnrichedWithLongSynopsis,
  LockedMetadata,
  MetadataActionError,
  WithReaderPreset,
  SavingReaderPreset,
  ReaderPresetActionError,
} = composeStories(stories);

describe("SeriesSummaryCard", () => {
  let coverSpy: MockInstance<typeof CoverThumbnailModule.CoverThumbnail>;

  beforeEach(() => {
    coverSpy = vi
      .spyOn(CoverThumbnailModule, "CoverThumbnail")
      .mockImplementation(() => null);
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("全Storybookストーリーを描画し、代表表紙Propsと書誌メタデータ・バッジを表示する (AC-SD-01, AC-SD-06, AC-SD-08)", () => {
    const { unmount: unmountReading } = render(<Reading />);
    expect(screen.getByTestId("series-detail-title")).toHaveTextContent(
      "ダンジョン飯",
    );
    expect(screen.getByTestId("series-detail-reading")).toHaveTextContent(
      "だんじょんめし",
    );
    expect(screen.getByTestId("series-detail-authors")).toHaveTextContent(
      "九井諒子",
    );
    expect(
      screen.getByTestId("series-detail-publisher-label"),
    ).toHaveTextContent("KADOKAWA / ハルタコミックス");
    const summaryBadges = screen.getByTestId("series-detail-progress-summary");
    expect(summaryBadges).toHaveTextContent("全 14 巻");
    expect(summaryBadges).toHaveTextContent("1 / 14 冊読了");
    expect(summaryBadges).toHaveTextContent("連載中");
    expect(summaryBadges).toHaveTextContent("既刊 14 巻");
    expect(screen.queryByTestId("series-metadata-locked-badge")).toBeNull();
    expect(screen.getByTestId("series-detail-tags")).toHaveTextContent(
      "ファンタジー",
    );
    expect(screen.getByTestId("series-detail-synopsis")).toHaveTextContent(
      "妹を救うため、迷宮の魔物を調理して食べる冒険記。",
    );
    expect(screen.queryByTestId("series-synopsis-toggle-button")).toBeNull();
    const sourcesEl = screen.getByTestId("series-detail-external-sources");
    expect(within(sourcesEl).getByText("NDL")).toBeInTheDocument();
    expect(within(sourcesEl).getByText("AniList")).toBeInTheDocument();
    expect(within(sourcesEl).queryByText("Google Books")).toBeNull();
    expect(
      screen.getByTestId("series-detail-primary-read-button"),
    ).toHaveTextContent("続きを読む（第02巻）");
    expect(
      screen.getByTestId("series-toggle-metadata-lock-button"),
    ).toHaveAttribute("aria-pressed", "false");
    expect(
      screen.getByTestId("series-toggle-metadata-lock-button"),
    ).toHaveTextContent("自動更新をロック");
    expect(coverSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        coverBlob: null,
        coverStatus: "pending",
        title: "ダンジョン飯",
        badgeText: "全 14 巻",
      }),
      undefined,
    );
    unmountReading();

    coverSpy.mockClear();
    const { unmount: unmountCompleted } = render(<CompletedNoAuthors />);
    expect(screen.getByTestId("series-detail-title")).toHaveTextContent(
      "よつばと！",
    );
    expect(screen.queryByTestId("series-detail-reading")).toBeNull();
    expect(screen.queryByTestId("series-detail-authors")).toBeNull();
    expect(screen.queryByTestId("series-detail-publisher-label")).toBeNull();
    expect(screen.queryByTestId("series-detail-tags")).toBeNull();
    expect(screen.queryByTestId("series-detail-synopsis")).toBeNull();
    expect(screen.queryByTestId("series-detail-external-sources")).toBeNull();
    expect(
      screen.getByTestId("series-detail-progress-summary"),
    ).toHaveTextContent("3 / 3 冊読了");
    expect(
      screen.getByTestId("series-detail-progress-summary"),
    ).not.toHaveTextContent("連載中");
    expect(
      screen.getByTestId("series-detail-progress-summary"),
    ).not.toHaveTextContent("完結");
    expect(
      screen.getByTestId("series-detail-progress-summary"),
    ).not.toHaveTextContent("既刊");
    expect(
      screen.getByTestId("series-detail-primary-read-button"),
    ).toHaveTextContent("最初から読む（第01巻）");
    unmountCompleted();

    const { unmount: unmountEnriched } = render(<EnrichedWithLongSynopsis />);
    expect(
      screen.getByTestId("series-detail-progress-summary"),
    ).toHaveTextContent("完結");
    const enrichedSources = screen.getByTestId(
      "series-detail-external-sources",
    );
    expect(within(enrichedSources).getByText("NDL")).toBeInTheDocument();
    expect(within(enrichedSources).getByText("AniList")).toBeInTheDocument();
    expect(
      within(enrichedSources).getByText("Google Books"),
    ).toBeInTheDocument();
    const toggleSynopsisBtn = screen.getByTestId(
      "series-synopsis-toggle-button",
    );
    expect(toggleSynopsisBtn).toHaveTextContent("続きを読む");
    expect(toggleSynopsisBtn).toHaveAttribute("aria-expanded", "false");
    expect(screen.getByTestId("series-detail-synopsis")).not.toHaveTextContent(
      "異色グルメファンタジーの決定版です。",
    );
    fireEvent.click(toggleSynopsisBtn);
    expect(toggleSynopsisBtn).toHaveTextContent("閉じる");
    expect(toggleSynopsisBtn).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByTestId("series-detail-synopsis")).toHaveTextContent(
      "異色グルメファンタジーの決定版です。",
    );
    fireEvent.click(toggleSynopsisBtn);
    expect(toggleSynopsisBtn).toHaveTextContent("続きを読む");
    unmountEnriched();

    const { unmount: unmountLocked } = render(<LockedMetadata />);
    expect(
      screen.getByTestId("series-metadata-locked-badge"),
    ).toHaveTextContent("書誌ロック中");
    const lockBtn = screen.getByTestId("series-toggle-metadata-lock-button");
    expect(lockBtn).toHaveAttribute("aria-pressed", "true");
    expect(lockBtn).toHaveTextContent("ロック中（解除）");
    unmountLocked();

    render(<MetadataActionError />);
    const errorAlert = screen.getByTestId("series-metadata-action-error");
    expect(errorAlert).toHaveAttribute("role", "alert");
    expect(errorAlert).toHaveTextContent(
      "書誌ロック状態の更新に失敗しました。",
    );
  });

  it("各種アクションボタン・ref 転送・isSavingMetadata 時の disabled 制御が動作する (AC-SD-03, AC-SD-09, AC-SD-10, AC-SD-11)", () => {
    const onQuickRead = vi.fn();
    const onOpenMetadataSearch = vi.fn();
    const onOpenMetadataEdit = vi.fn();
    const onToggleMetadataLock = vi.fn();
    const openSearchRef = createRef<HTMLButtonElement | null>();
    const openEditRef = createRef<HTMLButtonElement | null>();

    const { rerender } = render(
      <SeriesSummaryCard
        series={{
          ...Reading.args.series!,
          authors: ["九井諒子", "監修チーム"],
          publisher: "KADOKAWA",
          label: "",
        }}
        representativeVolume={Reading.args.representativeVolume!}
        volumeCount={Reading.args.volumeCount!}
        completedCount={Reading.args.completedCount!}
        quickLaunch={Reading.args.quickLaunch!}
        openSearchButtonRef={openSearchRef}
        openEditButtonRef={openEditRef}
        onQuickRead={onQuickRead}
        onOpenMetadataSearch={onOpenMetadataSearch}
        onOpenMetadataEdit={onOpenMetadataEdit}
        onToggleMetadataLock={onToggleMetadataLock}
      />,
    );

    expect(screen.getByTestId("series-detail-authors")).toHaveTextContent(
      "九井諒子 / 監修チーム",
    );
    expect(
      screen.getByTestId("series-detail-publisher-label"),
    ).toHaveTextContent("KADOKAWA");
    expect(openSearchRef.current).toBe(
      screen.getByTestId("series-open-metadata-search-button"),
    );
    expect(openEditRef.current).toBe(
      screen.getByTestId("series-open-metadata-edit-button"),
    );

    fireEvent.click(screen.getByTestId("series-detail-primary-read-button"));
    expect(onQuickRead).toHaveBeenCalledWith("vol-2");

    fireEvent.click(screen.getByTestId("series-open-metadata-search-button"));
    expect(onOpenMetadataSearch).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByTestId("series-open-metadata-edit-button"));
    expect(onOpenMetadataEdit).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByTestId("series-toggle-metadata-lock-button"));
    expect(onToggleMetadataLock).toHaveBeenCalledTimes(1);

    // isSavingMetadata=true 時は書誌操作ボタン群がすべて disabled になり、レーベル単独・120文字境界も正しく描画されること
    rerender(
      <SeriesSummaryCard
        series={{
          ...Reading.args.series!,
          publisher: "",
          label: "ハルタコミックス",
          synopsis: "あ".repeat(120),
          externalIds: { googleBooksId: "gb-1" },
        }}
        representativeVolume={Reading.args.representativeVolume!}
        volumeCount={Reading.args.volumeCount!}
        completedCount={Reading.args.completedCount!}
        quickLaunch={Reading.args.quickLaunch!}
        isSavingMetadata={true}
        metadataActionError=""
        onQuickRead={onQuickRead}
        onOpenMetadataSearch={onOpenMetadataSearch}
        onOpenMetadataEdit={onOpenMetadataEdit}
        onToggleMetadataLock={onToggleMetadataLock}
      />,
    );

    expect(
      screen.getByTestId("series-detail-publisher-label"),
    ).toHaveTextContent("ハルタコミックス");
    expect(screen.queryByTestId("series-synopsis-toggle-button")).toBeNull();
    expect(screen.queryByTestId("series-metadata-action-error")).toBeNull();
    expect(
      screen.getByTestId("series-open-metadata-search-button"),
    ).toBeDisabled();
    expect(
      screen.getByTestId("series-open-metadata-edit-button"),
    ).toBeDisabled();
    expect(
      screen.getByTestId("series-toggle-metadata-lock-button"),
    ).toBeDisabled();
  });

  it("代表表紙が pending のときのみ data-cover-volume-id を付与する (AC-SD-07)", () => {
    const { unmount } = render(<Reading />);
    expect(screen.getByTestId("series-summary-card")).toHaveAttribute(
      "data-cover-volume-id",
      "vol-1",
    );
    unmount();

    render(
      <SeriesSummaryCard
        series={Reading.args.series!}
        representativeVolume={{
          ...Reading.args.representativeVolume!,
          coverStatus: "ready",
        }}
        volumeCount={Reading.args.volumeCount!}
        completedCount={Reading.args.completedCount!}
        quickLaunch={Reading.args.quickLaunch!}
        onQuickRead={vi.fn()}
        onOpenMetadataSearch={vi.fn()}
        onOpenMetadataEdit={vi.fn()}
        onToggleMetadataLock={vi.fn()}
      />,
    );
    expect(screen.getByTestId("series-summary-card")).not.toHaveAttribute(
      "data-cover-volume-id",
    );
  });

  it("所属手動コレクションチップ一覧（1件以上表示・0件非表示）とコレクション設定ボタン・保存中disabledが動作する (AC-SD-13, AC-SD-14)", () => {
    const onOpenCollections = vi.fn();
    const collectionsButtonRef = createRef<HTMLButtonElement | null>();

    const { rerender } = render(
      <SeriesSummaryCard
        series={Reading.args.series!}
        representativeVolume={Reading.args.representativeVolume!}
        volumeCount={Reading.args.volumeCount!}
        completedCount={Reading.args.completedCount!}
        quickLaunch={Reading.args.quickLaunch!}
        assignedCollections={Reading.args.assignedCollections}
        collectionsButtonRef={collectionsButtonRef}
        onQuickRead={vi.fn()}
        onOpenCollections={onOpenCollections}
        onOpenMetadataSearch={vi.fn()}
        onOpenMetadataEdit={vi.fn()}
        onToggleMetadataLock={vi.fn()}
      />,
    );

    const chips = screen.getByTestId("series-detail-collections");
    expect(chips).toHaveTextContent("お気に入り");
    expect(chips).toHaveTextContent("再読したい名作");

    const openCollectionsButton = screen.getByTestId(
      "series-open-collections-button",
    );
    expect(collectionsButtonRef.current).toBe(openCollectionsButton);
    expect(openCollectionsButton).not.toBeDisabled();
    fireEvent.click(openCollectionsButton);
    expect(onOpenCollections).toHaveBeenCalledTimes(1);

    // コレクション保存中・0件時はチップ非表示＆ボタン disabled
    rerender(
      <SeriesSummaryCard
        series={Reading.args.series!}
        representativeVolume={Reading.args.representativeVolume!}
        volumeCount={Reading.args.volumeCount!}
        completedCount={Reading.args.completedCount!}
        quickLaunch={Reading.args.quickLaunch!}
        assignedCollections={[]}
        isSavingCollections={true}
        onQuickRead={vi.fn()}
        onOpenCollections={onOpenCollections}
        onOpenMetadataSearch={vi.fn()}
        onOpenMetadataEdit={vi.fn()}
        onToggleMetadataLock={vi.fn()}
      />,
    );
    expect(screen.queryByTestId("series-detail-collections")).toBeNull();
    expect(screen.getByTestId("series-open-collections-button")).toBeDisabled();

    // 書誌保存中もコレクション設定ボタンが disabled
    rerender(
      <SeriesSummaryCard
        series={Reading.args.series!}
        representativeVolume={Reading.args.representativeVolume!}
        volumeCount={Reading.args.volumeCount!}
        completedCount={Reading.args.completedCount!}
        quickLaunch={Reading.args.quickLaunch!}
        isSavingMetadata={true}
        onQuickRead={vi.fn()}
        onOpenCollections={onOpenCollections}
        onOpenMetadataSearch={vi.fn()}
        onOpenMetadataEdit={vi.fn()}
        onToggleMetadataLock={vi.fn()}
      />,
    );
    expect(screen.getByTestId("series-open-collections-button")).toBeDisabled();
  });

  it("作品別リーダー設定サマリ＆リセット行（有効時表示・未設定/破損時非表示・保存中保護・エラー表示）が仕様通り動作する (AC-SD-21)", () => {
    const onResetReaderPreset = vi.fn();

    // 1. Reading (readerPresetJson=null) 時はセクション非表示
    const { unmount: unmountReading } = render(<Reading />);
    expect(screen.queryByTestId("series-reader-preset-section")).toBeNull();
    unmountReading();

    // 2. 破損 JSON 時もセクション非表示
    const { unmount: unmountCorrupt } = render(
      <SeriesSummaryCard
        series={{
          ...Reading.args.series!,
          readerPresetJson: "{broken-json",
        }}
        representativeVolume={Reading.args.representativeVolume!}
        volumeCount={Reading.args.volumeCount!}
        completedCount={Reading.args.completedCount!}
        quickLaunch={Reading.args.quickLaunch!}
        onQuickRead={vi.fn()}
        onOpenMetadataSearch={vi.fn()}
        onOpenMetadataEdit={vi.fn()}
        onToggleMetadataLock={vi.fn()}
      />,
    );
    expect(screen.queryByTestId("series-reader-preset-section")).toBeNull();
    unmountCorrupt();

    // 3. WithReaderPreset ストーリー: サマリ文とリセットボタン表示＆クリック発火
    const { unmount: unmountPreset } = render(
      <WithReaderPreset onResetReaderPreset={onResetReaderPreset} />,
    );
    expect(
      screen.getByTestId("series-reader-preset-section"),
    ).toBeInTheDocument();
    expect(
      screen.getByTestId("series-reader-preset-summary"),
    ).toHaveTextContent("左開き・単ページ・半裁ON・余白カットON・画質調整あり");
    const resetBtn = screen.getByTestId("series-reset-reader-preset-button");
    expect(resetBtn).toHaveTextContent("作品設定をリセット");
    expect(resetBtn).toBeEnabled();
    expect(screen.queryByTestId("series-reader-preset-error")).toBeNull();

    fireEvent.click(resetBtn);
    expect(onResetReaderPreset).toHaveBeenCalledTimes(1);
    unmountPreset();

    // 4. SavingReaderPreset ストーリー: プライマリ起動ボタン＋リセットボタン＋アクション行4ボタンすべてが disabled 保護される
    const { unmount: unmountSaving } = render(<SavingReaderPreset />);
    expect(
      screen.getByTestId("series-detail-primary-read-button"),
    ).toBeDisabled();
    expect(
      screen.getByTestId("series-reset-reader-preset-button"),
    ).toBeDisabled();
    expect(screen.getByTestId("series-open-collections-button")).toBeDisabled();
    expect(
      screen.getByTestId("series-open-metadata-search-button"),
    ).toBeDisabled();
    expect(
      screen.getByTestId("series-open-metadata-edit-button"),
    ).toBeDisabled();
    expect(
      screen.getByTestId("series-toggle-metadata-lock-button"),
    ).toBeDisabled();
    unmountSaving();

    // 5. ReaderPresetActionError ストーリー: role="alert" エラー表示、空文字時は非表示
    const { unmount: unmountError } = render(<ReaderPresetActionError />);
    const presetError = screen.getByTestId("series-reader-preset-error");
    expect(presetError).toHaveAttribute("role", "alert");
    expect(presetError).toHaveTextContent(
      "作品別リーダー設定のリセットに失敗しました。",
    );
    unmountError();

    // 6. isSavingMetadata / isSavingCollections / isReadDisabled=true 中もプライマリ起動ボタン・リセットボタンは disabled、空文字エラーは非表示
    const { rerender } = render(
      <WithReaderPreset isSavingMetadata={true} readerPresetActionError="" />,
    );
    expect(
      screen.getByTestId("series-detail-primary-read-button"),
    ).toBeDisabled();
    expect(
      screen.getByTestId("series-reset-reader-preset-button"),
    ).toBeDisabled();
    expect(screen.queryByTestId("series-reader-preset-error")).toBeNull();

    rerender(<WithReaderPreset isSavingCollections={true} />);
    expect(
      screen.getByTestId("series-detail-primary-read-button"),
    ).toBeDisabled();
    expect(
      screen.getByTestId("series-reset-reader-preset-button"),
    ).toBeDisabled();

    rerender(<WithReaderPreset isReadDisabled={true} />);
    expect(
      screen.getByTestId("series-detail-primary-read-button"),
    ).toBeDisabled();

    rerender(<WithReaderPreset isReadDisabled={false} />);
    expect(
      screen.getByTestId("series-detail-primary-read-button"),
    ).toBeEnabled();
  });
});
