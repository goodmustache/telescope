// SPDX-License-Identifier: Apache-2.0
// The repository root and its tracked files, as git records them, so an untracked or ignored file never counts.
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { testEnv } from "./env.ts";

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

/** Where the RELEASE-009 and RELEASE-010 scans look: their directories, the app's config files and the packages' tests. */
const SCANNED =
  /^(?:(?:scripts|tests|\.claude\/hooks|apps\/web\/e2e)\/.+|apps\/web\/[^/]+|packages\/[^/]+\/src\/.+\.test)\.(?:mjs|ts)$/;

/**
 * The files the RELEASE-009 and RELEASE-010 scans read: tracked, or untracked and not ignored, so a new file is
 * scanned before it is added. CI's checkout has only tracked files.
 */
export function scannedFiles(base: string = root): string[] {
  const out = execFileSync(
    "git",
    ["ls-files", "-z", "--cached", "--others", "--exclude-standard"],
    { cwd: base, env: testEnv(), encoding: "utf8" },
  );
  return [...new Set(out.split("\0").filter(Boolean))]
    .filter((f) => SCANNED.test(f) && existsSync(join(base, f)))
    .sort();
}

/** True for a test file or a test helper: code under `tests/` or `apps/web/e2e/`, or a `*.test.ts`. */
export const isTest = (file: string): boolean =>
  /^(?:tests|apps\/web\/e2e)\//.test(file) || /\.test\.ts$/.test(file);
