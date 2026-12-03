import { describe, expect, it } from "vitest";
import type { BookshelfRootOption } from "../../features/bookshelf/bookshelfViewModel";
import { EMPTY_BOOKSHELF_FILTER_CRITERIA } from "./bookshelfSearchEngine";
import { resolveSearchWarpTarget } from "./searchWarpResolver";

const ROOTS: readonly BookshelfRootOption[] = [
  {
    folderId: "root-manga",
    folderName: "Manga",
    displayName: "マンガ館",
    resolvedName: "マンガ館",
    iconPreset: "manga",
    themePreset: "amber",
  },
  {
    folderId: "root-novel",
    folderName: "Novel",
    displayName: "ノベル館",
    resolvedName: "ノベル館",
    iconPreset: "novel",
    themePreset: "emerald",
  },
];

describe("searchWarpResolver", () => {
  it("対象館の解決: criteria.rootFolderIdが有効かつ作品所属ならその館、それ以外はactiveRoots順の先頭所属館、一致なしはnullを返すこと (AC-BS-34)", () => {
    const multiWingItem = {
      seriesId: "series-1",
      title: "葬送のフリーレン",
      titleReading: "そうそうのふりーれん",
      tags: ["ファンタジー", "冒険"],
      rootFolderIds: ["root-manga", "root-novel"],
    };

    // criteria.rootFolderId が有効かつ作品が所属 → ノベル館を選択
    const novelTarget = resolveSearchWarpTarget(multiWingItem, ROOTS, {
      ...EMPTY_BOOKSHELF_FILTER_CRITERIA,
      rootFolderId: "root-novel",
    });
    expect(novelTarget).toEqual({
      wingRootFolderId: "root-novel",
      wingIcon: "📖",
      wingName: "ノベル館",
      l1StackId: "genre",
      l1Title: "ジャンル書架",
      l2StackId: "genre:ファンタジー",
      l2Title: "ファンタジー",
      seriesId: "series-1",
      locationLabel: "📖 ノベル館 › ジャンル書架 › ファンタジー",
    });

    // criteria.rootFolderId === null（全館検索）→ activeRoots 順の先頭所属館（マンガ館）
    const defaultTarget = resolveSearchWarpTarget(
      multiWingItem,
      ROOTS,
      EMPTY_BOOKSHELF_FILTER_CRITERIA,
    );
    expect(defaultTarget?.wingRootFolderId).toBe("root-manga");
    expect(defaultTarget?.wingIcon).toBe("📚");
    expect(defaultTarget?.wingName).toBe("マンガ館");

    // criteria.rootFolderId が失効または未所属ルート → activeRoots 順の先頭所属館へフォールバック
    const staleRootTarget = resolveSearchWarpTarget(multiWingItem, ROOTS, {
      ...EMPTY_BOOKSHELF_FILTER_CRITERIA,
      rootFolderId: "root-deleted",
    });
    expect(staleRootTarget?.wingRootFolderId).toBe("root-manga");

    const novelOnlyItem = {
      ...multiWingItem,
      rootFolderIds: ["root-novel"],
    };
    const mismatchRootTarget = resolveSearchWarpTarget(novelOnlyItem, ROOTS, {
      ...EMPTY_BOOKSHELF_FILTER_CRITERIA,
      rootFolderId: "root-manga",
    });
    expect(mismatchRootTarget?.wingRootFolderId).toBe("root-novel");

    // 所属館が activeRoots に 0 件 → null
    const orphanItem = {
      ...multiWingItem,
      rootFolderIds: ["root-unknown"],
    };
    expect(
      resolveSearchWarpTarget(
        orphanItem,
        ROOTS,
        EMPTY_BOOKSHELF_FILTER_CRITERIA,
      ),
    ).toBeNull();
    expect(
      resolveSearchWarpTarget(
        multiWingItem,
        [],
        EMPTY_BOOKSHELF_FILTER_CRITERIA,
      ),
    ).toBeNull();
  });

  it("対象L1/L2書架の解決: ①criteria.tags先頭一致→②作品先頭非空タグ→③タグ未設定時はタイトル五十音書架の優先順で解決すること (AC-BS-34)", () => {
    const taggedItem = {
      seriesId: "series-2",
      title: "ダンジョン飯",
      titleReading: "だんじょんめし",
      tags: ["  ", " ファンタジー ", "グルメ"],
      rootFolderIds: ["root-manga"],
    };

    // 優先 ①: criteria.tags の先頭一致タグ（空白要素・不一致要素を飛ばして "グルメ" に一致）
    const matchedTagTarget = resolveSearchWarpTarget(taggedItem, ROOTS, {
      ...EMPTY_BOOKSHELF_FILTER_CRITERIA,
      tags: ["   ", "SF", " グルメ ", "ファンタジー"],
    });
    expect(matchedTagTarget).toEqual({
      wingRootFolderId: "root-manga",
      wingIcon: "📚",
      wingName: "マンガ館",
      l1StackId: "genre",
      l1Title: "ジャンル書架",
      l2StackId: "genre:グルメ",
      l2Title: "グルメ",
      seriesId: "series-2",
      locationLabel: "📚 マンガ館 › ジャンル書架 › グルメ",
    });

    // 優先 ②: criteria.tags が空または不一致 → 作品の先頭非空トリム済みタグ（"ファンタジー"）
    const fallbackTagTarget = resolveSearchWarpTarget(taggedItem, ROOTS, {
      ...EMPTY_BOOKSHELF_FILTER_CRITERIA,
      tags: ["ミステリー"],
    });
    expect(fallbackTagTarget).toEqual({
      wingRootFolderId: "root-manga",
      wingIcon: "📚",
      wingName: "マンガ館",
      l1StackId: "genre",
      l1Title: "ジャンル書架",
      l2StackId: "genre:ファンタジー",
      l2Title: "ファンタジー",
      seriesId: "series-2",
      locationLabel: "📚 マンガ館 › ジャンル書架 › ファンタジー",
    });

    // 優先 ③: タグ未設定（空・空白のみ）→ タイトル五十音書架（た行）
    const untaggedKanaItem = {
      seriesId: "series-3",
      title: "ダンジョン飯",
      titleReading: "だんじょんめし",
      tags: ["   ", ""],
      rootFolderIds: ["root-manga"],
    };
    const kanaTarget = resolveSearchWarpTarget(
      untaggedKanaItem,
      ROOTS,
      EMPTY_BOOKSHELF_FILTER_CRITERIA,
    );
    expect(kanaTarget).toEqual({
      wingRootFolderId: "root-manga",
      wingIcon: "📚",
      wingName: "マンガ館",
      l1StackId: "title-kana",
      l1Title: "タイトル五十音書架",
      l2StackId: "kana:ta",
      l2Title: "た行",
      seriesId: "series-3",
      locationLabel: "📚 マンガ館 › タイトル五十音書架 › た行",
    });

    // 優先 ③: 英数字タイトル → 英数・その他
    const untaggedOtherItem = {
      seriesId: "series-4",
      title: "3月のライオン",
      titleReading: "",
      tags: [],
      rootFolderIds: ["root-novel"],
    };
    const otherTarget = resolveSearchWarpTarget(
      untaggedOtherItem,
      ROOTS,
      EMPTY_BOOKSHELF_FILTER_CRITERIA,
    );
    expect(otherTarget).toEqual({
      wingRootFolderId: "root-novel",
      wingIcon: "📖",
      wingName: "ノベル館",
      l1StackId: "title-kana",
      l1Title: "タイトル五十音書架",
      l2StackId: "kana:other",
      l2Title: "英数・その他",
      seriesId: "series-4",
      locationLabel: "📖 ノベル館 › タイトル五十音書架 › 英数・その他",
    });
  });

  describe("1,000作品規模 UT ベンチマーク (HO-15 / NFR-03)", () => {
    it("1,000作品全件に対するワープ先解決が50ms未満で完了すること (AC-BS-36)", () => {
      const items = Array.from({ length: 1000 }, (_, index) => ({
        seriesId: `series-${index + 1}`,
        title: `作品タイトル ${index + 1}`,
        titleReading: index % 3 === 0 ? "あかさたな" : "さしすせそ",
        tags: index % 4 === 0 ? [] : [`タグ${index % 12}`, "共通"],
        rootFolderIds:
          index % 5 === 0 ? ["root-manga", "root-novel"] : ["root-manga"],
      }));

      const criteria = {
        ...EMPTY_BOOKSHELF_FILTER_CRITERIA,
        tags: ["共通"],
      };

      const startedAt = performance.now();
      let resolvedCount = 0;
      for (const item of items) {
        const target = resolveSearchWarpTarget(item, ROOTS, criteria);
        if (target !== null) {
          resolvedCount += 1;
        }
      }
      const elapsedMs = performance.now() - startedAt;

      expect(resolvedCount).toBe(1000);
      expect(elapsedMs).toBeLessThan(50);
    });
  });
});
