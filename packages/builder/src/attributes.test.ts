import { fromJson, type JsonObject } from "@bufbuild/protobuf";
import { EntitySchema } from "@goodmustache/sf2e-schema/ts/sf2e/v1/entity_pb.js";
import { describe, expect, it } from "vitest";
import { entity } from "../test/fixtures/index.ts";
import { barBoosts } from "../test/fixtures/build.ts";
import {
  type AttributeInput,
  type BoostRole,
  type BoostSource,
  settleAttributes,
} from "./attributes.ts";
import type { Attribute, Pick } from "./types.ts";

const A = (name: string) => `ATTRIBUTE_${name.toUpperCase()}`;
const boosts = (id: string, body: JsonObject): JsonObject => ({
  id,
  activation: "ACTIVATION_PASSIVE",
  attributeBoosts: body,
});
const source = (
  role: BoostRole,
  id: string,
  effects: JsonObject[],
  extra: JsonObject = {},
): BoostSource => ({
  role,
  entity: fromJson(EntitySchema, entity(id, { effects, ...extra })),
});
const pick = (attribute: Attribute): Pick => ({ attribute });

/** An ancestry with a Strength and a Dexterity boost, a free boost and a Wisdom flaw. */
const ANCESTRY = source("ancestry", "ancestry.fixture", [
  boosts("boosts", {
    fixed: [A("strength"), A("dexterity")],
    freeCount: 1,
    flaws: [A("wisdom")],
  }),
]);
const fixedBoost = (role: BoostRole, id: string, attribute: string) =>
  source(role, id, [boosts("boosts", { fixed: [A(attribute)] })]);

function settle(
  sources: readonly BoostSource[],
  picks: Record<string, readonly Pick[]> = {},
) {
  const input: AttributeInput = {
    sources,
    level1FreeBoosts: 4,
    alternateAncestryFreeBoosts: 2,
    picks: new Map(Object.entries(picks)),
  };
  return settleAttributes(input);
}

const modifiers = (values: ReturnType<typeof settle>["values"]) =>
  Object.fromEntries(Object.entries(values).map(([k, v]) => [k, v.modifier]));
const choice = (r: ReturnType<typeof settle>, slot: string) =>
  r.choices.find((c) => c.slot === slot);
const ZERO = {
  strength: 0,
  dexterity: 0,
  constitution: 0,
  intelligence: 0,
  wisdom: 0,
  charisma: 0,
};

describe("phase A attributes", () => {
  it("[BUILD-018] a new character has every attribute at +0 and the engine slots open, with no problems", () => {
    const r = settle([]);
    expect(modifiers(r.values)).toEqual(ZERO);
    expect(r.problems).toEqual([]);
    expect(
      r.choices.map((c) => [c.key, c.count, c.optional, c.complete]),
    ).toEqual([
      ["character/alternate-ancestry-boosts@1", 2, true, true],
      ["character/voluntary-flaws@1", 6, true, true],
      ["character/free-boosts@1", 4, false, false],
    ]);
  });

  it("[BUILD-009] four free boosts go to four different attributes", () => {
    const r = settle([], {
      "character/free-boosts": [
        "strength",
        "dexterity",
        "constitution",
        "intelligence",
      ].map((a) => pick(a as Attribute)),
    });
    expect(modifiers(r.values)).toEqual({
      ...ZERO,
      strength: 1,
      dexterity: 1,
      constitution: 1,
      intelligence: 1,
    });
    expect(r.problems).toEqual([]);
    expect(choice(r, "character/free-boosts")).toMatchObject({
      complete: true,
      count: 4,
      grantor: "character",
    });
  });

  it("[BUILD-009] a second free boost to one attribute is illegal; a fifth legal one is too many", () => {
    const r = settle([], {
      "character/free-boosts": [
        pick("strength"),
        pick("strength"),
        pick("dexterity"),
        pick("constitution"),
        pick("wisdom"),
        pick("charisma"),
      ],
    });
    expect(r.problems.map((p) => [p.kind, p.key, p.pick])).toEqual([
      ["illegal-pick", "character/free-boosts@1", 1],
      ["too-many-picks", "character/free-boosts@1", 5],
    ]);
    expect(choice(r, "character/free-boosts")?.picks).toEqual(
      ["strength", "dexterity", "constitution", "wisdom"].map((a) =>
        pick(a as Attribute),
      ),
    );
    expect(r.values.charisma.modifier).toBe(0);
  });

  describe("a heritage that bars an attribute from the ancestry's free boosts", () => {
    const BARRING = source("heritage", "heritage.fixture", [
      barBoosts("bar", ["INTELLIGENCE"], { fixed: [A("intelligence")] }),
    ]);
    const FREE = "ancestry.fixture/boosts";
    const ALTERNATE = "character/alternate-ancestry-boosts";
    const offers = (r: ReturnType<typeof settle>, slot: string) =>
      choice(r, slot)?.options.some(
        (o) => JSON.stringify(o) === JSON.stringify(pick("intelligence")),
      );

    it("[BUILD-009] the free boost of the ancestry neither offers nor takes it", () => {
      const r = settle([ANCESTRY, BARRING], { [FREE]: [pick("intelligence")] });
      expect(r.problems.map((p) => [p.kind, p.key, p.pick])).toEqual([
        ["illegal-pick", `${FREE}@1`, 0],
      ]);
      expect(choice(r, FREE)?.options).toEqual(
        ["constitution", "wisdom", "charisma"].map((a) => pick(a as Attribute)),
      );
      expect(r.values.intelligence.modifier).toBe(1);
      expect(offers(settle([ANCESTRY]), FREE)).toBe(true);
    });

    it("[BUILD-009] of the two alternate boosts, the one in the barred attribute is refused", () => {
      const r = settle([ANCESTRY, BARRING], {
        [ALTERNATE]: [pick("strength"), pick("intelligence")],
      });
      expect(r.problems).toEqual([
        {
          kind: "illegal-pick",
          severity: "error",
          key: `${ALTERNATE}@1`,
          pick: 1,
          message: `Pick 2 of "${ALTERNATE}", {"attribute":"intelligence"}, is not allowed: the heritage bars "intelligence" from the ancestry's free boosts.`,
        },
      ]);
      expect(choice(r, ALTERNATE)).toMatchObject({
        picks: [pick("strength")],
        complete: false,
      });
      expect(offers(r, ALTERNATE)).toBe(false);
      expect(offers(settle([ANCESTRY]), ALTERNATE)).toBe(true);
      expect(r.values.intelligence.modifier).toBe(1);
    });

    it("[BUILD-009] the bar touches no fixed boost and no other slot", () => {
      const smart = source("ancestry", "ancestry.smart", [
        boosts("boosts", {
          fixed: [A("intelligence")],
          chooseOneOf: [{ attributes: [A("strength"), A("wisdom")] }],
        }),
      ]);
      const background = source("background", "background.fixture", [
        boosts("boosts", {
          chooseOneOf: [{ attributes: [A("intelligence"), A("wisdom")] }],
          freeCount: 1,
        }),
      ]);
      const r = settle([smart, BARRING, background], {
        "ancestry.smart/boosts": [pick("strength")],
        "background.fixture/boosts": [pick("wisdom"), pick("intelligence")],
        "character/free-boosts": [pick("intelligence")],
      });
      expect(r.problems).toEqual([]);
      expect(r.values.intelligence.modifier).toBe(4);
      for (const slot of ["background.fixture/boosts", "character/free-boosts"])
        expect(offers(r, slot)).toBe(true);
    });

    it("[BUILD-009] only a heritage's bar counts", () => {
      const r = settle(
        [
          ANCESTRY,
          source("background", "background.fixture", [
            barBoosts("bar", ["INTELLIGENCE"]),
          ]),
        ],
        { [FREE]: [pick("intelligence")] },
      );
      expect(r.problems).toEqual([]);
    });
  });

  it("[BUILD-009] the ancestry's free pick cannot go to an attribute the ancestry already boosts", () => {
    const r = settle([ANCESTRY], {
      "ancestry.fixture/boosts": [pick("strength")],
    });
    expect(r.problems).toEqual([
      {
        kind: "illegal-pick",
        severity: "error",
        key: "ancestry.fixture/boosts@1",
        pick: 0,
        entityId: "ancestry.fixture",
        message:
          'Pick 1 of "ancestry.fixture/boosts" boosts "strength", which "ancestry.fixture" already boosts.',
      },
    ]);
    expect(r.values.strength.modifier).toBe(1);
    expect(choice(r, "ancestry.fixture/boosts")).toMatchObject({
      key: "ancestry.fixture/boosts@1",
      grantor: "ancestry.fixture",
      kind: "attribute",
      count: 1,
      options: ["constitution", "intelligence", "wisdom", "charisma"].map((a) =>
        pick(a as Attribute),
      ),
      picks: [],
      complete: false,
    });
  });

  it("[BUILD-009] chooseOneOf picks are positional, then the free picks", () => {
    const background = source("background", "background.fixture", [
      boosts("boosts", {
        chooseOneOf: [{ attributes: [A("intelligence"), A("wisdom")] }],
        freeCount: 1,
      }),
    ]);
    const ok = settle([background], {
      "background.fixture/boosts": [pick("wisdom"), pick("strength")],
    });
    expect(ok.problems).toEqual([]);
    expect(modifiers(ok.values)).toEqual({ ...ZERO, wisdom: 1, strength: 1 });
    const bad = settle([background], {
      "background.fixture/boosts": [pick("strength"), pick("wisdom")],
    });
    expect(bad.problems.map((p) => [p.kind, p.key, p.pick])).toEqual([
      ["illegal-pick", "background.fixture/boosts@1", 0],
    ]);
    expect(modifiers(bad.values)).toEqual({ ...ZERO, wisdom: 1 });
  });

  it("[BUILD-018] a flaw and a boost to one attribute from different sources net 0", () => {
    const r = settle(
      [ANCESTRY, fixedBoost("background", "background.fixture", "wisdom")],
      {
        "ancestry.fixture/boosts": [pick("constitution")],
      },
    );
    expect(r.values.wisdom).toEqual({
      modifier: 0,
      partial: false,
      parts: [
        { label: "Ancestry flaw", value: -1, source: "ancestry.fixture" },
        { label: "Background boost", value: 1, source: "background.fixture" },
      ],
    });
    expect(r.problems).toEqual([]);
  });

  it("[BUILD-010] alternate boosts drop the ancestry's whole effect, and its slot picks are orphaned", () => {
    const r = settle([ANCESTRY], {
      "ancestry.fixture/boosts": [pick("constitution")],
      "character/alternate-ancestry-boosts": [
        pick("intelligence"),
        pick("charisma"),
      ],
    });
    expect(modifiers(r.values)).toEqual({
      ...ZERO,
      intelligence: 1,
      charisma: 1,
    });
    expect(r.problems.map((p) => [p.kind, p.key, p.pick, p.entityId])).toEqual([
      [
        "orphaned-pick",
        "ancestry.fixture/boosts@1",
        undefined,
        "ancestry.fixture",
      ],
    ]);
    expect(choice(r, "ancestry.fixture/boosts")).toBeUndefined();
    expect(choice(r, "character/alternate-ancestry-boosts")).toMatchObject({
      complete: true,
      optional: true,
    });
    expect(r.values.intelligence.parts).toEqual([
      {
        label: "Alternate ancestry boost",
        value: 1,
        source: "character/alternate-ancestry-boosts",
      },
    ]);
  });

  it("[BUILD-010] an illegal alternate pick alone does not replace the ancestry's boosts and flaws", () => {
    const r = settle([ANCESTRY], {
      "ancestry.fixture/boosts": [pick("constitution")],
      "character/alternate-ancestry-boosts": ["skill.brawn"],
    });
    expect(r.problems).toEqual([
      {
        kind: "illegal-pick",
        severity: "error",
        key: "character/alternate-ancestry-boosts@1",
        pick: 0,
        message:
          'Pick 1 of "character/alternate-ancestry-boosts", "skill.brawn", is not allowed: it is not an attribute.',
      },
    ]);
    expect(modifiers(r.values)).toEqual({
      ...ZERO,
      strength: 1,
      dexterity: 1,
      constitution: 1,
      wisdom: -1,
    });
    expect(choice(r, "ancestry.fixture/boosts")).toMatchObject({
      picks: [pick("constitution")],
      complete: true,
    });
    expect(choice(r, "character/alternate-ancestry-boosts")).toMatchObject({
      picks: [],
      complete: true,
    });
  });

  it("[BUILD-010] one alternate boost of two leaves the slot incomplete", () => {
    const r = settle([ANCESTRY], {
      "character/alternate-ancestry-boosts": [pick("intelligence")],
    });
    expect(choice(r, "character/alternate-ancestry-boosts")?.complete).toBe(
      false,
    );
    expect(r.values.strength.modifier).toBe(0);
  });

  it("[BUILD-011] a voluntary flaw on an attribute the ancestry already flaws is illegal", () => {
    const r = settle([ANCESTRY], {
      "character/voluntary-flaws": [pick("wisdom"), pick("charisma")],
    });
    expect(r.problems.map((p) => [p.kind, p.key, p.pick])).toEqual([
      ["illegal-pick", "character/voluntary-flaws@1", 0],
    ]);
    expect(r.problems[0]?.message).toContain(
      '"wisdom" already has the ancestry\'s flaw',
    );
    expect(r.values.wisdom.modifier).toBe(-1);
    expect(r.values.charisma.modifier).toBe(-1);
    expect(choice(r, "character/voluntary-flaws")?.options).not.toContainEqual(
      pick("wisdom"),
    );
  });

  it("[BUILD-011] alternate boosts and voluntary flaws combine; the dropped ancestry flaw does not count", () => {
    const r = settle([ANCESTRY], {
      "character/alternate-ancestry-boosts": [
        pick("intelligence"),
        pick("charisma"),
      ],
      "character/voluntary-flaws": [pick("wisdom"), pick("strength")],
    });
    expect(r.problems).toEqual([]);
    expect(modifiers(r.values)).toEqual({
      ...ZERO,
      intelligence: 1,
      charisma: 1,
      wisdom: -1,
      strength: -1,
    });
  });

  it("[BUILD-018] a boost at +4 sets the partial bit with no problem; one more is over the cap", () => {
    const sources = [
      fixedBoost("ancestry", "ancestry.fixture", "strength"),
      fixedBoost("heritage", "heritage.fixture", "strength"),
      fixedBoost("background", "background.fixture", "strength"),
      fixedBoost("class", "class.fixture", "strength"),
    ];
    const partial = settle([
      ...sources,
      fixedBoost("patron-deity", "deity.fixture", "strength"),
    ]);
    expect(partial.values.strength).toMatchObject({
      modifier: 4,
      partial: true,
    });
    expect(partial.problems).toEqual([]);
    const over = settle(
      [...sources, fixedBoost("patron-deity", "deity.fixture", "strength")],
      {
        "character/free-boosts": [pick("strength")],
      },
    );
    expect(over.values.strength).toMatchObject({ modifier: 4, partial: true });
    expect(over.problems).toEqual([
      {
        kind: "attribute-over-cap",
        severity: "error",
        key: "character/free-boosts@1",
        pick: 0,
        message:
          'Free boost to "strength" does not apply: at 1st level no attribute modifier can be higher than +4.',
      },
    ]);
  });

  it("[BUILD-018] a boost over the cap neither stands on its choice nor completes it", () => {
    const r = settle(
      ["ancestry", "heritage", "background", "class", "patron-deity"].map(
        (role) => fixedBoost(role as BoostRole, `${role}.fixture`, "strength"),
      ),
      {
        "character/free-boosts": [
          pick("strength"),
          pick("dexterity"),
          pick("constitution"),
          pick("intelligence"),
        ],
      },
    );
    expect(r.problems.map((p) => [p.kind, p.key, p.pick])).toEqual([
      ["attribute-over-cap", "character/free-boosts@1", 0],
    ]);
    expect(choice(r, "character/free-boosts")).toMatchObject({
      picks: [pick("dexterity"), pick("constitution"), pick("intelligence")],
      complete: false,
    });
  });

  it("[BUILD-009] a fromDeity choice offers exactly the patron deity's two attributes", () => {
    const background = source("background", "background.fixture", [
      boosts("boosts", { chooseOneOf: [{ fromDeity: true }] }),
    ]);
    const deity = source("patron-deity", "deity.fixture", [], {
      deity: { divineAttributes: [A("wisdom"), A("charisma")] },
    });
    const r = settle([background, deity], {
      "background.fixture/boosts": [pick("charisma")],
    });
    expect(choice(r, "background.fixture/boosts")).toMatchObject({
      options: [pick("wisdom"), pick("charisma")],
      picks: [pick("charisma")],
      complete: true,
    });
    expect(r.values.charisma.modifier).toBe(1);
    const strength = settle([background, deity], {
      "background.fixture/boosts": [pick("strength")],
    });
    expect(strength.problems.map((p) => [p.kind, p.pick])).toEqual([
      ["illegal-pick", 0],
    ]);
  });

  it("[BUILD-009] without a patron deity a fromDeity choice stays open with no options", () => {
    const background = source("background", "background.fixture", [
      boosts("boosts", { chooseOneOf: [{ fromDeity: true }] }),
    ]);
    const r = settle([background]);
    expect(choice(r, "background.fixture/boosts")).toMatchObject({
      options: [],
      complete: false,
    });
    expect(r.problems).toEqual([]);
  });

  it("[BUILD-018] parts list every boost and flaw with its source, in application order", () => {
    const r = settle(
      [
        ANCESTRY,
        fixedBoost("heritage", "heritage.fixture", "constitution"),
        fixedBoost("background", "background.fixture", "constitution"),
        fixedBoost("class", "class.fixture", "constitution"),
        fixedBoost("patron-deity", "deity.fixture", "intelligence"),
      ],
      {
        "ancestry.fixture/boosts": [pick("constitution")],
        "character/voluntary-flaws": [pick("charisma")],
        "character/free-boosts": [
          pick("strength"),
          pick("charisma"),
          pick("intelligence"),
          pick("wisdom"),
        ],
      },
    );
    expect(r.problems).toEqual([]);
    expect(r.values.constitution.parts.map((p) => p.source)).toEqual([
      "ancestry.fixture",
      "heritage.fixture",
      "background.fixture",
      "class.fixture",
    ]);
    expect(r.values.charisma.parts).toEqual([
      {
        label: "Voluntary flaw",
        value: -1,
        source: "character/voluntary-flaws",
      },
      { label: "Free boost", value: 1, source: "character/free-boosts" },
    ]);
    expect(r.values.wisdom.parts.map((p) => p.label)).toEqual([
      "Ancestry flaw",
      "Free boost",
    ]);
    expect(r.values.intelligence.parts.map((p) => p.label)).toEqual([
      "Patron deity boost",
      "Free boost",
    ]);
    expect(modifiers(r.values)).toEqual({
      strength: 2,
      dexterity: 1,
      constitution: 4,
      intelligence: 2,
      wisdom: 0,
      charisma: 0,
    });
  });

  it("[BUILD-003] a boost effect that needs a slot but has no id is one data problem; its fixed boosts apply", () => {
    const r = settle([
      source("background", "background.fixture", [
        {
          activation: "ACTIVATION_PASSIVE",
          attributeBoosts: { fixed: [A("wisdom")], freeCount: 1 },
        },
      ]),
    ]);
    expect(r.problems.map((p) => [p.kind, p.entityId, p.key])).toEqual([
      ["data", "background.fixture", undefined],
    ]);
    expect(r.values.wisdom.modifier).toBe(1);
    expect(r.choices.some((c) => c.grantor === "background.fixture")).toBe(
      false,
    );
  });

  it("[BUILD-009] a fixed boost listed twice by one entity is one data problem and applies once", () => {
    const r = settle([
      source("background", "background.fixture", [
        boosts("boosts", { fixed: [A("wisdom"), A("wisdom")] }),
      ]),
    ]);
    expect(r.problems).toEqual([
      {
        kind: "data",
        severity: "error",
        entityId: "background.fixture",
        message:
          '"background.fixture" boosts "wisdom" twice; boosts from one source go to different attributes, so it applies once.',
      },
    ]);
    expect(r.values.wisdom.modifier).toBe(1);
  });

  it("[BUILD-009] a non-attribute pick is illegal", () => {
    const r = settle([], { "character/free-boosts": ["skill.brawn"] });
    expect(r.problems.map((p) => [p.kind, p.pick])).toEqual([
      ["illegal-pick", 0],
    ]);
  });
});
