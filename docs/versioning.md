# Versioning

Telescope uses [Semantic Versioning](https://semver.org/). A release is a git tag `vX.Y.Z` on `main`, with a GitHub Release that carries the release's site (`site.tar.gz`) and its `version.json`. `version` in the root `package.json` stays `0.0.0` until the first release.

## Cutting a release

Merge a PR to `main` that sets both of these; nothing else is manual for a normal release:

- `version` in the root `package.json`.
- The `## X.Y.Z` section of `CHANGELOG.md`, which becomes the start of the release notes.

CI's `bun run release:check` enforces both (RELEASE-001). On the push, `.github/workflows/publish.yml` builds the new version with the schema pinned in `packages/ruleset/package.json`, tags the pushed commit (lightweight, unsigned; the commit is typically one that GitHub signed), creates the release and updates the Pages root (RELEASE-002, RELEASE-003, RELEASE-005).

GitHub may refuse to tag a commit whose workflow files differ from `main`'s, so don't merge a workflow edit while a release is pending. If the tag is refused, push it by hand and re-run the workflow (untested).

A force-push to `main` can leave the push's `before` commit outside the pushed commit's history, though a tag such as `delta` may still hold it. Then the push's semver planning fails, because `before` isn't an ancestor of the pushed commit. Start a manual semver run of `publish.yml` to release instead. Delta is unaffected.

A failed release isn't retried, and a later push that keeps the version prints a warning. Before the next bump, re-run the failed run, or wait until no run is publishing the version and start a manual semver run, which releases the current commit of `main`. If a later version is merged first, the failed version is skipped and its changelog section is in no release's notes (notes start with the released version's own section only). Publishing a new release also fails if its commit has left `main`. Going back to an already released version releases nothing, and the plan warns.

## Channels

| Channel | Published when                                                                                                                                              | Release                           | Pages                                                                    |
| ------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------- | ------------------------------------------------------------------------ |
| delta   | Every push to `main`, a manual run, and every 6 hours only if something changed or the published build is missing or incomplete                             | Prerelease and moving tag `delta` | `<pages base>/delta/`: <https://goodmustache.github.io/telescope/delta/> |
| semver  | A push that changes `version` (a version below the highest merged release tag fails unless it is already released, which releases nothing), or a manual run | Tag and release `vX.Y.Z`          | The root, `<pages base>/`: <https://goodmustache.github.io/telescope/>   |

Each channel's site is built for its own base path: the Pages base for semver, the Pages base plus `/delta` for delta. The Pages base comes from `actions/configure-pages` (`/telescope` for goodmustache's site).

- Delta is built with the schema's `delta`; a change to it makes the next scheduled run rebuild delta. Semver is built with the schema pinned in `packages/ruleset/package.json`. `packages/character/package.json` carries the same pin, and RELEASE-014 rejects a lockfile where the two differ.
- A semver build first fetches the data site's `version.json` and fails unless the data is on its semver channel and was built with a supported schema line, so a semver site never loads delta data (RELEASE-008) or data it can't read (RELEASE-018). Telescope's first semver release therefore follows sf2e-data's first semver release.
- Every scheduled run also redeploys Pages, so a failed deploy is retried. Within a run, a failed deploy is retried once after a short wait, so a green run whose `Retry the deploy` step ran is normal; look into it only if the retry fails too. Publishing from a fork and overlapping publish runs haven't been exercised yet, so check the first of each.
- Until a first semver release with a site exists, the root redirects to `delta/`.
- Because `delta` moves, `git fetch --tags` refuses to update an existing local `delta` unless you pass `--force`.

To run a channel by hand, start `publish.yml` with `channel` set to `delta` or `semver`. A manual semver run publishes the version on `main` if it has no tag, and otherwise rebuilds the highest tag, which must contain `scripts/release.mjs`. A rebuild adds a newer site to that tag's release and leaves the uploaded files in place. If the tag has no release yet, `## X.Y.Z` must exist in `CHANGELOG.md` on `main`.

A fork inherits a released `version`, and its pushes don't change it, so no push publishes its semver site. Once telescope has a semver release, start a manual semver run on the fork: it releases the version if the fork has no `vX.Y.Z` tag for it, and otherwise rebuilds the highest tag, creating that tag's release if the fork has none. Until then the fork's root redirects to `delta/`.

## Schema and data versions

A schema **line** is a `MAJOR.MINOR` of sf2e-schema, with all its patches.

**Semver.** A telescope release supports exactly two lines: the one it pins, which is the newest released unless telescope is catching up, and the one released immediately before it. It supports the sf2e-data semver releases built with those lines, and no others. The catalog rejects bundles from other lines (RULESET-001), and the semver build fails when the data site's schema is on another line (RELEASE-018). There is no deprecation period.

**Delta.** Delta always uses the latest delta of all three repositories, with no compatibility promise.

**Upgrade order.** Each new line is released in this order:

1. sf2e-schema releases it.
2. Telescope releases support for it. Its semver build checks that no line is skipped (RELEASE-019), so telescope releases on each line before its pin moves to the next. Only while it catches up is its pin not the newest line.
3. Once telescope's site is deployed, sf2e-data releases data built with it. Its semver build checks that telescope's live release supports the line ([D RELEASE-017](https://github.com/goodmustache/sf2e-data/blob/main/docs/specs/release.md)). sf2e-data also releases on each line before its pin moves to the next, or the two repositories could wait for each other. Nothing checks this.

The order applies from telescope's first semver release. sf2e-data's first comes before it, because a semver site needs semver data, and until then sf2e-data may release on any line.

To move the pin to a new line:

1. Once telescope has a semver release, check that its last one is on the current line, and that sf2e-data's is too. If not, release first.
2. Change the pin in the `package.json` of `packages/ruleset`, `packages/builder` and `packages/character`, and set `PREVIOUS_LINE` in `packages/ruleset/src/schema-lines.ts` to the line you are leaving. A test fails until they agree.
3. In the same change, delete the code, fixtures and tests that only the oldest line needed.
4. Release soon. Telescope's delta fails to build from when sf2e-schema's `main` declares a new line until the pin reaches that line, and the last published delta stays up.

A new schema patch needs only the new pin.

## Choosing the schema and the data origin

`SF2E_SCHEMA_REPO`, `SF2E_SCHEMA_VERSION` and `SF2E_DATA_URL` are repository variables; an empty one is unset. `SF2E_SCHEMA_REPO` defaults to the repository in the `packages/ruleset/package.json` pin, and `SF2E_SCHEMA_VERSION` (semver only) to its tag. Only the schema install steps and the delta plan read the schema variables, and a fork's own variables never apply to the pull requests it opens here. `SF2E_SCHEMA_VERSION` must be on the pin's line, or the tests fail (RULESET-001). While a variable asks for a schema other than the pin's, CI installs with `--no-frozen-lockfile`, so that run doesn't prove the committed lockfile is consistent.

`SF2E_DATA_URL` (default `https://goodmustache.github.io/sf2e-data`) sets the game data origin, the only origin besides the app's own that the Content Security Policy's `connect-src` allows. A path is allowed: the Content Security Policy uses only the origin, and the app loads data from the URL with its path, plus `/delta` on the delta channel and in local builds (RELEASE-011). Only the publish build steps read it; CI builds and tests with the default. The issues link in the footer follows the repository the workflow runs in (`GITHUB_REPOSITORY`), with no variable.

The schedule compares the delta commit of the configured schema repository with the recorded one, so it misses a changed `SF2E_SCHEMA_VERSION`, a changed `SF2E_DATA_URL` and a changed repository whose delta commit is the same. After changing a variable, run `publish.yml` by hand with `channel` set to `delta`, then, once telescope has a semver release, with `channel` set to `semver`. A manual semver run of a version that already has a tag rebuilds the highest tag; the rebuild adds a newer site to that release, and the release's `version.json` asset keeps the schema it was built with.

Changing the Pages URL (a custom domain or a repository rename) leaves both published sites built with the old base. After changing it, run `publish.yml` by hand with `channel` set to `delta`, then, once telescope has a semver release, with `channel` set to `semver`.

## Release scripts

`.github/workflows/publish.yml` runs these; run them by hand only to debug a release.

- `bun scripts/release.mjs plan ...`: which version to release.
- `bun scripts/delta.mjs plan ...`: whether delta rebuilds.
- `bun scripts/upstream.mjs install --channel <delta|semver> --out <file>`: installs the schema. A delta install, or a semver one other than the pin, needs `GITHUB_ACTIONS=true`.
- `bun scripts/schema-order.mjs check --upstreams <file> --rebuild <true|false>`: whether a semver release is on the right schema line (RELEASE-019); needs `GH_TOKEN`.
- `bun scripts/build-site.mjs ...`: a channel's site (RELEASE-008).
- `bun scripts/pages.mjs --out <dir>`: assembles Pages from release assets; needs `GH_REPO` and `GH_TOKEN`.

The site scripts need an absent or empty output directory.

## What each part of the version means

| Bump      | When                                             | Examples                                                                     |
| --------- | ------------------------------------------------ | ---------------------------------------------------------------------------- |
| **MAJOR** | A change that breaks saved state or shared links | A character file that the new version can't read, a route that moves         |
| **MINOR** | Features, or a schema pin change                 | A new screen or calculation, `@goodmustache/sf2e-schema` moving to a new tag |
| **PATCH** | Fixes                                            | Correcting a calculation or a layout bug                                     |

While the version is `0.x`, a MINOR release may break compatibility. From `1.0.0` the rules above are strict.
