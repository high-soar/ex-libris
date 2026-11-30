---
type: spec-delta
title: "Issue #125 差分仕様: 五十音/多軸ソート・10ms インクリメンタル複合検索（HO-14）＆ ヘッダー検索ダイアログ（SCR-01）"
description: "Intl.Collator('ja') による 6 軸五十音/作者ソート、事前正規化インメモリ検索インデックス（BookshelfFilterCriteria 共有契約）、5,000 冊規模・50ms 以内（目標 10ms 台）HO-14 ベンチマーク、およびハイブリッド型ヘッダー 🔍 検索ダイアログ（優先度 2 戻る・useModalFocusTrap・背面 inert）と SCN-08 IT 計画を定義する差分仕様"
status: "Completed (Archived)"
updated: "2026-11-29"
issue: "#125"
tags:
  [
    delta,
    v0.3,
    bookshelf,
    sorting,
    search,
    incremental-search,
    benchmark,
    ho-14,
    scr-01,
    modal,
    focus-trap,
  ]
related_specs:
  - docs/index.md
  - docs/specs/requirements.md
  - docs/specs/architecture.md
  - docs/specs/db-schema.md
  - docs/specs/screen-transitions.md
  - docs/specs/features/bookshelf.md
  - docs/specs/providers/filename-parser.md
  - docs/guidelines/workflow.md
  - docs/guidelines/testing.md
  - docs/quality/bug-and-handover-log.md
related_tests:
  - src/shared/bookshelf/bookshelfSearchEngine.test.ts
  - src/shared/bookshelf/seriesOrdering.test.ts
  - src/features/bookshelf/bookshelfViewModel.test.ts
  - src/features/bookshelf/bookshelfUiStateStore.test.ts
  - src/features/bookshelf/BookshelfHeader.test.tsx
  - src/features/bookshelf/BookshelfSearchModal.test.tsx
  - src/features/bookshelf/BookshelfToolbar.test.tsx
  - src/features/bookshelf/BookshelfPage.test.tsx
  - src/App.test.tsx
  - test/vrt/vrt.spec.ts
  - test/it/bookshelf-drive-reader.spec.ts
  - test/it/bookshelf-search-sort.spec.ts
---

# Issue #125 差分仕様: 五十音/多軸ソート・10ms インクリメンタル複合検索（`HO-14`）＆ ヘッダー検索ダイアログ（`SCR-01`）

## 1. 背景・目的（Why）

- `v0.2` で実装した 4 軸基本ソート（単純コードポイント比較）から発展させ、NDL 書誌補完等で整備された読み仮名（`titleReading`）を用いた **正確な五十音ソート・作者ソート** を実現する。
- 5,000 冊規模の蔵書に対してもネットワーク通信ゼロ（100% ローカル IndexedDB 完結）かつ **50ms 以内（目標 10ms 台 / `NFR-03`・`HO-14`）** で応答するインクリメンタル複合検索エンジンを構築し、次 Issue `#126`（スマートコレクション `smartFilterJson`）でも再利用できる純粋データ契約を確立する。
- UI 面では、普段の本棚画面を検索ボックスで圧迫しない **ヘッダー 🔍 アイコンから起動するハイブリッド型蔵書検索ダイアログ（`SCR-01`）** を実装し、`v0.4` の個人用「高速図書館」本棚 UX（ルートフォルダ単位の「館」スコープ連動）へそのまま接続できる基盤を整える。

### 1.1 Step 1 合意事項（`/grill-me` 確定内容：`Q1`〜`Q6`）

1. **発売日ソートの扱い（Q1）**:
   - 現行 `SeriesRecord` / `VolumeRecord` および公開書誌クライアントに `publishedDate` フィールドは存在しないため、発売日ソートは対象外とし、既存フィールドで完結する多軸ソートへ整理する（[requirements.md §4](../../requirements.md#4-全機能カタログとマイルストーン割当マトリクス) も同期更新）。
2. **多軸ソートラインナップ＆UI（Q2）**:
   - 既存の 1 セレクト UI（`BookshelfToolbar`）を維持した **6 軸セレクト** とする：`lastReadDesc`（最近読んだ順）、`addedDesc`（追加日順）、`titleAsc`（五十音順（あ→ん））、`titleDesc`（五十音逆順（ん→あ））、`authorAsc`（作者順（あ→ん））、`volumeCountDesc`（巻数が多い順）。
   - 五十音比較は `Intl.Collator("ja", { sensitivity: "base", numeric: true })`（清音/濁音/半濁音/小書き仮名・数値自然順対応）を採用し、著者未設定は末尾、最終タイブレークは `seriesId` 昇順とする。
3. **ヘッダー 🔍 検索ダイアログと本棚グリッドの連携 UX（Q3）**:
   - **ハイブリッド型** を採用する。ダイアログ内で即時インクリメンタル結果表示＆直接リーダー起動（`TR-02b`）／シリーズ詳細遷移（`TR-01`）ができ、さらに「本棚に適用」でメイングリッドへ絞り込み反映できる。
   - メイングリッド絞り込み適用中は `BookshelfToolbar` にアクティブ条件チップ＋「絞り込み解除」ボタンを表示し、`TR-01`/`TR-03`/`TR-05`/`TR-09` 往復時は `bookshelfUiStateStore` で適用中フィルタ・検索ダイアログ前回条件・ソート順・スクロール位置を復元する（遷移後にダイアログ自体は閉じた状態へ戻す）。
4. **複合検索の対象フィールド＆構造化フィルタ（Q4）**:
   - テキスト検索（スペース区切り AND・NFKC＋ひらがな統一＋大小文字無視）の対象は `title`, `titleReading`, `authors`, `publisher`, `label`, `tags` とする（`synopsis`・`rawFileName` はノイズ防止・高速化のため除外）。
   - 構造化フィルタは `#126` スマートコレクションと共有可能な純粋型 `BookshelfFilterCriteria` として定義し、ルートフォルダ（`driveSyncRoots`・複数ルート跨ぎシリーズは指定ルートに有効巻を 1 冊以上持つ場合に一致）、読書状態（`all` / `unread` / `reading` / `completed`）、タグ複数選択（**AND 結合**）をサポートする。
5. **`HO-14`（5,000 冊・50ms 以内）ベンチマーク＆結果表示上限（Q5）**:
   - 500 シリーズ × 10 巻 = 5,000 冊の決定論合成蔵書データに対し、UT で事前構築検索インデックスによる検索＋五十音ソートの **`< 50ms`（目標 10ms 台）を厳格アサート** し、Playwright IT で 5,000 冊 IndexedDB 環境におけるネットワーク通信ゼロ（0 リクエスト）確認＋実測応答時間の `test.info().annotations` 記録（CI 健全性上限 `< 500ms` アサート）を行う。
   - 検索ダイアログ内プレビューは DOM 負荷対策として **上位 50 件上限**（`SEARCH_MODAL_MAX_PREVIEW_ITEMS = 50`）とし、超過時は「他 N 件の結果があります。『本棚に適用』で全件確認できます」と案内する。
6. **Android 実機検証タイミング（Q6）**:
   - ネイティブ層や外部通信の変更を含まないため **区分 B（`v0.3 Milestone 完了前`）** とし、`HO-17` として実機確認観点（モバイル縦画面での検索ダイアログ＋ソフトウェアキーボード併用操作、Android ハードウェア戻る優先度 2 閉鎖）を登録の上、`#126` 完了後の `v0.3` Milestone Step 2 で一括実施する。

### 1.2 対象外スコープ

- 発売日ソート（現行スキーマに `publishedDate` なし）
- カスタム / スマートコレクション永続化・管理 UI（→ `#126` `[v0.3][4/4]`）
- 検索ダイアログからの「棚へ →」ワープ、第 0 層書庫エントランス、90°回転集密書架、棚板仮想化（→ `v0.4`）

---

## 2. 新規作成・変更対象の App 全体正本一覧

|   種別   | 正本ファイル                                                        | 変更概要                                                                                                                                                                                                                                         |
| :------: | :------------------------------------------------------------------ | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **更新** | [requirements.md](../../requirements.md)                            | §4 機能カタログの「発売日/作者ソート」を「作者/多軸ソート」へ同期修正（Q1 反映）                                                                                                                                                                 |
| **更新** | [bookshelf.md](../../features/bookshelf.md)                         | §1 ヘッダー 🔍 ボタン・6 軸五十音/多軸ソート・ツールバー絞り込みチップ・`BookshelfSearchModal`（ハイブリッド型）・フィルタ 0 件空状態、§2 状態復元・インプレース反映拡張、§3 モジュール構成・親子分離、§4 `AC-BS-10` 更新＆`AC-BS-14`〜`17` 追加 |
| **更新** | [screen-transitions.md](../../screen-transitions.md)                | §3 `TR-01`/`TR-02b`/`TR-03`/`TR-05`/`TR-08`/`TR-09` の検索/フィルタ復元・ダイアログ経由遷移追記、§4 優先度 2 に `SCR-01` `BookshelfSearchModal` 追記、§5 `SCN-05` 同期＆`SCN-08` 追加                                                            |
| **更新** | [architecture.md](../../architecture.md)                            | §1.1 Layer 4 に `bookshelfSearchEngine`・`BookshelfSearchModal`・`AppShell` `SCR-01` 優先度 2 戻る・`bookshelfUiStateStore` 検索/フィルタ保持を追記                                                                                              |
| **更新** | [bug-and-handover-log.md](../../../quality/bug-and-handover-log.md) | `R1-05` に従い No. 18・19 の `PR #150` を `PR #150 @ 32fc8fd` へ正規化し、`HO-17`（`#125` Android 実機検証・区分 B）を新規登録                                                                                                                   |

---

## 3. 追加・変更する仕様の差分詳細

### 3.1 五十音/多軸ソート・10ms 複合検索エンジン・5,000 冊 UT ベンチマーク（MK-1）

1. **`src/shared/bookshelf/seriesOrdering.ts`（6 軸五十音/多軸ソート）**:
   - `BookshelfSortOrder` を `"lastReadDesc" | "addedDesc" | "titleAsc" | "titleDesc" | "authorAsc" | "volumeCountDesc"` へ拡張し、`SortableSeriesFields` へ `readonly authors: readonly string[]` を追加する。
   - 日本語五十音コレーター `new Intl.Collator("ja", { sensitivity: "base", numeric: true })` による比較関数 `compareJapaneseAsc(a, b)` を導入し、以下を決定論的に実装する：
     - `titleAsc`: `compareJapaneseAsc(a.titleReading, b.titleReading)` → `compareJapaneseAsc(a.title, b.title)` → コードポイント `seriesId` 昇順。
     - `titleDesc`: `compareJapaneseAsc(b.titleReading, a.titleReading)` → `compareJapaneseAsc(b.title, a.title)` → コードポイント `seriesId` 昇順。
     - `authorAsc`: 先頭非空著者（`authors.find((author) => author.trim().length > 0)?.trim() ?? ""`）が空のシリーズは常に末尾へ配置し、両者非空なら `compareJapaneseAsc(aAuthor, bAuthor)` → `titleAsc` タイブレーク。
     - `lastReadDesc` / `addedDesc` / `volumeCountDesc`: 既存優先順位を維持しつつタイブレークを `titleAsc`（五十音コレーター）へ統一。
2. **`src/shared/bookshelf/bookshelfSearchEngine.ts`（新設・Layer 4 純粋検索モジュール）**:
   - `#126` スマートコレクション（`smartFilterJson`）とそのまま共有可能なシリアライズ可能型を定義する：
     ```ts
     export type BookshelfReadStatusFilter = "all" | ReadStatus;

     export interface BookshelfFilterCriteria {
       readonly query: string;
       readonly rootFolderId: string | null;
       readonly readStatus: BookshelfReadStatusFilter;
       readonly tags: readonly string[];
     }
     ```
   - `EMPTY_BOOKSHELF_FILTER_CRITERIA`、`hasActiveBookshelfFilter(criteria)`、`normalizeSearchText(input)`（`textNormalization.ts` の NFKC・カタカナ→ひらがな・小文字化・空白正規化を再利用）、`tokenizeSearchQuery(query)`（正規化後のスペース区切り非空トークン配列）を提供する。
   - `SearchableSeriesItem`（`SortableSeriesFields` + `publisher`, `label`, `tags`, `readStatus`, `rootFolderIds`）に対する事前正規化済みインメモリインデックス `SeriesSearchIndex<T>` を構築する `buildSeriesSearchIndex(items)` を提供し、各エントリに `searchableText`（`title` / `titleReading` / `authors` / `publisher` / `label` / `tags` を連結正規化した単一文字列）、`rootFolderIdSet: ReadonlySet<string>`、`tagSet: ReadonlySet<string>` を保持する。
   - `searchAndSortSeries(index, criteria, sortOrder)` により、`rootFolderId`（`rootFolderIdSet.has`）→ `readStatus` → `tags`（全選択タグの AND 一致）→ `tokens`（全トークンの `searchableText.includes` AND 一致）でフィルタし、`sortSeriesItems` で整列して返す。
   - `collectAvailableTags(items)` により、全蔵書に付与されたユニークなタグ一覧を `compareJapaneseAsc` 昇順で返す。
   - **`HO-14` UT ベンチマーク（`src/shared/bookshelf/bookshelfSearchEngine.test.ts`）**: 500 シリーズ × 10 巻 = 5,000 冊規模の決定論合成データに対し、`buildSeriesSearchIndex` 済みの複合検索（キーワード＋ルート＋状態＋複数タグ）および全 6 軸ソート（特に `titleAsc` / `authorAsc`）の応答時間が **`< 50ms`** であることを厳格アサートする。
3. **`src/features/bookshelf/bookshelfViewModel.ts` ＆ `src/features/bookshelf/bookshelfUiStateStore.ts`**:
   - `BookshelfSeriesCardItem` に `publisher: string`, `label: string`, `tags: readonly string[]`, `rootFolderIds: readonly string[]` を追加し、`buildBookshelfSeriesItems` で所属有効巻の `rootFolderId` を重複排除して格納する。
   - `BookshelfUiState` に `appliedFilter: BookshelfFilterCriteria`・`searchDraftFilter: BookshelfFilterCriteria` およびアクション `setAppliedFilter`・`clearAppliedFilter`・`setSearchDraftFilter`・`resetSearchFilters` を追加し、`resetBookshelfUiState()` で初期値 `EMPTY_BOOKSHELF_FILTER_CRITERIA` へ戻す。

### 3.2 ヘッダー 🔍 ボタン・ツールバー 6 軸＆フィルタチップ・検索ダイアログ UI ＆ VRT（MK-2）

1. **`src/features/bookshelf/BookshelfHeader.tsx`**:
   - 右側アクション群の先頭に **検索ボタン（🔍）**（`data-testid="header-search-button"`, `aria-label="蔵書を検索"`）を追加する。
   - `canSearch: boolean`（有効 Drive シリーズが 1 件以上あるとき `true`、0 件時は `disabled`）および `hasActiveFilter: boolean`（本棚にフィルタ適用中はアクティブインジケータドット＋視覚強調）と `onOpenSearch: () => void` を受け取る。
2. **`src/features/bookshelf/BookshelfToolbar.tsx`**:
   - ソート `<select data-testid="bookshelf-sort-select">` を 6 軸（`最近読んだ順`・`追加日順`・`五十音順（あ→ん）`・`五十音逆順（ん→あ）`・`作者順（あ→ん）`・`巻数が多い順`）へ拡張する。
   - フィルタ適用時（`hasActiveFilter === true`）は件数表示を `絞り込み中: ${filteredSeriesCount} / 全 ${totalSeriesCount} 作品（${filteredVolumeCount} / ${totalVolumeCount} 冊）` とし、アクティブ条件チップ一覧（`data-testid="bookshelf-active-filters"`：キーワード、ルートフォルダ名、読書状態、選択タグ）および **「絞り込み解除」ボタン**（`data-testid="bookshelf-clear-filter-button"`）を表示する。
3. **`src/features/bookshelf/BookshelfSearchModal.tsx`（新設・1 対 1 `.stories.tsx` / `.test.tsx`）**:
   - `SEARCH_MODAL_MAX_PREVIEW_ITEMS = 50` を定数定義する。
   - `useModalFocusTrap({ isOpen, containerRef, fallbackFocusRef })`・`role="dialog"`・`aria-modal="true"`・`aria-labelledby`・`Escape` キー閉鎖・バックドロップクリック閉鎖を実装する（閉鎖 Story は `tags: ["skip-vrt"]`）。
   - ダイアログ構成：
     - ヘッダー：見出し「蔵書を検索」＋「閉じる」ボタン（`data-testid="bookshelf-search-close-button"`）。
     - キーワード入力欄（`data-testid="bookshelf-search-input"`, `placeholder="タイトル・読み・著者・出版社・タグで検索..."`）＋入力クリアボタン（`data-testid="bookshelf-search-clear-query-button"`）。
     - ルートフォルダスコープ切替（`data-testid="bookshelf-search-root-select"`：`全ルート` ＋ 有効 `driveSyncRoots` の各 `folderName`）。
     - 読書状態フィルタチップ群（`data-testid="bookshelf-search-status-all"` / `unread` / `reading` / `completed`、`aria-pressed`）。
     - タグ複数選択チップ群（`availableTags.length > 0` 時のみ表示、`data-testid="bookshelf-search-tag-chip"`、`aria-pressed`、AND 結合）。
     - ヒット件数サマリ（`data-testid="bookshelf-search-result-count"`）＋インクリメンタル結果リスト（上位 50 件まで `data-testid="bookshelf-search-result-item"` を表示し、各行に作品名・著者・所持巻数・読書状態・シリーズ詳細遷移ボタン `data-testid="bookshelf-search-open-detail"`［`TR-01`］・クイック起動ボタン `data-testid="bookshelf-search-quick-read"`［`TR-02b`］を配置）。
     - 50 件超過時は案内（`data-testid="bookshelf-search-overflow-notice"`：`他 ${totalCount - 50} 件の結果があります。「本棚に適用」で全件確認できます`）、0 件時は空状態（`data-testid="bookshelf-search-empty"`）を表示。
     - フッター：「条件をリセット」（`data-testid="bookshelf-search-reset-button"`）およびプライマリ「本棚に適用」（`data-testid="bookshelf-search-apply-button"`）。

### 3.3 `AppShell` `SCR-01` 優先度 2 戻る制御 ＆ `BookshelfPage` 統合・VRT（MK-3）

1. **`src/App.tsx`（`AppShell`）**:
   - `bookshelfModalBackRef` を追加し、`BookshelfPage` へ `onRegisterModalBack` を渡す。`routeName === "bookshelf"` 時にハードウェア戻るボタンが押された際、`bookshelfModalBackRef.current` が登録されていれば優先度 2 で検索ダイアログのみを閉じ、未登録なら従来通り優先度 5 で `appBridge.minimizeApp()` を呼ぶ。
2. **`src/features/bookshelf/BookshelfPage.tsx`**:
   - `loadShelfData()` で有効な `DriveSyncRootRecord` 一覧（`activeRoots: readonly { folderId: string; folderName: string }[]`）も state に保持する。あわせて、`SCR-04` でのルート無効化・削除後に `TR-09` 復帰した場合などの失効整合性を保つため、`appliedFilter.rootFolderId` または `searchDraftFilter.rootFolderId` が `activeRoots` に存在しない場合は該当側の `rootFolderId` のみを `null`（全ルート）へ自動リセットする（他の条件 `query`/`readStatus`/`tags` は維持）。
   - `subscribeSeriesUpdated` のインプレース更新対象に `publisher`, `label`, `tags` を追加し、自動書誌補完の完了結果が即座に検索インデックスへ反映されるようにする。
   - `useMemo` で `searchIndex = buildSeriesSearchIndex(seriesItems)`・`availableTags = collectAvailableTags(seriesItems)`・メイングリッド表示用 `displayedSeriesItems = searchAndSortSeries(searchIndex, appliedFilter, sortOrder)`・ダイアログプレビュー用 `previewSeriesItems = searchAndSortSeries(searchIndex, searchDraftFilter, sortOrder)` を算出する。
   - **フィルタ同期・解除ルール**:
     - ダイアログ起動時：`!hasActiveBookshelfFilter(searchDraftFilter) && hasActiveBookshelfFilter(appliedFilter)` の場合は `setSearchDraftFilter(appliedFilter)` で同期する（ダイアログ内で編集済みの下書き条件がある場合はそのまま再開）。
     - ツールバーまたはフィルタ 0 件案内からの「絞り込み解除」実行時：`resetSearchFilters()` を呼び出し、`appliedFilter` と `searchDraftFilter` の双方を `EMPTY_BOOKSHELF_FILTER_CRITERIA` へリセットする（解除直後に 🔍 を開き直して旧条件が復活する混乱を防止）。
   - 背面コンテンツ全体を `<div inert={isSearchModalOpen}>` でラップし、`onRegisterModalBack` へダイアログ閉鎖ハンドラを登録する。
   - 「本棚に適用」実行時は `setAppliedFilter(searchDraftFilter)`・ダイアログ閉鎖・`window.scrollTo(0, 0)` を行う。ダイアログ内からの詳細遷移（`TR-01`）・クイック起動（`TR-02b`）時はダイアログを閉じつつ `scrollY`・`appliedFilter`・`searchDraftFilter`・`sortOrder` を保持して遷移する。
   - 有効シリーズが 1 件以上あるが `displayedSeriesItems.length === 0` の場合は、`SeriesGridSection` の代わりに絞り込み結果 0 件案内（`data-testid="bookshelf-filter-empty-state"`＋「絞り込みを解除」ボタン）を表示する。
   - `BookshelfPageInitialSnapshot` にオプショナルな `activeRoots`・`appliedFilter`・`searchModalOpen`・`searchDraftFilter` を追加し、1280px / 375px VRT を決定論化する。

### 3.4 Playwright IT `SCN-08` 新設・`HO-14` 5,000 冊計測・全シナリオ回帰・アーカイブ（Step 4 IT）

- `test/it/bookshelf-search-sort.spec.ts`（`SCN-08`）を新設し、以下を実ブラウザ IndexedDB 環境で検証する：
  1. 6 軸五十音/多軸ソート（清音・濁音・半濁音・小書き仮名・数値自然順・`titleAsc`/`titleDesc`・`authorAsc`［著者なし末尾］・`lastReadDesc`/`addedDesc`/`volumeCountDesc`）とリロードなしの即時切替。
  2. ヘッダー 🔍 検索ダイアログの複合検索（ひらがな/カタカナ・全半角・スペース AND、ルートフォルダスコープ切替、読書状態、タグ複数 AND、0 件表示・条件リセット）、ダイアログ内からの直接詳細遷移（`TR-01`）およびクイックリーダー起動（`TR-02b`）。
  3. 「本棚に適用」によるメイングリッド絞り込み・ツールバー条件チップ表示・フィルタ 0 件案内・解除、および `SCR-02` / `SCR-04` 往復（`TR-01`/`TR-05`/`TR-03`/`TR-09`）でのソート順・適用フィルタ・スクロール位置復元。
  4. モーダル表示中の `Escape` / バックドロップ / Android ハードウェア戻る優先度 2 閉鎖（閉鎖後の再戻るで優先度 5 `minimizeApp()` が動作すること）。
  5. **`HO-14`（`NFR-03`）5,000 冊規模ベンチマーク**: 500 シリーズ × 10 巻 = 5,000 冊の合成蔵書を IndexedDB へ投入した状態で、外部ネットワークリクエスト監視 0 件（通信ゼロ）をアサートしつつ、検索ダイアログ入力→上位 50 件プレビュー＋「他 N 件」案内描画および五十音ソート切替の応答時間を `performance.now()` で計測し、`test.info().annotations` へ記録＋CI 健全性上限（`< 500ms`）をアサートする。
- 既存 `SCN-01`〜`SCN-07` 全件回帰 100% PASS を確認し、`HO-14` を `Resolved` へ更新、本差分仕様を `docs/specs/changes/archive/issue-125-sort-search-dialog.md` へ移動して `Closes #125` PR を作成する。

---

## 4. テスト計画（4層 TDD・100% カバレッジ・VRT・IT）

| レイヤー / 区分              | 対象モジュール・検証観点                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| :--------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Layer 4 Sort / Search UT** | `seriesOrdering.test.ts`（6 軸・濁音/半濁音/小書き/数値自然順・`titleDesc`・`authorAsc` 空著者末尾・タイブレーク）、`bookshelfSearchEngine.test.ts`（正規化・スペース AND・ルート跨ぎ・状態・タグ複数 AND・`collectAvailableTags`・**5,000 冊 `< 50ms` 厳格ベンチマーク `HO-14`**）                                                                                                                                                                                                                      |
| **Layer 4 Store / VM UT**    | `bookshelfViewModel.test.ts`（`publisher`/`label`/`tags`/`rootFolderIds` 集約）、`bookshelfUiStateStore.test.ts`（`appliedFilter`/`searchDraftFilter` 更新・解除・`resetBookshelfUiState`）                                                                                                                                                                                                                                                                                                              |
| **Layer 4 UI / VRT**         | `BookshelfHeader.test.tsx`（🔍 ボタン活性/非活性/フィルタ中強調）、`BookshelfToolbar.test.tsx`（6 軸セレクト・絞り込み件数・条件チップ・解除）、`BookshelfSearchModal.test.tsx`（1 対 1 Story・50 件上限＆超過案内・0 件・`useModalFocusTrap`・`Escape`/バックドロップ）、`BookshelfPage.test.tsx`（親子完全分離・`inert`・`onRegisterModalBack`・`subscribeSeriesUpdated`・フィルタ 0 件案内）、`App.test.tsx`（`SCR-01` 優先度 2 戻る → 優先度 5 最小化）、全件 100% カバレッジ・1280px/375px VRT PASS |
| **Playwright IT (`SCN-08`)** | `test/it/bookshelf-search-sort.spec.ts` 新設（6 軸ソート・複合検索・ハイブリッド適用・往復復元・戻る優先度 2・**5,000 冊通信ゼロ＆実測 `annotations` 記録 `HO-14`**）＋ 既存 `SCN-01`〜`SCN-07` 全件回帰 100% PASS                                                                                                                                                                                                                                                                                       |

---

## 5. 申し送り事項（`HO-xx`）・Android 実機検証計画・Sub-issue 分割

### 5.1 Android 実機検証の実施判断（区分 B：`v0.3 Milestone 完了前`・`HO-17` 登録）

- [workflow.md §2.2](../../../guidelines/workflow.md#22-android-実機検証の実施判断基準と試験項目表フォーマット) の基準に基づき、本 Issue はネイティブプラグイン・外部通信の変更を含まず 100% ローカル IndexedDB 完結であるため、**区分 B（`v0.3 Milestone 完了前` に一括実施）** とする。
- 実機確認観点（① モバイル縦画面でのヘッダー 🔍 検索ダイアログ表示とソフトウェアキーボード併用時のスクロール・入力操作性、② 検索ダイアログ表示中の Android ハードウェア戻る優先度 2 閉鎖および閉鎖後の優先度 5 アプリ最小化）を **`HO-17`** として [bug-and-handover-log.md](../../../quality/bug-and-handover-log.md) へ登録し、`#126` 完了後の `v0.3` Milestone Step 2 でまとめて実機検証する。

### 5.2 実装 Sub-issue 分割計画（Step 2 マージ後に起票）

1. **MK-1**: 五十音/6 軸ソート（`seriesOrdering.ts`）・10ms 複合検索エンジン＆5,000 冊 `< 50ms` ベンチマーク（`bookshelfSearchEngine.ts`）・`bookshelfViewModel` / `bookshelfUiStateStore` 拡張（TDD・100% カバレッジ）
2. **MK-2**: `BookshelfHeader`（🔍 ボタン）・`BookshelfToolbar`（6 軸セレクト＆アクティブフィルタチップ）・`BookshelfSearchModal` 新設（1 対 1 Story/UT・`useModalFocusTrap`・50 件上限・1280px/375px VRT）
3. **MK-3**: `AppShell`（`SCR-01` 優先度 2 戻る制御）＆ `BookshelfPage` 統合（背面 `inert`・ハイブリッド適用・`subscribeSeriesUpdated` 追従・フィルタ 0 件案内・1280px/375px VRT）
4. **Step 4 IT**: Playwright `SCN-08`（`test/it/bookshelf-search-sort.spec.ts`）新設・`HO-14` 5,000 冊通信ゼロ＆応答計測記録・全シナリオ回帰 PASS・`HO-14` 精算・差分仕様アーカイブ移動（`Closes #125`）
