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
import { root, scannedFiles } from "./helpers/repo.ts";
import { lex } from "./helpers/source.ts";
import { removeTempDirs, tempDir } from "./helpers/temp.ts";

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
  /** A program on PATH, run by the current node whatever PATH holds. */
  function stub(name: string, body: string): string {
    const dir = tempDir("log-stub-");
    writeFileSync(join(dir, name), `#!${process.execPath}\n${body}\n`);
    chmodSync(join(dir, name), 0o755);
    return dir;
  }

  /** Runs repo-guard in `cwd` with `before` ahead of the real PATH. */
  function guard(cwd: string, before?: string) {
    const path = process.env["PATH"] ?? "";
    return spawnSync(process.execPath, [join(root, "scripts", "repo-guard.mjs")], {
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
    const r = spawnSync(process.execPath, [join(root, "scripts", "repo-guard.mjs")], {
      cwd: tempDir("log-guard-"),
      env: testEnv({ PATH: tempDir("log-bin-") }),
      encoding: "utf8",
      timeout: 20000,
    });
    expect(r.status).toBe(1);
    expect(r.stdout).toBe("");
    expect(r.stderr).toBe('repo-guard: git ls-files failed: "spawnSync git ENOENT"\n');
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

describe("entry points that can't load scripts/cli.mjs [RELEASE-009] [REPO-003]", () => {
  const ENTRY_POINTS = [
    ".claude/hooks/guard-git.mjs",
    ".claude/hooks/stop-spec-check.mjs",
    "scripts/repo-guard.mjs",
    "scripts/spec-check.mjs",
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
    if (cli === "broken") writeFileSync(join(dir, "scripts", "cli.mjs"), BROKEN);
    return dir;
  }

  /** The message of the error importing `file` throws. */
  function importError(file: string): string {
    const r = spawnSync(
      process.execPath,
      [
        "--input-type=module",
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
    return spawnSync(process.execPath, [join(dir, f)], {
      cwd: dir,
      env: testEnv({ CLAUDE_PROJECT_DIR: dir }),
      input,
      encoding: "utf8",
      timeout: 20000,
    });
  }

  const GIT = JSON.stringify({ tool_input: { command: "git commit -n -m x" } });

  describe.each(["missing", "broken"] as const)("with scripts/cli.mjs %s", (cli) => {
    it.each([
      [
        ".claude/hooks/guard-git.mjs",
        GIT,
        2,
        "Blocked by .claude/hooks/guard-git.mjs: guard-git failed, so this git command is blocked: ",
      ],
      [".claude/hooks/stop-spec-check.mjs", "{}", 1, "stop-spec-check: "],
      ["scripts/repo-guard.mjs", "", 1, "repo-guard: "],
      ["scripts/spec-check.mjs", "", 1, "spec-check: "],
    ])(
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
        if (cli === "missing") expect(message).toContain(join(NAME, "scripts", "cli.mjs"));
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
    return spawnSync(process.execPath, [join(root, ".claude", "hooks", "guard-git.mjs")], {
      cwd: root,
      env: testEnv(project === undefined ? {} : { CLAUDE_PROJECT_DIR: project }),
      input: JSON.stringify({ tool_input: { command } }),
      encoding: "utf8",
      timeout: 20000,
    });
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
    expect(r.stderr).toBe(
      `${BLOCKED}could not read core.hooksPath ("spawnSync git ENOENT"), so the git hooks in .githooks/ that refuse PDFs and raw/ output would not run. Run scripts/setup-claude.sh first.\n`,
    );
  });
});
