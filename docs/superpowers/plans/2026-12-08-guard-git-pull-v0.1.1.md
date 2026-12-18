# Pull guard-git v0.1.1 into the hosts Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** telescope, sf2e-schema and sf2e-data run guard-git `v0.1.1` from their `guard-git/` subtree, with one PR per host. This closes goodmustache/telescope#21.

**Architecture:**

- The maintainer runs a signed `git subtree pull --squash` of `v0.1.1` in each host's worktree.
- Each host's drift-check test gains a case that pins the newest of two subtree squashes. This is the follow-up the adoption reviews asked for before the first pull, and it is in telescope#27 and #28.
- Then each host's checks run, and probes confirm #21's done-when.
- The three hosts are independent, so their tasks run in parallel.

**Tech Stack:** git subtree, Bun 1.4.5, vitest.

**Spec:**

- telescope `docs/specs/repo-hygiene.md`: REPO-003 and REPO-006.
- sf2e-schema `docs/specs/schema-tooling.md`: SCHEMA-007 and SCHEMA-009.
- sf2e-data `docs/specs/data-pipeline.md`: DATA-024.
- guard-git `docs/spec.md` at `v0.1.1`.

No host spec text changes: the hosts' requirements say "guard-git at the subtree's tag" and pin no version.

## Global Constraints

- `guard-git/` is never edited by hand. It changes only through the maintainer's `subtree pull`, which uses the URL `https://github.com/goodmustache/guard-git` and the tag `v0.1.1`.
- Each host's own CLAUDE.md rules apply:
  - Run `bun scripts/repo-guard.mjs` before every commit.
  - Commit with `--no-gpg-sign` and the trailer `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. The maintainer signs.
  - Merge with a merge commit, never a squash.
  - Tests cite the host's IDs.
- Full suites run under `lockf -k /private/tmp/claude-501/s/309431057600/scratchpad/fu/test.lock`.

## Review Focus

1. A host whose `guard-git/` equals the _older_ tag's tree, after a second squash names a newer tag, must fail the drift check. Otherwise a reverted pull would pass.
2. The drift check on the real host passes after the pull. CI fetches github.com.
3. Smoke tests still refuse a staged PDF through `guard-git/githooks` at `v0.1.1`.

---

### Task 0 (maintainer): the subtree pulls

- [ ] For each host, I create the worktree `<host>/.worktrees/guard-git-pull` on branch `guard-git-pull` from `origin/main`. Telescope's already exists and holds the two plan files, uncommitted.
- [ ] The maintainer runs, for each `<wt>`:

```sh
git -C <wt> subtree pull -S --prefix guard-git --squash https://github.com/goodmustache/guard-git v0.1.1
```

- [ ] Check: `git -C <wt> diff HEAD~1 --stat -- guard-git` shows only `guard-git/`, and running `bun scripts/guard-git-drift.mjs` in `<wt>` exits 0.

### Tasks 1–3: one per host (parallel)

These run after Task 0, one task per host, each in its host's worktree: telescope (Task 1), sf2e-schema (Task 2), sf2e-data (Task 3).

**Files:**

- Test:
  - telescope: `tests/guard-git-drift.test.ts`
  - sf2e-schema and sf2e-data: `test/guard-git-drift.test.ts`

**Interfaces:**

- Reuse each file's existing upstream and host fixture helpers.
- Extend the fixture upstream so it can carry a second tag `v0.2.0` on a later commit.

- [ ] **Step 1: Write the tests.** Each cites the host's drift ID: REPO-006, SCHEMA-009 or DATA-024.
  - "uses the newest subtree squash": `subtree add` `v0.1.0`, then `subtree pull --squash` `v0.2.0`. The check exits 0.
  - "fails when guard-git/ is the older tag's tree after a newer squash": after the pull to `v0.2.0`, restore `guard-git/` to the `v0.1.0` tree and commit. The check fails with the host's "differs" message.
- [ ] **Step 2: Record the failure.** Run the test against a copy of the script changed to pick the _oldest_ squash, which is `--reverse`, or the last candidate. The second test fails. Paste the result into the report and restore the script.
- [ ] **Step 3: Run the host's full checks.**
  - telescope: `guard`, `spec:check`, `lint`, `typecheck`, `test` and `test:e2e`;
  - sf2e-schema: `guard`, `spec:check`, `lint`, `typecheck` and `test`, with `SKIP_BUF_GENERATE=1`;
  - sf2e-data: `guard`, `spec:check`, `lint`, `typecheck` and `test`.

  Each must pass.

- [ ] **Step 4: Probe the hook.** Run each case through `guard-git/guard-git.mjs` with `cwd` set to the worktree, and record each exit status:
  - These must exit 2:
    - `env -u X PATH=/tmp git commit -m x`
    - `PATH=/tmp; git commit -m x`
    - `export PATH=/tmp; git commit -m x`
    - `rg --pre rm zzz guard-git/githooks; git commit -am x`
    - `git add --chmod=-x -A; git commit -m x`
  - This must exit 0: `rg foo; git commit -m x`.
- [ ] **Step 5: Commit.** Message: `test: pin that the drift check uses the newest subtree squash`.

### Task 4: Review and PRs

- [ ] A fresh review on opus of all three branches together, in one package per host. Fix waves continue until a round has no Critical.
- [ ] The maintainer signs. I draft the three PR descriptions, each ending with an extended merge description. On the maintainer's OK, I push and open the three PRs:
  - telescope's PR also carries this plan and `2026-12-08-guard-git-v0.1.1.md`, and closes #21;
  - each PR also closes the drift-test item in #27 and #28.
- [ ] After the merges:
  - Move #21 to Done. Move #15 to Done once its done-when holds.
  - The maintainer re-pulls `main` in each main checkout. `core.hooksPath` doesn't change.
