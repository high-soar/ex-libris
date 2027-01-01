import { describe, expect, it } from "vitest";
import {
  formatCloudBackupCountLabels,
  formatCoverBackupProgress,
  formatCoverBackupSummary,
  resolveCoverBackupErrorMessage,
  resolveCoverBackupStatusBadge,
  type ResolveCoverBackupStatusBadgeParams,
} from "./cloudBackupDisplay";

function createBaseBadgeParams(
  overrides: Partial<ResolveCoverBackupStatusBadgeParams> = {},
): ResolveCoverBackupStatusBadgeParams {
  return {
    authStatus: "connected",
    hasAppDataScope: true,
    healthKind: "healthy",
    coverBackupPhase: "idle",
    isDeletingCloudCovers: false,
    coverBackupEnabled: true,
    lastCoverBackupAt: null,
    ...overrides,
  };
}

describe("cloudBackupDisplay", () => {
  it("全7種のバックアップ件数を正しい単位付きの日本語ラベル配列へ整形すること (AC-ST-21, AC-ST-22, AC-ST-23)", () => {
    expect(
      formatCloudBackupCountLabels({
        roots: 2,
        series: 12,
        volumes: 48,
        progress: 36,
        collections: 4,
        seriesCollections: 15,
        bookmarks: 7,
      }),
    ).toEqual([
      "登録フォルダ 2 件",
      "作品 12 件",
      "巻 48 冊",
      "進捗 36 件",
      "棚 4 件",
      "棚所属 15 件",
      "しおり 7 件",
    ]);
  });

  it("表紙バックアップ状態バッジを仕様優先順位①〜⑪通りに解決すること (AC-ST-25)", () => {
    // ① 未連携（最優先）
    expect(
      resolveCoverBackupStatusBadge(
        createBaseBadgeParams({
          authStatus: "unlinked",
          hasAppDataScope: false,
          healthKind: "db-error",
          coverBackupPhase: "deleting",
          isDeletingCloudCovers: true,
        }),
      ),
    ).toMatchObject({ label: "未連携", isSpinning: false });

    // ② 権限未許可
    expect(
      resolveCoverBackupStatusBadge(
        createBaseBadgeParams({
          hasAppDataScope: false,
          healthKind: "migration-error",
          coverBackupPhase: "uploading",
        }),
      ),
    ).toMatchObject({ label: "権限未許可", isSpinning: false });

    // ③ DB障害のため停止（db-error / migration-error）
    expect(
      resolveCoverBackupStatusBadge(
        createBaseBadgeParams({
          healthKind: "db-error",
          coverBackupPhase: "deleting",
          isDeletingCloudCovers: true,
        }),
      ),
    ).toMatchObject({ label: "DB障害のため停止", isSpinning: false });
    expect(
      resolveCoverBackupStatusBadge(
        createBaseBadgeParams({
          healthKind: "migration-error",
          coverBackupPhase: "restoring",
        }),
      ),
    ).toMatchObject({ label: "DB障害のため停止", isSpinning: false });

    // ④ 削除中（phase="deleting" および isDeletingCloudCovers=true の双方）
    expect(
      resolveCoverBackupStatusBadge(
        createBaseBadgeParams({
          coverBackupPhase: "deleting",
        }),
      ),
    ).toMatchObject({ label: "削除中", isSpinning: true });
    expect(
      resolveCoverBackupStatusBadge(
        createBaseBadgeParams({
          coverBackupPhase: "uploading",
          isDeletingCloudCovers: true,
        }),
      ),
    ).toMatchObject({ label: "削除中", isSpinning: true });

    // ⑤ 表紙を復元中
    expect(
      resolveCoverBackupStatusBadge(
        createBaseBadgeParams({
          coverBackupPhase: "restoring",
        }),
      ),
    ).toMatchObject({ label: "表紙を復元中", isSpinning: true });

    // ⑥ 表紙をバックアップ中
    expect(
      resolveCoverBackupStatusBadge(
        createBaseBadgeParams({
          coverBackupPhase: "uploading",
        }),
      ),
    ).toMatchObject({ label: "表紙をバックアップ中", isSpinning: true });

    // ⑦ エラー
    expect(
      resolveCoverBackupStatusBadge(
        createBaseBadgeParams({
          coverBackupPhase: "error",
          coverBackupEnabled: false,
        }),
      ),
    ).toMatchObject({ label: "エラー", isSpinning: false });

    // ⑧ 一時停止中
    expect(
      resolveCoverBackupStatusBadge(
        createBaseBadgeParams({
          coverBackupPhase: "paused",
          coverBackupEnabled: false,
        }),
      ),
    ).toMatchObject({ label: "一時停止中", isSpinning: false });

    // ⑨ OFF（同期済み履歴があっても OFF を優先表示）
    expect(
      resolveCoverBackupStatusBadge(
        createBaseBadgeParams({
          coverBackupEnabled: false,
          lastCoverBackupAt: Date.UTC(2026, 10, 25, 12, 30, 0),
        }),
      ),
    ).toMatchObject({ label: "OFF", isSpinning: false });

    // ⑩ 同期済み
    expect(
      resolveCoverBackupStatusBadge(
        createBaseBadgeParams({
          lastCoverBackupAt: Date.UTC(2026, 10, 25, 12, 30, 0),
        }),
      ),
    ).toMatchObject({ label: "同期済み", isSpinning: false });

    // ⑪ 待機中
    expect(
      resolveCoverBackupStatusBadge(createBaseBadgeParams()),
    ).toMatchObject({ label: "待機中", isSpinning: false });
  });

  it("表紙バックアップサマリをAsia/Tokyo日時と合算冊数・サイズで整形し未実行時は未実行を返すこと (AC-ST-25, AC-BS-38)", () => {
    expect(
      formatCoverBackupSummary({
        lastSuccessAt: null,
        syncedCoverCount: 0,
        syncedTotalBytes: 0,
      }),
    ).toEqual({
      lastSyncedLabel: "未実行",
      totalsLabel: null,
    });

    const synced = formatCoverBackupSummary({
      lastSuccessAt: Date.UTC(2026, 10, 25, 12, 30, 0),
      syncedCoverCount: 48,
      syncedTotalBytes: 2_621_440,
    });
    expect(synced).toEqual({
      lastSyncedLabel: "2026/11/25 21:30",
      totalsLabel: "48 冊 / 2.5 MB",
    });
    expect(synced.totalsLabel).not.toContain("b0");
    expect(synced.totalsLabel).not.toContain("b1");
    expect(synced.totalsLabel).not.toContain("シークレット");

    expect(
      formatCoverBackupSummary({
        lastSuccessAt: null,
        syncedCoverCount: 10,
        syncedTotalBytes: 0,
      }),
    ).toEqual({
      lastSyncedLabel: "未実行",
      totalsLabel: "10 冊 / 0 B",
    });

    expect(
      formatCoverBackupSummary({
        lastSuccessAt: null,
        syncedCoverCount: 0,
        syncedTotalBytes: 2048,
      }),
    ).toEqual({
      lastSyncedLabel: "未実行",
      totalsLabel: "0 冊 / 2.0 KB",
    });
  });

  it("表紙バックアップおよび段階復元の進捗ラベルとクランプ済みパーセントを算出すること (AC-ST-25)", () => {
    expect(formatCoverBackupProgress("uploading", 0, 0)).toEqual({
      label: "表紙をバックアップ中: 0 / 0 冊",
      percent: 0,
    });
    expect(formatCoverBackupProgress("uploading", 12, 48)).toEqual({
      label: "表紙をバックアップ中: 12 / 48 冊",
      percent: 25,
    });
    expect(formatCoverBackupProgress("restoring", 30, 40)).toEqual({
      label: "表紙を復元中: 30 / 40 冊",
      percent: 75,
    });
    expect(formatCoverBackupProgress("restoring", 50, 40)).toEqual({
      label: "表紙を復元中: 50 / 40 冊",
      percent: 100,
    });
    expect(formatCoverBackupProgress("uploading", -5, 10)).toEqual({
      label: "表紙をバックアップ中: -5 / 10 冊",
      percent: 0,
    });
  });

  it("表紙バックアップのエラーメッセージをローカル優先・ストア・コードフォールバックの順で解決すること (AC-ST-25, AC-ST-27)", () => {
    expect(
      resolveCoverBackupErrorMessage({
        localErrorMessage: "削除に失敗しました",
        errorCode: "NETWORK_ERROR",
        errorMessage: "通信エラー",
      }),
    ).toBe("削除に失敗しました");

    expect(
      resolveCoverBackupErrorMessage({
        localErrorMessage: "",
        errorCode: "NETWORK_ERROR",
        errorMessage: "通信エラー",
      }),
    ).toBe("通信エラー");

    expect(
      resolveCoverBackupErrorMessage({
        localErrorMessage: null,
        errorCode: "RATE_LIMITED",
        errorMessage: "",
      }),
    ).toBe(
      "Googleドライブの通信制限中です。しばらく待ってから再試行してください",
    );

    expect(
      resolveCoverBackupErrorMessage({
        localErrorMessage: null,
        errorCode: null,
        errorMessage: null,
      }),
    ).toBeNull();
  });
});
