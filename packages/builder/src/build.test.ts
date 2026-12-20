import type { JsonObject } from "@bufbuild/protobuf";
import { type Choice, readCharacter, toDocument } from "@telescope/character";
import { createCatalog, type Gap, resolveRuleset } from "@telescope/ruleset";
import { describe, expect, it } from "vitest";
import {
  choose,
  feat,
  grantFixed,
  modifier,
  starterChoices,
  starterEntities,
  withGeneralSlot,
} from "../test/fixtures/build.ts";
import {
  oldDocument,
  oldEntities,
  oldSheet,
} from "../test/fixtures/old-files.ts";
import { bundle } from "../../ruleset/src/testing.ts";
import {
  baseEntities,
  entity,
  FIXTURE_DATE,
  FIXTURE_SCHEMA,
  FIXTURE_SOURCE,
  fixtureBundle,
  fixtureCharacter,
  fixtureRuleset,
} from "../test/fixtures/index.ts";
import { build } from "./build.ts";
import type { Build, Stat } from "./types.ts";

const stat = (b: Build, id: string): Stat => {
  const s = b.sheet.stats.get(id);
  if (s === undefined) throw new Error(`no stat ${id}`);
  return s;
};

const starter = (choices = starterChoices(), entities = starterEntities()) => {
  const ruleset = fixtureRuleset(fixtureBundle(entities));
  return { ruleset, file: fixtureCharacter(ruleset, { choices }) };
};

describe("build", () => {
  it("[BUILD-001] builds a complete level-1 character with no problems", () => {
    const { ruleset, file } = starter();
    const b = build(file, ruleset);
    expect(b.problems).toEqual([]);
    expect(b.choices.every((c) => c.complete)).toBe(true);
    // Str: class +2 (fixed), background +2, free +2 = +3 after... modifiers count boosts: 3 boosts → +3.
    expect(b.sheet.attributes.strength.modifier).toBe(3);
    expect(b.sheet.attributes.charisma.modifier).toBe(-1);
    // 8 ancestry + 10 class + Con +2 + heritage +2.
    expect(stat(b, "hp.max").total).toBe(22);
    // Trained: insight (background), brawn (class), finesse (additional), Docking Lore; level 1 + 2.
    expect(stat(b, "skill.insight").total).toBe(
      3 + b.sheet.attributes.wisdom.modifier,
    );
    expect(stat(b, "skill.brawn").total).toBe(3 + 3);
    expect(stat(b, "skill.finesse").total).toBe(
      3 + b.sheet.attributes.dexterity.modifier,
    );
    expect(stat(b, "save.fortitude").modifiers.map((m) => m.source)).toContain(
      "feat.ancestral",
    );
    expect(stat(b, "perception").modifiers.map((m) => m.source)).toEqual(
      expect.arrayContaining(["feat.observant", "class-feature.fixture-drill"]),
    );
    expect(stat(b, "ac").modifiers.map((m) => m.source)).toContain(
      "subclass.fixture-path",
    );
    expect(b.sheet.senses.map((s) => s.id)).toEqual(["sense.dimsight"]);
    expect(b.sheet.traits).toContain("fixture");
  });

  it("[BUILD-038] a stored character without gear keeps every number and gets no problem, in each file format", () => {
    const ruleset = fixtureRuleset(fixtureBundle(oldEntities()));
    const first = readCharacter(oldDocument);
    for (const file of [
      first,
      readCharacter({ ...oldDocument, format: 2 }),
      readCharacter(toDocument(first)),
    ]) {
      const { problems, items, sheet } = build(file, ruleset);
      expect(problems).toEqual([]);
      expect(items).toEqual([]);
      const { wealth, hands, limits, strikes, areaAttacks, bulk, ...rest } =
        sheet;
      expect([strikes, areaAttacks]).toEqual([[], []]);
      expect([
        wealth.spent,
        hands.used,
        limits.implants.used,
        bulk.carried,
      ]).toEqual([0, 0, 0, 0]);
      expect({
        ...rest,
        stats: Object.fromEntries(rest.stats),
        speeds: Object.fromEntries(rest.speeds),
      }).toEqual(oldSheet);
    }
  });

  it("[BUILD-002] permuting the stored choices gives a deep-equal build", () => {
    const { ruleset, file } = starter();
    const reversed = { ...file, choices: [...file.choices].reverse() };
    expect(build(reversed, ruleset)).toEqual(build(file, ruleset));
  });

  it("[BUILD-001] an empty character has every root slot open and incomplete, attributes +0, hp 0 and no problems", () => {
    const ruleset = fixtureRuleset(fixtureBundle(baseEntities()));
    const b = build(fixtureCharacter(ruleset), ruleset);
    expect(b.problems).toEqual([]);
    const keys = b.choices.map((c) => c.key);
    for (const k of [
      "character/ancestry@1",
      "character/heritage@1",
      "character/background@1",
      "character/class@1",
    ]) {
      expect(keys).toContain(k);
      expect(b.choices.find((c) => c.key === k)?.complete).toBe(false);
    }
    expect(Object.values(b.sheet.attributes).map((a) => a.modifier)).toEqual([
      0, 0, 0, 0, 0, 0,
    ]);
    expect(stat(b, "hp.max").total).toBe(0);
  });

  it("[BUILD-001] above level 1, choices of higher levels and those under them give no problem beside unsupported-level", () => {
    const { ruleset, file } = starter();
    const higher: Choice[] = [
      { slot: "character/class-feat-1", level: 2, picks: ["feat.observant"] },
      { slot: "character/skill-feat-1", level: 3, picks: ["feat.observant"] },
      {
        slot: "feat.observant/style",
        level: 1,
        via: "character/class-feat-1@2",
        picks: ["skill.brawn"],
      },
    ];
    const b = build(
      { ...file, level: 3, choices: [...file.choices, ...higher] },
      ruleset,
    );
    expect(b.problems.map((p) => p.kind)).toEqual(["unsupported-level"]);
  });

  it("[BUILD-001] a level other than 1 is an unsupported-level problem, with the sheet computed at 1st level", () => {
    const { ruleset, file } = starter();
    const b = build({ ...file, level: 3 }, ruleset);
    expect(b.problems.map((p) => p.kind)).toEqual(["unsupported-level"]);
    expect(stat(b, "hp.max").total).toBe(22);
  });

  it("[BUILD-003] choices are sorted by key", () => {
    const { ruleset, file } = starter();
    const keys = build(file, ruleset).choices.map((c) => c.key);
    expect(keys).toEqual(
      [...keys].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)),
    );
  });

  it("[BUILD-030] changing the ancestry orphans the old ancestry's picks and drops its feat", () => {
    const entities = [
      ...starterEntities(),
      entity("ancestry.other", {
        ancestry: { hp: 6, size: "SIZE_SMALL", featTraits: ["other"] },
      }),
      entity("heritage.other", { heritage: { ancestryId: "ancestry.other" } }),
      entity("trait.other"),
    ];
    const choices = starterChoices().map((c) =>
      c.slot === "character/ancestry"
        ? { ...c, picks: ["ancestry.other"] }
        : c.slot === "character/heritage"
          ? { ...c, picks: ["heritage.other"] }
          : c,
    );
    const { ruleset, file } = starter(choices, entities);
    const b = build(file, ruleset);
    expect(b.problems.map((p) => [p.kind, p.key])).toEqual([
      ["orphaned-pick", "ancestry.fixture/boosts@1"],
      ["illegal-pick", "character/ancestry-feat-1@1"],
    ]);
    expect(stat(b, "save.fortitude").modifiers).toEqual([]);
    expect(b.sheet.size).toBe("small");
  });

  it("[BUILD-019] a feat whose prerequisite fails is a prerequisite-not-met problem and applies nothing", () => {
    const entities = [
      ...starterEntities(),
      entity("trait.other"),
      entity("class.other", {
        class: { classTrait: "other", keyAttributes: ["ATTRIBUTE_WISDOM"] },
      }),
      feat(
        "feat.picky",
        "ANCESTRY",
        {
          prerequisites: {
            term: { kind: "TERM_KIND_HAS_ENTITY", value: "class.other" },
          },
        },
        [],
        { traits: [{ name: "fixture" }] },
      ),
    ];
    const choices = starterChoices().map((c) =>
      c.slot === "character/ancestry-feat-1"
        ? { ...c, picks: ["feat.picky"] }
        : c,
    );
    const { ruleset, file } = starter(choices, entities);
    const b = build(file, ruleset);
    expect(b.problems).toMatchObject([
      {
        kind: "prerequisite-not-met",
        key: "character/ancestry-feat-1@1",
        pick: 0,
        entityId: "feat.picky",
      },
    ]);
  });

  it("[BUILD-019] a feat whose key-attribute prerequisite fails is dropped like any monotone check, and one that holds applies", () => {
    const needsKey = (id: string, min: number) =>
      feat(
        id,
        "ANCESTRY",
        {
          prerequisites: {
            compare: {
              lhs: { ref: { kind: "REF_KIND_KEY_ATTRIBUTE_MODIFIER" } },
              op: "COMPARE_OP_GE",
              rhs: { constant: min },
            },
          },
        },
        [modifier("m", "AC", 1)],
        { traits: [{ name: "fixture" }] },
      );
    const run = (id: string) => {
      const choices = starterChoices().map((c) =>
        c.slot === "character/ancestry-feat-1" ? { ...c, picks: [id] } : c,
      );
      const { ruleset, file } = starter(choices, [
        ...starterEntities(),
        needsKey("feat.key-low", 1),
        needsKey("feat.key-high", 9),
      ]);
      return build(file, ruleset);
    };
    const low = run("feat.key-low");
    expect(low.problems).toEqual([]);
    expect(
      stat(low, "ac").modifiers.map((m) => [m.source, m.status]),
    ).toContainEqual(["feat.key-low", "applied"]);
    const high = run("feat.key-high");
    expect(high.problems).toMatchObject([
      { kind: "prerequisite-not-met", entityId: "feat.key-high" },
    ]);
    expect(stat(high, "ac").modifiers.map((m) => m.source)).not.toContain(
      "feat.key-high",
    );
  });

  it("[BUILD-030] the stored choices of a dropped feat are not reported again", () => {
    const entities = [
      ...starterEntities(),
      entity("trait.other"),
      entity("class.other", {
        class: { classTrait: "other", keyAttributes: ["ATTRIBUTE_WISDOM"] },
      }),
      feat(
        "feat.picky",
        "ANCESTRY",
        {
          prerequisites: {
            term: { kind: "TERM_KIND_HAS_ENTITY", value: "class.other" },
          },
        },
        [choose("pick", "SKILL")],
        { traits: [{ name: "fixture" }] },
      ),
    ];
    const choices = [
      ...starterChoices().map((c) =>
        c.slot === "character/ancestry-feat-1"
          ? { ...c, picks: ["feat.picky"] }
          : c,
      ),
      {
        slot: "feat.picky/pick",
        level: 1,
        via: "character/ancestry-feat-1@1",
        picks: ["skill.insight"],
      },
    ];
    const { ruleset, file } = starter(choices, entities);
    expect(build(file, ruleset).problems.map((p) => [p.kind, p.key])).toEqual([
      ["prerequisite-not-met", "character/ancestry-feat-1@1"],
    ]);
  });

  it("[BUILD-003] a picked feat's slots open with the pick's key as via", () => {
    const entities = [
      ...starterEntities(),
      feat("feat.chooser", "ANCESTRY", {}, [choose("pick", "SKILL")], {
        traits: [{ name: "fixture" }],
      }),
    ];
    const choices = starterChoices().map((c) =>
      c.slot === "character/ancestry-feat-1"
        ? { ...c, picks: ["feat.chooser"] }
        : c,
    );
    const { ruleset, file } = starter(choices, entities);
    const b = build(file, ruleset);
    expect(b.choices.find((c) => c.slot === "feat.chooser/pick")).toMatchObject(
      {
        key: "character/ancestry-feat-1@1>feat.chooser/pick@1",
        via: "character/ancestry-feat-1@1",
        complete: false,
      },
    );
  });
});

describe("build: worship, languages and attributes", () => {
  const deity = (id: string, skills: string[]) =>
    entity(id, {
      deity: {
        divineAttributes: ["ATTRIBUTE_STRENGTH", "ATTRIBUTE_WISDOM"],
        divineSkillIds: skills,
        sanctification: "SANCTIFICATION_NONE",
      },
    });

  it("[BUILD-006] two worshipped deities open the patron slot; the patron's divine skill is picked and trained; the sheet lists worship in order", () => {
    const entities = [
      ...starterEntities().map((e) =>
        e["id"] === "heritage.fixture"
          ? entity("heritage.fixture", {
              heritage: { ancestryId: "ancestry.fixture" },
              effects: [
                {
                  id: "divine",
                  activation: "ACTIVATION_PASSIVE",
                  grantProficiency: {
                    selector: { target: "SELECTOR_TARGET_SKILL" },
                    rank: "PROFICIENCY_RANK_TRAINED",
                    onRedundant: "ON_REDUNDANT_NONE",
                    deityDivineSkill: true,
                  },
                },
              ],
            })
          : e,
      ),
      deity("deity.alpha", ["skill.finesse", "skill.insight"]),
      deity("deity.beta", ["skill.brawn"]),
    ];
    const choices = [
      ...starterChoices(),
      {
        slot: "character/deity",
        level: 1,
        picks: ["deity.beta", "deity.alpha"],
      },
      { slot: "character/patron-deity", level: 1, picks: ["deity.alpha"] },
      { slot: "character/divine-skill", level: 1, picks: ["skill.finesse"] },
    ].map((c) =>
      c.slot === "character/additional-skills"
        ? { ...c, picks: [{ lore: "Docking" }, { lore: "Mining" }] }
        : c,
    );
    const { ruleset, file } = starter(choices, entities);
    const b = build(file, ruleset);
    expect(b.problems).toEqual([]);
    expect(b.sheet.worship.map((w) => [w.id, w.patron])).toEqual([
      ["deity.beta", false],
      ["deity.alpha", true],
    ]);
    expect(
      stat(b, "skill.finesse").base.find((p) => p.label === "trained")?.source,
    ).toBe("heritage.fixture");
    expect(
      b.choices.find((c) => c.key === "character/divine-skill@1")?.complete,
    ).toBe(true);
  });

  it("[BUILD-026] a grantLanguage count opens a language slot; an uncommon pick is flagged unverified", () => {
    const entities = [
      ...starterEntities().map((e) =>
        e["id"] === "background.fixture"
          ? {
              ...e,
              effects: [
                ...(e["effects"] as JsonObject[]),
                {
                  id: "tongues",
                  activation: "ACTIVATION_PASSIVE",
                  grantLanguage: {
                    fixed: ["language.common"],
                    choiceCount: { constant: 2 },
                  },
                },
              ],
            }
          : e,
      ),
      entity("language.common", { language: {} }),
      entity("language.trade", { language: {} }),
      entity("language.secret", { language: {}, rarity: "RARITY_UNCOMMON" }),
      entity("language.lost", { language: {}, rarity: "RARITY_RARE" }),
    ];
    const choices = [
      ...starterChoices(),
      {
        slot: "background.fixture/tongues",
        level: 1,
        picks: ["language.trade", "language.secret"],
      },
    ];
    const { ruleset, file } = starter(choices, entities);
    const b = build(file, ruleset);
    expect(b.problems).toEqual([]);
    expect(
      b.choices.find((c) => c.key === "background.fixture/tongues@1")?.options,
    ).toEqual(["language.secret", "language.trade"]);
    expect(b.sheet.languages.map((l) => [l.id, l.unverified])).toEqual([
      ["language.common", false],
      ["language.trade", false],
      ["language.secret", true],
    ]);
  });

  it("[BUILD-010] picks in the ancestry's boost slot while alternate boosts replace it are one orphaned-pick", () => {
    const choices: Choice[] = [
      ...starterChoices(),
      {
        slot: "character/alternate-ancestry-boosts",
        level: 1,
        picks: [{ attribute: "intelligence" }, { attribute: "charisma" }],
      },
    ];
    const { ruleset, file } = starter(choices);
    const b = build(file, ruleset);
    expect(b.problems.map((p) => [p.kind, p.key])).toEqual([
      ["orphaned-pick", "ancestry.fixture/boosts@1"],
    ]);
  });

  it("[BUILD-001] the catalog's entity order does not change the build", () => {
    const { ruleset, file } = starter();
    const reversed = fixtureRuleset(
      fixtureBundle([...starterEntities()].reverse()),
    );
    expect(
      build(
        {
          ...file,
          ruleset: { ...file.ruleset, pins: reversed.selection.pins },
        },
        reversed,
      ),
    ).toEqual(build(file, ruleset));
  });

  it("[BUILD-001] a ruleset of 10,000 entities builds in reasonable time", () => {
    const filler = Array.from(
      { length: 10_000 - starterEntities().length },
      (_, i) =>
        feat(`feat.filler-${String(i).padStart(5, "0")}`, "GENERAL", {}, [
          modifier("m", "AC", 1),
        ]),
    );
    const { ruleset, file } = starter(starterChoices(), [
      ...starterEntities(),
      ...filler,
    ]);
    const start = Date.now();
    const b = build(file, ruleset);
    const elapsed = Date.now() - start;
    expect(b.problems).toEqual([]);
    expect(elapsed).toBeLessThan(5_000);
  });
});

describe("build: key attribute", () => {
  it("[BUILD-009] a class with two key attributes takes the one its own boost raised as the key attribute", () => {
    const klass = entity("class.fixture", {
      class: {
        classTrait: "fixture",
        keyAttributes: ["ATTRIBUTE_INTELLIGENCE", "ATTRIBUTE_CHARISMA"],
        hpPerLevel: 10,
        additionalSkills: { constant: 1 },
        subclassSlots: [{ id: "path", level: 1, subclassKind: "path" }],
        advancement: [
          { level: 1, featureIds: ["class-feature.fixture-drill"] },
        ],
      },
      effects: [
        {
          id: "boost",
          activation: "ACTIVATION_PASSIVE",
          attributeBoosts: {
            chooseOneOf: [
              { attributes: ["ATTRIBUTE_INTELLIGENCE", "ATTRIBUTE_CHARISMA"] },
            ],
          },
        },
      ],
    });
    const entities = starterEntities().map((e) =>
      e["id"] === "class.fixture" ? klass : e,
    );
    const classDc = (pick: Choice["picks"]) => {
      const choices: Choice[] = [
        ...starterChoices(),
        ...(pick.length === 0
          ? []
          : [{ slot: "class.fixture/boost", level: 1, picks: pick }]),
      ];
      const { ruleset, file } = starter(choices, entities);
      return stat(build(file, ruleset), "class-dc").base.map((p) => p.label);
    };
    expect(classDc([{ attribute: "charisma" }])).toContain("charisma");
    expect(classDc([{ attribute: "intelligence" }])).toContain("intelligence");
    const none = classDc([]);
    expect(none).not.toContain("intelligence");
    expect(none).not.toContain("charisma");
  });
});

describe("build: roots and worship", () => {
  const deity = (
    id: string,
    sanctification: string,
    effects: JsonObject[] = [],
  ) =>
    entity(id, {
      deity: {
        divineAttributes: ["ATTRIBUTE_STRENGTH", "ATTRIBUTE_WISDOM"],
        divineSkillIds: ["skill.insight"],
        sanctification,
      },
      effects,
    });

  it("[BUILD-002] no progression entity, or two, is one data problem", () => {
    const none = starter(
      starterChoices(),
      starterEntities().filter((e) => e["id"] !== "progression.fixture"),
    );
    expect(
      build(none.file, none.ruleset).problems.filter((p) => p.kind === "data"),
    ).toEqual([
      {
        kind: "data",
        severity: "error",
        entityId: "progression",
        message:
          "The ruleset has 0 progression entities ([]); it needs exactly one.",
      },
    ]);
    const two = starter(starterChoices(), [
      ...starterEntities(),
      entity("progression.second", { progression: { level1FreeBoosts: 4 } }),
    ]);
    expect(
      build(two.file, two.ruleset)
        .problems.filter((p) => p.kind === "data")
        .map((p) => p.entityId),
    ).toEqual(["progression.fixture"]);
  });

  it("[BUILD-002] the patron deity's effects apply; another worshipped deity applies none (RULING-024)", () => {
    const entities = [
      ...starterEntities(),
      deity("deity.alpha", "SANCTIFICATION_NONE", [
        modifier("favour", "PERCEPTION", 1),
      ]),
      deity("deity.beta", "SANCTIFICATION_NONE", [modifier("favour", "AC", 1)]),
    ];
    const choices = [
      ...starterChoices(),
      {
        slot: "character/deity",
        level: 1,
        picks: ["deity.alpha", "deity.beta"],
      },
      { slot: "character/patron-deity", level: 1, picks: ["deity.alpha"] },
    ];
    const { ruleset, file } = starter(choices, entities);
    const b = build(file, ruleset);
    expect(b.problems).toEqual([]);
    expect(stat(b, "perception").modifiers.map((m) => m.source)).toContain(
      "deity.alpha",
    );
    expect(stat(b, "ac").modifiers.map((m) => m.source)).not.toContain(
      "deity.beta",
    );
  });

  it("[BUILD-008] a holy or unholy sanctification pick is a self trait; none adds no trait", () => {
    const run = (sanctification: string, option: string) => {
      const entities = [
        ...starterEntities().map((e) =>
          e["id"] === "heritage.fixture"
            ? entity("heritage.fixture", {
                heritage: { ancestryId: "ancestry.fixture" },
                effects: [
                  {
                    id: "sanctify",
                    activation: "ACTIVATION_PASSIVE",
                    grantSanctification: {},
                  },
                ],
              })
            : e,
        ),
        deity("deity.alpha", sanctification),
        entity("trait.holy"),
        entity("trait.unholy"),
      ];
      const choices = [
        ...starterChoices(),
        { slot: "character/deity", level: 1, picks: ["deity.alpha"] },
        { slot: "heritage.fixture/sanctify", level: 1, picks: [{ option }] },
      ];
      const { ruleset, file } = starter(choices, entities);
      const b = build(file, ruleset);
      expect(b.problems).toEqual([]);
      return b.sheet.traits.filter((t) => t === "holy" || t === "unholy");
    };
    expect(run("SANCTIFICATION_MUST_HOLY", "holy")).toEqual(["holy"]);
    expect(run("SANCTIFICATION_CAN_EITHER", "unholy")).toEqual(["unholy"]);
    expect(run("SANCTIFICATION_CAN_EITHER", "none")).toEqual([]);
  });
});

describe("build: activation", () => {
  it("[BUILD-020] an effect's activation predicate reads HAS_ENTITY on the state before its grantor", () => {
    const has = (id: string): JsonObject => ({
      when: { term: { kind: "TERM_KIND_HAS_ENTITY", value: id } },
    });
    const entities = starterEntities().map((e) =>
      e["id"] === "heritage.fixture"
        ? entity("heritage.fixture", {
            heritage: { ancestryId: "ancestry.fixture" },
            effects: [modifier("later", "AC", 1, has("class.fixture"))],
          })
        : e["id"] === "class-feature.fixture-drill"
          ? entity("class-feature.fixture-drill", {
              classFeature: {},
              effects: [modifier("earlier", "AC", 1, has("heritage.fixture"))],
            })
          : e,
    );
    const { ruleset, file } = starter(starterChoices(), entities);
    const b = build(file, ruleset);
    expect(stat(b, "ac").modifiers.map((m) => m.source)).toEqual([
      "subclass.fixture-path",
      "class-feature.fixture-drill",
    ]);
  });
});

describe("build: fixed grants of one feat", () => {
  /** `starterEntities` with `effects` added to the class and `extra` entities. */
  const withClassGrants = (effects: JsonObject[], extra: JsonObject[] = []) => [
    ...withGeneralSlot(starterEntities()).map((e) =>
      e["id"] === "class.fixture"
        ? { ...e, effects: [...(e["effects"] as JsonObject[]), ...effects] }
        : e,
    ),
    ...extra,
  ];
  const lines = (b: Build, id: string) =>
    stat(b, id).modifiers.map((m) => `${m.source}/${m.effectId}:${m.status}`);

  it("[BUILD-017] a second fixed grant of a non-repeatable feat is one data warning and grants nothing", () => {
    const { ruleset, file } = starter(
      starterChoices(),
      withClassGrants([grantFixed("again", "feat.observant")]),
    );
    const b = build(file, ruleset);
    expect(b.problems.map((p) => [p.kind, p.severity, p.entityId])).toEqual([
      ["data", "warning", "feat.observant"],
    ]);
    expect(b.problems[0]?.message).toBe(
      '"feat.observant" is granted again by "class.fixture"; a feat that is not repeatable is taken at most once, so this grant gives nothing.',
    );
    expect(lines(b, "perception")).toEqual([
      "feat.observant/eyes:applied",
      "class-feature.fixture-drill/drill:applied",
    ]);
  });

  it("[BUILD-017] a repeatable feat granted twice applies twice", () => {
    const { ruleset, file } = starter(
      starterChoices(),
      withClassGrants(
        [grantFixed("a", "feat.twice"), grantFixed("b", "feat.twice")],
        [
          feat("feat.twice", "GENERAL", { repeatable: true }, [
            modifier("m", "AC", 1),
          ]),
        ],
      ),
    );
    const b = build(file, ruleset);
    expect(b.problems).toEqual([]);
    expect(
      lines(b, "ac").filter((l) => l.startsWith("feat.twice")),
    ).toHaveLength(2);
  });

  it("[BUILD-017] a second fixed-granted lineage feat is one data warning and grants nothing", () => {
    const lineage = (id: string, effectId: string) =>
      feat("feat." + id, "ANCESTRY", {}, [modifier(effectId, "AC", 1)], {
        traits: [{ name: "fixture" }, { name: "fixture-lineage" }],
      });
    const { ruleset, file } = starter(
      starterChoices(),
      withClassGrants(
        [
          grantFixed("first", "feat.lineage-a"),
          grantFixed("second", "feat.lineage-b"),
        ],
        [lineage("lineage-a", "a"), lineage("lineage-b", "b")],
      ),
    );
    const b = build(file, ruleset);
    expect(b.problems.map((p) => [p.kind, p.severity, p.entityId])).toEqual([
      ["data", "warning", "feat.lineage-b"],
    ]);
    expect(lines(b, "ac").filter((l) => l.startsWith("feat.lineage"))).toEqual([
      "feat.lineage-a/a:applied",
    ]);
  });

  it("[BUILD-017] a fixed grant reached again past a cut grant cycle holds the feat, so its pick is duplicate-feat", () => {
    const entities = [
      ...withGeneralSlot(starterEntities()).filter(
        (e) => e["id"] !== "feat.ancestral",
      ),
      feat(
        "feat.ancestral",
        "ANCESTRY",
        {},
        [grantFixed("g", "feat.loop"), modifier("m", "AC", 3)],
        { traits: [{ name: "fixture" }] },
      ),
      feat("feat.loop", "GENERAL", { repeatable: true }, [
        grantFixed("g", "feat.ancestral"),
        modifier("m", "AC", 2),
      ]),
      feat("feat.other", "GENERAL", {}, [grantFixed("g", "feat.loop")]),
    ];
    const choices = [
      ...starterChoices(),
      { slot: "character/general-feat-1", level: 1, picks: ["feat.other"] },
    ];
    const { ruleset, file } = starter(choices, entities);
    const b = build(file, ruleset);
    expect(b.problems.map((p) => [p.kind, p.key ?? p.entityId])).toEqual([
      ["data", "feat.loop"],
      ["duplicate-feat", "character/ancestry-feat-1@1"],
    ]);
    expect(lines(b, "ac")).toEqual([
      "subclass.fixture-path/guard:applied",
      "feat.loop/m:applied",
      "feat.ancestral/m:applied",
    ]);
    expect(
      build({ ...file, choices: [...file.choices].reverse() }, ruleset),
    ).toEqual(b);
  });

  describe("a fixed grant the fixed point drops", () => {
    const needsMissing = () =>
      feat(
        "feat.x",
        "GENERAL",
        {
          prerequisites: {
            term: { kind: "TERM_KIND_HAS_ENTITY", value: "feat.missing" },
          },
        },
        [modifier("m", "AC", 1)],
      );
    const missing = feat("feat.missing", "GENERAL");
    const pickX = {
      slot: "character/general-feat-1",
      level: 1,
      picks: ["feat.x"],
    };
    const shape = (b: Build) =>
      b.problems.map((p) => [p.kind, p.severity, p.key ?? p.entityId]);

    it("[BUILD-019] holds nothing, so a pick of the same feat is judged on its own, not duplicate-feat", () => {
      const { ruleset, file } = starter(
        [...starterChoices(), pickX],
        withClassGrants([grantFixed("g", "feat.x")], [needsMissing(), missing]),
      );
      const b = build(file, ruleset);
      expect(shape(b)).toEqual([
        ["prerequisite-not-met", "error", "feat.x"],
        ["prerequisite-not-met", "error", "character/general-feat-1@1"],
      ]);
      expect(lines(b, "ac").filter((l) => l.startsWith("feat.x"))).toEqual([]);
    });

    it("[BUILD-017] holds nothing, so a later fixed grant with ignorePrerequisites applies without a warning", () => {
      const { ruleset, file } = starter(
        starterChoices(),
        withClassGrants(
          [
            grantFixed("a", "feat.x"),
            grantFixed("b", "feat.x", { ignorePrerequisites: true }),
          ],
          [needsMissing(), missing],
        ),
      );
      const b = build(file, ruleset);
      expect(shape(b)).toEqual([["prerequisite-not-met", "error", "feat.x"]]);
      expect(lines(b, "ac").filter((l) => l.startsWith("feat.x"))).toEqual([
        "feat.x/m:applied",
      ]);
    });

    it("[BUILD-019] the readmitted grant then holds the feat, and the result ends and is order-independent", () => {
      const entities = withClassGrants(
        [
          grantFixed("a", "feat.x"),
          grantFixed("b", "feat.x", { ignorePrerequisites: true }),
        ],
        [needsMissing(), missing],
      );
      const { ruleset, file } = starter([...starterChoices(), pickX], entities);
      const b = build(file, ruleset);
      expect(shape(b)).toEqual([
        ["prerequisite-not-met", "error", "feat.x"],
        ["duplicate-feat", "error", "character/general-feat-1@1"],
      ]);
      expect(lines(b, "ac").filter((l) => l.startsWith("feat.x"))).toEqual([
        "feat.x/m:applied",
      ]);
      expect(
        build({ ...file, choices: [...file.choices].reverse() }, ruleset),
      ).toEqual(b);
      const reversed = starter(
        [...starterChoices(), pickX],
        [...entities].reverse(),
      );
      expect(build(reversed.file, reversed.ruleset)).toEqual(b);
    });
  });
});

describe("build: source policy problems", () => {
  const BOOK = "fixture-book";
  const BOOK_DATE = "2031-01-01";

  it("[BUILD-030] collision and scope gaps don't suppress problems", () => {
    const entities = starterEntities().map((e) =>
      e["id"] === "class.fixture"
        ? {
            ...e,
            effects: [
              ...(e["effects"] as JsonObject[]),
              grantFixed("lost", "feat.nowhere"),
            ],
          }
        : e,
    );
    const { ruleset, file } = starter(starterChoices(), entities);
    const pin = ruleset.selection.pins[0] ?? { sourceId: "", releaseDate: "" };
    const withGap = (gap: Gap) =>
      build(file, { ...ruleset, gaps: [gap] }).problems;
    expect(
      withGap({
        kind: "reference",
        pin,
        entityId: "feat.nowhere",
        referrerId: "class.fixture",
      }).map((p) => p.kind),
    ).toEqual(["data"]);
    for (const gap of [
      { kind: "scope", pin, entityId: "feat.nowhere" },
      { kind: "collision", pin, entityId: "feat.nowhere", otherPin: pin },
    ] as const) {
      const problems = withGap(gap);
      expect(problems.map((p) => [p.kind, p.entityId])).toEqual([
        ["ruleset", "feat.nowhere"],
        ["data", "class.fixture"],
      ]);
      expect(problems[1]?.message).toBe(
        '"class.fixture" grants "feat.nowhere", which is not in the ruleset.',
      );
    }
  });

  it("[BUILD-030] a core entry in selection.added gives a ruleset warning", () => {
    const catalog = createCatalog([
      bundle({
        source: FIXTURE_SOURCE,
        date: FIXTURE_DATE,
        schemaVersion: "0.9.0",
        core: true,
        entities: starterEntities(),
      }),
      bundle({ source: BOOK, date: BOOK_DATE, schemaVersion: "0.9.0" }),
    ]);
    const ruleset = resolveRuleset(catalog, [
      { sourceId: BOOK, releaseDate: BOOK_DATE },
    ]);
    expect(ruleset.selection.added.map((a) => a.reason)).toEqual(["core"]);
    const b = build(
      fixtureCharacter(ruleset, { choices: starterChoices() }),
      ruleset,
    );
    expect(b.problems).toEqual([
      {
        kind: "ruleset",
        severity: "warning",
        message:
          'The selection lacked the core source "fixture", which was added to it; update the selection to include it.',
      },
    ]);
  });

  it("[CHAR-009] a format-1 file using reference reads, migrates and builds", () => {
    const core = `${FIXTURE_SOURCE}@${FIXTURE_DATE}`;
    const book = `${BOOK}@${BOOK_DATE}`;
    const catalog = createCatalog([
      fixtureBundle(starterEntities()),
      bundle({
        source: BOOK,
        date: BOOK_DATE,
        schemaVersion: FIXTURE_SCHEMA,
        entities: [entity("feat.observant")],
      }),
    ]);
    const file = readCharacter({
      telescope: "character",
      format: 1,
      id: "00000000-0000-4000-8000-000000000000",
      name: "Fixture",
      level: 1,
      ruleset: {
        request: { sources: [BOOK] },
        pins: [core, book],
        added: [
          {
            pin: core,
            from: book,
            reason: "reference",
            entityId: "feat.observant",
            referrerId: "class.fixture",
          },
        ],
        variants: [],
      },
      choices: starterChoices(),
      history: [],
    });
    expect(file.ruleset.added).toEqual([]);
    const b = build(file, resolveRuleset(catalog, file.ruleset.pins));
    expect(b.problems).toEqual([
      {
        kind: "ruleset",
        severity: "error",
        entityId: "feat.observant",
        message: `"feat.observant" is defined by both "${FIXTURE_SOURCE}" and "${BOOK}"; "${BOOK}"'s definition is ignored.`,
      },
    ]);
    expect(stat(b, "perception").modifiers.map((m) => m.source)).toContain(
      "feat.observant",
    );
  });
});
