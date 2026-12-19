import { readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { root, trackedUnder, workspaceDirs } from "./helpers/repo.ts";

const ENGINES = workspaceDirs()
  .filter((d) => d.startsWith("packages/"))
  .map((d) => d.slice("packages/".length));

// Import specifiers an engine package must never use: Svelte, SvelteKit,
// app-only aliases, the app package, and anything reaching into apps/.
const FORBIDDEN = [
  /^svelte(\/|$)/,
  /^@sveltejs\//,
  /^\$app\//,
  /^\$lib(\/|$)/,
  /^#lib(\/|$)/,
  /^@telescope\/web(\/|$)/,
  /(^|\/)apps\//,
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

/** The forbidden modules `source` imports or references, each import whose module is not a fixed string, and each `lib` directive, which would add types such as the DOM's to the whole package. */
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
  for (const { fileName } of file.libReferenceDirectives)
    problems.push(`a lib directive for ${fileName}`);
  for (const { fileName } of [
    ...file.typeReferenceDirectives,
    ...file.referencedFiles,
  ])
    if (FORBIDDEN.some((re) => re.test(fileName))) problems.push(fileName);
  return problems;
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
    ['/// <reference types="svelte" />', "svelte"],
    [
      '/// <reference path="../../../apps/web/src/app.d.ts" />',
      "../../../apps/web/src/app.d.ts",
    ],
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
    '/// <reference types="node" />',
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
