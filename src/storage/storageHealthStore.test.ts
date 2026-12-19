import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createDiagnosticLogger,
  diagnosticLogger,
} from "../diagnostics/diagnosticLogger";
import {
  INITIAL_STORAGE_HEALTH_SNAPSHOT,
  getStorageHealthSnapshot,
  resetStorageHealthState,
  useStorageHealthStore,
} from "./storageHealthStore";

describe("storageHealthStore", () => {
  beforeEach(() => {
    diagnosticLogger.clear();
    resetStorageHealthState();
  });

  afterEach(() => {
    vi.restoreAllMocks();
    diagnosticLogger.clear();
    resetStorageHealthState();
  });

  it("初期状態とresetStorageHealthStateが仕様どおりのinitializing/healthyスナップショットを保持すること", () => {
    expect(getStorageHealthSnapshot()).toEqual(INITIAL_STORAGE_HEALTH_SNAPSHOT);

    useStorageHealthStore.getState().recordDatabaseError({
      healthKind: "migration-error",
      errorCode: "VersionError",
      dbVersion: 5,
      checkedAt: 1_000,
    });
    expect(getStorageHealthSnapshot().phase).toBe("error");
    expect(getStorageHealthSnapshot().healthKind).toBe("migration-error");

    resetStorageHealthState();
    expect(getStorageHealthSnapshot()).toEqual(INITIAL_STORAGE_HEALTH_SNAPSHOT);
  });

  it("起動時初回評価でGoogle連携済みかつDB生件数0/0のときのみempty-while-linkedへ突入し警告を1回だけ記録すること", () => {
    const logger = createDiagnosticLogger(20);
    const emptyCounts = {
      activeRootCount: 0,
      activeSeriesCount: 0,
      activeVolumeCount: 0,
      cachedCoverCount: 0,
      zipIndexCacheCount: 0,
    };

    // 1. 起動時初回評価（連携済み + 0/0）-> empty-while-linked + warn 1回
    useStorageHealthStore.getState().applyDiagnosticsSnapshot({
      dbVersion: 5,
      persistence: "denied",
      usageBytes: 1_024,
      quotaBytes: 1_048_576,
      counts: emptyCounts,
      checkedAt: 10_000,
      isStartupEvaluation: true,
      isGoogleLinked: true,
      logger,
    });

    expect(getStorageHealthSnapshot()).toEqual({
      phase: "ready",
      healthKind: "empty-while-linked",
      dbVersion: 5,
      persistence: "denied",
      usageBytes: 1_024,
      quotaBytes: 1_048_576,
      counts: emptyCounts,
      errorCode: null,
      lastCheckedAt: 10_000,
    });
    expect(logger.getEntries()).toHaveLength(1);
    expect(logger.getEntries()[0]).toMatchObject({
      level: "warn",
      scope: "storage",
      message:
        "Storage appears empty while Google account is linked (roots=0, series=0)",
    });

    // 2. 重複する起動時評価やセッション中再計測（依然0/0）では warn を重複記録せず empty-while-linked を維持する
    useStorageHealthStore.getState().applyDiagnosticsSnapshot({
      dbVersion: 5,
      persistence: "denied",
      usageBytes: 1_024,
      quotaBytes: 1_048_576,
      counts: emptyCounts,
      checkedAt: 11_000,
      isStartupEvaluation: true,
      isGoogleLinked: true,
      logger,
    });
    useStorageHealthStore.getState().applyDiagnosticsSnapshot({
      dbVersion: 5,
      persistence: "denied",
      usageBytes: 1_024,
      quotaBytes: 1_048_576,
      counts: emptyCounts,
      checkedAt: 12_000,
      logger,
    });
    expect(getStorageHealthSnapshot().healthKind).toBe("empty-while-linked");
    expect(logger.getEntries()).toHaveLength(1);

    // 3. セッション中再計測で activeRootCount > 0 になった場合は healthy へ自動復帰する
    useStorageHealthStore.getState().applyDiagnosticsSnapshot({
      dbVersion: 5,
      persistence: "denied",
      usageBytes: 2_048,
      quotaBytes: 1_048_576,
      counts: { ...emptyCounts, activeRootCount: 1 },
      checkedAt: 13_000,
      logger,
    });
    expect(getStorageHealthSnapshot().healthKind).toBe("healthy");

    // 4. その後セッション中にルート削除で再び 0/0 になっても empty-while-linked へ新規突入しない
    useStorageHealthStore.getState().applyDiagnosticsSnapshot({
      dbVersion: 5,
      persistence: "denied",
      usageBytes: 2_048,
      quotaBytes: 1_048_576,
      counts: emptyCounts,
      checkedAt: 14_000,
      isGoogleLinked: true,
      logger,
    });
    expect(getStorageHealthSnapshot().healthKind).toBe("healthy");
    expect(logger.getEntries()).toHaveLength(1);

    // 5. resetStorageHealthState 後の初回評価で logger 省略時は既定 diagnosticLogger へ記録し、activeSeriesCount > 0 でも復帰できること
    resetStorageHealthState();
    useStorageHealthStore.getState().applyDiagnosticsSnapshot({
      dbVersion: 5,
      persistence: "granted",
      usageBytes: null,
      quotaBytes: null,
      counts: emptyCounts,
      checkedAt: 20_000,
      isStartupEvaluation: true,
      isGoogleLinked: true,
    });
    expect(getStorageHealthSnapshot().healthKind).toBe("empty-while-linked");
    expect(diagnosticLogger.getEntries()).toHaveLength(1);

    useStorageHealthStore.getState().applyDiagnosticsSnapshot({
      dbVersion: 5,
      persistence: "granted",
      usageBytes: null,
      quotaBytes: null,
      counts: { ...emptyCounts, activeSeriesCount: 1 },
      checkedAt: 21_000,
    });
    expect(getStorageHealthSnapshot().healthKind).toBe("healthy");
  });

  it("未連携時・シークレット館のみ登録時(activeRootCount>=1)・セッション中再計測からはempty-while-linkedへ突入しないこと (AC-BS-38)", () => {
    const logger = createDiagnosticLogger(20);
    const emptyCounts = {
      activeRootCount: 0,
      activeSeriesCount: 0,
      activeVolumeCount: 0,
      cachedCoverCount: 0,
      zipIndexCacheCount: 0,
    };

    // 1. 起動時未連携で 0/0 -> healthy（警告なし）
    useStorageHealthStore.getState().applyDiagnosticsSnapshot({
      dbVersion: 5,
      persistence: "unavailable",
      usageBytes: null,
      quotaBytes: null,
      counts: emptyCounts,
      checkedAt: 1_000,
      isStartupEvaluation: true,
      isGoogleLinked: false,
      logger,
    });
    expect(getStorageHealthSnapshot().healthKind).toBe("healthy");
    expect(logger.getEntries()).toEqual([]);

    // 2. 起動後に新規 signIn して再計測されても 0/0 で empty-while-linked へ突入しない
    useStorageHealthStore.getState().applyDiagnosticsSnapshot({
      dbVersion: 5,
      persistence: "unavailable",
      usageBytes: null,
      quotaBytes: null,
      counts: emptyCounts,
      checkedAt: 2_000,
      isStartupEvaluation: false,
      isGoogleLinked: true,
      logger,
    });
    expect(getStorageHealthSnapshot().healthKind).toBe("healthy");
    expect(logger.getEntries()).toEqual([]);

    // 3. 起動時にシークレット館のみ1件登録済み（DB生件数 activeRootCount=1）-> healthy 維持
    resetStorageHealthState();
    useStorageHealthStore.getState().applyDiagnosticsSnapshot({
      dbVersion: 5,
      persistence: "denied",
      usageBytes: 500,
      quotaBytes: 50_000,
      counts: { ...emptyCounts, activeRootCount: 1 },
      checkedAt: 3_000,
      isStartupEvaluation: true,
      isGoogleLinked: true,
      logger,
    });
    expect(getStorageHealthSnapshot().healthKind).toBe("healthy");
    expect(logger.getEntries()).toEqual([]);
  });

  it("handleSessionSignedOutはempty-while-linkedのみhealthyへ解除しdb-error/migration-errorは維持すること、および障害記録と回復が正しく動作すること", () => {
    const logger = createDiagnosticLogger(20);
    const emptyCounts = {
      activeRootCount: 0,
      activeSeriesCount: 0,
      activeVolumeCount: 0,
      cachedCoverCount: 0,
      zipIndexCacheCount: 0,
    };

    // empty-while-linked -> signOut で即 healthy 解除
    useStorageHealthStore.getState().applyDiagnosticsSnapshot({
      dbVersion: 5,
      persistence: "denied",
      usageBytes: null,
      quotaBytes: null,
      counts: emptyCounts,
      checkedAt: 1_000,
      isStartupEvaluation: true,
      isGoogleLinked: true,
      logger,
    });
    expect(getStorageHealthSnapshot().healthKind).toBe("empty-while-linked");

    useStorageHealthStore.getState().handleSessionSignedOut();
    expect(getStorageHealthSnapshot().healthKind).toBe("healthy");

    // healthy 状態での signOut は no-op
    useStorageHealthStore.getState().handleSessionSignedOut();
    expect(getStorageHealthSnapshot().healthKind).toBe("healthy");

    // db-error 記録（persistence / usage / quota 指定あり・なし双方）と signOut 非解除
    useStorageHealthStore.getState().recordDatabaseError({
      healthKind: "db-error",
      errorCode: "QuotaExceededError",
      dbVersion: 5,
      checkedAt: 2_000,
      persistence: "denied",
      usageBytes: 900,
      quotaBytes: 1_000,
    });
    expect(getStorageHealthSnapshot()).toMatchObject({
      phase: "error",
      healthKind: "db-error",
      errorCode: "QuotaExceededError",
      persistence: "denied",
      usageBytes: 900,
      quotaBytes: 1_000,
      lastCheckedAt: 2_000,
    });
    useStorageHealthStore.getState().handleSessionSignedOut();
    expect(getStorageHealthSnapshot().healthKind).toBe("db-error");

    // migration-error 更新（省略フィールドは前回値を保持）
    useStorageHealthStore.getState().recordDatabaseError({
      healthKind: "migration-error",
      errorCode: "VersionError",
      dbVersion: 5,
      checkedAt: 3_000,
    });
    expect(getStorageHealthSnapshot()).toMatchObject({
      phase: "error",
      healthKind: "migration-error",
      errorCode: "VersionError",
      persistence: "denied",
      usageBytes: 900,
      quotaBytes: 1_000,
      lastCheckedAt: 3_000,
    });

    // 正常スナップショット反映で ready / healthy / errorCode=null へ回復
    useStorageHealthStore.getState().applyDiagnosticsSnapshot({
      dbVersion: 5,
      persistence: "granted",
      usageBytes: 500,
      quotaBytes: 10_000,
      counts: { ...emptyCounts, activeRootCount: 1, activeSeriesCount: 2 },
      checkedAt: 4_000,
    });
    expect(getStorageHealthSnapshot()).toEqual({
      phase: "ready",
      healthKind: "healthy",
      dbVersion: 5,
      persistence: "granted",
      usageBytes: 500,
      quotaBytes: 10_000,
      counts: { ...emptyCounts, activeRootCount: 1, activeSeriesCount: 2 },
      errorCode: null,
      lastCheckedAt: 4_000,
    });
  });
});
