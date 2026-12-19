// SPDX-License-Identifier: Apache-2.0
// Tests for docs/specs/repo-hygiene.md: the host's tools and scans skip the guard-git/ subtree (REPO-006).
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import { rootBunfig } from "./helpers/bunfig.ts";
import { testEnv } from "./helpers/env.ts";
import { isSubtree, root, scannedFiles, testFiles } from "./helpers/repo.ts";
import { removeTempDirs, tempDir } from "./helpers/temp.ts";

// Tests here start processes, which can take seconds on a slow CI runner.
vi.setConfig({ testTimeout: 30_000 });

afterAll(removeTempDirs);

/** A git repository holding `files` (path to text), all untracked, so the file lists count them. */
function repo(files: Record<string, string>): string {
  const dir = tempDir("guard-git-exclusions-");
  execFileSync("git", ["init", "-q"], { cwd: dir, env: testEnv() });
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(dir, path, ".."), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  return dir;
}

/** A bracketed requirement ID, built so this file's own text doesn't cite it. */
const ref = (id: string): string => `[${id}]`;

describe("guard-git/ is skipped by the host [REPO-006]", () => {
  it("[REPO-006] isSubtree names the files under guard-git/ only", () => {
    expect(isSubtree("guard-git/forbidden.mjs")).toBe(true);
    expect(isSubtree("guard-git/test/log.test.ts")).toBe(true);
    expect(isSubtree("scripts/guard-git-drift.mjs")).toBe(false);
    expect(isSubtree("tests/guard-git.test.ts")).toBe(false);
  });

  it("[REPO-006] the regexp, env, log-escape, working-copy and source scans read no file of guard-git/", () => {
    // They take their files from scannedFiles and testFiles.
    const dir = repo({
      "scripts/a.mjs": "",
      "tests/a.test.ts": "",
      "guard-git/forbidden.mjs": "",
      "guard-git/test/a.test.ts": "",
      "guard-git/test/helpers/h.ts": "",
    });
    expect(scannedFiles(dir)).toEqual(["scripts/a.mjs", "tests/a.test.ts"]);
    expect(testFiles(dir)).toEqual(["tests/a.test.ts"]);
    expect(scannedFiles().filter(isSubtree)).toEqual([]);
    expect(testFiles().filter(isSubtree)).toEqual([]);
  });

  it("[REPO-006] spec-check reads neither the specs nor the tests of guard-git/", () => {
    const dir = repo({
      "docs/specs/a.md": `---\nstatus: implemented\n---\n- **${ref("A-001")}** a\n`,
      "tests/a.test.ts": `it("${ref("A-001")} x", () => {});\n`,
      "guard-git/docs/spec.md": `---\nstatus: implemented\n---\n- **${ref("GUARD-001")}** g\n`,
      "guard-git/test/a.test.ts": `it("${ref("GUARD-002")} x", () => {});\n`,
    });
    const r = spawnSync(
      process.execPath,
      ["--no-env-file", join(root, "guard-git", "spec-check.mjs")],
      {
        cwd: dir,
        env: testEnv(),
        encoding: "utf8",
      },
    );
    expect(r).toMatchObject({
      status: 0,
      stdout: "spec-check: 1 requirement(s), 1 referenced by tests\n",
    });
  });

  it("[REPO-006] Oxlint, ESLint and bun fmt ignore guard-git/", () => {
    expect(readFileSync(join(root, ".oxlintrc.json"), "utf8")).toContain(
      '"guard-git/",',
    );
    const fmt = rootBunfig()["fmt"] as { ignorePatterns: string[] };
    expect(fmt.ignorePatterns).toContain("guard-git/");
    expect(readFileSync(join(root, "eslint.config.js"), "utf8")).toContain(
      '"guard-git/",',
    );
  });

  it("[REPO-006] tsrs includes nothing of guard-git/", () => {
    const tsconfig = JSON.parse(
      readFileSync(join(root, "tsconfig.json"), "utf8"),
    ) as {
      include: string[];
    };
    expect(tsconfig.include.filter((p) => p.includes("guard-git/"))).toEqual(
      [],
    );
  });
});
