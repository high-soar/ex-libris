---
type: spec-delta
title: "Issue #128 差分仕様: 90°回転集密書架・左右 2 分割ナビ ＆ 階層ダイブ（L1 ↔ L2）UX（SCR-01）"
description: "SCR-01 館内ビューを個人用「高速図書館」の 90°回転集密書架（CSS 3D・prefers-reduced-motion 対応）、左右 2 分割ナビ、下部クイック書架レール、6 種 L1 大書架（閲覧デスク・ジャンル・タイトル五十音・著者別・レーベル・マイ書架）↔ L2 詳細棚の階層ダイブ、棚内独立スクロール・往復復元・消滅棚フォールバック、優先度 4.5（L2→L1→L0）戻る制御、および SCN-11 IT・区分 A 実機検証計画へ刷新する差分仕様"
status: "Completed (Archived)"
updated: "2026-12-02"
issue: "#128"
tags:
  [
    delta,
    v0.4,
    bookshelf,
    kinetic-bookcase,
    css-3d,
    hierarchy,
    navigation,
    swipe,
    reduced-motion,
    back-button,
    scr-01,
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
  - docs/specs/features/series-detail.md
  - docs/guidelines/workflow.md
  - docs/guidelines/testing.md
  - docs/quality/bug-and-handover-log.md
related_tests:
  - src/shared/bookshelf/libraryStackModel.test.ts
  - src/shared/bookshelf/kineticStageMath.test.ts
  - src/features/bookshelf/bookshelfUiStateStore.test.ts
  - src/features/bookshelf/BookshelfWingStatusStrip.test.tsx
  - src/features/bookshelf/LibraryBreadcrumbBar.test.tsx
  - src/features/bookshelf/LibraryDirectoryBayList.test.tsx
  - src/features/bookshelf/LibraryKineticStage.test.tsx
  - src/features/bookshelf/LibraryNeighborNavBar.test.tsx
  - src/features/bookshelf/LibraryQuickRail.test.tsx
  - src/features/bookshelf/BookshelfPage.test.tsx
  - src/shared/ui/useViewportVolumeObserver.test.ts
  - src/App.test.tsx
  - test/vrt/vrt.spec.ts
  - test/it/bookshelf-drive-reader.spec.ts
  - test/it/cover-extraction.spec.ts
  - test/it/bookshelf-search-sort.spec.ts
  - test/it/bookshelf-collections.spec.ts
  - test/it/library-entrance.spec.ts
  - test/it/library-kinetic-bookcase.spec.ts
---

# Issue #128 差分仕様: 90°回転集密書架・左右 2 分割ナビ ＆ 階層ダイブ（L1 ↔ L2）UX（`SCR-01`）

## 1. 背景・目的（Why）

- 検索ボックスやプルダウン中心の事務的な一覧ではなく、実際の図書館で目的の書架へ歩き、さらに細かい本棚へ潜っていく階層的な動線と、**本棚そのものが 90°近く回転してスライドするグラフィカルな体験**を、スマホ・タブレット縦画面メインで 60fps 快適に実現する（参考モック: [bookshelf-kinetic-library-mock.html](../../../../reference/bookshelf-kinetic-library-mock.html)）。
- `v0.4`（3 分割の `[2/3]`）として、`#127 [1/3]` で構築した第 0 層「書庫エントランス」と館メタ基盤の上に、館内ビュー（`viewMode.kind === "wing"`）を **階層書架データモデル（館 → L1 大書架 → L2 詳細棚）・CSS 3D 90°回転集密書架・左右 2 分割ナビ・下部クイック書架レール・L1↔L2 階層ダイブ（Z 軸ズーム演出）・優先度 4.5（`L2 → L1 → L0`）戻る制御** へ刷新し、次続 `#129 [3/3]`（木製棚板平置き上下スクロール＆1,000 作品仮想化・検索からの「棚へ →」ワープ・VRT 2 パターン最適化）の直接の器を完成させる。

### 1.1 Step 1 合意事項（`/grill-me` 確定内容：`Q1`〜`Q9`）

1. **全館共通の標準 L1 大書架 6 書架構成 ＆ DB スキーマ非変更（Q1・Q2）**:
   - 任意の Google Drive フォルダを館（`driveSyncRoots`）として登録できる実アプリ構造および既存 `SeriesRecord`（`titleReading` あり・`authorReading` なし）を踏まえ、DB スキーマ変更なしで全館共通の以下 **6 書架** を L1 標準構成とする：
     1. **閲覧デスク（`reading-desk` / `DESK-01` / 作品表示型）**: 当該館の全作品（初期ソート `lastReadDesc`、6 軸ソート切替対応）
     2. **ジャンル書架（`genre` / `AISLE-A` / ディレクトリ型）**: `series.tags` ベース
     3. **タイトル五十音書架（`title-kana` / `AISLE-B` / ディレクトリ型）**: `series.titleReading`（空時は `title`）ベースのあ行〜わ行＋英数・その他（11 区分）
     4. **著者別書架（`author` / `AISLE-C` / ディレクトリ型）**: `series.authors` の実著者名単位
     5. **レーベル書架（`label` / `AISLE-D` / ディレクトリ型）**: `series.label` 優先・空時は `series.publisher` フォールバック
     6. **マイ書架（`my-shelves` / `MY-SHELF` / ディレクトリ型）**: カスタム／スマートコレクション（`collections`）ベース
2. **メタデータ 0 件時の L1 表示ルール（Q3）**:
   - メタデータ依存の 3 書架（**ジャンル・著者別・レーベル**）は、当該館の母集団から生成される L2 子棚が 0 件の場合、L1 から自動非表示とする。
   - **閲覧デスク・タイトル五十音書架・マイ書架** の 3 書架は常時表示とする（マイ書架はコレクション 0 件時でも作成案内＋「棚を管理」ボタンを表示）。
3. **L2 詳細棚の生成・並び順・未設定作品の扱い（Q4）**:
   - **ジャンル・著者別・レーベル**: 複数タグ／共著作品は該当する各 L2 棚へ重複配架（仮想本棚）とし、L2 棚の並び順は **作品数降順 → 五十音昇順（`compareJapaneseAsc`）**、未設定作品は「未分類」棚を作らず除外する（閲覧デスクで全件参照可）。
   - **タイトル五十音**: あ行〜わ行 → 英数・その他の 11 区分（濁音・半濁音・小書き仮名は基本行へ統合）のうち、作品が 1 件以上ある行のみを L2 棚として表示する。
   - **マイ書架**: ユーザー定義 `sortOrder` 順を維持し、当該館内 0 件のコレクションおよび破損スマート棚も L2 棚として表示する（作成直後の確認・破損修復導線を維持）。
4. **館内 3D ビューと既存機能（コレクションピル・6 軸ソート・ツールバー・検索適用）の統合方針（Q5）**:
   - スマホ縦画面で 3D 書架の高さを最大化するため、館内 3D ビュー（`viewMode.kind === "wing"`）では `BookshelfCollectionBar` を「マイ書架」L1 書架へ統合し、「棚を管理」ボタンはマイ書架ヘッダー（および 0 件案内）へ配置する。
   - 6 軸ソート（`bookshelf-sort-select`）は作品表示型書架のヘッダーへ統合し、適用中フィルタチップ（＋「絞り込み解除」）・表紙抽出進捗/再試行・同期エラーは発生時のみコンパクト帯（`BookshelfWingStatusStrip`）で表示する。
   - 検索ダイアログの「本棚に適用」（特定館＋条件あり）は、館内 3D 書架の母集団へ直接反映する（全館絞り込み `all-filtered` のみ既存のフラット一覧＋ピルバー＋ツールバーを維持）。
5. **`#128` 時点の書架内カード描画と `#129` の境界（Q6）**:
   - `#128` では正面書架フレーム内の独立縦スクロール領域に既存の `SeriesGridSection`（`SeriesCard`：`TR-01` 詳細／`TR-02b` クイック起動維持）を配置する。
   - 木製棚板平置き表示・1,000 作品仮想化・本引き抜きプレビューは計画通り `#129 [3/3]` で差し替える。
6. **3D ステージ操作・フローティング矢印・`prefers-reduced-motion`・表紙監視（Q7）**:
   - 同階層切替は **上部左右 2 分割ナビ・待機書架の側面タップ・横スワイプ（カード `<button>` 上からも反応、`Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.4`、ドラッグ成立時の誤タップ抑止）・下部クイック書架レール・キーボード `ArrowLeft`/`ArrowRight`** を標準導線とする。
   - ステージ左右端のフローティング `‹` / `›` ボタンは **スマホ縦では非表示（タブレット幅 `md:` 以上のみ表示）** として側面書架の視認性を確保する。
   - `prefers-reduced-motion: reduce` 時は 3D 回転・Z 軸ズームのトランジションを即時切替とし、`useViewportVolumeObserver` による表紙優先抽出（`viewport-high`）は **正面アクティブ書架のみ** を監視対象にして待機書架の無駄な通信を防ぐ。
7. **状態復元・L0 再入館・消滅棚フォールバック・ハードウェア戻る（Q8）**:
   - `bookshelfUiStateStore` に館・L1 選択書架・L2 ダイブパス・棚別スクロール位置（L1 ディレクトリ復帰位置含む）を保持し、`SCR-02` / `SCR-03` / `SCR-04` 往復（`TR-05` / `TR-08` / `TR-09`）時に忠実に復元する。L0 エントランスから館へ入り直す際は毎回 L1 先頭（閲覧デスク）から開く。
   - 復帰時に滞在先 L2 棚が消滅していた場合は親 L1 書架へ安全浮上し、親 L1 自体も消滅していれば閲覧デスクへ、館自体が無効化されていれば L0 エントランスへ安全フォールバックする。
   - パンくず（`エントランス › 館名 › 親L1 › 現在L2` ＋ L2 時のみ `↑ 上へ` ボタン）、ヘッダー `⌂ エントランス`（L2 からも 1 タップで L0 復帰）、および Android ハードウェア戻る優先度 4.5／`Escape` キー（`L2 → 親L1 → L0 → minimizeApp`）を連動させる。
8. **Android 実機検証の実施タイミング（Q9）**:
   - [workflow.md §2.2](../../../guidelines/workflow.md#22-android-実機検証の実施判断基準と試験項目表フォーマット) の基準（WebView 上の 3D 回転 60fps・横スワイプ/縦スクロールの物理タッチ競合回避・ハードウェア戻る段階制御など実機確認観点 4 項目以上）に基づき、**区分 A（`親 Issue #128 完了前`）** とする。Step 4 最終 PR の Gate 1〜6 通過後に `app-debug.apk` を自動ビルド・Google Drive 配置して実機検証を実施し、確認観点を **`HO-20`** として [bug-and-handover-log.md](../../../quality/bug-and-handover-log.md) へ登録する。

### 1.2 対象外スコープ（後続 Issue へ分離）

- 第 0 層書庫エントランス＆館メタ設定（完了済み：Issue `#127 [v0.4][1/3]`）
- 木製棚板平置き上下スクロール＆ 1,000 作品仮想化（`HO-15` 5,000 冊ベンチマーク）・作品タップ時の本引き抜きプレビュー・検索ダイアログからの「棚へ →」ワープ・VRT 2 パターン最適化（→ Issue `#129 [v0.4][3/3]`）

---

## 2. 新規作成・変更対象の App 全体正本一覧

|   種別   | 正本ファイル                                                        | 変更概要                                                                                                                                                                                                                                                                                     |
| :------: | :------------------------------------------------------------------ | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **更新** | [bookshelf.md](../../features/bookshelf.md)                         | §1 館内 3D 回転集密書架・6 種 L1/L2 階層書架モデル・拡張パンくず・左右 2 分割ナビ・コンパクト状態帯・下部クイックレール・横スワイプ/キーボード/`prefers-reduced-motion`、§2 階層往復復元・消滅棚フォールバック・優先度 4.5 `L2→L1→L0`、§3 コンポーネント構成、§4 `AC-BS-26`〜`AC-BS-31` 追加 |
| **更新** | [screen-transitions.md](../../screen-transitions.md)                | §2 `SCR-01` 館内 L1↔L2 責務、§3 `TR-01`/`TR-02b`/`TR-03`/`TR-05`/`TR-08`/`TR-09` の L1/L2 パス・棚内スクロール位置復元、§4 優先度 4.5 の `L2 → L1 → L0` 段階復帰化、§5 `SCN-05`/`06`/`08`/`09`/`10` 同期＆`SCN-11` 定義追加                                                                  |
| **更新** | [architecture.md](../../architecture.md)                            | §1.1 Layer 4 に `libraryStackModel.ts`・`kineticStageMath.ts`・3D 回転書架 UI コンポーネント群・`bookshelfUiStateStore` 階層状態管理を追記                                                                                                                                                   |
| **更新** | [cover-extraction.md](../../engine/cover-extraction.md)             | §4.2 `SCR-01` 館内 3D 書架では正面アクティブ書架のみを `data-cover-volume-id` 監視対象（待機書架除外）とし、`scanKey` に階層パス・選択書架 ID を連動させる契約を同期                                                                                                                         |
| **更新** | [series-detail.md](../../features/series-detail.md)                 | §1 `bookshelf.md §1` 参照アンカー更新、§2 `TR-01`/`TR-05` および §4 `AC-SD-05` に `SCR-01` 館内 L1/L2 書架位置・棚内スクロール位置の保持・復元を同期                                                                                                                                         |
| **更新** | [bug-and-handover-log.md](../../../quality/bug-and-handover-log.md) | `HO-20`（`#128` Android 実機検証・区分 A：`親 Issue #128 完了前`）を新規登録し、次回採番を `HO-21` へ更新（あわせて前段 `PR #191` 行を `PR #191 @ a925ac4` へ正規化）                                                                                                                        |

---

## 3. 追加・変更する仕様の差分詳細

### 3.1 階層書架モデル・3D 変換/スワイプ判定純関数・UI ストア拡張（MK-1）

1. **`src/shared/bookshelf/libraryStackModel.ts`（新設・純粋 TS）**:
   - **L1 書架識別子と固定メタ**:
     - `LibraryL1StackId = "reading-desk" | "genre" | "title-kana" | "author" | "label" | "my-shelves"`
     - 各 L1 書架の固定メタ：
       - `reading-desk`: `code: "DESK-01"`, `title: "閲覧デスク"`, `subtitle: "館内のすべての作品・すぐ続きを開く"`, `kind: "books"`
       - `genre`: `code: "AISLE-A"`, `title: "ジャンル書架"`, `subtitle: "タグ・ジャンル別の詳細棚へ潜る"`, `kind: "directory"`
       - `title-kana`: `code: "AISLE-B"`, `title: "タイトル五十音書架"`, `subtitle: "あ行〜わ行・英数の棚へ素早くダイブ"`, `kind: "directory"`
       - `author`: `code: "AISLE-C"`, `title: "著者別書架"`, `subtitle: "作家ごとの詳細棚へ潜る"`, `kind: "directory"`
       - `label`: `code: "AISLE-D"`, `title: "レーベル書架"`, `subtitle: "レーベル・出版社別に探索"`, `kind: "directory"`
       - `my-shelves`: `code: "MY-SHELF"`, `title: "マイ書架"`, `subtitle: "カスタム棚・スマート棚へ潜る"`, `kind: "directory"`
   - **書架ノード型契約**:
     - `LibraryBooksStack`（`kind: "books"`）：`id`, `code`, `title`, `subtitle`, `items: readonly BookshelfSeriesCardItem[]`, `collectionMeta?: { readonly collectionId: string; readonly collectionKind: CollectionKind; readonly isBrokenSmartFilter: boolean }`
     - `LibrarySubBayItem`（L2 詳細棚：`LibraryBooksStack` に加え `countLabel: string`, `description: string`, `previewVolumes: readonly VolumeRecord[]`［`"lastReadDesc"` 上位最大 3 作品］を保持）
     - `LibraryDirectoryStack`（`kind: "directory"`）：`id: LibraryL1StackId`, `code`, `title`, `subtitle`, `children: readonly LibrarySubBayItem[]`
     - `LibraryL1Stack = LibraryBooksStack | LibraryDirectoryStack`
   - **タイトル五十音分類純関数（`classifyTitleKanaRow(titleReading, title)`）**:
     - `generateInitialTitleReading(titleReading.trim() || title)` の先頭文字を判定し、あ行（`あ-お`/`ぁ-ぉ`/`ゔ`［`ヴ` 変換後］）・か行（`か-こ`/`が-ご`/`ゕ`/`ゖ`［`ヵ`/`ヶ` 変換後］）・さ行（`さ-そ`/`ざ-ぞ`）・た行（`た-と`/`だ-ど`/`っ`）・な行（`な-の`）・は行（`は-ほ`/`ば-ぼ`/`ぱ-ぽ`）・ま行（`ま-も`）・や行（`や-よ`/`ゃ-ょ`）・ら行（`ら-ろ`）・わ行（`わ-ん`/`ゎ`/`ゐ`/`ゑ`）の 10 行、またはそれ以外（漢字先頭・英数字・記号等）を `"other"`（`英数・その他`）へ決定論的に振り分ける。
   - **館内書架ツリー構築純関数（`buildWingLibraryStacks(input)`）**:
     - 入力：`wingSeriesItems`（当該館所属シリーズ）、`wingSearchIndex`、`collections`（`sortOrder` 昇順）、`membershipMap`、`appliedFilter`、`sortOrder`。
     - まず `filteredItems = searchAndSortSeries(wingSearchIndex, appliedFilter, sortOrder)` を算出し、各 L1 書架を生成する：
       - `reading-desk`: `filteredItems` をそのまま保持（常時表示）。
       - `genre`: `filteredItems` の各 `tags`（トリム非空・作品内重複排除）でグルーピングし、作品数降順 → `compareJapaneseAsc(tag)` 順で L2 棚（ID: `genre:${tag}`、コード `A-01`〜）を生成。子棚 0 件なら L1 非表示。
       - `title-kana`: 11 区分（あ行〜わ行 → 英数・その他）のうち作品 1 件以上の区分のみ L2 棚（ID: `kana:${rowId}`、コード `あ行`〜`その他`）を生成。`title-kana` L1 自体は常時表示。
       - `author`: `filteredItems` の各 `authors`（トリム非空・作品内重複排除）でグルーピングし、作品数降順 → `compareJapaneseAsc(author)` 順で L2 棚（ID: `author:${author}`、コード `AU-01`〜）を生成。子棚 0 件なら L1 非表示。
       - `label`: `item.label.trim() || item.publisher.trim()`（両方空は除外）でグルーピングし、作品数降順 → `compareJapaneseAsc(key)` 順で L2 棚（ID: `label:${key}`、コード `LB-01`〜）を生成。子棚 0 件なら L1 非表示。
       - `my-shelves`: `collections` の `sortOrder` 昇順ごとに `evaluateCollectionItem(wingSearchIndex, collection, membershipMap)`（`isBrokenSmartFilter`・`parsedCriteria`・フィルタ適用前 `seriesCount` 判定用）を実行し、**他館専用の棚だけを除外**する（①スマート棚で正常パース済みかつ `rootFolderId !== null && rootFolderId !== wingRootFolderId` の他館固定棚は除外し、全館対象・自館固定・破損スマート棚は維持、②手動棚でライブラリ全体所属が 1 件以上 `(membershipMap.get(collection.id)?.size ?? 0) > 0` なのに現在館内 `evaluated.seriesCount === 0` の他館専用手動棚は除外し、空の新規手動棚および自館所属あり手動棚［館内フィルタ適用で一時 0 件時も］は維持。`CollectionManagerModal` では従来通り全棚管理可）。残った各コレクションに対して `filterSeriesByCollectionAndCriteria(wingSearchIndex, collection, membershipMap, appliedFilter, sortOrder)` を実行し、**`appliedFilter` 適用後の `items` 集合を基準として `countLabel`・`previewVolumes`（`"lastReadDesc"` 上位最大 3 作品）を算出** した L2 棚（ID: `collection:${collection.id}`、コード `MY-01`〜、`collectionMeta` 付き）を生成する。`my-shelves` L1 は常時表示。
   - **消滅棚安全フォールバック純関数（`resolveActiveWingStackPosition(l1Stacks, nav)`）**:
     - L2 滞在時（`activeL2ParentStackId !== null && activeL2StackId !== null`）：親 L1 ディレクトリが存在し配下に `activeL2StackId` があれば `depth: 2`・対象 L2 配列・`activeIndex` を返す。対象 L2 のみ消滅していれば `depth: 1`・親 L1 へ安全浮上する。親 L1 自体も消滅していれば `depth: 1`・先頭 `reading-desk`（`index: 0`）へフォールバックする。
     - L1 滞在時：`activeL1StackId` が存在すればその `index`、消滅していれば `reading-desk`（`index: 0`）へフォールバックする。
2. **`src/shared/bookshelf/kineticStageMath.ts`（新設・純粋 TS）**:
   - `StackRelativePosition = "center" | "left" | "right" | "far-left" | "far-right"`
   - `computeStackTransform(offset: number, isTabletOrWider: boolean)`:
     - `sideShift = isTabletOrWider ? 64 : 62`
     - `offset === 0`: `rel: "center"`, `transform: "translateX(0%) translateZ(0px) rotateY(0deg)"`, `opacity: 1`, `zIndex: 20`, `filter: "brightness(1)"`
     - `offset === -1` / `+1`: `rel: "left" | "right"`, `translateX(±${sideShift}%) translateZ(-135px) rotateY(∓78deg)`, `opacity: 0.92`, `zIndex: 12`, `filter: "brightness(0.82)"`
     - `|offset| > 1`: `extra = Math.min(|offset| - 1, 3)`, `rel: "far-left" | "far-right"`, `translateX(±${sideShift + extra * 14}%) translateZ(-${170 + extra * 50}px) rotateY(∓84deg)`, `opacity: Math.max(0, 0.45 - extra * 0.2)`, `zIndex: 5 - extra`, `filter: "brightness(0.5)"`
   - `SWIPE_MIN_DISTANCE_PX = 48`、`SWIPE_HORIZONTAL_RATIO = 1.4`、`evaluateHorizontalSwipeDelta(dx, dy): -1 | 0 | 1`（左スワイプ `dx < 0` で右隣 `+1`、右スワイプ `dx > 0` で左隣 `-1`、閾値未満・縦優勢は `0`）。
   - `SWIPE_AXIS_LOCK_THRESHOLD_PX = 10`、`SWIPE_AXIS_LOCK_HORIZONTAL_RATIO = 1.2`、`resolveTouchSwipeAxisLock(dx, dy): "none" | "horizontal" | "vertical"`（Android WebView のネイティブ `touchmove` `{ passive: false }` で移動量 10px 以上かつ `Math.abs(dx) > Math.abs(dy) * 1.2` のとき `"horizontal"` を返して `preventDefault()` で縦スクロール奪取を抑止し、縦優勢時は `"vertical"` としてネイティブ慣性スクロールを維持）。
3. **`src/features/bookshelf/bookshelfUiStateStore.ts` 拡張**:
   - `WingLibraryNavigationState` を追加：
     - `activeL1StackId: LibraryL1StackId`（初期値 `"reading-desk"`）
     - `activeL2ParentStackId: LibraryL1StackId | null`（初期値 `null`）
     - `activeL2StackId: string | null`（初期値 `null`）
     - `shelfScrollPositions: Readonly<Record<string, number>>`（初期値 `{}`、キー `L1:${stackId}` または `L2:${parentId}:${l2Id}`）
   - 新規アクション：`selectL1Stack(stackId)`、`diveIntoL2Stack(parentStackId, l2StackId)`、`riseToL1Stack()`、`selectL2Stack(l2StackId)`、`saveShelfScrollTop(shelfKey, scrollTop)`、`clearShelfScrollTop(shelfKey)`、`reconcileWingNavigation(next)`。
   - `enterWing(rootFolderId, nextAppliedFilter?)` および `returnToEntrance()` は `wingNavigation` を初期値（L1 `reading-desk`・L2 なし・棚内スクロール空）へリセットする（一方、`SCR-02` / `SCR-03` / `SCR-04` 往復では `wingNavigation` と `shelfScrollPositions` をそのまま保持・復元する）。

### 3.2 館内 3D 回転書架・ナビゲーション子コンポーネント群 ＆ VRT（MK-2）

1. **`src/index.css`（3D 回転書架＆`prefers-reduced-motion` スタイル追加）**:
   - `.library-stage`（`perspective: 1150px; perspective-origin: 50% 46%; touch-action: pan-y;`）、`.stacks-layer`（`transform-style: preserve-3d;` および `.anim-dive-out` / `.anim-dive-in-start` / `.anim-rise-out` / `.anim-rise-in-start`）、`.stack-unit`（`transform-style: preserve-3d; will-change: transform, opacity;`・`transition: transform 520ms cubic-bezier(0.22, 1, 0.36, 1), opacity 420ms ease, filter 420ms ease;`）、`.stack-front`（`backface-visibility: hidden;`）、`.brass-plaque` ユーティリティを定義。
   - `@media (prefers-reduced-motion: reduce)` で `.stacks-layer`・`.stack-unit`・`.stack-side-panel` のトランジション時間を `0ms` 化し、`transform` による Z 軸ズームを無効化する。
2. **`LibraryBreadcrumbBar.tsx` 拡張**:
   - `mode === "wing"` 時に `activeL1Title`, `activeL2Title?`, `onRiseToWingRoot?`, `onRiseToL1?` を受け取り：
     - L1 時：`エントランス` (`breadcrumb-entrance-button`) `›` `アイコン 館名` `›` `現在L1書架名`
     - L2 時：`エントランス` `›` `アイコン 館名` (`breadcrumb-wing-root-button` → `onRiseToWingRoot`) `›` `親L1書架名` (`breadcrumb-parent-stack-button` → `onRiseToL1`) `›` `現在L2棚名` ＋ 右端に **`↑ 上へ` ボタン**（`data-testid="breadcrumb-up-level-button"`, `onClick={onRiseToL1}`）
3. **`LibraryNeighborNavBar.tsx`（新設・1 対 1 Story/UT/VRT）**:
   - `data-testid="library-neighbor-nav"`。`grid-cols-[1fr_auto_1fr]` の厳密な左右 2 分割（中央は 1px 縦線のみ）：
     - 左ボタン（`data-testid="neighbor-nav-prev"`）：前書架あり時は `‹ ${prevTitle}`、左端時は `disabled` ＋ `— 左端 —`。
     - 右ボタン（`data-testid="neighbor-nav-next"`）：次書架あり時は `${nextTitle} ›`、右端時は `disabled` ＋ `— 右端 —`。
4. **`LibraryQuickRail.tsx`（新設・1 対 1 Story/UT/VRT）**:
   - `data-testid="library-quick-rail"`。現在階層（L1 または L2）の全書架ボタン（`data-testid="quick-rail-item"`, `data-stack-id={id}`, `aria-current={isActive ? "true" : undefined}`）を横スクロール配置し、アクティブ切替時に `scrollIntoView({ behavior: prefersReducedMotion ? "auto" : "smooth", inline: "center", block: "nearest" })`（JSDOM 等で未定義時はガード）を実行する。
5. **`BookshelfWingStatusStrip.tsx`（新設・1 対 1 Story/UT/VRT）**:
   - 館内 3D ビューで「適用中フィルタ（`hasActiveFilter`）」「表紙抽出中または未取得エラー（`pendingCount > 0 || errorCount > 0`）」「同期エラー（`hasSyncError`）」のいずれか 1 つ以上が発生しているときのみ描画し、すべて非該当の通常時は `null` を返して 3D 書架の高さを最大化する（閉鎖/非表示 Story のみ `tags: ["skip-vrt"]` 許可）。
   - 適用中フィルタチップ（`data-testid="bookshelf-active-filters"`）＋「絞り込み解除」（`data-testid="bookshelf-clear-filter-button"`）、表紙進捗／エラー件数（`data-testid="bookshelf-cover-status"`）＋「再試行」（`data-testid="bookshelf-retry-failed-covers-button"`）、同期エラー（`role="alert"`, `data-testid="bookshelf-sync-error"`）の既存 `data-testid` 契約を継承する。
6. **`LibraryDirectoryBayList.tsx`（新設・1 対 1 Story/UT/VRT）**:
   - `data-testid="library-directory-bay-list"`。L1 ディレクトリ書架配下の L2 子棚一覧を小書架カード（`data-testid="library-sub-bay-card"`, `data-l2-stack-id={child.id}`）として描画：最大 3 冊の重なりミニ表紙（`CoverThumbnail`：正面書架表示中かつ `coverStatus === "pending"` 時は `data-cover-volume-id={volume.id}` を付与）、真鍮コードプレート、件数ラベル、タイトル、説明、マイ書架の種別/破損スマート棚バッジ、`→` インジケータ。
   - 子棚 0 件時（`my-shelves` でのコレクション 0 件時は作成案内＋「棚を管理」ボタン `data-testid="bookshelf-manage-collections-button"`、フィルタ適用による 0 件時は案内＋「絞り込みを解除」ボタン `data-testid="bookshelf-filter-empty-clear-button"`）の空状態を描画する。
7. **`LibraryKineticStage.tsx`（新設・1 対 1 Story/UT/VRT）**:
   - `data-testid="library-kinetic-stage"`, `data-layer-depth={depth}`, `data-active-stack-id={activeStack.id}`, `data-reduced-motion={String(prefersReducedMotion)}`。
   - 各書架ユニット（`data-testid="library-stack-unit"`, `data-stack-id={stack.id}`, `data-rel={pos.rel}`）に `computeStackTransform` を適用して 3D 回転配置する。
   - **待機書架（`offset !== 0`）**: 内部コンテンツを `inert`・`pointer-events-none`・低不透明度化し、`observeCovers={false}` で `data-cover-volume-id` を一切付与しない。全面に側面プレートボタン（`data-testid="library-stack-side-panel"`, `data-stack-id={stack.id}`）を表示し、タップで `onSelectStack(stack.id)` を発火する。
   - **正面書架（`offset === 0`）**:
     - 書架ヘッダー：真鍮コードプレート・書架タイトル・サブタイトル・作品数（`data-testid="bookshelf-series-count"`）を表示。作品表示型書架では 6 軸ソート `<select data-testid="bookshelf-sort-select" aria-label="並び順">`、`my-shelves` ディレクトリ書架では「棚を管理」ボタン（`data-testid="bookshelf-manage-collections-button"`, `manageButtonRef`）を配置する。
     - 独立縦スクロール本体（`data-testid="library-active-shelf-scroll"`）：`onScroll` で現在 `scrollTop` を通知し、初回・書架切替・往復復帰時に `savedScrollTop` を復元する。作品表示型では `SeriesGridSection`、ディレクトリ型では `LibraryDirectoryBayList` を描画する。
     - **正面書架 0 件時の空状態 ＆ 復帰導線**:
       - **① 破損スマート棚 L2（`collectionMeta?.isBrokenSmartFilter === true`）**: `data-testid="bookshelf-filter-empty-state"` 内に **「条件を編集」ボタン**（`data-testid="bookshelf-broken-collection-edit-button"`, `brokenCollectionEditButtonRef`）および **「親書架へ戻る」ボタン**（`data-testid="bookshelf-filter-empty-show-all-button"` → `riseToL1Stack()`）を表示する。なお、同ボタンから起動したスマート棚編集モードを閉じた際の `fallbackFocusRef` は、キャンセル閉鎖時（同ボタンが DOM に残存）は `brokenCollectionEditButtonRef`、更新成功等で同ボタンが消失した場合は `breadcrumbUpButtonRef`（`breadcrumb-up-level-button`、さらに不在時は `searchButtonRef`）へ安全復帰する（`CollectionManagerModal` 起点時は `manageButtonRef` へ復帰）。
       - **② 適用中フィルタによる 0 件（`hasActiveFilter === true`）**: `data-testid="bookshelf-filter-empty-state"` 内に **「絞り込みを解除」ボタン**（`data-testid="bookshelf-filter-empty-clear-button"`）および（L2 滞在時）**「親書架へ戻る」ボタン**（`riseToL1Stack()`）を表示する。
       - **③ 空コレクション L2（`collectionMeta !== undefined && !hasActiveFilter`）**: 該当館内に登録作品がない旨の案内と、**「棚を管理」ボタン**（`bookshelf-manage-collections-button`）・**「親書架へ戻る」ボタン**（`riseToL1Stack()`）を表示する。
   - **横スワイプ ＆ クリック誤爆抑止**: `pointerdown`（`button` 上含め開始可、ただし `<select>` 等フォーム要素は除外）→ `pointerup` で `evaluateHorizontalSwipeDelta(dx, dy)` が非 `0` なら `onStepStack(delta)` を呼び出し、直後の `click` キャプチャを 1 回 `stopPropagation()` + `preventDefault()` してカード誤タップを防ぐ。`pointercancel` 時は追跡状態を安全リセットする。
   - **Z 軸ダイブ演出**: `depth` 変化（`1 -> 2` ダイブイン / `2 -> 1` ズームアウト）時に CSS トランジションクラスを適用し、`prefersReducedMotion === true` 時は即時切替（`0ms`）する。
   - **タブレット以上フローティング矢印**: `hidden md:flex` で左右端 `‹` / `›` ボタン（`data-testid="stage-nav-prev"` / `data-testid="stage-nav-next"`）を配置（スマホ縦 375px では非表示）。

### 3.3 `BookshelfPage.tsx` 統合（L1↔L2 遷移・優先度 4.5 拡張・表紙監視スコープ）＆ VRT（MK-3）

1. **館内ビュー（`isWingView && wingScopedSeriesItems.length > 0`）の 3D 書架化**:
   - 従来のフラット一覧（`BookshelfCollectionBar` ＋ `BookshelfToolbar` ＋ `SeriesGridSection`）は `isAllFilteredView`（全館横断絞り込み）専用として維持し、館内（`isWingView`）は **`LibraryBreadcrumbBar`（L1/L2 拡張）＋ `LibraryNeighborNavBar` ＋ `BookshelfWingStatusStrip`（必要時のみ）＋ `LibraryKineticStage` ＋ `LibraryQuickRail`** 構成へ切り替える（0 冊追加館への入館時は従来通り `DriveSyncEmptyState`）。
   - `BookshelfPage` で `buildWingLibraryStacks(...)` と `resolveActiveWingStackPosition(...)` を `useMemo` で評価し、同期・書誌補完・コレクション削除・フィルタ変更等で滞在先 L2/L1 が消滅していた場合は `useEffect` で `reconcileWingNavigation` により安全にストア状態を整合させる。
2. **優先度 4.5（`L2 → L1 → L0`）＆ キーボード操作**:
   - `AppShell` へ登録する `onRegisterLayerBack` ハンドラおよび Web `Escape` キーハンドラを拡張する：
     - `isWingView && resolvedPosition.depth === 2` のとき → `riseToL1Stack()`（L2 から親 L1 ディレクトリ書架へ浮上）
     - `isWingView && resolvedPosition.depth === 1` または `isAllFilteredView` のとき → `handleReturnToEntrance()`（L0 エントランスへ復帰）
     - L0 エントランス時 → `onRegisterLayerBack(null)`（優先度 5 `App.minimizeApp()`）
   - ヘッダーの `⌂ エントランス` ボタンおよびパンくず先頭 `エントランス` ボタンは、L1・L2 いずれからでも 1 タップで L0 エントランスへ復帰する。
   - モーダル閉鎖中かつ館内 3D 書架表示中に、入力要素外での `ArrowLeft` / `ArrowRight` キーで同階層の前後書架へ回転移動する。
3. **表紙優先抽出 `useViewportVolumeObserver` の正面書架限定 ＆ `scanKey` 連動**:
   - 館内 3D ビューでの `pendingViewportVolumeIds` は **正面アクティブ書架（`activeStack`）に属する `pending` 巻のみ**（作品書架なら `activeStack.items` の代表表紙巻、ディレクトリ書架なら `activeStack.children` の各 `previewVolumes`）に絞り、`viewportScanKey` に `wing:${rootFolderId}:L${depth}:${activeStack.id}` を渡して書架回転・ダイブのたびに DOM を再走査する。
4. **画面往復（`TR-01`/`TR-02b`/`TR-03` ↔ `TR-05`/`TR-08`/`TR-09`）時の棚内スクロール位置復元**:
   - 館内 3D ビューから遷移する際はアクティブ書架の `scrollTop` を `shelfScrollPositions[shelfKey]` へ保存し、復帰時は `isShelfDataSettled` 完了後に該当書架のスクロール要素へ忠実に復元する。
5. **`BookshelfPageInitialSnapshot` 拡張 ＆ Storybook / VRT**:
   - `initialWingNavigation?: WingLibraryNavigationState` を追加し、L1 閲覧デスク・L1 ディレクトリ書架（ジャンル/マイ書架）・L2 詳細棚・フィルタ適用中の各決定論 Story と 1280px / 375px VRT を整備する。

### 3.4 Playwright IT `SCN-11` 新設 ＆ 既存 `SCN-05`/`06`/`08`/`09`/`10` 同期・アーカイブ・区分 A 実機検証（Step 4 IT）

- **`test/it/library-kinetic-bookcase.spec.ts`（`SCN-11`）新設**:
  1. 館入室時の 6 種 L1 大書架生成（メタデータ 0 件館でのジャンル/著者別/レーベル自動非表示と閲覧デスク/タイトル五十音/マイ書架常時表示、メタデータあり館での全 6 書架表示）を検証。
  2. 同階層切替の全導線（上部左右 2 分割ナビ・待機書架側面タップ・横スワイプ［カード上起点＆クリック誤爆抑止］・下部クイック書架レール・キーボード `ArrowLeft`/`ArrowRight`・タブレット幅フローティング矢印）および `prefers-reduced-motion: reduce` 時の即時切替を検証。
  3. L1 ディレクトリ書架（ジャンル・タイトル五十音・著者別・レーベル・マイ書架）から L2 詳細棚へのダイブ、L2 同階層での左右 90°回転移動、パンくず（`エントランス › 館名 › 親L1 › 現在L2`＋`↑ 上へ`）、ヘッダー `⌂ エントランス` 1 タップ復帰、および Android ハードウェア戻る優先度 4.5（`L2 → 親L1 → L0 → minimizeApp`）と `Escape` キー段階復帰を検証。
  4. L2 詳細棚での作品詳細遷移（`TR-01`/`TR-05`）・クイックリーダー起動（`TR-02b`/`TR-08`）・設定往復（`TR-03`/`TR-09`）後の L1/L2 パス・選択書架・棚内スクロール位置復元、およびコレクション削除や条件変更で滞在先 L2 が消滅した際の親 L1／閲覧デスク安全フォールバックを検証。
  5. 正面書架のみが `viewport-high` 表紙優先抽出対象となること（待機書架除外＋書架切替時の再走査昇格）を検証。
- **既存 IT シナリオ（`SCN-05` / `SCN-06` / `SCN-08` / `SCN-09` / `SCN-10`）の仕様同期**:
  - 館内ビューの 3D 集密書架化に伴い、マイ書架 L1 経由の「棚を管理」操作・館内 3D 書架ヘッダーの 6 軸ソート・コンパクト状態帯のフィルタチップ/表紙再試行/同期エラー表示へセレクタおよび検証フローを同期し、全シナリオ 100% PASS を確認する。
- **区分 A Android 実機検証（`HO-20`）＆ 差分仕様アーカイブ**:
  - 最終 IT PR（`Closes #128`）で本差分仕様の `status` を `"Completed (Archived)"` に更新して `docs/specs/changes/archive/issue-128-kinetic-bookcase.md` へ `git mv` し、Gate 1〜6 通過直後に `build-android.yml` (`debug`) 実行・Google Drive `app-debug.apk` 配置の上「Android 実機検証試験項目表」を提示し、実機 OK 後に人間マージで親 Issue `#128` をクローズする。

---

## 4. テスト計画（4層 TDD・100% カバレッジ・VRT・IT）

| レイヤー / 区分              | 対象モジュール・検証観点                                                                                                                                                                                                                                                                                                                                                                                                                               |
| :--------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Layer 4 Pure Logic UT**    | `libraryStackModel.test.ts`（6 書架構築・メタ 0 件 3 書架自動非表示・タイトル五十音 11 区分/濁音/半濁音/小書き/`ゔ`/`ゕ`/`ゖ`/英数・ジャンル/著者/レーベル［`publisher` フォールバック］作品数降順→五十音順＆重複配架・マイ書架 `sortOrder`/フィルタ後件数/0 件/破損棚・消滅 L2/L1 安全フォールバック）、`kineticStageMath.test.ts`（3D 変換数式・スワイプ閾値）、`bookshelfUiStateStore.test.ts`（L1/L2 遷移・棚別スクロール保持・L0 再入館リセット） |
| **Layer 4 UI / VRT**         | `LibraryBreadcrumbBar.test.tsx`, `LibraryNeighborNavBar.test.tsx`, `LibraryQuickRail.test.tsx`, `BookshelfWingStatusStrip.test.tsx`, `LibraryDirectoryBayList.test.tsx`, `LibraryKineticStage.test.tsx`, `BookshelfPage.test.tsx`（全件 1 対 1 `.stories.tsx`・親子 `vi.spyOn` 完全分離・C0/C1/Functions/Lines 100%・1280px / 375px VRT PASS）                                                                                                         |
| **Playwright IT (`SCN-11`)** | `test/it/library-kinetic-bookcase.spec.ts` 新設（6 書架生成・全回転導線・横スワイプ誤タップ抑止・`prefers-reduced-motion`・L1↔L2 ダイブ・優先度 4.5 `L2→L1→L0`・往復復元・消滅棚フォールバック・正面書架限定表紙抽出）＋ 既存 `SCN-01`〜`SCN-10` 全件回帰 100% PASS                                                                                                                                                                                    |

---

## 5. 申し送り事項（`HO-xx`）・Android 実機検証計画・Sub-issue 分割

### 5.1 Android 実機検証の実施判断（区分 A：`親 Issue #128 完了前`・`HO-20` 登録）

- [workflow.md §2.2](../../../guidelines/workflow.md#22-android-実機検証の実施判断基準と試験項目表フォーマット) の基準に基づき、本 Issue は Android 実機 WebView 上の CSS 3D 回転 60fps 描画・横スワイプと棚内縦スクロールの物理タッチ競合回避・Z 軸階層ダイブ・システムジェスチャ戻るの 3 段階制御（`L2 → L1 → L0 → 最小化`）という 4 項目以上の実機固有観点を含むため、**区分 A（`親 Issue #128 完了前`）** とする。
- 実機確認観点を **`HO-20`** として [bug-and-handover-log.md](../../../quality/bug-and-handover-log.md) へ登録し、Step 4 最終 PR（`Closes #128`）の Gate 1〜6 通過直後に `build-android.yml` (`debug`) → Google Drive `app-debug.apk` 自動配置のうえ「Android 実機検証試験項目表」を提示する。

### 5.2 実装 Sub-issue 分割計画（Step 2 マージ後に起票）

1. **MK-1**: 階層書架モデル（`libraryStackModel.ts`）・3D 変換/スワイプ判定純関数（`kineticStageMath.ts`）・`bookshelfUiStateStore.ts` 階層状態＆棚別スクロール管理拡張（TDD・100% カバレッジ）
2. **MK-2**: 3D 回転書架 CSS（`src/index.css`、`prefers-reduced-motion` 対応）・`LibraryBreadcrumbBar` 拡張・`LibraryNeighborNavBar`・`LibraryQuickRail`・`BookshelfWingStatusStrip`・`LibraryDirectoryBayList`・`LibraryKineticStage` 実装（1 対 1 Story/UT・100% カバレッジ・VRT）
3. **MK-3**: `BookshelfPage.tsx` 館内 3D 集密書架統合（L1↔L2 階層遷移・優先度 4.5 `L2→L1→L0`・正面書架限定表紙監視・棚内スクロール往復復元・消滅棚フォールバック・Storybook/VRT 更新）
4. **Step 4 IT**: Playwright `SCN-11`（`test/it/library-kinetic-bookcase.spec.ts`）新設・既存 `SCN-05`/`06`/`08`/`09`/`10` 同期・差分仕様アーカイブ・区分 A 実機検証（`HO-20`）実施（`Closes #128`）
