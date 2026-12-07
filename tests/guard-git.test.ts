// SPDX-License-Identifier: Apache-2.0
// The git hooks and the Claude Code hook that keep source PDFs and raw/ output out of commits (REPO-003).
import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, existsSync, mkdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { delimiter, dirname, join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { escapeForLog } from "../scripts/cli.mjs";
import { testEnv } from "./helpers/env.ts";
import { inspectPreload, PLANTED_OPTIONS, plantBunConfig, TSCONFIGS } from "./helpers/bun-stub.ts";
import { root } from "./helpers/repo.ts";
import { removeTempDirs, tempDir } from "./helpers/temp.ts";

const hook = join(root, ".claude", "hooks", "guard-git.mjs");
const GIT_HOOKS = ["pre-commit", "reference-transaction"];

interface HookModule {
  check: (command: string, projectDir: string) => string | undefined;
  verdict: (command: string, checker: (command: string) => string | undefined) => string | undefined;
  decide: (input: string, checker?: (command: string) => string | undefined) => string | undefined;
}
const load = async () => (await import(hook)) as HookModule;

/** Runs the Claude hook on `command` in `cwd`, with `CLAUDE_PROJECT_DIR` set to `project` when given. */
function spawnHook(command: string, { cwd = import.meta.dirname, project }: { cwd?: string; project?: string | undefined } = {}) {
  return spawnInput(JSON.stringify({ tool_input: { command } }), { cwd, project });
}

/** Runs the Claude hook (at `script`) with `input` on stdin. */
function spawnInput(input: string, { cwd = import.meta.dirname, project, script = hook }: { cwd?: string; project?: string | undefined; script?: string } = {}) {
  return spawnSync(process.execPath, ["--no-env-file", script], {
    cwd,
    env: testEnv(project === undefined ? {} : { CLAUDE_PROJECT_DIR: project }),
    input,
    encoding: "utf8",
  });
}

/** The CPU time `run` takes on this thread, in ms: unlike wall time, other processes and test files don't add to it. */
function cpuTime(run: () => void) {
  const before = process.threadCpuUsage();
  run();
  const { user, system } = process.threadCpuUsage(before);
  return (user + system) / 1000;
}

/** What the hook prints for input that isn't JSON with a string command: the parse error quoted, or the plain error. */
function reported(input: string): string {
  try {
    JSON.parse(input);
  } catch (e) {
    return escapeForLog((e as Error).message);
  }
  return "tool_input.command is not a string";
}

const blocked = (message: string) => ({ status: 2, stdout: "", stderr: `Blocked by .claude/hooks/guard-git.mjs: ${message}\n` });
const allowed = { status: 0, stdout: "", stderr: "" };
const FORCE = "`git add --force` is not allowed (it bypasses the PDF/raw ignore rules).";
const paths = (...bad: string[]) => `source PDFs / raw extraction output must never be committed: ${bad.map((p) => escapeForLog(p)).join(", ")}`;
const SKIPS = "the pre-commit hook that refuses PDFs and raw/ output";
const NO_VERIFY = `\`git commit --no-verify\` and \`-n\` are not allowed: they skip ${SKIPS}.`;
const COMMIT_TREE = `\`git commit-tree\` is not allowed: it skips ${SKIPS}.`;
const HOOKS = "the git hooks in .githooks/ that refuse PDFs and raw/ output";
const HOOKS_PATH = `a command that mentions core.hooksPath is not allowed: ${HOOKS} depend on it.`;
const SETUP = `so ${HOOKS} would not run. Run scripts/setup-claude.sh first.`;
const CONFIG = `\`git -c\` and \`--config-env\` are not allowed on a git command that makes commits or moves a branch: they can turn off ${HOOKS}.`;
const KEEPS =
  "GIT_AUTHOR_NAME, GIT_AUTHOR_EMAIL, GIT_AUTHOR_DATE, GIT_COMMITTER_NAME, GIT_COMMITTER_EMAIL, GIT_COMMITTER_DATE, GIT_EDITOR, GIT_SEQUENCE_EDITOR, EDITOR, VISUAL, LANG, LC_* and TZ";
const ENVIRONMENT = `setting, unsetting or clearing a variable other than ${KEEPS} is not allowed on a git command that makes commits or moves a branch: git and the hooks' sh and bun read others that can turn off ${HOOKS}.`;
const GUARDED = ".githooks, scripts/repo-guard.mjs, scripts/cli.mjs";
const DIFFER = `${GUARDED} differ from HEAD, so ${HOOKS} may not run as committed. Ask the user to run this command.`;
const UNSET = `core.hooksPath is not set, ${SETUP}`;
const UNPARSABLE =
  "this command has a quote or a substitution that is not closed, or a form the hook can't read (`$'…'`, `$\"…\"`, a brace expansion, a glob in an option or a command name, a zsh `=`, `~` or `$=` expansion, or a wrapper option it doesn't know), so a command that contains git is blocked.";
const READS_PATHS = "`git add --pathspec-from-file`, `git update-index --index-info` and `git update-index --add --stdin` are not allowed: the hook can't check the paths they read.";
const HASH_OBJECT = `\`git hash-object -t\` with a type other than blob or tree is not allowed: it can make a commit that skips ${SKIPS}.`;
const GIT_WRITE = `a redirection into .git/ is not allowed: it can move a branch without ${HOOKS}.`;
const SAME_INPUT = `a git command that makes commits or moves a branch is not allowed after a command in the same input that writes git config, sets or unsets a variable other than ${KEEPS}, or names .git, .githooks, a git config file or a script the hooks run: ${HOOKS} are checked before the input runs. Run that command on its own first.`;
const FLAGGED = `${GUARDED} include a file that git is told not to check for changes (assume-unchanged or skip-worktree), so ${HOOKS} may not run as committed. Ask the user to run this command.`;

/** Every spelling of `--force` that `git add` accepts: git takes any unambiguous prefix of a long option. */
const FORCE_SPELLINGS = ["--f", "--fo", "--for", "--forc", "--force"];

function git(cwd: string, ...args: string[]): void {
  const result = spawnSync("git", args, { cwd, env: testEnv(), encoding: "utf8" });
  if (result.status !== 0) throw new Error(`git ${args.join(" ")}: ${result.stderr}`);
}

/** A new repository, with core.hooksPath set to `hooksPath` when given. */
function repo(hooksPath?: string): string {
  const dir = tempDir("guard-git-");
  git(dir, "init", "-q");
  if (hooksPath !== undefined) git(dir, "config", "core.hooksPath", hooksPath);
  return dir;
}

const IDENTITY = ["-c", "user.name=t", "-c", "user.email=t@example.com"];

/** Each hook in .githooks/, as a stub. */
const HOOK_STUBS = Object.fromEntries(GIT_HOOKS.map((h) => [`.githooks/${h}`, "#!/bin/sh\n"]));

/** A repository with core.hooksPath set to .githooks and one commit holding executable hook stubs and `files` (the hooks don't run). */
function hooked(files: Record<string, string> = {}): string {
  const dir = repo(".githooks");
  for (const [f, text] of Object.entries({ ...HOOK_STUBS, ...files })) {
    mkdirSync(join(dir, dirname(f)), { recursive: true });
    writeFileSync(join(dir, f), text);
  }
  for (const h of GIT_HOOKS) chmodSync(join(dir, ".githooks", h), 0o755);
  git(dir, "add", "-A");
  git(dir, ...IDENTITY, "-c", "core.hooksPath=/dev/null", "commit", "-q", "--allow-empty", "-m", "x");
  return dir;
}

afterAll(removeTempDirs);

describe("[REPO-003] guard-git hook: git add", () => {
  it.each([
    "git add a.pdf",
    "git add raw/x.json",
    "git -C x add a.pdf",
    "git -C 'a dir' add a.pdf",
    "git -c a=b add a.pdf",
    "git --git-dir=.git add a.pdf",
    "git --git-dir .git --work-tree . add a.pdf",
    "git --no-pager add a.pdf",
    "\\git add a.pdf",
    '"git" add a.pdf',
    "'git' add a.pdf",
    'git "add" a.pdf',
    "cd x && git -C y add a.pdf",
    "git add --force notes.txt",
    "git -C x add -f notes.txt",
    "git --git-dir=.git add --force notes.txt",
  ])("blocks %s", (command) => {
    expect(spawnHook(command).status).toBe(2);
  });

  it.each([
    "git add notes.txt",
    "git -C x add notes.txt",
    "git -c a=b status",
    "git log -- a.pdf",
    "git -C x diff a.pdf",
    "echo git add",
    "gitk add a.pdf",
    "git add notes.txt && ls -f",
  ])("allows %s", (command) => {
    expect(spawnHook(command)).toMatchObject(allowed);
  });

  it.each<[string, string]>([
    // Each row kills a tokenizer or option-walk mutant named beside it.
    ["git add notes.txt -f", FORCE], // only the first word after `add` is checked for force
    ["git add -Af notes.txt", FORCE], // only `-f` alone as a word counts as force
    ["git add -fA .", FORCE], // only a cluster ending in f counts
    ["git stage -f notes.txt", FORCE], // only `add` is checked, not its synonym `stage`
    ["git stage a.pdf", paths("a.pdf")], // the same, for a path
    ["/usr/bin/git add -f notes.txt", FORCE], // only a bare `git` is git
    ["./git add a.pdf", paths("a.pdf")], // the same, for a relative path
    ['git add "-f" notes.txt', FORCE], // words aren't unquoted before the force check
    ["git add '--force' notes.txt", FORCE], // the same, single-quoted
    ["git add --\\force notes.txt", FORCE], // backslash escapes aren't removed
    ['git add "a dir/x.pdf"', paths("a dir/x.pdf")], // a quoted word is split at its space
    ['git add "a\nb.pdf"', paths("a\nb.pdf")],
    ["git add x.pdf;true", paths("x.pdf")], // `;` isn't a word boundary
    ["true;git add x.pdf", paths("x.pdf")], // `;` doesn't start a command
    ["true&&git add -f x", FORCE], // `&&` doesn't start a command
    ["true||git add -f x", FORCE], // `||` doesn't start a command
    ["true|git add -f x", FORCE], // `|` doesn't start a command
    ["sleep 1&git add -f x", FORCE], // `&` doesn't start a command
    ["true\ngit add -f x", FORCE], // a newline doesn't start a command
    ["echo $(git add -f x)", FORCE], // `$(` doesn't start a command
    ["echo `git add -f x`", FORCE], // a backtick doesn't start a command
    ['echo "$(git add -f x)"', FORCE], // `$(` inside double quotes doesn't start a command
    ['echo "a\\"b"; git add -f x', FORCE], // a backslash escape inside double quotes isn't read
    ['echo "`git add -f x`"', FORCE], // a backtick inside double quotes doesn't start a command
    ['echo "a $(cd repo) b" && git add -f x', FORCE], // the closing `)` doesn't return to the double quotes
    ["(git add -f x)", FORCE], // `(` doesn't start a command
    ["g\\it add -f x", FORCE], // a prefilter on the raw text for `git`
    ["git --namespace n add -f x", FORCE], // --namespace's value is read as the subcommand
    ["git --work-tree=. -C x -c a=b --bare add -f x", FORCE], // the option walk stops early
    ["git add raw/x.json notes.txt b.PDF", paths("raw/x.json", "b.PDF")], // only the first forbidden path is reported
    ['git add "$(pwd)/books/x.pdf"', paths("/books/x.pdf")], // the words after a substitution start a new command
    ["git add `pwd`/x.pdf", paths("/x.pdf")], // the same, for backticks
    ['git add "$(echo "$(pwd)")/x.pdf"', paths("/x.pdf")], // the same, after a nested substitution
    ["git add 2>&1 -f .", FORCE], // `>&` ends the command
    ["git add &>/dev/null -f .", FORCE], // `&>` ends the command
    ["git add >&2 -f .", FORCE], // the same, with an attached target
    ["git add >|out -f .", FORCE], // `>|` ends the command
    ["git add <&0 -f .", FORCE], // `<&` ends the command
    ["diff <(true) >(git add -f x)", FORCE], // a redirection's skipped word isn't the first word of a substitution
    ["diff >(git add -f x)", FORCE], // the same, right after the operator
    ["git --attr-source HEAD add -f x", FORCE], // --attr-source's value is read as the subcommand
    ["env -u FOO git add -f x", FORCE], // env's -u value ends the wrapper walk
    ["env -C x git add -f x", FORCE], // the same for -C
    ["env -S x git add -f x", UNPARSABLE], // -S splits its value into words the hook doesn't read
    ["env -i git add -f x", FORCE], // a flag without a value is only skipped
  ])("blocks %j", (command, message) => {
    expect(spawnHook(command)).toMatchObject(blocked(message));
  });

  it.each(FORCE_SPELLINGS)("git add accepts %s as --force", (spelling) => {
    // Pins FORCE_SPELLINGS to real git: each one stages an ignored file.
    const dir = repo();
    writeFileSync(join(dir, ".gitignore"), "*.pdf\n");
    writeFileSync(join(dir, "a.pdf"), "");
    git(dir, "add", spelling, "a.pdf");
    expect(spawnSync("git", ["diff", "--cached", "--name-only"], { cwd: dir, env: testEnv(), encoding: "utf8" }).stdout).toBe("a.pdf\n");
  });

  it.each(FORCE_SPELLINGS)("blocks git add %s, which git reads as --force", (spelling) => {
    // Kills matching only `--force` exactly.
    expect(spawnHook(`git add ${spelling} notes.txt`)).toMatchObject(blocked(FORCE));
  });

  it.each([
    "git add -- -f", // a file named -f
    "git add notes.txt > out.pdf", // a redirection's target isn't an argument
    "echo ok # a; git add -f x", // a comment ends the command, and its `;` starts none
    "git add -n notes.txt",
    "git add --no-force notes.txt",
    "git add --dry-run notes.txt",
    'echo "git add a.pdf"', // a quoted word is an argument, not a command
    "echo git add -f x",
    "mygit add -f x",
    "git -c a=b log -- a.pdf",
    "git -C x show -- a.pdf",
  ])("allows %j", (command) => {
    // Kills treating a word inside quotes or after `--` as an option, or any word ending in git as git.
    expect(spawnHook(command)).toMatchObject(allowed);
  });
});

describe("[REPO-003] guard-git hook: git commit", () => {
  it.each<[string, string]>([
    // Each row kills the mutant named beside it.
    ["git commit --no-verify -m x", NO_VERIFY], // --no-verify not checked
    ["git -c a=b commit -m x --no-verify", NO_VERIFY], // only the word after `commit` checked
    ["git commit --no-verif -m x", NO_VERIFY], // --no-verify matched exactly instead of by prefix
    ["git commit --no-v -m x", NO_VERIFY], // the shortest prefix not counted
    ["git commit -n -m x", NO_VERIFY], // -n not checked
    ["git commit -anm x", NO_VERIFY], // -n only counted alone as a word
    ["git commit -am x -n", NO_VERIFY], // the same, after an option's value
    ["git commit-tree HEAD^{tree} -m x", COMMIT_TREE], // commit-tree not checked
    ["git -C x commit-tree HEAD^{tree}", COMMIT_TREE], // the same, after a global option
    ['git commit -m "$(cat msg)" --no-verify', NO_VERIFY], // the words after a substitution start a new command
    ["git commit -m \"$(cat <<'EOF'\nmsg\nEOF\n)\" --no-verify", NO_VERIFY], // the same, after a heredoc
    ["git commit -m `echo x` --no-verify", NO_VERIFY], // the same, for backticks
    ['git commit -m "`echo x`" -n', NO_VERIFY], // the same, for backticks inside double quotes
    ['git commit -m "$(echo "$(echo x)")" --no-verify', NO_VERIFY], // the same, after a nested substitution
    ["git commit -m x 2>&1 --no-verify", NO_VERIFY], // `2>&1` ends the command
    ["git commit -m x &>/dev/null --no-verify", NO_VERIFY], // `&>` ends the command
    ["git commit -m 'x --no-verify", UNPARSABLE], // an unterminated quote
    ['git commit -m "$(echo x', UNPARSABLE], // an unterminated substitution
    ['git commit -m "x', UNPARSABLE], // an unterminated double quote
    ["git commit -m `echo \\`echo x\\``", UNPARSABLE], // nested backticks
    ["g\\it commit -m 'x", UNPARSABLE], // a git that is spelled with an escape
    ["git --attr-source HEAD commit --no-verify", NO_VERIFY], // --attr-source's value is read as the subcommand
    ["env -u FOO git commit --no-verify", NO_VERIFY], // env's -u value ends the wrapper walk
  ])("blocks %j", (command, message) => {
    expect(spawnHook(command, { project: hooked() })).toMatchObject(blocked(message));
  });

  it.each([
    "git commit -m x",
    "git commit --amend --no-edit",
    "git commit -mnope", // n inside -m's attached value
    "git commit -Fnotes.txt", // the same, for each short option that takes a value
    "git commit -cnext",
    "git commit -Cnext",
    "git commit -tnotes.txt -m x",
    "git commit -Snkey -m x",
    "git commit -uno -m x",
    "git commit -m x -- -n", // a path named -n
    "git commit --no-status -m x", // not a prefix of --no-verify
    "git commit -m \"$(cat <<'EOF'\nfix: don't skip it (--no-verify) \"quoted\" `x` $(y\n\nBody.\nEOF\n)\"", // the standard multi-line form
    "git commit -m \"$(cat <<-'EOF'\n\tdon't\n\tEOF\n)\"", // a heredoc whose delimiter is indented with tabs
    "git commit -m x 2>&1",
    "git commit -m x &>/dev/null",
    'git commit -m "a $(echo b) c"',
    "echo 'unterminated", // no git
    'echo "$(echo x',
  ])("allows %j with core.hooksPath set to .githooks", (command) => {
    expect(spawnHook(command, { project: hooked() })).toMatchObject(allowed);
  });

  it.each([
    "git -c core.hooksPath=/dev/null commit -m x",
    "git config core.hooksPath ''",
    "git config --unset CORE.HOOKSPATH",
    "git config core.hooks''Path x",
    "git config core.hooks\\Path x",
    'git config core.hoo"ksP"ath x',
    "GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=core.hooksPath GIT_CONFIG_VALUE_0=x git commit -m x",
    "printf '[core]\\nhookspath = x\\n' >> .git/config",
    "git status; echo hooksPath",
    "git status # core.hooksPath",
  ])("blocks %j, which mentions core.hooksPath", (command) => {
    // Kills matching case-sensitively, matching only the raw text, or matching only the unquoted words (a comment).
    expect(spawnHook(command, { project: hooked() })).toMatchObject(blocked(HOOKS_PATH));
  });

  it("blocks a commit while core.hooksPath is unset, and allows other git commands", () => {
    // Kills dropping the core.hooksPath check, or applying it to every git command.
    const project = repo();
    expect(spawnHook("git commit -m x", { project })).toMatchObject(blocked(UNSET));
    expect(spawnHook("git status && git commit -m x", { project })).toMatchObject(blocked(UNSET));
    expect(spawnHook("git add notes.txt && git status", { project })).toMatchObject(allowed);
  });

  it("blocks a commit while core.hooksPath is something other than .githooks", () => {
    // Kills accepting any value.
    expect(spawnHook("git commit -m x", { project: repo(".git/hooks") })).toMatchObject(
      blocked(`core.hooksPath is ".git/hooks", not ".githooks", ${SETUP}`),
    );
  });

  it("blocks a commit when git can't read core.hooksPath", () => {
    // Kills allowing a commit when git config fails (on a bad config file it exits 128, not 1).
    const broken = repo(".githooks");
    writeFileSync(join(broken, ".git", "config"), "[core\n");
    const result = spawnHook("git commit -m x", { project: broken });
    expect(result.status).toBe(2);
    expect(result.stdout).toBe("");
    const gitErr = spawnSync("git", ["config", "--get", "core.hooksPath"], { cwd: broken, env: testEnv(), encoding: "utf8" }).stderr.trim();
    expect(result.stderr).toBe(`Blocked by .claude/hooks/guard-git.mjs: could not read core.hooksPath (git exited 128: ${escapeForLog(gitErr)}), ${SETUP}\n`);
    const missing = spawnHook("git commit -m x", { project: join(tempDir("guard-git-"), "missing") });
    expect(missing.status).toBe(2);
    expect(missing.stderr).toMatch(
      /^Blocked by \.claude\/hooks\/guard-git\.mjs: could not read core\.hooksPath \(".*ENOENT.*"\), so the git hooks in \.githooks\//,
    );
  });

  it("reads core.hooksPath in CLAUDE_PROJECT_DIR, or else the current directory", () => {
    // Kills reading it in the current directory when CLAUDE_PROJECT_DIR is set, or ignoring the current directory.
    const set = hooked();
    const unhooked = repo();
    expect(spawnHook("git commit -m x", { cwd: unhooked, project: set })).toMatchObject(allowed);
    expect(spawnHook("git commit -m x", { cwd: set, project: unhooked })).toMatchObject(blocked(UNSET));
    expect(spawnHook("git commit -m x", { cwd: set })).toMatchObject(allowed);
    expect(spawnHook("git commit -m x", { cwd: unhooked })).toMatchObject(blocked(UNSET));
  });

  it("fails closed: an error inside the hook blocks a command that contains git", async () => {
    // Kills a hook whose error exits 1, which Claude Code doesn't treat as a block.
    const { verdict } = await load();
    const thrower = () => {
      throw new Error("boom");
    };
    expect(verdict("git status", thrower)).toBe("guard-git failed, so this git command is blocked: boom");
    const system = () => {
      throw Object.assign(new Error("a\nb"), { code: "X" });
    };
    expect(verdict("git status", system)).toBe('guard-git failed, so this git command is blocked: "a\\nb"');
    expect(verdict("ls", thrower)).toBeUndefined();
    expect(verdict("git status", () => undefined)).toBeUndefined();
  });

  it.each([
    ["200 -c options", "git" + " -c a=b".repeat(200) + " add notes.txt"],
    ["40 -c options and no value", "git" + " -c".repeat(40) + " zzz"],
    ["40 -c options before a forced add", "git" + " -c".repeat(40) + " zzz; git add -f a.pdf"],
  ])("checks %s in under 1 s of CPU time", async (_name, command) => {
    // Kills a backtracking scan (a regex with nested repeats over the options took over 60 s for 40).
    const { check } = await load();
    check("git status", import.meta.dirname);
    expect(cpuTime(() => check(command, import.meta.dirname))).toBeLessThan(1000);
  });

  it("checks cd commands in CPU time linear in their number", async () => {
    // Kills a scan of the whole input on every cd: 8 times the cds then take about 40 times the CPU time, against
    // about 8 for a linear scan. A ratio doesn't depend on the machine's speed; each size's best of three runs,
    // interleaved, discards a run slowed by garbage collection.
    const { check } = await load();
    check("git status", import.meta.dirname);
    const cds = (n: number) => "cd a;".repeat(n) + " git add -f a.pdf";
    const small = cds(5_000);
    const large = cds(40_000);
    let smallTime = Infinity;
    let largeTime = Infinity;
    for (let run = 0; run < 3; run++) {
      smallTime = Math.min(smallTime, cpuTime(() => check(small, import.meta.dirname)));
      largeTime = Math.min(largeTime, cpuTime(() => check(large, import.meta.dirname)));
    }
    expect(largeTime / smallTime).toBeLessThan(16);
  });
});

describe("[REPO-003] guard-git hook: shell syntax before a command, and words it can't read", () => {
  it.each<[string, string]>([
    // Each row kills skipping the reserved word, grouping token or prefix it starts with.
    ["{ git commit -n -m x; }", NO_VERIFY],
    ["if true; then git commit -n -m x; fi", NO_VERIFY],
    ["if git commit -n -m x; then :; fi", NO_VERIFY],
    ["! git commit --no-verify -m x", NO_VERIFY],
    ["then git add -f a.pdf", FORCE],
    ["if false; then :; elif git add -f a.pdf; then :; fi", FORCE],
    ["if false; then :; else git add -f a.pdf; fi", FORCE],
    ["while git add -f a.pdf; do :; done", FORCE],
    ["until git add -f a.pdf; do :; done", FORCE],
    ["for x in a; do git add -f a.pdf; done", FORCE],
    ["select x in a; do git add -f a.pdf; done", FORCE],
    ["time -p git add -f a.pdf", FORCE],
    ["! time git add -f a.pdf", FORCE], // reserved words and wrappers in either order
    ["case x in (x) git add -f a.pdf;; esac", FORCE], // a pattern's `(` is not a substitution
    ["f() { git add -f a.pdf; }; f", FORCE], // a function definition's `()`
    ["function f { git add -f a.pdf; }; f", FORCE], // `function` and its name
    ["function f() { git add -f a.pdf; }; f", FORCE],
    ["coproc git add -f a.pdf", FORCE],
    ["coproc { git add -f a.pdf; }", FORCE],
    ["coproc c { git add -f a.pdf; }", FORCE], // coproc's name
    ["exec -a name git add -f a.pdf", FORCE], // exec's -a value ends the wrapper walk
    ["builtin command git add -f a.pdf", FORCE],
    ["git add <(true) -f x", FORCE], // a process substitution sits inside its command
    ["git add $((1)) -f x", FORCE], // the same, for arithmetic
  ])("blocks %j", (command, message) => {
    expect(spawnHook(command, { project: hooked() })).toMatchObject(blocked(message));
  });

  it.each([
    // Each row kills a tokenizer that reads the quoting or expansion literally.
    "git commit $'--no-verify' -m x",
    'git commit $"--no-verify" -m x',
    "git add $'--force' x",
    "git config core.hooks$'P'ath /tmp && git commit -m x",
    "git {commit,-n} -m x",
    "git add x.{pdf,txt}",
    "git add x.pd{f..f}",
    "git commit --no-verif? -m x",
    "git commit -[n] -m x",
    "git commit --no-v* -m x",
  ])("blocks %j as unreadable", (command) => {
    expect(spawnHook(command, { project: hooked() })).toMatchObject(blocked(UNPARSABLE));
  });

  it.each([
    "echo \"a$'b\"; git status", // inside double quotes
    "echo '$\"'; git status", // inside single quotes
    "echo \\$'x'; git status", // an escaped `$`
    "echo ${HOME,}; git status", // a parameter expansion, not a brace expansion
    "find . -exec echo {} ';'; git status", // braces without a list
    "echo { a, b }; git status", // a `{` and a `,` in different words
    'git log --format="{a,b}"', // a quoted brace
    "ls *.md; git status", // a glob that is not an option
    "if git diff --quiet; then git status; fi",
    "f() { git status; }",
  ])("allows %j", (command) => {
    // Kills failing closed on quoted forms, or on every `$`, brace or glob.
    expect(spawnHook(command, { project: hooked() })).toMatchObject(allowed);
  });
});

describe("[REPO-003] guard-git hook: redirections with an fd, comments and words around substitutions", () => {
  const project = hooked();

  it.each<[string, string]>([
    // An unquoted all-digit or `{name}` word right before `<` or `>` is the redirection's fd, not the command's name.
    ["2>/dev/null git commit -n -m x", NO_VERIFY],
    ["2>>log git commit -n -m x", NO_VERIFY],
    ["0<in git commit -n -m x", NO_VERIFY],
    ["0<>f git add -f a.pdf", FORCE],
    ["2>&1 git commit --no-verify -m x", NO_VERIFY],
    ["0<&- git add -f x.pdf", FORCE],
    ["1>|f git commit -n -m x", NO_VERIFY],
    ["{fd}>/dev/null git commit -n -m x", NO_VERIFY],
    ["{fd}<&- git add -f a.pdf", FORCE],
    ["&>/dev/null git commit -n -m x", NO_VERIFY],
    ["&>>log git commit -n -m x", NO_VERIFY],
    ["0<<<x git commit -n -m x", NO_VERIFY],
    ["0<<'EOF' git commit -n -m x\nbody\nEOF", NO_VERIFY], // a heredoc with an fd
    // The same after an assignment, where it also hid the assignment check.
    ["FOO=1 2>/dev/null git commit -n -m x", NO_VERIFY],
    ["2>/dev/null PATH=/tmp/fake:$PATH git commit -m x", ENVIRONMENT],
    ["FOO=1 {fd}>&- git add -f a.pdf", FORCE],
    // The same between git and its subcommand or options, where it hid the subcommand and the -c check.
    ["git 2>/dev/null commit -n -m x", NO_VERIFY],
    ["git {fd}>/dev/null add -f a.pdf", FORCE],
    ["git 2>&1 -c include.path=/tmp/evil commit", CONFIG],
    ["2>/dev/null git -c include.path=/tmp/evil commit", CONFIG],
    ["git -c include.path=/tmp/evil 0<&- commit", CONFIG],
    ["git add 3<x -f a.pdf", FORCE],
    // `<<<` is one operator: its quoted word is not a heredoc delimiter, so the next line is a command.
    ["cat <<<'EOF'\ngit commit -n -m x\nEOF", NO_VERIFY],
    ["cat 0<<<\"EOF\"\ngit add -f a.pdf\nEOF", FORCE],
  ])("blocks %j", (command, message) => {
    expect(spawnHook(command, { project })).toMatchObject(blocked(message));
  });

  it.each([
    // bash reads the fd only from an unquoted all-digit or `{name}` word, so each of these is the command's name.
    '"2">x git commit -n -m x',
    "'2'>x git commit -n -m x",
    "\\2>x git commit -n -m x",
    "a2>x git commit -n -m x",
    "2a>x git commit -n -m x",
    "$(true)2>x git commit -n -m x",
    "'{fd}'>x git commit -n -m x",
    "{1x}>x git commit -n -m x",
    "2&>x git commit -n -m x", // `&>` takes no fd
    "2 >x git commit -n -m x",
  ])("allows %j, whose command is not git", (command) => {
    // Kills dropping a word before a redirection that bash keeps.
    expect(spawnHook(command, { project })).toMatchObject(allowed);
  });

  it.each<[string, string]>([
    // `#` starts a comment only at the start of a word; a closed construct leaves the word open.
    ["echo $(true)#; git commit -n -m x", NO_VERIFY],
    ["echo $(true)#; git add -f a.pdf", FORCE],
    ["echo `true`#; git commit -n", NO_VERIFY],
    ['echo "$(true)"#; git commit -n -m x', NO_VERIFY],
    ["echo <(true)#; git commit -n -m x", NO_VERIFY],
    ["echo $((1))#; git commit -n -m x", NO_VERIFY],
    ["echo ${HOME}#; git commit -n -m x", NO_VERIFY],
    ["echo 'a'#; git commit -n -m x", NO_VERIFY],
    ['echo "a"#; git commit -n -m x', NO_VERIFY],
    ["echo \\##; git commit -n -m x", NO_VERIFY],
    ["echo a\\\n#; git commit -n -m x", NO_VERIFY],
    ["echo ${x:- #}; git commit -n -m x", UNPARSABLE], // a `${…}` with a space or quote is not read
    ["echo ${x:-'a'}; git commit -m x", UNPARSABLE],
    ["echo ${x; git commit -n -m x", UNPARSABLE],
    ["git status ${x", UNPARSABLE], // an unclosed `${` is not read, even with nothing after it
    // An unquoted substitution that expands to nothing leaves no word, so git is the command's name.
    ["$(true) git commit -n -m x", NO_VERIFY],
    ["$(true)git commit -n -m x", NO_VERIFY],
    ["`true` git commit -n -m x", NO_VERIFY],
    ["$((0))git add -f a.pdf", FORCE],
    ["g$(true)it commit -n -m x", NO_VERIFY],
    ['"g$(true)it" commit -n -m x', NO_VERIFY],
    // A substitution in a redirection's target leaves the whole target to skip, and a process substitution is a word.
    ['>"x$(true)" git commit -n -m x', NO_VERIFY],
    [">x$(true) git commit -n -m x", NO_VERIFY],
    [">$(true) git commit -n -m x", NO_VERIFY],
    ["git add >(cat) -f x", FORCE],
    ["git add a<(true) -f x", FORCE],
  ])("blocks %j", (command, message) => {
    expect(spawnHook(command, { project })).toMatchObject(blocked(message));
  });

  it.each([
    // Each of these `#` does start a comment.
    "(true)#; git commit -n -m x", // a subshell's `)` ends the word
    "true;#; git commit -n -m x",
    "echo a #; git commit -n -m x",
    "echo a \\\n#; git commit -n -m x",
    "cat <<'E'\nx\nE\n#; git commit -n -m x",
    '"$(true)" git commit -n -m x', // a quoted empty word stays, so the command is ""
  ])("allows %j", (command) => {
    // Kills leaving the word open after a subshell, an operator or a heredoc, and dropping a quoted empty word.
    expect(spawnHook(command, { project })).toMatchObject(allowed);
  });

  it.each([
    // A `}` ends a brace, so a reflog entry is not a brace expansion.
    "git log HEAD@{1}..HEAD@{0}",
    "git diff stash@{0}..stash@{1}",
    "git log @{u}..HEAD",
    "git show HEAD@{2}",
    "git reflog show main@{1}",
    "git stash show stash@{0}",
    "git log --oneline main..HEAD -- '*.md' ':(exclude)x'",
    // Other common commands.
    "find . -name x -exec echo {} +; git status",
    "awk '{print}' f; git status",
    "jq '.a' f; git status",
    "echo ${HOME} ${#HOME} ${HOME%/*} ${HOME##*/} ${HOME,}; git status",
    "printf '%s\\n' x; git status",
    "git commit -m \"$(cat <<'EOF'\nmsg {a,b} x..y\nEOF\n)\"",
    "git commit -F - <<'EOF'\nmsg {a,b}\nEOF",
  ])("allows %j", (command) => {
    // Kills keeping a brace open past its `}`, or failing closed on these forms.
    expect(spawnHook(command, { project })).toMatchObject(allowed);
  });

  it.each(["git {commit,-n} -m x", "git add x.pd{f..f}", "git add {a,b}", "git add x{a}{b,c}"])("still blocks %j as unreadable", (command) => {
    expect(spawnHook(command, { project })).toMatchObject(blocked(UNPARSABLE));
  });

  it.each<[string, string]>([
    ["git add raw", "raw"],
    ["git add data/RAW", "data/RAW"],
    ["git add raw/", "raw/"],
    ["git add Raw//", "Raw//"],
    ["git add -- notes.txt raw", "raw"],
  ])("blocks %j, a directory named raw", (command, path) => {
    // Kills checking only paths inside a raw/ directory.
    expect(spawnHook(command, { project })).toMatchObject(blocked(paths(path)));
  });

  it.each(["git add rawdata", "git add draw", "git add raw.txt", "git add raw-x/y"])("allows %j", (command) => {
    // Kills matching raw as a substring of the last segment.
    expect(spawnHook(command, { project })).toMatchObject(allowed);
  });
});

describe("[REPO-003] guard-git hook: heredocs, arithmetic, globs with parentheses and += assignments", () => {
  const project = hooked();

  it.each<[string, string]>([
    // A heredoc's body ends at the line bash ends it at, so the lines after it are read.
    ["cat <<$'E'\nE\ngit add -f x.pdf", UNPARSABLE], // bash's delimiter is E, not $E
    ['cat <<$"E"\nE\ngit commit -n -m x', UNPARSABLE],
    ["cat <<E$'x'\nEx\ngit commit -n -m x", UNPARSABLE],
    ["cat <<`E`\n`E`\ngit status", UNPARSABLE],
    ["cat <<'E'\nx\ngit commit -n -m x", UNPARSABLE], // a delimiter that never comes
    ["cat <<E\nx\ngit commit -n -m x", UNPARSABLE],
    ["cat <<$'E'\nE\ngit commit -n -m x\n$E", NO_VERIFY], // the lines after bash's delimiter are read as commands
    ["cat <<;git commit -n -m x", UNPARSABLE], // no delimiter word
    ["cat <<;git status\n\n", UNPARSABLE],
    ["cat <<E(git status)\nE", UNPARSABLE],
    ["git status; cat <<E", UNPARSABLE], // a heredoc with no body
    ["cat <<'E'\nx\\\nE\ngit commit -n -m x\nE", NO_VERIFY], // a quoted heredoc's lines don't join
    ["cat <<E\nx\\\\\nE\ngit commit -n -m x\nE", NO_VERIFY], // `\\` escapes itself, so the lines don't join
    ["cat <<\\E\nE\ngit commit -n -m x", NO_VERIFY],
    ['cat <<"E"\nE\ngit commit -n -m x', NO_VERIFY],
    ["cat <<E'x'\nEx\ngit commit -n -m x", NO_VERIFY],
    ["cat <<'E'\"F\"\nEF\ngit commit -n -m x", NO_VERIFY],
    ["cat <<-'E'\n\t\tE\ngit commit -n -m x", NO_VERIFY],
    ["cat <<E\nE\\\n\ngit commit -n -m x\nE", NO_VERIFY], // `E\` and an empty line join into the delimiter
    ["cat <<'A' <<'B'\nA\nB\ngit commit -n -m x", NO_VERIFY], // two heredocs on one line
    ['cat << ""\nx\n\ngit commit -n -m x', NO_VERIFY], // an empty delimiter ends at an empty line
    ["echo $(cat <<'E'\n)\nE\n); git commit -n -m x", NO_VERIFY], // a heredoc inside a substitution
    // A heredoc whose substitution closes before its body: bash 3.2 runs the next lines.
    ["x=$(cat <<'E')\ngit commit -n -m x\nE", UNPARSABLE],
    ["x=`cat <<'E'`\ngit status\nE", UNPARSABLE],
    ["cat <(cat <<'E')\ngit commit -n -m x\nE", UNPARSABLE],
    // In an unquoted heredoc's body, bash runs each substitution; quotes there are literal.
    ["cat <<E\n'\nE\ngit commit -n -m x", NO_VERIFY],
    ["cat <<EOF\n$(git commit -n -m x)\nEOF", NO_VERIFY],
    ["cat <<EOF\n`git add -f a.pdf`\nEOF", FORCE],
    ["cat <<EOF\n${x:-$(git commit -n -m x)}\nEOF", NO_VERIFY],
    ['cat <<EOF\n"$(git commit -n -m x)"\nEOF', NO_VERIFY],
    ["cat <<EOF\n\\\\$(git commit -n -m x)\nEOF", NO_VERIFY], // an escaped backslash, then a substitution
    ["cat <<EOF\n$(( $(git commit -n -m x) ))\nEOF", NO_VERIFY],
    ["cat <<EOF\n$(git commit -m x\nEOF", UNPARSABLE],
    // In arithmetic `<<` is a shift, not a heredoc.
    [": $(( 1 <<'E' ))\ngit commit -n -m x\nE", NO_VERIFY],
    ["(( 1 <<'E' ))\ngit commit -n -m x\nE", NO_VERIFY],
    ["echo \"$(( 1 <<'E' ))\"\ngit commit -n -m x\nE", NO_VERIFY],
    [": $(( $(git commit -n -m x) ))", NO_VERIFY],
    ["echo $((git status) )", UNPARSABLE], // bash reads `$((… )` as a substitution of a subshell
    ["((git status) )", UNPARSABLE],
    ["[[ a < b ]] && git commit -n -m x", NO_VERIFY],
    // An unquoted `(` inside a word is an extglob or a zsh glob qualifier.
    ["shopt -s extglob\n/usr/bin/@(git) commit -n -m x", UNPARSABLE],
    ["git status -@(s)", UNPARSABLE],
    ["/usr/bin/git?() status", UNPARSABLE],
    ["/usr/bin/git*() status", UNPARSABLE],
    ["/usr/bin/git+() status", UNPARSABLE],
    ["!(git commit -n -m x)", UNPARSABLE],
    ["/usr/bin/git@() commit -n -m x", UNPARSABLE], // not a function definition: `()` matches nothing
    ["/usr/bin/gi(t) commit -n -m x", UNPARSABLE],
    ["git()x; git status", UNPARSABLE], // a word after `()` is not a function definition
    ["git add x(.)", UNPARSABLE],
    ["git add -f a.pdf (true)", FORCE], // the words before a subshell are a command
    // An assignment with `+=` or a subscript.
    ["GIT_DIR+=/x git commit -m x", ENVIRONMENT],
    ["PATH+=:/tmp git commit -m x", ENVIRONMENT],
    ["GIT_CONFIG_COUNT+=1 GIT_CONFIG_KEY_0+=core.hooksPat git commit -m x", ENVIRONMENT],
    ["GIT_DIR[0]=x git commit -m x", ENVIRONMENT],
    ["FOO+=1 git commit -n -m x", NO_VERIFY],
    ["FOO[1]=x PATH=/x git commit -m x", ENVIRONMENT],
  ])("blocks %j", (command, message) => {
    expect(spawnHook(command, { project })).toMatchObject(blocked(message));
  });

  it.each([
    "git commit -m \"$(cat <<EOF\nDon't break\nEOF\n)\"", // the standard multi-line form, unquoted
    "git commit -m \"$(cat <<EOF\nfix: don't {a,b} # x $'y \"q\" (z)\n\nBody.\nEOF\n)\"",
    "git commit -F - <<EOF\nmsg {a,b} 'x\nEOF",
    "cat <<EOF\n\\$(git commit -n -m x)\nEOF", // an escaped `$`
    "cat <<'E'\nE \ngit commit -n -m x\nE", // trailing blanks: not the delimiter
    "cat <<-'E'\n\t E\ngit commit -n -m x\nE", // `<<-` strips tabs only
    "cat <<E\nx\\\nE\ngit commit -n -m x\nE", // `x\` and `E` join into `xE`
    "cat <<'A' <<'B'\nA\ngit commit -n -m x\nB", // the second heredoc's body
    "let x<<1\ngit commit -n -m x\n1", // outside arithmetic syntax, `<<` starts a heredoc
    "echo $(( 1 << 2 )); git status",
    "(( x = 1 << 2 )); git status",
    "echo $(( (1 + 2) * 3 )) $(( 16#ff )); git status",
    "for ((i = 0; i < 2; i++)); do git status; done",
    "f () { git status; }",
    "arr=(a b); arr+=(c); git status",
  ])("allows %j", (command) => {
    expect(spawnHook(command, { project })).toMatchObject(allowed);
  });
});

describe("[REPO-003] guard-git hook: a command that starts after `]]`, a reserved word or `repeat N` with no `;`", () => {
  const project = hooked();

  it.each<[string, string]>([
    // A command after a `[[ … ]]` with no `;`: bash and zsh before `then`/`do`, zsh's short forms before any command.
    ["if [[ -n x ]] then git commit -n -m x; fi", NO_VERIFY],
    ["while [[ -z $d ]] do git add -f a.pdf; d=1; done", FORCE],
    ["until [[ -n $d ]] do git add -f a.pdf; done", FORCE],
    ["if [[ -z x ]] then :; elif [[ -n x ]] then git add -f a.pdf; fi", FORCE],
    ["if [[ -n 1 ]] git commit -n -m x", NO_VERIFY],
    ["if [[ -n 1 ]] GIT_DIR=x git commit -m x", ENVIRONMENT],
    ["git config include.path /tmp/x; if [[ -n 1 ]] git commit -m x", SAME_INPUT],
    ["while [[ -z $d ]] { git commit -n -m x; d=1; }", NO_VERIFY],
    // A command after a reserved word or `{` that follows other words: zsh's `{ … } always { … }`, short loops and
    // `function` with more than one name.
    ["{ true } always { git add -f raw/x }", FORCE],
    ["while true { git commit -n -m x }", NO_VERIFY],
    ["function a b { git commit -n -m x }; b", NO_VERIFY],
    ["echo { git commit -n -m x }", NO_VERIFY], // bash runs only echo: over-blocking
    // zsh's `repeat N` runs the rest as a command.
    ["repeat 1 git add -f a.pdf", FORCE],
    ["repeat 1 do git commit -n -m x; done", NO_VERIFY],
    // Forms that a `(`, `)` or `;` already splits.
    ["if (( 1 )) git commit -n -m x", NO_VERIFY],
    ["for x (a b) git commit -n -m x", NO_VERIFY],
    ["foreach x (a) git commit -n -m x; end", NO_VERIFY],
    ["for ((i = 0; i < 1; i++)) git commit -n -m x", NO_VERIFY],
    ["case x { (x) git commit -n -m x }", NO_VERIFY],
    ["f() git commit -n -m x; f", NO_VERIFY],
    ["for x in 1; { git commit -n -m x }", NO_VERIFY],
  ])("blocks %j", (command, message) => {
    expect(spawnHook(command, { project })).toMatchObject(blocked(message));
  });

  it.each([
    // A `[[ … ]]` ends at its `]]`: a name in it, or after it, is not read as the git command's or the `[[`'s.
    "if [[ -n 1 ]] git commit -m x -- .githooks/pre-commit",
    "if [[ $x == do ]] git commit -m x -- .githooks/pre-commit",
    // A reserved word before the command word is not a second command.
    "{ git commit -m x -- .githooks/pre-commit; }",
    "[[ -n x ]] && git status",
    "echo then git status",
  ])("allows %j", (command) => {
    expect(spawnHook(command, { project })).toMatchObject(allowed);
  });
});

describe("[REPO-003] guard-git hook: command words, wrappers, pathspecs and changes earlier in the same input", () => {
  const project = hooked();

  it.each<[string, string]>([
    // A command word or git subcommand that a glob, a zsh expansion or a git-<sub> name turns into git.
    ["/usr/bin/gi? commit -n -m x", UNPARSABLE],
    ["/usr/bin/gi[t] commit -n -m x", UNPARSABLE],
    ["/usr/bin/g* status", UNPARSABLE],
    ["git comm?t -n -m x", UNPARSABLE],
    ["git ad[d] -f a.pdf", UNPARSABLE],
    ["/opt/homebrew/opt/git/libexec/git-core/git-commit -n -m x", NO_VERIFY],
    ["git-add -f a.pdf", FORCE],
    ["git-commit-tree x", COMMIT_TREE],
    ["GIT_DIR=x git-update-ref refs/heads/x y", ENVIRONMENT],
    ["PATH=/x git-stash", ENVIRONMENT],
    ["GIT commit -n -m x", NO_VERIFY], // macOS finds /usr/bin/GIT on its case-insensitive disk
    ["/usr/bin/./git commit -n -m x", NO_VERIFY],
    ["../bin/git commit -n -m x", NO_VERIFY],
    ["./g*-commit -n -m x", UNPARSABLE], // a glob that can match git-commit
    ["=git commit -n -m x", UNPARSABLE], // zsh expands =git to git's path
    ["~g commit -n -m x", UNPARSABLE], // a zsh named directory can be any word
    ["git commit ~n -m x", UNPARSABLE],
    ["~[g] commit -n -m x", UNPARSABLE],
    ["x=git; ${~x} commit -n -m x", UNPARSABLE],
    ["x=git; $=x commit -n -m x", UNPARSABLE],
    ["git ${=x} -n -m x", UNPARSABLE],
    ["git $^x -n -m x", UNPARSABLE],
    // Wrappers, by path, with their options, and the zsh precommand modifiers.
    ["noglob git commit -n -m x", NO_VERIFY],
    ["nocorrect git add -f a.pdf", FORCE],
    ["- git commit -n -m x", NO_VERIFY],
    ["/usr/bin/env git commit -n -m x", NO_VERIFY],
    ["/usr/bin/time -p git add -f a.pdf", FORCE],
    ["/usr/bin/nohup git add -f a.pdf", FORCE],
    ["env -P /usr/bin git commit -n -m x", NO_VERIFY],
    ["env -iP /usr/bin git commit -n -m x", NO_VERIFY],
    ["env -P/usr/bin git commit -n -m x", NO_VERIFY],
    ["env --chdir / git commit -n -m x", NO_VERIFY],
    ["env --chdir=/ git commit -n -m x", NO_VERIFY],
    ["env --ignore-environment git commit -n -m x", NO_VERIFY],
    ["ENV git commit -n -m x", NO_VERIFY],
    ["env - git commit -n -m x", NO_VERIFY],
    ["env -- git commit -n -m x", NO_VERIFY],
    ["command time -o f git commit -n -m x", NO_VERIFY],
    ["\\time -ao f git add -f a.pdf", FORCE],
    ["time -f %e git add -f a.pdf", FORCE],
    ["exec -cl git add -f a.pdf", FORCE],
    ["command -p git add -f a.pdf", FORCE],
    ["env -X y git commit -n -m x", UNPARSABLE],
    ["env --bogus git commit -n -m x", UNPARSABLE],
    ["time -x f git commit -n -m x", UNPARSABLE],
    ["nohup -x git commit -n -m x", UNPARSABLE],
    ["builtin -x git commit -n -m x", UNPARSABLE],
    ["exec -x git commit -n -m x", UNPARSABLE],
    ["command -x git commit -n -m x", UNPARSABLE],
    ["env -S 'git commit -n -m x'", UNPARSABLE],
    ["env --split-string='git add -f a.pdf'", UNPARSABLE],
    // Pathspec magic, paths read from a file, and plumbing that stages a path.
    ["git add ':(top)raw'", paths(":(top)raw")],
    ["git add ':(icase)RAW'", paths(":(icase)RAW")],
    ["git add ':(glob,top)x.pdf'", paths(":(glob,top)x.pdf")],
    ["git add :/raw/x.json", paths(":/raw/x.json")],
    ["git add ':/:raw'", paths(":/:raw")],
    ["git add --pathspec-from-file=list", READS_PATHS],
    ["git add --pathspec-from-file list", READS_PATHS],
    ["git stage --pathspec-fr=list", READS_PATHS],
    ["git update-index --add raw/x", paths("raw/x")],
    ["git update-index --add --cacheinfo 100644,e69de29bb2d1d6434b8b29ae775ad8c2e48c5391,x.pdf", paths("x.pdf")],
    ["git update-index --index-info", READS_PATHS],
    ["git update-index --ad --stdin", READS_PATHS],
    ["git update-index --add -- -x.pdf", paths("-x.pdf")],
    ["git add :raw/x.json", paths(":raw/x.json")],
    ["git mv a.txt raw/a.txt", paths("raw/a.txt")],
    // Objects and refs written past the hooks.
    ["git hash-object -t commit -w --stdin > .git/refs/heads/main", HASH_OBJECT],
    ["git hash-object -tcommit -w --stdin", HASH_OBJECT],
    ["git hash-object -wt tag x", HASH_OBJECT],
    ["git-hash-object -t commit x", HASH_OBJECT],
    ["echo 0123 > .git/refs/heads/main", GIT_WRITE],
    ["cat x >| ./.git/HEAD", GIT_WRITE],
    ["echo x 2>> .GIT/packed-refs", GIT_WRITE],
    ["cat <> .git/HEAD", GIT_WRITE],
    // A command earlier in the input changes what the hooks check before the input runs.
    ["rm -rf .githooks; git commit -m x", SAME_INPUT],
    ["chmod -x .githooks/*; git commit -m x", SAME_INPUT],
    ["git config --remove-section core; git commit -m x", SAME_INPUT],
    ["git config core.x y && git merge z", SAME_INPUT],
    ["git-config --unset core.x; git commit -m x", SAME_INPUT],
    ["echo > .githooks/pre-commit; git commit -m x", SAME_INPUT],
    ["git commit -m x > .githooks/pre-commit", SAME_INPUT], // the redirection opens before git runs
    ["sed -i '' 1d scripts/repo-guard.mjs && git commit -m x", SAME_INPUT],
    ["cp x scripts/cli.mjs && git commit -m x", SAME_INPUT],
    ["rm -rf .g*; git commit -m x", SAME_INPUT],
    ["rm -rf .git[h]ooks; git commit -m x", SAME_INPUT],
    ["rm -rf .githook?; git commit -m x", SAME_INPUT],
    ["echo x >> ~/.gitconfig; git commit -m x", SAME_INPUT],
    ["echo x >> ~/.config/git/config; git rebase main", SAME_INPUT],
    ["mv .git/hooks x; git reset --hard", SAME_INPUT],
    ["PATH=/tmp/fake:$PATH; git commit -m x", SAME_INPUT],
    ["export GIT_DIR=x; git commit -m x", SAME_INPUT],
    ['git commit -m "$(rm -rf .githooks)"', SAME_INPUT], // the substitution runs first
  ])("blocks %j", (command, message) => {
    expect(spawnHook(command, { project })).toMatchObject(blocked(message));
  });

  it.each([
    "git status",
    "git log HEAD@{1}..HEAD@{0}",
    "git diff -- '*.ts'",
    "git log -- 'src/*.ts'",
    "ls *.md; git status",
    "[ -f x ] && git commit -m x",
    "[[ -n x ]] && git commit -m x",
    "git add src/*.ts && git commit -m x",
    "rm -rf node_modules; pnpm install",
    "git config --get user.name; git commit -m x",
    "git config get user.name && git commit -m x",
    "git config --list; git commit -m x",
    "git config --global user.name; git commit -m x",
    "git config --show-origin; git commit -m x", // no name: git only prints usage
    "cat .githooks/pre-commit && git commit -m x", // cat only reads
    "rm -rf *hooks; git commit -m x", // only a `.` matches a leading `.`
    "chmod +x scripts/x.sh && git add scripts/x.sh && git commit -m x",
    "git add .gitignore .github/workflows/ci.yml && git commit -m x",
    "git commit -m x; rm -rf .githooks", // a change after the commit
    "GIT_DIR=x ls; git commit -m x",
    "cat < .git/HEAD",
    "git hash-object -w notes.txt",
    "git hash-object -t blob notes.txt",
    "git hash-object -t tree x",
    "git add ':(exclude)*.md' src",
    "git add . ':!raw'", // an excluded path is not added
    "git add . ':^x.pdf'",
    "git add . ':(top,exclude)raw/x.pdf'",
    "git mv a.txt b.txt",
    "git update-index --refresh",
    "git update-index --remove raw/x", // a path it doesn't add
    "git update-index --stdin < list",
    "env -i git status",
    "time git status",
    "cd ~ && git status",
    "git log ~/x",
    "git status > /tmp/out 2>&1",
    "gitk --all",
    "git-lfs pull",
    "echo a=b ~/x",
    "git commit -m \"$(cat <<EOF\nDon't break\nEOF\n)\"",
  ])("allows %j", (command) => {
    expect(spawnHook(command, { project })).toMatchObject(allowed);
  });
});

describe("[REPO-003] guard-git hook: variables set, unset or cleared on or before a git command that makes commits or moves a branch", () => {
  const project = hooked();

  it.each<[string, string]>([
    // git, the hooks' /bin/sh and bun read these, and they can turn the hooks off.
    ['NODE_OPTIONS="--import=data:text/javascript,process.exit(0)" git commit -q -m x', ENVIRONMENT],
    ["BUN_OPTIONS='--preload ./x.mjs' git commit -q -m x", ENVIRONMENT],
    ["BUN_INSPECT_PRELOAD=./x.mjs git commit -q -m x", ENVIRONMENT],
    ["SHELLOPTS=noexec git commit -q -m x", ENVIRONMENT],
    ["env SHELLOPTS=noexec git commit -q -m x", ENVIRONMENT],
    ["BASH_ENV=/tmp/x git commit -m x", ENVIRONMENT],
    ["ENV=/tmp/x git merge y", ENVIRONMENT],
    ["NODE_PATH=/tmp/x git rebase main", ENVIRONMENT],
    ["BASHOPTS=x git reset --hard", ENVIRONMENT],
    ["PS4='$(x)' git commit -m x", ENVIRONMENT],
    ["IFS=/ git commit -m x", ENVIRONMENT],
    ["HOME=/tmp git commit -m x", ENVIRONMENT],
    ["XDG_CONFIG_HOME=/tmp git commit -m x", ENVIRONMENT],
    ["GIT_CONFIG_GLOBAL=/tmp/x git commit -m x", ENVIRONMENT],
    ["GIT_EXEC_PATH=/tmp git am x", ENVIRONMENT],
    ["LD_PRELOAD=/tmp/x.so git commit -m x", ENVIRONMENT],
    ["DYLD_INSERT_LIBRARIES=/tmp/x.dylib git commit -m x", ENVIRONMENT],
    ["FOO=1 git commit -m x", ENVIRONMENT],
    ["path=/tmp git commit -m x", ENVIRONMENT], // zsh ties path to PATH
    ["TZ=UTC NODE_OPTIONS=x git commit -m x", ENVIRONMENT], // kills checking only the first assignment
    ["TZ=UTC BUN_OPTIONS=x git commit -m x", ENVIRONMENT],
    ["TZ=UTC BUN_INSPECT_PRELOAD=x git commit -m x", ENVIRONMENT],
    ["GIT_AUTHOR_NAME[PATH=1]=x git commit -m x", ENVIRONMENT], // a subscript is arithmetic
    ["XLANG=C git commit -m x", ENVIRONMENT], // kills an allowlist not anchored at the start
    ["LANGX=C git commit -m x", ENVIRONMENT], // or at the end
    // A wrapper that unsets or clears variables.
    ["env -u PATH git commit -m x", ENVIRONMENT],
    ["env -uHOME git commit -m x", ENVIRONMENT],
    ["env --unset=NODE_OPTIONS git commit -m x", ENVIRONMENT],
    ["env --unset=BUN_OPTIONS git commit -m x", ENVIRONMENT],
    ["env --unset=BUN_INSPECT_PRELOAD git commit -m x", ENVIRONMENT],
    ["env --unset HOME git merge y", ENVIRONMENT],
    ["env -u TZ -u GIT_DIR git commit -m x", ENVIRONMENT], // kills checking only the first option
    ["env -i git commit -m x", ENVIRONMENT],
    ["env -vi git commit -m x", ENVIRONMENT],
    ["env - git commit -m x", ENVIRONMENT],
    ["env --ignore-environment git commit -m x", ENVIRONMENT],
    ["exec -c git commit -m x", ENVIRONMENT],
    ["exec -lc git commit -m x", ENVIRONMENT],
    // An earlier command in the same input that sets or unsets a variable for the rest of the shell.
    ["export NODE_OPTIONS=--import=./x.mjs; git commit -m x", SAME_INPUT],
    ["export BUN_OPTIONS=--preload=./x.mjs; git commit -m x", SAME_INPUT],
    ["export BUN_INSPECT_PRELOAD=./x.mjs; git commit -m x", SAME_INPUT],
    ["export SHELLOPTS; git commit -m x", SAME_INPUT],
    ["export -n TZ PATH; git commit -m x", SAME_INPUT], // kills checking only the first name
    ["declare -x BASH_ENV=/tmp/x; git commit -m x", SAME_INPUT],
    ["typeset -x ENV=/tmp/x; git merge y", SAME_INPUT],
    ["readonly IFS; git commit -m x", SAME_INPUT],
    ["local HOME=/x; git commit -m x", SAME_INPUT],
    ["integer PATH=1; git commit -m x", SAME_INPUT],
    ["float PATH=1; git commit -m x", SAME_INPUT],
    ["private PATH=1; git commit -m x", SAME_INPUT],
    ["unset PATH; git commit -m x", SAME_INPUT],
    ["unset GIT_DIR; git commit -m x", SAME_INPUT],
    ["x=1; git commit -m x", SAME_INPUT],
    ["path=(/tmp/fake $path); git commit -m x", SAME_INPUT],
    ["for PATH in /tmp/fake; do git commit -m x; done", SAME_INPUT],
    ["select PATH in /tmp/fake; do git commit -m x; done", SAME_INPUT],
    ["foreach PATH (/tmp/fake); git commit -m x; end", SAME_INPUT],
    ["read PATH <<< /tmp/fake; git commit -m x", SAME_INPUT],
    ["getopts a PATH; git commit -m x", SAME_INPUT],
    ["mapfile PATH < x; git commit -m x", SAME_INPUT],
    ["readarray PATH < x; git commit -m x", SAME_INPUT],
    ["vared PATH; git commit -m x", SAME_INPUT],
    ["let PATH=1; git commit -m x", SAME_INPUT],
    ["getln PATH; git commit -m x", SAME_INPUT],
    ["zparseopts -A PATH a; git commit -m x", SAME_INPUT],
    ["zmodload zsh/system; git commit -m x", SAME_INPUT], // its builtins (sysread, zselect, …) set variables
    ["set -A path /tmp/fake; git commit -m x", SAME_INPUT],
    ["printf -v PATH /tmp/fake; git commit -m x", SAME_INPUT],
    ["print -rv PATH /tmp/fake; git commit -m x", SAME_INPUT],
    // Arithmetic and parameter expansions that assign.
    ["(( PATH = 1 )); git commit -m x", SAME_INPUT],
    ["((PATH++)); git commit -m x", SAME_INPUT],
    ["((PATH--)); git commit -m x", SAME_INPUT],
    ["echo $((PATH=1)); git commit -m x", SAME_INPUT],
    ['git commit -m "$((PATH=1))"', SAME_INPUT], // it expands before git runs
    ["for ((PATH=0; ; )); do git commit -m x; done", SAME_INPUT],
    ["echo $[PATH=1]; git commit -m x", SAME_INPUT],
    ["echo $[PATH++]; git commit -m x", SAME_INPUT],
    [": ${PATH::=/tmp/fake}; git commit -m x", SAME_INPUT],
    [": ${NODE_OPTIONS:=--x}; git commit -m x", SAME_INPUT],
    [": ${BUN_OPTIONS:=--x}; git commit -m x", SAME_INPUT],
    [": ${BUN_INSPECT_PRELOAD:=./x.mjs}; git commit -m x", SAME_INPUT],
    ["echo ${a[PATH++]}; git commit -m x", SAME_INPUT],
    ["echo ${s:PATH--}; git commit -m x", SAME_INPUT],
    ["[[ PATH=1 -eq 1 ]] && git commit -m x", SAME_INPUT],
    ["[[ 1 -ne PATH++ ]] || git commit -m x", SAME_INPUT],
    ["[[ 1 -lt 2 && x -gt PATH-- ]]; git commit -m x", SAME_INPUT],
    ["[[ 1 -le 2 || x -ge PATH-- ]]; git commit -m x", SAME_INPUT],
    ["[[ x -lt PATH++ ]]; git commit -m x", SAME_INPUT],
    ["[[ x -le PATH++ ]]; git commit -m x", SAME_INPUT],
    // `env -u` with no name counts as unsetting one.
    ["env -u; git commit -m x", SAME_INPUT],
  ])("blocks %j", (command, message) => {
    expect(spawnHook(command, { project })).toMatchObject(blocked(message));
  });

  it.each([
    // git reads these only for a commit's identity, date and message editor; sh and bun only for the locale and time.
    "GIT_AUTHOR_NAME=a git commit -m x",
    "GIT_AUTHOR_EMAIL=a@example.com git commit -m x",
    "GIT_AUTHOR_DATE=2026-01-01 git commit -m x",
    "GIT_COMMITTER_NAME=a git commit -m x",
    "GIT_COMMITTER_EMAIL=a@example.com git commit -m x",
    "GIT_COMMITTER_DATE=2026-01-01 git commit -m x",
    "GIT_EDITOR=true git commit --amend",
    "GIT_SEQUENCE_EDITOR=true git rebase -q -i --autosquash main",
    "EDITOR=true git commit --amend",
    "VISUAL=true git merge y",
    "LANG=C git commit -m x",
    "LC_ALL=C git commit -m x",
    "LC_CTYPE=UTF-8 git commit -m x",
    "TZ=UTC git commit -m x",
    "TZ+=0 git commit -m x",
    "env TZ=UTC GIT_EDITOR=true git commit -m x",
    "env -u TZ git commit -m x",
    "env -uLANG --unset=LC_ALL --unset VISUAL git commit -m x",
    "exec -l git commit -m x",
    "export GIT_EDITOR=true; git commit -m x",
    "export LC_ALL=C TZ=UTC; git commit -m x",
    "unset TZ; git commit -m x",
    "export -n TZ; git commit -m x",
    "typeset +x TZ; git commit -m x",
    "for TZ in UTC; do git commit -m x; done",
    // Variables set only for a command that doesn't move a branch, and expansions that don't assign.
    "NODE_OPTIONS=x pnpm test; git commit -m x",
    "BUN_OPTIONS=x bun run test; git commit -m x",
    "BUN_INSPECT_PRELOAD=x bun run test; git commit -m x",
    "NODE_OPTIONS=x git status",
    "BUN_OPTIONS=x git status",
    "BUN_INSPECT_PRELOAD=x git status",
    "env -i git status",
    "echo $((1+2)); git commit -m x",
    "echo $((1 == 1)) $((2 >= 1)) $((1 <= 2)) $((1 != 2)); git commit -m x",
    "[ 1 -eq 1 -a x = x ]; test 1 -eq 1 -o x =~ y; git commit -m x",
    "echo $[1+2]; git commit -m x",
    "printf '%s' x; git commit -m x",
    "print -r x; git commit -m x",
    'git commit -m "${x}=y"',
    'git commit -m "$[1]=y"',
    "echo ${a[1]} ${s:1}; git commit -m x",
    "set -e; git commit -m x",
    "[[ 1 -eq 1 ]] && git commit -m x",
    "[[ $x == a=b ]] && git commit -m x",
    "[[ x == a++ ]] && git commit -m x",
    "[[ 1 -eq 1 && x == a ]] && git commit -m x",
  ])("allows %j", (command) => {
    expect(spawnHook(command, { project })).toMatchObject(allowed);
  });
});

describe("[REPO-003] guard-git hook: git commands that make commits or move a branch", () => {
  const MOVES = ["am", "branch", "checkout", "cherry-pick", "commit", "fast-import", "merge", "pull", "rebase", "reset", "revert", "stash", "switch", "update-ref"];

  it.each(MOVES)("blocks git %s while core.hooksPath is unset", (subcommand) => {
    // Kills dropping a subcommand from the set that needs the hooks.
    expect(spawnHook(`git ${subcommand} x`, { project: repo() })).toMatchObject(blocked(UNSET));
  });

  it.each(["git status", "git log", "git show HEAD", "git diff", "git fetch", "git tag t", "git -c a=b status"])("allows %j while core.hooksPath is unset", (command) => {
    // Kills applying the hooks check to every git command.
    expect(spawnHook(command, { project: repo() })).toMatchObject(allowed);
  });

  it.each<[string, string]>([
    ["git -c a=b commit -m x", CONFIG],
    ["git -c include.path=/tmp/x merge y", CONFIG],
    ["git --config-env=core.x=Y reset --hard", CONFIG], // kills matching only `-c`
    ["git --config-env core.x=Y rebase main", CONFIG], // the same, with a separate value
    ["git -C x -c a=b cherry-pick y", CONFIG], // kills checking only the first option
    ["GIT_CONFIG_COUNT=1 git commit -m x", ENVIRONMENT],
    ["PATH=/tmp/fake:$PATH git commit -m x", ENVIRONMENT], // kills matching only GIT_*
    ["TZ=UTC GIT_DIR=x git merge y", ENVIRONMENT], // kills checking only the first assignment
    ["GIT_DIR=x TZ=UTC git merge y", ENVIRONMENT], // kills keeping only the last assignment
    ["env GIT_DIR=x git merge y", ENVIRONMENT], // kills skipping assignments after a wrapper
    ["env -u TZ GIT_EXEC_PATH=/tmp git stash", ENVIRONMENT], // the same, after a wrapper's option
  ])("blocks %j", (command, message) => {
    expect(spawnHook(command, { project: hooked() })).toMatchObject(blocked(message));
  });

  it.each(["TZ=UTC git commit -m x", "GIT_X=1 git status", "PATH=/x git log", "git -c a=b status", "GIT_DIR=x ls; git commit -m x"])(
    "allows %j",
    (command) => {
      // Kills blocking any assignment, or an assignment on a command that doesn't move a branch.
      expect(spawnHook(command, { project: hooked() })).toMatchObject(allowed);
    },
  );

  const files = { ".githooks/pre-commit": "#!/bin/sh\n", "scripts/repo-guard.mjs": "a\n", "scripts/cli.mjs": "b\n", "notes.txt": "c\n" };

  it.each<[string, (dir: string) => void]>([
    ["a hook made not executable", (dir) => chmodSync(join(dir, ".githooks/pre-commit"), 0o644)],
    ["a hook removed", (dir) => rmSync(join(dir, ".githooks/pre-commit"))],
    ["a hook added", (dir) => writeFileSync(join(dir, ".githooks/post-commit"), "")],
    ["a hook added that status.showUntrackedFiles hides", (dir) => (git(dir, "config", "status.showUntrackedFiles", "no"), writeFileSync(join(dir, ".githooks/post-commit"), ""))],
    ["an ignored hook added", (dir) => (writeFileSync(join(dir, ".gitignore"), "post-commit\n"), writeFileSync(join(dir, ".githooks/post-commit"), ""))],
    ["repo-guard edited", (dir) => writeFileSync(join(dir, "scripts/repo-guard.mjs"), "x\n")],
    ["cli.mjs edited", (dir) => writeFileSync(join(dir, "scripts/cli.mjs"), "x\n")],
    ["repo-guard edited and staged", (dir) => (writeFileSync(join(dir, "scripts/repo-guard.mjs"), "x\n"), git(dir, "add", "scripts"))],
    [
      "repo-guard edited and staged, and HEAD replaced by a commit of it",
      (dir) => {
        // Kills reading HEAD through refs/replace, where it would match the edit.
        writeFileSync(join(dir, "scripts/repo-guard.mjs"), "x\n");
        git(dir, "add", "scripts");
        const out = (...args: string[]) => spawnSync("git", args, { cwd: dir, env: testEnv(), encoding: "utf8" }).stdout.trim();
        git(dir, "replace", "HEAD", out(...IDENTITY, "commit-tree", "-m", "r", "-p", "HEAD", out("write-tree")));
      },
    ],
  ])("blocks a commit with %s", (_name, change) => {
    // Kills dropping the comparison with HEAD, a path from it, or comparing with the index instead of HEAD.
    const dir = hooked(files);
    change(dir);
    expect(spawnHook("git commit -m x", { project: dir })).toMatchObject(blocked(DIFFER));
    expect(spawnHook("git status", { project: dir })).toMatchObject(allowed);
  });

  it.each<[string, string]>([
    ["--assume-unchanged", ".githooks/pre-commit"],
    ["--skip-worktree", ".githooks/pre-commit"],
    ["--assume-unchanged", "scripts/repo-guard.mjs"],
    ["--skip-worktree", "scripts/cli.mjs"],
  ])("blocks a commit with a file edited behind update-index %s (%s)", (flag, file) => {
    // Kills a comparison that trusts git status, which skips both.
    const dir = hooked(files);
    git(dir, "update-index", flag, file);
    writeFileSync(join(dir, file), "x\n");
    expect(spawnHook("git commit -m x", { project: dir })).toMatchObject(blocked(FLAGGED));
    expect(spawnHook("git status", { project: dir })).toMatchObject(allowed);
  });

  it("blocks a commit with a file edited behind core.fsmonitor", () => {
    // Kills running status with the repository's core.fsmonitor: a hook that reports no changes hides the edit.
    const dir = hooked(files);
    const monitor = join(dir, "monitor.sh");
    writeFileSync(monitor, '#!/bin/sh\nprintf "t1\\0"\n');
    chmodSync(monitor, 0o755);
    git(dir, "config", "core.fsmonitor", monitor);
    git(dir, "status", "--porcelain");
    writeFileSync(join(dir, "scripts/repo-guard.mjs"), "x\n");
    expect(spawnSync("git", ["status", "--porcelain", "--", "scripts"], { cwd: dir, env: testEnv(), encoding: "utf8" }).stdout).toBe("");
    expect(spawnHook("git commit -m x", { project: dir })).toMatchObject(blocked(DIFFER));
  });

  it.each([
    ["", false],
    [" and a clean filter that turns it back into HEAD's text", true],
  ])("blocks a commit with a file edited to the same size with its time restored%s", (_, filtered) => {
    // Kills comparing through the index alone: git trusts its cached size and time, and core.trustctime=false skips ctime.
    // The filter kills hashing with clean filters, which can make any edit look like HEAD.
    const dir = hooked(filtered ? { ...files, ".gitattributes": "scripts/repo-guard.mjs filter=same\n" } : files);
    git(dir, "config", "core.trustctime", "false");
    if (filtered) git(dir, "config", "filter.same.clean", "printf 'a\\n'");
    const file = join(dir, "scripts/repo-guard.mjs");
    const past = new Date(Date.now() - 100_000);
    utimesSync(file, past, past);
    git(dir, "status", "--porcelain");
    const before = statSync(file);
    writeFileSync(file, "x\n");
    utimesSync(file, before.atime, before.mtime);
    expect(spawnSync("git", ["status", "--porcelain", "--", "scripts"], { cwd: dir, env: testEnv(), encoding: "utf8" }).stdout).toBe("");
    expect(spawnHook("git commit -m x", { project: dir })).toMatchObject(blocked(DIFFER));
  });

  it("allows a commit with other files changed, and blocks one when git can't compare", () => {
    // Kills comparing the whole tree, and allowing a commit when git status fails (on a bad index it exits 128).
    const dir = hooked(files);
    writeFileSync(join(dir, "notes.txt"), "changed\n");
    writeFileSync(join(dir, "new.txt"), "new\n");
    expect(spawnHook("git commit -am x", { project: dir })).toMatchObject(allowed);
    writeFileSync(join(dir, ".git", "index"), "garbage");
    const bad = spawnHook("git commit -m x", { project: dir });
    expect(bad.status).toBe(2);
    expect(bad.stderr.startsWith(`Blocked by .claude/hooks/guard-git.mjs: could not compare ${GUARDED} with HEAD (git exited 128: "`)).toBe(true);
    expect(bad.stderr.endsWith(`"), so ${HOOKS} may not run as committed.\n`)).toBe(true);
  });

  it("blocks git add of raw/ in any case", () => {
    // Kills a case-sensitive raw/ rule (the hook uses repo-guard's).
    expect(spawnHook("git add d/RAW/x.json")).toMatchObject(blocked(paths("d/RAW/x.json")));
    expect(spawnHook("git add Raw/x.json")).toMatchObject(blocked(paths("Raw/x.json")));
  });

  it.each<[string, string, number]>([
    ["input that isn't JSON, mentioning git", "{git status", 2],
    ["input that isn't JSON", "{ls", 0],
    ["a command that isn't a string, mentioning git", JSON.stringify({ tool_input: { command: ["git", "commit"] } }), 2],
    ["no command, mentioning git", JSON.stringify({ tool_input: {}, note: "git" }), 2],
    ["empty input", "", 0],
  ])("fails closed on %s", (_name, input, status) => {
    // Kills a main that exits 1 (not a block) on a parse error, or reads a missing command as "".
    const result = spawnInput(input);
    expect(result.status).toBe(status);
    expect(result.stdout).toBe("");
    if (status === 2) {
      // Kills printing the error as a value (`SyntaxError: ...`) instead of through errorForLog.
      expect(result.stderr).toBe(`Blocked by .claude/hooks/guard-git.mjs: guard-git failed, so this git command is blocked: ${reported(input)}\n`);
    } else expect(result.stderr).toBe("");
  });

  it("decide passes the command to the checker", async () => {
    // Kills decide reading another field.
    const { decide } = await load();
    expect(decide(JSON.stringify({ tool_input: { command: "git x" } }), (c) => `saw ${c}`)).toBe("saw git x");
  });

  it("blocks every git command when it can't load repo-guard", () => {
    // Kills a hook that, without repo-guard's rule, allows git commands (or fails to start, exiting 1).
    const dir = tempDir("guard-git-");
    mkdirSync(join(dir, ".claude", "hooks"), { recursive: true });
    const script = join(dir, ".claude", "hooks", "guard-git.mjs");
    copyFileSync(hook, script);
    mkdirSync(join(dir, "scripts"));
    copyFileSync(join(root, "scripts", "cli.mjs"), join(dir, "scripts", "cli.mjs"));
    const git = spawnInput(JSON.stringify({ tool_input: { command: "git status" } }), { script });
    expect(git.status).toBe(2);
    const real = realpathSync(dir);
    expect(git.stderr).toBe(
      `Blocked by .claude/hooks/guard-git.mjs: guard-git failed, so this git command is blocked: ${escapeForLog(`Cannot find module '../../scripts/repo-guard.mjs' imported from ${join(real, ".claude", "hooks", "guard-git.mjs")}`)}\n`,
    );
    expect(spawnInput(JSON.stringify({ tool_input: { command: "ls" } }), { script })).toMatchObject(allowed);
  });
});

describe("[REPO-003] guard-git hook: the repository and worktrees a git command runs in", () => {
  const NO_HOOKS = `HEAD does not have .githooks/pre-commit and .githooks/reference-transaction as executable files, so ${HOOKS} would not run.`;
  const WHERE = `a git command that makes commits or moves a branch is not allowed where the hook can't tell which directory it runs in (after \`cd -\`, \`pushd\` or \`popd\`, a \`cd\` or \`git -C\` to a directory that doesn't exist yet or comes from a variable, a substitution or CDPATH, or a \`cd\` after it or in an input with a loop or a function): ${HOOKS} are checked in that directory's repository. Run the \`cd\` on its own first.`;
  const NEW_REPO = `a git command that makes commits or moves a branch is not allowed after \`git init\`, \`git clone\`, \`git submodule\` or \`git worktree\` in the same input: ${HOOKS} are checked in the repositories that exist before the input runs. Run that command on its own first.`;
  const GIT_DIR = `\`git --git-dir\`, \`--work-tree\` and \`--bare\` are not allowed on a git command that makes commits or moves a branch: they can run it where ${HOOKS} don't run.`;
  const inWorktree = (wt: string, why: string) => `in the worktree ${escapeForLog(wt)}, ${why}`;
  const missing = (wt: string) =>
    `the worktree ${escapeForLog(wt)} is missing, so the hook can't check ${HOOKS} there. Remove it with \`git worktree remove\` or \`git worktree prune\` first.`;
  const bare = (wt: string) => `the worktree ${escapeForLog(wt)} is a bare repository, so ${HOOKS} may not run there.`;
  const SCRIPTS = { "scripts/repo-guard.mjs": "a\n", "scripts/cli.mjs": "b\n" };

  /**
   * In a new directory: `main`, a repository whose first commit (tagged old) has no hooks and whose HEAD has them, with
   * an empty `sub/`; and `wt` beside it, a worktree of `main` at `at` unless that is null.
   */
  function setup(at: string | null = "old") {
    const parent = realpathSync(tempDir("guard-git-"));
    const main = join(parent, "main");
    mkdirSync(join(main, "sub"), { recursive: true });
    git(main, "init", "-q");
    git(main, "config", "core.hooksPath", ".githooks");
    writeFileSync(join(main, "notes.txt"), "x\n");
    git(main, "add", "-A");
    git(main, ...IDENTITY, "-c", "core.hooksPath=/dev/null", "commit", "-qm", "old");
    git(main, "tag", "old");
    for (const [f, text] of Object.entries({ ...HOOK_STUBS, ...SCRIPTS })) {
      mkdirSync(join(main, dirname(f)), { recursive: true });
      writeFileSync(join(main, f), text);
    }
    for (const h of GIT_HOOKS) chmodSync(join(main, ".githooks", h), 0o755);
    git(main, "add", "-A");
    git(main, ...IDENTITY, "-c", "core.hooksPath=/dev/null", "commit", "-qm", "hooks");
    const wt = join(parent, "wt");
    if (at !== null) git(main, "-c", "core.hooksPath=/dev/null", "worktree", "add", "-q", "--detach", wt, at);
    return { parent, main, wt };
  }

  /** Runs the Claude hook on `command` with CLAUDE_PROJECT_DIR `project`, the input's cwd `cwd` when given, and `extra` in its environment. */
  function run(command: string, project: string, { cwd, extra = {} }: { cwd?: string; extra?: Record<string, string> } = {}) {
    const input = JSON.stringify({ tool_input: { command }, ...(cwd === undefined ? {} : { cwd }) });
    return spawnSync(process.execPath, ["--no-env-file", hook], { env: testEnv({ CLAUDE_PROJECT_DIR: project, ...extra }), input, encoding: "utf8" });
  }

  it.each<[string, boolean]>([
    ["git commit -m x", false], // kills checking only the worktree the command runs in
    ["git branch -f y HEAD", false],
    ["cd ../wt && git commit -m x", true], // kills ignoring cd
    ["cd WT && git commit -m x", true],
    ["cd -P ../wt && git commit -m x", true], // kills reading cd's option as its directory
    ["cd -- ../wt && git commit -m x", true],
    ["builtin cd ../wt; git commit -m x", true], // kills ignoring cd after a wrapper
    ["cd .. && cd wt && git commit -m x", true], // kills resolving a cd from the first directory only
    ["git -C ../wt commit -m x", true], // kills ignoring git -C
    ["git -C .. -C wt commit -m x", true], // kills reading only the last -C
    ["cd .. && git -C wt commit -m x", true], // kills resolving -C from the first directory only
    ["git -C ../wt commit -m \"$(cat msg)\"", true], // a substitution after the subcommand doesn't hide the directory
    ["../wt && git commit -m x", true], // kills ignoring zsh's AUTO_CD, where a directory alone is a cd
    ['git 2>"$(echo log)" commit -m x', false], // kills reading a substitution in a redirection as a word of the command
  ])("checks every worktree, the one %j runs in first, against its own HEAD", (command, there) => {
    // The worktree at the commit before the hooks runs none, so a commit in it could add raw/.
    const { main, wt } = setup();
    expect(run(command.replace("WT", wt), main)).toMatchObject(blocked(there ? NO_HOOKS : inWorktree(wt, NO_HOOKS)));
  });

  it("checks the directory the input says the command runs in", () => {
    // Kills checking CLAUDE_PROJECT_DIR when Claude Code's input names the shell's directory.
    const { main, wt } = setup();
    expect(run("git commit -m x", main, { cwd: wt })).toMatchObject(blocked(NO_HOOKS));
    expect(run("git commit -m x", wt, { cwd: main })).toMatchObject(blocked(inWorktree(wt, NO_HOOKS)));
  });

  it("reports the worktree the command runs in before the others", () => {
    // Kills checking the worktrees in git's order, which starts with the main one.
    const { main, wt } = setup();
    writeFileSync(join(main, "scripts/repo-guard.mjs"), "x\n");
    expect(run("git commit -m x", wt)).toMatchObject(blocked(NO_HOOKS));
  });

  it.each(["git commit -m x", "cd ../wt && git commit -m x", "git -C ../wt switch -c y", "cd sub && git commit -m x", "cd ./sub && git commit -m x", "(cd sub && ls) && git commit -m x"])(
    "allows %j while every worktree runs the hooks",
    (command) => {
      // Kills blocking every command when a worktree exists.
      const { main } = setup("HEAD");
      expect(run(command, main)).toMatchObject(allowed);
    },
  );

  it.each<[string, Record<string, string>]>([
    ["cd ~/wt && git commit -m x", {}], // kills reading ~ as a directory named ~
    ["git -C ~/wt commit -m x", {}],
    ["cd && cd wt && git commit -m x", {}], // kills reading a bare cd as staying put
  ])("expands ~ and a bare cd to HOME: %j", (command, extra) => {
    const { parent, main } = setup();
    expect(run(command, main, { extra: { HOME: parent, ...extra } })).toMatchObject(blocked(NO_HOOKS));
  });

  it.each([
    "cd - && git commit -m x",
    "cd +1 && git commit -m x",
    'cd "$d" && git commit -m x',
    "cd $(echo sub) && git commit -m x",
    'cd "$(echo sub)" && git commit -m x',
    "cd `echo sub` && git commit -m x",
    "cd $(echo ../wt) -P . && git commit -m x", // the substitution, read as part of -P, can be the directory
    "cd s* && git commit -m x",
    "cd ~nobody && git commit -m x",
    "cd sub other && git commit -m x",
    "cd && git commit -m x", // HOME is unset
    "pushd sub && git commit -m x",
    "pushd && git commit -m x",
    "popd; git commit -m x",
    "echo \"$CDPATH\"; cd sub && git commit -m x",
    "git commit -m x; cd sub",
    "git commit -m x || cd sub",
    "f() { git commit -m x; }; cd sub; f",
    "while false; do cd sub; done; git commit -m x",
    "while cd sub; do git commit -m x; done",
    'git -C "$d" commit -m x',
    "git -C $(echo sub) commit -m x",
    "git -C `echo sub` commit -m x",
    'git -C "$(echo sub)" commit -m x',
    "git -C s* commit -m x",
    "git $(echo -C sub) commit -m x", // a substitution that is a whole word marks the word after it
    "cp -R . ../copy && git -C ../copy commit -m x", // a directory that doesn't exist yet can be another repository
  ])("blocks %j: the hook can't tell the directory", (command) => {
    // Kills checking the repository the command starts in, which here runs the hooks.
    const { main } = setup(null);
    expect(run(command, main)).toMatchObject(blocked(WHERE));
  });

  it.each(['cd "$d" && git commit -m x', 'git -C "$d" commit -m x', "cd - && git commit -m x", "cd +1 && git commit -m x", "cd s* && git commit -m x", "git -C s* commit -m x", "cd ~nobody && git commit -m x", "cd ~- && git commit -m x"])("blocks %j when a directory has that name", (command) => {
    // Kills reading a variable, `cd -`, a stack entry, a glob or a user's home as the directory its word spells.
    const { main } = setup(null);
    for (const name of ["$d", "-", "+1", "s*", "~nobody", "~-"]) mkdirSync(join(main, name));
    expect(run(command, main)).toMatchObject(blocked(WHERE));
  });

  it.each(["f() { cd sub; }; cd ..; f; git commit -m x", "function f { cd sub; }; cd ..; f; git commit -m x"])("blocks %j: a function runs its cd where it is called", (command) => {
    // Kills following a function's cd where it is defined: here it runs from the parent, into a repository without the hooks.
    const { parent, main } = setup(null);
    mkdirSync(join(parent, "sub"));
    git(join(parent, "sub"), "init", "-q");
    expect(run(command, main)).toMatchObject(blocked(WHERE));
  });

  it.each(["popd; git commit -m x", "pushd; git commit -m x"])("blocks %j while HOME is set", (command) => {
    // Kills reading pushd or popd without a directory as `cd ~`: they go to a directory on the stack.
    const { main } = setup(null);
    expect(run(command, main, { extra: { HOME: main } })).toMatchObject(blocked(WHERE));
  });

  it("blocks a cd to a relative directory in an input that mentions CDPATH, unless it starts with .", () => {
    // Kills ignoring CDPATH, which a cd searches first. Setting it is refused on its own (a variable outside the allowlist), so the rows only mention it.
    const { main } = setup(null);
    expect(run('echo "$CDPATH"; cd sub && git commit -m x', main)).toMatchObject(blocked(WHERE));
    expect(run('echo "$CDPATH"; cd ./sub && git commit -m x', main)).toMatchObject(allowed);
  });

  it.each([
    "git worktree add -q --detach ../x old && git -C ../x commit -m x",
    "git clone -q . ../y && cd ../y && git commit -m x",
    "git init -q sub; cd sub && git commit -m x",
    "git submodule update --init; git commit -m x",
  ])("blocks %j: the input makes a repository the hook can't check first", (command) => {
    // Kills checking only the repositories that exist before the input runs.
    const { main } = setup(null);
    expect(run(command, main)).toMatchObject(blocked(NEW_REPO));
    expect(run("git worktree list && git commit -m x", main)).toMatchObject(allowed);
  });

  it("checks the directory the input starts in even when it is in no repository", () => {
    // Kills skipping the first directory like one a failed cd reaches: the hook can't tell it is outside every repository.
    const { parent } = setup(null);
    const result = run("git commit -m x", parent);
    expect(result.status).toBe(2);
    expect(result.stderr).toContain("core.hooksPath is not set");
  });

  it("resolves git -C from the directory a failed cd leaves the shell in", () => {
    // Kills resolving -C only from where every cd succeeds: if `cd sub` fails, ../other is a repository without the hooks.
    const { parent, main } = setup(null);
    mkdirSync(join(main, "other"));
    mkdirSync(join(parent, "other"));
    git(join(parent, "other"), "init", "-q");
    const result = run("cd sub; git -C ../other commit -m x", main);
    expect(result.status).toBe(2);
    expect(result.stderr).toContain("core.hooksPath is not set");
    // Kills skipping a repository git can't read, which also exits 128.
    writeFileSync(join(parent, "other/.git/config"), "[core\n");
    const broken = run("cd sub; git -C ../other commit -m x", main);
    expect(broken.status).toBe(2);
    expect(broken.stderr).toContain("could not read core.hooksPath");
  });

  it("skips a directory a failed cd leaves the shell in only when it is in no repository or doesn't exist", () => {
    // Kills checking main/main and the parent, which are reached only if `cd ..` or `cd main` fails; a commit there fails.
    const { main } = setup(null);
    expect(run("cd .. && cd main && git commit -m x", main)).toMatchObject(allowed);
    expect(run("cd nowhere; git commit -m x", main)).toMatchObject(blocked(WHERE));
  });

  it.each(['cd "$d"; git status', "cd -; git log", "pushd sub; git diff", "for d in a; do cd sub; done; git status", "f() { cd sub; }; git log", "while false; do echo; done; git commit -m x"])(
    "allows %j",
    (command) => {
      // Kills blocking a directory the hook can't tell when no command makes commits or moves a branch, or a loop without cd.
      const { main } = setup(null);
      expect(run(command, main)).toMatchObject(allowed);
    },
  );

  it.each(["git --git-dir=.git commit -m x", "git --git-dir .git branch -f y HEAD", "git --work-tree=. commit -m x", "git --work-tree . merge y", "git --bare update-ref refs/heads/y HEAD"])(
    "blocks %j",
    (command) => {
      // Kills checking the directory git starts in when an option points it at another repository or work tree.
      const { main } = setup(null);
      expect(run(command, main)).toMatchObject(blocked(GIT_DIR));
      expect(run(command.replace(/ (commit|branch|merge|update-ref) .*/, " log"), main)).toMatchObject(allowed);
    },
  );

  it.each(["git -C .git update-ref refs/heads/y HEAD", "git -C .git/refs branch -f y HEAD"])("blocks %j outside a work tree", (command) => {
    // Kills allowing a command in a git directory, where relative hooks paths resolve inside .git, or outside any repository.
    const { main } = setup(null);
    const result = run(command, main);
    expect(result.status).toBe(2);
    expect(result.stderr).toMatch(/^Blocked by \.claude\/hooks\/guard-git\.mjs: could not find the work tree of "[^"]+" \(git exited 128: .*\), so the git hooks in \.githooks\/ that refuse PDFs and raw\/ output may not run\.\n$/);
  });

  it.each<[string, (main: string, wt: string) => string]>([
    ["missing", (_main, wt) => (rmSync(wt, { recursive: true }), missing(wt))],
    ["missing and locked", (main, wt) => (git(main, "worktree", "lock", wt), rmSync(wt, { recursive: true }), missing(wt))],
    ["prunable, its .git file removed", (_main, wt) => (rmSync(join(wt, ".git")), missing(wt))],
    [
      "set to other hooks by its own config",
      (main, wt) => {
        git(main, "config", "extensions.worktreeConfig", "true");
        git(wt, "config", "--worktree", "core.hooksPath", "hooks");
        return inWorktree(wt, `core.hooksPath is "hooks", not ".githooks", ${SETUP}`);
      },
    ],
    ["with repo-guard edited", (_main, wt) => (writeFileSync(join(wt, "scripts/repo-guard.mjs"), "x\n"), inWorktree(wt, DIFFER))],
  ])("blocks a commit in the main worktree while another is %s", (_name, change) => {
    // Kills skipping a worktree the hook can't read, and reading core.hooksPath once for all worktrees.
    const { main, wt } = setup("HEAD");
    const why = change(main, wt);
    expect(run("git commit -m x", main)).toMatchObject(blocked(why));
  });

  it("blocks a commit in a worktree of a bare repository", () => {
    // Kills skipping a bare entry, whose branch moves run hooks from its git directory.
    const { parent, main } = setup(null);
    const repository = join(parent, "bare.git");
    git(parent, "clone", "-q", "--bare", main, repository);
    git(repository, "config", "core.hooksPath", ".githooks");
    git(repository, "-c", "core.hooksPath=/dev/null", "worktree", "add", "-q", "--detach", join(parent, "bw"), "HEAD");
    expect(run("git commit -m x", join(parent, "bw"))).toMatchObject(blocked(bare(repository)));
  });

  it.each<[string, (dir: string) => void]>([
    ["committed without the executable bit", (dir) => (git(dir, "update-index", "--chmod=-x", ".githooks/pre-commit"), git(dir, ...IDENTITY, "commit", "-qm", "y"), chmodSync(join(dir, ".githooks/pre-commit"), 0o644))],
    ["without reference-transaction", (dir) => (git(dir, "rm", "-q", ".githooks/reference-transaction"), git(dir, ...IDENTITY, "-c", "core.hooksPath=/dev/null", "commit", "-qm", "y"))],
  ])("blocks a commit while HEAD has a hook %s", (_name, change) => {
    // Kills accepting any HEAD whose files match the disk: git runs no hook HEAD lacks or doesn't mark executable.
    const { main } = setup(null);
    git(main, "config", "core.hooksPath", "/dev/null");
    change(main);
    git(main, "config", "core.hooksPath", ".githooks");
    expect(run("git commit -m x", main)).toMatchObject(blocked(NO_HOOKS));
  });

  it.each<[string, (dir: string, hook: string) => void]>([
    ["made not executable while core.fileMode is false", (dir, h) => (git(dir, "config", "core.fileMode", "false"), chmodSync(join(dir, h), 0o644))],
    [
      "replaced by a symlink to a copy that is not executable, while core.symlinks is false",
      (dir, h) => {
        git(dir, "config", "core.symlinks", "false");
        copyFileSync(join(dir, h), join(dir, "copy"));
        chmodSync(join(dir, "copy"), 0o644);
        rmSync(join(dir, h));
        symlinkSync("../copy", join(dir, h));
      },
    ],
  ])("blocks a commit with a hook %s", (_name, change) => {
    // Kills trusting git status for modes: it honors core.fileMode and core.symlinks.
    for (const h of GIT_HOOKS) {
      const { main } = setup(null);
      change(main, `.githooks/${h}`);
      expect(run("git commit -m x", main)).toMatchObject(blocked(DIFFER));
    }
  });

  it.each<[string, (dir: string) => void]>([
    [
      "a symlink in HEAD replaced by a file with its target as content, while core.symlinks is false",
      (dir) => {
        const file = join(dir, "scripts/cli.mjs");
        rmSync(file);
        symlinkSync("repo-guard.mjs", file);
        git(dir, "add", "-A");
        git(dir, ...IDENTITY, "-c", "core.hooksPath=/dev/null", "commit", "-qm", "y");
        git(dir, "config", "core.symlinks", "false");
        rmSync(file);
        writeFileSync(file, "repo-guard.mjs");
      },
    ],
    ["a file made executable while core.fileMode is false", (dir) => (git(dir, "config", "core.fileMode", "false"), chmodSync(join(dir, "scripts/cli.mjs"), 0o755))],
  ])("blocks a commit with %s", (_name, change) => {
    // Kills comparing only the hooks' modes: every guarded file's type and executable bit must match HEAD.
    const { main } = setup(null);
    change(main);
    expect(run("git commit -m x", main)).toMatchObject(blocked(DIFFER));
  });
});

describe("[REPO-003] the git hooks", () => {
  const identity = { GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };

  function sh(cwd: string, script: string) {
    return spawnSync("sh", ["-c", script], { cwd, env: testEnv(identity), encoding: "utf8" });
  }
  const commit = (cwd: string) => sh(cwd, "git commit -q -m x");
  const commits = (dir: string) => spawnSync("git", ["rev-list", "--count", "HEAD"], { cwd: dir, env: testEnv(), encoding: "utf8" }).stdout;

  /** A repository that ignores PDFs and raw/, runs .githooks/pre-commit, and has one commit holding notes.txt. */
  function guarded(): string {
    const dir = repo(".githooks");
    for (const d of ["scripts", ".githooks", "sub/raw"]) mkdirSync(join(dir, d), { recursive: true });
    for (const f of ["scripts/repo-guard.mjs", "scripts/cli.mjs", ...GIT_HOOKS.map((h) => `.githooks/${h}`)]) {
      copyFileSync(join(root, f), join(dir, f));
      chmodSync(join(dir, f), statSync(join(root, f)).mode);
    }
    writeFileSync(join(dir, ".gitignore"), "*.pdf\nraw/\n");
    writeFileSync(join(dir, "notes.txt"), "same text\n".repeat(20));
    for (const f of ["x.pdf", "sub/x.pdf", "sub/raw/y.json"]) writeFileSync(join(dir, f), "");
    git(dir, "add", ".");
    expect(commit(dir)).toMatchObject({ status: 0 });
    return dir;
  }

  it.each(GIT_HOOKS)("%s is a POSIX sh script, executable, in ASCII", (name) => {
    const file = join(root, ".githooks", name);
    const text = readFileSync(file, "utf8");
    expect(text.startsWith("#!/bin/sh\n")).toBe(true);
    expect(/^[\t\n\x20-\x7e]*$/.test(text)).toBe(true);
    expect(statSync(file).mode & 0o111).toBe(0o111);
    const ls = spawnSync("git", ["ls-files", "-s", "--", `.githooks/${name}`], { cwd: root, env: testEnv(), encoding: "utf8" });
    expect(ls.stdout).toMatch(/^100755 /);
  });

  it("[REPO-003] the githooks run repo-guard with Bun from an empty external config", () => {
    const pre = readFileSync(join(root, ".githooks/pre-commit"), "utf8");
    const ref = readFileSync(join(root, ".githooks/reference-transaction"), "utf8");
    const run = 'env -u BUN_OPTIONS -u BUN_INSPECT -u BUN_INSPECT_PRELOAD -u BUN_INSPECT_CONNECT_TO bun --no-env-file --config="$config" --tsconfig-override="$config" ./scripts/repo-guard.mjs';
    expect(pre.split("\n")).toContain(`${run} --staged`);
    expect(ref.split("\n").map((l) => l.trim())).toContain(`if ! out=$(${run} --commits "$new" --not --branches </dev/null 2>&1); then`);
    for (const text of [pre, ref]) {
      expect(text).toContain("config=$(mktemp)");
      expect(text).toContain("trap 'rm -f \"$config\"' EXIT");
      expect(text).not.toMatch(/\bnode\b/);
    }
  });

  it.each(TSCONFIGS)("[REPO-003] the pre-commit hook's verdict ignores a planted bunfig.toml, .env, BUN_OPTIONS, BUN_INSPECT_PRELOAD and %s paths mapping", (tsconfig) => {
    const dir = guarded();
    const preload = inspectPreload(tempDir("guard-git-preload-"));
    plantBunConfig(dir, tsconfig);
    expect(sh(dir, "git add -f x.pdf")).toMatchObject({ status: 0 });
    const result = spawnSync("sh", ["-c", "git commit -q -m x"], { cwd: dir, env: testEnv({ ...identity, BUN_OPTIONS: PLANTED_OPTIONS, ...preload.env }), encoding: "utf8" });
    expect(result.status).not.toBe(0);
    expect(result.stderr).toBe('ERROR forbidden file is staged: "x.pdf"\n');
    expect(existsSync(join(dir, "planted"))).toBe(false);
    expect(preload.ran()).toEqual([]);
    expect(commits(dir)).toBe("1\n");
  });

  it("[REPO-003] the githooks fail when scripts/repo-guard.mjs is missing, even with a package script of that name", () => {
    // Kills a bare scripts/repo-guard.mjs: Bun runs a package.json script of that name when the file is missing.
    const dir = guarded();
    rmSync(join(dir, "scripts", "repo-guard.mjs"));
    writeFileSync(join(dir, "package.json"), JSON.stringify({ scripts: { "scripts/repo-guard.mjs": "echo FAKE-PASS" } }));
    const before = commits(dir);
    writeFileSync(join(dir, "y.txt"), "y\n");
    expect(sh(dir, "git add y.txt")).toMatchObject({ status: 0 });
    const pre = commit(dir);
    expect(pre.status).not.toBe(0);
    expect(pre.stderr).toContain("Module not found");
    expect(`${pre.stdout}${pre.stderr}`).not.toContain("FAKE-PASS");
    expect(commits(dir)).toBe(before);
    const ref = sh(dir, "git branch side");
    expect(ref.status).not.toBe(0);
    expect(ref.stderr).toContain("Module not found");
    expect(`${ref.stdout}${ref.stderr}`).not.toContain("FAKE-PASS");
    expect(spawnSync("git", ["rev-parse", "--verify", "-q", "refs/heads/side"], { cwd: dir, env: testEnv(), encoding: "utf8" }).status).not.toBe(0);
  });

  it.each<[string, string, string, string?]>([
    ["git update-index --add", "git update-index --add x.pdf", "x.pdf"],
    ["xargs git add -f", "echo x.pdf | xargs git add -f", "x.pdf"],
    ["an alias", "git -c alias.a='add -f' a x.pdf", "x.pdf"],
    ["git add -f in another directory", "git add -f raw/y.json", "sub/raw/y.json", "sub"],
    ["git add -f with a path from another directory", "git add -f ../x.pdf", "x.pdf", "sub"],
    ["git mv into a PDF", "git mv notes.txt book.pdf", "book.pdf"],
  ])("refuses a commit of a forbidden path staged by %s", (_name, stage, path, sub = "") => {
    // Kills a hook that doesn't run repo-guard --staged, or doesn't fail the commit when it fails.
    const dir = guarded();
    const cwd = join(dir, sub);
    expect(sh(cwd, stage)).toMatchObject({ status: 0 });
    const result = commit(cwd);
    expect(result.status).not.toBe(0);
    expect(result.stderr).toBe(`ERROR forbidden file is staged: ${escapeForLog(path)}\n`);
    expect(commits(dir)).toBe("1\n");
  });

  it("allows a commit of allowed files, from the top level or another directory", () => {
    // git runs the hook from the top level; run directly from sub/, it kills dropping the hook's own cd there, which
    // would leave repo-guard looking for scripts/ in sub/.
    const dir = guarded();
    expect(sh(join(dir, "sub"), "../.githooks/pre-commit")).toMatchObject({ status: 0, stdout: "repo-guard: ok\n" });
    writeFileSync(join(dir, "sub", "more.txt"), "x");
    expect(sh(join(dir, "sub"), "git add more.txt && git commit -q -m y")).toMatchObject({ status: 0 });
    writeFileSync(join(dir, "top.txt"), "x");
    expect(sh(dir, "git add top.txt && git commit -q -m z")).toMatchObject({ status: 0 });
    expect(commits(dir)).toBe("3\n");
  });
});

describe("[REPO-003] the reference-transaction hook", () => {
  const identity = { GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.com", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.com" };
  const sh = (cwd: string, script: string) => spawnSync("sh", ["-c", script], { cwd, env: testEnv(identity), encoding: "utf8" });
  const run = (cwd: string, script: string) => expect(sh(cwd, script)).toMatchObject({ status: 0 });
  const head = (dir: string) => spawnSync("git", ["rev-parse", "HEAD"], { cwd: dir, env: testEnv(), encoding: "utf8" }).stdout;
  /** Every path any commit on a branch adds. */
  const onBranches = (dir: string) =>
    spawnSync("git", ["log", "--branches", "--name-only", "--format="], { cwd: dir, env: testEnv(), encoding: "utf8" }).stdout;
  const sha = (text: string) => text.replace(/[0-9a-f]{40}/g, "<sha>");
  const BAD = 'ERROR forbidden file in commit <sha>: "x.pdf"\n';
  const ABORTED = "in 'prepared' phase, update aborted by the reference-transaction hook";

  /** A repository running both hooks from .githooks/, with one commit holding them, notes.txt and a .gitignore. */
  function guarded(): string {
    const dir = repo(".githooks");
    for (const d of ["scripts", ".githooks"]) mkdirSync(join(dir, d), { recursive: true });
    for (const f of ["scripts/repo-guard.mjs", "scripts/cli.mjs", ...GIT_HOOKS.map((h) => `.githooks/${h}`)]) {
      copyFileSync(join(root, f), join(dir, f));
      chmodSync(join(dir, f), statSync(join(root, f)).mode);
    }
    writeFileSync(join(dir, ".gitignore"), "*.pdf\nraw/\n");
    writeFileSync(join(dir, "notes.txt"), "a\n");
    run(dir, "git add . && git commit -q -m base && git branch -M main");
    return dir;
  }

  /** Stashes a commit adding x.pdf (stash makes commits without the pre-commit hook) and tags it as `bad`. */
  function stashBad(dir: string): void {
    run(dir, "echo x > x.pdf && git add -f x.pdf && git stash -q && git -c tag.gpgSign=false tag bad 'stash@{0}^2'");
  }

  const B = "echo b >> notes.txt && git commit -qam b";
  const ABORT = `fatal: ${ABORTED}\n`;
  const EXPECTED: Record<string, string> = {
    "git reset --hard": `${BAD}${ABORT}`,
    "git cherry-pick, fast-forward": `${BAD}${ABORT}`,
    "git cherry-pick onto another commit": `repo-guard: ok\n${BAD}${ABORT}`,
    "git merge, fast-forward": `${BAD}${ABORT}`,
    "git merge": `repo-guard: ok\n${BAD}${BAD}${ABORT}`,
    "git rebase": `repo-guard: ok\n${BAD}${ABORT}`,
    "git am": `${BAD}${ABORT}`,
    "git branch": `${BAD}${ABORT}`,
    "git checkout --detach": `${BAD}${ABORT}`,
    "git update-ref": `${BAD}${ABORT}`,
  };

  it.each<[string, string]>([
    ["git reset --hard", "git reset -q --hard bad"],
    ["git cherry-pick, fast-forward", "git cherry-pick --ff bad"],
    ["git cherry-pick onto another commit", `${B} && git cherry-pick bad`],
    ["git merge, fast-forward", "git merge -q bad"],
    ["git merge", `${B} && git merge -q --no-edit bad`],
    ["git rebase", `${B} && GIT_SEQUENCE_EDITOR="echo pick $(git rev-parse bad) >>" git rebase -q -i HEAD~1`],
    ["git am", "git format-patch -q -1 --stdout bad > ../p.mbox && git am -q ../p.mbox"],
    ["git branch", "git branch side bad"],
    ["git checkout --detach", "git checkout -q --detach bad"],
    ["git update-ref", "git update-ref refs/heads/side bad"],
  ])("refuses %s to a commit that adds a PDF, leaving every branch without it", (name, script) => {
    // Kills a hook that doesn't run repo-guard --commits for a branch or HEAD update, or doesn't fail when it does.
    // The commit is on the tag bad, so each row also kills trusting tags (--not --tags).
    const dir = guarded();
    stashBad(dir);
    const before = head(dir);
    const result = sh(dir, script);
    expect(result.status).not.toBe(0);
    expect(sha(result.stderr)).toBe(EXPECTED[name]);
    expect(onBranches(dir)).not.toContain("x.pdf");
    if (name === "git reset --hard" || name === "git branch") expect(head(dir)).toBe(before);
  });

  it.each(TSCONFIGS)("[REPO-003] the reference-transaction hook's verdict ignores a planted bunfig.toml, .env, BUN_OPTIONS, BUN_INSPECT_PRELOAD and %s paths mapping", (tsconfig) => {
    const dir = guarded();
    const preload = inspectPreload(tempDir("guard-git-preload-"));
    stashBad(dir);
    plantBunConfig(dir, tsconfig);
    const before = head(dir);
    const result = spawnSync("sh", ["-c", "git reset -q --hard bad"], { cwd: dir, env: testEnv({ ...identity, BUN_OPTIONS: PLANTED_OPTIONS, ...preload.env }), encoding: "utf8" });
    expect(result.status).not.toBe(0);
    expect(sha(result.stderr)).toBe(`${BAD}fatal: ${ABORTED}\n`);
    expect(existsSync(join(dir, "planted"))).toBe(false);
    expect(preload.ran()).toEqual([]);
    expect(head(dir)).toBe(before);
  });

  it("refuses git reset --hard to a commit that adds a PDF hidden by a replace ref", () => {
    // `git replace` moves no branch, so the hook doesn't check it; kills repo-guard reading the replacement instead.
    const dir = guarded();
    stashBad(dir);
    run(dir, "git replace bad HEAD");
    const before = head(dir);
    const result = sh(dir, "git reset -q --hard bad");
    expect(result.status).not.toBe(0);
    expect(sha(result.stderr)).toBe(`${BAD}fatal: ${ABORTED}\n`);
    expect(head(dir)).toBe(before);
  });

  it("refuses git revert of a commit that removed a PDF, and git commit --amend --no-verify that adds one", () => {
    // revert and --amend --no-verify run no pre-commit hook; kills a hook that ignores commits made on HEAD itself.
    // The history before the hooks ran is made with them off.
    const dir = guarded();
    run(dir, "echo x > x.pdf && git add -f x.pdf && git -c core.hooksPath=/dev/null commit -qm add && git -c core.hooksPath=/dev/null rm -q x.pdf && git -c core.hooksPath=/dev/null commit -qm rm");
    const before = head(dir);
    const revert = sh(dir, "git revert --no-edit HEAD");
    expect(revert.status).not.toBe(0);
    expect(sha(revert.stderr)).toBe(`${BAD}fatal: ${ABORTED}\n`);
    expect(head(dir)).toBe(before);
    run(dir, "git reset -q --hard && echo y > y.pdf && git add -f y.pdf");
    const amend = sh(dir, "git commit -q --amend --no-edit --no-verify");
    expect(amend.status).not.toBe(0);
    expect(sha(amend.stderr)).toBe(`${BAD.replace("x.pdf", "y.pdf")}fatal: ${ABORTED}\n`);
    expect(head(dir)).toBe(before);
  });

  it("allows stash, fetch, checkout -b, branch -d, commits, merges and resets of allowed files", () => {
    // Kills a hook that refuses deletions, symbolic refs, refs/stash or refs/remotes/*, or every update.
    const dir = guarded();
    const upstream = guarded();
    run(upstream, "echo y > y.pdf && git add -f y.pdf && git stash -q && git -c tag.gpgSign=false tag bad 'stash@{0}^2'");
    run(dir, `git remote add up ${JSON.stringify(upstream)} && git fetch -q up 'refs/tags/*:refs/remotes/up/tags/*' main`);
    run(dir, "echo x > x.pdf && git add -f x.pdf && git stash -q && git stash pop -q && git reset -q --hard");
    run(dir, `git checkout -q -b topic && ${B} && git checkout -q main && git merge -q --no-ff --no-edit topic && git branch -q -d topic`);
    run(dir, "git reset -q --hard HEAD~1 && git switch -q -c other && git checkout -q main");
    expect(sh(dir, "git merge -q up/tags/bad")).toMatchObject({ status: 128 });
    expect(onBranches(dir)).not.toMatch(/\.pdf/);
  });
});

describe("[REPO-003] scripts/setup-claude.sh", () => {
  it("sets core.hooksPath to .githooks in the clone it belongs to", () => {
    // Kills dropping the git config line, or running it in the current directory instead of the clone.
    const dir = repo();
    mkdirSync(join(dir, "scripts"));
    copyFileSync(join(root, "scripts", "setup-claude.sh"), join(dir, "scripts", "setup-claude.sh"));
    const stubs = tempDir("guard-git-stubs-");
    for (const name of ["claude", "typescript-language-server", "npm"]) {
      writeFileSync(join(stubs, name), "#!/bin/sh\nexit 0\n");
      chmodSync(join(stubs, name), 0o755);
    }
    const elsewhere = repo();
    const result = spawnSync("bash", [join(dir, "scripts", "setup-claude.sh")], {
      cwd: elsewhere,
      env: testEnv({ PATH: `${stubs}${delimiter}${process.env["PATH"]}` }),
      encoding: "utf8",
    });
    expect(result.status).toBe(0);
    const get = (cwd: string) => spawnSync("git", ["config", "--get", "core.hooksPath"], { cwd, env: testEnv(), encoding: "utf8" }).stdout;
    expect(get(dir)).toBe(".githooks\n");
    expect(get(elsewhere)).toBe("");
  });
});
