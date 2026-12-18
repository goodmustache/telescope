import type * as ruleset from "@telescope/ruleset";
import { describe, expect, expectTypeOf, it } from "vitest";
import {
  type AddedRelease,
  type AddReason,
  CharacterFileError,
  choiceKey,
  compareStrings,
  MULTI_LINE_DETAILS,
  type Problem,
  type ReleasePin,
  SINGLE_LINE_DETAILS,
} from "./types.ts";

describe("ruleset types", () => {
  it("[CHAR-002] pins and added releases are assignable both ways with @telescope/ruleset's", () => {
    expectTypeOf<ReleasePin>().toEqualTypeOf<ruleset.ReleasePin>();
    expectTypeOf<AddReason>().toEqualTypeOf<ruleset.AddReason>();
    expectTypeOf<AddedRelease>().toEqualTypeOf<ruleset.AddedRelease>();
  });
});

describe("choiceKey", () => {
  it.each([
    [{ slot: "a.b/c", level: 0, picks: [] }, "a.b/c@0"],
    [
      { slot: "a.b/c", level: 0, via: "character/x@2", picks: [] },
      "character/x@2>a.b/c@0",
    ],
  ])("[CHAR-003] the key of %o is %s", (choice, key) => {
    expect(choiceKey(choice)).toBe(key);
  });
});

describe("compareStrings", () => {
  it("[CHAR-010] compares by UTF-16 code unit", () => {
    expect(compareStrings("\u{1F600}", "\uFFFF")).toBe(-1);
    expect(compareStrings("B", "a")).toBe(-1);
    expect(compareStrings("a", "a")).toBe(0);
    expect(compareStrings("b", "a")).toBe(1);
  });
});

describe("details keys", () => {
  it("[CHAR-006] lists the ten single-line and fourteen multi-line keys", () => {
    expect(SINGLE_LINE_DETAILS).toEqual([
      "player",
      "pronouns",
      "gender",
      "age",
      "height",
      "weight",
      "homeWorld",
      "portOfCall",
      "deity",
      "faction",
    ]);
    expect(MULTI_LINE_DETAILS).toEqual([
      "appearance",
      "personality",
      "attitude",
      "likes",
      "dislikes",
      "catchphrases",
      "edicts",
      "anathema",
      "allies",
      "enemies",
      "backgroundNotes",
      "classNotes",
      "campaignNotes",
      "notes",
    ]);
  });
});

describe("CharacterFileError", () => {
  const TITLE = "invalid character file:";
  const many: Problem[] = Array.from({ length: 1000 }, (_, i) => ({
    path: `a[${i}]`,
    message: `m${i}`,
  }));
  const lines = many.map((p) => `${p.path}: ${p.message}`);

  it("[CHAR-008] keeps a copy of every problem", () => {
    const problems: Problem[] = [{ path: "", message: "first" }];
    const error = new CharacterFileError(problems);
    problems.push({ path: "x", message: "added later" });
    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe("CharacterFileError");
    expect(error.problems).toEqual([{ path: "", message: "first" }]);
    expect(error.message).toBe(`${TITLE}\nfirst`);
  });

  it("[CHAR-008] lists at most the first 1,000 problems in its message", () => {
    expect(new CharacterFileError(many).message).toBe(
      [TITLE, ...lines].join("\n"),
    );
    const more = new CharacterFileError([
      ...many,
      { path: "b", message: "last" },
    ]);
    expect(more.problems).toHaveLength(1001);
    expect(more.problems[1000]).toEqual({ path: "b", message: "last" });
    expect(more.message).toBe([TITLE, ...lines, "and 1 more"].join("\n"));
  });

  it("[CHAR-008] shows at most 1,000 characters of each problem", () => {
    const fits = "x".repeat(1000);
    const long = "y".repeat(2_000_000);
    const error = new CharacterFileError([
      { path: "", message: long },
      { path: "", message: fits },
    ]);
    expect(error.problems[0]?.message).toBe(long);
    expect(error.message).toBe(`${TITLE}\n${"y".repeat(1000)}…\n${fits}`);
  });

  it("[CHAR-008] never cuts a line inside a surrogate pair", () => {
    const split = new CharacterFileError([
      { path: "", message: `${"x".repeat(999)}\u{1F600}` },
    ]);
    expect(split.message).toBe(`${TITLE}\n${"x".repeat(999)}…`);
    const whole = new CharacterFileError([
      { path: "", message: `${"x".repeat(998)}\u{1F600}z` },
    ]);
    expect(whole.message).toBe(`${TITLE}\n${"x".repeat(998)}\u{1F600}…`);
  });

  it("[CHAR-008] escapes control characters, line separators and lone surrogates", () => {
    const error = new CharacterFileError([
      { path: "k", message: "a\nb\u2028c\u001bd\u2029e\ud800f\u0085g" },
    ]);
    expect(error.message).toBe(
      `${TITLE}\nk: a\\u000ab\\u2028c\\u001bd\\u2029e\\ud800f\\u0085g`,
    );
    expect(
      new CharacterFileError([{ path: "k", message: "\u{1F600}" }]).message,
    ).toBe(`${TITLE}\nk: \u{1F600}`);
  });
});
