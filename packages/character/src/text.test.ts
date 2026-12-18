import { describe, expect, it } from "vitest";
import { ENTITY_ID, SLUG } from "./schema.ts";
import {
  ALLOWED_FORMAT,
  checkText,
  FORMAT_CHARACTERS,
  parsePin,
  WHITE_SPACE,
} from "./text.ts";

const NAME = { max: 200, multiline: false };
const LORE = { max: 100, multiline: false };
const MULTI = { max: 5000, multiline: true };

const hex = (point: number): string =>
  point.toString(16).toUpperCase().padStart(4, "0");
const char = (point: number): string => String.fromCodePoint(point);

describe("checkText", () => {
  it.each([
    ["a plain name", "Kira"],
    ["an emoji ZWJ sequence", "\u{1F469}\u200D\u{1F680}"],
    [
      "a flag tag sequence",
      "\u{1F3F4}\u{E0067}\u{E0062}\u{E0065}\u{E006E}\u{E0067}\u{E007F}",
    ],
    [
      "Persian text with ZWNJ",
      "\u0645\u06CC\u200C\u062E\u0648\u0627\u0647\u0645",
    ],
    ["inner spaces", "Kira of the Vale"],
    ["an unassigned code point", "a\u{2FFFD}b"],
  ])("[CHAR-005] accepts %s", (_, text) => {
    expect(checkText(text, NAME)).toBeUndefined();
  });

  it.each([
    ["the empty string", "", "must not be empty"],
    ["a leading space", " Kira", "must not start or end with whitespace"],
    ["a trailing space", "Kira ", "must not start or end with whitespace"],
    ["U+0007", "a\u0007b", "must not contain U+0007 (a control character)"],
    ["U+007F", "a\u007Fb", "must not contain U+007F (a control character)"],
    ["U+0085", "a\u0085b", "must not contain U+0085 (a control character)"],
    ["a tab", "a\tb", "must not contain U+0009 (a control character)"],
    [
      "a lone high surrogate",
      "a\uD800b",
      "must not contain U+D800 (a lone surrogate)",
    ],
    [
      "a lone low surrogate",
      "a\uDC00b",
      "must not contain U+DC00 (a lone surrogate)",
    ],
    [
      "U+2028",
      "a\u2028b",
      "must not contain U+2028 (a line or paragraph separator)",
    ],
    [
      "U+2029",
      "a\u2029b",
      "must not contain U+2029 (a line or paragraph separator)",
    ],
    [
      "U+200B",
      "a\u200Bb",
      "must not contain U+200B (an invisible format character)",
    ],
    [
      "U+FEFF",
      "a\uFEFFb",
      "must not contain U+FEFF (an invisible format character)",
    ],
    [
      "U+13430 (Cf in Unicode 16.0)",
      "a\u{13430}b",
      "must not contain U+13430 (an invisible format character)",
    ],
    [
      "U+E0001",
      "a\u{E0001}b",
      "must not contain U+E0001 (an invisible format character)",
    ],
    ["U+FDD0", "a\uFDD0b", "must not contain U+FDD0 (a noncharacter)"],
    ["U+FDEF", "a\uFDEFb", "must not contain U+FDEF (a noncharacter)"],
    ["U+FFFE", "a\uFFFEb", "must not contain U+FFFE (a noncharacter)"],
    ["U+FFFF", "a\uFFFFb", "must not contain U+FFFF (a noncharacter)"],
    ["U+1FFFE", "a\u{1FFFE}b", "must not contain U+1FFFE (a noncharacter)"],
    ["U+10FFFF", "a\u{10FFFF}b", "must not contain U+10FFFF (a noncharacter)"],
    [
      "a line break in single-line text",
      "a\nb",
      "must not contain U+000A (a line break)",
    ],
    ["a number", 25, "must be a string (got 25)"],
    ["null", null, "must be a string (got null)"],
    ["a list", ["Kira"], "must be a string (got a list)"],
    ["an object", { name: "Kira" }, "must be a string (got an object)"],
  ])("[CHAR-005] rejects %s", (_, value, message) => {
    expect(checkText(value, NAME)).toBe(message);
  });

  it("[CHAR-005] reports the first bad code point", () => {
    expect(checkText("a\u0001\u2028", NAME)).toBe(
      "must not contain U+0001 (a control character)",
    );
  });

  it.each([
    ["U+FDCF", 0xfdcf],
    ["U+FDF0", 0xfdf0],
    ["U+FFFD", 0xfffd],
    ["U+1FFFD", 0x1fffd],
    ["U+10FFFD", 0x10fffd],
  ])("[CHAR-005] accepts %s beside the noncharacters", (_, point) => {
    expect(checkText(`a${char(point)}b`, NAME)).toBeUndefined();
  });

  it.each([
    [NAME, 200, "name"],
    [LORE, 100, "a lore topic"],
  ])("[CHAR-005] counts code points: at most %o", (opts, max) => {
    expect(checkText("a".repeat(max), opts)).toBeUndefined();
    expect(checkText("\u{1F600}".repeat(max), opts)).toBeUndefined();
    expect(checkText("a".repeat(max + 1), opts)).toBe(
      `must be at most ${max} code points (got ${max + 1})`,
    );
    expect(checkText("\u{1F600}".repeat(max + 1), opts)).toBe(
      `must be at most ${max} code points (got ${max + 1})`,
    );
  });

  it("[CHAR-005] counts a lone surrogate as one code point", () => {
    expect(checkText(`${"a".repeat(199)}\uD800`, NAME)).toBe(
      "must not contain U+D800 (a lone surrogate)",
    );
    expect(checkText(`${"a".repeat(200)}\uD800`, NAME)).toBe(
      "must be at most 200 code points (got 201)",
    );
  });

  it.each([
    ["a\nb", undefined],
    ["a\n\nb", undefined],
    ["a \nb", undefined],
    ["a\n", "must not start or end with whitespace"],
    ["\na", "must not start or end with whitespace"],
    ["a\r\nb", "must not contain U+000D (a control character)"],
    ["a\u2028b", "must not contain U+2028 (a line or paragraph separator)"],
  ])("[CHAR-005] multi-line text %j", (text, message) => {
    expect(checkText(text, MULTI)).toBe(message);
  });

  it("[CHAR-005] the white space table is Unicode's White_Space", () => {
    expect(WHITE_SPACE.map(([lo, hi]) => [hex(lo), hex(hi)])).toEqual([
      ["0009", "000D"],
      ["0020", "0020"],
      ["0085", "0085"],
      ["00A0", "00A0"],
      ["1680", "1680"],
      ["2000", "200A"],
      ["2028", "2029"],
      ["202F", "202F"],
      ["205F", "205F"],
      ["3000", "3000"],
    ]);
  });

  // Members that a single- or multi-line text may otherwise contain, so only the padding rule rejects them.
  const PADDING = [
    0x0a, 0x20, 0xa0, 0x1680, 0x2000, 0x200a, 0x202f, 0x205f, 0x3000,
  ];
  it.each(PADDING.map((point) => [hex(point), point]))(
    "[CHAR-005] rejects U+%s at either end and accepts it inside",
    (_, point) => {
      const opts = point === 0x0a ? MULTI : NAME;
      expect(checkText(`${char(point)}a`, opts)).toBe(
        "must not start or end with whitespace",
      );
      expect(checkText(`a${char(point)}`, opts)).toBe(
        "must not start or end with whitespace",
      );
      expect(checkText(`a${char(point)}b`, opts)).toBeUndefined();
    },
  );

  it.each([
    0x1f, 0x21, 0x9f, 0xa1, 0x167f, 0x1681, 0x1fff, 0x202e, 0x2030, 0x205e,
    0x2060, 0x2fff, 0x3001,
  ])(
    "[CHAR-005] U+%s beside a white space range is not white space",
    (point) => {
      const result = checkText(`${char(point)}a`, NAME);
      expect(result).not.toBe("must not start or end with whitespace");
    },
  );
});

describe("the format character table", () => {
  // Unicode 16.0.0 UnicodeData.txt, General_Category Cf, as ranges.
  const CF_16 = [
    ["00AD", "00AD"],
    ["0600", "0605"],
    ["061C", "061C"],
    ["06DD", "06DD"],
    ["070F", "070F"],
    ["0890", "0891"],
    ["08E2", "08E2"],
    ["180E", "180E"],
    ["200B", "200F"],
    ["202A", "202E"],
    ["2060", "2064"],
    ["2066", "206F"],
    ["FEFF", "FEFF"],
    ["FFF9", "FFFB"],
    ["110BD", "110BD"],
    ["110CD", "110CD"],
    ["13430", "1343F"],
    ["1BCA0", "1BCA3"],
    ["1D173", "1D17A"],
    ["E0001", "E0001"],
    ["E0020", "E007F"],
  ];

  it("[CHAR-005] is Unicode 16.0's Cf code points", () => {
    expect(FORMAT_CHARACTERS.map(([lo, hi]) => [hex(lo), hex(hi)])).toEqual(
      CF_16,
    );
  });

  it("[CHAR-005] allows ZWNJ, ZWJ and the tag characters", () => {
    expect(ALLOWED_FORMAT.map(([lo, hi]) => [hex(lo), hex(hi)])).toEqual([
      ["200C", "200D"],
      ["E0020", "E007F"],
    ]);
  });

  const allowed = (point: number): boolean =>
    ALLOWED_FORMAT.some(([lo, hi]) => point >= lo && point <= hi);
  const inTable = (point: number): boolean =>
    FORMAT_CHARACTERS.some(([lo, hi]) => point >= lo && point <= hi);
  const ends = FORMAT_CHARACTERS.flatMap(([lo, hi]) => [lo, hi]);
  const edges = [...new Set([...ends, 0x200b, 0x200c, 0x200d, 0x200e])];

  it.each(edges.map((point) => [hex(point), point]))(
    "[CHAR-005] U+%s, at a range's edge, follows the table",
    (_, point) => {
      const expected = allowed(point)
        ? undefined
        : `must not contain U+${hex(point)} (an invisible format character)`;
      expect(checkText(`a${char(point)}b`, NAME)).toBe(expected);
    },
  );

  // Just outside each range; U+2029 is a paragraph separator and U+2065 lies between two ranges.
  const outside = [
    ...new Set(FORMAT_CHARACTERS.flatMap(([lo, hi]) => [lo - 1, hi + 1])),
  ].filter((point) => !inTable(point) && point !== 0x2029);

  it.each(outside.map((point) => [hex(point), point]))(
    "[CHAR-005] U+%s, just outside a range, is accepted",
    (_, point) => {
      expect(checkText(`a${char(point)}b`, NAME)).toBeUndefined();
    },
  );
});

describe("identifiers", () => {
  it.each([
    "ancestry.android",
    "feat.terrain-expertise",
    "a.0",
    "variant.free-archetype",
    "a.b.c",
  ])("[CHAR-003] %j is an entity id", (id) => {
    expect(ENTITY_ID.test(id)).toBe(true);
  });

  it.each([
    "",
    "android",
    "Ancestry.android",
    "ancestry.",
    "ancestry.-x",
    "0a.b",
    "a.b\n",
    "a.b\nc.d",
    "a.b/c",
    "a.b@1",
    "a .b",
  ])("[CHAR-003] %j is not an entity id", (id) => {
    expect(ENTITY_ID.test(id)).toBe(false);
  });

  it.each(["terrain", "free-boost", "a", "a0-"])(
    "[CHAR-003] %j is a slug",
    (slug) => {
      expect(SLUG.test(slug)).toBe(true);
    },
  );

  it.each(["", "Terrain", "under ground", "0a", "-a", "a.b", "a\n", "a\nb"])(
    "[CHAR-003] %j is not a slug",
    (slug) => {
      expect(SLUG.test(slug)).toBe(false);
    },
  );
});

describe("parsePin", () => {
  it.each([
    [
      "player-core@2025-07-30",
      { sourceId: "player-core", releaseDate: "2025-07-30" },
    ],
    ["a@b@2025-07-30", { sourceId: "a@b", releaseDate: "2025-07-30" }],
    ["x@0000-99-99", { sourceId: "x", releaseDate: "0000-99-99" }],
  ])("[CHAR-002] reads %j", (text, pin) => {
    expect(parsePin(text)).toEqual(pin);
  });

  it.each([
    "@2025-07-30",
    "x@2025-7-30",
    "x",
    "x@",
    "x@2025-07-30\n",
    "x@2025-07-30T00:00:00Z",
    "x@2025-07-3a",
    25,
    null,
    ["x@2025-07-30"],
    { sourceId: "x", releaseDate: "2025-07-30" },
  ])("[CHAR-002] rejects %j", (value) => {
    expect(parsePin(value)).toBeUndefined();
  });
});
