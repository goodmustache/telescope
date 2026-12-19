// SPDX-License-Identifier: Apache-2.0
// Tests for docs/specs/release.md (RELEASE-017): the proxy, CA and host variables each network tool gets.
import { spawnSync } from "node:child_process";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { NETWORK_TEST_ENV, networkNames, testEnv } from "./helpers/env.ts";
import { root } from "./helpers/repo.ts";
import {
  bunEnv,
  curlEnv,
  ghEnv,
  gitEnv,
  NETWORK_NAMES,
} from "../scripts/network-env.mjs";

// Tests here start processes, which can take seconds on a slow CI runner.
vi.setConfig({ testTimeout: 30_000 });

const script = join(root, "scripts", "network-env.mjs");
const only = (names: readonly string[]) =>
  Object.fromEntries(names.map((n) => [n, NETWORK_TEST_ENV[n]]));

describe("network variables [RELEASE-017]", () => {
  it("[RELEASE-017] names, per tool, exactly the variables the spec lists, and the forwarding tests set them all", () => {
    for (const tool of ["gh", "git", "bun", "curl"] as const)
      expect(new Set(NETWORK_NAMES[tool])).toEqual(new Set(networkNames(tool)));
    expect(Object.keys(NETWORK_NAMES).sort()).toEqual([
      "bun",
      "curl",
      "gh",
      "git",
    ]);
    expect(new Set(Object.keys(NETWORK_TEST_ENV))).toEqual(
      new Set([...Object.values(NETWORK_NAMES).flat(), "SECRET"]),
    );
  });

  it.each([
    ["gh", ghEnv],
    ["git", gitEnv],
    ["bun", bunEnv],
    ["curl", curlEnv],
  ] as const)(
    "[RELEASE-017] gives %s exactly its own names that are set",
    (tool, pick) => {
      expect(pick(NETWORK_TEST_ENV)).toEqual(only(networkNames(tool)));
      expect(pick({ PATH: "/bin", SECRET: "s" })).toEqual({});
    },
  );

  it("[RELEASE-017] processNetworkEnv reads every name of every tool from this process, and nothing else", () => {
    const r = spawnSync(
      process.execPath,
      [
        "--no-env-file",
        "-e",
        `const m = await import(${JSON.stringify(script)}); console.log(JSON.stringify(m.processNetworkEnv()));`,
      ],
      { encoding: "utf8", env: testEnv(NETWORK_TEST_ENV) },
    );
    expect(r.stderr).toBe("");
    const names = new Set(Object.values(NETWORK_NAMES).flat());
    expect(new Set(Object.keys(JSON.parse(r.stdout)))).toEqual(names);
    expect(JSON.parse(r.stdout)).toEqual(only([...names]));
  });
});
