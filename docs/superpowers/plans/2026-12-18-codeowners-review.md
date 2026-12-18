# Code owners and Dependabot assignee plan

Design: [2026-12-18-codeowners-review-design.md](../specs/2026-12-18-codeowners-review-design.md).

1. **T, S, D and G, in parallel.** In each repository, add the Dependabot assignee test (`tests/dependabot.test.ts` in T, `test/dependabot.test.ts` elsewhere) and a code owners test (`tests/codeowners.test.ts` in T, `test/codeowners.test.ts` elsewhere) citing the new requirement, and see them fail. Add `assignees: [XenoPhex]` to both Dependabot entries and add `.github/CODEOWNERS`. Update the specs: REPO-013 and REPO-015 in `docs/specs/repo-hygiene.md` (T); SCHEMA-014 in `docs/specs/schema-tooling.md` (S) and DATA-033 in `docs/specs/data-pipeline.md` (D), each "Per T REPO-015"; GUARD-030 and GUARD-033 in `docs/spec.md` (G). Add the new test files to each spec's test list.
2. Run `guard`, `spec:check`, `lint`, `typecheck` and `test` in each repository.
3. Update living specs and run spec-gap-audit.
4. Pre-PR review.
