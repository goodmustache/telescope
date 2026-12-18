// SPDX-License-Identifier: Apache-2.0
// The committed root package.json and lockfile, and the schema they lock. An install that overrides the schema rewrites
// both in the working tree before CI's test step, so tests read HEAD's.
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { parseBunLock } from "../../scripts/upstream.mjs";
import { testEnv } from "./env.ts";

/** The text of `path` at HEAD of the repository at `cwd`. Throws unless git works and the file is committed. */
function committed(cwd: string, path: string): string {
  const r = spawnSync("git", ["show", `HEAD:${path}`], {
    cwd,
    encoding: "utf8",
    env: testEnv(),
  });
  if (r.error || r.status !== 0) {
    throw new Error(
      `these tests read ${path} at HEAD, so git is required and the file must be committed: ${r.error?.message ?? r.stderr}`,
    );
  }
  return r.stdout;
}

/** `bun.lock` at HEAD of the repository at `cwd`. */
export function committedLock(cwd: string): string {
  return committed(cwd, "bun.lock");
}

/** The root `package.json` at HEAD of the repository at `cwd`. */
export function committedPackageJson(cwd: string): string {
  return committed(cwd, "package.json");
}

/** The 7-hex short object name the lockfile's `packages` entry records for the schema. */
export function lockedSchemaObject(lock: string): string {
  const packages = (
    parseBunLock(lock) as { packages?: Record<string, unknown> }
  ).packages;
  const entry = packages?.["@goodmustache/sf2e-schema"];
  const m =
    Array.isArray(entry) && typeof entry[0] === "string"
      ? /^@goodmustache\/sf2e-schema@github:[^#]+#([0-9a-f]{7})$/.exec(entry[0])
      : null;
  if (!m)
    throw new Error(
      "the lockfile has no GitHub packages entry for @goodmustache/sf2e-schema",
    );
  return m[1]!;
}

/** The version of the schema installed in the repository's `packages/ruleset/node_modules`, which the stub installers link into their temporary repositories. */
export function installedSchemaVersion(root: string): string {
  const pkg = JSON.parse(
    readFileSync(
      join(
        root,
        "packages",
        "ruleset",
        "node_modules",
        "@goodmustache",
        "sf2e-schema",
        "package.json",
      ),
      "utf8",
    ),
  ) as { version: string };
  return pkg.version;
}

/** The tag `packages/ruleset/package.json` pins the schema at, such as `v1.2.3`; the one place tests read the repository's pin. */
export function pinnedTag(root: string): string {
  const pkg = JSON.parse(
    readFileSync(join(root, "packages", "ruleset", "package.json"), "utf8"),
  ) as { dependencies: Record<string, string> };
  const m = /#(v\d+\.\d+\.\d+)$/.exec(
    pkg.dependencies["@goodmustache/sf2e-schema"] ?? "",
  );
  if (!m)
    throw new Error(
      "packages/ruleset/package.json has no @goodmustache/sf2e-schema pin at a vX.Y.Z tag",
    );
  return m[1]!;
}
