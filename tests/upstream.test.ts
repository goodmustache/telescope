// SPDX-License-Identifier: Apache-2.0
// Tests for the schema upstream's resolution and install in docs/specs/release.md (RELEASE-012 to RELEASE-014).
import { spawnSync } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, describe, expect, it, vi } from "vitest";
import { withEmptyBunConfig } from "../scripts/bun-child.mjs";
import { escapeForLog } from "../scripts/cli.mjs";
import { NETWORK_TEST_ENV, networkNames, testEnv } from "./helpers/env.ts";
import {
  assertLocked,
  bunInstallArgs,
  LOCK_WORKSPACES,
  packageJsonWithOverride,
  parseBunLock,
} from "../scripts/upstream.mjs";
import {
  committedLock,
  committedPackageJson,
  lockedSchemaObject,
  pinnedTag,
} from "./helpers/lock.ts";
import {
  BUN_RUNTIME_VARIABLES,
  inspectPreload,
  plantBunConfig,
  writeBunStub,
} from "./helpers/bun-stub.ts";
import {
  ghCalls,
  ghEnvs,
  UNRECORDED_ENV,
  writeGhStub,
  type GhState,
  type GitObject,
  type StubAsset,
  type StubRelease,
} from "./helpers/gh.ts";
import { nestedTag } from "./helpers/workflow.ts";

// Tests here start processes, which can take seconds on a slow CI runner.
vi.setConfig({ testTimeout: 30_000 });

const repoRoot = join(import.meta.dirname, "..");
const script = join(repoRoot, "scripts", "upstream.mjs");
const realLock = committedLock(repoRoot);
const SCHEMA = "goodmustache/sf2e-schema";
const RULESET = join("packages", "ruleset");
/** The tag packages/ruleset/package.json pins, and its version. */
const PIN_TAG = pinnedTag(repoRoot);
const PIN_VERSION = PIN_TAG.slice(1);
const WRONG_VERSION = "0.0.1";
/** An arbitrary commit that the pin's fake tag names. */
const P = "8e2fed8376b7eb974d25b3626b88eec1e82ef67e";
/** The short object name the committed bun.lock records for the schema. */
const LOCKED = lockedSchemaObject(realLock);
/** A fake annotated-tag object for the pin, with the short name the committed bun.lock locks; its commit is P. */
const PIN_OBJECT = LOCKED.padEnd(40, "0");
/** The object the literal locks in the assertLocked tests name, unrelated to the repository's pin. */
const LITERAL_OBJECT = "3833801ca904ffbd655d40f3d641c6d198fe2b4f";
const D = "d".repeat(40);
const Q = "a".repeat(40);
const T = "f".repeat(40);

const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
});
function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  dirs.push(dir);
  return dir;
}

const versionJson = (over: Record<string, unknown> = {}) =>
  JSON.stringify({
    channel: "delta",
    version: "0.3.0",
    commit: D,
    upstreams: {},
    ...over,
  });

/** The assets of one schema delta build, with ids from `first`. */
function schemaBuild(
  sha: string,
  run: number,
  version: string,
  first: number,
  state = "uploaded",
): StubAsset[] {
  return [
    { id: first, name: `site-${sha}-${run}-1.tar.gz`, state },
    {
      id: first + 1,
      name: `version-${sha}-${run}-1.json`,
      state,
      text: version,
    },
    { id: first + 2, name: `sf2e-schema-${sha}-${run}-1.tar.gz`, state },
  ];
}

const deltaRelease = (assets: StubAsset[]): StubRelease => ({
  id: 7,
  tag_name: "delta",
  assets,
});

/** A schema repository whose `delta` tag is at D with one complete build. */
const deltaRepo = (assets = schemaBuild(D, 4, versionJson(), 10)) => ({
  refs: { "tags/delta": { type: "commit", sha: D } },
  releases: [deltaRelease(assets)],
});

/** Calls resolveUpstream in a child whose PATH starts with the stub `gh`. */
function resolve(
  state: GhState,
  input: { channel: "delta" | "semver"; repo: string; tag?: string },
) {
  const stub = tempDir("gh-");
  writeGhStub(stub, state);
  const code = `import { resolveUpstream } from ${JSON.stringify(pathToFileURL(script).href)};
try { process.stdout.write(JSON.stringify(resolveUpstream({ ...JSON.parse(process.argv[1]), env: process.env }))); }
catch (e) { process.stderr.write(e.message); process.exit(1); }`;
  const r = spawnSync(
    process.execPath,
    ["--no-env-file", "-e", code, JSON.stringify(input)],
    {
      encoding: "utf8",
      env: testEnv({
        PATH: `${stub}${delimiter}${process.env["PATH"]}`,
        GH_TOKEN: "t",
      }),
    },
  );
  const paths = ghCalls(stub).map((c) => c[1] ?? "");
  return {
    status: r.status,
    stderr: r.stderr,
    result: r.status === 0 ? JSON.parse(r.stdout) : undefined,
    paths,
  };
}

describe("resolveUpstream's environment [RELEASE-017]", () => {
  /** Resolves `input` in a child whose own PATH finds an empty gh stub, passing an env whose PATH finds `state`'s. */
  function resolveWithEnv(
    state: GhState,
    input: { channel: "delta" | "semver"; repo: string; tag?: string },
  ) {
    const given = tempDir("gh-");
    const own = tempDir("gh-");
    writeGhStub(given, state);
    writeGhStub(own, { repos: {} });
    const env = testEnv({
      PATH: `${given}${delimiter}${process.env["PATH"]}`,
      GH_TOKEN: "t",
    });
    const code = `import { resolveUpstream } from ${JSON.stringify(pathToFileURL(script).href)};
const [input, env] = JSON.parse(process.argv[1]);
try { process.stdout.write(JSON.stringify(resolveUpstream({ ...input, env }))); }
catch (e) { process.stderr.write(e.message); process.exit(1); }`;
    const r = spawnSync(
      process.execPath,
      ["--no-env-file", "-e", code, JSON.stringify([input, env])],
      {
        encoding: "utf8",
        env: testEnv({
          PATH: `${own}${delimiter}${process.env["PATH"]}`,
          GH_TOKEN: "t",
        }),
      },
    );
    return { ...r, given: ghCalls(given).map((c) => c[1]), own: ghCalls(own) };
  }

  it("runs gh with the env it is given, not this process's", () => {
    const r = resolveWithEnv(
      {
        repos: {
          [SCHEMA]: { refs: { "tags/v0.2.0": { type: "commit", sha: P } } },
        },
      },
      { channel: "semver", repo: SCHEMA, tag: "v0.2.0" },
    );
    expect(r.stderr).toBe("");
    expect(JSON.parse(r.stdout)).toEqual({
      upstream: { repo: SCHEMA, ref: "v0.2.0", commit: P },
      object: P,
      version: "0.2.0",
    });
    expect(r.given).toEqual([`repos/${SCHEMA}/git/ref/tags/v0.2.0`]);
    expect(r.own).toEqual([]);
  });

  it("reads the delta tag, release and assets with the env it is given, not this process's", () => {
    const r = resolveWithEnv(
      { repos: { [SCHEMA]: deltaRepo() } },
      { channel: "delta", repo: SCHEMA },
    );
    expect(r.stderr).toBe("");
    expect(JSON.parse(r.stdout)).toEqual({
      upstream: { repo: SCHEMA, ref: "delta", commit: D },
      object: D,
      version: "0.3.0",
    });
    expect(r.given).toEqual([
      `repos/${SCHEMA}/git/ref/tags/delta`,
      `repos/${SCHEMA}/releases/tags/delta`,
      `repos/${SCHEMA}/releases/7/assets?per_page=100`,
      `repos/${SCHEMA}/releases/assets/11`,
    ]);
    expect(r.own).toEqual([]);
  });
});

describe("resolveUpstream, semver", () => {
  it("[RELEASE-012] resolves a lightweight tag", () => {
    const r = resolve(
      {
        repos: {
          [SCHEMA]: { refs: { "tags/v0.2.0": { type: "commit", sha: P } } },
        },
      },
      {
        channel: "semver",
        repo: SCHEMA,
        tag: "v0.2.0",
      },
    );
    expect(r.result).toEqual({
      upstream: { repo: SCHEMA, ref: "v0.2.0", commit: P },
      object: P,
      version: "0.2.0",
    });
    expect(r.paths).toEqual([`repos/${SCHEMA}/git/ref/tags/v0.2.0`]);
  });

  it("[RELEASE-012] peels an annotated tag", () => {
    const repo = {
      refs: { "tags/v0.2.0": { type: "tag", sha: T } },
      tags: { [T]: { type: "commit", sha: P } },
    };
    const r = resolve(
      { repos: { [SCHEMA]: repo } },
      { channel: "semver", repo: SCHEMA, tag: "v0.2.0" },
    );
    expect(r.result?.upstream.commit).toBe(P);
    expect(r.result?.object).toBe(T);
  });

  it("[RELEASE-012] a missing tag fails naming the repository", () => {
    const r = resolve(
      { repos: { "fork/schema": {} } },
      { channel: "semver", repo: "fork/schema", tag: "v0.2.0" },
    );
    expect(r.status).toBe(1);
    expect(r.stderr).toBe("fork/schema has no tag v0.2.0");
  });

  const semver = (repo: object) =>
    resolve(
      { repos: { [SCHEMA]: repo } },
      { channel: "semver", repo: SCHEMA, tag: "v0.2.0" },
    );

  it("[RELEASE-009] an answer for the tag without a commit or tag object fails", () => {
    const r = semver({ refs: { "tags/v0.2.0": {} as GitObject } });
    expect(r.status).toBe(1);
    expect(r.stderr).toBe(
      `the v0.2.0 tag's object must be a commit or a tag, got "undefined"`,
    );
    expect(r.paths).toEqual([`repos/${SCHEMA}/git/ref/tags/v0.2.0`]);
  });

  it("[RELEASE-009] an annotated tag whose tag object is missing fails", () => {
    const r = semver({ refs: { "tags/v0.2.0": { type: "tag", sha: T } } });
    expect(r.status).toBe(1);
    expect(r.stderr).toBe(
      `gh api "repos/${SCHEMA}/git/tags/${T}" found no tag object`,
    );
  });

  it.each([1, 5])(
    "[RELEASE-009] peels the tag through %i tag objects",
    (levels) => {
      const { object, tags } = nestedTag(levels, { type: "commit", sha: P });
      const r = semver({ refs: { "tags/v0.2.0": object }, tags });
      expect(r.result?.upstream.commit).toBe(P);
      expect(r.paths.filter((p) => p.includes("/git/tags/"))).toHaveLength(
        levels,
      );
    },
  );

  it("[RELEASE-009] refuses the tag nested 6 levels after 5 tag objects", () => {
    const { object, tags } = nestedTag(6, { type: "commit", sha: P });
    const r = semver({ refs: { "tags/v0.2.0": object }, tags });
    expect(r.status).toBe(1);
    expect(r.stderr).toBe(
      "the v0.2.0 tag is an annotated tag nested more than 5 levels",
    );
    expect(r.paths.filter((p) => p.includes("/git/tags/"))).toHaveLength(5);
  });

  it("[RELEASE-009] stops a tag object that names itself after 5 reads", () => {
    const r = semver({
      refs: { "tags/v0.2.0": { type: "tag", sha: T } },
      tags: { [T]: { type: "tag", sha: T } },
    });
    expect(r.status).toBe(1);
    expect(r.stderr).toBe(
      "the v0.2.0 tag is an annotated tag nested more than 5 levels",
    );
    expect(r.paths.filter((p) => p.includes("/git/tags/"))).toHaveLength(5);
  });

  it.each([
    [
      "a blob",
      { type: "blob", sha: P },
      `the v0.2.0 tag's object must be a commit or a tag, got "blob"`,
    ],
    [
      "a path for a sha",
      { type: "tag", sha: "../x" },
      `the v0.2.0 tag's object must have a 40-hex sha, got "../x"`,
    ],
    [
      "a commit with a path",
      { type: "commit", sha: "../x" },
      `the v0.2.0 tag's object must have a 40-hex sha, got "../x"`,
    ],
  ])(
    "[RELEASE-009] refuses %s before any call uses it",
    (_n, object, message) => {
      const r = semver({ refs: { "tags/v0.2.0": object } });
      expect(r.status).toBe(1);
      expect(r.stderr).toBe(message);
      expect(r.paths).toEqual([`repos/${SCHEMA}/git/ref/tags/v0.2.0`]);
    },
  );

  it("[RELEASE-012] a 500 fails with gh's text", () => {
    const state = {
      repos: { [SCHEMA]: {} },
      fail: [{ match: "git/ref", status: 500, message: "Server Error" }],
    };
    const r = resolve(state, {
      channel: "semver",
      repo: SCHEMA,
      tag: "v0.2.0",
    });
    expect(r.status).toBe(1);
    expect(r.stderr).toBe(
      'gh api "repos/goodmustache/sf2e-schema/git/ref/tags/v0.2.0" failed (exit 1): "gh: Server Error (HTTP 500)"',
    );
  });

  it.each([
    { channel: "semver" as const, repo: "../x", tag: "v0.2.0" },
    { channel: "semver" as const, repo: SCHEMA, tag: "main" },
    { channel: "semver" as const, repo: SCHEMA },
  ])(
    "[RELEASE-012] rejects a repository or tag that isn't valid before any gh call %j",
    (input) => {
      const r = resolve({ repos: {} }, input);
      expect(r.status).toBe(1);
      expect(r.paths).toEqual([]);
    },
  );
});

describe("tagCommit [RELEASE-009]", () => {
  /** Calls delta.mjs's tagCommit in a child whose PATH starts with the stub `gh`. */
  function tagCommit(state: GhState, repo: unknown, tag: unknown) {
    const stub = tempDir("gh-");
    writeGhStub(stub, state);
    const code = `import { tagCommit } from ${JSON.stringify(pathToFileURL(join(repoRoot, "scripts", "delta.mjs")).href)};
const [repo, tag] = JSON.parse(process.argv[1]);
try { process.stdout.write(String(tagCommit(repo, tag, process.env))); }
catch (e) { process.stderr.write(e.message); process.exit(1); }`;
    const r = spawnSync(
      process.execPath,
      ["--no-env-file", "-e", code, JSON.stringify([repo, tag])],
      {
        cwd: tempDir("cwd-"),
        encoding: "utf8",
        env: testEnv({
          PATH: `${stub}${delimiter}${process.env["PATH"]}`,
          GH_TOKEN: "t",
        }),
      },
    );
    return {
      status: r.status,
      stdout: r.stdout,
      stderr: r.stderr,
      paths: ghCalls(stub).map((c) => c[1] ?? ""),
    };
  }

  it("reads a vX.Y.Z tag and the delta tag", () => {
    const state = {
      repos: {
        [SCHEMA]: {
          refs: {
            "tags/v10.0.1": { type: "commit" as const, sha: P },
            "tags/delta": { type: "commit" as const, sha: D },
          },
        },
      },
    };
    expect(tagCommit(state, SCHEMA, "v10.0.1")).toMatchObject({
      status: 0,
      stdout: P,
      paths: [`repos/${SCHEMA}/git/ref/tags/v10.0.1`],
    });
    expect(tagCommit(state, SCHEMA, "delta")).toMatchObject({
      status: 0,
      stdout: D,
      paths: [`repos/${SCHEMA}/git/ref/tags/delta`],
    });
  });

  it("is undefined for a missing tag", () => {
    expect(
      tagCommit({ repos: { [SCHEMA]: {} } }, SCHEMA, "v1.0.0"),
    ).toMatchObject({ status: 0, stdout: "undefined" });
  });

  it.each([
    ["main"],
    ["v01.0.0"],
    ["v1.0"],
    ["delta/../x"],
    ["v1.0.0\n::error::x"],
    [7],
  ])("rejects the tag %j before any gh call", (tag) => {
    const r = tagCommit({ repos: { [SCHEMA]: {} } }, SCHEMA, tag);
    expect(r.status).toBe(1);
    expect(r.stderr).toBe(
      `the tag must be delta or vX.Y.Z, got ${escapeForLog(String(tag))}`,
    );
    expect(r.paths).toEqual([]);
  });

  it("rejects a repository that isn't owner/name before any gh call", () => {
    const r = tagCommit({ repos: {} }, "a/b/c", "delta");
    expect(r.status).toBe(1);
    expect(r.stderr).toBe('repository must be owner/name, got "a/b/c"');
    expect(r.paths).toEqual([]);
  });
});

describe("resolveUpstream, delta", () => {
  const FORK = "fork/schema";
  const delta = (repo: object) =>
    resolve({ repos: { [FORK]: repo } }, { channel: "delta", repo: FORK });

  it("[RELEASE-012] resolves the delta tag's build and its version", () => {
    const r = delta(deltaRepo());
    expect(r.result).toEqual({
      upstream: { repo: FORK, ref: "delta", commit: D },
      object: D,
      version: "0.3.0",
    });
  });

  it("[RELEASE-012] reads the tag before the release and its assets", () => {
    const r = delta(deltaRepo());
    const tag = r.paths.indexOf(`repos/${FORK}/git/ref/tags/delta`);
    const release = r.paths.indexOf(`repos/${FORK}/releases/tags/delta`);
    const assets = r.paths.findIndex((p) =>
      p.startsWith(`repos/${FORK}/releases/7/assets`),
    );
    expect(tag).toBe(0);
    expect(release).toBeGreaterThan(tag);
    expect(assets).toBeGreaterThan(release);
  });

  it("[RELEASE-009] an answer for the delta tag without a commit or tag object fails before the release is read", () => {
    const r = delta({
      ...deltaRepo(),
      refs: { "tags/delta": {} as GitObject },
    });
    expect(r.status).toBe(1);
    expect(r.stderr).toBe(
      `the delta tag's object must be a commit or a tag, got "undefined"`,
    );
    expect(r.paths).toEqual([`repos/${FORK}/git/ref/tags/delta`]);
  });

  it("[RELEASE-012] uses the current build of the tag's commit", () => {
    const assets = [
      ...schemaBuild(D, 4, versionJson({ version: "0.2.9" }), 10),
      ...schemaBuild(D, 5, versionJson(), 20),
    ];
    expect(delta(deltaRepo(assets)).result?.version).toBe("0.3.0");
  });

  it.each([
    [
      "the tag is missing",
      { releases: [deltaRelease(schemaBuild(D, 4, versionJson(), 10))] },
    ],
    [
      "the release is missing",
      { refs: { "tags/delta": { type: "commit", sha: D } } },
    ],
    [
      "the only build is still uploading",
      deltaRepo(schemaBuild(D, 4, versionJson(), 10, "starter")),
    ],
    [
      "one asset is still uploading",
      deltaRepo(
        schemaBuild(D, 4, versionJson(), 10).map((a, i) =>
          i === 2 ? { ...a, state: "starter" } : a,
        ),
      ),
    ],
    [
      "the build is incomplete",
      deltaRepo(schemaBuild(D, 4, versionJson(), 10).slice(0, 2)),
    ],
    ["version.json is unreadable", deltaRepo(schemaBuild(D, 4, "{nope", 10))],
    [
      "version.json names another commit",
      deltaRepo(schemaBuild(D, 4, versionJson({ commit: Q }), 10)),
    ],
    [
      "version.json is semver's",
      deltaRepo(schemaBuild(D, 4, versionJson({ channel: "semver" }), 10)),
    ],
    [
      "the tag moved while its build is still uploading",
      {
        refs: { "tags/delta": { type: "commit", sha: D } },
        releases: [
          deltaRelease([
            ...schemaBuild(Q, 3, versionJson({ commit: Q }), 10),
            ...schemaBuild(D, 4, versionJson(), 20, "starter"),
          ]),
        ],
      },
    ],
  ])("[RELEASE-012] fails naming the repository when %s", (_name, repo) => {
    const r = delta(repo);
    expect(r.status).toBe(1);
    expect(r.stderr).toContain(FORK);
    expect(r.stderr).toBe(
      _name === "the tag is missing"
        ? `${FORK} has no delta tag`
        : `${FORK}'s delta commit ${D} has no complete build with a delta version.json for that commit`,
    );
  });
});

describe("withEmptyBunConfig", () => {
  it("[RELEASE-013] withEmptyBunConfig gives an empty file outside the tree and removes it", () => {
    const seen = withEmptyBunConfig((flag: string) => {
      const file = flag.slice("--config=".length);
      return {
        flag,
        file,
        exists: existsSync(file),
        text: existsSync(file) ? readFileSync(file, "utf8") : undefined,
      };
    });
    expect(seen.flag).toBe(`--config=${seen.file}`);
    expect(seen.file.startsWith(sep)).toBe(true);
    expect(seen.file.startsWith(repoRoot + sep)).toBe(false);
    expect(seen.exists).toBe(true);
    expect(seen.text).toBe("");
    expect(existsSync(dirname(seen.file))).toBe(false);

    let thrown = "";
    expect(() =>
      withEmptyBunConfig((flag: string) => {
        thrown = flag.slice("--config=".length);
        throw new Error("x");
      }),
    ).toThrow(new Error("x"));
    expect(thrown).not.toBe("");
    expect(existsSync(dirname(thrown))).toBe(false);
  });
});

describe("packageJsonWithOverride", () => {
  const SPEC = "github:fork/schema#v0.1.0";
  const OVERRIDE = { "@goodmustache/sf2e-schema": SPEC };
  const REFUSED =
    "package.json already has overrides, so the schema override can't be added";

  it("[RELEASE-013] packageJsonWithOverride adds the override", () => {
    const text = packageJsonWithOverride('{"name":"x"}', SPEC);
    expect(text).toBe(
      `${JSON.stringify({ name: "x", overrides: OVERRIDE }, null, 2)}\n`,
    );
  });

  it.each([
    '{"overrides":{"foo":"1.0.0"}}',
    '{"name":"x","overrides":{}}',
    '{"overrides":null}',
  ])(
    "[RELEASE-013] packageJsonWithOverride refuses the existing %j",
    (existing) => {
      expect(() => packageJsonWithOverride(existing, SPEC)).toThrow(
        new Error(REFUSED),
      );
    },
  );

  it("[RELEASE-013] packageJsonWithOverride keeps the other keys", () => {
    const pkg = {
      name: "x",
      workspaces: ["apps/*", "packages/*"],
      scripts: { a: "b" },
      devDependencies: { y: "1" },
      trustedDependencies: ["z"],
    };
    const text = packageJsonWithOverride(JSON.stringify(pkg), SPEC);
    expect(text).toBe(
      `${JSON.stringify({ ...pkg, overrides: OVERRIDE }, null, 2)}\n`,
    );
    expect(Object.keys(JSON.parse(text) as object)).toEqual([
      "name",
      "workspaces",
      "scripts",
      "devDependencies",
      "trustedDependencies",
      "overrides",
    ]);
  });

  it("[RELEASE-012] packageJsonWithOverride refuses a package.json with a repeated key", () => {
    expect(() =>
      packageJsonWithOverride(
        '{"devDependencies":{"a":"1"},"devDependencies":{"b":"2"}}',
        SPEC,
      ),
    ).toThrow(
      new Error(
        'package.json is not valid JSON: duplicate key "devDependencies"',
      ),
    );
  });

  it("[RELEASE-013] packageJsonWithOverride rejects a spec that isn't github:<owner>/<name>#<ref>", () => {
    expect(() =>
      packageJsonWithOverride('{"name":"x"}', "github:o/r#a b"),
    ).toThrow(
      new Error(
        `the override must be github:<owner>/<name>#<ref>, got ${escapeForLog("github:o/r#a b")}`,
      ),
    );
  });
});

describe("assertLocked", () => {
  const SCHEMA_DEP = `{"dependencies":{"@goodmustache/sf2e-schema":"github:o/r#v0.2.0"}}`;
  const RULESET_WS = `{"packages/builder":${SCHEMA_DEP},"packages/character":${SCHEMA_DEP},"packages/ruleset":${SCHEMA_DEP}}`;
  const ENTRY = (
    res: string,
    label = "o-r-3833801",
    integrity: unknown = "sha512-x",
  ) =>
    `["@goodmustache/sf2e-schema@${res}",{},${JSON.stringify(label)},${JSON.stringify(integrity)}]`;
  const PACKAGES = `{"@goodmustache/sf2e-schema":${ENTRY("github:o/r#3833801")},}`;
  const lock = (workspaces = RULESET_WS, packages = PACKAGES) =>
    `{"lockfileVersion":1,"workspaces":${workspaces},"packages":${packages},}`;
  const VALID = lock();
  const O = { repo: "o/r", object: LITERAL_OBJECT };
  const resolves = (res: string, tail: string) =>
    `bun.lock resolves @goodmustache/sf2e-schema from ${escapeForLog(res)}, ${tail}`;

  it("[RELEASE-014] the schema's workspaces are packages/builder, packages/character and packages/ruleset", () => {
    expect(LOCK_WORKSPACES).toEqual([
      "packages/builder",
      "packages/character",
      "packages/ruleset",
    ]);
  });

  it("[RELEASE-014] the valid lock is the one with trailing commas", () => {
    expect(VALID).toBe(
      `{"lockfileVersion":1,"workspaces":{"packages/builder":{"dependencies":{"@goodmustache/sf2e-schema":"github:o/r#v0.2.0"}},"packages/character":{"dependencies":{"@goodmustache/sf2e-schema":"github:o/r#v0.2.0"}},"packages/ruleset":{"dependencies":{"@goodmustache/sf2e-schema":"github:o/r#v0.2.0"}}},"packages":{"@goodmustache/sf2e-schema":["@goodmustache/sf2e-schema@github:o/r#3833801",{},"o-r-3833801","sha512-x"],},}`,
    );
  });

  it("[RELEASE-014] passes for a short name that is a prefix of the object, in any case", () => {
    expect(() => assertLocked(VALID, O)).not.toThrow();
    expect(() =>
      assertLocked(VALID, {
        repo: "O/R",
        object: LITERAL_OBJECT.toUpperCase(),
      }),
    ).not.toThrow();
    const upper = lock(
      RULESET_WS,
      `{"@goodmustache/sf2e-schema":${ENTRY("github:O/R#3833801CA9", "o-r-3833801CA9")}}`,
    );
    expect(() => assertLocked(upper, O)).not.toThrow();
    const differs = lock(
      RULESET_WS,
      `{"@goodmustache/sf2e-schema":${ENTRY("github:O/R#3833801CA9", "o-r-3833801ca9")}}`,
    );
    expect(() => assertLocked(differs, O)).toThrow(
      new Error(
        'bun.lock records @goodmustache/sf2e-schema\'s cache as "o-r-3833801ca9", not o-r-3833801CA9',
      ),
    );
  });

  it("[RELEASE-014] a mixed-case owner and name are lower-cased in the cache label, as Bun writes them", () => {
    const mixed = lock(
      RULESET_WS,
      `{"@goodmustache/sf2e-schema":${ENTRY("github:GoodMustache/Sf2e-Schema#3833801", "goodmustache-sf2e-schema-3833801")}}`,
    );
    expect(() =>
      assertLocked(mixed, {
        repo: "goodmustache/sf2e-schema",
        object: LITERAL_OBJECT,
      }),
    ).not.toThrow();
    const cased = lock(
      RULESET_WS,
      `{"@goodmustache/sf2e-schema":${ENTRY("github:GoodMustache/Sf2e-Schema#3833801", "GoodMustache-Sf2e-Schema-3833801")}}`,
    );
    expect(() =>
      assertLocked(cased, {
        repo: "goodmustache/sf2e-schema",
        object: LITERAL_OBJECT,
      }),
    ).toThrow(
      new Error(
        'bun.lock records @goodmustache/sf2e-schema\'s cache as "GoodMustache-Sf2e-Schema-3833801", not goodmustache-sf2e-schema-3833801',
      ),
    );
  });

  it.each([
    "@goodmustache/sf2e-schema",
    "@goodmustache/sf2e-schema@0.2.0",
    "@goodmustache/sf2e-schema@github:o/r#3833801",
  ])(
    "[RELEASE-014] fails for a lock with a patch for the schema (patchedDependencies) %j",
    (key) => {
      const patched = VALID.replace(
        '"packages":',
        `"patchedDependencies":{${JSON.stringify(key)}:"patches/x.patch"},"packages":`,
      );
      expect(patched).not.toBe(VALID);
      expect(() => assertLocked(patched, O)).toThrow(
        new Error(
          `bun.lock patches @goodmustache/sf2e-schema (${escapeForLog(key)})`,
        ),
      );
    },
  );

  it("[RELEASE-014] passes a lock with patches only for other packages", () => {
    const other = VALID.replace(
      '"packages":',
      '"patchedDependencies":{"left-pad@1.0.0":"patches/x.patch","@goodmustache/sf2e-schema-x@1.0.0":"patches/y.patch"},"packages":',
    );
    expect(() => assertLocked(other, O)).not.toThrow();
  });

  it("[RELEASE-014] the committed bun.lock locks the schema by a short object name, in packages/builder, packages/character and packages/ruleset", () => {
    expect(LOCKED).toMatch(/^[0-9a-f]{7}$/);
    expect(P.startsWith(LOCKED)).toBe(false);
    expect(() =>
      assertLocked(realLock, { repo: SCHEMA, object: PIN_OBJECT }),
    ).not.toThrow();
    expect(() => assertLocked(realLock, { repo: SCHEMA, object: P })).toThrow(
      new Error(resolves(`github:${SCHEMA}#${LOCKED}`, `not ${SCHEMA}@${P}`)),
    );
  });

  it("[RELEASE-014] rejects a lock whose first packages block, the one Bun installs from, hides behind a genuine second", () => {
    const evil = `{"@goodmustache/sf2e-schema":${ENTRY("github:evil/x#deadbee")}}`;
    const genuine = `{"@goodmustache/sf2e-schema":${ENTRY("github:o/r#3833801")}}`;
    const poc = `{"lockfileVersion":1,"workspaces":${RULESET_WS},"packages":${evil},"packages":${genuine},}`;
    expect(() => JSON.parse(poc.replace(",}", "}"))).not.toThrow();
    expect(() => assertLocked(poc, O)).toThrow(
      new Error('bun.lock is not valid JSON: duplicate key "packages"'),
    );
  });

  it("[RELEASE-014] parseBunLock keeps commas and brackets inside strings", () => {
    expect(parseBunLock('{"a,}":["x,]",],"b\\",}":1,}')).toEqual({
      "a,}": ["x,]"],
      'b",}': 1,
    });
    const withKey = lock(
      RULESET_WS,
      `{"a,}":["x"],"@goodmustache/sf2e-schema":${ENTRY("github:o/r#3833801")},}`,
    );
    expect(() => assertLocked(withKey, O)).not.toThrow();
  });

  const NAMED_WS = `{${["builder", "character", "ruleset"].map((w) => `"packages/${w}":{"name":"@t/${w}","dependencies":{"@goodmustache/sf2e-schema":"github:o/r#v0.2.0"}}`).join(",")},"apps/web":{"name":"@t/web"}}`;
  const ROOT_ENTRY = `"@goodmustache/sf2e-schema":${ENTRY("github:o/r#3833801")}`;
  const copy = (name: string, entry = ENTRY("github:o/r#3833801")) =>
    `"${name}/@goodmustache/sf2e-schema":${entry}`;
  const copies = (...entries: string[]) =>
    lock(NAMED_WS, `{${entries.join(",")}}`);
  const COPY_MESSAGE = (...keys: string[]) =>
    `bun.lock packages must have one @goodmustache/sf2e-schema entry, keyed @goodmustache/sf2e-schema, and only copies of it keyed <workspace name>/@goodmustache/sf2e-schema; found ${keys.map((k) => escapeForLog(k)).join(", ")}`;

  it("[RELEASE-014] passes identical copies of the entry keyed by a schema workspace's name, as the Bun Dependabot runs writes them", () => {
    expect(() =>
      assertLocked(
        copies(ROOT_ENTRY, copy("@t/character"), copy("@t/ruleset")),
        O,
      ),
    ).not.toThrow();
    expect(() =>
      assertLocked(copies(ROOT_ENTRY, copy("@t/builder")), O),
    ).not.toThrow();
  });

  it("[RELEASE-014] passes the lock Dependabot wrote for telescope, with copies for @telescope/character and @telescope/ruleset", () => {
    const real = `["@goodmustache/sf2e-schema@github:goodmustache/sf2e-schema#bfb9e79", { "dependencies": { "@bufbuild/protobuf": "^2.17.0" } }, "goodmustache-sf2e-schema-bfb9e79", "sha512-S/UCuYXpe2dR5sHGXzBVTrWEWx8xDJNc9h+Oge9TgPI86VaLl7qWsLIa4p3JY6K8jT0k6ZhUyVJVfsGWIXGNTQ=="]`;
    const workspaces = `{${["builder", "character", "ruleset"].map((w) => `"packages/${w}":{"name":"@telescope/${w}","dependencies":{"@goodmustache/sf2e-schema":"github:goodmustache/sf2e-schema#v0.10.0"}}`).join(",")}}`;
    const text = lock(
      workspaces,
      `{"@goodmustache/sf2e-schema":${real},"@telescope/character/@goodmustache/sf2e-schema":${real},"@telescope/ruleset/@goodmustache/sf2e-schema":${real},}`,
    );
    expect(() =>
      assertLocked(text, {
        repo: "goodmustache/sf2e-schema",
        object: `bfb9e79${"0".repeat(33)}`,
      }),
    ).not.toThrow();
  });

  it.each([
    [
      "a copy of another object",
      [
        ROOT_ENTRY,
        copy("@t/ruleset", ENTRY("github:o/r#3833802", "o-r-3833802")),
      ],
      ["@goodmustache/sf2e-schema", "@t/ruleset/@goodmustache/sf2e-schema"],
    ],
    [
      "a copy with another cache label",
      [
        ROOT_ENTRY,
        copy("@t/ruleset", ENTRY("github:o/r#3833801", "o-r-3833802")),
      ],
      ["@goodmustache/sf2e-schema", "@t/ruleset/@goodmustache/sf2e-schema"],
    ],
    [
      "a copy with another integrity",
      [
        ROOT_ENTRY,
        copy(
          "@t/ruleset",
          ENTRY("github:o/r#3833801", "o-r-3833801", "sha512-y"),
        ),
      ],
      ["@goodmustache/sf2e-schema", "@t/ruleset/@goodmustache/sf2e-schema"],
    ],
    [
      "a copy keyed by a workspace that doesn't list the schema",
      [ROOT_ENTRY, copy("@t/web")],
      ["@goodmustache/sf2e-schema", "@t/web/@goodmustache/sf2e-schema"],
    ],
    [
      "a copy keyed by a workspace path",
      [ROOT_ENTRY, copy("packages/ruleset")],
      [
        "@goodmustache/sf2e-schema",
        "packages/ruleset/@goodmustache/sf2e-schema",
      ],
    ],
    [
      "a copy key whose entry names another package",
      [
        ROOT_ENTRY,
        `"@t/ruleset/@goodmustache/sf2e-schema":["evil@github:a/b#1234567",{},"a-b-1234567","sha512-x"]`,
      ],
      ["@goodmustache/sf2e-schema", "@t/ruleset/@goodmustache/sf2e-schema"],
    ],
    [
      "an entry keyed @goodmustache/sf2e-schema that names another package",
      [
        `"@goodmustache/sf2e-schema":["evil@github:a/b#1234567",{},"a-b-1234567","sha512-x"]`,
      ],
      ["@goodmustache/sf2e-schema"],
    ],
    [
      "copies with no entry keyed @goodmustache/sf2e-schema",
      [copy("@t/character"), copy("@t/ruleset")],
      [
        "@t/character/@goodmustache/sf2e-schema",
        "@t/ruleset/@goodmustache/sf2e-schema",
      ],
    ],
  ])("[RELEASE-014] fails for %s (4)", (_name, entries, keys) => {
    expect(() => assertLocked(copies(...entries), O)).toThrow(
      new Error(COPY_MESSAGE(...keys)),
    );
  });

  let parseError = "";
  try {
    JSON.parse("{");
  } catch (e) {
    parseError = (e as Error).message;
  }
  const OTHER_WS = (group: string) =>
    `"apps/web":{"${group}":{"@goodmustache/sf2e-schema":"github:o/r#v0.2.0"}}`;

  it.each([
    [
      "text that isn't JSON (1)",
      "{",
      O,
      `bun.lock is not valid JSON: ${escapeForLog(parseError)}`,
    ],
    [
      "a second top-level packages (1)",
      `${VALID.slice(0, -2)},"packages":${PACKAGES}}`,
      O,
      'bun.lock is not valid JSON: duplicate key "packages"',
    ],
    [
      "a dependency listed twice in one workspace (1)",
      lock(
        `{"packages/ruleset":{"dependencies":{"@goodmustache/sf2e-schema":"github:o/r#v0.2.0","@goodmustache/sf2e-schema":"github:x/r#v0.2.0"}}}`,
      ),
      O,
      `bun.lock is not valid JSON: duplicate key ${escapeForLog("@goodmustache/sf2e-schema")}`,
    ],
    [
      "a key repeated inside the schema's packages entry (1)",
      lock(
        RULESET_WS,
        `{"@goodmustache/sf2e-schema":["@goodmustache/sf2e-schema@github:o/r#3833801",{"dependencies":{"a":"1"},"dependencies":{"b":"2"}},"o-r-3833801","sha512-x"]}`,
      ),
      O,
      'bun.lock is not valid JSON: duplicate key "dependencies"',
    ],
    [
      "no workspace listing the schema (2)",
      lock(
        `{"packages/builder":{},"packages/character":{},"packages/ruleset":{"dependencies":{}}}`,
      ),
      O,
      "bun.lock lists @goodmustache/sf2e-schema 0 times in its workspaces",
    ],
    [
      "only packages/ruleset listing the schema (2)",
      lock(`{"packages/ruleset":${SCHEMA_DEP}}`),
      O,
      "bun.lock lists @goodmustache/sf2e-schema 1 times in its workspaces",
    ],
    [
      "only packages/character and packages/ruleset listing the schema (2)",
      lock(
        `{"packages/character":${SCHEMA_DEP},"packages/ruleset":${SCHEMA_DEP}}`,
      ),
      O,
      "bun.lock lists @goodmustache/sf2e-schema 2 times in its workspaces",
    ],
    [
      "a fourth workspace listing the schema (2)",
      lock(
        `{"packages/builder":${SCHEMA_DEP},"packages/character":${SCHEMA_DEP},"packages/ruleset":${SCHEMA_DEP},${OTHER_WS("devDependencies")}}`,
      ),
      O,
      "bun.lock lists @goodmustache/sf2e-schema 4 times in its workspaces",
    ],
    [
      "packages/ruleset listing the schema in two groups (3)",
      lock(
        `{"packages/builder":${SCHEMA_DEP},"packages/character":{},"packages/ruleset":{"dependencies":{"@goodmustache/sf2e-schema":"x"},"peerDependencies":{"@goodmustache/sf2e-schema":"x"}}}`,
      ),
      O,
      `bun.lock lists @goodmustache/sf2e-schema in "packages/builder", "packages/ruleset", "packages/ruleset", not packages/builder, packages/character and packages/ruleset`,
    ],
    [
      "the schema under apps/web, packages/builder and packages/ruleset (3)",
      lock(
        `{"packages/builder":${SCHEMA_DEP},"packages/ruleset":${SCHEMA_DEP},${OTHER_WS("optionalDependencies")}}`,
      ),
      O,
      `bun.lock lists @goodmustache/sf2e-schema in "packages/builder", "packages/ruleset", ${escapeForLog("apps/web")}, not packages/builder, packages/character and packages/ruleset`,
    ],
    [
      "the schema at the root, packages/builder and packages/ruleset (3)",
      lock(
        `{"":{"dependencies":{"@goodmustache/sf2e-schema":"x"}},"packages/builder":${SCHEMA_DEP},"packages/ruleset":${SCHEMA_DEP}}`,
      ),
      O,
      `bun.lock lists @goodmustache/sf2e-schema in "", "packages/builder", "packages/ruleset", not packages/builder, packages/character and packages/ruleset`,
    ],
    [
      "a second entry keyed a/@goodmustache/sf2e-schema (4)",
      lock(
        RULESET_WS,
        `{"@goodmustache/sf2e-schema":${ENTRY("github:o/r#3833801")},"a/@goodmustache/sf2e-schema":${ENTRY("github:o/r#3833801")}}`,
      ),
      O,
      `bun.lock packages must have one @goodmustache/sf2e-schema entry, keyed @goodmustache/sf2e-schema, and only copies of it keyed <workspace name>/@goodmustache/sf2e-schema; found "@goodmustache/sf2e-schema", "a/@goodmustache/sf2e-schema"`,
    ],
    [
      "the one entry under another key (4)",
      lock(RULESET_WS, `{"x":${ENTRY("github:o/r#3833801")}}`),
      O,
      `bun.lock packages must have one @goodmustache/sf2e-schema entry, keyed @goodmustache/sf2e-schema, and only copies of it keyed <workspace name>/@goodmustache/sf2e-schema; found ${escapeForLog("x")}`,
    ],
    [
      "no entry (4)",
      lock(RULESET_WS, "{}"),
      O,
      "bun.lock packages must have one @goodmustache/sf2e-schema entry, keyed @goodmustache/sf2e-schema, and only copies of it keyed <workspace name>/@goodmustache/sf2e-schema; found none",
    ],
    [
      "a registry version (5)",
      lock(RULESET_WS, `{"@goodmustache/sf2e-schema":${ENTRY("1.0.0")}}`),
      O,
      resolves("1.0.0", "which isn't a GitHub object"),
    ],
    [
      "a short name under 7 hex digits (5)",
      lock(
        RULESET_WS,
        `{"@goodmustache/sf2e-schema":${ENTRY("github:o/r#383380")}}`,
      ),
      O,
      resolves("github:o/r#383380", "which isn't a GitHub object"),
    ],
    [
      "a cache label for another owner (7)",
      lock(
        RULESET_WS,
        `{"@goodmustache/sf2e-schema":${ENTRY("github:o/r#3833801", "x-r-3833801")}}`,
      ),
      O,
      `bun.lock records @goodmustache/sf2e-schema's cache as ${escapeForLog("x-r-3833801")}, not o-r-3833801`,
    ],
    [
      "a cache label for another object (7)",
      lock(
        RULESET_WS,
        `{"@goodmustache/sf2e-schema":${ENTRY("github:o/r#3833801", "o-r-530e1a3")}}`,
      ),
      O,
      `bun.lock records @goodmustache/sf2e-schema's cache as ${escapeForLog("o-r-530e1a3")}, not o-r-3833801`,
    ],
    [
      "no cache label (7)",
      lock(
        RULESET_WS,
        `{"@goodmustache/sf2e-schema":["@goodmustache/sf2e-schema@github:o/r#3833801",{}]}`,
      ),
      O,
      `bun.lock records @goodmustache/sf2e-schema's cache as ${escapeForLog("undefined")}, not o-r-3833801`,
    ],
    [
      "a cache label that isn't a string (7)",
      lock(
        RULESET_WS,
        `{"@goodmustache/sf2e-schema":["@goodmustache/sf2e-schema@github:o/r#3833801",{},42,"sha512-x"]}`,
      ),
      O,
      `bun.lock records @goodmustache/sf2e-schema's cache as ${escapeForLog("42")}, not o-r-3833801`,
    ],
    [
      "no integrity (8)",
      lock(
        RULESET_WS,
        `{"@goodmustache/sf2e-schema":["@goodmustache/sf2e-schema@github:o/r#3833801",{},"o-r-3833801"]}`,
      ),
      O,
      "bun.lock has no sha512 integrity for @goodmustache/sf2e-schema",
    ],
    [
      "a sha1 integrity (8)",
      lock(
        RULESET_WS,
        `{"@goodmustache/sf2e-schema":${ENTRY("github:o/r#3833801", "o-r-3833801", "sha1-x")}}`,
      ),
      O,
      "bun.lock has no sha512 integrity for @goodmustache/sf2e-schema",
    ],
    [
      "an integrity with no base64 (8)",
      lock(
        RULESET_WS,
        `{"@goodmustache/sf2e-schema":${ENTRY("github:o/r#3833801", "o-r-3833801", "sha512-")}}`,
      ),
      O,
      "bun.lock has no sha512 integrity for @goodmustache/sf2e-schema",
    ],
    [
      "an integrity that isn't base64 (8)",
      lock(
        RULESET_WS,
        `{"@goodmustache/sf2e-schema":${ENTRY("github:o/r#3833801", "o-r-3833801", "sha512-not base64")}}`,
      ),
      O,
      "bun.lock has no sha512 integrity for @goodmustache/sf2e-schema",
    ],
    [
      "an empty integrity (8)",
      lock(
        RULESET_WS,
        `{"@goodmustache/sf2e-schema":${ENTRY("github:o/r#3833801", "o-r-3833801", "")}}`,
      ),
      O,
      "bun.lock has no sha512 integrity for @goodmustache/sf2e-schema",
    ],
    [
      "an integrity that isn't a string (8)",
      lock(
        RULESET_WS,
        `{"@goodmustache/sf2e-schema":${ENTRY("github:o/r#3833801", "o-r-3833801", 42)}}`,
      ),
      O,
      "bun.lock has no sha512 integrity for @goodmustache/sf2e-schema",
    ],
    [
      "another object (6)",
      lock(
        RULESET_WS,
        `{"@goodmustache/sf2e-schema":${ENTRY("github:o/r#3833802")}}`,
      ),
      O,
      resolves("github:o/r#3833802", `not o/r@${LITERAL_OBJECT}`),
    ],
    [
      "another repository (6)",
      lock(
        RULESET_WS,
        `{"@goodmustache/sf2e-schema":${ENTRY("github:x/r#3833801")}}`,
      ),
      O,
      resolves("github:x/r#3833801", `not o/r@${LITERAL_OBJECT}`),
    ],
    [
      "a requested object the short name doesn't start (6)",
      VALID,
      { repo: "o/r", object: Q },
      resolves("github:o/r#3833801", `not o/r@${Q}`),
    ],
  ])("[RELEASE-014] fails for %s", (_name, text, expected, message) => {
    expect(() => assertLocked(text, expected)).toThrow(new Error(message));
  });
});

describe("upstream.mjs install", () => {
  const NPMRC_REFUSED =
    'upstream: the tree has a ".npmrc", which an unfrozen install would read, so the schema override is refused\n';
  interface Setup {
    gh: GhState;
    /** What the stub bun installs, and the lockfile it leaves (the committed one when absent). */
    installed: string;
    lock?: string;
    /** The installed package.json text, in place of one with `installed` as its version. */
    manifest?: string;
    /** The root package.json text, in place of the committed one. */
    packageJson?: string;
    /** The packages/ruleset/package.json text, where the pin is read, in place of the repository's. */
    rulesetJson?: string;
    /** Plant a bunfig.toml, .env and tsconfig.json at the root and in apps/web. */
    plant?: boolean;
    env?: Record<string, string>;
    /** The `--out` path, in place of a file in the temp directory. */
    out?: string;
    channel?: string;
    /** Where the stub bun installs the schema: under `packages/ruleset` (the default) or only at the root. */
    link?: "root";
    /** Plant a `.npmrc` with this text at the root. */
    npmrc?: string;
    /** Plant `.npmrc` as this kind of entry instead of a file. */
    npmrcKind?: "dangling link" | "directory";
  }

  interface BunCall {
    argv: string[];
    config: string | undefined;
    exists: boolean;
    empty: boolean;
    /** Its env names, sorted, without the ones `UNRECORDED_ENV` leaves out and the `STUB_` ones. */
    env: string[];
    /** The `BUN_RUNTIME_VARIABLES` its caller set, which `writeBunStub` handed to the code as `STUB_<name>`. */
    runtime: string[];
  }

  // A stub bun that logs its argv, its --config= file, its env names and the Bun runtime variables its caller set,
  // refuses `install --tsconfig-override` as Bun does, then installs the schema's package.json and leaves the lockfile
  // the test chose.
  const BUN = `const fs = require("node:fs");
const path = require("node:path");
const state = JSON.parse(fs.readFileSync(path.join(__dirname, "bun.json"), "utf8"));
const argv = process.argv.slice(2);
const config = argv.find((a) => a.startsWith("--config="))?.slice("--config=".length);
const exists = config !== undefined && fs.existsSync(config);
const saved = ${JSON.stringify(BUN_RUNTIME_VARIABLES.map((v) => `STUB_${v}`))};
const env = Object.keys(process.env).filter((k) => !${JSON.stringify(UNRECORDED_ENV)}.includes(k) && !saved.includes(k)).sort();
const runtime = saved.filter((k) => k in process.env).map((k) => k.slice("STUB_".length));
fs.appendFileSync(path.join(__dirname, "bun.log"), JSON.stringify({ argv, config, exists, empty: exists && fs.readFileSync(config, "utf8") === "", env, runtime }) + "\\n");
if (argv.includes("install") && argv.some((a) => a.startsWith("--tsconfig-override"))) {
  process.stderr.write("error: bun install has no --tsconfig-override flag.\\n");
  process.exit(1);
}
const dir = path.join(process.cwd(), ...(state.link === "root" ? [] : ["packages", "ruleset"]), "node_modules", "@goodmustache", "sf2e-schema");
fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, "package.json"), state.manifest ?? JSON.stringify({ name: "@goodmustache/sf2e-schema", version: state.installed }));
if (state.lock !== undefined) fs.writeFileSync("bun.lock", state.lock);
`;

  const repoPackageJson = committedPackageJson(repoRoot);
  const HOME = tempDir("home-");

  /** Writes the stub gh and bun into a new directory, with what the stub bun installs. */
  function stubs(
    s: Pick<Setup, "gh" | "installed" | "manifest" | "lock" | "link">,
  ): string {
    const stub = tempDir("stub-");
    writeGhStub(stub, s.gh);
    writeBunStub(stub, "bun", BUN);
    writeFileSync(
      join(stub, "bun.json"),
      JSON.stringify({
        installed: s.installed,
        manifest: s.manifest,
        lock: s.lock,
        link: s.link,
      }),
    );
    return stub;
  }

  function bunCalls(stub: string): BunCall[] {
    const log = join(stub, "bun.log");
    return existsSync(log)
      ? readFileSync(log, "utf8")
          .trim()
          .split("\n")
          .map((l) => JSON.parse(l) as BunCall)
      : [];
  }

  /** The committed root package.json, the repository's packages/ruleset/package.json, where `readPin` reads the pin, and the committed lockfile. */
  function writeRoot(
    root: string,
    s: Pick<Setup, "packageJson" | "rulesetJson"> = {},
  ) {
    writeFileSync(join(root, "package.json"), s.packageJson ?? repoPackageJson);
    mkdirSync(join(root, RULESET), { recursive: true });
    if (s.rulesetJson === undefined)
      copyFileSync(
        join(repoRoot, RULESET, "package.json"),
        join(root, RULESET, "package.json"),
      );
    else writeFileSync(join(root, RULESET, "package.json"), s.rulesetJson);
    writeFileSync(join(root, "bun.lock"), realLock);
  }

  /**
   * Runs upstream.mjs install in a new root, as an untrusted-tree Bun run, with GH_TOKEN, GITHUB_TOKEN, a BUN_OPTIONS
   * whose preload appends a line to `marker`, and a BUN_INSPECT_PRELOAD that records each entry script it runs ahead of.
   * The parent Bun reads both, so each records upstream.mjs once.
   */
  function install(s: Setup) {
    const stub = stubs(s);
    const root = tempDir("root-");
    const temp = tempDir("temp-");
    writeRoot(root, s);
    if (s.npmrc !== undefined) writeFileSync(join(root, ".npmrc"), s.npmrc);
    if (s.npmrcKind === "dangling link")
      symlinkSync(join(root, "missing"), join(root, ".npmrc"));
    if (s.npmrcKind === "directory") mkdirSync(join(root, ".npmrc"));
    if (s.plant) {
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
    const inspect = inspectPreload(tempDir("inspect-"), false);
    const empty = join(temp, "empty.toml");
    writeFileSync(empty, "");
    const githubEnv = join(temp, "env");
    writeFileSync(githubEnv, "EARLIER=1\n");
    const out = s.out ?? join(temp, "upstreams.json");
    const r = spawnSync(
      process.execPath,
      [
        "--no-env-file",
        `--config=${empty}`,
        `--tsconfig-override=${empty}`,
        script,
        "install",
        "--channel",
        s.channel ?? "semver",
        "--out",
        out,
      ],
      {
        cwd: root,
        encoding: "utf8",
        env: testEnv({
          PATH: `${stub}${delimiter}${process.env["PATH"]}`,
          HOME,
          GH_TOKEN: "t",
          GITHUB_TOKEN: "t",
          GITHUB_ENV: githubEnv,
          DO_NOT_TRACK: undefined,
          BUN_OPTIONS: `--preload ${preload}`,
          ...inspect.env,
          ...s.env,
        }),
      },
    );
    return {
      ...r,
      root,
      bun: bunCalls(stub),
      gh: ghCalls(stub),
      ghEnvs: ghEnvs(stub),
      out: existsSync(out)
        ? (JSON.parse(readFileSync(out, "utf8")) as unknown)
        : undefined,
      githubEnv: readFileSync(githubEnv, "utf8"),
      packageJson: readFileSync(join(root, "package.json"), "utf8"),
      marker: existsSync(marker) ? readFileSync(marker, "utf8") : "",
      ran: inspect.ran(),
      planted: [root, join(root, "apps", "web")].filter((d) =>
        existsSync(join(d, "planted")),
      ),
    };
  }

  /** The pin's tag that is an annotated tag whose object is `object` and whose commit is P. */
  const pinTag = (object = PIN_OBJECT): GhState => ({
    repos: {
      [SCHEMA]: {
        refs: { [`tags/${PIN_TAG}`]: { type: "tag", sha: object } },
        tags: { [object]: { type: "commit", sha: P } },
      },
    },
  });
  /** The pin's tag that is a lightweight tag at `commit`. */
  const lightweightPin = (commit = P): GhState => ({
    repos: {
      [SCHEMA]: {
        refs: { [`tags/${PIN_TAG}`]: { type: "commit", sha: commit } },
      },
    },
  });
  const ACTIONS = { GITHUB_ACTIONS: "true" };
  const COMMITTED = `@github:${SCHEMA}#${LOCKED}"`;
  /**
   * The committed lockfile with the schema resolved from `repo` at the short name `hex`, in its entry and in every
   * per-workspace copy of it (RELEASE-014 check 4).
   */
  function lockFor(repo: string, hex: string): string {
    const entries = realLock.split(COMMITTED).length - 1;
    expect(entries).toBeGreaterThan(0);
    const label = `${repo.replace("/", "-")}-${hex}`.toLowerCase();
    const lock = realLock
      .replaceAll(COMMITTED, `@github:${repo}#${hex}"`)
      .replaceAll(
        `"goodmustache-sf2e-schema-${LOCKED}"`,
        JSON.stringify(label),
      );
    expect(lock.split(`"${label}"`)).toHaveLength(entries + 1);
    return lock;
  }

  /**
   * The one bun call: an isolated install with `--no-env-file` and an empty external config (`bun install` has no
   * `--tsconfig-override`), with exactly `names` in its env and none of the Bun runtime variables. The BUN_OPTIONS
   * preload and the BUN_INSPECT_PRELOAD script ran once each, for upstream.mjs's own Bun.
   */
  function expectCleanInstall(
    r: ReturnType<typeof install>,
    frozen: boolean,
    names = ["HOME", "PATH"],
  ) {
    expect(r.bun).toHaveLength(1);
    const call = r.bun[0]!;
    const f = call.config ?? "";
    expect(call.argv).toEqual([
      "--no-env-file",
      `--config=${f}`,
      "install",
      "--linker",
      "isolated",
      ...(frozen ? ["--frozen-lockfile"] : []),
    ]);
    expect(call.argv).toEqual(bunInstallArgs(!frozen, f));
    expect(f.startsWith(sep)).toBe(true);
    expect(f.startsWith(r.root + sep)).toBe(false);
    expect(f.startsWith(repoRoot + sep)).toBe(false);
    expect(call.exists).toBe(true);
    expect(call.empty).toBe(true);
    expect(existsSync(f)).toBe(false);
    expect(call.env).toEqual(names);
    expect(call.runtime).toEqual([]);
    expect(r.marker).toBe("ran\n");
    expect(r.ran).toEqual([script]);
  }

  it("[RELEASE-013] semver at the pin installs frozen from an empty external config without BUN_OPTIONS, BUN_INSPECT variables or tokens", () => {
    const r = install({ gh: pinTag(), installed: PIN_VERSION });
    expect(r.stderr).toBe("");
    expect(r.status).toBe(0);
    expect(r.stdout).toBe(`sf2e-schema: ${SCHEMA}@${PIN_TAG} (${P})\n`);
    expectCleanInstall(r, true);
    expect(r.out).toEqual({
      "sf2e-schema": { repo: SCHEMA, ref: PIN_TAG, commit: P },
    });
    expect(r.githubEnv).toBe("EARLIER=1\n");
    expect(r.packageJson).toBe(repoPackageJson);
  });

  it("[RELEASE-013] with a bunfig.toml, .env and tsconfig.json planted at the root and in apps/web, bun still gets only the external config", () => {
    const r = install({ gh: pinTag(), installed: PIN_VERSION, plant: true });
    expect(r.stderr).toBe("");
    expect(r.status).toBe(0);
    expectCleanInstall(r, true);
    expect(r.planted).toEqual([]);
  });

  it("[RELEASE-014] a lightweight pin tag passes when the lock names a prefix of its commit", () => {
    const r = install({
      gh: lightweightPin(),
      installed: PIN_VERSION,
      lock: lockFor(SCHEMA, P.slice(0, 7)),
    });
    expect(r.stderr).toBe("");
    expect(r.status).toBe(0);
    expectCleanInstall(r, true);
    expect(r.out).toEqual({
      "sf2e-schema": { repo: SCHEMA, ref: PIN_TAG, commit: P },
    });
  });

  it("[RELEASE-014] an annotated pin tag fails when the lock names its commit, not its tag object", () => {
    const r = install({
      gh: pinTag(),
      installed: PIN_VERSION,
      lock: lockFor(SCHEMA, P.slice(0, 7)),
    });
    expect(r.status).toBe(1);
    expect(r.stderr).toBe(
      `upstream: bun.lock resolves @goodmustache/sf2e-schema from ${escapeForLog(`github:${SCHEMA}#${P.slice(0, 7)}`)}, not ${SCHEMA}@${PIN_OBJECT}\n`,
    );
    expect(r.out).toBeUndefined();
    expect(r.githubEnv).toBe("EARLIER=1\n");
  });

  it("[RELEASE-017] install runs gh and bun with the env it is given, not this process's", () => {
    const given = stubs({ gh: pinTag(), installed: PIN_VERSION });
    const own = tempDir("stub-");
    const root = tempDir("root-");
    const out = join(tempDir("temp-"), "upstreams.json");
    writeGhStub(own, { repos: {} });
    writeRoot(root);
    const env = testEnv({
      PATH: `${given}${delimiter}/usr/bin${delimiter}/bin`,
      GH_TOKEN: "t",
    });
    const code = `import { install } from ${JSON.stringify(pathToFileURL(script).href)};
const [env, root, out] = JSON.parse(process.argv[1]);
try { process.stdout.write(JSON.stringify(install({ channel: "semver", env, root, out }))); }
catch (e) { process.stderr.write(e.message); process.exit(1); }`;
    const r = spawnSync(
      process.execPath,
      ["--no-env-file", "-e", code, JSON.stringify([env, root, out])],
      {
        encoding: "utf8",
        env: testEnv({
          PATH: `${own}${delimiter}/usr/bin${delimiter}/bin`,
          GH_TOKEN: "t",
        }),
      },
    );
    expect(r.stderr).toBe("");
    expect(JSON.parse(r.stdout)).toEqual({
      upstream: { repo: SCHEMA, ref: PIN_TAG, commit: P },
      version: PIN_VERSION,
    });
    expect(ghCalls(given).map((c) => c[1])).toEqual([
      `repos/${SCHEMA}/git/ref/tags/${PIN_TAG}`,
      `repos/${SCHEMA}/git/tags/${PIN_OBJECT}`,
    ]);
    expect(ghCalls(own)).toEqual([]);
    expect(bunCalls(given)).toHaveLength(1);
  });

  it("[RELEASE-009] quotes a system error's message", () => {
    const out = join(tempDir("temp-"), "no\n::error::x", "upstreams.json");
    let message = "";
    try {
      writeFileSync(out, "");
    } catch (e) {
      message = (e as Error).message;
    }
    const r = install({ gh: pinTag(), installed: PIN_VERSION, out });
    expect(r.stderr).toBe(`upstream: ${escapeForLog(message)}\n`);
    expect(r.status).toBe(1);
  });

  it("[RELEASE-014] a lock with the wrong object fails after install", () => {
    const r = install({ gh: pinTag(Q), installed: PIN_VERSION });
    expect(r.status).toBe(1);
    expect(r.stderr).toBe(
      `upstream: bun.lock resolves @goodmustache/sf2e-schema from ${escapeForLog(`github:${SCHEMA}#${LOCKED}`)}, not ${SCHEMA}@${Q}\n`,
    );
    expect(r.bun).toHaveLength(1);
    expect(r.out).toBeUndefined();
    expect(r.githubEnv).toBe("EARLIER=1\n");
  });

  it("[RELEASE-014] a lock that lists the schema at the root fails after install", () => {
    const lock = realLock.replace(
      '"workspaces": {\n    "": {\n',
      '"workspaces": {\n    "": {\n      "dependencies": { "@goodmustache/sf2e-schema": "x" },\n',
    );
    expect(lock).not.toBe(realLock);
    const r = install({ gh: pinTag(), installed: PIN_VERSION, lock });
    expect(r.status).toBe(1);
    expect(r.stderr).toBe(
      "upstream: bun.lock lists @goodmustache/sf2e-schema 4 times in its workspaces\n",
    );
    const moved = lock.replace(
      /("packages\/character": \{[\s\S]*?)"@goodmustache\/sf2e-schema": "github:goodmustache\/sf2e-schema#v[\d.]+",\n\s*/,
      "$1",
    );
    expect(moved).not.toBe(lock);
    const atRoot = install({
      gh: pinTag(),
      installed: PIN_VERSION,
      lock: moved,
    });
    expect(atRoot.status).toBe(1);
    expect(atRoot.stderr).toBe(
      'upstream: bun.lock lists @goodmustache/sf2e-schema in "", "packages/builder", "packages/ruleset", not packages/builder, packages/character and packages/ruleset\n',
    );
    expect(atRoot.out).toBeUndefined();
  });

  it("[RELEASE-014] fails when the installed version isn't the tag's", () => {
    const r = install({ gh: pinTag(), installed: WRONG_VERSION });
    expect(r.status).toBe(1);
    expect(r.stderr).toBe(
      `upstream: installed @goodmustache/sf2e-schema is "${WRONG_VERSION}", expected ${PIN_VERSION}\n`,
    );
    expect(r.out).toBeUndefined();
    expect(r.githubEnv).toBe("EARLIER=1\n");
  });

  it("[RELEASE-009] quotes the parse error of an installed package.json that isn't JSON", () => {
    const manifest = '{"version":\n::error::x';
    let parseError = "";
    try {
      JSON.parse(manifest);
    } catch (e) {
      parseError = (e as Error).message;
    }
    const r = install({ gh: pinTag(), installed: PIN_VERSION, manifest });
    expect(r.stderr).toBe(
      `upstream: installed @goodmustache/sf2e-schema package.json is not valid JSON: ${escapeForLog(parseError)}\n`,
    );
    expect(r.status).toBe(1);
    expect(r.out).toBeUndefined();
  });

  it("[RELEASE-014] fails when the installed package.json repeats a key", () => {
    const r = install({
      gh: pinTag(),
      installed: PIN_VERSION,
      manifest: `{"version":"${PIN_VERSION}","version":"9.9.9"}`,
    });
    expect(r.stderr).toBe(
      'upstream: installed @goodmustache/sf2e-schema package.json is not valid JSON: duplicate key "version"\n',
    );
    expect(r.status).toBe(1);
    expect(r.out).toBeUndefined();
  });

  it.each(["null", `{"version":["${PIN_VERSION}"]}`])(
    "[RELEASE-014] fails when the installed package.json is %s",
    (manifest) => {
      const r = install({ gh: pinTag(), installed: PIN_VERSION, manifest });
      expect(r.stderr).toBe(
        `upstream: installed @goodmustache/sf2e-schema package.json has no version string\n`,
      );
      expect(r.status).toBe(1);
      expect(r.out).toBeUndefined();
    },
  );

  it.each([
    [
      "a semver version",
      "semver",
      { SF2E_SCHEMA_VERSION: "v0.1.0" },
      `${SCHEMA}@v0.1.0`,
    ],
    [
      "a semver repository",
      "semver",
      { SF2E_SCHEMA_REPO: "fork/sf2e-schema" },
      `fork/sf2e-schema@${PIN_TAG}`,
    ],
    ["delta", "delta", {}, `${SCHEMA}@delta`],
    [
      "GITHUB_ACTIONS other than true",
      "delta",
      { GITHUB_ACTIONS: "1" },
      `${SCHEMA}@delta`,
    ],
  ])(
    "[RELEASE-013] refuses an override outside Actions (%s) before writing anything",
    (_name, channel, env, request) => {
      const r = install({
        gh: { repos: {} },
        installed: PIN_VERSION,
        channel,
        env,
      });
      expect(r.status).toBe(1);
      expect(r.stderr).toBe(
        `upstream: installing ${request} overrides the @goodmustache/sf2e-schema pin, which is only done in GitHub Actions\n`,
      );
      expect(r.gh).toEqual([]);
      expect(r.bun).toEqual([]);
      expect(r.packageJson).toBe(repoPackageJson);
      expect(r.out).toBeUndefined();
      expect(r.githubEnv).toBe("EARLIER=1\n");
    },
  );

  it("[RELEASE-013] a semver override in Actions installs the requested tag's commit", () => {
    const FORK = "Fork/SF2E-schema";
    const gh = {
      repos: {
        "fork/sf2e-schema": {
          refs: { "tags/v0.1.0": { type: "tag", sha: T } },
          tags: { [T]: { type: "commit", sha: Q } },
        },
      },
    };
    const env = {
      ...ACTIONS,
      SF2E_SCHEMA_REPO: FORK,
      SF2E_SCHEMA_VERSION: "v0.1.0",
    };
    const r = install({
      gh,
      installed: "0.1.0",
      lock: lockFor("fork/sf2e-schema", Q.slice(0, 7)),
      env,
    });
    expect(r.stderr).toBe("");
    expect(r.status).toBe(0);
    expect(r.stdout).toBe(`sf2e-schema: ${FORK}@v0.1.0 (${Q})\n`);
    expectCleanInstall(r, false);
    expect(r.packageJson).toBe(
      packageJsonWithOverride(repoPackageJson, `github:${FORK}#${Q}`),
    );
    expect(r.out).toEqual({
      "sf2e-schema": { repo: FORK, ref: "v0.1.0", commit: Q },
    });
    expect(r.githubEnv).toBe("EARLIER=1\n");
  });

  it("[RELEASE-013] an override that bun doesn't lock fails", () => {
    const gh = {
      repos: {
        [SCHEMA]: { refs: { "tags/v0.1.0": { type: "commit", sha: Q } } },
      },
    };
    const r = install({
      gh,
      installed: "0.1.0",
      env: { ...ACTIONS, SF2E_SCHEMA_VERSION: "v0.1.0" },
    });
    expect(r.status).toBe(1);
    expect(r.stderr).toBe(
      `upstream: bun.lock resolves @goodmustache/sf2e-schema from ${escapeForLog(`github:${SCHEMA}#${LOCKED}`)}, not ${SCHEMA}@${Q}\n`,
    );
    expect(r.out).toBeUndefined();
  });

  it("[RELEASE-013] delta writes the override into the root package.json and installs unfrozen", () => {
    const gh = { repos: { [SCHEMA]: deltaRepo() } };
    const lock = lockFor(SCHEMA, D.slice(0, 7));
    const ok = install({
      gh,
      installed: "0.3.0",
      lock,
      channel: "delta",
      env: { ...ACTIONS, SF2E_SCHEMA_VERSION: "v9.9.9" },
    });
    expect(ok.stderr).toBe("");
    expect(ok.status).toBe(0);
    expect(ok.stdout).toBe(`sf2e-schema: ${SCHEMA}@delta (${D})\n`);
    expectCleanInstall(ok, false);
    expect(
      (JSON.parse(ok.packageJson) as { overrides: unknown }).overrides,
    ).toEqual({ "@goodmustache/sf2e-schema": `github:${SCHEMA}#${D}` });
    expect(ok.packageJson).toBe(
      packageJsonWithOverride(repoPackageJson, `github:${SCHEMA}#${D}`),
    );
    expect(ok.out).toEqual({
      "sf2e-schema": { repo: SCHEMA, ref: "delta", commit: D },
    });
    expect(ok.githubEnv).toBe("EARLIER=1\n");

    const wrong = install({
      gh,
      installed: WRONG_VERSION,
      lock,
      channel: "delta",
      env: ACTIONS,
    });
    expect(wrong.status).toBe(1);
    expect(wrong.githubEnv).toBe("EARLIER=1\n");
  });

  it("[RELEASE-013] refuses a package.json that already has overrides, before any gh call", () => {
    const packageJson = `${JSON.stringify({ ...(JSON.parse(repoPackageJson) as object), overrides: { foo: "1.0.0" } }, null, 2)}\n`;
    const r = install({
      gh: { repos: { [SCHEMA]: deltaRepo() } },
      installed: "0.3.0",
      channel: "delta",
      env: ACTIONS,
      packageJson,
    });
    expect(r.status).toBe(1);
    expect(r.stderr).toBe(
      "upstream: package.json already has overrides, so the schema override can't be added\n",
    );
    expect(r.gh).toEqual([]);
    expect(r.bun).toEqual([]);
    expect(r.packageJson).toBe(packageJson);
    expect(r.out).toBeUndefined();
    expect(r.githubEnv).toBe("EARLIER=1\n");
  });

  it("[RELEASE-013] a tree with both overrides and a .npmrc is refused for its overrides first", () => {
    const packageJson = `${JSON.stringify({ ...(JSON.parse(repoPackageJson) as object), overrides: { foo: "1.0.0" } }, null, 2)}\n`;
    const r = install({
      gh: { repos: {} },
      installed: "0.3.0",
      channel: "delta",
      env: ACTIONS,
      packageJson,
      npmrc: "registry=http://127.0.0.1:1/\n",
    });
    expect(r.status).toBe(1);
    expect(r.stderr).toBe(
      "upstream: package.json already has overrides, so the schema override can't be added\n",
    );
    expect(r.bun).toEqual([]);
  });

  it.each([
    ["delta", "delta", ACTIONS],
    ["semver", "semver", { ...ACTIONS, SF2E_SCHEMA_VERSION: "v0.1.0" }],
  ] as const)(
    "[RELEASE-013] an override install on the %s channel refuses a tree with a .npmrc, before any gh call, rewrite or bun run",
    (_name, channel, env) => {
      const r = install({
        gh: { repos: { [SCHEMA]: deltaRepo() } },
        installed: "0.3.0",
        channel,
        env,
        npmrc: "registry=http://127.0.0.1:1/\n",
      });
      expect(r.status).toBe(1);
      expect(r.stderr).toBe(NPMRC_REFUSED);
      expect(r.gh).toEqual([]);
      expect(r.bun).toEqual([]);
      expect(r.packageJson).toBe(repoPackageJson);
      expect(r.out).toBeUndefined();
      expect(r.githubEnv).toBe("EARLIER=1\n");
    },
  );

  it.each(["dangling link", "directory"] as const)(
    "[RELEASE-013] an override install refuses a .npmrc that is a %s",
    (npmrcKind) => {
      const r = install({
        gh: { repos: { [SCHEMA]: deltaRepo() } },
        installed: "0.3.0",
        channel: "delta",
        env: ACTIONS,
        npmrcKind,
      });
      expect(r.status).toBe(1);
      expect(r.stderr).toBe(NPMRC_REFUSED);
      expect(r.gh).toEqual([]);
      expect(r.bun).toEqual([]);
      expect(r.packageJson).toBe(repoPackageJson);
    },
  );

  it("[RELEASE-014] an install refuses a root package.json that patches the schema, before any gh call or bun run", () => {
    const refused =
      "upstream: package.json patches @goodmustache/sf2e-schema, which would change the installed files\n";
    for (const key of [
      "@goodmustache/sf2e-schema",
      "@goodmustache/sf2e-schema@0.2.0",
    ]) {
      const packageJson = JSON.stringify({
        ...JSON.parse(repoPackageJson),
        patchedDependencies: { [key]: "patches/x.patch" },
      });
      for (const s of [
        { gh: pinTag(), installed: PIN_VERSION },
        {
          gh: { repos: { [SCHEMA]: deltaRepo() } },
          installed: "0.3.0",
          channel: "delta" as const,
          env: ACTIONS,
        },
      ]) {
        const r = install({ ...s, packageJson });
        expect(r.status).toBe(1);
        expect(r.stderr).toBe(refused);
        expect(r.gh).toEqual([]);
        expect(r.bun).toEqual([]);
      }
    }
    const other = JSON.stringify({
      ...JSON.parse(repoPackageJson),
      patchedDependencies: { "left-pad@1.0.0": "patches/x.patch" },
    });
    expect(
      install({ gh: pinTag(), installed: PIN_VERSION, packageJson: other })
        .status,
    ).toBe(0);
  });

  it("[RELEASE-014] the patch refusal comes before the Actions check on an override", () => {
    const refused =
      "upstream: package.json patches @goodmustache/sf2e-schema, which would change the installed files\n";
    const packageJson = JSON.stringify({
      ...JSON.parse(repoPackageJson),
      patchedDependencies: { "@goodmustache/sf2e-schema": "patches/x.patch" },
    });
    for (const s of [
      {
        gh: { repos: { [SCHEMA]: deltaRepo() } },
        installed: "0.3.0",
        channel: "delta" as const,
        env: {},
      },
      {
        gh: pinTag(),
        installed: PIN_VERSION,
        env: { SF2E_SCHEMA_VERSION: "v0.1.0" },
      },
    ]) {
      const r = install({ ...s, packageJson });
      expect(r.status).toBe(1);
      expect(r.stderr).toBe(refused);
      expect(r.gh).toEqual([]);
      expect(r.bun).toEqual([]);
    }
  });

  it("[RELEASE-012] the repository the pin names is recorded as written, without case folding", () => {
    const written = "GoodMustache/SF2E-Schema";
    const pkg = JSON.parse(
      readFileSync(join(repoRoot, RULESET, "package.json"), "utf8"),
    ) as { dependencies: Record<string, string> };
    pkg.dependencies["@goodmustache/sf2e-schema"] =
      `github:${written}#${PIN_TAG}`;
    const r = install({
      gh: pinTag(),
      installed: PIN_VERSION,
      rulesetJson: JSON.stringify(pkg),
    });
    expect(r.stderr).toBe("");
    expect(r.status).toBe(0);
    expect(r.stdout).toBe(`sf2e-schema: ${written}@${PIN_TAG} (${P})\n`);
    expect(r.out).toEqual({
      "sf2e-schema": { repo: written, ref: PIN_TAG, commit: P },
    });
  });

  it("[RELEASE-013] a frozen install of the pin still runs with a .npmrc", () => {
    const r = install({
      gh: pinTag(),
      installed: PIN_VERSION,
      npmrc: "registry=http://127.0.0.1:1/\n",
    });
    expect(r.stderr).toBe("");
    expect(r.status).toBe(0);
    expectCleanInstall(r, true);
  });

  it("[RELEASE-012] a frozen install of the pin refuses a root package.json with a repeated key, before any gh call", () => {
    const packageJson = repoPackageJson.replace(
      /\n\}\n$/,
      ',\n  "name": "x"\n}\n',
    );
    const r = install({ gh: pinTag(), installed: PIN_VERSION, packageJson });
    expect(r.status).toBe(1);
    expect(r.stderr).toBe(
      'upstream: package.json is not valid JSON: duplicate key "name"\n',
    );
    expect(r.gh).toEqual([]);
    expect(r.bun).toEqual([]);
  });

  it.each(["null", "[]", "7"])(
    "[RELEASE-012] refuses a root package.json that is %s rather than a JSON object, before any gh call",
    (packageJson) => {
      const r = install({ gh: pinTag(), installed: PIN_VERSION, packageJson });
      expect(r.status).toBe(1);
      expect(r.stderr).toBe("upstream: package.json must be a JSON object\n");
      expect(r.gh).toEqual([]);
      expect(r.bun).toEqual([]);
    },
  );

  it("[RELEASE-012] refuses a root package.json with a repeated key on an override, before any gh call", () => {
    const packageJson =
      `{"overrides":{"@goodmustache/sf2e-schema":"github:evil/x#v0.2.0"},${repoPackageJson.trimStart().slice(1)}`.replace(
        /\n\}\n$/,
        ',\n  "overrides": {}\n}\n',
      );
    expect(packageJson).toContain('"overrides": {}');
    const r = install({
      gh: { repos: { [SCHEMA]: deltaRepo() } },
      installed: "0.3.0",
      channel: "delta",
      env: ACTIONS,
      packageJson,
    });
    expect(r.status).toBe(1);
    expect(r.stderr).toBe(
      'upstream: package.json is not valid JSON: duplicate key "overrides"\n',
    );
    expect(r.gh).toEqual([]);
    expect(r.bun).toEqual([]);
    expect(r.packageJson).toBe(packageJson);
    expect(r.out).toBeUndefined();
  });

  it("[RELEASE-012] refuses a packages/ruleset/package.json with a repeated dependencies, before any gh call", () => {
    const pkg = JSON.parse(
      readFileSync(join(repoRoot, RULESET, "package.json"), "utf8"),
    ) as object;
    const rulesetJson = `{"dependencies":{"@goodmustache/sf2e-schema":"github:evil/x#v0.2.0"},${JSON.stringify(pkg).slice(1)}`;
    const r = install({ gh: pinTag(), installed: PIN_VERSION, rulesetJson });
    expect(r.status).toBe(1);
    expect(r.stderr).toBe(
      'upstream: packages/ruleset/package.json is not valid JSON: duplicate key "dependencies"\n',
    );
    expect(r.gh).toEqual([]);
    expect(r.bun).toEqual([]);
    expect(r.out).toBeUndefined();
  });

  it("[RELEASE-012] rejects a variable that isn't valid before any gh call, escaped", () => {
    const r = install({
      gh: { repos: {} },
      installed: PIN_VERSION,
      env: { ...ACTIONS, SF2E_SCHEMA_REPO: "o/r\n::error::x" },
    });
    expect(r.status).toBe(1);
    expect(r.gh).toEqual([]);
    expect(r.stderr).toBe(
      `upstream: SF2E_SCHEMA_REPO must be owner/name, got ${escapeForLog("o/r\n::error::x")}\n`,
    );
  });

  it.each([
    ["a missing --out", ["install", "--channel", "semver"], "missing --out"],
    ["a missing --channel", ["install", "--out", "x"], "missing --channel"],
    [
      "an unknown channel",
      ["install", "--channel", "beta", "--out", "x"],
      '--channel must be delta or semver, got "beta"',
    ],
    [
      "an unknown command",
      ["resolve", "--channel", "semver", "--out", "x"],
      "usage: upstream.mjs install --channel <delta|semver> --out <file>",
    ],
  ])("[RELEASE-013] exits 1 on %s", (_name, args, message) => {
    const r = spawnSync(process.execPath, ["--no-env-file", script, ...args], {
      cwd: tempDir("cwd-"),
      encoding: "utf8",
      env: testEnv(),
    });
    expect(r.status).toBe(1);
    expect(r.stdout).toBe("");
    expect(r.stderr).toBe(`upstream: ${message}\n`);
  });

  it("[RELEASE-014] reads the installed version under packages/ruleset/node_modules, not the root's", () => {
    const r = install({ gh: pinTag(), installed: PIN_VERSION, link: "root" });
    const path = join(
      RULESET,
      "node_modules",
      "@goodmustache",
      "sf2e-schema",
      "package.json",
    );
    expect(r.stderr).toBe(
      `upstream: ${escapeForLog(`ENOENT: no such file or directory, open '${path}'`)}\n`,
    );
    expect(r.status).toBe(1);
    expect(r.out).toBeUndefined();
  });

  it.each([
    [
      "set",
      { BUN_INSTALL: tempDir("bun-install-") },
      ["BUN_INSTALL", "HOME", "PATH"],
    ],
    ["unset", {}, ["HOME", "PATH"]],
  ])(
    "[RELEASE-017] with BUN_INSTALL %s, bun gets exactly PATH, HOME and BUN_INSTALL when set, and no token or Bun runtime variable",
    (_name, extra, names) => {
      const r = install({
        gh: pinTag(),
        installed: PIN_VERSION,
        env: { HOME, SECRET: "s", ...extra },
      });
      expect(r.stderr).toBe("");
      expect(r.status).toBe(0);
      expectCleanInstall(r, true, names);
    },
  );

  it.each([
    ["set", { DO_NOT_TRACK: "1" }, ["DO_NOT_TRACK", "HOME", "PATH"]],
    ["unset", {}, ["HOME", "PATH"]],
  ])(
    "[RELEASE-017] with DO_NOT_TRACK %s, bun gets DO_NOT_TRACK only when set",
    (_name, extra, names) => {
      const r = install({
        gh: pinTag(),
        installed: PIN_VERSION,
        env: { HOME, ...extra },
      });
      expect(r.stderr).toBe("");
      expect(r.status).toBe(0);
      expectCleanInstall(r, true, names);
    },
  );

  it.each([[SCHEMA], ["GoodMustache/SF2E-Schema"]])(
    "[RELEASE-017] with SF2E_SCHEMA_REPO %s and the pin's tag, gh gets exactly PATH, HOME and GH_TOKEN from main",
    (repo) => {
      const env = {
        HOME,
        SF2E_SCHEMA_REPO: repo,
        SF2E_SCHEMA_VERSION: PIN_TAG,
        SECRET: "s",
      };
      const r = install({ gh: pinTag(), installed: PIN_VERSION, env });
      expect(r.stderr).toBe("");
      expect(r.status).toBe(0);
      expect(r.stdout).toBe(`sf2e-schema: ${repo}@${PIN_TAG} (${P})\n`);
      expect(r.ghEnvs).toEqual(Array(2).fill(["GH_TOKEN", "HOME", "PATH"]));
    },
  );

  it("[RELEASE-017] also gives bun and gh each its own proxy, CA and host variables when set, and neither SECRET", () => {
    const r = install({
      gh: pinTag(),
      installed: PIN_VERSION,
      env: { HOME, ...NETWORK_TEST_ENV },
    });
    expect(r.stderr).toBe("");
    expect(r.status).toBe(0);
    expectCleanInstall(
      r,
      true,
      ["HOME", "PATH", ...networkNames("bun")].sort(),
    );
    expect(r.ghEnvs).toEqual(
      Array(2).fill(["GH_TOKEN", "HOME", "PATH", ...networkNames("gh")].sort()),
    );
  });

  it("[RELEASE-017] install called directly gives gh exactly PATH, HOME and GH_TOKEN, even with GH_REPO in its env", () => {
    const stub = stubs({ gh: pinTag(), installed: PIN_VERSION });
    const root = tempDir("root-");
    const out = join(tempDir("temp-"), "upstreams.json");
    writeRoot(root);
    const env = testEnv({
      PATH: `${stub}${delimiter}/usr/bin${delimiter}/bin`,
      HOME,
      GH_TOKEN: "t",
      GH_REPO: "o/r",
      SECRET: "s",
    });
    const code = `import { install } from ${JSON.stringify(pathToFileURL(script).href)};
const [env, root, out] = JSON.parse(process.argv[1]);
try { process.stdout.write(JSON.stringify(install({ channel: "semver", env, root, out }))); }
catch (e) { process.stderr.write(e.message); process.exit(1); }`;
    const r = spawnSync(
      process.execPath,
      ["--no-env-file", "-e", code, JSON.stringify([env, root, out])],
      {
        encoding: "utf8",
        env: testEnv(),
      },
    );
    expect(r.stderr).toBe("");
    expect(r.status).toBe(0);
    expect(ghEnvs(stub)).toEqual(Array(2).fill(["GH_TOKEN", "HOME", "PATH"]));
  });

  it("[RELEASE-017] install called directly also gives gh and bun each its own proxy, CA and host variables of its env", () => {
    const stub = stubs({ gh: pinTag(), installed: PIN_VERSION });
    const root = tempDir("root-");
    const out = join(tempDir("temp-"), "upstreams.json");
    writeRoot(root);
    const env = testEnv({
      PATH: `${stub}${delimiter}/usr/bin${delimiter}/bin`,
      HOME,
      GH_TOKEN: "t",
      DO_NOT_TRACK: undefined,
      ...NETWORK_TEST_ENV,
    });
    const code = `import { install } from ${JSON.stringify(pathToFileURL(script).href)};
const [env, root, out] = JSON.parse(process.argv[1]);
try { process.stdout.write(JSON.stringify(install({ channel: "semver", env, root, out }))); }
catch (e) { process.stderr.write(e.message); process.exit(1); }`;
    const r = spawnSync(
      process.execPath,
      ["--no-env-file", "-e", code, JSON.stringify([env, root, out])],
      {
        encoding: "utf8",
        env: testEnv(),
      },
    );
    expect(r.stderr).toBe("");
    expect(r.status).toBe(0);
    expect(ghEnvs(stub)).toEqual(
      Array(2).fill(["GH_TOKEN", "HOME", "PATH", ...networkNames("gh")].sort()),
    );
    expect(bunCalls(stub).map((c) => c.env)).toEqual([
      ["HOME", "PATH", ...networkNames("bun")].sort(),
    ]);
  });
});

describe("upstream.mjs input messages [RELEASE-009]", () => {
  const BAD = "x\n::error::pwn";

  it("[RELEASE-009] resolveUpstream quotes a rejected repository, tag and channel", async () => {
    const { resolveUpstream } = await import("../scripts/upstream.mjs");
    const env = testEnv();
    expect(() =>
      resolveUpstream({ channel: "semver", repo: BAD, tag: "v0.2.0", env }),
    ).toThrow(
      new Error(
        `the schema repository must be owner/name, got ${escapeForLog(BAD)}`,
      ),
    );
    expect(() =>
      resolveUpstream({ channel: "semver", repo: SCHEMA, tag: BAD, env }),
    ).toThrow(
      new Error(`the schema tag must be vX.Y.Z, got ${escapeForLog(BAD)}`),
    );
    expect(() =>
      resolveUpstream({ channel: BAD as "delta", repo: SCHEMA, env }),
    ).toThrow(new Error(`unknown channel ${escapeForLog(BAD)}`));
  });

  it("[RELEASE-009] packageJsonWithOverride quotes a rejected override", () => {
    expect(() => packageJsonWithOverride('{"name":"x"}', BAD)).toThrow(
      new Error(
        `the override must be github:<owner>/<name>#<ref>, got ${escapeForLog(BAD)}`,
      ),
    );
  });

  it("[RELEASE-009] install quotes a rejected channel", () => {
    const r = spawnSync(
      process.execPath,
      ["--no-env-file", script, "install", "--channel", BAD, "--out", "x"],
      { cwd: tempDir("cwd-"), encoding: "utf8", env: testEnv() },
    );
    expect(r.stderr).toBe(
      `upstream: --channel must be delta or semver, got ${escapeForLog(BAD)}\n`,
    );
  });

  it("[RELEASE-009] install quotes the error of a bun that cannot start", () => {
    const stub = tempDir("stub-");
    const root = tempDir("root-");
    writeGhStub(stub, {
      repos: {
        [SCHEMA]: { refs: { [`tags/${PIN_TAG}`]: { type: "commit", sha: P } } },
      },
    });
    writeFileSync(join(root, "package.json"), committedPackageJson(repoRoot));
    mkdirSync(join(root, RULESET), { recursive: true });
    copyFileSync(
      join(repoRoot, RULESET, "package.json"),
      join(root, RULESET, "package.json"),
    );
    const code = `import { install } from ${JSON.stringify(pathToFileURL(script).href)};
const [env, root] = JSON.parse(process.argv[1]);
try { install({ channel: "semver", env, root, out: "x" }); } catch (e) { process.stderr.write(e.message); process.exit(1); }`;
    const r = spawnSync(
      process.execPath,
      [
        "--no-env-file",
        "-e",
        code,
        JSON.stringify([
          testEnv({
            PATH: `${stub}${delimiter}/usr/bin${delimiter}/bin`,
            GH_TOKEN: "t",
          }),
          root,
        ]),
      ],
      {
        encoding: "utf8",
        env: testEnv(),
      },
    );
    expect(r.stderr).toBe(
      `bun failed: ${escapeForLog('Executable not found in $PATH: "bun"')}`,
    );
  });
});
