import type { BookshelfSeriesCardItem } from "../../features/bookshelf/bookshelfViewModel";
import { generateInitialTitleReading } from "../../providers/filename/textNormalization";
import type {
  CollectionKind,
  CollectionRecord,
  VolumeRecord,
} from "../../storage/types";
import {
  searchAndSortSeries,
  type BookshelfFilterCriteria,
  type SeriesSearchIndex,
} from "./bookshelfSearchEngine";
import {
  evaluateCollectionItem,
  filterSeriesByCollectionAndCriteria,
} from "./collectionEvaluation";
import {
  compareJapaneseAsc,
  sortSeriesItems,
  type BookshelfSortOrder,
} from "./seriesOrdering";

export type LibraryL1StackId =
  "reading-desk" | "genre" | "title-kana" | "author" | "label" | "my-shelves";

export type TitleKanaRowId =
  "a" | "ka" | "sa" | "ta" | "na" | "ha" | "ma" | "ya" | "ra" | "wa" | "other";

export interface LibraryCollectionMeta {
  readonly collectionId: string;
  readonly collectionKind: CollectionKind;
  readonly isBrokenSmartFilter: boolean;
}

export interface LibraryBooksStack {
  readonly kind: "books";
  readonly id: string;
  readonly code: string;
  readonly title: string;
  readonly subtitle: string;
  readonly items: readonly BookshelfSeriesCardItem[];
  readonly collectionMeta?: LibraryCollectionMeta;
}

export interface LibrarySubBayItem extends LibraryBooksStack {
  readonly countLabel: string;
  readonly description: string;
  readonly previewVolumes: readonly VolumeRecord[];
}

export interface LibraryDirectoryStack {
  readonly kind: "directory";
  readonly id: LibraryL1StackId;
  readonly code: string;
  readonly title: string;
  readonly subtitle: string;
  readonly children: readonly LibrarySubBayItem[];
}

export type LibraryL1Stack = LibraryBooksStack | LibraryDirectoryStack;

export interface WingStackNavigationTarget {
  readonly activeL1StackId: LibraryL1StackId;
  readonly activeL2ParentStackId: LibraryL1StackId | null;
  readonly activeL2StackId: string | null;
}

export interface ResolvedWingStackPosition {
  readonly depth: 1 | 2;
  readonly l1Stack: LibraryL1Stack;
  readonly activeStack: LibraryL1Stack | LibrarySubBayItem;
  readonly visibleStacks: readonly (LibraryL1Stack | LibrarySubBayItem)[];
  readonly activeIndex: number;
  readonly activeL1StackId: LibraryL1StackId;
  readonly activeL2ParentStackId: LibraryL1StackId | null;
  readonly activeL2StackId: string | null;
  readonly didFallback: boolean;
}

export interface BuildWingLibraryStacksInput {
  readonly wingRootFolderId?: string | null;
  readonly wingSearchIndex: SeriesSearchIndex<BookshelfSeriesCardItem>;
  readonly collections: readonly CollectionRecord[];
  readonly membershipMap: ReadonlyMap<string, ReadonlySet<string>>;
  readonly appliedFilter: BookshelfFilterCriteria;
  readonly sortOrder: BookshelfSortOrder;
}

interface TitleKanaRowDefinition {
  readonly id: TitleKanaRowId;
  readonly code: string;
  readonly title: string;
  readonly subtitle: string;
  readonly pattern?: RegExp;
}

const TITLE_KANA_ROW_DEFINITIONS: readonly TitleKanaRowDefinition[] = [
  {
    id: "a",
    code: "あ行",
    title: "あ行",
    subtitle: "あ・い・う・え・お から始まる作品",
    pattern: /^[\u3041-\u304A\u3094]/,
  },
  {
    id: "ka",
    code: "か行",
    title: "か行",
    subtitle: "か・き・く・け・こ から始まる作品",
    pattern: /^[\u304B-\u3054\u3095\u3096]/,
  },
  {
    id: "sa",
    code: "さ行",
    title: "さ行",
    subtitle: "さ・し・す・せ・そ から始まる作品",
    pattern: /^[\u3055-\u305E]/,
  },
  {
    id: "ta",
    code: "た行",
    title: "た行",
    subtitle: "た・ち・つ・て・と から始まる作品",
    pattern: /^[\u305F-\u3069]/,
  },
  {
    id: "na",
    code: "な行",
    title: "な行",
    subtitle: "な・に・ぬ・ね・の から始まる作品",
    pattern: /^[\u306A-\u306E]/,
  },
  {
    id: "ha",
    code: "は行",
    title: "は行",
    subtitle: "は・ひ・ふ・へ・ほ から始まる作品",
    pattern: /^[\u306F-\u307D]/,
  },
  {
    id: "ma",
    code: "ま行",
    title: "ま行",
    subtitle: "ま・み・む・め・も から始まる作品",
    pattern: /^[\u307E-\u3082]/,
  },
  {
    id: "ya",
    code: "や行",
    title: "や行",
    subtitle: "や・ゆ・よ から始まる作品",
    pattern: /^[\u3083-\u3088]/,
  },
  {
    id: "ra",
    code: "ら行",
    title: "ら行",
    subtitle: "ら・り・る・れ・ろ から始まる作品",
    pattern: /^[\u3089-\u308D]/,
  },
  {
    id: "wa",
    code: "わ行",
    title: "わ行",
    subtitle: "わ・を・ん から始まる作品",
    pattern: /^[\u308E-\u3093]/,
  },
  {
    id: "other",
    code: "その他",
    title: "英数・その他",
    subtitle: "英数字・漢字・記号などから始まる作品",
  },
];

const PREVIEW_VOLUME_LIMIT = 3;

function buildPreviewVolumes(
  items: readonly BookshelfSeriesCardItem[],
): VolumeRecord[] {
  return sortSeriesItems(items, "lastReadDesc")
    .slice(0, PREVIEW_VOLUME_LIMIT)
    .map((item) => item.representativeVolume);
}

function formatSeriesCountLabel(count: number): string {
  return `${count} 作品`;
}

function formatSubBayCode(prefix: string, index: number): string {
  return `${prefix}-${String(index + 1).padStart(2, "0")}`;
}

export function classifyTitleKanaRow(
  titleReading: string,
  title: string,
): TitleKanaRowId {
  const source = titleReading.trim().length > 0 ? titleReading : title;
  const normalized = generateInitialTitleReading(source);
  for (const definition of TITLE_KANA_ROW_DEFINITIONS) {
    if (definition.pattern?.test(normalized)) {
      return definition.id;
    }
  }
  return "other";
}

const TITLE_KANA_ROW_TITLE_MAP: Readonly<Record<TitleKanaRowId, string>> =
  Object.fromEntries(
    TITLE_KANA_ROW_DEFINITIONS.map((definition) => [
      definition.id,
      definition.title,
    ]),
  ) as Record<TitleKanaRowId, string>;

export function getTitleKanaRowTitle(rowId: TitleKanaRowId): string {
  return TITLE_KANA_ROW_TITLE_MAP[rowId];
}

interface GroupedSubBayConfig {
  readonly idPrefix: string;
  readonly codePrefix: string;
  readonly formatSubtitle: (key: string) => string;
  readonly extractKeys: (item: BookshelfSeriesCardItem) => readonly string[];
}

function buildGroupedSubBays(
  items: readonly BookshelfSeriesCardItem[],
  config: GroupedSubBayConfig,
): LibrarySubBayItem[] {
  const groups = new Map<string, BookshelfSeriesCardItem[]>();

  for (const item of items) {
    const uniqueKeys = new Set<string>();
    for (const rawKey of config.extractKeys(item)) {
      const trimmed = rawKey.trim();
      if (trimmed.length > 0) {
        uniqueKeys.add(trimmed);
      }
    }
    for (const key of uniqueKeys) {
      const existing = groups.get(key);
      if (existing !== undefined) {
        existing.push(item);
      } else {
        groups.set(key, [item]);
      }
    }
  }

  return Array.from(groups.entries())
    .sort(([aKey, aItems], [bKey, bItems]) => {
      if (aItems.length !== bItems.length) {
        return bItems.length - aItems.length;
      }
      return compareJapaneseAsc(aKey, bKey);
    })
    .map(([key, groupItems], index) => ({
      kind: "books",
      id: `${config.idPrefix}:${key}`,
      code: formatSubBayCode(config.codePrefix, index),
      title: key,
      subtitle: config.formatSubtitle(key),
      items: groupItems,
      countLabel: formatSeriesCountLabel(groupItems.length),
      description: `${groupItems.length} 作品を収録`,
      previewVolumes: buildPreviewVolumes(groupItems),
    }));
}

function buildTitleKanaSubBays(
  items: readonly BookshelfSeriesCardItem[],
): LibrarySubBayItem[] {
  const buckets = new Map<TitleKanaRowId, BookshelfSeriesCardItem[]>();
  for (const item of items) {
    const rowId = classifyTitleKanaRow(item.titleReading, item.title);
    const existing = buckets.get(rowId);
    if (existing !== undefined) {
      existing.push(item);
    } else {
      buckets.set(rowId, [item]);
    }
  }

  const subBays: LibrarySubBayItem[] = [];
  for (const definition of TITLE_KANA_ROW_DEFINITIONS) {
    const bucketItems = buckets.get(definition.id);
    if (bucketItems === undefined) {
      continue;
    }
    subBays.push({
      kind: "books",
      id: `kana:${definition.id}`,
      code: definition.code,
      title: definition.title,
      subtitle: definition.subtitle,
      items: bucketItems,
      countLabel: formatSeriesCountLabel(bucketItems.length),
      description: `${bucketItems.length} 作品を収録`,
      previewVolumes: buildPreviewVolumes(bucketItems),
    });
  }
  return subBays;
}

function buildMyShelfSubBays(
  input: BuildWingLibraryStacksInput,
): LibrarySubBayItem[] {
  const wingRootFolderId = input.wingRootFolderId ?? null;
  const activeCollections = input.collections
    .filter((collection) => collection.deletedAt === null)
    .sort((a, b) => {
      if (a.sortOrder !== b.sortOrder) {
        return a.sortOrder - b.sortOrder;
      }
      return compareJapaneseAsc(a.name, b.name);
    });

  const subBays: LibrarySubBayItem[] = [];
  for (const collection of activeCollections) {
    const evaluated = evaluateCollectionItem(
      input.wingSearchIndex,
      collection,
      input.membershipMap,
    );

    if (collection.kind === "smart") {
      const targetRootFolderId = evaluated.parsedCriteria?.rootFolderId ?? null;
      if (
        wingRootFolderId !== null &&
        targetRootFolderId !== null &&
        targetRootFolderId !== wingRootFolderId
      ) {
        continue;
      }
    } else {
      const totalMemberCount =
        input.membershipMap.get(collection.id)?.size ?? 0;
      if (totalMemberCount > 0 && evaluated.seriesCount === 0) {
        continue;
      }
    }

    const items = filterSeriesByCollectionAndCriteria(
      input.wingSearchIndex,
      collection,
      input.membershipMap,
      input.appliedFilter,
      input.sortOrder,
    );
    const description = evaluated.isBrokenSmartFilter
      ? "検索条件が破損しているため再設定が必要です"
      : collection.kind === "smart"
        ? "スマート棚（条件一致作品）"
        : "カスタム棚（手動登録作品）";

    subBays.push({
      kind: "books",
      id: `collection:${collection.id}`,
      code: formatSubBayCode("MY", subBays.length),
      title: collection.name,
      subtitle: collection.kind === "smart" ? "スマート棚" : "カスタム棚",
      items,
      countLabel: formatSeriesCountLabel(items.length),
      description,
      previewVolumes: buildPreviewVolumes(items),
      collectionMeta: {
        collectionId: collection.id,
        collectionKind: collection.kind,
        isBrokenSmartFilter: evaluated.isBrokenSmartFilter,
      },
    });
  }

  return subBays;
}

export function buildWingLibraryStacks(
  input: BuildWingLibraryStacksInput,
): [LibraryL1Stack, ...LibraryL1Stack[]] {
  const filteredItems = searchAndSortSeries(
    input.wingSearchIndex,
    input.appliedFilter,
    input.sortOrder,
  );

  const readingDesk: LibraryBooksStack = {
    kind: "books",
    id: "reading-desk",
    code: "DESK-01",
    title: "閲覧デスク",
    subtitle: "館内のすべての作品・すぐ続きを開く",
    items: filteredItems,
  };

  const stacks: [LibraryL1Stack, ...LibraryL1Stack[]] = [readingDesk];

  const genreChildren = buildGroupedSubBays(filteredItems, {
    idPrefix: "genre",
    codePrefix: "A",
    formatSubtitle: (key) => `ジャンル「${key}」の作品`,
    extractKeys: (item) => item.tags,
  });
  if (genreChildren.length > 0) {
    stacks.push({
      kind: "directory",
      id: "genre",
      code: "AISLE-A",
      title: "ジャンル書架",
      subtitle: "タグ・ジャンル別の詳細棚へ潜る",
      children: genreChildren,
    });
  }

  stacks.push({
    kind: "directory",
    id: "title-kana",
    code: "AISLE-B",
    title: "タイトル五十音書架",
    subtitle: "あ行〜わ行・英数の棚へ素早くダイブ",
    children: buildTitleKanaSubBays(filteredItems),
  });

  const authorChildren = buildGroupedSubBays(filteredItems, {
    idPrefix: "author",
    codePrefix: "AU",
    formatSubtitle: (key) => `著者「${key}」の作品`,
    extractKeys: (item) => item.authors,
  });
  if (authorChildren.length > 0) {
    stacks.push({
      kind: "directory",
      id: "author",
      code: "AISLE-C",
      title: "著者別書架",
      subtitle: "作家ごとの詳細棚へ潜る",
      children: authorChildren,
    });
  }

  const labelChildren = buildGroupedSubBays(filteredItems, {
    idPrefix: "label",
    codePrefix: "LB",
    formatSubtitle: (key) => `レーベル「${key}」の作品`,
    extractKeys: (item) => {
      const resolved = item.label.trim() || item.publisher.trim();
      return resolved.length > 0 ? [resolved] : [];
    },
  });
  if (labelChildren.length > 0) {
    stacks.push({
      kind: "directory",
      id: "label",
      code: "AISLE-D",
      title: "レーベル書架",
      subtitle: "レーベル・出版社別に探索",
      children: labelChildren,
    });
  }

  stacks.push({
    kind: "directory",
    id: "my-shelves",
    code: "MY-SHELF",
    title: "マイ書架",
    subtitle: "カスタム棚・スマート棚へ潜る",
    children: buildMyShelfSubBays(input),
  });

  return stacks;
}

function buildL1ResolvedPosition(
  l1Stacks: readonly [LibraryL1Stack, ...LibraryL1Stack[]],
  index: number,
  didFallback: boolean,
): ResolvedWingStackPosition {
  const stack = l1Stacks[index]!;
  return {
    depth: 1,
    l1Stack: stack,
    activeStack: stack,
    visibleStacks: l1Stacks,
    activeIndex: index,
    activeL1StackId: stack.id as LibraryL1StackId,
    activeL2ParentStackId: null,
    activeL2StackId: null,
    didFallback,
  };
}

export function resolveActiveWingStackPosition(
  l1Stacks: readonly [LibraryL1Stack, ...LibraryL1Stack[]],
  nav: WingStackNavigationTarget,
): ResolvedWingStackPosition {
  if (nav.activeL2ParentStackId !== null && nav.activeL2StackId !== null) {
    const parentIndex = l1Stacks.findIndex(
      (stack) => stack.id === nav.activeL2ParentStackId,
    );
    if (parentIndex !== -1) {
      const parentStack = l1Stacks[parentIndex]!;
      if (parentStack.kind === "directory") {
        const l2Index = parentStack.children.findIndex(
          (child) => child.id === nav.activeL2StackId,
        );
        if (l2Index !== -1) {
          const activeL2 = parentStack.children[l2Index]!;
          return {
            depth: 2,
            l1Stack: parentStack,
            activeStack: activeL2,
            visibleStacks: parentStack.children,
            activeIndex: l2Index,
            activeL1StackId: parentStack.id,
            activeL2ParentStackId: parentStack.id,
            activeL2StackId: activeL2.id,
            didFallback: false,
          };
        }
      }
      return buildL1ResolvedPosition(l1Stacks, parentIndex, true);
    }
    return buildL1ResolvedPosition(l1Stacks, 0, true);
  }

  const l1Index = l1Stacks.findIndex(
    (stack) => stack.id === nav.activeL1StackId,
  );
  if (l1Index !== -1) {
    return buildL1ResolvedPosition(l1Stacks, l1Index, false);
  }

  return buildL1ResolvedPosition(l1Stacks, 0, true);
}

export function formatShelfScrollKey(
  depth: 1 | 2,
  stackId: string,
  parentStackId?: LibraryL1StackId | null,
): string {
  if (depth === 2 && parentStackId) {
    return `L2:${parentStackId}:${stackId}`;
  }
  return `L1:${stackId}`;
}
