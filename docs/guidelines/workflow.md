---
type: guideline
title: "開発プロセス・ワークフロー標準（SSOT）"
description: "ハイブリッド進行モデル、Issue駆動マイクロ・ウォーターフォール（Step 2 高リスク判定と通常設計のAI自律進行）、Android実機検証の実施判断・試験項目提示ルール、重要度トリアージ付きTask Completion Gate 7条件、および軽量Milestoneレトロスペクティブ＆Kaizen運用の正本。"
status: "Approved"
updated: "2026-12-06"
tags:
  [
    workflow,
    micro-waterfall,
    gate,
    okf,
    kaizen,
    auto-merge,
    device-verification,
    versioning,
    release,
  ]
related_specs:
  - docs/index.md
  - docs/guidelines/testing.md
  - docs/guidelines/review-comment-format.md
related_tests: []
---

# 開発プロセス・ワークフロー標準（SSOT）

本ドキュメントは、ExLibris（`ex-libris`）プロジェクトにおける開発フェーズ進行、Issue 駆動マイクロ・ウォーターフォール、OKF フロントマターによる成果物ステータス管理、および完了ゲート（Task Completion Gate）の正本（Single Source of Truth）です。

---

## 1. 全体進行モデル（ハイブリッド進行）

プロジェクトのフェーズに応じて、スピードと品質ガバナンスのバランスを最適化したハイブリッド進行を採用します。

| フェーズ      | 名称・目的                                                                                                                              | 進行・コミット方式                                                                                     |
| :------------ | :-------------------------------------------------------------------------------------------------------------------------------------- | :----------------------------------------------------------------------------------------------------- |
| **Phase 1**   | **AI開発基盤＆テスト/CIハーネス構築**<br>（`.agents/`, `AGENTS.md`, `docs/`, Vite+React+Vitest+Storybook+Playwright+Capacitor+CI 構築） | 人間と対話しながら `main` ブランチ（または初期セットアップ PR）で迅速に構築                            |
| **Phase 2**   | **コア仕様の深掘り・全体骨格設計**<br>（`docs/specs/` 初期正本4冊の策定・`Approved (Phase 2)` 合意）                                    | 人間と対話しながらスピーディに合意形成（合意後 `Approved (Phase 2)` 化）                               |
| **Phase 3**   | **PoC（Walking Skeleton）**<br>（ZIP Range解析→Worker→生WebGL2描画の最小垂直スライス実証）                                              | **GitHub Issue ＋ PR ＋ 独立AIレビュー（`pr-reviewer`）＋ Task Completion Gate（7条件）** を実地検証   |
| **Phase 4〜** | **本開発（イテレーティブ開発）**<br>（PoC基盤を進化継承し、要望単位で機能開発）                                                         | 要望（親Issue）単位の **Issue駆動マイクロ・ウォーターフォール** ＋ **ミニリリース Milestone 振り返り** |

---

## 2. Issue駆動マイクロ・ウォーターフォール（Phase 4 以降の標準サイクル）

要望（親 Issue）に対して、いきなりプロダクションコードを実装してはなりません。1つの要望（Feature / User Story）ごとに、以下の段階的パイプラインを回します。

```mermaid
flowchart LR
    Step1["<b>1. 要望分析・質問</b><br>既存正本調査<br>👤 Open Questions解消・方針合意"]
    Step2["<b>2. 設計更新 PR (単独PR)</b><br>正本 <code>docs/specs/</code> 直接更新<br>＋ 実機検証タイミング判断<br>🤖 通常: AI自律マージ / 👤 高リスク: 人間承認"]
    Step3["<b>3. MK PR (TDD実装・UT・VRT)</b><br>小〜中規模は1〜2 PRに集約<br>🤖 <b>Gate 1〜6 完遂で AI 自律マージ</b>"]
    Step4["<b>4. IT PR (全体回帰・完了)</b><br>Playwright <code>SCN-xx</code> 進化<br>🤖 区分B: AI自律マージ<br>👤 区分A: 📱実機検証＆人間承認"]

    Step1 --> Step2 --> Step3 --> Step4
```

### 2.1 各ステップの進行規律

1. **Step 1: 要望分析と未確定事項（Open Questions）の確認【👤 人間と方針合意】**:
   - 親 Issue の背景・目的を確認し、既存の App 全体正本（`docs/specs/*.md`, `features/*.md`, `engine/*.md`, `providers/*.md`）とコードベースを調査する。
   - エッジケース、エラー時の振る舞い、メモリ予算・境界値、UI 状態などで未確定事項があれば、推測で決め打ちせず人間に質問して方針を合意する。
2. **Step 2: 設計更新 PR（単独 PR によるトレーサビリティ確保）【🤖 通常は AI 自律マージ / 👤 高リスクのみ人間承認】**:
   - **① App 全体正本の直接更新（原則 1 層管理）**: 影響を受ける App 全体正本（`requirements.md`, `architecture.md`, `db-schema.md`, `screen-transitions.md`, `features/*.md`, `engine/*.md`, `providers/*.md`）を直接最新仕様へ更新する。変更背景・テスト計画・Sub-issue 分割・申し送り計画は **親 Issue 本文および設計 PR 本文** に記載する（`docs/specs/changes/` の差分仕様ファイル作成は、複数画面・複数層にまたがる超大規模設計時のみ任意とする）。
   - **② Android 実機検証の実施粒度（区分 A: 親 Issue 単位 vs. 区分 B: Milestone 一括）の判断と記載**:
     - §2.2 の基準に従い判断し、判断結果と実機検証観点を ①親 Issue 本文の進行チェックリスト、②`docs/quality/bug-and-handover-log.md` の `HO-xx` 完了ゲート欄の **2 箇所** に記載する。
   - **③ 単独 PR の軽量運用とリスク別マージ権限**:
     - 設計変更の履歴・差分が実装コードと混ざらないよう、**Step 2 は単独 PR（`docs(specs): ...`, `Refs #親Issue番号`）** として作成する（CI パスフィルタにより `docs/` のみ変更時は `lint:okf` と `format:check` のみ高速実行される）。
     - 設計 PR 単体での独立 AI レビュー（`pr-reviewer`）は **原則スキップ** とする（実装時の MK PR で仕様とコードの整合性を照合する）。
     - **§2.1.1 高リスク設計変更の判定基準** に該当する場合は **👤 人間の承認・マージ** を待つ。いずれにも該当しない通常設計変更は、CI PASS 後に **🤖 AI（Orchestrator）が自律マージ** して直ちに Step 3 へ進む。

#### 2.1.1 高リスク設計変更の判定基準（Step 2 人間承認・マージ必須条件）

以下の **いずれか 1 つ以上** に該当する設計変更は「高リスク」と判定し、Step 2 設計 PR を必ず人間の承認・マージ待ちとする：

1. **DB・永続データの変更**: Dexie.js のスキーマバージョンアップ・マイグレーション、テーブル/インデックスの追加・変更・削除、または `appDataFolder` 同期 JSON スキーマの互換性に影響する変更。
2. **外部 API・セキュリティ境界の変更**: 新規外部 API・通信先ドメインの追加、OAuth スコープ・認証/トークン管理・`CapacitorHttp` 境界の変更。
3. **Android ネイティブ・権限・依存パッケージの変更**: `AndroidManifest.xml` の権限追加、Java/Capacitor プラグインの新設・変更、新規 npm/Gradle パッケージ導入。
4. **主要 UX・既存仕様の大きな変更**: Step 1 の合意範囲を超える画面遷移（`SCR-xx`/`TR-xx`）の新設・削除、または既存機能の破壊的変更。
5. **ワークフロー・ガバナンス・CI 定義の変更**: `AGENTS.md`, `.agents/**`, `docs/guidelines/**`, `.github/workflows/**` の変更。

6. **Step 3: MK（TDD実装・単体テスト・VRT）【🤖 Gate 1〜6 完遂で AI 自律マージ】**:
   - [docs/guidelines/testing.md](testing.md) に従い TDD（Red → Green → Refactor）で実装する。
   - **PR 分割粒度**: 小〜中規模の要望は **1〜2 PR（実装＋UT＋VRT、小規模なら IT まで一括可）** に集約し、過度な細分化による CI / レビュー重複を避ける。大規模機能のみ層別（ロジック層 / UI・VRT 層 / Page 結合層）に分割する。
   - 実装中に設計の不備・矛盾（原因分類 `D`）を発見した場合は、コードのみを修正せず、**同一 PR 内で `docs/specs/` の該当正本も同時修正** する。
   - MK Sub-issue PR（`Closes #Sub-issue番号`）が §4 の Task Completion Gate 条件 1〜6 を満たし、**§4.1 の人間エスカレーション条件に該当しない場合、メインエージェント（Orchestrator）は `gh pr merge --squash --delete-branch` で自律マージ** し、直ちに次工程へ進む。
7. **Step 4: IT（結合テスト・全体回帰保証）・実機検証（区分 A のみ）・親 Issue 完了**:
   - Playwright 実ブラウザ結合テスト（`SCN-01`〜）を最新仕様に合わせて更新・追加し、過去機能を含め全シナリオ 100% PASS を確認する（小規模改修では MK PR に同梱可）。
   - 任意で `docs/specs/changes/issue-XX-*.md` を作成した場合は、最終 PR 内で `status: "Completed (Archived)"` として `docs/specs/changes/archive/` へ `git mv` する。
   - **区分 A（親 Issue 単位で実機検証あり）**: 最終 PR（`Closes #親Issue番号`）が Gate 1〜6 を通過した段階で、AI は `build-android.yml` (`debug`) を起動して Google Drive の `app-debug.apk` を更新し、**構造化された「Android 実機検証試験項目表」** を提示して **👤 人間の実機確認・マージを待つ**。
   - **区分 B（実機検証なし / Milestone 一括）**: 最終 PR（`Closes #親Issue番号`）が Gate 1〜6 を通過し、かつ §4.1 のエスカレーション条件に該当しない場合、**🤖 AI（Orchestrator）が自律マージして親 Issue をクローズ** してよい。

### 2.2 Android 実機検証の実施判断基準と試験項目表フォーマット

| 区分                                                  | 判断基準（Step 2 設計時に判定）                                                                                                                                                                                                                                                                                                                                                                                           | `HO-xx` 完了ゲート      | 試験項目表の提示タイミング                                                                                             |
| :---------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | :---------------------- | :--------------------------------------------------------------------------------------------------------------------- |
| **A. 親 Issue 単位で実機検証を実施**                  | 以下の **いずれか 1 つ以上** に該当し、実機での検証観点が複数見込まれる場合：<br>1. Android ネイティブ層（Java / Capacitor Plugin / Google OAuth / OS 権限・インテント）の新設・変更<br>2. WebGL2 シェーダー描画（モアレ・`MAX_TEXTURE_SIZE`）、高解像度画像 VRAM 制御（`ImageBitmap.close()`）、または 60fps スワイプ・ピンチズーム・音量キー等の物理操作を伴う変更<br>3. 実機検証項目が目安 **3 項目以上** 発生する場合 | `親 Issue #XX 完了前`   | **親 Issue の最終 PR（`Closes #親Issue`）が Gate 1〜6 を通過した直後**（人間の最終マージ前）                           |
| **B. Milestone 最終レビュー後に一括で実機検証を実施** | 上記 A に該当しない場合（純粋な ZIP/ファイル名/書誌パーサーロジック、Dexie.js クエリ、標準的な本棚 Web UI コンポーネント変更など、UT / Storybook VRT / Playwright IT で十分に担保でき、実機確認が軽微なスモーク確認に留まる場合）                                                                                                                                                                                         | `Milestone v0.X 完了前` | **Milestone Step 2（横断レビュー指摘是正 PR）を AI が自律マージした直後**（Milestone Step 3 振り返り・最終承認 PR 前） |

- **実機検証試験項目表およびクラウド APK の提示・Google Drive 自動配置ルール（PCレス Remote Agent 運用）**:
  1. 開発中の実機検証ゲート到達時に、AI が対象ブランチに対して `gh workflow run build-android.yml --ref <branch> -f build_type=debug` を自動実行し、完了した Artifact（`ex-libris-debug-apk`）をダウンロード・展開して Google Drive 上の **開発検証用 `app-debug.apk`（正式リリース用 `app-release.apk` とは別ファイルで分離維持）** へ自動上書き配置（[android-apk-distribution スキル](../../.agents/skills/android-apk-distribution/SKILL.md) 準拠）した上で、取得リンクを添えて提示する。
  2. **検証対象の `HO-xx` / Issue 番号とビルド対象ブランチ（または SHA）** を明記する。
  3. **カテゴリ別の試験項目表**（`項番` / `確認項目` / `具体的な操作手順` / `期待される結果（OK条件）`）および **効率的な一筆書き確認ルート** を記載し、境界検証用テストファイルが必要な場合は [test/fixtures/manual/](../../test/fixtures/manual/README.md) へ登録・管理した上で Google Drive 共有（または案内）を行う（異常発生時はアプリ内診断ログの1タップコピー結果をチャットへ共有して解析する）。

---

## 3. 成果物ステータス管理（OKF YAML フロントマター `status`）

`docs/specs/` 配下の設計ドキュメントは、各ファイル先頭の YAML フロントマター内の `status` フィールドで管理します（詳細は [docs/index.md](../index.md#4-okfopen-knowledge-formatyaml-フロントマター規約) 参照）。

- **原則**: App 全体正本は **常に最新が有効（`status: "Approved"`）** として運用し、Step 2 ごとの `"Review (#N)"` 往復や Milestone 完了時の一括書き換えは不要とする。
- 高リスク設計 PR で人間レビュー待ちであることを明示したい場合や、任意作成した差分仕様（`docs/specs/changes/`）をアーカイブする場合のみ、以下の状態値を使用してよい：

| 状態            | `status` 表記例                     | 意味・用途                                                              |
| :-------------- | :---------------------------------- | :---------------------------------------------------------------------- |
| **`Approved`**  | `Approved` / `"Approved (Phase 2)"` | 有効な正本ドキュメント（通常運用の標準値）                              |
| **`Draft`**     | `Draft`                             | 初期ドラフト・検討中                                                    |
| **`Review`**    | `"Review (#12)"`                    | 高リスク設計 PR 等で人間レビュー待ちを明示する場合（任意）              |
| **`Completed`** | `"Completed (Archived)"`            | `docs/specs/changes/archive/` や `docs/quality/archive/` のアーカイブ済 |

---

## 4. Task Completion Gate（7つの完了条件）

Phase 3 以降のすべての PR 作業において、**PR を作成しただけで作業完了と報告してはなりません**。以下の7条件を順番に完遂します。

1. **静的検査・自動テスト PASS**:
   - `npm run lint:okf`, `npm run format:check`、およびコード変更を含む場合は `npm run typecheck`, `npm run lint`, `npm run test:coverage`（C0/C1/Functions/Lines 100%）がすべて PASS していること。
2. **VRT 整合性 PASS**:
   - UI コンポーネント（`*.tsx` / `*.stories.tsx`）を追加・変更した場合、`npm run test:vrt:update` でスナップショット（`Reader/*`・`WebGL/*`: 1280px/375px、その他: 768px/375px）を更新し、`npm run test:vrt` が PASS していること。
3. **PR 作成と Issue 連動設定**:
   - PR 本文に目的・変更内容・検証結果・不備/申し送り記録（該当時）を記載し、原則として `Closes #N` を設定すること（複数 PR に分割する途中段階のみ `Refs #N` を使用）。
   - **AI による Issue の直接クローズ（`gh issue close` 等）や `gh pr review --approve` による自己承認は厳禁**。
4. **GitHub Actions PASS**:
   - リモート上の必須 CI ワークフロー（`quality-gate`）が PASS していること（`docs/`・`.agents/` のみ変更時はパスフィルタにより高速検査のみ実行）。
5. **独立 AI レビューの実施（対象 PR のみ）**:
   - コード・テスト・CI 変更を含む PR では、実装担当とは独立したサブエージェントコンテキスト（`define_subagent` による [pr-reviewer](../../.agents/agents/pr-reviewer.md)）でレビューを実施し、[docs/guidelines/review-comment-format.md](review-comment-format.md) 準拠のコメントを PR に記録する。
   - **スキップ対象**: Step 2 設計更新 PR（`docs/` のみ変更）および軽微なドキュメント更新のみの PR では、独立 `pr-reviewer` は **原則スキップ可** とする。
   - `pr-reviewer` はすでに CI / ローカルで PASS 済みのコマンド（`vitest`, `vrt`, `lint` 等）を重複実行せず、仕様整合・エッジケース・バグ検証に専念する。
6. **重要度に応じた指摘是正 ＆ 収束確認（トリアージ制）**:
   - 独立 AI レビュー（Round 1）の指摘重要度に応じて、以下の通り収束させる：
     - **`[P0]` / `[P1]` 指摘が 1 件以上ある場合**: ①修正コミット＆CI PASS、②PR 返信、③`pr-reviewer` による **Round 2+ 差分限定再レビュー**（修正コミットと該当箇所のみ確認）、④Resolved 投稿を完遂する。
     - **`[P2]` のみの場合**: 修正コミット＋CI PASS＋修正内容の PR 返信をもって **Round 2 再レビュー省略可（Gate 6 PASS）** とする（ただし大規模な構造変更・設計変更を伴う `[P2]` のみ再レビューを実施）。
     - **`[P3]` のみの場合**: **修正任意（マージブロッカーにしない）＆ Round 2 不要**。
     - **指摘 0 件 / Gate 5 スキップの場合**: Gate 6 は自動的に N/A（PASS）扱いとする。
7. **PR 種別に応じたマージ完了（👤 人間承認・マージ待機 または 🤖 AI 自律マージ）**:

| PR 種別                                                                                          |        マージ権限         | 完了アクション                                                                                                                                                                                              |
| :----------------------------------------------------------------------------------------------- | :-----------------------: | :---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **① Step 2: 通常設計更新 PR**（`Refs #親Issue`、§2.1.1 非該当）                                  | **🤖 AI（Orchestrator）** | CI PASS 後、`gh pr merge --squash --delete-branch` で自律マージし、直ちに Step 3 へ進む。                                                                                                                   |
| **② Step 2: 高リスク設計更新 PR**（`Refs #親Issue`、§2.1.1 該当）                                |        **👤 人間**        | CI PASS 後に人間に報告し、人間の承認・マージを待つ（入口ゲート）。                                                                                                                                          |
| **③ Step 3: MK Sub-issue PR**（`Closes #Sub-issue`）                                             | **🤖 AI（Orchestrator）** | Gate 1〜6 完遂かつ §4.1 非該当を確認の上、自律マージし、直ちに次工程へ進む。                                                                                                                                |
| **④ Step 4: 最終 IT / 親 Issue 完了 PR（区分 B：実機検証なし）**（`Closes #親Issue`）            | **🤖 AI（Orchestrator）** | Gate 1〜6 完遂かつ §4.1 非該当を確認の上、自律マージして親 Issue をクローズする。                                                                                                                           |
| **⑤ Step 4: 最終 IT / 親 Issue 完了 PR（区分 A：実機検証あり）**（`Closes #親Issue`）            |        **👤 人間**        | Gate 1〜6 完了直後に `build-android.yml` `debug` を自動起動して Google Drive `app-debug.apk` を更新し、取得リンクと「Android 実機検証試験項目表」を提示して人間の実機確認・マージを待つ。                   |
| **⑥ Milestone Step 2: 横断レビュー指摘是正 PR**（`Closes #Sub-issue` / 実機不具合是正含む）      | **🤖 AI（Orchestrator）** | Gate 1〜6 完遂かつ §4.1 非該当を確認の上、自律マージし、`build-android.yml` `debug` → Drive `app-debug.apk` 更新＆試験項目表を提示する。                                                                    |
| **⑦ Milestone Step 3: 軽量振り返り・Kaizen・バージョン更新・最終承認 PR**（`Closes #Milestone`） |        **👤 人間**        | 横断レビュー是正と実機検証の収束後、振り返りメモ・Kaizen 反映・台帳整理・`package.json` `version` 更新（`X.Y.0`）を行い、人間の最終承認・マージ（および `release.yml` 後の `app-release.apk` 配置）を待つ。 |

### 4.1 AI 自律マージの停止（人間エスカレーション）条件

以下のいずれか 1 つ以上に該当する場合は自律マージを停止し、人間に報告して承認・マージを仰がなければなりません：

1. **高リスク設計・外部契約の変更（§2.1.1 該当）**: DB スキーマ/同期 JSON の互換性変更、外部 API/OAuth/セキュリティ境界変更、Android ネイティブ/権限/新規パッケージ追加、または Step 1 合意を超える破壊的 UX 変更。
2. **ワークフロー・ガバナンス・CI 定義・リリースバージョンの変更**: `AGENTS.md`, `.agents/**`, `docs/guidelines/*.md`, `.github/workflows/*.yml`, `package.json` の `version` 更新。
3. **独立 AI レビューの未収束**: `[P0]`/`[P1]` 指摘が 3 ラウンド以上収束しない、またはトレードオフ判断が割れた場合。
4. **実機検証ゲートを伴う最終 PR**: 区分 A の親 Issue 完了 PR（実機検証必須）および Milestone Step 3 最終承認 PR。

---

## 5. ミニリリース Milestone と品質改善（Kaizen）ループ

Phase 4 以降は、直近の要望（親 Issue）を 3〜5 件程度束ねた **「ミニリリース Milestone（`v0.1`, `v0.2` 等）」** を設定し、節目に以下の **軽量 3 段階ゲート** で横断点検・実機検証・振り返り（Kaizen）・リリースを実施します。

1. **Step 1: 軽量横断レビュー（`phase-final-review`）【👤 人間がキック】**:
   - 読み取り専用サブエージェント（`research`、規模に応じて 1〜2 観点に圧縮可）を用いて、**製品コードの実バグ・メモリ/UX リスク・IT 回帰（`[P0]`/`[P1]` および実害のある `[P2]`）** を中心に横断検証し、Milestone 承認 Issue に Round 1 結果をコメント記録する（ドキュメント表記揺れ等の軽微な支援指摘は対象外）。
   - マルチモデル並行起動時は、投稿直前のフェッチ採番＋衝突検知リナンバー（[review-comment-format.md §5.1](review-comment-format.md#5-節目横断レビューphase--ミニmilestone-完了レビューの集約形式)）に従う。
2. **Step 2: 横断レビュー指摘是正 PR ＆ Android 実機検証【🤖 是正 PR は AI 自律マージ → 📱 クラウド APK による人間実機検証】**:
   - 全 `R1-xx` を原則 1 本の是正 PR（大規模時のみ分割）で修正し、Gate 1〜6 完遂後に AI が自律マージする。
   - 直後に `build-android.yml` (`debug`) を実行し、展開した `app-debug.apk` を Google Drive 上の検証用ファイル（`app-release.apk` とは分離）へ自動配置（[android-apk-distribution スキル](../../.agents/skills/android-apk-distribution/SKILL.md) 準拠）した上で「Android 実機検証試験項目表」＋取得リンクを提示する。実機不具合があれば追加是正 PR（AI 自律マージ＋APK 再配置）で未解決 `HO-xx` が 0 件となるまで収束させる。
3. **Step 3: 軽量レトロスペクティブ（Kaizen）・台帳整理・バージョン更新と Milestone 最終承認【👤 人間承認・マージ】**:
   - **定量レポート（LOC/KLOC・欠陥密度・DRE・5 分類集計・`docs/quality/reports/*.md` 新規作成）や正本一括 `Approved` 化は実施しない**。
   - 最終リリース PR（`Closes #Milestone承認Issue`）の本文（および Milestone 承認 Issue コメント）に **10〜20 行程度の振り返りメモ**（①今回出た主な製品バグ・実機不具合、②詰まった点・プロセス上の気づき、③次マイルストーンへの改善反映）を記録する。
   - 同一 PR で ①[testing.md](testing.md) や [pr-reviewer.md](../../.agents/agents/pr-reviewer.md) / スキルへの Kaizen 反映（1〜3 件）、②[bug-and-handover-log.md](../quality/bug-and-handover-log.md) の完了済み項目の整理、③`package.json`（および `package-lock.json`）の `version` 更新（`X.Y.0`）を実施し、人間のマージをもって完了する。

### 5.1 バージョン採番（SemVer）と Git Tag / 署名済み APK 付き GitHub Release 自動化ルール

1. **Milestone（`vX.Y`）とリリースバージョン（`X.Y.Z`）の連動**:
   - `MINOR`（`X.Y.0`）は Milestone（`vX.Y`）完了と 1対1 で連動させ、Milestone Step 3 最終承認 PR でのみ更新する（初期開発中は `0.0.0` → `v0.1` 完了時に `0.1.0`）。
   - `PATCH`（`X.Y.Z`）は Milestone 間の緊急 Hotfix 専用とする（人間マージ必須）。
   - メタデータ値（`package.json` `version` / `APP_VERSION` / Android `versionName`）は `v` なし（例: `0.1.0`）、UI 表示（`ExLibris v0.1.0`）・Git Tag・GitHub Release は `v` あり（例: `v0.1.0`）とする。
2. **`package.json` への SSOT 一本化**:
   - アプリバージョンの正本は `package.json` の `"version"` 1箇所のみとし、Web 定数（`src/shared/constants/app.ts`）および Android Gradle（`android/app/build.gradle`）が動的参照する。
3. **Git Tag / 署名済み APK 付き GitHub Release の自動発行と Google Drive リリース配置**:
   - `.github/workflows/release.yml` により、`main` ブランチへ `package.json` の変更がマージされた際、署名済み APK（`ex-libris-vX.Y.Z.apk`）をビルドした上で、タグ `vX.Y.Z` と APK 添付済み GitHub Release（`--generate-notes` 付き）を自動発行する。
   - リリース発行完了後、AI は [android-apk-distribution スキル](../../.agents/skills/android-apk-distribution/SKILL.md) に従って `ex-libris-vX.Y.Z.apk` を取得し、Google Drive 上の **リリース専用 `app-release.apk`**（開発用の `app-debug.apk` とは別ファイル）へ上書き配置する。
