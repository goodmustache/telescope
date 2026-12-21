import { describe, expect, it } from "vitest";
import { toDocument } from "./canonical.ts";
import { readCharacter } from "./read.ts";
import {
  type CharacterFile,
  type JsonObject,
  type JsonValue,
  MULTI_LINE_DETAILS,
  SINGLE_LINE_DETAILS,
} from "./types.ts";

const CORE = { sourceId: "core", releaseDate: "2025-07-30" };
const ERRATA = { sourceId: "core-errata", releaseDate: "2025-10-01" };
const AT_SIGN = { sourceId: "a@b", releaseDate: "2025-11-01" };

/** A valid file with every pick kind, `via`, every detail key, every history record kind and both request forms. */
const FULL: CharacterFile = {
  id: "3f1c0a2e-5b6d-4c7e-8f90-a1b2c3d4e5f6",
  name: "Kira",
  level: 3,
  details: {
    notes: "Owes a favour.\nPaid in full.",
    player: "Sam",
    age: "25",
    appearance: "Tall",
    pronouns: "she/her",
  },
  ruleset: {
    request: {
      sources: ["core", "a@b"],
      excludeSources: ["galaxy-guide-errata"],
      asOf: "2025-12-31",
    },
    pins: [ERRATA, CORE, AT_SIGN],
    added: [
      { pin: CORE, from: ERRATA, reason: "amend-target" },
      {
        pin: AT_SIGN,
        from: ERRATA,
        reason: "requires",
      },
    ],
    variants: ["variant.free-archetype"],
  },
  choices: [
    {
      slot: "ancestry.android/free-boost",
      level: 1,
      picks: [{ attribute: "strength" }],
    },
    { slot: "background.x/lore", level: 1, picks: [{ lore: "Spacefaring" }] },
    { slot: "character/ancestry", level: 1, picks: ["ancestry.android"] },
    {
      slot: "class.mystic/repertoire",
      level: 1,
      picks: [
        { spell: "spell.x", rank: 1 },
        { spell: "spell.x", rank: 2 },
      ],
    },
    {
      slot: "character/skill-feat",
      level: 2,
      picks: ["feat.terrain-expertise"],
    },
    {
      slot: "feat.terrain-expertise/terrain",
      level: 2,
      via: "character/skill-feat@2",
      picks: [{ option: "underground" }],
    },
  ],
  inventory: [
    {
      id: "rifle",
      item: "weapon.spark-rifle",
      quantity: 1,
      state: "wielded",
      invested: true,
      in: "none",
      slot: "barrel",
      grade: "advanced",
      size: "large",
      material: { id: "material.duskglass", grade: "low" },
      shoddy: false,
      acquired: "found",
      choices: [
        {
          slot: "weapon.spark-rifle/kind",
          level: 0,
          picks: [{ option: "long" }],
        },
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
      state: "elsewhere",
    },
    { id: "bare", custom: { name: "Bare" }, in: "body" },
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
      choices: [],
    },
    { of: "rifle+scope" },
  ],
  credits: [
    { amount: -25, note: "Docking fee" },
    { amount: 0, note: "Nothing" },
  ],
  hands: 0,
  history: [
    {
      at: "2026-12-11T18:04:05Z",
      key: "class.mystic/repertoire@1",
      before: null,
      after: [{ spell: "spell.x", rank: 1 }],
    },
    {
      at: "2026-12-20T09:00:00Z",
      key: "class.mystic/repertoire@1",
      before: [{ spell: "spell.x", rank: 1 }],
      after: [
        { spell: "spell.x", rank: 1 },
        { spell: "spell.x", rank: 2 },
      ],
    },
    {
      at: "2026-12-20T09:00:00Z",
      key: "character/heritage@1",
      before: ["heritage.x"],
      after: null,
    },
    { at: "2026-12-20T09:00:00Z", field: "level", before: 2, after: 3 },
    { at: "2026-12-20T09:00:00Z", field: "name", before: "Kir", after: "Kira" },
    {
      at: "2026-12-21T00:00:00Z",
      field: "ruleset",
      before: { request: { pins: [CORE] }, pins: [CORE], variants: [] },
      after: {
        request: {
          sources: ["core", "a@b"],
          excludeSources: ["galaxy-guide-errata"],
          asOf: "2025-12-31",
        },
        pins: [ERRATA, CORE, AT_SIGN],
        variants: ["variant.free-archetype"],
      },
    },
  ],
};

const NO_GEAR = {
  inventory: [],
  grantedGear: [],
  credits: [],
  hands: undefined,
} as const;

/** The object keys of `value` at every depth, as `path: keys`, in insertion order. */
function keyOrders(value: JsonValue, path = ""): string[] {
  if (Array.isArray(value))
    return value.flatMap((v: JsonValue, i) => keyOrders(v, `${path}[${i}]`));
  if (typeof value !== "object" || value === null) return [];
  const object = value as JsonObject;
  return [
    `${path}: ${Object.keys(object).join(",")}`,
    ...Object.keys(object).flatMap((k) =>
      keyOrders(object[k] ?? null, `${path}.${k}`),
    ),
  ];
}

describe("toDocument", () => {
  it("[CHAR-010] writes every key in canonical order, pins as text", () => {
    expect(toDocument(FULL)).toEqual({
      telescope: "character",
      format: 3,
      id: FULL.id,
      name: "Kira",
      level: 3,
      details: {
        player: "Sam",
        pronouns: "she/her",
        age: "25",
        appearance: "Tall",
        notes: "Owes a favour.\nPaid in full.",
      },
      ruleset: {
        request: {
          sources: ["core", "a@b"],
          excludeSources: ["galaxy-guide-errata"],
          asOf: "2025-12-31",
        },
        pins: ["core-errata@2025-10-01", "core@2025-07-30", "a@b@2025-11-01"],
        added: [
          {
            pin: "core@2025-07-30",
            from: "core-errata@2025-10-01",
            reason: "amend-target",
          },
          {
            pin: "a@b@2025-11-01",
            from: "core-errata@2025-10-01",
            reason: "requires",
          },
        ],
        variants: ["variant.free-archetype"],
      },
      choices: [
        {
          slot: "ancestry.android/free-boost",
          level: 1,
          picks: [{ attribute: "strength" }],
        },
        {
          slot: "background.x/lore",
          level: 1,
          picks: [{ lore: "Spacefaring" }],
        },
        { slot: "character/ancestry", level: 1, picks: ["ancestry.android"] },
        {
          slot: "class.mystic/repertoire",
          level: 1,
          picks: [
            { spell: "spell.x", rank: 1 },
            { spell: "spell.x", rank: 2 },
          ],
        },
        {
          slot: "character/skill-feat",
          level: 2,
          picks: ["feat.terrain-expertise"],
        },
        {
          slot: "feat.terrain-expertise/terrain",
          level: 2,
          via: "character/skill-feat@2",
          picks: [{ option: "underground" }],
        },
      ],
      inventory: FULL.inventory,
      grantedGear: FULL.grantedGear,
      credits: FULL.credits,
      hands: 0,
      history: [
        {
          at: "2026-12-11T18:04:05Z",
          key: "class.mystic/repertoire@1",
          before: null,
          after: [{ spell: "spell.x", rank: 1 }],
        },
        {
          at: "2026-12-20T09:00:00Z",
          key: "class.mystic/repertoire@1",
          before: [{ spell: "spell.x", rank: 1 }],
          after: [
            { spell: "spell.x", rank: 1 },
            { spell: "spell.x", rank: 2 },
          ],
        },
        {
          at: "2026-12-20T09:00:00Z",
          key: "character/heritage@1",
          before: ["heritage.x"],
          after: null,
        },
        { at: "2026-12-20T09:00:00Z", field: "level", before: 2, after: 3 },
        {
          at: "2026-12-20T09:00:00Z",
          field: "name",
          before: "Kir",
          after: "Kira",
        },
        {
          at: "2026-12-21T00:00:00Z",
          field: "ruleset",
          before: {
            request: { pins: ["core@2025-07-30"] },
            pins: ["core@2025-07-30"],
            variants: [],
          },
          after: {
            request: {
              sources: ["core", "a@b"],
              excludeSources: ["galaxy-guide-errata"],
              asOf: "2025-12-31",
            },
            pins: [
              "core-errata@2025-10-01",
              "core@2025-07-30",
              "a@b@2025-11-01",
            ],
            variants: ["variant.free-archetype"],
          },
        },
      ],
    });
  });

  it("[CHAR-010] orders the keys of every object", () => {
    expect(keyOrders(toDocument(FULL))).toEqual([
      ": telescope,format,id,name,level,details,ruleset,choices,inventory,grantedGear,credits,hands,history",
      ".details: player,pronouns,age,appearance,notes",
      ".ruleset: request,pins,added,variants",
      ".ruleset.request: sources,excludeSources,asOf",
      ".ruleset.added[0]: pin,from,reason",
      ".ruleset.added[1]: pin,from,reason",
      ".choices[0]: slot,level,picks",
      ".choices[0].picks[0]: attribute",
      ".choices[1]: slot,level,picks",
      ".choices[1].picks[0]: lore",
      ".choices[2]: slot,level,picks",
      ".choices[3]: slot,level,picks",
      ".choices[3].picks[0]: spell,rank",
      ".choices[3].picks[1]: spell,rank",
      ".choices[4]: slot,level,picks",
      ".choices[5]: slot,level,via,picks",
      ".choices[5].picks[0]: option",
      ".inventory[0]: id,item,quantity,state,invested,in,slot,grade,size,material,shoddy,acquired,choices",
      ".inventory[0].material: id,grade",
      ".inventory[0].choices[0]: slot,level,picks",
      ".inventory[0].choices[0].picks[0]: option",
      ".inventory[0].choices[1]: slot,level,picks",
      ".inventory[0].choices[1].picks[0]: owned",
      ".inventory[1]: id,custom,state",
      ".inventory[1].custom: name,bulk,price,installsInto,note",
      ".inventory[2]: id,custom,in",
      ".inventory[2].custom: name",
      ".grantedGear[0]: of,state,invested,in,slot,item,grade,material,acquired,choices",
      ".grantedGear[0].material: id,grade",
      ".grantedGear[1]: of",
      ".credits[0]: amount,note",
      ".credits[1]: amount,note",
      ".history[0]: at,key,before,after",
      ".history[0].after[0]: spell,rank",
      ".history[1]: at,key,before,after",
      ".history[1].before[0]: spell,rank",
      ".history[1].after[0]: spell,rank",
      ".history[1].after[1]: spell,rank",
      ".history[2]: at,key,before,after",
      ".history[3]: at,field,before,after",
      ".history[4]: at,field,before,after",
      ".history[5]: at,field,before,after",
      ".history[5].before: request,pins,variants",
      ".history[5].before.request: pins",
      ".history[5].after: request,pins,variants",
      ".history[5].after.request: sources,excludeSources,asOf",
    ]);
  });

  it("[CHAR-010] orders the keys of gear whose objects list them in another order", () => {
    const reversed = <T extends object>(value: T): T =>
      Object.fromEntries(Object.entries(value).toReversed()) as T;
    const doc = toDocument({
      ...FULL,
      inventory: FULL.inventory.map((e) =>
        reversed(
          e.custom === undefined ? e : { ...e, custom: reversed(e.custom) },
        ),
      ),
      grantedGear: FULL.grantedGear.map(reversed),
      credits: FULL.credits.map(reversed),
    });
    expect(keyOrders(doc)).toEqual(keyOrders(toDocument(FULL)));
  });

  it("[CHAR-010] sorts a gear entry's choices, and keeps the order of the lists", () => {
    const [rifle, ...rest] = FULL.inventory;
    const doc = toDocument({
      ...FULL,
      inventory: [
        ...rest,
        { ...rifle!, choices: rifle!.choices!.toReversed() },
      ],
    });
    expect(doc["inventory"]).toEqual([...rest, rifle]);
  });

  it("[CHAR-010] writes the details keys in the spec's order", () => {
    const details = Object.fromEntries(
      [...MULTI_LINE_DETAILS, ...SINGLE_LINE_DETAILS]
        .toReversed()
        .map((k) => [k, k]),
    );
    const doc = toDocument({ ...FULL, details });
    expect(Object.keys(doc["details"] as JsonObject)).toEqual([
      ...SINGLE_LINE_DETAILS,
      ...MULTI_LINE_DETAILS,
    ]);
  });

  it("[CHAR-010] leaves out empty details, gear and history, and an absent asOf", () => {
    const doc = toDocument({
      ...FULL,
      ...NO_GEAR,
      details: {},
      ruleset: { ...FULL.ruleset, request: { sources: ["core"] } },
      history: [],
    });
    expect(Object.keys(doc)).toEqual([
      "telescope",
      "format",
      "id",
      "name",
      "level",
      "ruleset",
      "choices",
    ]);
    expect((doc["ruleset"] as JsonObject)["request"]).toEqual({
      sources: ["core"],
    });
  });

  it("[CHAR-010] key order sources, excludeSources, asOf", () => {
    const request = (r: CharacterFile["ruleset"]["request"]): JsonValue =>
      toDocument({ ...FULL, ruleset: { ...FULL.ruleset, request: r } })[
        "ruleset"
      ] ?? null;
    const keys = (r: CharacterFile["ruleset"]["request"]): string[] =>
      Object.keys((request(r) as JsonObject)["request"] as JsonObject);
    expect(
      keys({ asOf: "2025-12-31", excludeSources: ["x"], sources: ["core"] }),
    ).toEqual(["sources", "excludeSources", "asOf"]);
    expect(keys({ excludeSources: [], sources: ["core"] })).toEqual([
      "sources",
      "excludeSources",
    ]);
    expect(keys({ asOf: "2025-12-31", sources: ["core"] })).toEqual([
      "sources",
      "asOf",
    ]);
  });

  it("[CHAR-010] writes a request of pins as text", () => {
    const doc = toDocument({
      ...FULL,
      ruleset: { ...FULL.ruleset, request: { pins: [ERRATA, AT_SIGN] } },
    });
    expect((doc["ruleset"] as JsonObject)["request"]).toEqual({
      pins: ["core-errata@2025-10-01", "a@b@2025-11-01"],
    });
  });

  it("[CHAR-010] sorts choices by level, then key by UTF-16 code unit", () => {
    const pick = ["feat.x"];
    const doc = toDocument({
      ...FULL,
      choices: [
        { slot: "character/b", level: 2, picks: pick },
        { slot: "feat.x/z", level: 1, via: "character/a@1", picks: pick },
        { slot: "character/a", level: 1, picks: pick },
        { slot: "character/B", level: 1, picks: pick },
        { slot: "character/a", level: 0, picks: pick },
      ],
    });
    expect(
      (doc["choices"] as readonly JsonObject[]).map((c) => [
        c["level"],
        c["via"],
        c["slot"],
      ]),
    ).toEqual([
      [0, undefined, "character/a"],
      [1, undefined, "character/B"],
      [1, undefined, "character/a"],
      [1, "character/a@1", "feat.x/z"],
      [2, undefined, "character/b"],
    ]);
  });

  it("[CHAR-010] shares no array or object with the file", () => {
    const doc = toDocument(FULL);
    const ruleset = doc["ruleset"] as JsonObject;
    const choices = doc["choices"] as readonly JsonObject[];
    expect(choices).not.toBe(FULL.choices);
    expect(choices[0]?.["picks"]).not.toBe(FULL.choices[0]?.picks);
    const [entry, crate] = doc["inventory"] as readonly JsonObject[];
    expect(entry?.["material"]).not.toBe(FULL.inventory[0]?.material);
    expect(entry?.["choices"]).not.toBe(FULL.inventory[0]?.choices);
    const custom = crate?.["custom"] as JsonObject | undefined;
    expect(custom?.["installsInto"]).toEqual(
      FULL.inventory[1]?.custom?.installsInto,
    );
    expect(custom?.["installsInto"]).not.toBe(
      FULL.inventory[1]?.custom?.installsInto,
    );
    expect(ruleset["variants"]).not.toBe(FULL.ruleset.variants);
    expect((ruleset["request"] as JsonObject)["sources"]).not.toBe(
      (FULL.ruleset.request as { sources: readonly string[] }).sources,
    );
    expect((ruleset["request"] as JsonObject)["excludeSources"]).not.toBe(
      (FULL.ruleset.request as { excludeSources: readonly string[] })
        .excludeSources,
    );
  });
});

describe("readCharacter(toDocument(f))", () => {
  it("[CHAR-010] deep-equals f", () => {
    expect(readCharacter(toDocument(FULL))).toEqual(FULL);
  });

  it("[CHAR-010] deep-equals f with no details, gear, history or asOf", () => {
    const file: CharacterFile = {
      ...FULL,
      ...NO_GEAR,
      details: {},
      ruleset: { ...FULL.ruleset, request: { pins: [CORE] } },
      history: [],
    };
    expect(readCharacter(toDocument(file))).toEqual(file);
  });
});
