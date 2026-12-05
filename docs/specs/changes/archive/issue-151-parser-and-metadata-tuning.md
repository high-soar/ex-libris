---
type: spec-delta
title: "Issue #151 差分仕様: ファイル名パーサー精度強化（一般コミック・成人向け統合）＆ 既存巻再解析・書誌 API チューニング"
description: "自炊ファイル名パーサーの _ 正規化・一般/成人向けノイズ＆版付記拡張・巻副題分離/親フォルダ前方一致名寄せ、DriveSyncEngine の forceFullScan 時既存巻＆未編集シリーズ再解析、および書誌 API の副題除去フォールバック・NDL レート/タイムアウト/429 バックオフ緩和を定義する差分仕様"
status: "Completed (Archived)"
updated: "2026-12-05"
issue: "#151"
tags:
  [
    delta,
    v0.5,
    filename-parser,
    adult-comics,
    drive-sync,
    metadata,
    ndl,
    rate-limit,
    subtitle-fallback,
  ]
related_specs:
  - docs/index.md
  - docs/specs/requirements.md
  - docs/specs/db-schema.md
  - docs/specs/providers/filename-parser.md
  - docs/specs/providers/google-drive.md
  - docs/specs/providers/metadata-api.md
  - docs/guidelines/workflow.md
  - docs/guidelines/testing.md
  - docs/quality/bug-and-handover-log.md
related_tests:
  - src/providers/filename/textNormalization.test.ts
  - src/providers/filename/mangaFilenameParser.test.ts
  - src/storage/repositories/seriesRepository.test.ts
  - src/providers/gdrive/driveSyncEngine.test.ts
  - src/providers/metadata/metadataRequestController.test.ts
  - src/providers/metadata/ndlMetadataClient.test.ts
  - src/providers/metadata/metadataMatcher.test.ts
  - src/providers/metadata/MetadataEnrichmentSchedulerCore.test.ts
  - test/it/drive-sync.spec.ts
  - test/it/metadata-enrichment.spec.ts
---

# Issue #151 差分仕様: ファイル名パーサー精度強化（一般コミック・成人向け統合）＆ 既存巻再解析・書誌 API チューニング

## 1. 背景・目的（Why）

- `v0.3` 親 Issue `#124`（`HO-16`）の Android 実機検証（実 Google Drive 蔵書＋実 NDL / AniList / Google Books API 通信）の診断ログ解析により、以下の精度・安定性の改善余地が確認された：
  1. `(完)` / `（完）`・先頭/区切りアンダースコア `_`・各巻副題（`+ 「...」` 等）によるシリーズ名寄せ分裂。
  2. 英語/カナ併記タイトル（`キングダム -KINGDOM-` 等）に対する書誌照会 0 件、および NDL サーチ連続アクセス時の `429 RATE_LIMITED` / `10s TIMEOUT` 多発。
- あわせて、成人向け書籍（`同人CG集`・`成人コミック`・`同人誌` 計 1,848 件の実データ調査）を取り込むにあたり、`(同人CG集)`・`(C100)` 等の先頭タグや `[無修正]`・`【DLsite限定特典付き】`・`(オリジナル)` 等の末尾タグがタイトルへ混入する事象が確認されたため、パーサー強化を本 Issue へ統合して一括対応する。

### 1.1 Step 1 合意事項（`/grill-me` 確定内容）

1. **成人向け書籍対応のスコープ分割**:
   - パーサー強化は `#151`（`[v0.5][1/4]`）に統合する。
   - シークレット館（成人向け館の隔離表示・表示切替）は新親 Issue `#227`（`[v0.5][4/4]`）として分離する。
   - タグ体系刷新（AniList 英語タグ整理・フォルダ/ファイル名由来タグ設計）は独立バックログ親 Issue `#228` として分離する。
2. **`[サークル (著者)]` 形式の扱い**:
   - 現行仕様通り `"サークル (著者)"` を 1 つの著者文字列として `authors` 配列に保持する。
3. **末尾 `(原作名)`・`(オリジナル)` および成人向けタグの扱い**:
   - `(オリジナル)`・`(同人CG集)`・`(C100)` 等のイベント表記（`/^c\d{2,3}$/i`）・`[無修正]`・`(修正版)`・`(更新版)`・`【DLsite限定特典付き】` / `【電子版特典付き】` / `【FANZA限定】` 等の特典/ストア限定タグはノイズ除去対象とする。
   - `(フルカラー)`・`【デジタル特装版】` は版付記（`EDITION_NOTES`）へ追加する。
   - 末尾の任意 `(原作名)`（例: `(進撃の巨人)`）は一般コミックの誤除去防止と原作名検索性維持のためタイトルに保持する。
4. **`_` 正規化と各巻副題によるシリーズ分裂軽減**:
   - Step 1 で `_` を半角スペースへ統一し、先頭 `_`・単語区切り `_`・末尾 `_` を一括解決する（`normalizeSeriesTitleKey` 側でも `_` を空白扱いとし、`_` のみファイル名は `"無題"` フォールバックで非空不変条件を維持）。
   - 巻副題は **明示パターン（`+ 「...」` / `＋ 「...」` / `+ 『...』` 等）の除去** と **親サブフォルダ名との前方一致照合**（`isParentSyncRoot !== true` かつ解析後タイトルキーが親タイトルキー＋区切り文字で前方一致する場合に親タイトルを採用）を併用し、`同人CG集/` 等のカテゴリフォルダへの誤集約を防止する。
5. **既存同期済み巻の再解析（`DriveSyncEngine` ＆ `SeriesRepository`）**:
   - 設定画面の「強制フルスキャン（`forceFullScan: true`）」実行時に、未手動編集（`volume.updatedAt === volume.addedAt`）かつ未ロック（`series.metadataLocked === false`）の既存巻も新パーサーで再解析・再名寄せする（同一キー衝突する未編集シリーズも `title` / `sourceTitleKeys` / 未解決時 `titleReading`・`not_found` → `pending` を LWW `updatedAt` 非汚染のまま同期更新）。
6. **書誌 API 副題フォールバック ＆ NDL レート・タイムアウト・バックオフ緩和**:
   - 副題除去フォールバック（`stripSubtitle(title)`）は、**自動補完（`MetadataEnrichmentSchedulerCore`：プロバイダ単位で有効一致 0 件時）** と **手動検索（`searchMergedMetadataCandidates`：全プロバイダ合算 0 件時）** の双方へ導入する（ASCII 1 文字縮退抑止、失敗プロバイダへの無駄な再送抑止、自動補完での厳格一致条件維持）。
   - NDL 最小リクエスト間隔を `1_000ms` → **`2_500ms`**、NDL タイムアウトを `10_000ms` → **`15_000ms`**、`429 RATE_LIMITED` 時の `Retry-After` 未指定バックオフ基準を **`3_000ms`**（`3_000ms → 6_000ms`）へ緩和する。
7. **Android 実機検証タイミング**:
   - **区分 A（親 Issue `#151` 完了前 / `HO-24`）** とし、Step 4 最終 IT PR の Gate 1〜6 通過後に `app-debug.apk` で実 Drive 強制フルスキャン＆実 NDL API 通信を検証する。

### 1.2 対象外スコープ

- シークレット館の隔離表示・表示切替 UI（→ `#227` `[v0.5][4/4]`）
- タグ体系刷新（AniList 英語タグ整理・フォルダ/ファイル名由来タグ取り込み）（→ `#228` Backlog）
- トップヘッダー 1 行省スペース化・スマホ横向き 3D 書架最適化（→ `#223` `[v0.5][2/4]`）
- 作品詳細木製本棚化・表紙半裁/ページ変更（→ `#224` `[v0.5][3/4]`）

---

## 2. 新規作成・変更対象の App 全体正本一覧

|   種別   | 正本ファイル                                                                       | 変更概要                                                                                                                                                                                                                    |
| :------: | :--------------------------------------------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **新規** | [issue-151-parser-and-metadata-tuning.md](issue-151-parser-and-metadata-tuning.md) | 本差分仕様（Step 1 合意事項・差分設計・テスト計画・Sub-issue 分割・`HO-24` 実機検証計画）                                                                                                                                   |
| **更新** | [filename-parser.md](../../providers/filename-parser.md)                           | Step 1 `_` 正規化、Step 2 一般/成人向けノイズ＆版付記拡張、Step 3 `[サークル (著者)]` 維持明文化、Step 4 巻副題（半角 `+` / 全角 `＋`）除去、Step 5 親フォルダ前方一致名寄せ＆非空不変条件ガード、`AC-FP-05`/`07`/`08`      |
| **更新** | [db-schema.md](../../db-schema.md)                                                 | §3.5 `SeriesRepository.findOrCreateByParsedTitle` に `refreshParsedTitleIfUnedited`（未編集・未ロック衝突シリーズの `title`/`titleReading`/`sourceTitleKeys`/`not_found`→`pending` の LWW 非汚染更新）契約を追記            |
| **更新** | [google-drive.md](../../providers/google-drive.md)                                 | §5.3 6. ＆ `AC-GD-12` に `forceFullScan: true` 時の既存未編集・未ロック巻＆衝突シリーズの再パース・再名寄せ仕様（および 0 巻旧シリーズ自動除外）を追記                                                                      |
| **更新** | [metadata-api.md](../../providers/metadata-api.md)                                 | §1・§3.1〜3.2 NDL 最小間隔 `2_500ms`・NDL タイムアウト `15_000ms`・429 バックオフ基準 `3_000ms`、§6.3 手動検索副題フォールバック、§7.2 自動補完プロバイダ別副題フォールバック（ASCII 1 文字抑止付き）、`AC-MD-05`/`11`/`12` |
| **更新** | [requirements.md](../../requirements.md)                                           | `NFR-04` NDL レート/タイムアウト同期、`v0.5` ロードマップへ `#151` 成人向けパーサー/強制フルスキャン再解析と `#227`（`[4/4]` シークレット館）を反映、`v1.1+` バックログへ `#228`（タグ体系刷新）を追記                      |
| **更新** | [bug-and-handover-log.md](../../../quality/bug-and-handover-log.md)                | `HO-23` の Issue 連番を `[2/4]` へ同期し、`HO-24`（`#151` 区分 A Android 実機検証）および PR #229 Round 1 レビュー不備記録を登録                                                                                            |

---

## 3. 追加・変更する仕様の差分詳細

### 3.1 ファイル名パーサー強化 ＆ `DriveSyncEngine` 強制フルスキャン再解析（MK-1）

1. **`src/providers/filename/textNormalization.ts`**:
   - `normalizeSeriesTitleKey`: 連続アンダースコア `/_+/g` を半角スペース `" "` へ変換してから空白圧縮・小文字化する（`3x3_Eyes` と `3x3 Eyes` を同一キーへ名寄せ）。
2. **`src/providers/filename/mangaFilenameParser.ts`**:
   - **Step 1（拡張子除去・前処理）**: 拡張子除去後、`/_+/g` を半角スペース `" "` へ変換して連続空白整理・トリムする。これにより先頭 `_`（`_[水無月すう]そらのおとしもの_01.cbz`）が除去されて Step 3 の先頭 `[著者名]` 抽出が機能し、単語区切り・末尾 `_` も統一される。
   - **Step 2（ノイズタグ・版付記拡張）**:
     - `NOISE_TAGS`（NFKC＋小文字化一致）へ追加: `"完"`, `"同人cg集"`, `"オリジナル"`, `"無修正"`, `"修正版"`, `"更新版"`, `"dlsite限定"`, `"fanza限定"`。
     - パターン除去（括弧内 NFKC 文字列に適用）:
       - イベント表記: `/^c\d{2,3}$/i`（例: `(C100)`, `(C101)`）
       - ストア/特典表記: `/(?:限定)?特典付き$/u`（例: `【DLsite限定特典付き】`, `【電子版特典付き】`）、`/^(?:dlsite|fanza)限定(?:$|[\s・])/iu`
     - `EDITION_NOTES` ＆ `STANDALONE_EDITION_PATTERN` へ追加: `"フルカラー"`, `"デジタル特装版"`。
     - 末尾の任意 `(原作名)`（例: `(進撃の巨人)`）は一般コミックの誤除去を防ぐためノイズ除去しない。
   - **Step 3（著者抽出）**:
     - `[サークル (著者)]` は現行 `splitAuthorTokens` の括弧保護ロジックにより `"サークル (著者)"` の 1 文字列として維持する（仕様・UT で明示保証）。
   - **Step 4（巻副題分離 ＆ 巻数抽出）**:
     - 明示的巻副題パターン（`\s*[+＋]\s*(?:「[^」]*」|『[^』]*』)` 等、半角 `+` / 全角 `＋` 双方対応）を巻数抽出前にタイトル候補から除去し、`三国志 01 + 「進攻玄徳軍」` / `三国志 01 ＋ 「進攻玄徳軍」` のような巻ごとの副題によるシリーズ分裂を防ぐ。
     - 既存の優先順位 1〜6（合本範囲 → 数値なし合本 → 明示単巻 → 上下前後編 → 末尾数値 → 単発本）および安全ガードを維持する。
   - **Step 5（親サブフォルダ名補完・前方一致名寄せ ＆ 非空不変条件安全フォールバック）**:
     - `isParentSyncRoot !== true` かつ `parentFolderName` 非空のとき、`parentFolderName` にも Step 1〜3 を適用して `parentTitle` と `parentTitleKey = normalizeSeriesTitleKey(parentTitle)` を得る。
     - 既存の空タイトル/空著者補完に加え、`title` 非空かつ `parentTitleKey.length > 0` の場合、`normalizeSeriesTitleKey(title)` が `parentTitleKey` で始まり、直後の文字が区切り文字（半角スペース・`+`・`-`・`:`・`：`・`~`・`「`・`『`）であれば、巻副題付きファイルとみなして `title = parentTitle` へ名寄せする。
     - カテゴリフォルダ（例: `同人CG集` は `parentTitle === ""`、`少年漫画` は作品タイトルと前方一致しない）や語幹偶然一致（`ドラゴン` vs `ドラゴンボール`）では発火しないことを UT で厳密検証する。
     - **非空不変条件ガード**: `title` が空または `normalizeSeriesTitleKey(title)` が空になる場合（`_.cbz`, `___.zip`, `.zip` 等）、`normalizeSeriesTitleKey(rawBaseName)` が非空なら `rawBaseName` を、それも空なら `"無題"` を採用し、`title`・`normalizedTitleKey`・`titleReading` の非空を厳密保証する。
3. **`src/storage/repositories/seriesRepository.ts` ＆ `src/providers/gdrive/driveSyncEngine.ts`**:
   - `SeriesRepository.findOrCreateByParsedTitle({ title, titleReading, authors, refreshParsedTitleIfUnedited? })`: `refreshParsedTitleIfUnedited === true` かつ既存一致シリーズが未ロック・未手動編集（`metadataLocked === false && record.updatedAt === record.addedAt`）かつ `record.title !== title` の場合、**`updatedAt` を変更せず** `title`・`sourceTitleKeys`（重複排除マージ）・未解決時 `titleReading`（`record.metadataStatus !== "resolved"`）を更新し、`record.metadataStatus === "not_found"` の場合は `"pending"` へ戻す。
   - `DriveSyncEngine`: `executeFullScan` が `options.forceFullScan === true` の場合に `reparseExisting: true` を渡し、既存巻について `(nameOrParentChanged || reparseExisting === true) && existing.updatedAt === existing.addedAt` かつ `!currentSeries?.metadataLocked` の場合に `parseMangaFilename` を再実行し、`findOrCreateByParsedTitle(..., { refreshParsedTitleIfUnedited: reparseExisting === true })` で `seriesId`・`volumeNumber`・`volumeLabel`（および同一キー衝突未編集シリーズ）を最新ルールで更新する（`volumes.updatedAt` / `series.updatedAt` 非汚染を維持）。全巻移動により 0 巻となった旧シリーズは `db-schema.md` §3.5 通り本棚・書誌補完対象から自動除外される。

### 3.2 書誌 API レート・タイムアウト・バックオフ緩和 ＆ 副題フォールバック（MK-2）

1. **`src/providers/metadata/metadataRequestController.ts`**:
   - `METADATA_RATE_LIMITS.ndl`: `1_000` → **`2_500`**（`anilist: 2_000`, `"google-books": 1_000` は維持）。
   - プロバイダ別既定タイムアウト定数 `METADATA_REQUEST_TIMEOUTS`（`ndl: 15_000`, `anilist: 10_000`, `"google-books": 10_000`）を導入（呼び出し側 `request.timeoutMs` / `options.timeoutMs` 指定時はそちらを優先）。
   - `RATE_LIMITED` かつ `error.retryAfterMs === undefined` の場合の指数バックオフ基準定数 `RATE_LIMITED_METADATA_BACKOFF_MS = 3_000` を導入し、`3_000ms → 6_000ms`（上限 `30_000ms`、他エラーは現行 `1_000ms → 2_000ms`）とする。
2. **`src/providers/metadata/metadataMatcher.ts`**:
   - ヘルパー `resolveSubtitleFallbackTitle(title: string): string | null`: `stripped = stripSubtitle(title)` の正規化キー `strippedKey = normalizeSeriesTitleKey(stripped)` が非空・`strippedKey !== normalizeSeriesTitleKey(title)`・**かつ ASCII 1 文字のみ（`/^[a-z0-9]$/i`、`X-MEN` → `"X"` 等）でない** 場合のみ `stripped` を返す（日本語 1 文字タイトル `咲 -SAKI-`・`龍 -RON-` 等は許容）。
   - `searchMergedMetadataCandidates`:
     - 初回 3 API 並列検索で `candidates.length === 0` かつ `resolveSubtitleFallbackTitle(options.query.title)` が非 `null` の場合、**初回で `fulfilled`（エラー未発生）だったプロバイダのみ** を対象に副題除去タイトルで 1 回だけ再検索する（`ABORTED` は即時再送出、初回 `providerErrors` は維持し再検索時エラーがあれば追記）。
3. **`src/providers/metadata/MetadataEnrichmentSchedulerCore.ts`**:
   - 初回 3 API 並列検索後、各プロバイダごとに「初回が `fulfilled` かつ `selectBestAutoCandidate(latest.title, latest.authors, candidates) === null`」であり、かつ `resolveSubtitleFallbackTitle(latest.title)` が非 `null` のプロバイダが存在する場合、対象プロバイダのみ副題除去タイトルで 1 回だけフォールバック検索を実行する（エポック・`AbortSignal` 検証、一過性エラー集計、`selectBestAutoCandidate(latest.title, latest.authors, fallbackCandidates)` による厳格照合を維持）。
   - 初回で `rejected`（`TIMEOUT` / `RATE_LIMITED` 等）だったプロバイダにはフォールバック検索を発行せず、レート制限悪化を防止する。

### 3.3 Playwright IT 回帰拡張・実機検証（`HO-24`）・差分仕様アーカイブ（Step 4 IT）

- `test/it/drive-sync.spec.ts`（`SCN-04`）へ、`(完)`・先頭/区切り `_`・巻副題・成人向けタグ（`(同人CG集)`・`[サークル (著者)]`・末尾タグ）の名寄せおよび強制フルスキャン（`forceFullScan: true`）による既存未編集巻・衝突シリーズの再解析（手動編集/ロック保護含む）検証を追加する。
- `test/it/metadata-enrichment.spec.ts`（`SCN-07`）へ、副題付きタイトル（例: `キングダム -KINGDOM-`）の自動補完プロバイダ別副題フォールバックおよび `SCR-02` 手動検索の副題フォールバック検証を追加する。
- 全 IT シナリオ 100% PASS 確認後、Gate 1〜6 通過直後に `HO-24`（区分 A）Android 実機検証（`build-android.yml` `debug` → Google Drive `app-debug.apk` 配置＋試験項目表提示）を実施し、実機 OK・人間マージにより本差分仕様を `docs/specs/changes/archive/` へアーカイブして `#151` をクローズする。

---

## 4. テスト計画（4層 TDD・100% カバレッジ・IT）

| レイヤー / 区分                   | 対象モジュール・検証観点                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| :-------------------------------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Layer 1 Filename Parser UT**    | `textNormalization.test.ts`（`_` 正規化）、`mangaFilenameParser.test.ts`（`(完)`・先頭/区切り/末尾 `_`・`_.cbz`/`___.zip` 非空フォールバック・半角 `+`/全角 `＋` 巻副題・親フォルダ前方一致名寄せ＆カテゴリ/語幹誤爆防止・`(同人CG集)`/`(C100)`/`(オリジナル)`/`[無修正]`/`(修正版)`/`(更新版)`/`【DLsite限定特典付き】`/`【FANZA限定】`/`(フルカラー)`/`【デジタル特装版】`・`[サークル (著者)]` 維持・`(原作名)` 保持）                                    |
| **Layer 3/1 Storage & Sync UT**   | `seriesRepository.test.ts`（`refreshParsedTitleIfUnedited` による未編集衝突シリーズ更新＆`not_found`→`pending`・`updatedAt` 非汚染・手動編集/ロック保護）、`driveSyncEngine.test.ts`（`forceFullScan: true` 時の既存未編集・未ロック巻＆衝突シリーズ再解析、`metadataLocked: true`/手動編集済み保護、通常増分同期/自動フルスキャン非再解析）                                                                                                                 |
| **Layer 1 Metadata API UT**       | `metadataRequestController.test.ts`（NDL `2_500ms` 間隔・NDL `15_000ms` タイムアウト・429 `Retry-After` 無し `3_000ms → 6_000ms` バックオフ・`Retry-After` 優先）、`metadataMatcher.test.ts`（`resolveSubtitleFallbackTitle` ASCII 1 文字抑止/日本語 1 文字許容・手動検索副題フォールバック・部分エラー非再送・`ABORTED` 伝播）、`MetadataEnrichmentSchedulerCore.test.ts`（プロバイダ別副題フォールバック・初回失敗非再送・厳格一致維持・一過性エラー集計） |
| **UI / VRT**                      | UI コンポーネント・Storybook 変更なしのため VRT 更新不要（既存 `npm run test:coverage` 100% 維持）                                                                                                                                                                                                                                                                                                                                                           |
| **Playwright IT (`SCN-04`/`07`)** | `test/it/drive-sync.spec.ts`・`test/it/metadata-enrichment.spec.ts` 拡張 ＋ 全 IT シナリオ 100% 回帰 PASS                                                                                                                                                                                                                                                                                                                                                    |

---

## 5. 申し送り事項（`HO-xx`）・Android 実機検証計画・Sub-issue 分割

### 5.1 Android 実機検証の実施判断（区分 A：親 Issue `#151` 完了前に実施 / `HO-24`）

- [workflow.md §2.2](../../../guidelines/workflow.md#22-android-実機検証の実施判断基準と試験項目表フォーマット) に基づき、実 Google Drive 蔵書（一般コミック＋成人向け書籍）のファイル名再解析および実 NDL OpenSearch API のレート・タイムアウト挙動を早期確認するため、**区分 A（親 Issue `#151` 完了前 / `HO-24`）** とする。
- Step 4 最終 IT PR（`Closes #151`）が Gate 1〜6 を通過した直後に `build-android.yml`（`debug`）を起動・展開して Google Drive `app-debug.apk` へ自動配置し、以下を実機確認する：
  1. **設定画面「強制フルスキャン（`forceFullScan: true`）」による既存一般コミック再名寄せ**: `(完)`・`_`・巻副題付き作品が正しく同一シリーズへ名寄せ・タイトル正規化され、手動ロック済みシリーズが上書きされないこと。
  2. **成人向け書籍ルートのファイル名解析**: `(同人CG集)`・`(成年コミック)`・`(C100)`・`[サークル (著者)]`・末尾タグ（`[DL版]`/`[無修正]`/`【DLsite限定特典付き】`/`(オリジナル)` 等）が適切に処理され、書誌連携 OFF 設定で不要な外部照会が走らないこと。
  3. **実 NDL API レート安定性 ＆ 副題フォールバック**: 連続自動補完で `429` / `TIMEOUT` 多発が緩和され、英語/カナ副題付き作品（`キングダム -KINGDOM-` 等）の自動補完・手動検索がヒットすること。

### 5.2 実装 Sub-issue 分割計画（Step 2 マージ後に起票）

1. **MK-1**: ファイル名パーサー強化（`_` 正規化・非空フォールバック・一般/成人向けノイズ＆版付記拡張・巻副題分離［半角 `+`/全角 `＋`］＆親フォルダ前方一致名寄せ）＋ `SeriesRepository.findOrCreateByParsedTitle`（`refreshParsedTitleIfUnedited`）＆ `DriveSyncEngine` 強制フルスキャン既存巻再解析（Layer 1/3 TDD・C0/C1/Functions/Lines 100%）
2. **MK-2**: 書誌 API チューニング（`MetadataRequestController` NDL `2.5s` 間隔/`15s` タイムアウト/`429` バックオフ強化 ＋ `metadataMatcher` 手動検索副題フォールバック［ASCII 1 文字抑止付き］ ＋ `MetadataEnrichmentSchedulerCore` プロバイダ別副題フォールバック）（Layer 1 TDD・C0/C1/Functions/Lines 100%）
3. **Step 4 IT**: Playwright `SCN-04`（`drive-sync.spec.ts`）・`SCN-07`（`metadata-enrichment.spec.ts`）拡張・全シナリオ回帰 PASS・`HO-24` Android 実機検証（区分 A）・差分仕様アーカイブ移動（`Closes #151`）
