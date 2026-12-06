## 1. 目的・背景

<!-- この PR が解決する Issue と変更の目的を簡潔に記載 -->

Closes #

## 2. 主な変更内容

-

## 3. 実行した検証（Task Completion Gate 確認）

- [ ] `npm run lint:okf` / `npm run format:check` PASS
- [ ] コード変更時: `npm run typecheck` / `npm run lint` / `npm run test:coverage`（C0/C1/Functions 100%）PASS
- [ ] UI/Story 変更時: `npm run test:vrt`（`Reader/*`・`WebGL/*`: 1280px/375px、その他: 768px/375px）PASS
- [ ] IT 変更・対象時: `npm run test:it`（Playwright 全シナリオ）PASS
- [ ] 独立 AI レビュー（`pr-reviewer`）実施＆収束（`[P0]`/`[P1]` は Round 2 確認済み、docs のみ PR はスキップ可）

---

## 4. 製品バグ記録・申し送り（該当時のみ）

> 製品コードの実バグ（`[P0]`/`[P1]`・CI/IT 失敗・実機不具合）または後続申し送り（`HO-xx`）がある場合のみ記載し、`docs/quality/bug-and-handover-log.md` へ同期する（軽微指摘のみの場合は「なし」）。

- **製品バグ（原因 `L`/`S`/`D`/`B`/`A`）**: なし
- **申し送り（`HO-xx`）**: なし
