// SPDX-License-Identifier: Apache-2.0
// The repository root and its tracked files, as git records them, so an untracked or ignored file never counts.
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { testEnv } from "./env.ts";
import { committedPackageJson } from "./lock.ts";

export const root = join(import.meta.dirname, "..", "..");

/** The paths `git ls-files` lists in the index of the repository at `base`, relative to it with `/`, sorted. */
export function trackedFiles(base: string = root): string[] {
  const out = execFileSync("git", ["ls-files", "-z"], {
    cwd: base,
    env: testEnv(),
    encoding: "utf8",
  });
  return out.split("\0").filter(Boolean).sort();
}

/** Copies the `guard-git/` modules that `scripts/cli.mjs` and `scripts/repo-guard.mjs` import into `dir`, where they sit in the repository. */
export function copyGuardGit(dir: string): void {
  mkdirSync(join(dir, "guard-git"), { recursive: true });
  for (const f of ["forbidden.mjs", "log.mjs"])
    copyFileSync(join(root, "guard-git", f), join(dir, "guard-git", f));
}

/** True for a file of the `guard-git/` subtree, which has its own tests and scans and which no host scan reads (REPO-006). */
export const isSubtree = (file: string): boolean =>
  file.startsWith("guard-git/");

/** The tracked files under `dir` (repo-relative, without a trailing slash). */
export function trackedUnder(dir: string): string[] {
  return trackedFiles().filter((f) => f.startsWith(`${dir}/`));
}

/** Workspace package directories (repo-relative), including the root: `.` and each `apps/*` or `packages/*` with a tracked package.json. */
export function workspaceDirs(): string[] {
  const packages = trackedFiles()
    .filter((f) => /^(?:apps|packages)\/[^/]+\/package\.json$/.test(f))
    .map((f) => f.slice(0, -"/package.json".length));
  return [".", ...packages];
}

/**
 * The text of the `package.json` of `dir`, one of `workspaceDirs()`: the root's as committed at HEAD, since an install
 * that overrides the schema rewrites it before CI's test step (RELEASE-013), and a workspace's from the working tree.
 */
export function workspaceManifest(dir: string): string {
  return dir === "."
    ? committedPackageJson(root)
    : readFileSync(join(root, dir, "package.json"), "utf8");
}

/** Where the RELEASE-009 and RELEASE-015 and RELEASE-016 scans look: their directories, the app's config files and the packages' tests. */
const SCANNED =
  /^(?:(?:scripts|tests|apps\/web\/e2e)\/.+|apps\/web\/[^/]+|packages\/[^/]+\/(?:src|tools)\/.+\.test)\.(?:mjs|ts)$/;

/**
 * The files the RELEASE-009 and RELEASE-015 and RELEASE-016 scans read: tracked, or untracked and not ignored, so a new file is
 * scanned before it is added. CI's checkout has only tracked files.
 */
export function scannedFiles(base: string = root): string[] {
  return listedFiles(base).filter((f) => SCANNED.test(f) && !isSubtree(f));
}

/** The TypeScript test files and helpers (`isTest`) of every workspace, listed as `scannedFiles` lists its files. */
export function testFiles(base: string = root): string[] {
  return listedFiles(base).filter(
    (f) => f.endsWith(".ts") && isTest(f) && !isSubtree(f),
  );
}

/** The files that exist and are tracked, or untracked and not ignored, relative to `base` with `/`, sorted. */
function listedFiles(base: string): string[] {
  const out = execFileSync(
    "git",
    ["ls-files", "-z", "--cached", "--others", "--exclude-standard"],
    { cwd: base, env: testEnv(), encoding: "utf8" },
  );
  return [...new Set(out.split("\0").filter(Boolean))]
    .filter((f) => existsSync(join(base, f)))
    .sort();
}

/** True for a test file or a test helper: code under `tests/` or `apps/web/e2e/`, or a `*.test.ts`. */
export const isTest = (file: string): boolean =>
  /^(?:tests|apps\/web\/e2e)\//.test(file) || /\.test\.ts$/.test(file);
