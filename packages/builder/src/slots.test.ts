import type { JsonObject } from "@bufbuild/protobuf";
import { describe, expect, it } from "vitest";
import { entity, progression, skill } from "../test/fixtures/index.ts";
import { checkPicks } from "./legality.ts";
import {
  entityDataProblems,
  entitySlotProblems,
  openCharacterSlots,
  openSlotsFor,
} from "./slots.ts";
import { mirror } from "../test/fixtures/training.ts";
import { type StateInput, testState } from "./slots.testing.ts";
import type { OpenChoice, Pick } from "./types.ts";
import { worship } from "./worship.ts";

const PASSIVE = "ACTIVATION_PASSIVE";
const text = (markdown: string): JsonObject => ({
  origin: "TEXT_ORIGIN_ORIGINAL",
  markdown,
});

/** The entities most slot tests share: invented skills, ancestries, heritages, deities and a philosophy. */
function common(): JsonObject[] {
  return [
    progression(),
    skill("brawn", "ATTRIBUTE_STRENGTH"),
    skill("finesse", "ATTRIBUTE_DEXTERITY"),
    skill("insight", "ATTRIBUTE_WISDOM"),
    entity("skill.lore", {
      skill: { attribute: "ATTRIBUTE_INTELLIGENCE", isLoreTemplate: true },
    }),
    entity("ancestry.fixture", {
      ancestry: { hp: 8, featTraits: ["fixture"] },
      effects: [
        {
          id: "boosts",
          activation: PASSIVE,
          attributeBoosts: {
            fixed: ["ATTRIBUTE_STRENGTH"],
            chooseOneOf: [
              { attributes: ["ATTRIBUTE_DEXTERITY", "ATTRIBUTE_WISDOM"] },
              {
                attributes: [
                  "ATTRIBUTE_CONSTITUTION",
                  "ATTRIBUTE_INTELLIGENCE",
                ],
              },
            ],
            freeCount: 1,
            flaws: ["ATTRIBUTE_CHARISMA"],
          },
        },
      ],
    }),
    entity("ancestry.other", { ancestry: { hp: 6 } }),
    entity("heritage.fixture", {
      heritage: { ancestryId: "ancestry.fixture" },
    }),
    entity("heritage.other", { heritage: { ancestryId: "ancestry.other" } }),
    entity("heritage.versatile", { heritage: { featTraits: ["versatile"] } }),
    entity("background.fixture", { background: {} }),
    entity("class.fixture", {
      class: {
        classTrait: "fixture",
        hpPerLevel: 10,
        additionalSkills: { constant: 2 },
      },
    }),
    entity("deity.alpha", {
      deity: {
        divineAttributes: ["ATTRIBUTE_STRENGTH", "ATTRIBUTE_WISDOM"],
        divineSkillIds: ["skill.brawn"],
        sanctification: "SANCTIFICATION_MUST_HOLY",
        edicts: [text("Made-up edict of alpha.")],
        anathema: [text("Made-up anathema of alpha.")],
      },
    }),
    entity("deity.beta", {
      deity: {
        divineAttributes: ["ATTRIBUTE_DEXTERITY", "ATTRIBUTE_CHARISMA"],
        divineSkillIds: ["skill.finesse", "skill.insight"],
        sanctification: "SANCTIFICATION_CAN_UNHOLY",
        edicts: [text("Made-up edict of beta.")],
        anathema: [],
      },
    }),
    entity("deity.gamma", {
      deity: {
        divineAttributes: ["ATTRIBUTE_INTELLIGENCE", "ATTRIBUTE_CHARISMA"],
        divineSkillIds: ["skill.insight"],
        sanctification: "SANCTIFICATION_NONE",
      },
    }),
    entity("philosophy.calm", {
      philosophy: {
        edicts: [text("Made-up edict of calm.")],
        anathema: [text("Made-up anathema of calm.")],
      },
    }),
  ];
}

const state = (input: Partial<StateInput> & { extra?: JsonObject[] } = {}) =>
  testState({
    ...input,
    entities: [...common(), ...(input.extra ?? []), ...(input.entities ?? [])],
  });

const byKey = (
  choices: readonly OpenChoice[],
  key: string,
): OpenChoice | undefined => choices.find((c) => c.key === key);

function must<T>(value: T | undefined): T {
  expect(value).toBeDefined();
  return value as T;
}

/** A feat that reads the deity through a divine-skill grant (Disciple-style), granted at order 5. */
const deityReader = entity("feat.devout", {
  feat: { level: 1, category: "FEAT_CATEGORY_GENERAL" },
  effects: [
    {
      id: "divine-skill",
      activation: PASSIVE,
      grantProficiency: {
        selector: { target: "SELECTOR_TARGET_SKILL" },
        rank: "PROFICIENCY_RANK_TRAINED",
        onRedundant: "ON_REDUNDANT_NONE",
        deityDivineSkill: true,
      },
    },
  ],
});

/** A feat whose only deity read is a sanctification grant. */
const sanctifier = entity("feat.sanctified", {
  feat: { level: 1, category: "FEAT_CATEGORY_CLASS" },
  effects: [{ id: "sanctify", activation: PASSIVE, grantSanctification: {} }],
});

describe("root slots", () => {
  it("[BUILD-004] a new character has ancestry, heritage, background and class open, one entity each, incomplete", () => {
    const choices = openCharacterSlots(state());
    for (const [name, options] of [
      ["ancestry", ["ancestry.fixture", "ancestry.other"]],
      ["heritage", ["heritage.versatile"]],
      ["background", ["background.fixture"]],
      ["class", ["class.fixture"]],
    ] as const) {
      expect(byKey(choices, `character/${name}@1`)).toEqual({
        key: `character/${name}@1`,
        slot: `character/${name}`,
        level: 1,
        grantor: "character",
        kind: "entity",
        count: 1,
        optional: false,
        options,
        freeLore: false,
        loreTopics: [],
        picks: [],
        complete: false,
      });
    }
  });

  it("[BUILD-004] a heritage of the picked ancestry or a versatile one is legal; another ancestry's is illegal-pick", () => {
    const s = state({
      picks: { "character/ancestry@1": ["ancestry.fixture"] },
    });
    const heritage = must(byKey(openCharacterSlots(s), "character/heritage@1"));
    expect(heritage.options).toEqual([
      "heritage.fixture",
      "heritage.versatile",
    ]);
    expect(checkPicks(heritage, ["heritage.versatile"], s)).toEqual({
      legal: ["heritage.versatile"],
      problems: [],
    });
    expect(checkPicks(heritage, ["heritage.other"], s)).toEqual({
      legal: [],
      problems: [
        {
          kind: "illegal-pick",
          severity: "error",
          key: "character/heritage@1",
          pick: 0,
          entityId: "heritage.other",
          message:
            'Pick "heritage.other" is not legal in slot "character/heritage": it belongs to another ancestry.',
        },
      ],
    });
  });
});

describe("worship, patron deity and divine skill", () => {
  it("[BUILD-005] worship is optional when nothing reads the deity, and takes several deities and philosophies", () => {
    const s = state({
      picks: {
        "character/deity@1": ["deity.alpha", "philosophy.calm", "deity.beta"],
      },
    });
    const deity = must(byKey(openCharacterSlots(s), "character/deity@1"));
    expect(deity).toMatchObject({
      kind: "entity",
      optional: true,
      complete: true,
    });
    expect(deity.count).toBeUndefined();
    expect(deity.options).toEqual([
      "deity.alpha",
      "deity.beta",
      "deity.gamma",
      "philosophy.calm",
    ]);
    expect(
      checkPicks(deity, ["deity.alpha", "philosophy.calm", "deity.beta"], s)
        .problems,
    ).toEqual([]);
    expect(
      must(byKey(openCharacterSlots(state()), "character/deity@1")).complete,
    ).toBe(true);
  });

  it("[BUILD-005] a repeated worship entry is illegal-pick", () => {
    const s = state();
    const deity = must(byKey(openCharacterSlots(s), "character/deity@1"));
    expect(checkPicks(deity, ["deity.alpha", "deity.alpha"], s)).toEqual({
      legal: ["deity.alpha"],
      problems: [
        {
          kind: "illegal-pick",
          severity: "error",
          key: "character/deity@1",
          pick: 1,
          entityId: "deity.alpha",
          message: 'Pick "deity.alpha" is repeated in slot "character/deity".',
        },
      ],
    });
  });

  it("[BUILD-005] a deity read with only philosophies worshipped leaves worship required and incomplete (RULING-024)", () => {
    const granted = { "feat.devout": { grantor: "character", order: 5 } };
    const onlyPhilosophy = state({
      extra: [deityReader],
      granted,
      picks: { "character/deity@1": ["philosophy.calm"] },
    });
    expect(
      must(byKey(openCharacterSlots(onlyPhilosophy), "character/deity@1")),
    ).toMatchObject({
      optional: false,
      complete: false,
    });
    const withDeity = state({
      extra: [deityReader],
      granted,
      picks: { "character/deity@1": ["philosophy.calm", "deity.alpha"] },
    });
    expect(
      must(byKey(openCharacterSlots(withDeity), "character/deity@1")),
    ).toMatchObject({
      optional: false,
      complete: true,
    });
  });

  it("[BUILD-006] with one worshipped deity there is no patron slot and that deity is the patron", () => {
    const s = state({
      picks: { "character/deity@1": ["philosophy.calm", "deity.alpha"] },
    });
    expect(
      byKey(openCharacterSlots(s), "character/patron-deity@1"),
    ).toBeUndefined();
    expect(worship(s).patron?.id).toBe("deity.alpha");
  });

  it("[BUILD-006] with two worshipped deities the patron slot offers exactly them, and the patron drives every deity read", () => {
    const picks: Record<string, Pick[]> = {
      "character/deity@1": ["deity.beta", "philosophy.calm", "deity.alpha"],
    };
    const granted = {
      "feat.devout": { grantor: "character", order: 5 },
      "feat.sanctified": { grantor: "character", order: 6 },
    };
    const open = state({ extra: [deityReader, sanctifier], granted, picks });
    const patron = must(
      byKey(openCharacterSlots(open), "character/patron-deity@1"),
    );
    expect(patron).toMatchObject({
      count: 1,
      options: ["deity.alpha", "deity.beta"],
      optional: false,
      complete: false,
    });
    expect(worship(open).patron).toBeUndefined();
    expect(openSlotsFor("feat.sanctified", open)).toEqual([]);

    const alpha = state({
      extra: [deityReader, sanctifier],
      granted,
      picks: { ...picks, "character/patron-deity@1": ["deity.alpha"] },
    });
    expect(worship(alpha).patron?.id).toBe("deity.alpha");
    expect(
      byKey(openCharacterSlots(alpha), "character/divine-skill@1"),
    ).toBeUndefined();
    expect(
      openSlotsFor("feat.sanctified", alpha).map((c) => c.options),
    ).toEqual([[{ option: "holy" }]]);

    const beta = state({
      extra: [deityReader, sanctifier],
      granted,
      picks: { ...picks, "character/patron-deity@1": ["deity.beta"] },
    });
    expect(
      must(byKey(openCharacterSlots(beta), "character/divine-skill@1")).options,
    ).toEqual(["skill.finesse", "skill.insight"]);
    expect(openSlotsFor("feat.sanctified", beta).map((c) => c.options)).toEqual(
      [[{ option: "unholy" }, { option: "none" }]],
    );
  });

  it("[BUILD-005] a fromDeity boost reads the deity, and an effect that does not apply reads nothing", () => {
    const boosts = (activation: string) =>
      entity("background.pious", {
        background: {},
        effects: [
          {
            id: "boosts",
            activation,
            attributeBoosts: {
              chooseOneOf: [{ fromDeity: true }],
              freeCount: 1,
            },
          },
        ],
      });
    const granted = { "background.pious": { order: 3 } };
    const deity = (activation: string) =>
      must(
        byKey(
          openCharacterSlots(state({ extra: [boosts(activation)], granted })),
          "character/deity@1",
        ),
      );
    expect(deity(PASSIVE)).toMatchObject({ optional: false, complete: false });
    expect(deity("ACTIVATION_TOGGLED")).toMatchObject({
      optional: true,
      complete: true,
    });
    const hidden = entity("feat.hidden-sanctified", {
      feat: { level: 1, category: "FEAT_CATEGORY_GENERAL" },
      effects: [
        {
          id: "sanctify",
          activation: PASSIVE,
          when: {
            term: { kind: "TERM_KIND_HAS_ENTITY", value: "feat.absent" },
          },
          grantSanctification: {},
        },
      ],
    });
    const s = state({
      extra: [hidden],
      granted: { "feat.hidden-sanctified": { grantor: "character", order: 4 } },
    });
    expect(
      must(byKey(openCharacterSlots(s), "character/deity@1")).optional,
    ).toBe(true);
  });

  it("[BUILD-026] worship lists every worshipped deity and philosophy in worship order, for the sheet's edicts and anathema", () => {
    const s = state({
      picks: {
        "character/deity@1": ["philosophy.calm", "deity.beta", "deity.alpha"],
        "character/patron-deity@1": ["deity.alpha"],
      },
    });
    const w = worship(s);
    expect(w.entities.map((e) => e.id)).toEqual([
      "philosophy.calm",
      "deity.beta",
      "deity.alpha",
    ]);
    expect(w.patron?.id).toBe("deity.alpha");
    expect(
      w.entities.map((e) =>
        e.body.case === "deity" || e.body.case === "philosophy"
          ? e.body.value.edicts.map((t) => t.markdown)
          : [],
      ),
    ).toEqual([
      ["Made-up edict of calm."],
      ["Made-up edict of beta."],
      ["Made-up edict of alpha."],
    ]);
  });

  it("[BUILD-007] the divine-skill slot opens only when a divine-skill read meets a patron with two skills (RULING-023)", () => {
    const granted = { "feat.devout": { grantor: "character", order: 5 } };
    const two = state({
      extra: [deityReader],
      granted,
      picks: { "character/deity@1": ["deity.beta"] },
    });
    expect(
      must(byKey(openCharacterSlots(two), "character/divine-skill@1")),
    ).toMatchObject({
      kind: "skill",
      count: 1,
      optional: false,
      options: ["skill.finesse", "skill.insight"],
      complete: false,
    });
    const one = state({
      extra: [deityReader],
      granted,
      picks: { "character/deity@1": ["deity.alpha"] },
    });
    expect(
      byKey(openCharacterSlots(one), "character/divine-skill@1"),
    ).toBeUndefined();
    const unread = state({ picks: { "character/deity@1": ["deity.beta"] } });
    expect(
      byKey(openCharacterSlots(unread), "character/divine-skill@1"),
    ).toBeUndefined();
  });
});

describe("sanctification", () => {
  const granted = { "feat.sanctified": { grantor: "character", order: 5 } };
  const forDeity = (deity: string) =>
    state({
      extra: [sanctifier],
      granted,
      picks: { "character/deity@1": [deity] },
    });

  it("[BUILD-008] MUST_HOLY offers only holy, with no none, and is incomplete until filled", () => {
    expect(openSlotsFor("feat.sanctified", forDeity("deity.alpha"))).toEqual([
      {
        key: "feat.sanctified/sanctify@1",
        slot: "feat.sanctified/sanctify",
        level: 1,
        grantor: "feat.sanctified",
        kind: "option",
        count: 1,
        optional: false,
        options: [{ option: "holy" }],
        freeLore: false,
        loreTopics: [],
        picks: [],
        complete: false,
      },
    ]);
    const s = forDeity("deity.alpha");
    const slot = must(openSlotsFor("feat.sanctified", s)[0]);
    expect(
      checkPicks(slot, [{ option: "none" }], s).problems.map((p) => p.message),
    ).toEqual([
      'Pick {"option":"none"} is not legal in slot "feat.sanctified/sanctify": the patron deity does not allow it.',
    ]);
  });

  it("[BUILD-008] CAN_UNHOLY offers unholy and none", () => {
    expect(
      openSlotsFor("feat.sanctified", forDeity("deity.beta")).map(
        (c) => c.options,
      ),
    ).toEqual([[{ option: "unholy" }, { option: "none" }]]);
  });

  it.each([
    ["SANCTIFICATION_CAN_HOLY", ["holy", "none"]],
    ["SANCTIFICATION_CAN_EITHER", ["holy", "unholy", "none"]],
    ["SANCTIFICATION_MUST_UNHOLY", ["unholy"]],
  ])("[BUILD-008] %s offers %j", (sanctification, options) => {
    const deity = entity("deity.delta", {
      deity: {
        divineAttributes: ["ATTRIBUTE_STRENGTH", "ATTRIBUTE_WISDOM"],
        divineSkillIds: ["skill.brawn"],
        sanctification,
      },
    });
    const s = state({
      extra: [sanctifier, deity],
      granted,
      picks: { "character/deity@1": ["deity.delta"] },
    });
    expect(openSlotsFor("feat.sanctified", s).map((c) => c.options)).toEqual([
      options.map((option) => ({ option })),
    ]);
  });

  it("[BUILD-008] a deity whose sanctification is NONE opens no slot, nor does a character without a deity", () => {
    expect(openSlotsFor("feat.sanctified", forDeity("deity.gamma"))).toEqual(
      [],
    );
    expect(
      openSlotsFor("feat.sanctified", state({ extra: [sanctifier], granted })),
    ).toEqual([]);
  });

  it("[BUILD-005] a sanctification grant makes worship required", () => {
    const s = state({ extra: [sanctifier], granted });
    expect(
      must(byKey(openCharacterSlots(s), "character/deity@1")),
    ).toMatchObject({
      optional: false,
      complete: false,
    });
  });
});

describe("attribute slots", () => {
  it("[BUILD-009] phase A owns every boost slot: no attributeBoosts slot and no phase-A character slot opens here", () => {
    const s = state({
      picks: { "character/ancestry@1": ["ancestry.fixture"] },
    });
    expect(openSlotsFor("ancestry.fixture", s)).toEqual([]);
    const keys = openCharacterSlots(s).map((c) => c.key);
    for (const name of [
      "free-boosts",
      "alternate-ancestry-boosts",
      "voluntary-flaws",
    ]) {
      expect(keys).not.toContain(`character/${name}@1`);
    }
  });
});

describe("subclass slot", () => {
  it("[BUILD-012] takes one subclass of the class and the slot's kind", () => {
    const extra = [
      entity("class.styled", {
        class: {
          classTrait: "styled",
          subclassSlots: [
            { id: "style", level: 1, subclassKind: "style" },
            { id: "later", level: 3, subclassKind: "later" },
          ],
        },
      }),
      entity("subclass.right", {
        subclass: { classId: "class.styled", subclassKind: "style" },
      }),
      entity("subclass.wrong-kind", {
        subclass: { classId: "class.styled", subclassKind: "other" },
      }),
      entity("subclass.wrong-class", {
        subclass: { classId: "class.fixture", subclassKind: "style" },
      }),
    ];
    const s = state({ extra });
    const choices = openSlotsFor("class.styled", s);
    expect(choices.map((c) => [c.key, c.via, c.options])).toEqual([
      ["class.styled/style@1", undefined, ["subclass.right"]],
    ]);
    expect(
      checkPicks(must(choices[0]), ["subclass.wrong-kind"], s).problems.map(
        (p) => p.kind,
      ),
    ).toEqual(["illegal-pick"]);
  });

  it("[BUILD-003] a ChoiceSet id equal to a SubclassSlot id of the same entity is one data problem, and neither opens", () => {
    const clash = entity("class.clash", {
      class: {
        classTrait: "clash",
        subclassSlots: [{ id: "style", level: 1, subclassKind: "style" }],
      },
      effects: [
        {
          id: "pick",
          activation: PASSIVE,
          choiceSet: {
            id: "style",
            count: { constant: 1 },
            explicit: { ids: ["skill.brawn"] },
          },
        },
      ],
    });
    const s = state({ extra: [clash] });
    expect(openSlotsFor("class.clash", s)).toEqual([]);
    expect(entitySlotProblems("class.clash", s)).toEqual([
      {
        kind: "data",
        severity: "error",
        key: "class.clash/style@1",
        entityId: "class.clash",
        message:
          '"class.clash" has 2 slots with the id "style" (subclass slot, choice), so none opens.',
      },
    ]);
  });
});

describe("skill slots", () => {
  const intel = (n: number) =>
    state({
      picks: { "character/class@1": ["class.fixture"] },
      attributes: { intelligence: n },
    });

  it("[BUILD-013] additional skills take max(0, N + Int) picks of untrained skills or Lore topics", () => {
    const choice = must(
      byKey(openCharacterSlots(intel(1)), "character/additional-skills@1"),
    );
    expect(choice).toMatchObject({
      kind: "skill",
      count: 3,
      optional: false,
      freeLore: true,
      complete: false,
    });
    expect(choice.options).toEqual([
      "skill.brawn",
      "skill.finesse",
      "skill.insight",
    ]);
    expect(
      must(
        byKey(openCharacterSlots(intel(-5)), "character/additional-skills@1"),
      ),
    ).toMatchObject({ count: 0, complete: true });
    const none = intel(-5);
    const closed = must(
      byKey(openCharacterSlots(none), "character/additional-skills@1"),
    );
    expect(
      checkPicks(closed, ["skill.brawn"], none).problems.map((p) => p.kind),
    ).toEqual(["too-many-picks"]);
  });

  it("[BUILD-013] additional skills refuse a skill a mirror trains, their own pick of it included", () => {
    const s = {
      ...testState({
        entities: common(),
        picks: {
          "character/class@1": ["class.fixture"],
          "character/additional-skills@1": ["skill.brawn"],
        },
        trainings: [
          { selector: "class-dc", rank: 1, source: "class.sample", order: 1 },
          { selector: "skill.brawn", rank: 1, source: "character", order: 9 },
        ],
      }),
      mirrors: [
        mirror(
          { target: "CLASS_DC" },
          { target: "SKILL", key: "skill.brawn" },
          { source: "character" },
        ),
      ],
    };
    const choice = must(
      byKey(openCharacterSlots(s), "character/additional-skills@1"),
    );
    expect(choice.options).toEqual(["skill.finesse", "skill.insight"]);
    expect(checkPicks(choice, ["skill.brawn"], s).legal).toEqual([]);
  });

  it("[BUILD-013] additional skills refuse an already-trained skill or Lore, but not their own picks' trainings", () => {
    const s = testState({
      entities: common(),
      picks: {
        "character/class@1": ["class.fixture"],
        "character/additional-skills@1": ["skill.insight"],
      },
      trainings: [
        {
          selector: "skill.brawn",
          rank: 1,
          source: "background.fixture",
          order: 3,
        },
        {
          selector: "lore.mining",
          rank: 1,
          source: "background.fixture",
          order: 3,
        },
        {
          selector: "skill.insight",
          rank: 1,
          source: "character",
          order: 9,
          choice: "character/additional-skills@1",
        },
      ],
    });
    const choice = must(
      byKey(openCharacterSlots(s), "character/additional-skills@1"),
    );
    expect(choice.options).toEqual(["skill.finesse", "skill.insight"]);
    const r = checkPicks(
      choice,
      [
        "skill.insight",
        "skill.brawn",
        { lore: "Mining" },
        { lore: "Piloting" },
      ],
      s,
    );
    expect(r.legal).toEqual(["skill.insight", { lore: "Piloting" }]);
    expect(r.problems.map((p) => p.message)).toEqual([
      'Pick "skill.brawn" is not legal in slot "character/additional-skills": it is already trained.',
      'Pick {"lore":"Mining"} is not legal in slot "character/additional-skills": it is already trained.',
    ]);
  });

  const trainer = (onRedundant: string | undefined, extra: JsonObject = {}) =>
    entity("background.trainer", {
      background: {},
      effects: [
        {
          id: "train",
          activation: PASSIVE,
          grantProficiency: {
            selector: { target: "SELECTOR_TARGET_SKILL", key: "skill.brawn" },
            rank: "PROFICIENCY_RANK_TRAINED",
            ...(onRedundant === undefined ? {} : { onRedundant }),
            ...extra,
          },
        },
      ],
    });
  const trained = (
    extra: JsonObject,
    picks: Record<string, Pick[]> = {},
    trainings = [
      {
        selector: "skill.brawn",
        rank: 1,
        source: "ancestry.fixture",
        order: 1,
      },
    ],
  ) =>
    testState({
      entities: [...common(), extra],
      granted: { "background.trainer": { order: 3 } },
      trainings,
      picks,
    });

  it("[BUILD-014] a CHOOSE_SKILL grant opens a mandatory slot only when the skill is trained earlier, offering untrained skills", () => {
    const s = trained(trainer("ON_REDUNDANT_CHOOSE_SKILL"));
    expect(openSlotsFor("background.trainer", s)).toEqual([
      {
        key: "background.trainer/train@1",
        slot: "background.trainer/train",
        level: 1,
        grantor: "background.trainer",
        kind: "skill",
        count: 1,
        optional: false,
        options: ["skill.finesse", "skill.insight"],
        freeLore: false,
        loreTopics: [],
        picks: [],
        complete: false,
      },
    ]);
    const slot = must(openSlotsFor("background.trainer", s)[0]);
    expect(
      checkPicks(slot, ["skill.brawn"], s).problems.map((p) => [
        p.kind,
        p.message,
      ]),
    ).toEqual([
      [
        "illegal-pick",
        'Pick "skill.brawn" is not legal in slot "background.trainer/train": it is already trained.',
      ],
    ]);
    const later = trained(trainer("ON_REDUNDANT_CHOOSE_SKILL"), {}, [
      { selector: "skill.brawn", rank: 1, source: "class.fixture", order: 7 },
    ]);
    expect(openSlotsFor("background.trainer", later)).toEqual([]);
  });

  it("[BUILD-014] the replacement excludes a skill the grantor itself trains through another grant", () => {
    const train = (id: string, key: string): JsonObject => ({
      id,
      activation: PASSIVE,
      grantProficiency: {
        selector: { target: "SELECTOR_TARGET_SKILL", key },
        rank: "PROFICIENCY_RANK_TRAINED",
        onRedundant: "ON_REDUNDANT_CHOOSE_SKILL",
      },
    });
    const two = entity("background.two", {
      background: {},
      effects: [train("a", "skill.brawn"), train("b", "skill.finesse")],
    });
    const s = testState({
      entities: [...common(), two],
      granted: { "background.two": { order: 3 } },
      picks: { "background.two/a@1": ["skill.finesse"] },
      trainings: [
        {
          selector: "skill.brawn",
          rank: 1,
          source: "ancestry.fixture",
          order: 1,
        },
        {
          selector: "skill.brawn",
          rank: 1,
          source: "background.two",
          order: 3,
        },
        {
          selector: "skill.finesse",
          rank: 1,
          source: "background.two",
          order: 3,
        },
      ],
    });
    const slot = must(
      byKey(openSlotsFor("background.two", s), "background.two/a@1"),
    );
    expect(slot.options).toEqual(["skill.insight"]);
    expect(slot.complete).toBe(true);
    expect(checkPicks(slot, ["skill.finesse"], s)).toEqual({
      legal: [],
      problems: [
        {
          kind: "illegal-pick",
          severity: "error",
          key: "background.two/a@1",
          pick: 0,
          entityId: "skill.finesse",
          message:
            'Pick "skill.finesse" is not legal in slot "background.two/a": it is already trained.',
        },
      ],
    });
    const own = testState({
      entities: [...common(), two],
      granted: { "background.two": { order: 3 } },
      picks: { "background.two/a@1": ["skill.insight"] },
      trainings: [
        {
          selector: "skill.brawn",
          rank: 1,
          source: "ancestry.fixture",
          order: 1,
        },
        {
          selector: "skill.brawn",
          rank: 1,
          source: "background.two",
          order: 3,
        },
        {
          selector: "skill.finesse",
          rank: 1,
          source: "background.two",
          order: 3,
        },
        {
          selector: "skill.insight",
          rank: 1,
          source: "background.two",
          order: 3,
          choice: "background.two/a@1",
        },
      ],
    });
    const mine = must(
      byKey(openSlotsFor("background.two", own), "background.two/a@1"),
    );
    expect(mine.options).toEqual(["skill.insight"]);
    expect(checkPicks(mine, ["skill.insight"], own).problems).toEqual([]);
  });

  it("[BUILD-014] a skill another slot of the same grantor gives is already trained", () => {
    const both = entity("background.both", {
      background: {},
      effects: ["a", "b"].map((id) => ({
        id,
        activation: PASSIVE,
        grantProficiency: {
          selector: { target: "SELECTOR_TARGET_SKILL", key: "skill.brawn" },
          rank: "PROFICIENCY_RANK_TRAINED",
          onRedundant: "ON_REDUNDANT_CHOOSE_SKILL",
        },
      })),
    });
    const given = (choice: string) => ({
      selector: "skill.insight",
      rank: 1,
      source: "background.both",
      order: 3,
      choice,
    });
    const s = testState({
      entities: [...common(), both],
      granted: { "background.both": { order: 3 } },
      picks: {
        "background.both/a@1": ["skill.insight"],
        "background.both/b@1": ["skill.insight"],
      },
      trainings: [
        {
          selector: "skill.brawn",
          rank: 1,
          source: "ancestry.fixture",
          order: 1,
        },
        given("background.both/a@1"),
        given("background.both/b@1"),
      ],
    });
    for (const id of ["a", "b"]) {
      const slot = must(
        byKey(openSlotsFor("background.both", s), `background.both/${id}@1`),
      );
      expect(slot.options).toEqual(["skill.finesse"]);
      expect(checkPicks(slot, ["skill.insight"], s).legal).toEqual([]);
    }
  });

  it("[BUILD-014] a skill grant of the grantor that does not apply leaves its skill open to the replacement", () => {
    const train = (
      id: string,
      key: string,
      activation: string,
    ): JsonObject => ({
      id,
      activation,
      grantProficiency: {
        selector: { target: "SELECTOR_TARGET_SKILL", key },
        rank: "PROFICIENCY_RANK_TRAINED",
        onRedundant: "ON_REDUNDANT_CHOOSE_SKILL",
      },
    });
    const toggled = entity("background.toggled", {
      background: {},
      effects: [
        train("a", "skill.brawn", PASSIVE),
        train("b", "skill.finesse", "ACTIVATION_TOGGLED"),
      ],
    });
    const s = testState({
      entities: [...common(), toggled],
      granted: { "background.toggled": { order: 3 } },
      picks: { "background.toggled/a@1": ["skill.finesse"] },
      trainings: [
        {
          selector: "skill.brawn",
          rank: 1,
          source: "ancestry.fixture",
          order: 1,
        },
        {
          selector: "skill.brawn",
          rank: 1,
          source: "background.toggled",
          order: 3,
        },
        {
          selector: "skill.finesse",
          rank: 1,
          source: "background.toggled",
          order: 3,
          choice: "background.toggled/a@1",
        },
      ],
    });
    const slot = must(
      byKey(openSlotsFor("background.toggled", s), "background.toggled/a@1"),
    );
    expect(slot.options).toEqual(["skill.finesse", "skill.insight"]);
    expect(checkPicks(slot, ["skill.finesse"], s)).toEqual({
      legal: ["skill.finesse"],
      problems: [],
    });
  });

  it("[BUILD-014] a mixed redundancy replaces the skills by skills first, then the Lore by a Lore", () => {
    const both = entity("background.both", {
      background: {},
      effects: [
        {
          id: "topic",
          activation: PASSIVE,
          choiceSet: {
            id: "topic",
            count: { constant: 1 },
            allowLoreTopic: true,
          },
        },
        {
          id: "pair",
          activation: PASSIVE,
          choiceSet: {
            id: "pair",
            count: { constant: 2 },
            allowLoreTopic: true,
            filter: { kind: "ENTITY_KIND_SKILL" },
          },
        },
        {
          id: "train",
          activation: PASSIVE,
          grantProficiency: {
            selector: { target: "SELECTOR_TARGET_SKILL" },
            rank: "PROFICIENCY_RANK_TRAINED",
            onRedundant: "ON_REDUNDANT_CHOOSE_SKILL",
            choiceId: "pair",
          },
        },
      ],
    });
    const s = testState({
      entities: [...common(), both],
      granted: { "background.both": { order: 3 } },
      picks: { "background.both/pair@1": ["skill.brawn", { lore: "Mining" }] },
      trainings: [
        {
          selector: "skill.brawn",
          rank: 1,
          source: "ancestry.fixture",
          order: 1,
        },
        {
          selector: "lore.mining",
          rank: 1,
          source: "ancestry.fixture",
          order: 1,
        },
      ],
    });
    const slot = must(
      byKey(openSlotsFor("background.both", s), "background.both/train@1"),
    );
    expect(slot).toMatchObject({ kind: "skill", count: 2, freeLore: true });
    expect(
      checkPicks(slot, ["skill.finesse", { lore: "Piloting" }], s).problems.map(
        (p) => p.message,
      ),
    ).toEqual([]);
    expect(
      checkPicks(slot, [{ lore: "Piloting" }, "skill.finesse"], s).problems.map(
        (p) => p.message,
      ),
    ).toEqual([
      'Pick {"lore":"Piloting"} is not legal in slot "background.both/train": the slot takes a skill.',
      'Pick "skill.finesse" is not legal in slot "background.both/train": the slot takes a Lore topic.',
    ]);
  });

  it("[BUILD-014] a rank a mirror gives makes a later grant redundant, not an earlier one", () => {
    const trainer = entity("background.trainer", {
      background: {},
      effects: [
        {
          id: "train",
          activation: PASSIVE,
          grantProficiency: {
            selector: { target: "SELECTOR_TARGET_SKILL", key: "skill.finesse" },
            rank: "PROFICIENCY_RANK_TRAINED",
            onRedundant: "ON_REDUNDANT_CHOOSE_SKILL",
          },
        },
      ],
    });
    const opened = (mirrorOrder: number) =>
      openSlotsFor("background.trainer", {
        ...testState({
          entities: [...common(), trainer],
          granted: { "background.trainer": { order: 3 } },
          trainings: [
            { selector: "class-dc", rank: 1, source: "class.sample", order: 1 },
          ],
        }),
        mirrors: [
          mirror(
            { target: "CLASS_DC" },
            { target: "SKILL", key: "skill.finesse" },
            { order: mirrorOrder },
          ),
        ],
      }).map((c) => [c.key, c.options]);
    expect(opened(2)).toEqual([
      ["background.trainer/train@1", ["skill.brawn", "skill.insight"]],
    ]);
    expect(opened(4)).toEqual([]);
  });

  it("[BUILD-014] a redundant Lore is replaced only by a Lore topic", () => {
    const lore = entity("background.lorist", {
      background: {},
      effects: [
        {
          id: "topic",
          activation: PASSIVE,
          choiceSet: {
            id: "topic",
            count: { constant: 1 },
            allowLoreTopic: true,
          },
        },
        {
          id: "train",
          activation: PASSIVE,
          grantProficiency: {
            selector: { target: "SELECTOR_TARGET_SKILL", key: "skill.lore" },
            rank: "PROFICIENCY_RANK_TRAINED",
            onRedundant: "ON_REDUNDANT_CHOOSE_SKILL",
          },
        },
      ],
    });
    const s = testState({
      entities: [...common(), lore],
      granted: { "background.lorist": { order: 3 } },
      picks: { "background.lorist/topic@1": [{ lore: "Mining" }] },
      trainings: [
        {
          selector: "lore.mining",
          rank: 1,
          source: "ancestry.fixture",
          order: 1,
        },
      ],
    });
    const slot = must(
      byKey(openSlotsFor("background.lorist", s), "background.lorist/train@1"),
    );
    expect(slot).toMatchObject({
      kind: "lore",
      count: 1,
      freeLore: true,
      options: [],
      optional: false,
      complete: false,
    });
    const r = checkPicks(
      slot,
      ["skill.finesse", { lore: "mining" }, { lore: "Piloting" }],
      s,
    );
    expect(r.legal).toEqual([{ lore: "Piloting" }]);
    expect(r.problems.map((p) => p.message)).toEqual([
      'Pick "skill.finesse" is not legal in slot "background.lorist/train": the slot takes a Lore topic.',
      'Pick {"lore":"mining"} is not legal in slot "background.lorist/train": it is already trained.',
    ]);
  });

  it("[BUILD-014] NONE opens no slot and gives no problem; unset opens no slot and gives one data warning", () => {
    const none = trained(trainer("ON_REDUNDANT_NONE"));
    expect(openSlotsFor("background.trainer", none)).toEqual([]);
    expect(entitySlotProblems("background.trainer", none)).toEqual([]);
    expect(entityDataProblems("background.trainer", none)).toEqual([]);
    const unset = trained(trainer(undefined));
    expect(openSlotsFor("background.trainer", unset)).toEqual([]);
    // The warning is the entity's, so no instance repeats it.
    expect(entitySlotProblems("background.trainer", unset)).toEqual([]);
    expect(
      entitySlotProblems(
        "background.trainer",
        unset,
        "character/general-feat-1@1",
      ),
    ).toEqual([]);
    expect(entityDataProblems("background.trainer", unset)).toEqual([
      {
        kind: "data",
        severity: "warning",
        entityId: "background.trainer",
        effectId: "train",
        message:
          'Skill grant "train" of "background.trainer" does not say what happens when the skill is already trained.',
      },
    ]);
  });

  it("[BUILD-003] [BUILD-014] an entity's data problems are a slot with no id and an unset-onRedundant skill grant", () => {
    const both = entity("background.both", {
      background: {},
      effects: [
        {
          id: "train",
          activation: PASSIVE,
          grantProficiency: {
            selector: { target: "SELECTOR_TARGET_SKILL", key: "skill.brawn" },
            rank: "PROFICIENCY_RANK_TRAINED",
          },
        },
        {
          id: "",
          activation: PASSIVE,
          choiceSet: { id: "", explicit: { ids: ["skill.brawn"] } },
        },
      ],
    });
    const s = testState({
      entities: [...common(), both],
      granted: { "background.both": { order: 3 } },
    });
    expect(entityDataProblems("background.both", s)).toEqual([
      {
        kind: "data",
        severity: "warning",
        entityId: "background.both",
        effectId: "train",
        message:
          'Skill grant "train" of "background.both" does not say what happens when the skill is already trained.',
      },
      {
        kind: "data",
        severity: "error",
        entityId: "background.both",
        message:
          'A choice of "background.both" has no id, so it does not open.',
      },
    ]);
    expect(entityDataProblems("background.missing", s)).toEqual([]);
    expect(openSlotsFor("background.both", s)).toEqual([]);
  });

  it("[BUILD-014] a GRANT_ENTITY grant opens no slot", () => {
    const s = trained(
      trainer("ON_REDUNDANT_GRANT_ENTITY", {
        redundantGrant: { entityId: "skill.finesse" },
      }),
    );
    expect(openSlotsFor("background.trainer", s)).toEqual([]);
  });
});

describe("presets", () => {
  const assured = entity("feat.assured", {
    feat: { level: 1, category: "FEAT_CATEGORY_SKILL" },
    effects: [
      {
        id: "skill",
        activation: PASSIVE,
        choiceSet: {
          id: "skill",
          count: { constant: 1 },
          allowLoreTopic: true,
          filter: { kind: "ENTITY_KIND_SKILL" },
        },
      },
    ],
  });
  const granter = (preset: JsonObject) =>
    entity("background.granter", {
      background: {},
      effects: [
        {
          id: "pick",
          activation: PASSIVE,
          choiceSet: {
            id: "pick",
            count: { constant: 1 },
            filter: { kind: "ENTITY_KIND_SKILL" },
          },
        },
        {
          id: "grant",
          activation: PASSIVE,
          grantEntity: {
            entityId: "feat.assured",
            presets: [{ choiceId: "skill", ...preset }],
          },
        },
      ],
    });
  const granted = {
    "background.granter": { order: 3 },
    "feat.assured": { grantor: "background.granter", order: 4 },
  };

  it("[BUILD-016] a GrantEntity preset fills the granted entity's choice, which is complete and takes no stored pick", () => {
    const s = testState({
      entities: [
        ...common(),
        assured,
        granter({ picks: { picks: [{ lore: "Mining" }] } }),
      ],
      granted,
    });
    const [slot] = openSlotsFor("feat.assured", s);
    expect(slot).toMatchObject({
      key: "feat.assured/skill@1",
      picks: [{ lore: "Mining" }],
      options: [{ lore: "Mining" }],
      complete: true,
    });
    expect(checkPicks(must(slot), ["skill.brawn"], s)).toEqual({
      legal: [{ lore: "Mining" }],
      problems: [
        {
          kind: "illegal-pick",
          severity: "error",
          key: "feat.assured/skill@1",
          pick: 0,
          entityId: "skill.brawn",
          message:
            'Pick "skill.brawn" of slot "feat.assured/skill" is not needed: the slot is filled for you.',
        },
      ],
    });
  });

  it("[BUILD-016] a preset that reads a choice is not settled by a state that does not say which choices are open", () => {
    const s = testState({
      entities: [...common(), assured, granter({ fromChoice: "pick" })],
      granted,
    });
    expect(openSlotsFor("feat.assured", s)).toMatchObject([
      { picks: [], complete: false },
    ]);
    expect(
      openSlotsFor("feat.assured", { ...s, openDefs: new Map() }),
    ).toMatchObject([{ picks: [], complete: true }]);
  });

  it("[BUILD-016] a redundantGrant preset fills the choice of the entity a redundant skill grant gives", () => {
    const redundant = entity("background.redundant", {
      background: {},
      effects: [
        {
          id: "train",
          activation: PASSIVE,
          grantProficiency: {
            selector: { target: "SELECTOR_TARGET_SKILL", key: "skill.brawn" },
            rank: "PROFICIENCY_RANK_TRAINED",
            onRedundant: "ON_REDUNDANT_GRANT_ENTITY",
            redundantGrant: {
              entityId: "feat.assured",
              presets: [
                {
                  choiceId: "skill",
                  picks: { picks: [{ entityId: "skill.insight" }] },
                },
              ],
            },
          },
        },
      ],
    });
    const s = testState({
      entities: [...common(), assured, redundant],
      granted: {
        "background.redundant": { order: 3 },
        "feat.assured": { grantor: "background.redundant", order: 4 },
      },
      trainings: [
        {
          selector: "skill.brawn",
          rank: 1,
          source: "ancestry.fixture",
          order: 1,
        },
      ],
    });
    expect(openSlotsFor("feat.assured", s)).toMatchObject([
      { key: "feat.assured/skill@1", picks: ["skill.insight"], complete: true },
    ]);
  });

  it("[BUILD-016] a fromChoice preset copies the grantor's pick, and a deityDivineSkill preset the patron's divine skill", () => {
    const from = testState({
      entities: [...common(), assured, granter({ fromChoice: "pick" })],
      granted,
      picks: { "background.granter/pick@1": ["skill.insight"] },
    });
    expect(openSlotsFor("feat.assured", from)[0]).toMatchObject({
      picks: ["skill.insight"],
      complete: true,
    });
    const deity = (worshipped: string[]) =>
      testState({
        entities: [...common(), assured, granter({ deityDivineSkill: true })],
        granted,
        picks: { "character/deity@1": worshipped },
      });
    expect(
      openSlotsFor("feat.assured", deity(["deity.alpha"]))[0],
    ).toMatchObject({
      picks: ["skill.brawn"],
      complete: true,
    });
    expect(openSlotsFor("feat.assured", deity([]))[0]).toMatchObject({
      picks: [],
      complete: false,
    });
  });
});

describe("feat slots", () => {
  const feats = [
    entity("feat.own", {
      traits: [{ name: "fixture" }],
      feat: { level: 1, category: "FEAT_CATEGORY_ANCESTRY" },
    }),
    entity("feat.foreign", {
      traits: [{ name: "other" }],
      feat: { level: 1, category: "FEAT_CATEGORY_ANCESTRY" },
    }),
    entity("feat.general", {
      feat: { level: 1, category: "FEAT_CATEGORY_GENERAL" },
    }),
    entity("feat.skilled", {
      feat: { level: 1, category: "FEAT_CATEGORY_SKILL" },
    }),
    entity("feat.class", {
      traits: [{ name: "feated" }],
      feat: { level: 1, category: "FEAT_CATEGORY_CLASS" },
    }),
    entity("feat.class-high", {
      feat: { level: 2, category: "FEAT_CATEGORY_CLASS" },
    }),
  ];

  it("[BUILD-015] each level-1 progression feat slot opens character/<category>-feat-<n>, offering in-pool feats", () => {
    const s = state({ extra: feats, featPoolTraits: ["fixture"] });
    const keys = openCharacterSlots(s)
      .map((c) => c.key)
      .filter((k) => k.includes("-feat-"));
    expect(keys).toEqual(["character/ancestry-feat-1@1"]);
    expect(
      must(byKey(openCharacterSlots(s), "character/ancestry-feat-1@1")),
    ).toMatchObject({
      kind: "entity",
      count: 1,
      options: ["feat.own"],
    });
  });

  it("[BUILD-015] a grantFeatSlot at level ≤ 1 opens <grantor>/<effect id> taking a feat of its category", () => {
    const cls = entity("class.feated", {
      name: "Feated",
      class: { classTrait: "feated" },
      effects: [
        {
          id: "class-feat",
          activation: PASSIVE,
          grantFeatSlot: { level: 1, category: "FEAT_CATEGORY_CLASS" },
        },
        {
          id: "later-feat",
          activation: PASSIVE,
          grantFeatSlot: { level: 2, category: "FEAT_CATEGORY_CLASS" },
        },
        {
          id: "general-feat",
          activation: PASSIVE,
          grantFeatSlot: { level: 1, category: "FEAT_CATEGORY_GENERAL" },
        },
      ],
    });
    const s = state({
      extra: [...feats, cls],
      picks: { "character/class@1": ["class.feated"] },
    });
    expect(
      openSlotsFor("class.feated", s).map((c) => [c.key, c.options]),
    ).toEqual([
      ["class.feated/class-feat@1", ["feat.class"]],
      ["class.feated/general-feat@1", ["feat.general", "feat.skilled"]],
    ]);
  });

  it("[BUILD-015] a class slot takes a class feat with the picked class's classTrait, whatever the class id, and refuses another class's; an archetype feat needs no class trait", () => {
    const cls = entity("class.alpha", {
      name: "Alpha",
      class: { classTrait: "beta" },
      effects: [
        {
          id: "class-feat",
          activation: PASSIVE,
          grantFeatSlot: { level: 1, category: "FEAT_CATEGORY_CLASS" },
        },
      ],
    });
    const archetype = entity("feat.archetype", {
      traits: [{ name: "archetype" }],
      feat: { level: 1, category: "FEAT_CATEGORY_ARCHETYPE" },
    });
    const archetypeHigh = entity("feat.archetype-high", {
      traits: [{ name: "archetype" }],
      feat: { level: 2, category: "FEAT_CATEGORY_ARCHETYPE" },
    });
    const foreign = entity("feat.foreign-class", {
      traits: [{ name: "other" }],
      feat: { level: 1, category: "FEAT_CATEGORY_CLASS" },
    });
    const bySlug = entity("feat.slug-class", {
      traits: [{ name: "alpha" }],
      feat: { level: 1, category: "FEAT_CATEGORY_CLASS" },
    });
    const near = entity("feat.near-class", {
      traits: [{ name: "Beta" }],
      feat: { level: 1, category: "FEAT_CATEGORY_CLASS" },
    });
    const own = entity("feat.beta-class", {
      traits: [{ name: "beta" }],
      feat: { level: 1, category: "FEAT_CATEGORY_CLASS" },
    });
    const s = state({
      extra: [
        ...feats,
        cls,
        archetype,
        archetypeHigh,
        foreign,
        bySlug,
        near,
        own,
      ],
      picks: { "character/class@1": ["class.alpha"] },
    });
    const slot = must(
      byKey(openSlotsFor("class.alpha", s), "class.alpha/class-feat@1"),
    );
    expect(slot.options).toEqual(["feat.archetype", "feat.beta-class"]);
    expect(checkPicks(slot, ["feat.archetype"], s).problems).toEqual([]);
    expect(checkPicks(slot, ["feat.beta-class"], s).problems).toEqual([]);
    expect(
      [
        "feat.archetype-high",
        "feat.foreign-class",
        "feat.slug-class",
        "feat.near-class",
      ].map((id) => checkPicks(slot, [id], s).problems.map((p) => p.message)),
    ).toEqual([
      [
        'Pick "feat.archetype-high" is not legal in slot "class.alpha/class-feat": its level is above the character\'s.',
      ],
      [
        'Pick "feat.foreign-class" is not legal in slot "class.alpha/class-feat": it lacks the class\'s trait.',
      ],
      [
        'Pick "feat.slug-class" is not legal in slot "class.alpha/class-feat": it lacks the class\'s trait.',
      ],
      [
        'Pick "feat.near-class" is not legal in slot "class.alpha/class-feat": it lacks the class\'s trait.',
      ],
    ]);
    const noClass = state({ extra: [...feats, cls, archetype] });
    expect(
      must(
        byKey(openSlotsFor("class.alpha", noClass), "class.alpha/class-feat@1"),
      ).options,
    ).toEqual(["feat.archetype"]);
  });

  it("[BUILD-015] a class with no classTrait admits no class feat", () => {
    const cls = entity("class.old", {
      name: "Old",
      class: { classTrait: "" },
      effects: [
        {
          id: "class-feat",
          activation: PASSIVE,
          grantFeatSlot: { level: 1, category: "FEAT_CATEGORY_CLASS" },
        },
      ],
    });
    const archetype = entity("feat.archetype", {
      traits: [{ name: "archetype" }],
      feat: { level: 1, category: "FEAT_CATEGORY_ARCHETYPE" },
    });
    const own = entity("feat.old-class", {
      traits: [{ name: "old" }],
      feat: { level: 1, category: "FEAT_CATEGORY_CLASS" },
    });
    const s = state({
      extra: [...feats, cls, archetype, own],
      picks: { "character/class@1": ["class.old"] },
    });
    const slot = must(
      byKey(openSlotsFor("class.old", s), "class.old/class-feat@1"),
    );
    expect(slot.options).toEqual(["feat.archetype"]);
    expect(
      checkPicks(slot, ["feat.old-class"], s).problems.map((p) => p.message),
    ).toEqual([
      'Pick "feat.old-class" is not legal in slot "class.old/class-feat": the class names no class trait.',
    ]);
  });
});

describe("choice sets", () => {
  /** A solar-weapon-style budget choice: Reach costs 2, Twin is shown only while a later feat is held. */
  const weapon = (optional = false) =>
    entity("class-feature.weapon", {
      classFeature: { classId: "class.fixture", level: 1 },
      effects: [
        {
          id: "traits",
          activation: PASSIVE,
          choiceSet: {
            id: "traits",
            budget: { constant: 2 },
            optional,
            optionList: {
              options: [
                { id: "reach", label: "Reach", cost: 2 },
                { id: "keen", label: "Keen" },
                { id: "heavy", label: "Heavy" },
                {
                  id: "twin",
                  label: "Twin",
                  when: {
                    term: { kind: "TERM_KIND_HAS_ENTITY", value: "feat.twin" },
                  },
                },
              ],
            },
          },
        },
      ],
    });
  const twin = entity("feat.twin", {
    feat: { level: 1, category: "FEAT_CATEGORY_CLASS" },
  });

  it("[BUILD-016] a budget choice: Reach (2) fills a budget of 2, and a cost-1 pick after it is too-many-picks", () => {
    const s = state({
      extra: [weapon()],
      granted: { "class-feature.weapon": { order: 4 } },
    });
    const slot = must(openSlotsFor("class-feature.weapon", s)[0]);
    expect(slot).toMatchObject({
      kind: "option",
      budget: 2,
      optional: false,
      complete: false,
    });
    expect(slot.count).toBeUndefined();
    expect(checkPicks(slot, [{ option: "reach" }], s)).toEqual({
      legal: [{ option: "reach" }],
      problems: [],
    });
    expect(
      checkPicks(slot, [{ option: "reach" }, { option: "keen" }], s).problems,
    ).toEqual([
      {
        kind: "too-many-picks",
        severity: "error",
        key: "class-feature.weapon/traits@1",
        pick: 1,
        message:
          'Pick {"option":"keen"} goes over the budget of slot "class-feature.weapon/traits".',
      },
    ]);
    const filled = state({
      extra: [weapon()],
      picks: { "class-feature.weapon/traits@1": [{ option: "reach" }] },
    });
    expect(openSlotsFor("class-feature.weapon", filled)[0]).toMatchObject({
      complete: true,
    });
    const half = state({
      extra: [weapon()],
      picks: { "class-feature.weapon/traits@1": [{ option: "keen" }] },
    });
    expect(openSlotsFor("class-feature.weapon", half)[0]).toMatchObject({
      complete: false,
    });
  });

  it("[BUILD-016] an optional budget choice is complete with any sum up to the budget", () => {
    expect(
      openSlotsFor("class-feature.weapon", state({ extra: [weapon(true)] }))[0],
    ).toMatchObject({ optional: true, complete: true });
  });

  it("[BUILD-017] an option's when hides it until a feat later in the order is held, and checkPicks leaves when to the fixed point", () => {
    const hidden = state({
      extra: [weapon(), twin],
      granted: { "class-feature.weapon": { order: 4 } },
    });
    const slot = must(openSlotsFor("class-feature.weapon", hidden)[0]);
    expect(slot.options).toEqual([
      { option: "reach" },
      { option: "keen" },
      { option: "heavy" },
    ]);
    expect(checkPicks(slot, [{ option: "twin" }], hidden).problems).toEqual([]);
    const shown = state({
      extra: [weapon(), twin],
      granted: {
        "class-feature.weapon": { order: 4 },
        "feat.twin": { grantor: "character", order: 9 },
      },
    });
    expect(
      must(openSlotsFor("class-feature.weapon", shown)[0]).options,
    ).toContainEqual({
      option: "twin",
    });
  });

  it("[BUILD-016] count choices, lore topics and a filter: options and picks", () => {
    const chooser = entity("background.chooser", {
      background: {},
      effects: [
        {
          id: "two",
          activation: PASSIVE,
          choiceSet: {
            id: "two",
            count: { constant: 2 },
            filter: { kind: "ENTITY_KIND_SKILL" },
          },
        },
        {
          id: "lore",
          activation: PASSIVE,
          choiceSet: {
            id: "lore",
            count: { constant: 1 },
            allowLoreTopic: true,
            loreTopics: ["Mining", "Piloting"],
          },
        },
      ],
    });
    const s = state({ extra: [chooser] });
    const [two, lore] = openSlotsFor("background.chooser", s);
    expect(two).toMatchObject({
      kind: "skill",
      count: 2,
      options: ["skill.brawn", "skill.finesse", "skill.insight"],
    });
    expect(lore).toMatchObject({
      kind: "lore",
      count: 1,
      freeLore: false,
      loreTopics: ["Mining", "Piloting"],
      options: [{ lore: "Mining" }, { lore: "Piloting" }],
    });
    expect(checkPicks(must(lore), [{ lore: "piloting" }], s).problems).toEqual(
      [],
    );
    expect(
      checkPicks(must(lore), [{ lore: "Cooking" }], s).problems.map(
        (p) => p.message,
      ),
    ).toEqual([
      'Pick {"lore":"Cooking"} is not legal in slot "background.chooser/lore": the Lore topic is not offered.',
    ]);
  });

  it("[BUILD-016] a filter matches traits (any or all), rarity, maxLevel, tradition and matchesChoice; explicit keeps data order; an unset count is 1", () => {
    const feat = (id: string, traits: string[], rarity?: string) =>
      entity(id, {
        traits: traits.map((name) => ({ name })),
        ...(rarity === undefined ? {} : { rarity }),
        feat: { level: 1, category: "FEAT_CATEGORY_GENERAL" },
      });
    const spell = (id: string, rank: number, tradition: string) =>
      entity(id, { spell: { rank, traditions: [tradition] } });
    const set = (id: string, options: JsonObject): JsonObject => ({
      id,
      activation: PASSIVE,
      choiceSet: { id, count: { constant: 2 }, ...options },
    });
    const filters = entity("background.filters", {
      background: {},
      effects: [
        set("any", {
          filter: { kind: "ENTITY_KIND_FEAT", traits: ["x", "y"] },
        }),
        set("all", {
          filter: {
            kind: "ENTITY_KIND_FEAT",
            traits: ["x", "y"],
            traitsMatch: "TRAITS_MATCH_ALL",
          },
        }),
        set("rare", {
          filter: { kind: "ENTITY_KIND_FEAT", rarity: "RARITY_UNCOMMON" },
        }),
        set("spell", {
          filter: {
            kind: "ENTITY_KIND_SPELL",
            maxLevel: { constant: 1 },
            traditionId: "tradition.arcane",
          },
        }),
        set("match", {
          filter: { kind: "ENTITY_KIND_FEAT", matchesChoice: "any" },
        }),
        {
          id: "listed",
          activation: PASSIVE,
          choiceSet: {
            id: "listed",
            explicit: { ids: ["feat.zed", "feat.both"] },
          },
        },
      ],
    });
    const s = state({
      extra: [
        filters,
        feat("feat.both", ["x", "y"]),
        feat("feat.xonly", ["x"]),
        feat("feat.zed", [], "RARITY_UNCOMMON"),
        spell("spell.low", 1, "tradition.arcane"),
        spell("spell.high", 2, "tradition.arcane"),
        spell("spell.divine", 1, "tradition.divine"),
      ],
      picks: { "background.filters/any@1": ["feat.xonly"] },
    });
    expect(
      openSlotsFor("background.filters", s).map((c) => [
        c.key,
        c.count,
        c.options,
      ]),
    ).toEqual([
      ["background.filters/any@1", 2, ["feat.both", "feat.xonly"]],
      ["background.filters/all@1", 2, ["feat.both"]],
      ["background.filters/rare@1", 2, ["feat.zed"]],
      ["background.filters/spell@1", 2, ["spell.low"]],
      ["background.filters/match@1", 2, ["feat.xonly"]],
      ["background.filters/listed@1", 1, ["feat.zed", "feat.both"]],
    ]);
  });

  it("[BUILD-016] a count that cannot be computed opens no slot; its data problem escapes the error", () => {
    const broken = entity("background.broken", {
      background: {},
      effects: [
        {
          id: "pick",
          activation: PASSIVE,
          choiceSet: {
            id: "pick",
            count: {
              op: {
                operator: "OPERATOR_DIV_FLOOR",
                args: [{ constant: 1 }, { constant: 0 }],
              },
            },
            filter: { kind: "ENTITY_KIND_SKILL" },
          },
        },
      ],
    });
    const s = state({ extra: [broken] });
    expect(openSlotsFor("background.broken", s)).toEqual([]);
    const [problem, ...rest] = entitySlotProblems("background.broken", s);
    expect(rest).toEqual([]);
    expect(problem).toMatchObject({
      kind: "data",
      severity: "error",
      key: "background.broken/pick@1",
      entityId: "background.broken",
    });
    expect(must(problem).message).toBe(
      'The count of slot "background.broken/pick" cannot be computed: "the expression divides by zero".',
    );
  });

  describe("a count that reads the picks of its own choice", () => {
    const OWN =
      'cannot be computed: "the expression reads the picks of the choice it counts".';
    const own = (id: string) => ({
      ref: { kind: "REF_KIND_CHOICE", choiceId: id },
    });
    const check = (effect: JsonObject, slot: string, what: string) => {
      const e = entity("background.selfref", {
        background: {},
        effects: [{ id: "pick", activation: PASSIVE, ...effect }],
      });
      const s = state({ extra: [e] });
      expect(openSlotsFor("background.selfref", s)).toEqual([]);
      const [problem, ...rest] = entitySlotProblems("background.selfref", s);
      expect(rest).toEqual([]);
      expect(problem).toMatchObject({
        kind: "data",
        severity: "error",
        key: `background.selfref/${slot}@1`,
      });
      expect(must(problem).message).toBe(
        `The ${what} of slot "background.selfref/${slot}" ${OWN}`,
      );
    };

    it("[BUILD-027] a choice set's count that reads its own picks is a data problem", () => {
      check(
        {
          choiceSet: {
            id: "pick",
            count: own("pick"),
            filter: { kind: "ENTITY_KIND_SKILL" },
          },
        },
        "pick",
        "count",
      );
    });

    it("[BUILD-027] a choice set's budget that reads its own picks is a data problem", () => {
      check(
        {
          choiceSet: {
            id: "pick",
            budget: own("pick"),
            filter: { kind: "ENTITY_KIND_SKILL" },
          },
        },
        "pick",
        "count",
      );
    });

    it("[BUILD-027] a filter's maxLevel that reads its own picks is a data problem", () => {
      check(
        {
          choiceSet: {
            id: "pick",
            count: { constant: 1 },
            filter: { kind: "ENTITY_KIND_SKILL", maxLevel: own("pick") },
          },
        },
        "pick",
        "level bound",
      );
    });

    it("[BUILD-027] a grantLanguage choiceCount that reads its own picks is a data problem", () => {
      check(
        { grantLanguage: { fixed: [], choiceCount: own("pick") } },
        "pick",
        "count",
      );
    });
  });

  it("[BUILD-003] a slot of a granted entity carries the via it is given; the key prefixes it", () => {
    const s = state({ extra: [weapon()] });
    expect(
      openSlotsFor("class-feature.weapon", s, "character/class-feat-1@1")[0],
    ).toMatchObject({
      key: "character/class-feat-1@1>class-feature.weapon/traits@1",
      slot: "class-feature.weapon/traits",
      via: "character/class-feat-1@1",
      level: 1,
    });
  });
});
