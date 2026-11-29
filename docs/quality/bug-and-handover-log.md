---
type: quality-log
title: "品質記録・バグ記録票 ＆ 申し送り管理シート（Bug & Handover Log）"
description: "製品コードと支援成果物を分離したバグ記録（原因5分類 L/S/D/B/A）および後続タスクへの申し送り事項（HO-xx）を追跡する正本シート。"
status: "Approved"
updated: "2026-11-29"
tags: [quality, bug-log, handover, dre, kaizen]
related_specs:
  - docs/index.md
  - docs/guidelines/workflow.md
  - docs/guidelines/testing.md
  - docs/quality/archive/phase3-poc-log.md
  - docs/quality/archive/v0.1-log.md
  - docs/quality/reports/phase3-poc.md
  - docs/quality/archive/v0.2-log.md
  - docs/quality/reports/v0.1.md
  - docs/quality/reports/v0.2.md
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

現在進行中のマイルストーン（`v0.3`〜）で検出されたバグ記録を No. 1 より連番で記入します（※Phase 3 PoC の No. 1〜27 は [phase3-poc-log.md](archive/phase3-poc-log.md)、Milestone `v0.1` の No. 1〜62 は [v0.1-log.md](archive/v0.1-log.md)、Milestone `v0.2` の No. 1〜85 は [v0.2-log.md](archive/v0.2-log.md) へアーカイブ済み）。

| No. |     Issue / PR      | 検出フェーズ・手段               | 成果物区分 (`製品コード` / `支援成果物`) | 対象箇所                                                                                         | 原因 (`L`/`S`/`D`/`B`/`A`) | 不備の概要と是正内容（原因 `D` は設計書同期コミット併記）                                                                                                                                                                                                                                                                               |
| :-: | :-----------------: | :------------------------------- | :--------------------------------------: | :----------------------------------------------------------------------------------------------- | :------------------------: | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
|  1  |      `PR #122`      | 独立 AI レビュー (`pr-reviewer`) |               `支援成果物`               | `docs/quality/bug-and-handover-log.md` (`HO-14`)                                                 |            `D`             | `[P2]` 単一の `HO-14` に `v0.3` 計測と `v0.4` 仮想化回帰が混在し完了ゲート（`v0.3 Milestone 完了前`）と矛盾していた。`HO-14` を `v0.3` 計測に限定し `v0.4` 仮想化回帰を `HO-15`（`v0.4 Milestone 完了前`）へ分離、`docs/specs/requirements.md`（`NFR-03`）と同期修正                                                                    |
|  2  |      `PR #122`      | 独立 AI レビュー (`pr-reviewer`) |               `支援成果物`               | `docs/specs/requirements.md` (§4 機能一覧)                                                       |            `D`             | `[P3]` `v0.3` 検索ダイアログ備考が `v0.4` 導入概念である「館」を先行参照していた。`v0.3` 時点では `driveSyncRoots` ルートフォルダ単位のスコープ切替とし、`v0.4` で「館」表示へ連動する旨を `docs/specs/requirements.md` に明記                                                                                                          |
|  3  | `PR #133 @ b2ae760` | 独立 AI レビュー (`pr-reviewer`) |               `支援成果物`               | `docs/specs/changes/archive/issue-123-metadata-api-clients-and-root-toggle.md` (§3.2/§4/§5.2)    |            `D`             | `[P2]` 正本 3 箇所にあるリーダー遷移ハンドラ（`TR-02a`/`02b`/`04`）での `metadataRequestController.pause("reader")` 結線が差分仕様 MK-2 から欠落していた。差分仕様 §3.2・§4・§5.2 および `related_tests` に `BookshelfPage` / `SeriesDetailPage` 結線とテストを追記して正本と同期                                                       |
|  4  | `PR #133 @ b2ae760` | 独立 AI レビュー (`pr-reviewer`) |               `支援成果物`               | `docs/specs/providers/metadata-api.md`, `features/settings.md`, `changes/archive/issue-123-*.md` |            `D`             | `[P2]` Google Books API キー設定済み状態バッジ文言が 3 文書間で揺れていた。全 3 文書を `"設定済み（マスク保護）"` 固定文言へ統一し、保存成功時の入力欄即時クリアも明記                                                                                                                                                                  |
|  5  | `PR #133 @ b2ae760` | 独立 AI レビュー (`pr-reviewer`) |               `支援成果物`               | `docs/specs/providers/metadata-api.md` (§4.3 / §4.4)                                             |            `D`             | `[P2]` Google Books キーレス `429`/`403` の `RATE_LIMITED` (`isRetryable: false`) 変換責務と、AniList GraphQL `errors` / 不正 JSON のエラー分類基準が曖昧だった。`GoogleBooksMetadataClient` での明示変換契約および AniList `errors` / JSON パース失敗の決定論的分類基準を追記                                                          |
|  6  | `PR #133 @ b2ae760` | 独立 AI レビュー (`pr-reviewer`) |               `支援成果物`               | `docs/specs/providers/metadata-api.md`, `features/settings.md`, `changes/archive/issue-123-*.md` |            `D`             | `[P2]` Markdown テーブルセル内の未エスケープ `\|`（`0 \| 1`, `string \| null`, `1 \| 0`）により 4 箇所で列構造が破損していた。全 4 箇所を `\|` へエスケープして整形                                                                                                                                                                     |
|  7  | `PR #133 @ b2ae760` | 独立 AI レビュー (`pr-reviewer`) |               `支援成果物`               | `docs/specs/db-schema.md` (§4), `providers/metadata-api.md`, `changes/archive/issue-123-*.md`    |            `D`             | `[P2]` `ServiceProvider` の `window.__exLibrisServices.resetTestDb()` における `MockMetadataHttpClient` / `MetadataRequestController` リセット契約が未定義だった。`resetForTest()` / `reset()` 一括初期化契約を 3 文書へ追記                                                                                                            |
|  8  | `PR #133 @ b2ae760` | 独立 AI レビュー (`pr-reviewer`) |               `支援成果物`               | `docs/specs/providers/metadata-api.md` (§6 `AC-MD-02`〜`04`)                                     |            `D`             | `[P3]` `AC-MD-02`〜`04` の識別子フィールド表記が `MetadataCandidate.externalId` と揺れていた。`externalId` 表記へ統一                                                                                                                                                                                                                   |
|  9  | `PR #138 @ 0b1e18c` | 独立 AI レビュー (`pr-reviewer`) |               `製品コード`               | `src/providers/metadata/metadataRequestController.ts`                                            |            `A`             | `[P2]` 実行中リクエストが `resetForTest()` で中断された後、`catch` 内の `lastCompletedAt.set()` が非同期に再書込みし後続テストの待機状態を再汚染し得た。`resetGeneration` 世代ガードを導入して旧世代の完了記録を抑止し境界 UT を追加                                                                                                    |
| 10  | `PR #138 @ 0b1e18c` | 独立 AI レビュー (`pr-reviewer`) |               `製品コード`               | `src/providers/metadata/xmlParser.ts`                                                            |            `B`             | `[P2]` `extractXmlBlocks`/`extractXmlElements` が属性付き自己終了タグ（`<tag attr="x"/>`）を開始タグとして誤認し後続要素を飲み込む欠陥、および `ENTITY_PATTERN` の `#X` 大文字欠落を検出。`(?<!\/)>` と `#(?:x\|X)` へ修正し境界 UT を追加                                                                                              |
| 11  | `PR #141 @ a6c0344` | 独立 AI レビュー (`pr-reviewer`) |               `支援成果物`               | `test/it/settings-oauth.spec.ts` (`SCN-03` (6))                                                  |            `D`             | `[P2]` 設計正本（`screen-transitions.md` §5 `SCN-03`・`changes/archive/issue-123-*.md` §3.4）にある Drive 同期実行中（`isSyncing === true`）の書誌連携トグル `disabled` 排他保護検証が IT から欠落していた。`mockDriveSyncClient` ゲート Promise による同期中 `disabled` ＆完了後再有効化検証を追記（設計正本は既に正確なため変更不要） |
| 12  | `PR #142 @ dec8090` | 独立 AI レビュー (`pr-reviewer`) |               `支援成果物`               | `docs/specs/providers/metadata-api.md`, `features/series-detail.md`, `changes/issue-124-*.md`    |            `D`             | `[P2]` `SCR-02` の候補適用・手動編集保存・ロック切替成功後に `metadataEnrichmentScheduler.syncQueue()` を呼び出す連動トリガーが仕様から欠落していた。3 文書すべてに成功後 `syncQueue()` 呼出契約を同期追記                                                                                                                              |
| 13  | `PR #142 @ dec8090` | 独立 AI レビュー (`pr-reviewer`) |               `支援成果物`               | `docs/specs/screen-transitions.md` (§3), `docs/specs/features/bookshelf.md` (§1/§2)              |            `D`             | `[P2]` `screen-transitions.md` §3（`TR-02a`〜`TR-10`）および `bookshelf.md`（`TR-02b`/`TR-08`）に `metadataEnrichmentScheduler` の `pause("reader")`/`resume("reader")` および `TR-09` 継続仕様が未反映だった。両正本を `architecture.md`/`series-detail.md` と完全同期                                                                 |
| 14  | `PR #142 @ dec8090` | 独立 AI レビュー (`pr-reviewer`) |               `支援成果物`               | `docs/specs/providers/metadata-api.md` (§7.2), `docs/specs/db-schema.md` (§3.5)                  |            `D`             | `[P2]` `MetadataEnrichmentProgressSnapshot` の排他 4 分類優先順位（`metadataLocked` 最優先計上）および `applyAutoEnrichedMetadata` スキップ時戻り値が曖昧だった。前者に排他 4 分類不変条件を明記し、後者のスキップ時戻り値を `null` 固定へ一意化                                                                                        |
| 15  | `PR #142 @ dec8090` | 独立 AI レビュー (`pr-reviewer`) |               `支援成果物`               | `docs/specs/features/settings.md` (§1), `docs/specs/changes/issue-124-*.md` (§3.3)               |            `D`             | `[P3]` `settings.md` の NOTE・§1 見出し・ルート行小見出しが `v0.3 [1/4]` 時点表記のまま残り、差分仕様のタグ区切り表記が正本と揺れていた。両文書を `v0.3 [2/4]`・`カンマ/読点/改行区切り` へ統一                                                                                                                                         |
| 16  |      `PR #147`      | CI (`VRT, WebGL2 E2E & Build`)   |               `支援成果物`               | `test/it/settings-oauth.spec.ts` (`SCN-03` (2)/(6))                                              |            `A`             | `SettingsPage` の有効/無効および書誌連携トグル楽観更新直後に `page.reload()` を実行しており、CI 環境で IndexedDB (`driveSyncRoots`) 永続化完了前にリロードが走り得た。リロード前に `ExLibrisDB.driveSyncRoots` 永続化完了を `expect.poll` で待機するよう是正                                                                            |

---

## 3. 申し送り事項追跡一覧（Handover Items: `HO-xx`）

設計時や PR 作業中に「現在の PR スコープ外だが、後続の Sub-issue や IT、Android 実機確認で必ず検証・対応すべき事項」が発生した場合は、以下に連番で登録し、完了ゲートまでに確実に消化します（次回新規登録は `HO-17` より採番。※解決済みの `HO-01`〜`HO-02` は [phase3-poc-log.md](archive/phase3-poc-log.md)、`HO-03`〜`HO-08` は [v0.1-log.md](archive/v0.1-log.md)、`HO-09`〜`HO-13` は [v0.2-log.md](archive/v0.2-log.md) へアーカイブ済み）。

|   ID    |  起票元 Issue / PR   | 申し送り事項の内容                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | 解決先（対象 Issue / 成果物）                                 |       完了ゲート        | 状態 (`Open` / `Resolved`) |
| :-----: | :------------------: | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------ | :---------------------: | :------------------------: |
| `HO-14` | `#106 / #112 (v0.2)` | **`NFR-03` 大規模蔵書ベンチマーク計測（5,000 冊規模・50ms 以内）**: `v0.2` では自動通信ゼロ（`SCN-05`）および N+1 回避（UT）のみを担保しているため、`v0.3` の五十音ソート・インクリメンタル複合検索・コレクション絞り込み実装時に 5,000 冊規模の合成 IndexedDB 蔵書に対する応答時間がネットワーク通信ゼロかつ 50ms 以内（目標 10ms 台）であることをベンチマーク計測・記録する                                                                                                                                                                                                    | `v0.3` 複合検索親 Issue（`#125` UT / IT ベンチマーク）        | `v0.3 Milestone 完了前` |           `Open`           |
| `HO-15` |      `PR #122`       | **`NFR-03` 高速図書館 UX・大規模本棚仮想化での 5,000 冊規模回帰ベンチマーク**: `v0.3` の `HO-14` 計測に続き、`v0.4` で導入する個人用「高速図書館」本棚 UX（第 0 層書庫エントランス・90°回転集密書架・階層ダイブ・棚板上下スクロール＆仮想化）において、5,000 冊規模の合成 IndexedDB 蔵書に対する書架切替・棚板表示・検索ワープがネットワーク通信ゼロかつ 50ms 以内（目標 10ms 台）を維持することを回帰ベンチマーク計測・記録する                                                                                                                                                 | `v0.4` 棚板仮想化・検索ワープ親 Issue（UT / IT ベンチマーク） | `v0.4 Milestone 完了前` |           `Open`           |
| `HO-16` |    `#123 / #124`     | **Android 実機 `CapacitorHttp.request()` 3 API CORS 回避疎通・OFF ルート抑止・API キーマスク・`SCR-02` 書誌 UI 検証**: `CapacitorHttp.enabled: false` を維持したまま Android 実機 WebView 上で NDL サーチ / AniList / Google Books の 3 API が CORS エラーなく疎通し（Drive Range ストリーミング性能も非劣化）、`SCR-04` で書誌連携 OFF にしたルート所属シリーズの自動照会が抑止され、Google Books 任意 API キー設定時の診断ログに平文キーが露出せず（`[REDACTED]`）、`SCR-02` の候補再検索・適用・手動編集・ロック・ハードウェア戻る優先度 1/2 が正常動作することを実機検証する | 親 Issue `#124` 完了前 Android 実機検証（区分 A）             | `親 Issue #124 完了前`  |           `Open`           |

---

## 4. ミニリリース Milestone 品質振り返りサマリー（定期追記）

各節目（Phase 3 PoC 完了時、および Phase 4 以降の各ミニリリース Milestone Step 3）に、バグ記録を集計して傾向分析とプロセス改善（Kaizen）アクションを記録します（詳細レポートは `docs/quality/reports/` 配下に格納）。

| フェーズ / Milestone                          | 対象 Issue / PR                                                                                                                                                     |                 製品規模 (`src/`)                 |  検出欠陥 (製品 / 支援)   |  製品欠陥密度  |    完了時 DRE     | 最多原因・主要 Kaizen 施策                                                                                                                                                                                                           | 詳細レポート                           |
| :-------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------ | :-----------------------------------------------: | :-----------------------: | :------------: | :---------------: | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :------------------------------------- |
| **Phase 3: Walking Skeleton (PoC)**           | `#1`, `#3`〜`#6`, `#11`, `#12`〜`#14` (`PR #2`, `#7`〜`#10`, `#15`〜`#18`)                                                                                          |            4.13 KLOC（テスト比 2.24x）            | 27 件 (製品 13 / 支援 14) | 3.14 件 / KLOC | 100%（流出 0 件） | 最多 `D` (48.1%) ＋ `B`/`S` (37.0%)。`*.worker.ts` 分岐禁止、React 19 親子 `useEffect`/`popstate` 分離、squash SHA＋`D`/`B` 分類基準明確化、`SCN-xx` 対応表への `pr-reviewer` 参照同期                                               | [phase3-poc.md](reports/phase3-poc.md) |
| **`v0.1`: 完成版コアリーダーエンジン**        | `#27`, `#19`〜`#22`, `#53`, `#55`, `#66`, `#67`〜`#69` (`PR #28`〜`#30`, `#34`〜`#37`, `#41`〜`#44`, `#49`〜`#52`, `#54`, `#56`〜`#57`, `#62`〜`#65`, `#70`〜`#73`) |            9.37 KLOC（テスト比 2.79x）            | 62 件 (製品 6 / 支援 56)  | 0.64 件 / KLOC | 100%（流出 0 件） | 最多 `D` (74.2%、うち 24 件 Step 2 事前封じ込め)。`release.yml` CI 成功＆SemVer ガード（`set -euo pipefail`）＋`vX.Y.md` 正規表現是正、`testing.md` 例外規定・Worker 異常遮断・自己修復・環境限定フック・明示 IT viewport Kaizen     | [v0.1.md](reports/v0.1.md)             |
| **`v0.2`: Google Drive 連携 ＆ 最小仮想本棚** | `#23`〜`#26`, `#106`, `#109`〜`#113` (`PR #74`, `#79`〜`#83`, `#88`〜`#92`, `#97`〜`#101`, `#105`, `#107`〜`#108`, `#114`〜`#120`, 本 PR)                           | 23.35 KLOC（Java 込 24.13 KLOC / テスト比 2.40x） | 85 件 (製品 32 / 支援 53) | 1.37 件 / KLOC | 100%（流出 0 件） | 最多 `D` (63.5%) ＋ `A`/`S` (25.9%)。`HO-11` (`releaseCall`) 解消、Android `ACCESS_NETWORK_STATE` ＆ `visibilitychange` 復帰、一時障害分離・`dispose()` Reject・`useLayoutEffect` FocusTrap・`R1-05` Step 4 squash SHA 正規化 Kaizen | [v0.2.md](reports/v0.2.md)             |
