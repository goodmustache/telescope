# Notice order and dev-server LEGAL.md: plan

Issue #239.

1. Order. Add a test in `tests/log-escape.test.ts` that reads the `required` list from `scripts/repo-guard.mjs` and expects it to equal the test's notice list, in the sf2e-schema and sf2e-data order (trade-dress sentence fourth). Watch it fail, reorder both lists, reorder the REPO-002 sentence in `docs/specs/repo-hygiene.md`.
2. Dev server. Add a `legalNotices` middleware test in `apps/web/legal-plugin.test.ts` (serves `${base}/LEGAL.md` as text/markdown, passes every other URL on). Watch it fail, add `configureServer`, pass the configured base, update LEGAL-001. Check by hand with `BASE_PATH=/telescope bun run dev` and curl.
3. Run lint, typecheck, test, test:e2e, spec:check, guard and release:check.
