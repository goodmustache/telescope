# Dependabot design

Card: [telescope#192](https://github.com/goodmustache/telescope/issues/192). Repos: telescope (T), sf2e-schema (S), sf2e-data (D). Requirements added: REPO-013 (T), SCHEMA-011 (S), DATA-028 (D), the last two following REPO-013.

## Goal

Dependabot proposes version updates for the Bun packages and the GitHub Actions of each repository, in PRs that CI can pass without hand edits wherever the repository allows it.

## Design

Each repository gets `.github/dependabot.yml` with two entries, `bun` and `github-actions`, both at `directory: /`, weekly, with a 7-day cooldown so a release has time to be pulled or fixed before it is proposed. `directory: /` reads the root manifest, its declared workspaces and `bun.lock`, and `/.github/workflows`; the `guard-git/` subtree has its own manifest, lockfile and workflow, and none is read.

Bun updates are grouped. A dependency joins the first group that matches it:

| Group                        | Patterns                    | Update types                | Why                                                                                                                                                                                                                                                    |
| ---------------------------- | --------------------------- | --------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `oxlint`                     | `oxlint`, `oxlint-tsgolint` | major, minor, patch         | The lint tests and CLAUDE.md name both versions, and the pair moves together.                                                                                                                                                                          |
| `typescript-eslint` (T only) | `@typescript-eslint/*`      | major, minor, patch         | The lint tests name its version.                                                                                                                                                                                                                       |
| `protobuf-es`                | `@bufbuild/*`               | minor, patch (S: major too) | protobuf-es expects its packages at one version. S generates the code, and a protoc-gen-es bump needs `bun run generate` committed (SCHEMA-004); in T and D a major comes with a schema bump, whose generated code is built for one protobuf-es major. |
| `bun-minor-and-patch`        | (all)                       | minor, patch                | Everything else. In D it excludes `pdfjs-dist`, whose version decides the corpus (EXTRACT-025).                                                                                                                                                        |

Actions updates group minor and patch. Any update in no group, including every other major, comes as its own PR. The actions are pinned to `@vN`, so their PRs are nearly always majors; the workflow tests name each action's major, so such a PR needs its tests edited.

Ignored: `@goodmustache/sf2e-schema` in T and D (a schema bump is its own change; in T its three pins move together, RELEASE-014), majors of `@bufbuild/*` in T and D, and in T `typescript` and `typescript7` (TypeScript 6 stays below 6.1 for typescript-eslint, and the 7 alias is set by hand).

Not covered: Dependabot doesn't read `buf.lock` (S) or the Bun version in `packageManager` and the workflows' `bun-version`, so these stay manual. Dependabot security updates don't support Bun; alerts and security updates are repository settings.

A commit added by hand to a Dependabot PR must be signed, and Dependabot stops rebasing that PR after it.

## Tests

Each repository's `dependabot.test.ts` parses the config and checks the ecosystems and directories, schedule and cooldown, the groups in order, the ignores, and that every ignored name and group pattern matches a dependency of the root or a workspace. T's REPO-004 test lists `.github/dependabot.yml` among the tracked YAML files, which are printable ASCII; S and D check its ASCII directly.
