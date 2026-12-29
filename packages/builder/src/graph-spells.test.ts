// Spell picks judged on the settled graph (BUILD-056), over the invented casters.
import type { JsonObject } from "@bufbuild/protobuf";
import type { Choice } from "@telescope/character";
import { describe, expect, it } from "vitest";
import {
  choose,
  feat,
  grantFixed,
  grantPicks,
  PASSIVE,
  starterChoices,
  starterEntities,
  withGeneralSlot,
} from "../test/fixtures/build.ts";
import {
  entity,
  fixtureBundle,
  fixtureCharacter,
  fixtureRuleset,
  progression,
} from "../test/fixtures/index.ts";
import { build } from "./build.ts";
import { casterJson, spellChoice } from "./spellcasting.testing.ts";
import type { Build, Pick } from "./types.ts";

const CANTRIPS = "class-feature.singing/cantrips";
const RANKED = "class-feature.singing/rank-1";
const EXTRA = "class-feature.singing/extra";
const GENERAL_FEAT = "character/general-feat-1";
const EMBER = "subclass.ember-choir";
const TIDE = "subclass.tide-choir";

type Picks = Readonly<Record<string, readonly Pick[]>>;

/**
 * A singer with `picks` by slot, with `<via>>` before it where it has one. Built from the entities in both orders, which
 * must agree.
 */
function sing(
  picks: Picks,
  extra: readonly JsonObject[] = [],
  singing: readonly JsonObject[] = [],
): Build {
  const replaced = new Set(extra.map((e) => e["id"]));
  const entities = [
    ...[
      ...withGeneralSlot(starterEntities()),
      ...casterJson().map((e) =>
        e["id"] === "class-feature.singing"
          ? { ...e, effects: [...(e["effects"] as JsonObject[]), ...singing] }
          : e,
      ),
    ].filter((e) => !replaced.has(e["id"])),
    ...extra,
  ];
  const dropped = new Set([
    "character/class",
    "class.fixture/path",
    "character/additional-skills",
  ]);
  const choices: Choice[] = [
    ...starterChoices().filter((c) => !dropped.has(c.slot)),
    { slot: "character/class", level: 1, picks: ["class.singer"] },
    ...Object.entries(picks).map(([key, of]) => {
      const at = key.lastIndexOf(">");
      return {
        slot: key.slice(at + 1),
        level: 1,
        ...(at < 0 ? {} : { via: key.slice(0, at) }),
        picks: of,
      };
    }),
  ];
  const [b, reversed] = [entities, entities.toReversed()].map((list) => {
    const ruleset = fixtureRuleset(fixtureBundle(list));
    return build(fixtureCharacter(ruleset, { choices }), ruleset);
  }) as [Build, Build];
  expect(reversed.problems).toEqual(b.problems);
  expect(reversed.choices).toEqual(b.choices);
  return b;
}

const connected = (connection: string, picks: Picks): Picks => ({
  "class.singer/connection": [connection],
  ...picks,
});

/** The refused picks, as `<slot> <spell>`. */
const refused = (b: Build) =>
  b.problems
    .filter((p) => p.pick !== undefined)
    .map((p) => `${p.kind} ${p.key} ${p.entityId}`);

const illegal = (slot: string, id: string) => `illegal-pick ${slot}@1 ${id}`;

const complete = (b: Build, slot: string) =>
  b.choices.find((c) => c.slot === slot)?.complete;

describe("spell picks on the settled graph", () => {
  it("[BUILD-056] a choice opened before its connection keeps the picks on the list and refuses the others", () => {
    const b = sing(
      connected(EMBER, {
        [CANTRIPS]: ["spell.cinder", "spell.mist"],
        [RANKED]: ["spell.smolder", "spell.scald"],
      }),
    );
    expect(refused(b)).toEqual([illegal(CANTRIPS, "spell.mist")]);
    expect(complete(b, CANTRIPS)).toBe(false);
    expect(complete(b, RANKED)).toBe(true);
  });

  const picks: Picks = {
    [CANTRIPS]: ["spell.cinder", "spell.steam"],
    [RANKED]: ["spell.smolder", "spell.scald"],
  };

  it("[BUILD-056] a new connection refuses the picks off its list and no other", () => {
    expect(refused(sing(connected(EMBER, picks)))).toEqual([]);
    expect(refused(sing(connected(TIDE, picks)))).toEqual([
      illegal(CANTRIPS, "spell.cinder"),
      illegal(RANKED, "spell.smolder"),
    ]);
  });

  it("[BUILD-056] without a connection every pick is kept and the choices are incomplete", () => {
    const b = sing({
      [CANTRIPS]: ["spell.cinder", "spell.mist"],
      [RANKED]: ["spell.smolder", "spell.wave"],
    });
    expect(refused(b)).toEqual([]);
    expect(complete(b, CANTRIPS)).toBe(false);
    expect(complete(b, RANKED)).toBe(false);
  });

  it("[BUILD-056] a spell the connection gives can't be picked too", () => {
    const b = sing(
      connected(EMBER, {
        [CANTRIPS]: ["spell.spark", "spell.cinder"],
        [RANKED]: ["spell.smolder", "spell.flare"],
      }),
    );
    expect(refused(b)).toEqual([
      illegal(CANTRIPS, "spell.spark"),
      illegal(RANKED, "spell.flare"),
    ]);
  });

  it("[BUILD-056] a pick beyond the count takes the place of a refused one", () => {
    const b = sing(
      connected(EMBER, {
        [CANTRIPS]: ["spell.spark", "spell.cinder", "spell.warmth"],
      }),
    );
    expect(refused(b)).toEqual([illegal(CANTRIPS, "spell.spark")]);
    expect(complete(b, CANTRIPS)).toBe(true);
  });

  it("[BUILD-056] a spell a feat gives can be picked too", () => {
    const gift = feat("feat.gift", "GENERAL", {}, [
      {
        id: "gift",
        activation: PASSIVE,
        grantSpells: {
          entry: { entryId: "singing" },
          spells: [{ spellId: "spell.cinder" }],
        },
      },
    ]);
    const b = sing(
      connected(EMBER, { ...picks, [GENERAL_FEAT]: ["feat.gift"] }),
      [gift],
    );
    expect(refused(b)).toEqual([]);
    expect(complete(b, CANTRIPS)).toBe(true);
  });

  /** A further cantrip of any tradition for the entry `singing`. */
  const extra: JsonObject[] = [
    {
      id: "extra",
      activation: PASSIVE,
      choiceSet: {
        id: "extra",
        prompt: "Pick a made-up cantrip.",
        filter: { kind: "ENTITY_KIND_SPELL", spell: { cantrip: true } },
      },
    },
    {
      id: "extra-spells",
      activation: PASSIVE,
      grantSpells: { entry: { entryId: "singing" }, choiceIds: ["extra"] },
    },
  ];

  it("[BUILD-056] a pick repeats an earlier one that stands", () => {
    const b = sing(
      connected(EMBER, {
        [CANTRIPS]: ["spell.steam", "spell.cinder"],
        [EXTRA]: ["spell.steam"],
      }),
      [],
      extra,
    );
    expect(refused(b)).toEqual([illegal(EXTRA, "spell.steam")]);
  });

  it("[BUILD-017] a pick doesn't repeat an earlier one that is refused itself", () => {
    const b = sing(
      connected(EMBER, {
        [CANTRIPS]: ["spell.mist", "spell.cinder"],
        [EXTRA]: ["spell.mist"],
      }),
      [],
      extra,
    );
    expect(refused(b)).toEqual([illegal(CANTRIPS, "spell.mist")]);
    expect(complete(b, EXTRA)).toBe(true);
  });

  it("[BUILD-056] a pick from an entry's picks is judged by those that stand", () => {
    const b = sing(
      connected(EMBER, {
        [CANTRIPS]: ["spell.mist", "spell.steam", "spell.cinder"],
        "class-feature.singing/a-known": ["spell.cinder"],
        "class-feature.singing/b-known": ["spell.mist"],
      }),
      [],
      ["a-known", "b-known"].map((id) =>
        choose(id, "SPELL", { spell: { pickedIn: { entryId: "singing" } } }),
      ),
    );
    expect(refused(b)).toEqual([
      illegal("class-feature.singing/b-known", "spell.mist"),
      illegal(CANTRIPS, "spell.mist"),
    ]);
    expect(complete(b, "class-feature.singing/a-known")).toBe(true);
  });

  it("[BUILD-056] a spell pick is kept when the tradition it was judged by is refused", () => {
    const second = entity("class-feature.second", {
      classFeature: { classId: "class.singer", level: 1 },
      effects: [
        {
          id: "second-tradition",
          activation: PASSIVE,
          choiceSet: {
            id: "second-tradition",
            prompt: "Pick another made-up tradition.",
            filter: {
              kind: "ENTITY_KIND_TRADITION",
              notTraditionOf: { entryId: "singing" },
            },
          },
        },
        {
          id: "second",
          activation: PASSIVE,
          grantSpellcasting: {
            id: "second",
            kind: "SPELLCASTING_KIND_INNATE",
            traditionChoice: "second-tradition",
            choiceIds: ["a-spells"],
          },
        },
        spellChoice("a-spells", 1, true, "second"),
      ],
    });
    const grant: JsonObject = {
      id: "second",
      activation: PASSIVE,
      grantEntity: { entityId: "class-feature.second" },
    };
    const run = (tradition: string) =>
      sing(
        connected(EMBER, {
          "class-feature.second/second-tradition": [tradition],
          "class-feature.second/a-spells": ["spell.mist"],
        }),
        [second],
        [grant],
      );
    expect(refused(run("tradition.tide"))).toEqual([]);
    const b = run("tradition.ember");
    expect(refused(b)).toEqual([
      illegal("class-feature.second/second-tradition", "tradition.ember"),
    ]);
    expect(complete(b, "class-feature.second/a-spells")).toBe(false);
  });

  const GENERAL = `${GENERAL_FEAT}@1`;
  const SKILL_FEAT = "character/skill-feat-1";
  const SKILL = `${SKILL_FEAT}@1`;
  const slots = progression({
    featSlots: ["ANCESTRY", "GENERAL", "SKILL"].map((category) => ({
      level: 1,
      category: `FEAT_CATEGORY_${category}`,
    })),
  });

  /** `choice`, which each instance has to answer differently. */
  const distinct = (choice: JsonObject): JsonObject => ({
    ...choice,
    choiceSet: {
      ...(choice["choiceSet"] as JsonObject),
      distinctAcrossInstances: true,
    },
  });
  const tradition = choose("tradition", "TRADITION");
  const cantrip = choose("cantrip", "SPELL", {
    spell: { cantrip: true, traditionChoice: "tradition" },
  });
  const hum = (...effects: JsonObject[]) =>
    feat("feat.hum", "SKILL", { repeatable: true }, effects);

  /** A feat taken in a general and a skill slot, each time with a tradition and a cantrip of it. */
  const twice = (
    inGeneral: string,
    inSkill: string,
    effects = [tradition, distinct(cantrip)],
    cantrips = ["spell.spark", "spell.spark"],
  ) =>
    sing(
      {
        [GENERAL_FEAT]: ["feat.hum"],
        [SKILL_FEAT]: ["feat.hum"],
        [`${GENERAL}>feat.hum/tradition`]: [inGeneral],
        [`${GENERAL}>feat.hum/cantrip`]: cantrips.slice(0, 1),
        [`${SKILL}>feat.hum/tradition`]: [inSkill],
        [`${SKILL}>feat.hum/cantrip`]: cantrips.slice(1),
      },
      [hum(...effects), slots],
    );

  it("[BUILD-017] a pick doesn't repeat another instance's that is refused itself", () => {
    const b = twice("tradition.tide", "tradition.ember");
    expect(refused(b)).toEqual([
      illegal("character/general-feat-1@1>feat.hum/cantrip", "spell.spark"),
    ]);
    expect(
      b.choices.find(
        (c) => c.key === "character/skill-feat-1@1>feat.hum/cantrip@1",
      )?.picks,
    ).toEqual(["spell.spark"]);
  });

  it("[BUILD-016] a pick repeats another instance's that stands", () => {
    expect(refused(twice("tradition.ember", "tradition.ember"))).toEqual([
      illegal("character/skill-feat-1@1>feat.hum/cantrip", "spell.spark"),
    ]);
  });

  it("[BUILD-016] picks off their own tradition's list are refused in every instance", () => {
    expect(refused(twice("tradition.tide", "tradition.tide"))).toEqual([
      illegal("character/general-feat-1@1>feat.hum/cantrip", "spell.spark"),
      illegal("character/skill-feat-1@1>feat.hum/cantrip", "spell.spark"),
    ]);
  });

  it("[BUILD-017] a pick off the list of a tradition that is refused itself is kept", () => {
    const b = twice(
      "tradition.tide",
      "tradition.tide",
      [distinct(tradition), cantrip],
      ["spell.drip", "spell.spark"],
    );
    expect(refused(b)).toEqual([
      illegal("character/skill-feat-1@1>feat.hum/tradition", "tradition.tide"),
    ]);
    expect(
      b.choices.find((c) => c.key === `${SKILL}>feat.hum/cantrip@1`),
    ).toMatchObject({ picks: ["spell.spark"], complete: false });
  });

  it("[BUILD-017] a pick doesn't repeat a preset that takes a refused pick", () => {
    const giver = feat("feat.giver", "GENERAL", {}, [
      tradition,
      cantrip,
      {
        id: "give",
        activation: PASSIVE,
        grantEntity: {
          entityId: "feat.hum",
          presets: [{ choiceId: "cantrip", fromChoice: "cantrip" }],
        },
      },
    ]);
    const b = sing(
      {
        [GENERAL_FEAT]: ["feat.giver"],
        [SKILL_FEAT]: ["feat.hum"],
        [`${GENERAL}>feat.giver/tradition`]: ["tradition.tide"],
        [`${GENERAL}>feat.giver/cantrip`]: ["spell.spark"],
        [`${SKILL}>feat.hum/cantrip`]: ["spell.spark"],
      },
      [
        hum(distinct(choose("cantrip", "SPELL", { spell: { cantrip: true } }))),
        giver,
        slots,
      ],
    );
    expect(refused(b)).toEqual([
      illegal(`${GENERAL}>feat.giver/cantrip`, "spell.spark"),
    ]);
  });

  const matched = distinct(
    choose("matched", "SPELL", { matchesChoice: "cantrip" }),
  );

  it("[BUILD-017] a pick doesn't repeat one whose own matched choice loses its pick", () => {
    const instance = (at: string, of: string): Picks => ({
      [`${at}>feat.hum/tradition`]: [of],
      [`${at}>feat.hum/cantrip`]: ["spell.spark"],
      [`${at}>feat.hum/matched`]: ["spell.spark"],
    });
    const b = sing(
      {
        [GENERAL_FEAT]: ["feat.hum"],
        [SKILL_FEAT]: ["feat.hum"],
        ...instance(GENERAL, "tradition.tide"),
        ...instance(SKILL, "tradition.ember"),
      },
      [hum(tradition, cantrip, matched), slots],
    );
    expect(refused(b)).toEqual([
      illegal(`${GENERAL}>feat.hum/cantrip`, "spell.spark"),
      illegal(`${GENERAL}>feat.hum/matched`, "spell.spark"),
    ]);
  });

  /** The starter or caster entity `id`, with a feat of the player's choice. */
  const withFeat = (id: string): JsonObject => {
    const of = [...starterEntities(), ...casterJson()].find(
      (e) => e["id"] === id,
    );
    return {
      ...of,
      effects: [
        ...((of?.["effects"] ?? []) as JsonObject[]),
        choose("bonus", "FEAT"),
        grantPicks("bonus-feat", "bonus"),
      ],
    };
  };

  it("[BUILD-017] a pick doesn't repeat one that a refused feat opened", () => {
    const b = sing(
      {
        [GENERAL_FEAT]: ["feat.dee"],
        [`${GENERAL}>feat.hum/any`]: ["spell.drip"],
        "class.singer/bonus": ["feat.dee"],
        "class.singer/bonus@1>feat.hum/any": ["spell.spark"],
        "heritage.fixture/bonus": ["feat.hum"],
        "heritage.fixture/bonus@1>feat.hum/any": ["spell.spark"],
      },
      [
        hum(distinct(choose("any", "SPELL", { spell: { cantrip: true } }))),
        feat("feat.dee", "SKILL", {}, [grantFixed("hum", "feat.hum")]),
        withFeat("heritage.fixture"),
        withFeat("class.singer"),
        slots,
      ],
    );
    expect(refused(b)).toEqual([
      "duplicate-feat class.singer/bonus@1 feat.dee",
    ]);
  });

  it("[BUILD-017] a pick that stays refused has the reason that holds at the end", () => {
    const at = (id: string) => `class-feature.singing/${id}`;
    const b = sing(
      connected(EMBER, {
        [at("one")]: ["spell.mist"],
        [at("two")]: ["spell.mist"],
        [at("one-more")]: ["spell.mist"],
        [at("two-more")]: ["spell.mist"],
      }),
      [],
      [
        ...["one", "two"].flatMap((id) => [
          choose(id, "SPELL", {
            spell: { cantrip: true, traditionOf: { entryId: "singing" } },
          }),
          choose(`${id}-more`, "SPELL", { matchesChoice: id }),
        ]),
        {
          id: "more-spells",
          activation: PASSIVE,
          grantSpells: {
            entry: { entryId: "singing" },
            choiceIds: ["one-more", "two-more"],
          },
        },
      ],
    );
    const more = b.problems.filter((p) => p.key?.endsWith("-more@1"));
    expect(more).toHaveLength(2);
    for (const { message } of more)
      expect(message).toContain("not a pick of the matched choice");
  });

  /** An entry whose tradition the player picks, other than that of the entry `other`. */
  const entry = (id: string, other?: string): JsonObject[] => [
    choose(
      `${id}-of`,
      "TRADITION",
      other === undefined ? {} : { notTraditionOf: { entryId: other } },
    ),
    {
      id,
      activation: PASSIVE,
      grantSpellcasting: {
        id,
        kind: "SPELLCASTING_KIND_INNATE",
        traditionChoice: `${id}-of`,
      },
    },
  ];

  it("[BUILD-017] of a row of traditions that must each differ from the one before, every other one stands", () => {
    const ids = ["a", "b", "c", "d", "e"];
    const at = (id: string) => `class-feature.singing/${id}-of`;
    const b = sing(
      Object.fromEntries(ids.map((id) => [at(id), ["tradition.tide"]])),
      [],
      ids.flatMap((id, i) => entry(id, ids[i - 1])),
    );
    expect(refused(b)).toEqual([
      illegal(at("b"), "tradition.tide"),
      illegal(at("d"), "tradition.tide"),
    ]);
  });

  it("[BUILD-017] a pick isn't lost to one that comes back with it and is refused again", () => {
    const inClass = "class.singer/bonus@1>feat.hum";
    const inHeritage = "heritage.fixture/bonus@1>feat.hum";
    const b = sing(
      {
        [GENERAL_FEAT]: ["feat.dee"],
        [SKILL_FEAT]: ["feat.dee"],
        [`${SKILL}>feat.hum/tradition`]: ["tradition.tide"],
        "class.singer/bonus": ["feat.hum"],
        [`${inClass}/tradition`]: ["tradition.tide"],
        [`${inClass}/cantrip`]: ["spell.spark"],
        "heritage.fixture/bonus": ["feat.hum"],
        [`${inHeritage}/tradition`]: ["tradition.ember"],
        [`${inHeritage}/cantrip`]: ["spell.spark"],
      },
      [
        hum(distinct(tradition), distinct(cantrip)),
        feat("feat.dee", "SKILL", {}, [grantFixed("hum", "feat.hum")]),
        withFeat("heritage.fixture"),
        withFeat("class.singer"),
        slots,
      ],
    );
    expect(refused(b)).toEqual([
      `duplicate-feat ${SKILL} feat.dee`,
      illegal(`${inClass}/cantrip`, "spell.spark"),
    ]);
  });

  it("[BUILD-017] of two traditions that must each differ from the other, the one with the first key stands", () => {
    const b = sing(
      {
        "class-feature.singing/one-of": ["tradition.ember"],
        "class-feature.singing/two-of": ["tradition.ember"],
      },
      [],
      [...entry("two", "one"), ...entry("one", "two")],
    );
    expect(refused(b)).toEqual([
      illegal("class-feature.singing/two-of", "tradition.ember"),
    ]);
  });
});
