// SPDX-License-Identifier: Apache-2.0
// Tests for docs/specs/release.md: a value a script or hook reports is printed through escapeForLog (RELEASE-009), and the
// Stop hook runs spec-check with an environment it builds (RELEASE-010).
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { escapeForLog } from "../scripts/cli.mjs";
import { testEnv } from "./helpers/env.ts";
import { root, scannedFiles } from "./helpers/repo.ts";
import { lex } from "./helpers/source.ts";

const HOSTILE = "h\n::error::x##[error]y";
const dirs: string[] = [];

function tempDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  dirs.push(dir);
  return dir;
}

afterAll(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

/** No line of `text` can start a workflow command, and the legacy `##[` syntax appears nowhere. */
function expectNoCommand(text: string): void {
  for (const line of text.split("\n")) expect(line.startsWith("::"), line).toBe(false);
  expect(text).not.toContain("##[");
}

/** A project for spec-check: each entry of `files` is a path (relative to the project) and its text. */
function project(files: Record<string, string>): string {
  const dir = tempDir("spec-check-");
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(dir, path, ".."), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  return dir;
}

function specCheck(cwd: string) {
  return spawnSync(process.execPath, [join(root, "scripts", "spec-check.mjs")], {
    cwd,
    env: testEnv(),
    encoding: "utf8",
    timeout: 20000,
  });
}

/** A bracketed requirement ID, built so this file's own text doesn't cite it. */
const ref = (id: string): string => `[${id}]`;
const IMPLEMENTED = "---\nstatus: implemented\n---\n";
const DRAFT = "---\nstatus: draft\n---\n";

describe("spec-check log escaping [RELEASE-009]", () => {
  it("[RELEASE-009] prints the test file of an undefined ID escaped", () => {
    const file = `tests/${HOSTILE}.test.ts`;
    const r = specCheck(
      project({
        "docs/specs/a.md": `${DRAFT}- **${ref("A-001")}** a\n`,
        [file]: `it("${ref("NOPE-001")} x", () => {});\n`,
      }),
    );
    expect(r.status, r.stdout).toBe(1);
    expect(r.stdout).toContain(
      `  ERROR ${escapeForLog("NOPE-001")} is referenced by ${escapeForLog(file)} but not defined in any spec\n`,
    );
    expectNoCommand(r.stdout + r.stderr);
  });

  it("[RELEASE-009] prints both spec files of an ID defined twice escaped", () => {
    const twice = `docs/specs/${HOSTILE}.md`;
    const r = specCheck(
      project({
        "docs/specs/a.md": `${DRAFT}- **${ref("A-001")}** a\n`,
        [twice]: `${DRAFT}- **${ref("A-001")}** b\n`,
      }),
    );
    expect(r.status, r.stdout).toBe(1);
    expect(r.stdout).toContain(`  ERROR ${escapeForLog("A-001")} is defined twice (`);
    expect(r.stdout).toContain(escapeForLog(twice));
    expect(r.stdout).toContain(escapeForLog("docs/specs/a.md"));
    expectNoCommand(r.stdout + r.stderr);
  });

  it("[RELEASE-009] prints an implemented spec whose ID has no test escaped", () => {
    const spec = `docs/specs/${HOSTILE}.md`;
    const r = specCheck(project({ [spec]: `${IMPLEMENTED}- **${ref("B-001")}** b\n` }));
    expect(r.status, r.stdout).toBe(1);
    expect(r.stdout).toContain(
      `  ERROR ${escapeForLog("B-001")} (${escapeForLog(spec)}) has no test\n`,
    );
    expectNoCommand(r.stdout + r.stderr);
  });

  it("[RELEASE-009] prints a draft spec whose ID has no test escaped, as a warning", () => {
    const spec = `docs/specs/${HOSTILE}.md`;
    const r = specCheck(project({ [spec]: `${DRAFT}- **${ref("C-001")}** c\n` }));
    expect(r.status, r.stdout).toBe(0);
    expect(r.stdout).toContain(
      `  warn  ${escapeForLog("C-001")} (${escapeForLog(spec)}) has no test\n`,
    );
    expectNoCommand(r.stdout + r.stderr);
  });

  it("[RELEASE-009] prints an error it did not expect through errorForLog and fails", () => {
    const dir = project({ "docs/specs/a.md": `${DRAFT}- **${ref("A-001")}** a\n` });
    symlinkSync(join(dir, "missing"), join(dir, "docs", "specs", `${HOSTILE}.md`));
    const r = specCheck(dir);
    expect(r.status, r.stderr).toBe(1);
    expect(r.stderr).toMatch(/^spec-check: "ENOENT[^\n]*"\n$/);
    expect(r.stderr).toContain(escapeForLog(HOSTILE).slice(1, -1));
    expectNoCommand(r.stdout + r.stderr);
  });
});

describe("the Stop hook [RELEASE-010]", () => {
  /** Runs the hook against a project whose spec-check prints its environment's names (less the one macOS adds to every process) and fails. */
  function stopHook(input: string) {
    const dir = project({
      "scripts/spec-check.mjs":
        'console.log(Object.keys(process.env).filter((k) => k !== "__CF_USER_TEXT_ENCODING").sort().join(","));\nprocess.exit(1);\n',
    });
    return spawnSync(process.execPath, [join(root, ".claude", "hooks", "stop-spec-check.mjs")], {
      env: testEnv({ CLAUDE_PROJECT_DIR: dir, HOME: dir, SECRET: "x" }),
      input,
      encoding: "utf8",
      timeout: 20000,
    });
  }

  it("[RELEASE-010] runs spec-check with only PATH and HOME", () => {
    const r = stopHook("{}");
    expect(r.status, r.stderr).toBe(0);
    const message = (JSON.parse(r.stdout) as { systemMessage: string }).systemMessage;
    expect(message.split("\n").slice(1)).toEqual(["HOME,PATH"]);
  });

  it.each(['"true"', '"false"', "1", "{}"])(
    "[RELEASE-010] checks the specs when stop_hook_active is %s, not exactly true",
    (value) => {
      const r = stopHook(`{"stop_hook_active":${value}}`);
      expect(r.status, r.stderr).toBe(0);
      expect(r.stdout).toContain("systemMessage");
    },
  );

  it("[RELEASE-010] stays silent when stop_hook_active is true", () => {
    const r = stopHook('{"stop_hook_active":true}');
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toBe("");
  });
});

/** True if the code has a `catch` whose block prints the caught error through errorForLog. */
function catchesAndPrints(source: string): boolean {
  const { masked } = lex(source);
  for (const m of masked.matchAll(/\bcatch\s*\(\s*([\w$]+)\s*\)\s*\{/g)) {
    let depth = 0;
    let end = m.index + m[0].length - 1;
    for (; end < masked.length; end++) {
      if (masked[end] === "{") depth++;
      else if (masked[end] === "}" && --depth === 0) break;
    }
    const block = masked.slice(m.index + m[0].length, end);
    if (block.includes(`errorForLog(${m[1]!})`)) return true;
  }
  return false;
}

describe("entry points [RELEASE-009]", () => {
  const entryPoints = scannedFiles().filter(
    (f) =>
      /^(?:scripts|\.claude\/hooks)\/[^/]+\.mjs$/.test(f) &&
      readFileSync(join(root, f), "utf8").startsWith("#!"),
  );

  it("[RELEASE-009] the entry points are every executable script and hook", () => {
    expect(entryPoints).toEqual([
      ".claude/hooks/guard-git.mjs",
      ".claude/hooks/stop-spec-check.mjs",
      "scripts/repo-guard.mjs",
      "scripts/spec-check.mjs",
    ]);
  });

  it("[RELEASE-009] each catches any error from its main work and prints it through errorForLog", () => {
    expect(
      entryPoints.filter((f) => !catchesAndPrints(readFileSync(join(root, f), "utf8"))),
    ).toEqual([]);
  });

  it.each([
    ["no catch", "main();"],
    [
      "a catch that prints the raw message",
      "try { main(); } catch (e) { console.error(e.message); }",
    ],
    [
      "a catch that prints another value",
      "try { main(); } catch (e) { console.error(errorForLog(x)); }",
    ],
    ["a catch in a comment", "main(); // catch (e) { errorForLog(e) }"],
  ])("[RELEASE-009] the check flags %s", (_case, source) => {
    expect(catchesAndPrints(source)).toBe(false);
  });

  it("[RELEASE-009] the check allows a catch that prints through errorForLog", () => {
    expect(
      catchesAndPrints(
        "try { main(); } catch (e) { console.error(`x: ${errorForLog(e)}`); process.exit(1); }",
      ),
    ).toBe(true);
  });
});
