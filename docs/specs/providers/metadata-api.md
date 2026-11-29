---
type: spec-provider
title: "公開書誌 API クライアント ＆ CORS 回避 HTTP ブリッジ仕様書（NDLサーチ / AniList / Google Books）"
description: "CapacitorHttp.enabled: false を維持した MetadataHttpClient 抽象、プロバイダ別レート制御・429/5xx バックオフ・SCR-03 閲覧優先プリエンプション、NDLサーチ OpenSearch XML・AniList GraphQL・Google Books API の3種クライアント、および Google Books 任意 API キー端末ローカル保存契約の正本"
status: "Review (#123)"
updated: "2026-11-28"
tags:
  [
    provider,
    metadata,
    ndl,
    anilist,
    google-books,
    capacitor-http,
    cors,
    rate-limit,
    preemption,
    redaction,
    v0.3,
  ]
related_specs:
  - docs/index.md
  - docs/specs/requirements.md
  - docs/specs/architecture.md
  - docs/specs/db-schema.md
  - docs/specs/screen-transitions.md
  - docs/specs/features/settings.md
  - docs/specs/providers/filename-parser.md
  - docs/guidelines/testing.md
related_tests:
  - src/bridges/http/metadataHttpErrors.test.ts
  - src/bridges/http/capacitorMetadataHttpClient.test.ts
  - src/bridges/http/mockMetadataHttpClient.test.ts
  - src/providers/metadata/metadataRequestController.test.ts
  - src/providers/metadata/xmlParser.test.ts
  - src/providers/metadata/ndlMetadataClient.test.ts
  - src/providers/metadata/anilistMetadataClient.test.ts
  - src/providers/metadata/googleBooksMetadataClient.test.ts
  - src/diagnostics/diagnosticLogger.test.ts
  - src/storage/db.test.ts
  - src/storage/repositories/driveSyncRootsRepository.test.ts
  - src/storage/repositories/metadataSettingsRepository.test.ts
  - src/app/ServiceProvider.test.tsx
  - src/App.test.tsx
  - src/features/settings/SettingsPage.test.tsx
  - src/features/settings/DriveSyncRootsSection.test.tsx
  - src/features/settings/MetadataProviderSection.test.tsx
  - test/it/settings-oauth.spec.ts
---

# 公開書誌 API クライアント ＆ CORS 回避 HTTP ブリッジ仕様書（NDLサーチ / AniList / Google Books）

本ドキュメントは、ExLibris における公開書誌 API 連携基盤（Layer 4 Bridge `src/bridges/http/` および Layer 1 Provider `src/providers/metadata/`）のインターフェース契約、CORS 回避通信方針、レート制限・リトライ・閲覧最優先プリエンプション、3 種 API（NDL サーチ / AniList / Google Books）のリクエスト・正規化仕様、および受け入れ条件（`AC-MD-01`〜`AC-MD-10`）の正本（Single Source of Truth）です。

---

## 1. モジュール構成とレイヤー責務境界

| モジュールパス                                           |      レイヤー      | 責務                                                                                                                                                                       |
| :------------------------------------------------------- | :----------------: | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/bridges/http/types.ts`                              |  Layer 4 (Bridge)  | `MetadataHttpMethod`, `MetadataHttpRequest`, `MetadataHttpResponse`, `MetadataHttpErrorCode`, `MetadataHttpClient` 等の純粋型定義                                          |
| `src/bridges/http/metadataHttpErrors.ts`                 |  Layer 4 (Bridge)  | 型付き HTTP エラー `MetadataHttpError`（`code`, `httpStatus`, `retryAfterMs`, `url`, `isRetryable`）および `Retry-After` ヘッダ解析純関数                                  |
| `src/bridges/http/capacitorMetadataHttpClient.ts`        |  Layer 4 (Bridge)  | Android 実機専用の `CapacitorHttp.request()` 明示アダプタ（`CapacitorHttp.enabled: false` 維持・タイムアウト・`AbortSignal` 競合・診断ログ `[REDACTED]` マスク）           |
| `src/bridges/http/mockMetadataHttpClient.ts`             |  Layer 4 (Bridge)  | Web / Vitest / Storybook / Playwright IT 既定の決定論的モッククライアント（`NFR-05` 外部通信ゼロ・URL 完全一致／正規表現ルーティング・タイムアウト/`AbortSignal` 再現）    |
| `src/providers/metadata/types.ts`                        | Layer 1 (Provider) | `MetadataProviderId`, `MetadataSearchQuery`, `MetadataCandidate`, `MetadataProviderClient`, `MetadataPauseReason`, `MetadataRequestGate`, `MetadataClientConfig` 純粋型    |
| `src/providers/metadata/metadataRequestController.ts`    | Layer 1 (Provider) | プロバイダ別最小間隔レート制御（NDL/Google Books `1s`・AniList `2s`）、既定 `10s` タイムアウト、`429`/`5xx` 最大 2 回指数バックオフ、`pause("reader")` 即時 `abort()` 制御 |
| `src/providers/metadata/xmlParser.ts`                    | Layer 1 (Provider) | 新規 npm 追加・`DOMParser` 非依存の純粋 TS 軽量 XML パーサー（名前空間タグ・属性・CDATA・実体参照デコード）および `stripHtmlToPlainText` HTML 除去純関数                   |
| `src/providers/metadata/ndlMetadataClient.ts`            | Layer 1 (Provider) | 国立国会図書館サーチ OpenSearch XML クライアント（ひらがな読み仮名正規化・著者生没年/役割整形・同一シリーズ巻重複集約）                                                    |
| `src/providers/metadata/anilistMetadataClient.ts`        | Layer 1 (Provider) | AniList GraphQL API クライアント（ネタバレタグ除外・`rank >= 60` 抽出・主要ジャンル/タグ日本語辞書変換・連載状況正規化・既刊巻数抽出）                                     |
| `src/providers/metadata/googleBooksMetadataClient.ts`    | Layer 1 (Provider) | Google Books API クライアント（任意 API キー付与対応・HTML 除去あらすじ抽出・キー未設定時 `429`/`403` リトライ抑止即時失敗）                                               |
| `src/storage/repositories/metadataSettingsRepository.ts` | Layer 3 (Storage)  | `syncMeta['metadataSettingsJson']`（`{ version: 1, googleBooksApiKey: string \| null }`）の FIFO 直列化・破損自動修復付き永続化リポジトリ                                  |

---

## 2. `MetadataHttpClient`（CORS 回避 HTTP 抽象・`src/bridges/http/`）

### 2.1 `CapacitorHttp.enabled: false` 厳守と環境別切替

1. **`capacitor.config.ts` の絶対不変制約**:
   - `plugins.CapacitorHttp.enabled` は常に **`false`** を維持し、Worker / WebView 標準 `fetch` の Zero-Copy `ArrayBuffer` ストリーミングを保護する（[architecture.md §4.1](../architecture.md#41-capacitorhttpenabled-false-の絶対維持zero-copy-保護)）。
   - `CapacitorMetadataHttpClient` は `@capacitor/core` から `CapacitorHttp` を直接インポートし、`CapacitorHttp.request(...)` のみを明示的に呼び出すことで Android ネイティブ HTTP 層経由の CORS 回避を実現する。
2. **プラットフォーム別 DI 切替（`ServiceProvider`）**:
   - `Capacitor.isNativePlatform() === true`（Android 実機）では `CapacitorMetadataHttpClient` を注入する。
   - それ以外の環境（Web ブラウザ・Vitest・Storybook・Playwright IT）では `MockMetadataHttpClient` を既定注入し、`NFR-05`（外部通信ゼロ・ゼロコンフィグ PASS）を完全維持する。

### 2.2 型契約とエラーマッピング

```ts
export type MetadataHttpMethod = "GET" | "POST";

export interface MetadataHttpRequest {
  readonly url: string;
  readonly method: MetadataHttpMethod;
  readonly headers?: Readonly<Record<string, string>>;
  /** POST 時の JSON 文字列ボディ */
  readonly body?: string;
  /** 接続・読取タイムアウト（ms、既定 10_000） */
  readonly timeoutMs?: number;
  readonly signal?: AbortSignal;
}

export interface MetadataHttpResponse {
  readonly status: number;
  readonly url: string;
  readonly headers: Readonly<Record<string, string>>;
  /** テキスト正規化済みのレスポンス本体（XML / JSON 文字列） */
  readonly bodyText: string;
}

export type MetadataHttpErrorCode =
  | "TIMEOUT"
  | "RATE_LIMITED"
  | "SERVER_ERROR"
  | "CLIENT_ERROR"
  | "NETWORK_ERROR"
  | "ABORTED";

export interface MetadataHttpClient {
  request(options: MetadataHttpRequest): Promise<MetadataHttpResponse>;
}
```

- **既定タイムアウト・ヘッダ・`AbortSignal`**:
  - `DEFAULT_METADATA_HTTP_TIMEOUT_MS = 10_000`（10 秒）。
  - `User-Agent` が未指定の場合、`ExLibris/${APP_VERSION} (Android; ComicReader)` を既定付与する。
  - `CapacitorHttp.request` 呼び出し時は `responseType: "text"`、`connectTimeout: timeoutMs`、`readTimeout: timeoutMs` を設定し、`options.signal` の `abort` と `Promise.race` で競合させる（完了・失敗時は必ず `finally` でイベントリスナーを解除する）。既に `signal.aborted === true` の場合は通信を開始せず即座に `MetadataHttpError("ABORTED")` を送出する。
- **レスポンス本体正規化**:
  - `CapacitorHttp` は `Content-Type: application/json` 応答を自動的にオブジェクトへパースして返す場合があるため、`response.data` が `string` ならそのまま、`null`/`undefined` なら `""`、オブジェクトなら `JSON.stringify(response.data)` へ正規化して `bodyText` とする。
- **ステータスコード ＆ `Retry-After` 解析契約**:
  - `2xx`（`200 <= status < 300`）は正常応答として `MetadataHttpResponse` を返す。
  - `429`: `MetadataHttpError("RATE_LIMITED", { httpStatus: 429, retryAfterMs, isRetryable: true })`。`Retry-After` ヘッダ（大小文字非区別）が非負整数秒なら `seconds * 1000`、RFC 7231 HTTP-date なら `Math.max(0, Date.parse(value) - now())` を抽出し、`0 <= retryAfterMs <= 30_000` にクランプする（不正・未設定時は `undefined`）。
  - `5xx`（`status >= 500`）: `MetadataHttpError("SERVER_ERROR", { httpStatus: status, isRetryable: true })`。
  - その他 `4xx`（`400 <= status < 500`, `status !== 429`）: `MetadataHttpError("CLIENT_ERROR", { httpStatus: status, isRetryable: false })`。
  - ネイティブタイムアウト例外（メッセージに `timeout` / `timed out` を含む）: `MetadataHttpError("TIMEOUT", { isRetryable: true })`。
  - その他ネットワーク断例外: `MetadataHttpError("NETWORK_ERROR", { isRetryable: true })`。
- **機密マスク（`AC-MD-06`）**:
  - `MetadataHttpError` の `url` / `message` および診断ログ出力（`diagnosticLogger.warn` / `error`）は、すべて [diagnosticLogger.ts](../../../src/diagnostics/diagnosticLogger.ts) の `redactSensitiveText` を経由させ、`?key=...` や `api_key=...`、`Bearer ...`、`ya29.*` を必ず `[REDACTED]` に置換する（エラーインスタンス保持の `url` 自体もマスク済み URL を保持し、未処理例外時にも平文 API キーが露出しないようにする）。

---

## 3. レート制御・リトライ・閲覧最優先プリエンプション（`MetadataRequestController`）

### 3.1 プロバイダ別定数（`METADATA_RATE_LIMITS`）

| 定数 / プロバイダ                 | 設定値              | 設計根拠                                                                   |
| :-------------------------------- | :------------------ | :------------------------------------------------------------------------- |
| `ndl` 最小リクエスト間隔          | `1_000` ms (1 秒)   | NDL サーチへの過負荷回避（連続自動照会時のマナー制御）                     |
| `anilist` 最小リクエスト間隔      | `2_000` ms (2 秒)   | AniList 実運用 30 req/min 劣化制限（2 秒/件）への安全マージン              |
| `google-books` 最小リクエスト間隔 | `1_000` ms (1 秒)   | Google Books API バースト制限回避                                          |
| 既定タイムアウト                  | `10_000` ms (10 秒) | モバイル回線でのハング防止と応答性バランス                                 |
| 最大自動リトライ回数              | `2` 回              | 初回含め最大 3 回試行（`429`・`5xx`・`TIMEOUT`・`NETWORK_ERROR` 対象）     |
| 指数バックオフ基準待機時間        | `1_000` ms          | `1_000ms → 2_000ms`（`Retry-After` 指定時はそちらを優先、上限 `30_000ms`） |

### 3.2 直列間隔制御・リトライ例外・`pause("reader")` 契約

1. **プロバイダ別直列キュー ＆ 最小間隔制御**:
   - プロバイダ ID（`"ndl" | "anilist" | "google-books"`）ごとに独立した直列実行キューと最終通信完了時刻 `lastCompletedAt` を保持し、同一プロバイダへの連続リクエストは最小間隔（`1s` / `2s` / `1s`）を空けて実行する（異なるプロバイダ同士は並列実行可能）。
   - リトライ可否オプション `shouldRetry?: (error: MetadataHttpError, attempt: number) => boolean` を受け取り、`GoogleBooksMetadataClient` は **API キー未設定時の `429` / `403` を `false`（リトライ抑止・即時失敗）** と指定できる。
2. **リーダー閲覧最優先プリエンプション（`pause("reader")` / `resume("reader")`）**:
   - `MetadataRequestGate` は一時停止理由集合 `pauseReasons: Set<MetadataPauseReason>`（`v0.3 [1/4]` では `"reader"`）を保持する。
   - `AppShell`（`src/App.tsx`）の `useLayoutEffect` で `route.name === "reader-local" || route.name === "reader-volume"` を検知した瞬間（および `BookshelfPage` / `SeriesDetailPage` の遷移ハンドラから）`metadataRequestController.pause("reader")` を同期呼び出しする。
   - `pause("reader")` 発火時は、現在実行中・待機中（レート間隔待機およびリトライバックオフ待機含む）の全リクエストの内部 `AbortController.abort()` を即時発火し、進行中通信を `MetadataHttpError("ABORTED")` で中断する。
   - `isPaused() === true` の間に新規リクエストが到着した場合も、外部通信を行わず即座に `MetadataHttpError("ABORTED")` を返してリーダー Fast-Path の帯域を 100% 保護する。
   - 非リーダー画面へ復帰した際は `metadataRequestController.resume("reader")` で一時停止を解除する。
3. **テスト初期化契約（`resetForTest()`）**:
   - `MetadataRequestController` は `resetForTest(): void` を提供し、全進行中リクエストの内部 `AbortController.abort()`・プロバイダ別 `lastCompletedAt`・直列キュー参照・`pauseReasons` 集合を初期状態へ戻す。`ServiceProvider` の `window.__exLibrisServices.resetTestDb()` から `mockMetadataHttpClient?.reset()` とあわせて一括呼び出しする。

---

## 4. 公開書誌 API 3 種クライアント仕様（`src/providers/metadata/`）

### 4.1 共通データモデル（`MetadataCandidate`）

```ts
export type MetadataProviderId = "ndl" | "anilist" | "google-books";

export interface MetadataSearchQuery {
  readonly title: string;
  readonly authors?: readonly string[];
  /** 返却候補上限（既定 5、1〜20 にクランプ） */
  readonly maxResults?: number;
  readonly signal?: AbortSignal;
}

export interface MetadataCandidate {
  readonly provider: MetadataProviderId;
  readonly externalId: string;
  readonly title: string;
  readonly titleReading: string | null;
  readonly authors: readonly string[];
  readonly publisher: string | null;
  readonly label: string | null;
  readonly tags: readonly string[];
  readonly synopsis: string | null;
  readonly publicationStatus: PublicationStatus;
  readonly knownTotalVolumes: number | null;
  readonly isbn?: string | null;
}

export interface MetadataProviderClient {
  readonly providerId: MetadataProviderId;
  search(query: MetadataSearchQuery): Promise<readonly MetadataCandidate[]>;
}
```

- **空クエリ早期リターン**: すべてのクライアントは `query.title.trim().length === 0` の場合、HTTP 通信を行わず即座に空配列 `[]` を返す。

### 4.2 NDL サーチクライアント（`NdlMetadataClient` / OpenSearch XML）

1. **エンドポイント ＆ パラメータ**:
   - `GET https://ndlsearch.ndl.go.jp/api/opensearch`
   - クエリパラメータ:
     - `title`: トリム済み検索タイトル
     - `creator`: `query.authors?.[0]` が非空の場合のみ付与
     - `dpid=iss-ndl-opac`（国立国会図書館蔵書に絞り込み、データ品質・利用条件を統一）
     - `mediatype=books`（図書に限定）
     - `cnt`: `Math.min(50, Math.max(10, maxResults * 4))`（複数巻のシリーズ集約を見込んだ取得件数）
2. **純粋 TS XML 解析（`xmlParser.ts`）**:
   - ブラウザ `DOMParser` や外部 XML ライブラリに依存せず、`<item>...</item>` ブロックから以下の要素を抽出する（XML 実体参照および CDATA セクションを安全にデコード）：
     - `<title>` / `<dc:title>`: タイトル原文
     - `<dcndl:titleTranscription>`: タイトル読み仮名原文
     - `<dc:creator>`（複数可）: 著者名原文
     - `<dc:publisher>`: 出版社名
     - `<dcndl:seriesTitle>`: レーベル・叢書名
     - `<dc:identifier xsi:type="dcndl:NDLBibID">`（優先）および `<guid>` / `<link>`: `externalId`
     - `<dc:identifier xsi:type="dcndl:ISBN">`: `isbn`（ハイフン除去・正規化）
3. **正規化 ＆ 同一シリーズ巻重複集約**:
   - **タイトル整形**: 末尾の巻数表記（例: ` 1`, ` 第01巻`, ` (1)`, ` = ...` 等）を除去してシリーズ代表タイトルを抽出する。
   - **読み仮名正規化（`titleReading`）**: `<dcndl:titleTranscription>` に対し NFKC 正規化 → カタカナ（`ァ`〜`ヶ`）をひらがな（コードポイント `- 0x60`）へ変換 → 巻数読み表記（末尾の数字や `だい1かん` 等）・不要記号を整理 → ASCII 小文字化・連続空白整理を行い、[db-schema.md §3.5](../db-schema.md#35-series作品シリーズ--v02) のひらがな統一規約に適合させる（空文字時は `null`）。
   - **著者整形（`authors`）**: NDL 特有の `, 1975-` や `, 生年-没年`、末尾の役割語（`著`, `作`, `画`, `原作`, `漫画`, `作画`, `絵`, `[著]` 等）、`姓, 名` の区切りカンマを整形して自然な表示名へ正規化し、重複排除する。
   - **レーベル整形（`label`）**: `<dcndl:seriesTitle>` から末尾の巻号・セミコロン以降（例: `ジャンプコミックス ; 1` → `ジャンプコミックス`）を除去する。
   - **シリーズ集約**: [filename-parser.md §3.1](filename-parser.md#31-normalizeseriestitlekeytitle-string-stringシリーズ自動名寄せキー) の `normalizeSeriesTitleKey(seriesTitle)` をキーとして同一シリーズの複数巻レコードを 1 候補へ集約する。先頭出現順を維持しつつ、後続巻にしかない `titleReading` / `publisher` / `label` / `authors` / `isbn` を補完マージし、上位 `maxResults` 件を返却する。

### 4.3 AniList クライアント（`AnilistMetadataClient` / GraphQL）

1. **エンドポイント ＆ GraphQL クエリ**:
   - `POST https://graphql.anilist.co`（`Content-Type: application/json`, `Accept: application/json`）
   - GraphQL クエリ変数: `{ search: trimmedTitle, perPage: maxResults }`
   - 取得フィールド: `Page(page: 1, perPage: $perPage) { media(search: $search, type: MANGA, sort: SEARCH_MATCH) { id title { native romaji english } status volumes genres tags { name rank isMediaSpoiler } staff(perPage: 10) { edges { role node { name { native full } } } } } }`
   - **応答エラー・異常 JSON 分類契約**:
     - HTTP `404 Not Found` 応答は該当なし `[]` として安全に返す。
     - HTTP `2xx` 応答の `bodyText` が JSON パース失敗または非プレーンオブジェクトの場合は診断ログ記録の上で `MetadataHttpError("SERVER_ERROR", { httpStatus: response.status, isRetryable: false })` を送出する。
     - レスポンス JSON に非空 `errors` 配列が含まれ `data?.Page?.media` が欠落している場合は診断ログ記録の上で、`errors` 要素の `status` に `429` を含むなら `MetadataHttpError("RATE_LIMITED", { httpStatus: 429, isRetryable: true })`、`status >= 500` を含むなら `MetadataHttpError("SERVER_ERROR", { httpStatus: maxStatus, isRetryable: true })`、それ以外は `MetadataHttpError("CLIENT_ERROR", { httpStatus: firstStatus ?? 400, isRetryable: false })` を送出する。
2. **正規化規約**:
   - `externalId`: `String(media.id)`
   - `title`: `media.title.native || media.title.romaji || media.title.english`（すべて空の不正要素はスキップ）
   - `authors`: `staff.edges` から `Story` / `Art` / `Original Creator` 系（該当なし時は全 `staff.edges`）を対象に `node.name.native || node.name.full` を抽出して重複排除する。
   - `publicationStatus`:
     - `"RELEASING"` / `"HIATUS"` → `"ongoing"`
     - `"FINISHED"` / `"CANCELLED"` → `"completed"`
     - その他（`"NOT_YET_RELEASED"` / `null` / 未知値）→ `"unknown"`
   - `knownTotalVolumes`: `Number.isSafeInteger(media.volumes) && media.volumes > 0 ? media.volumes : null`
   - `tags`:
     - `media.genres` ＋ `media.tags` のうち **`isMediaSpoiler !== true && rank >= 60`** を満たすタグ名を収集する。
     - 主要ジャンル・タグ日本語辞書（`Action` → `アクション`, `Adventure` → `冒険`, `Comedy` → `コメディ`, `Drama` → `ドラマ`, `Ecchi` → `お色気`, `Fantasy` → `ファンタジー`, `Horror` → `ホラー`, `Mahou Shoujo` → `魔法少女`, `Mecha` → `メカ`, `Music` → `音楽`, `Mystery` → `ミステリー`, `Psychological` → `心理`, `Romance` → `恋愛`, `Sci-Fi` → `SF`, `Slice of Life` → `日常`, `Sports` → `スポーツ`, `Supernatural` → `超常現象`, `Thriller` → `サスペンス`, `Shounen` → `少年`, `Seinen` → `青年`, `Shoujo` → `少女`, `Josei` → `女性`, `Isekai` → `異世界`, `School` → `学園`, `Historical` → `歴史`, `Martial Arts` → `格闘`, `Super Power` → `異能`, `Demons` → `悪魔`, `Magic` → `魔法`, `Military` → `ミリタリー`, `Detective` → `探偵`, `Survival` → `サバイバル`, `Time Manipulation` → `タイムリープ`, `Iyashikei` → `癒やし系`, `Tragedy` → `悲劇`, `Parody` → `パロディ` 等）で日本語へ変換し、辞書外タグは元の英語名を保持したまま順序維持で重複排除する。
   - `titleReading`: `null`、`publisher`: `null`、`label`: `null`、`synopsis`: `null`（AniList は主に英語あらすじのため、`synopsis` は Google Books 担当とする）。

### 4.4 Google Books クライアント（`GoogleBooksMetadataClient` / REST JSON）

1. **エンドポイント ＆ パラメータ**:
   - `GET https://www.googleapis.com/books/v1/volumes`
   - クエリパラメータ:
     - `q`: `intitle:${trimmedTitle}`（`query.authors?.[0]` が非空なら `intitle:${trimmedTitle} inauthor:${firstAuthor}`）
     - `langRestrict=ja`
     - `printType=books`
     - `maxResults`: `Math.min(20, Math.max(1, maxResults))`
     - `key`: `MetadataSettingsRepository`（または注入プロバイダ関数 `getApiKey()`）が非空の任意 API キーを返した場合のみ付与する（未設定時はキーレスで送信）。
2. **共有クォータ `429`/`403` 時の即時失敗・エラー正規化ポリシー**:
   - キーレス動作時（`hasApiKey === false`）は、`MetadataRequestController` の `shouldRetry` で `error.httpStatus === 429 || error.httpStatus === 403` のリトライを抑止した上で、`GoogleBooksMetadataClient` 側で同エラーを捕捉し、共有プロジェクトクォータ枯渇として明示的に **`MetadataHttpError("RATE_LIMITED", { httpStatus: error.httpStatus, url: error.url, retryAfterMs: error.retryAfterMs, isRetryable: false })`** へ正規化して再送出する（後続 `#124` の自動名寄せオーケストレータが NDL / AniList の結果だけで遅延なく処理継続できるようにする）。
   - 任意 API キー設定時（`hasApiKey === true`）は通常の `429`/`5xx` 最大 2 回バックオフを適用する。
   - HTTP `2xx` 応答の `bodyText` が JSON パース失敗または非プレーンオブジェクトの場合は診断ログ記録の上で `MetadataHttpError("SERVER_ERROR", { httpStatus: response.status, isRetryable: false })` を送出する。
3. **正規化規約**:
   - `items` 未存在または空配列の場合は `[]` を返す。
   - `externalId`: `item.id`
   - `title`: `volumeInfo.title`（空の要素はスキップ）
   - `authors`: `volumeInfo.authors` のトリム・重複排除配列
   - `publisher`: `volumeInfo.publisher`（空時は `null`）
   - `synopsis`: `stripHtmlToPlainText(volumeInfo.description)`（`<br>` / `</p>` / `</div>` を改行へ変換し、その他 HTML タグ除去、HTML 実体参照デコード、3 連続以上改行の圧縮・前後トリムを実施。空時は `null`）
   - `isbn`: `volumeInfo.industryIdentifiers` から `ISBN_13` を優先、なければ `ISBN_10` を採用（ハイフン除去）。
   - `titleReading`: `null`、`label`: `null`、`tags`: `[]`、`publicationStatus`: `"unknown"`、`knownTotalVolumes`: `null`。

---

## 5. Google Books 任意 API キー永続化契約（`MetadataSettingsRepository`）

- 保存先: Dexie `syncMeta` テーブルのキー **`'metadataSettingsJson'`**（端末ローカル固有、`appDataFolder` 同期対象外）。
- 保存 JSON 形式: `{ version: 1, googleBooksApiKey: string | null }`。
- 提供メソッド（内部 Promise キューで FIFO 直列化）:
  - `getSettings(): Promise<MetadataSettings>`（未保存時は `{ googleBooksApiKey: null }`。JSON 破損・非プレーンオブジェクト・非文字列/不正型時は破損レコードを `syncMeta` から自動削除して `{ googleBooksApiKey: null }` へフォールバック）
  - `saveGoogleBooksApiKey(apiKey: string): Promise<MetadataSettings>`（前後空白トリム。空文字の場合は `clearGoogleBooksApiKey()` と同等に `null` として保存）
  - `clearGoogleBooksApiKey(): Promise<MetadataSettings>`（`googleBooksApiKey: null` で保存またはキー削除）
- UI 上でのマスク保護規約: 保存済みキーは平文・部分文字列（末尾数文字等）を一切 DOM や入力欄へ露出せず、固定文言の状態バッジ **`"設定済み（マスク保護）"`**（未設定時は `"未設定（キーレス）"`）と保存成功時の入力欄即時クリア、および「キーを削除」導線で安全に管理する。

---

## 6. 受け入れ条件（`AC-MD-xx`）

|   AC ID    | 受け入れ条件                                                                                                                                                                                                                                                                                                                                            |
| :--------: | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `AC-MD-01` | `capacitor.config.ts` の `CapacitorHttp.enabled: false` を維持したまま、`CapacitorMetadataHttpClient` が `CapacitorHttp.request()` で GET/POST 実行・タイムアウト・`AbortSignal`・`Retry-After` 解析・エラー分類を行い、Web/テスト環境は `MockMetadataHttpClient` 自動フォールバックで外部通信ゼロ（`NFR-05`）を維持する。                              |
| `AC-MD-02` | `NdlMetadataClient` が OpenSearch XML（`DOMParser` 非依存純粋 TS パーサー）からタイトル・ひらがな正規化済み `titleReading`・生没年/役割整形済み `authors`・`publisher`・`label`・`externalId`（NDL 書誌 ID）/`isbn` を抽出し、同一シリーズの複数巻を 1 候補へ集約できる。                                                                               |
| `AC-MD-03` | `AnilistMetadataClient` が GraphQL POST で MANGA 検索し、ネタバレタグ除外・`rank >= 60` 抽出・主要ジャンル/タグ日本語辞書変換、`RELEASING`/`HIATUS` → `'ongoing'`・`FINISHED`/`CANCELLED` → `'completed'` 変換、`knownTotalVolumes`・`externalId`（AniList メディア ID）抽出、および GraphQL `errors`/不正 JSON の決定論的分類を行える。                |
| `AC-MD-04` | `GoogleBooksMetadataClient` が `volumes` API（任意 API キー付与対応）からタイトル・著者・出版社・HTML 除去済みプレーンテキスト `synopsis`・`externalId`（Google Books ボリューム ID）/`isbn` を抽出でき、キー未設定時の `429`/`403` はリトライせず `MetadataHttpError("RATE_LIMITED", { isRetryable: false })` として即時失敗する。                     |
| `AC-MD-05` | `MetadataRequestController` がプロバイダ別最小間隔制御（NDL/Google Books `1s`・AniList `2s`）、既定 `10s` タイムアウト、`429`（`Retry-After` 優先）/ `5xx` 最大 2 回指数バックオフ、および `pause("reader")` 時の進行中リクエスト即時 `abort()`・新規遮断を実行でき、`AppShell` `useLayoutEffect` およびリーダー遷移ハンドラと同期連動する。            |
| `AC-MD-06` | `MetadataHttpError` および診断ログ（`diagnosticLogger`）に URL クエリ `key=...`・ヘッダ・エラー詳細が渡されても、API キー等の機密は必ず `[REDACTED]` へマスクされ平文が一切残らない。                                                                                                                                                                   |
| `AC-MD-07` | Dexie `version(4)` で `driveSyncRoots` に `metadataFetchEnabled: 0 \| 1` および `collections` / `seriesCollections` が加算定義され、`version(3)` 既存データからのアップグレード時に既存行へ `metadataFetchEnabled: 1` が補完（`updatedAt` 非汚染）され、`DriveSyncRootsRepository.setMetadataFetchEnabled` が FIFO 直列化＋`updatedAt` 更新で動作する。 |
| `AC-MD-08` | `MetadataSettingsRepository` が `syncMeta['metadataSettingsJson']` へ Google Books 任意 API キーを FIFO 直列化で保存・削除・取得でき、破損レコード時は自動削除して `null` へ安全フォールバックする。                                                                                                                                                    |
| `AC-MD-09` | `SCR-04`（`/settings`）でルートフォルダ行ごとに「同期: 有効/無効」と「書誌連携: ON/OFF」を独立切替でき、かつ `MetadataProviderSection` で Google Books 任意 API キーの保存（入力欄クリア）・`"設定済み（マスク保護）"` 表示・削除ができる（未連携時ローカル操作可・Drive 同期中 `disabled`・保存中優先度 1 ブロック）。                                 |
| `AC-MD-10` | `src/bridges/http/`, `src/providers/metadata/`, `src/storage/`, `src/features/settings/` の全対象モジュールが実通信ゼロのローカルフィクスチャ単体テスト（C0/C1/Functions/Lines 100%）および 1280px/375px VRT を PASS する。                                                                                                                             |
