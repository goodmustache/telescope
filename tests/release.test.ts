// SPDX-License-Identifier: Apache-2.0
// Tests for docs/specs/release.md (RELEASE-001 to RELEASE-003).
import { testEnv } from "./helpers/env.ts";
import { escapeForLog } from "../scripts/cli.mjs";
import { BAD_VERSIONS } from "./helpers/workflow.ts";
import { gitWrapper } from "./helpers/git-wrapper.ts";
import { removeTempDirs } from "./helpers/temp.ts";
import { wording } from "./helpers/wording.ts";
import { execFileSync, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, dirname, join } from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import {
  changelogSection,
  checkVersion,
  compareVersions,
  latestTag,
  parseVersion,
  planManual,
  tagVersion,
  planPush,
  releaseTags,
} from "../scripts/release.mjs";

// Tests here start processes, which can take seconds on a slow CI runner.
vi.setConfig({ testTimeout: 30_000 });

const script = join(import.meta.dirname, "..", "scripts", "release.mjs");
const dirs: string[] = [];

// Without the user's configuration: no signing, hooks or templates, and an identity of its own.
const ENV = testEnv();
const GIT = [
  "-c",
  "commit.gpgsign=false",
  "-c",
  "tag.gpgsign=false",
  "-c",
  "user.name=t",
  "-c",
  "user.email=t@example.com",
];

function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  dirs.push(dir);
  return dir;
}

function tempRepo(): { dir: string; git: (...args: string[]) => string } {
  const r = repoAt(tempDir("release-"));
  r.git("init", "-q", "-b", "main");
  return r;
}

function repoAt(dir: string): {
  dir: string;
  git: (...args: string[]) => string;
} {
  const git = (...args: string[]) =>
    execFileSync("git", [...GIT, ...args], {
      cwd: dir,
      encoding: "utf8",
      stdio: "pipe",
      env: ENV,
    }).trim();
  return { dir, git };
}

function commitVersion(
  r: { dir: string; git: (...args: string[]) => string },
  version: string | undefined,
  message = "c",
): string {
  writeFileSync(
    join(r.dir, "package.json"),
    JSON.stringify(
      version === undefined ? { name: "x" } : { name: "x", version },
    ),
  );
  r.git("add", ".");
  r.git("commit", "-q", "--allow-empty", "-m", message);
  return r.git("rev-parse", "HEAD");
}

function cli(dir: string, ...args: string[]) {
  return spawnSync(process.execPath, ["--no-env-file", script, ...args], {
    cwd: dir,
    encoding: "utf8",
    env: testEnv({ GIT_CEILING_DIRECTORIES: dirname(dir) }),
  });
}

function parseOutput(stdout: string): Record<string, string> {
  return Object.fromEntries(
    stdout
      .trim()
      .split("\n")
      .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)]),
  );
}

afterAll(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
  removeTempDirs();
});

const changelog =
  "# Changelog\n\n## 0.3.0\n\nAdded things.\n\n## 0.2.0\n\nOlder.\n";
const NO_TAG =
  "v0.3.0 has no tag, and this push doesn't change the version. If no run is publishing it, a manual semver run of publish.yml releases it";

describe("versions", () => {
  it.each(["01.0.0", "0.3", "v0.3.0", "0.3.0-rc.1", "0.3.0 ", "1.2.3.4", ""])(
    "[RELEASE-001] parseVersion rejects anything but an exact X.Y.Z without leading zeros %j",
    (bad) => {
      expect(parseVersion(bad), bad).toBeUndefined();
    },
  );

  it("[RELEASE-001] parseVersion reads an exact X.Y.Z numerically", () => {
    expect(parseVersion("0.10.3")).toEqual([0, 10, 3]);
  });

  it("[RELEASE-001] parseVersion and tagVersion accept only strings", () => {
    expect(parseVersion(["1.0.0"] as unknown as string)).toBeUndefined();
    expect(tagVersion(["v1.0.0"] as unknown as string)).toBeUndefined();
    expect(
      tagVersion({ toString: () => "v1.0.0" } as unknown as string),
    ).toBeUndefined();
  });

  it.each([
    "v1.0.0\n::error::x",
    "x\nv1.0.0",
    "vnext",
    "1.0.0",
    "v1.0",
    "v01.0.0",
  ])(
    "[RELEASE-001] tagVersion rejects anything but a whole vX.Y.Z %j",
    (bad) => {
      expect(tagVersion(bad), bad).toBeUndefined();
    },
  );

  it("[RELEASE-001] tagVersion reads the version of a whole vX.Y.Z", () => {
    expect(tagVersion("v1.0.0")).toBe("1.0.0");
  });

  it("[RELEASE-001] compareVersions compares numerically and throws on a malformed version", () => {
    expect(compareVersions("0.10.0", "0.9.1")).toBeGreaterThan(0);
    expect(compareVersions("0.2.0", "0.2.0")).toBe(0);
    expect(compareVersions("1.0.0", "2.0.0")).toBeLessThan(0);
    expect(() => compareVersions("0.3", "0.3.0")).toThrow(
      new Error('malformed version "0.3"'),
    );
  });
});

describe("checkVersion", () => {
  const cases: [
    string,
    string,
    string | undefined,
    string,
    string | undefined,
  ][] = [
    ["equal to the latest tag", "0.2.0", "v0.2.0", "", undefined],
    ["0.0.0 with no tag", "0.0.0", undefined, "", undefined],
    [
      "above the latest tag with a section",
      "0.3.0",
      "v0.2.0",
      "## 0.3.0\n\nNotes.\n",
      undefined,
    ],
    [
      "above the latest tag without a section",
      "0.3.0",
      "v0.2.0",
      "## 0.2.0\n\nNotes.\n",
      'CHANGELOG.md has no section for version "0.3.0"',
    ],
    [
      "above the latest tag with an empty section",
      "0.3.0",
      "v0.2.0",
      "## 0.3.0\n\n## 0.2.0\n\nNotes.\n",
      'CHANGELOG.md has no section for version "0.3.0"',
    ],
    [
      "below the latest tag",
      "0.1.0",
      "v0.2.0",
      "## 0.1.0\n\nNotes.\n",
      'version "0.1.0" is below the latest tag "v0.2.0"',
    ],
    [
      "numerically below the latest tag",
      "0.9.1",
      "v0.10.0",
      "## 0.9.1\n\nNotes.\n",
      'version "0.9.1" is below the latest tag "v0.10.0"',
    ],
    [
      "no tag and no section",
      "0.1.0",
      undefined,
      "",
      'CHANGELOG.md has no section for version "0.1.0"',
    ],
    [
      "no tag with a section",
      "0.1.0",
      undefined,
      "## 0.1.0\n\nNotes.\n",
      undefined,
    ],
    [
      "leading zeros",
      "01.0.0",
      undefined,
      "## 01.0.0\n\nNotes.\n",
      'version "01.0.0" is not X.Y.Z without leading zeros',
    ],
    [
      "two components",
      "0.3",
      "v0.2.0",
      "## 0.3\n\nNotes.\n",
      'version "0.3" is not X.Y.Z without leading zeros',
    ],
    [
      "a v prefix",
      "v0.3.0",
      "v0.2.0",
      "## 0.3.0\n\nNotes.\n",
      'version "v0.3.0" is not X.Y.Z without leading zeros',
    ],
    [
      "a pre-release",
      "0.3.0-rc.1",
      "v0.2.0",
      "## 0.3.0-rc.1\n\nNotes.\n",
      'version "0.3.0-rc.1" is not X.Y.Z without leading zeros',
    ],
  ];
  it.each(cases)(
    "[RELEASE-001] %s",
    (_name, version, latest, log, expected) => {
      const problem = checkVersion({
        version,
        ...(latest === undefined ? {} : { latest }),
        changelog: log,
      });
      expect(problem).toBe(expected);
    },
  );
});

describe("check command", () => {
  it("[RELEASE-001] exits 1 outside a git repository", () => {
    const dir = tempDir("release-nogit-");
    writeFileSync(
      join(dir, "package.json"),
      JSON.stringify({ version: "0.0.0" }),
    );
    const r = cli(dir, "check");
    expect(r.status, r.stdout + r.stderr).toBe(1);
  });

  it("[RELEASE-001] passes with a missing changelog when V equals the latest tag, and fails when it is above", () => {
    const r = tempRepo();
    commitVersion(r, "0.2.0");
    r.git("tag", "v0.2.0");
    expect(cli(r.dir, "check").status).toBe(0);
    commitVersion(r, "0.3.0");
    const bad = cli(r.dir, "check");
    expect(bad.status).toBe(1);
    expect(bad.stderr).toBe(
      `release: CHANGELOG.md has no section for version "0.3.0"\n`,
    );
    writeFileSync(join(r.dir, "CHANGELOG.md"), "## 0.3.0\n\nNotes.\n");
    expect(cli(r.dir, "check").status).toBe(0);
  });
});

describe("releaseTags", () => {
  it("[RELEASE-002] lists release tags highest first and limits to merged tags on request", () => {
    const r = tempRepo();
    commitVersion(r, "0.1.0");
    r.git("tag", "v0.2.0");
    r.git("tag", "v0.10.0");
    r.git("tag", "v0.11.0-rc.1");
    r.git("tag", "vnext");
    r.git("switch", "-q", "-c", "side");
    commitVersion(r, "0.1.1");
    r.git("tag", "v0.9.1");
    r.git("switch", "-q", "main");
    expect(releaseTags(r.dir, ENV)).toEqual(["v0.10.0", "v0.9.1", "v0.2.0"]);
    expect(releaseTags(r.dir, ENV, { merged: true })).toEqual([
      "v0.10.0",
      "v0.2.0",
    ]);
  });

  it("[RELEASE-002] throws when git fails", () => {
    const dir = tempDir("release-nogit-");
    const env = testEnv({ GIT_CEILING_DIRECTORIES: dirname(dir) });
    expect(() => releaseTags(dir, env)).toThrow(
      wording('git tag failed (exit 128): "', '"', { line: false }),
    );
    expect(() => releaseTags(dir, env)).toThrow(/: "fatal: /);
  });
});

describe("planPush", () => {
  const base = {
    before: "0.2.0",
    tags: ["v0.2.0"],
    merged: ["v0.2.0"],
    changelog,
  };

  it("[RELEASE-002] does not release when the version is unchanged", () => {
    expect(planPush({ ...base, version: "0.2.0" })).toEqual({
      release: false,
      rebuild: false,
    });
  });

  it("[RELEASE-002] releases a changed version", () => {
    expect(planPush({ ...base, version: "0.3.0" })).toEqual({
      release: true,
      rebuild: false,
      tag: "v0.3.0",
    });
  });

  it("[RELEASE-002] does not release 0.0.0", () => {
    expect(planPush({ ...base, version: "0.0.0" })).toEqual({
      release: false,
      rebuild: false,
    });
  });

  it("[RELEASE-002] warns when the version is unchanged and has no tag", () => {
    const plan = planPush({ ...base, version: "0.3.0", before: "0.3.0" });
    expect(plan).toEqual({ release: false, rebuild: false, warning: NO_TAG });
  });

  it("[RELEASE-002] does not warn at 0.0.0, with a tag anywhere, or when releasing", () => {
    expect(
      planPush({
        ...base,
        version: "0.0.0",
        before: "0.0.0",
        tags: [],
        merged: [],
      }).warning,
    ).toBeUndefined();
    expect(
      planPush({ ...base, version: "0.2.0", merged: [] }).warning,
    ).toBeUndefined();
    expect(planPush({ ...base, version: "0.3.0" }).warning).toBeUndefined();
  });

  it("[RELEASE-002] releases nothing and warns when the changed version is tagged at another commit", () => {
    const plan = planPush({
      ...base,
      version: "0.2.0",
      before: "0.3.0",
      head: "b".repeat(40),
      tagged: "a".repeat(40),
    });
    expect(plan).toEqual({
      release: false,
      rebuild: false,
      warning: `v0.2.0 is already released at ${"a".repeat(40)}, so this push releases nothing`,
    });
  });

  it("[RELEASE-002] checks the tag before the highest merged tag and the changelog", () => {
    const off = { head: "b".repeat(40), tagged: "a".repeat(40) };
    expect(
      planPush({
        ...base,
        ...off,
        version: "0.1.0",
        tags: ["v0.1.0", "v0.2.0"],
        changelog: "",
      }).release,
    ).toBe(false);
    expect(() =>
      planPush({
        ...base,
        version: "0.1.0",
        tags: ["v0.2.0"],
        head: "b".repeat(40),
      }),
    ).toThrow(new Error('version "0.1.0" is below the latest tag "v0.2.0"'));
  });

  it("[RELEASE-002] releases again when the version's tag is at the pushed commit", () => {
    const at = { head: "a".repeat(40), tagged: "a".repeat(40) };
    expect(
      planPush({
        ...base,
        ...at,
        version: "0.3.0",
        tags: ["v0.3.0", "v0.2.0"],
      }),
    ).toEqual({ release: true, rebuild: false, tag: "v0.3.0" });
    expect(() =>
      planPush({
        ...base,
        ...at,
        version: "0.3.0",
        tags: ["v0.3.0"],
        changelog: "",
      }),
    ).toThrow(new Error(`CHANGELOG.md has no section for version "0.3.0"`));
  });

  it("[RELEASE-002] does not warn about a missing tag below a release tag", () => {
    expect(
      planPush({ ...base, version: "0.1.0", before: "0.1.0" }).warning,
    ).toBeUndefined();
    expect(
      planPush({ ...base, version: "0.2.0", before: "0.2.0", tags: ["v0.3.0"] })
        .warning,
    ).toBeUndefined();
  });

  it("[RELEASE-002] warns about a missing tag only above every release tag, compared numerically", () => {
    expect(
      planPush({
        ...base,
        version: "0.10.0",
        before: "0.10.0",
        tags: ["v0.9.0"],
      }).warning,
    ).toMatch(/v0\.10\.0/);
    expect(
      planPush({
        ...base,
        version: "0.9.0",
        before: "0.9.0",
        tags: ["v0.10.0"],
      }).warning,
    ).toBeUndefined();
  });

  it("[RELEASE-002] throws when the version is below a merged tag", () => {
    expect(() =>
      planPush({
        ...base,
        version: "0.1.0",
        before: "0.2.0",
        merged: ["v0.2.0"],
      }),
    ).toThrow(new Error('version "0.1.0" is below the latest tag "v0.2.0"'));
  });

  it("[RELEASE-002] ignores tags that are not reachable from the pushed commit", () => {
    const plan = planPush({
      version: "0.3.0",
      before: "0.2.0",
      tags: ["v0.4.0", "v0.2.0"],
      merged: ["v0.2.0"],
      changelog,
    });
    expect(plan).toEqual({ release: true, rebuild: false, tag: "v0.3.0" });
  });

  it("[RELEASE-002] releases again when the version equals an existing merged tag", () => {
    const plan = planPush({
      ...base,
      version: "0.3.0",
      tags: ["v0.3.0", "v0.2.0"],
      merged: ["v0.3.0", "v0.2.0"],
    });
    expect(plan).toEqual({ release: true, rebuild: false, tag: "v0.3.0" });
  });

  it("[RELEASE-001] requires a changelog section for a release", () => {
    expect(() =>
      planPush({
        ...base,
        version: "0.3.0",
        changelog: "## 0.2.0\n\nOlder.\n",
      }),
    ).toThrow(new Error(`CHANGELOG.md has no section for version "0.3.0"`));
  });

  it("[RELEASE-001] requires a changelog section when releasing again at an existing tag", () => {
    expect(() =>
      planPush({ ...base, version: "0.2.0", before: "0.1.0", changelog: "" }),
    ).toThrow(new Error(`CHANGELOG.md has no section for version "0.2.0"`));
  });

  it("[RELEASE-001] throws on a malformed version", () => {
    expect(() => planPush({ ...base, version: "0.3", changelog })).toThrow(
      new Error(`version "0.3" is not X.Y.Z without leading zeros`),
    );
  });
});

describe("planManual", () => {
  const hasScript = () => true;

  it("[RELEASE-002] releases an untagged version", () => {
    expect(
      planManual({ version: "0.3.0", tags: ["v0.2.0"], changelog, hasScript }),
    ).toEqual({
      release: true,
      rebuild: false,
      tag: "v0.3.0",
    });
  });

  it("[RELEASE-001] throws for an untagged version without a section", () => {
    expect(() =>
      planManual({
        version: "0.3.0",
        tags: ["v0.2.0"],
        changelog: "## 0.2.0\n\nOlder.\n",
        hasScript,
      }),
    ).toThrow(new Error(`CHANGELOG.md has no section for version "0.3.0"`));
  });

  it("[RELEASE-002] throws for 0.0.0 as unreleased, with or without tags", () => {
    expect(() =>
      planManual({
        version: "0.0.0",
        tags: [],
        changelog: "## 0.0.0\n\nx\n",
        hasScript,
      }),
    ).toThrow(new Error("version 0.0.0 is unreleased"));
    expect(() =>
      planManual({ version: "0.0.0", tags: ["v0.2.0"], changelog, hasScript }),
    ).toThrow(new Error("version 0.0.0 is unreleased"));
  });

  it("[RELEASE-002] throws for an untagged version below the highest tag", () => {
    expect(() =>
      planManual({
        version: "0.1.0",
        tags: ["v0.2.0"],
        changelog: "## 0.1.0\n\nOlder.\n",
        hasScript,
      }),
    ).toThrow(new Error('version "0.1.0" is below the latest tag "v0.2.0"'));
  });

  it("[RELEASE-002] rebuilds the highest tag when the version is tagged", () => {
    expect(
      planManual({
        version: "0.2.0",
        tags: ["v0.2.0", "v0.3.0", "v0.1.0"],
        changelog,
        hasScript,
      }),
    ).toEqual({
      release: false,
      rebuild: true,
      tag: "v0.3.0",
    });
  });

  it("[RELEASE-002] throws when the tag to rebuild lacks scripts/release.mjs", () => {
    expect(() =>
      planManual({
        version: "0.2.0",
        tags: ["v0.2.0"],
        changelog,
        hasScript: () => false,
      }),
    ).toThrow(new Error(`"v0.2.0" does not contain scripts/release.mjs`));
  });

  it("[RELEASE-009] prints a tag without the script escaped", () => {
    expect(() =>
      planManual({
        version: "0.2.0",
        tags: ["v0.2.0"],
        changelog,
        hasScript: () => false,
      }),
    ).toThrow(
      new Error(
        `${escapeForLog("v0.2.0")} does not contain scripts/release.mjs`,
      ),
    );
  });

  it("[RELEASE-001] rejects a version that is not a string, even one whose text is a tagged version", () => {
    expect(() =>
      planManual({
        version: ["1.0.0"] as unknown as string,
        tags: ["v1.0.0"],
        changelog: "## 1.0.0\n\nx\n",
        hasScript,
      }),
    ).toThrow(`version ${escapeForLog("1.0.0")} is not X.Y.Z`);
  });

  it.each(BAD_VERSIONS)(
    "[RELEASE-001] rejects a version with %s before reading the tags",
    (_n, bad) => {
      const tags = {
        get length(): number {
          throw new Error("read the tags");
        },
      } as unknown as string[];
      expect(() =>
        planManual({ version: bad as string, tags, changelog, hasScript }),
      ).toThrow(
        new Error(
          `version ${escapeForLog(String(bad))} is not X.Y.Z without leading zeros`,
        ),
      );
    },
  );
});

describe("plan command", () => {
  function pushRepo(beforeVersion: string | undefined) {
    const r = tempRepo();
    const before = commitVersion(r, beforeVersion);
    writeFileSync(join(r.dir, "CHANGELOG.md"), changelog);
    return { ...r, before };
  }

  it("[RELEASE-002] plans a push release, prints only key=value lines and writes notes.md", () => {
    const r = pushRepo("0.2.0");
    r.git("tag", "v0.2.0");
    commitVersion(r, "0.3.0");
    const out = cli(r.dir, "plan", "--event", "push", "--before", r.before);
    expect(out.status, out.stderr).toBe(0);
    expect(out.stdout).toBe("release=true\nrebuild=false\ntag=v0.3.0\n");
    expect(readFileSync(join(r.dir, "notes.md"), "utf8").trim()).toBe(
      "Added things.",
    );
  });

  it("[RELEASE-002] prints empty values and writes no notes when nothing is released", () => {
    const r = pushRepo("0.2.0");
    r.git("tag", "v0.2.0");
    commitVersion(r, "0.2.0", "docs");
    const out = cli(r.dir, "plan", "--event", "push", "--before", r.before);
    expect(out.status, out.stderr).toBe(0);
    expect(parseOutput(out.stdout)).toEqual({
      release: "false",
      rebuild: "false",
      tag: "",
    });
    expect(existsSync(join(r.dir, "notes.md"))).toBe(false);
  });

  it("[RELEASE-002] counts an all-zero before as 0.0.0", () => {
    const r = pushRepo("0.2.0");
    commitVersion(r, "0.3.0");
    const out = cli(
      r.dir,
      "plan",
      "--event",
      "push",
      "--before",
      "0".repeat(40),
    );
    expect(out.status, out.stderr).toBe(0);
    expect(parseOutput(out.stdout)).toMatchObject({
      release: "true",
      tag: "v0.3.0",
    });
  });

  it("[RELEASE-002] counts a before without a version as 0.0.0", () => {
    const r = pushRepo(undefined);
    commitVersion(r, "0.3.0");
    const out = cli(r.dir, "plan", "--event", "push", "--before", r.before);
    expect(out.status, out.stderr).toBe(0);
    expect(parseOutput(out.stdout)).toMatchObject({
      release: "true",
      tag: "v0.3.0",
    });
  });

  it("[RELEASE-002] warns on stderr, not stdout, when the unchanged version has no tag", () => {
    const r = pushRepo("0.3.0");
    commitVersion(r, "0.3.0", "docs");
    const out = cli(r.dir, "plan", "--event", "push", "--before", r.before);
    expect(out.status, out.stderr).toBe(0);
    expect(out.stdout).toBe("release=false\nrebuild=false\ntag=\n");
    expect(out.stderr).toBe(`::warning::${NO_TAG}\n`);
    expect(existsSync(join(r.dir, "notes.md"))).toBe(false);
  });

  it("[RELEASE-002] does not warn when the unchanged version's tag is at another commit", () => {
    const r = pushRepo("0.3.0");
    r.git("switch", "-q", "-c", "side");
    commitVersion(r, "0.3.0", "side");
    r.git("tag", "v0.3.0");
    r.git("switch", "-q", "main");
    commitVersion(r, "0.3.0", "docs");
    const out = cli(r.dir, "plan", "--event", "push", "--before", r.before);
    expect(out.status, out.stderr).toBe(0);
    expect(out.stderr).toBe("");
  });

  it("[RELEASE-002] does not warn when a higher tag exists off main", () => {
    const r = pushRepo("0.3.0");
    r.git("switch", "-q", "-c", "side");
    commitVersion(r, "0.4.0", "side");
    r.git("tag", "v0.4.0");
    r.git("switch", "-q", "main");
    commitVersion(r, "0.3.0", "docs");
    const out = cli(r.dir, "plan", "--event", "push", "--before", r.before);
    expect(out.status, out.stderr).toBe(0);
    expect(out.stderr).toBe("");
  });

  it("[RELEASE-002] releases nothing when an unreleased bump is reverted to a released version", () => {
    const r = pushRepo("0.2.0");
    r.git("tag", "v0.2.0");
    const bumped = commitVersion(r, "0.3.0", "bump");
    commitVersion(r, "0.2.0", "revert");
    const tagged = r.git("rev-parse", "v0.2.0^{commit}");
    const out = cli(r.dir, "plan", "--event", "push", "--before", bumped);
    expect(out.status, out.stderr).toBe(0);
    expect(out.stdout).toBe("release=false\nrebuild=false\ntag=\n");
    expect(out.stderr).toBe(
      `::warning::v0.2.0 is already released at ${tagged}, so this push releases nothing\n`,
    );
    expect(existsSync(join(r.dir, "notes.md"))).toBe(false);
  });

  it.each([
    ["lightweight", []],
    ["annotated", ["-a", "-m", "release"]],
  ])(
    "[RELEASE-002] a re-run with a %s tag at the pushed commit releases again",
    (_, flags) => {
      const r = pushRepo("0.2.0");
      r.git("tag", "v0.2.0");
      commitVersion(r, "0.3.0");
      r.git("tag", ...flags, "v0.3.0");
      const out = cli(r.dir, "plan", "--event", "push", "--before", r.before);
      expect(out.status, out.stderr).toBe(0);
      expect(out.stdout).toBe("release=true\nrebuild=false\ntag=v0.3.0\n");
      expect(out.stderr).toBe("");
    },
  );

  it("[RELEASE-002] fails when a tag below the highest merged tag is missing", () => {
    const r = pushRepo("0.2.0");
    r.git("tag", "v0.2.0");
    commitVersion(r, "0.1.0", "down");
    const out = cli(r.dir, "plan", "--event", "push", "--before", r.before);
    expect(out.status).toBe(1);
    expect(out.stderr).toBe(
      'release: version "0.1.0" is below the latest tag "v0.2.0"\n',
    );
  });

  it.each([
    ["0.0.0", "0.0.0", "v0.1.0"],
    ["0.2.0", "0.2.0", "v0.2.0"],
    ["0.2.0", "0.3.0", "v0.2.0"],
  ] as const)(
    "[RELEASE-002] does not warn at 0.0.0, with a tag, or when releasing %j %j %j",
    (before, version, tag) => {
      const r = pushRepo(before);
      r.git("tag", tag);
      commitVersion(r, version, "next");
      const out = cli(r.dir, "plan", "--event", "push", "--before", r.before);
      expect(out.status, out.stderr).toBe(0);
      expect(out.stderr).toBe("");
    },
  );

  it("[RELEASE-002] an invalid version fails without a warning", () => {
    const r = pushRepo("0.2.0\n::error::x");
    commitVersion(r, "0.2.0\n::error::x", "docs");
    const out = cli(r.dir, "plan", "--event", "push", "--before", r.before);
    expect(out.status).toBe(1);
    expect(out.stdout).toBe("");
    expect(out.stderr).toBe(
      'release: version "0.2.0\\n::error::x" is not X.Y.Z without leading zeros\n',
    );
  });

  it("[RELEASE-002] fails with git's error when before can't be compared", () => {
    const r = pushRepo("0.2.0");
    commitVersion(r, "0.3.0");
    const blob = r.git("rev-parse", "HEAD:package.json");
    const out = cli(r.dir, "plan", "--event", "push", "--before", blob);
    expect(out.status).toBe(1);
    expect(out.stdout).toBe("");
    const prefix = `release: git merge-base failed for before "${blob}": "`;
    expect(out.stderr).toMatch(wording(prefix, '"'));
  });

  describe("from a fresh clone", () => {
    /** A bare origin and the repository that pushes to it. `clone` is a fresh full clone, without objects the origin's refs don't reach. */
    function pushedRepo() {
      const origin = tempDir("release-origin-");
      repoAt(origin).git("init", "-q", "--bare", "-b", "main");
      const r = tempRepo();
      r.git("remote", "add", "origin", origin);
      writeFileSync(join(r.dir, "CHANGELOG.md"), changelog);
      const push = (...args: string[]) =>
        r.git("push", "-q", "--force", "origin", ...args);
      const clone = () => {
        const dir = join(tempDir("release-clone-"), "c");
        r.git("clone", "-q", `file://${origin}`, dir);
        return repoAt(dir);
      };
      return { ...r, push, clone };
    }
    const plan = (dir: string, before: string) =>
      cli(dir, "plan", "--event", "push", "--before", before);
    const has = (dir: string, sha: string) =>
      spawnSync("git", ["cat-file", "-e", sha], { cwd: dir, env: ENV })
        .status === 0;
    const refused = (dir: string, before: string) => {
      const out = plan(dir, before);
      expect(out.status, out.stdout).toBe(1);
      expect(out.stdout).toBe("");
      expect(out.stderr).toBe(
        `release: before ${escapeForLog(before)} is not an ancestor of HEAD, so main was force-pushed. A manual semver run of publish.yml releases the version if it has no tag\n`,
      );
      expect(existsSync(join(dir, "notes.md"))).toBe(false);
    };

    /** A bump to 0.3.0 that was amended after it was pushed. */
    function amendedBump(delta: boolean) {
      const r = pushedRepo();
      commitVersion(r, "0.2.0");
      r.git("tag", "v0.2.0");
      const before = commitVersion(r, "0.3.0");
      r.push("main", "v0.2.0");
      if (delta) r.push("main:refs/tags/delta");
      r.git("commit", "-q", "--amend", "-m", "amended");
      r.push("main");
      return { dir: r.clone().dir, before };
    }

    it("[RELEASE-002] fails for an amended bump while the delta tag holds the old head", () => {
      const { dir, before } = amendedBump(true);
      expect(has(dir, before)).toBe(true);
      refused(dir, before);
    });

    it("[RELEASE-002] fails for an amended bump when no ref holds the old head", () => {
      const { dir, before } = amendedBump(false);
      expect(has(dir, before)).toBe(false);
      refused(dir, before);
    });

    it("[RELEASE-002] fails for a reset to an older commit past the release tag", () => {
      const r = pushedRepo();
      commitVersion(r, "0.2.0");
      r.git("tag", "v0.2.0");
      const older = commitVersion(r, "0.2.0", "docs");
      const before = commitVersion(r, "0.3.0");
      r.push("main", "v0.2.0", "main:refs/tags/delta");
      r.git("reset", "-q", "--hard", older);
      r.push("main");
      const { dir } = r.clone();
      expect(has(dir, before)).toBe(true);
      refused(dir, before);
    });

    it("[RELEASE-002] plans an ordinary push and a push of several commits", () => {
      const r = pushedRepo();
      const first = commitVersion(r, "0.2.0");
      r.git("tag", "v0.2.0");
      const second = commitVersion(r, "0.2.0", "docs");
      const head = commitVersion(r, "0.3.0");
      r.push("main", "v0.2.0");
      const { dir } = r.clone();
      for (const before of [second, first]) {
        const out = plan(dir, before);
        expect(out.status, out.stderr).toBe(0);
        expect(out.stdout).toBe("release=true\nrebuild=false\ntag=v0.3.0\n");
      }
      const same = plan(dir, head);
      expect(same.status, same.stderr).toBe(0);
      expect(parseOutput(same.stdout)).toEqual({
        release: "false",
        rebuild: "false",
        tag: "",
      });
    });

    it("[RELEASE-002] plans a merge commit from its first parent", () => {
      const r = pushedRepo();
      commitVersion(r, "0.2.0");
      r.git("tag", "v0.2.0");
      r.git("switch", "-q", "-c", "bump");
      commitVersion(r, "0.3.0");
      r.git("switch", "-q", "main");
      writeFileSync(join(r.dir, "other"), "x");
      const before = commitVersion(r, "0.2.0", "other");
      r.git("merge", "-q", "--no-ff", "-m", "merge", "bump");
      r.push("main", "v0.2.0");
      const { dir } = r.clone();
      const out = plan(dir, before);
      expect(out.status, out.stderr).toBe(0);
      expect(out.stdout).toBe("release=true\nrebuild=false\ntag=v0.3.0\n");
    });
  });

  it.each([
    ["a ref name", "HEAD"],
    ["a flag", "-ofoo"],
    ["uppercase hex", "A".repeat(40)],
    ["a short hash", "abc1234"],
  ])(
    "[RELEASE-002] rejects a before that is %s without running git on it",
    (_n, before) => {
      const r = pushRepo("0.2.0");
      commitVersion(r, "0.3.0");
      const out = cli(r.dir, "plan", "--event", "push", "--before", before);
      expect(out.status).toBe(1);
      expect(out.stdout).toBe("");
      expect(out.stderr).toBe(
        `release: --before must be 40 lowercase hex characters, got ${JSON.stringify(before)}\n`,
      );
    },
  );

  it.each([
    ["a missing value", ["plan", "--event", "push", "--before"]],
    ["a flag as a value", ["plan", "--event", "--before", "x"]],
    ["an unknown flag", ["plan", "--event", "manual", "--bogus", "x"]],
    ["a missing --before for a push", ["plan", "--event", "push"]],
  ])("[RELEASE-002] exits 1 on %s", (_n, args) => {
    const r = pushRepo("0.2.0");
    const out = cli(r.dir, ...args);
    expect(out.status).toBe(1);
    expect(out.stdout).toBe("");
  });

  it("[RELEASE-002] a manual run fails at 0.0.0", () => {
    const r = pushRepo("0.0.0");
    const out = cli(r.dir, "plan", "--event", "manual");
    expect(out.status).toBe(1);
    expect(out.stdout).toBe("");
    expect(out.stderr).toBe("release: version 0.0.0 is unreleased\n");
  });

  it("[RELEASE-002] fails for a version below a reachable tag", () => {
    const r = pushRepo("0.2.0");
    r.git("tag", "v0.2.0");
    commitVersion(r, "0.1.0");
    const out = cli(r.dir, "plan", "--event", "push", "--before", r.before);
    expect(out.status).toBe(1);
    expect(out.stderr).toBe(
      'release: version "0.1.0" is below the latest tag "v0.2.0"\n',
    );
  });

  it("[RELEASE-002] re-runs a release when a higher tag exists off the history", () => {
    const r = pushRepo("0.2.0");
    r.git("tag", "v0.2.0");
    r.git("switch", "-q", "-c", "other");
    commitVersion(r, "0.4.0");
    r.git("tag", "v0.4.0");
    r.git("switch", "-q", "main");
    writeFileSync(join(r.dir, "CHANGELOG.md"), changelog);
    commitVersion(r, "0.3.0");
    r.git("tag", "v0.3.0");
    const out = cli(r.dir, "plan", "--event", "push", "--before", r.before);
    expect(out.status, out.stderr).toBe(0);
    expect(parseOutput(out.stdout)).toEqual({
      release: "true",
      rebuild: "false",
      tag: "v0.3.0",
    });
  });

  it("[RELEASE-002] a manual run rebuilds the highest tag with its notes from the current changelog", () => {
    const r = pushRepo("0.2.0");
    r.git("add", ".");
    r.git("commit", "-q", "-m", "log");
    r.git("tag", "v0.2.0");
    mkdirSync(join(r.dir, "scripts"));
    writeFileSync(join(r.dir, "scripts", "release.mjs"), "");
    r.git("add", ".");
    r.git("commit", "-q", "-m", "script");
    r.git("tag", "v0.3.0");
    const out = cli(r.dir, "plan", "--event", "manual");
    expect(out.status, out.stderr).toBe(0);
    expect(out.stdout).toBe("release=false\nrebuild=true\ntag=v0.3.0\n");
    expect(readFileSync(join(r.dir, "notes.md"), "utf8").trim()).toBe(
      "Added things.",
    );
  });

  it("[RELEASE-002] a manual rebuild without a changelog section writes an empty notes.md", () => {
    const r = tempRepo();
    commitVersion(r, "0.2.0");
    mkdirSync(join(r.dir, "scripts"));
    writeFileSync(join(r.dir, "scripts", "release.mjs"), "");
    r.git("add", ".");
    r.git("commit", "-q", "-m", "script");
    r.git("tag", "v0.2.0");
    const out = cli(r.dir, "plan", "--event", "manual");
    expect(out.status, out.stderr).toBe(0);
    expect(readFileSync(join(r.dir, "notes.md"), "utf8")).toBe("");
  });

  it("[RELEASE-002] a manual rebuild fails when the tag lacks scripts/release.mjs", () => {
    const r = tempRepo();
    commitVersion(r, "0.2.0");
    r.git("tag", "v0.2.0");
    const out = cli(r.dir, "plan", "--event", "manual");
    expect(out.status).toBe(1);
    expect(out.stderr).toBe(
      `release: "v0.2.0" does not contain scripts/release.mjs\n`,
    );
  });

  it("[RELEASE-002] a manual run releases an untagged version", () => {
    const r = pushRepo("0.3.0");
    const out = cli(r.dir, "plan", "--event", "manual");
    expect(out.status, out.stderr).toBe(0);
    expect(out.stdout).toBe("release=true\nrebuild=false\ntag=v0.3.0\n");
  });
});

describe("changelogSection", () => {
  it("[RELEASE-003] stops at the next version heading", () => {
    expect(changelogSection(changelog, "0.3.0")).toBe("Added things.");
    expect(changelogSection(changelog, "0.2.0")).toBe("Older.");
  });

  it("[RELEASE-003] keeps other level-2 and level-3 headings inside the section", () => {
    const log =
      "## 0.3.0\n\n### Added\n\n- a\n\n## Other\n\ntext\n\n## 0.2.0\n\nOlder.\n";
    expect(changelogSection(log, "0.3.0")).toBe(
      "### Added\n\n- a\n\n## Other\n\ntext",
    );
  });

  it("[RELEASE-003] handles CRLF line endings and trailing spaces", () => {
    const log =
      "## 0.3.0  \r\n\r\nAdded things.  \r\n\r\n## 0.2.0 \r\n\r\nOlder.\r\n";
    expect(changelogSection(log, "0.3.0")).toBe("Added things.");
    expect(changelogSection(log, "0.2.0")).toBe("Older.");
  });

  it("[RELEASE-003] does not match a pre-release or a longer version", () => {
    const log = "## 0.3.0-rc.1\n\nCandidate.\n\n## 10.3.0\n\nTen.\n";
    expect(changelogSection(log, "0.3.0")).toBeUndefined();
    expect(changelogSection(log, "10.3.0")).toBe("Ten.");
  });

  it("[RELEASE-003] returns undefined when the section is absent or empty", () => {
    expect(changelogSection("", "0.3.0")).toBeUndefined();
    expect(
      changelogSection("## 0.3.0\n\n  \n## 0.2.0\n\nx\n", "0.3.0"),
    ).toBeUndefined();
  });
});

describe("release messages", () => {
  const MALFORMED = 'version "01.0.0" is not X.Y.Z without leading zeros';
  const hasScript = () => true;
  const at = { head: "a".repeat(40), tagged: "a".repeat(40) };

  it("[RELEASE-001] checkVersion returns the malformed-version message", () => {
    expect(
      checkVersion({ version: "01.0.0", latest: "v0.2.0", changelog }),
    ).toBe(MALFORMED);
  });

  it.each([
    [
      "planPush",
      () =>
        planPush({
          version: "01.0.0",
          before: "0.2.0",
          tags: ["v0.2.0"],
          merged: ["v0.2.0"],
          changelog,
        }),
    ],
    [
      "planManual",
      () =>
        planManual({
          version: "01.0.0",
          tags: ["v0.2.0"],
          changelog,
          hasScript,
        }),
    ],
  ])("[RELEASE-001] %s throws the malformed-version message", (_n, run) => {
    expect(run).toThrow(new Error(MALFORMED));
  });

  it("[RELEASE-002] planManual throws the unreleased message at 0.0.0", () => {
    expect(() =>
      planManual({ version: "0.0.0", tags: ["v0.2.0"], changelog, hasScript }),
    ).toThrow(new Error("version 0.0.0 is unreleased"));
  });

  it("[RELEASE-002] planManual throws the rebuild message when the highest tag lacks scripts/release.mjs", () => {
    expect(() =>
      planManual({
        version: "0.2.0",
        tags: ["v0.1.0", "v0.2.0"],
        changelog,
        hasScript: () => false,
      }),
    ).toThrow(new Error('"v0.2.0" does not contain scripts/release.mjs'));
  });

  it("[RELEASE-001] checkVersion returns the missing-section message", () => {
    expect(
      checkVersion({ version: "2.0.0", latest: "v1.0.0", changelog: "" }),
    ).toBe('CHANGELOG.md has no section for version "2.0.0"');
  });

  it.each([
    [
      "a bump",
      () =>
        planPush({
          version: "2.0.0",
          before: "1.0.0",
          tags: ["v1.0.0"],
          merged: ["v1.0.0"],
          changelog: "",
        }),
      "2.0.0",
    ],
    [
      "a re-release of the highest tag",
      () =>
        planPush({
          ...at,
          version: "1.0.0",
          before: "0.9.0",
          tags: ["v1.0.0"],
          merged: ["v1.0.0"],
          changelog: "",
        }),
      "1.0.0",
    ],
  ])(
    "[RELEASE-001] planPush throws the missing-section message for %s",
    (_n, run, version) => {
      expect(run).toThrow(
        new Error(`CHANGELOG.md has no section for version "${version}"`),
      );
    },
  );
});

describe("the environment of release.mjs's git [RELEASE-017]", () => {
  const releaseScript = join(
    import.meta.dirname,
    "..",
    "scripts",
    "release.mjs",
  );
  const madeDirs: string[] = [];
  afterAll(() => {
    for (const d of madeDirs.splice(0))
      rmSync(d, { recursive: true, force: true });
  });
  const madeDir = (prefix: string): string => {
    const dir = mkdtempSync(join(tmpdir(), prefix));
    madeDirs.push(dir);
    return dir;
  };

  const GIT_ARGS = [
    "-c",
    "commit.gpgsign=false",
    "-c",
    "tag.gpgsign=false",
    "-c",
    "user.name=t",
    "-c",
    "user.email=t@example.com",
  ];

  function repo(): {
    dir: string;
    git: (...args: string[]) => string;
    commit: (version: string) => string;
  } {
    const dir = madeDir("telescope-release-env-");
    const git = (...args: string[]) =>
      execFileSync("git", [...GIT_ARGS, ...args], {
        cwd: dir,
        encoding: "utf8",
        stdio: "pipe",
        env: testEnv(),
      }).trim();
    git("init", "-q", "-b", "main");
    const commit = (version: string) => {
      writeFileSync(
        join(dir, "package.json"),
        JSON.stringify({ name: "x", version }),
      );
      writeFileSync(
        join(dir, "CHANGELOG.md"),
        `# Changelog\n\n## ${version}\n\nChanged.\n`,
      );
      git("add", ".");
      git("commit", "-q", "-m", version);
      return git("rev-parse", "HEAD");
    };
    return { dir, git, commit };
  }

  /** The items of `expected` that occur in `argvs` in this order, so a missing or reordered call shortens the result. */
  function inOrder(argvs: string[][], expected: string[][]): string[][] {
    const found: string[][] = [];
    for (const argv of argvs) {
      const next = expected[found.length];
      if (next !== undefined && JSON.stringify(argv) === JSON.stringify(next))
        found.push(argv);
    }
    return found;
  }

  function plan(dir: string, bin: string, home: string, ...args: string[]) {
    return spawnSync(
      process.execPath,
      ["--no-env-file", releaseScript, "plan", ...args],
      {
        cwd: dir,
        encoding: "utf8",
        env: testEnv({
          PATH: `${bin}${delimiter}${process.env["PATH"] ?? ""}`,
          HOME: home,
          SECRET: "s",
        }),
      },
    );
  }

  it("[RELEASE-017] plan --event push gives each git call exactly PATH and HOME", () => {
    const r = repo();
    const before = r.commit("0.1.0");
    r.commit("0.2.0");
    const wrapper = gitWrapper();
    const out = plan(
      r.dir,
      wrapper.bin,
      madeDir("telescope-home-"),
      "--event",
      "push",
      "--before",
      before,
    );
    expect([out.status, out.stderr, out.stdout]).toEqual([
      0,
      "",
      "release=true\nrebuild=false\ntag=v0.2.0\n",
    ]);
    const calls = wrapper.calls();
    expect(calls.map((c) => c.env)).toEqual(calls.map(() => ["HOME", "PATH"]));
    const expected = [
      ["cat-file", "-e", before],
      ["merge-base", "--is-ancestor", before, "HEAD"],
      ["show", `${before}:package.json`],
      ["rev-parse", "HEAD"],
      ["rev-parse", "--verify", "--quiet", "refs/tags/v0.2.0^{commit}"],
    ];
    expect(
      inOrder(
        calls.map((c) => c.argv),
        expected,
      ),
    ).toEqual(expected);
  });

  it("[RELEASE-017] plan --event manual gives each git call exactly PATH and HOME", () => {
    const r = repo();
    mkdirSync(join(r.dir, "scripts"));
    writeFileSync(join(r.dir, "scripts", "release.mjs"), "");
    r.commit("0.2.0");
    r.git("tag", "v0.2.0");
    const wrapper = gitWrapper();
    const out = plan(
      r.dir,
      wrapper.bin,
      madeDir("telescope-home-"),
      "--event",
      "manual",
    );
    expect([out.status, out.stderr, out.stdout]).toEqual([
      0,
      "",
      "release=false\nrebuild=true\ntag=v0.2.0\n",
    ]);
    const calls = wrapper.calls();
    expect(calls.map((c) => c.env)).toEqual(calls.map(() => ["HOME", "PATH"]));
    const expected = [["cat-file", "-e", "v0.2.0:scripts/release.mjs"]];
    expect(
      inOrder(
        calls.map((c) => c.argv),
        expected,
      ),
    ).toEqual(expected);
  });

  it.each([
    [
      "releaseTags",
      (dir: string, env: Record<string, string | undefined>) =>
        releaseTags(dir, env),
    ],
    [
      "latestTag",
      (dir: string, env: Record<string, string | undefined>) => [
        latestTag(dir, env),
      ],
    ],
  ])(
    "[RELEASE-017] %s gives git exactly PATH and HOME of the env it is passed",
    (_name, call) => {
      const r = repo();
      r.commit("0.2.0");
      r.git("tag", "v0.2.0");
      const wrapper = gitWrapper();
      const env = {
        PATH: `${wrapper.bin}${delimiter}${process.env["PATH"] ?? ""}`,
        HOME: madeDir("telescope-home-"),
        SECRET: "s",
      };
      expect(call(r.dir, env)).toEqual(["v0.2.0"]);
      expect(wrapper.calls()).toEqual([
        { argv: ["tag", "--list", "v*"], env: ["HOME", "PATH"], values: {} },
      ]);
    },
  );
});
