// SPDX-License-Identifier: Apache-2.0
// Tests for docs/specs/repo-hygiene.md: what repo-guard.mjs checks in each mode (REPO-001, REPO-010, REPO-011).
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, writeFileSync } from "node:fs";
import { delimiter, join } from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import { escapeForLog } from "../scripts/cli.mjs";
import { testEnv } from "./helpers/env.ts";
import { gitWrapper } from "./helpers/git-wrapper.ts";
import { root } from "./helpers/repo.ts";
import { removeTempDirs, tempDir } from "./helpers/temp.ts";

// Tests here start processes, which can take seconds on a slow CI runner.
vi.setConfig({ testTimeout: 30_000 });

afterAll(removeTempDirs);

const IDENTITY = {
  GIT_AUTHOR_NAME: "t",
  GIT_AUTHOR_EMAIL: "t@example.com",
  GIT_COMMITTER_NAME: "t",
  GIT_COMMITTER_EMAIL: "t@example.com",
};

/** Runs `script` in `cwd` with git's hooks and global configuration off. */
function sh(cwd: string, script: string) {
  return spawnSync("sh", ["-c", script], {
    cwd,
    env: testEnv(IDENTITY),
    encoding: "utf8",
  });
}

/** Runs repo-guard with `args` in `cwd`. */
function guard(cwd: string, ...args: string[]) {
  return guardWith(cwd, {}, ...args);
}

/** Runs repo-guard with `args` in `cwd`, with `vars` added to its environment. */
function guardWith(
  cwd: string,
  vars: Record<string, string>,
  ...args: string[]
) {
  return spawnSync(
    process.execPath,
    ["--no-env-file", join(root, "scripts", "repo-guard.mjs"), ...args],
    {
      cwd,
      env: testEnv(vars),
      encoding: "utf8",
      timeout: 20000,
    },
  );
}

/** A repository on `main` with one commit, and `side` for the test to commit on. */
function repo(): string {
  const dir = tempDir("repo-guard-");
  expect(
    sh(
      dir,
      "git init -q -b main && echo a > a.txt && git add . && git commit -qm a",
    ),
  ).toMatchObject({
    status: 0,
  });
  return dir;
}

const head = (dir: string) => sh(dir, "git rev-parse HEAD").stdout.trim();

describe("repo-guard --commits [REPO-001]", () => {
  it("[REPO-001] fails for a root commit that adds a PDF", () => {
    const dir = tempDir("repo-guard-");
    writeFileSync(join(dir, "x.pdf"), "");
    expect(
      sh(dir, "git init -q -b main && git add -f x.pdf && git commit -qm x"),
    ).toMatchObject({
      status: 0,
    });
    const sha = head(dir);
    const r = guard(dir, "--commits", sha);
    expect(r.status, r.stderr).toBe(1);
    expect(r.stdout).toBe(`ERROR forbidden file in commit ${sha}: "x.pdf"\n`);
  });

  it("[REPO-001] fails for a merge whose result adds a PDF against one parent", () => {
    const dir = repo();
    expect(
      sh(
        dir,
        "git checkout -q -b side && echo y > y.pdf && git add -f y.pdf && git commit -qm y" +
          " && git checkout -q main && echo b >> a.txt && git commit -qam b && git merge -q --no-edit side",
      ),
    ).toMatchObject({ status: 0 });
    const merge = head(dir);
    const base = sh(dir, "git rev-parse HEAD~1").stdout.trim();
    const r = guard(dir, "--commits", `${base}..${merge}`);
    expect(r.status, r.stderr).toBe(1);
    const side = sh(dir, "git rev-parse side").stdout.trim();
    expect(r.stdout).toBe(
      `ERROR forbidden file in commit ${merge}: "y.pdf"\nERROR forbidden file in commit ${side}: "y.pdf"\n`,
    );
    expect(r.stderr).toBe("");
  });

  it("[REPO-001] passes for commits that add no forbidden path", () => {
    const dir = repo();
    const r = guard(dir, "--commits", head(dir));
    expect(r).toMatchObject({ status: 0, stdout: "repo-guard: ok\n" });
  });

  it.each([[["--commits"]], [["--commits", "--not", "--branches"]]])(
    "[REPO-001] refuses --commits without a commit with exactly the message CI probes for %j",
    (args) => {
      const r = guard(repo(), ...args);
      expect(r.status).toBe(1);
      expect(r.stderr).toBe("repo-guard: --commits needs a commit\n");
    },
  );

  it.each(["main", "HEAD", "-n1", "--all"])(
    "[REPO-001] refuses the revision %s",
    (arg) => {
      const r = guard(repo(), "--commits", arg);
      expect(r.status).toBe(1);
      expect(r.stderr).toBe(
        `repo-guard: --commits takes full SHAs, A..B of full SHAs, --not, --branches and --tags, not ${escapeForLog(arg)}\n`,
      );
    },
  );

  it.each([
    [["--bogus"], "--bogus"],
    [["--staged", "x"], "x"],
    [["x"], "x"],
  ])("[REPO-001] refuses the arguments %j", (args, named) => {
    const r = guard(repo(), ...args);
    expect(r.status).toBe(1);
    expect(r.stdout).toBe("");
    expect(r.stderr).toBe(
      `repo-guard: unknown argument ${escapeForLog(named)}\n`,
    );
  });
});

describe("repo-guard forbidden paths [REPO-001]", () => {
  it.each(["X.PDF", "a/b.Pdf", "Raw/y.json", "sub/RAW/y.json"])(
    "[REPO-001] refuses %s, in any case",
    (path) => {
      const dir = repo();
      expect(
        sh(
          dir,
          `mkdir -p "$(dirname ${path})" && echo x > ${path} && git add -f ${path}`,
        ),
      ).toMatchObject({ status: 0 });
      const r = guard(dir, "--staged");
      expect(r.status, r.stderr).toBe(1);
      expect(r.stdout).toBe(
        `ERROR forbidden file is staged: ${escapeForLog(path)}\n`,
      );
    },
  );

  it.each(["raw.json", "rawer/y.json", "x.pdfs", "pdf"])(
    "[REPO-001] allows %s",
    (path) => {
      const dir = repo();
      expect(
        sh(
          dir,
          `mkdir -p "$(dirname ${path})" && echo x > ${path} && git add -f ${path}`,
        ),
      ).toMatchObject({ status: 0 });
      expect(guard(dir, "--staged")).toMatchObject({
        status: 0,
        stdout: "repo-guard: ok\n",
      });
    },
  );
});

describe("repo-guard --staged in a hook's environment [REPO-010]", () => {
  it("[REPO-010] checks the index named by GIT_INDEX_FILE, not the repository's own", () => {
    const dir = repo();
    const alt = join(dir, ".git", "alt-index");
    expect(
      sh(
        dir,
        `echo x > x.pdf && GIT_INDEX_FILE=${alt} git read-tree HEAD && GIT_INDEX_FILE=${alt} git add -f x.pdf`,
      ),
    ).toMatchObject({ status: 0 });
    expect(guard(dir, "--staged")).toMatchObject({
      status: 0,
      stdout: "repo-guard: ok\n",
    });
    const r = guardWith(dir, { GIT_INDEX_FILE: alt }, "--staged");
    expect(r.status, r.stderr).toBe(1);
    expect(r.stdout).toBe('ERROR forbidden file is staged: "x.pdf"\n');
  });

  it("[REPO-010] finds the repository through GIT_DIR and GIT_WORK_TREE from outside it", () => {
    const dir = repo();
    expect(sh(dir, "echo x > x.pdf && git add -f x.pdf")).toMatchObject({
      status: 0,
    });
    const r = guardWith(
      tempDir("repo-guard-"),
      { GIT_DIR: join(dir, ".git"), GIT_WORK_TREE: dir },
      "--staged",
    );
    expect(r.status, r.stderr).toBe(1);
    expect(r.stdout).toBe('ERROR forbidden file is staged: "x.pdf"\n');
  });

  it("[REPO-001] [REPO-010] [RELEASE-017] gives each git call exactly PATH, HOME, the GIT_DIR, GIT_INDEX_FILE and GIT_WORK_TREE it was given, and GIT_NO_REPLACE_OBJECTS", () => {
    // Kills passing git the whole environment: SECRET and the test's git configuration variables must not reach it.
    const dir = repo();
    expect(sh(dir, "echo x > notes.txt && git add notes.txt")).toMatchObject({
      status: 0,
    });
    const w = gitWrapper();
    const env = (extra: Record<string, string> = {}) => ({
      PATH: `${w.bin}${delimiter}${process.env["PATH"] ?? ""}`,
      HOME: tempDir("repo-guard-home-"),
      SECRET: "s",
      ...extra,
    });
    // The tree check: the temporary repository has no legal files, so it fails on those alone.
    expect(guardWith(dir, env())).toMatchObject({ status: 1, stderr: "" });
    const tree = w.calls();
    expect(tree.map((c) => c.argv[0])).toContain("ls-files");
    expect(tree.map((c) => c.env)).toEqual(
      tree.map(() => ["GIT_NO_REPLACE_OBJECTS", "HOME", "PATH"]),
    );
    const hook = {
      GIT_DIR: join(dir, ".git"),
      GIT_INDEX_FILE: join(dir, ".git", "index"),
      GIT_WORK_TREE: dir,
    };
    expect(
      guardWith(tempDir("repo-guard-elsewhere-"), env(hook), "--staged"),
    ).toMatchObject({
      status: 0,
      stdout: "repo-guard: ok\n",
      stderr: "",
    });
    const withHook = w.calls().slice(tree.length);
    expect(withHook.length).toBeGreaterThan(0);
    expect(withHook.map((c) => c.env)).toEqual(
      withHook.map(() => [
        "GIT_DIR",
        "GIT_INDEX_FILE",
        "GIT_NO_REPLACE_OBJECTS",
        "GIT_WORK_TREE",
        "HOME",
        "PATH",
      ]),
    );
    expect(guardWith(dir, env(), "--staged")).toMatchObject({
      status: 0,
      stdout: "repo-guard: ok\n",
      stderr: "",
    });
    expect(guardWith(dir, env(), "--commits", head(dir))).toMatchObject({
      status: 0,
      stdout: "repo-guard: ok\n",
      stderr: "",
    });
    const plain = w.calls().slice(tree.length + withHook.length);
    expect(plain.map((c) => c.argv[0])).toEqual(
      expect.arrayContaining(["diff", "rev-list"]),
    );
    expect(plain.map((c) => c.env)).toEqual(
      plain.map(() => ["GIT_NO_REPLACE_OBJECTS", "HOME", "PATH"]),
    );
  });
});

describe("repo-guard with no arguments, the tracked check [REPO-001]", () => {
  it("[REPO-001] reads paths relative to the directory it runs in within GIT_WORK_TREE", () => {
    const dir = repo();
    expect(
      sh(
        dir,
        "mkdir sub && echo x > sub/y.pdf && echo x > x.pdf && git add -f sub/y.pdf x.pdf",
      ),
    ).toMatchObject({ status: 0 });
    // The git dir lives outside the work tree, so repo-guard finds the repository only through GIT_DIR.
    const gitDir = join(tempDir("repo-guard-gitdir-"), "repo.git");
    expect(sh(dir, `mv .git '${gitDir}'`)).toMatchObject({ status: 0 });
    const r = guardWith(join(dir, "sub"), {
      GIT_DIR: gitDir,
      GIT_WORK_TREE: dir,
    });
    expect(r.status, r.stderr).toBe(1);
    // The temporary repository has no legal files, so the legal checks fail too.
    expect(r.stdout).toBe(
      [
        'ERROR forbidden file is tracked: "y.pdf"',
        'ERROR missing required file: "LICENSE"',
        'ERROR missing required file: "NOTICE"',
        'ERROR missing required file: "LEGAL.md"',
        "",
      ].join("\n"),
    );
  });
});

describe("repo-guard without a working guard-git/ [REPO-011]", () => {
  /** A repository with a copy of scripts/ and the guard-git/ files named in `files` (name -> text; `null` copies the real file). */
  function hostWithout(files: Record<string, string | null>): string {
    const dir = tempDir("repo-guard-no-guard-git-");
    expect(sh(dir, "git init -q").status).toBe(0);
    cpSync(join(root, "scripts"), join(dir, "scripts"), { recursive: true });
    for (const [name, text] of Object.entries(files)) {
      mkdirSync(join(dir, "guard-git"), { recursive: true });
      if (text === null)
        cpSync(join(root, "guard-git", name), join(dir, "guard-git", name));
      else writeFileSync(join(dir, "guard-git", name), text);
    }
    return dir;
  }

  /** Runs the copy's repo-guard with `--staged` in `dir`. */
  const guardCopy = (dir: string) =>
    spawnSync(
      process.execPath,
      ["--no-env-file", join(dir, "scripts", "repo-guard.mjs"), "--staged"],
      {
        cwd: dir,
        env: testEnv(),
        encoding: "utf8",
        timeout: 20000,
      },
    );

  it("[REPO-011] prints one line and fails when guard-git/ is missing", () => {
    const r = guardCopy(hostWithout({}));
    expect(r.status).toBe(1);
    expect(r.stdout).toBe("");
    expect(r.stderr).toMatch(
      /^repo-guard: guard-git\/ is missing or incomplete: [ -~]+\n$/,
    );
  });

  it("[REPO-011] prints one line and fails when guard-git/forbidden.mjs throws", () => {
    const dir = hostWithout({
      "forbidden.mjs":
        'throw new Error("boom\\nsecond\\u00e9 ##[warning]x");\n',
    });
    const r = guardCopy(dir);
    expect(r.status).toBe(1);
    expect(r.stdout).toBe("");
    expect(r.stderr).toBe(
      "repo-guard: guard-git/ is missing or incomplete: boom?second?? ??[warning]x\n",
    );
  });

  it("[REPO-011] prints one line and fails when guard-git/forbidden.mjs has no forbidden export", () => {
    const r = guardCopy(
      hostWithout({
        "forbidden.mjs": "export const other = 1;\n",
        "log.mjs": null,
      }),
    );
    expect(r.status).toBe(1);
    expect(r.stdout).toBe("");
    expect(r.stderr).toBe(
      "repo-guard: guard-git/ is missing or incomplete: guard-git/forbidden.mjs has no forbidden export\n",
    );
  });

  it("[REPO-011] prints one line and fails when guard-git/log.mjs is missing", () => {
    const r = guardCopy(hostWithout({ "forbidden.mjs": null }));
    expect(r.status).toBe(1);
    expect(r.stdout).toBe("");
    expect(r.stderr).toMatch(
      /^repo-guard: guard-git\/ is missing or incomplete: [ -~]+\n$/,
    );
  });

  it("[REPO-011] runs normally when guard-git/ is complete", () => {
    const dir = hostWithout({ "forbidden.mjs": null, "log.mjs": null });
    const r = guardCopy(dir);
    expect(r).toMatchObject({
      status: 0,
      stdout: "repo-guard: ok\n",
      stderr: "",
    });
  });
});
