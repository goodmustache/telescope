import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { root, trackedUnder, workspaceDirs } from "./helpers/repo.ts";

const ENGINES = workspaceDirs()
  .filter((d) => d.startsWith("packages/"))
  .map((d) => d.slice("packages/".length));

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

type Manifest = Record<string, Record<string, string> | undefined>;

// The only runtime dependencies an engine package may have, each with the
// version specifiers it may use.
const ALLOWED_DEPENDENCIES = new Map([
  [
    "@bufbuild/protobuf",
    { spec: /^[\^~]?\d+\.\d+\.\d+$/, kind: "a registry version" },
  ],
  [
    "@goodmustache/sf2e-schema",
    {
      spec: /^github:goodmustache\/sf2e-schema#v\d+\.\d+\.\d+$/,
      kind: "an exact tag",
    },
  ],
]);

function dependencyProblems(manifest: Manifest): string[] {
  const problems: string[] = [];
  for (const field of [
    "dependencies",
    "optionalDependencies",
    "peerDependencies",
  ]) {
    for (const [name, spec] of Object.entries(manifest[field] ?? {})) {
      const allowed = ALLOWED_DEPENDENCIES.get(name);
      if (!allowed) problems.push(`${field}: ${name} is not allowed`);
      else if (!allowed.spec.test(spec)) {
        problems.push(`${field}: ${name} must be ${allowed.kind}, not ${spec}`);
      }
    }
  }
  return problems;
}

describe("engine package boundaries", () => {
  it("finds the engine packages", () => {
    expect(ENGINES.sort()).toEqual([
      "builder",
      "character",
      "ruleset",
      "society",
    ]);
  });

  it("[ARCH-001] engine sources import no Svelte, SvelteKit or app code", () => {
    const violations: string[] = [];
    for (const pkg of ENGINES) {
      for (const file of trackedUnder(`packages/${pkg}/src`)) {
        if (!/\.[cm]?[jt]s$/.test(file)) continue;
        for (const spec of specifiers(readFileSync(join(root, file), "utf8"))) {
          if (FORBIDDEN.some((re) => re.test(spec)))
            violations.push(`${file}: ${spec}`);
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
    const hits = specifiers(sample).filter((s) =>
      FORBIDDEN.some((re) => re.test(s)),
    );
    expect(hits).toHaveLength(4);
  });

  it.each(ENGINES)(
    "[ARCH-001] engine packages compile without DOM types %j",
    (pkg) => {
      const tsconfig = JSON.parse(
        readFileSync(join(root, "packages", pkg, "tsconfig.json"), "utf8"),
      );
      const lib: string[] = tsconfig.compilerOptions.lib;
      expect(lib.map((l) => l.toLowerCase())).toEqual(["es2024"]);
    },
  );

  it.each(ENGINES)(
    "[ARCH-001] engine packages have only the allowed runtime dependencies %j",
    (pkg) => {
      const manifest = JSON.parse(
        readFileSync(join(root, "packages", pkg, "package.json"), "utf8"),
      );
      expect(dependencyProblems(manifest), pkg).toEqual([]);
    },
  );

  it("[ARCH-001] the dependency check accepts the allowed dependencies", () => {
    expect(dependencyProblems({})).toEqual([]);
    expect(
      dependencyProblems({
        dependencies: {
          "@bufbuild/protobuf": "^2.17.0",
          "@goodmustache/sf2e-schema": "github:goodmustache/sf2e-schema#v0.2.0",
        },
      }),
    ).toEqual([]);
  });

  it.each(["dependencies", "optionalDependencies", "peerDependencies"])(
    "[ARCH-001] the dependency check rejects another package in %s",
    (field) => {
      expect(dependencyProblems({ [field]: { "left-pad": "1.3.0" } })).toEqual([
        `${field}: left-pad is not allowed`,
      ]);
    },
  );

  it.each(
    ["dependencies", "optionalDependencies", "peerDependencies"].flatMap(
      (field) =>
        [
          "npm:svelte@5.0.0",
          "npm:@bufbuild/protobuf@2.17.0",
          "github:example/protobuf",
          "file:../protobuf",
          "https://example.com/protobuf-2.17.0.tgz",
          "latest",
          "*",
          "",
          "^2.17.0 || npm:svelte@5.0.0",
        ].map((spec) => [field, spec]),
    ),
  )(
    "[ARCH-001] the dependency check rejects, in %s, the protobuf version '%s'",
    (field, spec) => {
      expect(
        dependencyProblems({ [field]: { "@bufbuild/protobuf": spec } }),
      ).toEqual([
        `${field}: @bufbuild/protobuf must be a registry version, not ${spec}`,
      ]);
    },
  );

  it.each(["2.17.0", "^2.17.0", "~2.17.0"])(
    "[ARCH-001] the dependency check accepts the protobuf version '%s'",
    (spec) => {
      expect(
        dependencyProblems({ dependencies: { "@bufbuild/protobuf": spec } }),
      ).toEqual([]);
    },
  );

  it.each(["#main", "", "#v0.2", "#semver:^0.2.0", "#v0.2.0-rc.1"])(
    "[ARCH-001] the dependency check rejects the schema ref '%s'",
    (ref) => {
      const spec = `github:goodmustache/sf2e-schema${ref}`;
      expect(
        dependencyProblems({
          dependencies: { "@goodmustache/sf2e-schema": spec },
        }),
      ).toEqual([
        `dependencies: @goodmustache/sf2e-schema must be an exact tag, not ${spec}`,
      ]);
    },
  );
});
