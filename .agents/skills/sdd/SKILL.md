---
name: sdd
description: "Use when writing, updating, or validating OKF (Open Knowledge Format) specifications, guidelines, or quality documents in docs/ prior to or during implementation."
---

# Spec-Driven Development & OKF (Open Knowledge Format) Management

Use this workflow to author, update, and mechanically validate documentation in `docs/` as an **OKF (Open Knowledge Format) Knowledge Bundle**, following the canonical rules in [docs/index.md](../../../docs/index.md) and [docs/guidelines/workflow.md](../../../docs/guidelines/workflow.md).

---

## 1. Workflow

1. **Set the scope**:
   - Confirm the user's goal, target screens (`SCR-xx`), streaming/rendering engine modules (`engine/*.md`), or storage/metadata providers (`providers/*.md`), constraints, and what is out of scope. Inspect existing Canonical App Specs in `docs/specs/` first.
2. **Update Canonical App Specs Directly (`docs/specs/`)**:
   - **Canonical App Specs (`docs/specs/*.md`, `features/*.md`, `engine/*.md`, `providers/*.md`)**: In a standalone Step 2 Design Update PR (`docs(specs): ...`), update the affected Canonical App Specs directly while keeping `status: "Approved"` (always representing the latest valid system specification). Record the change summary, test plan, Sub-issue breakdown, Handover items (`HO-xx`), and Android device verification category (`区分 A` vs. `区分 B`) in the parent Issue and Design PR body.
   - **Optional Delta Spec (`docs/specs/changes/issue-XX-<slug>.md`, `type: spec-delta`)**: Only create a separate Delta Spec for very large multi-screen / multi-layer features where a standalone planning doc is genuinely helpful.
3. **Apply OKF YAML Frontmatter (No Markdown Metadata Tables)**:
   - Every `.md` file under `docs/` (except the reserved bundle index `docs/index.md`) must begin with an OKF YAML frontmatter block as defined in [docs/index.md §4](../../../docs/index.md#4-okfopen-knowledge-formatyaml-フロントマター規約):
     - Required fields: `type`, `title`, `description`, `status`, `updated` (`"YYYY-MM-DD"`), `tags`, `related_specs`, `related_tests` (plus `issue: "#N"` for `spec-delta`).
     - **Quote strings containing colons or symbols**: Always enclose values in double quotes (`"..."`) if they contain `: ` (e.g. `title: "仮想本棚画面仕様書（SCR-01: Bookshelf）"`), `#` (e.g. `status: "Review (#50)"`), or YAML reserved characters to prevent YAML syntax parsing errors.
   - Never place legacy Markdown metadata tables at the top of the document body.
4. **Describe observable behavior & contracts**:
   - Define verifiable Acceptance Criteria (`AC-xx`), Screen Transitions (`TR-xx`), interface / Worker RPC / Dexie.js schema changes, component responsibilities (parent vs. child), and UT/VRT/IT test perspectives.
5. **Resolve material ambiguity (Open Questions)**:
   - Never invent unspoken product rules. Ask the user with clear options when edge cases, error recovery, memory budgets, or UI behaviors are ambiguous.
6. **Keep specifications in sync**:
   - If implementation or testing reveals a design flaw (defect cause `D`), update the corresponding Canonical App Specs in `docs/specs/` in the same PR.
   - If an optional Delta Spec was created in `docs/specs/changes/`, update its frontmatter `status` to `"Completed (Archived)"` and move it to `docs/specs/changes/archive/` in the final parent-closing PR.
7. **Run Mechanical OKF Validation (Mandatory)**:
   - After creating or editing any file in `docs/`, always run the bundled validator script before committing or opening a PR:
     ```sh
     npm run lint:okf
     # (runs: node .agents/skills/sdd/scripts/validate-okf.mjs)
     ```
   - Fix any reported frontmatter, taxonomy, status lifecycle, or broken link errors until the validator exits with `0`.
