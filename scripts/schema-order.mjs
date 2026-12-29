#!/usr/bin/env bun
// SPDX-License-Identifier: Apache-2.0
// Checks the order of semver releases across schema lines (docs/specs/release.md), run in the build-semver job.
//
//   schema-order.mjs check --upstreams <file> --rebuild <true|false>
//
// Reads GH_TOKEN and GITHUB_REPOSITORY. A line is a schema's MAJOR.MINOR. A telescope release reads data of the
// line it is built with and of the one before, so one that skips a line could drop the line sf2e-data is on.
// A rebuild and a fork pass unchecked.
import { readFileSync } from "node:fs";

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
let api, parseAssetName, parseVersionInfo, uploadedNames;
let processNetworkEnv;
let compareVersions, parseVersion, tagVersion;
let readPin, validRepo;

const SCHEMA = "sf2e-schema";
const DEFAULT_REPOSITORY = "goodmustache/telescope";
const USAGE =
  "usage: schema-order.mjs check --upstreams <file> --rebuild <true|false>";

/** The `MAJOR.MINOR` of a `vX.Y.Z` tag, or undefined for any other name. */
const tagLine = (tag) => tagVersion(tag)?.split(".").slice(0, 2).join(".");
const compareLines = (a, b) => compareVersions(`${a}.0`, `${b}.0`);
const isObject = (v) =>
  v !== null && typeof v === "object" && !Array.isArray(v);
const ownerOf = (repo) => repo.split("/")[0].toLowerCase();

/** Throws unless `building` is the line the next telescope release must be built with. */
export function checkOrder({ released, building, last }) {
  const lines = [...released].sort(compareLines);
  const next =
    last === undefined
      ? lines.at(-1)
      : (lines.find((l) => compareLines(l, last) > 0) ?? last);
  if (next === undefined)
    throw new Error("the schema repository has no vX.Y.Z tag");
  if (building !== next)
    throw new Error(
      `this version is built with schema ${building}, but the next telescope release must be built with ${next}`,
    );
}

/** Whether the release has a site that pages.mjs would serve at the Pages root. */
const hasSite = (release) =>
  uploadedNames(release.assets).some((name) => {
    const p = parseAssetName(name);
    return name === "site.tar.gz" || (p?.kind === "site" && !p.sha);
  });

/** The highest published, non-prerelease `vX.Y.Z` release that has a site, other than `version`'s. */
export function lastRelease(releases, version) {
  // Only `true` counts, as in pages.mjs.
  const published = releases.filter(
    (r) => r.draft !== true && r.prerelease !== true,
  );
  for (const r of published)
    if (typeof r.tag_name !== "string")
      throw new Error(
        `a release's tag_name must be a string, got ${escapeForLog(String(r.tag_name))}`,
      );
  return published
    .filter((r) => {
      const v = tagVersion(r.tag_name);
      if (v === undefined || v === version) return false;
      if (!Array.isArray(r.assets))
        throw new Error(`release ${r.tag_name} must have a list of assets`);
      return hasSite(r);
    })
    .sort((a, b) =>
      compareVersions(tagVersion(b.tag_name), tagVersion(a.tag_name)),
    )[0];
}

/** Every item of a paged listing of `repo`. Throws when the repository isn't found or an item isn't an object. */
function listAll(repo, path, what, env) {
  const out = api(
    [`repos/${repo}/${path}?per_page=100`, "--paginate", "--slurp"],
    env,
  );
  if (out === undefined)
    throw new Error(`repository ${escapeForLog(repo)} not found`);
  const pages = parseJson(out, what);
  if (
    !Array.isArray(pages) ||
    !pages.every((page) => Array.isArray(page) && page.every(isObject))
  )
    throw new Error(`${what} must be a list of pages of objects`);
  return pages.flat();
}

/** The lines of the repository's `vX.Y.Z` tags. */
function releasedLines(repo, env) {
  const refs = listAll(
    repo,
    "git/matching-refs/tags/v",
    "the tags listing",
    env,
  );
  return refs.flatMap(({ ref }) => {
    if (typeof ref !== "string")
      throw new Error(
        `a tag's ref must be a string, got ${escapeForLog(String(ref))}`,
      );
    return tagLine(ref.replace(/^refs\/tags\//, "")) ?? [];
  });
}

/**
 * The schema line of the release's uploaded `version.json`. publish.yml uploads that file only when it creates the
 * release, so a release made by hand without it fails every later check until its `version.json` is uploaded by hand.
 */
function releaseLine(repo, release, env) {
  const asset = release.assets.find(
    (a) => uploadedNames([a])[0] === "version.json",
  );
  const text = asset && downloadAsset(repo, asset.id, env);
  const info = parseVersionInfo(text);
  const line =
    info?.channel === "semver"
      ? tagLine(info.upstreams[SCHEMA]?.ref)
      : undefined;
  if (line === undefined)
    throw new Error(
      `${repo}'s release ${release.tag_name} has no version.json with a ${SCHEMA} release`,
    );
  return line;
}

/** An asset's text, or undefined when GitHub has no such asset. */
function downloadAsset(repo, id, env) {
  if (!Number.isSafeInteger(id) || id <= 0)
    throw new Error(
      `an asset's id must be a positive integer, got ${escapeForLog(String(id))}`,
    );
  return api(
    [
      `repos/${repo}/releases/assets/${id}`,
      "-H",
      "Accept: application/octet-stream",
    ],
    env,
  );
}

/** The schema's repository and line in the upstreams file. */
function readUpstreams(file) {
  let text;
  try {
    text = readFileSync(file, "utf8");
  } catch (e) {
    throw new Error(
      `cannot read upstreams file ${escapeForLog(file)}: ${errorForLog(e)}`,
      { cause: e },
    );
  }
  const { repo, ref } = parseJson(text, "upstreams file")?.[SCHEMA] ?? {};
  const line = tagLine(ref);
  if (!validRepo(repo) || line === undefined)
    throw new Error(
      `the upstreams file must name ${SCHEMA} with an owner/name repo and a vX.Y.Z ref`,
    );
  return { repo, line };
}

/** The root package.json's version. */
function ownVersion() {
  const version = parseJson(
    readFileSync("package.json", "utf8"),
    "package.json",
  )?.version;
  if (!parseVersion(version))
    throw new Error(
      `package.json version ${escapeForLog(String(version))} is not X.Y.Z without leading zeros`,
    );
  return version;
}

const skip = (why) =>
  console.log(`::notice::the release order isn't checked: ${why}`);

function main(args) {
  const [command, ...rest] = args;
  if (command !== "check") throw new Error(USAGE);
  const options = parseOptions(rest, {
    required: ["--upstreams", "--rebuild"],
  });
  const rebuild = options["--rebuild"];
  if (rebuild !== "true" && rebuild !== "false")
    throw new Error(
      `--rebuild must be true or false, got ${escapeForLog(rebuild)}`,
    );
  if (rebuild === "true") return skip("this is a rebuild");
  const repo = checkRepository(
    process.env.GITHUB_REPOSITORY || DEFAULT_REPOSITORY,
  );
  if (ownerOf(repo) !== ownerOf(readPin().repo))
    return skip(`${escapeForLog(repo)} is a fork`);

  const schema = readUpstreams(options["--upstreams"]);
  const version = ownVersion();
  const env = {
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    GH_TOKEN: process.env.GH_TOKEN,
    ...processNetworkEnv(),
  };
  const release = lastRelease(
    listAll(repo, "releases", "the releases listing", env),
    version,
  );
  checkOrder({
    released: releasedLines(schema.repo, env),
    building: schema.line,
    last: release && releaseLine(repo, release, env),
  });
  console.log(
    `schema ${schema.line} is the line the next telescope release must be built with`,
  );
}

try {
  ({ checkRepository, errorForLog, escapeForLog, parseJson, parseOptions } =
    await import("./cli.mjs"));
  ({ api, parseAssetName, parseVersionInfo, uploadedNames } =
    await import("./delta.mjs"));
  ({ processNetworkEnv } = await import("./network-env.mjs"));
  ({ compareVersions, parseVersion, tagVersion } =
    await import("./release.mjs"));
  ({ readPin, validRepo } = await import("./upstream-request.mjs"));
  if (import.meta.main) main(process.argv.slice(2));
} catch (e) {
  if (!import.meta.main) throw e;
  console.error(`schema-order: ${errorForLog(e)}`);
  process.exit(1);
}
