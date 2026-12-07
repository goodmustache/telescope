// SPDX-License-Identifier: Apache-2.0
// Runs a Bun child with an empty external config, so a bunfig.toml in the tree it runs in is never read.
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** Calls `run` with `--config=<file>` for an empty `bunfig.toml` in a new temporary directory, which is removed afterwards. */
export function withEmptyBunConfig(run) {
  const dir = mkdtempSync(join(tmpdir(), "bun-child-"));
  try {
    const file = join(dir, "bunfig.toml");
    writeFileSync(file, "");
    return run(`--config=${file}`);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
