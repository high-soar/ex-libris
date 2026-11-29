---
type: spec-delta
title: "Issue #124 差分仕様: 書誌自動名寄せ・候補再検索・手動編集 ＆ フィールドロック UI（SCR-02）"
description: "独立バックグラウンド書誌補完スケジューラ（MetadataEnrichmentSchedulerCore）・厳格タイトル照合/3 API 優先マージ（metadataMatcher）・SeriesRecord metadataStatus/sourceTitleKeys 後方互換拡張・SCR-02 書誌表示/候補再検索モーダル/手動編集モーダル（優先度 1/2 戻る＆useModalFocusTrap）・SCR-04 進捗/該当なし再照会・SCN-07 IT 計画を定義する差分仕様"
status: "Completed (Archived)"
updated: "2026-11-29"
issue: "#124"
tags:
  [
    delta,
    v0.3,
    metadata,
    enrichment,
    matching,
    series-detail,
    scr-02,
    scr-04,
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
  - docs/specs/features/settings.md
  - docs/specs/providers/metadata-api.md
  - docs/specs/providers/filename-parser.md
  - docs/guidelines/workflow.md
  - docs/guidelines/testing.md
  - docs/quality/bug-and-handover-log.md
related_tests:
  - src/providers/metadata/metadataMatcher.test.ts
  - src/providers/metadata/MetadataEnrichmentSchedulerCore.test.ts
  - src/shared/sync/metadataEnrichmentStateStore.test.ts
  - src/storage/repositories/seriesRepository.test.ts
  - src/app/ServiceProvider.test.tsx
  - src/app/serviceContext.test.ts
  - src/App.test.tsx
  - src/features/bookshelf/BookshelfPage.test.tsx
  - src/features/series-detail/MetadataSearchModal.test.tsx
  - src/features/series-detail/SeriesDetailHeader.test.tsx
  - src/features/series-detail/SeriesDetailPage.test.tsx
  - src/features/series-detail/SeriesMetadataEditModal.test.tsx
  - src/features/series-detail/SeriesSummaryCard.test.tsx
  - src/features/series-detail/metadataDisplay.test.ts
  - src/features/settings/MetadataProviderSection.test.tsx
  - src/features/settings/SettingsPage.test.tsx
  - test/vrt/vrt.spec.ts
  - test/it/metadata-enrichment.spec.ts
---

# Issue #124 差分仕様: 書誌自動名寄せ・候補再検索・手動編集 ＆ フィールドロック UI（SCR-02）

## 1. 背景・目的（Why）

- `[v0.3][1/4]`（`#123`）で構築した公開書誌 API 3 種クライアント（**NDL サーチ / AniList / Google Books**）およびルートフォルダ別「書誌連携: ON/OFF」設定を活用し、書誌連携 ON ルート所属シリーズに対して **バックグラウンド自動名寄せ・書誌補完** を実行できるようにする。
- あわせて、自動推定が未一致または誤マッチだった場合でも、ユーザーが **`SCR-02`（シリーズ詳細画面）** から書誌メタデータの確認・任意キーワードでの 3 API 候補再検索＆適用・手動編集・自動上書き防止ロック（`metadataLocked`）を行える一貫した UX を実現する。

### 1.1 Step 1 合意事項（`/grill-me` 確定内容：`Q1`〜`Q8`）

1. **自動書誌補完の実行方式・状態管理・LWW 非汚染（Q1）**:
   - `DriveSyncEngine.sync()` をブロックしない独立バックグラウンドスケジューラ（`MetadataEnrichmentSchedulerCore`）として、アプリ起動時・Drive 同期完了時・ルート設定/書誌連携 ON 切替時・オンライン/フォアグラウンド復帰時に非ブロッキング実行する（`SCR-03` 閲覧中および Drive 同期中は一時停止）。
   - `SeriesRecord` に `metadataStatus: "pending" | "resolved" | "not_found"` を保持して該当 0 件作品の無限再照会を防止し、通信断・`429`・`5xx` 等の一過性エラー時は `pending` 維持＋指数バックオフとする。バックグラウンド自動補完では `series.updatedAt` を一切更新しない（LWW 非汚染）。
2. **ルートフォルダ別 `metadataFetchEnabled` 判定と手動再検索（Q2）**:
   - 有効表示巻（`enabled === 1 && isTrashed === 0`）のうち 1 冊でも `metadataFetchEnabled === 1` ルートに属するシリーズを自動補完対象とし、全有効巻が OFF ルート所属のシリーズは `pending` を維持したまま自動照会をスキップする（後日 ON へ切り替えた際に自動対象化）。
   - `SCR-02` からのユーザー明示「書誌を再検索」は OFF ルート所属シリーズでも利用可能とする。
3. **自動名寄せの一致判定・3 API 優先マージ・部分失敗時の扱い（Q3）**:
   - 各 API 候補に対し、正規化タイトル完全一致（または副題除去後一致＋著者一致）のみを自動採用して同名異作・無関係書籍の誤混入を防ぐ。
   - 優先順位（読み仮名・著者・出版社・レーベル＝NDL 優先、タグ・連載状況・既刊巻数＝AniList、あらすじ＝Google Books）で非空値を統合する。一部 API 失敗（キーレス Google Books 共有枠 `429` 等）でも他 API で一致があれば `resolved` 保存し、一過性障害により未解決の場合のみ `pending` を維持する。
4. **自動補完時の `series.title` 保護と Drive 同期シリーズ分裂防止（Q4）**:
   - 自動補完では `series.title` を書き換えずファイル名由来タイトルを維持する（`SCR-02` の候補手動適用・手動編集時のみ変更）。
   - `SeriesRecord` に名寄せ用エイリアスキー配列 `sourceTitleKeys: string[]` を保持し、`SCR-02` でタイトルを変更した後も新刊の Drive 同期が同一シリーズへ合流するようにする。
5. **書誌ロックの粒度と連動ルール（Q5）**:
   - [db-schema.md §3.5](../../db-schema.md#35-series作品シリーズ--v02) 通りシリーズ一括の `metadataLocked: boolean` に統一する。手動編集保存時・候補手動適用時に自動で `metadataLocked = true`（手動でのロック解除トグルも提供）とし、ロック中はバックグラウンド自動補完・Drive 同期の名寄せ上書きを抑止しつつ、`SCR-02` での明示的な候補再適用・手動編集は許可する。ユーザー明示操作時のみ `series.updatedAt` を更新する。
6. **`SCR-02` 候補再検索モーダルの表示と適用挙動（Q6）**:
   - タイトル（＋任意で著者）で 3 API を並列検索し、正規化タイトルキーで束ねた「統合候補カード（取得元バッジ `NDL` / `AniList` / `Google Books` 付き）」を一覧表示する。
   - 選択適用時は旧誤マッチの残骸を残さないよう当該統合候補で一括置換（読み未取得時は初期読み生成、`metadataLocked = true`・`updatedAt` 更新）し、一部 API 失敗時は取得できた候補を表示しつつ控えめな部分警告を表示する。
7. **`SCR-02` 書誌レイアウトと 2 モーダル分離構成（Q7）**:
   - `SeriesSummaryCard` 内に書誌情報（読み仮名・出版社/レーベル・連載状況/既刊巻数・タグ・開閉式あらすじ・取得元/ロックバッジ）と「書誌を再検索」「手動で編集」（＋ロック切替）導線を統合し、再検索モーダル（`MetadataSearchModal`）と手動編集モーダル（`SeriesMetadataEditModal`）を独立コンポーネントに分離する（代表表紙巻変更はスコープ外、`useModalFocusTrap`・背面 `inert`・保存中優先度 1 ブロック・モーダル閉鎖優先度 2 を適用）。
8. **進捗・一括再照会導線、テスト分離、および `HO-16` 実機検証（Q8）**:
   - バックグラウンド自動補完の進捗および「該当なし作品を再照会」ボタンを `SCR-04` の `MetadataProviderSection` に統合する（`SCR-01` ツールバーは非表示維持、`SCR-01`/`SCR-02` の表示データは完了イベントで即時反映）。
   - Playwright WebDriver 環境の既定は `test-harness` 一時停止で既存 `SCN-01`〜`SCN-06` への非干渉を維持し、Android 実機検証は **区分 A（`HO-16` 統合：`#124` 完了前に `app-debug.apk` で一括実施）** とする。

### 1.2 対象外スコープ

- 五十音ソート・10ms 複合検索・ヘッダー検索ダイアログ（→ `#125` `[v0.3][3/4]`）
- カスタム / スマートコレクション（→ `#126` `[v0.3][4/4]`）
- 作品別画質/綴じ方向プリセット・表紙半裁クロップ・表紙ページ番号変更・代表表紙巻の手動変更（→ `v0.5`）
- 楽天ブックス API 追加連携（→ `v1.1+`）

---

## 2. 新規作成・変更対象の App 全体正本一覧

|   種別   | 正本ファイル                                                        | 変更概要                                                                                                                                                                         |
| :------: | :------------------------------------------------------------------ | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **更新** | [metadata-api.md](../../providers/metadata-api.md)                  | §1 モジュール追加、§6 厳格タイトル照合＆3 API 優先マージ・統合候補グルーピング契約（`metadataMatcher`）、§7 `MetadataEnrichmentSchedulerCore` 仕様、および `AC-MD-11`〜`15` 追加 |
| **更新** | [db-schema.md](../../db-schema.md)                                  | §3.5 `series` に `metadataStatus` / `sourceTitleKeys`（`version(4)` 後方互換）および `SeriesRepository` 書誌更新/ロック/再照会メソッド契約を追記、§4 `resetTestDb()` 拡張        |
| **更新** | [series-detail.md](../../features/series-detail.md)                 | `SeriesSummaryCard` 書誌表示＆操作導線拡張、`MetadataSearchModal`・`SeriesMetadataEditModal` 新設、`onRegisterModalBack` 優先度 1/2 制御、`AC-SD-08`〜`12` 追加                  |
| **更新** | [settings.md](../../features/settings.md)                           | `MetadataProviderSection` へ書誌自動補完進捗＆「該当なし作品を再照会」ボタン統合、ルート変更時の `metadataEnrichmentScheduler.syncQueue()` 連動、`AC-ST-11` 追加                 |
| **更新** | [bookshelf.md](../../features/bookshelf.md)                         | `metadataEnrichmentScheduler.pause("reader")` 同期停止・`subscribeSeriesUpdated` インプレース反映・双方向 `related_specs` を追記                                                 |
| **更新** | [screen-transitions.md](../../screen-transitions.md)                | §4 戻る優先度 1（「書誌保存」）・優先度 2（`SCR-02` 書誌 2 モーダル＋`AppShell` 連携）、§5 `SCN-07`（`test/it/metadata-enrichment.spec.ts`）トレーサビリティ追加                 |
| **更新** | [architecture.md](../../architecture.md)                            | §1.1 Layer 1/3/4 および §5 プリエンプションに `metadataMatcher`・`MetadataEnrichmentSchedulerCore`・`metadataEnrichmentStateStore`・`SCR-02` モーダル群を追記                    |
| **更新** | [bug-and-handover-log.md](../../../quality/bug-and-handover-log.md) | `R1-05` に従い No. 11（`PR #141 @ a6c0344`）を正規化し、`HO-16` の実機検証観点へ `#124` `SCR-02` 書誌再検索・手動編集・ロック・戻る優先度 1/2 を統合明記                         |

---

## 3. 追加・変更する仕様の差分詳細

### 3.1 書誌照合・3 API 統合マージ・`SeriesRepository` 拡張・バックグラウンドスケジューラ（MK-1）

1. **`src/providers/metadata/metadataMatcher.ts`（Layer 1 純粋関数）**:
   - `stripSubtitle(title)`・`matchesAutoEnrichmentCandidate(seriesTitle, seriesAuthors, candidate)` による厳格タイトル照合（正規化タイトル完全一致、または副題除去後一致＋著者 1 名以上一致）およびプロバイダ内最良候補選出（`selectBestAutoCandidate`）。
   - `mergeAutoEnrichmentPatch(series, bestByProvider)`: `series.title` は一切変更せず、NDL 優先（`titleReading`, `authors`, `publisher`, `label`）→ AniList（`tags`, `publicationStatus`, `knownTotalVolumes`）→ Google Books（`synopsis`, 補完 `authors`/`publisher`）で非空フィールドを統合し、`externalIds` をマージする。
   - `searchMergedMetadataCandidates({ query, ndlClient, anilistClient, googleBooksClient, signal })`: 3 API を `Promise.allSettled` で並列実行し、正規化タイトルキーで `MergedMetadataCandidate[]` に集約する（取得元バッジ用 `sources`・`externalIds` 保持、一部プロバイダ失敗時は `providerErrors` 配列で返却、`ABORTED` は即時再送出）。
2. **`src/storage/types.ts` ＆ `src/storage/repositories/seriesRepository.ts`（Layer 3）**:
   - `SeriesMetadataStatus = "pending" | "resolved" | "not_found"` を定義し、`SeriesRecord` に `metadataStatus: SeriesMetadataStatus` と `sourceTitleKeys: string[]` を追加する（Dexie `version(4)` 非インデックス拡張。既存レコード読み取り時に欠落時は `metadataStatus = (Object.keys(externalIds).length > 0 || metadataLocked ? "resolved" : "pending")`・`sourceTitleKeys = [normalizeSeriesTitleKey(title)]` へ後方互換補完）。
   - `findOrCreateByParsedTitle`: `normalizeSeriesTitleKey(record.title) === targetKey || record.sourceTitleKeys.includes(targetKey)` で既存シリーズを照合し、新規作成時は `metadataStatus: "pending"`, `sourceTitleKeys: [targetKey]` を設定する。
   - 新規メソッド（すべて内部 FIFO キュー直列化）：
     - `applyAutoEnrichedMetadata(seriesId, patch)`: `!existing.metadataLocked` のアクティブ行のみ更新（`metadataStatus: "resolved" | "not_found"`、**`updatedAt` 非変更**）。
     - `applyMetadataCandidate(seriesId, candidate)`: ユーザー明示適用。対象フィールドを一括置換し、`titleReading` 未取得時は `generateInitialTitleReading(title)`、`sourceTitleKeys` に旧/新キーを重複排除保持、`metadataLocked: true`, `metadataStatus: "resolved"`, **`updatedAt = now`** を設定する。
     - `updateManualMetadata(seriesId, input)`: ユーザー明示編集。`title` 非空検証、`titleReading` のひらがな正規化（空時自動生成）、`authors`/`tags` トリム＆重複排除、`knownTotalVolumes` 正整数検証、`sourceTitleKeys` 維持＋新キー追記、`metadataLocked: input.metadataLocked`, `metadataStatus: "resolved"`, **`updatedAt = now`** を設定する。
     - `setMetadataLocked(seriesId, locked)`: ロック状態のみ切替、**`updatedAt = now`** 更新。
     - `resetNotFoundMetadataToPending(eligibleSeriesIds)`: 対象 `not_found`（かつ未ロック）行を `"pending"` へ戻す（**`updatedAt` 非変更**）。
3. **`src/providers/metadata/MetadataEnrichmentSchedulerCore.ts` ＆ `src/shared/sync/metadataEnrichmentStateStore.ts`**:
   - `CoverExtractionSchedulerCore` と対称な直列ループ・`schedulerEpoch` 世代ガード・一時停止理由集合（`"reader" | "drive-sync" | "test-harness"`）・一過性障害バックオフ（`1s → 2s → 4s`、最大 3 回で一時停止し `online`/`visibilitychange`/`syncQueue()` で再開）・`subscribeProgress` / `subscribeSeriesUpdated` / `retryNotFoundMetadata()` / `resetForTest()` / `dispose()` を実装する。
   - キーレス Google Books の `RATE_LIMITED`（`isRetryable === false`）は「未解決一過性障害」に含めず、他 API 結果だけで `resolved` または `not_found` へ収束させる。

### 3.2 `ServiceProvider`・`AppShell`・`SCR-01`・`SCR-04` 結線 ＆ 進捗 UI（MK-2）

1. **`ServiceProvider.tsx` / `serviceContext.ts` / `types.ts`**:
   - `metadataEnrichmentScheduler` を DI 配線し、`useMetadataEnrichmentStateStore` 購読、Drive 同期中 `pause("drive-sync")` / 完了後 `resume("drive-sync") + syncQueue()`、`window` `online` / `document` `visibilitychange(visible)` 自動再開、WebDriver 既定 `pause("test-harness")`・`setTestMetadataEnrichmentAutoRun`・`resetTestDb()` 初期化（`resetForTest()` + `resetMetadataEnrichmentState()`）を接続する。
2. **`App.tsx`（`AppShell`）**:
   - `useLayoutEffect` で `SCR-03` 遷移時に `metadataEnrichmentScheduler.pause("reader")`、非リーダー復帰時に `resume("reader")` を同期呼び出しする。
   - `seriesDetailModalBackRef`（`onRegisterModalBack`）を追加し、`SCR-02` のモーダル表示中はハードウェア戻る優先度 2 でモーダルのみを閉じるよう結線する。
3. **`BookshelfPage.tsx`**:
   - `SCR-03` 遷移ハンドラ（`TR-02a` / `TR-02b`）で `metadataEnrichmentScheduler.pause("reader")` を同期呼び出しし、`subscribeSeriesUpdated` 購読により自動補完完了時の著者・タイトル読み変更をインプレース反映する。
4. **`MetadataProviderSection.tsx` ＆ `SettingsPage.tsx`（`SCR-04`）**:
   - `MetadataProviderSection` に書誌自動補完の進捗サマリ（状態バッジ・件数内訳・**「該当なし作品を再照会」ボタン** `data-testid="settings-retry-not-found-metadata-button"`）を追加し、`SettingsPageInitialSnapshot` へ `metadataEnrichmentState` を追加する。
   - `SettingsPage` でルート追加・有効/無効・書誌連携 ON/OFF・登録解除の成功時に `void metadataEnrichmentScheduler.syncQueue()` を呼び出す。

### 3.3 `SCR-02` 書誌表示・候補再検索モーダル・手動編集モーダル UI ＆ VRT（MK-3）

1. **`SeriesSummaryCard.tsx` 拡張**:
   - 読み仮名（`titleReading`）・出版社/レーベル・連載状況バッジ（`連載中` / `完結`）・既刊巻数（`既刊 N 巻`）・ジャンルタグチップ・折りたたみ式あらすじ（120 文字超で「続きを読む / 閉じる」）・取得元ソースバッジ（`NDL` / `AniList` / `Google Books`）・書誌ロックバッジ（`書誌ロック中`）を表示する。
   - 操作ボタン群：「書誌を再検索」（`data-testid="series-open-metadata-search-button"`）・「手動で編集」（`data-testid="series-open-metadata-edit-button"`）・ロック切替トグル（`data-testid="series-toggle-metadata-lock-button"`, `aria-pressed={metadataLocked}`）を配置する。
2. **`MetadataSearchModal.tsx` 新設（1 対 1 `.stories.tsx` / `.test.tsx`）**:
   - `useModalFocusTrap`（`useLayoutEffect`＋`fallbackFocusRef`）・`role="dialog"`・`aria-modal="true"`・保存/検索中制御・統合候補カード一覧（取得元バッジ・メタデータプレビュー・「この候補を適用」ボタン）・一部プロバイダ失敗警告・0 件表示を提供する。
3. **`SeriesMetadataEditModal.tsx` 新設（1 対 1 `.stories.tsx` / `.test.tsx`）**:
   - タイトル（必須）・読み仮名（ひらがな自動正規化）・著者（カンマ/読点/改行区切り）・出版社・レーベル・連載状況セレクト・既刊巻数（正整数または空）・タグ（カンマ/読点/改行区切り）・あらすじ（textarea）・`metadataLocked` チェックボックス・バリデーションエラー・保存中 `disabled`・失敗時 `role="alert"` を提供する。
4. **`SeriesDetailPage.tsx` 統合**:
   - 背面コンテンツラッパーへの `inert={isAnyModalOpen}`、保存中 `setBackBlocked(true)`（優先度 1）、モーダル表示中 `onRegisterModalBack` / `Escape` 閉鎖（優先度 2）、`metadataEnrichmentScheduler.subscribeSeriesUpdated` インプレース反映、候補適用・手動編集保存・ロック切替成功時の `void metadataEnrichmentScheduler.syncQueue()` 呼び出し、`TR-04` 時の `metadataEnrichmentScheduler.pause("reader")` 同期呼び出し、および `SeriesDetailPageInitialSnapshot` 拡張による 1280px/375px VRT 決定論化を実装する。

### 3.4 Playwright IT `SCN-07` 新設・全シナリオ回帰・実機検証（`HO-16`）・差分仕様アーカイブ（Step 4 IT）

- `test/it/metadata-enrichment.spec.ts`（`SCN-07`）を新設し、以下を実ブラウザ IndexedDB＋`MockMetadataHttpClient` 上で検証する：
  1. 書誌連携 ON ルート所属シリーズへのバックグラウンド自動名寄せ（3 API 統合補完・`updatedAt` 非汚染）、OFF ルート所属シリーズの自動スキップと後日 ON 切替による自動補完、該当 0 件時の `not_found` 遷移＆`SCR-04`「該当なし作品を再照会」ボタンによる再照会。
  2. `SCR-02` での書誌情報表示（読み・出版社/レーベル・タグ・折りたたみあらすじ・ソースバッジ）、候補再検索モーダルからの 3 API 並列検索・部分エラー警告・候補適用（一括置換・`metadataLocked = true`・`updatedAt` 更新・リロード永続化）。
  3. `SCR-02` 手動編集モーダルでのタイトル/読み/著者/タグ/あらすじ編集と自動ロック、ロック解除トグル、タイトル変更後の Drive 増分同期で新刊が同一シリーズへ合流すること（`sourceTitleKeys` 分裂防止）。
  4. モーダル表示中の `Escape`/バックドロップ/ハードウェア戻る優先度 2 閉鎖・保存中優先度 1 ブロック、および `SCR-03` 遷移時の自動書誌補完プリエンプション（`pause("reader")` → 復帰後再開）。
- 既存 `SCN-01`〜`SCN-06` 全件回帰 100% PASS を確認の上、Gate 1〜6 通過直後に **`HO-16`（区分 A）Android 実機検証**（`build-android.yml` `debug` → Drive `app-debug.apk` 配置＋試験項目表提示）を実施し、実機 OK・人間マージにより本差分仕様を `docs/specs/changes/archive/` へアーカイブ完了して `#124` をクローズする。

---

## 4. テスト計画（4層 TDD・100% カバレッジ・VRT・IT）

| レイヤー / 区分              | 対象モジュール・検証観点                                                                                                                                                                                                                                                                                                 |
| :--------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Layer 1 Provider UT**      | `metadataMatcher.test.ts`（完全一致・副題除去＋著者一致・誤マッチ棄却・3 API 優先マージ・`title` 非変更・統合候補グルーピング・部分失敗・`ABORTED` 再送出）、`MetadataEnrichmentSchedulerCore.test.ts`（ON/OFF ルート判定・`not_found` 収束・キーレス 429 非汚染・一過性バックオフ・プリエンプション・`resetForTest()`） |
| **Layer 3 Storage UT**       | `seriesRepository.test.ts`（レガシーレコード後方互換補完・`sourceTitleKeys` 名寄せ非分裂・`applyAutoEnrichedMetadata` `updatedAt` 非汚染＆ロック保護・`applyMetadataCandidate` 一括置換＆自動ロック・`updateManualMetadata` ひらがな正規化・`setMetadataLocked`・`resetNotFoundMetadataToPending`）                      |
| **Layer 4 Store / DI UT**    | `metadataEnrichmentStateStore.test.ts`、`ServiceProvider.test.tsx`（`resetTestDb`・Drive 同期/online/visibility 連動・`setTestMetadataEnrichmentAutoRun`）、`App.test.tsx`（`pause("reader")`・`SCR-02` モーダル優先度 2 戻る）、`BookshelfPage.test.tsx`（`pause("reader")`・`subscribeSeriesUpdated`）                 |
| **Layer 4 UI / VRT**         | `SeriesSummaryCard.test.tsx`、`MetadataSearchModal.test.tsx`、`SeriesMetadataEditModal.test.tsx`、`SeriesDetailPage.test.tsx`、`MetadataProviderSection.test.tsx`、`SettingsPage.test.tsx`（全件 1 対 1 `.stories.tsx` / 親子 `vi.spyOn` 完全分離 / C0・C1・Functions・Lines 100% / 1280px・375px VRT PASS）             |
| **Playwright IT (`SCN-07`)** | `test/it/metadata-enrichment.spec.ts` 新設 ＋ 既存 `SCN-01`〜`SCN-06` 全件回帰 100% PASS                                                                                                                                                                                                                                 |

---

## 5. 申し送り事項（`HO-xx`）・Android 実機検証計画・Sub-issue 分割

### 5.1 Android 実機検証の実施判断（区分 A：`HO-16` 統合・親 Issue `#124` 完了前に実施）

- [workflow.md §2.2](../../../guidelines/workflow.md#22-android-実機検証の実施判断基準と試験項目表フォーマット) の基準および `#123` から引き継いだ **`HO-16`（完了ゲート: `親 Issue #124 完了前`）** に基づき、**区分 A（親 Issue `#124` 完了前に実機検証を実施）** とする。
- Step 4 最終 IT PR（`Closes #124`）が Gate 1〜6 を通過した直後に `build-android.yml`（`debug`）を起動・展開して Google Drive `app-debug.apk` へ自動配置し、以下の実機観点を一括検証する：
  1. **3 API CORS 回避実通信（`HO-16`）**: Android 実機 WebView 上で `CapacitorHttp.enabled: false` のまま、NDL サーチ・AniList・Google Books の 3 API が CORS エラーなく疎通し、Google Drive Range ストリーミング性能も劣化しないこと。
  2. **書誌連携 ON/OFF ＆ API キーマスク（`HO-16`）**: `SCR-04` で書誌連携 OFF にしたルート所属シリーズが自動照会からスキップされること、および Google Books 任意 API キー保存後の診断ログコピーで平文キーが `[REDACTED]` マスクされること。
  3. **`SCR-02` 書誌候補再検索・手動編集・ロック・ハードウェア戻る**: 実機上で候補再検索→適用・手動編集→ロック保護・モーダル表示中の Android ハードウェア戻る優先度 2 閉鎖および保存中優先度 1 ブロックが正常動作すること。

### 5.2 実装 Sub-issue 分割計画（Step 2 マージ後に起票）

1. **MK-1**: `metadataMatcher`（厳格タイトル照合・3 API 優先マージ・統合候補グルーピング）＋ `SeriesRecord` / `SeriesRepository` 書誌更新・`sourceTitleKeys`・ロック拡張 ＋ `MetadataEnrichmentSchedulerCore` ＆ `metadataEnrichmentStateStore`（Layer 1/3 TDD・100% カバレッジ）
2. **MK-2**: `ServiceProvider` / `serviceContext` / `AppShell`（`SCR-02` 優先度 2 戻る・`pause("reader")`）/ `BookshelfPage` 結線 ＋ `SCR-04` `MetadataProviderSection` 書誌進捗＆「該当なし作品を再照会」UI 拡張・1280px/375px VRT
3. **MK-3**: `SCR-02` `SeriesSummaryCard` 書誌表示拡張 ＋ `MetadataSearchModal`・`SeriesMetadataEditModal` 新設 ＋ `SeriesDetailPage` 統合（`useModalFocusTrap`・背面 `inert`・優先度 1/2 制御）・1280px/375px VRT
4. **Step 4 IT**: Playwright `SCN-07`（`test/it/metadata-enrichment.spec.ts`）新設・全シナリオ回帰 PASS・`HO-16` Android 実機検証（区分 A）・差分仕様アーカイブ移動（`Closes #124`）
