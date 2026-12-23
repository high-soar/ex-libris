---
type: spec-provider
title: "Google OAuth（Single-Flight）・Google Drive フォルダ参照 ＆ 差分同期プロバイダ仕様書"
description: "Android ネイティブ GoogleAuthPlugin（drive.readonly + drive.appdata 増分認可・透過フォールバック）・Web モック自動フォールバック、Single-Flight トークン管理、機密マスク、Drive ルートフォルダ参照、および指定ルート配下フルスキャン＆changes.list 増分差分同期エンジンの正本"
status: "Approved"
updated: "2026-12-23"
tags:
  [
    provider,
    oauth,
    google-drive,
    drive-appdata,
    single-flight,
    capacitor,
    android,
    security,
    redaction,
    drive-sync,
    changes-api,
  ]
related_specs:
  - docs/index.md
  - docs/specs/requirements.md
  - docs/specs/architecture.md
  - docs/specs/db-schema.md
  - docs/specs/screen-transitions.md
  - docs/specs/providers/cloud-backup.md
  - docs/specs/engine/cover-extraction.md
  - docs/specs/engine/zip-streaming.md
  - docs/specs/features/bookshelf.md
  - docs/specs/features/series-detail.md
  - docs/specs/features/reader.md
  - docs/specs/features/settings.md
  - docs/specs/providers/filename-parser.md
  - docs/guidelines/testing.md
related_tests:
  - scripts/android-build-config.test.ts
  - src/app/ServiceProvider.test.tsx
  - src/diagnostics/diagnosticLogger.test.ts
  - src/bridges/oauth/googleAuthErrors.test.ts
  - src/bridges/oauth/capacitorGoogleAuthAdapter.test.ts
  - src/bridges/oauth/mockGoogleAuthAdapter.test.ts
  - src/bridges/oauth/googleAuthTokenManager.test.ts
  - src/providers/gdrive/driveApiErrors.test.ts
  - src/providers/gdrive/driveFolderInput.test.ts
  - src/providers/gdrive/driveHttpClient.test.ts
  - src/providers/gdrive/googleDriveFolderClient.test.ts
  - src/providers/gdrive/mockDriveFolderClient.test.ts
  - src/providers/gdrive/googleDriveSyncClient.test.ts
  - src/providers/gdrive/mockDriveSyncClient.test.ts
  - src/providers/gdrive/driveSyncEngine.test.ts
  - src/shared/sync/driveSyncStateStore.test.ts
  - test/it/smoke.spec.ts
  - test/it/settings-oauth.spec.ts
  - test/it/drive-sync.spec.ts
  - test/it/bookshelf-drive-reader.spec.ts
  - test/it/cover-extraction.spec.ts
  - test/it/cloud-backup.spec.ts
---

# Google OAuth（Single-Flight）・Google Drive フォルダ参照 ＆ 差分同期プロバイダ仕様書

本ドキュメントは、ExLibris における Google OAuth 認証ブリッジ（`src/bridges/oauth/`、Android ネイティブ `GoogleAuthPlugin.java` ＆ Web モック自動フォールバック）、Single-Flight トークン更新マネージャ、診断ログ機密マスク規約、Google Drive フォルダ階層・メタデータ参照クライアント、および指定ルートフォルダ配下限定フルスキャン＆`changes.list` 増分差分同期エンジン（`src/providers/gdrive/`）の正本（Single Source of Truth）です。

---

## 1. モジュール構成と責務分離

| モジュールパス                                                          |      レイヤー      | 責務                                                                                                                                                          |
| :---------------------------------------------------------------------- | :----------------: | :------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `android/app/src/main/java/com/highsoar/exlibris/GoogleAuthPlugin.java` |  Native (Android)  | Google Play Services Identity API（`AuthorizationClient`）を用いた認可・同意画面遷移・サイレント復元・`clearToken`・トークン失効処理                          |
| `src/bridges/oauth/types.ts`                                            |  Layer 4 (Bridge)  | `GoogleAuthSession`, `GoogleAuthBridge`, `GoogleAuthAdapter`, `GoogleAuthErrorCode` 等の純粋型定義                                                            |
| `src/bridges/oauth/googleAuthErrors.ts`                                 |  Layer 4 (Bridge)  | 型付き認証エラー `GoogleAuthError`（`AUTH_CANCELLED` / `AUTH_REQUIRED` / `AUTH_NETWORK_ERROR` / `AUTH_FAILED`）                                               |
| `src/bridges/oauth/capacitorGoogleAuthAdapter.ts`                       |  Layer 4 (Bridge)  | Capacitor `registerPlugin("GoogleAuthPlugin")` を呼び出す薄いネイティブアダプタ                                                                               |
| `src/bridges/oauth/mockGoogleAuthAdapter.ts`                            |  Layer 4 (Bridge)  | Web / Vitest / Storybook / Playwright IT 用のゼロコンフィグ決定論的モックアダプタ（`NFR-05`）                                                                 |
| `src/bridges/oauth/googleAuthTokenManager.ts`                           |  Layer 4 (Bridge)  | `GoogleAuthBridge` 実装。有効期限5分前判定・Single-Flight Promise 共有・`authEpoch` 世代保護・セッション購読配信                                              |
| `src/providers/gdrive/types.ts`                                         | Layer 1 (Provider) | `DriveFolderMetadata`, `DriveFolderPage`, `DriveFolderClient`, `DriveSyncClient`, `DriveSyncEngine`, `DriveSyncResult`, `DriveApiErrorCode` 等の純粋型定義    |
| `src/providers/gdrive/driveApiErrors.ts`                                | Layer 1 (Provider) | `DriveApiError`（`UNAUTHORIZED`, `FORBIDDEN`, `NOT_FOUND`, `NOT_A_FOLDER`, `FOLDER_TRASHED`, `RATE_LIMITED`, `TOKEN_EXPIRED`, `NETWORK_ERROR`）               |
| `src/providers/gdrive/driveHttpClient.ts`                               | Layer 1 (Provider) | Drive REST JSON 共通実行ヘルパ（標準 `fetch`・401 Compare-and-Refresh 1回リトライ・429/403 任意指数バックオフ・`AbortError` 非ログ再送出・クエリエスケープ）  |
| `src/providers/gdrive/driveFolderInput.ts`                              | Layer 1 (Provider) | Google Drive フォルダ URL / フォルダ ID 文字列の正規化・抽出純関数（`parseDriveFolderInput`）                                                                 |
| `src/providers/gdrive/googleDriveFolderClient.ts`                       | Layer 1 (Provider) | `driveHttpClient` を用いた `files.get` / `files.list` フォルダ参照実装                                                                                        |
| `src/providers/gdrive/mockDriveFolderClient.ts`                         | Layer 1 (Provider) | Web / Storybook / Playwright IT 向けのインメモリ決定論的フォルダ階層モック実装                                                                                |
| `src/providers/gdrive/googleDriveSyncClient.ts`                         | Layer 1 (Provider) | `driveHttpClient`（最大 3 回指数バックオフ有効）を用いた `files.list`（バッチ子要素走査）・`files.get`（親遡り）・`changes.getStartPageToken`・`changes.list` |
| `src/providers/gdrive/mockDriveSyncClient.ts`                           | Layer 1 (Provider) | Web / Vitest / Playwright IT 向けのインメモリ決定論的 Drive ファイル木＆変更イベントモック実装（`NFR-05`）                                                    |
| `src/providers/gdrive/driveSyncEngine.ts`                               | Layer 1 (Provider) | 指定ルート限定 BFS フルスキャン ＆ `changes.list` 増分差分同期オーケストレータ（排他ロック・ファイル名パース連携・DB/キャッシュ反映・トークン原子保存）       |

---

## 2. Google OAuth 認証ブリッジ仕様（`src/bridges/oauth/` ＆ `GoogleAuthPlugin.java`）

### 2.1 プラットフォーム方針と要求スコープ（段階導入）

1. **Android 実機専用ネイティブ OAuth ＋ Web モック自動フォールバック（`NFR-05`）**:
   - `Capacitor.isNativePlatform() === true` の場合は `CapacitorGoogleAuthAdapter`（`GoogleAuthPlugin.java`）を使用し、それ以外の環境（Web ブラウザ・Vitest・Storybook・Playwright IT）では外部スクリプト（GIS）や `.env.local` の Client ID を一切要求せず `MockGoogleAuthAdapter` へ自動フォールバックする。
   - Android OAuth クライアント認証は Google Cloud Console 上のパッケージ名 `com.highsoar.exlibris` ＋ 固定署名キーストア `SHA-1`（[architecture.md §6](../architecture.md#6-android-ビルド署名バージョン管理リリース自動化契約ac-apk-0105)）のみで検証されるため、リポジトリや APK 内に Client Secret を一切保持しない。
2. **要求スコープの最小権限・段階導入**:
   - **`v0.2` 要求スコープ**: `https://www.googleapis.com/auth/drive.readonly` の **1 スコープ単独** を要求していた。
   - **`v0.7`（`#300`〜）追加スコープ**: `appDataFolder` バックアップ・復元導入に伴い **`https://www.googleapis.com/auth/drive.appdata`** を増分追加する（`v1.0` で複数端末自動 LWW マージ同期へ拡張）。**新規ログイン（`signIn`）は 2 スコープを一括要求し、既存 `drive.readonly` のみ連携済みユーザーは `restoreSession` / `refreshAccessToken` で自動フォールバックしてログイン状態を維持したまま、`SCR-04` の追加認可ボタン（`authorizeAppDataScope`）からアプリ再インストール不要で増分同意できる**。

### 2.2 Android ネイティブ `GoogleAuthPlugin.java` 契約

1. **プラグイン登録とライフサイクル規律（[testing.md §2.4](../../guidelines/testing.md#24-webgl2-viewer-ui--bridge-layer生webgl2描画l1キャッシュuibridge層)）**:
   - `MainActivity.onCreate` にて **`super.onCreate(savedInstanceState)` より前に `registerPlugin(GoogleAuthPlugin.class);`** を呼び出す（`scripts/android-build-config.test.ts` で機械検証する）。
   - `load()` で `ActivityResultContracts.StartIntentSenderForResult` ランチャーを登録し、同意画面遷移時は `pendingAuthCallId` / `pendingAuthKind`（`"signIn" | "appDataScope"`）二重起動ガードとともに `getBridge().saveCall(call)` / `getBridge().getSavedCall(callbackId)` / `getBridge().releaseCall(savedCall)` で `PluginCall` を確実に保持・解放する（`@Deprecated` な `Plugin#freeSavedCall()` は使用しない）。
   - `handleOnDestroy()` でワーカースレッド（`ExecutorService`）の `shutdownNow()` および揮発状態リセットを行う。
   - **`authLock`・2 世代排他（`authEpoch` / `prefsWriteEpoch`）による `SharedPreferences` 原子更新（`#325`, `R1-07`, `R1-16`）**: TS 側 `GoogleAuthTokenManager` と整合させ、認証世代 `authEpoch`（`signOut`・`signIn` 開始・`handleOnDestroy` で加算）と書込世代 `prefsWriteEpoch`（`authLock` 保護、`signOut`・`signIn` 開始・`handleOnDestroy`・`authorizeAppDataScope` 成功で加算、および `pendingAuthPrefsEpoch`）を管理する。`SharedPreferences` への書込・消去は `authLock` 配下で世代一致を原子検証する `saveAuthPreferencesIfEpochMatches` / `clearAuthPreferencesIfEpochMatches` および `signOut()` 内の `clearAuthPreferencesLocked()` に一本化し、後勝ち復活・旧メール上書き・新規セッション誤消去を抑止する（`editor.apply()` は同期メモリ反映＋FIFO 非同期ディスク書込のため維持し、デッドロック防止のため `PluginCall` の `resolve` / `reject` は必ず `authLock` 外で実行する）。
   - 認可スコープ定数：`DRIVE_READONLY_SCOPE = "https://www.googleapis.com/auth/drive.readonly"`、`DRIVE_APPDATA_SCOPE = "https://www.googleapis.com/auth/drive.appdata"`。`buildAuthorizationRequest(boolean includeAppDataScope)` で `[drive.readonly, drive.appdata]` または `[drive.readonly]` を切り替える。
   - **個別スコープ検証（`DRIVE_READONLY_SCOPE` 必須 / `hasAppDataScope` 判定）**: Play Services の個別スコープ選択付き同意画面ではユーザーが個別スコープを外して `RESULT_OK` できるため、`grantedScopes = result.getGrantedScopes()` に対し **`hasReadonlyScope = grantedScopes != null && grantedScopes.contains(DRIVE_READONLY_SCOPE)`** を全フローで必須検証し、`hasAppDataScope = grantedScopes != null && grantedScopes.contains(DRIVE_APPDATA_SCOPE)` を厳密算出する。
2. **提供するネイティブメソッド**:
   - `restoreSession()`:
     - `SharedPreferences`（`"exlibris_google_auth"`: `is_linked`, `email`）を確認し、`is_linked == false` の場合は同意画面を出さず `{ status: "unlinked" }` を返す。
     - `is_linked == true` の場合はまず `buildAuthorizationRequest(true)`（2 スコープ）で `authorize()` を呼び出し、`!result.hasResolution()` かつ `hasReadonlyScope == true` であれば `{ status: "connected", accessToken, email, hasAppDataScope }` を返す。
     - **既存 `drive.readonly` のみ連携済みユーザー向け透過フォールバック**: 2 スコープ要求が `result.hasResolution() == true` または `hasReadonlyScope == false` の場合、**直ちに `SharedPreferences` をクリアせず**、`buildAuthorizationRequest(false)`（`drive.readonly` 単独）で再試行する。フォールバックが `!result.hasResolution()` かつ `hasReadonlyScope == true` なら `{ status: "connected", accessToken, email, hasAppDataScope: false }` を返し（`SharedPreferences` 維持）、それ以外（フォールバックも `hasResolution() == true` または `hasReadonlyScope == false`）のときのみ `SharedPreferences` をクリアして `{ status: "unlinked" }` を返す。
     - **一時的通信障害の厳格分離**: いずれの段階であってもオフライン起動や一時的ネットワーク・GMS 障害（`ApiException` の `NETWORK_ERROR` / タイムアウト / `IOException` 等）の場合は **`SharedPreferences`（`is_linked = true` および保存済み `email`）をクリアせず維持** したまま `"AUTH_NETWORK_ERROR"` として reject する。
   - `signIn()`:
     - 既に進行中の `signIn` / `authorizeAppDataScope` がある場合は競合エラーを返す。
     - **`buildAuthorizationRequest(true)`（`drive.readonly` + `drive.appdata`）** で認可要求を行い、`!result.hasResolution()` なら即座に（`hasReadonlyScope == true` 検証を同様に適用）、`hasResolution() == true` なら `StartIntentSenderForResult` 経由で `RESULT_CANCELED` → `{ status: "cancelled" }`、`RESULT_OK` → **`hasReadonlyScope == true` の場合のみ** `SharedPreferences` を保存し `{ status: "connected", accessToken, email, hasAppDataScope }` を解決する（**`hasReadonlyScope == false` の場合は即時成功・`RESULT_OK` ともに `SharedPreferences` を保存せず `ERROR_AUTH_REQUIRED` で reject** する）。
   - `authorizeAppDataScope()`（`#300` 新設：既存 `drive.readonly` 連携済みユーザー向け増分同意）:
     - 既に進行中の認可フロー（`signIn` / `authorizeAppDataScope`）がある場合は競合エラーを返す。
     - `buildAuthorizationRequest(true)` で認可要求を行い、`!result.hasResolution()` なら即座に、`hasResolution() == true` なら `pendingAuthKind = "appDataScope"` として `PendingIntent` を起動する。
     - **`hasReadonlyScope` 検証と既存メール保護**: `RESULT_OK`（または即時成功）でも `hasReadonlyScope == false` の場合は既存 `SharedPreferences` を変更・消去せず `ERROR_AUTH_FAILED` で reject する。`hasReadonlyScope == true` の場合は **`allowCachedPrefEmail = true`** でメール解決を行い、結果が `FALLBACK_EMAIL_LABEL` であっても既存の有効な `PREF_KEY_EMAIL` を削除・上書きしない。
     - **既存セッション完全保護**: `RESULT_CANCELED`（`{ status: "cancelled" }`）・一時的通信障害・`ApiException`・予期しない例外のいずれの場合も、**`SharedPreferences`（既存の `drive.readonly` 連携状態・メールアドレス）を一切クリアせず維持** する。
   - `refreshAccessToken({ previousToken, clearCache })`:
     - `clearCache == true` かつ `previousToken` が非空の場合、**必ず先に `Identity.getAuthorizationClient(activity).clearToken(ClearTokenRequest)` を実行** して GMS ローカルキャッシュの失効トークンを破棄してから `authorize(buildAuthorizationRequest(true))` を実行する。
     - 2 スコープが `result.hasResolution() == true` または `hasReadonlyScope == false` の場合は `drive.readonly` 単独へフォールバックし、フォールバックが `!result.hasResolution()` かつ `hasReadonlyScope == true` なら `{ accessToken, email, hasAppDataScope: false }` を返す（`SharedPreferences` 維持）。それ以外は連携状態をクリアして `"AUTH_REQUIRED"` で reject する（一時的ネットワーク障害時は `SharedPreferences` を消去せず `"AUTH_NETWORK_ERROR"` で reject する）。
   - `signOut({ previousToken })`:
     - `SharedPreferences` の連携状態とメモリ上のトークン・メールアドレスを即時クリアした上で、バックグラウンドで `clearToken` および `https://oauth2.googleapis.com/revoke` へのベストエフォート `POST`（`application/x-www-form-urlencoded` ボディ `token=...`、URL クエリへのトークン露出禁止、タイムアウト 5 秒、オフライン失敗時も非致命で `resolve`）を実行する。
3. **メールアドレス取得（`@Nullable` 安全参照）と `drive/v3/about` フォールバック**:
   - Play Services の `result.toGoogleSignInAccount()` 自体が `@Nullable` であるため、必ず `GoogleSignInAccount account = result.toGoogleSignInAccount(); String email = account != null ? account.getEmail() : null;` と `null` 安全に取り出す（直接チェーン呼び出しによる `NullPointerException` を防止）。
   - `drive.readonly` 単独スコープでは `email` が `null` または空文字となる端末が存在するため、未取得かつ `SharedPreferences` にも保存がない場合は、取得した `accessToken` を用いて `GET https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)`（タイムアウト 10 秒）を 1 回呼び出して `user.emailAddress` を補完・永続化する（それも取得不能な制限環境では `"Google Drive 連携済み"` 表示用フォールバック文字列を許容しログイン自体は失敗させない。なお `authorizeAppDataScope()` では `allowCachedPrefEmail = true` を適用し、既存の有効メールアドレスを `FALLBACK_EMAIL_LABEL` で消去しない）。

### 2.3 Single-Flight `GoogleAuthTokenManager`（`GoogleAuthBridge` 実装）契約

```ts
export interface GoogleAuthSession {
  readonly email: string;
  readonly accessToken: string;
  /** UNIX ms（ネイティブ取得時は now + 3_600_000） */
  readonly expiresAt: number;
  /** drive.appdata スコープ認可済みフラグ（#300〜） */
  readonly hasAppDataScope: boolean;
}

export interface GetAccessTokenOptions {
  readonly forceRefresh?: boolean;
  /**
   * 401 応答を引き起こした旧トークン文字列。
   * 並列リクエストの先行リフレッシュにより既に別トークンへ更新済みの場合、二重 clearToken・再認可をスキップする。
   */
  readonly failedToken?: string;
}

export type AuthSessionListener = (session: GoogleAuthSession | null) => void;

export interface GoogleAuthBridge {
  getCachedSession(): GoogleAuthSession | null;
  getSession(): Promise<GoogleAuthSession | null>;
  signIn(): Promise<GoogleAuthSession>;
  authorizeAppDataScope(): Promise<GoogleAuthSession>;
  signOut(): Promise<void>;
  getValidAccessToken(options?: GetAccessTokenOptions): Promise<string>;
  subscribeSession(listener: AuthSessionListener): () => void;
}

// Adapter / CapacitorPlugin 差分（#300）
export type GoogleAuthAdapterRestoreResult =
  | { readonly status: "unlinked" }
  | {
      readonly status: "connected";
      readonly accessToken: string;
      readonly email: string;
      readonly expiresAt?: number;
      readonly hasAppDataScope?: boolean;
    };

export type GoogleAuthAdapterSignInResult =
  | { readonly status: "cancelled" }
  | {
      readonly status: "connected";
      readonly accessToken: string;
      readonly email: string;
      readonly expiresAt?: number;
      readonly hasAppDataScope?: boolean;
    };

export interface GoogleAuthAdapterRefreshResult {
  readonly accessToken: string;
  readonly email?: string;
  readonly expiresAt?: number;
  readonly hasAppDataScope?: boolean;
}

export interface GoogleAuthAdapter {
  restoreSession(): Promise<GoogleAuthAdapterRestoreResult>;
  signIn(): Promise<GoogleAuthAdapterSignInResult>;
  authorizeAppDataScope(): Promise<GoogleAuthAdapterSignInResult>;
  refreshAccessToken(
    options: GoogleAuthAdapterRefreshOptions,
  ): Promise<GoogleAuthAdapterRefreshResult>;
  signOut(options: GoogleAuthAdapterSignOutOptions): Promise<void>;
}

export interface GoogleAuthCapacitorPlugin {
  restoreSession(): Promise<GoogleAuthAdapterRestoreResult>;
  signIn(): Promise<GoogleAuthAdapterSignInResult>;
  authorizeAppDataScope(): Promise<GoogleAuthAdapterSignInResult>;
  refreshAccessToken(options: {
    previousToken: string | null;
    clearCache: boolean;
  }): Promise<GoogleAuthAdapterRefreshResult>;
  signOut(options: { previousToken: string | null }): Promise<void>;
}
```

1. **有効期限推定・5 分前プロアクティブ更新・`getSession()` 障害耐性**:
   - GMS `AuthorizationResult` は残り有効秒数を返さないため、トークン取得・更新時刻 `now` に対して `TOKEN_DEFAULT_TTL_MS = 3_600_000`（60 分）を設定し、`TOKEN_EARLY_REFRESH_MARGIN_MS = 300_000`（残り **5 分未満**、すなわち取得から 55 分経過時点）で期限間近と判定する。
   - `getValidAccessToken({ forceRefresh, failedToken })` 呼び出し時、`forceRefresh !== true` かつ保持中の `session` が `session.expiresAt - now >= TOKEN_EARLY_REFRESH_MARGIN_MS` を満たす場合は通信なしで即座に `session.accessToken` を返す。
   - `getSession()` はメモリ上に有効な `session` があれば即返し、未保持時は `adapter.restoreSession()` を実行する。オフライン等の一時的エラー（`AUTH_NETWORK_ERROR`）が発生した場合は `diagnosticLogger.warn("oauth", ...)` へ記録した上で例外を握り潰して `null` を返し（ネイティブ側の `SharedPreferences` は保持されるためオンライン復帰後に再復元可能）、`BookshelfPage` / `SettingsPage` の初期マウントをクラッシュさせない。
   - **`hasAppDataScope` の fail-closed 正規化**: `restoreSession`・`signIn`・`authorizeAppDataScope`・`refreshAccessToken` のいずれにおいても、アダプタ応答で `hasAppDataScope` が省略（`undefined`）されている場合は安全側として **`false`** へ正規化する（`isSameSession` でも `hasAppDataScope` 変化を検知してリスナーへ配信する）。MK-1 で既存テストモック／フィクスチャが `hasAppDataScope` を期待する箇所は明示的に `true` / `false` を付与して適合させる。
2. **`authorizeAppDataScope()` の非破壊増分認可 ＆ `sessionWriteEpoch` レース防止契約（`#300`）**:
   - 開始時に `authEpoch` をインクリメントせず、既存の `this.session`（`drive.readonly`）を一切クリアせずに `epochAtStart = this.authEpoch` を記録した上で `adapter.authorizeAppDataScope()` を呼び出す。
   - `status === "cancelled"`・`AUTH_NETWORK_ERROR`・`AUTH_FAILED`・その他例外時は既存 `this.session` を維持したままエラーを送出する（キャンセル時は `GoogleAuthError("AUTH_CANCELLED")`）。
   - 進行中に `authEpoch` が進んだ場合は結果を破棄し、割り込み種別（`lastAuthEpochReason`）に応じて **`signOut()` 割り込み時は `AUTH_REQUIRED`、`signIn()` 割り込み時は `AUTH_CANCELLED`**（`signIn()` の既存規約と整合）を送出する。
   - 成功時は **`this.sessionWriteEpoch += 1` かつ `this.inflightRestorePromise = null; this.inflightRefreshPromise = null;`** を行った上で、`hasAppDataScope` を反映した新 `GoogleAuthSession` で `setSession(nextSession)` を更新する（ユーザーが同意画面で `drive.appdata` を外して `hasAppDataScope: false` が返った場合もそのまま状態反映し、UI 上で再許可可能な状態を維持する）。
3. **Compare-and-Refresh（`failedToken` 比較ガード）・Single-Flight Promise 共有・2 世代ガード（`authEpoch` / `sessionWriteEpoch`）**:
   - **時差 `401` に対する Compare-and-Refresh 保護**: 複数の並列リクエスト（見開き 2 ページ取得や Warm Prefetch 等）が同一の旧トークン `T0` で通信を開始し、先行リクエストが `T1` への更新を完了した直後に後発リクエストの初回 `401` が到着して `getValidAccessToken({ forceRefresh: true, failedToken: "T0" })` を呼んだ場合、保持中の `session` が非 `null` かつ `session.accessToken !== failedToken` かつ `session.expiresAt - now >= TOKEN_EARLY_REFRESH_MARGIN_MS` であれば、**発行されたばかりの新トークン `T1` に対する `clearToken`・再認可を行わず即座に `session.accessToken`（`T1`）を返却** する。
   - `forceRefresh === true`（かつ上記 Compare-and-Refresh 非該当）、または残り有効期限が 5 分未満、または初回未復元状態で複数の呼び出しが同時に到着した場合は、**進行中の `inflightRefreshPromise` を共有してネイティブ `clearToken`＋再取得を 1 回のみ実行** し、全待機者へ同一の新トークンを返す。
   - 起動時の並列 `getSession()` 呼び出しも同様に `inflightRestorePromise` を共有して重複ブリッジ呼び出しを防ぐ。
   - 内部に単調増加する **`authEpoch`**（`signOut()` / 新規 `signIn()` で加算）と **`sessionWriteEpoch`**（`signOut()` / 新規 `signIn()` / `authorizeAppDataScope()` 成功で加算）を保持する。`runRestore()` と `refreshAccessToken()` は開始時の `writeEpochAtStart` も捕捉し、完了時点で `this.sessionWriteEpoch !== writeEpochAtStart` であれば **成功応答だけでなく遅延失敗（`catch` 側の `AUTH_REQUIRED` 等）も含め、先行 restore/refresh の古い `hasAppDataScope: false` 応答やエラーで最新セッションを上書き・`null` 化せず破棄** する（`this.session` が存在すればその現在値／有効トークンを返す）。
4. **セッション購読の発火タイミング・初期同期・ログアウト時のローカルデータ保護**:
   - `getCachedSession()` は現在メモリ上に保持している `GoogleAuthSession | null` を同期返却する。
   - `subscribeSession(listener)` は **登録時点では同期発火せず、以後のセッション状態変化（`getSession` 復元完了・`signIn`・`authorizeAppDataScope` 更新・トークン更新・`AUTH_REQUIRED` 失効・`signOut`）のたびに発火** する（初期値が必要な呼び出し元は `getCachedSession()` または `getSession()` を明示参照することで、登録時の二重 IPC や React 再入更新を防ぐ）。
   - `signOut()` 実行時は OAuth セッション破棄と `updateAccessToken(null)` のみを行い、**IndexedDB 内の `driveSyncRoots`・`readingProgress`・`zipIndexCache` 等は一切削除せず保持する**（同一アカウント再ログイン時の設定消失防止）。
5. **`MockGoogleAuthAdapter` ＆ WebDriver 永続化拡張契約（`#300`）**:
   - 既定では `initialAppDataScopeGranted = true` とし既存 IT（`SCN-04`〜`SCN-18`）の後方互換を維持する。テスト用に `setAppDataScopeGranted(granted: boolean)`・`queueNextAppDataScopeCancelled()`・`queueNextAppDataScopeDenied()`（`RESULT_OK` だが `hasAppDataScope: false` を返す個別スコープ拒否模擬）を提供する。
   - `ServiceProvider` の WebDriver セッション永続化（`exLibris:test:mockGoogleAuthSession` / `PersistedMockGoogleAuthSession`）では `hasAppDataScope?: boolean` を保存・復元し、旧フォーマット（フィールド省略時）は `MockGoogleAuthAdapter` 既定の **`true`** へ後方互換補完する。

---

## 3. 診断ログのトークン秘匿（Redaction）契約

[diagnosticLogger.ts](../../../src/diagnostics/diagnosticLogger.ts) の `redactSensitiveText` は、既存の `Bearer <token>`・クエリパラメータ・JSON フィールドのマスクに加え、例外メッセージやレスポンス断片に生の Google OAuth アクセストークン（`\bya29\.[A-Za-z0-9\-._~+/]+=*`）が単体で混入した場合も必ず **`[REDACTED]`** へ置換する。いかなる認証・通信エラー時にも平文トークンが診断ログへ残らないことを単体テストで保証する。

---

## 4. Google Drive フォルダ参照クライアント仕様（`src/providers/gdrive/`）

### 4.1 フォルダ URL / ID 入力パーサー（`parseDriveFolderInput`）

ユーザーの貼り付け入力 `raw`（前後空白トリム後）から以下の規則で `folderId` を抽出する純関数を提供する（不一致時は `null`）：

1. **Google Drive フォルダ URL**:
   - `https://drive.google.com/drive/folders/<folderId>` または `https://drive.google.com/drive/u/<num>/folders/<folderId>`（クエリ `?usp=sharing` や末尾 `/`・`#...` 付きも許容）から `<folderId>`（`/^[A-Za-z0-9_-]{3,128}$/`）を抽出する。
   - `https://drive.google.com/open?id=<folderId>` 形式の `id` クエリパラメータも `/^[A-Za-z0-9_-]{3,128}$/` を満たす場合は抽出する。
   - `drive.google.com` 以外のドメイン URL やファイル専用 URL（`/file/d/<id>`）は誤登録防止のため `null` とする。
2. **直接フォルダ ID 文字列**:
   - URL スキームやスラッシュを含まず `/^[A-Za-z0-9_-]{3,128}$/` に一致する文字列はそのまま候補とする。
3. **予約エイリアス `"root"` の拒否（マイドライブ全域混入防止）**:
   - URL 抽出・直接入力のいずれの経路であっても、抽出された識別子が大小文字非区別で `"root"`（`extractedId.toLowerCase() === "root"`）である場合は、`AC-ST-02`（フォルダ選択モーダルでのマイドライブ直下登録禁止）と整合させるため必ず **`null` を返して拒否** する。

### 4.2 `DriveFolderClient` インターフェースと REST API 契約

```ts
export type DriveApiErrorCode =
  | "UNAUTHORIZED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "NOT_A_FOLDER"
  | "FOLDER_TRASHED"
  | "RATE_LIMITED"
  | "TOKEN_EXPIRED"
  | "NETWORK_ERROR";

export interface DriveFolderMetadata {
  readonly id: string;
  readonly name: string;
}

export interface DriveFolderPage {
  readonly folders: readonly DriveFolderMetadata[];
  readonly nextPageToken: string | null;
}

export interface DriveFolderClient {
  resolveFolderById(
    folderId: string,
    signal?: AbortSignal,
  ): Promise<DriveFolderMetadata>;
  listChildFolders(
    parentFolderId: string,
    options?: {
      readonly pageToken?: string;
      readonly signal?: AbortSignal;
    },
  ): Promise<DriveFolderPage>;
}
```

1. **共通通信・401 Compare-and-Refresh 透過リトライ・エラーコードマッピング規約（`driveHttpClient.ts`）**:
   - グローバル `CapacitorHttp.enabled: false` を維持し、標準 `fetch` に `Authorization: Bearer <token>` を付与して呼び出す。
   - 初回応答が `401 Unauthorized` の場合は、未読ボディを `response.body?.cancel()` で解放した上で、失敗リクエストで使用した `token` を添えて `authBridge.getValidAccessToken({ forceRefresh: true, failedToken: token })`（Compare-and-Refresh ＋ Single-Flight）を呼び出し、**1 回だけ透過リトライ** する。再試行後も `401` またはトークン取得自体が未認証（`AUTH_REQUIRED` 等）の場合は `DriveApiError("UNAUTHORIZED")` を送出する。
   - 非 2xx 応答・不正レスポンス・通信断時は、トークンを含まない診断ログ（`scope: "gdrive-folder"` または `"gdrive-sync"`）を記録し、以下の決定論的マッピングで `DriveApiError` を送出する（`AbortSignal` 中断時は `AbortError` を非ログでそのまま再送出する）：
     - `401`（リトライ後含む）: `"UNAUTHORIZED"`
     - `429`、またはエラー JSON 内の `reason` に `"rateLimitExceeded"` / `"userRateLimitExceeded"` を含む `403`: `"RATE_LIMITED"`
     - 上記以外の `403`: `"FORBIDDEN"`
     - `404`: `"NOT_FOUND"`
     - `410`（`changes.list` の `startPageToken` 失効）は常に `"TOKEN_EXPIRED"`。また `changes.list` 呼び出し時に明示オプション `treatInvalidPageTokenAsExpired: true` が指定されている場合（`GoogleDriveFolderClient` では `false` 維持）に限り、`400` かつエラー JSON 内の `reason` が `"invalid"` / `"badRequest"` であり、`errors[].location === "pageToken"` または `error.message`（大小非区別）に `"pagetoken"` を含む場合も `"TOKEN_EXPIRED"` へ変換する
     - `5xx`、上記以外の `400`、JSON パース失敗／必須フィールド欠落、またはネットワーク通信断: `"NETWORK_ERROR"`
   - **レート制限指数バックオフ（同期クライアント用オプション）**: `driveHttpClient` に `maxRateLimitRetries`（デフォルト `0`、`GoogleDriveSyncClient` では `3`）・`baseBackoffMs`（デフォルト `500`）・`sleepFn`（UT 注入可能）を設け、`RATE_LIMITED` 応答時に `500ms → 1000ms → 2000ms` の最大 3 回自動リトライを行う（リトライ待機中の `AbortSignal` 発火時は即座に `AbortError` を送出）。
2. **`resolveFolderById(folderId, signal?)`（URL / ID 直接登録時の検証）**:
   - 入力 `folderId.trim().toLowerCase() === "root"` の場合は通信を行わず `DriveApiError("FORBIDDEN")` で拒否する二重ガードを設ける。
   - `GET https://www.googleapis.com/drive/v3/files/${encodeURIComponent(folderId)}?fields=id,name,mimeType,trashed&supportsAllDrives=true` を実行する。
   - `mimeType !== "application/vnd.google-apps.folder"` の場合は `DriveApiError("NOT_A_FOLDER")`、`trashed === true` の場合は `DriveApiError("FOLDER_TRASHED")` を送出し、ZIP ファイルやゴミ箱内フォルダの誤登録を防ぐ。
3. **`listChildFolders(parentFolderId, options?)`（アプリ内フォルダ階層選択モーダル用）**:
   - ルート起点は `"root"`（マイドライブ直下）とする。
   - クエリインジェクション防止のため `parentFolderId` 内の `\` と `'` をエスケープした上で、`q='${escapedParentId}' in parents and mimeType = 'application/vnd.google-apps.folder' and trashed = false`、`orderBy=name_natural`、`pageSize=100`、`fields=nextPageToken,files(id,name,mimeType,trashed)`、`includeItemsFromAllDrives=true`、`supportsAllDrives=true`（＋ `pageToken` 指定時は付与）で `GET https://www.googleapis.com/drive/v3/files` を実行する。

---

## 5. 指定ルート限定 Drive スキャン ＆ `changes.list` 増分差分同期仕様（`v0.2 [2/4]`）

### 5.1 `DriveSyncClient` ＆ `DriveSyncEngine` インターフェース契約

```ts
export interface DriveSyncFileItem {
  readonly id: string;
  readonly name: string;
  readonly mimeType: string;
  readonly parents: readonly string[];
  /** Drive API の整数バイトサイズ（フォルダ時は null） */
  readonly size: number | null;
  readonly md5Checksum: string | null;
  /** UNIX ms（RFC3339 modifiedTime から変換） */
  readonly modifiedTime: number;
  readonly trashed: boolean;
}

export interface DriveSyncFilesPage {
  readonly files: readonly DriveSyncFileItem[];
  readonly nextPageToken: string | null;
}

export interface DriveChangeItem {
  readonly fileId: string;
  readonly removed: boolean;
  readonly file: DriveSyncFileItem | null;
}

export interface DriveChangesPage {
  readonly changes: readonly DriveChangeItem[];
  readonly nextPageToken: string | null;
  readonly newStartPageToken: string | null;
}

export interface DriveSyncClient {
  getStartPageToken(signal?: AbortSignal): Promise<string>;
  listItemsInParents(
    parentFolderIds: readonly string[],
    options?: {
      readonly pageToken?: string;
      readonly signal?: AbortSignal;
    },
  ): Promise<DriveSyncFilesPage>;
  getFileMetadata(
    fileId: string,
    signal?: AbortSignal,
  ): Promise<DriveSyncFileItem | null>;
  listChanges(
    pageToken: string,
    options?: {
      readonly signal?: AbortSignal;
    },
  ): Promise<DriveChangesPage>;
}

export type DriveSyncMode = "full" | "incremental" | "skipped-no-roots";

export interface DriveSyncResult {
  readonly mode: DriveSyncMode;
  readonly scannedRoots: number;
  readonly upsertedVolumes: number;
  readonly trashedVolumes: number;
  readonly invalidatedZipCaches: number;
  readonly syncedAt: number;
}

export interface DriveSyncOptions {
  readonly forceFullScan?: boolean;
  readonly signal?: AbortSignal;
}

export interface DriveSyncEngine {
  sync(options?: DriveSyncOptions): Promise<DriveSyncResult>;
}
```

### 5.2 REST API クエリ契約（`GoogleDriveSyncClient`）

1. **`getStartPageToken(signal?)`**:
   - `GET https://www.googleapis.com/drive/v3/changes/startPageToken?supportsAllDrives=true` を呼び出し、非空の `startPageToken` を返す。
2. **`listItemsInParents(parentFolderIds, options?)`**:
   - 複数親フォルダ ID（1 バッチ最大 20 件、`escapeDriveQueryValue` でエスケープ）を `('id1' in parents or 'id2' in parents) and trashed = false` として束ね、`pageSize=1000`、`fields=nextPageToken,files(id,name,mimeType,parents,size,md5Checksum,modifiedTime,trashed)`、`includeItemsFromAllDrives=true`、`supportsAllDrives=true` で `GET https://www.googleapis.com/drive/v3/files` を実行する。
   - **JS 側拡張子厳密判定**: Drive 上で `.cbz` が `application/octet-stream` 等になる MIME 揺れを取りこぼさないよう、`files.list` 段階ではフォルダ＋非フォルダ双方を取得し、エンジン側で `mimeType === "application/vnd.google-apps.folder"`（サブフォルダ探索対象）と `/\.(zip|cbz)$/i.test(file.name)`（アーカイブ取り込み対象）を厳密分類する。
3. **`getFileMetadata(fileId, signal?)`**:
   - `GET https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?fields=id,name,mimeType,parents,size,md5Checksum,modifiedTime,trashed&supportsAllDrives=true` を実行する。`404 NOT_FOUND` 時は `null` を返却し、未知親フォルダ遡り時のアクセス不可・削除済み親を安全にルート外扱いとする。
4. **`listChanges(pageToken, options?)`**:
   - `GET https://www.googleapis.com/drive/v3/changes?pageToken=${encodeURIComponent(pageToken)}&pageSize=1000&includeRemoved=true&includeItemsFromAllDrives=true&supportsAllDrives=true&fields=nextPageToken,newStartPageToken,changes(fileId,removed,file(id,name,mimeType,parents,size,md5Checksum,modifiedTime,trashed))` を実行する。`410 Gone` 等は `DriveApiError("TOKEN_EXPIRED")` へマッピングする。

### 5.3 同期オーケストレーション契約（`DriveSyncEngine`）

1. **排他ロック（直列化）**:
   - 内部 Promise キューにより `sync()` の多重並列呼び出しを直列化し、DB トランザクションと `driveStartPageToken` の競合を防止する。
2. **有効ルート 0 件時の早期リターン**:
   - `DriveSyncRootsRepository.listActive()` から `enabled === 1` の有効ルート群を抽出する。0 件の場合は API 通信および既存 `volumes` の破壊を行わず `{ mode: "skipped-no-roots", ... }` を返す（本棚クエリ側で有効ルート所属のみ表示するため、一時無効化・解除されたルートの既存巻や `coverBlob` は安全に保持される）。
3. **フルスキャン vs. 差分同期の自動切替**:
   - 以下のいずれかに該当する場合は **フルスキャン（`mode: "full"`）** を実行し、それ以外は **`changes.list` 差分同期（`mode: "incremental"`）** を実行する：
     1. `options.forceFullScan === true`
     2. `syncMeta['driveStartPageToken']` が未保存または空
     3. `syncMeta['syncedFolderIds']` が未保存（`null`、既存 DB アップグレード直後・破損自動削除後を含む）
     4. `syncMeta['syncedRootFolderIds']`（JSON 配列）に含まれていない新規追加／再有効化された有効ルートフォルダ ID が存在する
     5. 差分同期中に `DriveApiError("TOKEN_EXPIRED")`（`410` 等）を受信した（自動的にフルスキャンへフォールバック）
4. **フルスキャン（バッチ BFS ＋ スキャン前トークン確保）**:
   - **開始前トークン取得**: スキャン中の変更取りこぼしを防ぐため、**BFS 開始前に `getStartPageToken()` を取得** する。
   - **バッチ BFS 走査**: 有効ルート群を初期キューとし、訪問済みフォルダセット（循環参照ガード）と `folderAncestryMap`（`folderId -> { rootFolderId, folderName, parentFolderId }`）を構築しつつ、最大 20 親 ID バッチ＋`nextPageToken` 全ページで子フォルダと `.zip`/`.cbz` ファイルを収集する（子フォルダがさらにサブフォルダを持つ場合は次段キューへ投入）。BFS で訪問したルート以外の全サブフォルダ ID 集合を `syncedFolderIds`（昇順ソート配列）として確保する。
   - **ルート内消失ファイルのゴミ箱化**: 今回のフルスキャン対象となった有効ルート群（`enabledRootIds`）に紐づく既存 `volumes` のうち、スキャン結果に含まれなかった `driveFileId` は Drive 側で削除・ゴミ箱・ルート外移動されたとみなし `isTrashed = 1` に更新する（無効化中ルートの `volumes` には触れない）。
5. **`changes.list` 差分同期（フォルダ変更フルスキャン切替・未知親遡り・無効ルート保護）**:
   - 保存済み `driveStartPageToken` から `nextPageToken` が尽きて `newStartPageToken` が得られるまで全変更イベントを収集する（同一 `fileId` への複数イベントは最新イベントで畳み込み）。
   - **フォルダ単位の変更イベント（多段中間フォルダ削除・ルート外移動・子ファイル個別イベント不発対策）**: Google Drive API はフォルダの移動・ゴミ箱化・完全削除・リネーム時に配下ファイルの個別イベントを発行しない。このため `syncMeta['syncedFolderIds']` と有効ルート所属 `volumes` の `parentFolderId`（ルート自身を除く）の和集合を既知サブフォルダ集合（`knownSubfolderIds`）として構築し、Pass 1 で ① `removed === true` で `fileId` が `enabledRootIds` または `knownSubfolderIds` に含まれる場合、または ② `file?.mimeType === "application/vnd.google-apps.folder"` であり当該フォルダが `enabledRootIds`・`knownSubfolderIds` に含まれるか親遡りで有効ルート配下に帰属する場合は、即座にフルスキャン（`mode: "full"`）へ自動フォールバックして配下全体の整合性を回復する。
   - **削除・ゴミ箱・ルート外移動時の無効化ルート保護**: `removed === true` / `file?.trashed === true` または親遡りで有効ルートへ到達しなかった `.zip`/`.cbz` について `isTrashed = 1` を設定する対象は、**現在有効なルートに所属する既存巻（`enabledRootIds.has(existing.rootFolderId)`）のみ** とする。一時無効化中ルート（`enabled = 0`）に所属する既存 `volumes` には一切触れない。
   - **未知親フォルダ遡りの打ち切り条件と既知サブフォルダ追記**: 有効な `.zip`/`.cbz` の `parents[0]` が有効ルート自身か既知サブフォルダかを確認し、未知の場合は `getFileMetadata(parentId)` で親方向へ最大深度ガード（32 階層・循環防止セット・結果メモ化キャッシュ `ancestorCache`）付きで遡る。途中の祖先フォルダで **`metadata === null || metadata.trashed === true || metadata.parents.length === 0`** を検出した場合は即座に「有効ルート外」と判定して遡りを打ち切る。有効 `rootFolderId` へ到達すれば取り込み／更新（`isTrashed = 0`）し、`ancestorCache` で有効ルート配下と解決された中間サブフォルダ ID も `knownSubfolderIds` へ追記して保存する。
6. **ファイル名パース・LWW `updatedAt` 保護・MD5 キャッシュ無効化・リネーム追従**:
   - 新規ファイルは [filename-parser.md](filename-parser.md) の `parseMangaFilename({ fileName, parentFolderName, isParentSyncRoot })` で解析し、`normalizedTitleKey` で既存 `series`（未削除）へ名寄せ（無ければ UUID v4 で新規作成）して `volumes` へ登録する。`series.metadataLocked === false` かつ新規著者がある場合は `series.authors` へ重複排除マージする。
   - 既存 `volumes`（`driveFileId` 一致）更新時：
     - **LWW タイムスタンプ非汚染**: **`volumes.updatedAt` および `series.updatedAt` は一切変更しない**（新規作成時のみ `addedAt = updatedAt = now`）。
     - **MD5 / サイズ変化時のキャッシュ・表紙無効化**: `prev.md5Checksum !== next.md5Checksum || prev.fileSize !== next.fileSize` の場合、旧キャッシュキー `gdrive:${driveFileId}:${prev.md5Checksum ?? prev.fileSize}` を `ZipIndexCacheRepository.delete()` で即時削除し、`coverBlob = null`, `coverStatus = "pending"`, `coverUpdatedAt = null` へリセットする。
     - **リネーム・サブフォルダ移動・強制フルスキャン時の再パース判定（`R1-03`, `R1-14`）**: 現行 UI には巻単位タイトル／巻数の手動編集機能が存在せず `volumes.updatedAt` の更新は表紙設定変更（`updateCoverSettings`）のみであるため、`rawFileName` / `parentFolderId` が変化した際、または `options.forceFullScan === true` の強制フルスキャン実行時は `volumes.updatedAt === volumes.addedAt` の一致有無を問わず、所属シリーズが `metadataLocked === false`（または旧シリーズ欠損）であれば最新パーサーで再パースして `seriesId`・`volumeNumber`・`volumeLabel` を自動追従する（`volumes.updatedAt` / `series.updatedAt` 非汚染および `updateCoverSettings` の `updatedAt` 更新は維持）。さらに `options.forceFullScan === true` では `SeriesRepository.findOrCreateByParsedTitle(..., { refreshParsedTitleIfUnedited: true })` を渡し、`_` 正規化等により既存シリーズと同一キー衝突した未ロック・未手動編集シリーズ（`metadataLocked === false && series.updatedAt === series.addedAt`）の `title`・`sourceTitleKeys`・未解決時 `titleReading`（および `not_found` → `pending` リセット）も `updatedAt` 非汚染のまま同期更新する。既存巻が別シリーズ（`oldSeriesId !== nextSeriesId`）へ再名寄せ移動した場合は、移動巻の `readingProgress.lastReadAt` と（旧シリーズが非ゴミ箱巻 0 冊となった場合の）旧シリーズ `lastReadAt` の最大値を `nextSeries.lastReadAt` へ `updatedAt` 非汚染で引き継ぎ、旧シリーズが非ゴミ箱巻 0 冊となった場合はアクティブな `seriesCollections` メンバーシップも重複なしで `nextSeriesId` へ引き継ぐ。全巻が別シリーズへ移動して 0 巻となった旧シリーズは [db-schema.md §3.5](../db-schema.md#35-series作品シリーズ--v02) に従い本棚・書誌補完対象から自動除外される。所属シリーズが `metadataLocked === true` の場合は物理情報（`rawFileName`, `parentFolderId`, `rootFolderId`, `fileSize`, `md5Checksum`, `driveModifiedTime`, `isTrashed`）のみ更新する。
7. **トークン・`syncedRootFolderIds`・`syncedFolderIds` 更新の原子性（途中失敗保護）**:
   - ページネーション途中での通信エラー・`RATE_LIMITED` 上限超過・`AbortError` 発生時は `driveStartPageToken` を一切更新しない。
   - 全 API ページ取得および `series` / `volumes` の Dexie 反映が完了した後にのみ、`driveStartPageToken`・`lastDriveSyncAt`・`syncedRootFolderIds`（**同期完了時点の有効ルート ID 配列 `[...enabledRootIds].sort()` で上書き保存**。一時無効化中に別ルートで同期が走った後、再有効化すると不一致を検知して自動的にフルスキャンが起動する）・`syncedFolderIds`（フルスキャン時は BFS で訪問した全サブフォルダ ID 配列、増分同期時は既知＋新規解決サブフォルダ ID 配列を昇順保存）を単一トランザクションで `syncMeta` へ原子保存する。

---

## 6. 受け入れ条件（`AC-GD-xx`）

|   AC ID    | 受け入れ条件                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| :--------: | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `AC-GD-01` | Android ネイティブ環境では `GoogleAuthPlugin.java`（新規 `signIn`: `drive.readonly` + `drive.appdata` 要求、`restoreSession` / `refreshAccessToken`: 2 スコープ → `drive.readonly` 単独透過フォールバック、`authorizeAppDataScope`: 増分同意）により同意画面認可（既認可時の即時成功分岐・`getAuthorizationResultFromIntent`・`getGrantedScopes()` 厳密判定による `hasReadonlyScope` 必須検証含む）・起動時サイレント復元（オフライン時の `SharedPreferences` 保護含む）・`@Nullable` 安全なメールアドレス取得（`drive/v3/about` 補完・増分同意時 `allowCachedPrefEmail = true` による既存メール保護含む）・`clearToken`＋`revoke` サインアウトが動作する。 |
| `AC-GD-02` | Web / Vitest / Storybook / Playwright IT 環境では外部認証設定なしで `MockGoogleAuthAdapter` へ自動フォールバックし、全ビルド・テストが 100% ゼロコンフィグで動作する（`NFR-05`）。                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `AC-GD-03` | `GoogleAuthTokenManager` はトークン残り有効期限 5 分未満または `forceRefresh: true` 時に並列呼び出しを Single-Flight Promise で 1 回の更新に集約し、かつ時差 `401` 到着時は `failedToken` 比較（Compare-and-Refresh）により新トークンの二重 `clearToken` を防止し、`authEpoch` によりサインアウト後の古い更新結果による状態逆転を遮断する。                                                                                                                                                                                                                                                                                                                 |
| `AC-GD-04` | `getCachedSession()` 同期参照および変化時発火の `subscribeSession` を通じて `CoordinatorWorkerApi.updateAccessToken` へ最新トークン（サインアウト時は `null`）が配信され、サインアウト時も IndexedDB の `driveSyncRoots`・`readingProgress` は削除されず保持される。                                                                                                                                                                                                                                                                                                                                                                                        |
| `AC-GD-05` | `redactSensitiveText` は `Bearer <token>`・クエリ/JSON 機密キーに加え、単体の `ya29.*` Google アクセストークンもすべて `[REDACTED]` へマスクする。                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `AC-GD-06` | `parseDriveFolderInput` は Google Drive フォルダ URL（`/drive/folders/<ID>`, `/drive/u/<N>/folders/<ID>`, `/open?id=<ID>`）および直接フォルダ ID を正規化抽出し、予約語 `"root"`（大小文字非区別、直接入力・URL 双方）・非フォルダ URL（`/file/d/...`）・不正文字列をすべて拒否（`null`）する。                                                                                                                                                                                                                                                                                                                                                             |
| `AC-GD-07` | `GoogleDriveFolderClient` は `resolveFolderById` で非フォルダ（`NOT_A_FOLDER`）・ゴミ箱済み（`FOLDER_TRASHED`）・存在しない ID（`NOT_FOUND`）・レート制限（`RATE_LIMITED`）等を決定論的に検証拒否し、`listChildFolders` でサブフォルダ一覧と `nextPageToken` を取得でき、`401` 時は `failedToken` 付き Single-Flight 更新後に 1 回透過リトライする。                                                                                                                                                                                                                                                                                                        |
| `AC-GD-08` | `src/bridges/oauth/` および `src/providers/gdrive/` の全純粋 TypeScript モジュール（`types.ts` 除く）が実通信ゼロのフィクスチャ／モック単体テストで C0/C1/Functions/Lines 100% を PASS する。                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `AC-GD-09` | `DriveSyncEngine` は `enabled === 1 && deletedAt === null` の `driveSyncRoots` 配下（多段サブフォルダ含む）にある `.zip` / `.cbz` のみをバッチ BFS で取り込み、対象外フォルダの ZIP や非アーカイブファイルを除外する。有効ルート 0 件時は API 通信を行わず既存データを保護する。                                                                                                                                                                                                                                                                                                                                                                            |
| `AC-GD-10` | `DriveSyncEngine` はフルスキャン開始前に取得した `startPageToken`・`syncedRootFolderIds`・`syncedFolderIds`（BFS 訪問済み全サブフォルダ ID）を全ページ取得・DB 反映完了後にのみ `syncMeta` へ原子保存し、2 回目以降は `changes.list` で増分差分同期（未知親フォルダ遡り判定［ゴミ箱祖先で即打切り＋解決済み中間フォルダの `syncedFolderIds` 追記］・移動追従・有効ルート所属巻のみの `isTrashed = 1` 更新［無効化中ルート保護］・多段中間フォルダの完全削除/ルート外移動を含むフォルダ単位変更や `syncedFolderIds === null`・`410 TOKEN_EXPIRED`・新規/再有効化ルート検出時の自動フルスキャン切替）を実行する。                                             |
| `AC-GD-11` | 同一 `driveFileId` の `md5Checksum` または `fileSize` が変化した場合、旧キーの `zipIndexCache` を即時削除し `coverBlob = null` / `coverStatus = "pending"` / `coverUpdatedAt = null` へリセットする。また同期処理全体を通じて既存 `series.updatedAt` / `volumes.updatedAt` を一切変更しない（LWW 非汚染）。                                                                                                                                                                                                                                                                                                                                                 |
| `AC-GD-12` | Drive 上でのリネーム・サブフォルダ移動時、または `forceFullScan: true` の強制フルスキャン実行時に、所属シリーズが未ロック（`series.metadataLocked === false`、表紙設定変更済みで `volume.updatedAt !== volume.addedAt` の巻も含む）なら最新ファイル名パーサー再実行で `seriesId`・巻数および未編集衝突シリーズの `title`/`titleReading`/`sourceTitleKeys`（`not_found` → `pending` 含む、`updatedAt` 非汚染）を自動追従し、別シリーズへ再名寄せ移動時は `lastReadAt`・（空旧シリーズ時の）`seriesCollections` を引き継ぐこと。`series.metadataLocked === true` の場合は物理属性のみ更新する。                                                               |
| `AC-GD-13` | `GoogleDriveSyncClient` は `429` および `403 (rateLimitExceeded / userRateLimitExceeded)` 時に最大 3 回の指数バックオフリトライを行い、`DriveSyncEngine` は内部排他ロックで多重同期呼び出しを直列化し、途中失敗・`AbortError` 時は `driveStartPageToken` を一切進めない。                                                                                                                                                                                                                                                                                                                                                                                   |
| `AC-GD-14` | Web / Vitest / Playwright IT 環境では `MockDriveSyncClient` へ自動フォールバックし、実ネットワークなしでフルスキャン・差分同期・ルート切替・リネーム・MD5 更新の一貫動作を検証できる（`NFR-05`）。                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| `AC-GD-15` | 既存 `drive.readonly` のみ連携済みユーザーが `restoreSession()` / `refreshAccessToken()` を実行した際、`SharedPreferences` を消去せず `hasAppDataScope: false` の `connected` セッションを維持し、閲覧・Drive 同期・表紙抽出を継続できる（`#300`）。                                                                                                                                                                                                                                                                                                                                                                                                        |
| `AC-GD-16` | `authorizeAppDataScope()` はキャンセル・通信障害・個別スコープ非選択時（`hasReadonlyScope === false` 含む）も既存 `drive.readonly` セッション・保存済みメールアドレス（`allowCachedPrefEmail = true`）・`SharedPreferences` を一切破壊せず維持し、成功時は `sessionWriteEpoch` 加算＋`inflightRestorePromise`/`inflightRefreshPromise` 破棄により先行 restore/refresh の `hasAppDataScope: false` 上書きを防ぎ、進行中 `authEpoch` 割り込み時は `signOut()` → `AUTH_REQUIRED` / `signIn()` → `AUTH_CANCELLED` を送出して結果を破棄する（`#300`）。                                                                                                          |
| `AC-GD-17` | `GoogleAuthTokenManager` は全アダプタ応答で `hasAppDataScope` 省略を `false`（fail-closed）へ正規化し、`MockGoogleAuthAdapter` が `hasAppDataScope` 状態・`setAppDataScopeGranted`・キャンセル/個別拒否シミュレーションを提供し、WebDriver セッション永続化（`PersistedMockGoogleAuthSession` 省略時 `true`）でも後方互換付きで維持される（`#300`）。                                                                                                                                                                                                                                                                                                       |
