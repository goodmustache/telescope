import type { JsonObject } from "@bufbuild/protobuf";
import { describe, expect, it } from "vitest";
import { breaksRule } from "../test/breaks-rule.ts";
import {
  choose,
  chooseFeatFor,
  loreAtLeast,
  feat,
  temporarily,
} from "../test/fixtures/build.ts";
import {
  entity,
  printedInReprint,
  progression,
  skill,
} from "../test/fixtures/index.ts";
import { checkPicks } from "./legality.ts";
import {
  entityDataProblems,
  entitySlots,
  entitySlotProblems,
  openCharacterSlots,
  openSlotsFor,
  type SlotDef,
  toChoices,
} from "./slots.ts";
import { mirror } from "../test/fixtures/training.ts";
import { TemporaryLimit } from "@goodmustache/sf2e-schema/ts/sf2e/v1/effect_pb.js";
import { type StateInput, testState } from "./slots.testing.ts";
import { casterJson } from "./spellcasting.testing.ts";
import { instanceKey, type State, type Training } from "./state.ts";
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
    expect(
      checkPicks(slot, [{ lore: "Mining" }], s).problems.map((p) => p.message),
    ).toEqual([
      'Pick {"lore":"Mining"} is not legal in slot "background.trainer/train": the slot takes a skill.',
    ]);
    const later = trained(trainer("ON_REDUNDANT_CHOOSE_SKILL"), {}, [
      { selector: "skill.brawn", rank: 1, source: "class.fixture", order: 7 },
    ]);
    expect(openSlotsFor("background.trainer", later)).toEqual([]);
  });

  describe("temporary trainings", () => {
    const by = (
      name: string,
      order: number,
      temporary?: TemporaryLimit,
    ): Training => ({
      selector: `skill.${name}`,
      rank: 1,
      source: "ancestry.fixture",
      order,
      ...(temporary === undefined ? {} : { temporary }),
    });
    const FOR_NOW = TemporaryLimit.PERMANENT_OPTIONS;
    const chooses = trainer("ON_REDUNDANT_CHOOSE_SKILL");
    const effectsOf = (made: JsonObject) => made["effects"] as JsonObject[];
    const brief = {
      ...chooses,
      effects: effectsOf(chooses).map((e) => temporarily(e)),
    };
    const options = (s: State) =>
      openSlotsFor("background.trainer", s).map((c) => c.options);

    it("[BUILD-014] a temporary training makes no permanent grant redundant, and a permanent one beside it still does", () => {
      expect(options(trained(chooses, {}, [by("brawn", 1, FOR_NOW)]))).toEqual(
        [],
      );
      expect(
        options(
          trained(chooses, {}, [by("brawn", 1, FOR_NOW), by("brawn", 2)]),
        ),
      ).toEqual([["skill.finesse", "skill.insight"]]);
    });

    it("[BUILD-014] a grant of either kind is redundant only against a training of its rank", () => {
      const expert = (made: JsonObject) => ({
        ...made,
        effects: effectsOf(made).map((e) => ({
          ...e,
          grantProficiency: {
            ...(e["grantProficiency"] as JsonObject),
            rank: "PROFICIENCY_RANK_EXPERT",
          },
        })),
      });
      for (const made of [chooses, brief]) {
        expect(options(trained(made, {}, []))).toEqual([]);
        expect(options(trained(expert(made), {}, [by("brawn", 1)]))).toEqual(
          [],
        );
      }
    });

    it("[BUILD-014] the slot of a permanent grant takes a skill that is trained only temporarily", () => {
      const s = trained(chooses, {}, [
        by("brawn", 1),
        by("finesse", 1, FOR_NOW),
      ]);
      expect(options(s)).toEqual([["skill.finesse", "skill.insight"]]);
      const slot = must(openSlotsFor("background.trainer", s)[0]);
      expect(checkPicks(slot, ["skill.finesse"], s).problems).toEqual([]);
    });

    it("[BUILD-014] a temporary grant is redundant against either kind, and its slot takes neither", () => {
      const s = trained(brief, {}, [
        by("brawn", 1, FOR_NOW),
        by("finesse", 1, FOR_NOW),
      ]);
      expect(options(s)).toEqual([["skill.insight"]]);
      const slot = must(openSlotsFor("background.trainer", s)[0]);
      expect(checkPicks(slot, ["skill.finesse"], s).legal).toEqual([]);
      expect(options(trained(brief, {}, [by("brawn", 1)]))).toEqual([
        ["skill.finesse", "skill.insight"],
      ]);
    });

    it("[BUILD-014] what a temporary instance trains is judged as temporary", () => {
      const s = trained(chooses, {}, [by("brawn", 1, FOR_NOW)]);
      const instances = new Map(
        [...s.granted].map(([id, g]) => [
          instanceKey({ entityId: id }),
          { ...g, owner: { entityId: id }, temporary: FOR_NOW },
        ]),
      );
      expect(options({ ...s, instances })).toEqual([
        ["skill.finesse", "skill.insight"],
      ]);
    });

    it("[BUILD-014] a mirror of temporary and permanent ranks counts as each of them", () => {
      const dc = (rank: number, temporary?: TemporaryLimit) => ({
        ...by("dc", 1, temporary),
        selector: "class-dc",
        rank,
      });
      const mirrored = (
        made: JsonObject,
        ranks: Training[],
        to: string,
        trainings: Training[] = [],
      ) =>
        options({
          ...trained(made, {}, [...ranks, ...trainings]),
          mirrors: [
            mirror(
              { target: "CLASS_DC" },
              { target: "SKILL", key: `skill.${to}` },
              { order: 1 },
            ),
          ],
        });
      const both = [dc(1), dc(2, FOR_NOW)];
      const FREE = [["skill.finesse", "skill.insight"]];
      expect(mirrored(chooses, [dc(1, FOR_NOW)], "brawn")).toEqual([]);
      expect(mirrored(chooses, both, "brawn")).toEqual(FREE);
      const trains = [by("brawn", 1)];
      expect(mirrored(chooses, [dc(1, FOR_NOW)], "finesse", trains)).toEqual(
        FREE,
      );
      expect(mirrored(chooses, both, "finesse", trains)).toEqual([
        ["skill.insight"],
      ]);
      expect(mirrored(brief, [dc(1, FOR_NOW)], "finesse", trains)).toEqual([
        ["skill.insight"],
      ]);
    });

    it("[BUILD-014] a Lore grant on the topic of a temporary choice is redundant against a temporary training", () => {
      const lorist = (choice: JsonObject) =>
        entity("background.trainer", {
          background: {},
          effects: [
            choice,
            {
              id: "train",
              activation: PASSIVE,
              grantProficiency: {
                selector: {
                  target: "SELECTOR_TARGET_SKILL",
                  key: "skill.lore",
                },
                rank: "PROFICIENCY_RANK_TRAINED",
                onRedundant: "ON_REDUNDANT_CHOOSE_SKILL",
              },
            },
          ],
        });
      const topic = {
        id: "topic",
        activation: PASSIVE,
        choiceSet: {
          id: "topic",
          count: { constant: 1 },
          explicit: { ids: ["skill.lore"] },
          allowLoreTopic: true,
        },
      };
      const opened = (choice: JsonObject) =>
        openSlotsFor(
          "background.trainer",
          trained(
            lorist(choice),
            { "background.trainer/topic@1": [{ lore: "Mining" }] },
            [{ ...by("brawn", 1, FOR_NOW), selector: "lore.mining" }],
          ),
        ).map((c) => c.slot);
      const TOPIC = "background.trainer/topic";
      expect(opened(topic)).toEqual([TOPIC]);
      expect(opened(temporarily(topic))).toEqual([
        TOPIC,
        "background.trainer/train",
      ]);
    });

    it("[BUILD-014] a slot of each kind on the same trainings keeps its own options", () => {
      const s = testState({
        entities: [...common(), brief],
        granted: { "background.trainer": { order: 3 } },
        picks: { "character/class@1": ["class.fixture"] },
        trainings: [by("brawn", 1), by("finesse", 1, FOR_NOW)],
      });
      const added = () =>
        byKey(openCharacterSlots(s), "character/additional-skills@1")?.options;
      expect(added()).toEqual(["skill.finesse", "skill.insight"]);
      expect(options(s)).toEqual([["skill.insight"]]);
      expect(added()).toEqual(["skill.finesse", "skill.insight"]);
    });

    it("[BUILD-013] additional skills take a skill or a Lore that is trained only temporarily", () => {
      const s = testState({
        entities: common(),
        picks: { "character/class@1": ["class.fixture"] },
        trainings: [
          by("brawn", 1, FOR_NOW),
          by("finesse", 1),
          { ...by("brawn", 1, FOR_NOW), selector: "lore.mining" },
        ],
      });
      const slot = must(
        byKey(openCharacterSlots(s), "character/additional-skills@1"),
      );
      expect(slot.options).toEqual(["skill.brawn", "skill.insight"]);
      const r = checkPicks(slot, ["skill.brawn", { lore: "Mining" }], s);
      expect(r.problems).toEqual([]);
      expect(checkPicks(slot, ["skill.finesse"], s).legal).toEqual([]);
    });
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
            explicit: { ids: ["skill.lore"] },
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
            explicit: { ids: ["skill.lore"] },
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

  describe("a replacement of any skill", () => {
    const ANY = "ON_REDUNDANT_CHOOSE_ANY_SKILL";
    /** What the grant trains, as its picks, all of it trained by the ancestry already. */
    const redundant = (...trains: Pick[]) =>
      testState({
        entities: [
          ...common(),
          entity("background.any", {
            background: {},
            effects: [
              {
                id: "pair",
                activation: PASSIVE,
                choiceSet: {
                  id: "pair",
                  count: { constant: trains.length },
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
                  onRedundant: ANY,
                  choiceId: "pair",
                },
              },
            ],
          }),
        ],
        granted: { "background.any": { order: 3 } },
        picks: { "background.any/pair@1": trains },
        trainings: ["skill.brawn", "lore.mining"].map((selector) => ({
          selector,
          rank: 1,
          source: "ancestry.fixture",
          order: 1,
        })),
      });
    const slotOf = (s: State) =>
      must(byKey(openSlotsFor("background.any", s), "background.any/train@1"));

    it.each<[string, Pick]>([
      ["skill", "skill.brawn"],
      ["Lore", { lore: "Mining" }],
    ])(
      "[BUILD-014] a redundant %s is replaced by an untrained skill or Lore topic, and by nothing trained",
      (_, trains) => {
        const s = redundant(trains);
        const slot = slotOf(s);
        expect(slot).toEqual({
          key: "background.any/train@1",
          slot: "background.any/train",
          level: 1,
          grantor: "background.any",
          kind: "skill",
          count: 1,
          optional: false,
          options: ["skill.finesse", "skill.insight"],
          freeLore: true,
          loreTopics: [],
          picks: [],
          complete: false,
        });
        for (const pick of [...slot.options, { lore: "Piloting" }])
          expect(checkPicks(slot, [pick], s)).toEqual({
            legal: [pick],
            problems: [],
          });
        for (const pick of ["skill.brawn", { lore: "mining" }]) {
          const { legal, problems } = checkPicks(slot, [pick], s);
          expect(legal).toEqual([]);
          expect(problems.map((p) => [p.kind, p.message])).toEqual([
            [
              "illegal-pick",
              `Pick ${JSON.stringify(pick)} is not legal in slot "background.any/train": it is already trained.`,
            ],
          ]);
        }
      },
    );

    it("[BUILD-014] two redundant trainings take two picks, each a skill or a Lore topic in any order", () => {
      const s = redundant("skill.brawn", { lore: "Mining" });
      const slot = slotOf(s);
      expect(slot).toMatchObject({
        kind: "skill",
        count: 2,
        freeLore: true,
        complete: false,
      });
      const picks: Pick[][] = [
        ["skill.finesse", { lore: "Piloting" }],
        [{ lore: "Piloting" }, "skill.finesse"],
        ["skill.finesse", "skill.insight"],
        [{ lore: "Piloting" }, { lore: "Docking" }],
      ];
      for (const pair of picks)
        expect(checkPicks(slot, pair, s)).toEqual({
          legal: pair,
          problems: [],
        });
    });

    it("[BUILD-014] opens nothing while the skill is not trained earlier, and says what redundancy does", () => {
      const s = trained(trainer(ANY), {}, []);
      expect(openSlotsFor("background.trainer", s)).toEqual([]);
      expect(entityDataProblems("background.trainer", s)).toEqual([]);
    });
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
    breaksRule("string.pattern");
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
    breaksRule("string.pattern");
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
    const full = state({
      extra: [weapon(true)],
      picks: { "class-feature.weapon/traits@1": [{ option: "reach" }] },
    });
    expect(openSlotsFor("class-feature.weapon", full)[0]).toMatchObject({
      complete: true,
    });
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
    breaksRule("required"); // A choice of only Lore topics has no `options`.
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

  describe("feats for a skill", () => {
    const has = (key: string, target = "SKILL"): JsonObject => ({
      term: {
        kind: "TERM_KIND_PROFICIENCY_AT_LEAST",
        selector: { target: `SELECTOR_TARGET_${target}`, key },
        rank: "PROFICIENCY_RANK_TRAINED",
      },
    });
    const all = (...items: JsonObject[]): JsonObject => ({ all: { items } });
    const any = (...items: JsonObject[]): JsonObject => ({ any: { items } });
    const needs = (name: string, prerequisites?: JsonObject) =>
      feat(
        `feat.${name}`,
        "SKILL",
        prerequisites === undefined ? {} : { prerequisites },
      );
    const offered = (feats: JsonObject[], extra: JsonObject = {}) => {
      const s = state({
        extra: [
          entity("background.chooser", {
            background: {},
            effects: [chooseFeatFor("for", "skill.brawn", extra)],
          }),
          ...feats,
        ],
      });
      const slot = must(openSlotsFor("background.chooser", s)[0]);
      for (const { id } of feats as { id: string }[])
        expect(checkPicks(slot, [id], s).legal).toEqual(
          slot.options.includes(id) ? [id] : [],
        );
      return slot.options;
    };

    it("[BUILD-016] prerequisiteSkillId offers a feat whose prerequisites need the skill, also beside what is no skill", () => {
      const feats = { kind: "TERM_KIND_HAS_ENTITY", value: "feat.none" };
      expect(
        offered([
          needs("brawny", has("skill.brawn")),
          needs("more", all(has("skill.brawn"), { term: feats })),
          needs("or-feat", any({ term: feats }, has("skill.brawn"))),
          needs(
            "ranks",
            any(has("skill.brawn"), all(has("skill.brawn"), { term: feats })),
          ),
          needs(
            "unless",
            all(has("skill.brawn"), { not: has("skill.finesse") }),
          ),
          needs("finesse", has("skill.finesse")),
        ]),
      ).toEqual([
        "feat.brawny",
        "feat.more",
        "feat.or-feat",
        "feat.ranks",
        "feat.unless",
      ]);
    });

    it("[BUILD-016] prerequisiteSkillId leaves out a feat that names the skill and another one, whether it needs both or either", () => {
      const lore = loreAtLeast("Underworld");
      expect(
        offered([
          needs("both", all(has("skill.finesse"), has("skill.brawn"))),
          needs("either", any(has("skill.brawn"), has("skill.finesse"))),
          needs("lore", any(has("skill.brawn"), lore)),
          needs("deep", all(has("skill.brawn"), any(has("skill.brawn"), lore))),
        ]),
      ).toEqual([]);
    });

    it("[BUILD-016] prerequisiteSkillId leaves out a feat without a proficiency term on the skill, or with one only under not", () => {
      const term = (body: JsonObject): JsonObject => ({ term: body });
      expect(
        offered([
          needs("none"),
          feat("feat.prose", "SKILL", {
            prerequisitesText: text("trained in at least one skill"),
          }),
          needs("without", { not: has("skill.brawn") }),
          needs("nested", all({ not: has("skill.brawn") })),
          needs("gear", has("skill.brawn", "CLASS_DC")),
          needs(
            "owns",
            term({ kind: "TERM_KIND_HAS_ENTITY", value: "skill.brawn" }),
          ),
          needs(
            "stray",
            term({
              kind: "TERM_KIND_HAS_ENTITY",
              value: "feat.none",
              selector: { target: "SELECTOR_TARGET_SKILL", key: "skill.brawn" },
            }),
          ),
          needs("strong", {
            compare: {
              lhs: { ref: { kind: "REF_KIND_LEVEL" } },
              op: "COMPARE_OP_GE",
              rhs: { constant: 1 },
            },
          }),
        ]),
      ).toEqual([]);
    });

    it("[BUILD-016] prerequisiteSkillId's refusal says why", () => {
      const s = state({
        extra: [
          entity("background.chooser", {
            background: {},
            effects: [chooseFeatFor("for", "skill.brawn")],
          }),
          needs("finesse", has("skill.finesse")),
        ],
      });
      const slot = must(openSlotsFor("background.chooser", s)[0]);
      expect(
        checkPicks(slot, ["feat.finesse"], s).problems.map((p) => p.message),
      ).toEqual([
        'Pick "feat.finesse" is not legal in slot "background.chooser/for": it is not a feat for the slot\'s skill.',
      ]);
    });
  });

  it("[BUILD-063] a language slot offers no language that is known or picked elsewhere, and still its own picks", () => {
    const language = { kind: "ENTITY_KIND_LANGUAGE" };
    const one = { choiceCount: { constant: 1 } };
    const s = testState({
      entities: [
        entity("background.speaker", {
          background: {},
          effects: [
            { id: "talk-1", activation: PASSIVE, grantLanguage: one },
            { id: "talk-2", activation: PASSIVE, grantLanguage: one },
            {
              id: "favorite",
              activation: PASSIVE,
              choiceSet: {
                id: "favorite",
                count: { constant: 1 },
                filter: language,
              },
            },
          ],
        }),
        ...["hum", "pop", "tap", "zip"].map((name) =>
          entity(`language.${name}`, { language: {} }),
        ),
      ],
      picks: {
        "background.speaker/talk-1@1": ["language.pop"],
        "background.speaker/talk-2@1": ["language.zip"],
      },
      fixedLanguages: {
        permanent: ["language.hum"],
        temporary: ["language.tap"],
      },
    });
    const { defs } = entitySlots("background.speaker", s);
    const judged = { ...s, openDefs: new Map(defs.map((d) => [d.key, d])) };
    expect(
      Object.fromEntries(
        openSlotsFor("background.speaker", judged).map((c) => [
          c.slot,
          c.options,
        ]),
      ),
    ).toEqual({
      "background.speaker/talk-1": ["language.pop", "language.tap"],
      "background.speaker/talk-2": ["language.tap", "language.zip"],
      "background.speaker/favorite": [
        "language.hum",
        "language.pop",
        "language.tap",
        "language.zip",
      ],
    });
  });

  describe("reprinted languages", () => {
    const WHY =
      "it is a reprinted language, which only an effect that names it gives";
    const tongues = [
      entity("language.hum", { language: {} }),
      printedInReprint(entity("language.old", { language: {} })),
    ];
    const refusal = (effects: JsonObject[], id: string, pick: string) => {
      const s = state({
        extra: [
          ...tongues,
          entity("background.speaker", { background: {}, effects }),
        ],
      });
      const slot = must(
        byKey(
          openSlotsFor("background.speaker", s),
          `background.speaker/${id}@1`,
        ),
      );
      expect(slot.options).toContain("language.hum");
      expect(slot.options).not.toContain("language.old");
      return checkPicks(slot, [pick], s).problems.map((p) => p.message);
    };
    const refused = (id: string) => [
      `Pick "language.old" is not legal in slot "background.speaker/${id}": ${WHY}.`,
    ];

    it("[BUILD-026] an open language pick neither offers nor takes one", () => {
      const open = [
        {
          id: "talk",
          activation: PASSIVE,
          grantLanguage: { choiceCount: { constant: 1 } },
        },
      ];
      expect(refusal(open, "talk", "language.old")).toEqual(refused("talk"));
      expect(refusal(open, "talk", "language.hum")).toEqual([]);
    });

    it("[BUILD-016] a filter neither offers nor takes one, whether or not it names the kind", () => {
      const of = (filter: JsonObject) => [
        {
          id: "talk",
          activation: PASSIVE,
          choiceSet: { id: "talk", filter },
        },
      ];
      for (const filter of [{ kind: "ENTITY_KIND_LANGUAGE" }, {}])
        expect(refusal(of(filter), "talk", "language.old")).toEqual(
          refused("talk"),
        );
    });

    it("[BUILD-016] an entity of another kind that is reprinted stays on offer", () => {
      const s = state({
        extra: [
          printedInReprint(feat("feat.plain", "GENERAL")),
          entity("background.chooser", {
            background: {},
            effects: [choose("any", "FEAT")],
          }),
        ],
      });
      expect(openSlotsFor("background.chooser", s)[0]?.options).toEqual([
        "feat.plain",
      ]);
    });
  });

  describe("rituals, actions and materials", () => {
    const WHY = {
      ritual: "it is a ritual, which no filter offers",
      action: "it is an action, which no filter offers",
      material: "it is a material, which no filter offers",
    };
    const all = Object.keys(WHY).map((body) => [
      body,
      `ENTITY_KIND_${body.toUpperCase()}`,
    ]);

    it.each([
      ["a filter without a kind", () => ({}), ["feat.plain"]],
      ["a filter that names the kind", (kind: string) => ({ kind }), []],
      [
        "an alternative that names the kind",
        (kind: string) => ({ anyOf: [{ kind }, { kind: "ENTITY_KIND_FEAT" }] }),
        ["feat.plain"],
      ],
    ])(
      "[BUILD-016] %s neither offers nor accepts one",
      (_name, filterOf, offered) => {
        for (const [body, kind] of all) {
          const s = state({
            extra: [
              ...all.map(([b]) => entity(`${b!}.sample`, { [b!]: {} })),
              feat("feat.plain", "GENERAL"),
              entity("background.chooser", {
                background: {},
                effects: [
                  {
                    id: "any",
                    activation: PASSIVE,
                    choiceSet: {
                      id: "any",
                      filter: filterOf(kind!),
                    },
                  },
                ],
              }),
            ],
          });
          const slot = must(openSlotsFor("background.chooser", s)[0]);
          expect(
            slot.options?.filter(
              (id) => typeof id === "string" && /\.(sample|plain)$/.test(id),
            ),
          ).toEqual(offered);
          expect(
            checkPicks(slot, [`${body!}.sample`], s).problems.map(
              (p) => p.message,
            ),
          ).toEqual([
            `Pick "${body!}.sample" is not legal in slot "background.chooser/any": ${WHY[body as keyof typeof WHY]}.`,
          ]);
        }
      },
    );
  });

  describe("spell filters", () => {
    const PICKER = "background.spell-picker";
    const SPELL = { kind: "ENTITY_KIND_SPELL" };
    /** A state with a background that has these choices, by id, and the choice `id` on it. */
    const spells = (
      sets: Readonly<Record<string, JsonObject>>,
      input: Partial<StateInput> = {},
      more: { effects?: JsonObject[]; state?: Partial<State> } = {},
    ) => {
      const judged = state({
        ...input,
        entities: [
          ...casterJson(),
          ...(input.entities ?? []),
          entity(PICKER, {
            background: {},
            effects: [
              ...Object.entries(sets).map(([id, options]) => ({
                id,
                activation: PASSIVE,
                choiceSet: { id, count: { constant: 1 }, ...options },
              })),
              ...(more.effects ?? []),
            ],
          }),
        ],
      });
      const s: State = { ...judged, ...more.state };
      const choice = (id: string) =>
        must(byKey(openSlotsFor(PICKER, s), `${PICKER}/${id}@1`));
      return {
        options: (id: string) => choice(id).options,
        complete: (id: string) => choice(id).complete,
        /** Why the choice refuses `pick`; undefined when it takes it. */
        refusal: (id: string, pick: Pick) =>
          checkPicks(choice(id), [pick], s).problems[0]?.message,
      };
    };
    const refused = (id: string, pick: Pick, reason: string) =>
      `Pick ${JSON.stringify(pick)} is not legal in slot "${PICKER}/${id}": ${reason}.`;
    const CANTRIPS = ["cinder", "drip", "mist", "spark", "steam", "warmth"];
    const RANKED = [
      "beacon",
      "eddy",
      "flare",
      "kindle",
      "scald",
      "smolder",
      "undertow",
      "wave",
    ];
    const ids = (names: readonly string[]) => names.map((n) => `spell.${n}`);

    it("[BUILD-056] cantrip takes only cantrips when true, only other spells when false, and both when unset", () => {
      const r = spells({
        only: { filter: { ...SPELL, spell: { cantrip: true } } },
        others: { filter: { ...SPELL, spell: { cantrip: false } } },
        both: { filter: { ...SPELL, spell: {} } },
      });
      expect(r.options("only")).toEqual(ids(CANTRIPS));
      expect(r.options("others")).toEqual(ids(RANKED));
      expect(r.options("both")).toEqual(
        ids([...CANTRIPS, ...RANKED].toSorted()),
      );
      expect(r.refusal("only", "spell.flare")).toBe(
        refused("only", "spell.flare", "it is not a cantrip"),
      );
      expect(r.refusal("others", "spell.spark")).toBe(
        refused("others", "spell.spark", "it is a cantrip"),
      );
    });

    describe("traditionChoice", () => {
      const sets = {
        tradition: { filter: { kind: "ENTITY_KIND_TRADITION" } },
        cantrip: {
          filter: {
            ...SPELL,
            spell: { cantrip: true, traditionChoice: "tradition" },
          },
        },
      };

      it("[BUILD-056] offers the list of the tradition picked there, with a spell that is also on another", () => {
        const r = spells(sets, {
          picks: { [`${PICKER}/tradition@1`]: ["tradition.tide"] },
        });
        expect(r.options("cantrip")).toEqual(ids(["drip", "mist", "steam"]));
        expect(r.refusal("cantrip", "spell.steam")).toBeUndefined();
        expect(r.refusal("cantrip", "spell.spark")).toBe(
          refused(
            "cantrip",
            "spell.spark",
            "it is not of the slot's tradition",
          ),
        );
      });

      it("[BUILD-056] before that pick the choice offers nothing, keeps a stored pick and stays incomplete", () => {
        const r = spells(sets, {
          picks: { [`${PICKER}/cantrip@1`]: ["spell.spark"] },
        });
        expect(r.options("cantrip")).toEqual([]);
        expect(r.refusal("cantrip", "spell.spark")).toBeUndefined();
        expect(r.complete("cantrip")).toBe(false);
        const known = spells(sets, {
          picks: {
            [`${PICKER}/tradition@1`]: ["tradition.ember"],
            [`${PICKER}/cantrip@1`]: ["spell.spark"],
          },
        });
        expect(known.complete("cantrip")).toBe(true);
      });
    });

    it("[BUILD-056][BUILD-017] pickRank offers each spell at each rank from its own through maxLevel, and takes no id", () => {
      const ranked = (max: number) => ({
        filter: {
          ...SPELL,
          maxLevel: { constant: max },
          traditionId: "tradition.ember",
          spell: { cantrip: false, pickRank: true },
        },
      });
      const r = spells({ one: ranked(1), two: ranked(2) });
      expect(r.options("one")).toEqual([
        { spell: "spell.flare", rank: 1 },
        { spell: "spell.scald", rank: 1 },
        { spell: "spell.smolder", rank: 1 },
      ]);
      expect(r.options("two")).toEqual([
        { spell: "spell.beacon", rank: 2 },
        { spell: "spell.flare", rank: 1 },
        { spell: "spell.flare", rank: 2 },
        { spell: "spell.scald", rank: 1 },
        { spell: "spell.scald", rank: 2 },
        { spell: "spell.smolder", rank: 1 },
        { spell: "spell.smolder", rank: 2 },
      ]);
      const cases: [string, Pick, string | undefined][] = [
        ["one", { spell: "spell.flare", rank: 1 }, undefined],
        ["two", { spell: "spell.flare", rank: 2 }, undefined],
        ["one", "spell.flare", "the slot takes a spell with a rank"],
        [
          "one",
          { spell: "spell.flare", rank: 2 },
          "its rank is above the slot's",
        ],
        [
          "two",
          { spell: "spell.beacon", rank: 1 },
          "its rank is below the spell's own",
        ],
        [
          "one",
          { spell: "spell.wave", rank: 1 },
          "it is not of the slot's tradition",
        ],
        ["one", { spell: "spell.gone", rank: 1 }, "it is not in the ruleset"],
      ];
      for (const [id, pick, reason] of cases)
        expect(r.refusal(id, pick)).toBe(
          reason === undefined ? undefined : refused(id, pick, reason),
        );
    });

    it("[BUILD-017] without pickRank a spell is picked by its id only", () => {
      const r = spells({ plain: { filter: SPELL } });
      const pick = { spell: "spell.flare", rank: 1 };
      expect(r.refusal("plain", pick)).toBe(
        refused("plain", pick, "the slot does not take this kind of pick"),
      );
      expect(r.refusal("plain", "spell.flare")).toBeUndefined();
    });

    it("[BUILD-016] matchesChoice offers the spell that a choice with pickRank picked", () => {
      const r = spells(
        {
          first: {
            filter: {
              ...SPELL,
              maxLevel: { constant: 1 },
              spell: { pickRank: true },
            },
          },
          again: { filter: { ...SPELL, matchesChoice: "first" } },
        },
        {
          picks: {
            [`${PICKER}/first@1`]: [{ spell: "spell.flare", rank: 1 }],
          },
        },
      );
      expect(r.options("again")).toEqual(["spell.flare"]);
    });

    it("[BUILD-016] anyOf takes what one of its filters takes, and the outer filter still applies", () => {
      const marked = (name: string, cantrip: boolean) =>
        entity(`spell.${name}`, {
          traits: [{ name: "mental" }],
          spell: { rank: 1, cantrip },
        });
      const r = spells(
        {
          either: {
            filter: {
              ...SPELL,
              spell: { cantrip: true },
              anyOf: [
                { traits: ["mental"] },
                { traditionId: "tradition.tide" },
              ],
            },
          },
        },
        { entities: [marked("hum", true), marked("roar", false)] },
      );
      expect(r.options("either")).toEqual(
        ids(["drip", "hum", "mist", "steam"]),
      );
      expect(r.refusal("either", "spell.spark")).toBe(
        refused(
          "either",
          "spell.spark",
          "it matches none of the slot's alternatives",
        ),
      );
      expect(r.refusal("either", "spell.roar")).toBe(
        refused("either", "spell.roar", "it is not a cantrip"),
      );
    });

    it("[BUILD-056] a filter in anyOf that reads an unknown tradition keeps the whole choice waiting", () => {
      const r = spells(
        {
          tradition: { filter: { kind: "ENTITY_KIND_TRADITION" } },
          either: {
            filter: {
              ...SPELL,
              anyOf: [
                { traits: ["mental"] },
                { ...SPELL, spell: { traditionChoice: "tradition" } },
              ],
            },
          },
        },
        { picks: { [`${PICKER}/either@1`]: ["spell.spark"] } },
      );
      expect(r.options("either")).toEqual([]);
      expect(r.refusal("either", "spell.spark")).toBeUndefined();
      expect(r.complete("either")).toBe(false);
    });

    /** The granted entities of a singer, without a connection and so without a tradition. */
    const SINGER = {
      "class.singer": { order: 1 },
      "class-feature.singing": { order: 2 },
    };
    const TIDE = { ...SINGER, "subclass.tide-choir": { order: 3 } };
    const ENGRAVER = {
      "class.engraver": { order: 1 },
      "class-feature.engraving": { order: 2 },
    };
    const CLASS_ENTRY = { classEntry: true };
    const SUNG = "class-feature.singing/cantrips@1";

    describe("traditionOf", () => {
      const sets = {
        cantrip: {
          filter: {
            ...SPELL,
            spell: { cantrip: true, traditionOf: CLASS_ENTRY },
          },
        },
      };

      it("[BUILD-056] offers only the list of the entry's tradition", () => {
        const r = spells(sets, { granted: TIDE });
        expect(r.options("cantrip")).toEqual(ids(["drip", "mist", "steam"]));
        expect(r.refusal("cantrip", "spell.spark")).toBe(
          refused(
            "cantrip",
            "spell.spark",
            "it is not of the slot's tradition",
          ),
        );
      });

      it("[BUILD-056][BUILD-017] takes a spell at a rank only from the list of the entry's tradition", () => {
        const r = spells(
          {
            ranked: {
              filter: {
                ...SPELL,
                maxLevel: { constant: 1 },
                spell: {
                  cantrip: false,
                  pickRank: true,
                  traditionOf: CLASS_ENTRY,
                },
              },
            },
          },
          { granted: TIDE },
        );
        const flare = { spell: "spell.flare", rank: 1 };
        expect(
          r.refusal("ranked", { spell: "spell.wave", rank: 1 }),
        ).toBeUndefined();
        expect(r.refusal("ranked", flare)).toBe(
          refused("ranked", flare, "it is not of the slot's tradition"),
        );
      });

      it.each([
        ["without a tradition", SINGER],
        ["that the character lacks", {}],
      ])(
        "[BUILD-056] with an entry %s it offers nothing, keeps a stored pick and stays incomplete",
        (_, granted) => {
          const r = spells(sets, {
            granted,
            picks: { [`${PICKER}/cantrip@1`]: ["spell.spark"] },
          });
          expect(r.options("cantrip")).toEqual([]);
          expect(r.refusal("cantrip", "spell.spark")).toBeUndefined();
          expect(r.refusal("cantrip", "spell.flare")).toBe(
            refused("cantrip", "spell.flare", "it is not a cantrip"),
          );
          expect(r.complete("cantrip")).toBe(false);
        },
      );
    });

    describe("notTraditionOf", () => {
      const sets = {
        other: {
          filter: {
            kind: "ENTITY_KIND_TRADITION",
            notTraditionOf: CLASS_ENTRY,
          },
        },
      };

      it("[BUILD-056] offers every tradition but the entry's", () => {
        const r = spells(sets, { granted: TIDE });
        expect(r.options("other")).toEqual(["tradition.ember"]);
        expect(r.refusal("other", "tradition.tide")).toBe(
          refused("other", "tradition.tide", "it is the entry's own tradition"),
        );
      });

      it.each([
        ["without a tradition", SINGER],
        ["that the character lacks", {}],
      ])(
        "[BUILD-056] with an entry %s it offers nothing, keeps a stored pick and stays incomplete",
        (_, granted) => {
          const r = spells(sets, {
            granted,
            picks: { [`${PICKER}/other@1`]: ["tradition.tide"] },
          });
          expect(r.options("other")).toEqual([]);
          expect(r.refusal("other", "tradition.tide")).toBeUndefined();
          expect(r.complete("other")).toBe(false);
        },
      );
    });

    describe("pickedIn", () => {
      const sets = {
        old: {
          filter: { ...SPELL, spell: { cantrip: true, pickedIn: CLASS_ENTRY } },
        },
      };

      it("[BUILD-056] offers only what the player picked for a spontaneous entry, not its fixed spells", () => {
        const r = spells(sets, {
          granted: TIDE,
          picks: {
            [SUNG]: ["spell.mist", "spell.steam"],
            "class-feature.singing/rank-1@1": ["spell.eddy"],
          },
        });
        expect(r.options("old")).toEqual(ids(["mist", "steam"]));
        expect(r.refusal("old", "spell.drip")).toBe(
          refused(
            "old",
            "spell.drip",
            "it is not one of the entry's picked spells",
          ),
        );
        expect(r.complete("old")).toBe(false);
      });

      it("[BUILD-056] waits for the choices of a spontaneous entry", () => {
        const r = spells(sets, { granted: TIDE });
        expect(r.options("old")).toEqual([]);
        expect(r.complete("old")).toBe(false);
      });

      it.each([
        ["prepared", ENGRAVER],
        ["absent", {}],
      ])(
        "[BUILD-056] adds no limit when the entry is %s, and is complete without a pick",
        (_, granted) => {
          const r = spells(sets, { granted });
          expect(r.options("old")).toEqual(ids(CANTRIPS));
          expect(r.complete("old")).toBe(true);
        },
      );

      it.each<[string, JsonObject]>([
        ["no choice", {}],
        ["only the choice itself", { choiceIds: ["old"] }],
      ])(
        "[BUILD-056] adds no limit when %s joins the spontaneous entry, and is complete without a pick",
        (_, joined) => {
          const r = spells(
            {
              old: {
                filter: {
                  ...SPELL,
                  spell: { cantrip: true, pickedIn: { entryId: "fixed" } },
                },
              },
            },
            { granted: { [PICKER]: { order: 1 } } },
            {
              effects: [
                {
                  id: "fixed",
                  activation: PASSIVE,
                  grantSpellcasting: {
                    id: "fixed",
                    kind: "SPELLCASTING_KIND_SPONTANEOUS",
                    spellIds: ["spell.mist"],
                    ...joined,
                  },
                },
              ],
            },
          );
          expect(r.options("old")).toEqual(ids(CANTRIPS));
          expect(r.refusal("old", "spell.spark")).toBeUndefined();
          expect(r.complete("old")).toBe(true);
        },
      );

      it.each<[string, JsonObject, Record<string, { order: number }>, boolean]>(
        [
          ["a prepared entry", CLASS_ENTRY, ENGRAVER, true],
          ["an absent entry", CLASS_ENTRY, {}, true],
          [
            "an entry that no choice joins",
            { entryId: "fixed" },
            { [PICKER]: { order: 1 } },
            true,
          ],
          ["a spontaneous entry that choices join", CLASS_ENTRY, TIDE, false],
        ],
      )(
        "[BUILD-056] with a tradition that isn't known, it offers nothing for %s, and is complete only when it needs no pick",
        (_, pickedIn, granted, complete) => {
          const r = spells(
            {
              old: {
                filter: {
                  ...SPELL,
                  spell: {
                    cantrip: true,
                    pickedIn,
                    traditionOf: { entryId: "lacking" },
                  },
                },
              },
            },
            { granted, picks: { [SUNG]: ["spell.mist"] } },
            {
              effects: [
                {
                  id: "fixed",
                  activation: PASSIVE,
                  grantSpellcasting: {
                    id: "fixed",
                    kind: "SPELLCASTING_KIND_SPONTANEOUS",
                    spellIds: ["spell.mist"],
                  },
                },
              ],
            },
          );
          expect(r.options("old")).toEqual([]);
          expect(r.complete("old")).toBe(complete);
        },
      );

      it("[BUILD-056] a pick that a preset made is not the player's", () => {
        const r = spells(
          sets,
          { granted: TIDE, picks: { [SUNG]: ["spell.mist"] } },
          {
            state: {
              openDefs: new Map([
                [
                  SUNG,
                  {
                    key: SUNG,
                    preset: { picks: ["spell.mist"], complete: true },
                  } as unknown as SlotDef,
                ],
              ]),
            },
          },
        );
        expect(r.options("old")).toEqual([]);
      });

      it("[BUILD-056] the spell that replaces the pick is not offered for it", () => {
        const r = spells(
          { ...sets, new: { filter: { ...SPELL, spell: { cantrip: true } } } },
          {
            granted: { ...TIDE, [PICKER]: { order: 4 } },
            picks: {
              [SUNG]: ["spell.mist"],
              [`${PICKER}/new@1`]: ["spell.spark"],
            },
          },
          {
            effects: [
              {
                id: "swap",
                activation: PASSIVE,
                grantSpells: {
                  entry: CLASS_ENTRY,
                  choiceIds: ["new"],
                  replacesChoice: "old",
                },
              },
            ],
          },
        );
        expect(r.options("old")).toEqual(["spell.mist"]);
      });
    });

    describe("a spell the entry has", () => {
      const LAST = {
        id: "last",
        activation: PASSIVE,
        grantSpells: {
          entry: CLASS_ENTRY,
          choiceIds: ["pick", "listed", "ranked"],
        },
      };
      const sets = {
        pick: { filter: { ...SPELL, spell: { cantrip: true } } },
        listed: { explicit: { ids: ids(["drip", "mist"]) } },
        ranked: {
          filter: {
            ...SPELL,
            maxLevel: { constant: 2 },
            traditionId: "tradition.tide",
            spell: { cantrip: false, pickRank: true },
          },
        },
      };
      const granted = { ...TIDE, [PICKER]: { order: 4 } };
      const HAS = "the entry already has it";

      it("[BUILD-056] refuses what the subclass grants, at that rank only", () => {
        const r = spells(sets, { granted }, { effects: [LAST] });
        expect(r.refusal("pick", "spell.drip")).toBe(
          refused("pick", "spell.drip", HAS),
        );
        expect(r.refusal("listed", "spell.drip")).toBe(
          refused("listed", "spell.drip", HAS),
        );
        const wave = (rank: number) => ({ spell: "spell.wave", rank });
        expect(r.refusal("ranked", wave(1))).toBe(
          refused("ranked", wave(1), HAS),
        );
        expect(r.refusal("ranked", wave(2))).toBeUndefined();
      });

      it("[BUILD-056] still offers a spell that it refuses as a repeat", () => {
        const r = spells(sets, { granted }, { effects: [LAST] });
        const wave = { spell: "spell.wave", rank: 1 };
        expect(r.options("pick")).toEqual(ids(CANTRIPS));
        expect(r.options("listed")).toEqual(ids(["drip", "mist"]));
        expect(r.options("ranked")).toContainEqual(wave);
        expect([
          r.refusal("pick", "spell.drip"),
          r.refusal("listed", "spell.drip"),
          r.refusal("ranked", wave),
        ]).toEqual([
          refused("pick", "spell.drip", HAS),
          refused("listed", "spell.drip", HAS),
          refused("ranked", wave, HAS),
        ]);
      });

      it("[BUILD-056] refuses the pick of an earlier choice, and not the earlier pick", () => {
        const r = spells(
          sets,
          {
            granted,
            picks: {
              [`${PICKER}/listed@1`]: ["spell.mist"],
              [`${PICKER}/pick@1`]: ["spell.mist"],
            },
          },
          { effects: [LAST] },
        );
        expect(r.refusal("listed", "spell.mist")).toBeUndefined();
        expect(r.refusal("pick", "spell.mist")).toBe(
          refused("pick", "spell.mist", HAS),
        );
      });

      it("[BUILD-056] refuses a repeat also while the tradition is not known", () => {
        const r = spells(
          {
            pick: {
              filter: { ...SPELL, spell: { traditionChoice: "tradition" } },
            },
          },
          { granted },
          { effects: [LAST] },
        );
        expect(r.refusal("pick", "spell.drip")).toBe(
          refused("pick", "spell.drip", HAS),
        );
      });

      it("[BUILD-053] refuses a focus entry's spell at the rank the level gives it", () => {
        const leveled = { filter: { ...SPELL, spell: { cantrip: false } } };
        const r = spells(
          { a: leveled, b: leveled },
          {
            granted: { [PICKER]: { order: 1 } },
            picks: { [`${PICKER}/a@1`]: ["spell.wave"] },
          },
          {
            effects: [
              {
                id: "focus",
                activation: PASSIVE,
                grantSpellcasting: {
                  id: "focus",
                  kind: "SPELLCASTING_KIND_FOCUS",
                  choiceIds: ["a", "b"],
                },
              },
            ],
            state: { level: 5 as 1 },
          },
        );
        expect(r.refusal("b", "spell.wave")).toBe(
          refused("b", "spell.wave", HAS),
        );
      });

      it("[BUILD-056] a choice for another entry may repeat it", () => {
        const r = spells(sets, { granted });
        expect(r.refusal("pick", "spell.drip")).toBeUndefined();
      });
    });

    describe("a choice that nothing can be picked for yet", () => {
      const CHILD = "feat.child/child@1";
      const wanted = (spell: JsonObject, rest: JsonObject = {}) => ({
        filter: { ...SPELL, spell, ...rest },
      });
      const TRADITION = { filter: { kind: "ENTITY_KIND_TRADITION" } };
      /**
       * Whether each choice is complete on a state that knows its open choices. `feat.child`, a grant of the background,
       * has a choice that a preset fills from the choice `read`.
       */
      const settled = (
        sets: Readonly<Record<string, JsonObject>>,
        granted: NonNullable<StateInput["granted"]>,
        more: { closed?: readonly string[]; faulty?: readonly string[] } = {},
      ) => {
        const owners = {
          ...granted,
          [PICKER]: { order: 8 },
          "feat.child": { grantor: PICKER, order: 9 },
        };
        const s = state({
          entities: [
            ...casterJson(),
            entity("feat.child", {
              feat: { level: 1, category: "FEAT_CATEGORY_GENERAL" },
              effects: [
                {
                  id: "child",
                  activation: PASSIVE,
                  choiceSet: {
                    id: "child",
                    count: { constant: 1 },
                    filter: SPELL,
                  },
                },
              ],
            }),
            entity(PICKER, {
              background: {},
              effects: [
                ...Object.entries(sets).map(([id, options]) => ({
                  id,
                  activation: PASSIVE,
                  choiceSet: { id, count: { constant: 1 }, ...options },
                })),
                {
                  id: "gift",
                  activation: PASSIVE,
                  grantEntity: {
                    entityId: "feat.child",
                    presets: [{ choiceId: "child", fromChoice: "read" }],
                  },
                },
              ],
            }),
          ],
          granted: owners,
        });
        const defs = Object.keys(owners)
          .flatMap((id) => entitySlots(id, s).defs)
          .filter(({ key }) => more.closed?.includes(key) !== true);
        const choices = toChoices(defs, {
          ...s,
          openDefs: new Map(defs.map((def) => [def.key, def])),
          faultyChoices: new Set(more.faulty),
        });
        return (key: string) => must(byKey(choices, key)).complete;
      };
      const READ = `${PICKER}/read@1`;
      const PICKED = {
        read: wanted({ cantrip: true, pickedIn: CLASS_ENTRY }),
      };
      const SUNG_ALL = [SUNG, "class-feature.singing/rank-1@1"];

      it.each<
        [
          string,
          Readonly<Record<string, JsonObject>>,
          NonNullable<StateInput["granted"]>,
        ]
      >([
        [
          "the tradition of a choice",
          { trad: TRADITION, read: wanted({ traditionChoice: "trad" }) },
          {},
        ],
        [
          "the tradition of a choice in anyOf",
          {
            trad: TRADITION,
            read: wanted(
              {},
              {
                anyOf: [
                  { traits: ["mental"] },
                  { ...SPELL, spell: { traditionChoice: "trad" } },
                ],
              },
            ),
          },
          {},
        ],
        [
          "the tradition of an entry",
          { read: wanted({ traditionOf: CLASS_ENTRY }) },
          SINGER,
        ],
        [
          "the tradition of an entry the character lacks",
          { read: wanted({ traditionOf: CLASS_ENTRY }) },
          {},
        ],
        [
          "the tradition that isn't an entry's",
          {
            read: {
              filter: {
                kind: "ENTITY_KIND_TRADITION",
                notTraditionOf: CLASS_ENTRY,
              },
            },
          },
          SINGER,
        ],
        ["the picks of an entry", PICKED, TIDE],
      ])(
        "[BUILD-056][BUILD-016] a choice waiting for %s is incomplete, and so is a preset that reads it",
        (_, sets, granted) => {
          const complete = settled(sets, granted);
          expect(complete(READ)).toBe(false);
          expect(complete(CHILD)).toBe(false);
        },
      );

      it("[BUILD-016] a preset is complete when the tradition it waits for comes from a choice that is not open", () => {
        const complete = settled(
          { read: wanted({ traditionChoice: "gone" }) },
          {},
        );
        expect(complete(CHILD)).toBe(true);
      });

      it("[BUILD-016] two choices that wait for each other's tradition never get a pick", () => {
        const complete = settled(
          {
            read: wanted({ traditionChoice: "back" }),
            back: wanted({ traditionChoice: "read" }),
          },
          {},
        );
        expect(complete(CHILD)).toBe(true);
      });

      it("[BUILD-056] a choice from the picks of an entry is complete when none of its choices is open", () => {
        const complete = settled(PICKED, TIDE, { closed: SUNG_ALL });
        expect(complete(READ)).toBe(true);
        expect(complete(CHILD)).toBe(true);
      });

      it("[BUILD-056] a choice of the entry that a data problem keeps shut is not settled", () => {
        const complete = settled(PICKED, TIDE, {
          closed: SUNG_ALL,
          faulty: [SUNG],
        });
        expect(complete(READ)).toBe(false);
        expect(complete(CHILD)).toBe(false);
      });
    });

    it("[BUILD-056] while the graph still grants, no pick is refused for a tradition, the entry's picks or a repeat", () => {
      const cantrip = (spell: JsonObject) => ({
        filter: { ...SPELL, spell: { cantrip: true, ...spell } },
      });
      const sets = {
        "by-choice": cantrip({ traditionChoice: "tradition" }),
        "by-entry": cantrip({ traditionOf: CLASS_ENTRY }),
        old: cantrip({ pickedIn: CLASS_ENTRY }),
        again: cantrip({}),
        other: {
          filter: {
            kind: "ENTITY_KIND_TRADITION",
            notTraditionOf: CLASS_ENTRY,
          },
        },
      };
      const picks: [string, string][] = [
        ["by-choice", "spell.spark"],
        ["by-entry", "spell.spark"],
        ["old", "spell.spark"],
        ["again", "spell.drip"],
        ["other", "tradition.tide"],
      ];
      const refusals = (ranksPending: boolean) => {
        const r = spells(
          sets,
          {
            granted: { ...TIDE, [PICKER]: { order: 4 } },
            picks: { [`${PICKER}/tradition@1`]: ["tradition.tide"] },
          },
          {
            effects: [
              {
                id: "add",
                activation: PASSIVE,
                grantSpells: { entry: CLASS_ENTRY, choiceIds: ["again"] },
              },
            ],
            state: { ranksPending },
          },
        );
        return picks
          .filter(([id, pick]) => r.refusal(id, pick) !== undefined)
          .map(([id]) => id);
      };
      expect(refusals(false)).toEqual(picks.map(([id]) => id));
      expect(refusals(true)).toEqual([]);
    });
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
            optionList: { options: [{ id: "reach", label: "Reach" }] },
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
