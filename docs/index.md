# ExLibris ドキュメント全体マップ・OKF 知識バンドル規約

本ディレクトリ（`docs/`）は、Android / Web 向け超高速ストリーミング自炊マンガビューア＆仮想本棚アプリ **「ExLibris (`ex-libris`)」** における人間と AI エージェント双方の Single Source of Truth（SSOT：唯一の正本）であり、**OKF（Open Knowledge Format）** に準拠した知識バンドル（Knowledge Bundle）として管理されます。

---

## 1. ディレクトリ構成と3本柱

ドキュメントが陳腐化（腐敗）せず、常に「現在のアプリ全体の仕様」と「要望ごとの変更差分」を明確に区別できるよう、OKF 予約ファイルである本目次（`docs/index.md`）を起点に以下の3本柱（`guidelines` / `specs` / `quality`）で構成します。

```text
docs/
├── index.md                           # [OKF 予約名] ドキュメント全体目次・OKF 知識バンドル規約（本ファイル）
├── guidelines/                        # 【柱1：人間・AI共通の開発規約・基準の正本】
│   ├── workflow.md                    # 開発プロセス標準（マイクロWF、Step 2 高リスク判定、重要度トリアージ付きGate 7条件、軽量Milestone振り返り）
│   ├── testing.md                     # テスト・実装規律の正本（TDD、4層責務境界、1対1 Story/UT、親子分離、VRT、C0/C1 100%、バグ記録・原因D設計同期）
│   └── review-comment-format.md       # レビューコメント記述基準（[P0]〜[P3] トリアージ ＋ 4要素フォーマット、横断レビュー集約形式）
├── specs/                             # 【柱2：製品仕様・設計（App全体正本の直接更新を基本とする）】
│   ├── requirements.md                # [App全体正本] 全体要件定義・機能一覧・ミニMilestoneロードマップ
│   ├── architecture.md                # [App全体正本] 4層＋マルチスレッドアーキテクチャと共通インターフェース契約
│   ├── db-schema.md                   # [App全体正本] Dexie.js（IndexedDB）主要テーブル・インデックス定義の正本
│   ├── screen-transitions.md          # [App全体正本] 主要画面一覧（SCR-xx）と画面遷移（TR-xx）の全体マップ
│   ├── features/                      # [App全体正本] 画面・機能別の現在仕様書（AC一覧・コンポーネント構成・テスト責務）
│   ├── engine/                        # [App全体正本] ZIP/ZIP64パーサー・Coordinator/Decode Worker・L1/L2キャッシュ・表紙WebP抽出・WebGL2描画仕様書
│   ├── providers/                     # [App全体正本] Google Drive同期・ファイル名パーサー・公開書誌API（NDL/GoogleBooks/AniList、楽天ブックスは v1.1+ 任意拡張）仕様書
│   └── changes/                       # [任意：超大規模機能のみ] 差分仕様（Delta Specs）格納先および過去アーカイブ（archive/）
└── quality/                           # 【柱3：実バグ記録・申し送り管理・過去レポート資産】
    ├── bug-and-handover-log.md        # 実バグ記録（製品コードの[P0]/[P1]・CI/実機不具合）＆ 申し送り事項（HO-xx）追跡シート
    ├── archive/                       # 過去マイルストーンのバグ記録アーカイブ（履歴資産）
    └── reports/                       # 過去マイルストーンの品質分析レポート（履歴資産）
```

---

## 2. 人間・AI共通ルール（`docs/guidelines/`）とAIスキル（`.agents/skills/`）の責務分離

- **共通ルールの正本化**:
  開発フロー、テスト規律、カバレッジ基準、レビューフォーマットなど **「人間も意識・合意すべきルール」は AI スキル内に閉じ込めず、`docs/guidelines/` 配下に正本として明記** します。
- **二重管理の防止**:
  `.agents/skills/` 配下の各スキル（`SKILL.md`）および `.agents/agents/` 配下のレビュアー定義は `docs/guidelines/` を参照し、Antigravity Remote Agent 固有の実行手順やサブエージェント委託（オーケストレーション）手順のみを記述します。

---

## 3. `docs/specs/` の管理ルール（App 全体正本の直接更新）

Phase 4 以降のイテレーティブ開発では、二重管理と事務オーバーヘッドを避けるため、**App 全体正本（`docs/specs/*.md`, `features/*.md`, `engine/*.md`, `providers/*.md`）を単独の設計 PR（Step 2）で直接更新する 1 層運用を基本** とします。

| 区分                                    | 配置先                                                                                                     | 役割・記載内容                                                                                                                                                       | ライフサイクル                                                                                 |
| :-------------------------------------- | :--------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :--------------------------------------------------------------------------------------------- |
| **App 全体正本**<br>（Canonical Specs） | `docs/specs/*.md`<br>`docs/specs/features/*.md`<br>`docs/specs/engine/*.md`<br>`docs/specs/providers/*.md` | **「今この瞬間のアプリ全体の仕様」** を表す唯一の正本。<br>恒久的な仕様（要件、4層＋Worker契約、Dexie定義、画面遷移、各機能・エンジンの `AC-xx` と構成）を記載する。 | Step 2 の単独設計 PR（`docs(specs): ...`）で常に最新状態へ直接更新する（`status: Approved`）。 |
| **差分メモ / 計画**<br>（Issue / PR）   | 親 Issue 本文 / 設計 PR 本文<br>（超大規模機能のみ `docs/specs/changes/issue-XX-<slug>.md` を任意作成可）  | 今回の要望の変更背景、影響範囲、テスト計画、Sub-issue 分割、申し送り（`HO-xx`）・Android 実機検証計画を記載する。                                                    | 親 Issue / PR 上で管理する（`changes/` を任意作成した場合のみ完了時に `archive/` へ移動）。    |

---

## 4. OKF（Open Knowledge Format）YAML フロントマター規約

`docs/` 配下のすべてのコンセプトファイル（`index.md` を除く `.md` ファイル）は、本文冒頭に Markdown のメタデータ表を置かず、**ファイル先頭の YAML フロントマターにメタデータを一本化** します。

### 4.1 必須・標準フィールド定義

> [!IMPORTANT]
> **YAML 特殊文字のエスケープ規約**:
> フロントマター内のスカラー値（`title`, `status`, `description` など）にコロン＋空白（`: `）、ハッシュ（`#`）、または記号が含まれる場合、クォートなしでは YAML 仕様上マッピングやコメントと誤解釈され構文エラーとなります。**必ずダブルクォート（`"..."`）で囲んでください**（機械検証スクリプト `validate-okf.mjs` で自動チェックされます）。

| フィールド名        |   必須   | 型         | 説明・記載ルール                                                                                                                                                   |
| :------------------ | :------: | :--------- | :----------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **`type`**          | **必須** | `string`   | OKF 必須の概念種別。下表「4.2 `type` タクソノミー一覧」のいずれかを指定する。                                                                                      |
| **`title`**         | **必須** | `string`   | ドキュメントの人間向け表示タイトル。**コロン（`: `）や記号を含む場合は必ずダブルクォートで囲む**。                                                                 |
| **`description`**   | **必須** | `string`   | AI エージェントや検索がコンテキストを即座に把握するための 1 行要約。**コロン（`: `）を含む場合は必ずダブルクォートで囲む**。                                       |
| **`status`**        | **必須** | `string`   | 成果物の状態（`Draft` / `"Review (#N)"` / `"Approved (Phase N)"` / `"Approved (#N)"` / `Approved` / `"Completed (Archived)"`）。記号を含むためダブルクォート推奨。 |
| **`updated`**       | **必須** | `string`   | 最終更新日（`"YYYY-MM-DD"` 形式）。                                                                                                                                |
| **`tags`**          |   必須   | `string[]` | 関連領域を表す非空のタグ配列（例: `[engine, zip64, tdd]`）。                                                                                                       |
| **`related_specs`** |   必須   | `string[]` | 関連する仕様書・ガイドラインのリポジトリルートからのパス配列（該当なしは `[]`）。                                                                                  |
| **`related_tests`** |   必須   | `string[]` | 関連する単体テストや Playwright IT シナリオのパス配列（該当なしは `[]`）。                                                                                         |
| **`issue`**         |   任意   | `string`   | 差分仕様（`spec-delta`）における対象親 Issue 番号（例: `"#10"`。`spec-delta` では必須）。                                                                          |

### 4.2 `type` タクソノミー（全11種）

> [!TIP]
> **機械的バリデーションの実行**:
> `docs/` 配下のファイルを追加・編集した際は、必ず以下のコマンドを実行して OKF フロントマターとリンク切れの機械検証を行ってください：
>
> ```sh
> npm run lint:okf
> # (node .agents/skills/sdd/scripts/validate-okf.mjs)
> ```

| `type` 値                | 対象ディレクトリ / ファイル                                           | 用途                                                                                         |
| :----------------------- | :-------------------------------------------------------------------- | :------------------------------------------------------------------------------------------- |
| `guideline`              | `docs/guidelines/*.md`                                                | 人間・AI 共通の開発プロセス・テスト・レビュー規約の正本                                      |
| `spec-requirements`      | `docs/specs/requirements.md`                                          | App 全体の要件定義・機能一覧・ロードマップの正本                                             |
| `spec-architecture`      | `docs/specs/architecture.md`                                          | 4層＋Worker アーキテクチャと共通インターフェース契約の正本                                   |
| `spec-db-schema`         | `docs/specs/db-schema.md`                                             | Dexie.js（IndexedDB）ローカル DB スキーマ・インデックス定義の正本                            |
| `spec-screen-transition` | `docs/specs/screen-transitions.md`                                    | 主要画面一覧（`SCR-xx`）と画面遷移（`TR-xx`）の正本                                          |
| `spec-feature`           | `docs/specs/features/*.md`                                            | 各画面・UI 機能の現在仕様（外部設計 `AC-xx` ＋ 詳細設計）の正本                              |
| `spec-engine`            | `docs/specs/engine/*.md`                                              | ストリーミング I/O・ZIP/ZIP64 解析・Worker プール・L1/L2 キャッシュ・WebGL2 描画仕様の正本   |
| `spec-provider`          | `docs/specs/providers/*.md`                                           | Google Drive API 同期・ファイル名解析・公開書誌 API クライアント仕様の正本                   |
| `spec-delta`             | `docs/specs/changes/**/*.md`                                          | 要望 Issue ごとの差分仕様・テスト計画・Sub-issue 分割計画                                    |
| `quality-log`            | `docs/quality/bug-and-handover-log.md`<br>`docs/quality/archive/*.md` | バグ記録票および申し送り事項（`HO-xx`）追跡シート（正本台帳および Milestone 完了アーカイブ） |
| `quality-report`         | `docs/quality/reports/*.md`                                           | ミニリリース Milestone ごとの品質分析・Kaizen レポート                                       |
