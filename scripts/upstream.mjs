#!/usr/bin/env bun
// SPDX-License-Identifier: Apache-2.0
// Resolves and installs the @goodmustache/sf2e-schema upstream (docs/specs/release.md).
//
//   upstream.mjs install --channel <delta|semver> --out <file>
//
// Reads the request from SF2E_SCHEMA_REPO and SF2E_SCHEMA_VERSION (semver only) and the
// packages/ruleset/package.json pin, resolves it through `gh api` (GH_TOKEN), runs `bun install` in the
// current directory with an empty external config and only PATH, HOME, BUN_INSTALL, DO_NOT_TRACK and the network
// variables of bunEnv, and checks bun.lock
// and the version installed under packages/ruleset. Prints
// `sf2e-schema: <repo>@<ref> (<commit>)` on stdout, writes `{ "sf2e-schema": <upstream> }` to
// --out.
import { spawnSync } from "node:child_process";
import { lstatSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

// cli.mjs's helpers and the sibling scripts, loaded in the try at the end; until then, errors are quoted by a copy of its escapeForLog.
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
  parseOptions,
  withEmptyBunConfig,
  buildVersionText,
  deltaCommit,
  parseVersionInfo,
  tagObject,
  parseJsonText,
  readPin,
  schemaRequest,
  validRepo;
let bunEnv, ghEnv, processNetworkEnv;

const SCHEMA = "@goodmustache/sf2e-schema";
const BUNDLE = "sf2e-schema";
const TAG = /^v(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/;
const SPEC = /^github:[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+#[A-Za-z0-9_.-]+$/;
const LOCKED = /^github:([^/#]+)\/([^/#]+)#([0-9a-fA-F]{7,40})$/;
const DEPENDENCY_GROUPS = [
  "dependencies",
  "devDependencies",
  "optionalDependencies",
  "peerDependencies",
];
const INTEGRITY = /^sha512-[A-Za-z0-9+/]+={0,2}$/;
const NPMRC_REFUSED = `the tree has a ".npmrc", which an unfrozen install would read, so the schema override is refused`;
const PATCHED_REFUSED = `package.json patches ${SCHEMA}, which would change the installed files`;
const OVERRIDES_REFUSED =
  "package.json already has overrides, so the schema override can't be added";

/** The `bun.lock` workspace keys of the packages that depend on the schema, in code-unit order. */
export const LOCK_WORKSPACES = [
  "packages/builder",
  "packages/character",
  "packages/ruleset",
];
const LOCK_WORKSPACES_TEXT = `${LOCK_WORKSPACES.slice(0, -1).join(", ")} and ${LOCK_WORKSPACES.at(-1)}`;

/**
 * Resolves the schema request through `gh`. Semver: the tag's object and commit; its version is the tag's.
 * Delta: the `delta` tag's commit, which is also the object, whose current complete build must have a version
 * file naming that commit and channel `delta`; its version is that file's. The tag is read before the release.
 * `gh` runs with `env`.
 */
export function resolveUpstream({ channel, repo, tag, env }) {
  if (!validRepo(repo))
    throw new Error(
      `the schema repository must be owner/name, got ${escapeForLog(repo)}`,
    );
  if (channel === "semver") {
    if (typeof tag !== "string" || !TAG.test(tag))
      throw new Error(
        `the schema tag must be vX.Y.Z, got ${escapeForLog(String(tag))}`,
      );
    const found = tagObject(repo, tag, env);
    if (found === undefined) throw new Error(`${repo} has no tag ${tag}`);
    return {
      upstream: { repo, ref: tag, commit: found.commit },
      object: found.object,
      version: tag.slice(1),
    };
  }
  if (channel !== "delta")
    throw new Error(`unknown channel ${escapeForLog(String(channel))}`);
  const commit = deltaCommit(repo, env);
  if (commit === undefined) throw new Error(`${repo} has no delta tag`);
  const info = parseVersionInfo(buildVersionText(repo, commit, BUNDLE, env));
  if (!info || info.commit !== commit || info.channel !== "delta") {
    throw new Error(
      `${repo}'s delta commit ${commit} has no complete build with a delta version.json for that commit`,
    );
  }
  return {
    upstream: { repo, ref: "delta", commit },
    object: commit,
    version: info.version,
  };
}

/** Whether `root` has a `.npmrc` entry of any kind, a dangling symbolic link included. */
function hasNpmrc(root) {
  try {
    lstatSync(join(root, ".npmrc"));
    return true;
  } catch (e) {
    if (e?.code === "ENOENT") return false;
    throw e;
  }
}

/** Whether a `patchedDependencies` key (`<name>` or `<name>@<version>`) names the schema. */
const patchesSchema = (key) => key === SCHEMA || key.startsWith(`${SCHEMA}@`);

/** The parsed `package.json` text, which must be an object that doesn't patch the schema. */
function parsedPackage(text) {
  const pkg = parseJsonText(text, "package.json");
  if (pkg === null || typeof pkg !== "object" || Array.isArray(pkg))
    throw new Error("package.json must be a JSON object");
  const patched = pkg.patchedDependencies;
  if (
    patched !== null &&
    typeof patched === "object" &&
    Object.keys(patched).some(patchesSchema)
  )
    throw new Error(PATCHED_REFUSED);
  return pkg;
}

/** The parsed `package.json` text, which must also be an object without an own `overrides` key. */
function packageWithoutOverrides(text) {
  const pkg = parsedPackage(text);
  if (Object.hasOwn(pkg, "overrides")) throw new Error(OVERRIDES_REFUSED);
  return pkg;
}

/**
 * `package.json` text with an `overrides` entry that installs `spec` for the schema. Throws if `spec` isn't
 * `github:<owner>/<name>#<ref>` or `text` already has `overrides`.
 */
export function packageJsonWithOverride(text, spec) {
  if (!SPEC.test(spec))
    throw new Error(
      `the override must be github:<owner>/<name>#<ref>, got ${escapeForLog(spec)}`,
    );
  const pkg = packageWithoutOverrides(text);
  pkg.overrides = { [SCHEMA]: spec };
  return `${JSON.stringify(pkg, null, 2)}\n`;
}

/** Parses `bun.lock`: JSON that allows trailing commas, with no key repeated in one object. */
export function parseBunLock(text) {
  return parseJsonText(text, "bun.lock", { trailingCommas: true });
}

const isObject = (value) => value !== null && typeof value === "object";

/**
 * Checks that `bun.lock` lists the schema once in each of packages/builder, packages/character and packages/ruleset and nowhere else, and resolves it from `repo` (case-insensitively)
 * at a short name that is a prefix of `object`, with the cache label and sha512 integrity Bun records for it and no patch
 * for it. Throws at the first of RELEASE-014's eight checks (and the patch check after them) that fails.
 */
export function assertLocked(lockText, { repo, object }) {
  const lock = parseBunLock(lockText);
  const listed = [];
  for (const [workspace, entry] of Object.entries(
    isObject(lock?.workspaces) ? lock.workspaces : {},
  )) {
    for (const group of DEPENDENCY_GROUPS) {
      const deps = isObject(entry) ? entry[group] : undefined;
      if (isObject(deps) && Object.hasOwn(deps, SCHEMA)) listed.push(workspace);
    }
  }
  if (listed.length !== LOCK_WORKSPACES.length)
    throw new Error(
      `bun.lock lists ${SCHEMA} ${listed.length} times in its workspaces`,
    );
  if ([...listed].sort().join("\n") !== LOCK_WORKSPACES.join("\n")) {
    throw new Error(
      `bun.lock lists ${SCHEMA} in ${listed.map((w) => escapeForLog(w)).join(", ")}, not ${LOCK_WORKSPACES_TEXT}`,
    );
  }
  const packages = isObject(lock.packages) ? lock.packages : {};
  const resolvesSchema = (value) =>
    Array.isArray(value) &&
    typeof value[0] === "string" &&
    value[0].startsWith(`${SCHEMA}@`);
  // An entry counts by its key as well as its value, so one that a workspace installs the schema from can't name
  // another package and escape the checks.
  const keys = Object.keys(packages).filter(
    (k) =>
      k === SCHEMA || k.endsWith(`/${SCHEMA}`) || resolvesSchema(packages[k]),
  );
  // The Bun that Dependabot runs also writes the entry under `<workspace name>/<schema>` for some of the workspaces
  // that list it; such a copy passes only when it is identical, so it resolves to the same object.
  const copyKeys = new Set(
    LOCK_WORKSPACES.map((ws) => lock.workspaces[ws]?.name)
      .filter((name) => typeof name === "string")
      .map((name) => `${name}/${SCHEMA}`),
  );
  const root = JSON.stringify(packages[SCHEMA]);
  const strays = keys.filter(
    (k) =>
      k !== SCHEMA &&
      (!copyKeys.has(k) || JSON.stringify(packages[k]) !== root),
  );
  if (
    !Object.hasOwn(packages, SCHEMA) ||
    !resolvesSchema(packages[SCHEMA]) ||
    strays.length > 0
  ) {
    throw new Error(
      `bun.lock packages must have one ${SCHEMA} entry, keyed ${SCHEMA}, and only copies of it keyed <workspace name>/${SCHEMA}; found ${keys.map((k) => escapeForLog(k)).join(", ") || "none"}`,
    );
  }
  const res = packages[SCHEMA][0].slice(SCHEMA.length + 1);
  const m = LOCKED.exec(res);
  if (!m)
    throw new Error(
      `bun.lock resolves ${SCHEMA} from ${escapeForLog(res)}, which isn't a GitHub object`,
    );
  if (
    `${m[1]}/${m[2]}`.toLowerCase() !== repo.toLowerCase() ||
    !object.toLowerCase().startsWith(m[3].toLowerCase())
  ) {
    throw new Error(
      `bun.lock resolves ${SCHEMA} from ${escapeForLog(res)}, not ${repo}@${object}`,
    );
  }
  const label = `${`${m[1]}-${m[2]}`.toLowerCase()}-${m[3]}`;
  if (packages[SCHEMA][2] !== label)
    throw new Error(
      `bun.lock records ${SCHEMA}'s cache as ${escapeForLog(String(packages[SCHEMA][2]))}, not ${label}`,
    );
  if (
    typeof packages[SCHEMA][3] !== "string" ||
    !INTEGRITY.test(packages[SCHEMA][3])
  )
    throw new Error(`bun.lock has no sha512 integrity for ${SCHEMA}`);
  const patched = Object.keys(
    isObject(lock.patchedDependencies) ? lock.patchedDependencies : {},
  ).find(patchesSchema);
  if (patched !== undefined)
    throw new Error(`bun.lock patches ${SCHEMA} (${escapeForLog(patched)})`);
}

/**
 * The arguments of the schema install: no `.env`, `configFile` (an empty file outside the tree) as the bunfig, the
 * isolated linker, and the frozen lockfile unless the pin is overridden. `bun install` has no `--tsconfig-override`,
 * and it loads no entry script for a tsconfig `paths` entry to replace.
 */
export function bunInstallArgs(override, configFile) {
  return [
    "--no-env-file",
    `--config=${configFile}`,
    "install",
    "--linker",
    "isolated",
    ...(override ? [] : ["--frozen-lockfile"]),
  ];
}

/**
 * Runs bun in `cwd` with only PATH, HOME, BUN_INSTALL (where Bun keeps the cache the CI cache restores) and
 * DO_NOT_TRACK (Bun's crash reports off), the last two when set, and the network variables of `bunEnv` from `env`, so
 * no token and no BUN_OPTIONS or BUN_INSPECT variable reaches it; its output goes to stderr.
 */
function bun(args, env, cwd) {
  const child = {
    PATH: env.PATH,
    HOME: env.HOME,
    ...(env.BUN_INSTALL === undefined ? {} : { BUN_INSTALL: env.BUN_INSTALL }),
    ...(env.DO_NOT_TRACK === undefined
      ? {}
      : { DO_NOT_TRACK: env.DO_NOT_TRACK }),
    ...bunEnv(env),
  };
  const r = spawnSync("bun", args, {
    cwd,
    env: child,
    stdio: ["ignore", 2, 2],
  });
  if (r.error) throw new Error(`bun failed: ${escapeForLog(r.error.message)}`);
  if (r.status !== 0)
    throw new Error(`bun ${args.join(" ")} failed (exit ${r.status})`);
}

/**
 * Installs the requested schema in `root`. Every install first reads the root `package.json` (an object, no key repeated)
 * and refuses one that patches the schema, before any `gh` call or Bun run. A semver request equal to the pin installs the frozen
 * lockfile; any other request is an override in the root `package.json`, refused outside GitHub Actions or
 * when `package.json` already has `overrides` or the root has a `.npmrc`. Then checks bun.lock and the installed version, writes the
 * upstream to `out`. `gh` runs with only PATH, HOME, GH_TOKEN and the network variables of `ghEnv` from `env`.
 */
export function install({ channel, env, root, out }) {
  if (channel !== "delta" && channel !== "semver")
    throw new Error(
      `--channel must be delta or semver, got ${escapeForLog(String(channel))}`,
    );
  const request = schemaRequest({ channel, env, pin: readPin(root) });
  const override = channel === "delta" || request.overridden;
  const packagePath = join(root, "package.json");
  const packageText = readFileSync(packagePath, "utf8");
  parsedPackage(packageText);
  if (override) {
    if (env.GITHUB_ACTIONS !== "true") {
      throw new Error(
        `installing ${request.repo}@${request.tag ?? "delta"} overrides the ${SCHEMA} pin, which is only done in GitHub Actions`,
      );
    }
    packageWithoutOverrides(packageText);
    if (hasNpmrc(root)) throw new Error(NPMRC_REFUSED);
  }
  const gh = {
    PATH: env.PATH,
    HOME: env.HOME,
    GH_TOKEN: env.GH_TOKEN,
    ...ghEnv(env),
  };
  const { upstream, object, version } = resolveUpstream({
    channel,
    repo: request.repo,
    tag: request.tag,
    env: gh,
  });
  if (override)
    writeFileSync(
      packagePath,
      packageJsonWithOverride(
        packageText,
        `github:${upstream.repo}#${upstream.commit}`,
      ),
    );
  withEmptyBunConfig((configFlag) =>
    bun(
      bunInstallArgs(override, configFlag.slice("--config=".length)),
      env,
      root,
    ),
  );
  assertLocked(readFileSync(join(root, "bun.lock"), "utf8"), {
    repo: upstream.repo,
    object: override ? upstream.commit : object,
  });
  const installed = parseJsonText(
    readFileSync(
      join(root, "packages", "ruleset", "node_modules", SCHEMA, "package.json"),
      "utf8",
    ),
    `installed ${SCHEMA} package.json`,
  )?.version;
  if (typeof installed !== "string")
    throw new Error(`installed ${SCHEMA} package.json has no version string`);
  if (installed !== version)
    throw new Error(
      `installed ${SCHEMA} is ${escapeForLog(installed)}, expected ${version}`,
    );
  writeFileSync(
    out,
    `${JSON.stringify({ "sf2e-schema": upstream }, null, 2)}\n`,
  );
  return { upstream, version };
}

function main(args) {
  const [command, ...rest] = args;
  if (command !== "install")
    throw new Error(
      "usage: upstream.mjs install --channel <delta|semver> --out <file>",
    );
  const opts = parseOptions(rest, { required: ["--channel", "--out"] });
  const { upstream } = install({
    channel: opts["--channel"],
    env: {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      GH_TOKEN: process.env.GH_TOKEN,
      BUN_INSTALL: process.env.BUN_INSTALL,
      DO_NOT_TRACK: process.env.DO_NOT_TRACK,
      SF2E_SCHEMA_REPO: process.env.SF2E_SCHEMA_REPO,
      SF2E_SCHEMA_VERSION: process.env.SF2E_SCHEMA_VERSION,
      GITHUB_ACTIONS:
        process.env.GITHUB_ACTIONS === "true" ? "true" : undefined,
      ...processNetworkEnv(),
    },
    root: ".",
    out: opts["--out"],
  });
  process.stdout.write(
    `sf2e-schema: ${upstream.repo}@${upstream.ref} (${upstream.commit})\n`,
  );
}

try {
  ({ errorForLog, escapeForLog, parseOptions } = await import("./cli.mjs"));
  ({ withEmptyBunConfig } = await import("./bun-child.mjs"));
  ({ bunEnv, ghEnv, processNetworkEnv } = await import("./network-env.mjs"));
  ({ buildVersionText, deltaCommit, parseVersionInfo, tagObject } =
    await import("./delta.mjs"));
  ({ parseJsonText, readPin, schemaRequest, validRepo } =
    await import("./upstream-request.mjs"));
  if (import.meta.main) main(process.argv.slice(2));
} catch (e) {
  if (!import.meta.main) throw e;
  console.error(`upstream: ${errorForLog(e)}`);
  process.exit(1);
}
