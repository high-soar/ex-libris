---
type: spec-engine
title: "2段優先度・表紙 WebP 自動抽出スケジューラ ＆ 閲覧優先プリエンプション仕様書"
description: "専用単一 cover.worker（見開きカバー半裁クロップ＋長辺350px WebP縮小・即時 bitmap.close()）、CoverExtractionSchedulerCore（Drive Range 並列3・開始間隔最大6冊/秒・viewport-high 即時優先・429/403 動的減速＆段階クールダウン［pending維持］・cover-restore 調停・作品単位一括再抽出）、zipIndexCache 0RTT共有・自己修復、およびSCR-03/Drive同期プリエンプションの正本"
status: "Approved"
updated: "2027-01-01"
tags:
  [
    engine,
    cover,
    webp,
    scheduler,
    concurrency,
    preemption,
    rate-limit,
    backoff,
    intersection-observer,
    web-worker,
    google-drive,
  ]
related_specs:
  - docs/index.md
  - docs/specs/requirements.md
  - docs/specs/architecture.md
  - docs/specs/db-schema.md
  - docs/specs/screen-transitions.md
  - docs/specs/engine/zip-streaming.md
  - docs/specs/features/bookshelf.md
  - docs/specs/features/series-detail.md
  - docs/specs/features/reader.md
  - docs/specs/features/settings.md
  - docs/specs/providers/google-drive.md
  - docs/specs/providers/cloud-backup.md
  - docs/guidelines/testing.md
related_tests:
  - src/App.test.tsx
  - src/app/ServiceProvider.test.tsx
  - src/app/coverWorkerClient.test.ts
  - src/engine/constants.test.ts
  - src/engine/cover/CoverExtractionSchedulerCore.test.ts
  - src/engine/cover/CoverResizeWorkerCore.test.ts
  - src/engine/cover/MockCoverArchiveRangeReader.test.ts
  - src/engine/io/GoogleDriveRangeReader.test.ts
  - src/engine/workers/comlinkErrorHandler.test.ts
  - src/engine/zip/decompressSlice.test.ts
  - src/engine/zip/errors.test.ts
  - src/engine/zip/zipParser.test.ts
  - src/shared/bookshelf/seriesOrdering.test.ts
  - src/shared/sync/coverExtractionStateStore.test.ts
  - src/shared/ui/CoverThumbnail.test.tsx
  - src/shared/ui/useViewportVolumeObserver.test.ts
  - src/storage/repositories/volumesRepository.test.ts
  - src/storage/repositories/zipIndexCacheRepository.test.ts
  - test/it/cover-extraction.spec.ts
  - test/it/library-kinetic-bookcase.spec.ts
  - test/it/library-virtual-shelf-warp.spec.ts
  - test/it/storage-protection-diagnostics.spec.ts
  - test/it/cover-pack-backup.spec.ts
---

# 2段優先度・表紙 WebP 自動抽出スケジューラ ＆ 閲覧優先プリエンプション仕様書

本ドキュメントは、ExLibris の **Layer 2（Engine Worker Layer）** および **Layer 4（UI / DI 連携境界）** に属する表紙サムネイル WebP 自動抽出パイプライン（`src/engine/cover/`）、2 段優先度・並列取得スケジューラ（`CoverExtractionSchedulerCore`）、`429` / `403` 動的減速・段階クールダウン、`appDataFolder` 表紙パック復元（`"cover-restore"`）との調停、およびリーダー閲覧最優先プリエンプション（`NFR-04`）の正本（Single Source of Truth）です。

---

## 1. 設計原則とスレッド分離アーキテクチャ

1. **リーダー専用 Worker プールとの完全分離（60fps スクロール保護 ＆ 即時中断）**:
   - `SCR-03`（`ReaderPage`）が閲覧セッション単位で生成・破棄する `coordinator.worker.ts` ＋ `DecodeWorkerPool`（2 Worker）とは完全に分離し、表紙抽出専用の軽量単一 Worker（`src/engine/cover/cover.worker.ts` ＆ `CoverResizeWorkerCore.ts`）を設ける。
   - スケジューラ状態機械・キュー優先度制御・並列 `AbortController` 管理・`GoogleDriveRangeReader` による HTTP `Range` 取得・`zipIndexCache` / `volumes` の IndexedDB 読み書きは Main Thread 側の純粋クラス（`CoverExtractionSchedulerCore.ts`）に配置する。これにより、`SCR-03` 遷移瞬間（`pause("reader")`）に Worker 間 IPC 遅延ゼロで進行中の全並列 `fetch` の `AbortController.abort()` を同期発火できる。
   - CPU / メモリ負荷の高い圧縮ストリーム伸長（Deflate）、高解像度スキャン画像（3000×4200px 級）の `createImageBitmap` デコード、`OffscreenCanvas` による長辺上限 350px への縮小描画、および WebP エンコード（`convertToBlob`）はすべて **単一の `cover.worker.ts`（Main Thread 側エンコード直列キュー付き）** 内で実行し、描画直後に Worker 内で即座に `bitmap.close()` することで Main Thread の 60fps スクロールと VRAM 予算（同時デコード最大 1 枚）を保護する。
2. **LWW タイムスタンプ（`updatedAt`）の厳格保護（[db-schema.md §1 原則 4](../db-schema.md#1-データベース設計-5-原則)）**:
   - 表紙抽出の成功（`coverStatus = "ready"`, `coverBlob`, `coverUpdatedAt`）・失敗（`coverStatus = "error"`, `coverBlob = null`, `coverUpdatedAt`）・エラー再試行リセット（`coverStatus = "pending"`, `coverBlob = null`, `coverUpdatedAt = null`）・表紙パック復元反映のいずれにおいても、**`volumes.updatedAt` および `series.updatedAt` は一切変更しない**。
3. **ZIP 目次キャッシュ（`zipIndexCache`）の双方向活用と 1 回限り自己修復**:
   - 識別キー `gdrive:${driveFileId}:${md5Checksum ?? fileSize}` で既存の `ZipIndexCacheRepository`（最大 500 件 LRU）を参照し、ヒット時は EOCD / Central Directory 取得を 0 RTT でスキップする。未取得時は `parseZipDirectory` で解析した `entries` を `zipIndexCache` へも還元保存し、直後にユーザーがその巻を `SCR-03` で開いた際の 0 RTT オープン（`fromIndexCache: true`, `NFR-01` `< 0.5s`）を実現する。

---

## 2. モジュール構成と責務境界（4層・純粋テスト規約）

| モジュールパス                                     |  レイヤー  | 責務                                                                                                                                                                                                                                                                                                                                              |
| :------------------------------------------------- | :--------: | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `src/engine/constants.ts`                          |  共通定数  | 表紙抽出関連定数（`COVER_BG_MAX_PER_SECOND`, `COVER_BG_MAX_CONCURRENCY`, `COVER_MAX_LONG_EDGE_PX`, `COVER_WEBP_QUALITY`, `COVER_AUTO_SPREAD_ASPECT_RATIO`, `COVER_RATE_LIMIT_MAX_RETRIES`, `COVER_RATE_LIMIT_BASE_BACKOFF_MS`, `COVER_RATE_LIMIT_COOLDOWN_MS`, `COVER_RATE_LIMIT_RECOVERY_SUCCESSES`）を `ENGINE_BUDGETS` で一元管理              |
| `src/engine/zip/decompressSlice.ts`                |  Layer 2   | Store (`0`) / Deflate (`8`: `DecompressionStream("deflate-raw")` ＋ `fflate.Inflate` ストリーミングフォールバック) 伸長純関数および伸長サイズ上限ガード（`DecodeWorkerCore` / `CoverResizeWorkerCore` 共用）                                                                                                                                      |
| `src/engine/cover/types.ts`                        |  Layer 2   | `CoverResizeWorkerApi`, `CoverWorkerClientHandle`, `CoverExtractionPauseReason`, `CoverExtractionPhase`, `CoverExtractionProgressSnapshot`, `CoverExtractionVolumeUpdateEvent`, `CoverExtractionScheduler` 等の純粋型定義                                                                                                                         |
| `src/engine/cover/CoverResizeWorkerCore.ts`        |  Layer 2   | Worker グローバル非依存の伸長（`expectedUncompressedSize` 上限ガード付き）・`createImageBitmap`・`OffscreenCanvas` 長辺上限 350px 縮小・WebP `Blob` 変換・`finally` 即時 `bitmap.close()` 実装                                                                                                                                                    |
| `src/engine/cover/cover.worker.ts`                 |  Layer 2   | `registerZipArchiveErrorTransferHandler()` 登録、`CoverResizeWorkerCore` 初期化、および `Comlink.expose` のみの薄いブートストラップ（条件分岐ゼロ）                                                                                                                                                                                               |
| `src/engine/cover/CoverExtractionSchedulerCore.ts` |  Layer 2   | 2 段優先度キュー（`viewport-high` / `background-low`）、Drive Range 最大 3 並列パイプライン＆1 Worker 直列エンコード、開始間隔最大 6 冊/秒制御、理由別 `pause`/`resume`（`"cover-restore"` 含む）、`429`/`403` 動的減速（並列 `3→1`）＆段階クールダウン（`pending` 維持）、`zipIndexCache` 自己修復、`notifyVolumesRestored`・DB 保存連携状態機械 |
| `src/engine/cover/MockCoverArchiveRangeReader.ts`  |  Layer 2   | 通常 Web プレビュー（非ネイティブ・非 WebDriver）で外部通信ゼロ（`NFR-05`）のまま決定論的モック ZIP バイナリを返す表紙抽出用 `ArchiveRangeReader`                                                                                                                                                                                                 |
| `src/shared/bookshelf/seriesOrdering.ts`           | 共有純関数 | シリーズ並び順（`sortSeriesItems`）および代表表紙巻解決（`resolveRepresentativeVolume`）の UI 非依存 SSOT（`CoverExtractionSchedulerCore` と `bookshelfViewModel` の双方から参照）                                                                                                                                                                |
| `src/app/coverWorkerClient.ts`                     |  Layer 4   | `cover.worker.ts` の生成・Comlink ラップ・`prepareDecodeTransfer` 送信バッファ分離・`error`/`messageerror` クラッシュ検知時即時 `DECODE_FAILED` reject・`dispose()` 時保留中/破棄後 RPC 即時 `AbortError` reject                                                                                                                                  |
| `src/shared/sync/coverExtractionStateStore.ts`     |  Layer 4   | `SCR-01` / `SCR-02` / `SCR-04` 横断の表紙抽出進捗スナップショット（`phase`, `totalCount`, `readyCount`, `pendingCount`, `errorCount`, `activeVolumeId`, `pauseReasons`）を保持する Zustand ストア                                                                                                                                                 |
| `src/shared/ui/useViewportVolumeObserver.ts`       |  Layer 4   | `SCR-01` / `SCR-02` の `data-cover-volume-id` 要素を `IntersectionObserver`（`rootMargin: "200px 0px"`、`scanKey` によるレイヤー切替再走査対応）で監視し、`viewport-high` 対象巻 ID 集合をスケジューラへ通知する共通フック                                                                                                                        |

---

## 3. 表紙抽出基準定数と専用 Worker 契約

### 3.1 基準定数（`ENGINE_BUDGETS` 拡張 / `#324` 見直し）

| 定数名                                |          設定値           | 設計根拠・用途                                                                                                              |
| :------------------------------------ | :-----------------------: | :-------------------------------------------------------------------------------------------------------------------------- |
| `COVER_BG_MAX_PER_SECOND`             |            `6`            | `background-low` キューの最大開始レート（開始間隔 `Math.ceil(1000 / 6) = 167ms`、`#324` で `2 → 6` へ引き上げ）             |
| `COVER_BG_MAX_CONCURRENCY`            |            `3`            | Drive HTTP Range 取得パイプラインの最大並列数（`cover.worker.ts` 自体は単一 1 本直列を維持し VRAM 同時 1 枚を保護、`#324`） |
| `COVER_MAX_LONG_EDGE_PX`              |           `350`           | 表紙 WebP の長辺最大ピクセル数（クロップ後の元寸法長辺が 350px 以下の場合は拡大せず元寸法を維持）                           |
| `COVER_WEBP_QUALITY`                  |           `0.8`           | `OffscreenCanvas.convertToBlob({ type: "image/webp", quality })` の品質係数（約 15〜25KB/冊目安）                           |
| `COVER_AUTO_SPREAD_ASPECT_RATIO`      |           `1.2`           | `coverCropMode === "auto"` 時の見開きカバー判定閾値（`width / height >= 1.2` で左半分を自動トリミング）                     |
| `COVER_RATE_LIMIT_MAX_RETRIES`        |            `3`            | 一時通信・`5xx` 障害時の最大自動リトライ回数（初回含め最大 4 回試行後、`pending` 維持のまま一時停止）                       |
| `COVER_RATE_LIMIT_BASE_BACKOFF_MS`    |          `1000`           | 一時通信・`5xx` 障害時の指数バックオフ基準待機時間（`1000ms → 2000ms → 4000ms`）                                            |
| `COVER_RATE_LIMIT_COOLDOWN_MS`        | `[5_000, 15_000, 45_000]` | `429` / `403` Rate Limit 検知時の 3 段階クールダウン待機時間（`5s → 15s → 45s`。3 段階超過後は `pending` 維持で一時待機）   |
| `COVER_RATE_LIMIT_RECOVERY_SUCCESSES` |           `20`            | `429` / `403` 検知で並列 `1` へ減速後、自動的に並列 `3`（`COVER_BG_MAX_CONCURRENCY`）へ復帰するまでに必要な連続成功冊数     |

### 3.2 `CoverResizeWorkerCore` と `coverWorkerClient` 契約

```ts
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
```

1. **`CoverResizeWorkerCore.encodeCoverWebp` 処理手順（見開きカバー半裁クロップ対応 / `v0.5 [3/4]` `#224`）**:
   - `decompressZipSlice(compressedData, compressionMethod, { ...deps, maxUncompressedBytes: computeMaxDecompressedBytes(options?.expectedUncompressedSize) })` で伸長バイト列を取得し（`expectedUncompressedSize + 1KB` マージン、かつ絶対上限 `160 MiB` を超過した場合は Zip Bomb / OOM 防止のため即時切断して `ZipArchiveError("DECODE_FAILED", ...)` を送出）、`new Blob([rawBytes])` から `createImageBitmap(blob)` を実行する（失敗時は `ZipArchiveError("DECODE_FAILED", ...)`）。
   - `bitmap` 取得後は必ず `try { ... } finally { bitmap.close(); }` ブロック内で処理し、後続の検証・クロップ・描画・エンコードのいずれで例外が発生しても **`bitmap.close()` が 100% 実行される** ことを保証する。
   - `bitmap.width <= 0 || bitmap.height <= 0`（または非有限値）の場合は `ZipArchiveError("DECODE_FAILED", ...)` を送出する。
   - **ソース切り出し矩形の算出（`resolveCoverCropRect(sourceWidth, sourceHeight, cropMode = "auto")`）**:
     - `cropMode === "auto"` は `sourceWidth / sourceHeight >= ENGINE_BUDGETS.COVER_AUTO_SPREAD_ASPECT_RATIO`（`1.2`）なら日本の右開きマンガのカバー展開（左=表1・中央=背表紙・右=表4）に合わせて `"left-half"`、`< 1.2` なら `"full"` と解決する。
     - `effectiveMode === "full"` または `sourceWidth <= 1`: `{ sx: 0, sy: 0, sw: sourceWidth, sh: sourceHeight }`
     - `effectiveMode === "left-half"`: `sw = Math.floor(sourceWidth / 2)` → `{ sx: 0, sy: 0, sw, sh: sourceHeight }`
     - `effectiveMode === "right-half"`: `sx = Math.floor(sourceWidth / 2)`, `sw = sourceWidth - sx` → `{ sx, sy: 0, sw, sh: sourceHeight }`
   - 縮小寸法の算出（クロップ後寸法基準・拡大禁止）：
     - `maxLongEdge = options?.maxLongEdgePx ?? ENGINE_BUDGETS.COVER_MAX_LONG_EDGE_PX`
     - `longEdge = Math.max(rect.sw, rect.sh)`
     - `scale = longEdge > maxLongEdge ? maxLongEdge / longEdge : 1`
     - `targetWidth = Math.max(1, Math.round(rect.sw * scale))`
     - `targetHeight = Math.max(1, Math.round(rect.sh * scale))`
   - `createOffscreenCanvas(targetWidth, targetHeight)`（デフォルト `new OffscreenCanvas(w, h)`）から `"2d"` コンテキストを取得し（`null` 時は `DECODE_FAILED`）、`imageSmoothingEnabled = true`, `imageSmoothingQuality = "high"` を設定して 9 引数 **`ctx.drawImage(bitmap, rect.sx, rect.sy, rect.sw, rect.sh, 0, 0, targetWidth, targetHeight)`** を実行する。
   - `await canvas.convertToBlob({ type: "image/webp", quality: options?.webpQuality ?? ENGINE_BUDGETS.COVER_WEBP_QUALITY })` を呼び出し、`blob.size > 0` を検証（0 バイト時は `DECODE_FAILED`）して `{ blob, width: targetWidth, height: targetHeight }` を返却する。
2. **`coverWorkerClient` の転送保護・異常終了自己復旧・破棄時 RPC 決済**:
   - Main Thread から Worker へ `compressedData` を渡す際は、`coordinatorTransfer.prepareDecodeTransfer(compressedData)` を用いて部分 `subarray` の余剰バッファ転送・共有デタッチを防止する。
   - `cover.worker.ts` の `"error"` / `"messageerror"` イベントを購読し、クラッシュ発生時は `diagnosticLogger.error("cover", "Cover Workerが異常終了しました", detail)` を記録して当該セッションを `broken` 化し、保留中・後続 RPC を即時 `ZipArchiveError("DECODE_FAILED", ...)` で reject する。
   - `dispose()` 時は保留中の全 `pendingRejects` を `DOMException(..., "AbortError")` で明示 reject してから `clear()` し、破棄後の新規 RPC 呼び出しも即座に `AbortError` で reject する（`loopPromise` の永久ハングを防止）。
   - `CoverExtractionSchedulerCore` は Worker セッションが `broken` になった場合、古いセッションを `dispose()` して次回タスク実行時に新しい Worker セッションを遅延再生成する（単一の破損画像によるセッション恒久停止を防止する）。

---

## 4. `CoverExtractionSchedulerCore`（2段優先度・並列パイプライン・適応レート制御・プリエンプション状態機械）

### 4.1 インターフェース契約

```ts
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
```

### 4.2 対象抽出・2 段キュー優先順・`IntersectionObserver` 昇格/降格・直列 `syncQueue()` ルール

1. **対象巻の抽出・起動タイミング・直列再同期契約**:
   - `syncQueue()` は以下のタイミングで呼び出す：①`ServiceProvider` 初期認証確認完了・セッション変化時、②手動 Drive 同期（`DriveSyncEngine.sync()`）完了時、③`SCR-04` でのルートフォルダ登録・有効/無効切替・登録解除時、④`retryFailedCovers()` 完了時、⑤端末のオンライン復帰（`AndroidManifest.xml` の `ACCESS_NETWORK_STATE` 権限で有効化された `window` の `online` イベント）およびアプリフォアグラウンド復帰（`document` の `visibilitychange` `visible` かつ `idle`・`pendingCount > 0`・`pauseReasons` 空）時、⑥クラウド表紙パック段階復元（`CoverBackupScheduler`）完了・スキップ時の `"cover-restore"` 解除直前。
   - **並列 `syncQueue()` の最新世代直列化**: `syncQueue()` が重複呼び出しされた場合は内部直列化（または `syncGeneration` カウンタによる後発優先再実行）を行い、古い DB 読込結果が新しいルート状態を上書きしないことを保証する。また `googleAuthBridge.getCachedSession() !== null` が確認できた場合は、取り残された `"unauthenticated"` 停止理由を安全に自動解除する。
   - `DriveSyncRootsRepository.listActive()` の `enabled === 1` ルート集合 `enabledRootIds`、`VolumesRepository.listVisibleByEnabledRoots(enabledRootIds)`（`isTrashed === 0`）、および `SeriesRepository.listActive()`（`deletedAt === null`）を取得し、`totalCount` / `readyCount` / `pendingCount` / `errorCount`（`totalCount === readyCount + pendingCount + errorCount`）を算出する。
   - **進行中並列タスク（`activeTasks`）のルート無効化即時 `abort()` と重複エンキュー防止**:
     - `activeTasks` 内の各実行中巻について、今回の有効対象（`enabledRootIds` 配下かつ `isTrashed === 0` かつ `coverStatus === "pending"`）から外れていた巻（例：`SCR-04` で所属ルートが無効化・解除された巻）は、当該タスクの `AbortController.abort()` を同期発火して不要な Range 通信を停止し、タスク固有の `aborted` 状態で破棄する（他ルート所属の健全な並列タスクは継続可能）。
     - 引き続き有効対象の `pending` 巻として実行中である巻は、待機キュー（`viewport-high` / `background-low`）へ二重投入せず実行中スロットとして保持し、`pendingCount` には実行中全冊を含めて計上する。
   - **`coverStatus === "pending"` の巻のみ** を自動抽出キュー候補とする（`coverStatus === "error"` の巻は起動時・画面遷移時の無限 API ループを防ぐため自動投入せず、`retryFailedCovers` 明示実行または Drive 同期時の MD5/サイズ変更による `pending` リセット時のみ対象とする）。
   - **`retryFailedCovers(options)` の `"pending"` イベント即時配信**: `VolumesRepository.resetErrorCoversToPending` で `"pending"` に戻された全巻について、即座に `subscribeVolumeUpdated({ volumeId, seriesId, coverStatus: "pending", coverBlob: null, coverUpdatedAt: null })` を配信してから `await syncQueue()` を実行する。これにより `SCR-01` / `SCR-02` 上の該当カードが単一の購読経路で即座に `"pending"` 表示（`data-cover-volume-id` 付与）へ復帰し、画面内にあればそのまま `viewport-high` へ再昇格する。
2. **`background-low` 内の 2 段階優先順位**:
   - 本棚ホーム（`SCR-01`）のシリーズカード表紙がいち早く揃うよう、`background-low` 候補は以下の順で決定論的に並べる：
     1. **第 1 優先（シリーズ代表表紙巻）**: 有効シリーズ一覧（`src/shared/bookshelf/seriesOrdering.ts` の `sortSeriesItems(..., "lastReadDesc")` 順）の各代表表紙巻（`resolveRepresentativeVolumeNonEmpty` により `representativeVolumeId` が所属有効巻内にあればその巻、なければ先頭巻）のうち `coverStatus === "pending"` のもの。
     2. **第 2 優先（残りの収録巻）**: 上記以外の `coverStatus === "pending"` 有効巻（所属シリーズの並び順 → `compareVolumesForDisplay` 昇順。所属シリーズ未解決の孤立有効巻がある場合は末尾に `compareVolumesForDisplay` 昇順で付加）。
3. **`viewport-high`（画面内即時優先）への昇格・画面外降格・動的再監視境界**:
   - `SCR-01`（L0 書庫エントランスで `pending` の `LibraryQuickResumeBar` 対象巻・`LibraryWingGateList` 最大 3 冊プレビュー代表巻、館内 3D 集密書架ビューでは **正面アクティブ書架 `offset === 0` の仮想化可視棚段にマウントされた `pending` 巻のみ**［`VirtualBookShelfTiers` 平置き表紙タイル・`LibraryDirectoryBayList` ミニ表紙。待機書架 `offset !== 0` および画面外アンマウント段は監視対象外］、および全館絞り込みビューの `SeriesCard` 代表表紙）および `SCR-02`（`pending` の `SeriesSummaryCard` 代表巻・`SeriesVolumeListSection` 各巻行）は、`useViewportVolumeObserver`（`IntersectionObserver` `rootMargin: "200px 0px"`、`typeof IntersectionObserver === "undefined"` の JSDOM 等では安全に no-op フォールバック）で可視集合を検知し、`setViewportVolumeIds(screen, visibleIds)`（および `#324` 以降は `coverBackupScheduler.setViewportVolumeIds(screen, visibleIds)`）へ通知する。なお、館内 3D 棚板の仮想化スクロールにより可視オーバースキャン窓外へ出た棚段は `CoverThumbnail` がアンマウントされ `URL.revokeObjectURL` が即時実行されるため、1,000 シリーズ規模でも `ObjectURL` リークを起こさない。また `BookPulloutPreviewModal` 表示中も `BookshelfPage` の単一購読経路から最新 `coverBlob` がインプレース反映される。
   - **動的属性変化およびレイヤー／書架／仮想化棚段レンジ切替（`scanKey`）への追従**: 初回非同期読込完了・ソート変更・`pending -> ready/error` 完了・`error -> pending` 再試行により描画中の `pending` 巻 ID リストが変化した際、およびオプショナル `scanKey`（`SCR-01` の L0 ↔ 館内 / 全館絞り込み切替や館内 3D 書架切替・L1↔L2 ダイブ・ソート／列数／仮想化可視棚段レンジ変化 `wing:${rootFolderId}:L${depth}:${activeStack.id}:${sortOrder}:C${columns}:T${startTier}-${endTier}` など、`pending` 巻 ID 集合が同一のまま DOM 構造やマウント要素が差し替わるケース）が変化した際、`useViewportVolumeObserver` はコンテナ配下の `data-cover-volume-id` 要素群を再走査して監視対象を更新し、`pending` 対象外またはアンマウントになった ID を可視集合から即時除外して通知する（アンマウント時は `observer.disconnect()` の上、空 `Set` でクリアする）。
   - 全画面の可視集合の和集合 `activeViewportIds` に含まれる未着手の `pending` 巻は即座に `viewport-high` キューへ昇格する。
   - 高速スクロールや画面遷移により着手前に `activeViewportIds` から外れた巻は、`viewport-high` に滞留させず即座に `background-low`（代表表紙巻なら第 1 優先先頭側、収録巻なら第 2 優先側）へ降格させる。

### 4.3 並列パイプライン（最大 3 並列 ＆ 単一 Worker 直列）・開始間隔制御（6 冊/秒）・世代ガード（`#324`）

1. **Drive Range 最大並列 `3` ＋ `cover.worker.ts` 単一 1 本直列エンコード（VRAM 保護）**:
   - スケジューラは `activeTasks: Map<string, ActiveCoverTask>` により、HTTP Range 取得フェーズ（`zipIndexCache` 参照・`parseZipDirectory`・`readCompressedPageSlice`）を最大 **`effectiveConcurrency`**（通常 `ENGINE_BUDGETS.COVER_BG_MAX_CONCURRENCY = 3`、`429`/`403` 減速中 `1`）まで並列実行する。
   - 一方、取得済み圧縮スライスのデコード・縮小・WebP 生成（`coverWorker.encodeCoverWebp`）は **単一 `cover.worker.ts` に対する Main Thread 側 FIFO 直列キュー（同時 1 枚）** を経由させることで、Android WebView VRAM 上に同時存在する高解像度 `ImageBitmap` を常に最大 1 枚へ厳格制限する（`NFR-02` 準拠）。
   - 進捗スナップショットの `activeVolumeId` は後方互換のため `activeTasks` の先頭要素の `volumeId`（空時 `null`）を返す。
   - 内部に単調増加する `schedulerEpoch` カウンタを持ち、`pause()`・`resetForTest()`・`dispose()`・認証切断・クールダウン突入時にインクリメントするとともに、`activeTasks` に保持する **すべての `AbortController.abort()` を同期発火** し、各 `await` 直後に `epoch === this.schedulerEpoch && !taskSignal.aborted && !this.disposed` を検証する。
   - **プリエンプション時の投入済み `encodeCoverWebp` の扱い（許容事項）**: `pause("reader")` 等の発火時点で既に `cover.worker.ts` へ投入済みの 1 枚の `encodeCoverWebp` 処理自体は中断せず、完了後の `assertEpochActive` チェックにより結果（`Blob`）を破棄して DB へ書き込まない方針とする（全並列 HTTP Range 通信および待機中のエンコードキューは同期遮断済みのため帯域・VRAM 競合は発生しない）。
2. **`viewport-high` 即時実行と `background-low` 開始間隔制御（最大 6 冊/秒）**:
   - `background-low` からのネットワークタスク開始時に `lastBackgroundStartAt = now()` を記録する（`viewport-high` の開始時は通信実績として `lastBackgroundStartAt` も更新し、直後の `background-low` バーストを平準化する）。
   - スロットに空き（`activeTasks.size < effectiveConcurrency`）があるとき：
     - **`viewport-high` に候補が存在する場合**: ペーシング待機 **0ms** で即座に先頭候補を並列スロットへ投入する。
     - **`viewport-high` が空で `background-low` に候補が存在する場合**:
       - `minStartIntervalMs = Math.ceil(1000 / ENGINE_BUDGETS.COVER_BG_MAX_PER_SECOND)`（`167ms`）に対し、`waitMs = lastBackgroundStartAt === null ? 0 : Math.max(0, lastBackgroundStartAt + minStartIntervalMs - now())` を算出する。
       - `waitMs > 0` の間は割り込み可能なタイマーで待機する。待機中に `viewport-high` へ候補が昇格した場合は **タイマーを即時起床（中断）** して先頭ループへ戻り、待ち時間ゼロで `viewport-high` を先に投入する。待機中に `pause()` が呼ばれた場合は即座にループを終了する。

### 4.4 単一巻抽出フロー・`zipIndexCache` 自己修復・エラー分類＆適応クールダウン・永続化耐障害性

1. **1 冊あたりの抽出ステップ**:
   - 抽出開始前に最新の `VolumesRepository.getById(volumeId)` を確認し、既に `coverStatus === "ready"`、論理削除（`isTrashed === 1`）、または現在の `enabledRootIds` 外になっていた場合は通信せずスキップする。
   - 注入された `createRangeReader(volume)`（実機 Android および Playwright WebDriver 環境では `GoogleDriveRangeReader`［`getAccessToken: (opts) => googleAuthBridge.getValidAccessToken(opts)`, `onDiagnostic` は `logger.warn` / `logger.error` へ `"cover"` スコープで転送］、非ネイティブ通常ブラウザ `npm run dev` プレビュー環境では外部通信ゼロのインメモリ合成 1 ページ ZIP リーダー `MockCoverArchiveRangeReader`［`NFR-05`］）を構築する。
   - **目次解決（0 RTT キャッシュ優先 ＋ 1 回限り自己修復）**:
     - `reader.totalSize === volume.fileSize`（実サイズ一致リーダー）の場合、`cacheKey = "gdrive:${volume.driveFileId}:${volume.md5Checksum ?? volume.fileSize}"` で `zipIndexCacheRepo.get(cacheKey)` を参照し、`validateZipIndexEntries` を通過すれば `fromIndexCache = true`（0 RTT）で採用する。未保持・不正時は `parseZipDirectory(reader, signal)`（1 RTT）を実行し、実サイズ一致リーダーであれば成功時に `zipIndexCacheRepo.put(cacheKey, entries)` へ非ブロッキング保存する（非ネイティブ開発プレビューの合成リーダーでは模擬 `volume.fileSize` とバイト長が異なるため `zipIndexCache` 読み書きをスキップして不整合を防ぐ）。
     - `targetEntry = entries[volume.coverPageIndex]`（`0 <= volume.coverPageIndex < entries.length`）に対して `readCompressedPageSlice(reader, targetEntry, signal)` → 直列化エンコードキュー経由で `coverWorker.encodeCoverWebp(slice, targetEntry.compressionMethod, { expectedUncompressedSize: targetEntry.uncompressedSize, cropMode: volume.coverCropMode })` を実行する。
     - **`fromIndexCache === true` 時の 1 回限り自己修復と範囲外 `coverPageIndex` の分離（`R1-02`）**: キャッシュ由来エントリで `CORRUPT_ZIP` または `DECODE_FAILED` が発生した場合は、`await zipIndexCacheRepo.delete(cacheKey)` の上で `parseZipDirectory(reader, signal)` による再解析・キャッシュ更新とページ抽出を **同一試行内で 1 回だけ** フォールバック実行する。一方、`volume.coverPageIndex >= entries.length`（範囲外ページ指定）は正常なアーカイブ目次に対するユーザー設定不整合であるため `CORRUPT_ZIP` 扱いから分離し、`fromIndexCache === true` 時であっても正常な `zipIndexCache` を破棄・再取得せず即座に `saveCoverError`（`coverStatus = "error"`）経路へ確定させる。
   - **DB 永続化・イベント配信・永続化失敗時の安全継続（`R1-02`, `R1-08`）**:
     - 各並列タスクは必ず `try/finally` で `activeTasks.delete(volumeId)` を保証し、ループ起動（`ensureLoopRunning`）にも `.catch` ＋ `logger.error("cover", ...)` を備えて未処理 rejection と `"running"` 固着を防止する。
     - `VolumesRepository.saveCoverReady({ volumeId: volume.id, expectedMd5Checksum: volume.md5Checksum, expectedFileSize: volume.fileSize, expectedCoverCropMode: volume.coverCropMode, expectedCoverPageIndex: volume.coverPageIndex, coverBlob: result.blob })` を呼び出す（`saveCoverError` にも同一の `expectedCoverCropMode` / `expectedCoverPageIndex` を渡す）。整合ガードを通過して保存された場合、`readyCount` / `pendingCount` を更新し、減速中であれば `consecutiveRateLimitSuccesses` を加算（`>= COVER_RATE_LIMIT_RECOVERY_SUCCESSES`［`20`］で `effectiveConcurrency = COVER_BG_MAX_CONCURRENCY`［`3`］へ自動復帰）、`rateLimitCooldownStage = 0`・`transientErrorAttempts = 0` へリセットした上で `subscribeProgress` および `subscribeVolumeUpdated({ volumeId, seriesId, coverStatus: "ready", coverBlob, coverUpdatedAt })` を発火する。
     - **設定変更・作品一括再抽出時の進行中ジョブ中断（`reextractSeriesCovers` / `notifyVolumesPending` / `v0.5 [3/4]` `#224`・`R1-10`）**: `reextractSeriesCovers(seriesId)` では先頭（`loadEnabledRootIds()` 待機前）に `activeTasks` 内の対象シリーズ所属タスク、`notifyVolumesPending(volumes)` では対象巻 ID 集合に含まれるタスクの `AbortController.abort()` を即座に同期発火して旧設定ジョブを中断した上で、`"pending"` イベントを即時配信し、`await syncQueue()` を実行する。さらに `notifyVolumesPending` では `syncQueue()` 後に渡された巻のうち `pending` キュー・`activeTasks` に残っていない巻の最新 DB 状態を再確認し、既に `"ready"` または `"error"` で確定済みであれば最新状態で `subscribeVolumeUpdated` を再配信して UI の `"pending"` 永久固着を防止する（`reextractSeriesCovers` の Dexie 呼び出し失敗時は `logger.error("cover", ...)` を記録して `0` を返す）。
     - **クラウド表紙パック復元反映（`notifyVolumesRestored(events)` / `#324`）**: `CoverBackupScheduler` が表紙パックから `VolumesRepository.applyRestoredCoversBatch` で `ready` 確定させた巻群を受け取り、待機キュー（`viewportHighQueue` / `backgroundRepQueue` / `backgroundOtherQueue`）から該当巻を除外、`pendingCount` / `readyCount` を整合更新し、各巻の `subscribeVolumeUpdated`（`coverStatus: "ready", coverBlob, coverUpdatedAt`）および `subscribeProgress` を配信する。これにより `SCR-01` / `SCR-02` / `SCR-04` が単一の購読経路でリアルタイム更新される。
     - **`saveCoverReady` / `saveCoverError` の IndexedDB 例外（`QuotaExceededError`・トランザクション中断等）時**: Core 内の `try/catch` で捕捉して `logger.error("cover", ...)` を記録し、DB 上の `coverStatus = "pending"` を維持したまま当該セッションのキューから安全スキップ（無限再試行ループ防止）して次巻へ継続する（次回 `syncQueue()` またはアプリ再起動時に再試行可能）。
     - **`syncQueue()` / `retryFailedCovers()` / `reextractSeriesCovers()` の Dexie 呼び出し失敗時**: Core 内で catch して `logger.error("cover", ...)` を記録し、未処理 rejection を送出せず安全に resolve（`retryFailedCovers` / `reextractSeriesCovers` は `0` 返却）させる。
2. **中断・適応レート制限・認証切れ・一時通信障害・個別ファイル異常の厳格分類**:
   - **① プリエンプション／中断（`AbortError` または `taskSignal.aborted` または `pauseReasons.size > 0`）**:
     - **エラー扱いにせず**、当該巻を `pending` のまま元の優先度キュー先頭へ戻して終了する（`coverStatus` は `"pending"` 維持、リトライ／クールダウン段階も消費しない）。
   - **② 適応的レート制限（`error instanceof ZipArchiveError && error.isRateLimited === true`：`429` または `403` Rate Limit / `#324` 刷新）**:
     - 健全な大量蔵書が Drive の一時レート制限で恒久 `"error"` 汚染されることを防ぐため、**`saveCoverError` は呼び出さない**。
     - 検知瞬間に **`effectiveConcurrency` を `1` へ動的減速**（`consecutiveRateLimitSuccesses = 0`）し、当該巻および同エポックで並走中の他タスクを `pending` のままキュー先頭へ戻して `schedulerEpoch += 1` ＋全並走 `AbortController.abort()` を行う。
     - `rateLimitCooldownStage`（`0 → 1 → 2 → 3`）に応じて：
       - Stage `1..3`：`phase = "backoff"` へ遷移し、`ENGINE_BUDGETS.COVER_RATE_LIMIT_COOLDOWN_MS[stage - 1]`（**`5_000ms → 15_000ms → 45_000ms`**）だけ `AbortSignal` 対応スリープでキュー全体を待機した後、並列 `1` で再開する（非機密 `warn` ログに `stage`・`cooldownMs`・`concurrency=1` のみ記録）。
       - Stage `> 3`（3 段階すべて連続超過）：`diagnosticLogger.warn("cover", ..., "reason=rate-limit-exhausted")` を記録し、全対象巻を **`pending` 維持のまま一時待機停止**（`transientSuspended = true`, `phase = "idle"`, `errorCount` 非加算）とする。端末のオンライン復帰（`window` `online`）、フォアグラウンド復帰（`visibilitychange` `visible` かつ `idle`・`pendingCount > 0`・`pauseReasons` 空）、または次回 `syncQueue()`・`resume()`・`retryFailedCovers()` 呼び出し時に `rateLimitCooldownStage = 0` へ戻して並列 `1` から安全再開し、`COVER_RATE_LIMIT_RECOVERY_SUCCESSES`（`20`）冊連続成功で並列 `3` へ自動回復する。
   - **③ 未認証・トークン失効（`error instanceof ZipArchiveError && error.isUnauthorized === true`）**:
     - **`googleAuthBridge.getCachedSession() === null` またはトークン取得失敗（`error.httpStatus !== 401`：`AUTH_REQUIRED` / `AUTH_CANCELLED` / `AUTH_FAILED`）の場合**: 蔵書全体を誤って `"error"` で汚染しないよう、当該巻は `"pending"` のままキューへ戻し、`pause("unauthenticated")` を設定して認証セッション回復（`GoogleAuthBridge.subscribeSession` 非 `null` 通知、または有効セッション下での手動同期完了／`retryFailedCovers()` 実行）までスケジューラを一時停止する。
     - **トークンリフレッシュ成功後も `googleAuthBridge.getCachedSession() !== null`（連携維持）のまま再リクエスト HTTP `401` が返った場合**: セッション自体は有効なまま特定ファイル要求のみ拒否されているため、`pause("unauthenticated")` による恒久スタックを避け、⑤と同様に当該巻のみ `saveCoverError`（`coverStatus = "error"`）として記録して次巻へ進む。
   - **④ 一時通信・サーバー障害（オフライン・通信断［`READ_ERROR` かつ `httpStatus === undefined`］、`AUTH_NETWORK_ERROR`、HTTP `5xx`）**:
     - 蔵書全体がオフラインやサーバー一時障害で恒久 `"error"` 汚染されるのを防ぐため、`saveCoverError` は呼び出さない。
     - 連続一時障害回数 `transientErrorAttempts` が `COVER_RATE_LIMIT_MAX_RETRIES`（`3`）未満の間は、並走タスクを含め `"pending"` のままキュー先頭へ戻し、`phase = "backoff"` で指数バックオフ（**`1000ms → 2000ms → 4000ms`**）待機後に再試行する（1 冊でも成功または非一時エラー確定した時点でカウンタを `0` へリセット）。
     - `3` 回のリトライすべてに失敗した場合（計 4 回連続失敗）は、`diagnosticLogger.warn("cover", ...)` を記録し、当該巻を `"pending"` のままキュー先頭へ戻した上で当該セッションの自動ループを待機停止（`phase = "idle"`、`pendingCount` 維持、`errorCount` 非加算）とする。端末のオンライン復帰（`window` `online` イベント）、フォアグラウンド復帰（`visibilitychange` `visible` かつ `idle`・`pendingCount > 0`・`pauseReasons` 空）、または次回 `syncQueue()`・`resume()`・`retryFailedCovers()` 呼び出し時に待機停止を解除して自動再試行を再開する。
   - **⑤ 恒久的／個別アーカイブ異常（`404`, 非 Rate Limit の `403`, `416`, `CORRUPT_ZIP`, `EMPTY_ARCHIVE`, `ENCRYPTED_ZIP`, `UNSUPPORTED_COMPRESSION`, `DECODE_FAILED`, `coverPageIndex` 範囲外）**:
     - リトライを行わず `diagnosticLogger.warn("cover", ...)` を記録し、`VolumesRepository.saveCoverError({ volumeId: volume.id, expectedMd5Checksum: volume.md5Checksum, expectedFileSize: volume.fileSize, expectedCoverCropMode: volume.coverCropMode, expectedCoverPageIndex: volume.coverPageIndex })` で `coverStatus = "error"`, `coverBlob = null` を保存し、`subscribeVolumeUpdated`（`coverStatus: "error"`）と進捗更新を通知して直ちに次巻へ進む。

### 4.5 実行環境境界・プリエンプション・一時停止理由（`pauseReasons`）の連携規約

1. **実行環境別の既定構築・ライフサイクル境界（`ServiceProvider`）**:
   - **Vitest JSDOM 環境（`typeof Worker === "undefined"`）**: `ServiceProvider` に `coverExtractionScheduler` Prop が明示注入されていない場合、Worker 生成や外部通信を一切行わない決定論的 `NoopCoverExtractionScheduler` を既定採用する（`CoverExtractionSchedulerCore` 本体は DI 単体テストで 100% 検証する）。
   - **Android ネイティブ実機環境（`Capacitor.isNativePlatform() === true`）**: 実 `GoogleDriveRangeReader` ＋ 実 `cover.worker.ts` で稼働し、初期認証解決・手動同期完了時に自動実行する。
   - **非ネイティブ通常 Web プレビュー環境（`!Capacitor.isNativePlatform() && !navigator.webdriver`、`npm run dev` 等）**: `MockDriveSyncClient` の仮想ファイル ID に対して実 `www.googleapis.com` へ通信しないよう、インメモリ合成 1 ページ ZIP を返す `MockCoverArchiveRangeReader` ＋ 実 `cover.worker.ts` を既定採用し、ゼロコンフィグ（`NFR-05`）で表紙 WebP 縮小生成がオフライン完結で動作するようにする。
   - **Playwright WebDriver 結合テスト環境（`!Capacitor.isNativePlatform() && navigator.webdriver === true`）**: Playwright `context.route` と結合するため実 `GoogleDriveRangeReader` ＋ 実 `cover.worker.ts` を使用する。ただし既存の同期・リーダー単体検証シナリオ（`SCN-01`〜`SCN-05`）で意図しないバックグラウンド Range 通信が混入しないよう、`window.sessionStorage` の `"exLibris:test:coverExtractionAutoRun"` が `"1"` でない限り初期状態で `pause("test-harness")` を適用する（`resetTestDb()` 実行時は同フラグを消去して `pause("test-harness")` へ戻す）。`SCN-06` では `shouldExposeResetTestDb()` 限定フック `window.__exLibrisServices.setTestCoverExtractionAutoRun(true)` を有効化することで、リロード後（`page.reload()`）の起動時自動再開を含め実機と同一の自動スケジュール動作を一気通貫検証する。
   - **アンマウント時クリーンアップ**: `ServiceProvider` が内部生成した `CoverExtractionScheduler`（および保持する `CoverWorkerClientHandle`）は、`ServiceProvider` アンマウント時に必ず `dispose()` してタイマー・全並列 `AbortController`・Worker スレッドをリークなく解放する。
2. **一時停止理由（`pauseReasons`）一覧**:

| `reason`                | `pause(reason)` 発火条件                                                                                                                                                                          | `resume(reason)` 発火条件                                                                                                                                                                                       |
| :---------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `"reader"`              | ①`TR-02a` / `TR-02b` / `TR-04` 遷移ハンドラ内での同期呼び出し、および ②`AppShell` `useLayoutEffect` でルートが `/read/local` または `/read/volume/:volumeId` の間（直接 URL・`popstate` 含む）    | `AppShell` `useLayoutEffect` でルートが非リーダー画面（`SCR-01` / `SCR-02` / `SCR-04`）へ遷移した時点（`TR-07` / `TR-08` / `TR-10`）                                                                            |
| `"drive-sync"`          | `driveSyncStateStore.phase === "syncing"` 開始時                                                                                                                                                  | `driveSyncStateStore.phase !== "syncing"` 終了時（直後に `syncQueue()` で新規・更新 `pending` 巻を反映）                                                                                                        |
| `"unauthenticated"`     | `GoogleAuthBridge` セッションが `null`（未連携・ログアウト）または抽出中に未認証を検知した時                                                                                                      | `GoogleAuthBridge.subscribeSession` で非 `null` セッションを受信した時、または有効キャッシュセッション保持下での `syncQueue()` / `retryFailedCovers()` 実行時                                                   |
| `"storage-maintenance"` | `SCR-04` の手動キャッシュクリア（`clearAllCoverBlobs` ＋ `zipIndexCache.clearAll`）・ルート論理削除に伴う `coverBlob` 解放・メタ復元実行開始時（進行中ジョブによる書込レース遮断、`#283`/`#301`） | キャッシュ解放／復元・停止維持中の `await syncQueue()`・診断スナップショット再取得の完了後、`finally` 内で `isMountedRef` 非依存かつ無条件に `resume("storage-maintenance")` を実行した時点                     |
| `"cover-restore"`       | `CoverBackupScheduler` による `appDataFolder` 表紙差分パック段階復元（メタ復元直後の自動開始・再起動レジューム・`SCR-04` 手動開始）の実行開始時（Drive ZIP 重複抽出抑止、`#324`）                 | 表紙パック段階復元の完了・ユーザーによるスキップ／中止・アカウント切替／サインアウト・キャッシュクリアに伴う未完了復元解除後、`await syncQueue()` 完了に続けて無条件に `resume("cover-restore")` を実行した時点 |
| `"test-harness"`        | WebDriver（Playwright E2E）環境で `"exLibris:test:coverExtractionAutoRun" !== "1"` の既定初期化・`resetTestDb()` 時（本番・実機では未使用）                                                       | `window.__exLibrisServices.setTestCoverExtractionAutoRun(true)` 呼び出し時（`SCN-06`）                                                                                                                          |

- `pauseReasons.size > 0` の間は新規タスクの取り出しを完全に停止し、`pendingCount > 0` が残っていれば `phase = "paused"`（`pendingCount === 0` なら `"idle"`）を公開する。すべての `reason` が解除された時点で未処理キューがあれば自動的にワーカーを再開する。

---

## 5. 受け入れ条件（`AC-COV-xx`）

|    AC ID    | 受け入れ条件                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| :---------: | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `AC-COV-01` | `CoverResizeWorkerCore`（および条件分岐ゼロの `cover.worker.ts`）は Store/Deflate 圧縮スライス（`expectedUncompressedSize` 超過上限ガード付き）から画像をデコードし、長辺上限 `350px`（短小画像は拡大せず等倍維持）・WebP（`quality: 0.8`）の `Blob` を生成するとともに、成否を問わず `bitmap.close()` を即座に実行する。                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `AC-COV-02` | Google 連携済みかつ有効ルート配下に `coverStatus === "pending"` の非ゴミ箱巻が存在するとき、手動同期完了直後およびアプリ起動／画面表示時に自動稼働し、`error` 巻はユーザー明示再試行（または Drive 側ファイル更新検知）まで自動再試行しない。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `AC-COV-03` | `IntersectionObserver`（`rootMargin: "200px 0px"`）で可視判定された `pending` 巻は `viewport-high` として待機 0ms で最優先処理（画面外離脱時は `background-low` へ降格、エラー再試行時の `"pending"` 復帰カードも再監視昇格）され、画面外の `background-low` は「①シリーズ代表表紙巻 → ②残りの収録巻」の順かつ開始間隔基準で最大 **6 冊/秒（最小 `167ms` 開始間隔）**・最大 **3 並列** に制御される（待機中の `viewport-high` 到着時は即時起床、`#324`）。                                                                                                                                                                                                                                                                                |
| `AC-COV-04` | 表紙抽出時に `gdrive:${driveFileId}:${md5Checksum ?? fileSize}` の `zipIndexCache` があれば 0 RTT で目次を再利用し、未キャッシュ時は解析した目次を `zipIndexCache` へ保存して後続の `SCR-03` オープンを 0 RTT 化する（キャッシュ不整合時は 1 回限り再解析自己修復を行う）。                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `AC-COV-05` | 抽出成功（`ready`）・失敗（`error`）・エラー再試行リセット（`pending`）・クラウド表紙パック復元反映の全 DB 更新において、**`volumes.updatedAt` および `series.updatedAt` が一切変更されない** こと、かつ抽出中に `md5Checksum` / `fileSize` 変化やゴミ箱化が起きた巻へ古い結果を上書きしないこと。                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `AC-COV-06` | `429` および Rate Limit 系 `403` 応答時は即座に並列度を `3 → 1` へ動的減速し、並走タスクを含め `pending` のままキュー先頭へ戻して段階クールダウン（`5s → 15s → 45s`）を実行し、3 段階連続超過時も恒久 `error` 化せず `pending` 維持のまま一時待機停止（`online` / `visibilitychange` / `syncQueue()` / `resume()` / `retryFailedCovers()` で並列 `1` 再開、`20` 冊連続成功で並列 `3` 自動回復）する。オフライン・通信断・`AUTH_NETWORK_ERROR`・`5xx` の一時通信障害時も指数バックオフ（`1s → 2s → 4s`）後に `pending` 維持待機停止し、セッション失効・未認証時は `pending` 維持一時停止、有効セッション下の個別 `401`・`404`・非 Rate Limit `403`・破損アーカイブのみ当該巻 `error` として次巻へ進む（`#324`）。                          |
| `AC-COV-07` | `SCR-03`（`/read/local`・`/read/volume/:volumeId`）への遷移瞬間（直接 URL・`popstate` 含む）、手動 Drive 同期実行中、および進行中巻の所属ルート無効化／解除時は進行中の **全並列** 表紙 Range 通信・待機タイマーが同期的に `abort()` され、リーダー終了（`TR-07` / `TR-08` / `TR-10`）・同期完了時に自動再開する（`NFR-04`、`#324`）。                                                                                                                                                                                                                                                                                                                                                                                                    |
| `AC-COV-08` | `src/engine/cover/`（`MockCoverArchiveRangeReader.ts` 含む、`cover.worker.ts` / `types.ts` を除く）、`src/shared/bookshelf/seriesOrdering.ts`、`decompressSlice.ts`、`coverWorkerClient.ts`、`coverExtractionStateStore.ts`、`useViewportVolumeObserver.ts`、および拡張後の `GoogleDriveRangeReader` / `VolumesRepository` がすべて C0/C1/Functions/Lines 100% 単体テストを PASS する。                                                                                                                                                                                                                                                                                                                                                   |
| `AC-COV-09` | `CoverResizeWorkerCore`（`resolveCoverCropRect`）は `coverCropMode`（`"auto"`［`width / height >= 1.2` で左半分、`< 1.2` で全体］・`"full"`・`"left-half"`・`"right-half"`）に従いクロップ後寸法基準で長辺上限 `350px` WebP へ縮小し、成否を問わず `bitmap.close()` を実行する（`sourceWidth <= 1` 等の境界値でも安全動作する）。                                                                                                                                                                                                                                                                                                                                                                                                         |
| `AC-COV-10` | `CoverExtractionSchedulerCore` は `reextractSeriesCovers(seriesId)`（`updatedAt` 非変更）および `notifyVolumesPending(volumes)` 実行時に対象巻が進行中であれば旧設定ジョブを即座に `abort()` して `"pending"` イベント配信＋再キュー投入を行い、`saveCoverReady`/`saveCoverError` の `expectedCoverCropMode`/`expectedCoverPageIndex` 整合ガードにより抽出中に設定変更された巻へ旧結果が上書きされない。                                                                                                                                                                                                                                                                                                                                  |
| `AC-COV-11` | `volumesRepository.markTrashedByDriveFileIds`（ゴミ箱化）・`clearCoverBlobsByRootFolderId`（ルート論理削除連動）・`clearAllCoverBlobs`（`SCR-04` 手動キャッシュクリア：破損行を除く全 `volumes` 行のうち `coverBlob !== null \|\| coverStatus === "ready"` のみ解放し `coverStatus === "error"` 巻は `AC-COV-02` 準拠で保持）はすべて `volumes.updatedAt` を汚染せず `coverBlob = null, coverStatus = "pending", coverUpdatedAt = null` へ解放し、手動キャッシュクリアおよびルート削除時解放では `CoverExtractionScheduler.pause("storage-maintenance")` 停止維持中に `await syncQueue()`・診断再取得を完了させてから `finally` で無条件 `resume("storage-maintenance")` することで削除済みルート再走や DB 書込競合を防止する（`#283`）。 |
| `AC-COV-12` | Drive HTTP Range 取得を最大 3 並列（`COVER_BG_MAX_CONCURRENCY = 3`）で実行しつつ、`cover.worker.ts` への `encodeCoverWebp` 呼び出しは単一 Worker に対する FIFO 直列キュー（同時実行数 `1`）で制御し、高解像度 `ImageBitmap` の VRAM 同時保持を常に 1 枚以内に抑える（`#324`）。                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `AC-COV-13` | `CoverExtractionPauseReason` に `"cover-restore"` を備え、`CoverBackupScheduler` による表紙パック段階復元中は新規・進行中の Drive ZIP 抽出を停止して帯域競合・重複抽出を防ぎ、復元完了またはスキップ後の `resume("cover-restore")` で未復元・欠落巻のみ安全に通常抽出へフォールバックする（`#324`）。                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `AC-COV-14` | `notifyVolumesRestored(events)` 呼び出し時に対象巻を待機キューから即時除外し、`readyCount` / `pendingCount` と `subscribeVolumeUpdated`（`coverStatus: "ready"`）を配信することで、`SCR-01` / `SCR-02` / `SCR-04` が単一購読経路でクラウド復元済み表紙をリアルタイム反映する（`#324`）。                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `AC-COV-15` | `VolumesRepository.applyRestoredCoversBatch(entries)` が単一 Dexie `"rw"` トランザクション内で `isTrashed === 0 && coverStatus === "pending"` かつ `driveFileId`（指定時）/`md5Checksum` / `fileSize` / `coverCropMode` / `coverPageIndex` 一致巻のみへ `coverBlob`・`coverStatus: "ready"`・`coverUpdatedAt` を書き込み（既 `ready`・`error`・設定変更済み・ゴミ箱巻は非上書き、`volumes.updatedAt` 非汚染）、反映成功イベント一覧を返す（`#324`）。                                                                                                                                                                                                                                                                                     |
