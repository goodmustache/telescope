// SPDX-License-Identifier: Apache-2.0

/** The upstream a site is built against, as `upstream.mjs install` writes it. */
export interface SiteUpstream {
  repo: string;
  ref: string;
  commit: string;
}

/**
 * Builds one channel's site into `out`, which must be absent or an empty directory. `root` (the
 * working directory by default) holds `package.json` and `apps/web/build`, and `out` resolves
 * against it. `pagesBase` is checked with `basePath` as given; the site's base is it on semver and
 * it plus `/delta` on delta. On semver, `curl` first fetches `version.json` from
 * `dataBaseUrl(env.SF2E_DATA_URL, "semver")` and the build fails unless its `channel` is `"semver"` and
 * its `sf2e-schema` ref is on a line a build with the `upstreams` ref's schema reads;
 * curl gets `PATH`, `HOME` and its network variables (`curlEnv`) from `env`. Bun runs
 * `--no-env-file`, with an empty external `--config` in place of any `bunfig.toml` in the tree, and
 * gets `PATH`, `HOME`, `BASE_PATH` and `TELESCOPE_CHANNEL` (the channel), plus `BUN_INSTALL`,
 * `SF2E_DATA_URL`, `GITHUB_REPOSITORY` and `DO_NOT_TRACK` from `env`. Throws before running bun or
 * writing on invalid input, or on data from another channel or with an unsupported schema.
 */
export function buildSite(i: {
  channel: "delta" | "semver";
  commit: string;
  upstreams: Record<string, SiteUpstream>;
  pagesBase: string;
  out: string;
  root?: string;
  env: Record<string, string | undefined>;
}): void;
