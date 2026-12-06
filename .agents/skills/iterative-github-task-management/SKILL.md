---
name: iterative-github-task-management
description: "Use when breaking down a Feature Request Issue into an iterative micro-waterfall pipeline (Design PR -> MK Sub-issues -> IT PR), managing Sub-issues and Handover items (HO-xx), or running Mini-Release Milestone reviews."
---

# イテレーティブ（Issue駆動マイクロWF）の GitHub タスク管理手順

このスキルは、ExLibris における要望（親 Issue）の段階的詳細化、Sub-issue 分割、およびミニリリース Milestone の進行管理に関する **AI エージェントの実行・オーケストレーション手順** を定めます。

開発プロセス、Step 2 高リスク判定基準、重要度トリアージ付き Task Completion Gate（7条件）、および軽量 Milestone 運用の正本（SSOT）は [docs/guidelines/workflow.md](../../../docs/guidelines/workflow.md) です。ルール自体の定義は正本を参照し、本スキルでは AI の具体的なアクション手順に従ってください。

---

## 1. 親 Issue（要望）受領から完了までの 4 ステップ実行手順

人間が起票した親 Issue に着手する際、メインエージェント（Orchestrator）はいきなり実装コードを書かず、以下の順序で進行します。

### Step 1: 既存仕様・コード調査と未確定事項（Open Questions）の確認【👤 人間と方針合意】

1. 親 Issue の取得（`gh issue view`）はメインエージェントで行った上で、必要に応じて読み取り専用サブエージェント（`research` ※ネットワーク通信不可）で関連する `docs/specs/` および既存コードを調査する。
2. 要望に曖昧な点（異常系エラー表示、境界値、メモリ上限、UI 挙動等）があれば、推測で決め打ちせず選択肢を添えて人間に質問し、方針を合意する。
3. 親 Issue 本文のチェックリスト `Step 1: 要望分析・未確定事項（Open Questions）の確認完了` を更新する。

### Step 2: 設計更新 PR（単独 PR によるトレーサビリティ確保）【🤖 通常: AI 自律マージ / 👤 高リスク: 人間承認】

1. **App 全体正本の直接更新（原則 1 層管理）**:
   - 影響を受ける App 全体正本（`docs/specs/*.md`, `features/*.md`, `engine/*.md`, `providers/*.md`）を直接最新仕様へ更新する（`status: "Approved"` を維持。`docs/specs/changes/issue-XX-*.md` の作成は複数画面・複数層にまたがる超大規模設計時のみ任意）。
   - 変更背景、テスト計画、Sub-issue 分割、申し送り（`HO-xx`）・Android 実機検証計画は **親 Issue 本文および設計 PR 本文** に記載する。
2. **Android 実機検証の実施粒度判断（区分 A vs. 区分 B）**:
   - [docs/guidelines/workflow.md §2.2](../../../docs/guidelines/workflow.md#22-android-実機検証の実施判断基準と試験項目表フォーマット) に従い、**区分 A（親 Issue 完了前）** または **区分 B（Milestone 完了前）** を判断し、①親 Issue 本文の進行チェックリスト、②[docs/quality/bug-and-handover-log.md](../../../docs/quality/bug-and-handover-log.md) の `HO-xx` 完了ゲート欄の **2 箇所** に記載する。
3. **Sub-issue 分割粒度の決定**:
   - **小〜中規模の要望は 1〜2 PR（実装＋UT＋VRT、小規模なら IT まで一括可）に集約**し、過度な PR 分割による CI・レビュー重複を避ける。
   - 大規模機能のみ層別（ロジック層 / UI・VRT 層 / Page・IT 層）に Sub-issue を分割して `gh issue create` で起票する。
4. **単独設計 PR（`docs(specs): ...`, `Refs #親Issue番号`）の作成とマージ**:
   - CI パスフィルタにより `docs/` のみ変更時は `lint:okf` と `format:check` のみ高速実行される。
   - 設計 PR 単体での独立 `pr-reviewer` は **原則スキップ** とする。
   - [docs/guidelines/workflow.md §2.1.1](../../../docs/guidelines/workflow.md#211-高リスク設計変更の判定基準step-2-人間承認マージ必須条件) の **高リスク設計変更** に該当する場合は **👤 人間の承認・マージ** を待つ。該当しない通常設計変更は、CI PASS 後に **🤖 AI が `gh pr merge --squash --delete-branch` で自律マージ** し、直ちに Step 3 へ進む。

### Step 3: MK Sub-issue の直列委託と AI 自律マージによる連続進行

1. 各 MK Sub-issue について、汎用サブエージェント（`self`, `Workspace: "inherit"`, `Model: "inherit"`）に [c-ut-workflow スキル](../c-ut-workflow/SKILL.md) を指定して **直列（逐次）委託** する。
2. サブエージェント完了後、メインエージェントが PR（`Closes #Sub-issue番号`）を作成し、[git-workflow スキル](../git-workflow/SKILL.md) に従い **Task Completion Gate（条件 1〜6、重要度トリアージ適用）** を完遂する。
3. 実装中に原因分類 `D`（設計不備）が見つかった場合は、同一 PR 内で **`docs/specs/` の該当正本も同時修正** する。
4. [docs/guidelines/workflow.md §4.1](../../../docs/guidelines/workflow.md#41-ai-自律マージの停止人間エスカレーション条件) に該当しないことを確認の上、**メインエージェントが `gh pr merge --squash --delete-branch` で自律マージ** し、直ちに次工程へ進む。

### Step 4: IT（全体回帰テスト）・実機検証（区分 A のみ）・親 Issue 完了

1. Playwright 実ブラウザ結合テスト（`test/it/` の `SCN-01`〜）を最新仕様に合わせて進化・追加し、全シナリオ 100% PASS を確認する（小規模改修では MK PR に同梱可）。
2. 任意で `docs/specs/changes/issue-XX-*.md` を作成した場合は、`status: "Completed (Archived)"` として `docs/specs/changes/archive/` へ `git mv` する。
3. PR に `Closes #親Issue番号` を設定し、Task Completion Gate 条件 1〜6 を完遂する。
4. **区分に応じた完了処理**:
   - **区分 A（親 Issue 単位で実機検証あり）**: Gate 1〜6 通過直後に [android-apk-distribution スキル](../android-apk-distribution/SKILL.md) に従って `build-android.yml` (`debug`) を実行し Google Drive の `app-debug.apk` を更新した上で、APK 取得リンクと「Android 実機検証試験項目表」を提示して **👤 人間の実機確認・マージを待つ**。
   - **区分 B（実機検証なし / Milestone 一括）**: Gate 1〜6 通過かつ §4.1 非該当を確認の上、**🤖 メインエージェントが `gh pr merge --squash --delete-branch` で自律マージして親 Issue をクローズ** する。

---

## 2. Sub-issue 起票時のテンプレート

```markdown
## 目的・範囲

- 親 Issue: #親Issue番号
- 対象設計正本: `docs/specs/...`
- 作業範囲: （例: `ZipCentralDirectoryParser` の実装と単体テスト）

## 完了条件（Task Completion Gate）

- [ ] `docs/guidelines/testing.md` に準拠した TDD（Red → Green → Refactor コミット）で実装されていること
- [ ] 全対象ファイルの単体テストおよび C0/C1/Functions 100% カバレッジを達成していること（UI 変更時は 1対1 Story/UT・親子分離・2 パターン VRT［768px/1280px & 375px］PASS）
- [ ] 検出された製品コードの実バグや申し送り事項が `docs/quality/bug-and-handover-log.md` に記録されていること（原因 `D` は設計書同時修正）
- [ ] CI / VRT / IT が PASS し、`pr-reviewer` レビュー収束（`[P0]`/`[P1]` は Round 2 必須）を経て PR マージ（`Closes #本Issue番号`）で完了すること
```

---

## 3. ミニリリース Milestone 完了時の軽量 3 段階運用手順

ミニリリース Milestone（`v0.1`, `v0.2` 等）の完了節目では [docs/guidelines/workflow.md §5](../../../docs/guidelines/workflow.md#5-ミニリリース-milestone-と品質改善kaizenループ) および [phase-final-review スキル](../phase-final-review/SKILL.md) に従い以下の 3 段階で進行します。

1. **Step 1（軽量横断レビュー）【👤 人間がキック】**: 1〜2 観点の読み取り専用サブエージェントで **製品コードの実バグ・メモリ/UX リスク・IT 回帰（`[P0]`/`[P1]` と実害のある `[P2]`）** を中心に検証し、Milestone 承認 Issue に Round 1 結果をコメント投稿する。
2. **Step 2（指摘是正 PR ＆ Android 実機検証）【🤖 是正 PR は AI 自律マージ → 📱 人間による実機検証】**: `R1-xx` を原則 1 本の是正 PR で修正・自律マージし、続けて [android-apk-distribution スキル](../android-apk-distribution/SKILL.md) に従って検証 APK をビルド・Google Drive `app-debug.apk` へ配置の上「Android 実機検証試験項目表」を提示して実機検証を収束させる。
3. **Step 3（軽量レトロスペクティブ・Kaizen・台帳整理・バージョン更新：最終リリース PR）【👤 人間承認・マージ】**: 1 本の最終 PR（`Closes #Milestone承認Issue`）の本文（および Issue コメント）に **10〜20 行程度の振り返りメモ** を記載し、①[testing.md](../../../docs/guidelines/testing.md) やスキルへの Kaizen 反映（1〜3 件）、②`bug-and-handover-log.md` の完了分整理、③`package.json` の `version` 更新（`X.Y.0`）を実施し、人間のマージ（および `release.yml` 後の Drive `app-release.apk` 配置）をもって完了する（※LOC/KLOC/DRE 定量レポート作成や正本一括 `Approved` 化は実施しない）。
