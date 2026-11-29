---
type: spec-delta
title: "Issue #123 差分仕様: 公開書誌 API 3 種クライアント（NDLサーチ / AniList / Google Books）＆ ルートフォルダ単位の書誌連携 ON/OFF"
description: "MetadataHttpClient（CapacitorHttp.enabled: false 維持）・プロバイダ別レート制御/バックオフ/SCR-03 プリエンプション・NDL/AniList/Google Books 3 種クライアント・Dexie version(4) 先行定義（driveSyncRoots.metadataFetchEnabled＋collections/seriesCollections）・SCR-04 書誌連携 ON/OFF＆任意 Google Books API キー設定 UI を定義する差分仕様"
status: "Completed (Archived)"
updated: "2026-11-29"
issue: "#123"
tags:
  [
    delta,
    v0.3,
    metadata,
    ndl,
    anilist,
    google-books,
    capacitor-http,
    rate-limit,
    preemption,
    dexie,
    settings,
    scr-04,
  ]
related_specs:
  - docs/index.md
  - docs/specs/requirements.md
  - docs/specs/architecture.md
  - docs/specs/db-schema.md
  - docs/specs/screen-transitions.md
  - docs/specs/features/settings.md
  - docs/specs/providers/metadata-api.md
  - docs/specs/providers/filename-parser.md
  - docs/guidelines/workflow.md
  - docs/guidelines/testing.md
  - docs/quality/bug-and-handover-log.md
related_tests:
  - src/bridges/http/metadataHttpErrors.test.ts
  - src/bridges/http/capacitorMetadataHttpClient.test.ts
  - src/bridges/http/mockMetadataHttpClient.test.ts
  - src/providers/metadata/metadataRequestController.test.ts
  - src/providers/metadata/xmlParser.test.ts
  - src/providers/metadata/ndlMetadataClient.test.ts
  - src/providers/metadata/anilistMetadataClient.test.ts
  - src/providers/metadata/googleBooksMetadataClient.test.ts
  - src/App.test.tsx
  - src/app/ServiceProvider.test.tsx
  - src/app/serviceContext.test.ts
  - src/diagnostics/diagnosticLogger.test.ts
  - src/storage/db.test.ts
  - src/storage/repositories/driveSyncRootsRepository.test.ts
  - src/storage/repositories/metadataSettingsRepository.test.ts
  - src/features/bookshelf/BookshelfPage.test.tsx
  - src/features/series-detail/SeriesDetailPage.test.tsx
  - src/features/settings/DriveSyncRootsSection.test.tsx
  - src/features/settings/MetadataProviderSection.test.tsx
  - src/features/settings/SettingsPage.test.tsx
  - test/vrt/vrt.spec.ts
  - test/it/settings-oauth.spec.ts
---

# Issue #123 差分仕様: 公開書誌 API 3 種クライアント（NDLサーチ / AniList / Google Books）＆ ルートフォルダ単位の書誌連携 ON/OFF

## 1. 背景・目的（Why）

- Milestone `v0.3`（公開書誌 API・検索ダイアログ・コレクション基盤）の第 1 弾（`[v0.3][1/4]`）として、キー登録不要の公開書誌 API 3 種（**NDL サーチ / AniList / Google Books**）へ CORS を回避しつつ安全にアクセスするクライアント基盤を構築するとともに、CG 集・同人画集など公開書誌に載らないルートフォルダでの誤名寄せ・不要通信を防ぐ **ルートフォルダ単位の書誌連携 ON/OFF 設定** を整備する。

### 1.1 Step 1 合意事項（`/grill-me` 確定内容：`Q1`〜`Q8`）

1. **`MetadataHttpClient` の配置レイヤーと環境分離（Q1）**:
   - `src/bridges/http/`（Layer 4 Bridge）に `MetadataHttpClient` 契約・`CapacitorMetadataHttpClient`（Android 実機 `Capacitor.isNativePlatform()` 専用、`capacitor.config.ts` の `CapacitorHttp.enabled: false` を厳守しつつ `CapacitorHttp.request()` を明示呼び出し）・`MockMetadataHttpClient`（Web / Vitest / Storybook / Playwright IT 既定、`NFR-05` 外部通信ゼロ）を配置する。
   - `src/providers/metadata/`（Layer 1 Provider）は React / DOM / Capacitor 非依存の純粋 TypeScript とする。
2. **Google Books API の共有クォータ `429` 対策と API キー保持（Q2）**:
   - 既定はキーレス（ゼロコンフィグ維持）で動作しつつ、共有枠 `429` 対策として `SCR-04`（`/settings`）から任意の Google Books API キーを端末ローカル（`syncMeta['metadataSettingsJson']`、マスク保護・診断ログ `[REDACTED]` 保護）へ保存可能とし、PUBLIC リリース APK への機密埋め込みを回避する。
3. **NDL サーチのプロトコル・XML 解析・正規化境界（Q3）**:
   - OpenSearch（`/api/opensearch`）を採用し、新規 npm 追加・`DOMParser` 依存なしの純粋 TS XML パーサーで解析の上、`<dcndl:titleTranscription>` のひらがな正規化・`dc:creator` の生没年/役割整形・同一シリーズの巻重複集約までクライアント内で実施する。
4. **AniList / Google Books の正規化ルール（Q4）**:
   - AniList（`POST https://graphql.anilist.co`）はネタバレタグ除外＋高関連タグ（`rank >= 60`）抽出＋主要ジャンル/タグの日本語辞書変換を行い、`RELEASING`/`HIATUS` → `'ongoing'`・`FINISHED`/`CANCELLED` → `'completed'`（他は `'unknown'`）に統一する。
   - Google Books の `volumeInfo.description` は HTML タグ・実体参照を除去してプレーンテキスト化する。
5. **レート制御・タイムアウト・リトライ・閲覧優先プリエンプション（Q5）**:
   - プロバイダ別最小間隔制御（NDL / Google Books `1s`・AniList `2s`［30rpm 配慮］）、既定タイムアウト `10s`、`429`（`Retry-After` 優先、ただしキー未設定時の Google Books `429`/`403` はリトライせず即時失敗）/ `5xx` 最大 2 回指数バックオフとする。
   - `#123` 時点で `MetadataRequestController` の `pause("reader")` / `resume("reader")`（進行中リクエスト即時 `abort()`・新規遮断）を `ServiceProvider` / `AppShell`（`useLayoutEffect`）およびリーダー遷移ハンドラ（`BookshelfPage`・`SeriesDetailPage`）まで接続する。
6. **Dexie `version(4)` 先行定義と `metadataFetchEnabled` 初期値・マイグレーション（Q6）**:
   - `#23` の前例および [db-schema.md §4](../../db-schema.md#4-スキーマ進化テスト初期化契約resettestdb) に従い、`#123` で `src/storage/db.ts` に `version(4)`（`driveSyncRoots` 拡張 ＋ `collections` / `seriesCollections` 先行定義）を確定する。
   - 既存 `v0.2`（`version(3)`）ルート行は `.upgrade()` で `metadataFetchEnabled: 1` を補完（`updatedAt` 非変更）し、新規登録時の既定値も `1`（ON）とする。
7. **`SCR-04` 設定 UI 構成（Q7）**:
   - `DriveSyncRootsSection` の各ルート行は「同期: 有効/無効」と「書誌連携: ON/OFF」を明示区別して並べ（未連携時もローカル操作可・Drive 同期実行中は `disabled`）、Google Books 任意 API キー保存 UI は独立子セクション `MetadataProviderSection` として `SCR-04` に追加する。
8. **Android 実機検証タイミング（Q8）**:
   - `#123` 単体では書誌検索の UI トリガーが存在しないため、実機検証は見送り、`HO-16`（完了ゲート: `親 Issue #124 完了前`）として [bug-and-handover-log.md](../../../quality/bug-and-handover-log.md) に登録し、自動名寄せ＆`SCR-02` 候補再検索 UI が繋がる次続 `#124` 完了時に `CapacitorHttp.request()` 3 API 疎通・OFF ルート抑止・API キーマスクを一括で実機検証する。

### 1.2 対象外スコープ

- `capacitor.config.ts` における `CapacitorHttp.enabled: true` のグローバル有効化（**絶対禁止**）
- シリーズ自動名寄せパイプライン・候補再検索・手動編集・フィールドロック UI（→ `#124` `[v0.3][2/4]`）
- 五十音ソート・10ms 複合検索・ヘッダー検索ダイアログ（→ `#125` `[v0.3][3/4]`）
- `collections` / `seriesCollections` の Repository および管理 UI（→ `#126` `[v0.3][4/4]`）
- 楽天ブックス API 追加連携（→ `v1.1+`）

---

## 2. 新規作成・変更対象の App 全体正本一覧

|   種別   | 正本ファイル                                                        | 変更概要                                                                                                                                                      |
| :------: | :------------------------------------------------------------------ | :------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **新規** | [metadata-api.md](../../providers/metadata-api.md)                  | `MetadataHttpClient`・`MetadataRequestController`・NDL / AniList / Google Books 3 種クライアント・`MetadataSettingsRepository`・`AC-MD-01`〜`10` を新設       |
| **更新** | [architecture.md](../../architecture.md)                            | Layer 1 (`src/providers/metadata/`), Layer 3 (`version(4)`・`MetadataSettingsRepository`), Layer 4 (`src/bridges/http/`・`AppShell` `pause("reader")`) を追記 |
| **更新** | [db-schema.md](../../db-schema.md)                                  | `driveSyncRoots` の `metadataFetchEnabled: 0 \| 1` カラム＆インデックス追加、`syncMeta['metadataSettingsJson']`、`version(4)` 先行定義、`resetTestDb()` 追記  |
| **更新** | [settings.md](../../features/settings.md)                           | `DriveSyncRootsSection` の「同期: 有効/無効」＋「書誌連携: ON/OFF」トグル、独立子セクション `MetadataProviderSection`、`AC-ST-10` を追加                      |
| **更新** | [screen-transitions.md](../../screen-transitions.md)                | `SCR-04` 責務更新、`TR-02a`/`02b`/`04`/`07`/`08`/`10` の書誌リクエストプリエンプション連携、`SCN-03` 検証内容拡充                                             |
| **更新** | [requirements.md](../../requirements.md)                            | `NFR-04` に公開書誌 API レート制御・リーダー閲覧優先プリエンプションを追記、`related_specs` 同期                                                              |
| **更新** | [filename-parser.md](../../providers/filename-parser.md)            | `related_specs` に `metadata-api.md` を双方向参照として追加                                                                                                   |
| **更新** | [bug-and-handover-log.md](../../../quality/bug-and-handover-log.md) | 申し送り事項 **`HO-16`**（完了ゲート: `親 Issue #124 完了前`：実機 `CapacitorHttp` 3 API 疎通・OFF ルート抑止・API キーマスク）を新規登録                     |

---

## 3. 追加・変更する仕様の差分詳細

### 3.1 `MetadataHttpClient`・`MetadataRequestController`・3 種 API クライアント（MK-1）

1. **`src/bridges/http/`（Layer 4 Bridge）**:
   - `types.ts`, `metadataHttpErrors.ts`, `capacitorMetadataHttpClient.ts`, `mockMetadataHttpClient.ts` を実装する。
   - `CapacitorMetadataHttpClient` は `CapacitorHttp.request()` のみを明示呼び出しし、`CapacitorHttp.enabled: false` を維持する。`Retry-After`（秒数・HTTP-date）解析、既定 `10s` タイムアウト、`AbortSignal` 競合・クリーンアップ、`redactSensitiveText` による URL / エラー機密マスクを保証する。
2. **`src/providers/metadata/`（Layer 1 Provider）**:
   - `types.ts`, `metadataRequestController.ts`, `xmlParser.ts`, `ndlMetadataClient.ts`, `anilistMetadataClient.ts`, `googleBooksMetadataClient.ts` および決定論的ローカルフィクスチャ群 `src/providers/metadata/__fixtures__/`（NDL OpenSearch XML / AniList GraphQL JSON / Google Books JSON）を実装する。
   - 詳細は [metadata-api.md](../../providers/metadata-api.md) §3〜§4 の契約に完全準拠する。

### 3.2 Dexie `version(4)`・Repository 拡張・`ServiceProvider` / `AppShell`・遷移ハンドラ結線（MK-2）

1. **`src/storage/db.ts` ＆ `src/storage/types.ts`**:
   - `DriveSyncRootRecord` に `metadataFetchEnabled: 0 | 1` を追加し、`CollectionRecord` / `SeriesCollectionRecord` 型を先行定義する。
   - `ExLibrisDatabase` に `this.version(4).stores({ ..., driveSyncRoots: "folderId, enabled, metadataFetchEnabled, updatedAt, deletedAt", collections: "id, kind, sortOrder, updatedAt, deletedAt", seriesCollections: "id, collectionId, seriesId, updatedAt, deletedAt" }).upgrade(...)` を加算定義し、`v3` 既存行の `metadataFetchEnabled` を `updatedAt` 非汚染で `1` 補完する。
2. **`DriveSyncRootsRepository` ＆ `MetadataSettingsRepository`**:
   - `DriveSyncRootsRepository` に `setMetadataFetchEnabled(folderId: string, enabled: boolean): Promise<DriveSyncRootRecord | null>` を追加し、`isValidDriveSyncRootRecord` で `metadataFetchEnabled === 0 || metadataFetchEnabled === 1` を検証する。`upsertRoot` は新規作成時 `metadataFetchEnabled: 1`、再登録・復活時は既存の有効値を維持する。
   - `MetadataSettingsRepository`（`src/storage/repositories/metadataSettingsRepository.ts`）を新設し、`syncMeta['metadataSettingsJson']`（`{ version: 1, googleBooksApiKey: string | null }`）を FIFO 直列化・破損自動修復付きで管理する。
   - 既存テストで `DriveSyncRootsRepository` モックや `DriveSyncRootRecord` フィクスチャを定義している全テストファイルへ `metadataFetchEnabled: 1` および `setMetadataFetchEnabled` スタブを同時伝播し、MK-2 単体で `npm run typecheck` と全テスト 100% PASS を維持する。
3. **`ServiceProvider` / `serviceContext` / `AppShell`・遷移ハンドラ結線 ＆ テストリセット契約**:
   - `ServiceContextValue` に `metadataSettingsRepo`, `metadataHttpClient`, `metadataRequestController`, `ndlMetadataClient`, `anilistMetadataClient`, `googleBooksMetadataClient` を追加し、Android ネイティブのみ `CapacitorMetadataHttpClient`、非ネイティブ環境は `MockMetadataHttpClient` を注入する。
   - `window.__exLibrisServices.resetTestDb()` 内で `mockMetadataHttpClient?.reset()` および `metadataRequestController.resetForTest()` を一括実行し、Playwright IT 間のモックルート・レート間隔・`pauseReasons`・進行中 `AbortController` 残留を完全にゼロにする。
   - `AppShell`（`src/App.tsx`）の `useLayoutEffect` で `route.name === "reader-local" || route.name === "reader-volume"` の間は `metadataRequestController.pause("reader")`、それ以外は `resume("reader")` を同期呼び出しする。あわせて `BookshelfPage.tsx`（`TR-02a` / `TR-02b`）および `SeriesDetailPage.tsx`（`TR-04`）のリーダー遷移ハンドラ内でも `navigate` 直前に `metadataRequestController.pause("reader")` を同期呼び出しする。

### 3.3 `SCR-04` 設定 UI 拡張・Storybook / VRT（MK-3）

1. **`DriveSyncRootsSection.tsx` 拡張**:
   - 既存 `toggle-sync-root-button` の表示ラベルを `"同期: 有効"` / `"同期: 無効"` に明確化し、隣に **書誌連携トグルボタン**（`data-testid="toggle-metadata-fetch-button"`, `aria-pressed={root.metadataFetchEnabled === 1}`, 表示 `"書誌連携: ON"` / `"書誌連携: OFF"`）を追加する。
   - 未連携時もローカル設定として操作可、Drive 同期実行中（`isSyncing === true`）は `disabled` とする。
2. **`MetadataProviderSection.tsx` 新設（Pure Presentational ＋ 1対1 `.stories.tsx` / `.test.tsx`）**:
   - `SCR-04` の `CoverExtractionSection` 直下・`DiagnosticsSection` 直上に配置する。
   - 公開書誌 API 3 種の説明、Google Books API キー状態バッジ（`"未設定（キーレス）"` / `"設定済み（マスク保護）"`）、パスワード型入力欄（保存成功時は即座に空文字へクリア）、保存ボタン、設定済み時の削除ボタン、フィードバック・エラーアラート（`role="alert"`）を提供する。
3. **`SettingsPage.tsx` 統合 ＆ VRT 更新**:
   - `onToggleRootMetadataFetch` のオプティミスティック更新＋失敗時ロールバック＋`role="alert"` 通知、`MetadataSettingsRepository` 初期読込・保存/削除（保存中は `isBackBlocked` 優先度 1 ブロック）を実装する。
   - `SettingsPageInitialSnapshot` にオプショナルな `metadataSettingsState` を追加し、1280px / 375px VRT の 100% 決定論性を維持する。

### 3.4 Playwright IT `SCN-03` 拡充・差分仕様アーカイブ（Step 4 IT）

- `test/it/settings-oauth.spec.ts`（`SCN-03`）に以下を追加し、既存 `SCN-01`〜`SCN-06` 全件回帰 100% PASS を確認する：
  1. `SCR-04` で登録済みルートフォルダの「書誌連携: ON ↔ OFF」トグルを切り替え、リロード後も IndexedDB に永続化されること（未連携時も操作可・Drive 同期中は `disabled`）。
  2. `SCR-04` の `MetadataProviderSection` で Google Books 任意 API キーを保存→`"設定済み（マスク保護）"` 表示＆入力欄クリア＆リロード永続化→削除→`"未設定（キーレス）"` 復帰が動作し、診断ログコピー時に API キー平文が `[REDACTED]` マスクされること。
- 完了時に本差分仕様を `docs/specs/changes/archive/issue-123-metadata-api-clients-and-root-toggle.md` へ移動（`status: "Completed (Archived)"`）し、PR（`Closes #123`）で完了する。

---

## 4. テスト計画（4層 TDD・100% カバレッジ・VRT・IT）

| レイヤー / 区分              | 対象モジュール・検証観点                                                                                                                                                                                                                                                                                                                                                         |
| :--------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Layer 4 Bridge UT**        | `capacitorMetadataHttpClient.test.ts`（`CapacitorHttp.request` 呼出・`timeoutMs`・`AbortSignal`・`Retry-After` 秒/HTTP-date・4xx/429/5xx/timeout/network 分類・URL `key=` マスク）、`mockMetadataHttpClient.test.ts`                                                                                                                                                             |
| **Layer 1 Provider UT**      | `metadataRequestController.test.ts`（プロバイダ別 1s/2s 間隔・最大 2 回バックオフ・`Retry-After` 優先・`shouldRetry: false` 即時失敗・`pause("reader")` 進行中 `abort()`/新規遮断・`resetForTest()`）、`xmlParser.test.ts`、`ndlMetadataClient.test.ts`、`anilistMetadataClient.test.ts`、`googleBooksMetadataClient.test.ts`（全件 `__fixtures__/` ローカル検証・外部通信ゼロ） |
| **Layer 3 Storage UT**       | `db.test.ts`（Dexie v3 → v4 実アップグレード検証：`metadataFetchEnabled: 1` 補完・`updatedAt` 非汚染・`collections`/`seriesCollections` テーブル存在）、`driveSyncRootsRepository.test.ts`（`setMetadataFetchEnabled`・再登録保持）、`metadataSettingsRepository.test.ts`（保存・削除・破損自動修復）                                                                            |
| **Layer 4 UI / VRT**         | `DriveSyncRootsSection.test.tsx`、`MetadataProviderSection.test.tsx`、`SettingsPage.test.tsx`（親子 `vi.spyOn` 完全分離）、`ServiceProvider.test.tsx`（`resetTestDb` 含む）、`App.test.tsx`・`BookshelfPage.test.tsx`・`SeriesDetailPage.test.tsx`（`pause("reader")` 連動）、1280px/375px VRT 全件 PASS                                                                         |
| **Playwright IT (`SCN-03`)** | `test/it/settings-oauth.spec.ts` 拡充（書誌連携 ON/OFF 永続化・API キー保存/マスク/削除・診断ログ `[REDACTED]`）＋ 既存 `SCN-01`〜`SCN-06` 全件回帰 PASS                                                                                                                                                                                                                         |

---

## 5. 申し送り事項（`HO-xx`）・Android 実機検証計画・Sub-issue 分割

### 5.1 Android 実機検証の実施判断（`HO-16`：次続親 Issue `#124` 完了前に一括実施）

- `#123` 単体では書誌 API 呼び出しを発火する画面 UI が未接続のため、実機検証は **`HO-16`（完了ゲート: `親 Issue #124 完了前`）** として [bug-and-handover-log.md](../../../quality/bug-and-handover-log.md) へ登録し、自動名寄せ＆`SCR-02` 候補再検索 UI が統合される次続 `#124` 完了時に以下を一括実機検証する：
  1. Android 実機 WebView 上で `CapacitorHttp.request()` 経由の NDL サーチ / AniList / Google Books 3 API が CORS エラーなく疎通すること（`CapacitorHttp.enabled: false` のまま Drive Range ストリーミング性能も劣化しないこと）。
  2. `SCR-04` で「書誌連携: OFF」に設定したルートフォルダ所属シリーズが自動書誌照会からスキップされること。
  3. `SCR-04` で Google Books 任意 API キーを設定した状態で検索でき、診断ログコピーに API キー平文が一切露出しない（`[REDACTED]`）こと。

### 5.2 実装 Sub-issue 分割計画（Step 2 マージ後に起票）

1. **MK-1**: `MetadataHttpClient`（`CapacitorMetadataHttpClient` / `MockMetadataHttpClient`）＋ `MetadataRequestController`（レート制御・リトライ・`pause("reader")`・`resetForTest()`）＋ 公開書誌 API 3 種クライアント（NDL / AniList / Google Books）＆ ローカルフィクスチャ単体テスト
2. **MK-2**: Dexie `version(4)`（`driveSyncRoots.metadataFetchEnabled` ＋ `collections`/`seriesCollections` 先行定義・v3→v4 アップグレード）＋ `DriveSyncRootsRepository` 拡張 ＋ `MetadataSettingsRepository` ＋ `ServiceProvider`（`resetTestDb` 含む）/`AppShell`/`BookshelfPage`/`SeriesDetailPage` プリエンプション結線
3. **MK-3**: `SCR-04` 設定 UI 拡張（`DriveSyncRootsSection` 書誌連携 ON/OFF トグル ＋ `MetadataProviderSection` 新設 ＋ `SettingsPage` 統合）＋ 1対1 Story/UT ＋ 1280px/375px VRT
4. **Step 4 IT**: Playwright `SCN-03` 拡充・全シナリオ回帰 PASS・差分仕様アーカイブ移動（`Closes #123`）
