// SPDX-License-Identifier: Apache-2.0

/**
 * Throws unless `building` is the line the next telescope release must be built with: the first of `released`
 * after `last`, else `last`; without `last`, the newest of `released`. Each line is a `MAJOR.MINOR`, in any order.
 */
export function checkOrder(i: {
  /** The schema lines that have a release. */
  released: string[];
  /** The line of the schema this version is built with. */
  building: string;
  /** The line of the last telescope release, undefined when there is none. */
  last: string | undefined;
}): void;

/**
 * The highest published, non-prerelease `vX.Y.Z` release that has a site, other than `version`'s. It agrees
 * with `chooseSites` in `pages.mjs` on which releases have a site.
 */
export function lastRelease<
  R extends {
    tag_name: string;
    draft: unknown;
    prerelease: unknown;
    assets: { name: string; state?: string | null }[];
  },
>(releases: R[], version: string): R | undefined;
