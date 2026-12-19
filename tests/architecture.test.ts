import { spawnSync } from "node:child_process";
import { readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { afterAll, describe, expect, it, vi } from "vitest";
import { testEnv } from "./helpers/env.ts";
import { root, trackedUnder, workspaceDirs } from "./helpers/repo.ts";
import { removeTempDirs, tempDir } from "./helpers/temp.ts";

// Tests here start processes, which can take seconds on a slow CI runner.
vi.setConfig({ testTimeout: 30_000 });

afterAll(removeTempDirs);

const ENGINES = workspaceDirs()
  .filter((d) => d.startsWith("packages/"))
  .map((d) => d.slice("packages/".length));

// Import specifiers an engine package must never use: Svelte, SvelteKit,
// app-only aliases, the app package, anything reaching into apps/, and the
// Node types, which declare globals such as fetch and localStorage.
const FORBIDDEN = [
  /^svelte(\/|$)/,
  /^@sveltejs\//,
  /^\$app\//,
  /^\$lib(\/|$)/,
  /^#lib(\/|$)/,
  /^@telescope\/web(\/|$)/,
  /(^|\/)apps\//,
  /^node(\/|$)/,
  /(^|\/)@types\/node(\/|$)/,
];

/** The node that names the module when `node` imports one; null for an `import()` or `require()` without an argument. */
function moduleOf(node: ts.Node): ts.Node | null | undefined {
  if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node))
    return node.moduleSpecifier;
  if (ts.isExternalModuleReference(node)) return node.expression;
  if (ts.isImportTypeNode(node))
    return ts.isLiteralTypeNode(node.argument)
      ? node.argument.literal
      : node.argument;
  if (
    ts.isCallExpression(node) &&
    (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
      (ts.isIdentifier(node.expression) && node.expression.text === "require"))
  )
    return node.arguments[0] ?? null;
  return undefined;
}

/** The forbidden modules `source` imports, each import whose module is not a fixed string, and each reference directive, which can add types such as the DOM's or Node's to the whole package. */
function importProblems(source: string): string[] {
  const problems: string[] = [];
  const visit = (node: ts.Node): void => {
    const module = moduleOf(node);
    if (module === null || (module && !ts.isStringLiteralLike(module)))
      problems.push("an import whose module is not a fixed string");
    else if (module && FORBIDDEN.some((re) => re.test(module.text)))
      problems.push(module.text);
    ts.forEachChild(node, visit);
  };
  const file = ts.createSourceFile("engine.ts", source, ts.ScriptTarget.Latest);
  visit(file);
  for (const [kind, references] of [
    ["lib", file.libReferenceDirectives],
    ["types", file.typeReferenceDirectives],
    ["path", file.referencedFiles],
  ] as const)
    for (const { fileName } of references)
      problems.push(`a ${kind} directive for ${fileName}`);
  return problems;
}

/** The Node, DOM and web worker type files that `tsrs` loads for the `tsconfig.json` in `dir`. */
function browserTypeFiles(dir: string): string[] {
  const res = spawnSync(
    process.execPath,
    [
      "--no-env-file",
      "run",
      "--bun",
      join(root, "node_modules", ".bin", "tsrs"),
      "--noEmit",
      "-p",
      "tsconfig.json",
      "--listFilesOnly",
    ],
    {
      cwd: dir,
      encoding: "utf8",
      env: testEnv({ HOME: process.env["HOME"] }),
    },
  );
  expect(res.status, res.stdout + res.stderr).toBe(0);
  const files = res.stdout.split(/\r?\n/);
  expect(files.some((f) => f.endsWith("/lib.es2024.d.ts"))).toBe(true);
  return files.filter((f) =>
    /\/@types\/node\/|\/lib\.(dom|webworker)\./.test(f),
  );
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

  it("[ARCH-001] engine files import no Svelte, SvelteKit or app code", () => {
    const violations: string[] = [];
    for (const pkg of ENGINES) {
      for (const file of trackedUnder(`packages/${pkg}`)) {
        if (!/\.[cm]?[jt]s$/.test(file)) continue;
        for (const problem of importProblems(
          readFileSync(join(root, file), "utf8"),
        ))
          violations.push(`${file}: ${problem}`);
      }
    }
    expect(violations).toEqual([]);
  });

  it.each([
    "svelte",
    "svelte/store",
    "@sveltejs/kit",
    "$app/navigation",
    "$lib",
    "$lib/x",
    "#lib",
    "#lib/x",
    "@telescope/web",
    "@telescope/web/src/lib/x.ts",
    "../../apps/web/src/lib/x.ts",
    "node",
    "node/fs",
    "@types/node",
    "@types/node/fs",
    "../../../node_modules/@types/node/index.d.ts",
  ])("[ARCH-001] the import scan forbids %s", (module) => {
    expect(importProblems(`import { x } from "${module}";`)).toEqual([module]);
  });

  it.each([
    'import "svelte";',
    "import x from 'svelte';",
    'import type { X } from "svelte";',
    'import {\n  a,\n  b,\n} from "svelte";',
    'export { x } from "svelte";',
    'export * from "svelte";',
    'import x = require("svelte");',
    'type X = import("svelte").X;',
    'const x = await import("svelte");',
    "const x = await import(`svelte`);",
    'const x = await import(/* why */ "svelte", { with: {} });',
    'const x = require("svelte");',
    "const x = require(`svelte`);",
    'function f() {\n  return () => require("svelte");\n}',
  ])("[ARCH-001] the import scan finds the module in %j", (source) => {
    expect(importProblems(source)).toEqual(["svelte"]);
  });

  it.each([
    ['/// <reference lib="dom" />', "a lib directive for dom"],
    ['/// <reference types="node" />', "a types directive for node"],
    ['/// <reference types="vitest" />', "a types directive for vitest"],
    ['/// <reference path="./x.d.ts" />', "a path directive for ./x.d.ts"],
  ])(
    "[ARCH-001] the import scan rejects the directive %s",
    (source, problem) => {
      expect(importProblems(`${source}\nexport const x = 1;\n`)).toEqual([
        problem,
      ]);
    },
  );

  it.each([
    "await import(name);",
    "await import(`svelte/${name}`);",
    'await import("sve" + "lte");',
    "require(name);",
    "require(`svelte/${name}`);",
    "require();",
  ])(
    "[ARCH-001] the import scan rejects a module that is not a fixed string in %j",
    (source) => {
      expect(importProblems(source)).toEqual([
        "an import whose module is not a fixed string",
      ]);
    },
  );

  it.each([
    'import { x } from "./svelte.ts";',
    'import { x } from "#library";',
    'import { x } from "@telescope/ruleset";',
    'import { x } from "node:fs";',
    'import { x } from "./node";',
    'import { x } from "@bufbuild/protobuf";',
    "const x = 1;\nexport { x };",
    'await import("./x.ts");',
    '// import { mount } from "svelte";',
    "const s = 'import { mount } from \"svelte\"';",
    'loader.require("svelte");',
  ])("[ARCH-001] the import scan accepts %j", (source) => {
    expect(importProblems(source)).toEqual([]);
  });

  it.each(ENGINES)(
    "[ARCH-001] engine packages compile without DOM or Node types %j",
    (pkg) => {
      const tsconfig = JSON.parse(
        readFileSync(join(root, "packages", pkg, "tsconfig.json"), "utf8"),
      );
      const lib: string[] = tsconfig.compilerOptions.lib;
      expect(lib.map((l) => l.toLowerCase())).toEqual(["es2024"]);
      expect(tsconfig.compilerOptions.types).toEqual([]);
    },
  );

  it.each(ENGINES)(
    "[ARCH-001] type-checking an engine package loads no Node, DOM or web worker types %j",
    (pkg) => {
      expect(browserTypeFiles(join(root, "packages", pkg))).toEqual([]);
    },
  );

  it.each([
    ["@types/node", 'import "vitest/config";', ["ES2024"]],
    ["lib.dom.", "export {};", ["ES2024", "DOM"]],
    ["lib.webworker.", "export {};", ["ES2024", "WebWorker"]],
  ])("[ARCH-001] the type file check finds %s types", (name, source, lib) => {
    const dir = tempDir("engine-");
    symlinkSync(
      join(root, "packages", "society", "node_modules"),
      join(dir, "node_modules"),
    );
    writeFileSync(join(dir, "x.ts"), `${source}\n`);
    writeFileSync(
      join(dir, "tsconfig.json"),
      JSON.stringify({
        extends: join(root, "tsconfig.base.json"),
        compilerOptions: { lib, types: [] },
        include: ["*.ts"],
      }),
    );
    const found = browserTypeFiles(dir);
    expect(found.length).toBeGreaterThan(0);
    expect(found.filter((f) => !f.includes(name))).toEqual([]);
  });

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
