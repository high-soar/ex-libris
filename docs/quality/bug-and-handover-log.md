---
type: quality-log
title: "品質記録・バグ記録票 ＆ 申し送り管理シート（Bug & Handover Log）"
description: "製品コードと支援成果物を分離したバグ記録（原因5分類 L/S/D/B/A）および後続タスクへの申し送り事項（HO-xx）を追跡する正本シート。"
status: "Approved"
updated: "2026-12-01"
tags: [quality, bug-log, handover, dre, kaizen]
related_specs:
  - docs/index.md
  - docs/guidelines/workflow.md
  - docs/guidelines/testing.md
  - docs/quality/archive/phase3-poc-log.md
  - docs/quality/archive/v0.1-log.md
  - docs/quality/archive/v0.2-log.md
  - docs/quality/archive/v0.3-log.md
  - docs/quality/reports/phase3-poc.md
  - docs/quality/reports/v0.1.md
  - docs/quality/reports/v0.2.md
  - docs/quality/reports/v0.3.md
related_tests: []
---

# 品質記録・バグ記録票 ＆ 申し送り管理シート（Bug & Handover Log）

本ドキュメントは、ExLibris の開発プロセス（設計レビュー、TDD 実装、単体テスト、VRT、結合テスト、独立 AI レビュー、節目横断レビュー、Android 実機検証）において検出された不備の記録、および後続タスクへの申し送り事項（Handover Items）を追跡管理する正本シートです。

---

## 1. バグ記録の記入ルール

1. **記録対象と除外基準**:
   - **記録対象**: 実装後のテスト失敗、AI レビュー（`pr-reviewer` / `phase-final-reviewer`、Step 2 設計 PR レビュー含む）での指摘事項、VRT 差分検知、IT（結合テスト）や実機確認で発覚した仕様違反・バグ・設計不整合を 1 件として記録します。
   - **除外対象**: TDD の初回 Red ステップ（未実装機能に対する意図的なテスト失敗）や、作業中の単純なタイポ・フォーマッタ自動整形は除外します。
2. **成果物区分の厳格分離**:
   - **`製品コード`**: `src/`（および `android/` 独自プラグイン）配下の本番アプリケーションコードの不備（製品バグ密度および欠陥除去率 DRE の分子として集計）。
   - **`支援成果物`**: テストコード（`*.test.*`, `test/it/`）、Storybook（`*.stories.tsx`）、フィクスチャ、モック、設計ドキュメント単体の記述ミス、CI/設定ファイルの不備。
3. **原因分類コード（5分類）**:
   - **`L` (Logic)**: 条件分岐・バイナリオフセット計算・アルゴリズム等のロジック誤り
   - **`S` (State)**: React/Zustand State・L1/L2 キャッシュ状態・読書進捗等の状態遷移誤り
   - **`D` (Design)**: 仕様・設計書（`docs/specs/`）の誤認、インターフェース契約や Dexie スキーマとの不一致、設計考慮漏れ、**IT シナリオ・主要導線の検証観点網羅漏れ**、および**設計正本以外の文書・台帳等（`bug-and-handover-log.md`・`test/fixtures/manual/README.md` 等）における仕様・記録整合性の記述齟齬**
   - **`B` (Boundary)**: 0件、4GB超 ZIP64、CP932 特殊文字、巨大解像度画像（`MAX_TEXTURE_SIZE` 超）、JSDOM/Node ESM/DPR 等の技術的・環境的境界値の考慮漏れ
   - **`A` (Async)**: 非同期競合（Race Condition）、Worker RPC 世代ズレ、レートリミット制御、`AbortController` / `ImageBitmap.close()` 未連携
4. **【重要】原因分類 `D` の設計書即時同期・SHA 記録義務**:
   - 原因が **`D`** の場合、**コードのみを修正して設計書を放置することは厳禁**です。設計不備や設計漏れが仕様に関わる場合は、必ず対応する `docs/specs/` の設計書（App 全体正本および進行中の差分仕様）も同時修正し、是正内容欄に **コード修正コミットと設計書同期コミットの双方** を記録してください。
   - ただし、`対象箇所` が `docs/specs/` 外の成果物（例: `docs/quality/bug-and-handover-log.md`、`test/fixtures/manual/README.md`、または既に正しい `docs/specs/` 契約を読み誤ったテストヘルパー・IT 前提のみ）であり、**設計正本 `docs/specs/` 自体に不備がない場合は `docs/specs/` の編集は不要**とし、是正内容欄へ「設計正本（`docs/specs/`）側の変更不要」を明記してください。
   - PR を `--squash --delete-branch` でマージした後は、消滅するトピックブランチ上の個別 SHA 単体ではなく、**`main` ブランチ上の squash コミット SHA および PR 番号を主表記として記録**（必要に応じて PR 内 SHA を併記）してください。
5. **【運用】Milestone 完了時のアーカイブ移動ルール**:
   - 各節目（Phase 3 PoC 完了・各ミニリリース Milestone Step 3）において、完了したバグ記録および解決済み（`Resolved`）の申し送り事項を `docs/quality/archive/<milestone>-log.md`（OKF `type: quality-log`, `status: "Completed (Archived)"`）へアーカイブ移動し、本シートをクリーンに保ちます。

---

## 2. バグ記録一覧（Bug Log）

現在進行中のマイルストーン（`v0.4`〜）で検出されたバグ記録を No. 1 より連番で記入します（※Phase 3 PoC の No. 1〜27 は [phase3-poc-log.md](archive/phase3-poc-log.md)、Milestone `v0.1` の No. 1〜62 は [v0.1-log.md](archive/v0.1-log.md)、Milestone `v0.2` の No. 1〜85 は [v0.2-log.md](archive/v0.2-log.md)、Milestone `v0.3` の No. 1〜65 は [v0.3-log.md](archive/v0.3-log.md) へアーカイブ済み）。

| No. |     Issue / PR      | 検出フェーズ・手段                   | 成果物区分 (`製品コード` / `支援成果物`) | 対象箇所                                                                                                                   | 原因 (`L`/`S`/`D`/`B`/`A`) | 不備の概要と是正内容（原因 `D` は設計書同期コミット併記）                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| :-: | :-----------------: | :----------------------------------- | :--------------------------------------: | :------------------------------------------------------------------------------------------------------------------------- | :------------------------: | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
|  1  | `PR #183 @ c627c47` | 独立 AI レビュー (`pr-reviewer`)     |               `支援成果物`               | `docs/specs/changes/archive/issue-127-library-entrance.md`, `docs/specs/features/bookshelf.md`                             |            `D`             | `[P1]` 検索ダイアログの初期館スコープ判定が `!hasActiveBookshelfFilter(searchDraftFilter)` に依存していたため館内で開いて閉じると `rootFolderId` が旧館に固着し、かつ特定館指定「本棚に適用」時の `appliedFilter.rootFolderId` 正規化およびゲート入館・L0 復帰時のフィルタリセット契約が未確定で別館移動時 0 件衝突・L0 上での 🔍 残存を招き得た。`hasSearchDraftEdits` 導入・`enterWing` での `{ ...criteria, rootFolderId: null }` 正規化・`enterWing`/`returnToEntrance` でのフィルタリセット・`SCN-08 (3)` 同期方針を両文書へ一意化 |
|  2  | `PR #183 @ c627c47` | 独立 AI レビュー (`pr-reviewer`)     |               `支援成果物`               | `docs/specs/changes/archive/issue-127-library-entrance.md`, `features/bookshelf.md`, `engine/cover-extraction.md`          |            `D`             | `[P2]` L0 `LibraryQuickResumeBar` 対象巻（2 巻目以降の読書中巻・未読次巻）が `subscribeVolumeUpdated` インプレース更新対象から漏れ、`BookshelfSeriesCardItem` にクイック起動巻/進捗/ルート別冊数が未定義、かつ 1〜3 作品の館で `pendingKey` 同一のままレイヤー切替した際の `useViewportVolumeObserver` DOM 再走査と `cover-extraction.md` 同期が不足していた。`BookshelfSeriesCardItem` 拡張・`quickLaunchVolume` 更新・`scanKey` 再走査契約を 3 文書および `related_specs` へ同期反映                                                  |
|  3  | `PR #183 @ c627c47` | 独立 AI レビュー (`pr-reviewer`)     |               `支援成果物`               | `docs/specs/features/series-detail.md`, `features/settings.md`, `docs/specs/changes/archive/issue-127-library-entrance.md` |            `D`             | `[P2]` `bookshelf.md §1` 見出し更新に伴う `series-detail.md:115` のアンカーリンク切れ＆`TR-01`/`TR-05`/`AC-SD-05` の `SCR-01` 表示モード記述未同期、`settings.md:84` `SettingsHeader` `isBackBlocked` 内訳の「館メタ設定保存中」記載漏れ＆`isSavingSyncRoot` 中の行内/インライン編集 `disabled` 排他記述不足、および `LibraryQuickResumeBar` 次巻ラベル表記揺れを検出。`series-detail.md`・`settings.md`・差分仕様を一括同期し次巻ラベルを `▶ 次巻` へ統一                                                                              |
|  4  | `PR #189 @ 84e0f68` | VRT スナップショット目視確認 (375px) |               `製品コード`               | `src/features/settings/DriveSyncRootsSection.tsx`                                                                          |            `B`             | 375px モバイル縦画面の `SyncRootRow` で右側アクション群（4 ボタン）に `shrink-0` が残っていたため、「削除」ボタンがカード右端からわずかに枠外へはみ出す境界幅レイアウト崩れを検出。`shrink-0` を `max-w-full` に変更して `flex-wrap` で枠内へ折り返されるよう是正し、375px VRT スナップショットを再生成・目視確認した                                                                                                                                                                                                                   |
|  5  | `PR #191 @ a925ac4` | 独立 AI レビュー (`pr-reviewer`)     |               `支援成果物`               | `docs/specs/db-schema.md`, `docs/specs/features/series-detail.md`, `docs/specs/features/reader.md`                         |            `D`             | `[P2]` `SCN-10`（`test/it/library-entrance.spec.ts`）で検証している `db-schema.md`（`driveSyncRoots` Tombstone 再登録・永続化）、`series-detail.md`（`TR-01`/`TR-05` 往復復元）、`reader.md`（`TR-02a`/`TR-02b`/`TR-08` 再開・読了遷移）の `related_tests` に `test/it/library-entrance.spec.ts` が未登録だった。3 正本すべての `related_tests` へ同期追記して双方向トレーサビリティを補完                                                                                                                                              |
|  6  |      `PR #192`      | 独立 AI レビュー (`pr-reviewer`)     |               `支援成果物`               | `docs/specs/features/bookshelf.md`, `docs/specs/changes/issue-128-kinetic-bookcase.md`                                     |            `D`             | `[P1]` `bookshelf.md` §1.5〜§1.7 に旧館内フラット一覧前提（`window.scrollY` 固定保存・`BookshelfCollectionBar` 館内配置・`fallbackFocusRef` の `manageButtonRef` 固定）が残存し、マイ書架 L2 の `countLabel`/`previewVolumes` 母集団（フィルタ後基準）および L2 0 件時復帰導線が未定義だった。両文書を一意に同期・明文化して是正                                                                                                                                                                                                        |
|  7  |      `PR #192`      | 独立 AI レビュー (`pr-reviewer`)     |               `支援成果物`               | `docs/specs/features/bookshelf.md`                                                                                         |            `D`             | `[P2]` `bookshelf.md` §3（`kineticStageMath` 行）および §4（`AC-BS-28` 行）の Markdown テーブルセル内で未エスケープのパイプ文字 `                                                                                                                                                                                                                                                                                                                                                                                                       | `（` | dx  | >48 && | dx  | >   | dy  | *1.4`）により表構造が列崩れしていた。差分仕様と同一の `Math.abs(dx) > 48 && Math.abs(dx) > Math.abs(dy) * 1.4` 表記へ統一して修復 |
|  8  |      `PR #192`      | 独立 AI レビュー (`pr-reviewer`)     |               `支援成果物`               | `docs/specs/screen-transitions.md`                                                                                         |            `D`             | `[P2]` 差分仕様 §2 の更新宣言に対し、`screen-transitions.md` §2（`SCR-01` 責務）・§3（`TR-08` の L1/L2＆棚内スクロール復元）・§5（`SCN-05`/`06`/`08`/`09`/`10` の館内 3D 書架同期）が未反映だった。全該当セクションを館内 3D 集密書架仕様へ同期更新                                                                                                                                                                                                                                                                                     |
|  9  |      `PR #192`      | 独立 AI レビュー (`pr-reviewer`)     |               `支援成果物`               | `docs/specs/changes/issue-128-kinetic-bookcase.md`, `docs/specs/features/bookshelf.md`                                     |            `D`             | `[P2]` `classifyTitleKanaRow` の分類範囲に `generateInitialTitleReading` 変換後の `ゔ`（`ヴ`）・`ゕ`/`ゖ`（`ヵ`/`ヶ`）が含まれておらず `"other"` へ誤分類される境界値漏れがあった。`ゔ` をあ行、`ゕ`/`ゖ` をか行へ含める仕様およびテスト計画を両文書へ追記                                                                                                                                                                                                                                                                              |

---

## 3. 申し送り事項追跡一覧（Handover Items: `HO-xx`）

設計時や PR 作業中に「現在の PR スコープ外だが、後続の Sub-issue や IT、Android 実機確認で必ず検証・対応すべき事項」が発生した場合は、以下に連番で登録し、完了ゲートまでに確実に消化します（次回新規登録は `HO-21` より採番。※解決済みの `HO-01`〜`HO-02` は [phase3-poc-log.md](archive/phase3-poc-log.md)、`HO-03`〜`HO-08` は [v0.1-log.md](archive/v0.1-log.md)、`HO-09`〜`HO-13` は [v0.2-log.md](archive/v0.2-log.md)、`HO-14`, `HO-16`, `HO-17`, `HO-18` は [v0.3-log.md](archive/v0.3-log.md) へアーカイブ済み）。

|   ID    |  起票元 Issue / PR  | 申し送り事項の内容                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   | 解決先（対象 Issue / 成果物）                                 |       完了ゲート        | 状態 (`Open` / `Resolved`) |
| :-----: | :-----------------: | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------ | :---------------------: | :------------------------: |
| `HO-15` | `PR #122 @ 699ac13` | **`NFR-03` 高速図書館 UX・大規模本棚仮想化での 5,000 冊規模回帰ベンチマーク**: `v0.3` の `HO-14` 計測に続き、`v0.4` で導入する個人用「高速図書館」本棚 UX（第 0 層書庫エントランス・90°回転集密書架・階層ダイブ・棚板上下スクロール＆仮想化）において、5,000 冊規模の合成 IndexedDB 蔵書に対する書架切替・棚板表示・検索ワープがネットワーク通信ゼロかつ 50ms 以内（目標 10ms 台）を維持することを回帰ベンチマーク計測・記録する                                                                                     | `v0.4` 棚板仮想化・検索ワープ親 Issue（UT / IT ベンチマーク） | `v0.4 Milestone 完了前` |           `Open`           |
| `HO-19` |    `Issue #127`     | **第 0 層「書庫エントランス」・館メタ設定・階層戻る制御の Android 実機検証（区分 B）**: ①スマホ縦・タブレット縦での L0 書庫エントランス（館ゲートカード・真鍮＆館別照明トーン）の視認性、②「さっき読んでいた本（1タップ再開）」バーからの即時リーダーレジューム、③`SCR-04`「館設定」インライン展開編集時のソフトウェアキーボード操作性、④館内から L0 エントランスへの Android ハードウェア戻る（システムジェスチャ戻る：優先度 4.5）と L0 でのアプリ最小化（優先度 5）を `#128`/`#129` 統合後に実機で確認            | `v0.4` Milestone Step 2 実機検証（`#131`）                    | `v0.4 Milestone 完了前` |           `Open`           |
| `HO-20` |    `Issue #128`     | **90°回転集密書架・左右 2 分割ナビ・L1↔L2 階層ダイブの Android 実機検証（区分 A）**: ①Android 実機 WebView 上での CSS 3D 90°回転集密書架アニメーションの 60fps 滑らかさと側面プレート視認性、②カード上起点の横スワイプ（書架切替・誤タップ抑止）と棚内独立縦スクロールのジェスチャ競合回避、③L1↔L2 Z 軸階層ダイブと `prefers-reduced-motion`（OS アニメーション無効設定）追従、④Android システム戻る優先度 4.5（`L2 → 親L1 → L0 エントランス → 最小化`）および画面往復時の L1/L2・棚内スクロール位置復元を実機で確認 | 親 Issue `#128` Step 4 最終 PR（`app-debug.apk` 実機検証）    | `親 Issue #128 完了前`  |           `Open`           |

---

## 4. ミニリリース Milestone 品質振り返りサマリー（定期追記）

各節目（Phase 3 PoC 完了時、および Phase 4 以降の各ミニリリース Milestone Step 3）に、バグ記録を集計して傾向分析とプロセス改善（Kaizen）アクションを記録します（詳細レポートは `docs/quality/reports/` 配下に格納）。

| フェーズ / Milestone                                       | 対象 Issue / PR                                                                                                                                                                                                            |                 製品規模 (`src/`)                 |  検出欠陥 (製品 / 支援)   |  製品欠陥密度  |    完了時 DRE     | 最多原因・主要 Kaizen 施策                                                                                                                                                                                                                  | 詳細レポート                           |
| :--------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :-----------------------------------------------: | :-----------------------: | :------------: | :---------------: | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | :------------------------------------- |
| **Phase 3: Walking Skeleton (PoC)**                        | `#1`, `#3`〜`#6`, `#11`, `#12`〜`#14` (`PR #2`, `#7`〜`#10`, `#15`〜`#18`)                                                                                                                                                 |            4.13 KLOC（テスト比 2.24x）            | 27 件 (製品 13 / 支援 14) | 3.14 件 / KLOC | 100%（流出 0 件） | 最多 `D` (48.1%) ＋ `B`/`S` (37.0%)。`*.worker.ts` 分岐禁止、React 19 親子 `useEffect`/`popstate` 分離、squash SHA＋`D`/`B` 分類基準明確化、`SCN-xx` 対応表への `pr-reviewer` 参照同期                                                      | [phase3-poc.md](reports/phase3-poc.md) |
| **`v0.1`: 完成版コアリーダーエンジン**                     | `#27`, `#19`〜`#22`, `#53`, `#55`, `#66`, `#67`〜`#69` (`PR #28`〜`#30`, `#34`〜`#37`, `#41`〜`#44`, `#49`〜`#52`, `#54`, `#56`〜`#57`, `#62`〜`#65`, `#70`〜`#73`)                                                        |            9.37 KLOC（テスト比 2.79x）            | 62 件 (製品 6 / 支援 56)  | 0.64 件 / KLOC | 100%（流出 0 件） | 最多 `D` (74.2%、うち 24 件 Step 2 事前封じ込め)。`release.yml` CI 成功＆SemVer ガード（`set -euo pipefail`）＋`vX.Y.md` 正規表現是正、`testing.md` 例外規定・Worker 異常遮断・自己修復・環境限定フック・明示 IT viewport Kaizen            | [v0.1.md](reports/v0.1.md)             |
| **`v0.2`: Google Drive 連携 ＆ 最小仮想本棚**              | `#23`〜`#26`, `#106`, `#109`〜`#113` (`PR #74`, `#79`〜`#83`, `#88`〜`#92`, `#97`〜`#101`, `#105`, `#107`〜`#108`, `#114`〜`#120`, `#121`)                                                                                 | 23.35 KLOC（Java 込 24.13 KLOC / テスト比 2.40x） | 85 件 (製品 32 / 支援 53) | 1.37 件 / KLOC | 100%（流出 0 件） | 最多 `D` (63.5%) ＋ `A`/`S` (25.9%)。`HO-11` (`releaseCall`) 解消、Android `ACCESS_NETWORK_STATE` ＆ `visibilitychange` 復帰、一時障害分離・`dispose()` Reject・`useLayoutEffect` FocusTrap・`R1-05` Step 4 squash SHA 正規化 Kaizen        | [v0.2.md](reports/v0.2.md)             |
| **`v0.3`: 公開書誌 API・検索ダイアログ・コレクション基盤** | `#123`〜`#126`, `#130`（完了承認）, `#170`〜`#173`, `#178`, `#180` (`PR #122`, `#132`〜`#133`, `#138`〜`#142`, `#147`〜`#150`, `#152`, `#157`〜`#161`, `#166`〜`#169`, `#174`〜`#177`, `#179`, `#181`, `#130` 完了承認 PR) | 33.56 KLOC（Java 込 34.33 KLOC / テスト比 2.34x） | 65 件 (製品 18 / 支援 47) | 0.54 件 / KLOC | 100%（流出 0 件） | 最多 `D` (76.9%) ＋ `A`/`B` (18.4%)、`L` 0 件。背面スクロールロック・大量チップ上限・Enter キーボード閉鎖・失効ルート/タグ個別解除、backoff `syncQueue()` 即時中断・`pending` ガード・JSON 要素型ガード、IT 往復/フォーカス/完全一致 Kaizen | [v0.3.md](reports/v0.3.md)             |
