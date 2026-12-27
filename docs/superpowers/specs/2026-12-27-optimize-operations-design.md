# Optimize operations: design

Issue: [#345](https://github.com/goodmustache/telescope/issues/345). T = telescope, S = sf2e-schema, D = sf2e-data, G = guard-git.

## Intent

Script the operations that sessions repeat most, automate the checks that reviews keep doing by hand, and remove rules that have no effect. The choices rest on the history of a month's work: 67,000 shell commands, about 500 review reports and 235 pull requests (2026-11-28 to 2026-12-27).

**Non-goals:** making the test suites cheaper (#347), sharing the source scanners (#357), and removing anything that planned work needs.

## Approaches

| Approach                                                                 | Trade-off                                                                        |
| ------------------------------------------------------------------------ | -------------------------------------------------------------------------------- |
| **Shared commands in G, pulled into T, S and D by the subtree** (chosen) | One tested copy, pinned per repo; a change needs a G release and a pull per host |
| Commands in T only                                                       | No release step, but S and D would depend on whichever T checkout is beside them |
| Scripts on the maintainer's machine                                      | Fastest to change, but against "knowledge goes in these repos"                   |

## Commands

G ships one entry point, `guard-git/wf.mjs`, run in each repo as `bun run wf <command>`; with no command it lists them.

| Command                                      | Does                                                                                                          |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------- |
| `wf gate [--no-test]`                        | `checks`, the guard and the suite; one line per step, output only for failures, true exit code                |
| `wf t [files…] [-t name]`                    | quiet test run under a machine-wide lock; prints failures, counts and the log path                            |
| `wf show <ID…> [--tests]`                    | text, location and word count of a requirement or ruling, and the tests citing it                             |
| `wf mutate <list\|--changed>`                | applies each mutant in a scratch copy and runs the named tests: killed, SURVIVED or NOT APPLIED               |
| `wf commit [--fixup sha] -F msg paths…`      | guarded, unsigned commit with autosquash; aborts cleanly on conflict and never rebases across a subtree merge |
| `wf ship <description.md>`                   | checks the description lists the changed requirements, signs, guards, pushes and opens the pull request       |
| `wf land <pr>`                               | waits for CI, requires no CodeQL alerts and an up-to-date signed branch, then prints the merge command        |
| `wf ci-fail <pr\|run>`                       | the failing lines of failed jobs                                                                              |
| `wf wt new\|status\|rm <slug>`               | worktrees across the repos; removes only merged, clean ones, and refuses while ignored files would be lost    |
| T: `bun run board`                           | moves issues, creates sub-issues from a table, closes them out                                                |
| T: `bun run probe`, `bun run bench`          | runs a builder snippet with the fixtures; times the builder and compares it with another commit               |
| D: `corpus grep\|find -e …`, `corpus blocks` | several phrases in one call with short output; block queries                                                  |

- No command merges, force-pushes, passes `--no-verify` or changes `core.hooksPath`. Where one is needed, the tool prints the command for the maintainer.
- `ship` runs only after the maintainer approves the description. Each repo's settings list it under `ask`, as they do `git push`.
- Child processes get an environment built by name (GUARD-010).

## Checks

| Check                                                                               | Where                                                                                                 |
| ----------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| A schema case missing from a `switch` in the builder                                | T, `typescript/switch-exhaustiveness-check`                                                           |
| Changed requirement IDs missing from the pull request description                   | `wf ship`                                                                                             |
| A requirement cites a ruling whose "Implemented in" omits it                        | `spec-check`                                                                                          |
| A test file's header names a requirement the file no longer cites                   | `spec-check`                                                                                          |
| A requirement over 800 words                                                        | `spec-check`                                                                                          |
| Links between repos                                                                 | `wf gate`, against sibling worktrees; not in CI, where dependent pull requests would block each other |
| A test file that starts processes, itself or through a helper, without a 30 s limit | a test in each repo                                                                                   |

Each was tried on the current code and on past pull requests; the kept ones raise few or no false alarms.

## Removals

| Remove                                                                                                           | Reason                                                    | Keep                                                |
| ---------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- | --------------------------------------------------- |
| CI test and browser jobs on push to `main`                                                                       | all 208 merges had exactly the pull request's tree        | `check` with the PDF guard, CodeQL, Publish's tests |
| The Stop hook                                                                                                    | never seen firing; it only reports                        | `spec:check` in CI                                  |
| Finished implementation plans                                                                                    | not read after about a week                               | design docs; git history                            |
| Version literals in lint tests                                                                                   | failed 11 of 11 sampled Dependabot runs, without a defect | an exact version that `bun.lock` resolves           |
| The spec compaction step                                                                                         | the last passes changed almost nothing                    | the 800-word limit                                  |
| The `spec-auditor` agent                                                                                         | unused; `reviewer` does this                              | the `spec-gap-audit` skill                          |
| The LSP rule, the manual guard before each commit, three template boxes, most label rules, repeated process text | not followed, or covered by a hook or CI                  | hard, legal, rulings and citation rules             |

G's command-blocking hook stays; changes to it only fix everyday commands it wrongly blocks. Kept for planned work: `data-reviewer`, `corpus-runner`, the Archives of Nethys rules, `reserved:sweep`, the release steps and the browser tests.

## Requirements in T

- Added: BUILD-051, REPO-017, REPO-018, REPO-019.
- Changed: ARCH-002, RELEASE-007, RELEASE-014, RELEASE-015, REPO-001, REPO-005, REPO-013.
- Removed: none.

## Order of merging

T's, S's and D's own changes first, because they fix what the new checks refuse; then G's release; then one pull per host. #347 follows, since #357 builds on how G ships commands and on the DATA-022 split.
