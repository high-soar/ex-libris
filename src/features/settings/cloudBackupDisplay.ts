import type { CoverBackupPhase } from "../../providers/sync/coverPackTypes";
import type {
  CloudBackupCounts,
  CloudBackupErrorCode,
} from "../../providers/sync/types";
import type { StorageHealthKind } from "../../storage/storageHealthStore";
import type { GoogleAccountAuthStatus } from "./types";

export interface CoverBackupStatusBadgeConfig {
  readonly label: string;
  readonly className: string;
  readonly isSpinning: boolean;
}

export interface ResolveCoverBackupStatusBadgeParams {
  readonly authStatus: GoogleAccountAuthStatus;
  readonly hasAppDataScope: boolean;
  readonly healthKind: StorageHealthKind;
  readonly coverBackupPhase: CoverBackupPhase;
  readonly isDeletingCloudCovers: boolean;
  readonly coverBackupEnabled: boolean;
  readonly lastCoverBackupAt: number | null;
}

export interface CoverBackupSummaryDisplay {
  readonly lastSyncedLabel: string;
  readonly totalsLabel: string | null;
}

export interface CoverBackupProgressDisplay {
  readonly label: string;
  readonly percent: number;
}

export interface ResolveCoverBackupErrorMessageParams {
  readonly localErrorMessage: string | null;
  readonly errorCode: CloudBackupErrorCode | null;
  readonly errorMessage: string | null;
}

/** バックアップ件数（Tombstone 込み全 7 種）を表示ラベル配列へ整形する */
export function formatCloudBackupCountLabels(
  counts: CloudBackupCounts,
): readonly string[] {
  return [
    `登録フォルダ ${counts.roots} 件`,
    `作品 ${counts.series} 件`,
    `巻 ${counts.volumes} 冊`,
    `進捗 ${counts.progress} 件`,
    `棚 ${counts.collections} 件`,
    `棚所属 ${counts.seriesCollections} 件`,
    `しおり ${counts.bookmarks} 件`,
  ];
}

/** 表紙差分バックアップ状態バッジを仕様優先順位①〜⑪で解決する */
export function resolveCoverBackupStatusBadge(
  _params: ResolveCoverBackupStatusBadgeParams,
): CoverBackupStatusBadgeConfig {
  return {
    label: "",
    className: "",
    isSpinning: false,
  };
}

/** 表紙差分バックアップの最終同期日時・合算サマリを表示文字列へ整形する */
export function formatCoverBackupSummary(_params: {
  readonly lastSuccessAt: number | null;
  readonly syncedCoverCount: number;
  readonly syncedTotalBytes: number;
}): CoverBackupSummaryDisplay {
  return {
    lastSyncedLabel: "",
    totalsLabel: null,
  };
}

/** 表紙バックアップ／段階復元のリアルタイム進捗表示とパーセントを算出する */
export function formatCoverBackupProgress(
  _phase: "uploading" | "restoring",
  _processedCount: number,
  _totalCount: number,
): CoverBackupProgressDisplay {
  return {
    label: "",
    percent: 0,
  };
}

/** 表紙バックアップの非機密エラーメッセージを解決する */
export function resolveCoverBackupErrorMessage(
  _params: ResolveCoverBackupErrorMessageParams,
): string | null {
  return null;
}
