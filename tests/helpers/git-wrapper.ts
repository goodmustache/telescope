// SPDX-License-Identifier: Apache-2.0
// A `git` to put first on PATH that records each call's argv and env names, then runs the real git (RELEASE-017).
import {
  accessSync,
  chmodSync,
  constants,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { delimiter, join } from "node:path";
import { tempDir } from "./temp.ts";

export interface GitCall {
  argv: string[];
  /** The env names git got, sorted, without the one macOS adds to every process. */
  env: string[];
  /** The values git got for the env names that start with `GIT_`. */
  values: Record<string, string>;
}

// Resolved before the wrapper's directory goes on PATH, where a bare `git` would find the wrapper again.
const realGit = (process.env["PATH"] ?? "")
  .split(delimiter)
  .map((d) => join(d, "git"))
  .find((p) => {
    try {
      accessSync(p, constants.X_OK);
      return true;
    } catch {
      return false;
    }
  });

/** A new directory (removed by `removeTempDirs`) holding the wrapper, and the calls it has recorded. */
export function gitWrapper(): { bin: string; calls: () => GitCall[] } {
  if (realGit === undefined) throw new Error("no git on PATH");
  const bin = tempDir("telescope-git-wrapper-");
  const log = join(bin, "git.log");
  writeFileSync(log, "");
  writeFileSync(
    join(bin, "git"),
    `#!${process.execPath} --no-env-file
const fs = require("node:fs");
const { spawnSync } = require("node:child_process");
const argv = process.argv.slice(2);
const env = Object.keys(process.env).filter((k) => k !== "__CF_USER_TEXT_ENCODING").sort();
const values = Object.fromEntries(env.filter((k) => k.startsWith("GIT_")).map((k) => [k, process.env[k]]));
fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify({ argv, env, values }) + "\\n");
const r = spawnSync(${JSON.stringify(realGit)}, argv, { stdio: "inherit" });
process.exit(r.status === null ? 1 : r.status);
`,
  );
  chmodSync(join(bin, "git"), 0o755);
  const calls = () =>
    readFileSync(log, "utf8")
      .split("\n")
      .filter((l) => l !== "")
      .map((l) => JSON.parse(l) as GitCall);
  return { bin, calls };
}
