# CodeQL advanced setup design

Card: [telescope#210](https://github.com/goodmustache/telescope/issues/210). Repos: guard-git (G), telescope (T), sf2e-schema (S), sf2e-data (D). Requirements added: GUARD-031 (G), REPO-014 (T), SCHEMA-012 (S), DATA-029 (D), the last two following REPO-014. Requirement changed: RELEASE-007 in T, S and D.

## Goal

Every pull request, including those Dependabot opens, gets the `Analyze (actions)` and `Analyze (javascript-typescript)` checks without a hand-made commit.

## Design

GitHub's CodeQL default setup analyses no commit Dependabot wrote: its check reports the configurations as not found and no `Analyze` job runs, so the rulesets that require those checks block every Dependabot PR. Each repository runs CodeQL from `.github/workflows/codeql.yml` instead, with default setup turned off (uploads from a workflow are rejected while it is on).

The workflow repeats what default setup did, so the required checks and the existing alerts carry over: languages `actions` and `javascript-typescript` in a matrix, `build-mode: none`, categories `/language:<language>`, job names `Analyze (<language>)`, the default query suite, pushes to `main`, every pull request and a weekly run. The job grants itself `security-events: write`; Dependabot's token is read-only unless a workflow's `permissions` raise it. That grant is the only write permission outside `publish.yml`, so RELEASE-007 names it. The Bun-workflow rules (action allow-list, setup-bun, cache, upstreams file) don't apply to a workflow that runs no Bun; the new tests pin its actions instead. All four repositories are public, so code scanning and the Actions minutes cost nothing on the Free plan.

After each merge, the stale default-setup configurations are deleted under Security, Code scanning, Tool status; until then every PR's CodeQL check stays neutral. guard-git's ruleset gains the two `Analyze` checks the hosts already require.
