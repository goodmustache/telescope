// SPDX-License-Identifier: Apache-2.0
// Tests for docs/specs/release.md: the structure and wiring of the workflows.
import { testEnv } from "./helpers/env.ts";
import { spawnSync } from "node:child_process";
import {
  cpSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import {
  escapeForLog,
  escapeRegExp,
  replaceUntilStable,
} from "../scripts/cli.mjs";
import { afterAll, describe, expect, it, vi } from "vitest";
import {
  HASH_FILES,
  evaluate,
  interpolate,
  loadWorkflow,
  removeTempDirs,
  root,
  runJob,
  shells,
  tempDir,
  type BunCall,
  type Job,
  type Need,
  type State,
  type Step,
  type Workflow,
} from "./helpers/workflow.ts";
import {
  committedLock,
  committedPackageJson,
  installedSchemaVersion,
  lockedSchemaObject,
} from "./helpers/lock.ts";
import { copyGuardGit } from "./helpers/repo.ts";
import { cupParagraph } from "./helpers/legal.ts";
import {
  CURL_ARGS,
  curlCalls,
  DEFAULT_DATA,
  writeCurlStub,
} from "./helpers/curl-stub.ts";
import { lex } from "../guard-git/source.mjs";
import { parse } from "yaml";

const workflow = loadWorkflow("publish.yml");
const ci = loadWorkflow("ci.yml");
const jobs = workflow.jobs;
const PUBLISH = ["publish-delta", "publish-semver"];
const GUARD = "github.ref == 'refs/heads/main'";
const read = (path: string) => readFileSync(join(root, path), "utf8");
const SCHEMA = "goodmustache/sf2e-schema";
/** The installed schema's version. A default semver build installs the pin, so the pin's tag is this version's. */
const INSTALLED = installedSchemaVersion(root);
const PIN = `github:${SCHEMA}#v${INSTALLED}`;
/** The short object name the real lockfile records for the schema: a prefix of the object the pin's tag names. */
const PINNED = lockedSchemaObject(committedLock(root));
/** The pin's annotated tag object, which starts with the lockfile's short name, and the commit it points at. */
const TAG = PINNED + "0".repeat(33);
const PIN_COMMIT = "c".repeat(40);
/** A lightweight pin tag's commit, which starts with the lockfile's short name. */
const LIGHT_COMMIT = PINNED + "1".repeat(33);
const UPSTREAMS = '"$RUNNER_TEMP/upstreams.json"';
const upstreamRun = (channel: string) =>
  `bun scripts/upstream.mjs install --channel ${channel} --out ${UPSTREAMS}`;
const UPSTREAM_ENV = {
  GH_TOKEN: "${{ github.token }}",
  SF2E_SCHEMA_REPO: "${{ vars.SF2E_SCHEMA_REPO }}",
  SF2E_SCHEMA_VERSION: "${{ vars.SF2E_SCHEMA_VERSION }}",
};
const REPO_GUARD = "bun run guard";
const ORDER_CHECK = `bun scripts/schema-order.mjs check --upstreams ${UPSTREAMS} --rebuild "$REBUILD"`;
const CHECKS = [
  "bun run typecheck",
  "bun run test:packages",
  "bun run test:repo",
];
const SETUP_BUN = "oven-sh/setup-bun@v2";
const CACHE_WITH = {
  path: "~/.bun/install/cache",
  key: "bun-${{ runner.os }}-${{ hashFiles('bun.lock') }}",
};
/** The step that puts a `node` on PATH that fails, so nothing a job runs can fall back to Node. */
const NO_NODE = `stub=\${RUNNER_TEMP:?}/no-node
mkdir -p "$stub"
printf '#!/bin/sh\\necho "node is not used here" >&2\\nexit 1\\n' > "$stub/node"
chmod +x "$stub/node"
echo "$stub" >> "$GITHUB_PATH"
`;
const BUN = /\bbun\b/;
const allSteps = (wf: Workflow) =>
  Object.values(wf.jobs).flatMap((j) => j.steps);
const isNoNode = (s: Step) => s.run === NO_NODE;
/** The steps that use a Node or pnpm action, or run `node` or `pnpm`; only the exact No node step is exempt. */
const forbidden = (wf: Workflow) =>
  allSteps(wf).filter(
    (s) =>
      /^(actions\/setup-node|pnpm\/action-setup)@/.test(s.uses ?? "") ||
      (!isNoNode(s) && /\b(pnpm|node)\b/.test(s.run ?? "")),
  );
const commitObject = (sha: string) => ({ type: "commit", sha });

const needsOf = (job: Job) =>
  job.needs === undefined ? [] : [job.needs].flat();
const transitive = (name: string): string[] =>
  needsOf(jobs[name]!).flatMap((n) => [n, ...transitive(n)]);
const uses = (job: Job, action: string) =>
  job.steps.filter((s) => s.uses?.startsWith(`${action}@`));
const stepIndex = (job: Job, text: string) => {
  const i = job.steps.findIndex((s) => s.run?.includes(text));
  expect(i, text).toBeGreaterThanOrEqual(0);
  return i;
};

const git = (dir: string, ...args: string[]) => {
  const r = spawnSync(
    "git",
    [
      "-c",
      "commit.gpgsign=false",
      "-c",
      "tag.gpgsign=false",
      "-c",
      "user.name=t",
      "-c",
      "user.email=t@example.com",
      ...args,
    ],
    { cwd: dir, encoding: "utf8", env: testEnv() },
  );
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

vi.setConfig({ testTimeout: 30_000 });
afterAll(removeTempDirs);

describe("triggers [RELEASE-004]", () => {
  it("[RELEASE-004] runs on pushes to main, one schedule and manually per channel", () => {
    expect(Object.keys(workflow.on).sort()).toEqual([
      "push",
      "schedule",
      "workflow_dispatch",
    ]);
    expect(workflow.on["push"]).toEqual({ branches: ["main"] });
    const schedule = workflow.on["schedule"] as { cron: string }[];
    expect(schedule).toHaveLength(1);
    expect(schedule[0]!.cron).toMatch(/^([1-9]|[1-5]\d) \*\/6 \* \* \*$/);
    const { inputs } = workflow.on["workflow_dispatch"] as {
      inputs: Record<string, { type: string; options: string[] }>;
    };
    expect(Object.keys(inputs)).toEqual(["channel"]);
    expect(inputs["channel"]).toMatchObject({
      type: "choice",
      options: ["delta", "semver"],
    });
  });

  it("[RELEASE-004] plans delta unless a manual run chose semver", () => {
    expect(jobs["plan-delta"]!.if).toBe(
      `${GUARD} && inputs.channel != 'semver'`,
    );
    expect(jobs["build-delta"]!.if).toBe(
      `${GUARD} && needs.plan-delta.outputs.build == 'true'`,
    );
  });

  it("[RELEASE-002] plans semver only on a push or a manual semver run", () => {
    expect(jobs["plan-semver"]!.if).toBe(
      `${GUARD} && (github.event_name == 'push' || inputs.channel == 'semver')`,
    );
    expect(jobs["build-semver"]!.if).toBe(
      `${GUARD} && (needs.plan-semver.outputs.release == 'true' || needs.plan-semver.outputs.rebuild == 'true')`,
    );
  });

  it("[RELEASE-002] plans semver with the full history, and passes the commit before the push", () => {
    const job = jobs["plan-semver"]!;
    expect(uses(job, "actions/checkout")[0]!.with).toMatchObject({
      "fetch-depth": 0,
    });
    const plan = job.steps.find((s) => s.run?.includes("release.mjs plan"))!;
    expect(plan.env).toEqual({ BEFORE: "${{ github.event.before }}" });
    expect(job.outputs).toEqual(
      Object.fromEntries(
        ["release", "rebuild", "tag"].map((k) => [
          k,
          `\${{ steps.${plan.id}.outputs.${k} }}`,
        ]),
      ),
    );
  });

  it("[RELEASE-002] a rebuild checks out the tag", () => {
    expect(
      uses(jobs["build-semver"]!, "actions/checkout")[0]!.with!["ref"],
    ).toBe(
      "${{ needs.plan-semver.outputs.rebuild == 'true' && format('refs/tags/{0}', needs.plan-semver.outputs.tag) || github.sha }}",
    );
  });
});

describe("publish order [RELEASE-004]", () => {
  it("[RELEASE-004] publish-delta uploads assets before it moves the tag, and prunes after", () => {
    const job = jobs["publish-delta"]!;
    const create = stepIndex(job, "release create delta");
    const upload = stepIndex(job, "release upload delta");
    const move = stepIndex(job, "git/refs/tags/delta");
    const prune = stepIndex(job, "releases/assets/");
    expect(Math.max(create, upload)).toBeLessThan(move);
    expect(move).toBeLessThan(prune);
  });

  it("[RELEASE-005] nothing replaces an uploaded asset", () => {
    expect(read(".github/workflows/publish.yml")).not.toContain("--clobber");
  });

  it.each([
    ["publish.yml", "build-delta"],
    ["publish.yml", "build-semver"],
    ["ci.yml", "check"],
    ["ci.yml", "test-packages"],
    ["ci.yml", "test-repo"],
    ["ci.yml", "e2e"],
    ["ci.yml", "e2e-delta"],
    ["ci.yml", "e2e-root"],
  ])(
    "[RELEASE-007] no check, test or build step of %s %s can be skipped",
    (file, name) => {
      const job = loadWorkflow(file).jobs[name]!;
      const conditional = job.steps
        .filter((s) => s.run !== undefined && "if" in s)
        .map((s) => s.name ?? s.run);
      expect(conditional).toEqual([]);
    },
  );

  it("[RELEASE-003] generated notes are used only with a start tag", () => {
    const text = read(".github/workflows/publish.yml");
    const lines = text
      .split("\n")
      .filter((l) => l.includes("--generate-notes"));
    expect(lines.length).toBeGreaterThan(0);
    for (const l of lines)
      expect(l).toMatch(/--generate-notes --notes-start-tag "\$PREVIOUS"/);
  });

  it("[RELEASE-003] publish.yml's CUP_NOTICE equals LEGAL.md's CUP paragraph", () => {
    expect(workflow.env?.["CUP_NOTICE"]).toBe(cupParagraph(root));
  });

  it("[RELEASE-003] the notes come from plan-semver in their own artifact", () => {
    const plan = uses(jobs["plan-semver"]!, "actions/upload-artifact");
    expect(plan.map((s) => s.with)).toEqual([
      expect.objectContaining({ name: "notes", path: "notes.md" }),
    ]);
    const names = uses(
      jobs["publish-semver"]!,
      "actions/download-artifact",
    ).map((s) => String(s.with!["name"]));
    expect(names.sort()).toEqual(["notes", "semver"]);
  });
});

/** `text` without its parenthesised groups, nested ones included. */
const withoutGroups = (text: string) =>
  replaceUntilStable(text, /\([^()]*\)/g, "");

describe("channel independence and permissions [RELEASE-007]", () => {
  it("[RELEASE-007] has exactly the planned jobs", () => {
    expect(Object.keys(jobs).sort()).toEqual(
      [
        "build-delta",
        "build-semver",
        "deploy",
        "plan-delta",
        "plan-semver",
        "publish-delta",
        "publish-semver",
      ].sort(),
    );
  });

  it.each(Object.keys(jobs))("[RELEASE-007] %s runs only on main", (name) => {
    const condition = jobs[name]!.if!;
    expect(condition === GUARD || condition.startsWith(`${GUARD} && `)).toBe(
      true,
    );
    // A top-level || would bypass the guard.
    expect(withoutGroups(jobs[name]!.if!)).not.toContain("||");
  });

  it("[RELEASE-007] strips nested parentheses before looking for a top-level ||", () => {
    expect(withoutGroups("a && (b || (c || d))")).toBe("a && ");
    expect(withoutGroups("a && (b || (c || d)) || e")).toContain("||");
  });

  it("[RELEASE-007] no delta job needs a semver job or the reverse", () => {
    for (const name of Object.keys(jobs).filter((n) => n !== "deploy")) {
      const other = name.endsWith("-delta") ? "-semver" : "-delta";
      expect(
        transitive(name).filter((n) => n.endsWith(other)),
        name,
      ).toEqual([]);
    }
    expect(transitive("publish-delta")).toEqual(["build-delta", "plan-delta"]);
    expect(new Set(transitive("publish-semver"))).toEqual(
      new Set(["plan-semver", "build-semver"]),
    );
  });

  it("[RELEASE-007] only the publish jobs can write contents", () => {
    expect(workflow.permissions).toEqual({});
    for (const [name, job] of Object.entries(jobs)) {
      const expected = PUBLISH.includes(name)
        ? { contents: "write" }
        : name === "deploy"
          ? { contents: "read", pages: "write", "id-token": "write" }
          : name.startsWith("build-")
            ? { contents: "read", pages: "read" }
            : { contents: "read" };
      expect(job.permissions, name).toEqual(expected);
    }
  });

  it.each(PUBLISH)(
    "[RELEASE-007] %s doesn't check out the repository or run its dependencies",
    (name) => {
      const job = jobs[name]!;
      expect(uses(job, "actions/checkout")).toEqual([]);
      expect(JSON.stringify(job)).not.toContain("pnpm");
      // runs-on: ubuntu-latest holds "bun", so the steps are searched, not the whole job.
      for (const s of job.steps)
        expect([s.run ?? "", s.uses ?? ""].join("\n")).not.toMatch(BUN);
      expect(
        job.steps
          .filter((s) => s.uses)
          .every((s) => s.uses!.startsWith("actions/download-artifact@")),
      ).toBe(true);
      expect(job.env).toMatchObject({
        GH_REPO: "${{ github.repository }}",
        GH_TOKEN: "${{ github.token }}",
      });
    },
  );

  it.each(PUBLISH)(
    "[RELEASE-007] %s queues every pending run in its own concurrency group",
    (name) => {
      expect(jobs[name]!.concurrency).toEqual({
        group: name.replace("publish-", ""),
        queue: "max",
      });
    },
  );

  it.each(Object.entries(jobs))(
    "[RELEASE-007] checkouts of job %s keep no credentials",
    (name, job) => {
      for (const s of uses(job, "actions/checkout"))
        expect(s.with, name).toMatchObject({ "persist-credentials": false });
    },
  );

  it.each(["publish.yml", "ci.yml"])(
    "[RELEASE-007] %s run blocks use bash and take values only from the environment",
    (file) => {
      const wf = loadWorkflow(file);
      expect(wf.defaults).toEqual({ run: { shell: "bash" } });
      const steps: Step[] = Object.values(wf.jobs).flatMap((j) => j.steps);
      for (const s of steps) {
        expect(s.shell).toBeUndefined();
        expect(s.run ?? "").not.toContain("${{");
      }
    },
  );

  it("[RELEASE-007] deploy runs when either publish job succeeds, and on every scheduled run", () => {
    const job = jobs["deploy"]!;
    expect(needsOf(job).sort()).toEqual(PUBLISH);
    expect(job.if).toBe(
      `${GUARD} && !cancelled() && (needs.publish-delta.result == 'success' || needs.publish-semver.result == 'success' || github.event_name == 'schedule')`,
    );
    expect(job.concurrency).toEqual({
      group: "pages",
      "cancel-in-progress": false,
    });
  });

  it("[RELEASE-005] deploy assembles the site without installing dependencies", () => {
    const job = jobs["deploy"]!;
    expect(
      job.steps.flatMap((s) => (s.run === undefined ? [] : [s.run])),
    ).toEqual([NO_NODE, "bun scripts/pages.mjs --out _site", "sleep 30"]);
    expect(JSON.stringify(job)).not.toContain("pnpm");
    for (const s of job.steps)
      expect(s.run ?? "").not.toMatch(/\bbun (install|add)\b/);
    expect(uses(job, "actions/cache")).toEqual([]);
    expect(job.environment).toEqual({
      name: "github-pages",
      url: "${{ steps.redeploy.outputs.page_url || steps.deploy.outputs.page_url }}",
    });
    expect(
      job.steps
        .filter((s) => s.id === "deploy" || s.id === "redeploy")
        .map((s) => s.uses),
    ).toEqual(["actions/deploy-pages@v5", "actions/deploy-pages@v5"]);
    expect(uses(job, "actions/upload-pages-artifact")[0]!.with).toMatchObject({
      path: "_site",
    });
  });

  it("[RELEASE-007] deploy retries a failed deploy once, after a wait, within the job's timeout", () => {
    // Kills dropping the retry, retrying a deploy that passed, retrying without the wait, or a job timeout too short
    // for two attempts. deploy-pages times an attempt out after 10 minutes (its default, so no step sets it), counted
    // from the deployment's creation and checked after a status poll. A wait between polls can reach the 30 s poll cap plus the 16.4 s error backoff,
    // with +-20% jitter.
    const job = jobs["deploy"]!;
    const upload = job.steps.findIndex(
      (s) => s.uses?.startsWith("actions/upload-pages-artifact@") === true,
    );
    const tail = job.steps.slice(upload + 1);
    const failed = "steps.deploy.outcome == 'failure'";
    expect(
      tail.map((s) => [
        s.name,
        s.id,
        s.uses ?? s.run,
        s.if,
        s["continue-on-error"],
      ]),
    ).toEqual([
      ["Deploy", "deploy", "actions/deploy-pages@v5", undefined, true],
      ["Wait before retrying", undefined, "sleep 30", failed, undefined],
      [
        "Retry the deploy",
        "redeploy",
        "actions/deploy-pages@v5",
        failed,
        undefined,
      ],
    ]);
    for (const s of uses(job, "actions/deploy-pages"))
      expect(s.with).not.toHaveProperty("timeout");
    const attempt = 10 + ((30 + 16.383) * 1.2) / 60;
    const setup = 1;
    const wait = 0.5;
    expect(setup + 2 * attempt + wait).toBeLessThanOrEqual(
      job["timeout-minutes"]!,
    );
  });
});

describe("the publish workflow", () => {
  it("[RELEASE-007] has no concurrency group of its own", () => {
    expect(workflow).not.toHaveProperty("concurrency");
  });

  it.each(Object.keys(jobs))("[RELEASE-007] %s has a timeout", (name) => {
    expect(jobs[name]!["timeout-minutes"]).toBe(
      name === "deploy" ? 25 : name.startsWith("build-") ? 15 : 10,
    );
  });

  const runSteps = Object.entries(jobs).flatMap(([job, j]) =>
    j.steps
      .filter((s) => s.run !== undefined)
      .map((s): [string, string] => [`${job}: ${s.name}`, s.run!]),
  );
  const code = (run: string) =>
    run
      .split("\n")
      .filter((l) => !/^\s*#/.test(l))
      .join("\n");
  /** A direct call of gh or jq: the word, quoted or not, after a start of command, a substitution or a pipe. */
  const DIRECT = /(^|[\s;&|(!$`"'{])["']?(gh|jq)["']?(?=[\s;|&)`]|$)/m;

  it.each([
    ["gh api x", true],
    ["`gh api x`", true],
    ['"gh" api x', true],
    ["'jq' .", true],
    ["x=$(gh api x)", true],
    ["x | jq .", true],
    ["a && jq", true],
    ["run_gh '' api x", false],
    ["run_jq -r .id", false],
    ['run_jq -r "$escape_jq"', false],
    ["run_jq -r \"$id_jq\"' .id | id'", false],
    ["gh pr list --jq .x", true],
    ["run_gh '' pr list --jq .x", false],
  ])(
    "[RELEASE-009] the direct-call check reads %j as a direct call: %s",
    (line, direct) => {
      expect(DIRECT.test(code(line))).toBe(direct);
    },
  );

  it("[RELEASE-009] the direct-call check skips comments", () => {
    expect(DIRECT.test(code("# gh api x\nrun_gh '' api x"))).toBe(false);
  });

  it.each(runSteps)(
    "[RELEASE-009] %s calls gh and jq only through run_gh and run_jq",
    (_name, run) => {
      expect(code(run)).not.toMatch(DIRECT);
      expect(run).not.toMatch(/\b(relay|run_gh|run_jq)\(\)/);
      expect(run).not.toMatch(/\b(escape_jq|id_jq)=/);
      if (/\b(run_gh|run_jq|relay|escape_jq|id_jq)\b/.test(run))
        expect(run).toMatch(/^set -euo pipefail\neval "\$GH_HELPERS"$/m);
    },
  );

  it("[RELEASE-009] defines the helpers once, in the workflow's env", () => {
    const helpers = workflow.env?.["GH_HELPERS"] ?? "";
    for (const f of ["relay", "run_gh", "run_jq"])
      expect(helpers).toMatch(new RegExp(`^${escapeRegExp(f)}\\(\\) `, "m"));
    for (const v of ["escape_jq", "id_jq"])
      expect(helpers).toMatch(new RegExp(`^${escapeRegExp(v)}='`, "m"));
    for (const j of Object.values(jobs))
      expect(j.env ?? {}).not.toHaveProperty("GH_HELPERS");
  });

  /** Runs `script` under `bash` with the workflow's helpers loaded. */
  const helpers = (
    bash: string,
    script: string,
    args: string[],
    vars: Record<string, string> = {},
  ) =>
    spawnSync(
      bash,
      [
        "--noprofile",
        "--norc",
        "-eo",
        "pipefail",
        "-c",
        `eval "$GH_HELPERS"; ${script}`,
        "bash",
        ...args,
      ],
      {
        encoding: "utf8",
        env: testEnv({ GH_HELPERS: workflow.env?.["GH_HELPERS"], ...vars }),
        maxBuffer: 64 * 1024 * 1024,
      },
    );

  it.each(shells)(
    "[RELEASE-009] escape_jq in %s writes what escapeForLog writes",
    (bash) => {
      const inputs = [
        ...Array.from(
          { length: 0x7f },
          (_, i) => `a${String.fromCharCode(i + 1)}b`,
        ),
        "##[error]x",
        "::error::x\n::warning::y",
        "a\u2028b\u2029c",
        "\u00e9\u{1f600}",
        "",
      ];
      const r = helpers(
        bash,
        `jq -rn --args "\\$ARGS.positional[] | $escape_jq" "$@"`,
        inputs,
      );
      expect(r.stderr).toBe("");
      expect(r.stdout.split("\n").slice(0, -1)).toEqual(
        inputs.map(escapeForLog),
      );
    },
  );

  it.each(shells)(
    "[RELEASE-009] relay in %s ends the step with the tool's stderr escaped, a NUL included",
    (bash) => {
      const temp = tempDir("relay-");
      const content = "a\u0000b\n::error::x##[error]y\u2028";
      writeFileSync(join(temp, "stderr"), content);
      const r = helpers(bash, "relay gh; echo after", [], {
        RUNNER_TEMP: temp,
      });
      expect(r.status).toBe(1);
      expect(r.stdout).toBe("");
      expect(r.stderr).toBe(`::error::gh failed: ${escapeForLog(content)}\n`);
    },
  );

  it.each(shells)(
    "[RELEASE-009] relay in %s drops the report's trailing line breaks only",
    (bash) => {
      const temp = tempDir("relay-");
      writeFileSync(join(temp, "stderr"), "a\n\n\nb\n\n");
      const r = helpers(bash, "relay gh", [], { RUNNER_TEMP: temp });
      expect(r.status).toBe(1);
      expect(r.stderr).toBe(
        `::error::gh failed: ${escapeForLog("a\n\n\nb")}\n`,
      );
    },
  );

  it.each(shells)(
    "[RELEASE-009] relay in %s relays a report of more than 2 MB whole",
    (bash) => {
      const temp = tempDir("relay-");
      const content = `${"x".repeat(3 * 1024 * 1024)}#end`;
      writeFileSync(join(temp, "stderr"), content);
      const r = helpers(bash, "relay jq", [], { RUNNER_TEMP: temp });
      expect(r.status).toBe(1);
      expect(r.stderr).toBe(`::error::jq failed: ${escapeForLog(content)}\n`);
    },
  );
});

describe("builds", () => {
  it.each(["delta", "semver"])(
    "[RELEASE-004] build-%s runs the tree guard, installs the schema, checks, then builds the site within a time limit",
    (channel) => {
      const job = jobs[`build-${channel}`]!;
      expect(job["timeout-minutes"]).toBe(15);
      const runs = job.steps.flatMap((s) => (s.run ? [s.run.trim()] : []));
      expect(runs.slice(0, -1)).toEqual([
        NO_NODE.trim(),
        REPO_GUARD,
        upstreamRun(channel),
        ...(channel === "semver" ? [ORDER_CHECK] : []),
        ...CHECKS,
      ]);
      expect(runs.at(-1)).toContain(
        `bun scripts/build-site.mjs --channel ${channel} --commit "${channel === "delta" ? "$GITHUB_SHA" : "$commit"}" --upstreams ${UPSTREAMS} --base-path "$BASE_PATH_INPUT" --out _site`,
      );
      const at = (f: (s: Step) => boolean) => job.steps.findIndex(f);
      const guard = at((s) => s.run === REPO_GUARD);
      const cache = at((s) => s.uses?.startsWith("actions/cache@") === true);
      const install = at((s) => s.name === "Install the schema");
      expect(job.steps[guard]!.name).toBe("Repo guard");
      expect([cache - 1, cache + 1]).toEqual([guard, install]);
    },
  );

  it.each(["delta", "semver"])(
    "[RELEASE-014] build-%s runs only checkout, setup-bun, No node, the tree guard and the cache before the upstream install",
    (channel) => {
      const job = jobs[`build-${channel}`]!;
      const install = job.steps.findIndex((s) =>
        s.run?.includes("scripts/upstream.mjs"),
      );
      expect(job.steps.slice(0, install).map((s) => s.uses ?? s.run)).toEqual([
        "actions/checkout@v7",
        SETUP_BUN,
        NO_NODE,
        REPO_GUARD,
        "actions/cache@v6",
      ]);
      expect(job.steps[install]!.run!.trim()).toBe(upstreamRun(channel));
    },
  );

  it.each(["delta", "semver"])(
    "[RELEASE-007] build-%s reads the Pages base from configure-pages, the step right before the site",
    (channel) => {
      const job = jobs[`build-${channel}`]!;
      expect(job.permissions).toEqual({ contents: "read", pages: "read" });
      expect(uses(job, "actions/configure-pages")).toHaveLength(1);
      const site = job.steps.findIndex((s) =>
        s.run?.includes("scripts/build-site.mjs"),
      );
      const pages = job.steps[site - 1]!;
      expect([pages.uses, pages.id]).toEqual([
        "actions/configure-pages@v6",
        "pages",
      ]);
      expect(job.steps[site]!.env).toEqual({
        BASE_PATH_INPUT: "${{ steps.pages.outputs.base_path }}",
        SF2E_DATA_URL: "${{ vars.SF2E_DATA_URL }}",
      });
    },
  );

  it.each(["delta", "semver"])(
    "[RELEASE-007] the site build of build-%s runs under DO_NOT_TRACK from the workflow's env",
    (channel) => {
      const job = jobs[`build-${channel}`]!;
      const site = job.steps.find((s) =>
        s.run?.includes("scripts/build-site.mjs"),
      )!;
      expect(workflow.env?.["DO_NOT_TRACK"]).toBe("1");
      expect(job.env?.["DO_NOT_TRACK"]).toBeUndefined();
      expect(site.env?.["DO_NOT_TRACK"]).toBeUndefined();
    },
  );

  it("[RELEASE-014] the README says what the code does: the schema variables are read by the install steps and the delta plan reads only SF2E_SCHEMA_REPO", () => {
    const readme = read("README.md");
    expect(readme).toContain(
      "Only the schema install steps and the delta plan read the schema variables (the plan reads only `SF2E_SCHEMA_REPO`), and only the publish build steps read `SF2E_DATA_URL`.",
    );
    const steps = [workflow, ci]
      .flatMap((w) => Object.values(w.jobs))
      .flatMap((j) => j.steps);
    const reading = (name: string) => {
      const found = steps.filter((s) =>
        JSON.stringify(s.env ?? {}).includes(`vars.${name}`),
      );
      expect(found.length).toBeGreaterThan(0);
      return found;
    };
    expect(
      reading("SF2E_SCHEMA_VERSION").every((s) =>
        s.run?.includes("scripts/upstream.mjs install"),
      ),
    ).toBe(true);
    const plans = reading("SF2E_SCHEMA_REPO").filter((s) =>
      s.run?.includes("scripts/delta.mjs plan"),
    );
    expect(plans).toHaveLength(1);
    expect(
      Object.keys(plans[0]!.env!).filter((n) => n.startsWith("SF2E_")),
    ).toEqual(["SF2E_SCHEMA_REPO"]);
    expect(
      reading("SF2E_DATA_URL").every((s) =>
        s.run?.includes("scripts/build-site.mjs"),
      ),
    ).toBe(true);
  });

  /**
   * A repository with the real scripts, the web app's build-setting modules, the schema lines, the schema pin and the root package.json at
   * version 1.2.3, whose HEAD isn't the run's commit. Its lockfile and root package.json are `source`'s at HEAD, because an
   * install that overrides the schema rewrites both in the working tree before `bun run test` runs these tests.
   */
  function workRepo(source = root) {
    const dir = tempDir("repo-");
    cpSync(join(root, "scripts"), join(dir, "scripts"), { recursive: true });
    copyGuardGit(dir);
    mkdirSync(join(dir, "apps", "web"), { recursive: true });
    for (const f of APP_FILES)
      cpSync(join(root, "apps", "web", f), join(dir, "apps", "web", f));
    mkdirSync(join(dir, "packages", "ruleset"), { recursive: true });
    const ruleset = JSON.parse(read("packages/ruleset/package.json"));
    ruleset.dependencies["@goodmustache/sf2e-schema"] = PIN;
    writeFileSync(
      join(dir, "packages", "ruleset", "package.json"),
      JSON.stringify(ruleset, null, 2),
    );
    cpSync(join(root, SCHEMA_LINES), join(dir, SCHEMA_LINES));
    writeFileSync(join(dir, "bun.lock"), committedLock(source));
    const pkg = JSON.parse(committedPackageJson(source));
    writeFileSync(
      join(dir, "package.json"),
      JSON.stringify({ ...pkg, version: "1.2.3" }, null, 2),
    );
    git(dir, "init", "-q");
    git(dir, "add", ".");
    git(dir, "commit", "-q", "-m", "a");
    git(dir, "commit", "-q", "--allow-empty", "-m", "b");
    // A rebuild's checkout isn't at the run's commit.
    return {
      work: dir,
      sha: git(dir, "rev-parse", "HEAD"),
      runSha: git(dir, "rev-parse", "HEAD~1"),
    };
  }
  const SCHEMA_LINES = "packages/ruleset/src/schema-lines.ts";
  const APP_FILES = ["base-path.ts", "csp.ts", "repository.ts"];

  /** A clone of the repository at HEAD, with `change` made to its working tree. */
  function clone(change: (dir: string) => void) {
    const dir = join(tempDir("clone-"), "src");
    git(root, "clone", "-q", "--no-checkout", root, dir);
    git(dir, "checkout", "-q", "--detach", git(root, "rev-parse", "HEAD"));
    change(dir);
    return dir;
  }
  it("[RELEASE-013] a clone whose package.json has overrides and whose bun.lock follows them in the working tree only is read at HEAD", () => {
    // As an install that overrides the schema leaves the checkout before the tests run.
    const dir = clone((dir) => {
      const pkg = join(dir, "package.json");
      const overrides = {
        "@goodmustache/sf2e-schema": `github:fork/schema#${"1".repeat(40)}`,
      };
      writeFileSync(
        pkg,
        JSON.stringify(
          { ...JSON.parse(readFileSync(pkg, "utf8")), overrides },
          null,
          2,
        ),
      );
      const lock = join(dir, "bun.lock");
      writeFileSync(
        lock,
        readFileSync(lock, "utf8")
          .replace(
            /("@goodmustache\/sf2e-schema@github:)[^#"]+#[0-9a-f]+/g,
            "$1fork/schema#1111111",
          )
          .replace(
            /"goodmustache-sf2e-schema-[0-9a-f]+"/g,
            '"fork-schema-1111111"',
          ),
      );
    });
    expect(committedLock(dir)).toBe(committedLock(root));
    expect(committedPackageJson(dir)).toBe(committedPackageJson(root));
    const { work } = workRepo(dir);
    expect(readFileSync(join(work, "bun.lock"), "utf8")).toBe(
      committedLock(root),
    );
    expect(
      JSON.parse(readFileSync(join(work, "package.json"), "utf8")),
    ).toEqual({
      ...JSON.parse(committedPackageJson(root)),
      version: "1.2.3",
    });
  });
  const SOURCES: [string, () => string][] = [
    ["the repository", () => root],
    [
      "a clone whose committed bun.lock copies the schema's entry per workspace, as the Bun Dependabot runs writes it",
      () =>
        clone((dir) => {
          const lock = join(dir, "bun.lock");
          const text = readFileSync(lock, "utf8");
          // A lock that already has the copies, as one Dependabot wrote, is used as committed.
          if (text.includes('"@telescope/character/@goodmustache/sf2e-schema"'))
            return;
          const copied = text.replace(
            /^( {4})"@goodmustache\/sf2e-schema": (\[.*\],)$/m,
            (line, indent: string, entry: string) =>
              `${line}\n${indent}"@telescope/character/@goodmustache/sf2e-schema": ${entry}\n${indent}"@telescope/ruleset/@goodmustache/sf2e-schema": ${entry}`,
          );
          if (copied === text)
            throw new Error(
              "bun.lock has no one-line @goodmustache/sf2e-schema entry to copy",
            );
          writeFileSync(lock, copied);
          git(dir, "commit", "-q", "-am", "copies");
        }),
    ],
  ];

  it("[RELEASE-008] the work repository holds the scripts, the build-setting modules, the schema lines, the pin, HEAD's lockfile, and HEAD's root package at 1.2.3", () => {
    const { work } = workRepo();
    const scripts = readdirSync(join(root, "scripts")).map(
      (f) => `scripts/${f}`,
    );
    const files = [
      ...scripts,
      "guard-git/forbidden.mjs",
      "guard-git/log.mjs",
      ...APP_FILES.map((f) => `apps/web/${f}`),
      "bun.lock",
      "package.json",
      "packages/ruleset/package.json",
      SCHEMA_LINES,
    ];
    expect(git(work, "ls-files").split("\n")).toEqual(files.sort());
    expect(readdirSync(work).sort()).toEqual([
      ".git",
      "apps",
      "bun.lock",
      "guard-git",
      "package.json",
      "packages",
      "scripts",
    ]);
    expect(readdirSync(join(work, "apps", "web")).sort()).toEqual(APP_FILES);
    const pkg = JSON.parse(readFileSync(join(work, "package.json"), "utf8"));
    expect(pkg).toEqual({
      ...JSON.parse(committedPackageJson(root)),
      version: "1.2.3",
    });
    expect(pkg.type).toBe("module");
    expect(
      JSON.parse(
        readFileSync(join(work, "packages", "ruleset", "package.json"), "utf8"),
      ).dependencies["@goodmustache/sf2e-schema"],
    ).toBe(PIN);
    expect(readFileSync(join(work, "bun.lock"), "utf8")).toBe(
      committedLock(root),
    );
  });

  const SCHEMA_DELTA = "e".repeat(40);
  /**
   * A schema repository with the pin's tag and a complete delta build of SCHEMA_DELTA. The pin's tag is annotated (the
   * tag object TAG, pointing at PIN_COMMIT) or lightweight (LIGHT_COMMIT); the lockfile's short name begins either object.
   */
  const schemaRepo = (
    pinTag: "annotated" | "lightweight" = "annotated",
  ): Partial<State> => {
    const info = JSON.stringify({
      channel: "delta",
      version: INSTALLED,
      commit: SCHEMA_DELTA,
      upstreams: {},
    });
    const names = [
      `site-${SCHEMA_DELTA}-3-1.tar.gz`,
      `version-${SCHEMA_DELTA}-3-1.json`,
      `sf2e-schema-${SCHEMA_DELTA}-3-1.tar.gz`,
    ];
    return {
      refs: {
        [`tags/v${INSTALLED}`]:
          pinTag === "annotated"
            ? { type: "tag", sha: TAG }
            : commitObject(LIGHT_COMMIT),
        "tags/delta": commitObject(SCHEMA_DELTA),
      },
      tags: pinTag === "annotated" ? { [TAG]: commitObject(PIN_COMMIT) } : {},
      releases: [
        {
          id: 70,
          tag_name: "delta",
          draft: false,
          prerelease: true,
          assets: names.map((name, i) => ({
            id: 71 + i,
            name,
            state: "uploaded",
            text: info,
          })),
        },
      ],
    };
  };
  const buildNeeds = (channel: string): Record<string, Need> =>
    channel === "delta"
      ? { "plan-delta": { outputs: { build: "true" } } }
      : {
          "plan-semver": {
            outputs: { release: "true", rebuild: "false", tag: "v1.2.3" },
          },
        };
  const list = (file: string) =>
    spawnSync("tar", ["-tzf", file], { encoding: "utf8", env: testEnv() })
      .stdout.split("\n")
      .filter((l) => l && !l.endsWith("/"))
      .sort();
  const BUILD =
    "--no-env-file --config=<f> --bun --filter @telescope/web build";
  /** Each call of the stub bun: its arguments, joined by spaces. */
  const calls = (bun: BunCall[]) => bun.map((c) => c.argv.join(" "));
  /**
   * The build job's steps after one that puts the stub `curl` first on PATH, so the semver build's data check reaches
   * no network, and the calls the stub logged, with their env names.
   */
  const withCurl = (channel: string) => {
    const dir = tempDir("curl-");
    writeCurlStub(dir, { body: DATA, status: "200" });
    return {
      steps: [
        { name: "Stub curl", run: `echo '${dir}' >> "$GITHUB_PATH"\n` },
        ...jobs[`build-${channel}`]!.steps,
      ],
      curl: () =>
        curlCalls(dir).map(({ argv, env }) => ({
          argv,
          env: Object.keys(env).sort(),
        })),
    };
  };
  /** The semver data's version.json, built with the schema the tests install. */
  const DATA = JSON.stringify({
    channel: "semver",
    version: "0.1.0",
    commit: "d".repeat(40),
    upstreams: {
      "sf2e-schema": { repo: SCHEMA, ref: `v${INSTALLED}`, commit: PIN_COMMIT },
    },
  });
  /** What the stub `curl` logs for a build: a semver build checks the default data site's version.json once, with only PATH and HOME. */
  const expectedCurl = (channel: string) =>
    channel === "semver"
      ? [{ argv: [...CURL_ARGS, DEFAULT_DATA], env: ["HOME", "PATH"] }]
      : [];

  describe.each(SOURCES)("from %s", (_source, source) => {
    it.each<
      [
        string,
        string,
        Record<string, string>,
        string,
        "annotated" | "lightweight",
      ]
    >([
      ["delta", "the default schema", {}, SCHEMA, "annotated"],
      ["semver", "the default schema", {}, SCHEMA, "annotated"],
      [
        "semver",
        "the default schema and a lightweight pin tag",
        {},
        SCHEMA,
        "lightweight",
      ],
      [
        "delta",
        "an overridden schema",
        { SF2E_SCHEMA_REPO: "fork/schema", SF2E_SCHEMA_VERSION: "v9.9.9" },
        "fork/schema",
        "annotated",
      ],
      [
        "semver",
        "an overridden schema",
        {
          SF2E_SCHEMA_REPO: "fork/schema",
          SF2E_SCHEMA_VERSION: `v${INSTALLED}`,
        },
        "fork/schema",
        "annotated",
      ],
    ])(
      "[RELEASE-005] [RELEASE-014] build-%s with %s produces the assets",
      async (channel, _name, vars, repo, pinTag) => {
        const { work, sha, runSha } = workRepo(source());
        const needs = buildNeeds(channel);
        const { steps, curl } = withCurl(channel);
        const r = await runJob({
          job: `build-${channel}`,
          shell: shells[0]!,
          work,
          sha: runSha,
          runId: "41",
          attempt: "2",
          needs,
          vars,
          pagesBase: "/telescope",
          steps,
          state: { repos: { [repo]: schemaRepo(pinTag) } },
        });
        expect(r.failed, r.output).toBeUndefined();
        expect(curl()).toEqual(expectedCurl(channel));
        expect(r.ok).toBe(true);
        const frozen =
          channel === "semver" && repo === SCHEMA ? " --frozen-lockfile" : "";
        expect(calls(r.bun)).toEqual([
          "run guard",
          `--no-env-file --config=<f> install --linker isolated${frozen}`,
          ...CHECKS.map((c) => c.replace("bun ", "")),
          BUILD,
        ]);
        // The install's and the build's config is one empty file outside the work tree.
        for (const c of [r.bun[1]!, r.bun[5]!]) {
          expect(c.configFile).not.toBe(null);
          expect(c.configFile!.startsWith(work)).toBe(false);
          expect(c.configSize).toBe(0);
        }
        expect(r.bun.every((c) => !c.ghToken)).toBe(true);
        // The installed schema's version is checked by install, not passed to the checks.
        const tests = r.bun.filter((c) =>
          c.argv.join(" ").startsWith("run test:"),
        );
        expect(tests.map((c) => c.expected)).toEqual([null, null]);

        const uploaded = uses(
          jobs[`build-${channel}`]!,
          "actions/upload-artifact",
        )[0]!.with!;
        expect(uploaded).toMatchObject({
          name: channel,
          path: "_out",
          "if-no-files-found": "error",
        });
        expect(r.uploads).toEqual({
          [channel]: ["site.tar.gz", "version.json"],
        });
        const out = join(work, "_out");
        const pinned = pinTag === "annotated" ? PIN_COMMIT : LIGHT_COMMIT;
        const upstream = {
          repo,
          ref: channel === "delta" ? "delta" : `v${INSTALLED}`,
          commit: channel === "delta" ? SCHEMA_DELTA : pinned,
        };
        expect(
          JSON.parse(readFileSync(join(out, "version.json"), "utf8")),
        ).toEqual({
          channel,
          version: "1.2.3",
          commit: channel === "delta" ? runSha : sha,
          upstreams: { "sf2e-schema": upstream },
        });
        expect(list(join(out, "site.tar.gz"))).toEqual([
          "./index.html",
          "./version.json",
        ]);
      },
    );
  });

  it.each([
    ["delta", "/fork", "/fork/delta"],
    ["semver", "/fork", "/fork"],
    ["delta", "", "/delta"],
    ["semver", "", ""],
  ])(
    "[RELEASE-008] build-%s with the Pages base %j builds the site under %j",
    async (channel, pagesBase, base) => {
      const { work, runSha } = workRepo();
      const { steps, curl } = withCurl(channel);
      const r = await runJob({
        job: `build-${channel}`,
        shell: shells[0]!,
        work,
        sha: runSha,
        needs: buildNeeds(channel),
        pagesBase,
        steps,
        state: { repos: { [SCHEMA]: schemaRepo() } },
      });
      expect(r.failed, r.output).toBeUndefined();
      expect(curl()).toEqual(expectedCurl(channel));
      expect(
        r.bun.filter((c) => c.argv.join(" ") === BUILD).map((c) => c.basePath),
      ).toEqual([base]);
    },
  );

  /** Runs build-semver in `repository`, which only the release order check sees, with the schema tag `newer` released too. */
  const orderedBuild = async (repository: string, newer?: string) => {
    const { work, runSha } = workRepo();
    const { steps } = withCurl("semver");
    const schema = schemaRepo();
    if (newer !== undefined)
      schema.refs![`tags/${newer}`] = commitObject(LIGHT_COMMIT);
    return runJob({
      job: "build-semver",
      shell: shells[0]!,
      work,
      sha: runSha,
      needs: buildNeeds("semver"),
      pagesBase: "",
      steps: steps.map((s) =>
        s.name === "Check the release order"
          ? { ...s, env: { ...s.env, GITHUB_REPOSITORY: repository } }
          : s,
      ),
      state: { repos: { [SCHEMA]: schema, [repository]: { releases: [] } } },
    });
  };
  const [MAJOR, MINOR] = INSTALLED.split(".").map(Number) as [number, number];
  const LINE = `${MAJOR}.${MINOR}`;

  it("[RELEASE-019] build-semver builds a version on the newest schema line", async () => {
    const r = await orderedBuild("goodmustache/telescope");
    expect(r.failed, r.output).toBeUndefined();
    expect(r.output).toContain(
      `schema ${LINE} is the line the next telescope release must be built with\n`,
    );
    expect(r.uploads).toEqual({ semver: ["site.tar.gz", "version.json"] });
  });

  it("[RELEASE-019] build-semver stops before the checks on a wrong schema line", async () => {
    const r = await orderedBuild(
      "goodmustache/telescope",
      `v${MAJOR}.${MINOR + 1}.0`,
    );
    expect(r.ok).toBe(false);
    expect(r.failed).toBe("Check the release order");
    expect(r.output).toContain(
      `schema-order: this version is built with schema ${LINE}, but the next telescope release must be built with ${MAJOR}.${MINOR + 1}\n`,
    );
    expect(calls(r.bun)).toHaveLength(2);
    expect(r.uploads).toEqual({});
  });

  it("[RELEASE-019] a fork's build-semver isn't checked", async () => {
    const r = await orderedBuild("o/r", `v${MAJOR}.${MINOR + 1}.0`);
    expect(r.failed, r.output).toBeUndefined();
    expect(r.output).toContain(
      '::notice::the release order isn\'t checked: "o/r" is a fork\n',
    );
  });

  it.each(["delta", "semver"])(
    "[RELEASE-014] build-%s stops before bun install when the schema can't be resolved",
    async (channel) => {
      const { work, runSha } = workRepo();
      const needs = buildNeeds(channel);
      const r = await runJob({
        job: `build-${channel}`,
        shell: shells[0]!,
        work,
        sha: runSha,
        needs,
        pagesBase: "",
        state: { repos: { "fork/schema": schemaRepo() } },
      });
      expect(r.ok).toBe(false);
      expect(r.failed).toBe("Install the schema");
      expect(r.output).toContain(SCHEMA);
      expect(calls(r.bun)).toEqual(["run guard"]);
      expect(r.uploads).toEqual({});
    },
  );

  // These pin the harness's knobs, not a requirement.
  it("fails at the schema install when the stub bun links only the root's node_modules", async () => {
    const { work, runSha } = workRepo();
    const r = await runJob({
      job: "build-semver",
      shell: shells[0]!,
      work,
      sha: runSha,
      needs: buildNeeds("semver"),
      pagesBase: "",
      bunLinks: "root",
      state: { repos: { [SCHEMA]: schemaRepo() } },
    });
    expect(r.failed).toBe("Install the schema");
    expect(calls(r.bun)).toEqual([
      "run guard",
      "--no-env-file --config=<f> install --linker isolated --frozen-lockfile",
    ]);
  });

  it("rejects a run of a job with configure-pages that names no Pages base", async () => {
    const { work, runSha } = workRepo();
    await expect(
      runJob({
        job: "build-delta",
        shell: shells[0]!,
        work,
        sha: runSha,
        needs: buildNeeds("delta"),
      }),
    ).rejects.toThrow(
      new Error(
        'job "build-delta" has an actions/configure-pages step, so it needs pagesBase',
      ),
    );
  });
});

describe("wiring", () => {
  type Trigger = {
    event: string;
    channel?: string;
    work: string;
    sha: string;
    before?: string;
    state?: Partial<State>;
    vars?: Record<string, string>;
  };
  type Ran = {
    results: Record<string, string>;
    outputs: Record<string, Record<string, string>>;
    uploads: Record<string, string[]>;
    failed: string[];
    output: string;
  };

  /** Runs the workflow as Actions would. The plan jobs' steps really run; every other job that isn't skipped succeeds. */
  async function runWorkflow(t: Trigger): Promise<Ran> {
    const ran: Ran = {
      results: {},
      outputs: {},
      uploads: {},
      failed: [],
      output: "",
    };
    const github = {
      ref: "refs/heads/main",
      event_name: t.event,
      sha: t.sha,
      event: { before: t.before ?? "" },
      repository: "o/r",
      run_attempt: "1",
      token: "t",
    };
    const order = Object.keys(jobs);
    for (const name of order) {
      const job = jobs[name]!;
      for (const n of needsOf(job))
        expect(order.indexOf(n), `${name} comes after ${n}`).toBeLessThan(
          order.indexOf(name),
        );
      const needs = Object.fromEntries(
        needsOf(job).map((n): [string, Need] => [
          n,
          { result: ran.results[n]!, outputs: ran.outputs[n]! },
        ]),
      );
      const context = {
        github,
        vars: t.vars ?? {},
        inputs: t.channel === undefined ? {} : { channel: t.channel },
        needs,
        steps: {},
      };
      const implicit =
        /\b(success|failure|always|cancelled)\(/.test(job.if!) ||
        Object.values(needs).every((n) => n.result === "success");
      ran.outputs[name] = {};
      if (!(implicit && evaluate(job.if!, context))) {
        ran.results[name] = "skipped";
        continue;
      }
      ran.results[name] = "success";
      if (name.startsWith("plan-")) {
        const r = await runJob({
          job: name,
          shell: shells[0]!,
          work: t.work,
          sha: t.sha,
          event: t.event,
          before: t.before ?? "",
          state: t.state ?? {},
          vars: t.vars ?? {},
        });
        ran.output += r.output;
        ran.outputs[name] = r.outputs;
        Object.assign(ran.uploads, r.uploads);
        if (!r.ok) {
          ran.failed.push(name);
          ran.results[name] = "failure";
        }
      } else {
        for (const v of [
          job.env,
          ...job.steps.flatMap((s) => [s.env, s.with]),
        ].flatMap((x) => Object.values(x ?? {}))) {
          if (!String(v).includes("steps.")) interpolate(v, context);
        }
      }
    }
    return ran;
  }

  /** A repository with a commit per version. A version in `tags` gets its tag. */
  function versionsRepo(versions: string[], tags: string[]) {
    const work = scriptsRepo();
    mkdirSync(join(work, "packages", "ruleset"), { recursive: true });
    writeFileSync(
      join(work, "packages", "ruleset", "package.json"),
      JSON.stringify({ dependencies: { "@goodmustache/sf2e-schema": PIN } }),
    );
    const shas = versions.map((v, i) => {
      writeFileSync(join(work, "package.json"), JSON.stringify({ version: v }));
      writeFileSync(
        join(work, "CHANGELOG.md"),
        [...new Set(versions.slice(0, i + 1))]
          .reverse()
          .map((x) => `## ${x}\n\nNotes ${x}.\n`)
          .join("\n"),
      );
      git(work, "add", ".");
      git(work, "commit", "-q", "--allow-empty", "-m", `${v} ${i}`);
      if (tags.includes(v)) git(work, "tag", "-f", `v${v}`);
      return git(work, "rev-parse", "HEAD");
    });
    return { work, sha: shas.at(-1)!, before: shas.at(-2) ?? "0".repeat(40) };
  }
  const ran = (r: Ran) =>
    Object.keys(r.results).filter((n) => r.results[n] === "success");
  const DELTA = ["plan-delta", "build-delta", "publish-delta"];
  const SEMVER = ["plan-semver", "build-semver", "publish-semver"];

  it("[RELEASE-002] a push that keeps the version publishes delta only", async () => {
    const r = await runWorkflow({
      event: "push",
      ...versionsRepo(["0.1.0", "0.1.0"], ["0.1.0"]),
    });
    expect(r.failed).toEqual([]);
    expect(r.outputs["plan-delta"]).toEqual({ build: "true" });
    expect(r.outputs["plan-semver"]).toEqual({
      release: "false",
      rebuild: "false",
      tag: "",
    });
    expect(r.uploads).toEqual({});
    expect(ran(r)).toEqual([...DELTA, "plan-semver", "deploy"]);
  });

  it("[RELEASE-002] a push that changes the version publishes both channels", async () => {
    const repo = versionsRepo(["0.1.0", "0.2.0"], ["0.1.0"]);
    const r = await runWorkflow({ event: "push", ...repo });
    expect(r.failed).toEqual([]);
    expect(r.outputs["plan-semver"]).toEqual({
      release: "true",
      rebuild: "false",
      tag: "v0.2.0",
    });
    expect(r.uploads).toEqual({ notes: ["notes.md"] });
    expect(readFileSync(join(repo.work, "notes.md"), "utf8")).toBe(
      "Notes 0.2.0.",
    );
    expect(ran(r)).toEqual([...DELTA, ...SEMVER, "deploy"]);
    const checkout = uses(jobs["build-semver"]!, "actions/checkout")[0]!.with![
      "ref"
    ];
    expect(
      interpolate(checkout, {
        github: { sha: repo.sha },
        needs: { "plan-semver": { outputs: r.outputs["plan-semver"] } },
      }),
    ).toBe(repo.sha);
  });

  it("[RELEASE-002] a manual semver run of a tagged version rebuilds the tag", async () => {
    const repo = versionsRepo(["0.1.0", "0.2.0", "0.2.0"], ["0.1.0"]);
    git(repo.work, "tag", "v0.2.0", "HEAD~1");
    const r = await runWorkflow({
      event: "workflow_dispatch",
      channel: "semver",
      ...repo,
    });
    expect(r.failed).toEqual([]);
    expect(r.outputs["plan-semver"]).toEqual({
      release: "false",
      rebuild: "true",
      tag: "v0.2.0",
    });
    expect(r.uploads).toEqual({ notes: ["notes.md"] });
    expect(ran(r)).toEqual([...SEMVER, "deploy"]);
    const checkout = uses(jobs["build-semver"]!, "actions/checkout")[0]!.with![
      "ref"
    ];
    expect(
      interpolate(checkout, {
        github: { sha: repo.sha },
        needs: { "plan-semver": { outputs: r.outputs["plan-semver"] } },
      }),
    ).toBe("refs/tags/v0.2.0");
  });

  it("[RELEASE-002] a manual semver run of an untagged version releases it", async () => {
    const r = await runWorkflow({
      event: "workflow_dispatch",
      channel: "semver",
      ...versionsRepo(["0.1.0", "0.2.0"], ["0.1.0"]),
    });
    expect(r.outputs["plan-semver"]).toEqual({
      release: "true",
      rebuild: "false",
      tag: "v0.2.0",
    });
    expect(ran(r)).toEqual([...SEMVER, "deploy"]);
  });

  it("[RELEASE-004] a manual delta run publishes delta only", async () => {
    const r = await runWorkflow({
      event: "workflow_dispatch",
      channel: "delta",
      ...versionsRepo(["0.1.0"], []),
    });
    expect(r.outputs["plan-delta"]).toEqual({ build: "true" });
    expect(ran(r)).toEqual([...DELTA, "deploy"]);
  });

  const UPSTREAM = "1".repeat(40);
  const MOVED = "2".repeat(40);
  describe.each([
    ["the default schema repository", {}, SCHEMA, "fork/schema"],
    [
      "an overridden schema repository",
      { SF2E_SCHEMA_REPO: "fork/schema" },
      "fork/schema",
      SCHEMA,
    ],
  ])("a scheduled run with %s", (_name, vars, schemaRepo, otherRepo) => {
    it.each([
      [true, false],
      [true, true],
      [false, false],
      [false, true],
    ])(
      "[RELEASE-004] deploys, and publishes delta unless it is complete and the schema's delta is where it was (complete: %s, moved: %s)",
      async (complete, moved) => {
        const repo = versionsRepo(["0.1.0"], []);
        const upstreams = {
          "sf2e-schema": { repo: schemaRepo, ref: "delta", commit: UPSTREAM },
        };
        const info = JSON.stringify({
          channel: "delta",
          version: "0.1.0",
          commit: repo.sha,
          upstreams,
        });
        const assets = [
          `site-${repo.sha}-9-1.tar.gz`,
          `version-${repo.sha}-9-1.json`,
        ]
          .slice(complete ? 0 : 1)
          .map((name, i) => ({
            id: 50 + i,
            name,
            state: "uploaded",
            text: info,
          }));
        // The other repository's delta is where this one's isn't, so reading the wrong one plans wrongly.
        const at = (sha: string) => ({
          refs: { "tags/delta": commitObject(sha) },
        });
        const state: Partial<State> = {
          refs: { "tags/delta": commitObject(repo.sha) },
          releases: [
            {
              id: 1,
              tag_name: "delta",
              draft: false,
              prerelease: true,
              assets,
            },
          ],
          repos: {
            [schemaRepo]: at(moved ? MOVED : UPSTREAM),
            [otherRepo]: at(moved ? UPSTREAM : MOVED),
          },
        };
        const r = await runWorkflow({
          event: "schedule",
          ...repo,
          state,
          vars,
        });
        expect(r.output).toBe("");
        const build = !complete || moved;
        expect(r.outputs["plan-delta"]).toEqual({ build: String(build) });
        expect(ran(r)).toEqual([...(build ? DELTA : ["plan-delta"]), "deploy"]);
      },
    );
  });

  it("[RELEASE-007] a failed semver plan doesn't stop delta", async () => {
    const repo = versionsRepo(["0.2.0", "0.1.0"], ["0.2.0"]);
    const r = await runWorkflow({ event: "push", ...repo });
    expect(r.failed).toEqual(["plan-semver"]);
    expect(ran(r)).toEqual([...DELTA, "deploy"]);
  });

  it.each(Object.keys(jobs))(
    "[RELEASE-007] %s refers only to outputs that exist",
    (name) => {
      const job = jobs[name]!;
      const check = (text: unknown, steps: Step[]) => {
        for (const [, job_, output] of JSON.stringify(text ?? "").matchAll(
          /\bneeds\.([\w-]+)\.(?:result|outputs\.([\w-]+))/g,
        )) {
          expect(needsOf(job)).toContain(job_);
          if (output !== undefined)
            expect(Object.keys(jobs[job_!]!.outputs ?? {})).toContain(output);
        }
        for (const [, id, output] of JSON.stringify(text ?? "").matchAll(
          /\bsteps\.([\w-]+)\.outputs\.([\w-]+)/g,
        )) {
          const step = steps.find((s) => s.id === id);
          expect(step, `${id} in ${JSON.stringify(text)}`).toBeDefined();
          if (step!.uses) {
            expect([
              ["actions/deploy-pages@v5", "page_url"],
              ["actions/configure-pages@v6", "base_path"],
            ]).toContainEqual([step!.uses, output]);
          } else if (!step!.run!.includes(".mjs plan"))
            expect(step!.run).toContain(`echo "${output}=`);
        }
      };
      check([job.if, job.env], []);
      check([job.outputs, job.environment], job.steps);
      job.steps.forEach((s, i) =>
        check([s.if, s.with, s.env], job.steps.slice(0, i)),
      );
    },
  );

  it("[RELEASE-007] every downloaded artifact is uploaded by a needed job", () => {
    const downloads = Object.entries(jobs).flatMap(([name, job]) =>
      uses(job, "actions/download-artifact").map(
        (s) => [name, s.with!["name"]] as const,
      ),
    );
    expect(downloads).toEqual([
      ["publish-delta", "delta"],
      ["publish-semver", "semver"],
      ["publish-semver", "notes"],
    ]);
    for (const [name, artifact] of downloads) {
      const uploaded = needsOf(jobs[name]!).flatMap((n) =>
        uses(jobs[n]!, "actions/upload-artifact").map((s) => s.with!["name"]),
      );
      expect(uploaded, name).toContain(artifact);
    }
  });

  it("[RELEASE-007] a re-run can upload its artifacts again", () => {
    const uploads = Object.values(jobs).flatMap((job) =>
      uses(job, "actions/upload-artifact"),
    );
    expect(uploads).toHaveLength(3);
    for (const s of uploads)
      expect(s.with).toMatchObject({
        overwrite: true,
        "if-no-files-found": "error",
      });
  });

  it("[RELEASE-005] deploy publishes the artifact it uploaded, which no other attempt shares", () => {
    const job = jobs["deploy"]!;
    const uploaded = uses(job, "actions/upload-pages-artifact").map(
      (s) => s.with!["name"],
    );
    expect(uploaded).toEqual(["github-pages-${{ github.run_attempt }}"]);
    expect(
      uses(job, "actions/deploy-pages").map((s) => s.with!["artifact_name"]),
    ).toEqual([...uploaded, ...uploaded]);
  });
});

const WORKFLOWS: [string, Workflow][] = [
  ["publish.yml", workflow],
  ["ci.yml", ci],
];

describe.each(shells)("run blocks under %s", (shell) => {
  const blocks = WORKFLOWS.flatMap(([file, wf]) =>
    Object.entries(wf.jobs).flatMap(([name, job]) =>
      job.steps.flatMap((s, i) =>
        s.run
          ? [[`${file} ${name}: ${s.name ?? s.id ?? i}`, s.run] as const]
          : [],
      ),
    ),
  );
  it.each(blocks)("[RELEASE-007] %s is valid bash", (_name, run) => {
    const r = spawnSync(shell, ["-n"], {
      input: run,
      encoding: "utf8",
      env: testEnv(),
    });
    expect(r.stderr).toBe("");
    expect(r.status).toBe(0);
  });
});

describe("pinned actions and replaced workflows", () => {
  it.each(WORKFLOWS)(
    "[RELEASE-007] %s uses the agreed action versions",
    (_file, wf) => {
      const allowed = new Set([
        "actions/checkout@v7",
        SETUP_BUN,
        "actions/cache@v6",
        "actions/upload-artifact@v7",
        "actions/download-artifact@v8",
        "actions/configure-pages@v6",
        "actions/upload-pages-artifact@v5",
        "actions/deploy-pages@v5",
      ]);
      const steps = Object.values(wf.jobs).flatMap((j) => j.steps);
      for (const s of steps) if (s.uses) expect(allowed).toContain(s.uses);
    },
  );

  it.each(WORKFLOWS)(
    "[RELEASE-007] %s: no job uses setup-node or pnpm/action-setup, or runs node or pnpm",
    (_file, wf) => {
      expect(forbidden(wf)).toEqual([]);
    },
  );

  it("[RELEASE-007] the No node exemption is keyed on the step body, not its name", () => {
    const [, wf] = WORKFLOWS[0]!;
    const copy: Workflow = structuredClone(wf);
    const job = Object.values(copy.jobs)[0]!;
    job.steps.push({ name: "No node", run: "pnpm install" });
    expect(forbidden(copy).map((s) => s.run)).toEqual(["pnpm install"]);
    expect(forbidden(wf)).toEqual([]);
  });

  it.each(WORKFLOWS)(
    "[RELEASE-007] %s: every job that runs Bun sets up the pinned Bun once, then the No node step",
    (_file, wf) => {
      const pin = (
        JSON.parse(committedPackageJson(root)) as { packageManager: string }
      ).packageManager.slice("bun@".length);
      expect(pin).toBe("1.5.0");
      const bunJobs = Object.entries(wf.jobs).filter(([, j]) =>
        j.steps.some((s) => BUN.test(s.run ?? "")),
      );
      expect(bunJobs.length).toBeGreaterThan(0);
      for (const [name, job] of bunJobs) {
        const i = job.steps.findIndex((s) =>
          s.uses?.startsWith("actions/checkout@"),
        );
        expect(i, name).toBe(0);
        expect(job.steps[i + 1]!.uses, name).toBe(SETUP_BUN);
        expect(job.steps[i + 1]!.with, name).toEqual({ "bun-version": pin });
        expect(job.steps[i + 2]!.name, name).toBe("No node");
        expect(job.steps[i + 2]!.run, name).toBe(NO_NODE);
        expect(
          job.steps.filter((s) => s.uses?.startsWith("oven-sh/setup-bun@")),
          name,
        ).toEqual([job.steps[i + 1]]);
      }
    },
  );

  it("[RELEASE-007] runJob puts the directories steps add to GITHUB_PATH first on PATH", async () => {
    const noNode = jobs["plan-delta"]!.steps.find(isNoNode)!;
    const r = await runJob({
      job: "plan-delta",
      shell: shells[0]!,
      steps: [noNode, { name: "Run node", run: "node -v" }],
    });
    expect(r.ok).toBe(false);
    expect(r.failed).toBe("Run node");
    expect(r.output).toBe("node is not used here\n");
  });

  it("[RELEASE-007] the stub bun rejects --tsconfig-override on install, as Bun does", async () => {
    const r = await runJob({
      job: "plan-delta",
      shell: shells[0]!,
      steps: [
        {
          name: "Install",
          run: "bun --no-env-file --config=/dev/null --tsconfig-override=/dev/null install",
        },
      ],
    });
    expect(r.ok).toBe(false);
    expect(r.failed).toBe("Install");
    expect(r.output).toBe(
      "error: bun install has no --tsconfig-override flag.\n",
    );
  });

  it.each(WORKFLOWS)(
    "[RELEASE-007] %s: every cache step restores Bun's install cache, keyed on bun.lock",
    (_file, wf) => {
      const caches = allSteps(wf).filter((s) =>
        s.uses?.startsWith("actions/cache@"),
      );
      expect(caches.length).toBeGreaterThan(0);
      for (const s of caches) {
        expect(s.uses).toBe("actions/cache@v6");
        expect(s.with).toEqual(CACHE_WITH);
      }
    },
  );

  it("[RELEASE-007] the harness evaluates the cache key", () => {
    expect(interpolate(CACHE_WITH.key, {})).toBe(`bun-Linux-${HASH_FILES}`);
    expect(interpolate(CACHE_WITH.key, { runner: { os: "macOS" } })).toBe(
      `bun-macOS-${HASH_FILES}`,
    );
  });

  // A workflow can publish only through a token that may write. A scope left out of a `permissions` map is
  // `none`; a job without `permissions`, under a workflow without them, gets the repository's default token, which may
  // write, so that is a grant too.
  const grants = (wf: {
    permissions?: unknown;
    jobs?: Record<string, { permissions?: unknown }>;
  }) => {
    const writes = (where: string, p: unknown) =>
      p === undefined
        ? []
        : typeof p === "object" && p !== null
          ? Object.entries(p)
              .filter(([, v]) => v !== "read" && v !== "none")
              .map(([k, v]) => `${where} ${k}: ${String(v)}`)
          : p === "read-all"
            ? []
            : [`${where} ${JSON.stringify(p)}`];
    return [
      ...writes("workflow", wf.permissions),
      ...Object.entries(wf.jobs ?? {}).flatMap(([name, job]) =>
        job.permissions === undefined && wf.permissions === undefined
          ? [`${name} default`]
          : writes(name, job.permissions),
      ),
    ];
  };

  it.each<[string, string]>([
    [
      "a job that writes Pages",
      "permissions: {}\njobs:\n  deploy:\n    permissions:\n      pages: write\n",
    ],
    [
      "a workflow that writes contents",
      "permissions:\n  contents: write\njobs:\n  tag: {}\n",
    ],
    ["write-all", "permissions: write-all\njobs:\n  tag: {}\n"],
    ["the default token", "jobs:\n  tag: {}\n"],
  ])("[RELEASE-007] the publishing check finds %s", (_name, text) => {
    expect(grants(parse(text))).not.toEqual([]);
  });

  // These pin the harness, not a requirement.
  it.each([
    ["secrets.TOKEN", {}, 'the harness has no "secrets" context'],
    ["env.X", { github: {} }, 'the harness has no "env" context'],
    [
      "github.run_id",
      { github: { sha: "s" } },
      '"github.run_id" isn\'t set in the harness',
    ],
    [
      "runner.arch",
      { runner: { os: "Linux" } },
      '"runner.arch" isn\'t set in the harness',
    ],
  ])(
    "the harness rejects %s, which it doesn't model",
    (expr, context, message) => {
      // Kills evaluating an unknown context or property to "", which hides a typo or a value the job needs.
      expect(() => evaluate(expr, context)).toThrow(new Error(message));
    },
  );

  it("the harness reads an unset variable, input or event field as empty, as Actions does", () => {
    expect(evaluate("vars.SF2E_DATA_URL", { vars: {} })).toBe("");
    expect(
      evaluate("github.event.pull_request.base.sha", {
        github: { event: { before: "b" } },
      }),
    ).toBe("");
    expect(evaluate("inputs.channel != 'semver'", { inputs: {} })).toBe(true);
  });

  it("[RELEASE-007] publish.yml is the only publishing workflow", () => {
    const dir = join(root, ".github/workflows");
    const others = readdirSync(dir).filter((f) => f !== "publish.yml");
    expect(others.filter((f) => !/\.ya?ml$/.test(f))).toEqual([]);
    expect(others).toContain("ci.yml");
    // codeql.yml's job uploads its results with security-events: write (REPO-014); no other workflow writes.
    for (const f of others) {
      expect(
        grants(loadWorkflow(f) as Parameters<typeof grants>[0]),
        f,
      ).toEqual(f === "codeql.yml" ? ["analyze security-events: write"] : []);
    }
  });
});

describe("CI [RELEASE-001]", () => {
  const job = ci.jobs["check"]!;

  it("[RELEASE-007] the required check job runs on pushes to main and on pull requests", () => {
    expect(ci.on).toEqual({ push: { branches: ["main"] }, pull_request: null });
    expect(ci.permissions).toEqual({ contents: "read" });
    for (const [name, j] of Object.entries(ci.jobs)) {
      expect(j["timeout-minutes"], name).toBe(20);
      expect(j["continue-on-error"], name).toBeUndefined();
      expect(j.if, name).toBe(
        name === "check" ? undefined : "github.event_name == 'pull_request'",
      );
    }
  });

  it("[RELEASE-001] checks out the full history without keeping credentials", () => {
    const checkout = uses(job, "actions/checkout");
    expect(checkout).toHaveLength(1);
    expect(checkout[0]!.with).toEqual({
      "fetch-depth": 0,
      "persist-credentials": false,
    });
  });

  it("[RELEASE-006] [RELEASE-014] checks every commit and the tree, installs the default semver schema, then runs every check", () => {
    expect(
      job.steps.map((s) => [s.name ?? null, s.uses ?? s.run!.trim()]),
    ).toEqual([
      [null, "actions/checkout@v7"],
      [null, SETUP_BUN],
      ["No node", NO_NODE.trim()],
      [
        "Every commit adds no forbidden file",
        expect.stringContaining('"$guard" --commits'),
      ],
      ["Repository guard (no PDFs, legal notices present)", REPO_GUARD],
      [null, "actions/cache@v6"],
      ["Install the schema", upstreamRun("semver")],
      [
        "guard-git is the tagged release it was pulled from",
        "bun scripts/guard-git-drift.mjs",
      ],
      ["Checks", "bun run checks"],
    ]);
    expect(uses(job, "actions/cache")[0]!.with).toEqual(CACHE_WITH);
  });

  it("[RELEASE-001] the check job runs release:check, which nothing can skip or ignore", () => {
    const steps = job.steps.filter((s) => s.run === "bun run checks");
    expect(steps).toHaveLength(1);
    for (const x of [job, ...steps]) {
      expect(x.if).toBeUndefined();
      expect(x["continue-on-error"]).toBeUndefined();
    }
    const { scripts } = JSON.parse(committedPackageJson(root)) as {
      scripts: Record<string, string>;
    };
    expect(scripts["checks"]).toBe(
      "bun --filter @telescope/web prepare && bun run --parallel --no-exit-on-error spec:check release:check lint:files typecheck",
    );
    expect(scripts["release:check"]).toBe("bun scripts/release.mjs check");
  });
});

describe("upstream steps [RELEASE-014]", () => {
  const UPSTREAM_JOBS: [string, string, string][] = [
    ["ci.yml", "check", "semver"],
    ["publish.yml", "build-delta", "delta"],
    ["publish.yml", "build-semver", "semver"],
    ["ci.yml", "test-packages", "semver"],
    ["ci.yml", "test-repo", "semver"],
    ["ci.yml", "e2e", "semver"],
    ["ci.yml", "e2e-delta", "semver"],
    ["ci.yml", "e2e-root", "semver"],
  ];
  const workflowOf = (file: string) => (file === "ci.yml" ? ci : workflow);
  const GUARD_STEP = "Every commit adds no forbidden file";

  it("[RELEASE-014] lists every job that installs the schema", () => {
    const installing = WORKFLOWS.flatMap(([file, wf]) =>
      Object.entries(wf.jobs).flatMap(([name, job]) =>
        job.steps.some((s) => s.run?.includes("scripts/upstream.mjs"))
          ? [`${file} ${name}`]
          : [],
      ),
    );
    expect(installing.sort()).toEqual(
      UPSTREAM_JOBS.map(([file, name]) => `${file} ${name}`).sort(),
    );
  });

  it.each(UPSTREAM_JOBS)(
    "[RELEASE-014] %s %s installs the %s schema after the guards and the cache, and nothing can skip or ignore it",
    (file, name, channel) => {
      const job = workflowOf(file).jobs[name]!;
      const steps = job.steps.filter((s) =>
        s.run?.includes("scripts/upstream.mjs"),
      );
      expect(steps).toHaveLength(1);
      const step = steps[0]!;
      // CI's check job first checks every commit, before any of their code runs (REPO-001); it and the build jobs
      // then run the tree guard.
      const perCommit = file === "ci.yml" && name === "check";
      const treeGuard = perCommit || name.startsWith("build-");
      const before = job.steps
        .slice(0, job.steps.indexOf(step))
        .map((s) => s.uses ?? s.name);
      expect(before).toEqual([
        "actions/checkout@v7",
        SETUP_BUN,
        "No node",
        ...(perCommit ? [GUARD_STEP] : []),
        ...(treeGuard
          ? [
              perCommit
                ? "Repository guard (no PDFs, legal notices present)"
                : "Repo guard",
            ]
          : []),
        "actions/cache@v6",
      ]);
      expect(step.name).toBe("Install the schema");
      expect(step.run!.trim()).toBe(upstreamRun(channel));
      expect(step.env).toEqual(UPSTREAM_ENV);
      expect(step.if).toBeUndefined();
      expect(step["continue-on-error"]).toBeUndefined();
      expect(job["continue-on-error"]).toBeUndefined();
      // A build job's only condition is its guard, tested with the triggers. CI's jobs other than check run only
      // for pull requests.
      if (file === "ci.yml")
        expect(job.if).toBe(
          name === "check" ? undefined : "github.event_name == 'pull_request'",
        );
    },
  );

  it.each([
    ["build-delta", ["Build the site"]],
    ["build-semver", ["Check the release order", "Build the site"]],
  ])(
    "[RELEASE-014] %s passes --upstreams $RUNNER_TEMP/upstreams.json only to %j",
    (name, steps) => {
      expect(
        jobs[name]!.steps.filter((s) =>
          s.run?.includes(`--upstreams ${UPSTREAMS}`),
        ).map((s) => s.name),
      ).toEqual(steps);
    },
  );

  it("[RELEASE-019] build-semver checks the release order right after the schema install, with plan-semver's rebuild output, and no other job does", () => {
    const { steps } = jobs["build-semver"]!;
    const at = steps.findIndex((s) => s.name === "Install the schema");
    // No `if` and no `continue-on-error`.
    expect(steps[at + 1]).toEqual({
      name: "Check the release order",
      env: {
        GH_TOKEN: "${{ github.token }}",
        REBUILD: "${{ needs.plan-semver.outputs.rebuild == 'true' }}",
      },
      run: ORDER_CHECK,
    });
    for (const [file] of WORKFLOWS)
      expect(
        read(join(".github/workflows", file)).split("schema-order.mjs"),
      ).toHaveLength(file === "publish.yml" ? 2 : 1);
  });

  it("[RELEASE-014] every upstreams.json the workflows name is $RUNNER_TEMP/upstreams.json", () => {
    for (const [file] of WORKFLOWS) {
      const text = read(join(".github/workflows", file));
      const named = [...text.matchAll(/\S*upstreams\.json\S*/g)].map(
        (m) => m[0],
      );
      expect(named.length, file).toBeGreaterThan(0);
      for (const n of named) expect(n, file).toBe(UPSTREAMS);
    }
  });
});

describe("fork independence [RELEASE-006]", () => {
  const workflowFiles = readdirSync(join(root, ".github/workflows")).filter(
    (f) => /\.ya?ml$/.test(f),
  );
  const VARS = /\bvars\b/;
  const VARIABLE_NAMES = /SF2E_SCHEMA_REPO|SF2E_SCHEMA_VERSION/g;

  it("[RELEASE-014] every workflow is checked", () => {
    // codeql.yml runs no Bun and has no schema install; REPO-014's tests cover it.
    expect(workflowFiles.sort()).toEqual(
      [...WORKFLOWS.map(([f]) => f), "codeql.yml"].sort(),
    );
  });

  it("[RELEASE-014] the vars check matches every spelling", () => {
    expect("${{ vars.X }}").toMatch(VARS);
    expect("${{ vars['X'] }}").toMatch(VARS);
    expect("${{ toJSON(vars) }}").toMatch(VARS);
    expect("${{ github.repository }}").not.toMatch(VARS);
  });

  /**
   * Where `pattern` appears: the workflow, a job outside its steps, or a step, with the environment
   * entries there that name or hold it. `outside` is anything else there that matches.
   */
  function places(pattern: RegExp) {
    const found: {
      at: string;
      env: Record<string, string>;
      outside: boolean;
    }[] = [];
    const record = (
      at: string,
      thing: object,
      env: Record<string, string> | undefined,
    ) => {
      const rest: Record<string, unknown> = { ...thing };
      delete rest["env"];
      const held = Object.fromEntries(
        Object.entries(env ?? {}).filter(
          ([k, v]) => pattern.test(k) || pattern.test(String(v)),
        ),
      );
      const outside = pattern.test(JSON.stringify(rest));
      if (Object.keys(held).length > 0 || outside)
        found.push({ at, env: held, outside });
    };
    for (const [file, wf] of WORKFLOWS) {
      const { jobs: wfJobs, ...top } = wf;
      record(file, top, wf.env);
      for (const [name, job] of Object.entries(wfJobs)) {
        const { steps, ...rest } = job;
        record(`${file} ${name}`, rest, job.env);
        for (const s of steps)
          record(`${file} ${name}: ${s.name ?? s.uses ?? s.run}`, s, s.env);
      }
    }
    return found;
  }
  const TOKEN = { GH_TOKEN: "${{ github.token }}" };

  const SCHEMA_VARS = {
    SF2E_SCHEMA_REPO: UPSTREAM_ENV.SF2E_SCHEMA_REPO,
    SF2E_SCHEMA_VERSION: UPSTREAM_ENV.SF2E_SCHEMA_VERSION,
  };
  const DATA_URL = { SF2E_DATA_URL: "${{ vars.SF2E_DATA_URL }}" };

  it("[RELEASE-014] only plan-delta's plan step, the upstream steps and the site steps see the repository variables", () => {
    expect(places(VARS)).toEqual([
      {
        at: "publish.yml plan-delta: Decide whether to build delta",
        env: { SF2E_SCHEMA_REPO: "${{ vars.SF2E_SCHEMA_REPO }}" },
        outside: false,
      },
      {
        at: "publish.yml build-delta: Install the schema",
        env: SCHEMA_VARS,
        outside: false,
      },
      {
        at: "publish.yml build-delta: Build the site",
        env: DATA_URL,
        outside: false,
      },
      {
        at: "publish.yml build-semver: Install the schema",
        env: SCHEMA_VARS,
        outside: false,
      },
      {
        at: "publish.yml build-semver: Build the site",
        env: DATA_URL,
        outside: false,
      },
      {
        at: "ci.yml check: Install the schema",
        env: SCHEMA_VARS,
        outside: false,
      },
      {
        at: "ci.yml test-packages: Install the schema",
        env: SCHEMA_VARS,
        outside: false,
      },
      {
        at: "ci.yml test-repo: Install the schema",
        env: SCHEMA_VARS,
        outside: false,
      },
      {
        at: "ci.yml e2e: Install the schema",
        env: SCHEMA_VARS,
        outside: false,
      },
      {
        at: "ci.yml e2e-delta: Install the schema",
        env: SCHEMA_VARS,
        outside: false,
      },
      {
        at: "ci.yml e2e-root: Install the schema",
        env: SCHEMA_VARS,
        outside: false,
      },
    ]);
    expect(
      read(".github/workflows/publish.yml").match(/\bvars\b/g),
    ).toHaveLength(7);
    expect(read(".github/workflows/ci.yml").match(/\bvars\b/g)).toHaveLength(
      12,
    );
  });

  it("[RELEASE-014] GH_TOKEN reaches only the steps that call gh", () => {
    expect(places(/GH_TOKEN/)).toEqual([
      {
        at: "publish.yml plan-delta: Decide whether to build delta",
        env: TOKEN,
        outside: false,
      },
      {
        at: "publish.yml build-delta: Install the schema",
        env: TOKEN,
        outside: false,
      },
      { at: "publish.yml publish-delta", env: TOKEN, outside: false },
      {
        at: "publish.yml build-semver: Install the schema",
        env: TOKEN,
        outside: false,
      },
      {
        at: "publish.yml build-semver: Check the release order",
        env: TOKEN,
        outside: false,
      },
      { at: "publish.yml publish-semver", env: TOKEN, outside: false },
      {
        at: "publish.yml deploy: Assemble the site",
        env: TOKEN,
        outside: false,
      },
      { at: "ci.yml check: Install the schema", env: TOKEN, outside: false },
      {
        at: "ci.yml test-packages: Install the schema",
        env: TOKEN,
        outside: false,
      },
      {
        at: "ci.yml test-repo: Install the schema",
        env: TOKEN,
        outside: false,
      },
      { at: "ci.yml e2e: Install the schema", env: TOKEN, outside: false },
      {
        at: "ci.yml e2e-delta: Install the schema",
        env: TOKEN,
        outside: false,
      },
      { at: "ci.yml e2e-root: Install the schema", env: TOKEN, outside: false },
    ]);
    expect(
      places(/github\.token|GITHUB_TOKEN|secrets/).map((p) => p.at),
    ).toEqual(places(/GH_TOKEN/).map((p) => p.at));
  });

  const scripts = readdirSync(join(root, "scripts")).filter((f) =>
    f.endsWith(".mjs"),
  );
  /** A script without its comments. */
  const code = (file: string) => lex(read(`scripts/${file}`)).stripped;
  /** The text of a script's `function main`, from its name to its closing brace, without comments. */
  const mainOf = (file: string) => {
    const { stripped, masked } = lex(read(`scripts/${file}`));
    const start = masked.search(/\bfunction\s+main\s*\(/);
    expect(start, file).toBeGreaterThanOrEqual(0);
    // The body's brace is the first one after the parameter list's closing parenthesis.
    let depth = 0;
    let i = masked.indexOf("(", start);
    for (; i < masked.length; i++) {
      if (masked[i] === "(") depth++;
      else if (masked[i] === ")" && --depth === 0) break;
    }
    i = masked.indexOf("{", i);
    for (depth = 0; i < masked.length; i++) {
      if (masked[i] === "{") depth++;
      else if (masked[i] === "}" && --depth === 0)
        return stripped.slice(start, i + 1);
    }
    throw new Error(`scripts/${file} has no closed function main`);
  };
  const named = (text: string) => text.match(VARIABLE_NAMES) ?? [];

  it("[RELEASE-012] every script is checked", () => {
    expect([...scripts].sort()).toEqual([
      "board.mjs",
      "build-site.mjs",
      "bun-child.mjs",
      "cli.mjs",
      "delta.mjs",
      "guard-git-drift.mjs",
      "network-env.mjs",
      "pages.mjs",
      "release.mjs",
      "repo-guard.mjs",
      "schema-order.mjs",
      "upstream-request.mjs",
      "upstream.mjs",
    ]);
  });

  it("[RELEASE-012] the names check finds every occurrence", () => {
    expect(
      named("SF2E_SCHEMA_REPO; x.SF2E_SCHEMA_VERSION SF2E_SCHEMA_REPO"),
    ).toEqual(["SF2E_SCHEMA_REPO", "SF2E_SCHEMA_VERSION", "SF2E_SCHEMA_REPO"]);
  });

  /** Where each script may name the repository variables: in `main` only, these names, or anywhere (`upstream-request.mjs`, which parses them). */
  const VARIABLES_IN_MAIN: Record<string, string[]> = {
    "delta.mjs": ["SF2E_SCHEMA_REPO"],
    "upstream.mjs": ["SF2E_SCHEMA_REPO", "SF2E_SCHEMA_VERSION"],
  };

  it.each(scripts)(
    "[RELEASE-012] scripts/%s names the repository variables only where it may",
    (file) => {
      const all = named(code(file));
      if (file === "upstream-request.mjs")
        expect(all.length).toBeGreaterThan(0);
      else if (file in VARIABLES_IN_MAIN) {
        // A CLI reads them by name in main and passes them on, so nothing else in the script names them.
        expect(named(mainOf(file))).toEqual(all);
        expect([...new Set(all)].sort()).toEqual(VARIABLES_IN_MAIN[file]);
      } else expect(all).toEqual([]);
    },
  );

  it.each(scripts)(
    "[RELEASE-013] scripts/%s reads GITHUB_ACTIONS only if it installs the schema",
    (file) => {
      expect(/GITHUB_ACTIONS/.test(code(file))).toBe(file === "upstream.mjs");
    },
  );

  it.each(WORKFLOWS)(
    "[RELEASE-006] [RELEASE-011] %s takes its repository from the running repository",
    (file) => {
      const text = read(join(".github/workflows", file));
      expect(text).not.toMatch(/goodmustache/);
      const repos = [...text.matchAll(/^\s*GH_REPO:\s*(.+)$/gm)].map(
        (m) => m[1],
      );
      if (file === "publish.yml") expect(repos.length).toBeGreaterThan(0);
      for (const r of repos) expect(r).toBe("${{ github.repository }}");
    },
  );
});
