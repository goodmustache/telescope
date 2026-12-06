// SPDX-License-Identifier: Apache-2.0
// Loads .github/workflows/*.yml and evaluates the `${{ }}` expressions its env uses.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { parse } from "yaml";
import { testEnv } from "./env.ts";
import { root } from "./repo.ts";

export interface Step {
  id?: string;
  name?: string;
  if?: string;
  uses?: string;
  run?: string;
  "continue-on-error"?: boolean;
  with?: Record<string, unknown>;
  env?: Record<string, string>;
}

export interface Job {
  if?: string;
  "continue-on-error"?: boolean;
  "timeout-minutes"?: number;
  steps: Step[];
}

export interface Workflow {
  on: Record<string, unknown>;
  permissions?: Record<string, string>;
  defaults?: { run?: { shell?: string } };
  concurrency?: { group?: string; "cancel-in-progress"?: boolean | string };
  jobs: Record<string, Job>;
}

export function loadWorkflow(name: string): Workflow {
  return parse(readFileSync(join(root, ".github", "workflows", name), "utf8")) as Workflow;
}

/** The bash on PATH, and the system bash where that is another one (3.2 on macOS). */
export const shells = [
  ...new Set(
    [
      spawnSync("sh", ["-c", "command -v bash"], {
        encoding: "utf8",
        env: testEnv(),
      }).stdout.trim(),
      "/bin/bash",
    ]
      .filter((p) => p !== "" && existsSync(p))
      .map((p) => realpathSync(p)),
  ),
];

/** Replaces each `${{ a.b.c }}` in `text` with the value at that path in `context`, or "" when there is none. */
export function interpolate(text: string, context: Record<string, unknown>): string {
  return text.replace(/\$\{\{\s*([\w.-]+)\s*\}\}/g, (_, path: string) => {
    let value: unknown = context;
    for (const key of path.split(".")) {
      value = (value as Record<string, unknown> | null | undefined)?.[key];
    }
    return value === undefined || value === null ? "" : String(value);
  });
}
