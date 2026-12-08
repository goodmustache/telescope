// SPDX-License-Identifier: Apache-2.0
// Tests for docs/specs/repo-hygiene.md: the guard-git drift check (REPO-006).
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import { testEnv } from "./helpers/env.ts";
import { removeTempDirs, tempDir } from "./helpers/temp.ts";
import { root } from "./helpers/repo.ts";
import { DEFAULT_REMOTE } from "../scripts/guard-git-drift.mjs";

vi.setConfig({ testTimeout: 30_000 });
afterAll(removeTempDirs);

const script = join(root, "scripts", "guard-git-drift.mjs");
const IDENTITY = {
  GIT_AUTHOR_NAME: "t",
  GIT_AUTHOR_EMAIL: "t@example.com",
  GIT_COMMITTER_NAME: "t",
  GIT_COMMITTER_EMAIL: "t@example.com",
};

function git(dir: string, ...args: string[]): string {
  const r = spawnSync("git", ["-c", "commit.gpgsign=false", "-c", "tag.gpgsign=false", ...args], {
    cwd: dir,
    encoding: "utf8",
    env: testEnv(IDENTITY),
  });
  expect(r.status, r.stderr).toBe(0);
  return r.stdout.trim();
}

/** Commits `text` as `file` in `dir` and returns the commit. */
function commit(dir: string, file: string, text: string): string {
  mkdirSync(join(dir, file, ".."), { recursive: true });
  writeFileSync(join(dir, file), text);
  git(dir, "add", "-f", file);
  git(dir, "commit", "-q", "-m", `edit ${file}`);
  return git(dir, "rev-parse", "HEAD");
}

/** A guard-git upstream with v0.1.0 at its first commit, as a `file://` URL. */
function upstream() {
  const dir = tempDir("guard-git-upstream-");
  git(dir, "init", "-q", "-b", "main");
  const v1 = commit(dir, "guard.mjs", "one\n");
  git(dir, "tag", "v0.1.0");
  return { dir, url: `file://${dir}`, v1 };
}

/** A host with a file of its own and `guard-git/` added from `ref` of the upstream. */
function host(url: string, ref: string) {
  const dir = tempDir("guard-git-host-");
  git(dir, "init", "-q", "-b", "main");
  commit(dir, "README.md", "host\n");
  git(dir, "subtree", "add", "--prefix", "guard-git", "--squash", url, ref);
  return dir;
}

function drift(dir: string, remote: string) {
  return spawnSync(process.execPath, ["--no-env-file", script, "--remote", remote], {
    cwd: dir,
    encoding: "utf8",
    env: testEnv(),
  });
}

describe("guard-git drift check [REPO-006]", () => {
  it("[REPO-006] passes when guard-git/ is the tree of a tagged upstream commit", () => {
    const up = upstream();
    const dir = host(up.url, "v0.1.0");
    expect(drift(dir, up.url)).toMatchObject({ status: 0, stderr: "" });
  });

  it("[REPO-006] uses the newest subtree squash", () => {
    const up = upstream();
    const dir = host(up.url, "v0.1.0");
    commit(up.dir, "guard.mjs", "two\n");
    git(up.dir, "tag", "v0.2.0");
    git(dir, "subtree", "pull", "--prefix", "guard-git", "--squash", up.url, "v0.2.0");
    expect(drift(dir, up.url)).toMatchObject({ status: 0, stderr: "" });
  });

  it("[REPO-006] fails when guard-git/ is the older tag's tree after a newer squash", () => {
    const up = upstream();
    const dir = host(up.url, "v0.1.0");
    commit(up.dir, "guard.mjs", "two\n");
    git(up.dir, "tag", "v0.2.0");
    git(dir, "subtree", "pull", "--prefix", "guard-git", "--squash", up.url, "v0.2.0");
    commit(dir, "guard-git/guard.mjs", "one\n");
    const r = drift(dir, up.url);
    expect(r.status).not.toBe(0);
    expect(r.stderr).toContain("guard-git-drift: guard-git/ is not the tree of");
  });

  it("[REPO-006] fails when a file under guard-git/ was edited", () => {
    const up = upstream();
    const dir = host(up.url, "v0.1.0");
    commit(dir, "guard-git/guard.mjs", "edited\n");
    const r = drift(dir, up.url);
    expect(r.status).not.toBe(0);
    expect(r.stderr).toContain("guard-git-drift: guard-git/ is not the tree of");
  });

  it("[REPO-006] fails when a file was added under guard-git/", () => {
    const up = upstream();
    const dir = host(up.url, "v0.1.0");
    commit(dir, "guard-git/extra.mjs", "extra\n");
    expect(drift(dir, up.url).status).not.toBe(0);
  });

  it("[REPO-006] fails when the squashed upstream commit is not reachable from a v* tag", () => {
    const up = upstream();
    git(up.dir, "checkout", "-q", "-b", "dev");
    commit(up.dir, "guard.mjs", "untagged\n");
    const dir = host(up.url, "dev");
    const r = drift(dir, up.url);
    expect(r.status).not.toBe(0);
    expect(r.stderr).toContain("is not reachable from a v* tag");
  });

  it("[REPO-006] fails when no commit has a git-subtree-dir: guard-git trailer", () => {
    const up = upstream();
    const dir = tempDir("guard-git-host-");
    git(dir, "init", "-q", "-b", "main");
    commit(dir, "guard-git/guard.mjs", "one\n");
    const r = drift(dir, up.url);
    expect(r.status).not.toBe(0);
    expect(r.stderr).toContain("no commit has git-subtree-dir: guard-git");
  });

  it("[REPO-006] fails when the subtree commit has no git-subtree-split trailer", () => {
    const up = upstream();
    const dir = tempDir("guard-git-host-");
    git(dir, "init", "-q", "-b", "main");
    commit(dir, "guard-git/guard.mjs", "one\n");
    git(dir, "commit", "-q", "--allow-empty", "-m", "Squashed\n\ngit-subtree-dir: guard-git\n");
    const r = drift(dir, up.url);
    expect(r.status).not.toBe(0);
    expect(r.stderr).toContain("has no git-subtree-split trailer");
  });

  it("[REPO-006] fails when the remote can't be reached", () => {
    const up = upstream();
    const dir = host(up.url, "v0.1.0");
    const r = drift(dir, `file://${join(dir, "no-such-repository")}`);
    expect(r.status).not.toBe(0);
    expect(r.stderr).toContain("guard-git-drift: ");
  });

  it("[REPO-006] defaults to the goodmustache/guard-git remote", () => {
    expect(DEFAULT_REMOTE).toBe("https://github.com/goodmustache/guard-git");
  });
});
