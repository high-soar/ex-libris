import type {
  CollectionRecord,
  DriveSyncRootRecord,
  VolumeRecord,
} from "../../storage/types";
import { parseSmartFilterJson } from "./collectionFilterCodec";

export interface FilterCollectionsForVisibilityInput {
  readonly collections: readonly CollectionRecord[];
  readonly membershipMap: ReadonlyMap<string, ReadonlySet<string>>;
  readonly secretRootIds: ReadonlySet<string>;
  readonly secretSeriesIds: ReadonlySet<string>;
  readonly visibleSeriesIds: ReadonlySet<string>;
  readonly isSecretVisible: boolean;
}

export function resolveVisibleRoots(
  roots: readonly DriveSyncRootRecord[],
  isSecretVisible: boolean,
): readonly DriveSyncRootRecord[] {
  return roots.filter(
    (root) => root.enabled === 1 && (isSecretVisible || root.isSecret !== 1),
  );
}

export function resolveVisibleRootIds(
  roots: readonly DriveSyncRootRecord[],
  isSecretVisible: boolean,
): Set<string> {
  return new Set(
    resolveVisibleRoots(roots, isSecretVisible).map((root) => root.folderId),
  );
}

export function hasEnabledSecretRoot(
  roots: readonly DriveSyncRootRecord[],
): boolean {
  return roots.some((root) => root.enabled === 1 && root.isSecret === 1);
}

export function hasAnySecretRoot(
  roots: readonly DriveSyncRootRecord[],
): boolean {
  return roots.some((root) => root.isSecret === 1);
}

export function filterCollectionsForVisibility({
  collections,
  membershipMap,
  secretRootIds,
  secretSeriesIds,
  visibleSeriesIds,
  isSecretVisible,
}: FilterCollectionsForVisibilityInput): readonly CollectionRecord[] {
  if (isSecretVisible || secretRootIds.size === 0) {
    return collections;
  }

  return collections.filter((collection) => {
    if (collection.kind === "smart") {
      const parsed = parseSmartFilterJson(collection.smartFilterJson);
      if (
        parsed.status === "valid" &&
        parsed.criteria.rootFolderId !== null &&
        secretRootIds.has(parsed.criteria.rootFolderId)
      ) {
        return false;
      }
      return true;
    }

    const memberIds = membershipMap.get(collection.id);
    if (memberIds === undefined || memberIds.size === 0) {
      return true;
    }
    let hasSecretMember = false;
    for (const seriesId of memberIds) {
      if (visibleSeriesIds.has(seriesId)) {
        return true;
      }
      if (secretSeriesIds.has(seriesId)) {
        hasSecretMember = true;
      }
    }
    return !hasSecretMember;
  });
}

export function isSeriesSecretOnly(
  volumes: readonly VolumeRecord[],
  roots: readonly DriveSyncRootRecord[],
): boolean {
  const enabledNormalRootIds = new Set<string>();
  const enabledSecretRootIds = new Set<string>();
  for (const root of roots) {
    if (root.enabled !== 1) {
      continue;
    }
    if (root.isSecret === 1) {
      enabledSecretRootIds.add(root.folderId);
    } else {
      enabledNormalRootIds.add(root.folderId);
    }
  }

  let hasSecretVolume = false;
  for (const volume of volumes) {
    if (volume.isTrashed !== 0) {
      continue;
    }
    if (enabledNormalRootIds.has(volume.rootFolderId)) {
      return false;
    }
    if (enabledSecretRootIds.has(volume.rootFolderId)) {
      hasSecretVolume = true;
    }
  }
  return hasSecretVolume;
}
