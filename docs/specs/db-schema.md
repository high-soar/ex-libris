---
type: spec-db-schema
title: "Dexie.js（IndexedDB）ローカルDBスキーマ・インデックス定義"
description: "仮想本棚、指定ルートフォルダ同期、ZIP目次キャッシュ、ローカル一時ZIP共用レジューム、appDataFolder メタ/表紙差分パックバックアップ、および LWW 端末間同期を支える全9テーブル定義の正本"
status: "Approved"
updated: "2027-01-01"
tags:
  [
    database,
    dexie,
    indexeddb,
    schema,
    bookshelf,
    lww-sync,
    reading-progress,
    bookmarks,
    storage-protection,
    backup,
    cover-pack,
  ]
related_specs:
  - docs/index.md
  - docs/specs/requirements.md
  - docs/specs/architecture.md
  - docs/specs/screen-transitions.md
  - docs/specs/engine/cover-extraction.md
  - docs/specs/engine/zip-streaming.md
  - docs/specs/features/bookshelf.md
  - docs/specs/features/series-detail.md
  - docs/specs/features/reader.md
  - docs/specs/features/settings.md
  - docs/specs/providers/google-drive.md
  - docs/specs/providers/cloud-backup.md
  - docs/specs/providers/filename-parser.md
  - docs/specs/providers/metadata-api.md
  - docs/guidelines/testing.md
related_tests:
  - src/app/ServiceProvider.test.tsx
  - src/storage/db.test.ts
  - src/storage/dbLifecycle.test.ts
  - src/storage/storageDiagnostics.test.ts
  - src/storage/storageHealthStore.test.ts
  - src/storage/storagePersistence.test.ts
  - src/storage/repositories/zipIndexCacheRepository.test.ts
  - src/storage/repositories/readingProgressRepository.test.ts
  - src/storage/repositories/readerSettingsRepository.test.ts
  - src/storage/repositories/driveSyncRootsRepository.test.ts
  - src/storage/repositories/driveSyncMetaRepository.test.ts
  - src/storage/repositories/metadataSettingsRepository.test.ts
  - src/storage/repositories/seriesRepository.test.ts
  - src/storage/repositories/volumesRepository.test.ts
  - src/storage/repositories/bookmarksRepository.test.ts
  - src/storage/repositories/cloudBackupSettingsRepository.test.ts
  - src/storage/repositories/collectionsRepository.test.ts
  - src/shared/bookshelf/bookshelfSearchEngine.test.ts
  - src/shared/bookshelf/collectionFilterCodec.test.ts
  - src/shared/bookshelf/collectionEvaluation.test.ts
  - src/shared/bookshelf/secretIsolation.test.ts
  - src/shared/bookshelf/secretModeStore.test.ts
  - src/shared/bookshelf/wingTheme.test.ts
  - src/shared/reader/readerSettings.test.ts
  - src/shared/reader/tapZone.test.ts
  - src/providers/metadata/metadataMatcher.test.ts
  - src/providers/metadata/MetadataEnrichmentSchedulerCore.test.ts
  - src/providers/sync/cloudBackupRestore.test.ts
  - src/shared/sync/metadataEnrichmentStateStore.test.ts
  - src/engine/zip/zipIndexValidation.test.ts
  - src/features/bookshelf/BookshelfPage.test.tsx
  - src/features/reader/ReaderPage.test.tsx
  - src/features/series-detail/SeriesDetailPage.test.tsx
  - test/it/local-reader.spec.ts
  - test/it/settings-oauth.spec.ts
  - test/it/drive-sync.spec.ts
  - test/it/bookshelf-drive-reader.spec.ts
  - test/it/cover-extraction.spec.ts
  - test/it/metadata-enrichment.spec.ts
  - test/it/bookshelf-search-sort.spec.ts
  - test/it/bookshelf-collections.spec.ts
  - test/it/library-entrance.spec.ts
  - test/it/library-kinetic-bookcase.spec.ts
  - test/it/library-virtual-shelf-warp.spec.ts
  - test/it/secret-wing-isolation.spec.ts
  - test/it/reader-layout-autocrop-preset.spec.ts
  - test/it/reader-tap-volume-key.spec.ts
  - test/it/reader-tr06-bookmarks-undo.spec.ts
  - test/it/storage-protection-diagnostics.spec.ts
  - test/it/cloud-backup.spec.ts
  - test/it/cloud-backup-restore.spec.ts
  - test/it/cover-pack-backup.spec.ts
---

# ExLibris Dexie.js（IndexedDB）ローカルDBスキーマ定義

本ドキュメントは、ExLibris のローカルデータベース（`ExLibrisDB` / Dexie.js）における設計原則、名前空間識別規約、LWW（Last-Write-Wins）タイムスタンプ保護規約、および `v1.0` までを見据えた全 9 テーブル・インデックス定義の正本（Single Source of Truth）です。

---

## 1. データベース設計 5 原則

1. **物理ストレージ非依存のローカル完結検索（10ms 台応答）**:
   本棚一覧・五十音ソート・複合フィルタ・インクリメンタル検索は 100% IndexedDB（Dexie.js）上で完結させ、普段のブラウジングでは Google Drive API へ一切アクセスしない。
2. **指定ルートフォルダ配下限定同期と不変 `driveFileId` 管理**:
   `driveSyncRoots` テーブルに登録された「マンガ保管ルートフォルダ」の子孫にある `.zip` / `.cbz` のみを仮想本棚（`series` / `volumes`）へ取り込み、無関係な業務・バックアップ ZIP の混入を防ぐ。フォルダ移動・リネームが起きても不変である `driveFileId` と `changes.list` の `driveStartPageToken` で差分追従する。
3. **端末ローカル一時 ZIP の「本棚非汚染 ＋ 目次・進捗永続共有」設計**:
   ブラウザ / WebView の制約により再起動後に `File` 参照が失効する端末ローカル ZIP は、`series` / `volumes` には登録せず本棚を汚さない。一方、`zipIndexCache` と `readingProgress` の主キーには名前空間付き識別子（`local:${rawFileName}:${fileSize}`）を用い、同じローカル ZIP を再度開いた際は **0 RTT 目次キャッシュと前回ページの自動レジュームがそのまま機能する** 構造とする。
4. **LWW 端末間同期（`appDataFolder`）のためのタイムスタンプ完全分離**:
   ユーザーが明示的に編集・操作した論理更新時刻 `updatedAt`（UNIX ms）および論理削除時刻 `deletedAt`（Tombstone）と、バックグラウンド処理が更新する内部キャッシュ時刻（`coverUpdatedAt`, `cachedAt` 等）を別カラムへ完全分離する。表紙 WebP 生成や Drive ファイルスキャンでユーザーの `updatedAt` を汚染してはならない。
5. **加算的スキーマ進化と `resetTestDb()` によるテスト決定論性**:
   Milestone 進行に伴うテーブル新設・インデックス追加は Dexie の `this.version(N).stores(...)` を加算的に積み上げて既存データを保護し、UT / Storybook / Playwright IT では共通ヘルパー `resetTestDb()` で全テーブルを決定論的に初期化する。

---

## 2. ER 図とテーブル全体構成（全 9 テーブル）

```mermaid
erDiagram
    DRIVE_SYNC_ROOTS ||--o{ VOLUMES : "rootFolderId (同期対象境界)"
    SERIES ||--o{ VOLUMES : "seriesId (1対多)"
    COLLECTIONS ||--o{ SERIES_COLLECTIONS : "collectionId"
    SERIES ||--o{ SERIES_COLLECTIONS : "seriesId"
    VOLUMES ||--o| ZIP_INDEX_CACHE : "gdrive:fileId:md5"
    VOLUMES ||--o| READING_PROGRESS : "vol:volumeId"
    VOLUMES ||--o{ BOOKMARKS : "volumeId"
    SYNC_META }o--|| DRIVE_SYNC_ROOTS : "driveStartPageToken 等"
```

|  #  | テーブル名              | 主キー・インデックス定義（Dexie `stores` 記法）                                                                                |    導入時期    |                            `appDataFolder` 同期対象                            |
| :-: | :---------------------- | :----------------------------------------------------------------------------------------------------------------------------- | :------------: | :----------------------------------------------------------------------------: |
|  1  | **`syncMeta`**          | `"key"`                                                                                                                        | `Phase 1` (済) |                             ローカル固有（対象外）                             |
|  2  | **`zipIndexCache`**     | `"cacheKey, cachedAt"`                                                                                                         |     `v0.1`     |                              キャッシュ（対象外）                              |
|  3  | **`readingProgress`**   | `"targetKey, volumeId, readStatus, lastReadAt, updatedAt"`                                                                     |     `v0.1`     |                 **`vol:*` のみ同期対象**（`local:*` は対象外）                 |
|  4  | **`driveSyncRoots`**    | `"folderId, enabled, metadataFetchEnabled, updatedAt, deletedAt"`                                                              |     `v0.2`     |                              **同期対象（LWW）**                               |
|  5  | **`series`**            | `"id, title, titleReading, *authors, publisher, label, *tags, publicationStatus, lastReadAt, addedAt, updatedAt, deletedAt"`   |     `v0.2`     |                              **同期対象（LWW）**                               |
|  6  | **`volumes`**           | `"id, seriesId, [seriesId+volumeNumber], &driveFileId, rootFolderId, md5Checksum, coverStatus, isTrashed, addedAt, updatedAt"` |     `v0.2`     | **メタ設定は `.json.gz` 対象**（`coverBlob` は `#324` 分離差分パックで別管理） |
|  7  | **`collections`**       | `"id, kind, sortOrder, updatedAt, deletedAt"`                                                                                  |     `v0.3`     |                              **同期対象（LWW）**                               |
|  8  | **`seriesCollections`** | `"id, collectionId, seriesId, updatedAt, deletedAt"`                                                                           |     `v0.3`     |                              **同期対象（LWW）**                               |
|  9  | **`bookmarks`**         | `"id, volumeId, [volumeId+pageIndex], updatedAt, deletedAt"`                                                                   |     `v0.6`     |                              **同期対象（LWW）**                               |

---

## 3. 各テーブルの詳細カラム契約

### 3.1 `syncMeta`（同期トークン・端末ローカル制御メタ情報 / `Phase 1`〜）

| カラム名 | 型       | Indexed | 説明                                                                                                                                                                                                                                                                               |
| :------- | :------- | :-----: | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `key`    | `string` | **PK**  | `'driveStartPageToken'` / `'lastDriveSyncAt'` / `'syncedRootFolderIds'` / `'syncedFolderIds'` / `'lastAppDataSyncAt'` / `'defaultReaderSettingsJson'` / `'metadataSettingsJson'` / `'cloudBackupSettingsJson'` / `'coverBackupLocalManifestJson'` / `'pendingCoverRestoreJson'` 等 |
| `value`  | `string` |    -    | JSON 文字列またはトークン文字列                                                                                                                                                                                                                                                    |

- **`'defaultReaderSettingsJson'` 保存・正規化契約（`ReaderSettingsRepository` / `v0.1`〜`v0.6`）**:
  - `version: 3`（`#268`〜）：保存形式は `{ version: 3, readingDirection, spreadMode, splitSpreadPages, autoCrop, shader, input: { tapPreset, customTapGrid, volumeKeyPagingMode } }`（`ReaderSettings` 5 要素と端末共通操作設定 `ReaderInputSettings` のバンドル JSON 文字列）とする。
  - **既存 `version: 1` / `version: 2` 後方互換読み取り**：`{ version: 1, shader }` が保存されている場合は削除せず `shader` を正規化した上で 4 表示項目および `input`（`DEFAULT_READER_INPUT_SETTINGS`）を透過補完して返却する。`{ version: 2, readingDirection, spreadMode, splitSpreadPages, autoCrop, shader }` が保存されている場合は削除せず 5 要素を正規化した上で `input` を `DEFAULT_READER_INPUT_SETTINGS` へ透過補完して返却する。
  - **FIFO 直列化・部分保存・破損レコード保護**：内部 Promise キューで全メソッド（`getDefaultSettingsBundle`, `saveDefaultSettingsBundle`, `getDefaultSettings`, `saveDefaultSettings`, `getInputSettings`, `saveInputSettings`, `getShaderDefaults`, `saveShaderDefaults`）を FIFO 直列実行する。`saveDefaultSettings` / `saveInputSettings` / `saveShaderDefaults` は保存済みの他ブロック（`input` / `settings` 5 要素）を維持したまま対象ブロックのみ更新して `version: 3` で原子保存する（`SCR-03` シートでの操作設定変更が未保存の作品表示設定を端末既定へ上書きしない設計）。未保存時は `{ settings: DEFAULT_READER_SETTINGS, input: DEFAULT_READER_INPUT_SETTINGS }` を返し、JSON パース失敗、ルート値が非プレーンオブジェクト（`null`・プリミティブ・配列）、または自前の `shader` / `input` プロパティ（`Object.prototype.hasOwnProperty.call` 判定）が存在するのに非プレーンオブジェクトである場合は、破損レコードとして `syncMeta` から該当キーを削除してデフォルトバンドルへフォールバックする。プレーンオブジェクト内の部分欠落・不正型フィールド・範囲外数値は項目単位でシステム初期値・許容範囲へ安全に正規化し、特に `input.customTapGrid` は 9 要素（3×3、`"next" | "prev" | "toggle-hud" | "toggle-temp-spread" | "next-volume" | "prev-volume" | "none"`、既存 `v1`/`v2`/`v3` 完全後方互換）へ正規化した上で `"toggle-hud"` セルが 0 個になる破損・不正データに対しては中央セル（index `4`）を `"toggle-hud"` へ強制クランプする。
- **`'metadataSettingsJson'` 保存・正規化契約（`MetadataSettingsRepository` / `v0.3 [1/4]`〜）**:
  - 保存形式は `{ version: 1, googleBooksApiKey: string | null }` の JSON 文字列とする（端末ローカル固有、`appDataFolder` 同期対象外）。
  - 内部 Promise キューで FIFO 直列実行し、未保存・JSON 破損・非プレーンオブジェクト・`googleBooksApiKey` の不正型時は破損レコードを `syncMeta` から自動削除して `{ googleBooksApiKey: null }` へフォールバックする（詳細は [metadata-api.md §5](providers/metadata-api.md#5-google-books-任意-api-キー永続化契約metadatasettingsrepository)）。
- **`'cloudBackupSettingsJson'` 保存・正規化契約（`CloudBackupSettingsRepository` / `v0.7 [2/3]` `#300`〜・`v0.8` `#324` 後方互換拡張）**:
  - 保存形式は `{ version: 1, autoBackupEnabled: boolean, includeSecretWings: boolean, coverBackupEnabled: boolean, lastSuccessAt: number | null, lastSuccessKind: "auto" | "manual" | null, lastSuccessByteSize: number | null, lastSuccessContentHash: string | null, lastSuccessCounts: CloudBackupCounts | null, lastCoverBackupAt: number | null, lastCoverBackupCount: number | null, lastCoverBackupBytes: number | null }` の JSON 文字列とする（端末ローカル固有、`appDataFolder` バックアップ対象外）。
  - 既定値は `{ autoBackupEnabled: true, includeSecretWings: true, coverBackupEnabled: true, lastSuccessAt: null, lastSuccessKind: null, lastSuccessByteSize: null, lastSuccessContentHash: null, lastSuccessCounts: null, lastCoverBackupAt: null, lastCoverBackupCount: null, lastCoverBackupBytes: null }` とする。
  - **後方互換透過補完（`#324`）**: 既存 `v0.7` レコードで `coverBackupEnabled` / `lastCoverBackupAt` / `lastCoverBackupCount` / `lastCoverBackupBytes` が未定義（`undefined`）の場合は、破損削除せず既定値（`true` / `null` / `null` / `null`）へ透過正規化して返す。
  - 内部 Promise キューで FIFO 直列実行し、未保存時は既定値を返し、JSON 破損・非プレーンオブジェクト・不正スキーマ時は `logStorageCorruption({ table: "syncMeta", count: 1, reason: "invalid-json" | "invalid-schema", action: "deleted" })` を記録した上でキーを削除し既定値へフォールバックする（詳細は [cloud-backup.md §1・§4・§5](providers/cloud-backup.md)）。
- **`'coverBackupLocalManifestJson'` ＆ `'pendingCoverRestoreJson'` 保存・正規化契約（`CoverBackupMetaRepository` / `src/storage/repositories/coverBackupMetaRepository.ts` / `v0.8` `#324`）**:
  - Dexie `version(5)` を維持したまま表紙差分パックの 0 RTT ローカル差分判定とアプリ再起動跨ぎの段階復元レジュームを実現する端末ローカル専用メタキー（`appDataFolder` メタバックアップ対象外・メタ復元時は保持しつつ直後に新 `pendingCoverRestoreJson` を設定）。
  - `'coverBackupLocalManifestJson'`: `{ version: 1, accountKey: string | null, buckets: { b0?: LocalCoverBucketManifestCache, b1?: LocalCoverBucketManifestCache } }`（各バケットの最新 `manifestFileId`・`updatedAt`・`packs`・`entries`）。サインアウト・別 Google アカウント切替・クラウド表紙データ削除時にクリアする。
  - `'pendingCoverRestoreJson'`: `{ version: 1, includeSecretBucket: boolean, requestedAt: number, source: "meta-restore" | "manual" }`（未完了復元がない場合はキー不在＝`null`）。メタ復元完了直後または手動表紙復元開始時に保存し、全パック復元完了・ユーザー中止/スキップ・キャッシュクリア・サインアウト／アカウント切替時に削除する。
  - 内部 Promise キューで FIFO 直列実行し、JSON 破損・禁止キー（`__proto__`/`constructor`/`prototype`）・不正スキーマ時は `logStorageCorruption({ table: "syncMeta", count: 1, reason: "invalid-json" | "invalid-schema", action: "deleted" })` を記録してキー削除＋安全な空状態（`null`）へフォールバックする。
- **Google Drive 同期メタ契約（`DriveSyncMetaRepository` / `src/storage/repositories/driveSyncMetaRepository.ts` / `v0.2 [2/4]`〜）**:
  - `'driveStartPageToken'`: 非空トークン文字列（未保存・空白のみの場合は `null`）。
  - `'lastDriveSyncAt'`: 有限 UNIX ms 数値の文字列表現（非数値・破損時はキーを削除して `null` へフォールバック）。
  - `'syncedRootFolderIds'`: 同期完了済みの `driveSyncRoots.folderId` 配列の JSON 文字列（JSON 破損・非配列・空要素混入時はキーを削除して `[]` へフォールバックし、次回同期で安全にフルスキャンを誘発する）。
  - `'syncedFolderIds'`: 有効ルート配下で既知となった全サブフォルダ ID（ルート自身を除く、多段中間フォルダ含む）配列の JSON 文字列（未保存・アップグレード直後・JSON 破損・非配列・空要素混入時はキーを削除して `null` へフォールバックし、空配列 `[]`［サブフォルダ 0 件で同期済み］と厳格区別して次回同期で安全にフルスキャンを誘発する）。
  - 内部 Promise キューで FIFO 直列実行し、`saveSyncState({ startPageToken, lastDriveSyncAt, syncedRootFolderIds, syncedFolderIds })` は 4 キーを単一 `rw` トランザクションで原子保存する（`syncedFolderIds === null` 時はキーを削除）。また `v0.7 [3/3]` `#301` の原子的復元時は、`ExLibrisDatabase` `version(5)` を維持したまま単一 `rw` トランザクションで対象 7 テーブル（`readingProgress` は `vol:*` のみ、`volumes` は `coverBlob: null, coverStatus: "pending", coverUpdatedAt: null` 初期化）および `'defaultReaderSettingsJson'`（`null` 時削除）を置換し、上記 Drive 同期カーソル 4 キーを削除する（`zipIndexCache`・`readingProgress` `local:*`・`'metadataSettingsJson'`・`'cloudBackupSettingsJson'`・`'coverBackupLocalManifestJson'` は保持する）。

### 3.2 `zipIndexCache`（ZIP Central Directory 解析済み目次キャッシュ / `v0.1`〜）

| カラム名    | 型               | Indexed | 説明                                                                                                                 |
| :---------- | :--------------- | :-----: | :------------------------------------------------------------------------------------------------------------------- |
| `cacheKey`  | `string`         | **PK**  | Drive 巻: `gdrive:${driveFileId}:${md5Checksum ?? fileSize}`<br>ローカル一時 ZIP: `local:${rawFileName}:${fileSize}` |
| `pageCount` | `number`         |    -    | ゴミ除外・自然順ソート後の総論理ページ数                                                                             |
| `entries`   | `ZipPageEntry[]` |    -    | 各ページのオフセット・圧縮方式・サイズ配列（2回目以降 0 RTT オープン用）                                             |
| `cachedAt`  | `number`         |   Yes   | キャッシュ保存・最終参照日時（UNIX ms、古いエントリの整理用）                                                        |

- **LRU 容量上限・整理ポリシー**: 最大保持件数は **500 件**（`ZIP_INDEX_CACHE_MAX_ENTRIES = 500`）。キャッシュヒット時（有効レコード検証後）に `cachedAt = Date.now()` を更新し、`put` 保存時に 500 件を超過した場合は `cachedAt` 昇順で最古の超過分を削除する。
- **破損／不整合キャッシュの自動修復 ＆ 手動一括クリア（`clearAll` / `#283`）**: 取得時に空配列・`pageCount !== entries.length`・必須フィールド欠落・非有限数値・`localHeaderOffset >= physicalEnd` 等の不整合を検出した場合は、該当レコードを即時削除して `diagnosticLogger.warn("storage", ...)`（テーブル名・件数・理由のみ、§5.1 準拠）を記録の上 `null` を返し、`parseZipDirectory` へ透過フォールバックする。また `clearAll(): Promise<number>` は `SCR-04` の手動キャッシュクリア（§5.5）用に `zipIndexCache` 全件を削除して削除件数を返す（蔵書・進捗・設定テーブルには一切影響しない）。
- **ローカルキー維持とページ復号時 1 回限り自己修復フォールバック（`R1-06`）**: 端末ローカル一時 ZIP のキャッシュ識別キーは `local:${rawFileName}:${fileSize}` を維持し、同一セッション内で `fromIndexCache: true` オープン後のページ読込・デコード（`ReaderPage.fetchAndStorePages`）において `CORRUPT_ZIP` または `DECODE_FAILED` を検知した場合は、`ReaderPage` 側で同一セッション 1 回限り `zipIndexCacheRepo.delete(cacheKey)` → `cachedEntries = null` での `parseZipDirectory` 再解析と新 `entries` 保存（自己修復フォールバック）を実行する。

### 3.3 `readingProgress`（読書進捗・レジューム位置・既読状態 / `v0.1`〜）

| カラム名           | 型                                     | Indexed | 説明                                                                               |
| :----------------- | :------------------------------------- | :-----: | :--------------------------------------------------------------------------------- |
| `targetKey`        | `string`                               | **PK**  | Drive 巻: `vol:${volumeId}` / ローカル一時 ZIP: `local:${rawFileName}:${fileSize}` |
| `volumeId`         | `string \| null`                       |   Yes   | Drive 巻の場合は `volumes.id`、ローカル一時 ZIP の場合は `null`                    |
| `currentPageIndex` | `number`                               |    -    | 0 始まりの現在ページ番号                                                           |
| `totalPageCount`   | `number`                               |    -    | 総ページ数                                                                         |
| `readStatus`       | `'unread' \| 'reading' \| 'completed'` |   Yes   | 未読・読書中・読了ステータス                                                       |
| `spreadPageOffset` | `0 \| 1`                               |    -    | 見開き「1ページずらし」補正状態                                                    |
| `lastReadAt`       | `number`                               |   Yes   | 最終閲覧日時（UNIX ms）                                                            |
| `updatedAt`        | `number`                               |   Yes   | LWW 同期調停用タイムスタンプ（UNIX ms）                                            |

- **非同期操作の FIFO 直列化契約（`ReadingProgressRepository`）**:
  - `TR-07` / `TR-08`（`popstate` 同一コミット遷移を含む）で fire-and-forget 発行される `put(...)` と直後の `SCR-01` / `SCR-02` マウント時クエリ（`listByVolumeIds` / `listRecentLocal(10)`）や即座の再オープン時 `get(targetKey)`、および連続ページ送り時の `put(...)` が競合して古い値を返したり順序逆転したりしないよう、Dexie 実装内部で全メソッド（`put` / `delete` / `clearLocal` / `get` / `listByVolumeIds` / `listRecentLocal`）を Promise キューにより **FIFO 直列実行** する。
- **Drive 巻進捗の一括参照契約（`listByVolumeIds` / `NFR-03` N+1 回避）**:
  - `listByVolumeIds(volumeIds: ReadonlySet<string>): Promise<ReadonlyMap<string, ReadingProgressRecord>>` は、`volumeIds.size === 0` 時は即座に空 `Map` を返し、1 件以上の場合は主キー配列 `vol:${id}` の一括取得（`bulkGet` または `startsWith("vol:")` 走査）を単一トランザクションで実行する。破損レコードを検知した場合は自動削除して除外し、有効レコードのみを `volumeId -> ReadingProgressRecord` の `ReadonlyMap` として返す。
  - `/read/volume/:volumeId` で `vol:${volumeId}` の進捗を保存する際は、同一同期ティック内で `ReadingProgressRepository.put(...)` と `SeriesRepository.updateLastReadAt(volume.seriesId, lastReadAt)` の双方を即座に各 Repository の FIFO キューへ投入し（`put` の解決待機による `seriesRepo.listActive()` への後着逆転を防止）、`series.updatedAt` は汚染せず `series.lastReadAt` のみを最新化する。
- **`local:*` 識別子の解析・容量上限・抽出クエリポリシー**:
  - `local:${rawFileName}:${fileSize}` はファイル名自体に `:` が含まれるケースを安全に扱えるよう、接頭辞 `"local:"` と末尾の `lastIndexOf(":")` で `rawFileName`（非空文字列）と `fileSize`（0 以上の安全整数 `/^\d+$/`）へ分離する。
  - ローカル一時 ZIP の進捗レコード（`targetKey` が `"local:"` で始まるもの）の最大保持件数は **100 件**（`LOCAL_READING_PROGRESS_MAX_ENTRIES = 100`）とし、`put` 保存時に `where("targetKey").startsWith("local:")` 件数が上限を超過した場合は `lastReadAt` 昇順（同値時は `targetKey` 昇順）で最古の `local:*` レコードのみを削除する。**`vol:*`（Google Drive 永続巻）レコードは LRU 退避の対象外とし一切削除しない**。
  - `SCR-01` の「最近のローカル閲覧履歴」表示（`listRecentLocal(limit = 10)`）では、`where("targetKey").startsWith("local:")` から有効なレコードのみを抽出し、`lastReadAt` 降順（同値時は `targetKey` 昇順の決定論的タイブレーク）で最大 `limit` 件（`limit <= 0` 時は `[]`）を返す（`clearLocal()` 実行時も `local:*` のみを削除し `vol:*` は保護する）。
- **破損／不整合レコード検証と寸法確定ベースの `readStatus` 判定**:
  - レコード妥当性条件：`totalPageCount` が 1 以上の `Number.isSafeInteger`、`currentPageIndex` が `0 <= currentPageIndex < totalPageCount` の `Number.isSafeInteger`、`lastReadAt` / `updatedAt` が有限数（`Number.isFinite`）、`readStatus` が `'unread' | 'reading' | 'completed'`、`spreadPageOffset` が `0 | 1`、かつ `targetKey` が `local:*` の場合は `parseLocalProgressTargetKey(targetKey) !== null && volumeId === null`、`vol:${id}` の場合は `id.length > 0 && volumeId === id` を満たすこと。`get(targetKey)` 時に不整合レコードを検出した場合は即時削除して `null` を返す。
  - リーダー閲覧中の保存時は、見開き第 2 スロット（`currentPageIndex + 1`）は `currentPageIndex` と `currentPageIndex + 1` の双方が `knownDimensions` 上で非横長（`width <= height`）と寸法確定している場合のみ表示済みとみなし（寸法未確定の `moveToPage` 直後やデコード完了前離脱時は `currentPageIndex` 単独基準）、確定表示最大ページ `confirmedMaxDisplayedPageIndex >= totalPages - 1` であれば `'completed'`、それより手前であれば `'reading'` として記録する。再オープン時はステータスにかかわらず保存済み `currentPageIndex`（実ページ数でクランプ）と `spreadPageOffset`（1 ページ本 `pageCount <= 1` 時は `0` へ正規化）から忠実にレジュームする。
  - **見開きスキャン単ページ分割（`splitSpreadPages === true`）の物理ページ互換契約（`#266`〜）**: 総ページ数・`currentPageIndex` は物理ページ番号（`0 .. totalPages - 1`）を維持する。最終ページ（`totalPages - 1`）が半裁対象（`width / height >= 1.2`）かつ実効単ページ半裁表示中の場合は、**前半 `1/2` 時点では `'reading'`、後半 `2/2` 到達時（または一時見開きによる全幅表示時）に `'completed'`** とする（再オープン・レジューム時は保存済み `currentPageIndex` の前半 `1/2` から再開する）。

### 3.4 `driveSyncRoots`（Google Drive 同期対象ルートフォルダ・館メタ設定 / `v0.2`〜`v0.5`）

| カラム名               | 型                                                             | Indexed | 説明                                                                                                                   |
| :--------------------- | :------------------------------------------------------------- | :-----: | :--------------------------------------------------------------------------------------------------------------------- |
| `folderId`             | `string`                                                       | **PK**  | Google Drive フォルダの不変 `fileId`                                                                                   |
| `folderName`           | `string`                                                       |    -    | Drive 上の実フォルダ名（例: `"Comics"`, `"自炊マンガ"`）                                                               |
| `displayName`          | `string \| null`                                               |    -    | 館カスタム表示名（`v0.4 [1/3]`〜：前後トリム後 1〜30 文字、`null` 未設定時は `folderName` へ自動フォールバック）       |
| `iconPreset`           | `'manga' \| 'novel' \| 'art' \| 'archive' \| 'hall' \| 'star'` |    -    | 館アイコンプリセット（`v0.4 [1/3]`〜：既定 `'manga'`［`📚`］）                                                         |
| `themePreset`          | `'amber' \| 'emerald' \| 'sapphire' \| 'rose' \| 'violet'`     |    -    | 館照明カラープリセット（`v0.4 [1/3]`〜：既定 `'amber'`［`#d9a05b`］）                                                  |
| `enabled`              | `0 \| 1`                                                       |   Yes   | 同期有効フラグ（IndexedDB 複合検索互換のため数値 `0 \| 1` に厳密統一）                                                 |
| `metadataFetchEnabled` | `0 \| 1`                                                       |   Yes   | 公開書誌 API 自動連携フラグ（`v0.3 [1/4]`〜：`1` = ON［既定］、`0` = OFF［CG・画集等除外］）                           |
| `isSecret`             | `0 \| 1`                                                       |    -    | シークレット館フラグ（`v0.5 [4/4]` `#227`〜：`0` = 通常館［既定］、`1` = シークレット館。`version(4)` 非インデックス） |
| `addedAt`              | `number`                                                       |    -    | 登録日時（UNIX ms）                                                                                                    |
| `updatedAt`            | `number`                                                       |   Yes   | ユーザー設定更新日時（UNIX ms、LWW 同期用）                                                                            |
| `deletedAt`            | `number \| null`                                               |   Yes   | 登録解除時の論理削除日時（UNIX ms、Tombstone）                                                                         |

- **`DriveSyncRootsRepository` 操作直列化・書誌連携切替・シークレット館切替・館メタ設定・Tombstone ライフサイクル契約（`src/storage/repositories/driveSyncRootsRepository.ts` / `v0.2`〜`v0.5`）**:
  - **非同期操作の FIFO 直列化**: 連続した有効/無効切替・書誌連携 ON/OFF 切替・シークレット館 ON/OFF 切替・館メタ設定更新・削除・再登録・`SCR-01` マウント時の有効件数参照が競合しないよう、内部 Promise キューで全メソッド（`listActive`, `countEnabled`, `upsertRoot`, `setEnabled`, `setMetadataFetchEnabled`, `setSecret`, `updateWingSettings`, `removeRoot`）を FIFO 直列実行する。
  - **後方互換透過正規化とレコード検証**: `version(4)` 既存レコードで `displayName` / `iconPreset` / `themePreset` / `isSecret` が `undefined` の場合は、読み取り時にレコードを破損削除せず `{ displayName: null, iconPreset: "manga", themePreset: "amber", isSecret: 0 }` へ透過正規化する（`updatedAt` は変更しない）。正規化後、`folderId` および `folderName` が前後空白トリム後の非空文字列、`displayName` が `null` または前後トリム後 1〜30 文字の文字列、`iconPreset` が有効な 6 種プリセット値、`themePreset` が有効な 5 色プリセット値、`enabled`・`metadataFetchEnabled`・`isSecret` が `0 | 1`、`addedAt` / `updatedAt` が有限数（`Number.isFinite`）、`deletedAt` が `null` または有限数であることを検証する（不正レコードは読み取り対象から除外し自動削除する）。
  - **登録・再登録（`upsertRoot`）**: 未登録の `folderId` は `{ folderId, folderName, displayName: null, iconPreset: "manga", themePreset: "amber", enabled: 1, metadataFetchEnabled: 1, isSecret: 0, addedAt: now, updatedAt: now, deletedAt: null }` として保存する。既に同一 `folderId` が存在する場合（過去に論理削除され `deletedAt !== null` となっている Tombstone レコードを含む）は、元の `addedAt`・有効な `metadataFetchEnabled`（`0 | 1`、不正・欠落時は `1`）・既存の `isSecret`（`0 | 1`、不正・欠落時は `0`）・および既存の館メタ設定（`displayName` / `iconPreset` / `themePreset`）を維持したまま `{ folderName, enabled: 1, updatedAt: now, deletedAt: null }` へ更新・復活させる。
  - **書誌連携 ON/OFF 切替（`setMetadataFetchEnabled`）**: 有効（`deletedAt === null`）な対象行の `metadataFetchEnabled` を `enabled ? 1 : 0`、かつユーザー明示設定変更として `updatedAt = now` へ更新する（未存在・削除済み行は `null` を返す）。
  - **シークレット館 ON/OFF 切替（`setSecret` / `v0.5 [4/4]` `#227`〜）**: 有効（`deletedAt === null`）な対象行の `isSecret` を `isSecret ? 1 : 0`、かつユーザー明示設定変更として `updatedAt = now` へ更新する。**`isSecret === true`（OFF → ON）へ切り替える際は、成人向け作品タイトルの公開書誌 API 誤送信・誤マッチを防ぐため `metadataFetchEnabled` も自動で `0`（書誌連携: OFF）へ連動更新する**（ON 化後にユーザーが手動で `setMetadataFetchEnabled(folderId, true)` により書誌連携を ON へ戻すことは妨げない。`isSecret === false` へ戻す際は `metadataFetchEnabled` を変更しない。未存在・削除済み行は `null` を返す）。
  - **館メタ設定の更新（`updateWingSettings` / `v0.4 [1/3]`〜）**: 有効（`deletedAt === null`）な対象行に対し、`displayName`（NFKC・制御文字除去・前後トリム後に空文字なら `null`、1〜30 文字なら正規化文字列、31 文字超過は例外送出）・`iconPreset`・`themePreset`（不正プリセットは例外送出）を更新し、ユーザー明示設定変更として **`updatedAt = now`** を設定して更新後レコードを返す（未存在・削除済み行は `null` を返す）。
  - **論理削除（`removeRoot`）とログアウト時の保持**: `v1.0` の `appDataFolder` LWW 端末間同期で削除を伝播できるよう、登録解除時は物理削除ではなく `{ enabled: 0, deletedAt: now, updatedAt: now }` の Tombstone 更新を行う（`listActive()` は `deletedAt === null` のアクティブ行のみを対象として `addedAt` 昇順・同値時 `folderId` 昇順で決定論的に返し、`countEnabled()` は **`deletedAt === null && enabled === 1`** を満たす有効行の件数 `number` を返す）。また Google アカウントの一時ログアウト（`GoogleAuthBridge.signOut()`）では `driveSyncRoots` を削除せずそのまま保持する。

### 3.5 `series`（作品シリーズ / `v0.2`〜）

| カラム名                 | 型                                                               |   Indexed   | 説明                                                                                                                                                                                                                         |
| :----------------------- | :--------------------------------------------------------------- | :---------: | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `id`                     | `string`                                                         |   **PK**    | シリーズ一意 ID（UUID v4、または名寄せ統合先 ID）                                                                                                                                                                            |
| `title`                  | `string`                                                         |     Yes     | 作品表示タイトル                                                                                                                                                                                                             |
| `titleReading`           | `string`                                                         |     Yes     | 五十音ソート・検索用の正規化読み仮名（ひらがな統一、未取得時は `title` から生成）                                                                                                                                            |
| `authors`                | `string[]`                                                       | Multi (`*`) | 著者・原作・作画名配列                                                                                                                                                                                                       |
| `publisher`              | `string`                                                         |     Yes     | 出版社名（未設定時は `""`）                                                                                                                                                                                                  |
| `label`                  | `string`                                                         |     Yes     | レーベル名（未設定時は `""`）                                                                                                                                                                                                |
| `tags`                   | `string[]`                                                       | Multi (`*`) | ジャンル・自由タグ配列                                                                                                                                                                                                       |
| `synopsis`               | `string`                                                         |      -      | あらすじ・作品紹介（Google Books 等から補完）                                                                                                                                                                                |
| `publicationStatus`      | `'ongoing' \| 'completed' \| 'unknown'`                          |     Yes     | 連載状況（AniList 等から補完）                                                                                                                                                                                               |
| `knownTotalVolumes`      | `number \| null`                                                 |      -      | 公開書誌上の既刊総巻数（`v1.0` 欠巻・新刊チェッカー用）                                                                                                                                                                      |
| `externalIds`            | `{ ndlId?: string; anilistId?: string; googleBooksId?: string }` |      -      | 紐付け済み公開書誌データソース識別子                                                                                                                                                                                         |
| `metadataStatus`         | `'pending' \| 'resolved' \| 'not_found'`                         |      -      | バックグラウンド自動書誌補完状態（`v0.3 [2/4]`〜：`version(4)` 非インデックス後方互換拡張。0 件時の無限再照会防止用）                                                                                                        |
| `sourceTitleKeys`        | `string[]`                                                       |      -      | ファイル名由来の正規化名寄せエイリアスキー配列（`v0.3 [2/4]`〜：タイトル編集後の新刊 Drive 同期によるシリーズ分裂防止用）                                                                                                    |
| `metadataLocked`         | `boolean`                                                        |      -      | 手動編集保護ロック（`true` の場合は自動書誌上書きを抑止）                                                                                                                                                                    |
| `representativeVolumeId` | `string \| null`                                                 |      -      | シリーズカードの代表表紙に使用する `volumes.id`（`null` 時は最小巻）                                                                                                                                                         |
| `readerPresetJson`       | `string \| null`                                                 |      -      | 作品別リーダー設定（読み方向・見開き・半裁・オートクロップ・画質補正）`version: 2` JSON（`v0.6` `#266`〜、`version(4)` 既存カラム活用。タップ領域・Android 音量ボタン等の端末共通操作設定 `ReaderInputSettings` は含めない） |
| `lastReadAt`             | `number \| null`                                                 |     Yes     | 所属巻の最新読書日時（本棚「最近読んだ順」高速ソート用）                                                                                                                                                                     |
| `addedAt`                | `number`                                                         |     Yes     | 初回取り込み日時（UNIX ms）                                                                                                                                                                                                  |
| `updatedAt`              | `number`                                                         |     Yes     | **ユーザー論理更新日時（UNIX ms、LWW 同期用）**                                                                                                                                                                              |
| `deletedAt`              | `number \| null`                                                 |     Yes     | 論理削除日時（UNIX ms、Tombstone）                                                                                                                                                                                           |

- **`SeriesRepository` 契約（`src/storage/repositories/seriesRepository.ts` / `v0.2 [2/4]`〜`v0.6`）**:
  - **FIFO 直列化 ＆ 後方互換正規化・破損レコード保護**: 内部 Promise キューで全メソッド（`getById`, `listActive`, `findOrCreateByParsedTitle`, `mergeAuthorsIfUnlocked`, `updateLastReadAt`, `applyAutoEnrichedMetadata`, `applyMetadataCandidate`, `updateManualMetadata`, `setMetadataLocked`, `setRepresentativeVolumeId`, `setReaderPreset`, `resetNotFoundMetadataToPending`）を FIFO 直列実行する。読み取り時に `v0.2` 既存レコードで `metadataStatus` / `sourceTitleKeys` が欠落している場合は、`metadataStatus = (Object.keys(externalIds).length > 0 || metadataLocked ? "resolved" : "pending")`・`sourceTitleKeys = [normalizeSeriesTitleKey(title)]` へ透過正規化する（それ以外の必須型不正レコードは除外・削除する）。
  - **名寄せ（`sourceTitleKeys` 照合）と LWW `updatedAt` 保護**: `findOrCreateByParsedTitle({ title, titleReading, authors, refreshParsedTitleIfUnedited? })` は `deletedAt === null` の既存 `series` 群から [filename-parser.md](providers/filename-parser.md#31-normalizeseriestitlekeytitle-string-stringシリーズ自動名寄せキー) の `normalizeSeriesTitleKey(record.title) === targetKey || record.sourceTitleKeys.includes(targetKey)` に一致するレコードを探索し、存在すれば既存 `series` を返す（未ロック `metadataLocked === false` かつ新規著者がある場合は `authors` を重複排除マージする。さらに **`refreshParsedTitleIfUnedited === true`** かつ未ロック・未手動編集 `record.metadataLocked === false && record.updatedAt === record.addedAt` で `record.title !== title` の場合［例: `forceFullScan: true` 時の `_` 正規化による `"3x3_Eyes"` → `"3x3 Eyes"`］は、`title`・`sourceTitleKeys`［重複排除マージ］・未解決時 `titleReading`［`record.metadataStatus !== "resolved"` 時］を更新し、`record.metadataStatus === "not_found"` の場合は `"pending"` へ戻す。いずれの自動更新でも **`updatedAt` は更新しない**）。存在しない場合のみ UUID v4（注入可能 `idGenerator`）で初期レコード（`publisher: ""`, `label: ""`, `tags: []`, `synopsis: ""`, `publicationStatus: "unknown"`, `knownTotalVolumes: null`, `externalIds: {}`, `metadataStatus: "pending"`, `sourceTitleKeys: [targetKey]`, `metadataLocked: false`, `representativeVolumeId: null`, `readerPresetJson: null`, `lastReadAt: null`, `addedAt: now`, `updatedAt: now`, `deletedAt: null`）を作成して返す。
  - **バックグラウンド自動補完反映（`applyAutoEnrichedMetadata` / `updatedAt` 非汚染）**: アクティブかつ `metadataLocked === false && metadataStatus === "pending"` のシリーズに対してのみ、`title` を維持したまま自動補完フィールド（`titleReading`, `authors`, `publisher`, `label`, `tags`, `synopsis`, `publicationStatus`, `knownTotalVolumes`, `externalIds`）と `metadataStatus`（`"resolved" | "not_found"`）を反映して更新後レコードを返す。**`updatedAt` は一切変更しない**（未存在・削除済み・ロック中・照会中のロックなし手動編集等により既に `metadataStatus !== "pending"` となった行は上書きせず **`null`** を返す）。
  - **ユーザー明示書誌・代表表紙・作品別リーダー設定更新（`applyMetadataCandidate` / `updateManualMetadata` / `setMetadataLocked` / `setRepresentativeVolumeId` / `setReaderPreset` / `updatedAt` 更新）**:
    - `applyMetadataCandidate(seriesId, candidate)`: `SCR-02` 候補再検索からの手動適用。旧誤マッチ残骸を残さないよう `title`, `titleReading`（未取得時は `generateInitialTitleReading(title)`）, `authors`, `publisher`, `label`, `tags`, `synopsis`, `publicationStatus`, `knownTotalVolumes`, `externalIds` を一括置換し、元の `sourceTitleKeys` を保持したまま旧・新タイトルキーを重複排除追記し、`metadataLocked: true`, `metadataStatus: "resolved"`, **`updatedAt: now`** へ更新する。
    - `updateManualMetadata(seriesId, input)`: `SCR-02` 手動編集モーダルからの保存。`title` 非空必須、`titleReading` は `generateInitialTitleReading` でひらがな正規化（空欄時は `title` から自動生成）、`authors`/`tags` トリム＆重複排除、`knownTotalVolumes` は `null` または 1 以上の安全整数、`sourceTitleKeys` に旧・新タイトルキーを保持し、`metadataLocked: input.metadataLocked`, `metadataStatus: "resolved"`, **`updatedAt: now`** へ更新する。
    - `setMetadataLocked(seriesId, locked)`: ロックフラグを切り替え、**`updatedAt: now`** を更新する。
    - `setRepresentativeVolumeId(seriesId, representativeVolumeId)`（`v0.5 [3/4]` `#224`）: アクティブ（`deletedAt === null`）なシリーズの代表表紙巻 ID を更新する（非 `null` 時は前後トリムし空文字は `null` 正規化）。未存在・論理削除時は `null` を返す。値が変化した場合のみ `{ ...existing, representativeVolumeId: normalized, updatedAt: now }` で保存し、同値時は `updatedAt` を変更せず既存レコードを返す。
    - `setReaderPreset(seriesId, preset: ReaderSettings | null)`（`v0.6` `#266`〜）: アクティブ（`deletedAt === null`）なシリーズに対し、Dexie `version(4)` 既存カラム `readerPresetJson` へ作品別リーダー設定（`{ version: 2, readingDirection, spreadMode, splitSpreadPages, autoCrop, shader }` の 5 要素専用）をシリアライズ保存、または `null` で解除する。タップ領域プリセット・カスタムグリッド・Android 音量ボタン設定（`ReaderInputSettings`）は端末・持ち方に依存する端末共通設定のため `readerPresetJson` へは保存せず、操作設定の変更が `series.updatedAt`（LWW 同期対象）を変更することもない。未存在・論理削除時は `null` を返す。非 `null` 指定時は正規化済み `version: 2` JSON 文字列を保存して **`updatedAt = now`** を更新する。`null` 指定時は、既に `existing.readerPresetJson === null` なら `updatedAt` を変更せず既存レコードを返し、非 `null → null` へ変化する場合のみ `readerPresetJson: null`・**`updatedAt = now`** で保存する。読み取り側ヘルパー `parseReaderPresetJson(raw)` は `null`・JSON パース失敗・非プレーンオブジェクト・自前 `shader` 不正型時に例外を送出せず安全に `null`（未設定扱い）を返し、`series` レコード本体は削除しない。
  - **該当なし一括再照会リセット（`resetNotFoundMetadataToPending` / `updatedAt` 非汚染）**: 指定 `eligibleSeriesIds` に含まれるアクティブかつ `metadataLocked === false && metadataStatus === "not_found"` のシリーズを `metadataStatus: "pending"` へ一括更新（**`updatedAt` 非変更**）し、更新件数を返す。
  - **空シリーズ（有効巻 0 冊）の本棚非表示**: 有効な表示巻が 0 冊になった `series` レコード自体は DB から物理削除せず保持し、本棚一覧参照時は `VolumesRepository` 側の有効巻（有効ルート所属 かつ `isTrashed === 0`）を 1 冊以上持つ `series` のみを表示対象として抽出する。

### 3.6 `volumes`（巻・Google Drive アーカイブ参照 / `v0.2`〜）

| カラム名            | 型                                                |     Indexed      | 説明                                                                     |
| :------------------ | :------------------------------------------------ | :--------------: | :----------------------------------------------------------------------- |
| `id`                | `string`                                          |      **PK**      | 巻一意 ID（UUID v4）                                                     |
| `seriesId`          | `string`                                          |       Yes        | 所属する `series.id`（`[seriesId+volumeNumber]` 複合インデックス対象）   |
| `volumeNumber`      | `number \| null`                                  |     Compound     | 推定または手動設定された巻数（単巻・特装版・合本ソートおよび欠巻判定用） |
| `volumeLabel`       | `string`                                          |        -         | 巻表示ラベル（例: `"第01巻"`, `"第01-05巻 合本"`）                       |
| `rawFileName`       | `string`                                          |        -         | Google Drive 上の元ファイル名                                            |
| `driveFileId`       | `string`                                          | **Unique (`&`)** | Google Drive の不変ファイル ID                                           |
| `parentFolderId`    | `string \| null`                                  |        -         | Google Drive 上の直近親フォルダ ID                                       |
| `rootFolderId`      | `string`                                          |       Yes        | 帰属する `driveSyncRoots.folderId`                                       |
| `fileSize`          | `number`                                          |        -         | 正確なバイトサイズ（HEAD 通信省略・末尾 128KB Range 計算用）             |
| `md5Checksum`       | `string \| null`                                  |       Yes        | Drive 提供の MD5（`zipIndexCache` 無効化判定および `v1.0` 重複検出用）   |
| `driveModifiedTime` | `number`                                          |        -         | Drive 側のファイル更新時刻（UNIX ms）                                    |
| `coverBlob`         | `Blob \| null`                                    |        -         | 長辺約 350px の軽量表紙 WebP（約 15〜25KB/冊、端末ローカル保持）         |
| `coverStatus`       | `'pending' \| 'ready' \| 'error'`                 |       Yes        | 表紙抽出キュー状態                                                       |
| `coverCropMode`     | `'auto' \| 'full' \| 'left-half' \| 'right-half'` |        -         | 見開きカバー半裁クロップ指定（`v0.5`〜）                                 |
| `coverPageIndex`    | `number`                                          |        -         | 表紙に採用する論理ページ番号（デフォルト `0`、`v0.5`〜変更対応）         |
| `coverUpdatedAt`    | `number \| null`                                  |        -         | 表紙抽出完了日時（内部管理用・`updatedAt` とは分離）                     |
| `isTrashed`         | `0 \| 1`                                          |       Yes        | Drive 側ゴミ箱移動・削除・または対象ルートフォルダ外移動の検知フラグ     |
| `addedAt`           | `number`                                          |       Yes        | 初回同期取り込み日時（UNIX ms）                                          |
| `updatedAt`         | `number`                                          |       Yes        | ユーザーの巻番号・所属シリーズ・表紙設定変更日時（UNIX ms、LWW 同期用）  |

- **`VolumesRepository` 契約（`src/storage/repositories/volumesRepository.ts` / `v0.2 [2/4]`〜`v0.8`）**:
  - **FIFO 直列化 ＆ 有効ルートクエリフィルタ**: 内部 Promise キューで全メソッド（`getById`, `getByDriveFileId`, `listBySeriesId`, `listVisibleByEnabledRoots`, `listByRootFolderIds`, `upsertFromDriveSync`, `markTrashedByDriveFileIds`, `saveCoverReady`, `saveCoverError`, `resetErrorCoversToPending`, `updateCoverSettings`, `resetSeriesCoversToPending`, `applyRestoredCoversBatch`, `clearCoverBlobsByRootFolderId`, `clearAllCoverBlobs`）を FIFO 直列実行する。
  - **巻表示ソート順（決定論的）**: `listBySeriesId` / `listVisibleByEnabledRoots` では `volumeNumber` 昇順（`null` は末尾）→ 同一 `volumeNumber` 時は単巻優先（`volumeLabel.includes("合本")` を合本とみなし `false < true` で単巻を先）→ `volumeLabel` 昇順 → `rawFileName` 昇順 → `id` 昇順の決定論ソートで返却する（`VolumeRecord` スキーマ維持）。
  - **有効ルート所属フィルタと一時無効化 vs 論理削除・ゴミ箱化時の `coverBlob` 解放（`#283`）**:
    - `SCR-04` でルートフォルダが **一時無効化（`enabled: 0`）** された場合は、再有効化時の再抽出コストを避けるため既存 `volumes` レコードと `coverBlob` を保持し、`listVisibleByEnabledRoots(enabledRootIds)` 側で **`enabledRootIds.has(volume.rootFolderId) && volume.isTrashed === 0`** を満たす巻のみを本棚表示対象として返す。
    - 一方、**`markTrashedByDriveFileIds(driveFileIds)`**（Drive 側ゴミ箱化・ルート外移動による `isTrashed: 1` 更新）および **`clearCoverBlobsByRootFolderId(rootFolderId)`**（`SCR-04` でのルート登録解除 `removeRoot` 連動）では、ストレージ肥大化（Android WebView `persisted=false` 環境での Eviction リスク）を抑えるため、`volumes` メタ行と LWW `updatedAt` を一切変更・削除せずに **`coverBlob: null, coverStatus: "pending", coverUpdatedAt: null`** を自動解放する（後日ファイル復活・同一ルート再登録された場合は `coverStatus === "pending"` により表紙が自動再抽出される）。
    - **`clearAllCoverBlobs(): Promise<number>`**（`SCR-04` 手動キャッシュクリア用、§5.5）: 5,000 巻規模での一括ヒープ展開を避けるため単一 `rw` トランザクション内で Dexie カーソル走査（`.each()`）を用い、破損レコードを除く全 `volumes` 行（`v0.6` 以前の既存ゴミ箱巻 `isTrashed === 1`・削除済みルート所属巻に残存する孤立 `coverBlob` を含む）のうち **`record.coverBlob !== null || record.coverStatus === "ready"`** を満たす行のみを `{ ...record, coverBlob: null, coverStatus: "pending", coverUpdatedAt: null }` へ解放し（**`updatedAt` 非変更**、**`coverStatus === "error"` かつ `coverBlob === null` の恒久エラー巻は `AC-COV-02` 準拠で保持**、蔵書メタ・進捗・しおり等は一切変更しない）、解放した巻件数を返す。
  - **同期反映時の LWW `updatedAt` 保護 ＆ MD5 変化リセット**: `upsertFromDriveSync` で既存 `driveFileId` を更新する際は **`updatedAt` を一切変更せず維持** する。また `prev.md5Checksum !== next.md5Checksum || prev.fileSize !== next.fileSize` を検知した場合は戻り値に `invalidatedCacheKey: "gdrive:${driveFileId}:${prev.md5Checksum ?? prev.fileSize}"` を含めるとともに `coverBlob = null`, `coverStatus = "pending"`, `coverUpdatedAt = null` へリセットする。新規作成時のみ `addedAt = updatedAt = now`, `coverBlob = null`, `coverStatus = "pending"`, `coverCropMode = "auto"`, `coverPageIndex = 0`, `coverUpdatedAt = null`, `isTrashed = 0` で初期化する。
  - **表紙抽出結果保存・エラー再試行リセット時の LWW `updatedAt` 保護 ＆ 整合ガード（`v0.2 [4/4]`〜`v0.5 [3/4]`）**:
    - `saveCoverReady({ volumeId, expectedMd5Checksum, expectedFileSize, expectedCoverCropMode?, expectedCoverPageIndex?, coverBlob, coverUpdatedAt? })`: 対象レコードが有効かつ `isTrashed === 0` かつ `md5Checksum === expectedMd5Checksum && fileSize === expectedFileSize`、さらに指定時は `coverCropMode === expectedCoverCropMode && coverPageIndex === expectedCoverPageIndex` を満たす場合のみ、`{ ...existing, coverBlob, coverStatus: "ready", coverUpdatedAt: coverUpdatedAt ?? now }` を保存して更新後レコードを返す（条件不一致・未存在時は上書きせず `null` を返す。**`existing.updatedAt` は一切更新しない**）。
    - `saveCoverError({ volumeId, expectedMd5Checksum, expectedFileSize, expectedCoverCropMode?, expectedCoverPageIndex?, coverUpdatedAt? })`: 上記と同一の整合ガードの下で `{ ...existing, coverBlob: null, coverStatus: "error", coverUpdatedAt: coverUpdatedAt ?? now }` を保存して更新後レコードを返す（条件不一致時は `null`、**`existing.updatedAt` は一切更新しない**）。
    - `resetErrorCoversToPending({ enabledRootIds, seriesId? })`: 単一 `rw` トランザクション内で `isTrashed === 0 && enabledRootIds.has(rootFolderId) && coverStatus === "error"`（`seriesId` 指定時は `record.seriesId === seriesId` も満たす）の有効レコードを抽出し、`{ ...record, coverBlob: null, coverStatus: "pending", coverUpdatedAt: null }` へ一括更新（**`record.updatedAt` は一切更新しない**）して表示順ソート済み配列を返却する。
  - **表紙設定変更 ＆ シリーズ一括再抽出（`v0.5 [3/4]` `#224`）**:
    - `updateCoverSettings({ volumeId, coverCropMode, coverPageIndex, applyToSeries?, enabledRootIds? })`: `coverCropMode`（4 種）および `coverPageIndex`（0 以上の安全整数）を検証し（不正時は例外送出）、単一 `rw` トランザクション内で対象巻（`applyToSeries === true` 時は基準巻と同一 `seriesId` かつ `isTrashed === 0`・`enabledRootIds` 指定時は有効ルート所属の全巻、`false`/未指定時は基準巻単独）の `coverCropMode`・`coverPageIndex` を更新しつつ `coverBlob = null`, `coverStatus = "pending"`, `coverUpdatedAt = null` へリセットする。設定値（`coverCropMode` または `coverPageIndex`）が実際に変化した巻のみ **`updatedAt = now`** を更新し（未変更時は `updatedAt` 維持）、表示順ソート済み配列を返す（基準巻未存在・破損・ゴミ箱時は `[]`）。
    - `resetSeriesCoversToPending({ seriesId, enabledRootIds })`: 単一 `rw` トランザクション内で `seriesId` 一致・`isTrashed === 0`・`enabledRootIds.has(rootFolderId)` の全有効巻（`ready`/`error`/`pending` 問わず）を `coverBlob = null`, `coverStatus = "pending"`, `coverUpdatedAt = null` へ一括リセットし（**`record.updatedAt` は一切更新しない**）、表示順ソート済み配列を返す。
  - **クラウド表紙パック段階復元のバッチ適用（`applyRestoredCoversBatch` / `v0.8` `#324`）**:
    - `applyRestoredCoversBatch(entries: readonly RestoredCoverBatchEntry[])`: 単一 `rw` トランザクション内で各エントリ `{ volumeId, expectedDriveFileId?, expectedMd5Checksum, expectedFileSize, expectedCoverCropMode, expectedCoverPageIndex, coverBlob, coverUpdatedAt? }` に対し、対象行が有効かつ **`isTrashed === 0 && coverStatus === "pending"`** かつ `expectedDriveFileId` 指定時は `driveFileId === expectedDriveFileId` かつ `md5Checksum === expectedMd5Checksum && fileSize === expectedFileSize && coverCropMode === expectedCoverCropMode && coverPageIndex === expectedCoverPageIndex` をすべて満たす場合のみ `{ ...existing, coverBlob, coverStatus: "ready", coverUpdatedAt: coverUpdatedAt ?? now }` へ更新する（既 `ready`・`error`・設定変更済み・ゴミ箱巻・同一バッチ内既適用重複は非上書き、破損レコードは削除＆`logStorageCorruption` 記録、**`existing.updatedAt` は一切変更しない**）。更新できた巻の `CoverExtractionVolumeUpdateEvent[]` を返却し、`CoverExtractionScheduler.notifyVolumesRestored` によるリアルタイム UI 反映へ接続する。

### 3.7 `collections` / `seriesCollections` / `bookmarks`（`v0.3`〜`v0.6`）

- **`collections`（カスタム棚・スマートコレクション定義 / `v0.3 [4/4]`〜）**:
  - `id` (PK: UUID v4), `name` (`string`: 前後トリム済み 1〜40 文字), `kind` (`'manual' | 'smart'`), `smartFilterJson` (`string | null`: `kind === 'manual'` は `null`、`kind === 'smart'` は `{ version: 1, criteria: BookshelfFilterCriteria }` JSON), `sortOrder` (`number`, Indexed), `createdAt` (`number`), `updatedAt` (`number`, Indexed: LWW 同期用), `deletedAt` (`number | null`, Indexed: Tombstone)
- **`seriesCollections`（手動コレクションとシリーズの多対多中間テーブル / `v0.3 [4/4]`〜）**:
  - `id` (PK: `${collectionId}:${seriesId}`), `collectionId` (`string`, Indexed), `seriesId` (`string`, Indexed), `addedAt` (`number`), `updatedAt` (`number`, Indexed: LWW 同期用), `deletedAt` (`number | null`, Indexed: Tombstone)
- **`CollectionsRepository` 契約（`src/storage/repositories/collectionsRepository.ts` / `v0.3 [4/4]`〜）**:
  - **FIFO 直列化 ＆ 破損レコード保護**: 内部 Promise キューで全メソッド（`listActiveCollections`, `createManualCollection`, `createSmartCollection`, `renameCollection`, `updateSmartCollectionFilter`, `moveCollectionOrder`, `softDeleteCollection`, `listActiveMemberships`, `listCollectionIdsBySeriesId`, `setSeriesCollections`）を FIFO 直列実行し、`now` / `idGenerator` を DI 可能とする。必須構造欠損行のみ除外・削除（§5.1 準拠の `diagnosticLogger.warn("storage", ...)` 記録必須）するが、`kind === 'smart'` の `smartFilterJson` 内容破損自体は DB から物理削除せず保持し、上位の `parseSmartFilterJson`（プロトタイプ汚染耐性・`hasOwnProperty` ホワイトリスト）にて診断 WARN 記録＋「条件破損（0 件扱い）」へ安全フォールバックする。
  - **名称バリデーション・条件更新・並び替え・未存在/種別不一致契約**:
    - 作成・リネーム時は前後トリム・1〜40 文字・アクティブ棚間の同名重複不可（NFKC・連続空白圧縮・小文字化一致判定）を検証し、不正名称・同名重複は例外を送出する。
    - `renameCollection(id, name)`: 未存在または論理削除済み ID の場合は `null` を返す（アクティブ行のみ更新して更新後レコードを返す）。
    - `updateSmartCollectionFilter(id, criteria)`: 未存在または論理削除済み ID の場合は `null` を返す。`kind !== "smart"`（手動コレクション ID 指定）または空条件（`!hasActiveBookshelfFilter(criteria)`）の場合は例外を送出する。
    - 新規作成時の `sortOrder` はアクティブ棚の最大 `sortOrder + 1`（0 件時は `0`）とする。`moveCollectionOrder(id, "up" | "down")` は戻り値 `Promise<boolean>` とし、先頭を `"up"`・末尾を `"down"`・未存在/論理削除済み ID 指定時は `updatedAt` 非変更の no-op で `false` を返す。移動可能な場合は単一 `rw` トランザクションで隣接アクティブ棚と `sortOrder` をスワップし双方の `updatedAt = now` を更新して `true` を返す（将来 LWW 同期等で隣接 2 行の `sortOrder` が同値になっていた場合は、アクティブ棚全体の `sortOrder` を `0, 1, 2, ...` へ連番正規化しつつ対象 2 行の順序を入れ替え、変更対象行の `updatedAt = now` を更新して順序入替を確実に保証する）。
  - **単一 `rw` カスケード論理削除（Tombstone）**: `softDeleteCollection(id)` は戻り値 `Promise<boolean>` とし、未存在または既に論理削除済みの場合は `updatedAt` 非変更の no-op で `false` を返す。アクティブ行の場合は単一 `rw` トランザクション内で対象 `collections` 行と紐づく全アクティブ `seriesCollections` 行へ `deletedAt = now, updatedAt = now` を同時設定して `true` を返す。
  - **手動棚所属の一括同期（Tombstone 復活＆元 `addedAt` 維持）**: `setSeriesCollections(seriesId, targetCollectionIds)` は入力 `targetCollectionIds` から重複を排除した上で、現在アクティブ（`deletedAt === null`）かつ `kind === "manual"` のコレクション ID のみへ安全にフィルタし（`kind === "smart"`・論理削除済み・未存在 ID は無視）、単一 `rw` トランザクションで所属差分を同期する。新規追加は `${collectionId}:${seriesId}` で作成（`addedAt = updatedAt = now, deletedAt = null`）、過去解除済み Tombstone 行の再追加は **元の `addedAt` を維持** したまま `deletedAt = null, updatedAt = now` へ復活させ、解除対象は `deletedAt = now, updatedAt = now` を設定する。
- **`bookmarks`（一言メモ付きページしおり / `v0.6`〜 `#269`）**:
  - カラム定義：
    - `id` (PK: UUID v4)
    - `volumeId` (`string`, Indexed: 対象 Google Drive 巻の `volumes.id`)
    - `pageIndex` (`number`, `[volumeId+pageIndex]` 複合インデックス対象: 0 始まり物理基準ページ番号の安全整数 `>= 0`)
    - `note` (`string`: 改行/タブ空白置換＋制御文字除去・前後トリム済み 0〜100 文字、空文字 `""` 許容)
    - `createdAt` (`number`: 初回登録 UNIX ms)
    - `updatedAt` (`number`, Indexed: LWW 同期・更新時刻 UNIX ms)
    - `deletedAt` (`number | null`, Indexed: Tombstone 論理削除時刻 UNIX ms)
  - **`BookmarksRepository` 契約（`src/storage/repositories/bookmarksRepository.ts` / `v0.6`〜）**:
    - **FIFO 直列化 ＆ DI**: 内部 Promise キューで全メソッド（`listByVolumeId`, `listActive`, `upsertBookmark`, `softDeleteBookmark`）を FIFO 直列実行し、`now` / `idGenerator` を DI 可能とする。
    - **一言メモ正規化（`normalizeBookmarkNote`）**: `\r` / `\n` / `\t` を半角スペース `" "` へ置換し、残余 C0/C1 制御文字（`<= 0x1f`, `0x7f..0x9f`）を除去した上で前後空白をトリムし、**空文字 `""`（メモなし 1 タップ登録）〜最大 `100` 文字（`BOOKMARK_NOTE_MAX_LENGTH = 100`）** を許容する（100 文字超過時は例外を送出して登録・更新を拒否する）。
    - **読み取り時破損レコード保護**: `id`・`volumeId` が非空文字列、`pageIndex` が `0` 以上の安全整数、`typeof note === "string"` かつ `note.length <= 100`、`createdAt` / `updatedAt` が有限数、`deletedAt === null || Number.isFinite(deletedAt)` を検証し、不正レコードを検出した場合は読み取り結果から除外した上で DB から自動削除し、§5.1 準拠の `diagnosticLogger.warn("storage", ...)` を記録する。
    - **1 巻 × 同一ページ最大 1 件 Upsert ＆ Tombstone 復活（`upsertBookmark({ volumeId, pageIndex, note })`）**: 入力検証（`volumeId` 非空、`pageIndex` 非負安全整数、`normalizeBookmarkNote(note)`）の後、単一 `rw` トランザクション内で `[volumeId+pageIndex]` を走査する。アクティブ行（`deletedAt === null`）が存在する場合は代表行（`updatedAt` 最大・同値時は `id` 昇順）の `id` および `createdAt` を維持したまま `{ note, updatedAt: now, deletedAt: null }` へ更新する（万が一重複アクティブ行が存在する場合は非代表行を `deletedAt = now, updatedAt = now` で整合整理する）。アクティブ行がなく Tombstone 行（`deletedAt !== null`）のみ存在する場合は、最新 Tombstone の `id` と `createdAt` を維持して `{ note, updatedAt: now, deletedAt: null }` へ復活させる。いずれも存在しない場合のみ UUID v4 で新規レコード（`createdAt = updatedAt = now, deletedAt = null`）を作成する。
    - **論理削除（`softDeleteBookmark(id)`）**: 単一 `rw` トランザクションで実行し、戻り値 `Promise<boolean>` を返す。未存在または既に `deletedAt !== null` の場合は `updatedAt` 非変更の no-op で `false` を返し、アクティブ行の場合は `{ deletedAt: now, updatedAt: now }` を設定して `true` を返す。
    - **一覧取得（`listByVolumeId(volumeId)` / `listActive()`）**: `listByVolumeId(volumeId)` は対象巻のアクティブ行を **`pageIndex` 昇順 → `updatedAt` 降順 → `id` 昇順** で返す。`listActive()` は全巻のアクティブ行を単一クエリで取得（N+1 回避）し、**`updatedAt` 降順 → `id` 昇順** で返す（`SCR-01` 本棚先頭「しおり」枠で可視巻・シリーズと結合して利用する）。

---

## 4. スキーマ進化・テスト初期化契約（`resetTestDb()`）

1. **段階的テーブル有効化ルール**:
   - `Phase 1` 時点では `version(1)`（`syncMeta`）が稼働中。
   - `v0.1` で `version(2)`（`zipIndexCache`, `readingProgress`）を先行定義し、`#19` で `ZipIndexCacheRepository` による `zipIndexCache` 読み書き・LRU 整理を有効化し、`#22` で `readingProgress` の Repository / UI 利用を有効化する。
   - `v0.2` では第 1 弾の `#23` で `version(3)`（`driveSyncRoots`, `series`, `volumes`）の 3 テーブル定義を先行確定させて `DriveSyncRootsRepository`（および `SCR-04` ルートフォルダ管理 UI）を有効化し、続く `#24` で `series` / `volumes` の Repository および Drive スキャン・差分同期を有効化する。
   - `v0.3` では第 1 弾の `#123` で `version(4)`（`driveSyncRoots` への `metadataFetchEnabled` インデックス拡張および `collections`, `seriesCollections` の 2 テーブル先行定義）を加算定義し、`.upgrade()` で既存 `version(3)` の `driveSyncRoots` 行へ `metadataFetchEnabled: 1` を `updatedAt` 非汚染で補完する（`collections` / `seriesCollections` の `CollectionsRepository` および UI は `#126` で有効化）。`v0.4`（`#127`）では `version(4)` を維持したまま `driveSyncRoots` へ館表示メタ 3 属性（`displayName`, `iconPreset`, `themePreset`）を非インデックス後方互換拡張として追加し（読み取り時透過正規化）、`v0.6`（`#269`）で **`version(5)`（`bookmarks: "id, volumeId, [volumeId+pageIndex], updatedAt, deletedAt"`）** を加算的に定義する（新規テーブル追加のみのため `.upgrade()` は不要）。
   - `v0.7`（`#283` / `#300` / `#301`）および **`v0.8`（`#324`）** では大量 `coverBlob` を伴う不要な移行リスクを回避するため **現行 `version(5)` をそのまま維持** し（表紙バックアップ設定・ローカルマニフェストキャッシュ・未完了復元マーカーは `syncMeta` 専用キーへ格納）、`src/storage/db.test.ts` にて実データ投入済みの `v1 → v5` および `v4 → v5` マイグレーション保護テスト（全テーブル既存レコード非消失）および移行・オープン失敗時の自動削除非実行テストを常設検証する。
2. **`resetTestDb()` の不変契約**:
   - `resetTestDb(targetDb = db)` は、その時点で `ExLibrisDatabase` に定義されている **`targetDb.tables` 全件に対して `table.clear()` をトランザクションまたは並列で実行** し、テスト間の状態汚染を完全にゼロにする。
   - `ServiceProvider` による `window.__exLibrisServices` テスト用フック（`resetTestDb`・`collectionsRepo`・`bookmarksRepo`・`cloudBackupSettingsRepo`・`coverBackupMetaRepo`・`cloudBackupScheduler`・`coverBackupScheduler`・`mockDriveAppDataClient`・`setTestCloudBackupAutoRun`・`setTestCoverBackupAutoRun`・`coverExtractionScheduler`・`setTestCoverExtractionAutoRun`・`metadataEnrichmentScheduler`・`setTestMetadataEnrichmentAutoRun`・`mockMetadataHttpClient`・`metadataRequestController` 等）の公開は `!Capacitor.isNativePlatform() && (import.meta.env.DEV || import.meta.env.MODE === "test" || navigator.webdriver === true)`（`shouldExposeResetTestDb`）を満たす開発・テスト・E2E（WebDriver）環境のみに限定し（`resetTestDb` ではモックアダプタ・`sessionStorage` テストフラグ初期化に加えて `await coverExtractionScheduler.resetForTest()`・`await metadataEnrichmentScheduler.resetForTest()`・`await cloudBackupScheduler.resetForTest()`・`await coverBackupScheduler.resetForTest()`［WebDriver 環境では既定の `pause("test-harness")` も再適用］・`metadataRequestController.resetForTest()`・`resetCoverExtractionState()`・`resetMetadataEnrichmentState()`・`resetCloudBackupState()`・`resetCoverBackupState()`・`resetBookshelfUiState()`・`resetDriveSyncState()`・`resetSecretModeState()`・`resetReaderNavigationIntent()`・`resetStorageHealthState()` を同時実行して進行中バックグラウンドジョブとオンメモリ状態を完全初期化する）、Android ネイティブ実機および通常の本番ブラウザ環境ではプロパティを省略（`undefined`）して誤削除・テスト制御経路を公開しない。

---

## 5. ストレージ保護・破損可視化・DB 初期化安全ガード・空/異常 DB 検知契約（`v0.7 [1/3]` `#283`）

### 5.1 全 12 Repository 共通破損可視化契約（無言削除廃止 / `src/storage/storageDiagnostics.ts`）

1. **共通ロギングヘルパー契約（`logStorageCorruption`）**:
   - `src/storage/storageDiagnostics.ts` に `logStorageCorruption({ logger, table, count, reason, action })` を定義し、全 12 Repository（`bookmarks`, `cloudBackupSettings`, `coverBackupMeta`, `collections`［`collections`・`seriesCollections`］, `driveSyncMeta`, `driveSyncRoots`, `metadataSettings`, `readerSettings`, `readingProgress`, `series`, `volumes`, `zipIndexCache`）へ DI 可能（既定は `diagnosticLogger`）な共通インターフェースとして組み込む。
   - **破損検出時の振る舞い**: 既存の自動フォールバック削除（`action: "deleted"`）または安全スキップ（`action: "skipped"`：`readingProgressRepository.listRecentLocal` 等）の動作自体は維持しつつ、**無言削除・無言スキップを全面廃止** し、必ず `logger.warn("storage", ...)` を 1 行記録する（`metadataSettingsRepository` の既存 `"metadata"` スコープも `"storage"` スコープへ統一する）。
   - **機密・プライバシー非出力原則**: ログ出力に含めてよい情報は **テーブル名（`table`）・件数（`count`）・固定理由コード（`reason`：例 `invalid-record`, `invalid-json`, `invalid-schema`, `corrupt-entry`, `invalid-sync-meta`）・対処区分（`action`: `"deleted" | "skipped"`）のみ** とし、レコード ID・フォルダ ID・作品タイトル・コレクション名・ファイル名・しおりメモ・API キー・トークン等の機密／プライバシー情報は一切含めない。
   - **JSON 埋め込みカラム（`series.readerPresetJson`・`collections.smartFilterJson`）の非破壊可視化契約**:
     - `series.readerPresetJson`: `SeriesRepository` 読取時（`loadValidRecords` / `loadValidSeriesById`）に `readerPresetJson !== null && parseReaderPresetJson(readerPresetJson) === null` を検出した場合は、`series` 行本体を削除せず保持したまま `logStorageCorruption({ table: "series", count, reason: "invalid-json", action: "skipped" })` を `"storage"` スコープへ非機密記録する（上位 `parseReaderPresetJson` は従来どおり `null` へ安全フォールバック）。
     - `collections.smartFilterJson`: 従来どおり `collections` 行本体を削除せず保持し、上位 `BookshelfPage` の `logBrokenSmartCollections`（`"bookshelf"` スコープ）による `warn` 通知においても `collection.name` 等のプライバシー情報を出力しない非機密 `detail`（例: `count=1, reason=invalid-smart-filter-json`）へ整理して診断ログ全体の非機密原則と統一する。

### 5.2 明示的 DB 初期化 ＆ スキーマ移行安全ガード（`src/storage/dbLifecycle.ts`）

1. **インスタンス単位冪等ガード登録 ＆ 子 `useEffect` 先行の Single-Flight 安全オープン（`attachDatabaseLifecycleGuards` / `openDatabaseSafely`）**:
   - `attachDatabaseLifecycleGuards({ database, logger })` は `WeakSet<Dexie>` 等を用いて `ExLibrisDatabase` インスタンス単位で **冪等に 1 回のみ** 以下イベントを登録する：
     - `database.on("blocked")`: 他コンテキストによるアップグレード待機を検知した際、`logger.warn("storage", "IndexedDB upgrade blocked by another connection", "db=v5")` を記録する。
     - `database.on("versionchange")`: 他コンテキストからのスキーマ変更要求を検知した際、`logger.warn("storage", "IndexedDB versionchange detected; closing connection safely", ...)` を記録した上で、Dexie 4 の既定 `{ disableAutoOpen: true }` による恒久 `DatabaseClosedError` 化と標準リスナーの二重発火を防ぐため、必ず **`database.close({ disableAutoOpen: false })` を実行して `return false`** する。
   - **React 19 子先行 `useEffect` に対する起動順序保証**: React 19 では子コンポーネントの `useEffect` が親コンポーネントの `useEffect` より先に発火するため、`attachDatabaseLifecycleGuards(db)` は `ExLibrisDatabase` 初期化または `ServiceProvider` 生成時（子画面 `useEffect` より確実に先行する同期タイミング）に実行し、起動時の初回 `openDatabaseSafely()` も `ServiceProvider` 同期初期化または親の `useLayoutEffect` 内で子画面の初回 DB クエリより先に開始させる。
   - `openDatabaseSafely({ database, logger })` は `database.open()` を単一 Single-Flight Promise で共有し、**`.finally()` で in-flight 参照を必ず解放** する（クローズ後・`resetTestDb()` 後・障害からの「状態を更新」再試行時に安全に再オープンできること）。
2. **自動全消去（`db.delete()`）の絶対禁止とエラー分類**:
   - `database.open()` または Dexie スキーマ移行で例外が発生した場合、**`database.delete()` やテーブル全消去を自動で実行してはならない**。
   - 例外名に基づき非機密の障害種別へ分類する：
     - `VersionError` / `UpgradeError` / `SchemaError`（および `inner` が上記に該当する場合）→ **`healthKind: "migration-error"`**
     - その他の DB オープン・ストレージ例外（`QuotaExceededError`, `InvalidStateError`, `UnknownError`, `OpenFailedError` 等）→ **`healthKind: "db-error"`**
   - 失敗時は `logger.error("storage", ...)` へエラー名・想定 DB バージョンのみを記録し、上位へ構造化結果 `{ ok: false, healthKind, errorCode }` を返却する（未捕捉例外でアプリをクラッシュさせない）。

### 5.3 ストレージ診断スナップショット ＆ 再計測契約（`src/storage/storagePersistence.ts`）

1. **`collectStorageDiagnosticsSnapshot` ＆ `refreshStorageDiagnostics` 契約**:
   - すべての初回計測・自動再計測・手動「状態を更新」（`refreshStorageDiagnostics`）は **先頭で必ず `openDatabaseSafely()` を経由** する。オープン失敗時は `phase: "error"`・`healthKind: "migration-error" | "db-error"`・`errorCode` を維持（または更新）し、回復成功時は `phase: "ready"` へ復帰した上でスナップショットを反映する。
   - 既存の `resolveStoragePersistence()`（`navigator.storage.persist?.()` → 未対応時 `persisted?.()` → `"granted" | "denied" | "unavailable"` へ正規化）に加え、`resolveStorageEstimate()`（`navigator.storage.estimate?.()` から有限非負整数の `usageBytes: number | null` / `quotaBytes: number | null` を安全抽出、未対応・例外時は `{ usageBytes: null, quotaBytes: null }`）および DB 生件数スナップショット（`counts`）を収集する：
     - `activeRootCount`: `driveSyncRoots` のアクティブ行（`deletedAt === null`、シークレット館含む）件数
     - `activeSeriesCount`: `series` のアクティブ行（`deletedAt === null`、シークレット館含む）件数
     - `activeVolumeCount`: `volumes` の非ゴミ箱行（`isTrashed === 0`、破損行除く）件数
     - `cachedCoverCount`: 破損行を除く全 `volumes` 行（`v0.6` 以前の既存ゴミ箱巻・削除済みルート残留含む）のうち **`record.coverBlob !== null || record.coverStatus === "ready"`** を満たす件数（`clearAllCoverBlobs()` の解放対象と 1 対 1 一致、`coverStatus === "error"` かつ `coverBlob === null` は含めない）
     - `zipIndexCacheCount`: `zipIndexCache` の総件数（`zipIndexCache.count()`）
   - **5,000 巻規模でのメモリスパイク防止**: `volumes` 件数・`cachedCoverCount` 集計では全 `coverBlob` を一括ヒープ展開する `toArray()` を避け、Dexie カーソル走査（`.each()`）またはインデックス `count()` を用いる。
   - `reportStoragePersistenceAndSummary` は起動時の明示的 `openDatabaseSafely()` 成功後に上記スナップショットを収集し、`[storage]` 1 行要約ログ（例: `Storage initialized (db=v5, persisted=false, usage=123456, quota=987654321, roots=2, series=2139, volumes=5000, covers=4900, zipCache=120)`）を `info` 記録する（`usage`/`quota` 取得不可時は `unavailable` 表記）。

### 5.4 ストレージ健全性ストア ＆ 空/異常 DB 検知契約（`src/storage/storageHealthStore.ts`）

1. **状態モデル（Zustand ストア）**:
   ```ts
   export type StoragePersistenceState = "granted" | "denied" | "unavailable";

   export type StorageHealthKind =
     "healthy" | "empty-while-linked" | "db-error" | "migration-error";

   export interface StorageTableCounts {
     readonly activeRootCount: number;
     readonly activeSeriesCount: number;
     readonly activeVolumeCount: number;
     readonly cachedCoverCount: number;
     readonly zipIndexCacheCount: number;
   }

   export interface StorageHealthSnapshot {
     readonly phase: "initializing" | "ready" | "error";
     readonly healthKind: StorageHealthKind;
     readonly dbVersion: number;
     readonly persistence: StoragePersistenceState;
     readonly usageBytes: number | null;
     readonly quotaBytes: number | null;
     readonly counts: StorageTableCounts;
     readonly errorCode: string | null;
     readonly lastCheckedAt: number | null;
   }
   ```
2. **再計測トリガー一覧**:
   - ストレージ診断スナップショットは以下 6 契機で `refreshStorageDiagnostics()` を経由して最新化する：①アプリ起動時初回評価、②`SettingsPage`（`SCR-04`）マウント時（`initialSnapshot === undefined`）、③ルート登録成功時（`upsertRoot`）・ルート登録解除成功時（`removeRoot`）、④Drive 同期完了時（`driveSyncStateStore.completedSyncCount` 更新時）、⑤手動キャッシュクリア完了時、⑥`SCR-04`「状態を更新」ボタン押下時。
3. **`empty-while-linked` の厳格状態遷移ルールと誤検知防止・シークレット館隔離（`AC-BS-38` 整合）**:
   - **突入条件（起動時初回評価のみ）**: 起動時初期化フローにおいて、`openDatabaseSafely()` と並行（または先行）開始した既存認証セッション復元（ユーザーが明示的に新規 `signIn()` を発火していない状態での初回 `getSession()` が非 `null` セッションを返した場合）で Google 連携済みと確定し、かつ DB 正常オープン済み（`phase === "ready"`）、かつ DB 生件数が **`counts.activeRootCount === 0 && counts.activeSeriesCount === 0`** のときのみ `healthKind = "empty-while-linked"` へ突入させ、`diagnosticLogger.warn("storage", ...)` をセッション内 1 回のみ記録する（重複ログ抑止）。
   - **セッション中再計測からの新規突入禁止（復帰専用）**: 起動時初回評価が完了した後のセッション中再計測（例: ルートを 1 件登録していたユーザーが `SCR-04` で意図的に `removeRoot` して `0/0` にした操作や、起動後未連携状態からの新規 `signIn()`）からは **`"empty-while-linked"` へ新規突入させない**。セッション中再計測で `activeRootCount > 0 || activeSeriesCount > 0` となった場合は、現在の `"empty-while-linked"` を **`"healthy"` へ自動復帰** させる。
   - **ログアウト（セッション `null` 遷移）時の解除**: `GoogleAuthBridge.subscribeSession` 等でセッションが `null`（`signOut`）へ変化した際、現在の `healthKind === "empty-while-linked"` であれば即座に **`"healthy"` へ戻し**、未連携状態での異常残留や `#301` 復元誘導の誤作動を防止する。
   - **シークレット館隔離（`AC-BS-38`）**: シークレット館のみ登録されており `isSecretVisible === false` の場合でも、`counts.activeRootCount >= 1`（DB 生件数判定）となるため `"empty-while-linked"` と誤検知せず `"healthy"` を維持する。またシークレット館の存在を UI や診断ログへ一切漏洩しない。
   - **後続 `#301` との接続契約**: `#283` では `storageHealthStore` の `healthKind === "empty-while-linked"` シグナルと `[storage]` `warn` ログおよび `SCR-04` ストレージ保護・診断セクションの状態表示までを整備し、`SCR-01` 上の `appDataFolder` バックアップ復元誘導バナー UI は `#301`（`[v0.7][3/3]`）で本ストアを購読して接続する。

### 5.5 再生成可能キャッシュ一括解放調停（`SCR-04` 手動キャッシュクリア）

1. **実行順序と排他保護（再開前同期＆無条件 `resume` 保証）**:
   - `CoverExtractionScheduler.pause("storage-maintenance")`・`CloudBackupScheduler.pause("storage-maintenance")`・**`CoverBackupScheduler.pause("storage-maintenance")`**（`#324`）を同期呼び出しして進行中の表紙抽出・バックアップ・表紙パック復元ジョブによる DB 書込レースを遮断する。
   - `try` ブロック内で以下を **`"storage-maintenance"` 一時停止を維持したまま** 順番に実行する：
     1. 進行中表紙パック復元があれば中断待機し `pendingCoverRestoreJson` を消去して `"cover-restore"` 一時停止を解除する（クラウド上の表紙パック自体は削除せず、クリア直後に自動パック復元を暴発させない、`#324`）。
     2. `volumesRepo.clearAllCoverBlobs()`（`coverBlob !== null || coverStatus === "ready"` のみ解放、`error` 巻・`updatedAt`・蔵書メタ/進捗/しおりは非変更）および `zipIndexCacheRepo.clearAll()` を実行し、解放件数を取得する。
     3. `diagnosticLogger.info("storage", ...)` に解放件数（`covers`, `zipCache` のみ、非機密）を記録する。
     4. 停止維持のまま **`await coverExtractionScheduler.syncQueue()`**（`pauseReasons.size > 0` の間はワーカーを起動せずキューと件数のみ最新化）および **ストレージ診断スナップショット再取得（`refreshStorageDiagnostics()`）** を完了させ、再開直後の表紙抽出書込によるスナップショット汚染レースを遮断する。
   - `finally` ブロックでは **`isMountedRef.current` 等の UI マウント状態に依存せず、無条件に 3 スケジューラの `resume("storage-maintenance")` を呼び出す**（画面離脱・アンマウント競合時でも `"storage-maintenance"` が残留して永久停止しないことを保証）。

---

## 6. `appDataFolder` クラウドバックアップ対象マッピング（`v0.7 [2/3]` `#300`・`v0.8` `#324`）

Dexie `version(5)` のローカル DB から Google Drive `appDataFolder` へ保存する軽量メタ（`.json.gz` / `schemaVersion: 1`）および分離表紙差分パック（`ELCP` v1 ＋ マニフェスト）の詳細契約は [providers/cloud-backup.md](providers/cloud-backup.md) を正本とする。

- **軽量メタ `.json.gz` バックアップ対象**: `driveSyncRoots`・`series`・`volumes`（`coverBlob` / `coverStatus` / `coverUpdatedAt` を除く全メタ行）・`readingProgress`（`vol:*` のみ）・`collections`・`seriesCollections`・`bookmarks`（以上 Tombstone 込）・`syncMeta['defaultReaderSettingsJson']`。
- **分離表紙差分パック（`ELCP` v1）対象（`#324`）**: 有効ルート所属・非ゴミ箱かつ `coverStatus === "ready" && coverBlob !== null` の全 `volumes.coverBlob`（`b0` 通常館／`b1` シークレット館へ物理分離、代表巻優先）。
- **クラウドバックアップ完全除外**: `zipIndexCache`・`readingProgress`（`local:*`）・`syncMeta['metadataSettingsJson']`（Google Books API キー）・Drive 同期カーソル（`driveStartPageToken` 等）・`syncMeta['cloudBackupSettingsJson']`・`syncMeta['coverBackupLocalManifestJson']`・`syncMeta['pendingCoverRestoreJson']`・OAuth トークン。
