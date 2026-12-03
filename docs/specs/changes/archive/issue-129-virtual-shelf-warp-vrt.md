---
type: spec-delta
title: "Issue #129 差分仕様: 棚板平置き上下スクロール＆仮想化（HO-15）・検索からの「棚へ →」ワープ ＆ VRT 2 パターン最適化"
description: "SCR-01 館内 3D 正面書架の木製棚板平置き＆固定段高仮想化（作品書架 3/4/5 列・ディレクトリ書架 1/2 列・ObjectURL 即時解放・表紙抽出 scanKey 連動）、本引き抜きプレビュー（BookPulloutPreviewModal）、検索ダイアログからの「棚へ →」ワープ＆ハイライトフォーカス、HO-15（1,000 シリーズ × 5 巻 = 5,000 冊）回帰ベンチマーク（UT / SCN-12）、および Storybook VRT 2 パターン最適化（768×1024 / 1280×800）の差分仕様"
status: "Completed (Archived)"
updated: "2026-12-03"
issue: "#129"
tags:
  [
    delta,
    v0.4,
    bookshelf,
    virtual-shelf,
    pullout-preview,
    search-warp,
    benchmark,
    ho-15,
    vrt,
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
  - docs/specs/features/settings.md
  - docs/specs/providers/metadata-api.md
  - docs/guidelines/workflow.md
  - docs/guidelines/testing.md
  - docs/quality/bug-and-handover-log.md
related_tests:
  - src/shared/bookshelf/libraryStackModel.test.ts
  - src/shared/bookshelf/virtualShelfMath.test.ts
  - src/shared/bookshelf/searchWarpResolver.test.ts
  - src/shared/bookshelf/bookshelfSearchEngine.test.ts
  - src/shared/ui/CoverThumbnail.test.tsx
  - src/shared/ui/useViewportVolumeObserver.test.ts
  - src/features/bookshelf/bookshelfUiStateStore.test.ts
  - src/features/bookshelf/BookPulloutPreviewModal.test.tsx
  - src/features/bookshelf/BookshelfSearchModal.test.tsx
  - src/features/bookshelf/LibraryDirectoryBayList.test.tsx
  - src/features/bookshelf/LibraryKineticStage.test.tsx
  - src/features/bookshelf/VirtualBookShelfTiers.test.tsx
  - src/features/bookshelf/BookshelfPage.test.tsx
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

# Issue #129 差分仕様: 棚板平置き上下スクロール＆仮想化（`HO-15`）・検索からの「棚へ →」ワープ ＆ VRT 2 パターン最適化

## 1. 背景・目的（Why）

- `[v0.4][1/3]`（`#127`）および `[v0.4][2/3]`（`#128`）で構築した個人用「高速図書館」本棚 UX（第 0 層書庫エントランス・90°回転集密書架・左右 2 分割ナビ・L1↔L2 階層ダイブ）を、**1,000 シリーズ / 5,000 冊規模** でも軽快・省メモリに動作する実用完成度へ引き上げる（参考モック: [bookshelf-kinetic-library-mock.html](../../../../reference/bookshelf-kinetic-library-mock.html)）。
- 正面書架フレームを固定したまま内側の木製棚板段ごとにシリーズ表紙を平置き表示し上下スクロールする **棚段仮想化（Virtual Shelf Tiers）** と **本引き抜きプレビュー（`BookPulloutPreviewModal`）**、検索ダイアログから該当作品の配架書架（L2）へ直接飛ぶ **「棚へ →」ワープ**、`HO-15`（`NFR-03`）5,000 冊回帰ベンチマーク、および縦画面メインの利用実態に合わせた **Storybook VRT 2 パターン最適化（CI 実行時間増ゼロ）** を統合し、`v0.4` の全機能を完成させる。

### 1.1 Step 1 合意事項（`/grill-me` 確定内容：`Q1`〜`Q10`）

1. **棚板平置き＆仮想化の適用範囲とレスポンシブ列数（Q1）**:
   - 館内 3D の作品書架（L1 `閲覧デスク`・L2 詳細棚）を **木製棚板平置き＋棚段仮想化**（正面書架コンテナ実幅に応じて **スマホ縦 3 列 / タブレット縦 4 列 / ワイド 5 列**）へ刷新する。
   - 館内 3D のディレクトリ書架（`LibraryDirectoryBayList`：著者別書架など数百棚規模の L2 対策）にも **木製棚板装飾＋固定段高仮想化（1 列 / 2 列）** を適用する。
   - 全館横断絞り込みビュー（`viewMode.kind === "all-filtered"`）は既存の `SeriesGridSection`（`SeriesCard`）を維持する。
2. **平置き表紙タイルの見た目・情報密度とタップ挙動（Q2）**:
   - `aspect-[5/7]` の表紙フレーム（`.book-cover-frame`）を木製棚板（`.shelf-plank`）へ直置きし、**左上「全N巻」・右上「済（全巻読了時のみ）」・下端極細進捗バー＋下端半透明暗グラデ帯に作品タイトル（最大 2 行）** を表示する（著者名は本引き抜きプレビューへ委譲）。
   - タイルタップで「本引き抜きプレビュー（`BookPulloutPreviewModal`）」を開く。
3. **本引き抜きプレビューの構成・アクション・モーダル制御（Q3）**:
   - ボトムシート型プレビューに **大きめ表紙・館名/タグ（先頭最大 3 件）・作品名・著者・全N巻＆読書状態/進捗%** を表示する（`synopsis` は 1,000 作品オンメモリ肥大防止のため `BookshelfSeriesCardItem` へ追加せず `SCR-02` へ委ねる）。
   - アクションは **「▶ クイック起動（`TR-02b`）」「詳細・巻一覧（`TR-01`）」「棚に戻す（閉じる）」** の 3 ボタン。
   - `useModalFocusTrap`・背面 `inert`・`Escape`／バックドロップ／Android ハードウェア戻る優先度 2 に対応し、`TR-01`/`TR-02b` 往復時は閉じた状態で該当書架へ復帰する。
4. **棚段仮想化の実装方式・オーバースキャン・表紙抽出／`ObjectURL` 連携（Q4）**:
   - 外部パッケージを追加せず、純粋 TS の固定段高仮想化計算モジュール（`src/shared/bookshelf/virtualShelfMath.ts`）を自前実装する（`ResizeObserver` で実幅・高さを計測＋JSDOM/Storybook フォールバック、上下 2 段オーバースキャン）。
   - スクロールに伴う可視段レンジ変化を `useViewportVolumeObserver` の `scanKey` へ連動して `viewport-high` 優先抽出を維持し、画面外段のアンマウントにより `CoverThumbnail` の `URL.revokeObjectURL` を即時実行して `ObjectURL` リークを防ぐ。
5. **検索ダイアログからの「棚へ →」ワープ先決定ルールとフィルタ扱い（Q5）**:
   - **対象館**: 検索条件 `criteria.rootFolderId` が有効ルートかつ作品が所属していればその館、それ以外（全館検索時等）は `activeRoots` 表示順で最初に見つかる所属館。
   - **対象書架（L1/L2）**: ①検索条件 `criteria.tags` の先頭一致タグの L2 `ジャンル書架` → ②作品の先頭非空タグの L2 `ジャンル書架` → ③タグ未設定時は常時存在する L2 `タイトル五十音書架（あ行〜英数・その他）`。
   - 各結果行に配架先ロケーション（例: `📚 マンガ館 › ジャンル書架 › ファンタジー`）を表示し、スマート棚編集モード（`isEditMode === true`）時は「棚へ →」ボタンを非表示とする。
   - ワープ時は `appliedFilter` をクリアして該当書架の本来の棚段へ自動スクロールする。
6. **ワープ到着後のフォーカス・ハイライト挙動と検索結果行アクション配置（Q6）**:
   - ワープ到着時はプレビューを自動で開かず、対象棚段へ自動スクロールして対象作品タイルを **真鍮ハイライト枠（`data-warp-highlighted="true"`）＋フォーカス移動** する（次の書架切替・階層移動・作品タップ・L0 復帰で解除するタイマー非依存の決定論制御）。
   - 検索結果行はスマホ縦 375px で折り返し安全な 3 ボタン（`棚へ →` / `詳細` / クイック起動）とする。
7. **`HO-15`（`NFR-03`）5,000 冊規模回帰ベンチマーク構成と `SCN-12` 新設（Q7）**:
   - **1,000 シリーズ × 5 巻 = 5,000 冊** の合成蔵書（メイン館に 1,000 作品すべてを配架しつつ一部巻を第 2 館にも跨がせる構成）を用意し、単一書架 1,000 作品仮想化と 2 館跨ぎワープを同時検証する。
   - Vitest UT で書架構築・仮想窓計算・ワープ解決を `< 50ms` 厳格アサートし、新設 Playwright IT（`SCN-12`: `test/it/library-virtual-shelf-warp.spec.ts`）で通信ゼロ・DOM 数上限・`ObjectURL` 非リーク・実測 ms（`test.info().annotations` 記録＋CI 健全性上限 `< 500ms`）を検証して `HO-15` を解消する。
8. **Storybook VRT 2 パターン最適化の振り分け基準と切替タイミング（Q8）**:
   - `Reader/*`・`WebGL/*` → **スマホ縦（`375×667`）＋ タブレット横（`1280×800`）**
   - それ以外の全ストーリー（`Bookshelf/*`・`SeriesDetail/*`・`Settings/*`・`Shell/*`・`App/*`・`Router/*`・`Shared/*`）→ **スマホ縦（`375×667`）＋ タブレット縦（`768×1024`）**
   - `test/vrt/vrt.spec.ts`・スナップショット置換・ガバナンス文書同期（`docs/guidelines/testing.md`・`docs/guidelines/workflow.md`・`AGENTS.md`・`.agents/`・`.github/workflows/ci.yml`・`.github/pull_request_template.md`・`.github/ISSUE_TEMPLATE/feature_request.md`）は、棚板 UI 実装より先の独立 Sub-issue PR（MK-1：`workflow.md §4.1` により人間マージ）で先行実施し、MK-3/MK-4 の新設棚板 UI から即座に `768×1024` 4 列 VRT を検証する。
9. **Android 実機検証タイミング判断（Q9・`HO-21`）**:
   - `#129` は `v0.4` の最終機能 Issue（`[3/3]`）であるため、**区分 B（`Milestone v0.4 完了前` / `#131` Step 2 で一括実施）** とする。`#129` の実機確認観点を **`HO-21`** として [bug-and-handover-log.md](../../../quality/bug-and-handover-log.md) へ登録し、直後の `#131` Step 2 横断レビュー是正後に `HO-19` と合わせて 1 回の `app-debug.apk` 検証で一括確認する。
10. **`reference/bookshelf-kinetic-library-mock.html` の処遇（Q10・`HO-22`）**:
    - `#131` Step 1 横断レビュー＆Step 2 実機検証の対照比較が終わるまで維持し、**Milestone `#131` Step 3（`v0.4` 完了承認 PR）にて削除**＋`docs/` 内 4 箇所（`requirements.md`・`archive/issue-127`・`archive/issue-128`・アーカイブ後の `archive/issue-129`）の相対リンクを `lint:okf` 準拠の平文表記へ整理する（**`HO-22`** として台帳へ登録）。

### 1.2 対象外スコープ（後続 Milestone へ分離）

- 自炊リーダー UX 拡張（オートクロップ・作品別プリセット・表紙半裁・拡大操作・音量キー・サムネイルシーク・次巻遷移・しおり → `v0.5`）
- 複数端末 LWW 同期・欠巻/新刊/重複チェッカー（→ `v1.0`）
- 全館横断絞り込みビュー（`all-filtered`）の平置き棚板化（現行 `SeriesGridSection` を維持）

---

## 2. 新規作成・変更対象の App 全体正本一覧

> [!NOTE]
> ガバナンス文書群（`docs/guidelines/testing.md`・`docs/guidelines/workflow.md`・`AGENTS.md`・`.agents/skills/*`・`.agents/agents/pr-reviewer.md`・`.github/workflows/ci.yml`・`.github/pull_request_template.md`・`.github/ISSUE_TEMPLATE/feature_request.md`）の VRT 規約表記は、Q8 の合意に基づき **MK-1（VRT 2 パターン最適化 PR：人間マージ）** にて `test/vrt/vrt.spec.ts` およびスナップショット置換と原子的に同時更新します。本 Step 2 設計 PR では以下 9 ファイルを同時更新します。

|   種別   | 正本ファイル                                                        | 変更概要                                                                                                                                                                                                                                                                                                              |
| :------: | :------------------------------------------------------------------ | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **更新** | [bookshelf.md](../../features/bookshelf.md)                         | §1 館内 3D 木製棚板平置き＆固定段高仮想化（作品 3/4/5 列・ディレクトリ 1/2 列）・本引き抜きプレビュー・検索「棚へ →」ワープ＆ロケーション表示・`scanKey` 連動、§2 プレビュー経由 `TR-01`/`TR-02b`・優先度 2 戻る、§3 新規モジュール/コンポーネント構成＆768px/375px VRT、§4 既存 AC 同期＆`AC-BS-32`〜`AC-BS-36` 追加 |
| **更新** | [screen-transitions.md](../../screen-transitions.md)                | §2 `SCR-01` 責務、§3 `TR-01`/`TR-02b`/`TR-05`/`TR-08`（本引き抜きプレビュー経由遷移・往復閉鎖）、§4 優先度 2（`BookPulloutPreviewModal` 追加）、§5 `SCN-05`/`06`/`11` 同期＆`SCN-12`（`test/it/library-virtual-shelf-warp.spec.ts`）定義新設                                                                          |
| **更新** | [cover-extraction.md](../../engine/cover-extraction.md)             | §4.2 `SCR-01` 館内 3D 書架のソート・列数・仮想化棚段レンジ連動 `scanKey`（`wing:${rootFolderId}:L${depth}:${activeStack.id}:${sortOrder}:C${columns}:T${startTier}-${endTier}`）、画面外段アンマウント時の `ObjectURL` 即時解放、および本引き抜きプレビューのインプレース表紙反映契約を同期                           |
| **更新** | [architecture.md](../../architecture.md)                            | §1.1 Layer 4 に `virtualShelfMath.ts`・`searchWarpResolver.ts`・`VirtualBookShelfTiers`・`BookPulloutPreviewModal`・仮想化 `LibraryDirectoryBayList`・`bookshelfUiStateStore` ワープ/ハイライト状態を追記                                                                                                             |
| **更新** | [requirements.md](../../requirements.md)                            | §3 `NFR-03` に `v0.4` `HO-15` の検証分担（1,000 シリーズ × 5 巻 = 5,000 冊、UT `< 50ms`、Playwright IT `SCN-12` 仮想化 DOM 上限・`ObjectURL` 非リーク・通信ゼロ・CI 上限 `< 500ms`）を同期                                                                                                                            |
| **更新** | [series-detail.md](../../features/series-detail.md)                 | §1 `bookshelf.md §1` 参照アンカー更新、§2 `TR-01` 起点へ `BookPulloutPreviewModal` 追記、§3/§4（`AC-SD-06`）の VRT ビューポートを `768px / 375px` へ同期                                                                                                                                                              |
| **更新** | [settings.md](../../features/settings.md)                           | §3/§4（`AC-ST-07`）の VRT ビューポートを `768px / 375px` へ同期                                                                                                                                                                                                                                                       |
| **更新** | [metadata-api.md](../../providers/metadata-api.md)                  | §6（`AC-MD-10`）の `src/features/settings/` VRT ビューポートを `768px / 375px` へ同期                                                                                                                                                                                                                                 |
| **更新** | [bug-and-handover-log.md](../../../quality/bug-and-handover-log.md) | 前段 No. 11〜13 を `PR #200 @ 8bb835c` へ正規化（`R1-05`）、`HO-15` 解決先を `#129`（UT / `SCN-12`）へ具体化、`HO-21`（`#129` 区分 B 実機検証）・`HO-22`（`#131` Step 3 モック HTML 削除）を新規登録し、次回採番を `HO-23` へ更新                                                                                     |

---

## 3. 追加・変更する仕様の差分詳細

### 3.1 Storybook VRT 2 パターン最適化 ＆ ガバナンス同期（MK-1【👤人間マージ】）

1. **`test/vrt/vrt.spec.ts` のストーリー別 2 ビューポート自動振り分け**:
   - 全ストーリー 2 パターン構成（CI 実行時間増ゼロ）を維持し、以下の純粋判定ルール `getViewportsForStory(story)` を導入する：
     - **リーダー系（`story.title.startsWith("Reader/") || story.title.startsWith("WebGL/")`）**:
       - `1280px`（タブレット横 `1280×800`：見開き閲覧検証用）
       - `375px`（スマホ縦 `375×667`：単ページ閲覧検証用）
     - **本棚・エントランス・詳細・設定・シェル共通系（上記以外のすべて：`Bookshelf/*`, `SeriesDetail/*`, `Settings/*`, `Shell/*`, `App/*`, `Router/*`, `Shared/*`）**:
       - `768px`（タブレット縦 `768×1024`：縦画面メイン 4 列棚板・詳細・設定検証用）
       - `375px`（スマホ縦 `375×667`：縦画面メイン 3 列棚板・詳細・設定検証用）
   - 孤児スナップショット検出テスト（`test/vrt/snapshots/*.png` と `storybook-static/index.json` の 1 対 1 整合検証）を `getViewportsForStory(story)` ベースへ更新し、非リーダー系の旧 `*-1280px.png` を削除・新 `*-768px.png` を生成して孤児 0 件・全件 PASS を保証する。
2. **ガバナンス文書・CI ラベルの原子的同期（[repo-config-management](../../../../.agents/skills/repo-config-management/SKILL.md) 準拠）**:
   - 同一 PR 内で `docs/guidelines/testing.md`・`docs/guidelines/workflow.md`（§4 条件 2）・`AGENTS.md`・`.agents/skills/c-ut-workflow/SKILL.md`・`.agents/skills/git-workflow/SKILL.md`・`.agents/skills/iterative-github-task-management/SKILL.md`・`.agents/skills/phase-final-review/SKILL.md`・`.agents/agents/pr-reviewer.md`・`.github/workflows/ci.yml`（ステップ表示名）・`.github/pull_request_template.md`・`.github/ISSUE_TEMPLATE/feature_request.md` の VRT ビューポート規約を 2 パターン構成へ一括同期する。

### 3.2 棚段仮想化計算・検索ワープ先解決・UI ストア拡張 ＆ 1,000 作品 UT ベンチマーク（MK-2）

1. **`src/shared/bookshelf/virtualShelfMath.ts`（新設・純粋 TS・外部依存ゼロ）**:
   - **定数**:
     - `VIRTUAL_SHELF_OVERSCAN_TIERS = 2`（上下各 2 段オーバースキャン）
     - `BOOK_SHELF_TABLET_WIDTH_PX = 480`（`containerWidthPx >= 480` で 4 列）、`BOOK_SHELF_WIDE_WIDTH_PX = 720`（`containerWidthPx >= 720` で 5 列、未満かつ 480 未満は 3 列）
     - `BOOK_SHELF_HORIZONTAL_PADDING_PX = 16`、`BOOK_SHELF_COLUMN_GAP_PX = 10`、`BOOK_SHELF_MIN_TILE_WIDTH_PX = 64`、`BOOK_SHELF_COVER_ASPECT_HEIGHT_RATIO = 7 / 5`、`BOOK_SHELF_TIER_CHROME_PX = 29`（上余白 12px + 下余白 6px + 木製棚板 11px）、`BOOK_SHELF_FOOTER_HEIGHT_PX = 36`
     - `DIRECTORY_SHELF_TWO_COL_WIDTH_PX = 520`（`>= 520` で 2 列、未満は 1 列）、`DIRECTORY_SHELF_TIER_HEIGHT_PX = 112`（カード固定高 84px + 段余白/棚板 28px）、`DIRECTORY_SHELF_FOOTER_HEIGHT_PX = 16`
     - フォールバック寸法（JSDOM / 初回未計測時）：`getFallbackShelfViewportSize(isTabletOrWider)` → `true` 時 `{ widthPx: 560, heightPx: 760 }`（4 列 / 2 列）、`false` 時 `{ widthPx: 310, heightPx: 520 }`（3 列 / 1 列）。
   - **純関数契約**:
     - `resolveBookShelfColumns(containerWidthPx: number): 3 | 4 | 5`（非有限・`<= 0` は安全に `3`）
     - `resolveDirectoryShelfColumns(containerWidthPx: number): 1 | 2`（非有限・`<= 0` は安全に `1`）
     - `computeBookShelfTierHeightPx(containerWidthPx: number, columns: 3 | 4 | 5): number`:
       - `usableWidth = Math.max(0, safeWidth - BOOK_SHELF_HORIZONTAL_PADDING_PX)`
       - `tileWidth = Math.max(BOOK_SHELF_MIN_TILE_WIDTH_PX, (usableWidth - BOOK_SHELF_COLUMN_GAP_PX * (columns - 1)) / columns)`
       - `Math.ceil(tileWidth * BOOK_SHELF_COVER_ASPECT_HEIGHT_RATIO) + BOOK_SHELF_TIER_CHROME_PX`
     - `computeVirtualShelfWindow(input: ComputeVirtualShelfWindowInput): VirtualShelfWindow`:
       - 入力：`totalItemCount`, `columns`, `tierHeightPx`, `scrollTop`, `viewportHeightPx`, `overscanTiers?`（既定 2）, `footerHeightPx?`（既定 0）
       - 出力：`{ columns, tierCount, tierHeightPx, startTier, endTier, offsetTopPx, totalHeightPx, visibleItemStartIndex, visibleItemEndIndex }`
       - 境界処理：`totalItemCount <= 0` は `tierCount: 0, startTier: 0, endTier: -1, offsetTopPx: 0, totalHeightPx: 0, visibleItemStartIndex: 0, visibleItemEndIndex: -1`、`scrollTop` は `>= 0` にクランプ（負のバウンススクロール・`NaN` 防御）。
     - `computeScrollTopForItemIndex(input: ComputeScrollTopForItemIndexInput): number`:
       - 指定 `itemIndex` が属する棚段 `tierIndex = Math.floor(clampedIndex / columns)` を可能な限りビューポート中央へ配置する `scrollTop` を算出し、`[0, Math.max(0, totalHeightPx - safeViewportHeight)]` へクランプして返す（0 件時は `0`）。
2. **`src/shared/bookshelf/libraryStackModel.ts` 補助関数追加**:
   - `getTitleKanaRowTitle(rowId: TitleKanaRowId): string`（`TITLE_KANA_ROW_DEFINITIONS` を SSOT とし、`あ行`〜`わ行`・`英数・その他` の表示タイトルを返す）をエクスポートし、ワープ先解決との二重管理を防ぐ。
3. **`src/shared/bookshelf/searchWarpResolver.ts`（新設・純粋 TS）**:
   - 型契約：
     ```ts
     export interface SearchWarpTarget {
       readonly wingRootFolderId: string;
       readonly wingIcon: string;
       readonly wingName: string;
       readonly l1StackId: LibraryL1StackId;
       readonly l1Title: string;
       readonly l2StackId: string;
       readonly l2Title: string;
       readonly seriesId: string;
       readonly locationLabel: string;
     }
     ```
   - `resolveSearchWarpTarget(item, activeRoots, criteria): SearchWarpTarget | null`:
     1. **対象館解決**: `criteria.rootFolderId !== null` のとき、`activeRoots` 内に一致するルートが存在し、かつ `item.rootFolderIds.includes(criteria.rootFolderId)` を満たせばそのルートを採用。それ以外は `activeRoots.find((root) => item.rootFolderIds.includes(root.folderId))` を採用。一致ルートが 0 件なら `null` を返す。
     2. **対象 L1 / L2 書架解決**:
        - `normalizedItemTags`: `item.tags` からトリム非空を抽出。
        - 優先 ①：`criteria.tags` の先頭から順にトリム非空で `normalizedItemTags` に含まれるタグを探し、見つかったら `l1StackId: "genre"`, `l1Title: "ジャンル書架"`, `l2StackId: "genre:${matchedTag}"`, `l2Title: matchedTag`。
        - 優先 ②：`normalizedItemTags.length > 0` なら先頭タグで `l1StackId: "genre"`, `l1Title: "ジャンル書架"`, `l2StackId: "genre:${normalizedItemTags[0]}"`, `l2Title: normalizedItemTags[0]`。
        - 優先 ③：タグ未設定時は `rowId = classifyTitleKanaRow(item.titleReading, item.title)` により `l1StackId: "title-kana"`, `l1Title: "タイトル五十音書架"`, `l2StackId: "kana:${rowId}"`, `l2Title: getTitleKanaRowTitle(rowId)`。
     3. **`locationLabel`**: `${wingIcon} ${wingName} › ${l1Title} › ${l2Title}`（`wingIcon` は `getWingIconPresetMeta(root.iconPreset).emoji`）。
4. **`src/features/bookshelf/bookshelfUiStateStore.ts` 拡張**:
   - 新規状態：
     - `warpHighlightSeriesId: string | null`（初期値 `null`：真鍮ハイライト枠の表示対象）
     - `pendingWarpScroll: { readonly shelfKey: string; readonly seriesId: string; readonly nonce: number } | null`（初期値 `null`：到着時に 1 回だけ自動スクロール＆フォーカス移動を実行して消費するワンショット要求）
   - 新規アクション：
     - `warpToShelf(target: { readonly rootFolderId: string; readonly l1StackId: LibraryL1StackId; readonly l2StackId: string; readonly seriesId: string })`:
       - 空文字入力は安全に無視する。
       - 同一ストア更新で `viewMode = { kind: "wing", rootFolderId }`、`wingNavigation`（別館移動時は `shelfScrollPositions` を初期化、同館移動時は対象 `shelfKey` の旧保存スクロールのみクリアし、`activeL1StackId = target.l1StackId`, `activeL2ParentStackId = target.l1StackId`, `activeL2StackId = target.l2StackId`）、`wingScrollY = 0`、`scrollY = 0`（`entranceScrollY` は保持）、`appliedFilter = EMPTY_BOOKSHELF_FILTER_CRITERIA`、`searchDraftFilter = { ...EMPTY_BOOKSHELF_FILTER_CRITERIA, rootFolderId }`、`hasSearchDraftEdits = false`、`warpHighlightSeriesId = target.seriesId`、`pendingWarpScroll = { shelfKey: formatShelfScrollKey(2, target.l2StackId, target.l1StackId), seriesId: target.seriesId, nonce: prevNonce + 1 }` を原子設定する。
     - `consumePendingWarpScroll(nonce: number)`: 一致する `nonce` の `pendingWarpScroll` のみを `null` へ消費する（`warpHighlightSeriesId` は維持）。
     - `clearWarpHighlight()`: `warpHighlightSeriesId = null` および `pendingWarpScroll = null` へクリアする。
   - 既存アクション連携（Q6 決定論解除）：`enterWing`・`enterAllFiltered`・`returnToEntrance`・`selectL1Stack`・`diveIntoL2Stack`・`riseToL1Stack`・`selectL2Stack`・`reconcileWingNavigation`（遷移が発生した場合）・および `resetBookshelfUiState()` 実行時に `warpHighlightSeriesId` および `pendingWarpScroll` を `null` へ自動クリアする。
5. **1,000 シリーズ × 5 巻 = 5,000 冊 UT ベンチマーク（`HO-15` UT 側）**:
   - `libraryStackModel.test.ts`・`virtualShelfMath.test.ts`・`searchWarpResolver.test.ts` において、1,000 シリーズ × 5 巻 = 5,000 冊の合成蔵書に対する ①`buildWingLibraryStacks`（6 書架＋全 L2 棚構築）、②`computeVirtualShelfWindow`・`computeScrollTopForItemIndex`、③全 1,000 作品の `resolveSearchWarpTarget` 解決が **すべて 50ms 未満（`< 50ms`）** で完了することを厳格アサートする。

### 3.3 木製棚板平置き仮想化 UI・本引き抜きプレビュー・検索「棚へ →」UI ＆ 768px/375px VRT（MK-3）

1. **`src/index.css`（木製棚板・平置き表紙フレーム・ワープハイライトスタイル追加）**:
   - CSS 変数 `--shelf-wood-top: #4b3423`, `--shelf-wood-front: #2e1f15`, `--shelf-wood-edge: #6b4b33` を定義し、`.shelf-tier`（館別 `--wing-light` 上部照明グラデーション、左右 `8px` パディングで `BOOK_SHELF_HORIZONTAL_PADDING_PX = 16` と 1 対 1 整合）、`.shelf-plank`（高さ `11px`・`margin: 0 -8px` で書架内壁まで届く立体木製棚板＋影）、`.book-cover-frame`（背表紙ハイライト影付き本フレーム）、および `.book-tile-warp-highlight`（真鍮発光リング枠）を追加する。
2. **`src/shared/ui/CoverThumbnail.tsx` 拡張（後方互換）**:
   - オプショナル Prop `variant?: "default" | "shelf-tile"`（既定 `"default"`）を追加する。`"default"` は既存描画を一切変更せず、`"shelf-tile"` では平置き表紙タイルの下端タイトル帯と文字重複しないようプレースホルダのタイトル表示を省きコンパクトなイニシャル中央表示とする。また `objectUrl === null && coverStatus === "error"` 時の「`取得失敗`」バッジ（`data-testid="cover-thumbnail-error-badge"`）について、`"default"` は従来の左上（`absolute left-1 top-1`）を維持しつつ、`"shelf-tile"` では平置きタイルの左上「`全N巻`」・右上「`済`」・下端タイトル帯のいずれとも重ならない **プレースホルダ中央イニシャル直下（インフロー中央配置）** へ非干渉配置する（`URL.createObjectURL` / `URL.revokeObjectURL` 契約は同一維持）。
3. **`src/features/bookshelf/VirtualBookShelfTiers.tsx`（新設・Pure Presentational・1 対 1 Story/UT/VRT）**:
   - Props：`items`, `virtualWindow: VirtualShelfWindow`, `warpHighlightSeriesId?: string | null`, `onSelectSeries: (seriesId: string, triggerElement?: HTMLElement | null) => void`
   - 外枠に `data-testid="virtual-book-shelf"` と `style={{ height: virtualWindow.totalHeightPx }}` を設定し、`transform: translateY(${virtualWindow.offsetTopPx}px)` の内側コンテナへ `startTier`〜`endTier` の棚段（`data-testid="shelf-tier"`, `data-tier-index={tierIndex}`, 固定高 `style={{ height: virtualWindow.tierHeightPx }}`）のみをレンダリングする。
   - 各棚段内に `gridTemplateColumns: repeat(${columns}, minmax(0, 1fr))` で平置き表紙タイルボタン（`data-testid="shelf-book-tile"`, `data-series-id={item.seriesId}`, `data-warp-highlighted={isHighlighted ? "true" : undefined}`, `data-cover-volume-id={item.representativeVolume.coverStatus === "pending" ? item.representativeVolume.id : undefined}`, `aria-label={item.title}`, `onClick={(event) => onSelectSeries(item.seriesId, event.currentTarget)}`）を配置し、直下に `<div aria-hidden="true" className="shelf-plank" />` を敷く。
   - 各表紙タイルの表示要素（Q2 合意）：
     - `CoverThumbnail`（`variant="shelf-tile"`）
     - 左上コンパクトバッジ：`全${item.volumeCount}巻`
     - 右上読了バッジ（`item.readStatus === "completed"` のみ）：`済`（`data-testid="shelf-book-completed-badge"`）
     - 下端半透明暗グラデーション帯上に作品タイトル（`line-clamp-2`、最大 2 行）
     - 最下端極細進捗バー（`h-1`：`completed` は `100%` エメラルド、`reading` は `Math.min(100, Math.max(0, item.quickLaunchProgressPercent ?? (item.volumeCount > 0 ? Math.round((item.completedCount / item.volumeCount) * 100) : 0)))`% アンバー、`unread` は非表示）
   - 最終棚段表示中（`endTier === tierCount - 1`）のみ末尾に `— 棚の最下段 —`（`data-testid="shelf-bottom-marker"`）を表示する。
4. **`src/features/bookshelf/LibraryDirectoryBayList.tsx` 拡張（木製棚板装飾＋固定段高仮想化）**:
   - 既存の空状態（`my-shelves` 0 件・フィルタ 0 件・通常 0 件）契約は完全維持する。
   - `subBays.length > 0` 時は、オプショナル `virtualWindow?: VirtualShelfWindow`（未指定時は `subBays` 全件を 1 列または `columns` 列として描画し単体 Story 互換を維持）に基づき、`startTier`〜`endTier` の棚段（`data-testid="directory-shelf-tier"`, `data-tier-index={tierIndex}`, `height: 112px`）のみを描画し、各段の `library-sub-bay-card`（固定高 `h-[84px]`）の下に `.shelf-plank` を敷く。
5. **`src/features/bookshelf/BookPulloutPreviewModal.tsx`（新設・1 対 1 Story/UT/VRT）**:
   - Props：`item: BookshelfSeriesCardItem | null`, `wingName: string`, `fallbackFocusRef?: RefObject<HTMLElement | null>`, `onQuickRead: (seriesId: string, volumeId: string) => void`, `onOpenDetail: (seriesId: string) => void`, `onClose: () => void`
   - `item === null` 時は `null` を返す（閉鎖 Story のみ `tags: ["skip-vrt"]` 許可）。
   - `item !== null` 時は `role="dialog"`, `aria-modal="true"`, `aria-labelledby="book-pullout-preview-title"`, `data-testid="book-pullout-preview-modal"`, `data-series-id={item.seriesId}` をボトムシート配置（`env(safe-area-inset-bottom, 0px)` 保護）で描画し、`useModalFocusTrap`（`useLayoutEffect` 捕捉・循環タブ・参照カウント背面スクロールロック・`fallbackFocusRef` 復帰）と `Escape` / バックドロップ（`data-testid="book-pullout-preview-backdrop"`, `touch-none`）閉鎖を提供する。
   - 表示内容（Q3 合意）：大きめ表紙（`w-24` `CoverThumbnail`）、館名＋先頭最大 3 タグ（`data-testid="book-pullout-preview-meta-header"`）、タイトル（`data-testid="book-pullout-preview-title"`）、著者（存在時：`data-testid="book-pullout-preview-authors"`）、巻数＆読書状態/進捗バッジ（`data-testid="book-pullout-preview-badges"`：`全 ${volumeCount} 巻` および `未読` / `読了 (${volumeCount}/${volumeCount}巻)` / `読書中 (${completedCount}/${volumeCount}巻[・${quickLaunchVolume.volumeLabel} ${quickLaunchProgressPercent}%])`）。
   - 3 アクションボタン（すべて `touch-manipulation`）：
     1. プライマリ CTA（`data-testid="book-pullout-preview-quick-read"`）：`▶ ${item.quickLaunchLabel}` → `onQuickRead(item.seriesId, item.quickLaunchVolumeId)`
     2. セカンダリ CTA（`data-testid="book-pullout-preview-open-detail"`）：`詳細・巻一覧` → `onOpenDetail(item.seriesId)`
     3. 閉じるボタン（`data-testid="book-pullout-preview-close"`）：`棚に戻す` → `onClose()`
6. **`src/features/bookshelf/BookshelfSearchModal.tsx` 拡張（配架ロケーション表示 ＆ 「棚へ →」ボタン）**:
   - 新規オプショナル Prop：`onWarpToShelf?: (target: SearchWarpTarget) => void`
   - 各プレビュー結果行（最大 50 件）で `resolveSearchWarpTarget(item, activeRoots, criteria)` を評価し、非 `null` の場合は：
     - 結果行メタ下に配架先ロケーション（`data-testid="bookshelf-search-result-location"`, `target.locationLabel`）を表示する。
     - 通常検索モード（`!isEditMode && onWarpToShelf !== undefined`）時は、アクション行（`flex flex-wrap items-center gap-1.5`：375px 折り返し安全）に真鍮スタイルの **「棚へ →」ボタン**（`data-testid="bookshelf-search-warp-shelf"`, `disabled={isSavingSmartCollection}`, `onClick={() => onWarpToShelf(target)}`）を `詳細`・クイック起動ボタンと並置する（スマート棚編集モード時は非表示）。

### 3.4 `LibraryKineticStage` ＆ `BookshelfPage` 統合 ＆ 既存 IT 7 本同期（MK-4）

1. **`LibraryKineticStage.tsx` 刷新**:
   - `LibraryKineticStage` 内での `SeriesGridSection` 利用を置き換え、作品表示型書架に **`VirtualBookShelfTiers`**、ディレクトリ書架に仮想化 **`LibraryDirectoryBayList`** を接続する（`SeriesGridSection` 自体は全館絞り込みビュー `all-filtered` 専用として維持。新規 Props：`activeShelfKey?: string`［`BookshelfPage` の `formatShelfScrollKey` 形式 `L2:<parentStackId>:<stackId>` 等を受け取り、省略時は `formatShelfScrollKey(depth, activeStack.id)` へフォールバックして `pendingWarpScroll.shelfKey` と 1 対 1 統一］, `warpHighlightSeriesId?: string | null`, `pendingWarpScroll?: { readonly shelfKey: string; readonly seriesId: string; readonly nonce: number } | null`, `onSelectBook: (seriesId: string, triggerElement?: HTMLElement | null) => void`, `onConsumeWarpScroll?: (nonce: number) => void`, `onVisibleWindowKeyChange?: (windowKey: string) => void`；館内では作品タップで `onSelectBook` を呼ぶため `onOpenDetail`/`onQuickRead` は `BookPulloutPreviewModal` 経由へ集約）。
   - **スクロール領域パディングとコンテナ寸法計測（`useLayoutEffect` 同期実寸計測 ＋ `ResizeObserver` ＋ JSDOM フォールバック）**:
     - 仮想化棚板（`VirtualBookShelfTiers` または 1 件以上の `LibraryDirectoryBayList`）を描画する正面書架の `library-active-shelf-scroll` は外側パディングを **`p-0`** とし、`.shelf-tier`（左右 `8px×2 = BOOK_SHELF_HORIZONTAL_PADDING_PX`）および `.shelf-plank`（`margin: 0 -8px`）と 1 対 1 整合させる（空状態表示時のみ内側余白 `p-3 sm:p-4` を付与）。
     - マウント直後の `useLayoutEffect` で `scrollContainerRef.current` の `clientWidth > 0 && clientHeight > 0` を同期実寸計測し（`<= 0` の JSDOM 等のみ `getFallbackShelfViewportSize(resolvedIsTabletOrWider)` を採用）、以降のリサイズを `ResizeObserver` で追跡して `scrollTop` state（`savedScrollTop` 復元と同期）から `computeVirtualShelfWindow` を算出する。
   - **可視段レンジ `windowKey` 通知**: `C${window.columns}:T${window.startTier}-${window.endTier}` が変化したときのみ `onVisibleWindowKeyChange` を呼び出し、`BookshelfPage` の `useViewportVolumeObserver` `scanKey` を再走査させる（作品書架・ディレクトリ書架双方に対応）。
   - **ワープ到着自動スクロール ＆ フォーカス移動**:
     - `pendingWarpScroll` が現在の `activeShelfKey` に一致した場合、`activeStack.kind === "books"` 内の `itemIndex = activeStack.items.findIndex((item) => item.seriesId === pendingWarpScroll.seriesId)` を解決する。
     - `itemIndex >= 0` のとき、`useLayoutEffect` で `container.clientWidth > 0 && container.clientHeight > 0` の同期実寸法（`<= 0` のみフォールバック寸法）から最新の `viewportSize`・`columns`・`tierHeightPx` および `computeScrollTopForItemIndex` による目標 `scrollTop` を算出し、`lastReportedScrollRef.current = { shelfKey: activeShelfKey, scrollTop: targetScrollTop }` を先行更新した上で `scrollContainerRef.current.scrollTop`・ローカル `scrollTop` state・親 `onShelfScrollTopChange` を更新する（`savedScrollTop` 復元 `useLayoutEffect` とのフィードバック競合および深部ワープ時の初回寸法ドリフトを完全防止）。
     - `useEffect` では、`itemIndex === -1`（万一未存在時）はハング防止のため即座に `onConsumeWarpScroll?.(pendingWarpScroll.nonce)` を呼ぶ。一方 `itemIndex >= 0` のときは対象タイル（`[data-testid="shelf-book-tile"][data-series-id="..."]`）が仮想窓の再レンダーで DOM へマウントされるまで消費を待ち、マウント確認後に `tileElement.focus({ preventScroll: true })` を実行してから `onConsumeWarpScroll?.(pendingWarpScroll.nonce)` で 1 回限り消費する。
2. **`BookshelfPage.tsx` 統合**:
   - **本引き抜きプレビュー状態管理 ＆ `inert` 競合下のフォーカス復帰**:
     - `previewSeriesId: string | null`（`BookshelfPageInitialSnapshot` に `previewSeriesId?: string | null`・`warpHighlightSeriesId?: string | null` を追加）および `previewTriggerRef = useRef<HTMLElement | null>(null)` を保持する。
     - `previewSeriesItem = seriesItems.find((item) => item.seriesId === previewSeriesId) ?? null` と導出し、**`const isBookPreviewOpen = previewSeriesItem !== null;`** と定義する（これによりプレビュー中の表紙 WebP・書誌補完ライブ反映と、バックグラウンド同期で作品が削除された際の背面 `inert` 固着防止を同時に保証する）。
     - 作品タイルタップ（`handleSelectShelfBook(seriesId, triggerElement)`）時：背面 `inert` 適用前に `previewTriggerRef.current = triggerElement ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null)` へクリック元タイル要素を捕捉し、`clearWarpHighlight()` の上で `setPreviewSeriesId(seriesId)` を実行し、`BookPulloutPreviewModal` へ `fallbackFocusRef={previewTriggerRef}` を渡す（実 Chromium で `inert` によりクリック元要素が即ブラーされても確実にトリガータイルへフォーカス復帰する）。
     - `isAnyModalOpen = isSearchModalOpen || isCollectionManagerOpen || isBookPreviewOpen` として背面 `inert`・`onRegisterModalBack`（優先度 2 の `handleCloseActiveModal` 内で `isBookPreviewOpenRef.current` を確認して `setPreviewSeriesId(null)` で閉じる分岐を含む）・ステージ `ArrowLeft`/`ArrowRight`/`Escape` 抑止を一元連動する。`BookPulloutPreviewModal` からの `TR-01`（`詳細・巻一覧`）・`TR-02b`（`▶ クイック起動`）遷移時はプレビューを閉じて（`setPreviewSeriesId(null)`）遷移し、往復復帰時は閉じた状態で該当書架へ戻る。
   - **検索「棚へ →」ワープハンドラ（`handleWarpToShelf(target)`）**:
     - L0 エントランス起点時は `saveScrollY(window.scrollY)` で `entranceScrollY` を保持する。
     - スナップショット上書き状態を解除し、`setIsSearchModalOpen(false)`・`setEditingSmartCollection(null)`・`setPreviewSeriesId(null)` の上で `warpToShelf({ rootFolderId: target.wingRootFolderId, l1StackId: target.l1StackId, l2StackId: target.l2StackId, seriesId: target.seriesId })` および `window.scrollTo(0, 0)` を呼び出す。
   - **表紙優先抽出 `scanKey` の仮想窓連動**:
     - 館内 3D ビュー時の `viewportScanKey` を `wing:${activeViewMode.rootFolderId}:L${resolvedWingPosition.depth}:${resolvedWingPosition.activeStack.id}:${effectiveSortOrder}:${activeVisibleWindowKey}`（展開形: `wing:${rootFolderId}:L${depth}:${activeStack.id}:${sortOrder}:C${columns}:T${startTier}-${endTier}`）とし、書架切替・階層ダイブ・ソート変更・列数切替・仮想化棚板スクロールに伴うマウント/アンマウントに即時追従して `viewport-high` 昇格／`background-low` 降格を行う。
3. **既存 Playwright IT 全 7 シナリオ（`SCN-05`〜`SCN-11`）の同一 PR 同期**:
   - CI `quality-gate`（`vrt-and-e2e`）は MK-4 PR でも全 Playwright IT を実行するため、館内 3D 書架が `SeriesCard` から平置き表紙タイル（`shelf-book-tile`）＋本引き抜きプレビュー（`book-pullout-preview-*`）へ切り替わる MK-4 と同一 PR 内で、館内ビューを参照する全 7 シナリオ（`SCN-05` `bookshelf-drive-reader.spec.ts`・`SCN-06` `cover-extraction.spec.ts`・**`SCN-07` `metadata-enrichment.spec.ts`**・`SCN-08` `bookshelf-search-sort.spec.ts`・`SCN-09` `bookshelf-collections.spec.ts`・`SCN-10` `library-entrance.spec.ts`・`SCN-11` `library-kinetic-bookcase.spec.ts`）のセレクタおよび操作手順を同期し、MK-4 時点で全 `SCN-01`〜`SCN-11` 100% PASS を維持する（`all-filtered` ビューを使う `SCN-08`/`09` の `SeriesCard` は維持）。

### 3.5 Playwright IT `SCN-12` 新設・`HO-15` 解消・差分仕様アーカイブ（Step 4 IT）

1. **`test/it/library-virtual-shelf-warp.spec.ts`（`SCN-12`）新設**:
   - **(1) 木製棚板平置き・レスポンシブ列数（375px 3 列 / 768px 4 列）・本引き抜きプレビュー＆優先度 2 戻る**:
     - スマホ縦 `375×667`（3 列）およびタブレット縦 `768×1024`（4 列）で `.shelf-plank` 付き平置き表紙タイル（`全N巻`・`済`・タイトル・進捗バー）描画を検証。
     - タイルタップで `BookPulloutPreviewModal` が開き、背面 `inert`・`Escape`／バックドロップ／Android ハードウェア戻る優先度 2 で閉じてトリガータイルへ `toBeFocused()` 復帰すること、およびプレビューからの「▶ クイック起動（`TR-02b`）」・「詳細・巻一覧（`TR-01`）」往復後に閉じた状態で棚内スクロール位置が復元されることを検証。
   - **(2) 検索ダイアログからの「棚へ →」ワープ ＆ 決定論ハイライト解除**:
     - L0 エントランス・館内それぞれから 🔍 検索を開き、配架ロケーション表示およびスマート棚編集モード時の「棚へ →」非表示を確認。
     - ①タグ検索一致時の L2 `ジャンル書架` ワープ、②通常キーワード検索時の作品先頭タグ L2 `ジャンル書架` ワープ、③タグ未設定作品の L2 `タイトル五十音書架` ワープ、④別館作品への 2 館跨ぎワープを検証し、`appliedFilter` クリア・対象段自動スクロール・`data-warp-highlighted="true"` ＆ `toBeFocused()` フォーカス移動・次操作でのハイライト解除を確認。
   - **(3) `HO-15`（`NFR-03`）1,000 シリーズ × 5 巻 = 5,000 冊規模 仮想化・`ObjectURL` 非リーク・高速図書館ベンチマーク**:
     - 1,000 シリーズ × 5 巻 = 5,000 冊（メイン館に全 1,000 作品配架＋一部巻を第 2 館へ跨がせた決定論データ、先頭・中盤・末尾シリーズに実 WebP `Blob` 付与）を IndexedDB へ投入。
     - ネットワーク通信 **0 リクエスト** を厳格アサート。
     - 1,000 作品を持つ「閲覧デスク」および大量 L2 棚を持つ「著者別書架」で、マウント済みタイル DOM 数が全 1,000 作品に対し一定上限以下（`<= 60` 個）に抑えられること、さらに先頭→末尾へのスクロール前後で `URL.createObjectURL` に対し画面外退避分の `URL.revokeObjectURL` が呼び出されアクティブ `ObjectURL` 数が有界であること、およびスクロール後の新規可視 `pending` 巻が `viewport-high` へ昇格することを検証。
     - 書架切替・1,000 作品仮想化スクロール・950 番目付近の深部作品への検索「棚へ →」ワープの応答時間を `performance.now()` で計測し、`test.info().annotations` へ記録＋CI 健全性上限（`< 500ms`）をアサートして `HO-15` を `Resolved` 化する。
2. **全体回帰・差分仕様アーカイブ ＆ `HO-15` 解消**:
   - `SCN-12` を含む全 Playwright IT（`SCN-01`〜`SCN-12`）の 100% PASS を確認する。
   - Step 4 最終 PR（`Closes #129`）で本差分仕様の `status` を `"Completed (Archived)"` へ更新して `docs/specs/changes/archive/issue-129-virtual-shelf-warp-vrt.md` へ `git mv` し、`HO-15` を `Resolved` 化および前段 MK PR の `main` squash SHA 正規化・正本 `related_tests` 同期を実施する。

---

## 4. テスト計画（4層 TDD・100% カバレッジ・VRT 2 パターン・IT）

| レイヤー / 区分              | 対象モジュール・検証観点                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| :--------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **VRT 基盤・ガバナンス**     | `test/vrt/vrt.spec.ts`（`Reader/*`・`WebGL/*` → `1280px`/`375px`、その他全ストーリー → `768px`/`375px`、0 件空振り防止・孤児スナップショット 0 件 1 対 1 検証）＋ `npm run lint:okf`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| **Layer 4 Pure Logic UT**    | `virtualShelfMath.test.ts`（3/4/5 列・1/2 列境界幅・段高計算・0 件/負スクロール/非有限入力/オーバースキャン窓/中央寄せ `computeScrollTopForItemIndex`・1,000 作品 `< 50ms`）、`searchWarpResolver.test.ts`（館優先・検索タグ→作品タグ→五十音フォールバック・該当館なし `null`・1,000 作品 `< 50ms`）、`libraryStackModel.test.ts`（`getTitleKanaRowTitle`・1,000 作品 × 5 巻 `< 50ms`）、`bookshelfUiStateStore.test.ts`（`warpToShelf`・`wingScrollY/scrollY` リセット・`pendingWarpScroll` 消費・`reconcileWingNavigation`/`resetBookshelfUiState` 含む各操作でのハイライト決定論解除）                                                                                                                                                                                                                                                                                                                                             |
| **Layer 4 UI / VRT**         | `CoverThumbnail.test.tsx`（`variant="shelf-tile"`・非干渉エラーバッジ配置・`revokeObjectURL`）、`VirtualBookShelfTiers.test.tsx`（木製棚板・3/4/5 列・バッジ・進捗バー 0〜100% クランプ・最下段マーカー・ハイライト枠・`triggerElement` 通知・`CoverThumbnail` 分離）、`LibraryDirectoryBayList.test.tsx`（棚板仮想化・1/2 列・0 件空状態）、`BookPulloutPreviewModal.test.tsx`（3 ボタン・`useModalFocusTrap`・`Escape`/バックドロップ・`null` 閉鎖）、`BookshelfSearchModal.test.tsx`（ロケーション・3 ボタン折り返し・編集モード非表示）、`LibraryKineticStage.test.tsx`（`activeShelfKey` 統一・`p-0` 切替・同期実寸計測＆`ResizeObserver`・ワープスクロール＆マウント後フォーカス消費・`windowKey` 通知・子分離）、`BookshelfPage.test.tsx`（`previewTriggerRef` 捕捉・`isBookPreviewOpen` 導出・優先度 2・`handleWarpToShelf`・`scanKey` 連動・子分離）すべて 1 対 1 Story/UT・C0/C1/Functions/Lines 100%・768px/375px VRT PASS |
| **Playwright IT (`SCN-12`)** | MK-4 で既存 `SCN-05`〜`SCN-11`（`SCN-07` 含む全 7 シナリオ）を先行同期して CI PASS 維持、Step 4 IT で `test/it/library-virtual-shelf-warp.spec.ts` 新設（375px 3 列 / 768px 4 列棚板・本引き抜きプレビュー＆優先度 2 フォーカス復帰・検索「棚へ →」ワープ 4 パターン・`HO-15` 1,000 シリーズ × 5 巻 = 5,000 冊ベンチマーク［通信ゼロ・DOM 上限・`ObjectURL` 非リーク・`viewport-high` 昇格・`annotations` 計測 `< 500ms`］）＋ 全 `SCN-01`〜`SCN-12` 回帰 100% PASS                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |

---

## 5. 申し送り事項（`HO-xx`）・Android 実機検証計画・Sub-issue 分割

### 5.1 Android 実機検証の実施判断（区分 B：`Milestone v0.4 完了前`・`HO-21` 登録） ＆ 参考モック処遇（`HO-22`）

- 本 Issue `#129` は `v0.4` の最終機能 Issue（`[3/3]`）であり、直後に Milestone `#131` Step 2 の全体横断レビュー後実機検証（`HO-19` 含む）が実施されるため、Q9 合意に基づき **区分 B（`Milestone v0.4 完了前`）** とする。
- 実機確認観点（①スマホ縦 3 列・タブレット縦 4 列の木製棚板スクロール 60fps 滑らかさと大量蔵書でのメモリ安定性、②仮想化棚板の縦慣性スクロールと 3D 書架横スワイプの物理タッチ共存、③本引き抜きプレビューのボトムシート視認性・セーフエリア・Android 戻る優先度 2、④検索ダイアログからの「棚へ →」ワープ到着時の自動スクロール＆真鍮ハイライト視認性）を **`HO-21`** として [bug-and-handover-log.md](../../../quality/bug-and-handover-log.md) へ登録し、`#131` Step 2 にて `HO-19` とまとめて 1 回の `app-debug.apk` で一括確認する。
- あわせて Q10 合意に基づき、`reference/bookshelf-kinetic-library-mock.html` の削除および `docs/` 内 4 箇所（`requirements.md`・`archive/issue-127`・`archive/issue-128`・アーカイブ後の `archive/issue-129`）の相対リンク平文整理を **`HO-22`**（完了ゲート：`Milestone v0.4 完了前`、`#131` Step 3 で実施）として登録する。

### 5.2 実装 Sub-issue 分割計画（Step 2 マージ後に起票）

1. **MK-1【👤人間マージ：`workflow.md §4.1` ガバナンス変更該当】**: Storybook VRT 2 パターン最適化（`test/vrt/vrt.spec.ts`・スナップショット置換）＆ ガバナンス文書同期（`docs/guidelines/testing.md`・`docs/guidelines/workflow.md`・`AGENTS.md`・`.agents/`・`.github/workflows/ci.yml`・`.github/pull_request_template.md`・`.github/ISSUE_TEMPLATE/feature_request.md`）
2. **MK-2【🤖AI 自律マージ】**: 棚段仮想化計算（`virtualShelfMath.ts`）・検索ワープ先解決（`searchWarpResolver.ts`・`libraryStackModel.ts` 補助）・`bookshelfUiStateStore.ts` ワープ/ハイライト拡張 ＆ 1,000 作品 / 5,000 冊 UT `< 50ms` ベンチマーク（TDD・100% カバレッジ）
3. **MK-3【🤖AI 自律マージ】**: 木製棚板 CSS（`src/index.css`）・`CoverThumbnail` `variant="shelf-tile"`・`VirtualBookShelfTiers`・仮想化 `LibraryDirectoryBayList`・`BookPulloutPreviewModal`・`BookshelfSearchModal` 配架ロケーション＆「棚へ →」3 ボタン実装（1 対 1 Story/UT・100% カバレッジ・768px/375px VRT）
4. **MK-4【🤖AI 自律マージ】**: `LibraryKineticStage` ＆ `BookshelfPage` 統合（`activeShelfKey` 統一・同期実寸計測＆`ResizeObserver` 仮想窓・ワープ自動スクロール＆マウント後フォーカス消費・`previewTriggerRef` 捕捉＆`isBookPreviewOpen` 優先度 2・表紙 `scanKey` 連動・`BookshelfPageInitialSnapshot` 拡張・768px/375px VRT）＋ 既存 Playwright IT 全 7 シナリオ（`SCN-05`〜`SCN-11`、`SCN-07` 含む）同期
5. **Step 4 IT【👤人間マージ：`Closes #129`】**: Playwright `SCN-12`（`test/it/library-virtual-shelf-warp.spec.ts`：`HO-15` 1,000 作品 / 5,000 冊ベンチマーク含む）新設・全 `SCN-01`〜`SCN-12` 回帰確認・`HO-15` 解消・正本 `related_tests` 同期・前段 MK PR squash SHA 正規化・差分仕様の `docs/specs/changes/archive/` 移動
