import { readdirSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = fileURLToPath(new URL("..", import.meta.url));

const SKIP = new Set([
  ".git",
  "node_modules",
  "build",
  "dist",
  ".svelte-kit",
  "test-results",
  "playwright-report",
  "coverage",
  ".cache",
]);

/** Recursively list files under `dir`, as repo-relative POSIX paths. */
export function listFiles(dir: string): string[] {
  const out: string[] = [];
  const walk = (d: string) => {
    let entries: string[];
    try {
      entries = readdirSync(d);
    } catch {
      return;
    }
    for (const name of entries) {
      if (SKIP.has(name)) continue;
      const p = join(d, name);
      if (statSync(p).isDirectory()) walk(p);
      else out.push(relative(ROOT, p).split(sep).join("/"));
    }
  };
  walk(dir);
  return out.sort();
}

/** Workspace package directories (repo-relative), including the root. */
export function workspaceDirs(): string[] {
  const dirs = ["."];
  for (const group of ["apps", "packages"]) {
    for (const name of readdirSync(join(ROOT, group))) {
      if (statSync(join(ROOT, group, name)).isDirectory()) dirs.push(`${group}/${name}`);
    }
  }
  return dirs;
}
