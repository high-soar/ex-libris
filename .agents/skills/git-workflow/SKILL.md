---
name: git-workflow
description: "Use when executing Git or GitHub operations, including branch management, Japanese Conventional Commits, pull request creation, independent PR review coordination via define_subagent, and verifying the 7-condition Task Completion Gate."
---

# Git / GitHub ワークフロー実行手順（Antigravity Remote Agent 版）

このスキルは、ブランチ操作、コミットメッセージ、Pull Request 作成、および独立 AI レビュー（`pr-reviewer`）との重要度トリアージ付き収束に関する実行手順を定めます。

フェーズごとの進行方式および **Task Completion Gate（7条件）** の正本は [docs/guidelines/workflow.md](../../../docs/guidelines/workflow.md) です。

---

## 1. ブランチ戦略（直列トピックブランチ運用）

- **Phase 3 以降（本開発期間）**:
  GitHub Flow を適用し、Issue（Sub-issue）ごとに最新の `main` から短命なトピックブランチを切って **1本ずつ直列に** 作業し、PR で統合します（Remote Agent では `Workspace: "inherit"` 制約のため `git worktree` による並行ブランチ展開は原則使用しません）。
  - ブランチ命名規則（小文字 kebab-case）: `feat/issue-12-zip64-parser`, `fix/issue-15-l1-bitmap-close`, `docs/issue-10-reader-spec`, `chore/setup-ci` 等。

```sh
git switch main
git pull --ff-only origin main
git switch -c feat/issue-12-zip64-parser
```

---

## 2. コミットメッセージ規約（日本語 Conventional Commits）

- **形式**: `<type>(<scope>): <日本語の要約>`
  - `type` と `scope` は英語小文字、要約と本文は日本語で記述します。
  - 主な `type`: `feat`, `fix`, `docs`, `test`, `refactor`, `perf`, `ci`, `build`, `chore`
  - 主な `scope` 例: `engine`, `worker`, `webgl`, `provider`, `storage`, `bookshelf`, `reader`, `bridge`, `diagnostics`, `specs`, `guidelines`, `skills`, `ci`
- **TDD ステップ証跡**:
  MK（実装・単体テスト）では、[docs/guidelines/testing.md](../../../docs/guidelines/testing.md#4-tdd-サイクルとコミット規約) に従い、Red・Green・Refactor の各ステップでコミットを分けて履歴に残します（※Red 時は型定義・最小スタブを置いて `pre-commit` の `typecheck` を通し、振る舞いアサーションで失敗させること）：
  - `test(engine): ZIP64 Central Directoryの1RTT切り出しテストを追加（Red）`
  - `feat(engine): ZIP64 Central Directoryの1RTT切り出し処理を実装（Green）`
  - `refactor(engine): DataView読み取りヘルパーを共通モジュールに抽出（Refactor）`

---

## 3. Pull Request 作成と Task Completion Gate（7条件）の実行手順

Phase 3 以降の PR 作業では、[.github/pull_request_template.md](../../../.github/pull_request_template.md) に沿って記載し、[docs/guidelines/workflow.md §4](../../../docs/guidelines/workflow.md#4-task-completion-gate7つの完了条件) に定められた **7条件** を順番に完遂します。

1. **ローカル静的検査・自動テスト PASS**:
   - `npm run lint:okf`, `npm run format:check`（コード変更を含む場合は `npm run typecheck`, `npm run lint`, `npm run test:coverage`［C0/C1/Functions/Lines 100%］）を実行し PASS を確認する。
2. **VRT スナップショット更新・検証 PASS**:
   - UI コンポーネント（`*.tsx` / `*.stories.tsx`）の変更時は、`npm run test:vrt:update` および `npm run test:vrt`（`Reader/*`・`WebGL/*`: 1280px/375px、その他: 768px/375px）を実行し PASS を確認する。
3. **PR 作成と Issue リンク設定**:
   - 個別 Issue / Sub-issue を完了する PR には **`Closes #N`** を記載する（途中段階の PR のみ `Refs #N` を使用）。
   - **厳守事項**: AI は `gh issue close` 等で Issue を直接クローズしたり、`gh pr review --approve` で PR を自己承認してはならない。
4. **GitHub Actions の PASS 確認**:
   - push 後、リモート上の必須ワークフロー（`quality-gate`）が PASS することを確認する（`gh pr checks <PR番号> --watch` 等）。`docs/`・`.agents/` のみ変更時はパスフィルタにより高速検査のみ実行される。
5. **独立 AI レビュー（`pr-reviewer` via `define_subagent`）の実施（対象 PR のみ）**:
   - コード・テスト・CI 変更を含む PR では、`define_subagent`（`name: "pr-reviewer"`, `enable_write_tools: true`, `system_prompt`: [.agents/agents/pr-reviewer.md](../../agents/pr-reviewer.md)）を定義の上、`invoke_subagent(TypeName: "pr-reviewer", Model: "inherit", Workspace: "inherit")` で PR レビューを実施する。
   - **スキップ対象**: Step 2 設計更新 PR（`docs/` のみ変更）や軽微なドキュメント更新のみの PR では原則スキップ可。
6. **重要度に応じた指摘是正 ＆ 収束確認（トリアージ制）**:
   - **`[P0]` / `[P1]` 指摘が 1 件以上ある場合**: ①修正コミット＆CI PASS（原因 `D` は `docs/specs/` 同時修正）、②PR 返信、③`pr-reviewer` による **Round 2+ 差分限定再レビュー**（修正コミットと該当箇所のみ確認）、④Resolved 投稿を完遂する。
   - **`[P2]` のみの場合**: 修正コミット＋CI PASS＋修正サマリーの PR 返信をもって **Round 2 省略可（Gate 6 PASS）** とする（大規模な構造・設計変更を伴う `[P2]` のみ再レビューを実施）。
   - **`[P3]` のみの場合**: **修正任意（マージブロッカーにしない）＆ Round 2 不要**。
   - **指摘 0 件 / Gate 5 スキップの場合**: Gate 6 は自動的に N/A（PASS）扱い。
7. **PR 種別に応じたマージ実行（👤 人間マージ待機 または 🤖 AI 自律マージ）**:
   - **👤 人間マージ待機とする PR**:
     - **高リスク Step 2 設計 PR**（[workflow.md §2.1.1](../../../docs/guidelines/workflow.md#211-高リスク設計変更の判定基準step-2-人間承認マージ必須条件) 該当）
     - **区分 A の Step 4 最終 IT / 親 Issue 完了 PR**（実機検証必須：Gate 1〜6 完了直後に [android-apk-distribution スキル](../android-apk-distribution/SKILL.md) で `app-debug.apk` を Drive 配置し試験項目表を提示）
     - **Milestone Step 3 最終リリース PR**（`Closes #MilestoneIssue`）
     - その他 [docs/guidelines/workflow.md §4.1](../../../docs/guidelines/workflow.md#41-ai-自律マージの停止人間エスカレーション条件) のエスカレーション条件該当時
   - **🤖 AI（Orchestrator）が自律マージする PR**:
     - **通常 Step 2 設計 PR**（§2.1.1 非該当）、**Step 3 MK Sub-issue PR**、**区分 B の Step 4 最終 IT / 親 Issue 完了 PR**（実機検証なし）、および **Milestone Step 2 是正 PR** であり、§4.1 のエスカレーション条件に該当しない場合。
     - **アクション**: `gh pr merge <PR番号> --squash --delete-branch` を実行し、`git switch main && git pull --ff-only origin main` で最新化して直ちに次工程へ進む。
