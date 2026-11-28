import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { listFiles, ROOT } from "./helpers.ts";

const ENGINES = readdirSync(join(ROOT, "packages"));

// Import specifiers an engine package must never use: Svelte, SvelteKit,
// app-only aliases, and anything reaching into apps/.
const FORBIDDEN = [
  /^svelte(\/|$)/,
  /^@sveltejs\//,
  /^\$app\//,
  /^\$lib(\/|$)/,
  /^#lib\//,
  /(^|\/)apps\//,
];

const SPECIFIER =
  /(?:import|export)\s+(?:type\s+)?(?:[^'"]*?\s+from\s+)?["']([^"']+)["']|import\(\s*["']([^"']+)["']\s*\)/g;

function specifiers(source: string): string[] {
  return [...source.matchAll(SPECIFIER)].map((m) => m[1] ?? m[2] ?? "");
}

describe("engine package boundaries", () => {
  it("finds the engine packages", () => {
    expect(ENGINES.sort()).toEqual(["character", "ruleset", "society"]);
  });

  it("[ARCH-001] engine sources import no Svelte, SvelteKit or app code", () => {
    const violations: string[] = [];
    for (const pkg of ENGINES) {
      for (const file of listFiles(join(ROOT, "packages", pkg, "src"))) {
        if (!/\.[cm]?[jt]s$/.test(file)) continue;
        for (const spec of specifiers(readFileSync(join(ROOT, file), "utf8"))) {
          if (FORBIDDEN.some((re) => re.test(spec))) violations.push(`${file}: ${spec}`);
        }
      }
    }
    expect(violations).toEqual([]);
  });

  it("[ARCH-001] the forbidden-import scan detects violations", () => {
    const sample = [
      'import { mount } from "svelte";',
      'import { goto } from "$app/navigation";',
      'export { x } from "../../apps/web/src/lib/x.ts";',
      'const m = await import("@sveltejs/kit");',
    ].join("\n");
    const hits = specifiers(sample).filter((s) => FORBIDDEN.some((re) => re.test(s)));
    expect(hits).toHaveLength(4);
  });

  it("[ARCH-001] engine packages compile without DOM types and have no runtime deps", () => {
    for (const pkg of ENGINES) {
      const tsconfig = JSON.parse(
        readFileSync(join(ROOT, "packages", pkg, "tsconfig.json"), "utf8"),
      );
      const lib: string[] = tsconfig.compilerOptions.lib;
      expect(lib.map((l) => l.toLowerCase())).toEqual(["es2024"]);

      const manifest = JSON.parse(
        readFileSync(join(ROOT, "packages", pkg, "package.json"), "utf8"),
      );
      expect(manifest.dependencies ?? {}).toEqual({});
    }
  });
});
