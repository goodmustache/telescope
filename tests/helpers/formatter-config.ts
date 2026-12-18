// SPDX-License-Identifier: Apache-2.0
// The formatter configuration `bun fmt` would read (REPO-005).
import { basename } from "node:path";

/** The config files `bun fmt` reads, wherever they sit. A Prettier, oxfmt or EditorConfig file would override Bun's formatting defaults (width 80, two-space indent), and a `.prettierignore` would change which files it formats. */
const CONFIG_FILE =
  /^(?:\.prettierrc(?:\..+)?|prettier\.config\..+|\.prettierignore|\.editorconfig|\.oxfmtrc(?:\..+)?|oxfmt\.config\..+)$/;
const FORMATTER_PACKAGE = /^(?:prettier(?:-.*)?|@prettier\/.*|oxfmt)$/;
const DEPENDENCY_FIELDS = [
  "dependencies",
  "devDependencies",
  "peerDependencies",
  "optionalDependencies",
];

/** Why `files` (tracked, repo-relative, without the subtree) hold formatter configuration: a config file at any depth, a `prettier` key in a `package.json`, or a formatter among its dependencies. `read` returns a file's text. */
export function formatterConfigProblems(
  files: string[],
  read: (file: string) => string,
): string[] {
  const out: string[] = [];
  for (const file of files) {
    const name = basename(file);
    if (CONFIG_FILE.test(name))
      out.push(`${file} is formatter configuration, which bun fmt reads`);
    if (name !== "package.json") continue;
    const manifest = JSON.parse(read(file)) as Record<string, unknown>;
    if ("prettier" in manifest) out.push(`${file} has a "prettier" key`);
    for (const field of DEPENDENCY_FIELDS) {
      const names = Object.keys(manifest[field] ?? {});
      for (const n of names.filter((n) => FORMATTER_PACKAGE.test(n)))
        out.push(`${file} ${field} lists ${n}`);
    }
  }
  return out;
}
