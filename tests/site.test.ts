// SPDX-License-Identifier: Apache-2.0
// Tests for docs/specs/release.md: build-site.mjs builds one channel's site (RELEASE-008) and prints a module
// it can't load as one escaped line (RELEASE-009).
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { delimiter, join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { buildSite } from "../scripts/build-site.mjs";
import { escapeForLog } from "../scripts/cli.mjs";
import { testEnv } from "./helpers/env.ts";
import { root as repoRoot } from "./helpers/repo.ts";
import { removeTempDirs, tempDir } from "./helpers/temp.ts";

afterAll(removeTempDirs);

type Options = Parameters<typeof buildSite>[0];

const HOSTILE = "h\n::error::x##[error]y";
const SHA = "0123456789abcdef0123456789abcdef01234567";
const SCHEMA_SHA = "89abcdef0123456789abcdef0123456789abcdef";
const SEMVER_UPSTREAMS = {
  "sf2e-schema": { repo: "goodmustache/sf2e-schema", ref: "v0.2.0", commit: SCHEMA_SHA },
};
const DELTA_UPSTREAMS = {
  "sf2e-schema": { repo: "goodmustache/sf2e-schema", ref: "delta", commit: SCHEMA_SHA },
};
/** The name of a symbolic link the stub build writes under `_app/`. */
const LINK = "l\n::error::x##[e]y";
const BUILD = ["--filter", "@telescope/web", "build"];
const PATH = testEnv().PATH;

const baseMessage = (value: string) =>
  `BASE_PATH must be empty or /name segments of letters, digits, ".", "_", "~" and "-", none "." or "..", got ${escapeForLog(value)}`;
const dataUrlMessage = (value: string) =>
  `SF2E_DATA_URL must be an https URL with a DNS host name and no credentials, query, fragment, "*" or port, in canonical form, got ${escapeForLog(value)}`;
const notEmpty = (out: string) =>
  `--out must be absent or an empty directory, got ${escapeForLog(out)}`;
const isLink = (out: string) => `--out must not be a symbolic link, got ${escapeForLog(out)}`;
const inBuild = (out: string) =>
  `--out must not be inside apps/web/build or contain it, got ${escapeForLog(out)}`;
const linkInBuild = (path: string) =>
  `apps/web/build must not contain a symbolic link, got ${escapeForLog(path)}`;

/**
 * A stub `pnpm` that logs each call's argv, working directory and env (without the
 * `__CF_USER_TEXT_ENCODING` macOS adds), prints a line on stdout, and then acts as its `mode` file
 * says: `ok` writes `apps/web/build` under its working directory, `fail` exits 3, `no-index` writes
 * the build without `index.html`, `link` adds a symbolic link under `_app/`, and `root-link` makes
 * `apps/web/build` a symbolic link to a directory holding `index.html`.
 */
const PNPM = `#!${process.execPath} --no-env-file
const fs = require("node:fs");
const path = require("node:path");
const env = { ...process.env };
delete env.__CF_USER_TEXT_ENCODING;
fs.appendFileSync(path.join(__dirname, "pnpm.log"), JSON.stringify({ argv: process.argv.slice(2), cwd: process.cwd(), env }) + "\\n");
process.stdout.write("pnpm output\\n");
const mode = fs.readFileSync(path.join(__dirname, "mode"), "utf8");
if (mode === "fail") process.exit(3);
const build = path.join("apps", "web", "build");
if (mode === "root-link") {
  fs.mkdirSync("elsewhere");
  fs.writeFileSync(path.join("elsewhere", "index.html"), "x");
  fs.mkdirSync(path.join("apps", "web"), { recursive: true });
  fs.symlinkSync(path.resolve("elsewhere"), build);
  process.exit(0);
}
fs.mkdirSync(path.join(build, "_app"), { recursive: true });
if (mode !== "no-index") fs.writeFileSync(path.join(build, "index.html"), "<!doctype html>" + process.env.BASE_PATH);
fs.writeFileSync(path.join(build, "_app", "app.js"), "app");
if (mode === "link") fs.symlinkSync("../index.html", path.join(build, "_app", ${JSON.stringify(LINK)}));
`;

type PnpmCall = { argv: string[]; cwd: string; env: Record<string, string> };

/** A directory holding the stub `pnpm` in `mode`. */
function stub(mode = "ok"): string {
  const bin = tempDir("site-bin-");
  writeFileSync(join(bin, "pnpm"), PNPM);
  chmodSync(join(bin, "pnpm"), 0o755);
  writeFileSync(join(bin, "mode"), mode);
  return bin;
}

function pnpmCalls(bin: string): PnpmCall[] {
  const log = join(bin, "pnpm.log");
  if (!existsSync(log)) return [];
  return readFileSync(log, "utf8")
    .trimEnd()
    .split("\n")
    .map((line) => JSON.parse(line) as PnpmCall);
}

/** A repository root with a root `package.json` at `version` and no `apps/`. */
function fakeRoot(version = "1.2.3"): string {
  const dir = tempDir("site-root-");
  writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "x", version, type: "module" }));
  return dir;
}

/** Every file under `dir`, by relative path, with its text. */
function tree(dir: string): Record<string, string> {
  const files: Record<string, string> = {};
  for (const p of readdirSync(dir, { recursive: true, withFileTypes: true })) {
    const path = join(p.parentPath, p.name);
    if (p.isFile()) files[path.slice(dir.length + 1)] = readFileSync(path, "utf8");
  }
  return files;
}

const versionJson = (channel: string, upstreams: object) =>
  `${JSON.stringify({ channel, version: "1.2.3", commit: SHA, upstreams }, null, 2)}\n`;

/** Valid options for a semver build of a fresh root into an absent `out`, with the stub `pnpm` in `bin`. */
function options(bin: string): Options {
  return {
    channel: "semver",
    commit: SHA,
    upstreams: SEMVER_UPSTREAMS,
    pagesBase: "/telescope",
    out: join(tempDir("site-out-"), "site"),
    root: fakeRoot(),
    env: { PATH: `${bin}${delimiter}${PATH}`, HOME: tempDir("site-home-") },
  };
}

describe("buildSite [RELEASE-008]", () => {
  it.each([
    ["semver", "/telescope", "/telescope"],
    ["delta", "/telescope", "/telescope/delta"],
    ["delta", "", "/delta"],
    ["semver", "", ""],
  ] as const)(
    "[RELEASE-008] on %s with the pages base %j, builds with BASE_PATH %j",
    (channel, pagesBase, base) => {
      const bin = stub();
      const upstreams = channel === "delta" ? DELTA_UPSTREAMS : SEMVER_UPSTREAMS;
      const o = { ...options(bin), channel, pagesBase, upstreams };
      buildSite(o);
      const calls = pnpmCalls(bin);
      expect(calls.map((c) => [c.argv, c.cwd, c.env["BASE_PATH"]])).toEqual([
        [BUILD, realpathSync(o.root as string), base],
      ]);
      expect(tree(o.out)).toEqual({
        "index.html": `<!doctype html>${base}`,
        "_app/app.js": "app",
        "version.json": versionJson(channel, upstreams),
      });
    },
  );

  it("[RELEASE-008] writes version.json exactly, with upstreams holding only sf2e-schema", () => {
    const o = options(stub());
    buildSite(o);
    expect(readFileSync(join(o.out, "version.json"), "utf8")).toBe(`{
  "channel": "semver",
  "version": "1.2.3",
  "commit": "${SHA}",
  "upstreams": {
    "sf2e-schema": {
      "repo": "goodmustache/sf2e-schema",
      "ref": "v0.2.0",
      "commit": "${SCHEMA_SHA}"
    }
  }
}
`);
  });

  it("[RELEASE-008] copies into an existing empty out", () => {
    const o = { ...options(stub()), out: tempDir("site-out-") };
    buildSite(o);
    expect(Object.keys(tree(o.out)).sort()).toEqual(["_app/app.js", "index.html", "version.json"]);
  });

  it("[RELEASE-008] passes pnpm exactly PATH, HOME, BASE_PATH, PNPM_HOME, SF2E_DATA_URL and GITHUB_REPOSITORY, never another name it is given", () => {
    const bin = stub();
    const o = options(bin);
    const env = {
      ...o.env,
      PNPM_HOME: "/pnpm/home",
      SF2E_DATA_URL: "https://example.org/data",
      GITHUB_REPOSITORY: "acme/scope",
      SECRET: "s",
    };
    buildSite({ ...o, env });
    expect(pnpmCalls(bin).map((c) => c.env)).toEqual([
      {
        PATH: o.env["PATH"],
        HOME: o.env["HOME"],
        BASE_PATH: "/telescope",
        PNPM_HOME: "/pnpm/home",
        SF2E_DATA_URL: "https://example.org/data",
        GITHUB_REPOSITORY: "acme/scope",
      },
    ]);
  });

  /** Rows of a name, a change to valid options (and their root), and the exact message. */
  const INVALID: [string, (o: Options) => void, string][] = [
    ["channel", (o) => void (o.channel = "beta" as "delta"), 'unknown channel "beta"'],
    [
      "hostile channel",
      (o) => void (o.channel = HOSTILE as "delta"),
      `unknown channel ${escapeForLog(HOSTILE)}`,
    ],
    [
      "short commit",
      (o) => void (o.commit = "abc"),
      'commit must be 40 lowercase hex characters, got "abc"',
    ],
    [
      "uppercase commit",
      (o) => void (o.commit = SHA.toUpperCase()),
      `commit must be 40 lowercase hex characters, got "${SHA.toUpperCase()}"`,
    ],
    [
      "upstreams not an object",
      (o) => void (o.upstreams = "x" as unknown as Options["upstreams"]),
      "upstreams must be an object",
    ],
    [
      "no upstream",
      (o) => void (o.upstreams = {}),
      'upstreams must name exactly sf2e-schema, got ""',
    ],
    [
      "another upstream",
      (o) => void (o.upstreams = { other: SEMVER_UPSTREAMS["sf2e-schema"] }),
      'upstreams must name exactly sf2e-schema, got "other"',
    ],
    [
      "a second upstream",
      (o) => void (o.upstreams = { ...SEMVER_UPSTREAMS, other: SEMVER_UPSTREAMS["sf2e-schema"] }),
      'upstreams must name exactly sf2e-schema, got "sf2e-schema,other"',
    ],
    [
      "an unknown upstream field",
      (o) =>
        void (o.upstreams = {
          "sf2e-schema": { ...SEMVER_UPSTREAMS["sf2e-schema"], extra: "x" },
        } as Options["upstreams"]),
      "upstreams sf2e-schema has unknown fields",
    ],
    [
      "upstream repo",
      (o) =>
        void (o.upstreams = {
          "sf2e-schema": { ...SEMVER_UPSTREAMS["sf2e-schema"], repo: "a/b/c" },
        }),
      'upstreams sf2e-schema.repo must be owner/name, got "a/b/c"',
    ],
    [
      "upstream commit",
      (o) =>
        void (o.upstreams = {
          "sf2e-schema": { ...SEMVER_UPSTREAMS["sf2e-schema"], commit: "abc" },
        }),
      "upstreams sf2e-schema.commit must be 40 lowercase hex characters",
    ],
    [
      "delta ref on semver",
      (o) => void (o.upstreams = DELTA_UPSTREAMS),
      'upstreams sf2e-schema.ref must be vX.Y.Z on semver, got "delta"',
    ],
    [
      "tag ref on delta",
      (o) => void (o.channel = "delta"),
      'upstreams sf2e-schema.ref must be delta on delta, got "v0.2.0"',
    ],
    [
      "package.json not JSON",
      (o) => writeFileSync(join(o.root as string, "package.json"), "{ nope"),
      `package.json is not valid JSON: ${escapeForLog(parseError("{ nope"))}`,
    ],
    [
      "package.json null",
      (o) => writeFileSync(join(o.root as string, "package.json"), "null"),
      'package.json version must be X.Y.Z, got "undefined"',
    ],
    [
      "version with a leading zero",
      (o) => writeFileSync(join(o.root as string, "package.json"), '{"version":"01.2.3"}'),
      'package.json version must be X.Y.Z, got "01.2.3"',
    ],
    ["base with a space", (o) => void (o.pagesBase = "/a b"), baseMessage("/a b")],
    ["base without a slash", (o) => void (o.pagesBase = "telescope"), baseMessage("telescope")],
    [
      "data URL",
      (o) => void (o.env = { ...o.env, SF2E_DATA_URL: "http://example.org" }),
      dataUrlMessage("http://example.org"),
    ],
    [
      "repository",
      (o) => void (o.env = { ...o.env, GITHUB_REPOSITORY: "a/b/c" }),
      'GITHUB_REPOSITORY must be owner/name, got "a/b/c"',
    ],
  ];

  it.each(INVALID)(
    "[RELEASE-008] an invalid %s writes nothing and never runs pnpm",
    (_name, change, message) => {
      const bin = stub();
      const o = options(bin);
      change(o);
      expect(() => buildSite(o)).toThrow(new Error(message));
      expect(existsSync(o.out)).toBe(false);
      expect(existsSync(join(o.root as string, "apps"))).toBe(false);
      expect(pnpmCalls(bin)).toEqual([]);
    },
  );

  /** Rows of two invalid values, adjacent in RELEASE-008's order, and the earlier one's message. */
  const PAIRS: [string, (o: Options) => void, string][] = [
    [
      "channel, commit",
      (o) => void Object.assign(o, { channel: "beta", commit: "abc" }),
      'unknown channel "beta"',
    ],
    [
      "commit, upstreams",
      (o) => void Object.assign(o, { commit: "abc", upstreams: {} }),
      'commit must be 40 lowercase hex characters, got "abc"',
    ],
    [
      "upstreams, version",
      (o) => {
        o.upstreams = {};
        writeFileSync(join(o.root as string, "package.json"), '{"version":"01.2.3"}');
      },
      'upstreams must name exactly sf2e-schema, got ""',
    ],
    [
      "version, base",
      (o) => {
        o.pagesBase = "/a b";
        writeFileSync(join(o.root as string, "package.json"), '{"version":"01.2.3"}');
      },
      'package.json version must be X.Y.Z, got "01.2.3"',
    ],
    [
      "base, data URL",
      (o) => {
        o.pagesBase = "/a b";
        o.env = { ...o.env, SF2E_DATA_URL: "http://example.org" };
      },
      baseMessage("/a b"),
    ],
    [
      "data URL, repository",
      (o) =>
        void (o.env = {
          ...o.env,
          SF2E_DATA_URL: "http://example.org",
          GITHUB_REPOSITORY: "a/b/c",
        }),
      dataUrlMessage("http://example.org"),
    ],
    [
      "repository, out",
      (o) => {
        o.env = { ...o.env, GITHUB_REPOSITORY: "a/b/c" };
        o.out = o.root as string;
      },
      'GITHUB_REPOSITORY must be owner/name, got "a/b/c"',
    ],
    [
      "out not empty, out in the build",
      (o) => {
        o.out = join(o.root as string, "apps", "web", "build");
        mkdirSync(o.out, { recursive: true });
        writeFileSync(join(o.out, "old.txt"), "old");
      },
      "",
    ],
  ];

  it.each(PAIRS)(
    "[RELEASE-008] with an invalid %s, fails on the earlier check",
    (_name, change, message) => {
      const bin = stub();
      const o = options(bin);
      change(o);
      expect(() => buildSite(o)).toThrow(new Error(message || notEmpty(o.out)));
      expect(pnpmCalls(bin)).toEqual([]);
    },
  );

  it("[RELEASE-008] checks the pages base as given on delta, before /delta is appended", () => {
    const bin = stub();
    const o: Options = {
      ...options(bin),
      channel: "delta",
      upstreams: DELTA_UPSTREAMS,
      pagesBase: "/a b",
    };
    expect(() => buildSite(o)).toThrow(new Error(baseMessage("/a b")));
    expect(pnpmCalls(bin)).toEqual([]);
  });

  it("[RELEASE-008] refuses a non-empty out, a file out and a symlinked out, and leaves each untouched", () => {
    const bin = stub();
    const base = tempDir("site-out-");
    const full = join(base, "full");
    mkdirSync(full);
    writeFileSync(join(full, "old.txt"), "old");
    const file = join(base, "file");
    writeFileSync(file, "keep");
    const target = join(base, "target");
    mkdirSync(target);
    const link = join(base, "link");
    symlinkSync(target, link);
    const dangling = join(base, "dangling");
    symlinkSync(join(base, "nowhere"), dangling);
    const rows: [string, string][] = [
      [full, notEmpty(full)],
      [file, notEmpty(file)],
      [link, isLink(link)],
      [dangling, isLink(dangling)],
    ];
    for (const [out, message] of rows) {
      expect(() => buildSite({ ...options(bin), out }), out).toThrow(new Error(message));
    }
    expect(tree(full)).toEqual({ "old.txt": "old" });
    expect(readFileSync(file, "utf8")).toBe("keep");
    expect(readdirSync(target)).toEqual([]);
    expect(existsSync(join(base, "nowhere"))).toBe(false);
    expect(pnpmCalls(bin)).toEqual([]);
  });

  it.each([
    ["equal to", (root: string) => join(root, "apps", "web", "build")],
    ["inside", (root: string) => join(root, "apps", "web", "build", "x")],
    ["containing", (root: string) => join(root, "apps", "web")],
    ["containing, with apps absent", (root: string) => join(root, "apps")],
    ["relative and equal to", () => "apps/web/build"],
    ["relative and dotted inside", () => "apps/x/../web/build/./y"],
    ["hostile and inside", () => `apps/web/build/${HOSTILE}`],
  ])("[RELEASE-008] refuses an out %s apps/web/build", (_name, outOf) => {
    const bin = stub();
    const o = options(bin);
    const out = outOf(o.root as string);
    expect(() => buildSite({ ...o, out })).toThrow(new Error(inBuild(out)));
    expect(existsSync(join(o.root as string, "apps"))).toBe(false);
    expect(pnpmCalls(bin)).toEqual([]);
  });

  it("[RELEASE-008] allows an out beside apps/web/build", () => {
    const o = options(stub());
    const out = join(o.root as string, "apps", "web", "build-site");
    buildSite({ ...o, out });
    expect(Object.keys(tree(out)).sort()).toEqual(["_app/app.js", "index.html", "version.json"]);
  });

  it.each([
    ["fail", "pnpm --filter @telescope/web build failed"],
    ["no-index", "apps/web/build has no index.html"],
    ["link", linkInBuild(`_app/${LINK}`)],
    ["root-link", linkInBuild(".")],
  ])("[RELEASE-008] with a %s build, fails and leaves out untouched", (mode, message) => {
    const bin = stub(mode);
    const o = { ...options(bin), out: tempDir("site-out-") };
    expect(() => buildSite(o)).toThrow(new Error(message));
    expect(readdirSync(o.out)).toEqual([]);
    expect(pnpmCalls(bin)).toHaveLength(1);
  });
});

/** The message `JSON.parse(text)` throws. */
function parseError(text: string): string {
  try {
    JSON.parse(text);
  } catch (e) {
    return (e as Error).message;
  }
  throw new Error(`${text} parsed`);
}

/** Runs `script` in `cwd` with the stub `pnpm` in `bin` first on PATH, plus `vars`. */
function run(
  script: string,
  args: string[],
  cwd: string,
  bin: string,
  vars: Record<string, string> = {},
) {
  return spawnSync(process.execPath, ["--no-env-file", script, ...args], {
    cwd,
    env: testEnv({ PATH: `${bin}${delimiter}${PATH}`, HOME: tempDir("site-home-"), ...vars }),
    encoding: "utf8",
    timeout: 20000,
  });
}

function upstreamsFile(value: unknown = DELTA_UPSTREAMS): string {
  const file = join(tempDir("site-up-"), "upstreams.json");
  writeFileSync(file, JSON.stringify(value));
  return file;
}

const SCRIPT = join(repoRoot, "scripts", "build-site.mjs");

describe("build-site.mjs [RELEASE-008]", () => {
  const args = (out: string, file = upstreamsFile()) => [
    "--channel",
    "delta",
    "--commit",
    SHA,
    "--upstreams",
    file,
    "--base-path",
    "/telescope",
    "--out",
    out,
  ];

  it("[RELEASE-008] runs pnpm in the root with exactly PATH, HOME, BASE_PATH and the set build inputs", () => {
    const bin = stub();
    const root = fakeRoot();
    const out = join(tempDir("site-out-"), "site");
    const home = tempDir("site-home-");
    const vars = {
      HOME: home,
      PNPM_HOME: "/pnpm/home",
      SF2E_DATA_URL: "https://example.org/data",
      GITHUB_REPOSITORY: "acme/scope",
      SECRET: "s",
    };
    const r = run(SCRIPT, args(out), root, bin, vars);
    expect(r).toMatchObject({ status: 0, stdout: "", stderr: "pnpm output\n" });
    expect(pnpmCalls(bin)).toEqual([
      {
        argv: BUILD,
        cwd: realpathSync(root),
        env: {
          PATH: `${bin}${delimiter}${PATH}`,
          HOME: home,
          BASE_PATH: "/telescope/delta",
          PNPM_HOME: "/pnpm/home",
          SF2E_DATA_URL: "https://example.org/data",
          GITHUB_REPOSITORY: "acme/scope",
        },
      },
    ]);
    expect(tree(out)).toEqual({
      "index.html": "<!doctype html>/telescope/delta",
      "_app/app.js": "app",
      "version.json": versionJson("delta", DELTA_UPSTREAMS),
    });
  });

  it("[RELEASE-008] passes pnpm only PATH, HOME and BASE_PATH when no build input is set", () => {
    const bin = stub();
    const out = join(tempDir("site-out-"), "site");
    const r = run(SCRIPT, args(out), fakeRoot(), bin, { SECRET: "s" });
    expect(r).toMatchObject({ status: 0, stdout: "", stderr: "pnpm output\n" });
    expect(pnpmCalls(bin).map((c) => Object.keys(c.env).sort())).toEqual([
      ["BASE_PATH", "HOME", "PATH"],
    ]);
  });

  it.each([
    [
      "an invalid channel before a missing upstreams file",
      (out: string) => ["--channel", "beta", ...args(out, "/nowhere/upstreams.json").slice(2)],
      'unknown channel "beta"',
    ],
    [
      "an invalid commit before a missing upstreams file",
      (out: string) => [
        ...args(out, "/nowhere/upstreams.json").slice(0, 3),
        "abc",
        ...args(out, "/nowhere/upstreams.json").slice(4),
      ],
      'commit must be 40 lowercase hex characters, got "abc"',
    ],
    [
      "a missing upstreams file",
      (out: string) => args(out, "/nowhere/upstreams.json"),
      `cannot read upstreams file "/nowhere/upstreams.json": ${escapeForLog("ENOENT: no such file or directory, open '/nowhere/upstreams.json'")}`,
    ],
    [
      "an upstreams file that is not JSON",
      (out: string) => {
        const file = join(tempDir("site-up-"), "upstreams.json");
        writeFileSync(file, "{ nope");
        return args(out, file);
      },
      `upstreams file is not valid JSON: ${escapeForLog(parseError("{ nope"))}`,
    ],
    [
      "a missing --base-path",
      (out: string) => args(out).filter((_, i) => i !== 6 && i !== 7),
      "missing --base-path",
    ],
  ])("[RELEASE-008] fails on %s, writing nothing", (_name, argsOf, message) => {
    const bin = stub();
    const out = join(tempDir("site-out-"), "site");
    const r = run(SCRIPT, argsOf(out), fakeRoot(), bin);
    expect(r).toMatchObject({ status: 1, stdout: "", stderr: `build-site: ${message}\n` });
    expect(existsSync(out)).toBe(false);
    expect(pnpmCalls(bin)).toEqual([]);
  });
});

/** The name of a copy's directory: it ends up in a missing module's message. */
const NAME = `${HOSTILE}\u2028\u2029\u007f`;
const SCRIPTS = ["build-site.mjs", "cli.mjs", "release.mjs", "upstream-request.mjs"];
const APP_MODULES = ["apps/web/base-path.ts", "apps/web/csp.ts", "apps/web/repository.ts"];

/** A copy of `files` (paths relative to the repository) in a directory named NAME, with a root package.json. */
function copy(files: string[]): string {
  const dir = join(tempDir("site-copy-"), NAME);
  for (const f of files) {
    mkdirSync(join(dir, f, ".."), { recursive: true });
    copyFileSync(join(repoRoot, f), join(dir, f));
  }
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify({ name: "x", version: "1.2.3", type: "module" }),
  );
  return dir;
}

/** The run failed with `build-site: ` and one escaped line, whose message it returns. */
function oneEscapedLine(r: { status: number | null; stdout: string; stderr: string }): string {
  const prefix = "build-site: ";
  expect(r.status, r.stderr).toBe(1);
  expect(r.stdout).toBe("");
  expect(r.stderr.startsWith(prefix), r.stderr).toBe(true);
  expect(r.stderr.endsWith("\n"), r.stderr).toBe(true);
  const quoted = r.stderr.slice(prefix.length, -1);
  expect(quoted).not.toContain("\n");
  const message = JSON.parse(quoted) as string;
  expect(quoted).toBe(escapeForLog(message));
  for (const line of r.stderr.split("\n")) expect(line.startsWith("::"), line).toBe(false);
  expect(r.stderr).not.toContain("##[");
  return message;
}

describe("build-site.mjs modules [RELEASE-008] [RELEASE-009]", () => {
  const scriptFiles = SCRIPTS.map((f) => `scripts/${f}`);
  const cliArgs = (dir: string) => [
    "--channel",
    "semver",
    "--commit",
    SHA,
    "--upstreams",
    upstreamsFile(SEMVER_UPSTREAMS),
    "--base-path",
    "",
    "--out",
    join(dir, "_site"),
  ];

  it("[RELEASE-008] imports apps/web/base-path.ts, csp.ts and repository.ts under plain node", () => {
    const dir = copy([...scriptFiles, ...APP_MODULES]);
    const bin = stub();
    const r = run(join(dir, "scripts", "build-site.mjs"), cliArgs(dir), dir, bin, {
      SF2E_DATA_URL: "https://example.org",
      GITHUB_REPOSITORY: "acme/scope",
    });
    expect(r).toMatchObject({ status: 0, stdout: "", stderr: "pnpm output\n" });
    expect(Object.keys(tree(join(dir, "_site"))).sort()).toEqual([
      "_app/app.js",
      "index.html",
      "version.json",
    ]);
  });

  it.each(APP_MODULES)(
    "[RELEASE-008] without %s, prints the missing module as one escaped line and fails",
    (missing) => {
      const dir = copy([...scriptFiles, ...APP_MODULES.filter((f) => f !== missing)]);
      const bin = stub();
      const message = oneEscapedLine(
        run(join(dir, "scripts", "build-site.mjs"), cliArgs(dir), dir, bin),
      );
      expect(message).toContain(join(NAME, missing));
      expect(pnpmCalls(bin)).toEqual([]);
      expect(existsSync(join(dir, "_site"))).toBe(false);
    },
  );
});
