---
name: phase-final-review
description: "Use when orchestrating a lightweight product-focused cross-deliverable review at the end of a Mini-Release Milestone (v0.1, v0.2...); split the review among 1-2 read-only subagents without anchoring, verify findings, record on the tracking Issue, and hand off to remediation and concise retrospective."
---

# ミニリリース Milestone 軽量横断レビューのオーケストレーション手順

このスキルは、ミニリリース Milestone（`v0.1`, `v0.2` 等）の完了節目に実施する **製品コード中心の軽量横断レビューおよび振り返り（Kaizen）連携のオーケストレーション手順** を定めます。

軽量 3 段階ゲート運用およびレビューコメント集約フォーマットの正本（SSOT）は以下を参照してください：

- [docs/guidelines/workflow.md](../../../docs/guidelines/workflow.md#5-ミニリリース-milestone-と品質改善kaizenループ)
- [docs/guidelines/review-comment-format.md](../../../docs/guidelines/review-comment-format.md#5-節目横断レビューphase--ミニmilestone-完了レビューの集約形式)

---

## 1. 基本オーケストレーションモデル

- **メインセッションが Coordinator**:
  レビュー範囲を **製品コードの実バグ・メモリ/UX リスク・IT 回帰（`[P0]`/`[P1]` および実害のある `[P2]`）** に絞り、規模に応じて **1〜2 観点** の読み取り専用サブエージェント（`research`, `Workspace: "inherit"`, `Model: "inherit"`）を起動します（ドキュメント表記揺れ等の軽微な支援指摘は対象外）。
- **アンカリング防止（独立性の担保）**:
  各 reviewer サブエージェントには「対象 SHA」「参照すべき正本（`docs/specs/`, `docs/guidelines/`）」「担当観点と対象ファイル」のみを渡し、過去の指摘やメインエージェントが疑っている具体的な箇所は事前に共有しません。

---

## 2. 横断レビュー実行手順（Step 1）

1. **対象と完了条件・SHA の固定**:
   - 対象 Milestone の追跡 Issue 本文（`gh issue view <issue-number>` ※マルチモデル並行時は `--comments` を付けない）と `HEAD` SHA（`git rev-parse HEAD`）を確認する。
2. **観点の分割と読み取り専用サブエージェントの起動（1〜2 観点）**:
   - **観点 A（4層実装・メモリ/スレッド/UX 安全性・仕様契約整合）**: `src/` 配下の変更領域が `docs/specs/` の主要契約に準拠しているか（ZIP/ZIP64 境界、L1 `ImageBitmap.close()` 解放、Worker `AbortSignal`、WebGL2 `MAX_TEXTURE_SIZE`、Dexie トランザクション、Android ネイティブ安全性、フォーカス/スクロール/タッチ境界）。
   - **観点 B（結合テスト回帰保証・未解決 `HO-xx` 確認）**: `test/it/` の `SCN-01`〜 が新機能の主要導線・回帰をカバーしているか、`docs/quality/bug-and-handover-log.md` に未解消の必須 `HO-xx` が残っていないか（※小規模 Milestone では観点 A に統合し 1 観点で実施可）。

   各サブエージェントへの指示プロンプトには以下を明記する：

   ```text
   - レビュー対象 SHA: <commit-sha>
   - 参照正本: docs/guidelines/testing.md, docs/specs/
   - 担当観点と対象ファイル: <観点 A / B の範囲>
   - 対象重要度: 製品コードの実バグ・メモリ/UX リスク・IT 回帰（[P0]/[P1] および実害のある [P2]）に集中し、軽微なドキュメント表記揺れ等は除外すること
   - 制約: 読み取り専用（ファイル編集・コミット・GitHub コメント投稿は禁止）
   - 出力形式: docs/guidelines/review-comment-format.md に従い、[P0]〜[P2] の重要度と 4要素（Location, Problem, Impact, Recommendation）で報告すること
   ```

3. **メインセッションでの事実検証と下書き整理**:
   - 全サブエージェントの応答完了後、サブエージェントを終了（`manage_subagents` の `kill` / `kill_all`）し、報告された候補を実際のコードと照合して誤検知を除外する（`main` で既に CI PASS 済みのテスト一式を重複再実行する必要はない）。
4. **投稿直前（Just-in-Time）の確認・採番と投稿**:
   - `gh issue view <issue-number> --comments` で先行コメント有無を確認し、`R1-01`〜（先行があれば次番）で追跡 Issue へ投稿する（マルチモデル並行時は直後に衝突チェックし重複時のみ `PATCH` リナンバー）。

---

## 3. Step 2（指摘是正・実機検証）から Step 3（軽量レトロスペクティブ・リリース）への進行

1. **Step 2-1（指摘是正 PR 作成と AI 自律マージ）**: 全 `R1-xx` を原則 1 本の是正 PR（大規模時のみ分割）で修正し、Gate 1〜6 完遂後にメインエージェントが自律マージする。
2. **Step 2-2（Android 実機検証 APK 生成と試験項目表の提示・実機収束）**: [android-apk-distribution スキル](../android-apk-distribution/SKILL.md) に従って `gh workflow run build-android.yml --ref main -f build_type=debug` を実行し、Google Drive の `app-debug.apk`（`app-release.apk` とは分離）へ配置の上「Android 実機検証試験項目表」＋取得リンクを人間に提示する。実機不具合があれば追加是正 PR（AI 自律マージ＋APK 再配置）で収束させる。
3. **Step 3（最終リリース PR：人間マージ ＆ リリース APK 配置）**:
   - **LOC/KLOC 計測・欠陥密度・DRE・5 分類集計・`docs/quality/reports/*.md` 新規作成・正本一括 `Approved` 化は実施しない**。
   - 最終リリース PR（`Closes #Milestone承認Issue`）の本文（および追跡 Issue コメント）に **10〜20 行程度の振り返りメモ**（①今回出た主な製品バグ・実機不具合、②詰まった点・プロセス上の気づき、③次マイルストーンへの改善反映）を記載する。
   - 同一 PR で ①`testing.md` / `pr-reviewer.md` / スキルへの Kaizen 反映（1〜3 件）、②`docs/quality/bug-and-handover-log.md` の完了済み項目の整理、③`package.json`（および `package-lock.json`）の `version` 更新（`X.Y.0`）および VRT 更新を実施し、Gate 1〜6 完遂後に人間のマージを待つ（マージ後に `release.yml` が署名済み APK 付き GitHub Release を発行したら、Drive の `app-release.apk` を更新する）。
