#!/usr/bin/env bun
// SPDX-License-Identifier: Apache-2.0
// Checks that guard-git/ is the tree of a tagged upstream commit (REPO-006).
//
//   guard-git-drift.mjs [--remote <url>]
//
// Exits 0 when the newest commit with a `git-subtree-dir: guard-git` trailer has a `git-subtree-split: <sha>` trailer,
// that commit's tree on the remote equals HEAD:guard-git, and a `v*` tag of the remote reaches it. Prints the problem
// on stderr and exits 1 otherwise, or when git fails.
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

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
let escapeForLog, parseOptions;
let gitEnv, processNetworkEnv;

export const DEFAULT_REMOTE = "https://github.com/goodmustache/guard-git";
const SPLIT = /^git-subtree-split: ([0-9a-f]{40})$/m;

/**
 * Runs git with only `PATH` and the network variables of `gitEnv` from `env`, `GIT_NO_REPLACE_OBJECTS=1` and
 * `GIT_TERMINAL_PROMPT=0`: no user git configuration and no credential prompt (RELEASE-017).
 */
function git(args, cwd, env) {
  const r = spawnSync("git", args, {
    cwd,
    env: {
      PATH: env.PATH,
      GIT_NO_REPLACE_OBJECTS: "1",
      GIT_TERMINAL_PROMPT: "0",
      ...gitEnv(env),
    },
    encoding: "utf8",
  });
  if (r.error)
    throw new Error(`git ${args[0]} failed: ${escapeForLog(r.error.message)}`);
  return r;
}

/** Stdout of a git command that must succeed. */
function gitOut(args, cwd, env) {
  const r = git(args, cwd, env);
  if (r.status !== 0)
    throw new Error(
      `git ${args[0]} failed (exit ${r.status}): ${escapeForLog(r.stderr.trim())}`,
    );
  return r.stdout.trim();
}

/** The problem with `guard-git/` in the repository at `cwd` against `remote`, or undefined when there is none. Throws when git fails. */
export function checkDrift(cwd, remote, env) {
  const message = gitOut(
    [
      "log",
      "-1",
      "--format=%B",
      "--extended-regexp",
      "--grep=^git-subtree-dir: guard-git$",
    ],
    cwd,
    env,
  );
  if (message === "") return "no commit has git-subtree-dir: guard-git";
  const split = SPLIT.exec(message)?.[1];
  if (split === undefined)
    return "the newest git-subtree-dir: guard-git commit has no git-subtree-split trailer";
  const head = gitOut(["rev-parse", "HEAD:guard-git"], cwd, env);
  const scratch = mkdtempSync(join(tmpdir(), "guard-git-drift-"));
  try {
    gitOut(["init", "-q", "--bare"], scratch, env);
    gitOut(
      [
        "fetch",
        "-q",
        "--no-write-fetch-head",
        "--no-tags",
        remote,
        "+refs/tags/v*:refs/tags/v*",
      ],
      scratch,
      env,
    );
    if (
      git(["cat-file", "-e", `${split}^{commit}`], scratch, env).status !== 0 ||
      gitOut(["tag", "--contains", split, "--list", "v*"], scratch, env) === ""
    ) {
      return `${split} is not reachable from a v* tag of ${escapeForLog(remote)}`;
    }
    const upstream = gitOut(["rev-parse", `${split}^{tree}`], scratch, env);
    if (upstream !== head)
      return `guard-git/ is not the tree of ${split} (${head} is not ${upstream})`;
    return undefined;
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

function main(args) {
  const opts = parseOptions(args, { optional: ["--remote"] });
  const problem = checkDrift(
    process.cwd(),
    opts["--remote"] ?? DEFAULT_REMOTE,
    {
      PATH: process.env.PATH,
      ...processNetworkEnv(),
    },
  );
  if (problem !== undefined) {
    console.error(`guard-git-drift: ${problem}`);
    process.exit(1);
  }
}

try {
  ({ errorForLog, escapeForLog, parseOptions } = await import("./cli.mjs"));
  ({ gitEnv, processNetworkEnv } = await import("./network-env.mjs"));
  if (import.meta.main) main(process.argv.slice(2));
} catch (e) {
  if (!import.meta.main) throw e;
  console.error(`guard-git-drift: ${errorForLog(e)}`);
  process.exit(1);
}
