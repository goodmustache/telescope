// SPDX-License-Identifier: Apache-2.0
export interface Upstream {
  repo: string;
  /** The tag for semver, `delta` for delta. */
  ref: string;
  commit: string;
}

/**
 * Resolves the schema request through `gh`. Semver: the tag's commit, annotated tags peeled; the
 * version is the tag's. Delta: the `delta` tag's commit, whose current complete build must have a
 * version file naming that commit and channel `delta`; the version is that file's. Throws naming the
 * repository when it can't resolve.
 */
export function resolveUpstream(i: { channel: "delta" | "semver"; repo: string; tag?: string; env: Record<string, string | undefined> }): { upstream: Upstream; version: string };

/**
 * `pnpm-workspace.yaml` with an `overrides:` entry that installs `spec` for the schema, appended to
 * `text` (undefined when there is no file). Throws if `text` already has a top-level `overrides:`.
 */
export function workspaceWithOverride(text: string | undefined, spec: string): string;

/**
 * Checks that the lockfile resolves the schema once, to `repo` (case-insensitively) at `commit`: the
 * project document's one importer, which must be `packages/ruleset`, its one `packages` entry and its one
 * `snapshots` entry. Throws otherwise; a parse error names the line in the file.
 */
export function assertLocked(lockText: string, i: { repo: string; commit: string }): void;

/**
 * Installs the requested schema in `root` with `pnpm`, which gets only `PATH`, `HOME` and `PNPM_HOME` from
 * `env`. A semver request equal to the pin installs the frozen lockfile; any other request is an override,
 * refused unless `env.GITHUB_ACTIONS` is `true`. Then checks the lockfile and the version installed under
 * `packages/ruleset/node_modules`, writes `{ "sf2e-schema": Upstream }` to `out` and appends
 * `EXPECTED_SCHEMA_VERSION` to `env.GITHUB_ENV` when set. `gh` gets only `PATH`, `HOME` and `GH_TOKEN` from
 * `env`, passed through `resolveUpstream`.
 */
export function install(i: {
  channel: "delta" | "semver";
  env: Record<string, string | undefined>;
  root: string;
  out: string;
}): { upstream: Upstream; version: string };
