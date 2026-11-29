import { create } from "zustand";
import type { MetadataEnrichmentProgressSnapshot } from "../../providers/metadata/types";

export const INITIAL_METADATA_ENRICHMENT_SNAPSHOT: MetadataEnrichmentProgressSnapshot =
  {
    phase: "idle",
    totalCount: 0,
    resolvedCount: 0,
    pendingCount: 0,
    notFoundCount: 0,
    lockedCount: 0,
    activeSeriesId: null,
    pauseReasons: [],
  };

export interface MetadataEnrichmentState extends MetadataEnrichmentProgressSnapshot {
  readonly applySnapshot: (
    snapshot: MetadataEnrichmentProgressSnapshot,
  ) => void;
}

export const useMetadataEnrichmentStateStore = create<MetadataEnrichmentState>(
  () => ({
    ...INITIAL_METADATA_ENRICHMENT_SNAPSHOT,
    applySnapshot: () => undefined,
  }),
);

export function resetMetadataEnrichmentState(): void {
  // Red stub
}
