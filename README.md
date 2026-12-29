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

**Prerequisites:** Bun 1.5.0+ (the version pinned in `package.json`). Set `DO_NOT_TRACK=1` in your shell: it turns off Bun's crash reports, and the repository's guards, Claude Code hook, language-server wrapper, schema install and site build run Bun with an empty `--config`, so they skip the `telemetry = false` in `bunfig.toml`.

```sh
bun install
bun run dev                          # start the app at http://localhost:5173
bun run lint                         # type-aware Oxlint, ESLint for Svelte and bun fmt --check (bun run format to fix: bun fmt, the fixers, bun fmt)
bun run typecheck                    # tsrs for the engines, svelte-check for the app
bun run test                         # unit and repo-level tests (vitest)
bun run test:packages                # the unit tests of every package
bun run test:repo                    # the repo-level tests in tests/
bun run wf <command>                 # guard-git's workflow commands (guard-git/README.md)
bun run board                        # work on the issues and fields of the project board
bun run probe <file|->               # run a TypeScript snippet inside packages/builder
bun run bench                        # time the builder, or compare it with --base <ref>
bun run spec:check                   # every implemented requirement has a test
bun run guard                        # no source PDFs or raw/ output tracked; legal notices present
bun run release:check                # version, tags and CHANGELOG.md agree
bun run checks                       # spec:check, release:check, lint and typecheck together
BASE_PATH=/telescope bun run build   # static build in apps/web/build under /telescope; leave BASE_PATH unset to serve at the root
(cd apps/web && bunx --bun playwright install chromium)   # once
bun run test:e2e                     # Playwright tests against the production build, under BASE_PATH (/telescope when unset)
```

The repository is a Bun workspace:

- `apps/web`: the SvelteKit single-page app (UI only).
- `packages/ruleset`, `packages/character`, `packages/builder`, `packages/society`: pure TypeScript engines with no UI or browser dependencies.

`bun install` installs the schema pinned in `packages/ruleset/package.json`. `packages/character/package.json` and `packages/builder/package.json` carry the same pin; bump all three together, since the lockfile check (RELEASE-014) rejects a lockfile that resolves two schemas. CI installs it through `bun scripts/upstream.mjs install --channel semver` and runs the checks, tests and end-to-end tests above. `main`'s ruleset requires CodeQL and six CI jobs: `check` (`bun run checks` and the guards), `test-packages`, `test-repo`, `e2e` (the end-to-end tests under `/telescope`), `e2e-delta` (under the delta base, `/telescope/delta`) and `e2e-root` (with an empty base path). A fork that protects its `main` should require all six jobs too. Pushes to `main` publish the channels with `.github/workflows/publish.yml`.

### Toolchain

tsrs (`tsrs` type-checks, `tsrs-lint` is Oxlint's type-aware backend) has its own JavaScript API (`./sync`, `./async`) but doesn't provide the `typescript` package, whose compiler API SvelteKit 3 (`typescript ^6` peer), svelte-check (`^5 || ^6`) and typescript-eslint (`<6.1`) all import, so:

- **Engine packages** depend on `tsrs`; their `typecheck` is `tsrs --noEmit -p tsconfig.json`.
- **Root** depends on `tsrs` and on `typescript@6` (resolved by `@typescript-eslint/parser` and `svelte-check`; `tests/architecture.test.ts` parses the engine files with it). `bun run typecheck` checks `tests/` with `tsrs --noEmit -p tsconfig.json`. No `package.json` outside `guard-git/` depends on `typescript@7` or `oxlint-tsgolint`.
- **apps/web** depends on `typescript@6`; it is type-checked by `svelte-check`, which uses TS 6.

Revisit when SvelteKit, svelte-check and typescript-eslint support a native TypeScript's API (typescript-eslint already has an optional `@typescript/native` peer for 7.1+).

## Channels

Two channels are published, each with a GitHub Release and a place on the Pages site. See [docs/versioning.md](docs/versioning.md) for when each builds and what a version means.

| Channel | URL                                                    | Release                           |
| ------- | ------------------------------------------------------ | --------------------------------- |
| semver  | <https://goodmustache.github.io/telescope/> (the root) | Tag and release `vX.Y.Z`          |
| delta   | <https://goodmustache.github.io/telescope/delta/>      | Prerelease and moving tag `delta` |

Each channel's site is a separate build for its own base path. Until a semver release has a site, the root redirects to `delta/`. Each site has a `version.json` (`channel`, `version`, `commit` and `upstreams`, which records the schema repository, ref and commit it was built with). A delta release carries `site-<sha>-<run>-<attempt>.tar.gz` and `version-<sha>-<run>-<attempt>.json` for each build; a semver release carries `site.tar.gz` and `version.json`, and each rebuild of it adds `site-<run>-<attempt>.tar.gz`, the latest of which Pages serves.

## Forking

A fork publishes both channels under its own name with no code change. Its footer links to the fork's own issues, and its base path follows its own Pages URL. Once:

1. Enable Actions and the schedule on the fork. GitHub disables schedules in new forks, and again after 60 days without activity.
2. Set Pages to "GitHub Actions" (Settings, Pages, Source) before the first run, because the build jobs run `actions/configure-pages`.
3. Leave immutable releases off, because publishing adds assets to the delta release, prunes old ones (sparing any uploaded in the last 50 minutes) and moves its tag. Rebuilding a semver release also adds an asset to a published release. Immutable releases don't allow any of this.
4. Update the contact in [LEGAL.md](LEGAL.md). This is legal text, and the one intended edit.
5. After the first publish, once telescope has a semver release, run `publish.yml` by hand with `channel` set to `semver`. A fork inherits a released `version`, and its pushes don't change it, so no push publishes its semver site. The run releases that version if the fork has no `vX.Y.Z` tag for it, and otherwise rebuilds the highest tag, creating that tag's release if the fork has none. Until then the fork's root redirects to `delta/`.

A fork builds with the schema pinned in `packages/ruleset/package.json` (semver) and the schema's `delta` (delta), and its Content Security Policy allows the default data origin. Builds run the repo guard, type check and tests against the configured schema, so an incompatible schema fails publishing. To change these, set repository variables (Settings, Secrets and variables, Actions, Variables). An empty variable counts as unset.

| Variable              | Meaning                                                                                                                                                                                                                                                                                                                                                                           | Default                                                   |
| --------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------- |
| `SF2E_SCHEMA_REPO`    | The schema repository, `owner/name`                                                                                                                                                                                                                                                                                                                                               | The repository in the `packages/ruleset/package.json` pin |
| `SF2E_SCHEMA_VERSION` | A schema tag, `vX.Y.Z`, with the pin's major and minor; semver builds only, delta ignores it                                                                                                                                                                                                                                                                                      | The tag in the `packages/ruleset/package.json` pin        |
| `SF2E_DATA_URL`       | The game data URL: `https://` with a lowercase DNS host name (not an IP address) and no credentials, port, query, fragment or `*`, written in canonical form (as the URL parser prints it, with or without the trailing `/`). Only its origin is used, as the one data origin the Content Security Policy allows. Write an internationalized host in its punycode form (`xn--…`). | `https://goodmustache.github.io/sf2e-data`                |

Only the schema install steps and the delta plan read the schema variables (the plan reads only `SF2E_SCHEMA_REPO`), and only the publish build steps read `SF2E_DATA_URL`. A fork's own variables never apply to the pull requests it opens here: CI runs those with this repository's settings. A schema repository set in `SF2E_SCHEMA_REPO` must publish its own delta channel (Actions enabled there); semver builds need only its tags, but all of the original's `vX.Y.Z` tags, because the release checks work out the supported schema versions from them. After changing a variable, run `publish.yml` by hand with `channel` set to `delta`, then, once telescope has a semver release, with `channel` set to `semver`: the schedule compares the delta commit of the configured schema repository with the recorded one, so it misses a changed `SF2E_SCHEMA_VERSION`, a changed `SF2E_DATA_URL` and a changed repository whose delta commit is the same.

A fork's semver build checks that its data was built with one of the two schema versions this telescope supports, but not that the fork released on every schema version in between ([docs/versioning.md](docs/versioning.md#schema-and-data-versions)). A fork of both telescope and sf2e-data that falls behind can find each waiting for the other. To recover:

1. Clear `SF2E_DATA_URL` and release telescope against this project's data.
2. Release the sf2e-data fork.
3. Restore `SF2E_DATA_URL` and run telescope's `publish.yml` with `channel` set to `delta`, then with `channel` set to `semver`, which rebuilds the release.

Changing the Pages URL (a custom domain or a repository rename) leaves both published sites built with the old base. After changing it, run `publish.yml` by hand with `channel` set to `delta`, then, once telescope has a semver release, with `channel` set to `semver`. See [docs/versioning.md](docs/versioning.md).

## Contributing with Claude Code

1. Run `scripts/setup-claude.sh` once per clone. It sets `core.hooksPath` to `guard-git/githooks`, whose hooks refuse a commit or a branch update that would add a PDF or `raw/` output, and installs the Claude Code plugins this repo enables (Superpowers and the TypeScript LSP). The hooks are the [guard-git](https://github.com/goodmustache/guard-git) subtree in `guard-git/`; its [README](guard-git/README.md) describes how the maintainer updates it, and `bun scripts/guard-git-drift.mjs` checks that it is a tagged release.
2. Work **specs first**: brainstorm the change, update the living spec in `docs/specs/` before writing code, then write tests that cite the requirement IDs (`[AREA-NNN]`) and implement with TDD. Finish with `bun run spec:check` and the `spec-gap-audit` skill.
3. Bug fixes are classified first (spec missing, spec wrong, or code violates spec) and get a regression test that cites the requirement ID.
4. Where the books are silent, ambiguous or in conflict, or the project deviates from them on purpose, add or update an entry in the [rulings log](docs/rulings.md) with the spec change, before code. It is the single record of rulings against the official rules for telescope, sf2e-schema and sf2e-data.

See [docs/workflow.md](docs/workflow.md) for how work goes from a roadmap card to a merged pull request, [docs/specs/README.md](docs/specs/README.md) for the spec conventions, the [roadmap Project](https://github.com/orgs/goodmustache/projects/1) for what is planned, and [CLAUDE.md](CLAUDE.md) for the rules Claude Code follows in this repo.
