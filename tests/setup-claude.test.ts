// SPDX-License-Identifier: Apache-2.0
// scripts/setup-claude.sh: core.hooksPath, the TypeScript language server on Bun and the Claude Code plugins (REPO-003).
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { inspectPreload, PLANTED_OPTIONS, plantBunConfig, TSCONFIGS } from "./helpers/bun-stub.ts";
import { testEnv } from "./helpers/env.ts";
import { root as REPO } from "./helpers/repo.ts";
import { removeTempDirs, tempDir } from "./helpers/temp.ts";

afterAll(removeTempDirs);

/**
 * A stub `claude` that prints `list.json` for `plugin list --json` and exits with `list-rc`,
 * and logs each `plugin install` and exits with `install-rc`.
 */
const CLAUDE_STUB = `#!/usr/bin/env bash
d=$(dirname "$0")
if [ "$1 $2 $3" = "plugin list --json" ]; then cat "$d/list.json"; exit "$(cat "$d/list-rc")"; fi
if [ "$1 $2" = "plugin install" ]; then shift 2; echo "$*" >> "$d/installs.log"; exit "$(cat "$d/install-rc")"; fi
exit 2
`;

/** The `git` and `bash` that `which` finds, linked into `bin` so that `PATH` needs no directory that also holds a real `node` or `typescript-language-server`. */
function linkTool(bin: string, name: string) {
  const found = execFileSync("which", [name], { encoding: "utf8", env: testEnv() }).trim();
  symlinkSync(found, join(bin, name));
}

/** `s` as one literal POSIX shell word. */
function sq(s: string) {
  return `'${s.replaceAll("'", `'\\''`)}'`;
}

/** A stub `bun` that logs `add -g` and `pm bin -g`, and hands everything else to the real Bun. */
function bunStub(bin: string, globalDir: string, globalBin: string | undefined) {
  const stub = `#!/bin/sh
if [ "$1 $2" = "add -g" ]; then
  echo "$*" >> ${sq(bin + "/bun.log")}
  mkdir -p ${sq(globalDir + "/node_modules/typescript-language-server/lib")}
  printf 'stub cli\n' > ${sq(globalDir + "/node_modules/typescript-language-server/lib/cli.mjs")}
  ${globalBin === undefined ? `ln -sf ${sq(globalDir + "/node_modules/typescript-language-server/lib/cli.mjs")} ${sq(bin + "/typescript-language-server")}` : ":"}
  exit 0
fi
if [ "$1 $2 $3" = "pm bin -g" ]; then echo ${sq(globalBin ?? bin)}; exit 0; fi
exec ${sq(process.execPath)} --no-env-file "$@"
`;
  writeFileSync(join(bin, "bun"), stub);
  chmodSync(join(bin, "bun"), 0o755);
}

/** Runs a copy of setup-claude.sh in a new git repository; `installed` is what `claude plugin list --json` prints (a string as is). */
function setup(installed: unknown, installRc = 0, listRc = 0, withServer = true, globalBin?: string, globalName = "setup-claude-global-", shell = "bash") {
  const repo = tempDir("setup-claude-");
  mkdirSync(join(repo, "scripts"));
  copyFileSync(join(REPO, "scripts/setup-claude.sh"), join(repo, "scripts/setup-claude.sh"));
  execFileSync("git", ["init", "-q"], { cwd: repo, env: testEnv() });
  const bin = tempDir("setup-claude-bin-");
  writeFileSync(join(bin, "claude"), CLAUDE_STUB);
  chmodSync(join(bin, "claude"), 0o755);
  if (withServer) {
    writeFileSync(join(bin, "typescript-language-server"), "#!/bin/sh\n");
    chmodSync(join(bin, "typescript-language-server"), 0o755);
  }
  const globalDir = tempDir(globalName);
  linkTool(bin, "git");
  linkTool(bin, "bash");
  bunStub(bin, globalDir, globalBin);
  writeFileSync(join(bin, "node"), "#!/bin/sh\necho node must not run >&2\nexit 97\n");
  chmodSync(join(bin, "node"), 0o755);
  writeFileSync(join(bin, "list.json"), typeof installed === "string" ? installed : JSON.stringify(installed));
  writeFileSync(join(bin, "list-rc"), String(listRc));
  writeFileSync(join(bin, "install-rc"), String(installRc));
  writeFileSync(join(bin, "installs.log"), "");
  const res = spawnSync(shell, [join(repo, "scripts/setup-claude.sh")], {
    cwd: repo,
    encoding: "utf8",
    env: testEnv({ PATH: `${bin}:/usr/bin:/bin` }),
  });
  const installs = readFileSync(join(bin, "installs.log"), "utf8").split("\n").filter(Boolean);
  const hooksPath = spawnSync("git", ["config", "--get", "core.hooksPath"], { cwd: repo, encoding: "utf8", env: testEnv() }).stdout;
  return { res, installs, hooksPath, bin, globalDir };
}

describe("setup-claude.sh", () => {
  it("[REPO-003] leaves an existing wrapper alone when Bun's global bin is not on PATH", () => {
    const globalBin = tempDir("setup-claude-globalbin-");
    const wrapper = join(globalBin, "typescript-language-server");
    const text = `#!/bin/sh\nexec bun "/somewhere/cli.mjs" "$@"\n`;
    writeFileSync(wrapper, text);
    chmodSync(wrapper, 0o755);
    const { res } = setup([], 0, 0, false, globalBin);
    expect(res.status, res.stderr).toBe(0);
    expect(readFileSync(wrapper, "utf8")).toBe(text);
  });

  it("[REPO-003] installs typescript-language-server with Bun and runs it on Bun", () => {
    const { res, bin, globalDir } = setup([], 0, 0, false);
    expect(res.status, res.stderr).toBe(0);
    expect(readFileSync(join(bin, "bun.log"), "utf8")).toBe("add -g typescript-language-server typescript@6\n");
    const cli = join(globalDir, "node_modules/typescript-language-server/lib/cli.mjs");
    expect(readFileSync(cli, "utf8")).toBe("stub cli\n");
    const wrapper = join(bin, "typescript-language-server");
    const stat = lstatSync(wrapper);
    expect(stat.isSymbolicLink()).toBe(false);
    expect(stat.isFile()).toBe(true);
    expect(stat.mode & 0o777).toBe(0o755);
    expect(readFileSync(wrapper, "utf8")).toBe(
      `#!/bin/sh\nexec env -u BUN_OPTIONS -u BUN_INSPECT -u BUN_INSPECT_PRELOAD -u BUN_INSPECT_CONNECT_TO bun --no-env-file --config=/dev/null --tsconfig-override=/dev/null ${sq(realpathSync(cli))} "$@"\n`,
    );
  });

  it("[REPO-003] the wrapper writes the entry as one single-quoted word, with each ' as '\\''", () => {
    const { res, bin, globalDir } = setup([], 0, 0, false, undefined, "setup-claude-it's-");
    expect(res.status, res.stderr).toBe(0);
    const entry = realpathSync(join(globalDir, "node_modules/typescript-language-server/lib/cli.mjs"));
    expect(entry).toContain("'");
    const text = readFileSync(join(bin, "typescript-language-server"), "utf8");
    expect(text).toContain(` '${entry.replaceAll("'", "'\\''")}' "$@"\n`);
  });

  it.each(["bash", "/bin/bash"])("[REPO-003] refuses an entry path with a newline under %s, exits non-zero, prints it with each non-printable byte as ? and leaves the link", (shell) => {
    const { res, bin, globalDir } = setup([], 0, 0, false, undefined, "setup-claude-a\nb\tc-", shell);
    const entry = realpathSync(join(globalDir, "node_modules/typescript-language-server/lib/cli.mjs"));
    expect(entry).toContain("\n");
    expect(res.status).not.toBe(0);
    expect(res.stderr).toBe(`Refusing to wrap an entry path that contains a newline: ${entry.replace(/[^\x20-\x7e]/g, "?")}\n`);
    expect(lstatSync(join(bin, "typescript-language-server")).isSymbolicLink()).toBe(true);
  });

  it("[REPO-003] the wrapper runs when the entry path has a space, a $, a backtick, a \" and a '", () => {
    runWrapper(() => {}, () => ({}), "setup-claude-a b$HOME`x\"y'z-");
  });

  it("[REPO-003] under /bin/bash, the wrapper runs when the entry path has a space, a $, a backtick, a \" and a '", () => {
    runWrapper(() => {}, () => ({}), "setup-claude-a b$HOME`x\"y'z-", "/bin/bash");
  });

  it("[REPO-003] the wrapper strips BUN_OPTIONS, BUN_INSPECT, BUN_INSPECT_PRELOAD and BUN_INSPECT_CONNECT_TO before it runs bun", () => {
    const { res, bin } = setup([], 0, 0, false);
    expect(res.status, res.stderr).toBe(0);
    const recorder = tempDir("setup-claude-recorder-");
    const log = join(recorder, "log");
    writeFileSync(join(recorder, "bun"), `#!/bin/sh\n{ echo "argv:$*"; env; } > ${sq(log)}\n`);
    chmodSync(join(recorder, "bun"), 0o755);
    const run = spawnSync(join(bin, "typescript-language-server"), ["--stdio"], {
      encoding: "utf8",
      env: testEnv({
        PATH: `${recorder}:/usr/bin:/bin`,
        BUN_OPTIONS: "--x",
        BUN_INSPECT: "ws://x",
        BUN_INSPECT_PRELOAD: "/x",
        BUN_INSPECT_CONNECT_TO: "ws://y",
        BUN_KEEP: "kept",
      }),
    });
    expect(run.status, run.stderr).toBe(0);
    const lines = readFileSync(log, "utf8").split("\n");
    expect(lines[0]).toMatch(/^argv:--no-env-file --config=\/dev\/null --tsconfig-override=\/dev\/null .*cli\.mjs --stdio$/);
    const names = lines.slice(1).map((l) => l.split("=")[0]);
    for (const v of ["BUN_OPTIONS", "BUN_INSPECT", "BUN_INSPECT_PRELOAD", "BUN_INSPECT_CONNECT_TO"]) expect(names).not.toContain(v);
    expect(names).toContain("BUN_KEEP");
  });

  /** Installs with the stub Bun, then runs the wrapper in a project with `plant`ed config, a cli.mjs that reports what reached it, and `vars` set. */
  function runWrapper(plant: (project: string) => void, vars: (inspect: ReturnType<typeof inspectPreload>) => Record<string, string>, globalName?: string, shell?: string) {
    const { res, bin, globalDir } = setup([], 0, 0, false, undefined, globalName, shell);
    expect(res.status, res.stderr).toBe(0);
    writeFileSync(join(globalDir, "node_modules/typescript-language-server/lib/cli.mjs"), 'console.log(`server ${process.env.PLANTED ?? "-"}`);\n');
    const project = tempDir("setup-claude-project-");
    plant(project);
    const bunBin = tempDir("setup-claude-realbun-");
    symlinkSync(process.execPath, join(bunBin, "bun"));
    const inspect = inspectPreload(tempDir("setup-claude-inspect-"));
    const run = spawnSync(join(bin, "typescript-language-server"), ["--stdio"], {
      cwd: project,
      encoding: "utf8",
      env: testEnv({ PATH: `${bunBin}:/usr/bin:/bin`, ...vars(inspect) }),
    });
    expect(run.status, run.stderr).toBe(0);
    expect(run.stdout).toBe("server -\n");
    expect(existsSync(join(project, "planted"))).toBe(false);
    expect(inspect.ran()).toEqual([]);
  }

  it.each(TSCONFIGS)("[REPO-003] the typescript-language-server wrapper ignores a bunfig.toml, a .env and a %s in the project it runs in", (tsconfig) => {
    runWrapper((project) => plantBunConfig(project, tsconfig), () => ({}));
  });

  it("[REPO-003] the typescript-language-server wrapper ignores BUN_OPTIONS in the environment", () => {
    runWrapper((project) => plantBunConfig(project, "tsconfig.json"), () => ({ BUN_OPTIONS: PLANTED_OPTIONS }));
  });

  it("[REPO-003] the typescript-language-server wrapper ignores BUN_INSPECT_PRELOAD in the environment", () => {
    runWrapper(() => {}, (inspect) => inspect.env);
  });

  it("[REPO-003] warns, naming the directory, when Bun's global bin is not on PATH, and still succeeds", () => {
    const globalBin = tempDir("setup-claude-globalbin-");
    const { res } = setup([], 0, 0, false, globalBin);
    expect(res.status, res.stderr).toBe(0);
    expect(res.stderr).toContain(`Warning: ${globalBin} is not on your PATH`);
    expect(res.stderr).toContain("Add it to PATH");
  });

  it("[REPO-003] does not warn when Bun's global bin is on PATH", () => {
    const { res } = setup([], 0, 0, false);
    expect(res.status, res.stderr).toBe(0);
    expect(res.stderr).not.toContain("Warning");
  });

  it("[REPO-003] skips a plugin installed for the user from another marketplace and installs the rest", () => {
    const { res, installs, hooksPath } = setup([{ id: "superpowers@anthropic-plugin-directory", scope: "user" }]);
    expect(res.status, res.stderr).toBe(0);
    expect(res.stdout).toContain("superpowers is already installed for your user (superpowers@anthropic-plugin-directory); skipping.");
    expect(installs).toEqual(["typescript-lsp@claude-plugins-official --scope project"]);
    expect(hooksPath).toBe("guard-git/githooks\n");
  });

  it("[REPO-003] installs both plugins when neither is installed for the user", () => {
    const { res, installs, hooksPath } = setup([
      { id: "superpowers@claude-plugins-official", scope: "project" },
      { id: "superpowers-extra@claude-plugins-official", scope: "user" },
    ]);
    expect(res.status, res.stderr).toBe(0);
    expect(installs).toEqual([
      "superpowers@claude-plugins-official --scope project",
      "typescript-lsp@claude-plugins-official --scope project",
    ]);
    expect(hooksPath).toBe("guard-git/githooks\n");
  });

  it.each([
    ["fails", "", 1],
    ["prints text that isn't JSON", "Installed plugins:", 0],
    ["prints JSON that isn't a list", "{}", 0],
  ])("[REPO-003] installs both plugins when the plugin list %s", (_case, output, listRc) => {
    const { res, installs } = setup(output, 0, listRc);
    expect(res.status, res.stderr).toBe(0);
    expect(installs).toEqual([
      "superpowers@claude-plugins-official --scope project",
      "typescript-lsp@claude-plugins-official --scope project",
    ]);
  });

  it("[REPO-003] stops when an install fails, after setting core.hooksPath", () => {
    const { res, installs, hooksPath } = setup([], 1);
    expect(res.status).not.toBe(0);
    expect(installs).toEqual(["superpowers@claude-plugins-official --scope project"]);
    expect(hooksPath).toBe("guard-git/githooks\n");
  });
});
