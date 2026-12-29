import type { JsonObject } from "@bufbuild/protobuf";
import type { Entity } from "@goodmustache/sf2e-schema/ts/sf2e/v1/entity_pb.js";
import { describe, expect, it } from "vitest";
import { eff, ent, makeState } from "./pipeline.testing.ts";
import type { SlotDef } from "./slots.ts";
import type { SpellEffect } from "./spell-reads.ts";
import { resolveSpellcasting, type Spellcasting } from "./spellcasting.ts";
import { casterEntities } from "./spellcasting.testing.ts";
import type {
  Attribute,
  EntrySpell,
  Pick,
  SpellcastingEntry,
} from "./types.ts";

type Picks = Readonly<Record<string, readonly Pick[]>>;

const SINGER: Picks = { "character/class@1": ["class.singer"] };

/** The effects of the fixture entity `id`, or `effects` when given. */
const from = (
  id: string,
  effects?: readonly JsonObject[],
  more: Partial<SpellEffect> = {},
): readonly SpellEffect[] =>
  (
    effects?.map(eff) ??
    casterEntities().find((e) => e.id === id)?.effects ??
    []
  ).map((effect) => ({
    effect,
    source: id,
    order: 0,
    unverified: false,
    ...more,
  }));

interface Setup {
  readonly picks?: Picks;
  readonly extra?: readonly Entity[];
  readonly keyAttribute?: Attribute;
  readonly reversed?: boolean;
  readonly level?: number;
  /** The keys of the choices whose picks a preset gives. */
  readonly preset?: readonly string[];
}

function resolve(
  effects: readonly (readonly SpellEffect[])[],
  {
    picks = {},
    extra = [],
    keyAttribute,
    reversed = false,
    level = 1,
    preset = [],
  }: Setup = {},
): Spellcasting {
  const entities = [...casterEntities(), ...extra];
  const state = makeState({
    entities: reversed ? entities.toReversed() : entities,
    choicePicks: new Map(Object.entries(picks)),
    ...(keyAttribute === undefined ? {} : { keyAttribute }),
  });
  const openDefs = new Map(
    preset.map((key) => [
      key,
      { key, preset: { picks: picks[key], complete: true } } as SlotDef,
    ]),
  );
  return resolveSpellcasting(effects.flat(), {
    ...state,
    level: level as 1,
    openDefs,
  });
}

function entry(result: Spellcasting, id: string): SpellcastingEntry {
  const found = result.entries.find((e) => e.id === id);
  if (found === undefined) throw new Error(`no entry ${id}`);
  return found;
}

/** The entry's spells as `<id>@<rank>`. */
const listed = (e: SpellcastingEntry): string[] =>
  e.spells.map((s) => `${s.spell ?? "?"}@${s.rank}`);

function line(e: SpellcastingEntry, spell: string): EntrySpell {
  const found = e.spells.find((s) => `${s.spell ?? "?"}@${s.rank}` === spell);
  if (found === undefined) throw new Error(`no spell ${spell}`);
  return found;
}

const casting = (
  id: string,
  kind: string,
  more: JsonObject = {},
): JsonObject => ({
  id,
  grantSpellcasting: { id, kind: `SPELLCASTING_KIND_${kind}`, ...more },
});
const slots = (rank: number, count: number): JsonObject => ({
  rank,
  count: { constant: count },
});
const adds = (entryId: string, more: JsonObject): JsonObject => ({
  id: "adds",
  grantSpells: { entry: { entryId }, ...more },
});
const classStatistics = (match: JsonObject): JsonObject => ({
  id: "class-statistics",
  modifySpellcasting: { match, classStatistics: true },
});
const note = (markdown: string): JsonObject => ({
  origin: "TEXT_ORIGIN_ORIGINAL",
  markdown,
});
const feat = (id: string, category: string, ...traits: string[]): Entity =>
  ent(id, {
    feat: { category: `FEAT_CATEGORY_${category}`, level: 1 },
    traits: traits.map((name) => ({ name })),
  });

const singing = from("class-feature.singing");
const engraving = from("class-feature.engraving");

describe("spellcasting entries", () => {
  it("[BUILD-052] lists an entry per granted id, in application order, with its statistics", () => {
    const result = resolve(
      [singing, from("feat.gift", [casting("gift", "INNATE")])],
      { picks: SINGER, keyAttribute: "wisdom" },
    );
    expect(result.problems).toEqual([]);
    expect(result.entries.map((e) => [e.id, e.kind, e.attribute])).toEqual([
      ["singing", "spontaneous", "wisdom"],
      ["singer-focus", "focus", "wisdom"],
      ["gift", "innate", "charisma"],
    ]);
    expect(result.entries.map((e) => [e.attack, e.dc])).toEqual([
      ["spell-attack.singing", "spell-dc.singing"],
      ["spell-attack.singer-focus", "spell-dc.singer-focus"],
      ["spell-attack.gift", "spell-dc.gift"],
    ]);
    expect(entry(result, "gift").sources).toEqual([
      { source: "feat.gift", picked: false },
    ]);
  });

  it("[BUILD-052] is empty without an entry", () => {
    expect(resolve([])).toEqual({ entries: [], problems: [] });
  });

  it("[BUILD-052] keeps the attribute that the entry sets", () => {
    const gift = casting("gift", "INNATE", { attribute: "ATTRIBUTE_WISDOM" });
    expect(entry(resolve([from("feat.gift", [gift])]), "gift").attribute).toBe(
      "wisdom",
    );
  });

  it("[BUILD-052] leaves the attribute unset while no class sets a key attribute", () => {
    expect(entry(resolve([singing]), "singing").attribute).toBeUndefined();
  });

  it("[BUILD-052] makes one entry of two instances of one entity, with the picks of each", () => {
    const gift = [casting("gift", "INNATE", { choiceIds: ["cantrip"] })];
    const result = resolve(
      [
        from("feat.gift", gift, { via: "a" }),
        from("feat.gift", gift, { via: "b" }),
      ],
      {
        picks: {
          "a>feat.gift/cantrip@1": ["spell.spark"],
          "b>feat.gift/cantrip@1": ["spell.drip"],
        },
      },
    );
    expect(result.entries).toHaveLength(1);
    const gifted = entry(result, "gift");
    expect(listed(gifted)).toEqual(["spell.spark@1", "spell.drip@1"]);
    expect(gifted.sources).toEqual([
      { source: "feat.gift", via: "a", picked: false },
      { source: "feat.gift", via: "b", picked: false },
    ]);
    expect(line(gifted, "spell.drip@1").sources).toEqual([
      { source: "feat.gift", via: "b", picked: true },
    ]);
  });

  it("[BUILD-052] gives an entry the class entry's attribute and statistics, whichever comes first", () => {
    const gift = from("feat.gift", [casting("gift", "INNATE")]);
    const psychic = from("heritage.psychic", [
      classStatistics({ kind: "SPELLCASTING_KIND_INNATE" }),
    ]);
    for (const effects of [
      [psychic, gift, singing],
      [singing, gift, psychic],
    ])
      expect(
        entry(
          resolve(effects, { picks: SINGER, keyAttribute: "wisdom" }),
          "gift",
        ),
      ).toMatchObject({
        attribute: "wisdom",
        attack: "spell-attack.singing",
        dc: "spell-dc.singing",
      });
  });

  it("[BUILD-052] keeps an entry's own statistics without a class entry", () => {
    const result = resolve([
      from("feat.gift", [casting("gift", "INNATE")]),
      from("feat.other", [casting("other", "SPONTANEOUS")]),
      from("heritage.psychic", [
        classStatistics({ kind: "SPELLCASTING_KIND_INNATE" }),
      ]),
    ]);
    expect(entry(result, "gift")).toMatchObject({
      attribute: "charisma",
      attack: "spell-attack.gift",
      dc: "spell-dc.gift",
    });
  });

  it("[BUILD-052] changes only the entries that a matching feat grants", () => {
    const grants = ["feat.kin", "feat.plain", "feat.general", "background.odd"];
    const result = (match: JsonObject): string[] =>
      resolve(
        [
          singing,
          ...grants.map((id) =>
            from(id, [casting(id.replace(".", "-"), "INNATE")]),
          ),
          from("heritage.psychic", [
            classStatistics({ kind: "SPELLCASTING_KIND_INNATE", ...match }),
          ]),
        ],
        {
          picks: SINGER,
          extra: [
            feat("feat.kin", "ANCESTRY", "kin", "psychic"),
            feat("feat.plain", "ANCESTRY", "kin"),
            feat("feat.general", "GENERAL", "kin", "psychic"),
            ent("background.odd", { background: {} }),
          ],
        },
      )
        .entries.filter(
          (e) => e.id !== "singing" && e.attack === "spell-attack.singing",
        )
        .map((e) => e.id);
    expect(result({ featCategory: "FEAT_CATEGORY_ANCESTRY" })).toEqual([
      "feat-kin",
      "feat-plain",
    ]);
    expect(
      result({
        featCategory: "FEAT_CATEGORY_ANCESTRY",
        featTraits: ["kin", "psychic"],
      }),
    ).toEqual(["feat-kin"]);
    expect(result({ featTraits: ["psychic"] })).toEqual([
      "feat-kin",
      "feat-general",
    ]);
  });

  const bond = from("feat.bond", [
    {
      id: "bond",
      grantSpells: {
        entry: { classEntry: true },
        spells: [{ spellId: "spell.wave" }],
      },
    },
  ]);

  it("[BUILD-052] adds to the class entry what names it", () => {
    const gift = from("feat.gift", [casting("gift", "SPONTANEOUS")]);
    const result = resolve([gift, singing, bond], { picks: SINGER });
    expect(listed(entry(result, "singing"))).toEqual(["spell.wave@1"]);
    expect(listed(entry(result, "gift"))).toEqual([]);
  });

  it("[BUILD-052] takes as the class entry what the class itself grants, after its focus entry", () => {
    const klass = from("class.singer", [
      casting("own-focus", "FOCUS"),
      casting("own", "PREPARED"),
    ]);
    const result = resolve([klass, bond], { picks: SINGER });
    expect(result.entries.map(listed)).toEqual([[], ["spell.wave@1"]]);
  });

  it("[BUILD-052] doesn't take as the class entry what a feature of another class grants", () => {
    const other = from("class-feature.other", [casting("other", "PREPARED")]);
    const result = resolve([other, singing, bond], {
      picks: SINGER,
      extra: [
        ent("class-feature.other", {
          classFeature: { classId: "class.other", level: 1 },
        }),
      ],
    });
    expect(listed(entry(result, "other"))).toEqual([]);
    expect(listed(entry(result, "singing"))).toEqual(["spell.wave@1"]);
  });

  it("[BUILD-052] changes nothing, without a problem, for an entry the character lacks", () => {
    const gift = from("feat.gift", [casting("gift", "INNATE")]);
    expect(resolve([gift, from("subclass.ember-choir"), bond])).toEqual(
      resolve([gift]),
    );
  });

  it("[BUILD-052] adds up the slots of one rank", () => {
    const result = resolve([
      engraving,
      from("feat.more", [
        adds("engraving", { slots: [slots(0, 2), slots(2, 1)] }),
      ]),
    ]);
    expect(entry(result, "engraving").slots).toEqual([
      { rank: 0, count: 7, unverified: false },
      { rank: 1, count: 2, unverified: false },
      { rank: 2, count: 1, unverified: false },
    ]);
  });

  it("[BUILD-052] leaves out the slots of a rank whose count is 0", () => {
    const gift = casting("gift", "INNATE", { slots: [slots(1, 0)] });
    expect(entry(resolve([from("feat.gift", [gift])]), "gift").slots).toEqual(
      [],
    );
  });

  it("[BUILD-052] reports a slot count that cannot be computed once and leaves the slots out", () => {
    const count = {
      op: {
        operator: "OPERATOR_DIV_FLOOR",
        args: [{ constant: 1 }, { constant: 0 }],
      },
    };
    const broken = casting("gift", "INNATE", {
      slots: [slots(1, 1), { rank: 2, count }],
    });
    const result = resolve([
      from("feat.gift", [broken], { via: "a" }),
      from("feat.gift", [broken], { via: "b" }),
      from("feat.more", [adds("gift", { slots: [{ rank: 3, count }] })]),
    ]);
    expect(entry(result, "gift").slots).toEqual([
      { rank: 1, count: 2, unverified: false },
    ]);
    expect(result.problems).toEqual([
      expect.objectContaining({
        kind: "data",
        entityId: "feat.gift",
        effectId: "gift",
      }),
      expect.objectContaining({
        kind: "data",
        entityId: "feat.more",
        effectId: "adds",
      }),
    ]);
  });

  it("[BUILD-052] returns slots daily unless the entry says otherwise", () => {
    const result = resolve([
      from("feat.gift", [
        casting("daily", "INNATE"),
        casting("slow", "INNATE", { recharge: "RECHARGE_TEN_MINUTES" }),
        casting("once", "INNATE", { recharge: "RECHARGE_NEVER" }),
      ]),
    ]);
    expect(result.entries.map((e) => e.recharge)).toEqual([
      "daily",
      "ten-minutes",
      "never",
    ]);
  });

  it("[BUILD-049] marks what only unverified content gives", () => {
    const result = resolve([
      from("feat.gift", [
        casting("gift", "INNATE", {
          slots: [slots(1, 1)],
          spellIds: ["spell.spark"],
        }),
      ]),
      from(
        "feat.odd",
        [
          casting("odd", "INNATE"),
          adds("gift", {
            slots: [slots(1, 1)],
            spells: [{ spellId: "spell.spark" }, { spellId: "spell.drip" }],
          }),
        ],
        { unverified: true },
      ),
    ]);
    expect(entry(result, "odd").unverified).toBe(true);
    const gift = entry(result, "gift");
    expect(gift.unverified).toBe(false);
    expect(gift.slots).toEqual([{ rank: 1, count: 2, unverified: true }]);
    expect(line(gift, "spell.spark@1").unverified).toBe(false);
    expect(line(gift, "spell.drip@1").unverified).toBe(true);
  });

  it("[BUILD-049] marks a picked spell that isn't common", () => {
    const result = resolve([singing], {
      picks: { "class-feature.singing/rank-1@1": ["spell.rare", "spell.wave"] },
      extra: [
        ent("spell.rare", {
          spell: { rank: 1, cantrip: false, traditions: [] },
          rarity: "RARITY_UNCOMMON",
        }),
      ],
    });
    expect(
      entry(result, "singing").spells.map((s) => [s.spell, s.unverified]),
    ).toEqual([
      ["spell.rare", true],
      ["spell.wave", false],
    ]);
  });
});

describe("known spells", () => {
  it("[BUILD-053] lists the fixed spells, the picks and the added spells", () => {
    const result = resolve(
      [
        from("feat.gift", [
          casting("gift", "SPONTANEOUS", {
            spellIds: ["spell.scald"],
            choiceIds: ["mine"],
          }),
        ]),
        from("feat.more", [
          adds("gift", {
            spells: [{ spellId: "spell.wave" }],
            choiceIds: ["other"],
          }),
        ]),
      ],
      {
        picks: {
          "feat.gift/mine@1": ["spell.spark"],
          "feat.more/other@1": [{ spell: "spell.eddy", rank: 2 }],
        },
      },
    );
    expect(listed(entry(result, "gift"))).toEqual([
      "spell.scald@1",
      "spell.spark@1",
      "spell.wave@1",
      "spell.eddy@2",
    ]);
  });

  it("[BUILD-053] merges a spell given twice at one rank and keeps two ranks apart", () => {
    const result = resolve([
      from("feat.gift", [
        casting("gift", "SPONTANEOUS", { spellIds: ["spell.wave"] }),
      ]),
      from("feat.a", [
        adds("gift", {
          spells: [
            {
              spellId: "spell.wave",
              removeTraits: ["loud", "slow"],
              note: note("First."),
            },
          ],
          signature: true,
        }),
      ]),
      from("feat.b", [
        adds("gift", {
          spells: [
            {
              spellId: "spell.wave",
              removeTraits: ["slow", "wet"],
              note: note("Second."),
            },
            { spellId: "spell.wave", rank: 2 },
          ],
          cached: true,
          onSpellList: true,
        }),
      ]),
    ]);
    const gift = entry(result, "gift");
    expect(listed(gift)).toEqual(["spell.wave@1", "spell.wave@2"]);
    const wave = line(gift, "spell.wave@1");
    expect(wave).toMatchObject({
      signature: true,
      onSpellList: true,
      cached: true,
      removedTraits: ["loud", "slow", "wet"],
      sources: [
        { source: "feat.gift", picked: false },
        { source: "feat.a", picked: false },
        { source: "feat.b", picked: false },
      ],
    });
    expect(wave.notes.map((n) => n.markdown)).toEqual(["First.", "Second."]);
    expect(line(gift, "spell.wave@2")).toMatchObject({
      signature: false,
      removedTraits: [],
    });
  });

  it("[BUILD-053] lists one note and one source once on a line", () => {
    const spells = [{ spellId: "spell.wave", note: note("Same.") }];
    const twice = from("feat.a", [
      adds("gift", { spells }),
      adds("gift", { spells }),
    ]);
    const gift = from("feat.gift", [casting("gift", "INNATE")]);
    const wave = line(entry(resolve([gift, twice]), "gift"), "spell.wave@1");
    expect(wave.notes.map((n) => n.markdown)).toEqual(["Same."]);
    expect(wave.sources).toEqual([{ source: "feat.a", picked: false }]);
  });

  const swap = from("feat.swap", [
    adds("singing", { choiceIds: ["new"], replacesChoice: "old" }),
  ]);

  it("[BUILD-053] takes out only the picks of the replaced choice", () => {
    const result = resolve([singing, swap], {
      picks: {
        "class-feature.singing/cantrips@1": ["spell.spark", "spell.cinder"],
        "feat.swap/old@1": ["spell.spark"],
        "feat.swap/new@1": ["spell.drip"],
      },
    });
    expect(listed(entry(result, "singing"))).toEqual([
      "spell.cinder@1",
      "spell.drip@1",
    ]);
  });

  it("[BUILD-053] keeps a replaced cantrip that something else gives", () => {
    const result = resolve([singing, from("subclass.ember-choir"), swap], {
      picks: {
        "class-feature.singing/cantrips@1": ["spell.spark"],
        "feat.swap/old@1": ["spell.spark"],
      },
    });
    expect(line(entry(result, "singing"), "spell.spark@1").sources).toEqual([
      { source: "subclass.ember-choir", picked: false },
    ]);
  });

  it("[BUILD-053] keeps the cantrip that a replacement picks again", () => {
    const result = resolve([singing, swap], {
      picks: {
        "class-feature.singing/cantrips@1": ["spell.spark"],
        "feat.swap/old@1": ["spell.spark"],
        "feat.swap/new@1": ["spell.spark"],
      },
    });
    expect(line(entry(result, "singing"), "spell.spark@1").sources).toEqual([
      { source: "feat.swap", picked: true },
    ]);
  });

  const gift = from("feat.gift", [adds("singing", { choiceIds: ["gift"] })]);
  const byPreset = { source: "feat.gift", picked: false };

  it("[BUILD-053] doesn't count a preset's spell as the player's pick", () => {
    const sources = (picks: Picks) =>
      line(
        entry(
          resolve([singing, gift], {
            picks: { "feat.gift/gift@1": ["spell.spark"], ...picks },
            preset: ["feat.gift/gift@1"],
          }),
          "singing",
        ),
        "spell.spark@1",
      ).sources;
    expect(sources({})).toEqual([byPreset]);
    expect(
      sources({ "class-feature.singing/cantrips@1": ["spell.spark"] }),
    ).toEqual([{ source: "class-feature.singing", picked: true }, byPreset]);
  });

  it("[BUILD-053] keeps a replaced cantrip that a preset gives", () => {
    const result = resolve([singing, gift, swap], {
      picks: {
        "class-feature.singing/cantrips@1": ["spell.spark"],
        "feat.gift/gift@1": ["spell.spark"],
        "feat.swap/old@1": ["spell.spark"],
      },
      preset: ["feat.gift/gift@1"],
    });
    expect(line(entry(result, "singing"), "spell.spark@1").sources).toEqual([
      byPreset,
    ]);
  });

  it("[BUILD-053] replaces nothing for a prepared caster", () => {
    const result = resolve(
      [
        engraving,
        from("feat.swap", [
          adds("engraving", { choiceIds: ["new"], replacesChoice: "old" }),
        ]),
      ],
      {
        picks: {
          "class-feature.engraving/cantrips@1": ["spell.spark"],
          "feat.swap/old@1": ["spell.spark"],
          "feat.swap/new@1": ["spell.drip"],
        },
      },
    );
    expect(listed(entry(result, "engraving"))).toEqual([
      "spell.spark@1",
      "spell.drip@1",
    ]);
  });

  it("[BUILD-053] marks added spells above the slots as not castable, on the spell list at once", () => {
    const listedAtOnce = adds("singing", {
      spells: [
        { spellId: "spell.flare" },
        { spellId: "spell.beacon" },
        { rank: 5, note: note("A made-up spell.") },
      ],
      onSpellList: true,
    });
    const { spells } = entry(
      resolve([singing, from("feat.bond", [listedAtOnce])]),
      "singing",
    );
    expect(spells.map((s) => [s.rank, s.castable, s.onSpellList])).toEqual([
      [1, true, true],
      [2, false, true],
      [5, false, true],
    ]);
  });

  it("[BUILD-053] adds the patron deity's spells", () => {
    const devout = adds("singing", { deitySpells: true, signature: true });
    const effects = [singing, from("feat.bond", [devout])];
    const { spells } = entry(
      resolve(effects, { picks: { "character/deity@1": ["deity.lantern"] } }),
      "singing",
    );
    expect(spells.map((s) => [s.spell, s.rank, s.signature])).toEqual([
      ["spell.flare", 1, true],
      ["spell.beacon", 2, true],
      [undefined, 5, true],
    ]);
    expect(spells[0]?.sources).toEqual([
      { source: "feat.bond", picked: false },
    ]);
    expect(entry(resolve(effects), "singing").spells).toEqual([]);
  });

  it("[BUILD-053] has a cantrip at rank 1 unless its grant fixes the rank", () => {
    const high = ent("spell.high", {
      spell: { rank: 3, cantrip: true, traditions: [] },
    });
    const result = resolve(
      [
        from("feat.gift", [
          casting("gift", "INNATE", { spellIds: ["spell.high"] }),
        ]),
        from("feat.fixed", [
          adds("gift", { spells: [{ spellId: "spell.spark", rank: 2 }] }),
        ]),
      ],
      { extra: [high] },
    );
    const gift = entry(result, "gift");
    expect(listed(gift)).toEqual(["spell.high@1", "spell.spark@2"]);
    expect(gift.spells.map((s) => [s.cantrip, s.castable])).toEqual([
      [true, true],
      [true, true],
    ]);
  });

  it("[BUILD-053] has a focus spell at rank 1, castable when its own rank allows", () => {
    const late = ent("spell.late", {
      spell: { rank: 2, cantrip: false, traditions: [] },
    });
    const { spells } = entry(
      resolve(
        [
          from("feat.focus", [
            casting("focus", "FOCUS", {
              spellIds: ["spell.kindle", "spell.late"],
            }),
          ]),
        ],
        { extra: [late] },
      ),
      "focus",
    );
    expect(spells.map((s) => [s.spell, s.rank, s.castable])).toEqual([
      ["spell.kindle", 1, true],
      ["spell.late", 1, false],
    ]);
  });

  it("[BUILD-053] has cantrips and focus spells at half the level rounded up, whatever rank a pick names", () => {
    const late = ent("spell.late", {
      spell: { rank: 2, cantrip: false, traditions: [] },
    });
    const result = resolve(
      [
        from("feat.gift", [
          casting("gift", "INNATE", {
            spellIds: ["spell.drip"],
            choiceIds: ["cantrip"],
          }),
          casting("focus", "FOCUS", {
            spellIds: ["spell.late"],
            choiceIds: ["focus"],
          }),
        ]),
      ],
      {
        extra: [late],
        level: 3,
        picks: {
          "feat.gift/cantrip@1": [{ spell: "spell.spark", rank: 5 }],
          "feat.gift/focus@1": [{ spell: "spell.kindle", rank: 5 }],
        },
      },
    );
    expect(listed(entry(result, "gift"))).toEqual([
      "spell.drip@2",
      "spell.spark@2",
    ]);
    const { spells } = entry(result, "focus");
    expect(spells.map((s) => [s.spell, s.rank, s.castable])).toEqual([
      ["spell.late", 2, true],
      ["spell.kindle", 2, true],
    ]);
  });

  it("[BUILD-053] casts an innate spell with a slot of its rank or higher, at its own rank", () => {
    const fourth = ent("spell.fourth", {
      spell: { rank: 4, cantrip: false, traditions: [] },
    });
    const result = resolve(
      [
        from("feat.gift", [
          casting("high", "INNATE", {
            slots: [slots(4, 1)],
            spellIds: ["spell.fourth"],
          }),
          casting("low", "INNATE", {
            slots: [slots(2, 1)],
            spellIds: ["spell.wave"],
          }),
          casting("none", "INNATE", { spellIds: ["spell.wave"] }),
        ]),
      ],
      { extra: [fourth] },
    );
    expect(line(entry(result, "high"), "spell.fourth@4").castable).toBe(true);
    expect(line(entry(result, "low"), "spell.wave@1").castable).toBe(true);
    expect(line(entry(result, "none"), "spell.wave@1").castable).toBe(false);
  });

  it("[BUILD-053] lists each grant without a spell id on its own line, even at one rank with one note", () => {
    const { spells } = entry(
      resolve([
        singing,
        from("feat.a", [
          adds("singing", {
            spells: [
              { rank: 5, note: note("One.") },
              { rank: 5, note: note("Two.") },
            ],
          }),
        ]),
        from("feat.b", [
          adds("singing", { spells: [{ rank: 5, note: note("One.") }] }),
        ]),
      ]),
      "singing",
    );
    expect(
      spells.map((s) => [
        s.rank,
        s.notes.map((n) => n.markdown),
        s.sources.map((x) => x.source),
      ]),
    ).toEqual([
      [5, ["One."], ["feat.a"]],
      [5, ["Two."], ["feat.a"]],
      [5, ["One."], ["feat.b"]],
    ]);
    for (const s of spells) expect(s).not.toHaveProperty("spell");
  });

  it("[BUILD-053] leaves out a spell the ruleset lacks, without a problem", () => {
    const result = resolve([
      from("feat.gift", [
        casting("gift", "INNATE", { spellIds: ["spell.gone", "spell.wave"] }),
      ]),
    ]);
    expect(listed(entry(result, "gift"))).toEqual(["spell.wave@1"]);
    expect(result.problems).toEqual([]);
  });

  it("[BUILD-053] doesn't depend on the order of the ruleset", () => {
    const effects = [singing, from("subclass.ember-choir"), swap];
    const setup: Setup = {
      picks: {
        ...SINGER,
        "class-feature.singing/cantrips@1": ["spell.cinder"],
        "feat.swap/old@1": ["spell.cinder"],
        "feat.swap/new@1": ["spell.drip"],
      },
      keyAttribute: "wisdom",
    };
    const result = resolve(effects, setup);
    expect(listed(entry(result, "singing"))).toHaveLength(3);
    expect(resolve(effects, { ...setup, reversed: true })).toEqual(result);
  });
});

describe("focus pool", () => {
  const focus = (id: string, ...spellIds: string[]): readonly SpellEffect[] =>
    from(`feat.${id}`, [casting(id, "FOCUS", { spellIds })]);

  it("[BUILD-054] has a point for each different focus spell, but not for a cantrip", () => {
    const result = resolve([
      focus("one", "spell.kindle", "spell.spark"),
      focus("two", "spell.undertow", "spell.kindle"),
    ]);
    expect(result.focusPool).toEqual({
      max: 2,
      spells: ["spell.kindle", "spell.undertow"],
      unverified: false,
    });
  });

  it("[BUILD-054] holds at most 3 points", () => {
    const spells = ["kindle", "undertow", "wave", "flare"].map(
      (s) => `spell.${s}`,
    );
    expect(resolve([focus("one", ...spells)]).focusPool).toEqual({
      max: 3,
      spells,
      unverified: false,
    });
  });

  it("[BUILD-054] has no pool without a focus spell that costs a point", () => {
    const result = resolve([engraving, focus("one", "spell.spark")]);
    expect(result.entries).toHaveLength(2);
    expect(result).not.toHaveProperty("focusPool");
  });

  it("[BUILD-054] has no point for a focus spell without an id", () => {
    const unnamed = adds("one", {
      spells: [{ rank: 1, note: note("A made-up spell.") }],
    });
    const result = resolve([
      focus("one", "spell.kindle"),
      from("feat.more", [unnamed]),
    ]);
    expect(entry(result, "one").spells).toHaveLength(2);
    expect(result.focusPool).toMatchObject({
      max: 1,
      spells: ["spell.kindle"],
    });
  });

  it("[BUILD-049] marks a pool whose maximum only unverified content gives", () => {
    const odd = from(
      "feat.odd",
      [casting("odd", "FOCUS", { spellIds: ["spell.undertow"] })],
      { unverified: true },
    );
    expect(
      resolve([focus("one", "spell.kindle"), odd]).focusPool,
    ).toMatchObject({ max: 2, unverified: true });
  });
});

describe("traditions", () => {
  const ember = from("subclass.ember-choir");
  const tide = from("subclass.tide-choir");

  it("[BUILD-052] gives an entry its own tradition, or that of a change", () => {
    const own = resolve([engraving]);
    expect(entry(own, "engraving").tradition).toBe("tradition.ember");
    const changed = resolve([singing, tide]);
    expect(changed.entries.map((e) => [e.id, e.tradition])).toEqual([
      ["singing", "tradition.tide"],
      ["singer-focus", "tradition.tide"],
    ]);
    expect(changed.problems).toEqual([]);
  });

  it("[BUILD-052] lists an entry whose tradition is unknown without one", () => {
    const result = resolve([singing]);
    expect(entry(result, "singing")).not.toHaveProperty("tradition");
    expect(result.problems).toEqual([]);
  });

  it("[BUILD-052] keeps the first of two different traditions and reports each entry once", () => {
    const result = resolve([singing, ember, tide]);
    expect(entry(result, "singing").tradition).toBe("tradition.ember");
    expect(result.problems).toEqual(
      [
        ["singing", "singing"],
        ["singer-focus", "focus"],
      ].map(([id, effectId]) =>
        expect.objectContaining({
          kind: "data",
          entityId: "class-feature.singing",
          effectId,
          message: `Changes set different traditions for the spellcasting entry "${id}": "tradition.ember", "tradition.tide". The first one stands.`,
        }),
      ),
    );
  });

  it("[BUILD-052] gives class statistics the tradition that the class entry ends up with", () => {
    const gift = casting("gift", "INNATE", { traditionId: "tradition.ember" });
    const result = resolve(
      [
        from("heritage.gifted", [
          gift,
          classStatistics({ entryIds: ["gift"] }),
        ]),
        singing,
        tide,
      ],
      { picks: SINGER },
    );
    expect(entry(result, "gift")).toMatchObject({
      tradition: "tradition.tide",
      attack: "spell-attack.singing",
    });
  });
});
