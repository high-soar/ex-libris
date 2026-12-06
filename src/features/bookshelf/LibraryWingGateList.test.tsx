import { composeStories } from "@storybook/react";
import { cleanup, render, screen } from "@testing-library/react";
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
import * as stories from "./LibraryWingGateList.stories";

const { MultipleWings, SingleWing, WithSecretWing } = composeStories(stories);

describe("LibraryWingGateList", () => {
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

  it("全Storybookストーリーを描画し、見出し・全館蔵書バッジ・各館ゲートカード・pending 属性・0冊空スロットを検証すること (AC-BS-22)", () => {
    const { unmount: unmountMultiple } = render(<MultipleWings />);
    const root = screen.getByTestId("library-wing-gate-list");
    expect(root).toHaveTextContent("PRIVATE HIGH-SPEED LIBRARY");
    expect(root).toHaveTextContent("書庫エントランス");
    expect(root).toHaveTextContent("全 57 作品 / 646 冊");

    const cards = screen.getAllByTestId("library-wing-gate-card");
    expect(cards).toHaveLength(3);

    // 1つ目: マンガ館（amber, 3冊プレビューうち2冊pending）
    const mangaCard = cards[0]!;
    expect(mangaCard).toHaveAttribute("data-root-folder-id", "root-manga");
    expect(mangaCard).toHaveClass("touch-manipulation");
    expect(mangaCard).toHaveTextContent("COMICS WING");
    expect(mangaCard).toHaveTextContent("42 作品 / 518 冊");
    expect(mangaCard).toHaveTextContent("📚 マンガ館");
    expect(mangaCard).toHaveTextContent("Root: Comics");
    expect(mangaCard).toHaveTextContent("→");
    expect(
      mangaCard.querySelector('[data-cover-volume-id="v-m1"]'),
    ).not.toBeNull();
    expect(mangaCard.querySelector('[data-cover-volume-id="v-m2"]')).toBeNull();
    expect(
      mangaCard.querySelector('[data-cover-volume-id="v-m3"]'),
    ).not.toBeNull();

    // 2つ目: ノベル館（emerald, 1冊ready）
    const novelCard = cards[1]!;
    expect(novelCard).toHaveAttribute("data-root-folder-id", "root-novel");
    expect(novelCard).toHaveTextContent("NOVELS WING");
    expect(novelCard).toHaveTextContent("15 作品 / 128 冊");
    expect(novelCard).toHaveTextContent("📖 ノベル館");
    expect(novelCard).toHaveTextContent("Root: Novels_Archive");
    expect(novelCard.querySelector("[data-cover-volume-id]")).toBeNull();

    // 3つ目: 0冊の画集館（sapphire, 空スロット表示）
    const artCard = cards[2]!;
    expect(artCard).toHaveAttribute("data-root-folder-id", "root-art");
    expect(artCard).toHaveTextContent("ARTWORKS WING");
    expect(artCard).toHaveTextContent("0 作品 / 0 冊");
    expect(artCard).toHaveTextContent("🎨 Artbooks");
    expect(artCard).toHaveTextContent("Root: Artbooks");
    expect(
      artCard.querySelector('[data-testid="library-wing-gate-empty-preview"]'),
    ).not.toBeNull();

    // CoverThumbnail 呼び出し回数（3 + 1 + 0 = 4 回）
    expect(coverSpy).toHaveBeenCalledTimes(4);
    expect(coverSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        coverBlob: null,
        coverStatus: "pending",
        title: "第1巻",
      }),
      undefined,
    );
    unmountMultiple();

    render(<SingleWing />);
    expect(screen.getAllByTestId("library-wing-gate-card")).toHaveLength(1);
    expect(screen.getByTestId("library-wing-gate-list")).toHaveTextContent(
      "全 42 作品 / 518 冊",
    );
  });

  it("館ゲートカードをタップしたとき onSelectWing(folderId) を呼び出すこと (AC-BS-22)", async () => {
    const user = userEvent.setup();
    const onSelectWing = vi.fn();

    render(<MultipleWings onSelectWing={onSelectWing} />);

    const cards = screen.getAllByTestId("library-wing-gate-card");
    await user.click(cards[1]!);
    expect(onSelectWing).toHaveBeenCalledTimes(1);
    expect(onSelectWing).toHaveBeenCalledWith("root-novel");
  });

  it("WithSecretWingストーリーでシークレット館カードにのみ控えめな鍵バッジを表示すること (AC-BS-39)", () => {
    render(<WithSecretWing />);

    const cards = screen.getAllByTestId("library-wing-gate-card");
    expect(cards).toHaveLength(2);
    expect(
      cards[0]!.querySelector('[data-testid="library-wing-secret-badge"]'),
    ).toBeNull();
    const secretBadge = cards[1]!.querySelector(
      '[data-testid="library-wing-secret-badge"]',
    );
    expect(secretBadge).not.toBeNull();
    expect(secretBadge).toHaveTextContent("🔒 シークレット");
  });
});
