import type { CoverViewportScreenKey } from "../../engine/cover/types";
import type { CoverCropMode } from "../../storage/types";
import type { CloudBackupErrorCode } from "./types";

export const COVER_PACK_MAGIC = "ELCP" as const;
export const COVER_PACK_FORMAT_VERSION = 1 as const;
export const COVER_PACK_FORMAT_ID = "ex-libris-cover-pack" as const;
export const COVER_MANIFEST_FORMAT_ID = "ex-libris-cover-manifest" as const;
export const COVER_MANIFEST_SCHEMA_VERSION = 1 as const;
export const COVER_PACK_APP_PROPERTY_TYPE = "cover-pack" as const;
export const COVER_MANIFEST_APP_PROPERTY_TYPE = "cover-manifest" as const;

export const COVER_PACK_TARGET_MAX_BYTES = 4_194_304;
export const COVER_PACK_HARD_MAX_BYTES = 5_242_880;
export const COVER_PACK_MAX_SINGLE_ENTRY_BYTES = 2_097_152;
export const COVER_PACK_MAX_HEADER_BYTES = 1_048_576;
export const COVER_PACK_MAX_ENTRIES_PER_PACK = 2_000;
export const COVER_PACK_MIME_TYPE = "application/octet-stream" as const;
export const COVER_MANIFEST_MIME_TYPE = "application/gzip" as const;

export const COVER_PACK_COMPACT_LIVE_RATIO = 0.5;
export const COVER_PACK_TINY_MAX_BYTES = 524_288;
export const COVER_PACK_TINY_COALESCE_MIN_COUNT = 3;
export const COVER_PACK_COMPACT_MAX_PER_RUN = 2;

export const COVER_BACKUP_BATCH_MIN_COUNT = 100;
export const COVER_BACKUP_BATCH_COALESCE_MS = 2_000;
export const COVER_BACKUP_REMAINDER_DEBOUNCE_MS = 10_000;
export const COVER_BACKUP_MIN_INTERVAL_MS = 15 * 60 * 1_000;

/** 不透明バケット識別子（b0: 通常館、b1: シークレット館） */
export type CoverBackupBucket = "b0" | "b1";

/** 表紙パック優先ティア（rep: シリーズ代表巻、other: 残り収録巻） */
export type CoverPackTier = "rep" | "other";

/** appDataFolder 上の表紙ファイル種別（appProperties.exLibrisType） */
export type CoverFileAppPropertyType = "cover-manifest" | "cover-pack";

/** UUID 非依存の coverKey 算出入力 */
export interface CoverKeySource {
  readonly driveFileId: string;
  readonly md5Checksum: string | null;
  readonly fileSize: number;
  readonly coverCropMode: CoverCropMode;
  readonly coverPageIndex: number;
}

/** ELCP v1 ヘッダ内エントリ定義 */
export interface CoverPackHeaderEntryV1 {
  readonly coverKey: string;
  readonly byteOffset: number;
  readonly byteLength: number;
  readonly sha256: string;
}

/** ELCP v1 バイナリパックヘッダ JSON */
export interface CoverPackHeaderV1 {
  readonly format: "ex-libris-cover-pack";
  readonly schemaVersion: 1;
  readonly packId: string;
  readonly tier: CoverPackTier;
  readonly createdAt: number;
  readonly entries: readonly CoverPackHeaderEntryV1[];
}

/** ELCP v1 梱包入力エントリ */
export interface CoverPackInputEntry {
  readonly coverKey: string;
  readonly bytes: Uint8Array;
}

/** 単一 ELCP v1 パック構築入力 */
export interface BuildCoverPackInput {
  readonly packId: string;
  readonly tier: CoverPackTier;
  readonly createdAt: number;
  readonly entries: readonly CoverPackInputEntry[];
  readonly maxPackBytes?: number;
  readonly maxHeaderBytes?: number;
}

/** 梱包結果エントリメタ情報 */
export interface BuiltCoverPackEntryMeta {
  readonly coverKey: string;
  readonly byteSize: number;
  readonly sha256: string;
}

/** 単一 ELCP v1 パック構築結果 */
export interface BuiltCoverPack {
  readonly packId: string;
  readonly tier: CoverPackTier;
  readonly createdAt: number;
  readonly bytes: Uint8Array;
  readonly byteSize: number;
  readonly sha256: string;
  readonly header: CoverPackHeaderV1;
  readonly entries: readonly BuiltCoverPackEntryMeta[];
  readonly skippedCount: number;
}

/** 複数エントリの目標サイズ分割パック構築入力 */
export interface PackCoverEntriesInput {
  readonly tier: CoverPackTier;
  readonly createdAt: number;
  readonly entries: readonly CoverPackInputEntry[];
  readonly targetMaxBytes?: number;
  readonly hardMaxBytes?: number;
  readonly maxEntriesPerPack?: number;
  readonly maxHeaderBytes?: number;
  readonly packIdGenerator?: (packIndex: number) => string;
}

/** 複数パック分割構築結果 */
export interface PackCoverEntriesResult {
  readonly packs: readonly BuiltCoverPack[];
  readonly skippedCount: number;
}

/** Blob 展開前の軽量バッチ選択候補 */
export interface SelectCoverPackBatchCandidate {
  readonly coverKey: string;
  readonly byteSize: number;
}

/** 軽量バッチ選択オプション */
export interface SelectCoverPackBatchOptions {
  readonly tier?: CoverPackTier;
  readonly targetMaxBytes?: number;
  readonly maxSingleEntryBytes?: number;
  readonly maxEntriesPerPack?: number;
  readonly maxHeaderBytes?: number;
}

/** 軽量バッチ選択結果 */
export interface SelectCoverPackBatchResult<
  T extends SelectCoverPackBatchCandidate,
> {
  readonly selected: readonly T[];
  readonly remaining: readonly T[];
  readonly skippedInvalidCount: number;
  readonly estimatedPackBytes: number;
}

/** ELCP v1 構造検証済みパース結果 */
export interface ParsedCoverPack {
  readonly header: CoverPackHeaderV1;
  readonly payloadOffset: number;
  readonly bytes: Uint8Array;
}

/** エントリ単位 SHA-256 検証済み展開エントリ */
export interface ExtractedCoverPackEntry {
  readonly coverKey: string;
  readonly bytes: Uint8Array;
  readonly byteSize: number;
  readonly sha256: string;
}

/** パック展開結果（破損エントリ個別スキップ件数付き） */
export interface ExtractCoverPackResult {
  readonly header: CoverPackHeaderV1;
  readonly entries: readonly ExtractedCoverPackEntry[];
  readonly skippedCorruptCount: number;
}

/** マニフェスト内パック参照レコード */
export interface CoverManifestPackRecord {
  readonly packId: string;
  readonly fileId: string;
  readonly tier: CoverPackTier;
  readonly byteSize: number;
  readonly totalEntryCount: number;
  readonly sha256: string;
  readonly createdAt: number;
}

/** マニフェスト内表紙エントリ参照レコード */
export interface CoverManifestEntryRecord {
  readonly coverKey: string;
  readonly packId: string;
  readonly byteSize: number;
  readonly sha256: string;
}

/** 表紙マニフェストペイロード（schemaVersion: 1） */
export interface CoverManifestPayloadV1 {
  readonly format: "ex-libris-cover-manifest";
  readonly schemaVersion: 1;
  readonly bucket: CoverBackupBucket;
  readonly updatedAt: number;
  readonly packs: readonly CoverManifestPackRecord[];
  readonly entries: readonly CoverManifestEntryRecord[];
}

/** gzip 圧縮済みマニフェスト出力 */
export interface EncodedCoverManifest {
  readonly fileName: string;
  readonly gzipBytes: Uint8Array;
  readonly contentHash: string;
  readonly packCount: number;
  readonly entryCount: number;
  readonly totalPackBytes: number;
  readonly manifest: CoverManifestPayloadV1;
}

/** appDataFolder 表紙ファイル一覧フィルタ */
export interface ListCoverFilesOptions {
  readonly type?: CoverFileAppPropertyType;
  readonly bucket?: CoverBackupBucket;
}

/** appDataFolder 表紙マニフェストメタデータ */
export interface CloudCoverManifestFileMetadata {
  readonly type: "cover-manifest";
  readonly fileId: string;
  readonly name: string;
  readonly schemaVersion: number;
  readonly bucket: CoverBackupBucket;
  readonly updatedAt: number;
  readonly byteSize: number;
  readonly entryCount: number;
  readonly packCount: number;
  readonly totalPackBytes: number;
  readonly contentHash: string;
}

/** appDataFolder 表紙パックメタデータ */
export interface CloudCoverPackFileMetadata {
  readonly type: "cover-pack";
  readonly fileId: string;
  readonly name: string;
  readonly schemaVersion: number;
  readonly bucket: CoverBackupBucket;
  readonly tier: CoverPackTier;
  readonly packId: string;
  readonly createdAt: number;
  readonly byteSize: number;
  readonly entryCount: number;
  readonly sha256: string;
}

/** appDataFolder 表紙ファイルメタデータ統合型 */
export type CloudCoverFileMetadata =
  CloudCoverManifestFileMetadata | CloudCoverPackFileMetadata;

/** 表紙マニフェストアップロード入力 */
export interface UploadCoverManifestFileInput {
  readonly type: "cover-manifest";
  readonly fileName: string;
  readonly bytes: Uint8Array;
  readonly schemaVersion: 1;
  readonly bucket: CoverBackupBucket;
  readonly updatedAt: number;
  readonly entryCount: number;
  readonly packCount: number;
  readonly totalPackBytes: number;
  readonly contentHash: string;
}

/** 表紙パックアップロード入力 */
export interface UploadCoverPackFileInput {
  readonly type: "cover-pack";
  readonly fileName: string;
  readonly bytes: Uint8Array;
  readonly schemaVersion: 1;
  readonly bucket: CoverBackupBucket;
  readonly tier: CoverPackTier;
  readonly packId: string;
  readonly createdAt: number;
  readonly entryCount: number;
  readonly sha256: string;
}

/** appDataFolder 表紙ファイルアップロード入力統合型 */
export type UploadCoverFileInput =
  UploadCoverManifestFileInput | UploadCoverPackFileInput;

/** Stage 2 再パック理由 */
export type CoverPackCompactionReason = "degraded" | "tiny-coalesce";

/** Stage 2 再パック実行計画タスク */
export interface CoverPackCompactionTask {
  readonly reason: CoverPackCompactionReason;
  readonly bucket: CoverBackupBucket;
  readonly tier: CoverPackTier;
  readonly sourcePacks: readonly CoverManifestPackRecord[];
  readonly liveEntries: readonly CoverManifestEntryRecord[];
}

/** 2 段階自動 GC プランナー入力 */
export interface PlanCoverBackupGcInput {
  readonly manifest: CoverManifestPayloadV1;
  readonly activeCoverKeys: ReadonlySet<string>;
  readonly remotePackFiles?: readonly CloudCoverPackFileMetadata[];
  readonly compactLiveRatio?: number;
  readonly tinyPackMaxBytes?: number;
  readonly tinyCoalesceMinCount?: number;
  readonly maxCompactPacksPerRun?: number;
  readonly targetPackMaxBytes?: number;
}

/** 2 段階自動 GC プランナー出力 */
export interface CoverBackupGcPlan {
  readonly bucket: CoverBackupBucket;
  readonly survivingEntries: readonly CoverManifestEntryRecord[];
  readonly survivingPacks: readonly CoverManifestPackRecord[];
  readonly prunedEntryCount: number;
  readonly needsManifestUpdate: boolean;
  readonly stage1DeadPacks: readonly CoverManifestPackRecord[];
  readonly orphanRemotePackFileIds: readonly string[];
  readonly stage1DeletePackFileIds: readonly string[];
  readonly stage2CompactionTasks: readonly CoverPackCompactionTask[];
}

/** 表紙バックアップ成功記録入力 */
export interface RecordCoverBackupSuccessInput {
  readonly lastCoverBackupAt: number;
  readonly lastCoverBackupCount: number;
  readonly lastCoverBackupBytes: number;
}

/** CoverBackupScheduler 一時停止理由（7 種） */
export type CoverBackupPauseReason =
  | "reader"
  | "drive-sync"
  | "storage-maintenance"
  | "unauthenticated"
  | "missing-scope"
  | "offline"
  | "test-harness";

/** CoverBackupScheduler 稼働フェーズ */
export type CoverBackupPhase =
  "idle" | "uploading" | "restoring" | "deleting" | "paused" | "error";

/** 表紙バックアップ＆段階復元進捗スナップショット */
export interface CoverBackupProgressSnapshot {
  readonly phase: CoverBackupPhase;
  readonly mode: "auto" | "manual" | null;
  readonly pauseReasons: readonly CoverBackupPauseReason[];
  readonly processedCount: number;
  readonly totalCount: number;
  readonly syncedCoverCount: number;
  readonly syncedTotalBytes: number;
  readonly lastSuccessAt: number | null;
  readonly pendingRestore: boolean;
  readonly errorCode: CloudBackupErrorCode | null;
  readonly errorMessage: string | null;
}

/** CoverBackupScheduler 公開インターフェース */
export interface CoverBackupScheduler {
  getSnapshot(): CoverBackupProgressSnapshot;
  subscribeProgress(
    listener: (snapshot: CoverBackupProgressSnapshot) => void,
  ): () => void;
  pause(reason: CoverBackupPauseReason): void;
  resume(reason: CoverBackupPauseReason): void;
  /** SCR-01 / SCR-02 の可視巻集合を同期し、段階復元中のパック取得順を動的優先化する */
  setViewportVolumeIds(
    screen: CoverViewportScreenKey,
    volumeIds: ReadonlySet<string>,
  ): void;
  /** 表紙抽出完了・表紙設定変更・ルート変更・設定トグル切替時の自動増分評価要求 */
  notifyCoversChanged(): void;
  /** SCR-04 手動表紙バックアップ開始（非ブロッキング：裏で継続実行、進行中自動ジョブは安全切替） */
  startManualUpload(): void;
  /** メタ復元直後の表紙段階復元を予約・開始する（pendingCoverRestoreJson 永続化 ＋ cover-restore 一時停止設定） */
  schedulePostMetaRestore(options: {
    readonly includeSecretBucket: boolean;
  }): Promise<void>;
  /** SCR-04 手動表紙復元開始（非ブロッキング：裏で継続実行） */
  startManualRestore(): void;
  /** 進行中の表紙アップロードまたは表紙段階復元を中止/スキップする（復元スキップ時は pendingCoverRestore 解除＆通常抽出へ切替） */
  cancelActiveOperation(): Promise<void>;
  /** キャッシュクリア等で未完了表紙復元状態（DB マーカー・オンメモリ状態・cover-restore ポーズ・スナップショット）を原子的に消去する（hasPendingAutoUpload・クラウドパック非汚染） */
  clearPendingRestore(): Promise<void>;
  /** クラウド上の全表紙マニフェスト＆パック（b0/b1双方）を削除し、必要に応じ自動アップロードを OFF にする（確認モーダル確定時・isBackBlocked=true） */
  deleteAllCloudCovers(options: {
    readonly disableAutoUpload: boolean;
  }): Promise<{ readonly deletedFiles: number }>;
  /** 起動時・認証解決後の初期化（pendingCoverRestore 検知による自動レジューム含む） */
  hydrateAndResume(): Promise<void>;
  /** 進行中ジョブの収束待機（メタ復元・キャッシュクリア・削除前排他用） */
  waitForIdle(): Promise<void>;
  /** サインアウト・アカウント切替時のローカル表紙マニフェストキャッシュ・未完了復元マーカー・前回サマリ一括クリア */
  clearLocalStateForAccountChange(): Promise<void>;
  resetForTest(): Promise<void>;
  dispose(): void;
}
