---
type: spec-provider
title: "公開書誌 API クライアント ＆ CORS 回避 HTTP ブリッジ仕様書（NDLサーチ / AniList / Google Books）"
description: "CapacitorHttp.enabled: false を維持した MetadataHttpClient 抽象、URL クエリ除去サニタイズ、プロバイダ別レート制御・段階的クールダウン・ジッタ・ログ集約・SCR-03 閲覧優先プリエンプション、NDLサーチ OpenSearch XML・AniList GraphQL・Google Books API の3種クライアント、および Google Books 任意 API キー端末ローカル保存契約の正本"
status: "Approved"
updated: "2026-12-31"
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
    circuit-breaker,
    offline,
    preemption,
    redaction,
    enrichment,
    matching,
    v0.3,
    v0.5,
    v0.8,
  ]
related_specs:
  - docs/index.md
  - docs/specs/requirements.md
  - docs/specs/architecture.md
  - docs/specs/db-schema.md
  - docs/specs/screen-transitions.md
  - docs/specs/features/bookshelf.md
  - docs/specs/features/series-detail.md
  - docs/specs/features/reader.md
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
  - src/providers/metadata/metadataMatcher.test.ts
  - src/providers/metadata/MetadataEnrichmentSchedulerCore.test.ts
  - src/shared/sync/metadataEnrichmentStateStore.test.ts
  - src/diagnostics/diagnosticLogger.test.ts
  - src/storage/db.test.ts
  - src/storage/repositories/driveSyncRootsRepository.test.ts
  - src/storage/repositories/metadataSettingsRepository.test.ts
  - src/storage/repositories/seriesRepository.test.ts
  - src/app/ServiceProvider.test.tsx
  - src/App.test.tsx
  - src/features/bookshelf/BookshelfPage.test.tsx
  - src/features/series-detail/MetadataSearchModal.test.tsx
  - src/features/series-detail/SeriesDetailPage.test.tsx
  - src/features/series-detail/SeriesMetadataEditModal.test.tsx
  - src/features/settings/SettingsPage.test.tsx
  - src/features/settings/DriveSyncRootsSection.test.tsx
  - src/features/settings/MetadataProviderSection.test.tsx
  - test/it/settings-oauth.spec.ts
  - test/it/metadata-enrichment.spec.ts
---

# 公開書誌 API クライアント ＆ CORS 回避 HTTP ブリッジ仕様書（NDLサーチ / AniList / Google Books）

本ドキュメントは、ExLibris における公開書誌 API 連携基盤（Layer 4 Bridge `src/bridges/http/` および Layer 1 Provider `src/providers/metadata/`）のインターフェース契約、CORS 回避通信方針、URL クエリ除去サニタイズ、プロバイダ別レート制限・リトライ・段階的クールダウン・ログ集約・閲覧最優先プリエンプション、3 種 API（NDL サーチ / AniList / Google Books）のリクエスト・正規化仕様、書誌自動名寄せ・統合マージ・バックグラウンド補完スケジューラ仕様、および受け入れ条件（`AC-MD-01`〜`AC-MD-17`）の正本（Single Source of Truth）です。

---

## 1. モジュール構成とレイヤー責務境界

| モジュールパス                                              |      レイヤー      | 責務                                                                                                                                                                                                                                                                                                     |
| :---------------------------------------------------------- | :----------------: | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/bridges/http/types.ts`                                 |  Layer 4 (Bridge)  | `MetadataHttpMethod`, `MetadataHttpRequest`（`suppressErrorLog` 含む）, `MetadataHttpResponse`, `MetadataHttpErrorCode`, `MetadataHttpClient` 等の純粋型定義                                                                                                                                             |
| `src/bridges/http/metadataHttpErrors.ts`                    |  Layer 4 (Bridge)  | 型付き HTTP エラー `MetadataHttpError`（`code`, `httpStatus`, `retryAfterMs`, `url`, `isRetryable`）、`sanitizeMetadataUrl`（`origin + pathname` 正規化・テキスト内 URL クエリ除去）、および `Retry-After` 解析純関数（上限 `600_000ms`）                                                                |
| `src/bridges/http/capacitorMetadataHttpClient.ts`           |  Layer 4 (Bridge)  | Android 実機専用の `CapacitorHttp.request()` 明示アダプタ（`CapacitorHttp.enabled: false` 維持・タイムアウト・`AbortSignal` 競合・`sanitizeMetadataUrl` 適用・`suppressErrorLog` 協調）                                                                                                                  |
| `src/bridges/http/mockMetadataHttpClient.ts`                |  Layer 4 (Bridge)  | Web / Vitest / Storybook / Playwright IT 既定の決定論的モッククライアント（`NFR-05` 外部通信ゼロ・URL 完全一致／正規表現ルーティング・タイムアウト/`AbortSignal` 再現）                                                                                                                                  |
| `src/providers/metadata/types.ts`                           | Layer 1 (Provider) | `MetadataProviderId`, `MetadataSearchQuery`（`bypassCooldown` 含む）, `MetadataCandidate`, `MergedMetadataCandidate`, `MetadataProviderCooldownState`, `MetadataEnrichmentScheduler` 等の純粋型                                                                                                          |
| `src/providers/metadata/metadataRequestController.ts`       | Layer 1 (Provider) | プロバイダ別最小間隔（NDL `3s`・AniList `2.5s`・Google Books キーあり `1.5s`/キーレス `2s`）、タイムアウト（NDL `15s`・他 `10s`）、最大 1 回リトライ＋±20% ジッタ、段階的クールダウン（`1分→3分→10分` / キーレス GB `15分`）、手動バイパス、`[metadata-http]` ログ集約、`pause("reader")` 即時 `abort()` |
| `src/providers/metadata/xmlParser.ts`                       | Layer 1 (Provider) | 新規 npm 追加・`DOMParser` 非依存の純粋 TS 軽量 XML パーサー（名前空間タグ・属性・CDATA・実体参照デコード）および `stripHtmlToPlainText` HTML 除去純関数                                                                                                                                                 |
| `src/providers/metadata/ndlMetadataClient.ts`               | Layer 1 (Provider) | 国立国会図書館サーチ OpenSearch XML クライアント（ひらがな読み仮名正規化・著者生没年/役割整形・同一シリーズ巻重複集約）                                                                                                                                                                                  |
| `src/providers/metadata/anilistMetadataClient.ts`           | Layer 1 (Provider) | AniList GraphQL API クライアント（ネタバレタグ除外・`rank >= 60` 抽出・主要ジャンル/タグ日本語辞書変換・連載状況正規化・既刊巻数抽出）                                                                                                                                                                   |
| `src/providers/metadata/googleBooksMetadataClient.ts`       | Layer 1 (Provider) | Google Books API クライアント（任意 API キー付与・キー変化時クールダウン自動解除・HTML 除去あらすじ抽出・キーレス `429`/`403` 即時失敗＋15分非ブロッキングクールダウン連携）                                                                                                                             |
| `src/providers/metadata/metadataMatcher.ts`                 | Layer 1 (Provider) | 厳格タイトル照合・プロバイダ内最良候補選出・3 API 優先マージ（`title` 非変更自動補完パッチ）・手動再検索向け 3 API 並列検索（`bypassCooldown: true`）＆統合候補グルーピング純関数群                                                                                                                      |
| `src/providers/metadata/MetadataEnrichmentSchedulerCore.ts` | Layer 1 (Provider) | 独立バックグラウンド書誌自動補完スケジューラ（書誌連携 ON ルート抽出・`not_found` 収束・主要プロバイダクールダウン待機＆不完全 `resolved` 保護・連続 `NETWORK_ERROR` 早期停止・`reader`/`drive-sync`/`storage-maintenance`/`offline`/`test-harness` プリエンプション）                                   |
| `src/shared/sync/metadataEnrichmentStateStore.ts`           |    Layer 4 (UI)    | `SCR-04` 向け書誌自動補完進捗スナップショット（`phase`, `totalCount`, `resolvedCount`, `pendingCount`, `notFoundCount`, `lockedCount` 等）を保持する Zustand ストア                                                                                                                                      |
| `src/storage/repositories/metadataSettingsRepository.ts`    | Layer 3 (Storage)  | `syncMeta['metadataSettingsJson']`（`{ version: 1, googleBooksApiKey: string \| null }`）の FIFO 直列化・破損自動修復付き永続化リポジトリ                                                                                                                                                                |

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
  /**
   * true の場合、HTTP クライアント自身による個別失敗診断ログ出力を抑止し、
   * 上位 MetadataRequestController の集約ログに委譲する（既定 false）。
   */
  readonly suppressErrorLog?: boolean;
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
  - `429`: `MetadataHttpError("RATE_LIMITED", { httpStatus: 429, retryAfterMs, isRetryable: true })`。`Retry-After` ヘッダ（大小文字非区別）が非負整数秒なら `seconds * 1000`、RFC 7231 HTTP-date なら `Math.max(0, Date.parse(value) - now())` を抽出し、`0 <= retryAfterMs <= 600_000`（`MAX_RETRY_AFTER_MS = 600_000`、最大 10 分）にクランプする（不正・未設定時は `undefined`）。
  - `5xx`（`status >= 500`）: `MetadataHttpError("SERVER_ERROR", { httpStatus: status, isRetryable: true })`。
  - その他 `4xx`（`400 <= status < 500`, `status !== 429`）: `MetadataHttpError("CLIENT_ERROR", { httpStatus: status, isRetryable: false })`。
  - ネイティブタイムアウト例外（メッセージに `timeout` / `timed out` を含む）: `MetadataHttpError("TIMEOUT", { isRetryable: true })`。
  - その他ネットワーク断例外: `MetadataHttpError("NETWORK_ERROR", { isRetryable: true })`。
- **URL クエリ完全除去 ＆ 機密マスク（`AC-MD-06` / `#317`）**:
  - 共有純関数 `sanitizeMetadataUrl(rawUrl: string): string` は、有効な `http:`/`https:` URL からクエリ・フラグメントを完全除去して **`origin + pathname` のみ**（例: `https://ndlsearch.ndl.go.jp/api/opensearch`, `https://www.googleapis.com/books/v1/volumes`）へ正規化する。`URL` パース不可文字列は `?` / `#` 以降を切り落とした上で `redactSensitiveText` を適用する。
  - 共有純関数 `sanitizeMetadataDiagnosticText(input: string): string` は、テキスト中に埋め込まれた `https?://...` URL からクエリ・フラグメントを除去した上で [diagnosticLogger.ts](../../../src/diagnostics/diagnosticLogger.ts) の `redactSensitiveText` を適用する。
  - `MetadataHttpError` コンストラクタは `options.url` に `sanitizeMetadataUrl`、`message` に `sanitizeMetadataDiagnosticText` を必ず適用する。これにより、API キー（`?key=...` / `api_key=...` / `Bearer ...` / `ya29.*`）だけでなく、NDL（`title` / `creator`）や Google Books（`q=intitle:...`）の **作品名・著者名クエリも通常館・シークレット館を問わずエラーインスタンス・`providerErrors`・診断ログの全経路から完全に排除** する。
  - `CapacitorMetadataHttpClient` は `options.suppressErrorLog !== true` の場合のみ診断ログへ出力し、出力時は `sanitizeMetadataUrl(options.url)` と `sanitizeMetadataDiagnosticText(rawMessage)` を使用する（`MetadataRequestController` 経由時は `suppressErrorLog: true` を指定してコントローラ側の集約ログへ一本化する）。

---

## 3. レート制御・リトライ・段階的クールダウン・ログ集約・プリエンプション（`MetadataRequestController`）

### 3.1 プロバイダ別定数（`METADATA_RATE_LIMITS` / クールダウン定数）

| 定数 / プロバイダ                             | 設定値                             | 設計根拠                                                                                                                                                          |
| :-------------------------------------------- | :--------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ndl` 最小リクエスト間隔                      | `3_000` ms (3.0 秒)                | NDL サーチ連続アクセス時の `429`・タイムアウト抑制（`#317` で `2.5s` から緩和）                                                                                   |
| `anilist` 最小リクエスト間隔                  | `2_500` ms (2.5 秒)                | AniList 実運用 30 req/min 制限への余裕確保（`#317` で `2.0s` から緩和）                                                                                           |
| `google-books` 最小リクエスト間隔（キーあり） | `1_500` ms (1.5 秒)                | Google Books API キー利用時のバースト制限回避（`#317` で `1.0s` から緩和）                                                                                        |
| `google-books` 最小リクエスト間隔（キーレス） | `2_000` ms (2.0 秒)                | キーレス共有クォータ消費の抑制（`GOOGLE_BOOKS_KEYLESS_MIN_INTERVAL_MS`）                                                                                          |
| プロバイダ別既定タイムアウト                  | NDL: `15_000` ms / 他: `10_000` ms | NDL 応答遅延時の 10 秒タイムアウト多発を緩和（呼び出し側明示指定時はそちらを優先）                                                                                |
| リクエスト内最大自動リトライ回数              | `1` 回                             | 初回含め最大 2 回試行（`429`・`5xx`・`TIMEOUT` のみ対象。`NETWORK_ERROR` は即時リトライせず上位へ委譲して連打防止）                                               |
| 指数バックオフ基準待機時間 ＆ ジッタ          | `429`: `3_000` ms / 他: `1_000` ms | ジッタ ±20%（`METADATA_RETRY_JITTER_RATIO = 0.2`, `random` DI 対応）。リクエスト内待機上限 `30_000ms`                                                             |
| `Retry-After` クールダウン直行閾値            | `> 30_000` ms（上限 `600_000` ms） | `Retry-After` が 30 秒超の場合はリクエスト内リトライをスキップしてプロバイダ別クールダウン（最大 10 分）へ直接移行                                                |
| 主要プロバイダ段階的クールダウン              | 2 連続失敗で `60s → 180s → 600s`   | NDL / AniList / キーあり Google Books 対象。`429`/`TIMEOUT`/`5xx` の 2 連続失敗（または `Retry-After > 30s`）で突入。3 段階超過（4 回目相当）で `exhausted: true` |
| キーレス Google Books クールダウン            | 1 回で `900_000` ms (15 分)        | 共有クォータ枯渇（`429`/`403`）検知後 15 分間通信を抑止（`nonBlocking: true`、API キー保存/変更時に即時解除）                                                     |

### 3.2 直列間隔制御・クールダウン・手動バイパス・ログ集約・`pause("reader")` 契約

1. **プロバイダ別直列キュー ＆ 最小間隔制御**:
   - プロバイダ ID（`"ndl" | "anilist" | "google-books"`）ごとに独立した直列実行キューと最終通信完了時刻 `lastCompletedAt` を保持し、同一プロバイダへの連続リクエストは最小間隔（呼び出し側 `options.minIntervalMs` 指定時はそちらを優先）を空けて実行する（異なるプロバイダ同士は並列実行可能）。
   - リトライ可否オプション `shouldRetry?: (error: MetadataHttpError, attempt: number) => boolean` を受け取り、`GoogleBooksMetadataClient` は **API キー未設定時の `429` / `403` を `false`（リトライ抑止・即時失敗）** かつ `cooldownPolicy: "keyless-quota"` と指定する。
2. **プロバイダ別段階的クールダウン（サーキットブレーカー） ＆ オフライン即時遮断**:
   - **オフライン即時遮断**: `isOnline()` 判定（既定 `typeof navigator === "undefined" || navigator.onLine !== false`、テスト注入可）が `false` の場合は、自動補完・手動検索（`bypassCooldown: true` 含む）を問わず外部通信を行わず即座に `MetadataHttpError("NETWORK_ERROR", "オフラインのため書誌 API リクエストをスキップしました: ...", { url, isRetryable: true })` を送出する（オフライン中の無駄打ち・クールダウン誤計上を防止）。
   - **クールダウン中の即時返却（自動補完）**: 対象プロバイダがクールダウン中（`now() < cooldownUntil`）かつ `options.bypassCooldown !== true` の場合は外部通信を行わず、残余時間 `remainingMs` を `retryAfterMs` に設定した `MetadataHttpError("RATE_LIMITED", ..., { httpStatus: 429, retryAfterMs: remainingMs, url, isRetryable: !cooldown.nonBlocking })` を即座に返す（ログ重複出力なし）。
   - **手動検索バイパス（`options.bypassCooldown === true`）**: `SCR-02` 手動再検索時はクールダウンをスキップして直接試行し、**成功した場合は該当プロバイダのクールダウン・連続失敗カウンタを即座にリセット**する。
   - **クールダウン突入・段階上昇・リセット**:
     - 主要プロバイダ（`cooldownPolicy !== "keyless-quota"`）で `429` / `TIMEOUT` / `5xx` が失敗確定（リクエスト内リトライ消費後または `Retry-After > 30s`）すると連続失敗数 `consecutiveFailures` を加算する。`consecutiveFailures >= 2` または `error.code === "RATE_LIMITED" && (error.retryAfterMs ?? 0) > 30_000` でクールダウン突入とし、段階 `stage`（`1 → 2 → 3`）に応じて `60s / 180s / 600s`（`Retry-After` が長ければ上限 `600s` まで尊重）を設定する。段階 `3`（10 分）のクールダウン消化後の再試行でも連続失敗して 4 回目のクールダウン突入条件を満たした場合は `exhausted: true`（長期障害停止シグナル）をセットする。
     - `cooldownPolicy === "keyless-quota"` の `429` / `403` は 1 回で `nonBlocking: true` な 15 分クールダウンへ突入する（`exhausted` 対象外）。
     - 成功時は連続失敗数・クールダウン・`exhausted` を即座にリセットする。
   - **明示解除 ＆ 状態照会 API**:
     - `clearCooldown(providerId: MetadataProviderId): void`: API キー保存/削除時・手動再同期時などに指定プロバイダのクールダウン・連続失敗数・`exhausted` をクリアする。
     - `clearAllBlockingCooldowns(options?: { readonly includeActive?: boolean }): void`: 既定（`includeActive !== true`）では `exhausted === true` のブロッキングクールダウンのみ解除して該当プロバイダのエラー集約状態もリセットし、アクティブな段階的クールダウン（`stage` / `remainingMs` / `Retry-After`）は保持する。`online` 復帰および `resume("offline")` 時のみ `includeActive: true` でアクティブなブロッキングクールダウンも含めて解除する（キーレス Google Books の 15 分非ブロッキングクールダウンは常に維持し、無意味な再連打を防ぐ）。
     - `getProviderCooldownState(providerId: MetadataProviderId): MetadataProviderCooldownState` / `getBlockingCooldownSummary(): MetadataBlockingCooldownSummary`: スケジューラが主要プロバイダのクールダウン残余時間および `exhausted` 状態を参照する。
3. **`[metadata-http]` 診断ログ集約（ノイズ抑制）**:
   - `MetadataRequestController` は `httpClient.request({ ...request, suppressErrorLog: true })` を呼び出し、`[metadata-http]` スコープの診断ログを集約管理する（URL は常に `sanitizeMetadataUrl` 適用済みの `origin + pathname` のみ）：
     - **初回失敗ログ（`warn`）**: 同一 `providerId + error.code` の連続失敗 1 回目のみ出力し、2 回目以降の同種連続失敗は `suppressedCount` としてメモリ上でカウントして出力を抑止する。
     - **クールダウン突入ログ（`warn`）**: クールダウン開始／段階上昇／`exhausted` 到達時にプロバイダ・エラー種別・待機秒数・段階・抑止件数を含むサマリを 1 行記録する。
     - **復帰サマリログ（`info`）**: 連続失敗またはクールダウン状態から通信成功へ復帰した際、抑止件数 `suppressedCount > 0`（またはクールダウン復帰）であればサマリを 1 行記録してカウンタをリセットする。
4. **リーダー閲覧最優先プリエンプション（`pause("reader")` / `resume("reader")`）**:
   - `MetadataRequestGate` は一時停止理由集合 `pauseReasons: Set<MetadataPauseReason>`（`"reader"`）を保持する。
   - `AppShell`（`src/App.tsx`）の `useLayoutEffect` で `route.name === "reader-local" || route.name === "reader-volume"` を検知した瞬間（および `BookshelfPage` / `SeriesDetailPage` の遷移ハンドラから）`metadataRequestController.pause("reader")` を同期呼び出しする。
   - `pause("reader")` 発火時は、現在実行中・待機中（レート間隔待機およびリトライバックオフ待機含む）の全リクエストの内部 `AbortController.abort()` を即時発火し、進行中通信を `MetadataHttpError("ABORTED")` で中断する。
   - `isPaused() === true` の間に新規リクエストが到着した場合も、外部通信を行わず即座に `MetadataHttpError("ABORTED")` を返してリーダー Fast-Path の帯域を 100% 保護する。
   - 非リーダー画面へ復帰した際は `metadataRequestController.resume("reader")` で一時停止を解除する。
5. **テスト初期化契約（`resetForTest()`）**:
   - `MetadataRequestController` は `resetForTest(): void` を提供し、全進行中リクエストの内部 `AbortController.abort()`・プロバイダ別 `lastCompletedAt`・直列キュー参照・クールダウン状態・ログ集約状態・`pauseReasons` 集合を初期状態へ戻す。`ServiceProvider` の `window.__exLibrisServices.resetTestDb()` から `mockMetadataHttpClient?.reset()` とあわせて一括呼び出しする。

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
  /** true の場合、プロバイダ別クールダウンをバイパスして直接試行する（手動再検索向け） */
  readonly bypassCooldown?: boolean;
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
2. **共有クォータ `429`/`403` 時の即時失敗・非ブロッキングクールダウン・API キー変化時自動解除**:
   - キーレス動作時（`hasApiKey === false`）は、`MetadataRequestController` へ `minIntervalMs: 2_000`、`cooldownPolicy: "keyless-quota"`、`shouldRetry: (error) => error.httpStatus !== 429 && error.httpStatus !== 403` を指定して呼び出す。`429` / `403` が発生した場合はリトライせず即座に **15 分間の非ブロッキングクールダウン** へ移行し、`GoogleBooksMetadataClient` 側で共有プロジェクトクォータ枯渇として **`MetadataHttpError("RATE_LIMITED", { httpStatus: error.httpStatus, url: error.url, retryAfterMs: error.retryAfterMs, isRetryable: false })`** へ正規化して再送出する（自動補完スケジューラが NDL / AniList の結果だけで遅延なく処理継続できるようにする）。
   - 任意 API キー設定時（`hasApiKey === true`）は最小間隔 `1_500ms`、通常の `429`/`5xx`/`TIMEOUT` 最大 1 回リトライ（±20% ジッタ）および主要プロバイダ段階的クールダウン（`1分→3分→10分`）を適用する。
   - **API キー状態変化時のクールダウン自動解除**: `GoogleBooksMetadataClient` は前回照会時の API キー値（または未設定状態）を保持し、キーレス→キーあり・キーあり→キーレス・別キーへの変更を検知した際は通信前に `requestController.clearCooldown("google-books")` を自動実行する（`SettingsPage` での保存・削除成功時にも即時呼び出しする）。
   - HTTP `2xx` 応答の `bodyText` が JSON パース失敗または非プレーンオブジェクトの場合は `sanitizeMetadataUrl(url)` を用いた診断ログ記録の上で `MetadataHttpError("SERVER_ERROR", { httpStatus: response.status, url, isRetryable: false })` を送出する。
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

## 6. 書誌自動名寄せ・3 API 統合マージ・手動再検索グルーピング契約（`metadataMatcher.ts`）

### 6.1 厳格タイトル照合と最良候補選出（誤マッチ防止）

自動補完（バックグラウンド名寄せ）では、同名異作や部分一致の無関係書籍による誤汚染を防ぐため、各プロバイダから返却された候補一覧に対し以下の厳格照合を満たす候補のみを自動採用対象とする：

1. **完全一致（優先度 1）**: `normalizeSeriesTitleKey(candidate.title) === normalizeSeriesTitleKey(series.title)`。
2. **副題除去後一致 ＋ 著者一致（優先度 2）**:
   - 副題区切り（`-`・`：`・`: `・`〜`・`～`・`（`・`(` 以降）を除去して正規化したタイトルキーが `series.title` 側と一致し、**かつ** `series.authors` と `candidate.authors` の双方が非空で、正規化著者名（NFKC・全空白除去・ASCII 小文字化）が 1 名以上一致すること。
3. **プロバイダ内最良候補の決定論的選出（`selectBestAutoCandidate`）**:
   - 上記条件を満たす候補が複数ある場合は、①完全一致 > 副題除去後一致＋著者一致、②著者一致あり > 著者一致なし、③API 応答の先頭出現順、の順で最良 1 件を選出する。条件を満たす候補が 0 件のプロバイダは自動採用なし（`null`）とする。

### 6.2 3 API 優先順位マージ規約（自動補完・手動統合候補共通）

| フィールド          | 優先順位・採用ルール                                                                                                                 |
| :------------------ | :----------------------------------------------------------------------------------------------------------------------------------- |
| `title`             | **自動補完**: 既存 `series.title` を一切変更しない（ファイル名由来タイトル維持）。<br>**手動統合候補**: NDL > AniList > Google Books |
| `titleReading`      | NDL（非空）優先。自動補完で未取得時は既存 `series.titleReading` を維持、手動候補適用時は `generateInitialTitleReading(title)` を生成 |
| `authors`           | NDL（非空）> AniList（非空）> Google Books（非空）>（自動補完時は既存 `series.authors` を維持）                                      |
| `publisher`         | NDL（非空）> Google Books（非空）>（自動補完時は既存維持）                                                                           |
| `label`             | NDL（非空）>（自動補完時は既存維持）                                                                                                 |
| `tags`              | AniList（非空）>（自動補完時は既存維持）                                                                                             |
| `publicationStatus` | AniList（`"unknown"` 以外）>（自動補完時は既存維持）                                                                                 |
| `knownTotalVolumes` | AniList（非 `null`）>（自動補完時は既存維持）                                                                                        |
| `synopsis`          | Google Books（非空）>（自動補完時は既存維持）                                                                                        |
| `externalIds`       | 一致採用されたプロバイダごとに `ndlId` / `anilistId` / `googleBooksId` を設定                                                        |

### 6.3 手動再検索向け 3 API 並列検索・統合候補グルーピング（`searchMergedMetadataCandidates`）

```ts
export interface MergedMetadataCandidate {
  readonly groupKey: string;
  readonly sources: readonly MetadataProviderId[];
  readonly title: string;
  readonly titleReading: string | null;
  readonly authors: readonly string[];
  readonly publisher: string | null;
  readonly label: string | null;
  readonly tags: readonly string[];
  readonly synopsis: string | null;
  readonly publicationStatus: PublicationStatus;
  readonly knownTotalVolumes: number | null;
  readonly externalIds: SeriesExternalIds;
}

export interface MetadataProviderSearchError {
  readonly provider: MetadataProviderId;
  readonly code: MetadataHttpErrorCode;
  readonly message: string;
  readonly isRetryable: boolean;
}

export interface MergedMetadataSearchResult {
  readonly candidates: readonly MergedMetadataCandidate[];
  readonly providerErrors: readonly MetadataProviderSearchError[];
}
```

- NDL / AniList / Google Books の 3 クライアントを `Promise.allSettled` で並列実行する（各 `maxResults` 既定 `5`、共有 `AbortSignal` 伝播、および **`bypassCooldown: true`** を既定付与してプロバイダ別クールダウンをバイパス直接試行する。成功したプロバイダはクールダウンが即座に解除され、オフライン時のみ即時 `NETWORK_ERROR` となる）。
- **副題除去フォールバック（手動検索）**: 初回の 3 API 並列検索で統合候補が `0` 件であり、`stripSubtitle(query.title)` の正規化キーが非空・元クエリと異なる・**かつ ASCII 1 文字のみ（`/^[a-z0-9]$/i`、`X-MEN` → `"X"` 等）でない** 場合（日本語 1 文字タイトル `咲 -SAKI-`・`龍 -RON-` 等は許容）、**初回でエラーなく完了（`fulfilled`）したプロバイダのみ** を対象に副題除去後タイトルで 1 回だけ自動再検索する（`ABORTED` は即時再送出、初回 `providerErrors` は維持し再検索時の新規エラーがあれば追記する）。
- 返却された全候補を `normalizeSeriesTitleKey(candidate.title)` でグルーピングし、同一キーの複数プロバイダ候補を §6.2 の優先順位に従って 1 枚の `MergedMetadataCandidate`（`sources` は `["ndl", "anilist", "google-books"]` 順の採用プロバイダ配列）へ統合する。並び順は「統合プロバイダ数降順 → 初期出現順」とする。
- いずれかのプロバイダが `MetadataHttpError("ABORTED")`（または `AbortError`）で中断された場合は、呼び出しキャンセルまたは `pause("reader")` とみなし例外を再送出する。それ以外の部分失敗（キーレス Google Books `429`・タイムアウト・ネットワーク断等）は `providerErrors` へ記録し、成功したプロバイダの候補をそのまま返却する。

---

## 7. バックグラウンド書誌自動補完スケジューラ契約（`MetadataEnrichmentSchedulerCore`）

### 7.1 インターフェース契約

```ts
export type MetadataEnrichmentPauseReason =
  "reader" | "drive-sync" | "storage-maintenance" | "offline" | "test-harness";

export type MetadataEnrichmentPhase = "idle" | "running" | "paused" | "backoff";

export interface MetadataEnrichmentProgressSnapshot {
  readonly phase: MetadataEnrichmentPhase;
  /** 書誌連携 ON ルートに 1 冊以上の有効巻を持つ対象シリーズ総数（resolved + pending + notFound + locked） */
  readonly totalCount: number;
  readonly resolvedCount: number;
  readonly pendingCount: number;
  readonly notFoundCount: number;
  readonly lockedCount: number;
  readonly activeSeriesId: string | null;
  readonly pauseReasons: readonly MetadataEnrichmentPauseReason[];
}

export interface MetadataEnrichmentSeriesUpdateEvent {
  readonly series: SeriesRecord;
}

export interface MetadataEnrichmentScheduler {
  syncQueue(): Promise<void>;
  pause(reason: MetadataEnrichmentPauseReason): void;
  resume(reason: MetadataEnrichmentPauseReason): void;
  retryNotFoundMetadata(): Promise<number>;
  getSnapshot(): MetadataEnrichmentProgressSnapshot;
  subscribeProgress(
    listener: (snapshot: MetadataEnrichmentProgressSnapshot) => void,
  ): () => void;
  subscribeSeriesUpdated(
    listener: (event: MetadataEnrichmentSeriesUpdateEvent) => void,
  ): () => void;
  resetForTest(): Promise<void>;
  dispose(): void;
}
```

### 7.2 起動トリガー・対象抽出・クールダウン/オフライン保護・一過性障害分離・テスト分離

1. **起動・再同期・オフライン連動トリガー**:
   - ①`ServiceProvider` 初期マウント時（`navigator.onLine === false` なら初期 `pause("offline")` を即時適用）、②手動 Drive 同期完了時（同期中は `pause("drive-sync")`）、③`SCR-04` でのルートフォルダ追加・同期有効/無効・書誌連携 ON/OFF・登録解除時、④`SCR-02` での書誌候補適用（`applyMetadataCandidate`）・手動編集保存（`updateManualMetadata`）・ロック切替（`setMetadataLocked`）成功時、⑤`retryNotFoundMetadata()` 実行時、⑥`window` `"offline"` イベント時に `pause("offline")`、`"online"` イベント時に `clearAllBlockingCooldowns({ includeActive: true })` ＋ `resume("offline")` ＋ `syncQueue()`、および `document` `visibilitychange`（`visible` かつ `phase === "idle" && pendingCount > 0 && pauseReasons.length === 0`）復帰時。
   - 並列 `syncQueue()` 呼び出しは最新世代直列化で保護し、実行中シリーズがルート無効化・書誌連携 OFF 化・ロック化により対象外になった場合は即座に `schedulerEpoch` を進めて進行中 `AbortController.abort()` を発火する。
2. **ルートフォルダ別 `metadataFetchEnabled` 対象抽出 ＆ 排他 4 分類集計契約**:
   - 有効ルート集合 `enabledRootIds`（`deletedAt === null && enabled === 1`）と書誌連携 ON ルート集合 `metadataEnabledRootIds`（`deletedAt === null && enabled === 1 && metadataFetchEnabled === 1`）を算出する。
   - 有効巻（`enabledRootIds.has(v.rootFolderId) && v.isTrashed === 0`）のうち **1 冊以上が `metadataEnabledRootIds` に属する** アクティブシリーズのみを集計・自動補完対象（`eligible`）とする。全有効巻が OFF ルートに属するシリーズは `metadataStatus: "pending"` を維持したまま自動照会をスキップし、後日 ON へ切り替えた時点で自動的にキュー対象となる。
   - **排他 4 分類集計（`totalCount === resolvedCount + pendingCount + notFoundCount + lockedCount`）**: `eligible` シリーズは **`metadataLocked === true` を最優先で `lockedCount` へ排他計上** し、`metadataLocked === false` のシリーズのみ `metadataStatus` に応じて `resolvedCount`（`"resolved"`）・`pendingCount`（`"pending"`）・`notFoundCount`（`"not_found"`）へ振り分ける（ロック済みかつ `not_found` のシリーズが `notFoundCount` に重複計上されて `SCR-04`「該当なし作品を再照会」ボタンが空振りするのを防止する）。
   - `eligible` シリーズのうち **`metadataLocked === false && metadataStatus === "pending"`** のみを自動照会キューへ投入する（`locked` / `resolved` / `not_found` は投入しない）。
3. **1 シリーズ処理・主要プロバイダクールダウン待機・副題除去フォールバック・一過性エラー分離・LWW 非汚染**:
   - 同時実行数は `1`（直列ループ）とし、各シリーズ処理前に `requestController?.getBlockingCooldownSummary()` を確認する：
     - **長期障害停止（`exhausted === true`）**: 主要プロバイダ（NDL / AniList / キーあり Google Books）が 3 段階クールダウン（`1分 → 3分 → 10分`）を超えて連続失敗した場合は、サマリログを 1 行記録して `transientSuspended = true`（`phase: "idle"`）へ遷移する。通常の `syncQueue()`・`visibilitychange`・`resume("reader" | "drive-sync" | "storage-maintenance")` 時は `exhausted` 状態のみ解除してアクティブな段階的クールダウン（`stage` / `remainingMs` / `Retry-After`）を保持し、`online` 復帰および `resume("offline")` 時のみ `includeActive: true` でアクティブなブロッキングクールダウンも含めて解除する（キーレス Google Books の 15 分非ブロッキングクールダウンは常に維持）。
     - **クールダウン待機（`remainingMs > 0`）**: 主要プロバイダがクールダウン中の場合は通信を開始せず `phase: "backoff"` として `remainingMs` 解除時刻まで待機する（通常 `syncQueue()` や `pause("reader") → resume("reader")` が割り込んでも残余時間・段階を保持して待機を継続し、対象 0 件時のみ `idle` へ戻る。キーレス Google Books の非ブロッキングクールダウンは待機対象に含めない）。
   - 1 シリーズにつき 3 API（NDL / AniList / Google Books）を並列照会して各プロバイダの厳格一致最良候補を選出する。
   - **プロバイダ別副題除去フォールバック（`#151`）**: `stripSubtitle(latest.title)` の正規化キーが非空・`latest.title` と異なる・**かつ ASCII 1 文字のみ（`/^[a-z0-9]$/i`）でない** 場合、初回照会が **`fulfilled` かつ `selectBestAutoCandidate` が `null`** だったプロバイダのみを対象に、副題除去後タイトルで 1 回だけ再照会する（初回でエラー `rejected` だったプロバイダには再照会しない）。再照会候補に対しても元タイトル・著者を用いた `selectBestAutoCandidate(latest.title, latest.authors, fallbackCandidates)` を適用し、誤マッチ防止（副題除去一致＋著者一致必須）を維持する。再照会時の一過性障害・`ABORTED` も初回と同一のルールで扱う。
   - **結果分岐**:
     - ① **主要プロバイダクールダウン突入保護（`#317`）**: 処理中に主要プロバイダ（NDL / AniList / キーあり Google Books）がブロッキングクールダウンへ突入（`hasActiveBlockingCooldown === true`）または `exhausted === true` に到達した場合は、**他プロバイダで一致していても `resolved` へ確定させず `pending` のままキュー先頭へ再投入（`requeueFront`）** し、`exhausted` なら `transientSuspended = true`、そうでなければ解除時刻まで `backoff` 待機する（読み仮名・出版社欠損での不完全 `resolved` と誤 `not_found` を防止。クールダウン未突入の単発失敗のみ従来どおり他プロバイダ一致で `resolved` 保存を許容する）。
     - ② 上記①に該当せず、1 つ以上のプロバイダで厳格一致候補が得られた場合：一部プロバイダが失敗（例: キーレス Google Books `429` や単発失敗）していても `SeriesRepository.applyAutoEnrichedMetadata(seriesId, { ...mergedPatch, metadataStatus: "resolved" })` で **`updatedAt` 非汚染** のまま保存し、`subscribeSeriesUpdated` を配信する（トランザクション内で `existing.metadataLocked === false && existing.metadataStatus === "pending"` を検証し、照会進行中にロックなし手動編集等で既に `metadataStatus !== "pending"` へ確定済みの場合は上書きせず `null` を返してスキップ・イベント非配信とする）。
     - ③ 厳格一致候補が 0 件 **かつ** 一過性障害（`TIMEOUT` / `NETWORK_ERROR` / `SERVER_ERROR` / `isRetryable === true` の `RATE_LIMITED`）が 0 件（キーレス Google Books の `isRetryable === false` な `RATE_LIMITED` は一過性未完了に含めない）：`SeriesRepository.applyAutoEnrichedMetadata(seriesId, { metadataStatus: "not_found" })` で **`updatedAt` 非汚染** のまま保存し、無限再照会を防止する（上記同様、既に `metadataStatus !== "pending"` またはロック済みの場合は `null` でスキップする）。
     - ④ 厳格一致候補が 0 件 **かつ** 1 つ以上のプロバイダで一過性障害が発生した場合：DB を `not_found` で汚染せず **`pending` を維持** して先頭再投入する。
       - **`NETWORK_ERROR`（オンライン表記のまま DNS 失敗等）を含む場合**: 専用の連続ネットワーク障害カウンタを進行させ、**`10_000ms → 30_000ms`（最大 2 回、3 回目失敗で即 `transientSuspended = true`）** で早期に待機停止する。
       - **その他の単発一過性障害**: 指数バックオフ（`1_000ms → 2_000ms → 4_000ms`、最大 3 回連続失敗で一時停止し `online`/`visibilitychange`/次回 `syncQueue()` で再開）へ遷移する。
     - ⑤ `ABORTED`（`pause("reader")` / `pause("offline")` 等）の場合：DB へ書き込まず即座にループを終了して `pending` を維持する。
4. **WebDriver テスト環境分離 ＆ `resetForTest()`**:
   - 非ネイティブ WebDriver 環境では `CoverExtractionScheduler` と同様に初期 `pause("test-harness")` を適用して既存 IT（`SCN-01`〜`SCN-06`）への意図しないモック通信を遮断し、`window.__exLibrisServices.setTestMetadataEnrichmentAutoRun(enabled)`（`sessionStorage` 永続化付き）で `SCN-07` のみ有効化する。`resetTestDb()` 実行時は `await metadataEnrichmentScheduler.resetForTest()`（WebDriver は `pause("test-harness")` 再適用）と `resetMetadataEnrichmentState()` を同時実行する。

---

## 8. 受け入れ条件（`AC-MD-xx`）

|   AC ID    | 受け入れ条件                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| :--------: | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `AC-MD-01` | `capacitor.config.ts` の `CapacitorHttp.enabled: false` を維持したまま、`CapacitorMetadataHttpClient` が `CapacitorHttp.request()` で GET/POST 実行・タイムアウト・`AbortSignal`・`Retry-After` 解析（上限 `600_000ms`）・エラー分類・`suppressErrorLog` 協調を行い、Web/テスト環境は `MockMetadataHttpClient` 自動フォールバックで外部通信ゼロ（`NFR-05`）を維持する。                                                                                                                                                                |
| `AC-MD-02` | `NdlMetadataClient` が OpenSearch XML（`DOMParser` 非依存純粋 TS パーサー）からタイトル・ひらがな正規化済み `titleReading`・生没年/役割整形済み `authors`・`publisher`・`label`・`externalId`（NDL 書誌 ID）/`isbn` を抽出し、同一シリーズの複数巻を 1 候補へ集約できる。                                                                                                                                                                                                                                                              |
| `AC-MD-03` | `AnilistMetadataClient` が GraphQL POST で MANGA 検索し、ネタバレタグ除外・`rank >= 60` 抽出・主要ジャンル/タグ日本語辞書変換、`RELEASING`/`HIATUS` → `'ongoing'`・`FINISHED`/`CANCELLED` → `'completed'` 変換、`knownTotalVolumes`・`externalId`（AniList メディア ID）抽出、および GraphQL `errors`/不正 JSON の決定論的分類を行える。                                                                                                                                                                                               |
| `AC-MD-04` | `GoogleBooksMetadataClient` が `volumes` API（任意 API キー付与対応・キー変化時クールダウン自動解除）からタイトル・著者・出版社・HTML 除去済みプレーンテキスト `synopsis`・`externalId`（Google Books ボリューム ID）/`isbn` を抽出でき、キー未設定時の `429`/`403` はリトライせず 15 分非ブロッキングクールダウンへ移行しつつ `MetadataHttpError("RATE_LIMITED", { isRetryable: false })` として即時失敗する。                                                                                                                        |
| `AC-MD-05` | `MetadataRequestController` がプロバイダ別最小間隔制御（NDL `3.0s`・AniList `2.5s`・Google Books キーあり `1.5s`/キーレス `2.0s`）、プロバイダ別既定タイムアウト（NDL `15s`・他 `10s`）、`429`/`5xx`/`TIMEOUT` 最大 1 回リトライ＋±20% ジッタ（`NETWORK_ERROR` は即時リトライなし、`Retry-After > 30s` はクールダウン直行）、および `pause("reader")` 時の進行中リクエスト即時 `abort()`・新規遮断を実行でき、`AppShell` `useLayoutEffect` およびリーダー遷移ハンドラと同期連動する。                                                  |
| `AC-MD-06` | `sanitizeMetadataUrl` / `sanitizeMetadataDiagnosticText` により、`MetadataHttpError`（`url` / `message`）および診断ログ（`[metadata-http]` / `[metadata-google-books]` 等）から URL クエリ・フラグメントが完全除去され `origin + pathname` のみが出力される。API キー等の機密（`[REDACTED]`）だけでなく、通常館・シークレット館を問わず作品名・著者名クエリが一切露出しない。                                                                                                                                                          |
| `AC-MD-07` | Dexie `version(4)` で `driveSyncRoots` に `metadataFetchEnabled: 0 \| 1` および `collections` / `seriesCollections` が加算定義され、`version(3)` 既存データからのアップグレード時に既存行へ `metadataFetchEnabled: 1` が補完（`updatedAt` 非汚染）され、`DriveSyncRootsRepository.setMetadataFetchEnabled` が FIFO 直列化＋`updatedAt` 更新で動作する。                                                                                                                                                                                |
| `AC-MD-08` | `MetadataSettingsRepository` が `syncMeta['metadataSettingsJson']` へ Google Books 任意 API キーを FIFO 直列化で保存・削除・取得でき、破損レコード時は自動削除して `null` へ安全フォールバックする。                                                                                                                                                                                                                                                                                                                                   |
| `AC-MD-09` | `SCR-04`（`/settings`）でルートフォルダ行ごとに「同期: 有効/無効」と「書誌連携: ON/OFF」を独立切替でき、かつ `MetadataProviderSection` で Google Books 任意 API キーの保存（入力欄クリア・Google Books クールダウン即解除）・`"設定済み（マスク保護）"` 表示・削除（クールダウンリセット）ができる（未連携時ローカル操作可・Drive 同期中 `disabled`・保存中優先度 1 ブロック）。                                                                                                                                                       |
| `AC-MD-10` | `src/bridges/http/`, `src/providers/metadata/`, `src/storage/`, `src/features/settings/` の全対象モジュールが実通信ゼロのローカルフィクスチャ単体テスト（C0/C1/Functions/Lines 100%）および 768px/375px VRT を PASS する。                                                                                                                                                                                                                                                                                                             |
| `AC-MD-11` | `metadataMatcher` が厳格タイトル照合（正規化タイトル完全一致、または副題除去後一致＋著者一致）により誤マッチ候補を棄却し、`series.title` を変更せずに 3 API 優先順位で自動補完パッチを統合でき、手動再検索時は `bypassCooldown: true` で 3 API 並列検索結果を正規化タイトルキーで `MergedMetadataCandidate` へ集約（0 件時の副題除去自動再検索［ASCII 1 文字抑止付き］を含む）しつつ部分失敗を `providerErrors` として返却できる。                                                                                                     |
| `AC-MD-12` | `MetadataEnrichmentSchedulerCore` が有効巻 1 冊以上が書誌連携 ON ルートに属する未ロック・`pending` シリーズのみをバックグラウンド自動補完し、全有効巻 OFF ルート所属および `metadataLocked === true` のシリーズを抑止する。副題付きタイトルで初回一致 0 件のプロバイダ（成功応答のみ）に対しては `stripSubtitle`（ASCII 1 文字抑止付き）で 1 回再照会しつつ厳格一致基準を維持し、クールダウン未突入の単発失敗やキーレス Google Books `429` 時のみ他 API 一致で `resolved` 保存し、`series.updatedAt` を一切変更しない。                |
| `AC-MD-13` | 自動補完で一致 0 件かつ一過性エラー 0 件（キーレス `isRetryable === false` 除外）のシリーズを `metadataStatus: "not_found"` へ収束させて無限再照会を防止し、一過性通信障害時は `pending` 維持＋バックオフ（`NETWORK_ERROR` は `10s → 30s` 最大 2 回で早期停止、その他は `1s → 2s → 4s` 最大 3 回）で保護し、`retryNotFoundMetadata()` で対象 `not_found` シリーズを `pending` へ戻して再照会できる。                                                                                                                                   |
| `AC-MD-14` | `MetadataEnrichmentSchedulerCore` が `SCR-03` 遷移（`pause("reader")`）・Drive 同期（`pause("drive-sync")`）・ストレージ保守（`pause("storage-maintenance")`）・オフライン検知（初期 `navigator.onLine === false` / `window` `"offline"` → `pause("offline")`）時に進行中リクエストを即時 `abort()`・新規遮断し、復帰時および `online`（`resume("offline")`＋`syncQueue()`）/`visibilitychange(visible)` 時に自動再開でき、WebDriver 環境では `test-harness` 一時停止と `resetForTest()` で既存 IT への非干渉を保つ。                  |
| `AC-MD-15` | `SeriesRecord` の `metadataStatus` / `sourceTitleKeys` が `version(4)` 既存データに対し後方互換で正規化補完され、`SCR-02` でのタイトル変更後も `findOrCreateByParsedTitle` が `sourceTitleKeys` 照合により後続巻を同一シリーズへ合流させ、ユーザー明示操作（候補適用・手動編集・ロック切替）のみ `updatedAt` を更新する。                                                                                                                                                                                                              |
| `AC-MD-16` | `MetadataRequestController` がプロバイダ別段階的クールダウン（主要プロバイダ 2 連続失敗または `Retry-After > 30s` で `60s → 180s → 600s`、3 段階超過で `exhausted: true`；キーレス Google Books `429`/`403` 1 回で 15 分非ブロッキング）と `[metadata-http]` 診断ログ集約（同一プロバイダ×エラー種別の初回・クールダウン突入・復帰サマリのみ記録）を提供し、自動補完では主要プロバイダクールダウン突入・待機中の不完全 `resolved` と空回しを防止しつつ、手動再検索（`bypassCooldown: true`）ではバイパス直接試行＆成功時解除を行える。 |
| `AC-MD-17` | オフライン状態（`isOnline() === false`）では自動補完・手動再検索の双方で外部 HTTP 通信を行わず即時 `NETWORK_ERROR` を返却し、クールダウンを誤計上しない。また 3 段階クールダウン超過（`exhausted`）時は自動補完を一時待機停止（`transientSuspended`, `phase: "idle"`）させ、`online` / `visibilitychange` / 手動 `syncQueue()` でブロッキングクールダウン解除のうえ再開できる。                                                                                                                                                        |
