// SPDX-License-Identifier: Apache-2.0
// Tests for docs/specs/repo-hygiene.md: the hooks are the guard-git subtree, wired into this repository (REPO-003).
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  cpSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { delimiter, dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { testEnv } from "./helpers/env.ts";
import { root } from "./helpers/repo.ts";
import { removeTempDirs, tempDir } from "./helpers/temp.ts";

// Tests here start processes, which can take seconds on a slow CI runner.
vi.setConfig({ testTimeout: 30_000 });

const read = (path: string): string => readFileSync(join(root, path), "utf8");

const settings = JSON.parse(read(".claude/settings.json")) as {
  permissions: { ask: string[] };
  hooks: { PreToolUse: { hooks: { command: string }[] }[] };
};
const PRE_TOOL_USE = settings.hooks.PreToolUse[0]?.hooks[0]?.command ?? "";

/** What the host needs from the working tree for the hooks to run: the subtree's entry points and the host scripts they call. */
const FILES = [
  "guard-git/guard-git.mjs",
  "guard-git/forbidden.mjs",
  "guard-git/log.mjs",
  "guard-git/githooks/pre-commit",
  "guard-git/githooks/reference-transaction",
  "scripts/repo-guard.mjs",
  "scripts/cli.mjs",
  "scripts/setup-claude.sh",
];

function git(
  cwd: string,
  args: string[],
  extra: Record<string, string | undefined> = {},
) {
  return spawnSync("git", args, { cwd, env: testEnv(extra), encoding: "utf8" });
}

/** A repository holding FILES as the working tree has them, committed without hooks, then set up by scripts/setup-claude.sh (its `claude`, `bun` and language server are stubs). */
function setUpHostRepo(): string {
  const dir = tempDir("guard-git-smoke-");
  for (const f of FILES) {
    mkdirSync(join(dir, dirname(f)), { recursive: true });
    copyFileSync(join(root, f), join(dir, f));
    chmodSync(join(dir, f), statSync(join(root, f)).mode);
  }
  writeFileSync(join(dir, "package.json"), "{}\n");
  expect(git(dir, ["init", "-q"]).status).toBe(0);
  for (const [k, v] of [
    ["user.name", "t"],
    ["user.email", "t@example.com"],
    ["commit.gpgsign", "false"],
  ] as const)
    expect(git(dir, ["config", k, v]).status).toBe(0);
  expect(git(dir, ["add", "-A"]).status).toBe(0);
  expect(git(dir, ["commit", "-q", "-m", "host"]).status).toBe(0);
  const stubs = tempDir("guard-git-smoke-stubs-");
  for (const name of ["claude", "typescript-language-server"]) {
    writeFileSync(join(stubs, name), "#!/bin/sh\nexit 0\n");
    chmodSync(join(stubs, name), 0o755);
  }
  writeFileSync(join(stubs, "bun"), '#!/bin/sh\ndirname "$0"\n');
  chmodSync(join(stubs, "bun"), 0o755);
  const setup = spawnSync("bash", [join(dir, "scripts/setup-claude.sh")], {
    cwd: dir,
    env: testEnv({ PATH: `${stubs}${delimiter}${process.env["PATH"]}` }),
    encoding: "utf8",
  });
  expect(setup.status, setup.stderr).toBe(0);
  return dir;
}

/** The repository setUpHostRepo makes, built once; tests only copy it. */
const shared: {
  host: string;
  /** Set once the setup has finished. */
  state?: string[];
} = { host: "" };

/** The refs, config and working tree of the shared repository. */
const sharedState = (): string[] =>
  [
    ["show-ref", "--head"],
    ["config", "--local", "--list"],
    ["status", "--porcelain", "--ignored"],
  ].map((args) => git(shared.host, args).stdout);

beforeAll(() => {
  shared.host = setUpHostRepo();
  shared.state = sharedState();
}, 30_000);

afterAll(() => {
  try {
    if (shared.state)
      expect(sharedState(), "a test wrote to the shared repository").toEqual(
        shared.state,
      );
  } finally {
    removeTempDirs();
  }
});

/** A copy of the set-up host for one test, its index refreshed so that git reads no file in it as modified. */
function hostRepo(): string {
  const dir = tempDir("guard-git-smoke-");
  cpSync(shared.host, dir, { recursive: true });
  expect(git(dir, ["update-index", "--refresh"]).status).toBe(0);
  return dir;
}

/** A commit on top of HEAD that adds `file`, made with plumbing so no hook runs; the branch does not move. */
function commitAdding(dir: string, file: string): string {
  const index = join(tempDir("guard-git-smoke-index-"), "index");
  const env = { GIT_INDEX_FILE: index };
  expect(git(dir, ["read-tree", "HEAD"], env).status).toBe(0);
  const hashed = spawnSync("git", ["hash-object", "-w", "--stdin"], {
    cwd: dir,
    env: testEnv(env),
    input: "%PDF\n",
    encoding: "utf8",
  });
  expect(hashed.status).toBe(0);
  expect(
    git(
      dir,
      [
        "update-index",
        "--add",
        "--cacheinfo",
        `100644,${hashed.stdout.trim()},${file}`,
      ],
      env,
    ).status,
  ).toBe(0);
  const tree = git(dir, ["write-tree"], env).stdout.trim();
  const commit = git(dir, [
    "commit-tree",
    tree,
    "-p",
    "HEAD",
    "-m",
    `add ${file}`,
  ]);
  expect(commit.status, commit.stderr).toBe(0);
  return commit.stdout.trim();
}

function claudeHook(dir: string, command: string) {
  return spawnSync("sh", ["-c", PRE_TOOL_USE], {
    cwd: dir,
    env: testEnv({ HOME: process.env["HOME"], CLAUDE_PROJECT_DIR: dir }),
    input: JSON.stringify({ tool_input: { command } }),
    encoding: "utf8",
  });
}

describe("the host runs guard-git from the subtree", () => {
  it("[REPO-003] [REPO-007] [REPO-008] [REPO-009] [REPO-011] settings, setup and the host scripts name guard-git/", () => {
    expect(PRE_TOOL_USE).toContain(
      '"${CLAUDE_PROJECT_DIR}/guard-git/guard-git.mjs"',
    );
    expect(PRE_TOOL_USE).not.toContain(".claude/hooks/guard-git.mjs");
    expect(settings.permissions.ask).toContain("Edit(guard-git/**)");
    expect(read("scripts/setup-claude.sh")).toContain(
      "config core.hooksPath guard-git/githooks",
    );
    expect(read("scripts/repo-guard.mjs")).toContain(
      'import("../guard-git/forbidden.mjs")',
    );
    expect(read("scripts/cli.mjs")).toContain('from "../guard-git/log.mjs"');
    expect(read("scripts/cli.d.mts")).toContain(
      'from "../guard-git/log.d.mts"',
    );
  });

  it("[REPO-003] a commit that stages a PDF or a raw/ path is refused, and so are the commands that would get around the hooks", () => {
    const dir = hostRepo();
    expect(git(dir, ["config", "--get", "core.hooksPath"]).stdout).toBe(
      "guard-git/githooks\n",
    );
    writeFileSync(join(dir, "x.pdf"), "%PDF\n");
    expect(git(dir, ["add", "-f", "x.pdf"]).status).toBe(0);
    const commit = git(dir, ["commit", "-m", "pdf"]);
    expect(commit.status).not.toBe(0);
    expect(commit.stderr).toBe('ERROR forbidden file is staged: "x.pdf"\n');
    expect(git(dir, ["rm", "-q", "--cached", "x.pdf"]).status).toBe(0);
    mkdirSync(join(dir, "raw"));
    writeFileSync(join(dir, "raw", "y.txt"), "y\n");
    expect(git(dir, ["add", "-f", "raw/y.txt"]).status).toBe(0);
    const raw = git(dir, ["commit", "-m", "raw"]);
    expect(raw.status).not.toBe(0);
    expect(raw.stderr).toBe('ERROR forbidden file is staged: "raw/y.txt"\n');
    expect(git(dir, ["rev-list", "--count", "HEAD"]).stdout).toBe("1\n");
    expect(claudeHook(dir, "git status").status).toBe(0);
  });

  it.each([
    [
      "git add x.pdf",
      'Blocked by guard-git/guard-git.mjs: source PDFs / raw extraction output must never be committed: "x.pdf"\n',
    ],
    [
      "git commit -n -m x",
      "Blocked by guard-git/guard-git.mjs: `git commit --no-verify` and `-n` are not allowed: they skip the pre-commit hook that refuses PDFs and raw/ output.\n",
    ],
  ])("[REPO-003] the Claude hook refuses %j", (command, message) => {
    const result = claudeHook(hostRepo(), command);
    expect(result.status).toBe(2);
    expect(result.stderr).toBe(message);
  });

  it.each([
    ["reset", (bad: string) => ["reset", "-q", "--hard", bad]],
    ["update-ref", (bad: string) => ["update-ref", "HEAD", bad]],
  ])(
    "[REPO-003] a %s to a commit that adds a PDF is refused through the host's repo-guard",
    (_name, argsFor) => {
      const dir = hostRepo();
      const head = git(dir, ["rev-parse", "HEAD"]).stdout.trim();
      const bad = commitAdding(dir, "x.pdf");
      const moved = git(dir, argsFor(bad));
      expect(moved.status).not.toBe(0);
      const lines = moved.stderr.split("\n");
      expect(lines[0]).toBe(`ERROR forbidden file in commit ${bad}: "x.pdf"`);
      expect(
        lines.slice(1).every((l) => l === "" || l.startsWith("fatal: ")),
        moved.stderr,
      ).toBe(true);
      expect(git(dir, ["rev-parse", "HEAD"]).stdout.trim()).toBe(head);
    },
  );

  it("[REPO-003] a branch move to a clean commit is not refused", () => {
    const dir = hostRepo();
    const clean = commitAdding(dir, "x.txt");
    expect(git(dir, ["update-ref", "HEAD", clean]).status).toBe(0);
    expect(git(dir, ["rev-parse", "HEAD"]).stdout.trim()).toBe(clean);
  });

  it("[REPO-003] a package.json script named scripts/repo-guard.mjs does not stand in for the deleted guard", () => {
    const dir = hostRepo();
    writeFileSync(
      join(dir, "package.json"),
      JSON.stringify({ scripts: { "scripts/repo-guard.mjs": "exit 0" } }),
    );
    rmSync(join(dir, "scripts/repo-guard.mjs"));
    writeFileSync(join(dir, "x.pdf"), "%PDF\n");
    expect(git(dir, ["add", "-f", "x.pdf", "package.json"]).status).toBe(0);
    const commit = git(dir, ["commit", "-m", "pdf"]);
    expect(commit.status).not.toBe(0);
    expect(git(dir, ["rev-list", "--count", "HEAD"]).stdout).toBe("1\n");
  });
});
