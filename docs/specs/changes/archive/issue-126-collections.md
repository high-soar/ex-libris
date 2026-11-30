---
type: spec-delta
title: "Issue #126 差分仕様: カスタム / スマートコレクション基盤（Dexie v4・マイ書架データ＆管理 UI）"
description: "Dexie version(4) 既存 collections/seriesCollections テーブルの FIFO/Tombstone Repository、プロトタイプ汚染耐性 smartFilterJson コーデック、AND 併用コレクション評価エンジン（5,000冊 NFR-03 回帰）、SCR-01 ピルバー・棚管理モーダル・検索ダイアログスマート棚保存/編集、SCR-02 所属設定モーダル、および SCN-09 IT 計画を定義する差分仕様"
status: "Completed (Archived)"
updated: "2026-11-29"
issue: "#126"
tags:
  [
    delta,
    v0.3,
    collections,
    smart-collection,
    dexie,
    bookshelf,
    series-detail,
    scr-01,
    scr-02,
    modal,
    focus-trap,
    lww-sync,
  ]
related_specs:
  - docs/index.md
  - docs/specs/requirements.md
  - docs/specs/architecture.md
  - docs/specs/db-schema.md
  - docs/specs/screen-transitions.md
  - docs/specs/features/bookshelf.md
  - docs/specs/features/series-detail.md
  - docs/guidelines/workflow.md
  - docs/guidelines/testing.md
  - docs/quality/bug-and-handover-log.md
related_tests:
  - src/storage/db.test.ts
  - src/storage/repositories/collectionsRepository.test.ts
  - src/shared/bookshelf/bookshelfSearchEngine.test.ts
  - src/shared/bookshelf/collectionFilterCodec.test.ts
  - src/shared/bookshelf/collectionEvaluation.test.ts
  - src/features/bookshelf/bookshelfUiStateStore.test.ts
  - src/features/bookshelf/BookshelfCollectionBar.test.tsx
  - src/features/bookshelf/CollectionManagerModal.test.tsx
  - src/features/bookshelf/BookshelfToolbar.test.tsx
  - src/features/bookshelf/BookshelfSearchModal.test.tsx
  - src/features/bookshelf/BookshelfPage.test.tsx
  - src/features/series-detail/SeriesCollectionsModal.test.tsx
  - src/features/series-detail/SeriesSummaryCard.test.tsx
  - src/features/series-detail/SeriesDetailPage.test.tsx
  - src/app/ServiceProvider.test.tsx
  - src/App.test.tsx
  - test/vrt/vrt.spec.ts
  - test/it/bookshelf-search-sort.spec.ts
  - test/it/bookshelf-collections.spec.ts
---

# Issue #126 差分仕様: カスタム / スマートコレクション基盤（Dexie v4・マイ書架データ＆管理 UI）

## 1. 背景・目的（Why）

- ジャンルや著者といった書誌軸に加えて、ユーザーが自由に作品を束ねる **カスタムコレクション（手動棚：多対多タグ棚）** と、`#125` の複合検索条件（`BookshelfFilterCriteria`）を保存して 10ms 台で動的に抽出する **スマートコレクション（仮想棚ピン留め）** を整備し、`v0.4` の個人用「高速図書館」における **「マイ書架」** のデータ・管理基盤を完成させる。
- `version(4)` で先行定義済みの `collections` / `seriesCollections` テーブル（`db-schema.md §3.7`）に対する LWW `updatedAt` / Tombstone `deletedAt` 契約を厳守し、`v1.0` の `appDataFolder` 複数端末同期へそのまま接続できる堅牢なストレージ基盤を構築する。

### 1.1 Step 1 合意事項（`/grill-me` 確定内容：`Q1`〜`Q6`）

1. **コレクション選択と既存検索フィルタ（`appliedFilter`）の関係（Q1）**:
   - **AND 併用モデル** を採用する。選択中のコレクション（手動/スマート）を「棚スコープ」とし、その上で検索ダイアログの「本棚に適用（`appliedFilter`）」を重ねてさらに絞り込めるようにする（`v0.4` の書架＋検索モデルと整合）。
2. **手動コレクションへの作品追加・解除 UI の配置（Q2）**:
   - **`SCR-02`（シリーズ詳細の所属チップ＋「コレクション設定」モーダル：複数選択＆その場で新規手動棚作成）** を主軸とし、`SCR-01` は「棚を管理」モーダル（作成・リネーム・並び替え・削除）に集中して `SeriesCard` の 375px 視認性をスッキリ維持する。
3. **スマートコレクションの作成・条件編集導線（Q3）**:
   - 条件契約は `#125` の `BookshelfFilterCriteria`（`query`, `rootFolderId`, `readStatus`, `tags`）を完全共有し、空条件（`hasActiveBookshelfFilter(criteria) === false`）での保存は不可（1 つ以上の条件必須）とする。
   - `BookshelfSearchModal` フッターに「スマート棚として保存」ボタンを配置し、`SCR-01`「棚を管理」モーダルからリネーム・並び替え・削除・条件編集（検索ダイアログを編集モードで開いて上書き保存）を行えるようにする。
4. **`smartFilterJson` 破損・プロトタイプ汚染耐性＆失効ルート評価（Q4）**:
   - 保存形式は `{ version: 1, criteria: BookshelfFilterCriteria }` とし、`Object.prototype.hasOwnProperty.call` 明示ホワイトリスト抽出＋再帰的禁止キー（`__proto__` / `constructor` / `prototype`）検査でプロトタイプ汚染を完全遮断する。
   - 破損 `smartFilterJson` は DB から物理削除せず、診断 WARN 記録＋「条件破損（0 件扱い）」へ安全フォールバックして UI 上から修復（条件編集）または削除可能に保護する。
   - `SCR-04` で無効化・削除された失効 `rootFolderId` を参照するスマート棚は、ユーザー定義条件を勝手に書き換えず 0 件評価とする（ルート再有効化で自動復活）。
5. **名称バリデーション・並び替え・削除確認・ピルバー表示（Q5）**:
   - コレクション名は前後トリム・1〜40 文字・アクティブ棚間の同名重複不可（NFKC・連続空白圧縮・小文字化による正規化一致判定）。
   - 並び替えは「棚を管理」モーダル内の ↑/↓ ボタン（`sortOrder` スワップ）。
   - 削除時はモーダル内インライン確認ステップを挟み、単一 `rw` トランザクションで `collections` と紐づくアクティブ `seriesCollections` をカスケード論理削除（Tombstone: `deletedAt = now, updatedAt = now`）する。現在選択中のコレクションを削除した場合は `すべて`（`selectedCollectionId = null`）へ自動復帰する。
   - `SCR-01` コレクションピルバーには各棚の該当作品数バッジを表示する（有効巻 0 冊の非表示シリーズや論理削除済みシリーズはカウントから除外）。
6. **Android 実機検証タイミング（Q6）**:
   - ネイティブ層・外部通信の変更を含まない 100% ローカル完結実装かつ `v0.3` 最後の機能親 Issue（4/4）であるため、**区分 B（`v0.3 Milestone 完了前`）** とし、実機確認観点を **`HO-18`** として登録の上、`v0.3` Milestone Step 2 で `HO-17` とまとめて一括実機検証する。

### 1.2 対象外スコープ

- 第 0 層書庫エントランス・90°回転集密書架・階層ダイブ・棚板平置き上下スクロール＆仮想化（→ `v0.4`）
- `appDataFolder` 経由でのコレクション複数端末 LWW 同期（→ `v1.0`、ただし本 Issue で `updatedAt` / `deletedAt` 契約を厳守）

---

## 2. 新規作成・変更対象の App 全体正本一覧

|   種別   | 正本ファイル                                                        | 変更概要                                                                                                                                                                                              |
| :------: | :------------------------------------------------------------------ | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **更新** | [db-schema.md](../../db-schema.md)                                  | §3.7 `collections` / `seriesCollections` のカラム定義・`CollectionsRepository` 契約（FIFO・単一 `rw` カスケード論理削除・`smartFilterJson` 保護）詳細化、§4 DI 反映                                   |
| **更新** | [bookshelf.md](../../features/bookshelf.md)                         | §1 コレクションピルバー（`BookshelfCollectionBar`）・棚管理モーダル（`CollectionManagerModal`）・`BookshelfSearchModal` スマート棚保存/編集・AND 併用、§2 状態復元、§3 構成、§4 `AC-BS-18`〜`21` 追加 |
| **更新** | [series-detail.md](../../features/series-detail.md)                 | §1 `SeriesSummaryCard` 所属コレクションチップ＆「コレクション設定」ボタン・`SeriesCollectionsModal` 新設、§2 戻る優先度 1/2 拡張、§3 構成、§4 `AC-SD-13`〜`14` 追加                                   |
| **更新** | [screen-transitions.md](../../screen-transitions.md)                | §3 `TR-02b`/`TR-03`/`TR-09` へ選択コレクション保持/復元追記、§4 優先度 1（コレクション保存中）・優先度 2（`CollectionManagerModal`/`SeriesCollectionsModal`）、§5 `SCN-09` 追加                       |
| **更新** | [architecture.md](../../architecture.md)                            | §1.1 Layer 3 に `CollectionsRepository`、Layer 4 に `collectionFilterCodec`/`collectionEvaluation`/`BookshelfCollectionBar`/`CollectionManagerModal`/`SeriesCollectionsModal` を追記                  |
| **更新** | [bug-and-handover-log.md](../../../quality/bug-and-handover-log.md) | `HO-18`（`#126` Android 実機検証・区分 B：`v0.3 Milestone 完了前`）を新規登録し、次回採番を `HO-19` へ更新                                                                                            |

---

## 3. 追加・変更する仕様の差分詳細

### 3.1 `smartFilterJson` コーデック・コレクション評価エンジン・`CollectionsRepository`・DI/Store 拡張（MK-1）

1. **`src/shared/bookshelf/collectionFilterCodec.ts`（新設・純粋 TS）**:
   - `SMART_FILTER_SCHEMA_VERSION = 1`、`COLLECTION_NAME_MAX_LENGTH = 40`。
   - `normalizeCollectionNameKey(name: string): string`（NFKC・前後トリム・連続空白圧縮・小文字化）および `validateCollectionName(raw, existingActiveNames, excludeCurrentName?)`（1〜40 文字・重複不可）を提供する。
   - `serializeSmartFilterJson(criteria: BookshelfFilterCriteria): string`: `!hasActiveBookshelfFilter(criteria)` の場合はエラーを送出し、有効条件を `{ version: 1, criteria: { query, rootFolderId, readStatus, tags } }` として正規化シリアライズする。
   - `parseSmartFilterJson(raw: string | null): SmartFilterParseResult`:
     - `raw === null` または `JSON.parse` 例外時は `{ status: "invalid", reason: ... }` を返す。
     - 禁止キー（`"__proto__"`, `"constructor"`, `"prototype"`）を再帰的に検査し（`Object.keys` および raw JSON オブジェクトの自前プロパティ）、1 つでも検出したら `{ status: "invalid", reason: "forbidden-key" }` として即拒否する。
     - `Object.prototype.hasOwnProperty.call` で `version === 1` と `criteria`（プレーンオブジェクト）を検証し、`query`（`string`）・`rootFolderId`（`null` または非空トリム済み `string`）・`readStatus`（`"all" | "unread" | "reading" | "completed"`）・`tags`（`string[]`、非空トリム済み重複排除）のみを明示ホワイトリスト抽出して新規 `BookshelfFilterCriteria` を構築する。
     - 抽出結果が `!hasActiveBookshelfFilter(criteria)` の場合も `{ status: "invalid", reason: "empty-criteria" }` を返す。
2. **`src/shared/bookshelf/collectionEvaluation.ts`（新設・純粋 TS）**:
   - `buildMembershipSeriesMap(memberships: readonly SeriesCollectionRecord[]): ReadonlyMap<string, ReadonlySet<string>>`（`deletedAt === null` のみ集約）。
   - `evaluateCollectionItem(index, collection, membershipMap)` により、各コレクションの `isBrokenSmartFilter`・`parsedCriteria`・`seriesCount`（有効表示シリーズ数のみカウント）を算出する。
   - `filterSeriesByCollectionAndCriteria(index, selectedCollection, membershipMap, appliedFilter, sortOrder)`:
     - `selectedCollection === null`: 従来通り `searchAndSortSeries(index, appliedFilter, sortOrder)`。
     - `selectedCollection.kind === "manual"`: `membershipMap.get(selectedCollection.id)` でまず対象を絞り、その上で `appliedFilter` と `sortOrder` を適用（AND 併用）。
     - `selectedCollection.kind === "smart"`: `parseSmartFilterJson(selectedCollection.smartFilterJson)` が `"invalid"` なら即座に空配列 `[]` を返し、`"valid"` なら `parsedCriteria` と `appliedFilter` の双方を満たすシリーズを抽出して `sortOrder` で整列（AND 併用、失効 `rootFolderId` はそのまま 0 件評価）。
   - **`NFR-03` 5,000 冊回帰 UT ベンチマーク（`collectionEvaluation.test.ts`）**: 500 シリーズ × 10 巻 = 5,000 冊規模の合成データに対し、手動棚／スマート棚＋`appliedFilter` AND 併用評価およびピルバー全件カウント算出が **`< 50ms`** であることを厳格アサートする。
3. **`src/storage/repositories/collectionsRepository.ts`（新設・Layer 3 Repository）**:
   - 内部 FIFO Promise キューで全操作を直列化し、`now` / `idGenerator` を DI 可能とする。
   - `listActiveCollections()`: `deletedAt === null` を `sortOrder` 昇順 → `createdAt` 昇順 → `id` 昇順で返す。必須フィールド型不正レコードのみ除外・削除（`smartFilterJson` の内容破損はレコードを保持して上位で安全フォールバックする）。
   - `createManualCollection(name)` / `createSmartCollection(name, criteria)`: 名称バリデーション不正・同名重複・スマート棚空条件時は例外送出。`sortOrder` はアクティブ最大 `+ 1`（0 件時 `0`）。
   - `renameCollection(id, name)`: 未存在・削除済み ID は `null` 返却、名称不正・重複時は例外送出。
   - `updateSmartCollectionFilter(id, criteria)`: 未存在・削除済み ID は `null` 返却、`kind !== "smart"` または空条件は例外送出。
   - `moveCollectionOrder(id, direction: "up" | "down")`: 戻り値 `Promise<boolean>`。先頭 `"up"`・末尾 `"down"`・未存在/削除済み ID は `updatedAt` 非変更の no-op で `false` を返す。隣接 2 行の `sortOrder` が同値（将来 LWW 同期衝突等）の場合はアクティブ棚全体を `0, 1, 2, ...` へ連番正規化しつつ対象 2 行の順序を入れ替え、変更行の `updatedAt = now` を更新して `true` を返す。
   - `softDeleteCollection(id)`: 戻り値 `Promise<boolean>`。未存在・削除済みは `updatedAt` 非変更の no-op で `false`。アクティブ行は単一 `rw` トランザクションで `collections` と紐づく全アクティブ `seriesCollections` をカスケード論理削除して `true` を返す。
   - `listActiveMemberships()` / `listCollectionIdsBySeriesId(seriesId)` / `setSeriesCollections(seriesId, targetCollectionIds)`: 入力 `targetCollectionIds` を重複排除し、アクティブかつ `kind === "manual"` の ID のみへ安全にフィルタ（`smart`・削除済み・未存在 ID は無視）した上で、単一 `rw` トランザクションで追加・Tombstone 復活（元 `addedAt` 維持）・論理削除を一括同期する。
4. **DI / Store 拡張**:
   - `src/features/bookshelf/bookshelfUiStateStore.ts`: `selectedCollectionId: string | null`・`setSelectedCollectionId(collectionId: string | null)` を追加し、`resetBookshelfUiState()` で `null` 初期化。
   - `src/app/serviceContext.ts` / `src/app/ServiceProvider.tsx` / `src/types.ts`: `collectionsRepo` を DI 配線し、`shouldExposeResetTestDb()` ガード下で `window.__exLibrisServices.collectionsRepo` へ公開する。

### 3.2 `SCR-01` コレクションピルバー・棚管理モーダル・`BookshelfToolbar`・`BookshelfSearchModal` スマート棚保存/編集 ＆ VRT（MK-2）

1. **`src/features/bookshelf/BookshelfCollectionBar.tsx`（新設・1 対 1 `.stories.tsx` / `.test.tsx`）**:
   - `data-testid="bookshelf-collection-bar"` に横スクロール可能なピル群を配置する：
     - `すべて` ピル（`data-testid="collection-pill-all"`, `aria-pressed={selectedCollectionId === null}`, 全有効作品数表示）。
     - 各コレクションピル（`data-testid="collection-pill"`, `data-collection-id={item.collection.id}`, `data-collection-kind={item.collection.kind}`, `aria-pressed={selectedCollectionId === item.collection.id}`）：種別アイコン/ラベル（手動/スマート）・名称・該当作品数バッジ・条件破損時は警告インジケータ（`data-testid="collection-pill-broken-badge"`）。
     - 右端に **「棚を管理」ボタン**（`data-testid="bookshelf-manage-collections-button"`, `ref={manageButtonRef}`, `touch-manipulation`）。
2. **`src/features/bookshelf/CollectionManagerModal.tsx`（新設・1 対 1 `.stories.tsx` / `.test.tsx`）**:
   - `isOpen === false` 時は `null`（閉鎖 Story のみ `tags: ["skip-vrt"]`）。`useModalFocusTrap({ isOpen, containerRef, fallbackFocusRef })`・`role="dialog"`・`aria-modal="true"`・保存中（`isSaving`）は閉鎖抑止、`!isSaving` 時は `Escape`/バックドロップ/閉じるボタンで閉鎖。
   - 新規手動コレクション作成行（`data-testid="collection-create-name-input"`, `data-testid="collection-create-submit-button"`）およびインラインエラー表示（`role="alert"`, `data-testid="collection-manager-error"`）。
   - 登録済みコレクション一覧（`data-testid="collection-manager-item"`, 0 件時は案内表示 `data-testid="collection-manager-empty"`）：種別バッジ（`手動` / `スマート`）・該当件数・条件破損バッジ（`条件破損`）・上/下移動ボタン（`data-testid="collection-move-up-button"` / `collection-move-down-button"`）・リネームボタン（インライン入力＋保存/キャンセル）・スマート棚のみ「条件を編集」ボタン（`data-testid="collection-edit-filter-button"`）・削除ボタン（押下でインライン確認「本当に削除」`data-testid="collection-confirm-delete-button"` / 「キャンセル」を展開）。
3. **`src/features/bookshelf/BookshelfToolbar.tsx` 拡張**:
   - オプショナル Prop `isCollectionFiltered?: boolean`（既定 `false`）を追加し、`hasActiveBookshelfFilter(appliedFilter) || isCollectionFiltered` のときに `data-testid="bookshelf-series-count"` を `絞り込み中: ${filteredSeriesCount} / 全 ${totalSeriesCount} 作品（${filteredVolumeCount} / ${totalVolumeCount} 冊）` 表記へ切り替える（`BookshelfToolbar.stories.tsx` / `BookshelfToolbar.test.tsx` および VRT を更新）。
4. **`src/features/bookshelf/BookshelfSearchModal.tsx` 拡張**:
   - 通常モード時：フッターに **「スマート棚として保存」ボタン**（`data-testid="bookshelf-search-save-smart-button"`、`hasActiveBookshelfFilter(criteria) && !isSavingSmartCollection` 時活性）を追加。押下で名称入力インラインフォーム（`data-testid="bookshelf-search-smart-name-input"`, 保存 `data-testid="bookshelf-search-smart-save-confirm-button"`, キャンセル）を展開し、エラー時は `role="alert"` `data-testid="bookshelf-search-smart-error"` を表示。
   - 編集モード時（`editingSmartCollection?: { readonly id: string; readonly name: string } | null`）：ヘッダーに編集中スマート棚名バナーを表示し、フッターは **「本棚に適用」「スマート棚として保存」を非表示** として **「条件をリセット」** と **「スマート棚を更新」ボタン**（`data-testid="bookshelf-search-update-smart-button"`、`hasActiveBookshelfFilter(criteria) && !isSavingSmartCollection` 時活性）を表示する。保存中はモーダル閉鎖を抑止する。

### 3.3 `SCR-02` コレクション所属 UI・`SCR-01` `BookshelfPage` 統合 ＆ VRT（MK-3）

1. **`src/features/series-detail/SeriesCollectionsModal.tsx`（新設・1 対 1 `.stories.tsx` / `.test.tsx`）**:
   - `isOpen === false` 時は `null`（閉鎖 Story のみ `tags: ["skip-vrt"]`）。`useModalFocusTrap`（`fallbackFocusRef`）・`role="dialog"`・`aria-modal="true"`・保存中（`isSaving`）は閉鎖抑止、`!isSaving` 時は `Escape`/バックドロップ/閉じるボタンで閉鎖。
   - 手動コレクション一覧のチェックボックス複数選択（`data-testid="series-collections-checkbox"`, 0 件時は空案内）＋その場で新規手動棚を作成して自動チェックするフォーム（`data-testid="series-collections-quick-create-input"`, `data-testid="series-collections-quick-create-button"`）＋「保存」ボタン（`data-testid="series-collections-save-button"`）＋エラー表示（`role="alert"`, `data-testid="series-collections-error"`）。
2. **`src/features/series-detail/SeriesSummaryCard.tsx` ＆ `SeriesDetailPage.tsx`**:
   - `SeriesSummaryCard` に所属手動コレクションチップ一覧（`data-testid="series-detail-collections"`：1 件以上時表示）および **「コレクション設定」ボタン**（`data-testid="series-open-collections-button"`, `ref={collectionsButtonRef}`）を追加する。
   - `SeriesDetailPage` で `collectionsRepo` から手動コレクション一覧と当該シリーズ所属 ID を読み込み、`SeriesCollectionsModal` を統合する（`isAnyModalOpen` 背面 `inert`・`onRegisterModalBack` 優先度 2・`isSavingMetadata || isSavingCollections` 優先度 1 `setBackBlocked`・`SeriesDetailPageInitialSnapshot` 拡張・1280px/375px VRT 更新）。
3. **`src/features/bookshelf/BookshelfPage.tsx`**:
   - `loadShelfData()` で `collectionsRepo.listActiveCollections()` および `collectionsRepo.listActiveMemberships()` を並列取得し、破損スマート棚を検出した場合は `diagnosticLogger.warn("bookshelf", ...)` へ記録する。
   - `selectedCollectionId` がアクティブコレクション一覧に存在しない場合（削除直後や外部変化）は `null`（`すべて`）へ自動リセットする。
   - `BookshelfCollectionBar`（分岐 A に配置）、`BookshelfToolbar`（`isCollectionFiltered={selectedCollection !== null}` を伝達）、`CollectionManagerModal`、および `BookshelfSearchModal`（通常モード＋編集モード）を統合する。
   - フィルタ評価を `filterSeriesByCollectionAndCriteria`（AND 併用）へ統合し、選択中コレクションが破損スマート棚の場合または 0 件の場合は適切な空案内（破損時は「条件を編集」導線付き）を表示する。
   - **単一モーダル排他 ＆ スマート棚編集モード状態分離**: `CollectionManagerModal` または破損 0 件案内の「条件を編集」押下時は `CollectionManagerModal` を閉じて `BookshelfSearchModal`（編集モード）を単一モーダルで開く。編集対象条件は `bookshelfUiStateStore.searchDraftFilter` を汚染しない独立ローカル状態 `editingSmartCriteria`（有効時は `parsedCriteria`、破損時は `EMPTY_BOOKSHELF_FILTER_CRITERIA` で初期化）を使用し、プレビューは常に全有効シリーズ（`seriesItems`）を対象とする。編集モードの閉鎖・更新完了時は全モーダルを閉鎖（`editingSmartCollection = null`）し、`fallbackFocusRef` でフォーカスを `manageButtonRef` へ復帰する（通常検索モードは `searchButtonRef` へ復帰）。
   - コレクション保存中は `setBackBlocked(true)`（優先度 1）、`isSearchModalOpen || isCollectionManagerOpen` で背面 `inert` および `onRegisterModalBack` 優先度 2 を統合制御する。
   - `BookshelfPageInitialSnapshot` にオプショナルな `collections`・`memberships`・`selectedCollectionId`・`collectionManagerOpen` を追加し、1280px / 375px VRT を決定論化する。

### 3.4 Playwright IT `SCN-09` 新設・5,000 冊回帰・全シナリオ回帰・アーカイブ（Step 4 IT）

- `test/it/bookshelf-collections.spec.ts`（`SCN-09`）を新設し、以下を実ブラウザ IndexedDB 環境で検証する：
  1. `SCR-01`「棚を管理」モーダルでの手動コレクション作成・リネーム・同名重複拒否・↑/↓ 並び替え・インライン確認付き論理削除（選択中削除時の `すべて` 自動復帰）・リロード永続化。
  2. `SCR-02`（シリーズ詳細）での複数手動コレクション所属設定・その場新規手動棚作成・解除・所属チップ表示、および `SCR-01` ピルバーでの件数更新＆絞り込み表示・`TR-01`/`TR-05`/`TR-03`/`TR-09` 往復時の選択コレクション復元。
  3. `BookshelfSearchModal` からのスマートコレクション新規保存・ピルバー即時反映・管理モーダルからの条件編集（上書き保存）・選択中コレクション × `appliedFilter` の AND 併用絞り込み、ならびに破損 `smartFilterJson`（プロトタイプ汚染ペイロード含む）読込時の安全フォールバック（クラッシュなし・0 件＆破損バッジ・編集で修復可能）および失効 `rootFolderId` 参照時の 0 件評価。
  4. モーダル表示中の `Escape` / バックドロップ / Android ハードウェア戻る優先度 2 閉鎖・保存中優先度 1 ブロック。
  5. **5,000 冊（500 シリーズ × 10 巻）`NFR-03` 回帰ベンチマーク**: 5,000 冊 IndexedDB 環境で手動/スマートコレクション切替および検索フィルタ併用のネットワーク通信ゼロ（0 リクエスト）＋応答時間を `test.info().annotations` へ記録＆CI 健全性上限（`< 500ms`）アサート。
- 既存 `SCN-01`〜`SCN-08` 全件回帰 100% PASS を確認し、本差分仕様を `docs/specs/changes/archive/issue-126-collections.md` へ移動して `Closes #126` PR を作成する。

---

## 4. テスト計画（4層 TDD・100% カバレッジ・VRT・IT）

| レイヤー / 区分              | 対象モジュール・検証観点                                                                                                                                                                                                                                                                                                                                                     |
| :--------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Layer 3 Storage UT**       | `collectionsRepository.test.ts`（FIFO 直列化・作成/重複拒否/文字数上限・リネーム/未存在 `null`・スマート条件更新/非スマート拒否・↑↓ 端 no-op＆隣接同値 `sortOrder` 連番正規化・単一 `rw` カスケード論理削除/未存在 `false`・`setSeriesCollections` 非手動/削除済み/未存在 ID フィルタ＆Tombstone 復活＆元 `addedAt` 維持・破損 `smartFilterJson` 非削除保護・`resetTestDb`） |
| **Layer 4 Pure Logic UT**    | `collectionFilterCodec.test.ts`（シリアライズ・`__proto__`/`constructor`/`prototype` 汚染遮断・不正 JSON/型/空条件フォールバック・名称正規化）、`collectionEvaluation.test.ts`（手動/スマート/破損/失効ルート評価・AND 併用・**5,000 冊 `< 50ms` 回帰ベンチマーク**）                                                                                                        |
| **Layer 4 Store / DI UT**    | `bookshelfUiStateStore.test.ts`（`selectedCollectionId` 保持・リセット）、`ServiceProvider.test.tsx`（`collectionsRepo` DI・テスト公開）                                                                                                                                                                                                                                     |
| **Layer 4 UI / VRT**         | `BookshelfCollectionBar.test.tsx`、`CollectionManagerModal.test.tsx`、`BookshelfToolbar.test.tsx`、`BookshelfSearchModal.test.tsx`、`BookshelfPage.test.tsx`、`SeriesCollectionsModal.test.tsx`、`SeriesSummaryCard.test.tsx`、`SeriesDetailPage.test.tsx`（全件 1 対 1 `.stories.tsx`・親子 `vi.spyOn` 完全分離・100% カバレッジ・1280px/375px VRT PASS）                   |
| **Playwright IT (`SCN-09`)** | `test/it/bookshelf-collections.spec.ts` 新設（CRUD・`SCR-02` 所属・スマート棚保存/編集・AND 併用・破損/汚染耐性・優先度 1/2 戻る・5,000 冊通信ゼロ＆応答計測）＋ 既存 `SCN-01`〜`SCN-08` 全件回帰 100% PASS                                                                                                                                                                  |

---

## 5. 申し送り事項（`HO-xx`）・Android 実機検証計画・Sub-issue 分割

### 5.1 Android 実機検証の実施判断（区分 B：`v0.3 Milestone 完了前`・`HO-18` 登録）

- [workflow.md §2.2](../../../guidelines/workflow.md#22-android-実機検証の実施判断基準と試験項目表フォーマット) の基準に基づき、本 Issue はネイティブ層・外部通信の変更を含まず 100% ローカル IndexedDB 完結であり、かつ `v0.3` 最後の機能親 Issue（4/4）であるため、**区分 B（`v0.3 Milestone 完了前` に一括実施）** とする。
- 実機確認観点（① `SCR-01` コレクションピルバーのモバイル縦画面横スクロール・タップ操作、② `CollectionManagerModal` / `SeriesCollectionsModal` / `BookshelfSearchModal` スマート棚保存フォームでのソフトウェアキーボード併用操作、③ 保存中優先度 1 ブロックおよびモーダル表示中優先度 2 閉鎖）を **`HO-18`** として [bug-and-handover-log.md](../../../quality/bug-and-handover-log.md) へ登録し、`v0.3` Milestone Step 2 で `HO-17` とまとめて一括実機検証する。

### 5.2 実装 Sub-issue 分割計画（Step 2 マージ後に起票）

1. **MK-1**: `collectionFilterCodec.ts`（プロトタイプ汚染耐性・名称バリデーション）・`collectionEvaluation.ts`（AND 併用・5,000 冊 `< 50ms` 回帰ベンチマーク）・`collectionsRepository.ts`（FIFO・単一 `rw` カスケード論理削除・Tombstone 復活・境界契約）・`bookshelfUiStateStore` / `ServiceProvider` DI 拡張（TDD・100% カバレッジ）
2. **MK-2**: `BookshelfCollectionBar`・`CollectionManagerModal` 新設 ＋ `BookshelfToolbar`（`isCollectionFiltered` 絞り込み件数表示）・`BookshelfSearchModal` スマート棚保存/編集モード拡張（1 対 1 Story/UT・`useModalFocusTrap`・1280px/375px VRT）
3. **MK-3**: `SCR-02` `SeriesCollectionsModal` 新設＆`SeriesSummaryCard`/`SeriesDetailPage` 統合 ＋ `SCR-01` `BookshelfPage` コレクション統合（AND 併用・単一モーダル排他・独立 `editingSmartCriteria`・優先度 1/2 制御・背面 `inert`・1280px/375px VRT）
4. **Step 4 IT**: Playwright `SCN-09`（`test/it/bookshelf-collections.spec.ts`）新設・5,000 冊通信ゼロ＆応答回帰計測・全シナリオ回帰 PASS・差分仕様アーカイブ移動（`Closes #126`）
