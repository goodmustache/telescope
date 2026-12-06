# Repository guard and untrusted-value catch-up: plan

Design: `docs/superpowers/specs/2026-12-05-guard-catchup-design.md`. Specs: `docs/specs/repo-hygiene.md` (REPO-001..004), `docs/specs/release.md` (RELEASE-009, RELEASE-010).

Every task: RED against the old code first; one mutant per test, per escape call site and per helper call site; tests cite IDs. Copies come from sf2e-data `main` and keep their SPDX header; each difference goes in the copy-diff table.

1. **Specs, design and plan** (this document). Specs stay `draft`.
2. **Helpers and scans.** Port `scripts/cli.mjs` (+ `cli.d.mts`), `tests/helpers/{env,env-scan,regexp-scan,source}.ts`, and `cli`, `log-escape`, `regexp`, `source` and `env` tests. Widen the root `tsconfig` include to the `.d.mts` files. Fix every hit the scans find in existing code:
   - `spec-check.mjs`: `main()` with a top-level catch, escaped paths and IDs, `escapeRegExp` where text meets a regex.
   - `stop-spec-check.mjs`: `=== true`, env built by name, top-level catch.
   - `playwright.config.ts`: `CI === "true"`, a `webServer.env` with only `PATH`, `HOME` and `BASE_PATH`.
   - `vite.config.ts`: the rejected `BASE_PATH` printed escaped.
   - `tests/*`: tracked files from `git ls-files` instead of a filesystem walk; `testEnv` for children; stubs keyed by full argv; exact assertions.
3. **Guard.** Port `repo-guard.mjs` (`--staged`, `--commits`, `forbidden()`, telescope's notice list for REPO-002), `.githooks/pre-commit` and `reference-transaction`, `guard-git.mjs`, `setup-claude.sh` (`core.hooksPath`) and their tests. `ci.yml`: `defaults.run.shell: bash`, `fetch-depth: 0`, `persist-credentials: false`, no `pull_request` branch filter, and the base-guard `--commits` step. `pages.yml`: `persist-credentials: false`, deploy `timeout-minutes`. The workflow tests (REPO-004, ASCII YAML). `.claude/settings.json`: `git push` under `ask`, no `buf` allows.
4. **Docs.** CLAUDE.md (verify step with CodeQL, the PDF rule's hooks, tooling, `core.hooksPath`; no buf). Specs to `implemented`. Update living specs and run spec-gap-audit; run legal-check.
5. **Gate and review.** Every CI command (tests plain, under `env -i PATH HOME`, with `GITHUB_ACTIONS=true`), Psych over every tracked YAML, the copy diff; a fresh no-context review with the findings ledger as its checklist; back to plan mode.
