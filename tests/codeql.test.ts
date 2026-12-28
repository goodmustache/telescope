// SPDX-License-Identifier: Apache-2.0
// Tests for docs/specs/repo-hygiene.md: the CodeQL workflow (REPO-014).
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { root } from "./helpers/repo.ts";
import { loadWorkflow, type Job, type Workflow } from "./helpers/workflow.ts";

vi.setConfig({ testTimeout: 30_000 });

type AnalyzeJob = Omit<Job, "steps"> & {
  "runs-on"?: string;
  strategy?: { "fail-fast"?: boolean; matrix?: Record<string, unknown> };
  steps?: Job["steps"];
};
type CodeqlWorkflow = Omit<Workflow, "jobs" | "on"> & {
  name?: string;
  on?: Record<string, unknown>;
  jobs?: Record<string, AnalyzeJob>;
};

const FILE = join(root, ".github", "workflows", "codeql.yml");
const text = existsSync(FILE) ? readFileSync(FILE, "utf8") : "";
const workflow = (
  existsSync(FILE) ? loadWorkflow("codeql.yml") : {}
) as CodeqlWorkflow;
const job = workflow.jobs?.["analyze"];

describe("CodeQL workflow [REPO-014]", () => {
  it("[REPO-014] runs on pushes to main, on every pull request and weekly", () => {
    expect(workflow.name).toBe("CodeQL");
    expect(Object.keys(workflow.on ?? {})).toEqual([
      "push",
      "pull_request",
      "schedule",
    ]);
    expect(workflow.on?.["push"]).toEqual({ branches: ["main"] });
    expect(workflow.on?.["pull_request"]).toBeNull();
    const schedule = workflow.on?.["schedule"] as { cron: string }[];
    expect(schedule).toHaveLength(1);
    expect(schedule[0]?.cron).toMatch(
      /^([0-9]|[1-5][0-9]) ([0-9]|1[0-9]|2[0-3]) \* \* [0-6]$/,
    );
  });

  it("[REPO-014] reads contents at workflow level and sets DO_NOT_TRACK", () => {
    expect(workflow.permissions).toEqual({ contents: "read" });
    expect(workflow.env).toEqual({ DO_NOT_TRACK: "1" });
  });

  it("[REPO-014] has one job per language, named as the required checks", () => {
    expect(Object.keys(workflow.jobs ?? {})).toEqual(["analyze"]);
    expect(job?.name).toBe("Analyze (${{ matrix.language }})");
    expect(job?.strategy).toEqual({
      "fail-fast": false,
      matrix: { language: ["actions", "javascript-typescript"] },
    });
    expect(job?.["runs-on"]).toBe("ubuntu-latest");
    expect(job?.["timeout-minutes"]).toBe(30);
  });

  it("[REPO-014] grants the job security-events: write and nothing else that writes", () => {
    expect(job?.permissions).toEqual({
      actions: "read",
      contents: "read",
      "security-events": "write",
    });
  });

  it("[REPO-014] checks out without credentials, then analyses with no build under the default-setup categories", () => {
    expect(job?.steps).toEqual([
      { uses: "actions/checkout@v7", with: { "persist-credentials": false } },
      {
        uses: "github/codeql-action/init@v4",
        with: { languages: "${{ matrix.language }}", "build-mode": "none" },
      },
      {
        uses: "github/codeql-action/analyze@v4",
        with: { category: "/language:${{ matrix.language }}" },
      },
    ]);
  });

  it("[REPO-014] has no other workflow or job keys, so no condition, environment or error tolerance", () => {
    expect(Object.keys(workflow).sort()).toEqual([
      "env",
      "jobs",
      "name",
      "on",
      "permissions",
    ]);
    expect(Object.keys(job ?? {}).sort()).toEqual([
      "name",
      "permissions",
      "runs-on",
      "steps",
      "strategy",
      "timeout-minutes",
    ]);
  });

  it("[REPO-014] is printable ASCII", () => {
    expect(text).not.toBe("");
    const bad = text
      .split("\n")
      .flatMap((line, i) =>
        /[^\x20-\x7e]/.test(line) ? [`${i + 1}: ${JSON.stringify(line)}`] : [],
      );
    expect(bad).toEqual([]);
  });
});
