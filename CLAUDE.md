# Telescope

Telescope is a free, no-tracking, static single-page app for **Starfinder Second Edition** players: build characters, a play aid that computes every value with a modifier breakdown, Starfinder Society chronicle tracking, and upgrading characters as new data releases. goodmustache publishes it on GitHub Pages at <https://goodmustache.github.io/telescope/> (semver) and <https://goodmustache.github.io/telescope/delta/> (delta). It loads game data at runtime from the configured data origin, the origin of `SF2E_DATA_URL` (<https://goodmustache.github.io/sf2e-data/> by default).

## Layout

| Path                                                                             | What lives there                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `apps/web`                                                                       | SvelteKit (Svelte 5 runes) UI **only**: routes, components, styling. Static SPA via `adapter-static`, hash routing, CSP in `apps/web/csp.ts`, SvelteKit config in `apps/web/vite.config.ts` (Kit 3 has no `svelte.config.js`). App-internal imports use `#lib/*`. Base path: ARCH-002.                                                                                                                                                                                                                        |
| `packages/ruleset`, `packages/character`, `packages/builder`, `packages/society` | Pure TypeScript engines (`@telescope/*`); `builder` turns a character file and a resolved ruleset into open choices, problems, the owned items and a computed sheet (`docs/specs/builder.md`). They must **never** import Svelte, SvelteKit, DOM APIs, the Node types or app code. Enforced by `lib: ["ES2024"]` and `types: []`, Oxlint `no-restricted-imports` and `tests/architecture.test.ts` (ARCH-001). The only runtime dependencies allowed are `@bufbuild/protobuf` and `@goodmustache/sf2e-schema`. |
| `tests/`                                                                         | Repo-level vitest tests.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| `guard-git/`                                                                     | The shared [guard-git](https://github.com/goodmustache/guard-git) subtree (REPO-006): the git hooks, the Claude Code hook, the log helpers, the spec check (`spec-check.mjs`) and its Stop hook (`stop-spec-check.mjs`), the `spec-gap-audit` skill, the `spec-auditor` agent and the six workflow agents, which `.claude/` loads through committed symbolic links (REPO-009). Never edit it here.                                                                                                            |
| `scripts/`                                                                       | The guard, setup-claude and the release scripts.                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `apps/web/e2e`                                                                   | Playwright tests against the production build (`vite preview`) under `BASE_PATH`.                                                                                                                                                                                                                                                                                                                                                                                                                             |
| `docs/specs`                                                                     | Living specs (source of truth for behavior); `docs/versioning.md` is the semver policy.                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `LEGAL.md`                                                                       | CUP and ORC notices. Rendered by the app's footer and `/legal` page. Never edit without explicit approval.                                                                                                                                                                                                                                                                                                                                                                                                    |

## Commands

```sh
bun install
bun run dev             # SvelteKit dev server
bun run guard           # no PDFs/raw tracked, legal notices present
bun run spec:check      # spec <-> test traceability
bun run lint            # type-aware Oxlint (.oxlintrc.json), then ESLint for Svelte, then bun fmt --check   (bun run format to fix: bun fmt, the fixers, bun fmt)
bun run typecheck       # tsrs for engines + tests/, svelte-check for apps/web
bun run test            # vitest: every package, then repo-level tests/
bun run release:check   # root package.json version vs. tags and CHANGELOG.md (CI runs it)
BASE_PATH=/telescope bun run build   # BASE_PATH empty or unset serves the app at the root
bun run test:e2e        # Playwright (Chromium); builds with BASE_PATH (/telescope when unset) and runs vite preview
```

First time only: `cd apps/web && bunx --bun playwright install chromium`.

Release scripts: `bun scripts/release.mjs plan ...`, `bun scripts/delta.mjs plan ...`, `bun scripts/upstream.mjs install --channel <delta|semver> --out <file>` (a delta install, or a semver one other than the pin, needs `GITHUB_ACTIONS=true`), `bun scripts/build-site.mjs ...` (RELEASE-008) and `bun scripts/pages.mjs --out <dir>` (needs `GH_REPO` and `GH_TOKEN`). The site scripts need an absent or empty output directory.

## Releases

Two channels, delta (every push to `main`) and semver (a push that changes `version` in the root `package.json`), published by `.github/workflows/publish.yml`. Rules: `docs/specs/release.md`. Cutting a release, channels and manual runs: [docs/versioning.md](docs/versioning.md). Forks choose the schema with `SF2E_SCHEMA_REPO` and `SF2E_SCHEMA_VERSION` and the data origin with `SF2E_DATA_URL` (RELEASE-011, RELEASE-012; `README.md`). Don't merge workflow edits while a release is pending, and don't tag by hand otherwise.

## tsrs and the Svelte toolchain

tsrs (`tsrs` type-checks, `tsrs-lint` is Oxlint's type-aware backend) has its own JavaScript API (`./sync`, `./async`) but doesn't provide the `typescript` package, whose compiler API SvelteKit 3 (`typescript ^6` peer), svelte-check (`^5 || ^6`) and typescript-eslint (`<6.1`) all import, so:

- **Engine packages** depend on `tsrs`; their `typecheck` is `tsrs --noEmit -p tsconfig.json`.
- **Root** depends on `tsrs` and on `typescript@6` (resolved by `@typescript-eslint/parser` and `svelte-check`; `tests/architecture.test.ts` parses the engine files with it). `bun run typecheck` checks `tests/` with `tsrs --noEmit -p tsconfig.json`. No `package.json` outside `guard-git/` depends on `typescript@7` or `oxlint-tsgolint`.
- **apps/web** depends on `typescript@6`; it is type-checked by `svelte-check`, which uses TS 6.

Revisit when SvelteKit, svelte-check and typescript-eslint support a native TypeScript's API (typescript-eslint already has an optional `@typescript/native` peer for 7.1+).

## Project family

| Repo                                                       | Role                                                                                           |
| ---------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| [telescope](https://github.com/goodmustache/telescope)     | The SvelteKit SPA, plus pure-TypeScript engines (`ruleset`, `character`, `builder`, `society`) |
| [sf2e-schema](https://github.com/goodmustache/sf2e-schema) | The data model: Protobuf as source of truth, plus generated TypeScript and JSON Schema         |
| [sf2e-data](https://github.com/goodmustache/sf2e-data)     | Versioned game data (YAML), grouped by source and release date, licensed under ORC             |

The cross-repo roadmap is the GitHub Project [goodmustache #1](https://github.com/orgs/goodmustache/projects/1): one draft item per Superpowers cycle (S0, S1, …), with `Step`, `Repos` and `Status` fields. When a step's brainstorm starts, set its item's Status to In progress; when its living spec reaches `status: implemented` and all its sub-issues are Done, set it to Done (`gh project item-edit`, which needs the `project` token scope).

## How work is done: Spec-Driven Development (mandatory)

Every feature and bug fix (tests cite IDs as `[AREA-NNN]`) follows the workflow in [docs/specs/README.md](docs/specs/README.md): brainstorm (`superpowers:brainstorming`, design doc in `docs/superpowers/specs/` naming the requirement IDs it adds, changes or removes), update the living spec first (when the change makes or depends on a ruling against the official rules, add or update its entry in [docs/rulings.md](docs/rulings.md) with the spec change, before code; the log is the single record of rulings for all three repos, and code citing one ends its `Modelling choice:` line with `(RULING-NNN)`), plan (`superpowers:writing-plans`, plan in `docs/superpowers/plans/`, last task "update living specs and run spec-gap-audit", followed only by spec compaction and the pre-PR review), implement with TDD (`superpowers:test-driven-development`, `superpowers:subagent-driven-development`), then verify.

[docs/workflow.md](docs/workflow.md) covers the rest for all the repos: board and issues, plans, rules and plan reviews, subagents, commits, pull requests and merging.

Verify with `bun run spec:check`, the `spec-gap-audit` skill (or the `spec-auditor` agent) and `bun scripts/repo-guard.mjs`. CodeQL code scanning (`.github/workflows/codeql.yml`) runs on every PR and must report no open alert in the PR's diff. Run `legal-check` when game data, UI text, branding, network calls or dependencies change.

Classify each bug as _spec missing_, _spec wrong_ or _code violates spec_, fix the spec where needed, and add a regression test that cites the ID. A schema change starts as an sf2e-schema spec and gets a semver tag; consumers pin schema versions, and each treats a version bump as its own spec.

## Hard rules

- **Never commit source PDFs** or raw extraction output (`*.pdf`, `raw/`). The user's books live outside the repos, in the `Starfinder PDFs/` folder beside the repo checkouts. The githooks (GUARD-001) and the Claude Code hook (GUARD-004) in [guard-git/docs/spec.md](guard-git/docs/spec.md) refuse them locally; CI's per-commit guard is the gate (REPO-001, REPO-003).
- **Read rules from the corpus, not the PDFs.** The corpus is `raw/corpus/` in the sf2e-data checkout beside this repo (built there with `bun run extract`; query it by running `bun run corpus find|grep|show|page|cite|check-citations|errata` in that checkout). The PDFs are the fallback for tables, icons and `needsReview` blocks. Never paste corpus text into repos, issues or PRs; a block's `class` is a heuristic, not legal clearance. `extract` skips the PDF folder's `Supplement/` subfolder (never read those PDFs), and Society scenario PDFs contribute only their Chronicle Sheet pages (never read the other scenario pages, except that a scenario's ORC attribution may be read from any page).
- **Legal.**
  - Keep the Paizo Community Use Policy (CUP) notice verbatim, along with the ORC notice and attribution in `LEGAL.md`. The app's footer and `/legal` page also carry them.
  - Game _mechanics_ text may be reproduced verbatim under ORC, with attribution.
  - Reserved Material can't be copied: proper nouns (except as names and descriptive references), lore, flavor, story, dialogue, art and trade dress. Don't use Paizo art, logos or trade dress.
- **Free, with no tracking.** No analytics, telemetry, ads, accounts, gates, third-party fonts or CDNs. Add no network origins beyond `'self'` and the configured data origin (`goodmustache.github.io` by default).
- **Companion, not a game engine.** Telescope fully calculates the character's numbers (every bonus and penalty from equipment, boons, feats, spell effects, conditions and so on, with the stacking rules and breakdowns) and tracks state the player enters. It doesn't adjudicate outcomes against the GM's numbers or run encounters or NPCs. An optional dice roller is planned for later, so an engine that produces a roll should describe it as structured data the roller can use, never only as text.
- **`guard-git/` is a subtree.** Never edit it or run `bun install` inside it; changes go through the guard-git repository and a `git subtree pull`.
- `docs/superpowers/**` are dated cycle records, not current behaviour; `docs/specs` wins on conflict.
- **Cite rules in code.** Code implementing a rule, modifier, adjustment or errata carries a `Rules: <book title> › <level> › … › <entry>` line (e.g. `Rules: Starfinder Player Core › Conditions Appendix › List of Conditions › Off-Guard`; `corpus cite` prints it), one per source, with every printed level in title case (a heading printed again below a same-named level is its own level; no level comes from the PDF bookmarks or table of contents alone, Chronicle Sheet being the one named exception; parentheses kept; boxed sidebars count as levels; chapter numbers and side tabs omitted) and no page, line or gloss; errata and Society rulings cite their document and section; a rule with no book source says `Modelling choice: <why>`. Specs name book and page.
- **Never force-push `main`.** On a pull request branch, `git push --force-with-lease` may replace commits already pushed, never plain `--force`. Push only when the user asks you to.

## Tooling

- Bun 1.4.5 (package manager and runtime), `bash`, `dash` (`/bin/dash`, which the Bun and gh test stubs run under), `jq`, `git`, `gh`, `tar`, tsrs 7.1.0-rc.5 (Rust port of the TypeScript 7.1 native compiler: `tsrs` type-checks and `tsrs-lint` is Oxlint's type-aware backend), and Oxlint 1.97.0 (type-aware lint; ESLint remains for Svelte files).
- Set `DO_NOT_TRACK=1` in your shell: the guards, hooks, language-server wrapper, schema install and site build run Bun with an empty `--config` that skips `bunfig.toml`'s `telemetry = false` (RELEASE-007).
- Run `scripts/setup-claude.sh` once per clone: it sets `core.hooksPath` to `guard-git/githooks` (the Claude Code hook blocks commits and branch moves until it is set) and installs the plugins enabled in `.claude/settings.json` (REPO-007).
