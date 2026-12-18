import { describe, expect, it } from "vitest";
import { CatalogError, pinKey, SelectionError } from "./types.ts";

describe("pinKey", () => {
  it("[RULESET-003] identifies a pin as sourceId@releaseDate", () => {
    expect(pinKey({ sourceId: "core", releaseDate: "2030-01-02" })).toBe(
      "core@2030-01-02",
    );
  });
});

describe("errors", () => {
  it.each([
    ["[RULESET-001] CatalogError", CatalogError, "CatalogError"],
    ["[RULESET-006] SelectionError", SelectionError, "SelectionError"],
  ] as const)("%s lists its problems", (_title, ErrorClass, name) => {
    const problems = ["first problem", "second problem"];
    const error = new ErrorClass(problems);
    problems.push("added later");
    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe(name);
    expect(error.problems).toEqual(["first problem", "second problem"]);
    expect(error.message).toContain("first problem");
    expect(error.message).toContain("second problem");
  });

  it.each([
    ["[RULESET-001] CatalogError", CatalogError, "invalid catalog"],
    ["[RULESET-006] SelectionError", SelectionError, "invalid selection"],
  ] as const)(
    "%s keeps every problem, but limits its message",
    (_title, ErrorClass, title) => {
      const many = Array.from({ length: 1000 }, (_, i) => `problem ${i}`);
      expect(new ErrorClass(many).message).toBe(
        [`${title}:`, ...many].join("\n"),
      );
      const one = new ErrorClass([...many, "last"]);
      expect(one.message).toBe([`${title}:`, ...many, "and 1 more"].join("\n"));
      const more = new ErrorClass([...many, "left out", "last"]);
      expect(more.problems).toEqual([...many, "left out", "last"]);
      expect(more.message).toBe(
        [`${title}:`, ...many, "and 2 more"].join("\n"),
      );

      const fits = "x".repeat(1000);
      const long = "y".repeat(2_000_000);
      const error = new ErrorClass([long, fits, "short"]);
      expect(error.problems).toEqual([long, fits, "short"]);
      expect(error.message).toBe(
        `${title}:\n${"y".repeat(1000)}…\n${fits}\nshort`,
      );
    },
  );
});
