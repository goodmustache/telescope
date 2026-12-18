# Adopt the guard-git subtree (wave 3) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** telescope (#18), sf2e-schema (#22) and sf2e-data (#23) each run guard-git `v0.1.0` from a `guard-git/` subtree, with their own copies removed, and one pull request per host.

**Architecture:** Three host tracks run in parallel, one worktree each. Within a track, the commits come in a fixed order, so that no Claude commit ever needs a hook that HEAD no longer has:

1. The maintainer's signed `subtree add`.
2. Claude's commit of everything outside the protected files.
3. The maintainer's hand commit of the switch, from a patch Claude prepares and verifies.

**Tech Stack:** Bun 1.4.5, vitest, Oxlint, TypeScript 7, git 2.56 (`git subtree -S`), GitHub Actions.

**Spec:** `docs/superpowers/specs/2026-12-07-guard-git-subtree-design.md` (telescope). Issues: telescope#18, #22, #23.

## Global Constraints

- **The subtree:**
  - prefix `guard-git/`, from `https://github.com/goodmustache/guard-git` tag `v0.1.0`, added with `--squash`;
  - nothing under `guard-git/` is edited in a host;
  - never run `bun install` inside it.
- **Host contract:**
  - `scripts/repo-guard.mjs` imports `forbidden` from `../guard-git/forbidden.mjs` and keeps its legal checks, `--staged` and `--commits`;
  - `scripts/cli.mjs` re-exports `escapeForLog` and `errorForLog` from `../guard-git/log.mjs`, and `scripts/cli.d.mts` does the same from `../guard-git/log.d.mts`;
  - `scripts/setup-claude.sh` sets `core.hooksPath` to `guard-git/githooks`;
  - `.claude/settings.json`'s PreToolUse command runs `"${CLAUDE_PROJECT_DIR}/guard-git/guard-git.mjs"` with today's `env -u … bun …` form;
  - the "ask before editing" rules name `guard-git/**` in place of `.claude/hooks/guard-git.mjs` and `.githooks/**`.
- **Removed:**
  - `.githooks/` and `.claude/hooks/guard-git.mjs`;
  - the host tests that moved to guard-git: the hook, the githooks' Bun env, the guard-git rows of log-escape, and `forbidden`'s rows.
  - The host keeps repo-guard's `--staged`, `--commits` and legal tests, setup-claude, the workflow tests and the smoke test.
- **CI gate:** `git archive "$base" scripts/repo-guard.mjs scripts/cli.mjs guard-git/forbidden.mjs guard-git/log.mjs`. On the adoption pull request the base has no `guard-git/`, so the existing fallback runs once.
- **Drift check:** `scripts/guard-git-drift.mjs` exits non-zero unless all three hold:
  - the newest commit with `git-subtree-dir: guard-git` has a `git-subtree-split: <sha>` trailer;
  - that commit's tree, fetched from the remote, equals `HEAD:guard-git`;
  - the commit is reachable from a `v*` tag.

  Remote: the `--remote <url>` argument, default `https://github.com/goodmustache/guard-git`. CI runs it in its own step.

- **Exclusions:** each host excludes `guard-git/` from:
  - Oxlint (`ignorePatterns`) and `tsc` (outside `include`, except through `scripts/cli.d.mts`);
  - Prettier, where the host runs it;
  - `scripts/spec-check.mjs` (GUARD IDs aren't host IDs);
  - the host scans: regexp, env, log-escape, working-copy, source, and telescope's lint population.
- **Spec IDs:**

  | Host        | IDs                                        |
  | ----------- | ------------------------------------------ |
  | telescope   | REPO-001 (the gate), REPO-003, RELEASE-009 |
  | sf2e-schema | SCHEMA-006, SCHEMA-007, RELEASE-009        |
  | sf2e-data   | DATA-006, DATA-021, DATA-022, RELEASE-009  |

  Each host's hooks requirement says the hooks are guard-git at the tag the last subtree squash names, and links guard-git's `docs/spec.md`. The drift check gets a new ID in each host's hooks spec file.

- **Commits:**
  - Claude: `git commit --no-gpg-sign` with "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>", after `bun scripts/repo-guard.mjs`.
  - Claude never commits `.claude/settings.json`, `.claude/hooks/`, `.githooks/`, `scripts/repo-guard.mjs`, `scripts/cli.mjs` or `scripts/cli.d.mts`.
  - The old hook refuses any commit while those files differ from HEAD, or once HEAD has no `.githooks`.
- **Signing:**
  - The maintainer makes commits 1 and 3 with `-S`.
  - Before commit 3, they sign commit 2 with `git rebase --force-rebase --gpg-sign <commit-1>`.
  - Never rebase across commit 1 (no `--rebase-merges`; a plain rebase would flatten the squash and its trailers).
- **After merge:** the maintainer runs `scripts/setup-claude.sh` in each main checkout. Until then, `core.hooksPath` stays `.githooks`, which all worktrees share.

## Review Focus

1. **Release tooling that runs host scripts from a copy.** Anything that extracts `scripts/cli.mjs` without `guard-git/log.mjs` breaks:
   - Each host's Task 2 greps `.github/` and `scripts/` for `git archive`, `cp` and `tar` of `scripts/`, and fixes and tests each hit.
   - Known hit: the gate. sf2e-schema's release tarball lists explicit paths, so it's unaffected.
2. **Host spec-check and scans walking into `guard-git/`.**
   - GUARD IDs would be flagged "referenced but not defined".
   - Task 2's red step is the host suite run right after commit 1.
3. **The drift check:**
   - on a clean subtree → 0;
   - an edited file under `guard-git/` → non-zero;
   - a squash of an untagged upstream commit → non-zero;
   - no `git-subtree-dir` commit → non-zero;
   - an unreachable remote → non-zero.

   Each is a test against a local `file://` upstream in a temp dir.

4. **A PDF commit is still refused end to end.** The Task 3 smoke test, in a temp clone with `setup-claude.sh` run:
   - pre-commit refuses a staged `x.pdf`;
   - `guard-git/guard-git.mjs` blocks `git add x.pdf` and `git commit -n`.
5. **sf2e-schema's bare `scripts/repo-guard.mjs` (#22).** The subtree's githooks call `./scripts/repo-guard.mjs`. The smoke test plants a `package.json` script named `scripts/repo-guard.mjs`, deletes the real file and expects the commit refused.

---

Each task runs once per host, in `<host>/.worktrees/guard-git-subtree`, branch `guard-git-subtree`, made from `origin/main`. The three tracks run in parallel, and tasks within a track run in order. telescope's track also commits this plan.

### Task 1: Subtree add (maintainer)

- [ ] **Step 1:** in each worktree:

  ```
  ! git -C <worktree> subtree add -S --prefix guard-git --squash https://github.com/goodmustache/guard-git v0.1.0
  ```

  Expected: a squash commit with `git-subtree-dir: guard-git` and `git-subtree-split: de46a97…`, plus a signed merge.

### Task 2: Host changes outside the protected files (Claude, one commit)

**Files:** `.oxlintrc.json`, `tsconfig.json` if needed, `.prettierignore` (telescope), `scripts/spec-check.mjs`, the scan helpers and tests, `.github/workflows/ci.yml`, `scripts/guard-git-drift.mjs` with `scripts/guard-git-drift.d.mts`, `tests|test/guard-git-drift.test.ts`, `tests|test/workflow.test.ts`, the hooks spec file, CLAUDE.md, README.md.

- [ ] **Step 1: Red.**
  - Run `guard`, `spec:check`, `lint`, `typecheck` and `test`. sf2e-data also runs `validate` and `bundle`.
  - Record every failure caused by `guard-git/`.
- [ ] **Step 2: Exclusions.** Exclude `guard-git/` everywhere in the Exclusions constraint. The Step 1 failures pass, and each scan has a test that it skips `guard-git/`.
- [ ] **Step 3: Drift check.**
  - Tests come first: the five Review Focus 3 cases, citing the new drift ID.
  - Then `scripts/guard-git-drift.mjs`, which uses `git` only through `node:child_process` with argument arrays.
  - Then a `ci.yml` step, `bun scripts/guard-git-drift.mjs`, with a `workflow.test.ts` row.
- [ ] **Step 4: Gate.**
  - The gate's `git archive` line gets the two `guard-git/` paths.
  - A `workflow.test.ts` row asserts the line.
  - The existing fallback test still passes.
  - Review Focus 1's grep is done, and any further hits fixed.
- [ ] **Step 5: Specs and docs.**
  - The hooks requirement, the gate requirement, RELEASE-009 and the drift ID, per the Spec IDs constraint.
  - CLAUDE.md's hard rules and tooling lines name `guard-git/githooks` and the subtree.
  - The README links guard-git's README for the update flow.
  - `spec:check` passes.
- [ ] **Step 6:** all of Step 1's commands pass. Commit `chore: adopt the guard-git subtree (host side)`.

### Task 3: The switch patch (Claude prepares, the maintainer commits)

**Files:**

- **Protected:** `.claude/settings.json`, `scripts/setup-claude.sh`, `scripts/repo-guard.mjs`, `scripts/cli.mjs`, `scripts/cli.d.mts`.
- **Deleted:** `.githooks/`, `.claude/hooks/guard-git.mjs`.
- **Tests:**
  - deleted: `guard-git.test.ts` and `githook-bun-env.test.ts` (telescope);
  - updated: the moved rows of `log-escape.test.ts` and `repo-guard.test.ts`, plus `setup-claude.test.ts`, `toolchain.test.ts` and `lint.test.ts`;
  - new: `tests|test/guard-git-smoke.test.ts`.

- [ ] **Step 1: The smoke test.** Write it first, citing the hooks ID. It covers Review Focus 4, plus Review Focus 5 for sf2e-schema, and asserts:
  - settings.json's PreToolUse command names `guard-git/guard-git.mjs`;
  - `setup-claude.sh` sets `guard-git/githooks`;
  - repo-guard imports `../guard-git/forbidden.mjs`, and cli.mjs re-exports from `../guard-git/log.mjs`.

  It fails.

- [ ] **Step 2: Make the edits** in the working tree. Delete the old copies, then update the tests that named them.
- [ ] **Step 3: Verify.** Run all of Task 2's Step 1 commands, plus telescope's e2e. All pass.
- [ ] **Step 4: Save and unstage.**
  - `git add -A && git diff --cached --binary > <workspace>/switch-<host>.patch`
  - `git reset -q --hard HEAD`
  - Leave HEAD at Task 2's commit.
- [ ] **Step 5: Review.**
  - The final review covers commit 2 plus the patch.
  - Fix-waves amend commit 2 with `--fixup` and autosquash onto commit 1's merge. They regenerate the patch the same way.
- [ ] **Step 6: The maintainer signs and commits:**

  ```
  ! git -C <worktree> rebase --force-rebase --gpg-sign <commit-1>
  ! git -C <worktree> apply --index <patch> && git -C <worktree> commit -S -m "chore: run guard-git from the subtree"
  ```

### Task 4: Pull requests (with the user's OK)

- [ ] **Step 1:** push `guard-git-subtree` and open one PR per host, each closing its issue, after showing the descriptions. CI must be green.
  - The gate's fallback notice is expected on these PRs.
  - The drift step must pass.
- [ ] **Step 2: Cards.**
  - Each card moves to In review when its PR opens, and to Done when it merges.
  - After all three merge, the maintainer runs `scripts/setup-claude.sh` in each main checkout.
  - Wave 4 (#21) is unblocked.
