# Cheaper tests without losing coverage (telescope#347)

T = telescope, S = sf2e-schema, D = sf2e-data, G = guard-git.

## Where we are

| Part                                  | Status                                                                                                                |
| ------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| #347                                  | It is the card itself (no parent), so its 13 sub-issues #348 to #360 are the scope                                    |
| Design for #348 to #356, #358 to #360 | The issues state the change and its risk; this plan settles the rest                                                  |
| Design for #357                       | Written and reviewed (`2026-12-27-shared-scanners-design.md` in `docs/superpowers/specs/`); needs the user's approval |
| Streams A to F                        | Written, ported and merged into each repo's `cheaper-tests` branch (E: `ct-builder`)                                  |
| **Next**                              | Whole-branch reviews, pull requests, then #357                                                                        |

## Context

`publish.test.ts` sets the length of each repo-level run (106 to 115 s on a loaded Mac). In telescope's CI, `packages/builder` does. One coverage gap: the bad-id rows reach the workflow's `id_jq` filter as strings, so its number checks are hardly tested. Goal: close the gap, shorten the runs, and keep one copy of the source scanners.

## Findings that change the issues' instructions

- **#349:** S and D already run the commit-check tests under `shells[0]`. There only the two `describe.concurrent.each(shells)` blocks of `publish.test.ts` change. T also changes `tests/workflow.test.ts:649`. The `escape_jq`, relay and `bash -n` tests keep both shells.
- **#356, delta rows:** "assets that are not uploaded do not count" may be the only test that `plan` applies `uploadedNames`. Before dropping it, remove that call and look for another failure. If there is none, add a `starter` asset to the "across pages" test. (The reviewer expects D's log-escape test of a listing that holds null to fail.)
- **#348:** `01` isn't JSON. It stays out of the filter table; for `delta.mjs` it gets its own expected error. Rows go through the stubs' existing `raw` answers, because `JSON.parse` would round `9007199254740993`.
- **#352, #355:** pass 30 s as `beforeAll`'s second argument. The time-limit scan matches the exact line `vi.setConfig({ testTimeout: 30_000 });`, so leave that line alone. A copied upstream needs its own `file://` URL, and each copied repository needs `git update-index --refresh`, or `git subtree pull` takes it for modified.
- **#358:** both new files need that `setConfig` line. Update any spec text that names `publish.test.ts`.
- **#357:** the type-check rule is now DATA-039 (split from DATA-022). REPO-006 (T) says the same and changes too. In S the exclusion is in RELEASE-009 and `CLAUDE.md`, not SCHEMA-009; the design checks whether S's wording already allows the new modules. T's and D's `scope.ts` misread more than 256 spaces before an initializer; S's version is right, so ship S's.

## Streams

Each stream has its own worktree and reviews. Where three repos need the same change, one repo leads and the others port its reviewed commit, so the design is reviewed once and the ports only for differences.

| Stream       | Issues                                      | Files owned (`tests/` in T, `test/` in S and D)                                                                    | Lead → ports              |
| ------------ | ------------------------------------------- | ------------------------------------------------------------------------------------------------------------------ | ------------------------- |
| A publish    | #349, #351, #348, #356 (publish part), #358 | `publish.test.ts` → `publish-delta.test.ts`, `publish-semver.test.ts`, `helpers/publish.ts`; `helpers/workflow.ts` | D → S, T; #356 stays in D |
| B log-escape | #348 (`asJson`), #359                       | `log-escape.test.ts`                                                                                               | T → S, D                  |
| C workflow   | #353; T: #349 (commit check), #354          | T `release-workflow.test.ts`, `workflow.test.ts`; S, D `workflow.test.ts`                                          | T → S, D                  |
| D fixtures   | #352, #355                                  | `guard-git-drift`, `guard-git-smoke`, `setup-claude` tests                                                         | S → T, D                  |
| E builder    | #350, #360                                  | T `packages/builder/vitest.config.ts`, `src/speed.test.ts`, new `src/speed-results.test.ts`                        | T only                    |
| F data       | #356 (rest)                                 | D `site.test.ts`, `delta.test.ts`                                                                                  | D only                    |
| G scanners   | #357                                        | G: new modules, tests, `docs/spec.md`; later the hosts' helpers, importers and specs                               | G → T, S, D               |

**Pull requests (8):** E alone, because it is worth merging by itself and needs several CI runs to show flakes. One each for T, S and D holding A to D (and F). One for G. Then one guard-git pull per host. Stream patches are merged into the repo's branch with `git apply -3`, one commit per issue.

## Waves

| Wave | Runs in parallel                                                                                                                                        | Depends on                     |
| ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------ |
| 0    | Worktrees, installs, issues to In progress, baseline timings                                                                                            | approval                       |
| 1    | A-lead: #349 + #351, then #348, #356, #358. B-lead: #348, then #359. C-lead: #353, #349, #354. D-lead: #352, #355. E: #350, then #360. F. G: design doc | 0                              |
| 2    | Ports of A to D, each as soon as its lead commit passes review. G: design review, **your approval**, then the modules                                   | that lead commit; G's approval |
| 3    | Per repo: merge patches, gate, whole-branch review, fixes, pull request. G: release pull request. Host patches for #357, written against G's branch     | 2                              |
| 4    | Merge E, T, S, D and G. Tag v0.3.0. Host pull requests for #357                                                                                         | 3                              |

- **Merge order:** E, T, S, D and G are independent; T's branch is rebased if E lands first. The tag follows G. Each host's #357 pull request follows the tag and that host's own pull request, because both edit `workflow.test.ts` or `log-escape.test.ts`. T's comes last and deletes the plan.
- **Single-stream stretches:** the baseline and final timings, because other work would distort them; and the G tag, which every host pull needs.
- **Within stream A** tasks run in sequence, because all edit one file. #358 is last: it moves what the others change. A is the longest stream, so its ports start commit by commit.
- **Load:** the test lock allows two test processes on this machine (12 cores, 18 GB), and telescope's full suite takes both. So at most four implementers at once, targeted test files while working, and full suites only before commits. All agents use `wf t` and `wf gate`, with the same lock.

## How each change is made

- **#349:** replace `each(shells)` with `shells[0]!` for those blocks.
- **#351:** keep full-job rows for one build, a newer incomplete build and malformed names, plus one more the mutation check shows is needed. Run all 12 through "Find the current build" alone. T has `findCurrentBuild`; port it to S and D.
- **#348:** one test feeds the raw `BAD_IDS` and `GOOD_IDS` to `jq` with the workflow's own `id_jq`. Each of the five places keeps two raw rows, one of them `9007199254740993`.
- **#353:** one `jq -rn --args "\$ARGS.positional[] | $escape_jq" "$@"` per shell.
- **#354:** drop the overrides and v9.9.9 sources from the matrix; test that `committedLock` and `committedPackageJson` of those two clones equal the repository's own. Keep the Dependabot clone.
- **#352, #355:** build once in `beforeAll`, `cpSync` for each test. Wrapper tests share one setup and restore the stub `cli.mjs`; the tests of odd paths and of both bash versions keep their own.
- **#359:** `pages.mjs` keeps one refusal, one peeled tag and the hostile-value rows. The two older id tables lose only the rows that `BAD_IDS` repeats; the `true` and hostile-string rows stay. D's id tests assert the exact quoted value, so its port takes the expected values from the parsed JSON.
- **#350, #360:** a sequencer extending `BaseSequencer` puts `speed.test.ts` first. Builds are kept in a `Map` by kind and seed, as `walkedOf` does in `graph-second.test.ts`, with frozen input. The "results of" groups move to `speed-results.test.ts`. Every hash stays.
- **#356:** share one result between publish tests with the same input, each requirement ID still cited; drop the listed `site` and `delta` rows, with "upstreams not an object" moved in-process.

**#357 direction, for its design doc:** G ships `source.mjs`, `scope.mjs` and `shell-env.mjs` with `.d.mts`, beside `log.mjs`, plus their tests and new GUARD requirements. Hosts import them from `guard-git/` and delete their copies and the scanner tests. Each host keeps the two tests in `shell-env.test.ts` that scan its own `scripts/*.sh` ("every shell script is checked" and the allowlist). G's own scans use the shipped `source.mjs`. `env-scan.ts` and `regexp-scan.ts` stay per repo. To settle there: `scope` needs `escapeRegExp`, which today comes from each host's `scripts/cli.mjs`; and the exact file list DATA-039's test pins.

## Your steps

Approve the #357 design, each pull request description and each merge. Push the v0.3.0 tag, and run the three `git subtree pull -S` commands, which guard-git reserves for the maintainer. I'll give you the exact commands.

## Verification

- **Coverage:** for each issue, run `wf mutate` on what its "Watch" line names. At least: remove `id_jq` at each of the five places; change the prune step's `select` lines; drop `pages.mjs`'s check; drop `uploadedNames` in `plan`; break `escape_jq`; make one test write to a shared fixture; make `committedLock` read the working tree (T); for #357, add a variable read to each host's `setup-claude.sh`. Every mutant must fail a test in every repo it applies to.
- **Requirement IDs:** the set cited by tests is the same before and after, per repo.
- **Time:** same commands before and after on a quiet machine: each repo's suite alone, then the three repo-level suites at once, which must pass. For E, compare the `test-packages` job over several CI runs (now about 1 min 45 s) and watch for flakes.
- **Reviews:** a task review per lead commit and per port; then `wf gate` and a fresh whole-branch reviewer per repo, plus one for the contract between G and the hosts. Repeat until no Critical or Important finding is left.
- **Last tasks:** update living specs and run the spec-gap audit in the #357 pull requests, which change requirements. The test-only pull requests skip the audit and say so.
- **Close:** each issue with `board done` and its measured saving, then #347.

No rules or legal review: nothing here touches game content.
