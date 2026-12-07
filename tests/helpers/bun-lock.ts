// SPDX-License-Identifier: Apache-2.0
// A reader for bun.lock, which is JSON with trailing commas.

export type BunLock = { packages: Record<string, string[]> };

/** The parsed `bun.lock` text. Each `packages` entry's `[0]` is `name@spec`; a nested entry's key is `parent/name`. */
export function parseBunLock(text: string): BunLock {
  return Function(`"use strict"; return (${text});`)() as BunLock;
}

/** The package name of a `packages` entry: its `[0]` up to the `@` that starts the spec. */
export function lockedName(entry: readonly string[]): string {
  const id = entry[0] ?? "";
  return id.slice(0, id.indexOf("@", 1));
}
