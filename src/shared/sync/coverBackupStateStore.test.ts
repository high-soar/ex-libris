import { beforeEach, describe, expect, it } from "vitest";
import {
  INITIAL_COVER_BACKUP_SNAPSHOT,
  resetCoverBackupState,
  useCoverBackupStateStore,
} from "./coverBackupStateStore";

describe("coverBackupStateStore", () => {
  beforeEach(() => {
    useCoverBackupStateStore.setState({
      ...INITIAL_COVER_BACKUP_SNAPSHOT,
      pauseReasons: [],
    });
  });

  it("初期状態が仕様通りのスナップショットでありapplySnapshotで防御コピー反映・resetCoverBackupStateで初期化できること (AC-BK-10)", () => {
    const initial = useCoverBackupStateStore.getState();
    expect(initial.phase).toBe("idle");
    expect(initial.mode).toBeNull();
    expect(initial.pauseReasons).toEqual([]);
    expect(initial.processedCount).toBe(0);
    expect(initial.totalCount).toBe(0);
    expect(initial.syncedCoverCount).toBe(0);
    expect(initial.syncedTotalBytes).toBe(0);
    expect(initial.lastSuccessAt).toBeNull();
    expect(initial.pendingRestore).toBe(false);
    expect(initial.errorCode).toBeNull();
    expect(initial.errorMessage).toBeNull();
    expect(initial.snapshotRevision).toBe(0);

    const pauseReasons = ["reader", "offline"] as const;
    useCoverBackupStateStore.getState().applySnapshot({
      phase: "restoring",
      mode: "auto",
      pauseReasons,
      processedCount: 12,
      totalCount: 50,
      syncedCoverCount: 100,
      syncedTotalBytes: 2_500_000,
      lastSuccessAt: 1766200000000,
      pendingRestore: true,
      errorCode: "NETWORK_ERROR",
      errorMessage: "通信エラー",
    });

    const updated = useCoverBackupStateStore.getState();
    expect(updated.phase).toBe("restoring");
    expect(updated.mode).toBe("auto");
    expect(updated.pauseReasons).toEqual(["reader", "offline"]);
    expect(updated.pauseReasons).not.toBe(pauseReasons);
    expect(updated.processedCount).toBe(12);
    expect(updated.totalCount).toBe(50);
    expect(updated.syncedCoverCount).toBe(100);
    expect(updated.syncedTotalBytes).toBe(2_500_000);
    expect(updated.lastSuccessAt).toBe(1766200000000);
    expect(updated.pendingRestore).toBe(true);
    expect(updated.errorCode).toBe("NETWORK_ERROR");
    expect(updated.errorMessage).toBe("通信エラー");
    expect(updated.snapshotRevision).toBe(1);

    useCoverBackupStateStore.getState().applySnapshot({
      ...INITIAL_COVER_BACKUP_SNAPSHOT,
      phase: "error",
      errorCode: "STORAGE_UNHEALTHY",
      errorMessage: "DB障害",
    });
    expect(useCoverBackupStateStore.getState().snapshotRevision).toBe(2);

    resetCoverBackupState();
    const reset = useCoverBackupStateStore.getState();
    expect(reset.phase).toBe("idle");
    expect(reset.mode).toBeNull();
    expect(reset.pauseReasons).toEqual([]);
    expect(reset.processedCount).toBe(0);
    expect(reset.totalCount).toBe(0);
    expect(reset.syncedCoverCount).toBe(0);
    expect(reset.syncedTotalBytes).toBe(0);
    expect(reset.lastSuccessAt).toBeNull();
    expect(reset.pendingRestore).toBe(false);
    expect(reset.errorCode).toBeNull();
    expect(reset.errorMessage).toBeNull();
    expect(reset.snapshotRevision).toBe(0);
  });
});
