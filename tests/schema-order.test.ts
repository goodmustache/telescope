// SPDX-License-Identifier: Apache-2.0
// Tests for docs/specs/release.md: the order of semver releases across schema lines.
import { spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import { escapeForLog } from "../scripts/cli.mjs";
import { chooseSites } from "../scripts/pages.mjs";
import { checkOrder, lastRelease } from "../scripts/schema-order.mjs";
import { NETWORK_TEST_ENV, networkNames, testEnv } from "./helpers/env.ts";
import { writeBunStub } from "./helpers/bun-stub.ts";
import { ghEnvs, UNRECORDED_ENV } from "./helpers/gh.ts";
import {
  removeTempDirs,
  root,
  runJob,
  shells,
  tempDir,
  type State,
  type StubRelease,
} from "./helpers/workflow.ts";

// Tests here start processes, which can take seconds on a slow CI runner.
vi.setConfig({ testTimeout: 30_000 });

afterAll(removeTempDirs);

const SCHEMA = "goodmustache/sf2e-schema";
const REPO = "goodmustache/telescope";
const SHA = "a".repeat(40);
const RELEASES_CALL = [
  "api",
  `repos/${REPO}/releases?per_page=100`,
  "--paginate",
  "--slurp",
];
const wrong = (line: string, next: string) =>
  `this version is built with schema ${line}, but the next telescope release must be built with ${next}`;

describe("checkOrder", () => {
  it.each<[string, string[], string, string | undefined]>([
    [
      "no earlier release, the newest line",
      ["0.11", "0.12"],
      "0.12",
      undefined,
    ],
    ["the same line, none newer", ["0.11", "0.12"], "0.12", "0.12"],
    ["the next line", ["0.11", "0.12", "0.13"], "0.12", "0.11"],
    ["0.12 to 1.0", ["0.11", "0.12", "1.0", "1.1"], "1.0", "0.12"],
    ["the same line, its tags gone", ["0.11"], "0.12", "0.12"],
    ["a line that was never released", ["0.11", "0.13"], "0.13", "0.11"],
    ["lines out of order", ["0.13", "0.9", "0.12", "0.10"], "0.10", "0.9"],
    [
      "lines out of order, no release",
      ["0.9", "0.12", "0.10"],
      "0.12",
      undefined,
    ],
  ])("[RELEASE-019] passes: %s", (_name, released, building, last) => {
    expect(() => checkOrder({ released, building, last })).not.toThrow();
  });

  it.each<[string, string[], string, string | undefined, string]>([
    [
      "no earlier release, an older line",
      ["0.11", "0.12"],
      "0.11",
      undefined,
      "0.12",
    ],
    [
      "the same line with a newer one",
      ["0.11", "0.12"],
      "0.11",
      "0.11",
      "0.12",
    ],
    ["a skipped line", ["0.11", "0.12", "0.13"], "0.13", "0.11", "0.12"],
    ["an older line", ["0.11", "0.12"], "0.11", "0.12", "0.12"],
    ["a skipped 1.0", ["0.12", "1.0", "1.1"], "1.1", "0.12", "1.0"],
    ["lines out of order", ["0.10", "0.9", "0.12"], "0.12", "0.9", "0.10"],
  ])("[RELEASE-019] fails: %s", (_name, released, building, last, next) => {
    expect(() => checkOrder({ released, building, last })).toThrow(
      new Error(wrong(building, next)),
    );
  });

  it("[RELEASE-019] fails when no line is released", () => {
    expect(() =>
      checkOrder({ released: [], building: "0.12", last: undefined }),
    ).toThrow(new Error("the schema repository has no vX.Y.Z tag"));
  });
});

let nextId = 1;
/** An uploaded semver release with a site and a version.json built with `ref`. */
function release(
  tag: string,
  ref = "v0.12.0",
  over: Partial<StubRelease> = {},
): StubRelease {
  return {
    id: nextId++,
    tag_name: tag,
    draft: false,
    prerelease: false,
    assets: [
      { id: nextId++, name: "site.tar.gz", state: "uploaded" },
      {
        id: nextId++,
        name: "version.json",
        state: "uploaded",
        text: versionJson(ref),
      },
    ],
    ...over,
  };
}
const versionJson = (ref: string, over: Record<string, unknown> = {}) =>
  JSON.stringify({
    channel: "semver",
    version: "1.0.0",
    commit: SHA,
    upstreams: { "sf2e-schema": { repo: SCHEMA, ref, commit: SHA } },
    ...over,
  });
const siteAsset = (name: string, state: string | null = "uploaded") => ({
  id: nextId++,
  name,
  state,
});
const withSite = (tag: string, ...assets: StubRelease["assets"]) =>
  release(tag, "v0.12.0", { assets });

describe("lastRelease", () => {
  // The site rule is pages.mjs's too, so one table feeds both.
  it.each<[string, StubRelease[], string | undefined]>([
    ["none", [], undefined],
    [
      "the highest, out of order",
      [release("v1.9.0"), release("v1.10.0"), release("v1.2.0")],
      "v1.10.0",
    ],
    [
      "a draft",
      [release("v1.0.0"), release("v2.0.0", undefined, { draft: true })],
      "v1.0.0",
    ],
    [
      "a prerelease",
      [release("v1.0.0"), release("v2.0.0", undefined, { prerelease: true })],
      "v1.0.0",
    ],
    [
      "draft and prerelease as text",
      [
        release("v1.0.0"),
        release("v2.0.0", undefined, { draft: "false", prerelease: "false" }),
      ],
      "v2.0.0",
    ],
    ["no assets", [release("v1.0.0"), withSite("v2.0.0")], "v1.0.0"],
    [
      "a site that isn't uploaded",
      [
        release("v1.0.0"),
        withSite("v2.0.0", siteAsset("site.tar.gz", "starter")),
      ],
      "v1.0.0",
    ],
    [
      "a site with no state",
      [release("v1.0.0"), withSite("v2.0.0", siteAsset("site.tar.gz", null))],
      "v2.0.0",
    ],
    [
      "a rebuilt site",
      [release("v1.0.0"), withSite("v2.0.0", siteAsset("site-7-1.tar.gz"))],
      "v2.0.0",
    ],
    [
      "a delta build's site",
      [
        release("v1.0.0"),
        withSite("v2.0.0", siteAsset(`site-${SHA}-7-1.tar.gz`)),
      ],
      "v1.0.0",
    ],
    [
      "other asset names",
      [
        release("v1.0.0"),
        withSite(
          "v2.0.0",
          siteAsset("site-7.tar.gz"),
          siteAsset("version.json"),
        ),
      ],
      "v1.0.0",
    ],
    [
      "tags that aren't vX.Y.Z",
      [
        release("v1.0.0"),
        release("delta"),
        release("2.0.0"),
        release("v2.0.0-rc.1"),
        release("v02.0.0"),
      ],
      "v1.0.0",
    ],
  ])(
    "[RELEASE-019] picks the release the Pages root serves: %s",
    (_name, releases, tag) => {
      expect(lastRelease(releases, "9.9.9")?.tag_name).toBe(tag);
      const site = () => chooseSites({ releases });
      if (tag === undefined) expect(site).toThrow("no site to publish");
      else expect(site().root.tag).toBe(tag);
    },
  );

  it("[RELEASE-019] leaves out the version being released", () => {
    const releases = [release("v1.0.0"), release("v1.1.0")];
    expect(lastRelease(releases, "1.1.0")?.tag_name).toBe("v1.0.0");
    expect(lastRelease([release("v1.1.0")], "1.1.0")).toBeUndefined();
  });

  it("[RELEASE-019] refuses a published release whose tag_name isn't a string, as pages.mjs does", () => {
    const releases = [release("v1.0.0"), { ...release(""), tag_name: 7 }];
    const message = 'a release\'s tag_name must be a string, got "7"';
    expect(() => lastRelease(releases as never, "9.9.9")).toThrow(message);
    expect(() => chooseSites({ releases: releases as never })).toThrow(message);
    const draft = [
      release("v1.0.0"),
      { ...release(""), tag_name: 7, draft: true },
    ];
    expect(lastRelease(draft as never, "9.9.9")?.tag_name).toBe("v1.0.0");
  });
});

/** A checkout with the root package.json at `version`, and the schema pinned in packages/ruleset. */
function checkout(version = "1.2.3", pin = `github:${SCHEMA}#v0.12.0`) {
  const dir = tempDir("order-");
  mkdirSync(join(dir, "packages", "ruleset"), { recursive: true });
  writeFileSync(join(dir, "package.json"), JSON.stringify({ version }));
  writeFileSync(
    join(dir, "packages", "ruleset", "package.json"),
    JSON.stringify({ dependencies: { "@goodmustache/sf2e-schema": pin } }),
  );
  return dir;
}
const upstreams = (ref: string, repo = SCHEMA) =>
  JSON.stringify({ "sf2e-schema": { repo, ref, commit: SHA } });
const tags = (...names: string[]) =>
  Object.fromEntries(
    names.map((n) => [`tags/${n}`, { type: "commit", sha: SHA }]),
  );

interface Input {
  tags?: string[];
  releases?: StubRelease[];
  /** The schema tag being built. */
  ref?: string;
  file?: string;
  rebuild?: string;
  repo?: string;
  version?: string;
  pin?: string;
  state?: Partial<State>;
}
/** Runs the check against the stub gh, with the schema's tags and telescope's releases on GitHub. */
async function check(i: Input = {}) {
  const work = checkout(i.version, i.pin);
  writeFileSync(
    join(work, "upstreams.json"),
    i.file ?? upstreams(i.ref ?? "v0.12.0"),
  );
  const r = await runJob({
    job: "build-semver",
    shell: shells[0]!,
    work,
    pagesBase: "",
    steps: [
      {
        name: "check",
        env: { GH_TOKEN: "t", GITHUB_REPOSITORY: i.repo ?? REPO },
        run: `bun '${join(root, "scripts/schema-order.mjs")}' check --upstreams upstreams.json --rebuild ${i.rebuild ?? "false"}`,
      },
    ],
    state: {
      repos: {
        [SCHEMA]: { refs: tags(...(i.tags ?? ["v0.11.0", "v0.12.0"])) },
        [REPO]: { releases: i.releases ?? [] },
        ...i.state?.repos,
      },
      fail: i.state?.fail ?? [],
    },
  });
  expect(r.writes).toEqual([]);
  return r;
}
/** The error the check prints, with nothing else. */
const failure = (message: string) => `schema-order: ${message}\n`;

describe("schema-order.mjs check", () => {
  it.each<[string, Input]>([
    ["no earlier release", {}],
    [
      "a patch on the same line",
      {
        ref: "v0.12.1",
        tags: ["v0.12.1", "v0.11.0", "v0.12.0"],
        releases: [release("v1.0.0")],
      },
    ],
    [
      "the next line, tags and releases out of order over several pages",
      {
        ref: "v0.11.0",
        tags: ["v0.12.0", "v0.9.0", "v0.13.0", "v0.10.0", "v0.11.0", "v0.11.1"],
        releases: [
          release("v0.9.0", "v0.9.0"),
          release("v1.1.0", "v0.10.0"),
          release("v1.0.0", "v0.9.0"),
        ],
      },
    ],
    [
      "0.12 to 1.0",
      {
        ref: "v1.0.0",
        tags: ["v0.12.0", "v1.0.0"],
        releases: [release("v1.0.0")],
      },
    ],
    [
      "tags that aren't vX.Y.Z",
      { tags: ["v0.12.0", "v0.13.0-rc.1", "v0.13", "v1", "v00.13.0", "vnext"] },
    ],
    [
      "this version already released",
      {
        ref: "v0.11.0",
        version: "1.1.0",
        releases: [release("v1.0.0", "v0.10.0"), release("v1.1.0", "v0.11.0")],
      },
    ],
    [
      "draft, prerelease and site-less releases",
      {
        releases: [
          release("v1.0.0", "v0.11.0"),
          release("v2.0.0", "v0.12.0", { draft: true }),
          release("v2.1.0", "bad", { prerelease: true }),
          release("v2.2.0", "bad", { assets: [] }),
        ],
      },
    ],
  ])("[RELEASE-019] passes: %s", async (_name, input) => {
    const r = await check(input);
    expect(r.output).toMatch(
      /^schema [\d.]+ is the line the next telescope release must be built with\n$/,
    );
    expect(r.ok).toBe(true);
    expect(r.calls).toContainEqual([
      "api",
      `repos/${SCHEMA}/git/matching-refs/tags/v?per_page=100`,
      "--paginate",
      "--slurp",
    ]);
    expect(r.calls).toContainEqual(RELEASES_CALL);
  });

  it.each<[string, Input, string, string]>([
    [
      "no earlier release and an older line",
      { ref: "v0.11.0" },
      "0.11",
      "0.12",
    ],
    [
      "the same line with a newer one",
      { ref: "v0.11.0", releases: [release("v1.0.0", "v0.11.0")] },
      "0.11",
      "0.12",
    ],
    [
      "a skipped line",
      {
        ref: "v0.13.0",
        tags: ["v0.11.0", "v0.12.0", "v0.13.0"],
        releases: [release("v1.0.0", "v0.11.0")],
      },
      "0.13",
      "0.12",
    ],
  ])("[RELEASE-019] fails: %s", async (_name, input, line, next) => {
    const r = await check(input);
    expect(r.ok).toBe(false);
    expect(r.output).toBe(failure(wrong(line, next)));
  });

  it("[RELEASE-019] downloads the last release's version.json by its asset id", async () => {
    const last = release("v1.1.0");
    const r = await check({ releases: [release("v1.0.0"), last] });
    expect(r.calls.filter((c) => c[1]!.includes("/assets/"))).toEqual([
      [
        "api",
        `repos/${REPO}/releases/assets/${last.assets[1]!.id}`,
        "-H",
        "Accept: application/octet-stream",
      ],
    ]);
  });

  it("[RELEASE-019] reads the released lines of the upstreams file's repository", async () => {
    const r = await check({
      file: upstreams("v0.13.0", "goodmustache/other"),
      state: { repos: { "goodmustache/other": { refs: tags("v0.13.0") } } },
    });
    expect(r.output).toContain("schema 0.13 is the line");
    expect(r.ok).toBe(true);
  });

  it("[RELEASE-019] a rebuild passes with a notice and no gh call", async () => {
    const r = await check({ rebuild: "true", ref: "v0.11.0" });
    expect(r.output).toBe(
      "::notice::the release order isn't checked: this is a rebuild\n",
    );
    expect(r.ok).toBe(true);
    expect(r.calls).toEqual([]);
  });

  it.each([
    ["another owner", "fork/telescope", undefined],
    [
      "a fork's own pin",
      "goodmustache/telescope",
      "github:fork/sf2e-schema#v0.12.0",
    ],
  ])(
    "[RELEASE-019] a fork passes with a notice and no gh call: %s",
    async (_name, repo, pin) => {
      const r = await check({ repo, ...(pin && { pin }), ref: "v0.11.0" });
      expect(r.output).toBe(
        `::notice::the release order isn't checked: ${escapeForLog(repo)} is a fork\n`,
      );
      expect(r.ok).toBe(true);
      expect(r.calls).toEqual([]);
    },
  );

  it.each([
    [
      "an owner that differs only by case",
      "GoodMustache/telescope",
      `github:${SCHEMA}#v0.12.0`,
    ],
    ["an empty GITHUB_REPOSITORY", "", `github:${SCHEMA}#v0.12.0`],
    [
      "a pin whose owner differs only by case",
      REPO,
      "github:GOODMUSTACHE/sf2e-schema#v0.12.0",
    ],
  ])("[RELEASE-019] is checked: %s", async (_name, repo, pin) => {
    const r = await check({ repo, pin, ref: "v0.11.0" });
    expect(r.output).toBe(failure(wrong("0.11", "0.12")));
    expect(r.ok).toBe(false);
  });

  const site = () => siteAsset("site.tar.gz");
  const version = (text: string, state = "uploaded") => ({
    ...siteAsset("version.json", state),
    text,
  });
  it.each<[string, StubRelease["assets"]]>([
    ["is missing", [site()]],
    ["isn't uploaded", [site(), version(versionJson("v0.12.0"), "starter")]],
    ["isn't JSON", [site(), version("{")]],
    [
      "is of channel delta",
      [site(), version(versionJson("v0.12.0", { channel: "delta" }))],
    ],
    [
      "has no sf2e-schema",
      [site(), version(versionJson("v0.12.0", { upstreams: {} }))],
    ],
    ["has the ref delta", [site(), version(versionJson("delta"))]],
    ["has a ref that isn't vX.Y.Z", [site(), version(versionJson("v0.12"))]],
  ])(
    "[RELEASE-019] fails when the last release's version.json %s",
    async (_name, assets) => {
      const r = await check({
        releases: [release("v1.0.0"), release("v1.1.0", undefined, { assets })],
      });
      expect(r.output).toBe(
        failure(
          `${REPO}'s release v1.1.0 has no version.json with a sf2e-schema release`,
        ),
      );
      expect(r.ok).toBe(false);
    },
  );

  it.each<[string, string, number, string]>([
    ["the tags", "matching-refs", 404, `repository "${SCHEMA}" not found`],
    [
      "the tags",
      "matching-refs",
      500,
      `gh api "repos/${SCHEMA}/git/matching-refs/tags/v?per_page=100" failed (exit 1): "gh: Server Error (HTTP 500)"`,
    ],
    ["the releases", "/releases\\?", 404, `repository "${REPO}" not found`],
    [
      "the releases",
      "/releases\\?",
      500,
      `gh api "repos/${REPO}/releases?per_page=100" failed (exit 1): "gh: Server Error (HTTP 500)"`,
    ],
    [
      "version.json",
      "releases/assets",
      404,
      `${REPO}'s release v1.0.0 has no version.json with a sf2e-schema release`,
    ],
    [
      "version.json",
      "releases/assets",
      500,
      `gh api "repos/${REPO}/releases/assets/5" failed (exit 1): "gh: Server Error (HTTP 500)"`,
    ],
  ])(
    "[RELEASE-019] fails when reading %s fails: %s %i",
    async (_name, match, status, message) => {
      const r = await check({
        releases: [
          release("v1.0.0", undefined, {
            assets: [site(), { ...version(versionJson("v0.12.0")), id: 5 }],
          }),
        ],
        state: { fail: [{ match, status }] },
      });
      expect(r.output).toBe(failure(message));
      expect(r.ok).toBe(false);
    },
  );

  const TAGS_ANSWER = "GET git/matching-refs/tags/v";
  it.each<[string, string, string, unknown, string]>([
    [
      "tags that aren't JSON",
      SCHEMA,
      TAGS_ANSWER,
      { raw: "x" },
      "the tags listing is not valid JSON",
    ],
    [
      "tags that aren't pages",
      SCHEMA,
      TAGS_ANSWER,
      { a: 1 },
      "the tags listing must be a list of pages of objects",
    ],
    [
      "a page that isn't a list",
      SCHEMA,
      TAGS_ANSWER,
      [{ ref: "refs/tags/v0.12.0" }],
      "the tags listing must be a list of pages of objects",
    ],
    [
      "a tag that isn't an object",
      SCHEMA,
      TAGS_ANSWER,
      [[null]],
      "the tags listing must be a list of pages of objects",
    ],
    [
      "a tag with no ref",
      SCHEMA,
      TAGS_ANSWER,
      [[{ ref: 7 }]],
      'a tag\'s ref must be a string, got "7"',
    ],
    [
      "no release tag",
      SCHEMA,
      TAGS_ANSWER,
      [[]],
      "the schema repository has no vX.Y.Z tag",
    ],
    [
      "releases that aren't pages",
      REPO,
      "GET releases",
      {},
      "the releases listing must be a list of pages of objects",
    ],
    [
      "a release that isn't an object",
      REPO,
      "GET releases",
      [["x"]],
      "the releases listing must be a list of pages of objects",
    ],
    [
      "assets that aren't a list",
      REPO,
      "GET releases",
      [[{ tag_name: "v1.0.0" }]],
      "release v1.0.0 must have a list of assets",
    ],
    [
      "an asset id of 0",
      REPO,
      "GET releases",
      [
        [
          {
            tag_name: "v1.0.0",
            assets: [{ name: "site.tar.gz" }, { name: "version.json", id: 0 }],
          },
        ],
      ],
      'an asset\'s id must be a positive integer, got "0"',
    ],
    [
      "an asset id that isn't one",
      REPO,
      "GET releases",
      [
        [
          {
            tag_name: "v1.0.0",
            assets: [
              { name: "site.tar.gz" },
              { name: "version.json", id: "x\n::error::pwn" },
            ],
          },
        ],
      ],
      `an asset's id must be a positive integer, got ${escapeForLog("x\n::error::pwn")}`,
    ],
  ])(
    "[RELEASE-019] refuses %s from GitHub",
    async (_name, repo, path, answer, message) => {
      const r = await check({
        state: {
          repos: {
            [repo]: {
              ...(repo === REPO && { releases: [] }),
              answers: { [path]: answer },
            },
          },
        },
      });
      expect(r.ok).toBe(false);
      expect(r.output.startsWith("schema-order: ")).toBe(true);
      expect(r.output).toContain(message);
      expect(r.output.trimEnd()).not.toContain("\n");
    },
  );

  it.each<[string, string, string]>([
    ["text that isn't JSON", "{", "upstreams file is not valid JSON"],
    [
      "no sf2e-schema",
      "{}",
      "the upstreams file must name sf2e-schema with an owner/name repo and a vX.Y.Z ref",
    ],
    ["null", "null", "the upstreams file must name sf2e-schema with"],
    [
      "a delta ref",
      upstreams("delta"),
      "the upstreams file must name sf2e-schema with",
    ],
    [
      "a bad repository",
      upstreams("v0.12.0", "../x"),
      "the upstreams file must name sf2e-schema with",
    ],
    [
      "a repository in a list",
      JSON.stringify({ "sf2e-schema": { repo: [SCHEMA], ref: "v0.12.0" } }),
      "the upstreams file must name sf2e-schema with",
    ],
  ])(
    "[RELEASE-019] refuses an upstreams file with %s, before any gh call",
    async (_name, file, message) => {
      const r = await check({ file });
      expect(r.ok).toBe(false);
      expect(r.output).toContain(message);
      expect(r.calls).toEqual([]);
    },
  );

  it("[RELEASE-019] refuses a GITHUB_REPOSITORY that isn't owner/name", async () => {
    const r = await check({ repo: "a/b/c" });
    expect(r.ok).toBe(false);
    expect(r.output).toContain("owner/name");
    expect(r.calls).toEqual([]);
  });

  it("[RELEASE-019] refuses a root package.json without a version", async () => {
    const r = await check({ version: "x" });
    expect(r.ok).toBe(false);
    expect(r.output).toBe(
      failure('package.json version "x" is not X.Y.Z without leading zeros'),
    );
    expect(r.calls).toEqual([]);
  });

  /** Runs the script directly, with a gh that answers every call with an empty listing. */
  const direct = (args: string[], env: Record<string, string> = {}) => {
    const dir = tempDir("gh-");
    writeBunStub(
      dir,
      "gh",
      `const names = Object.keys(process.env).sort();
require("node:fs").appendFileSync(__dirname + "/envs.log", JSON.stringify(names) + "\\n");
process.stdout.write('[[{"ref":"refs/tags/v0.12.0","draft":true}]]');`,
    );
    const work = checkout();
    writeFileSync(join(work, "upstreams.json"), upstreams("v0.12.0"));
    const r = spawnSync(
      process.execPath,
      ["--no-env-file", join(root, "scripts/schema-order.mjs"), ...args],
      {
        cwd: work,
        encoding: "utf8",
        env: testEnv({
          PATH: `${dir}:${process.env["PATH"]}`,
          HOME: work,
          GH_TOKEN: "t",
          ...env,
        }),
      },
    );
    const envs = ghEnvs(dir).map((names) =>
      names.filter((k) => !UNRECORDED_ENV.includes(k)),
    );
    return { ...r, envs };
  };

  it.each<[string, string[], string]>([
    ["no command", [], "usage: schema-order.mjs check"],
    ["another command", ["plan"], "usage: schema-order.mjs check"],
    ["no --rebuild", ["check", "--upstreams", "upstreams.json"], "--rebuild"],
    [
      "an empty --rebuild",
      ["check", "--upstreams", "upstreams.json", "--rebuild", ""],
      "--rebuild must be true or false",
    ],
    [
      "another --rebuild",
      ["check", "--upstreams", "upstreams.json", "--rebuild", "yes"],
      "--rebuild must be true or false",
    ],
    [
      "a missing upstreams file",
      ["check", "--upstreams", "nope.json", "--rebuild", "false"],
      "cannot read upstreams file",
    ],
  ])("[RELEASE-019] fails on %s", (_name, args, message) => {
    const r = direct(args);
    expect(r.status).toBe(1);
    expect(r.stdout).toBe("");
    expect(r.stderr).toContain(message);
    expect(r.envs).toEqual([]);
  });

  it("[RELEASE-017] [RELEASE-019] gives gh only PATH, HOME, GH_TOKEN and the network variables, and defaults to goodmustache/telescope", () => {
    const r = direct(
      ["check", "--upstreams", "upstreams.json", "--rebuild", "false"],
      {
        ...NETWORK_TEST_ENV,
        GH_REPO: "o/r",
        SECRET: "s",
      },
    );
    expect(r.stderr).toBe("");
    expect(r.status).toBe(0);
    const names = ["GH_TOKEN", "HOME", "PATH", ...networkNames("gh")].sort();
    expect(r.envs).toEqual([names, names]);
  });
});
