---
type: spec-feature
title: "ストレージ連携・設定画面仕様書（SCR-04: Settings）"
description: "SCR-04（/settings）のGoogleアカウント連携、マンガ保管ルートフォルダ管理（ルート別書誌連携ON/OFF・シークレット館・館メタ設定インライン編集対応）、手動Drive差分同期・強制フルスキャン実行UI、表紙WebP抽出キュー進捗・エラー再試行UI、公開書誌API設定・書誌自動補完進捗/再照会UI、リーダー既定設定＆3×3カスタムタップ領域・Android音量ボタンめくり設定、ストレージ保護・診断＆手動キャッシュクリアUI、クラウドバックアップ（drive.appdata 増分認可・手動/自動スナップショット・シークレット館除外切替）、診断ログ閲覧/コピー/クリア、およびTR-03/TR-09・戻る優先度1/2/4仕様の正本"
status: "Approved"
updated: "2026-12-20"
tags:
  [
    feature,
    settings,
    scr-04,
    oauth,
    google-drive,
    sync-roots,
    wing-theme,
    drive-sync,
    cover,
    webp,
    metadata,
    reader-settings,
    tap-zones,
    volume-key,
    storage-diagnostics,
    cloud-backup,
    diagnostics,
    back-button,
    ui,
  ]
related_specs:
  - docs/index.md
  - docs/specs/requirements.md
  - docs/specs/architecture.md
  - docs/specs/db-schema.md
  - docs/specs/screen-transitions.md
  - docs/specs/engine/cover-extraction.md
  - docs/specs/providers/google-drive.md
  - docs/specs/providers/cloud-backup.md
  - docs/specs/providers/metadata-api.md
  - docs/specs/features/bookshelf.md
  - docs/specs/features/series-detail.md
  - docs/specs/features/reader.md
  - docs/guidelines/testing.md
related_tests:
  - src/App.test.tsx
  - src/app/ServiceProvider.test.tsx
  - src/diagnostics/diagnosticLogger.test.ts
  - src/features/settings/AppInfoSection.test.tsx
  - src/features/settings/CoverExtractionSection.test.tsx
  - src/features/settings/DiagnosticsSection.test.tsx
  - src/features/settings/DriveFolderPickerModal.test.tsx
  - src/features/settings/DriveSyncExecutionSection.test.tsx
  - src/features/settings/DriveSyncRootsSection.test.tsx
  - src/features/settings/GoogleAccountSection.test.tsx
  - src/features/settings/MetadataProviderSection.test.tsx
  - src/features/settings/ReaderDefaultSettingsSection.test.tsx
  - src/features/settings/SettingsHeader.test.tsx
  - src/features/settings/SettingsPage.test.tsx
  - src/features/settings/StorageCacheClearModal.test.tsx
  - src/features/settings/StorageDiagnosticsSection.test.tsx
  - src/providers/gdrive/driveSyncEngine.test.ts
  - src/shared/bookshelf/secretIsolation.test.ts
  - src/shared/bookshelf/secretModeStore.test.ts
  - src/shared/bookshelf/wingTheme.test.ts
  - src/shared/reader/ReaderTapZoneDiagram.test.tsx
  - src/shared/reader/readerSettings.test.ts
  - src/shared/reader/tapZone.test.ts
  - src/shared/router/RouterProvider.test.tsx
  - src/shared/router/routeMatcher.test.ts
  - src/shared/sync/coverExtractionStateStore.test.ts
  - src/shared/sync/driveSyncStateStore.test.ts
  - src/shared/sync/metadataEnrichmentStateStore.test.ts
  - src/shared/ui/useModalFocusTrap.test.ts
  - src/storage/repositories/driveSyncRootsRepository.test.ts
  - src/storage/repositories/metadataSettingsRepository.test.ts
  - src/storage/repositories/readerSettingsRepository.test.ts
  - test/vrt/vrt.spec.ts
  - test/it/smoke.spec.ts
  - test/it/settings-oauth.spec.ts
  - test/it/drive-sync.spec.ts
  - test/it/bookshelf-drive-reader.spec.ts
  - test/it/cover-extraction.spec.ts
  - test/it/metadata-enrichment.spec.ts
  - test/it/bookshelf-search-sort.spec.ts
  - test/it/bookshelf-collections.spec.ts
  - test/it/library-entrance.spec.ts
  - test/it/library-kinetic-bookcase.spec.ts
  - test/it/secret-wing-isolation.spec.ts
  - test/it/reader-layout-autocrop-preset.spec.ts
  - test/it/reader-tap-volume-key.spec.ts
  - test/it/reader-tr06-bookmarks-undo.spec.ts
  - test/it/storage-protection-diagnostics.spec.ts
  - test/it/cloud-backup.spec.ts
---

# ストレージ連携・設定画面仕様書（`SCR-04`: Settings）

本ドキュメントは、ExLibris のストレージ連携・設定画面 **`SCR-04`（ルートパス `/settings`）** に関する機能仕様・UI コンポーネント構成・遷移および戻る制御・受け入れ条件（`AC-ST-xx`）の正本（Single Source of Truth）です。

> [!NOTE]
> `v0.2`（`#23` / `#25` / `#26`）で構築した Google アカウント連携・マンガ保管ルートフォルダ管理・手動 Drive 同期・表紙抽出進捗・診断ログ、`v0.3`（`#123` / `#124`）のルート別「書誌連携: ON/OFF」トグル＆公開書誌 API 設定・進捗セクション、`v0.4`（`#127`）の「館」メタ設定、`v0.5`（`#223` / `#227`）の「アプリ情報」カード集約およびシークレット館管理、`v0.6`（`#266` / `#268` / `#269`）の「リーダー既定設定」セクション（表示 4 項目＋画質 4 スライダー＋3×3 タップ領域＋Android 音量ボタン設定）、`v0.7 [1/3]`（`#283`）のセクション⑦「ストレージ保護・診断（`StorageDiagnosticsSection`）」の上に、**`v0.7 [2/3]`（`#300`）** で **セクション⑧「クラウドバックアップ（`CloudBackupSection`）」** を統合します。

---

## 1. 画面責務とレイアウト構成（`v0.2` 〜 `v0.7`）

1. **テーマ・シェル・セーフエリア保護**:
   - スレート系ダークテーマ統一（背景 `bg-slate-950`、セクションカード `bg-slate-900`、境界 `border-slate-800`）。
   - `<header>` には `paddingTop: "calc(0.625rem + env(safe-area-inset-top, 0px))"`（`py-2.5` 統一）、ページ下部には `paddingBottom: "calc(2rem + env(safe-area-inset-bottom, 0px))"` を設定し、Android Edge-to-Edge 環境でのシステムバー重複を防止する。
2. **上部ヘッダー領域（`SettingsHeader` / `v0.5 [2/4]` `#223` 1 行省スペース化）**:
   - **「本棚へ戻る」ボタン**（`data-testid="settings-back-button"`, `TR-09`、優先度 1 ブロック条件 `isBackBlocked === true`［OAuth `signIn`/`signOut`/`authorizeAppDataScope` 実行中・フォルダ登録確定保存中・館メタ設定保存中・書誌 API 設定保存中・リーダー既定設定保存中・ストレージキャッシュクリア実行中・手動バックアップ実行中・バックアップ設定保存中］の間は `disabled`）＋ 画面タイトル「ストレージ連携・設定」（`min-w-0 truncate` で `375px` でも 1 行に収める）。
   - バージョン表示（`v${APP_VERSION}`）はヘッダーから撤去し、本画面最下部のセクション⑩「アプリ情報（`AppInfoSection`）」へ集約する。
3. **セクション①：Google アカウント連携（`GoogleAccountSection`）**:
   - **未連携状態**: 接続ステータスバッジ「未連携」、説明文（`drive.readonly`［読み取り専用ストリーミング］＋ `drive.appdata`［アプリ専用隠し領域バックアップ］スコープを使用する旨）、および **「Google でログイン」ボタン**（`data-testid="google-signin-button"`）を表示する。
   - **処理中状態（`signing-in` / `signing-out`）**: スピナー・処理中ラベルを表示し、ログイン／ログアウトボタンおよび画面戻る操作を非活性化する（優先度 1 ブロック）。
   - **連携済み状態**: 接続ステータスバッジ「連携済み」、連携中のメールアドレス（`data-testid="google-account-email"`）、および **「連携を解除（ログアウト）」ボタン**（`data-testid="google-signout-button"`、Drive 同期実行中 `isSyncing === true` または `isRunningManualBackup === true` または `isAuthorizingAppDataScope === true` または `isBackBlocked === true` の間は認証競合防止のため `disabled`）を表示する。
   - **エラー表示**: OAuth 失敗・ネットワーク障害時はインラインエラーアラート（`role="alert"`, `data-testid="google-auth-error"`）を表示する（ユーザーが同意画面をキャンセルした `AUTH_CANCELLED` の場合は破壊的エラーではなく未連携状態を維持し控えめな案内またはアラートクリアとする）。
   - **セクション②：マンガ保管ルートフォルダ・館メタ管理（`DriveSyncRootsSection`）**:
     - 登録済みの有効なルートフォルダ一覧（`DriveSyncRootsRepository.listActive()`、`deletedAt === null`）を **シークレット表示 OFF 時も含めて全件表示** し、Google Drive 連携状態および同期実行状態に応じて導線を制御する：
       - **シークレット館の表示切替トグル（`v0.5 [4/4]` `#227` 新設）**: 登録済みルートの中に `isSecret === 1` のルートが 1 件以上存在する場合のみ、セクション上部に **「シークレット館の表示: ON / OFF」トグルボタン**（`data-testid="toggle-secret-mode-button"`, `aria-pressed={isSecretVisible}`）と補足案内（アプリ再起動・バックグラウンド遷移時に自動で OFF へ戻る旨）を表示する（シークレット館 0 件時は非表示）。本トグルはオンメモリ `secretModeStore` を操作するため、未連携時や同期中も含めいつでも即時切替可能とする。
       - **未連携時**: フォルダ追加操作（URL/ID 入力欄・追加ボタン・ピッカー起動ボタン）を `disabled` とし、「フォルダを追加するには先に Google アカウントと連携してください」の案内を表示する。**既存の登録済みフォルダ一覧自体は消去せず表示・保持** し、削除・同期有効/無効切替・書誌連携 ON/OFF 切替・**シークレット館 ON/OFF 切替**・**館メタ設定編集** はローカル設定として操作可能とする。
       - **同期実行中（`isSyncing === true`）またはルート／館メタ設定保存中（`isSavingSyncRoot === true`）またはストレージキャッシュクリア実行中（`isClearingStorageCache === true`）または手動バックアップ実行中（`isRunningManualBackup === true`）または増分認可実行中（`isAuthorizingAppDataScope === true`）**: 非同期更新や走査途中のルート集合変更・`storage-maintenance` 切替による競合を防ぐため、フォルダ追加・ピッカー起動・各ルート行の全アクションボタン（`館設定`・同期有効/無効切替・書誌連携 ON/OFF 切替・シークレット館 ON/OFF 切替・登録解除）および展開中インライン編集パネル内の全要素（表示名入力・アイコン/照明プリセット選択・保存・キャンセル）を `disabled` とする。
       - **連携済み かつ 非同期実行中**:
         1. **アプリ内フォルダ選択モーダル起動ボタン**（`data-testid="open-folder-picker-button"`：「Drive からフォルダを選択」）。
         2. **フォルダ URL / ID 直接登録フォーム**: テキスト入力（`data-testid="folder-input"`）＋ **「URL / ID で追加」ボタン**（`data-testid="add-folder-by-input-button"`）。`parseDriveFolderInput` で ID を抽出し（予約エイリアス `"root"` や不正 URL/ID はこの段階で拒否）、`DriveFolderClient.resolveFolderById` で実在かつフォルダ（非ゴミ箱）であることを検証して `DriveSyncRootsRepository.upsertRoot` へ保存する（検証・保存失敗時は `role="alert"` `data-testid="sync-roots-error"` を表示）。
     - **登録済みフォルダ行（`data-testid="sync-root-item"`）・館メタインライン編集・表紙/書誌キュー再同期**:
       - 左側に **館アイコン絵文字・照明テーマカラードット・解決済み館表示名**（`displayName !== null` 時は実フォルダ名 `フォルダ: ${root.folderName}` も併記）および `folderId` を表示する（`root.isSecret === 1` の場合は行タイトル横に控えめな `🔒 シークレット` バッジ `data-testid="sync-root-secret-badge"` を併記する）。
       - 右側アクション群に **「館設定」トグルボタン**（`data-testid="edit-wing-settings-button"`, `aria-expanded={isExpanded}`）・**同期対象トグルボタン**（`data-testid="toggle-sync-root-button"`, `aria-pressed={root.enabled === 1}`：表示 `"同期: 有効"` ↔ `"同期: 無効"`）・**書誌連携トグルボタン**（`data-testid="toggle-metadata-fetch-button"`, `aria-pressed={root.metadataFetchEnabled === 1}`：表示 `"書誌連携: ON"` ↔ `"書誌連携: OFF"`、`aria-label="${root.folderName} の書誌自動取得を${isMetadataEnabled ? 'OFF' : 'ON'}にする"`）・**シークレット館トグルボタン**（`data-testid="toggle-secret-root-button"`, `aria-pressed={root.isSecret === 1}`：表示 `"シークレット: ON"` ↔ `"シークレット: OFF"`、`aria-label="${root.folderName} のシークレット館設定を${isSecret ? 'OFF' : 'ON'}にする"`）・登録解除ボタン（`data-testid="remove-sync-root-button"`：`DriveSyncRootsRepository.removeRoot` による `deletedAt` Tombstone 論理削除）を表示する（375px モバイル縦画面でも `flex-wrap` で崩れず操作可能とし、`isSyncing || isSavingSyncRoot || isClearingStorageCache || isRunningManualBackup || isAuthorizingAppDataScope` 時はすべて `disabled` とする）。
       - **「館設定」インライン展開パネル（`data-testid="wing-settings-editor"` / `v0.4 [1/3]` 新設）**:
         - 単一行アコーディオン形式で展開し、①**館表示名入力**（`data-testid="wing-display-name-input"`, 最大 30 文字バリデーション、空欄保存時は `null`＝`folderName` フォールバック。31 文字以上で「保存」押下時は上部 `sync-roots-error` へ出さず入力欄直下に `data-testid="wing-display-name-error"`, `id="wing-display-name-error-${root.folderId}"`, `role="alert"` をインライン表示し、入力欄へ `aria-invalid={hasValidationError}`・`aria-describedby`・赤系ボーダーを付与するとともに `scrollIntoView({ behavior: "smooth", block: "center" })`［関数存在確認付き］＋ `focus({ preventScroll: true })` で入力欄とエラーを画面中央付近へスクロール表示する。なお、インラインエラーは入力変更・キャンセル押下・`editingWingFolderId` 切替/閉鎖・`folder-input` 入力/追加・ルート削除・親 `roots` からの対象ルート消滅時にクリアされる）、②**アイコンプリセット選択ボタン群**（`data-testid="wing-icon-preset-button"`, `data-icon-preset`, `aria-pressed`：`manga` `📚` / `novel` `📖` / `art` `🎨` / `archive` `🗂️` / `hall` `🏛️` / `star` `✨`）、③**照明カラープリセット選択ボタン群**（`data-testid="wing-theme-preset-button"`, `data-theme-preset`, `aria-pressed`：`amber` / `emerald` / `sapphire` / `rose` / `violet`）、④**「保存」ボタン**（`data-testid="save-wing-settings-button"`）および **「キャンセル」ボタン**（`data-testid="cancel-wing-settings-button"`）を配置する（`isSyncing || isSavingSyncRoot || isClearingStorageCache || isRunningManualBackup || isAuthorizingAppDataScope` 時はパネル内全要素も `disabled`）。
         - 保存確定時は `DriveSyncRootsRepository.updateWingSettings(...)` を実行し（保存中は `isSavingSyncRoot = true` で優先度 1 `isBackBlocked` を適用）、成功時にパネルを閉じて最新状態を反映する（併せて `cloudBackupScheduler.notifyDataChanged()` を通知する）。
       - フォルダの追加（`upsertRoot`）・同期有効/無効トグル（`setEnabled`）・書誌連携 ON/OFF トグル（`setMetadataFetchEnabled`）・シークレット館 ON/OFF トグル（`setSecret`）・館メタ設定更新（`updateWingSettings`）・登録解除（`removeRoot`）が成功した際は、対象操作に応じて `void coverExtractionScheduler.syncQueue()` / `void metadataEnrichmentScheduler.syncQueue()` を呼び出しつつ、**全 6 操作すべてで `cloudBackupScheduler.notifyDataChanged()` を通知** する（フォルダ追加 `upsertRoot` 成功時はストレージ診断スナップショット再取得も実行して `"empty-while-linked"` からの自動 `"healthy"` 復帰と件数最新化を行う。また **登録解除 `removeRoot` 成功時は `coverExtractionScheduler.pause("storage-maintenance")` および `cloudBackupScheduler.pause("storage-maintenance")` 停止維持のまま `volumesRepo.clearCoverBlobsByRootFolderId(folderId)` で当該ルートの不要 `coverBlob` を自動解放［失敗時は `diagnosticLogger.warn("storage", ...)` を記録してルート解除自体は維持］→ 続けて停止維持のまま `await coverExtractionScheduler.syncQueue()` およびストレージ診断スナップショット再取得を完了 → `finally` 内で `isMountedRef` 非依存かつ無条件に双方の `resume("storage-maintenance")` を呼び出す（`#283` / `#300`）**。シークレット館を `OFF → ON` に切り替えた際は `DriveSyncRootsRepository.setSecret(folderId, true)` が `metadataFetchEnabled = 0` へ自動連動するため、行表示も即座に `"書誌連携: OFF"` へ更新される。また全ルートからシークレット館が 0 件になった場合は `secretModeStore.hideSecretMode()` で表示フラグを安全に OFF へ戻す）。
       - 親から渡されるフォルダ追加の検証・保存失敗や非同期 DB 更新失敗ロールバック等は、直前の表示状態へロールバックした上で上部の `role="alert"`（`data-testid="sync-roots-error"`）専用バナーで通知し、`WingSettingsEditor` のインライン入力バリデーションエラーとは表示領域を分離して競合を防ぐ（[testing.md §3.4](../../guidelines/testing.md#3-単体テストvrt結合テストitの衛生非同期規律継承-kaizen)）。
4. **セクション③：Google Drive 蔵書同期（`DriveSyncExecutionSection` / `v0.2 [3/4]`〜）**:
   - `driveSyncStateStore`（`SCR-01` と状態共有）および `DriveSyncMetaRepository.getSyncState()`（初回 `lastDriveSyncAt` 水和）を参照し、手動同期トリガーと実行ステータスを表示する：
     - **同期ステータス＆最終同期日時**:
       - ステータスバッジ（`data-testid="settings-sync-status-badge"`：`idle` 時は `待機中`、`syncing` 時はスピナー付き `同期中`、`completed` 時は `同期完了`、`error` 時は `同期エラー`）。
       - 最終同期日時（`data-testid="settings-last-synced-at"`：`lastSyncedAt !== null` 時は `Asia/Tokyo` タイムゾーン固定 `YYYY/MM/DD HH:mm` 形式、`null` 時は `"未実行"`）。
       - 直近結果サマリ（`data-testid="settings-sync-result-summary"`：`lastResult !== null && lastResult.mode !== "skipped-no-roots"` のとき、実行モード［`差分同期` / `フルスキャン`］・走査ルート数・追加/更新巻数・除外巻数を表示）。
       - エラーアラート（`role="alert"`, `data-testid="drive-sync-error"`：`errorMessage !== null` 時に表示）。
     - **手動同期アクションボタン**:
       - **「今すぐ同期（差分）」ボタン**（`data-testid="settings-sync-incremental-button"`）：`DriveSyncEngine.sync({ forceFullScan: false })` を実行する（初回トークン未保持時や新規ルート追加時はエンジン側で自動フルスキャン、2 回目以降は `changes.list` 増分同期）。
       - **「強制フルスキャン」ボタン**（`data-testid="settings-sync-full-button"`）：トラブルシュート用に `DriveSyncEngine.sync({ forceFullScan: true })` を実行し、有効ルート配下の全フォルダ木を再走査する。
       - **活性条件**: 両ボタンとも **`authStatus === "connected" && enabledRootCount > 0 && syncPhase !== "syncing" && !isBackBlocked`**（`SettingsPageInitialSnapshot` 上は `authState.status === "connected"`）のときのみ活性とし、未連携時・有効ルート 0 件時・同期実行中・OAuth/ルート/館設定/書誌設定保存中・手動バックアップ実行中は `disabled`（未連携または有効ルート 0 件時は理由の補足案内を表示）とする。
5. **セクション④：表紙サムネイル自動抽出（`CoverExtractionSection` / `v0.2 [4/4]`〜）**:
   - `coverExtractionStateStore`（`CoverExtractionScheduler` と同期共有）を参照し、有効ルート配下の蔵書に対する表紙 WebP 自動抽出の進行状況とエラー再試行導線を表示する：
     - **状態バッジ**（`data-testid="settings-cover-status-badge"`）：全スナップショット状態を漏れ・重複なく網羅するため、上から順に ①`totalCount === 0` → `対象なし`、②`pendingCount === 0 && errorCount === 0` → `完了`、③`pendingCount === 0 && errorCount > 0` → `要再試行`、④`phase === "running"` → `抽出中`、⑤`phase === "backoff"` → `バックオフ待機`、⑥`phase === "paused"` → `一時停止中`、⑦それ以外（`phase === "idle" && pendingCount > 0`）→ `待機中` の優先順位で決定する。
     - **進捗バー＆内訳サマリ**:
       - 進捗率 `totalCount > 0 ? Math.round((readyCount / totalCount) * 100) : 0`（`%`）に基づくプログレスバー（`data-testid="settings-cover-progress-bar"`）を表示する。
       - 内訳件数（`data-testid="settings-cover-counts"`：`抽出済み ${readyCount} / ${totalCount} 冊`・`待機 ${pendingCount} 冊`・`エラー ${errorCount} 冊`）を表示する。
     - **エラー再試行アクション**:
       - **「エラー分を再試行」ボタン**（`data-testid="settings-retry-failed-covers-button"`）：`coverExtractionScheduler.retryFailedCovers()` を実行し、有効ルート配下の `coverStatus === "error"` の巻を `"pending"` に戻して再キュー投入する。
       - **活性条件**: **`authStatus === "connected" && enabledRootCount > 0 && syncPhase !== "syncing" && !isBackBlocked && errorCount > 0`** のときのみ活性とし、それ以外は `disabled` とする。
6. **セクション⑤：公開書誌 API 設定 ＆ 書誌自動補完進捗（`MetadataProviderSection` / `v0.3 [1/4]`〜`v0.3 [2/4]`）**:
   - 公開書誌 API 3 種（NDL サーチ / AniList / Google Books）がいずれも API キー未設定のまま利用可能であること、および Google Books の共有クォータ制限（`429`）を回避したい場合のみ任意の API キーを端末ローカル（`syncMeta['metadataSettingsJson']`）へ保存できることを案内する。
   - **書誌自動補完進捗＆一括再照会サブパネル（`v0.3 [2/4]` 統合）**:
     - `metadataEnrichmentStateStore`（`MetadataEnrichmentScheduler` と同期共有）を参照し、書誌連携 ON ルート所属シリーズに対するバックグラウンド自動補完の進捗を表示する：
       - **状態バッジ**（`data-testid="settings-metadata-enrichment-status-badge"`）：優先順位 ①`totalCount === 0` → `対象なし`、②`pendingCount === 0 && notFoundCount === 0` → `完了`、③`pendingCount === 0 && notFoundCount > 0` → `該当なしあり`、④`phase === "running"` → `取得中`、⑤`phase === "backoff"` → `バックオフ待機`、⑥`phase === "paused"` → `一時停止中`、⑦それ以外 → `待機中`。
       - **内訳件数**（`data-testid="settings-metadata-enrichment-counts"`）：`取得済み ${resolvedCount} / ${totalCount} 作品`・`待機 ${pendingCount} 作品`・`該当なし ${notFoundCount} 作品`・`ロック ${lockedCount} 作品`。
       - **「該当なし作品を再照会」ボタン**（`data-testid="settings-retry-not-found-metadata-button"`）：`metadataEnrichmentScheduler.retryNotFoundMetadata()` を実行し、書誌連携 ON ルート所属の未ロック `not_found` シリーズを `pending` に戻して再キュー投入する（`notFoundCount > 0 && syncPhase !== "syncing" && !isBackBlocked` のとき活性、それ以外は `disabled`）。
   - **現在の設定状態バッジ**（`data-testid="google-books-api-key-status"`）：未設定時は `"未設定（キーレス）"`、設定済み時は `"設定済み（マスク保護）"` を表示する（保存済みキーの平文は DOM や入力欄へ再表示しない）。
   - **任意 API キー登録・削除フォーム**:
     - パスワード型テキスト入力（`type="password"`, `autoComplete="off"`, `data-testid="google-books-api-key-input"`）＋ **「キーを保存」ボタン**（`data-testid="save-google-books-api-key-button"`：入力非空かつ保存中でないとき活性。保存成功時は入力欄を即座に空文字へクリアする）。
     - 設定済み時のみ **「キーを削除」ボタン**（`data-testid="clear-google-books-api-key-button"`：保存中でないとき活性）を表示する。
     - 保存・削除成功時はステータス案内（`data-testid="metadata-settings-feedback"`）、失敗時はインラインエラーアラート（`role="alert"`, `data-testid="metadata-settings-error"`）を表示する。
7. **モーダル：アプリ内 Drive フォルダ階層選択（`DriveFolderPickerModal`）**:
   - `isOpen === false` 時は `null` を返す（Storybook の閉鎖状態ストーリーのみ `tags: ["skip-vrt"]` を許可）。
   - `isOpen === true` 時は背面メインコンテンツを `inert` 化し、`role="dialog"`, `aria-modal="true"`, `aria-label="Google Drive フォルダを選択"` でモーダルを表示する。
   - パンくずリスト（起点: `"マイドライブ"` `id: "root"` → 選択したサブフォルダ階層へドリルダウン・上位階層への戻り移動）、現在表示中フォルダ配下のサブフォルダ一覧（`DriveFolderClient.listChildFolders`）、`nextPageToken` 存在時の **「さらに読み込む」ボタン**（`data-testid="folder-picker-load-more"`）、および以下の確定アクションを備える：
     - 各サブフォルダ行の「開く」（下位階層へ移動）および「選択して追加」（`data-testid="select-subfolder-button"`）
     - 現在開いている階層自体（`"root"` マイドライブ直下選択は全ドライブ混入防止のため不可とし、1階層目以降のフォルダで活性）を登録する **「このフォルダを追加」ボタン**（`data-testid="confirm-current-folder-button"`）
     - 「キャンセル / 閉じる」ボタン（`data-testid="close-folder-picker-button"`、確定保存中 `isSavingSyncRoot === true` の間は `disabled`）
8. **セクション⑥：リーダー既定設定（`ReaderDefaultSettingsSection`: `data-testid="reader-default-settings-section"` / `v0.6` `#266` 新設・`#268` 拡張）**:
   - 全作品の基準となるリーダー既定設定 5 要素および端末共通操作設定（`syncMeta['defaultReaderSettingsJson']` `v3` バンドル形式、`v2`/`v1` 後方互換）を編集・原子保存する専用セクションとする。
   - マウント時に `ReaderSettingsRepository.getDefaultSettingsBundle()` を非同期取得してフォームへ水和する（Storybook / VRT 用に `SettingsPageInitialSnapshot.readerDefaultSettingsState` 同期注入［オプショナル `input?: ReaderInputSettings` 含む、省略時は `DEFAULT_READER_INPUT_SETTINGS`］に対応）。水和完了前（`isLoadingReaderSettings === true`）は、古い初期値での誤上書き防止のためセクション内の全入力・スライダー・タップ領域編集セル・各ボタンを `disabled`（`settings-reader-save-button` ラベルは `"読み込み中..."`）としつつ、`isBackBlocked = false` を維持して `TR-09` での復帰はブロックしない。
   - **表示設定 4 項目**：
     - 綴じ方向（`data-testid="settings-reader-direction-rtl"` / `data-testid="settings-reader-direction-ltr"`）
     - 見開きモード（`data-testid="settings-reader-spread-auto"` / `data-testid="settings-reader-spread-spread"` / `data-testid="settings-reader-spread-single"`）
     - 見開きスキャン単ページ分割（半裁）トグル（`data-testid="settings-reader-split-spread-toggle"`）
     - 余白自動トリミング（オートクロップ）トグル（`data-testid="settings-reader-auto-crop-toggle"`）
   - **画質補正 4 スライダー**（`dir="ltr"`・小数第 2 位値ラベル付き）：
     - 画質補正ブロックのヘッダー行左側に「画質補正」ラベル、右側に **「画質を初期値に戻す」ボタン**（`data-testid="settings-reader-reset-button"`, `disabled={isLoading || isSaving}`）を配置し、押下時は編集中の **画質 4 スライダーのみ** を `DEFAULT_SHADER_CORRECTION_PARAMS` へ戻す（表示 4 項目［`readingDirection`, `spreadMode`, `splitSpreadPages`, `autoCrop`］・タップ領域プリセット・`customTapGrid`・Android 音量ボタン設定は保持し、未保存時は IndexedDB を上書きしない。併せて `hudGuardMessage`・フィードバック・エラー表示をクリアする）。
     - `data-testid="settings-reader-sharpness-slider"`（`0.00 〜 1.00`, step `0.05`）
     - `data-testid="settings-reader-white-point-slider"`（`0.80 〜 1.00`, step `0.01`）
     - `data-testid="settings-reader-black-point-slider"`（`0.00 〜 0.25`, step `0.01`）
     - `data-testid="settings-reader-gamma-slider"`（`0.60 〜 1.60`, step `0.05`）
   - **タップ領域プリセット ＆ 3×3 カスタマイズグリッド（`#268`）**：
     - 4 種プリセット切替ボタン（`標準` `data-testid="settings-reader-tap-preset-standard"` / `右手片手` `data-testid="settings-reader-tap-preset-right-handed"` / `左手片手` `data-testid="settings-reader-tap-preset-left-handed"` / `カスタム` `data-testid="settings-reader-tap-preset-custom"`）。
     - **インタラクティブ 3×3 タップ領域編集図（`ReaderTapZoneDiagram` `interactive={true}`）**：現在の `readingDirection` と選択中プリセット／`customTapGrid` を 3×3 グリッド（`30% / 40% / 30%` 比率・各セル `data-testid="tap-zone-cell-0"`〜`"tap-zone-cell-8"`）で可視化し、各セルをタップするたびに `next → prev → toggle-hud → toggle-temp-spread → next-volume → prev-volume → none → next` の順でアクションを循環切替できる（非カスタムプリセット表示中に任意セルをタップした場合は、現在の表示グリッドを基準に `customTapGrid` へシームレスコピーした上で `tapPreset` を `"custom"` へ自動昇格させて編集を適用する。`next-volume`［`次の巻`］／`prev-volume`［`前の巻`］は Google Drive 巻で対象巻が存在するとき `TR-06` 遷移を実行し、ローカル一時 ZIP や対象巻不在時は安全な無操作 no-op となる）。
     - **HUD 復帰保証ガード**：全 9 セル中で `"toggle-hud"` が残り 1 セルのみの場合はそのセルの変更を拒否（または警告状態 `data-testid="tap-zone-hud-guard-notice"` 表示）して HUD 開閉手段の消失を防止する。
   - **Android 音量ボタンページめくり設定（`#268`）**：
     - 3 択ラジオ/ボタングループ（`OFF` `data-testid="settings-reader-volume-key-off"`［既定］ / `標準（音量-で次 / 音量+で前）` `data-testid="settings-reader-volume-key-standard"` / `反転（音量+で次 / 音量-で前）` `data-testid="settings-reader-volume-key-inverted"`）。
     - 補足注記（`data-testid="settings-reader-volume-key-notice"`）：「Android 実機でリーダー閲覧中のみ動作し、シート表示中や本棚画面では通常の音量調整に戻ります（Web ブラウザでは無効）」を明記する。
   - **アクション ＆ 優先度 1 保護**：
     - **「既定設定を保存」ボタン**（`data-testid="settings-reader-save-button"`）：`ReaderSettingsRepository.saveDefaultSettingsBundle(...)` で 5 要素と `ReaderInputSettings` を単一 `v3` JSON へ原子永続化する（下部アクションバーからはリセットボタンを撤去し、保存ボタンのみを配置する）。保存実行中（`isSavingReaderSettings === true`：ボタンラベル `"保存中..."`・`isBackBlocked = true` で優先度 1 ブロック適用）だけでなく初回水和完了前（`isLoadingReaderSettings === true`：ボタンラベル `"読み込み中..."`・`isBackBlocked = false` 維持）もセクション内の全入力・タップセル・ボタン（「画質を初期値に戻す」含む）を `disabled` とする。保存成功時は **`cloudBackupScheduler.notifyDataChanged()` を通知** しつつ `data-testid="reader-settings-feedback"`（`role="status"`）、失敗時は `data-testid="reader-settings-error"`（`role="alert"`）を表示する。
9. **セクション⑦：ストレージ保護・診断（`StorageDiagnosticsSection` / `data-testid="storage-diagnostics-section"` / `v0.7 [1/3]` `#283` 新設）**:
   - `ReaderDefaultSettingsSection` の直下、`CloudBackupSection` の直上に配置し、`storageHealthStore` および `refreshStorageDiagnostics`（先頭で `openDatabaseSafely()` を経由して障害分類維持／回復判定を行う）が収集したローカル IndexedDB の保護・容量診断情報と再生成可能キャッシュの手動クリア操作を提供する。
   - **自動再計測トリガー**: `SettingsPage` マウント時（`initialSnapshot === undefined`）・ルート登録成功時（`upsertRoot`）・ルート解除成功時（`removeRoot`）・Drive 同期完了時（`driveSyncStateStore.completedSyncCount` 更新時）・手動キャッシュクリア完了時に自動再計測を実行し、表示件数および「キャッシュをクリア」活性条件・`empty-while-linked → healthy` 自動復帰を常に最新化する。
   - **表示項目（すべて非機密：タイトル・フォルダ名・シークレット館識別・API キー等は一切表示しない）**:
     - **健全性ステータスバッジ**（`data-testid="settings-storage-health-badge"`）：`healthKind` に応じて `"healthy"` → `正常`、`"empty-while-linked"` → `要確認（DB空）`、`"migration-error"` → `移行エラー`、`"db-error"` → `DB 障害` を表示する（`db-error` / `migration-error` 時はエラー種別コード `errorCode` と既存データを自動削除していない旨を案内）。
     - **DB スキーマバージョン**（`data-testid="settings-storage-db-version"`：`v${dbVersion}`、現行 `v5`）。
     - **ストレージ永続化状態**（`data-testid="settings-storage-persistence"`）：`"granted"` → `永続化許可 (persisted=true)`、`"denied"` → `ベストエフォート (persisted=false)`（OS / WebView 都合でデータ退避される可能性がある旨の補足注記付き）、`"unavailable"` → `未対応`。
     - **ストレージ使用量 / 上限**（`data-testid="settings-storage-estimate"`）：`navigator.storage.estimate?.()` の `usageBytes` / `quotaBytes` を人間可読単位（`B` / `KB` / `MB` / `GB`）および使用率 `%` で表示する（いずれかが `null` で取得不可時は `"取得不可"`）。
     - **ローカル DB 件数サマリ**（`data-testid="settings-storage-counts"`）：登録フォルダ数・作品数・巻数・キャッシュ済表紙数（`coverBlob !== null || coverStatus === "ready"`）・ZIP 目次キャッシュ数（DB 生件数サマリ）を表示する。
   - **アクション ＆ 確認モーダル（`StorageCacheClearModal` / `data-testid="storage-cache-clear-modal"`）**:
     - **「状態を更新」ボタン**（`data-testid="settings-storage-refresh-button"`）：`openDatabaseSafely()` を先頭に経由する `refreshStorageDiagnostics()` を実行し、障害継続時は `migration-error` / `db-error` と `errorCode` を維持、回復・正常時は最新 `estimate()` ＆ DB 件数で表示を更新する（`isLoadingStorageDiagnostics || isClearingStorageCache || isSyncing || isBackBlocked` 時は `disabled`）。
     - **「キャッシュをクリア」ボタン**（`data-testid="settings-storage-clear-cache-button"`）：押下で `StorageCacheClearModal`（`isOpen === false` 時は `null`、表示時は背面メインコンテンツ `inert`・`role="dialog"`・`aria-modal="true"`・`useModalFocusTrap`［クリア後に起動ボタンが `disabled` 化した場合も `document.body` へ抜けないよう `fallbackFocusRefs={[clearCacheButtonRef, refreshStorageDiagnosticsButtonRef]}` を指定］・優先度 2 戻る閉鎖）を開く。活性条件は **`(cachedCoverCount > 0 || zipIndexCacheCount > 0) && syncPhase !== "syncing" && !isBackBlocked && !isClearingStorageCache && !isLoadingStorageDiagnostics && healthKind !== "db-error" && healthKind !== "migration-error"`** とする。
     - **確認モーダル内容**: ①削除されるもの（表紙サムネイルキャッシュ・ZIP 目次キャッシュ：次回表示時に自動再生成）、②保持されるもの（登録フォルダ・蔵書・読書進捗・コレクション・しおり・リーダー設定）を明記し、**「キャンセル」ボタン**（`data-testid="cancel-clear-storage-cache-button"`）および **「キャッシュをクリアする」ボタン**（`data-testid="confirm-clear-storage-cache-button"`）を配置する（実行中 `isClearingStorageCache === true` は両ボタンとも `disabled`・優先度 1 `isBackBlocked = true`）。
     - **実行と結果通知**: 確定時は `coverExtractionScheduler.pause("storage-maintenance")` および **`cloudBackupScheduler.pause("storage-maintenance")`** 停止維持のまま `volumesRepo.clearAllCoverBlobs()`（`coverBlob !== null || coverStatus === "ready"` 対象、`error` 巻保持）＆ `zipIndexCacheRepo.clearAll()` を実行し、続けて **停止維持のまま `await coverExtractionScheduler.syncQueue()` および `refreshStorageDiagnostics()` を完了** させた後、**`finally` 内で `isMountedRef` 非依存かつ無条件に双方の `resume("storage-maintenance")` を呼び出す**。成功時は `role="status"`（`data-testid="storage-diagnostics-feedback"`）で解放件数を通知し、失敗時は `role="alert"`（`data-testid="storage-diagnostics-error"`）を表示する。
10. **セクション⑧：クラウドバックアップ（`CloudBackupSection` / `data-testid="cloud-backup-section"` / `v0.7 [2/3]` `#300` 新設）**:
    - `StorageDiagnosticsSection` の直下、`DiagnosticsSection` の直上に配置し、Google Drive `appDataFolder`（アプリ専用隠し領域）へのバックアップ保存設定・追加権限同意・手動スナップショット実行・最新結果サマリを提供する（**後続 `#301` でスナップショット一覧・復元モーダルを本セクションへ拡張**）。
    - **状態バッジ**（`data-testid="settings-backup-status-badge"`）：優先順位 ①`authStatus !== "connected"` → `未連携`、②`!hasAppDataScope` → `権限未許可`、③`healthKind !== "healthy"` → `DB障害のため停止`、④`activeRootCount === 0 && activeSeriesCount === 0` → `空DB（スキップ）`、⑤`backupPhase === "running"` → `バックアップ中`、⑥`backupPhase === "error"` → `エラー`、⑦`lastSuccessAt !== null` → `保存済み`、⑧それ以外 → `待機中`。
    - **追加権限同意フロー（既存 `drive.readonly` のみ連携済みユーザー向け）**:
      - `authStatus === "connected" && !hasAppDataScope` の場合、既存の閲覧・同期は維持されている旨の案内と **「バックアップ権限を許可」ボタン**（`data-testid="settings-backup-authorize-button"`, **`disabled={isAuthorizingAppDataScope || syncPhase === "syncing" || isRunningManualBackup || isClearingStorageCache || isBackBlocked}`**）を表示する。押下で `googleAuthBridge.authorizeAppDataScope()` を実行し（実行中 `isAuthorizingAppDataScope === true` は優先度 1 `isBackBlocked` 適用）、キャンセル時は破壊的エラーを出さず `drive.readonly` セッションを維持する。
    - **最新バックアップサマリ**（`data-testid="settings-backup-last-summary"`）：`lastSuccessAt !== null` 時は `Asia/Tokyo` 固定 `YYYY/MM/DD HH:mm`・種別（`手動` / `自動`）・圧縮サイズ（`KB` / `MB`）・対象件数サマリ（`CloudBackupCounts` 実格納件数：登録フォルダ数・作品数・巻数・進捗数・棚数・棚所属数・しおり数）を表示し、`null` 時は `"未実行"` を表示する。
    - **バックアップ設定トグル（端末ローカル `cloudBackupSettingsRepo`・未連携時も操作可、`isSyncing || isSavingCloudBackupSettings || isRunningManualBackup || isClearingStorageCache || isBackBlocked` 時は `disabled`）**:
      - **「自動バックアップ」トグル**（`data-testid="settings-backup-auto-toggle"`, `aria-pressed={autoBackupEnabled}`、既定 ON）：Drive 同期完了・リーダー離脱・設定/書誌/棚/ルート編集・起動/復帰時に差分がある場合のみ最小 15 分間隔で自動保存する（自動最新 3 世代＋手動最新 2 世代の別枠保持）。
      - **「シークレット館を含める」トグル**（`data-testid="settings-backup-include-secret-toggle"`, `aria-pressed={includeSecretWings}`、既定 ON）：**`AC-BS-38` 隔離原則に従い、登録済みルートに `isSecret === 1` の館が 1 件以上存在する場合のみ表示** する（0 件時は非表示）。OFF 時はシークレット館のルート・所属巻・関連進捗/しおり・シークレット専用シリーズ・シークレット館スマート棚をバックアップ対象から除外する旨を説明する。
    - **手動バックアップ実行アクション**:
      - **「今すぐバックアップ」ボタン**（`data-testid="settings-backup-run-now-button"`）：活性条件は **`authStatus === "connected" && hasAppDataScope && syncPhase !== "syncing" && !isBackBlocked && backupPhase !== "running" && !isClearingStorageCache && healthKind === "healthy" && (activeRootCount > 0 || activeSeriesCount > 0)`** とする。押下時は `cloudBackupScheduler.runManualBackup()` を実行し（実行中は `isRunningManualBackup = true` で優先度 1 `isBackBlocked` を適用）、成功時は `role="status"`（`data-testid="cloud-backup-feedback"`）、失敗・スキップ時は `role="alert"`（`data-testid="cloud-backup-error"`。`EMPTY_DB_SKIPPED` 時はシークレット館の有無を推測させない中立文言 `「バックアップ対象データがありません」`）を表示する。
11. **セクション⑨：アプリ内診断ログ確認・コピー（`DiagnosticsSection`）**:
    - **アプリ全体の診断ログコピー導線の唯一の正本 UI（`v0.4 [1/3]`〜 `SCR-01` ヘッダーから一本化）** として、注入された `logger`（デフォルトはシングルトン `diagnosticLogger`）の保持件数バッジと、最新エントリが確認しやすい順序で並んだオンメモリログビューア（`data-testid="diagnostics-log-list"`、0 件時は空状態メッセージ `data-testid="diagnostics-empty"`）を表示する。
    - **「診断ログをコピー」ボタン**（`data-testid="settings-copy-diagnostics-button"`、`logger.formatReport()` をクリップボードへ出力し結果ステータス `data-testid="settings-copy-diagnostics-status"` を表示）および **「ログをクリア」ボタン**（`data-testid="settings-clear-diagnostics-button"`、`logger.clear()` を実行して表示を即時更新）を備える。
12. **セクション⑩：アプリ情報（`AppInfoSection` / `data-testid="app-info-section"` / `v0.5 [2/4]` `#223` 新設）**:
    - `SettingsPage` の最下部（`DiagnosticsSection` 直下）に配置するコンパクトなセクションカードであり、**アプリ全体の UI バージョン表示の唯一の正本** とする（`SCR-01`/`SCR-02`/`SCR-04` ヘッダーからはバージョンバッジを撤去）。
    - 見出し「アプリ情報」、アプリ名（`ExLibris`）、および `package.json` 動的連動バージョン（`data-testid="settings-app-version"`, `v${APP_VERSION}`）を表示する。

---

## 2. 画面遷移（`TR-03` / `TR-09`）と戻るボタン優先度制御

1. **`TR-03`（`SCR-01` → `SCR-04`）と `TR-09`（`SCR-04` → `SCR-01`）**:
   - `SCR-01` のヘッダー「設定」ボタン・未連携／フォルダ未設定ガイドバナー・またはストレージ障害エラーバナーの CTA から `/settings` へ遷移する際、現在の表示モード（L0 エントランス / 館内 L1・L2 / 全館絞り込み）・館内 L1/L2 階層書架位置（`wingNavigation`）・ソート順・選択コレクション・適用中フィルタ/検索条件・対応するスクロール位置（`entranceScrollY` / `wingScrollY` / 棚別独立スクロール位置 `shelfScrollPositions`）を `bookshelfUiStateStore` に保存する（`TR-03`）。
   - `SCR-04` から戻る際（ヘッダー「本棚へ戻る」、ブラウザ `popstate`、Android ハードウェア戻る優先度 4）は `/` へ遷移し、`SCR-01` マウント時に保存されていた表示モード（L0 エントランス / 館内 L1・L2 / 全館絞り込み）・館内 L1/L2 階層書架位置（`wingNavigation`：対象館が無効化・削除された場合は L0 エントランスへ、消滅 L2 は親 L1／閲覧デスクへ安全フォールバック）・ソート順・選択コレクション・適用中フィルタ/検索条件・対応するスクロール位置（`entranceScrollY` / `wingScrollY` / 棚別独立スクロール位置 `shelfScrollPositions`）を復元する（`TR-09`）。
2. **Android ハードウェア戻るボタン ＆ `Escape` キー優先度（[screen-transitions.md §4](../screen-transitions.md#4-android-ハードウェア戻るボタンback-button優先制御契約) 準拠）**:
   - **優先度 1（非同期クリティカル処理中のブロック：`isBackBlocked = isAuthBusy || isAuthorizingAppDataScope || isSavingSyncRoot || isSavingMetadataSettings || isSavingReaderSettings || isClearingStorageCache || isRunningManualBackup || isSavingCloudBackupSettings`）**: OAuth `signIn` / `signOut` / **`authorizeAppDataScope`** 実行中、フォルダ登録確定保存中（URL/ID 追加処理中・モーダル確定処理中の双方）、**館メタ設定保存中**、Google Books 任意 API キー保存/削除中、**リーダー既定設定保存中**、**ストレージキャッシュクリア実行中**、**手動バックアップ実行中**、または **バックアップ設定保存中** は、ヘッダー戻るボタン `disabled`・モーダル閉鎖抑止・ブラウザ `popstate` 抑止・Android `backButton` 無視を一貫適用して状態不整合を防ぐ。なお **Drive 同期実行中（`isSyncing === true`）、バックグラウンド表紙抽出実行中、バックグラウンド書誌自動補完実行中、および自動バックアップ実行中は画面間共有ストア／スケジューラにより安全に継続されるため、`isBackBlocked` には含めず `TR-09` での本棚復帰を許可する**。
   - **優先度 2（モーダル閉鎖）**: `DriveFolderPickerModal` または **`StorageCacheClearModal`** が開いており `!isBackBlocked` の状態では、Android `backButton`・キーボード `Escape`・バックドロップクリックのすべてで `/settings` からの離脱を行わずモーダルのみを閉じる。
   - **優先度 4（`SCR-01` への復帰）**: モーダルが閉じており `!isBackBlocked` の場合は `TR-09` で `/` へ戻る。

---

## 3. コンポーネント構成・親子分離・Storybook VRT 決定論性契約

| コンポーネント                 | ファイルパス                                             | 責務（テスト分離方針）                                                                                                                                                                                                                                                                                                                                                                 |
| :----------------------------- | :------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SettingsPage`                 | `src/features/settings/SettingsPage.tsx`                 | `GoogleAuthBridge`・`DriveSyncRootsRepository`・`VolumesRepository`・`ZipIndexCacheRepository`・`MetadataSettingsRepository`・`ReaderSettingsRepository`・`CloudBackupSettingsRepository`・`DriveFolderClient`・`driveSyncStateStore`・`storageHealthStore`・`cloudBackupStateStore`・`coverExtractionScheduler`・`metadataEnrichmentScheduler`・`cloudBackupScheduler`・`logger` 統合 |
| `SettingsHeader`               | `src/features/settings/SettingsHeader.tsx`               | セーフエリア対応 1 行上部ヘッダー（`0.625rem` 統一）、戻るボタン（`isBackBlocked` 連動 `disabled`）、1 行省略タイトル（バージョン非表示、Pure Presentational）                                                                                                                                                                                                                         |
| `GoogleAccountSection`         | `src/features/settings/GoogleAccountSection.tsx`         | 未連携／処理中／連携済み（メール表示）UI、ログイン・ログアウト CTA、エラーアラート（Pure Presentational）                                                                                                                                                                                                                                                                              |
| `DriveSyncRootsSection`        | `src/features/settings/DriveSyncRootsSection.tsx`        | ルートフォルダ一覧、館プレビュー＆「館設定」インライン展開編集（表示名・アイコン・照明カラー）、同期有効/無効切替、書誌連携 ON/OFF 切替、削除、追加フォーム、ピッカー起動導線（Pure Presentational）                                                                                                                                                                                   |
| `DriveSyncExecutionSection`    | `src/features/settings/DriveSyncExecutionSection.tsx`    | 手動「今すぐ同期（差分）」「強制フルスキャン」ボタン、最終同期日時、同期結果サマリ、エラーアラート（Pure Presentational）                                                                                                                                                                                                                                                              |
| `CoverExtractionSection`       | `src/features/settings/CoverExtractionSection.tsx`       | 表紙 WebP 抽出キュー状態バッジ、進捗バー、抽出済み／待機／エラー冊数、「エラー分を再試行」ボタン（Pure Presentational）                                                                                                                                                                                                                                                                |
| `MetadataProviderSection`      | `src/features/settings/MetadataProviderSection.tsx`      | 公開書誌 API 3 種案内、書誌自動補完進捗バッジ・内訳・「該当なし作品を再照会」ボタン、Google Books 任意 API キー保存状態バッジ（マスク保護）・入力・保存・削除 UI                                                                                                                                                                                                                       |
| `DriveFolderPickerModal`       | `src/features/settings/DriveFolderPickerModal.tsx`       | アプリ内 Drive フォルダ階層移動、パンくず、ページネーション、フォルダ選択確定モーダル（Pure Presentational）                                                                                                                                                                                                                                                                           |
| `ReaderDefaultSettingsSection` | `src/features/settings/ReaderDefaultSettingsSection.tsx` | 「リーダー既定設定」セクション（表示4項目・画質4スライダー＆ヘッダー配置「画質を初期値に戻す」［画質4スライダー専用］・タッププリセット4種＆3×3 インタラクティブ編集 `ReaderTapZoneDiagram`・Android 音量ボタン3択［`off`/`standard`/`inverted`］・保存ボタン・保存中ロック、Pure Presentational）                                                                                     |
| `ReaderTapZoneDiagram`         | `src/shared/reader/ReaderTapZoneDiagram.tsx`             | 3×3 タップ領域（`30/40/30%`・`standard`/`right-handed`/`left-handed`/`custom`）可視化および `interactive` 時のセル循環切替・`toggle-hud` 最低 1 セルガード通知表示（Pure Presentational）                                                                                                                                                                                              |
| `StorageDiagnosticsSection`    | `src/features/settings/StorageDiagnosticsSection.tsx`    | ストレージ保護・診断カード（健全性バッジ・DB バージョン・永続化状態・使用量/上限・テーブル件数サマリ・「状態を更新」・「キャッシュをクリア」起動・フィードバック/エラー表示、Pure Presentational）                                                                                                                                                                                     |
| `StorageCacheClearModal`       | `src/features/settings/StorageCacheClearModal.tsx`       | 再生成可能キャッシュ（表紙・ZIP 目次）一括クリアの確認モーダル（削除対象・保持対象明記、`useModalFocusTrap`＋`fallbackFocusRefs`・背面 `inert`・実行中ロック・優先度 2 閉鎖、`isOpen=false` は `tags: ["skip-vrt"]`）                                                                                                                                                                  |
| `CloudBackupSection`           | `src/features/settings/CloudBackupSection.tsx`           | クラウドバックアップカード（状態バッジ・`drive.appdata` 権限追加許可ボタン・最新バックアップサマリ・自動バックアップ/シークレット館［1件以上時のみ表示］トグル・手動「今すぐバックアップ」・フィードバック/エラー表示、Pure Presentational）                                                                                                                                           |
| `DiagnosticsSection`           | `src/features/settings/DiagnosticsSection.tsx`           | リングバッファ診断ログ一覧表示、1タップコピー、ログクリア UI（Pure Presentational）                                                                                                                                                                                                                                                                                                    |
| `AppInfoSection`               | `src/features/settings/AppInfoSection.tsx`               | 設定画面最下部のコンパクトな「アプリ情報」カード（アプリ名 `ExLibris` ＋ `v${APP_VERSION}` `data-testid="settings-app-version"`、Pure Presentational）                                                                                                                                                                                                                                 |

- **親子分離 UT**:
  - 親 `SettingsPage` の単体テストでは直下の子コンポーネント（`SettingsHeader`, `GoogleAccountSection`, `DriveSyncRootsSection`, `DriveSyncExecutionSection`, `CoverExtractionSection`, `MetadataProviderSection`, `DriveFolderPickerModal`, `ReaderDefaultSettingsSection`, `StorageDiagnosticsSection`, `StorageCacheClearModal`, `CloudBackupSection`, `DiagnosticsSection`, `AppInfoSection`）をすべて `vi.spyOn(...).mockImplementation(() => null)` で完全分離する。
  - `ReaderDefaultSettingsSection` の単体テストでは `ReaderTapZoneDiagram` を `vi.spyOn(...).mockImplementation(() => null)` で完全分離する。
- **Storybook / VRT 決定論性保証**: シングルトン `diagnosticLogger`・同期ストア・ストレージ健全性ストア・クラウドバックアップ状態ストア・表紙抽出スケジューラ・書誌補完スケジューラによる VRT フレークを防ぐため、`SettingsPageProps` の `initialSnapshot?: SettingsPageInitialSnapshot`（固定タイムスタンプ付き `diagnosticEntries`・`authState`［オプショナル `hasAppDataScope?`］・`syncRoots`・オプショナル `syncState`・`coverExtractionState`・`metadataEnrichmentState`・`metadataSettingsState`・`readerDefaultSettingsState`［`settings` ＋ オプショナル `input?: ReaderInputSettings`］・`storageDiagnosticsState`［`StorageHealthSnapshot` 相当＋`isCacheClearModalOpen?`］・**`cloudBackupState`［状態・設定・最新成功サマリ・権限同意/手動実行中・フィードバック/エラー］** を同期注入し初期非同期フェッチ・スケジューラ購読をスキップする Prop）および注入可能 `logger?: DiagnosticLogger` を維持・拡張し、タブレット縦 `768px` / スマホ縦 `375px` VRT を 100% 決定論的に描画する。

---

## 4. 受け入れ条件（`AC-ST-xx`）

|   AC ID    | 受け入れ条件                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| :--------: | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `AC-ST-01` | `/settings`（`SCR-04`）で Google アカウントの接続状態（未連携／処理中／連携済みメールアドレス）を確認でき、ログインおよびログアウトを実行できる。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| `AC-ST-02` | 連携済み状態で「Drive からフォルダを選択」モーダルを開き、マイドライブからの階層移動（`nextPageToken` 追加読込含む）によって任意のフォルダを `driveSyncRoots` へ登録できる（マイドライブ直下 `"root"` 自体は誤全件同期防止のため選択不可）。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `AC-ST-03` | 連携済み状態で Google Drive フォルダ URL またはフォルダ ID を直接入力して実在フォルダを登録でき、予約語 `"root"`（直接入力・URL 双方）・不正入力・非フォルダ・ゴミ箱内フォルダ時はインライン警告（`role="alert"`）を表示して拒否する。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `AC-ST-04` | 登録済みルートフォルダの一覧表示、`enabled`（同期: 有効 `1` ↔ 無効 `0`）切替、および登録解除（`deletedAt` 論理削除＋当該ルート所属巻の不要 `coverBlob` 自動解放）ができ、変更時に表紙抽出キュー・書誌自動補完キュー対象が即時再同期され、ログアウトしても登録済みフォルダ設定・館メタ設定は消失せず保持される（未連携中はフォルダ追加導線のみ非活性）。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `AC-ST-05` | オンメモリ診断ログの一覧（マスク済み内容）・件数を画面上で確認でき、1タップでのクリップボードコピーおよびログクリアが動作する。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `AC-ST-06` | OAuth 処理中・増分認可処理中・フォルダ登録確定保存中・館メタ設定保存中・書誌設定保存中・リーダー既定設定保存中・ストレージキャッシュクリア実行中・手動バックアップ実行中・バックアップ設定保存中（`isBackBlocked === true`）は戻る操作・モーダル閉鎖がブロック（優先度 1）され、フォルダ選択モーダルまたはストレージキャッシュクリア確認モーダル表示中は `backButton` / `Escape` / バックドロップでモーダルのみが閉じ（優先度 2）、通常時は `SCR-01` の表示モード（L0 エントランス / 館内 L1・L2 / 全館絞り込み）・館内 L1/L2 階層書架位置（`wingNavigation`：失効館は L0、消滅 L2 は親 L1／閲覧デスクへ安全フォールバック）・ソート順・選択コレクション・適用中フィルタ/検索条件・対応するスクロール位置（`entranceScrollY` / `wingScrollY` / 棚別独立スクロール位置 `shelfScrollPositions`）を復元して `/` へ戻る（優先度 4 / `TR-09`）。                          |
| `AC-ST-07` | `SCR-04` の全コンポーネントが 1対1 の `*.stories.tsx`・親子分離 `*.test.tsx`（C0/C1/Functions/Lines 100%）・決定的初期状態注入による 768px/375px VRT を PASS する。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `AC-ST-08` | 連携済み かつ 有効ルート 1 件以上のとき `/settings` から「今すぐ同期（差分）」および「強制フルスキャン」を実行でき、最終同期日時・結果サマリ・失敗時エラー（`role="alert"`）が表示される（同期実行中はログアウト・ルート変更・館設定編集を `disabled` で排他保護しつつ、`TR-09` で `SCR-01` へ戻っても同期状態が共有継続される）。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `AC-ST-09` | `/settings` の `CoverExtractionSection` で表紙抽出キューの状態バッジ・プログレスバー・内訳冊数（抽出済み／待機／エラー）を確認でき、連携済みかつエラー巻が 1 冊以上あるとき「エラー分を再試行」ボタンから再抽出を実行できる。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `AC-ST-10` | `/settings` で登録済みルートフォルダごとに「書誌連携: ON/OFF」（`metadataFetchEnabled: 1 \| 0`）を独立して切り替え・永続化でき（未連携時も操作可・Drive 同期中は `disabled`・切替時に書誌自動補完キュー再同期）、かつ `MetadataProviderSection` で Google Books 任意 API キーの保存・マスク状態表示・削除ができる。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `AC-ST-11` | `/settings` の `MetadataProviderSection` でバックグラウンド書誌自動補完の状態バッジ・内訳件数（取得済み／待機／該当なし／ロック）を確認でき、該当なし作品が 1 件以上あるとき「該当なし作品を再照会」ボタンから対象シリーズを `pending` へ戻して再照会できる。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `AC-ST-12` | `/settings` の各登録済みルートフォルダ行から「館設定」をインライン展開し、館表示名（0〜30 文字・空欄時は `folderName` へ自動フォールバック）・アイコンプリセット（6 種）・照明カラープリセット（5 色）を編集・永続化（LWW `updatedAt` 更新・未連携時も操作可・同期中は `disabled`・Tombstone 再登録時も維持）でき、`SCR-01` 書庫エントランス・館内照明・パンくず・検索スコープチップへ連動する。                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `AC-ST-13` | `SCR-01`・`SCR-02`・`SCR-04` の上部ヘッダーからバージョンバッジが撤去され（375px でも 1 行収まり）、`SCR-04` 最下部「アプリ情報」カード（`AppInfoSection` / `data-testid="app-info-section"`）に `package.json` 動的連動バージョン（`data-testid="settings-app-version"`, `v${APP_VERSION}`）が集約表示される。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `AC-ST-14` | `/settings` で登録済み全ルート（シークレット設定済み含む）が一覧表示され、各ルート行の `シークレット: OFF / ON` トグル（`toggle-secret-root-button`）で `isSecret` を永続化切替でき（ON 化時は `metadataFetchEnabled = 0` へ自動連動＋書誌補完キュー再同期、後から手動で書誌連携 ON 復帰可、同期中は `disabled`、Tombstone 再登録時も維持）、かつシークレット館が 1 件以上あるときセクション上部の「シークレット館の表示: ON/OFF」トグル（`toggle-secret-mode-button`）でオンメモリ表示状態を切り替えられる。                                                                                                                                                                                                                                                                                                                                                        |
| `AC-ST-15` | `/settings` の `ReaderDefaultSettingsSection` でリーダー全体既定 5 項目（開方向・表示モード・見開きスキャン分割・オートクロップ・画質 4 スライダー）と `rtl`/`ltr` 連動 `ReaderTapZoneDiagram` を編集・「画質を初期値に戻す」（画質 4 スライダーのみ初期化し表示 4 項目・操作設定は保持）・保存でき（`v2`/`v1` 互換 JSON 永続化・リロード保持）、保存中は戻る操作・入力操作がブロック（優先度 1 `isBackBlocked`）される（`#266`）。                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `AC-ST-16` | `/settings` の `ReaderDefaultSettingsSection` で 4 種タッププリセット（`standard` / `right-handed` / `left-handed` / `custom`）・インタラクティブ 3×3 タップ領域編集（非カスタム時セルタップによる `custom` 自動昇格・`toggle-hud` 最低 1 セル保持ガード通知・`#269` 追加の `next-volume`/`prev-volume` を含む 7 アクション循環）・および Android 音量ボタンページめくり（`off` / `standard` / `inverted`）を編集し、「画質を初期値に戻す」（画質 4 スライダー専用・表示/カスタムタップ/音量設定保持）と併用した上で `v3` JSON へ原子保存（`v1`/`v2`/`v3` 後方互換維持・リロード永続化）できる（`#268` / `#269`）。                                                                                                                                                                                                                                                  |
| `AC-ST-17` | `/settings` の `StorageDiagnosticsSection` でローカル DB の健全性ステータス・DB スキーマバージョン（`v5`）・永続化状態（`persisted=true/false/unavailable`）・`navigator.storage.estimate?.()` 使用量/上限（取得不可フォールバック含む）・テーブル件数サマリ（登録フォルダ・作品・巻・キャッシュ済表紙・ZIP 目次キャッシュ）を確認でき、`SettingsPage` マウント・ルート追加/削除・Drive 同期完了・キャッシュクリアおよび「状態を更新」ボタン（先頭で `openDatabaseSafely()` を経由し障害維持／回復判定）で最新値へ更新される（機密・作品名・シークレット識別は一切非表示、`#283`）。                                                                                                                                                                                                                                                                                 |
| `AC-ST-18` | `/settings` の「キャッシュをクリア」ボタン（キャッシュ 1 件以上・非同期実行中・非エラー時活性）から `StorageCacheClearModal`（`useModalFocusTrap`＋`fallbackFocusRefs`・背面 `inert`・優先度 2 閉鎖）を開いて確定すると、`CoverExtractionScheduler.pause("storage-maintenance")` および `cloudBackupScheduler.pause("storage-maintenance")` 停止維持および優先度 1 `isBackBlocked` ブロック下で `volumes.coverBlob`（`coverBlob !== null \|\| coverStatus === "ready"` 対象、`error` 巻保持）と `zipIndexCache` のみが解放され（登録フォルダ・蔵書・進捗・コレクション・しおり・リーダー設定および `volumes.updatedAt` は完全保持）、停止維持中の `await syncQueue()`・診断再計測完了後に `finally` で `isMountedRef` 非依存かつ無条件に双方 `resume("storage-maintenance")` され、完了フィードバックが表示される（失敗時は `role="alert"` 表示、`#283` / `#300`）。 |
| `AC-ST-19` | `/settings` の `CloudBackupSection` で `drive.appdata` 権限未許可の既存連携ユーザーに対して「バックアップ権限を許可」ボタン（同期中・手動バックアップ中・キャッシュクリア中・`isBackBlocked` 時は `disabled`）が表示され、同意完了で `hasAppDataScope: true` へ遷移し、キャンセル・通信障害時も既存の `drive.readonly` 閲覧・同期セッションを破壊せず維持できる（処理中はログアウト・ルート変更も抑止し優先度 1 `isBackBlocked`、`#300`）。                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `AC-ST-20` | `/settings` の `CloudBackupSection` で「自動バックアップ」トグル（既定 ON・未連携時も切替可）および「シークレット館を含める」トグル（既定 ON・シークレット館 1 件以上時のみ表示、`AC-BS-38` 準拠）を永続化でき、設定変更時は `cloudBackupSettingsRepository` 保存および保存中 `isBackBlocked` 保護が適用される（`#300`）。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `AC-ST-21` | `/settings` の `CloudBackupSection` で「今すぐバックアップ」ボタン（連携済・権限許可済・非同期実行中・`healthy`・非空 DB 時活性）を実行すると優先度 1 `isBackBlocked` 下で `cloudBackupScheduler.runManualBackup()` が動作し、成功時に最新結果サマリ（日時・種別・サイズ・棚所属数を含む全 7 件数）と `role="status"` フィードバック、失敗・スキップ時に `role="alert"` エラー（`EMPTY_DB_SKIPPED` 時はシークレット館の有無を推測させない中立文言「バックアップ対象データがありません」）が表示される（`#300`）。                                                                                                                                                                                                                                                                                                                                                    |
