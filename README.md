# Telescope

Telescope is a free, open-source companion app for **Starfinder Second Edition** players. It helps you:

- **Build** characters from the rule sources you choose.
- **Play**: see every check, attack, DC and save with all your bonuses applied and a breakdown of each, and track HP, conditions and resources at the table.
- **Track Starfinder Society play**: log chronicles and apply boons to your character.
- **Upgrade** characters as new books and errata are released, at your own pace.

Telescope runs entirely in your browser as a static site. You don't need an account. Characters are saved as human-readable YAML files on your machine. Telescope has **no tracking, analytics or telemetry**.

Related repositories:

- [sf2e-schema](https://github.com/goodmustache/sf2e-schema): the data model (Protobuf + JSON Schema), which other tools can reuse.
- [sf2e-data](https://github.com/goodmustache/sf2e-data): versioned game data, licensed under the ORC License.

## Legal

Telescope is an unofficial fan project and is not affiliated with Paizo. See [LEGAL.md](LEGAL.md) for the Paizo Community Use Policy notice, the ORC License notice and attribution. Code is licensed under Apache-2.0 (see [LICENSE](LICENSE)).

## Development

**Prerequisites:** Node.js 26+ and pnpm 12 (`corepack enable` picks up the version pinned in `package.json`).

```sh
pnpm install
pnpm dev                          # start the app at http://localhost:5173
pnpm lint                         # ESLint + Prettier (pnpm format to fix)
pnpm typecheck                    # TypeScript 7 for the engines, svelte-check for the app
pnpm test                         # unit and repo-level tests (vitest)
pnpm spec:check                   # every implemented requirement has a test
pnpm guard                        # no source PDFs or raw/ output tracked; legal notices present
BASE_PATH=/telescope pnpm build   # static build in apps/web/build, as deployed to GitHub Pages
pnpm --filter @telescope/web exec playwright install chromium   # once
pnpm test:e2e                     # Playwright tests against the production build
```

The repository is a pnpm workspace:

- `apps/web`: the SvelteKit single-page app (UI only).
- `packages/ruleset`, `packages/character`, `packages/society`: pure TypeScript engines with no UI or browser dependencies.

Pushes to `main` run CI and deploy the app to GitHub Pages.

## Contributing with Claude Code

1. Run `scripts/setup-claude.sh` once per clone. It sets `core.hooksPath` to `.githooks`, whose hooks refuse a commit or a branch update that would add a PDF or `raw/` output, and installs the Claude Code plugins this repo enables (Superpowers and the TypeScript LSP).
2. Work **specs first**: brainstorm the change, update the living spec in `docs/specs/` before writing code, then write tests that cite the requirement IDs (`[AREA-NNN]`) and implement with TDD. Finish with `pnpm spec:check` and the `spec-gap-audit` skill.
3. Bug fixes are classified first (spec missing, spec wrong, or code violates spec) and get a regression test that cites the requirement ID.

See [docs/specs/README.md](docs/specs/README.md) for the spec conventions, the [roadmap Project](https://github.com/orgs/goodmustache/projects/1) for what is planned, and [CLAUDE.md](CLAUDE.md) for the rules Claude Code follows in this repo.
