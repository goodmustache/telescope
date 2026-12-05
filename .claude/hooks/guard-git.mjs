#!/usr/bin/env node
// PreToolUse hook (Bash): blocks git operations that would commit source PDFs
// or raw extraction output. See LEGAL.md and CLAUDE.md.
// Exit code 2 blocks the tool call; stderr is shown to Claude.
import { execFileSync } from "node:child_process";
import { errorForLog, escapeForLog } from "../../scripts/cli.mjs";

const FORBIDDEN = [/\.pdf$/i, /(^|\/)raw\//];

function block(msg) {
  process.stderr.write(`Blocked by .claude/hooks/guard-git.mjs: ${msg}\n`);
  process.exit(2);
}

async function main() {
  let input = "";
  for await (const chunk of process.stdin) input += chunk;

  let command = "";
  try {
    command = JSON.parse(input)?.tool_input?.command ?? "";
  } catch {
    process.exit(0);
  }

  if (!/\bgit\b/.test(command)) process.exit(0);

  // Forced adds bypass .gitignore, which is our first line of defense.
  if (/\bgit\s+add\b[^;&|]*\s(-f|--force)\b/.test(command)) {
    block("`git add --force` is not allowed (it bypasses the PDF/raw ignore rules).");
  }

  // Explicitly adding a forbidden path.
  if (/\bgit\s+add\b/.test(command)) {
    const args = command.split(/\s+/);
    const bad = args.filter((a) => FORBIDDEN.some((re) => re.test(a.replace(/^["']|["']$/g, ""))));
    if (bad.length)
      block(
        `source PDFs / raw extraction output must never be committed: ${bad.map(escapeForLog).join(", ")}`,
      );
  }

  // Committing with forbidden files already staged.
  if (/\bgit\s+commit\b/.test(command)) {
    try {
      const env = { PATH: process.env.PATH, HOME: process.env.HOME };
      const staged = execFileSync("git", ["diff", "--cached", "--name-only"], {
        env,
        encoding: "utf8",
      })
        .split("\n")
        .filter(Boolean);
      const bad = staged.filter((f) => FORBIDDEN.some((re) => re.test(f)));
      if (bad.length)
        block(
          `staged files include forbidden paths: ${bad.map(escapeForLog).join(", ")}. Unstage them first.`,
        );
    } catch {
      // Not a git repo or git unavailable; nothing to check.
    }
  }
}

try {
  await main();
} catch (e) {
  block(errorForLog(e));
}
process.exit(0);
