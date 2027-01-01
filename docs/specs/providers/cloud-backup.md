---
type: spec-provider
title: "Google Drive appDataFolder クラウドバックアップ仕様書"
description: "appDataFolder 軽量メタバックアップ JSON エンベロープ（v1）・gzip 圧縮・SHA-256 重複抑止・世代管理（自動3/手動2）・原子的復元、および表紙 WebP 差分パック（ELCP v1）・不透明バケット分離・2段階自動 GC・動的優先段階復元・非機密診断ログ契約の正本"
status: "Approved"
updated: "2027-01-01"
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
    cover-pack,
    staged-restore,
    gc,
    security,
    privacy,
  ]
related_specs:
  - docs/index.md
  - docs/specs/requirements.md
  - docs/specs/architecture.md
  - docs/specs/db-schema.md
  - docs/specs/screen-transitions.md
  - docs/specs/engine/cover-extraction.md
  - docs/specs/providers/google-drive.md
  - docs/specs/features/bookshelf.md
  - docs/specs/features/settings.md
  - docs/guidelines/testing.md
related_tests:
  - src/features/settings/CoverBackupDeleteModal.test.tsx
  - src/providers/sync/CloudBackupSchedulerCore.test.ts
  - src/providers/sync/CoverBackupSchedulerCore.test.ts
  - src/providers/sync/backupCompression.test.ts
  - src/providers/sync/backupFormat.test.ts
  - src/providers/sync/cloudBackupErrors.test.ts
  - src/providers/sync/cloudBackupRestore.test.ts
  - src/providers/sync/coverPackFormat.test.ts
  - src/providers/sync/googleDriveAppDataClient.test.ts
  - src/providers/sync/mockDriveAppDataClient.test.ts
  - src/shared/sync/cloudBackupStateStore.test.ts
  - src/shared/sync/coverBackupStateStore.test.ts
  - src/storage/repositories/cloudBackupSettingsRepository.test.ts
  - src/storage/repositories/coverBackupMetaRepository.test.ts
  - test/it/cloud-backup.spec.ts
  - test/it/cloud-backup-restore.spec.ts
  - test/it/cover-pack-backup.spec.ts
---

# Google Drive `appDataFolder` クラウドバックアップ仕様書

本ドキュメントは、ExLibris における Google Drive アプリ専用隠し領域（`appDataFolder`）への軽量メタバックアップ保存基盤（`v0.7 [2/3]` `#300`）、原子的復元・再インストール復旧基盤（`v0.7 [3/3]` `#301`）、および **表紙 WebP サムネイル差分パックバックアップ・2 段階自動 GC・動的優先段階復元基盤（`v0.8` `#324`）** の正本（Single Source of Truth）です。

> [!NOTE]
> 複数端末間の自動 LWW マージ同期は **`v1.0`** で拡張します。本仕様書で定義する `parseBackupEnvelope` / `decompressAndParseBackup` は `#300` 検証および `#301` 復元処理の唯一の正本パーサーとして共用し、既存の軽量メタ `.json.gz`（`schemaVersion: 1`）形式へは Base64 表紙画像を一切混入させず、表紙バイナリは §5 の差分パック（`ELCP` v1）として完全分離管理します。

---

## 1. モジュール構成と責務分離

| モジュールパス                                              |      レイヤー      | 責務                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| :---------------------------------------------------------- | :----------------: | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/providers/sync/types.ts`                               | Layer 1 (Provider) | `CloudBackupKind`, `CloudBackupCounts`, `CloudBackupPayloadV1`, `CloudBackupVolumeRecord`, `CloudBackupMetadata`, `DriveAppDataClient`, `CloudBackupScheduler`, `CloudBackupRestoreResult` 等のメタバックアップ純粋型定義                                                                                                                                                                                                               |
| `src/providers/sync/coverPackTypes.ts`                      | Layer 1 (Provider) | `CoverBackupBucket`（`"b0" \| "b1"`）, `CoverPackTier`（`"rep" \| "other"`）, `CoverPackHeaderV1`, `CoverManifestPayloadV1`, `CloudCoverFileMetadata`, `UploadCoverFileInput`, `CoverBackupPauseReason`, `CoverBackupPhase`, `CoverBackupProgressSnapshot`, `CoverBackupScheduler` 等の表紙差分パック純粋型定義（`#324`）                                                                                                               |
| `src/providers/sync/cloudBackupErrors.ts`                   | Layer 1 (Provider) | 型付きエラー `CloudBackupError`（`UNAUTHORIZED`, `SCOPE_REQUIRED`, `FORBIDDEN`, `NOT_FOUND`, `RATE_LIMITED`, `NETWORK_ERROR`, `PAYLOAD_INVALID`, `UNSUPPORTED_SCHEMA`, `EMPTY_DB_SKIPPED`, `STORAGE_UNHEALTHY`, `AUTH_CANCELLED`, `RESTORE_FAILED`）、および実/モック共用認証ヘルパ `BackupAuthSessionProvider`・`mapGoogleAuthErrorToCloudBackupError`・`ensureAppDataAuthSession`                                                     |
| `src/providers/sync/backupCompression.ts`                   | Layer 1 (Provider) | gzip 圧縮・展開（`CompressionStream("gzip")` / `DecompressionStream("gzip")` 優先、`fflate` `gzipSync` / ストリーミング `Gunzip` フォールバック、展開前 20MiB 圧縮上限・逐次 50MiB 展開爆弾ガード。メタスナップショットおよび表紙マニフェスト共用）                                                                                                                                                                                     |
| `src/providers/sync/backupFormat.ts`                        | Layer 1 (Provider) | バックアップ対象抽出（シークレット館除外・スマート棚除外・混在代表表紙正規化含む）、決定的正規化＋SHA-256 `contentHash` 算出、エンベロープ構築、および Prototype Pollution 防御・スキーマ検証付きパーサー（`#301` 共用）                                                                                                                                                                                                                |
| `src/providers/sync/coverPackFormat.ts`                     | Layer 1 (Provider) | UUID 非依存 `buildCoverKey`（`driveFileId`＋指紋＋`coverCropMode`＋`coverPageIndex`）、`ELCP` v1 バイナリパック梱包・検証・個別 SHA-256 展開（目標 `4 MiB` / ハード上限 `5 MiB`・Base64 非経由・無圧縮）、および表紙マニフェスト（gzip JSON）のエンコード・Prototype Pollution 防御パーサー・2 段階 GC プランナー（`#324`）                                                                                                             |
| `src/providers/sync/googleDriveAppDataClient.ts`            | Layer 1 (Provider) | 標準 `fetch`（`CapacitorHttp.enabled: false` 厳守・GET 専用 `DriveHttpClient` 非流用）による `appDataFolder` メタ（`listBackups`［`exLibrisType='backup'` クエリ分離］/`uploadBackup`/`downloadBackup`/`deleteBackup`）および表紙ファイル（`listCoverFiles`/`uploadCoverFile`/`downloadCoverFile`/`deleteCoverFile`）REST 実装（`401` Compare-and-Refresh・`403` スコープ不足・`429`/`5xx` 指数バックオフ）                             |
| `src/providers/sync/mockDriveAppDataClient.ts`              | Layer 1 (Provider) | Web / Vitest / Storybook / Playwright IT 向けのインメモリ決定論的 `appDataFolder` モック実装（`NFR-05`、メタ 4 API ＆ 表紙 4 API 双方、オプショナル `authBridge` 認証/スコープ契約整合・`getCallCounts`/`getCoverCallCounts`・検証用非認証 `getStoredEntries`/`getStoredCoverFiles`・エラーキュー注入対応）                                                                                                                             |
| `src/providers/sync/CloudBackupSchedulerCore.ts`            | Layer 1 (Provider) | 自動/手動メタスナップショット実行、排他制御（ジョブ世代ガード付き手動優先中断・中断待機後 `storage-maintenance` 再検証・`runManualJob` abort 時 `idle` 復帰）、`mutationSeq` によるダーティ保持、デバウンス（5s）・最小間隔（15m、時計逆行クランプ）、ベースライン未確立保護ガード、ハッシュ差分スキップ、世代ローテーション（自世代保護・`auto` 50%未満縮小ガード）、`waitForIdle` / `applyRestoredBaseline` / `clearLastSuccess` 連携 |
| `src/providers/sync/CoverBackupSchedulerCore.ts`            | Layer 1 (Provider) | 表紙差分パックの適応的バッチ自動アップロード（代表巻優先・`4 MiB` 満杯即時並走・端数抽出完了後 `10s` デバウンス＆`15m` 最小間隔・1 パック毎マニフェスト更新レジューム）・2 段階自動 GC・シークレット `ON→OFF` 自動パージ・動的優先段階復元（可視巻パック最優先→代表巻パック→残り巻パック・`CoverExtractionScheduler` `"cover-restore"` 調停・再起動レジューム）・手動削除オーケストレーション（`#324`）                                 |
| `src/providers/sync/cloudBackupRestore.ts`                  |  Layer 1 / 3 連携  | 復元前整合性検証（主キー・`driveFileId` 重複・`defaultReaderSettingsJson` 安全性/構文検証）、単一 Dexie `rw` 原子的復元（表紙 `pending` 初期化・`local:*`/端末固有設定保持・Drive カーソルクリア）、事後整合、および復元完了後の表紙パック段階復元自動起動連携（`#301` / `#324`）                                                                                                                                                       |
| `src/storage/repositories/cloudBackupSettingsRepository.ts` | Layer 3 (Storage)  | `syncMeta['cloudBackupSettingsJson']`（`version: 1` 後方互換拡張：`coverBackupEnabled`・`lastCoverBackup*` 含む）の FIFO 直列読み書き・破損可視化（`logStorageCorruption`）・デフォルト正規化（端末ローカル専用、バックアップ対象外）                                                                                                                                                                                                   |
| `src/storage/repositories/coverBackupMetaRepository.ts`     | Layer 3 (Storage)  | `syncMeta['coverBackupLocalManifestJson']`（0 RTT 差分判定用ローカルマニフェストキャッシュ）および `syncMeta['pendingCoverRestoreJson']`（未完了表紙復元再起動レジュームマーカー）の FIFO 直列読み書き・破損可視化・アカウント切替時クリア（Dexie `version(5)` 維持、`#324`）                                                                                                                                                           |
| `src/shared/sync/cloudBackupStateStore.ts`                  | Layer 4 (UI/State) | 画面間共有のメタバックアップ状態・復元一覧・空 DB 復旧バナー状態ストア（Zustand：`phase`, `lastSuccess*`, `errorMessage`, `recoveryDismissed`, `resetCloudBackupState`）                                                                                                                                                                                                                                                                |
| `src/shared/sync/coverBackupStateStore.ts`                  | Layer 4 (UI/State) | 画面間共有の表紙差分バックアップ＆段階復元進捗ストア（Zustand：`phase`, `mode`, `pauseReasons`, `processedCount`, `totalCount`, `syncedCoverCount`, `syncedTotalBytes`, `lastSuccessAt`, `pendingRestore`, `errorCode`, `errorMessage`, `resetCoverBackupState`、`#324`）                                                                                                                                                               |

---

## 2. バックアップフォーマット契約（`schemaVersion: 1` / `.json.gz`）

### 2.1 ファイル命名・サイズ上限・圧縮方式

- **ファイル名**: `ex-libris-backup-${kind}-${createdAt}-${shortId}.json.gz`（例: `ex-libris-backup-manual-1766200000000-a1b2c3d4.json.gz`、`shortId` は UUID 先頭 8 桁相当の英数字）。
- **MIME タイプ**: `application/gzip`。
- **圧縮・展開（`backupCompression.ts`）**:
  - 圧縮は `CompressionStream("gzip")` が利用可能な環境では Web 標準 API を使用し、未対応環境（jsdom 等）では既存依存 `fflate` の `gzipSync` へ透過フォールバックする。圧縮後サイズが **`BACKUP_MAX_COMPRESSED_BYTES = 20_971_520`（20 MiB）** を超過した場合は `CloudBackupError("PAYLOAD_INVALID")` を送出する。
  - 展開時は**展開開始前に**入力 `bytes.byteLength > BACKUP_MAX_COMPRESSED_BYTES` を検査して超過時は即時 `PAYLOAD_INVALID` を送出する。
  - 展開は **両経路とも逐次チャンクの累積出力バイト数カウントによる即時中断** を行い、**`BACKUP_MAX_DECOMPRESSED_BYTES = 52_428_800`（50 MiB）** を超えた瞬間にメモリ確保を打ち切って `PAYLOAD_INVALID` を送出する（zip bomb 遮断）：
    - `DecompressionStream("gzip")` 経路：`ReadableStream.getReader()` でチャンクを逐次読み出し、累積超過時に `reader.cancel()` を実行して即座に例外送出する。
    - `fflate` フォールバック経路：`gunzipSync`（出力上限なし・OOM 危険）は **使用せず**、ストリーミング **`Gunzip`** へチャンク（例: `64 KiB`）単位で供給し、`ondata` コールバック内で累積超過を検知した瞬間に中断フラグを立てて即座に例外送出する。

### 2.2 JSON エンベロープスキーマ（`CloudBackupPayloadV1`）

```ts
export const BACKUP_FORMAT_ID = "ex-libris-backup" as const;
export const BACKUP_SCHEMA_VERSION = 1 as const;
export const BACKUP_AUTO_KEEP_COUNT = 3;
export const BACKUP_MANUAL_KEEP_COUNT = 2;
export const BACKUP_AUTO_DEBOUNCE_MS = 5_000;
export const BACKUP_AUTO_MIN_INTERVAL_MS = 15 * 60 * 1_000;

export type CloudBackupKind = "auto" | "manual";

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

- `CloudBackupCounts` は **`data` 内各配列の実要素数（Tombstone 込み）** として統一定義し、`appProperties`・`SCR-04` 最新バックアップサマリ・後続 `#301` 復元プレビュー間で完全に 1 対 1 一致させる。

### 2.3 含めるデータ・除外するデータの一覧

| テーブル / キー                         |     バックアップ対象     | 備考（Tombstone・機密・容量方針）                                                                                                                                                                                                                                                                                                                                                                                    |
| :-------------------------------------- | :----------------------: | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `driveSyncRoots`                        | **対象（Tombstone 込）** | 館メタ（`displayName`, `iconPreset`, `themePreset`）・`enabled`・`metadataFetchEnabled`・`isSecret` を含む（`includeSecretWings=false` 時は `isSecret === 1` 行を除外）                                                                                                                                                                                                                                              |
| `series`                                | **対象（Tombstone 込）** | 手動書誌・`metadataLocked`・`representativeVolumeId`・`readerPresetJson` を含む（`includeSecretWings=false` 時はシークレット専用シリーズを除外し、混在シリーズのシークレット代表巻 ID を `null` 化）                                                                                                                                                                                                                 |
| `volumes`（メタ項目のみ）               |         **対象**         | `coverCropMode`, `coverPageIndex`, `driveFileId`, UUID `id` 等を保持し復元直後から進捗・しおりと 100% 整合。**`coverBlob`・`coverStatus`・`coverUpdatedAt` は完全除外**                                                                                                                                                                                                                                              |
| `readingProgress`（`vol:*` のみ）       |         **対象**         | `targetKey` が `"vol:"` 始まりかつ `volumeId` が対象巻に含まれる行のみ保存。**`local:*` 一時履歴は除外**                                                                                                                                                                                                                                                                                                             |
| `collections`                           | **対象（Tombstone 込）** | カスタム棚・スマートコレクション定義（`includeSecretWings=false` 時はシークレット館スコープ指定または `smartFilterJson` 破損スマート棚を除外）                                                                                                                                                                                                                                                                       |
| `seriesCollections`                     | **対象（Tombstone 込）** | `includeSecretWings=false` 時は除外シリーズに紐づく行も除外                                                                                                                                                                                                                                                                                                                                                          |
| `bookmarks`                             | **対象（Tombstone 込）** | `volumeId` が対象巻に含まれる行のみ保存                                                                                                                                                                                                                                                                                                                                                                              |
| `syncMeta['defaultReaderSettingsJson']` |         **対象**         | リーダー全体既定設定・3×3 タップ設定・Android 音量ボタン設定（JSON 文字列のまま保持。読取時に不在または `null` なら警告なし `null`、非 `null` の破損値［非文字列・不正 JSON・禁止キー・非プレーンオブジェクト・`parseStoredDefaultReaderSettingsBundleJson === null`］は `logStorageCorruption({ table: "syncMeta", count: 1, reason: "invalid-json", action: "skipped" })` を記録して `null` へ安全フォールバック） |
| `volumes.coverBlob` / `zipIndexCache`   |         **除外**         | 再生成可能な大容量バイナリ・キャッシュ（復元後に Drive から再抽出・再解析）                                                                                                                                                                                                                                                                                                                                          |
| `readingProgress`（`local:*`）          |         **除外**         | 端末ローカル一時 ZIP 参照のため復元環境で無意味                                                                                                                                                                                                                                                                                                                                                                      |
| `syncMeta['metadataSettingsJson']`      |         **除外**         | **Google Books API キー（機密）** を含むためクラウドへ一切送信しない                                                                                                                                                                                                                                                                                                                                                 |
| `syncMeta['driveStartPageToken']` 等    |         **除外**         | 端末固有 Drive 同期カーソル（`lastDriveSyncAt`, `syncedRootFolderIds`, `syncedFolderIds`）                                                                                                                                                                                                                                                                                                                           |
| `syncMeta['cloudBackupSettingsJson']`   |         **除外**         | 端末固有のバックアップ設定・前回成功ハッシュ・サマリ                                                                                                                                                                                                                                                                                                                                                                 |
| OAuth トークン・`SharedPreferences`     |         **除外**         | 認証情報はいかなる場合もバックアップに含めない                                                                                                                                                                                                                                                                                                                                                                       |

### 2.4 シークレット館（`isSecret === 1`）フィルタリング契約

- ユーザー設定 `includeSecretWings` は既定 **`true`**（全データ一貫保全）とし、`SCR-04` の「シークレット館を含める」トグル（シークレット館が 1 件以上登録されている場合のみ表示、`AC-BS-38` 準拠）から **`false`**（除外）へ切り替え可能とする。
- `includesSecretWings === false` の場合、以下の決定論的ルールでシークレット関連データを除外し参照整合と非漏洩を保つ：
  1. `secretRootIds = new Set(roots.filter(r => r.isSecret === 1).map(r => r.folderId))`（論理削除済み Tombstone のシークレットルートも含む）。
  2. `driveSyncRoots`: `secretRootIds` に含まれる行を除外する。
  3. `volumes`: `secretRootIds.has(v.rootFolderId)` の行を除外する（`excludedVolumeIds` 集合を構築）。
  4. `readingProgress`: `targetKey` が `"vol:"` 始まりでない行、または `volumeId === null || excludedVolumeIds.has(volumeId)` の行を除外する。
  5. `bookmarks`: `excludedVolumeIds.has(b.volumeId)` の行を除外する。
  6. `series`: 全巻（`isTrashed === 1` 含む）のうち 1 冊以上が `volumes` テーブルに存在し、かつ **非シークレット巻が 0 冊** であるシリーズを除外する（`excludedSeriesIds` 集合を構築）。通常館とシークレット館の双方に巻が混在する例外シリーズはシリーズ本体を残しつつシークレット側巻のみ除外し、さらに **`representativeVolumeId !== null && excludedVolumeIds.has(representativeVolumeId)` の場合はペイロード上のコピーのみ `representativeVolumeId: null` へ正規化する**（ローカル DB と `series.updatedAt` は変更しない）。
  7. `seriesCollections`: `excludedSeriesIds.has(sc.seriesId)` の行を除外する。
  8. `collections`: `kind === "smart"` の行について `parseSmartFilterJson(c.smartFilterJson)` で検証し、**① `status === "valid"` かつ `criteria.rootFolderId !== null && secretRootIds.has(criteria.rootFolderId)` であるスマート棚、または ② `status === "invalid"`（破損により非シークレットと証明できないスマート棚）** を除外する（`includesSecretWings === true` 時はデータ保全のため保持する）。
- **注意**: Drive `appProperties` および `[backup]` 診断ログには `includesSecretWings` フラグやシークレット館の存在有無を一切出力しない（`includesSecretWings` は gzip 済みペイロード本体内部のみに保持する）。

### 2.5 決定的正規化と SHA-256 `contentHash`

- 自動バックアップの重複通信を抑止するため、既存の Repository 読取時後方互換正規化（`driveSyncRoots` の `displayName`/`iconPreset`/`themePreset`/`isSecret`、`series` の `metadataStatus`/`sourceTitleKeys` 等）を通した上で、以下の順序で正規化した UTF-8 JSON バイト列に対して **`crypto.subtle.digest("SHA-256", bytes)`** を算出し、小文字 16 進 64 文字の `contentHash` を得る：
  - ハッシュ対象は `{ includesSecretWings, data }`（`createdAt`・`kind`・`appVersion`・`contentHash` 自身は除外）。
  - 各配列は主キー昇順（`driveSyncRoots`: `folderId`、`series`/`volumes`/`collections`/`seriesCollections`/`bookmarks`: `id`、`readingProgress`: `targetKey`）にソートし、各レコードは固定プロパティ順のプレーンオブジェクトへ射影する（`coverBlob`・`coverStatus`・`coverUpdatedAt` を含めない）。
  - ネストオブジェクト **`series.externalIds`** も固定キー順（`ndlId`, `anilistId`, `googleBooksId` のうち定義済み文字列プロパティのみをこの順序で射影）で直列化し、`undefined` フィールドやキー挿入順差によるハッシュ変動を防ぐ。
  - `includeSecretWings` を `true ↔ false` へ切り替えた場合は `contentHash` が変化するため、次回自動評価時に新しい対象範囲でスナップショットが作成される。

### 2.6 Prototype Pollution 防御・スキーマ検証パーサー（`#301` 共用）

- `parseBackupEnvelope(rawJson: string): CloudBackupPayloadV1` および `decompressAndParseBackup(bytes: Uint8Array): Promise<CloudBackupPayloadV1>` は以下を厳格に検証する：
  1. `JSON.parse` の reviver でキーが `"__proto__"`, `"constructor"`, `"prototype"` のいずれかに一致するプロパティを検出した場合は、`collectionFilterCodec.ts` と同様に **即時拒否（`CloudBackupError("PAYLOAD_INVALID")`）** する。
  2. ルートが非配列のプレーンオブジェクトであり、`Object.prototype.hasOwnProperty.call` ベースで必須フィールドのみを検証・抽出する。
  3. `format !== "ex-libris-backup"` の場合は `CloudBackupError("PAYLOAD_INVALID")`、`schemaVersion` が未定義・非整数・`1` 未満の場合は `CloudBackupError("PAYLOAD_INVALID")`、`1` 以上の安全整数で `schemaVersion !== 1`（未知将来バージョン）の場合のみ `CloudBackupError("UNSUPPORTED_SCHEMA")` を送出する。
  4. `contentHash` が `/^[0-9a-f]{64}$/` に一致することを検証し、さらに `decompressAndParseBackup` では正規化後の `{ includesSecretWings, data }` から再計算した SHA-256 と一致しない場合に改ざん／破損として `CloudBackupError("PAYLOAD_INVALID")` を送出する。
  5. `data` 配下の全配列・必須型（`id`, `folderId`, `targetKey`, `isSecret`, `coverCropMode`, `coverPageIndex`, `isTrashed`, 有限タイムスタンプ等）を検証し、`volumes` 内に混入した未知プロパティ（仮に `coverBlob` が含まれても）を取り込まずホワイトリスト項目のみ返却する。
  6. `readingProgress` は [db-schema.md §3.3](../db-schema.md#33-readingprogress読書進捗レジューム位置既読状態--v01) と完全整合させ、`targetKey` が `"vol:"` 始まり・非空 `volumeId` かつ `targetKey === "vol:" + volumeId`、`totalPageCount` が `1` 以上の安全整数、`0 <= currentPageIndex < totalPageCount`、`readStatus` が `"unread" | "reading" | "completed"`、`spreadPageOffset` が `0 | 1`、`lastReadAt`/`updatedAt` が有限数であることを検証する（違反時は `PAYLOAD_INVALID`）。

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
```

### 3.2 REST エンドポイント・認証・リトライ契約

グローバル `CapacitorHttp.enabled: false` を厳守し、GET JSON 専用の `DriveHttpClient` は流用せず、共通ヘルパ（`isAbortError` / `throwIfAborted` / `escapeDriveQueryValue` 等）を併用した独立の標準 `fetch`（`Authorization: Bearer <token>`）クライアントとして実装する。

1. **`listBackups(signal?)`**:
   - `GET https://www.googleapis.com/drive/v3/files?spaces=appDataFolder&pageSize=100&orderBy=createdTime%20desc&q=trashed%3Dfalse%20and%20appProperties%20has%20%7B%20key%3D'exLibrisType'%20and%20value%3D'backup'%20%7D&fields=nextPageToken,files(id,name,size,createdTime,modifiedTime,appProperties)`
   - Drive クエリレベルで `exLibrisType = 'backup'` のみを抽出し、表紙差分パックが数十〜百個以上存在しても既存 5 世代メタスナップショット一覧と一切干渉しないようにする（`#324`）。`nextPageToken` を辿り（安全上限 10 ページ）、`appProperties?.exLibrisType === "backup"` を再確認して抽出する。Drive API の `size` 文字列は非負安全整数へ変換し、必須 `appProperties` が欠落・破損している個別エントリは `diagnosticLogger.warn("backup", ...)` を記録して安全スキップする。最終結果は `createdAt` 降順（同値時 `fileId` 降順）で返す。
2. **`uploadBackup(input, signal?)`**:
   - `POST https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,name,size,createdTime,modifiedTime,appProperties`
   - `Content-Type: multipart/related; boundary=<boundary>` で CRLF（`\r\n`）区切りの **バイナリ安全結合（`Uint8Array` / `Blob` パーツ結合。`gzipBytes` を文字列化しない）** により以下 2 パートを送信する：
     - メタデータ JSON パート（`Content-Type: application/json; charset=UTF-8`）：`name`, `parents: ["appDataFolder"]`, `mimeType: "application/gzip"`, `appProperties`（**非機密 ASCII のみ・計 13 キー**）：`exLibrisType: "backup"`, `schemaVersion: "1"`, `kind`, `createdAt`, `appVersion`, `contentHash`, `rootCount`, `seriesCount`, `volumeCount`, `progressCount`, `collectionCount`, `seriesCollectionCount`, `bookmarkCount`
     - **Drive API v3 制約**: `appProperties` は最大 30 キー・1 エントリ `key + value` 最大 124 UTF-8 bytes（`contentHash`: 11+64=75 bytes、`seriesCollectionCount`: 約 27 bytes、`appVersion` も ASCII 短文字列として上限内）。
     - バイナリパート（`Content-Type: application/gzip`）：生 `gzipBytes`
   - 送信前ガード：`gzipBytes.byteLength > BACKUP_MAX_COMPRESSED_BYTES` 時は通信を行わず `CloudBackupError("PAYLOAD_INVALID")` を送出する。
3. **`downloadBackup(fileId, signal?)`（`#301` 新設）**:
   - `GET https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`
   - `404 Not Found` は冪等成功ではなく `CloudBackupError("NOT_FOUND")` を送出する（`allowNotFound = false`）。
   - `Content-Length` ヘッダが存在し非負整数として `BACKUP_MAX_COMPRESSED_BYTES`（20 MiB）を超過する場合は、ボディを `cancel()` して即座に `CloudBackupError("PAYLOAD_INVALID")` を送出する。
   - レスポンスボディは `response.body?.getReader()` で逐次読み出し、累積バイト数が `BACKUP_MAX_COMPRESSED_BYTES` を超過した瞬間に `reader.cancel()` して `CloudBackupError("PAYLOAD_INVALID")` を送出する（`response.body === null` 環境のみ `arrayBuffer()` 取得後に同上限検査を実施）。
4. **`deleteBackup(fileId, signal?)`**:
   - `DELETE https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}`
   - `204` / `2xx` および **`404 Not Found`** を冪等成功として扱う。
5. **表紙ファイル API（`listCoverFiles` / `uploadCoverFile` / `downloadCoverFile` / `deleteCoverFile` / `#324`）**:
   - **`listCoverFiles(options?, signal?)`**: `spaces=appDataFolder&pageSize=100` で `q` に `trashed=false` に加え、`options.type`（`"cover-manifest" | "cover-pack"`、省略時は `(appProperties has { key='exLibrisType' and value='cover-manifest' } or appProperties has { key='exLibrisType' and value='cover-pack' })`）および `options.bucket`（`"b0" | "b1"`）条件を付与して取得する（`nextPageToken` 最大 `20` ページ＝最大 2,000 ファイル）。破損 `appProperties` 行は非機密 `warn("backup", ...)` を記録してスキップし、`updatedAt`（パックは `createdAt`）降順・同値時 `fileId` 降順で返す。
   - **`uploadCoverFile(input, signal?)`**: `uploadBackup` と同一のバイナリ安全 `multipart/related` で送信する（送信前上限チェック：`cover-pack` は `COVER_PACK_HARD_MAX_BYTES = 5 MiB`、`cover-manifest` は `BACKUP_MAX_COMPRESSED_BYTES = 20 MiB`、超過時は通信せず `PAYLOAD_INVALID`）。`appProperties` は非機密 ASCII のみとし、`"secret"` 文字列や `driveFileId` を一切含めない（§5.2 参照）。
   - **`downloadCoverFile(fileId, { maxBytes }, signal?)`**: `downloadBackup` と同一の `GET .../files/{fileId}?alt=media`（`404` → `NOT_FOUND`）＋ `Content-Length` ＆ `ReadableStream.getReader()` 逐次 `maxBytes` 上限遮断を適用する（パック取得時は `5 MiB`、マニフェスト取得時は `20 MiB`）。
   - **`deleteCoverFile(fileId, signal?)`**: `deleteBackup` と同一の `DELETE`（`2xx` / `404` 冪等成功）。
6. **エラーマッピングとリトライ制御**:
   - **事前セッション・スコープ確認**: リクエスト前に `authBridge.getCachedSession()`（未保持時は `getSession()`）を確認し、`session === null` の場合は `CloudBackupError("UNAUTHORIZED")`、`session.hasAppDataScope === false` の場合は通信せず `CloudBackupError("SCOPE_REQUIRED")` を送出する。キャッシュ未保持時の `getSession()` reject も `acquireAccessToken()` と共通の `mapGoogleAuthErrorToCloudBackupError` により `CloudBackupError`（`AUTH_CANCELLED` / `NETWORK_ERROR` / `UNAUTHORIZED`、`cause` 保持）へ正規化する（`R1-18`）。
   - **`401 Unauthorized`**: 未読ボディを `response.body?.cancel()` で解放し、`authBridge.getValidAccessToken({ forceRefresh: true, failedToken: token })`（Compare-and-Refresh ＋ Single-Flight）で更新後、**更新後セッションの `hasAppDataScope` を再検証**（`false` なら `SCOPE_REQUIRED` で停止、`null` なら `UNAUTHORIZED`）した上で **1 回のみ透過リトライ** する。再失敗・`AUTH_REQUIRED` 時は `CloudBackupError("UNAUTHORIZED")`。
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
  2. アップロード成功後、`listBackups` で同一 `kind` のファイル一覧を取得し、Drive の結果整合性による直前アップロード分の一時未反映および端末時計逆行時の自世代誤削除を防ぐため **戻り値の `uploaded.fileId` を重複排除マージした上で `toDelete` 候補から常に除外** し、他世代を `createdAt` 降順（同値時 `fileId` 降順）で整列して `keepCount - 1` 件を超過した最古ファイル群を `deleteBackup` 対象とする（`uploaded` ＋他世代 `keepCount - 1` 件を保持 / `R1-04`）。
  3. **`auto` 大幅減少ガード（`R1-01`）**: `kind === "auto"` かつ削除対象が 1 件以上存在する場合、直前最新既存 `auto` 世代（`uploaded.fileId` 除く）の `counts`（`series`, `volumes`, `progress`）と比較し、**いずれかの項目で既存値が正（`> 0`）かつ新値がその `50%` 未満（`BACKUP_AUTO_ROTATION_SHRINK_RATIO = 0.5`）** であれば旧世代の削除をスキップし、非機密 `warn` ログ（数値と `reason=count-drop-guard` のみ。作品名・`includesSecretWings` 等は非出力）を記録する。`manual` は意図的な整理・巻き戻し・シークレット除外切替があり得るため対象外とする。また直前最新世代との比較とすることで、意図的な蔵書縮小やシークレット除外切替が続く際の恒久的なローテーション停止を回避する。
  4. 超過分削除や `listBackups` が一時失敗した場合は `diagnosticLogger.warn("backup", ...)` を記録した上で、**新規アップロード自体は成功として扱う**（次回ローテーション時に自動再掃除）。

### 4.2 `CloudBackupScheduler` インターフェース・プリエンプション・空/異常 DB ガード

```ts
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
  /** サインアウト・アカウント切替・Drive 0 件確認時に前回成功ベースラインをクリアする（R1-03）。`onlyIfIdle: true` 指定時は進行中ジョブ（`activeJobPromise !== null`、`phase: "running"` 遷移前含む）がある場合に中断・クリアせず即 `return` する。 */
  clearLastSuccess(options?: { readonly onlyIfIdle?: boolean }): Promise<void>;
}
```

- **一時停止理由（`pauseReasons` 集合）**:
  `"reader" | "drive-sync" | "storage-maintenance" | "unauthenticated" | "missing-scope" | "test-harness"`
  - `SCR-03` リーダー表示中（`AppShell` `useLayoutEffect` で `"reader"`）、Drive 同期実行中（`"drive-sync"`）、手動キャッシュクリア／ルート解除 `coverBlob` 解放／**クラウドバックアップ復元実行中**（`"storage-maintenance"`）、未連携時（`"unauthenticated"`）、`hasAppDataScope === false` 時（`"missing-scope"`）、WebDriver E2E 既定（`"test-harness"`、`sessionStorage["exLibris:test:cloudBackupAutoRun"] === "1"` で解除）は自動バックアップを停止・中断する。
  - **自動配線契約（`ServiceProvider` / `AppShell` / `SettingsPage`）**:
    - `googleAuthBridge.subscribeSession`（および初回 `getSession()`）：`session === null` → `pause("unauthenticated")`、`session !== null && !session.hasAppDataScope` → `resume("unauthenticated") + pause("missing-scope")`、`session.hasAppDataScope === true` → 両理由解除の上 `requestAutoBackup("app-resume")`。また、直前アカウント識別キー（`session.email`）が非 `null` かつ変化した場合（サインアウト・別 Google アカウント切替のみ。初回起動時の `null -> key` および同一アカウント更新では非実行）に `cloudBackupScheduler.clearLastSuccess()` を呼び出し（失敗時は非機密 `warn` `reason=clear-baseline-failed`）、別アカウントでの偽陽性「保存済み」・`skipped-unchanged` を防止する（`R1-03`）。`clearLastSuccess()` は同期先頭で `baselineEpoch` を加算して進行中 `auto` ジョブを中断し、`uploadAndFinalize()`（`recordBackupSuccess()` 前後・`rotateBackups()` 後）では `signal.aborted` ではなく `baselineEpoch !== capturedBaselineEpoch || disposed || activeJobId !== jobId` でガードすることで、進行中 `auto` / `manual` ジョブによる旧 `lastSuccess*`・`phase: "completed"` の書き戻しと不要なローテーションを抑止しつつ、同一アカウントでの `pause("reader")` による重複アップロードを回避する。
    - `useDriveSyncStateStore`（`useBackgroundSchedulerResync` と同型）：`phase === "syncing"` で `pause("drive-sync")`、`wasSyncing = prevPhase === "syncing"` から **`"syncing"` 以外の全状態（`completed` / `idle` / `error`）へ遷移した時点で無条件に `resume("drive-sync")`** を呼び出し、`completedSyncCount` が増加かつ `lastResult?.mode !== "skipped-no-roots"` のときのみ `requestAutoBackup("drive-sync-completed")` を呼ぶ。
    - `AppShell`：`prevRouteNameRef` で直前ルートを追跡し（初期マウント `/` での誤発火を防止）、`"reader-volume"` → 非リーダー遷移時のみ `resume("reader") + requestAutoBackup("reader-exit")` を呼ぶ（`"reader-local"` 離脱時は `resume("reader")` のみ）。
    - `SettingsPage`：`handleRemoveRoot`・`handleConfirmClearStorageCache`・**`handleConfirmRestoreBackup`** において、`coverExtractionScheduler.pause("storage-maintenance")`（復元時は `metadataEnrichmentScheduler.pause("storage-maintenance")` も併用）と対で `cloudBackupScheduler.pause("storage-maintenance")` を呼び、`finally` 内で `isMountedRef` 非依存かつ無条件に全スケジューラの `resume("storage-maintenance")` を呼び出す。
- **自動バックアップの評価契機（`requestAutoBackup(trigger)` / `notifyDataChanged()`）**:
  1. `drive-sync-completed`（Drive 同期完了、`skipped-no-roots` 除く）
  2. `reader-exit`（`SCR-03` `/read/volume/:volumeId` からの離脱時。ローカル一時 ZIP `/read/local` は `vol:*` 非変更のため対象外）
  3. `data-changed`（ルート追加/有効切替/書誌連携切替/シークレット切替/館メタ設定更新/ルート解除・書誌編集/候補適用/ロック・代表表紙/表紙設定・作品別プリセット/リーダー既定設定・コレクション編集/所属変更・しおり作成/更新/削除）
  4. `app-resume`（起動時初回評価完了後・`visibilitychange(visible)`・`online` 復帰時）
- **スロットリング・`mutationSeq` ダーティフラグ保持・重複抑止**:
  - `requestAutoBackup` 受付時（`pause` 中・`autoBackupEnabled === false` 中含む）に単調増加カウンタ **`mutationSeq`** を加算し、および **`pause` による予約済みデバウンス／トレーリングタイマー破棄時** に無条件で **`hasPendingAutoBackup = true`（ダーティフラグ）** を保持しつつタイマーを破棄する。その後 `resume` により **`pauseReasons.size === 0 && autoBackupEnabled === true && hasPendingAutoBackup === true`** を満たした時点で自動的にデバウンス評価を再スケジュールする。
  - `runAutoJob()` / `runManualJob()` は `readBackupSource()` 直前に `capturedMutationSeq = this.mutationSeq` を捕捉し、`uploadAndFinalize()` および `skipped-unchanged` では **`this.mutationSeq === capturedMutationSeq` のときのみ** `hasPendingAutoBackup`・`pendingRescheduleAfterJob`（および手動時の予約タイマー）をクリアする。不一致の場合はダーティ状態・再予約フラグ・新規タイマーを維持して後続変更を再評価する（`R1-09`）。復元ベースライン反映 `applyRestoredBaseline`・`dispose()` / `resetForTest()` では無条件クリアする。
  - デバウンス **`5,000ms`**（短時間の連続編集を 1 回へ集約）の後に評価する。
  - 前回成功時刻から **`15 分`（`900,000ms`）未満** の場合は即実行せず、残り時間 **`remainingMs = Math.min(BACKUP_AUTO_MIN_INTERVAL_MS, Math.max(0, BACKUP_AUTO_MIN_INTERVAL_MS - (now - lastSuccessAt)))`**（端末時計の巻き戻りクランプ保護付き）後のトレーリングタイマーを 1 本だけ予約する。
  - 実行時にシリアライズ＆SHA-256 `contentHash` を算出し、`lastSuccessContentHash` と一致する場合は **通信ゼロ（`skipped-unchanged`）** で終了する（`AC-BK-05` 維持）。別経路（`SCR-04` の一覧取得等）で Drive 上バックアップ 0 件を確認した場合は `clearLastSuccess()` を呼び出して `lastSuccess*` を同期クリアできる（`R1-03`）。
- **空 DB / 異常 DB / ベースライン未確立保護ガード**:
  - `getStorageHealth().phase !== "ready" || healthKind !== "healthy"` の場合は `STORAGE_UNHEALTHY` とする。
  - 抽出前のアクティブ件数（`deletedAt === null`）`roots === 0 && series === 0`、**またはシークレット館除外後のアクティブ件数（`deletedAt === null`）`activeRoots === 0 && activeSeries === 0`** の場合は `EMPTY_DB_SKIPPED` として空・Tombstone のみのバックアップ作成を防止する。
  - **自動実行 vs 手動実行の扱い分離**: 自動実行時の `STORAGE_UNHEALTHY` / `EMPTY_DB_SKIPPED` は非エラー（`phase` を `"error"` にせず `info` ログのみ）、手動実行時は `status: "skipped-unhealthy" | "skipped-empty-db"` と `errorCode` を返却し UI で `role="alert"` 表示する。**`EMPTY_DB_SKIPPED` の UI 文言はシークレット館の有無を推測させない中立表現（例: `「バックアップ対象データがありません」`）とする**。
  - **ベースライン未確立時の自動バックアップ抑止（`R1-01`）**: 自動実行時に `isExtractedDbEmpty()` 通過後かつ `settings.lastSuccessContentHash === null`（当端末でベースライン未確立）の場合、`listBackups(signal)` で Drive 上の既存 `auto` 世代を確認する。既存 `auto` 世代が存在する場合（`reason=baseline-missing`）、または `listBackups(signal)` が非 `AbortError` で失敗した場合は、安全側としてアップロード・ローテーション削除を抑止する（非エラー `phase: "idle"`・`warn` ログ記録・`status: "skipped-paused" | "error"`）。なお `reason=baseline-missing` 抑止時は `this.mutationSeq === capturedMutationSeq` であれば `hasPendingAutoBackup`・`pendingRescheduleAfterJob` をクリアし（不要な `resume` 再評価を防止）、一時障害（`listBackups()` 失敗）時は維持する。手動実行または復元によるベースライン確立後に自動バックアップを再開する。`lastSuccessContentHash !== null` の通常評価では `listBackups()` を呼ばないため `AC-BK-05` の通信ゼロ契約を損なわない。
- **単一実行排他（Single-Flight）・手動優先・ジョブ世代ガード**:
  - 同時に複数のバックアップ処理を実行しない。単調増加する `activeJobId` で実行ジョブを識別し、`Abort` された先行ジョブの `catch` / `finally` が後続手動ジョブの `phase: "running"` や結果を上書きしないことを保証する。
  - 自動バックアップ実行中に `runManualBackup()` が呼び出された場合は、進行中の自動バックアップ用 `AbortController` を中断し完了を待機してから、`disposed` および **`pauseReasons.has("storage-maintenance")` を再検証した上で（`R1-08`）** 新 `activeJobId` で手動バックアップを開始する。`pauseReasons.has("storage-maintenance")` の間は復元／キャッシュクリア／ルート解除との競合を防ぐため `{ status: "skipped-paused" }` を返却する（既に開始済みの手動ジョブは `waitForIdle()` で完了まで待機する）。
  - `runManualJob()` の `isJobStale` 早期復帰および `AbortError` 捕捉時にも、現ジョブかつ非 `disposed` であれば共通ヘルパで `{ phase: "idle", activeKind: null }` へ復帰させ、`phase: "running"` の残留を防ぐ（`R1-17`）。
  - 手動バックアップ成功時は `cloudBackupSettingsRepository.recordBackupSuccess(...)` を更新し、`mutationSeq === capturedMutationSeq` のときのみ予約中の自動デバウンス／トレーリングタイマーおよび `hasPendingAutoBackup` をクリアする。
- **LWW `updatedAt` 非汚染**: バックアップの読み取り・圧縮・アップロードはいずれの業務テーブル（`driveSyncRoots`, `series`, `volumes`, `readingProgress`, `collections`, `seriesCollections`, `bookmarks`）の `updatedAt` / `deletedAt` も変更しない。

### 4.3 原子的復元・事前検証・事後整合契約（`cloudBackupRestore.ts` / `#301`）

```ts
export interface CloudBackupRestoreResult {
  readonly counts: CloudBackupCounts;
  readonly schemaVersion: 1;
  readonly appVersion: string;
  readonly kind: CloudBackupKind;
  readonly createdAt: number;
  readonly byteSize: number;
  readonly contentHash: string;
  readonly durationMs: number;
}
```

1. **復元前健全性ガード**:
   - `storageHealth.phase !== "ready"`（`"initializing"` および `"error"` 含む）または `storageHealth.healthKind === "db-error" || storageHealth.healthKind === "migration-error"` の場合は通信・DB 書込を行わず `CloudBackupError("STORAGE_UNHEALTHY")` を送出する。
   - `storageHealth.phase === "ready"` かつ `healthKind === "empty-while-linked"` または `healthKind === "healthy"`（空 DB / 非空 DB 上書き双方）は復元を許可する。
   - 対象メタデータの `schemaVersion !== BACKUP_SCHEMA_VERSION` の場合は通信を行わず `CloudBackupError("UNSUPPORTED_SCHEMA")` を送出する。
2. **ダウンロード・展開・厳格バリデーション**:
   - `driveAppDataClient.downloadBackup(metadata.fileId, signal)`（逐次 20 MiB 圧縮上限ガード）→ `decompressAndParseBackup(bytes)`（逐次 50 MiB 展開爆弾ガード・Prototype Pollution 防御・`schemaVersion` 検証・SHA-256 `contentHash` 再計算一致検証）を実行する。
   - 続けて `validateBackupDataForRestore(payload.data)` により以下を DB 書込前に検査し、違反時は既存 DB へ一切触れず `CloudBackupError("PAYLOAD_INVALID")` を送出する：
     - 7 テーブル各主キーの重複チェック（`driveSyncRoots.folderId`, `series.id`, `volumes.id`, `readingProgress.targetKey`, `collections.id`, `seriesCollections.id`, `bookmarks.id`）
     - `volumes.driveFileId` のユニーク重複チェック（Dexie `&driveFileId` 制約整合）
     - `defaultReaderSettingsJson !== null` 時：禁止キー（`__proto__`, `constructor`, `prototype`）再帰拒否付き `JSON.parse` でプレーンオブジェクトであることを検証し、かつ `parseStoredDefaultReaderSettingsBundleJson(raw)` が非 `null` を返すこと（`v1` / `v2` / `v3` 後方互換維持）
3. **単一 Dexie `"rw"` トランザクションによる原子的置換／非シークレット復元時マージ**:
   - 対象テーブル：`[driveSyncRoots, series, volumes, readingProgress, collections, seriesCollections, bookmarks, syncMeta]`（Dexie `version(5)` 維持）。
   - **`payload.includesSecretWings === true`（完全置換）**: `driveSyncRoots`・`series`・`volumes`・`collections`・`seriesCollections`・`bookmarks` を `clear()` し、`readingProgress` は **`where("targetKey").startsWith("vol:").delete()`** で Drive 進捗のみ削除した上で（`local:*` 一時履歴は完全保持）、`volumes` 各レコードを `{ ...volume, coverBlob: null, coverStatus: "pending", coverUpdatedAt: null }` へ正規化（UUID・`coverCropMode`・`coverPageIndex`・`isTrashed`・`addedAt`・`updatedAt` 保持）して全 7 テーブルを `bulkPut` する。
   - **`payload.includesSecretWings === false`（ローカルシークレット館保持マージ）**: 同一 `"rw"` トランザクション内でまず対象 7 テーブルのローカル状態（`readingProgress` は `vol:*` のみ、`volumes` は `each()` で軽量メタ項目 `id`/`seriesId`/`rootFolderId`/`driveFileId`/`isTrashed` のみ）を読み取り、非保持キーのみ **`bulkDelete` した後に投入対象のみ `bulkPut`** する（保持対象のシークレット巻 `coverBlob`/`coverStatus`/`coverUpdatedAt` 等を一切削除・再書込・全件メモリ保持しない）。シークレット館が 0 件でも破損スマート棚の保護は同様に適用する：
     - `driveSyncRoots`: `isSecret === 1`（Tombstone 含む）の集合 `secretRootIds` を保持する。同一 `folderId` がペイロードに含まれる場合も **ローカル優先**（`isSecret: 1` 維持）とする。
     - `volumes`: `secretRootIds.has(rootFolderId)` のローカル巻を `coverBlob`/`coverStatus`/`coverUpdatedAt` ごと完全保持する。ペイロード巻のうち `secretRootIds.has(rootFolderId)`・保持巻 `id` 衝突・保持巻 `driveFileId` ユニーク制約衝突のいずれかに該当する行はローカル優先でスキップし（`&driveFileId` ConstraintError 防止）、それ以外のみ `coverBlob: null, coverStatus: "pending", coverUpdatedAt: null` で投入する。
     - `readingProgress`（`vol:*` のみ）/ `bookmarks`: `volumeId` が保持シークレット巻に含まれるローカル行を保持する。ペイロード行のうち保持主キー衝突・保持巻 `volumeId` 参照・上記スキップ巻 `volumeId` 参照のいずれかに該当する行はスキップする（`local:*` は対象外で完全保持）。
     - `series`: ローカルにシークレット巻を 1 冊以上持つシリーズのうち、ペイロードに存在しないシリーズ（シークレット専用およびバックアップ後に作成された混在シリーズ）はローカルのまま保持する。ペイロードにも存在するシリーズはペイロードメタデータを基本としつつ、`payload.deletedAt !== null && local.deletedAt === null && activeSecret > 0` の場合はアクティブなローカルシークレット巻を隠さないよう `deletedAt: null` を維持する。代表巻は全ペイロードシリーズ（ローカルシークレット巻 0 冊のシリーズ含む）で、`payload.representativeVolumeId !== null` がスキップ済み巻かつ統合後の所属 `seriesId` が `payload.id` と一致しない場合は **`null`** へ正規化する（ローカルの別シリーズシークレット巻への誤参照を防止）。一方 `payload.representativeVolumeId === null` の場合のみ、ローカルにシークレット巻が存在し、かつ `local.representativeVolumeId` が同一 `payload.id` に属する保持シークレット巻であれば復元し、そうでなければ `null` とする。
     - `seriesCollections` / `collections`: ローカルのシークレット専用シリーズおよびペイロード未収録のローカルシークレット含有シリーズに紐づく `seriesCollections` を保持する（同一 `id` 衝突時はローカル優先）。`collections` は `kind === "smart"` のうち `parseSmartFilterJson` で `status === "valid" && criteria.rootFolderId !== null && secretRootIds.has(criteria.rootFolderId)` または `status === "invalid"` の行をローカル優先で保持し、さらにペイロードに存在しない `kind === "manual"` 棚のうち保持対象の有効な（`deletedAt === null`）`seriesCollections` から参照される棚を参照整合維持のため保持する（ペイロードに同一 `id` の手動棚が存在する場合はペイロード優先）。
   - `syncMeta` は両モード共通で Drive 同期カーソル 4 キー（`driveStartPageToken`, `lastDriveSyncAt`, `syncedRootFolderIds`, `syncedFolderIds`）を削除し、`defaultReaderSettingsJson` が非 `null` なら `put`、`null` なら `delete` する。
   - **完全保持対象**: `zipIndexCache`・`readingProgress`（`local:*`）・`syncMeta['metadataSettingsJson']`（API キー）・`syncMeta['cloudBackupSettingsJson']`（バックアップ設定）には一切触れない。
   - **戻り値件数契約**: `restoreBackupPayloadToDatabase` は非機密原則および `appProperties`/`payload.contentHash` との 1 対 1 整合維持のため、マージ有無にかかわらず **`computeBackupCounts(payload.data)`（バックアップ本来の件数）** を返す（これにより UI 通知・`[backup]` ログ・`applyRestoredBaseline` からローカルシークレット館の有無や件数差が露出しない）。
   - トランザクション内で例外が発生した場合は Dexie が自動ロールバックし既存データを 100% 保持した上で `CloudBackupError("RESTORE_FAILED")` を送出する。
4. **事後整合・排他・セキュリティ保護**:
   - 復元呼び出し側は事前に `coverExtractionScheduler.pause("storage-maintenance")`・`metadataEnrichmentScheduler.pause("storage-maintenance")`・`cloudBackupScheduler.pause("storage-maintenance")`・**`coverBackupScheduler.pause("storage-maintenance")`**（`#324`）を呼び、**`await cloudBackupScheduler.waitForIdle()`** および **`await coverBackupScheduler.waitForIdle()`** で進行中バックアップ／表紙同期の終了を確認してからダウンロード／書込を行う（実行中は優先度 1 `isBackBlocked = true`）。
   - 復元成功時は `await cloudBackupScheduler.applyRestoredBaseline({ lastSuccessAt: metadata.createdAt, lastSuccessKind: metadata.kind, lastSuccessByteSize: bytes.byteLength, lastSuccessContentHash: payload.contentHash, lastSuccessCounts: restoredCounts })` を実行して直後の重複自動バックアップを抑止し（`restoredCounts` と `payload.contentHash` はいずれもバックアップ本来の値）、`useSecretModeStore.getState().hideSecretMode()`（`isSecretVisible = false`・`FLAG_SECURE` 整合）・`resetBookshelfUiState()`・`resetDriveSyncState()`・`resetReaderNavigationIntent()` を実行する。
   - **表紙差分パック段階復元の自動開始連携（`#324`）**: 復元成功後、`"storage-maintenance"` 解除前に `await coverBackupScheduler.schedulePostMetaRestore({ includeSecretBucket: payload.includesSecretWings })` を呼び出す。これにより `pendingCoverRestoreJson` が永続化され、かつ `coverExtractionScheduler.pause("cover-restore")` が先に設定されるため、`"storage-maintenance"` 解除直後に Drive ZIP 再抽出が割り込むことなく、裏（非ブロッキング、`isBackBlocked = false`）で表紙差分パック段階復元が自動開始する。
   - `DriveSyncEngine.sync()` は自動起動せず（`NFR-03` 準拠）、`coverExtractionScheduler.syncQueue()`・`metadataEnrichmentScheduler.syncQueue()`・`refreshStorageDiagnostics()`（`empty-while-linked → healthy` 自動復帰）を実行し、`finally` 内で `isMountedRef` 非依存かつ無条件に 4 スケジューラを `resume("storage-maintenance")` する。

---

## 5. 表紙 WebP 差分パックバックアップ・2 段階自動 GC・段階復元契約（`v0.8` `#324`）

### 5.1 設計方針とメタバックアップとの完全分離

1. **軽量メタ `.json.gz`（`schemaVersion: 1`）との非干渉**:
   - 既存のメタスナップショット（自動 3＋手動 2、約 1.56 MB / 5〜6 秒）へは表紙画像を一切同梱せず、表紙 WebP サムネイルは `appDataFolder` 上で別種別（`exLibrisType = "cover-manifest" | "cover-pack"`）の **最新 1 系統増分パック群** として管理する。
   - **対象範囲・優先順**: 抽出済み（`coverStatus === "ready" && coverBlob !== null`）かつ有効ルート所属・非ゴミ箱（`isTrashed === 0`）の **全有効巻** を常に対象とし、アップロード・復元ともに **シリーズ代表表紙（`tier: "rep"`）→ 残り収録巻（`tier: "other"`）** の順で優先処理する。
2. **UUID 非依存の表紙照合キー（`coverKey`）**:
   - `buildCoverFileFingerprint(md5Checksum, fileSize)`：`md5Checksum` が非空文字列なら `"md5:" + md5Checksum.trim()`、それ以外は `"size:" + String(fileSize)`。
   - `buildCoverKey({ driveFileId, md5Checksum, fileSize, coverCropMode, coverPageIndex })`：`${encodeURIComponent(driveFileId)}|${fingerprint}|${coverCropMode}|${coverPageIndex}`。
   - `volumes.id`（UUID）に依存しないため、メタバックアップ復元後・クリーン Drive 同期後・別端末同期のいずれでも同一ファイルかつ同一表紙設定の WebP を安全再利用でき、Drive 側ファイル更新やクロップ／ページ番号変更時は自動的に不一致＝再抽出＆差分追加となる。

### 5.2 バイナリパック（`ELCP` v1）・マニフェスト・不透明バケット分離契約（`coverPackFormat.ts`）

```ts
export const COVER_PACK_MAGIC = "ELCP" as const;
export const COVER_PACK_FORMAT_VERSION = 1 as const;
export const COVER_PACK_TARGET_MAX_BYTES = 4_194_304; // 4 MiB（multipart 5MB推奨＆WebViewヒープ安全圏）
export const COVER_PACK_HARD_MAX_BYTES = 5_242_880; // 5 MiB（送受信ハード上限）
export const COVER_PACK_MAX_SINGLE_ENTRY_BYTES = 2_097_152; // 2 MiB（単一表紙ガード）
export const COVER_PACK_MAX_HEADER_BYTES = 1_048_576; // 1 MiB
export const COVER_PACK_MAX_ENTRIES_PER_PACK = 2_000;
export const COVER_PACK_MIME_TYPE = "application/octet-stream" as const;

export const COVER_PACK_COMPACT_LIVE_RATIO = 0.5; // 有効エントリ率 50% 未満で再パック対象
export const COVER_PACK_TINY_MAX_BYTES = 524_288; // 512 KiB 未満を極小パックとみなす
export const COVER_PACK_TINY_COALESCE_MIN_COUNT = 3; // 同バケット・同ティアで 3 個以上溜まれば結合対象
export const COVER_PACK_COMPACT_MAX_PER_RUN = 2; // 1 同期あたり再パック上限

export const COVER_BACKUP_BATCH_MIN_COUNT = 100; // 4 MiB または 100 冊到達で即時バッチ送信
export const COVER_BACKUP_BATCH_COALESCE_MS = 2_000;
export const COVER_BACKUP_REMAINDER_DEBOUNCE_MS = 10_000;
export const COVER_BACKUP_MIN_INTERVAL_MS = 15 * 60 * 1_000;

export type CoverBackupBucket = "b0" | "b1"; // b0: 通常館, b1: シークレット館（不透明識別子）
export type CoverPackTier = "rep" | "other";
```

1. **カスタムバイナリパック形式（`ELCP` v1 / Base64 非経由・無圧縮）**:
   - WebP は既に不可逆圧縮済みのため再 gzip を行わず、Big-Endian `DataView` で以下の連続バイナリ構造とする：
     - `0..3`: 4 バイト ASCII マジック `"ELCP"`（`0x45 0x4c 0x43 0x50`）
     - `4..5`: `uint16` フォーマットバージョン（`1`；`0` は `PAYLOAD_INVALID`、`> 1` は `UNSUPPORTED_SCHEMA`）
     - `6..7`: `uint16` 予約フラグ（`0` 固定；非 0 は `PAYLOAD_INVALID`）
     - `8..11`: `uint32` `headerByteLength`（`1 .. COVER_PACK_MAX_HEADER_BYTES` かつ `12 + headerByteLength <= bytes.byteLength`）
     - `12 .. 12 + headerByteLength - 1`: UTF-8 JSON `CoverPackHeaderV1`（`{ format: "ex-libris-cover-pack", schemaVersion: 1, packId, tier, createdAt, entries: [{ coverKey, byteOffset, byteLength, sha256 }] }`、`parseJsonRejectingForbiddenKeys` で Prototype Pollution 遮断）
     - `12 + headerByteLength .. EOF`: 生 `image/webp` バイト列の連結（コピーレス `Uint8Array.subarray` 抽出）
   - 梱包時は累積サイズが `COVER_PACK_TARGET_MAX_BYTES`（`4 MiB`）を超える直前でパックを区切る（単一表紙が `COVER_PACK_MAX_SINGLE_ENTRY_BYTES`［`2 MiB`］または `0` バイトの場合はスキップし非機密 `warn` 記録）。
   - 展開時はヘッダ・境界重複なし検証に加え、**エントリ単位の SHA-256 一致検証**を行う。個別エントリのハッシュ不一致や 0 バイト破損はその 1 冊のみ安全スキップ（非機密 `warn` `reason=entry-hash-mismatch`）し、同一パック内の他正常巻は復元継続する。
2. **表紙マニフェスト（`CoverManifestPayloadV1` / `.json.gz`）**:
   - `{ format: "ex-libris-cover-manifest", schemaVersion: 1, bucket: "b0" | "b1", updatedAt, packs: [{ packId, fileId, tier, byteSize, totalEntryCount, sha256, createdAt }], entries: [{ coverKey, packId, byteSize, sha256 }] }` を `backupCompression.ts`（圧縮 `20 MiB` / 展開 `50 MiB` ガード）で gzip 保存する。
   - **不透明バケット分離 ＆ 非漏洩契約（`AC-BS-38`）**:
     - 通常館（`isSecret === 0`）を `"b0"`、シークレット館（`isSecret === 1`）を `"b1"` へ物理分離する。
     - ファイル名は `ex-libris-cover-manifest-${bucket}-${updatedAt}-${shortId}.json.gz` および `ex-libris-cover-pack-${bucket}-${tier}-${packId}.bin` とし、ファイル名・Drive `appProperties`・診断ログのいずれにも `"secret"` 文字列や `driveFileId`・作品名・バケット別件数内訳を一切含めない。
     - Drive `appProperties`（非機密 ASCII のみ、Drive v3 30 キー / 124 UTF-8 bytes 制限内）：
       - マニフェスト（8 キー）：`exLibrisType: "cover-manifest"`, `schemaVersion: "1"`, `bucket`, `updatedAt`, `entryCount`, `packCount`, `totalPackBytes`, `contentHash`
       - パック（8 キー）：`exLibrisType: "cover-pack"`, `schemaVersion: "1"`, `bucket`, `tier`, `packId`, `createdAt`, `entryCount`, `sha256`
   - **Upload-Before-Delete 原子的マニフェスト更新 ＆ 孤立ファイル掃除**:
     - パック送信成功ごとに新マニフェストを **先にアップロード** し、成功後に旧マニフェストファイルを削除（404 冪等）する。万が一途中終了で同バケットに複数マニフェストが並存した場合は `updatedAt` 降順（同値時 `fileId` 降順）で最新を採用し、次回同期で旧マニフェストおよび最新マニフェスト未参照の孤立 `cover-pack` ファイルを掃除する。

### 5.3 `CoverBackupSchedulerCore` 契約（適応バッチ自動アップロード・2 段階自動 GC・シークレット自動パージ・動的優先段階復元・手動削除）

```ts
export type CoverBackupPauseReason =
  | "reader"
  | "drive-sync"
  | "storage-maintenance"
  | "unauthenticated"
  | "missing-scope"
  | "offline"
  | "test-harness";

export type CoverBackupPhase =
  "idle" | "uploading" | "restoring" | "deleting" | "paused" | "error";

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
```

1. **適応的バッチ自動アップロード ＆ レジューム**:
   - `coverBackupEnabled === true` かつ `storageHealth === "healthy"` かつ `pauseReasons.size === 0` かつ `pendingRestore === false` のときに動作する（`EMPTY_DB_SKIPPED` / 非 `healthy` DB ガード・全業務テーブル `updatedAt` 非汚染はメタバックアップと同一原則）。
   - **ヒープ保護走査**: Dexie `volumes` 走査時は `coverBlob.arrayBuffer()` を一括展開せず、まずカーソル（`.each()`）で軽量メタ＋`coverBlob.size` のみを集めて未退避 `coverKey` と合計サイズを算出し、ローカルキャッシュ（`coverBackupLocalManifestJson`）と一致して差分ゼロなら **通信ゼロ** でスキップする（初回またはキャッシュ未保持時のみリモート最新マニフェストを取得してキャッシュ構築）。
   - **発火条件**:
     - 未退避の抽出済み表紙が **`COVER_PACK_TARGET_MAX_BYTES`（`4 MiB`）以上 または `COVER_BACKUP_BATCH_MIN_COUNT`（`100` 冊）以上** に達した場合は、`2s` の短時間コアレス後に抽出中であっても代表巻（`rep`）優先で `4 MiB` パック単位のバックグラウンド並走送信を行う。
     - それに満たない端数増分は、`CoverExtractionScheduler` が非稼働（`phase === "idle" || phase === "paused"` または `pendingCount === 0`）になった後、`10s` デバウンス（`COVER_BACKUP_REMAINDER_DEBOUNCE_MS`）および前回成功から `15m` 最小間隔（`COVER_BACKUP_MIN_INTERVAL_MS`、時計逆行クランプ付き）を経て 1 差分パック送信する。
   - **1 パック毎コミットによる完全レジューム**: 1 パック（最大 `4 MiB`）を組み立てて `uploadCoverFile` → 新マニフェスト送信 → ローカルキャッシュ＆`lastCoverBackup*` 更新 → 旧マニフェスト削除を 1 サイクルとし、途中で `"reader"`・`"offline"`・アプリ終了で中断しても完了済みパックは確定済みのため次回は残り巻から再開する。
2. **シークレット館 `ON → OFF` 自動パージ（`includeSecretWings === false`）**:
   - `includeSecretWings === false` の場合、`"b1"` バケットへの新規アップロードは一切行わず、次回表紙同期（設定トグル `ON → OFF` 切替直後の自動評価および手動同期）時に `appDataFolder` 上の `"b1"` マニフェストおよび `"b1"` パックをすべて削除し、ローカルの `"b1"` キャッシュを消去する（ローカル IndexedDB のシークレット館 `coverBlob` には一切触れない）。
3. **2 段階自動 GC ＆ 極小パック結合（コンパクション）**:
   - 各バケットの同期末尾で、現在有効なローカル巻集合（`isTrashed === 0 && enabledRoot` 所属、または有効ルートに存在する巻）の `coverKey` とマニフェストを照合して削除済み／設定変更済みエントリをマニフェストから除外し、以下 2 段階で整理する：
     - **第 1 段階（孤立パック即時削除）**: マニフェスト内参照件数 `liveEntryCount === 0` となったパック（および Drive 上に孤立残留した未参照パック）は新マニフェスト確定後に即時 `deleteCoverFile` で削除する。
     - **第 2 段階（劣化・極小パック自動再パック）**: `liveEntryCount / totalEntryCount < 0.5`（`COVER_PACK_COMPACT_LIVE_RATIO`）の劣化パック、または同バケット・同ティアで `512 KiB` 未満の極小パックが `3` 個以上あるグループを対象に、**1 同期あたり上限 `2` パック（または極小結合上限 `4 MiB`）** まで再パックする。再パック時はローカル IndexedDB に同一 `coverKey` の `coverBlob` が存在すれば通信ゼロで再利用し、ローカル未保持エントリのみ元パックを `downloadCoverFile` で取得して新パックをアップロード→新マニフェスト確定→旧パック削除（Upload-Before-Delete）する。
4. **動的優先段階復元 ＆ `CoverExtractionScheduler` 調停 ＆ 再起動レジューム**:
   - **起動契機**: ①メタ復元完了直後（`schedulePostMetaRestore({ includeSecretBucket: payload.includesSecretWings })`）、②未完了 `pendingCoverRestoreJson` 保持状態でのアプリ再起動・オンライン復帰・フォアグラウンド復帰 `visibilitychange(visible)`（`hydrateAndResume()`）、③`SCR-04` の手動「クラウドから表紙を復元」ボタン（`startManualRestore()`、`includeSecretBucket = settings.includeSecretWings`）。なお `StorageCacheClearModal`（キャッシュクリア）実行時は `coverBackupScheduler.clearPendingRestore()` で DB・オンメモリ状態・`"cover-restore"` ポーズ・スナップショットを原子消去し自動パック復元を行わない。
   - **排他調停**: 段階復元中は `coverExtractionScheduler.pause("cover-restore")` を保持して Drive ZIP 再抽出を抑止する。
   - **動的パック優先順**: 対象バケット（`"b0"`、および `includeSecretBucket === true` 時のみ `"b1"`）の最新マニフェストを取得し、ローカルの有効 `coverStatus === "pending"` 巻と `coverKey` 照合して必要パック一覧を構築した上で、毎回次の 1 パックを以下の優先順で動的選択する：
     1. **最優先（可視巻パック）**: `SCR-01` / `SCR-02` の `useViewportVolumeObserver` から通知された現在の `activeViewportIds` の未復元巻を 1 冊以上含むパック（一致巻数降順 → `rep` 優先）。
     2. **第 2 優先（代表巻パック）**: `tier === "rep"` の未取得パック。
     3. **第 3 優先（残り収録巻パック）**: `tier === "other"` の未取得パック。
   - **1 パック毎の原子的反映 ＆ リアルタイム UI 反映**: パックを `downloadCoverFile(fileId, { maxBytes: COVER_PACK_HARD_MAX_BYTES })` → `extractVerifiedCoverPackEntries` で展開・検証し、`VolumesRepository.applyRestoredCoversBatch(matchedEntries)`（単一 Dexie `"rw"` トランザクション、CAS ガード、`volumes.updatedAt` 非汚染）で DB 反映した直後に `coverExtractionScheduler.notifyVolumesRestored(appliedEvents)` を呼んで本棚・詳細・設定へ即時反映する。
   - **フォールバック ＆ 中断耐性**: 個別パックが `NOT_FOUND` / `PAYLOAD_INVALID` / `UNSUPPORTED_SCHEMA` の場合は非機密 `warn` を記録して当該パックのみスキップし、全パック処理完了（またはユーザーの「中止/スキップ」`cancelActiveOperation()`）時点で `pendingCoverRestoreJson` を削除 → `await coverExtractionScheduler.syncQueue()` → `coverExtractionScheduler.resume("cover-restore")` を実行し、未復元・欠落・破損巻のみ通常の Drive 抽出へ安全フォールバックする。一時障害・オフライン・`"reader"` プリエンプション時は `pendingCoverRestoreJson` を保持したまま中断し、復帰時に未取得パック（既に `ready` になった巻を除く）から自動レジュームする。
5. **クラウド表紙データ手動削除（`deleteAllCloudCovers({ disableAutoUpload })`）**:
   - `SCR-04` 確認モーダル（`CoverBackupDeleteModal`）確定時に優先度 1 `isBackBlocked = true` 下で実行する。
   - 進行中の表紙アップロード／復元を中断待機（`waitForIdle()`）した上で `pendingCoverRestoreJson` を削除（`"cover-restore"` 解除）、`disableAutoUpload === true` なら `cloudBackupSettingsRepo.setCoverBackupEnabled(false)` を保存し、`appDataFolder` 上の **全バケット（`"b0"` / `"b1"` 双方）の `cover-manifest` および `cover-pack` ファイルを全削除**する（既存の軽量メタ `.json.gz`［`exLibrisType = "backup"`］およびローカル `volumes.coverBlob` には一切触れない）。最後に `coverBackupLocalManifestJson` と `lastCoverBackup*` をクリアする。
6. **実行環境・プリエンプション配線（`ServiceProvider` / `AppShell` / `SettingsPage`）**:
   - `AppShell` `useLayoutEffect` で `/read/local`・`/read/volume/:volumeId` 滞在中は `coverBackupScheduler.pause("reader")`（進行中パック送受信を同期 `abort()`）、非リーダー復帰時に `resume("reader")`。
   - `ServiceProvider` で `googleAuthBridge`（未連携 `"unauthenticated"`・権限不足 `"missing-scope"`・アカウント切替/サインアウト時 `clearLocalStateForAccountChange()`）、`driveSyncStateStore`（`"drive-sync"`）、`window` `"offline"` / `"online"`（`"offline"`＋待機中 `pendingRestore` 自動再開）・`document` `"visibilitychange"`（`visible` 時の待機中 `pendingRestore` 自動再開）、および WebDriver 環境既定 `"test-harness"`（`window.__exLibrisServices.setTestCoverBackupAutoRun(true)` で解除）を自動配線する。
   - `SettingsPage` のルート解除・キャッシュクリア・メタ復元では `coverBackupScheduler.pause("storage-maintenance")` ＆ `finally` 無条件 `resume("storage-maintenance")` を適用する（キャッシュクリア時は `await coverBackupScheduler.clearPendingRestore()` により DB マーカー・オンメモリ状態・`"cover-restore"` ポーズ・スナップショットを原子消去する）。

---

## 6. 非機密診断ログ契約（`scope: "backup"`）

`diagnosticLogger` の `"backup"` スコープに記録してよい情報は以下の **数値・固定コードのみ** とする：

- **許可**: `kind`（`auto` / `manual`）、`trigger`、`schemaVersion`、`counts`（テーブル別整数件数）、`rawBytes`、`compressedBytes`、`deletedCount`、`uploadedPacks`、`uploadedCovers`、`restoredPacks`、`restoredCovers`、`compactedPacks`、`deletedPacks`、`skippedCovers`、`durationMs`、`reason` / `errorCode`
- **禁止**: 作品タイトル、フォルダ名、著者名、タグ、しおりメモ本文、OAuth トークン、Google Books API キー、`driveFileId`、`coverKey`、`isSecret` 館の存在有無、`includesSecretWings` フラグ、バケット識別子（`"b0"` / `"b1"`）およびバケット別内訳

---

## 7. 受け入れ条件（`AC-BK-xx`）

|   AC ID    | 受け入れ条件                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| :--------: | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `AC-BK-01` | `backupFormat.ts` が `schemaVersion: 1` のエンベロープへ対象 7 テーブル（`volumes` は `coverBlob`/`coverStatus`/`coverUpdatedAt` 除外、`readingProgress` は `vol:*` のみ、Tombstone 込）と検証済み `defaultReaderSettingsJson`（不在/`null` は警告なし `null`、非 `null` 破損値は `logStorageCorruption`［`action: "skipped"`］記録の上 `null` フォールバック）を抽出し、`metadataSettingsJson`・同期カーソル・`local:*`・`cloudBackupSettingsJson`・トークンを完全除外する。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `AC-BK-02` | `includesSecretWings === false` 指定時にシークレット館ルート・所属巻・関連 `readingProgress`/`bookmarks`・シークレット専用シリーズ・混在シリーズのシークレット `representativeVolumeId`（`null` 正規化）・関連 `seriesCollections`・シークレット館スコープ／破損 `smartFilterJson` のスマート `collections` を漏れなく除外し、参照整合と非漏洩（`appProperties`・診断ログ非出力含む）を保証する。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `AC-BK-03` | `backupCompression.ts` が展開前 20MiB 圧縮上限検査、および `CompressionStream`/`DecompressionStream` 優先・`fflate`（`gzipSync` / ストリーミング **`Gunzip`**）フォールバックの逐次累積 50MiB 上限中断（zip bomb ガード）で gzip 往復を保証し、超過入力を `PAYLOAD_INVALID` で拒否する。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `AC-BK-04` | `parseBackupEnvelope` / `decompressAndParseBackup` が `__proto__`/`constructor`/`prototype` 汚染キーの即時拒否（`PAYLOAD_INVALID`）、非プレーンオブジェクト・非整数 `schemaVersion`・`contentHash` 不一致・`readingProgress` 値域違反（`db-schema.md §3.3` 整合）（`PAYLOAD_INVALID`）、および未知整数 `schemaVersion !== 1`（`UNSUPPORTED_SCHEMA`）を厳格拒否する（`#301` 共用）。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `AC-BK-05` | `computeBackupContentHash` が配列順序非依存・ネスト `externalIds` 含む固定キー順・`createdAt`/`kind` 非依存・`includesSecretWings` 依存の決定的 SHA-256 64 桁 hex を返し、無変更時の自動バックアップを通信ゼロでスキップする。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `AC-BK-06` | `GoogleDriveAppDataClient` が `CapacitorHttp.enabled: false` 下で `listBackups`（`exLibrisType='backup'` クエリ分離・ページング・破損個別スキップ・`size` 数値化）・`uploadBackup`（バイナリ安全 `multipart/related`・非機密 13 キー `appProperties`［`seriesCollectionCount` 込］）・`downloadBackup`（`?alt=media`・`404`→`NOT_FOUND`・`Content-Length` ＆ ストリーム逐次 20MiB 上限遮断）・`deleteBackup`（`404` 冪等）および表紙ファイル 4 API（`listCoverFiles` / `uploadCoverFile`［`5 MiB`/`20 MiB` ガード］ / `downloadCoverFile`［逐次 `maxBytes` 遮断］ / `deleteCoverFile`）を実装し、事前/再取得後スコープ再検証・`401` Single-Flight 更新リトライ・`403` `SCOPE_REQUIRED` 非リトライ・`429`/`5xx` 指数バックオフを満たす（`#300` / `#301` / `#324`）。                                                                                                                                                                                                                                                                  |
| `AC-BK-07` | 世代ローテーションが自動最新 3 世代・手動最新 2 世代を別枠管理し、新規アップロード成功後に直前 `fileId` を重複排除マージかつ `toDelete` から常に除外して（時計逆行保護）、同種別の超過最古分のみを削除する。`auto` 削除時は直前最新既存 `auto` 世代比で `series`/`volumes`/`progress` の正値が 50% 未満へ大幅減少した場合に削除をスキップ＋非機密 `warn` 記録する（`manual` は対象外、アップロード失敗時は既存全保持、旧分削除失敗時は `warn` ログのみで成功扱い）。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `AC-BK-08` | `CloudBackupSchedulerCore` が 6 種 `pauseReasons` によるプリエンプション（`drive-sync` エラー終了時の無条件解除・自動中断待機後の `storage-maintenance` 再検証含む）、`mutationSeq` によるダーティフラグ保持、5s デバウンス、15m 最小間隔（時計逆行クランプ）、`activeJobId` 世代ガード付き手動優先中断（`runManualJob` abort/stale 時の `idle` 復帰含む）、`waitForIdle()` / `applyRestoredBaseline()` / `clearLastSuccess()`、ベースライン未確立かつ既存 `auto` 世代存在時または `listBackups()` 失敗時の自動抑止、アクティブ件数ベースの空 DB / 非 `healthy` DB ガード（auto サイレント / manual エラー返却分離）、および全業務テーブル `updatedAt` 非汚染を保証する。                                                                                                                                                                                                                                                                                                                                                            |
| `AC-BK-09` | `CloudBackupSettingsRepository` が `syncMeta['cloudBackupSettingsJson']`（`version: 1`、既存 `v0.7` レコードの `coverBackupEnabled`/`lastCoverBackup*` 透過補完含む）を FIFO 直列読み書きし、既定値 `{ autoBackupEnabled: true, includeSecretWings: true, coverBackupEnabled: true }`・破損時 `logStorageCorruption` 記録＆自動削除フォールバックを満たす（`#300` / `#324`）。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `AC-BK-10` | `[backup]` 診断ログ出力に作品タイトル・フォルダ名・メモ・トークン・API キー・`driveFileId`・`coverKey`・シークレット館有無・`includesSecretWings`・バケット識別子内訳が一切含まれないこと、および `src/providers/sync/`・`cloudBackupSettingsRepository.ts`・`coverBackupMetaRepository.ts`・`cloudBackupStateStore.ts`・`coverBackupStateStore.ts` が C0/C1/Functions/Lines 100% を PASS すること（`#300` / `#324`）。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `AC-BK-11` | Web / Vitest / Storybook / Playwright IT 環境では `MockDriveAppDataClient`（`ServiceProvider` 経由では `authBridge` 接続で `UNAUTHORIZED` / `SCOPE_REQUIRED` / `getSession()` 例外正規化を実クライアントと整合）へ自動フォールバックし、実ネットワークなしでメタ＆表紙ファイルの一覧・保存・ダウンロード・削除・ローテーション・エラー分岐・呼出回数検証（`getCallCounts` / `getCoverCallCounts`）・非認証の検証専用参照（`getStoredEntries` / `getStoredCoverFiles`）を行える（`NFR-05`, `#329`, `#324`）。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `AC-BK-12` | `validateBackupDataForRestore` が DB 書込前に 7 テーブル主キー重複・`volumes.driveFileId` ユニーク重複・`defaultReaderSettingsJson`（非 `null` 時）の禁止キー汚染＆JSON 構文/`v1`〜`v3` スキーマ検証を実施し、違反時は既存 DB に一切触れず `PAYLOAD_INVALID` で拒否する（`#301`）。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `AC-BK-13` | `restoreBackupPayloadToDatabase` が単一 Dexie `rw` トランザクションで、`includesSecretWings === true` 時は対象 7 テーブル（`readingProgress` は `vol:*` のみ、`volumes` は `coverBlob: null, coverStatus: "pending", coverUpdatedAt: null` 初期化）を全置換、`includesSecretWings === false` 時は非保持キーのみ `bulkDelete`＋投入対象のみ `bulkPut` でローカルシークレット館ルート（Tombstone 込）・所属巻（`coverBlob`/`coverStatus`/`coverUpdatedAt` 非再書込保持）・関連シリーズ（`deletedAt`/`representativeVolumeId` 整合）・`vol:*` 進捗/しおり・関連 `seriesCollections`・シークレット/破損スマート `collections`（および参照される未収録手動棚）を保持マージし、`defaultReaderSettingsJson`（`null` 時は削除）更新・Drive 同期カーソル 4 キー削除・`zipIndexCache`/`local:*`/`metadataSettingsJson`/`cloudBackupSettingsJson`/`coverBackupLocalManifestJson` 完全保持・バックアップ本来の件数返却（非機密）を果たす。失敗時はロールバックで既存データを 100% 保持し `RESTORE_FAILED` を送出する（`#301`, `#326`, `#324`）。 |
| `AC-BK-14` | 復元実行時に `phase !== "ready"`（`initializing`・`error` 含む）または `db-error` / `migration-error` を `STORAGE_UNHEALTHY`、未知 `schemaVersion !== 1` を `UNSUPPORTED_SCHEMA` で拒否する一方、`phase === "ready"` かつ `empty-while-linked` からの復元を許可し、事前 `pause("storage-maintenance")`＋`waitForIdle()` で進行中ジョブ競合を防止し、成功後に `applyRestoredBaseline` および `coverBackupScheduler.schedulePostMetaRestore(...)` を実行し `finally` で無条件 `resume` する（`#301`, `#324`）。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `AC-BK-15` | 復元完了時に `useSecretModeStore.getState().hideSecretMode()`（`isSecretVisible = false`・`FLAG_SECURE` 整合）・UI/同期/遷移意図ストアリセット・`refreshStorageDiagnostics()`（`empty-while-linked → healthy`）が実行され、Drive 同期は自動起動せず（`NFR-03`）、表紙差分パック段階復元（`coverExtractionScheduler.pause("cover-restore")` 下）および書誌補完キューのみ自動開始する（`#301`, `#324`）。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `AC-BK-16` | 復元開始〜完了〜失敗時の `[backup]` 診断ログに数値・固定コードのみが出力され、作品名・フォルダ名・メモ・トークン・API キー・シークレット館有無・`includesSecretWings` が一切出力されない（`#301`）。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `AC-BK-17` | `coverPackFormat.ts` が UUID 非依存 `coverKey`（`encodeURIComponent(driveFileId)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     | fingerprint | coverCropMode | coverPageIndex`）および `ELCP` v1 バイナリパック（`4 MiB`目標 /`5 MiB` ハード上限、Base64 非経由・無圧縮、Prototype Pollution 遮断・境界検証・エントリ単位 SHA-256 検証で個別破損のみ安全スキップ）と gzip 表紙マニフェスト（`b0`/`b1`不透明バケット）の往復シリアライズ／パーサーを保証し、未知バージョンを`UNSUPPORTED_SCHEMA`、破損入力を `PAYLOAD_INVALID` で拒否する（`#324`）。 |
| `AC-BK-18` | `CoverBackupSchedulerCore` が `coverBackupEnabled === true` 時に抽出済み全有効巻（代表巻 `rep` 優先→残り巻 `other`）をローカルマニフェストキャッシュ基準で 0 RTT 差分判定し、`4 MiB` または `100` 冊到達時は抽出中でも `2s` コアレス後にパック単位並走アップロード、端数分は抽出非稼働後 `10s` デバウンス＆`15m` 最小間隔で差分送信し、1 パック毎の Upload-Before-Delete マニフェスト更新により中断・再起動後も途中から完全レジュームする（業務テーブル `updatedAt` 非汚染、`#324`）。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `AC-BK-19` | `includeSecretWings` が `true → false` へ切り替わった場合、次回表紙同期（設定変更直後または手動同期）時に `appDataFolder` 上の `"b1"` バケットのマニフェストおよび全パックを自動削除し、ローカル DB のシークレット館 `coverBlob` は完全保持する（`appProperties`・ファイル名・ログにシークレット情報非露出、`#324`）。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `AC-BK-20` | 2 段階自動 GC が、参照 0 件となった孤立パックおよび Drive 上の未参照残留パックを新マニフェスト確定後に即時削除し、有効エントリ率 `50%` 未満の劣化パックおよび `512 KiB` 未満が `3` 個以上並存する極小パック群を 1 同期あたり上限 `2` パックまで再パック（ローカル一致 `coverBlob` 再利用優先＋不足分のみ取得・Upload-Before-Delete）する（`#324`）。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `AC-BK-21` | メタ復元完了直後の自動段階復元（`includesSecretWings === false` 時は `"b0"` のみ復元しローカルシークレット表紙保護）および `SCR-04` 手動表紙復元において、`CoverExtractionScheduler` を `"cover-restore"` で一時停止したまま「可視巻パック最優先（`useViewportVolumeObserver` 連動）→ 代表巻パック → 残り巻パック」の順でダウンロードし、1 パック毎に `VolumesRepository.applyRestoredCoversBatch`（CAS ガード・`updatedAt` 非汚染）＆ `coverExtractionScheduler.notifyVolumesRestored` でリアルタイム反映し、完了またはスキップ後に `syncQueue()` ＋ `resume("cover-restore")` で欠落・破損巻のみ Drive 抽出へフォールバックする（`#324`）。                                                                                                                                                                                                                                                                                                                                                                                        |
| `AC-BK-22` | `CoverBackupMetaRepository` が Dexie `version(5)` を維持したまま `syncMeta['coverBackupLocalManifestJson']` および `syncMeta['pendingCoverRestoreJson']` を FIFO 直列管理・破損可視化（`logStorageCorruption`）し、段階復元途中のアプリ終了・再起動やオフライン復帰時に `hydrateAndResume()` で残りパックから自動継続し、サインアウト・アカウント切替・キャッシュクリア時に適切にクリアする（`#324`）。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `AC-BK-23` | `deleteAllCloudCovers({ disableAutoUpload })` が進行中表紙ジョブを中断待機した上で `appDataFolder` 上の全表紙マニフェスト＆パック（`"b0"` / `"b1"` 双方）のみを削除し、軽量メタ `.json.gz` スナップショットとローカル `volumes.coverBlob` を 100% 保持し、`disableAutoUpload === true` 時は `coverBackupEnabled` を `false` へ更新して直後の自動再アップロードを防止する（`#324`）。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `AC-BK-24` | `CoverBackupSchedulerCore` が 7 種 `pauseReasons`（`reader` / `drive-sync` / `storage-maintenance` / `unauthenticated` / `missing-scope` / `offline` / `test-harness`）により進行中のパック送受信を同期 `abort()` してプリエンプションし、リーダー閲覧（`SCR-03`）や Drive 同期の帯域を阻害せず復帰後に自動再開する（`#324`）。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `AC-BK-25` | `StorageCacheClearModal` による手動キャッシュクリア時は `coverBackupScheduler.pause("storage-maintenance")` 停止維持のまま `await coverBackupScheduler.clearPendingRestore()` により `pendingCoverRestoreJson`・オンメモリ未完了復元状態・`"cover-restore"` ポーズ・スナップショットを一貫消去し、クラウド上の表紙パックは削除せずクリア直後に自動パック復元を暴発させない（ユーザーが明示的に「クラウドから表紙を復元」を実行した場合のみパック復元を利用できる、`#324`）。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
