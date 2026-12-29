// SPDX-License-Identifier: Apache-2.0
// Tests for docs/specs/release.md: child processes in tests get an environment built from scratch (RELEASE-015).
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import {
  ALLOWED_ENV,
  E2E_ENV_FILES,
  ENV_FLAGS,
  envReadViolations,
  envReads,
  readChecked,
  scan,
  scanFiles,
  SHELL_ENV,
  violations,
} from "./helpers/env-scan.ts";
import { isTest, root, scannedFiles } from "./helpers/repo.ts";
import { execFileSync, spawnSync } from "node:child_process";
import { testEnv } from "./helpers/env.ts";
import { ghEnvs, writeGhStub } from "./helpers/gh.ts";

// Tests here start processes, which can take seconds on a slow CI runner.
vi.setConfig({ testTimeout: 30_000 });

/** Script functions that take an `env`, as `scripts/*.d.mts` would declare them, with its position. */
const SCRIPT_FUNCTIONS = new Map([
  ["latestTag", 1],
  ["releaseTags", 1],
  ["api", 1],
  ["tagObject", 2],
  ["tagCommit", 2],
  ["deltaCommit", 1],
  ["buildVersionText", 3],
]);

describe("child process environments in scripts, hooks, configs and tests [RELEASE-015]", () => {
  it("[RELEASE-010] [RELEASE-015] every child process gets an env built from scratch", () => {
    expect(scanFiles(scannedFiles())).toEqual([]);
  }, 5_000);

  // The limit fails a scan that reads the whole text before each "(" or each child-process call.
  it("[RELEASE-015] the scan's time grows with a file's length, not its square", () => {
    const source = [
      `f(1);${" ".repeat(60)}\n`.repeat(3000),
      `spawnSync("a", [], { env: {} });${" ".repeat(60)}\n`.repeat(3_000),
      "const env = testEnv();",
      'spawnSync("a", [], { env });',
      'spawnSync("b", [], { cwd });',
      "const own = testEnv();",
      'spawnSync("c", [], { env: own });',
      "function g(own) {}",
    ].join("\n");
    expect(violations(source)).toEqual([
      "spawnSync(…) without an env option",
      "spawnSync(…) with `env: own`, a `own` in a file where `own` is also a parameter name",
    ]);
  }, 5_000);

  it.each([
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
  ])(
    "[RELEASE-015] the scan flags the whole environment, however it is spelled %j",
    (source) => {
      expect(violations(source), source).not.toEqual([]);
    },
  );

  it.each([
    "const path = process.env.PATH;",
    'const path = process.env["PATH"];',
    'const path = process.env?.PATH ?? "";',
    'const path = process["env"]["PATH"];',
    "const args = process.argv.slice(2);",
    "// const env = { ...process.env };",
    '/* spawnSync("a") */',
  ])(
    "[RELEASE-015] the scan allows reading a variable by name %j",
    (source) => {
      expect(violations(source), source).toEqual([]);
    },
  );

  it.each([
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
  ])(
    "[RELEASE-015] the scan flags a child process without an env option %j",
    (source) => {
      expect(violations(source), source).not.toEqual([]);
    },
  );

  it.each([
    "const s = spawnSync;\ns('a', [], { env: testEnv() });",
    "const run = promisify(execFile);",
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
  ])(
    "[RELEASE-015] the scan flags a child process export used other than as a direct call %j",
    (source) => {
      expect(violations(source), source).not.toEqual([]);
    },
  );

  it.each([
    "spawnSync(process.execPath, [script], { env: testEnv() });",
    'execFileSync(process.execPath, ["-e", code], { env: testEnv() });',
  ])(
    "[RELEASE-015] the scan flags a Bun child without --no-env-file %j",
    (source) => {
      expect(violations(source)).toContain(
        "process.execPath started without --no-env-file",
      );
    },
  );

  it("[RELEASE-015] the scan allows a Bun child with --no-env-file first", () => {
    expect(
      violations(
        'spawnSync(process.execPath, ["--no-env-file", script], { env: testEnv() });',
      ),
    ).toEqual([]);
  });

  it.each([
    "writeFileSync(f, `#!${process.execPath}\\nprocess.exit(1);\\n`);",
    "const STUB = `#!${process.execPath}\\nprocess.exit(1);\\n`;",
  ])(
    "[RELEASE-015] the scan flags a Bun shebang without --no-env-file %j",
    (source) => {
      expect(violations(source)).toContain(
        "process.execPath shebang without --no-env-file",
      );
    },
  );

  it("[RELEASE-015] the scan allows a Bun shebang with --no-env-file and ignores one inside a string", () => {
    expect(
      violations(
        "writeFileSync(f, `#!${process.execPath} --no-env-file\\nprocess.exit(1);\\n`);",
      ),
    ).toEqual([]);
    expect(violations("const fixture = '`#!${process.execPath}\\n`';")).toEqual(
      [],
    );
  });

  it.each([
    "latestTag(dir);",
    "latestTag();",
    "releaseTags(dir);",
    "releaseTags(dir, undefined, { merged: true });",
    "const t = releaseTags(r.dir) ?? [];",
  ])(
    "[RELEASE-015] the scan flags a call of a script function that takes an env without one %j",
    (source) => {
      expect(violations(source, SCRIPT_FUNCTIONS), source).not.toEqual([]);
    },
  );

  it.each([
    'spawnSync("a", ["b"], { env: { PATH: "/bin" } });',
    'spawnSync("a", ["b"], { cwd, env: testEnv(), encoding: "utf8" });',
    'const env = testEnv();\nspawnSync("a", ["b"], { cwd, env, encoding: "utf8" });',
    'const env = { PATH: "/bin" };\nspawnSync("a", ["b"], { cwd, env });',
    'const ENV = testEnv();\nspawnSync("a", ["b"], {\n  cwd,\n  env: ENV,\n});',
    'const ENV = testEnv();\nexecFileSync("git", [...GIT, ...args], { cwd: dir, env: ENV }).trim();',
    'exec(a, [], { cwd, env: { PATH: "/bin" } });',
    "const ENV = testEnv();\nexecFile(file, args, { cwd, env: ENV }, (e) => 1);",
    'fork("a", [], { env: testEnv() });',
    "const m = /x/.exec(text);",
    "const m = RE.exec(text);",
    "function exec(file: string, args: string[], opts: { cwd: string }) { return 1; }",
    'import * as cp from "node:child_process";\ncp.spawnSync("a", [], { env: testEnv() });',
    'import { spawnSync } from "node:child_process";\nspawnSync("a", [], { env: testEnv() });',
    "latestTag(dir, testEnv());",
    "releaseTags(dir, env, { merged: true });",
  ])(
    "[RELEASE-015] the scan allows a child process with an env option %j",
    (source) => {
      expect(violations(source, SCRIPT_FUNCTIONS), source).toEqual([]);
    },
  );

  it.each([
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
  ])(
    "[RELEASE-015] the scan flags an env value that is not built from scratch %j",
    (source) => {
      expect(violations(source), source).not.toEqual([]);
    },
  );

  it.each([
    'spawnSync("a", [], { env: testEnv() });',
    'spawnSync("a", [], { env: { PATH: "/bin" } });',
    'const e = testEnv();\nspawnSync("a", [], { env: e });',
    'const E: Env = testEnv() as Env;\nspawnSync("a", [], { env: E });',
    'const e: { PATH: string; HOME: string } = testEnv();\nspawnSync("a", [], { env: e });',
    'const e: Record<string, (v: string) => string> | Env = { PATH: "/bin" };\nspawnSync("a", [], { env: e });',
    'function run(o: { cwd: string; env: Env }) { spawnSync("a", [], { env: o.env }) }',
    'interface Opts { cwd: string; env: Env }\nfunction run(o: Opts) { spawnSync("a", [], { env: o.env }) }',
    'type Opts = { cwd: string; env: Env };\nconst run = (o: Opts) => spawnSync("a", [], { env: o.env });',
  ])(
    "[RELEASE-015] the scan allows an env value that is built from scratch, or a required env of a parameter %j",
    (source) => {
      expect(violations(source), source).toEqual([]);
    },
  );

  it.each([
    "fn(repo, process.env);",
    "api([], process?.env);",
    "f(process.env);",
  ])(
    "[RELEASE-015] the scan flags the whole of process.env passed as a call argument %j",
    (source) => {
      expect(violations(source), source).toEqual([
        "the whole environment of the test run: `process.env`",
      ]);
    },
  );

  it("[RELEASE-015] the scan allows a member of process.env passed as a call argument", () => {
    expect(violations("f(process.env.PATH);")).toEqual([]);
  });

  it("[RELEASE-015] the scan allows `typeof process`", () => {
    expect(violations('if (typeof process !== "undefined") run();')).toEqual(
      [],
    );
    expect(violations("const p = process;")).not.toEqual([]);
  });

  it("[RELEASE-015] the scan reads the scripts, hooks, app configs, e2e tests and package tests, and nothing else", () => {
    const files = scannedFiles();
    for (const file of [
      "scripts/cli.mjs",
      "tests/env.test.ts",
      "tests/helpers/env-scan.ts",
      "apps/web/playwright.config.ts",
      "apps/web/vite.config.ts",
      "apps/web/csp.ts",
      "apps/web/e2e/helpers.ts",
      "packages/ruleset/src/catalog.test.ts",
      "packages/builder/tools/tools.test.ts",
    ]) {
      expect(files, file).toContain(file);
    }
    for (const file of files)
      expect(file, file).toMatch(
        /^(?:scripts\/|tests\/|apps\/web\/e2e\/|apps\/web\/[^/]+\.ts$|packages\/[^/]+\/(?:src|tools)\/.+\.test\.ts$)/,
      );
    expect(files.filter((f) => f.startsWith("apps/web/src/"))).toEqual([]);
    expect(
      files.filter((f) => f.endsWith(".d.mts")),
      "declarations define nothing",
    ).toEqual([]);
  });

  it.each([
    'const env = testEnv();\nfunction run({ cwd, env }) { spawnSync("a", [], { cwd, env }) }',
    'const env = testEnv();\nconst { env } = o;\nspawnSync("a", [], { env });',
    'const env = testEnv();\nconst { cwd, env: e2, env } = o;\nspawnSync("a", [], { env });',
  ])(
    "[RELEASE-015] the scan flags a shorthand env that is destructured %j",
    (source) => {
      expect(violations(source), source).not.toEqual([]);
    },
  );

  it("[RELEASE-015] the scan allows a shorthand env when only unrelated names are destructured", () => {
    expect(
      violations(
        'const env = testEnv();\nconst { cwd } = o;\nfunction run({ cwd }) { return 1; }\nspawnSync("a", [], { cwd, env });',
      ),
      "unrelated destructuring",
    ).toEqual([]);
  });

  it.each([
    "let r: ReturnType<typeof spawnSync>;",
    "const o = { exec: 1 };",
    "const o = { a: 1, exec: 2, fork: 3 };",
  ])(
    "[RELEASE-015] the scan allows a type query and an object key that name a call %j",
    (source) => {
      expect(violations(source), source).toEqual([]);
    },
  );

  it.each([
    "const f = ok ? exec : x;",
    "const f = ok ? 1 : exec;",
    "const o = { f: spawnSync };",
    "const f = typeof x === 'y' ? spawnSync : 1;",
  ])(
    "[RELEASE-015] the scan flags a ternary or an object value that names a call %j",
    (source) => {
      expect(violations(source), source).not.toEqual([]);
    },
  );

  it.each([
    'function run(env?) { spawnSync("a", [], { env }) }',
    'const env = testEnv();\nfunction run(env) { spawnSync("a", [], { env }) }',
    'const run = (cwd, env: Env = {}) => spawnSync("a", [], { env });',
    'const run = async (env) => spawnSync("a", [], { cwd, env });',
    'const env = testEnv();\nconst env2 = process.cwd();\nspawnSync("a", [], { env });\nconst env = f();\nspawnSync("b", [], { env });',
  ])(
    "[RELEASE-015] the scan flags a shorthand env that is a parameter or not built from scratch %j",
    (source) => {
      expect(violations(source), source).not.toEqual([]);
    },
  );

  it.each([
    'if (ok) /"/.test(s); spawnSync("git", []);',
    'while (ok) /"/.test(s); spawnSync("git", []);',
    'for (const a of b) /"/.test(s); spawnSync("git", []);',
    'if (a) { if (b) /"/.test(s); } spawnSync("git", []);',
    'if (f(x)) /"/.test(s); spawnSync("git", []);',
    'export default /`/;\nspawnSync("git", []);\nconst t = `x`;',
    "if (ok) /`/.test(s);\nspawnSync(...);\nconst t = `x`;",
  ])(
    "[RELEASE-015] a regex after a control-flow parenthesis or default is scanned as a regex %j",
    (source) => {
      expect(violations(source), source).not.toEqual([]);
    },
  );

  it.each([
    'const x = (a) / 2; const y = "a"; spawnSync("a", [], { env: testEnv() });',
    'const x = f(x) / 2 / 3; spawnSync("a", [], { env: testEnv() });',
    'const x = (a) / 2; /* " */ spawnSync("a", [], { env: testEnv() });',
  ])("[RELEASE-015] a division after a call is not a regex %j", (source) => {
    expect(violations(source), source).toEqual([]);
  });

  it("[RELEASE-015] a comment or a literal never hides code or counts as code", () => {
    // A line comment that names a block comment opener must not open a block.
    expect(
      violations('// a/*.ts\nspawnSync("a");'),
      "line comment, then a call",
    ).not.toEqual([]);
    expect(
      violations('// workflows/*.yml\nspawnSync("a");\n/* c */'),
      "opener in a comment",
    ).not.toEqual([]);
    expect(
      violations('spawnSync("a", [], { env: testEnv() }); // spawnSync(x)'),
    ).toEqual([]);
    expect(violations('const s = "spawnSync(x)";')).toEqual([]);
    expect(violations("const s = `spawnSync(x) ${1}`;")).toEqual([]);
    expect(
      violations(
        'const m = /"/.test(x);\nspawnSync("a", [], { env: testEnv() });',
      ),
    ).toEqual([]);
    expect(
      violations('const m = /"/.test(x);\nspawnSync("a");'),
      "a quote in a regex",
    ).not.toEqual([]);
    expect(
      violations("const s = `a${spawnSync(x)}`;"),
      "code in a template",
    ).not.toEqual([]);
    expect(
      violations('const s = "// not a comment"; spawnSync("a");'),
    ).not.toEqual([]);
  });

  it.each([
    "const e = process[key];",
    'foo.spawnSync("a", []);',
    'this.spawn("a", [], { cwd });',
    'spawnSync("a", { env: testEnv() }, { cwd });',
  ])(
    "[RELEASE-015] the scan flags a computed member of process, a method call on any receiver, and an env of the first object only %j",
    (source) => {
      expect(violations(source), source).not.toEqual([]);
    },
  );

  it("[RELEASE-015] the scan allows exec and fork called as methods", () => {
    expect(
      violations("const found = RE.exec(text);\nconst id = cluster.fork();"),
    ).toEqual([]);
  });

  it.each(["undefined", "void 0"])(
    "[RELEASE-015] the scan rejects env undefined and void 0 as inheriting the environment %j",
    (value) => {
      const found = violations(`spawnSync("a", [], { env: ${value} });`);
      expect(found, value).toEqual([
        "spawnSync(…) with `env: undefined`, which inherits the environment",
      ]);
    },
  );

  it("[RELEASE-015] an identifier counts by its nearest preceding binding, and an arrow parameter is a parameter", () => {
    expect(
      violations(
        'function a() {\n  const e = testEnv();\n  spawnSync("a", [], { env: e });\n}\nfunction b() {\n  let e = other();\n}',
      ),
    ).toEqual([]);
    expect(
      violations(
        'const env = testEnv();\nconst run = env => spawnSync("a", [], { env });',
      ),
    ).not.toEqual([]);
    expect(
      violations(
        'const e = testEnv();\nconst run = e => spawnSync("a", [], { env: e });',
      ),
    ).not.toEqual([]);
  });

  it.each([
    'function f(o: { env?: Record<string, string> }) { spawnSync("a", [], { env: o.env }); }',
    'interface O { env?: Record<string, string> }\nfunction f(o: O) { spawnSync("a", [], { env: o.env }); }',
    'function f(o: { env: Record<string, string> }) {}\nfunction g(o: { cwd: string }) { spawnSync("a", [], { env: o.env }); }',
    'function f(o: Missing) { spawnSync("a", [], { env: o.env }); }',
  ])(
    "[RELEASE-015] the scan flags <parameter>.env unless every declared type requires env %j",
    (source) => {
      expect(violations(source), source).not.toEqual([]);
    },
  );

  it("[RELEASE-015] the scan allows <parameter>.env when every declared type requires env", () => {
    expect(
      violations(
        'function f(o: { env: Record<string, string> }) { spawnSync("a", [], { env: o.env }); }',
      ),
    ).toEqual([]);
  });

  it("[RELEASE-015] a spread argument may carry the env of a script function", () => {
    const name = "releaseTags";
    expect(violations(`${name}(...args);`, SCRIPT_FUNCTIONS)).toEqual([]);
    expect(violations(`${name}();`, SCRIPT_FUNCTIONS)).not.toEqual([]);
  });

  it("[RELEASE-015] the scan reports the violations of every file under the directories it is given", () => {
    const dir = mkdtempSync(join(tmpdir(), "env-scan-"));
    mkdirSync(join(dir, "t"));
    writeFileSync(join(dir, "t", "a.ts"), 'spawnSync("a", []);\n');
    writeFileSync(
      join(dir, "t", "b.ts"),
      'spawnSync("a", [], { env: testEnv() });\n',
    );
    try {
      expect(scan(["t"], [".ts"], dir)).toEqual([
        `${join("t", "a.ts")}: spawnSync(…) without an env option`,
      ]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("environment reads outside tests [RELEASE-016]", () => {
  it("[RELEASE-010] [RELEASE-016] scripts, hooks and app configs read only their allow-listed variables, and a flag only as an exact string", () => {
    const found = scannedFiles()
      .filter(readChecked)
      .flatMap((f) =>
        envReadViolations(readFileSync(join(root, f), "utf8"), f).map(
          (v) => `${f}: ${v}`,
        ),
      );
    expect(found).toEqual([]);
  });

  it.each([
    ["set", "1"],
    ["unset", undefined],
  ])(
    "[RELEASE-015] testEnv passes DO_NOT_TRACK only when it is set (%s)",
    (_name, value) => {
      vi.stubEnv("DO_NOT_TRACK", value);
      try {
        const env = testEnv();
        expect("DO_NOT_TRACK" in env).toBe(value !== undefined);
        expect(env["DO_NOT_TRACK"]).toBe(value);
      } finally {
        vi.unstubAllEnvs();
      }
    },
  );

  it("[RELEASE-016] the allowlists are exact", () => {
    expect(
      ALLOWED_ENV.map(([area, names]) => [area.source, [...names]]),
    ).toEqual([
      [
        "^apps\\/web\\/vite\\.config\\.ts$",
        [
          "BASE_PATH",
          "CI",
          "GITHUB_REPOSITORY",
          "HOME",
          "PATH",
          "SF2E_DATA_URL",
          "TELESCOPE_CHANNEL",
        ],
      ],
      ["^apps\\/web\\/[^/]+\\.ts$", ["BASE_PATH", "CI", "HOME", "PATH"]],
      [
        "^apps\\/web\\/e2e\\/(privacy|legal)\\.test\\.ts$",
        ["GITHUB_REPOSITORY", "SF2E_DATA_URL"],
      ],
      [
        "^scripts\\/repo-guard\\.mjs$",
        ["GIT_DIR", "GIT_INDEX_FILE", "GIT_WORK_TREE", "HOME", "PATH"],
      ],
      [
        "^scripts\\/delta\\.mjs$",
        ["GH_REPO", "GH_TOKEN", "HOME", "PATH", "SF2E_SCHEMA_REPO"],
      ],
      [
        "^scripts\\/upstream\\.mjs$",
        [
          "BUN_INSTALL",
          "DO_NOT_TRACK",
          "GH_TOKEN",
          "GITHUB_ACTIONS",
          "HOME",
          "PATH",
          "SF2E_SCHEMA_REPO",
          "SF2E_SCHEMA_VERSION",
        ],
      ],
      ["^scripts\\/pages\\.mjs$", ["GH_REPO", "GH_TOKEN", "HOME", "PATH"]],
      [
        "^scripts\\/schema-order\\.mjs$",
        ["GH_TOKEN", "GITHUB_REPOSITORY", "HOME", "PATH"],
      ],
      [
        "^scripts\\/build-site\\.mjs$",
        [
          "BUN_INSTALL",
          "DO_NOT_TRACK",
          "GITHUB_REPOSITORY",
          "HOME",
          "PATH",
          "SF2E_DATA_URL",
        ],
      ],
      [
        "^scripts\\/network-env\\.mjs$",
        [
          "ALL_PROXY",
          "CURL_CA_BUNDLE",
          "GH_ENTERPRISE_TOKEN",
          "GH_HOST",
          "GIT_SSL_CAINFO",
          "GIT_SSL_CAPATH",
          "HTTPS_PROXY",
          "HTTP_PROXY",
          "NODE_EXTRA_CA_CERTS",
          "NO_PROXY",
          "SSL_CERT_DIR",
          "SSL_CERT_FILE",
          "all_proxy",
          "http_proxy",
          "https_proxy",
          "no_proxy",
        ],
      ],
      ["^scripts\\/", ["HOME", "PATH"]],
    ]);
    expect(ALLOWED_ENV.find(([area]) => area === E2E_ENV_FILES)?.[1]).toEqual([
      "GITHUB_REPOSITORY",
      "SF2E_DATA_URL",
    ]);
  });

  it("[RELEASE-016] the shell-string allowlists are exact", () => {
    expect(SHELL_ENV.map(([area, names]) => [area.source, [...names]])).toEqual(
      [
        [
          "^apps\\/web\\/playwright\\.config\\.ts$",
          [
            "BASE_PATH",
            "GITHUB_REPOSITORY",
            "HOME",
            "PATH",
            "SF2E_DATA_URL",
            "TELESCOPE_CHANNEL",
          ],
        ],
      ],
    );
  });

  it("[RELEASE-016] the flags are exact", () => {
    expect([...ENV_FLAGS]).toEqual(["CI", "GITHUB_ACTIONS"]);
  });

  it("[RELEASE-016] the read check covers code outside tests and the e2e tests that read the data origin and repository", () => {
    expect(isTest("apps/web/e2e/legal.test.ts")).toBe(true);
    const dir = mkdtempSync(join(tmpdir(), "env-read-"));
    try {
      execFileSync("git", ["init", "-q"], {
        cwd: dir,
        env: testEnv({
          GIT_CONFIG_GLOBAL: "/dev/null",
          GIT_CONFIG_NOSYSTEM: "1",
        }),
      });
      mkdirSync(join(dir, "apps", "web", "e2e"), { recursive: true });
      writeFileSync(
        join(dir, "apps", "web", "e2e", "legal.test.ts"),
        'const ci = process.env.CI === "true";\n',
      );
      writeFileSync(
        join(dir, "apps", "web", "e2e", "a.test.ts"),
        'const ci = process.env.CI === "true";\n',
      );
      const found = scannedFiles(dir)
        .filter(readChecked)
        .flatMap((f) =>
          envReadViolations(readFileSync(join(dir, f), "utf8"), f).map(
            (v) => `${f}: ${v}`,
          ),
        );
      expect(found).toEqual([
        "apps/web/e2e/legal.test.ts: reads `CI`, which is not allowed in apps/web/e2e/legal.test.ts",
      ]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("[RELEASE-016] a flag of the upstream script read for its truthiness is reported exactly", () => {
    expect(
      envReadViolations(
        "const ci = !!process.env.GITHUB_ACTIONS;",
        "scripts/upstream.mjs",
      ),
    ).toEqual([
      'reads the flag `GITHUB_ACTIONS` other than as `=== "…"` or `!== "…"`',
    ]);
  });

  it("[RELEASE-016] reads a variable by member or by string key, with the code after it", () => {
    expect(
      envReads(
        'const a = process.env.CI === "true";\nconst b = process.env["BASE_PATH"] ?? "";\nconst c = process?.env?.PATH;',
      ),
    ).toEqual([
      { name: "CI", after: '=== "true";' },
      { name: "BASE_PATH", after: '?? "";' },
      { name: "PATH", after: ";" },
    ]);
    expect(envReads("const k = process.env[key];")).toEqual([
      { name: null, after: ";" },
    ]);
    expect(envReads('const a = process.env.CI ===\n  "true";')).toEqual([
      { name: "CI", after: '=== "true";' },
    ]);
    expect(
      envReadViolations(
        'const a = process.env.GITHUB_ACTIONS ===\n  "true";',
        "scripts/upstream.mjs",
      ),
    ).toEqual([]);
    expect(
      envReadViolations(
        'const a = process.env.GITHUB_ACTIONS === // why\n  "true";',
        "scripts/upstream.mjs",
      ),
    ).toEqual([]);
    expect(
      envReadViolations(
        'const a = process.env.GITHUB_ACTIONS === /* why */\n  "true";',
        "scripts/upstream.mjs",
      ),
    ).toEqual([]);
    expect(envReads('// process.env.X\nconst s = "process.env.Y";')).toEqual(
      [],
    );
  });

  it.each([
    [
      "a variable outside the area's allowlist",
      "scripts/a.mjs",
      "const t = process.env.GITHUB_TOKEN;",
    ],
    [
      "an app variable in a script",
      "scripts/a.mjs",
      "const b = process.env.BASE_PATH;",
    ],
    [
      "a hook variable in the app",
      "apps/web/vite.config.ts",
      "const d = process.env.CLAUDE_PROJECT_DIR;",
    ],
    [
      "a computed variable",
      "apps/web/vite.config.ts",
      "const v = process.env[name];",
    ],
    [
      "any variable in a file of no area",
      "apps/web/e2e/a.ts",
      "const p = process.env.PATH;",
    ],
    [
      "a flag read for its truthiness",
      "apps/web/playwright.config.ts",
      "const ci = !!process.env.CI;",
    ],
    [
      "a flag in a condition",
      "apps/web/playwright.config.ts",
      "const r = process.env.CI ? 1 : 0;",
    ],
    [
      "a flag compared loosely",
      "apps/web/playwright.config.ts",
      'const ci = process.env.CI == "true";',
    ],
    [
      "a flag with a fallback",
      "apps/web/playwright.config.ts",
      'const ci = process.env.CI ?? "";',
    ],
    [
      "the data origin in an app module other than the config",
      "apps/web/csp.ts",
      "const u = process.env.SF2E_DATA_URL;",
    ],
    [
      "the data origin in the base path module",
      "apps/web/base-path.ts",
      "const u = process.env.SF2E_DATA_URL;",
    ],
    [
      "the channel in an app module other than the config",
      "apps/web/build-settings.ts",
      "const c = process.env.TELESCOPE_CHANNEL;",
    ],
    [
      "the channel in the Playwright config",
      "apps/web/playwright.config.ts",
      "const c = process.env.TELESCOPE_CHANNEL;",
    ],
    [
      "the channel in an e2e test",
      "apps/web/e2e/legal.test.ts",
      "const c = process.env.TELESCOPE_CHANNEL;",
    ],
    [
      "a token in the release script",
      "scripts/release.mjs",
      "const t = process.env.GH_TOKEN;",
    ],
    [
      "the schema repository in the pages script",
      "scripts/pages.mjs",
      "const r = process.env.SF2E_SCHEMA_REPO;",
    ],
    [
      "the schema repository in the release order script",
      "scripts/schema-order.mjs",
      "const r = process.env.SF2E_SCHEMA_REPO;",
    ],
    [
      "gh's repository in the release order script",
      "scripts/schema-order.mjs",
      "const r = process.env.GH_REPO;",
    ],
    [
      "a $NAME outside the web server's names in a shell string",
      "apps/web/playwright.config.ts",
      `const c = 'env -i PATH="$PATH" GH_TOKEN="$GH_TOKEN"';`,
    ],
    [
      "a ${NAME} in a double-quoted shell string",
      "apps/web/playwright.config.ts",
      'const c = "env -i HOME=${GH_TOKEN}";',
    ],
    [
      "a $NAME in template text",
      "apps/web/playwright.config.ts",
      "const c = `${ISOLATED} sh -c 'echo $GH_TOKEN'`;",
    ],
    [
      "an escaped ${NAME} in template text",
      "apps/web/playwright.config.ts",
      "const c = `sh -c 'echo \\${GH_TOKEN}'`;",
    ],
    [
      "a $NAME outside the area's allowlist in a script's shell string",
      "scripts/a.mjs",
      `const c = "sh -c 'echo $GITHUB_TOKEN'";`,
    ],
  ])("[RELEASE-016] flags %s", (_case, file, source) => {
    expect(envReadViolations(source, file)).toHaveLength(1);
  });

  it.each([
    ["apps/web/playwright.config.ts", 'const ci = process.env.CI === "true";'],
    [
      "apps/web/playwright.config.ts",
      'const local = process.env["CI"] !== "true";',
    ],
    ["apps/web/vite.config.ts", 'const base = process.env.BASE_PATH ?? "";'],
    [
      "scripts/a.mjs",
      "const env = { PATH: process.env.PATH, HOME: process.env.HOME };",
    ],
    ["apps/web/vite.config.ts", 'const ci = process.env.CI === "true";'],
    ["apps/web/vite.config.ts", "const origin = process.env.SF2E_DATA_URL;"],
    [
      "apps/web/vite.config.ts",
      "const channel = process.env.TELESCOPE_CHANNEL;",
    ],
    [
      "apps/web/playwright.config.ts",
      `const c = 'env -i TELESCOPE_CHANNEL="$TELESCOPE_CHANNEL"';`,
    ],
    [
      "apps/web/e2e/legal.test.ts",
      "const repository = process.env.GITHUB_REPOSITORY;",
    ],
    ["scripts/delta.mjs", "const token = process.env.GH_TOKEN;"],
    [
      "scripts/schema-order.mjs",
      "const env = { GH_TOKEN: process.env.GH_TOKEN, r: process.env.GITHUB_REPOSITORY };",
    ],
    ["scripts/upstream.mjs", "const store = process.env.BUN_INSTALL;"],
    ["scripts/build-site.mjs", "const origin = process.env.SF2E_DATA_URL;"],
    [
      "apps/web/playwright.config.ts",
      `const c = 'env -i SF2E_DATA_URL="$SF2E_DATA_URL" GITHUB_REPOSITORY="\${GITHUB_REPOSITORY}"';`,
    ],
    [
      "apps/web/playwright.config.ts",
      "const c = `${ISOLATED} sh -c 'bun run preview --port ${PORT}'`;",
    ],
    ["scripts/a.mjs", 'const anchored = /^\\$HOME$/; const s = "$1 $@";'],
  ])("[RELEASE-016] allows, in %s, %s", (file, source) => {
    expect(envReadViolations(source, file)).toEqual([]);
  });
});

describe("the stub gh's record of env names [RELEASE-015]", () => {
  it("[RELEASE-015] records each call's env names, sorted, without __CF_USER_TEXT_ENCODING and its shim's own, and BUN_OPTIONS by its name", () => {
    const dir = mkdtempSync(join(tmpdir(), "telescope-gh-envs-"));
    try {
      writeGhStub(dir, { repos: {} });
      const args = ["api", "repos/a/b/git/ref/tags/x"];
      const first = spawnSync(join(dir, "gh"), args, {
        encoding: "utf8",
        env: {
          PATH: process.env["PATH"],
          HOME: process.env["HOME"],
          GH_TOKEN: "t",
          __CF_USER_TEXT_ENCODING: "0x1F5:0x0:0x0",
        },
      });
      const second = spawnSync(join(dir, "gh"), args, {
        encoding: "utf8",
        env: {
          PATH: process.env["PATH"],
          HOME: process.env["HOME"],
          GH_TOKEN: "t",
          SECRET: "s",
        },
      });
      const third = spawnSync(join(dir, "gh"), args, {
        encoding: "utf8",
        env: {
          PATH: process.env["PATH"],
          HOME: process.env["HOME"],
          GH_TOKEN: "t",
          BUN_OPTIONS: "--smol",
        },
      });
      expect([
        first.status,
        first.stderr,
        second.status,
        second.stderr,
        third.status,
        third.stderr,
      ]).toEqual([
        1,
        "gh: Not Found (HTTP 404)\n",
        1,
        "gh: Not Found (HTTP 404)\n",
        1,
        "gh: Not Found (HTTP 404)\n",
      ]);
      expect(ghEnvs(dir)).toEqual([
        ["GH_TOKEN", "HOME", "PATH"],
        ["GH_TOKEN", "HOME", "PATH", "SECRET"],
        ["BUN_OPTIONS", "GH_TOKEN", "HOME", "PATH"],
      ]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("the script functions that take an env [RELEASE-015]", () => {
  it("[RELEASE-015] SCRIPT_FUNCTIONS lists exactly release's and delta's functions that take an env, each with its env position", () => {
    expect([...SCRIPT_FUNCTIONS]).toEqual([
      ["latestTag", 1],
      ["releaseTags", 1],
      ["api", 1],
      ["tagObject", 2],
      ["tagCommit", 2],
      ["deltaCommit", 1],
      ["buildVersionText", 3],
    ]);
  });
});
