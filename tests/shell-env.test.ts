// SPDX-License-Identifier: Apache-2.0
// Tests for docs/specs/release.md (RELEASE-016): the variables a shell script under scripts/ reads.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { root } from "./helpers/repo.ts";
import { shellScriptEnvReads } from "../guard-git/shell-env.mjs";

vi.setConfig({ testTimeout: 30_000 });

describe("environment reads of shell scripts [RELEASE-016]", () => {
  const shellScripts = readdirSync(join(root, "scripts")).filter((f) =>
    f.endsWith(".sh"),
  );

  it("[RELEASE-010] [RELEASE-016] every shell script is checked", () => {
    expect(shellScripts).toContain("setup-claude.sh");
  });

  it.each(shellScripts)(
    "[RELEASE-016] scripts/%s reads only the variables it may",
    (file) => {
      const allowed =
        file === "setup-claude.sh"
          ? ["BUN_INSTALL", "BUN_INSTALL_GLOBAL_DIR", "HOME", "PATH"]
          : [];
      expect(
        shellScriptEnvReads(readFileSync(join(root, "scripts", file), "utf8")),
      ).toEqual(allowed);
    },
  );
});
