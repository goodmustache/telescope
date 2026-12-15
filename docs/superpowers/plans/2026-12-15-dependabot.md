# Dependabot plan

Design: [2026-12-15-dependabot-design.md](../specs/2026-12-15-dependabot-design.md). Card: [telescope#192](https://github.com/goodmustache/telescope/issues/192), sub-issues #193 (T), #194 (S), #195 (D).

1. **T.** Write `tests/dependabot.test.ts` citing REPO-013 and see it fail. Add `.github/dependabot.yml`, add it to the REPO-004 YAML list in `tests/workflow.test.ts`, and add REPO-013 to `docs/specs/repo-hygiene.md` with the new test in its intro.
2. **S and D, in parallel.** Same pattern: `test/dependabot.test.ts` citing SCHEMA-011 (S, `docs/specs/schema-tooling.md`) or DATA-028 (D, `docs/specs/data-pipeline.md`), each written "Per T REPO-013; here: ..." with the repository's differences. S has no ignore and no typescript-eslint group; D ignores the schema pin, has no typescript-eslint group and excludes `pdfjs-dist` from the general group. Both tests check the file is printable ASCII.
3. Run `bun run guard`, `spec:check`, `lint`, `typecheck` and `test` in each repository.
4. Update living specs and run spec-gap-audit.
