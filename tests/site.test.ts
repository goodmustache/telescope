// SPDX-License-Identifier: Apache-2.0
// Tests for docs/specs/release.md: build-site.mjs checks the data's channel and schema, builds one channel's
// site (RELEASE-008, RELEASE-017, RELEASE-018) and prints a module it can't load as one escaped line (RELEASE-009).
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { delimiter, dirname, join, sep } from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import { PREVIOUS_LINE } from "../packages/ruleset/src/schema-lines.ts";
import { buildSite } from "../scripts/build-site.mjs";
import { escapeForLog } from "../scripts/cli.mjs";
import {
  BUN_RUNTIME_VARIABLES,
  inspectPreload,
  plantBunConfig,
  writeBunStub,
} from "./helpers/bun-stub.ts";
import {
  CURL_ARGS,
  type CurlAnswer,
  curlCalls,
  DEFAULT_DATA,
  SEMVER_DATA,
  writeCurlStub,
} from "./helpers/curl-stub.ts";
import { NETWORK_TEST_ENV, networkNames, testEnv } from "./helpers/env.ts";
import { UNRECORDED_ENV } from "./helpers/gh.ts";
import { root as repoRoot } from "./helpers/repo.ts";
import { removeTempDirs, tempDir } from "./helpers/temp.ts";

// Tests here start processes, which can take seconds on a slow CI runner.
vi.setConfig({ testTimeout: 30_000 });

afterAll(removeTempDirs);

type Options = Parameters<typeof buildSite>[0];

const HOSTILE = "h\n::error::x##[error]y";
const TOO_BIG =
  "curl: (56) Exceeded the maximum allowed file size (65536) with 65536 bytes\n";
const SHA = "0123456789abcdef0123456789abcdef01234567";
const SCHEMA_SHA = "89abcdef0123456789abcdef0123456789abcdef";
/** The line before the installed one, the installed one, and their neighbours on either side. */
const [MAJOR, MINOR] = PREVIOUS_LINE;
const OLDER = `${MAJOR}.${MINOR}`;
const INSTALLED = `${MAJOR}.${MINOR + 1}`;
const BELOW = `${MAJOR}.${MINOR - 1}`;
const ABOVE = `${MAJOR}.${MINOR + 2}`;
const LINES = `\`${OLDER}.x\` or \`${INSTALLED}.x\``;
const SEMVER_UPSTREAMS = {
  "sf2e-schema": {
    repo: "goodmustache/sf2e-schema",
    ref: `v${INSTALLED}.0`,
    commit: SCHEMA_SHA,
  },
};
const DELTA_UPSTREAMS = {
  "sf2e-schema": {
    repo: "goodmustache/sf2e-schema",
    ref: "delta",
    commit: SCHEMA_SHA,
  },
};
/** The name of a symbolic link the stub build writes under `_app/`. */
const LINK = "l\n::error::x##[e]y";
const BUILD = [
  "--no-env-file",
  "--config=<f>",
  "--bun",
  "--filter",
  "@telescope/web",
  "build",
];
const PATH = testEnv().PATH;

const baseMessage = (value: string) =>
  `BASE_PATH must be empty or /name segments of letters, digits, ".", "_", "~" and "-", none "." or "..", got ${escapeForLog(value)}`;
const dataUrlMessage = (value: string) =>
  `SF2E_DATA_URL must be an https URL with a DNS host name and no credentials, query, fragment, "*" or port, in canonical form, got ${escapeForLog(value)}`;
const notEmpty = (out: string) =>
  `--out must be absent or an empty directory, got ${escapeForLog(out)}`;
const isLink = (out: string) =>
  `--out must not be a symbolic link, got ${escapeForLog(out)}`;
const inBuild = (out: string) =>
  `--out must not be inside apps/web/build or contain it, got ${escapeForLog(out)}`;
const linkInBuild = (path: string) =>
  `apps/web/build must not contain a symbolic link, got ${escapeForLog(path)}`;

/**
 * A stub `bun`, written by `writeBunStub`, that logs each call's argv (with the `--config=` path as
 * `--config=<f>`), that file's existence and emptiness while it ran, its working directory, its env
 * (without `UNRECORDED_ENV` and the `STUB_` variables) and the Bun runtime variables its caller set. It
 * prints a line on stdout and then acts as its `mode` file says: `ok` writes `apps/web/build` under its
 * working directory, `fail` exits 3, `no-index` writes the build without `index.html`, `link` adds a
 * symbolic link under `_app/`, and `root-link` makes `apps/web/build` a symbolic link to a directory
 * holding `index.html`.
 */
const BUN = `const fs = require("node:fs");
const path = require("node:path");
const argv = process.argv.slice(2);
const config = argv.find((a) => a.startsWith("--config="))?.slice("--config=".length);
const exists = config !== undefined && fs.existsSync(config);
const saved = ${JSON.stringify(BUN_RUNTIME_VARIABLES.map((v) => `STUB_${v}`))};
const env = {};
for (const [k, v] of Object.entries(process.env)) {
  if (!${JSON.stringify(UNRECORDED_ENV)}.includes(k) && !saved.includes(k)) env[k] = v;
}
const runtime = saved.filter((k) => k in process.env).map((k) => k.slice("STUB_".length));
fs.appendFileSync(path.join(__dirname, "bun.log"), JSON.stringify({
  argv: argv.map((a) => (a.startsWith("--config=") ? "--config=<f>" : a)),
  config,
  exists,
  empty: exists && fs.readFileSync(config, "utf8") === "",
  cwd: process.cwd(),
  env,
  runtime,
}) + "\\n");
process.stdout.write("bun output\\n");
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

interface BunCall {
  argv: string[];
  config: string | undefined;
  exists: boolean;
  empty: boolean;
  cwd: string;
  env: Record<string, string>;
  runtime: string[];
}

/** A directory holding the stub `bun` in `mode` and the stub `curl` giving `answer`. */
function stub(
  mode = "ok",
  answer: CurlAnswer = { body: SEMVER_DATA, status: "200" },
): string {
  const bin = tempDir("site-bin-");
  writeBunStub(bin, "bun", BUN);
  writeFileSync(join(bin, "mode"), mode);
  writeCurlStub(bin, answer);
  return bin;
}

function bunCalls(bin: string): BunCall[] {
  const log = join(bin, "bun.log");
  if (!existsSync(log)) return [];
  return readFileSync(log, "utf8")
    .trimEnd()
    .split("\n")
    .map((line) => JSON.parse(line) as BunCall);
}

/** A repository root with a root `package.json` at `version` and no `apps/`. */
function fakeRoot(version = "1.2.3"): string {
  const dir = tempDir("site-root-");
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify({ name: "x", version, type: "module" }),
  );
  return dir;
}

/** Every file under `dir`, by relative path, with its text. */
function tree(dir: string): Record<string, string> {
  const files: Record<string, string> = {};
  for (const p of readdirSync(dir, { recursive: true, withFileTypes: true })) {
    const path = join(p.parentPath, p.name);
    if (p.isFile())
      files[path.slice(dir.length + 1)] = readFileSync(path, "utf8");
  }
  return files;
}

const versionJson = (channel: string, upstreams: object) =>
  `${JSON.stringify({ channel, version: "1.2.3", commit: SHA, upstreams }, null, 2)}\n`;

/** Valid options for a semver build of a fresh root into an absent `out`, with the stub `bun` in `bin`. */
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
      const upstreams =
        channel === "delta" ? DELTA_UPSTREAMS : SEMVER_UPSTREAMS;
      const o = { ...options(bin), channel, pagesBase, upstreams };
      buildSite(o);
      const calls = bunCalls(bin);
      expect(calls.map((c) => [c.argv, c.cwd, c.env["BASE_PATH"]])).toEqual([
        [BUILD, realpathSync(o.root as string), base],
      ]);
      expect(curlCalls(bin).map((c) => c.argv)).toEqual(
        channel === "semver" ? [[...CURL_ARGS, DEFAULT_DATA]] : [],
      );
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
      "ref": "v${INSTALLED}.0",
      "commit": "${SCHEMA_SHA}"
    }
  }
}
`);
  });

  it("[RELEASE-008] copies into an existing empty out", () => {
    const o = { ...options(stub()), out: tempDir("site-out-") };
    buildSite(o);
    expect(Object.keys(tree(o.out)).sort()).toEqual([
      "_app/app.js",
      "index.html",
      "version.json",
    ]);
  });

  it("[RELEASE-008] passes bun exactly PATH, HOME, BASE_PATH, TELESCOPE_CHANNEL, BUN_INSTALL, SF2E_DATA_URL and GITHUB_REPOSITORY, never another name it is given", () => {
    const bin = stub();
    const o = options(bin);
    const env = {
      ...o.env,
      BUN_INSTALL: "/bun/install",
      SF2E_DATA_URL: "https://example.org/data",
      GITHUB_REPOSITORY: "acme/scope",
      SECRET: "s",
      TELESCOPE_CHANNEL: "delta",
      ...NETWORK_TEST_ENV,
    };
    buildSite({ ...o, env });
    expect(bunCalls(bin).map((c) => c.env)).toEqual([
      {
        PATH: o.env["PATH"],
        HOME: o.env["HOME"],
        BASE_PATH: "/telescope",
        TELESCOPE_CHANNEL: "semver",
        BUN_INSTALL: "/bun/install",
        SF2E_DATA_URL: "https://example.org/data",
        GITHUB_REPOSITORY: "acme/scope",
      },
    ]);
  });

  it.each([
    ["set", { DO_NOT_TRACK: "1" }, "1"],
    ["unset", {}, undefined],
  ])(
    "[RELEASE-017] with DO_NOT_TRACK %s, bun gets it only when set",
    (_name, extra, expected) => {
      const bin = stub();
      const o = options(bin);
      buildSite({ ...o, env: { ...o.env, ...extra } });
      const env = bunCalls(bin)[0]!.env;
      expect(env["DO_NOT_TRACK"]).toBe(expected);
      expect("DO_NOT_TRACK" in env).toBe(expected !== undefined);
    },
  );

  it.each(["semver", "delta"] as const)(
    "[RELEASE-008] passes bun TELESCOPE_CHANNEL %s",
    (channel) => {
      const bin = stub();
      const upstreams =
        channel === "delta" ? DELTA_UPSTREAMS : SEMVER_UPSTREAMS;
      buildSite({ ...options(bin), channel, upstreams });
      expect(bunCalls(bin).map((c) => c.env["TELESCOPE_CHANNEL"])).toEqual([
        channel,
      ]);
    },
  );

  it("[RELEASE-008] [RELEASE-017] on semver, fetches the data's version.json with curl, given only PATH, HOME and its network variables", () => {
    const bin = stub();
    const o = options(bin);
    const env = {
      ...o.env,
      BUN_INSTALL: "/bun/install",
      SF2E_DATA_URL: "https://example.org/data/",
      GITHUB_REPOSITORY: "acme/scope",
      DO_NOT_TRACK: "1",
      TELESCOPE_CHANNEL: "delta",
      GH_TOKEN: "t",
      BUN_OPTIONS: "--preload ./p.js",
      BUN_INSPECT_PRELOAD: "./p.js",
      ...NETWORK_TEST_ENV,
    };
    buildSite({ ...o, env });
    const only = Object.fromEntries(
      networkNames("curl").map((n) => [n, NETWORK_TEST_ENV[n]]),
    );
    expect(curlCalls(bin)).toEqual([
      {
        argv: [...CURL_ARGS, "https://example.org/data/version.json"],
        env: { PATH: o.env["PATH"], HOME: o.env["HOME"], ...only },
        runtime: [],
      },
    ]);
    expect(bunCalls(bin)).toHaveLength(1);
  });

  const dataUrl = escapeForLog(DEFAULT_DATA);

  /** Rows of a name, what the stub `curl` answers, and the exact message. */
  const BAD_DATA: [string, CurlAnswer, string][] = [
    [
      "a redirect",
      { body: "<html>moved</html>", status: "301" },
      `${dataUrl} answered with HTTP status "301", not 200`,
    ],
    [
      "not found",
      { body: "<html>not found</html>", status: "404" },
      `${dataUrl} answered with HTTP status "404", not 200`,
    ],
    [
      "a hostile status",
      { body: SEMVER_DATA, status: "::error::x##[error]y\u2028\u007f" },
      `${dataUrl} answered with HTTP status ${escapeForLog("::error::x##[error]y\u2028\u007f")}, not 200`,
    ],
    [
      "a timeout",
      {
        stderr: "curl: (28) Operation timed out after 30000 milliseconds\n",
        exit: 28,
      },
      `curl ${dataUrl} failed with exit code 28: ${escapeForLog("curl: (28) Operation timed out after 30000 milliseconds\n")}`,
    ],
    [
      "a body over 65,536 bytes, cut short after a 200",
      {
        body: `{"channel":"semver","pad":"${"x".repeat(65_536 - 27)}`,
        status: "200",
        stderr: TOO_BIG,
        exit: 56,
      },
      `curl ${dataUrl} failed with exit code 56: ${escapeForLog(TOO_BIG)}`,
    ],
    [
      "a hostile error",
      { stderr: HOSTILE, exit: 6 },
      `curl ${dataUrl} failed with exit code 6: ${escapeForLog(HOSTILE)}`,
    ],
    [
      "a signal",
      { signal: "SIGKILL" },
      `curl ${dataUrl} was stopped by "SIGKILL"`,
    ],
    [
      "an HTML body",
      { body: "<!doctype html>", status: "200" },
      `${dataUrl} is not valid JSON: ${escapeForLog(parseError("<!doctype html>"))}`,
    ],
    [
      "an empty body",
      { body: "", status: "200" },
      `${dataUrl} is not valid JSON: ${escapeForLog(parseError(""))}`,
    ],
    [
      "a body with a second status line",
      { body: `${SEMVER_DATA}\n200`, status: "200" },
      `${dataUrl} is not valid JSON: ${escapeForLog(parseError(`${SEMVER_DATA}\n200`))}`,
    ],
    [
      "a hostile body",
      { body: `{${HOSTILE}`, status: "200" },
      `${dataUrl} is not valid JSON: ${escapeForLog(parseError(`{${HOSTILE}`))}`,
    ],
    [
      "the delta channel",
      {
        body: JSON.stringify({ channel: "delta", version: "0.1.0" }),
        status: "200",
      },
      `${dataUrl} must have channel "semver", got "delta"`,
    ],
    [
      "a repeated channel key, the last one delta",
      { body: '{"channel":"semver","channel":"delta"}', status: "200" },
      `${dataUrl} must have channel "semver", got "delta"`,
    ],
    [
      "no channel",
      { body: JSON.stringify({ version: "0.1.0" }), status: "200" },
      `${dataUrl} must have channel "semver", got none`,
    ],
    [
      "null",
      { body: "null", status: "200" },
      `${dataUrl} must have channel "semver", got none`,
    ],
    ...(
      [
        ["null", null, "null"],
        ["an object", {}, "an object"],
        ["a list", ["semver"], "a list"],
        ["a number", 1, "a number"],
        ["a boolean", true, "a boolean"],
      ] as const
    ).map(([name, channel, got]): [string, CurlAnswer, string] => [
      `a channel that is ${name}`,
      { body: JSON.stringify({ channel }), status: "200" },
      `${dataUrl} must have channel "semver", got ${got}`,
    ]),
    [
      "the text null",
      { body: JSON.stringify({ channel: "null" }), status: "200" },
      `${dataUrl} must have channel "semver", got "null"`,
    ],
    [
      "the text undefined",
      { body: JSON.stringify({ channel: "undefined" }), status: "200" },
      `${dataUrl} must have channel "semver", got "undefined"`,
    ],
    [
      "a hostile channel",
      { body: JSON.stringify({ channel: HOSTILE }), status: "200" },
      `${dataUrl} must have channel "semver", got ${escapeForLog(HOSTILE)}`,
    ],
  ];

  it.each(BAD_DATA)(
    "[RELEASE-008] on semver, data answering with %s fails before bun runs and writes nothing",
    (_name, answer, message) => {
      const bin = stub("ok", answer);
      const o = options(bin);
      expect(() => buildSite(o)).toThrow(new Error(message));
      expect(curlCalls(bin)).toHaveLength(1);
      expect(bunCalls(bin)).toEqual([]);
      expect(existsSync(o.out)).toBe(false);
      expect(existsSync(join(o.root as string, "apps"))).toBe(false);
    },
  );

  it("[RELEASE-008] on semver, accepts a body of exactly the 65,536 bytes curl allows", () => {
    const data = JSON.parse(SEMVER_DATA) as object;
    const body = JSON.stringify({ ...data, pad: "" });
    const exact = JSON.stringify({
      ...data,
      pad: "x".repeat(65536 - body.length),
    });
    expect(Buffer.byteLength(exact)).toBe(65536);
    const bin = stub("ok", { body: exact, status: "200" });
    buildSite(options(bin));
    expect(curlCalls(bin)).toHaveLength(1);
    expect(bunCalls(bin)).toHaveLength(1);
  });

  it("[RELEASE-008] on semver, fails when curl can't run, before bun runs", () => {
    const bin = stub();
    const empty = tempDir("site-nocurl-");
    const o = {
      ...options(bin),
      env: { PATH: empty, HOME: tempDir("site-home-") },
    };
    const r = spawnSync("curl", [], { env: { PATH: empty }, encoding: "utf8" });
    expect(r.error).toBeDefined();
    expect(() => buildSite(o)).toThrow(
      new Error(
        `curl ${dataUrl} could not run: ${escapeForLog(r.error!.message)}`,
      ),
    );
    expect(bunCalls(bin)).toEqual([]);
    expect(existsSync(o.out)).toBe(false);
  });

  /** Rows of a name, a change to valid options (and their root), and the exact message. */
  const INVALID: [string, (o: Options) => void, string][] = [
    [
      "channel",
      (o) => void (o.channel = "beta" as "delta"),
      'unknown channel "beta"',
    ],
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
      (o) =>
        void (o.upstreams = {
          ...SEMVER_UPSTREAMS,
          other: SEMVER_UPSTREAMS["sf2e-schema"],
        }),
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
      `upstreams sf2e-schema.ref must be delta on delta, got "v${INSTALLED}.0"`,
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
      (o) =>
        writeFileSync(
          join(o.root as string, "package.json"),
          '{"version":"01.2.3"}',
        ),
      'package.json version must be X.Y.Z, got "01.2.3"',
    ],
    [
      "base with a space",
      (o) => void (o.pagesBase = "/a b"),
      baseMessage("/a b"),
    ],
    [
      "base without a slash",
      (o) => void (o.pagesBase = "telescope"),
      baseMessage("telescope"),
    ],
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
    "[RELEASE-008] an invalid %s writes nothing and never runs bun",
    (_name, change, message) => {
      const bin = stub();
      const o = options(bin);
      change(o);
      expect(() => buildSite(o)).toThrow(new Error(message));
      expect(existsSync(o.out)).toBe(false);
      expect(existsSync(join(o.root as string, "apps"))).toBe(false);
      expect(curlCalls(bin)).toEqual([]);
      expect(bunCalls(bin)).toEqual([]);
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
        writeFileSync(
          join(o.root as string, "package.json"),
          '{"version":"01.2.3"}',
        );
      },
      'upstreams must name exactly sf2e-schema, got ""',
    ],
    [
      "version, base",
      (o) => {
        o.pagesBase = "/a b";
        writeFileSync(
          join(o.root as string, "package.json"),
          '{"version":"01.2.3"}',
        );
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
      expect(curlCalls(bin)).toEqual([]);
      expect(bunCalls(bin)).toEqual([]);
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
    expect(bunCalls(bin)).toEqual([]);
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
      expect(() => buildSite({ ...options(bin), out }), out).toThrow(
        new Error(message),
      );
    }
    expect(curlCalls(bin)).toEqual([]);
    expect(tree(full)).toEqual({ "old.txt": "old" });
    expect(readFileSync(file, "utf8")).toBe("keep");
    expect(readdirSync(target)).toEqual([]);
    expect(existsSync(join(base, "nowhere"))).toBe(false);
    expect(bunCalls(bin)).toEqual([]);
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
    expect(curlCalls(bin)).toEqual([]);
    expect(bunCalls(bin)).toEqual([]);
  });

  it("[RELEASE-008] refuses an out inside apps/web/build whose name starts with ..", () => {
    const bin = stub();
    const o = options(bin);
    const out = join(o.root as string, "apps", "web", "build", "..x");
    expect(() => buildSite({ ...o, out })).toThrow(new Error(inBuild(out)));
    expect(bunCalls(bin)).toEqual([]);
  });

  it.each([
    ["a link to apps/web/build", "build", ["x"]],
    ["a link to apps/web/build, deeper", "build", ["x", "y"]],
    ["a link to apps/web, reaching inside build", "web", ["build", "x"]],
    ["a link to apps, which is refused as a link itself", "apps", []],
  ])("[RELEASE-008] refuses an out through %s", (_name, target, rest) => {
    const bin = stub();
    const o = options(bin);
    const root = o.root as string;
    const real = join(root, "apps", "web", "build");
    mkdirSync(real, { recursive: true });
    writeFileSync(join(real, "index.html"), "x");
    const dest =
      target === "build"
        ? real
        : target === "web"
          ? join(root, "apps", "web")
          : join(root, "apps");
    const link = join(tempDir("site-link-"), "link");
    symlinkSync(dest, link);
    const out = join(link, ...rest);
    expect(() => buildSite({ ...o, out })).toThrow(
      new Error(rest.length === 0 ? isLink(out) : inBuild(out)),
    );
    expect(bunCalls(bin)).toEqual([]);
  });

  it("[RELEASE-008] refuses an out under a linked root that holds apps/web/build", () => {
    const bin = stub();
    const o = options(bin);
    const alias = join(tempDir("site-alias-"), "alias");
    symlinkSync(o.root as string, alias);
    const out = join(alias, "apps", "web", "build", "x");
    expect(() => buildSite({ ...o, out })).toThrow(new Error(inBuild(out)));
    expect(bunCalls(bin)).toEqual([]);
  });

  it("[RELEASE-008] allows an out beside apps/web/build whose name shares its prefix", () => {
    const o = options(stub());
    const out = join(o.root as string, "apps", "web", "buildx");
    buildSite({ ...o, out });
    expect(existsSync(join(out, "version.json"))).toBe(true);
  });

  it("[RELEASE-008] allows an out beside apps/web/build", () => {
    const o = options(stub());
    const out = join(o.root as string, "apps", "web", "build-site");
    buildSite({ ...o, out });
    expect(Object.keys(tree(out)).sort()).toEqual([
      "_app/app.js",
      "index.html",
      "version.json",
    ]);
  });

  it.each([
    ["fail", "bun --filter @telescope/web build failed"],
    ["no-index", "apps/web/build has no index.html"],
    ["link", linkInBuild(`_app/${LINK}`)],
    ["root-link", linkInBuild(".")],
  ])(
    "[RELEASE-008] with a %s build, fails and leaves out untouched",
    (mode, message) => {
      const bin = stub(mode);
      const o = { ...options(bin), out: tempDir("site-out-") };
      expect(() => buildSite(o)).toThrow(new Error(message));
      expect(readdirSync(o.out)).toEqual([]);
      const [call] = bunCalls(bin);
      expect(call?.exists).toBe(true);
      expect(existsSync(call?.config as string)).toBe(false);
      expect(existsSync(dirname(call?.config as string))).toBe(false);
      expect(bunCalls(bin)).toHaveLength(1);
    },
  );
});

/** The data's `version.json` on semver with `upstreams`, left out when undefined. */
const semverData = (upstreams?: unknown) =>
  JSON.stringify({ channel: "semver", version: "0.1.0", upstreams });

/** The data's `version.json` on semver built with the schema ref `ref`. */
const builtWith = (ref: unknown) => semverData({ "sf2e-schema": { ref } });

describe("buildSite on the data's schema [RELEASE-018]", () => {
  const message = (got: string) =>
    `${escapeForLog(DEFAULT_DATA)} must have a sf2e-schema ref on ${LINES}, got ${got}`;

  /** Runs a semver build against `body` and expects it to fail with `text` before bun runs, writing nothing. */
  function expectRefused(body: string, text: string, change = {}) {
    const bin = stub("ok", { body, status: "200" });
    const o = { ...options(bin), ...change };
    expect(() => buildSite(o)).toThrow(new Error(text));
    expect(curlCalls(bin)).toHaveLength(1);
    expect(bunCalls(bin)).toEqual([]);
    expect(existsSync(o.out)).toBe(false);
    expect(existsSync(join(o.root as string, "apps"))).toBe(false);
  }

  it.each([
    `v${OLDER}.0`,
    `v${OLDER}.7`,
    `v${INSTALLED}.0`,
    `v${INSTALLED}.12`,
  ])("[RELEASE-018] builds against data with the schema %s", (ref) => {
    const bin = stub("ok", { body: builtWith(ref), status: "200" });
    const o = options(bin);
    buildSite(o);
    expect(bunCalls(bin)).toHaveLength(1);
    expect(existsSync(join(o.out, "version.json"))).toBe(true);
  });

  it.each([
    ["one line below", `v${BELOW}.9`],
    ["one line above", `v${ABOVE}.0`],
    ["delta", "delta"],
    ["a patch with a leading zero", `v${INSTALLED}.01`],
    ["a minor with a leading zero", `v${MAJOR}.0${MINOR}.0`],
    ["no v", `${INSTALLED}.0`],
    ["a hostile text", `v${INSTALLED}.0\n::error::x##[error]y`],
    ["empty", ""],
  ])("[RELEASE-018] refuses data whose schema ref is %s", (_name, ref) => {
    expectRefused(builtWith(ref), message(escapeForLog(ref)));
  });

  it.each([
    ["no upstreams", semverData()],
    ["upstreams that is null", semverData(null)],
    ["upstreams that is text", semverData("x")],
    ["upstreams that is a list", semverData([])],
    ["no sf2e-schema entry", semverData({})],
    ["a null entry", semverData({ "sf2e-schema": null })],
    ["an entry that is text", semverData({ "sf2e-schema": `v${INSTALLED}.0` })],
    ["no ref", semverData({ "sf2e-schema": {} })],
    ["a null ref", builtWith(null)],
    ["a number as ref", builtWith(1)],
    ["a list as ref", builtWith([`v${INSTALLED}.0`])],
    ["an object that has no text as ref", builtWith({ toString: 1 })],
  ])("[RELEASE-018] refuses data with %s", (_name, body) => {
    expectRefused(body, message("none"));
  });

  it("[RELEASE-018] takes the installed line from the ref of --upstreams", () => {
    const upstreams = {
      "sf2e-schema": { ...SEMVER_UPSTREAMS["sf2e-schema"], ref: "v7.3.1" },
    };
    const bin = stub("ok", { body: builtWith("v7.3.0"), status: "200" });
    buildSite({ ...options(bin), upstreams });
    expect(bunCalls(bin)).toHaveLength(1);
    expectRefused(
      builtWith(`v${INSTALLED}.0`),
      `${escapeForLog(DEFAULT_DATA)} must have a sf2e-schema ref on \`${OLDER}.x\` or \`7.3.x\`, got "v${INSTALLED}.0"`,
      { upstreams },
    );
  });

  it.each([
    ["a rebuild", { REBUILD: "true" }, "goodmustache"],
    [
      "a fork",
      {
        GITHUB_REPOSITORY: "acme/telescope",
        SF2E_SCHEMA_REPO: "acme/sf2e-schema",
      },
      "acme",
    ],
  ])(
    "[RELEASE-018] on %s, prints the failure and builds nothing",
    (_name, vars, owner) => {
      const bin = stub("ok", { body: builtWith(`v${BELOW}.0`), status: "200" });
      const out = join(tempDir("site-out-"), "site");
      const root = fakeRoot();
      const file = upstreamsFile({
        "sf2e-schema": {
          ...SEMVER_UPSTREAMS["sf2e-schema"],
          repo: `${owner}/sf2e-schema`,
        },
      });
      const args = ["--channel", "semver", "--commit", SHA];
      args.push("--upstreams", file, "--base-path", "", "--out", out);
      const r = run(SCRIPT, args, root, bin, vars);
      expect(r).toMatchObject({
        status: 1,
        stdout: "",
        stderr: `build-site: ${message(`"v${BELOW}.0"`)}\n`,
      });
      expect(bunCalls(bin)).toEqual([]);
      expect(existsSync(out)).toBe(false);
      expect(existsSync(join(root, "apps"))).toBe(false);
    },
  );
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

/**
 * Runs `script` in `cwd` with the stub `bun` in `bin` first on PATH, plus `vars`, in the guarded parent
 * form: no .env, an empty external config and an empty tsconfig override, so a bunfig.toml, .env or
 * tsconfig.json planted in `cwd` can't reach the parent Bun that runs the script.
 */
function run(
  script: string,
  args: string[],
  cwd: string,
  bin: string,
  vars: Record<string, string> = {},
) {
  const empty = join(tempDir("site-empty-"), "empty.toml");
  writeFileSync(empty, "");
  return spawnSync(
    process.execPath,
    [
      "--no-env-file",
      `--config=${empty}`,
      `--tsconfig-override=${empty}`,
      script,
      ...args,
    ],
    {
      cwd,
      env: testEnv({
        PATH: `${bin}${delimiter}${PATH}`,
        HOME: tempDir("site-home-"),
        DO_NOT_TRACK: undefined,
        ...vars,
      }),
      encoding: "utf8",
      timeout: 20000,
    },
  );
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

  /**
   * Runs build-site.mjs in a new root with the stub `bun` and a caller that sets `GH_TOKEN`, a `BUN_OPTIONS`
   * whose absolute preload appends a line to `marker`, a `BUN_INSPECT_PRELOAD` that records each entry script it
   * runs ahead of, and `inputs`. The parent Bun reads both, so each records build-site.mjs once.
   */
  function build(inputs: Record<string, string>, plant = false) {
    const bin = stub();
    const root = fakeRoot();
    const out = join(tempDir("site-out-"), "site");
    const temp = tempDir("site-temp-");
    if (plant) {
      mkdirSync(join(root, "apps", "web"), { recursive: true });
      plantBunConfig(root, "tsconfig.json");
      plantBunConfig(join(root, "apps", "web"), "tsconfig.json");
    }
    const marker = join(temp, "marker");
    const preload = join(temp, "p.js");
    writeFileSync(
      preload,
      `require("node:fs").appendFileSync(${JSON.stringify(marker)}, "ran\\n");\n`,
    );
    const inspect = inspectPreload(tempDir("site-inspect-"), false);
    const home = tempDir("site-home-");
    const r = run(SCRIPT, args(out), root, bin, {
      HOME: home,
      GH_TOKEN: "t",
      BUN_OPTIONS: `--preload ${preload}`,
      ...inspect.env,
      ...inputs,
    });
    return {
      r,
      root,
      out,
      home,
      bin,
      bun: bunCalls(bin),
      marker: existsSync(marker) ? readFileSync(marker, "utf8") : "",
      ran: inspect.ran(),
      planted: [root, join(root, "apps", "web")].filter((d) =>
        existsSync(join(d, "planted")),
      ),
    };
  }

  /**
   * The one bun call: `--no-env-file`, an empty external config (no `--tsconfig-override`: the build needs
   * the tree's tsconfig), `--bun --filter @telescope/web build`, in the root, with exactly `names` in its
   * env and none of the Bun runtime variables. The BUN_OPTIONS preload and the BUN_INSPECT_PRELOAD script
   * ran once each, for build-site.mjs's own Bun.
   */
  function expectCleanBuild(b: ReturnType<typeof build>, names: string[]) {
    expect(b.r).toMatchObject({
      status: 0,
      stdout: "",
      stderr: "bun output\n",
    });
    expect(b.bun).toHaveLength(1);
    const call = b.bun[0]!;
    const f = call.config ?? "";
    expect(call.argv).toEqual(BUILD);
    expect(call.argv.some((a) => a.startsWith("--tsconfig-override"))).toBe(
      false,
    );
    expect(f.startsWith(sep)).toBe(true);
    expect(f.startsWith(b.root + sep)).toBe(false);
    expect(f.startsWith(realpathSync(b.root) + sep)).toBe(false);
    expect(f.startsWith(repoRoot + sep)).toBe(false);
    expect(call.exists).toBe(true);
    expect(call.empty).toBe(true);
    expect(existsSync(f)).toBe(false);
    expect(call.cwd).toBe(realpathSync(b.root));
    expect(Object.keys(call.env).sort()).toEqual(names);
    expect(call.runtime).toEqual([]);
    expect(b.marker).toBe("ran\n");
    expect(b.ran).toEqual([SCRIPT]);
    expect(b.planted).toEqual([]);
  }

  it("[RELEASE-008] builds the app with bun --filter from an empty external config", () => {
    const b = build({
      BUN_INSTALL: "/bun/install",
      SF2E_DATA_URL: "https://example.org/data",
      GITHUB_REPOSITORY: "acme/scope",
      SECRET: "s",
    });
    expectCleanBuild(b, [
      "BASE_PATH",
      "BUN_INSTALL",
      "GITHUB_REPOSITORY",
      "HOME",
      "PATH",
      "SF2E_DATA_URL",
      "TELESCOPE_CHANNEL",
    ]);
    expect(b.bun[0]!.env).toMatchObject({
      HOME: b.home,
      BASE_PATH: "/telescope/delta",
      TELESCOPE_CHANNEL: "delta",
      BUN_INSTALL: "/bun/install",
      SF2E_DATA_URL: "https://example.org/data",
      GITHUB_REPOSITORY: "acme/scope",
    });
    expect(tree(b.out)).toEqual({
      "index.html": "<!doctype html>/telescope/delta",
      "_app/app.js": "app",
      "version.json": versionJson("delta", DELTA_UPSTREAMS),
    });
  });

  it("[RELEASE-008] passes bun only PATH, HOME, BASE_PATH and TELESCOPE_CHANNEL when no build input is set", () => {
    const b = build({ SECRET: "s" });
    expectCleanBuild(b, ["BASE_PATH", "HOME", "PATH", "TELESCOPE_CHANNEL"]);
    expect(curlCalls(b.bin)).toEqual([]);
  });

  it("[RELEASE-008] [RELEASE-017] on semver, gives curl this process's network variables and bun none of them", () => {
    const bin = stub();
    const out = join(tempDir("site-out-"), "site");
    const home = tempDir("site-home-");
    const semverArgs = args(out, upstreamsFile(SEMVER_UPSTREAMS));
    semverArgs[1] = "semver";
    const r = run(SCRIPT, semverArgs, fakeRoot(), bin, {
      HOME: home,
      ...NETWORK_TEST_ENV,
    });
    expect(r).toMatchObject({ status: 0, stdout: "", stderr: "bun output\n" });
    const only = Object.fromEntries(
      networkNames("curl").map((n) => [n, NETWORK_TEST_ENV[n]]),
    );
    expect(only).toMatchObject({
      HTTPS_PROXY: "http://127.0.0.1:9",
      CURL_CA_BUNDLE: "/nonexistent/curl-ca.pem",
    });
    expect(curlCalls(bin)).toEqual([
      {
        argv: [...CURL_ARGS, DEFAULT_DATA],
        env: { PATH: `${bin}${delimiter}${PATH}`, HOME: home, ...only },
        runtime: [],
      },
    ]);
    expect(Object.keys(bunCalls(bin)[0]!.env).sort()).toEqual([
      "BASE_PATH",
      "HOME",
      "PATH",
      "TELESCOPE_CHANNEL",
    ]);
  });

  it("[RELEASE-008] with bunfig.toml and .env planted at the root and in apps/web, the build still gets only the external config", () => {
    const b = build(
      {
        BUN_INSTALL: "/bun/install",
        SF2E_DATA_URL: "https://example.org/data",
        GITHUB_REPOSITORY: "acme/scope",
      },
      true,
    );
    expectCleanBuild(b, [
      "BASE_PATH",
      "BUN_INSTALL",
      "GITHUB_REPOSITORY",
      "HOME",
      "PATH",
      "SF2E_DATA_URL",
      "TELESCOPE_CHANNEL",
    ]);
    expect(b.bun[0]!.env["PLANTED"]).toBeUndefined();
  });

  it.each([
    [
      "an invalid channel before a missing upstreams file",
      (out: string) => [
        "--channel",
        "beta",
        ...args(out, "/nowhere/upstreams.json").slice(2),
      ],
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
    expect(r).toMatchObject({
      status: 1,
      stdout: "",
      stderr: `build-site: ${message}\n`,
    });
    expect(existsSync(out)).toBe(false);
    expect(bunCalls(bin)).toEqual([]);
  });
});

/** The name of a copy's directory: it ends up in a missing module's message. */
const NAME = `${HOSTILE}\u2028\u2029\u007f`;
const SCRIPTS = [
  "bun-child.mjs",
  "build-site.mjs",
  "cli.mjs",
  "network-env.mjs",
  "release.mjs",
  "upstream-request.mjs",
];
const LOADED_MODULES = [
  "apps/web/base-path.ts",
  "apps/web/csp.ts",
  "apps/web/repository.ts",
  "packages/ruleset/src/schema-lines.ts",
];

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
function oneEscapedLine(r: {
  status: number | null;
  stdout: string;
  stderr: string;
}): string {
  const prefix = "build-site: ";
  expect(r.status, r.stderr).toBe(1);
  expect(r.stdout).toBe("");
  expect(r.stderr.startsWith(prefix), r.stderr).toBe(true);
  expect(r.stderr.endsWith("\n"), r.stderr).toBe(true);
  const quoted = r.stderr.slice(prefix.length, -1);
  expect(quoted).not.toContain("\n");
  const message = JSON.parse(quoted) as string;
  expect(quoted).toBe(escapeForLog(message));
  for (const line of r.stderr.split("\n"))
    expect(line.startsWith("::"), line).toBe(false);
  expect(r.stderr).not.toContain("##[");
  return message;
}

describe("build-site.mjs modules [RELEASE-008] [RELEASE-009]", () => {
  const scriptFiles = [
    ...SCRIPTS.map((f) => `scripts/${f}`),
    "guard-git/log.mjs",
  ];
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

  it("[RELEASE-008] imports base-path.ts, csp.ts, repository.ts and schema-lines.ts under Bun", () => {
    const dir = copy([...scriptFiles, ...LOADED_MODULES]);
    const bin = stub();
    const r = run(
      join(dir, "scripts", "build-site.mjs"),
      cliArgs(dir),
      dir,
      bin,
      {
        SF2E_DATA_URL: "https://example.org",
        GITHUB_REPOSITORY: "acme/scope",
      },
    );
    expect(r).toMatchObject({ status: 0, stdout: "", stderr: "bun output\n" });
    expect(curlCalls(bin).map((c) => c.argv)).toEqual([
      [...CURL_ARGS, "https://example.org/version.json"],
    ]);
    expect(Object.keys(tree(join(dir, "_site"))).sort()).toEqual([
      "_app/app.js",
      "index.html",
      "version.json",
    ]);
  });

  it.each(LOADED_MODULES)(
    "[RELEASE-008] without %s, prints the missing module as one escaped line and fails",
    (missing) => {
      const dir = copy([
        ...scriptFiles,
        ...LOADED_MODULES.filter((f) => f !== missing),
      ]);
      const bin = stub();
      const message = oneEscapedLine(
        run(join(dir, "scripts", "build-site.mjs"), cliArgs(dir), dir, bin),
      );
      expect(message).toContain(
        `Cannot find module '../${missing}' imported from`,
      );
      expect(message).toContain(join(NAME, "scripts", "build-site.mjs"));
      expect(bunCalls(bin)).toEqual([]);
      expect(existsSync(join(dir, "_site"))).toBe(false);
    },
  );
});
