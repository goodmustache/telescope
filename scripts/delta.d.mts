// SPDX-License-Identifier: Apache-2.0
export interface VersionInfo {
  channel: "delta" | "semver";
  version: string;
  commit: string;
  upstreams: Record<string, { repo: string; ref: string; commit: string }>;
}

export interface Build {
  run: number;
  attempt: number;
  /** `<run>-<attempt>`, exact even when the run exceeds what a number holds. */
  id: string;
  site: string;
  version: string;
  /** The bundle's archive, present only when a bundle is named. */
  bundle?: string;
}

/**
 * Reads a build asset name: `site-<sha>-<run>-<attempt>.tar.gz`, `version-<sha>-<run>-<attempt>.json`, with a
 * bundle `<bundle>-<sha>-<run>-<attempt>.tar.gz`, and a semver rebuild's `site-<run>-<attempt>.tar.gz` (no sha).
 * Run and attempt are decimal integers without leading zeros. Anything else is undefined. Without `bundle`, no
 * bundle's archive parses.
 */
export function parseAssetName(
  name: string,
  bundle?: string,
):
  | {
      kind: "site" | "version" | "bundle";
      sha: string | undefined;
      run: number;
      attempt: number;
    }
  | undefined;
/** Orders two build asset names by run, then attempt (negative when `a` is older). Both must parse. */
export function compareAssetNames(
  a: string,
  b: string,
  bundle?: string,
): number;
/** Names of the assets that are uploaded; an asset with a null or no `state` counts as uploaded. */
export function uploadedNames(
  assets: { name: string; state?: string | null }[],
): string[];
/**
 * The commit's current build: its complete build with the highest run, then attempt. Undefined when it has none.
 * A build is complete with its site and version, and the bundle's archive when a bundle is named.
 */
export function latestBuild(
  assetNames: string[],
  commit: string,
  bundle?: string,
): Build | undefined;
/** The parsed `version.json`, or undefined when it is missing or malformed. */
export function parseVersionInfo(
  text: string | undefined,
): VersionInfo | undefined;
/** Whether delta must be rebuilt. `upstreams` maps each upstream name to its current commit. Throws on an unknown event. */
export function needsDelta(i: {
  event: string;
  head: string;
  deltaCommit?: string | undefined;
  info?: VersionInfo | undefined;
  upstreams: Record<string, string>;
}): boolean;
/**
 * Runs `gh api` with only `PATH`, `HOME`, `GH_REPO`, `GH_TOKEN` and the network variables of `ghEnv` from
 * `env`, when set (GH_TOKEN comes from `env`, with no default). Returns stdout, or undefined on HTTP 404. Throws on any other failure.
 */
export function api(args: string[], env: NodeJS.ProcessEnv): string | undefined;
/**
 * The object `tag` (`delta` or `vX.Y.Z`) points at in `repo` (the tag object of an annotated tag, the commit of a
 * lightweight one) and the commit it names, peeling at most 5 nested annotated tags; undefined when the tag is
 * absent. An answer without a commit or tag object, a missing tag object or a deeper nest throws, as it does in the
 * workflow. `gh` runs with `env`.
 */
export function tagObject(
  repo: string,
  tag: string,
  env: NodeJS.ProcessEnv,
): { object: string; commit: string } | undefined;
/** The commit `tag` names in `repo`, read as `tagObject` reads it, or undefined when the tag is absent. `gh` runs with `env`. */
export function tagCommit(
  repo: string,
  tag: string,
  env: NodeJS.ProcessEnv,
): string | undefined;
/** Commit the `delta` tag points at, peeling annotated tags, or undefined when the tag is absent. */
export function deltaCommit(
  repo: string,
  env: NodeJS.ProcessEnv,
): string | undefined;
/**
 * Text of the version file of `commit`'s current build on the `delta` release, or undefined when the
 * release, a complete build or the file is absent. `bundle` names the asset set, as in `latestBuild`.
 * `gh` runs with `env`.
 */
export function buildVersionText(
  repo: string,
  commit: string,
  bundle: string | undefined,
  env: NodeJS.ProcessEnv,
): string | undefined;
/**
 * What a scheduled run needs from GitHub: this repository's `delta` tag's commit and, when it is the head, the
 * version info of its telescope build. `gh` runs with `env`.
 */
export function scheduleFacts(
  repo: string,
  head: string,
  env: NodeJS.ProcessEnv,
): { deltaCommit: string | undefined; info: VersionInfo | undefined };
/**
 * Plans a scheduled run: the schema's `delta` commit first, then this repository's build. The repository is
 * `env.GH_REPO`, and `gh` runs with `env`; the schema request reads `SF2E_SCHEMA_REPO` from `request`.
 */
export function planSchedule(
  head: string,
  env: NodeJS.ProcessEnv,
  request: { SF2E_SCHEMA_REPO?: string | undefined },
): boolean;
