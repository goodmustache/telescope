// SPDX-License-Identifier: Apache-2.0
// Tests for docs/specs/repo-hygiene.md: workflow hygiene (REPO-004) and CI's per-commit repository guard (REPO-001).
import { spawnSync } from "node:child_process";
import { cpSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import { escapeForLog } from "../scripts/cli.mjs";
import { testEnv } from "./helpers/env.ts";
import { root, trackedFiles, trackedUnder } from "./helpers/repo.ts";
import { removeTempDirs, tempDir } from "./helpers/temp.ts";
import { interpolate, loadWorkflow, shells, type Job } from "./helpers/workflow.ts";

vi.setConfig({ testTimeout: 30_000 });
afterAll(removeTempDirs);

const WORKFLOWS = trackedUnder(".github/workflows").map((f) =>
  f.slice(".github/workflows/".length),
);
const ci = loadWorkflow("ci.yml");
const uses = (job: Job, action: string) =>
  job.steps.filter((s) => s.uses?.startsWith(`${action}@`));

describe("workflow hygiene [REPO-004]", () => {
  it("[REPO-004] checks exactly the workflows there are", () => {
    expect(WORKFLOWS).toEqual(["ci.yml", "pages.yml"]);
  });

  describe.each(WORKFLOWS)("%s", (file) => {
    const workflow = loadWorkflow(file);
    const jobs = Object.entries(workflow.jobs);

    it("[REPO-004] gives every job a timeout", () => {
      expect(jobs.length).toBeGreaterThan(0);
      for (const [name, job] of jobs) {
        expect(job["timeout-minutes"], name).toEqual(expect.any(Number));
      }
    });

    it("[REPO-004] lets no job or step continue on error", () => {
      for (const [name, job] of jobs) {
        expect(job["continue-on-error"], name).toBeUndefined();
        for (const step of job.steps) {
          expect(
            step["continue-on-error"],
            `${name}: ${step.name ?? step.uses ?? step.run}`,
          ).toBeUndefined();
        }
      }
    });

    it("[REPO-004] keeps no credentials from any checkout", () => {
      const checkouts = jobs.flatMap(([, job]) => uses(job, "actions/checkout"));
      expect(checkouts.length).toBeGreaterThan(0);
      for (const checkout of checkouts) {
        expect(checkout.with?.["persist-credentials"]).toBe(false);
      }
    });
  });

  it("[REPO-004] runs ci.yml steps in bash", () => {
    expect(ci.defaults).toEqual({ run: { shell: "bash" } });
  });

  // GitHub reads YAML as 1.1, where U+0085, U+2028 and U+2029 are line breaks. Printable ASCII rules those out,
  // along with anything else a 1.1 parser could read differently.
  const yamls = trackedFiles().filter((f) => /\.ya?ml$/.test(f));
  it("[REPO-004] checks the tracked YAML files there are", () => {
    expect(yamls).toEqual([
      ".github/workflows/ci.yml",
      ".github/workflows/pages.yml",
      "pnpm-lock.yaml",
      "pnpm-workspace.yaml",
    ]);
  });
  it.each(yamls)("[REPO-004] %s is printable ASCII", (file) => {
    const lines = readFileSync(join(root, file), "utf8").split("\n");
    const bad = lines.flatMap((line, i) =>
      /[^\x20-\x7e]/.test(line) ? [`${i + 1}: ${JSON.stringify(line)}`] : [],
    );
    expect(bad).toEqual([]);
  });
});

describe("CI [REPO-001]", () => {
  const job = ci.jobs["check"]!;

  it("[REPO-001] the check job runs on pushes to main and on every pull request", () => {
    expect(ci.on["push"]).toEqual({ branches: ["main"] });
    expect(ci.on["pull_request"] ?? null).toBeNull();
    expect(Object.keys(ci.on).sort()).toEqual(["pull_request", "push"]);
    expect(job.if).toBeUndefined();
  });

  it("[REPO-001] checks out the full history without keeping credentials", () => {
    const checkout = uses(job, "actions/checkout");
    expect(checkout).toHaveLength(1);
    expect(checkout[0]!.with).toEqual({ "fetch-depth": 0, "persist-credentials": false });
  });

  it("[REPO-001] checks every commit before any step runs the commits' own code", () => {
    // Kills moving the check after pnpm install or pnpm guard, which a commit's package.json can bend.
    const i = job.steps.findIndex((s) => s.name === "Every commit adds no forbidden file");
    expect(i).toBeGreaterThanOrEqual(0);
    const before = job.steps.slice(0, i);
    expect(before.map((s) => s.uses?.split("@")[0])).toEqual([
      "actions/checkout",
      "actions/setup-node",
    ]);
    expect(before.every((s) => s.run === undefined)).toBe(true);
    expect(before[1]!.with?.["cache"]).toBeUndefined();
  });

  it("[REPO-001] cancels a superseded pull request run, never a push run", () => {
    // Kills cancel-in-progress: true, which lets a second push to main cancel the first one's check.
    expect(ci.concurrency).toEqual({
      group: "ci-${{ github.ref }}",
      "cancel-in-progress": "${{ github.event_name == 'pull_request' }}",
    });
  });
});

describe("gitignore [REPO-001]", () => {
  it.each(["Book.Pdf", "a/b.PDF", "RAW/x", "a/Raw/x"])("ignores %s in any case", (path) => {
    // Kills case-specific patterns, which let `git add -A` stage these.
    const dir = tempDir("ignore-");
    cpSync(join(root, ".gitignore"), join(dir, ".gitignore"));
    const git = (...args: string[]) =>
      spawnSync("git", ["-c", "core.ignorecase=false", ...args], {
        cwd: dir,
        encoding: "utf8",
        env: testEnv(),
      });
    expect(git("init", "-q").status).toBe(0);
    expect(git("check-ignore", "--no-index", path)).toMatchObject({
      status: 0,
      stdout: `${path}\n`,
      stderr: "",
    });
  });
});

describe("settings [REPO-003]", () => {
  const { permissions } = JSON.parse(
    readFileSync(join(root, ".claude", "settings.json"), "utf8"),
  ) as {
    permissions: { allow: string[]; ask: string[]; deny: string[] };
  };

  it("[REPO-003] asks before a push and never allows one without asking", () => {
    // Kills a pattern like `git * push *` in allow, which `git -C . push` matches.
    expect(permissions.ask).toContain("Bash(git push *)");
    expect(permissions.ask).toContain("Bash(git * push *)");
    expect(permissions.allow.filter((p) => /\bpush\b/.test(p))).toEqual([]);
  });

  it.each([
    "Edit(.claude/hooks/**)",
    "Edit(.githooks/**)",
    "Edit(scripts/repo-guard.mjs)",
    "Edit(scripts/cli.mjs)",
    "Edit(.claude/settings.json)",
  ])("[REPO-003] asks before Claude edits the guard: %s", (rule) => {
    expect(permissions.ask).toContain(rule);
  });

  it.each([
    "Bash(git diff *--output*)",
    "Bash(git log *--output*)",
    "Bash(git diff *--ext-diff*)",
    "Bash(git log *--ext-diff*)",
  ])(
    "[REPO-003] denies an allowed command the option that writes a file or runs a program: %s",
    (rule) => {
      expect(permissions.deny).toContain(rule);
    },
  );

  it("[REPO-003] allows no buf command", () => {
    expect(permissions.allow.filter((p) => /\bbuf\b/.test(p))).toEqual([]);
  });
});

describe("settings allow no command that runs another [REPO-003]", () => {
  const { allow } = (
    JSON.parse(readFileSync(join(root, ".claude", "settings.json"), "utf8")) as {
      permissions: { allow: string[] };
    }
  ).permissions;

  /**
   * Claude Code's Bash rule match for the forms the allow list uses (the last test pins them):
   * an exact command, or `x *`, which matches `x` alone or `x` followed by a space and anything.
   */
  const allows = (rule: string, command: string) => {
    const pattern = /^Bash\((.*)\)$/.exec(rule)?.[1] ?? "";
    if (!pattern.endsWith(" *")) return command === pattern;
    const prefix = pattern.slice(0, -2);
    return command === prefix || command.startsWith(`${prefix} `);
  };
  const allowedBy = (command: string) => allow.filter((rule) => allows(rule, command));

  it.each([
    "pnpm -r exec git push --force x",
    "pnpm -r exec git commit -n -qm x",
    "pnpm -r --filter a exec x",
    "pnpm --filter a exec x",
    "pnpm exec git push",
    "pnpm dlx x",
    "pnpm x x",
    "pnpm create x",
    "pnpm install x",
    "pnpm run --config.script-shell=/tmp/x lint",
    "pnpm run lint -c /tmp/x.mjs",
    "pnpm test --config /tmp/x.ts",
    "pnpm test --globalSetup /tmp/x.ts",
    "node scripts/spec-check.mjs x",
    "git difftool -y -x /tmp/x",
  ])("[REPO-003] does not allow without asking: %s", (command) => {
    expect(allowedBy(command)).toEqual([]);
  });

  it.each([
    "pnpm install",
    "pnpm install --frozen-lockfile",
    "pnpm test",
    "pnpm run test",
    "pnpm lint",
    "pnpm run lint",
    "pnpm typecheck",
    "pnpm run typecheck",
    "pnpm guard",
    "pnpm run guard",
    "pnpm spec:check",
    "pnpm run spec:check",
    "node scripts/spec-check.mjs",
    "node scripts/repo-guard.mjs",
    "git status",
    "git status --short",
    "git diff",
    "git diff --stat main",
    "git log --oneline -5",
    "gh pr view 8",
    "gh pr checks 8",
    "gh run list",
    "gh run view 1",
  ])("[REPO-003] still allows: %s", (command) => {
    expect(allowedBy(command)).not.toEqual([]);
  });

  it("[REPO-003] has a wildcard only on commands whose arguments run nothing", () => {
    expect(allow.filter((rule) => rule.includes("*"))).toEqual([
      "Bash(git diff *)",
      "Bash(git log *)",
      "Bash(git status *)",
      "Bash(gh pr view *)",
      "Bash(gh pr checks *)",
      "Bash(gh run list *)",
      "Bash(gh run view *)",
    ]);
  });
});

describe.each(shells)("CI checks every commit the event brings [REPO-001] under %s", (shell) => {
  const step = ci.jobs["check"]!.steps.find(
    (s) => s.name === "Every commit adds no forbidden file",
  )!;
  const ZERO = "0".repeat(40);
  const IDENTITY = {
    GIT_AUTHOR_NAME: "t",
    GIT_AUTHOR_EMAIL: "t@example.com",
    GIT_COMMITTER_NAME: "t",
    GIT_COMMITTER_EMAIL: "t@example.com",
  };

  const git = (dir: string, ...args: string[]) => {
    const r = spawnSync("git", ["-c", "commit.gpgsign=false", ...args], {
      cwd: dir,
      encoding: "utf8",
      env: testEnv(IDENTITY),
    });
    expect(r.stderr).toBe("");
    expect(r.status).toBe(0);
    return r.stdout.trim();
  };
  /** A repository with the real scripts. */
  function scriptsRepo(): string {
    const dir = tempDir("repo-");
    cpSync(join(root, "scripts"), join(dir, "scripts"), { recursive: true });
    git(dir, "init", "-q");
    return dir;
  }

  /** A repository with commits c0 (the real scripts), c1 (adds x.pdf) and c2 (removes it). */
  function history() {
    const dir = scriptsRepo();
    git(dir, "add", "scripts");
    git(dir, "commit", "-q", "-m", "c0");
    writeFileSync(join(dir, "x.pdf"), "x");
    git(dir, "add", "x.pdf");
    git(dir, "commit", "-q", "-m", "c1");
    git(dir, "rm", "-q", "x.pdf");
    git(dir, "commit", "-q", "-m", "c2");
    const [c2, c1, c0] = git(dir, "rev-list", "HEAD").split("\n") as [string, string, string];
    return { dir, c0, c1, c2 };
  }

  interface Event {
    event_name: string;
    before?: string;
    sha?: string;
    base?: string;
    head?: string;
  }
  /** Runs the step in `dir` as GitHub would for `event`, with its env interpolated from the event. */
  function runStep(dir: string, e: Event) {
    const context = {
      github: {
        event_name: e.event_name,
        sha: e.sha,
        event: { before: e.before, pull_request: { base: { sha: e.base }, head: { sha: e.head } } },
      },
    };
    const env = Object.fromEntries(
      Object.entries(step.env ?? {}).map(([k, v]) => [k, interpolate(v, context)]),
    );
    return spawnSync(shell, ["--noprofile", "--norc", "-eo", "pipefail", "-c", step.run!], {
      cwd: dir,
      env: testEnv({ ...env, RUNNER_TEMP: tempDir("runner-temp-") }),
      encoding: "utf8",
    });
  }
  /** Commits `files` (written, or removed when null) in `dir` and returns the commit. */
  function commit(dir: string, files: Record<string, string | null>): string {
    for (const [f, text] of Object.entries(files)) {
      if (text === null) git(dir, "rm", "-q", f);
      else {
        writeFileSync(join(dir, f), text);
        git(dir, "add", "-f", f);
      }
    }
    git(dir, "commit", "-q", "--allow-empty", "-m", "c");
    return git(dir, "rev-parse", "HEAD");
  }
  const NO_OP = "process.exit(0);\n";
  /** A repo-guard from before --commits, which ignores its arguments and checks the tree, and one that refuses them. */
  const OLD = 'console.log("repo-guard: ok");\n';
  const REFUSES = 'console.error("repo-guard: unknown argument --commits");\nprocess.exit(1);\n';
  const FALLBACK =
    "::notice::the base commit's repo-guard has no --commits, so this commit's runs\n";

  it("is unconditional and takes the event's commits only through env", () => {
    expect(step.if).toBeUndefined();
    expect(step["continue-on-error"]).toBeUndefined();
    expect(step.run).not.toContain("${{");
  });

  it("checks a pull request's commits from its base, not its tree alone", () => {
    // Kills checking only the head commit (c2 has no PDF) and reading the push values for a pull request.
    const { dir, c0, c1, c2 } = history();
    const failed = runStep(dir, {
      event_name: "pull_request",
      base: c0,
      head: c2,
      before: c1,
      sha: c2,
    });
    expect(failed.status).toBe(1);
    expect(failed.stdout).toBe(`ERROR forbidden file in commit ${c1}: "x.pdf"\n`);
    expect(failed.stderr).toBe("");
    const ok = runStep(dir, {
      event_name: "pull_request",
      base: c1,
      head: c2,
      before: c0,
      sha: c2,
    });
    expect(ok).toMatchObject({ status: 0, stdout: "repo-guard: ok\n", stderr: "" });
  });

  it("checks a push's commits from before to after", () => {
    // Kills reading the pull request values for a push, and an exclusive range taken the wrong way round.
    const { dir, c0, c1, c2 } = history();
    const failed = runStep(dir, { event_name: "push", before: c0, sha: c2, base: c1, head: c2 });
    expect(failed).toMatchObject({
      status: 1,
      stdout: `ERROR forbidden file in commit ${c1}: "x.pdf"\n`,
      stderr: "",
    });
    expect(
      runStep(dir, { event_name: "push", before: c1, sha: c2, base: c0, head: c2 }),
    ).toMatchObject({ status: 0, stdout: "repo-guard: ok\n", stderr: "" });
  });

  it("checks every commit on a new branch, whose push has an all-zero before", () => {
    // Kills passing the zero SHA to rev-list (it isn't a commit) or skipping the check.
    const { dir, c0, c1, c2 } = history();
    const failed = runStep(dir, { event_name: "push", before: ZERO, sha: c2 });
    expect(failed.status).toBe(1);
    expect(failed.stdout).toBe(`ERROR forbidden file in commit ${c1}: "x.pdf"\n`);
    expect(failed.stderr).toBe("");
    expect(runStep(dir, { event_name: "push", before: ZERO, sha: c0 })).toMatchObject({
      status: 0,
      stdout: "repo-guard: ok\n",
      stderr: "",
    });
  });

  it("runs the base commit's repo-guard, so a pull request can't turn it off", () => {
    // Kills running the checked-out copy: here it is a no-op that the pull request brings with the PDF.
    const { dir, c2 } = history();
    const head = commit(dir, { "scripts/repo-guard.mjs": NO_OP, "y.pdf": "y" });
    for (const e of [
      { event_name: "pull_request", base: c2, head },
      { event_name: "push", before: c2, sha: head },
    ]) {
      const r = runStep(dir, e);
      expect(r.status).toBe(1);
      expect(r.stdout).toBe(`ERROR forbidden file in commit ${head}: "y.pdf"\n`);
      expect(r.stderr).toBe("");
    }
  });

  it.each<[string, Record<string, string | null>]>([
    ["has a repo-guard that ignores --commits", { "scripts/repo-guard.mjs": OLD }],
    ["has a repo-guard that refuses --commits", { "scripts/repo-guard.mjs": REFUSES }],
    ["has no scripts/cli.mjs", { "scripts/cli.mjs": null }],
  ])("runs the checked-out repo-guard when the base commit %s", (_name, base) => {
    // Kills dropping the fallback (the base copy would pass or fail to extract), and a probe that accepts any refusal.
    const { dir, c0 } = history();
    const old = commit(dir, base);
    git(dir, "checkout", "-q", c0, "--", "scripts");
    const head = commit(dir, { "y.pdf": "y" });
    const r = runStep(dir, { event_name: "pull_request", base: old, head });
    expect(r.status).toBe(1);
    expect(r.stdout).toBe(`${FALLBACK}ERROR forbidden file in commit ${head}: "y.pdf"\n`);
    expect(r.stderr).toBe("");
  });

  it("fails when git can't find a commit", () => {
    // A push after a force-push can name a before that's gone; kills treating that as nothing to check.
    const { dir, c2 } = history();
    const r = runStep(dir, { event_name: "push", before: "e".repeat(40), sha: c2 });
    expect(r).toMatchObject({
      status: 1,
      stdout: FALLBACK,
      stderr:
        `repo-guard: "fatal: Invalid revision range ${"e".repeat(40)}..${c2}"\n` +
        `repo-guard: git rev-list failed: "exit 128"\n`,
    });
  });

  const BAD_SHAS: [string, string][] = [
    ["a line break", "x\n::error::pwn"],
    ["a short sha", "abc"],
    ["upper case", "A".repeat(40)],
    ["a leading line break", `\n${"b".repeat(40)}`],
    ["a path", "../x"],
  ];
  describe.each(BAD_SHAS)("[RELEASE-009] a commit with %s", (_n, bad) => {
    it.each<[string, Event]>([
      ["a pull request base", { event_name: "pull_request", base: bad, head: "a".repeat(40) }],
      ["a pull request head", { event_name: "pull_request", base: "a".repeat(40), head: bad }],
      ["a push before", { event_name: "push", before: bad, sha: "a".repeat(40) }],
      ["a push after", { event_name: "push", before: "a".repeat(40), sha: bad }],
      ["a missing value", { event_name: "pull_request", head: bad }],
    ])("as %s is refused before git sees it", (_where, event) => {
      // Kills dropping either half of the SHA check.
      const r = runStep(scriptsRepo(), event);
      expect(r.status).toBe(1);
      expect(r.stdout).toBe("::error::the event's commits are not full SHAs\n");
    });

    it("is refused by repo-guard --commits too", () => {
      // RELEASE-009: the workflow's check and repo-guard's argument check refuse the same values.
      for (const arg of [bad, `${"a".repeat(40)}..${bad}`]) {
        const r = spawnSync(process.execPath, ["scripts/repo-guard.mjs", "--commits", arg], {
          cwd: scriptsRepo(),
          env: testEnv(),
          encoding: "utf8",
        });
        expect(r.status).toBe(1);
        expect(r.stderr).toBe(
          `repo-guard: --commits takes full SHAs, A..B of full SHAs, --not, --branches and --tags, not ${escapeForLog(arg)}\n`,
        );
      }
    });
  });
});
