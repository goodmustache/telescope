// SPDX-License-Identifier: Apache-2.0
// Tests for docs/specs/repo-hygiene.md: type-aware Oxlint with a trimmed ESLint (REPO-005) and the engine import ban (ARCH-001), and for the type check of the developer tools (BUILD-051, docs/specs/builder.md).
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  mkdirSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
  existsSync,
} from "node:fs";
import { join } from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import { ESLint } from "eslint";
import { builtinRules } from "eslint/use-at-your-own-risk";
import tsPlugin from "@typescript-eslint/eslint-plugin";
import sveltePlugin from "eslint-plugin-svelte";
import { testEnv } from "./helpers/env.ts";
import { manifestViolations } from "./helpers/manifest.ts";
import { formatterConfigProblems } from "./helpers/formatter-config.ts";
import {
  isSubtree,
  root,
  trackedFiles,
  workspaceManifest,
} from "./helpers/repo.ts";
import { rootBunfig } from "./helpers/bunfig.ts";
import { committedLock } from "./helpers/lock.ts";
import { packageJsonWithOverride } from "../scripts/upstream.mjs";
import { removeTempDirs, tempDir } from "./helpers/temp.ts";

// Tests here start processes, which can take seconds on a slow CI runner.
vi.setConfig({ testTimeout: 30_000 });

afterAll(removeTempDirs);

interface FlatConfig {
  files?: string[];
  rules?: Record<string, unknown>;
}

const pkg = JSON.parse(workspaceManifest(".")) as {
  scripts: Record<string, string>;
  devDependencies: Record<string, string>;
};
const rawConfig = readFileSync(join(root, ".oxlintrc.json"), "utf8");
const rawLines = rawConfig.split("\n");
const wholeLineComment = /^\s*\/\//;

interface Override {
  files: string[];
  rules?: Record<string, unknown>;
  env?: Record<string, boolean>;
  globals?: Record<string, string>;
}
interface Config {
  env?: Record<string, boolean>;
  categories: Record<string, string>;
  plugins: string[];
  rules: Record<string, unknown>;
  ignorePatterns: string[];
  jsPlugins?: unknown[];
  overrides: Override[];
}
const config = JSON.parse(
  rawLines.filter((line) => !wholeLineComment.test(line)).join("\n"),
) as Config;
const base = JSON.parse(
  readFileSync(join(root, "tests", "fixtures", "oxlint-base.json"), "utf8"),
) as Config;

/** The build constants the Vite config defines, which the app's sources read as read-only globals. */
const BUILD_GLOBALS = {
  __TELESCOPE_ISSUES_URL__: "readonly",
  __TELESCOPE_CHANNEL__: "readonly",
  __SF2E_DATA_BASE__: "readonly",
  __TELESCOPE_LICENSES_URL__: "readonly",
};

const TYPE_AWARE = [
  "no-floating-promises",
  "await-thenable",
  "no-misused-spread",
  "no-base-to-string",
  "no-for-in-array",
  "no-array-delete",
  "unbound-method",
  "restrict-template-expressions",
  "require-array-sort-compare",
  "no-unnecessary-type-assertion",
  "no-redundant-type-constituents",
  "no-implied-eval",
  "no-duplicate-type-constituents",
];

/** Rules that typescript-eslint's `eslint-recommended` turns off for the TypeScript compiler but that Oxlint has no rule for, or runs elsewhere. */
const TS_CHECKED_NOT_IN_OXLINT = ["no-dupe-args", "no-new-symbol", "no-undef"];

/** The base rules typescript-eslint's `eslint-recommended` leaves to the TypeScript compiler. */
const TS_CHECKED = Object.entries(
  (tsPlugin.configs["flat/eslint-recommended"] as FlatConfig).rules ?? {},
)
  .filter(
    ([, setting]) => (Array.isArray(setting) ? setting[0] : setting) === "off",
  )
  .map(([name]) => name)
  .filter((name) => !TS_CHECKED_NOT_IN_OXLINT.includes(name));

const PROTECTED = ["scripts/cli.mjs", "scripts/repo-guard.mjs"];
const HARNESS = "tests/helpers/workflow.ts";

/** Entries of the config that the other repos' rule set doesn't have. */
const TELESCOPE_ONLY: string[] = [];

const without = (rules: Record<string, unknown>, names: string[]) =>
  Object.fromEntries(
    Object.entries(rules).filter(([name]) => !names.includes(name)),
  );
const tsOverride = (c: Config) =>
  c.overrides.find((o) => o.files.includes("**/*.ts"));
const levelOf = (setting: unknown) =>
  Array.isArray(setting) ? setting[0] : setting;
/** The levels at which Oxlint fails the run. Everything else (`0`, `1`, `"off"`, `"allow"`, `"warn"`) lets a violation through. */
const ENFORCING = [2, "error", "deny"];
const offRules = (rules: Record<string, unknown>): string[] =>
  Object.entries(rules)
    .filter(
      ([, setting]) => !ENFORCING.includes(levelOf(setting) as string | number),
    )
    .map(([name]) => name);
const optionRules = (rules: Record<string, unknown>): string[] =>
  Object.entries(rules)
    .filter(([, setting]) => Array.isArray(setting) && setting.length > 1)
    .map(([name]) => name);

/** Rules configured with options. Each needs a behavioural test below. */
const WITH_OPTIONS = [
  "no-irregular-whitespace",
  "no-restricted-imports",
  "no-unused-vars",
  "typescript/switch-exhaustiveness-check",
];

/** Why `spec` isn't an exact version that the lockfile text resolves `name` to, or `undefined`. */
function pinProblem(
  name: string,
  spec: string | undefined,
  lock: string,
): string | undefined {
  if (!/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/.test(spec ?? ""))
    return `${name}: ${spec} is not an exact version`;
  return lock.includes(`\n    "${name}": ["${name}@${spec}",`)
    ? undefined
    : `${name}: bun.lock does not resolve ${spec}`;
}

/** Oxlint through `bun run`, so the third-party `tsrs-lint` launcher (`#!/usr/bin/env node`) gets `bun run`'s node link. */
function oxlint(cwd: string, args: string[]) {
  return spawnSync(
    process.execPath,
    ["--no-env-file", "run", "--bun", "oxlint", ...args],
    {
      cwd,
      encoding: "utf8",
      env: testEnv({ HOME: process.env["HOME"] }),
    },
  );
}

/** A directory holding the repository's `.oxlintrc.json`, its `node_modules`, the `guard-git/` that the config loads a plugin from, and a strict `tsconfig.json`. */
function oxlintDir(): string {
  const dir = tempDir("oxlint-");
  copyFileSync(join(root, ".oxlintrc.json"), join(dir, ".oxlintrc.json"));
  writeFileSync(
    join(dir, "tsconfig.json"),
    '{"compilerOptions":{"strict":true,"module":"nodenext","target":"es2023","noEmit":true},"include":["**/*.ts"]}',
  );
  symlinkSync(join(root, "node_modules"), join(dir, "node_modules"));
  symlinkSync(join(root, "guard-git"), join(dir, "guard-git"));
  return dir;
}

describe("Oxlint", () => {
  it("[REPO-005] lint syncs SvelteKit, then runs type-aware Oxlint, ESLint and bun fmt --check together; format runs bun fmt, the Oxlint and ESLint fixes, then bun fmt again", () => {
    expect(pkg.scripts["lint"]).toBe(
      "bun --filter @telescope/web prepare && bun run lint:files",
    );
    expect(pkg.scripts["lint:files"]).toBe(
      "bun run --parallel --no-exit-on-error 'oxlint --type-aware --disable-nested-config' 'eslint .' 'bun fmt --check'",
    );
    expect(pkg.scripts["format"]).toBe(
      "bun fmt && oxlint --type-aware --disable-nested-config --fix && eslint . --fix && bun fmt",
    );
    expect(pkg.scripts).not.toHaveProperty("fmt");
  });

  it("[REPO-005] bunfig.toml's [fmt] holds only ignorePatterns, and no oxfmt or Prettier config or dependency exists", () => {
    const toml = rootBunfig();
    expect(toml.fmt).toEqual({ ignorePatterns: ["guard-git/", "LEGAL.md"] });
    const files = trackedFiles().filter((f) => !isSubtree(f));
    expect(
      formatterConfigProblems(files, (f) =>
        readFileSync(join(root, f), "utf8"),
      ),
    ).toEqual([]);
  });

  it.each([
    [".editorconfig"],
    ["packages/builder/.editorconfig"],
    [".prettierrc"],
    ["apps/web/.prettierrc.json"],
    ["prettier.config.js"],
    ["packages/x/prettier.config.mjs"],
    [".prettierignore"],
    ["apps/web/.prettierignore"],
    [".oxfmtrc.json"],
    ["packages/x/.oxfmtrc.jsonc"],
    ["oxfmt.config.ts"],
    ["apps/web/oxfmt.config.mts"],
  ])("[REPO-005] a tracked %s at any depth is reported", (file) => {
    expect(formatterConfigProblems([file], () => "{}")).toHaveLength(1);
  });

  it.each([
    ['{"prettier": {"semi": false}}'],
    ['{"prettier": "@org/config"}'],
    ['{"dependencies": {"prettier": "3"}}'],
    ['{"devDependencies": {"prettier-plugin-svelte": "3"}}'],
    ['{"peerDependencies": {"@prettier/plugin-xml": "3"}}'],
    ['{"optionalDependencies": {"oxfmt": "1"}}'],
  ])("[REPO-005] a package.json with %s is reported", (manifest) => {
    expect(
      formatterConfigProblems(["apps/web/package.json"], () => manifest),
    ).toHaveLength(1);
  });

  it("[REPO-005] a manifest that names no formatter, and a file merely named like a config, are not reported", () => {
    expect(
      formatterConfigProblems(
        ["package.json", "docs/prettierrc.md"],
        () => '{"devDependencies": {"eslint": "1"}}',
      ),
    ).toEqual([]);
  });

  it("[REPO-005] [REPO-006] the Oxlint commands of lint and format skip guard-git/, which holds a config of its own", () => {
    for (const script of ["lint:files", "format"]) {
      const command = /\boxlint ([^&\x27]+)/.exec(pkg.scripts[script]!)![1]!;
      const args = command.split(" ").filter((a) => a !== "" && a !== "--fix");
      const res = oxlint(root, [...args, "--debug=files"]);
      expect(res.status, res.stderr).toBe(0);
      const files = res.stdout.split("\n").filter((f) => f !== "");
      expect(files, script).toContain("scripts/cli.mjs");
      expect(
        files.filter((f) => f.startsWith("guard-git/")),
        script,
      ).toEqual([]);
    }
  });

  it("[REPO-005] bun fmt lists no file under guard-git/ and no LEGAL.md, and lists the Svelte markup", () => {
    const res = spawnSync(
      process.execPath,
      ["--no-env-file", "fmt", "--list-files", "."],
      {
        cwd: root,
        encoding: "utf8",
        env: testEnv({ HOME: process.env["HOME"] }),
      },
    );
    expect(res.status, res.stderr).toBe(0);
    const listed = res.stdout.split("\n").filter((l) => l !== "");
    expect(
      listed.filter((f) => f.startsWith("guard-git/") || f === "LEGAL.md"),
    ).toEqual([]);
    expect(listed).toContain("apps/web/src/lib/Footer.svelte");
  });

  it("[REPO-005] bun fmt --check accepts the package.json that upstream.mjs writes with an overrides entry", () => {
    const text = packageJsonWithOverride(
      workspaceManifest("."),
      "github:o/r#0123456789abcdef0123456789abcdef01234567",
    );
    const res = spawnSync(
      process.execPath,
      ["--no-env-file", "fmt", "--stdin-filepath=package.json"],
      {
        cwd: root,
        input: text,
        encoding: "utf8",
        env: testEnv({ HOME: process.env["HOME"] }),
      },
    );
    expect(res.status, res.stderr).toBe(0);
    expect(res.stdout).toBe(text);
  });

  it("[REPO-005] the lint dependencies are exact and the ESLint presets are gone", () => {
    const dev = pkg.devDependencies;
    const lock = committedLock(root);
    for (const name of [
      "oxlint",
      "tsrs",
      "@typescript-eslint/parser",
      "@typescript-eslint/eslint-plugin",
      "eslint",
      "eslint-plugin-svelte",
      "globals",
    ])
      expect(pinProblem(name, dev[name], lock)).toBeUndefined();
    expect(dev).not.toHaveProperty("oxlint-tsgolint");
    expect(dev).not.toHaveProperty("@eslint/js");
    expect(dev).not.toHaveProperty("typescript-eslint");
  });

  it.each([["^1.2.3"], ["~1.2.3"], ["1.2"], ["latest"], [undefined]])(
    "[REPO-005] %j is not an exact version",
    (spec) => {
      expect(pinProblem("a", spec, '\n    "a": ["a@1.2.3", ""],')).toContain(
        "not an exact version",
      );
    },
  );

  it("[REPO-005] an exact version must be the one bun.lock resolves", () => {
    const lock = '\n    "a": ["a@1.2.3", ""],';
    expect(pinProblem("a", "1.2.3", lock)).toBeUndefined();
    expect(pinProblem("a", "1.2.4", lock)).toContain("does not resolve");
  });

  it("[REPO-005] no tracked package.json outside guard-git/ names oxlint-tsgolint or typescript other than as an exact 6.x.y", () => {
    const manifests = trackedFiles().filter(
      (f) =>
        !isSubtree(f) && (f === "package.json" || f.endsWith("/package.json")),
    );
    expect(manifests).toContain("package.json");
    for (const file of manifests) {
      const m = JSON.parse(readFileSync(join(root, file), "utf8")) as Record<
        string,
        unknown
      >;
      expect(manifestViolations(m), file).toEqual([]);
    }
  });

  it("[REPO-005] the manifest rule rejects every other form of typescript 7 and oxlint-tsgolint", () => {
    const bad: Record<string, unknown>[] = [
      { dependencies: { typescript: "7.0.2" } },
      { devDependencies: { typescript: ">=6" } },
      { devDependencies: { typescript: "*" } },
      { devDependencies: { typescript: "^6.0.3" } },
      { peerDependencies: { typescript: "6" } },
      { optionalDependencies: { typescript: "latest" } },
      { devDependencies: { typescript7: "npm:typescript@7.0.2" } },
      { devDependencies: { foo: "npm:typescript@6.0.3" } },
      { overrides: { typescript: "7.0.2" } },
      { overrides: { foo: { typescript: "^7" } } },
      { resolutions: { "foo/typescript": "7.0.2" } },
      { resolutions: { "typescript@^5": "7.0.2" } },
      { catalog: { typescript: "7.0.2" } },
      { catalogs: { next: { typescript: "7.0.2" } } },
      { workspaces: { packages: ["a"], catalog: { typescript: "7.0.2" } } },
      { workspaces: { catalogs: { next: { typescript: "^6" } } } },
      { devDependencies: { "oxlint-tsgolint": "7.0.2009" } },
      { overrides: { "oxlint-tsgolint": "7.0.2009" } },
      { catalog: { "oxlint-tsgolint": "7.0.2009" } },
      { devDependencies: { tsgolint: "npm:oxlint-tsgolint@7.0.2009" } },
      { overrides: { typescript: { ".": "7.0.2" } } },
      { overrides: { typescript: { ".": "6.0.3" } } },
      { devDependencies: { foo: "npm:typescript" } },
      { devDependencies: { foo: "npm:oxlint-tsgolint" } },
      { overrides: { "foo>typescript": "7.0.2" } },
      { overrides: { "oxlint-tsgolint": { ".": "1.0.0" } } },
      { overrides: { foo: { "oxlint-tsgolint": "6.0.3" } } },
    ];
    for (const m of bad)
      expect(manifestViolations(m), JSON.stringify(m)).not.toEqual([]);
    expect(
      manifestViolations({
        devDependencies: { typescript: "6.0.3", tsrs: "7.1.0-rc.5" },
        overrides: { typescript: "6.0.3" },
        workspaces: ["apps/*"],
      }),
    ).toEqual([]);
  });

  it("[REPO-005] [BUILD-051] every engine package pins tsrs at the root's exact version and type-checks with it", () => {
    const rootTsrs = pkg.devDependencies["tsrs"];
    expect(rootTsrs).toMatch(/^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/);
    for (const dir of ["builder", "character", "ruleset", "society"]) {
      const m = JSON.parse(workspaceManifest(`packages/${dir}`)) as {
        scripts: Record<string, string>;
        devDependencies: Record<string, string>;
      };
      expect(m.devDependencies["tsrs"], dir).toBe(rootTsrs);
      const tools =
        dir === "builder" ? " && tsrs --noEmit -p tools/tsconfig.json" : "";
      expect(m.scripts["typecheck"], dir).toBe(
        `tsrs --noEmit -p tsconfig.json${tools}`,
      );
    }
    expect(pkg.scripts["typecheck"]).toBe(
      "bun run --parallel --no-exit-on-error 'bun run --workspaces --if-present typecheck' 'tsrs --noEmit -p tsconfig.json'",
    );
  });

  it("[REPO-005] the config turns on correctness, the TypeScript plugin and the type-aware rules", () => {
    expect(config.categories["correctness"]).toBe("error");
    expect(config.plugins).toContain("typescript");
    for (const name of TYPE_AWARE)
      expect(config.rules[`typescript/${name}`], name).toBe("error");
    expect(config.jsPlugins).toEqual(["./guard-git/oxlint-scanner.mjs"]);
    expect(config.rules["guard-git/scanner-agrees"]).toBe("error");
  });

  it("[REPO-005] the config ignores generated and build output", () => {
    expect(config.ignorePatterns).toEqual([
      "guard-git/",
      "**/gen/",
      "**/dist/",
      "**/build/",
      "**/.svelte-kit/",
      "**/node_modules/",
    ]);
  });

  it("[REPO-005] the app sources get browser globals and the four build constants", () => {
    const web = config.overrides.find((o) =>
      o.files.includes("apps/web/src/**"),
    );
    expect(web?.env).toEqual({ browser: true });
    expect(web?.globals).toEqual(BUILD_GLOBALS);
  });

  it("[REPO-005] the base rules match the other repos' rule set", () => {
    expect(without(config.rules, TELESCOPE_ONLY)).toEqual(base.rules);
    expect(without(tsOverride(config)?.rules ?? {}, TELESCOPE_ONLY)).toEqual(
      tsOverride(base)?.rules,
    );
    expect(tsOverride(config)?.files).toEqual(tsOverride(base)?.files);
  });

  it("[REPO-005] every comment in the config is a whole line", () => {
    for (const line of rawLines) {
      if (wholeLineComment.test(line)) continue;
      expect(line, "a trailing comment").not.toMatch(
        /^[^"]*(?:"[^"]*"[^"]*)*\/\//,
      );
    }
  });

  it("[REPO-005] a rule is turned off only for a guarded file, whose edits need maintainer approval, or the workflow harness's evaluator, with a reason", () => {
    const generated = tsOverride(config);
    expect(generated).toBeDefined();
    expect(offRules(generated!.rules ?? {}).sort()).toEqual(
      [...TS_CHECKED].sort(),
    );
    expect(offRules(config.rules)).toEqual([]);

    const others = config.overrides.filter((o) => o !== generated);
    for (const override of others) {
      const off = offRules(override.rules ?? {});
      if (off.length === 0) continue;
      const isProtected = override.files.every((f) => PROTECTED.includes(f));
      const isHarness =
        override.files.length === 1 && override.files[0] === HARNESS;
      expect(
        isProtected || isHarness,
        `override for ${override.files.join(", ")}`,
      ).toBe(true);
      if (isHarness)
        expect(override.rules).toEqual({ "typescript/no-implied-eval": "off" });
      // A `//` line sits directly above the override's opening brace.
      const filesLine = rawLines.findIndex((line) =>
        line.includes(JSON.stringify(override.files[0])),
      );
      expect(filesLine).toBeGreaterThan(1);
      const open = rawLines
        .slice(0, filesLine)
        .findLastIndex((line) => line.trim() === "{");
      expect(
        rawLines[open - 1],
        `a reason above ${override.files.join(", ")}`,
      ).toMatch(wholeLineComment);
    }
    expect(
      others.some((o) => o.files.length === 1 && o.files[0] === HARNESS),
    ).toBe(true);
  });

  it("[REPO-005] the installed Oxlint reports code that guard-git's source scanner misreads, in JS and TS files and not in Svelte", () => {
    const dir = oxlintDir();
    // The scanner takes `< b, c >` for type arguments, so the inner arrow function's body ends too late.
    const js = "export const f = (b, c, d) => [(a) => a < b, c > [d]];\n";
    const ts =
      "export const f = (b: number, c: number, d: number) => [(a: number) => a < b, c > [d]];\n";
    writeFileSync(join(dir, "misread.mjs"), js);
    writeFileSync(join(dir, "misread.ts"), ts);
    writeFileSync(
      join(dir, "Misread.svelte"),
      `<script lang="ts">\n${ts}</script>\n`,
    );
    const res = oxlint(dir, [
      "--type-aware",
      "--disable-nested-config",
      "--format=json",
      "misread.mjs",
      "misread.ts",
      "Misread.svelte",
    ]);
    expect(res.status, res.stdout + res.stderr).toBe(1);
    const { diagnostics } = JSON.parse(res.stdout) as {
      diagnostics: { code?: string; filename: string }[];
    };
    expect(
      diagnostics
        .filter((d) => d.code === "guard-git(scanner-agrees)")
        .map((d) => d.filename)
        .sort(),
    ).toEqual(["misread.mjs", "misread.ts"]);
  });

  it("[REPO-005] a rule has options only when a test pins what they do", () => {
    const all = [config, base].flatMap((c) => [
      c.rules,
      ...c.overrides.map((o) => o.rules ?? {}),
    ]);
    const withOptions = [...new Set(all.flatMap(optionRules))].sort();
    expect(withOptions).toEqual(WITH_OPTIONS);
    expect(
      offRules({
        a: 0,
        b: ["off"],
        c: ["error", {}],
        d: "error",
        e: ["warn"],
        f: "allow",
        g: 1,
        h: "warn",
        i: ["allow", {}],
        j: "deny",
        k: 2,
      }),
    ).toEqual(["a", "b", "e", "f", "g", "h", "i"]);
  });

  it("[REPO-005] no-unused-vars flags names that start with an underscore", () => {
    const dir = oxlintDir();
    writeFileSync(
      join(dir, "unused.ts"),
      [
        "const _x = 1;",
        "export function f(a: number, _b: number) {",
        "  return a;",
        "}",
        "try {",
        "  f(1, 2);",
        "} catch (_e) {",
        "  f(1, 3);",
        "}",
        "const { _y, ...rest } = { _y: 1, z: 2 };",
        "const [_first, second] = [1, 2];",
        "export { rest, second };",
        "",
      ].join("\n"),
    );
    const res = oxlint(dir, ["unused.ts"]);
    expect(res.status, res.stdout + res.stderr).toBe(1);
    for (const name of ["_x", "_b", "_e", "_y", "_first"]) {
      expect(res.stdout, name).toContain(`'${name}' is declared here`);
    }
  });

  it("[REPO-005] no-unused-vars flags a value that is only used as a type", () => {
    const dir = oxlintDir();
    writeFileSync(
      join(dir, "type-only.ts"),
      "const x = 1;\nexport type T = typeof x;\n",
    );
    const res = oxlint(dir, ["type-only.ts"]);
    expect(res.status, res.stdout + res.stderr).toBe(1);
    expect(res.stdout).toContain("'x' is declared here");
  });

  const nbsp = "\u00a0";
  it.each([
    ["a template", "template.ts", "export const t = \x60a" + nbsp + "b\x60;\n"],
    ["a regex", "regex.ts", "export const r = /a" + nbsp + "b/;\n"],
    ["JSX text", "jsx.tsx", "export const j = <p>a" + nbsp + "b</p>;\n"],
  ])(
    "[REPO-005] no-irregular-whitespace flags a no-break space in %s",
    (_where, file, source) => {
      const dir = oxlintDir();
      writeFileSync(join(dir, file), source);
      const res = oxlint(dir, [file]);
      expect(res.status, res.stdout + res.stderr).toBe(1);
      expect(res.stdout).toContain("no-irregular-whitespace");
    },
  );

  it("[REPO-005] Oxlint doesn't run the TypeScript-only comment, alias and reference rules on JavaScript", () => {
    const dir = oxlintDir();
    const source =
      '/// <reference path="./other.ts" />\n' +
      "export function f() {\n  // @ts-ignore\n  const self = this;\n  return self;\n}\n";
    writeFileSync(join(dir, "plain.mjs"), source);
    writeFileSync(join(dir, "typed.ts"), source);
    const js = oxlint(dir, ["plain.mjs"]);
    expect(js.status, js.stdout + js.stderr).toBe(0);
    const ts = oxlint(dir, ["typed.ts"]);
    expect(ts.status, ts.stdout + ts.stderr).toBe(1);
    expect(ts.stdout).toContain("ban-ts-comment");
    expect(ts.stdout).toContain("no-this-alias");
    expect(ts.stdout).toContain("triple-slash-reference");
  });

  it("[REPO-005] ban-ts-comment's description minimum counts UTF-8 bytes in Oxlint", () => {
    const dir = oxlintDir();
    const cases: [string, boolean][] = [
      ["€", true],
      ["\u{1F44D}", true],
      ["éé", true],
      ["é", false],
      ["ab", false],
    ];
    cases.forEach(([description, passes], i) => {
      const file = `c${i}.ts`;
      writeFileSync(
        join(dir, file),
        `// @ts-expect-error ${description}\nexport const x: number = "a";\n`,
      );
      const res = oxlint(dir, [file]);
      const flagged = res.stdout.includes("ban-ts-comment");
      expect(flagged, JSON.stringify(description) + res.stdout).toBe(!passes);
    });
  });

  it("[REPO-005] the enforced rules are the recommended core and TypeScript rules minus a named list Oxlint lacks, plus the type-aware rules and guard-git's scanner rule", () => {
    const OXLINT_LACKS: Record<string, string> = {
      "no-dupe-args": "Oxlint has no such rule",
      "no-octal": "Oxlint has no such rule",
      "no-undef": "ESLint runs it on JavaScript and Svelte",
      "no-useless-assignment": "ESLint runs it everywhere",
      "typescript/no-array-constructor":
        "Oxlint runs the core rule of that name",
      "typescript/no-unused-expressions":
        "Oxlint runs the core rule of that name",
      "typescript/no-unused-vars": "Oxlint runs the core rule of that name",
    };
    const core = [...builtinRules]
      .filter(([, rule]) => rule.meta?.docs?.recommended)
      .map(([name]) => name);
    const ts = Object.keys(
      Object.assign(
        {},
        ...(tsPlugin.configs["flat/recommended"] as FlatConfig[])
          .filter((c) => !c.files)
          .map((c) => c.rules),
      ),
    ).map((name) => name.replace("@typescript-eslint/", "typescript/"));
    const typeAware = TYPE_AWARE.map((name) => `typescript/${name}`);
    const expected = [
      ...[...core, ...ts, ...typeAware].filter(
        (name) => !(name in OXLINT_LACKS),
      ),
      "guard-git/scanner-agrees",
    ];
    const enforced = Object.keys(config.rules).filter(
      (n) => !offRules(config.rules).includes(n),
    );
    expect(enforced.sort()).toEqual([...new Set(expected)].sort());
    expect(tsOverride(config)?.files).toEqual([
      "**/*.ts",
      "**/*.tsx",
      "**/*.mts",
      "**/*.cts",
    ]);
    const eslintRecommended = tsPlugin.configs[
      "flat/eslint-recommended"
    ] as FlatConfig;
    const enabledForTs = Object.entries(eslintRecommended.rules ?? {})
      .filter(([, setting]) =>
        ENFORCING.includes(levelOf(setting) as string | number),
      )
      .map(([name]) => name)
      .sort();
    expect(enabledForTs).toContain("prefer-const");
    expect(eslintRecommended.files).toEqual(tsOverride(config)?.files);
    for (const c of [config, base]) {
      const rules = tsOverride(c)?.rules ?? {};
      expect(
        Object.keys(rules)
          .filter((n) => !offRules(rules).includes(n))
          .sort(),
      ).toEqual(enabledForTs);
    }
    expect(config.env).toEqual({ builtin: true, node: true });
  });

  it("[REPO-005] type-aware Oxlint reports a floating promise", () => {
    const dir = oxlintDir();
    writeFileSync(
      join(dir, "floating.ts"),
      "async function f(): Promise<void> {}\nf();\n",
    );
    const res = oxlint(dir, ["--type-aware", "floating.ts"]);
    expect(res.status, res.stdout + res.stderr).toBe(1);
    expect(res.stdout).toContain("no-floating-promises");
  });

  const ENGINE_DIR = join("packages", "fixture", "src");
  const lintEngineFile = (source: string, engineDir = ENGINE_DIR) => {
    const dir = oxlintDir();
    mkdirSync(join(dir, engineDir), { recursive: true });
    writeFileSync(join(dir, engineDir, "x.ts"), source);
    return oxlint(dir, [join(engineDir, "x.ts")]);
  };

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
    "../../../apps/web/src/x.ts",
    "node",
    "node/fs",
    "@types/node",
    "@types/node/fs",
    "../../../node_modules/@types/node/index.d.ts",
  ])("[ARCH-001] Oxlint fails an engine file that imports %s", (module) => {
    const res = lintEngineFile(
      `import { x } from "${module}";\nexport const y = x;\n`,
    );
    expect(res.status, res.stdout + res.stderr).toBe(1);
    expect(res.stdout).toContain("no-restricted-imports");
  });

  it.each([
    ['export { x } from "svelte";\n', "no-restricted-imports"],
    [
      'export const x: unknown = await import("svelte");\n',
      "no-restricted-imports",
    ],
    ['import "node";\n', "no-restricted-imports"],
    ['export const x: unknown = require("./x.ts");\n', "no-require-imports"],
  ])("[ARCH-001] Oxlint fails an engine file with %j", (source, rule) => {
    const res = lintEngineFile(source);
    expect(res.status, res.stdout + res.stderr).toBe(1);
    expect(res.stdout).toContain(rule);
  });

  it("[ARCH-001] Oxlint checks engine files outside src/", () => {
    const res = lintEngineFile(
      'import { x } from "svelte";\nexport const y = x;\n',
      join("packages", "fixture", "test", "fixtures"),
    );
    expect(res.status, res.stdout + res.stderr).toBe(1);
    expect(res.stdout).toContain("no-restricted-imports");
  });

  const BUILDER_SRC = join("packages", "builder", "src");
  const lintSwitch = (body: string, dir = BUILDER_SRC, type = "K") => {
    const root = oxlintDir();
    mkdirSync(join(root, dir), { recursive: true });
    writeFileSync(
      join(root, dir, "x.ts"),
      `export type K = "a" | "b" | "c";\nexport function f(k: ${type}): number {\n  switch (k) {\n${body}\n  }\n  return 0;\n}\n`,
    );
    return oxlint(root, ["--type-aware", join(dir, "x.ts")]);
  };

  it.each([
    ["a missing case", '    case "a":\n    case "b":\n      return 1;'],
    [
      "a missing case behind a default",
      '    case "a":\n    case "b":\n      return 1;\n    default:\n      return 2;',
    ],
  ])(
    "[REPO-018] Oxlint fails a switch over a union in the builder's sources with %s",
    (_, body) => {
      const res = lintSwitch(body);
      expect(res.status, res.stdout + res.stderr).toBe(1);
      expect(res.stdout).toContain("switch-exhaustiveness-check");
    },
  );

  it.each([
    [
      "every case of a union",
      '    case "a":\n    case "b":\n    case "c":\n      return 1;',
      BUILDER_SRC,
      "K",
    ],
    [
      "a string without a default",
      '    case "a":\n      return 1;',
      BUILDER_SRC,
      "string",
    ],
    [
      "a missing case outside the builder's sources",
      '    case "a":\n      return 1;',
      ENGINE_DIR,
      "K",
    ],
  ])("[REPO-018] Oxlint accepts a switch with %s", (_, body, dir, type) => {
    const res = lintSwitch(body, dir, type);
    expect(res.status, res.stdout + res.stderr).toBe(0);
  });

  it("[ARCH-001] Oxlint accepts an engine file that imports another engine", () => {
    const res = lintEngineFile(
      'import { x } from "@telescope/ruleset";\nexport const y = x;\n',
    );
    expect(res.status, res.stdout + res.stderr).toBe(0);
  });
});

describe("ESLint", () => {
  it("[REPO-005] the app sources get browser globals and the four build constants", async () => {
    const calculated = (await new ESLint({ cwd: root }).calculateConfigForFile(
      join(root, "apps/web/src/routes/legal/+page.svelte"),
    )) as { languageOptions?: { globals?: Record<string, unknown> } };
    const globals = calculated.languageOptions?.globals ?? {};
    for (const [name, value] of Object.entries(BUILD_GLOBALS))
      expect(globals[name], name).toBe(value);
    expect(
      Object.keys(globals).filter((name) => /^__[A-Z0-9_]+__$/.test(name)),
    ).toEqual(Object.keys(BUILD_GLOBALS));
    expect(Object.hasOwn(globals, "window")).toBe(true);
  });

  const rulesOn = async (file: string): Promise<string[]> => {
    const calculated = (await new ESLint({ cwd: root }).calculateConfigForFile(
      join(root, file),
    )) as { rules?: Record<string, unknown[] | number | string> };
    return Object.entries(calculated.rules ?? {})
      .filter(([, setting]) => {
        const level = Array.isArray(setting) ? setting[0] : setting;
        return level !== 0 && level !== "off";
      })
      .map(([name]) => name)
      .sort();
  };

  it("[REPO-005] ESLint reports recommended-rule violations in Svelte markup", async () => {
    const source = [
      '<script lang="ts">',
      "  let { a }: { a: number } = $props();",
      "</script>",
      '<p>{typeof a === "strnig"}</p>',
      "{#if a === NaN}<i>x</i>{/if}",
      "<button onclick={() => { debugger; }}>{a ?? 1 ?? 2}</button>",
      "<p>{(a as any)}</p>",
      "",
    ].join("\n");
    const [result] = await new ESLint({ cwd: root }).lintText(source, {
      filePath: join(root, "apps/web/src/lib/Fixture.svelte"),
    });
    const hits = new Set(result?.messages.map((m) => m.ruleId));
    for (const id of [
      "valid-typeof",
      "use-isnan",
      "no-debugger",
      "no-constant-binary-expression",
      "@typescript-eslint/no-explicit-any",
    ]) {
      expect(hits, JSON.stringify(result?.messages)).toContain(id);
    }
  });

  it("[REPO-005] ESLint runs the Svelte rules, the recommended rules, no-undef and no-useless-assignment on Svelte", async () => {
    const svelte = await rulesOn("apps/web/src/routes/+page.svelte");
    expect(
      svelte.filter((r) => r.startsWith("svelte/")).length,
    ).toBeGreaterThan(0);
    const recommended = [...builtinRules]
      .filter(([, rule]) => rule.meta?.docs?.recommended)
      .map(([name]) => name);
    const tsRecommended = Object.keys(
      Object.assign(
        {},
        ...(tsPlugin.configs["flat/recommended"] as FlatConfig[])
          .filter((c) => !c.files)
          .map((c) => c.rules),
      ),
    ).filter((name) => name.startsWith("@typescript-eslint/"));
    expect(recommended.length).toBeGreaterThan(50);
    expect(tsRecommended).toContain("@typescript-eslint/no-explicit-any");
    const expected = new Set([
      ...recommended.filter(
        (name) => name !== "no-unused-vars" && name !== "no-unused-expressions",
      ),
      ...tsRecommended,
      "no-undef",
      "no-useless-assignment",
    ]);
    expect(svelte.filter((r) => !r.startsWith("svelte/"))).toEqual(
      [...expected].sort(),
    );

    const svelteRules = Object.keys(
      Object.assign(
        {},
        ...(sveltePlugin.configs.recommended as FlatConfig[]).map(
          (c) => c.rules,
        ),
      ),
    )
      .filter((name) => name.startsWith("svelte/"))
      .sort();
    expect(svelteRules.length).toBeGreaterThan(30);
    const ts = await rulesOn("packages/ruleset/src/index.ts");
    expect(ts.filter((r) => r.startsWith("svelte/"))).toEqual(svelteRules);
    expect(ts.filter((r) => !r.startsWith("svelte/"))).toEqual([
      "no-useless-assignment",
    ]);
    const js = await rulesOn("scripts/release.mjs");
    expect(js.filter((r) => r.startsWith("svelte/"))).toEqual(svelteRules);
    expect(js.filter((r) => !r.startsWith("svelte/"))).toEqual([
      "no-undef",
      "no-useless-assignment",
    ]);
  });

  it("[REPO-005] ESLint checks unused imports and type parameters in a declaration file, which Oxlint skips", async () => {
    const source = [
      'import type { Stats } from "node:fs";',
      "export type Id<T> = number;",
      "",
    ].join("\n");
    for (const name of ["x.d.ts", "x.d.mts", "x.d.cts"]) {
      const [result] = await new ESLint({ cwd: root }).lintText(source, {
        filePath: join(root, "scripts", name),
      });
      const hits = result?.messages.map((m) => m.message) ?? [];
      expect(
        hits.filter((m) => m.includes("Stats")),
        name,
      ).toHaveLength(1);
      expect(
        hits.filter((m) => m.includes("'T'")),
        name,
      ).toHaveLength(1);
    }
    expect(await rulesOn("scripts/cli.d.mts")).toContain(
      "no-useless-assignment",
    );
  });

  it("[REPO-005] every tracked lintable file gets the rules its kind needs", async () => {
    const files = trackedFiles().filter(
      (f) => /\.(ts|mts|cts|tsx|js|mjs|cjs|svelte)$/.test(f) && !isSubtree(f),
    );
    expect(files.length).toBeGreaterThan(50);
    const eslint = new ESLint({ cwd: root });
    for (const file of files) {
      const rules = await rulesOn(file);
      expect(rules, file).toContain("no-useless-assignment");
      if (/\.(js|mjs|cjs|svelte)$/.test(file))
        expect(rules, file).toContain("no-undef");
      if (file.endsWith(".svelte"))
        expect(rules, file).toContain("@typescript-eslint/no-explicit-any");
      if (/\.d\.(ts|mts|cts)$/.test(file))
        expect(rules, file).toContain("@typescript-eslint/no-unused-vars");
      if (/\.(ts|mts|cts|tsx)$/.test(file)) {
        const calculated = (await eslint.calculateConfigForFile(
          join(root, file),
        )) as {
          languageOptions?: { parser?: { meta?: { name?: string } } };
        };
        expect(calculated.languageOptions?.parser?.meta?.name, file).toBe(
          "typescript-eslint/parser",
        );
      }
    }
  });

  it("[REPO-005] ESLint reports a goto without resolve() in a TypeScript file", async () => {
    const source = [
      'import { goto } from "$app/navigation";',
      'export const go = () => goto("/x");',
      "",
    ].join("\n");
    const [result] = await new ESLint({ cwd: root }).lintText(source, {
      filePath: join(root, "apps/web/src/lib/navigate.ts"),
    });
    const hits = result?.messages.map((m) => m.ruleId);
    expect(hits, JSON.stringify(result?.messages)).toContain(
      "svelte/no-navigation-without-resolve",
    );
  });
});

describe("lint script", () => {
  it("[REPO-005] lint fails when svelte-kit sync fails", () => {
    const dir = tempDir("lint-stub-");
    const stub = (name: string, body: string) => {
      writeFileSync(join(dir, name), `#!/bin/sh\n${body}\n`);
      chmodSync(join(dir, name), 0o755);
    };
    stub(
      "bun",
      'if [ "$*" = "--filter @telescope/web prepare" ]; then exit 3; fi\nexit 0',
    );
    stub("oxlint", `echo ran > "${join(dir, "oxlint-ran")}"`);
    stub("eslint", "exit 0");
    const res = spawnSync("sh", ["-c", pkg.scripts["lint"]!], {
      cwd: dir,
      encoding: "utf8",
      env: testEnv({ PATH: `${dir}:/usr/bin:/bin` }),
    });
    expect(res.status, res.stdout + res.stderr).toBe(3);
    expect(existsSync(join(dir, "oxlint-ran"))).toBe(false);
  });
});
