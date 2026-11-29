import { afterEach, describe, expect, it } from "vitest";
import {
  INITIAL_METADATA_ENRICHMENT_SNAPSHOT,
  resetMetadataEnrichmentState,
  useMetadataEnrichmentStateStore,
} from "./metadataEnrichmentStateStore";

describe("metadataEnrichmentStateStore", () => {
  afterEach(() => {
    resetMetadataEnrichmentState();
  });

  it("初期状態・applySnapshot・resetMetadataEnrichmentStateが正しく動作すること (AC-MD-12)", () => {
    expect(useMetadataEnrichmentStateStore.getState()).toMatchObject(
      INITIAL_METADATA_ENRICHMENT_SNAPSHOT,
    );

    const reasons = ["reader" as const];
    useMetadataEnrichmentStateStore.getState().applySnapshot({
      phase: "paused",
      totalCount: 12,
      resolvedCount: 5,
      pendingCount: 4,
      notFoundCount: 2,
      lockedCount: 1,
      activeSeriesId: "series-4",
      pauseReasons: reasons,
    });

    const updated = useMetadataEnrichmentStateStore.getState();
    expect(updated).toMatchObject({
      phase: "paused",
      totalCount: 12,
      resolvedCount: 5,
      pendingCount: 4,
      notFoundCount: 2,
      lockedCount: 1,
      activeSeriesId: "series-4",
      pauseReasons: ["reader"],
    });
    expect(updated.pauseReasons).not.toBe(reasons);

    resetMetadataEnrichmentState();
    expect(useMetadataEnrichmentStateStore.getState()).toMatchObject(
      INITIAL_METADATA_ENRICHMENT_SNAPSHOT,
    );
  });
});
