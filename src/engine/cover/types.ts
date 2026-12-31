import type { CoverCropMode, VolumeRecord } from "../../storage/types";
import type { ZipCompressionMethod } from "../types";

export interface EncodeCoverWebpOptions {
  readonly maxLongEdgePx?: number;
  readonly webpQuality?: number;
  readonly expectedUncompressedSize?: number;
  readonly cropMode?: CoverCropMode;
}

export interface EncodeCoverWebpResult {
  readonly blob: Blob;
  readonly width: number;
  readonly height: number;
}

export interface CoverResizeWorkerApi {
  encodeCoverWebp(
    compressedData: Uint8Array,
    compressionMethod: ZipCompressionMethod,
    options?: EncodeCoverWebpOptions,
  ): Promise<EncodeCoverWebpResult>;
}

export interface CoverWorkerClientHandle {
  readonly api: CoverResizeWorkerApi;
  readonly isBroken: () => boolean;
  readonly dispose: () => void;
}

export type CoverExtractionPauseReason =
  | "reader"
  | "drive-sync"
  | "unauthenticated"
  | "storage-maintenance"
  | "cover-restore"
  | "test-harness";

export type CoverViewportScreenKey = "bookshelf" | "series-detail";

export type CoverExtractionPhase = "idle" | "running" | "paused" | "backoff";

export interface CoverExtractionProgressSnapshot {
  readonly phase: CoverExtractionPhase;
  /** 有効ルート配下・非ゴミ箱の全対象巻数（ready + pending + error） */
  readonly totalCount: number;
  readonly readyCount: number;
  readonly pendingCount: number;
  readonly errorCount: number;
  readonly activeVolumeId: string | null;
  readonly pauseReasons: readonly CoverExtractionPauseReason[];
}

export interface CoverExtractionVolumeUpdateEvent {
  readonly volumeId: string;
  readonly seriesId: string;
  readonly coverStatus: "pending" | "ready" | "error";
  readonly coverBlob: Blob | null;
  readonly coverUpdatedAt: number | null;
}

export interface CoverExtractionScheduler {
  /** DB の現在状態からキュー対象と集計値を同期し、稼働条件を満たせばワーカーを起動する */
  syncQueue(): Promise<void>;
  /** 画面ごとの可視 pending 巻集合を更新し、viewport-high 昇格／background-low 降格を即時反映する */
  setViewportVolumeIds(
    screen: CoverViewportScreenKey,
    volumeIds: ReadonlySet<string>,
  ): void;
  /** 指定理由で即座に一時停止し、進行中の全並列 Range 通信・待機タイマーを同期 abort する */
  pause(reason: CoverExtractionPauseReason): void;
  /** 指定理由の一時停止を解除し、全停止理由が解消かつキュー残があれば再開する */
  resume(reason: CoverExtractionPauseReason): void;
  /** 有効ルート配下の error 巻（seriesId 指定時は当該シリーズのみ）を pending に戻して再キュー投入する */
  retryFailedCovers(options?: { readonly seriesId?: string }): Promise<number>;
  /** 指定シリーズの有効巻を全件 pending に戻し（updatedAt 非変更）、進行中旧ジョブを中断して再キュー投入する（#224） */
  reextractSeriesCovers(seriesId: string): Promise<number>;
  /** 表紙設定変更後に pending 化された巻群の進行中旧設定ジョブを中断し、pending イベント配信＋再キュー投入する（#224） */
  notifyVolumesPending(volumes: readonly VolumeRecord[]): Promise<void>;
  /** クラウド表紙パック段階復元で ready 確定した巻群を待機キューから除外し、readyCount/pendingCount 更新と単一購読経路への volumeUpdated 配信を即時反映する（#324） */
  notifyVolumesRestored(
    events: readonly CoverExtractionVolumeUpdateEvent[],
  ): void;
  getSnapshot(): CoverExtractionProgressSnapshot;
  subscribeProgress(
    listener: (snapshot: CoverExtractionProgressSnapshot) => void,
  ): () => void;
  subscribeVolumeUpdated(
    listener: (event: CoverExtractionVolumeUpdateEvent) => void,
  ): () => void;
  /** テスト環境リセット用：進行中処理を全中断し内部状態・集計値を初期化する */
  resetForTest(): Promise<void>;
  dispose(): void;
}
