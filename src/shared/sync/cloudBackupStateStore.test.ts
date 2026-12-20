import { beforeEach, describe, expect, it } from "vitest";
import {
  INITIAL_CLOUD_BACKUP_SNAPSHOT,
  resetCloudBackupState,
  useCloudBackupStateStore,
} from "./cloudBackupStateStore";

describe("cloudBackupStateStore", () => {
  beforeEach(() => {
    resetCloudBackupState();
  });

  it("applySnapshotで状態・配列・件数を防御コピーして反映しresetCloudBackupStateで初期化すること", () => {
    const pauseReasons = ["reader", "drive-sync"] as const;
    const counts = {
      roots: 1,
      series: 2,
      volumes: 3,
      progress: 4,
      collections: 5,
      seriesCollections: 6,
      bookmarks: 7,
    };
    useCloudBackupStateStore.getState().applySnapshot({
      phase: "completed",
      activeKind: null,
      pauseReasons,
      lastSuccessAt: 1000,
      lastSuccessKind: "manual",
      lastSuccessByteSize: 512,
      lastSuccessCounts: counts,
      errorCode: null,
      errorMessage: null,
    });

    const state = useCloudBackupStateStore.getState();
    expect(state.phase).toBe("completed");
    expect(state.pauseReasons).toEqual(["reader", "drive-sync"]);
    expect(state.pauseReasons).not.toBe(pauseReasons);
    expect(state.lastSuccessCounts).toEqual(counts);
    expect(state.lastSuccessCounts).not.toBe(counts);

    resetCloudBackupState();
    const reset = useCloudBackupStateStore.getState();
    expect(reset.phase).toBe(INITIAL_CLOUD_BACKUP_SNAPSHOT.phase);
    expect(reset.pauseReasons).toEqual([]);
    expect(reset.lastSuccessAt).toBeNull();
    expect(reset.lastSuccessCounts).toBeNull();

    useCloudBackupStateStore.getState().applySnapshot({
      ...INITIAL_CLOUD_BACKUP_SNAPSHOT,
      phase: "error",
      errorCode: "NETWORK_ERROR",
      errorMessage: "error",
    });
    expect(useCloudBackupStateStore.getState().lastSuccessCounts).toBeNull();
  });
});
