#!/usr/bin/env node
// Stop hook: runs the spec traceability check and surfaces failures as a
// warning. It never blocks stopping (to avoid loops); CI is the hard gate.
// spec-check runs with only PATH and HOME (RELEASE-010).
import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { errorForLog } from "../../scripts/cli.mjs";

async function main() {
  let input = "";
  for await (const chunk of process.stdin) input += chunk;
  try {
    if (JSON.parse(input)?.stop_hook_active === true) return;
  } catch {
    // ignore malformed input
  }

  const root = process.env.CLAUDE_PROJECT_DIR ?? process.cwd();
  const script = join(root, "scripts", "spec-check.mjs");
  if (!existsSync(script)) return;

  const env = { PATH: process.env.PATH, HOME: process.env.HOME };
  const res = spawnSync(process.execPath, [script, "--quiet"], {
    cwd: root,
    env,
    encoding: "utf8",
  });
  if (res.error) throw res.error;
  if (res.status !== 0) {
    const detail = (res.stdout + res.stderr).trim().split("\n").slice(0, 15).join("\n");
    process.stdout.write(
      JSON.stringify({
        systemMessage: `spec:check is failing — specs and tests are out of sync. Run the spec-gap-audit skill.\n${detail}`,
      }),
    );
  }
}

try {
  await main();
} catch (e) {
  process.stderr.write(`stop-spec-check: ${errorForLog(e)}\n`);
}
process.exit(0);
