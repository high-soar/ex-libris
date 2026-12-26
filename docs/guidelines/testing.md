---
type: guideline
title: "テスト・実装規律の正本（SSOT）"
description: "ExLibrisの4層テスト体系（Streaming Engine / Metadata Provider / Dexie Storage / WebGL2 Viewer & Bridge）、TDDコミット規約、1対1 Story/UT、親子分離、C0/C1 100%、VRT、およびKaizen再発防止ルールの正本。"
status: "Approved"
updated: "2026-12-26"
tags:
  [
    testing,
    tdd,
    vrt,
    storybook,
    vitest,
    playwright,
    webgl2,
    worker,
    dexie,
    coverage,
  ]
related_specs:
  - docs/index.md
  - docs/guidelines/workflow.md
  - docs/specs/architecture.md
  - docs/quality/bug-and-handover-log.md
related_tests: []
---

# テスト・実装規律の正本（SSOT）

本ドキュメントは、ExLibris（React + TypeScript + Vite + Capacitor + Web Workers + Raw WebGL2 + Dexie.js）における TDD（テスト駆動開発）、4層アーキテクチャのテスト責務境界、Storybook / Portable Stories / VRT 規約、カバレッジ基準、および前身プロジェクト（Yommy `v1.2`）から継承した再発防止（Kaizen）ルールの正本（Single Source of Truth）です。

---

## 1. 基本原則（9つの鉄則）

1. **仕様・設計正本（SSOT）準拠**:
   `docs/specs/` 配下の設計書（`architecture.md`, `db-schema.md`, `features/*.md`, `engine/*.md`, `providers/*.md`）に定義された契約・受け入れ条件（`AC-xx`）を忠実に実装する。未定義の仕様を推測で実装してはならない。
2. **テストファースト（TDD）の徹底**:
   すべての機能実装・バグ修正は、単体テストを先に書く **Red（失敗確認） → Green（最小実装） → Refactor（構造改善）** のサイクルで進め、各ステップで個別にコミットを刻む。
3. **4層アーキテクチャ・Worker コア・Capacitor Bridge の抽象化分離**:
   `Streaming & Binary Engine Layer`、`Metadata & Filename Provider Layer`、`Storage & Sync Layer`、`WebGL2 Viewer, UI & Bridge Layer` の責務を明確に分離し、Web Worker エントリー・WebGL2 コンテキスト・Capacitor ネイティブ機能（`CapacitorHttp`, Google OAuth, VolumeKey 等）は薄いアダプター層で抽象化して、Vitest / Storybook / Playwright 上で 100% 決定論的にテスト可能にする。
4. **テスト配置の統一（Co-location）**:
   単体テスト（`*.test.ts`, `*.test.tsx`）および Storybook ファイル（`*.stories.tsx`）は、対象ソースファイルと同一ディレクトリに配置する。
5. **例外なしの 1 対 1 対応原則**:
   - 全 `*.tsx` ファイル（初期マウント `src/main.tsx` を除く）に対して、同階層に **`*.stories.tsx`（必須）** と **`*.test.tsx`（Portable Stories `composeStories` 全件実行 ＋ ロジック補完）** を 1 対 1 で作成する。
   - 全 `*.ts` ファイル（型定義専用ファイル `types.ts` / `*.d.ts`、静的フィクスチャ `src/**/__fixtures__/*.ts`、テスト環境セットアップ `src/test/**`、および `Comlink.expose` 等のみを行う数行の Web Worker エントリーラッパー `*.worker.ts` を除く）に対して、同階層に **`*.test.ts`** を 1 対 1 で作成する（実行時定数ファイル `constants/*.ts`、バレルエクスポート `index.ts`、GLSL シェーダー定数モジュール、および Worker から抽出した `*Core.ts` / `*Transfer.ts` はすべて対象）。
6. **親子コンポーネント完全分離原則（`vi.spyOn(...).mockImplementation(() => null)` 徹底）**:
   Container / Page 等の親テストでは、直下の子コンポーネントに `vi.spyOn(...).mockImplementation(() => null)` を適用して子・孫の DOM 描画やタイマー/WebGL 初期化の巻き込みを根絶し、「状態管理・Loading/Error/Ready の切り替え・子への Props ＆ コールバック配線」のみを決定論的に検証する（ただし、ルート統合テスト `App.test.tsx` 等で Context 供給自体が責務である薄い純粋 Context Provider ラッパー［`RouterProvider`, `ServiceProvider`］のみ例外として透過させ、その配下の画面コンポーネント［`BookshelfPage`, `ReaderPage`］を `vi.spyOn(...).mockImplementation(() => null)` で分離することを許可する）。`describe` 先頭には必ず `afterEach(() => { vi.restoreAllMocks(); })` を配置する。
7. **C0 / C1 / Functions 100% カバレッジ原則**:
   `src/` 配下の全対象ファイルにおいて、ステートメント（C0）・分岐（C1）・関数（Functions）・行（Lines）カバレッジ **100%** を必須基準とする。
8. **Storybook VRT（2 パターン最適化：768px/1280px ＆ 375px）**:
   視覚的回帰テスト（VRT）は Storybook の全 Story を対象としてストーリー `title` 接頭辞に応じた **2 パターン構成**（CI 実行時間増ゼロ）で実施する（`tags: ["skip-vrt"]` の付与は、非表示モーダル `isOpen: false` およびコンポーネント本体が `null` を返却する非表示空状態ストーリーのみ許可する）。Playwright IT では VRT を行わず画面遷移と機能結合の振る舞い検証に専念する：
   - **リーダー系（`Reader/*`, `WebGL/*`）**: **1280px×800px（タブレット横・見開き想定）および 375px×667px（スマホ縦・単ページ想定）**
   - **本棚・エントランス・詳細・設定・シェル共通系（上記以外すべて：`Bookshelf/*`, `SeriesDetail/*`, `Settings/*`, `Shell/*`, `App/*`, `Router/*`, `Shared/*`）**: **768px×1024px（タブレット縦・4列棚板想定）および 375px×667px（スマホ縦・3列棚板想定）**
9. **不備記録と原因分類 `D`（設計不備）の即時設計同期義務**:
   実装・テスト・AIレビュー中に検出された不備は製品コードと支援成果物を分離して記録する。原因が `D`（設計・仕様の誤認や不備）である場合、**コードのみを修正して設計書を放置することは厳禁**とし、必ず同一 PR 内で `docs/specs/` の設計書（App 全体正本および進行中の差分仕様）も同時修正する。

---

## 2. ExLibris 4層アーキテクチャ別の SSOT とテスト規律

```mermaid
flowchart TB
    subgraph L1 ["1. Streaming & Binary Engine Layer (I/O・ZIP64・Worker・L2キャッシュ層)"]
        E_SSOT["<b>SSOT</b>: <code>docs/specs/engine/*.md</code><br>＋ <code>RandomAccessReader</code> / Worker RPC 型契約"]
        E_TEST["<b>UT (Vitest)</b>: 実通信ゼロ。合成バイナリZIP/ZIP64/CP932フィクスチャを入力し<br>1 RTT LFH切り出し・ギャップ分割・L2 LRU・バイト予算先読みを 100% 検証"]
    end

    subgraph L2 ["2. Metadata & Filename Provider Layer (ファイル名解析・公開書誌API層)"]
        M_SSOT["<b>SSOT</b>: <code>docs/specs/providers/*.md</code><br>＋ <code>__fixtures__/*.{xml,json}</code>"]
        M_TEST["<b>UT (Vitest)</b>: NDL / Google Books / AniList（楽天ブックスは v1.1+ 任意拡張）応答フィクスチャと<br>自炊ファイル名パターンから著者・巻数・読み仮名抽出を 100% 検証"]
    end

    subgraph L3 ["3. Storage & Sync Layer (Dexie.js 仮想本棚DB・同期管理層)"]
        S_SSOT["<b>SSOT</b>: <code>docs/specs/db-schema.md</code><br>＋ Repository / Sync インターフェース"]
        S_TEST["<b>UT / IT</b>: <code>fake-indexeddb</code> ＋ <code>resetTestDb()</code> により<br>仮想本棚複合検索・目次キャッシュ・Drive差分同期・LWWバックアップを決定論的検証"]
    end

    subgraph L4 ["4. WebGL2 Viewer, UI & Bridge Layer (生WebGL2シェーダー・L1キャッシュ・UI・ネイティブ連携層)"]
        V_SSOT["<b>SSOT</b>: <code>docs/specs/features/*.md</code><br>＋ WebGL2 Pipeline / Capacitor Bridge 契約"]
        V_TEST["<b>UT & VRT (Storybook + Vitest)</b>: <code>bitmap.close()</code> 解放検証・<code>MAX_TEXTURE_SIZE</code> ガード、<br>1対1 Story/UT・親子完全分離・2パターン VRT［768px/1280px ＆ 375px］(SwiftShader WebGL2)"]
    end

    L1 --> L3
    L2 --> L3
    L1 --> L4
    L3 --> L4
```

### 2.1 Streaming & Binary Engine Layer（ZIP/ZIP64解析・Coordinator/Decode Worker・L2キャッシュ層）

- **バイナリフィクスチャによる実通信ゼロ TDD**:
  - 単体テストでは外部ネットワーク通信を一切行わない。テスト用の合成 ZIP / ZIP64 バイナリビルダー（`__fixtures__/zipBuilder.ts`）を用意し、以下の全境界ケースを `Uint8Array` 上で決定論的に生成・検証する：
    1. CDH と LFH で `extraFieldLength` が異なるケースの **1 RTT ゼロコピー切り出し**、および Bit 3（Data Descriptor）有効時に LFH `compressedSize=0` ではなく CDH 側サイズを採用すること。
    2. 論理ページ順と物理オフセット順が不一致／64KB 超のギャップがある場合に、無駄な中間領域をダウンロードせず Range リクエストを分割すること。
    3. 4GB 超・数千ページの **ZIP64 EOCD Locator / EOCD**、初回末尾 128KB に収まらない場合の追加 1 RTT フォールバック、および `0x0001` Extra Field の飽和項目のみ読み進める厳密パース。
    4. UTF-8 フラグ（Bit 11）未設定時の `TextDecoder('utf-8', { fatal: true })` → `TextDecoder('shift-jis')`（CP932）フォールバック、`__MACOSX/`・`._*`・`Thumbs.db` 除外、および `Intl.Collator('ja', { numeric: true, sensitivity: 'base' })` セグメント自然順ソート。
    5. Fast-Path（初回・シーク直後の最小 1〜2 ページ単独取得）とバイト予算制（8〜12MB 上限）Warm Prefetch、およびシーク時の `AbortController` キャンセルと L2 キャッシュ（60〜100MB `Uint8Array`）LRU 退避。
- **Worker コアとエントリーポイントの分離 ＆ 異常終了時即時遮断**:
  - `CoordinatorCore` や `DecodePoolCore` は Worker グローバル（`self`）に直接依存しない純粋な TypeScript クラスとして実装し、Vitest で C0/C1/Functions 100% を直接検証する。`*.worker.ts` は `Comlink.expose(...)` とエラーハンドラ登録・結線のみを行う最小ブートストラップに留め、**条件分岐（`if` / 三項演算子）や `Transferable` 抽出・バッファ所有権判定は必ず純関数モジュール（例: `coordinatorTransfer.ts`）へ分離して 100% UT 対象とする**。
  - Worker インスタンス管理側（`coordinatorClient`, `DecodeWorkerPool`）は `error` / `messageerror` イベントを必ず購読して診断ログを記録し、保留中・後続 RPC を永久ハングさせず `READ_ERROR` / `DECODE_FAILED` で即時 reject することを UT で検証する。

### 2.2 Metadata & Filename Provider Layer（ファイル名解析・公開書誌API層）

- **`CapacitorHttp` のグローバルパッチ禁止鉄則**:
  - `capacitor.config.ts` の `CapacitorHttp.enabled` は必ず **`false`** とする（`true` にすると `window.fetch` がネイティブブリッジ経由の Base64 変換に置き換わり、大容量 ZIP の高速バイナリストリーミングが阻害されるため）。
  - Google Drive Range ストリーミングは Chromium 標準 `fetch`（`ArrayBuffer` 直接取得）を使用し、CORS 制限がある公開書誌 API（NDL OpenSearch / Google Books / AniList［楽天ブックスは `v1.1+` 任意拡張］）のみ `MetadataHttpClient` アダプター内部で明示的に `CapacitorHttp.request()` を呼び出す。
- **外部 JSON / XML 応答の要素単位型ガード規律**:
  - 外部書誌 API の JSON 応答配列（`items` / `media` / `errors` / `authors` / `tags` / `staff.edges` / `industryIdentifiers` 等）は要素単位で `isPlainObject` / `typeof` による型ガードを行い、`null`・プリミティブ・不正型フィールド混入による `TypeError` 送出（一過性障害誤認による無限再照会ループ化）を防ぐことを境界 UT で検証する（`R1-14`）。

### 2.3 Storage & Sync Layer（Dexie.js 仮想本棚DB・同期層）

- **`fake-indexeddb` と `resetTestDb()` によるテスト独立性 ＆ テストフック非本番制限**:
  - `src/test/setup.ts` で `fake-indexeddb/auto` を読み込み、各テストの `beforeEach` / `afterEach`（および Playwright IT の各テスト開始前）で必ず `resetTestDb()` を実行してテーブルデータを完全初期化する。
  - `window.__exLibrisServices.resetTestDb` 等のテスト用グローバルフック公開は `!Capacitor.isNativePlatform() && (DEV || MODE === "test" || navigator.webdriver === true)` に厳格限定し、ネイティブアプリや通常本番ビルドへ露出しないことを UT で検証する（`R1-12`）。
- **目次キャッシュ破損時の 1 回限り自己修復（`zipIndexCache`）**:
  - `zipIndexCache` から復元した `0RTT` セッションでページ読込失敗（`CORRUPT_ZIP` / `DECODE_FAILED`）が発生した場合は、破損キャッシュを自動削除して Central Directory 解析で 1 回限り再オープンする自己修復経路とアンカークランプを実装・UT 検証する（`R1-06`）。
- **新規フィールド追加時の全層伝播チェック（原因 `D` 再発防止）**:
  - Dexie スキーマ定義（バージョンアップ・マイグレーション含む）→ 型定義 → Repository → Store/Hook → Container/Page → View → Storybook/UT/IT の全層伝播を確認する。
- **LWW 同期タイムスタンプ保護規律**:
  - `appDataFolder` 端末間バックアップ・同期の競合調停用 `updatedAt` は、ユーザーの明示的な書誌編集・コレクション変更時のみ更新し、表紙 WebP 抽出や `ZipIndexCache` 保存などの定常バックグラウンド処理で更新してはならない。
- **エンティティ再名寄せ・ID 付け替え時の従属状態引き継ぎ規律**:
  - ファイル名再パースやリネーム等で巻の所属 `seriesId` が移動する処理では、`lastReadAt`・手動コレクション所属等の従属状態引き継ぎ（`updatedAt` 非汚染）を UT/IT で検証し、ビューモデルの `lastReadAt` は現在可視な巻の進捗から決定論的に算出する（`v0.5` Step 2 Kaizen）。
- **Android WebView 永続化前提の禁止 ＆ 初回水和前ロック・破損 warn 記録規律**:
  - Android WebView 実機では `navigator.storage.persist()` API が存在しても `persisted=false` が返る実測（`v0.6` Step 2 測定）を踏まえ、ローカル IndexedDB 単独での永続性を前提とせず外部バックアップ（`appDataFolder` 等）および起動時 `[storage]` 診断要約（非機密）で観測・保護する（`#283`, `v0.6` Step 2 実機知見）。
  - 設定編集・保存処理は `getDefaultSettingsBundle()` 等の初回非同期水和完了（resolve / reject）まで入力・リセット・保存を抑止し（ただし `isBackBlocked` には含めない）、破損 JSON 削除フォールバック時は `diagnosticLogger.warn("storage", ...)` を記録する（`v0.6` Step 2 Kaizen）。

### 2.4 WebGL2 Viewer, UI & Bridge Layer（生WebGL2描画・L1キャッシュ・UI・Bridge層）

- **L1 `ImageBitmap` の即時 `bitmap.close()` 検証義務**:
  - 高解像度スキャン画像による VRAM 枯渇（OOM クラッシュ）を防ぐため、L1 キャッシュ（`N-1`〜`N+2` の 3〜5 ページ制限）から外れた瞬間、巻クローズ時、およびリーダーアンマウント時に **`bitmap.close()` が漏れなく呼ばれること** を単体テストのスパイで必ずアサートする。
- **生 WebGL2 パイプラインのテストとヘッドレス SwiftShader VRT/IT**:
  - WebGL2 レンダラー（Mipmap 生成、シャープネス/白黒レベル補正シェーダー Uniform、`gl.MAX_TEXTURE_SIZE` 上限検知時の分割/リサイズフォールバック、コンテキストロスト `webglcontextlost` ハンドリング）は、注入可能な `WebGL2RenderingContext` モックによる単体テスト（C0/C1 100%）と、Playwright Chromium（`--use-gl=angle --use-angle=swiftshader`）による実シェーダー描画テストの双方で保証する。
- **Android ネイティブプラグイン ＆ UI ジェスチャー・ライフサイクル検証規律**:
  - Java ネイティブプラグイン（Google OAuth / VolumeKey 等）では、`ActivityResultContracts.StartIntentSenderForResult` ＋ `getBridge().saveCall`/`getSavedCall`/`releaseCall`（`@Deprecated` な `freeSavedCall()` は使用しない）、401 時の `clearToken` 先行呼び出し、`HttpURLConnection` での `POST` + `X-HTTP-Method-Override: PATCH`、`executor.execute()` の `RejectedExecutionException` 捕捉・`getContext()` `null` ガード（`R1-17`）、および `load()` / `handleOnDestroy()` での `static volatile` 状態リセットを徹底し、`scripts/android-build-config.test.ts` と CI `android-compile` ジョブで機械検証する。
  - Android 15+ 強制 Edge-to-Edge 環境でのシステムバー重なりを防ぐため、`capacitor.config.ts` の `adjustMarginsForEdgeToEdge: "auto"`、`MainActivity` のシステムバー外観固定、およびヘッダー/HUD の `env(safe-area-inset-*)` を `scripts/android-build-config.test.ts` とコンポーネント UT で継続保証する。
  - Android Chromium WebView で端末のオンライン復帰（`window` `online` イベント）を機能させるには `AndroidManifest.xml` への `android.permission.ACCESS_NETWORK_STATE` 宣言が必須であり、バックグラウンド中の復帰にも備え `document` `visibilitychange`（`visible`）自動再開と併せて UT および `scripts/android-build-config.test.ts` で検証する（`No. 83`, `No. 85`）。
  - Web 側でネイティブイベントを購読する際は `add*Listener` を先行登録してから有効化し、Promise には `.catch(() => {})`、および非同期解除ウィンドウでの誤発火を防ぐ `!isRemoved` ガードラッパーを付与する。
  - タッチジェスチャーでは `pointerStartRef` と `touchStartRef` を分離管理し（`pointercancel` による Touch 座標誤破棄防止）、複数の画面タップゾーンは幾何学的に排他配置して境界座標テストを行う。
  - 子コンポーネントのマウント `useEffect` から通知され得る致命的エラー状態（WebGL2 初期化失敗等）は親の非同期初期化リセット対象から分離し、`initialSnapshot` なしの通常マウント経路で子スパイが同期 `onFatalError` を発火してワーカー未起動かつエラー維持となることを UT で検証する。
  - オープン直後の非同期デフォルト設定取得（例: `getShaderDefaults()`）の反映ガードはページ遷移・回転で更新される `openEpoch` ではなく同一ランタイム／アーカイブセッション生存判定（`isCurrentRuntime`）へ結合し、早期操作でのデフォルト適用落ちを防ぐ（`R1-01`）。
  - 履歴遷移（`pushState` / `popstate`）を伴う画面終了契約（`TR-08` 等）は、UI ボタン/`Escape` だけでなく Playwright IT で `page.goBack()` → `page.goForward()` を検証し、`StrictMode` 再マウントと React 19 `popstate` 親先行アンマウント双方で正しく解放されることを UT/IT で保証する。
- **シークレット／プライバシー表示切替の 3 層検証規律**:
  - 非同期再読込を伴う秘匿切替（ON→OFF）では「pending 中の同期レンダーマスク」「再読込 reject 時の残留防止」「ページ非マウント時のストア一元安全化」を UT で必須検証し、Android OS タスクスイッチャーのサムネイル保護は JS マスクだけでなくネイティブ `FLAG_SECURE`（バックグラウンド中維持・フォアグラウンド復帰後解除）で担保する（`v0.5` Step 2 Kaizen）。
- **OffscreenCanvas 同期 ReadPixels・遅延 `ImageBitmap` 解放・WebView 再読込・`isBackBlocked` 遷移抑止規律（`v0.6` Kaizen）**:
  - Worker 内 `OffscreenCanvas.getContext("2d")` で `getImageData()` を行う際は `{ willReadFrequently: true }` を必須指定し（SwiftShader 同期ストール防止）、`DecodeWorkerPool` で `dispose()` / Worker 異常終了後に遅延解決した `ImageBitmap` は必ず `close()` する。ページ確定・シーク時のカメラリセットは旧 `slots` で 1 フレーム描かせず次シーンと原子的に更新する（`v0.6` No. 4, No. 5, `v0.6 R1-02`）。
  - 入力捕捉型ネイティブ Plugin（`VolumeKeyPlugin` 等）は `WebViewListener.onPageStarted` で捕捉状態をリセットし `hasListeners()` 確認＋`synchronized` リスナー管理を行う（`v0.6 R1-03`）。優先度 1 保存中（`isBackBlocked`）は戻るボタンだけでなく隣接のリーダー起動 CTA・各巻ボタン・同一ティック同期 Ref ガードでも遷移を抑止し、`popstate` リスナーは親 `RouterProvider` より先行発火し得る前提で保存中フラグ判定の早期 return を設ける（`v0.6` No. 11, `v0.6 R1-05`）。
- **PCレス実機検証用アプリ内診断ログ（`src/diagnostics/`）の機密マスク検証義務**:
  - `adb logcat` を使わない Remote Agent 運用に備え、OAuth・Drive API・WebGL2 `MAX_TEXTURE_SIZE`・Worker 例外を記録するオンメモリリングバッファとクリップボード1タップコピーを提供する。`Bearer` トークンや API キー等の機密文字列が必ずマスク（`[REDACTED]`）されること、上限件数超過時に古いエントリが破棄されることを単体テストで 100% 検証する。

### 2.5 Remote Agent ゼロコンフィグ PASS・DI モック分離規律

1. **ゼロコンフィグ PASS 保証**: `.env.local` が存在しない初期状態でも、全検査・テスト・本番ビルド（`typecheck`, `lint`, `test:coverage`, `test:vrt`, `test:it`, `build`）が 100% エラーなく決定論的に PASS するよう、`ServiceProvider` で未設定外部連携をモックアダプターまたは非活性モードへ安全にフォールバックさせる。
2. **`tsconfig.app.json` への `"test"` 常時包含**: `"include": ["src", "test"]` を維持し、E2E テストやモックの型乖離を `npm run typecheck` で即時検知する。
3. **Playwright ワークスペース固有ポート分離**: `playwright.it.config.ts` / `playwright.vrt.config.ts` では `process.cwd()` の FNV-1a ハッシュ（`computeWorkspacePort`）と `reuseExistingServer: false` を使用し、サーバーポート衝突を防ぐ。
4. **外部 API モックの認証/スコープ契約整合（`v0.7` Kaizen）**: `MockDriveAppDataClient` 等の外部連携モックにも実クライアントと同等の認証・スコープ検証（未連携 `UNAUTHORIZED`・権限不足 `SCOPE_REQUIRED`・セッション例外正規化）を接続し、テスト検証用の内部データ参照は非認証ヘルパ（例: `getStoredEntries()`）へ分離して、未許可時の誤通信を IT で決定論的に検出する（`#329`, `v0.7 R1-06`）。

---

## 3. 単体テスト・VRT・結合テスト（IT）の衛生・非同期規律（継承 Kaizen）

1. **非同期スケジューラ・Hook の世代管理・一時障害分離と `AbortSignal` 伝播**:
   - 表紙抽出 2 段キュー（ビューポート優先 `high` ＋ バックグラウンド低速 `low`）やプリフェッチ・検索 Hook では、複数 `await` を跨ぐ処理に世代カウンタ（エポック）を導入し、各 `await` 直後に `isMountedRef.current`・エポック一致・`signal.aborted` を再検証する。また優先度跨ぎのレート制限では全体の最終通信完了時刻を基準にスロットリングを行う。
   - 一時通信断・`AUTH_NETWORK_ERROR`・`5xx` 等の一過性障害で永続エラー状態を汚染せずバックオフ待機（`pending` 維持）へ分離し、永続化失敗時は `try/finally` で実行中ロックを必ず解除した上で診断ログ記録・安全継続する（`R1-02`, `R1-03`, `R1-08`）。またバックオフ待機中（`phase === "backoff"`）の `syncQueue()` 呼び出しではエポックを進行させて待機中 `AbortController` を即時中断し、空キュー時は `"idle"` へ即時復帰させる（`R1-19`）。
   - バックグラウンド自動補完の永続化トランザクション内では `existing.metadataStatus === "pending"` ガードを検証し、照会進行中にユーザーが確定した手動編集（`resolved`）やロック済み項目を古い自動補完結果で上書きしないことを競合 UT で保証する（`R1-09`）。また Worker クライアントの `dispose()` は保留中 RPC を `AbortError` で即時 reject する（`R1-10`）。
   - クラウド永続化・ベースライン更新・アカウント切替を伴う処理（および Java ネイティブ `SharedPreferences` 書込）では、書込排他ロック＋書込世代（`authLock`・`prefsWriteEpoch` 等）・変更通知世代（`mutationSeq`）・ベースライン無効化世代（`baselineEpoch`）を分離管理し、結果整合性を持つクラウドの一覧再取得がアップロード直後に一時 `[]` を返してもベースラインを誤消去しない（`clearBaselineOnEmpty: false` / `onlyIfIdle`）ことを競合 UT で検証する（`v0.7` `#325`〜`#328` Kaizen）。
2. **VRT 孤児スナップショット検知ガードと全件更新**:
   - `test/vrt/vrt.spec.ts` にて `storybook-static/index.json` の対象ストーリー一覧と `test/vrt/snapshots/*.png` が 1対1 で完全一致すること（0件空振り防止＋孤児 PNG 0件）を検証し、`maxDiffPixelRatio: 0.001` を維持する。
3. **Playwright IT の確定的初期化待機・明示ビューポート・仮想時計 ＆ CI 契約検証**:
   - 全 `page.goto(...)` / `page.reload()` の直後には、DOM 探索より先に必ず `waitForServicesReady(page)`（`window.__exLibrisServices?.isReady === true`）を待機する。
   - `SpreadMode = "auto"` 環境下で単ページ表示・ページ順を検証する結合テストでは、暗黙の既定ウィンドウ幅へ依存せず必ず `page.setViewportSize({ width: 375, height: 667 })` を明示指定する（`R1-15`）。
   - 条件分岐（`if (await el.isVisible())`）による暗黙スキップや `page.waitForTimeout`、固定カレンダー日付（Time-bomb）は禁止し、`expect.poll` および `window.Date` `Proxy` 仮想時計（または `Date.now()` 相対オフセット）に統一する。また SwiftShader 3D アニメーションや非同期 DB 永続化・`IntersectionObserver` 昇格を連続検証するシナリオでは `test.setTimeout(60_000)`・ネイティブ `anim.finished` 待機・状態フック `expect.poll` を用いて実行レースを排除し、タッチジェスチャー合成時は `detail: 1` 等のブラウザイベント互換プロパティを忠実に付与する（`v0.4` Step 2 Kaizen）。
   - 主要画面の結合テスト（`SCN-xx`）では、`TR-02a`/`TR-02b`/`popstate` 往復による状態復元・プリエンプション、優先度 1 保存中（`isBackBlocked`）の `popstate` 抑止、背面 `inert` モーダル閉鎖時のトリガー要素フォーカス復帰（`toBeFocused()`）、および件数バッジ・ベンチマーク結果件数の完全一致アサート（部分一致 `toContainText` や緩い正規表現に留めない）を検証する（`R1-10`, `R1-15`, `R1-22`, `R1-23`）。
   - `.github/workflows/release.yml` 等を変更する際は `scripts/android-build-config.test.ts` で CI `quality-gate` 成功検証・SemVer 後退防止・品質レポート検出正規表現（`v<major>.<minor>.md`）の契約テストを追加維持する（`R1-16`, `R1-20`）。
   - IndexedDB 再取得時は未変更 `ready` カバーの `coverBlob` 参照を再利用して `revokeObjectURL` 競合（`net::ERR_FILE_NOT_FOUND`）を防ぎ、`useViewportVolumeObserver` へ渡す未抽出 ID・`scanKey` は折りたたみ時の実描画スライスと同期させる。IT で UUID 主キーの `getAll()` 配列を比較する際は必ず決定論的ソート後にアサートする（`v0.6` No. 12, No. 13, `v0.6 R1-04`）。
   - Playwright IT の「発火しない／表示されない」否定アサーションおよび後続ログ行数比較では、空振り検出を防ぐ前提状態（対象一覧件数 `> 0` 等）を明示した上で `waitForIdle()` 収束を待機する（`v0.7` `#329`, `R1-05`）。
4. **モーダル A11y・モバイル UX・SPA スクロール制御・3D 書架／仮想棚・UT 警告ゼロ化規律**:
   - 非同期保存失敗時は直前の state へロールバックして `role="alert"` で通知する。長い設定一覧内やソフトウェアキーボード展開中に発火し得る入力バリデーションエラーはリスト上端バナーへ逃がさず **入力欄直下にインライン表示**（`role="alert"`・`aria-invalid`・`aria-describedby`）し、保存エラー押下時に対象入力欄へ `scrollIntoView`（JSDOM 非関数環境考慮の型確認付き）＋ `focus({ preventScroll: true })` で誘導する（`v0.4` 実機 Kaizen）。
   - 確認・選択モーダル／ボトムシートは処理中の Escape/背景タップ閉鎖を抑止し、背面 `inert` 化（`useLayoutEffect` で `inert` 適用前に `document.activeElement` を捕捉し、`document.body`/`document.documentElement` を復帰対象外としてクローズ時点評価の優先順付き `fallbackFocusRefs` へ安全復帰）、循環フォーカストラップ、および参照カウント付き背面スクロールロック（`useModalFocusTrap` による `html`/`body` の `overflow: hidden`・`overscrollBehavior: none` 適用および全クローズ時の元インラインスタイル復元）を行う（`R1-23`, `HO-17`, `v0.4 R1-01`）。
   - モバイル縦画面の検索・フィルタモーダルでは、大量チップ領域に高さ上限と独立スクロール（`max-h-24 overflow-y-auto overscroll-contain` 等）を設けて結果リスト・フッターの押し出しを防ぎ、検索入力欄へ `enterKeyHint="search"` および非 IME 変換中 `Enter` によるキーボード閉鎖（`blur()`）を備える（`HO-17`）。また、スマート棚編集・検索条件に現在蔵書へ存在しない失効ルート（館）や失効選択タグが含まれる場合は、フォールバック表示（`無効または未登録の館（${folderId}）` / `#tag（該当なし）`）によって可視化し、ユーザー操作で個別解除・再選択できることを Story/UT/VRT で保証する（`R1-20`, `HO-17`, `HO-18`, `v0.4 R1-19`）。
   - CSS 3D `preserve-3d` 空間や横溢れスクロール UI・仮想化スクロール領域では、①3D ステージラッパーを `pointer-events: none`・可視ユニットのみ有界ウィンドウ（`±4` 本）＋ `pointer-events: auto` とし不可視ユニットへ `inert` を付与、②横溢れパンくず末尾現在階層 `<span aria-current="page">` へは `min-w-0 truncate` ではなく `shrink-0` を指定して左右フェード溢れ検出と両立、③レイアウト構造や実寸（`h-[100dvh] overflow-hidden` 解除や `ResizeObserver` 実寸確定）に依存する `window.scrollTo` / `scrollTop` 復元・自動ワープは対象コンテナの DOM コミット後（`useLayoutEffect`＋実寸一致待機）に実行して `maxScrollTop` へクランプ、④横スワイプ（ネイティブ `touchmove` `{ passive: false }` 軸ロック）と `detail === 0` A11y クリックの非干渉分離を UT で 100% 検証する（`v0.4` Step 2 Kaizen）。
   - SPA 遷移時は順方向で `window.scrollTo(0, 0)`、戻り遷移時は `0px` を含む保存位置を復元する。`src/test/setup.ts` で JSDOM `window.scrollTo` スタブ・`window.scrollY = 0` リセットを行い、Page UT の `afterEach` では必ず先頭で `cleanup()` を呼んでからストアをリセットして React `act(...)` 警告 0 件を維持する。また `vi.spyOn(...)` を使用するテストファイルは `describe` 先頭に `afterEach(() => { vi.restoreAllMocks(); })` を必須配置する（`R1-20`, `R1-21`, `R1-26`）。

---

## 4. TDD サイクルとコミット規約

### 4.1 Red → Green → Refactor の手順とコミット証跡

| ステップ        | コミットメッセージ例                                                        | コミット時点の状態と検証内容                                                             |
| :-------------- | :-------------------------------------------------------------------------- | :--------------------------------------------------------------------------------------- |
| **1. Red**      | `test(engine): ZIP64 Extra Field飽和判定テストを追加（Red）`                | テストコード・フィクスチャのみ追加。対象 UT が**未実装により期待通り失敗する**ことを確認 |
| **2. Green**    | `feat(engine): ZIP64 Extra Field飽和判定パーサーを実装（Green）`            | 最小限の実装を追加（YAGNI 原則）。対象 UT が**全件 PASS する**ことを確認                 |
| **3. Refactor** | `refactor(engine): 64bitオフセット読み取り処理を共通関数へ抽出（Refactor）` | 振る舞いを変えずに可読性・型安全性を改善。対象 UT が**引き続き PASS する**ことを確認     |

### 4.2 テスト名・Storybook の日本語記述規約

- **Vitest テスト名（`it`）**: 自然な日本語で記述し、対応する受け入れ条件（`AC-xx`）があれば付記する（例: `it("ウィンドウ外に出たページの ImageBitmap.close() を即座に呼び出す (AC-ENG-05)", ...)`）。
- **Storybook ストーリー定義**: PascalCase 英語エクスポート名 ＋ 直前の日本語 JSDoc ＋ 明示的な日本語 `name` プロパティ ＋ 同階層 `.test.tsx` での `composeStories` 全件実行を必須とする。

---

## 5. カバレッジ基準と除外ルール

- **必須基準**: **C0（Statements / Lines）100% / C1（Branches）100% / Functions 100%**
- **安易な `/* v8 ignore next */` は厳禁**。`vite.config.ts` の `coverage.exclude` から除外してよいのは以下の 6 点のみとする：
  1. 純粋な型定義ファイル（`types.ts`, `*.d.ts`）
  2. Storybook のストーリー定義ファイル自体（`*.stories.tsx`）
  3. テスト環境セットアップおよび静的テストフィクスチャ（`src/test/**`, `src/**/__fixtures__/**`）
  4. ブラウザ初期マウントエントリーポイント（`src/main.tsx`。結合テスト `smoke.spec.ts` で検証）
  5. `Comlink.expose(...)` のみを呼ぶ数行の Web Worker エントリーラッパー（`src/**/*.worker.ts`。ロジック本体は分離した `*Core.ts` で 100% 単体テスト必須）
  6. TypeScript の網羅性チェック用の到達不能分岐（`default: const _exhaustiveCheck: never = value;` 等、理由コメント明記時のみ）

---

## 6. バグ記録と原因分類 `D`（設計不備）の即時同期ルール

TDD 初回 Red 以降（Green/Refactor、VRT/IT、独立 AI レビュー、横断レビュー、実機確認）で検出された **製品コードの実バグ（`[P0]`/`[P1]` 指摘、CI/IT 失敗、実機不具合）** および **後続への申し送り事項（`HO-xx`）** は、[docs/quality/bug-and-handover-log.md](../quality/bug-and-handover-log.md) に記録します。

- **記録対象外（ノイズ削減）**: PR 内で即修正した軽微指摘（`[P2]` 軽微・`[P3]`・テスト名の表記揺れ・ドキュメント誤記のみ等）は台帳への記入を省略してよい。また、PR マージ後の `main` squash SHA への事後正規化作業も不要とする。
- **成果物区分**: `製品コード`（`src/` 配下の本番コード） / `支援成果物`（IT テスト不備・CI 設定不備など再発防止価値があるもののみ）
- **原因 5 分類**: `L` (Logic) / `S` (State) / `D` (Design) / `B` (Boundary) / `A` (Async)
- **原因分類 `D` の設計書即時同期ルール**:
  - 原因が `D`（仕様・設計の不備や矛盾）の場合は、コードのみを修正せず **必ず同一 PR 内で `docs/specs/` の該当正本を同時修正** する（Markdown 表セル内ではパイプ記号を使用せず `/` 区切り等を用いること）。
