import type {
  CollectionRecord,
  DriveSyncRootRecord,
  VolumeRecord,
} from "../../storage/types";

export interface FilterCollectionsForVisibilityInput {
  readonly collections: readonly CollectionRecord[];
  readonly membershipMap: ReadonlyMap<string, ReadonlySet<string>>;
  readonly allEnabledRootIds?: ReadonlySet<string>;
  readonly secretRootIds: ReadonlySet<string>;
  readonly visibleSeriesIds: ReadonlySet<string>;
  readonly isSecretVisible: boolean;
}

export function resolveVisibleRoots(
  _roots: readonly DriveSyncRootRecord[],
  _isSecretVisible: boolean,
): readonly DriveSyncRootRecord[] {
  return [];
}

export function resolveVisibleRootIds(
  _roots: readonly DriveSyncRootRecord[],
  _isSecretVisible: boolean,
): Set<string> {
  return new Set();
}

export function hasEnabledSecretRoot(
  _roots: readonly DriveSyncRootRecord[],
): boolean {
  return false;
}

export function hasAnySecretRoot(
  _roots: readonly DriveSyncRootRecord[],
): boolean {
  return false;
}

export function filterCollectionsForVisibility(
  _input: FilterCollectionsForVisibilityInput,
): readonly CollectionRecord[] {
  return [];
}

export function isSeriesSecretOnly(
  _volumes: readonly VolumeRecord[],
  _roots: readonly DriveSyncRootRecord[],
): boolean {
  return false;
}
