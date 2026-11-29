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
  (set) => ({
    ...INITIAL_METADATA_ENRICHMENT_SNAPSHOT,
    applySnapshot: (snapshot) => {
      set({
        phase: snapshot.phase,
        totalCount: snapshot.totalCount,
        resolvedCount: snapshot.resolvedCount,
        pendingCount: snapshot.pendingCount,
        notFoundCount: snapshot.notFoundCount,
        lockedCount: snapshot.lockedCount,
        activeSeriesId: snapshot.activeSeriesId,
        pauseReasons: [...snapshot.pauseReasons],
      });
    },
  }),
);

export function resetMetadataEnrichmentState(): void {
  useMetadataEnrichmentStateStore.setState({
    ...INITIAL_METADATA_ENRICHMENT_SNAPSHOT,
    pauseReasons: [],
  });
}
