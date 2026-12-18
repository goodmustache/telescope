# Repository guard and untrusted-value catch-up

## Context

sf2e-schema and sf2e-data harden their scripts, hooks and CI against untrusted values and against forbidden files reaching history. Telescope still has the earlier versions: a tree-only `repo-guard.mjs`, a regex-based Claude hook, no git hooks, unescaped log output, child processes and configs that inherit the environment, and tests that read the working tree. Release automation (the next change) builds on this, so the catch-up lands first.

## Requirement IDs

- **Added:** REPO-001 (no PDFs or `raw/` in the tree or in any commit CI sees), REPO-002 (legal files and notices), REPO-003 (local hooks), REPO-004 (workflow hygiene and ASCII YAML), RELEASE-009 (regexes and log escaping), RELEASE-010 (child-process environments and env reads).
- **Changed / removed:** none.

The IDs match the sibling repos (REPO-001/003 are SCHEMA-006/007 and DATA-006/022; RELEASE-009/010 keep their numbers), so the shared scans cite the same IDs.

## Approach

| Decision                | Chosen                                                                                                                                                                 | Rejected                                                                     |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| Source of the code      | Port sf2e-data's `cli.mjs`, `repo-guard.mjs`, `.githooks/*`, `guard-git.mjs`, `setup-claude.sh` and the test helpers, with each difference listed in a copy-diff table | Rewriting: the siblings needed four review rounds to close guard bypasses    |
| Guard model             | Check the outcome: git hooks plus CI running the base commit's guard on every commit; the Claude hook is best-effort and fails closed                                  | Parsing shell text (bypassable)                                              |
| Scan scope              | `scripts/`, `tests/`, `.claude/hooks/`, `apps/web/e2e/`, `apps/web/*.ts` and package tests                                                                             | Tests only, as in the siblings: telescope's configs read the environment too |
| Env reads outside tests | An exact allowlist (`BASE_PATH`, `CI`, `CLAUDE_PROJECT_DIR`, `PATH`, `HOME`) and exact-string flag checks                                                              | Truthiness (`CI=false` counted as true)                                      |
| Copied files            | Listed in `.prettierignore`, SPDX header kept, typing fixes for this repo's `tsconfig`                                                                                 | Reformatting copies (makes the copy diff unreadable)                         |

## Goals and non-goals

- **Goals:** every finding class the siblings fixed (L1–L11 in the plan's ledger) is absent from telescope's existing code, proved by a scan or a test with a mutant it kills.
- **Non-goals:** release automation, Pages, the app's build inputs (next change); the sibling follow-ups listed in the plan.
