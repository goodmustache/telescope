import type { JsonObject } from "@bufbuild/protobuf";
import type { Choice } from "@telescope/character";
import { Size } from "@goodmustache/sf2e-schema/ts/sf2e/v1/common_pb.js";
import { describe, expect, it } from "vitest";
import { breaksRule } from "../test/breaks-rule.ts";
import {
  feat,
  grantFixed,
  modifier,
  PASSIVE,
  starterChoices,
  starterEntities,
} from "../test/fixtures/build.ts";
import {
  entity,
  fixtureBundle,
  fixtureCharacter,
  fixtureRuleset,
} from "../test/fixtures/index.ts";
import { type HandPart, handsAt, sizeAt } from "./body.ts";
import { build } from "./build.ts";
import { ent, makeState } from "./pipeline.testing.ts";
import { openSlotsFor } from "./slots.ts";
import type { State } from "./state.ts";

const ancestry = (body: JsonObject = {}) =>
  ent("ancestry.sample", {
    ancestry: { hp: 8, size: "SIZE_MEDIUM", ...body },
  });

const part = (
  value: number,
  order: number,
  more: Partial<HandPart> = {},
): HandPart => ({
  value,
  source: `feat.sample-${order}`,
  order,
  holdOnly: false,
  ...more,
});

const withHands = (
  hands: readonly HandPart[],
  body: JsonObject = {},
): State => ({ ...makeState({ entities: [ancestry(body)] }), hands });

describe("handsAt [BUILD-032]", () => {
  it("[BUILD-032] an ancestry without `hands` has two, and one set to 0 has none", () => {
    expect(handsAt(withHands([]))).toEqual({
      total: 2,
      parts: [
        { value: 2, source: "ancestry.sample", order: 0, holdOnly: false },
      ],
    });
    expect(handsAt(withHands([], { hands: 0 })).total).toBe(0);
    expect(handsAt(withHands([], { hands: 4 })).total).toBe(4);
  });

  it("[BUILD-032] a character without an ancestry has two hands", () => {
    expect(handsAt(makeState())).toEqual({ total: 2, parts: [] });
  });

  it("[BUILD-032] `add` adds and takes away, never below 0", () => {
    expect(handsAt(withHands([part(2, 1)])).total).toBe(4);
    expect(handsAt(withHands([part(-1, 1)])).total).toBe(1);
    expect(handsAt(withHands([part(-3, 1)])).total).toBe(0);
  });

  it("[BUILD-032] `set` replaces what came before it, and a later `add` counts on top", () => {
    const state = withHands([
      part(2, 1),
      part(6, 2, { set: true }),
      part(1, 3),
    ]);
    expect(handsAt(state).total).toBe(7);
    expect(handsAt(state).parts.map((p) => p.source)).toEqual([
      "feat.sample-2",
      "feat.sample-3",
    ]);
    expect(handsAt(state, 3).total).toBe(6);
    expect(handsAt(state, 2).total).toBe(4);
  });

  it("[BUILD-032] parts apply in application order, not in list order", () => {
    expect(
      handsAt(withHands([part(1, 3), part(6, 2, { set: true })])).total,
    ).toBe(7);
  });

  it("[BUILD-032] the ancestry's own effects see its printed hands", () => {
    expect(handsAt(withHands([part(2, 0)], { hands: 4 }), 0).total).toBe(4);
  });
});

describe("sizeAt [BUILD-032]", () => {
  it("[BUILD-032] the last size in application order counts, and an earlier reader sees the one before it", () => {
    const state: State = {
      ...makeState({ entities: [ancestry()] }),
      sizes: [
        { size: Size.TINY, source: "feat.second", order: 2 },
        { size: Size.LARGE, source: "heritage.first", order: 1 },
      ],
    };
    expect(sizeAt(state)).toBe(Size.TINY);
    expect(sizeAt(state, 2)).toBe(Size.LARGE);
    expect(sizeAt(state, 1)).toBe(Size.MEDIUM);
    expect(sizeAt(state, 0)).toBe(Size.MEDIUM);
  });

  it("[BUILD-032] a character without an ancestry has no size", () => {
    expect(sizeAt(makeState())).toBe(Size.UNSPECIFIED);
  });
});

const ANCESTRY_FEAT = "character/ancestry-feat-1";

const passive = (
  id: string,
  kind: JsonObject,
  more: JsonObject = {},
): JsonObject => ({ id, activation: PASSIVE, ...kind, ...more });

const steps = (id: string, n: number, limit: string): JsonObject =>
  passive(id, { setSize: { steps: n, limit } });

const sizeIs = (size: string): JsonObject => ({
  term: { kind: "TERM_KIND_SIZE", size },
});

const handsAtLeast = (n: number): JsonObject => ({
  compare: {
    lhs: { ref: { kind: "REF_KIND_HANDS" } },
    op: "COMPARE_OP_GE",
    rhs: { constant: n },
  },
});

/** The standard character with more ancestry body fields, more heritage effects and fields, and `picked` as its ancestry feat. */
function run(over: {
  ancestry?: JsonObject;
  ancestryEffects?: JsonObject[];
  heritage?: JsonObject[];
  heritageFields?: JsonObject;
  picked?: JsonObject;
  feats?: JsonObject[];
}) {
  const entities = [
    ...starterEntities().map((e): JsonObject => {
      const effects = (e["effects"] ?? []) as JsonObject[];
      if (e["id"] === "ancestry.fixture")
        return {
          ...e,
          ancestry: { ...(e["ancestry"] as JsonObject), ...over.ancestry },
          effects: [...effects, ...(over.ancestryEffects ?? [])],
        };
      return "heritage" in e
        ? {
            ...e,
            ...over.heritageFields,
            effects: [...effects, ...(over.heritage ?? [])],
          }
        : e;
    }),
    ...(over.picked === undefined ? [] : [over.picked]),
    ...(over.feats ?? []),
    entity("sense.sample", { sense: {} }),
    entity("movement.sample", { movement: {} }),
    entity("damage-type.sample", { damageType: {} }),
  ];
  const picked = over.picked?.["id"];
  const choices: Choice[] = starterChoices().map((c) =>
    c.slot === ANCESTRY_FEAT && typeof picked === "string"
      ? { ...c, picks: [picked] }
      : c,
  );
  const ruleset = fixtureRuleset(fixtureBundle(entities));
  return build(fixtureCharacter(ruleset, { choices }), ruleset);
}

const picked = (
  effects: JsonObject[],
  body: JsonObject = {},
  id = "feat.body",
): JsonObject =>
  feat(id, "ANCESTRY", body, effects, { traits: [{ name: "fixture" }] });

const perception = (b: ReturnType<typeof run>, source: string) =>
  b.sheet.stats
    .get("perception")
    ?.modifiers.filter((m) => m.source === source)
    .map((m) => [m.value, m.status]);

describe("size in the graph", () => {
  it("[BUILD-026] [BUILD-032] the sheet has the ancestry's size until an effect changes it, and the last one wins", () => {
    expect(run({}).sheet.size).toBe("medium");
    const large = passive("big", { setSize: { size: "SIZE_LARGE" } });
    expect(run({ heritage: [large] }).sheet.size).toBe("large");
    const b = run({
      heritage: [large],
      picked: picked([passive("small", { setSize: { size: "SIZE_SMALL" } })]),
    });
    expect(b.problems).toEqual([]);
    expect(b.sheet.size).toBe("small");
  });

  it("[BUILD-032] steps count from the ancestry's size and stop at the limit", () => {
    const size = (from: string, ...effects: JsonObject[]) =>
      run({ ancestry: { size: from }, heritage: effects }).sheet.size;
    expect(size("SIZE_MEDIUM", steps("s", -1, "SIZE_SMALL"))).toBe("small");
    expect(size("SIZE_MEDIUM", steps("s", -2, "SIZE_SMALL"))).toBe("small");
    expect(size("SIZE_MEDIUM", steps("s", 1, "SIZE_LARGE"))).toBe("large");
    expect(size("SIZE_MEDIUM", steps("s", 3, "SIZE_LARGE"))).toBe("large");
    expect(
      size(
        "SIZE_MEDIUM",
        steps("a", -1, "SIZE_TINY"),
        steps("b", -1, "SIZE_TINY"),
      ),
    ).toBe("small");
  });

  it("[BUILD-032] 0 steps give the ancestry's size back, whatever the limit", () => {
    breaksRule("set_size.steps_need_limit");
    const size = (effect: JsonObject) =>
      run({
        ancestry: { size: "SIZE_SMALL" },
        heritage: [passive("big", { setSize: { size: "SIZE_LARGE" } }), effect],
      }).sheet.size;
    expect(size(steps("s", 0, "SIZE_SMALL"))).toBe("small");
    expect(size(steps("s", 0, "SIZE_MEDIUM"))).toBe("small");
    expect(size(passive("s", { setSize: { steps: 0 } }))).toBe("small");
  });

  it("[BUILD-032] a limit the ancestry's size is already past changes nothing", () => {
    expect(
      run({
        ancestry: { size: "SIZE_TINY" },
        heritage: [steps("s", -1, "SIZE_SMALL")],
      }).sheet.size,
    ).toBe("tiny");
    expect(
      run({
        ancestry: { size: "SIZE_HUGE" },
        heritage: [steps("s", 1, "SIZE_LARGE")],
      }).sheet.size,
    ).toBe("huge");
    expect(
      run({
        ancestry: { size: "SIZE_TINY" },
        heritage: [
          passive("set", { setSize: { size: "SIZE_MEDIUM" } }),
          steps("s", -1, "SIZE_SMALL"),
        ],
      }).sheet.size,
    ).toBe("medium");
  });

  it("[BUILD-032] a toggled or situational effect changes neither size nor hands", () => {
    const b = run({
      heritage: [
        {
          id: "grow",
          activation: "ACTIVATION_TOGGLED",
          setSize: { size: "SIZE_LARGE" },
        },
        passive(
          "arms",
          { grantHands: { add: 2 } },
          { when: { term: { kind: "TERM_KIND_TOGGLE_ACTIVE", value: "x" } } },
        ),
      ],
      picked: picked([], { prerequisites: handsAtLeast(3) }),
    });
    expect(b.sheet.size).toBe("medium");
    expect(b.problems.map((p) => p.kind)).toEqual(["prerequisite-not-met"]);
  });

  it("[BUILD-020] a passive effect reads the size from before its own instance", () => {
    const b = run({
      heritage: [passive("big", { setSize: { size: "SIZE_LARGE" } })],
      picked: picked([
        passive("small", { setSize: { size: "SIZE_SMALL" } }),
        modifier("was-large", "PERCEPTION", 3, { when: sizeIs("SIZE_LARGE") }),
        modifier("is-small", "PERCEPTION", 5, { when: sizeIs("SIZE_SMALL") }),
      ]),
    });
    expect(b.problems).toEqual([]);
    expect(b.sheet.size).toBe("small");
    expect(perception(b, "feat.body")).toEqual([[3, "applied"]]);
  });

  it("[BUILD-020] a prerequisite reads the final size, whichever effect set it", () => {
    const outer = (size: string) =>
      run({
        picked: picked([grantFixed("grant", "feat.shrinker")], {
          prerequisites: sizeIs(size),
        }),
        feats: [
          feat("feat.shrinker", "SKILL", {}, [
            passive("small", { setSize: { size: "SIZE_SMALL" } }),
          ]),
        ],
      }).problems.map((p) => p.kind);
    expect(outer("SIZE_MEDIUM")).toEqual([]);
    const b = run({
      heritage: [passive("small", { setSize: { size: "SIZE_SMALL" } })],
      picked: picked([], { prerequisites: sizeIs("SIZE_MEDIUM") }),
    });
    expect(b.problems.map((p) => p.kind)).toEqual(["prerequisite-not-met"]);
  });
});

describe("hands in the graph", () => {
  it("[BUILD-032] [BUILD-020] a prerequisite for three or more hands passes with four and fails with two", () => {
    const needsThree = picked([], { prerequisites: handsAtLeast(3) });
    expect(run({ picked: needsThree }).problems.map((p) => p.kind)).toEqual([
      "prerequisite-not-met",
    ]);
    expect(
      run({
        heritage: [passive("arms", { grantHands: { add: 2 } })],
        picked: needsThree,
      }).problems,
    ).toEqual([]);
    expect(
      run({ ancestry: { hands: 4 }, picked: needsThree }).problems,
    ).toEqual([]);
  });

  it("[BUILD-027] a value reads the hands from before its own instance", () => {
    const b = run({
      ancestry: { hands: 3 },
      ancestryEffects: [
        passive("own", {
          modifier: {
            selector: { target: "SELECTOR_TARGET_PERCEPTION" },
            bonusType: "BONUS_TYPE_UNTYPED",
            value: { ref: { kind: "REF_KIND_HANDS" } },
          },
        }),
      ],
      heritage: [passive("arms", { grantHands: { set: 6 } })],
      picked: picked([
        passive("more", { grantHands: { add: 2 } }),
        passive("grip", {
          modifier: {
            selector: { target: "SELECTOR_TARGET_PERCEPTION" },
            bonusType: "BONUS_TYPE_UNTYPED",
            value: { ref: { kind: "REF_KIND_HANDS" } },
          },
        }),
      ]),
    });
    expect(b.problems).toEqual([]);
    expect(perception(b, "ancestry.fixture")).toEqual([[3, "applied"]]);
    expect(perception(b, "feat.body")).toEqual([[6, "applied"]]);
  });

  it("[BUILD-027] an error that only the hands before the instance give is reported once", () => {
    const perHand = {
      op: {
        operator: "OPERATOR_DIV_FLOOR",
        args: [{ constant: 6 }, { ref: { kind: "REF_KIND_HANDS" } }],
      },
    };
    const b = run({
      ancestry: { hands: 0 },
      picked: picked([
        passive("arms", { grantHands: { add: 2 } }),
        passive("grip", {
          modifier: {
            selector: { target: "SELECTOR_TARGET_PERCEPTION" },
            bonusType: "BONUS_TYPE_UNTYPED",
            value: perHand,
          },
        }),
      ]),
    });
    expect(perception(b, "feat.body")).toEqual([]);
    expect(b.problems.map((p) => [p.kind, p.entityId])).toEqual([
      ["data", "feat.body"],
    ]);
  });

  it("[BUILD-020] a prerequisite that reads free hands stands, flagged unverified", () => {
    const b = run({
      picked: picked([modifier("m", "PERCEPTION", 1)], {
        prerequisites: {
          compare: {
            lhs: { ref: { kind: "REF_KIND_FREE_HANDS" } },
            op: "COMPARE_OP_GE",
            rhs: { constant: 1 },
          },
        },
      }),
    });
    expect(b.problems).toEqual([]);
    expect(perception(b, "feat.body")).toEqual([[1, "applied"]]);
    expect(b.sheet.stats.get("perception")?.unverified).toBe(true);
  });
});

/** A Perception modifier of the character's number of hands. */
const perHand = (id: string): JsonObject =>
  passive(id, {
    modifier: {
      selector: { target: "SELECTOR_TARGET_PERCEPTION" },
      bonusType: "BONUS_TYPE_UNTYPED",
      value: HANDS,
    },
  });

const HANDS: JsonObject = { ref: { kind: "REF_KIND_HANDS" } };

/** `effects`, and the same with the last one first. */
const bothListings = (...effects: JsonObject[]): [string, JsonObject[]][] => [
  ["after", effects],
  ["before", [...effects.slice(-1), ...effects.slice(0, -1)]],
];

describe("an entity granted among its grantor's effects", () => {
  const grant = grantFixed("grant", "feat.inner");
  const inner = (...effects: JsonObject[]): JsonObject =>
    feat("feat.inner", "SKILL", {}, effects);

  it.each(
    bothListings(grant, passive("small", { setSize: { size: "SIZE_SMALL" } })),
  )(
    "[BUILD-020] [BUILD-032] sees the size its grantor gives %s the grant",
    (_, heritage) => {
      const when = sizeIs("SIZE_SMALL");
      const b = run({
        heritage,
        picked: picked([], { prerequisites: handsAtLeast(3) }),
        feats: [
          inner(
            passive("arms", { grantHands: { add: 2 } }, { when }),
            modifier("m", "PERCEPTION", 5, { when }),
          ),
        ],
      });
      expect(b.problems).toEqual([]);
      expect(perception(b, "feat.inner")).toEqual([[5, "applied"]]);
    },
  );

  it.each([
    [
      "sense",
      passive("given", { grantSense: { senseId: "sense.sample" } }),
      { term: { kind: "TERM_KIND_HAS_ENTITY", value: "sense.sample" } },
    ],
    [
      "training",
      passive("given", {
        grantProficiency: {
          selector: { target: "SELECTOR_TARGET_PERCEPTION" },
          rank: "PROFICIENCY_RANK_MASTER",
        },
      }),
      {
        term: {
          kind: "TERM_KIND_PROFICIENCY_AT_LEAST",
          selector: { target: "SELECTOR_TARGET_PERCEPTION" },
          rank: "PROFICIENCY_RANK_MASTER",
        },
      },
    ],
  ])(
    "[BUILD-020] sees a %s its grantor gives after the grant",
    (_, given, when) => {
      const b = run({
        heritage: [grant, given],
        picked: picked([], { prerequisites: handsAtLeast(3) }),
        feats: [
          inner(
            passive("arms", { grantHands: { add: 2 } }, { when }),
            modifier("m", "PERCEPTION", 5, { when }),
          ),
        ],
      });
      expect(b.problems).toEqual([]);
      expect(perception(b, "feat.inner")).toEqual([[5, "applied"]]);
    },
  );

  const choice = passive("choice", {
    choiceSet: {
      id: "choice",
      count: HANDS,
      filter: { kind: "ENTITY_KIND_SKILL" },
    },
  });
  const count = (b: ReturnType<typeof run>) =>
    b.choices.find((c) => c.slot === "feat.inner/choice")?.count;

  it.each(bothListings(grant, passive("arms", { grantHands: { add: 2 } })))(
    "[BUILD-027] a slot's count reads the hands its grantor gives %s the grant",
    (_, heritage) => {
      expect(count(run({ heritage, feats: [inner(choice)] }))).toBe(4);
    },
  );

  it("[BUILD-027] a slot's count doesn't read the hands its own or a later instance gives", () => {
    const reader = ent("feat.reader", { feat: {}, effects: [choice] });
    const base = makeState({ entities: [ancestry(), reader] });
    const order = base.granted.get("feat.reader")?.order ?? Number.NaN;
    const slotCount = (hands: readonly HandPart[]) =>
      openSlotsFor("feat.reader", { ...base, hands }).map((c) => c.count);
    expect(slotCount([part(2, order), part(4, order + 1)])).toEqual([2]);
    expect(slotCount([part(2, order - 1), part(4, order + 1)])).toEqual([4]);
  });
});

describe("values that read unverified hands", () => {
  const uncommon = { rarity: "RARITY_UNCOMMON" };
  const arms = passive("arms", { grantHands: { add: 2 } });
  const reader = feat("feat.reader", "SKILL", {}, [
    perHand("grip"),
    passive("fast", {
      setSpeed: { movementId: "movement.sample", value: HANDS },
    }),
    passive("tough", {
      resistance: { damageTypeId: "damage-type.sample", value: HANDS },
    }),
    passive("weak", {
      weakness: { damageTypeId: "damage-type.sample", value: HANDS },
    }),
    passive("pool", {
      resource: { id: "pool", max: HANDS, recharge: "RECHARGE_DAILY" },
    }),
    passive("level", {
      resource: {
        id: "level",
        recharge: "RECHARGE_DAILY",
        max: {
          levelTable: {
            entries: [
              { minLevel: 1, value: { constant: 1 } },
              { minLevel: 5, value: HANDS },
            ],
          },
        },
      },
    }),
    passive("half", {
      resource: {
        id: "half",
        recharge: "RECHARGE_DAILY",
        max: {
          op: {
            operator: "OPERATOR_DIV_FLOOR",
            args: [HANDS, { constant: 2 }],
          },
        },
      },
    }),
  ]);
  const readGrant = grantFixed("read", "feat.reader");
  const flags = ({ sheet, problems }: ReturnType<typeof run>) => {
    expect(problems).toEqual([]);
    const resource = (id: string) =>
      sheet.resources.find((r) => r.id === id)?.unverified;
    return {
      stat: sheet.stats.get("perception")?.unverified,
      dc: sheet.stats.get("dc.perception")?.unverified,
      speed: sheet.speeds.get("movement.sample")?.unverified,
      resistance: sheet.resistances[0]?.unverified,
      weakness: sheet.weaknesses[0]?.unverified,
      resource: resource("pool"),
      op: resource("half"),
      otherLevel: resource("level"),
    };
  };
  const all = (unverified: boolean) => ({
    stat: unverified,
    dc: unverified,
    speed: unverified,
    resistance: unverified,
    weakness: unverified,
    resource: unverified,
    op: unverified,
    otherLevel: false,
  });

  it("[BUILD-049] are unverified wherever they are used", () => {
    expect(
      flags(
        run({
          heritage: [arms],
          heritageFields: uncommon,
          picked: picked([readGrant]),
          feats: [reader],
        }),
      ),
    ).toEqual(all(true));
  });

  it("[BUILD-049] are verified when every part of the hands is", () => {
    expect(
      flags(
        run({ heritage: [arms], picked: picked([readGrant]), feats: [reader] }),
      ),
    ).toEqual(all(false));
  });

  it("[BUILD-049] are verified when a verified `set` replaces the unverified part", () => {
    expect(
      flags(
        run({
          heritage: [arms],
          heritageFields: uncommon,
          picked: picked([
            passive("four", { grantHands: { set: 4 } }),
            readGrant,
          ]),
          feats: [reader],
        }),
      ),
    ).toEqual(all(false));
  });
});
