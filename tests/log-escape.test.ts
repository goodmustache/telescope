// SPDX-License-Identifier: Apache-2.0
// Tests for docs/specs/release.md: a value a script or hook reports is printed through escapeForLog (RELEASE-009), and the
// Stop hook runs spec-check with an environment it builds (RELEASE-010).
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  mkdirSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { delimiter, join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, describe, expect, it } from "vitest";
import { errorForLog, escapeForLog } from "../scripts/cli.mjs";
import { testEnv } from "./helpers/env.ts";
import { copyGuardGit, root, scannedFiles } from "./helpers/repo.ts";
import { lex } from "./helpers/source.ts";
import { removeTempDirs, tempDir } from "./helpers/temp.ts";
import { rmSync } from "node:fs";
import { checkVersion, compareVersions, planPush } from "../scripts/release.mjs";
import { existsSync } from "node:fs";
import { BAD_IDS, BAD_SHAS, GOOD_IDS, nestedTag, type GitObject } from "./helpers/workflow.ts";
import { readdirSync } from "node:fs";

const HOSTILE = "h\n::error::x##[error]y";

afterAll(removeTempDirs);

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
  return spawnSync(process.execPath, ["--no-env-file", join(root, "scripts", "spec-check.mjs")], {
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
    return spawnSync(
      process.execPath,
      ["--no-env-file", join(root, ".claude", "hooks", "stop-spec-check.mjs")],
      {
        env: testEnv({ CLAUDE_PROJECT_DIR: dir, HOME: dir, SECRET: "x", DO_NOT_TRACK: undefined }),
        input,
        encoding: "utf8",
        timeout: 20000,
      },
    );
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

/** What git writes to stderr in the repo-guard tests: text, then a line that could start a workflow command. */
const RELAYED = "a\n::error::x##[error]y";

/** The notices LEGAL.md has to contain for repo-guard to pass. */
const LEGAL_NOTICES = [
  "uses trademarks and/or copyrights owned by Paizo Inc., used under Paizo's Community Use Policy (paizo.com/licenses/communityuse)",
  "We are expressly prohibited from charging you to use or access this content.",
  "is not published, endorsed, or specifically approved by Paizo.",
  "This product is licensed under the ORC License located at the Library of Congress at TX 9-307-067",
  "Reserved Material",
  "Expressly Designated Licensed Material",
];

describe("repo-guard.mjs log escaping [RELEASE-009]", () => {
  /** A program on PATH, run by the current runtime whatever PATH holds. */
  function stub(name: string, body: string): string {
    const dir = tempDir("log-stub-");
    writeFileSync(join(dir, name), `#!${process.execPath} --no-env-file\n${body}\n`);
    chmodSync(join(dir, name), 0o755);
    return dir;
  }

  /** Runs repo-guard in `cwd` with `before` ahead of the real PATH. */
  function guard(cwd: string, before?: string) {
    const path = process.env["PATH"] ?? "";
    return spawnSync(process.execPath, ["--no-env-file", join(root, "scripts", "repo-guard.mjs")], {
      cwd,
      env: testEnv({ PATH: before === undefined ? path : `${before}${delimiter}${path}` }),
      encoding: "utf8",
      timeout: 20000,
    });
  }

  /** A `git` stub that fails exactly `ls-files -z` with RELAYED on stderr and exits 3 on any other arguments. */
  const failingGit = () =>
    stub(
      "git",
      `if (process.argv.slice(2).join(" ") !== "ls-files -z") process.exit(3);\nprocess.stderr.write(${JSON.stringify(RELAYED)} + "\\n");\nprocess.exit(2);`,
    );
  const LEGAL_MISSING = ["LICENSE", "NOTICE", "LEGAL.md"]
    .map((f) => `ERROR missing required file: ${escapeForLog(f)}\n`)
    .join("");

  const expectNoCommandIn = (r: { stdout: string; stderr: string }) =>
    expectNoCommand(r.stdout + r.stderr);

  it("[RELEASE-009] prints a forbidden tracked path escaped", () => {
    const dir = tempDir("log-guard-");
    const file = `a${HOSTILE}.pdf`;
    const git = (...args: string[]) => spawnSync("git", args, { cwd: dir, env: testEnv() });
    git("init", "-q");
    writeFileSync(join(dir, file), "x");
    git("add", "-f", ".");
    const r = guard(dir);
    expect(r.status).toBe(1);
    expect(r.stdout).toBe(
      `ERROR forbidden file is tracked: ${escapeForLog(file)}\n${LEGAL_MISSING}`,
    );
    expect(r.stderr).toBe("");
    expectNoCommandIn(r);
  });

  /** A git repository holding LICENSE, NOTICE and LEGAL.md (with `notices`), less the files in `omit`. */
  function legalRepo(notices: readonly string[], omit: readonly string[] = []): string {
    const dir = tempDir("log-guard-");
    spawnSync("git", ["init", "-q"], { cwd: dir, env: testEnv() });
    const files: Record<string, string> = {
      LICENSE: "x\n",
      NOTICE: "x\n",
      "LEGAL.md": notices.join("\n"),
    };
    for (const [f, text] of Object.entries(files))
      if (!omit.includes(f)) writeFileSync(join(dir, f), text);
    return dir;
  }

  it("[REPO-002] checks the six notices the spec names", () => {
    expect(LEGAL_NOTICES).toHaveLength(6);
  });

  it("[RELEASE-009] [REPO-002] prints every missing legal file escaped", () => {
    const bare = tempDir("log-guard-");
    spawnSync("git", ["init", "-q"], { cwd: bare, env: testEnv() });
    const empty = guard(bare);
    expect(empty.status).toBe(1);
    expect(empty.stdout).toBe(LEGAL_MISSING);
    expect(empty.stderr).toBe("");
  });

  it.each(["LICENSE", "NOTICE", "LEGAL.md"])(
    "[RELEASE-009] [REPO-002] prints %s missing alone, escaped",
    (file) => {
      const r = guard(legalRepo(LEGAL_NOTICES, [file]));
      expect(r.status).toBe(1);
      expect(r.stdout).toBe(`ERROR missing required file: ${escapeForLog(file)}\n`);
      expect(r.stderr).toBe("");
    },
  );

  it.each(LEGAL_NOTICES.map((notice, i) => [i, notice] as const))(
    "[RELEASE-009] [REPO-002] prints notice %i missing alone, escaped",
    (i, notice) => {
      const r = guard(legalRepo(LEGAL_NOTICES.filter((_, j) => j !== i)));
      expect(r.status).toBe(1);
      expect(r.stdout).toBe(
        `ERROR LEGAL.md is missing required notice text: ${escapeForLog(notice)}\n`,
      );
      expect(r.stderr).toBe("");
    },
  );

  it("[RELEASE-009] prints a failed git ls-files escaped", () => {
    const r = guard(tempDir("log-guard-"), failingGit());
    expect(r.status).toBe(1);
    expect(r.stdout).toBe("");
    expect(r.stderr).toBe(
      `repo-guard: ${escapeForLog(RELAYED)}\nrepo-guard: git ls-files failed: "exit 2"\n`,
    );
    expectNoCommandIn(r);
  });

  it("[RELEASE-009] prints what git writes to stderr escaped on a successful run", () => {
    const noisy = stub("git", `process.stderr.write(${JSON.stringify(`${RELAYED}\n`)});`);
    const dir = tempDir("log-guard-");
    for (const f of ["LICENSE", "NOTICE"]) writeFileSync(join(dir, f), "x\n");
    writeFileSync(join(dir, "LEGAL.md"), LEGAL_NOTICES.join("\n"));
    const r = guard(dir, noisy);
    expect(r.status, r.stdout + r.stderr).toBe(0);
    expect(r.stdout).toBe("repo-guard: ok\n");
    expect(r.stderr).toBe(`repo-guard: ${escapeForLog(RELAYED)}\n`);
    expectNoCommandIn(r);
  });

  it("[RELEASE-009] prints the signal, not an exit code, when git is killed", () => {
    const dir = tempDir("log-git-");
    writeFileSync(join(dir, "git"), "#!/bin/sh\nkill -TERM $$\n");
    chmodSync(join(dir, "git"), 0o755);
    const r = guard(tempDir("log-guard-"), dir);
    expect(r.status).toBe(1);
    expect(r.stdout).toBe("");
    expect(r.stderr).toBe('repo-guard: git ls-files failed: "signal SIGTERM"\n');
  });

  it("[RELEASE-009] prints the exit code when git writes nothing to stderr", () => {
    const r = guard(tempDir("log-guard-"), stub("git", "process.exit(2);"));
    expect(r.status).toBe(1);
    expect(r.stdout).toBe("");
    expect(r.stderr).toBe('repo-guard: git ls-files failed: "exit 2"\n');
  });

  it("[RELEASE-009] quotes the error of a git that cannot start", () => {
    const r = spawnSync(
      process.execPath,
      ["--no-env-file", join(root, "scripts", "repo-guard.mjs")],
      {
        cwd: tempDir("log-guard-"),
        env: testEnv({ PATH: tempDir("log-bin-") }),
        encoding: "utf8",
        timeout: 20000,
      },
    );
    expect(r.status).toBe(1);
    expect(r.stdout).toBe("");
    expect(r.stderr).toBe(
      'repo-guard: git ls-files failed: "Executable not found in $PATH: \\"git\\""\n',
    );
  });

  it("[RELEASE-009] prints an uncaught system error escaped, without a stack", () => {
    const dir = tempDir("log-dangling-");
    const git = (...args: string[]) => spawnSync("git", args, { cwd: dir, env: testEnv() });
    git("init", "-q");
    mkdirSync(join(dir, "LEGAL.md"));
    git("add", "-A");
    let eisdir: unknown;
    try {
      readFileSync(join(dir, "LEGAL.md"), "utf8");
    } catch (e) {
      eisdir = e;
    }
    const r = guard(dir);
    const out = r.stdout + r.stderr;
    expect(r.status, out).toBe(1);
    expect(r.stdout).toBe("");
    expect(r.stderr).toBe(`repo-guard: ${errorForLog(eisdir)}\n`);
    expectNoCommand(out);
  });
});

/** Where the `{` that most closely encloses `index` in `masked` is, or -1 at module level. */
function enclosingBrace(masked: string, index: number): number {
  let depth = 0;
  for (let i = index - 1; i >= 0; i--) {
    if (masked[i] === "}") depth++;
    else if (masked[i] === "{" && depth-- === 0) return i;
  }
  return -1;
}

/** True if `index` is at module level or directly in an `if (import.meta.main) { … }` block. */
function topLevel(masked: string, index: number): boolean {
  const open = enclosingBrace(masked, index);
  return open === -1 || /\bif\s*\(\s*import\.meta\.main\s*\)\s*$/.test(masked.slice(0, open));
}

/** True if the code has a top-level `catch` (see topLevel) whose block prints the caught error through errorForLog. */
function catchesAndPrints(source: string): boolean {
  const { masked } = lex(source);
  for (const m of masked.matchAll(/\bcatch\s*\(\s*([\w$]+)\s*\)\s*\{/g)) {
    if (!topLevel(masked, m.index)) continue;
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

/** The executable scripts and hooks: the tracked `.mjs` files there that start with a shebang. */
function scannedEntryPoints(): string[] {
  return scannedFiles().filter(
    (f) =>
      /^(?:scripts|\.claude\/hooks)\/[^/]+\.mjs$/.test(f) &&
      readFileSync(join(root, f), "utf8").startsWith("#!"),
  );
}

describe("entry points [RELEASE-009]", () => {
  const entryPoints = scannedEntryPoints();

  it("[RELEASE-009] the entry points are every executable script and hook", () => {
    expect(entryPoints).toEqual([
      ".claude/hooks/guard-git.mjs",
      ".claude/hooks/stop-spec-check.mjs",
      "scripts/build-site.mjs",
      "scripts/delta.mjs",
      "scripts/guard-git-drift.mjs",
      "scripts/pages.mjs",
      "scripts/release.mjs",
      "scripts/repo-guard.mjs",
      "scripts/spec-check.mjs",
      "scripts/upstream.mjs",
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

describe("entry points that can't load scripts/cli.mjs [RELEASE-009] [REPO-003]", () => {
  const ENTRY_POINTS = [
    ".claude/hooks/guard-git.mjs",
    ".claude/hooks/stop-spec-check.mjs",
    "scripts/build-site.mjs",
    "scripts/delta.mjs",
    "scripts/guard-git-drift.mjs",
    "scripts/pages.mjs",
    "scripts/release.mjs",
    "scripts/repo-guard.mjs",
    "scripts/spec-check.mjs",
    "scripts/upstream.mjs",
  ];
  /** The name of the copy's directory: it ends up in a missing module's message. */
  const NAME = `${HOSTILE}\u2028\u2029\u007f`;
  const BROKEN = "export const escapeForLog = ;\n";

  /** A copy of the entry points whose scripts/cli.mjs is missing or has a syntax error. */
  function copy(cli: "missing" | "broken"): string {
    const dir = join(tempDir("entry-load-"), NAME);
    for (const f of ENTRY_POINTS) {
      mkdirSync(join(dir, f, ".."), { recursive: true });
      copyFileSync(join(root, f), join(dir, f));
    }
    copyGuardGit(dir);
    if (cli === "broken") writeFileSync(join(dir, "scripts", "cli.mjs"), BROKEN);
    return dir;
  }

  /** The message of the error importing `file` throws. */
  function importError(file: string): string {
    const r = spawnSync(
      process.execPath,
      [
        "--no-env-file",
        "-e",
        "try { await import(process.argv[1]); } catch (e) { process.stdout.write(e.message); }",
        pathToFileURL(file).href,
      ],
      { env: testEnv(), encoding: "utf8", timeout: 20000 },
    );
    return r.stdout;
  }

  /** Runs entry point `f` of the copy `dir`, in `dir`. */
  function run(dir: string, f: string, input = "{}") {
    return spawnSync(process.execPath, ["--no-env-file", join(dir, f)], {
      cwd: dir,
      env: testEnv({ CLAUDE_PROJECT_DIR: dir }),
      input,
      encoding: "utf8",
      timeout: 20000,
    });
  }

  const GIT = JSON.stringify({ tool_input: { command: "git commit -n -m x" } });

  /** Each entry point, the input it reads, the status it fails with and the prefix of its error line. */
  const LOADS: [string, string, number, string][] = [
    [
      ".claude/hooks/guard-git.mjs",
      GIT,
      2,
      "Blocked by .claude/hooks/guard-git.mjs: guard-git failed, so this git command is blocked: ",
    ],
    [".claude/hooks/stop-spec-check.mjs", "{}", 1, "stop-spec-check: "],
    ["scripts/build-site.mjs", "", 1, "build-site: "],
    ["scripts/delta.mjs", "", 1, "delta: "],
    ["scripts/guard-git-drift.mjs", "", 1, "guard-git-drift: "],
    ["scripts/pages.mjs", "", 1, "pages: "],
    ["scripts/release.mjs", "", 1, "release: "],
    ["scripts/repo-guard.mjs", "", 1, "repo-guard: "],
    ["scripts/spec-check.mjs", "", 1, "spec-check: "],
    ["scripts/upstream.mjs", "", 1, "upstream: "],
  ];

  it("[RELEASE-009] the copied and load-tested entry points are exactly the executable scripts and hooks", () => {
    const scanned = scannedEntryPoints();
    expect(ENTRY_POINTS).toEqual(scanned);
    expect(LOADS.map(([f]) => f)).toEqual(scanned);
  });

  describe.each(["missing", "broken"] as const)("with scripts/cli.mjs %s", (cli) => {
    it.each(LOADS)(
      "[RELEASE-009] [REPO-003] %s prints the error as one escaped line and fails",
      (f, input, status, prefix) => {
        const dir = copy(cli);
        const r = run(dir, f, input);
        const out = r.stdout + r.stderr;
        expect(r.status, out).toBe(status);
        expect(r.stdout).toBe("");
        expect(r.stderr.startsWith(prefix), out).toBe(true);
        expect(r.stderr.endsWith("\n"), out).toBe(true);
        const quoted = r.stderr.slice(prefix.length, -1);
        expect(quoted).not.toContain("\n");
        const message = JSON.parse(quoted) as string;
        // The entry point's own escape agrees with escapeForLog.
        expect(quoted).toBe(escapeForLog(message));
        if (cli === "missing") expect(message).toContain(join(NAME, f));
        else expect(message).toBe(importError(join(dir, "scripts", "cli.mjs")));
        expectNoCommand(out);
      },
    );

    it("[REPO-003] guard-git lets a command without git run", () => {
      const r = run(
        copy(cli),
        ".claude/hooks/guard-git.mjs",
        JSON.stringify({ tool_input: { command: "ls" } }),
      );
      expect(r.status, r.stderr).toBe(0);
      expect(r.stderr).toBe("");
    });
  });

  /** The specifiers of the static `import` and `export … from` statements in `source`. */
  function staticImports(source: string): string[] {
    const { stripped } = lex(source);
    return [
      ...stripped.matchAll(
        /^\s*(?:import(?!\s*[(.])|export\b[^;]*?\bfrom)[^;"']*?["']([^"']+)["']/gm,
      ),
    ].map((m) => m[1]!);
  }

  /** The positions of the dynamic `import(` calls in `source` that are not inside a top-level `try` block. */
  function importsOutsideTry(source: string): number[] {
    const { masked } = lex(source);
    const tries = [...masked.matchAll(/\btry\s*\{/g)]
      .filter((m) => topLevel(masked, m.index))
      .map((m) => {
        const open = m.index + m[0].length - 1;
        let depth = 0;
        let end = open;
        for (; end < masked.length; end++) {
          if (masked[end] === "{") depth++;
          else if (masked[end] === "}" && --depth === 0) break;
        }
        return [open, end] as const;
      });
    return [...masked.matchAll(/\bimport\s*\(/g)]
      .map((m) => m.index)
      .filter((i) => !tries.some(([open, end]) => open < i && i < end));
  }

  it("[RELEASE-009] [REPO-003] each imports only node: modules statically, and loads the rest in a top-level try", () => {
    const problems = ENTRY_POINTS.flatMap((f) => {
      const source = readFileSync(join(root, f), "utf8");
      return [
        ...staticImports(source)
          .filter((s) => !s.startsWith("node:"))
          .map((s) => `${f} imports ${s} statically`),
        ...importsOutsideTry(source).map(
          (i) => `${f} imports a module outside a top-level try at ${i}`,
        ),
      ];
    });
    expect(problems).toEqual([]);
    expect(ENTRY_POINTS.every((f) => readFileSync(join(root, f), "utf8").includes("import("))).toBe(
      true,
    );
  });

  it.each([
    ['import { a } from "./cli.mjs";\n', ["./cli.mjs"]],
    ['import {\n  a,\n  b,\n} from "../x.mjs";\n', ["../x.mjs"]],
    ['import "./side.mjs";\n', ["./side.mjs"]],
    ['export { a } from "./y.mjs";\n', ["./y.mjs"]],
    ['import { a } from "node:fs";\nconst m = await import("./z.mjs");\n', ["node:fs"]],
    ['// import { a } from "./c.mjs";\n', []],
  ])("[RELEASE-009] the static-import scan reads %j", (source, expected) => {
    expect(staticImports(source)).toEqual(expected);
  });

  it.each([
    ['const m = await import("./a.mjs");\n', 1],
    ['function f() { try { return import("./a.mjs"); } catch (e) { g(e); } }\n', 1],
    ['try { await import("./a.mjs"); } catch (e) { g(e); }\n', 0],
    ['if (import.meta.main) { try { await import("./a.mjs"); } catch (e) { g(e); } }\n', 0],
    ['// import("./a.mjs")\n', 0],
  ])("[RELEASE-009] the dynamic-import scan reads %j", (source, outside) => {
    expect(importsOutsideTry(source)).toHaveLength(outside);
  });

  it.each([
    [
      "a catch inside a function",
      "function f() { try { g(); } catch (e) { console.error(errorForLog(e)); } }\nf();",
    ],
    [
      "a catch inside another block",
      "if (x) { try { g(); } catch (e) { console.error(errorForLog(e)); } }",
    ],
  ])("[RELEASE-009] the entry-point check flags %s", (_case, source) => {
    expect(catchesAndPrints(source)).toBe(false);
  });

  it.each([
    ["a module-level catch", "try { main(); } catch (e) { console.error(errorForLog(e)); }"],
    [
      "a catch in the import.meta.main block",
      "if (import.meta.main) {\n  try { main(); } catch (e) { console.error(errorForLog(e)); }\n}",
    ],
  ])("[RELEASE-009] the entry-point check allows %s", (_case, source) => {
    expect(catchesAndPrints(source)).toBe(true);
  });
});

describe("guard-git.mjs log escaping [RELEASE-009]", () => {
  const BLOCKED = "Blocked by .claude/hooks/guard-git.mjs: ";
  const HOOKS = "the git hooks in .githooks/ that refuse PDFs and raw/ output";
  const GUARDED = ".githooks, scripts/repo-guard.mjs, scripts/cli.mjs";

  /** What git writes to stderr for `args` in `dir`, trimmed. */
  function gitStderr(dir: string, ...args: string[]): string {
    return spawnSync("git", args, { cwd: dir, env: testEnv(), encoding: "utf8" }).stderr.trim();
  }

  function hook(command: string, project?: string) {
    return spawnSync(
      process.execPath,
      ["--no-env-file", join(root, ".claude", "hooks", "guard-git.mjs")],
      {
        cwd: root,
        env: testEnv(project === undefined ? {} : { CLAUDE_PROJECT_DIR: project }),
        input: JSON.stringify({ tool_input: { command } }),
        encoding: "utf8",
        timeout: 20000,
      },
    );
  }

  it("prints a rejected path escaped", () => {
    const path = `a${HOSTILE}\u2028\u007f.pdf`;
    const r = hook(`git add '${path}'`);
    expect(r.status).toBe(2);
    expect(r.stderr).toBe(
      `${BLOCKED}source PDFs / raw extraction output must never be committed: ${escapeForLog(path)}\n`,
    );
    expectNoCommand(r.stdout + r.stderr);
  });

  it("prints a core.hooksPath value escaped", () => {
    const dir = tempDir("log-hook-");
    spawnSync("git", ["init", "-q"], { cwd: dir, env: testEnv() });
    spawnSync("git", ["config", "core.hooksPath", HOSTILE], { cwd: dir, env: testEnv() });
    const r = hook("git commit -m x", dir);
    expect(r.status).toBe(2);
    expect(r.stderr).toBe(
      `${BLOCKED}core.hooksPath is ${escapeForLog(HOSTILE)}, not ".githooks", so the git hooks in .githooks/ that refuse PDFs and raw/ output would not run. Run scripts/setup-claude.sh first.\n`,
    );
    expectNoCommand(r.stdout + r.stderr);
  });

  it("prints what git writes to stderr escaped", () => {
    const dir = tempDir("log-hook-");
    spawnSync("git", ["init", "-q"], { cwd: dir, env: testEnv() });
    writeFileSync(join(dir, ".git", "config"), `[core\n${HOSTILE}`);
    const r = hook("git commit -m x", dir);
    expect(r.status).toBe(2);
    expect(r.stdout).toBe("");
    expect(r.stderr).toBe(
      `${BLOCKED}could not read core.hooksPath (git exited 128: ${escapeForLog(gitStderr(dir, "config", "--get", "core.hooksPath"))}), so ${HOOKS} would not run. Run scripts/setup-claude.sh first.\n`,
    );
    expectNoCommand(r.stdout + r.stderr);
  });

  it("prints what git writes to stderr when it can't read core.hooksPath escaped", () => {
    const dir = join(tempDir("log-hook-"), "h#x");
    mkdirSync(dir);
    writeFileSync(join(dir, ".git"), "gitdir: /nonexistent/h#x\n");
    const r = hook("git commit -m x", dir);
    expect(r.status).toBe(2);
    const git = gitStderr(dir, "config", "--get", "core.hooksPath");
    expect(git).toContain("#");
    expect(r.stdout).toBe("");
    expect(r.stderr).toBe(
      `${BLOCKED}could not read core.hooksPath (git exited 128: ${escapeForLog(git)}), so ${HOOKS} would not run. Run scripts/setup-claude.sh first.\n`,
    );
  });

  it("prints what git writes to stderr when it can't compare the guarded files escaped", () => {
    const dir = tempDir("log-hook-");
    spawnSync("git", ["init", "-q"], { cwd: dir, env: testEnv() });
    spawnSync("git", ["config", "core.hooksPath", ".githooks"], { cwd: dir, env: testEnv() });
    spawnSync("git", ["config", "status.showUntrackedFiles", "x#y"], { cwd: dir, env: testEnv() });
    const r = hook("git commit -m x", dir);
    expect(r.status).toBe(2);
    const git = gitStderr(
      dir,
      "-c",
      "core.fsmonitor=false",
      "status",
      "--porcelain",
      "--ignored",
      "--untracked-files=all",
      "--",
      ".githooks",
      "scripts/repo-guard.mjs",
      "scripts/cli.mjs",
    );
    expect(git).toContain("x#y");
    expect(r.stdout).toBe("");
    expect(r.stderr).toBe(
      `${BLOCKED}could not compare ${GUARDED} with HEAD (git exited 128: ${escapeForLog(git)}), so ${HOOKS} may not run as committed.\n`,
    );
  });

  it("prints an error that is not a plain Error once", () => {
    const r = hook("git commit -m x", join(tempDir("log-hook-"), "missing"));
    expect(r.status).toBe(2);
    expect(r.stderr).toMatch(
      /^Blocked by \.claude\/hooks\/guard-git\.mjs: could not read core\.hooksPath \(".*ENOENT.*"\), so the git hooks in \.githooks\/ that refuse PDFs and raw\/ output would not run\. Run scripts\/setup-claude\.sh first\.\n$/,
    );
  });
});

const scripts = join(root, "scripts");
const SHA = "a".repeat(40);
const GIT_ENV = testEnv({ HOME: tempDir("log-home-") }) as Record<string, string>;

function runScript(
  script: string,
  args: string[],
  cwd: string,
  vars: Record<string, string | undefined>,
) {
  return spawnSync(process.execPath, ["--no-env-file", join(scripts, script), ...args], {
    cwd,
    env: testEnv(vars),
    encoding: "utf8",
    timeout: 20000,
  });
}

/** The run failed, printed `value` through escapeForLog, and printed no line that could start a workflow command. */
function expectEscaped(r: { status: number | null; stderr: string }, value: string): void {
  expect(r.status, r.stderr).toBe(1);
  expect(r.stderr).toContain(escapeForLog(value));
  expect(r.stderr).not.toContain(value);
  for (const line of r.stderr.split("\n")) expect(line.startsWith("::"), line).toBe(false);
  expect(r.stderr).not.toContain("##[");
  expect(r.stderr.trimEnd().split("\n")).toHaveLength(1);
}

/** The run failed with a message that starts `prefix` and quotes the rest, and printed no line that could start a workflow command. */
function expectQuotedMessage(r: { status: number | null; stderr: string }, prefix: string): void {
  expect(r.status, r.stderr).toBe(1);
  expect(r.stderr.startsWith(prefix), r.stderr).toBe(true);
  for (const line of r.stderr.split("\n")) expect(line.startsWith("::"), line).toBe(false);
  expect(r.stderr).not.toContain("##[");
  expect(r.stderr.trimEnd().split("\n")).toHaveLength(1);
}

/** A non-JSON text whose parse error repeats a hostile line. */
const NOT_JSON = "x\n::error::p##[e]";

describe("release.mjs log escaping [RELEASE-009]", () => {
  function repo(version: string): string {
    const dir = tempDir("log-release-");
    spawnSync("git", ["init", "-q", "-b", "main"], { cwd: dir, env: GIT_ENV });
    writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "x", version }));
    writeFileSync(join(dir, "CHANGELOG.md"), "# Changelog\n");
    const git = (...args: string[]) =>
      spawnSync(
        "git",
        [
          "-c",
          "commit.gpgsign=false",
          "-c",
          "user.name=t",
          "-c",
          "user.email=t@example.com",
          ...args,
        ],
        { cwd: dir, env: GIT_ENV },
      );
    git("add", ".");
    git("commit", "-q", "-m", "c");
    return dir;
  }
  const run = (version: string, ...args: string[]) =>
    runScript("release.mjs", ["plan", ...args], repo(version), GIT_ENV);

  it("[RELEASE-009] prints a rejected event escaped", () => {
    expectEscaped(run("1.0.0", "--event", HOSTILE), HOSTILE);
  });

  it("[RELEASE-009] prints a rejected before escaped", () => {
    expectEscaped(run("1.0.0", "--event", "push", "--before", HOSTILE), HOSTILE);
  });

  it("[RELEASE-009] prints a rejected version escaped", () => {
    expectEscaped(
      run(`1.0.0${HOSTILE}`, "--event", "push", "--before", "0".repeat(40)),
      `1.0.0${HOSTILE}`,
    );
  });

  it("[RELEASE-009] prints a rejected version escaped in a manual plan", () => {
    expectEscaped(run(`1.0.0${HOSTILE}`, "--event", "manual"), `1.0.0${HOSTILE}`);
  });

  it("[RELEASE-009] release.mjs prints a rejected positional argument escaped", () => {
    expectEscaped(run("1.0.0", "--event", "push", HOSTILE), HOSTILE);
  });

  it("[RELEASE-009] prints a package.json that is not JSON escaped in release:check", () => {
    const dir = tempDir("log-release-");
    writeFileSync(join(dir, "package.json"), NOT_JSON);
    expectQuotedMessage(
      runScript("release.mjs", ["check"], dir, GIT_ENV),
      'release: package.json is not valid JSON: "',
    );
  });

  it("[RELEASE-009] prints a rejected version escaped in release:check", () => {
    const dir = repo(`1.0.0${HOSTILE}`);
    expectEscaped(runScript("release.mjs", ["check"], dir, GIT_ENV), `1.0.0${HOSTILE}`);
  });
});

describe("relayed git stderr [RELEASE-009]", () => {
  /** A `git` stub that fails `failing` subcommands with RELAYED on stderr and succeeds (empty) otherwise. */
  function stubGit(failing: Record<string, number>): string {
    const stub = tempDir("log-git-");
    const git = join(stub, "git");
    const script = `#!${process.execPath} --no-env-file\nconst f = ${JSON.stringify(failing)};\nconst c = f[process.argv[2]];\nif (c === undefined) process.exit(0);\nprocess.stderr.write(${JSON.stringify(RELAYED)} + "\\n");\nprocess.exit(c);\n`;
    writeFileSync(git, script);
    chmodSync(git, 0o755);
    return stub;
  }
  function repo(): string {
    const dir = tempDir("log-rel-");
    writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "x", version: "1.0.0" }));
    writeFileSync(join(dir, "CHANGELOG.md"), "# Changelog\n");
    return dir;
  }
  const run = (failing: Record<string, number>, args: string[]) =>
    runScript("release.mjs", args, repo(), {
      PATH: `${stubGit(failing)}${delimiter}${GIT_ENV.PATH}`,
    });
  const expectRelayed = (r: { status: number | null; stderr: string }) => {
    expect(r.status, r.stderr).toBe(1);
    expect(r.stderr).toContain(escapeForLog(RELAYED));
    for (const line of r.stderr.split("\n")) expect(line.startsWith("::"), line).toBe(false);
    expect(r.stderr).not.toContain("##[");
  };

  it("[RELEASE-009] release.mjs prints a failed git tag escaped", () => {
    expectRelayed(run({ tag: 2 }, ["check"]));
  });

  it("[RELEASE-009] release.mjs prints a failed git merge-base escaped", () => {
    const r = run({ "merge-base": 2 }, ["plan", "--event", "push", "--before", SHA]);
    expectRelayed(r);
    expect(r.stderr).toContain(`git merge-base failed for before ${escapeForLog(SHA)}: `);
  });

  it("[RELEASE-009] release.mjs prints a failed git rev-parse escaped", () => {
    expectRelayed(run({ "rev-parse": 2 }, ["plan", "--event", "push", "--before", "0".repeat(40)]));
  });
});

describe("quoted fixed values and Bun errors [RELEASE-009]", () => {
  /** A directory without any program on it, as a PATH. */
  const emptyBin = () => tempDir("log-bin-");
  const lines = (r: { stderr: string }) => r.stderr.trimEnd().split("\n");
  /** A program on PATH, run by the current runtime whatever PATH holds. */
  function stub(name: string, body: string): string {
    const dir = tempDir("log-stub-");
    writeFileSync(join(dir, name), `#!${process.execPath} --no-env-file\n${body}\n`);
    chmodSync(join(dir, name), 0o755);
    return dir;
  }
  function releaseProject(): string {
    const dir = tempDir("log-proj-");
    writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "x", version: "1.0.0" }));
    writeFileSync(join(dir, "CHANGELOG.md"), "# Changelog\n");
    return dir;
  }

  describe("release.mjs messages", () => {
    it("[RELEASE-009] compareVersions quotes a malformed version", () => {
      expect(() => compareVersions(`x${HOSTILE}`, "1.0.0")).toThrow(
        new Error(`malformed version ${escapeForLog(`x${HOSTILE}`)}`),
      );
    });

    it("[RELEASE-009] checkVersion quotes the version and the latest tag", () => {
      expect(checkVersion({ version: "1.0.0", latest: "v2.0.0", changelog: "" })).toBe(
        'version "1.0.0" is below the latest tag "v2.0.0"',
      );
    });

    it("[RELEASE-009] checkVersion quotes the version of a missing changelog section", () => {
      expect(checkVersion({ version: "2.0.0", latest: "v1.0.0", changelog: "" })).toBe(
        'CHANGELOG.md has no section for version "2.0.0"',
      );
    });

    it("[RELEASE-009] planPush quotes the version of a missing changelog section when it re-releases the highest tag", () => {
      expect(() =>
        planPush({
          version: "1.0.0",
          before: "0.9.0",
          tags: ["v1.0.0"],
          merged: ["v1.0.0"],
          changelog: "",
          head: SHA,
          tagged: SHA,
        }),
      ).toThrow(new Error('CHANGELOG.md has no section for version "1.0.0"'));
    });

    it("[RELEASE-009] release.mjs quotes the before of a force-push", () => {
      const git = stub("git", "process.exit(process.argv[2] === 'cat-file' ? 1 : 0);");
      const r = runScript(
        "release.mjs",
        ["plan", "--event", "push", "--before", SHA],
        releaseProject(),
        {
          PATH: git,
        },
      );
      expect(r.status, r.stderr).toBe(1);
      expect(r.stderr).toBe(
        `release: before ${escapeForLog(SHA)} is not an ancestor of HEAD, so main was force-pushed. A manual semver run of publish.yml releases the version if it has no tag\n`,
      );
    });

    it("[RELEASE-009] release.mjs prints a failed tag lookup escaped", () => {
      const git = stub(
        "git",
        `if (process.argv[2] === "rev-parse" && process.argv.includes("--verify")) { process.stderr.write(${JSON.stringify(RELAYED)}); process.exit(2); }\nif (process.argv[2] === "rev-parse") process.stdout.write("${"b".repeat(40)}\\n");`,
      );
      const r = runScript(
        "release.mjs",
        ["plan", "--event", "push", "--before", "0".repeat(40)],
        releaseProject(),
        { PATH: git },
      );
      expect(r.status, r.stderr).toBe(1);
      expect(r.stderr).toContain(
        `git rev-parse failed for ${escapeForLog("v1.0.0")}: ${escapeForLog(RELAYED)}`,
      );
    });

    it("[RELEASE-009] release.mjs quotes the message of a git that cannot start", () => {
      const r = runScript("release.mjs", ["check"], releaseProject(), { PATH: emptyBin() });
      expect(r.stderr).toMatch(
        /^release: git tag failed: "Executable not found in \$PATH: \\"git\\""$/m,
      );
      expect(lines(r)).toHaveLength(1);
    });

    it("[RELEASE-009] release.mjs quotes a file system error", () => {
      const dir = releaseProject();
      rmSync(join(dir, "CHANGELOG.md"));
      mkdirSync(join(dir, "CHANGELOG.md"));
      const r = runScript("release.mjs", ["plan", "--event", "manual"], dir, {
        PATH: GIT_ENV.PATH,
      });
      expect(r.stderr).toMatch(/^release: "EISDIR/m);
      expect(lines(r)).toHaveLength(1);
    });
  });

  describe("parseOptions messages", () => {
    const delta = (...args: string[]) =>
      runScript("delta.mjs", ["plan", ...args], planCwd(), { PATH: GIT_ENV.PATH });

    it("[RELEASE-009] quotes a flag given twice", () => {
      expect(delta("--event", "push", "--event", "push").stderr).toContain('"--event" given twice');
    });

    it("[RELEASE-009] quotes the flag that lacks a value", () => {
      expect(delta("--event", "push", "--head").stderr).toContain('missing value for "--head"');
    });

    it("[RELEASE-009] quotes the flag and the value that looks like a flag", () => {
      expect(delta("--event", "--head", "--head", SHA).stderr).toContain(
        'missing value for "--event", got "--head"',
      );
    });
  });

  describe("programs that cannot start", () => {
    it("[RELEASE-009] delta.mjs quotes the error of a gh that cannot start", () => {
      const r = runScript("delta.mjs", ["plan", "--event", "schedule", "--head", SHA], planCwd(), {
        PATH: emptyBin(),
        GH_REPO: "o/r",
        GH_TOKEN: "t",
      });
      expect(r.stderr).toMatch(/^delta: gh failed: "Executable not found in \$PATH: \\"gh\\""$/m);
    });

    it("[RELEASE-009] delta.mjs quotes the path of a gh api output that is not JSON", () => {
      const gh = stub("gh", 'process.stdout.write("not json");');
      const r = runScript("delta.mjs", ["plan", "--event", "schedule", "--head", SHA], planCwd(), {
        PATH: gh,
        GH_REPO: "o/r",
        GH_TOKEN: "t",
      });
      expect(r.stderr).toContain(
        'gh api "repos/goodmustache/sf2e-schema/git/ref/tags/delta" output is not valid JSON: ',
      );
    });
  });

  describe("delta.mjs", () => {
    it("[RELEASE-009] prints an asset listing that is not JSON escaped", () => {
      const gh = stub(
        "gh",
        `const a = process.argv.slice(2).join(" ");\nif (a.includes("git/ref/tags/delta")) process.stdout.write(JSON.stringify({ object: { type: "commit", sha: "${SHA}" } }));\nelse if (a.includes("releases/tags/delta")) process.stdout.write(JSON.stringify({ id: 7 }));\nelse process.stdout.write(${JSON.stringify(NOT_JSON)});`,
      );
      const r = runScript("delta.mjs", ["plan", "--event", "schedule", "--head", SHA], planCwd(), {
        PATH: gh,
        GH_REPO: "o/r",
        GH_TOKEN: "t",
      });
      expectQuotedMessage(r, 'delta: the asset listing is not valid JSON: "');
    });
  });

  describe("pages.mjs", () => {
    const release = {
      tag_name: "v1.0.0",
      draft: false,
      prerelease: false,
      assets: [{ name: "site.tar.gz", state: "uploaded" }],
    };
    /** A `gh` body that answers the delta tag and the releases listing, then runs `rest` for any other call. */
    const ghBody = (rest: string) =>
      `const a = process.argv.slice(2).join(" ");\nif (a.includes("git/ref/tags/delta")) process.stdout.write(JSON.stringify({ object: { type: "commit", sha: "${SHA}" } }));\nelse if (a.includes("--slurp")) process.stdout.write(JSON.stringify([[${JSON.stringify(release)}]]));\nelse { ${rest} }`;
    const gh = () => stub("gh", ghBody(""));
    const run = (vars: Record<string, string>) =>
      runScript("pages.mjs", ["--out", join(tempDir("log-out-"), "site")], tempDir("log-cwd-"), {
        GH_REPO: "o/r",
        GH_TOKEN: "t",
        ...vars,
      });

    it("[RELEASE-009] prints a releases listing that is not JSON escaped", () => {
      const stubbed = stub(
        "gh",
        `const a = process.argv.slice(2).join(" ");\nif (a.includes("git/ref/tags/delta")) process.stdout.write(JSON.stringify({ object: { type: "commit", sha: "${SHA}" } }));\nelse process.stdout.write(${JSON.stringify(NOT_JSON)});`,
      );
      expectQuotedMessage(
        run({ PATH: stubbed }),
        'pages: the releases listing is not valid JSON: "',
      );
    });

    it("[RELEASE-009] prints what a failed gh release download writes to stderr escaped", () => {
      const stubbed = stub(
        "gh",
        ghBody(`process.stderr.write(${JSON.stringify(RELAYED)}); process.exit(1);`),
      );
      const r = run({ PATH: stubbed });
      expectEscaped(r, RELAYED);
      expect(r.stderr).toContain(`pages: gh ${escapeForLog("release download")} failed (exit 1): `);
    });

    it("[RELEASE-009] quotes the error of a gh that cannot start for the download", () => {
      // The stub removes itself once it has listed the releases, so only the download's spawn fails.
      const stubbed = stub(
        "gh",
        `const a = process.argv.slice(2).join(" ");\nif (a.includes("git/ref/tags/delta")) process.stdout.write(JSON.stringify({ object: { type: "commit", sha: "${SHA}" } }));\nelse if (a.includes("--slurp")) { process.stdout.write(JSON.stringify([[${JSON.stringify(release)}]])); require("node:fs").rmSync(process.argv[1]); }`,
      );
      const r = run({ PATH: stubbed });
      expect(r.status, r.stderr).toBe(1);
      expect(r.stderr).toBe('pages: gh failed: "Executable not found in $PATH: \\"gh\\""\n');
    });

    it("[RELEASE-009] quotes the error of a tar that cannot start", () => {
      const r = run({ PATH: gh() });
      expect(r.stderr).toMatch(/^pages: tar failed: "Executable not found in \$PATH: \\"tar\\""$/m);
    });

    it("[RELEASE-009] prints what a failed tar writes to stderr escaped", () => {
      const tar = stub("tar", `process.stderr.write(${JSON.stringify(RELAYED)}); process.exit(2);`);
      const r = run({ PATH: `${gh()}${delimiter}${tar}` });
      expectEscaped(r, RELAYED);
      expect(r.stderr).toMatch(/^pages: tar "-xzf [^"\n]*\/site\.tar\.gz" failed \(exit 2\): "/);
    });

    it("[RELEASE-009] prints a file system error escaped", () => {
      const r = run({ PATH: gh(), TMPDIR: join(tempDir("log-tmp-"), `missing${HOSTILE}`) });
      expect(r.status, r.stderr).toBe(1);
      expect(r.stderr).toMatch(/^pages: "ENOENT/);
      expect(r.stderr).not.toContain("##[");
      for (const line of r.stderr.split("\n")) expect(line.startsWith("::"), line).toBe(false);
      expect(lines(r)).toHaveLength(1);
    });
  });
});

describe("values read from tool output are validated before use [RELEASE-009]", () => {
  describe("release.mjs commits", () => {
    /** A `git` that answers rev-parse HEAD and the tag lookup as given, and nothing else. */
    function git(head: string, tagged: string | undefined): string {
      const dir = tempDir("log-git-");
      const body = `const a = process.argv.slice(2);\nif (a[0] === "rev-parse" && a.includes("HEAD")) process.stdout.write(${JSON.stringify(head)});\nelse if (a[0] === "rev-parse") { ${tagged === undefined ? "process.exit(1)" : `process.stdout.write(${JSON.stringify(tagged)})`}; }\nelse if (a[0] === "show") process.exit(1);`;
      writeFileSync(join(dir, "git"), `#!${process.execPath} --no-env-file\n${body}\n`);
      chmodSync(join(dir, "git"), 0o755);
      return dir;
    }
    function releasedProject(): string {
      const dir = tempDir("log-proj-");
      writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "x", version: "1.0.0" }));
      writeFileSync(join(dir, "CHANGELOG.md"), "# Changelog\n\n## 1.0.0\n\n- x\n");
      return dir;
    }
    const plan = (g: string) =>
      runScript("release.mjs", ["plan", "--event", "push", "--before", SHA], releasedProject(), {
        PATH: `${g}${delimiter}${GIT_ENV.PATH}`,
      });

    it("[RELEASE-009] rejects a tagged commit that is not a sha before it can reach the plan's warning", () => {
      const r = plan(git(SHA, RELAYED));
      expectEscaped(r, RELAYED);
      expect(r.stderr).toContain(`git rev-parse returned ${escapeForLog(RELAYED)}, not a commit`);
      expect(r.stdout).toBe("");
      expect(r.stderr).not.toContain("::warning::");
    });

    it("[RELEASE-009] rejects a head that is not a sha", () => {
      const r = plan(git(RELAYED, undefined));
      expectEscaped(r, RELAYED);
      expect(r.stderr).toContain(`git rev-parse returned ${escapeForLog(RELAYED)}, not a commit`);
      expect(r.stdout).toBe("");
    });

    it("[RELEASE-009] planPush quotes a tagged commit that is not a sha", () => {
      expect(() =>
        planPush({
          version: "1.0.0",
          before: "0.0.0",
          tags: [],
          merged: [],
          changelog: "## 1.0.0\n",
          head: SHA,
          tagged: RELAYED,
        }),
      ).toThrow(new Error(`tagged commit ${escapeForLog(RELAYED)} is not a commit`));
    });

    it("[RELEASE-009] planPush quotes a head that is not a sha", () => {
      expect(() =>
        planPush({
          version: "1.0.0",
          before: "0.0.0",
          tags: [],
          merged: [],
          changelog: "## 1.0.0\n",
          head: RELAYED,
          tagged: SHA,
        }),
      ).toThrow(new Error(`head ${escapeForLog(RELAYED)} is not a commit`));
    });
  });

  const U = `b\u0000${HOSTILE}`;
  const asset = (name: string, extra: Record<string, unknown> = {}) => ({
    name,
    state: "uploaded",
    id: 11,
    ...extra,
  });
  const BUILD = (versionId: unknown) => [
    asset(`site-${SHA}-1-1.tar.gz`),
    asset(`version-${SHA}-1-1.json`, { id: versionId }),
  ];

  /** The schema's `delta` tag, which a scheduled plan reads before this repository's. */
  const SCHEMA_REF: [string, unknown] = [
    "repos/goodmustache/sf2e-schema/git/ref/tags/delta",
    { object: { type: "commit", sha: SHA } },
  ];
  /**
   * A `gh` that logs its arguments and answers the first route whose text its arguments contain. The
   * schema's `delta` tag is answered first, unless `schema` is false, so the routes describe this repository.
   */
  function gh(given: [string, unknown][], schema = true): { path: string; calls: () => string } {
    const routes = schema ? [SCHEMA_REF, ...given] : given;
    const dir = tempDir("log-gh-");
    const log = join(dir, "calls");
    const body = `const fs = require("node:fs");\nconst s = process.argv.slice(2).join(" ");\nfs.appendFileSync(${JSON.stringify(log)}, s + "\\n");\nconst routes = ${JSON.stringify(routes)};\nconst r = routes.find(([k]) => s.includes(k));\nif (!r) { process.stderr.write("unexpected " + s + "\\n"); process.exit(1); }\nconst v = r[1];\nprocess.stdout.write(v !== null && typeof v === "object" && Object.hasOwn(v, "raw") ? v.raw : JSON.stringify(v));`;
    writeFileSync(join(dir, "gh"), `#!${process.execPath} --no-env-file\n${body}\n`);
    chmodSync(join(dir, "gh"), 0o755);
    return { path: dir, calls: () => (existsSync(log) ? readFileSync(log, "utf8") : "") };
  }
  const plan = (path: string) =>
    runScript("delta.mjs", ["plan", "--event", "schedule", "--head", SHA], planCwd(), {
      PATH: path,
      GH_REPO: "o/r",
      GH_TOKEN: "t",
    });

  const pages = (path: string) =>
    runScript("pages.mjs", ["--out", join(tempDir("log-out-"), "site")], tempDir("log-cwd-"), {
      PATH: path,
      GH_REPO: "o/r",
      GH_TOKEN: "t",
    });

  describe("the delta tag's object", () => {
    for (const [what, sha] of [
      ["a hostile sha", U],
      ["a path", "../../x"],
    ] as const) {
      for (const [script, run] of [
        ["delta.mjs", plan],
        ["pages.mjs", pages],
      ] as const) {
        it(`[RELEASE-009] ${script} rejects an annotated tag with ${what} before calling gh again`, () => {
          const g = gh([["git/ref/tags/delta", { object: { type: "tag", sha } }]]);
          (sha === U ? expectEscaped : expectQuoted)(run(g.path), sha);
          expect(g.calls()).not.toContain("git/tags/");
        });
        it(`[RELEASE-009] ${script} rejects a commit with ${what}`, () => {
          const g = gh([["git/ref/tags/delta", { object: { type: "commit", sha } }]]);
          (sha === U ? expectEscaped : expectQuoted)(run(g.path), sha);
        });
      }
    }

    it("[RELEASE-009] delta.mjs rejects the schema's annotated delta tag with a hostile sha before calling gh again", () => {
      const g = gh([[SCHEMA_REF[0], { object: { type: "tag", sha: U } }]], false);
      expectEscaped(plan(g.path), U);
      expect(g.calls()).not.toContain("git/tags/");
      expect(g.calls()).not.toContain("repos/o/r/");
    });

    it("[RELEASE-009] delta.mjs rejects an answer for the schema's delta tag without an object", () => {
      const g = gh([[SCHEMA_REF[0], {}]], false);
      expectQuotedMessage(
        plan(g.path),
        'delta: the delta tag\'s object must be a commit or a tag, got "undefined"',
      );
      expect(g.calls()).not.toContain("repos/o/r/");
    });

    it("[RELEASE-009] rejects an object that is neither a commit nor a tag", () => {
      const g = gh([["git/ref/tags/delta", { object: { type: U, sha: SHA } }]]);
      expectEscaped(plan(g.path), U);
    });

    it("[RELEASE-009] rejects a sha that is not a string", () => {
      const g = gh([["git/ref/tags/delta", { object: { type: "commit", sha: 7 } }]]);
      expectQuoted(plan(g.path), "7");
    });

    it("[RELEASE-009] peels a nested annotated tag", () => {
      const g = gh([
        ["git/ref/tags/delta", { object: { type: "tag", sha: "c".repeat(40) } }],
        ["git/tags/" + "c".repeat(40), { object: { type: "commit", sha: SHA } }],
        ["releases/tags/delta", { id: 7 }],
        ["releases/7/assets", [[]]],
      ]);
      const r = plan(g.path);
      expect(r.status, r.stderr).toBe(0);
      expect(g.calls()).toContain(`git/tags/${"c".repeat(40)}`);
    });

    it("[RELEASE-009] stops peeling annotated tags at 5 levels", () => {
      const g = gh([
        ["git/ref/tags/delta", { object: { type: "tag", sha: "c".repeat(40) } }],
        ["git/tags/", { object: { type: "tag", sha: "c".repeat(40) } }],
      ]);
      const r = plan(g.path);
      expectQuotedMessage(r, "delta: ");
      expect(r.stderr).toContain("more than 5 levels");
      expect(
        g
          .calls()
          .split("\n")
          .filter((l) => l.includes("git/tags/")),
      ).toHaveLength(5);
    });

    /** Routes for the delta tag pointing at `object`, through the nested tag objects of nestedTag. */
    const nested = (levels: number, end: GitObject): [string, unknown][] => {
      const { object, tags } = nestedTag(levels, end);
      return [
        ["git/ref/tags/delta", { object }],
        ...Object.entries(tags).map(([sha, o]): [string, unknown] => [
          "git/tags/" + sha,
          { object: o },
        ]),
      ];
    };
    const tagCalls = (g: { calls: () => string }) =>
      g
        .calls()
        .split("\n")
        .filter((l) => l.includes("git/tags/"));

    for (const [script, run] of [
      ["delta.mjs", plan],
      ["pages.mjs", pages],
    ] as const) {
      it.each([1, 5])(
        `[RELEASE-009] ${script} peels an annotated tag nested %i levels, as the workflow does`,
        (levels) => {
          const g = gh(nested(levels, { type: "commit", sha: SHA }));
          const r = run(g.path);
          expect(r.stderr).not.toContain("nested more than");
          expect(tagCalls(g)).toHaveLength(levels);
        },
      );

      it(`[RELEASE-009] ${script} rejects an annotated tag nested 6 levels, as the workflow does`, () => {
        const g = gh(nested(6, { type: "commit", sha: SHA }));
        const r = run(g.path);
        expect(r.status).toBe(1);
        expect(r.stderr).toBe(
          `${script.replace(".mjs", "")}: the delta tag is an annotated tag nested more than 5 levels\n`,
        );
        expect(tagCalls(g)).toHaveLength(5);
      });

      it.each([0, 2])(
        `[RELEASE-009] ${script} rejects a blob behind %i tag objects, as the workflow does`,
        (levels) => {
          const g = gh(nested(levels, { type: "blob", sha: SHA }));
          const r = run(g.path);
          expect(r.status).toBe(1);
          expect(r.stderr).toBe(
            `${script.replace(".mjs", "")}: the delta tag's object must be a commit or a tag, got ${escapeForLog("blob")}\n`,
          );
          expect(g.calls()).not.toContain(SHA);
        },
      );
    }

    describe.each(BAD_SHAS)("a tag object sha with %s, which the workflow refuses", (_n, bad) => {
      const states: [string, [string, unknown][]][] = [
        ["the ref's commit", [["git/ref/tags/delta", { object: { type: "commit", sha: bad } }]]],
        ["the ref's tag", [["git/ref/tags/delta", { object: { type: "tag", sha: bad } }]]],
        ["a peeled commit", nested(1, { type: "commit", sha: bad })],
        ["a peeled tag", nested(1, { type: "tag", sha: bad })],
      ];
      for (const [script, run] of [
        ["delta.mjs", plan],
        ["pages.mjs", pages],
      ] as const) {
        it.each(states)(
          `[RELEASE-009] ${script} refuses it in %s before any call uses it`,
          (_w, routes) => {
            const g = gh(routes);
            const r = run(g.path);
            expectQuotedMessage(r, `${script.replace(".mjs", "")}: `);
            expect(r.stderr).toBe(
              `${script.replace(".mjs", "")}: the delta tag's object must have a 40-hex sha, got ${escapeForLog(bad)}\n`,
            );
            expect(g.calls()).not.toContain(bad.trim());
          },
        );
      }
    });

    it("[RELEASE-009] quotes the error of an asset listing that holds null", () => {
      const g = gh([
        ["git/ref/tags/delta", { object: { type: "commit", sha: SHA } }],
        ["releases/tags/delta", { id: 7 }],
        ["releases/7/assets", [[null]]],
      ]);
      expectQuotedMessage(plan(g.path), 'delta: an asset must be an object, got "null"');
    });

    it("[RELEASE-009] deltaCommit rejects a repository that is not owner/name before calling gh", () => {
      const g = gh([["", { object: { type: "commit", sha: SHA } }]]);
      const url = pathToFileURL(join(scripts, "delta.mjs")).href;
      const code =
        "import(process.argv[1]).then((m) => { try { m.deltaCommit(process.argv[2], { PATH: process.env.PATH }); } catch (e) { console.error(e.message); } });";
      const r = spawnSync(process.execPath, ["--no-env-file", "-e", code, url, `o/r${HOSTILE}`], {
        cwd: tempDir("log-cwd-"),
        encoding: "utf8",
        env: testEnv({ PATH: g.path }),
      });
      expect(r.stderr).toContain(escapeForLog(`o/r${HOSTILE}`));
      expect(g.calls()).toBe("");
    });
  });

  describe("the delta release and its assets", () => {
    const REF = ["git/ref/tags/delta", { object: { type: "commit", sha: SHA } }] as [
      string,
      unknown,
    ];
    for (const id of [U, "../../x", 0, -1, 1.5, true, null]) {
      it(`[RELEASE-009] rejects the release id ${JSON.stringify(id)} before listing its assets`, () => {
        const g = gh([REF, ["releases/tags/delta", { id }]]);
        const r = plan(g.path);
        if (typeof id === "string") (id === U ? expectEscaped : expectQuoted)(r, id);
        else
          expectQuotedMessage(r, 'delta: the delta release id must be a positive integer, got "');
        expect(g.calls()).not.toContain("/assets");
      });
    }

    for (const id of [U, "../../x", 0, -1, 1.5, null]) {
      it(`[RELEASE-009] rejects the version asset id ${JSON.stringify(id)} before downloading it`, () => {
        const g = gh([REF, ["releases/tags/delta", { id: 7 }], ["releases/7/assets", [BUILD(id)]]]);
        const r = plan(g.path);
        if (typeof id === "string") (id === U ? expectEscaped : expectQuoted)(r, id);
        else
          expectQuotedMessage(r, 'delta: the version asset id must be a positive integer, got "');
        expect(g.calls()).not.toContain("releases/assets/");
      });
    }

    it.each<[string, unknown]>([
      ["null", null],
      ["false", false],
      ["0", 0],
      ["an array", [{ id: 7 }]],
    ])(
      "[RELEASE-009] refuses a delta release that is %s, which only a 404 may leave out",
      (_n, body) => {
        const g = gh([REF, ["releases/tags/delta", body]]);
        const r = plan(g.path);
        expect(r.status, r.stderr).toBe(1);
        expect(r.stderr).toBe(
          `delta: the delta release must be an object, got ${escapeForLog(JSON.stringify(body))}\n`,
        );
        expect(g.calls()).not.toContain("/assets");
      },
    );

    /** A row of BAD_IDS as gh would print it: a JSON number when the text is one, else a string. */
    const asJson = (text: string): unknown => (/^-?(0|[1-9]\d*)$/.test(text) ? Number(text) : text);
    it.each(BAD_IDS)(
      "[RELEASE-009] refuses a release id that is %s, as the workflow does",
      (_n, bad) => {
        const g = gh([REF, ["releases/tags/delta", { id: asJson(bad) }]]);
        expectQuotedMessage(
          plan(g.path),
          "delta: the delta release id must be a positive integer, got ",
        );
        expect(g.calls()).not.toContain("/assets");
      },
    );
    it.each(BAD_IDS)(
      "[RELEASE-009] refuses a version asset id that is %s, as the workflow does",
      (_n, bad) => {
        const g = gh([
          REF,
          ["releases/tags/delta", { id: 7 }],
          ["releases/7/assets", [BUILD(asJson(bad))]],
        ]);
        expectQuotedMessage(
          plan(g.path),
          "delta: the version asset id must be a positive integer, got ",
        );
        expect(g.calls()).not.toContain("releases/assets/");
      },
    );

    it.each(GOOD_IDS)(
      "[RELEASE-009] reads a release id and a version asset id that are %s in decimal, as the workflow does",
      (_n, text, id) => {
        const assets = JSON.stringify([BUILD(0)]).replace('"id":0', `"id":${text}`);
        const g = gh([
          REF,
          ["releases/tags/delta", { raw: `{"id":${text}}` }],
          [`releases/${id}/assets`, { raw: assets }],
          [`releases/assets/${id}`, { channel: "delta" }],
        ]);
        const r = plan(g.path);
        expect(r.status, r.stderr).toBe(0);
        expect(g.calls()).toContain(`releases/${id}/assets?`);
        expect(g.calls()).toContain(`releases/assets/${id} `);
      },
    );

    it("[RELEASE-009] downloads the version asset by a valid id", () => {
      const g = gh([
        REF,
        ["releases/tags/delta", { id: 7 }],
        ["releases/7/assets", [BUILD(11)]],
        ["releases/assets/11", { channel: "delta" }],
      ]);
      const r = plan(g.path);
      expect(r.status, r.stderr).toBe(0);
      expect(g.calls()).toContain("releases/assets/11 ");
    });
  });

  describe("an output directory that cannot be read", () => {
    it.skipIf(process.getuid?.() === 0)(
      "[RELEASE-009] pages.mjs quotes the error of an output directory it can't read",
      () => {
        const dir = tempDir("log-locked-");
        const bin = tempDir("log-bin-");
        const marker = join(dir, "gh-called");
        writeFileSync(join(bin, "gh"), `#!/bin/sh\ntouch ${JSON.stringify(marker)}\nexit 9\n`);
        chmodSync(join(bin, "gh"), 0o755);
        mkdirSync(join(dir, "locked"));
        chmodSync(join(dir, "locked"), 0o000);
        try {
          const r = runScript("pages.mjs", ["--out", "locked"], dir, {
            PATH: `${bin}${delimiter}${GIT_ENV.PATH}`,
            GH_REPO: "o/r",
            GH_TOKEN: "t",
          });
          expect(r.status, r.stderr).toBe(1);
          expect(r.stderr.trimEnd().split("\n")).toHaveLength(1);
          expect(r.stderr).toMatch(/^pages: "EACCES: permission denied, scandir '/);
          expect(existsSync(marker)).toBe(false);
        } finally {
          chmodSync(join(dir, "locked"), 0o755);
        }
      },
    );
  });
});

/** A working directory for delta.mjs: a packages/ruleset/package.json that pins the schema, as the checkout has. */
function planCwd(): string {
  const dir = tempDir("log-cwd-");
  mkdirSync(join(dir, "packages", "ruleset"), { recursive: true });
  writeFileSync(
    join(dir, "packages", "ruleset", "package.json"),
    JSON.stringify({
      dependencies: { "@goodmustache/sf2e-schema": "github:goodmustache/sf2e-schema#v0.2.0" },
    }),
  );
  return dir;
}

/** The run failed and printed `value` through escapeForLog on a single line. */
function expectQuoted(r: { status: number | null; stderr: string }, value: string): void {
  expect(r.status, r.stderr).toBe(1);
  expect(r.stderr).toContain(escapeForLog(value));
  expect(r.stderr.trimEnd().split("\n")).toHaveLength(1);
}

describe("parseOptions log escaping [RELEASE-009]", () => {
  const run = (...args: string[]) =>
    runScript("delta.mjs", ["plan", ...args], planCwd(), { PATH: GIT_ENV.PATH });

  it("[RELEASE-009] prints a rejected positional argument escaped", () => {
    expectEscaped(run("--event", "push", "--head", SHA, HOSTILE), HOSTILE);
  });

  it("[RELEASE-009] prints a rejected flag escaped", () => {
    expectEscaped(
      run("--event", "push", "--head", SHA, `--bogus${HOSTILE}`, "v"),
      `--bogus${HOSTILE}`,
    );
  });

  it("[RELEASE-009] prints a value that looks like a flag escaped", () => {
    expectEscaped(run("--event", `--${HOSTILE}`, "--head", SHA), `--${HOSTILE}`);
  });
});

describe("delta.mjs log escaping [RELEASE-009]", () => {
  const run = (...args: string[]) =>
    runScript("delta.mjs", ["plan", ...args], planCwd(), { PATH: GIT_ENV.PATH });

  it("[RELEASE-009] prints a rejected event escaped", () => {
    expectEscaped(run("--event", HOSTILE, "--head", SHA), HOSTILE);
  });

  it("[RELEASE-009] prints a rejected head escaped", () => {
    expectEscaped(run("--event", "push", "--head", HOSTILE), HOSTILE);
  });
});

describe("GH_REPO and gh failures [RELEASE-009]", () => {
  const REPO = `o/r${HOSTILE}`;
  /** A `gh` stub that fails with status 1 and writes its argv to `calls`. */
  function stubGh(stderr: string): { dir: string; calls: string } {
    const dir = tempDir("log-gh-");
    const calls = join(dir, "calls");
    const gh = join(dir, "gh");
    writeFileSync(
      gh,
      `#!${process.execPath} --no-env-file\nrequire("node:fs").appendFileSync(${JSON.stringify(calls)}, "x\\n");\nprocess.stderr.write(${JSON.stringify(stderr)});\nprocess.exit(1);\n`,
    );
    chmodSync(gh, 0o755);
    return { dir, calls };
  }

  it("[RELEASE-009] delta.mjs prints the gh path of a failed call escaped", () => {
    const { dir } = stubGh("boom");
    const url = pathToFileURL(join(scripts, "delta.mjs")).href;
    const code =
      "import(process.argv[1]).then((m) => { try { m.api([process.argv[2]], { PATH: process.env.PATH }); } catch (e) { console.error(e.message); } });";
    const r = spawnSync(
      process.execPath,
      ["--no-env-file", "-e", code, url, `repos/o/r${HOSTILE}/x`],
      {
        cwd: tempDir("log-cwd-"),
        encoding: "utf8",
        env: testEnv({ PATH: `${dir}${delimiter}${GIT_ENV.PATH}` }),
      },
    );
    expect(r.stderr).toContain(escapeForLog(`repos/o/r${HOSTILE}/x`));
    expectNoCommand(r.stderr);
  });

  it("[RELEASE-009] delta.mjs prints what a failed gh writes to stderr escaped", () => {
    const { dir } = stubGh(RELAYED);
    const r = runScript("delta.mjs", ["plan", "--event", "schedule", "--head", SHA], planCwd(), {
      PATH: `${dir}${delimiter}${GIT_ENV.PATH}`,
      GH_REPO: "o/r",
      GH_TOKEN: "t",
    });
    expectEscaped(r, RELAYED);
    expect(r.stderr).toContain(
      `delta: gh api ${escapeForLog("repos/goodmustache/sf2e-schema/git/ref/tags/delta")} failed (exit 1): `,
    );
  });

  it("[RELEASE-009] delta.mjs rejects a malformed GH_REPO before calling gh", () => {
    const { dir, calls } = stubGh("boom");
    const r = runScript("delta.mjs", ["plan", "--event", "schedule", "--head", SHA], planCwd(), {
      PATH: `${dir}${delimiter}${GIT_ENV.PATH}`,
      GH_REPO: REPO,
      GH_TOKEN: "t",
    });
    expectEscaped(r, REPO);
    expect(existsSync(calls)).toBe(false);
  });
});

describe("build-site.mjs log escaping [RELEASE-009]", () => {
  function root(): string {
    const dir = tempDir("log-site-");
    writeFileSync(join(dir, "package.json"), JSON.stringify({ name: "x", version: "1.2.3" }));
    return dir;
  }
  function upstreams(): string {
    const file = join(tempDir("log-up-"), "upstreams.json");
    writeFileSync(
      file,
      JSON.stringify({
        "sf2e-schema": { repo: "goodmustache/sf2e-schema", ref: "delta", commit: SHA },
      }),
    );
    return file;
  }
  /** `--base-path` is required, so every row passes a valid one and fails on its own value. */
  const run = (args: string[], vars: Record<string, string> = {}) =>
    runScript("build-site.mjs", [...args, "--upstreams", upstreams(), "--base-path", ""], root(), {
      PATH: GIT_ENV.PATH,
      ...vars,
    });
  const out = () => join(tempDir("log-out-"), "site");

  it("[RELEASE-009] build-site.mjs prints a rejected positional argument escaped", () => {
    expectEscaped(run(["--channel", "delta", "--commit", SHA, "--out", out(), HOSTILE]), HOSTILE);
  });

  it("[RELEASE-009] prints a rejected channel escaped", () => {
    expectEscaped(run(["--channel", HOSTILE, "--commit", SHA, "--out", out()]), HOSTILE);
  });

  it("[RELEASE-009] prints a rejected commit escaped", () => {
    expectEscaped(run(["--channel", "delta", "--commit", HOSTILE, "--out", out()]), HOSTILE);
  });

  it("[RELEASE-009] prints a rejected repository escaped", () => {
    expectEscaped(
      run(["--channel", "delta", "--commit", SHA, "--out", out()], { GITHUB_REPOSITORY: HOSTILE }),
      HOSTILE,
    );
  });
});

describe("pages.mjs GH_REPO [RELEASE-009]", () => {
  const REPO = `o/r${HOSTILE}`;

  it("[RELEASE-009] pages.mjs rejects a malformed GH_REPO before calling gh", () => {
    const dir = tempDir("log-gh-");
    const calls = join(dir, "calls");
    writeFileSync(
      join(dir, "gh"),
      `#!${process.execPath} --no-env-file\nrequire("node:fs").appendFileSync(${JSON.stringify(calls)}, "x\\n");\nprocess.stderr.write("boom");\nprocess.exit(1);\n`,
    );
    chmodSync(join(dir, "gh"), 0o755);
    const r = runScript(
      "pages.mjs",
      ["--out", join(tempDir("log-out-"), "site")],
      tempDir("log-cwd-"),
      {
        PATH: `${dir}${delimiter}${GIT_ENV.PATH}`,
        GH_REPO: REPO,
        GH_TOKEN: "t",
      },
    );
    expectEscaped(r, REPO);
    expect(readdirSync(dir)).toEqual(["gh"]);
  });
});

describe("pages.mjs log escaping [RELEASE-009]", () => {
  function run(args: string[], repo: string) {
    const stub = tempDir("log-gh-");
    const gh = join(stub, "gh");
    writeFileSync(
      gh,
      `#!${process.execPath} --no-env-file\nprocess.stderr.write("gh: Not Found (HTTP 404)\\n");\nprocess.exit(1);\n`,
    );
    chmodSync(gh, 0o755);
    return runScript("pages.mjs", args, tempDir("log-cwd-"), {
      PATH: `${stub}${delimiter}${GIT_ENV.PATH}`,
      GH_REPO: repo,
      GH_TOKEN: "t",
    });
  }

  it("[RELEASE-009] pages.mjs prints a rejected positional argument escaped", () => {
    expectEscaped(run(["--out", join(tempDir("log-out-"), "site"), HOSTILE], "o/r"), HOSTILE);
  });

  it("[RELEASE-009] prints a missing repository through escapeForLog", () => {
    const r = run(["--out", join(tempDir("log-out-"), "site")], "o/r");
    expect(r.status, r.stderr).toBe(1);
    expect(r.stderr).toBe(`pages: repository ${escapeForLog("o/r")} not found\n`);
  });

  it("[RELEASE-009] prints a rejected output directory escaped", () => {
    const busy = join(tempDir("log-out-"), `busy${HOSTILE}`);
    mkdirSync(busy);
    writeFileSync(join(busy, "f"), "x");
    expectEscaped(run(["--out", busy], "o/r"), busy);
  });
});
