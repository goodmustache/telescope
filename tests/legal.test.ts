import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { testEnv } from "./helpers/env.ts";
import { scannedFiles, trackedFiles } from "./helpers/repo.ts";

// Tests here start processes, which can take seconds on a slow CI runner.
vi.setConfig({ testTimeout: 30_000 });

const IMAGE = /\.(png|jpe?g|gif|webp|avif|svg|ico|bmp|tiff?|heic)$/i;

// Every image in the repository must be original project art. Add new files
// here only after confirming they are not Paizo artwork, logos or trade dress.
const ALLOWED_IMAGES = ["apps/web/static/favicon.svg"];

describe("artwork", () => {
  it("[LEGAL-004] the repository contains no image assets except our own icons", () => {
    const images = trackedFiles().filter((f) => IMAGE.test(f));
    expect(images).toEqual(ALLOWED_IMAGES);
  });

  it("[LEGAL-004] [RELEASE-010] the file lists are what git tracks (and, for the scans, what it would add), not what the working tree holds", () => {
    const dir = mkdtempSync(join(tmpdir(), "tracked-"));
    try {
      const git = (...args: string[]) =>
        execFileSync("git", args, {
          cwd: dir,
          env: testEnv(),
          encoding: "utf8",
        });
      git("init", "-q");
      mkdirSync(join(dir, "build"));
      writeFileSync(join(dir, ".gitignore"), "build/\ntests/ignored.ts\n");
      writeFileSync(join(dir, "tracked.png"), "");
      writeFileSync(join(dir, "untracked.png"), "");
      writeFileSync(join(dir, "build", "ignored.png"), "");
      git("add", ".gitignore", "tracked.png");
      expect(trackedFiles(dir)).toEqual([".gitignore", "tracked.png"]);
      mkdirSync(join(dir, "tests"));
      writeFileSync(join(dir, "tests", "tracked.ts"), "");
      writeFileSync(join(dir, "tests", "untracked.ts"), "");
      writeFileSync(join(dir, "tests", "ignored.ts"), "");
      git("add", "tests/tracked.ts");
      // The scans also read a file not yet added, so it is checked before CI sees it.
      expect(scannedFiles(dir)).toEqual([
        "tests/tracked.ts",
        "tests/untracked.ts",
      ]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
