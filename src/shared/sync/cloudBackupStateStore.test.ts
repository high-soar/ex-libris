import { beforeEach, describe, expect, it } from "vitest";
import {
  INITIAL_CLOUD_BACKUP_SNAPSHOT,
  resetCloudBackupState,
  syncRecoveryStateForSession,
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

  it("復旧バナー状態（setRecoveryProbeResult防御コピー・dismissRecoveryBanner・clearRecoveryState・resetCloudBackupState）を正しく管理すること", () => {
    const counts = {
      roots: 2,
      series: 3,
      volumes: 4,
      progress: 5,
      collections: 1,
      seriesCollections: 1,
      bookmarks: 2,
    };
    const latest = {
      fileId: "bk-1",
      name: "ex-libris-backup-manual-1000-abcdef12.json.gz",
      kind: "manual" as const,
      schemaVersion: 1,
      appVersion: "0.7.0",
      createdAt: 1000,
      byteSize: 256,
      contentHash: "a".repeat(64),
      counts,
    };

    expect(useCloudBackupStateStore.getState().recoveryCheckKey).toBeNull();
    expect(useCloudBackupStateStore.getState().recoveryLatestBackup).toBeNull();
    expect(useCloudBackupStateStore.getState().recoveryBackupCount).toBe(0);
    expect(useCloudBackupStateStore.getState().recoveryDismissed).toBe(false);

    useCloudBackupStateStore.getState().setRecoveryProbeResult({
      checkKey: "session-a",
      latestBackup: latest,
      backupCount: 3,
    });
    counts.roots = 999;

    const afterProbe = useCloudBackupStateStore.getState();
    expect(afterProbe.recoveryCheckKey).toBe("session-a");
    expect(afterProbe.recoveryBackupCount).toBe(3);
    expect(afterProbe.recoveryDismissed).toBe(false);
    expect(afterProbe.recoveryLatestBackup).not.toBe(latest);
    expect(afterProbe.recoveryLatestBackup?.counts).not.toBe(counts);
    expect(afterProbe.recoveryLatestBackup?.counts.roots).toBe(2);

    // 同一 checkKey 再プローブでは非表示状態を維持
    useCloudBackupStateStore.getState().dismissRecoveryBanner();
    expect(useCloudBackupStateStore.getState().recoveryDismissed).toBe(true);
    useCloudBackupStateStore.getState().setRecoveryProbeResult({
      checkKey: "session-a",
      latestBackup: null,
      backupCount: 0,
    });
    expect(useCloudBackupStateStore.getState().recoveryLatestBackup).toBeNull();
    expect(useCloudBackupStateStore.getState().recoveryBackupCount).toBe(0);
    expect(useCloudBackupStateStore.getState().recoveryDismissed).toBe(true);

    // 異なる checkKey では非表示状態を解除
    useCloudBackupStateStore.getState().setRecoveryProbeResult({
      checkKey: "session-b",
      latestBackup: latest,
      backupCount: 1,
    });
    expect(useCloudBackupStateStore.getState().recoveryDismissed).toBe(false);

    useCloudBackupStateStore.getState().clearRecoveryState();
    expect(useCloudBackupStateStore.getState().recoveryCheckKey).toBeNull();
    expect(useCloudBackupStateStore.getState().recoveryLatestBackup).toBeNull();
    expect(useCloudBackupStateStore.getState().recoveryBackupCount).toBe(0);
    expect(useCloudBackupStateStore.getState().recoveryDismissed).toBe(false);

    // resetCloudBackupState() でも初期化されること
    useCloudBackupStateStore.getState().setRecoveryProbeResult({
      checkKey: "session-c",
      latestBackup: latest,
      backupCount: 2,
    });
    useCloudBackupStateStore.getState().dismissRecoveryBanner();
    resetCloudBackupState();
    expect(useCloudBackupStateStore.getState().recoveryCheckKey).toBeNull();
    expect(useCloudBackupStateStore.getState().recoveryLatestBackup).toBeNull();
    expect(useCloudBackupStateStore.getState().recoveryBackupCount).toBe(0);
    expect(useCloudBackupStateStore.getState().recoveryDismissed).toBe(false);
  });

  it("syncRecoveryStateForSessionでログアウト・スコープ喪失・アカウント切替時にrecoveryStateをクリアし同一アカウント時は維持すること", () => {
    const latest = {
      fileId: "bk-sync-1",
      name: "ex-libris-backup-manual-2000-abcdef12.json.gz",
      kind: "manual" as const,
      schemaVersion: 1,
      appVersion: "0.7.0",
      createdAt: 2000,
      byteSize: 128,
      contentHash: "b".repeat(64),
      counts: {
        roots: 1,
        series: 1,
        volumes: 1,
        progress: 0,
        collections: 0,
        seriesCollections: 0,
        bookmarks: 0,
      },
    };

    // 初期クリーン状態での null 呼び出し
    expect(syncRecoveryStateForSession(null)).toBeNull();

    // 同一アカウント時は保持
    useCloudBackupStateStore.getState().setRecoveryProbeResult({
      checkKey: "alice@example.com:appdata",
      latestBackup: latest,
      backupCount: 1,
    });
    useCloudBackupStateStore.getState().dismissRecoveryBanner();
    expect(
      syncRecoveryStateForSession({
        email: "alice@example.com",
        hasAppDataScope: true,
      }),
    ).toBe("alice@example.com:appdata");
    expect(useCloudBackupStateStore.getState().recoveryBackupCount).toBe(1);
    expect(useCloudBackupStateStore.getState().recoveryDismissed).toBe(true);

    // アカウント切替時はクリア
    expect(
      syncRecoveryStateForSession({
        email: "bob@example.com",
        hasAppDataScope: true,
      }),
    ).toBe("bob@example.com:appdata");
    expect(useCloudBackupStateStore.getState().recoveryCheckKey).toBeNull();
    expect(useCloudBackupStateStore.getState().recoveryBackupCount).toBe(0);
    expect(useCloudBackupStateStore.getState().recoveryDismissed).toBe(false);

    // スコープ喪失時はクリア
    useCloudBackupStateStore.getState().setRecoveryProbeResult({
      checkKey: "bob@example.com:appdata",
      latestBackup: latest,
      backupCount: 2,
    });
    expect(
      syncRecoveryStateForSession({
        email: "bob@example.com",
        hasAppDataScope: false,
      }),
    ).toBeNull();
    expect(useCloudBackupStateStore.getState().recoveryCheckKey).toBeNull();
    expect(useCloudBackupStateStore.getState().recoveryBackupCount).toBe(0);

    // 各個別フィールドのみ残留している場合も null でクリアされること
    useCloudBackupStateStore.setState({ recoveryLatestBackup: latest });
    syncRecoveryStateForSession(null);
    expect(useCloudBackupStateStore.getState().recoveryLatestBackup).toBeNull();

    useCloudBackupStateStore.setState({ recoveryBackupCount: 3 });
    syncRecoveryStateForSession(null);
    expect(useCloudBackupStateStore.getState().recoveryBackupCount).toBe(0);

    useCloudBackupStateStore.setState({ recoveryDismissed: true });
    syncRecoveryStateForSession(null);
    expect(useCloudBackupStateStore.getState().recoveryDismissed).toBe(false);
  });
});
