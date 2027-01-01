import { composeStories } from "@storybook/react";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BookshelfToolbar } from "./BookshelfToolbar";
import * as stories from "./BookshelfToolbar.stories";

const {
  Default,
  FilteredWithChips,
  CollectionFiltered,
  WithSyncResult,
  UnsyncedWithError,
  CoverExtracting,
  CoverPausedWithErrors,
  CoverErrorsOnly,
  CoverRestoringFromCloud,
} = composeStories(stories);

describe("BookshelfToolbar", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("全Storybookストーリーを描画し件数・最終同期日時・同期結果・エラーアラート・アクティブフィルタを表示すること (AC-BS-09, AC-BS-10, AC-BS-13, AC-BS-15)", () => {
    const { unmount: unmountDefault } = render(<Default />);
    expect(screen.getByTestId("bookshelf-toolbar")).toBeInTheDocument();
    expect(screen.getByTestId("bookshelf-series-count")).toHaveTextContent(
      "全 12 作品 / 148 冊",
    );
    expect(screen.getByTestId("bookshelf-last-synced")).toHaveTextContent(
      "最終同期: 2026/11/25 21:30",
    );
    expect(screen.getByTestId("bookshelf-sort-select")).toHaveValue(
      "lastReadDesc",
    );
    expect(screen.queryByTestId("bookshelf-active-filters")).toBeNull();
    expect(screen.queryByTestId("bookshelf-sync-error")).toBeNull();
    expect(screen.queryByTestId("bookshelf-cover-status")).toBeNull();
    unmountDefault();

    const { unmount: unmountFiltered } = render(<FilteredWithChips />);
    expect(screen.getByTestId("bookshelf-series-count")).toHaveTextContent(
      "絞り込み中: 3 / 全 12 作品（28 / 148 冊）",
    );
    expect(screen.getByTestId("bookshelf-sort-select")).toHaveValue(
      "authorAsc",
    );
    const activeFilters = screen.getByTestId("bookshelf-active-filters");
    expect(activeFilters).toHaveTextContent("キーワード: ダンジョン");
    expect(activeFilters).toHaveTextContent("館: ファンタジー館");
    expect(activeFilters).toHaveTextContent("状態: 読書中");
    expect(activeFilters).toHaveTextContent("#ファンタジー");
    expect(activeFilters).toHaveTextContent("#グルメ");
    expect(
      screen.getByTestId("bookshelf-clear-filter-button"),
    ).toHaveTextContent("絞り込み解除");
    unmountFiltered();

    const { unmount: unmountCollectionFiltered } = render(
      <CollectionFiltered />,
    );
    expect(screen.getByTestId("bookshelf-series-count")).toHaveTextContent(
      "絞り込み中: 4 / 全 12 作品（36 / 148 冊）",
    );
    expect(screen.queryByTestId("bookshelf-active-filters")).toBeNull();
    unmountCollectionFiltered();

    const { unmount: unmountResult } = render(<WithSyncResult />);
    expect(screen.getByTestId("bookshelf-last-synced")).toHaveTextContent(
      "最終同期: 2026/11/25 21:30（+4 / -1）",
    );
    expect(screen.getByTestId("bookshelf-sort-select")).toHaveValue("titleAsc");
    unmountResult();

    const { unmount: unmountError } = render(<UnsyncedWithError />);
    expect(screen.getByTestId("bookshelf-last-synced")).toHaveTextContent(
      "最終同期: 未同期",
    );
    const errorEl = screen.getByTestId("bookshelf-sync-error");
    expect(errorEl).toHaveAttribute("role", "alert");
    expect(errorEl).toHaveTextContent("Google アカウントの認証が切れました");
    unmountError();

    const { unmount: unmountExtracting } = render(<CoverExtracting />);
    expect(screen.getByTestId("bookshelf-cover-status")).toHaveTextContent(
      "表紙抽出中: 11 / 24 冊",
    );
    expect(
      screen.queryByTestId("bookshelf-retry-failed-covers-button"),
    ).toBeNull();
    unmountExtracting();

    const { unmount: unmountPaused } = render(<CoverPausedWithErrors />);
    const pausedStatus = screen.getByTestId("bookshelf-cover-status");
    expect(pausedStatus).toHaveTextContent(
      "表紙抽出中（一時停止）: 10 / 24 冊",
    );
    expect(pausedStatus).toHaveTextContent("表紙未取得: 2 冊");
    expect(
      screen.getByTestId("bookshelf-retry-failed-covers-button"),
    ).toBeDisabled();
    unmountPaused();

    render(<CoverErrorsOnly />);
    const errorOnlyStatus = screen.getByTestId("bookshelf-cover-status");
    expect(errorOnlyStatus).toHaveTextContent("表紙未取得: 2 冊");
    expect(errorOnlyStatus).not.toHaveTextContent("表紙抽出中");
    expect(
      screen.getByTestId("bookshelf-retry-failed-covers-button"),
    ).toBeEnabled();
  });

  it("6軸ソートセレクトの全ラベル表示と変更で onChangeSortOrder が呼ばれ、skipped-no-roots 結果ではサマリを付記しないこと (AC-BS-10)", async () => {
    const user = userEvent.setup();
    const onChangeSortOrder = vi.fn();

    render(
      <BookshelfToolbar
        seriesCount={2}
        totalVolumeCount={5}
        sortOrder="lastReadDesc"
        lastSyncedAt={Date.UTC(2026, 10, 25, 12, 30, 0)}
        lastSyncResult={{
          mode: "skipped-no-roots",
          scannedRoots: 0,
          upsertedVolumes: 0,
          trashedVolumes: 0,
          invalidatedZipCaches: 0,
          syncedAt: Date.UTC(2026, 10, 25, 12, 30, 0),
        }}
        syncErrorMessage=""
        onChangeSortOrder={onChangeSortOrder}
      />,
    );

    expect(screen.getByTestId("bookshelf-last-synced")).toHaveTextContent(
      /^最終同期: 2026\/11\/25 21:30$/,
    );
    expect(screen.queryByTestId("bookshelf-sync-error")).toBeNull();

    const select = screen.getByTestId(
      "bookshelf-sort-select",
    ) as HTMLSelectElement;
    expect(
      Array.from(select.options).map((option) => ({
        value: option.value,
        label: option.textContent,
      })),
    ).toEqual([
      { value: "lastReadDesc", label: "最近読んだ順" },
      { value: "addedDesc", label: "追加日順" },
      { value: "titleAsc", label: "五十音順（あ→ん）" },
      { value: "titleDesc", label: "五十音逆順（ん→あ）" },
      { value: "authorAsc", label: "作者順（あ→ん）" },
      { value: "volumeCountDesc", label: "巻数が多い順" },
    ]);

    await user.selectOptions(select, "addedDesc");
    await user.selectOptions(select, "titleAsc");
    await user.selectOptions(select, "titleDesc");
    await user.selectOptions(select, "authorAsc");
    await user.selectOptions(select, "volumeCountDesc");

    expect(onChangeSortOrder).toHaveBeenNthCalledWith(1, "addedDesc");
    expect(onChangeSortOrder).toHaveBeenNthCalledWith(2, "titleAsc");
    expect(onChangeSortOrder).toHaveBeenNthCalledWith(3, "titleDesc");
    expect(onChangeSortOrder).toHaveBeenNthCalledWith(4, "authorAsc");
    expect(onChangeSortOrder).toHaveBeenNthCalledWith(5, "volumeCountDesc");
  });

  it("フィルタ適用時の各読書状態・未知ルート名フォールバック表示と絞り込み解除ボタン押下で onClearFilter が呼ばれること (AC-BS-15)", async () => {
    const user = userEvent.setup();
    const onClearFilter = vi.fn();

    const { rerender } = render(
      <BookshelfToolbar
        seriesCount={10}
        totalVolumeCount={50}
        filteredSeriesCount={2}
        filteredVolumeCount={8}
        appliedFilter={{
          query: "",
          rootFolderId: "unknown-root-id",
          readStatus: "unread",
          tags: [],
        }}
        activeRoots={[]}
        onClearFilter={onClearFilter}
        sortOrder="lastReadDesc"
        lastSyncedAt={null}
        lastSyncResult={null}
        syncErrorMessage={null}
        onChangeSortOrder={vi.fn()}
      />,
    );

    const activeFilters = screen.getByTestId("bookshelf-active-filters");
    expect(activeFilters).toHaveTextContent("館: unknown-root-id");
    expect(activeFilters).toHaveTextContent("状態: 未読");

    await user.click(screen.getByTestId("bookshelf-clear-filter-button"));
    expect(onClearFilter).toHaveBeenCalledTimes(1);

    rerender(
      <BookshelfToolbar
        seriesCount={10}
        totalVolumeCount={50}
        appliedFilter={{
          query: "",
          rootFolderId: null,
          readStatus: "completed",
          tags: [],
        }}
        sortOrder="lastReadDesc"
        lastSyncedAt={null}
        lastSyncResult={null}
        syncErrorMessage={null}
        onChangeSortOrder={vi.fn()}
      />,
    );
    expect(screen.getByTestId("bookshelf-active-filters")).toHaveTextContent(
      "状態: 読了",
    );
  });

  it("バックオフ待機表示とエラー再試行ボタン押下で onRetryFailedCovers が呼ばれること (AC-BS-13)", async () => {
    const user = userEvent.setup();
    const onRetryFailedCovers = vi.fn();

    render(
      <BookshelfToolbar
        seriesCount={4}
        totalVolumeCount={10}
        sortOrder="lastReadDesc"
        lastSyncedAt={null}
        lastSyncResult={null}
        syncErrorMessage={null}
        coverExtractionState={{
          phase: "backoff",
          totalCount: 10,
          readyCount: 6,
          pendingCount: 3,
          errorCount: 1,
          activeVolumeId: null,
          pauseReasons: [],
        }}
        canRetryCovers={true}
        onRetryFailedCovers={onRetryFailedCovers}
        onChangeSortOrder={vi.fn()}
      />,
    );

    const status = screen.getByTestId("bookshelf-cover-status");
    expect(status).toHaveTextContent("表紙抽出中（待機中）: 6 / 10 冊");
    expect(status).toHaveTextContent("表紙未取得: 1 冊");

    await user.click(
      screen.getByTestId("bookshelf-retry-failed-covers-button"),
    );
    expect(onRetryFailedCovers).toHaveBeenCalledTimes(1);
  });

  it("pauseReasons に 'cover-restore' を含む場合は「クラウドから表紙を復元中: X / Y 冊」を表示すること (AC-BS-44)", () => {
    const { unmount } = render(<CoverRestoringFromCloud />);
    const status = screen.getByTestId("bookshelf-cover-status");
    expect(status).toHaveTextContent("クラウドから表紙を復元中: 12 / 24 冊");
    expect(status).not.toHaveTextContent("表紙抽出中");
    expect(
      screen.queryByTestId("bookshelf-retry-failed-covers-button"),
    ).toBeNull();
    unmount();
  });
});
