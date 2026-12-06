// SPDX-License-Identifier: Apache-2.0
// Tests for docs/specs/release.md: child processes in tests get an environment built from scratch (RELEASE-010).
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ALLOWED_ENV, envReadViolations, envReads, scan, scanFiles, violations } from "./helpers/env-scan.ts";
import { isTest, root, scannedFiles } from "./helpers/repo.ts";

/** Script functions that take an `env`, as `scripts/*.d.mts` would declare them, with its position. */
const SCRIPT_FUNCTIONS = new Map([
  ["latestTag", 1],
  ["releaseTags", 1],
]);

describe("child process environments in scripts, hooks, configs and tests [RELEASE-010]", () => {
  it("[RELEASE-010] every child process gets an env built from scratch", () => {
    expect(scanFiles(scannedFiles())).toEqual([]);
  }, 30_000);

  it("[RELEASE-010] the scan flags the whole environment, however it is spelled", () => {
    for (const source of [
      "const env = { ...process.env };",
      'const env = {...process.env, A: "1"};',
      "const env = { ... process.env };",
      "const env = {\n...process\n.env };",
      'spawnSync("a", [], { env: process.env });',
      'spawnSync("a", [], { env: process?.env });',
      "const run = (env = process.env) => 1;",
      "Object.assign({}, process.env);",
      'const e = process["env"];',
      "const e = process['env'];",
      "const { env } = process;",
      "const { env: e, cwd } = globalThis.process;",
      'import { env } from "node:process";',
      'import process from "process";',
      "f(process.env);",
      "const e = process.env.valueOf();",
      'const e = process.env["toString"]();',
      "const p = process;",
      "f(process);",
      "const p = globalThis.process;",
    ]) {
      expect(violations(source), source).not.toEqual([]);
    }
  });

  it("[RELEASE-010] the scan allows reading a variable by name", () => {
    for (const source of [
      "const path = process.env.PATH;",
      'const path = process.env["PATH"];',
      'const path = process.env?.PATH ?? "";',
      'const path = process["env"]["PATH"];',
      "const args = process.argv.slice(2);",
      "// const env = { ...process.env };",
      '/* spawnSync("a") */',
    ]) {
      expect(violations(source), source).toEqual([]);
    }
  });

  it("[RELEASE-010] the scan flags a child process without an env option", () => {
    for (const source of [
      'spawnSync("a", ["b"]);',
      'spawnSync("a", ["b"], { cwd: dir, encoding: "utf8" });',
      'execFileSync("git", args, opts);',
      'spawnSync("a", ["b"], { ...opts });',
      'spawnSync("a", ["--env", "x"], { cwd });',
      'spawnSync("a", ["b"], { cwd: "env" });',
      'exec("a", [], { cwd });',
      'cp.spawn("a", [], { cwd });',
      'child_process.execSync("a", { cwd });',
      'spawn ("a", [], { stdio: "pipe" });',
      'execFile\n("a", [], { cwd }, done);',
      'spawnSync(`a${b(")")}`, [")"], { cwd });',
      'import { spawnSync as run } from "node:child_process";',
      'fork("a", [], { cwd });',
      'execSync("a", { cwd });',
      'spawnSync("a", [], { env: undefined });',
      'spawnSync("a", [], { cwd, env: undefined });',
      'spawnSync("a", [], { cwd, env });',
      'const env = process.cwd();\nspawnSync("a", [], { cwd, env });',
      'spawnSync("a", [], { args: [env, x] });',
      'spawnSync("a", [], [env, x]);',
      'spawnSync("a", [], { cwd: "env, x" });',
      'spawnSync("a", [], { cwd: { env: e } });',
      'import * as cp from "node:child_process";\ncp.spawnSync("a");',
      'import * as proc from "node:child_process";\nproc.execFileSync("a");',
      'import cp from "node:child_process";\ncp.fork("a");',
    ]) {
      expect(violations(source), source).not.toEqual([]);
    }
  });

  it("[RELEASE-010] the scan flags a child process export used other than as a direct call", () => {
    for (const source of [
      "const s = spawnSync;\ns('a', [], { env: testEnv() });",
      'const run = promisify(execFile);',
      'const s = cp["spawnSync"];',
      'const s = cp["spawn" + "Sync"];',
      "run(spawnSync);",
      "const s = cp.spawnSync;",
      "const s = cp;",
      'const { spawnSync } = await import("node:child_process");',
      'const cp = await import("node:child_process");',
      'const cp = require("child_process");',
      'const x = await import("node:child_process");\nx.spawnSync("a", [], { env: testEnv() });',
      'const x = require("node:child_process");\nx.spawnSync("a", [], { env: testEnv() });',
    ]) {
      expect(violations(source), source).not.toEqual([]);
    }
  });

  it("[RELEASE-010] the scan flags a call of a script function that takes an env without one", () => {
    for (const source of [
      "latestTag(dir);",
      "latestTag();",
      "releaseTags(dir);",
      "releaseTags(dir, undefined, { merged: true });",
      "const t = releaseTags(r.dir) ?? [];",
    ]) {
      expect(violations(source, SCRIPT_FUNCTIONS), source).not.toEqual([]);
    }
  });

  it("[RELEASE-010] the scan allows a child process with an env option", () => {
    for (const source of [
      'spawnSync("a", ["b"], { env: { PATH: "/bin" } });',
      'spawnSync("a", ["b"], { cwd, env: testEnv(), encoding: "utf8" });',
      'const env = testEnv();\nspawnSync("a", ["b"], { cwd, env, encoding: "utf8" });',
      'const env = { PATH: "/bin" };\nspawnSync("a", ["b"], { cwd, env });',
      'const ENV = testEnv();\nspawnSync("a", ["b"], {\n  cwd,\n  env: ENV,\n});',
      'const ENV = testEnv();\nexecFileSync("git", [...GIT, ...args], { cwd: dir, env: ENV }).trim();',
      'exec(a, [], { cwd, env: { PATH: "/bin" } });',
      'const ENV = testEnv();\nexecFile(file, args, { cwd, env: ENV }, (e) => 1);',
      'fork("a", [], { env: testEnv() });',
      "const m = /x/.exec(text);",
      "const m = RE.exec(text);",
      "function exec(file: string, args: string[], opts: { cwd: string }) { return 1; }",
      'import * as cp from "node:child_process";\ncp.spawnSync("a", [], { env: testEnv() });',
      'import { spawnSync } from "node:child_process";\nspawnSync("a", [], { env: testEnv() });',
      "latestTag(dir, testEnv());",
      "releaseTags(dir, env, { merged: true });",
    ]) {
      expect(violations(source, SCRIPT_FUNCTIONS), source).toEqual([]);
    }
  });

  it("[RELEASE-010] the scan flags an env value that is not built from scratch", () => {
    for (const source of [
      'function run(extra?: Env) { spawnSync("a", [], { env: extra }) }',
      'spawnSync("a", [], { env: someEnv });',
      'spawnSync("a", [], { env: build() });',
      'spawnSync("a", [], { env: { ...base } as Env, cwd });\nspawnSync("b", [], { env: cfg });',
      'const e = f();\nspawnSync("a", [], { env: e });',
      'let e = testEnv();\nspawnSync("a", [], { env: e });',
      'const e = testEnv();\nconst run = (e) => spawnSync("a", [], { env: e });',
      'function run(o: { cwd: string; env?: Env }) { spawnSync("a", [], { env: o.env }) }',
      'function run(o: Opts) { spawnSync("a", [], { env: o.env }) }',
      'interface Opts { env?: Env }\nfunction run(o: Opts) { spawnSync("a", [], { env: o.env }) }',
      'spawnSync("a", [], { env: o.env });',
    ]) {
      expect(violations(source), source).not.toEqual([]);
    }
  });

  it("[RELEASE-010] the scan allows an env value that is built from scratch, or a required env of a parameter", () => {
    for (const source of [
      'spawnSync("a", [], { env: testEnv() });',
      'spawnSync("a", [], { env: { PATH: "/bin" } });',
      'const e = testEnv();\nspawnSync("a", [], { env: e });',
      'const E: Env = testEnv() as Env;\nspawnSync("a", [], { env: E });',
      'function run(o: { cwd: string; env: Env }) { spawnSync("a", [], { env: o.env }) }',
      'interface Opts { cwd: string; env: Env }\nfunction run(o: Opts) { spawnSync("a", [], { env: o.env }) }',
      'type Opts = { cwd: string; env: Env };\nconst run = (o: Opts) => spawnSync("a", [], { env: o.env });',
    ]) {
      expect(violations(source), source).toEqual([]);
    }
  });

  it("[RELEASE-010] the scan allows `typeof process`", () => {
    expect(violations('if (typeof process !== "undefined") run();')).toEqual([]);
    expect(violations("const p = process;")).not.toEqual([]);
  });

  it("[RELEASE-010] the scan reads the scripts, hooks, app configs, e2e tests and package tests, and nothing else", () => {
    const files = scannedFiles();
    for (const file of [
      "scripts/cli.mjs",
      "scripts/spec-check.mjs",
      ".claude/hooks/stop-spec-check.mjs",
      "tests/env.test.ts",
      "tests/helpers/env-scan.ts",
      "apps/web/playwright.config.ts",
      "apps/web/vite.config.ts",
      "apps/web/csp.ts",
      "apps/web/e2e/helpers.ts",
      "packages/ruleset/src/catalog.test.ts",
    ]) {
      expect(files, file).toContain(file);
    }
    for (const file of files) expect(file, file).toMatch(/^(?:scripts\/|tests\/|\.claude\/hooks\/|apps\/web\/e2e\/|apps\/web\/[^/]+\.ts$|packages\/[^/]+\/src\/.+\.test\.ts$)/);
    expect(files.filter((f) => f.startsWith("apps/web/src/"))).toEqual([]);
    expect(files.filter((f) => f.endsWith(".d.mts")), "declarations define nothing").toEqual([]);
  });

  it("[RELEASE-010] the scan flags a shorthand env that is destructured", () => {
    for (const source of [
      'const env = testEnv();\nfunction run({ cwd, env }) { spawnSync("a", [], { cwd, env }) }',
      'const env = testEnv();\nconst { env } = o;\nspawnSync("a", [], { env });',
      'const env = testEnv();\nconst { cwd, env: e2, env } = o;\nspawnSync("a", [], { env });',
    ]) {
      expect(violations(source), source).not.toEqual([]);
    }
    expect(violations('const env = testEnv();\nconst { cwd } = o;\nfunction run({ cwd }) { return 1; }\nspawnSync("a", [], { cwd, env });'), "unrelated destructuring").toEqual([]);
  });

  it("[RELEASE-010] the scan allows a type query, an object key and a ternary that name a call", () => {
    for (const source of [
      "let r: ReturnType<typeof spawnSync>;",
      "const o = { exec: 1 };",
      "const o = { a: 1, exec: 2, fork: 3 };",
    ]) {
      expect(violations(source), source).toEqual([]);
    }
    for (const source of ["const f = ok ? exec : x;", "const f = ok ? 1 : exec;", "const o = { f: spawnSync };", "const f = typeof x === 'y' ? spawnSync : 1;"]) {
      expect(violations(source), source).not.toEqual([]);
    }
  });

  it("[RELEASE-010] the scan flags a shorthand env that is a parameter or not built from scratch", () => {
    for (const source of [
      'function run(env?) { spawnSync("a", [], { env }) }',
      'const env = testEnv();\nfunction run(env) { spawnSync("a", [], { env }) }',
      'const run = (cwd, env: Env = {}) => spawnSync("a", [], { env });',
      'const run = async (env) => spawnSync("a", [], { cwd, env });',
      'const env = testEnv();\nconst env2 = process.cwd();\nspawnSync("a", [], { env });\nconst env = f();\nspawnSync("b", [], { env });',
    ]) {
      expect(violations(source), source).not.toEqual([]);
    }
  });

  it("[RELEASE-010] a regex after a control-flow parenthesis or default is a regex, a division after a call is not", () => {
    for (const source of [
      'if (ok) /"/.test(s); spawnSync("git", []);',
      'while (ok) /"/.test(s); spawnSync("git", []);',
      'for (const a of b) /"/.test(s); spawnSync("git", []);',
      'if (a) { if (b) /"/.test(s); } spawnSync("git", []);',
      'if (f(x)) /"/.test(s); spawnSync("git", []);',
      'export default /`/;\nspawnSync("git", []);\nconst t = `x`;',
      "if (ok) /`/.test(s);\nspawnSync(...);\nconst t = `x`;",
    ]) {
      expect(violations(source), source).not.toEqual([]);
    }
    for (const source of [
      'const x = (a) / 2; const y = "a"; spawnSync("a", [], { env: testEnv() });',
      'const x = f(x) / 2 / 3; spawnSync("a", [], { env: testEnv() });',
      'const x = (a) / 2; /* " */ spawnSync("a", [], { env: testEnv() });',
    ]) {
      expect(violations(source), source).toEqual([]);
    }
  });

  it("[RELEASE-010] a comment or a literal never hides code or counts as code", () => {
    // A line comment that names a block comment opener must not open a block.
    expect(violations('// a/*.ts\nspawnSync("a");'), "line comment, then a call").not.toEqual([]);
    expect(violations('// workflows/*.yml\nspawnSync("a");\n/* c */'), "opener in a comment").not.toEqual([]);
    expect(violations('spawnSync("a", [], { env: testEnv() }); // spawnSync(x)')).toEqual([]);
    expect(violations('const s = "spawnSync(x)";')).toEqual([]);
    expect(violations("const s = `spawnSync(x) ${1}`;")).toEqual([]);
    expect(violations('const m = /"/.test(x);\nspawnSync("a", [], { env: testEnv() });')).toEqual([]);
    expect(violations('const m = /"/.test(x);\nspawnSync("a");'), "a quote in a regex").not.toEqual([]);
    expect(violations("const s = `a${spawnSync(x)}`;"), "code in a template").not.toEqual([]);
    expect(violations('const s = "// not a comment"; spawnSync("a");')).not.toEqual([]);
  });

  it("[RELEASE-010] the scan flags a computed member of process, a method call on any receiver, and an env of the first object only", () => {
    for (const source of [
      "const e = process[key];",
      'foo.spawnSync("a", []);',
      'this.spawn("a", [], { cwd });',
      'spawnSync("a", { env: testEnv() }, { cwd });',
    ]) {
      expect(violations(source), source).not.toEqual([]);
    }
    expect(violations('const found = RE.exec(text);\nconst id = cluster.fork();')).toEqual([]);
  });

  it("[RELEASE-010] the scan rejects env undefined and void 0 as inheriting the environment", () => {
    for (const value of ["undefined", "void 0"]) {
      const found = violations(`spawnSync("a", [], { env: ${value} });`);
      expect(found, value).toEqual(["spawnSync(…) with `env: undefined`, which inherits the environment"]);
    }
  });

  it("[RELEASE-010] an identifier counts by its nearest preceding binding, and an arrow parameter is a parameter", () => {
    expect(violations('function a() {\n  const e = testEnv();\n  spawnSync("a", [], { env: e });\n}\nfunction b() {\n  let e = other();\n}')).toEqual([]);
    expect(violations('const env = testEnv();\nconst run = env => spawnSync("a", [], { env });')).not.toEqual([]);
    expect(violations('const e = testEnv();\nconst run = e => spawnSync("a", [], { env: e });')).not.toEqual([]);
  });

  it("[RELEASE-010] <parameter>.env counts only when every declared type requires env", () => {
    for (const source of [
      'function f(o: { env?: Record<string, string> }) { spawnSync("a", [], { env: o.env }); }',
      'interface O { env?: Record<string, string> }\nfunction f(o: O) { spawnSync("a", [], { env: o.env }); }',
      'function f(o: { env: Record<string, string> }) {}\nfunction g(o: { cwd: string }) { spawnSync("a", [], { env: o.env }); }',
      'function f(o: Missing) { spawnSync("a", [], { env: o.env }); }',
    ]) {
      expect(violations(source), source).not.toEqual([]);
    }
    expect(violations('function f(o: { env: Record<string, string> }) { spawnSync("a", [], { env: o.env }); }')).toEqual([]);
  });

  it("[RELEASE-010] a spread argument may carry the env of a script function", () => {
    const name = "releaseTags";
    expect(violations(`${name}(...args);`, SCRIPT_FUNCTIONS)).toEqual([]);
    expect(violations(`${name}();`, SCRIPT_FUNCTIONS)).not.toEqual([]);
  });

  it("[RELEASE-010] the scan reports the violations of every file under the directories it is given", () => {
    const dir = mkdtempSync(join(tmpdir(), "env-scan-"));
    mkdirSync(join(dir, "t"));
    writeFileSync(join(dir, "t", "a.ts"), 'spawnSync("a", []);\n');
    writeFileSync(join(dir, "t", "b.ts"), 'spawnSync("a", [], { env: testEnv() });\n');
    try {
      expect(scan(["t"], [".ts"], dir)).toEqual([`${join("t", "a.ts")}: spawnSync(…) without an env option`]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("environment reads outside tests [RELEASE-010]", () => {
  it("[RELEASE-010] scripts, hooks and app configs read only their allow-listed variables, and a flag only as an exact string", () => {
    const found = scannedFiles()
      .filter((f) => !isTest(f))
      .flatMap((f) => envReadViolations(readFileSync(join(root, f), "utf8"), f).map((v) => `${f}: ${v}`));
    expect(found).toEqual([]);
  });

  it("[RELEASE-010] the allowlists are exact", () => {
    expect(ALLOWED_ENV.map(([area, names]) => [area.source, [...names]])).toEqual([
      ["^apps\\/web\\/[^/]+\\.ts$", ["BASE_PATH", "CI", "HOME", "PATH"]],
      ["^\\.claude\\/hooks\\/", ["CLAUDE_PROJECT_DIR", "HOME", "PATH"]],
      ["^scripts\\/repo-guard\\.mjs$", ["GIT_DIR", "GIT_INDEX_FILE", "GIT_WORK_TREE", "HOME", "PATH"]],
      ["^scripts\\/", ["HOME", "PATH"]],
    ]);
  });

  it("[RELEASE-010] reads a variable by member or by string key, with the code after it", () => {
    expect(envReads('const a = process.env.CI === "true";\nconst b = process.env["BASE_PATH"] ?? "";\nconst c = process?.env?.PATH;')).toEqual([
      { name: "CI", after: '=== "true";' },
      { name: "BASE_PATH", after: '?? "";' },
      { name: "PATH", after: ";" },
    ]);
    expect(envReads("const k = process.env[key];")).toEqual([{ name: null, after: ";" }]);
    expect(envReads('// process.env.X\nconst s = "process.env.Y";')).toEqual([]);
  });

  it.each([
    ["a variable outside the area's allowlist", "scripts/a.mjs", "const t = process.env.GITHUB_TOKEN;"],
    ["an app variable in a script", "scripts/a.mjs", "const b = process.env.BASE_PATH;"],
    ["a hook variable in the app", "apps/web/vite.config.ts", "const d = process.env.CLAUDE_PROJECT_DIR;"],
    ["a computed variable", "apps/web/vite.config.ts", "const v = process.env[name];"],
    ["any variable in a file of no area", "apps/web/e2e/a.ts", "const p = process.env.PATH;"],
    ["a flag read for its truthiness", "apps/web/playwright.config.ts", "const ci = !!process.env.CI;"],
    ["a flag in a condition", "apps/web/playwright.config.ts", "const r = process.env.CI ? 1 : 0;"],
    ["a flag compared loosely", "apps/web/playwright.config.ts", 'const ci = process.env.CI == "true";'],
    ["a flag with a fallback", "apps/web/playwright.config.ts", 'const ci = process.env.CI ?? "";'],
  ])("[RELEASE-010] flags %s", (_case, file, source) => {
    expect(envReadViolations(source, file)).toHaveLength(1);
  });

  it.each([
    ["apps/web/playwright.config.ts", 'const ci = process.env.CI === "true";'],
    ["apps/web/playwright.config.ts", 'const local = process.env["CI"] !== "true";'],
    ["apps/web/vite.config.ts", 'const base = process.env.BASE_PATH ?? "";'],
    [".claude/hooks/a.mjs", "const dir = process.env.CLAUDE_PROJECT_DIR ?? process.cwd();"],
    ["scripts/a.mjs", "const env = { PATH: process.env.PATH, HOME: process.env.HOME };"],
  ])("[RELEASE-010] allows, in %s, %s", (file, source) => {
    expect(envReadViolations(source, file)).toEqual([]);
  });
});
