import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import type { Plugin } from "vite";
import { describe, expect, it, vi } from "vitest";
import { legalNotices } from "./legal-plugin.ts";

const REPO_LEGAL = readFileSync(fileURLToPath(new URL("../../LEGAL.md", import.meta.url)), "utf8");

/** What the plugin passes to Rollup's `emitFile` when the bundle is generated. */
function emitted(plugin: Plugin): unknown[] {
  const emitFile = vi.fn();
  const hook = plugin.generateBundle;
  const handler = typeof hook === "function" ? hook : hook?.handler;
  void handler?.call({ emitFile } as never, {} as never, {}, false);
  return emitFile.mock.calls.map((call) => call[0]);
}

describe("legalNotices", () => {
  it("[LEGAL-001] emits the repo-root LEGAL.md as an asset named LEGAL.md", () => {
    expect(emitted(legalNotices())).toEqual([
      { type: "asset", fileName: "LEGAL.md", source: REPO_LEGAL },
    ]);
  });

  it("[LEGAL-001] reads the file it is given", () => {
    const path = fileURLToPath(new URL("./package.json", import.meta.url));
    const [asset] = emitted(legalNotices(path)) as { source: string }[];
    expect(asset?.source).toBe(readFileSync(path, "utf8"));
  });
});
