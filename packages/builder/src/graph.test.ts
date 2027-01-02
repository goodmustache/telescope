import type { JsonObject } from "@bufbuild/protobuf";
import type { Choice, InventoryEntry } from "@telescope/character";
import { describe, expect, it } from "vitest";
import { breaksRule } from "../test/breaks-rule.ts";
import {
  choose,
  feat,
  grantFixed,
  grantPicks,
  modifier,
  PASSIVE,
  starterChoices,
  starterEntities,
  temporarily,
  trainSkill,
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
import { item } from "./owned.testing.ts";
import type { Build, Stat } from "./types.ts";

const run = (
  entities: JsonObject[],
  extra: Choice[] = [],
  replace: Choice[] = [],
  drop: string[] = [],
  inventory: InventoryEntry[] = [],
): Build => {
  const ruleset = fixtureRuleset(fixtureBundle(entities));
  const slots = new Set([...replace.map((c) => c.slot), ...drop]);
  const choices = [
    ...starterChoices().filter((c) => !slots.has(c.slot)),
    ...replace,
    ...extra,
  ];
  return build(
    { ...fixtureCharacter(ruleset, { choices }), inventory },
    ruleset,
  );
};

const stat = (b: Build, id: string): Stat => {
  const s = b.sheet.stats.get(id);
  if (s === undefined) throw new Error(`no stat ${id}`);
  return s;
};

const choice = (b: Build, key: string) => b.choices.find((c) => c.key === key);
const kinds = (b: Build) =>
  b.problems.map((p) => [p.kind, p.key ?? p.entityId]);
const ANCESTRY_FEAT = "character/ancestry-feat-1";
const GENERAL_FEAT = "character/general-feat-1";
const pickIn = (slot: string, ...picks: Choice["picks"]): Choice => ({
  slot,
  level: 1,
  picks,
});
const fixtureTrait = { traits: [{ name: "fixture" }] };

describe("application order", () => {
  it("[BUILD-002] phase B reads final attributes: a feat condition on Strength sees every boost", () => {
    const strong = feat(
      "feat.strong",
      "ANCESTRY",
      {},
      [
        modifier("grip", "AC", 1, {
          when: {
            compare: {
              lhs: {
                ref: {
                  kind: "REF_KIND_ATTRIBUTE_MODIFIER",
                  attribute: "ATTRIBUTE_STRENGTH",
                },
              },
              op: "COMPARE_OP_GE",
              rhs: { constant: 3 },
            },
          },
        }),
      ],
      fixtureTrait,
    );
    const b = run(
      [...starterEntities(), strong],
      [],
      [pickIn(ANCESTRY_FEAT, "feat.strong")],
    );
    expect(b.problems).toEqual([]);
    expect(
      stat(b, "ac").modifiers.map((m) => [m.source, m.status]),
    ).toContainEqual(["feat.strong", "applied"]);
  });

  it("[BUILD-002] feats apply in slot order, each followed by its own grants: an ancestry feat's granted training makes a general feat's training redundant", () => {
    const entities = [
      ...withGeneralSlot(starterEntities()),
      feat(
        "feat.first",
        "ANCESTRY",
        {},
        [grantFixed("grant", "feat.trainer")],
        fixtureTrait,
      ),
      feat("feat.trainer", "SKILL", {}, [
        trainSkill("train", "skill.lore-free"),
      ]),
      feat("feat.second", "GENERAL", {}, [
        trainSkill("train", "skill.finesse", "ON_REDUNDANT_CHOOSE_SKILL"),
      ]),
    ].map((e) =>
      e["id"] === "feat.trainer"
        ? feat("feat.trainer", "SKILL", {}, [
            trainSkill("train", "skill.finesse"),
          ])
        : e,
    );
    const b = run(
      entities,
      [pickIn(GENERAL_FEAT, "feat.second")],
      [
        pickIn(ANCESTRY_FEAT, "feat.first"),
        pickIn("character/additional-skills", "skill.insight"),
      ],
    );
    expect(choice(b, `${GENERAL_FEAT}@1>feat.second/train@1`)).toMatchObject({
      via: `${GENERAL_FEAT}@1`,
      complete: false,
    });
  });

  it("[BUILD-014] a trained skill at level 1 is level + 2, never + 4", () => {
    const b = run(starterEntities());
    const brawn = stat(b, "skill.brawn");
    expect(brawn.base.find((p) => p.label === "trained")).toMatchObject({
      value: 3,
      source: "class.fixture",
    });
  });
});

describe("via", () => {
  const entities = () => [
    ...starterEntities().map((e) =>
      e["id"] === "subclass.fixture-path"
        ? entity("subclass.fixture-path", {
            subclass: { classId: "class.fixture", subclassKind: "path" },
            effects: [
              choose("drill", "SKILL"),
              grantFixed("bonus", "feat.inner"),
            ],
          })
        : e,
    ),
    feat(
      "feat.outer",
      "ANCESTRY",
      {},
      [grantFixed("grant", "feat.inner")],
      fixtureTrait,
    ),
    feat("feat.inner", "SKILL", { repeatable: true }, [
      choose("focus", "SKILL"),
    ]),
  ];

  it("[BUILD-003] a slot's via is the nearest granting pick's key, unset for root and subclass grants, and every slot is level 1", () => {
    const b = run(entities(), [], [pickIn(ANCESTRY_FEAT, "feat.outer")]);
    expect(choice(b, "subclass.fixture-path/drill@1")).toMatchObject({
      level: 1,
    });
    expect(choice(b, "subclass.fixture-path/drill@1")?.via).toBeUndefined();
    expect(choice(b, "feat.inner/focus@1")?.via).toBeUndefined();
    expect(choice(b, `${ANCESTRY_FEAT}@1>feat.inner/focus@1`)).toMatchObject({
      via: `${ANCESTRY_FEAT}@1`,
      level: 1,
    });
    expect(b.choices.every((c) => c.level === 1)).toBe(true);
  });

  it("[BUILD-003] a stored choice under the wrong via is bad-via, and one the graph does not open is orphaned-pick, never applied", () => {
    const b = run(
      entities(),
      [
        {
          slot: "feat.inner/focus",
          level: 1,
          via: "character/heritage@1",
          picks: ["skill.finesse"],
        },
        pickIn(GENERAL_FEAT, "feat.outer"),
      ],
      [pickIn(ANCESTRY_FEAT, "feat.outer")],
    );
    expect(kinds(b)).toEqual([
      ["orphaned-pick", `${GENERAL_FEAT}@1`],
      ["bad-via", "character/heritage@1>feat.inner/focus@1"],
    ]);
    expect(b.problems.every((p) => p.message.length <= 1000)).toBe(true);
  });

  it("[BUILD-003] two fixed grants of one entity under one nearest choice get distinct, deterministic keys", () => {
    const twice = feat(
      "feat.twice",
      "ANCESTRY",
      { repeatable: true },
      [grantFixed("a", "feat.inner"), grantFixed("b", "feat.inner")],
      fixtureTrait,
    );
    const inner = feat("feat.inner", "SKILL", { repeatable: true }, [
      choose("focus", "SKILL"),
    ]);
    const b = run(
      [...starterEntities(), twice, inner],
      [],
      [pickIn(ANCESTRY_FEAT, "feat.twice")],
    );
    const keys = b.choices
      .filter((c) => c.slot === "feat.inner/focus")
      .map((c) => c.key);
    expect(keys).toEqual([
      `${ANCESTRY_FEAT}@1>feat.inner/focus@1`,
      `${ANCESTRY_FEAT}@1>feat.twice/b@1>feat.inner/focus@1`,
    ]);
    expect(b.problems).toEqual([]);
  });

  describe("two copies of a picked feat", () => {
    const some = (id: string, count = 2): JsonObject => {
      const one = choose(id, "FEAT");
      return {
        ...one,
        choiceSet: {
          ...(one["choiceSet"] as JsonObject),
          count: { constant: count },
        },
      };
    };
    const repeats = (id: string, effects: JsonObject[]) =>
      feat(id, "GENERAL", { repeatable: true }, effects);
    /** The character whose subclass gives `effects`, so what these grant has no `via`. */
    const given = (
      effects: JsonObject[],
      feats: JsonObject[],
      picks: Choice[] = [],
    ) =>
      run(
        [
          ...starterEntities().map((e) =>
            e["id"] === "subclass.fixture-path"
              ? entity("subclass.fixture-path", {
                  subclass: { classId: "class.fixture", subclassKind: "path" },
                  effects,
                })
              : e,
          ),
          ...feats,
        ],
        picks,
      );
    /** Grants `to`, whose choice `pick` is filled with `picks`. */
    const filled = (to: string, picks: string[]) =>
      grantFixed("g", to, {
        presets: [
          {
            choiceId: "pick",
            picks: { picks: picks.map((entityId) => ({ entityId })) },
          },
        ],
      });
    const FOCUS = choose("focus", "SKILL");
    const GIFT = repeats("feat.gift", [
      some("pick"),
      grantPicks("give", "pick"),
    ]);
    /** The `via` and the picks of each choice of `slot`. */
    const opened = (b: Build, slot: string) =>
      b.choices
        .filter((c) => c.slot === slot)
        .map((c) => [c.via, c.picks, c.complete]);
    const PICK = "feat.gift/pick@1";

    it("[BUILD-003] a feat that a pick grants and one picked beside it get two vias", () => {
      const b = given(
        [filled("feat.gift", ["feat.other", "feat.extra"])],
        [
          GIFT,
          repeats("feat.other", [grantFixed("g", "feat.extra")]),
          repeats("feat.extra", [FOCUS]),
        ],
      );
      expect(opened(b, "feat.extra/focus").map(([via]) => via)).toEqual([
        PICK,
        `${PICK}>feat.gift/give@1`,
      ]);
      expect(b.problems).toEqual([]);
    });

    it("[BUILD-003] each copy of a repeatable feat that a preset lists has a via of its own", () => {
      const b = given(
        [filled("feat.gift", ["feat.d", "feat.d", "feat.d"])],
        [
          {
            ...GIFT,
            effects: [some("pick", 3), grantPicks("give", "pick")],
          },
          repeats("feat.d", [FOCUS]),
        ],
      );
      expect(opened(b, "feat.d/focus").map(([via]) => via)).toEqual([
        PICK,
        `${PICK}>feat.gift/give-2@1`,
        `${PICK}>feat.gift/give@1`,
      ]);
      expect(b.problems).toEqual([]);
    });

    it("[BUILD-003] a pick stored once for two copies stays with the first, the second has an open choice, and the picked feats stay", () => {
      const b = given(
        [grantFixed("g", "feat.gift")],
        [
          GIFT,
          repeats("feat.other", [grantFixed("g", "feat.extra")]),
          repeats("feat.extra", [FOCUS]),
        ],
        [
          pickIn("feat.gift/pick", "feat.other", "feat.extra"),
          { ...pickIn("feat.extra/focus", "skill.finesse"), via: PICK },
        ],
      );
      expect(choice(b, PICK)).toMatchObject({
        picks: ["feat.other", "feat.extra"],
        complete: true,
      });
      expect(opened(b, "feat.extra/focus")).toEqual([
        [PICK, ["skill.finesse"], true],
        [`${PICK}>feat.gift/give@1`, [], false],
      ]);
      expect(b.problems).toEqual([]);
    });

    it("[BUILD-003] picked feats that are all different have the plain via", () => {
      const b = given(
        [filled("feat.gift", ["feat.d", "feat.e"])],
        [GIFT, repeats("feat.d", [FOCUS]), repeats("feat.e", [FOCUS])],
      );
      expect(opened(b, "feat.d/focus").map(([via]) => via)).toEqual([PICK]);
      expect(opened(b, "feat.e/focus").map(([via]) => via)).toEqual([PICK]);
    });

    it("[BUILD-003] a pick stored below the second copy without that copy's via no longer applies, and the picked feats stay", () => {
      const ONCE = "feat.once/pick@1";
      const b = given(
        [filled("feat.once", ["feat.d", "feat.d"])],
        [
          feat("feat.once", "GENERAL", {}, [
            some("pick"),
            grantPicks("give", "pick"),
          ]),
          repeats("feat.d", [grantFixed("g", "feat.gift")]),
          repeats("feat.gift", [FOCUS]),
        ],
        [
          { ...pickIn("feat.gift/focus", "skill.finesse"), via: ONCE },
          {
            ...pickIn("feat.gift/focus", "skill.insight"),
            via: `${ONCE}>feat.d/g@1`,
          },
        ],
      );
      expect(choice(b, ONCE)?.picks).toEqual(["feat.d", "feat.d"]);
      expect(opened(b, "feat.gift/focus")).toEqual([
        [ONCE, ["skill.finesse"], true],
        [`${ONCE}>feat.once/give@1`, [], false],
      ]);
      expect(kinds(b)).toEqual([
        ["bad-via", `${ONCE}>feat.d/g@1>feat.gift/focus@1`],
      ]);
    });
  });

  it("[BUILD-003] every instance reads its own choice through its via", () => {
    const counter = feat(
      "feat.counter",
      "ANCESTRY",
      {},
      [
        {
          id: "pick",
          activation: PASSIVE,
          choiceSet: {
            id: "pick",
            count: { constant: 2 },
            filter: { kind: "ENTITY_KIND_SKILL" },
          },
        },
        {
          id: "count",
          activation: PASSIVE,
          modifier: {
            selector: { target: "SELECTOR_TARGET_AC" },
            bonusType: "BONUS_TYPE_UNTYPED",
            value: { ref: { kind: "REF_KIND_CHOICE", choiceId: "pick" } },
          },
        },
      ],
      fixtureTrait,
    );
    const b = run(
      [...starterEntities(), counter],
      [
        {
          slot: "feat.counter/pick",
          level: 1,
          via: `${ANCESTRY_FEAT}@1`,
          picks: ["skill.brawn", "skill.finesse"],
        },
      ],
      [pickIn(ANCESTRY_FEAT, "feat.counter")],
    );
    expect(b.problems).toEqual([]);
    expect(
      stat(b, "ac").modifiers.find((m) => m.source === "feat.counter"),
    ).toMatchObject({
      value: 2,
    });
  });
});

describe("problems", () => {
  it("[BUILD-030] problems sort by choice key, then pick index", () => {
    const b = run(
      starterEntities(),
      [],
      [
        pickIn(
          "character/free-boosts",
          { attribute: "strength" },
          { attribute: "strength" },
        ),
        pickIn(ANCESTRY_FEAT, "feat.absent-one"),
        pickIn("character/additional-skills", "skill.brawn", "skill.insight"),
      ],
    );
    const order = b.problems.map((p) => [p.key, p.pick]);
    expect(order).toEqual(
      [...order].sort(([ka, pa], [kb, pb]) =>
        String(ka) < String(kb)
          ? -1
          : String(ka) > String(kb)
            ? 1
            : Number(pa) - Number(pb),
      ),
    );
    expect(b.problems.length).toBeGreaterThanOrEqual(3);
  });

  it("[BUILD-002] a grant cycle is one data problem and grants nothing further", () => {
    const a = feat("feat.loop-a", "SKILL", {}, [
      grantFixed("next", "feat.loop-b"),
    ]);
    const bFeat = feat("feat.loop-b", "SKILL", {}, [
      grantFixed("back", "feat.loop-a"),
      modifier("ac", "AC", 1),
    ]);
    const entities = starterEntities().map((e) =>
      e["id"] === "background.fixture"
        ? {
            ...e,
            effects: [
              ...(e["effects"] as JsonObject[]),
              grantFixed("loop", "feat.loop-a"),
            ],
          }
        : e,
    );
    const b = run([...entities, a, bFeat]);
    expect(b.problems).toMatchObject([
      { kind: "data", entityId: "feat.loop-a" },
    ]);
    expect(
      stat(b, "ac").modifiers.filter((m) => m.source === "feat.loop-b"),
    ).toHaveLength(1);
  });

  it("[BUILD-002] a grant cycle through a picked feat is one data problem, and the picked feat and its grant apply", () => {
    const ancestral = feat(
      "feat.ancestral",
      "ANCESTRY",
      {},
      [grantFixed("g", "feat.loop"), modifier("m", "AC", 3)],
      fixtureTrait,
    );
    const loop = feat("feat.loop", "GENERAL", {}, [
      grantFixed("g", "feat.ancestral"),
      modifier("m", "AC", 2),
    ]);
    const b = run([
      ...starterEntities().filter((e) => e["id"] !== "feat.ancestral"),
      ancestral,
      loop,
    ]);
    expect(b.problems).toMatchObject([
      { kind: "data", entityId: "feat.ancestral" },
    ]);
    expect(
      stat(b, "ac")
        .modifiers.map((m) => m.source)
        .filter((m) => m.startsWith("feat.")),
    ).toEqual(["feat.ancestral", "feat.loop"]);
  });

  it("[BUILD-030] a grant of an entity missing from the ruleset is one data problem", () => {
    const a = feat(
      "feat.lost",
      "ANCESTRY",
      {},
      [grantFixed("next", "feat.nowhere")],
      fixtureTrait,
    );
    const b = run(
      [...starterEntities(), a],
      [],
      [pickIn(ANCESTRY_FEAT, "feat.lost")],
    );
    expect(b.problems).toMatchObject([
      { kind: "data", entityId: "feat.nowhere" },
    ]);
  });

  it("[BUILD-002] an attributeBoosts effect outside phase A is one data problem and does not apply", () => {
    const a = feat(
      "feat.booster",
      "ANCESTRY",
      {},
      [
        {
          id: "boost",
          activation: PASSIVE,
          attributeBoosts: { fixed: ["ATTRIBUTE_CHARISMA"] },
        },
      ],
      fixtureTrait,
    );
    const b = run(
      [...starterEntities(), a],
      [],
      [pickIn(ANCESTRY_FEAT, "feat.booster")],
    );
    expect(b.problems).toMatchObject([
      { kind: "data", entityId: "feat.booster" },
    ]);
    expect(b.sheet.attributes.charisma.modifier).toBe(-1);
  });

  it("[BUILD-027] an effect expression error and a prerequisite Compare error are data problems", () => {
    const divZero = {
      op: {
        operator: "OPERATOR_DIV_FLOOR",
        args: [{ constant: 1 }, { constant: 0 }],
      },
    };
    const a = feat(
      "feat.broken",
      "ANCESTRY",
      {
        prerequisites: {
          compare: { lhs: divZero, op: "COMPARE_OP_GE", rhs: { constant: 0 } },
        },
      },
      [
        {
          ...modifier("bad", "AC", 1),
          modifier: {
            selector: { target: "SELECTOR_TARGET_AC" },
            bonusType: "BONUS_TYPE_UNTYPED",
            value: divZero,
          },
        },
      ],
      fixtureTrait,
    );
    const b = run(
      [...starterEntities(), a],
      [],
      [pickIn(ANCESTRY_FEAT, "feat.broken")],
    );
    expect(b.problems.map((p) => [p.kind, p.entityId])).toEqual([
      ["data", "feat.broken"],
      ["data", "feat.broken"],
    ]);
    expect(
      stat(b, "ac").modifiers.filter((m) => m.source === "feat.broken"),
    ).toEqual([]);
  });
});

describe("prerequisites in the walk", () => {
  const otherAncestry = [
    entity("ancestry.other", {
      ancestry: { hp: 6, size: "SIZE_SMALL", featTraits: ["other"] },
    }),
    entity("trait.other"),
    entity("class.other", {
      class: { classTrait: "other", keyAttributes: ["ATTRIBUTE_WISDOM"] },
    }),
    feat("feat.other-ways", "ANCESTRY", {}, [modifier("ways", "AC", 1)], {
      traits: [{ name: "other" }],
    }),
  ];

  it("[BUILD-017] a standard heritage's featTraits join the ancestry feat pool", () => {
    const kin = feat("feat.kin", "ANCESTRY", {}, [modifier("kin", "AC", 1)], {
      traits: [{ name: "kin" }],
    });
    const entities = [
      ...starterEntities().map((e) =>
        e["id"] === "heritage.fixture"
          ? entity("heritage.fixture", {
              heritage: { ancestryId: "ancestry.fixture", featTraits: ["kin"] },
            })
          : e,
      ),
      entity("trait.kin"),
      kin,
    ];
    const b = run(entities, [], [pickIn(ANCESTRY_FEAT, "feat.kin")]);
    expect(b.problems).toEqual([]);
    expect(stat(b, "ac").modifiers.map((m) => m.source)).toContain("feat.kin");
  });

  it("[BUILD-019] an ancestry feat whose pool came from a dropped adopted-ancestry feat is exactly one illegal-pick", () => {
    const adopted = feat(
      "feat.adopted",
      "GENERAL",
      {
        prerequisites: {
          term: { kind: "TERM_KIND_HAS_ENTITY", value: "class.other" },
        },
      },
      [
        choose("ancestry", "ANCESTRY"),
        {
          id: "pool",
          activation: PASSIVE,
          grantFeatPool: { fromChoice: "ancestry" },
        },
      ],
    );
    const entities = [
      ...withGeneralSlot(starterEntities()),
      ...otherAncestry,
      adopted,
    ];
    const picks = [
      pickIn(GENERAL_FEAT, "feat.adopted"),
      {
        slot: "feat.adopted/ancestry",
        level: 1,
        via: `${GENERAL_FEAT}@1`,
        picks: ["ancestry.other"],
      },
    ];
    const b = run(entities, picks, [pickIn(ANCESTRY_FEAT, "feat.other-ways")]);
    expect(b.problems).toMatchObject([
      {
        kind: "illegal-pick",
        key: `${ANCESTRY_FEAT}@1`,
        pick: 0,
        entityId: "feat.other-ways",
      },
      {
        kind: "prerequisite-not-met",
        key: `${GENERAL_FEAT}@1`,
        pick: 0,
        entityId: "feat.adopted",
      },
    ]);
    expect(
      stat(b, "ac").modifiers.filter((m) => m.source === "feat.other-ways"),
    ).toEqual([]);

    // With the prerequisite met, the pool holds and both feats apply.
    const met = run(
      entities.map((e) =>
        e["id"] === "feat.adopted"
          ? feat("feat.adopted", "GENERAL", {}, [
              choose("ancestry", "ANCESTRY"),
              {
                id: "pool",
                activation: PASSIVE,
                grantFeatPool: { fromChoice: "ancestry" },
              },
            ])
          : e,
      ),
      picks,
      [pickIn(ANCESTRY_FEAT, "feat.other-ways")],
    );
    expect(met.problems).toEqual([]);
    expect(stat(met, "ac").modifiers.map((m) => m.source)).toContain(
      "feat.other-ways",
    );
  });

  it("[BUILD-019] a drop that unmasks a placement judges it too: one failing feat in two ancestry slots is dropped in both", () => {
    const twoSlots = starterEntities().map((e) =>
      e["id"] === "progression.fixture"
        ? progression({
            featSlots: [
              { level: 1, category: "FEAT_CATEGORY_ANCESTRY" },
              { level: 1, category: "FEAT_CATEGORY_ANCESTRY" },
            ],
          })
        : e,
    );
    const gated = feat(
      "feat.gated",
      "ANCESTRY",
      {
        prerequisites: {
          term: { kind: "TERM_KIND_HAS_ENTITY", value: "class.other" },
        },
      },
      [modifier("bonus", "AC", 5)],
      fixtureTrait,
    );
    const b = run(
      [...twoSlots, ...otherAncestry, gated],
      [pickIn("character/ancestry-feat-2", "feat.gated")],
      [pickIn(ANCESTRY_FEAT, "feat.gated")],
    );
    expect(kinds(b)).toEqual([
      ["prerequisite-not-met", `${ANCESTRY_FEAT}@1`],
      ["prerequisite-not-met", "character/ancestry-feat-2@1"],
    ]);
    expect(
      stat(b, "ac").modifiers.filter((m) => m.source === "feat.gated"),
    ).toEqual([]);
  });

  it("[BUILD-019] two feats among a class's level-1 features are separate placements: one failing drops only itself", () => {
    const klass = entity("class.fixture", {
      class: {
        classTrait: "fixture",
        keyAttributes: ["ATTRIBUTE_STRENGTH"],
        hpPerLevel: 10,
        additionalSkills: { constant: 1 },
        subclassSlots: [{ id: "path", level: 1, subclassKind: "path" }],
        advancement: [
          { level: 1, featureIds: ["feat.drilled", "feat.gated-drill"] },
        ],
      },
      effects: [
        {
          id: "boost",
          activation: PASSIVE,
          attributeBoosts: { fixed: ["ATTRIBUTE_STRENGTH"] },
        },
        trainSkill("skill", "skill.brawn"),
      ],
    });
    const b = run([
      ...starterEntities().map((e) =>
        e["id"] === "class.fixture" ? klass : e,
      ),
      ...otherAncestry,
      feat("feat.drilled", "CLASS", {}, [modifier("drilled", "AC", 1)]),
      feat(
        "feat.gated-drill",
        "CLASS",
        {
          prerequisites: {
            term: { kind: "TERM_KIND_HAS_ENTITY", value: "class.other" },
          },
        },
        [modifier("gated", "AC", 2)],
      ),
    ]);
    expect(b.problems).toMatchObject([
      { kind: "prerequisite-not-met", entityId: "feat.gated-drill" },
    ]);
    const sources = stat(b, "ac").modifiers.map((m) => m.source);
    expect(sources).toContain("feat.drilled");
    expect(sources).not.toContain("feat.gated-drill");
  });

  it("[BUILD-019] a dropped feat's grants vanish, and its training no longer makes a later grant redundant", () => {
    const entities = [
      ...withGeneralSlot(starterEntities()),
      ...otherAncestry,
      feat(
        "feat.gated",
        "ANCESTRY",
        {
          prerequisites: {
            term: { kind: "TERM_KIND_HAS_ENTITY", value: "class.other" },
          },
        },
        [
          trainSkill("train", "skill.finesse"),
          grantFixed("grant", "feat.observant"),
        ],
        fixtureTrait,
      ),
      feat("feat.later", "GENERAL", {}, [
        trainSkill("train", "skill.finesse", "ON_REDUNDANT_CHOOSE_SKILL"),
      ]),
    ];
    const b = run(
      entities.map((e) =>
        e["id"] === "background.fixture"
          ? entity("background.fixture", {
              background: {},
              effects: [trainSkill("skill", "skill.insight")],
            })
          : e,
      ),
      [pickIn(GENERAL_FEAT, "feat.later")],
      [
        pickIn(ANCESTRY_FEAT, "feat.gated"),
        pickIn("character/additional-skills", { lore: "Docking" }),
      ],
      ["background.fixture/boosts"],
    );
    expect(kinds(b).filter(([k]) => k === "prerequisite-not-met")).toEqual([
      ["prerequisite-not-met", `${ANCESTRY_FEAT}@1`],
    ]);
    expect(
      b.choices.find((c) => c.slot === "feat.later/train"),
    ).toBeUndefined();
    expect(stat(b, "perception").modifiers.map((m) => m.source)).not.toContain(
      "feat.observant",
    );
    expect(
      stat(b, "skill.finesse").base.find((p) => p.label === "trained")?.source,
    ).toBe("feat.later");
  });

  it("[BUILD-017] a pick of an option whose when is false is illegal-pick and does not apply", () => {
    const picky = feat(
      "feat.options",
      "ANCESTRY",
      {},
      [
        {
          id: "style",
          activation: PASSIVE,
          choiceSet: {
            id: "style",
            count: { constant: 1 },
            optionList: {
              options: [
                {
                  id: "heavy",
                  label: "Heavy",
                  when: {
                    term: {
                      kind: "TERM_KIND_HAS_ENTITY",
                      value: "class.other",
                    },
                  },
                },
                { id: "light", label: "Light" },
              ],
            },
          },
        },
      ],
      fixtureTrait,
    );
    const b = run(
      [...starterEntities(), ...otherAncestry, picky],
      [
        {
          slot: "feat.options/style",
          level: 1,
          via: `${ANCESTRY_FEAT}@1`,
          picks: [{ option: "heavy" }],
        },
      ],
      [pickIn(ANCESTRY_FEAT, "feat.options")],
    );
    expect(b.problems).toMatchObject([
      {
        kind: "illegal-pick",
        key: `${ANCESTRY_FEAT}@1>feat.options/style@1`,
        pick: 0,
      },
    ]);
    expect(choice(b, `${ANCESTRY_FEAT}@1>feat.options/style@1`)?.picks).toEqual(
      [],
    );
  });
});

describe("legality across the walk", () => {
  it("[BUILD-016] a preset's pick fills the granted feat's choice, and the feat is not a duplicate of itself", () => {
    const assured = feat("feat.assured", "SKILL", {}, [
      choose("skill", "SKILL"),
    ]);
    const background = entity("background.fixture", {
      background: {},
      effects: [
        {
          id: "boosts",
          activation: PASSIVE,
          attributeBoosts: {
            chooseOneOf: [
              { attributes: ["ATTRIBUTE_STRENGTH", "ATTRIBUTE_WISDOM"] },
            ],
            freeCount: 1,
          },
        },
        choose("pick", "SKILL"),
        grantFixed("grant", "feat.assured", {
          presets: [{ choiceId: "skill", fromChoice: "pick" }],
        }),
      ],
    });
    const entities = [
      ...starterEntities().map((e) =>
        e["id"] === "background.fixture" ? background : e,
      ),
      assured,
    ];
    const b = run(entities, [
      pickIn("background.fixture/pick", "skill.finesse"),
    ]);
    expect(b.problems).toEqual([]);
    expect(choice(b, "feat.assured/skill@1")).toMatchObject({
      picks: ["skill.finesse"],
      complete: true,
    });
  });

  it("[BUILD-016] every instance takes the presets of its own grant, under the via that tells it apart", () => {
    const background = entity("background.fixture", {
      background: {},
      effects: [
        {
          id: "boosts",
          activation: PASSIVE,
          attributeBoosts: {
            chooseOneOf: [
              { attributes: ["ATTRIBUTE_STRENGTH", "ATTRIBUTE_WISDOM"] },
            ],
            freeCount: 1,
          },
        },
        choose("pick", "SKILL"),
        grantFixed("g1", "class-feature.knack", {
          presets: [{ choiceId: "skill", fromChoice: "pick" }],
        }),
        grantFixed("g2", "class-feature.knack", {
          presets: [{ choiceId: "skill", fromChoice: "pick" }],
        }),
      ],
    });
    const heritage = entity("heritage.fixture", {
      heritage: { ancestryId: "ancestry.fixture" },
      effects: [
        grantFixed("g", "class-feature.knack", {
          presets: [
            {
              choiceId: "skill",
              picks: { picks: [{ entityId: "skill.insight" }] },
            },
          ],
        }),
      ],
    });
    const knack = entity("class-feature.knack", {
      classFeature: {},
      effects: [choose("skill", "SKILL")],
    });
    const entities = [
      ...starterEntities().map((e) =>
        e["id"] === "background.fixture"
          ? background
          : e["id"] === "heritage.fixture"
            ? heritage
            : e,
      ),
      knack,
    ];
    const b = run(entities, [
      pickIn("background.fixture/pick", "skill.finesse"),
    ]);
    expect(b.problems).toEqual([]);
    expect(
      b.choices
        .filter((c) => c.slot === "class-feature.knack/skill")
        .map((c) => [c.key, c.picks, c.complete]),
    ).toEqual([
      [
        "background.fixture/g1@1>class-feature.knack/skill@1",
        ["skill.finesse"],
        true,
      ],
      [
        "background.fixture/g2@1>class-feature.knack/skill@1",
        ["skill.finesse"],
        true,
      ],
      ["class-feature.knack/skill@1", ["skill.insight"], true],
    ]);
  });

  it("[BUILD-014][BUILD-017] a feat that only a refused skill pick makes the graph grant is no duplicate", () => {
    const late = feat("feat.late", "GENERAL", {}, [
      trainSkill("a", "skill.x0"),
      trainSkill("b", "skill.x0", "ON_REDUNDANT_CHOOSE_SKILL"),
      {
        id: "c",
        activation: PASSIVE,
        grantProficiency: {
          selector: { target: "SELECTOR_TARGET_SKILL", key: "skill.x1" },
          rank: "PROFICIENCY_RANK_TRAINED",
          onRedundant: "ON_REDUNDANT_GRANT_ENTITY",
          redundantGrant: { entityId: "feat.gift" },
        },
      },
    ]);
    const b = run(
      [
        ...withGeneralSlot(starterEntities()),
        ...["skill.x0", "skill.x1"].map((id) =>
          entity(id, { skill: { attribute: "ATTRIBUTE_WISDOM" } }),
        ),
        feat("feat.gift", "ANCESTRY", {}, [], fixtureTrait),
        late,
      ],
      [
        pickIn(GENERAL_FEAT, "feat.late"),
        {
          ...pickIn("feat.late/b", "skill.x1"),
          via: `${GENERAL_FEAT}@1`,
        },
      ],
      [pickIn(ANCESTRY_FEAT, "feat.gift")],
    );
    expect(b.problems).toMatchObject([
      {
        kind: "illegal-pick",
        pick: 0,
        message: expect.stringContaining("skill.x1"),
      },
    ]);
    expect(b.problems[0]?.key).toContain("feat.late/b");
    expect(choice(b, `${ANCESTRY_FEAT}@1`)?.picks).toEqual(["feat.gift"]);
  });

  it("[BUILD-014] refuses each of many illegal skill picks, with another pick that is refused anew after each", () => {
    const ids = Array.from({ length: 20 }, (_, i) => `y${i}`);
    const b = run(
      [
        ...withGeneralSlot(starterEntities()),
        ...["x", ...ids].map((id) =>
          entity(`skill.${id}`, { skill: { attribute: "ATTRIBUTE_WISDOM" } }),
        ),
        feat("feat.gift", "ANCESTRY", {}, [], fixtureTrait),
        feat("feat.late", "GENERAL", {}, [
          ...ids.map((id) => trainSkill(id, `skill.${id}`)),
          grantFixed("gift", "feat.gift"),
        ]),
        feat("feat.many", "GENERAL", {}, [
          trainSkill("x", "skill.x"),
          ...ids.map((id) =>
            trainSkill(id, "skill.x", "ON_REDUNDANT_CHOOSE_SKILL"),
          ),
          grantFixed("late", "feat.late"),
        ]),
      ],
      [
        pickIn(GENERAL_FEAT, "feat.many"),
        ...ids.map((id) => ({
          ...pickIn(`feat.many/${id}`, `skill.${id}`),
          via: `${GENERAL_FEAT}@1`,
        })),
      ],
      [pickIn(ANCESTRY_FEAT, "feat.gift")],
    );
    expect(b.problems.filter((p) => p.kind === "illegal-pick")).toHaveLength(
      ids.length,
    );
    expect(b.problems.filter((p) => p.kind === "duplicate-feat")).toHaveLength(
      1,
    );
  });

  it("[BUILD-017] a feat a background grants by choice and picked again in a later slot is one duplicate-feat on the later pick", () => {
    const background = entity("background.fixture", {
      background: {},
      effects: [
        {
          id: "boosts",
          activation: PASSIVE,
          attributeBoosts: {
            chooseOneOf: [
              { attributes: ["ATTRIBUTE_STRENGTH", "ATTRIBUTE_WISDOM"] },
            ],
            freeCount: 1,
          },
        },
        trainSkill("skill", "skill.insight"),
        choose("feat", "FEAT"),
        grantPicks("grant", "feat"),
      ],
    });
    const general = feat("feat.keen", "GENERAL", {}, [
      modifier("keen", "PERCEPTION", 1),
    ]);
    const entities = [
      ...withGeneralSlot(starterEntities()).map((e) =>
        e["id"] === "background.fixture" ? background : e,
      ),
      general,
    ];
    const b = run(entities, [
      pickIn("background.fixture/feat", "feat.keen"),
      pickIn(GENERAL_FEAT, "feat.keen"),
    ]);
    expect(b.problems).toMatchObject([
      { kind: "duplicate-feat", key: `${GENERAL_FEAT}@1`, pick: 0 },
    ]);
    expect(
      stat(b, "perception").modifiers.filter((m) => m.source === "feat.keen"),
    ).toHaveLength(1);
  });

  it("[BUILD-017] a feat a class choice grants first in application order, and a choice whose key sorts first also picks, is duplicate-feat on the class choice", () => {
    const klass = entity("class.fixture", {
      class: {
        classTrait: "fixture",
        keyAttributes: ["ATTRIBUTE_STRENGTH"],
        hpPerLevel: 10,
        additionalSkills: { constant: 1 },
        subclassSlots: [{ id: "path", level: 1, subclassKind: "path" }],
      },
      effects: [
        {
          id: "boost",
          activation: PASSIVE,
          attributeBoosts: { fixed: ["ATTRIBUTE_STRENGTH"] },
        },
        trainSkill("skill", "skill.brawn"),
        choose("feat", "FEAT"),
        grantPicks("grant", "feat"),
      ],
    });
    const keen = feat("feat.keen", "GENERAL", {}, [
      modifier("keen", "PERCEPTION", 1),
    ]);
    const chooser = feat(
      "feat.chooser",
      "ANCESTRY",
      {},
      [choose("pick", "FEAT"), grantPicks("grant", "pick")],
      fixtureTrait,
    );
    const entities = [
      ...starterEntities().map((e) =>
        e["id"] === "class.fixture" ? klass : e,
      ),
      keen,
      chooser,
    ];
    const b = run(
      entities,
      [
        pickIn("class.fixture/feat", "feat.keen"),
        {
          slot: "feat.chooser/pick",
          level: 1,
          via: `${ANCESTRY_FEAT}@1`,
          picks: ["feat.keen"],
        },
      ],
      [pickIn(ANCESTRY_FEAT, "feat.chooser")],
    );
    expect(b.problems).toMatchObject([
      { kind: "duplicate-feat", key: "class.fixture/feat@1", pick: 0 },
    ]);
    expect(
      stat(b, "perception").modifiers.filter((m) => m.source === "feat.keen"),
    ).toHaveLength(1);
    expect(choice(b, "class.fixture/feat@1")?.picks).toEqual([]);
  });

  describe("two non-repeatable feats that grant each other", () => {
    const mutual = [
      feat("feat.aa", "SKILL", {}, [
        modifier("aa", "PERCEPTION", 1),
        grantFixed("other", "feat.bb"),
      ]),
      feat("feat.bb", "SKILL", {}, [
        modifier("bb", "PERCEPTION", 1),
        grantFixed("other", "feat.aa"),
      ]),
    ];
    const withHeritage = (...effects: JsonObject[]) => [
      ...starterEntities().map((e) =>
        e["id"] === "heritage.fixture"
          ? { ...e, effects: [...((e["effects"] ?? []) as []), ...effects] }
          : e,
      ),
      ...mutual,
    ];
    const sources = (b: Build) =>
      stat(b, "perception")
        .modifiers.map((m) => m.source)
        .filter((s) => s === "feat.aa" || s === "feat.bb")
        .toSorted();

    it.each([
      ["feat.aa", "feat.bb"],
      ["feat.bb", "feat.aa"],
    ])(
      "[BUILD-017] picked in two choices of one entity, %s in the first stands and %s is duplicate-feat",
      (first, second) => {
        const b = run(
          withHeritage(
            choose("p1", "FEAT"),
            choose("p2", "FEAT"),
            grantPicks("g1", "p1"),
            grantPicks("g2", "p2"),
          ),
          [
            pickIn("heritage.fixture/p1", first),
            pickIn("heritage.fixture/p2", second),
          ],
        );
        expect(b.problems).toMatchObject([
          // The first feat grants itself again through the other.
          { kind: "data", entityId: first },
          {
            kind: "duplicate-feat",
            key: "heritage.fixture/p2@1",
            pick: 0,
            entityId: second,
          },
        ]);
        expect(choice(b, "heritage.fixture/p1@1")?.picks).toEqual([first]);
        expect(choice(b, "heritage.fixture/p2@1")?.picks).toEqual([]);
        expect(sources(b)).toEqual(["feat.aa", "feat.bb"]);
      },
    );

    it("[BUILD-017] picked in one choice, both are duplicate-feat and neither applies", () => {
      const b = run(
        withHeritage(
          {
            id: "both",
            activation: PASSIVE,
            choiceSet: {
              id: "both",
              count: { constant: 2 },
              filter: { kind: "ENTITY_KIND_FEAT" },
            },
          },
          grantPicks("grant", "both"),
        ),
        [pickIn("heritage.fixture/both", "feat.aa", "feat.bb")],
      );
      const refused = {
        kind: "duplicate-feat",
        key: "heritage.fixture/both@1",
      };
      expect(b.problems).toMatchObject([
        { ...refused, pick: 0, entityId: "feat.aa" },
        { ...refused, pick: 1, entityId: "feat.bb" },
      ]);
      expect(choice(b, "heritage.fixture/both@1")?.picks).toEqual([]);
      expect(sources(b)).toEqual([]);
    });
  });

  it("[BUILD-002] a feat granted with ignorePrerequisites skips its prerequisites", () => {
    const gated = feat(
      "feat.gated",
      "SKILL",
      {
        prerequisites: {
          term: { kind: "TERM_KIND_HAS_ENTITY", value: "class.absent-too" },
        },
      },
      [modifier("ac", "AC", 1)],
    );
    const choiceGrant = feat(
      "feat.giver",
      "ANCESTRY",
      {},
      [
        choose("pick", "FEAT"),
        grantPicks("grant", "pick", { ignorePrerequisites: true }),
      ],
      fixtureTrait,
    );
    const b = run(
      [
        ...starterEntities(),
        entity("trait.absent-too"),
        entity("class.absent-too", {
          class: {
            classTrait: "absent-too",
            keyAttributes: ["ATTRIBUTE_WISDOM"],
          },
        }),
        gated,
        choiceGrant,
      ],
      [
        {
          slot: "feat.giver/pick",
          level: 1,
          via: `${ANCESTRY_FEAT}@1`,
          picks: ["feat.gated"],
        },
      ],
      [pickIn(ANCESTRY_FEAT, "feat.giver")],
    );
    expect(b.problems).toEqual([]);
    expect(stat(b, "ac").modifiers.map((m) => m.source)).toContain(
      "feat.gated",
    );
  });

  it("[BUILD-014] ON_REDUNDANT_GRANT_ENTITY grants its redundantGrant in place of a redundant training", () => {
    breaksRule("grant_proficiency.redundant_grant_matches"); // Without that value, a `redundantGrant` gives nothing.
    const keen = feat("feat.keen", "GENERAL", {}, [
      modifier("keen", "PERCEPTION", 1),
    ]);
    const redundant = (onRedundant: string): JsonObject[] =>
      starterEntities().map((e) =>
        e["id"] === "heritage.fixture"
          ? entity("heritage.fixture", {
              heritage: { ancestryId: "ancestry.fixture" },
              effects: [
                {
                  id: "skill",
                  activation: PASSIVE,
                  grantProficiency: {
                    selector: {
                      target: "SELECTOR_TARGET_SKILL",
                      key: "skill.brawn",
                    },
                    rank: "PROFICIENCY_RANK_TRAINED",
                    onRedundant,
                    redundantGrant: { entityId: "feat.keen" },
                  },
                },
              ],
            })
          : e["id"] === "ancestry.fixture"
            ? {
                ...e,
                effects: [
                  ...(e["effects"] as JsonObject[]),
                  trainSkill("brawn", "skill.brawn"),
                ],
              }
            : e,
      );
    const granted = run([...redundant("ON_REDUNDANT_GRANT_ENTITY"), keen]);
    expect(granted.problems).toEqual([]);
    expect(
      stat(granted, "perception").modifiers.map((m) => m.source),
    ).toContain("feat.keen");
    const none = run([...redundant("ON_REDUNDANT_NONE"), keen]);
    expect(
      stat(none, "perception").modifiers.map((m) => m.source),
    ).not.toContain("feat.keen");
  });

  it("[BUILD-014] a granted entity's training of a skill its grantor trains is the redundant one, wherever the grant is listed", () => {
    const b2 = feat("feat.b", "SKILL", {}, [
      trainSkill("train", "skill.finesse", "ON_REDUNDANT_CHOOSE_SKILL"),
    ]);
    const background = (effects: JsonObject[]): JsonObject[] =>
      starterEntities().map((e) =>
        e["id"] === "background.fixture"
          ? entity("background.fixture", { background: {}, effects })
          : e,
      );
    const effects = starterEntities().find(
      (e) => e["id"] === "background.fixture",
    )?.["effects"];
    const boosts = (effects as JsonObject[])[0] as JsonObject;
    const train = trainSkill("t", "skill.finesse", "ON_REDUNDANT_CHOOSE_SKILL");
    const lore = pickIn("character/additional-skills", { lore: "Docking" });
    const redundantSlots = (b: Build) =>
      b.choices
        .filter(
          (c) => c.slot === "background.fixture/t" || c.slot === "feat.b/train",
        )
        .map((c) => [c.key, c.count]);
    for (const listed of [
      [boosts, grantFixed("g", "feat.b"), train],
      [boosts, train, grantFixed("g", "feat.b")],
    ]) {
      const entities = [...background(listed), b2];
      const open = run(entities, [], [lore]);
      expect(redundantSlots(open)).toEqual([["feat.b/train@1", 1]]);
      const filled = run(
        entities,
        [pickIn("feat.b/train", "skill.insight")],
        [lore],
      );
      expect(filled.problems).toEqual([]);
      expect(stat(filled, "skill.insight").base.map((p) => p.label)).toContain(
        "trained",
      );
    }
  });

  describe("replacements for a Lore trained already", () => {
    const LORE = "ON_REDUNDANT_CHOOSE_SKILL";
    const ANY = "ON_REDUNDANT_CHOOSE_ANY_SKILL";
    const FEAT = `${GENERAL_FEAT}@1`;
    const BOND = `${FEAT}>feat.bond/train@1`;
    const BACKGROUND = "background.fixture/train@1";
    /** Trains the topic that the entity's choice `topic` picks. */
    const trainTopic = (onRedundant: string): JsonObject[] => [
      {
        id: "topic",
        activation: PASSIVE,
        choiceSet: {
          id: "topic",
          count: { constant: 1 },
          explicit: { ids: ["skill.lore"] },
          allowLoreTopic: true,
        },
      },
      {
        id: "train",
        activation: PASSIVE,
        grantProficiency: {
          selector: { target: "SELECTOR_TARGET_SKILL" },
          rank: "PROFICIENCY_RANK_TRAINED",
          choiceId: "topic",
          onRedundant,
        },
      },
    ];
    /**
     * The heritage, the background and then the general feat train a topic each, all of them Tides unless `bond` is
     * the feat's. The slots of the background and the feat hold `picks`.
     */
    const tides = (
      picks: { background?: Choice["picks"]; bond?: Choice["picks"] },
      onRedundant = ANY,
      bond = "Tides",
    ): Build =>
      run(
        [
          ...withGeneralSlot(starterEntities()).map((e) =>
            e["id"] === "heritage.fixture" || e["id"] === "background.fixture"
              ? {
                  ...e,
                  effects: [
                    ...(e["effects"] as JsonObject[]),
                    ...trainTopic(LORE),
                  ],
                }
              : e,
          ),
          feat("feat.bond", "GENERAL", {}, trainTopic(onRedundant)),
        ],
        [
          pickIn("heritage.fixture/topic", { lore: "Tides" }),
          pickIn("background.fixture/topic", { lore: "Tides" }),
          pickIn("background.fixture/train", ...(picks.background ?? [])),
          pickIn(GENERAL_FEAT, "feat.bond"),
          { ...pickIn("feat.bond/topic", { lore: bond }), via: FEAT },
          { ...pickIn("feat.bond/train", ...(picks.bond ?? [])), via: FEAT },
        ].filter((c) => c.picks.length > 0),
        [
          pickIn(
            "character/additional-skills",
            { lore: "Docking" },
            { lore: "Knots" },
          ),
        ],
      );
    const trained = (b: Build, id: string): boolean =>
      b.sheet.stats.get(id)?.base.some((p) => p.label === "trained") === true;

    it("[BUILD-014] a background's takes a Lore while a feat's of any skill takes either, both open at once", () => {
      const open = tides({});
      expect(open.problems).toEqual([]);
      expect(choice(open, BACKGROUND)).toMatchObject({
        kind: "lore",
        count: 1,
        options: [],
        freeLore: true,
        complete: false,
      });
      expect(choice(open, BOND)).toMatchObject({
        kind: "skill",
        count: 1,
        options: ["skill.finesse"],
        freeLore: true,
        complete: false,
      });

      const ports = { lore: "Ports" };
      const filled = tides({ background: [ports], bond: ["skill.finesse"] });
      expect(filled.problems).toEqual([]);
      expect(choice(filled, BACKGROUND)?.complete).toBe(true);
      expect(choice(filled, BOND)?.complete).toBe(true);
      expect(trained(filled, "lore.ports")).toBe(true);
      expect(trained(filled, "skill.finesse")).toBe(true);

      const lores = tides({ background: [ports], bond: [{ lore: "Reefs" }] });
      expect(lores.problems).toEqual([]);
      expect(trained(lores, "lore.reefs")).toBe(true);

      expect(
        kinds(tides({ background: ["skill.finesse"], bond: [ports] })),
      ).toEqual([["illegal-pick", BACKGROUND]]);
      // One topic in both: the later slot has the problem.
      expect(kinds(tides({ background: [ports], bond: [ports] }))).toEqual([
        ["illegal-pick", BOND],
      ]);
    });

    it.each([LORE, ANY])(
      "[BUILD-014] with %s, the pick is orphaned once the training is no longer redundant",
      (onRedundant) => {
        const picks = {
          background: [{ lore: "Ports" }],
          bond: [{ lore: "Reefs" }],
        };
        const before = tides(picks, onRedundant);
        expect(before.problems).toEqual([]);
        expect(trained(before, "lore.reefs")).toBe(true);
        const after = tides(picks, onRedundant, "Mining");
        expect(kinds(after)).toEqual([["orphaned-pick", BOND]]);
        expect(choice(after, BOND)).toBeUndefined();
        expect(trained(after, "lore.mining")).toBe(true);
        expect(trained(after, "lore.reefs")).toBe(false);
      },
    );
  });

  it.each([
    ["a higher rank than the skill's training", "EXPERT", "expert"],
    ["untrained rank", "UNTRAINED", "trained"],
  ])("[BUILD-014] a grant of %s is not redundant", (_, rank, label) => {
    const keen = feat("feat.keen", "GENERAL", {}, [
      modifier("keen", "PERCEPTION", 1),
    ]);
    const grant = (onRedundant: string): JsonObject[] =>
      starterEntities().map((e) =>
        e["id"] === "heritage.fixture"
          ? entity("heritage.fixture", {
              heritage: { ancestryId: "ancestry.fixture" },
              effects: [
                {
                  id: "skill",
                  activation: PASSIVE,
                  grantProficiency: {
                    selector: {
                      target: "SELECTOR_TARGET_SKILL",
                      key: "skill.brawn",
                    },
                    rank: `PROFICIENCY_RANK_${rank}`,
                    onRedundant,
                    ...(onRedundant === "ON_REDUNDANT_GRANT_ENTITY"
                      ? { redundantGrant: { entityId: "feat.keen" } }
                      : {}),
                  },
                },
              ],
            })
          : e["id"] === "ancestry.fixture"
            ? {
                ...e,
                effects: [
                  ...(e["effects"] as JsonObject[]),
                  trainSkill("brawn", "skill.brawn"),
                ],
              }
            : e,
      );
    const granted = run([...grant("ON_REDUNDANT_GRANT_ENTITY"), keen]);
    expect(granted.problems).toEqual([]);
    expect(
      stat(granted, "perception").modifiers.map((m) => m.source),
    ).not.toContain("feat.keen");
    expect(stat(granted, "skill.brawn").base.map((p) => p.label)).toContain(
      label,
    );
    const chosen = run(grant("ON_REDUNDANT_CHOOSE_SKILL"));
    expect(
      chosen.choices.filter((c) => c.slot === "heritage.fixture/skill"),
    ).toEqual([]);
  });
});

describe("unverified", () => {
  it("[BUILD-017] an uncommon ancestry with no effects still marks max HP unverified", () => {
    const entities = starterEntities().map((e) =>
      e["id"] === "ancestry.fixture"
        ? entity("ancestry.fixture", {
            rarity: "RARITY_UNCOMMON",
            ancestry: { hp: 8, size: "SIZE_MEDIUM", featTraits: ["fixture"] },
          })
        : e,
    );
    const b = run(entities, [], [], ["ancestry.fixture/boosts"]);
    expect(stat(b, "hp.max").unverified).toBe(true);
    expect(stat(b, "ac").unverified).toBe(false);
  });

  it("[BUILD-019] a feat with only prerequisite text stands, its modifiers unverified", () => {
    const texty = feat(
      "feat.texty",
      "ANCESTRY",
      {
        prerequisitesText: {
          origin: "TEXT_ORIGIN_ORIGINAL",
          markdown: "Made-up requirement.",
        },
      },
      [modifier("ac", "AC", 1)],
      fixtureTrait,
    );
    const b = run(
      [...starterEntities(), texty],
      [],
      [pickIn(ANCESTRY_FEAT, "feat.texty")],
    );
    expect(b.problems).toEqual([]);
    expect(stat(b, "ac").unverified).toBe(true);
  });

  it("[BUILD-019] a prerequisitesText with empty markdown is no prerequisite, its modifiers verified", () => {
    breaksRule("string.min_len");
    const blank = feat(
      "feat.blank",
      "ANCESTRY",
      { prerequisitesText: { origin: "TEXT_ORIGIN_ORIGINAL", markdown: "" } },
      [modifier("ac", "AC", 1)],
      fixtureTrait,
    );
    const b = run(
      [...starterEntities(), blank],
      [],
      [pickIn(ANCESTRY_FEAT, "feat.blank")],
    );
    expect(b.problems).toEqual([]);
    expect(stat(b, "ac").unverified).toBe(false);
  });
});

describe("per-instance context", () => {
  const dimsight = {
    term: { kind: "TERM_KIND_HAS_ENTITY", value: "sense.dimsight" },
  };
  /** `starterEntities` with `grant` added to the progression's and the class's effects, plus `extra` entities. */
  const grantedByProgressionAndClass = (
    grant: JsonObject,
    extra: JsonObject[],
  ) => [
    ...starterEntities().map((e) =>
      e["id"] === "progression.fixture"
        ? {
            ...progression({
              featSlots: [{ level: 1, category: "FEAT_CATEGORY_ANCESTRY" }],
            }),
            effects: [grant],
          }
        : e["id"] === "class.fixture"
          ? { ...e, effects: [...(e["effects"] as JsonObject[]), grant] }
          : e,
    ),
    ...extra,
  ];
  const loreOnly = pickIn("character/additional-skills", { lore: "Docking" });

  it("[BUILD-020] each instance of an entity reads the state before its own grant, for its trainings as for its modifiers", () => {
    const e = feat("feat.e", "GENERAL", { repeatable: true }, [
      { ...trainSkill("train", "skill.finesse"), when: dimsight },
      modifier("mod", "SAVE", 1, { when: dimsight }, "will"),
    ]);
    const b = run(
      grantedByProgressionAndClass(grantFixed("g", "feat.e"), [e]),
      [],
      [loreOnly],
    );
    expect(b.problems).toEqual([]);
    expect(stat(b, "skill.finesse").base.map((p) => p.label)).toEqual([
      "dexterity",
      "trained",
    ]);
    expect(
      stat(b, "save.will")
        .modifiers.filter((m) => m.source === "feat.e")
        .map((m) => m.status),
    ).toEqual(["applied"]);
  });

  it("[BUILD-005] a later instance whose effect reads the deity makes worship required", () => {
    const e = feat("feat.e", "GENERAL", { repeatable: true }, [
      {
        id: "sanctify",
        activation: PASSIVE,
        grantSanctification: {},
        when: dimsight,
      },
    ]);
    const b = run(
      grantedByProgressionAndClass(grantFixed("g", "feat.e"), [e]),
      [],
      [loreOnly],
    );
    expect(choice(b, "character/deity@1")?.optional).toBe(false);
  });

  it("[BUILD-005] a grant of the deity's spells makes worship required, only while it applies", () => {
    const optional = (grantSpells: JsonObject, when?: JsonObject) => {
      const e = feat("feat.e", "GENERAL", {}, [
        {
          id: "spells",
          activation: PASSIVE,
          grantSpells: { entry: { classEntry: true }, ...grantSpells },
          ...(when === undefined ? {} : { when }),
        },
      ]);
      const entities = withGeneralSlot([...starterEntities(), e]);
      const b = run(entities, [pickIn(GENERAL_FEAT, "feat.e")]);
      return choice(b, "character/deity@1")?.optional;
    };
    expect(optional({ deitySpells: true })).toBe(false);
    expect(optional({ deitySpells: true }, dimsight)).toBe(false);
    expect(optional({ deitySpells: true }, { not: dimsight })).toBe(true);
    expect(optional({ choiceIds: ["other"] })).toBe(true);
  });

  it("[BUILD-014] the second instance's redundant training opens its own replacement slot", () => {
    const twice = feat("feat.twice", "GENERAL", { repeatable: true }, [
      trainSkill("train", "skill.finesse", "ON_REDUNDANT_CHOOSE_SKILL"),
    ]);
    const entities = starterEntities().map((e) =>
      e["id"] === "class.fixture" || e["id"] === "background.fixture"
        ? {
            ...e,
            effects: [
              ...(e["effects"] as JsonObject[]),
              grantFixed("g", "feat.twice"),
            ],
          }
        : e,
    );
    const b = run([...entities, twice], [], [loreOnly]);
    expect(
      b.choices
        .filter((c) => c.slot === "feat.twice/train")
        .map((c) => [c.key, c.count, c.complete]),
    ).toEqual([["class.fixture/g@1>feat.twice/train@1", 1, false]]);
  });

  it("[BUILD-016] a picked instance takes no presets from another instance's grant", () => {
    const knack = feat("feat.knack", "GENERAL", { repeatable: true }, [
      choose("skill", "SKILL"),
    ]);
    const entities = withGeneralSlot(starterEntities()).map((e) =>
      e["id"] === "class.fixture"
        ? {
            ...e,
            effects: [
              ...(e["effects"] as JsonObject[]),
              grantFixed("g", "feat.knack", {
                presets: [
                  {
                    choiceId: "skill",
                    picks: { picks: [{ entityId: "skill.insight" }] },
                  },
                ],
              }),
            ],
          }
        : e,
    );
    const b = run([...entities, knack], [pickIn(GENERAL_FEAT, "feat.knack")]);
    expect(
      b.choices
        .filter((c) => c.slot === "feat.knack/skill")
        .map((c) => [c.key, c.picks, c.complete]),
    ).toEqual([
      [`${GENERAL_FEAT}@1>feat.knack/skill@1`, [], false],
      ["feat.knack/skill@1", ["skill.insight"], true],
    ]);
  });

  it("[BUILD-021] a Lore-template skill grant trains the Lore picks of every allowLoreTopic choice of its entity", () => {
    const loreChoice = (id: string, extra: JsonObject) => ({
      id,
      activation: PASSIVE,
      choiceSet: { id, count: { constant: 1 }, allowLoreTopic: true, ...extra },
    });
    const background = entity("background.fixture", {
      background: {},
      effects: [
        {
          id: "boosts",
          activation: PASSIVE,
          attributeBoosts: {
            chooseOneOf: [
              { attributes: ["ATTRIBUTE_STRENGTH", "ATTRIBUTE_WISDOM"] },
            ],
            freeCount: 1,
          },
        },
        loreChoice("either", { filter: { kind: "ENTITY_KIND_SKILL" } }),
        {
          id: "either-skill",
          activation: PASSIVE,
          grantProficiency: {
            selector: { target: "SELECTOR_TARGET_SKILL" },
            choiceId: "either",
            rank: "PROFICIENCY_RANK_TRAINED",
            onRedundant: "ON_REDUNDANT_NONE",
          },
        },
        loreChoice("topic", { explicit: { ids: ["skill.lore"] } }),
        trainSkill("lore", "skill.lore"),
      ],
    });
    const entities = starterEntities().map((e) =>
      e["id"] === "background.fixture" ? background : e,
    );
    const b = run(entities, [
      pickIn("background.fixture/either", "skill.insight"),
      pickIn("background.fixture/topic", { lore: "Mining" }),
    ]);
    expect(b.problems).toEqual([]);
    expect(stat(b, "lore.mining").base.map((p) => p.label)).toContain(
      "trained",
    );
  });
});

describe("weapon and armor proficiency", () => {
  const grant = (
    id: string,
    target: "WEAPON" | "ARMOR",
    selector: JsonObject,
    rank = "TRAINED",
  ): JsonObject => ({
    id,
    activation: PASSIVE,
    grantProficiency: {
      selector: {
        target: `SELECTOR_TARGET_${target}_PROFICIENCY`,
        ...selector,
      },
      rank: `PROFICIENCY_RANK_${rank}`,
    },
  });
  const needs = (
    target: "WEAPON" | "ARMOR",
    selector: JsonObject,
    rank = "TRAINED",
  ): JsonObject => ({
    term: {
      kind: "TERM_KIND_PROFICIENCY_AT_LEAST",
      selector: {
        target: `SELECTOR_TARGET_${target}_PROFICIENCY`,
        ...selector,
      },
      rank: `PROFICIENCY_RANK_${rank}`,
    },
  });
  const unarmored = { categories: ["ARMOR_CATEGORY_UNARMORED"] };
  const martial = { categories: ["WEAPON_CATEGORY_MARTIAL"] };
  const advanced = { categories: ["WEAPON_CATEGORY_ADVANCED"] };

  /** A build whose ancestry feat and then general feat have the given effects. */
  const withFeats = (
    first: JsonObject[],
    second: JsonObject[] = [],
    more: JsonObject[] = [],
  ): Build =>
    run(
      [
        ...withGeneralSlot(starterEntities()),
        feat("feat.first", "ANCESTRY", {}, first, fixtureTrait),
        feat("feat.second", "GENERAL", {}, second),
        ...more,
      ],
      [pickIn(GENERAL_FEAT, "feat.second")],
      [pickIn(ANCESTRY_FEAT, "feat.first")],
    );
  const sources = (b: Build) => stat(b, "ac").modifiers.map((m) => m.source);

  it("[BUILD-024] [BUILD-031] a `key` grant and the same categories give one rank", () => {
    const selectors = [
      { key: "ARMOR_CATEGORY_UNARMORED" },
      { armor: unarmored },
    ];
    for (const selector of selectors) {
      const b = withFeats([grant("armor", "ARMOR", selector, "EXPERT")]);
      expect(b.problems).toEqual([]);
      expect(stat(b, "ac").base).toContainEqual({
        label: "expert",
        value: 5,
        source: "feat.first",
      });
    }
  });

  it("[BUILD-031] an activation predicate sees the trainings before its own instance only", () => {
    const trains = grant("train", "WEAPON", { weapon: martial });
    const reads = modifier("gated", "AC", 1, {
      when: needs("WEAPON", { weapon: martial }),
    });
    expect(sources(withFeats([trains], [reads]))).toContain("feat.second");
    expect(sources(withFeats([reads], [trains]))).not.toContain("feat.first");
    expect(sources(withFeats([trains, reads]))).not.toContain("feat.first");
  });

  it("[BUILD-031] familiarity and mirror effects reach the rank", () => {
    const blade = entity("item.blade", {
      item: { weapon: { category: "WEAPON_CATEGORY_ADVANCED" } },
    });
    const hide = entity("item.hide", {
      item: { armor: { category: "ARMOR_CATEGORY_MEDIUM" } },
    });
    const b = withFeats(
      [
        grant("weapons", "WEAPON", { weapon: martial }, "EXPERT"),
        grant("light", "ARMOR", { key: "ARMOR_CATEGORY_LIGHT" }),
        {
          id: "weapon-familiarity",
          activation: PASSIVE,
          weaponFamiliarity: { weapon: [advanced] },
        },
        {
          id: "armor-familiarity",
          activation: PASSIVE,
          armorFamiliarity: { armor: [{ itemIds: ["item.hide"] }] },
        },
        {
          id: "mirror",
          activation: PASSIVE,
          mirrorProficiency: {
            from: {
              target: "SELECTOR_TARGET_WEAPON_PROFICIENCY",
              weapon: martial,
            },
            to: {
              target: "SELECTOR_TARGET_ARMOR_PROFICIENCY",
              armor: unarmored,
            },
            minRank: "PROFICIENCY_RANK_EXPERT",
          },
        },
      ],
      [
        modifier("blade", "AC", 1, {
          when: needs(
            "WEAPON",
            { weapon: { itemIds: ["item.blade"] } },
            "EXPERT",
          ),
        }),
        modifier("hide", "AC", 1, {
          when: needs("ARMOR", { armor: { itemIds: ["item.hide"] } }),
        }),
      ],
      [blade, hide],
    );
    expect(b.problems).toEqual([]);
    expect(stat(b, "ac").modifiers.map((m) => m.effectId)).toEqual(
      expect.arrayContaining(["blade", "hide"]),
    );
    expect(stat(b, "ac").base).toContainEqual({
      label: "expert",
      value: 5,
      source: "feat.first",
    });
  });

  it("[BUILD-031] a mirror with `class_features_only` ignores a feat's rank", () => {
    const mirrored = (classFeaturesOnly: boolean) =>
      withFeats([
        grant("weapons", "WEAPON", { weapon: martial }),
        {
          id: "mirror",
          activation: PASSIVE,
          mirrorProficiency: {
            from: {
              target: "SELECTOR_TARGET_WEAPON_PROFICIENCY",
              weapon: martial,
            },
            to: {
              target: "SELECTOR_TARGET_ARMOR_PROFICIENCY",
              armor: unarmored,
            },
            classFeaturesOnly,
          },
        },
      ]);
    const labels = (b: Build) => stat(b, "ac").base.map((p) => p.label);
    expect(labels(mirrored(false))).toContain("trained");
    expect(labels(mirrored(true))).toContain("untrained");
  });

  it("[BUILD-020] a proficiency term on a weapon's traits is one data problem for its entity, and false", () => {
    const bad = needs("WEAPON", { weapon: fixtureTrait });
    const b = withFeats(
      [grant("all", "WEAPON", { weapon: {} })],
      [
        modifier("one", "AC", 1, { when: bad }),
        modifier("two", "AC", 1, { when: { not: { all: { items: [bad] } } } }),
      ],
    );
    expect(kinds(b)).toEqual([["data", "feat.second"]]);
    expect(stat(b, "ac").modifiers.map((m) => m.effectId)).not.toContain("one");
    expect(stat(b, "ac").modifiers.map((m) => m.effectId)).toContain("two");
  });

  it("[BUILD-020] such a term in a prerequisite is reported though the feat is dropped", () => {
    const b = run(
      [
        ...starterEntities(),
        feat(
          "feat.first",
          "ANCESTRY",
          { prerequisites: needs("ARMOR", { armor: {} }) },
          [],
          fixtureTrait,
        ),
      ],
      [],
      [pickIn(ANCESTRY_FEAT, "feat.first")],
    );
    expect(
      b.problems.filter(
        (p) => p.kind === "data" && p.entityId === "feat.first",
      ),
    ).toHaveLength(1);
  });
});

describe("a held pick of a replacement slot, judged as if its slot were empty", () => {
  const MARTIAL = {
    target: "SELECTOR_TARGET_WEAPON_PROFICIENCY",
    weapon: { categories: ["WEAPON_CATEGORY_MARTIAL"] },
  };
  const SKILL = { target: "SELECTOR_TARGET_SKILL" };
  const trained = (selector: JsonObject): JsonObject => ({
    term: {
      kind: "TERM_KIND_PROFICIENCY_AT_LEAST",
      selector,
      rank: "PROFICIENCY_RANK_TRAINED",
    },
  });
  const isTrained = (id: string) => trained({ ...SKILL, key: id });
  const picked = (choiceId: string, value: string): JsonObject => ({
    term: { kind: "TERM_KIND_CHOICE_EQUALS", choiceId, value },
  });
  const replaced = (id: string, skillId: string): JsonObject =>
    trainSkill(id, skillId, "ON_REDUNDANT_CHOOSE_SKILL");
  /** Trains `skill.three`, the skill whose place among the offers shows whether the reader reacted to the pick. */
  const three = (when: JsonObject): JsonObject => ({
    ...trainSkill("three", "skill.three"),
    when,
  });
  const mirror = (from: JsonObject, to: string): JsonObject => ({
    id: `to-${to.replace(".", "-")}`,
    activation: PASSIVE,
    mirrorProficiency: { from, to: { ...SKILL, key: to } },
  });
  const ofChoice = (id: string, choiceId: string): JsonObject => ({
    id,
    activation: PASSIVE,
    grantProficiency: {
      selector: SKILL,
      rank: "PROFICIENCY_RANK_TRAINED",
      choiceId,
      onRedundant: "ON_REDUNDANT_CHOOSE_SKILL",
    },
  });
  const topic = (id: string): JsonObject => ({
    id,
    activation: PASSIVE,
    choiceSet: {
      id,
      count: { constant: 1 },
      explicit: { ids: ["skill.lore"] },
      allowLoreTopic: true,
    },
  });
  const NAMES = ["one", "two", "three", "four", "five", "six"];

  /** The first feat trains `skill.one` twice, so its slot `held` holds `skill.two`; the second feat comes after. */
  const holding = (
    first: JsonObject[],
    second: JsonObject[],
    picks: Choice[] = [],
  ): Build =>
    run(
      [
        ...withGeneralSlot(starterEntities()),
        ...NAMES.map((name) =>
          entity(`skill.${name}`, {
            skill: { attribute: "ATTRIBUTE_INTELLIGENCE" },
          }),
        ),
        entity("trait.professional"),
        entity("item.trade", {
          traits: [{ name: "professional", value: "two" }],
          item: { weapon: { category: "WEAPON_CATEGORY_MARTIAL" } },
        }),
        entity("deity.sample", {
          deity: { divineSkillIds: ["skill.three", "skill.four"] },
        }),
        feat(
          "feat.first",
          "ANCESTRY",
          {},
          [
            trainSkill("one", "skill.one"),
            replaced("held", "skill.one"),
            ...first,
          ],
          fixtureTrait,
        ),
        feat("feat.second", "GENERAL", {}, second),
        feat("feat.extra", "GENERAL"),
      ],
      [
        pickIn(GENERAL_FEAT, "feat.second"),
        {
          ...pickIn("feat.first/held", "skill.two"),
          via: `${ANCESTRY_FEAT}@1`,
        },
        ...picks,
      ],
      [pickIn(ANCESTRY_FEAT, "feat.first")],
    );
  const offers = (b: Build, slot: string) =>
    b.choices
      .find((c) => c.slot === slot)
      ?.options.map(String)
      .filter((id) => NAMES.some((name) => id === `skill.${name}`))
      .map((id) => id.slice("skill.".length));
  const inSecond = (slot: string, ...picks: Choice["picks"]): Choice => ({
    ...pickIn(`feat.second/${slot}`, ...picks),
    via: `${GENERAL_FEAT}@1`,
  });
  const simple: JsonObject = {
    id: "simple",
    activation: PASSIVE,
    grantProficiency: {
      selector: {
        target: "SELECTOR_TARGET_WEAPON_PROFICIENCY",
        weapon: { categories: ["WEAPON_CATEGORY_SIMPLE"] },
      },
      rank: "PROFICIENCY_RANK_TRAINED",
    },
  };

  it.each<[string, JsonObject[], JsonObject[], Choice[], string[], string[]]>([
    ["nothing", [], [], [], ["five", "four", "six", "three", "two"], []],
    [
      "a later check for redundancy",
      [],
      [replaced("again", "skill.two")],
      [inSecond("again", "skill.three")],
      ["five", "four", "six", "three"],
      ["illegal-pick", "orphaned-pick"],
    ],
    [
      "a later check for redundancy, through a mirror",
      [mirror({ ...SKILL, key: "skill.two" }, "skill.five")],
      [replaced("again", "skill.five")],
      [inSecond("again", "skill.three")],
      ["four", "six", "three", "two"],
      [],
    ],
    [
      "a proficiency condition",
      [],
      [three(isTrained("skill.two"))],
      [],
      ["five", "four", "six", "three", "two"],
      [],
    ],
    [
      "the pick of another slot",
      [],
      [replaced("other", "skill.one"), three({ not: isTrained("skill.two") })],
      [inSecond("other", "skill.two")],
      ["five", "four", "six", "two"],
      ["illegal-pick"],
    ],
    [
      "a mirror",
      [mirror({ ...SKILL, key: "skill.two" }, "skill.five")],
      [three(isTrained("skill.five"))],
      [],
      ["five", "four", "six", "three", "two"],
      [],
    ],
    [
      "the cap of a professional weapon",
      [simple],
      [
        three(
          trained({
            ...MARTIAL,
            weapon: { itemIds: ["item.trade"] },
          }),
        ),
      ],
      [],
      ["five", "four", "six", "three", "two"],
      [],
    ],
    [
      "a mirror from a professional weapon",
      [
        simple,
        mirror(
          { ...MARTIAL, weapon: { itemIds: ["item.trade"] } },
          "skill.five",
        ),
      ],
      [three(isTrained("skill.five"))],
      [],
      ["five", "four", "six", "three", "two"],
      [],
    ],
    [
      "a condition on the choice",
      [three(picked("held", "skill.two"))],
      [],
      [],
      ["five", "four", "six", "three", "two"],
      [],
    ],
    [
      "a training of the choice's picks",
      [ofChoice("same", "held"), three({ not: isTrained("skill.four") })],
      [],
      [
        {
          ...pickIn("feat.first/same", "skill.four"),
          via: `${ANCESTRY_FEAT}@1`,
        },
      ],
      ["five", "four", "six", "two"],
      [],
    ],
    [
      "nothing, beside another pick that applies for a while and trains a skill meanwhile",
      [],
      [
        trainSkill("late", "skill.four"),
        ofChoice("reads", "drops"),
        replaced("drops", "skill.one"),
      ],
      [inSecond("drops", "skill.four"), inSecond("reads", "skill.three")],
      ["five", "six", "three", "two"],
      ["illegal-pick"],
    ],
    [
      "nothing, beside a slot whose pick gives way to its next one after it was read",
      [],
      [
        trainSkill("late", "skill.four"),
        ofChoice("reads", "drops"),
        replaced("drops", "skill.one"),
      ],
      [
        inSecond("drops", "skill.four", "skill.five"),
        inSecond("reads", "skill.three"),
      ],
      ["six", "three", "two"],
      ["illegal-pick"],
    ],
    [
      "nothing, beside a Lore topic that applies for a while and is trained meanwhile",
      [topic("mining"), ofChoice("mines", "mining")],
      [
        topic("mining"),
        topic("piloting"),
        ofChoice("late", "piloting"),
        ofChoice("reads", "drops"),
        mirror({ ...SKILL, key: "lore.cooking" }, "skill.three"),
        ofChoice("drops", "mining"),
      ],
      [
        {
          ...pickIn("feat.first/mining", { lore: "Mining" }),
          via: `${ANCESTRY_FEAT}@1`,
        },
        inSecond("mining", { lore: "Mining" }),
        inSecond("piloting", { lore: "Piloting" }),
        inSecond("drops", { lore: "Piloting" }),
        inSecond("reads", { lore: "Cooking" }),
      ],
      ["five", "four", "six", "three", "two"],
      // The mirror reads a Lore skill that the ruleset has no entity for.
      ["data", "illegal-pick"],
    ],
    [
      "nothing, beside a feat slot that closes after its pick was read",
      [],
      [
        {
          id: "extra",
          activation: PASSIVE,
          when: { not: picked("opens", "skill.four") },
          grantFeatSlot: { level: 1, category: "FEAT_CATEGORY_GENERAL" },
        },
        three(picked("extra", "feat.extra")),
        trainSkill("five", "skill.five"),
        replaced("opens", "skill.five"),
      ],
      [inSecond("extra", "feat.extra"), inSecond("opens", "skill.four")],
      ["six", "three", "two"],
      ["orphaned-pick"],
    ],
  ])("[BUILD-014] read by %s", (_, first, second, picks, offered, problems) => {
    const b = holding(first, second, picks);
    expect(offers(b, "feat.first/held")).toEqual(offered);
    expect(b.problems.map((p) => p.kind)).toEqual(problems);
  });
});

describe("a slot looked up again by its id", () => {
  it("[BUILD-003] a choice set keeps its pick when its effect has another id", () => {
    const b = run(
      [
        ...starterEntities(),
        feat(
          "feat.chooser",
          "ANCESTRY",
          {},
          [
            { ...choose("pick", "FEAT"), id: "effect" },
            grantPicks("grant", "pick"),
          ],
          fixtureTrait,
        ),
        feat("feat.keen", "GENERAL", {}, [modifier("keen", "PERCEPTION", 1)]),
      ],
      [
        {
          ...pickIn("feat.chooser/pick", "feat.keen"),
          via: `${ANCESTRY_FEAT}@1`,
        },
      ],
      [pickIn(ANCESTRY_FEAT, "feat.chooser")],
    );
    expect(kinds(b)).toEqual([]);
    expect(
      stat(b, "perception").modifiers.filter((m) => m.source === "feat.keen"),
    ).toHaveLength(1);
  });

  it("[BUILD-014] a class with a subclass slot opens the replacement slot of its own redundant training", () => {
    const b = run(
      [
        ...starterEntities().map((e) =>
          e["id"] === "class.fixture"
            ? {
                ...e,
                effects: [
                  ...(e["effects"] as JsonObject[]),
                  trainSkill(
                    "again",
                    "skill.brawn",
                    "ON_REDUNDANT_CHOOSE_SKILL",
                  ),
                ],
              }
            : e,
        ),
        entity("skill.other", {
          skill: { attribute: "ATTRIBUTE_INTELLIGENCE" },
        }),
      ],
      [pickIn("class.fixture/again", "skill.other")],
    );
    expect(kinds(b)).toEqual([]);
    expect(choice(b, "class.fixture/again@1")?.picks).toEqual(["skill.other"]);
    expect(choice(b, "class.fixture/path@1")?.picks).toEqual([
      "subclass.fixture-path",
    ]);
  });
});

describe("languages already known", () => {
  const talk = (id: string, grantLanguage: JsonObject): JsonObject => ({
    id,
    activation: PASSIVE,
    grantLanguage,
  });
  const one = { choiceCount: { constant: 1 } };
  const regional = [
    {
      id: "region",
      activation: PASSIVE,
      choiceSet: {
        id: "region",
        count: { constant: 1 },
        optionList: {
          options: [
            { id: "hum", label: "Hum" },
            { id: "tap", label: "Tap" },
          ],
        },
      },
    },
    ...["hum", "tap"].map((value) => ({
      ...talk(`region-${value}`, { fixed: [`language.${value}`] }),
      when: {
        term: { kind: "TERM_KIND_CHOICE_OPTION", choiceId: "region", value },
      },
    })),
  ];
  const ANCESTRY = "ancestry.fixture/languages";
  const REGION = "ancestry.fixture/region";
  const CHARM = "item.charm/talk";
  /**
   * A character whose ancestry gives one language and a pick, with more effects on the ancestry and the background, and
   * a temporary feat for each of `guests`. `carried` holds the picks of each charm that it carries, whose effect gives a
   * language.
   */
  const speaker = (
    choices: Choice[],
    {
      ancestry = [],
      background = [],
      guests = [],
    }: {
      ancestry?: JsonObject[];
      background?: JsonObject[];
      guests?: JsonObject[][];
    } = {},
    carried: Choice["picks"][] = [],
  ) => {
    const feats = guests.map((effects, i) =>
      feat(
        i === 0 ? "feat.guest" : `feat.guest-${i + 1}`,
        "SKILL",
        {},
        effects,
      ),
    );
    const more: Record<string, JsonObject[]> = {
      "ancestry.fixture": [
        talk("languages", { fixed: ["language.common"], ...one }),
        ...ancestry,
      ],
      "background.fixture": [
        ...background,
        ...feats.map((e, i) =>
          temporarily(grantFixed(`guest-${i}`, e["id"] as string)),
        ),
      ],
    };
    return run(
      [
        ...starterEntities().map((e) => ({
          ...e,
          effects: [
            ...((e["effects"] ?? []) as []),
            ...(more[e["id"] as string] ?? []),
          ],
        })),
        ...feats,
        ...["common", "hum", "tap"].map((name) =>
          entity(`language.${name}`, { language: {} }),
        ),
        item("charm", {}, { effects: [talk("talk", one)] }),
      ],
      choices,
      [],
      [],
      carried.map((picks, i) => ({
        id: `charm-${i + 1}`,
        item: "item.charm",
        state: "carried",
        choices: [{ slot: CHARM, level: 0, picks }],
      })),
    );
  };
  const known = (b: Build) => b.sheet.languages.map((l) => l.id).toSorted();
  const bothOrders = (
    a: Choice,
    b: Choice,
    more: Parameters<typeof speaker>[1],
  ) => [speaker([a, b], more), speaker([b, a], more)];

  it("[BUILD-063] a pick of the regional language is refused, and the language is there once", () => {
    for (const b of bothOrders(
      pickIn(ANCESTRY, "language.hum"),
      pickIn(REGION, { option: "hum" }),
      { ancestry: regional },
    )) {
      expect(b.problems).toMatchObject([
        {
          kind: "illegal-pick",
          key: `${ANCESTRY}@1`,
          pick: 0,
          entityId: "language.hum",
          message:
            'Pick "language.hum" of slot "ancestry.fixture/languages" is a language that the character already knows.',
        },
      ]);
      expect(known(b)).toEqual(["language.common", "language.hum"]);
      expect(choice(b, `${ANCESTRY}@1`)).toMatchObject({
        picks: [],
        complete: false,
      });
    }
    const other = speaker(
      [pickIn(ANCESTRY, "language.hum"), pickIn(REGION, { option: "tap" })],
      { ancestry: regional },
    );
    expect(other.problems).toEqual([]);
    expect(known(other)).toEqual([
      "language.common",
      "language.hum",
      "language.tap",
    ]);
  });

  it("[BUILD-063] a fixed grant refuses a pick, whether it comes before or after the pick", () => {
    const after = speaker(
      [pickIn("background.fixture/more", "language.common")],
      {
        background: [talk("more", one)],
      },
    );
    expect(kinds(after)).toEqual([
      ["illegal-pick", "background.fixture/more@1"],
    ]);
    const before = speaker([pickIn(ANCESTRY, "language.tap")], {
      background: [talk("more", { fixed: ["language.tap"] })],
    });
    expect(kinds(before)).toEqual([["illegal-pick", `${ANCESTRY}@1`]]);
    expect(known(before)).toEqual(["language.common", "language.tap"]);
  });

  it("[BUILD-063] one language in two slots stands in the first in the order of choices, whatever the file order", () => {
    for (const b of bothOrders(
      pickIn(ANCESTRY, "language.hum"),
      pickIn("background.fixture/more", "language.hum"),
      { background: [talk("more", one)] },
    )) {
      expect(kinds(b)).toEqual([["illegal-pick", "background.fixture/more@1"]]);
      expect(choice(b, `${ANCESTRY}@1`)?.picks).toEqual(["language.hum"]);
      expect(known(b)).toEqual(["language.common", "language.hum"]);
    }
  });

  it("[BUILD-063] a temporary and a permanent language don't refuse each other", () => {
    for (const b of bothOrders(
      pickIn(ANCESTRY, "language.hum"),
      pickIn("feat.guest/more", "language.hum"),
      { guests: [[talk("more", one)]] },
    ))
      expect(b.problems).toEqual([]);
    expect(
      speaker([pickIn(ANCESTRY, "language.hum")], {
        guests: [[talk("gift", { fixed: ["language.hum"] })]],
      }).problems,
    ).toEqual([]);
    expect(
      speaker([pickIn("feat.guest/more", "language.common")], {
        guests: [[talk("more", one)]],
      }).problems,
    ).toEqual([]);
  });

  it("[BUILD-063] temporary languages refuse each other", () => {
    const fixed = speaker([pickIn("feat.guest/more", "language.hum")], {
      guests: [
        [talk("more", one)],
        [talk("gift", { fixed: ["language.hum"] })],
      ],
    });
    expect(kinds(fixed)).toEqual([["illegal-pick", "feat.guest/more@1"]]);
    for (const b of bothOrders(
      pickIn("feat.guest/more", "language.hum"),
      pickIn("feat.guest-2/more", "language.hum"),
      { guests: [[talk("more", one)], [talk("more", one)]] },
    )) {
      const held = ["feat.guest", "feat.guest-2"].filter(
        (id) => choice(b, `${id}/more@1`)?.picks.length === 1,
      );
      expect(held).toHaveLength(1);
      expect(kinds(b).map(([kind]) => kind)).toEqual(["illegal-pick"]);
    }
  });

  const offered = (b: Build, slot: string) => choice(b, `${slot}@1`)?.options;

  it("[BUILD-058] [BUILD-063] a pick stored for a temporary copy that a permanent one replaces makes no language known", () => {
    const via = "background.fixture/guest-0@1";
    const b = speaker(
      [
        { ...pickIn("feat.guest/more", "language.hum"), via },
        pickIn("feat.guest-2/more", "language.hum"),
      ],
      {
        guests: [[talk("more", one)], [talk("more", one)]],
        background: [grantFixed("own", "feat.guest")],
      },
    );
    expect(b.problems).toEqual([]);
    const copies = b.choices.filter((c) => c.slot === "feat.guest/more");
    expect(copies.map((c) => c.via)).not.toContain(via);
    expect(offered(b, "feat.guest-2/more")).toContain("language.hum");
    expect(known(b)).toContain("language.hum");
  });

  it("[BUILD-063] a slot offers no language of a fixed grant or of another slot, whichever comes first", () => {
    const more = "background.fixture/more";
    const b = speaker(
      [pickIn(ANCESTRY, "language.hum"), pickIn(REGION, { option: "tap" })],
      { ancestry: regional, background: [talk("more", one)] },
    );
    expect(offered(b, ANCESTRY)).toEqual(["language.hum"]);
    expect(offered(b, more)).toEqual([]);
    const later = speaker([pickIn(more, "language.hum")], {
      background: [talk("more", one)],
    });
    expect(offered(later, ANCESTRY)).toEqual(["language.tap"]);
    expect(offered(later, more)).toEqual(["language.hum", "language.tap"]);
  });

  it("[BUILD-063] temporary languages take none from a permanent slot's offer, and the other way round", () => {
    const b = speaker(
      [
        pickIn(ANCESTRY, "language.hum"),
        pickIn("feat.guest/more", "language.tap"),
      ],
      { guests: [[talk("more", one)]] },
    );
    const all = ["language.common", "language.hum", "language.tap"];
    expect(offered(b, "feat.guest/more")).toEqual(all);
    expect(offered(b, ANCESTRY)).toEqual(all.slice(1));
  });

  it("[BUILD-063] any offered language can be picked without a problem", () => {
    const slots = [
      ANCESTRY,
      "background.fixture/more",
      "feat.guest/more",
      CHARM,
    ];
    const extra = {
      background: [talk("more", one)],
      guests: [[talk("more", one)]],
    };
    const names = ["common", "hum", "tap"].map((name) => `language.${name}`);
    for (const slot of slots)
      for (const other of slots.filter((s) => s !== slot))
        for (const held of names) {
          const picking = (picks: Record<string, string>) =>
            speaker(
              Object.entries(picks)
                .filter(([at]) => at !== CHARM)
                .map(([at, pick]) => pickIn(at, pick)),
              extra,
              [picks[CHARM] === undefined ? [] : [picks[CHARM]]],
            );
          const open = picking({ [other]: held });
          if (open.problems.length > 0) continue;
          const options =
            (slot === CHARM
              ? open.items[0]?.choices[0]?.options
              : offered(open, slot)) ?? [];
          expect(options).not.toEqual([]);
          expect(
            names.filter(
              (pick) =>
                picking({ [other]: held, [slot]: pick }).problems.length === 0,
            ),
          ).toEqual(options);
        }
  });

  it("[BUILD-063] a slot offers no permanent language that any of the items picks, and its own pick", () => {
    const more = { background: [talk("more", one)] };
    const at = "background.fixture/more";
    const lend = { guests: [[talk("more", one)]] };
    const charms = [["language.hum"], ["language.tap"]];
    expect(offered(speaker([], more, charms), at)).toEqual([]);
    expect(offered(speaker([], more, charms.slice(1)), at)).toEqual([
      "language.hum",
    ]);
    expect(offered(speaker([], lend, charms), "feat.guest/more")).toEqual([
      "language.common",
      "language.hum",
      "language.tap",
    ]);
    const mine = speaker([pickIn(at, "language.hum")], more, charms);
    expect(mine.problems).toMatchObject([
      { kind: "illegal-pick", item: "charm-1" },
    ]);
    expect(offered(mine, at)).toEqual(["language.hum"]);
  });

  it("[BUILD-026] an uncommon language is verified only in a slot that allows it, and a rare one is refused", () => {
    const picking = (grant: JsonObject, language: string) => {
      const b = run(
        [
          ...starterEntities().map((e) =>
            e["id"] === "background.fixture"
              ? {
                  ...e,
                  effects: [
                    ...((e["effects"] ?? []) as []),
                    talk("more", { ...one, ...grant }),
                  ],
                }
              : e,
          ),
          entity("language.secret", {
            language: {},
            rarity: "RARITY_UNCOMMON",
          }),
          entity("language.lost", { language: {}, rarity: "RARITY_RARE" }),
        ],
        [pickIn("background.fixture/more", language)],
      );
      expect(offered(b, "background.fixture/more")).toEqual([
        "language.secret",
      ]);
      return [kinds(b), b.sheet.languages.map((l) => [l.id, l.unverified])];
    };
    const allows = { allowsUncommon: true };
    expect(picking(allows, "language.secret")).toEqual([
      [],
      [["language.secret", false]],
    ]);
    expect(picking({}, "language.secret")).toEqual([
      [],
      [["language.secret", true]],
    ]);
    expect(picking(allows, "language.lost")).toEqual([
      [["illegal-pick", "background.fixture/more@1"]],
      [],
    ]);
  });

  it("[BUILD-058] [BUILD-063] a slot that a temporary choice opens is judged as temporary", () => {
    const mood = temporarily({
      id: "mood",
      activation: PASSIVE,
      choiceSet: {
        id: "mood",
        count: { constant: 1 },
        optionList: { options: [{ id: "on", label: "On" }] },
      },
    });
    const more = {
      ...talk("more", one),
      when: {
        term: {
          kind: "TERM_KIND_CHOICE_OPTION",
          choiceId: "mood",
          value: "on",
        },
      },
    };
    const moody = (
      effects: JsonObject[],
      choices: Choice[] = [],
      guests: JsonObject[][] = [],
    ) =>
      speaker(
        [
          pickIn("background.fixture/mood", { option: "on" }),
          pickIn("background.fixture/more", "language.hum"),
          ...choices,
        ],
        { background: [mood, more, ...effects], guests },
      );
    const gift = talk("gift", { fixed: ["language.hum"] });
    const b = moody(
      [talk("zmore", one)],
      [pickIn("background.fixture/zmore", "language.hum")],
    );
    expect(b.problems).toEqual([]);
    for (const id of ["more", "zmore"])
      expect(choice(b, `background.fixture/${id}@1`)?.picks).toEqual([
        "language.hum",
      ]);
    expect(moody([gift]).problems).toEqual([]);
    expect(kinds(moody([], [], [[gift]]))).toEqual([
      ["illegal-pick", "background.fixture/more@1"],
    ]);
  });

  it("[BUILD-063] the pick of a temporarily granted item is judged by the permanent languages", () => {
    const withCharm = (
      picked: string,
      effects: JsonObject[],
      onSubclass: JsonObject[] = [],
      choices: Choice[] = [],
    ) =>
      kinds(
        run(
          [
            ...starterEntities().map((e) => {
              const more: Record<string, JsonObject[]> = {
                "background.fixture": [
                  temporarily(grantFixed("charm", "item.charm")),
                  temporarily(grantFixed("guest", "feat.guest")),
                  ...effects,
                ],
                "subclass.fixture-path": onSubclass,
              };
              return {
                ...e,
                effects: [
                  ...((e["effects"] ?? []) as []),
                  ...(more[e["id"] as string] ?? []),
                ],
              };
            }),
            feat("feat.guest", "SKILL", {}, [
              talk("gift", { fixed: ["language.tap"] }),
            ]),
            entity("item.charm", { item: {}, effects: [talk("speech", one)] }),
            ...["hum", "tap"].map((name) =>
              entity(`language.${name}`, { language: {} }),
            ),
          ],
          [pickIn("item.charm/speech", picked), ...choices],
        ),
      );
    const gift = [talk("gift", { fixed: ["language.hum"] })];
    const refused = [["illegal-pick", "item.charm/speech@1"]];
    expect(withCharm("language.hum", gift)).toEqual(refused);
    expect(withCharm("language.tap", gift)).toEqual([]);
    // A pick of something other than an item counts also where its choice sorts after the item's.
    expect(
      withCharm(
        "language.hum",
        [],
        [talk("more", one)],
        [pickIn("subclass.fixture-path/more", "language.hum")],
      ),
    ).toEqual(refused);
  });

  it("[BUILD-063] an item's language refuses no pick", () => {
    const b = run(
      [
        ...starterEntities().map((e) =>
          e["id"] === "background.fixture"
            ? {
                ...e,
                effects: [
                  ...((e["effects"] ?? []) as []),
                  grantFixed("charm", "item.charm"),
                  talk("more", one),
                ],
              }
            : e,
        ),
        entity("item.charm", {
          item: {},
          effects: [talk("speech", { fixed: ["language.hum"] })],
        }),
        entity("language.hum", { language: {} }),
      ],
      [pickIn("background.fixture/more", "language.hum")],
    );
    expect(b.problems).toEqual([]);
    expect(choice(b, "background.fixture/more@1")?.picks).toEqual([
      "language.hum",
    ]);
  });
});
