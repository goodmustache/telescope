// SPDX-License-Identifier: Apache-2.0
export interface Upstream {
  repo: string;
  /** The tag for semver, `delta` for delta. */
  ref: string;
  commit: string;
}

/**
 * Resolves the schema request through `gh`. Semver: the tag's object (the tag object of an annotated tag, the
 * commit of a lightweight one) and its commit, annotated tags peeled; the version is the tag's. Delta: the `delta`
 * tag's commit, which is also `object`, whose current complete build must have a version file naming that commit
 * and channel `delta`; the version is that file's. Throws naming the repository when it can't resolve.
 */
export function resolveUpstream(i: {
  channel: "delta" | "semver";
  repo: string;
  tag?: string;
  env: Record<string, string | undefined>;
}): {
  upstream: Upstream;
  object: string;
  version: string;
};

/**
 * `package.json` text with an `overrides` entry that installs `spec` for the schema, other keys kept, written with
 * two-space indents and a final newline. Throws if `spec` isn't `github:<owner>/<name>#<ref>` or `text` already has
 * an own `overrides` key.
 */
export function packageJsonWithOverride(text: string, spec: string): string;

/** Parses `bun.lock`: JSON that allows trailing commas. Throws `bun.lock is not valid JSON: …` on a syntax error or a key repeated in one object. */
export function parseBunLock(text: string): unknown;

/** The `bun.lock` workspace keys of the packages that depend on the schema. */
export const LOCK_WORKSPACES: readonly [
  "packages/builder",
  "packages/character",
  "packages/ruleset",
];

/**
 * Checks that `bun.lock` lists the schema once in each of `packages/builder`, `packages/character` and `packages/ruleset` and nowhere else, and has one `packages` entry for it that
 * resolves it from `repo` (case-insensitively) at a short name that is a prefix of `object`. Throws at the first of
 * RELEASE-014's eight checks that fails.
 */
export function assertLocked(
  lockText: string,
  expected: { repo: string; object: string },
): void;

/**
 * The arguments of the schema install: `--no-env-file`, `configFile` as `--config=`, `install --linker isolated`, and
 * `--frozen-lockfile` unless `override`. `bun install` has no `--tsconfig-override`.
 */
export function bunInstallArgs(override: boolean, configFile: string): string[];

/**
 * Installs the requested schema in `root` with `bun` from `env.PATH`, given an empty config file outside the tree and
 * only `PATH`, `HOME`, and `BUN_INSTALL`, `DO_NOT_TRACK` and the network variables of `bunEnv` (when
 * set) from `env`. A semver request equal to the pin installs the frozen
 * lockfile; any other request adds an `overrides` entry to the root `package.json`, refused unless
 * `env.GITHUB_ACTIONS` is `true` and when `package.json` already has `overrides`. Then checks `bun.lock` and the
 * version installed under `packages/ruleset/node_modules`, writes `{ "sf2e-schema": Upstream }` to `out`. `gh` gets only `PATH`, `HOME`, `GH_TOKEN` and the network variables of `ghEnv` (when set) from `env`,
 * passed through `resolveUpstream`.
 */
export function install(i: {
  channel: "delta" | "semver";
  env: Record<string, string | undefined>;
  root: string;
  out: string;
}): { upstream: Upstream; version: string };
