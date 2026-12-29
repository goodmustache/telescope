// SPDX-License-Identifier: Apache-2.0
// Tests for docs/specs/repo-hygiene.md: the Dependabot configuration (REPO-013).
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { parse } from "yaml";
import { root, workspaceDirs, workspaceManifest } from "./helpers/repo.ts";

vi.setConfig({ testTimeout: 30_000 });

interface Group {
  patterns?: string[];
  "exclude-patterns"?: string[];
  "update-types"?: string[];
}
interface Update {
  "package-ecosystem": string;
  directory: string;
  schedule: { interval: string };
  cooldown?: { "default-days"?: number };
  "commit-message"?: { prefix?: string };
  assignees?: string[];
  groups?: Record<string, Group>;
  ignore?: { "dependency-name": string; "update-types"?: string[] }[];
}

const file = join(root, ".github", "dependabot.yml");
const config = (
  existsSync(file) ? parse(readFileSync(file, "utf8")) : { updates: [] }
) as {
  version?: number;
  updates: Update[];
};
const entry = (ecosystem: string): Update | undefined =>
  config.updates.find((u) => u["package-ecosystem"] === ecosystem);

/** Every dependency name in the root and workspace manifests. */
const dependencies = new Set(
  workspaceDirs().flatMap((dir) => {
    const manifest = JSON.parse(workspaceManifest(dir)) as Record<
      string,
      Record<string, string> | undefined
    >;
    return [
      "dependencies",
      "devDependencies",
      "optionalDependencies",
      "peerDependencies",
    ].flatMap((k) => Object.keys(manifest[k] ?? {}));
  }),
);
/** Whether a Dependabot pattern (`*` matches any run of characters) names a dependency of the repository. */
const matchesDependency = (pattern: string): boolean => {
  const [first = "", ...rest] = pattern.split("*");
  const matches = (name: string): boolean => {
    if (!name.startsWith(first)) return false;
    if (rest.length === 0) return name === first;
    let at = first.length;
    for (const [i, part] of rest.entries()) {
      const found =
        i === rest.length - 1
          ? name.length - part.length
          : name.indexOf(part, at);
      if (found < at || !name.startsWith(part, found)) return false;
      at = found + part.length;
    }
    return true;
  };
  return [...dependencies].some(matches);
};
const ALL = ["major", "minor", "patch"];

describe("Dependabot configuration", () => {
  it("[REPO-013] updates Bun packages and GitHub Actions from the repository root only", () => {
    expect(config.version).toBe(2);
    expect(
      config.updates.map((u) => [u["package-ecosystem"], u.directory]),
    ).toEqual([
      ["bun", "/"],
      ["github-actions", "/"],
    ]);
  });

  it.each(["bun", "github-actions"])(
    "[REPO-013] %s updates run weekly after a 7-day cooldown",
    (ecosystem) => {
      const u = entry(ecosystem);
      expect(u?.schedule).toEqual({ interval: "weekly" });
      expect(u?.cooldown).toEqual({ "default-days": 7 });
    },
  );

  it("[REPO-013] groups the lint toolchains (majors included) and protobuf-es ahead of the remaining minor and patch updates", () => {
    // Groups run in file order, and a later group skips a dependency an earlier one handled, so the order matters.
    expect(Object.keys(entry("bun")?.groups ?? {})).toEqual([
      "oxlint",
      "typescript-eslint",
      "protobuf-es",
      "bun-minor-and-patch",
    ]);
    expect(entry("bun")?.groups).toEqual({
      oxlint: { patterns: ["oxlint", "tsrs"], "update-types": ALL },
      "typescript-eslint": {
        patterns: [
          "@typescript-eslint/eslint-plugin",
          "@typescript-eslint/parser",
        ],
        "update-types": ALL,
      },
      "protobuf-es": {
        patterns: ["@bufbuild/protobuf", "@bufbuild/protovalidate"],
        "update-types": ["minor", "patch"],
      },
      "bun-minor-and-patch": { "update-types": ["minor", "patch"] },
    });
    expect(entry("github-actions")?.groups).toEqual({
      "actions-minor-and-patch": { "update-types": ["minor", "patch"] },
    });
  });

  it("[REPO-013] never proposes the schema pin, a protobuf-es major or TypeScript", () => {
    expect(entry("bun")?.ignore).toEqual([
      { "dependency-name": "@goodmustache/sf2e-schema" },
      {
        "dependency-name": "@bufbuild/*",
        "update-types": ["version-update:semver-major"],
      },
      { "dependency-name": "typescript" },
    ]);
    expect(entry("github-actions")?.ignore).toBeUndefined();
  });

  it("[REPO-013] groups name exact dependencies, and each toolchain group has all of its family", () => {
    // The pattern-less catch-all counts as more specific than a wildcard and takes its dependencies, so a wildcard
    // group would never apply.
    const groups: Record<string, Group | undefined> =
      entry("bun")?.groups ?? {};
    const names = Object.values(groups).flatMap((g) => [
      ...(g?.patterns ?? []),
      ...(g?.["exclude-patterns"] ?? []),
    ]);
    expect(names.length).toBeGreaterThan(0);
    expect(
      names.filter((n) => n.includes("*") || ![...dependencies].includes(n)),
    ).toEqual([]);
    const members = (group: string): string[] =>
      [...(groups[group]?.patterns ?? [])].sort();
    const family = (prefix: string): string[] =>
      [...dependencies].filter((d) => d.startsWith(prefix)).sort();
    expect(family("@typescript-eslint/"), "typescript-eslint").toEqual(
      members("typescript-eslint"),
    );
    expect(family("@bufbuild/"), "protobuf-es").toEqual(members("protobuf-es"));
  });

  it("[REPO-013] names only dependencies the repository has", () => {
    const bun = entry("bun");
    const names = [
      ...(bun?.ignore ?? []).map((i) => i["dependency-name"]),
      ...Object.values(bun?.groups ?? {}).flatMap((g) => [
        ...(g.patterns ?? []),
        ...(g["exclude-patterns"] ?? []),
      ]),
    ];
    expect(names.length).toBeGreaterThan(0);
    expect(names.filter((n) => !matchesDependency(n))).toEqual([]);
  });

  it.each(["bun", "github-actions"])(
    "[REPO-013] assigns %s update PRs to XenoPhex",
    (ecosystem) => {
      expect(entry(ecosystem)?.assignees).toEqual(["XenoPhex"]);
    },
  );

  it("[REPO-013] labels Bun updates deps and Actions updates ci in commit messages", () => {
    expect(entry("bun")?.["commit-message"]).toEqual({ prefix: "deps" });
    expect(entry("github-actions")?.["commit-message"]).toEqual({
      prefix: "ci",
    });
  });
});
