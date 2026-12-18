// SPDX-License-Identifier: Apache-2.0
/** The remote the check compares against when `--remote` is not given. */
export const DEFAULT_REMOTE: string;
/**
 * The problem with `guard-git/` in the repository at `cwd`, or undefined when it is the tree of a commit of `remote`
 * that a `v*` tag reaches, the one the newest `git-subtree-dir: guard-git` commit names. git gets only `PATH` and the
 * proxy and CA variables git reads (when set) from `env`, `GIT_NO_REPLACE_OBJECTS=1` and `GIT_TERMINAL_PROMPT=0`. Throws when git
 * fails.
 */
export function checkDrift(
  cwd: string,
  remote: string,
  env: NodeJS.ProcessEnv,
): string | undefined;
