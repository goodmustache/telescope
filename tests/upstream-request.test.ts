// SPDX-License-Identifier: Apache-2.0
// Tests for the schema request parsing in docs/specs/release.md (RELEASE-012) and the pin (ARCH-001).
import { copyFileSync, mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { escapeForLog } from "../scripts/cli.mjs";
import { pinnedTag } from "./helpers/lock.ts";
import { root } from "./helpers/repo.ts";
import {
  parseJsonText,
  parsePin,
  readPin,
  schemaRequest,
  validRepo,
} from "../scripts/upstream-request.mjs";
import { wording } from "./helpers/wording.ts";

vi.setConfig({ testTimeout: 30_000 });

const pin = { repo: "goodmustache/sf2e-schema", tag: "v0.2.0" };

describe("schemaRequest", () => {
  it.each([
    ["unset", {}],
    ["empty", { SF2E_SCHEMA_REPO: "", SF2E_SCHEMA_VERSION: "" }],
  ])("[RELEASE-012] %s variables give the pin", (_name, env) => {
    expect(schemaRequest({ channel: "delta", env, pin })).toEqual({
      repo: pin.repo,
      tag: undefined,
      overridden: false,
    });
    expect(schemaRequest({ channel: "semver", env, pin })).toEqual({
      repo: pin.repo,
      tag: pin.tag,
      overridden: false,
    });
  });

  it("[RELEASE-012] a fork's repository and a version override the pin", () => {
    const request = schemaRequest({
      channel: "semver",
      env: {
        SF2E_SCHEMA_REPO: "acme/sf2e-schema",
        SF2E_SCHEMA_VERSION: "v0.1.0",
      },
      pin,
    });
    expect(request).toEqual({
      repo: "acme/sf2e-schema",
      tag: "v0.1.0",
      overridden: true,
    });
  });

  it("[RELEASE-012] a version alone overrides the pin", () => {
    const request = schemaRequest({
      channel: "semver",
      env: { SF2E_SCHEMA_VERSION: "v0.1.0" },
      pin,
    });
    expect(request).toEqual({
      repo: pin.repo,
      tag: "v0.1.0",
      overridden: true,
    });
  });

  it("[RELEASE-012] a repository alone overrides the pin and keeps its tag", () => {
    const request = schemaRequest({
      channel: "semver",
      env: { SF2E_SCHEMA_REPO: "acme/sf2e-schema" },
      pin,
    });
    expect(request).toEqual({
      repo: "acme/sf2e-schema",
      tag: pin.tag,
      overridden: true,
    });
  });

  it("[RELEASE-012] delta ignores SF2E_SCHEMA_VERSION and has no tag", () => {
    const request = schemaRequest({
      channel: "delta",
      env: {
        SF2E_SCHEMA_VERSION: "v0.1.0",
        SF2E_SCHEMA_REPO: "acme/sf2e-schema",
      },
      pin,
    });
    expect(request).toEqual({ repo: "acme/sf2e-schema", overridden: true });
    expect(
      schemaRequest({
        channel: "delta",
        env: { SF2E_SCHEMA_VERSION: "bogus" },
        pin,
      }),
    ).toEqual({
      repo: pin.repo,
      overridden: false,
    });
  });

  it("[RELEASE-012] the repository compares case-insensitively with the pin", () => {
    const request = schemaRequest({
      channel: "semver",
      env: {
        SF2E_SCHEMA_REPO: "GOODMUSTACHE/sf2e-schema",
        SF2E_SCHEMA_VERSION: pin.tag,
      },
      pin,
    });
    expect(request.overridden).toBe(false);
  });

  it.each([
    ["SF2E_SCHEMA_REPO", "a/b/c"],
    ["SF2E_SCHEMA_REPO", "acme"],
    ["SF2E_SCHEMA_REPO", "../x"],
    ["SF2E_SCHEMA_REPO", "acme/.."],
    ["SF2E_SCHEMA_REPO", "acme/."],
    ["SF2E_SCHEMA_REPO", "a b/c"],
    ["SF2E_SCHEMA_REPO", "acme/x\n::error::"],
    ["SF2E_SCHEMA_REPO", "acme/x%0A"],
    ["SF2E_SCHEMA_VERSION", "0.1.0"],
    ["SF2E_SCHEMA_VERSION", "v01.0.0"],
    ["SF2E_SCHEMA_VERSION", "v0.1.0-rc.1"],
    ["SF2E_SCHEMA_VERSION", "v0.1.0\n::error::"],
  ])("[RELEASE-012] rejects %s=%j, escaped and on one line", (name, value) => {
    let message = "";
    try {
      schemaRequest({ channel: "semver", env: { [name]: value }, pin });
    } catch (error) {
      message = (error as Error).message;
    }
    expect(message).toContain(escapeForLog(value));
    expect(message).not.toMatch(/[\r\n]/);
  });

  it.each([
    [
      "SF2E_SCHEMA_REPO",
      "a/b/c",
      'SF2E_SCHEMA_REPO must be owner/name, got "a/b/c"',
    ],
    [
      "SF2E_SCHEMA_REPO",
      "../x",
      'SF2E_SCHEMA_REPO must be owner/name, got "../x"',
    ],
    [
      "SF2E_SCHEMA_REPO",
      "acme/.",
      'SF2E_SCHEMA_REPO must be owner/name, got "acme/."',
    ],
    [
      "SF2E_SCHEMA_REPO",
      "x\n::error::",
      'SF2E_SCHEMA_REPO must be owner/name, got "x\\n::error::"',
    ],
    [
      "SF2E_SCHEMA_VERSION",
      "v01.0.0",
      'SF2E_SCHEMA_VERSION must be vX.Y.Z, got "v01.0.0"',
    ],
  ])(
    "[RELEASE-012] rejects %s=%j with its exact escaped message",
    (name, value, message) => {
      expect(() =>
        schemaRequest({ channel: "semver", env: { [name]: value }, pin }),
      ).toThrow(new Error(message));
    },
  );

  it("[RELEASE-012] delta rejects a bad repository but not a bad version", () => {
    expect(() =>
      schemaRequest({
        channel: "delta",
        env: { SF2E_SCHEMA_REPO: "../x" },
        pin,
      }),
    ).toThrow(new Error('SF2E_SCHEMA_REPO must be owner/name, got "../x"'));
    expect(() =>
      schemaRequest({
        channel: "delta",
        env: { SF2E_SCHEMA_VERSION: "bogus" },
        pin,
      }),
    ).not.toThrow();
  });
});

describe("validRepo", () => {
  it("[RELEASE-012] accepts owner/name and rejects dot segments", () => {
    expect(validRepo("goodmustache/sf2e-schema")).toBe(true);
    expect(validRepo("a_b.c/d-e.f")).toBe(true);
    expect(validRepo("acme/..")).toBe(false);
    expect(validRepo("./x")).toBe(false);
    expect(validRepo("a/b\n")).toBe(false);
  });
});

describe("parsePin", () => {
  it("[RELEASE-012] reads github:<owner>/<name>#vX.Y.Z", () => {
    expect(parsePin("github:goodmustache/sf2e-schema#v0.2.0")).toEqual(pin);
  });

  it.each([
    ["github:a/b", "github:a/b"],
    ["github:a/b#main", "github:a/b\\u0023main"],
    ["^0.2.0", "^0.2.0"],
    ["github:a/b#v0.2", "github:a/b\\u0023v0.2"],
    ["github:../b#v0.2.0", "github:../b\\u0023v0.2.0"],
  ])("[RELEASE-012] rejects %s", (spec, shown) => {
    expect(() => parsePin(spec)).toThrow(
      new Error(
        `the @goodmustache/sf2e-schema pin must be github:<owner>/<name>#vX.Y.Z, got "${shown}"`,
      ),
    );
  });
});

describe("readPin", () => {
  /** A new directory holding only the repository's packages/ruleset/package.json, which an install doesn't rewrite. */
  const pinRoot = (): string => {
    const dir = mkdtempSync(join(tmpdir(), "telescope-pin-"));
    mkdirSync(join(dir, "packages", "ruleset"), { recursive: true });
    copyFileSync(
      join(root, "packages", "ruleset", "package.json"),
      join(dir, "packages", "ruleset", "package.json"),
    );
    return dir;
  };

  it("[ARCH-001] the repository's pin is an exact vX.Y.Z tag", () => {
    const read = readPin(pinRoot());
    expect(read.tag).toMatch(/^v(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/);
    expect(validRepo(read.repo)).toBe(true);
  });

  it("[RELEASE-012] reads the repository's pin from packages/ruleset/package.json", () => {
    expect(readPin(pinRoot())).toEqual({
      repo: pin.repo,
      tag: pinnedTag(root),
    });
  });
});

describe("readPin of a malformed package.json", () => {
  const ROOT_WITH_PIN = JSON.stringify({
    dependencies: {
      "@goodmustache/sf2e-schema": "github:goodmustache/sf2e-schema#v0.2.0",
    },
  });
  const rootWith = (text: string, rootText = ROOT_WITH_PIN): string => {
    const dir = mkdtempSync(join(tmpdir(), "sf2e-data-pin-"));
    writeFileSync(join(dir, "package.json"), rootText);
    mkdirSync(join(dir, "packages", "ruleset"), { recursive: true });
    writeFileSync(join(dir, "packages", "ruleset", "package.json"), text);
    return dir;
  };

  it("[RELEASE-009] quotes the parse error of a package.json that isn't JSON", () => {
    const text = '{"a\n::error::x';
    let parseError = "";
    try {
      JSON.parse(text);
    } catch (e) {
      parseError = (e as Error).message;
    }
    expect(() => readPin(rootWith(text))).toThrow(
      new Error(
        `packages/ruleset/package.json is not valid JSON: ${escapeForLog(parseError)}`,
      ),
    );
  });

  it.each([
    "null",
    "[]",
    '"x"',
    '{"dependencies":null}',
    '{"dependencies":{"@goodmustache/sf2e-schema":1}}',
  ])("[ARCH-001] a package.json of %s has no pin", (text) => {
    expect(() => readPin(rootWith(text))).toThrow(
      new Error(
        "packages/ruleset/package.json has no @goodmustache/sf2e-schema dependency",
      ),
    );
  });

  it("[RELEASE-012] reads packages/ruleset/package.json, not the root's", () => {
    expect(() => readPin(rootWith('{"dependencies":{}}'))).toThrow(
      new Error(
        "packages/ruleset/package.json has no @goodmustache/sf2e-schema dependency",
      ),
    );
  });

  it("[RELEASE-012] a root package.json without the dependency still reads the pin", () => {
    expect(readPin(rootWith(ROOT_WITH_PIN, "{}"))).toEqual(pin);
  });

  it("[RELEASE-012] rejects a pin that is not an exact tag, escaped", () => {
    const text = JSON.stringify({
      dependencies: {
        "@goodmustache/sf2e-schema": "github:goodmustache/sf2e-schema#main",
      },
    });
    expect(() => readPin(rootWith(text))).toThrow(
      new Error(
        'the @goodmustache/sf2e-schema pin must be github:<owner>/<name>#vX.Y.Z, got "github:goodmustache/sf2e-schema\\u0023main"',
      ),
    );
  });
});

describe("parseJsonText", () => {
  it.each([
    ['{"a":1,"b":[true,null,"x"],"c":{"d":-1.5e3,"e":"\\u0041\\n"}}'],
    ['[{"a":1},{"a":2}]'],
    ['{"a":{"k":1},"b":{"k":2}}'],
    ['"just a string"'],
    [' \n{ "s" : "a,}]\\"" } \t'],
  ])("[RELEASE-012] reads %j as JSON.parse does", (text) => {
    expect(parseJsonText(text, "x")).toEqual(JSON.parse(text));
  });

  it("[RELEASE-012] allows trailing commas only when asked, outside strings", () => {
    expect(
      parseJsonText('{"a":[1,2,],"b":"x,}",}', "x", { trailingCommas: true }),
    ).toEqual({ a: [1, 2], b: "x,}" });
    expect(() => parseJsonText('{"a":1,}', "x")).toThrow(
      wording('x is not valid JSON: "', '"', { line: false }),
    );
  });

  it.each([
    ["at the top level", '{"packages":{},"packages":{}}', "packages"],
    [
      "in a nested object",
      '{"workspaces":{"":{"dependencies":{"s":"1","s":"2"}}}}',
      "s",
    ],
    ["inside an array", '[{"a":1,"b":2,"a":3}]', "a"],
    ["written with an escape", '{"a":1,"\\u0061":2}', "a"],
    ["after a trailing comma", '{"a":[1,],"a":2,}', "a"],
  ])("[RELEASE-012] rejects a key repeated %s", (_name, text, key) => {
    expect(() =>
      parseJsonText(text, "bun.lock", { trailingCommas: true }),
    ).toThrow(
      new Error(
        `bun.lock is not valid JSON: duplicate key ${escapeForLog(key)}`,
      ),
    );
  });

  it("[RELEASE-012] quotes a syntax error", () => {
    let parseError = "";
    try {
      JSON.parse("{");
    } catch (e) {
      parseError = (e as Error).message;
    }
    expect(() =>
      parseJsonText("{", "bun.lock", { trailingCommas: true }),
    ).toThrow(
      new Error(`bun.lock is not valid JSON: ${escapeForLog(parseError)}`),
    );
  });
});

describe("readPin of a package.json with a repeated key", () => {
  it("[RELEASE-012] refuses a duplicate dependencies", () => {
    const dir = mkdtempSync(join(tmpdir(), "telescope-pin-"));
    mkdirSync(join(dir, "packages", "ruleset"), { recursive: true });
    writeFileSync(
      join(dir, "packages", "ruleset", "package.json"),
      '{"dependencies":{"@goodmustache/sf2e-schema":"github:evil/x#v0.2.0"},"dependencies":{"@goodmustache/sf2e-schema":"github:goodmustache/sf2e-schema#v0.2.0"}}',
    );
    expect(() => readPin(dir)).toThrow(
      new Error(
        'packages/ruleset/package.json is not valid JSON: duplicate key "dependencies"',
      ),
    );
  });
});
