// SPDX-License-Identifier: Apache-2.0
// Tests for docs/specs/repo-hygiene.md: workflow hygiene (REPO-004) and CI's per-commit repository guard (REPO-001).
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import { escapeForLog } from "../scripts/cli.mjs";
import {
  inspectPreload,
  PLANTED_OPTIONS,
  plantBunConfig,
  TSCONFIGS,
} from "./helpers/bun-stub.ts";
import { testEnv } from "./helpers/env.ts";
import { committedPackageJson } from "./helpers/lock.ts";
import {
  copyGuardGit,
  isSubtree,
  root,
  trackedFiles,
  trackedUnder,
} from "./helpers/repo.ts";
import { removeTempDirs, tempDir } from "./helpers/temp.ts";
import {
  interpolate,
  loadWorkflow,
  shells,
  type Job,
} from "./helpers/workflow.ts";
import {
  BAD_IDS,
  BAD_SHAS,
  BAD_VERSIONS,
  BUILDS,
  GOOD_IDS,
  runJob,
  type Workflow,
} from "./helpers/workflow.ts";

vi.setConfig({ testTimeout: 30_000 });
/** The agents guard-git ships; `.claude/agents/` links to each. */
const sharedAgents = readdirSync(join(root, "guard-git/agents")).sort();

afterAll(removeTempDirs);

const WORKFLOWS = trackedUnder(".github/workflows").map((f) =>
  f.slice(".github/workflows/".length),
);
const ci = loadWorkflow("ci.yml");
const uses = (job: Job, action: string) =>
  job.steps.filter((s) => s.uses?.startsWith(`${action}@`));

describe("workflow hygiene [REPO-004]", () => {
  it("[REPO-004] checks exactly the workflows there are", () => {
    expect(WORKFLOWS).toEqual(["ci.yml", "codeql.yml", "publish.yml"]);
  });

  describe.each(WORKFLOWS)("%s", (file) => {
    const workflow = loadWorkflow(file);
    const jobs = Object.entries(workflow.jobs);

    it("[RELEASE-007] turns off Bun's crash reports for every job with DO_NOT_TRACK at workflow level", () => {
      expect(workflow.env?.["DO_NOT_TRACK"]).toBe("1");
      for (const [name, job] of jobs)
        expect(job.env?.["DO_NOT_TRACK"], name).toBeUndefined();
    });

    it("[REPO-004] gives every job a timeout", () => {
      expect(jobs.length).toBeGreaterThan(0);
      for (const [name, job] of jobs) {
        expect(job["timeout-minutes"], name).toEqual(expect.any(Number));
      }
    });

    it("[REPO-004] keeps no credentials from any checkout", () => {
      const checkouts = jobs.flatMap(([, job]) =>
        uses(job, "actions/checkout"),
      );
      expect(checkouts.length).toBeGreaterThan(0);
      for (const checkout of checkouts) {
        expect(checkout.with?.["persist-credentials"]).toBe(false);
      }
    });
  });

  it("[REPO-004] lets only pruning and the first deploy attempt continue on error, in any workflow", () => {
    // Kills continue-on-error on any other job or step, losing it on the prune, which must not stop the deploy, and
    // losing it on the first deploy attempt, whose failure the retry handles.
    const tolerant = WORKFLOWS.flatMap((file) =>
      Object.entries(loadWorkflow(file).jobs).flatMap(([name, job]) => {
        expect(job, `${file}: ${name}`).not.toHaveProperty("continue-on-error");
        return job.steps
          .filter((s) => "continue-on-error" in s)
          .map((s) => [name, s.name, s["continue-on-error"]]);
      }),
    );
    expect(tolerant).toEqual([
      ["publish-delta", "Prune old assets", true],
      ["deploy", "Deploy", true],
    ]);
  });

  it("[REPO-004] runs ci.yml steps in bash", () => {
    expect(ci.defaults).toEqual({ run: { shell: "bash" } });
  });

  // GitHub reads YAML as 1.1, where U+0085, U+2028 and U+2029 are line breaks. Printable ASCII rules those out,
  // along with anything else a 1.1 parser could read differently.
  const yamls = trackedFiles().filter(
    (f) => /\.ya?ml$/.test(f) && !isSubtree(f),
  );
  it("[REPO-004] checks the tracked YAML files there are", () => {
    expect(yamls).toEqual([
      ".github/dependabot.yml",
      ".github/workflows/ci.yml",
      ".github/workflows/codeql.yml",
      ".github/workflows/publish.yml",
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

  it("[REPO-001] both PDF guards run on a push to main", () => {
    // Kills a condition on either guard step, which would leave a push unchecked.
    const guards = job.steps.filter(
      (s) => s.run?.includes("repo-guard.mjs") || s.run === "bun run guard",
    );
    expect(guards.map((s) => s.name)).toEqual([
      "Every commit adds no forbidden file",
      "Repository guard (no PDFs, legal notices present)",
    ]);
    for (const step of guards) expect(step).not.toHaveProperty("if");
  });

  it("[REPO-001] checks out the full history without keeping credentials", () => {
    const checkout = uses(job, "actions/checkout");
    expect(checkout).toHaveLength(1);
    expect(checkout[0]!.with).toEqual({
      "fetch-depth": 0,
      "persist-credentials": false,
    });
  });

  it("[REPO-001] checks every commit before any step runs the commits' own code", () => {
    // Kills moving the check after the schema install or bun run guard, which a commit's package.json can bend.
    const i = job.steps.findIndex(
      (s) => s.name === "Every commit adds no forbidden file",
    );
    expect(i).toBeGreaterThanOrEqual(0);
    const before = job.steps.slice(0, i);
    expect(before.map((s) => s.uses?.split("@")[0] ?? s.name)).toEqual([
      "actions/checkout",
      "oven-sh/setup-bun",
      "No node",
    ]);
    // No node writes a stub into $RUNNER_TEMP and names it in $GITHUB_PATH: it runs none of the tree's code.
    expect(before.filter((s) => s.run !== undefined)).toEqual([before[2]]);
    expect(before[2]!.run).not.toMatch(/\b(bun|bunx|git|scripts)\b/);
    expect(before[1]!.with?.["cache"]).toBeUndefined();
  });

  it("[REPO-001] cancels a superseded pull request run, never a push run", () => {
    // Kills cancel-in-progress: true, which lets a second push to main cancel the first one's check, and a
    // queue key, which Actions documents only as a literal and rejects as max with cancel-in-progress: true.
    expect(ci.concurrency).toEqual({
      group:
        "ci-${{ github.event_name == 'pull_request' && github.ref || github.run_id }}",
      "cancel-in-progress": "${{ github.event_name == 'pull_request' }}",
    });
  });

  it.each([
    ["push", "refs/heads/main", false, false],
    ["pull_request", "refs/pull/7/merge", true, true],
  ])(
    "[REPO-001] two %s runs for %s share a group: %s, and cancel in progress: %s",
    (event, ref, shared, cancel) => {
      // Kills a group keyed on the ref alone, where the default queue (single) replaces a push's pending
      // run when a third push arrives, so its commits go unchecked.
      const context = (runId: string) => ({
        github: { event_name: event, ref, run_id: runId },
      });
      const group = (runId: string) =>
        interpolate(ci.concurrency!.group, context(runId));
      expect(group("1") === group("2")).toBe(shared);
      expect(
        interpolate(ci.concurrency!["cancel-in-progress"], context("1")),
      ).toBe(String(cancel));
    },
  );
});

describe("gitignore [REPO-001]", () => {
  it.each(["Book.Pdf", "a/b.PDF", "RAW/x", "a/Raw/x"])(
    "ignores %s in any case",
    (path) => {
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
    },
  );

  it.each(["_site/index.html", "_out/version.json", "notes.md"])(
    "[REPO-001] ignores the release output %s at the root",
    (path) => {
      expectIgnored(path, true);
    },
  );

  it.each(["a/_site/x", "a/_out/x", "a/notes.md"])(
    "[REPO-001] does not ignore the nested %s",
    (path) => {
      expectIgnored(path, false);
    },
  );

  function expectIgnored(path: string, ignored: boolean): void {
    // Kills dropping _site/, _out/ or notes.md, which lets `git add -A` stage a build or a scratch file.
    const dir = tempDir("ignore-");
    cpSync(join(root, ".gitignore"), join(dir, ".gitignore"));
    const git = (...args: string[]) =>
      spawnSync("git", args, { cwd: dir, encoding: "utf8", env: testEnv() });
    expect(git("init", "-q").status).toBe(0);
    expect(git("check-ignore", "--no-index", path)).toMatchObject(
      ignored
        ? { status: 0, stdout: `${path}\n`, stderr: "" }
        : { status: 1, stdout: "", stderr: "" },
    );
  }
});

describe("root package", () => {
  it("starts at version 0.0.0", () => {
    const manifest = JSON.parse(committedPackageJson(root)) as {
      version?: unknown;
    };
    expect(manifest.version).toBe("0.0.0");
  });
});

describe("settings [REPO-008]", () => {
  const { permissions } = JSON.parse(
    readFileSync(join(root, ".claude", "settings.json"), "utf8"),
  ) as {
    permissions: { allow: string[]; ask: string[]; deny: string[] };
  };

  it("[REPO-008] asks before a push and never allows one without asking", () => {
    // Kills a pattern like `git * push *` in allow, which `git -C . push` matches.
    expect(permissions.ask).toContain("Bash(git push *)");
    expect(permissions.ask).toContain("Bash(git * push *)");
    expect(permissions.allow.filter((p) => /\bpush\b/.test(p))).toEqual([]);
  });

  it.each([
    "Edit(guard-git/**)",
    "Edit(.claude/skills/spec-gap-audit/**)",
    "Edit(scripts/repo-guard.mjs)",
    "Edit(scripts/cli.mjs)",
    "Edit(LEGAL.md)",
    "Edit(LICENSE)",
    "Edit(NOTICE)",
    "Edit(.claude/settings.json)",
  ])(
    "[REPO-008] asks before Claude edits the guard or a legal file: %s",
    (rule) => {
      expect(permissions.ask).toContain(rule);
    },
  );

  it.each(sharedAgents)(
    "[REPO-008] asks before Claude edits guard-git's agent %s through its link",
    (agent) => {
      expect(permissions.ask).toContain(`Edit(.claude/agents/${agent})`);
    },
  );

  it.each([
    "Bash(git diff *--output*)",
    "Bash(git log *--output*)",
    "Bash(git diff *--ext-diff*)",
    "Bash(git log *--ext-diff*)",
  ])(
    "[REPO-008] denies an allowed command the option that writes a file or runs a program: %s",
    (rule) => {
      expect(permissions.deny).toContain(rule);
    },
  );

  it("[REPO-008] allows no buf command", () => {
    expect(permissions.allow.filter((p) => /\bbuf\b/.test(p))).toEqual([]);
  });
});

describe("settings allow no command that runs another [REPO-008]", () => {
  const { allow } = (
    JSON.parse(
      readFileSync(join(root, ".claude", "settings.json"), "utf8"),
    ) as {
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
  const allowedBy = (command: string) =>
    allow.filter((rule) => allows(rule, command));

  it.each([
    'bun exec "git push --force x"',
    'bun exec "git commit -n -qm x"',
    "bun run --filter a x",
    "bun --filter a x",
    "bun x git push",
    "bunx x",
    "bun x x",
    "bun create x",
    "bun install x",
    "bun run --config=/tmp/x.toml lint",
    "bun run lint -c /tmp/x.mjs",
    "bun run test --config /tmp/x.ts",
    "bun run test --globalSetup /tmp/x.ts",
    "bun guard-git/spec-check.mjs --refs CLAUDE.md docs/versioning.md README.md x",
    "bun run release:check x",
    "bun run release:check; x",
    "bun run release:check --x",
    "bun run release:check && x",
    "bun scripts/release.mjs check; x",
    "bun scripts/release.mjs check x",
    "bun scripts/release.mjs",
    "bun run build --config=x",
    "bun run build && x",
    "bun run test:e2e -- --config x",
    "bun run test:e2e --project x",
    "git difftool -y -x /tmp/x",
    // Bun reads options after `run` and runs files, and `bun test` and `bun build` are not the package scripts.
    "bun run --preload x lint",
    "bun --config x run lint",
    "bun run ./x.js",
    "bun test",
    "bun build",
    "bun add x",
    "bun ./x.js",
    "bun -e x",
    "pnpm install",
    "node scripts/repo-guard.mjs",
  ])("[REPO-008] does not allow without asking: %s", (command) => {
    expect(allowedBy(command)).toEqual([]);
  });

  const STILL_ALLOWS = [
    "bun install",
    "bun install --frozen-lockfile",
    "bun run test",
    "bun run test:packages",
    "bun run test:repo",
    "bun run lint",
    "bun run typecheck",
    "bun run guard",
    "bun run spec:check",
    "bun run release:check",
    "bun run checks",
    "bun run build",
    "bun run test:e2e",
    "bun guard-git/spec-check.mjs --refs CLAUDE.md docs/versioning.md README.md",
    "bun scripts/repo-guard.mjs",
    "bun scripts/release.mjs check",
    "git status",
    "git status --short",
    "git diff",
    "git diff --stat main",
    "git log --oneline -5",
    "gh pr view 8",
    "gh pr checks 8",
    "gh run list",
    "gh run view 1",
  ];
  it.each(STILL_ALLOWS)("[REPO-008] still allows: %s", (command) => {
    expect(allowedBy(command)).not.toEqual([]);
  });

  it("[REPO-008] has a still-allows row for every allow rule", () => {
    // Kills dropping a row above, which leaves its rule's command untested.
    expect(
      allow.filter(
        (rule) => !STILL_ALLOWS.some((command) => allows(rule, command)),
      ),
    ).toEqual([]);
  });

  it("[REPO-008] allows each package script and Bun command by name, and nothing on pnpm, node or bunx", () => {
    expect(allow.filter((rule) => rule.startsWith("Bash(bun"))).toEqual([
      "Bash(bun install)",
      "Bash(bun install --frozen-lockfile)",
      "Bash(bun run test)",
      "Bash(bun run test:packages)",
      "Bash(bun run test:repo)",
      "Bash(bun run lint)",
      "Bash(bun run typecheck)",
      "Bash(bun run guard)",
      "Bash(bun run spec:check)",
      "Bash(bun run release:check)",
      "Bash(bun run checks)",
      "Bash(bun run build)",
      "Bash(bun run test:e2e)",
      "Bash(bun guard-git/spec-check.mjs --refs CLAUDE.md docs/versioning.md README.md)",
      "Bash(bun scripts/repo-guard.mjs)",
      "Bash(bun scripts/release.mjs check)",
    ]);
    for (const rule of allow) expect(rule).not.toMatch(/\b(pnpm|node|bunx)\b/);
  });

  it("[REPO-008] allows exactly these rules", () => {
    expect(allow).toEqual([
      "Bash(bun install)",
      "Bash(bun install --frozen-lockfile)",
      "Bash(bun run test)",
      "Bash(bun run test:packages)",
      "Bash(bun run test:repo)",
      "Bash(bun run lint)",
      "Bash(bun run typecheck)",
      "Bash(bun run guard)",
      "Bash(bun run spec:check)",
      "Bash(bun run release:check)",
      "Bash(bun run checks)",
      "Bash(bun run build)",
      "Bash(bun run test:e2e)",
      "Bash(bun guard-git/spec-check.mjs --refs CLAUDE.md docs/versioning.md README.md)",
      "Bash(bun scripts/repo-guard.mjs)",
      "Bash(bun scripts/release.mjs check)",
      "Bash(git diff *)",
      "Bash(git diff)",
      "Bash(git log *)",
      "Bash(git status *)",
      "Bash(git status)",
      "Bash(gh pr view *)",
      "Bash(gh pr checks *)",
      "Bash(gh run list *)",
      "Bash(gh run view *)",
    ]);
  });

  it("[REPO-008] has a wildcard only on commands whose arguments run nothing", () => {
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

describe("the Claude Code hooks run on Bun without tree config [REPO-009]", () => {
  const settings = JSON.parse(
    readFileSync(join(root, ".claude", "settings.json"), "utf8"),
  ) as {
    hooks: {
      PreToolUse: { hooks: { command: string }[] }[];
      Stop: { hooks: { command: string }[] }[];
    };
  };
  const preToolUse = settings.hooks.PreToolUse[0]!.hooks[0]!.command;
  const stop = settings.hooks.Stop[0]!.hooks[0]!.command;
  const ENV_U =
    "env -u BUN_OPTIONS -u BUN_INSPECT -u BUN_INSPECT_PRELOAD -u BUN_INSPECT_CONNECT_TO";

  it("[REPO-009] runs each hook with Bun from an empty external config, PreToolUse failing closed and Stop failing open", () => {
    expect(preToolUse).toBe(
      `f=$(mktemp) || exit 2; ${ENV_U} bun --no-env-file --config="$f" --tsconfig-override="$f" "\${CLAUDE_PROJECT_DIR}/guard-git/guard-git.mjs"; s=$?; rm -f "$f"; [ "$s" -eq 0 ] || exit 2`,
    );
    expect(stop).toBe(
      `f=$(mktemp) || exit 0; ${ENV_U} bun --no-env-file --config="$f" --tsconfig-override="$f" "\${CLAUDE_PROJECT_DIR}/guard-git/stop-spec-check.mjs" --refs CLAUDE.md docs/versioning.md README.md; s=$?; rm -f "$f"; exit $s`,
    );
  });

  describe("the Stop command run end to end", () => {
    const ID = ["X", "001"].join("-");
    function project(cite: boolean): string {
      const dir = tempDir("stop-e2e-");
      cpSync(join(root, "guard-git"), join(dir, "guard-git"), {
        recursive: true,
        filter: (src) => !src.split("/").includes("node_modules"),
      });
      mkdirSync(join(dir, "docs/specs"), { recursive: true });
      mkdirSync(join(dir, "tests"));
      for (const f of ["CLAUDE.md", "docs/versioning.md", "README.md"])
        writeFileSync(join(dir, f), "");
      writeFileSync(
        join(dir, "docs/specs/x.md"),
        `---\nstatus: implemented\nowner: t\n---\n# X\n\n## Requirements\n- **[${ID}]** It works.\n`,
      );
      writeFileSync(
        join(dir, "tests/x.test.ts"),
        `it("${cite ? `[${ID}] ` : ""}works", () => {});\n`,
      );
      return dir;
    }
    const runStop = (dir: string) =>
      spawnSync("sh", ["-c", stop], {
        cwd: dir,
        env: testEnv({ HOME: process.env["HOME"], CLAUDE_PROJECT_DIR: dir }),
        input: "{}",
        encoding: "utf8",
      });

    it("[REPO-009] a failing spec check exits 0 with one JSON object carrying a systemMessage", () => {
      const r = runStop(project(false));
      expect(r.status, r.stderr).toBe(0);
      const out = JSON.parse(r.stdout) as Record<string, unknown>;
      expect(typeof out["systemMessage"]).toBe("string");
      expect(out["systemMessage"]).toContain(ID);
      expect(r.stdout.trim().split("\n")).toHaveLength(1);
    });

    it("[REPO-009] a passing spec check exits 0 and prints nothing", () => {
      const r = runStop(project(true));
      expect(r.status, r.stderr).toBe(0);
      expect(r.stdout).toBe("");
    });
  });

  it("[REPO-009] the Stop command passes the options of spec:check to the Stop hook", () => {
    const scripts = (
      JSON.parse(committedPackageJson(root)) as {
        scripts: Record<string, string>;
      }
    ).scripts;
    const options = scripts["spec:check"]!.slice(
      "bun guard-git/spec-check.mjs".length,
    );
    expect(scripts["spec:check"]).toMatch(
      /^bun guard-git\/spec-check\.mjs --refs /,
    );
    expect(stop).toContain(
      `"\${CLAUDE_PROJECT_DIR}/guard-git/stop-spec-check.mjs"${options}; s=$?`,
    );
  });

  it("[REPO-009] the skill and every agent guard-git ships are committed symbolic links into guard-git/", () => {
    const links = [
      [
        ".claude/skills/spec-gap-audit",
        "../../guard-git/skills/spec-gap-audit",
        "SKILL.md",
      ],
      ...sharedAgents.map((agent) => [
        `.claude/agents/${agent}`,
        `../../guard-git/agents/${agent}`,
        "",
      ]),
    ] as [string, string, string][];
    expect(sharedAgents).toContain("spec-auditor.md");
    for (const [link, target, inner] of links) {
      const staged = spawnSync("git", ["ls-files", "-s", "--", link], {
        cwd: root,
        env: testEnv(),
        encoding: "utf8",
      });
      expect(staged.stdout.startsWith("120000 "), link).toBe(true);
      expect(lstatSync(join(root, link)).isSymbolicLink(), link).toBe(true);
      expect(readlinkSync(join(root, link)), link).toBe(target);
      expect(existsSync(join(root, link, inner)), link).toBe(true);
    }
  });

  it("[REPO-009] the PreToolUse command blocks when Bun can't start, and removes its config file either way", () => {
    const run = (path: string, command: string) => {
      const tmp = tempDir("workflow-hook-tmp-");
      const result = spawnSync("sh", ["-c", preToolUse], {
        cwd: root,
        env: testEnv({ PATH: path, TMPDIR: tmp, CLAUDE_PROJECT_DIR: root }),
        input: JSON.stringify({ tool_input: { command } }),
        encoding: "utf8",
      });
      return {
        status: result.status,
        stderr: result.stderr,
        left: readdirSync(tmp),
      };
    };
    const missing = run("/usr/bin:/bin", "git commit --no-verify -m x");
    expect(missing.stderr).toMatch(
      /^env: [^\n]*bun[^\n]*\n(?:env: [^\n]*\n)*$/,
    );
    expect(missing.status).toBe(2);
    expect(missing.left).toEqual([]);
    const allowed = run(
      `${dirname(process.execPath)}:/usr/bin:/bin`,
      "echo hi",
    );
    expect(allowed.status, allowed.stderr).toBe(0);
    expect(allowed.left).toEqual([]);
  });

  it.each(TSCONFIGS)(
    "[REPO-009] the PreToolUse command blocks with a planted bunfig.toml, .env, BUN_OPTIONS, BUN_INSPECT_PRELOAD and %s paths mapping",
    (tsconfig) => {
      const preload = inspectPreload(tempDir("workflow-preload-"));
      const dir = tempDir("workflow-guard-");
      expect(
        spawnSync("git", ["init", "-q"], { cwd: dir, env: testEnv() }).status,
      ).toBe(0);
      expect(
        spawnSync("git", ["config", "core.hooksPath", "guard-git/githooks"], {
          cwd: dir,
          env: testEnv(),
        }).status,
      ).toBe(0);
      for (const d of ["guard-git/githooks", "scripts"])
        mkdirSync(join(dir, d), { recursive: true });
      const files = [
        "guard-git/guard-git.mjs",
        "guard-git/forbidden.mjs",
        "guard-git/log.mjs",
        "guard-git/githooks/pre-commit",
        "guard-git/githooks/reference-transaction",
        "scripts/repo-guard.mjs",
        "scripts/cli.mjs",
      ];
      for (const f of files) {
        copyFileSync(join(root, f), join(dir, f));
        chmodSync(join(dir, f), statSync(join(root, f)).mode);
      }
      plantBunConfig(dir, tsconfig);
      const result = spawnSync("sh", ["-c", preToolUse], {
        cwd: dir,
        env: testEnv({
          HOME: process.env["HOME"],
          CLAUDE_PROJECT_DIR: dir,
          BUN_OPTIONS: PLANTED_OPTIONS,
          ...preload.env,
        }),
        input: JSON.stringify({
          tool_input: { command: "git commit --no-verify -m x" },
        }),
        encoding: "utf8",
      });
      expect(result.status).toBe(2);
      expect(
        result.stderr.startsWith("Blocked by guard-git/guard-git.mjs:"),
      ).toBe(true);
      expect(existsSync(join(dir, "planted"))).toBe(false);
      expect(preload.ran()).toEqual([]);
    },
  );
});

describe.each(shells)(
  "CI checks every commit the event brings [REPO-001] under %s",
  (shell) => {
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
      copyGuardGit(dir);
      git(dir, "init", "-q");
      return dir;
    }

    /** A repository with commits c0 (the real scripts), c1 (adds x.pdf) and c2 (removes it). */
    function history() {
      const dir = scriptsRepo();
      git(dir, "add", "scripts", "guard-git");
      git(dir, "commit", "-q", "-m", "c0");
      writeFileSync(join(dir, "x.pdf"), "x");
      git(dir, "add", "x.pdf");
      git(dir, "commit", "-q", "-m", "c1");
      git(dir, "rm", "-q", "x.pdf");
      git(dir, "commit", "-q", "-m", "c2");
      const [c2, c1, c0] = git(dir, "rev-list", "HEAD").split("\n") as [
        string,
        string,
        string,
      ];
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
    function runStep(
      dir: string,
      e: Event,
      extraEnv: Record<string, string> = {},
    ) {
      const context = {
        github: {
          event_name: e.event_name,
          sha: e.sha ?? "",
          event: {
            before: e.before,
            pull_request: { base: { sha: e.base }, head: { sha: e.head } },
          },
        },
      };
      const env = Object.fromEntries(
        Object.entries(step.env ?? {}).map(([k, v]) => [
          k,
          interpolate(v, context),
        ]),
      );
      return spawnSync(
        shell,
        ["--noprofile", "--norc", "-eo", "pipefail", "-c", step.run!],
        {
          cwd: dir,
          env: testEnv({
            ...env,
            RUNNER_TEMP: tempDir("runner-temp-"),
            ...extraEnv,
          }),
          encoding: "utf8",
        },
      );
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
    const REFUSES =
      'console.error("repo-guard: unknown argument --commits");\nprocess.exit(1);\n';
    const FALLBACK =
      "::notice::the base commit has no guard-git/forbidden.mjs, guard-git/log.mjs or scripts/cli.mjs, or its repo-guard has no --commits, so this commit's own repo-guard checks each commit\n";

    it("is unconditional and takes the event's commits only through env", () => {
      expect(step.if).toBeUndefined();
      expect(step["continue-on-error"]).toBeUndefined();
      expect(step.run).not.toContain("${{");
    });

    it("[REPO-001] runs every bun without BUN_OPTIONS, BUN_INSPECT*, or the checkout's .env, bunfig.toml or tsconfig", () => {
      // Pins the zero-base run too, which the event tests below reach only through a push that creates the branch.
      const code = step
        .run!.split("\n")
        .filter((l) => !l.trim().startsWith("#"));
      expect(code).toContain("cfg=${RUNNER_TEMP:?}/bunfig.toml");
      expect(code).toContain(': > "$cfg"');
      expect(code).toContain("guard=./scripts/repo-guard.mjs");
      const runs = code.join("\n").match(/^.*\bbun\b.*$/gm) ?? [];
      expect(runs).toHaveLength(3);
      const PREFIX =
        'env -u BUN_OPTIONS -u BUN_INSPECT -u BUN_INSPECT_PRELOAD -u BUN_INSPECT_CONNECT_TO bun --no-env-file --config="$cfg" --tsconfig-override="$cfg" ';
      expect(runs.map((l) => l.trim().replace(/^.*?probe=\$\(/, ""))).toEqual([
        `${PREFIX}"$copy/scripts/repo-guard.mjs" --commits 2>&1 >/dev/null) \\`,
        `${PREFIX}"$guard" --commits "$head"`,
        `${PREFIX}"$guard" --commits "$base..$head"`,
      ]);
    });

    it("[REPO-001] extracts the base commit's guard modules with its repo-guard and cli", () => {
      // Kills dropping guard-git/ from the archive, which scripts/cli.mjs and scripts/repo-guard.mjs import from.
      expect(step.run).toContain(
        `git archive "$base" scripts/repo-guard.mjs scripts/cli.mjs guard-git/forbidden.mjs guard-git/log.mjs 2>/dev/null | tar -x -C "$copy" 2>/dev/null`,
      );
    });

    it("[REPO-001] the base copy runs next to the base commit's guard-git/ modules", () => {
      // A base repo-guard that reports whether its sibling guard-git/ modules were extracted.
      const BASE_GUARD =
        `import { existsSync } from "node:fs";\n` +
        `if (process.argv[2] === "--commits" && process.argv.length === 3) { console.error("repo-guard: --commits needs a commit"); process.exit(1); }\n` +
        `const here = import.meta.dirname;\n` +
        `console.log(existsSync(here + "/../guard-git/forbidden.mjs") && existsSync(here + "/../guard-git/log.mjs") ? "BASE-HAS-GUARD-GIT" : "BASE-LACKS-GUARD-GIT");\n`;
      const { dir } = history();
      const base = commit(dir, { "scripts/repo-guard.mjs": BASE_GUARD });
      const head = commit(dir, { "z.txt": "z" });
      expect(
        runStep(dir, { event_name: "pull_request", base, head }),
      ).toMatchObject({
        status: 0,
        stdout: "BASE-HAS-GUARD-GIT\n",
        stderr: "",
      });
    });

    it("[REPO-001] the per-commit fallback fails when scripts/repo-guard.mjs is missing, even with a package script of that name", () => {
      // Bun runs a bare entry name that isn't a file as the package.json script of that name; ./ makes it a path.
      const { dir, c0 } = history();
      rmSync(join(dir, "scripts", "repo-guard.mjs"));
      writeFileSync(
        join(dir, "package.json"),
        JSON.stringify({
          scripts: { "scripts/repo-guard.mjs": "echo FAKE-PASS" },
        }),
      );
      const r = runStep(dir, { event_name: "push", before: ZERO, sha: c0 });
      expect(r.status).not.toBe(0);
      expect(r.stderr).toMatch(/^[^\n]*\.\/scripts\/repo-guard\.mjs[^\n]*\n$/);
      expect(r.stdout + r.stderr).not.toContain("FAKE-PASS");
    });

    it.each(TSCONFIGS)(
      "[REPO-001] a planted bunfig.toml, .env, apps/web/.env, BUN_OPTIONS, BUN_INSPECT_PRELOAD and %s paths mapping change nothing",
      (tsconfig) => {
        // Kills dropping --config, --tsconfig-override, --no-env-file or an env -u: the plant would run p.js.
        const preload = inspectPreload(tempDir("preload-"));
        const options = { BUN_OPTIONS: PLANTED_OPTIONS, ...preload.env };
        // The workspace .env too, with a GIT_DIR that would break every git call the guard makes if Bun loaded it.
        const plant = (d: string) => {
          plantBunConfig(d, tsconfig);
          mkdirSync(join(d, "apps", "web"), { recursive: true });
          writeFileSync(
            join(d, "apps", "web", ".env"),
            "PLANTED=yes\nGIT_DIR=/nonexistent\n",
          );
        };
        const { dir, c2 } = history();
        plant(dir);
        const withPdf = commit(dir, { "y.pdf": "y" });
        expect(
          runStep(
            dir,
            { event_name: "pull_request", base: c2, head: withPdf },
            options,
          ),
        ).toMatchObject({
          status: 1,
          stdout: `ERROR forbidden file in commit ${withPdf}: "y.pdf"\n`,
          stderr: "",
        });
        const clean = history();
        plant(clean.dir);
        const head = commit(clean.dir, { "z.txt": "z" });
        expect(
          runStep(
            clean.dir,
            { event_name: "pull_request", base: clean.c2, head },
            options,
          ),
        ).toMatchObject({
          status: 0,
          stdout: "repo-guard: ok\n",
          stderr: "",
        });
        for (const d of [dir, clean.dir])
          expect(existsSync(join(d, "planted"))).toBe(false);
        expect(preload.ran()).toEqual([]);
      },
    );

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
      expect(failed.stdout).toBe(
        `ERROR forbidden file in commit ${c1}: "x.pdf"\n`,
      );
      expect(failed.stderr).toBe("");
      const ok = runStep(dir, {
        event_name: "pull_request",
        base: c1,
        head: c2,
        before: c0,
        sha: c2,
      });
      expect(ok).toMatchObject({
        status: 0,
        stdout: "repo-guard: ok\n",
        stderr: "",
      });
    });

    it("checks a push's commits from before to after", () => {
      // Kills reading the pull request values for a push, and an exclusive range taken the wrong way round.
      const { dir, c0, c1, c2 } = history();
      const failed = runStep(dir, {
        event_name: "push",
        before: c0,
        sha: c2,
        base: c1,
        head: c2,
      });
      expect(failed).toMatchObject({
        status: 1,
        stdout: `ERROR forbidden file in commit ${c1}: "x.pdf"\n`,
        stderr: "",
      });
      expect(
        runStep(dir, {
          event_name: "push",
          before: c1,
          sha: c2,
          base: c0,
          head: c2,
        }),
      ).toMatchObject({ status: 0, stdout: "repo-guard: ok\n", stderr: "" });
    });

    it("checks every commit on a new branch, whose push has an all-zero before", () => {
      // Kills passing the zero SHA to rev-list (it isn't a commit) or skipping the check.
      const { dir, c0, c1, c2 } = history();
      const failed = runStep(dir, {
        event_name: "push",
        before: ZERO,
        sha: c2,
      });
      expect(failed.status).toBe(1);
      expect(failed.stdout).toBe(
        `ERROR forbidden file in commit ${c1}: "x.pdf"\n`,
      );
      expect(failed.stderr).toBe("");
      expect(
        runStep(dir, { event_name: "push", before: ZERO, sha: c0 }),
      ).toMatchObject({
        status: 0,
        stdout: "repo-guard: ok\n",
        stderr: "",
      });
    });

    it("runs the base commit's repo-guard, so a pull request can't turn it off", () => {
      // Kills running the checked-out copy: here it is a no-op that the pull request brings with the PDF.
      const { dir, c2 } = history();
      const head = commit(dir, {
        "scripts/repo-guard.mjs": NO_OP,
        "y.pdf": "y",
      });
      for (const e of [
        { event_name: "pull_request", base: c2, head },
        { event_name: "push", before: c2, sha: head },
      ]) {
        const r = runStep(dir, e);
        expect(r.status).toBe(1);
        expect(r.stdout).toBe(
          `ERROR forbidden file in commit ${head}: "y.pdf"\n`,
        );
        expect(r.stderr).toBe("");
      }
    });

    it.each<[string, Record<string, string | null>]>([
      [
        "has a repo-guard that ignores --commits",
        { "scripts/repo-guard.mjs": OLD },
      ],
      [
        "has a repo-guard that refuses --commits",
        { "scripts/repo-guard.mjs": REFUSES },
      ],
      ["has no scripts/cli.mjs", { "scripts/cli.mjs": null }],
      ["has no guard-git/log.mjs", { "guard-git/log.mjs": null }],
      ["has no guard-git/forbidden.mjs", { "guard-git/forbidden.mjs": null }],
    ])(
      "runs the checked-out repo-guard when the base commit %s",
      (_name, base) => {
        // Kills dropping the fallback (the base copy would pass or fail to extract), and a probe that accepts any refusal.
        const { dir, c0 } = history();
        const old = commit(dir, base);
        git(dir, "checkout", "-q", c0, "--", "scripts", "guard-git");
        const head = commit(dir, { "y.pdf": "y" });
        const r = runStep(dir, { event_name: "pull_request", base: old, head });
        expect(r.status).toBe(1);
        expect(r.stdout).toBe(
          `${FALLBACK}ERROR forbidden file in commit ${head}: "y.pdf"\n`,
        );
        expect(r.stderr).toBe("");
      },
    );

    it("fails when git can't find a commit", () => {
      // A push after a force-push can name a before that's gone; kills treating that as nothing to check.
      const { dir, c2 } = history();
      const r = runStep(dir, {
        event_name: "push",
        before: "e".repeat(40),
        sha: c2,
      });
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
        [
          "a pull request base",
          { event_name: "pull_request", base: bad, head: "a".repeat(40) },
        ],
        [
          "a pull request head",
          { event_name: "pull_request", base: "a".repeat(40), head: bad },
        ],
        [
          "a push before",
          { event_name: "push", before: bad, sha: "a".repeat(40) },
        ],
        [
          "a push after",
          { event_name: "push", before: "a".repeat(40), sha: bad },
        ],
        ["a missing value", { event_name: "pull_request", head: bad }],
      ])("as %s is refused before git sees it", (_where, event) => {
        // Kills dropping either half of the SHA check.
        const r = runStep(scriptsRepo(), event);
        expect(r.status).toBe(1);
        expect(r.stdout).toBe(
          "::error::the event's commits are not full SHAs\n",
        );
      });

      // RELEASE-009: the workflow's check and repo-guard's argument check refuse the same values.
      it.each([bad, `${"a".repeat(40)}..${bad}`])(
        "is refused by repo-guard --commits too %j",
        (arg) => {
          const r = spawnSync(
            process.execPath,
            ["--no-env-file", "scripts/repo-guard.mjs", "--commits", arg],
            {
              cwd: scriptsRepo(),
              env: testEnv(),
              encoding: "utf8",
            },
          );
          expect(r.status).toBe(1);
          expect(r.stderr).toBe(
            `repo-guard: --commits takes full SHAs, A..B of full SHAs, --not, --branches and --tags, not ${escapeForLog(arg)}\n`,
          );
        },
      );
    });
  },
);

const P = "a".repeat(40);
const O = "c".repeat(40);

describe("the parity tables of the test harness [RELEASE-004]", () => {
  it("[RELEASE-004] BUILDS holds every row, for telescope's set and the schema's", () => {
    expect(BUILDS).toEqual([
      [
        "one build",
        undefined,
        [[`site-${P}-5-1.tar.gz`], [`version-${P}-5-1.json`]],
        "5-1",
      ],
      ["no build", undefined, [], undefined],
      [
        "runs 9 and 10",
        undefined,
        [
          [`site-${P}-10-1.tar.gz`],
          [`version-${P}-10-1.json`],
          [`site-${P}-9-1.tar.gz`],
          [`version-${P}-9-1.json`],
        ],
        "10-1",
      ],
      [
        "attempts 9 and 10",
        undefined,
        [
          [`site-${P}-4-10.tar.gz`],
          [`version-${P}-4-10.json`],
          [`site-${P}-4-9.tar.gz`],
          [`version-${P}-4-9.json`],
        ],
        "4-10",
      ],
      [
        "a higher attempt of a lower run",
        undefined,
        [
          [`site-${P}-3-8.tar.gz`],
          [`version-${P}-3-8.json`],
          [`site-${P}-4-1.tar.gz`],
          [`version-${P}-4-1.json`],
        ],
        "4-1",
      ],
      [
        "runs a double can't tell apart",
        undefined,
        [
          [`site-${P}-9007199254740993-1.tar.gz`],
          [`version-${P}-9007199254740993-1.json`],
          [`site-${P}-9007199254740992-1.tar.gz`],
          [`version-${P}-9007199254740992-1.json`],
        ],
        "9007199254740993-1",
      ],
      [
        "an incomplete newer build",
        undefined,
        [
          [`site-${P}-5-1.tar.gz`],
          [`version-${P}-5-1.json`],
          [`site-${P}-6-1.tar.gz`],
        ],
        "5-1",
      ],
      [
        "only incomplete builds",
        undefined,
        [[`version-${P}-5-1.json`], [`site-${P}-6-1.tar.gz`]],
        undefined,
      ],
      [
        "a newer build not fully uploaded",
        undefined,
        [
          [`site-${P}-5-1.tar.gz`, "uploaded"],
          [`version-${P}-5-1.json`, "uploaded"],
          [`site-${P}-6-1.tar.gz`, "uploaded"],
          [`version-${P}-6-1.json`, "starter"],
        ],
        "5-1",
      ],
      [
        "a build whose assets have a null state",
        undefined,
        [
          [`site-${P}-5-1.tar.gz`, null],
          [`version-${P}-5-1.json`, null],
        ],
        "5-1",
      ],
      [
        "a newer build of another commit",
        undefined,
        [
          [`site-${P}-5-1.tar.gz`],
          [`version-${P}-5-1.json`],
          [`site-${O}-6-1.tar.gz`],
          [`version-${O}-6-1.json`],
        ],
        "5-1",
      ],
      [
        "malformed names",
        undefined,
        [
          [`site-${P}-5-1.tar.gz`],
          [`version-${P}-5-1.json`],
          [`site-${P}-06-1.tar.gz`],
          [`version-${P}-06-1.json`],
          [`site-${P}-6-01.tar.gz`],
          [`version-${P}-6-01.json`],
          [`site-${P}-6.tar.gz`],
          [`version-${P}-6.json`],
          [`site-${P}-8-1.json`],
          [`version-${P}-8-1.tar.gz`],
          [`sf2e-schema-${P}-8-1.tar.gz`],
        ],
        "5-1",
      ],
      [
        "one build (sf2e-schema)",
        "sf2e-schema",
        [
          [`site-${P}-5-1.tar.gz`],
          [`version-${P}-5-1.json`],
          [`sf2e-schema-${P}-5-1.tar.gz`],
        ],
        "5-1",
      ],
      ["no build (sf2e-schema)", "sf2e-schema", [], undefined],
      [
        "runs 9 and 10 (sf2e-schema)",
        "sf2e-schema",
        [
          [`site-${P}-10-1.tar.gz`],
          [`version-${P}-10-1.json`],
          [`sf2e-schema-${P}-10-1.tar.gz`],
          [`site-${P}-9-1.tar.gz`],
          [`version-${P}-9-1.json`],
          [`sf2e-schema-${P}-9-1.tar.gz`],
        ],
        "10-1",
      ],
      [
        "attempts 9 and 10 (sf2e-schema)",
        "sf2e-schema",
        [
          [`site-${P}-4-10.tar.gz`],
          [`version-${P}-4-10.json`],
          [`sf2e-schema-${P}-4-10.tar.gz`],
          [`site-${P}-4-9.tar.gz`],
          [`version-${P}-4-9.json`],
          [`sf2e-schema-${P}-4-9.tar.gz`],
        ],
        "4-10",
      ],
      [
        "a higher attempt of a lower run (sf2e-schema)",
        "sf2e-schema",
        [
          [`site-${P}-3-8.tar.gz`],
          [`version-${P}-3-8.json`],
          [`sf2e-schema-${P}-3-8.tar.gz`],
          [`site-${P}-4-1.tar.gz`],
          [`version-${P}-4-1.json`],
          [`sf2e-schema-${P}-4-1.tar.gz`],
        ],
        "4-1",
      ],
      [
        "runs a double can't tell apart (sf2e-schema)",
        "sf2e-schema",
        [
          [`site-${P}-9007199254740993-1.tar.gz`],
          [`version-${P}-9007199254740993-1.json`],
          [`sf2e-schema-${P}-9007199254740993-1.tar.gz`],
          [`site-${P}-9007199254740992-1.tar.gz`],
          [`version-${P}-9007199254740992-1.json`],
          [`sf2e-schema-${P}-9007199254740992-1.tar.gz`],
        ],
        "9007199254740993-1",
      ],
      [
        "an incomplete newer build (sf2e-schema)",
        "sf2e-schema",
        [
          [`site-${P}-5-1.tar.gz`],
          [`version-${P}-5-1.json`],
          [`sf2e-schema-${P}-5-1.tar.gz`],
          [`site-${P}-6-1.tar.gz`],
        ],
        "5-1",
      ],
      [
        "only incomplete builds (sf2e-schema)",
        "sf2e-schema",
        [
          [`version-${P}-5-1.json`],
          [`sf2e-schema-${P}-5-1.tar.gz`],
          [`site-${P}-6-1.tar.gz`],
        ],
        undefined,
      ],
      [
        "a newer build not fully uploaded (sf2e-schema)",
        "sf2e-schema",
        [
          [`site-${P}-5-1.tar.gz`, "uploaded"],
          [`version-${P}-5-1.json`, "uploaded"],
          [`sf2e-schema-${P}-5-1.tar.gz`, "uploaded"],
          [`site-${P}-6-1.tar.gz`, "uploaded"],
          [`version-${P}-6-1.json`, "starter"],
          [`sf2e-schema-${P}-6-1.tar.gz`, "uploaded"],
        ],
        "5-1",
      ],
      [
        "a build whose assets have a null state (sf2e-schema)",
        "sf2e-schema",
        [
          [`site-${P}-5-1.tar.gz`, null],
          [`version-${P}-5-1.json`, null],
          [`sf2e-schema-${P}-5-1.tar.gz`, null],
        ],
        "5-1",
      ],
      [
        "a newer build of another commit (sf2e-schema)",
        "sf2e-schema",
        [
          [`site-${P}-5-1.tar.gz`],
          [`version-${P}-5-1.json`],
          [`sf2e-schema-${P}-5-1.tar.gz`],
          [`site-${O}-6-1.tar.gz`],
          [`version-${O}-6-1.json`],
          [`sf2e-schema-${O}-6-1.tar.gz`],
        ],
        "5-1",
      ],
      [
        "malformed names (sf2e-schema)",
        "sf2e-schema",
        [
          [`site-${P}-5-1.tar.gz`],
          [`version-${P}-5-1.json`],
          [`sf2e-schema-${P}-5-1.tar.gz`],
          [`site-${P}-06-1.tar.gz`],
          [`version-${P}-06-1.json`],
          [`sf2e-schema-${P}-06-1.tar.gz`],
          [`site-${P}-6-01.tar.gz`],
          [`version-${P}-6-01.json`],
          [`sf2e-schema-${P}-6-01.tar.gz`],
          [`site-${P}-6.tar.gz`],
          [`version-${P}-6.json`],
          [`sf2e-schema-${P}-6.tar.gz`],
          [`site-${P}-8-1.json`],
          [`version-${P}-8-1.tar.gz`],
          [`sf2e-schema-${P}-8-1.tar.gz`],
        ],
        "5-1",
      ],
    ]);
  });
});

describe("the parity tables of the test harness [RELEASE-009]", () => {
  it("[RELEASE-009] BAD_SHAS holds every row", () => {
    expect(BAD_SHAS).toEqual([
      ["a line break", "x\n::error::pwn"],
      ["a short sha", "abc"],
      ["upper case", "A".repeat(40)],
      ["a leading line break", `\n${"b".repeat(40)}`],
      ["a path", "../x"],
    ]);
  });

  it("[RELEASE-009] BAD_IDS holds every row", () => {
    expect(BAD_IDS).toEqual([
      ["a path", '"1/../2"'],
      ["a leading zero", "01"],
      ["zero", "0"],
      ["negative", "-1"],
      ["a line break", '"::error::pwn\\n7"'],
      ["text", '"latest"'],
      ["a string of digits", '"7"'],
      ["a fraction", "1.5"],
      ["above the safe integers", "9007199254740993"],
      ["an exponent beyond the safe integers", "1e20"],
      ["null", "null"],
    ]);
  });

  it("[RELEASE-009] GOOD_IDS holds every row", () => {
    expect(GOOD_IDS).toEqual([
      ["an integer", "7", "7"],
      ["a whole number with a fraction part", "7.0", "7"],
      ["an exponent", "7e2", "700"],
      ["the largest safe integer", "9007199254740991", "9007199254740991"],
    ]);
  });

  it("[RELEASE-009] BAD_VERSIONS holds every row", () => {
    expect(BAD_VERSIONS).toEqual([
      ["a line break", "0.3.0\n::error::pwn"],
      ["no patch", "0.3"],
      ["a leading zero", "00.3.0"],
      ["a value that isn't a string", { a: "pwn" }],
    ]);
  });
});

describe("the test harness runs a job's configure-pages step [RELEASE-004]", () => {
  const workflow: Workflow = {
    on: {},
    jobs: {
      build: {
        steps: [
          { uses: "actions/configure-pages@v6", id: "pages" },
          {
            run: 'printf "base=[%s]\\n" "$BASE"',
            env: { BASE: "${{ steps.pages.outputs.base_path }}" },
          },
        ],
      },
    },
  };

  it("[RELEASE-004] refuses a job with a configure-pages step and no pagesBase", async () => {
    await expect(
      runJob({ job: "build", shell: shells[0]!, workflow }),
    ).rejects.toThrow(
      'job "build" has an actions/configure-pages step, so it needs pagesBase',
    );
  });

  it("[RELEASE-004] exposes pagesBase, which may be empty, as the step's base_path", async () => {
    const empty = await runJob({
      job: "build",
      shell: shells[0]!,
      workflow,
      pagesBase: "",
    });
    expect(empty.ok).toBe(true);
    expect(empty.output).toBe("base=[]\n");
    const base = await runJob({
      job: "build",
      shell: shells[0]!,
      workflow,
      pagesBase: "/telescope",
    });
    expect(base.ok).toBe(true);
    expect(base.output).toBe("base=[/telescope]\n");
  });
});

describe("CI's jobs [REPO-001] [REPO-005] [RELEASE-006] [ARCH-002]", () => {
  const runs = (job: Job) => job.steps.filter((s) => s.run !== undefined);
  const UPSTREAM = {
    name: "Install the schema",
    env: {
      GH_TOKEN: "${{ github.token }}",
      SF2E_SCHEMA_REPO: "${{ vars.SF2E_SCHEMA_REPO }}",
      SF2E_SCHEMA_VERSION: "${{ vars.SF2E_SCHEMA_VERSION }}",
    },
    run: 'bun scripts/upstream.mjs install --channel semver --out "$RUNNER_TEMP/upstreams.json"',
  };
  const NO_NODE = {
    name: "No node",
    run: `stub=\${RUNNER_TEMP:?}/no-node
mkdir -p "$stub"
printf '#!/bin/sh\\necho "node is not used here" >&2\\nexit 1\\n' > "$stub/node"
chmod +x "$stub/node"
echo "$stub" >> "$GITHUB_PATH"
`,
  };

  const JOBS = [
    "check",
    "test-packages",
    "test-repo",
    "e2e",
    "e2e-delta",
    "e2e-root",
  ];

  it("[ARCH-002] [RELEASE-007] has exactly the six jobs", () => {
    // Kills renaming or dropping a job that the main ruleset requires.
    expect(Object.keys(ci.jobs)).toEqual(JOBS);
  });

  it.each(JOBS)(
    "[RELEASE-007] gives %s a 20-minute timeout, skips it only off pull requests unless it is check, and nothing delays it or ignores its failure",
    (name) => {
      // Kills an if on check, any other if, needs or continue-on-error on a job, and a job-level env or defaults.
      const { steps, ...rest } = ci.jobs[name]!;
      expect(steps.length).toBeGreaterThan(0);
      expect(rest).toEqual({
        "runs-on": "ubuntu-latest",
        "timeout-minutes": 20,
        ...(name !== "check" && { if: "github.event_name == 'pull_request'" }),
      });
    },
  );

  it("[REPO-001] runs the per-commit guard as check's first run step after No node", () => {
    // Kills moving the tree guard or the schema install, which run the commits' own code, before the per-commit guard.
    expect(runs(ci.jobs["check"]!)[0]).toEqual(NO_NODE);
    expect(runs(ci.jobs["check"]!)[1]!.name).toBe(
      "Every commit adds no forbidden file",
    );
  });

  it("[RELEASE-006] [RELEASE-014] installs the semver schema right after the repository guard", () => {
    expect(runs(ci.jobs["check"]!)[2]).toEqual({
      name: "Repository guard (no PDFs, legal notices present)",
      run: "bun run guard",
    });
    expect(runs(ci.jobs["check"]!)[3]).toEqual(UPSTREAM);
  });

  it("[REPO-006] runs the guard-git drift check in its own step after the schema install", () => {
    expect(runs(ci.jobs["check"]!)[4]).toEqual({
      name: "guard-git is the tagged release it was pulled from",
      run: "bun scripts/guard-git-drift.mjs",
    });
  });

  it("[REPO-005] [REPO-016] CI's check job runs lint and typecheck unconditionally, through checks", () => {
    const checks = ci.jobs["check"]!.steps.filter(
      (s) => s.run === "bun run checks",
    );
    expect(checks).toEqual([{ name: "Checks", run: "bun run checks" }]);
    const { scripts } = JSON.parse(committedPackageJson(root)) as {
      scripts: Record<string, string>;
    };
    expect(scripts["checks"]).toBe(
      "bun --filter @telescope/web prepare && bun run --parallel --no-exit-on-error spec:check release:check lint:files typecheck",
    );
    expect(scripts["lint:files"]).toBe(
      "bun run --parallel --no-exit-on-error 'oxlint --type-aware --disable-nested-config' 'eslint .' 'bun fmt --check'",
    );
  });

  it.each(["test-packages", "test-repo"])(
    "[RELEASE-007] [RELEASE-014] %s installs the schema, then runs its tests",
    (name) => {
      const script = name.replace("-", ":");
      expect(ci.jobs[name]!.steps).toEqual([
        {
          uses: "actions/checkout@v7",
          with: { "fetch-depth": 0, "persist-credentials": false },
        },
        { uses: "oven-sh/setup-bun@v2", with: { "bun-version": "1.5.0" } },
        NO_NODE,
        {
          uses: "actions/cache@v6",
          with: {
            path: "~/.bun/install/cache",
            key: "bun-${{ runner.os }}-${{ hashFiles('bun.lock') }}",
          },
        },
        UPSTREAM,
        { name: "Test", run: `bun run ${script}` },
      ]);
    },
  );

  it.each<
    [
      string,
      string,
      Record<string, string>,
      Record<string, string> | undefined,
      string,
    ]
  >([
    // Playwright's web server rebuilds under its own default base, /telescope.
    [
      "e2e",
      "the /telescope base",
      { BASE_PATH: "/telescope" },
      undefined,
      "playwright-report",
    ],
    [
      "e2e-delta",
      "the delta base and channel",
      { BASE_PATH: "/telescope/delta", TELESCOPE_CHANNEL: "delta" },
      { BASE_PATH: "/telescope/delta", TELESCOPE_CHANNEL: "delta" },
      "playwright-report-delta",
    ],
    [
      "e2e-root",
      "an empty base",
      { BASE_PATH: "" },
      { BASE_PATH: "" },
      "playwright-report-root",
    ],
  ])(
    "[ARCH-002] [RELEASE-011] %s builds and runs e2e under %s",
    (name, _base, env, e2eEnv, report) => {
      // Kills skipping or dropping a step, the base or channel on either step, and the install after the build.
      // Playwright's web server rebuilds, so the End-to-end tests step needs the channel as the Build step does.
      const job = ci.jobs[name]!;
      expect(job.steps).toEqual([
        {
          uses: "actions/checkout@v7",
          with: { "fetch-depth": 0, "persist-credentials": false },
        },
        { uses: "oven-sh/setup-bun@v2", with: { "bun-version": "1.5.0" } },
        NO_NODE,
        {
          uses: "actions/cache@v6",
          with: {
            path: "~/.bun/install/cache",
            key: "bun-${{ runner.os }}-${{ hashFiles('bun.lock') }}",
          },
        },
        UPSTREAM,
        { name: "Build", run: "bun run build", env },
        {
          name: "Install Playwright Chromium",
          run: "bunx --bun playwright install --with-deps chromium",
          "working-directory": "apps/web",
        },
        {
          name: "End-to-end tests",
          run: "bun run test:e2e",
          ...(e2eEnv && { env: e2eEnv }),
        },
        {
          name: "Upload Playwright report",
          if: "failure()",
          uses: "actions/upload-artifact@v7",
          with: {
            name: report,
            path: "apps/web/playwright-report/",
            "retention-days": 7,
          },
        },
      ]);
    },
  );
});

describe("prune grace [RELEASE-004]", () => {
  it("[RELEASE-004] never prunes an asset younger than twice the deploy job's timeout", () => {
    // Kills changing the deploy job's timeout or the prune's cutoff without the other, which lets a build
    // that a running deploy listed be pruned under it.
    const publish = loadWorkflow("publish.yml");
    const prune = publish.jobs["publish-delta"]!.steps.find(
      (s) => s.name === "Prune old assets",
    )!;
    const cutoffs = [...prune.run!.matchAll(/\$now - (\d+)\)/g)].map((m) =>
      Number(m[1]),
    );
    expect(cutoffs).toEqual([
      2 * publish.jobs["deploy"]!["timeout-minutes"]! * 60,
    ]);
  });
});
