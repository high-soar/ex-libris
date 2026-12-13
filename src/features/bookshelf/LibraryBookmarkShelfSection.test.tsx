import { composeStories } from "@storybook/react";
import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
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
import { LibraryBookmarkShelfSection } from "./LibraryBookmarkShelfSection";
import * as stories from "./LibraryBookmarkShelfSection.stories";

const {
  Empty,
  Default,
  OverflowCollapsed,
  OverflowExpanded,
  DeletingAndError,
} = composeStories(stories);

describe("LibraryBookmarkShelfSection", () => {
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

  it("Emptyストーリーでしおり0件時はnullを返しDOMを描画しないこと (AC-BS-41)", () => {
    const { unmount } = render(<Empty />);
    expect(screen.queryByTestId("library-bookmark-section")).toBeNull();
    unmount();

    const { container: directContainer } = render(
      <LibraryBookmarkShelfSection
        items={[]}
        onOpenBookmark={vi.fn()}
        onDeleteBookmark={vi.fn()}
      />,
    );
    expect(directContainer).toBeEmptyDOMElement();
  });

  it("Defaultストーリーで作品・巻・P.xx・館名・メモ有無・CoverThumbnail・pending監視属性を描画すること (AC-BS-41)", () => {
    render(<Default />);

    const section = screen.getByTestId("library-bookmark-section");
    expect(section).toBeInTheDocument();
    expect(screen.queryByTestId("library-bookmark-toggle-expand")).toBeNull();
    expect(screen.queryByTestId("library-bookmark-error")).toBeNull();

    const cards = within(section).getAllByTestId("library-bookmark-card");
    expect(cards).toHaveLength(3);

    // 1件目: pending cover + メモあり
    expect(cards[0]).toHaveAttribute("data-bookmark-id", "bm-1");
    expect(cards[0]).toHaveTextContent("葬送のフリーレン 第6巻");
    expect(cards[0]).toHaveTextContent("P.24");
    expect(cards[0]).toHaveTextContent("マンガ本館");
    const note0 = within(cards[0]!).getByTestId("library-bookmark-note");
    expect(note0).toHaveTextContent("魔王城への出発シーン・あとで見返す");
    expect(note0).toHaveClass("truncate");
    expect(
      cards[0]!.querySelector('[data-cover-volume-id="vol-1"]'),
    ).not.toBeNull();

    // 2件目: ready cover + 空メモ時は非表示
    expect(cards[1]).toHaveAttribute("data-bookmark-id", "bm-2");
    expect(cards[1]).toHaveTextContent("ダンジョン飯 第1巻");
    expect(cards[1]).toHaveTextContent("P.12");
    expect(cards[1]).toHaveTextContent("マンガ本館");
    expect(within(cards[1]!).queryByTestId("library-bookmark-note")).toBeNull();
    expect(cards[1]!.querySelector("[data-cover-volume-id]")).toBeNull();

    // 3件目: error cover + 長大メモ truncate
    expect(cards[2]).toHaveAttribute("data-bookmark-id", "bm-3");
    expect(cards[2]).toHaveTextContent("AKIRA 第3巻");
    expect(cards[2]).toHaveTextContent("P.105");
    expect(cards[2]).toHaveTextContent("画集・特設館");
    expect(within(cards[2]!).getByTestId("library-bookmark-note")).toHaveClass(
      "truncate",
    );
    expect(cards[2]!.querySelector("[data-cover-volume-id]")).toBeNull();

    expect(coverSpy).toHaveBeenCalledTimes(3);
    expect(coverSpy).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        coverBlob: null,
        coverStatus: "pending",
        title: "葬送のフリーレン",
      }),
      undefined,
    );
  });

  it("6件以上時は初期5件＋展開/折りたたみトグルを切り替え、削除等で5件以下へ減少時に安全表示すること (AC-BS-41)", async () => {
    const user = userEvent.setup();
    const { unmount } = render(<OverflowCollapsed />);

    expect(screen.getAllByTestId("library-bookmark-card")).toHaveLength(5);
    const toggleButton = screen.getByTestId("library-bookmark-toggle-expand");
    expect(toggleButton).toHaveTextContent("すべてのしおりを表示（他 2 件）");
    expect(toggleButton).toHaveAttribute("aria-expanded", "false");

    await user.click(toggleButton);
    expect(screen.getAllByTestId("library-bookmark-card")).toHaveLength(7);
    expect(toggleButton).toHaveTextContent("折りたたむ");
    expect(toggleButton).toHaveAttribute("aria-expanded", "true");

    await user.click(toggleButton);
    expect(screen.getAllByTestId("library-bookmark-card")).toHaveLength(5);
    expect(toggleButton).toHaveTextContent("すべてのしおりを表示（他 2 件）");
    unmount();

    const { unmount: unmountExpanded } = render(<OverflowExpanded />);
    expect(screen.getAllByTestId("library-bookmark-card")).toHaveLength(7);
    expect(
      screen.getByTestId("library-bookmark-toggle-expand"),
    ).toHaveTextContent("折りたたむ");
    unmountExpanded();

    // 展開中に5件以下へ減少し、再度6件以上に増えた場合も破綻しないこと＋onExpandedChange通知を検証
    const sevenItems = OverflowCollapsed.args.items!;
    const onExpandedChange = vi.fn();
    const { rerender } = render(
      <LibraryBookmarkShelfSection
        items={sevenItems}
        onExpandedChange={onExpandedChange}
        onOpenBookmark={vi.fn()}
        onDeleteBookmark={vi.fn()}
      />,
    );
    expect(onExpandedChange).toHaveBeenLastCalledWith(false);
    await user.click(screen.getByTestId("library-bookmark-toggle-expand"));
    expect(screen.getAllByTestId("library-bookmark-card")).toHaveLength(7);
    expect(onExpandedChange).toHaveBeenLastCalledWith(true);

    rerender(
      <LibraryBookmarkShelfSection
        items={sevenItems.slice(0, 5)}
        onExpandedChange={onExpandedChange}
        onOpenBookmark={vi.fn()}
        onDeleteBookmark={vi.fn()}
      />,
    );
    expect(screen.getAllByTestId("library-bookmark-card")).toHaveLength(5);
    expect(screen.queryByTestId("library-bookmark-toggle-expand")).toBeNull();
    expect(onExpandedChange).toHaveBeenLastCalledWith(false);

    rerender(
      <LibraryBookmarkShelfSection
        items={sevenItems}
        onExpandedChange={onExpandedChange}
        onOpenBookmark={vi.fn()}
        onDeleteBookmark={vi.fn()}
      />,
    );
    expect(screen.getAllByTestId("library-bookmark-card")).toHaveLength(5);
    expect(
      screen.getByTestId("library-bookmark-toggle-expand"),
    ).toHaveTextContent("すべてのしおりを表示（他 2 件）");
    expect(onExpandedChange).toHaveBeenLastCalledWith(false);
  });

  it("削除中ガードとインラインエラー警告の表示・空エラー文字列非表示を検証すること (AC-BS-41)", () => {
    const { unmount } = render(<DeletingAndError />);

    const alert = screen.getByTestId("library-bookmark-error");
    expect(alert).toHaveAttribute("role", "alert");
    expect(alert).toHaveTextContent("しおりの削除に失敗しました");

    const openButtons = screen.getAllByTestId("library-bookmark-open-button");
    const deleteButtons = screen.getAllByTestId(
      "library-bookmark-delete-button",
    );
    for (const btn of openButtons) {
      expect(btn).toBeDisabled();
    }
    for (const btn of deleteButtons) {
      expect(btn).toBeDisabled();
    }
    expect(deleteButtons[0]).toHaveTextContent("削除中...");
    expect(deleteButtons[1]).toHaveTextContent("削除");
    unmount();

    render(
      <LibraryBookmarkShelfSection
        items={Default.args.items!}
        errorMessage=""
        onOpenBookmark={vi.fn()}
        onDeleteBookmark={vi.fn()}
      />,
    );
    expect(screen.queryByTestId("library-bookmark-error")).toBeNull();
  });

  it("ジャンプ本体ボタンと1タップ削除ボタンが相互干渉せず分離されたコールバックを呼び出すこと (AC-BS-41)", async () => {
    const user = userEvent.setup();
    const onOpenBookmark = vi.fn();
    const onDeleteBookmark = vi.fn();

    render(
      <Default
        onOpenBookmark={onOpenBookmark}
        onDeleteBookmark={onDeleteBookmark}
      />,
    );

    const openButtons = screen.getAllByTestId("library-bookmark-open-button");
    const deleteButtons = screen.getAllByTestId(
      "library-bookmark-delete-button",
    );

    await user.click(openButtons[0]!);
    expect(onOpenBookmark).toHaveBeenCalledTimes(1);
    expect(onOpenBookmark).toHaveBeenCalledWith(Default.args.items![0]);
    expect(onDeleteBookmark).not.toHaveBeenCalled();

    await user.click(deleteButtons[1]!);
    expect(onDeleteBookmark).toHaveBeenCalledTimes(1);
    expect(onDeleteBookmark).toHaveBeenCalledWith("bm-2");
    expect(onOpenBookmark).toHaveBeenCalledTimes(1);
  });
});
