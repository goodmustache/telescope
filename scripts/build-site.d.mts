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
 * it plus `/delta` on delta. Bun runs `--no-env-file`, with an empty external `--config` in place of
 * any `bunfig.toml` in the tree, and gets `PATH`, `HOME` and `BASE_PATH`, plus `BUN_INSTALL`,
 * `SF2E_DATA_URL` and `GITHUB_REPOSITORY` from `env`. Throws before running bun or writing on
 * invalid input.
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
