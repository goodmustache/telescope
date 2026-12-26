# Telescope

Telescope is a free, no-tracking, static single-page app for **Starfinder Second Edition** players: character building, a play aid that computes every value with a modifier breakdown, Starfinder Society chronicle tracking, and upgrading characters as new data releases. It is published on GitHub Pages (<https://goodmustache.github.io/telescope/> semver, `…/telescope/delta/` delta) and loads game data at runtime from the origin of `SF2E_DATA_URL` (<https://goodmustache.github.io/sf2e-data/> by default).

## Layout

- `apps/web`: SvelteKit (Svelte 5 runes) UI **only**: routes, components, styling. Static SPA via `adapter-static`, hash routing, CSP in `apps/web/csp.ts`, SvelteKit config in `apps/web/vite.config.ts` (Kit 3 has no `svelte.config.js`). App-internal imports use `#lib/*`. Base path: ARCH-002. Playwright tests in `apps/web/e2e`.
- `packages/ruleset`, `packages/character`, `packages/builder`, `packages/society`: Pure TypeScript engines (`@telescope/*`); `builder` turns a character file and a resolved ruleset into open choices, problems, the owned items and a computed sheet (`docs/specs/builder.md`). They **never** import Svelte, SvelteKit, DOM APIs, the Node types or app code (ARCH-001: `lib: ["ES2024"]`, `types: []`, Oxlint `no-restricted-imports`, `tests/architecture.test.ts`). Runtime dependencies: only `@bufbuild/protobuf` and `@goodmustache/sf2e-schema`.
- `tests/`: Repo-level vitest tests.
- `guard-git/`: The shared [guard-git](https://github.com/goodmustache/guard-git) subtree (REPO-006): hooks, spec check, workflow agents and skills, linked into `.claude/` (REPO-009). Never edit it here.
- `scripts/`: The guard, setup-claude and the release scripts.
- `docs/specs`: Living specs, the source of truth for behavior. `docs/rulings.md` is the rulings log; `docs/versioning.md` covers releases.
- `LEGAL.md`: CUP and ORC notices, rendered by the app's footer and `/legal` page. Never edit without explicit approval.

## Commands

```sh
bun install
bun run guard           # no PDFs/raw tracked, legal notices present
bun run spec:check      # spec <-> test traceability
bun run lint            # type-aware Oxlint, ESLint for Svelte, bun fmt --check (fix: bun run format)
bun run typecheck       # tsrs for engines + tests/, svelte-check for apps/web
bun run test            # vitest: every package and repo-level tests/
bun run test:packages   # vitest: every package
bun run test:repo       # vitest: repo-level tests/
bun run release:check   # version vs. tags and CHANGELOG.md
bun run checks          # spec:check, release:check, lint and typecheck together
BASE_PATH=/telescope bun run build   # empty or unset BASE_PATH serves at the root
bun run test:e2e        # Playwright (Chromium) on the production build; first: cd apps/web && bunx --bun playwright install chromium
```

**Toolchain.** Engines and `tests/` type-check with tsrs (Rust port of TypeScript 7.1; `tsrs-lint` is Oxlint's type-aware backend); `apps/web`, typescript-eslint and svelte-check need the `typescript@6` compiler API. No `package.json` outside `guard-git/` depends on `typescript@7` or `oxlint-tsgolint`. Why: `README.md` › Toolchain.

**Releases.** Delta publishes on every push to `main`, semver on a push that changes `version` in the root `package.json` (`.github/workflows/publish.yml`; rules `docs/specs/release.md`). Cutting a release, the release scripts and fork variables (`SF2E_SCHEMA_REPO`, `SF2E_SCHEMA_VERSION`, `SF2E_DATA_URL`; RELEASE-011, RELEASE-012): `docs/versioning.md`. Don't merge workflow edits while a release is pending, and don't tag by hand otherwise.

## How work is done: Spec-Driven Development (mandatory)

[docs/workflow.md](docs/workflow.md) is the process for all repos: board and issues (GitHub Project [goodmustache #1](https://github.com/orgs/goodmustache/projects/1); `gh project item-edit` needs the `project` token scope), plans, rules and plan reviews, subagents, commits, pull requests, merging. The spec loop is [docs/specs/README.md](docs/specs/README.md).

- Brainstorm (`superpowers:brainstorming`; design doc in `docs/superpowers/specs/` naming the requirement IDs it adds, changes or removes), then update the living spec **before** code. Tests cite IDs as `[AREA-NNN]`.
- A change that makes or depends on a ruling against the official rules adds or updates its entry in [docs/rulings.md](docs/rulings.md) (the single rulings record for all three repos) with the spec change. Code citing one ends its `Modelling choice:` line with `(RULING-NNN)`.
- Plan (`superpowers:writing-plans`, in `docs/superpowers/plans/`); the last task is "update living specs and run spec-gap-audit", followed only by spec compaction and the pre-PR review. Implement test-first (`superpowers:test-driven-development`, `superpowers:subagent-driven-development`).
- Verify with `bun run spec:check`, the `spec-gap-audit` skill (or `spec-auditor` agent) and `bun scripts/repo-guard.mjs`. CodeQL (`.github/workflows/codeql.yml`) must report no open alert in the PR's diff. Run `legal-check` when game data, UI text, branding, network calls or dependencies change.
- Classify each bug as _spec missing_, _spec wrong_ or _code violates spec_, fix the spec where needed, and add a regression test citing the ID.
- A schema change starts as an sf2e-schema spec and gets a semver tag; each consumer treats a pin bump as its own spec.

## Hard rules

- **Never commit source PDFs** or raw extraction output (`*.pdf`, `raw/`). The books live in `Starfinder PDFs/` beside the repo checkouts. The githooks (GUARD-001) and the Claude Code hook (GUARD-004) in [guard-git/docs/spec.md](guard-git/docs/spec.md) refuse them locally; CI's per-commit guard is the gate (REPO-001, REPO-003).
- **Read rules from the corpus, not the PDFs.** The corpus is `raw/corpus/` in the sf2e-data checkout beside this repo (`bun run extract` builds it; query with `bun run corpus find|grep|show|page|cite|check-citations|errata` there). PDFs are the fallback for tables, icons and `needsReview` blocks.
  - Never paste corpus text into repos, issues or PRs; a block's `class` is a heuristic, not legal clearance.
  - Never read the PDF folder's `Supplement/` subfolder (`extract` skips it).
  - Society scenario PDFs: read only their Chronicle Sheet pages, except that the scenario's ORC attribution may be read from any page.
- **Legal.** Keep the Paizo Community Use Policy (CUP) notice verbatim, with the ORC notice and attribution in `LEGAL.md` (also in the footer and `/legal`). Game _mechanics_ text may be reproduced verbatim under ORC, with attribution. Reserved Material can't be copied: proper nouns (except as names and descriptive references), lore, flavor, story, dialogue, art and trade dress. No Paizo art, logos or trade dress.
- **Free, with no tracking.** No analytics, telemetry, ads, accounts, gates, third-party fonts or CDNs. No network origins beyond `'self'` and the configured data origin (`goodmustache.github.io` by default).
- **Companion, not a game engine.** Telescope fully calculates the character's numbers (every bonus and penalty from equipment, boons, feats, spell effects, conditions and so on, with stacking and breakdowns) and tracks state the player enters. It doesn't adjudicate outcomes against the GM's numbers or run encounters or NPCs. An optional dice roller is planned, so an engine that produces a roll describes it as structured data the roller can use, never only as text.
- **`guard-git/` is a subtree.** Never edit it or run `bun install` inside it; changes go through the guard-git repository and a `git subtree pull`.
- **Cite rules in code.** Code implementing a rule, modifier, adjustment or errata carries a `Rules: <book title> › <level> › … › <entry>` line per source (e.g. `Rules: Starfinder Player Core › Conditions Appendix › List of Conditions › Off-Guard`; `corpus cite` prints it). Every printed level in title case; a heading printed again below a same-named level is its own level; no level from the PDF bookmarks or table of contents alone (Chronicle Sheet is the one exception); parentheses kept; boxed sidebars count; chapter numbers and side tabs omitted; no page, line or gloss. Errata and Society rulings cite their document and section. A rule with no book source says `Modelling choice: <why>`. Specs name book and page.
- **Never force-push `main`.** On a pull request branch, `git push --force-with-lease` may replace pushed commits, never plain `--force`. Push only when the user asks.
- `docs/superpowers/**` are dated cycle records, not current behaviour; `docs/specs` wins on conflict.

## Tooling

- Bun (version in `package.json`), `bash`, `/bin/dash` (the Bun and gh test stubs run under it), `jq`, `git`, `gh`, `tar`, tsrs and Oxlint (pinned in `package.json`; ESLint remains for Svelte files).
- Set `DO_NOT_TRACK=1` in your shell: the guards, hooks, language-server wrapper, schema install and site build run Bun with an empty `--config` that skips `bunfig.toml`'s `telemetry = false` (RELEASE-007).
- Run `scripts/setup-claude.sh` once per clone: it sets `core.hooksPath` to `guard-git/githooks` (the Claude Code hook blocks commits and branch moves until it is set) and installs the plugins enabled in `.claude/settings.json` (REPO-007).
