#!/usr/bin/env bun
// SPDX-License-Identifier: Apache-2.0
// Builds one channel's site (docs/specs/release.md, RELEASE-008, RELEASE-018), run from the repository root.
//
//   build-site.mjs --channel <delta|semver> --commit <sha> --upstreams <file> --base-path <pages base> --out <dir>
//
// `--upstreams` names the JSON file `upstream.mjs install` wrote, and `--base-path` is the Pages
// base (empty for a user or organization site). Every input is checked before bun runs or a file
// is written. On semver, `curl` then fetches the data's version.json, and the build stops unless
// the data is on its semver channel, so a semver site never loads delta data, and built with a schema
// on a line the site reads, the installed one being that of the upstreams ref. Bun builds the app
// with BASE_PATH set to the pages base on semver and to the pages base plus `/delta` on delta, and
// TELESCOPE_CHANNEL set to the channel. `apps/web/build` is then copied into the output directory,
// which must be absent or empty, with version.json beside it. Nothing is deleted.
import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  lstatSync,
  readdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";

// cli.mjs's helpers, loaded in the try at the end; until then, errors are quoted by a copy of its escapeForLog.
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
let escapeForLog,
  withEmptyBunConfig,
  parseJson,
  parseOptions,
  parseVersion,
  validRepo,
  basePath,
  parseDataUrl,
  parseChannel,
  dataBaseUrl,
  issuesUrl,
  curlEnv,
  processNetworkEnv,
  isSupported,
  linesText;

const SHA = /^[0-9a-f]{40}$/;
const SEMVER_TAG = /^v(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/;
const CHANNELS = new Set(["delta", "semver"]);
const SCHEMA = "sf2e-schema";
const BUILD = join("apps", "web", "build");

/**
 * curl's options for the data check: `-q` comes first so no `~/.curlrc` is read, only https is allowed, a redirect is
 * not followed (there is no `--location`), and the status follows the body on a line of its own.
 */
const CURL_OPTIONS = [
  "-q",
  "--silent",
  "--show-error",
  "--proto",
  "=https",
  "--max-time",
  "30",
  "--max-filesize",
  "65536",
  "--write-out",
  "\n%{http_code}",
];

function checkChannelAndCommit(channel, commit) {
  if (!CHANNELS.has(channel))
    throw new Error(`unknown channel ${escapeForLog(String(channel))}`);
  if (typeof commit !== "string" || !SHA.test(commit)) {
    throw new Error(
      `commit must be 40 lowercase hex characters, got ${escapeForLog(String(commit))}`,
    );
  }
}

/** Checks that `upstreams` names exactly the schema, with the ref the channel builds against. */
function checkUpstreams(channel, upstreams) {
  const bad = (why) => new Error(`upstreams ${why}`);
  if (
    upstreams === null ||
    typeof upstreams !== "object" ||
    Array.isArray(upstreams)
  ) {
    throw bad("must be an object");
  }
  const names = Object.keys(upstreams);
  if (names.length !== 1 || names[0] !== SCHEMA) {
    throw bad(
      `must name exactly ${SCHEMA}, got ${escapeForLog(names.join(","))}`,
    );
  }
  const { repo, ref, commit, ...extra } = upstreams[SCHEMA] ?? {};
  if (Object.keys(extra).length > 0) throw bad(`${SCHEMA} has unknown fields`);
  if (typeof repo !== "string" || !validRepo(repo)) {
    throw bad(
      `${SCHEMA}.repo must be owner/name, got ${escapeForLog(String(repo))}`,
    );
  }
  if (typeof commit !== "string" || !SHA.test(commit)) {
    throw bad(`${SCHEMA}.commit must be 40 lowercase hex characters`);
  }
  const expected = channel === "delta" ? "delta" : undefined;
  if (
    typeof ref !== "string" ||
    (expected ? ref !== expected : !SEMVER_TAG.test(ref))
  ) {
    throw bad(
      `${SCHEMA}.ref must be ${expected ?? "vX.Y.Z"} on ${channel}, got ${escapeForLog(String(ref))}`,
    );
  }
  return { repo, ref, commit };
}

/**
 * Fetches `<dataBase>/version.json` with `curl` and checks that the data is on its semver channel and that its schema
 * is on a line that a build with the schema release `schemaRef` reads. curl gets `PATH`, `HOME` and its network
 * variables from `env`, nothing else.
 */
function checkSemverData(dataBase, schemaRef, env) {
  const url = `${dataBase}/version.json`;
  const shown = escapeForLog(url);
  const r = spawnSync("curl", [...CURL_OPTIONS, url], {
    env: { PATH: env.PATH, HOME: env.HOME, ...curlEnv(env) },
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    timeout: 60_000,
    maxBuffer: 1 << 20,
  });
  if (r.error)
    throw new Error(`curl ${shown} could not run: ${errorForLog(r.error)}`);
  if (r.signal)
    throw new Error(
      `curl ${shown} was stopped by ${escapeForLog(String(r.signal))}`,
    );
  // The exit code comes first: curl stops at --max-filesize (exit 56, or 63 from an older curl) after printing the status.
  if (r.status !== 0) {
    throw new Error(
      `curl ${shown} failed with exit code ${r.status}: ${escapeForLog(r.stderr)}`,
    );
  }
  const end = r.stdout.lastIndexOf("\n");
  const status = r.stdout.slice(end + 1);
  if (status !== "200") {
    throw new Error(
      `${shown} answered with HTTP status ${escapeForLog(status)}, not 200`,
    );
  }
  const data = parseJson(end < 0 ? "" : r.stdout.slice(0, end), shown);
  const channel = data?.channel;
  if (channel !== "semver") {
    const got =
      typeof channel === "string"
        ? escapeForLog(channel)
        : channel === undefined
          ? "none"
          : channel === null
            ? "null"
            : Array.isArray(channel)
              ? "a list"
              : typeof channel === "object"
                ? "an object"
                : `a ${typeof channel}`;
    throw new Error(`${shown} must have channel "semver", got ${got}`);
  }
  const ref = data.upstreams?.[SCHEMA]?.ref;
  const installed = schemaRef.slice(1);
  if (
    typeof ref !== "string" ||
    !SEMVER_TAG.test(ref) ||
    !isSupported(ref.slice(1), installed)
  ) {
    const got = typeof ref === "string" ? escapeForLog(ref) : "none";
    throw new Error(
      `${shown} must have a ${SCHEMA} ref on ${linesText(installed)}, got ${got}`,
    );
  }
}

/** True when `path` is `dir` or inside it; a child whose name only starts with `..` is inside. */
const within = (path, dir) => {
  const rel = relative(dir, path);
  return (
    rel === "" ||
    (rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel))
  );
};

/** `path` with its deepest existing ancestor resolved through symbolic links. */
function realish(path) {
  const rest = [];
  let current = path;
  for (;;) {
    try {
      return join(realpathSync(current), ...rest);
    } catch (e) {
      const parent = dirname(current);
      if (e.code !== "ENOENT" || parent === current) throw e;
      rest.unshift(relative(parent, current));
      current = parent;
    }
  }
}

/** True when either path is the other or inside it, lexically or once symbolic links are resolved. */
const overlaps = (a, b) =>
  within(a, b) ||
  within(b, a) ||
  within(realish(a), realish(b)) ||
  within(realish(b), realish(a));

/** Checks that `out` is absent or an empty directory, not a symbolic link, and apart from the build. */
function checkOut(out, outDir, buildDir) {
  let stat;
  try {
    stat = lstatSync(outDir);
  } catch (e) {
    if (e.code !== "ENOENT") throw e;
  }
  if (stat?.isSymbolicLink())
    throw new Error(
      `--out must not be a symbolic link, got ${escapeForLog(out)}`,
    );
  if (stat && (!stat.isDirectory() || readdirSync(outDir).length > 0)) {
    throw new Error(
      `--out must be absent or an empty directory, got ${escapeForLog(out)}`,
    );
  }
  if (overlaps(outDir, buildDir)) {
    throw new Error(
      `--out must not be inside apps/web/build or contain it, got ${escapeForLog(out)}`,
    );
  }
}

/** Checks that the build holds index.html and that neither it nor anything under it is a symbolic link. */
function checkBuild(buildDir) {
  if (!existsSync(join(buildDir, "index.html")))
    throw new Error("apps/web/build has no index.html");
  const linkError = (path) =>
    new Error(
      `apps/web/build must not contain a symbolic link, got ${escapeForLog(path)}`,
    );
  if (lstatSync(buildDir).isSymbolicLink()) throw linkError(".");
  for (const entry of readdirSync(buildDir, {
    recursive: true,
    withFileTypes: true,
  })) {
    if (entry.isSymbolicLink())
      throw linkError(relative(buildDir, join(entry.parentPath, entry.name)));
  }
}

/**
 * Builds one channel's site into `out`, which must be absent or an empty directory. `root` (the
 * working directory by default) holds `package.json` and `apps/web/build`, and `out` resolves
 * against it. On semver, `curl` first checks that the data at `dataBaseUrl(SF2E_DATA_URL, "semver")`
 * is on its semver channel with a schema on a supported line, getting `PATH`, `HOME` and its network
 * variables from `env`. Bun gets
 * `PATH`, `HOME`, `BASE_PATH` and `TELESCOPE_CHANNEL`, plus `BUN_INSTALL`, `SF2E_DATA_URL`,
 * `GITHUB_REPOSITORY` and `DO_NOT_TRACK` from `env`, and an empty external config in place of any
 * `bunfig.toml` in the tree; no `.env` file is loaded, and no `BUN_OPTIONS` or `BUN_INSPECT` variable
 * reaches it. Throws before running bun or writing on invalid input, or on data on another channel or an
 * unsupported schema.
 */
export function buildSite({
  channel,
  commit,
  upstreams,
  pagesBase,
  out,
  root = ".",
  env,
}) {
  checkChannelAndCommit(channel, commit);
  const schema = checkUpstreams(channel, upstreams);
  const rootDir = resolve(root);
  const version = parseJson(
    readFileSync(join(rootDir, "package.json"), "utf8"),
    "package.json",
  )?.version;
  if (!parseVersion(version)) {
    throw new Error(
      `package.json version must be X.Y.Z, got ${escapeForLog(String(version))}`,
    );
  }
  const siteBase =
    channel === "delta" ? `${basePath(pagesBase)}/delta` : basePath(pagesBase);
  parseDataUrl(env.SF2E_DATA_URL);
  issuesUrl(env.GITHUB_REPOSITORY);
  const outDir = resolve(rootDir, out);
  const buildDir = join(rootDir, BUILD);
  checkOut(out, outDir, buildDir);
  if (channel === "semver")
    checkSemverData(dataBaseUrl(env.SF2E_DATA_URL, channel), schema.ref, env);

  // Bun's report goes to stderr, so stdout stays empty. The tree's own tsconfig applies: the build needs it.
  const r = withEmptyBunConfig((configFlag) =>
    spawnSync(
      "bun",
      [
        "--no-env-file",
        configFlag,
        "--bun",
        "--filter",
        "@telescope/web",
        "build",
      ],
      {
        cwd: rootDir,
        env: {
          PATH: env.PATH,
          HOME: env.HOME,
          BASE_PATH: siteBase,
          TELESCOPE_CHANNEL: parseChannel(channel),
          BUN_INSTALL: env.BUN_INSTALL,
          SF2E_DATA_URL: env.SF2E_DATA_URL,
          GITHUB_REPOSITORY: env.GITHUB_REPOSITORY,
          ...(env.DO_NOT_TRACK === undefined
            ? {}
            : { DO_NOT_TRACK: env.DO_NOT_TRACK }),
        },
        stdio: ["ignore", 2, 2],
      },
    ),
  );
  if (r.error || r.status !== 0)
    throw new Error("bun --filter @telescope/web build failed");
  checkBuild(buildDir);

  cpSync(buildDir, outDir, { recursive: true });
  const site = { channel, version, commit, upstreams: { [SCHEMA]: schema } };
  writeFileSync(
    join(outDir, "version.json"),
    `${JSON.stringify(site, null, 2)}\n`,
  );
}

function main(args) {
  const opts = parseOptions(args, {
    required: ["--channel", "--commit", "--upstreams", "--base-path", "--out"],
  });
  checkChannelAndCommit(opts["--channel"], opts["--commit"]);
  let text;
  try {
    text = readFileSync(opts["--upstreams"], "utf8");
  } catch (e) {
    throw new Error(
      `cannot read upstreams file ${escapeForLog(opts["--upstreams"])}: ${errorForLog(e)}`,
      { cause: e },
    );
  }
  buildSite({
    channel: opts["--channel"],
    commit: opts["--commit"],
    upstreams: parseJson(text, "upstreams file"),
    pagesBase: opts["--base-path"],
    out: opts["--out"],
    env: {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      BUN_INSTALL: process.env.BUN_INSTALL,
      SF2E_DATA_URL: process.env.SF2E_DATA_URL,
      GITHUB_REPOSITORY: process.env.GITHUB_REPOSITORY,
      DO_NOT_TRACK: process.env.DO_NOT_TRACK,
      ...processNetworkEnv(),
    },
  });
}

try {
  ({ errorForLog, escapeForLog, parseJson, parseOptions } =
    await import("./cli.mjs"));
  ({ withEmptyBunConfig } = await import("./bun-child.mjs"));
  ({ curlEnv, processNetworkEnv } = await import("./network-env.mjs"));
  ({ parseVersion } = await import("./release.mjs"));
  ({ validRepo } = await import("./upstream-request.mjs"));
  ({ basePath } = await import("../apps/web/base-path.ts"));
  ({ parseDataUrl, parseChannel, dataBaseUrl } =
    await import("../apps/web/csp.ts"));
  ({ issuesUrl } = await import("../apps/web/repository.ts"));
  ({ isSupported, linesText } =
    await import("../packages/ruleset/src/schema-lines.ts"));
  if (import.meta.main) main(process.argv.slice(2));
} catch (e) {
  if (!import.meta.main) throw e;
  console.error(`build-site: ${errorForLog(e)}`);
  process.exit(1);
}
