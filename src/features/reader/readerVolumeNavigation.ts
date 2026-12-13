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

export function resolveAdjacentVolumes(
  volumes: readonly VolumeRecord[],
  currentVolumeId: string,
  visibleRootIds: ReadonlySet<string>,
): AdjacentVolumesResult {
  void volumes;
  void currentVolumeId;
  void visibleRootIds;
  throw new Error("resolveAdjacentVolumes is not implemented");
}

export function resolveAdjacentVolumeTargetPage(
  direction: "next" | "prev",
  pageCount: number,
  saved: ReadingProgressRecord | null,
): AdjacentVolumeTargetPage {
  void direction;
  void pageCount;
  void saved;
  throw new Error("resolveAdjacentVolumeTargetPage is not implemented");
}
