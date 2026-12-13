import { compareVolumesForDisplay } from "../../storage/repositories/volumesRepository";
import type { ReadingProgressRecord, VolumeRecord } from "../../storage/types";
import type { SpreadPageOffset } from "../../webgl/types";

export interface AdjacentVolumesResult {
  readonly prevVolume: VolumeRecord | null;
  readonly nextVolume: VolumeRecord | null;
}

export interface AdjacentVolumeTargetPage {
  readonly pageIndex: number;
  readonly spreadPageOffset: SpreadPageOffset;
}

export function clampReaderPageIndex(
  pageIndex: number,
  pageCount: number,
): number {
  if (pageCount <= 0 || !Number.isFinite(pageIndex)) {
    return 0;
  }
  return Math.max(0, Math.min(pageCount - 1, Math.trunc(pageIndex)));
}

export function resolveSavedReaderPage(
  pageCount: number,
  saved: ReadingProgressRecord,
): AdjacentVolumeTargetPage {
  return {
    pageIndex: clampReaderPageIndex(saved.currentPageIndex, pageCount),
    spreadPageOffset: pageCount <= 1 ? 0 : saved.spreadPageOffset === 1 ? 1 : 0,
  };
}

export function resolveAdjacentVolumes(
  volumes: readonly VolumeRecord[],
  currentVolumeId: string,
  visibleRootIds: ReadonlySet<string>,
): AdjacentVolumesResult {
  const ordered = volumes
    .filter(
      (volume) =>
        volume.isTrashed === 0 && visibleRootIds.has(volume.rootFolderId),
    )
    .sort(compareVolumesForDisplay);

  const currentIndex = ordered.findIndex(
    (volume) => volume.id === currentVolumeId,
  );
  if (currentIndex === -1) {
    return { prevVolume: null, nextVolume: null };
  }

  return {
    prevVolume: ordered[currentIndex - 1] ?? null,
    nextVolume: ordered[currentIndex + 1] ?? null,
  };
}

export function resolveAdjacentVolumeTargetPage(
  direction: "next" | "prev",
  pageCount: number,
  saved: ReadingProgressRecord | null,
): AdjacentVolumeTargetPage {
  if (pageCount <= 0 || saved === null) {
    return { pageIndex: 0, spreadPageOffset: 0 };
  }
  if (direction === "next" && saved.readStatus !== "reading") {
    return { pageIndex: 0, spreadPageOffset: 0 };
  }
  return resolveSavedReaderPage(pageCount, saved);
}
