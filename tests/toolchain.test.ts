// SPDX-License-Identifier: Apache-2.0
// Tests for docs/specs/release.md: the Bun toolchain (RELEASE-007) and the config that keeps it from reading .env files (RELEASE-015).
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  root,
  trackedFiles,
  workspaceDirs,
  workspaceManifest,
} from "./helpers/repo.ts";

vi.setConfig({ testTimeout: 30_000 });

type Manifest = {
  packageManager?: string;
  engines?: Record<string, string>;
  workspaces?: string[];
  scripts?: Record<string, string>;
};

const manifest = (dir: string): Manifest =>
  JSON.parse(workspaceManifest(dir)) as Manifest;

const ROOT_BUNFIG =
  'env = false\ntelemetry = false\n\n[install]\nlinker = "isolated"\n\n[run]\nbun = true\n\n[fmt]\nignorePatterns = ["guard-git/", "LEGAL.md"]\n';
const WORKSPACE_BUNFIG =
  "env = false\ntelemetry = false\n\n[run]\nbun = true\n";

const ROOT_SCRIPTS: Record<string, string> = {
  dev: "bun --filter @telescope/web dev",
  build: "bun run --filter '*' --if-present build",
  typecheck:
    "bun run --parallel --no-exit-on-error 'bun run --workspaces --if-present typecheck' 'tsrs --noEmit -p tsconfig.json'",
  test: "bun run --parallel --no-exit-on-error test:packages test:repo",
  "test:packages": "bun run --filter '*' --if-present test",
  "test:repo": "bun --bun vitest run",
  "test:e2e": "bun --filter @telescope/web test:e2e",
  "spec:check":
    "bun guard-git/spec-check.mjs --refs CLAUDE.md docs/versioning.md README.md",
  guard: "bun scripts/repo-guard.mjs",
  "release:check": "bun scripts/release.mjs check",
};

const CHECKS_SCRIPT =
  "bun --filter @telescope/web prepare && bun run --parallel --no-exit-on-error spec:check release:check lint:files typecheck";

const WORKSPACE_SCRIPTS: Record<string, Record<string, string>> = {
  "apps/web": {
    dev: "vite dev",
    build: "vite build",
    preview: "vite preview",
    prepare: "bun --bun svelte-kit sync",
    typecheck:
      "svelte-kit sync && svelte-check --tsconfig ./tsconfig.json --fail-on-warnings",
    test: "vitest run",
    "test:e2e": "playwright test",
  },
  "packages/builder": { test: "vitest run" },
  "packages/ruleset": { test: "vitest run" },
  "packages/character": { test: "vitest run" },
  "packages/society": { test: "vitest run" },
};

describe("Bun toolchain", () => {
  it("[RELEASE-015] bunfig.toml turns off .env loading, links in isolation and runs tools on Bun", () => {
    expect(readFileSync(join(root, "bunfig.toml"), "utf8")).toBe(ROOT_BUNFIG);
  });

  it("[RELEASE-007] every workspace commits a bunfig.toml without .env files that runs its tools on Bun", () => {
    const dirs = workspaceDirs().filter((d) => d !== ".");
    expect(dirs).toEqual(Object.keys(WORKSPACE_SCRIPTS).sort());
    const tracked = trackedFiles();
    for (const dir of dirs) {
      expect(tracked, dir).toContain(`${dir}/bunfig.toml`);
      expect(readFileSync(join(root, dir, "bunfig.toml"), "utf8"), dir).toBe(
        WORKSPACE_BUNFIG,
      );
    }
  });

  it("[RELEASE-007] package.json names Bun 1.5.0 and no Node engine", () => {
    const pkg = manifest(".");
    expect(pkg.packageManager).toBe("bun@1.5.0");
    expect(pkg.engines).toEqual({ bun: ">=1.5.0" });
  });

  it("[REPO-016] checks syncs SvelteKit once, then runs every read-only check together", () => {
    expect(manifest(".").scripts?.["checks"]).toBe(CHECKS_SCRIPT);
  });

  it("[RELEASE-007] the root and every workspace run their scripts on Bun", () => {
    const scripts = manifest(".").scripts ?? {};
    for (const [name, command] of Object.entries(ROOT_SCRIPTS)) {
      expect(scripts[name], `root ${name}`).toBe(command);
    }
    for (const [dir, expected] of Object.entries(WORKSPACE_SCRIPTS)) {
      const own = manifest(dir).scripts ?? {};
      for (const [name, command] of Object.entries(expected)) {
        expect(own[name], `${dir} ${name}`).toBe(command);
      }
    }
  });

  it.each(workspaceDirs())(
    "[RELEASE-007] no package script names pnpm or node %j",
    (dir) => {
      for (const [name, command] of Object.entries(
        manifest(dir).scripts ?? {},
      )) {
        expect(command, `${dir} ${name}`).not.toContain("pnpm");
        expect(command, `${dir} ${name}`).not.toMatch(/\bnode\b/);
      }
    },
  );

  it("[RELEASE-007] every script's shebang is bun, except the guarded repo-guard.mjs, whose edits need maintainer approval", () => {
    const files = trackedFiles().filter(
      (f) => /^scripts\/[^/]+\.mjs$/.test(f) && f !== "scripts/repo-guard.mjs",
    );
    const shebangs = files.flatMap((f) => {
      const first = readFileSync(join(root, f), "utf8").split("\n", 1)[0] ?? "";
      return first.startsWith("#!") ? [[f, first]] : [];
    });
    expect(shebangs.length).toBeGreaterThan(0);
    for (const [file, first] of shebangs)
      expect(first, file).toBe("#!/usr/bin/env bun");
  });

  it("[RELEASE-007] the repository has bun.lock and no pnpm files", () => {
    const tracked = trackedFiles();
    expect(tracked).toContain("bun.lock");
    expect(tracked).not.toContain("pnpm-lock.yaml");
    expect(tracked).not.toContain("pnpm-workspace.yaml");
    expect(existsSync(join(root, "pnpm-lock.yaml"))).toBe(false);
    expect(existsSync(join(root, "pnpm-workspace.yaml"))).toBe(false);
  });

  it("[RELEASE-007] the workspaces are apps/* and packages/*", () => {
    expect(manifest(".").workspaces).toEqual(["apps/*", "packages/*"]);
  });
});
