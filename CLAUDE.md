# Telescope

Telescope is a free, no-tracking, static single-page app for **Starfinder Second Edition** players: build characters, a play aid that computes every value with a modifier breakdown, Starfinder Society chronicle tracking, and upgrading characters as new data releases. goodmustache publishes it on GitHub Pages at <https://goodmustache.github.io/telescope/> (semver) and <https://goodmustache.github.io/telescope/delta/> (delta). It loads game data at runtime from the configured data origin, the origin of `SF2E_DATA_URL` (<https://goodmustache.github.io/sf2e-data/> by default).

## Layout

| Path | What lives there |
|---|---|
| `apps/web` | SvelteKit (Svelte 5 runes) UI **only**: routes, components, styling. Static SPA via `adapter-static`, hash routing, CSP in `apps/web/csp.ts`, SvelteKit config in `apps/web/vite.config.ts` (Kit 3 has no `svelte.config.js`). App-internal imports use `#lib/*`. The app works under the configured base path (empty by default; `/telescope` in e2e and on the published site, which takes it from `actions/configure-pages`). |
| `packages/ruleset`, `packages/character`, `packages/society` | Pure TypeScript engines (`@telescope/*`). They must **never** import Svelte, SvelteKit, DOM APIs or app code. Enforced by `lib: ["ES2024"]`, Oxlint `no-restricted-imports` and `tests/architecture.test.ts` (ARCH-001). The only runtime dependencies allowed are `@bufbuild/protobuf` and `@goodmustache/sf2e-schema`. |
| `tests/` | Repo-level vitest tests (architecture, privacy, legal, and the scripts and workflows). |
| `guard-git/` | The shared [guard-git](https://github.com/goodmustache/guard-git) subtree: the git hooks, the Claude Code hook and the log helpers, plus the spec check (`spec-check.mjs`), its Stop hook (`stop-spec-check.mjs`), and the `spec-gap-audit` skill and `spec-auditor` agent, which `.claude/` loads through two committed symbolic links. Never edit it here; update it with `git subtree` as its README says. `bun scripts/guard-git-drift.mjs` checks that it is a tagged release. |
| `scripts/` | The guard, setup-claude and the release scripts; `.github/workflows/publish.yml` runs the release scripts. |
| `apps/web/e2e` | Playwright tests against the production build served by `vite preview` under `BASE_PATH` (`/telescope` when unset). |
| `docs/specs` | Living specs (source of truth for behavior); `docs/versioning.md` is the semver policy. The cross-repo roadmap is the GitHub Project [goodmustache #1](https://github.com/orgs/goodmustache/projects/1). |
| `LEGAL.md` | CUP and ORC notices. Rendered by the app's footer and `/legal` page. Never edit without explicit approval. |

## Commands

```sh
bun install
bun run dev             # SvelteKit dev server
bun run guard           # no PDFs/raw tracked, legal notices present
bun run spec:check      # spec <-> test traceability
bun run lint            # type-aware Oxlint (.oxlintrc.json), then ESLint for Svelte, then Prettier check   (bun run format to fix)
bun run typecheck       # tsc (TS 7) for engines + tests/, svelte-check for apps/web
bun run test            # vitest: every package, then repo-level tests/
bun run release:check   # root package.json version vs. tags and CHANGELOG.md (CI runs it)
BASE_PATH=/telescope bun run build   # BASE_PATH empty or unset serves the app at the root
bun run test:e2e        # Playwright (Chromium); builds with BASE_PATH (/telescope when unset) and runs vite preview
```

First time only: `cd apps/web && bunx --bun playwright install chromium`.

Scripts behind the release workflow: `bun scripts/release.mjs plan ...` (versions), `bun scripts/delta.mjs plan ...` (when delta rebuilds), `bun scripts/upstream.mjs install --channel <delta|semver> --out <file>` (resolves and installs the schema; a delta install, or a semver one other than the pin, needs `GITHUB_ACTIONS=true`), `bun scripts/build-site.mjs --channel <delta|semver> --commit <sha> --upstreams <file> --base-path <pages base> --out <dir>` (a channel's site) and `bun scripts/pages.mjs --out <dir>` (assembles Pages from release assets; needs `GH_REPO` and `GH_TOKEN`). The site scripts need an absent or empty output directory.

## Releases

Two channels, both published by `.github/workflows/publish.yml` (`docs/specs/release.md`):

- **delta**: every push to `main`. Prerelease and moving tag `delta`; Pages `<pages base>/delta/`. Built with the schema's `delta`. `git fetch --tags` refuses to update an existing local `delta` without `--force`.
- **semver**: a push that changes `version` in the root `package.json`, usually a merged PR. A version below the highest merged release tag fails, unless it is already released, which releases nothing. Lightweight, unsigned tag and release `vX.Y.Z`; Pages root, which redirects to `delta/` until a first semver release with a site exists. Built with the schema pinned in `packages/ruleset/package.json`.

Each channel's site is a separate build for its own base path. A release is cut by merging a PR that sets `version` in the root `package.json` and the `## X.Y.Z` section of `CHANGELOG.md`. Nothing else is manual for a normal release (see `docs/versioning.md` for a refused tag and a force-push); `bun run release:check` enforces it. `version` stays `0.0.0` until the first release.

Forks choose the schema with the variables `SF2E_SCHEMA_REPO` and `SF2E_SCHEMA_VERSION`, and the data origin with `SF2E_DATA_URL`; the footer's issues link follows the fork's own repository. See `README.md`. Don't merge workflow edits while a release is pending: GitHub may refuse to tag a commit whose workflow files differ from `main`'s. Don't tag by hand otherwise.

## TypeScript 7 and the Svelte toolchain

TypeScript 7.0 (native compiler) ships no JavaScript compiler API, and its package only provides a `tsc` binary (there is no `tsgo` binary in 7.0.2). SvelteKit 3 (`typescript ^6` peer), svelte-check (`^5 || ^6`) and typescript-eslint (`<6.1`) all need that API, so:

- **Engine packages** depend on `typescript@7.0.2`; their `typecheck` is `tsc -p tsconfig.json` (TS 7).
- **Root** depends on `typescript@6` (resolved by `@typescript-eslint/parser` and `svelte-check`) plus `typescript7` (an npm alias of `typescript@7.0.2`). `bun run typecheck` checks `tests/` with `bun node_modules/typescript7/bin/tsc`.
- **apps/web** depends on `typescript@6`; it is type-checked by `svelte-check`, which uses TS 6.

Revisit when SvelteKit, svelte-check and typescript-eslint support TS 7's API (typescript-eslint already has an optional `@typescript/native` peer for 7.1+).

## Project family

| Repo | Role |
|---|---|
| [telescope](https://github.com/goodmustache/telescope) | The SvelteKit SPA, plus pure-TypeScript engines (`ruleset`, `character`, `society`) |
| [sf2e-schema](https://github.com/goodmustache/sf2e-schema) | The data model: Protobuf as source of truth, plus generated TypeScript and JSON Schema |
| [sf2e-data](https://github.com/goodmustache/sf2e-data) | Versioned game data (YAML), grouped by source and release date, licensed under ORC |

The cross-repo roadmap is the GitHub Project [goodmustache #1](https://github.com/orgs/goodmustache/projects/1): one draft item per Superpowers cycle (S0, S1, …), with `Step`, `Repos` and `Status` fields. When a step's brainstorm starts, set its item's Status to In progress; when its living spec reaches `status: implemented`, set it to Done (`gh project item-edit`, which needs the `project` token scope).

## How work is done: Spec-Driven Development (mandatory)

Every feature and every bug fix follows this loop, using the **Superpowers** plugin:

1. **Brainstorm** with the `superpowers:brainstorming` skill. The design doc goes in `docs/superpowers/specs/` and must name the requirement IDs it adds, changes or removes.
2. **Update the living spec first.** Edit `docs/specs/<capability>.md` (conventions are in `docs/specs/README.md`) before writing any code.
3. **Plan** with `superpowers:writing-plans`. The plan goes in `docs/superpowers/plans/`. The last task of every plan is "update living specs and run spec-gap-audit".
4. **Implement with TDD** (`superpowers:test-driven-development`, `superpowers:subagent-driven-development`). Tests cite requirement IDs as `[AREA-NNN]`.
5. **Verify.** Run `bun run spec:check`, the `spec-gap-audit` skill (or the `spec-auditor` agent), and `bun scripts/repo-guard.mjs`. CodeQL code scanning runs on every PR; it must report no open alert in the PR's diff. Run `legal-check` when game data, UI text, branding, network calls or dependencies change.

**Bugs.** Classify each bug before fixing it: *spec missing*, *spec wrong* or *code violates spec*. Fix the spec where needed, then add a regression test that cites the ID.

**Cross-repo changes.** A schema change starts as an sf2e-schema spec and gets a semver tag. Consumers pin schema versions, and each consumer repo treats a version bump as its own spec.

## Hard rules

- **Never commit source PDFs** or raw extraction output (`*.pdf`, `raw/`). The user's books live outside the repos, at `~/Downloads/Starfinder PDFs`. The pre-commit and reference-transaction hooks in `guard-git/githooks` refuse a commit or a branch update that would add them, guard-git's Claude Code hook (`guard-git/guard-git.mjs`) blocks commands that would add them or turn those hooks off, and CI, which checks the tree and every commit a push or pull request brings, is the gate.
- **Legal.**
  - Keep the Paizo Community Use Policy (CUP) notice verbatim, along with the ORC notice and attribution in `LEGAL.md`. In telescope, the app's footer and `/legal` page also carry them.
  - Game *mechanics* text may be reproduced verbatim under ORC, with attribution.
  - Reserved Material can't be copied. That covers proper nouns, lore, flavor, story, dialogue, art and trade dress.
  - Proper nouns may appear only as names and descriptive references.
  - Don't use Paizo art, logos or trade dress.
- **Free, with no tracking.** No analytics, telemetry, ads, accounts, gates, third-party fonts or CDNs. Don't add network origins beyond `'self'` and the configured data origin (`goodmustache.github.io` by default).
- **Companion, not a game engine.**
  - Telescope fully calculates the character's numbers. It applies every bonus and penalty from equipment, boons, feats, spell effects, conditions and so on, follows the stacking rules, and shows breakdowns.
  - It tracks state the player enters.
  - It doesn't adjudicate outcomes against the GM's numbers, and it doesn't run encounters or NPCs.
  - An optional dice roller is planned for later.
- **`guard-git/` is a subtree.** Never edit it or run `bun install` inside it; its changes go through the guard-git repository and a `git subtree pull`.
- **No force-pushes**, and only push when the user asks you to.

## Tooling
- Bun 1.4.5 (the package manager and runtime), `bash` (setup-claude, the guard tests and the workflow tests run it), `dash` (`/bin/dash`, which the Bun and gh test stubs run under), `jq` (the workflow tests need it), `git`, `gh` and `tar` (the release scripts), TypeScript 7 (native compiler, invoked as `tsc`), and Oxlint 1.96.0 with oxlint-tsgolint 7.0.2009 (type-aware lint; ESLint remains for Svelte files).
- Set `DO_NOT_TRACK=1` in your shell. `bunfig.toml` has `telemetry = false`, but the guards, the Claude Code hooks, the language-server wrapper, the schema install and the site build run Bun with an empty `--config` that skips it, and CI sets the variable at workflow level.
- Run `scripts/setup-claude.sh` once per clone. It sets `core.hooksPath` to `guard-git/githooks` (the pre-commit and reference-transaction hooks; the Claude Code hook blocks commits and branch moves until it is set) and installs the Claude Code plugins enabled in `.claude/settings.json` (Superpowers and the TypeScript LSP).
