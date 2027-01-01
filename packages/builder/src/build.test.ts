import type { JsonObject } from "@bufbuild/protobuf";
import { type Choice, readCharacter, toDocument } from "@telescope/character";
import { createCatalog, type Gap, resolveRuleset } from "@telescope/ruleset";
import { describe, expect, it } from "vitest";
import { character, play } from "../test/fixtures/activate.ts";
import {
  choose,
  feat,
  grantFixed,
  grantPicks,
  modifier,
  starterChoices,
  starterEntities,
  temporarily,
  trainSkill,
  withGeneralSlot,
} from "../test/fixtures/build.ts";
import {
  isTrained,
  LINEAGE,
  TEXT_ONLY,
  UNSETTLED,
  without,
} from "../test/fixtures/grant-graphs.ts";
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
  FIXTURE_SOURCE,
  fixtureBundle,
  fixtureCharacter,
  fixtureRuleset,
  printedInReprint,
  skill,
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

  it("[BUILD-026] the sheet has the same text from one source once", () => {
    const note = (
      id: string,
      target: string,
      markdown: string,
    ): JsonObject => ({
      id,
      activation: "ACTIVATION_PASSIVE",
      note: {
        text: { origin: "TEXT_ORIGIN_ORIGINAL", markdown },
        selector: { target: `SELECTOR_TARGET_${target}` },
      },
    });
    const b = play(
      [
        feat("feat.a", "GENERAL", {}, [
          note("skills", "ALL_SKILLS", "Ask a friend."),
          note("strikes", "STRIKE_ATTACK", "Ask a friend."),
          note("other", "STRIKE_ATTACK", "Ask twice."),
        ]),
        feat("feat.b", "GENERAL", {}, [
          note("skills", "ALL_SKILLS", "Ask a friend."),
        ]),
      ],
      { background: [grantFixed("a", "feat.a"), grantFixed("b", "feat.b")] },
    );
    expect(b.sheet.notes.map((n) => [n.id, n.source])).toEqual([
      ["Ask a friend.", "feat.a"],
      ["Ask twice.", "feat.a"],
      ["Ask a friend.", "feat.b"],
    ]);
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

  it("[BUILD-026] an effect that names a reprinted language grants it while its condition holds", () => {
    const languages = (level: number) => {
      const entities = [
        ...starterEntities().map((e) =>
          e["id"] === "background.fixture"
            ? {
                ...e,
                effects: [
                  ...(e["effects"] as JsonObject[]),
                  {
                    id: "tongue",
                    activation: "ACTIVATION_PASSIVE",
                    when: {
                      compare: {
                        lhs: { ref: { kind: "REF_KIND_LEVEL" } },
                        op: "COMPARE_OP_GE",
                        rhs: { constant: level },
                      },
                    },
                    grantLanguage: { fixed: ["language.old"] },
                  },
                ],
              }
            : e,
        ),
        printedInReprint(entity("language.old", { language: {} })),
      ];
      const { ruleset, file } = starter(starterChoices(), entities);
      const b = build(file, ruleset);
      expect(b.problems).toEqual([]);
      return b.sheet.languages.map((l) => l.id);
    };
    expect(languages(1)).toEqual(["language.old"]);
    expect(languages(20)).toEqual([]);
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

  it("[BUILD-017] a fixed grant past maxTimes is one data warning and gives nothing", () => {
    const { ruleset, file } = starter(
      starterChoices(),
      withClassGrants(
        ["a", "b", "c"].map((id) => grantFixed(id, "feat.twice")),
        [
          feat("feat.twice", "GENERAL", { repeatable: true, maxTimes: 2 }, [
            modifier("m", "AC", 1),
          ]),
        ],
      ),
    );
    const b = build(file, ruleset);
    expect(b.problems.map((p) => [p.kind, p.severity, p.message])).toEqual([
      [
        "data",
        "warning",
        '"feat.twice" is granted again by "class.fixture"; the feat can be taken at most 2 times, so this grant gives nothing.',
      ],
    ]);
    expect(
      lines(b, "ac").filter((l) => l.startsWith("feat.twice")),
    ).toHaveLength(2);
  });

  it("[BUILD-017] permanent fixed grants count toward maxTimes, temporary ones don't", () => {
    const taken = (
      how: (grant: JsonObject) => JsonObject,
      maxTimes: number,
    ) => {
      const { ruleset, file } = starter(
        [
          ...starterChoices(),
          {
            slot: "character/general-feat-1",
            level: 1,
            picks: ["feat.often"],
          },
        ],
        withClassGrants(
          ["a", "b"].map((id) => how(grantFixed(id, "feat.often"))),
          [
            feat("feat.often", "GENERAL", { repeatable: true, maxTimes }, [
              modifier("m", "AC", 1),
            ]),
          ],
        ),
      );
      const b = build(file, ruleset);
      return [
        b.problems.map((p) => p.kind),
        lines(b, "ac").filter((l) => l.startsWith("feat.often")).length,
      ];
    };
    const asIs = (grant: JsonObject) => grant;
    expect(taken(asIs, 3)).toEqual([[], 3]);
    expect(taken(asIs, 2)).toEqual([["duplicate-feat"], 2]);
    expect(taken((g) => temporarily(g), 2)).toEqual([[], 3]);
  });

  it("[BUILD-058] a permanent and a temporary copy of a feat are no problem, and its bonus counts once", () => {
    const general = (how: (e: JsonObject) => JsonObject) =>
      how({
        id: "extra",
        activation: "ACTIVATION_PASSIVE",
        grantFeatSlot: { level: 1, category: "FEAT_CATEGORY_GENERAL" },
      });
    const lent = (e: JsonObject) => temporarily(e);
    const asIs = (e: JsonObject) => e;
    const built = (granted: JsonObject, extra: JsonObject) => {
      const { ruleset, file } = starter(
        [
          ...starterChoices(),
          { slot: "class.fixture/extra", level: 1, picks: ["feat.x"] },
        ],
        withClassGrants(
          [granted, extra],
          [feat("feat.x", "GENERAL", {}, [modifier("m", "AC", 1)])],
        ),
      );
      const b = build(file, ruleset);
      return [
        b.problems.map((p) => p.kind),
        lines(b, "ac").filter((l) => l.startsWith("feat.x")),
      ];
    };
    const fixed = grantFixed("a", "feat.x");
    const once = ["feat.x/m:applied"];
    expect(built(fixed, general(lent))).toEqual([[], once]);
    expect(built(lent(fixed), general(asIs))).toEqual([[], once]);
    expect(built(fixed, general(asIs))).toEqual([["duplicate-feat"], once]);
    expect(built(lent(fixed), general(lent))).toEqual([
      ["duplicate-feat"],
      once,
    ]);
  });

  it("[BUILD-017] a temporary pick past maxTimes, permanent copies counted, is duplicate-feat", () => {
    const taken = (maxTimes: number, slotOf: (e: JsonObject) => JsonObject) => {
      const { ruleset, file } = starter(
        [
          ...starterChoices(),
          { slot: "class.fixture/extra", level: 1, picks: ["feat.often"] },
          {
            slot: "character/general-feat-1",
            level: 1,
            picks: ["feat.often"],
          },
        ],
        withClassGrants(
          [
            grantFixed("a", "feat.often"),
            slotOf({
              id: "extra",
              activation: "ACTIVATION_PASSIVE",
              grantFeatSlot: { level: 1, category: "FEAT_CATEGORY_GENERAL" },
            }),
          ],
          [feat("feat.often", "GENERAL", { repeatable: true, maxTimes })],
        ),
      );
      return build(file, ruleset).problems.map((p) => [p.kind, p.key]);
    };
    const lent = (e: JsonObject) => temporarily(e);
    // The temporary pick gives way to the permanent one, whichever choice comes first.
    expect(taken(2, lent)).toEqual([
      ["duplicate-feat", "class.fixture/extra@1"],
    ]);
    expect(taken(3, lent)).toEqual([]);
    expect(taken(2, (e) => e)).toHaveLength(1);
  });

  it("[BUILD-017] permanent picks count against a temporary one from any choice, temporary ones only from an earlier", () => {
    const refused = (maxTimes: number, lentSlots: readonly string[]) => {
      const slots = ["one", "two"];
      const { ruleset, file } = starter(
        [
          ...starterChoices(),
          ...slots.map((id) => ({
            slot: `class.fixture/${id}`,
            level: 1,
            picks: ["feat.often"],
          })),
        ],
        withClassGrants(
          [
            grantFixed("a", "feat.often"),
            ...slots.map((id) => {
              const slot = {
                id,
                activation: "ACTIVATION_PASSIVE",
                grantFeatSlot: { level: 1, category: "FEAT_CATEGORY_GENERAL" },
              };
              return lentSlots.includes(id) ? temporarily(slot) : slot;
            }),
          ],
          [feat("feat.often", "GENERAL", { repeatable: true, maxTimes })],
        ),
      );
      return build(file, ruleset).problems.map((p) => [p.kind, p.key]);
    };
    const one = ["duplicate-feat", "class.fixture/one@1"];
    const two = ["duplicate-feat", "class.fixture/two@1"];
    expect(refused(2, ["one"])).toEqual([one]);
    expect(refused(2, ["two"])).toEqual([two]);
    expect(refused(2, ["one", "two"])).toEqual([two]);
    expect(refused(3, ["one", "two"])).toEqual([]);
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
        core: true,
        entities: starterEntities(),
      }),
      bundle({ source: BOOK, date: BOOK_DATE }),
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

/** What a feat of the tests below is: a prerequisite, the feats it grants, whether it trains alpha. */
interface Made {
  readonly needs?: JsonObject;
  readonly gives?: readonly JsonObject[];
  readonly repeatable?: true;
  readonly lineage?: true;
}

const some = (id: string, count: number): JsonObject => ({
  id,
  activation: "ACTIVATION_PASSIVE",
  choiceSet: {
    id,
    count: { constant: count },
    filter: { kind: "ENTITY_KIND_FEAT" },
  },
});
/** Grants `to`, whose choice `pick` is filled with `picks`. */
const filled = (id: string, to: string, picks: readonly string[]): JsonObject =>
  grantFixed(id, to, {
    presets: [
      {
        choiceId: "pick",
        picks: { picks: picks.map((entityId) => ({ entityId })) },
      },
    ],
  });
const NEEDS_ALPHA = { prerequisites: isTrained("alpha") };
/** No one trains beta. */
const UNMET = { prerequisites: isTrained("beta") };
const HAS_A: JsonObject = {
  term: { kind: "TERM_KIND_HAS_ENTITY", value: "feat.a" },
};
const TRAINS_ALPHA = trainSkill("train", "skill.alpha");

/**
 * The character whose background gives `background` and a choice `two` of two feats, picked `two`. `feat.gift` (which
 * repeats) and `feat.once` grant what is picked in their choice. `options` are option
 * picks by slot. Every feat has a line on the AC.
 */
function granting(
  made: Readonly<Record<string, Made>>,
  background: readonly JsonObject[],
  picked: {
    readonly two?: readonly string[];
    readonly feats?: readonly string[];
    readonly options?: Readonly<Record<string, string>>;
  } = {},
) {
  const line = modifier("line", "AC", 1);
  const b = play(
    [
      skill("alpha", "ATTRIBUTE_WISDOM"),
      skill("beta", "ATTRIBUTE_WISDOM"),
      ...["feat.gift", "feat.once"].map((id) =>
        feat(id, "GENERAL", { repeatable: id === "feat.gift" }, [
          some("pick", 3),
          grantPicks("give", "pick"),
          line,
        ]),
      ),
      ...Object.entries(made).map(([id, m]) =>
        feat(
          id,
          "GENERAL",
          { ...m.needs, ...(m.repeatable ? { repeatable: true } : {}) },
          [...(m.gives ?? []), line],
          m.lineage ? LINEAGE : {},
        ),
      ),
    ],
    {
      background: [
        ...background,
        ...(picked.two === undefined
          ? []
          : [
              some("two", Math.max(2, picked.two.length)),
              grantPicks("give", "two"),
            ]),
      ],
      ...(picked.two === undefined
        ? {}
        : {
            choices: [
              { slot: "background.fixture/two", level: 1, picks: picked.two },
              ...Object.entries(picked.options ?? {}).map(([slot, option]) => ({
                slot,
                level: 1,
                picks: [{ option }],
              })),
            ],
          }),
      ...(picked.feats === undefined ? {} : { feats: picked.feats }),
    },
  );
  const lines = stat(b, "ac").modifiers.filter((m) => m.effectId === "line");
  return {
    b,
    /** The feats that apply, each instance on its own. */
    applied: lines.map((m) => m.source).toSorted(),
    /** Whether each instance of `id` is unverified, in application order. */
    marks: (id: string) =>
      lines.filter((m) => m.source === id).map((m) => m.unverified === true),
    unmet: b.problems
      .filter((p) => p.kind === "prerequisite-not-met")
      .map((p) => p.entityId),
  };
}

describe("a prerequisite judged without the feat", () => {
  const OWN_NEED: Record<string, Made> = {
    "feat.a": { needs: NEEDS_ALPHA, gives: [TRAINS_ALPHA] },
  };

  it.each([
    {
      how: "granted and picked",
      background: [grantFixed("g0", "feat.a")],
      picked: { feats: ["feat.a"] },
    },
    {
      how: "picked twice",
      background: [],
      picked: { two: ["feat.a"], feats: ["feat.a"] },
    },
    {
      how: "granted twice",
      background: [grantFixed("g0", "feat.a"), grantFixed("g1", "feat.a")],
      picked: {},
    },
  ])(
    "[BUILD-019] a feat that alone meets its own prerequisite doesn't apply when $how",
    ({ background, picked }) => {
      const { b, applied, unmet } = granting(OWN_NEED, background, picked);
      expect(applied).toEqual([]);
      expect(new Set(unmet)).toEqual(new Set(["feat.a"]));
      expect(stat(b, "skill.alpha").total).toBe(
        b.sheet.attributes.wisdom.modifier,
      );
    },
  );

  it("[BUILD-019] a feat granted twice isn't refused for what it grants itself", () => {
    const { b, applied, unmet } = granting(
      {
        "feat.a": {
          needs: { prerequisites: without("feat.x") },
          gives: [grantFixed("x", "feat.x")],
        },
        "feat.x": {},
      },
      [grantFixed("g0", "feat.a"), grantFixed("g1", "feat.a")],
    );
    expect(applied).toEqual(["feat.a", "feat.x"]);
    expect(unmet).toEqual([]);
    expect(b.problems).toMatchObject([{ kind: "data", entityId: "feat.a" }]);
  });

  it("[BUILD-019] every instance of a feat with an uncheckable prerequisite is unverified beside another lineage feat", () => {
    const { marks } = granting(
      {
        "feat.e": { needs: TEXT_ONLY, repeatable: true, lineage: true },
        "feat.d": { needs: TEXT_ONLY, lineage: true },
      },
      [
        grantFixed("g0", "feat.e"),
        grantFixed("g1", "feat.d"),
        grantFixed("g2", "feat.e"),
      ],
    );
    expect(marks("feat.e")).toEqual([true, true]);
  });

  const NOT_ALPHA = {
    prerequisites: { not: isTrained("alpha") },
  };
  it.each<{ how: string; made: Record<string, Made> }>([
    {
      how: "itself",
      made: {
        "feat.c": { needs: NOT_ALPHA, gives: [grantFixed("g", "feat.c")] },
      },
    },
    {
      how: "a feat that grants it",
      made: {
        "feat.c": { needs: NOT_ALPHA, gives: [grantFixed("g", "feat.d")] },
        "feat.d": { gives: [grantFixed("g", "feat.c")] },
      },
    },
    {
      how: "a feat whose preset picks it",
      made: {
        "feat.c": {
          needs: NOT_ALPHA,
          gives: [filled("g", "feat.once", ["feat.c"])],
        },
      },
    },
  ])(
    "[BUILD-019] a repeat isn't judged: a picked feat that grants $how gets one problem",
    ({ made }) => {
      const { b, applied } = granting(made, [TRAINS_ALPHA], {
        two: ["feat.c"],
      });
      expect(applied.filter((id) => id === "feat.c")).toEqual(["feat.c"]);
      expect(
        b.problems.filter((p) => p.kind === "prerequisite-not-met"),
      ).toMatchObject([
        { key: "background.fixture/two@1", pick: 0, entityId: "feat.c" },
      ]);
    },
  );

  it("[BUILD-019] a repeat isn't judged: a feat that a waived grant gives isn't refused where its own grants give it again", () => {
    const { b, applied, unmet } = granting(
      {
        "feat.c": { needs: UNMET, gives: [grantFixed("g", "feat.d")] },
        "feat.d": { gives: [grantFixed("g", "feat.c")] },
      },
      [grantFixed("g0", "feat.c", { ignorePrerequisites: true })],
    );
    expect(applied).toEqual(["feat.c", "feat.d"]);
    expect(unmet).toEqual([]);
    expect(b.problems).toMatchObject([{ kind: "data", entityId: "feat.c" }]);
  });

  // Without `feat.a` the copy of `feat.c` that it repeats is gone, so the preset's `feat.c` would stand there.
  it("[BUILD-019] a repeat whose prerequisite is false doesn't meet another feat's prerequisite where the feat it repeats is left out", () => {
    const { applied, unmet } = granting(
      {
        "feat.a": {
          needs: {
            prerequisites: {
              term: { kind: "TERM_KIND_HAS_ENTITY", value: "feat.c" },
            },
          },
          repeatable: true,
          gives: [grantFixed("c", "feat.c", { ignorePrerequisites: true })],
        },
        "feat.c": {
          needs: UNMET,
          repeatable: true,
          gives: [grantFixed("d", "feat.d")],
        },
        "feat.d": { gives: [filled("g", "feat.once", ["feat.a", "feat.c"])] },
      },
      [],
      { two: ["feat.d", "feat.a"] },
    );
    expect(applied).toEqual(["feat.d", "feat.once"]);
    expect(new Set(unmet)).toEqual(new Set(["feat.a", "feat.c"]));
  });

  // Without `feat.c` its first copy is gone, so `feat.b` doesn't give the second and that run doesn't reach it.
  it.each([
    {
      what: "a false prerequisite drops it",
      needs: UNMET,
      applied: ["feat.b", "feat.c"],
      unmet: ["feat.c"],
      marks: [false],
    },
    {
      what: "a false non-monotone one is reported and the feat stands",
      needs: { prerequisites: without("feat.b") },
      applied: ["feat.b", "feat.c", "feat.c"],
      unmet: ["feat.c"],
      marks: [false, false],
    },
    {
      what: "an uncheckable one leaves it unverified",
      needs: { prerequisites: { not: UNSETTLED } },
      applied: ["feat.b", "feat.c", "feat.c"],
      unmet: [],
      marks: [false, true],
    },
  ])(
    "[BUILD-019] a feat that the run without it doesn't reach is judged: $what",
    ({ needs, applied, unmet, marks }) => {
      const r = granting(
        {
          "feat.b": {
            gives: [
              {
                ...grantFixed("c", "feat.c"),
                when: {
                  term: { kind: "TERM_KIND_HAS_ENTITY", value: "feat.c" },
                },
              },
            ],
          },
          "feat.c": { needs, repeatable: true },
        },
        [
          grantFixed("a", "feat.c", { ignorePrerequisites: true }),
          grantFixed("b", "feat.b"),
        ],
      );
      expect(r.applied).toEqual(applied);
      expect(r.unmet).toEqual(unmet);
      expect(r.marks("feat.c")).toEqual(marks);
    },
  );

  // The refused pick of `feat.c` grants `feat.a` again, and that one `feat.b`: only leaving out what a failed feat
  // gives lets the pick of `feat.b` stand. Without `feat.e` its choice of a feat has another key.
  it.each([
    {
      what: "a false prerequisite drops it",
      needs: UNMET,
      unmet: ["feat.a", "feat.e"],
      marks: [false],
    },
    {
      what: "a false non-monotone one is reported and the feat stands",
      needs: { prerequisites: without("feat.b") },
      unmet: ["feat.a", "feat.e"],
      marks: [false, false],
    },
    {
      what: "an uncheckable one leaves it unverified",
      needs: TEXT_ONLY,
      unmet: ["feat.a"],
      marks: [false, true],
    },
    {
      what: "an uncheckable non-monotone one leaves it unverified",
      needs: { prerequisites: { not: UNSETTLED } },
      unmet: ["feat.a"],
      marks: [false, true],
    },
    {
      what: "a met one lets it stand",
      needs: {
        prerequisites: {
          term: { kind: "TERM_KIND_HAS_ENTITY", value: "feat.b" },
        },
      },
      unmet: ["feat.a"],
      marks: [false, false],
    },
  ])(
    "[BUILD-019] a feat that only the final run reaches is judged: $what",
    ({ needs, unmet, marks }) => {
      const r = granting(
        {
          "feat.a": { needs: NEEDS_ALPHA, gives: [grantFixed("b", "feat.b")] },
          "feat.b": {
            gives: [
              {
                ...filled("g", "feat.gift", ["feat.e"]),
                when: without("feat.a"),
              },
            ],
          },
          "feat.c": { gives: [grantFixed("a", "feat.a")] },
          "feat.d": {
            gives: [grantFixed("e", "feat.e", { ignorePrerequisites: true })],
          },
          "feat.e": {
            needs,
            repeatable: true,
            gives: [grantFixed("g", "feat.gift")],
          },
        },
        [grantFixed("c", "feat.c")],
        { two: ["feat.d", "feat.c", "feat.b"] },
      );
      expect(r.unmet).toEqual(unmet);
      expect(r.marks("feat.e")).toEqual(marks);
    },
  );

  // As above, only the final run lets the pick of `feat.b` stand, so its grant of the failed `feat.e` is new there.
  it("[BUILD-019] a new grant of a failed feat stands where its prerequisite is waived", () => {
    const { applied, unmet } = granting(
      {
        "feat.a": { needs: NEEDS_ALPHA, gives: [grantFixed("b", "feat.b")] },
        "feat.b": {
          gives: [
            {
              ...grantFixed("e", "feat.e", { ignorePrerequisites: true }),
              when: without("feat.a"),
            },
          ],
        },
        "feat.c": { gives: [grantFixed("a", "feat.a")] },
        "feat.e": { needs: UNMET },
      },
      [grantFixed("c", "feat.c")],
      { two: ["feat.c", "feat.b", "feat.e"] },
    );
    expect(applied).toEqual(["feat.b", "feat.c", "feat.e"]);
    // The pick of `feat.e` failed before the grant stood.
    expect(unmet).toEqual(["feat.a", "feat.e"]);
  });

  it("[BUILD-019] a pick that only the final run reaches and that fails has one problem, though a waived grant of its feat then stands", () => {
    const { b, applied } = granting(
      {
        "feat.a": { needs: NEEDS_ALPHA, gives: [grantFixed("b", "feat.b")] },
        "feat.b": {
          gives: [
            {
              ...filled("g", "feat.gift", ["feat.e"]),
              when: without("feat.a"),
            },
          ],
        },
        "feat.c": { gives: [grantFixed("a", "feat.a")] },
        "feat.d": {
          gives: [
            {
              ...grantFixed("e", "feat.e", { ignorePrerequisites: true }),
              when: without("feat.e"),
            },
          ],
        },
        "feat.e": { needs: UNMET, gives: [grantFixed("g", "feat.gift")] },
      },
      [grantFixed("c", "feat.c")],
      { two: ["feat.c", "feat.b", "feat.d"] },
    );
    expect(applied.filter((id) => id === "feat.e")).toEqual(["feat.e"]);
    expect(
      b.problems.filter((p) => p.entityId === "feat.e").map((p) => p.kind),
    ).toEqual(["prerequisite-not-met"]);
  });

  it("[BUILD-019] a feat that only the final run reaches stands on what a waived grant of it would give", () => {
    const { applied, unmet } = granting(
      {
        "feat.a": { needs: NEEDS_ALPHA, gives: [grantFixed("b", "feat.b")] },
        "feat.b": {
          gives: [
            {
              ...filled("g", "feat.gift", ["feat.e"]),
              when: without("feat.a"),
            },
          ],
        },
        "feat.c": { gives: [grantFixed("a", "feat.a")] },
        "feat.d": {
          gives: [grantFixed("e", "feat.e", { ignorePrerequisites: true })],
        },
        "feat.e": {
          needs: {
            prerequisites: {
              term: { kind: "TERM_KIND_HAS_ENTITY", value: "feat.x" },
            },
          },
          repeatable: true,
          gives: [grantFixed("x", "feat.x"), grantFixed("g", "feat.gift")],
        },
        "feat.f": {
          gives: [
            {
              ...grantFixed("e", "feat.e", { ignorePrerequisites: true }),
              // The first run reaches this grant, and the final one doesn't.
              when: {
                any: {
                  items: [
                    { term: { kind: "TERM_KIND_HAS_ENTITY", value: "feat.a" } },
                    without("feat.e"),
                  ],
                },
              },
            },
          ],
        },
        "feat.x": {},
      },
      [grantFixed("c", "feat.c")],
      { two: ["feat.d", "feat.c", "feat.b", "feat.f"] },
    );
    expect(applied.filter((id) => id === "feat.e")).toHaveLength(2);
    expect(unmet).toEqual(["feat.a"]);
  });

  // In the first round `feat.y` is refused as a second lineage feat, so the granted `feat.p` fails, and so does the repeat
  // of it that the background's preset gives. Then `feat.y` trains alpha, and that repeat stands.
  it.each([
    {
      what: "a feat that needs it stands",
      needs: {
        prerequisites: {
          term: { kind: "TERM_KIND_HAS_ENTITY", value: "feat.p" },
        },
      },
      unmet: ["feat.z", "feat.p"],
    },
    {
      what: "a feat that needs its absence fails",
      needs: { prerequisites: without("feat.p") },
      unmet: ["feat.z", "feat.p", "feat.q"],
    },
  ])(
    "[BUILD-019] a repeat that failed counts once it stands: $what",
    ({ needs, unmet }) => {
      const r = granting(
        {
          "feat.z": { needs: UNMET, lineage: true },
          "feat.y": { lineage: true, gives: [TRAINS_ALPHA] },
          "feat.p": {
            needs: NEEDS_ALPHA,
            gives: [filled("g", "feat.once", ["feat.x"])],
          },
          "feat.x": { gives: [grantFixed("g", "feat.p")] },
          "feat.q": { needs },
        },
        [
          grantFixed("g0", "feat.z"),
          grantFixed("g1", "feat.y"),
          grantFixed("g2", "feat.p"),
          filled("g3", "feat.once", ["feat.x"]),
          grantFixed("g4", "feat.q"),
        ],
      );
      expect(r.applied).toEqual([
        "feat.once",
        "feat.p",
        "feat.q",
        "feat.x",
        "feat.y",
      ]);
      expect(new Set(r.unmet)).toEqual(new Set(unmet));
    },
  );

  it.each([
    { how: "a pick", second: filled("g", "feat.gift", ["feat.e"]) },
    { how: "a fixed grant", second: grantFixed("v", "feat.e") },
  ])(
    "[BUILD-019] $how that only the final run reaches fails beside a waived grant of its feat that meets its prerequisite",
    ({ second }) => {
      const { applied, unmet } = granting(
        {
          "feat.a": { needs: UNMET, gives: [grantFixed("b", "feat.b")] },
          "feat.b": {
            gives: [
              grantFixed("w", "feat.e", { ignorePrerequisites: true }),
              second,
            ].map((g) => ({ ...g, when: without("feat.a") })),
          },
          "feat.c": { gives: [grantFixed("a", "feat.a")] },
          "feat.e": {
            needs: NEEDS_ALPHA,
            repeatable: true,
            gives: [TRAINS_ALPHA],
          },
        },
        [grantFixed("c", "feat.c")],
        { two: ["feat.c", "feat.b"] },
      );
      expect(applied.filter((id) => id === "feat.e")).toEqual(["feat.e"]);
      expect(unmet).toEqual(["feat.a", "feat.e"]);
    },
  );

  /**
   * While `feat.a` counts, `feat.s` grants the `feat.p` that stands, and the copy under `feat.h` is a repeat in a
   * cycle. In the final run the lineage feat `feat.b` keeps out `feat.s`, so that copy stands.
   */
  const STANDS_LATE: Record<string, Made> = {
    "feat.a": { needs: UNMET, gives: [grantFixed("b", "feat.b")] },
    "feat.b": { lineage: true },
    "feat.c": { gives: [grantFixed("a", "feat.a")] },
    "feat.h": { gives: [filled("g", "feat.once", ["feat.x"])] },
    "feat.s": { lineage: true, gives: [grantFixed("p", "feat.p")] },
    "feat.x": { gives: [grantFixed("g", "feat.p")] },
  };
  const LATE_PICKS = ["feat.c", "feat.b", "feat.s", "feat.h"];
  const LATE_OPTION = "background.fixture/two@1>feat.once/pick@1>feat.o/o";

  it.each([
    {
      what: "a false prerequisite fails",
      needs: { prerequisites: without("feat.c") },
      failed: true,
    },
    {
      what: "an uncheckable prerequisite is unverified",
      needs: { prerequisites: UNSETTLED },
      failed: false,
    },
  ])(
    "[BUILD-019] a repeat that stands only in the final run is judged there: $what",
    ({ needs, failed }) => {
      const { marks, unmet } = granting(
        {
          ...STANDS_LATE,
          "feat.p": { needs, gives: [filled("g", "feat.once", ["feat.x"])] },
        },
        [grantFixed("c", "feat.c")],
        { two: LATE_PICKS },
      );
      expect(unmet.includes("feat.p")).toBe(failed);
      expect(marks("feat.p")).toEqual([!failed]);
    },
  );

  it("[BUILD-019] an option pick that opens only in the final run is judged there", () => {
    const { b } = granting(
      {
        ...STANDS_LATE,
        "feat.b": {
          gives: [TRAINS_ALPHA, grantFixed("l", "feat.l")].map((g) => ({
            ...g,
            when: without("feat.a"),
          })),
        },
        "feat.l": { lineage: true },
        "feat.o": {
          gives: [
            {
              id: "o",
              activation: "ACTIVATION_PASSIVE",
              choiceSet: {
                id: "o",
                count: { constant: 1 },
                optionList: {
                  options: [
                    { id: "one", label: "One", when: isTrained("beta") },
                  ],
                },
              },
            },
          ],
        },
        "feat.p": {
          needs: NEEDS_ALPHA,
          gives: [
            filled("g", "feat.once", ["feat.x"]),
            grantFixed("o", "feat.o"),
          ],
        },
        "feat.s": {
          lineage: true,
          gives: [grantFixed("p", "feat.p", { ignorePrerequisites: true })],
        },
      },
      [grantFixed("c", "feat.c")],
      {
        two: LATE_PICKS,
        options: { [LATE_OPTION]: "one" },
      },
    );
    expect(b.problems.filter((p) => p.kind === "illegal-pick")).toMatchObject([
      { key: `${LATE_OPTION}@1` },
    ]);
  });

  // `feat.p` first fails as a repeat in a cycle and then stands; `feat.q` is there only without `feat.a`.
  it("[BUILD-019] a feat that only the final run has counts a repeat that failed and stands there", () => {
    const { applied, unmet } = granting(
      {
        "feat.a": { needs: UNMET, gives: [grantFixed("b", "feat.b")] },
        "feat.b": {
          gives: [{ ...grantFixed("q", "feat.q"), when: without("feat.a") }],
        },
        "feat.c": { gives: [grantFixed("a", "feat.a")] },
        "feat.p": {
          needs: NEEDS_ALPHA,
          gives: [filled("g", "feat.once", ["feat.x"])],
        },
        "feat.q": {
          needs: {
            prerequisites: {
              term: { kind: "TERM_KIND_HAS_ENTITY", value: "feat.p" },
            },
          },
        },
        "feat.x": { gives: [grantFixed("g", "feat.p")] },
        "feat.y": { lineage: true, gives: [TRAINS_ALPHA] },
        "feat.z": { needs: UNMET, lineage: true },
      },
      [
        grantFixed("g0", "feat.z"),
        grantFixed("g1", "feat.y"),
        grantFixed("g2", "feat.p"),
        filled("g3", "feat.once", ["feat.x"]),
        grantFixed("c", "feat.c"),
      ],
      { two: ["feat.c", "feat.b"] },
    );
    expect(applied).toContain("feat.q");
    expect(unmet).not.toContain("feat.q");
  });

  it("[BUILD-019] a pick of a repeatable feat left out of the final run is prerequisite-not-met though the feat stands", () => {
    const { b } = granting(
      {
        "feat.a": { needs: NEEDS_ALPHA, gives: [grantFixed("b", "feat.b")] },
        "feat.b": {
          gives: [
            {
              ...filled("g", "feat.gift", ["feat.e"]),
              when: without("feat.a"),
            },
          ],
        },
        "feat.c": { gives: [grantFixed("a", "feat.a")] },
        "feat.d": {
          gives: [grantFixed("e", "feat.e", { ignorePrerequisites: true })],
        },
        "feat.e": {
          needs: UNMET,
          repeatable: true,
          gives: [grantFixed("g", "feat.gift")],
        },
      },
      [grantFixed("c", "feat.c")],
      { two: ["feat.d", "feat.c", "feat.b", "feat.e"] },
    );
    const kinds = b.problems
      .filter((p) => p.entityId === "feat.e")
      .map((p) => p.kind);
    expect(kinds).toEqual(["prerequisite-not-met", "prerequisite-not-met"]);
  });

  // `feat.d` alone gives the `feat.b` that it needs, so it fails and the pick of `feat.b` is no longer a repeat.
  it("[BUILD-019] a repeat that nothing but a failed feat's own grant holds up fails with it", () => {
    const { applied, unmet } = granting(
      {
        "feat.a": {},
        "feat.b": {
          needs: { prerequisites: HAS_A },
          gives: [grantFixed("b", "feat.b")],
        },
        "feat.d": {
          needs: {
            prerequisites: {
              term: { kind: "TERM_KIND_HAS_ENTITY", value: "feat.b" },
            },
          },
          gives: [grantFixed("b", "feat.b", { ignorePrerequisites: true })],
        },
      },
      [],
      { two: ["feat.d", "feat.b"] },
    );
    expect(applied).toEqual([]);
    expect(unmet).toEqual(["feat.d", "feat.b"]);
  });

  it("[BUILD-019] the problem of a preset's pick has the pick's index", () => {
    const { b } = granting({ "feat.ok": {}, "feat.z": { needs: UNMET } }, [
      filled("g", "feat.once", ["feat.ok", "feat.z"]),
    ]);
    expect(b.problems).toMatchObject([
      {
        kind: "prerequisite-not-met",
        key: "feat.once/pick@1",
        pick: 1,
        entityId: "feat.z",
      },
    ]);
  });

  it("[BUILD-019] a preset's feat whose choice has another key without the feat is unverified", () => {
    const { marks } = granting(
      {
        "feat.b": { needs: TEXT_ONLY, gives: [grantFixed("g", "feat.gift")] },
      },
      [grantFixed("g0", "feat.b"), filled("g1", "feat.gift", ["feat.b"])],
    );
    expect(marks("feat.b").length).toBeGreaterThan(0);
    expect(marks("feat.b")).not.toContain(false);
  });

  it.each([
    {
      what: "an option with a situational condition",
      choice: [
        {
          id: "pick",
          activation: "ACTIVATION_PASSIVE",
          choiceSet: {
            id: "pick",
            count: { constant: 1 },
            optionList: {
              options: [
                {
                  id: "one",
                  label: "One",
                  when: {
                    term: { kind: "TERM_KIND_TOGGLE_ACTIVE", value: "x" },
                  },
                },
              ],
            },
          },
        },
      ],
      pick: { option: "one" },
      read: { kind: "TERM_KIND_CHOICE_OPTION", value: "one" },
    },
    {
      what: "a feat with an uncheckable prerequisite",
      choice: [some("pick", 1), grantPicks("give", "pick")],
      pick: { entityId: "feat.t" },
      read: { kind: "TERM_KIND_CHOICE_EQUALS", value: "feat.t" },
    },
  ])(
    "[BUILD-049] what reads a preset's pick of $what is unverified",
    ({ choice, pick, read }) => {
      const { b } = granting(
        {
          "feat.o": {
            gives: [
              ...choice,
              modifier("mark", "AC", 1, {
                when: { term: { ...read, choiceId: "pick" } },
              }),
            ],
          },
          "feat.t": { needs: TEXT_ONLY },
        },
        [
          grantFixed("g0", "feat.o", {
            presets: [{ choiceId: "pick", picks: { picks: [pick] } }],
          }),
        ],
      );
      expect(
        stat(b, "ac").modifiers.filter((m) => m.effectId === "mark"),
      ).toMatchObject([{ source: "feat.o", unverified: true }]);
    },
  );

  it("[BUILD-019] a preset copied from a choice loses the pick that fails there, and no other", () => {
    const { b, applied } = granting(
      { "feat.a": {}, "feat.b": { needs: UNMET } },
      [
        grantFixed("g0", "feat.once", {
          presets: [{ choiceId: "pick", fromChoice: "two" }],
        }),
      ],
      { two: ["feat.a", "feat.b"] },
    );
    expect(new Set(applied)).toEqual(new Set(["feat.a", "feat.once"]));
    expect(
      b.problems.filter((p) => p.kind === "prerequisite-not-met"),
    ).toMatchObject([
      { key: "background.fixture/two@1", pick: 1, entityId: "feat.b" },
    ]);
  });

  it("[BUILD-019] a preset's pick isn't refused for another preset's pick under the same key", () => {
    const { applied, unmet } = granting(
      {
        "feat.z": {
          needs: UNMET,
          gives: [filled("g", "feat.gift", ["feat.other"])],
        },
        "feat.other": { needs: UNMET },
        "feat.extra": {},
      },
      [grantFixed("g0", "feat.z"), filled("g1", "feat.gift", ["feat.extra"])],
    );
    expect(applied).toEqual(["feat.extra", "feat.gift"]);
    expect(unmet).toEqual(["feat.z"]);
  });

  it("[BUILD-019] what a preset's pick grants isn't refused for what another preset's pick under the same key grants", () => {
    const { applied, unmet } = granting(
      {
        "feat.z": {
          needs: UNMET,
          gives: [filled("g", "feat.gift", ["feat.p"])],
        },
        "feat.p": { gives: [grantFixed("g", "feat.c")] },
        "feat.c": { needs: UNMET },
        "feat.q": { gives: [grantFixed("g", "feat.d")] },
        "feat.d": {},
      },
      [grantFixed("g0", "feat.z"), filled("g1", "feat.gift", ["feat.q"])],
    );
    expect(applied).toEqual(["feat.d", "feat.gift", "feat.q"]);
    expect(unmet).toEqual(["feat.z"]);
  });

  it("[BUILD-019] a grant of a failed feat that a drop makes good counts for the feats that need it", () => {
    const { applied, unmet } = granting(
      {
        "feat.z": { needs: UNMET, lineage: true },
        // Applies once feat.z is gone, and only then alpha is trained.
        "feat.y": {
          gives: [
            TRAINS_ALPHA,
            grantFixed("b", "feat.b"),
            grantFixed("c", "feat.c"),
          ],
          lineage: true,
        },
        "feat.b": { needs: NEEDS_ALPHA },
        "feat.c": {
          needs: {
            prerequisites: {
              term: { kind: "TERM_KIND_HAS_ENTITY", value: "feat.b" },
            },
          },
        },
      },
      [
        grantFixed("g0", "feat.z"),
        grantFixed("g1", "feat.b"),
        grantFixed("g2", "feat.y"),
      ],
    );
    expect(applied).toEqual(["feat.b", "feat.c", "feat.y"]);
    expect(new Set(unmet)).toEqual(new Set(["feat.b", "feat.z"]));
  });

  it("[BUILD-019] what only a failed feat gives doesn't stand once the feat is dropped, though other feats could grant it anew", () => {
    const { b, applied, unmet } = granting(
      {
        "feat.failed": { needs: UNMET, gives: [grantFixed("t", "feat.train")] },
        "feat.train": {
          needs: {
            prerequisites: {
              term: { kind: "TERM_KIND_HAS_ENTITY", value: "feat.failed" },
            },
          },
          gives: [TRAINS_ALPHA, grantFixed("f", "feat.failed")],
        },
        "feat.trained": { needs: NEEDS_ALPHA },
      },
      [grantFixed("g0", "feat.failed")],
      { two: ["feat.train", "feat.failed"], feats: ["feat.trained"] },
    );
    expect(applied).toEqual([]);
    expect(new Set(unmet)).toEqual(
      new Set(["feat.failed", "feat.train", "feat.trained"]),
    );
    expect(b.problems).toHaveLength(unmet.length);
  });

  it("[BUILD-019] a pick refused as the duplicate of a grant that falls with a failed feat applies", () => {
    const { b, applied, unmet } = granting(
      {
        "feat.failed": {
          needs: UNMET,
          gives: [filled("g", "feat.once", ["feat.between"])],
        },
        "feat.first": { gives: [filled("g", "feat.once", ["feat.failed"])] },
        "feat.between": { gives: [grantFixed("p", "feat.picked")] },
        "feat.picked": { gives: [grantFixed("f", "feat.failed")] },
      },
      [],
      { two: ["feat.failed", "feat.picked"], feats: ["feat.first"] },
    );
    expect(applied).toEqual(["feat.first", "feat.once", "feat.picked"]);
    expect(new Set(unmet)).toEqual(new Set(["feat.failed"]));
    expect(b.problems).toHaveLength(unmet.length);
  });

  it("[BUILD-019] a pick refused as the duplicate of what a dropped feat's grant gives applies", () => {
    const { b, applied, unmet } = granting(
      {
        "feat.a": { needs: UNMET, gives: [grantFixed("b", "feat.b")] },
        "feat.b": { gives: [grantFixed("c", "feat.c")] },
        "feat.c": {},
      },
      [grantFixed("g0", "feat.a")],
      { two: ["feat.a", "feat.c"] },
    );
    expect(applied).toEqual(["feat.c"]);
    expect(new Set(unmet)).toEqual(new Set(["feat.a"]));
    expect(b.problems).toHaveLength(unmet.length);
  });

  it("[BUILD-017] [BUILD-019] a pick that the final state leaves out beside a grant of its feat is one duplicate", () => {
    const { b, applied } = granting(
      {
        "feat.a": {
          gives: [grantFixed("d", "feat.d", { ignorePrerequisites: true })],
        },
        "feat.b": { lineage: true },
        "feat.d": {
          needs: UNMET,
          lineage: true,
          gives: [grantFixed("d", "feat.d")],
        },
      },
      [filled("g", "feat.gift", ["feat.a"])],
      { two: ["feat.b", "feat.d"] },
    );
    expect(applied).toEqual(["feat.a", "feat.d", "feat.gift"]);
    expect(
      b.problems.filter((p) => p.key === "background.fixture/two@1"),
    ).toMatchObject([
      { kind: "lineage-limit", pick: 0, entityId: "feat.b" },
      { kind: "duplicate-feat", pick: 1, entityId: "feat.d" },
    ]);
  });

  it("[BUILD-017] [BUILD-019] a repeatable feat's failed pick beside a grant of it that stands is no duplicate", () => {
    const { b, applied } = granting(
      {
        "feat.a": { needs: NEEDS_ALPHA, gives: [grantFixed("b", "feat.b")] },
        "feat.b": {
          gives: [
            {
              ...filled("g", "feat.gift", ["feat.e"]),
              when: without("feat.a"),
            },
          ],
        },
        "feat.c": { gives: [grantFixed("a", "feat.a")] },
        "feat.e": { needs: UNMET, repeatable: true },
      },
      [
        grantFixed("c", "feat.c"),
        grantFixed("e", "feat.e", { ignorePrerequisites: true }),
      ],
      { two: ["feat.c", "feat.b", "feat.e"] },
    );
    expect(applied).toEqual(["feat.b", "feat.c", "feat.e", "feat.gift"]);
    expect(b.problems.filter((p) => p.entityId === "feat.e")).toMatchObject([
      { kind: "prerequisite-not-met", key: "background.fixture/two@1" },
      {
        kind: "prerequisite-not-met",
        key: "background.fixture/two@1>feat.gift/pick@1",
      },
    ]);
  });

  it("[BUILD-019] a pick that the final state leaves out has the problem of its feat's prerequisite once", () => {
    const { b, applied } = granting(
      {
        "feat.a": {
          needs: {
            prerequisites: {
              term: { kind: "TERM_KIND_HAS_ENTITY", value: "feat.g" },
            },
          },
          gives: [TRAINS_ALPHA],
        },
        "feat.e": { needs: NEEDS_ALPHA, lineage: true },
        "feat.f": {
          gives: [grantFixed("e", "feat.e"), grantFixed("g", "feat.g")],
        },
        "feat.g": { lineage: true, gives: [grantFixed("a", "feat.a")] },
      },
      [filled("o", "feat.once", ["feat.f"])],
      { two: ["feat.a", "feat.e"] },
    );
    expect(applied).not.toContain("feat.e");
    expect(
      b.problems.filter(
        (p) => p.key === "background.fixture/two@1" && p.pick === 1,
      ),
    ).toMatchObject([{ kind: "prerequisite-not-met", entityId: "feat.e" }]);
  });

  describe("what the final state leaves out gives nothing in the second walk either", () => {
    /** The character whose `feat.a` alone would meet its own prerequisite, with the AC line on `lines`. */
    const looped = (lines: string, gives: readonly JsonObject[]) =>
      play(
        [
          skill("alpha", "ATTRIBUTE_WISDOM"),
          feat("feat.gift", "GENERAL", {}, [
            some("pick", 3),
            grantPicks("give", "pick"),
          ]),
          ...Object.entries<{
            readonly needs?: JsonObject;
            readonly gives?: readonly JsonObject[];
            readonly lineage?: true;
          }>({
            "feat.a": { needs: { prerequisites: HAS_A }, lineage: true },
            "feat.b": {
              needs: NEEDS_ALPHA,
              gives: [grantFixed("a", "feat.a"), ...gives],
            },
            "feat.d": { gives: [grantFixed("a", "feat.a")] },
            "feat.e": {
              needs: TEXT_ONLY,
              gives: [grantFixed("g", "feat.g"), ...gives],
            },
            "feat.f": {
              lineage: true,
              gives: [
                TRAINS_ALPHA,
                filled("gift", "feat.gift", ["feat.d", "feat.g"]),
              ],
            },
            "feat.g": { gives: [grantFixed("b", "feat.b")] },
            "feat.h": {},
          }).map(([id, m]) =>
            feat(
              id,
              "GENERAL",
              { ...m.needs },
              [
                ...(m.gives ?? []),
                ...(id === lines ? [modifier("line", "AC", 1)] : []),
              ],
              m.lineage ? LINEAGE : {},
            ),
          ),
        ],
        {
          background: [some("two", 2), grantPicks("give", "two")],
          choices: [
            {
              slot: "background.fixture/two",
              level: 1,
              picks: ["feat.f", "feat.e"],
            },
          ],
        },
      );
    const linesOf = (b: Build, source: string) =>
      stat(b, "ac").modifiers.filter((m) => m.source === source);

    it("[BUILD-019] [BUILD-045] [BUILD-049] a number that it and an unverified feat give is unverified", () => {
      const b = looped("feat.h", [grantFixed("h", "feat.h")]);
      expect(linesOf(b, "feat.h")).toMatchObject([
        { value: 1, unverified: true },
      ]);
      expect(stat(b, "ac")).toMatchObject({ total: 14, unverified: true });
    });

    it("[BUILD-019] [BUILD-045] [BUILD-049] a number that it alone would change is verified, without a line of it", () => {
      const b = looped("feat.b", []);
      expect(linesOf(b, "feat.b")).toEqual([]);
      expect(stat(b, "ac")).toMatchObject({ total: 13, unverified: false });
    });

    it("[BUILD-019] [BUILD-045] [BUILD-049] also where another source of its grantor stands in there", () => {
      const b = play(
        [
          feat("feat.a", "GENERAL", TEXT_ONLY, [grantFixed("f", "feat.f")]),
          feat("feat.d", "GENERAL", {}, [grantFixed("f", "feat.f")]),
          feat("feat.f", "GENERAL", {}, [grantFixed("e", "feat.e")]),
          feat(
            "feat.e",
            "GENERAL",
            {
              prerequisites: {
                term: { kind: "TERM_KIND_HAS_ENTITY", value: "feat.e" },
              },
            },
            [grantFixed("a", "feat.a"), modifier("line", "AC", 1)],
          ),
        ],
        {
          background: [some("two", 2), grantPicks("give", "two")],
          choices: [
            {
              slot: "background.fixture/two",
              level: 1,
              picks: ["feat.a", "feat.f"],
            },
          ],
          feats: ["feat.d"],
        },
      );
      expect(linesOf(b, "feat.e")).toEqual([]);
      expect(stat(b, "ac")).toMatchObject({ total: 13, unverified: false });
    });
  });

  it("[BUILD-019] a false prerequisite drops a feat whose choice key another preset fills without it", () => {
    const { applied, unmet } = granting(
      {
        "feat.a": { gives: [filled("g", "feat.once", ["feat.b"])] },
        "feat.b": {
          needs: UNMET,
          gives: [filled("g", "feat.once", ["feat.a"])],
        },
      },
      [],
      { two: ["feat.b", "feat.a"] },
    );
    expect(applied).toEqual(["feat.a", "feat.once"]);
    expect(new Set(unmet)).toEqual(new Set(["feat.b"]));
  });

  /**
   * The problems of the pick of option `one`, open to who has `feat.b`, and of the ancestry feat; the background grants
   * `feat.b` without the option.
   */
  function pickProblems(
    made: JsonObject,
    background: readonly JsonObject[],
    ancestryFeat = "feat.ancestral",
  ) {
    const { file, ruleset } = character(
      [skill("beta", "ATTRIBUTE_WISDOM"), made],
      {
        background: [
          {
            id: "style",
            activation: "ACTIVATION_PASSIVE",
            choiceSet: {
              id: "style",
              count: { constant: 1 },
              optionList: {
                options: [
                  {
                    id: "one",
                    label: "One",
                    when: {
                      term: { kind: "TERM_KIND_HAS_ENTITY", value: "feat.b" },
                    },
                  },
                ],
              },
            },
          },
          ...background,
          {
            ...grantFixed("g1", "feat.b"),
            when: {
              not: {
                term: {
                  kind: "TERM_KIND_CHOICE_OPTION",
                  choiceId: "style",
                  value: "one",
                },
              },
            },
          },
        ],
        choices: [
          {
            slot: "background.fixture/style",
            level: 1,
            picks: [{ option: "one" }],
          },
        ],
      },
    );
    const choices = file.choices.map((c) =>
      c.slot === "character/ancestry-feat-1"
        ? { ...c, picks: [ancestryFeat] }
        : c,
    );
    const { problems } = build({ ...file, choices }, ruleset);
    const at = (key: string) => problems.filter((p) => p.key === key);
    return {
      option: at("background.fixture/style@1"),
      slot: at("character/ancestry-feat-1@1"),
    };
  }

  it("[BUILD-019] an option whose condition only a failed feat meets falls, though the feat could be granted anew without it", () => {
    expect(
      pickProblems(feat("feat.b", "GENERAL", UNMET), [
        grantFixed("g0", "feat.b"),
      ]).option,
    ).toMatchObject([{ kind: "illegal-pick", pick: 0 }]);
  });

  it("[BUILD-019] a feat dropped for its slot's pool hasn't failed: a grant of it that comes without an option still meets the option's condition", () => {
    const outside = feat("feat.b", "ANCESTRY", {}, [], {
      traits: [{ name: "elsewhere" }],
    });
    expect(pickProblems(outside, [], "feat.b").option).toEqual([]);
  });

  it("[BUILD-019] a feat outside its slot's pool whose prerequisite is false too has failed, and its problem is the pool's", () => {
    const outside = feat("feat.b", "ANCESTRY", UNMET, [], {
      traits: [{ name: "elsewhere" }],
    });
    const { option, slot } = pickProblems(outside, [], "feat.b");
    expect(option).toMatchObject([{ kind: "illegal-pick", pick: 0 }]);
    expect(slot).toMatchObject([
      { kind: "illegal-pick", pick: 0, entityId: "feat.b" },
    ]);
  });

  const FAULTY = {
    prerequisites: {
      all: {
        items: [
          {
            compare: {
              lhs: {
                op: {
                  operator: "OPERATOR_DIV_FLOOR",
                  args: [{ constant: 1 }, { constant: 0 }],
                },
              },
              op: "COMPARE_OP_GE",
              rhs: { constant: 1 },
            },
          },
          isTrained("beta"),
        ],
      },
    },
  };
  it.each([
    {
      how: "granted twice",
      background: [grantFixed("g0", "feat.f"), grantFixed("g1", "feat.f")],
      picked: {},
    },
    { how: "picked", background: [], picked: { feats: ["feat.f"] } },
    {
      how: "picked by a preset",
      background: [filled("g0", "feat.once", ["feat.f"])],
      picked: {},
    },
  ])(
    "[BUILD-020] a dropped feat reports once that its prerequisite cannot be computed when $how, as a kept one does",
    ({ background, picked }) => {
      const faults = (trained: readonly JsonObject[]) => {
        const { b, applied } = granting(
          { "feat.f": { needs: FAULTY } },
          [...trained, ...background],
          picked,
        );
        return {
          stands: applied.includes("feat.f"),
          data: b.problems.filter(
            (p) => p.kind === "data" && p.message.includes("prerequisites"),
          ),
        };
      };
      const dropped = faults([]);
      const kept = faults([trainSkill("beta", "skill.beta")]);
      expect([dropped.stands, kept.stands]).toEqual([false, true]);
      expect(dropped.data).toEqual([
        {
          kind: "data",
          severity: "error",
          entityId: "feat.f",
          message:
            'The prerequisites of "feat.f" cannot be computed: "the expression divides by zero".',
        },
      ]);
      expect(kept.data).toEqual(dropped.data);
    },
  );

  it("[BUILD-020] a dropped option pick reports once that its condition cannot be computed", () => {
    const b = play([skill("beta", "ATTRIBUTE_WISDOM")], {
      background: [
        {
          id: "style",
          activation: "ACTIVATION_PASSIVE",
          choiceSet: {
            id: "style",
            count: { constant: 2 },
            optionList: {
              options: ["one", "two"].map((id) => ({
                id,
                label: id,
                when: FAULTY.prerequisites,
              })),
            },
          },
        },
      ],
      choices: [
        {
          slot: "background.fixture/style",
          level: 1,
          picks: [{ option: "one" }, { option: "two" }],
        },
      ],
    });
    expect(b.problems).toMatchObject([
      { kind: "data", entityId: "background.fixture" },
      { kind: "illegal-pick", key: "background.fixture/style@1", pick: 0 },
      { kind: "illegal-pick", key: "background.fixture/style@1", pick: 1 },
    ]);
    expect(b.problems[0]?.message).toBe(
      'The condition of an option of "background.fixture" cannot be computed: "the expression divides by zero".',
    );
  });

  const FREE = { ignorePrerequisites: true };
  it.each([
    [grantFixed("g0", "feat.a"), grantFixed("g1", "feat.a", FREE)],
    [grantFixed("g0", "feat.a", FREE), grantFixed("g1", "feat.a")],
  ])(
    "[BUILD-019] a feat granted twice, once with its prerequisite waived, stands once with only the data warning (%#)",
    (...background) => {
      const { b, applied } = granting(OWN_NEED, background);
      expect(applied).toEqual(["feat.a"]);
      expect(b.problems).toMatchObject([{ kind: "data", entityId: "feat.a" }]);
    },
  );

  it("[BUILD-019] a waived grant that a drop leaves without effect keeps the feat met", () => {
    const { b, applied, unmet } = granting(
      {
        ...OWN_NEED,
        "feat.z": { needs: UNMET, lineage: true },
        "feat.y": { gives: [grantFixed("a", "feat.a")], lineage: true },
      },
      [
        grantFixed("g0", "feat.z"),
        grantFixed("g1", "feat.y"),
        grantFixed("g2", "feat.a", FREE),
      ],
    );
    expect(applied).toEqual(["feat.a", "feat.y"]);
    expect(unmet).toEqual(["feat.z"]);
    expect(b.problems).toContainEqual(
      expect.objectContaining({ kind: "data", entityId: "feat.a" }),
    );
  });

  it("[BUILD-019] a waived grant that stands doesn't meet the prerequisite of another instance of its feat", () => {
    const { applied, unmet } = granting(
      { "feat.a": { ...OWN_NEED["feat.a"], repeatable: true } },
      [grantFixed("g0", "feat.a", FREE), grantFixed("g1", "feat.a")],
    );
    expect(applied).toEqual(["feat.a"]);
    expect(unmet).toEqual(["feat.a"]);
  });

  it.each([[["feat.a", "feat.b"]], [["feat.b", "feat.a"]]])(
    "[BUILD-019] two feats that hold each other up fall with the one whose prerequisite is false, picked as %j",
    (two) => {
      const { applied } = granting(
        {
          "feat.a": { needs: UNMET, gives: [grantFixed("b", "feat.b")] },
          "feat.b": {
            needs: { prerequisites: HAS_A },
            gives: [grantFixed("a", "feat.a")],
          },
        },
        [filled("g0", "feat.once", ["feat.b"])],
        { two },
      );
      expect(applied).toEqual(["feat.once"]);
    },
  );
});

describe("the replacement of a redundant Lore training", () => {
  const topic = (id: string, count = 1): JsonObject => ({
    id,
    activation: "ACTIVATION_PASSIVE",
    choiceSet: {
      id,
      count: { constant: count },
      explicit: { ids: ["skill.lore"] },
      allowLoreTopic: true,
    },
  });
  const grant = trainSkill(
    "train",
    "skill.lore",
    "ON_REDUNDANT_CHOOSE_ANY_SKILL",
  );
  const first = topic("first");
  const second = topic("second");
  const PICKS = ["skill.finesse", { lore: "Sailing" }];
  const lore = (...topics: string[]) => topics.map((t) => ({ lore: t }));
  /**
   * The heritage trains the topics `known` for good and `skill.passing` for a time. The background's grant `train`
   * trains Mining, the pick of the first of `choices`, and Baking, that of the second. Its replacement slot and the
   * additional skills hold the same picks.
   */
  const replaced = (
    train: JsonObject,
    choices: readonly JsonObject[],
    ...known: string[]
  ) => {
    const effects = (e: JsonObject, ...added: JsonObject[]): JsonObject => ({
      ...e,
      effects: [...(e["effects"] as JsonObject[]), ...added],
    });
    const entities = [
      ...starterEntities().map((e) =>
        e["id"] === "heritage.fixture"
          ? effects(
              e,
              topic("known", known.length),
              trainSkill("knows", "skill.lore"),
              temporarily(trainSkill("passing", "skill.passing")),
            )
          : e["id"] === "background.fixture"
            ? effects(e, ...choices, train)
            : e,
      ),
      skill("passing", "ATTRIBUTE_WISDOM"),
      feat("feat.spare", "GENERAL", {}, [trainSkill("train", "skill.finesse")]),
    ];
    const opensSlot =
      (train["grantProficiency"] as JsonObject)["redundantGrant"] === undefined;
    const { ruleset, file } = starter(
      [
        ...starterChoices().map((c) =>
          c.slot === "character/additional-skills" ? { ...c, picks: PICKS } : c,
        ),
        { slot: "heritage.fixture/known", level: 1, picks: lore(...known) },
        ...choices.map((c, i) => ({
          slot: `background.fixture/${c["id"] as string}`,
          level: 1,
          picks: lore(i === 0 ? "Mining" : "Baking"),
        })),
        ...(opensSlot
          ? [
              {
                slot: "background.fixture/train",
                level: 1,
                picks: PICKS.slice(0, known.length),
              },
            ]
          : []),
      ],
      entities,
    );
    const b = build(file, ruleset);
    const held = (key: string) => b.choices.find((c) => c.key === key);
    const slot = held("background.fixture/train@1");
    return {
      problems: b.problems.map((p) => p.kind),
      replacement: slot?.picks,
      additional: held("character/additional-skills@1")?.picks,
      takesPassing: slot?.options.includes("skill.passing"),
    };
  };
  const permanent = {
    problems: ["illegal-pick"],
    replacement: ["skill.finesse"],
    additional: [{ lore: "Sailing" }],
    takesPassing: true,
  };
  const temporary = {
    problems: ["illegal-pick"],
    replacement: [],
    additional: PICKS,
    takesPassing: false,
  };

  it.each([
    ["neither is", grant, first, permanent],
    ["only the choice is", grant, temporarily(first), temporary],
    ["only the grant is", temporarily(grant), first, temporary],
    ["both are", temporarily(grant), temporarily(first), temporary],
  ])(
    "[BUILD-058] is temporary when the grant or the topic's choice is: %s",
    (_, train, choice, expected) => {
      expect(replaced(train, [choice], "Mining")).toEqual(expected);
    },
  );

  it.each([
    ["first", temporarily(first), second],
    ["second", first, temporarily(second)],
  ])(
    "[BUILD-058] is temporary as a whole when one of the redundant topics is, the %s",
    (_, a, b) => {
      expect(replaced(grant, [a, b], "Mining", "Baking")).toEqual({
        ...temporary,
        problems: ["illegal-pick", "illegal-pick"],
      });
    },
  );

  // The feat in place of the training trains the first of the additional skills, which stays legal beside a temporary one.
  it.each([
    ["nothing is", [first], ["illegal-pick"], [{ lore: "Sailing" }]],
    [
      "only the choice of another topic is",
      [first, temporarily(second)],
      ["illegal-pick"],
      [{ lore: "Sailing" }],
    ],
    ["the choice is", [temporarily(first)], [], PICKS],
  ])(
    "[BUILD-058] the entity in its place is temporary only when the redundant topic's choice is: %s",
    (_, choices, problems, additional) => {
      const train = {
        ...grant,
        grantProficiency: {
          ...(grant["grantProficiency"] as JsonObject),
          onRedundant: "ON_REDUNDANT_GRANT_ENTITY",
          redundantGrant: { entityId: "feat.spare" },
        },
      };
      expect(replaced(train, choices, "Mining")).toMatchObject({
        problems,
        additional,
      });
    },
  );

  it("[BUILD-058] is permanent when only a topic that isn't redundant is temporary", () => {
    expect(replaced(grant, [first, temporarily(second)], "Mining")).toEqual(
      permanent,
    );
  });
});
