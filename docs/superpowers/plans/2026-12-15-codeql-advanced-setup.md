# CodeQL advanced setup plan

Design: [2026-12-15-codeql-advanced-setup-design.md](../specs/2026-12-15-codeql-advanced-setup-design.md). Card: [telescope#210](https://github.com/goodmustache/telescope/issues/210), sub-issues #211 (G), #212 (T), #213 (S), #214 (D).

1. **G.** Write `test/codeql.test.ts` citing GUARD-031 and see it fail. Add `.github/workflows/codeql.yml` and GUARD-031.
2. **T, S and D, in parallel.** Copy G's workflow, changing only the ID in its first comment. Write `codeql.test.ts` citing REPO-014, SCHEMA-012 or DATA-029 first. Let RELEASE-007's publishing-workflow test allow exactly `codeql.yml analyze security-events: write`; add `codeql.yml` to the exact workflow and YAML lists and to the workflow inventory, keeping it out of the Bun-workflow lists.
3. Run `bun run guard`, `spec:check`, `lint`, `typecheck` and `test` in each repository, one at a time.
4. Per repository, in the order G, T, S, D: turn default setup off, open the PR (for G, also add the two `Analyze` checks to its ruleset), merge it once `Analyze` and CI pass, then delete the default-setup configurations under Tool status and compare main's alerts with those before.
5. Have Dependabot rebase guard-git#23 to confirm its commit gets the `Analyze` checks.
6. Update living specs and run spec-gap-audit.
