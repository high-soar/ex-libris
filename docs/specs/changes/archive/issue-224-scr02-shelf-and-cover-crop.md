---
type: spec-delta
title: "Issue #224 差分仕様: 作品詳細ページ（SCR-02）木製本棚コレクション化 ＆ 見開きカバー半裁・表紙ページ変更・代表表紙選択"
description: "SCR-02収録巻エリアのSCR-01同系統木製棚板コレクション表示化（館照明連動・本棚/リスト切替・表紙調整モード・タップ即リーダー起動）、見開きカバー自動左半分/手動半裁クロップ（coverCropMode）、表紙ページ番号変更（coverPageIndex）・シリーズ全巻一括適用・作品単位再抽出、および代表表紙巻（series.representativeVolumeId）選択連携を定義する差分仕様"
status: "Completed (Archived)"
updated: "2026-12-06"
issue: "#224"
tags:
  [
    delta,
    v0.5,
    series-detail,
    scr-02,
    wooden-shelf,
    cover-extraction,
    cover-crop,
    cover-page-index,
    representative-volume,
    ho-26,
  ]
related_specs:
  - docs/index.md
  - docs/specs/requirements.md
  - docs/specs/db-schema.md
  - docs/specs/screen-transitions.md
  - docs/specs/features/series-detail.md
  - docs/specs/engine/cover-extraction.md
  - docs/guidelines/workflow.md
  - docs/guidelines/testing.md
  - docs/quality/bug-and-handover-log.md
related_tests:
  - src/engine/constants.test.ts
  - src/engine/cover/CoverResizeWorkerCore.test.ts
  - src/engine/cover/CoverExtractionSchedulerCore.test.ts
  - src/storage/repositories/volumesRepository.test.ts
  - src/storage/repositories/seriesRepository.test.ts
  - src/features/bookshelf/bookshelfUiStateStore.test.ts
  - src/features/series-detail/SeriesVolumeListSection.test.tsx
  - src/features/series-detail/VolumeCoverSettingsModal.test.tsx
  - src/features/series-detail/SeriesDetailPage.test.tsx
  - test/vrt/vrt.spec.ts
  - test/it/bookshelf-drive-reader.spec.ts
  - test/it/cover-extraction.spec.ts
---

# Issue #224 差分仕様: 作品詳細ページ（`SCR-02`）木製本棚コレクション化 ＆ 見開きカバー半裁・表紙ページ変更・代表表紙選択

## 1. 背景・目的（Why）

- 実機利用フィードバックとして、「作品の詳細ページ（`SCR-02`）もコレクション的に眺めたいので本棚にしたい」との要望を受けた。
- 現状の `SeriesVolumeListSection` は横長カード縦リストであり、蔵書をコレクションとして並べて眺める体験が薄い。これを `SCR-01` の `VirtualBookShelfTiers` と同系統の木製棚板本棚表示へ刷新するとともに、元々 `v0.5` で計画していた **「見開きカバー半裁クロップ（`coverCropMode`）」**・**「表紙ページ番号変更（`coverPageIndex`）」** および **「代表表紙巻（`series.representativeVolumeId`）選択連携」** を同時統合することで、並べた各巻表紙の見栄えをその場で美しく整えられるようにする。

### 1.1 Step 1 合意事項（`/grill-me` 確定内容）

1. **表示切替と表紙設定の導線**:
   - `SeriesVolumeListSection` のセクションヘッダーに **「本棚（既定）／リスト」切替トグル** を設ける。
   - **通常時の本棚表示**: タイル上へ歯車アイコン等を重ねずアートワーク美観を最優先とし、巻タイルタップで即座にリーダー（`/read/volume/:volumeId`, `TR-04`）を起動する。
   - **「表紙を調整」編集モード（本棚モード時）**: セクションヘッダーの「表紙を調整」ボタンで ON/OFF を切り替え、ON の間は巻タイルタップ先を「巻の表紙設定モーダル（`VolumeCoverSettingsModal`）」へ切り替える（作品切替・`SCR-02` 再表示時は誤操作防止のため自動 OFF）。
   - **リスト表示**: 従来の横長カード縦リスト（ファイル名・ファイルサイズ・詳細ページ進捗バー、本体タップで `TR-04` 起動）を維持し、各巻行へ常設の「表紙設定」ボタンを配置する。
2. **木製本棚の照明テーマ連動 ＆ 表示切替状態の保持**:
   - `SCR-02` の木製棚板（`.shelf-tier` / `.shelf-plank`）へ所属館の照明テーマ（代表巻／先頭巻の `rootFolderId` に対応する有効 `driveSyncRoots.themePreset`、未解決時は `amber`）を CSS カスタムプロパティ（`--wing-accent` / `--wing-light`）経由で連動させる。
   - 「本棚／リスト」切替状態は `bookshelfUiStateStore` に **セッション内オンメモリ保持** とする（`SCR-03` からの `TR-07` 復帰や作品間移動時は維持、アプリ再起動時は既定「本棚」）。
3. **見開きカバー自動半裁（`coverCropMode: "auto"`）の判定ルール**:
   - `CoverResizeWorkerCore` で **`bitmap.width / bitmap.height >= 1.2`**（定数 `ENGINE_BUDGETS.COVER_AUTO_SPREAD_ASPECT_RATIO = 1.2`）を見開きと判定し、日本の右開きマンガのカバー展開（左=表1・中央=背表紙・右=表4）に合わせて **左半分（`left-half`）** を自動トリミングした上で長辺上限 `350px` WebP へ縮小する（`< 1.2` は全体維持）。個別巻では `自動 / 全体 / 左半分 / 右半分` を手動上書き可能とする。
4. **既存抽出済み（`ready`）蔵書の再抽出導線**:
   - `SCR-02` の表紙調整モード内バナーに **「この作品の表紙をすべて再抽出」** ボタン（`updatedAt` 非変更）を配置し、各巻モーダルからの即時再抽出とあわせて必要な作品単位で再抽出できる構成とする（`SCR-04` の全蔵書一括再抽出ボタンやアップデート時の勝手な自動リセットは行わない）。
5. **巻の表紙設定モーダル（`VolumeCoverSettingsModal`）の操作体験**:
   - クロップ 4 択（`自動 / 全体 / 左半分 / 右半分`）、表紙ページ番号（1 始まり表示：`1P〜5P` クイックボタン ＋ 数値ステッパー、`zipIndexCache` / `readingProgress` 既知時は総ページ数上限を表示）、および **「このシリーズの全巻に同じクロップ・ページ設定を適用」チェックボックス（既定 OFF）** を備える。
   - 保存後は即座にモーダルを閉じ、対象巻を `pending` 戻し＋進行中旧設定ジョブ中断＋`viewport-high` 優先再抽出で本棚上へインプレース反映する。
6. **代表表紙巻（`series.representativeVolumeId`）選択・解除連携**:
   - 巻の表紙設定モーダルに「この巻を作品の代表表紙に設定する」チェックボックスを同梱する（ON で当該巻固定、現在代表巻を OFF で `null`［自動＝先頭巻］へ戻し、`series.updatedAt` を更新）。
   - 保存後は `SCR-02` の `SeriesSummaryCard` および `SCR-01` 本棚へ即時反映する。通常本棚は美観優先でバッジ非表示とし、表紙調整モードおよびリスト表示時に代表表紙巻へ `代表` バッジを表示する。
7. **Android 実機検証タイミング**:
   - **区分 A（親 Issue `#224` 完了前 / `HO-26`）** とし、Step 4 最終 IT PR の Gate 1〜6 通過後に `build-android.yml`（`debug`）→ Google Drive `app-debug.apk` 配置の上で実機確認を行う。

### 1.2 対象外スコープ

- `SCR-04`（設定画面）の全蔵書表紙一括再抽出ボタンおよびアップデート時の既存表紙自動全件リセット
- リーダー本体（`SCR-03`）のオートクロップ・作品別シェーダー/綴じ方向プリセット・拡大操作・しおり等（→ `v0.6`）
- Google Drive `appDataFolder` による設定の端末間同期（→ `v1.0`、ただし `volumes.updatedAt` / `series.updatedAt` は LWW 整合ルールに従い適切に更新）

---

## 2. 新規作成・変更対象の App 全体正本一覧

|   種別   | 正本ファイル                                                                       | 変更概要                                                                                                                                                                                                                                                  |
| :------: | :--------------------------------------------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **新規** | [issue-224-scr02-shelf-and-cover-crop.md](issue-224-scr02-shelf-and-cover-crop.md) | 本差分仕様（Step 1 合意事項・差分設計・テスト計画・Sub-issue 分割・`HO-26` 区分 A 実機検証計画）                                                                                                                                                          |
| **更新** | [cover-extraction.md](../../engine/cover-extraction.md)                            | `COVER_AUTO_SPREAD_ASPECT_RATIO = 1.2`・`resolveCoverCropRect`・`CoverResizeWorkerCore` の 4 モード半裁クロップ＆9 引数 `drawImage`、`CoverExtractionScheduler` の `reextractSeriesCovers`/`notifyVolumesPending`、整合ガード拡張、`AC-COV-09`〜`10` 新設 |
| **更新** | [db-schema.md](../../db-schema.md)                                                 | `VolumesRepository` の `updateCoverSettings` / `resetSeriesCoversToPending` / `saveCoverReady`・`saveCoverError` の `expectedCoverCropMode`・`expectedCoverPageIndex` 整合ガード、`SeriesRepository` の `setRepresentativeVolumeId` 契約追記              |
| **更新** | [series-detail.md](../../features/series-detail.md)                                | §1.1〜1.3 見出し・戻る条件・`scanKey` 再走査、§1.8 `SeriesVolumeListSection` 木製本棚コレクション化＆館テーマ連動＆表示切替＆表紙調整モード、§1.9 `VolumeCoverSettingsModal` 新設、§2 優先度 1/2 制御拡張、§3 責務・親子分離更新、`AC-SD-15`〜`19` 新設   |
| **更新** | [screen-transitions.md](../../screen-transitions.md)                               | §2 `SCR-02` 説明最新化、§4 優先度 1（表紙/代表表紙保存中）・優先度 2（`VolumeCoverSettingsModal`）追記、§5 `SCN-05`・`SCN-06` 検証範囲更新                                                                                                                |
| **更新** | [requirements.md](../../requirements.md)                                           | §4 機能カタログ・§5 `v0.5` ロードマップの `#224` 記述を「木製本棚化・本棚/リスト切替・表紙調整モード・見開き半裁クロップ・表紙ページ変更・代表表紙選択」へ最新化                                                                                          |
| **更新** | [bug-and-handover-log.md](../../../quality/bug-and-handover-log.md)                | `HO-26`（区分 A：`親 Issue #224 完了前`）を新規登録し、実機検証 3 観点を明記                                                                                                                                                                              |

---

## 3. 追加・変更する仕様の差分詳細

### 3.1 Engine / Storage 層：見開きカバー半裁クロップ ＆ 表紙設定・代表表紙永続化（MK-1）

1. **基準定数追加（`src/engine/constants.ts`）**:
   - `ENGINE_BUDGETS` へ `COVER_AUTO_SPREAD_ASPECT_RATIO: 1.2` を追加する。
2. **純粋クロップ矩形計算 ＆ Worker 縮小描画（`src/engine/cover/types.ts`, `src/engine/cover/CoverResizeWorkerCore.ts`）**:
   - `EncodeCoverWebpOptions` へ `readonly cropMode?: CoverCropMode`（省略時は `"auto"`）を追加する。
   - 純粋関数 `resolveCoverCropRect(sourceWidth: number, sourceHeight: number, cropMode: CoverCropMode = "auto"): { readonly sx: number; readonly sy: number; readonly sw: number; readonly sh: number }` を `CoverResizeWorkerCore.ts` に実装・エクスポートする：
     - `effectiveMode = cropMode === "auto" ? (sourceWidth / sourceHeight >= ENGINE_BUDGETS.COVER_AUTO_SPREAD_ASPECT_RATIO ? "left-half" : "full") : cropMode`
     - `effectiveMode === "full" || sourceWidth <= 1`: `{ sx: 0, sy: 0, sw: sourceWidth, sh: sourceHeight }`
     - `effectiveMode === "left-half"`: `sw = Math.floor(sourceWidth / 2)` → `{ sx: 0, sy: 0, sw, sh: sourceHeight }`
     - `effectiveMode === "right-half"`: `sx = Math.floor(sourceWidth / 2)`, `sw = sourceWidth - sx` → `{ sx, sy: 0, sw, sh: sourceHeight }`
   - 縮小寸法算出はクロップ後寸法 `(rect.sw, rect.sh)` に対して行う：
     - `longEdge = Math.max(rect.sw, rect.sh)`、`scale = longEdge > maxLongEdge ? maxLongEdge / longEdge : 1`
     - `targetWidth = Math.max(1, Math.round(rect.sw * scale))`、`targetHeight = Math.max(1, Math.round(rect.sh * scale))`
   - `CoverCanvas2DContextLike.drawImage` を 9 引数（`drawImage(image, sx, sy, sw, sh, dx, dy, dw, dh)`）に統一し、`ctx.drawImage(bitmap, rect.sx, rect.sy, rect.sw, rect.sh, 0, 0, targetWidth, targetHeight)` でクロップ＋縮小を単一パス描画する（`finally` での `bitmap.close()` 即時解放は厳格維持）。
3. **`VolumesRepository` 契約拡張（`src/storage/repositories/volumesRepository.ts`）**:
   - **`saveCoverReady` / `saveCoverError` 整合ガード強化（非同期競合 `A` 防止）**:
     - `SaveCoverReadyInput` / `SaveCoverErrorInput` にオプショナル `readonly expectedCoverCropMode?: CoverCropMode` および `readonly expectedCoverPageIndex?: number` を追加する。
     - `updateCoverWithGuard` でこれらが指定されている場合、`existing.coverCropMode !== expectedCoverCropMode || existing.coverPageIndex !== expectedCoverPageIndex` のレコードは旧設定に対する古い結果とみなし、上書きせず `null` を返す。
   - **`updateCoverSettings(input: UpdateVolumeCoverSettingsInput): Promise<readonly VolumeRecord[]>`**:
     - `input`: `{ readonly volumeId: string; readonly coverCropMode: CoverCropMode; readonly coverPageIndex: number; readonly applyToSeries?: boolean; readonly enabledRootIds?: ReadonlySet<string> }`
     - 入力検証：`coverCropMode` が 4 種以外、または `!Number.isSafeInteger(coverPageIndex) || coverPageIndex < 0` の場合は例外送出。
     - 単一 `rw` トランザクション内で基準巻 `volumeId` を取得・検証（未存在・破損・`isTrashed !== 0` は `[]` を返す）。
     - `applyToSeries === true` の場合は同一 `seriesId` かつ `isTrashed === 0`（`enabledRootIds` 指定時は `enabledRootIds.has(rootFolderId)` も必須）の全有効巻を対象とし、`false`/未指定時は基準巻単独とする。
     - 各対象巻を `{ ...record, coverCropMode, coverPageIndex, coverBlob: null, coverStatus: "pending", coverUpdatedAt: null, updatedAt: settingsChanged ? now : record.updatedAt }`（`settingsChanged = record.coverCropMode !== coverCropMode || record.coverPageIndex !== coverPageIndex`）へ更新し、表示順ソート済み配列を返す（LWW 原則に従い設定値変更があった巻のみ `updatedAt` を更新する）。
   - **`resetSeriesCoversToPending(input: ResetSeriesCoversToPendingInput): Promise<readonly VolumeRecord[]>`**:
     - `input`: `{ readonly seriesId: string; readonly enabledRootIds: ReadonlySet<string> }`
     - 単一 `rw` トランザクション内で `seriesId` 一致・`isTrashed === 0`・`enabledRootIds.has(rootFolderId)` の全有効巻を `{ ...record, coverBlob: null, coverStatus: "pending", coverUpdatedAt: null }` へ一括リセットし、表示順ソート済み配列を返す（**`updatedAt` は一切変更しない**）。
4. **`SeriesRepository` 契約拡張（`src/storage/repositories/seriesRepository.ts`）**:
   - **`setRepresentativeVolumeId(seriesId: string, representativeVolumeId: string | null): Promise<SeriesRecord | null>`**:
     - 対象 `series` が未存在・破損・論理削除済み（`deletedAt !== null`）の場合は `null` を返す。
     - `representativeVolumeId` が非 `null` の場合は前後トリムし、空文字なら `null` へ正規化する。
     - `existing.representativeVolumeId === normalized` の場合は `updatedAt` を変更せずそのまま返し、変化がある場合のみ `{ ...existing, representativeVolumeId: normalized, updatedAt: now }` で保存して更新後レコードを返す。
5. **`CoverExtractionScheduler` 契約拡張（`src/engine/cover/types.ts`, `src/engine/cover/CoverExtractionSchedulerCore.ts`）**:
   - `extractAndEncode` で `workerClient.api.encodeCoverWebp(compressedSlice, targetEntry.compressionMethod, { expectedUncompressedSize: targetEntry.uncompressedSize, cropMode: volume.coverCropMode })` を渡し、`saveCoverReady` / `saveCoverError` 呼び出し時に `expectedCoverCropMode: latest.coverCropMode`・`expectedCoverPageIndex: latest.coverPageIndex` を渡す。
   - **`reextractSeriesCovers(seriesId: string): Promise<number>`** を追加：
     - 有効ルート集合を取得し、`volumesRepo.resetSeriesCoversToPending({ seriesId, enabledRootIds })` を実行する（Dexie 失敗時は `logger.error("cover", ...)` で `0` を返す）。
     - 対象巻集合に `this.activeVolumeId` が含まれる場合は `this.schedulerEpoch += 1`・`this.abortActiveOperation()`・`this.activeVolumeId = null` で旧ジョブを即時中断する。
     - リセットされた全巻について `rateLimitAttempts.delete(v.id)` と `emitVolumeUpdated({ volumeId: v.id, seriesId: v.seriesId, coverStatus: "pending", coverBlob: null, coverUpdatedAt: null })` を即時配信し、`await this.syncQueue()` を実行して件数を返す。
   - **`notifyVolumesPending(volumes: readonly VolumeRecord[]): Promise<void>`** を追加：
     - `SCR-02` が `volumesRepo.updateCoverSettings` を完了した直後に呼び出す。
     - `volumes` に `this.activeVolumeId` が含まれる場合は `this.schedulerEpoch += 1`・`this.abortActiveOperation()`・`this.activeVolumeId = null` で旧設定ジョブを即時中断する。
     - 全巻について `rateLimitAttempts.delete(v.id)` と `emitVolumeUpdated({ ..., coverStatus: "pending", coverBlob: null, coverUpdatedAt: null })` を即時配信し、`await this.syncQueue()` を実行する。
   - `NoopCoverExtractionScheduler` にも両メソッド（no-op）を実装する。

### 3.2 UI 子コンポーネント ＆ ストア層（MK-2）

1. **`bookshelfUiStateStore.ts`**:
   - `export type SeriesVolumeDisplayMode = "shelf" | "list";` を追加し、`seriesVolumeDisplayMode: SeriesVolumeDisplayMode`（初期値 `"shelf"`）および `setSeriesVolumeDisplayMode(mode: SeriesVolumeDisplayMode)` を追加する（`resetBookshelfUiState()` で `"shelf"` に戻す）。
2. **`SeriesVolumeListSection.tsx`（木製本棚コレクション表示 ＆ リスト切替 ＆ 表紙調整モード）**:
   - Props 拡張（既存 Props 互換を維持しつつ追加）：
     - `readonly displayMode?: SeriesVolumeDisplayMode`（既定 `"shelf"`）
     - `readonly isCoverEditMode?: boolean`（既定 `false`）
     - `readonly representativeVolumeId?: string | null`（現在解決済みの代表表紙巻 ID。`representativeVolume.id` を渡す）
     - `readonly wingThemePreset?: WingThemePreset`（既定 `"amber"`）
     - `readonly isSavingCoverSettings?: boolean`（既定 `false`）
     - `readonly shelfWidthPx?: number`（Storybook / UT 決定論注入用。未指定時は `ResizeObserver` の `entry.contentRect.width` ＋ 初回 `useLayoutEffect` の `element.clientWidth`［border 除外］で実測し、未定義/0 時は既存の `getFallbackShelfViewportSize(isTabletOrWider).widthPx`［`560` / `310`］へフォールバック）
     - `readonly isCompactLandscape?: boolean`（テスト決定論注入用。未指定時は `matchMedia(COMPACT_LANDSCAPE_MEDIA_QUERY)` 監視）
     - `readonly onChangeDisplayMode?: (mode: SeriesVolumeDisplayMode) => void`
     - `readonly onToggleCoverEditMode?: () => void`
     - `readonly onOpenVolumeCoverSettings?: (volumeId: string, triggerElement?: HTMLElement | null) => void`
     - `readonly onReextractAllCovers?: () => void`
   - **セクションヘッダー**：
     - 左側：見出し `収録巻（${volumes.length} 巻）`
     - 右側：表示切替トグル（`series-volume-mode-shelf`「本棚」 / `series-volume-mode-list`「リスト」、`aria-pressed` 付き）＋ 本棚モード時のみ **「表紙を調整」トグルボタン**（`data-testid="series-cover-edit-mode-button"`, `aria-pressed={isCoverEditMode}`, `disabled={isSavingCoverSettings}`）。
   - **表紙調整モードバナー（`displayMode === "shelf" && isCoverEditMode` 時のみ）**：
     - `data-testid="series-cover-edit-banner"` 内に案内テキストと **「この作品の表紙をすべて再抽出」ボタン**（`data-testid="series-reextract-all-covers-button"`, `disabled={!canRetryCovers || isSavingCoverSettings}`）を配置する。
   - **木製本棚モード（`displayMode === "shelf"`：既定）**：
     - 棚コンテナ（`data-testid="series-volume-shelf"`, `data-wing-theme={wingThemePreset}`、CSS 変数 `--wing-accent` / `--wing-light` を `getWingThemePresetMeta(wingThemePreset)` から注入、外枠 `rounded-2xl border border-slate-800/90 bg-[#111622] overflow-hidden`）内に、`resolveBookShelfColumns(widthPx, resolvedIsCompactLandscape)` 列ごとの棚段（`data-testid="series-shelf-tier"`, `className="shelf-tier"`）＋ `.shelf-plank` ＋ 最下段 `— 棚の最下段 —`（`data-testid="series-shelf-bottom-marker"`）を描画する。
     - 各巻タイル（`data-testid="series-volume-item"`, `data-volume-id={item.volume.id}`, `data-cover-volume-id={pending ? id : undefined}`）：
       - `<button type="button">` に `className="book-cover-frame group block aspect-[5/7] w-full touch-manipulation ..."` を適用。
       - 通常時（`!isCoverEditMode`）：`data-testid="open-volume-reader-button"`、`onClick={() => onSelectVolume(item.volume.id)}`。`<CoverThumbnail variant="shelf-tile" />`・左上 `合本`（`volume-omnibus-badge`、`isOmnibus` 時）・右上 `済`（`volume-completed-badge`、`completed` 時）・下端暗グラデ帯に巻ラベル（`volume-label`）・最下端極細進捗バー（`completed` 100% 緑 / `reading` % 琥珀、`volume-progress-bar`）。
       - 表紙調整モード時（`isCoverEditMode`）：`data-testid="edit-volume-cover-button"`、`onClick={(e) => onOpenVolumeCoverSettings?.(item.volume.id, e.currentTarget)}`、`disabled={isSavingCoverSettings}`。タイルに琥珀リングハイライトを付与し、代表表紙巻に `代表` バッジ（`data-testid="volume-representative-badge"`）、カスタム設定（`coverCropMode !== "auto" || coverPageIndex > 0`）を持つ巻に設定要約バッジ（`data-testid="volume-cover-custom-badge"`、例: `2P` / `左半` / `右半` / `全体`）を表示する。
   - **リストモード（`displayMode === "list"`）**：
     - 従来の横長カード縦リストを維持しつつ、`<li>` 内でメインのリーダー起動ボタン（`data-testid="open-volume-reader-button"`）と独立した右端の **「表紙設定」ボタン**（`data-testid="open-volume-cover-settings-button"`, `disabled={isSavingCoverSettings}`, `onClick={(e) => onOpenVolumeCoverSettings?.(item.volume.id, e.currentTarget)}`）を兄弟要素で並置する（`<button>` 入れ子禁止）。代表表紙巻には `代表` バッジ（`data-testid="volume-representative-badge"`）を表示する。
3. **`VolumeCoverSettingsModal.tsx`（新設 Pure Presentational モーダル）**:
   - ファイルパス：`src/features/series-detail/VolumeCoverSettingsModal.tsx`（1 対 1 で `VolumeCoverSettingsModal.stories.tsx`・`VolumeCoverSettingsModal.test.tsx` を作成。MK-2 実装時に `docs/specs/features/series-detail.md` の `related_tests` へ追加する）。
   - `isOpen === false || volumeItem === null` 時は `null`（閉鎖 Story のみ `tags: ["skip-vrt"]`）。
   - `isOpen === true` 時は `role="dialog"`, `aria-modal="true"`, `aria-label="表紙設定"`, `data-testid="volume-cover-settings-modal"`, `useModalFocusTrap({ isOpen, containerRef, fallbackFocusRef })` を適用し、非保存時は `Escape`・バックドロップクリックで `onClose()` を呼び出す（`isSaving === true` の間は抑止）。
   - フォーム項目：
     - ヘッダー：巻の現在表紙サムネイル（`CoverThumbnail`）、巻ラベル、ファイル名（`rawFileName`）、ファイルサイズ（`fileSizeLabel`）。
     - **クロップ方式**（4 択ボタングループ、`aria-pressed` 付き）：`cover-crop-mode-auto`（自動：見開き左半分） / `cover-crop-mode-full`（全体） / `cover-crop-mode-left-half`（左半分） / `cover-crop-mode-right-half`（右半分）。
     - **表紙ページ番号**（1 始まり表示 `pageNumber = coverPageIndex + 1`）：`1P`〜`5P` クイックボタン（`cover-page-preset-1`〜`5`、`knownTotalPages !== null && n > knownTotalPages` は `disabled`）＋ 数値ステッパー（`cover-page-decrement` / `cover-page-input` / `cover-page-increment`）＋ 既知時 `全 ${knownTotalPages} ページ` 表示。
     - **シリーズ全巻一括適用チェックボックス**（`volumeCount > 1` 時表示、`data-testid="cover-apply-to-series-checkbox"`、初期値 `false`）。
     - **作品の代表表紙設定チェックボックス**（`data-testid="cover-set-representative-checkbox"`、初期値 `isExplicitRepresentative`［`series.representativeVolumeId === volume.id`］）。
     - バリデーションエラー／保存失敗エラー：`role="alert"`, `data-testid="volume-cover-settings-error"`。
     - ボタン：「キャンセル」（`volume-cover-settings-cancel-button`）・「保存して反映」（`volume-cover-settings-save-button`、保存中 `disabled`＆「保存中...」）。

### 3.3 `SeriesDetailPage` 結合 ＆ 状態制御（MK-3）

1. **所属館の照明テーマ解決**:
   - マウント時の `driveSyncRootsRepo.listActive()` 結果から、代表巻（または先頭巻）の `rootFolderId` に一致する有効ルートの `themePreset` を `wingThemePreset`（未解決時は `"amber"`）として保持し、`SeriesVolumeListSection` へ渡す。
2. **表示モード・表紙調整モード・モーダル状態 ＆ `scanKey` 表紙監視再走査**:
   - `seriesVolumeDisplayMode` / `setSeriesVolumeDisplayMode` を `useBookshelfUiStateStore` から購読する。
   - `useViewportVolumeObserver` 呼び出しへ **`scanKey: `${seriesId}:${seriesVolumeDisplayMode}``** を渡し、本棚↔リスト切替や作品切替で `pendingVolumeIds` が同一のまま DOM 構造が差し替わる場合も `data-cover-volume-id` 要素を確実に再走査して `viewport-high` 優先抽出を維持する。
   - `isCoverEditMode` は `SeriesDetailPage` ローカル state（初期値 `false`、`seriesId` 変化時に `false` へ自動リセット）。
   - `editingCoverVolumeId`（`string | null`）、`editingCoverKnownTotalPages`（`number | null`）、`isSavingCoverSettings`（`boolean`）、`coverSettingsError`（`string | null`）およびフォーカス復帰用 `coverTriggerRef`（`useRef<HTMLElement | null>(null)`）を保持する。
   - モーダル起動時（`handleOpenVolumeCoverSettings(volumeId, triggerElement)`）：`coverTriggerRef.current = triggerElement ?? null` を記録し、当該巻の `item.progress?.totalPageCount ?? null` を初期値としつつ、`zipIndexCacheRepo.get("gdrive:" + driveFileId + ":" + (md5Checksum ?? fileSize))` からキャッシュ済み `entries.length` が得られれば `editingCoverKnownTotalPages` へ反映する（通信ゼロ・アンマウント／他巻切替時の世代ガード付き）。
   - 優先度 1 / 2 統合：
     - `isAnyModalOpen` に `isCoverSettingsModalOpen` を含める（背面メインコンテンツ `inert` 化＋`onRegisterModalBack` 優先度 2 閉鎖）。
     - `isBackBlocked` に `isSavingCoverSettings` を含める（保存中は戻る・モーダル閉鎖・ブラウザ `popstate` を抑止）。
3. **保存処理（`handleSaveVolumeCoverSettings`）の原子的進行とエラー耐性**:
   - ① クロップ・ページ設定の更新が必要か判定：`needsCoverReextract = input.applyToSeries || input.coverCropMode !== targetVolume.coverCropMode || input.coverPageIndex !== targetVolume.coverPageIndex || targetVolume.coverStatus !== "ready"`。
   - ② 代表表紙の変更が必要か判定：現在 `series.representativeVolumeId === targetVolume.id`（`wasExplicitRep`）に対し、`input.setAsRepresentative && !wasExplicitRep` なら `nextRepId = targetVolume.id`、`!input.setAsRepresentative && wasExplicitRep` なら `nextRepId = null`、それ以外は変更なし。
   - ③ `needsCoverReextract === true` の場合：`volumesRepo.updateCoverSettings({ volumeId, coverCropMode, coverPageIndex, applyToSeries, enabledRootIds })` を実行し、戻り値 `updatedVolumes` でローカル `viewModel.volumes`（および該当時の `representativeVolume`）の `coverCropMode`/`coverPageIndex`/`coverStatus: "pending"`/`coverBlob: null`/`coverUpdatedAt: null` を即時インプレース更新し、`void coverExtractionScheduler.notifyVolumesPending(updatedVolumes)` を呼び出す。
   - ④ 代表表紙変更がある場合：`seriesRepo.setRepresentativeVolumeId(seriesId, nextRepId)` を実行し、戻り値 `updatedSeries` から `resolveRepresentativeVolumeNonEmpty(updatedSeries, nextVolumeRecords)` で `viewModel.series` および `viewModel.representativeVolume` を即時インプレース更新する。
   - ⑤ 成功時にモーダルを閉じ、DB 例外時は `diagnosticLogger.warn("series-detail", ...)` 記録の上 `coverSettingsError`（`role="alert"`）を表示して再試行可能とする。
4. **作品単位一括再抽出（`handleReextractAllCovers`）**:
   - 表紙調整モードバナーの「この作品の表紙をすべて再抽出」押下時、`void coverExtractionScheduler.reextractSeriesCovers(seriesId)` を実行する（`subscribeVolumeUpdated` 経由で全巻が即座に `"pending"` へ切り替わり、`useViewportVolumeObserver` で可視巻から `viewport-high` 優先再抽出される）。
5. **Storybook / VRT 決定論性**:
   - `SeriesDetailPageInitialSnapshot`（`ready`）へオプショナルな `wingThemePreset?: WingThemePreset`、`volumeDisplayMode?: SeriesVolumeDisplayMode`、`isCoverEditMode?: boolean`、`coverSettingsModalState?: SeriesDetailCoverSettingsModalSnapshot` を追加し、768px / 375px VRT を 100% 決定論的に検証する。

---

## 4. テスト計画（4層 TDD・100% カバレッジ・VRT・IT）

| レイヤー / 区分                         | 対象モジュール・検証観点                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| :-------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Layer 2 Engine UT (MK-1)**            | `constants.test.ts`（`COVER_AUTO_SPREAD_ASPECT_RATIO === 1.2`）、`CoverResizeWorkerCore.test.ts`（`resolveCoverCropRect` の 4 モード・`1.19`/`1.20` 境界・奇数幅/`1px` ガード、9 引数 `drawImage` 座標＆縮小寸法、`bitmap.close()` 100% 解放）、`CoverExtractionSchedulerCore.test.ts`（`cropMode` 伝達、`expectedCoverCropMode`/`expectedCoverPageIndex` ガード、`reextractSeriesCovers`・`notifyVolumesPending` の進行中ジョブ `abort` と `"pending"` 配信）                                                                                                            |
| **Layer 3 Storage UT (MK-1)**           | `volumesRepository.test.ts`（`updateCoverSettings` 単巻/シリーズ一括・バリデーション・設定変更時のみ `updatedAt` 更新・未変更時 `updatedAt` 維持、`resetSeriesCoversToPending` `updatedAt` 非変更、`saveCoverReady`/`saveCoverError` の旧設定破棄ガード）、`seriesRepository.test.ts`（`setRepresentativeVolumeId` 設定・`null` 解除・同値時 `updatedAt` 非変更・論理削除時 `null`）                                                                                                                                                                                      |
| **Layer 4 UI & Store UT (MK-2 / MK-3)** | `bookshelfUiStateStore.test.ts`（`seriesVolumeDisplayMode` 既定 `"shelf"`・切替・リセット）、`SeriesVolumeListSection.test.tsx`（本棚 3/4/5 列・館テーマ・通常タップ即リーダー・表紙調整モード切替・代表/カスタムバッジ・一括再抽出ボタン・リスト切替＆常設設定ボタン）、`VolumeCoverSettingsModal.test.tsx`（4 択クロップ・1P〜5P クイック・総頁超過無効化・ステッパー＆バリデーション・全巻一括・代表表紙・FocusTrap/Escape/保存中抑止）、`SeriesDetailPage.test.tsx`（子コンポーネント完全分離・館テーマ解決・`zipIndexCache` 総頁解決・保存・優先度 1/2・エラー耐性） |
| **Storybook VRT (2 パターン維持)**      | `768×1024` / `375×667` の 2 パターン規則を維持。`SeriesVolumeListSection`（本棚通常・本棚表紙調整モード・リスト表示・エラーバナー）・`VolumeCoverSettingsModal`（新規）・`SeriesDetailPage`（本棚表示・モーダル表示）のスナップショット更新＆孤児 0 件 100% PASS                                                                                                                                                                                                                                                                                                          |
| **Playwright IT (`SCN-05` / `SCN-06`)** | `SCN-05`: `SCR-02` 木製本棚初期表示・館照明連動・巻タイルタップ即リーダー起動（`TR-04`）＆`TR-07` スクロール復元・本棚↔リスト切替の `TR-07` 維持・代表表紙設定/解除の `SCR-02`/`SCR-01` 反映・モーダル優先度 1/2 制御。<br>`SCN-06`: 見開き横長（左=赤/右=青）合成 ZIP の `auto` 自動左半分クロップ（実生成 WebP ピクセル検証）・手動 `full`/`right-half` 切替・`2P`/`3P` 変更・シリーズ全巻一括適用・作品単位「すべて再抽出」＋全 12 シナリオ回帰 PASS                                                                                                                   |

---

## 5. 申し送り事項（`HO-26`）・Android 実機検証計画・Sub-issue 分割

### 5.1 Android 実機検証の実施判断（区分 A：親 Issue `#224` 完了前に実施 / `HO-26`）

- [workflow.md §2.2](../../../guidelines/workflow.md#22-android-実機検証の実施判断基準と試験項目表フォーマット) の基準（実機確認観点 3 項目以上、かつ実機フィードバック由来の木製本棚 UI 刷新および実 Google Drive 自炊見開きカバー画像に対する半裁・ページ変更の目視確認が必要）に基づき、**区分 A（親 Issue `#224` 完了前 / `HO-26`）** とする。
- Step 4 最終 IT PR（`Closes #224`）が Gate 1〜6 を通過した直後に `build-android.yml`（`debug`）を起動・展開して Google Drive `app-debug.apk`（`app-release.apk` とは分離）へ自動配置し、以下 3 観点を実機確認する：
  1. **`SCR-02` 木製本棚コレクション表示・館照明・タップ即リーダー起動・表示切替**: 縦 3 列／横向き 4〜5 列の木製棚板表示と所属館照明テーマ連動、タイルタップによる即リーダー起動（`TR-04`）と復帰時スクロール復元（`TR-07`）、本棚／リスト切替のセッション維持を確認する。
  2. **実自炊見開きカバーの自動半裁・手動クロップ・ページ番号変更・再抽出**: 実 Google Drive の見開きカバー蔵書に対して「表紙を調整」→「この作品の表紙をすべて再抽出」で左半分自動クロップが効くこと、個別巻での `全体`/`左半分`/`右半分`・`2P`/`3P` 指定およびシリーズ全巻一括適用が即座に本棚へ反映されることを確認する。
  3. **代表表紙巻の選択・解除とモーダル／ハードウェア戻る操作**: 任意巻を代表表紙に設定・解除して `SCR-02` サマリおよび `SCR-01` 本棚へ即時反映されること、および表紙設定モーダル表示中の Android ハードウェア戻るボタン（非保存時は優先度 2 閉鎖・保存中は優先度 1 抑止）を確認する。

### 5.2 実装 Sub-issue 分割計画（Step 2 マージ後に起票）

1. **MK-1**: Engine ＆ Storage 層（`ENGINE_BUDGETS.COVER_AUTO_SPREAD_ASPECT_RATIO = 1.2`、`resolveCoverCropRect` ＆ `CoverResizeWorkerCore` 4 モード半裁クロップ、`VolumesRepository` の `updateCoverSettings` / `resetSeriesCoversToPending` / 旧設定破棄ガード、`SeriesRepository.setRepresentativeVolumeId`、`CoverExtractionSchedulerCore` の `cropMode` 伝達・`reextractSeriesCovers`・`notifyVolumesPending`：TDD・C0/C1 100%）
2. **MK-2**: UI 子コンポーネント ＆ ストア層（`bookshelfUiStateStore` の `seriesVolumeDisplayMode`、`SeriesVolumeListSection` の木製本棚コレクション表示・館照明連動・本棚/リスト切替・表紙調整モード・一括再抽出バナー・リスト常設設定ボタン、`VolumeCoverSettingsModal` 新設：TDD・1 対 1 Story/UT・親子分離・C0/C1 100%・2 パターン VRT 更新）
3. **MK-3**: `SeriesDetailPage` 結合（所属館テーマ解決・表示モード/表紙調整モード連携・`VolumeCoverSettingsModal` 結合・`zipIndexCache` 総ページ解決・保存＆再抽出＆代表表紙インプレース更新・優先度 1/2 制御・`SeriesDetailPage` Story/UT/VRT 更新・既存 IT 最小同期による CI Green 維持）
4. **Step 4 IT**: Playwright `SCN-05`・`SCN-06` 拡張・全 12 シナリオ回帰 PASS・`HO-26` Android 実機検証（区分 A）・差分仕様 `docs/specs/changes/archive/` 移動（`Closes #224`）
