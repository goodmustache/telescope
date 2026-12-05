import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { escapeForLog } from "../../scripts/cli.mjs";
import { basePath } from "./base-path.ts";

describe("BASE_PATH", () => {
  it.each([
    [undefined, ""],
    ["", ""],
    ["/telescope", "/telescope"],
    ["/a", "/a"],
  ])("accepts %j as %j", (value, base) => {
    expect(basePath(value)).toBe(base);
  });

  it.each(["telescope", "/telescope/", "/", "//", "/a\n::error::x##[error]y"])(
    "[RELEASE-009] rejects %j, printed escaped",
    (value) => {
      expect(() => basePath(value)).toThrow(
        new Error(`BASE_PATH must start with "/" and not end with "/", got ${escapeForLog(value)}`),
      );
    },
  );

  it("[RELEASE-009] the Vite config takes its base path from basePath", () => {
    const config = readFileSync(join(import.meta.dirname, "vite.config.ts"), "utf8");
    expect(config).toContain("const base = basePath(process.env.BASE_PATH);\n");
  });
});
