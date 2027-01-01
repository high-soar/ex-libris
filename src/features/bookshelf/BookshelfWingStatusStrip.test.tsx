import { composeStories } from "@storybook/react";
import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BookshelfWingStatusStrip } from "./BookshelfWingStatusStrip";
import * as stories from "./BookshelfWingStatusStrip.stories";

const {
  HiddenWhenIdle,
  ActiveFilterOnly,
  CoverExtractionProgress,
  CoverRestoringFromCloud,
  SyncErrorAndFilter,
} = composeStories(stories);

describe("BookshelfWingStatusStrip", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
  });

  it("通常時（フィルタ・表紙抽出・同期エラーなし）は null を返して非表示となること (AC-BS-13, AC-BS-15)", () => {
    const { container } = render(<HiddenWhenIdle />);
    expect(container.firstChild?.firstChild).toBeNull();
    expect(
      screen.queryByTestId("bookshelf-wing-status-strip"),
    ).not.toBeInTheDocument();

    // デフォルトPropsのみでも非表示になること
    const { container: defaultContainer } = render(
      <BookshelfWingStatusStrip />,
    );
    expect(defaultContainer.firstChild).toBeNull();
  });

  it("フィルタ適用中・表紙抽出中（paused/backoff 含む）・未取得再試行・同期エラーの各ストーリーを描画し、コールバックを呼び出すこと (AC-BS-13, AC-BS-15)", async () => {
    const user = userEvent.setup();
    const onClearFilter = vi.fn();

    const { unmount: unmountFilter } = render(
      <ActiveFilterOnly onClearFilter={onClearFilter} />,
    );
    const statusStrip = screen.getByTestId("bookshelf-wing-status-strip");
    expect(statusStrip).toBeInTheDocument();
    expect(statusStrip).toHaveClass("wing-status-strip");
    const filters = screen.getByTestId("bookshelf-active-filters");
    expect(filters).toHaveTextContent("キーワード: フリーレン");
    expect(filters).toHaveTextContent("状態: 読書中");
    expect(filters).toHaveTextContent("#ファンタジー");
    await user.click(screen.getByTestId("bookshelf-clear-filter-button"));
    expect(onClearFilter).toHaveBeenCalledTimes(1);
    unmountFilter();

    const onRetryFailedCovers = vi.fn();
    const { unmount: unmountCover } = render(
      <CoverExtractionProgress onRetryFailedCovers={onRetryFailedCovers} />,
    );
    const coverStatus = screen.getByTestId("bookshelf-cover-status");
    expect(coverStatus).toHaveTextContent("表紙抽出中: 16 / 24 冊");
    expect(coverStatus).toHaveTextContent("表紙未取得: 2 冊");
    const retryButton = screen.getByTestId(
      "bookshelf-retry-failed-covers-button",
    );
    expect(retryButton).toBeEnabled();
    await user.click(retryButton);
    expect(onRetryFailedCovers).toHaveBeenCalledTimes(1);
    unmountCover();

    const { unmount: unmountSync } = render(<SyncErrorAndFilter />);
    expect(screen.getByTestId("bookshelf-active-filters")).toHaveTextContent(
      "館: マンガ館",
    );
    expect(screen.getByTestId("bookshelf-active-filters")).toHaveTextContent(
      "状態: 未読",
    );
    const syncAlert = screen.getByTestId("bookshelf-sync-error");
    expect(syncAlert).toHaveAttribute("role", "alert");
    expect(syncAlert).toHaveTextContent("401 UNAUTHORIZED");
    unmountSync();

    // paused / backoff 表記、未登録 rootFolderId フォールバック、canRetryCovers=false の分岐検証
    const { unmount: unmountPaused } = render(
      <BookshelfWingStatusStrip
        appliedFilter={{
          query: "",
          rootFolderId: "unknown-root",
          readStatus: "completed",
          tags: [],
        }}
        coverExtractionState={{
          phase: "paused",
          totalCount: 10,
          readyCount: 4,
          pendingCount: 6,
          errorCount: 0,
          activeVolumeId: null,
          pauseReasons: ["reader"],
        }}
      />,
    );
    expect(screen.getByTestId("bookshelf-active-filters")).toHaveTextContent(
      "館: unknown-root",
    );
    expect(screen.getByTestId("bookshelf-active-filters")).toHaveTextContent(
      "状態: 読了",
    );
    expect(screen.getByTestId("bookshelf-cover-status")).toHaveTextContent(
      "表紙抽出中（一時停止）: 4 / 10 冊",
    );
    expect(
      screen.queryByTestId("bookshelf-retry-failed-covers-button"),
    ).not.toBeInTheDocument();
    unmountPaused();

    render(
      <BookshelfWingStatusStrip
        coverExtractionState={{
          phase: "backoff",
          totalCount: 10,
          readyCount: 3,
          pendingCount: 5,
          errorCount: 2,
          activeVolumeId: null,
          pauseReasons: [],
        }}
        canRetryCovers={false}
      />,
    );
    expect(screen.getByTestId("bookshelf-cover-status")).toHaveTextContent(
      "表紙抽出中（待機中）: 3 / 10 冊",
    );
    expect(
      screen.getByTestId("bookshelf-retry-failed-covers-button"),
    ).toBeDisabled();
  });

  it("pauseReasons に 'cover-restore' を含む場合は「クラウドから表紙を復元中: X / Y 冊」を表示すること (AC-BS-44)", () => {
    const { unmount } = render(<CoverRestoringFromCloud />);
    const status = screen.getByTestId("bookshelf-cover-status");
    expect(status).toHaveTextContent("クラウドから表紙を復元中: 12 / 24 冊");
    expect(status).not.toHaveTextContent("表紙抽出中");
    expect(
      screen.queryByTestId("bookshelf-retry-failed-covers-button"),
    ).not.toBeInTheDocument();
    unmount();
  });
});
