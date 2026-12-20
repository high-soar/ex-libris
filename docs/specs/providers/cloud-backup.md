---
type: spec-provider
title: "Google Drive appDataFolder クラウドバックアップ仕様書"
description: "appDataFolder バックアップ JSON エンベロープ（v1）・gzip 圧縮・SHA-256 重複抑止・Prototype Pollution 防御パーサー・世代管理（自動3/手動2）・自動スナップショットスケジューラ・非機密診断ログ契約の正本"
status: "Review (#300)"
updated: "2026-12-20"
tags:
  [
    provider,
    backup,
    appdatafolder,
    google-drive,
    gzip,
    sha256,
    scheduler,
    rotation,
    security,
    privacy,
  ]
related_specs:
  - docs/index.md
  - docs/specs/requirements.md
  - docs/specs/architecture.md
  - docs/specs/db-schema.md
  - docs/specs/screen-transitions.md
  - docs/specs/providers/google-drive.md
  - docs/specs/features/settings.md
  - docs/guidelines/testing.md
related_tests: []
---

# Google Drive `appDataFolder` クラウドバックアップ仕様書

本ドキュメントは、ExLibris における Google Drive アプリ専用隠し領域（`appDataFolder`）へのバックアップ保存基盤（`v0.7 [2/3]` `#300`）に関するモジュール構成、バックアップフォーマット（`schemaVersion: 1` / `.json.gz`）、シークレット館フィルタリング契約、Prototype Pollution 防御パーサー、`DriveAppDataClient` REST API 契約、世代ローテーション（自動 3 ＋ 手動 2）、および自動スナップショットスケジューラ（`CloudBackupSchedulerCore`）の正本（Single Source of Truth）です。

> [!NOTE]
> 復元 UI・`SCR-01` 空 DB 検知時の自動復旧誘導バナー・Android 実機復元検証は後続 **`#301`（`[v0.7][3/3]`）**、複数端末間の自動 LWW マージ同期は **`v1.0`** で拡張します。本仕様書で定義する `parseBackupEnvelope` / `decompressAndParseBackup` は `#301` 復元処理でも唯一の正本パーサーとして共用します。

---

## 1. モジュール構成と責務分離

| モジュールパス                                              |      レイヤー      | 責務                                                                                                                                                                                                                               |
| :---------------------------------------------------------- | :----------------: | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/providers/sync/types.ts`                               | Layer 1 (Provider) | `CloudBackupKind`, `CloudBackupCounts`, `CloudBackupPayloadV1`, `CloudBackupVolumeRecord`, `CloudBackupMetadata`, `DriveAppDataClient`, `CloudBackupScheduler` 等の純粋型定義                                                      |
| `src/providers/sync/cloudBackupErrors.ts`                   | Layer 1 (Provider) | 型付きエラー `CloudBackupError`（`UNAUTHORIZED`, `SCOPE_REQUIRED`, `FORBIDDEN`, `NOT_FOUND`, `RATE_LIMITED`, `NETWORK_ERROR`, `PAYLOAD_INVALID`, `UNSUPPORTED_SCHEMA`, `EMPTY_DB_SKIPPED`, `STORAGE_UNHEALTHY`, `AUTH_CANCELLED`） |
| `src/providers/sync/backupCompression.ts`                   | Layer 1 (Provider) | gzip 圧縮・展開（`CompressionStream("gzip")` / `DecompressionStream("gzip")` 優先、`fflate` `gzipSync` / `gunzipSync` フォールバック、20MiB 圧縮上限・50MiB 展開爆弾ガード）                                                       |
| `src/providers/sync/backupFormat.ts`                        | Layer 1 (Provider) | バックアップ対象抽出（シークレット館除外含む）、決定的正規化＋SHA-256 `contentHash` 算出、エンベロープ構築、および Prototype Pollution 防御・スキーマ検証付きパーサー（`#301` 共用）                                               |
| `src/providers/sync/googleDriveAppDataClient.ts`            | Layer 1 (Provider) | 標準 `fetch`（`CapacitorHttp.enabled: false` 厳守）による `appDataFolder` `listBackups` / `uploadBackup`（`multipart/related`）/ `deleteBackup` 実装（`401` Compare-and-Refresh・`403` スコープ不足・`429`/`5xx` 指数バックオフ）  |
| `src/providers/sync/mockDriveAppDataClient.ts`              | Layer 1 (Provider) | Web / Vitest / Storybook / Playwright IT 向けのインメモリ決定論的 `appDataFolder` モック実装（`NFR-05`）                                                                                                                           |
| `src/providers/sync/CloudBackupSchedulerCore.ts`            | Layer 1 (Provider) | 自動/手動スナップショット実行、排他制御（手動による自動中断優先）、デバウンス（5s）・最小間隔（15m）スロットリング、ハッシュ差分スキップ、世代ローテーション、一時停止プリエンプション                                             |
| `src/storage/repositories/cloudBackupSettingsRepository.ts` | Layer 3 (Storage)  | `syncMeta['cloudBackupSettingsJson']`（`version: 1`）の FIFO 直列読み書き・破損可視化（`logStorageCorruption`）・デフォルト正規化（端末ローカル専用、バックアップ対象外）                                                          |
| `src/shared/sync/cloudBackupStateStore.ts`                  | Layer 4 (UI/State) | 画面間共有のバックアップ状態ストア（Zustand：`phase`, `lastSuccess*`, `errorMessage`, `resetCloudBackupState`）                                                                                                                    |

---

## 2. バックアップフォーマット契約（`schemaVersion: 1` / `.json.gz`）

### 2.1 ファイル命名・サイズ上限・圧縮方式

- **ファイル名**: `ex-libris-backup-${kind}-${createdAt}-${shortId}.json.gz`（例: `ex-libris-backup-manual-1766200000000-a1b2c3d4.json.gz`、`shortId` は UUID 先頭 8 桁相当の英数字）。
- **MIME タイプ**: `application/gzip`。
- **圧縮・展開（`backupCompression.ts`）**:
  - 圧縮は `CompressionStream("gzip")` が利用可能な環境では Web 標準 API を使用し、未対応環境（jsdom 等）では既存依存 `fflate` の `gzipSync` へ透過フォールバックする。
  - 展開は `DecompressionStream("gzip")` 優先・`fflate` `gunzipSync` フォールバックとし、**展開後サイズ上限 `BACKUP_MAX_DECOMPRESSED_BYTES = 52_428_800`（50 MiB）** および **圧縮済みサイズ上限 `BACKUP_MAX_COMPRESSED_BYTES = 20_971_520`（20 MiB）** を超過した場合は例外（`PAYLOAD_INVALID`）を送出してメモリ枯渇・zip bomb を遮断する。

### 2.2 JSON エンベロープスキーマ（`CloudBackupPayloadV1`）

```ts
export const BACKUP_FORMAT_ID = "ex-libris-backup" as const;
export const BACKUP_SCHEMA_VERSION = 1 as const;
export const BACKUP_AUTO_KEEP_COUNT = 3;
export const BACKUP_MANUAL_KEEP_COUNT = 2;
export const BACKUP_AUTO_DEBOUNCE_MS = 5_000;
export const BACKUP_AUTO_MIN_INTERVAL_MS = 15 * 60 * 1_000;

export type CloudBackupKind = "auto" | "manual";

export interface CloudBackupCounts {
  readonly roots: number;
  readonly series: number;
  readonly volumes: number;
  readonly progress: number;
  readonly collections: number;
  readonly seriesCollections: number;
  readonly bookmarks: number;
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
  readonly format: "ex-libris-backup";
  readonly schemaVersion: 1;
  readonly appVersion: string;
  readonly kind: CloudBackupKind;
  readonly createdAt: number;
  readonly includesSecretWings: boolean;
  readonly contentHash: string;
  readonly data: CloudBackupDataV1;
}
```

### 2.3 含めるデータ・除外するデータの一覧

| テーブル / キー                         |     バックアップ対象     | 備考（Tombstone・機密・容量方針）                                                                                                                                       |
| :-------------------------------------- | :----------------------: | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `driveSyncRoots`                        | **対象（Tombstone 込）** | 館メタ（`displayName`, `iconPreset`, `themePreset`）・`enabled`・`metadataFetchEnabled`・`isSecret` を含む（`includeSecretWings=false` 時は `isSecret === 1` 行を除外） |
| `series`                                | **対象（Tombstone 込）** | 手動書誌・`metadataLocked`・`representativeVolumeId`・`readerPresetJson` を含む（`includeSecretWings=false` 時はシークレット専用シリーズを除外）                        |
| `volumes`（メタ項目のみ）               |         **対象**         | `coverCropMode`, `coverPageIndex`, `driveFileId`, UUID `id` 等を保持し復元直後から進捗・しおりと 100% 整合。**`coverBlob`・`coverStatus`・`coverUpdatedAt` は完全除外** |
| `readingProgress`（`vol:*` のみ）       |         **対象**         | `targetKey` が `"vol:"` 始まりかつ `volumeId` が対象巻に含まれる行のみ保存。**`local:*` 一時履歴は除外**                                                                |
| `collections`                           | **対象（Tombstone 込）** | カスタム棚・スマートコレクション定義                                                                                                                                    |
| `seriesCollections`                     | **対象（Tombstone 込）** | `includeSecretWings=false` 時は除外シリーズに紐づく行も除外                                                                                                             |
| `bookmarks`                             | **対象（Tombstone 込）** | `volumeId` が対象巻に含まれる行のみ保存                                                                                                                                 |
| `syncMeta['defaultReaderSettingsJson']` |         **対象**         | リーダー全体既定設定・3×3 タップ設定・Android 音量ボタン設定（JSON 文字列のまま保持、未保存時は `null`）                                                                |
| `volumes.coverBlob` / `zipIndexCache`   |         **除外**         | 再生成可能な大容量バイナリ・キャッシュ（復元後に Drive から再抽出・再解析）                                                                                             |
| `readingProgress`（`local:*`）          |         **除外**         | 端末ローカル一時 ZIP 参照のため復元環境で無意味                                                                                                                         |
| `syncMeta['metadataSettingsJson']`      |         **除外**         | **Google Books API キー（機密）** を含むためクラウドへ一切送信しない                                                                                                    |
| `syncMeta['driveStartPageToken']` 等    |         **除外**         | 端末固有 Drive 同期カーソル（`lastDriveSyncAt`, `syncedRootFolderIds`, `syncedFolderIds`）                                                                              |
| `syncMeta['cloudBackupSettingsJson']`   |         **除外**         | 端末固有のバックアップ設定・前回成功ハッシュ・サマリ                                                                                                                    |
| OAuth トークン・`SharedPreferences`     |         **除外**         | 認証情報はいかなる場合もバックアップに含めない                                                                                                                          |

### 2.4 シークレット館（`isSecret === 1`）フィルタリング契約

- ユーザー設定 `includeSecretWings` は既定 **`true`**（全データ一貫保全）とし、`SCR-04` のシークレット館トグル（シークレット館が 1 件以上登録されている場合のみ表示、`AC-BS-38` 準拠）から **`false`**（除外）へ切り替え可能とする。
- `includesSecretWings === false` の場合、以下の決定論的ルールでシークレット関連データを除外し参照整合を保つ：
  1. `secretRootIds = new Set(roots.filter(r => r.isSecret === 1).map(r => r.folderId))`（論理削除済み Tombstone のシークレットルートも含む）。
  2. `driveSyncRoots`: `secretRootIds` に含まれる行を除外する。
  3. `volumes`: `secretRootIds.has(v.rootFolderId)` の行を除外する（`excludedVolumeIds` 集合を構築）。
  4. `readingProgress`: `targetKey` が `"vol:"` 始まりでない行、または `volumeId === null || excludedVolumeIds.has(volumeId)` の行を除外する。
  5. `bookmarks`: `excludedVolumeIds.has(b.volumeId)` の行を除外する。
  6. `series`: 全巻（`isTrashed === 1` 含む）のうち 1 冊以上が `volumes` テーブルに存在し、かつ **非シークレット巻が 0 冊** であるシリーズを除外する（`excludedSeriesIds` 集合を構築）。通常館とシークレット館の双方に巻が混在する例外シリーズはシリーズ本体を残しつつシークレット側巻のみ除外する。
  7. `seriesCollections`: `excludedSeriesIds.has(sc.seriesId)` の行を除外する。
- **注意**: Drive `appProperties` および `[backup]` 診断ログには `includesSecretWings` フラグやシークレット館の存在有無を一切出力しない（`includesSecretWings` は gzip 済みペイロード本体内部のみに保持する）。

### 2.5 決定的正規化と SHA-256 `contentHash`

- 自動バックアップの重複通信を抑止するため、以下の順序で正規化した UTF-8 JSON バイト列に対して **`crypto.subtle.digest("SHA-256", bytes)`** を算出し、小文字 16 進 64 文字の `contentHash` を得る：
  - ハッシュ対象は `{ includesSecretWings, data }`（`createdAt`・`kind`・`appVersion`・`contentHash` 自身は除外）。
  - 各配列は主キー昇順（`driveSyncRoots`: `folderId`、`series`/`volumes`/`collections`/`seriesCollections`/`bookmarks`: `id`、`readingProgress`: `targetKey`）にソートし、各レコードは固定プロパティ順のプレーンオブジェクトへ射影する（`coverBlob`・`coverStatus`・`coverUpdatedAt` を含めない）。
  - `includeSecretWings` を `true ↔ false` へ切り替えた場合は `contentHash` が変化するため、次回自動評価時に新しい対象範囲でスナップショットが作成される。

### 2.6 Prototype Pollution 防御・スキーマ検証パーサー（`#301` 共用）

- `parseBackupEnvelope(rawJson: string): CloudBackupPayloadV1` および `decompressAndParseBackup(bytes: Uint8Array): Promise<CloudBackupPayloadV1>` は以下を厳格に検証する：
  1. `JSON.parse` の reviver でキーが `"__proto__"`, `"constructor"`, `"prototype"` のプロパティを即時拒否または排除する。
  2. ルートが非配列のプレーンオブジェクトであり、`Object.prototype.hasOwnProperty.call` ベースで必須フィールドのみを検証・抽出する。
  3. `format !== "ex-libris-backup"` の場合は `CloudBackupError("PAYLOAD_INVALID")`、`schemaVersion` が整数でないか `schemaVersion !== 1`（未知バージョン）の場合は `CloudBackupError("UNSUPPORTED_SCHEMA")` を送出する。
  4. `data` 配下の全配列・必須型（`id`, `folderId`, `targetKey`, `isSecret`, `coverCropMode`, `coverPageIndex`, `isTrashed`, 有限タイムスタンプ等）を検証し、`volumes` 内に混入した未知プロパティ（仮に `coverBlob` が含まれても）を取り込まずホワイトリスト項目のみ返却する。
  5. `readingProgress` に `"vol:"` 以外の `targetKey` が混入している場合は `PAYLOAD_INVALID` を送出する。

---

## 3. `DriveAppDataClient` REST API 契約（`src/providers/sync/`）

### 3.1 インターフェース

```ts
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
  readonly schemaVersion: 1;
  readonly appVersion: string;
  readonly createdAt: number;
  readonly contentHash: string;
  readonly counts: CloudBackupCounts;
}

export interface DriveAppDataClient {
  listBackups(signal?: AbortSignal): Promise<readonly CloudBackupMetadata[]>;
  uploadBackup(
    input: UploadBackupInput,
    signal?: AbortSignal,
  ): Promise<CloudBackupMetadata>;
  deleteBackup(fileId: string, signal?: AbortSignal): Promise<void>;
}
```

### 3.2 REST エンドポイント・認証・リトライ契約

グローバル `CapacitorHttp.enabled: false` を厳守し、標準 `fetch`（`Authorization: Bearer <token>`）のみで通信する。

1. **`listBackups(signal?)`**:
   - `GET https://www.googleapis.com/drive/v3/files?spaces=appDataFolder&pageSize=100&orderBy=createdTime%20desc&q=trashed%3Dfalse&fields=nextPageToken,files(id,name,size,createdTime,modifiedTime,appProperties)`
   - `nextPageToken` を辿り（安全上限 10 ページ）、`appProperties?.exLibrisType === "backup"` を満たす項目のみパースして `createdAt` 降順（同値時 `fileId` 降順）で返す。
2. **`uploadBackup(input, signal?)`**:
   - `POST https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,size,createdTime,modifiedTime,appProperties`
   - `Content-Type: multipart/related; boundary=...` で以下 2 パートを送信する：
     - メタデータ JSON パート：`name`, `parents: ["appDataFolder"]`, `mimeType: "application/gzip"`, `appProperties`（**非機密 ASCII のみ**：`exLibrisType: "backup"`, `schemaVersion: "1"`, `kind`, `createdAt`, `appVersion`, `contentHash`, `rootCount`, `seriesCount`, `volumeCount`, `progressCount`, `collectionCount`, `bookmarkCount`）
     - バイナリパート：`Content-Type: application/gzip` ＋ `gzipBytes`
   - 送信前ガード：`gzipBytes.byteLength > BACKUP_MAX_COMPRESSED_BYTES` 時は通信を行わず `CloudBackupError("PAYLOAD_INVALID")` を送出する。
3. **`deleteBackup(fileId, signal?)`**:
   - `DELETE https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}`
   - `204` / `2xx` および **`404 Not Found`** を冪等成功として扱う。
4. **エラーマッピングとリトライ制御**:
   - **事前スコープ確認**: リクエスト前に `authBridge.getCachedSession()?.hasAppDataScope === false`（または `getSession()` 結果が `hasAppDataScope === false`）を検出した場合は通信せず `CloudBackupError("SCOPE_REQUIRED")` を送出する。
   - **`401 Unauthorized`**: 未読ボディを `response.body?.cancel()` で解放し、`authBridge.getValidAccessToken({ forceRefresh: true, failedToken: token })`（Compare-and-Refresh ＋ Single-Flight）で更新後 **1 回のみ透過リトライ** する。再失敗・`AUTH_REQUIRED` 時は `CloudBackupError("UNAUTHORIZED")`。
   - **`403`**: エラー JSON `reason` が `"insufficientPermissions"` またはメッセージに `"insufficient authentication scopes"` を含む場合は **`SCOPE_REQUIRED`（リトライしない）**、`"rateLimitExceeded"` / `"userRateLimitExceeded"` の場合は `RATE_LIMITED`、その他は `FORBIDDEN`。
   - **`429` / `RATE_LIMITED` / `5xx`**: `500ms → 1000ms → 2000ms` の指数バックオフで最大 3 回リトライする（待機中の `AbortSignal` 発火時は即座に `AbortError` を再送出）。
   - **ネットワーク断 / JSON 不正**: `NETWORK_ERROR`。`AbortError` は非ログで再送出する。

---

## 4. 世代保持・ローテーション・`CloudBackupSchedulerCore` 契約

### 4.1 世代ローテーション（最大 5 世代・別枠管理）

- **自動スナップショット**: 最新 **`3` 世代**（`BACKUP_AUTO_KEEP_COUNT = 3`）を保持する。
- **手動スナップショット**: 最新 **`2` 世代**（`BACKUP_MANUAL_KEEP_COUNT = 2`）を保持する（自動保存が手動チェックポイントを押し出さない）。
- **安全な削除順序（Upload-Before-Delete）**:
  1. 新規スナップショットの `uploadBackup` を **先に完了させる**（アップロード失敗時は既存世代に一切触れない）。
  2. アップロード成功後、`listBackups` で同一 `kind` のファイル一覧を `createdAt` 降順（同値時 `fileId` 降順）で整列し、保持上限を超過した最古ファイル群のみ `deleteBackup` で削除する。
  3. 超過分削除や `listBackups` が一時失敗した場合は `diagnosticLogger.warn("backup", ...)` を記録した上で、**新規アップロード自体は成功として扱う**（次回ローテーション時に自動再掃除）。

### 4.2 一時停止理由・実行契機・空/異常 DB ガード

- **一時停止理由（`pauseReasons` 集合）**:
  `"reader" | "drive-sync" | "storage-maintenance" | "unauthenticated" | "missing-scope" | "test-harness"`
  - `SCR-03` リーダー表示中（`AppShell` `useLayoutEffect` で `"reader"`）、Drive 同期実行中（`"drive-sync"`）、手動キャッシュクリア／ルート解除 `coverBlob` 解放中（`"storage-maintenance"`）、未連携時（`"unauthenticated"`）、`hasAppDataScope === false` 時（`"missing-scope"`）、WebDriver E2E 既定（`"test-harness"`、`sessionStorage["exLibris:test:cloudBackupAutoRun"] === "1"` で解除）は自動バックアップを停止・中断する。
  - **自動配線契約（`ServiceProvider` / `AppShell`）**: `googleAuthBridge.subscribeSession`（および初回 `getSession()`）で `session === null` → `pause("unauthenticated")`、`session !== null && !session.hasAppDataScope` → `resume("unauthenticated") + pause("missing-scope")`、`session.hasAppDataScope === true` → 両理由解除の上 `requestAutoBackup("app-resume")` を呼ぶ。`useDriveSyncStateStore` では `phase === "syncing"` で `pause("drive-sync")`、完了遷移（`completedSyncCount` 増加）で `resume("drive-sync") + requestAutoBackup("drive-sync-completed")` を呼ぶ。`AppShell` では `/read/volume/:volumeId` から離脱した際に `resume("reader") + requestAutoBackup("reader-exit")` を呼ぶ（`/read/local` 離脱時は `resume("reader")` のみ）。
- **自動バックアップの評価契機（`requestAutoBackup(trigger)`）**:
  1. `drive-sync-completed`（`driveSyncStateStore.completedSyncCount` 増加時）
  2. `reader-exit`（`SCR-03` `/read/volume/:volumeId` からの離脱時。ローカル一時 ZIP `/read/local` は `vol:*` 非変更のため対象外）
  3. `data-changed`（ルート/館設定変更・書誌編集/候補適用/ロック・代表表紙/表紙設定・作品別プリセット/リーダー既定設定・コレクション編集/所属変更・しおり作成/更新/削除）
  4. `app-resume`（起動時初回評価完了後・`visibilitychange(visible)`・`online` 復帰時）
- **スロットリング＆重複抑止**:
  - `cloudBackupSettings.autoBackupEnabled === false` または `pauseReasons.size > 0` のときは即時スキップする。
  - デバウンス **`5,000ms`**（短時間の連続編集を 1 回へ集約）の後に評価する。
  - 前回成功時刻から **`15 分`（`900,000ms`）未満** の場合は即実行せず、残り時間 `remainingMs = BACKUP_AUTO_MIN_INTERVAL_MS - (now - lastSuccessAt)` 後のトレーリングタイマーを 1 本だけ予約する（`pause` / `autoBackupEnabled = false` / `dispose` 時にタイマーを破棄）。
  - 実行時にシリアライズ＆SHA-256 `contentHash` を算出し、`lastSuccessContentHash` と一致する場合は **通信ゼロ（`skipped-unchanged`）** で終了する。
- **空 DB / 異常 DB 保護ガード（自動・手動共通）**:
  - `getStorageHealth().phase !== "ready" || healthKind !== "healthy"` の場合は `STORAGE_UNHEALTHY` としてスキップ／拒否する。
  - 抽出前のアクティブ件数 `roots === 0 && series === 0`、またはシークレット館除外後の `data.driveSyncRoots.length === 0 && data.series.length === 0` の場合は `EMPTY_DB_SKIPPED` として空バックアップの上書き作成を防止する。
- **単一実行排他（Single-Flight）と手動優先**:
  - 同時に複数のバックアップ処理を実行しない。自動バックアップ実行中に `runManualBackup()` が呼び出された場合は、進行中の自動バックアップ用 `AbortController` を中断し完了を待機してから手動バックアップを開始する。
  - 手動バックアップ成功時は `cloudBackupSettingsRepository.recordBackupSuccess(...)` を更新し、予約中の自動デバウンス／トレーリングタイマーをクリアする。
- **LWW `updatedAt` 非汚染**: バックアップの読み取り・圧縮・アップロードはいずれの業務テーブル（`driveSyncRoots`, `series`, `volumes`, `readingProgress`, `collections`, `seriesCollections`, `bookmarks`）の `updatedAt` / `deletedAt` も変更しない。

---

## 5. 非機密診断ログ契約（`scope: "backup"`）

`diagnosticLogger` の `"backup"` スコープに記録してよい情報は以下の **数値・固定コードのみ** とする：

- **許可**: `kind`（`auto` / `manual`）、`trigger`、`counts`（テーブル別整数件数）、`rawBytes`、`compressedBytes`、`deletedCount`、`durationMs`、`reason` / `errorCode`
- **禁止**: 作品タイトル、フォルダ名、著者名、タグ、しおりメモ本文、OAuth トークン、Google Books API キー、`isSecret` 館の存在有無

---

## 6. 受け入れ条件（`AC-BK-xx`）

|   AC ID    | 受け入れ条件                                                                                                                                                                                                                                                                                                                                  |
| :--------: | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `AC-BK-01` | `backupFormat.ts` が `schemaVersion: 1` のエンベロープへ対象 7 テーブル（`volumes` は `coverBlob`/`coverStatus`/`coverUpdatedAt` 除外、`readingProgress` は `vol:*` のみ、Tombstone 込）と `defaultReaderSettingsJson` を抽出し、`metadataSettingsJson`・同期カーソル・`local:*`・`cloudBackupSettingsJson`・トークンを完全除外する。         |
| `AC-BK-02` | `includesSecretWings === false` 指定時にシークレット館ルート・所属巻・関連 `readingProgress`/`bookmarks`・シークレット専用シリーズ・関連 `seriesCollections` を漏れなく除外し、参照整合と非漏洩（`appProperties`・診断ログ非出力含む）を保証する。                                                                                            |
| `AC-BK-03` | `backupCompression.ts` が `CompressionStream`/`DecompressionStream` 優先・`fflate` フォールバックで gzip 往復を保証し、圧縮 20MiB 上限・展開 50MiB 上限（zip bomb ガード）を超過した入力を `PAYLOAD_INVALID` で拒否する。                                                                                                                     |
| `AC-BK-04` | `parseBackupEnvelope` / `decompressAndParseBackup` が `__proto__`/`constructor`/`prototype` 汚染キーの遮断、非プレーンオブジェクト・必須型不正・`"local:*"` 混入（`PAYLOAD_INVALID`）・未知 `schemaVersion`（`UNSUPPORTED_SCHEMA`）を厳格拒否する（`#301` 共用）。                                                                            |
| `AC-BK-05` | `computeBackupContentHash` が配列順序非依存・固定キー順・`createdAt`/`kind` 非依存・`includesSecretWings` 依存の決定的 SHA-256 64 桁 hex を返し、無変更時の自動バックアップを通信ゼロでスキップする。                                                                                                                                         |
| `AC-BK-06` | `GoogleDriveAppDataClient` が `CapacitorHttp.enabled: false` 下で `listBackups`（ページング＋`exLibrisType=backup` フィルタ）・`uploadBackup`（`multipart/related`・非機密 `appProperties`）・`deleteBackup`（`404` 冪等）を実装し、`401` Single-Flight 更新リトライ・`403` `SCOPE_REQUIRED` 非リトライ・`429`/`5xx` 指数バックオフを満たす。 |
| `AC-BK-07` | 世代ローテーションが自動最新 3 世代・手動最新 2 世代を別枠管理し、必ず新規アップロード成功後に同種別の超過最古分のみを削除する（アップロード失敗時は既存全保持、旧分削除失敗時は `warn` ログのみで成功扱い）。                                                                                                                                |
| `AC-BK-08` | `CloudBackupSchedulerCore` が 6 種 `pauseReasons` によるプリエンプション、5s デバウンス、15m 最小間隔＋トレーリング予約、手動による進行中自動中断優先、空 DB / 非 `healthy` DB でのスキップ保護（`EMPTY_DB_SKIPPED` / `STORAGE_UNHEALTHY`）、および全業務テーブル `updatedAt` 非汚染を保証する。                                              |
| `AC-BK-09` | `CloudBackupSettingsRepository` が `syncMeta['cloudBackupSettingsJson']`（`version: 1`）を FIFO 直列読み書きし、既定値 `{ autoBackupEnabled: true, includeSecretWings: true }`・破損時 `logStorageCorruption` 記録＆自動削除フォールバックを満たす。                                                                                          |
| `AC-BK-10` | `[backup]` 診断ログ出力に作品タイトル・フォルダ名・メモ・トークン・API キー・シークレット館有無が一切含まれないこと、および `src/providers/sync/`・`cloudBackupSettingsRepository.ts`・`cloudBackupStateStore.ts` が C0/C1/Functions/Lines 100% を PASS すること。                                                                            |
| `AC-BK-11` | Web / Vitest / Storybook / Playwright IT 環境では `MockDriveAppDataClient` へ自動フォールバックし、実ネットワークなしで一覧・保存・ローテーション・エラー分岐を検証できる（`NFR-05`）。                                                                                                                                                       |
