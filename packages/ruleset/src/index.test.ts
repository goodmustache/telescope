import { describe, expect, it } from "vitest";
import { PACKAGE } from "./index.ts";

describe("@telescope/ruleset", () => {
  it("exports its package name", () => {
    expect(PACKAGE).toBe("ruleset");
  });
});
