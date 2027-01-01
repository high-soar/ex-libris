---
type: spec-architecture
title: "4層＋マルチスレッドアーキテクチャと共通インターフェース契約"
description: "Streaming & Provider・Engine Worker・Storage・Viewer & Bridge の4層責務境界、Zero-Copy 転送、メモリ予算定数、および TypeScript コア契約の正本"
status: "Approved"
updated: "2027-01-01"
tags:
  [
    architecture,
    web-worker,
    webgl2,
    comlink,
    capacitor,
    cache,
    oauth,
    android,
    apk,
    shader,
    backup,
  ]
related_specs:
  - docs/index.md
  - docs/specs/requirements.md
  - docs/specs/db-schema.md
  - docs/specs/screen-transitions.md
  - docs/specs/engine/cover-extraction.md
  - docs/specs/engine/zip-streaming.md
  - docs/specs/engine/webgl2-renderer.md
  - docs/specs/features/bookshelf.md
  - docs/specs/features/series-detail.md
  - docs/specs/features/reader.md
  - docs/specs/features/settings.md
  - docs/specs/providers/google-drive.md
  - docs/specs/providers/cloud-backup.md
  - docs/specs/providers/filename-parser.md
  - docs/specs/providers/metadata-api.md
  - docs/guidelines/workflow.md
  - docs/guidelines/testing.md
related_tests:
  - src/App.test.tsx
  - src/app/ServiceProvider.test.tsx
  - src/app/coordinatorClient.test.ts
  - src/app/coverWorkerClient.test.ts
  - src/app/serviceContext.test.ts
  - src/bridges/app/capacitorAppBridge.test.ts
  - src/bridges/app/mockAppBridge.test.ts
  - src/bridges/http/capacitorMetadataHttpClient.test.ts
  - src/bridges/http/metadataHttpErrors.test.ts
  - src/bridges/http/mockMetadataHttpClient.test.ts
  - src/bridges/volume-key/capacitorVolumeKeyBridge.test.ts
  - src/bridges/volume-key/mockVolumeKeyBridge.test.ts
  - src/diagnostics/diagnosticLogger.test.ts
  - src/engine/constants.test.ts
  - src/engine/cache/L2ByteCache.test.ts
  - src/engine/cover/CoverExtractionSchedulerCore.test.ts
  - src/engine/cover/CoverResizeWorkerCore.test.ts
  - src/engine/cover/MockCoverArchiveRangeReader.test.ts
  - src/engine/crop/autoCropAnalyzer.test.ts
  - src/engine/io/GoogleDriveRangeReader.test.ts
  - src/engine/io/LocalFileReader.test.ts
  - src/engine/prefetch/AdaptivePrefetcher.test.ts
  - src/engine/workers/CoordinatorCore.test.ts
  - src/engine/workers/comlinkErrorHandler.test.ts
  - src/engine/workers/coordinatorTransfer.test.ts
  - src/engine/zip/decompressSlice.test.ts
  - src/engine/zip/zipIndexValidation.test.ts
  - src/engine/zip/zipParser.test.ts
  - src/features/bookshelf/BookPulloutPreviewModal.test.tsx
  - src/features/bookshelf/BookshelfCollectionBar.test.tsx
  - src/features/bookshelf/BookshelfPage.test.tsx
  - src/features/bookshelf/BookshelfSearchModal.test.tsx
  - src/features/bookshelf/BookshelfWingStatusStrip.test.tsx
  - src/features/bookshelf/CloudBackupRecoveryBanner.test.tsx
  - src/features/bookshelf/CollectionManagerModal.test.tsx
  - src/features/bookshelf/LibraryBreadcrumbBar.test.tsx
  - src/features/bookshelf/LibraryDirectoryBayList.test.tsx
  - src/features/bookshelf/LibraryBookmarkShelfSection.test.tsx
  - src/features/bookshelf/LibraryKineticStage.test.tsx
  - src/features/bookshelf/LibraryLocalArchiveCard.test.tsx
  - src/features/bookshelf/LibraryNeighborNavBar.test.tsx
  - src/features/bookshelf/LibraryQuickRail.test.tsx
  - src/features/bookshelf/LibraryQuickResumeBar.test.tsx
  - src/features/bookshelf/LibraryWingGateList.test.tsx
  - src/features/bookshelf/RecentLocalHistorySection.test.tsx
  - src/features/bookshelf/VirtualBookShelfTiers.test.tsx
  - src/features/bookshelf/bookshelfUiStateStore.test.ts
  - src/features/reader/localReaderSessionStore.test.ts
  - src/features/reader/spreadLayout.test.ts
  - src/features/reader/readerGesture.test.ts
  - src/features/reader/readerNavigationIntentStore.test.ts
  - src/features/reader/readerVolumeNavigation.test.ts
  - src/features/reader/ReaderZoomResetPill.test.tsx
  - src/features/reader/ReaderHudOverlay.test.tsx
  - src/features/reader/ReaderNextVolumeBar.test.tsx
  - src/features/reader/ReaderBookmarkSheet.test.tsx
  - src/features/reader/ReaderShaderSheet.test.tsx
  - src/features/reader/ReaderPage.test.tsx
  - src/features/series-detail/SeriesCollectionsModal.test.tsx
  - src/providers/filename/textNormalization.test.ts
  - src/providers/filename/mangaFilenameParser.test.ts
  - src/providers/gdrive/driveHttpClient.test.ts
  - src/providers/gdrive/googleDriveSyncClient.test.ts
  - src/providers/gdrive/mockDriveSyncClient.test.ts
  - src/providers/gdrive/driveSyncEngine.test.ts
  - src/providers/metadata/metadataRequestController.test.ts
  - src/providers/metadata/xmlParser.test.ts
  - src/providers/metadata/ndlMetadataClient.test.ts
  - src/providers/metadata/anilistMetadataClient.test.ts
  - src/providers/metadata/googleBooksMetadataClient.test.ts
  - src/providers/metadata/metadataMatcher.test.ts
  - src/providers/metadata/MetadataEnrichmentSchedulerCore.test.ts
  - src/providers/sync/CloudBackupSchedulerCore.test.ts
  - src/providers/sync/backupCompression.test.ts
  - src/providers/sync/backupFormat.test.ts
  - src/providers/sync/cloudBackupErrors.test.ts
  - src/providers/sync/cloudBackupRestore.test.ts
  - src/providers/sync/googleDriveAppDataClient.test.ts
  - src/providers/sync/mockDriveAppDataClient.test.ts
  - src/shared/bookshelf/bookshelfSearchEngine.test.ts
  - src/shared/bookshelf/collectionFilterCodec.test.ts
  - src/shared/bookshelf/collectionEvaluation.test.ts
  - src/shared/bookshelf/kineticStageMath.test.ts
  - src/shared/bookshelf/libraryStackModel.test.ts
  - src/shared/bookshelf/searchWarpResolver.test.ts
  - src/shared/bookshelf/seriesOrdering.test.ts
  - src/shared/bookshelf/virtualShelfMath.test.ts
  - src/shared/bookshelf/wingTheme.test.ts
  - src/shared/constants/app.test.ts
  - src/shared/reader/ReaderTapZoneDiagram.test.tsx
  - src/shared/reader/readerSettings.test.ts
  - src/shared/reader/tapZone.test.ts
  - src/shared/router/RouterProvider.test.tsx
  - src/shared/router/routeMatcher.test.ts
  - src/shared/router/routerContext.test.ts
  - src/shared/sync/cloudBackupStateStore.test.ts
  - src/shared/sync/coverExtractionStateStore.test.ts
  - src/shared/sync/driveSyncStateStore.test.ts
  - src/shared/sync/metadataEnrichmentStateStore.test.ts
  - src/shared/ui/CoverThumbnail.test.tsx
  - src/shared/ui/useModalFocusTrap.test.ts
  - src/shared/ui/useViewportVolumeObserver.test.ts
  - src/storage/db.test.ts
  - src/storage/dbLifecycle.test.ts
  - src/storage/storageDiagnostics.test.ts
  - src/storage/storageHealthStore.test.ts
  - src/storage/storagePersistence.test.ts
  - src/storage/repositories/bookmarksRepository.test.ts
  - src/storage/repositories/cloudBackupSettingsRepository.test.ts
  - src/storage/repositories/collectionsRepository.test.ts
  - src/storage/repositories/driveSyncMetaRepository.test.ts
  - src/storage/repositories/driveSyncRootsRepository.test.ts
  - src/storage/repositories/metadataSettingsRepository.test.ts
  - src/storage/repositories/seriesRepository.test.ts
  - src/storage/repositories/volumesRepository.test.ts
  - src/storage/repositories/zipIndexCacheRepository.test.ts
  - src/storage/repositories/readingProgressRepository.test.ts
  - src/storage/repositories/readerSettingsRepository.test.ts
  - src/features/bookshelf/bookshelfViewModel.test.ts
  - src/features/series-detail/MetadataSearchModal.test.tsx
  - src/features/series-detail/SeriesDetailPage.test.tsx
  - src/features/series-detail/SeriesMetadataEditModal.test.tsx
  - src/features/series-detail/metadataDisplay.test.ts
  - src/features/settings/CloudBackupRestoreModal.test.tsx
  - src/features/settings/CloudBackupSection.test.tsx
  - src/features/settings/CoverExtractionSection.test.tsx
  - src/features/settings/DriveSyncRootsSection.test.tsx
  - src/features/settings/MetadataProviderSection.test.tsx
  - src/features/settings/ReaderDefaultSettingsSection.test.tsx
  - src/features/settings/SettingsPage.test.tsx
  - src/features/settings/StorageCacheClearModal.test.tsx
  - src/features/settings/StorageDiagnosticsSection.test.tsx
  - src/features/settings/cloudBackupDisplay.test.ts
  - src/features/settings/settingsNavigationIntentStore.test.ts
  - src/webgl/ReaderCanvas.test.tsx
  - src/webgl/WebGLRendererCore.test.ts
  - src/webgl/cameraTransform.test.ts
  - src/webgl/l1PageCache.test.ts
  - src/webgl/shaderParams.test.ts
  - src/webgl/shaders.test.ts
  - scripts/android-build-config.test.ts
  - test/it/smoke.spec.ts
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
  - test/it/reader-layout-autocrop-preset.spec.ts
  - test/it/reader-slide-zoom.spec.ts
  - test/it/reader-tap-volume-key.spec.ts
  - test/it/reader-tr06-bookmarks-undo.spec.ts
  - test/it/storage-protection-diagnostics.spec.ts
  - test/it/cloud-backup.spec.ts
  - test/it/cloud-backup-restore.spec.ts
  - test/it/cover-pack-backup.spec.ts
---

# ExLibris 4層＋マルチスレッドアーキテクチャと共通インターフェース契約

本ドキュメントは、ExLibris における 4層 × 3スレッド領域の責務分離、ディレクトリ構成規約、メモリ・ストリーミング制御定数、およびレイヤー間を結ぶ TypeScript コアインターフェース契約の正本（Single Source of Truth）です。

---

## 1. 4層 × 3スレッド領域のアーキテクチャ全体像

60fps の UI 応答性維持、高解像度スキャン画像（AVIF / JPEG / PNG / WebP）デコードによるメインスレッドブロックの根絶、および Android WebView 特有の VRAM 枯渇（OOM クラッシュ）防止のため、システムを以下の **4層 × 3スレッド領域** に厳格分離します。

```mermaid
flowchart TB
    subgraph UIThread["Main Thread (Viewer, UI & Bridge Layer)"]
        UI["React 19 + Zustand (SCR-01〜SCR-04)"]
        L1["L1 Cache (ImageBitmap: max 5 pages, strict bitmap.close())"]
        GL["WebGLRendererCore (Mipmap + Custom Fragment Shader + MAX_TEXTURE_SIZE Guard)"]
        Bridge["Capacitor Bridges (GoogleAuth / MetadataHttp / AppLifecycle / VolumeKey)"]
        Diag["DiagnosticLogger (Ring Buffer + Secret Redaction)"]
    end

    subgraph CoordThread["Coordinator Worker (Streaming, ZIP64 & L2 Layer)"]
        Coord["CoordinatorCore (Comlink Endpoint + Epoch Guard)"]
        Prefetch["AdaptivePrefetcher (Fast-Path + 10MB Byte Budget / 64KB Gap Coalesce)"]
        ZipParser["ZipParserCore (論理名 / zipParser.ts: parseZipDirectory・readCompressedPageSlice)"]
        L2["L2ByteCache (Compressed Uint8Array: 80MB LRU)"]
        Reader["RandomAccessReader (GoogleDriveRange / LocalFile)"]
    end

    subgraph DecodeThreads["Decode Worker Pool (x2 Dedicated Workers)"]
        Inflate["DecompressionStream('deflate-raw') / fflate fallback"]
        Decode["createImageBitmap Off-Thread Decoder"]
    end

    subgraph LocalStorage["Storage Layer (IndexedDB / Dexie.js)"]
        Dexie[("ExLibrisDatabase (Series / Volumes / ZipIndexCache / Progress / SyncRoots)")]
    end

    UI <-->|"Comlink RPC + requestEpoch"| Coord
    Coord -->|"Compressed Slice (Transferable ArrayBuffer)"| Inflate
    Inflate --> Decode
    Decode -->|"ImageBitmap (Zero-Copy Transfer)"| L1
    L1 -->|"gl.texImage2D + generateMipmap"| GL
    UI <--> Dexie
    Coord <--> Dexie
    Bridge -.->|"Single-Flight Bearer Token / Explicit CORS Request"| UI
    Bridge -.->|"Updated Bearer Token"| Coord
```

### 1.1 標準ディレクトリ構成とレイヤー責務境界

| レイヤー                                  | 配置ディレクトリ                                                                                                                                                                                                                                                 | 責務と依存ルール                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| :---------------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **1. Streaming & Provider Layer**         | `src/engine/io/`<br>`src/providers/{gdrive,filename,metadata,sync}/`                                                                                                                                                                                             | ・`RandomAccessReader` 実装（`GoogleDriveRangeReader`［401 Single-Flight リトライ・429/403 Rate Limit 構造化フラグ付き］, `LocalFileReader`, 将来拡張用 `HttpRangeReader`）<br>・Drive REST JSON 共通実行（`driveHttpClient`：401 Compare-and-Refresh・429/403 指数バックオフ）・フォルダ階層参照（`DriveFolderClient` / `parseDriveFolderInput`）・指定ルート配下フルスキャン＆`changes.list` 差分同期（`DriveSyncClient` / `DriveSyncEngine` / `MockDriveSyncClient`）、自炊ファイル名スマートパーサー（`src/providers/filename/`：`parseMangaFilename` / `normalizeSeriesTitleKey` / `generateInitialTitleReading`）、公開書誌 API クライアント＆自動名寄せ群（`src/providers/metadata/`：`MetadataRequestController`・純粋 TS `xmlParser`・`NdlMetadataClient` / `AnilistMetadataClient` / `GoogleBooksMetadataClient`・厳格照合＆3 API 統合マージ `metadataMatcher`・独立バックグラウンド補完スケジューラ `MetadataEnrichmentSchedulerCore`）、`appDataFolder` クラウドバックアップ＆復元基盤（`src/providers/sync/`：`backupCompression`・`backupFormat`［`schemaVersion: 1`・Prototype Pollution 防御パーサー］・`coverPackTypes` / `coverPackFormat`［UUID 非依存 `buildCoverKey`・`ELCP` v1 無圧縮バイナリパック・gzip マニフェスト・不透明バケット `b0`/`b1`・2 段階 GC プランナー］・`cloudBackupRestore`［書込前重複/設定検証・単一 Dexie `rw` 原子的復元・事後整合・表紙パック段階復元自動起動連携］・`GoogleDriveAppDataClient` / `MockDriveAppDataClient`［`listBackups` `exLibrisType='backup'` クエリ分離・`downloadBackup` 20MiB 逐次上限ガード＋表紙ファイル 4 API 込］・`CloudBackupSchedulerCore`［`waitForIdle` / `applyRestoredBaseline` 込］・`CoverBackupSchedulerCore`［代表巻優先適応バッチ自動アップロード・2 段階自動 GC・シークレット `ON→OFF` `b1` 自動パージ・可視巻パック最優先段階復元＆`"cover-restore"` 調停・再起動レジューム・手動削除］、詳細は [cloud-backup.md](providers/cloud-backup.md)。`v1.0` で LWW 同期へ拡張）<br>・React / DOM / WebGL2 への依存を一切持たない純粋 TypeScript モジュールとする                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| **2. Engine Worker Layer**                | `src/engine/zip/`<br>`src/engine/cache/`<br>`src/engine/prefetch/`<br>`src/engine/workers/`<br>`src/engine/cover/`<br>`src/engine/crop/`                                                                                                                         | ・ZIP / ZIP64 / Shift_JIS 解析、共通伸長純関数（`decompressSlice.ts`）、LFH 可変長 1 RTT ゼロコピー切り出し、Fast-Path ＋ 10MB バイト予算先読み、80MB L2 LRU キャッシュ、Decode Worker プール（2 Worker ラウンドロビン/空き優先制御：`DecodeWorkerCore` 内で長辺 256px 縮小 RGBA 余白・黒影解析 `autoCropAnalyzer` による `cropMetrics` 算出を含む）、専用表紙リサイズ Worker（`CoverResizeWorkerCore` / `cover.worker.ts`：長辺上限 350px WebP・即時 `bitmap.close()`・Main Thread FIFO 直列エンコードによる同時 VRAM 1 枚維持）および 2段優先度・並列表紙 WebP 抽出スケジューラ（`CoverExtractionSchedulerCore`：`viewport-high` 即時優先＋`background-low` 最大並列 `3` Range 通信・最大 `6` 冊/秒［開始間隔 `167ms`］・`429`/`403` 適応並列 `3→1` 減速＆3 段階クールダウン［`5s→15s→45s`、`pending` 保護］・`"cover-restore"` 一時停止調停・`notifyVolumesRestored` インプレース配信・`zipIndexCache` 0RTT 共有＆自己修復）<br>・**ロジック本体は Worker グローバル（`self`）非依存の `*Core.ts` に分離して Vitest で 100% 単体検証し、`*.worker.ts` は数行の `Comlink.expose(...)` ブートストラップのみとする**                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| **3. Storage Layer**                      | `src/storage/`<br>`src/storage/repositories/`                                                                                                                                                                                                                    | ・Dexie.js インスタンス（`ExLibrisDatabase`：`version(1)` `syncMeta` ＋ `v0.1` `version(2)` `zipIndexCache` / `readingProgress` ＋ `v0.2` `version(3)` `driveSyncRoots` / `series` / `volumes` ＋ `v0.3` `version(4)` `driveSyncRoots.metadataFetchEnabled` 拡張・`collections` / `seriesCollections` ＋ `v0.4` `driveSyncRoots` 館表示メタ非インデックス拡張 ＋ `v0.5` `driveSyncRoots.isSecret` 拡張 ＋ `v0.6` `version(5)` `bookmarks`、`v0.7` `#283` / `#300` / `#301` および `v0.8` `#324` も `version(5)` 維持）とドメイン別 Repository インターフェース実装（全 12 Repository 共通破損ログヘルパー `storageDiagnostics.ts` による `diagnosticLogger.warn("storage", ...)` 必須記録で無言削除廃止：`ZipIndexCacheRepository`［最大 500 件 LRU・不正キャッシュ削除記録・`clearAll()`］、`ReadingProgressRepository`［FIFO 直列化・`listByVolumeIds` 一括参照・`local:*` 最大 100 件 LRU・`vol:*` 非退避保護］、`ReaderSettingsRepository`［FIFO 直列化・`syncMeta['defaultReaderSettingsJson']` `version: 3` 5 要素既定設定＋端末共通操作設定 `ReaderInputSettings` バンドル保存（`v1`/`v2` 後方互換・部分更新・`toggle-hud` 最低 1 セルクランプ保護・`next-volume`/`prev-volume` 対応）］、`MetadataSettingsRepository`［`syncMeta['metadataSettingsJson']` Google Books 任意 API キー保存］、`CloudBackupSettingsRepository`［`syncMeta['cloudBackupSettingsJson']` メタ＆表紙バックアップ設定（`coverBackupEnabled` 既定 `true`）・前回成功ハッシュ/サマリ保存（端末ローカル固有・バックアップ対象外）］、`CoverBackupMetaRepository`［`syncMeta['coverBackupLocalManifestJson']` 0 RTT 差分マニフェストキャッシュ・`syncMeta['pendingCoverRestoreJson']` 未完了表紙段階復元レジュームマーカー（端末ローカル固有・バックアップ対象外、`#324`）］、`DriveSyncRootsRepository`［FIFO 直列化・`metadataFetchEnabled` 書誌連携 ON/OFF・`isSecret` シークレット館切替・`updateWingSettings` 館メタ設定（表示名・アイコン・照明カラー）＆読み取り時透過正規化・`deletedAt` Tombstone 論理削除・再登録復活］、`DriveSyncMetaRepository`［同期トークン/最終同期時刻/同期済みルート ID 原子保存］、`SeriesRepository`［FIFO 直列化・`sourceTitleKeys` 照合名寄せ・自動補完（`updatedAt` 非汚染）・候補適用/手動編集/ロック切替/代表表紙変更/作品別リーダー設定 `setReaderPreset`（`updatedAt` 更新）・`not_found` 一括再照会］、`VolumesRepository`［FIFO 直列化・有効ルートクエリフィルタ・MD5 変化時キャッシュ/表紙リセット・ゴミ箱化時およびルート論理削除時の不要 `coverBlob` 自動解放（`markTrashedByDriveFileIds` / `clearCoverBlobsByRootFolderId`）・手動キャッシュ一括解放（`clearAllCoverBlobs`）・表紙 WebP 保存/エラー記録/再試行リセット/パック一括復元（`saveCoverReady` / `saveCoverError` / `resetErrorCoversToPending` / `applyRestoredCoversBatch`［CAS ガード］）・LWW `updatedAt` 非汚染］、`CollectionsRepository`［FIFO 直列化・`collections`/`seriesCollections` 単一 `rw` カスケード論理削除＆Tombstone 復活・`smartFilterJson` 破損保護・LWW `updatedAt` 更新］、`BookmarksRepository`［FIFO 直列化・`[volumeId+pageIndex]` 1 巻×頁最大 1 件 Upsert＆Tombstone 復活・`softDeleteBookmark`・`listByVolumeId`/`listActive`・メモ正規化 `<= 100` 文字・破損レコード自動保護・LWW `updatedAt`/`deletedAt` 更新］）<br>・ストレージ保護基盤（`#283`）：明示的 DB 初期化＆スキーマ移行安全ガード（`dbLifecycle.ts`: `openDatabaseSafely`・`blocked`/`versionchange` 制御・自動 `db.delete()` 禁止）、永続化・`navigator.storage.estimate?.()`・DB 生件数診断（`storagePersistence.ts`）、ストレージ健全性ストア（`storageHealthStore.ts`: `healthy` / `empty-while-linked` / `db-error` / `migration-error` 検知＆`#301` 復旧バナー連携）<br>・`resetTestDb()`（`resetStorageHealthState()`・`resetCloudBackupState()`・`resetCoverBackupState()` 含む）により UT / Storybook / Playwright IT で 100% 決定論的に初期化可能とする                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| **4. Viewer, Diagnostics & Bridge Layer** | `src/app/`（`ServiceProvider` / `serviceContext` / `coordinatorClient` / `coverWorkerClient`）<br>`src/features/{bookshelf,series-detail,reader,settings}/`<br>`src/webgl/`<br>`src/bridges/{oauth,http,app,volume-key}/`<br>`src/diagnostics/`<br>`src/shared/` | ・アプリケーション DI コンテナ / Comlink Worker クライアント管理（`ServiceProvider` / `serviceContext` / `coordinatorClient` / `coverWorkerClient`：`seriesRepo`, `volumesRepo`, `collectionsRepo`, `bookmarksRepo`, `driveSyncMetaRepo`, `metadataSettingsRepo`, `cloudBackupSettingsRepo`, `coverBackupMetaRepo`, `driveAppDataClient`, `cloudBackupScheduler`, `coverBackupScheduler`, `metadataHttpClient`, `metadataRequestController`, `ndlMetadataClient`, `anilistMetadataClient`, `googleBooksMetadataClient`, `metadataEnrichmentScheduler`, `driveSyncClient`, `driveSyncEngine`, `coverExtractionScheduler`, `volumeKeyBridge` の DI 配線およびテスト環境限定モック・UI/同期/表紙/表紙バックアップ/書誌/バックアップ/しおり遷移意図ストア初期化を含む）<br>・画面別 Container / Presentational コンポーネント（`SCR-01`〜`SCR-04`、1対1 Story/UT・親子 `vi.spyOn` 完全分離、`SCR-01` 第 0 層「書庫エントランス」`LibraryBookmarkShelfSection`［しおり最優先・シークレット隔離］ / `LibraryQuickResumeBar` / `LibraryWingGateList` / `LibraryLocalArchiveCard`・`CloudBackupRecoveryBanner`［空 DB＋連携済時復旧誘導］・館内 3D 集密書架 `LibraryBreadcrumbBar` / `LibraryNeighborNavBar` / `BookshelfWingStatusStrip` / `VirtualBookShelfTiers` / 棚板仮想化 `LibraryDirectoryBayList` / `BookPulloutPreviewModal` / `LibraryKineticStage` / `LibraryQuickRail`・館スコープチップ＆「棚へ →」ワープ連動検索ダイアログ `BookshelfSearchModal`・全館絞り込み用コレクションピルバー `BookshelfCollectionBar`・棚管理モーダル `CollectionManagerModal`・`SCR-02` 書誌候補再検索モーダル `MetadataSearchModal`・書誌手動編集モーダル `SeriesMetadataEditModal`・所属コレクション設定モーダル `SeriesCollectionsModal`・`SCR-03` リーダー操作ジェスチャー状態判定 `readerGesture.ts`・次巻/前巻連続遷移支援 `readerVolumeNavigation.ts` / `readerNavigationIntentStore.ts`・次巻フローティングバー `ReaderNextVolumeBar`・しおりボトムシート `ReaderBookmarkSheet`・倍率リセットピル `ReaderZoomResetPill`・表示・画質・操作設定ボトムシート `ReaderShaderSheet`・`SCR-04` リーダー既定設定セクション `ReaderDefaultSettingsSection`・ストレージ保護・診断 `StorageDiagnosticsSection`・クラウドバックアップ `CloudBackupSection`［表紙差分バックアップ＆段階復元サブパネル込］・復元確認モーダル `CloudBackupRestoreModal`・クラウド表紙データ削除確認モーダル `CoverBackupDeleteModal`・ワンショット自動スクロール意図ストア `settingsNavigationIntentStore` 含む）、共有リーダー設定＆タップ図解（`src/shared/reader/types.ts`：端末共通操作設定・3×3 タップ設定型、`src/shared/reader/tapZone.ts`：3×3 グリッド・4 プリセット・`toggle-hud` 最低 1 セルガード・ヒット判定純関数、`src/shared/reader/readerSettings.ts`：5 要素設定正規化・3 段階優先解決・要約生成、`src/shared/reader/ReaderTapZoneDiagram.tsx`：`SCR-03`/`SCR-04` 共用 3×3 タップ領域図解＆編集 UI）、館テーマ＆アイコン定義（`src/shared/bookshelf/wingTheme.ts`）、館内 6 種 L1/L2 階層書架モデル（`src/shared/bookshelf/libraryStackModel.ts`）、3D 回転書架数式＆横スワイプ判定（`src/shared/bookshelf/kineticStageMath.ts`）、外部依存なしの固定段高棚段仮想化計算エンジン（`src/shared/bookshelf/virtualShelfMath.ts`）、検索「棚へ →」ワープ先解決純関数（`src/shared/bookshelf/searchWarpResolver.ts`）、五十音/6軸ソート（`src/shared/bookshelf/seriesOrdering.ts`：`Intl.Collator("ja")`）、事前正規化インメモリ検索インデックス（`src/shared/bookshelf/bookshelfSearchEngine.ts`：`BookshelfFilterCriteria` 契約）、プロトタイプ汚染耐性スマートフィルタコーデック（`src/shared/bookshelf/collectionFilterCodec.ts`）および AND 併用コレクション評価エンジン（`src/shared/bookshelf/collectionEvaluation.ts`）、共通表紙サムネイル（`src/shared/ui/CoverThumbnail.tsx`：`ObjectURL` 厳格解放・`error` 識別＆プレースホルダ・`shelf-tile` 変種）、`useModalFocusTrap`、`IntersectionObserver` 可視巻昇格フック（仮想棚段レンジ `scanKey` 連動・`secondaryScheduler` 経由で `coverBackupScheduler` へ可視巻同期）、画面間共有 Drive 同期状態ストア（`driveSyncStateStore`）・共有表紙抽出状態ストア（`coverExtractionStateStore`）・共有書誌補完状態ストア（`metadataEnrichmentStateStore`）・共有クラウドバックアップ状態ストア（`cloudBackupStateStore`）・共有表紙差分バックアップ状態ストア（`coverBackupStateStore`）<br>・History API ベースのカスタムルーター（`src/shared/router/`：5ルート＋`readerOrigin` 保持＆`preserveReaderOrigin` `replace` 遷移）、`AppShell` `useLayoutEffect` による `SCR-03` 同期プリエンプション（`coverExtractionScheduler.pause("reader")` / `metadataRequestController.pause("reader")` / `metadataEnrichmentScheduler.pause("reader")` / `cloudBackupScheduler.pause("reader")` / `coverBackupScheduler.pause("reader")` ＆ `resume("reader")`）、モーダル優先度 2 戻る制御（`BookPulloutPreviewModal` / `CloudBackupRestoreModal` / `CoverBackupDeleteModal` 含む）＆`SCR-01` 館内 L2→L1→L0 優先度 4.5 階層戻る制御（`onRegisterLayerBack`）、`SCR-01`/`SCR-02` 表示モード・館内階層書架パス・棚別スクロール位置・検索ワープ/ハイライト状態・ソート・選択コレクション・検索/適用フィルタ保持ストア（`bookshelfUiStateStore`）、およびオンメモリローカル ZIP セッションストア<br>・生 WebGL2 レンダラ（`WebGLRendererCore` カメラ変換［`cameraTransform.ts`］・フィルムストリップ並列スライド描画・1パス画質補正シェーダー・UV サブ矩形描画［半裁・オートクロップ］と `<ReaderCanvas>` の分離）および L1 `ImageBitmap` 管理（`L1PageCache`）<br>・Capacitor ネイティブブリッジの薄いアダプタ層（`src/bridges/http/` の `CapacitorMetadataHttpClient` / `MockMetadataHttpClient`、および `src/bridges/volume-key/` の `CapacitorVolumeKeyBridge` / `MockVolumeKeyBridge`［`VolumeKeyPlugin` 連携］を含む）およびオンメモリ診断ロガー（`Bearer` / `ya29.*` / `key=...` マスク付き） |

---

## 2. ストリーミング・メモリ予算定数と Engine コア契約

### 2.1 システム基準定数（`ENGINE_BUDGETS`）

[requirements.md §3](requirements.md#3-非機能要件システムリソース基準nfr-xx) の合意値に基づき、以下の定数をエンジン全体の基準値とします。

| 定数名                                |          設定値           | 設計根拠・用途                                                                                                               |
| :------------------------------------ | :-----------------------: | :--------------------------------------------------------------------------------------------------------------------------- |
| `INITIAL_TAIL_READ_BYTES`             |     `131_072` (128KB)     | 初回オープン時に ZIP 末尾から Range 取得するバイト数。標準単行本の EOCD + Central Directory 全体を 1 RTT で収める            |
| `LFH_EXTRA_MARGIN_BYTES`              |       `1_024` (1KB)       | CDH と LFH の `extraFieldLength` 差分を吸収し、LFH ヘッダ＋圧縮本体を 1 RTT で取得するための安全マージン                     |
| `MAX_COALESCE_GAP_BYTES`              |      `65_536` (64KB)      | Warm Prefetch で隣接エントリを単一 Range リクエストに結合する際の最大許容物理ギャップ（超過時はリクエスト分割）              |
| `WARM_PREFETCH_BUDGET_BYTES`          |    `10_485_760` (10MB)    | Warm Prefetch 1 リクエストあたりの最大合計バイト予算（最低 1 ページは許容）                                                  |
| `L2_CACHE_MAX_BYTES`                  |    `83_886_080` (80MB)    | Coordinator Worker 内で LRU 保持する未デコード圧縮画像（`Uint8Array`）の最大合計バイト数                                     |
| `L1_MAX_PAGES`                        |            `5`            | UI スレッド側で同時に保持するデコード済み `ImageBitmap` の最大枚数（現在表示 1〜2 枚 ＋ 進行方向 2 枚 ＋ 逆方向 1 枚）       |
| `DECODE_WORKER_POOL_SIZE`             |            `2`            | `DecompressionStream` 解凍および `createImageBitmap` を並列処理する専用 Decode Worker 数                                     |
| `COVER_BG_MAX_PER_SECOND`             |            `6`            | バックグラウンド表紙 WebP 抽出キューの最大開始レート（6 冊/秒、開始間隔 `Math.ceil(1000 / 6) = 167ms`、`#324` 見直し）       |
| `COVER_BG_MAX_CONCURRENCY`            |            `3`            | 表紙抽出時の Drive HTTP Range 取得最大並列数（単一 `cover.worker.ts` FIFO 直列エンコードと併用し同時 VRAM 1 枚維持、`#324`） |
| `COVER_MAX_LONG_EDGE_PX`              |           `350`           | 表紙 WebP の長辺最大ピクセル数（350px 以下の短小画像は拡大せず元寸法を維持）                                                 |
| `COVER_WEBP_QUALITY`                  |           `0.8`           | 表紙 WebP エンコード品質係数（約 15〜25KB/冊）                                                                               |
| `COVER_AUTO_SPREAD_ASPECT_RATIO`      |           `1.2`           | 見開きカバー自動左半分クロップの対象とする横長表紙アスペクト比閾値（`width / height >= 1.2`）                                |
| `COVER_RATE_LIMIT_MAX_RETRIES`        |            `3`            | 表紙抽出時の一時通信・`5xx` 障害最大自動リトライ回数（超過時は `pending` 維持で一時待機）                                    |
| `COVER_RATE_LIMIT_BASE_BACKOFF_MS`    |          `1_000`          | 表紙抽出時の一時通信・`5xx` 指数バックオフ基準待機ミリ秒（`1s → 2s → 4s`）                                                   |
| `COVER_RATE_LIMIT_COOLDOWN_MS`        | `[5_000, 15_000, 45_000]` | 表紙抽出時の `429` / `403` Rate Limit 3 段階クールダウン待機時間（並列 `3→1` 即時減速、`pending` 保護、`#324`）              |
| `COVER_RATE_LIMIT_RECOVERY_SUCCESSES` |           `20`            | `429` / `403` 減速（並列 `1`）から自動で並列 `3` へ復帰するまでに必要な連続成功冊数（`#324`）                                |
| `SPLIT_SPREAD_ASPECT_RATIO`           |           `1.2`           | 見開きスキャン単ページ分割（半裁）の対象とする横長ページアスペクト比閾値（`width / height >= 1.2`）                          |
| `AUTO_CROP_MAX_ANALYSIS_EDGE_PX`      |           `256`           | `DecodeWorker` 側オートクロップ解析用縮小キャンバスの長辺上限（px）                                                          |
| `AUTO_CROP_MAX_EDGE_RATIO`            |          `0.15`           | 扉絵・白紙に近いページの過拡大を防ぐ各辺最大トリミング比率（15%）                                                            |
| `AUTO_CROP_SAFETY_PADDING`            |          `0.005`          | 白余白トリミング時に枠線・描き文字の欠けを防ぐ微小パディング保持比率（0.5%）                                                 |

### 2.2 アーカイブ参照と `RandomAccessReader` 契約

Google Drive 上の永続巻と、端末ローカル選択の一時 ZIP セッションを単一のパイプラインで扱うため、以下のユニオン識別子と I/O 契約を採用します。

```ts
export type ArchiveSourceDescriptor =
  | {
      readonly kind: "gdrive";
      readonly volumeId: string;
      readonly driveFileId: string;
      readonly fileSize: number;
      readonly md5Checksum: string | null;
      /** `${"gdrive"}:${driveFileId}:${md5Checksum ?? fileSize}` */
      readonly indexCacheKey: string;
      /** `vol:${volumeId}` */
      readonly progressTargetKey: string;
    }
  | {
      readonly kind: "local-session";
      readonly file: File;
      readonly rawFileName: string;
      readonly fileSize: number;
      /** `local:${rawFileName}:${fileSize}` */
      readonly indexCacheKey: string;
      /** `local:${rawFileName}:${fileSize}` */
      readonly progressTargetKey: string;
    };

export interface RandomAccessReader {
  readonly sourceId: string;
  readonly totalSize: number;
  /**
   * 指定バイト範囲 [offset, offset + length - 1] を取得する。
   * 終端超過時は実ファイル末尾までにクランプした Uint8Array を返す。
   */
  readRange(
    offset: number,
    length: number,
    signal?: AbortSignal,
  ): Promise<Uint8Array>;
}
```

### 2.3 ZIP 論理ページ目次と Worker 間 RPC 契約

```ts
export type ZipCompressionMethod = 0 | 8; // 0: Store (無圧縮), 8: Deflate

export type ZipErrorCode =
  | "CORRUPT_ZIP"
  | "EMPTY_ARCHIVE"
  | "ENCRYPTED_ZIP"
  | "UNSUPPORTED_COMPRESSION"
  | "DECODE_FAILED"
  | "READ_ERROR";

export interface ZipPageEntry {
  /** ゴミ除外・自然順ソート後の 0 始まり論理ページ番号 */
  readonly pageIndex: number;
  /** UTF-8 または Shift_JIS デコード後のエントリパス */
  readonly entryName: string;
  /** CDH 記載の元ファイル名バイト長（LFH 1 RTT スライス長計算用） */
  readonly entryNameByteLength: number;
  readonly compressionMethod: ZipCompressionMethod;
  /** Central Directory 記載の正確な圧縮サイズ（Bit 3 有効時も信頼できる正値） */
  readonly compressedSize: number;
  readonly uncompressedSize: number;
  /** Local File Header 先頭の物理バイトオフセット（64bit 安全整数） */
  readonly localHeaderOffset: number;
  /** 次の物理エントリ先頭または Central Directory 開始オフセット（1 RTT 取得上限） */
  readonly physicalEnd: number;
  readonly crc32: number;
}

export interface CropEdgeInsets {
  /** 各辺のトリミング比率（0.00 〜 ENGINE_BUDGETS.AUTO_CROP_MAX_EDGE_RATIO = 0.15） */
  readonly left: number;
  readonly right: number;
  readonly top: number;
  readonly bottom: number;
}

export interface PageCropMetrics {
  /** 外周の断裁黒影＋白余白トリミング比率（単ページ中央表示用） */
  readonly outer: CropEdgeInsets;
  /** 外周の断裁黒影のみトリミング比率（2枚見開きノド側保護用） */
  readonly darkOnly: CropEdgeInsets;
  /** 横長見開き半裁時の左半面（[0, 0.5]）外周トリミング比率 */
  readonly leftHalfOuter?: CropEdgeInsets;
  /** 横長見開き半裁時の右半面（[0.5, 1.0]）外周トリミング比率 */
  readonly rightHalfOuter?: CropEdgeInsets;
}

export type DecodedPageFrame =
  | {
      readonly status: "ready";
      readonly pageIndex: number;
      readonly epoch: number;
      readonly width: number;
      readonly height: number;
      /** Transferable Object として所有権ごと UI スレッドへ Zero-Copy 転送される */
      readonly bitmap: ImageBitmap;
      /** DecodeWorkerCore 側で縮小解析された余白・黒影トリミングメトリクス */
      readonly cropMetrics?: PageCropMetrics;
    }
  | {
      readonly status: "error";
      readonly pageIndex: number;
      readonly epoch: number;
      readonly errorCode: ZipErrorCode;
      readonly message: string;
    };

export interface OpenArchiveResult {
  readonly pageCount: number;
  readonly entries: readonly ZipPageEntry[];
  readonly fromIndexCache: boolean;
}

export interface RequestVisiblePagesOptions {
  /**
   * L1 近傍プリデコードまたは L2 補充呼び出し（`pageIndices` が空配列の場合を含む）において、
   * 現在画面に表示中の論理ページ番号群を明示指定する（省略時は `pageIndices` を表示中とみなす）。
   * L2ByteCache の 80MB 超例外ページの一時保持ピン管理および `allowOversized` 判定に使用する。
   */
  readonly visiblePageIndices?: readonly number[];
}

export interface CoordinatorWorkerApi {
  /**
   * アーカイブを開き論理ページ配列を確定する。
   * UI スレッド（`ReaderPage` + `ZipIndexCacheRepository`）が有効な `cachedEntries` を渡した場合、
   * Coordinator 側でも空配列チェック・基本構造検証を通過したときのみ Central Directory I/O をスキップして
   * 0 RTT（`fromIndexCache: true`）で即座にオープンし、`null`・空配列・不正キャッシュ時は
   * `parseZipDirectory` へフォールバックする（`fromIndexCache: false`）。
   */
  openArchive(
    source: ArchiveSourceDescriptor,
    cachedEntries: readonly ZipPageEntry[] | null,
    epoch: number,
  ): Promise<OpenArchiveResult>;

  /**
   * `pageIndices` に指定されたページの `DecodedPageFrame[]`（成功時は `ready`＋Transferable `ImageBitmap`、
   * 個別ページ失敗時は `error`）を最優先で返却する。
   * - `L2ByteCache`（80MB LRU）ヒット時は `readRange` 0 回で即座に Decode Worker へ投入し、
   *   同世代の進行中 Warm Prefetch がある場合はページ単位 In-Flight 共有により重複 `readRange` を防止する。
   * - `pageIndices` の処理完了後（`pageIndices` が空配列の L2 補充呼び出し時を含む）、未中断かつ
   *   `prefetchIndices` が非空で当該 `epoch` 未実行の場合、閲覧優先順 10MB 予算・64KB ギャップ結合の
   *   Warm Prefetch（`AdaptivePrefetcher` → `L2ByteCache` 格納）をバックグラウンド非同期起動する。
   */
  requestVisiblePages(
    pageIndices: readonly number[],
    prefetchIndices: readonly number[],
    epoch: number,
    options?: RequestVisiblePagesOptions,
  ): Promise<DecodedPageFrame[]>;

  updateAccessToken(accessToken: string | null): void;
  setHostCallbacks(callbacks: CoordinatorHostCallbacks | null): void;
  cancelEpochBelow(minActiveEpoch: number): void;
  closeArchive(): Promise<void>;
}

export interface CoordinatorHostCallbacks {
  /**
   * Worker 内の GoogleDriveRangeReader が未保持または 401 応答を検知した際、
   * Comlink.proxy 経由で Main Thread の Single-Flight（Compare-and-Refresh 付き）トークン更新を呼び出す。
   */
  refreshAccessToken(options?: {
    readonly forceRefresh?: boolean;
    readonly failedToken?: string;
  }): Promise<string>;

  /**
   * Worker 内で発生した Google Drive Range 通信異常ログを Main Thread の diagnosticLogger へ転送する。
   */
  reportDiagnostic(
    level: "warn" | "error",
    scope: string,
    message: string,
    detail?: string,
  ): void;
}

export interface DecodeWorkerApi {
  decodePageSlice(
    compressedData: Uint8Array,
    compressionMethod: ZipCompressionMethod,
    expectedUncompressedSize?: number,
  ): Promise<{
    bitmap: ImageBitmap;
    width: number;
    height: number;
    cropMetrics?: PageCropMetrics;
  }>;
}
```

---

## 3. 生 WebGL2 描画パイプライン＆L1 キャッシュ契約

### 3.1 見開き・読み方向・画質補正モデル

```ts
export type ReadingDirection = "rtl" | "ltr"; // rtl: 右開き（標準）, ltr: 左開き
export type SpreadMode = "auto" | "single" | "spread"; // auto: 画面向き連動, single: 単ページ, spread: 2ページ見開き
export type EffectiveSpreadMode = "single" | "spread";
export type SpreadPageOffset = 0 | 1;
export type SlotPosition = "center" | "left" | "right";
export type CropHalfSide = "full" | "left" | "right";

export interface NormalizedUvRect {
  readonly uMin: number;
  readonly vMin: number;
  readonly uMax: number;
  readonly vMax: number;
}

export interface ShaderCorrectionParams {
  /** 画面空間偏微分 5タップ軽量アンシャープマスク強度（0.00 = 無補正 〜 1.00 = 強） */
  readonly sharpness: number;
  /** 紙地肌の白飛ばし上限（0.80 〜 1.00、初期値 1.00、黄ばみ除去用） */
  readonly whitePoint: number;
  /** インク引き締め・裏写りカット下限（0.00 〜 0.25、初期値 0.00） */
  readonly blackPoint: number;
  /** 標準ガンマ補正 pow(rgb, 1.0 / gamma)（0.60 〜 1.60、初期値 1.00 = 線形、1.00 未満で薄墨濃化） */
  readonly gamma: number;
}

export interface ReaderSettings {
  readonly readingDirection: ReadingDirection;
  readonly spreadMode: SpreadMode;
  readonly splitSpreadPages: boolean;
  readonly autoCrop: boolean;
  readonly shader: ShaderCorrectionParams;
}

export type TapZonePreset =
  "standard" | "right-handed" | "left-handed" | "custom";
export type TapZoneCellAction =
  | "next"
  | "prev"
  | "toggle-hud"
  | "toggle-temp-spread"
  | "next-volume"
  | "prev-volume"
  | "none";
export type TapZoneGrid = readonly [
  TapZoneCellAction,
  TapZoneCellAction,
  TapZoneCellAction,
  TapZoneCellAction,
  TapZoneCellAction,
  TapZoneCellAction,
  TapZoneCellAction,
  TapZoneCellAction,
  TapZoneCellAction,
];
export type VolumeKeyPagingMode = "off" | "standard" | "inverted";

export interface ReaderInputSettings {
  readonly tapPreset: TapZonePreset;
  readonly customTapGrid: TapZoneGrid;
  readonly volumeKeyPagingMode: VolumeKeyPagingMode;
}

export interface ReaderDefaultSettingsBundle {
  readonly settings: ReaderSettings;
  readonly input: ReaderInputSettings;
}

export interface BookmarkRecord {
  readonly id: string;
  readonly volumeId: string;
  readonly pageIndex: number;
  readonly note: string;
  readonly createdAt: number;
  readonly updatedAt: number;
  readonly deletedAt: number | null;
}

export interface UndoJumpTarget {
  readonly pageIndex: number;
  readonly spreadPageOffset: SpreadPageOffset;
  readonly splitHalfStep: 0 | 1;
}

export type ReaderNavigationIntent =
  | {
      readonly targetVolumeId: string;
      readonly kind: "tr06-next" | "tr06-prev";
    }
  | {
      readonly targetVolumeId: string;
      readonly kind: "bookmark-jump";
      readonly initialPageIndex: number;
    };
```

- **画質補正パラメータ初期値・正規化契約（`src/webgl/shaderParams.ts`）**:
  - `vite.config.ts` のカバレッジ除外対象（`src/**/types.ts`）に実行時ロジックを含めない規律に従い、`src/webgl/types.ts` には純粋な型定義（`ShaderCorrectionParams`, `ReaderSettings`, `CropHalfSide`, `NormalizedUvRect` 等）のみを置き、実行時定数・純関数群（`DEFAULT_SHADER_CORRECTION_PARAMS`, `SHADER_PARAM_RANGES`, `normalizeShaderCorrectionParams`, `isDefaultShaderParams`, `formatShaderParamsAttribute`）は `src/webgl/shaderParams.ts`（＋ 1対1 の `shaderParams.test.ts`）に分離する。
  - 初期ニュートラル定数 `DEFAULT_SHADER_CORRECTION_PARAMS = { sharpness: 0, whitePoint: 1, blackPoint: 0, gamma: 1 }`。
  - `normalizeShaderCorrectionParams(raw: unknown)` はプレーンオブジェクト（`typeof raw === "object" && raw !== null && !Array.isArray(raw)`）に対して `Object.prototype.hasOwnProperty.call` により自身のプロパティのみを抽出し、各有限数値を許容範囲へクランプ・小数第2位丸め（`Math.round(clamped * 100) / 100`）して返す（不正・欠落フィールドは個別に初期値へフォールバック）。
- **端末共通操作設定・3×3 タップ領域契約（`src/shared/reader/types.ts` ＋ `src/shared/reader/tapZone.ts`）**:
  - 同じ規律に従い、`src/shared/reader/types.ts` には純粋な型定義（`TapZonePreset`, `TapZoneCellAction`, `TapZoneGrid`［row-major `0..8` の 9 要素］, `VolumeKeyPagingMode`, `ReaderInputSettings`, `ReaderDefaultSettingsBundle` 等）のみを置き、実行時定数・純関数群（`DEFAULT_READER_INPUT_SETTINGS`, `resolvePresetTapGrid`, `normalizeTapZoneGrid`, `ensureHudToggleInTapGrid`, `cycleTapZoneCellAction`, `resolveTapZoneActionFromNormalizedPoint` 等）は `src/shared/reader/tapZone.ts`（＋ 1対1 の `tapZone.test.ts`）に分離する。
  - **3×3 グリッド比率と 4 プリセット ＆ 7 アクション循環**：X 軸 `0.0〜0.30 / 0.30〜0.70 / 0.70〜1.0`・Y 軸 `0.0〜0.30 / 0.30〜0.70 / 0.70〜1.0`（行優先 `index = row * 3 + col`、`0:左上 .. 8:右下`）。`"standard"`（`readingDirection` 連動：`rtl` は左列 `[0,3,6]="next"`・中央上＋中央 `[1,4]="toggle-hud"`・下中央 `[7]="toggle-temp-spread"`・右列 `[2,5,8]="prev"` で `#266` 既定レイアウトと完全一致、`ltr` は左右列反転）、`"right-handed"`（右手 L 字：`[2,5,8,7]="next"`・`[0,3,6]="prev"`・`[4]="toggle-hud"`・`[1]="toggle-temp-spread"`）、`"left-handed"`（左手 L 字：`[0,3,6,7]="next"`・`[2,5,8]="prev"`・`[4]="toggle-hud"`・`[1]="toggle-temp-spread"`）、`"custom"`（`customTapGrid` 使用・全 9 セル中 `"toggle-hud"` を最低 1 セル必須保持）。`#269` よりカスタムセル循環順は `next → prev → toggle-hud → toggle-temp-spread → next-volume → prev-volume → none → next` とし（既存 3 プリセット配置不変）、`"next-volume"`／`"prev-volume"` は Drive 巻で該当巻があるとき `TR-06` を発火、ローカル ZIP や隣接巻不在時は安全な無操作 no-op とする。

```ts
export interface ViewportSlot {
  readonly pageIndex: number;
  readonly position: SlotPosition;
  /** 見開きスキャン単ページ半裁時の対象半面（省略時は "full"） */
  readonly cropHalf?: CropHalfSide;
}

export interface ViewportSlotLayout {
  /** 単ページ表示時は 1 要素、2ページ見開き表示時は左右 2 要素 */
  readonly slots: readonly ViewportSlot[];
}

export interface RenderSlotFrame {
  readonly slot: ViewportSlot;
  readonly frame: DecodedPageFrame | null;
}

export interface PageDimensions {
  readonly width: number;
  readonly height: number;
}

export interface ReaderCameraTransform {
  /** カメラズーム倍率（1.00 〜 4.00） */
  readonly zoom: number;
  /** ズーム時の CSS ピクセル水平パン（等倍時は 0） */
  readonly panX: number;
  /** ズーム時の CSS ピクセル垂直パン（等倍時は 0） */
  readonly panY: number;
  /** 等倍時のフィルムストリップ水平スライドオフセット（CSS ピクセル） */
  readonly slideOffsetPx: number;
}

export interface NormalizedContentBounds {
  readonly xMin: number;
  readonly xMax: number;
  readonly yMin: number;
  readonly yMax: number;
}

export interface ReaderRenderScene {
  readonly currentSlots: readonly RenderSlotFrame[];
  readonly leftNeighborSlots?: readonly RenderSlotFrame[];
  readonly rightNeighborSlots?: readonly RenderSlotFrame[];
}
```

- **インテリジェント見開き判定・動的アンカーペアリング・見開き半裁・一時見開きルール**:
  - `SpreadMode === "auto"`（初期値）時は、ビューポートが横長（`viewportWidth > viewportHeight`）の場合に実効 `"spread"`、縦長・正方形の場合に実効 `"single"` へ自動追従する（`"single"` / `"spread"` 明示選択時は画面向きに依存せず固定表示）。
  - 実効 `"spread"` 状態であっても、①表紙先頭ページ（`pageIndex === 0 && spreadPageOffset === 0`）、②自身またはペア候補の次ページが横長スキャン（`width > height`、厳密不等号）、または ③末尾単独ページのいずれかに該当する場合は自動的に **1枚単独中央表示（`position: "center"`）** とする。
  - **見開きスキャン単ページ分割（`splitSpreadPages`）**: 実効 `"single"` かつ一時見開き OFF の間のみ有効とし、`width / height >= ENGINE_BUDGETS.SPLIT_SPREAD_ASPECT_RATIO`（`1.2`）の横長画像を `rtl` 時 `"right" (1/2) → "left" (2/2)`、`ltr` 時 `"left" (1/2) → "right" (2/2)` で半裁表示する（物理 `pageIndex`・`totalPages` を維持）。
  - **ワンタップ一時見開き（`isTempSpreadActive`）**: 実効 `"single"` 中の 2D 中央下部タップで ON/OFF トグルし、単ページ画像は表紙 `N = 0` を含め `[N, N + 1]` 強制ペア（`1ページずらし` 操作可能）、半裁対象横長画像は分割一時解除で全体表示とし、ページ移動・シーク時に自動で単ページ表示へ解除する。
  - 通常 2 ページ見開き時は `ReadingDirection` に従い、`rtl` は `[次: left, 現: right]`、`ltr` は `[現: left, 次: right]` に配置する。途中に横長画像（見開き結合済みスキャン等）が存在しても次頁へ `displayedSlots.length` 分だけ進行して後続ページから自動再ペアリングし、セッション内既知寸法＋遷移履歴（`spreadPageOffset` 変更・シークジャンプ・`effectiveSpreadMode === "single"` 遷移時にクリア）により前頁戻りも整合させる。
  - ユーザーが「1ページずらし」トグル（`spreadPageOffset: 0 | 1`）を切り替えた場合、`totalPages <= 1` または常時見開きの `pageIndex === 0` では基準 `0` を維持して `[0] ↔ [0, 1]` を切り替え（一時見開き `isTempSpreadActive === true` の `pageIndex === 0` かつ `totalPages >= 3` のみ `nextOffset === 1` で `1`［`[1, 2]`］へシフト）、`pageIndex >= 1` では `nextOffset === 1` 時に原則 `+1`（最終頁時のみ `-1`）、`nextOffset === 0` 時に原則 `-1`（`pageIndex === 1` 時は一時見開き `isTempSpreadActive === true` 中なら `0`［`[0, 1]`］へ戻り、常時見開き時は 3 頁以上なら `2`、2 頁本なら `0`）へ基準ページをシフトして即座に再レイアウト・窓再同期を行う。

### 3.2 GPU テクスチャ・`MAX_TEXTURE_SIZE` ガード・L1 解放規律

1. **ハードウェア Mipmap と UV サブ矩形・カメラ変換・フィルムストリップ・1 パス補正シェーダー**:
   - 背景クリア色は純黒（`#000000`）とし、単ページ時は有効トリミング領域（`cropHalf` / `autoCrop` 反映後）のアスペクト比で中央内接フィット、2ページ見開き時は有効寸法ベースで高さを揃えた背表紙密着フィット描画（片側エラー/欠損時は有効側のみ半画面背表紙寄せ描画）を行う。
   - 各ページテクスチャは `gl.texImage2D` 転送直後に `gl.generateMipmap(gl.TEXTURE_2D)` と `gl.LINEAR_MIPMAP_LINEAR` を設定し、縮小表示時のスクリーントーン干渉縞（モアレ）を GPU で除去する。
   - 描画バッファ解像度は `ResizeObserver` とネイティブ `devicePixelRatio`（`gl.MAX_VIEWPORT_DIMS` 上限でクランプ）に追従しつつ、`cssWidth` / `cssHeight` 基準寸法を保持することでカメラパン・フィルムストリップ移動を全 DPR で 1:1 の CSS ピクセル追従とする。
   - **WebGL2 カメラ変換・フィルムストリップ並列描画（`#267`）**: 頂点変換（`u_scale` / `u_offset`）のみでカメラズーム（`1.0x〜4.0x`）・コンテンツ外接矩形クランプ付きパン・等倍時フィルムストリップ並列スライド（`rtl`: `[次 | 現 | 前]`、`ltr`: `[前 | 現 | 次]`、細い黒ガター `min(24px, round(cssWidth * 0.02))`・画面外カリング）を `L1_MAX_PAGES = 5` 予算内かつテクスチャ再転送ゼロで 60fps 描画する（`ReaderCanvasHandle.setCameraTransform` 経由で React 再レンダーなし更新）。
   - 頂点シェーダーへ `u_uvScale` / `u_uvOffset` Uniform を渡して半裁（`cropHalf`）および `autoCrop`（`outer`・見開きノド保護 `darkOnly`・半裁後各半面）の UV サブ矩形を描画し、`MAX_TEXTURE_SIZE` 複数タイル分割時も各タイル矩形との交差クリップにより隙間なく描画する。`autoCrop` や `cropHalf` の切替時は再デコード・`gl.texImage2D` 再転送を行わず即時再描画で反映する。
   - フラグメントシェーダー 1 パス内で `ShaderCorrectionParams` Uniform（`u_sharpness`, `u_whitePoint`, `u_blackPoint`, `u_gamma`）を適用する：`u_sharpness > 0.0` 時のみ画面空間偏微分 `max(vec2(abs(dFdx(v_texCoord.x)), abs(dFdy(v_texCoord.y))), 1.0 / vec2(textureSize(u_texture, 0)))` による 4 近傍座標を `[u_uvOffset, u_uvOffset + u_uvScale]` 内へ安全クランプした 5タップ軽量アンシャープマスクを実行し（半裁中央線・黒影境界からの滲みを防止しつつ縮小・等倍双方で輪郭強調）、続けて白黒レベル正規化 `clamp((rgb - vec3(u_blackPoint)) / max(u_whitePoint - u_blackPoint, 0.0001), 0.0, 1.0)` と標準ガンマ補正 `pow(rgb, vec3(1.0 / max(u_gamma, 0.0001)))` を実行する。パラメータ変更時はテクスチャ再転送や Worker 通信を行わず GPU Uniform 再描画のみで即時反映する。
   - `webglcontextlost` 発生時は `event.preventDefault()` を行い、`webglcontextrestored` 時に保持中の `shaderParams`・`autoCrop`・`cameraTransform` と `L1PageCache` の `ImageBitmap` 群からテクスチャ・Mipmap・Uniform を自動再生成して描画復帰する。
2. **`MAX_TEXTURE_SIZE` 上限ガード**（`v0.1` で実装）:
   - WebGL2 初期化・復帰時に `gl.getParameter(gl.MAX_TEXTURE_SIZE)` を取得して保持する。
   - スロット画像の `bitmap.width > maxTextureSize || bitmap.height > maxTextureSize` を検知した場合、`diagnosticLogger.warn("webgl2", ...)` へ記録した上で、超過軸を `cols × rows` グリッド（最大 16 タイル）に `createImageBitmap(bitmap, sx, sy, sw, sh)` で非同期分割して複数 `WebGLTexture` へ転送・原寸描画する（16 タイル超過または分割失敗時は上限内安全リサイズ `createImageBitmap(..., { resizeWidth, resizeHeight })` へフォールバック）。一時生成したタイル用 `ImageBitmap` は `texImage2D` 転送直後（およびキャンセル/破棄時）に即 `close()` し、黒画面化・リーク双方を防ぐ。
3. **厳格な `ImageBitmap.close()` とテクスチャ破棄**:
   - L1 キャッシュが保持上限（`L1_MAX_PAGES = 5`）を超えて古いページを退避する際、古い `requestEpoch` のデコード結果が遅れて到着した際、および巻クローズ・コンポーネントアンマウント時には、対応する全タイル `WebGLTexture` の `gl.deleteTexture()` と **`bitmap.close()` を必ず即座に実行** する。

---

## 4. Capacitor 通信・認証・ネイティブブリッジ契約

### 4.1 `CapacitorHttp.enabled: false` の絶対維持（Zero-Copy 保護）

> [!CAUTION]
> **`capacitor.config.ts` で `plugins.CapacitorHttp.enabled: true` を絶対に有効化してはならない。**
> グローバルパッチを有効化すると WebView 内の `fetch` がネイティブブリッジ経由の Base64 文字列変換に置き換わり、大容量バイナリ（`ArrayBuffer`）ストリーミング性能が壊滅し Worker 内 `fetch` とも不整合を起こす。

- **バイナリストリーミング通信（Google Drive `alt=media` Range 取得 / Drive REST JSON API）**:
  WebView / Web Worker 標準の Chromium `fetch`（`Authorization: Bearer <token>` ヘッダー付き）を直接使用する。
- **CORS 制限のある公開書誌 API（NDL OpenSearch / AniList / Google Books）**:
  `src/bridges/http/` の `MetadataHttpClient` アダプター（Android 実機のみ `CapacitorMetadataHttpClient` が `CapacitorHttp.request()` を明示呼び出し、Web / テスト環境は `MockMetadataHttpClient` へ自動フォールバック）内部に閉じ込める（詳細契約は [metadata-api.md](providers/metadata-api.md)）。

### 4.2 Google OAuth スコープと Single-Flight トークン供給契約

- **要求スコープ（段階的最小権限要求）**:
  1. **`v0.2` 要求スコープ**: `https://www.googleapis.com/auth/drive.readonly` 単独（指定ルートフォルダ配下のスキャン・`changes.list` 差分検知・フォルダ階層参照・ZIP Range 読み取り専用）
  2. **`v0.7`（`#300`〜）追加スコープ（`v1.0` LWW 同期拡張）**: `https://www.googleapis.com/auth/drive.appdata`（アプリ専用隠し領域 `appDataFolder` バックアップ・復元［`v0.7`］および複数端末自動 LWW 同期［`v1.0`］用）。新規 `signIn()` は 2 スコープを一括要求し、既存 `drive.readonly` のみ連携済みユーザーは `restoreSession` / `refreshAccessToken` で透過フォールバックしてログイン維持の上、`authorizeAppDataScope()` で増分同意する。
- **Single-Flight トークン透過リフレッシュ・セッション購読契約（詳細は [google-drive.md](providers/google-drive.md)）**:
  ```ts
  export interface GoogleAuthSession {
    readonly email: string;
    readonly accessToken: string;
    /** UNIX ms（GMS 取得時は取得時刻 + 3_600_000） */
    readonly expiresAt: number;
    /** drive.appdata スコープ認可済みフラグ（#300〜） */
    readonly hasAppDataScope: boolean;
  }

  export interface GetAccessTokenOptions {
    readonly forceRefresh?: boolean;
    readonly failedToken?: string;
  }

  export type AuthSessionListener = (session: GoogleAuthSession | null) => void;

  export interface GoogleAuthBridge {
    getCachedSession(): GoogleAuthSession | null;
    getSession(): Promise<GoogleAuthSession | null>;
    signIn(): Promise<GoogleAuthSession>;
    authorizeAppDataScope(): Promise<GoogleAuthSession>;
    signOut(): Promise<void>;
    getValidAccessToken(options?: GetAccessTokenOptions): Promise<string>;
    subscribeSession(listener: AuthSessionListener): () => void;
  }
  ```
  - Android ネイティブ環境では `GoogleAuthPlugin.java`（Play Services `Identity.getAuthorizationClient` ＋ `SharedPreferences` 連携フラグによる起動時サイレント復元・オフライン時の設定保持保護・全フロー `hasReadonlyScope` 必須検証・`drive.readonly` 透過フォールバック・`authorizeAppDataScope` 非破壊増分認可＆`allowCachedPrefEmail = true` 既存メール保護）、Web / Vitest / Storybook / Playwright IT では `MockGoogleAuthAdapter` へ自動フォールバックし、`NFR-05` のゼロコンフィグ動作を保証する。
  - アクセストークン有効期限の残り **5 分未満**（取得後 55 分経過時点）、または Google Drive API から **`401 Unauthorized`** が返却された際、複数の並列 Range リクエストやフォルダ参照が一斉または時差到着で重複リフレッシュ・新トークン破棄を起こさないよう、**`failedToken` 比較ガード（Compare-and-Refresh：既に別トークンへ更新済みなら `clearToken` をスキップして現トークンを即返却）＋ Single-Flight Promise（進行中の更新 Promise を共有）＋ 2 世代カウンタ `authEpoch`（`signOut` / 新規 `signIn` 時の古い更新結果破棄）および `sessionWriteEpoch`（`authorizeAppDataScope` 成功時の先行 restore/refresh `hasAppDataScope: false` 上書き防止）** で 1 回だけネイティブ側 `clearToken` ＋ 再取得を実行する。
  - 通常時の Worker 内 `GoogleDriveRangeReader` は `CoordinatorCore` 保持の `accessToken` で IPC ゼロで通信し、未保持または `401` 発生時のみ `Comlink.proxy` 経由の `CoordinatorHostCallbacks.refreshAccessToken({ forceRefresh: true, failedToken })` を呼び出して新トークンを取得・`updateAccessToken()` 配信した上で 1 回だけ透過リトライする（通信異常ログも `reportDiagnostic` 経由で Main Thread `diagnosticLogger` へ `[REDACTED]` マスク付きで転送する）。

### 4.3 シークレット表示時の Android ネイティブ画面保護契約（`ScreenPrivacyPlugin` / `FLAG_SECURE`）

- **目的**: シークレット館表示 ON 中にユーザーが Android OS タスクスイッチャー（アプリ履歴）へ切り替えた際、JS 側の `appStateChange(isActive=false)` 自動退避より先に OS が直前フレームのサムネイルを撮影しシークレット画面が露出することを防止する。
- **ネイティブプラグイン契約（`android/app/src/main/java/com/highsoar/exlibris/ScreenPrivacyPlugin.java`）**:
  - `MainActivity.onCreate` で `registerPlugin(ScreenPrivacyPlugin.class)` として登録し、`@PluginMethod public void setEnabled(PluginCall call)` を公開する。
  - `Activity.runOnUiThread` 内で `Window` に対し、`enabled === true` 時は `WindowManager.LayoutParams.FLAG_SECURE` を付与、`enabled === false` 時は `FLAG_SECURE` を解除する。併せて API 33（`Build.VERSION_CODES.TIRAMISU`）以上では `activity.setRecentsScreenshotEnabled(!enabled)` を連動させる。
- **TypeScript Bridge 契約（`src/bridges/app/`）**:
  - `AppBridge` に `setScreenPrivacyEnabled(enabled: boolean): Promise<void>` を定義する。
  - `CapacitorAppBridge` は `Capacitor.isNativePlatform() === true` のときのみ `registerPlugin("ScreenPrivacyPlugin").setEnabled({ enabled })` を呼び出し、非ネイティブ環境では no-op で解決する。テスト環境では `MockAppBridge` が `isScreenPrivacyEnabled` 状態および呼び出し履歴を記録する。
- **`AppShell` ライフサイクル連動契約（バックグラウンド解除レース防止）**:
  - `isSecretVisible === true` となった時点で即座に `appBridge.setScreenPrivacyEnabled(true)` を呼び出して保護を有効化する。
  - `isSecretVisible === false` となった際は、**アプリがフォアグラウンド表示中（`isAppForegroundRef.current === true && document.visibilityState !== "hidden"`）の手動 OFF 時のみ**即座に `setScreenPrivacyEnabled(false)` を呼び出す。
  - バックグラウンド遷移（`appStateChange(isActive=false)` または `visibilitychange(hidden)`）で自動 OFF となった際は、OS タスクスイッチャー撮影との競合を防ぐため **バックグラウンド中は `setScreenPrivacyEnabled(false)` を呼ばず `FLAG_SECURE` を維持** し、次回フォアグラウンド復帰時（`appStateChange(isActive=true)` または `visibilitychange(visible)` かつ `document.visibilityState !== "hidden"` かつ `!isSecretVisible`）に `setScreenPrivacyEnabled(false)` を呼び出して通常時のスクリーンショット操作性を復元する。

### 4.4 Android ハードウェア音量ボタン捕捉・OS 標準音量復帰契約（`VolumeKeyPlugin` / `MainActivity.dispatchKeyEvent` / `VolumeKeyBridge`）

- **Android ネイティブ層（`VolumeKeyPlugin.java` ＋ `MainActivity.java` / `v0.6` `#268`）**:
  - `MainActivity.onCreate` で `registerPlugin(VolumeKeyPlugin.class)` として登録し、`VolumeKeyPlugin` は `@PluginMethod public void setCaptureEnabled(PluginCall call)`（`boolean enabled`）とスレッドセーフな `isCaptureEnabled()` 状態を保持する。
  - `MainActivity.dispatchKeyEvent(KeyEvent event)` で `KeyEvent.KEYCODE_VOLUME_UP` / `KeyEvent.KEYCODE_VOLUME_DOWN` を監視し、**`VolumeKeyPlugin.isCaptureEnabled() === true` のときのみ**以下を実行する：
    - `KeyEvent.ACTION_DOWN`: **`event.getRepeatCount() == 0` の初回押下のみ** `VolumeKeyPlugin` 経由で `"up" | "down"` イベントを WebView へ通知し、`repeatCount > 0`（長押しキーリピート）を含め `return true` で消費して **OS 標準音量調節・音量スライダー HUD 表示および長押し連続めくり暴走を抑止** する。
    - `KeyEvent.ACTION_UP`: 同様に `return true` で消費し、離上時の OS 側音量調節発火を防ぐ。
  - `isCaptureEnabled() === false` の場合は `super.dispatchKeyEvent(event)` へそのまま委譲し、OS 標準の音量調節へ即時復帰する。
- **TypeScript Bridge 契約（`src/bridges/volume-key/`）**:
  - `VolumeKeyBridge` に `setCaptureEnabled(enabled: boolean): Promise<void>` および `addListener(handler: (direction: "up" | "down") => void): () => void` を定義する。
  - `CapacitorVolumeKeyBridge` は `Capacitor.isNativePlatform() === true` のときのみ `registerPlugin("VolumeKeyPlugin")` の `setCaptureEnabled({ enabled })` 呼び出しおよび `"volumeKeyPressed"` イベント購読を行い、非ネイティブ環境（Web ブラウザ）では安全に no-op 解決する。テスト環境では `MockVolumeKeyBridge` が `captureEnabled` 状態・設定履歴・テスト用発火 API（`emitVolumeKey(direction)`）を提供する。
- **リーダー滞在・状態連動ガード ＆ 不変条件テスト**:
  - `ReaderPage` は **`volumeKeyPagingMode !== "off"` かつ ページ閲覧可能（エラーなし・`totalPages > 0`）かつ `!isShaderSheetOpen && !isBookmarkSheetOpen` かつ アプリがフォアグラウンド表示中（`isAppForeground && document.visibilityState !== "hidden"`）** の全条件を満たす間のみ `volumeKeyBridge.setCaptureEnabled(true)` を有効化し、条件を外れた瞬間（設定/しおりシート展開時を含む）およびアンマウント時に即座に `setCaptureEnabled(false)` を呼び出して OS 標準音量操作へ戻す。
  - 既存の `ScreenPrivacyPlugin` 同等契約として、`scripts/android-build-config.test.ts` に `VolumeKeyPlugin.java`・`MainActivity.java`（`registerPlugin(VolumeKeyPlugin.class)`・`dispatchKeyEvent`）の存在・登録不変条件検証を含める。

### 4.5 Android Auto Backup 遮断・WebView Origin 固定・ネイティブミラー非採用契約（`#283`）

- **Android Auto Backup / D2D 転送の明示遮断（`AndroidManifest.xml` ＆ `res/xml/`）**:
  - `targetSdkVersion = 35`（`minSdkVersion = 23`）環境で Android OS 自動バックアップまたは端末間転送（D2D）が `SharedPreferences`（`exlibris_google_auth`）のみを復元し、WebView 側 IndexedDB（`ExLibrisDB`）との不整合（連携済み状態＋空 DB）を引き起こすリスクを遮断するため、`android/app/src/main/AndroidManifest.xml` の `<manifest>` へ `xmlns:tools="http://schemas.android.com/tools"` を付与し、`<application>` に以下を明示設定する：
    - `android:allowBackup="false"`
    - `android:dataExtractionRules="@xml/data_extraction_rules"` ＋ `tools:targetApi="31"`（Android Lint `UnusedAttribute` 予防。API 31+ 向け：`android/app/src/main/res/xml/data_extraction_rules.xml` にて `<cloud-backup>` および `<device-transfer>` 双方で `<exclude domain="root" path="." />`・`<exclude domain="file" path="." />`・`<exclude domain="database" path="." />`・`<exclude domain="sharedpref" path="." />`・`<exclude domain="external" path="." />` を明示指定）
    - `android:fullBackupContent="@xml/backup_rules"`（API 23〜30 向け：`android/app/src/main/res/xml/backup_rules.xml` にて同一 5 ドメインの `<exclude ... path="." />` を明示指定）
- **ネイティブ `SharedPreferences` ミラー非採用（`appDataFolder` 一元化）**:
  - `driveSyncRoots`・蔵書・リーダー設定等のユーザーデータを別途ネイティブ `SharedPreferences` へミラーする新規 Java プラグインは追加しない（三重管理・削除不整合・シークレット設定平文残存を回避し、永続バックアップ＆復元は `v0.7` `#300`/`#301` の Google Drive `appDataFolder` へ一本化する）。
- **WebView Origin・権限・通信境界の絶対維持（静的回帰テスト契約）**:
  - `capacitor.config.ts` は `server`（`hostname` / `androidScheme`）を変更せず現行 WebView Origin `https://localhost` を固定維持し、既存端末の IndexedDB 参照不能化を防止する。
  - `<uses-permission>` は既存 2 権限（`INTERNET`, `ACCESS_NETWORK_STATE`）のみを維持する。
  - 上記マニフェスト属性・`data_extraction_rules.xml`・`backup_rules.xml`・`capacitor.config.ts` Origin 非変更は `scripts/android-build-config.test.ts` で静的回帰検証する。

---

## 5. 非同期世代管理（`requestEpoch`）と優先度プリエンプション規約

1. **Epoch ID（世代カウンタ）による競合・無駄通信の遮断**:
   - 巻オープン・高速シーク・連続めくりによる対象窓更新のたびに単調増加する `requestEpoch` を発行する。
   - Coordinator Worker は古い世代に紐づく進行中 `fetch` の `AbortController.abort()` を即時呼び出し、Decode Worker から返却された古い世代の `ImageBitmap` は UI スレッドへ渡さずその場で `bitmap.close()` して破棄する。
2. **閲覧最優先のバックグラウンド・プリエンプション（詳細は [cover-extraction.md](engine/cover-extraction.md)、[metadata-api.md](providers/metadata-api.md)、[cloud-backup.md](providers/cloud-backup.md)）**:
   - 表紙 WebP 抽出スケジューラ（`CoverExtractionScheduler`）は `viewport-high`（現在 `SCR-01` / `SCR-02` で `IntersectionObserver` 可視判定された `pending` 巻：待機 `0ms` 即時優先・画面外離脱時は降格）と `background-low`（①シリーズ代表表紙巻→②収録巻、Drive HTTP Range 最大並列 `3`・開始間隔基準で最大 `6` 冊/秒［`167ms`］・`429`/`403` 検知時は並列 `3→1` 即時減速＋3 段階クールダウン［`5s→15s→45s`、`pending` 保護］・連続 `20` 成功で並列 `3` 自動復帰）の 2 段キューを持ち、伸長・`createImageBitmap`・長辺上限 `350px` WebP 生成（`finally` 即時 `bitmap.close()`）はリーダー用 Worker とは独立した専用単一 Worker（`cover.worker.ts` ＋ Main Thread FIFO 直列エンコードキュー、同時 VRAM 1 枚維持）で実行する。
   - 公開書誌 API リクエスト制御（`MetadataRequestController`）およびバックグラウンド書誌補完スケジューラ（`MetadataEnrichmentSchedulerCore`）はプロバイダ別最小間隔（NDL `3s`・AniList `2.5s`・Google Books キーあり `1.5s`/キーレス `2s`）、最大 1 回リトライ＋±20% ジッタ、プロバイダ別段階的クールダウン（`1分→3分→10分` / キーレス Google Books `15分`）、および `[metadata-http]` ログ集約・URL クエリ除去を管理し、`pause("reader")` 時に全進行中・待機中の書誌 API リクエストを即時 `AbortController.abort()` で中断・新規遮断する。
   - クラウドバックアップ自動スケジューラ（`CloudBackupSchedulerCore` / `#300`）は `"reader" | "drive-sync" | "storage-maintenance" | "unauthenticated" | "missing-scope" | "test-harness"` の一時停止集合を持ち、`SCR-03` 閲覧中・Drive 同期中・ストレージメンテナンス中・未連携・権限未許可時は進行中の自動バックアップを中断・抑止する。
   - 表紙差分パックスケジューラ（`CoverBackupSchedulerCore` / `#324`）は `"reader" | "drive-sync" | "storage-maintenance" | "unauthenticated" | "missing-scope" | "offline" | "test-harness"` の一時停止集合を持ち、段階復元中は `CoverExtractionScheduler` を `"cover-restore"` で一時停止して Drive ZIP 再抽出との帯域競合を防ぎ、完了・スキップ後に `resume("cover-restore")` で未復元巻のみ通常抽出へフォールバックする。
   - `CoverExtractionScheduler` は一時停止理由を `"reader" | "drive-sync" | "unauthenticated" | "storage-maintenance" | "cover-restore" | "test-harness"`（`"storage-maintenance"` は `#283` の手動キャッシュクリア／ルート論理削除時 `coverBlob` 解放中の排他保護、`"cover-restore"` は `#324` の表紙パック段階復元中の排他調停、`"test-harness"` は WebDriver E2E 分離専用、`MetadataEnrichmentSchedulerCore` は `"reader" | "drive-sync" | "storage-maintenance" | "offline" | "test-harness"`）の集合で管理する。ユーザーがリーダー（`SCR-03`：`/read/local` または `/read/volume/:volumeId`）へ遷移した瞬間（遷移ハンドラおよび `AppShell` `useLayoutEffect`）、または手動 Drive 同期実行中・オフライン検知中は即座に `CoverExtractionScheduler.pause(...)`・`MetadataEnrichmentScheduler.pause(...)`・`CloudBackupScheduler.pause(...)`・`CoverBackupScheduler.pause(...)`（および `SCR-03` 遷移時は `MetadataRequestController.pause("reader")`）を同期呼び出しして全並列進行中通信・バックオフ／レート待機タイマーを完全中断し、リーダー終了（`TR-07` / `TR-08` / `TR-10`）・同期完了・オンライン復帰時に `resume(...)` で自動再開する。

---

## 6. Android ビルド・署名・バージョン管理・リリース自動化契約（`AC-APK-01`〜`05`）

ExLibris の検証 APK（`.github/workflows/build-android.yml`）と正式リリース APK（`.github/workflows/release.yml`）間でアンインストール不要（アプリデータ・IndexedDB 保持）の上書きアップデートを保証し、かつ `v0.2` Google OAuth（パッケージ名＋署名証明書 SHA-1 検証）の土台を維持するため、以下の 5 契約を定めます。

### 6.1 署名キーストア保管・Secrets 運用原則

- `PUBLIC` リポジトリ保護のため、キーストアファイル（`android/debug.keystore`, `*.keystore`, `*.jks`）およびパスワード・エイリアスはリポジトリへ直コミットせず、`.gitignore` 除外の上で GitHub Secrets（`ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`）として一元管理する。
- `build-android.yml`（`debug` / `release` 双方）と `release.yml` は同一の固定キーストアで署名し、`debug`・`release` 間の証明書不一致による上書き拒否を根絶する。ローカル `android/debug.keystore`（存在時）はローカル開発 `debug` ビルド専用とし、`release` や CI 強制固定署名ガード（`REQUIRE_FIXED_SIGNING=true`）では使用しない。
- PR / push 向け CI（`.github/workflows/ci.yml` の `android-compile` ジョブ）は `NFR-05` のゼロコンフィグ原則に基づき、Secrets 不在状態でも正常系 `./gradlew assembleDebug` が通過する構成を維持しつつ、ダミー入力による負系・境界 Gradle ガード検証もあわせて実行する。

### 6.2 受け入れ条件（`AC-APK-01` 〜 `AC-APK-05`）

|     契約 ID     | 項目                                                             | 必須要件・仕様                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 | 検証箇所                                                                                                                                   |
| :-------------: | :--------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------- |
| **`AC-APK-01`** | **固定署名キーストア ＆ 不完全設定早期検知**                     | `android/app/build.gradle` は `applicationId "com.highsoar.exlibris"` を固定保持する。`ANDROID_KEYSTORE_BASE64` / `ANDROID_KEYSTORE_PASSWORD` / `ANDROID_KEY_ALIAS` / `ANDROID_KEY_PASSWORD` のいずれか 1 つ以上が非空の場合、**4 変数すべてが非空であることを必須**とし、欠落・空文字・Base64 不正（空白・改行 `\s+` 除去後に `Base64.getDecoder().decode(...)` 失敗または 0 バイト）時は即 `GradleException` で停止する（`'android'` / `'androiddebugkey'` への暗黙フォールバック禁止）。4 変数すべてが有効な場合のみ `hasEnvKeystore = true` とし、`signingConfigs.debug` / `signingConfigs.release` 双方へ同一キーストアを設定する（ローカル `../debug.keystore` 存在時は `hasEnvKeystore == false` の `debug` ビルドのみ使用可とし、`signingConfigs.release` は定義しない）。また Release 系ビルド/パッケージ/署名タスク実行時または `REQUIRE_FIXED_SIGNING=true` 指定時に `!hasEnvKeystore` の場合、ランダム鍵・ローカル `../debug.keystore` へのフォールバックを行わず `GradleException` で即停止する。 | `android/app/build.gradle`, `scripts/android-build-config.test.ts`                                                                         |
| **`AC-APK-02`** | **`versionName` SSOT ＆ ワークフロー横断単調増加 `versionCode`** | `versionName` は `BUILD_NAME` → `-PversionName` → `../../package.json`（`JsonSlurper` 動的読込、`APP_VERSION` と SSOT 一致）の順で解決する。`versionCode` は `BUILD_NUMBER` → `-PversionCode` → `"1"` を整数解決し、`1 <= versionCode <= 2_100_000_000` 範囲外または非整数時は `GradleException` で停止する。`build-android.yml` と `release.yml` の双方でビルド直前に **`Math.floor(Date.now() / 1000) - 1_700_000_000`** を共通算出して `BUILD_NUMBER` へ注入し、かつ `build-android.yml` にも `concurrency`（`cancel-in-progress: false`）を設定してワークフロー横断の `versionCode` 単調増加（ダウングレード拒否回避）を保証する。                                                                                                                                                                                                                                                                                                                                                                         | `android/app/build.gradle`, `build-android.yml`, `release.yml`, `scripts/android-build-config.test.ts`, `src/shared/constants/app.test.ts` |
| **`AC-APK-03`** | **CI 署名必須ガード（Fail-Fast） ＆ 異常系検証**                 | `.github/workflows/build-android.yml`（`debug` / `release` 双方）および `.github/workflows/release.yml`（`steps.check_existing.outputs.exists == 'false'` 時）は、ビルド実行前に 4 つの Secrets が非空かつ `ANDROID_KEYSTORE_BASE64` が有効な Base64 であることを検証し、不備時は即 `exit 1` で停止する。また Gradle 実行時 `REQUIRE_FIXED_SIGNING: "true"` を渡す。一方 `ci.yml`（`android-compile`）は Secret 非依存で正常系 `./gradlew assembleDebug` を維持しつつ、ダミー値で部分設定・不正/空 Base64・`BUILD_NUMBER` 範囲外/非整数・`REQUIRE_FIXED_SIGNING=true` 無署名・無署名 `assembleRelease` がすべて非 0 停止することを検証する。                                                                                                                                                                                                                                                                                                                                                                   | `.github/workflows/build-android.yml`, `.github/workflows/release.yml`, `.github/workflows/ci.yml`, `scripts/android-build-config.test.ts` |
| **`AC-APK-04`** | **Step Summary 証明書フィンガープリント可視化**                  | `build-android.yml` および `release.yml`（APK ビルド実行時）は、生成 APK に対し `apksigner verify --print-certs`（`apksigner` バイナリ不在時のみ `keytool -printcert -jarfile` へフォールバック。`apksigner verify` 失敗時はフォールバックせず即 `exit 1`）を実行して署名証明書の `SHA-1` / `SHA-256` フィンガープリントを抽出し、**大文字コロン区切り 16 進表記（`AA:BB:CC:...`）** へ正規化する（いずれかが空抽出なら即 `exit 1`）。これらを `applicationId`・`buildType`・`versionName`・`versionCode`・署名方式と併せて `GITHUB_STEP_SUMMARY` へ出力し、Secret 値（Base64 本体・パスワード・エイリアス）は一切出力しない。                                                                                                                                                                                                                                                                                                                                                                                 | `.github/workflows/build-android.yml`, `.github/workflows/release.yml`, `scripts/android-build-config.test.ts`                             |
| **`AC-APK-05`** | **Git Tag ＆ 署名済み APK リリース自動発行**                     | `.github/workflows/release.yml` は `main` の `package.json` 更新プッシュおよび `workflow_dispatch`（`refs/heads/main` 必須）で起動し、`v0.0.0` または既存タグ/Release を安全スキップした上で、**既存 `v*.*.*` リリースタグに対する SemVer 単調増加（後退禁止）および対象 SHA に対する `ci.yml`（`Lint, Test & Quality Gates`）完了・成功を検証**後に `AC-APK-01`〜`04` 準拠の署名済み `ex-libris-${TAG}.apk` をビルドし、`gh release create` でタグ＋APK 添付 Release を自動発行する。また `PATCH === 0` のマイルストーンリリース時は `docs/quality/reports/v<major>.<minor>.md`（および `v<major>.<minor>-*.md`）を検出して Release ノート先頭へ品質分析レポート URL を自動付与する。                                                                                                                                                                                                                                                                                                                         | `.github/workflows/release.yml`, `scripts/android-build-config.test.ts`                                                                    |
