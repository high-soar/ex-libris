import type {
  BookshelfRootOption,
  BookshelfSeriesCardItem,
} from "../../features/bookshelf/bookshelfViewModel";
import type { BookshelfFilterCriteria } from "./bookshelfSearchEngine";
import {
  classifyTitleKanaRow,
  getTitleKanaRowTitle,
  type LibraryL1StackId,
} from "./libraryStackModel";
import { getWingIconPresetMeta } from "./wingTheme";

export interface SearchWarpTarget {
  readonly wingRootFolderId: string;
  readonly wingIcon: string;
  readonly wingName: string;
  readonly l1StackId: LibraryL1StackId;
  readonly l1Title: string;
  readonly l2StackId: string;
  readonly l2Title: string;
  readonly seriesId: string;
  readonly locationLabel: string;
}

const GENRE_L1_TITLE = "ジャンル書架";
const TITLE_KANA_L1_TITLE = "タイトル五十音書架";

function resolveTargetWingRoot(
  itemRootFolderIds: readonly string[],
  activeRoots: readonly Pick<
    BookshelfRootOption,
    "folderId" | "resolvedName" | "iconPreset"
  >[],
  preferredRootFolderId: string | null,
): Pick<
  BookshelfRootOption,
  "folderId" | "resolvedName" | "iconPreset"
> | null {
  if (
    preferredRootFolderId !== null &&
    itemRootFolderIds.includes(preferredRootFolderId)
  ) {
    const preferred = activeRoots.find(
      (root) => root.folderId === preferredRootFolderId,
    );
    if (preferred !== undefined) {
      return preferred;
    }
  }
  return (
    activeRoots.find((root) => itemRootFolderIds.includes(root.folderId)) ??
    null
  );
}

export function resolveSearchWarpTarget(
  item: Pick<
    BookshelfSeriesCardItem,
    "seriesId" | "title" | "titleReading" | "tags" | "rootFolderIds"
  >,
  activeRoots: readonly Pick<
    BookshelfRootOption,
    "folderId" | "resolvedName" | "iconPreset"
  >[],
  criteria: Pick<BookshelfFilterCriteria, "rootFolderId" | "tags">,
): SearchWarpTarget | null {
  const targetRoot = resolveTargetWingRoot(
    item.rootFolderIds,
    activeRoots,
    criteria.rootFolderId,
  );
  if (targetRoot === null) {
    return null;
  }

  const normalizedItemTags: string[] = [];
  for (const rawTag of item.tags) {
    const trimmed = rawTag.trim();
    if (trimmed.length > 0) {
      normalizedItemTags.push(trimmed);
    }
  }

  let l1StackId: LibraryL1StackId;
  let l1Title: string;
  let l2StackId: string;
  let l2Title: string;

  if (normalizedItemTags.length > 0) {
    const itemTagSet = new Set(normalizedItemTags);
    let matchedTag: string | null = null;
    for (const rawCriteriaTag of criteria.tags) {
      const trimmed = rawCriteriaTag.trim();
      if (trimmed.length > 0 && itemTagSet.has(trimmed)) {
        matchedTag = trimmed;
        break;
      }
    }
    const selectedTag = matchedTag ?? normalizedItemTags[0]!;
    l1StackId = "genre";
    l1Title = GENRE_L1_TITLE;
    l2StackId = `genre:${selectedTag}`;
    l2Title = selectedTag;
  } else {
    const rowId = classifyTitleKanaRow(item.titleReading, item.title);
    l1StackId = "title-kana";
    l1Title = TITLE_KANA_L1_TITLE;
    l2StackId = `kana:${rowId}`;
    l2Title = getTitleKanaRowTitle(rowId);
  }

  const wingIcon = getWingIconPresetMeta(targetRoot.iconPreset).emoji;
  const wingName = targetRoot.resolvedName;

  return {
    wingRootFolderId: targetRoot.folderId,
    wingIcon,
    wingName,
    l1StackId,
    l1Title,
    l2StackId,
    l2Title,
    seriesId: item.seriesId,
    locationLabel: `${wingIcon} ${wingName} › ${l1Title} › ${l2Title}`,
  };
}
