---
type: spec-delta
title: "Issue #223 差分仕様: トップヘッダー1行省スペース化（バージョン設定集約）＆ スマホ横向き3D書架最適化（HO-23）"
description: "全画面ヘッダーからのバージョンバッジ撤去とSCR-04最下部「アプリ情報」カード（AppInfoSection）への集約、3画面ヘッダー上下余白統一（0.625rem）、SCR-01ヘッダーの360〜375px 1行コンパクト化、およびスマホ横向き狭高時（@media (orientation: landscape) and (max-height: 500px)）の館内3D書架縦クローム圧縮・LibraryNeighborNavBar非表示・作品5列化（HO-23解消）を定義する差分仕様"
status: "Completed (Archived)"
updated: "2026-12-05"
issue: "#223"
tags:
  [
    delta,
    v0.5,
    bookshelf,
    settings,
    series-detail,
    header,
    landscape,
    responsive,
    kinetic-bookcase,
    virtual-shelf,
    ho-23,
  ]
related_specs:
  - docs/index.md
  - docs/specs/requirements.md
  - docs/specs/screen-transitions.md
  - docs/specs/features/bookshelf.md
  - docs/specs/features/series-detail.md
  - docs/specs/features/settings.md
  - docs/guidelines/workflow.md
  - docs/guidelines/testing.md
  - docs/quality/bug-and-handover-log.md
related_tests:
  - src/features/bookshelf/BookshelfHeader.test.tsx
  - src/features/bookshelf/BookshelfPage.test.tsx
  - src/features/bookshelf/LibraryBreadcrumbBar.test.tsx
  - src/features/bookshelf/LibraryNeighborNavBar.test.tsx
  - src/features/bookshelf/BookshelfWingStatusStrip.test.tsx
  - src/features/bookshelf/LibraryKineticStage.test.tsx
  - src/features/bookshelf/LibraryQuickRail.test.tsx
  - src/shared/bookshelf/virtualShelfMath.test.ts
  - src/features/series-detail/SeriesDetailHeader.test.tsx
  - src/features/settings/AppInfoSection.test.tsx
  - src/features/settings/SettingsHeader.test.tsx
  - src/features/settings/SettingsPage.test.tsx
  - test/vrt/vrt.spec.ts
  - test/it/smoke.spec.ts
  - test/it/settings-oauth.spec.ts
  - test/it/library-kinetic-bookcase.spec.ts
  - test/it/library-virtual-shelf-warp.spec.ts
---

# Issue #223 差分仕様: トップヘッダー1行省スペース化（バージョン設定集約）＆ スマホ横向き3D書架最適化（`HO-23`）

## 1. 背景・目的（Why）

- 実機利用フィードバックとして、トップ画面（`SCR-01`）の上部ヘッダー（`BookshelfHeader`）にバージョンバッジ（`vX.Y.Z`）が常駐していることで横幅を消費し、狭いモバイル幅（`375px` 等）でアクションボタン列（`⌂ エントランス`・`検索`・`同期`・`設定`）が 2 行目へ折り返されて（高さ約 `101px`）本棚・エントランスの縦表示スペースを圧迫している。また設定画面ヘッダー（`SettingsHeader`）でも `375px` でバージョンバッジが 2 行目へ単独折り返ししている。
- あわせて、`v0.4` Step 2 実機検証からの申し送り事項 **`HO-23`** として、スマホ横向きランドスケープ時（ビューポート高さ `360〜412px` 帯）に館内 3D 書架ビューの縦クローム（ヘッダー・パンくず・左右 2 分割ナビ・ステージ内ヘッダー・下部クイックレール）が合計約 `279px` を占有し、3D 書架スクロール領域が `81〜133px` 程度しか残らず 1 段の棚板（現行 4 列で `209〜238px`）すら半分以上隠れる課題を本 Issue で統合解消する。

### 1.1 Step 1 合意事項（`/grill-me` 確定内容）

1. **バージョン表示の `SCR-04` 最下部「アプリ情報」カードへの集約**:
   - 全画面ヘッダー（`BookshelfHeader`・`SeriesDetailHeader`・`SettingsHeader`）から `v${APP_VERSION}` バッジを撤去する（診断ログヘッダー・書誌 API `User-Agent`・Android Gradle `versionName` 等の非 UI 参照は維持）。
   - `SettingsPage` 最下部（`DiagnosticsSection` の下）に独立したコンパクトな **「アプリ情報」カード（`AppInfoSection`）** を新設し、`ExLibris` と `v${APP_VERSION}`（既存契約 `data-testid="settings-app-version"` を継承）を集約表示する。
2. **`SCR-01` ヘッダー 1 行省スペース化 ＆ 3 画面ヘッダー縦余白統一**:
   - 通常（縦画面）時の 3 画面ヘッダー（`BookshelfHeader`・`SeriesDetailHeader`・`SettingsHeader`）の上下パディングを `1rem`（`py-4`）→ **`0.625rem`（`py-2.5`、セーフエリア加算 `calc(0.625rem + env(safe-area-inset-top, 0px))`）** へ統一して引き締める。
   - `BookshelfHeader` は 4 ボタン構成を維持したまま **`flex-nowrap` で 360px〜375px でも 1 行完結** とする。`< sm`（640px 未満）では `検索`・`同期`・`設定` のラベルを非表示（`hidden sm:inline`）にしてアイコン主体（全ボタンへ明確な `aria-label`・`title` 付与、検索フィルタ適用インジケータは幅を増やさない角ドット、同期中はスピナーのみ表示）へ圧縮し、`⌂ エントランス`（館内・全館絞り込み時のみ表示）は標準ラベル「`⌂ エントランス`」を維持する（`sm:` 以上では全テキスト表示）。
3. **スマホ横向きランドスケープ時の館内 3D 書架高さ配分最適化 ＆ 5 列化（`HO-23` 解消）**:
   - 発動条件は **`@media (orientation: landscape) and (max-height: 500px)`** とし、`SCR-01` 館内 3D 書架一式へ適用する（デスクトップ `1280×600`・タブレット横 `1280×800`・スマホ縦 `375×667` には影響させない）。
   - **`LibraryNeighborNavBar` は横向き狭高時のみ非表示**（横スワイプ・待機書架側面タップ・下部クイックレール・`>= 768px` フローティング矢印の 4 導線で代替）とし、`BookshelfHeader`（CSS 変数経由 `0.375rem`＋セーフエリア）・`LibraryBreadcrumbBar`・`BookshelfWingStatusStrip`・`ActiveStackHeader`（`subtitle` 非表示で 1 行化）・`.stack-unit` 上下余白・`.floor-rails`・`LibraryQuickRail` を極薄圧縮して縦クローム合計を約 `279px` → 約 `140px` へ半減させる。
   - `virtualShelfMath.ts` の `resolveBookShelfColumns(containerWidthPx, isCompactLandscape)` を拡張し、横向き狭高時（`isCompactLandscape === true`）かつ書架幅 `>= 520px` のときは **5 列表示** とする（1 段高さを約 `209〜238px` → 約 `171〜193px` へ短縮し、`360px` 高端末でも木製棚板付きで 1 段丸ごと＋次段の一部が一覧可能）。
4. **自動テスト（VRT / Playwright IT）方針**:
   - Storybook VRT は現行の 2 パターン規則（`Reader/*`・`WebGL/*`: `1280×800` / `375×667`、その他: `768×1024` / `375×667`）を維持し、変更コンポーネントおよび新設 `AppInfoSection` のスナップショットを更新する。
   - Playwright IT（`SCN-01` / `SCN-03` / `SCN-11` / `SCN-12`）でバージョン表示集約・`375px` 1 行非折り返し・スマホ横向き（`844×390`・`667×375`）の `boundingBox()` 実測高さ確保・`LibraryNeighborNavBar` 非表示・5 列切替・縦↔横往復・`1280×600` 非干渉を自動検証する。
5. **Android 実機検証タイミング**:
   - **区分 A（親 Issue `#223` 完了前 / `HO-23`）** とし、Step 4 最終 IT PR の Gate 1〜6 通過後に `build-android.yml`（`debug`）→ Google Drive `app-debug.apk` 配置の上で実機確認を行う。

### 1.2 対象外スコープ

- `SCR-02`（作品詳細ページ）の収録巻木製本棚コレクション化・見開きカバー半裁クロップ・表紙ページ番号変更（→ `#224` `[v0.5][3/4]`）
- シークレット館（成人向け館）の隔離表示＆表示切替（→ `#227` `[v0.5][4/4]`）
- リーダー（`SCR-03`）機能拡張（オートクロップ・作品別プリセット・拡大・しおり等 → `v0.6`）

---

## 2. 新規作成・変更対象の App 全体正本一覧

|   種別   | 正本ファイル                                                                                 | 変更概要                                                                                                                                                                                                                      |
| :------: | :------------------------------------------------------------------------------------------- | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **新規** | [issue-223-header-compact-and-landscape-3d.md](issue-223-header-compact-and-landscape-3d.md) | 本差分仕様（Step 1 合意事項・差分設計・テスト計画・Sub-issue 分割・`HO-23` 区分 A 実機検証計画）                                                                                                                              |
| **更新** | [bookshelf.md](../../features/bookshelf.md)                                                  | §1.2 `BookshelfHeader`（バージョン撤去・`0.625rem` 縦余白・`--bookshelf-header-py`・`< sm` アイコン主体 1 行化）、§1.4.2 スマホ横向きコンパクトモード（`HO-23`）＆ 5 列化、§3 責務更新、`AC-BS-05`/`32` 更新・`AC-BS-37` 新設 |
| **更新** | [series-detail.md](../../features/series-detail.md)                                          | §1.1〜1.2 `SeriesDetailHeader` バージョンバッジ撤去・上下パディング `0.625rem` 統一、§3 責務更新                                                                                                                              |
| **更新** | [settings.md](../../features/settings.md)                                                    | §1.1〜1.2 `SettingsHeader` バージョンバッジ撤去・上下パディング `0.625rem` 統一、§1.9 `AppInfoSection`（セクション⑦「アプリ情報」）新設、§3 責務・親子分離更新、`AC-ST-13` 新設                                               |
| **更新** | [screen-transitions.md](../../screen-transitions.md)                                         | §2 `SCR-01`/`SCR-02`/`SCR-04` の `#223` 記述を確定仕様へ同期、§5 `SCN-01`/`SCN-03`/`SCN-11`/`SCN-12` の検証内容・対応 `AC` を更新                                                                                             |
| **更新** | [requirements.md](../../requirements.md)                                                     | §4 機能カタログ・§5 `v0.5` ロードマップの `#223` 記述を「全画面ヘッダー撤去・`SCR-04` 最下部アプリ情報カード集約・横向き 3D 書架最適化＆5 列化」へ最新化                                                                      |
| **更新** | [bug-and-handover-log.md](../../../quality/bug-and-handover-log.md)                          | `HO-23` の完了ゲートを `v0.5 Milestone 完了前` → **`親 Issue #223 完了前`**（区分 A）へ同期し、実機検証 3 観点を明記                                                                                                          |

---

## 3. 追加・変更する仕様の差分詳細

### 3.1 バージョン表示の `SCR-04` 集約（`AppInfoSection` 新設）＆ 3 画面ヘッダー 1 行・縦余白統一（MK-1）

1. **`src/features/settings/AppInfoSection.tsx`（新規 Pure Presentational コンポーネント）**:
   - `SettingsPage` の `<main>` 内最下部（`DiagnosticsSection` の直下）に配置するコンパクトなセクションカード（`<section data-testid="app-info-section" aria-labelledby="app-info-heading">`）。
   - Props: なし（`APP_NAME`・`APP_VERSION` を `src/shared/constants/app.ts` から参照する決定論的 Pure Presentational コンポーネント）。
   - 表示内容: 見出し「アプリ情報」（`id="app-info-heading"`）、アプリ名（`ExLibris`）、バージョン表示（`<span data-testid="settings-app-version">v{APP_VERSION}</span>`：既存の `SCR-04` バージョン `data-testid` 契約を継承）。
   - 1 対 1 で `AppInfoSection.stories.tsx` および `AppInfoSection.test.tsx` を作成し、`SettingsPage.test.tsx` では `vi.spyOn(AppInfoSectionModule, "AppInfoSection").mockImplementation(() => null)` で親子完全分離する（MK-1 実装時に `docs/specs/features/settings.md` の `related_tests` へ `src/features/settings/AppInfoSection.test.tsx` を追加する）。
2. **`src/features/settings/SettingsHeader.tsx`**:
   - 右側の `settings-app-version` バッジ（および `APP_VERSION` インポート）を撤去する。
   - `<header>` の上下パディングを `paddingTop: "calc(0.625rem + env(safe-area-inset-top, 0px))"`・`py-2.5 px-4 sm:px-6`（`flex items-center gap-3`、`<h1>` に `min-w-0 truncate text-base font-bold ... sm:text-lg`）とし、`375px` でも 1 行に収める。
3. **`src/features/series-detail/SeriesDetailHeader.tsx`**:
   - 右側の `series-detail-app-version` バッジ（および `APP_VERSION` インポート）を撤去し、長文シリーズタイトルの表示幅を拡大する。
   - `<header>` の上下パディングを `paddingTop: "calc(0.625rem + env(safe-area-inset-top, 0px))"`・`py-2.5 px-4 sm:px-6` へ統一する。
4. **`src/features/bookshelf/BookshelfHeader.tsx`**:
   - 左側の `app-version` バッジ（および `APP_VERSION` インポート）を撤去する。
   - `<header>` へクラス `bookshelf-header` を付与し、インライン `style` は CSS カスタムプロパティ参照とする：
     - `paddingTop: "calc(var(--bookshelf-header-py, 0.625rem) + env(safe-area-inset-top, 0px))"`
     - `paddingBottom: "var(--bookshelf-header-py, 0.625rem)"`
     - これにより、通常縦画面では `0.625rem`（約 `50px`）、後述の横向き狭高時（`@media (orientation: landscape) and (max-height: 500px)`）では `--bookshelf-header-py: 0.375rem`（約 `40px`）へセーフエリア保護を維持したままシームレスに切り替えられる。
   - レイアウトを `flex flex-nowrap items-center justify-between gap-2 px-3 sm:gap-4 sm:px-6` へ変更し、`360px〜375px` でも折り返さない 1 行構成とする：
     - **左側ブランド**: `Ex` 真鍮エンブレム（`h-6 w-6 sm:h-7 sm:w-7`）＋ `<h1>` `ExLibris`（`text-base font-bold ... sm:text-xl whitespace-nowrap`）。
     - **右側アクション群（`flex shrink-0 items-center gap-1 sm:gap-2`、最大 4 ボタン維持）**:
       1. `header-entrance-button`（`showEntranceButton === true` 時のみ）: `⌂` ＋ `<span>エントランス</span>`（`shrink-0 whitespace-nowrap px-2 py-1.5 text-[11px] sm:px-2.5 sm:text-xs`、`aria-label="エントランスへ戻る"`、`title="エントランス"`）。標準ラベル「エントランス」を維持する。
       2. `header-search-button`: `relative` + `<SearchIcon />` + `<span className="hidden sm:inline">検索</span>`、`aria-label="蔵書を検索"`、`title="検索"`。フィルタ適用中（`hasActiveFilter === true`）の `header-search-active-indicator` は狭幅でボタン幅を広げないよう右上角オーバーレイ（`absolute -right-0.5 -top-0.5 sm:static` 等）または省幅配置とする。
       3. `header-sync-drive-button`: `isSyncing ? <SyncSpinner /> : <span aria-hidden="true">↻</span>` + `<span className="hidden sm:inline">{isSyncing ? "同期中..." : "同期"}</span>`、`aria-label={isSyncing ? "同期中..." : "Google Drive と同期"}`、`title={isSyncing ? "同期中..." : "同期"}`。
       4. `header-settings-button`: `<span aria-hidden="true">⚙</span>` + `<span className="hidden sm:inline">設定</span>`、`aria-label="設定を開く"`、`title="設定"`。
     - **幅試算（`375px` 内側 `351px` / `360px` 内側 `336px`）**: 左ブランド（約 `96px`）＋ `[⌂ エントランス]`（約 `96px`）＋ `[🔍]`（約 `32px`）＋ `[↻]`（約 `32px`）＋ `[⚙]`（約 `32px`）＋ gaps（約 `20px`）＝ **約 `308px` <= `336px`** で `360px` 狭幅 Android でも確実に 1 行へ収まる。

### 3.2 スマホ横向きランドスケープ時の館内 3D 書架高さ配分最適化 ＆ 5 列化（`HO-23` 解消 / MK-2）

1. **発動条件（共通メディアクエリ定数 ＆ CSS）**:
   - メディアクエリ: **`(orientation: landscape) and (max-height: 500px)`**（`src/shared/bookshelf/virtualShelfMath.ts` に `COMPACT_LANDSCAPE_MEDIA_QUERY = "(orientation: landscape) and (max-height: 500px)"` として定義し、`src/index.css` の `@media (orientation: landscape) and (max-height: 500px)` と完全一致させる）。
   - スマホ横向き（`667×375`, `800×360`, `844×390`, `915×412`）でのみ発火し、スマホ縦（`375×667`）・タブレット縦（`768×1024`）・タブレット横（`1280×800`）・デスクトップ（`1280×600`）には一切影響しない。
2. **縦クローム圧縮仕様（`src/index.css` ＆ 各コンポーネント）**:

| コンポーネント / 要素        | 対象クラス / 属性                                   | 通常（縦画面）                            | 横向き狭高時（`landscape & max-height: 500px`）                                                                  | 縦占有目安（通常 → 横向き） |
| :--------------------------- | :-------------------------------------------------- | :---------------------------------------- | :--------------------------------------------------------------------------------------------------------------- | :-------------------------: |
| `BookshelfHeader`            | `.bookshelf-header`                                 | `--bookshelf-header-py: 0.625rem`         | `--bookshelf-header-py: 0.375rem`                                                                                |      ~50px → **~40px**      |
| `LibraryBreadcrumbBar`       | `.library-breadcrumb-bar`                           | `py-2`                                    | `padding-top: 0.25rem; padding-bottom: 0.25rem`                                                                  |      ~41px → **~28px**      |
| `LibraryNeighborNavBar`      | `.neighbor-nav`                                     | 表示（`py-1.5`）                          | **`display: none`**（4 導線で代替）                                                                              |       ~37px → **0px**       |
| `BookshelfWingStatusStrip`   | `.wing-status-strip`                                | 表示時 `py-2`（通常 `null`）              | 表示時 `padding-top: 0.25rem; padding-bottom: 0.25rem`                                                           |      0px（表示時圧縮）      |
| `.stack-unit` 外枠・装飾     | `.stack-unit` / `.stack-top-light` / `.floor-rails` | `top: 8px; bottom: 12px` / `3px` / `44px` | `top: 2px; bottom: 4px` / `2px` / `20px`                                                                         |      ~23px → **~8px**       |
| `ActiveStackHeader`          | `.active-stack-header` / `.active-stack-subtitle`   | `py-2.5`・`flex-wrap`・サブタイトル表示   | `padding-top: 0.375rem; padding-bottom: 0.375rem`・`flex-nowrap`・**`.active-stack-subtitle { display: none }`** |      ~66px → **~34px**      |
| `LibraryQuickRail`           | `.library-quick-rail` / `.quick-rail-chip`          | `py-2` / チップ `py-1.5`                  | `padding-top: 0.25rem; padding-bottom: 0.25rem` / チップ `padding-top: 0.25rem; padding-bottom: 0.25rem`         |      ~49px → **~30px**      |
| **縦クローム合計（通常時）** | —                                                   | **約 266px**（改訂前 279px）              | **約 140px**（**約 126px〜139px 削減**）                                                                         | 390px高で棚 **~250px** 確保 |

- `LibraryNeighborNavBar` 非表示時の代替導線: ①横スワイプ（カード／タイル上起点＋水平軸ロック）、②待機書架側面プレートタップ、③下部 `LibraryQuickRail`、④`>= 768px` フローティング矢印（`stage-nav-prev` / `stage-nav-next`）およびキーボード `ArrowLeft`/`ArrowRight`。

3. **横向き狭高時の棚板 5 列化（`src/shared/bookshelf/virtualShelfMath.ts` ＆ `LibraryKineticStage.tsx`）**:
   - 定数追加: `BOOK_SHELF_COMPACT_LANDSCAPE_FIVE_COL_WIDTH_PX = 520`、`COMPACT_LANDSCAPE_MEDIA_QUERY = "(orientation: landscape) and (max-height: 500px)"`。
   - `resolveBookShelfColumns(containerWidthPx: number, isCompactLandscape = false): 3 | 4 | 5`:
     - `!Number.isFinite(containerWidthPx) || containerWidthPx <= 0` → `3`
     - `containerWidthPx >= BOOK_SHELF_WIDE_WIDTH_PX (720)` → `5`
     - `isCompactLandscape && containerWidthPx >= BOOK_SHELF_COMPACT_LANDSCAPE_FIVE_COL_WIDTH_PX (520)` → **`5`**
     - `containerWidthPx >= BOOK_SHELF_TABLET_WIDTH_PX (480)` → `4`
     - それ以外 → `3`
   - 1 段高さ試算（`5 列` 化の効果）:
     - `667×375`（書架幅 `560px`）: 4 列 `209px` → **5 列 `171px`**（棚有効高 ~235px に 1 段丸ごと＋次段の一部が表示）
     - `800×360`（書架幅 `608px`）: 4 列 `226px` → **5 列 `185px`**（棚有効高 ~220px に 1 段丸ごと＋次段の一部が表示）
     - `844×390`（書架幅 `641px`）: 4 列 `238px` → **5 列 `193px`**（棚有効高 ~250px に 1 段丸ごと＋次段の約 30% が表示）
   - `LibraryKineticStage.tsx`:
     - `LibraryKineticStageProps` へテスト・Storybook 決定論注入用の `isCompactLandscape?: boolean` を追加。
     - 未指定時は `window.matchMedia(COMPACT_LANDSCAPE_MEDIA_QUERY)` を初期評価＋`change` リスナー購読（`isTabletOrWider` と同一の安全な `typeof window.matchMedia === "function"` ガード付き）。
     - 仮想窓計算（`activeVirtualWindow` `useMemo`）およびワープスクロール計算（`pendingWarpScroll` `useLayoutEffect`）の双方で `resolveBookShelfColumns(widthPx, resolvedIsCompactLandscape)` を一貫使用し、依存配列へ `resolvedIsCompactLandscape` を含める。

### 3.3 Playwright IT 拡張・全回帰・区分 A 実機検証（`HO-23`）・差分仕様アーカイブ（Step 4 IT）

- **`test/it/smoke.spec.ts`（`SCN-01`）**:
  - `SCR-01` で `app-version` が存在しないこと（`toHaveCount(0)`）を確認。
  - `375×667` ビューポートで `BookshelfHeader` が 1 行に収まり折り返していないこと（`header` の `boundingBox().height <= 64` かつ左側タイトルと右側設定ボタンの縦中央差分が `<= 12px`）を検証。
  - `SCR-04` 遷移後、`app-info-section` 内の `settings-app-version` が `v${APP_VERSION}` であることを検証。
- **`test/it/settings-oauth.spec.ts`（`SCN-03`）**:
  - `SCR-04` の `SettingsHeader` にバージョン要素がなく、最下部 `app-info-section` 内の `settings-app-version` に `v${APP_VERSION}` が表示されること、および `375×667` で `SettingsHeader` が 1 行に収まることを検証。
- **`test/it/library-kinetic-bookcase.spec.ts`（`SCN-11`）**:
  - 館内 3D 書架表示中（`header-entrance-button` を含む **4 ボタン全表示状態**）において、まず **スマホ縦（`375×667`）で `BookshelfHeader` が 1 行非折り返し（`boundingBox().height <= 64` かつ左側タイトルと右側 `header-settings-button` の縦中央差分 `<= 12px`、および `header-entrance-button` の標準ラベル表示）であること** を検証する。
  - 続けてスマホ横向き（`844×390` および `667×375`）で館内 3D 書架を表示し、以下を検証：
    1. `BookshelfHeader` が 1 行非折り返し（`height <= 56`）、`LibraryNeighborNavBar` が非表示（`isHidden()`）、`ActiveStackHeader` サブタイトルが非表示。
    2. `library-active-shelf-scroll` の実効高さがビューポート高さの `50%` 以上（例: `844×390` で `>= 200px`、`667×375` で `>= 190px`）確保されていること。
    3. 横向き状態で側面プレートタップ・横スワイプ・下部クイックレールによる書架切替が正常動作すること。
    4. 縦画面（`375×667`）へリサイズ復帰すると `LibraryNeighborNavBar` とサブタイトルが再表示されること。
    5. `1280×600`（デスクトップ横長）では横向き狭高コンパクトモードが誤発火せず `LibraryNeighborNavBar` が表示維持されること。
- **`test/it/library-virtual-shelf-warp.spec.ts`（`SCN-12`）**:
  - スマホ横向き（`844×390` および `667×375`）で 5 作品以上の書架を表示し、1 段目（`data-tier-index="0"`）に **5 タイル（5 列）** が描画され、縦画面（`375×667`）へ戻すと **3 タイル（3 列）** へ追従復帰することを検証。
- 全 IT シナリオ 100% PASS・Gate 1〜6 通過後に `HO-23`（区分 A）Android 実機検証を実施し、実機 OK・人間マージにより本差分仕様を `docs/specs/changes/archive/` へアーカイブして `#223` をクローズする。

---

## 4. テスト計画（4層 TDD・100% カバレッジ・VRT・IT）

| レイヤー / 区分                             | 対象モジュール・検証観点                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| :------------------------------------------ | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Layer 4 UI & Math UT (MK-1)**             | `AppInfoSection.test.tsx`（`ExLibris`・`v${APP_VERSION}`・`settings-app-version`）、`SettingsHeader.test.tsx`（バージョン非表示・`0.625rem` セーフエリア）、`SettingsPage.test.tsx`（`AppInfoSection` 親子分離 `vi.spyOn`）、`SeriesDetailHeader.test.tsx`（バージョン非表示・`0.625rem` セーフエリア）、`BookshelfHeader.test.tsx`（バージョン非表示・`--bookshelf-header-py` セーフエリア・4 ボタン `aria-label`/`title`・`hidden sm:inline`・角インジケータ・同期中スピナー）    |
| **Layer 4 UI & Math UT (MK-2)**             | `virtualShelfMath.test.ts`（`resolveBookShelfColumns` の `isCompactLandscape` `false`/`true` 境界値 `519px`→4 列・`520px`→5 列・`479px`→3 列・`720px`→5 列）、`LibraryKineticStage.test.tsx`（`isCompactLandscape` prop 注入・`matchMedia` 動的 `change` 追従・5 列仮想窓・ワープスクロール 5 列再計算・`.active-stack-header`/`.active-stack-subtitle` クラス付与）、`LibraryBreadcrumbBar`/`LibraryNeighborNavBar`/`BookshelfWingStatusStrip`/`LibraryQuickRail` のクラス契約検証 |
| **Storybook VRT (2 パターン維持)**          | `test/vrt/vrt.spec.ts`（`768×1024` / `375×667` の 2 パターン規則を維持）。`AppInfoSection` 新規追加＋`BookshelfHeader`/`SeriesDetailHeader`/`SettingsHeader`/`BookshelfPage`/`SeriesDetailPage`/`SettingsPage` 等のスナップショット更新＆孤児 0 件 100% PASS                                                                                                                                                                                                                        |
| **Playwright IT (`SCN-01`/`03`/`11`/`12`)** | `smoke.spec.ts`（`SCR-01` バージョン不在・375px 1 行・`SCR-04` バージョン確認）、`settings-oauth.spec.ts`（`AppInfoSection` バージョン・375px ヘッダー 1 行）、`library-kinetic-bookcase.spec.ts`（`375×667` 館内 4 ボタン全表示時のヘッダー 1 行非折り返し＋`844×390`/`667×375` クローム圧縮・`LibraryNeighborNavBar` 非表示・棚高さ確保・操作・縦復帰・`1280×600` 非干渉）、`library-virtual-shelf-warp.spec.ts`（横向き 5 列↔縦 3 列切替）＋全 12 シナリオ 100% 回帰 PASS        |

---

## 5. 申し送り事項（`HO-23`）・Android 実機検証計画・Sub-issue 分割

### 5.1 Android 実機検証の実施判断（区分 A：親 Issue `#223` 完了前に実施 / `HO-23`）

- [workflow.md §2.2](../../../guidelines/workflow.md#22-android-実機検証の実施判断基準と試験項目表フォーマット) の基準（実機確認観点 3 項目以上、かつ `v0.4` Android 実機フィードバック由来の縦横画面レイアウト最適化）に基づき、**区分 A（親 Issue `#223` 完了前 / `HO-23`）** とする。
- Step 4 最終 IT PR（`Closes #223`）が Gate 1〜6 を通過した直後に `build-android.yml`（`debug`）を起動・展開して Google Drive `app-debug.apk`（`app-release.apk` とは分離）へ自動配置し、以下 3 観点を実機確認する：
  1. **縦画面 Edge-to-Edge セーフエリア ＆ 1 行ヘッダー・設定最下部バージョン**: `SCR-01` ヘッダーが 1 行でステータスバー非重複・`⌂ エントランス`＋アイコン 3 ボタン（同期中スピナー・フィルタ適用角バッジ含む）が崩れず操作でき、`SCR-02`・`SCR-04` ヘッダーも 1 行コンパクト化され、`SCR-04` 最下部「アプリ情報」カードで `vX.Y.Z` を確認できること。
  2. **スマホ横向きランドスケープ時の館内 3D 書架高さ配分・5 列表示・操作性（`HO-23`）**: 横向き回転時に `LibraryNeighborNavBar` が非表示・上下クロームが極薄化され、木製棚板 5 列表示で 1 段丸ごと＋次段が見渡せ、横スワイプ・側面タップ・下部クイックレールが快適に動作すること。
  3. **縦↔横回転往復の安定性**: 縦→横→縦の回転往復時に列数（3 列↔5 列）・`LibraryNeighborNavBar` 表示/非表示・スクロール位置が破綻なく追従すること。

### 5.2 実装 Sub-issue 分割計画（Step 2 マージ後に起票）

1. **MK-1**: バージョン表示の `SCR-04` 最下部「アプリ情報」カード（`AppInfoSection`）集約 ＋ 3 画面ヘッダー（`BookshelfHeader`・`SeriesDetailHeader`・`SettingsHeader`）のバージョン撤去・縦余白 `0.625rem` 統一・`SCR-01` 狭幅 1 行アイコン主体コンパクト化（TDD・1 対 1 Story/UT・C0/C1 100%・2 パターン VRT 更新。※`BookshelfHeader` からの `app-version` 撤去に伴い、既存 `test/it/smoke.spec.ts` の旧 `app-version` アサートを `SCR-01` 不在＋`SCR-04` `settings-app-version` 確認へ最小先行更新して CI `quality-gate` 回帰 PASS を維持する）
2. **MK-2**: スマホ横向きランドスケープ時の館内 3D 書架高さ配分最適化（`HO-23`：`src/index.css` `@media (orientation: landscape) and (max-height: 500px)` 縦クローム圧縮・`LibraryNeighborNavBar` 非表示・`ActiveStackHeader` サブタイトル非表示）＆ `virtualShelfMath.ts` / `LibraryKineticStage.tsx` 横向き狭高 5 列化（TDD・1 対 1 Story/UT・C0/C1 100%・2 パターン VRT 更新）
3. **Step 4 IT**: Playwright `SCN-01`・`SCN-03`・`SCN-11`・`SCN-12` 拡張・全 12 シナリオ回帰 PASS・`HO-23` Android 実機検証（区分 A）・差分仕様 `docs/specs/changes/archive/` 移動（`Closes #223`）
