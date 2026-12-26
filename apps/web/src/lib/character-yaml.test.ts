import {
  type CharacterFile,
  CharacterFileError,
  type Problem,
  readCharacter,
  toDocument,
} from "@telescope/character";
import { describe, expect, it } from "vitest";
import { parse, parseDocument } from "yaml";
import { CANONICAL, FULL, MINIMAL } from "./character-fixtures.ts";
import {
  MAX_FILE_BYTES,
  parseCharacterYaml,
  stringifyCharacterYaml,
  utf8Length,
} from "./character-yaml.ts";

/** The problems `run` throws as a `CharacterFileError`; any other outcome fails the test. */
function problemsOf(run: () => unknown): readonly Problem[] {
  try {
    run();
  } catch (e) {
    if (e instanceof CharacterFileError) return e.problems;
    throw new Error(`expected a CharacterFileError, got ${String(e)}`, {
      cause: e,
    });
  }
  throw new Error("expected a CharacterFileError, got a file");
}

/** `text` as YAML, the way the character validator would see it, for an oracle of its problems. */
function validatorProblems(text: string): readonly Problem[] {
  return problemsOf(() => readCharacter(parse(text)));
}

describe("utf8Length", () => {
  it.each([
    ["", 0],
    ["a", 1],
    ["\u00e9", 2],
    ["\u20ac", 3],
    ["\u{1F600}", 4],
    ["\ud800", 3],
    ["\udc00x", 4],
    ["a\u{1F600}\u00e9\ud83d", 10],
  ])(
    "[STORE-001] counts %j as %d UTF-8 bytes, as TextEncoder does",
    (text, bytes) => {
      expect(utf8Length(text)).toBe(bytes);
      expect(new TextEncoder().encode(text).length).toBe(bytes);
    },
  );
});

describe("parseCharacterYaml", () => {
  const TOO_BIG = {
    path: "",
    message: "the file is larger than 1 MiB (1,048,576 bytes of UTF-8)",
  };

  it("[STORE-001] rejects text over 1 MiB of UTF-8 before parsing it", () => {
    expect(MAX_FILE_BYTES).toBe(1_048_576);
    // 262,144 four-byte code points: 1 MiB exactly, in a quarter of the UTF-16 code units.
    const atLimit = `#${"\u{1F600}".repeat(262_143)}abc`;
    expect(utf8Length(atLimit)).toBe(MAX_FILE_BYTES);
    expect(
      problemsOf(() => parseCharacterYaml(`[${atLimit.slice(1)}`)),
    ).not.toEqual([TOO_BIG]);
    expect(problemsOf(() => parseCharacterYaml(`${atLimit}\n`))).toEqual([
      TOO_BIG,
    ]);
    // Unclosed flow syntax would be a YAML error if it were parsed.
    expect(problemsOf(() => parseCharacterYaml(`[${atLimit}`))).toEqual([
      TOO_BIG,
    ]);
  });

  it("[STORE-001] reads the canonical text", () => {
    expect(parseCharacterYaml(CANONICAL)).toEqual(FULL);
  });

  it.each([
    [
      "a duplicate key",
      "telescope: character\ntelescope: x\n",
      "2:1",
      '"Map keys must be unique"',
    ],
    [
      "a syntax error",
      "telescope: [\n",
      "2:1",
      '"Flow sequence in block collection must be sufficiently indented and end with a ]"',
    ],
    [
      "tab indentation",
      "details:\n\tage: x\n",
      "2:1",
      '"Tabs are not allowed as indentation"',
    ],
    [
      "a second document",
      "telescope: character\n---\nformat: 1\n",
      "2:1",
      '"Source contains multiple documents; please use YAML.parseAllDocuments()"',
    ],
    [
      "an unknown directive",
      "%FOO bar\n---\nformat: 1\n",
      "1:1",
      '"Unknown directive %FOO"',
    ],
    [
      "a control character in a directive",
      "%F\u0007O\n---\nformat: 1\n",
      "1:1",
      '"Unknown directive %F\\u0007O"',
    ],
    [
      "a collection key",
      "? [a]\n: x\n",
      "1:3",
      '"With stringKeys, all keys must be strings"',
    ],
  ])(
    "[STORE-001] reports %s as a YAML problem at line:column",
    (_name, text, path, quoted) => {
      expect(problemsOf(() => parseCharacterYaml(text))).toEqual([
        { path, message: `invalid YAML: ${quoted}` },
      ]);
    },
  );

  it.each([
    [
      "an alias",
      "name: *a\n",
      [
        {
          path: "1:7",
          message:
            'aliases are not allowed ("*a"); write the value out in full',
        },
      ],
    ],
    [
      "an anchor and its alias",
      "name: &a Kira\nplayer: *a\n",
      [
        {
          path: "1:7",
          message: 'anchors are not allowed ("&a"); remove the anchor',
        },
        {
          path: "2:9",
          message:
            'aliases are not allowed ("*a"); write the value out in full',
        },
      ],
    ],
    [
      "!!binary",
      "name: !!binary aGk=\n",
      [
        {
          path: "1:7",
          message: 'explicit tags are not allowed ("!!binary"); remove the tag',
        },
      ],
    ],
    [
      "!!str",
      "name: !!str 25\n",
      [
        {
          path: "1:7",
          message: 'explicit tags are not allowed ("!!str"); remove the tag',
        },
      ],
    ],
    [
      "a local tag",
      "name: !foo x\n",
      [
        {
          path: "1:7",
          message: 'explicit tags are not allowed ("!foo"); remove the tag',
        },
      ],
    ],
    [
      "a local tag on an empty value",
      "name: !foo\n",
      [
        {
          path: "1:7",
          message: 'explicit tags are not allowed ("!foo"); remove the tag',
        },
      ],
    ],
    [
      "a tag on a mapping",
      "!!map\nname: x\n",
      [
        {
          path: "1:1",
          message: 'explicit tags are not allowed ("!!map"); remove the tag',
        },
      ],
    ],
    [
      "a tag with an undeclared handle",
      "name: !e!foo Kira\n",
      [
        {
          path: "1:7",
          message: 'explicit tags are not allowed ("!e!foo"); remove the tag',
        },
      ],
    ],
    [
      "an undeclared handle on a mapping",
      "details: !e!m\n  player: Sam\n",
      [
        {
          path: "1:10",
          message: 'explicit tags are not allowed ("!e!m"); remove the tag',
        },
      ],
    ],
    [
      "an empty verbatim tag",
      "name: !<> Kira\n",
      [
        {
          path: "1:7",
          message: 'explicit tags are not allowed ("!<>"); remove the tag',
        },
      ],
    ],
    [
      "a non-specific tag",
      "name: ! Kira\n",
      [
        {
          path: "1:7",
          message: 'explicit tags are not allowed ("!"); remove the tag',
        },
      ],
    ],
    [
      "an anchor on a block mapping, at the anchor",
      "name: x\nlevel: 1\ndetails: &d\n  # a comment\n\n  player: Sam\n",
      [
        {
          path: "3:10",
          message: 'anchors are not allowed ("&d"); remove the anchor',
        },
      ],
    ],
  ])("[STORE-001] rejects %s at line:column", (_name, text, problems) => {
    expect(problemsOf(() => parseCharacterYaml(text))).toEqual(problems);
  });

  it.each([
    ["LF", "\n"],
    ["CRLF", "\r\n"],
  ])("[STORE-001] counts lines broken by %s", (_name, br) => {
    expect(
      problemsOf(() => parseCharacterYaml(`a: 1${br}# c${br}b: *x${br}`)),
    ).toEqual([
      {
        path: "3:4",
        message: 'aliases are not allowed ("*x"); write the value out in full',
      },
    ]);
  });

  it("[STORE-001] counts a lone CR as a line break, as YAML does", () => {
    expect(problemsOf(() => parseCharacterYaml("a: 1\r# c\rb: x\r"))).toEqual([
      {
        path: "2:1",
        message:
          'invalid YAML: "Comments must be separated from other tokens by white space characters"',
      },
    ]);
  });

  it("[STORE-001] lists every YAML problem in the order of the text", () => {
    expect(
      problemsOf(() => parseCharacterYaml("a: *x\nb: !foo y\na: 1\n")),
    ).toEqual([
      {
        path: "1:4",
        message: 'aliases are not allowed ("*x"); write the value out in full',
      },
      {
        path: "2:4",
        message: 'explicit tags are not allowed ("!foo"); remove the tag',
      },
      { path: "3:1", message: 'invalid YAML: "Map keys must be unique"' },
    ]);
  });

  it("[STORE-001] rejects an alias bomb without expanding it", () => {
    const levels = ["a0: &a0 [x, x, x, x, x, x, x, x, x, x]"];
    for (let i = 1; i < 10; i++)
      levels.push(`a${i}: &a${i} [${`*a${i - 1}, `.repeat(9)}*a${i - 1}]`);
    const problems = problemsOf(() =>
      parseCharacterYaml(`${levels.join("\n")}\n`),
    );
    expect(problems).toHaveLength(10 + 90);
    expect(problems[0]).toEqual({
      path: "1:5",
      message: 'anchors are not allowed ("&a0"); remove the anchor',
    });
  });

  it("[STORE-001] reads deeply nested YAML in time linear in its size", () => {
    const pairs = 20_000;
    const time = (tree: string, copies: number) => {
      const text = Array.from(
        { length: copies },
        (_, i) => `k${i}: ${tree}\n`,
      ).join("");
      const start = performance.now();
      expect(() => parseCharacterYaml(text)).toThrow(CharacterFileError);
      return performance.now() - start;
    };
    // Ratios hold on a busy machine, where a time limit doesn't: against the same brackets side by
    // side, and against a seventh of the text, where a linear cost gives 7 and a quadratic one 49.
    const flat = time(`[${"[],".repeat(pairs - 1)}]`, 7);
    const tree = `${"[".repeat(pairs)}${"]".repeat(pairs)}`;
    const small = time(tree, 1);
    const nested = time(tree, 7);
    expect(nested / flat).toBeLessThan(5);
    expect(nested / small).toBeLessThan(21);
  });

  it("[STORE-001] reads a YAML 1.1 merge key as a plain key, even under %YAML 1.1", () => {
    const text = "%YAML 1.1\n---\n<<: {name: x}\n";
    expect(problemsOf(() => parseCharacterYaml(text))).toEqual(
      validatorProblems("<<: {name: x}\n"),
    );
  });

  it("[STORE-001] reads a %YAML 1.1 document with the YAML 1.2 core schema", () => {
    const text = `%YAML 1.1\n---\n${CANONICAL.replace("player: Sam", "player: yes")}`;
    expect(parseCharacterYaml(text)).toEqual({
      ...FULL,
      details: { ...FULL.details, player: "yes" },
    });
  });

  it("[STORE-001] reads a byte order mark, CRLF line ends and a tab after a colon as YAML 1.2 does", () => {
    expect(parseCharacterYaml(`\ufeff${CANONICAL}`)).toEqual(FULL);
    expect(parseCharacterYaml(CANONICAL.replaceAll("\n", "\r\n"))).toEqual(
      FULL,
    );
    expect(parseCharacterYaml(CANONICAL.replace("name: ", "name:\t"))).toEqual(
      FULL,
    );
  });

  it.each([
    [
      "an unquoted number in details",
      CANONICAL.replace('age: "25"', "age: 25"),
    ],
    [
      "a block that keeps its trailing newline",
      CANONICAL.replace("notes: |-", "notes: |"),
    ],
    ["a tab inside a value", CANONICAL.replace("player: Sam", "player: S\tam")],
    ["an unknown __proto__ key", `${CANONICAL}__proto__: {polluted: true}\n`],
    [
      "an unknown constructor key",
      `${CANONICAL}constructor: {prototype: {polluted: true}}\n`,
    ],
    ["an empty text", ""],
    ["a lone scalar", "~\n"],
  ])("[STORE-001] passes %s to the character validator", (_name, text) => {
    const expected = validatorProblems(text);
    expect(expected.length).toBeGreaterThan(0);
    expect(problemsOf(() => parseCharacterYaml(text))).toEqual(expected);
    expect(({} as Record<string, unknown>)["polluted"]).toBeUndefined();
  });

  it("[STORE-001] names the fix for an unquoted detail", () => {
    expect(
      problemsOf(() =>
        parseCharacterYaml(CANONICAL.replace('age: "25"', "age: 25")),
      ),
    ).toEqual([
      { path: "details.age", message: "must be a string; quote it (got 25)" },
    ]);
  });

  it("[STORE-001] reads a document of a newer format as CHAR-009 says", () => {
    expect(
      problemsOf(() =>
        parseCharacterYaml(CANONICAL.replace("format: 3", "format: 4")),
      ),
    ).toEqual([
      {
        path: "format",
        message:
          "made by a newer Telescope (format 4); this build reads up to 3",
      },
    ]);
  });

  it.each([
    [
      "deep flow nesting",
      `name: ${"[".repeat(100_000)}${"]".repeat(100_000)}\n`,
    ],
    [
      "deep block nesting",
      Array.from({ length: 10_000 }, (_, i) => `${" ".repeat(i)}- `).join("\n"),
    ],
    ["a NUL", "name: \u0000\n"],
    ["a lone surrogate", "name: \ud800\n"],
    ["an unclosed quote", 'name: "Kira\n'],
    ["a bad escape", 'name: "\\q"\n'],
    ["NaN", "level: .nan\n"],
  ])("[STORE-001] throws only a CharacterFileError for %s", (_name, text) => {
    expect(problemsOf(() => parseCharacterYaml(text)).length).toBeGreaterThan(
      0,
    );
  });
});

describe("stringifyCharacterYaml", () => {
  it("[STORE-002] writes the canonical text, and reads it back as the same file", () => {
    expect(stringifyCharacterYaml(FULL)).toBe(CANONICAL);
    expect(parseCharacterYaml(stringifyCharacterYaml(FULL))).toEqual(FULL);
    expect(stringifyCharacterYaml(parseCharacterYaml(CANONICAL))).toBe(
      CANONICAL,
    );
  });

  it("[STORE-002] writes the validator's canonical order", () => {
    const shuffled: CharacterFile = {
      ...FULL,
      choices: [...FULL.choices].reverse(),
    };
    expect(stringifyCharacterYaml(shuffled)).toBe(CANONICAL);
    expect(parse(CANONICAL)).toEqual(toDocument(FULL));
  });

  it("[STORE-002] ends with exactly one LF and has no CR", () => {
    for (const file of [FULL, MINIMAL]) {
      const text = stringifyCharacterYaml(file);
      expect(text.endsWith("\n")).toBe(true);
      expect(text.endsWith("\n\n")).toBe(false);
      expect(text.includes("\r")).toBe(false);
    }
  });

  it("[STORE-002] writes a multi-line string as a |- block", () => {
    const text = stringifyCharacterYaml({
      ...MINIMAL,
      details: { notes: "a\nb" },
    });
    expect(text).toContain("details:\n  notes: |-\n    a\n    b\nruleset:\n");
  });

  it.each([
    ["a plain line", `${"x ".repeat(2_499)}yz`],
    ["a quoted line", `a #${"x".repeat(4_997)}`],
    ["a block line", `${"x".repeat(5_000 - 2)}\nb`],
  ])("[STORE-002] never wraps %s of 5,000 code points", (_name, notes) => {
    expect(Array.from(notes, () => 1)).toHaveLength(5_000);
    const text = stringifyCharacterYaml({ ...MINIMAL, details: { notes } });
    expect(parseCharacterYaml(text)).toEqual({
      ...MINIMAL,
      details: { notes },
    });
    const first = notes.split("\n")[0]!;
    expect(text.split("\n").some((line) => line.includes(first))).toBe(true);
  });

  // Strings that a YAML 1.1 or 1.2 reader would take for a boolean, null, number, date or merge key.
  const HAZARDS = [
    "yes",
    "NO",
    "y",
    "n",
    "on",
    "Off",
    "true",
    "False",
    "~",
    "null",
    "1:30",
    "12:30",
    "190:20:30",
    "0x1",
    "0x1F",
    "0o17",
    "010",
    "0b101",
    "1_000",
    "+1",
    "25",
    ".5",
    "1e3",
    ".inf",
    "-.inf",
    ".NaN",
    "2025-12-31",
    "2025-01-01T00:00:00Z",
    "=",
    "<<",
  ];

  /** `file` with `value` as its name, a lore topic, `details.age` and a source. */
  function withValue(value: string): CharacterFile {
    return {
      ...MINIMAL,
      name: value,
      details: { age: value },
      ruleset: { ...MINIMAL.ruleset, request: { sources: [value] } },
      choices: [
        { slot: "background.x/lore", level: 1, picks: [{ lore: value }] },
      ],
    };
  }

  it.each(HAZARDS)(
    "[STORE-002] quotes %j and reads it back the same under YAML 1.1 and 1.2",
    (value) => {
      const file = withValue(value);
      const text = stringifyCharacterYaml(file);
      const quoted = JSON.stringify(value);
      expect(text.split("\n")).toEqual(
        expect.arrayContaining([
          `name: ${quoted}`,
          `  age: ${quoted}`,
          `      - ${quoted}`,
          `      - lore: ${quoted}`,
        ]),
      );
      for (const version of ["1.1", "1.2"] as const) {
        expect(parse(text, { version })).toEqual(toDocument(file));
      }
      expect(parseCharacterYaml(text)).toEqual(file);
    },
  );

  it.each([
    "a #b",
    "#a",
    "- a",
    "? a",
    "a: b",
    "a:",
    "&a",
    "*a",
    "!a",
    "%a",
    "@a",
    "`a",
    "|a",
    ">a",
    "'a",
    '"a',
    "[a",
    "{a",
    "...",
    "---",
    "--- a",
    "-",
  ])(
    "[STORE-002] writes %j so YAML 1.1 and 1.2 read it back the same",
    (value) => {
      const file = withValue(value);
      const text = stringifyCharacterYaml(file);
      for (const version of ["1.1", "1.2"] as const) {
        expect(parse(text, { version })).toEqual(toDocument(file));
      }
      expect(parseCharacterYaml(text)).toEqual(file);
    },
  );

  // YAML 1.1 reads U+0085, U+2028 and U+2029 as line breaks, so the writer escapes them.
  it.each([
    ["LS inside", "x\u2028y", "x\\Ly"],
    ["trailing LS", "x\u2028", "x\\L"],
    ["NEL inside", "x\u0085y", "x\\Ny"],
    ["PS inside", "x\u2029y", "x\\Py"],
    ["LF and LS", "x\ny\u2028z", "x\\ny\\Lz"],
  ])(
    "[STORE-002] writes %s double-quoted with an escape",
    (_name, value, escaped) => {
      const file: CharacterFile = {
        ...MINIMAL,
        ruleset: {
          ...MINIMAL.ruleset,
          request: { sources: [value] },
          pins: [{ sourceId: value, releaseDate: "2025-07-30" }],
        },
      };
      const text = stringifyCharacterYaml(file);
      expect(text).toContain(`      - "${escaped}"\n`);
      expect(text).toContain(`    - "${escaped}@2025-07-30"\n`);
      expect(text).not.toMatch(/[\u0085\u2028\u2029]/u);
      expect(parseCharacterYaml(text)).toEqual(file);
    },
  );

  it("[STORE-002] quotes every at and asOf value", () => {
    const lines = CANONICAL.split("\n");
    const dated = lines.filter((line) => /^ *(?:- )?(?:at|asOf): /.test(line));
    expect(dated).toHaveLength(7);
    for (const line of dated) expect(line).toMatch(/: "[^"]+"$/);
  });

  it("[STORE-002] writes no anchor or alias for repeated values", () => {
    const shared = [{ spell: "spell.x", rank: 1 }];
    const file: CharacterFile = {
      ...MINIMAL,
      level: 2,
      choices: [
        { slot: "class.x/a", level: 1, picks: shared },
        { slot: "class.x/b", level: 2, picks: shared },
      ],
    };
    const text = stringifyCharacterYaml(file);
    expect(parseDocument(text).toJS({ maxAliasCount: 0 })).toEqual(
      toDocument(file),
    );
    expect(parseCharacterYaml(text)).toEqual(file);
  });
});
