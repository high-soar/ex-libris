---
type: spec-feature
title: "シリーズ詳細・巻一覧画面仕様書（SCR-02: Series Detail）"
description: "SCR-02（/series/:seriesId）の作品サマリ、続きを読むクイック起動、書誌メタデータ表示・候補再検索・手動編集・ロック制御、所属カスタムコレクションチップ＆コレクション設定モーダル、単巻＋合本混在の所属有効巻一覧・進捗バー、ビューポート優先表紙抽出連携・エラー再試行導線、未存在/0件エンプティ案内、およびTR-01/TR-04/TR-05/TR-07・スクロール復元・優先度1/2/4戻る制御の正本"
status: "Approved (#223)"
updated: "2026-12-05"
tags:
  [
    feature,
    series-detail,
    scr-02,
    bookshelf,
    volumes,
    cover,
    webp,
    reading-progress,
    google-drive,
    metadata,
    collections,
    modal,
    focus-trap,
    navigation,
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
  - docs/specs/features/bookshelf.md
  - docs/specs/features/reader.md
  - docs/specs/features/settings.md
  - docs/specs/providers/google-drive.md
  - docs/specs/providers/filename-parser.md
  - docs/specs/providers/metadata-api.md
  - docs/guidelines/testing.md
related_tests:
  - src/App.test.tsx
  - src/features/bookshelf/bookshelfUiStateStore.test.ts
  - src/features/bookshelf/bookshelfViewModel.test.ts
  - src/features/series-detail/MetadataSearchModal.test.tsx
  - src/features/series-detail/SeriesCollectionsModal.test.tsx
  - src/features/series-detail/SeriesDetailEmptyState.test.tsx
  - src/features/series-detail/SeriesDetailHeader.test.tsx
  - src/features/series-detail/SeriesDetailPage.test.tsx
  - src/features/series-detail/SeriesMetadataEditModal.test.tsx
  - src/features/series-detail/SeriesSummaryCard.test.tsx
  - src/features/series-detail/SeriesVolumeListSection.test.tsx
  - src/features/series-detail/metadataDisplay.test.ts
  - src/providers/metadata/metadataMatcher.test.ts
  - src/shared/router/RouterProvider.test.tsx
  - src/shared/router/routeMatcher.test.ts
  - src/shared/router/routerContext.test.ts
  - src/shared/sync/driveSyncStateStore.test.ts
  - src/shared/ui/CoverThumbnail.test.tsx
  - src/shared/ui/useModalFocusTrap.test.ts
  - src/shared/ui/useViewportVolumeObserver.test.ts
  - src/storage/repositories/collectionsRepository.test.ts
  - src/storage/repositories/seriesRepository.test.ts
  - src/storage/repositories/volumesRepository.test.ts
  - src/storage/repositories/readingProgressRepository.test.ts
  - test/vrt/vrt.spec.ts
  - test/it/bookshelf-drive-reader.spec.ts
  - test/it/cover-extraction.spec.ts
  - test/it/metadata-enrichment.spec.ts
  - test/it/bookshelf-search-sort.spec.ts
  - test/it/bookshelf-collections.spec.ts
  - test/it/library-entrance.spec.ts
  - test/it/library-kinetic-bookcase.spec.ts
  - test/it/library-virtual-shelf-warp.spec.ts
---

# シリーズ詳細・巻一覧画面仕様書（`SCR-02`: Series Detail）

本ドキュメントは、ExLibris のシリーズ詳細・巻一覧画面 **`SCR-02`（ルートパス `/series/:seriesId`）** に関する機能仕様・UI コンポーネント構成・書誌表示／候補再検索モーダル／手動編集モーダル／ロック制御・所属カスタムコレクション設定モーダル・画面遷移（`TR-01` / `TR-04` / `TR-05` / `TR-07`）・スクロール位置復元・受け入れ条件（`AC-SD-xx`）の正本（Single Source of Truth）です。

> [!NOTE]
> `v0.2`（`Issue #25`・`#26`）のローカル IndexedDB 完結の作品サマリ・巻一覧・表紙 WebP 優先抽出の上に、`v0.3 [2/4]`（`Issue #124`）で **書誌メタデータ表示・3 API 統合候補再検索モーダル（`MetadataSearchModal`）・手動書誌編集＆ロックモーダル（`SeriesMetadataEditModal`）**、`v0.3 [4/4]`（`Issue #126`）で **所属カスタムコレクションチップ表示 ＆ 所属設定モーダル（`SeriesCollectionsModal`：複数選択＋その場で新規手動棚作成）** を統合します。収録巻の木製本棚コレクション表示化および表紙半裁クロップ・表紙ページ番号変更は `v0.5`（`#224`）で、作品別画質/綴じ方向プリセットは `v0.6` で拡張します。

---

## 1. 画面責務とレイアウト構成（`v0.2 [3/4]` 〜 `v0.3 [4/4]`）

1. **テーマ・シェル・セーフエリア保護**:
   - スレート系ダークテーマ統一（背景 `bg-slate-950`、カード `bg-slate-900`、境界 `border-slate-800`）。
   - `<header>` には `paddingTop: "calc(0.625rem + env(safe-area-inset-top, 0px))"`（`py-2.5` 統一）、ページ下部には `paddingBottom: "calc(2rem + env(safe-area-inset-bottom, 0px))"` を設定し、Android Edge-to-Edge 環境でのシステムバー重複を防止する。すべてのインタラクティブボタンに `touch-manipulation` を付与する。
2. **上部ヘッダー領域（`SeriesDetailHeader` / `v0.5 [2/4]` `#223` 省スペース化）**:
   - 左側: **「本棚へ戻る」ボタン**（`data-testid="series-detail-back-button"`, `TR-05` 実行、書誌またはコレクション保存中 `isBackBlocked === true` の間は `disabled`）＋ ヘッダータイトル（作品取得済み時は `series.title` の 1 行省略表示、読込中・未存在時は「シリーズ詳細」）。
   - バージョン表示（`v${APP_VERSION}`）は `SCR-04` 最下部「アプリ情報」カード（`AppInfoSection`）へ集約し、本ヘッダーには配置しない（長文シリーズタイトルの表示幅を最大化）。
3. **データ解決条件・初回ローディング境界・表紙＆書誌インプレース更新（`NFR-03` / `NFR-04`）**:
   - 初回非同期 IndexedDB 取得が完了するまでの間（`!isSettled`、`initialSnapshot?.kind === "loading"` を含む）はエンプティ案内を誤表示せず、控えめなローディング表示（`data-testid="series-detail-loading"`）のみを描画する。
   - マウント時および共有同期ストア（`driveSyncStateStore.completedSyncCount`）の更新時に、ネットワーク通信を一切行わず以下の手順で表示データを解決する：
     1. `SeriesRepository.getById(seriesId)` を呼び出す。同メソッドは既存契約通り Tombstone レコード（`deletedAt !== null`）もそのまま返却するため、呼び出し側／`buildSeriesDetailViewModel` で **`const activeSeries = rawSeries !== null && rawSeries.deletedAt === null ? rawSeries : null`** と判定し、論理削除済みシリーズは未存在（`null`）として扱う。
     2. `DriveSyncRootsRepository.listActive()` から有効ルート集合 `enabledRootIds`（`enabled === 1`）を構築し、`VolumesRepository.listBySeriesId(seriesId)` の結果から **`enabledRootIds.has(volume.rootFolderId) && volume.isTrashed === 0`** を満たす有効巻配列 `visibleVolumes`（`VolumesRepository` 決定論ソート済み）を抽出する。
     3. `activeSeries !== null && visibleVolumes.length > 0` の場合、`ReadingProgressRepository.listByVolumeIds(new Set(visibleVolumes.map(v => v.id)))` で全所属巻の読書進捗マップを一括取得し、あわせて `CollectionsRepository.listActiveCollections()`（うち `kind === "manual"` の手動コレクション一覧）および `CollectionsRepository.listCollectionIdsBySeriesId(seriesId)` で当該シリーズの所属コレクション一覧を取得する。
   - **表紙 WebP 自動抽出・書誌自動補完とのリアルタイム連携（`initialSnapshot === undefined` 時）**:
     - `CoverExtractionScheduler.subscribeVolumeUpdated` を購読し、`event.seriesId === seriesId` の表紙更新イベントを受信した際は IndexedDB 全件再クエリを行わず、該当 `volumeId` の `coverBlob` / `coverStatus` / `coverUpdatedAt` のみをインプレースで差分更新する。
     - `MetadataEnrichmentScheduler.subscribeSeriesUpdated` を購読し、`event.series.id === seriesId` の書誌更新イベントを受信した際は、保持中の `viewModel.series` のみをインプレースで最新化する（巻配列の `Blob` 参照同一性とスクロール位置を保護）。
     - `useViewportVolumeObserver`（`IntersectionObserver` `rootMargin: "200px 0px"`）により、可視領域内の `coverStatus === "pending"` 巻を `CoverExtractionScheduler.setViewportVolumeIds("series-detail", visibleIds)` へ登録する。
   - IndexedDB 読み取りで例外が発生した場合は `diagnosticLogger.warn("series-detail", ...)` へ記録し、`isSettled = true` として安全な案内状態へフォールバックする。
4. **作品サマリカード（`SeriesSummaryCard`：`isSettled && activeSeries !== null && visibleVolumes.length > 0` 時）**:
   - **代表表紙サムネイル（`CoverThumbnail`）**:
     - `activeSeries.representativeVolumeId` が `visibleVolumes` 内に存在する場合はその巻、存在しないまたは `null` の場合は `visibleVolumes[0]`（巻順先頭巻）を代表表紙巻とする。
     - `coverStatus === "ready" && coverBlob !== null` の場合は `URL.createObjectURL(coverBlob)` による表紙画像を表示し、アンマウントまたは `coverBlob` 変化時に必ず `URL.revokeObjectURL` を呼び出す。未抽出時はプレースホルダ、`coverStatus === "error"` 時は「`取得失敗`」バッジを表示する。
   - **作品基本情報 ＆ 書誌メタデータ表示（`v0.3 [2/4]` 拡張）**:
     - 作品タイトル（`data-testid="series-detail-title"`）および読み仮名（`data-testid="series-detail-reading"`：`titleReading` が非空かつ `title` と異なる場合に控えめに表示）
     - 著者名一覧（`data-testid="series-detail-authors"`：`activeSeries.authors.length > 0` 時に `/` 区切り表示、空配列時は非表示）
     - 出版社・レーベル（`data-testid="series-detail-publisher-label"`：`publisher` または `label` が非空のとき表示）
     - 所持巻数・読了サマリ・連載状況・既刊巻数・書誌ロック状態バッジ（`data-testid="series-detail-progress-summary"`）：全 `${visibleVolumes.length}` 巻、`${completedCount} / ${visibleVolumes.length} 冊読了`、`publicationStatus === "ongoing"` 時は `連載中`・`"completed"` 時は `完結` バッジ（`"unknown"` は非表示）、`knownTotalVolumes !== null` 時は `既刊 ${knownTotalVolumes} 巻` バッジ、`metadataLocked === true` 時は `書誌ロック中` バッジ（`data-testid="series-metadata-locked-badge"`）を表示。
     - ジャンル・タグ一覧（`data-testid="series-detail-tags"`：`tags.length > 0` 時にチップ一覧表示）
     - **所属カスタムコレクションチップ一覧（`v0.3 [4/4]` 新設）**（`data-testid="series-detail-collections"`）：当該シリーズが 1 件以上の手動コレクションに所属している場合、所属コレクション名をチップ一覧で表示する（0 件時は非表示）。
     - あらすじ（`data-testid="series-detail-synopsis"`：`synopsis` が非空のとき表示。120 文字を超える場合は初期折りたたみ表示とし、`data-testid="series-synopsis-toggle-button"` で「続きを読む / 閉じる」をトグル可能とする）
     - 外部ソース識別子表示（`data-testid="series-detail-external-sources"`：`externalIds` に `ndlId` / `anilistId` / `googleBooksId` が 1 件以上ある場合、`NDL` / `AniList` / `Google Books` バッジを表示）
   - **アクション行（プライマリ CTA ＋ 書誌管理・コレクション設定ボタン群）**:
     - **プライマリ CTA（クイック起動ボタン：`data-testid="series-detail-primary-read-button"`, `TR-04`）**: [bookshelf.md §1](bookshelf.md#1-画面責務とレイアウト構成v01--v04-33) と同一の決定論ルール（`resolveQuickLaunchVolume`）で対象巻を決定し起動する。
     - **「コレクション設定」ボタン**（`data-testid="series-open-collections-button"`, `v0.3 [4/4]` 新設）：`SeriesCollectionsModal` を開く（書誌またはコレクション保存中は `disabled`）。
     - **「書誌を再検索」ボタン**（`data-testid="series-open-metadata-search-button"`）：`MetadataSearchModal` を開く（書誌連携 OFF ルート所属シリーズでも利用可）。
     - **「手動で編集」ボタン**（`data-testid="series-open-metadata-edit-button"`）：`SeriesMetadataEditModal` を開く。
     - **書誌ロック切替トグルボタン**（`data-testid="series-toggle-metadata-lock-button"`, `aria-pressed={metadataLocked}`）：表示 `"ロック中（解除）"` ↔ `"自動更新をロック"`。押下時に `SeriesRepository.setMetadataLocked(seriesId, !metadataLocked)` を実行し、成功時に `void metadataEnrichmentScheduler.syncQueue()` を呼び出して進捗・対象キューを即時再同期する（保存中は `disabled`・優先度 1 ブロック、失敗時はロールバック＋`role="alert"` 通知）。
5. **モーダル①：書誌候補再検索モーダル（`MetadataSearchModal` / `v0.3 [2/4]` 新設）**:
   - `isOpen === false` 時は `null` を返す（閉鎖 Story のみ `tags: ["skip-vrt"]` 許可）。
   - `isOpen === true` 時は背面メインコンテンツを `inert` 化し、`role="dialog"`, `aria-modal="true"`, `aria-label="書誌候補を再検索"` で表示し、`useModalFocusTrap`（`useLayoutEffect` フォーカス捕捉＋`fallbackFocusRef` 復帰）を適用する。
   - **検索フォーム**: タイトル入力（`data-testid="metadata-search-title-input"`、初期値 `series.title`）・任意著者入力（`data-testid="metadata-search-author-input"`、初期値 `series.authors[0] ?? ""`）・「検索」ボタン（`data-testid="metadata-search-submit-button"`、タイトル非空かつ検索/適用中でないとき活性）。
   - **結果表示・部分エラー・適用**:
     - 3 API を `searchMergedMetadataCandidates` で並列検索し、統合候補カード一覧（`data-testid="metadata-search-candidate-item"`）を表示する：取得元バッジ（`NDL` / `AniList` / `Google Books`）、タイトル、読み仮名、著者、出版社/レーベル、連載状況・既刊巻数、タグ、あらすじ抜粋、および **「この候補を適用」ボタン**（`data-testid="metadata-search-apply-button"`）。
     - 一部プロバイダが失敗した場合も取得済み候補を表示しつつ、控えめな部分警告（`data-testid="metadata-search-partial-warning"`）を表示する。0 件時は空案内（`data-testid="metadata-search-empty"`）を表示する。
     - 「この候補を適用」押下時は `isSavingMetadata = true`（優先度 1 ブロック）として `SeriesRepository.applyMetadataCandidate(seriesId, candidate)` を実行（一括置換・`metadataLocked = true`・`updatedAt` 更新）し、成功時に `void metadataEnrichmentScheduler.syncQueue()` を呼び出した上でモーダルを閉じて `SCR-02` 表示を即時反映する（失敗時は `role="alert"` `data-testid="metadata-search-error"` を表示）。
6. **モーダル②：書誌手動編集モーダル（`SeriesMetadataEditModal` / `v0.3 [2/4]` 新設）**:
   - `isOpen === false` 時は `null` を返す（閉鎖 Story のみ `tags: ["skip-vrt"]` 許可）。
   - `isOpen === true` 時は背面 `inert` 化、`role="dialog"`, `aria-modal="true"`, `aria-label="書誌情報を手動編集"`、`useModalFocusTrap` を適用する。
   - **編集フォーム項目**:
     - 作品タイトル（必須：`data-testid="metadata-edit-title-input"`）
     - 読み仮名（ひらがな正規化・空時自動生成：`data-testid="metadata-edit-reading-input"`）
     - 著者（カンマ／読点／改行区切り：`data-testid="metadata-edit-authors-input"`）
     - 出版社（`data-testid="metadata-edit-publisher-input"`）・レーベル（`data-testid="metadata-edit-label-input"`）
     - 連載状況セレクト（`不明` / `連載中` / `完結`：`data-testid="metadata-edit-status-select"`）
     - 既刊巻数（1 以上の整数または空欄：`data-testid="metadata-edit-known-volumes-input"`）
     - ジャンル・タグ（カンマ／読点／改行区切り：`data-testid="metadata-edit-tags-input"`）
     - あらすじ（複数行テキスト：`data-testid="metadata-edit-synopsis-input"`）
     - 自動上書き防止ロックチェックボックス（`data-testid="metadata-edit-lock-checkbox"`：フォーム起動時の初期値は `true` を提案し、手動で `false` に戻すことも可能）
   - **バリデーション ＆ 保存**: タイトル空文字または既刊巻数が正整数でない場合はインラインエラー（`role="alert"`, `data-testid="metadata-edit-error"`）で送信を抑止する。保存時は `isSavingMetadata = true`（優先度 1 ブロック）で `SeriesRepository.updateManualMetadata(seriesId, input)` を実行し、成功時に `void metadataEnrichmentScheduler.syncQueue()` を呼び出した上でモーダルを閉じて即時反映する。
7. **モーダル③：所属コレクション設定モーダル（`SeriesCollectionsModal` / `v0.3 [4/4]` 新設）**:
   - `isOpen === false` 時は `null` を返す（閉鎖 Story のみ `tags: ["skip-vrt"]` 許可）。
   - `isOpen === true` 時は背面メインコンテンツを `inert` 化し、`role="dialog"`, `aria-modal="true"`, `aria-label="コレクション設定"` で表示し、`useModalFocusTrap`（`useLayoutEffect` フォーカス捕捉＋`fallbackFocusRef` 復帰）を適用する。
   - **複数選択リスト ＆ その場で新規手動棚作成**:
     - アクティブな手動コレクション一覧をチェックボックス（`data-testid="series-collections-checkbox"`）で表示し、複数選択・解除できる（手動コレクション 0 件時は案内文を表示）。
     - モーダル上部にインライン新規手動コレクション作成フォーム（`data-testid="series-collections-quick-create-input"`, `data-testid="series-collections-quick-create-button"`）を配置し、作成成功時は一覧へ即時追加して自動でチェック ON にする（バリデーション/DB エラー時は `role="alert"` `data-testid="series-collections-error"` を表示）。
   - **保存**: 「保存」ボタン（`data-testid="series-collections-save-button"`）押下時は `isSavingCollections = true`（優先度 1 ブロック）として `CollectionsRepository.setSeriesCollections(seriesId, selectedCollectionIds)` を単一 `rw` トランザクションで実行し、成功時にモーダルを閉じて `SeriesSummaryCard` の所属コレクションチップを即時反映する（失敗時は `role="alert"` `data-testid="series-collections-error"` を表示）。
8. **シリーズ内表紙エラー再試行バー ＆ 所属有効巻一覧セクション（`SeriesVolumeListSection`：`data-testid="series-volume-list"`）**:
   - 所属有効巻（`visibleVolumes`）のうち `coverStatus === "error"` の巻が 1 冊以上存在する場合、コンパクトな案内バー（`data-testid="series-cover-error-banner"`）と当該シリーズ限定の **「表紙を再試行」ボタン**（`data-testid="series-retry-failed-covers-button"`）を表示する。
   - `visibleVolumes` を決定論昇順で一覧表示し、各巻行はタップ可能なボタン（`data-testid="open-volume-reader-button"`）とする。
9. **未存在・表示可能巻 0 件時のエンプティ案内（`SeriesDetailEmptyState`：`data-testid="series-detail-empty"`、`isSettled && (activeSeries === null || visibleVolumes.length === 0)` 時）**:
   - 案内見出し「シリーズを表示できません」と説明文、および **「本棚へ戻る」ボタン**（`data-testid="series-detail-empty-back-button"`, `TR-05` 実行）を表示する。

---

## 2. 画面遷移（`TR-01` / `TR-04` / `TR-05` / `TR-07`）・プリエンプション・スクロール復元・戻る優先度制御

1. **`TR-01`（`SCR-01` → `SCR-02`）と `TR-05`（`SCR-02` → `SCR-01`）**:
   - `SCR-01`（館内 L1・L2 3D 書架の本引き抜きプレビュー `BookPulloutPreviewModal`「詳細・巻一覧」・全館横断絞り込み `SeriesCard`・検索モーダル）でシリーズ詳細を選択した際、`bookshelfUiStateStore` に `SCR-01` の現在表示モード（`viewMode`）・館内階層パス（`wingNavigation`）・ソート順・選択コレクション・適用フィルタと表示モード／書架対応のスクロール位置（`entranceScrollY` / `wingScrollY` / `shelfScrollPositions`）を保持しつつ（開いていたプレビュー／検索モーダルは閉じた状態へ戻し）`clearSeriesDetailScroll()` で未消費詳細スクロールをクリアして `/series/:seriesId` へ遷移する（`TR-01`）。
   - `SCR-02` でヘッダー戻る・エンプティ戻る・ブラウザ戻る・Android ハードウェア戻る（優先度 4：`router.back()`）を実行した際、`/` へ復帰して `SCR-01` の表示モード・館内 L1/L2 書架位置（消滅 L2 は親 L1 へ安全浮上）・ソート順・選択コレクション・適用フィルタ・スクロール位置を復元する（`TR-05`）。
2. **`TR-04`（`SCR-02` → `SCR-03`）同期プリエンプションと `TR-07`（`SCR-03` → `SCR-02`）スクロール位置復元**:
   - サマリ CTA または巻行タップで `/read/volume/:volumeId` へ遷移する直前に `bookshelfUiStateStore.saveSeriesDetailScroll(seriesId, window.scrollY)` を記録し、**即座に `coverExtractionScheduler.pause("reader")`・`metadataRequestController.pause("reader")`・`metadataEnrichmentScheduler.pause("reader")` を同期呼び出し** した上で遷移する（`TR-04`）。
   - `SCR-03` から `TR-07` で `/series/:seriesId` へ戻った際、`AppShell` で `resume("reader")` が実行され、`isSettled === true` の時点で `seriesDetailScroll` を復元・消費クリアする。
3. **Android ハードウェア戻るボタン ＆ `Escape` キー優先度（[screen-transitions.md §4](../screen-transitions.md#4-android-ハードウェア戻るボタンback-button優先制御契約) 準拠）**:
   - **優先度 1（書誌/コレクション保存・ロック切替中のブロック：`isBackBlocked = isSavingMetadata || isSavingCollections`）**: 候補適用・手動編集保存・ロック切替・コレクション作成/所属保存の DB 書き込み中は `setBackBlocked(true)` を設定し、ヘッダー戻る `disabled`・モーダル閉鎖抑止・ブラウザ `popstate` 抑止・Android `backButton` 無視を一貫適用する。
   - **優先度 2（モーダル閉鎖）**: `MetadataSearchModal`・`SeriesMetadataEditModal`・`SeriesCollectionsModal` のいずれかが開いており `!isBackBlocked` の状態では、`onRegisterModalBack` 経由の Android `backButton`・キーボード `Escape`・バックドロップクリックのすべてで `/series/:seriesId` から離脱せずモーダルのみを閉じる（再検索モーダル閉鎖時は進行中の検索 `AbortController.abort()` も即時実行する）。
   - **優先度 4（`SCR-01` への復帰）**: モーダルが閉じており `!isBackBlocked` の場合は `TR-05` で `/` へ戻る。

---

## 3. コンポーネント構成・親子分離・Storybook VRT 決定論性契約

| コンポーネント              | ファイルパス                                             | 責務（テスト分離方針）                                                                                                                                                    |
| :-------------------------- | :------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `SeriesDetailPage`          | `src/features/series-detail/SeriesDetailPage.tsx`        | `Series`/`Volumes`/`ReadingProgress`/`DriveSyncRoots`/`Collections` 取得、表紙＆書誌インプレース更新、書誌再検索・手動編集・ロック保存・コレクション所属・優先度 1/2 統合 |
| `SeriesDetailHeader`        | `src/features/series-detail/SeriesDetailHeader.tsx`      | セーフエリア対応上部ヘッダー（`0.625rem` 統一）、「本棚へ戻る」ボタン（`isBackBlocked` 連動 `disabled`）、1 行省略タイトル（バージョン非表示、Pure Presentational）       |
| `SeriesSummaryCard`         | `src/features/series-detail/SeriesSummaryCard.tsx`       | 代表表紙、作品タイトル・読み、著者、出版社/レーベル、巻数/読了/連載状況/既刊数/ロックバッジ、タグ、所属コレクションチップ、開閉式あらすじ、ソースバッジ、CTA＆管理ボタン  |
| `MetadataSearchModal`       | `src/features/series-detail/MetadataSearchModal.tsx`     | 3 API 書誌候補再検索フォーム、統合候補カード一覧、部分失敗警告、適用 CTA、`useModalFocusTrap` モーダル（Pure Presentational）                                             |
| `SeriesMetadataEditModal`   | `src/features/series-detail/SeriesMetadataEditModal.tsx` | 書誌手動編集フォーム（タイトル・読み・著者・出版社・レーベル・連載状況・既刊巻数・タグ・あらすじ・ロック）、バリデーション、`useModalFocusTrap`                           |
| `SeriesCollectionsModal`    | `src/features/series-detail/SeriesCollectionsModal.tsx`  | 手動コレクション複数選択チェックボックス、インライン新規手動棚作成フォーム、保存 CTA、`useModalFocusTrap` モーダル（Pure Presentational）                                 |
| `SeriesVolumeListSection`   | `src/features/series-detail/SeriesVolumeListSection.tsx` | シリーズ内表紙エラー再試行バー、単巻・合本バッジ・サイズ・ステータス・進捗バー付きの所属巻一覧表示と巻選択コールバック（Pure Presentational）                             |
| `SeriesDetailEmptyState`    | `src/features/series-detail/SeriesDetailEmptyState.tsx`  | 未存在 `seriesId` または有効巻 0 件時の案内カード＋「本棚へ戻る」ボタン（Pure Presentational）                                                                            |
| `CoverThumbnail`            | `src/shared/ui/CoverThumbnail.tsx`                       | `SCR-01` / `SCR-02` 共用の表紙 `Blob` `ObjectURL` 表示（厳格 `revokeObjectURL`）・`error` バッジ・タイポグラフィプレースホルダコンポーネント                              |
| `useViewportVolumeObserver` | `src/shared/ui/useViewportVolumeObserver.ts`             | `SCR-01` / `SCR-02` 共用の `data-cover-volume-id` 要素 `IntersectionObserver` 監視による `viewport-high` 表紙抽出優先度同期フック                                         |

- **親子分離 UT**: 親 `SeriesDetailPage` の単体テストでは直下の子コンポーネント（`SeriesDetailHeader`, `SeriesSummaryCard`, `MetadataSearchModal`, `SeriesMetadataEditModal`, `SeriesCollectionsModal`, `SeriesVolumeListSection`, `SeriesDetailEmptyState`）をすべて `vi.spyOn(...).mockImplementation(() => null)` で完全分離する。同様に `SeriesSummaryCard` / `SeriesVolumeListSection` の単体テストでは `CoverThumbnail` を `vi.spyOn` で分離する。
- **Storybook / VRT 決定論性保証**: `SeriesDetailPageProps` の `initialSnapshot?: SeriesDetailPageInitialSnapshot`（`loading` / `ready`［`series` + 巻配列 + オプショナルな `isGoogleConnected` / `isSyncing` / `manualCollections` / `assignedCollectionIds` / `searchModalState` / `editModalState` / `collectionsModalState`］/ `empty`）により、タブレット縦 `768px` / スマホ縦 `375px` VRT を 100% 決定論的に描画する。

---

## 4. 受け入れ条件（`AC-SD-xx`）

|   AC ID    | 受け入れ条件                                                                                                                                                                                                                                                                                                            |
| :--------: | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `AC-SD-01` | `SCR-01` からの詳細遷移（本引き抜きプレビュー「詳細・巻一覧」・`all-filtered` `SeriesCard`・検索モーダル「詳細」）により `/series/:seriesId`（`SCR-02`）へ遷移（`TR-01`）でき、作品タイトル・著者・所持巻数・読了数サマリ・代表表紙（未抽出時はプレースホルダ）がネットワーク通信ゼロ（IndexedDB 完結）で表示される。   |
| `AC-SD-02` | 有効な同期ルート配下かつ `isTrashed === 0` の所属巻（単巻・小数巻・上下巻・合本・単発本）が決定論的昇順で表示され、合本バッジおよび各巻の読書ステータス（`未読` / `読書中` / `読了`）・ページ進捗バーが表示される。                                                                                                     |
| `AC-SD-03` | 作品サマリのプライマリ CTA または任意の巻行を選択すると、現在スクロール位置を保持し表紙抽出キュー・書誌リクエスト／補完スケジューラを一時停止した上で起点 `series-detail` として `/read/volume/:volumeId`（`SCR-03`）が起動（`TR-04`）し、終了時（`TR-07`）にスクロール位置が復元される。                               |
| `AC-SD-04` | 存在しない `seriesId`・論理削除済みシリーズ・または有効巻 0 件（全巻ゴミ箱化／ルート一時無効化中）の場合はクラッシュせず案内ビュー（`series-detail-empty`）と「本棚へ戻る」ボタンを表示する。                                                                                                                           |
| `AC-SD-05` | ヘッダー戻るボタン・案内ビュー戻るボタン・ブラウザ戻る・Android ハードウェア戻る（優先度 4）で `/` へ復帰（`TR-05`）し、`SCR-01` の表示モード（L0/館内 L1・L2/全館絞り込み）・選択書架・ソート順・選択コレクション・適用フィルタおよびスクロール位置が復元される。                                                      |
| `AC-SD-06` | `SCR-02` の全コンポーネントが 1対1 の `*.stories.tsx`・親子分離 `*.test.tsx`（C0/C1/Functions/Lines 100%）・決定的初期状態注入による 768px/375px VRT を PASS する。                                                                                                                                                     |
| `AC-SD-07` | `SCR-02` で可視領域の `pending` 巻が `viewport-high` で優先抽出されてスクロール位置を崩さずインプレース反映され、シリーズ内に `coverStatus === "error"` の巻が存在する場合は再試行バーから当該シリーズのエラー巻を再抽出できる。                                                                                        |
| `AC-SD-08` | `SeriesSummaryCard` に取得済み書誌メタデータ（読み仮名・出版社/レーベル・連載状況/既刊巻数・ジャンルタグ・120 文字超折りたたみ式あらすじ・取得元ソースバッジ・書誌ロック状態バッジ）が表示され、バックグラウンド自動補完完了イベントでインプレース反映される。                                                          |
| `AC-SD-09` | 「書誌を再検索」から `MetadataSearchModal` を開き、タイトル・任意著者で 3 API 並列検索した統合候補カード（取得元バッジ付き・一部失敗時は部分警告付き）から選択適用すると、旧誤マッチ残骸を残さず一括置換・`metadataLocked = true`・`updatedAt` 更新で永続化される（OFF ルート所属でも利用可）。                         |
| `AC-SD-10` | 「手動で編集」から `SeriesMetadataEditModal` を開き、タイトル（必須）・読み仮名（ひらがな自動正規化）・著者・出版社・レーベル・連載状況・既刊巻数・タグ・あらすじ・ロック状態をバリデーション付きで編集保存でき、またサマリ上のロック切替トグルで `metadataLocked` を即時切替できる。                                   |
| `AC-SD-11` | `MetadataSearchModal` / `SeriesMetadataEditModal` 表示中は背面 `inert` 化・`useModalFocusTrap`（`useLayoutEffect` フォーカス捕捉＆`fallbackFocusRef` 復帰）が機能し、`backButton`/`Escape`/バックドロップでモーダルのみ閉じる（優先度 2）。書誌保存・ロック切替中は優先度 1 で戻る・閉鎖を抑止する。                    |
| `AC-SD-12` | 書誌保存・ロック切替で DB 例外が発生した場合は直前の表示状態へロールバックして `role="alert"` でエラー通知し、クラッシュせず再試行できる。                                                                                                                                                                              |
| `AC-SD-13` | `SeriesSummaryCard` に所属手動コレクションチップ一覧（1 件以上時）および「コレクション設定」ボタンを表示でき、`SeriesCollectionsModal` から複数手動コレクションの所属設定・解除およびその場での新規手動コレクション作成（自動チェック）を単一 `rw` トランザクション（Tombstone 復活・`updatedAt` 更新）で永続化できる。 |
| `AC-SD-14` | `SeriesCollectionsModal` 表示中は背面 `inert` 化・`useModalFocusTrap`（`fallbackFocusRef` 復帰）および非保存時の優先度 2 閉鎖（`backButton`/`Escape`/バックドロップ）が機能し、コレクション作成・所属保存中は優先度 1 で戻る・閉鎖を抑止し、DB 例外時は `role="alert"` で安全にエラー通知する。                         |
