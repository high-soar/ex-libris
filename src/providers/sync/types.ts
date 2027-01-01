import type {
  BookmarkRecord,
  CollectionRecord,
  CoverCropMode,
  DriveSyncRootRecord,
  ReadingProgressRecord,
  SeriesCollectionRecord,
  SeriesRecord,
} from "../../storage/types";
import type {
  CloudCoverFileMetadata,
  ListCoverFilesOptions,
  UploadCoverFileInput,
} from "./coverPackTypes";

export const BACKUP_FORMAT_ID = "ex-libris-backup" as const;
export const BACKUP_SCHEMA_VERSION = 1 as const;
export const BACKUP_AUTO_KEEP_COUNT = 3;
export const BACKUP_MANUAL_KEEP_COUNT = 2;
export const BACKUP_AUTO_ROTATION_SHRINK_RATIO = 0.5;
export const BACKUP_AUTO_DEBOUNCE_MS = 5_000;
export const BACKUP_AUTO_MIN_INTERVAL_MS = 15 * 60 * 1_000;
export const BACKUP_MAX_COMPRESSED_BYTES = 20_971_520;
export const BACKUP_MAX_DECOMPRESSED_BYTES = 52_428_800;
export const BACKUP_MIME_TYPE = "application/gzip" as const;
export const BACKUP_APP_PROPERTY_TYPE = "backup" as const;

export type CloudBackupKind = "auto" | "manual";

export type CloudBackupErrorCode =
  | "UNAUTHORIZED"
  | "SCOPE_REQUIRED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "RATE_LIMITED"
  | "NETWORK_ERROR"
  | "PAYLOAD_INVALID"
  | "UNSUPPORTED_SCHEMA"
  | "EMPTY_DB_SKIPPED"
  | "STORAGE_UNHEALTHY"
  | "AUTH_CANCELLED"
  | "RESTORE_FAILED";

/** payload.data 各配列の実格納件数（Tombstone 込み・appProperties と 1 対 1 一致） */
export interface CloudBackupCounts {
  readonly roots: number;
  readonly series: number;
  readonly volumes: number;
  readonly progress: number;
  readonly collections: number;
  readonly seriesCollections: number;
  readonly bookmarks: number;
}

export interface RecordBackupSuccessInput {
  readonly lastSuccessAt: number;
  readonly lastSuccessKind: CloudBackupKind;
  readonly lastSuccessByteSize: number;
  readonly lastSuccessContentHash: string;
  readonly lastSuccessCounts: CloudBackupCounts;
}

export interface CloudBackupVolumeRecord {
  readonly id: string;
  readonly seriesId: string;
  readonly volumeNumber: number | null;
  readonly volumeLabel: string;
  readonly rawFileName: string;
  readonly driveFileId: string;
  readonly parentFolderId: string | null;
  readonly rootFolderId: string;
  readonly fileSize: number;
  readonly md5Checksum: string | null;
  readonly driveModifiedTime: number;
  readonly coverCropMode: CoverCropMode;
  readonly coverPageIndex: number;
  readonly isTrashed: 0 | 1;
  readonly addedAt: number;
  readonly updatedAt: number;
}

export interface CloudBackupDataV1 {
  readonly driveSyncRoots: readonly DriveSyncRootRecord[];
  readonly series: readonly SeriesRecord[];
  readonly volumes: readonly CloudBackupVolumeRecord[];
  readonly readingProgress: readonly ReadingProgressRecord[];
  readonly collections: readonly CollectionRecord[];
  readonly seriesCollections: readonly SeriesCollectionRecord[];
  readonly bookmarks: readonly BookmarkRecord[];
  readonly defaultReaderSettingsJson: string | null;
}

export interface CloudBackupPayloadV1 {
  readonly format: typeof BACKUP_FORMAT_ID;
  readonly schemaVersion: typeof BACKUP_SCHEMA_VERSION;
  readonly appVersion: string;
  readonly kind: CloudBackupKind;
  readonly createdAt: number;
  readonly includesSecretWings: boolean;
  readonly contentHash: string;
  readonly data: CloudBackupDataV1;
}

export interface CloudBackupMetadata {
  readonly fileId: string;
  readonly name: string;
  readonly kind: CloudBackupKind;
  readonly schemaVersion: number;
  readonly appVersion: string;
  readonly createdAt: number;
  readonly byteSize: number;
  readonly contentHash: string;
  readonly counts: CloudBackupCounts;
}

export interface UploadBackupInput {
  readonly fileName: string;
  readonly gzipBytes: Uint8Array;
  readonly kind: CloudBackupKind;
  readonly schemaVersion: typeof BACKUP_SCHEMA_VERSION;
  readonly appVersion: string;
  readonly createdAt: number;
  readonly contentHash: string;
  readonly counts: CloudBackupCounts;
}

export interface CloudBackupRestoreResult {
  readonly counts: CloudBackupCounts;
  readonly schemaVersion: typeof BACKUP_SCHEMA_VERSION;
  readonly appVersion: string;
  readonly kind: CloudBackupKind;
  readonly createdAt: number;
  readonly byteSize: number;
  readonly contentHash: string;
  readonly durationMs: number;
}

export interface DriveAppDataClient {
  listBackups(signal?: AbortSignal): Promise<readonly CloudBackupMetadata[]>;
  uploadBackup(
    input: UploadBackupInput,
    signal?: AbortSignal,
  ): Promise<CloudBackupMetadata>;
  downloadBackup(fileId: string, signal?: AbortSignal): Promise<Uint8Array>;
  deleteBackup(fileId: string, signal?: AbortSignal): Promise<void>;
  /** 表紙差分パック・マニフェスト一覧取得（#324） */
  listCoverFiles(
    options?: ListCoverFilesOptions,
    signal?: AbortSignal,
  ): Promise<readonly CloudCoverFileMetadata[]>;
  /** 表紙マニフェスト（gzip JSON）または ELCP v1 バイナリパックのアップロード（#324） */
  uploadCoverFile(
    input: UploadCoverFileInput,
    signal?: AbortSignal,
  ): Promise<CloudCoverFileMetadata>;
  /** 表紙マニフェスト／パックの逐次上限ガード付きバイナリ取得（#324） */
  downloadCoverFile(
    fileId: string,
    options: { readonly maxBytes: number },
    signal?: AbortSignal,
  ): Promise<Uint8Array>;
  /** 表紙マニフェスト／パックの削除（404 冪等成功、#324） */
  deleteCoverFile(fileId: string, signal?: AbortSignal): Promise<void>;
}

export type CloudBackupPauseReason =
  | "reader"
  | "drive-sync"
  | "storage-maintenance"
  | "unauthenticated"
  | "missing-scope"
  | "test-harness";

export type CloudBackupAutoTrigger =
  "drive-sync-completed" | "reader-exit" | "data-changed" | "app-resume";

export type CloudBackupUiPhase = "idle" | "running" | "completed" | "error";

export interface CloudBackupProgressSnapshot {
  readonly phase: CloudBackupUiPhase;
  readonly activeKind: CloudBackupKind | null;
  readonly pauseReasons: readonly CloudBackupPauseReason[];
  readonly lastSuccessAt: number | null;
  readonly lastSuccessKind: CloudBackupKind | null;
  readonly lastSuccessByteSize: number | null;
  readonly lastSuccessCounts: CloudBackupCounts | null;
  readonly errorCode: CloudBackupErrorCode | null;
  readonly errorMessage: string | null;
}

export interface CloudBackupRunResult {
  readonly status:
    | "uploaded"
    | "skipped-unchanged"
    | "skipped-disabled"
    | "skipped-paused"
    | "skipped-empty-db"
    | "skipped-unhealthy"
    | "aborted"
    | "error";
  readonly metadata?: CloudBackupMetadata;
  readonly errorCode?: CloudBackupErrorCode;
}

export interface CloudBackupScheduler {
  getSnapshot(): CloudBackupProgressSnapshot;
  subscribeProgress(
    listener: (snapshot: CloudBackupProgressSnapshot) => void,
  ): () => void;
  pause(reason: CloudBackupPauseReason): void;
  resume(reason: CloudBackupPauseReason): void;
  requestAutoBackup(trigger: CloudBackupAutoTrigger): void;
  /** requestAutoBackup("data-changed") の糖衣メソッド */
  notifyDataChanged(): void;
  runManualBackup(): Promise<CloudBackupRunResult>;
  dispose(): void;
  resetForTest(): Promise<void>;
  /** 進行中の自動/手動バックアップジョブの完了・中断収束を待機する（#301 復元前排他用） */
  waitForIdle(): Promise<void>;
  /** 復元成功時に重複自動バックアップ抑止ベースラインを永続化・保留タイマー/ダーティフラグをクリアする（#301） */
  applyRestoredBaseline(input: RecordBackupSuccessInput): Promise<void>;
  /** サインアウト・アカウント切替・Drive 0 件確認時に前回成功ベースラインをクリアする（R1-03）。onlyIfIdle: true 時は進行中ジョブがあれば何もしない */
  clearLastSuccess(options?: { readonly onlyIfIdle?: boolean }): Promise<void>;
}
