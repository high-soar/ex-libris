---
type: spec-feature
title: "WebGL2 ストリーミングリーダー画面仕様書（SCR-03: Reader）"
description: "SCR-03（/read/local および /read/volume/:volumeId）のDrive/ローカル共通ストリーミング、閲覧最優先の表紙抽出・書誌リクエスト／自動補完プリエンプション連携、インテリジェント見開き・見開きスキャン単ページ分割（半裁）・ワンタップ一時見開き・3×3カスタムタップ領域・Android音量ボタンめくり・Kindle風指追従フィルムストリップスライド・ピンチズーム（1.0x〜4.0x）・全域ダブルタップ拡大・パン・倍率リセットピル・戻る優先度2.5、オートクロップ、1ページずらし、右開き/左開き、シークバー、3段階プリセット解決、表示・画質設定ボトムシート（操作設定即時部分保存）、readingProgress＆series.lastReadAt自動更新、およびTR-07/TR-08/TR-10仕様の正本"
status: "Approved"
updated: "2026-12-11"
tags:
  [
    feature,
    reader,
    scr-03,
    google-drive,
    preemption,
    rtl,
    ltr,
    spread,
    split-spread,
    temp-spread,
    auto-crop,
    reader-preset,
    tap-zones,
    volume-key,
    seekbar,
    shader,
    reading-progress,
    hud,
    touch,
    webgl2,
    prefetch,
    back-button,
  ]
related_specs:
  - docs/index.md
  - docs/specs/requirements.md
  - docs/specs/architecture.md
  - docs/specs/db-schema.md
  - docs/specs/screen-transitions.md
  - docs/specs/engine/cover-extraction.md
  - docs/specs/engine/zip-streaming.md
  - docs/specs/engine/webgl2-renderer.md
  - docs/specs/features/bookshelf.md
  - docs/specs/features/series-detail.md
  - docs/specs/features/settings.md
  - docs/specs/providers/google-drive.md
  - docs/specs/providers/metadata-api.md
  - docs/guidelines/testing.md
related_tests:
  - scripts/android-build-config.test.ts
  - src/App.test.tsx
  - src/diagnostics/diagnosticLogger.test.ts
  - src/engine/io/GoogleDriveRangeReader.test.ts
  - src/engine/workers/CoordinatorCore.test.ts
  - src/features/reader/spreadLayout.test.ts
  - src/features/reader/readerGesture.test.ts
  - src/features/reader/ReaderZoomResetPill.test.tsx
  - src/features/reader/ReaderPage.test.tsx
  - src/features/reader/ReaderHudOverlay.test.tsx
  - src/features/reader/ReaderShaderSheet.test.tsx
  - src/features/reader/ReaderErrorView.test.tsx
  - src/features/reader/localReaderSessionStore.test.ts
  - src/features/reader/readerErrors.test.ts
  - src/shared/reader/ReaderTapZoneDiagram.test.tsx
  - src/shared/reader/readerSettings.test.ts
  - src/shared/reader/tapZone.test.ts
  - src/webgl/shaderParams.test.ts
  - src/webgl/ReaderCanvas.test.tsx
  - src/bridges/app/capacitorAppBridge.test.ts
  - src/bridges/app/mockAppBridge.test.ts
  - src/bridges/volume-key/capacitorVolumeKeyBridge.test.ts
  - src/bridges/volume-key/mockVolumeKeyBridge.test.ts
  - src/storage/repositories/seriesRepository.test.ts
  - src/storage/repositories/volumesRepository.test.ts
  - src/storage/repositories/zipIndexCacheRepository.test.ts
  - src/storage/repositories/readingProgressRepository.test.ts
  - src/storage/repositories/readerSettingsRepository.test.ts
  - test/vrt/vrt.spec.ts
  - test/it/local-reader.spec.ts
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
  - test/it/reader-slide-zoom.spec.ts
  - test/it/reader-tap-volume-key.spec.ts
---

# WebGL2 ストリーミングリーダー画面仕様書（`SCR-03`: Reader）

本ドキュメントは、ExLibris のフルスクリーンリーダー画面 **`SCR-03`（ローカル一時 ZIP ルート `/read/local`、および Google Drive 巻ルート `/read/volume/:volumeId`）** に関するアーカイブソース解決・閲覧優先プリエンプション連携・見開きレイアウト・綴じ方向切替・シークバー・画質補正ボトムシート・`readingProgress`（および `series.lastReadAt`）自動レジューム・異常系ハンドリング・起点別終了遷移（`TR-07` / `TR-08` / `TR-10`）の正本（Single Source of Truth）です。

---

## 1. ルート別ソース解決・閲覧優先プリエンプション・優先度付き終了シーケンス（`TR-07` / `TR-08` / `TR-10`）・自動レジューム＆先読み連携

0. **閲覧最優先プリエンプション制御（`NFR-04` / [cover-extraction.md §4.5](../engine/cover-extraction.md#45-実行環境境界プリエンプション一時停止理由pausereasonsの連携規約) / [metadata-api.md](../providers/metadata-api.md) / `src/App.test.tsx` `AC-MD-14`）**:
   - `TR-02a` / `TR-02b` / `TR-04` の遷移ハンドラおよび `AppShell`（`src/App.tsx`）の `useLayoutEffect`（`route.name === "reader-local" || route.name === "reader-volume"` 判定）により、直接 URL アクセスやブラウザ `popstate` 遷移を含め **`ReaderPage` の `useEffect` が Coordinator セッション（`openArchive`）を開始するよりも前に必ず同期的に `coverExtractionScheduler.pause("reader")`・`metadataRequestController.pause("reader")`・`metadataEnrichmentScheduler.pause("reader")` が発火** し、進行中の表紙 Range `fetch` および公開書誌 API リクエスト／自動補完が即座に `abort()` されてリーダー通信帯域が 100% 確保される。
   - `TR-07` / `TR-08` / `TR-10` により非リーダー画面（`SCR-01` / `SCR-02` / `SCR-04`）へ復帰した時点で、`AppShell` `useLayoutEffect` から `coverExtractionScheduler.resume("reader")`・`metadataRequestController.resume("reader")`・`metadataEnrichmentScheduler.resume("reader")` が呼び出され、未抽出（`pending`）巻の表紙抽出および未補完シリーズの書誌自動補完が自動再開する。
1. **ルート別アーカイブソース解決とセッション保護**:
   - **ローカル一時 ZIP ルート（`/read/local` / `route.name === "reader-local"`：`TR-10`）**:
     - マウント時にオンメモリセッション（`useLocalReaderSessionStore.session`）が `null` の場合（リロードや URL 直接入力時）、エラー画面や空白で停止せず、即座に `router.replace("/")` で `SCR-01` へ遷移する（`TR-10`）。
     - 有効セッション時は `{ kind: "local-session", file, rawFileName, fileSize, indexCacheKey: "local:${rawFileName}:${fileSize}", progressTargetKey: "local:${rawFileName}:${fileSize}" }` を構築し、上部 HUD 表示タイトルを `session.fileName` とする。
   - **Google Drive 巻ルート（`/read/volume/:volumeId` / `route.name === "reader-volume"`：`v0.2 [3/4]`〜）**:
     - マウント時（`initialSnapshot === undefined` 時）に以下の事前検証を順番に実行し、いずれも通過した場合のみ Coordinator セッションを起動する（検証失敗時は Worker を起動せず §4.1 の理由別エラー画面を表示する）：
       1. `VolumesRepository.getById(volumeId)` を参照する。`null`（未存在または破損除外）の場合は致命的エラー **`VOLUME_NOT_FOUND`** とする。
       2. `DriveSyncRootsRepository.listActive()` から有効かつ現在表示許可されているルート（`root.enabled === 1 && (isSecretVisible || root.isSecret !== 1)`）を照合し、`volume.isTrashed === 1` または対象 `volume.rootFolderId` が表示許可ルートに含まれない場合は致命的エラー **`VOLUME_UNAVAILABLE`** とする（シークレット館所属かつ `isSecretVisible === false` の場合は存在推測防止のため `fallbackSeriesId` を設定せず `/` 固定戻りとする。通常館の無効ルート・ゴミ箱巻は従来通り `volume.seriesId` を戻り先フォールバック用に保持する）。
       3. `GoogleAuthBridge.getCachedSession() ?? (await GoogleAuthBridge.getSession())` で認証セッションを確認する。`null`（未連携）の場合は致命的エラー **`AUTH_REQUIRED`** とする。
       4. `SeriesRepository.getById(volume.seriesId)` を参照する（既存契約により Tombstone も返却されるため `const activeSeries = rawSeries !== null && rawSeries.deletedAt === null ? rawSeries : null` と判定し、取得失敗・`null`・論理削除済み時はフォールバック）。上部 HUD 表示タイトルを **`activeSeries !== null && volume.volumeLabel.trim().length > 0 ? "${activeSeries.title} ${volume.volumeLabel}" : (activeSeries?.title ?? volume.rawFileName)`** と決定する（シークレット館所属巻の閲覧中は診断ログ詳細に作品タイトル・ファイル名を出さず `volumeId` 等の非機密識別子のみ記録する。また閲覧中にバックグラウンド遷移等で `isSecretVisible` が `true → false` へ切り替わった場合は、進捗フラッシュ保存＋Coordinator 停止・L1 `ImageBitmap.close()`・WebGL2 全テクスチャ解放を即時実行した上で `router.replace("/")` で L0 エントランスへ安全退避する）。
     - 構築する `ArchiveSourceDescriptor` は `{ kind: "gdrive", volumeId: volume.id, driveFileId: volume.driveFileId, fileSize: volume.fileSize, md5Checksum: volume.md5Checksum, indexCacheKey: "gdrive:${volume.driveFileId}:${volume.md5Checksum ?? volume.fileSize}", progressTargetKey: "vol:${volume.id}" }` とする（事前に表紙 WebP 抽出が完了している巻では `indexCacheKey` が既に `zipIndexCache` に格納済みであるため、初回閲覧時から Central Directory 通信ゼロの `fromIndexCache: true` 0 RTT オープンとなる）。
2. **優先度 2（画質補正シート閉鎖）・優先度 2.5（拡大表示の `1.0x` 復帰）・起点別リーダー終了・完全リソース解放（優先度 3: `TR-07` / `TR-08`）**:
   - **優先度 2 戻る制御**: 致命的エラーが発生しておらず画質補正ボトムシート（`ReaderShaderSheet`）が開いている状態（`activeFatalError === null && isShaderSheetOpen`）で Android ハードウェア戻るボタン（`AppBridge` `backButton`）、キーボード `Escape` キー、またはシート外バックドロップタップが発生した場合は、**終了遷移を発火せず `isShaderSheetOpen = false` のみを実行してフルスクリーン閲覧状態へ戻る**。
   - **優先度 2.5 戻る制御（拡大中の等倍復帰 / `#267`）**: 致命的エラーが発生しておらず画質補正ボトムシートが閉じている状態で、現在拡大表示中（`zoom > 1.0`）かつ `1.0x` 復帰縮小アニメーション中でない場合に Android ハードウェア戻るボタンまたはキーボード `Escape` キーが押された場合は、**終了遷移を発火せず `1.0x`（等倍フィット）へのスムーズ復帰を実行して閲覧を継続** する（`1.0x` 復帰アニメーション中に連続で戻る操作が行われた場合は優先度 3 の終了へ進んでよい。また上部 HUD「戻る」ボタン押下時は拡大中でも確認なく即座に優先度 3 で終了する）。
   - **優先度 3 リーダー終了（`TR-07` / `TR-08`）**: 上部 HUD の「戻る」ボタン、エラー画面の戻るボタン、ボトムシート非表示・等倍時（または縮小アニメ中の連続操作時・致命的エラー表示中）の `Escape` キー／Android ハードウェア戻るボタン、またはブラウザ戻る（`popstate`）によるルート離脱で発動し、以下の順序でリソースを確定解放して遷移元へ戻る：
     1. 有効閲覧中であれば同一時刻 `const now = Date.now()` を採番し、現在のページ進捗・`spreadPageOffset` の `ReadingProgressRepository.put(...)`（および `gdrive` 巻の場合は **`SeriesRepository.updateLastReadAt(volume.seriesId, now)` を `put` の完了を待たず同一同期ティック内で並列に呼び出し**）を即時フラッシュ発行する（双方の独立した Repository FIFO キューへ同一ティック内で先行投入することで、直後にマウントされる `SCR-01` / `SCR-02` の `seriesRepo.listActive()` / `readingProgressRepo.listByVolumeIds()` より先に確実にコミットされる）
     2. 進行中 `requestEpoch` を無効化（`l1Cache.setMinActiveEpoch` / `coordinator.api.cancelEpochBelow`）＋ `coordinator.api.closeArchive()` 呼び出し（Worker 内 `L2ByteCache` 全破棄含む）
     3. `L1PageCache.clear()` により保持中の全 `ImageBitmap.close()` ＋ `rendererHandleRef.current?.clearAllTextures()` による `WebGLRendererCore` 全テクスチャ（複数タイル含む）`gl.deleteTexture()` 実行
     4. `coordinator.dispose()` 実行（Comlink プロキシ解放 ＆ Coordinator Worker 終了）
     5. ローカル閲覧時はオンメモリ `File` セッションを `null` へクリア（`clearSession()`）
     6. **起点に応じた戻りナビゲーション（`popstate` 発火時は現在履歴を維持）**:
        - `/read/local` の場合：常に **`TR-08`**（`router.back()` により `/` からの履歴があれば `window.history.back()`、なければ `router.replace("/")`）を実行する。
        - `/read/volume/:volumeId` の場合：`useRouter()` が公開する `readerOriginState`（描画時の `ReaderErrorView.backLabel` 判定にも共用）および `router.exitReader(fallbackSeriesId)` に従う：
          - `readerOrigin === "bookshelf"`（`TR-02b` 起点）：**`TR-08`** として `/` へ戻る（`canGoBackFrom === "/"` 時は `window.history.back()`、それ以外は `router.replace("/")`）。
          - `readerOrigin === "series-detail"`（`TR-04` 起点）：**`TR-07`** として `/series/:seriesId` へ戻る（`canGoBackFrom` が `/series/...` の場合は `window.history.back()`、それ以外は `targetSeriesId = readerOriginState.seriesId ?? fallbackSeriesId` が判明していれば `router.replace(buildSeriesDetailPath(targetSeriesId))`、不明なら `router.replace("/")`）。
          - `readerOrigin` 不在時（URL 直接入力等）：解決済み `fallbackSeriesId`（`volume.seriesId`）が存在すれば `router.replace(buildSeriesDetailPath(fallbackSeriesId))`（`TR-07` フォールバック）、未存在（`VOLUME_NOT_FOUND` 等）であれば `router.replace("/")`（`TR-08` フォールバック）を実行する。
        - `<ReaderCanvas>` アンマウント時のクリーンアップで `WebGLRendererCore.dispose()` を実行する。
3. **`zipIndexCache` 0 RTT オープン・自己修復フォールバック・`readingProgress` 自動レジューム・3段階設定プリセット解決**:
   - アーカイブオープン時（`initialSnapshot === undefined` 時）：
     - オープン試行開始時に `currentPageIndex = 0`, `spreadPageOffset = 0`, `totalPages = 0`, `splitHalfStep = 0`, `isTempSpreadActive = false` へ初期化する。
     - **設定解決（3 段階優先順位：`resolveEffectiveReaderSettings` ＆ 端末共通操作設定）**：対象 5 要素セット（`readingDirection`, `spreadMode`, `splitSpreadPages`, `autoCrop`, `shader`）について、Google Drive 巻（`/read/volume/:volumeId`）では **`parseReaderPresetJson(activeSeries?.readerPresetJson ?? null)` ＞ `readerSettingsRepo.getDefaultSettings()`（`syncMeta['defaultReaderSettingsJson']` `v3`/`v2`/`v1` 互換）＞ `DEFAULT_READER_SETTINGS`** の順、ローカル一時 ZIP（`/read/local`）では **`readerSettingsRepo.getDefaultSettings()` ＞ `DEFAULT_READER_SETTINGS`** の順で初期設定を解決する。あわせて端末共通操作設定 `ReaderInputSettings`（`tapPreset`, `customTapGrid`, `volumeKeyPagingMode`）を `readerSettingsRepo.getInputSettings()`（または `getDefaultSettingsBundle()` による一括取得、未保存・失敗時は `DEFAULT_READER_INPUT_SETTINGS`）から解決する（作品別プリセットには含めない。いずれもオープン時の事前検証と並行取得して初回描画のフリッカーを抑止しつつ、取得完了までにユーザーが手動操作した表示・操作設定項目は上書きしない Ref ガードを維持する。取得失敗時は警告ログ記録の上でシステム初期値を維持する）。
     - `ServiceContext.zipIndexCacheRepo.get(source.indexCacheKey)` および `ServiceContext.readingProgressRepo.get(source.progressTargetKey)` を安全に参照する（IndexedDB エラー時や破損レコード時は警告ログ記録の上で `null` へフォールバック）。
     - `openArchive` 成功後、保存済み進捗レコードが存在する場合は **`readStatus` が `"reading"` か `"completed"` かを問わず、`spreadPageOffset = result.pageCount > 1 ? saved.spreadPageOffset : 0`（1 ページ本では `0` へ正規化）および `currentPageIndex = Math.min(result.pageCount - 1, Math.max(0, saved.currentPageIndex))` を復元** し、半裁サブステップは常に前半 `1/2`（`splitHalfStep = 0`）から初回 `loadPageWindow` を開始する（未保存時は `pageIndex = 0`, `spreadPageOffset = 0`）。
   - `!result.fromIndexCache` で通常オープンに成功した場合は `zipIndexCacheRepo.put(source.indexCacheKey, result.entries)` を非ブロッキングで保存する。
   - **`fromIndexCache: true` セッションの 1 回限り自己修復フォールバック（`R1-06`：ローカル・Drive 共通）**:
     - `local:${rawFileName}:${fileSize}` または `gdrive:${driveFileId}:${md5Checksum ?? fileSize}` で `fromIndexCache: true` オープンした同一セッション内で、ページ読込（`fetchAndStorePages`）時に `CORRUPT_ZIP` または `DECODE_FAILED`（エラーフレームまたは同エラーコード例外）を検知し、かつ当該セッションで未修復（`!hasAttemptedCacheRepair`）である場合は、同一セッション 1 回限りの自己修復フォールバックを実行する：
       1. 無限ループ防止のため即座に修復試行済みフラグ・`fromIndexCache = false` を確定し、同一バッチ内正常フレームの `ImageBitmap.close()`（`closeReadyFrames`）＋新 `repairEpoch` 発行（`cancelEpochBelow`・`L1PageCache.clear()`・全テクスチャ破棄・既知寸法／表示フレーム／`spreadHistory` リセット・`isOpening = true`）を同期的に確定させ、外側の旧エポック `loadPageWindow` による進捗汚染・再描画を遮断する。
       2. `diagnosticLogger.warn("reader", ...)` を記録した上で `zipIndexCacheRepo.delete(source.indexCacheKey)` を安全に実行する（削除失敗時は warn のみ記録して続行）。
       3. 同一セッション生存中（`runtimeRef === runtime && epochRef === repairEpoch`）を再確認し、`coordinator.api.openArchive(source, null, repairEpoch)`（`cachedEntries = null` による `parseZipDirectory` 再解析）を実行する。
       4. 再オープン成功時（`pageCount <= 0` は `EMPTY_ARCHIVE`）は新 `entries` を `zipIndexCacheRepo.put` で非ブロッキング保存し、`currentPageIndex` と `spreadPageOffset`（`pageCount > 1` 判定含む）を安全クランプした上で `isOpening = false` → `loadPageWindow` でページを再取得・描画する。再オープン自体が失敗した場合（`AbortError` やセッション終了後を除く）は `reportArchiveError` でアーカイブエラー画面を表示し、修復後の `fromIndexCache: false` 実行で再びページエラーとなった場合は 2 回目の自己修復へ入らず通常のページエラー表示を行う。
4. **`readingProgress` ＆ `series.lastReadAt` 永続化トリガーと寸法確定ベースの `readStatus` 判定**:
   - `initialSnapshot === undefined && activeSource !== null && !isOpening && totalPages > 0 && archiveError === null && webglFatalError === null` の条件下でのみ進捗を保存する（破損・空アーカイブ・未存在巻等の異常時は一切書き込まない）。
   - **寸法未確定時の早期 `completed` 誤判定防止 ＆ 半裁読了境界**: `computeViewportSlotLayout` は未デコードの隣接ページを暫定的に縦長と仮定して 2 スロット `[N, N+1]` を返すため、`persistCurrentProgress` では見開き第 2 スロット（`N + 1`）は **`N` と `N + 1` の双方が `knownDimensions` 上で非横長（`width <= height`）と確定している場合のみ** 表示済みに含める（`moveToPage` 直後やデコード完了前の離脱で寸法未確定の間は `currentPageIndex` 単独基準とする）。さらに **最終ページ（`totalPages - 1`）が半裁対象（`effectiveSpreadMode === "single" && splitSpreadPages === true && !isTempSpreadActive && isSplitSpreadEligible(dims)`）の場合は、前半 `1/2`（`splitHalfStep === 0`）時点では `"reading"`、後半 `2/2`（`splitHalfStep === 1`）到達時（または一時見開きによる全幅表示時）に `"completed"`** とする。`1/2 → 2/2` のサブステップ進行時も即座に `persistCurrentProgress` を発火する。
   - **ローカル一時 ZIP vs Drive 永続巻の保存先（同一同期ティック FIFO キュー先行投入）**:
     - `source.kind === "local-session"`: `targetKey: "local:${rawFileName}:${fileSize}", volumeId: null` で `ReadingProgressRepository.put(...)` へ保存する。
     - `source.kind === "gdrive"`: 同一時刻 `const now = Date.now()` を採番し、`ReadingProgressRepository.put({ targetKey: "vol:${volume.id}", volumeId: volume.id, ... })` と **`SeriesRepository.updateLastReadAt(volume.seriesId, now)` の双方を同一同期ティック内で即座に呼び出して各 Repository の内部 FIFO キューへ先行投入する**（`put` の完了を待ってから `updateLastReadAt` を呼ぶ逐次チェーンを禁止し、`TR-08` / `TR-07` 直後の `seriesRepo.listActive()` による古い `lastReadAt` 読み取り競合を根絶する。`SeriesRepository.updateLastReadAt` は LWW 原則に従い `series.updatedAt` を一切変更しない。いずれかの失敗時は個別に `diagnosticLogger.warn("reader", ...)` のみ記録し閲覧を継続する）。
   - 保存発火タイミング：①`loadPageWindow` 完了時（初回オープン・めくり・シーク・見開き／向き変化後の寸法確定時）、②`moveToPage`（前後めくり・シーク確定・半裁サブステップ切替）および `handleToggleSpreadPageOffset` 直後、③`TR-07` / `TR-08` 終了・`popstate` 離脱・`window` `"pagehide"`・`document` `"visibilitychange"`（`document.visibilityState === "hidden"`）発生時。
5. **Fast-Path・L1 近傍バッチ・10MB Warm Prefetch 連携（単ページ／見開き／一時見開き共用）**:
   - 有効表示モード（`effectiveSpreadMode`）・`isTempSpreadActive`・`spreadPageOffset`・セッション内既知寸法（`knownDimensions`）から現在の取得候補 `visibleTargets`（通常単ページ確定時・一時見開き半裁解除時は `[N]`、見開きまたは単ページ時の一時見開きペア候補時は `[N, N+1]`）を決定し、保護ウィンドウ `protectedPages`（単ページ時 `[N-1, N, N+1, N+2]` 最大 4 枚、見開き／一時見開き時 `[first-1, first, last, last+1, last+2]` 最大 5 枚＝`L1_MAX_PAGES`）、近傍先読み `neighbors`（単ページ時 `[N+1, N+2, N-1]`、見開き時 `[last+1, last+2, first-1]`）、および閲覧優先順 `prefetchTargets`（進行方向 `[last+1 .. last+20]` ＋ 逆方向 `[first-1, first-2]`、`0 <= idx < totalPages`）を算出する。
   - **モード／オフセット／向き／一時見開き変化時の再同期**: `spreadMode`・`effectiveSpreadMode`・`isTempSpreadActive`・`spreadPageOffset` の変更により表示候補が変化した場合（`currentPageIndex === 0` での `[0] ↔ [0, 1]`、一時見開き ON による `N+1` 追加取得、`"single" → "spread"` 切替、`"auto"` による縦→横回転追従を含む）は、`currentPageIndex` が同一でも新 `epoch` を発行し `cancelEpochBelow(epoch)` の上で `loadPageWindow` を再実行する（ただし `effectiveSpreadMode` が変化しない同向き内の単なる寸法変化では再実行しない）。`initialSnapshot` 指定時は `framesByPage` から即座に再レイアウトする。また `readingDirection`（`rtl` ↔ `ltr`）・`splitSpreadPages`・`autoCrop` 変更時は L1 保持フレームを用いて即座にスロット再配置・再描画する（半裁 ON 化や `rtl`/`ltr` 切替時は `splitHalfStep = 0` へ正規化）。
   - **現在表示候補 `visibleTargets` に L1 未ヒットが含まれる場合**: 未ヒット分 `missingVisible` に対して Fast-Path `requestVisiblePages(missingVisible, prefetchTargets, epoch, { visiblePageIndices: visibleTargets })` を待機し、デコード完了とともに `knownDimensions`（`{ width, height }`）へ寸法を記録してレイアウトを確定描画する（同時に Worker 側で 10MB 結合 Warm Prefetch が非同期開始）。直後に `missingNeighbors` があれば `requestVisiblePages(missingNeighbors, [], epoch, { visiblePageIndices: visibleTargets })` を 1 バッチで非同期要求する。
   - **現在表示候補 `visibleTargets` がすべて L1 ヒット時**: 即座に描画した上で、`missingNeighbors` または `prefetchTargets` が非空であれば `requestVisiblePages(missingNeighbors, prefetchTargets, epoch, { visiblePageIndices: visibleTargets })` を 1 回非同期要求し、L2 キャッシュからの L1 近傍補充・表示ピン更新・L2 先読み補充を一括実行する。

---

## 2. インテリジェント見開き・見開き半裁・一時見開き・ページ送り操作契約

### 2.1 `SpreadMode`・見開きスキャン半裁（`splitSpreadPages`）・ワンタップ一時見開き（`spreadLayout.ts`）

1. **モード定義と初期値**:
   - `SpreadMode`: `"auto" | "single" | "spread"`（初期値 `"auto"`）
   - `ReadingDirection`: `"rtl" | "ltr"`（初期値 `"rtl"`）
   - `SpreadPageOffset`: `0 | 1`（初期値 `0`）
   - `splitSpreadPages`: `boolean`（初期値 `false`、`SpreadMode` とは独立）
   - `autoCrop`: `boolean`（初期値 `false`）
   - `ReaderPage` は自身のコンテナに対する `ResizeObserver` および `window` `"resize"` リスナー（テスト・Story 用に `initialSnapshot.viewportSize` 上書き可）でビューポート寸法 `(width, height)` を追跡する。`spreadMode === "auto"` のとき `width > height` なら `"spread"`、それ以外（縦向き・正方形）なら `"single"` と判定する。
2. **インテリジェント単独中央表示条件（常時見開き `effectiveSpreadMode === "spread"` 時）**:
   `effectiveSpreadMode === "spread"` であっても、以下のいずれかに該当する場合は `position: "center"`（`cropHalf: "full"`）の 1 枚単独中央表示とする：
   - 表紙先頭ページ（`currentPageIndex === 0 && spreadPageOffset === 0`）
   - 基準ページ自身の元画像が横長（`width > height`、正方形 `width === height` は縦長扱い）
   - ペア候補の次ページ（`currentPageIndex + 1`）が存在しない（末尾到達）または元画像が横長（`width > height`）
   - 上記以外の場合、`rtl` では `[{ pageIndex: N + 1, position: "left" }, { pageIndex: N, position: "right" }]`、`ltr` では `[{ pageIndex: N, position: "left" }, { pageIndex: N + 1, position: "right" }]` の 2 スロット見開きとする。
3. **見開きスキャン → 単ページ分割表示（半裁：`splitSpreadPages` / `#266`）**:
   - **発動条件**: `effectiveSpreadMode === "single" && splitSpreadPages === true && !isTempSpreadActive` のときのみ有効（`effectiveSpreadMode === "spread"` の横画面・見開き固定時は元の見開き全体表示を優先）。
   - **半裁対象閾値と読み順**: 表紙半裁と同じ **`width / height >= ENGINE_BUDGETS.SPLIT_SPREAD_ASPECT_RATIO`（`1.2`）** の横長画像を半裁対象とする（通常見開き単独化の `width > height` とは独立維持）：
     - `rtl`（右開き）：前半 `1/2`（`splitHalfStep = 0`）は **`cropHalf: "right"`**（右半分）→ 後半 `2/2`（`splitHalfStep = 1`）は **`cropHalf: "left"`**（左半分）。
     - `ltr`（左開き）：前半 `1/2`（`splitHalfStep = 0`）は **`cropHalf: "left"`**（左半分）→ 後半 `2/2`（`splitHalfStep = 1`）は **`cropHalf: "right"`**（右半分）。
   - **ページ番号・シークバー・前後移動・境界**:
     - 総ページ数・シークバー・`readingProgress.currentPageIndex` は物理ページ番号（`0 .. totalPages - 1`）を維持し、半裁表示中のページインジケータは **`${N + 1} (1/2) / ${totalPages}`** → **`${N + 1} (2/2) / ${totalPages}`**（例: `5 (1/2) / 120` → `5 (2/2) / 120`）と表記する。
     - `1/2` →「次へ」で同一物理ページの `2/2` へ即時遷移（Worker 通信ゼロの UV 切替）、`2/2` →「次へ」で `N + 1` の `1/2` へ遷移。最終ページ（`totalPages - 1`）が半裁対象の場合は **`2/2` 到達時** にのみ「次へ」を `disabled`（全次頁入力 no-op）および `readStatus = "completed"` とする。
     - `2/2` →「前へ」で同一物理ページの `1/2` へ戻り（`N === 0` でも `2/2` 表示中は「前へ」有効）、`1/2` または非半裁頁 →「前へ」で `N - 1` へ戻り、対象頁が半裁対象なら後半 `2/2` に着地する（`N - 1` の寸法が未確定の場合は保留着地 `"second"` を保持し、`loadPageWindow` で `knownDimensions` が確定した時点で `splitHalfStep = 1` へ自動確定する）。
4. **ワンタップ一時見開き（`isTempSpreadActive` / `#266`）**:
   - **トグル操作**: `effectiveSpreadMode === "single"` の間、有効な 3×3 タップ設定で `"toggle-temp-spread"` が割り当てられたセル（`standard` 時は中央下部 `[7]`、`right-handed`/`left-handed` 時は上中央 `[1]`、`custom` 時は任意割り当てセル）をタップすると `isTempSpreadActive` を `true ↔ false` トグルする（再タップによる手動解除時は元の単ページ［半裁時は元の `splitHalfStep`］へそのまま戻る）。常時見開き（`effectiveSpreadMode === "spread"`）中は `"toggle-temp-spread"` セルタップで `toggle-hud`（上下 HUD 開閉）へフォールバックする。
   - **ON 時の表示構成**:
     - `splitSpreadPages === true` かつ現在頁 `N` が半裁対象（`width / height >= 1.2`）の場合：半裁を一時解除して画像 `N` 全体（`[{ pageIndex: N, position: "center", cropHalf: "full" }]`）を表示する（元の `splitHalfStep` は保持）。
     - 単ページスキャン画像の場合：**先頭表紙 `N = 0` であっても例外化せず**現在頁 `N` と `N + 1` の 2 枚見開きを表示する（末尾 `N === totalPages - 1` または自身・次頁が `width > height` 横長画像の場合のみ 1 枚単独維持）。未読込の `N + 1` は即時 Fast-Path 取得し、一時見開き中は HUD の「1ページずらし」ボタンも操作可能とする（`N = 0`・`totalPages >= 3` で `spreadPageOffset` を `1` に切り替えた場合は基準 `1`［`[1, 2]`］へシフト・`0` 復帰で `0`［`[0, 1]`］へ戻し、`N >= 1` は既存シフト規則に従う）。
   - **自動解除ルール**: 「次へ」移動時は一時見開きで表示済みの次ページ（2 枚見開き `[N, N+1]` なら `N + 2`、横長 1 枚 `[N]` なら `N + 1` 前半 `1/2`）へ進み、`isTempSpreadActive = false` へ自動解除する。「前へ」移動時は `N - 1`（半裁対象なら `2/2`）へ移動して自動解除する。シークバー確定時および `effectiveSpreadMode === "spread"` への変化時（横画面回転・見開きモード切替）にも自動で `false` へ解除する。
5. **動的再ペアリング・戻る履歴整合・「1ページずらし」**:
   - **次へ進行と最終見開き境界**: 常時見開き時（`effectiveSpreadMode === "spread"`）は現在の表示スロット数 `displayedSlots.length`（単独なら `+1`、見開きなら `+2`）だけ進むため、途中に横長見開き結合済み画像が存在しても後続ページから自動的に正しい見開きペアへ再整合する。**表示中の最大ページインデックス `maxDisplayedPageIndex >= totalPages - 1`（かつ半裁 `1/2` でない）に到達している場合は、HUD ボタンだけでなくタップ・スワイプ・キーボードを含むすべての次頁遷移を無効（no-op）とし、最終見開きから最終 1 枚単独への意図しない再遷移を起こさない**。
   - **前へ戻る**: セッション内見開き遷移スタック（`spreadHistory`）を保持し（`spreadPageOffset` 変更時・シークバージャンプ時・**`effectiveSpreadMode === "single"`** 状態への遷移／単ページ移動時にスタックをクリア）、履歴がある場合は往路と厳密一致する開始ページへ戻る。履歴が空の場合（単ページからの切替直後やシーク直後等）は `computePreviousAnchorIndex` で決定する（`currentPageIndex <= 1` 時は先頭境界ガードとして `0`、`effectiveSpreadMode === "single"` 時は `currentPageIndex - 1`、見開き時 `prev1 = currentPageIndex - 1`, `prev2 = currentPageIndex - 2` に対し `(prev2 === 0 && spreadPageOffset === 0)` または `prev1`/`prev2` が横長なら `prev1`、それ以外は `prev2`）。
   - **シークバージャンプ着地ルール**: シーク確定時は `spreadHistory` をクリアし、`isTempSpreadActive = false`, `splitHalfStep = 0`, `spreadPageOffset` は変更せず指定された `targetIndex` を基準アンカー（`currentPageIndex = targetIndex`）として直接設定・再同期することで、単ページ／半裁／見開きいずれでも指定ページが必ず画面内スロットに含まれることを保証する。
   - **1ページずらし切替（`computeShiftedAnchorOnOffsetToggle(currentPageIndex, nextOffset, totalPages, isTempSpreadActive)`）**:
     - `totalPages <= 1`: `0` を維持。`currentPageIndex === 0 && isTempSpreadActive === true` の一時見開き中のみ `nextOffset === 1 && totalPages >= 3` で `1`（`[1, 2]`）へシフトし、`nextOffset === 0` で `0`（`[0, 1]`）へ戻る。常時見開きで `currentPageIndex <= 0` の場合は `0` を維持する（0 頁目で `[0] ↔ [0, 1]` を切り替え）。
     - `currentPageIndex >= 1` かつ `nextOffset === 1`: `currentPageIndex + 1 < totalPages ? currentPageIndex + 1 : currentPageIndex - 1`（原則 `+1` シフト、最終頁上でのみ `-1` へ逃がしてペアを再構成）。
     - `currentPageIndex >= 1` かつ `nextOffset === 0`: `currentPageIndex - 1 >= 1 ? currentPageIndex - 1 : currentPageIndex + 1 < totalPages ? currentPageIndex + 1 : 0`（原則 `-1` シフトで元ペアへ復帰し、`currentPageIndex === 1` 時のみ 3 頁以上なら `2` へシフトして表紙 `0` への意図しない巻戻りを防ぐ〔2 頁本時は `0`〕）。
6. **フィルムストリップ隣接スロット解決（`computeAdjacentViewportSlots` / `#267`）**:
   - `computeNextReaderNavigation` / `computePrevReaderNavigation`（`spreadHistory` スタックの末尾をポップせず非破壊に `peekedSpreadAnchor` 参照）および `computeViewportSlotLayout` を再利用し、単ページ・常時/自動見開き・1 ページずらし・見開きスキャン半裁（同一物理頁 `1/2 ↔ 2/2` および前後物理頁）・ワンタップ一時見開き（次/前移動による自動単頁解除後のスロット）のすべてで遷移先スロットと完全一致する `prevSlots` / `nextSlots` および遷移可否 `canNavigatePrev` / `canNavigateNext` を算出する。
   - フィルムストリップの水平並び順は **`rtl`（右開き）=`[左隣: nextSlots | 中央: current | 右隣: prevSlots]`**、**`ltr`（左開き）=`[左隣: prevSlots | 中央: current | 右隣: nextSlots]`** とする。
   - 隣接スロットに対応するページフレームが `L1PageCache` に未到着の間はドラッグ中は純黒背景とし、バックグラウンド取得・L1 到着次第即座に描画する（遷移確定時点で未到着の場合のみ既存の `reader-loading` または `ReaderErrorView` を表示する）。

### 2.2 ページ送り・指追従スライド・ピンチ/ダブルタップ拡大・3×3 カスタマイズタップ領域・Android 音量ボタン契約（`#267` / `#268`）

| 入力手段                        | 条件・3×3 座標領域 `(xRatio, yRatio)` / ジェスチャー・キー仕様                                                                                                                                                                               | 右開き (`rtl`: 標準)                                                                                                                                                                 | 左開き (`ltr`)                                                                                  |
| :------------------------------ | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :---------------------------------------------------------------------------------------------- |
| **タップ / クリック**           | **拡大中（`zoom > 1.0`）**: 画面全域シングルタップ（`300ms` 待機後確定）                                                                                                                                                                     | **上下 HUD 開閉（`toggle-hud`）のみ**（`none` 指定含む設定非依存、誤めくり・一時見開き無効）                                                                                         | **上下 HUD 開閉（`toggle-hud`）のみ**（`none` 指定含む設定非依存、誤めくり・一時見開き無効）    |
|                                 | **等倍（`zoom === 1.0`）**: 3×3 タップグリッド（X 軸 `0〜0.30 / 0.30〜0.70 / 0.70〜1.0`・Y 軸 `0〜0.30 / 0.30〜0.70 / 0.70〜1.0`、行優先 `0..8`）を有効プリセット（`standard` / `right-handed` / `left-handed` / `custom`）で評価            | 割り当てアクションを実行（`next`=次へ［スライド付］ / `prev`=前へ［スライド付］ / `toggle-hud`=HUD 開閉 / `toggle-temp-spread`=単頁時一時見開き・見開き時 HUD 開閉 / `none`=無操作） | `standard` 時は左右列が自動反転（`right-handed` / `left-handed` / `custom` は設定グリッド通り） |
| **ダブルタップ / クリック**     | 画面全域（1 打目との間隔 `<= 300ms` かつ距離 `<= 36px`、`zoom === 1.0` ↔ `2.0x` トグル）                                                                                                                                                     | **等倍時: タップ位置中心に `2.0x` 拡大（約 180ms）**<br>**拡大中: 常に `1.0x` 一発復帰**                                                                                             | **等倍時: タップ位置中心に `2.0x` 拡大（約 180ms）**<br>**拡大中: 常に `1.0x` 一発復帰**        |
| **1 本指ドラッグ / スワイプ**   | **等倍（`zoom === 1.0`）**: 横方向優位 `10px` 超でフィルムストリップ追従開始。画面幅 `>= 22%` 移動（強い逆フリック除く）または同方向フリック（`>= 0.45 px/ms` かつ `>= 24px`）で確定、未満/逆戻しで復帰、端は減衰ラバーバンド（最大約 `9%`） | 左→右 (`dx > 0`)＝次 / 右→左 (`dx < 0`)＝前                                                                                                                                          | 右→左 (`dx < 0`)＝次 / 左→右 (`dx > 0`)＝前                                                     |
|                                 | **拡大中（`zoom > 1.0`）**: `6px` 超でパン開始（現在表示コンテンツ外接矩形クランプ停止、端到達時もめくり非発火）                                                                                                                             | **ページ内パン移動専用**                                                                                                                                                             | **ページ内パン移動専用**                                                                        |
| **2 本指ピンチ / `Ctrl+Wheel`** | 2 本指中点またはカーソル位置を焦点として `1.0x 〜 4.0x` 自由ズーム（ピンチ終了時 `zoom < 1.05` は `1.0x` 自動吸着）                                                                                                                          | **カーソル / 指中点焦点の自由倍率ズーム**                                                                                                                                            | **カーソル / 指中点焦点の自由倍率ズーム**                                                       |
| **Android 音量ボタン**          | `KEYCODE_VOLUME_DOWN` / `KEYCODE_VOLUME_UP`（`volumeKeyPagingMode !== "off"` かつ 閲覧可能 かつ `!isShaderSheetOpen` かつ フォアグラウンド時、`repeatCount === 0` のみ捕捉・OS 音量 HUD 非露出）                                             | **`standard`**: 音量-＝次 / 音量+＝前<br>**`inverted`**: 音量+＝次 / 音量-＝前（`off`: OS 音量）                                                                                     | `readingDirection` 非依存で右欄と同一（スライド＋自動 `1.0x` 復帰）                             |
| **キーボード**                  | `ArrowLeft`                                                                                                                                                                                                                                  | **次のページ/半裁/見開きへ**（スライドアニメ＋自動 `1.0x` 復帰）                                                                                                                     | **前のページ/半裁/見開きへ**（スライドアニメ＋自動 `1.0x` 復帰）                                |
|                                 | `ArrowRight`                                                                                                                                                                                                                                 | **前のページ/半裁/見開きへ**（スライドアニメ＋自動 `1.0x` 復帰）                                                                                                                     | **次のページ/半裁/見開きへ**（スライドアニメ＋自動 `1.0x` 復帰）                                |
|                                 | `Escape`                                                                                                                                                                                                                                     | **シート閉鎖（優先度2）/ `1.0x` 等倍復帰（優先度2.5）/ 終了（優先度3: TR-07・TR-08）**                                                                                               | **シート閉鎖（優先度2）/ `1.0x` 等倍復帰（優先度2.5）/ 終了（優先度3: TR-07・TR-08）**          |

- **スライドめくり適用範囲と固定アニメーション規約（`#267` / `#268`）**:
  - 指ドラッグ（追従スライド＋スナップ収束）に加え、**タップめくり・HUD「次へ／前へ」ボタン・キーボード（`ArrowLeft`/`ArrowRight`）および Android 音量ボタン（`#268` の `standard` / `inverted`）** による次/前ページ移動にも **固定速度のスライドめくりアニメーション**（約 `190ms` `easeOutCubic`、黒ガター `min(24px, round(W * 0.02))` 付き）を適用する。
  - スライドアニメーション中に次のめくり入力（タップ・HUD ボタン・矢印キー・音量ボタン等）が入った場合は、**進行中ステップを即時確定して目標ページへ移した上で直ちに次ステップのスライドを開始** する（連打時の引っかかり・入力取りこぼしを防止）。
  - OS / ブラウザの `prefers-reduced-motion: reduce` 設定時はスライド・ズームアニメーション時間を `0ms` として即時確定する。
  - **シークバー確定ジャンプ（`onCommitSeek`）のみ即時切替（0ms 瞬時切替）** とし、スライドアニメーションを行わない。スライド ON/OFF や速度設定は永続スキーマへ追加せず固定仕様とする。
- **3×3 タップ領域プリセット ＆ `custom` 運用規約（`#268`）**:
  - 4 プリセット（`standard`: `rtl`/`ltr` 連動の `#266` 互換配置、左列 `[0,3,6]`・右列 `[2,5,8]`・中央上中 `[1,4]`=`toggle-hud`・下中央 `[7]`=`toggle-temp-spread` / `right-handed`: 右列＋下中央 `[2,5,8,7]`=`next`・左列 `[0,3,6]`=`prev`・中央 `[4]`=`toggle-hud`・上中央 `[1]`=`toggle-temp-spread` / `left-handed`: 左列＋下中央 `[0,3,6,7]`=`next`・右列 `[2,5,8]`=`prev`・中央 `[4]`=`toggle-hud`・上中央 `[1]`=`toggle-temp-spread` / `custom`: `customTapGrid` をそのまま参照）を提供する。
  - `"none"` 割り当てセルのタップは何も実行せず、`"toggle-temp-spread"` は常時見開き（`effectiveSpreadMode === "spread"`）中は `"toggle-hud"` へフォールバックする。また全 9 セル中 `"toggle-hud"` は最低 1 セル必須とする（破損時・設定画面編集時の双方で保護）。
- **ダブルタップ調停と 60fps ポインターイベント実装原則**:
  - 等倍・拡大中ともに画面全域でダブルタップ（2 打目との間隔 `<= 300ms` かつ 2 点間距離 `<= 36px`）を受け付け、シングルタップは `300ms` 待機後に確定する（2 打目が `36px` 超離れた別位置の場合は先行 1 打目のシングルタップを即時確定し、2 打目を新規 1 打目として扱う）。
  - ドラッグ・パン・ピンチ・`requestAnimationFrame` アニメーション中の高頻度カメラ状態（`zoom`, `panX`, `panY`, `slideOffsetPx`）は `useRef` と `ReaderCanvasHandle.setCameraTransform(...)` を介して命令的に WebGL2 へ反映し、**高頻度操作中に React 再レンダーを引き起こさない**。
  - ピンチ終了直後の残指リリースや閾値以上のドラッグ成立時、縦方向優位スワイプ時はタップ／ダブルタップを発火しない。
- **拡大中（`zoom > 1.0`）の補助 UX と状態リセット**:
  - **倍率リセットピル（`ReaderZoomResetPill`）**: `zoom > 1.0` の間のみ画面上部中央に控えめな倍率表示ピル（`data-testid="reader-zoom-reset-pill"`, 表示例 `2.0×`）を表示し、ワンタップで `1.0x` 等倍へスムーズ復帰する（HUD 表示中は上部バーの直下へ配置して重なりを防ぐ）。
  - **HUD 自動非表示 ＆ 状態変化時リセット**: HUD 表示中にスライド・ピンチ・ダブルタップ・パン・`Ctrl + Wheel` を開始した場合は自動的に HUD を閉じる（`isHudOpen = false`）。また、HUD ボタン／シークバー／キーボード／Android 音量ボタンによるページ移動および表示レイアウト変更（`readingDirection`, `spreadMode`, `spreadPageOffset`, `splitSpreadPages`, `autoCrop`, `toggle-temp-spread`）・ウィンドウリサイズ／向き変化時は `zoom = 1.0` へ自動リセットする（画質補正 4 スライダー変更／画質初期値リセット・タップ領域・音量ボタンモード単体変更時は拡大状態を維持する）。
- **HUD・ピル・ボトムシート表示中のポインター＆キーボード／音量ボタン競合保護**:
  - 上部バー・下部バー・`ReaderZoomResetPill`・表示・画質・操作設定ボトムシート（バックドロップ含む）上のポインター／クリック／ホイール操作は下層のジェスチャーサーフェスへバブリングさせない（`stopPropagation`）。
  - `event.target instanceof HTMLInputElement`（シークバーや画質スライダーへのフォーカス中）または `isShaderSheetOpen === true` の間は、`window` `keydown` の `ArrowLeft` / `ArrowRight` によるページめくりを抑止し、`<input type="range">` 自身のネイティブキー移動およびボトムシートのモーダル分離を保護する。
  - Android ハードウェア音量ボタン捕捉（`volumeKeyBridge.setCaptureEnabled(true)`）は **`volumeKeyPagingMode !== "off"` かつ ページ閲覧可能（エラーなし・`totalPages > 0`）かつ `!isShaderSheetOpen` かつ フォアグラウンド表示中** のみ有効とし、それ以外（設定シート展開中・読込エラー・バックグラウンド・`SCR-03` 退場時）は即座に `setCaptureEnabled(false)` へ戻して OS 標準の音量調節に復帰させる。なお Bluetooth リモコン／外部キーボード向けカスタムキーバインド拡張は `v1.1+` バックログへ分離し、本版では既存 `ArrowLeft` / `ArrowRight` / `Escape` のみ維持する。

---

## 3. オーバーレイ HUD ＆ 「表示・画質設定」ボトムシート構成

1. **初期表示状態**:
   - リーダーオープン直後は **HUD 非表示（`isHudOpen = false`）・表示・画質設定シート非表示（`isShaderSheetOpen = false`）** の完全フルスクリーン没入表示から開始する。
2. **上部バー（`data-testid="reader-hud-top"`）**:
   - 左側: **「戻る」ボタン**（`data-testid="reader-back-button"`, `TR-07` / `TR-08` 実行）
   - 中央/タイトル: 開いている巻の表示タイトル（`fileName` Prop で受け渡す 1 行省略表示：ローカル一時 ZIP 時は `session.fileName`、Google Drive 巻時は **`"${series.title} ${volume.volumeLabel}"`**［`series` 未取得時は `volume.rawFileName` フォールバック］）
   - 右側: 一時見開き ON 中のみ控えめな **`一時見開き中` バッジ**（`data-testid="reader-temp-spread-badge"`）＋ **「表示・画質」ボタン**（`data-testid="reader-shader-button"`, `data-shader-modified={String(isDisplayOrShaderModified)}`）。押下時は `isHudOpen = false` とした上で `isShaderSheetOpen = true` にして `ReaderShaderSheet` を開く（画質補正変更・`splitSpreadPages` ON・`autoCrop` ON・作品別プリセット適用時のいずれかでインディゴ強調スタイルを表示）。
3. **下部バー（`data-testid="reader-hud-bottom"`）の 3段構成（1280px / 375px 両対応）**:
   - **上段（シークバー行：`data-testid="reader-hud-seek-row"`）**:
     - ページシークバー（`<input type="range" data-testid="reader-seekbar" />`）を配置し、`min={0}`, `max={Math.max(0, totalPages - 1)}`, `step={1}`, `dir={readingDirection === "rtl" ? "rtl" : "ltr"}`, `data-reading-direction={readingDirection}`, `disabled={totalPages <= 1}` とする（`rtl` では右端が 1P・左端が最終 P、`ltr` では左端が 1P・右端が最終 P となる）。
     - **ドラッグプレビュー＆要素外リリース対応の確定時 Epoch 更新**: `onPointerDown` 開始後はローカルの `seekPreviewIndex` のみを `onChange` で更新し、中段の `reader-page-indicator` を `${seekPreviewIndex + 1} / ${totalPages}`（`data-seek-preview="true"`）のプレビュー表示へ切り替え、**ドラッグ中は Worker RPC を発火しない**。ドラッグ中に指が `<input>` 矩形外へ外れて離された場合も取りこぼさないよう、ドラッグ開始中は要素イベントに加えて **`window` の `pointerup`（確定）および `pointercancel`（キャンセル）** でも完結させ、確定時（目標ページが `currentPageIndex` と異なる場合）および非ドラッグ時の `onChange`（キーボード操作等）でのみ `onCommitSeek(targetIndex)` を 1 回発火する。`pointercancel` 発生時、ドラッグ途中の `isOpen === false` 閉鎖時、およびアンマウント時はジャンプを発火せずプレビュー状態を解除する。
   - **中段（ページナビゲーション行：`data-testid="reader-hud-nav-row"`）**:
     - `rtl` 時: 左に「`← 次へ`」（`data-testid="reader-next-button"`）、中央にページインジケータ（`data-testid="reader-page-indicator"`）、右に「`前へ →`」（`data-testid="reader-prev-button"`）。
     - `ltr` 時: 左に「`← 前へ`」（`data-testid="reader-prev-button"`）、中央にページインジケータ（`data-testid="reader-page-indicator"`）、右に「`次へ →`」（`data-testid="reader-next-button"`）。
     - ページインジケータ表記: シークプレビュー中でない通常時は、単枚表示で 1 始まり `N / Total`（例: `1 / 24`）、半裁表示で `${N} (1/2) / ${Total}` または `${N} (2/2) / ${Total}`（例: `5 (1/2) / 120`）、2ページ見開きで昇順ハイフン区切り `N1-N2 / Total`（例: `2-3 / 24`）、`totalPages === 0` 時は `0 / 0`。
     - `disabled` 境界: 先頭ページかつ半裁後半でない（`currentPageIndex <= 0 && !isAtSplitSecondHalf`）ときは「前へ」を `disabled`、表示中の最大ページが最終ページかつ半裁前半でない（`maxDisplayedPageIndex >= totalPages - 1 && !isAtSplitFirstHalf`）ときは「次へ」を `disabled` とする。
   - **下段（表示・綴じ方向コントロール行：`data-testid="reader-hud-controls-row"` / 3 ボタン維持）**:
     - 375px 幅でも窮屈にならないよう **既存の 3 ボタンを維持** し、詳細設定（半裁・オートクロップ・保存）は右上「表示・画質」ボトムシートへ集約する：
       - **表示モード循環ボタン**（`data-testid="reader-spread-mode-button"`, `data-spread-mode`, `data-effective-spread-mode`）: クリックごとに `auto → spread → single → auto` を循環し、`自動(見開き)` / `自動(単頁)` / `見開き` / `単ページ` を表示する。
       - **1ページずらしトグル**（`data-testid="reader-offset-toggle-button"`, `aria-pressed={spreadPageOffset === 1}`）: `spreadPageOffset` を `0 ↔ 1` で切り替える。**`totalPages <= 1` または（`effectiveSpreadMode === "single" && !isTempSpreadActive`）のときは `disabled`**（単ページ時の一時見開き中のみ操作可）とする。
       - **右/左開き切替ボタン**（`data-testid="reader-direction-button"`, `data-reading-direction={readingDirection}`）: `rtl`（`右開き`）と `ltr`（`左開き`）をトグルする。
4. **表示・画質・操作設定ボトムシート（`ReaderShaderSheet`: `data-testid="reader-shader-sheet"` / `v0.6` `#266` 拡張・`#268` 操作設定統合）**:
   - 背面の WebGL2 紙面の色味・トリミング・レイアウト変化をリアルタイム比較できるよう、透明クリックキャッチバックドロップ（`data-testid="reader-shader-backdrop"`）と下部シートパネル（`role="dialog"`, `aria-modal="true"`, `aria-label="表示・画質設定"`）で構成する。表示・画質 5 項目の変更は現在セッションへの即時反映とし、**`series.updatedAt` や `syncMeta` の 5 要素既定設定は保存ボタン押下まで汚染しない**。一方、端末共通の操作設定ブロック（タップ領域プリセット・Android 音量ボタン）の切替のみ即座に `saveInputSettings(...)` で端末固有 `input` ブロックを部分保存する。
   - **ヘッダー**: タイトル「表示・画質設定」、適用元バッジ（`data-testid="reader-settings-source-badge"`：`作品別設定`［`series`］ / `全体既定`［`default`］ / `初期値`［`system`］）、および **「閉じる」ボタン**（`data-testid="shader-sheet-close-button"`, `disabled={isSavingSettings}`）。
   - **表示設定コントロール（4 項目）**:
     - **綴じ方向**（`data-testid="reader-sheet-direction-rtl"` / `data-testid="reader-sheet-direction-ltr"`）
     - **見開きモード**（`data-testid="reader-sheet-spread-auto"` / `data-testid="reader-sheet-spread-spread"` / `data-testid="reader-sheet-spread-single"`）
     - **見開きスキャン単ページ分割（半裁）トグル**（`data-testid="reader-sheet-split-spread-toggle"`, `aria-pressed={splitSpreadPages}`）
     - **余白自動トリミング（オートクロップ）トグル**（`data-testid="reader-sheet-auto-crop-toggle"`, `aria-pressed={autoCrop}`）
   - **画質補正 4 スライダー**（すべて数値昇順の `dir="ltr"`、小数第2位の現在値ラベル付き）：
     - 画質補正ブロックのヘッダー行左側に「画質補正」ラベル、右側に **「画質を初期値に戻す」ボタン**（`data-testid="shader-reset-button"`, `disabled={isSavingSettings}`）を配置し、押下時は現在セッションの **画質 4 スライダーのみ** を `DEFAULT_SHADER_CORRECTION_PARAMS` へ戻す（表示 4 項目［`readingDirection`, `spreadMode`, `splitSpreadPages`, `autoCrop`］・拡大率 `zoom`・`series.readerPresetJson`・端末共通 `input` 設定は保持する）。
     - `data-testid="shader-sharpness-slider"`（`0.00 〜 1.00`, step `0.05`）
     - `data-testid="shader-white-point-slider"`（`0.80 〜 1.00`, step `0.01`）
     - `data-testid="shader-black-point-slider"`（`0.00 〜 0.25`, step `0.01`）
     - `data-testid="shader-gamma-slider"`（`0.60 〜 1.60`, step `0.05`）
   - **操作設定（端末共通・即時部分保存 / `#268`）**：
     - **タップ領域プリセット 4 択**：`標準`（`data-testid="reader-sheet-tap-preset-standard"`）／`右手片手`（`reader-sheet-tap-preset-right-handed"`）／`左手片手`（`reader-sheet-tap-preset-left-handed"`）／`カスタム`（`reader-sheet-tap-preset-custom"`）。直下に読取専用の **`ReaderTapZoneDiagram`（`interactive={false}`）** を埋め込み、現在プリセット／`customTapGrid` と `readingDirection` に連動した 3×3 配置を可視化する（9 セル個別編集は `SCR-04` で実施）。
     - **Android 音量ボタン 3 択**：`OFF`（`data-testid="reader-sheet-volume-key-off"`）／`標準（-次/+前）`（`reader-sheet-volume-key-standard"`）／`反転（+次/-前）`（`reader-sheet-volume-key-inverted"`）。
     - 上記 2 項目の切替時はセッションへ即時反映すると同時に **`ReaderSettingsRepository.saveInputSettings(...)` により `syncMeta['defaultReaderSettingsJson']` `v3` の `input` ブロックのみを部分更新**する（保存済みの 5 要素既定設定は維持し、未保存の表示/画質調整で全体既定を上書きせず、`series.readerPresetJson`・`series.updatedAt`・`settingsSource` にも影響させない。結果・エラー表示は `data-testid="reader-input-save-status"` へ出力）。
   - **保存・解除アクション ＆ 優先度 1 保護**：
     - 永続保存・解除実行中（`isSavingSettings === true`）は、シート内の全入力・ボタン（「画質を初期値に戻す」含む）および戻る操作・バックドロップ/`Escape`/ハードウェア戻る閉鎖をブロック（優先度 1）する。
     - **Drive 巻（`seriesId !== null`）時**：
       - **「この作品に保存」**（`data-testid="reader-save-series-preset-button"`）：現在セッションの 5 要素設定を `SeriesRepository.setReaderPreset(seriesId, currentSettings)` で保存し（`series.updatedAt` 更新）、`settingsSource = "series"`・`hasSeriesPreset = true` へ更新する。
       - **`hasSeriesPreset === true` 時のみ「作品設定を解除」**（`data-testid="reader-clear-series-preset-button"`）：`SeriesRepository.setReaderPreset(seriesId, null)`（`series.updatedAt` 更新）を実行し、同時に `ReaderSettingsRepository.getDefaultSettings()` へ現在セッションの 5 要素設定を即時復帰させる（`hasSeriesPreset = false`）。
     - **共通アクション**：
       - **「全体既定に保存」**（`data-testid="shader-save-default-button"`）：現在の 5 要素設定を `ReaderSettingsRepository.saveDefaultSettings(...)` で `syncMeta['defaultReaderSettingsJson']`（`v3` の 5 要素のみ更新・`input` 維持）へ永続化し、結果メッセージ（`data-testid="shader-save-status"`）を表示する。下部アクションバーからはリセットボタンを撤去し、保存／解除アクションのみを配置する。
5. **システムバー非重複・セーフエリア＆タッチ応答保護**:
   - 上部バーは `paddingTop: "calc(0.75rem + env(safe-area-inset-top, 0px))"`、下部バーおよび `ReaderShaderSheet` は `paddingBottom` に `env(safe-area-inset-bottom, 0px)` を加算設定し、全ボタン・スライダーに `touch-manipulation` を付与する。

---

## 4. ローディング状態・異常系エラーハンドリング

### 4.1 アーカイブ全体・環境・Drive 巻事前検証エラー（閲覧不能時）

アーカイブオープン時、`/read/volume/:volumeId` の事前検証時、または WebGL2 初期化・コンテキスト復帰時に以下のエラーが発生した場合、`isHudOpen = false` および `isShaderSheetOpen = false` へリセットし（エラー画面上で優先度 2 戻る制御が誤吸収しないよう保証）、`diagnosticLogger.error("reader", ...)` に記録した上で、全画面エラーパネル（`data-testid="reader-error-view"`）と戻りボタン（`data-testid="reader-error-back-button"`, `backLabel`: `TR-07` 戻り先時は `"シリーズ詳細へ戻る"`、それ以外は `"ホームへ戻る"`）を表示する。

- `VOLUME_NOT_FOUND`: 「指定された巻データが見つかりませんでした」
- `VOLUME_UNAVAILABLE`: 「この巻はゴミ箱に移動されたか、同期対象外のフォルダにあります」
- `AUTH_REQUIRED`: 「Google アカウントにログインしていないため開けませんでした。設定画面から連携してください」
- `CORRUPT_ZIP`: 「ZIP ファイルが破損しているため開けませんでした」
- `EMPTY_ARCHIVE`: 「表示できる画像ファイル（JPEG / PNG / WebP / AVIF）が見つかりませんでした」
- `ENCRYPTED_ZIP`: 「パスワード保護（暗号化）された ZIP ファイルには対応していません」
- `UNSUPPORTED_COMPRESSION`: 「未対応の圧縮方式が含まれているため開けませんでした」
- `READ_ERROR`: 「ファイルの読み込みに失敗しました（アクセス権限またはストレージ状態を確認してください）」
- `WEBGL_UNSUPPORTED` / `WEBGL_INIT_FAILED`: 「WebGL2 描画の初期化に失敗しました」

### 4.2 個別ページデコード・読込エラー（閲覧継続可能・見開き片側エラー対応）

特定ページ `k` が `DecodedPageFrame`（`status: "error"`, `errorCode: ZipErrorCode` 全種許容）で失敗した場合（ただし `fromIndexCache: true` セッションにおける初回 `CORRUPT_ZIP` / `DECODE_FAILED` 検知時は §1.3 の自己修復フォールバックを優先し、修復不能時・再発時・非キャッシュセッション時に本節の表示を行う）：

- `diagnosticLogger.error("reader", ...)` へ `errorCode` とともに Worker 由来の生エラー詳細 `frame.message` を記録し、`L1PageCache` へ `error` 状態を格納する。
- `ReaderErrorView`（`mode="page"`）へ渡す表示文言 `message` は `readerErrors.ts` の `getReaderErrorMessage(frame.errorCode)` で解決し（例: `DECODE_FAILED` は「`ページの画像デコードに失敗しました`」）、Worker 生 `frame.message` は画面には露出せず診断ログ詳細にのみ記録する。`ReaderErrorView` は全 `slotPosition`（`"center" | "left" | "right"`、デフォルト `"center"`）において `data-slot-position={slotPosition}` を出力する。
- **単ページ時、または見開き 2 ページとも失敗時**: 画面中央（`slotPosition="center"`, `pageNumber` 省略）にページエラーカード（`data-testid="reader-page-error"`, `data-slot-position="center"`）を 1 枚表示する。見開き両側失敗時は **基準ページ（`currentPageIndex` 側、該当なし時は先頭エラー枠）の `errorCode` を代表** として採用し、対応する `getReaderErrorMessage(errorCode)` を表示する。
- **見開きで片側のみ失敗し相方が `status: "ready"` 時**: 正常ページは WebGL2 で対応スロット（`left` / `right`）にそのまま描画し、失敗した側の半面（`slotPosition: "left" | "right"`, `w-1/2`, `data-slot-position="left" | "right"`）のみに該当 1 始まり `pageNumber` 付きのページエラーカードを重ねて表示する。いずれの場合も **前後ページへの移動・スワイプ・HUD・戻る操作はそのまま継続可能** とする。

### 4.3 ローディング表示

- アーカイブ解析中、または現在表示対象スロットのフレームが L1 に揃うまでの間は、控えめなローディングインジケータ（`data-testid="reader-loading"`）を表示し、描画対象確定とともに非表示にする。

---

## 5. コンポーネント構成と親子分離（1対1 Story / UT 対象）

| モジュール / コンポーネント | ファイルパス                                                                                                                                 | 責務（テスト分離方針）                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| :-------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `tapZone`                   | `src/shared/reader/types.ts`<br>`src/shared/reader/tapZone.ts`                                                                               | 3×3（`30/40/30%`）タップ領域 4 プリセット（`standard` / `right-handed` / `left-handed` / `custom`）・9 セル配列正規化・`toggle-hud` 最低 1 セル強制クランプ/変更拒否ガード・正規化座標ヒット判定・ラベル整形純関数群（純粋型定義は `types.ts`、定数・純関数は `tapZone.ts` に分離、1 対 1 UT 対象）                                                                                                                                                                                                                                                                          |
| `readerSettings`            | `src/shared/reader/readerSettings.ts`                                                                                                        | 5項目プリセット（`readingDirection`, `spreadMode`, `splitSpreadPages`, `autoCrop`, `shader`）と端末共通操作設定（`ReaderInputSettings`）を含む `v3`/`v2`/`v1` 互換 JSON パース・正規化（`normalizeDefaultReaderSettingsBundle`）・3段優先解決（`series.readerPresetJson > defaultReaderSettingsJson > システム初期値`）・ローカル一時 ZIP フォールバック純関数群                                                                                                                                                                                                             |
| `ReaderTapZoneDiagram`      | `src/shared/reader/ReaderTapZoneDiagram.tsx`                                                                                                 | 3×3 タップ領域（`30/40/30%`・`standard`/`right-handed`/`left-handed`/`custom`）可視化および `interactive` 指定時のセル循環切替・`toggle-hud` 最低 1 セルガード通知（Pure Presentational）                                                                                                                                                                                                                                                                                                                                                                                    |
| `VolumeKeyBridge`           | `src/bridges/volume-key/types.ts`<br>`src/bridges/volume-key/capacitorVolumeKeyBridge.ts`<br>`src/bridges/volume-key/mockVolumeKeyBridge.ts` | Android ハードウェア音量ボタン捕捉（`setCaptureEnabled(enabled)`）・イベント購読（`addListener`）・テスト用発火 API（`MockVolumeKeyBridge.emitVolumeKey`）アダプタ層                                                                                                                                                                                                                                                                                                                                                                                                         |
| `spreadLayout`              | `src/features/reader/spreadLayout.ts`                                                                                                        | `effectiveSpreadMode` 判定、見開きスロット計算、`splitSpreadPages` 半裁判定（`width/height >= 1.2`・`rtl`/`ltr` 読み順・`half` 進行/戻る/完了判定）、一時見開き（`isTempSpreadActive`：強制見開き/半裁解除）・隣接フィルムストリップスロット解決（`computeAdjacentViewportSlots`）・L1 5頁窓・先読み対象算出、`rtl`/`ltr` 入力判定純関数群                                                                                                                                                                                                                                   |
| `readerGesture`             | `src/features/reader/readerGesture.ts`                                                                                                       | 指追従スライド確定/復帰/ラバーバンド計算、残距離アニメーション時間・`easeOutCubic` 補間、ダブルタップ 300ms/36px 判定、ピンチ `< 1.05` 吸着、`Ctrl + Wheel` ズーム計算等の純関数群（1 対 1 UT 対象）                                                                                                                                                                                                                                                                                                                                                                         |
| `readerErrors`              | `src/features/reader/readerErrors.ts`                                                                                                        | `ReaderFatalErrorCode`（`ZipErrorCode` / `WebGLFatalErrorCode` / Drive 巻検証エラー 3 種）から日本語メッセージへのマッピング（`getReaderErrorMessage`）および構造化エラー抽出（`extractReaderError`）                                                                                                                                                                                                                                                                                                                                                                        |
| `localReaderSessionStore`   | `src/features/reader/localReaderSessionStore.ts`                                                                                             | 選択されたローカル `File` と遷移元パスを保持する Zustand セッションストア（`openLocalFile` / `clearSession`）                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `ReaderPage`                | `src/features/reader/ReaderPage.tsx`                                                                                                         | `/read/local`・`/read/volume/:volumeId` 統合、事前検証、0RTT 目次・`readingProgress`（物理ページ/見開き・半裁対応）＆`series.lastReadAt` レジューム/保存、3段プリセット＆端末共通 `ReaderInputSettings` 解決（Ref 上書き保護）、セッション設定反映＆作品/全体既定・`saveInputSettings` 保存、3×3 カスタムタップ領域（拡大時全域 HUD 限定）・一時見開き・`autoCrop` 制御、Android 音量ボタン捕捉＆条件ガード制御、統一 Pointer ジェスチャー状態機械・60fps 命令的カメラ制御・自動リセット・優先度1/2/2.5/3戻る制御（`TR-07`/`TR-08`/`TR-10`）、Fast-Path / `L1PageCache` 制御 |
| `ReaderCanvas`              | `src/webgl/ReaderCanvas.tsx`                                                                                                                 | 生 WebGL2 2スロット・1パス画質補正・`autoCrop` UV サブ矩形＆USM クランプ・カメラ拡大パン＆フィルムストリップ対応キャンバス、`ResizeObserver`、非同期 `MAX_TEXTURE_SIZE` 再描画、コンテキストロスト復帰（`webgl2-renderer.md`）                                                                                                                                                                                                                                                                                                                                               |
| `ReaderZoomResetPill`       | `src/features/reader/ReaderZoomResetPill.tsx`                                                                                                | `zoom > 1.0` 時のみ上部中央に表示する控えめな倍率リセットピル（`data-testid="reader-zoom-reset-pill"`、HUD 開閉追従オフセット、ワンタップ `1.0x` 等倍復帰、背面ポインター伝播遮断）                                                                                                                                                                                                                                                                                                                                                                                          |
| `ReaderHudOverlay`          | `src/features/reader/ReaderHudOverlay.tsx`                                                                                                   | 上部バー（戻る・表示タイトル・表示・画質設定）＆下部 3 段バー（`rtl`/`ltr` 連動シークバー・ドラッグプレビュー・次前ナビ（半裁 `(1/2)/(2/2)` インジケータ）・表示モード・1ページずらし・右/左開き、下部ボタン3個維持）                                                                                                                                                                                                                                                                                                                                                        |
| `ReaderShaderSheet`         | `src/features/reader/ReaderShaderSheet.tsx`                                                                                                  | 「表示・画質設定」ボトムシート（開方向・表示モード・見開きスキャン分割・オートクロップ・画質4スライダー＆ヘッダー配置「画質を初期値に戻す」［画質4スライダー専用］、「この作品に保存」／「作品設定を解除」／「全体既定に保存」、端末共通操作設定［タップ領域プリセット 4 択・読取専用 3×3 `ReaderTapZoneDiagram`・Android 音量ボタン 3 択］即時部分保存 `saveInputSettings`、保存中フィードバック＆ロック、透明クリックキャッチバックドロップ）                                                                                                                              |
| `ReaderErrorView`           | `src/features/reader/ReaderErrorView.tsx`                                                                                                    | アーカイブ全体エラーパネル（戻り先対応 `backLabel` 付き）およびスロット位置対応（`center` / `left` / `right`）個別ページデコードエラー表示                                                                                                                                                                                                                                                                                                                                                                                                                                   |

- `ReaderPage` の単体テストでは `ReaderCanvas`, `ReaderZoomResetPill`, `ReaderHudOverlay`, `ReaderShaderSheet`, `ReaderErrorView` を `vi.spyOn(...).mockImplementation(() => null)` で完全分離する。
- `ReaderShaderSheet` の単体テストでは `ReaderTapZoneDiagram` を `vi.spyOn(...).mockImplementation(() => null)` で完全分離する。

---

## 6. 受け入れ条件（`AC-RD-xx`）

|   AC ID    | 受け入れ条件                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| :--------: | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `AC-RD-01` | `/read/local` でメモリ上の `File` セッションが不在の場合、エラー停止せず即時 `/` へフォールバックする（`TR-10`）。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `AC-RD-02` | オープン直後は HUD 非表示のフルスクリーンで開始し、中央 40% タップで上下 HUD を開閉できる。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `AC-RD-03` | `ReadingDirection` に応じて、右開き（`rtl`：左 30% タップ／左→右スワイプ／`ArrowLeft`＝次）と左開き（`ltr`：右 30% タップ／右→左スワイプ／`ArrowRight`＝次）が完全反転して動作する。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| `AC-RD-04` | 下部 HUD 中段にページ表記（`1 / 24` または `2-3 / 24`）と開き方向対応「次へ」「前へ」ボタンが表示され、先頭・最終表示ページ/見開きで適切に `disabled` になる。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `AC-RD-05` | ページ遷移ごとに閲覧優先順の `prefetchIndices`（`+1..+20`, `-1..-2`）および L1 近傍バッチ要求を 1 `epoch` 単位で連携し、連続めくり時の古い `requestEpoch` 進行中 I/O 中断および遅延到着 `ImageBitmap` の即時 `close()` が行われる。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `AC-RD-06` | 破損・空・暗号化・未対応圧縮・読込失敗（`READ_ERROR`）・WebGL2 失敗時は診断ログ記録の上で理由別エラー画面と戻り導線を表示する。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| `AC-RD-07` | 個別ページのみのデコード失敗時は当該ページのみエラー表示とし、前後ページへの移動を阻害しない。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `AC-RD-08` | ボトムシート非表示かつ等倍（`zoom === 1.0`）時の戻るボタン・`Escape` キー・Android ハードウェア戻るボタン（および拡大中 HUD「戻る」ボタン）で進捗フラッシュ・Worker 停止・L1 `bitmap.close()`・WebGL 破棄・セッションクリアを実行し、遷移元画面（`TR-07` または `TR-08`）へ戻る。                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `AC-RD-09` | 対象 TSX/TS ファイルすべてが 1 対 1 Story/UT・親子分離・C0/C1/Functions/Lines 100%・1280px/375px VRT を PASS する。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `AC-RD-10` | `SpreadMode`（`"auto" \| "single" \| "spread"`）が画面向きに追従し、表紙 0P（`offset === 0`）および自身/隣接横長画像（`width > height`）を自動単独中央表示した上で、後続ページから自動再ペアリング・`1ページずらし` 1頁シフトが機能する。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `AC-RD-11` | 下部 HUD 下段に表示モード循環・1ページずらし（単ページ時 `disabled`）・右/左開き切替を備え、375px 縦幅・1280px 横幅ともに崩れず操作できる。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `AC-RD-12` | 見開き時の Fast-Path（`[N, N+1]`）・L1 5 枚保護窓が連携し、片側ページエラー時は正常側スロットをそのまま WebGL2 描画したまま失敗側半面のみにエラーを表示する。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `AC-RD-13` | 上部 HUD から開閉する画質補正ボトムシートで 4 スライダーのリアルタイム反映・「画質を初期値に戻す」（画質 4 スライダー専用リセット）・`syncMeta['defaultReaderSettingsJson']` デフォルト保存が機能し、シート表示中の Android 戻る・`Escape`・背景タップはシートのみを閉じる。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `AC-RD-14` | 下部 HUD のシークバーが `rtl`（右端 1P）／`ltr`（左端 1P）に視覚連動し、ドラッグ中は Worker 通信を行わずページ番号プレビューのみを表示し、確定時に新 `requestEpoch` で指定ページへジャンプする。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `AC-RD-15` | ページ遷移・ずらし変更・終了遷移・`popstate`・`pagehide`・`visibilitychange(hidden)` 時に `readingProgress`（`reading` / `completed`・`spreadPageOffset`）を保存し、同一アーカイブ再オープン時に保存位置から自動レジュームする。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| `AC-RD-16` | `/read/volume/:volumeId` にて `gdrive:${driveFileId}:${md5Checksum ?? fileSize}`（`zipIndexCache` 0 RTT ＆自己修復対応）および `GoogleDriveRangeReader` を用いて Google Drive 巻をストリーミング閲覧でき、上部 HUD に「`作品名 巻ラベル`」が表示される。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `AC-RD-17` | `/read/volume/:volumeId` での進捗保存時に `vol:${volumeId}`（`volumeId` 設定）へ永続化されるとともに、`SeriesRepository.updateLastReadAt(seriesId, now)` が `series.updatedAt` を汚染せず連動更新される。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `AC-RD-18` | `TR-02b`（`bookshelf` 起点）からは `TR-08`（`/`）、`TR-04`（`series-detail` 起点）からは `TR-07`（`/series/:seriesId`）へ終了遷移し、直接 URL アクセス等で起点不在時は実在巻なら `/series/:seriesId`・未存在巻なら `/` へ安全にフォールバックする。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `AC-RD-19` | `/read/volume/:volumeId` で未存在 `volumeId`（`VOLUME_NOT_FOUND`）・ゴミ箱または無効ルート配下（`VOLUME_UNAVAILABLE`）・Google 未連携（`AUTH_REQUIRED`）を検知した場合は Worker を起動せず理由別エラー画面と戻りボタンを表示する。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `AC-RD-20` | `SCR-03`（`/read/local` および `/read/volume/:volumeId`）への進入瞬間（直接 URL・`popstate` 含む）に `coverExtractionScheduler.pause("reader")`・`metadataRequestController.pause("reader")`・`metadataEnrichmentScheduler.pause("reader")` が `openArchive` より前に同期実行されて表紙・書誌通信を即時遮断し、退場時（`TR-07` / `TR-08` / `TR-10`）に各 `resume("reader")` で再開する（`src/App.test.tsx` `AC-MD-14` 参照。また表紙抽出完了済みの Drive 巻は初回閲覧時から `fromIndexCache: true` 0 RTT オープンとなる）。                                                                                                                                                                                                                                     |
| `AC-RD-21` | シークレット館表示 OFF 時にシークレット館所属巻の `/read/volume/:volumeId` へ直接アクセスされた場合は Worker を起動せず `VOLUME_UNAVAILABLE`（戻り先 `/` 固定）を表示し、シークレット巻閲覧中にバックグラウンド遷移等で自動 OFF となった場合は進捗フラッシュ保存＋L1 `ImageBitmap.close()`・WebGL2 全解放の上で即時 `/` へ `replace` 退避し、診断ログへシークレット作品タイトル／ファイル名を露出しない（`#227`）。                                                                                                                                                                                                                                                                                                                                             |
| `AC-RD-22` | `splitSpreadPages: true` かつ `effectiveSpreadMode === "single"`（`!isTempSpreadActive`）のとき、横長画像（`width / height >= 1.2`）が物理 `totalPages` / `currentPageIndex` を維持したまま `rtl`（右 `1/2` → 左 `2/2`）／`ltr`（左 `1/2` → 右 `2/2`）の順に半裁表示され、`N (1/2) / total` → `N (2/2) / total` インジケータ、前ページ操作での `2/2` 着地、レジューム復帰時の `1/2` 着地、および最終物理ページ `2/2`（または全幅一時見開き）到達時のみ読了（`completed = true`・次操作無効）となる（`#266`）。                                                                                                                                                                                                                                                  |
| `AC-RD-23` | 2 次元固定タップ領域（左 30%=次(`rtl`)/前(`ltr`)・右 30%=前(`rtl`)/次(`ltr`)・中央上中 70%=`toggle-hud`・中央下 30%=`effectiveSpreadMode === "single"` 時 `toggle-temp-spread`／見開き時は `toggle-hud`）が動作し、ワンタップ一時見開き中は単ページなら先頭表紙 `N=0` を含めて強制 2 ページ見開き `[N, N+1]`（`1ページずらし` 有効）、半裁対象ページなら半裁解除全幅 `N` を表示し、再タップで元の単ページ/半裁状態へ戻る一方、次前ページ移動・シーク・実効表示モード切替で自動解除される（`[N, N+1]` 次へ=`N+2`、全幅 `[N]` 次へ=`N+1` `1/2`、`#266`。`#268` 以降の既定 `standard` プリセットでも同一配置を維持し、プリセット・カスタム拡張は `AC-RD-30` で担保する）。                                                                                         |
| `AC-RD-24` | `autoCrop` の ON/OFF 切替時に `DecodeWorkerCore` による再デコードおよび `WebGLRendererCore` へのテクスチャ再アップロードを一切発生させず、デコード時に生成された `cropMetrics`（外周 `outer`・2 ページ見開き中央ノド `darkOnly`・半裁分割後の各半面 `leftHalfOuter`/`rightHalfOuter`）を用いた UV サブ矩形・有効アスペクト比・USM UV クランプへ即時切り替わる（`#266`）。                                                                                                                                                                                                                                                                                                                                                                                       |
| `AC-RD-25` | 入室時に 3 段優先解決（`series.readerPresetJson > defaultReaderSettingsJson > システム初期値`、ローカル一時 ZIP は作品プリセット非適用）で 5 項目設定が復元され、「表示・画質設定」シート（`ReaderShaderSheet`）でのセッション変更は `series.updatedAt` を更新せず即時反映されるとともに、「この作品に保存」「作品設定を解除」「全体既定に保存」「画質を初期値に戻す」（画質 4 スライダーのみ初期化し表示 4 項目・拡大率 `zoom`・端末共通操作設定を維持）・保存中戻るロック（優先度 1）・`rtl`/`ltr` 同期 `ReaderTapZoneDiagram` が仕様通り動作する（`#266`）。                                                                                                                                                                                                 |
| `AC-RD-26` | 等倍時の 1 本指左右ドラッグ中、`rtl` `[次 \| 現 \| 前]`／`ltr` `[前 \| 現 \| 次]` のフィルムストリップと黒ガター（`min(24px, round(W * 0.02))`）が単ページ・見開き（`spreadHistory` 非破壊参照）・1ページずらし・半裁（`1/2 ↔ 2/2`・前後物理頁）・一時見開き自動解除後スロットに完全整合して指へ 1:1 追従し、画面幅 `>= 22%` または同方向フリック（`>= 0.45 px/ms` かつ `>= 24px`）で次/前ページへスナップ確定、未満/逆戻しで元位置へ復帰、先頭/最終端方向は減衰ラバーバンド（最大約 9%）後に復帰する（`#267`）。                                                                                                                                                                                                                                               |
| `AC-RD-27` | タップめくり・HUD「次へ／前へ」ボタン・キーボード（`ArrowLeft`/`ArrowRight`）・Android 音量ボタン（`#268` の `standard` / `inverted`）の次/前ページ移動に固定速度（約 190ms `easeOutCubic`）のスライドアニメーションが適用され、アニメーション途中の連続入力時は進行中ステップを即時確定して次ステップへ遷移し、`prefers-reduced-motion: reduce` 時は 0ms 即時収束、シークバー確定ジャンプ（`onCommitSeek`）のみ 0ms 即時切替となる（`#267`）。                                                                                                                                                                                                                                                                                                                 |
| `AC-RD-28` | 等倍・拡大中ともに画面全域（左右めくり領域含む）でダブルタップ（300ms/36px 調停、`1.0x ↔ 2.0x` 焦点拡大／一発 `1.0x` 復帰）、2 本指ピンチ（中点焦点 `1.0x〜4.0x`、終了時 `< 1.05` 自動 `1.0x` 吸着）、および Web/PC `Ctrl + Wheel`（カーソル位置基準 `1.0x〜4.0x` ズーム）が動作し、シングルタップは `300ms` 待機後に確定する（`#267`）。                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `AC-RD-29` | 拡大中（`zoom > 1.0`）は 1 本指ドラッグが現在表示コンテンツ外接矩形端クランプ付きパン移動専用（端到達後もめくり非発火）となり、全域シングルタップは `toggle-hud` のみに限定され、上部中央に倍率リセットピル（`ReaderZoomResetPill`、HUD 表示時オフセット・ワンタップ `1.0x` 復帰）が表示され、スライド/ピンチ/ダブルタップ/パン/`Ctrl+Wheel` 開始時に表示中 HUD を自動非表示、HUD/キー/シーク/音量ボタンによるページ移動およびレイアウト/向き/リサイズ時に自動 `1.0x` リセット（画質 4 スライダー変更／画質初期値リセット・操作設定変更時は維持）、`Escape`/Android 戻るは優先度 2.5 で `1.0x` 復帰を優先する（`#267`）。                                                                                                                                       |
| `AC-RD-30` | `SCR-03` で端末共通 3×3（`30/40/30%`）タップ領域プリセット（`standard`［`rtl`/`ltr` 連動］・`right-handed`・`left-handed`・`custom`）と個別セルアクション（`next` / `prev` / `toggle-hud` / `toggle-temp-spread`［見開き時は `toggle-hud` フォールバック］ / `none`［無操作］）に従ってタップ判定（拡大中 `zoom > 1.0` は設定非依存で全域 `toggle-hud` 維持）が動作し、`ReaderShaderSheet` 上でのプリセット切替時は `saveInputSettings` により端末共通 `input` ブロックのみが部分更新され未保存のセッション表示・画質設定や `series.readerPresetJson` / `series.updatedAt` / `settingsSource` を汚染しない（`#268`）。                                                                                                                                          |
| `AC-RD-31` | `volumeKeyPagingMode`（`off` / `standard`［音量-＝次 / 音量+＝前］ / `inverted`［音量+＝次 / 音量-＝前］、`readingDirection` 非依存）を `ReaderShaderSheet` または `SCR-04` 設定から切り替えられ、`SCR-03` で閲覧可能・シート非表示・フォアグラウンド表示中のみ `volumeKeyBridge.setCaptureEnabled(true)` が有効化されて `repeatCount === 0` の 1 押下ごとに 1 回のみ固定速度スライド移動（拡大中 `zoom > 1.0` 時は自動 `1.0x` 復帰）を行い、長押し連続発火・OS 音量 HUD 露出を抑止するとともに、シート展開・アーカイブエラー・バックグラウンド遷移・終了離脱時は即座に `setCaptureEnabled(false)` で OS 標準音量操作へ復帰する（Bluetooth リモコン／外部キーボード拡張は `v1.1+` バックログ対象外：既存 `ArrowLeft`/`ArrowRight`/`Escape` のみ維持、`#268`）。 |
