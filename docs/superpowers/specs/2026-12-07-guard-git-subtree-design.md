# guard-git as a shared subtree: design

Issue: goodmustache/telescope#16 (wave 1 of #15).

## Intent

guard-git is the Claude Code hook that stops a Bash command from committing a source PDF or `raw/` output, or from turning off the git hooks that refuse them. Today each of telescope, sf2e-schema and sf2e-data has its own copy, and they drift: telescope's `.claude/hooks/guard-git.mjs` is 999 lines, and the other two differ from it by 864 lines. A fix has to be made and tested three times.

The goal is one copy, in `goodmustache/guard-git`, added to each repository with `git subtree`. A fix is made and tested once, tagged, and pulled into each host.

**Goals**

- One copy of guard-git, its githooks, the forbidden-path rule and the log helpers they need.
- Each host runs that copy, with no local copy left, and CI fails if the host's copy is edited.
- The guard-git repository has its own spec, tests and CI.

**Non-goals**

- Sharing the rest of `scripts/repo-guard.mjs` (the legal-notice checks), `scripts/cli.mjs`'s other helpers, `setup-claude.sh` or the Stop hook. They stay per host.
- Changing what guard-git blocks. Refusing more env and export forms is #19, and tightening the tests is #20. Both come after the seed.

**Anti-goals**

- A host that silently runs a stale or locally edited guard.
- A guard that a pull request can weaken. CI's per-commit gate must still run the base commit's rule.
- Release scripts that break because the subtree is missing or broken in a way they don't need.

## Approaches

1. **Hook only.** The subtree holds `guard-git.mjs` and its tests, and keeps importing the host's `scripts/cli.mjs` and `scripts/repo-guard.mjs` through a three-name contract. This is the smallest move, but the githooks still drift, and the tests need stand-ins for host files.
2. **Hook, githooks and rule (chosen).** The subtree holds guard-git, both githooks, the forbidden rule and the log helpers. The host's repo-guard imports the rule, `core.hooksPath` points into the subtree, and `cli.mjs` re-exports the log helpers. Everything guard-git protects is either the subtree or names it.
3. **Whole guard kit.** As 2, plus all of repo-guard, with per-host legal-notice config. That means one copy of everything, but it rewrites CI's gate and the release specs in every repo.

The maintainer chose 2, and chose one copy of the log helpers (`cli.mjs` re-exports them) over two copies kept equal by a test.

## Layout

The subtree is added at the fixed prefix **`guard-git/`** at the host's top level. Code inside it refers to its own files by paths relative to itself (`./log.mjs`), and to host files by the fixed host contract below. The prefix is top level, not under `.claude/`, because the githooks serve every git user. _(Designer's call.)_

```
guard-git/                      the subtree (repo root of goodmustache/guard-git)
  guard-git.mjs                 the Claude Code PreToolUse hook
  githooks/pre-commit           run ../scripts/repo-guard.mjs --staged, from the top level
  githooks/reference-transaction
  forbidden.mjs                 export const forbidden = (path) => …   (REPO-001's rule)
  log.mjs                       export escapeForLog, errorForLog
  test/                         guard-git's tests, with their own helpers (bun-stub, env, temp, repo)
  docs/spec.md                  the living spec, GUARD-NNN ids
  README.md, LICENSE (Apache-2.0), package.json, bun.lock, bunfig.toml, tsconfig.json, .oxlintrc.json
  .github/workflows/ci.yml      runs in goodmustache/guard-git only; inert inside a host
```

`forbidden.mjs` and `log.mjs` import nothing, so a host can load them without the subtree's dependencies being installed.

## Host contract

The host provides, and guard-git relies on:

- `scripts/repo-guard.mjs`, accepting `--staged` and `--commits <rev-args>` as REPO-003 has them now. The githooks run it.
- `scripts/cli.mjs`, which re-exports `escapeForLog` and `errorForLog` from `../guard-git/log.mjs` and keeps its other helpers.
- `scripts/setup-claude.sh`, which sets `core.hooksPath` to `guard-git/githooks`.
- `.claude/settings.json`, whose PreToolUse command runs `guard-git/guard-git.mjs`.

The host's `scripts/repo-guard.mjs` imports `forbidden` from `../guard-git/forbidden.mjs` and keeps its own legal checks.

## How it runs

- **PreToolUse:** the same command form as today (`env -u BUN_OPTIONS -u BUN_INSPECT -u BUN_INSPECT_PRELOAD -u BUN_INSPECT_CONNECT_TO bun --no-env-file --config=<f> --tsconfig-override=<f>`), with the entry `"$CLAUDE_PROJECT_DIR"/guard-git/guard-git.mjs` in place of `.claude/hooks/guard-git.mjs`. It still blocks (exit 2) whenever guard-git doesn't exit 0.
- **githooks:** they keep today's form: `cd` to the top level, then run `./scripts/repo-guard.mjs` through the same `env -u … bun …` line. They now live at `guard-git/githooks/`.
- **RELEASE-009 entry-point rule:** guard-git imports only `node:` modules statically, and loads `./log.mjs` and `./forbidden.mjs` with `import()` inside its top-level `try`, keeping its own copy of the quoting until `log.mjs` loads. The rule applies to entry points, and `cli.mjs` isn't one, so its static re-export is allowed: each entry point already loads `cli.mjs` through `import()` in a `try`, so a broken subtree surfaces there as one escaped line.

## Self-protection

guard-git's protected set changes from `.githooks`, `scripts/repo-guard.mjs` and `scripts/cli.mjs` to:

- **GUARDED:** `guard-git/`, `scripts/repo-guard.mjs` and `scripts/cli.mjs`. A commit-making git command is blocked while any of them differs from `HEAD`, with the same checks as today: hashes, type and executable bit, assume-unchanged, skip-worktree.
- **Required `core.hooksPath`:** `guard-git/githooks`. `HEAD` must hold `guard-git/githooks/pre-commit` and `guard-git/githooks/reference-transaction` with mode 100755.
- **Names that count as naming the hooks** (`NAMES_HOOKS`/`HOOK_NAMES`): add `guard-git` and drop `.githooks`. `.git`, `gitconfig`, `git/config`, `repo-guard` and `cli.mjs` stay.
- **`git subtree`** joins the commands that make commits or move a branch, since it runs `commit-tree` and `merge`. _(Designer's call.)_
- **`.claude/settings.json`** asks before Claude edits `guard-git/`, in place of `.claude/hooks/guard-git.mjs` and `.githooks/`.

## Spec

**Requirement IDs.**

| Where                  | Change                                                                      |
| ---------------------- | --------------------------------------------------------------------------- |
| goodmustache/guard-git | `GUARD-NNN` (new)                                                           |
| telescope              | REPO-001 (CI gate), REPO-003 and RELEASE-009 (changed)                      |
| sf2e-schema            | SCHEMA-006 (CI gate), SCHEMA-007 (hooks) and RELEASE-009 (changed)          |
| sf2e-data              | DATA-006 and DATA-021 (CI gate), DATA-022 (hooks) and RELEASE-009 (changed) |

The builder confirms which ID holds which half when it writes the host specs.

- `guard-git/docs/spec.md` takes the guard-git half of telescope's REPO-003, as GUARD-NNN requirements: the githooks' behaviour, the hook's blocking rules, the protected set and the parsing model. guard-git's tests cite GUARD-NNN.
- Each host keeps a shorter REPO-003 (telescope `repo-hygiene.md`, sf2e-schema `schema-tooling.md`, sf2e-data `data-pipeline.md`). It covers repo-guard `--staged` and `--commits`, `setup-claude.sh`, the settings.json commands and permissions, and CI's gate. It says the hooks are guard-git at the tag the last subtree squash names (see Updates), and refers to its spec.
- Each host's RELEASE-009 says `escapeForLog` and `errorForLog` are defined in `guard-git/log.mjs` and re-exported by `scripts/cli.mjs`. `escapeRegExp` and `replaceUntilStable` stay in `cli.mjs`. The code scans (regexp, log, env, working-copy) cover the paths guard-git's code now lives under, in the guard-git repo's own tests. Each host's scans exclude `guard-git/`.

## CI's per-commit gate

The gate runs the base commit's repo-guard over every commit a push or pull request brings. Today it extracts `scripts/repo-guard.mjs` and `scripts/cli.mjs` from the base with `git archive`. It must now also extract `guard-git/forbidden.mjs` and `guard-git/log.mjs`, which repo-guard and cli.mjs import.

For the adoption pull request, the base has no `guard-git/`. `git archive` then fails, and the gate falls back to the checked-out copy with its existing notice. That is the current behaviour for a base without `--commits`, and it is acceptable once, because the adoption pull request adds no data. _(Designer's call.)_

## Tests and CI

- **guard-git repo:** Bun 1.4.5 with the No node step, `DO_NOT_TRACK: "1"` at workflow level, and `bunfig.toml` with `telemetry = false`. CI runs `bun install --frozen-lockfile`, type-aware Oxlint, typecheck (`tsc` from TypeScript 7), vitest, and a spec check of GUARD-NNN. All of telescope's guard-git tests at seed time pass there.
- **Fake hosts:** tests that need a host create one in a temp repo, with `guard-git/` copied in, a minimal `scripts/repo-guard.mjs` and a `scripts/cli.mjs` re-export.
- **No dogfooding:** the guard-git repo doesn't run its own githooks, because they need a host repo-guard. _(Designer's call.)_
- **Host smoke test, per repo:**
  - settings.json's PreToolUse entry and `setup-claude.sh` name the subtree paths;
  - repo-guard and cli.mjs import from `guard-git/`;
  - with `setup-claude.sh` run in a temp clone, a commit staging a PDF is refused by the pre-commit hook, and guard-git blocks `git commit -n`.
- **Host vitest** doesn't run `guard-git/test/`, because its include is `tests/**` or `test/**`. Host Oxlint and `tsc` ignore `guard-git/`, and telescope's lint-population tests are updated to match.

## Updates and drift

- **Releases:** guard-git releases are tags `vX.Y.Z` on its `main`. #17 seeds `v0.1.0`.
- **Adding and pulling:** the maintainer runs `git subtree add` and `git subtree pull --prefix guard-git --squash https://github.com/goodmustache/guard-git vX.Y.Z` by hand. The pull changes protected files, which guard-git refuses to commit while they differ from `HEAD`, so the maintainer commits by hand. The pull goes in its own pull request, with the host spec changes it needs.
- **Drift check in host CI:**
  1. Read the `git-subtree-split:` trailer of the newest commit whose message has `git-subtree-dir: guard-git`.
  2. Fetch that commit from `https://github.com/goodmustache/guard-git`.
  3. Fail unless its tree equals `HEAD:guard-git`, and unless it is reachable from a `v*` tag there.

  This catches a local edit and a pull from an untagged commit. github.com is a CI-only fetch, not a network origin of the app.

## Settled after the builder check

- **The other copies are behind, not different.** sf2e-schema's and sf2e-data's `guard-git.mjs` differ from telescope's only by older code (for example `git status` where telescope hashes files) and by citing their own IDs (SCHEMA-006/007, DATA-006/022). They have no host-specific protected paths, rules or messages. The seed takes telescope's copy, and the comments cite GUARD-NNN. Each host's `.claude/settings.json` allow list differs, so it stays in the host; only its PreToolUse command and the "ask before editing" paths change, the same way in all three.
- **The gate extracts with the prefix.** `git archive "$base" scripts/repo-guard.mjs scripts/cli.mjs guard-git/forbidden.mjs guard-git/log.mjs` keeps paths, so `$copy/scripts/repo-guard.mjs` resolves `../guard-git/forbidden.mjs` inside `$copy`, and the existing `--commits` probe works unchanged. The fallback triggers only when the archive or probe fails. That is once per host, on the adoption pull request, whose base has no `guard-git/`. Later pulls (#21) have a base with `guard-git/`, so the base copy runs.
- **Types.** The subtree ships `forbidden.d.mts` and `log.d.mts` next to the modules, as the hosts do for `scripts/*.mjs`. Host `tsc` and Oxlint skip `guard-git/` except through those declarations, which hosts resolve when type-checking `scripts/` and tests.
- **Which tests move.**
  - **To the subtree:** guard-git's tests, the githooks' Bun-env tests, guard-git's log-escaping cases, and `forbidden`'s tests.
  - **Stay in the host:** repo-guard's `--staged`, `--commits` and legal tests; setup-claude; the workflow tests, including the gate; and the smoke test.
  - The GUARD/REPO-003 split follows that line.
- **Drift check edge cases.**
  - It is added in the same pull request as `git subtree add --squash`, so the trailers always exist. If they're missing, the check fails.
  - If github.com can't be reached, the check fails; CI is re-run.
  - It isn't a gate against a hostile pull request, which could edit the check too. It catches accidental local edits. The per-commit repo-guard stays the gate, and settings.json's ask rule and guard-git's GUARDED set cover edits by Claude.

## What's left to the builder

- The exact GUARD-NNN split of REPO-003's text, and the host REPO-003 wording.
- How guard-git's tests are reorganized under `test/`, and which helpers are trimmed.
- The drift check's form: a script under `scripts/` with tests, or a workflow step.
- Whether each host's README and CLAUDE.md describe the update flow or link to guard-git's README. The update flow must be documented somewhere (#15's done-when).

## Follow-on issues

- #17: seed the repo from telescope at its current `main`, at this layout, and tag `v0.1.0`.
- #18, #22 and #23: adopt the subtree per host. #22 also gets the `./` githooks fix for free.
- #19 and #20: guard-git changes, made in the guard-git repo.
- #21: pull them into the hosts.
