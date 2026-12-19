import { describe, expect, it } from "vitest";
import { toDocument } from "./canonical.ts";
import {
  type FormatChain,
  type FormatStep,
  MIGRATIONS,
  readCharacter,
} from "./read.ts";
import {
  CharacterFileError,
  type CharacterFile,
  CURRENT_FORMAT,
  type JsonObject,
  type JsonValue,
  type Problem,
} from "./types.ts";

/** The problems `readCharacter` throws for `doc`, or fails the test when it returns. */
function problemsOf(doc: unknown, chain?: FormatChain): readonly Problem[] {
  try {
    readCharacter(doc, chain);
  } catch (error) {
    expect(error).toBeInstanceOf(CharacterFileError);
    return (error as CharacterFileError).problems;
  }
  throw new Error("readCharacter returned");
}

function deepFreeze<T>(value: T): T {
  if (typeof value === "object" && value !== null) {
    for (const v of Object.values(value)) deepFreeze(v);
    Object.freeze(value);
  }
  return value;
}

const ID = "3f1c0a2e-5b6d-4c7e-8f90-a1b2c3d4e5f6";

const FILE: CharacterFile = {
  id: ID,
  name: "Kira",
  level: 1,
  details: {},
  ruleset: {
    request: { sources: ["core"] },
    pins: [{ sourceId: "core", releaseDate: "2025-07-30" }],
    added: [],
    variants: [],
  },
  choices: [],
  inventory: [],
  grantedGear: [],
  credits: [],
  hands: undefined,
  history: [],
};

/** A chain whose `current` reads format 1 and records each document it gets. */
function passThrough(): { chain: FormatChain; seen: unknown[] } {
  const seen: unknown[] = [];
  return {
    chain: {
      steps: [],
      current: (doc) => (seen.push(doc), { file: FILE, problems: [] }),
    },
    seen,
  };
}

describe("readCharacter: marker and format", () => {
  it("[CHAR-009] has a migration step from each older format", () => {
    expect(MIGRATIONS).toHaveLength(2);
    expect(CURRENT_FORMAT).toBe(3);
    expect(CURRENT_FORMAT).toBe(MIGRATIONS.length + 1);
  });

  it.each([
    [null, "null"],
    [[], "a list"],
    ["character", '"character"'],
    [1, "1"],
    [true, "true"],
  ])("[CHAR-009] rejects %j, which is not an object", (doc, shown) => {
    expect(problemsOf(doc, passThrough().chain)).toEqual([
      { path: "", message: `must be an object (got ${shown})` },
    ]);
  });

  it.each([
    ["missing", { format: 1 }, "is required"],
    [
      "wrong",
      { telescope: "Character", format: 1 },
      'must be "character" (got "Character")',
    ],
    [
      "not a string",
      { telescope: 1, format: 1 },
      'must be "character" (got 1)',
    ],
    [
      "inherited",
      Object.create({ telescope: "character" }) as object,
      "is required",
    ],
  ])(
    "[CHAR-009] rejects a %s marker before looking at the format",
    (_, doc, message) => {
      expect(problemsOf(doc, passThrough().chain)).toEqual([
        { path: "telescope", message },
      ]);
    },
  );

  it.each([
    ["missing", undefined, "is required"],
    ["0", 0, "0"],
    ["-0", -0, "0"],
    ["-1", -1, "-1"],
    ["0.5", 0.5, "0.5"],
    ["1.5", 1.5, "1.5"],
    ['"1"', "1", '"1"'],
    ["true", true, "true"],
    ["null", null, "null"],
    ["[1]", [1], "a list"],
    ["{}", {}, "an object"],
    ["NaN", Number.NaN, "NaN"],
    ["Infinity", Number.POSITIVE_INFINITY, "Infinity"],
  ])("[CHAR-009] rejects format %s", (_, format, shown) => {
    const doc =
      format === undefined
        ? { telescope: "character" }
        : { telescope: "character", format };
    const message =
      format === undefined
        ? "is required"
        : `must be an integer from 1 to 1 (got ${shown})`;
    expect(problemsOf(doc, passThrough().chain)).toEqual([
      { path: "format", message },
    ]);
  });

  it.each([
    [2, "2"],
    [2 ** 31, "2147483648"],
    [2 ** 53, "9007199254740992"],
  ])(
    "[CHAR-009] says format %d was made by a newer Telescope",
    (format, shown) => {
      const { chain, seen } = passThrough();
      expect(problemsOf({ telescope: "character", format }, chain)).toEqual([
        {
          path: "format",
          message: `made by a newer Telescope (format ${shown}); this build reads up to 1`,
        },
      ]);
      expect(seen).toEqual([]);
    },
  );

  it("[CHAR-009] names the default chain's newest format", () => {
    expect(
      problemsOf({ telescope: "character", format: CURRENT_FORMAT + 1 }),
    ).toEqual([
      {
        path: "format",
        message: `made by a newer Telescope (format ${CURRENT_FORMAT + 1}); this build reads up to ${CURRENT_FORMAT}`,
      },
    ]);
  });

  it.each([1, 1.0, 1])(
    "[CHAR-009] passes format %d to the current validator",
    (format) => {
      const { chain, seen } = passThrough();
      const doc = { telescope: "character", format };
      expect(readCharacter(doc, chain)).toBe(FILE);
      expect(seen).toEqual([doc]);
      expect(seen[0]).toBe(doc);
    },
  );

  it("[CHAR-009] throws the current validator's problems", () => {
    const problems = [
      { path: "name", message: "first" },
      { path: "level", message: "second" },
    ];
    const chain: FormatChain = { steps: [], current: () => ({ problems }) };
    expect(problemsOf({ telescope: "character", format: 1 }, chain)).toEqual(
      problems,
    );
  });
});

/** A document of format 1 to 3 in the test chain's made-up formats. */
type TestDoc = JsonObject & { readonly format: number };

/**
 * A made-up chain to format 3. Format 1 writes a lore pick as `"lore:<topic>"`, format 2 as `{ lore }`, and format 3
 * renames `choices` to `decisions`. Every validator requires `ok: true` and its own format.
 */
function testChain(calls: string[]): FormatChain {
  const step = (
    from: number,
    migrate: (doc: TestDoc) => JsonObject,
  ): FormatStep => ({
    validate: (doc) => {
      calls.push(`validate ${from}`);
      const d = doc as TestDoc;
      return d.format === from && d["ok"] === true
        ? { problems: [] }
        : { problems: [{ path: "ok", message: `format ${from} needs ok` }] };
    },
    migrate: (doc) => {
      calls.push(`migrate ${from}`);
      return migrate(doc as TestDoc);
    },
  });
  const pick = (p: JsonValue): JsonValue =>
    typeof p === "string" && p.startsWith("lore:") ? { lore: p.slice(5) } : p;
  const picks = (ps: JsonValue): JsonValue =>
    Array.isArray(ps) ? ps.map(pick) : ps;
  return {
    steps: [
      step(1, (doc) => ({
        telescope: "character",
        format: 2,
        ok: true,
        choices: (doc["choices"] as readonly JsonObject[]).map((c) => ({
          slot: c["slot"] ?? null,
          picks: picks(c["picks"] ?? null),
        })),
        history: (doc["history"] as readonly JsonObject[]).map((r) => ({
          key: r["key"] ?? null,
          before: picks(r["before"] ?? null),
          after: picks(r["after"] ?? null),
        })),
      })),
      step(2, (doc) => ({
        telescope: "character",
        format: 3,
        ok: true,
        decisions: doc["choices"] ?? null,
        history: doc["history"] ?? null,
      })),
    ],
    current: (doc) => {
      calls.push("current");
      const d = doc as TestDoc;
      if (d.format !== 3)
        return { problems: [{ path: "format", message: "not 3" }] };
      return { file: { ...FILE, name: JSON.stringify(doc) }, problems: [] };
    },
  };
}

const V1: TestDoc = {
  telescope: "character",
  format: 1,
  ok: true,
  choices: [
    { slot: "background.x/lore", picks: ["lore:Spacefaring", "feat.y"] },
  ],
  history: [
    { key: "background.x/lore@1", before: null, after: ["lore:Spacefaring"] },
  ],
};

describe("readCharacter: migration chain", () => {
  it("[CHAR-009] reads up to the chain's newest format", () => {
    expect(
      problemsOf({ telescope: "character", format: 4 }, testChain([])),
    ).toEqual([
      {
        path: "format",
        message:
          "made by a newer Telescope (format 4); this build reads up to 3",
      },
    ]);
    expect(
      problemsOf({ telescope: "character", format: 0 }, testChain([])),
    ).toEqual([
      { path: "format", message: "must be an integer from 1 to 3 (got 0)" },
    ]);
  });

  it("[CHAR-009] validates and migrates a format 1 document one step at a time", () => {
    const calls: string[] = [];
    readCharacter(V1, testChain(calls));
    expect(calls).toEqual([
      "validate 1",
      "migrate 1",
      "validate 2",
      "migrate 2",
      "current",
    ]);
  });

  it("[CHAR-009] starts at the document's own format", () => {
    const calls: string[] = [];
    readCharacter(
      { telescope: "character", format: 2, ok: true, choices: [], history: [] },
      testChain(calls),
    );
    expect(calls).toEqual(["validate 2", "migrate 2", "current"]);
  });

  it("[CHAR-009] fails a malformed old document with its own format's problems, never migrating it", () => {
    const calls: string[] = [];
    expect(problemsOf({ ...V1, ok: false }, testChain(calls))).toEqual([
      { path: "ok", message: "format 1 needs ok" },
    ]);
    expect(calls).toEqual(["validate 1"]);
  });

  it("[CHAR-009] fails a document that a step migrates into a malformed one", () => {
    const calls: string[] = [];
    const chain = testChain(calls);
    const [first, second] = chain.steps;
    const broken: FormatChain = {
      steps: [
        {
          validate: first!.validate,
          migrate: (doc) => ({ ...first!.migrate(doc), ok: false }),
        },
        second!,
      ],
      current: chain.current,
    };
    expect(problemsOf(V1, broken)).toEqual([
      { path: "ok", message: "format 2 needs ok" },
    ]);
    expect(calls).toEqual(["validate 1", "migrate 1", "validate 2"]);
  });

  it("[CHAR-009] never changes a frozen input", () => {
    const doc = deepFreeze(JSON.parse(JSON.stringify(V1)) as TestDoc);
    const copy = JSON.parse(JSON.stringify(V1)) as unknown;
    readCharacter(doc, testChain([]));
    expect(doc).toEqual(copy);
  });

  it("[CHAR-009] migrates history records along with choices", () => {
    const file = readCharacter(V1, testChain([]));
    expect(JSON.parse(file.name)).toEqual({
      telescope: "character",
      format: 3,
      ok: true,
      decisions: [
        {
          slot: "background.x/lore",
          picks: [{ lore: "Spacefaring" }, "feat.y"],
        },
      ],
      history: [
        {
          key: "background.x/lore@1",
          before: null,
          after: [{ lore: "Spacefaring" }],
        },
      ],
    });
  });
});

describe("readCharacter: format 1 to 2", () => {
  const CORE = "player-core@2025-07-30";
  const ERRATA = "player-core-errata@2025-10-01";
  const GUIDE = "galaxy-guide@2025-08-01";
  const OLD = "player-core@2024-01-01";
  const ruleset = {
    request: {
      sources: ["galaxy-guide", "player-core-errata"],
      asOf: "2025-12-31",
    },
    pins: [OLD, CORE, ERRATA, GUIDE],
    added: [
      { pin: CORE, from: ERRATA, reason: "supersedes" },
      { pin: OLD, from: CORE, reason: "earlier-release", entityId: "feat.x" },
      {
        pin: ERRATA,
        from: GUIDE,
        reason: "reference",
        entityId: "feat.x",
        referrerId: "feat.y",
      },
      { pin: GUIDE, from: ERRATA, reason: "as-of" },
    ],
    variants: [],
  };
  const FORMAT_1 = {
    telescope: "character",
    format: 1,
    id: ID,
    name: "Kira",
    level: 1,
    ruleset,
    choices: [],
    history: [
      {
        at: "2026-12-11T18:04:05Z",
        field: "ruleset",
        before: { request: { pins: [CORE] }, pins: [CORE], variants: [] },
        after: { request: ruleset.request, pins: ruleset.pins, variants: [] },
      },
    ],
  };
  const pin = (text: string) => {
    const [sourceId = "", releaseDate = ""] = text.split("@");
    return { sourceId, releaseDate };
  };

  it("[CHAR-009] a format-1 file migrates: retired added entries dropped, pins and request kept", () => {
    const input = deepFreeze(
      JSON.parse(JSON.stringify(FORMAT_1)) as JsonObject,
    );
    const file = readCharacter(input);
    expect(file.ruleset).toEqual({
      request: {
        sources: ["galaxy-guide", "player-core-errata"],
        asOf: "2025-12-31",
      },
      pins: [OLD, CORE, ERRATA, GUIDE].map(pin),
      added: [
        { pin: pin(OLD), from: pin(CORE), reason: "earlier-release" },
        { pin: pin(GUIDE), from: pin(ERRATA), reason: "as-of" },
      ],
      variants: [],
    });
    expect(file.history).toHaveLength(1);
    expect(input).toEqual(FORMAT_1);
  });

  it("[CHAR-009] the step returns a format-2 document and keeps everything else", () => {
    const [step] = MIGRATIONS;
    const out = step!.migrate(FORMAT_1);
    expect(out).toEqual({
      ...FORMAT_1,
      format: 2,
      ruleset: {
        ...ruleset,
        added: [
          { pin: OLD, from: CORE, reason: "earlier-release" },
          { pin: GUIDE, from: ERRATA, reason: "as-of" },
        ],
      },
    });
  });

  it.each([1, 2])(
    "[CHAR-009] a format-%i file reads with empty gear, and saves as format 3",
    (format) => {
      const doc = {
        ...FORMAT_1,
        format,
        ruleset: { ...ruleset, added: [] },
      };
      const file = readCharacter(doc);
      expect(file).toMatchObject({
        inventory: [],
        grantedGear: [],
        credits: [],
      });
      expect(Object.hasOwn(file, "hands")).toBe(true);
      expect(file.hands).toBeUndefined();
      const saved = toDocument(file);
      expect(saved).toEqual({ ...doc, format: 3 });
      expect(toDocument(readCharacter(saved))).toEqual(saved);
    },
  );

  it("[CHAR-009] the format 2 step changes only the format", () => {
    const doc = deepFreeze({ ...FORMAT_1, format: 2 });
    expect(MIGRATIONS[1]!.migrate(doc)).toEqual({ ...doc, format: 3 });
  });

  it("[CHAR-009] a format-2 file with gear is checked by format 2's rules", () => {
    expect(
      problemsOf({
        ...FORMAT_1,
        format: 2,
        ruleset: { ...ruleset, added: [] },
        inventory: [],
      }),
    ).toEqual([{ path: "inventory", message: "is not allowed" }]);
  });

  it("[CHAR-009] a format-1 file is checked by format 1's rules", () => {
    expect(
      problemsOf({
        ...FORMAT_1,
        ruleset: {
          ...ruleset,
          request: { sources: ["player-core"], excludeSources: ["x"] },
        },
      }),
    ).toEqual([
      { path: "ruleset.request.excludeSources", message: "is not allowed" },
    ]);
  });
});
