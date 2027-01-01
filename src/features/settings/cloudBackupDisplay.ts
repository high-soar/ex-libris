import { getCloudBackupErrorMessage } from "../../providers/sync/cloudBackupErrors";
import type { CoverBackupPhase } from "../../providers/sync/coverPackTypes";
import type {
  CloudBackupCounts,
  CloudBackupErrorCode,
} from "../../providers/sync/types";
import type { StorageHealthKind } from "../../storage/storageHealthStore";
import {
  formatByteSize,
  formatSyncTimestamp,
} from "../bookshelf/bookshelfViewModel";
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

const COVER_BADGE_UNLINKED: CoverBackupStatusBadgeConfig = {
  label: "未連携",
  className: "border border-slate-600/60 bg-slate-800 text-slate-300",
  isSpinning: false,
};

const COVER_BADGE_SCOPE_REQUIRED: CoverBackupStatusBadgeConfig = {
  label: "権限未許可",
  className: "border border-amber-500/40 bg-amber-500/20 text-amber-200",
  isSpinning: false,
};

const COVER_BADGE_STORAGE_UNHEALTHY: CoverBackupStatusBadgeConfig = {
  label: "DB障害のため停止",
  className: "border border-rose-500/40 bg-rose-950/60 text-rose-300",
  isSpinning: false,
};

const COVER_BADGE_DELETING: CoverBackupStatusBadgeConfig = {
  label: "削除中",
  className: "border border-rose-500/40 bg-rose-500/20 text-rose-200",
  isSpinning: true,
};

const COVER_BADGE_RESTORING: CoverBackupStatusBadgeConfig = {
  label: "表紙を復元中",
  className: "border border-sky-400/40 bg-sky-500/20 text-sky-200",
  isSpinning: true,
};

const COVER_BADGE_UPLOADING: CoverBackupStatusBadgeConfig = {
  label: "表紙をバックアップ中",
  className: "border border-indigo-400/40 bg-indigo-500/20 text-indigo-200",
  isSpinning: true,
};

const COVER_BADGE_ERROR: CoverBackupStatusBadgeConfig = {
  label: "エラー",
  className: "border border-rose-500/40 bg-rose-950/60 text-rose-300",
  isSpinning: false,
};

const COVER_BADGE_PAUSED: CoverBackupStatusBadgeConfig = {
  label: "一時停止中",
  className: "border border-slate-600/60 bg-slate-800 text-slate-300",
  isSpinning: false,
};

const COVER_BADGE_OFF: CoverBackupStatusBadgeConfig = {
  label: "OFF",
  className: "border border-slate-700/80 bg-slate-800/80 text-slate-400",
  isSpinning: false,
};

const COVER_BADGE_SYNCED: CoverBackupStatusBadgeConfig = {
  label: "同期済み",
  className: "border border-emerald-500/40 bg-emerald-500/20 text-emerald-300",
  isSpinning: false,
};

const COVER_BADGE_IDLE: CoverBackupStatusBadgeConfig = {
  label: "待機中",
  className: "border border-slate-600/60 bg-slate-800 text-slate-300",
  isSpinning: false,
};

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
  params: ResolveCoverBackupStatusBadgeParams,
): CoverBackupStatusBadgeConfig {
  if (params.authStatus !== "connected") {
    return COVER_BADGE_UNLINKED;
  }
  if (!params.hasAppDataScope) {
    return COVER_BADGE_SCOPE_REQUIRED;
  }
  if (
    params.healthKind === "db-error" ||
    params.healthKind === "migration-error"
  ) {
    return COVER_BADGE_STORAGE_UNHEALTHY;
  }
  if (params.isDeletingCloudCovers || params.coverBackupPhase === "deleting") {
    return COVER_BADGE_DELETING;
  }
  if (params.coverBackupPhase === "restoring") {
    return COVER_BADGE_RESTORING;
  }
  if (params.coverBackupPhase === "uploading") {
    return COVER_BADGE_UPLOADING;
  }
  if (params.coverBackupPhase === "error") {
    return COVER_BADGE_ERROR;
  }
  if (params.coverBackupPhase === "paused") {
    return COVER_BADGE_PAUSED;
  }
  if (!params.coverBackupEnabled) {
    return COVER_BADGE_OFF;
  }
  if (params.lastCoverBackupAt !== null) {
    return COVER_BADGE_SYNCED;
  }
  return COVER_BADGE_IDLE;
}

/** 表紙差分バックアップの最終同期日時・合算サマリを表示文字列へ整形する */
export function formatCoverBackupSummary(params: {
  readonly lastSuccessAt: number | null;
  readonly syncedCoverCount: number;
  readonly syncedTotalBytes: number;
}): CoverBackupSummaryDisplay {
  const lastSyncedLabel =
    params.lastSuccessAt !== null
      ? formatSyncTimestamp(params.lastSuccessAt)
      : "未実行";
  const hasTotals =
    params.lastSuccessAt !== null ||
    params.syncedCoverCount > 0 ||
    params.syncedTotalBytes > 0;
  return {
    lastSyncedLabel,
    totalsLabel: hasTotals
      ? `${params.syncedCoverCount} 冊 / ${formatByteSize(params.syncedTotalBytes)}`
      : null,
  };
}

/** 表紙バックアップ／段階復元のリアルタイム進捗表示とパーセントを算出する */
export function formatCoverBackupProgress(
  phase: "uploading" | "restoring",
  processedCount: number,
  totalCount: number,
): CoverBackupProgressDisplay {
  const percent =
    totalCount > 0
      ? Math.min(
          100,
          Math.max(0, Math.round((processedCount / totalCount) * 100)),
        )
      : 0;
  const label =
    phase === "restoring"
      ? `表紙を復元中: ${processedCount} / ${totalCount} 冊`
      : `表紙をバックアップ中: ${processedCount} / ${totalCount} 冊`;
  return { label, percent };
}

/** 表紙バックアップの非機密エラーメッセージを解決する */
export function resolveCoverBackupErrorMessage(
  params: ResolveCoverBackupErrorMessageParams,
): string | null {
  if (
    params.localErrorMessage !== null &&
    params.localErrorMessage.length > 0
  ) {
    return params.localErrorMessage;
  }
  if (params.errorMessage !== null && params.errorMessage.length > 0) {
    return params.errorMessage;
  }
  if (params.errorCode !== null) {
    return getCloudBackupErrorMessage(params.errorCode);
  }
  return null;
}
