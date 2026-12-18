# guard-git seed (#17) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `goodmustache/guard-git` holds guard-git, its githooks, the forbidden rule and the log helpers at the design's layout, with every guard-git test from telescope `525bfff` passing there, and a `v0.1.0` tag.

**Architecture:** The seed is built in a telescope worktree (branch `guard-git-seed`, from `origin/main` `525bfff`) under the prefix `guard-git/`, so each task is committed through telescope's hooks and reviewed there, and the tests run from a prefix, as they will in a host. Task 5 exports `guard-git/` into a clone of the empty repo, where the maintainer makes and signs the root commit. The session's own guard-git requires `core.hooksPath = .githooks`, which the guard-git clone doesn't have, so Claude can't commit there. The telescope branch is never pushed.

**Tech Stack:** Bun 1.4.5, vitest 5.1.2, TypeScript 7.0.2 (`tsc`), Oxlint 1.96.0 with oxlint-tsgolint 7.0.2009, GitHub Actions.

**Spec:** `docs/superpowers/specs/2026-12-07-guard-git-subtree-design.md`. Source text: telescope `docs/specs/repo-hygiene.md` REPO-003 and `docs/specs/release.md` RELEASE-009.

## Global Constraints

- Every path below is under `guard-git/` in the worktree, and is the repository root of `goodmustache/guard-git` after the export.
- `forbidden.mjs` and `log.mjs` import nothing. `guard-git.mjs` imports only `node:` modules statically, and loads `./log.mjs` and `./forbidden.mjs` with `import()` inside its top-level `try`.
- Protected set: `GUARDED = ["guard-git", "scripts/repo-guard.mjs", "scripts/cli.mjs"]`. The required `core.hooksPath` is `guard-git/githooks`. HEAD must hold `guard-git/githooks/pre-commit` and `guard-git/githooks/reference-transaction` with mode `100755`.
- `NAMES_HOOKS` and `HOOK_NAMES` swap `.githooks` for `guard-git`. `.git`, `gitconfig`, `git/config`, `repo-guard` and `cli.mjs` stay. `MOVES` gains `subtree`.
- Block messages begin `Blocked by guard-git/guard-git.mjs: `. Every other message keeps telescope's text, apart from the paths above.
- The githooks keep today's form: `cd` to the top level, then run `./scripts/repo-guard.mjs` through `env -u BUN_OPTIONS -u BUN_INSPECT -u BUN_INSPECT_PRELOAD -u BUN_INSPECT_CONNECT_TO bun --no-env-file --config="$config" --tsconfig-override="$config"`.
- Requirement IDs (my split of REPO-003's guard-git half, plus RELEASE-009's log rules). Tests cite them as `[GUARD-NNN]`:
  - GUARD-001: the githooks
  - GUARD-002: `forbidden`
  - GUARD-003: `escapeForLog` and `errorForLog`
  - GUARD-004: the `add`, `stage`, `update-index`, `mv`, `hash-object`, `commit -n`, `commit-tree`, `.git/` redirection and `hooksPath` blocks
  - GUARD-005: commit-making commands: `-c`, the env allow list, and changes earlier in the same input
  - GUARD-006: the protected set, `core.hooksPath` and worktrees
  - GUARD-007: which directory a command runs in
  - GUARD-008: the parsing model
  - GUARD-009: failure handling and the entry-point import rule
  - GUARD-010: the code scans
  - The best-effort limits stay prose, with no ID.
- Licences: `LICENSE` is a byte-for-byte copy of telescope's (Apache-2.0), and every source file starts `// SPDX-License-Identifier: Apache-2.0`.
- Privacy and CI: no network calls; `bunfig.toml` is `telemetry = false`; CI sets `DO_NOT_TRACK: "1"` at workflow level.
- Commits on `guard-git-seed`: run `bun scripts/repo-guard.mjs` first, and use `git commit --no-gpg-sign` with the Co-Authored-By trailer.

## Review Focus

1. **Tests run from a prefix and from a repo root.** They pass from `guard-git/` inside the telescope worktree and from the exported clone. No test assumes `root` is the git top level. Task 5 runs both.
2. **The fake host commits the githooks as `100755`.** A copy that drops the exec bit would make every worktree test fail on `NO_HOOKS`. Task 2 adds a test that asserts the modes.
3. **No old path survives in code or messages.** `.githooks` and `.claude/hooks` appear nowhere under `guard-git/` except the README's migration note. Task 4 adds a scan.
4. **A new or ignored file under `guard-git/` counts as a change.** This includes `guard-git/node_modules/`, so the README says never to install inside a host's subtree. Task 3 adds a test for an untracked `guard-git/x` and an ignored `guard-git/node_modules/x`.
5. **`git subtree pull` is blocked exactly when `git merge` is.** That covers `-c`, env, and a changed protected file. Task 3 adds a test.

---

### Task 1: Scaffold, `forbidden.mjs`, `log.mjs`, the spec and the spec test

**Files:**

- Create:
  - config: `package.json`, `bunfig.toml`, `tsconfig.json`, `.oxlintrc.json`, `vitest.config.ts`, `.gitignore` (`node_modules/`), `bun.lock` (from `bun install`)
  - repo: `LICENSE`, `README.md` (stub), `.github/workflows/ci.yml`
  - modules: `forbidden.mjs`, `forbidden.d.mts`, `log.mjs`, `log.d.mts`
  - spec: `docs/spec.md`
- Test: `test/forbidden.test.ts`, `test/log.test.ts`, `test/spec.test.ts`

**Interfaces:**

- Produces:
  - `forbidden(path: string): boolean`
  - `escapeForLog(text: unknown): string` and `errorForLog(e: unknown): string`, verbatim from telescope `scripts/cli.mjs`, with telescope's `.d.mts` comments
  - npm scripts `test` (`bun --bun vitest run`), `lint` (`oxlint --type-aware`) and `typecheck` (`tsc -p tsconfig.json`)

- [ ] **Step 1: Scaffold.**
  - `package.json`:
    - identity: `"name": "@goodmustache/guard-git"`, `"private": true`, `"version": "0.1.0"`, `"type": "module"`
    - Bun: `"packageManager": "bun@1.4.5"`, `"engines": {"bun": ">=1.4.5"}`
    - devDependencies, exact: `@types/node` 26.6.11, `oxlint` 1.96.0, `oxlint-tsgolint` 7.0.2009, `typescript` 7.0.2, `vitest` 5.1.2
  - `tsconfig.json`: telescope's `tsconfig.base.json` options, plus `"types": ["node"]` and `include: ["test/**/*.ts", "*.d.mts", "vitest.config.ts"]`.
  - `.oxlintrc.json`: telescope's rules, minus anything Svelte or app-only.
  - `vitest.config.ts`: `include: ["test/**/*.test.ts"]`.
  - `ci.yml`, on push to `main` and `pull_request`:
    - set up: `permissions: contents: read`, checkout without credentials, `oven-sh/setup-bun@v2` with 1.4.5, and telescope's `No node` step verbatim;
    - then run, in order: `bun install --frozen-lockfile`, `bun run lint`, `bun run typecheck` and `bun run test`.
- [ ] **Step 2: Write the failing tests.**
  - `test/forbidden.test.ts` `[GUARD-002]`:
    - Port the `forbidden` cases from telescope `tests/repo-guard.test.ts`.
    - Add these, all `true`: `a.PDF`, `raw/x`, `data/RAW/x`.
    - Add these, all `false`: `raw` and `rawx/y`.
  - `test/log.test.ts` `[GUARD-003]`: port the `escapeForLog` and `errorForLog` describes from telescope `tests/cli.test.ts:64-167`.
  - `test/spec.test.ts` `[GUARD-010]` fails when:
    - an ID is cited under `test/` but not defined by a `- **[GUARD-NNN]**` bullet in `docs/spec.md`;
    - an ID is defined twice;
    - a defined ID is cited by no test.
- [ ] **Step 3: Run `bun run test`.** Expected: FAIL, with the modules missing.
- [ ] **Step 4: Implement the modules.**
  - `forbidden.mjs`: telescope's one-line `forbidden`.
  - `log.mjs`: telescope's `escapeForLog` and `errorForLog`.
  - `docs/spec.md`:
    - `status: implemented`;
    - an intro covering the host contract and the layout;
    - the GUARD-002 and GUARD-003 bullets, taken from REPO-001's rule and RELEASE-009's log rules;
    - GUARD-001 and GUARD-004…010 as headings only, so the spec test passes for 002 and 003.
- [ ] **Step 5: Run the checks.** `bun install`, `bun run lint`, `bun run typecheck` and `bun run test` all PASS.
- [ ] **Step 6: Commit.** `feat(guard-git): scaffold, forbidden rule and log helpers`.

### Task 2: githooks and the fake host

**Files:**

- Create:
  - the hooks: `githooks/pre-commit`, `githooks/reference-transaction`, both mode 755
  - fixtures: `test/fixtures/host/repo-guard.mjs`, `test/fixtures/host/cli.mjs`
  - helpers: `test/helpers/{env,temp,repo,bun-stub,host}.ts`
- Test: `test/githooks.test.ts`, `test/githook-bun-env.test.ts`, `test/bun-stub.test.ts`

**Interfaces:**

- Consumes: Task 1's `forbidden.mjs` and `log.mjs`.
- Produces:
  - `host(options?: { hooksPath?: string | null }): string`. It returns a temp git repo with:
    - this repo's tracked files (`git ls-files` in `root`) copied under `guard-git/`, keeping each file's mode;
    - the two fixtures at `scripts/repo-guard.mjs` and `scripts/cli.mjs`;
    - `core.hooksPath` set to `guard-git/githooks`, unless `hooksPath` overrides it, where `null` leaves it unset;
    - everything committed.
  - `root` is this repository's directory (`join(import.meta.dirname, "..", "..")`), never the git top level.

- [ ] **Step 1: Write the fixtures.**
  - `repo-guard.mjs`: telescope's `scripts/repo-guard.mjs` with the legal checks removed, and `forbidden` imported from `../guard-git/forbidden.mjs`. It keeps `--staged`, `--commits` and the tracked-path check.
  - `cli.mjs`: `export { escapeForLog, errorForLog } from "../guard-git/log.mjs";`
- [ ] **Step 2: Write the failing tests.**
  - Port these to `githooks.test.ts`, citing `[GUARD-001]` and using `host()`:
    - telescope `tests/guard-git.test.ts`'s "the git hooks" (line 1532) and "the reference-transaction hook" (1644);
    - `tests/githook-bun-env.test.ts`;
    - `tests/bun-stub.test.ts` with its helper.
  - Add `"[GUARD-001] the fake host commits both githooks as 100755"`, which reads `git ls-tree HEAD guard-git/githooks/`.
- [ ] **Step 3: Run.** Expected: FAIL, with `githooks/` missing.
- [ ] **Step 4: Add the githooks.**
  - Copy them from telescope `.githooks/`.
  - Update the header comments: setup points `core.hooksPath` at `guard-git/githooks`; the hooks run the host's `./scripts/repo-guard.mjs`.
  - Write the GUARD-001 bullet from REPO-003's githooks text.
- [ ] **Step 5: Run `bun run test`, lint and typecheck.** Expected: PASS.
- [ ] **Step 6: Commit.** `feat(guard-git): githooks and a fake host for tests`.

### Task 3: The hook

**Files:**

- Create: `guard-git.mjs`, from telescope `.claude/hooks/guard-git.mjs`.
- Test:
  - `test/guard-git.test.ts`: telescope `tests/guard-git.test.ts` lines 1–1531, without the setup-claude describe;
  - `test/hook-log.test.ts`: the guard-git parts of telescope `tests/log-escape.test.ts`, namely the entry-point cases at 396–647 that name `.claude/hooks/guard-git.mjs`, and "guard-git.mjs log escaping" at 648–796;
  - `test/helpers/source.ts`, if those cases need it.

**Interfaces:**

- Consumes:
  - `host()` and `root` (Task 2);
  - `./log.mjs` and `./forbidden.mjs` (Task 1).
- Produces: `guard-git.mjs` exports `check`, `verdict` and `decide`, with telescope's signatures.

- [ ] **Step 1: Port the tests.**
  - Change the expectations to the Global Constraints' paths and messages first. Every `.githooks` becomes `guard-git/githooks`, `core.hooksPath is …, not "guard-git/githooks"`, and `Blocked by guard-git/guard-git.mjs: …`.
  - Replace each `[REPO-003]` with GUARD-004…009 by subject. A test that covers two subjects cites both.
  - Missing-module cases cover `log.mjs` and `forbidden.mjs` in place of `scripts/cli.mjs` and `scripts/repo-guard.mjs`.
  - Add the Review Focus tests:
    - `"[GUARD-006] an untracked guard-git/x blocks git commit"`;
    - `"[GUARD-006] an ignored guard-git/node_modules/x blocks git commit"`;
    - `"[GUARD-005] git subtree pull is blocked as git merge is"`, with three cases: `-c core.hooksPath=x`, `BUN_OPTIONS=x`, and an edited `guard-git/guard-git.mjs`;
    - `"[GUARD-006] git subtree pull runs on a clean host"`.
- [ ] **Step 2: Run.** Expected: FAIL, with `guard-git.mjs` missing.
- [ ] **Step 3: Copy the hook and apply the Global Constraints.**
  - Imports: `./log.mjs` and `./forbidden.mjs`.
  - Constants: `GUARDED`, `HOOKS`, `NO_HOOKS`, `NAMES_HOOKS`, `HOOK_NAMES` and `MOVES`, the `hooksPathProblem` value, and the `worktreeProblem` mode keys.
  - Text: the `Blocked by` prefix, and the comments citing GUARD IDs.
- [ ] **Step 4: Run.** `bun run test`, lint and typecheck all PASS. The CPU-time tests pass under `lockf -k /private/tmp/claude-501/s/309431057600/scratchpad/fu/test.lock`.
- [ ] **Step 5: Write GUARD-004…009.**
  - Take them from REPO-003's hook text, with the new paths.
  - The best-effort limits are a prose paragraph.
  - The `settings.json` sentences stay out; they're host wiring.
- [ ] **Step 6: Commit.** `feat(guard-git): the Claude Code hook`.

### Task 4: Code scans

**Files:**

- Test:
  - `test/scans.test.ts`;
  - `test/helpers/{regexp-scan,env-scan}.ts`, ported from telescope's, scanning `*.mjs`, `githooks/*` and `test/**/*.ts` here.

- [ ] **Step 1: Port the scans.**
  - From telescope `tests/regexp.test.ts` and `tests/env.test.ts`, port the cases that apply to these files, citing `[GUARD-010]`. No regex is built from text, since guard-git has no `escapeRegExp`, and child-process envs are built by name.
  - Add `"[GUARD-010] no code or message names .githooks or .claude/hooks"`: it scans tracked files except `README.md`.
  - Add `"[GUARD-010] forbidden.mjs and log.mjs import nothing"`.
- [ ] **Step 2: Run.** Expected: PASS. If a scan flags ported code, fix the code, not the scan.
- [ ] **Step 3: Write GUARD-010, then commit.** `test(guard-git): code scans`.

### Task 5: README, spec audit, export, root commit, tag

- [ ] **Step 1: Write the README.**
  - What guard-git is.
  - The host contract, from the design's "Host contract".
  - Adding the subtree, with the exact commands:
    - `git subtree add --prefix guard-git --squash https://github.com/goodmustache/guard-git vX.Y.Z`
    - `git subtree pull --prefix guard-git --squash https://github.com/goodmustache/guard-git vX.Y.Z`
  - That the maintainer commits these by hand.
  - The host's drift check.
  - Never running `bun install` inside a host's `guard-git/`.
  - The migration note from `.githooks/` and `.claude/hooks/`.
- [ ] **Step 2: Update the living spec and audit it.**
  - Every GUARD bullet is complete, and `test/spec.test.ts` passes.
  - Run `spec-gap-audit` against `docs/spec.md` and `test/`. Expected: IN SYNC.
  - Commit.
- [ ] **Step 3: Review.**
  - Run a fresh whole-tree review (opus), and fix-waves until a round has no Critical.
  - Count the tests ported against telescope's: every telescope guard-git test except setup-claude has a counterpart.
- [ ] **Step 4: Export.**
  - `gh repo clone goodmustache/guard-git ~/workspace/goodmustache/guard-git`
  - `git -C <worktree> archive HEAD:guard-git | tar -x -C ~/workspace/goodmustache/guard-git`
  - In the clone, run `bun install --frozen-lockfile`, lint, typecheck and test. Expected: PASS. This is Review Focus 1.
- [ ] **Step 5: The maintainer commits.** They run `! git -C ~/workspace/goodmustache/guard-git add -A && git -C ~/workspace/goodmustache/guard-git commit -S -m "Seed guard-git from telescope 525bfff"`.
- [ ] **Step 6: Push, with the user's OK.**
  - Run `git -C ~/workspace/goodmustache/guard-git push -u origin main`.
  - Watch CI until it's green.
- [ ] **Step 7: Tag, with the user's OK.**
  - Run `gh release create v0.1.0 --repo goodmustache/guard-git --target main --notes-file <scratch>`.
  - Transfer #19 and #20 to `goodmustache/guard-git` (`gh issue transfer`).
  - Move #17 to Done, and #16 to Done once the design doc is merged.

## Later waves (one plan each, written when the wave starts)

- **Wave 3, in parallel.**
  - #18 telescope, #22 sf2e-schema, #23 sf2e-data. Each:
    - runs a `subtree add` of `v0.1.0` (the maintainer's commit);
    - rewires `settings.json`, `setup-claude.sh`, repo-guard and `cli.mjs`, updates the CI gate archive, and adds the drift check;
    - removes the old copies and makes the host spec changes, with a smoke test;
    - excludes `guard-git/` from host Oxlint, tsc, Prettier and the scans.
  - #19 and #20 are worked in the guard-git clone. The maintainer commits there, since the session's hook blocks Claude's commits in a repo without `.githooks`.
- **Wave 4:** #21 runs a `subtree pull` of the tag holding #19 and #20, one PR per host.
