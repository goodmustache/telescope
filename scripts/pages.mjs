#!/usr/bin/env bun
// SPDX-License-Identifier: Apache-2.0
// Assembles the Pages site from release assets (docs/specs/release.md), run in the deploy job.
//
//   pages.mjs --out <dir>
//
// Reads GH_REPO and GH_TOKEN. The root is the site of the highest published, non-prerelease
// `vX.Y.Z` release that has a site, else a page that redirects to `delta/`; `/delta/` is the site
// of the current build of the `delta` tag's commit. A release's site is its
// `site-<run>-<attempt>.tar.gz` with the highest run, then attempt, else `site.tar.gz`. The output
// directory must be absent or empty; nothing is deleted.
import { spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

// cli.mjs's helpers and the sibling scripts' functions, loaded in the try at the end; until then, errors are quoted by a copy of its escapeForLog.
let errorForLog = (e) =>
  JSON.stringify(String(e?.message ?? e))
    .split("#")
    .join("\\u0023")
    .split("\u2028")
    .join("\\u2028")
    .split("\u2029")
    .join("\\u2029")
    .split("\u007f")
    .join("\\u007f");
let checkRepository, escapeForLog, parseJson, parseOptions;
let api,
  compareAssetNames,
  deltaCommit,
  latestBuild,
  parseAssetName,
  uploadedNames;
let compareVersions, tagVersion;
let ghEnv, processNetworkEnv;

const SEMVER_SITE = "site.tar.gz";

/** The root page when there is no semver site: a redirect to `delta/`, with no script and nothing from a release in it. */
const REDIRECT = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'">
<meta http-equiv="refresh" content="0; url=delta/">
<title>Telescope</title>
</head>
<body><p><a href="delta/">Telescope (delta)</a></p></body>
</html>
`;

/** A semver release's site asset: its highest rebuilt `site-<run>-<attempt>.tar.gz` (parsed by delta.mjs), else `site.tar.gz`. */
function semverSite(release) {
  const names = uploadedNames(release.assets);
  const rebuilt = names
    .filter((name) => {
      const p = parseAssetName(name);
      return p?.kind === "site" && p.sha === undefined;
    })
    .sort((a, b) => compareAssetNames(b, a))[0];
  return rebuilt ?? names.find((n) => n === SEMVER_SITE);
}

/** A release that is neither a draft nor a prerelease. Only `true` counts, as in the workflow's jq, so a `"false"` string is neither. */
const published = (r) => r.draft !== true && r.prerelease !== true;

/**
 * Picks the site archives for the Pages root and `/delta/`. Throws if neither exists, and, as the workflow's jq
 * does, when a published release's `tag_name` or an uploaded asset's name isn't a string.
 */
export function chooseSites({ releases, deltaCommit: commit }) {
  for (const r of releases) {
    if (published(r) && typeof r.tag_name !== "string") {
      throw new Error(
        `a release's tag_name must be a string, got ${escapeForLog(String(r.tag_name))}`,
      );
    }
  }
  const semver = releases
    .filter((r) => published(r) && tagVersion(r.tag_name) && semverSite(r))
    .sort((a, b) =>
      compareVersions(tagVersion(b.tag_name), tagVersion(a.tag_name)),
    )[0];
  const deltaRelease =
    commit === undefined
      ? undefined
      : releases.find((r) => r.tag_name === "delta" && r.draft !== true);
  const deltaSite =
    deltaRelease &&
    latestBuild(uploadedNames(deltaRelease.assets), commit)?.site;
  const delta = deltaSite ? { tag: "delta", asset: deltaSite } : undefined;
  const root = semver
    ? { tag: semver.tag_name, asset: semverSite(semver) }
    : delta;
  if (!root)
    throw new Error(
      "no site to publish: no semver release with a site and no delta site",
    );
  return delta ? { root, delta } : { root };
}

/** Runs `gh` with only `PATH`, `HOME`, `GH_REPO`, `GH_TOKEN` and the network variables of `ghEnv` from `env` (RELEASE-017). */
function gh(args, env) {
  const r = spawnSync("gh", args, {
    env: {
      PATH: env.PATH,
      HOME: env.HOME,
      GH_REPO: env.GH_REPO,
      GH_TOKEN: env.GH_TOKEN,
      ...ghEnv(env),
    },
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  if (r.error) throw new Error(`gh failed: ${escapeForLog(r.error.message)}`);
  if (r.status !== 0)
    throw new Error(
      `gh ${escapeForLog(args.slice(0, 2).join(" "))} failed (exit ${r.status}): ${escapeForLog(r.stderr.trim())}`,
    );
  return r.stdout;
}

/** Runs `tar` with only `PATH` and `HOME` from `env` (RELEASE-017). */
function tar(args, env) {
  const r = spawnSync("tar", args, {
    env: { PATH: env.PATH, HOME: env.HOME },
    encoding: "utf8",
    maxBuffer: 64 * 1024 * 1024,
  });
  if (r.error) throw new Error(`tar failed: ${escapeForLog(r.error.message)}`);
  if (r.status !== 0)
    throw new Error(
      `tar ${escapeForLog(args.slice(0, 2).join(" "))} failed (exit ${r.status}): ${escapeForLog(r.stderr.trim())}`,
    );
  return r.stdout;
}

function listReleases(repo, env) {
  const out = api(
    [`repos/${repo}/releases?per_page=100`, "--paginate", "--slurp"],
    env,
  );
  if (out === undefined)
    throw new Error(`repository ${escapeForLog(repo)} not found`);
  return parseJson(out, "the releases listing").flat();
}

function download(site, dir, env) {
  gh(
    [
      "release",
      "download",
      site.tag,
      "--pattern",
      site.asset,
      "--dir",
      dir,
      "--clobber",
    ],
    env,
  );
  return join(dir, site.asset);
}

/** The top-level entry GNU tar extracts `member` into: it strips leading slashes and everything through the last `..`. */
function topLevel(member) {
  const parts = member.split("/");
  return parts
    .slice(parts.lastIndexOf("..") + 1)
    .find((p) => p !== "" && p !== ".");
}

function hasTopLevelDelta(archive, env) {
  return tar(["-tzf", archive], env)
    .split("\n")
    .some((l) => topLevel(l) === "delta");
}

function unpack(archive, dir, env) {
  mkdirSync(dir, { recursive: true });
  tar(["-xzf", archive, "-C", dir], env);
}

/**
 * Downloads the chosen sites and unpacks them into `out` and `out/delta`. Without a semver site, delta goes into
 * `out/delta` only and the root is the redirect. Returns the choice. `gh` and `tar` run with names from `env`.
 */
function assemble({ repo, out, env }) {
  const outDir = resolve(out);
  if (
    existsSync(outDir) &&
    (!statSync(outDir).isDirectory() || readdirSync(outDir).length > 0)
  ) {
    throw new Error(
      `out ${escapeForLog(outDir)} must be absent or an empty directory`,
    );
  }
  // The tag before the releases: assets are added before the tag moves, and pruning keeps the build before.
  const commit = deltaCommit(repo, env);
  const chosen = chooseSites({
    releases: listReleases(repo, env),
    deltaCommit: commit,
  });
  const tmp = mkdtempSync(join(tmpdir(), "pages-"));
  try {
    if (chosen.root.tag === "delta") {
      // No semver site: there is no root archive, so nothing can collide with delta/.
      unpack(download(chosen.delta, tmp, env), join(outDir, "delta"), env);
      writeFileSync(join(outDir, "index.html"), REDIRECT);
    } else {
      const rootArchive = download(chosen.root, tmp, env);
      const deltaArchive = chosen.delta && download(chosen.delta, tmp, env);
      if (deltaArchive && hasTopLevelDelta(rootArchive, env)) {
        throw new Error(
          `${escapeForLog(chosen.root.asset)} has a top-level "delta" entry, which would collide with the delta site`,
        );
      }
      unpack(rootArchive, outDir, env);
      if (deltaArchive) unpack(deltaArchive, join(outDir, "delta"), env);
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
  return chosen;
}

function main(args) {
  const out = parseOptions(args, { required: ["--out"] })["--out"];
  const env = {
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    GH_REPO: process.env.GH_REPO,
    GH_TOKEN: process.env.GH_TOKEN,
    ...processNetworkEnv(),
  };
  const repo = env.GH_REPO;
  if (!repo) throw new Error("GH_REPO is not set");
  checkRepository(repo);
  const { root, delta } = assemble({ repo, out, env });
  // Without a semver site the root is the redirect, not the delta archive.
  const rootLine =
    root.tag === "delta" ? "redirect to delta/" : `${root.tag}/${root.asset}`;
  process.stdout.write(
    `root=${rootLine}\n${delta ? `delta=${delta.tag}/${delta.asset}\n` : ""}`,
  );
}

try {
  ({ checkRepository, errorForLog, escapeForLog, parseJson, parseOptions } =
    await import("./cli.mjs"));
  ({
    api,
    compareAssetNames,
    deltaCommit,
    latestBuild,
    parseAssetName,
    uploadedNames,
  } = await import("./delta.mjs"));
  ({ compareVersions, tagVersion } = await import("./release.mjs"));
  ({ ghEnv, processNetworkEnv } = await import("./network-env.mjs"));
  if (import.meta.main) main(process.argv.slice(2));
} catch (e) {
  if (!import.meta.main) throw e;
  console.error(`pages: ${errorForLog(e)}`);
  process.exit(1);
}
