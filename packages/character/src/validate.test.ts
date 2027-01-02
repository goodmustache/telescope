import { describe, expect, it } from "vitest";
import {
  type CharacterFile,
  choiceKey,
  MULTI_LINE_DETAILS,
  type Problem,
  SINGLE_LINE_DETAILS,
} from "./types.ts";
import { validateV1, validateV2, validateV3 } from "./validate.ts";

type Json = null | boolean | number | string | Json[] | { [k: string]: Json };
type Key = string | number;

const ID = "3f1c2a4b-5d6e-4f70-8a9b-0c1d2e3f4a5b";

/** A valid document that uses every optional key and every pick kind. */
const FULL: { [k: string]: Json } = {
  telescope: "character",
  format: 3,
  id: ID,
  name: "Kira",
  level: 3,
  details: {
    player: "Sam",
    pronouns: "she/her",
    notes: "Owes a favour.\nPaid in full.",
  },
  ruleset: {
    request: {
      sources: ["player-core", "player-core-errata"],
      excludeSources: ["galaxy-guide-errata"],
      asOf: "2025-12-31",
    },
    pins: ["player-core@2025-07-30", "player-core-errata@2025-10-01"],
    added: [
      {
        pin: "player-core@2025-07-30",
        from: "player-core-errata@2025-10-01",
        reason: "amend-target",
      },
    ],
    variants: ["variant.free-archetype"],
  },
  choices: [
    {
      slot: "feat.terrain-expertise/terrain",
      level: 2,
      via: "character/skill-feat@2",
      picks: [{ option: "underground" }],
    },
    {
      slot: "character/skill-feat",
      level: 2,
      picks: ["feat.terrain-expertise"],
    },
    { slot: "character/ancestry", level: 1, picks: ["ancestry.android"] },
    {
      slot: "ancestry.android/free-boost",
      level: 1,
      picks: [{ attribute: "strength" }],
    },
    { slot: "background.x/lore", level: 1, picks: [{ lore: "Spacefaring" }] },
    {
      slot: "class.mystic/repertoire",
      level: 1,
      picks: [
        { spell: "spell.x", rank: 1 },
        { spell: "spell.x", rank: 2 },
      ],
    },
  ],
  inventory: [
    {
      id: "rifle",
      item: "weapon.spark-rifle",
      quantity: 2,
      state: "wielded",
      invested: true,
      grade: "advanced",
      size: "large",
      material: { id: "material.duskglass", grade: "low" },
      shoddy: true,
      acquired: "found",
      choices: [
        {
          slot: "weapon.spark-rifle/pair",
          level: 0,
          picks: [{ owned: "crate" }],
        },
      ],
    },
    {
      id: "crate",
      custom: {
        name: "Sealed crate",
        bulk: "L",
        price: 40,
        installsInto: ["weapon-mount"],
        note: "Hums.\nDo not open.",
      },
      in: "rifle",
      slot: "barrel",
    },
  ],
  grantedGear: [
    {
      of: "granted:weapon.claws@character/claws@1",
      state: "worn",
      invested: false,
      in: "body",
      slot: "arm",
      item: "weapon.long-claws",
      grade: "tactical",
      material: { id: "material.duskglass", grade: "high" },
      acquired: "bought",
      choices: [
        {
          slot: "weapon.long-claws/kind",
          level: 0,
          picks: [{ option: "sharp" }],
        },
      ],
    },
  ],
  credits: [{ amount: -25, note: "Docking fee" }],
  hands: 4,
  history: [
    {
      at: "2026-12-11T18:04:05Z",
      key: "class.mystic/repertoire@1",
      before: null,
      after: [{ spell: "spell.x", rank: 1 }],
    },
    {
      at: "2026-12-20T09:00:00Z",
      key: "character/skill-feat@2>feat.terrain-expertise/terrain@2",
      before: [{ option: "underground" }],
      after: null,
    },
    { at: "2026-12-20T09:00:00Z", field: "level", before: 2, after: 3 },
    { at: "2026-12-20T09:00:00Z", field: "name", before: "Kir", after: "Kira" },
    {
      at: "2026-12-20T09:00:00Z",
      field: "ruleset",
      before: {
        request: { pins: ["player-core@2025-07-30"] },
        pins: ["player-core@2025-07-30"],
        variants: [],
      },
      after: {
        request: { sources: ["player-core"] },
        pins: ["player-core@2025-07-30"],
        variants: ["variant.free-archetype"],
      },
    },
  ],
};

/** FULL without its gear. */
const UNGEARED = Object.fromEntries(
  Object.entries(FULL).filter(
    ([key]) => !["inventory", "grantedGear", "credits", "hands"].includes(key),
  ),
);

/** The smallest valid document. */
const MINIMAL: { [k: string]: Json } = {
  telescope: "character",
  format: 3,
  id: ID,
  name: "Kira",
  level: 0,
  ruleset: {
    request: { pins: ["player-core@2025-07-30"] },
    pins: ["player-core@2025-07-30"],
    added: [],
    variants: [],
  },
  choices: [],
};

const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

/** The container at `path` in `doc`. */
function at(doc: Json, path: readonly Key[]): Json {
  let node = doc;
  for (const key of path) {
    if (node === null || typeof node !== "object")
      throw new Error(`no ${String(key)}`);
    node = Array.isArray(node)
      ? (node[key as number] as Json)
      : (node[key as string] as Json);
  }
  return node;
}

/** A copy of `base` with the value at `path` set, or removed when `value` is undefined. */
function edit(base: Json, path: readonly Key[], value: Json | undefined): Json {
  const doc = copy(base);
  const parent = at(doc, path.slice(0, -1));
  const last = path.at(-1);
  if (parent === null || typeof parent !== "object" || last === undefined)
    throw new Error("bad path");
  if (Array.isArray(parent)) {
    if (value === undefined) parent.splice(last as number, 1);
    else parent[last as number] = value;
  } else if (value === undefined) {
    delete parent[last as string];
  } else {
    Object.defineProperty(parent, last, {
      value,
      enumerable: true,
      writable: true,
      configurable: true,
    });
  }
  return doc;
}

const set = (path: readonly Key[], value: Json): Json =>
  edit(MINIMAL, path, value);
const drop = (path: readonly Key[]): Json => edit(MINIMAL, path, undefined);
const setFull = (path: readonly Key[], value: Json): Json =>
  edit(FULL, path, value);

/** MINIMAL with these choices, at character level 20. */
const withChoices = (choices: Json[]): Json =>
  edit(set(["level"], 20), ["choices"], choices);

const one = (doc: unknown): Problem[] => validateV3(doc).problems;

function expectOnly(doc: unknown, path: string, message: string): void {
  const result = validateV3(doc);
  expect(result.problems).toEqual([{ path, message }]);
  expect(result.file).toBeUndefined();
}

function expectValid(doc: unknown): CharacterFile {
  const result = validateV3(doc);
  expect(result.problems).toEqual([]);
  if (result.file === undefined) throw new Error("no file");
  return result.file;
}

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === "object") {
    for (const key of Object.keys(value))
      deepFreeze((value as Record<string, unknown>)[key]);
    Object.freeze(value);
  }
  return value;
}

const LEVELS = "must be an integer from 0 to 20";
const VIA =
  'must be one or more choice keys "<grantor>/<choice id>@<level>" joined by ">"';

describe("validateV3 envelope", () => {
  it("[CHAR-001] accepts the minimal and the full document", () => {
    expectValid(MINIMAL);
    expectValid(FULL);
  });

  it("[CHAR-001] builds the file from the document", () => {
    const file = expectValid(MINIMAL);
    expect(file).toEqual({
      id: ID,
      name: "Kira",
      level: 0,
      details: {},
      ruleset: {
        request: {
          pins: [{ sourceId: "player-core", releaseDate: "2025-07-30" }],
        },
        pins: [{ sourceId: "player-core", releaseDate: "2025-07-30" }],
        added: [],
        variants: [],
      },
      choices: [],
      inventory: [],
      grantedGear: [],
      credits: [],
      hands: undefined,
      history: [],
    });
  });

  it.each([
    ["telescope", "telescope", "is required"],
    ["format", "format", "is required"],
    ["id", "id", "is required"],
    ["name", "name", "is required"],
    ["level", "level", "is required"],
    ["ruleset", "ruleset", "is required"],
    ["choices", "choices", "is required"],
  ])("[CHAR-001] a document without %s", (key, path, message) => {
    expectOnly(drop([key]), path, message);
  });

  it.each([
    ["extra", '{"extra":1}', "extra"],
    ["__proto__", '{"__proto__":{"polluted":true}}', "__proto__"],
    [
      "constructor",
      '{"constructor":{"prototype":{"polluted":true}}}',
      "constructor",
    ],
    ["a key with a dot", '{"a.b":1}', '["a.b"]'],
    ["a key with a slash", '{"a/b":1}', '["a/b"]'],
    ["a key with a newline", '{"a\\nb":1}', '["a\\nb"]'],
    ["a key with U+2028", '{"a\\u2028b":1}', '["a\u2028b"]'],
    ["a key with a quote", '{"a\\"b":1}', '["a\\"b"]'],
    ["a key that is a number", '{"0":1}', '["0"]'],
  ])("[CHAR-001] [CHAR-008] an unknown key: %s", (_, json, path) => {
    const doc = copy(MINIMAL);
    const extra = JSON.parse(json) as Record<string, unknown>;
    for (const key of Object.keys(extra)) {
      Object.defineProperty(doc, key, { value: extra[key], enumerable: true });
    }
    expectOnly(doc, path, "is not allowed");
    expect(({} as Record<string, unknown>)["polluted"]).toBeUndefined();
  });

  it("[CHAR-001] an own __proto__ key straight from JSON.parse", () => {
    const text = `{"__proto__":{"polluted":true},${JSON.stringify(MINIMAL).slice(1)}`;
    expectOnly(JSON.parse(text), "__proto__", "is not allowed");
    expect(({} as Record<string, unknown>)["polluted"]).toBeUndefined();
  });

  it.each([
    ["null", null, "must be an object (got null)"],
    ["a list", [], "must be an object (got a list)"],
    ["a string", "character", 'must be an object (got "character")'],
    ["a number", 1, "must be an object (got 1)"],
    ["undefined", undefined, "must be an object (got undefined)"],
  ])("[CHAR-001] a document that is %s", (_, doc, message) => {
    expectOnly(doc, "", message);
  });

  it.each([
    ["Character", '"Character"'],
    ["character ", '"character "'],
  ])("[CHAR-001] telescope %j", (value, shown) => {
    expectOnly(
      set(["telescope"], value),
      "telescope",
      `must be "character" (got ${shown})`,
    );
  });

  it.each([
    [1.5, "1.5"],
    [1, "1"],
    [4, "4"],
    [0, "0"],
    ["1", '"1"'],
    [null, "null"],
  ])("[CHAR-001] format %j", (value, shown) => {
    expectOnly(set(["format"], value), "format", `must be 3 (got ${shown})`);
  });

  it.each([
    ["3F1C2A4B-5D6E-4F70-8A9B-0C1D2E3F4A5B", "uppercase"],
    ["3f1c2a4b-5d6e-1f70-8a9b-0c1d2e3f4a5b", "version 1"],
    ["3f1c2a4b-5d6e-4f70-ca9b-0c1d2e3f4a5b", "wrong variant"],
    ["3f1c2a4b5d6e4f708a9b0c1d2e3f4a5b", "no dashes"],
    [`${ID}\n`, "a trailing newline"],
  ])("[CHAR-001] id %j (%s)", (value) => {
    expectOnly(
      set(["id"], value),
      "id",
      `must be a lowercase UUID v4 (got ${JSON.stringify(value)})`,
    );
  });

  it("[CHAR-001] id that is not a string", () => {
    expectOnly(set(["id"], 7), "id", "must be a lowercase UUID v4 (got 7)");
  });

  it.each([
    ["", "must not be empty"],
    [" Kira", "must not start or end with whitespace"],
    ["a".repeat(201), "must be at most 200 code points (got 201)"],
    ["Ki\u2028ra", "must not contain U+2028 (a line or paragraph separator)"],
    ["Ki\nra", "must not contain U+000A (a line break)"],
  ])("[CHAR-001] [CHAR-005] name %j", (value, message) => {
    expectOnly(set(["name"], value), "name", message);
  });

  it("[CHAR-001] name of 200 code points", () => {
    expect(expectValid(set(["name"], "\u{1F600}".repeat(200))).name).toBe(
      "\u{1F600}".repeat(200),
    );
  });

  it.each([
    [21, "21"],
    [-1, "-1"],
    [0.5, "0.5"],
    ["0", '"0"'],
    [null, "null"],
    [false, "false"],
    [2 ** 53, "9007199254740992"],
  ])("[CHAR-001] level %j", (value, shown) => {
    expectOnly(set(["level"], value), "level", `${LEVELS} (got ${shown})`);
  });

  it.each([
    [Number.NaN, "NaN"],
    [Number.POSITIVE_INFINITY, "Infinity"],
    [Number.NEGATIVE_INFINITY, "-Infinity"],
  ])("[CHAR-001] level %s", (value, shown) => {
    const doc = Object.assign(copy(MINIMAL) as object, { level: value });
    expectOnly(doc, "level", `${LEVELS} (got ${shown})`);
  });

  it.each([0, 20])("[CHAR-001] level %j", (value) => {
    expect(expectValid(set(["level"], value)).level).toBe(value);
  });

  it("[CHAR-001] level -0 counts as 0", () => {
    expect(Object.is(expectValid(set(["level"], -0)).level, 0)).toBe(true);
  });

  it("[CHAR-001] collects every problem, not only the first", () => {
    const doc = edit(
      edit(set(["level"], 21), ["name"], ""),
      ["telescope"],
      "x",
    );
    expect(one(doc)).toEqual([
      { path: "telescope", message: 'must be "character" (got "x")' },
      { path: "name", message: "must not be empty" },
      { path: "level", message: `${LEVELS} (got 21)` },
    ]);
  });
});

describe("validateV3 ruleset", () => {
  const PIN = "player-core@2025-07-30";
  const ERRATA = "player-core-errata@2025-10-01";
  const withPins = (pins: Json[]): Json =>
    edit(FULL, ["ruleset", "pins"], pins);

  it("[CHAR-002] accepts both request forms", () => {
    expect(expectValid(FULL).ruleset.request).toEqual({
      sources: ["player-core", "player-core-errata"],
      excludeSources: ["galaxy-guide-errata"],
      asOf: "2025-12-31",
    });
    expect(
      expectValid(setFull(["ruleset", "request"], { sources: ["player-core"] }))
        .ruleset.request,
    ).toEqual({
      sources: ["player-core"],
    });
    expect(
      expectValid(setFull(["ruleset", "request"], { pins: [ERRATA] })).ruleset
        .request,
    ).toEqual({
      pins: [{ sourceId: "player-core-errata", releaseDate: "2025-10-01" }],
    });
  });

  it("[CHAR-002] keeps every optional key of an added release and the order of every list", () => {
    const file = expectValid(FULL);
    expect(file.ruleset.added).toEqual([
      {
        pin: { sourceId: "player-core", releaseDate: "2025-07-30" },
        from: { sourceId: "player-core-errata", releaseDate: "2025-10-01" },
        reason: "amend-target",
      },
    ]);
    const reversed = expectValid(withPins([ERRATA, PIN]));
    expect(reversed.ruleset.pins.map((p) => p.sourceId)).toEqual([
      "player-core-errata",
      "player-core",
    ]);
  });

  it.each([
    "core",
    "requires",
    "amend-target",
    "errata",
    "earlier-release",
    "as-of",
  ])("[CHAR-002] reason %s", (reason) => {
    expectValid(setFull(["ruleset", "added", 0, "reason"], reason));
  });

  it.each(["supersedes", "override-target", "reference"])(
    "[CHAR-002] the format-1 reason %s is rejected",
    (reason) => {
      expectOnly(
        setFull(["ruleset", "added", 0, "reason"], reason),
        "ruleset.added[0].reason",
        `must be one of core, requires, amend-target, errata, earlier-release, as-of (got "${reason}")`,
      );
    },
  );

  it("[CHAR-002] excludeSources: unique, non-empty, disjoint from sources and pins", () => {
    const request = (value: Json): Json =>
      setFull(["ruleset", "request"], value);
    expect(
      expectValid(request({ sources: ["player-core"], excludeSources: [] }))
        .ruleset.request,
    ).toEqual({ sources: ["player-core"], excludeSources: [] });
    expectOnly(
      request({
        sources: ["player-core"],
        excludeSources: ["player-core-errata"],
      }),
      "ruleset.request.excludeSources[0]",
      'is the source of a pin in ruleset.pins (got "player-core-errata")',
    );
    expect(
      one(
        edit(
          request({
            sources: ["player-core"],
            excludeSources: ["player-core-errata"],
          }),
          ["ruleset", "pins", 0],
          "bad",
        ),
      ),
    ).toEqual([
      {
        path: "ruleset.pins[0]",
        message: 'must be a pin "<source id>@<YYYY-MM-DD>" (got "bad")',
      },
    ]);
  });

  it.each([
    [
      "not an object",
      ["ruleset"],
      [],
      "ruleset",
      "must be an object (got a list)",
    ],
    [
      "no request",
      ["ruleset", "request"],
      undefined,
      "ruleset.request",
      "is required",
    ],
    ["no pins", ["ruleset", "pins"], undefined, "ruleset.pins", "is required"],
    [
      "no added",
      ["ruleset", "added"],
      undefined,
      "ruleset.added",
      "is required",
    ],
    [
      "no variants",
      ["ruleset", "variants"],
      undefined,
      "ruleset.variants",
      "is required",
    ],
    [
      "an unknown key",
      ["ruleset", "extra"],
      1,
      "ruleset.extra",
      "is not allowed",
    ],
    [
      "both request forms",
      ["ruleset", "request"],
      { sources: ["player-core"], pins: [PIN] },
      "ruleset.request",
      "must have either pins or sources, not both",
    ],
    [
      "neither request form",
      ["ruleset", "request"],
      {},
      "ruleset.request",
      "must have pins or sources",
    ],
    [
      "asOf alone",
      ["ruleset", "request"],
      { asOf: "2025-12-31" },
      "ruleset.request",
      "must have pins or sources",
    ],
    [
      "asOf beside pins",
      ["ruleset", "request"],
      { pins: [PIN], asOf: "2025-12-31" },
      "ruleset.request.asOf",
      "is allowed only with sources",
    ],
    [
      "an unknown request key",
      ["ruleset", "request", "extra"],
      1,
      "ruleset.request.extra",
      "is not allowed",
    ],
    [
      "a non-date asOf",
      ["ruleset", "request", "asOf"],
      "2025-12-1",
      "ruleset.request.asOf",
      'must be a date "YYYY-MM-DD" (got "2025-12-1")',
    ],
    [
      "an asOf with a newline",
      ["ruleset", "request", "asOf"],
      "2025-12-31\n",
      "ruleset.request.asOf",
      'must be a date "YYYY-MM-DD" (got "2025-12-31\\n")',
    ],
    [
      "empty sources",
      ["ruleset", "request", "sources"],
      [],
      "ruleset.request.sources",
      "must not be empty",
    ],
    [
      "sources not a list",
      ["ruleset", "request", "sources"],
      "player-core",
      "ruleset.request.sources",
      'must be a list (got "player-core")',
    ],
    [
      "an empty source",
      ["ruleset", "request", "sources", 1],
      "",
      "ruleset.request.sources[1]",
      'must be a non-empty string (got "")',
    ],
    [
      "a duplicate source",
      ["ruleset", "request", "sources", 1],
      "player-core",
      "ruleset.request.sources[1]",
      'repeats "player-core"',
    ],
    [
      "excludeSources beside pins",
      ["ruleset", "request"],
      { pins: [PIN], excludeSources: ["galaxy-guide-errata"] },
      "ruleset.request.excludeSources",
      "is allowed only with sources",
    ],
    [
      "excludeSources not a list",
      ["ruleset", "request", "excludeSources"],
      "galaxy-guide-errata",
      "ruleset.request.excludeSources",
      'must be a list (got "galaxy-guide-errata")',
    ],
    [
      "an empty excluded source",
      ["ruleset", "request", "excludeSources", 1],
      "",
      "ruleset.request.excludeSources[1]",
      'must be a non-empty string (got "")',
    ],
    [
      "a duplicate excluded source",
      ["ruleset", "request", "excludeSources", 1],
      "galaxy-guide-errata",
      "ruleset.request.excludeSources[1]",
      'repeats "galaxy-guide-errata"',
    ],
    [
      "an excluded source that is also requested",
      ["ruleset", "request", "excludeSources", 1],
      "player-core-errata",
      "ruleset.request.excludeSources[1]",
      'is also in ruleset.request.sources (got "player-core-errata")',
    ],
    [
      "empty pins",
      ["ruleset", "pins"],
      [],
      "ruleset.pins",
      "must not be empty",
    ],
    [
      "a malformed pin",
      ["ruleset", "pins", 1],
      "player-core-errata@2025-10-1",
      "ruleset.pins[1]",
      'must be a pin "<source id>@<YYYY-MM-DD>" (got "player-core-errata@2025-10-1")',
    ],
    [
      "a pin with no source id",
      ["ruleset", "pins", 1],
      "@2025-10-01",
      "ruleset.pins[1]",
      'must be a pin "<source id>@<YYYY-MM-DD>" (got "@2025-10-01")',
    ],
    [
      "added not a list",
      ["ruleset", "added"],
      {},
      "ruleset.added",
      "must be a list (got an object)",
    ],
    [
      "an added entry not an object",
      ["ruleset", "added", 0],
      PIN,
      "ruleset.added[0]",
      `must be an object (got "${PIN}")`,
    ],
    [
      "an added entry without pin",
      ["ruleset", "added", 0, "pin"],
      undefined,
      "ruleset.added[0].pin",
      "is required",
    ],
    [
      "an added entry without from",
      ["ruleset", "added", 0, "from"],
      undefined,
      "ruleset.added[0].from",
      "is required",
    ],
    [
      "an added entry without reason",
      ["ruleset", "added", 0, "reason"],
      undefined,
      "ruleset.added[0].reason",
      "is required",
    ],
    [
      "an unknown added key",
      ["ruleset", "added", 0, "extra"],
      1,
      "ruleset.added[0].extra",
      "is not allowed",
    ],
    [
      "an added pin not in pins",
      ["ruleset", "added", 0, "pin"],
      "other@2025-01-01",
      "ruleset.added[0].pin",
      'is not in ruleset.pins (got "other@2025-01-01")',
    ],
    [
      "an added from not in pins",
      ["ruleset", "added", 0, "from"],
      "other@2025-01-01",
      "ruleset.added[0].from",
      'is not in ruleset.pins (got "other@2025-01-01")',
    ],
    [
      "a malformed added pin",
      ["ruleset", "added", 0, "pin"],
      "other",
      "ruleset.added[0].pin",
      'must be a pin "<source id>@<YYYY-MM-DD>" (got "other")',
    ],
    [
      "a bad reason",
      ["ruleset", "added", 0, "reason"],
      "because",
      "ruleset.added[0].reason",
      'must be one of core, requires, amend-target, errata, earlier-release, as-of (got "because")',
    ],
    [
      "an entityId",
      ["ruleset", "added", 0, "entityId"],
      "feat.x",
      "ruleset.added[0].entityId",
      "is not allowed",
    ],
    [
      "a referrerId",
      ["ruleset", "added", 0, "referrerId"],
      "feat.y",
      "ruleset.added[0].referrerId",
      "is not allowed",
    ],
    [
      "variants not a list",
      ["ruleset", "variants"],
      null,
      "ruleset.variants",
      "must be a list (got null)",
    ],
    [
      "a variant not starting variant.",
      ["ruleset", "variants", 0],
      "feat.free-archetype",
      "ruleset.variants[0]",
      'must be an entity id starting "variant." (got "feat.free-archetype")',
    ],
    [
      "a variant that is not an entity id",
      ["ruleset", "variants", 0],
      "variant.",
      "ruleset.variants[0]",
      'must be an entity id starting "variant." (got "variant.")',
    ],
    [
      "a duplicate variant",
      ["ruleset", "variants", 1],
      "variant.free-archetype",
      "ruleset.variants[1]",
      'repeats "variant.free-archetype"',
    ],
  ])("[CHAR-002] %s", (_, path, value, problemPath, message) => {
    expectOnly(edit(FULL, path, value), problemPath, message);
  });

  it("[CHAR-002] a duplicate pin, with added entries that only name the other", () => {
    const doc = edit(withPins([PIN, ERRATA, PIN]), ["ruleset", "added"], []);
    expectOnly(doc, "ruleset.pins[2]", `repeats "${PIN}"`);
  });

  it("[CHAR-002] request pins: empty, malformed, repeated and not in pins", () => {
    const request = (pins: Json): Json =>
      setFull(["ruleset", "request"], { pins });
    expectOnly(request([]), "ruleset.request.pins", "must not be empty");
    expectOnly(
      request("x"),
      "ruleset.request.pins",
      'must be a list (got "x")',
    );
    expectOnly(
      request([PIN, "x@1"]),
      "ruleset.request.pins[1]",
      'must be a pin "<source id>@<YYYY-MM-DD>" (got "x@1")',
    );
    expectOnly(
      request([PIN, PIN]),
      "ruleset.request.pins[1]",
      `repeats "${PIN}"`,
    );
    expectOnly(
      request([PIN, "other@2025-01-01"]),
      "ruleset.request.pins[1]",
      'is not in ruleset.pins (got "other@2025-01-01")',
    );
  });

  it("[CHAR-002] a duplicate added pin", () => {
    const entry = { pin: PIN, from: ERRATA, reason: "errata" };
    expectOnly(
      setFull(["ruleset", "added"], [entry, entry]),
      "ruleset.added[1].pin",
      `repeats "${PIN}"`,
    );
  });

  it("[CHAR-002] a malformed pins list gives no membership problems", () => {
    expectOnly(
      withPins([PIN, "bad"]),
      "ruleset.pins[1]",
      'must be a pin "<source id>@<YYYY-MM-DD>" (got "bad")',
    );
    expectOnly(withPins([]), "ruleset.pins", "must not be empty");
    expectOnly(
      setFull(["ruleset", "pins"], 5),
      "ruleset.pins",
      "must be a list (got 5)",
    );
  });

  it("[CHAR-002] a malformed added entry gives no membership or repeat problems", () => {
    const bad = { pin: "other@2025-01-01", from: ERRATA, reason: "because" };
    const repeated = { pin: PIN, from: ERRATA, reason: "because" };
    const first = { pin: PIN, from: ERRATA, reason: "errata" };
    expectOnly(
      setFull(["ruleset", "added"], [first, repeated]),
      "ruleset.added[1].reason",
      'must be one of core, requires, amend-target, errata, earlier-release, as-of (got "because")',
    );
    expectOnly(
      setFull(["ruleset", "added"], [bad, first]),
      "ruleset.added[0].reason",
      'must be one of core, requires, amend-target, errata, earlier-release, as-of (got "because")',
    );
  });
});

describe("validateV3 choices", () => {
  const choice = (
    slot: string,
    level: number,
    extra: { [k: string]: Json } = {},
  ): { [k: string]: Json } => ({
    slot,
    level,
    picks: ["feat.x"],
    ...extra,
  });

  it.each(["character/ancestry", "feat.x/terrain", "a.b.c/d-e"])(
    "[CHAR-003] slot %j",
    (slot) => {
      expectValid(withChoices([choice(slot, 1)]));
    },
  );

  it.each([
    "Feat.x/a",
    "feat.x/",
    "feat/x",
    "feat.x/a/b",
    "/a",
    "feat.x",
    "feat.x/A",
    "character/a\n",
    5,
  ])("[CHAR-003] slot %j", (slot) => {
    expectOnly(
      withChoices([{ slot, level: 1, picks: ["feat.x"] }]),
      "choices[0].slot",
      `must be "<grantor>/<choice id>" with "character" or an entity id and a slug (got ${JSON.stringify(slot)})`,
    );
  });

  it.each([
    [21, "21"],
    [-1, "-1"],
    [0.5, "0.5"],
    ["1", '"1"'],
    [null, "null"],
    [false, "false"],
    [2 ** 53, "9007199254740992"],
  ])("[CHAR-003] choice level %j", (level, shown) => {
    expectOnly(
      withChoices([{ slot: "character/a", level, picks: ["feat.x"] }]),
      "choices[0].level",
      `${LEVELS} (got ${shown})`,
    );
  });

  it("[CHAR-003] choice level 0 and -0", () => {
    const file = expectValid(
      withChoices([choice("character/a", 0), choice("character/b", -0)]),
    );
    expect(file.choices.map((c) => Object.is(c.level, 0))).toEqual([
      true,
      true,
    ]);
  });

  it("[CHAR-003] a choice level above the character's level", () => {
    const doc = edit(
      withChoices([choice("character/a", 3), choice("character/b", 4)]),
      ["level"],
      3,
    );
    expectOnly(
      doc,
      "choices[1].level",
      "must be at most the character's level, 3 (got 4)",
    );
  });

  it("[CHAR-003] an invalid character level gives no choice level problems", () => {
    const doc = edit(withChoices([choice("character/a", 3)]), ["level"], -1);
    expectOnly(doc, "level", `${LEVELS} (got -1)`);
  });

  it.each([
    [
      "choices not a list",
      ["choices"],
      {},
      "choices",
      "must be a list (got an object)",
    ],
    [
      "an entry not an object",
      ["choices", 0],
      "x",
      "choices[0]",
      'must be an object (got "x")',
    ],
    [
      "no slot",
      ["choices", 0, "slot"],
      undefined,
      "choices[0].slot",
      "is required",
    ],
    [
      "no level",
      ["choices", 0, "level"],
      undefined,
      "choices[0].level",
      "is required",
    ],
    [
      "no picks",
      ["choices", 0, "picks"],
      undefined,
      "choices[0].picks",
      "is required",
    ],
    [
      "an unknown key",
      ["choices", 0, "extra"],
      1,
      "choices[0].extra",
      "is not allowed",
    ],
    [
      "a via that is not a string",
      ["choices", 0, "via"],
      1,
      "choices[0].via",
      "must be a string (got 1)",
    ],
  ])("[CHAR-003] %s", (_, path, value, problemPath, message) => {
    const base = withChoices([choice("character/a", 1)]);
    expectOnly(edit(base, path, value), problemPath, message);
  });

  it("[CHAR-003] a duplicate key", () => {
    expectOnly(
      withChoices([
        choice("character/a", 1),
        choice("character/a", 1, { picks: ["feat.y"] }),
      ]),
      "choices[1]",
      'repeats the key "character/a@1"',
    );
  });

  it.each([
    ["a choice", "character/b@1"],
    ["a choice of level 0", "item.a/b@0"],
    ["a choice of the highest level", "character/b@20"],
    ["a chain", "character/b@1>feat.y/c@1>feat.z/d@2"],
    ["a chain that names its own slot", "feat.x/a@1>feat.x/a@1"],
  ])("[CHAR-003] a via that names no entry is read: %s", (_, via) => {
    const file = expectValid(withChoices([choice("feat.x/a", 1, { via })]));
    expect(file.choices.map(choiceKey)).toEqual([`${via}>feat.x/a@1`]);
  });

  it.each([
    ["empty", ""],
    ["a slot without a level", "character/b"],
    ["an entity id", "feat.x"],
    ["a bad grantor", "Feat.x/a@1"],
    ["a bad choice id", "feat.x/A@1"],
    ["a level above the maximum", "character/b@21"],
    ["a level with a leading zero", "character/b@01"],
    ["a level that is no number", "character/b@one"],
    ["an empty first key", ">character/b@1"],
    ["an empty last key", "character/b@1>"],
    ["a bad key within a chain", "character/b@1>feat.y@1>feat.z/d@1"],
    ["spaces around the separator", "character/b@1 > feat.y/c@1"],
  ])("[CHAR-003] one problem for a malformed via: %s", (_, via) => {
    expectOnly(
      withChoices([choice("feat.x/a", 1, { via })]),
      "choices[0].via",
      `${VIA} (got ${JSON.stringify(via)})`,
    );
  });

  it.each([1, 2])(
    "[CHAR-003] format %i reads a via that names no entry and reports a malformed one",
    (format) => {
      const file = (via: string) =>
        edit(withChoices([choice("feat.x/a", 1, { via })]), ["format"], format);
      const read = format === 1 ? validateV1 : validateV2;
      expect(read(file("character/b@1")).problems).toEqual([]);
      expect(read(file("character/b")).problems).toEqual([
        { path: "choices[0].via", message: `${VIA} (got "character/b")` },
      ]);
    },
  );

  it("[CHAR-003] two grants of one repeatable feat at one level, each with its own child", () => {
    const file = expectValid(
      withChoices([
        choice("feat.x/a", 2, {
          via: "character/skill-feat@2",
          picks: [{ option: "underground" }],
        }),
        choice("feat.x/a", 2, {
          via: "character/general-feat@2",
          picks: [{ option: "aquatic" }],
        }),
        choice("character/skill-feat", 2, { picks: ["feat.x"] }),
        choice("character/general-feat", 2, { picks: ["feat.x"] }),
      ]),
    );
    expect(file.choices.map(choiceKey)).toEqual([
      "character/general-feat@2",
      "character/general-feat@2>feat.x/a@2",
      "character/skill-feat@2",
      "character/skill-feat@2>feat.x/a@2",
    ]);
  });

  it("[CHAR-003] a malformed entry that another names by via gives only its own problem", () => {
    expectOnly(
      withChoices([
        choice("feat.x/a", 1, { picks: [] }),
        choice("feat.y/b", 1, { via: "feat.x/a@1" }),
      ]),
      "choices[0].picks",
      "must not be empty",
    );
  });

  it("[CHAR-003] a duplicate key where one entry is malformed gives only its own problem", () => {
    expectOnly(
      withChoices([
        choice("character/a", 1),
        choice("character/a", 1, { picks: [] }),
      ]),
      "choices[1].picks",
      "must not be empty",
    );
  });

  it("[CHAR-010] returns choices sorted by level, then key by UTF-16 code unit", () => {
    const file = expectValid(
      withChoices([
        choice("character/b", 2),
        choice("feat.z/a", 1),
        choice("character/z", 1, { via: "feat.z/a@1" }),
        choice("character/a", 10),
        choice("character/b-a", 2),
        choice("character/a", 1),
      ]),
    );
    expect(file.choices.map(choiceKey)).toEqual([
      "character/a@1",
      "feat.z/a@1",
      "feat.z/a@1>character/z@1",
      "character/b-a@2",
      "character/b@2",
      "character/a@10",
    ]);
  });

  it("[CHAR-010] sorts the full document's choices", () => {
    expect(expectValid(FULL).choices.map(choiceKey)).toEqual([
      "ancestry.android/free-boost@1",
      "background.x/lore@1",
      "character/ancestry@1",
      "class.mystic/repertoire@1",
      "character/skill-feat@2",
      "character/skill-feat@2>feat.terrain-expertise/terrain@2",
    ]);
  });
});

describe("validateV3 picks", () => {
  const picks = (list: Json): Json =>
    withChoices([{ slot: "character/a", level: 1, picks: list }]);

  it("[CHAR-004] accepts each pick kind, in the order given", () => {
    const list = [
      "feat.x",
      { lore: "Spacefaring" },
      { attribute: "strength" },
      { option: "underground" },
      { spell: "spell.x", rank: 1 },
      { spell: "spell.x", rank: 10 },
    ];
    expect(expectValid(picks(list)).choices[0]?.picks).toEqual(list);
  });

  it.each([
    "strength",
    "dexterity",
    "constitution",
    "intelligence",
    "wisdom",
    "charisma",
  ])("[CHAR-004] attribute %s", (attribute) => {
    expectValid(picks([{ attribute }]));
  });

  const SHAPE =
    "must be an entity id, {lore}, {attribute}, {option}, {owned} or {spell, rank}";

  it.each([
    ["an empty list", [], "choices[0].picks", "must not be empty"],
    [
      "not a list",
      "feat.x",
      "choices[0].picks",
      'must be a list (got "feat.x")',
    ],
    [
      "a bad entity id",
      ["Feat.x"],
      "choices[0].picks[0]",
      `${SHAPE} (got "Feat.x")`,
    ],
    ["a number", [5], "choices[0].picks[0]", `${SHAPE} (got 5)`],
    ["null", [null], "choices[0].picks[0]", `${SHAPE} (got null)`],
    ["a list", [["feat.x"]], "choices[0].picks[0]", `${SHAPE} (got a list)`],
    [
      "an empty object",
      [{}],
      "choices[0].picks[0]",
      `${SHAPE} (got an object)`,
    ],
    [
      "a two-key pick",
      [{ lore: "a", option: "b" }],
      "choices[0].picks[0]",
      `${SHAPE} (got an object)`,
    ],
    [
      "an unknown kind",
      [{ feat: "feat.x" }],
      "choices[0].picks[0]",
      `${SHAPE} (got an object)`,
    ],
    [
      "a lore pick with an extra key",
      [{ lore: "a", rank: 1 }],
      "choices[0].picks[0].rank",
      "is not allowed",
    ],
    [
      "an empty lore topic",
      [{ lore: "" }],
      "choices[0].picks[0].lore",
      "must not be empty",
    ],
    [
      "a 101-code-point lore topic",
      [{ lore: "\u{1F600}".repeat(101) }],
      "choices[0].picks[0].lore",
      "must be at most 100 code points (got 101)",
    ],
    [
      "a capitalised attribute",
      [{ attribute: "Strength" }],
      "choices[0].picks[0].attribute",
      'must be one of strength, dexterity, constitution, intelligence, wisdom, charisma (got "Strength")',
    ],
    [
      "a capitalised option",
      [{ option: "Under-ground" }],
      "choices[0].picks[0].option",
      'must be a slug (got "Under-ground")',
    ],
    [
      "a spell without rank",
      [{ spell: "spell.x" }],
      "choices[0].picks[0].rank",
      "is required",
    ],
    [
      "a bad spell id",
      [{ spell: "spell", rank: 1 }],
      "choices[0].picks[0].spell",
      'must be an entity id (got "spell")',
    ],
    [
      "rank 0",
      [{ spell: "spell.x", rank: 0 }],
      "choices[0].picks[0].rank",
      "must be an integer from 1 to 10 (got 0)",
    ],
    [
      "rank 11",
      [{ spell: "spell.x", rank: 11 }],
      "choices[0].picks[0].rank",
      "must be an integer from 1 to 10 (got 11)",
    ],
    [
      "rank 1.5",
      [{ spell: "spell.x", rank: 1.5 }],
      "choices[0].picks[0].rank",
      "must be an integer from 1 to 10 (got 1.5)",
    ],
    [
      "rank -0",
      [{ spell: "spell.x", rank: -0 }],
      "choices[0].picks[0].rank",
      "must be an integer from 1 to 10 (got 0)",
    ],
    [
      'rank "1"',
      [{ spell: "spell.x", rank: "1" }],
      "choices[0].picks[0].rank",
      'must be an integer from 1 to 10 (got "1")',
    ],
    [
      "rank null",
      [{ spell: "spell.x", rank: null }],
      "choices[0].picks[0].rank",
      "must be an integer from 1 to 10 (got null)",
    ],
    [
      "rank false",
      [{ spell: "spell.x", rank: false }],
      "choices[0].picks[0].rank",
      "must be an integer from 1 to 10 (got false)",
    ],
    [
      "rank 2**53",
      [{ spell: "spell.x", rank: 2 ** 53 }],
      "choices[0].picks[0].rank",
      "must be an integer from 1 to 10 (got 9007199254740992)",
    ],
    [
      "a repeated entity id",
      ["feat.x", "feat.x"],
      "choices[0].picks[1]",
      "repeats an earlier pick",
    ],
    [
      "a repeated attribute",
      [{ attribute: "wisdom" }, { attribute: "wisdom" }],
      "choices[0].picks[1]",
      "repeats an earlier pick",
    ],
    [
      "a repeated option",
      [{ option: "a" }, { option: "a" }],
      "choices[0].picks[1]",
      "repeats an earlier pick",
    ],
    [
      "a repeated spell",
      [
        { spell: "spell.x", rank: 1 },
        { spell: "spell.x", rank: 1 },
      ],
      "choices[0].picks[1]",
      "repeats an earlier pick",
    ],
    [
      "a lore topic repeated in another case",
      [{ lore: "Spacefaring" }, { lore: "spacefaring" }],
      "choices[0].picks[1]",
      "repeats an earlier pick",
    ],
    [
      "a lore topic repeated in NFD",
      [{ lore: "Caf\u00E9" }, { lore: "cafe\u0301" }],
      "choices[0].picks[1]",
      "repeats an earlier pick",
    ],
  ])("[CHAR-004] %s", (_, list, path, message) => {
    expectOnly(picks(list), path, message);
  });

  it.each([
    [Number.NaN, "NaN"],
    [Number.POSITIVE_INFINITY, "Infinity"],
  ])("[CHAR-004] rank %s", (rank, shown) => {
    const doc = picks([{ spell: "spell.x", rank: 1 }]) as {
      choices: { picks: object[] }[];
    };
    const pick = doc.choices[0]?.picks[0];
    if (pick !== undefined) Object.assign(pick, { rank });
    expectOnly(
      doc,
      "choices[0].picks[0].rank",
      `must be an integer from 1 to 10 (got ${shown})`,
    );
  });

  it("[CHAR-004] keeps a lore topic as written", () => {
    const file = expectValid(picks([{ lore: "cafe\u0301" }]));
    expect(file.choices[0]?.picks).toEqual([{ lore: "cafe\u0301" }]);
  });

  it("[CHAR-004] one spell at two ranks, and kinds that share a value, are no repeat", () => {
    expectValid(
      picks([
        { spell: "spell.x", rank: 1 },
        { spell: "spell.x", rank: 2 },
        { option: "a" },
        { lore: "a" },
      ]),
    );
  });

  it("[CHAR-004] an attribute may repeat across entries", () => {
    expectValid(
      withChoices([
        { slot: "character/a", level: 1, picks: [{ attribute: "wisdom" }] },
        { slot: "character/b", level: 1, picks: [{ attribute: "wisdom" }] },
      ]),
    );
  });

  it("[CHAR-004] a malformed pick gives no repeat problem", () => {
    expectOnly(
      picks(["feat.x", { attribute: "x" }, "feat.y"]),
      "choices[0].picks[1].attribute",
      'must be one of strength, dexterity, constitution, intelligence, wisdom, charisma (got "x")',
    );
  });
});

describe("validateV3 details", () => {
  const details = (value: Json): Json => set(["details"], value);
  const KEYS = [...SINGLE_LINE_DETAILS, ...MULTI_LINE_DETAILS];

  it.each(KEYS)("[CHAR-006] accepts %s", (key) => {
    expect(expectValid(details({ [key]: "x" })).details).toEqual({
      [key]: "x",
    });
  });

  it("[CHAR-006] accepts every key at once and an empty object", () => {
    const all = Object.fromEntries(KEYS.map((k) => [k, `${k} value`]));
    expect(expectValid(details(all)).details).toEqual(all);
    expect(expectValid(details({})).details).toEqual({});
  });

  it.each(SINGLE_LINE_DETAILS)(
    "[CHAR-006] %s is single-line, 200 code points",
    (key) => {
      expectValid(details({ [key]: "\u{1F600}".repeat(200) }));
      expectOnly(
        details({ [key]: "a".repeat(201) }),
        `details.${key}`,
        "must be at most 200 code points (got 201)",
      );
      expectOnly(
        details({ [key]: "a\nb" }),
        `details.${key}`,
        "must not contain U+000A (a line break)",
      );
    },
  );

  it.each(MULTI_LINE_DETAILS)(
    "[CHAR-006] %s is multi-line, 5,000 code points",
    (key) => {
      expectValid(details({ [key]: `a\n${"\u{1F600}".repeat(4998)}` }));
      expectOnly(
        details({ [key]: `a\n${"b".repeat(4999)}` }),
        `details.${key}`,
        "must be at most 5000 code points (got 5001)",
      );
      expectOnly(
        details({ [key]: "a\n" }),
        `details.${key}`,
        "must not start or end with whitespace",
      );
    },
  );

  it.each([
    ["an unknown key", { mood: "x" }, "details.mood", "is not allowed"],
    ["a name key", { name: "x" }, "details.name", "is not allowed"],
    [
      "age as a number",
      { age: 25 },
      "details.age",
      "must be a string; quote it (got 25)",
    ],
    [
      "age as null",
      { age: null },
      "details.age",
      "must be a string; quote it (got null)",
    ],
    [
      "notes as a boolean",
      { notes: true },
      "details.notes",
      "must be a string; quote it (got true)",
    ],
    ["an empty value", { player: "" }, "details.player", "must not be empty"],
    [
      "a padded value",
      { player: "Sam " },
      "details.player",
      "must not start or end with whitespace",
    ],
    ["not an object", ["x"], "details", "must be an object (got a list)"],
  ])("[CHAR-006] %s", (_, value, path, message) => {
    expectOnly(details(value), path, message);
  });
});

describe("validateV3 history", () => {
  const rec = (extra: { [k: string]: Json }): { [k: string]: Json } => ({
    at: "2026-12-11T18:04:05Z",
    key: "character/a@1",
    before: null,
    after: ["feat.x"],
    ...extra,
  });
  const history = (records: Json[]): Json => set(["history"], records);
  const AT = 'must be a UTC time "YYYY-MM-DDTHH:MM:SSZ"';

  it("[CHAR-007] keeps every record, oldest first", () => {
    const file = expectValid(FULL);
    expect(file.history).toHaveLength(5);
    expect(file.history[4]).toEqual({
      at: "2026-12-20T09:00:00Z",
      field: "ruleset",
      before: {
        request: {
          pins: [{ sourceId: "player-core", releaseDate: "2025-07-30" }],
        },
        pins: [{ sourceId: "player-core", releaseDate: "2025-07-30" }],
        variants: [],
      },
      after: {
        request: { sources: ["player-core"] },
        pins: [{ sourceId: "player-core", releaseDate: "2025-07-30" }],
        variants: ["variant.free-archetype"],
      },
    });
  });

  it.each([
    "2024-02-29T00:00:00Z",
    "2000-02-29T23:59:59Z",
    "0000-02-29T00:00:00Z",
    "9999-12-31T23:59:59Z",
  ])("[CHAR-007] at %j", (time) => {
    expectValid(history([rec({ at: time })]));
  });

  it.each([
    "2026-02-30T00:00:00Z",
    "2025-02-29T00:00:00Z",
    "1900-02-29T00:00:00Z",
    "2026-04-31T00:00:00Z",
    "2026-13-01T00:00:00Z",
    "2026-00-01T00:00:00Z",
    "2026-01-00T00:00:00Z",
    "2026-12-11T24:00:00Z",
    "2026-12-11T23:60:00Z",
    "2026-12-11T23:59:60Z",
    "2026-12-11T18:04:05",
    "2026-12-11T18:04:05.000Z",
    "2026-12-11T18:04:05+00:00",
    "2026-12-11 18:04:05Z",
    "2026-12-11T18:04:05Z\n",
  ])("[CHAR-007] at %j", (time) => {
    expectOnly(
      history([rec({ at: time })]),
      "history[0].at",
      `${AT} (got ${JSON.stringify(time)})`,
    );
  });

  it("[CHAR-007] at that is not a string", () => {
    expectOnly(history([rec({ at: 0 })]), "history[0].at", `${AT} (got 0)`);
  });

  it("[CHAR-007] times never decrease", () => {
    expectValid(history([rec({}), rec({})]));
    expectOnly(
      history([rec({ at: "2026-12-11T18:04:06Z" }), rec({})]),
      "history[1].at",
      'must not be earlier than the record before it (got "2026-12-11T18:04:05Z")',
    );
  });

  it("[CHAR-007] an earlier malformed record is skipped when comparing times", () => {
    expectOnly(
      history([
        rec({ at: "2026-12-11T18:04:05Z" }),
        rec({ key: "x" }),
        rec({ at: "2026-12-11T18:04:06Z" }),
      ]),
      "history[1].key",
      'must be a choice key (got "x")',
    );
  });

  it.each([
    "character/a@0",
    "character/a@20",
    "feat.x/b@2",
    "character/skill-feat@2>feat.x/b@2",
    "character/a@1>feat.x/b@2>feat.y/c@3",
  ])("[CHAR-007] key %j", (key) => {
    expectValid(history([rec({ key })]));
  });

  it.each([
    "character/a",
    "character/a@21",
    "character/a@01",
    "character/a@-0",
    "Feat.x/a@1",
    "character/a@1>",
    ">character/a@1",
    "character/a@1\n",
    "character/a@1.0",
  ])("[CHAR-007] key %j", (key) => {
    expectOnly(
      history([rec({ key })]),
      "history[0].key",
      `must be a choice key (got ${JSON.stringify(key)})`,
    );
  });

  it.each([
    [
      "not a list",
      ["history"],
      {},
      "history",
      "must be a list (got an object)",
    ],
    [
      "a record not an object",
      ["history", 0],
      "x",
      "history[0]",
      'must be an object (got "x")',
    ],
    ["no at", ["history", 0, "at"], undefined, "history[0].at", "is required"],
    [
      "no before",
      ["history", 0, "before"],
      undefined,
      "history[0].before",
      "is required",
    ],
    [
      "no after",
      ["history", 0, "after"],
      undefined,
      "history[0].after",
      "is required",
    ],
    [
      "no key or field",
      ["history", 0, "key"],
      undefined,
      "history[0]",
      "must have key or field",
    ],
    [
      "both key and field",
      ["history", 0, "field"],
      "level",
      "history[0]",
      "must have either key or field, not both",
    ],
    [
      "an unknown key",
      ["history", 0, "extra"],
      1,
      "history[0].extra",
      "is not allowed",
    ],
    [
      "both null",
      ["history", 0, "after"],
      null,
      "history[0]",
      "must not have both before and after null",
    ],
    [
      "an empty after",
      ["history", 0, "after"],
      [],
      "history[0].after",
      "must not be empty",
    ],
    [
      "a string before",
      ["history", 0, "before"],
      "feat.x",
      "history[0].before",
      'must be null or a list (got "feat.x")',
    ],
    [
      "a bad pick",
      ["history", 0, "after", 0],
      "Feat.x",
      "history[0].after[0]",
      'must be an entity id, {lore}, {attribute}, {option}, {owned} or {spell, rank} (got "Feat.x")',
    ],
    [
      "a repeated pick",
      ["history", 0, "after", 1],
      "feat.x",
      "history[0].after[1]",
      "repeats an earlier pick",
    ],
  ])("[CHAR-007] a key record: %s", (_, path, value, problemPath, message) => {
    expectOnly(edit(history([rec({})]), path, value), problemPath, message);
  });

  const field = (name: Json, before: Json, after: Json): Json =>
    history([{ at: "2026-12-11T18:04:05Z", field: name, before, after }]);
  const SNAPSHOT = {
    request: { pins: ["player-core@2025-07-30"] },
    pins: ["player-core@2025-07-30"],
    variants: [],
  };

  it("[CHAR-007] field records", () => {
    expectValid(field("level", 0, 20));
    expectValid(field("name", "Kir", "Kira"));
    expectValid(field("ruleset", SNAPSHOT, SNAPSHOT));
  });

  it.each([
    [
      "field details",
      field("details", "a", "b"),
      "history[0].field",
      'must be level, name or ruleset (got "details")',
    ],
    [
      "field null",
      field(null, 1, 2),
      "history[0].field",
      "must be level, name or ruleset (got null)",
    ],
    [
      "level before null",
      field("level", null, 2),
      "history[0].before",
      `${LEVELS} (got null)`,
    ],
    [
      "level after 21",
      field("level", 1, 21),
      "history[0].after",
      `${LEVELS} (got 21)`,
    ],
    [
      "name after null",
      field("name", "Kira", null),
      "history[0].after",
      "must be a string (got null)",
    ],
    [
      "name before empty",
      field("name", "", "Kira"),
      "history[0].before",
      "must not be empty",
    ],
    [
      "ruleset before null",
      field("ruleset", null, SNAPSHOT),
      "history[0].before",
      "must be an object (got null)",
    ],
    [
      "ruleset with added",
      field("ruleset", { ...SNAPSHOT, added: [] }, SNAPSHOT),
      "history[0].before.added",
      "is not allowed",
    ],
    [
      "ruleset with a request pin not in its pins",
      field("ruleset", SNAPSHOT, {
        ...SNAPSHOT,
        request: { pins: ["other@2025-01-01"] },
      }),
      "history[0].after.request.pins[0]",
      'is not in history[0].after.pins (got "other@2025-01-01")',
    ],
    [
      "ruleset without variants",
      field(
        "ruleset",
        { request: SNAPSHOT.request, pins: SNAPSHOT.pins },
        SNAPSHOT,
      ),
      "history[0].before.variants",
      "is required",
    ],
  ])("[CHAR-007] %s", (_, doc, path, message) => {
    expectOnly(doc, path, message);
  });
});

describe("validateV3 robustness", () => {
  it.each([
    [
      "a nested list 10,000 deep in a pick",
      () => {
        let deep: Json = [];
        for (let i = 0; i < 10_000; i++) deep = [deep];
        return withChoices([{ slot: "character/a", level: 1, picks: [deep] }]);
      },
    ],
    [
      "a nested object 10,000 deep in an unknown key",
      () => {
        let deep: Json = {};
        for (let i = 0; i < 10_000; i++) deep = { a: deep };
        return set(["extra"], deep);
      },
    ],
  ])("[CHAR-001] finishes on %s", (_, build) => {
    expect(one(build())).toHaveLength(1);
  });

  it("[CHAR-003] finishes on 100,000 choices and reports every problem", () => {
    const valid = withChoices(
      Array.from({ length: 100_000 }, (_, i) =>
        i === 0
          ? { slot: "character/c0", level: 1, picks: ["feat.x"] }
          : {
              slot: `character/c${i}`,
              level: 1,
              via: "character/c0@1",
              picks: ["feat.x"],
            },
      ),
    );
    expect(validateV3(valid).problems).toEqual([]);
    const bad = withChoices(
      Array.from({ length: 100_000 }, (_, i) => ({
        slot: `x${i}`,
        level: 1,
        picks: ["feat.x"],
      })),
    );
    expect(validateV3(bad).problems).toHaveLength(100_000);
  });

  it.each([
    ["variants", ["ruleset", "variants"], (i: number) => `variant.v${i}`],
    ["sources", ["ruleset", "request"], undefined],
  ] as const)("[CHAR-002] finishes on 100,000 %s", (_, path, name) => {
    const list = Array.from({ length: 100_000 }, (_, i) =>
      (name ?? ((n: number) => `s${n}`))(i),
    );
    const doc =
      name === undefined ? set(path, { sources: list }) : set(path, list);
    expect(one(doc)).toEqual([]);
  });

  const NOT_OBJECT = (path: string, got: string): Problem => ({
    path,
    message: `must be an object (got ${got})`,
  });
  it.each([
    [
      "choices of nulls",
      set(["choices"], [null, null]),
      [NOT_OBJECT("choices[0]", "null"), NOT_OBJECT("choices[1]", "null")],
    ],
    [
      "a ruleset of lists",
      set(["ruleset"], {
        request: [],
        pins: [[]],
        added: [[]],
        variants: [[]],
      }),
      [
        {
          path: "ruleset.pins[0]",
          message: 'must be a pin "<source id>@<YYYY-MM-DD>" (got a list)',
        },
        NOT_OBJECT("ruleset.request", "a list"),
        NOT_OBJECT("ruleset.added[0]", "a list"),
        {
          path: "ruleset.variants[0]",
          message: 'must be an entity id starting "variant." (got a list)',
        },
      ],
    ],
    [
      "history of lists",
      set(["history"], [[], [null]]),
      [NOT_OBJECT("history[0]", "a list"), NOT_OBJECT("history[1]", "a list")],
    ],
    [
      "picks of objects",
      withChoices([
        {
          slot: "character/a",
          level: 1,
          picks: [{ spell: {}, rank: {} }, { lore: [] }],
        },
      ]),
      [
        {
          path: "choices[0].picks[0].spell",
          message: "must be an entity id (got an object)",
        },
        {
          path: "choices[0].picks[0].rank",
          message: "must be an integer from 1 to 10 (got an object)",
        },
        {
          path: "choices[0].picks[1].lore",
          message: "must be a string (got a list)",
        },
      ],
    ],
    [
      "details of objects",
      set(["details"], { notes: { a: 1 }, age: [] }),
      [
        {
          path: "details.age",
          message: "must be a string; quote it (got a list)",
        },
        {
          path: "details.notes",
          message: "must be a string; quote it (got an object)",
        },
      ],
    ],
  ])("[CHAR-001] reports problems, never throws, on %s", (_, doc, problems) => {
    expect(validateV3(doc)).toEqual({ problems });
  });

  it("[CHAR-001] never changes its input, and its output shares nothing with it", () => {
    const input = deepFreeze(copy(FULL));
    const before = JSON.stringify(input);
    const file = expectValid(input);
    expect(JSON.stringify(input)).toBe(before);
    const choices = input["choices"] as Json[];
    const picks = file.choices.map((c) => c.picks);
    for (const entry of choices) {
      const list = (entry as { picks: Json[] }).picks;
      expect(picks.includes(list as never)).toBe(false);
    }
    expect(file.details).not.toBe(input["details"]);
  });

  it("[CHAR-001] reads only own keys", () => {
    const proto = { level: 3 };
    const doc = Object.assign(Object.create(proto) as object, drop(["level"]));
    expectOnly(doc, "level", "is required");
  });
});

describe("validateV3: independent problems", () => {
  it("[CHAR-007] checks a record's before and after when its at is invalid", () => {
    const doc = set(
      ["history"],
      [{ at: "now", key: "character/ancestry@1", before: 99, after: null }],
    );
    expect(one(doc)).toEqual([
      {
        path: "history[0].at",
        message: 'must be a UTC time "YYYY-MM-DDTHH:MM:SSZ" (got "now")',
      },
      { path: "history[0].before", message: "must be null or a list (got 99)" },
    ]);
  });

  it("[CHAR-002] reports a repeated added pin when pins has a malformed entry", () => {
    const pin = "player-core@2025-07-30";
    const doc = edit(
      set(["ruleset", "pins"], [pin, "bad"]),
      ["ruleset", "added"],
      [
        { pin, from: pin, reason: "errata" },
        { pin, from: pin, reason: "errata" },
      ],
    );
    expect(one(doc)).toEqual([
      {
        path: "ruleset.pins[1]",
        message: 'must be a pin "<source id>@<YYYY-MM-DD>" (got "bad")',
      },
      { path: "ruleset.added[1].pin", message: `repeats "${pin}"` },
    ]);
  });
});

/** MINIMAL with this inventory. */
const withInventory = (inventory: Json): Json => set(["inventory"], inventory);
/** MINIMAL with one carried item that has these further keys; `undefined` drops a key. */
const entry = (keys: { [k: string]: Json | undefined }): Json =>
  withInventory([
    copy({ id: "a", item: "gear.lamp", state: "carried", ...keys }) as Json,
  ]);
/** MINIMAL with one granted gear entry. */
const granted = (keys: { [k: string]: Json }): Json =>
  set(["grantedGear"], [{ of: "granted:gear.lamp", ...keys }]);

const STATES =
  "must be one of worn, held, wielded, carried, implanted, elsewhere";
const GRADE_NAMES =
  "must be one of commercial, tactical, advanced, superior, elite, ultimate, paragon";
const SIZE_NAMES =
  "must be one of tiny, small, medium, large, huge, gargantuan";
const PLACE =
  'must be an inventory id, a granted or built-in address, "body", "none" or "companion:<id>"';
const ADDRESS = "must be a granted or built-in address";

describe("validateV3 inventory", () => {
  it("[CHAR-013] builds each entry from the document", () => {
    const file = expectValid(FULL);
    expect(file.inventory).toEqual(FULL["inventory"]);
    expect(file.grantedGear).toEqual(FULL["grantedGear"]);
  });

  it("[CHAR-013] keeps absent keys absent", () => {
    const file = expectValid(entry({}));
    expect(Object.keys(file.inventory[0] ?? {})).toEqual([
      "id",
      "item",
      "state",
    ]);
  });

  it.each<[string, { [k: string]: Json | undefined }]>([
    ["in the body without a state", { in: "body", state: undefined }],
    ["in an entry that does not exist", { in: "ghost", state: undefined }],
    ["with a companion", { in: "companion:rex", state: undefined }],
    ["in a granted item", { in: "granted:armor.suit", state: undefined }],
    [
      "in a further copy of a granted item",
      { in: "granted:armor.suit@class.x", state: undefined },
    ],
    [
      "in a copy that a nested choice granted",
      { in: "granted:armor.suit@character/a@1>feat.x/b@1", state: undefined },
    ],
    ["in a built-in part", { in: "ghost+vest", state: undefined }],
    [
      "in a part of a part of a granted item",
      { in: "granted:armor.suit@class.x+vest+pouch", state: undefined },
    ],
    ["taken out, with a state", { in: "none" }],
    ["in a host with a state that means nothing there", { in: "b" }],
    ["in the body with a state", { in: "body", state: "worn" }],
    ["with the least quantity", { quantity: 1 }],
    ["with the greatest quantity", { quantity: 10_000 }],
    ["a slot without a place", { slot: "barrel" }],
    [
      "a material whose id is of another kind",
      { material: { id: "item.x", grade: "low" } },
    ],
    [
      "a custom item with an unknown slot kind",
      {
        item: undefined,
        custom: { name: "Box", installsInto: ["no-such-kind"] },
      },
    ],
    [
      "a custom item with only a name",
      { item: undefined, custom: { name: "Box" } },
    ],
    [
      "a custom item of the least bulk and price",
      { item: undefined, custom: { name: "Box", bulk: 0, price: 0 } },
    ],
    [
      "a custom item of the greatest bulk and price",
      {
        item: undefined,
        custom: { name: "Box", bulk: 100, price: 10_000_000 },
      },
    ],
  ])("[CHAR-013] accepts an entry %s", (_, keys) => {
    expectValid(entry(keys));
  });

  it("[CHAR-004] accepts an owned pick that names no entry", () => {
    const file = expectValid(
      withChoices([
        { slot: "feat.x/weapon", level: 1, picks: [{ owned: "ghost" }] },
      ]),
    );
    expect(file.choices[0]?.picks).toEqual([{ owned: "ghost" }]);
  });

  it.each<[string, { [k: string]: Json | undefined }, string, string]>([
    ["no id", { id: undefined }, "id", "is required"],
    ["a bad id", { id: "Lamp" }, "id", 'must be a slug (got "Lamp")'],
    ...["body", "none", "granted", "companion"].map(
      (id): [string, { [k: string]: Json }, string, string] => [
        `the id ${id}`,
        { id },
        "id",
        `must not be body, none, granted or companion (got "${id}")`,
      ],
    ),
    [
      "a bad item",
      { item: "Lamp" },
      "item",
      'must be an entity id (got "Lamp")',
    ],
    [
      "a quantity of 0",
      { quantity: 0 },
      "quantity",
      "must be an integer from 1 to 10000 (got 0)",
    ],
    [
      "a quantity of 10,001",
      { quantity: 10_001 },
      "quantity",
      "must be an integer from 1 to 10000 (got 10001)",
    ],
    [
      "the state invested",
      { state: "invested" },
      "state",
      `${STATES} (got "invested")`,
    ],
    [
      "no state and no place",
      { state: undefined },
      "state",
      "is required without in",
    ],
    [
      "no state, taken out",
      { state: undefined, in: "none" },
      "state",
      "is required with in: none",
    ],
    [
      "invested as text",
      { invested: "yes" },
      "invested",
      'must be true or false (got "yes")',
    ],
    [
      "shoddy as a number",
      { shoddy: 1 },
      "shoddy",
      "must be true or false (got 1)",
    ],
    ...[
      "granted:",
      "granted:lamp",
      "granted:gear.lamp@",
      "granted:gear.lamp@Bad",
      "granted:gear.lamp+",
      "Bad",
      "",
      "b+Bad",
      "b++c",
      "body+vest",
      "none+vest",
      "companion+vest",
      "companion:",
      "companion:rex+vest",
      "companion:Rex",
    ].map((place): [string, { [k: string]: Json }, string, string] => [
      `the place "${place}"`,
      { in: place },
      "in",
      `${PLACE} (got "${place}")`,
    ]),
    [
      "a malformed place and no state",
      { in: "granted:", state: undefined },
      "in",
      `${PLACE} (got "granted:")`,
    ],
    ["a place that is not text", { in: 3 }, "in", `${PLACE} (got 3)`],
    [
      "a bad slot",
      { in: "b", slot: "Bad" },
      "slot",
      'must be a slug (got "Bad")',
    ],
    [
      "an unknown grade",
      { grade: "shiny" },
      "grade",
      `${GRADE_NAMES} (got "shiny")`,
    ],
    ["an unknown size", { size: "vast" }, "size", `${SIZE_NAMES} (got "vast")`],
    [
      "an unknown material grade",
      { material: { id: "material.x", grade: "tactical" } },
      "material.grade",
      'must be one of low, standard, high (got "tactical")',
    ],
    [
      "a material without a grade",
      { material: { id: "material.x" } },
      "material.grade",
      "is required",
    ],
    [
      "a bad material id",
      { material: { id: "x", grade: "low" } },
      "material.id",
      'must be an entity id (got "x")',
    ],
    [
      "a stolen item",
      { acquired: "stolen" },
      "acquired",
      'must be one of bought, found (got "stolen")',
    ],
    ["an unknown key", { colour: "red" }, "colour", "is not allowed"],
    [
      "choices that are not a list",
      { choices: "x" },
      "choices",
      'must be a list (got "x")',
    ],
    [
      "a choice above the character's level",
      { choices: [{ slot: "gear.lamp/x", level: 1, picks: ["feat.x"] }] },
      "choices[0].level",
      "must be at most the character's level, 0 (got 1)",
    ],
    [
      "a malformed via",
      {
        choices: [
          {
            slot: "gear.lamp/x",
            level: 0,
            via: "gear.lamp/y",
            picks: ["feat.x"],
          },
        ],
      },
      "choices[0].via",
      `${VIA} (got "gear.lamp/y")`,
    ],
  ])("[CHAR-013] one problem: %s", (_, keys, path, message) => {
    expectOnly(entry(keys), `inventory[0].${path}`, message);
  });

  it.each<[string, { [k: string]: Json }, string, string]>([
    ["no name", {}, "name", "is required"],
    ["an empty name", { name: "" }, "name", "must not be empty"],
    ["an unknown key", { name: "Box", weight: 3 }, "weight", "is not allowed"],
    [
      "a fractional bulk",
      { name: "Box", bulk: 1.5 },
      "bulk",
      'must be an integer from 0 to 100 or "L" (got 1.5)',
    ],
    [
      "a bulk above the maximum",
      { name: "Box", bulk: 101 },
      "bulk",
      'must be an integer from 0 to 100 or "L" (got 101)',
    ],
    [
      "a lowercase light bulk",
      { name: "Box", bulk: "l" },
      "bulk",
      'must be an integer from 0 to 100 or "L" (got "l")',
    ],
    [
      "a negative price",
      { name: "Box", price: -1 },
      "price",
      "must be an integer from 0 to 10000000 (got -1)",
    ],
    [
      "a bad slot kind",
      { name: "Box", installsInto: ["Bad"] },
      "installsInto[0]",
      'must be a slug (got "Bad")',
    ],
  ])(
    "[CHAR-013] one problem in a custom item: %s",
    (_, custom, path, message) => {
      expectOnly(
        entry({ item: undefined, custom }),
        `inventory[0].custom.${path}`,
        message,
      );
    },
  );

  it("[CHAR-013] one problem when an entry has both item and custom, or neither", () => {
    expectOnly(
      entry({ custom: { name: "Box" } }),
      "inventory[0]",
      "must have either item or custom, not both",
    );
    expectOnly(
      entry({ item: undefined }),
      "inventory[0]",
      "must have item or custom",
    );
  });

  it("[CHAR-013] one problem for a repeated id, at the later entry", () => {
    const lamp = { id: "a", item: "gear.lamp", state: "carried" };
    expectOnly(withInventory([lamp, lamp]), "inventory[1].id", 'repeats "a"');
  });

  it("[CHAR-013] an entry with another problem doesn't count as a repeat", () => {
    const lamp = { id: "a", item: "gear.lamp", state: "carried" };
    const broken = { id: "a", state: "carried" };
    for (const inventory of [
      [broken, lamp],
      [lamp, broken],
    ])
      expectOnly(
        withInventory(inventory),
        `inventory[${inventory.indexOf(broken)}]`,
        "must have item or custom",
      );
  });

  it("[CHAR-013] one problem for an inventory, or an entry, of another type", () => {
    expectOnly(
      withInventory({}),
      "inventory",
      "must be a list (got an object)",
    );
    expectOnly(
      withInventory(["lamp"]),
      "inventory[0]",
      'must be an object (got "lamp")',
    );
  });

  it("[CHAR-003] a gear entry's choices are a list of their own, and a via in one may name no entry", () => {
    const choice = { slot: "gear.lamp/x", level: 0, picks: ["feat.x"] };
    const under = { ...choice, slot: "feat.x/y", via: "gear.lamp/x@0" };
    expectValid(entry({ choices: [under] }));
    expectValid(
      edit(entry({ choices: [choice, under] }), ["choices"], [choice]),
    );
    expectOnly(
      entry({ choices: [choice, choice] }),
      "inventory[0].choices[1]",
      'repeats the key "gear.lamp/x@0"',
    );
  });
});

describe("validateV3 granted gear", () => {
  it.each([
    "granted:gear.lamp",
    "granted:gear.lamp@class.x",
    "granted:gear.lamp@character/a@1",
    "granted:gear.lamp+battery",
    "granted:gear.lamp@class.x+battery+cell",
    "a+battery",
    "a+battery+cell",
  ])("[CHAR-014] accepts of: %s", (of) => {
    expectValid(granted({ of }));
  });

  it("[CHAR-014] never requires a state", () => {
    expectValid(granted({ in: "none" }));
  });

  it.each<[string, { [k: string]: Json }, string, string]>([
    ["an inventory id", { of: "lamp" }, "of", `${ADDRESS} (got "lamp")`],
    ["body", { of: "body" }, "of", `${ADDRESS} (got "body")`],
    ["no entity", { of: "granted:" }, "of", `${ADDRESS} (got "granted:")`],
    ["a number", { of: 1 }, "of", `${ADDRESS} (got 1)`],
    ["a bad state", { state: "lost" }, "state", `${STATES} (got "lost")`],
    ["a bad place", { in: "Bad" }, "in", `${PLACE} (got "Bad")`],
    ["a bad slot", { slot: "Bad" }, "slot", 'must be a slug (got "Bad")'],
    ["a bad item", { item: "x" }, "item", 'must be an entity id (got "x")'],
    ["a bad grade", { grade: "x" }, "grade", `${GRADE_NAMES} (got "x")`],
    ["a quantity", { quantity: 2 }, "quantity", "is not allowed"],
  ])("[CHAR-014] one problem: %s", (_, keys, path, message) => {
    expectOnly(granted(keys), `grantedGear[0].${path}`, message);
  });

  it("[CHAR-014] one problem for a missing or repeated of", () => {
    expectOnly(
      set(["grantedGear"], [{ state: "worn" }]),
      "grantedGear[0].of",
      "is required",
    );
    expectOnly(
      set(["grantedGear"], [{ of: "a+b" }, { of: "a+b" }]),
      "grantedGear[1].of",
      'repeats "a+b"',
    );
  });
});

describe("validateV3 credits and hands", () => {
  it("[CHAR-015] accepts the limits", () => {
    expectValid(
      set(
        ["credits"],
        [
          { amount: -10_000_000, note: "x" },
          { amount: 10_000_000, note: "x".repeat(200) },
        ],
      ),
    );
    expect(expectValid(set(["hands"], 0)).hands).toBe(0);
    expect(expectValid(set(["hands"], 20)).hands).toBe(20);
  });

  it.each<[string, readonly Key[], Json, string, string]>([
    [
      "a fractional amount",
      ["credits"],
      [{ amount: 1.5, note: "x" }],
      "credits[0].amount",
      "must be an integer from -10000000 to 10000000 (got 1.5)",
    ],
    [
      "an amount above the maximum",
      ["credits"],
      [{ amount: 10_000_001, note: "x" }],
      "credits[0].amount",
      "must be an integer from -10000000 to 10000000 (got 10000001)",
    ],
    ["no note", ["credits"], [{ amount: 1 }], "credits[0].note", "is required"],
    [
      "an unknown key",
      ["credits"],
      [{ amount: 1, note: "x", at: "today" }],
      "credits[0].at",
      "is not allowed",
    ],
    [
      "21 hands",
      ["hands"],
      21,
      "hands",
      "must be an integer from 0 to 20 (got 21)",
    ],
    [
      "hands as null",
      ["hands"],
      null,
      "hands",
      "must be an integer from 0 to 20 (got null)",
    ],
  ])("[CHAR-015] one problem: %s", (_, path, value, problemPath, message) => {
    expectOnly(set(path, value), problemPath, message);
  });
});

describe("owned picks", () => {
  const owned = (pick: Json): Json =>
    withChoices([{ slot: "feat.x/weapon", level: 1, picks: [pick] }]);
  const PATH = "choices[0].picks[0]";
  const SHAPE =
    "must be an entity id, {lore}, {attribute}, {option}, {owned} or {spell, rank}";
  const OLD_SHAPE =
    "must be an entity id, {lore}, {attribute}, {option} or {spell, rank}";

  it.each<[string, Json, string, string]>([
    [
      "a bad id",
      { owned: "Rifle" },
      `${PATH}.owned`,
      'must be a slug (got "Rifle")',
    ],
    [
      "a reserved id",
      { owned: "body" },
      `${PATH}.owned`,
      'must not be body, none, granted or companion (got "body")',
    ],
    [
      "two kinds",
      { owned: "x", option: "y" },
      PATH,
      `${SHAPE} (got an object)`,
    ],
  ])("[CHAR-004] one problem: %s", (_, pick, path, message) => {
    expectOnly(owned(pick), path, message);
  });

  it("[CHAR-004] an owned pick never repeats within an entry", () => {
    expectOnly(
      withChoices([
        {
          slot: "feat.x/weapon",
          level: 1,
          picks: [{ owned: "x" }, { owned: "x" }],
        },
      ]),
      "choices[0].picks[1]",
      "repeats an earlier pick",
    );
  });

  it.each([
    [1, validateV1],
    [2, validateV2],
  ] as const)("[CHAR-009] format %i has no owned pick", (format, validate) => {
    expect(
      validate(edit(owned({ owned: "x" }), ["format"], format)).problems,
    ).toEqual([{ path: PATH, message: `${OLD_SHAPE} (got an object)` }]);
  });

  it.each([
    [1, validateV1],
    [2, validateV2],
  ] as const)("[CHAR-009] format %i has no gear", (format, validate) => {
    const doc = {
      ...(copy(MINIMAL) as object),
      format,
      inventory: [],
      grantedGear: [],
      credits: [],
      hands: 2,
    };
    expect(validate(doc).problems).toEqual([
      { path: "inventory", message: "is not allowed" },
      { path: "grantedGear", message: "is not allowed" },
      { path: "credits", message: "is not allowed" },
      { path: "hands", message: "is not allowed" },
    ]);
  });
});

describe("validateV1", () => {
  const PIN = "player-core@2025-07-30";
  const ERRATA = "player-core-errata@2025-10-01";
  const V1 = edit(
    edit(
      edit(UNGEARED, ["format"], 1),
      ["ruleset", "added", 0, "reason"],
      "supersedes",
    ),
    ["ruleset", "request"],
    { sources: ["player-core", "player-core-errata"], asOf: "2025-12-31" },
  );
  const v1 = (path: readonly Key[], value: Json): Json => edit(V1, path, value);
  const added = (entry: Json): Json => v1(["ruleset", "added"], [entry]);

  it.each([
    "supersedes",
    "override-target",
    "reference",
    "earlier-release",
    "as-of",
  ])("[CHAR-009] format 1 accepts the reason %s", (reason) => {
    expect(
      validateV1(added({ pin: PIN, from: ERRATA, reason })).problems,
    ).toEqual([]);
  });

  it("[CHAR-009] format 1 accepts entity ids and checks them", () => {
    const entry = { pin: PIN, from: ERRATA, reason: "reference" };
    expect(
      validateV1(added({ ...entry, entityId: "feat.x", referrerId: "feat.y" }))
        .problems,
    ).toEqual([]);
    expect(
      validateV1(added({ ...entry, entityId: "Feat.x", referrerId: "feat" }))
        .problems,
    ).toEqual([
      {
        path: "ruleset.added[0].entityId",
        message: 'must be an entity id (got "Feat.x")',
      },
      {
        path: "ruleset.added[0].referrerId",
        message: 'must be an entity id (got "feat")',
      },
    ]);
  });

  it("[CHAR-009] format 1 has no excludeSources and none of format 2's new reasons", () => {
    expect(
      validateV1(
        v1(["ruleset", "request", "excludeSources"], ["galaxy-guide-errata"]),
      ).problems,
    ).toEqual([
      { path: "ruleset.request.excludeSources", message: "is not allowed" },
    ]);
    expect(
      validateV1(added({ pin: PIN, from: ERRATA, reason: "errata" })).problems,
    ).toEqual([
      {
        path: "ruleset.added[0].reason",
        message:
          'must be one of supersedes, override-target, reference, earlier-release, as-of (got "errata")',
      },
    ]);
    expect(validateV1(edit(V1, ["format"], 2)).problems).toEqual([
      { path: "format", message: "must be 1 (got 2)" },
    ]);
  });
});
