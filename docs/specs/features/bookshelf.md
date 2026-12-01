---
type: spec-feature
title: "仮想本棚ホーム画面仕様書（SCR-01: Bookshelf）"
description: "SCR-01（/）の第 0 層「書庫エントランス」（1タップ再開バー・館ゲートカード・ローカルZIP導線）、館別照明ダークテーマ、4要素シンプルヘッダー（⌂ エントランス・🔍 検索・↻ 同期・⚙ 設定）、図書館パンくず、手動Drive同期、6軸五十音/多軸ソート＆10msインクリメンタル複合検索、館スコープチップ連動🔍検索ダイアログ（スマート棚保存/編集対応）、コレクションピルバー＆棚管理モーダル、シリーズカードグリッド、ビューポート優先表紙WebP抽出、およびTR-01/TR-02a/TR-02b/TR-03/TR-05/TR-08/TR-09・階層戻る制御仕様の正本"
status: "Review (#127)"
updated: "2026-12-01"
tags:
  [
    feature,
    bookshelf,
    scr-01,
    entrance,
    wing-theme,
    series-grid,
    sorting,
    search,
    collections,
    smart-collection,
    modal,
    cover,
    webp,
    local-zip,
    saf,
    reading-progress,
    google-drive,
    drive-sync,
    ui,
  ]
related_specs:
  - docs/index.md
  - docs/specs/requirements.md
  - docs/specs/architecture.md
  - docs/specs/db-schema.md
  - docs/specs/screen-transitions.md
  - docs/specs/engine/cover-extraction.md
  - docs/specs/features/series-detail.md
  - docs/specs/features/reader.md
  - docs/specs/features/settings.md
  - docs/specs/providers/google-drive.md
  - docs/specs/providers/filename-parser.md
  - docs/specs/providers/metadata-api.md
  - docs/guidelines/testing.md
related_tests:
  - scripts/android-build-config.test.ts
  - src/App.test.tsx
  - src/features/bookshelf/BookshelfCollectionBar.test.tsx
  - src/features/bookshelf/BookshelfPage.test.tsx
  - src/features/bookshelf/BookshelfHeader.test.tsx
  - src/features/bookshelf/BookshelfSearchModal.test.tsx
  - src/features/bookshelf/BookshelfToolbar.test.tsx
  - src/features/bookshelf/CollectionManagerModal.test.tsx
  - src/features/bookshelf/DriveSetupBanner.test.tsx
  - src/features/bookshelf/DriveSyncEmptyState.test.tsx
  - src/features/bookshelf/LibraryBreadcrumbBar.test.tsx
  - src/features/bookshelf/LibraryLocalArchiveCard.test.tsx
  - src/features/bookshelf/LibraryQuickResumeBar.test.tsx
  - src/features/bookshelf/LibraryWingGateList.test.tsx
  - src/features/bookshelf/LocalArchiveEmptyState.test.tsx
  - src/features/bookshelf/RecentLocalHistorySection.test.tsx
  - src/features/bookshelf/SeriesCard.test.tsx
  - src/features/bookshelf/SeriesGridSection.test.tsx
  - src/features/bookshelf/bookshelfUiStateStore.test.ts
  - src/features/bookshelf/bookshelfViewModel.test.ts
  - src/features/reader/localReaderSessionStore.test.ts
  - src/shared/bookshelf/bookshelfSearchEngine.test.ts
  - src/shared/bookshelf/collectionFilterCodec.test.ts
  - src/shared/bookshelf/collectionEvaluation.test.ts
  - src/shared/bookshelf/seriesOrdering.test.ts
  - src/shared/bookshelf/wingTheme.test.ts
  - src/shared/sync/coverExtractionStateStore.test.ts
  - src/shared/sync/driveSyncStateStore.test.ts
  - src/shared/ui/CoverThumbnail.test.tsx
  - src/shared/ui/useModalFocusTrap.test.ts
  - src/shared/ui/useViewportVolumeObserver.test.ts
  - src/storage/repositories/collectionsRepository.test.ts
  - src/storage/repositories/readingProgressRepository.test.ts
  - src/storage/repositories/seriesRepository.test.ts
  - src/storage/repositories/volumesRepository.test.ts
  - src/diagnostics/diagnosticLogger.test.ts
  - test/vrt/vrt.spec.ts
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
---

# 仮想本棚ホーム画面仕様書（`SCR-01`: Bookshelf）

本ドキュメントは、ExLibris のホーム画面 **`SCR-01`（ルートパス `/`）** に関する機能仕様・UI コンポーネント構成・受け入れ条件（`AC-BS-xx`）の正本（Single Source of Truth）です。Phase 3〜`v0.3` で構築したローカル ZIP オープン導線・閲覧履歴・Google Drive 同期連携・表紙 WebP 自動抽出・6 軸五十音ソート・10ms 複合検索ダイアログ・カスタム/スマートコレクション基盤の上に、`v0.4 [1/3]`（`#127`）で **深夜の個人書庫ダークテーマ・4 要素シンプルヘッダー・第 0 層「書庫エントランス」（「さっき読んでいた本」1 タップ再開バー・`driveSyncRoots` 単位の「館」ゲートカード一覧・ローカル書庫導線）・館内照明テーマ＆パンくず・検索スコープチップ連動・館内 ↔ エントランス階層戻る制御** を統合します。

> [!NOTE]
> `v0.4 [1/3]`（`#127`）で第 0 層「書庫エントランス」と館メタ基盤を導入した上で、続く `v0.4 [2/3]`（`#128`）で館内ビューを 90°回転集密書架・左右 2 分割ナビ・階層ダイブ（L1↔L2）へ進化させ、`v0.4 [3/3]`（`#129`）で棚板平置き上下スクロール＆仮想化（`HO-15`）・検索からの「棚へ →」ワープを完成させます（[requirements.md §4](../requirements.md#4-全機能カタログとマイルストーン割当マトリクス)）。

---

## 1. 画面責務とレイアウト構成（`v0.1` 〜 `v0.4 [1/3]`）

1. **テーマ・シェル・館別照明トーン（`wingTheme`）**:
   - 深夜の個人書庫ダークテーマ（ラジアル深紺グラデーション背景・真鍮アクセント `--brass: #d9a05b`）。下部タブバーは配置しない。
   - ルートコンテナに `data-wing-mode="entrance" | "wing" | "all-filtered"` および `data-wing-theme="amber" | "emerald" | "sapphire" | "rose" | "violet"`（CSS カスタムプロパティ `--wing-accent` / `--wing-light`）を設定し、L0 エントランスおよび全館絞り込み時は標準アンバー照明、館内（`wing`）入室時は当該ルートフォルダに設定された `themePreset` の照明トーンへ切り替える。
2. **上部ヘッダー領域（`BookshelfHeader`：4 要素シンプル構成 / `v0.4 [1/3]` 刷新）**:
   - 左側: 真鍮エンブレム（`Ex`）＋ アプリ名（`ExLibris`）＋ バージョンバッジ（`data-testid="app-version"`, `vX.Y.Z`：`package.json` 由来の `APP_VERSION`）。
   - 右側アクション群（縦画面でもスッキリ収まる以下の **最大 4 要素のみ** に限定する。診断ログコピーは `SCR-04` `/settings` の `DiagnosticsSection` へ一本化し、ローカル ZIP オープン導線は L0 エントランス下部カードおよび空状態カードへ配置する）:
     - **「⌂ エントランス」復帰ボタン**（`data-testid="header-entrance-button"` / `v0.4 [1/3]` 新設）：館内（`viewMode.kind === "wing"`）または全館横断絞り込み（`viewMode.kind === "all-filtered"`）表示中のみ表示し、L0 エントランス表示中および空状態（分岐 B / C）では非表示とする。押下で L0 エントランス（`viewMode: { kind: "entrance" }`）へ復帰する。
     - **検索ボタン（🔍）**（`data-testid="header-search-button"`, `aria-label="蔵書を検索"` / `v0.3 [3/4]`〜）：タップでモーダル型の蔵書検索ダイアログ（`BookshelfSearchModal`）を開く。有効な Drive シリーズが 1 件以上存在するとき活性（`canSearch === true`）、0 件時は `disabled` とする。メイン本棚へフィルタ適用中（`hasActiveFilter === true`）は視覚的なアクティブインジケータを表示する。
     - **「同期」ボタン（↻）**（`data-testid="header-sync-drive-button"`）：手動で `DriveSyncEngine.sync()`（初回または未同期ルート追加時は自動フルスキャン、2 回目以降は `changes.list` 増分差分同期）を起動する。`driveSetupState.kind === "ready" && syncPhase !== "syncing"` のとき活性とし、未連携・有効ルート 0 件・初期確認中・同期実行中は `disabled` とする（同期実行中はスピナーおよび `"同期中..."` ラベルを表示）。**アプリ起動時や画面遷移時の自動バックグラウンド同期は行わず、明示操作時のみ Drive API 通信を実行する（`NFR-03`）**。
     - **「設定」ボタン（⚙）**（`data-testid="header-settings-button"`、押下時に現在表示モード・スクロール位置を保存して `/settings` へ `TR-03` 遷移）
   - **システムバー非重複・セーフエリア＆タッチ応答保護**:
     - Android Edge-to-Edge 環境で OS ステータスバー／ノッチと重なってタップ操作が阻害されないよう（`screen-transitions.md §1` の WebView マージン設定と併用）、`<header>` には `paddingTop: "calc(1rem + env(safe-area-inset-top, 0px))"` を設定してセーフエリア上余白を確保し（`env(..., 0px)` が `0px` の環境では上下 `1rem` を維持）、アクションボタンへ `touch-manipulation` を付与する。
3. **Google Drive 段階別セットアップバナー（`DriveSetupBanner` / `v0.2 [1/4]`〜）**:
   - `BookshelfPage` マウント時および `GoogleAuthBridge.subscribeSession` 変化時に、`GoogleAuthBridge.getSession()` と `DriveSyncRootsRepository.countEnabled()` を参照して以下の 3 状態を切り替える（初期非同期確認中 `"loading"` および完了済み `"ready"` では `null` を返して非表示とする）：
     - **① 未連携状態（`"unauthenticated"`）**: Google Drive ストリーミング連携の案内と **「設定を開いて連携する」ボタン**（`data-testid="drive-setup-banner-cta"`, `TR-03`）を表示する（過去に同期済みのローカル蔵書が IndexedDB に残っている場合も、オフライン蔵書閲覧を維持しつつ上部に本バナーを表示する）。
     - **② 連携済み・有効ルートフォルダ 0 件状態（`"no-roots"`）**: 連携中メールアドレスと「マンガ保管ルートフォルダが未設定です」の案内および **「フォルダを設定する」ボタン**（`data-testid="drive-setup-banner-cta"`, `TR-03`）を表示する。
     - **③ 準備完了状態（`"ready"`：連携済み かつ 有効ルートフォルダ 1 件以上）**: バナーを非表示（`null`）とする。
4. **仮想本棚データ解決・初回ローディング境界・メイン領域の 3 分岐と第 0 層「書庫エントランス」（`NFR-03` ローカル IndexedDB 完結）**:
   - マウント時および共有同期ストア（`driveSyncStateStore.completedSyncCount`）の更新時に、ネットワーク通信ゼロで `DriveSyncRootsRepository.listActive()`（`enabled === 1` の有効ルート一覧 `activeRoots`［館メタ設定 `displayName` / `iconPreset` / `themePreset` 含む］および集合 `enabledRootIds`）→ `VolumesRepository.listVisibleByEnabledRoots(enabledRootIds)` → `SeriesRepository.listActive()` → `ReadingProgressRepository.listByVolumeIds(...)` を結合し、有効巻を 1 冊以上持つシリーズ一覧 `visibleSeries`（`publisher`・`label`・`tags`・`rootFolderIds` 含む）を構築する。
   - **初回読込中ローディング境界（エンプティ画面チラつき防止）**: `initialSnapshot === undefined` での通常マウント直後、初回 IndexedDB 本棚読込または Drive 連携状態解決が未完了の間（`!isShelfDataSettled || driveSetupState.kind === "loading"`）は `DriveSyncEmptyState` や `LocalArchiveEmptyState` を先行表示せず、控えめなローディング表示（`data-testid="bookshelf-loading"`）を描画し、解決完了後に以下の 3 分岐へ遷移する（`initialSnapshot` 指定時や `initialDriveSetupState` のみ指定時のテスト・Storybook 決定論注入もサポートする）。
   - **全分岐共通の Web D&D フィードバック ＆ アラート表示**:
     - `<main data-drag-active={String(isDragActive)}>` 領域全体は常時 Web ドラッグ＆ドロップ対応ドロップゾーンとし、ファイルドラッグ中（`isDragActive === true`）は分岐 A / B / C いずれにおいても視覚的ハイライト枠（および分岐 B / C・L0 ローカル書庫カードではドラッグ強調）を表示する。
     - 対応外拡張子（`.zip` / `.cbz` 以外）が選択またはドロップされた場合は遷移せず、`diagnosticLogger.warn("bookshelf", ...)` へ記録した上でインライン警告メッセージ（`role="alert"`, `data-testid="local-zip-error"`）を表示する（`LocalArchiveEmptyState` 非表示の分岐 A / B でも `<main>` 上部に同 `data-testid="local-zip-error"` アラートを表示する）。
     - 手動同期が失敗して `driveSyncStateStore.errorMessage !== null` となった場合の同期エラーアラート（`role="alert"`, `data-testid="bookshelf-sync-error"`）も、分岐 A の館内/`all-filtered` では `BookshelfToolbar` 内、分岐 A の L0 エントランスおよび分岐 B・分岐 C（同期中の `401 UNAUTHORIZED` 等で `driveSetupState.kind` が `"ready"` → `"unauthenticated"` へ遷移した場合を含む）では `<main>` 上部またはカード内に継続表示し、認証失効やレイヤー切替でエラー通知が消失しないようにする。
   - **分岐 A：有効な Drive シリーズが 1 件以上存在する場合（`isShelfDataSettled && visibleSeries.length > 0`）**:
     - `bookshelfUiStateStore.viewMode` に応じて以下の 3 ビューを切り替える（**有効な `driveSyncRoots` が 1 件のみの場合でも初期状態は `kind: "entrance"` 第 0 層「書庫エントランス」とする**）：
       1. **第 0 層「書庫エントランス」ビュー（`viewMode.kind === "entrance"` / `data-testid="library-entrance-view"`）**:
          - **「さっき読んでいた本（1 タップ再開）」バー（`LibraryQuickResumeBar` / `data-testid="library-quick-resume-bar"`）**: エントランス最上部に配置する。有効シリーズのうち `lastReadAt !== null` かつ最新閲覧順で最初に「読書中最新巻（`kind === "continue"`：進捗 `%` 表示＋`▶ 続き`）」または「前巻読了直後の未読次巻（`kind === "next"`：`▶ 次巻`）」を持つ 1 冊を表示し、タップで直接 `/read/volume/:volumeId`（`TR-02b`）を起動する。全シリーズ未閲覧または閲覧済みシリーズがすべて全巻読了済みの場合は非表示（`null`）とする。
          - **館ゲートカード一覧（`LibraryWingGateList` / `data-testid="library-wing-gate-list"`）**: 見出し「書庫エントランス」＋全館蔵書バッジ（`全 ${totalSeriesCount} 作品 / ${totalVolumeCount} 冊`）の下に、有効な `driveSyncRoots`（`activeRoots`）ごとにゲートカード（`data-testid="library-wing-gate-card"`, `data-root-folder-id={folderId}`）を表示する。各カードは `themePreset` の上端トップライト＆発光枠、当該館所属シリーズの `"lastReadDesc"` 上位最大 3 作品の重なりミニ表紙プレビュー、アイコン＋館表示名（未設定時は `folderName`）、`${seriesCount} 作品 / ${volumeCount} 冊`（新規追加直後の未同期 0 冊ルートも `0 作品 / 0 冊` として表示）、`Root: ${folderName}` を備え、タップで当該館（`viewMode: { kind: "wing", rootFolderId }`）へ入館する。
          - **L0 可視表紙の優先抽出**: `LibraryQuickResumeBar` および `LibraryWingGateList` 上で `coverStatus === "pending"` の表紙サムネイルにも `data-cover-volume-id={volume.id}` を付与し、L0 滞在中のまま `useViewportVolumeObserver`（`viewport-high`、`scanKey` により L0 ↔ 館内切替時も確実再走査）で即時優先抽出・インプレース反映を行う。
          - **下部ローカル書庫エリア**: ゲート一覧の下部に、控えめな **「端末内の ZIP / CBZ を開く」導線カード（`LibraryLocalArchiveCard`：`data-testid="open-local-zip-button"`）** および `local:*` 履歴が 1 件以上ある場合の **`RecentLocalHistorySection`** を配置する。
       2. **館内ビュー（`viewMode.kind === "wing"`：`#128` 導入前の館別スコープ表示）**:
          - 選択館の `themePreset` 照明トーンを適用し、ヘッダー直下に **図書館パンくずバー（`LibraryBreadcrumbBar` / `data-testid="library-breadcrumb-bar"`：`エントランス` ボタン `data-testid="breadcrumb-entrance-button"` ＋ `›` ＋ `${icon} ${resolvedName}`）** を表示する。
          - 当該館に有効巻を持つシリーズ（`item.rootFolderIds.includes(rootFolderId)`）のみを母集団とする。当該館の蔵書自体が 0 冊（追加直後の未同期館への入館時）の場合は館内に `DriveSyncEmptyState` を表示し、1 件以上ある場合は **`BookshelfCollectionBar` ＋ `BookshelfToolbar` ＋ `SeriesGridSection`**（選択コレクション × `appliedFilter` の AND 評価結果が 0 件時は `data-testid="bookshelf-filter-empty-state"`）を表示する。館内ビューでは `RecentLocalHistorySection` は非表示とする。
       3. **全館横断絞り込みビュー（`viewMode.kind === "all-filtered"`）**:
          - `BookshelfSearchModal` で館スコープ `全館`（`rootFolderId === null`）のまま「本棚に適用」した際に表示する。パンくずバー（`エントランス › 🔍 全館絞り込み`）の下に全館母集団に対する `BookshelfCollectionBar` ＋ `BookshelfToolbar` ＋ `SeriesGridSection` を表示し、L0 起点（`returnToEntranceOnClear === true`）で「絞り込み解除」した際はフィルタ解除と同時に L0 エントランスへ自動復帰する。
   - **分岐 B：有効な Drive シリーズが 0 件 かつ Drive 準備完了状態（`isShelfDataSettled && visibleSeries.length === 0 && driveSetupState.kind === "ready"`）**:
     - **`DriveSyncEmptyState`**（`data-testid="drive-sync-empty-state"`）を表示する：「マンガ保管フォルダが設定されています。同期を実行して本棚を作成してください」の案内、プライマリ **「今すぐ同期」ボタン**（`data-testid="empty-state-sync-drive-button"`、同期中はスピナー＆`disabled`）、およびサブ導線の **「ローカル ZIP を開く（.zip / .cbz）」ボタン**（`data-testid="open-local-zip-button"`）を配置する（下部に `local:*` 履歴が 1 件以上あれば `RecentLocalHistorySection` を表示する）。
   - **分岐 C：有効な Drive シリーズが 0 件 かつ 未連携／ルート未設定（`isShelfDataSettled && visibleSeries.length === 0 && driveSetupState.kind !== "ready" && driveSetupState.kind !== "loading"`）**:
     - 従来通り `LocalArchiveEmptyState`（`data-testid="bookshelf-empty"`、目立つ **「ローカル ZIP を開く（.zip / .cbz）」ボタン** `data-testid="open-local-zip-button"` 付き）＋ `RecentLocalHistorySection`（1 件以上時）を表示する。
5. **本棚ツールバー・6 軸五十音/作者ソート・アクティブフィルタ表示・シリーズカードグリッド・表紙自動抽出連携（`BookshelfToolbar` / `SeriesGridSection` / `SeriesCard`）**:
   - **`BookshelfToolbar`（`data-testid="bookshelf-toolbar"`）**:
     - 蔵書件数表示（`data-testid="bookshelf-series-count"`）：通常時は `全 ${totalSeriesCount} 作品 / ${totalVolumeCount} 冊`、コレクションまたは検索フィルタ適用時は `絞り込み中: ${filteredSeriesCount} / 全 ${totalSeriesCount} 作品（${filteredVolumeCount} / ${totalVolumeCount} 冊）` を表示する。
     - **アクティブフィルタ条件チップ ＆ 解除導線**（`hasActiveFilter === true` 時のみ表示）：`data-testid="bookshelf-active-filters"` 内に適用中の条件チップ（キーワード、読書状態、選択タグ。館スコープ自体は `LibraryBreadcrumbBar` で表示されるため `BookshelfPage` 上の `appliedFilter.rootFolderId` は常に `null` へ正規化し、単体 Story / UT で `rootFolderId` が直接渡された場合のみ `館: ${resolvedName}` チップを描画する）および **「絞り込み解除」ボタン**（`data-testid="bookshelf-clear-filter-button"`）を表示する。
     - 最終同期日時表示（`data-testid="bookshelf-last-synced"`：`driveSyncStateStore.lastSyncedAt` が存在する場合は `Asia/Tokyo` 固定タイムゾーン `YYYY/MM/DD HH:mm` 形式で表示、未実行時は `"未同期"`、同期完了直後は結果件数サマリを併記、同期失敗時は `role="alert"` `data-testid="bookshelf-sync-error"` を表示）
     - **表紙抽出コンパクトステータス＆再試行導線**（`v0.2 [4/4]`〜）：
       - 全有効巻の表紙抽出が完了かつエラー 0 件（`pendingCount === 0 && errorCount === 0`）の通常時は非表示とし、ツールバーをスッキリ保つ。
       - `pendingCount > 0` または `errorCount > 0` のときのみ、ステータス行（`data-testid="bookshelf-cover-status"`）を表示する：`pendingCount > 0` 時は進捗テキスト（例: `表紙抽出中: ${readyCount} / ${totalCount} 冊`、バックオフ・一時停止中は状態併記）、`errorCount > 0` 時はエラー件数（`表紙未取得: ${errorCount} 冊`）と **「再試行」ボタン**（`data-testid="bookshelf-retry-failed-covers-button"`：Google 連携済み かつ 非同期実行中のとき活性、`coverExtractionScheduler.retryFailedCovers()` を実行）を並置する。
     - **6 軸五十音/多軸ソート切替セレクト**（`<select data-testid="bookshelf-sort-select" aria-label="並び順">` / `v0.3 [3/4]`〜）：選択状態は `bookshelfUiStateStore.sortOrder`（オンメモリ）で保持する。日本語五十音比較は `Intl.Collator("ja", { sensitivity: "base", numeric: true })`（清音/濁音/半濁音/小書き仮名・数値自然順対応）に統一し、以下の 6 軸を決定論的タイブレーク付きで提供する（`publishedDate` 発売日ソートは現行スキーマ対象外）：
       1. **`"lastReadDesc"`（最近読んだ順：初期値）**: `series.lastReadAt` が非 `null` のシリーズを先に `lastReadAt` 降順で並べ、未読シリーズ（`lastReadAt === null`）は後ろに回して最新追加日時（所属有効巻の最大 `addedAt`、同値時 `series.addedAt`）降順 → `titleAsc` タイブレーク。
       2. **`"addedDesc"`（追加日順）**: 所属有効巻の最大 `addedAt`（同値時 `series.addedAt`）降順 → `titleAsc` タイブレーク。
       3. **`"titleAsc"`（五十音順（あ→ん））**: `series.titleReading` 五十音昇順 → `series.title` 五十音昇順 → `seriesId` 昇順。
       4. **`"titleDesc"`（五十音逆順（ん→あ））**: `series.titleReading` 五十音降順 → `series.title` 五十音降順 → `seriesId` 昇順。
       5. **`"authorAsc"`（作者順（あ→ん））**: 先頭非空著者（`authors.find((author) => author.trim().length > 0)?.trim() ?? ""`）の五十音昇順（著者未設定シリーズは常に末尾） → `titleAsc` タイブレーク。
       6. **`"volumeCountDesc"`（巻数が多い順）**: 所属有効巻数（`visibleVolumes.length`）降順 → `titleAsc` タイブレーク。
   - **`SeriesCard`（`data-testid="series-card"`, `data-series-id={item.seriesId}`）とビューポート優先抽出・インプレース反映**:
     - **代表表紙サムネイル（`CoverThumbnail`）**: `series.representativeVolumeId` が所属有効巻内に存在する場合はその巻、なければ所属有効巻の先頭巻（`visibleVolumes[0]`）を採用する。`coverStatus === "ready" && coverBlob !== null` の場合は `URL.createObjectURL(coverBlob)` 画像（`loading="lazy"`, `decoding="async"`）を表示し（アンマウント・Blob 変化時に `URL.revokeObjectURL` 必須）、それ以外はタイトル・巻数バッジ付きのプレースホルダ（`coverStatus === "error"` 時は `"取得失敗"` バッジ `data-testid="cover-thumbnail-error-badge"` 付き）を表示する。
     - **`IntersectionObserver` 昇格とインプレース差分反映（L0 クイック再開バー・レイヤー切替時再走査・再試行時の `"pending"` 復帰含む）**: L0 エントランスの `LibraryQuickResumeBar` 対象巻・`LibraryWingGateList` 3 冊プレビュー代表巻および館内/全館一覧の `SeriesCard` 代表表紙巻のうち `coverStatus === "pending"` の要素には `data-cover-volume-id={volume.id}` を付与し、`useViewportVolumeObserver`（`IntersectionObserver` `rootMargin: "200px 0px"`、未定義環境は no-op、`pending` 対象集合およびレイヤー識別子 `scanKey` の変化に追従して監視要素を再走査・完了 ID を除外）で可視集合を `coverExtractionScheduler.setViewportVolumeIds("bookshelf", visibleIds)` へ通知して `viewport-high` で即時優先抽出させる。`BookshelfPage` は `subscribeVolumeUpdated` で `"pending" | "ready" | "error"` の更新通知を受け取り、IndexedDB 全件再取得を行わず該当 `representativeVolume.id` または `quickLaunchVolume.id`（2 巻目以降の読書中巻・未読次巻を含む）を持つ `BookshelfSeriesCardItem` のみをインプレース更新する（再試行時は即座に `"pending"` 表示＋`data-cover-volume-id` 付与へ復帰して画面内要素が `viewport-high` へ再昇格し、かつ他要素の `Blob` 参照変化による `ObjectURL` 再生成チラつきを防ぐ）。
     - **カード情報**: 作品タイトル、著者名（存在時 1 行省略）、所持巻数バッジ（`全 ${volumeCount} 巻`）、およびシリーズ読書ステータスバッジ（`data-testid="series-read-status"`：全有効巻未読＝`未読`、全有効巻読了＝`読了`、それ以外＝`読書中 (${completedCount}/${volumeCount})`）。
     - **カード本体タップ（`data-testid="series-card-open-detail"` → `TR-01`）**: 所持巻数が 1 冊か複数冊かを問わず、現在の `window.scrollY` を `bookshelfUiStateStore` に保存し、`clearSeriesDetailScroll()` で過去の未消費詳細スクロール状態をクリアした上で `/series/:seriesId`（`SCR-02`）へ遷移する。
     - **カード上のクイック起動ボタン（`data-testid="series-card-quick-read"` → `TR-02b`）**: クリックバブリングを抑止（`stopPropagation`）し、全シリーズカードに配置する。対象巻は以下の決定論的優先順位（`resolveQuickLaunchVolume`）で選び、`window.scrollY` を保存し `coverExtractionScheduler.pause("reader")`・`metadataRequestController.pause("reader")`・`metadataEnrichmentScheduler.pause("reader")` を同期実行した上で起点 `readerOrigin: "bookshelf"` として `/read/volume/:volumeId`（`SCR-03`）を直接開く：
       1. 所属有効巻のうち `readStatus === "reading"` が 1 冊以上ある場合：`lastReadAt` が最大の巻（同値時は巻順先頭）、ラベル **`「続きを読む (${volumeLabel})」`**。
       2. `"reading"` が無く未読了（`"unread"` または進捗未保存）の巻がある場合：巻順先頭の未読了巻、ラベルは既読了巻 0 冊なら **`「読む (${volumeLabel})」`**、1 冊以上なら **`「次を読む (${volumeLabel})」`**。
       3. 全有効巻が `"completed"` の場合：巻順先頭巻（`visibleVolumes[0]`）、ラベル **`「最初から読む」`**。
6. **10ms インクリメンタル複合検索エンジン ＆ 館スコープチップ連動 🔍 検索ダイアログ（`bookshelfSearchEngine` / `BookshelfSearchModal` / `v0.3 [3/4]`〜`v0.4 [1/3]`）**:
   - **複合検索条件契約（`BookshelfFilterCriteria`：`#126` スマートコレクション共有型）**:
     - `query: string`：NFKC・カタカナ→ひらがな統一・小文字化・空白正規化（`textNormalization.ts` 基盤）の上、スペース区切り全トークン **AND 一致**。検索対象フィールドは `title`・`titleReading`・`authors`・`publisher`・`label`・`tags`（`synopsis`・`rawFileName` はノイズ防止および高速化のため除外）。
     - `rootFolderId: string | null`：`null` で全館（全有効ルート）対象、個別 `folderId` 指定時は当該館（ルート）に有効巻を 1 冊以上持つシリーズ（複数ルート跨ぎ含む）を一致とする。
     - `readStatus: "all" | ReadStatus`：`"all"` / `"unread"` / `"reading"` / `"completed"`。
     - `tags: readonly string[]`：選択した全タグを含むシリーズのみ一致（**複数選択 AND 結合**）。
   - **事前構築検索インデックス（`SeriesSearchIndex` / `NFR-03`・`HO-14`）**:
     - `BookshelfPage` は `useMemo` で `buildSeriesSearchIndex(seriesItems)` を構築し、各シリーズの正規化済み単一検索文字列 `searchableText`・`rootFolderIdSet`・`tagSet` を保持する。入力キーストロークごとの検索＋6 軸ソート（`searchAndSortSeries`）およびコレクション評価（`filterSeriesByCollectionAndCriteria`）はネットワーク通信ゼロかつ 5,000 冊（500 シリーズ × 10 巻）規模でも **50ms 以内（目標 10ms 台）** で完了する。
   - **ハイブリッド型検索ダイアログ（`BookshelfSearchModal`）**:
     - `role="dialog"`, `aria-modal="true"`, `useModalFocusTrap`（`useLayoutEffect`＋`fallbackFocusRef`＋参照カウント付き背面スクロールロック：`html`/`body` へ `overflow: hidden`・`overscrollBehavior: none` を適用し、全モーダル閉鎖時に元のインラインスタイルへ復元）を備え、表示中は `BookshelfPage` の背面コンテンツラッパーへ `inert={isAnyModalOpen}` を設定し、`AppShell` の `onRegisterModalBack` へ閉鎖ハンドラを登録する（保存中 `isSavingSmartCollection === true` は優先度 1 ブロック、非保存時は `Escape`・バックドロップクリック・Android ハードウェア戻る優先度 2 で閉鎖）。バックドロップへ `touch-none`、ダイアログ `<section>` へ `max-h-[88dvh]`・`overflow-hidden`・`overscroll-contain`、ヘッダー／検索条件／結果件数／エラー・スマート棚保存フォーム／フッターへ `shrink-0`、結果リスト領域へ `min-h-0 flex-1 overflow-y-auto overscroll-contain` を適用し、大量タグやモバイルソフトウェアキーボード展開時でもダイアログ外へのあふれや背面スクロール貫通を防止する。
     - キーワード入力（`data-testid="bookshelf-search-input"`＋クリアボタン：`enterKeyHint="search"` を付与し、IME 非変換中の `Enter` キー押下時に `blur()` でソフトウェアキーボードを閉じて結果一覧を即時操作可能とする）、**館スコープ切替チップ群**（`role="group" aria-label="館スコープ"`, `data-testid="bookshelf-search-wing-chips"` / `v0.4 [1/3]` 刷新：`全館` チップ `data-testid="bookshelf-search-wing-chip-all"` ＋ 各有効館チップ `data-testid="bookshelf-search-wing-chip"`［`${icon} ${resolvedName}` 表示］。`criteria.rootFolderId !== null` かつ `activeRoots` に一致 ID がない失効ルート保持時は先頭に警告チップ `無効または未登録の館（${criteria.rootFolderId}）` `data-testid="bookshelf-search-wing-chip-missing"` を描画して現在値を可視化しつつ `全館`・他館への再選択を保証）、読書状態チップ、利用可能タグ複数選択チップ（`criteria.tags` に現在の `availableTags` へ存在しない失効・未存在タグが含まれる場合は重複排除の上でタグフィルタ先頭に選択済みチップ `#${tag}（該当なし）` として表示してタップで個別解除可能とし、`missingSelectedTags` と `availableTags` の合計が 1 件以上のとき `role="group" aria-label="タグフィルタ"` を表示する。領域へ `max-h-24 overflow-y-auto overscroll-contain` を適用して数十〜数百件のタグでも独立スクロール内に収め結果一覧とフッターを押し出さない）を提供する。
     - インクリメンタル結果リストは DOM 負荷対策として **上位 50 件上限**（`SEARCH_MODAL_MAX_PREVIEW_ITEMS = 50`）とし、各結果行（`data-testid="bookshelf-search-result-item"`）から直接 **シリーズ詳細遷移（`TR-01`）** および **クイックリーダー起動（`TR-02b`）** を実行できる。50 件超過時は `data-testid="bookshelf-search-overflow-notice"` で、通常モード時は「他 ${totalCount - 50} 件の結果があります。『本棚に適用』で全件確認できます」、スマート棚編集モード時（`isEditMode === true`）は「他 ${totalCount - 50} 件の結果があります。『スマート棚を更新』してピル選択すると本棚で全件確認できます」と案内し、0 件時は `data-testid="bookshelf-search-empty"` を表示する。
     - フッターの **「条件をリセット」** でダイアログ条件を `EMPTY_BOOKSHELF_FILTER_CRITERIA`（`hasSearchDraftEdits: false`）へ初期化し、**「本棚に適用」** で `criteria.rootFolderId !== null` 時は `enterWing(criteria.rootFolderId, criteria)` により当該館へ入館（館スコープ自体は `viewMode` とパンくずで表現し、`appliedFilter` は `{ ...criteria, rootFolderId: null }` へ正規化するため他条件が無ければフィルタ未適用状態で入館）、`criteria.rootFolderId === null` 時は `enterAllFiltered(criteria, viewMode.kind === "entrance")` により全館横断絞り込みビューへ切り替えてダイアログを閉じる（`window.scrollTo(0, 0)`）。
     - **スマートコレクション保存 ＆ 条件編集モード（`v0.3 [4/4]` 新設）**:
       - 通常モード時：フッターに **「スマート棚として保存」ボタン**（`data-testid="bookshelf-search-save-smart-button"`）を配置する（`hasActiveBookshelfFilter(criteria) && !isSavingSmartCollection` 時のみ活性、空条件保存不可）。押下で名称入力インラインフォーム（`data-testid="bookshelf-search-smart-name-input"`, 保存確定 `data-testid="bookshelf-search-smart-save-confirm-button"`, キャンセル）を展開し、保存成功時にピルバーへ即時反映してダイアログを閉じる（バリデーション/DB エラー時は `role="alert"` `data-testid="bookshelf-search-smart-error"` を表示）。
       - 編集モード時（`editingSmartCollection` 指定時：`CollectionManagerModal` の「条件を編集」または破損スマート棚の 0 件案内内「条件を編集」から起動）：
         - `CollectionManagerModal` から起動する際は `CollectionManagerModal` を閉じて `BookshelfSearchModal`（編集モード）を **単一モーダルとして排他表示** する（2 つの `useModalFocusTrap` を同時マウントしない）。
         - 編集対象条件は `bookshelfUiStateStore.searchDraftFilter` を汚染しない独立ローカル状態 `editingSmartCriteria`（有効スマート棚は `parsedCriteria`、破損スマート棚は `EMPTY_BOOKSHELF_FILTER_CRITERIA` で初期化）で保持し、プレビュー評価は常に全有効シリーズ（`seriesItems`）を母集団とする。
         - ヘッダーに編集中スマート棚名バナーを表示し、フッターは **「本棚に適用」「スマート棚として保存」を非表示** とし、**「条件をリセット」** と **「スマート棚を更新」ボタン**（`data-testid="bookshelf-search-update-smart-button"`、`hasActiveBookshelfFilter(criteria) && !isSavingSmartCollection` 時活性）を表示して既存スマートコレクションの `smartFilterJson` を上書き保存する。
         - 編集モードの閉鎖（閉じるボタン・`Escape`・バックドロップ・優先度 2 戻る）および「スマート棚を更新」完了時は **全モーダルを閉鎖（`editingSmartCollection = null`）** し、`fallbackFocusRef` によりフォーカスを `BookshelfCollectionBar` の「棚を管理」ボタン（`manageButtonRef`）へ復帰する（通常検索モード閉鎖時は `BookshelfHeader` の検索ボタン `searchButtonRef` へ復帰）。
   - **フィルタ初期スコープ連動・レイヤー切替時リセット・解除および失効ルート正規化ルール**:
     - ダイアログ起動時（通常モード）：同一レイヤー内で下書き未編集（`!hasSearchDraftEdits`）の場合、`defaultRootFolderId = viewMode.kind === "wing" ? viewMode.rootFolderId : null` とし、`searchDraftFilter` を `{ ...appliedFilter, rootFolderId: defaultRootFolderId }`（`hasSearchDraftEdits: false`）へ同期する。これにより、館内で 🔍 を開いて適用せずに閉じた後、L0 エントランスへ戻るか別館へ移って再度開いても旧館スコープが固着せず、常に現在のレイヤー（L0/`all-filtered`＝`全館`、館内＝`現在の館`）へ初期連動する（同一レイヤー内で条件を変更した下書き `hasSearchDraftEdits === true` がある場合はそのまま再開する）。
     - レイヤー切替および「絞り込み解除」実行時：ゲートカード選択による `enterWing(rootFolderId)` および L0 への復帰 `returnToEntrance()`（ヘッダー `⌂ エントランス`・パンくず・`Escape`・優先度 4.5 戻る）実行時は、レイヤー切替に伴い `appliedFilter`・`searchDraftFilter`・`hasSearchDraftEdits` をクリアする（`SCR-02` / `SCR-03` / `SCR-04` との画面往復 `TR-05` / `TR-08` / `TR-09` で同一有効レイヤーへ復帰する場合は保持・復元）。ツールバーまたはフィルタ 0 件案内からの「絞り込み解除」実行時も `resetSearchFilters()` により `appliedFilter`・`searchDraftFilter`・`hasSearchDraftEdits` をリセットする（`viewMode.kind === "all-filtered" && viewMode.returnToEntranceOnClear` の場合は同時に `returnToEntrance()` で L0 エントランスへ復帰する。選択中コレクションは維持し、コレクション解除はピルバーの `すべて` で行う）。
     - `SCR-04` でのルート無効化・削除後に `TR-09` 復帰した場合などの整合性維持のため、`loadShelfData()` 完了時に `activeRoots` に存在しない `rootFolderId` が `viewMode`（`kind === "wing"`）に設定されていた場合は `returnToEntrance()` で L0 エントランスへ自動フォールバック（`appliedFilter`・`searchDraftFilter` もクリア）し、L0 や有効館滞在中に `searchDraftFilter`（または `appliedFilter`）に設定されていた場合は該当側の `rootFolderId` のみを `null`（全館）へ自動リセットする（他条件 `query`/`readStatus`/`tags` は維持）。一方、スマートコレクションの `smartFilterJson` に保存された失効 `rootFolderId` はユーザー定義条件を勝手に書き換えず 0 件評価とする。
7. **カスタム / スマートコレクションピルバー ＆ 棚管理モーダル ＆ AND 併用モデル（`BookshelfCollectionBar` / `CollectionManagerModal` / `v0.3 [4/4]` 新設）**:
   - **AND 併用モデル**: 館内（当該館母集団）または全館絞り込みビューにおいて、選択中コレクション（`selectedCollectionId`：`null` は「すべて」）を「棚スコープ」とし、その上で検索ダイアログの「本棚に適用（`appliedFilter`）」を重ねて **AND 結合** で絞り込める（`filterSeriesByCollectionAndCriteria`）。
   - **`BookshelfCollectionBar`（`data-testid="bookshelf-collection-bar"`）**:
     - 館内（蔵書 1 件以上）および全館絞り込みビューで `BookshelfToolbar` の直上に配置し、横スクロール可能なピル一覧を提供する：
       - `すべて` ピル（`data-testid="collection-pill-all"`, `aria-pressed={selectedCollectionId === null}`、現在の母集団における作品数バッジ付き）
       - 各アクティブコレクションピル（`data-testid="collection-pill"`, `data-collection-id={id}`, `data-collection-kind={kind}`, `aria-pressed={selectedCollectionId === id}`）：種別識別（手動/スマート）・名称・該当有効作品数バッジ（論理削除・無効ルート・有効巻 0 冊の非表示シリーズは除外）、破損スマート棚時は警告バッジ（`data-testid="collection-pill-broken-badge"`）を表示。
       - 右端に **「棚を管理」ボタン**（`data-testid="bookshelf-manage-collections-button"`, `touch-manipulation`）を配置し、`CollectionManagerModal` を開く。
   - **`CollectionManagerModal`（`v0.3 [4/4]` 新設）**:
     - `isOpen === false` 時は `null`（閉鎖 Story のみ `tags: ["skip-vrt"]` 許可）。`role="dialog"`, `aria-modal="true"`, `useModalFocusTrap`（`fallbackFocusRef`）を備え、保存中（`isSaving === true`）は優先度 1 ブロック、非保存時は `Escape`・バックドロップ・閉じるボタン・Android ハードウェア戻る優先度 2 で閉鎖する。
     - **新規手動コレクション作成フォーム**（`data-testid="collection-create-name-input"`, `data-testid="collection-create-submit-button"`）：1〜40 文字・アクティブ棚間の同名重複不可（NFKC＋空白正規化＋小文字化）。エラー時は `role="alert"` `data-testid="collection-manager-error"` を表示。
     - **登録済みコレクション一覧**（`data-testid="collection-manager-item"`, 0 件時は `data-testid="collection-manager-empty"`）：種別バッジ（`手動`/`スマート`）・該当作品数・破損スマート棚バッジ（`条件破損`）・↑/↓ 並び替えボタン（`data-testid="collection-move-up-button"` / `collection-move-down-button"`、`sortOrder` スワップ）・インラインリネーム・スマート棚のみ「条件を編集」ボタン（`data-testid="collection-edit-filter-button"`、`CollectionManagerModal` を閉じて `BookshelfSearchModal` を編集モードで単一起動）・削除ボタン（モーダル内インライン確認ステップ「本当に削除」`data-testid="collection-confirm-delete-button"` / 「キャンセル」を経て単一 `rw` トランザクションでカスケード論理削除。選択中コレクションを削除した場合は `selectedCollectionId = null` へ自動復帰）。
   - **破損 `smartFilterJson` ＆ プロトタイプ汚染耐性**: `parseSmartFilterJson` で `__proto__` / `constructor` / `prototype` を再帰拒否し `Object.prototype.hasOwnProperty.call` ホワイトリスト抽出を行う。破損スマート棚を検出した場合は DB から物理削除せず `diagnosticLogger.warn("bookshelf", ...)` へ記録し、0 件扱い＋破損バッジ表示として UI から修復（条件編集）または削除可能に保護する。
8. **最近のローカル閲覧履歴セクション（`data-testid="recent-local-history-section"` / `v0.1`〜）**:
   - `BookshelfPage` マウント時に `ReadingProgressRepository.listRecentLocal(10)` を取得し、**有効な `local:*` 履歴が 1 件以上存在する場合のみ**、分岐 A の **L0 書庫エントランス下部**（`LibraryLocalArchiveCard` 直下）および分岐 B / 分岐 C の下部に最新 10 件（`lastReadAt` 降順）を表示する（**0 件時および館内ビュー表示中は非表示** とする）。
   - ヘッダーに見出し「最近のローカル閲覧履歴」、案内文「同じ `.zip` / `.cbz` ファイルを再選択すると、前回のページから自動レジュームします」、および `local:*` レコードのみを一括消去する **「履歴をクリア」ボタン**（`data-testid="clear-local-history-button"`）を配置する。
   - 各履歴行（`data-testid="recent-local-history-item"`）には以下を配置する：
     - **再選択オープンボタン**（`data-testid="reopen-local-history-button"`）: タップすると隠し `<input type="file">` ピッカーを起動する。`rawFileName`（1行省略表示）、人間可読サイズ（`B` / `KB` / `MB` / `GB`）、ステータスバッジ（`readStatus === "completed"` は `読了`、`"reading"` は `読書中`、`"unread"` は `未読`）、ページ進捗（`${currentPageIndex + 1} / ${totalPageCount} ページ`）、および進捗バー（`"completed"` 時は `100%`、それ以外は `Math.round(((currentPageIndex + 1) / totalPageCount) * 100)%`）を表示する。
     - **個別削除ボタン**（`data-testid="delete-local-history-button"`）: ファイル選択ピッカーを起動せず、該当 `targetKey` のみを `ReadingProgressRepository.delete(targetKey)` で削除して一覧から即座に除去する。
   - IndexedDB の取得・削除・クリアで例外が発生した場合は `diagnosticLogger.warn("bookshelf", ...)` へ記録し、UI をクラッシュさせない。

---

## 2. ローカル ZIP 選択・Android SAF 互換・プリエンプション・状態復元・階層戻る契約（`TR-01`〜`TR-03` / `TR-05` / `TR-08` / `TR-09`）

1. **Android WebView（SAF）互換の `<input type="file">`**:
   - Android のファイルピッカー（SAF）では MIME タイプとして `.cbz`（`application/x-cbz` や `application/vnd.comicbook+zip`）が認識されずグレーアウトする端末が存在する。
   - これを防ぐため、隠し `<input type="file" data-testid="local-zip-file-input" />` の `accept` 属性は `.zip,.cbz,application/zip,application/x-zip-compressed,application/x-cbz,application/octet-stream`（または SAF 環境で `.cbz` が選択不能にならない安全な指定）とし、**最終的な拡張子検証は JS 側で `file.name.toLowerCase().endsWith(".zip") || file.name.toLowerCase().endsWith(".cbz")` により厳格判定** する。
   - 連続で同一ファイルを再選択できるよう、選択処理後に `input.value = ""` をリセットする。
2. **ローカル一時 ZIP セッション保持と即時プリエンプション遷移（`TR-02a`）**:
   - 有効な `.zip` / `.cbz` `File` が選択されたら、オンメモリセッションストア（`useLocalReaderSessionStore`）へ `{ file, fileName: file.name, fileSize: file.size }` を格納し、`coverExtractionScheduler.pause("reader")`・`metadataRequestController.pause("reader")`・`metadataEnrichmentScheduler.pause("reader")` を同期呼び出ししてバックグラウンド表紙・書誌通信を即座に中断した上で、直ちに `/read/local` へ遷移（`router.navigate("/read/local")`）する。
   - 遷移先の `ReaderPage` にて `local:${file.name}:${file.size}` をキーに `zipIndexCache`（0 RTT 目次復元）および `readingProgress`（保存済み `currentPageIndex` と `spreadPageOffset` の自動レジューム）を参照・更新する。
3. **サブ画面・リーダー遷移、書誌インプレース反映と表示モード（L0/館内）・ソート順・選択コレクション・検索/フィルタ・スクロール位置復元（`TR-01` / `TR-02b` / `TR-03` ↔ `TR-05` / `TR-08` / `TR-09`）**:
   - `BookshelfPage` は `metadataEnrichmentScheduler.subscribeSeriesUpdated` を購読し、バックグラウンド書誌自動補完完了時に該当シリーズの `title` / `titleReading` / `authors` / `publisher` / `label` / `tags` をインプレース反映する（他カードの `Blob` 参照同一性とスクロール位置を保護しつつ検索インデックスおよびスマートコレクション評価を最新化）。
   - `SCR-01` からシリーズ詳細（`TR-01`：あわせて `clearSeriesDetailScroll()` を実行）、クイック起動リーダー（`TR-02b`：L0 の 1 タップ再開バー・館内カード・検索モーダルいずれからの起動でもあわせて `coverExtractionScheduler.pause("reader")`・`metadataRequestController.pause("reader")`・`metadataEnrichmentScheduler.pause("reader")` を実行）、または設定画面（`TR-03`）へ遷移する際、オンメモリ UI 状態ストア（`bookshelfUiStateStore`）に現在の表示モード（`viewMode`）に応じたスクロール位置（L0 時は `entranceScrollY`、館内/`all-filtered` 時は `wingScrollY`）を保存する（選択中の `viewMode`・`sortOrder`・`selectedCollectionId`・`appliedFilter`・`searchDraftFilter` も同ストアで継続保持される。検索ダイアログ経由の遷移時はダイアログ自体は閉じた状態へ戻す）。また L0 エントランスから館内へ入る際も `entranceScrollY` を保持して館内は `0px` 先頭表示とし、`returnToEntrance()` 復帰時に `entranceScrollY` を復元する。
   - `SCR-02`（`TR-05`）・`SCR-03`（`TR-08`：`AppShell` で `coverExtractionScheduler.resume("reader")`・`metadataRequestController.resume("reader")`・`metadataEnrichmentScheduler.resume("reader")` が連動実行）・`SCR-04`（`TR-09`）から `/` へ復帰した際、`BookshelfPage` は **Drive 連携状態確認（`isDriveSetupSettled`）・ローカル履歴取得（`isRecentHistorySettled`）・仮想本棚データ取得（`isShelfDataSettled`：コレクション＆所属含む）の 3 つすべてが完了した時点** で対応する保存スクロール位置へ `window.scrollTo(0, savedScrollY)` を実行し消費クリアする（グリッド描画完了前の高さ不足によるスクロール位置ロストを防止する）。なお、`selectedCollectionId` がアクティブコレクション一覧に存在しない場合は `null`（`すべて`）へ自動リセットする。
   - **戻る優先度制御（優先度 1 / 2 / 4.5 / 5）**:
     - コレクションの作成・リネーム・並び替え・条件更新・削除の DB 書き込み中（`isSavingCollection === true`）は `setBackBlocked(true)` により Android ハードウェア戻る優先度 1 ブロックを適用する。
     - 非保存時のモーダル表示中（`BookshelfSearchModal` / `CollectionManagerModal`）は `onRegisterModalBack` 経由の優先度 2 でモーダルのみを閉じる。
     - モーダルが閉じており、かつ館内（`viewMode.kind === "wing"`）または全館横断絞り込み（`viewMode.kind === "all-filtered"`）表示中の場合は、`AppShell` の `onRegisterLayerBack` 経由の **優先度 4.5**（および Web キーボードの `Escape` キー）によってアプリ最小化を行わず **L0 書庫エントランス（`returnToEntrance()`）へ復帰** する。L0 書庫エントランス（および分岐 B / C 空状態）表示中のみ優先度 5 で `App.minimizeApp()` を実行する。

---

## 3. コンポーネント構成と親子分離（1対1 Story / UT 対象）

| モジュール / コンポーネント | ファイルパス                                           | 責務（テスト分離方針）                                                                                                                                                                                                                       |
| :-------------------------- | :----------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `wingTheme`                 | `src/shared/bookshelf/wingTheme.ts`                    | 館アイコンプリセット 6 種・照明カラープリセット 5 色・館表示名バリデーション/フォールバック解決純関数群                                                                                                                                      |
| `seriesOrdering`            | `src/shared/bookshelf/seriesOrdering.ts`               | `Intl.Collator("ja", { sensitivity: "base", numeric: true })` による 6 軸五十音/多軸決定論ソート・代表表紙解決純関数群                                                                                                                       |
| `bookshelfSearchEngine`     | `src/shared/bookshelf/bookshelfSearchEngine.ts`        | `BookshelfFilterCriteria` 契約、検索テキスト正規化、事前正規化 `SeriesSearchIndex`、複合フィルタ＋ソート、利用可能タグ集約、5,000 冊 UT ベンチマーク                                                                                         |
| `collectionFilterCodec`     | `src/shared/bookshelf/collectionFilterCodec.ts`        | コレクション名正規化・バリデーション、`smartFilterJson` v1 シリアライズ＆プロトタイプ汚染耐性パース（`hasOwnProperty` ホワイトリスト＋禁止キー再帰拒否）                                                                                     |
| `collectionEvaluation`      | `src/shared/bookshelf/collectionEvaluation.ts`         | 手動/スマート/破損/失効ルート評価、ピルバー作品数算出、選択コレクション × `appliedFilter` AND 併用評価、5,000 冊 `< 50ms` 回帰ベンチマーク                                                                                                   |
| `bookshelfViewModel`        | `src/features/bookshelf/bookshelfViewModel.ts`         | シリーズカード集約（`quickLaunchVolume`/`quickLaunchKind`/`quickLaunchProgressPercent`/`volumeCountByRootFolderId` 保持）、代表表紙解決、`resolveQuickLaunchVolume`、`resolveEntranceQuickResume`、`buildLibraryWingGateItems`、整形純関数群 |
| `bookshelfUiStateStore`     | `src/features/bookshelf/bookshelfUiStateStore.ts`      | `SCR-01` `viewMode`（`entrance` / `wing` / `all-filtered`）・`entranceScrollY`・`wingScrollY`・`sortOrder`・`selectedCollectionId`・`appliedFilter`・`searchDraftFilter`・`hasSearchDraftEdits` および `SCR-02` スクロール保持ストア         |
| `driveSyncStateStore`       | `src/shared/sync/driveSyncStateStore.ts`               | `SCR-01` / `SCR-04` 横断の Drive 手動同期状態（実行中・最終同期日時・結果・エラー・完了カウンタ）を管理する Zustand ストア                                                                                                                   |
| `coverExtractionStateStore` | `src/shared/sync/coverExtractionStateStore.ts`         | `SCR-01` / `SCR-02` / `SCR-04` 横断の表紙 WebP 自動抽出進捗・待機/エラー冊数スナップショットを保持する Zustand ストア                                                                                                                        |
| `CoverThumbnail`            | `src/shared/ui/CoverThumbnail.tsx`                     | `coverBlob` の `URL.createObjectURL` / `URL.revokeObjectURL` 厳格管理、`error` 識別バッジ、未抽出時プレースホルダ描画                                                                                                                        |
| `useViewportVolumeObserver` | `src/shared/ui/useViewportVolumeObserver.ts`           | `data-cover-volume-id` 要素の `IntersectionObserver` 監視（`pendingVolumeIds` およびレイヤー切替 `scanKey` 追従再走査）による `viewport-high` 表紙抽出優先度同期フック                                                                       |
| `BookshelfPage`             | `src/features/bookshelf/BookshelfPage.tsx`             | L0 エントランス / 館内 / 全館絞り込み制御、ローカル ZIP 検証、`TR-01`〜`TR-03` 状態保持＆プリエンプション、検索・コレクション統合、優先度 1/2/4.5 戻る、表紙/書誌インプレース更新                                                            |
| `BookshelfHeader`           | `src/features/bookshelf/BookshelfHeader.tsx`           | 真鍮エンブレム・タイトル・バージョン、4 アクション（館内時「⌂ エントランス」・🔍 検索・↻ 同期・⚙ 設定）（Pure Presentational）                                                                                                               |
| `LibraryQuickResumeBar`     | `src/features/bookshelf/LibraryQuickResumeBar.tsx`     | L0 エントランス最上部「さっき読んでいた本（1タップ再開）」バー（表紙・作品/巻名・館名・進捗%・`TR-02b` 起動、対象不在時 `null`、Pure Presentational）                                                                                        |
| `LibraryWingGateList`       | `src/features/bookshelf/LibraryWingGateList.tsx`       | L0 エントランス見出し・総蔵書バッジ、館別照明トップライト付きゲートカード一覧（3冊ミニ表紙プレビュー・アイコン/館名・冊数・`Root:` パス、Pure Presentational）                                                                               |
| `LibraryLocalArchiveCard`   | `src/features/bookshelf/LibraryLocalArchiveCard.tsx`   | L0 エントランス下部の控えめな「端末内の ZIP / CBZ を開く」導線カード（Pure Presentational）                                                                                                                                                  |
| `LibraryBreadcrumbBar`      | `src/features/bookshelf/LibraryBreadcrumbBar.tsx`      | 館内・全館絞り込み表示時の図書館パンくずバー（`エントランス › 館名`、Pure Presentational）                                                                                                                                                   |
| `DriveSetupBanner`          | `src/features/bookshelf/DriveSetupBanner.tsx`          | Google 未連携／有効ルートフォルダ 0 件時の段階別ガイドバナー（準備完了・初期確認中は `null`、Pure Presentational）                                                                                                                           |
| `BookshelfCollectionBar`    | `src/features/bookshelf/BookshelfCollectionBar.tsx`    | `すべて` ピル＋カスタム/スマートコレクションピル一覧（種別・作品数バッジ・破損警告）＋「棚を管理」ボタン（Pure Presentational）                                                                                                              |
| `CollectionManagerModal`    | `src/features/bookshelf/CollectionManagerModal.tsx`    | 新規手動コレクション作成、一覧表示、↑/↓ 並び替え、インラインリネーム、スマート棚条件編集起動、インライン確認付き論理削除、`useModalFocusTrap` モーダル                                                                                       |
| `BookshelfToolbar`          | `src/features/bookshelf/BookshelfToolbar.tsx`          | 作品・冊数サマリ（検索フィルタまたは `isCollectionFiltered` 選択時の絞り込み中件数対応）、アクティブフィルタ条件チップ＆解除ボタン、最終同期日時・同期エラー、表紙抽出進捗／再試行、6 軸ソート切替セレクト                                   |
| `BookshelfSearchModal`      | `src/features/bookshelf/BookshelfSearchModal.tsx`      | ハイブリッド型蔵書検索ダイアログ（キーワード・館スコープチップ・状態・タグ複数 AND、上位 50 件プレビュー＆直接起動/詳細遷移、「本棚に適用」、スマート棚保存/編集、`useModalFocusTrap`）                                                      |
| `SeriesGridSection`         | `src/features/bookshelf/SeriesGridSection.tsx`         | レスポンシブシリーズカードグリッド描画（Pure Presentational）                                                                                                                                                                                |
| `SeriesCard`                | `src/features/bookshelf/SeriesCard.tsx`                | 代表表紙、作品名・著者・巻数・進捗バッジ、詳細遷移（`TR-01`）＆クイック起動ボタン（`TR-02b`）（Pure Presentational）                                                                                                                         |
| `DriveSyncEmptyState`       | `src/features/bookshelf/DriveSyncEmptyState.tsx`       | Drive 準備完了かつ有効蔵書 0 件時（および 0 冊の追加館への入館時）の「今すぐ同期」CTA カード＋ローカル ZIP サブ導線（Pure Presentational）                                                                                                   |
| `LocalArchiveEmptyState`    | `src/features/bookshelf/LocalArchiveEmptyState.tsx`    | 未連携/未設定時の空本棚カード、目立つ「ローカル ZIP を開く」CTA、D&D ガイド、不正拡張子エラー表示                                                                                                                                            |
| `RecentLocalHistorySection` | `src/features/bookshelf/RecentLocalHistorySection.tsx` | 直近ローカル閲覧履歴（最大10件、0件時 `null`、進捗バー、再選択導線、個別削除・一括クリア）                                                                                                                                                   |

- **親子分離 UT**: 親 `BookshelfPage` の単体テストでは直下の子コンポーネント（`BookshelfHeader`, `LibraryQuickResumeBar`, `LibraryWingGateList`, `LibraryLocalArchiveCard`, `LibraryBreadcrumbBar`, `DriveSetupBanner`, `BookshelfCollectionBar`, `CollectionManagerModal`, `BookshelfToolbar`, `BookshelfSearchModal`, `SeriesGridSection`, `DriveSyncEmptyState`, `LocalArchiveEmptyState`, `RecentLocalHistorySection`）をすべて `vi.spyOn(...).mockImplementation(() => null)` で完全分離する。`LibraryQuickResumeBar` / `LibraryWingGateList` / `SeriesCard` の単体テストでは `CoverThumbnail` を、`SeriesGridSection` の単体テストでは `SeriesCard` をそれぞれ `vi.spyOn` で分離する。
- **Storybook / VRT 決定論性保証**: `BookshelfPage.stories.tsx`（および `AppProps.initialBookshelfSnapshot` 経由の `App.stories.tsx` ホーム表示ストーリー）では、非同期 IndexedDB / Auth / 表紙抽出スケジューラによる VRT フレークを防ぐため、`BookshelfPageInitialSnapshot`（固定 `lastSyncedAt`・`initialViewMode`・`seriesItems`［`quickLaunchVolume`/`quickLaunchKind`/`quickLaunchProgressPercent`/`volumeCountByRootFolderId` を内包］・`activeRoots`・`collections`・`memberships`・`selectedCollectionId`・`collectionManagerOpen`・ソート順・`appliedFilter`・`searchModalOpen`・`searchDraftFilter`・同期状態・オプショナル `coverExtractionState` を同期注入し初期非同期フェッチおよびスケジューラ購読をスキップする Prop）を設け、L0 書庫エントランス・館内・全館絞り込みの全 Story で 1280px / 375px VRT を 100% 決定論的に描画する。

---

## 4. 受け入れ条件（`AC-BS-xx`）

|   AC ID    | 受け入れ条件                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| :--------: | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `AC-BS-01` | `SCR-01`（`/`）の第 0 層「書庫エントランス」下部カード（および蔵書 0 件時の `LocalArchiveEmptyState` / `DriveSyncEmptyState` カード）から「ローカル ZIP を開く」操作で `.zip` / `.cbz` ファイルを選択できる。                                                                                                                                                                                                                                                                                      |
| `AC-BS-02` | Web ブラウザ上で `.zip` / `.cbz` ファイルをドロップゾーンへドラッグ＆ドロップして開くことができる（L0 エントランス・館内表示中とも有効）。                                                                                                                                                                                                                                                                                                                                                         |
| `AC-BS-03` | `.zip` / `.cbz` 以外のファイルが選択・ドロップされた場合は遷移せず、画面状態にかかわらずインラインエラー（`role="alert"`, `data-testid="local-zip-error"`）を表示する。                                                                                                                                                                                                                                                                                                                            |
| `AC-BS-04` | 有効な `.zip` / `.cbz` ファイル選択時にオンメモリセッションが更新され、表紙抽出キュー・書誌リクエスト／補完スケジューラを一時停止した上で `/read/local`（`SCR-03`）へ遷移する（`TR-02a`）。                                                                                                                                                                                                                                                                                                        |
| `AC-BS-05` | `SCR-01` 上部ヘッダーは「`⌂ エントランス`（館内・全館絞り込み時のみ）・`🔍 検索`・`↻ 同期`・`⚙ 設定`」の 4 要素に簡素化され、診断ログコピーは `SCR-04`（`/settings`）で一貫動作し、全 Story の VRT（1280px / 375px）が 100% PASS する。                                                                                                                                                                                                                                                            |
| `AC-BS-06` | `local:*` の閲覧履歴が 1 件以上ある場合のみ、L0 エントランス下部（および蔵書 0 件空状態下部）に最新 10 件（`lastReadAt` 降順）の進捗・ステータス一覧を表示し、行選択でのピッカー起動・個別履歴削除・一括クリアが動作する（0 件時および館内表示中は非表示）。                                                                                                                                                                                                                                       |
| `AC-BS-07` | ヘッダー「設定」ボタンおよび段階別ガイドバナー（① Google 未連携、② 連携済み・有効ルートフォルダ 0 件、両方充足時は非表示）から `/settings` へ遷移（`TR-03`）でき、復帰時（`TR-09`）に `SCR-01` の表示モード（L0/館内/全館絞り込み：失効館は L0 フォールバック）・ソート順・選択コレクション・適用中フィルタ/検索条件・スクロール位置が復元される。                                                                                                                                                 |
| `AC-BS-08` | アプリ起動時・画面遷移時は自動フォルダ同期を行わず（`NFR-03`）、Google 連携済み かつ 有効ルート 1 件以上のときヘッダー「同期」ボタン（蔵書 0 件時は `DriveSyncEmptyState` の「今すぐ同期」CTA も含む）から手動同期を実行・状態共有できる。                                                                                                                                                                                                                                                         |
| `AC-BS-09` | 有効な同期ルート所属かつ `isTrashed === 0` の巻を 1 冊以上持つシリーズのみがローカル IndexedDB から高速表示され、大きな初期空本棚カードは自動的に折りたたまれる（ルート一時無効化時は該当巻・空シリーズが即座に表示対象から除外される）。                                                                                                                                                                                                                                                          |
| `AC-BS-10` | `Intl.Collator("ja", { sensitivity: "base", numeric: true })` を用いた 6 軸（最近読んだ順［初期値・未読は後ろで追加順］・追加日順・五十音順［あ→ん］・五十音逆順［ん→あ］・作者順［あ→ん・著者未設定は末尾］・巻数が多い順）で決定論的に即時ソートでき、`SCR-02` / `SCR-03` / `SCR-04` との往復遷移（`TR-05` / `TR-08` / `TR-09`）後も表示モード・ソート順・選択コレクション・適用フィルタ・スクロール位置が復元される。                                                                           |
| `AC-BS-11` | 各シリーズカードの本体選択で `/series/:seriesId` へ遷移（`TR-01`）でき、カード上のクイック起動ボタン（`TR-02b`）で表紙抽出キュー・書誌リクエスト／補完スケジューラを一時停止しつつ「①最新読書中巻 → ②最小未読巻 → ③全巻読了時は先頭巻」を決定論的に `/read/volume/:volumeId` で直接起動できる。                                                                                                                                                                                                    |
| `AC-BS-12` | 代表表紙（`representativeVolumeId` 優先、なければ先頭巻）について、`coverBlob` 準備完了時は `ObjectURL` 画像（厳格 `revokeObjectURL` 付き）、未抽出時はプレースホルダ（`error` 時は「取得失敗」バッジ付き）を表示し、全 TSX/TS が 1対1 Story/UT・100% カバレッジ・VRT を PASS する。                                                                                                                                                                                                               |
| `AC-BS-13` | `SCR-01`（L0 クイック再開バー・館ゲート 3 冊プレビュー・館内カード）で可視領域の `pending` 表紙が `IntersectionObserver` により `viewport-high` へ昇格して他要素の `ObjectURL` を再生成することなくインプレース反映され、抽出中またはエラー存在時のみ `BookshelfToolbar` に進捗／エラー件数と「再試行」ボタンが表示される（全件完了時は非表示）。                                                                                                                                                  |
| `AC-BS-14` | ヘッダー 🔍 検索ボタン（有効 Drive シリーズ 1 件以上で活性、0 件時は `disabled`）から `BookshelfSearchModal` を開き、タイトル・読み・著者・出版社・レーベル・タグ（NFKC＋ひらがな統一・スペース区切り AND）＋館スコープチップ（`全館` ＆ 各館の `アイコン + 館表示名`、L0 起動時＝`全館`・館内起動時＝`現在の館` に初期連動）＋読書状態＋タグ複数選択（AND 結合）によるインクリメンタル複合検索を 100% ローカル完結で実行できる。                                                                  |
| `AC-BS-15` | 検索ダイアログ内のインクリメンタル結果リスト（上位 50 件上限・超過時案内・0 件案内付き）から直接シリーズ詳細（`TR-01`）およびクイックリーダー起動（`TR-02b`）へ遷移でき、「本棚に適用」で特定館指定時はその館へ入館、全館指定時は全館横断絞り込みビューへ遷移して絞り込みを反映（ツールバー条件チップ表示・フィルタ 0 件案内・一括解除対応）できる。                                                                                                                                               |
| `AC-BS-16` | 検索ダイアログ表示中は `useModalFocusTrap`（`useLayoutEffect`）および背面 `inert` が適用され、`Escape` キー・バックドロップクリック・Android ハードウェア戻る優先度 2 でダイアログのみが安全に閉じる（閉鎖後の再戻るでは館内時は優先度 4.5 で L0 エントランスへ復帰し、L0 エントランス時は優先度 5 `minimizeApp()` が動作する）。                                                                                                                                                                  |
| `AC-BS-17` | 5,000 冊（500 シリーズ × 10 巻）規模の合成 IndexedDB 蔵書に対してネットワーク通信ゼロかつ **50ms 以内（目標 10ms 台 / `NFR-03`・`HO-14`）** で検索・複合フィルタ・五十音ソート・コレクション評価が応答することを検証できる（50ms 基準はインメモリ検索・ソート・コレクション評価計算の UT 厳格アサート `< 50ms` に適用し、Playwright IT［`SCN-08` / `SCN-09`］は SwiftShader 未仮想化 500 カード DOM 描画込みの参考実測［通信ゼロ＋`annotations` 実測記録・健全性上限 `< 500ms`］として検証する）。 |
| `AC-BS-18` | `BookshelfCollectionBar` に `すべて` ピルと各カスタム/スマートコレクションピル（種別・該当有効作品数バッジ・破損時警告バッジ付き）を表示でき、選択中コレクションと `appliedFilter` の **AND 併用絞り込み** および `SCR-02`/`SCR-03`/`SCR-04` 往復後の選択コレクション復元が動作する。                                                                                                                                                                                                              |
| `AC-BS-19` | `CollectionManagerModal` から手動コレクションの作成（1〜40 文字・アクティブ同名重複拒否）・リネーム・↑/↓ 並び替え（`sortOrder` スワップ）・インライン確認付きカスケード論理削除（選択中削除時の `すべて` 自動復帰）およびスマートコレクションの条件編集起動をすべて LWW `updatedAt` / Tombstone `deletedAt` 契約準拠で実行できる。                                                                                                                                                                 |
| `AC-BS-20` | `BookshelfSearchModal` から 1 つ以上の有効条件を持つ検索を「スマート棚として保存」（および管理モーダルからの編集モードで「スマート棚を更新」）でき、空条件保存は拒否される。破損 `smartFilterJson` やプロトタイプ汚染ペイロード（`__proto__`/`constructor`/`prototype`）は DB 非削除・WARN 記録・0 件＆破損バッジへ安全フォールバックし、失効 `rootFolderId` は条件を書き換えず 0 件評価する。                                                                                                     |
| `AC-BS-21` | `CollectionManagerModal` およびスマート棚保存/編集時の `BookshelfSearchModal` で背面 `inert`・`useModalFocusTrap`・保存中優先度 1 ブロック・非保存時優先度 2 閉鎖が機能し、5,000 冊規模でもコレクション評価＆AND 併用がネットワーク通信ゼロかつ `< 50ms`（UT 厳格アサート＋IT 計測）で応答する。                                                                                                                                                                                                   |
| `AC-BS-22` | 有効な Drive シリーズが 1 件以上存在する場合、有効ルートが 1 件のみでも初期表示として第 0 層「書庫エントランス」を表示し、全有効ルートごとに館メタ設定（表示名・アイコン・照明カラー）と `"lastReadDesc"` 上位最大 3 作品の表紙プレビュー・作品数/冊数・`Root:` パスを持つゲートカードを描画する（未同期 0 冊の有効ルートも `0 作品 / 0 冊` として表示）。                                                                                                                                         |
| `AC-BS-23` | エントランス最上部の「さっき読んでいた本（1 タップ再開）」バーに、直近閲覧シリーズの「読書中最新巻（進捗 `%` 表示）」または前巻読了直後の「未読の次巻」を表示して 1 タップで `/read/volume/:volumeId`（`TR-02b`）を直接起動でき、全巻未閲覧または全閲覧シリーズ読了済みのときは非表示となる。                                                                                                                                                                                                      |
| `AC-BS-24` | 館ゲートカード選択時に当該館の照明テーマ（`themePreset`）と図書館パンくず（`エントランス › 館名`）を適用して当該館所属シリーズのみを表示（0 冊館は館内に `DriveSyncEmptyState` を表示）し、ヘッダー「`⌂ エントランス`」ボタン・パンくず先頭・`Escape`・Android ハードウェア戻る（優先度 4.5）で L0 エントランスへ復帰できる（L0 表示中のみ `App.minimizeApp()` を実行）。                                                                                                                          |
| `AC-BS-25` | `SCR-04` で編集した館表示名・アイコン・照明カラーが L0 ゲートカード・館内照明・パンくず・`BookshelfSearchModal` の館スコープチップへ即座に連動し、`SCR-04` で入館中のルートが無効化・削除された場合は `TR-09` 復帰時に安全に L0 エントランスへフォールバックする。                                                                                                                                                                                                                                 |
