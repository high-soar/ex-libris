---
type: spec-engine
title: "生 WebGL2 レンダラー＆L1キャッシュ仕様書"
description: "WebGLRendererCore のハードウェア Mipmap 2スロット見開き描画、UVサブ矩形による半裁・オートクロップ、カメラズーム（1.0x〜4.0x）・コンテンツ境界パン・フィルムストリップ並列スライド描画、1パス画質補正シェーダー（画面微分5タップUSM＋白黒レベル＋標準ガンマ）、MAX_TEXTURE_SIZE タイル分割・安全リサイズガード、DPR 追従、webglcontextlost 復帰、および L1PageCache の ImageBitmap.close() 厳格解放規約の正本"
status: "Approved"
updated: "2026-12-09"
tags:
  [
    engine,
    webgl2,
    mipmap,
    shader,
    unsharp-mask,
    gamma,
    l1-cache,
    imagebitmap,
    vram,
    spread,
    split-spread,
    auto-crop,
    max-texture-size,
  ]
related_specs:
  - docs/index.md
  - docs/specs/requirements.md
  - docs/specs/architecture.md
  - docs/specs/screen-transitions.md
  - docs/specs/engine/zip-streaming.md
  - docs/specs/features/reader.md
  - docs/guidelines/testing.md
related_tests:
  - src/webgl/l1PageCache.test.ts
  - src/webgl/shaderParams.test.ts
  - src/webgl/shaders.test.ts
  - src/webgl/cameraTransform.test.ts
  - src/webgl/WebGLRendererCore.test.ts
  - src/webgl/ReaderCanvas.test.tsx
  - test/vrt/vrt.spec.ts
  - test/it/smoke.spec.ts
  - test/it/local-reader.spec.ts
  - test/it/reader-layout-autocrop-preset.spec.ts
  - test/it/reader-slide-zoom.spec.ts
---

# 生 WebGL2 レンダラー＆L1 キャッシュ仕様書

本ドキュメントは、ExLibris の **Layer 4（Viewer Engine）** における `L1PageCache`（UI/GPU 側 `ImageBitmap` 窓管理）および `WebGLRendererCore` / `<ReaderCanvas>`（生 WebGL2 ハードウェア Mipmap 単ページ／2スロット見開き描画・UV サブ矩形［半裁・オートクロップ］・1パス画質補正シェーダー・`MAX_TEXTURE_SIZE` ガード）の正本（Single Source of Truth）です。

---

## 1. モジュール構成とテスト分離方針

WebGL2 コンテキスト API と `ImageBitmap` ライフサイクルを React DOM から分離し、Vitest 上でモック `WebGL2RenderingContext` と `FakeImageBitmap`（`close()` スパイ）を用いて C0/C1/Functions/Lines 100% で検証します。

| モジュールパス                   | 責務                                                                                                                                                                                                                                                                                                                            |
| :------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `src/webgl/types.ts`             | `ReadingDirection`, `SpreadMode`, `EffectiveSpreadMode`, `SpreadPageOffset`, `CropHalfSide`, `NormalizedUvRect`, `ReaderSettings`, `ViewportSlotLayout`, `RenderSlotFrame`, `ShaderCorrectionParams`, `ReaderCameraTransform`, `NormalizedContentBounds`, `ReaderRenderScene` 等の純粋共有型定義                                |
| `src/webgl/shaderParams.ts`      | `DEFAULT_SHADER_CORRECTION_PARAMS`, `SHADER_PARAM_RANGES`, `normalizeShaderCorrectionParams`, `isDefaultShaderParams`, `formatShaderParamsAttribute` 実行時純関数                                                                                                                                                               |
| `src/webgl/cameraTransform.ts`   | `MIN_ZOOM = 1.0`, `MAX_ZOOM = 4.0`, `DOUBLE_TAP_ZOOM = 2.0`, `PINCH_SNAP_TO_ONE_THRESHOLD = 1.05`, `FILMSTRIP_GUTTER_RATIO = 0.02`, `FILMSTRIP_GUTTER_MAX_PX = 24`, `DEFAULT_CAMERA_TRANSFORM`、および正規化・比較・ガター/ストライド算出・コンテンツ境界パンクランプ・焦点ズーム・NDC 変換・可視判定・倍率ラベル整形の純関数群 |
| `src/webgl/l1PageCache.ts`       | `L1_MAX_PAGES = 5` 上限の L1 `ImageBitmap` ＋ ページ状態（`ready` / `error`）管理、`getSnapshot()` 参照、および即時 `close()`                                                                                                                                                                                                   |
| `src/webgl/shaders.ts`           | 生 WebGL2 頂点シェーダー（`u_scale` + `u_offset`・`u_uvScale` + `u_uvOffset`）・1パス画質補正フラグメントシェーダー（UV サブ矩形クランプ付き画面微分 5タップ USM ＋ 白黒レベル ＋ 標準ガンマ）GLSL ソース定数                                                                                                                   |
| `src/webgl/WebGLRendererCore.ts` | WebGL2 パイプライン本体（`MAX_TEXTURE_SIZE` 分割/リサイズ・複数タイル交差描画、Mipmap 転送、UV サブ矩形解決・有効アスペクト比反映・`autoCrop` 即時切替、カメラ拡大パン＆フィルムストリップ並列描画、4補正 Uniform バインド、単頁/2スロット背表紙密着フィット描画、復帰解放）                                                    |
| `src/webgl/ReaderCanvas.tsx`     | `<canvas>` マウント、`ResizeObserver` DPR 追従、隣接スロット・`cameraTransform` 同期＆`ReaderCanvasHandle.setCameraTransform` 60fps 命令的再描画、`shaderParams`/`autoCrop` 状態常時同期、非同期テクスチャ準備再描画、`webglcontextlost`/`restored` 配線、DOM 属性                                                              |

---

## 2. `L1PageCache`（VRAM / `ImageBitmap` 厳格解放）仕様

### 2.1 保持上限と状態モデル

- 上限ページ数: `ENGINE_BUDGETS.L1_MAX_PAGES = 5`（単ページ時は現在頁 `N`＋近傍 `[N-1, N, N+1, N+2]`、見開き時は現在2頁＋次見開き＋前1頁 `[N-1, N, N+1, N+2, N+3]` を保護対象として保持）。
- エントリ状態（`architecture.md §2.3` の `DecodedPageFrame` ユニオンと 1 対 1 対応）:
  - `ready`: `{ status: "ready", pageIndex, epoch, bitmap, width, height }`
  - `error`: `{ status: "error", pageIndex, epoch, errorCode, message }`（特定ページ読込・デコード破損時。前後ページへのスキップを阻害しない）
- **生存中スナップショット取得（`getSnapshot()`）**:
  - `L1PageCache.getSnapshot(): Readonly<Record<number, DecodedPageFrame>>` を提供し、現在キャッシュ内で生存中のエントリ（最大 `L1_MAX_PAGES` 枚）を浅いコピーの辞書として返却する（LRU 順序は変更しない）。
  - 退避済み・`delete()` 済み・`clear()` 済みのフレーム（`bitmap.close()` 済み）は絶対に返却結果に含めない。

### 2.2 退避・解放ルール（`bitmap.close()` 不変条件）

1. **同一ページ上書き時**: 既存の `ready` エントリが存在する場合は、新しい `bitmap` に差し替える前に旧 `bitmap.close()` と WebGL テクスチャ解放コールバック（`onEvictTexture(pageIndex)`）を必ず実行する。
2. **古い `requestEpoch` 破棄時**: 現在の有効世代（`minActiveEpoch`、`setMinActiveEpoch()` で設定）未満の `DecodedPageFrame` が登録要求された場合は、キャッシュへ入れず（`status === "ready"` であれば即座に `frame.bitmap.close()` を実行して）無視する。
3. **上限超過（Eviction）時**: キャッシュ件数が `L1_MAX_PAGES`（5 枚）を超えた場合、現在保護対象ウィンドウ（`protectedPages`）外の最古 LRU エントリから退避し、対象エントリが `status === "ready"` の場合に `onEvictTexture(evictedPageIndex)` および `evicted.bitmap.close()` を実行する（`error` エントリは Map からの参照削除のみ）。
4. **全解放（`clear()` / 巻クローズ / アンマウント時）**: 保持中の全エントリに対して、対象エントリが `status === "ready"` の場合に `onEvictTexture` と `bitmap.close()` を実行し（`error` エントリは Map からの参照削除のみ）、参照を空にする。

---

## 3. `WebGLRendererCore`（生 WebGL2 Mipmap ＆ 見開き・カメラ変換・`MAX_TEXTURE_SIZE` パイプライン）仕様

### 3.1 Canvas 背景・ビューポート・DPR 追従

1. **背景色**: 純黒（`gl.clearColor(0.0, 0.0, 0.0, 1.0)`、OLED 端末ベゼルとのシームレス一体化）。
2. **DPR 解像度追従と CSS 基準寸法保持**:
   - CSS ピクセルサイズ `(cssWidth, cssHeight)` と `devicePixelRatio` から物理描画サイズ `Math.round(cssWidth * dpr)` × `Math.round(cssHeight * dpr)` を算出する。
   - GPU の `gl.getParameter(gl.MAX_VIEWPORT_DIMS)`（`[maxW, maxH]`）を参照し、超過する場合はアスペクト比を保ったまま安全上限内にクランプする。
   - クランプ後サイズに合わせて `canvas.width` / `canvas.height` と `gl.viewport(0, 0, width, height)` を更新するとともに、正の有限な `cssWidth` / `cssHeight` を保持し、カメラのパン移動量（`panX`, `panY`）およびフィルムストリップオフセット（`slideOffsetPx`）の NDC 変換を全 DPR（1x/2x/3x 等）で物理バッファ解像度に依存しない 1:1 の CSS ピクセル追従とする。

### 3.2 テクスチャ生成・ハードウェア Mipmap・`MAX_TEXTURE_SIZE` ガード

1. **`MAX_TEXTURE_SIZE` 取得と公開**:
   - `initPipeline()` および `reinitializeAfterContextLost()` 時に `gl.getParameter(gl.MAX_TEXTURE_SIZE)` を取得し、正の有限数値へ正規化して保持する（ドライバまたはモックが非数・未定義を返す場合のみ安全デフォルト `4096` を採用）。`getMaxTextureSize()` で現在の上限値を公開する。
2. **通常アップロード契約（`width <= maxTextureSize && height <= maxTextureSize`）**:
   - `gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1)` を設定し、`gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, bitmap)` で `ImageBitmap` を GPU へ同期転送する（1 タイル `{ xFrac: 0, yFrac: 0, wFrac: 1, hFrac: 1 }` として管理）。
   - 直後に `gl.generateMipmap(gl.TEXTURE_2D)` を呼び出し、以下を固定適用する：
     - `TEXTURE_MIN_FILTER = gl.LINEAR_MIPMAP_LINEAR`（トリリニアフィルタによる縮小モアレ抑制）
     - `TEXTURE_MAG_FILTER = gl.LINEAR`
     - `TEXTURE_WRAP_S = gl.CLAMP_TO_EDGE`
     - `TEXTURE_WRAP_T = gl.CLAMP_TO_EDGE`
3. **`MAX_TEXTURE_SIZE` 超過時の自動タイル分割／安全リサイズフォールバック（`AC-GL-07`）**:
   - `bitmap.width > maxTextureSize || bitmap.height > maxTextureSize` を検知し、まだ当該 `bitmap` のテクスチャが未準備・未着手かつ同一コンテキスト世代内で準備失敗記録（`failedOversizedBitmaps`）に未登録の場合：
     1. `diagnosticLogger.warn("webgl2", ...)` へ画像サイズ・上限値・フォールバック方式を 1 回記録する。
     2. `cols = Math.ceil(bitmap.width / maxTextureSize)`、`rows = Math.ceil(bitmap.height / maxTextureSize)` を算出し、合計タイル数 `cols * rows <= 16`（`MAX_SPLIT_TILES = 16`）の場合は各タイル矩形 `(sx, sy, sw, sh)` を `bitmapCropper`（デフォルト `createImageBitmap(bitmap, sx, sy, sw, sh)`）で非同期切り出しする。**各 `await` の前後** で `!disposed && contextGeneration === capturedGen && pendingBitmaps.get(pageIndex) === frame.bitmap && !(gl.isContextLost?.() ?? false)` を再検証し、中断時は保持中の一時 `ImageBitmap` を即 `close()` し、リサイズフォールバックや `diagnosticLogger.error` を行わず終了する。
     3. `cols * rows > 16` の極端な超高解像度画像または（未キャンセル状態での）`bitmapCropper` 失敗時は、分割途中で生成済みの途中 `WebGLTexture`／一時 `ImageBitmap` を即解放した上で、アスペクト比を維持して長辺 `<= maxTextureSize`（最小 `1`）に収めた縮小寸法を算出し、`bitmapResizer`（デフォルト `createImageBitmap(bitmap, { resizeWidth, resizeHeight, resizeQuality: "high" })`）へ自動フォールバックする（完了後にも同じキャンセル・コンテキストロスト再検証を実施）。
     4. 取得した一時 `ImageBitmap` 群は `gl.texImage2D` ＋ `gl.generateMipmap` 転送直後（およびキャンセル・コンテキストロスト・破棄・例外発生時の `finally`）に **必ず即時 `close()` を呼び出し**、リークを完全に防ぐ。
     5. 非同期準備が未キャンセル・有効世代で完了した場合のみ全タイル `WebGLTexture` を登録し、`onAsyncTextureReady(pageIndex)` コールバックを通知して再描画を発火する。未キャンセル状態で `bitmapResizer` も失敗した場合（またはアップロードに失敗した場合）は途中生成した `WebGLTexture` をすべて `gl.deleteTexture()` で破棄し、`failedOversizedBitmaps` へ登録して再レンダー時の無限リトライを抑止した上で `diagnosticLogger.error("webgl2", ...)` を 1 回記録して安全に中断する。
4. **複数タイル対応のテクスチャキャッシュ連携**:
   - ページ番号ごとに生成済み `WebGLTexture` 配列（`tiles`）をマップ管理し、`deletePageTexture(pageIndex)`・同一ページ別画像上書き・`clearAllTextures()` 時に **対象ページの全タイル `gl.deleteTexture(tile.texture)`、進行中非同期準備のキャンセル、および失敗ガード解除** を確実に実行する。

### 3.3 単ページ／2スロット見開き配置描画・UV サブ矩形・カメラ変換／フィルムストリップ（`renderScene` / `renderSlots`）

1. **UV サブ矩形解決（`resolveSlotUvRect(slot, cropMetrics, autoCrop)`）**:
   - **基準領域（`cropHalf`）**: `slot.cropHalf === "left"` は `[0, 0.5] × [0, 1]`、`slot.cropHalf === "right"` は `[0.5, 1] × [0, 1]`、それ以外（`"full"` または省略時）は `[0, 1] × [0, 1]` とする。
   - **`autoCrop === false` または `cropMetrics === undefined` 時**: 基準領域をそのまま返す（再デコード・テクスチャ再転送不要）。
   - **`autoCrop === true && cropMetrics !== undefined` 時**:
     - `cropHalf === "left"` かつ `cropMetrics.leftHalfOuter` あり：`uMin = leftHalfOuter.left * 0.5`, `uMax = 0.5 - leftHalfOuter.right * 0.5`, `vMin = leftHalfOuter.top`, `vMax = 1 - leftHalfOuter.bottom`。
     - `cropHalf === "right"` かつ `cropMetrics.rightHalfOuter` あり：`uMin = 0.5 + rightHalfOuter.left * 0.5`, `uMax = 1 - rightHalfOuter.right * 0.5`, `vMin = rightHalfOuter.top`, `vMax = 1 - rightHalfOuter.bottom`。
     - `cropHalf === "full"` かつ `slot.position === "center"`：`cropMetrics.outer` を 4 辺へ適用する。
     - `cropHalf === "full"` かつ `slot.position === "left"`（右辺＝ノド側）：`left = outer.left`, `right = darkOnly.right`, `top = outer.top`, `bottom = outer.bottom`（白余白は詰めず断裁黒影のみ除去して見開きズレを防止）。
     - `cropHalf === "full"` かつ `slot.position === "right"`（左辺＝ノド側）：`left = darkOnly.left`, `right = outer.right`, `top = outer.top`, `bottom = outer.bottom`。
   - 各インセットは `[0, ENGINE_BUDGETS.AUTO_CROP_MAX_EDGE_RATIO]`（`0.15`）へ安全クランプされ、常に `0 <= uMin < uMax <= 1` かつ `0 <= vMin < vMax <= 1` を保証する。
2. **有効アスペクト比と頂点・UV 座標変換（`u_scale`/`u_offset` ＋ `u_uvScale`/`u_uvOffset`）**:
   - 各スロットの描画フィット計算には UV サブ矩形反映後の有効寸法 `effectiveWidth = frame.width * (uv.uMax - uv.uMin)`, `effectiveHeight = frame.height * (uv.vMax - uv.vMin)` を用い、半裁ページの中央最大内接フィットおよび 2 枚見開き時の高さ揃え背表紙密着フィットへ正確に反映する。
   - 頂点シェーダーで `gl_Position = vec4(a_position * u_scale + u_offset, 0.0, 1.0)` および `v_texCoord = a_texCoord * u_uvScale + u_uvOffset` を適用して描画する。
3. **`MAX_TEXTURE_SIZE` 複数タイルとの交差クリップ描画**:
   - 複数タイル（`[xFrac, xFrac + wFrac] × [yFrac, yFrac + hFrac]`）へ分割済みのページでは、各タイルと `uvRect` の交差矩形 `interU = [max(uMin, xFrac), min(uMax, xFrac + wFrac)]`, `interV = [max(vMin, yFrac), min(vMax, yFrac + hFrac)]` を算出し、交差しないタイルは描画をスキップ、交差するタイルのみ `rect` 内の相対 NDC 座標（`relX = (interU - uMin) / (uMax - uMin)` 等）とタイル局所 UV 座標（`localU = (interU - xFrac) / wFrac` 等）へ変換して隙間なく `gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4)` で描画する。
4. **単ページモード（`position: "center"`）**:
   - ビューポートアスペクト比と有効画像アスペクト比を比較し、純黒レターボックス付きで中央最大内接矩形へフィット描画する。
5. **2スロット見開きモード（`position: "left" | "right"`）**:
   - **両スロット `status === "ready"` 時**: 左右画像の有効寸法を用い共通の縦表示高さに正規化（`normWidthL = effWL / effHL`, `normWidthR = effWR / effHR`）した結合アスペクト比 `normWidthL + normWidthR` で両スロットの描画矩形を確定し、背表紙接点隙間ゼロ・ビューポート中央配置で描画する。**片側が `MAX_TEXTURE_SIZE` 非同期タイル準備待機中の間もこの結合配置矩形を維持したまま準備済み側スロットのみ先行描画** し（未準備側領域は黒待機）、準備完了後の再描画時に両スロットが座標ズレなく揃うようにする。
   - **片側のみ `status === "ready"`・相方が `error` または `null` 時**: `ready` 側スロットを自身の半画面領域（`left`: `[-1, 0]`、`right`: `[0, 1]`）に有効アスペクト比で内接フィットし、背表紙 `x = 0` 境界へ寄せて描画する（失敗側半面には上位 UI のスロットエラーオーバーレイを表示可能にする）。
6. **`autoCrop` 状態管理・カメラ変換・フィルムストリップ並列描画（`renderScene` / `AC-GL-11`）**:
   - `WebGLRendererCore.setAutoCrop(enabled: boolean): boolean` / `getAutoCrop(): boolean` を提供し、状態が変化したときのみ `true` を返す（`gl.texImage2D` 再転送や Worker 再デコードなしで再描画のみで即時反映、`webglcontextlost` 中も `shaderParams` と同様に保持する）。
   - `WebGLRendererCore.setCameraTransform(transform: ReaderCameraTransform): boolean` / `getCameraTransform(): ReaderCameraTransform` を提供し、`normalizeCameraTransform(transform)` で正規化して保持する（状態変化時のみ `true`、`webglcontextlost` 中も破棄せず保持）。
   - `computeSlotsContentBounds(slots, viewportWidth, viewportHeight, autoCrop): NormalizedContentBounds | null` をエクスポートし、現在表示スロット群の拡大前 NDC 外接矩形 `[min(xMin), max(xMax), min(yMin), max(yMax)]` を算出する（`panX`/`panY` の境界クランプと共有）。
   - `renderScene(scene: ReaderRenderScene): readonly ViewportSlot[]` は以下を実行する：
     - `currentSlots` から描画ジョブを構築（基準 `viewOffsetPx = 0`）。`cameraTransform.zoom === 1 && cameraTransform.slideOffsetPx !== 0` の場合は、右へスライド（`slideOffsetPx > 0`）時に `scene.leftNeighborSlots` を `viewOffsetPx = -computeFilmstripStridePx(cssWidth)` で、左へスライド（`slideOffsetPx < 0`）時に `scene.rightNeighborSlots` を `viewOffsetPx = +computeFilmstripStridePx(cssWidth)` で並列構築する（ガター幅 `min(24px, round(cssWidth * 0.02))` の純黒境界を維持。隣接スロットが L1 未到着時は当該領域を黒背景のまま維持し、到着次第即描画する）。
     - 各ジョブの `rect` へ `transformNdcRectForCamera(rect, cameraTransform, cssWidth, cssHeight, viewOffsetPx)` を適用し、`!isRectVisibleInNdc(transformedRect)` な画面外ジョブは描画をスキップ（カリング）する。
     - 同一 `pageIndex`・同一 `bitmap` のテクスチャは `ensurePageTexture` で再利用する（半裁 `1/2 ↔ 2/2` スライド等で `gl.texImage2D` 再転送を行わない）。
     - 戻り値には **論理現在ビュー（`currentSlots`）のうち実際に描画完了したスロット配列のみ** を返す（隣接スロットや `MAX_TEXTURE_SIZE` 非同期準備待機中のスロットは完了通知へ含めない）。
   - 既存 `renderSlots(slots)` は `renderScene({ currentSlots: slots })` への委譲ラッパー、既存 `renderFrame(frame)` は `renderSlots` への単一 `"center"` 委譲ラッパーとして維持・提供する。

### 3.4 1 パス自炊画質補正シェーダー仕様（`ShaderCorrectionParams`）

1. **パラメータ許容範囲・初期値・正規化（`src/webgl/shaderParams.ts`）**:
   - `DEFAULT_SHADER_CORRECTION_PARAMS = { sharpness: 0, whitePoint: 1, blackPoint: 0, gamma: 1 }`
   - 各項目の許容範囲・刻み幅（`SHADER_PARAM_RANGES`）：
     - `sharpness`: `0.00 〜 1.00`（step `0.05`）
     - `whitePoint`: `0.80 〜 1.00`（step `0.01`）
     - `blackPoint`: `0.00 〜 0.25`（step `0.01`）
     - `gamma`: `0.60 〜 1.60`（step `0.05`）
   - `normalizeShaderCorrectionParams(raw: unknown)` はプレーンオブジェクト（`typeof raw === "object" && raw !== null && !Array.isArray(raw)`）上の自前プロパティ（`Object.prototype.hasOwnProperty.call`）のみを参照し、有限数値を許容範囲へクランプ・小数第2位丸め（`Math.round(clamped * 100) / 100`）して返す（欠落・不正値は項目単位で初期値へフォールバック）。
2. **フラグメントシェーダー演算式（`src/webgl/shaders.ts`）**:
   - `#version 300 es` / `precision highp float;` 上で、`u_texture` に加え `u_uvScale` / `u_uvOffset`（`vec2`）および `u_sharpness`, `u_whitePoint`, `u_blackPoint`, `u_gamma` の 4 つの `float` Uniform を受け取る（`initPipeline()` で全 Uniform ロケーションが非 `null` であることを検証し、欠落時は `WebGLInitError` を送出）。
   - **Step 1（UV サブ矩形境界クランプ付き画面空間偏微分 5タップ軽量アンシャープマスク）**:
     - `vec4 baseSample = texture(u_texture, v_texCoord);`
     - `vec2 derivStep = max(vec2(abs(dFdx(v_texCoord.x)), abs(dFdy(v_texCoord.y))), 1.0 / vec2(textureSize(u_texture, 0)));`
     - `vec2 uvMin = u_uvOffset; vec2 uvMax = u_uvOffset + u_uvScale;`
     - `u_sharpness > 0.0` の場合のみ、`clamp(v_texCoord + offset, uvMin, uvMax)` で半裁中央線・トリミング境界内へ安全クランプした上下左右 4 近傍をフェッチし、`rgb = clamp(rgb + u_sharpness * (4.0 * rgb - (n + s + w + e)), 0.0, 1.0)` を適用する（境界外の余白・黒影・対向ページの滲み混入を防止しつつ、`u_sharpness <= 0.0` 時は追加フェッチ 0 回の高速パスとし、ハードウェア Mipmap トリリニア補間を維持する）。
   - **Step 2（白黒レベル正規化）**:
     - `float levelRange = max(u_whitePoint - u_blackPoint, 0.0001);`
     - `rgb = clamp((rgb - vec3(u_blackPoint)) / levelRange, 0.0, 1.0);`（`whitePoint` 以上の黄ばみ紙面を `#FFFFFF` へ白飛ばしし、`blackPoint` 以下の裏写りを `#000000` へ引き締める）。
   - **Step 3（標準ガンマ補正）**:
     - `rgb = pow(rgb, vec3(1.0 / max(u_gamma, 0.0001)));`（`gamma > 1.0` で中間調を明るく、`gamma < 1.0` で薄墨文字を濃く補正する）。
3. **Uniform 更新と再描画境界**:
   - `WebGLRendererCore.setShaderParams(params)` は正規化後の値が変化したときのみ内部状態を更新して `true` を返し、`getShaderParams()` で現在の正規化済み値を返す。
   - `renderScene` / `renderSlots` 実行時に `gl.uniform1f`（およびタイルごとに `gl.uniform2f` で `u_uvScale` / `u_uvOffset`）を適用する。パラメータ・`autoCrop`・`cameraTransform` 変更時は `gl.texImage2D` 再アップロードや Worker デコードを一切伴わず、既存の GPU テクスチャに対する再描画のみで即時反映する。

### 3.5 `webglcontextlost` / `webglcontextrestored` 耐性

1. `<ReaderCanvas>` は `canvas` 要素で `webglcontextlost` リスナーを登録し、必ず **`event.preventDefault()`** を実行してコンテキスト復元を許可した上で、即座に **`renderer.notifyContextLost()`**（`contextGeneration` インクリメント・進行中非同期分割無効化・ロスト済み `textures`／`failedOversizedBitmaps` クリア）を呼び出してロスト〜リストア間の非同期完了レースを遮断し、`diagnosticLogger.warn("webgl2", ...)` へ記録する。この際、インスタンス上の `shaderParams`・`autoCrop`・`cameraTransform` は破棄せず保持する。
2. `webglcontextrestored` 発火時、`WebGLRendererCore.reinitializeAfterContextLost()` を呼び出して `contextGeneration` を進め、シェーダープログラム・VAO/VBO・Uniform ロケーション・`MAX_TEXTURE_SIZE` を再構築した上で、**保持中の最新 `shaderParams`・`autoCrop`・`cameraTransform` と `L1PageCache` に残存している `ImageBitmap` 群から現在スロット（および必要時隣接スロット）のテクスチャ・Mipmap・画質補正描画（必要時は `MAX_TEXTURE_SIZE` ガード含む）を自動再生成して再描画** する。
3. WebGL2 コンテキスト自体が取得不可、またはシェーダーのコンパイル/リンクに失敗した場合は、致命的エラーコールバック（`WEBGL_UNSUPPORTED` / `WEBGL_INIT_FAILED`）を発火する。

---

## 4. `<ReaderCanvas>` コンポーネント仕様

- **役割**: 純粋な WebGL2 描画ホスト（ページ送りビジネスロジックや HUD UI は持たない）。
- **主要 Props**:
  - `slots: readonly RenderSlotFrame[]`（現在表示対象のスロット＋フレーム配列）
  - `leftNeighborSlots?: readonly RenderSlotFrame[]`（フィルムストリップ左隣スロット＋フレーム配列）
  - `rightNeighborSlots?: readonly RenderSlotFrame[]`（フィルムストリップ右隣スロット＋フレーム配列）
  - `cameraTransform?: ReaderCameraTransform`（未指定時は `DEFAULT_CAMERA_TRANSFORM`）
  - `shaderParams?: ShaderCorrectionParams`（未指定時は `DEFAULT_SHADER_CORRECTION_PARAMS`）
  - `autoCrop?: boolean`（未指定時は `false`）
  - `onRendererReady?: (handle: ReaderCanvasHandle | null) => void`
  - `onFatalError?: (code: WebGLFatalErrorCode, message: string) => void`
  - `getWebGL2Context?: (canvas: HTMLCanvasElement) => WebGL2RenderingContext | null`
- **`ReaderCanvasHandle` による 60fps 命令的カメラ制御と Props 差分同期**:
  - `ReaderCanvasHandle` は `deletePageTexture`, `clearAllTextures` に加え、`setCameraTransform(transform: ReaderCameraTransform, scene?: ReaderRenderScene): void` を公開する。
  - `handle.setCameraTransform(next, scene?)` 呼び出し時は、React 再レンダーを発火させずに `liveCameraRef`（`scene` 指定時は `slotsRef` / `leftNeighborSlotsRef` / `rightNeighborSlotsRef` も原子的更新）・`renderer.setCameraTransform(next)`・`<canvas>` DOM カメラ属性（`data-zoom`, `data-pan-x`, `data-pan-y`, `data-slide-offset-px`, `data-filmstrip-active`）および描画済み属性（`data-rendered-*`）を即時同期し、`!isContextLostRef.current` のときに `applyScene` で即座に WebGL2 再描画する。ページ確定時（スライド完了・シーク・レイアウト変更）は次ページシーン `scene` を同時に渡すことで、React 再レンダー完了前の1フレーム旧ページちらつきを根絶する。
  - 親から `cameraTransform` Prop が渡された場合は `prevCameraPropRef` との等値比較（`areCameraTransformsEqual`）で変化があったときのみ `liveCameraRef` を更新し、ドラッグ中やズーム中に別 Prop（`slots`, `leftNeighborSlots`, `rightNeighborSlots` 等）で再レンダーされてもライブカメラ状態を巻き戻さない（また `slotsRef` 等はレンダー本体ではなく `useLayoutEffect` 内のみで同期するため、`status` 変化等の再レンダーでも原子的更新済みシーンが旧 Prop へ先祖返りしない）。
- **`shaderParams` / `autoCrop` / `cameraTransform` 常時状態同期および非同期分割準備時の自動再描画**:
  - WebGL2 マウント初期化および `slots` / `shaderParams` / `autoCrop` / `cameraTransform` Prop 同期はすべて `useLayoutEffect` でブラウザ描画前に同期実行し、**`isContextLostRef.current` が `true` の間であっても必ず `renderer.setShaderParams` / `renderer.setAutoCrop` / `renderer.setCameraTransform` による内部状態同期と DOM 属性反映を実行** し、`!isContextLostRef.current` のときに `applyScene` で WebGL 再描画する（これによりコンテキストロスト中の設定読込完了や設定変更も `webglcontextrestored` 復帰描画へ確実に反映される）。
  - `WebGLRendererCore` の `onAsyncTextureReady` を受け取り、`!isContextLostRef.current` のときに最新の `slotsRef.current` / 隣接スロット / `liveCameraRef.current` を再適用して決定論的 DOM 属性を更新する。
- **決定論的テスト用 DOM 属性**:
  - `data-testid="reader-canvas"`
  - `data-webgl-status`: `"initializing" | "ready" | "context-lost" | "error"`
  - `data-shader-params`: 正規化後の補正値を小数第2位カンマ区切りで表す文字列（`${sharpness.toFixed(2)},${whitePoint.toFixed(2)},${blackPoint.toFixed(2)},${gamma.toFixed(2)}`、初期値 `"0.00,1.00,0.00,1.00"`）
  - `data-auto-crop`: `"true" | "false"`（初期値 `"false"`）
  - `data-zoom`: 正規化後 `zoom` の小数第2位文字列表記（例: `"1.00"`〜`"4.00"`）
  - `data-pan-x`: 正規化後 `panX` の整数丸め文字列表記（例: `"0"`, `"-120"`）
  - `data-pan-y`: 正規化後 `panY` の整数丸め文字列表記（例: `"0"`, `"80"`）
  - `data-slide-offset-px`: 正規化後 `slideOffsetPx` の整数丸め文字列表記（例: `"0"`, `"240"`）
  - `data-filmstrip-active`: `zoom === 1 && Math.round(slideOffsetPx) !== 0` のとき `"true"`、それ以外 `"false"`
  - `data-rendered-page`: 描画完了済み全スロット（論理現在ビュー）に含まれるページの **昇順最小 0 始まり `pageIndex`**（例: `rtl` 見開き `"left:2,right:1"` では `"1"`、単ページ `"center:0"` では `"0"`、未描画時は `""`）
  - `data-rendered-pages`: 描画完了済み全スロットの 0 始まり `pageIndex` を昇順カンマ区切り（例: `"1,2"`、未描画時は `""`）
  - `data-rendered-slots`: 描画完了済みスロット配列順の `position:pageIndex` カンマ区切り（例: `"left:2,right:1"` / `"center:0"`、未描画時は `""`）
  - `data-rendered-uv-rects`: 描画完了済みスロット配列順の `${position}:${pageIndex}=${uMin.toFixed(3)},${vMin.toFixed(3)},${uMax.toFixed(3)},${vMax.toFixed(3)}` の `;` 区切り（未描画時は `""`）
  - `data-rendered-epoch`: 描画したスロット群の最大 `requestEpoch`（未描画時は `""`）
- **テスト分離**: `<ReaderCanvas>` の単体テストおよび上位 `<ReaderPage>` の単体テストでは、モック `WebGL2RenderingContext` または子コンポーネントスパイにより Headless JSDOM 環境でも 100% 検証可能とする。

---

## 5. 受け入れ条件（`AC-GL-xx`）

|   AC ID    | 受け入れ条件                                                                                                                                                                                                                                                                                                                                                                                            |
| :--------: | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `AC-GL-01` | `L1PageCache` は最大 5 ページを保持し、上限超過退避・古い `requestEpoch` 拒否・`clear()` 時に必ず `bitmap.close()` とテクスチャ破棄を実行し、`getSnapshot()` で生存中フレームのみを返す。                                                                                                                                                                                                               |
| `AC-GL-02` | `WebGLRendererCore` は純黒（`#000000`）背景で、画像アスペクト比を維持した中央内接フィット単ページ描画を行う。                                                                                                                                                                                                                                                                                           |
| `AC-GL-03` | テクスチャ生成直後に `gl.generateMipmap(gl.TEXTURE_2D)` と `gl.LINEAR_MIPMAP_LINEAR` が必ず設定される。                                                                                                                                                                                                                                                                                                 |
| `AC-GL-04` | `ResizeObserver` と `devicePixelRatio`（`MAX_VIEWPORT_DIMS` クランプ付き）の変化に追従してバッファサイズと描画が更新される。                                                                                                                                                                                                                                                                            |
| `AC-GL-05` | `webglcontextlost` で `preventDefault()` が呼ばれ、`webglcontextrestored` で保持中の `ImageBitmap` と `shaderParams`・`autoCrop`・`cameraTransform` から自動再描画復帰する。                                                                                                                                                                                                                            |
| `AC-GL-06` | `src/webgl/` 配下の全モジュールおよび Story/UT が C0/C1/Functions/Lines 100% カバレッジを達成する。                                                                                                                                                                                                                                                                                                     |
| `AC-GL-07` | `MAX_TEXTURE_SIZE` を超える画像入力時、`diagnosticLogger.warn("webgl2", ...)` を記録し、タイル分割（最大 16 枚）または上限内安全リサイズで黒画面化せず描画し、生成した一時 `ImageBitmap` を即 `close()` する。                                                                                                                                                                                          |
| `AC-GL-08` | 2 スロット見開き時は背表紙密着の高さ揃え結合フィットで左右同時描画し、片側欠損/エラー時は有効側スロットを半面背表紙寄りで描画する。                                                                                                                                                                                                                                                                     |
| `AC-GL-09` | フラグメントシェーダー 1 パス内で `sharpness`（画面微分 5タップ USM）・`whitePoint`・`blackPoint`・`gamma`（`pow(rgb, 1.0 / gamma)`）Uniform 補正がテクスチャ再転送なしに即時反映され、ピクセル描画へ作用する。                                                                                                                                                                                         |
| `AC-GL-10` | `WebGLRendererCore` / `<ReaderCanvas>` が `cropHalf`（半裁）および `autoCrop`（`outer`・見開きノド保護 `darkOnly`・半裁後各半面）の UV サブ矩形を適用し、有効アスペクト比反映・`MAX_TEXTURE_SIZE` 複数タイル交差クリップ・USM サブ矩形境界クランプ付きでテクスチャ再転送なしに即時描画できる（`#266`）。                                                                                                |
| `AC-GL-11` | `WebGLRendererCore` / `<ReaderCanvas>` が WebGL2 頂点変換（CSS 基準 DPR 独立）による `1.0x〜4.0x` ズーム・コンテンツ外接矩形クランプ付きパン・フィルムストリップ並列スライド描画（黒ガター `min(24px, round(W*0.02))`・画面外カリング・半裁同一テクスチャ再利用・`ReaderCanvasHandle.setCameraTransform` による React 再レンダーゼロの 60fps 更新・コンテキストロスト保持復帰）を実行できる（`#267`）。 |
