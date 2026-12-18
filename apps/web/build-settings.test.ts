import { readFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { escapeForLog } from "../../scripts/cli.mjs";
import { buildSettings } from "./build-settings.ts";
import { cspDirectives } from "./csp.ts";

describe("build settings", () => {
  it.each([
    [
      { BASE_PATH: "/a b" },
      `BASE_PATH must be empty or /name segments of letters, digits, ".", "_", "~" and "-", none "." or "..", got ${escapeForLog("/a b")}`,
    ],
    [
      { SF2E_DATA_URL: "http://example.org" },
      `SF2E_DATA_URL must be an https URL with a DNS host name and no credentials, query, fragment, "*" or port, in canonical form, got ${escapeForLog("http://example.org")}`,
    ],
    [
      { GITHUB_REPOSITORY: "a/b/c" },
      `GITHUB_REPOSITORY must be owner/name, got ${escapeForLog("a/b/c")}`,
    ],
    [
      { TELESCOPE_CHANNEL: "prod" },
      `TELESCOPE_CHANNEL must be empty, delta or semver, got ${escapeForLog("prod")}`,
    ],
    [
      {
        BASE_PATH: "/a",
        SF2E_DATA_URL: "https://x.example/d",
        TELESCOPE_CHANNEL: "Delta",
      },
      `TELESCOPE_CHANNEL must be empty, delta or semver, got ${escapeForLog("Delta")}`,
    ],
  ])(
    "[RELEASE-011] validates every input before returning: rejects %j",
    (env, message) => {
      expect(() => buildSettings(env)).toThrow(new Error(message));
    },
  );

  it("[RELEASE-011] defaults an empty env to the published site's settings", () => {
    expect(buildSettings({})).toEqual({
      base: "",
      directives: cspDirectives("https://goodmustache.github.io"),
      issuesUrl: "https://github.com/goodmustache/telescope/issues",
      channel: "local",
      dataBase: "https://goodmustache.github.io/sf2e-data/delta",
    });
  });

  it.each([
    ["semver", "https://x.example/d"],
    ["delta", "https://x.example/d/delta"],
    ["", "https://x.example/d/delta"],
  ])(
    "[RELEASE-011] TELESCOPE_CHANNEL=%j gives the data base URL %j",
    (value, dataBase) => {
      expect(
        buildSettings({
          BASE_PATH: "/t",
          SF2E_DATA_URL: "https://x.example/d/",
          GITHUB_REPOSITORY: "a/b",
          TELESCOPE_CHANNEL: value,
        }),
      ).toEqual({
        base: "/t",
        directives: cspDirectives("https://x.example"),
        issuesUrl: "https://github.com/a/b/issues",
        channel: value === "" ? "local" : value,
        dataBase,
      });
    },
  );
});

/**
 * The module specifiers a file imports at run time. Only an `import type` or `export type` declaration is
 * erased; `import { type X } from "y"` still imports `y` under a runtime's type stripping, so it counts.
 */
function valueImports(fileName: string, text: string): string[] {
  const source = ts.createSourceFile(
    fileName,
    text,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS,
  );
  const specifiers: string[] = [];
  const visit = (node: ts.Node): void => {
    if (
      ts.isImportDeclaration(node) &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      if (!node.importClause?.isTypeOnly)
        specifiers.push(node.moduleSpecifier.text);
    } else if (
      ts.isExportDeclaration(node) &&
      node.moduleSpecifier &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      if (!node.isTypeOnly) specifiers.push(node.moduleSpecifier.text);
    } else if (ts.isImportEqualsDeclaration(node)) {
      if (!node.isTypeOnly)
        specifiers.push(node.moduleReference.getText(source));
    } else if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword
    ) {
      specifiers.push(node.arguments[0]?.getText(source) ?? "");
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return specifiers;
}

describe("value imports of the files the site build copies", () => {
  it.each([
    ['import type { A } from "a";', []],
    ['import type A from "a";', []],
    ['export type { A } from "a";', []],
    ['import { type A } from "a";', ["a"]],
    ['import A, { type B } from "a";', ["a"]],
    ['import * as a from "a";', ["a"]],
    ['import "a";', ["a"]],
    ["import {\n  b,\n} from 'b';", ["b"]],
    ['export { b } from "b";', ["b"]],
    ['export * from "b";', ["b"]],
    ['const c = await import("c");', ['"c"']],
    [
      '// import { d } from "d";\n/* import "d"; */\nconst s = \'import "d"\';',
      [],
    ],
  ])("reads the value imports of %j as %j", (text, expected) => {
    expect(valueImports("example.ts", text)).toEqual(expected);
  });

  it.each(["base-path.ts", "csp.ts", "repository.ts"])(
    "%s imports only ../../scripts/cli.mjs at run time",
    (file) => {
      const text = readFileSync(join(import.meta.dirname, file), "utf8");
      expect(valueImports(file, text)).toEqual(["../../scripts/cli.mjs"]);
    },
  );
});
