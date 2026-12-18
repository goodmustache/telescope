// SPDX-License-Identifier: Apache-2.0
// The root `bunfig.toml`, parsed by the Bun that runs the tests.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { root } from "./repo.ts";

interface BunGlobal {
  Bun: { TOML: { parse(text: string): Record<string, unknown> } };
}

/** The parsed root `bunfig.toml`. */
export function rootBunfig(): Record<string, unknown> {
  return (globalThis as unknown as BunGlobal).Bun.TOML.parse(
    readFileSync(join(root, "bunfig.toml"), "utf8"),
  );
}
