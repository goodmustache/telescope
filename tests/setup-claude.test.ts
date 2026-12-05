import { spawnSync } from "node:child_process";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
  copyFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { testEnv } from "./helpers/env.ts";
import { root } from "./helpers/repo.ts";

const dirs: string[] = [];
afterAll(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

/**
 * A stub `claude` that prints `list.json` for `plugin list --json` and exits with `list-rc`,
 * and logs each `plugin install` and exits with `install-rc`.
 */
const CLAUDE_STUB = `#!/usr/bin/env bash
d=$(dirname "$0")
if [ "$#" -eq 3 ] && [ "$*" = "plugin list --json" ]; then cat "$d/list.json"; exit "$(cat "$d/list-rc")"; fi
if [ "$1" = plugin ] && [ "$2" = install ]; then shift 2; echo "$*" >> "$d/installs.log"; exit "$(cat "$d/install-rc")"; fi
exit 2
`;

/** Runs a copy of setup-claude.sh; `installed` is what `claude plugin list --json` prints (a string as is). */
function setup(installed: unknown, installRc = 0, listRc = 0) {
  const repo = mkdtempSync(join(tmpdir(), "setup-claude-"));
  const bin = mkdtempSync(join(tmpdir(), "setup-claude-bin-"));
  dirs.push(repo, bin);
  mkdirSync(join(repo, "scripts"));
  copyFileSync(join(root, "scripts/setup-claude.sh"), join(repo, "scripts/setup-claude.sh"));
  writeFileSync(join(bin, "claude"), CLAUDE_STUB);
  writeFileSync(join(bin, "typescript-language-server"), "#!/bin/sh\n");
  for (const f of ["claude", "typescript-language-server"]) chmodSync(join(bin, f), 0o755);
  writeFileSync(
    join(bin, "list.json"),
    typeof installed === "string" ? installed : JSON.stringify(installed),
  );
  writeFileSync(join(bin, "list-rc"), String(listRc));
  writeFileSync(join(bin, "install-rc"), String(installRc));
  writeFileSync(join(bin, "installs.log"), "");
  const res = spawnSync("bash", [join(repo, "scripts/setup-claude.sh")], {
    cwd: repo,
    encoding: "utf8",
    env: testEnv({ PATH: `${bin}:${process.env["PATH"]}` }),
  });
  const installs = readFileSync(join(bin, "installs.log"), "utf8").split("\n").filter(Boolean);
  return { res, installs };
}

const BOTH = [
  "superpowers@claude-plugins-official --scope project",
  "typescript-lsp@claude-plugins-official --scope project",
];

describe("setup-claude.sh", () => {
  it("skips a plugin installed for the user from another marketplace and installs the rest", () => {
    const { res, installs } = setup([
      { id: "superpowers@anthropic-plugin-directory", scope: "user" },
    ]);
    expect(res.status, res.stderr).toBe(0);
    expect(res.stdout).toContain(
      "superpowers is already installed for your user (superpowers@anthropic-plugin-directory); skipping.",
    );
    expect(installs).toEqual(["typescript-lsp@claude-plugins-official --scope project"]);
  });

  it("installs both plugins when neither is installed for the user", () => {
    const { res, installs } = setup([
      { id: "superpowers@claude-plugins-official", scope: "project" },
      { id: "superpowers-extra@claude-plugins-official", scope: "user" },
    ]);
    expect(res.status, res.stderr).toBe(0);
    expect(installs).toEqual(BOTH);
  });

  it.each([
    ["fails", "", 1],
    ["prints text that isn't JSON", "Installed plugins:", 0],
    ["prints JSON that isn't a list", "{}", 0],
  ])("installs both plugins when the plugin list %s", (_case, output, listRc) => {
    const { res, installs } = setup(output, 0, listRc);
    expect(res.status, res.stderr).toBe(0);
    expect(installs).toEqual(BOTH);
  });

  it("stops when an install fails", () => {
    const { res, installs } = setup([], 1);
    expect(res.status).not.toBe(0);
    expect(installs).toEqual(["superpowers@claude-plugins-official --scope project"]);
  });
});
