---
type: spec-delta
title: "Issue #127 差分仕様: 第 0 層「書庫エントランス」＆ ルートフォルダ単位「館」メタ設定（SCR-01 / SCR-04）"
description: "driveSyncRoots の館メタ設定（表示名・アイコン・照明カラープリセット、SCR-04 インライン編集）、SCR-01 第 0 層「書庫エントランス」（1タップ再開バー・館ゲートカード・ローカルZIP導線・ヘッダー4要素整理）、館内照明テーマ＆パンくず・検索スコープチップ連動、および優先度 4.5 館内→L0 戻る制御・SCN-10 IT 計画を定義する差分仕様"
status: "Completed (Archived)"
updated: "2026-12-01"
issue: "#127"
tags:
  [
    delta,
    v0.4,
    bookshelf,
    settings,
    entrance,
    wing-theme,
    sync-roots,
    scr-01,
    scr-04,
    search,
    back-button,
    ui,
  ]
related_specs:
  - docs/index.md
  - docs/specs/requirements.md
  - docs/specs/architecture.md
  - docs/specs/db-schema.md
  - docs/specs/screen-transitions.md
  - docs/specs/engine/cover-extraction.md
  - docs/specs/features/bookshelf.md
  - docs/specs/features/series-detail.md
  - docs/specs/features/settings.md
  - docs/guidelines/workflow.md
  - docs/guidelines/testing.md
  - docs/quality/bug-and-handover-log.md
related_tests:
  - src/storage/db.test.ts
  - src/storage/repositories/driveSyncRootsRepository.test.ts
  - src/shared/bookshelf/wingTheme.test.ts
  - src/features/bookshelf/bookshelfUiStateStore.test.ts
  - src/features/bookshelf/bookshelfViewModel.test.ts
  - src/features/bookshelf/BookshelfHeader.test.tsx
  - src/features/bookshelf/BookshelfSearchModal.test.tsx
  - src/features/bookshelf/BookshelfToolbar.test.tsx
  - src/features/bookshelf/BookshelfPage.test.tsx
  - src/features/bookshelf/LibraryBreadcrumbBar.test.tsx
  - src/features/bookshelf/LibraryLocalArchiveCard.test.tsx
  - src/features/bookshelf/LibraryQuickResumeBar.test.tsx
  - src/features/bookshelf/LibraryWingGateList.test.tsx
  - src/features/settings/DriveSyncRootsSection.test.tsx
  - src/features/settings/SettingsPage.test.tsx
  - src/shared/ui/useViewportVolumeObserver.test.ts
  - src/App.test.tsx
  - test/vrt/vrt.spec.ts
  - test/it/smoke.spec.ts
  - test/it/settings-oauth.spec.ts
  - test/it/bookshelf-drive-reader.spec.ts
  - test/it/cover-extraction.spec.ts
  - test/it/bookshelf-search-sort.spec.ts
  - test/it/bookshelf-collections.spec.ts
  - test/it/library-entrance.spec.ts
---

# Issue #127 差分仕様: 第 0 層「書庫エントランス」＆ ルートフォルダ単位「館」メタ設定（`SCR-01` / `SCR-04`）

## 1. 背景・目的（Why）

- マンガ・ノベル・CG 集/画集のように性質の異なる蔵書を Google Drive のルートフォルダ（`driveSyncRoots`）単位で自然に分離し、アプリ起動時に「個人用の高速図書館」の入口として目的の館へ気持ちよく入室できる **第 0 層「書庫エントランス」** を導入する（参考モック: [bookshelf-kinetic-library-mock.html](../../../../reference/bookshelf-kinetic-library-mock.html)）。
- `v0.4`（3 分割の `[1/3]`）の第 1 弾として、ルートフォルダごとの「館」メタ設定（表示名・アイコン・照明カラープリセット）、第 0 層エントランス（直近閲覧 1 タップ再開・館ゲートカード一覧・ローカル ZIP 導線）、館内照明テーマ・パンくず・検索スコープチップ連動、および館内 ↔ エントランスの階層戻る制御を堅牢に確立し、次続 `#128 [2/3]`（90°回転集密書架・L1↔L2 階層ダイブ）および `#129 [3/3]`（棚板仮想化・検索からの棚ワープ・VRT 2 パターン最適化）の土台を構築する。

### 1.1 Step 1 合意事項（`/grill-me` 確定内容：`Q1`〜`Q9`）

1. **エントランス表示条件（Q1）**:
   - 有効な Google Drive シリーズが 1 件以上存在する場合（分岐 A）、**有効な `driveSyncRoots` が 1 件のみであっても初期表示は第 0 層「書庫エントランス」（`mode: "entrance"`）** とする。全有効ルートで蔵書 0 冊の場合は既存の未同期ガイド（分岐 B：`DriveSyncEmptyState`）または未連携/未設定空本棚（分岐 C：`LocalArchiveEmptyState`）を維持する。
2. **「館」メタデータ項目と `SCR-04` 編集 UI（Q2）**:
   - `driveSyncRoots` に以下の 3 項目（非インデックス後方互換拡張、LWW `updatedAt` 更新対象）を追加する：
     - `displayName: string | null`（館表示名：任意・前後トリム後 1〜30 文字、空欄時は `null` として `folderName` へ自動フォールバック）
     - `iconPreset: WingIconPreset`（アイコンプリセット 6 種：`manga`［`📚`：既定］/ `novel`［`📖`］/ `art`［`🎨`］/ `archive`［`🗂️`］/ `hall`［`🏛️`］/ `star`［`✨`］）
     - `themePreset: WingThemePreset`（照明カラープリセット 5 色：`amber`［`#d9a05b`：既定］/ `emerald`［`#7cc49b`］/ `sapphire`［`#9bb8ff`］/ `rose`［`#e88b9c`］/ `violet`［`#c4a1ff`］）
   - `SCR-04`（`/settings`）の `DriveSyncRootsSection` 各ルート行に館プレビュー表示と **「館設定」ボタン** を設け、タップでインライン展開フォームを開いて編集・保存できるようにする（Google 未連携時も編集可、Drive 同期実行中は `disabled`、保存中は優先度 1 `isBackBlocked`）。
3. **「さっき読んでいた本（1 タップ再開）」バー（Q3）**:
   - エントランス最上部に配置し、有効表示シリーズのうち `lastReadAt` が最新の閲覧済みシリーズから **①読書中（`readStatus === "reading"`）の最新閲覧巻（進捗 `%` 表示＋`▶ 続き`）**、または **②前巻読了直後の未読次巻（`kind === "next"`：`▶ 次巻`）** を選出し、1 タップで直接 `/read/volume/:volumeId`（`TR-02b`）を起動する。該当する巻が存在しない場合（全巻未読、または閲覧済みシリーズがすべて全巻読了済みの場合）はバーを非表示とする。
4. **`#127` 時点の館内ビュー構成・0 冊館ゲート・ローカル履歴配置（Q4）**:
   - `#128`（90°回転書架）導入前の `#127` において館ゲートをタップして入館（`mode: "wing"`）した際は、選択した館の照明テーマ（`--wing-accent` / `--wing-light`）と **図書館パンくずバー（`エントランス › アイコン 館名`）** を適用し、当該館所属シリーズ（`rootFolderIds.includes(rootFolderId)`）に絞った既存の `BookshelfCollectionBar` ＋ `BookshelfToolbar` ＋ `SeriesGridSection` を表示する。
   - 有効ルートが複数あり一部ルートが新規追加直後等で 0 冊の場合も、L0 エントランスには `0 作品 / 0 冊` のゲートカードを表示し、その館へ入館した際は館内に `DriveSyncEmptyState`（「今すぐ同期」導線）を表示する。
   - ローカル一時 ZIP オープン導線および `RecentLocalHistorySection`（`local:*` 履歴）は、分岐 A では **L0 エントランス下部** に配置し、館内ビューには表示しない。
5. **検索ダイアログ（🔍）の館スコープチップ連動と「本棚に適用」挙動（Q5）**:
   - `BookshelfSearchModal` のルート選択 `<select>` を廃止し、**「`全館` ＋ 各有効館（`アイコン + 館表示名`）」の横スクロール可能なスコープチップ群**（スマート棚編集時の失効ルート ID フォールバックチップ含む）へ刷新する。
   - 通常検索ダイアログ起動時（同一レイヤー内で下書き未編集時）の初期スコープは、**L0 エントランス（および `all-filtered`）からの起動時は `全館`（`rootFolderId: null`）**、**館内からの起動時は現在の館（`rootFolderId: activeWingRootId`）** とする。
   - 「本棚に適用」押下時は、`criteria.rootFolderId !== null`（特定館指定）なら `enterWing(criteria.rootFolderId, criteria)` でその館へ入館（`mode: "wing"`）して館以外の条件（`{ ...criteria, rootFolderId: null }`）のみを館内フィルタとして適用（他条件が無ければフィルタ未適用で入館）し、`criteria.rootFolderId === null`（`全館` 指定）なら **全館横断絞り込み一覧（`mode: "all-filtered"`、パンくず `エントランス › 🔍 全館絞り込み`）** を表示する。またゲート選択入館時および L0 エントランス復帰時はレイヤー切替に伴い `appliedFilter` / `searchDraftFilter` をクリアする。
6. **上部ヘッダー（`BookshelfHeader`）の簡素化と各導線の整理（Q6・Q7）**:
   - `BookshelfHeader` の右側アクションは **`⌂ エントランス`（館内・全館絞り込み表示中のみ）・`🔍 検索`・`↻ 同期`・`⚙ 設定` の 4 要素のみ** に絞り、縦画面でもスッキリした 1 行構成とする。
   - 従来ヘッダーにあった「ローカル ZIP を開く」は **L0 エントランス下部の控えめなローカル書庫カード**（および分岐 B/C 空状態カードの既存ボタン）へ集約し、「診断ログをコピー」は 1 タップで遷移できる **設定画面（`SCR-04` `DiagnosticsSection`）へ一本化** する。
7. **画面往復時の状態維持・戻る制御・ゲート 3 冊プレビュー順（Q8）**:
   - URL ルートは `/`（`SCR-01`）単一のまま維持し、`bookshelfUiStateStore` で現在の表示モード（`entrance` / `wing` / `all-filtered`）および `entranceScrollY`・`wingScrollY` を保持して `SCR-02` / `SCR-03` / `SCR-04` 往復（`TR-05` / `TR-08` / `TR-09`）時に忠実に復元する（対象館が無効化・削除されていた場合は `entrance` へ安全フォールバック）。
   - 館内または全館絞り込み表示中（モーダル閉鎖時）の **Android ハードウェア戻る（優先度 4.5）・`Escape` キー・ヘッダー `⌂ エントランス`・パンくず `エントランス`** で L0 エントランスへ復帰し、**L0 エントランス表示中のみ優先度 5 `App.minimizeApp()`** を実行する。
   - 各館ゲートカードの代表表紙 3 冊プレビューは、当該館所属の有効シリーズから **`"lastReadDesc"`（最近読んだ順、未読は追加順 → 五十音順タイブレーク）の上位最大 3 作品** を選出し、L0 上の `pending` 表紙も `IntersectionObserver`（`viewport-high`）の対象とする。
8. **Android 実機検証の実施タイミング（Q9）**:
   - ネイティブ層・WebGL2 の変更を含まず、次続 `#128`（3D 90°回転書架・横スワイプ・L1↔L2 階層戻る）および `#129`（棚板仮想化）と合わせて縦画面実機操作を検証するのが効率的であるため、[workflow.md §2.2](../../../guidelines/workflow.md#22-android-実機検証の実施判断基準と試験項目表フォーマット) の **区分 B（`Milestone v0.4 完了前` に一括実施）** とし、実機確認観点を **`HO-19`** として [bug-and-handover-log.md](../../../quality/bug-and-handover-log.md) へ登録する。

### 1.2 対象外スコープ（後続 Issue へ分離）

- 90°回転集密書架・左右 2 分割ナビ・階層ダイブ（L1 ↔ L2）本体（→ Issue `#128 [v0.4][2/3]`）
- 棚板平置き上下スクロール＆仮想化（`HO-15`）・検索からの「棚へ →」ワープ・VRT 2 パターン最適化（→ Issue `#129 [v0.4][3/3]`）

---

## 2. 新規作成・変更対象の App 全体正本一覧

|   種別   | 正本ファイル                                                        | 変更概要                                                                                                                                                                                                                            |
| :------: | :------------------------------------------------------------------ | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **更新** | [db-schema.md](../../db-schema.md)                                  | §3.4 `driveSyncRoots` に `displayName`・`iconPreset`・`themePreset`（`version(4)` 非インデックス後方互換拡張）および `DriveSyncRootsRepository.updateWingSettings`・再登録引き継ぎ・LWW `updatedAt` 契約を追記                      |
| **更新** | [settings.md](../../features/settings.md)                           | §1 セクション② `DriveSyncRootsSection` の館プレビュー＆「館設定」インライン展開編集 UI（保存中排他含む）、§2 優先度 1 `isBackBlocked` 条件、§3 決定論スナップショット、§4 `AC-ST-04`・`AC-ST-06` 更新＆`AC-ST-12` 追加              |
| **更新** | [bookshelf.md](../../features/bookshelf.md)                         | §1 ヘッダー 4 要素整理・ダーク図書館照明テーマ・L0 書庫エントランス（1タップ再開バー・館ゲート一覧・ローカル書庫導線）・館内/全館絞り込みビュー・検索スコープチップ連動、§2 往復復元＆戻る制御、§3 構成、§4 `AC-BS-22`〜`25` 追加等 |
| **更新** | [series-detail.md](../../features/series-detail.md)                 | §1 `bookshelf.md §1` 参照アンカー更新、§2 `TR-01`/`TR-05` および §4 `AC-SD-05` に `SCR-01` 表示モード（L0/館内/全館絞り込み）＆対応スクロール位置の保持・復元を同期                                                                 |
| **更新** | [cover-extraction.md](../../engine/cover-extraction.md)             | §4.2 `SCR-01` の `viewport-high` 監視対象（L0 クイック再開バー・館ゲート 3 冊プレビュー・館内カード）および `useViewportVolumeObserver` `scanKey` によるレイヤー切替時 DOM 再走査契約を同期                                         |
| **更新** | [screen-transitions.md](../../screen-transitions.md)                | §1 ヘッダー原則、§2 `SCR-01`/`SCR-04` 責務、§3 `TR-01`/`TR-02b`/`TR-03`/`TR-05`/`TR-08`/`TR-09` の L0/館内状態保持・復元、§4 戻る優先度（館内→L0 復帰）追加、§5 `SCN-01`/`03`/`05`/`06`/`08`/`09` 同期＆`SCN-10` 定義追加           |
| **更新** | [architecture.md](../../architecture.md)                            | §1.1 Layer 3（`DriveSyncRootsRepository.updateWingSettings`）および Layer 4（`wingTheme.ts`、L0 エントランス UI コンポーネント群、`AppShell` `onRegisterLayerBack`）を追記                                                          |
| **更新** | [bug-and-handover-log.md](../../../quality/bug-and-handover-log.md) | `HO-19`（`#127` Android 実機検証・区分 B：`v0.4 Milestone 完了前`）を新規登録し、次回採番を `HO-20` へ更新（＋Step 2 独立レビュー検出事項の記録）                                                                                   |

---

## 3. 追加・変更する仕様の差分詳細

### 3.1 「館」テーマ・アイコン定義・`driveSyncRoots` 拡張・ViewModel・UI ストア（MK-1）

1. **`src/shared/bookshelf/wingTheme.ts`（新設・純粋 TS）**:
   - **アイコンプリセット（`WingIconPreset`）**:
     - `"manga"`（`📚`、既定値）/ `"novel"`（`📖`）/ `"art"`（`🎨`）/ `"archive"`（`🗂️`）/ `"hall"`（`🏛️`）/ `"star"`（`✨`）の 6 種と表示メタ情報（絵文字・日本語ラベル・英語プレートラベル `COMICS WING` / `NOVELS WING` / `ARTWORKS WING` / `ARCHIVE WING` / `LIBRARY WING` / `SPECIAL WING`）を定義する。
   - **照明カラープリセット（`WingThemePreset`）**:
     - `"amber"`（`#d9a05b`、既定値）/ `"emerald"`（`#7cc49b`）/ `"sapphire"`（`#9bb8ff`）/ `"rose"`（`#e88b9c`）/ `"violet"`（`#c4a1ff`）の 5 種と CSS カスタムプロパティ値（`accentColor`, `wingLight`, `gateGlow`, 日本語ラベル）を定義する。
   - **表示名解決・バリデーション純関数**:
     - `WING_DISPLAY_NAME_MAX_LENGTH = 30`。
     - `normalizeWingDisplayNameInput(raw: string | null | undefined): { ok: true; value: string | null } | { ok: false; error: string }`: 前後トリム＋NFKC 正規化（制御文字除去）後、空文字 `""` は `null`（＝`folderName` フォールバック）へ変換し、1〜30 文字は有効文字列、31 文字超過はエラーを返す。
     - `resolveWingDisplayName(root: Pick<DriveSyncRootRecord, "folderName" | "displayName">): string`: `displayName` が非空文字列なら `displayName`、未設定（`null`）なら `folderName` を返す。
     - `formatWingChipLabel(root: Pick<DriveSyncRootRecord, "folderName" | "displayName" | "iconPreset">): string`: `${iconEmoji} ${resolveWingDisplayName(root)}` を返す。
2. **`DriveSyncRootRecord` ＆ `DriveSyncRootsRepository` 拡張（`src/storage/types.ts`, `src/storage/repositories/driveSyncRootsRepository.ts`）**:
   - `ExLibrisDatabase` はインデックス変更不要のため **`version(4)` を維持** し（`version(5)` は [db-schema.md §4](../../db-schema.md#4-スキーマ進化テスト初期化契約resettestdb) の通り `v0.5` `bookmarks` 用に温存）、`DriveSyncRootRecord` に非インデックス属性 `displayName: string | null`・`iconPreset: WingIconPreset`・`themePreset: WingThemePreset` を追加する。
   - **読み取り時後方互換正規化（`normalizeDriveSyncRootRecordOnRead`）**: 既存 `version(4)` レコードで上記 3 属性が `undefined` の場合は、レコードを破損削除せず `{ displayName: null, iconPreset: "manga", themePreset: "amber" }` へ透過補完する（`updatedAt` 非汚染）。一方、`undefined` 以外の不正型・未知プリセット値・30 文字超 `displayName` 等は不正レコードとして従来通り除外・削除する。
   - **`upsertRoot(input)` の設定引き継ぎ**: 新規登録時は `displayName: null, iconPreset: "manga", themePreset: "amber"` で初期化する。既存レコード（`deletedAt !== null` の Tombstone 再登録含む）が存在する場合は、既存の `addedAt`・`metadataFetchEnabled` とともに **`displayName`・`iconPreset`・`themePreset` もそのまま引き継いで復活** させる。
   - **`updateWingSettings(folderId, { displayName, iconPreset, themePreset })`**: FIFO キュー＋単一 `rw` トランザクションでアクティブ行（`deletedAt === null`）を更新し、**`updatedAt = now`（LWW 同期用）** を更新して更新後レコードを返す（未存在・削除済みは `null`、`displayName` 30 文字超過や不正プリセット時は例外送出）。
3. **`bookshelfViewModel.ts` 拡張**:
   - `BookshelfRootOption` を拡張し、`folderId`・`folderName`・`displayName`・`resolvedName`・`iconPreset`・`themePreset` を保持させる。
   - **`BookshelfSeriesCardItem` 拡張（`BookshelfPageInitialSnapshot` 決定論注入との完全整合）**:
     - 既存プロパティに加え、クイック起動対象 `quickLaunchVolume: VolumeRecord`・`quickLaunchKind: QuickLaunchKind`・`quickLaunchProgressPercent: number | null`（`kind === "continue"` 時は `Math.round(((progress.currentPageIndex + 1) / progress.totalPageCount) * 100)`、それ以外は `null`）およびルート別有効巻数マップ `volumeCountByRootFolderId: Readonly<Record<string, number>>` を保持させる。これにより `BookshelfPageInitialSnapshot`（`seriesItems` ＋ `activeRoots`）単体で L0 エントランス表示（1 タップ再開バー・複数ルート跨ぎシリーズを含む館別冊数）を 100% 決定論的に構築できる。
   - **`resolveEntranceQuickResume(seriesItems, activeRoots)`（純関数）**:
     - 有効表示シリーズ（`seriesItems`）のうち `lastReadAt !== null` のシリーズを `lastReadAt` 降順（同値時は `titleAsc` タイブレーク）で走査し、最初の「`quickLaunchKind` が `"continue"`（読書中最新巻：`quickLaunchProgressPercent` 付き）または `"next"`（前巻読了直後の未読次巻）」に該当するシリーズ＆`quickLaunchVolume`・所属館表示名（複数ルート跨ぎ時は `quickLaunchVolume.rootFolderId` の館名）を返す。該当なし（全シリーズ未閲覧、または閲覧済みシリーズがすべて `"reread"` 全巻読了済み）の場合は `null` を返す。
   - **`buildLibraryWingGateItems(activeRoots, seriesItems)`（純関数）**:
     - `activeRoots`（`enabled === 1`、`addedAt` 昇順）の順序を維持して各館の `LibraryWingGateItem` を生成する：
       - 当該 `folderId` に有効巻を持つシリーズ数（`seriesCount`）および `item.volumeCountByRootFolderId[folderId] ?? 0` の合計冊数（`volumeCount`）を集計（0 冊の有効ルートも `seriesCount: 0, volumeCount: 0` として含める）。
       - 当該館所属シリーズを `"lastReadDesc"` で整列した先頭最大 3 作品の `representativeVolume` を `previewVolumes` として選出する。
4. **`bookshelfUiStateStore.ts` 拡張**:
   - `BookshelfViewMode`:
     - `{ readonly kind: "entrance" }`（初期値）
     - `{ readonly kind: "wing"; readonly rootFolderId: string }`
     - `{ readonly kind: "all-filtered"; readonly returnToEntranceOnClear: boolean }`
   - スクロール位置を `entranceScrollY: number` と `wingScrollY: number` に分離保持し、さらに同一レイヤー内での検索モーダル下書き編集有無 `hasSearchDraftEdits: boolean`（初期値 `false`）を保持する。
   - **レイヤー遷移メソッドとフィルタ状態遷移契約**:
     - `enterWing(rootFolderId, nextAppliedFilter = EMPTY_BOOKSHELF_FILTER_CRITERIA)`: `viewMode` を `{ kind: "wing", rootFolderId }`・`wingScrollY` を `0` に設定し、`appliedFilter` を `{ ...nextAppliedFilter, rootFolderId: null }`（館スコープ自体は `viewMode` とパンくずで表現し、館内重複チップや別館移動後の 0 件衝突を防止）、`searchDraftFilter` を `{ ...nextAppliedFilter, rootFolderId }`、`hasSearchDraftEdits` を `false` に設定する（ゲートカード選択時は引数省略により `appliedFilter` 未適用状態で入館）。
     - `enterAllFiltered(criteria, returnToEntranceOnClear)`: `viewMode` を `{ kind: "all-filtered", returnToEntranceOnClear }`・`wingScrollY` を `0`、`appliedFilter` および `searchDraftFilter` を `{ ...criteria, rootFolderId: null }`、`hasSearchDraftEdits` を `false` に設定する。
     - `returnToEntrance()`: `viewMode` を `{ kind: "entrance" }`・`wingScrollY` を `0` に設定し、あわせて **`appliedFilter`・`searchDraftFilter` を `EMPTY_BOOKSHELF_FILTER_CRITERIA`、`hasSearchDraftEdits` を `false` へリセット** する（L0 上での 🔍 強調残存および次回入館時への旧フィルタ持ち越しを防止。一方、`SCR-02` / `SCR-03` / `SCR-04` との画面往復 `TR-05` / `TR-08` / `TR-09` で同一有効レイヤーへ復帰する場合は従来通り `viewMode`・`appliedFilter`・`searchDraftFilter`・スクロール位置を保持・復元する）。
     - `setSearchDraftFilter(filter, options?: { markEdited?: boolean })`: モーダル内でのユーザー条件変更時は `hasSearchDraftEdits: true` とし、「条件をリセット」押下時は `EMPTY_BOOKSHELF_FILTER_CRITERIA` かつ `hasSearchDraftEdits: false` とする。`resetSearchFilters()` および `resetBookshelfUiState()` も `hasSearchDraftEdits: false` に戻す。

### 3.2 `SCR-04` ルートフォルダ別「館設定」インライン展開編集 UI ＆ VRT（MK-2）

1. **`DriveSyncRootsSection.tsx` 拡張**:
   - 各登録済みルート行（`data-testid="sync-root-item"`）の左側に、現在の館アイコン絵文字・照明カラードット・解決済み館表示名（`displayName !== null` のときは実フォルダ名 `フォルダ: ${root.folderName}` も併記）を表示する。
   - アクションボタン群に **「館設定」ボタン**（`data-testid="edit-wing-settings-button"`, `aria-expanded={isExpanded}`, Google 未連携時も操作可）を追加する。
   - **保存中・同期中の排他制御**: Drive 同期実行中（`isSyncing === true`）またはルート追加／館メタ設定保存中（`isSavingSyncRoot === true`）の間は、全ルート行のアクションボタン（`館設定`・`同期: 有効/無効`・`書誌連携: ON/OFF`・`削除`）および展開中のインライン編集パネル内要素（表示名入力・アイコン/照明プリセットボタン・保存・キャンセル）をすべて `disabled` とし、非同期更新の競合を防止する。
   - 展開時（単一行アコーディオン展開：`editingWingFolderId === root.folderId`）は行下部にインライン編集パネル（`data-testid="wing-settings-editor"`）を表示する：
     - **館表示名入力**（`data-testid="wing-display-name-input"`, `maxLength={30}`, プレースホルダ `${root.folderName}（未入力時はフォルダ名を使用）`）＋「フォルダ名に戻す」クリア補助または空欄保存対応。
     - **アイコンプリセット選択ボタン群**（`data-testid="wing-icon-preset-button"`, `data-icon-preset={preset}`, `aria-pressed`）：6 種（`📚` / `📖` / `🎨` / `🗂️` / `🏛️` / `✨`）。
     - **照明カラープリセット選択ボタン群**（`data-testid="wing-theme-preset-button"`, `data-theme-preset={preset}`, `aria-pressed`）：5 色（アンバー / エメラルド / サファイア / ローズ / バイオレット）。
     - **「保存」ボタン**（`data-testid="save-wing-settings-button"`）および **「キャンセル」ボタン**（`data-testid="cancel-wing-settings-button"`）。
2. **`SettingsPage.tsx` 統合**:
   - `driveSyncRootsRepo.updateWingSettings(...)` を呼び出し、保存中は `isSavingSyncRoot = true`（優先度 1 `isBackBlocked`）を適用、成功時はインラインパネルを閉じて最新レコードを反映、失敗時はロールバックの上 `role="alert"`（`data-testid="sync-roots-error"`）を表示する。
   - `DriveSyncRootsSection`・`SettingsPage` の 1 対 1 `.stories.tsx` / `.test.tsx` および 1280px / 375px VRT を更新する。

### 3.3 `SCR-01` 第 0 層「書庫エントランス」・館内照明テーマ・検索スコープチップ連動・階層戻る制御 ＆ VRT（MK-3）

1. **`BookshelfHeader.tsx` シンプル 4 アクション刷新**:
   - 左側：`Ex` 真鍮エンブレム＋`ExLibris`＋バージョンバッジ（`data-testid="app-version"`, `v${APP_VERSION}`）。
   - 右側（4 アクションのみ）：
     1. **`⌂ エントランス` ボタン**（`data-testid="header-entrance-button"`：`showEntranceButton === true`［館内 `wing` または `all-filtered` 表示中］のときのみ表示、タップで `returnToEntrance()`）。
     2. **検索ボタン（🔍）**（`data-testid="header-search-button"`, `aria-label="蔵書を検索"`：有効 Drive シリーズ 1 件以上で活性、`hasActiveFilter` 強調インジケータ維持）。
     3. **同期ボタン（↻）**（`data-testid="header-sync-drive-button"`：`canSync && !isSyncing` で活性、同期中スピナー＆`"同期中..."`）。
     4. **設定ボタン（⚙）**（`data-testid="header-settings-button"`：`/settings` へ `TR-03` 遷移）。
   - ※従来の `header-open-local-zip-button` および `copy-diagnostics-button`（＋`copy-diagnostics-status`）はヘッダーから除去し、ローカル ZIP は L0 下部カード（および空状態カード）、診断ログコピーは `SCR-04`（`DiagnosticsSection`）へ集約する。
2. **第 0 層「書庫エントランス」子コンポーネント群（各 1 対 1 `.stories.tsx` / `.test.tsx`）**:
   - **`LibraryQuickResumeBar.tsx`**（`data-testid="library-quick-resume-bar"`）：
     - 対象が存在しない場合は `null`（閉鎖/非表示 Story のみ `tags: ["skip-vrt"]` 許可）。
     - 左側に `CoverThumbnail`（`coverStatus === "pending"` 時は `data-cover-volume-id={volume.id}` 付与）、中央に `さっき読んでいた本（1タップ再開）` ラベル・`${seriesTitle} ${volumeLabel}`・`${wingName} ・ ${progressText}`（読書中は `進捗 ${percent}%`、次巻未読時は `前巻読了 ・ 次巻`）、右側に真鍮プレート `▶ 続き`（または `▶ 次巻`）を表示し、カード全体の 1 タップで `onQuickRead(seriesId, volumeId)`（`TR-02b`）を起動する。
   - **`LibraryWingGateList.tsx`**（`data-testid="library-wing-gate-list"`）：
     - 見出しエリア（`PRIVATE HIGH-SPEED LIBRARY` / `書庫エントランス` ＋ 全館合計 `${totalSeriesCount} 作品 / ${totalVolumeCount} 冊` バッジ）と、各有効ルートのゲートカード（`data-testid="library-wing-gate-card"`, `data-root-folder-id={item.folderId}`）を描画する。
     - 各ゲートカードは `themePreset` に応じた上端 3px トップライト＆ホバー発光、左側に最大 3 冊の重なりミニ表紙（`CoverThumbnail`、`pending` 時は `data-cover-volume-id` 付与、0 冊時は空スロット表示）、中央に英語プレートラベル・`${seriesCount} 作品 / ${volumeCount} 冊`・`${icon} ${resolvedName}`・`Root: ${folderName}`、右側に `→` インジケータを表示し、タップで当該館へ入館する。
   - **`LibraryLocalArchiveCard.tsx`**（`data-testid="library-local-archive-card"`）：
     - L0 エントランス下部に控えめに配置する端末ローカル一時閲覧カード。**「端末内の ZIP / CBZ を開く」ボタン**（`data-testid="open-local-zip-button"`）を備え、Drive 蔵書同期後も Android / Web から 1 タップでローカル `.zip` / `.cbz` を開けるようにする。
   - **`LibraryBreadcrumbBar.tsx`**（`data-testid="library-breadcrumb-bar"`）：
     - 館内（`mode: "wing"`）および全館絞り込み（`mode: "all-filtered"`）表示時にヘッダー直下へ表示し、先頭の `エントランス` ボタン（`data-testid="breadcrumb-entrance-button"`）＋ `›` ＋ 現在の館アイコン＆館表示名（または `🔍 全館絞り込み`）を描画する（`#128` で L1/L2 階層パスへそのまま拡張可能な構造とする）。
3. **`BookshelfSearchModal.tsx` 館スコープチップ連動**:
   - 従来の `<select data-testid="bookshelf-search-root-select">` を廃止し、`role="group" aria-label="館スコープ"`（`data-testid="bookshelf-search-wing-chips"`）の横スクロール可能なチップバーへ刷新する：
     - `全館` チップ（`data-testid="bookshelf-search-wing-chip-all"`, `aria-pressed={criteria.rootFolderId === null}`）
     - 各有効館チップ（`data-testid="bookshelf-search-wing-chip"`, `data-root-folder-id={root.folderId}`, `aria-pressed={criteria.rootFolderId === root.folderId}`）：`${icon} ${resolvedName}` を表示。
     - スマート棚編集時等で `criteria.rootFolderId` が `activeRoots` に存在しない失効 ID の場合は、先頭に警告チップ `無効または未登録の館（${missingRootFolderId}）`（`data-testid="bookshelf-search-wing-chip-missing"`）を表示し、`全館` や他館チップへの切替を可能にする。
4. **`useViewportVolumeObserver.ts`・`BookshelfPage.tsx`・`App.tsx` 統合（照明テーマ・表紙再走査・スコープ・階層戻る制御）**:
   - **ダーク図書館シェル＆照明テーマ切替**: ルートラッパー（`data-wing-mode="entrance" | "wing" | "all-filtered"`, `data-wing-theme={currentThemePreset}`）に CSS カスタムプロパティ（`--wing-accent`, `--wing-light`）を注入し、L0 エントランスおよび `all-filtered` は標準 `amber`、館内（`wing`）は当該館の `themePreset` で空間照明を切り替える。
   - **L0 ＆ 館内の表紙インプレース更新とレイヤー切替時 `IntersectionObserver` 再走査**:
     - `BookshelfPage` の `subscribeVolumeUpdated` は、`representativeVolume.id === event.volumeId` に加えて **`quickLaunchVolume.id === event.volumeId`（2 巻目以降の読書中巻／未読次巻を含む）もインプレース更新対象** とし、L0 `LibraryQuickResumeBar` の表紙完了時も IndexedDB 再読込なしで即時反映する。
     - `useViewportVolumeObserver` にオプショナル `scanKey?: string` を追加して `BookshelfPage` から現在レイヤー識別子（例: `viewMode.kind === "wing" ? "wing:" + viewMode.rootFolderId : viewMode.kind`）を渡し、1〜3 作品の館など L0 と館内で `pendingVolumeIds` が同一の場合でもレイヤー切替時に確実に `[data-cover-volume-id]` を再走査して `viewport-high` へ昇格させる。
   - **検索起動時の初期スコープ連動**: 通常検索モーダルを開く際、`!hasSearchDraftEdits`（同一レイヤー内で下書き未編集）の場合は `defaultRootFolderId = viewMode.kind === "wing" ? viewMode.rootFolderId : null` として `searchDraftFilter` を `{ ...appliedFilter, rootFolderId: defaultRootFolderId }`（`hasSearchDraftEdits: false`）へ同期する。これにより、館 A で検索を開いて適用せずに閉じた後、L0 へ戻るか館 B へ移って再度開いても旧館スコープが固着せず、常に現在のレイヤー（L0/`all-filtered`＝`全館`、館内＝`現在の館`）に初期連動する（同一レイヤー内で入力途中の下書きがある場合はそのまま再開）。
   - **「本棚に適用」時のモード遷移・フィルタ正規化・館内スコープ評価**:
     - 「本棚に適用」押下時、`searchDraftFilter.rootFolderId !== null`（特定館指定）の場合は `enterWing(searchDraftFilter.rootFolderId, searchDraftFilter)` を実行して対象館へ入館し、`appliedFilter` は `{ ...searchDraftFilter, rootFolderId: null }`（キーワード・読書状態・タグのみ）へ正規化する（他条件が無ければフィルタ未適用状態で入館し、`BookshelfToolbar` に重複館チップや不要な 🔍 強調を出さない。単体 Story 等で `BookshelfToolbar` に `rootFolderId` が渡された場合は `館: ${resolvedName}` 表記で描画する）。`searchDraftFilter.rootFolderId === null`（`全館` 指定）の場合は `enterAllFiltered(searchDraftFilter, viewMode.kind === "entrance")` で全館横断絞り込みビューへ遷移して `window.scrollTo(0, 0)` する。
     - 館内（`viewMode.kind === "wing"`）表示時は、母集団を当該館所属シリーズ（`rootFolderIds.includes(viewMode.rootFolderId)`）にスコープした上で `selectedCollection` × `appliedFilter` の AND 評価を行う（館自体の蔵書が 0 冊の場合は館内に `DriveSyncEmptyState` を表示）。`all-filtered` で `returnToEntranceOnClear === true` の状態から「絞り込み解除」を実行した場合は、フィルタ解除と同時に `returnToEntrance()` で L0 エントランスへ自動復帰する。
   - **失効ルート時の安全フォールバック**: `loadShelfData()` 完了時、もし `viewMode.kind === "wing"` の `rootFolderId` が `enabledRootIds` に存在しなくなっていた場合（`SCR-04` で入館中ルートを無効化・削除後 `TR-09` 復帰した場合等）は、自動的に `returnToEntrance()` で L0 エントランスへフォールバック（`appliedFilter` / `searchDraftFilter` もクリア）する。一方、L0 や別館滞在中に編集中の `searchDraftFilter.rootFolderId` のみが失効していた場合は該当 `rootFolderId` のみを `null`（`全館`）へリセットし他条件を維持する。
   - **優先度 4.5（館内・全館絞り込み → L0 エントランス戻る制御）**:
     - `AppShell`（`src/App.tsx`）に `onRegisterLayerBack?: (handler: (() => void) | null) => void` を追加し、`backButton` リスナーでモーダル閉鎖（優先度 2）・サブ画面復帰（優先度 4）の後、`routeName === "bookshelf" && bookshelfLayerBackRef.current !== null` であれば `bookshelfLayerBackRef.current()` を呼んで L0 エントランスへ戻し、`null`（L0 エントランス表示中）のときのみ `appBridge.minimizeApp()` を呼ぶ。
     - Web キーボードの `Escape` キーでも、モーダル閉鎖中かつ `viewMode.kind !== "entrance"` の場合は L0 エントランスへ復帰する。
   - `BookshelfPageInitialSnapshot` に `initialViewMode?: BookshelfViewMode` を追加（テスト・Storybook 決定論注入対応、省略時は `BookshelfPage` 実動作と同じく `entrance` 既定、既存グリッド検証 Story では `wing` 指定で館内 Story と L0 Story の双方を網羅）し、全対象 Story の 1280px / 375px VRT を更新する。

### 3.4 Playwright IT `SCN-10` 新設 ＆ 既存 `SCN-01`/`03`/`05`/`06`/`08`/`09` 同期・アーカイブ（Step 4 IT）

- **`test/it/library-entrance.spec.ts`（`SCN-10`）新設**:
  1. 複数ルート（例: マンガ館・ノベル館・未同期 0 冊の画集館）および単一有効ルートそれぞれで `SCR-01` が第 0 層「書庫エントランス」を初期表示すること、および `SCR-04` での館メタ設定（表示名・アイコン・照明カラープリセット編集・保存中優先度 1 ブロック・リロード永続化）がエントランスのゲートカード・館内照明テーマ・パンくず・検索スコープチップへ即時連動することを検証。
  2. エントランス最上部「さっき読んでいた本（1タップ再開）」バーの非表示（全巻未読時）→ 途中まで閲覧後の表示（進捗 `%`）＆ 1 タップ `TR-02b` リーダー直接レジューム → 巻読了後の「未読の次巻」自動切替 → 全巻読了後の非表示化を検証。
  3. 館ゲートタップによる入館（照明切替・当該館シリーズのみ表示・0 冊館での同期ガイド表示）、`SCR-02` / `SCR-03` / `SCR-04` 往復（`TR-05` / `TR-08` / `TR-09`）での入館状態＆スクロール位置復元、`SCR-04` で入館中ルートを無効化した際の L0 安全フォールバック、および館内でのヘッダー `⌂ エントランス`・パンくず・`Escape`・Android ハードウェア戻る（優先度 4.5 → L0 で再戻る時のみ `minimizeApp()`）を検証。
  4. L0 起動時（初期スコープ `全館` → 「本棚に適用」で全館横断絞り込み → 解除で L0 復帰）と館内起動時（初期スコープ `現在の館` → 適用せず閉じて別館/L0 へ移動した際の初期スコープ追従 → 他館チップ選択「本棚に適用」で対象館へフィルタ未適用入館）の検索ダイアログ連動、ならびに L0 下部からのローカル `.zip` オープン＆ローカル履歴表示（館内では非表示）を検証。
- **既存 IT シナリオ（`SCN-01`, `SCN-03`, `SCN-05`, `SCN-06`, `SCN-08`, `SCN-09`）の仕様同期**:
  - `SCN-01` (`smoke.spec.ts`): ヘッダー簡素化に伴い、非対応拡張子 `.pdf` 警告検証を空状態カードの `open-local-zip-button` 経由に更新し、診断ログコピー検証を `header-settings-button` → `SCR-04` `settings-copy-diagnostics-button` 経路で検証する。
  - `SCN-03` (`settings-oauth.spec.ts`): ルートフォルダ設定の回帰と整合を確認。
  - `SCN-05` / `SCN-06` / `SCN-09`: Drive 同期後の `SCR-01` が L0 エントランス初期表示となることに合わせ、L0 ゲート表示確認および入館操作（`library-wing-gate-card` クリック）へ更新する。
  - `SCN-08` (`bookshelf-search-sort.spec.ts`): 検索モーダルの館スコープチップ（`bookshelf-search-wing-chip` / `bookshelf-search-wing-chip-all`）操作へ更新する。特に `(3)` では、特定館チップ＋キーワード/状態/タグの「本棚に適用」による対象館への入館（パンくず館名表示＋館以外の条件チップ表示）・`SCR-02`/`SCR-03`/`SCR-04` 往復および `popstate` での入館状態＆適用フィルタ＆スクロール位置復元・入館中ルートを `SCR-04` で無効化した際の L0 エントランス安全フォールバック（および `all-filtered` / 下書きでの失効ルート `null` 正規化）を検証し、全シナリオ 100% PASS を確認する。
- 完了後、本差分仕様の `status` を `"Completed (Archived)"` に更新し `docs/specs/changes/archive/issue-127-library-entrance.md` へ `git mv` する。

---

## 4. テスト計画（4層 TDD・100% カバレッジ・VRT・IT）

| レイヤー / 区分              | 対象モジュール・検証観点                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| :--------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Layer 3 Storage UT**       | `driveSyncRootsRepository.test.ts`（`version(4)` 既存レコードの `displayName`/`iconPreset`/`themePreset` 透過デフォルト正規化・不正値削除・`updateWingSettings` の FIFO 直列化/表示名 30 文字バリデーション/空文字 `null` 正規化/`updatedAt` 更新/未存在・削除済み `null`・`upsertRoot` Tombstone 再登録時の館設定維持）                                                                                                                                         |
| **Layer 4 Pure Logic UT**    | `wingTheme.test.ts`（全アイコン・5 色照明プリセット解決・表示名正規化/30 文字境界/フォールバック）、`bookshelfViewModel.test.ts`（`resolveEntranceQuickResume` の未読/読書中/次巻/全読了/複数ルート跨ぎ判定、`buildLibraryWingGateItems` の件数集計・`"lastReadDesc"` 3 冊選出・0 冊ルート保持）、`bookshelfUiStateStore.test.ts`（`entrance`/`wing`/`all-filtered` 状態遷移）                                                                                   |
| **Layer 4 UI / VRT**         | `DriveSyncRootsSection.test.tsx`、`SettingsPage.test.tsx`、`useViewportVolumeObserver.test.ts`（`scanKey` 再走査）、`BookshelfHeader.test.tsx`、`LibraryQuickResumeBar.test.tsx`、`LibraryWingGateList.test.tsx`、`LibraryLocalArchiveCard.test.tsx`、`LibraryBreadcrumbBar.test.tsx`、`BookshelfToolbar.test.tsx`、`BookshelfSearchModal.test.tsx`、`BookshelfPage.test.tsx`、`App.test.tsx`（全件 1 対 1 `.stories.tsx`・親子 `vi.spyOn` 完全分離・100%・VRT） |
| **Playwright IT (`SCN-10`)** | `test/it/library-entrance.spec.ts` 新設（L0 初期表示・館メタ設定連動・1タップ再開・入館/往復復元・優先度 4.5 戻る・検索スコープチップ連動・L0 ローカル ZIP 導線）＋ 既存 `SCN-01`〜`SCN-09` 全件回帰 100% PASS                                                                                                                                                                                                                                                   |

---

## 5. 申し送り事項（`HO-xx`）・Android 実機検証計画・Sub-issue 分割

### 5.1 Android 実機検証の実施判断（区分 B：`v0.4 Milestone 完了前`・`HO-19` 登録）

- [workflow.md §2.2](../../../guidelines/workflow.md#22-android-実機検証の実施判断基準と試験項目表フォーマット) の基準に基づき、本 Issue は Android ネイティブ層・OAuth・WebGL2 の変更を含まず、かつ直後の `#128 [2/3]`（3D 90°回転書架・横スワイプ・L2→L1→L0 戻る制御）および `#129 [3/3]`（棚板仮想化）で館内ビューが最終形態へ統合されるため、**区分 B（`Milestone v0.4 完了前` に一括実施）** とする。
- 実機確認観点（① スマホ縦・タブレット縦での L0 書庫エントランス・真鍮/館別照明トーンの視認性、② 「さっき読んでいた本」1 タップ再開のレスポンス、③ `SCR-04`「館設定」インライン展開時のソフトウェアキーボード操作性、④ 館内から L0 エントランスへの Android ハードウェア戻るボタン［システムジェスチャ戻る］動作と L0 でのアプリ最小化）を **`HO-19`** として [bug-and-handover-log.md](../../../quality/bug-and-handover-log.md) へ登録し、`v0.4` Milestone Step 2 にて一括実機検証する。

### 5.2 実装 Sub-issue 分割計画（Step 2 マージ後に起票）

1. **MK-1**: `wingTheme.ts`（館アイコン・照明プリセット＆表示名正規化）＋ `DriveSyncRootRecord` / `DriveSyncRootsRepository.updateWingSettings`（後方互換透過正規化・再登録維持・LWW `updatedAt` 更新）＋ `bookshelfViewModel`（1 タップ再開・館ゲート 3 冊選出）＋ `bookshelfUiStateStore`（L0 / 館内 / 全館絞り込みモード＆スクロール分離）実装（TDD・100% カバレッジ）
2. **MK-2**: `SCR-04` `DriveSyncRootsSection` / `SettingsPage` ルート別「館設定」インライン展開編集 UI（表示名・アイコン・照明カラー・優先度 1 `isBackBlocked`・ロールバック・1対1 Story/UT・1280px/375px VRT）
3. **MK-3**: `SCR-01` 第 0 層「書庫エントランス」UI 群（`BookshelfHeader` 4 要素整理・`LibraryQuickResumeBar`・`LibraryWingGateList`・`LibraryLocalArchiveCard`・`LibraryBreadcrumbBar`）＋ `BookshelfSearchModal` 館スコープチップ連動 ＋ `BookshelfPage` / `AppShell` 統合（照明テーマ・`viewport-high` 表紙昇格・優先度 4.5 館内→L0 戻る制御・1対1 Story/UT・1280px/375px VRT）
4. **Step 4 IT**: Playwright `SCN-10`（`test/it/library-entrance.spec.ts`）新設 ＋ 既存 `SCN-01`〜`SCN-09` の L0 エントランス・ヘッダー整理・検索チップ連動同期・全件 100% PASS・差分仕様アーカイブ移動（`Closes #127`）
