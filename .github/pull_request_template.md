## 1. 目的・背景

<!-- この PR が解決する Issue と変更の目的を簡潔に記載 -->

Closes #

## 2. 主な変更内容

-

## 3. 実行した検証（Task Completion Gate 確認）

- [ ] `npm run lint:okf` / `npm run typecheck` / `npm run lint` / `npm run format:check` PASS
- [ ] `npm run test:unit` / `npm run test:coverage`（対象ファイル C0/C1/Functions 100%）PASS
- [ ] UI/Story 変更時: `npm run test:vrt`（`Reader/*`・`WebGL/*`: 1280px/375px、その他: 768px/375px）PASS
- [ ] IT 変更・対象時: `npm run test:it`（Playwright 全シナリオ）PASS
- [ ] 独立 AI レビュー（`pr-reviewer`）実施 ＆ 指摘是正後の pr-reviewer 再確認（Round 2+）によるスレッド収束完了

---

## 4. 本 PR での不備記録（TDD Green以降 / AI レビュー / CI で検出・是正した事項）

> `docs/quality/bug-and-handover-log.md` にも同期記録すること。該当なしの場合は「なし」と記載。
> 原因分類: `L` (Logic), `S` (State), `D` (Design: **設計書同時修正必須**), `B` (Boundary), `A` (Async)

| 検出手段 | 成果物区分 (`製品コード` / `支援成果物`) | 対象箇所 | 原因 (`L`/`S`/`D`/`B`/`A`) | 概要と是正内容（原因 `D` の場合は設計書同期コミット併記） |
| :------- | :--------------------------------------: | :------- | :------------------------: | :-------------------------------------------------------- |
| -        |                    -                     | -        |             -              | なし                                                      |

## 5. 次タスク・後続 PR への申し送り事項（Handover Items: `HO-xx`）

> `docs/quality/bug-and-handover-log.md` にも同期記録すること。該当なしの場合は「なし」と記載。

| ID  | 申し送り事項の内容 | 解決先（Issue / PR / 成果物） | 完了ゲート |
| :-: | :----------------- | :---------------------------- | :--------- |
|  -  | なし               | -                             | -          |
