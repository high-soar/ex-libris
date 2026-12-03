---
name: iterative-github-task-management
description: "Use when breaking down a Feature Request Issue into an iterative micro-waterfall pipeline (Design PR -> MK Sub-issues -> IT PR), managing Sub-issues and Handover items (HO-xx), or running Mini-Release Milestone reviews."
---

# イテレーティブ（Issue駆動マイクロWF）の GitHub タスク管理手順

このスキルは、ExLibris における要望（親 Issue）の段階的詳細化、Sub-issue 分割、およびミニリリース Milestone の進行管理に関する **AI エージェントの実行・オーケストレーション手順** を定めます。

開発プロセス、成果物ステータス（`Draft` / `Review` / `Approved`）、および Task Completion Gate（7条件）の正本（SSOT）は [docs/guidelines/workflow.md](../../../docs/guidelines/workflow.md) です。ルール自体の定義は正本を参照し、本スキルでは AI の具体的なアクション手順に従ってください。

---

## 1. 親 Issue（要望）受領から完了までの 4 ステップ実行手順

人間が起票した親 Issue（または Phase 3 PoC の検証 Issue）に着手する際、メインエージェント（Orchestrator）はいきなり実装コードを書かず、以下の順序で進行します。

### Step 1: 既存仕様・コード調査と未確定事項（Open Questions）の確認

1. 親 Issue の取得（`gh issue view`）はメインエージェントで行った上で、軽量な読み取り専用サブエージェント（`research` ※ネットワーク通信不可のためローカル調査専用）を起動し、関連する `docs/specs/`（`requirements.md`, `architecture.md`, `db-schema.md`, `screen-transitions.md`, `features/*.md`, `engine/*.md`, `providers/*.md`）および既存コード・テストを調査させる。
2. 要望に曖昧な点（異常系エラー表示、境界値、メモリ上限、レートリミット挙動、キャッシュ退避ルール等）があれば、推測で決め打ちせず、選択肢を添えて人間に質問する。
3. 親 Issue 本文のチェックリスト `Step 1: 要望分析・未確定事項（Open Questions）の確認完了` を更新する。

### Step 2: 設計更新 PR（「差分仕様の作成」＋「App 全体正本への反映」＋「実機検証計画の策定」）と Sub-issue 分割

1. [docs/index.md](../../../docs/index.md#3-docsspecs-の-2-層管理ルールapp-全体正本--差分仕様) に従い、以下の **2種類の仕様書（OKF YAML フロントマター形式）を同一設計 PR 内でセットで作成・更新** する（いずれもフロントマター `status: "Review (#親Issue番号)"`）：
   - **① 差分仕様ファイルの新規作成（`docs/specs/changes/issue-XX-<slug>.md`）**:
     - 今回の要望の背景・目的、変更対象の App 全体正本ファイル一覧、追加・変更・削除する仕様（`AC-xx`, `TR-xx`, 契約, コンポーネント構成）の差分、UT/VRT/IT のテスト計画、実装 Sub-issue 分割リスト、および申し送り事項（`HO-xx`）・Android 実機検証計画を記載する。
   - **② App 全体正本の同時更新（`docs/specs/*.md`, `features/*.md`, `engine/*.md`, `providers/*.md`）**:
     - 差分仕様の内容を App 全体正本へ反映し、常に `docs/specs/` の正本群が最新のアプリ全体仕様を表す状態を維持する。
   - **③ Android 実機検証の実施粒度判断と申し送り事項（`HO-xx`）の登録**:
     - [docs/guidelines/workflow.md §2.2](../../../docs/guidelines/workflow.md#22-android-実機検証の実施判断基準と試験項目表フォーマット) の基準（①Android ネイティブ層・OAuth の変更、②WebGL2 シェーダー・VRAM・タッチ/スワイプ/ハードウェアキー等の実機描画・物理操作、③実機確認観点が目安 3 項目以上）に従い、当該要望の実機検証を **「親 Issue 単位で実施（完了ゲート: `親 Issue #XX 完了前`）」** するか、**「Milestone 最終レビュー後に一括実施（完了ゲート: `Milestone v0.X 完了前`）」** するかを判断する。
     - 判断結果と実機検証観点を以下の **3 箇所** に記載する：
       1. 差分仕様書（`docs/specs/changes/issue-XX-<slug>.md` の「5. 申し送り事項・実機検証計画」）
       2. 親 Issue 本文の進行チェックリスト（親 Issue 単位で実施する場合は確認項目リストも併記）
       3. [docs/quality/bug-and-handover-log.md](../../../docs/quality/bug-and-handover-log.md) の `HO-xx` 完了ゲート欄（`親 Issue #XX 完了前` または `Milestone v0.X 完了前`）
2. 実装（MK）および結合テスト（IT）の **Sub-issue 分割案** を策定する。
   - **推奨分割粒度（1 PR = 200〜400行目安）**:
     - Sub-issue ①: Streaming Engine / Provider / Storage / Bridge のロジック実装 ＋ 単体テスト（Vitest TDD）
     - Sub-issue ②: WebGL2 パイプライン・子 UI コンポーネント群の実装 ＋ Storybook（`*.stories.tsx`）＋ Portable Stories UT ＋ 2 パターン VRT（768px/1280px ＆ 375px）
     - Sub-issue ③: Page 結合 ＋ ルーティング ＋ Playwright 実ブラウザ IT シナリオ（`SCN-xx`）更新
     - ※小規模な要望の場合は 1〜2 個の Sub-issue に統合してよい。
3. 設計更新 PR（`Refs #親Issue番号`）を作成し、Task Completion Gate を経て人間がマージした時点で、差分仕様および更新された App 全体正本は **`Approved`（局所的再承認）** となる。
4. 合意された Sub-issue を `gh issue create` で起票し、親 Issue のチェックリストにリンクする。

### Step 3: MK Sub-issue の直列委託と AI 自律マージによる連続進行

1. 各 MK Sub-issue について、汎用サブエージェント（`self`, `Workspace: "inherit"`, `Model: "inherit"`）に [c-ut-workflow スキル](../c-ut-workflow/SKILL.md) を指定して **直列（逐次）委託** する。
2. サブエージェント完了後、メインエージェントが PR（`Closes #Sub-issue番号`）を作成し、[git-workflow スキル](../git-workflow/SKILL.md) に従い **Task Completion Gate（条件 1〜6）** を完遂する。
3. 実装中に原因分類 `D`（設計不備）が見つかった場合は、同一 PR 内で **差分仕様（`docs/specs/changes/issue-XX-*.md`）と App 全体正本の両方を同時修正** し、[docs/quality/bug-and-handover-log.md](../../../docs/quality/bug-and-handover-log.md) にコード修正と設計同期の双方のコミットを記録する。
4. [docs/guidelines/workflow.md §4.1](../../../docs/guidelines/workflow.md#41-ai-自律マージの停止人間エスカレーション条件) の人間エスカレーション条件に該当しないことを確認した上で、**メインエージェントが `gh pr merge --squash --delete-branch` で MK Sub-issue PR を自律マージ** し、`main` を更新して直ちに次の MK Sub-issue（または Step 4）へ連続進行する。

### Step 4: IT（全体回帰テスト）・実機検証（対象時）・申し送り精算・差分仕様アーカイブ・親 Issue 完了（人間マージ）

1. Playwright 実ブラウザ結合テスト（`test/it/` の `SCN-01`〜）を最新仕様に合わせて進化・追加し、過去機能を含め全シナリオ 100% PASS を確認する。
2. 最後の Sub-issue PR（または IT PR）において、完了した差分仕様ファイルの状態を `Completed (Archived)` に更新し、**`git mv docs/specs/changes/issue-XX-<slug>.md docs/specs/changes/archive/issue-XX-<slug>.md` でアーカイブディレクトリへ移動** する。また、前段の設計 PR・MK PR で台帳へ記入した行のトピックブランチ SHA や移動前差分仕様パスを `main` 上の squash SHA（`PR #XX @ <sha>`）および `changes/archive/` へ正規化する（本 Step 4 PR 自体に追記した行も、マージ後の次続 PR または Milestone Step 2 / Step 3 にて同様に `main` squash SHA へ正規化する）。
3. PR に `Closes #親Issue番号`（および該当する場合は `Closes #IT-Sub-issue番号`）を設定し、Task Completion Gate 条件 1〜6（CI / 独立 `pr-reviewer` レビュー収束）を完遂する。
4. **📱 親 Issue 単位で実機検証を実施する対象の場合**:
   - 最終 PR が Gate 1〜6 を通過した段階で、[android-apk-distribution スキル](../android-apk-distribution/SKILL.md) に従って `gh workflow run build-android.yml --ref <対象ブランチ> -f build_type=debug` を実行・展開して Google Drive の `app-debug.apk`（`app-release.apk` とは分離）へ自動配置し、[docs/guidelines/workflow.md §2.2](../../../docs/guidelines/workflow.md#22-android-実機検証の実施判断基準と試験項目表フォーマット) に従い **APK 取得リンク・必要時の検証サンプル（[test/fixtures/manual/](../../../test/fixtures/manual/README.md)）付きの「Android 実機検証試験項目表」** を人間に提示する。
   - 実機検証 OK 後、**人間のレビュー・マージ（出口ゲート）によって親 Issue を同期クローズする**（**AI による直接 Issue クローズや最終 PR の自己マージは厳禁**）。

---

## 2. Sub-issue 起票時のテンプレート

```markdown
## 目的・範囲

- 親 Issue: #親Issue番号
- 対象設計正本: `docs/specs/...`
- 作業範囲: （例: `ZipCentralDirectoryParser` の実装とバイナリフィクスチャ単体テスト）

## 完了条件（Task Completion Gate）

- [ ] `docs/guidelines/testing.md` に準拠した TDD（Red → Green → Refactor コミット）で実装されていること
- [ ] 全対象ファイルの単体テストおよび C0/C1/Functions 100% カバレッジを達成していること（UI 変更時は 1対1 Story/UT・親子分離・2 パターン VRT［768px/1280px & 375px］PASS）
- [ ] 検出された不備や申し送り事項が `docs/quality/bug-and-handover-log.md` に記録されていること（原因 `D` は設計書同時修正）
- [ ] CI / VRT / IT が PASS し、`pr-reviewer` による独立レビューと全スレッド Resolve を経て、PR マージ（`Closes #本Issue番号`：中間 MK PR は AI 自律マージ、最終 IT PR は人間マージ）で完了すること
```

---

## 3. ミニリリース Milestone 完了時の 3 段階運用手順

ミニリリース Milestone（`v0.1`, `v0.2` 等）を起票する際は、機能親 Issue 群とあわせて **Milestone 完了承認（最終レビュー）Issue（ラベル `milestone-review`）もあらかじめ同時作成** し、完了節目では [docs/guidelines/workflow.md](../../../docs/guidelines/workflow.md#5-ミニリリース-milestone-と品質改善kaizenループ) および [phase-final-review スキル](../phase-final-review/SKILL.md) に従い以下の 3 段階で進行します。

1. **Step 1（全体横断レビュー）【👤 人間が各モデルでキック】**: 各モデルのオーケストレーターで横断レビューを実行し、Milestone 承認 Issue に Round 1 結果をコメント投稿する。
2. **Step 2（横断レビュー指摘是正 PR ＆ Android 実機検証）【🤖 指摘是正 PR は AI 自律マージ → 📱 人間による実機検証】**: `R1-xx` 是正 PR を Gate 1〜6 完遂後に自律マージし、続けて [android-apk-distribution スキル](../android-apk-distribution/SKILL.md) に従って検証 APK をビルド・Google Drive `app-debug.apk` へ分離配置の上「Android 実機検証試験項目表」を提示して実機検証を収束させる。
3. **Step 3（品質分析レポート・再発防止 Kaizen・バグ＆申し送りアーカイブ・正本一括 Approved 化・バージョン更新：最終承認 PR）【👤 人間承認・マージ】**: 1 本の最終 PR（`Closes #Milestone承認Issue`）で品質分析レポート作成、ガイドライン/スキル Kaizen、バグ＆HO アーカイブ、正本一括 `Approved` 化、および `package.json` の `version` 更新（`X.Y.0`）を実施し、人間のマージ（および `release.yml` 完了後の [android-apk-distribution スキル](../android-apk-distribution/SKILL.md) による Drive `app-release.apk` 配置）をもって Milestone を完了する。
