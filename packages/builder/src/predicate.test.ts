import { fromJson, type JsonObject } from "@bufbuild/protobuf";
import {
  type Entity,
  EntitySchema,
} from "@goodmustache/sf2e-schema/ts/sf2e/v1/entity_pb.js";
import {
  type Predicate,
  PredicateSchema,
} from "@goodmustache/sf2e-schema/ts/sf2e/v1/predicate_pb.js";
import { describe, expect, it } from "vitest";
import { breaksRule } from "../test/breaks-rule.ts";
import { loreAtLeast } from "../test/fixtures/build.ts";
import { entity } from "../test/fixtures/index.ts";
import {
  armorTraining,
  type GearState,
  mirror,
  weaponFamiliarity,
  weaponTraining,
} from "../test/fixtures/training.ts";
import { evaluate, isMonotone, trainingRank, type Truth } from "./predicate.ts";
import {
  ProficiencyRank,
  Size,
} from "@goodmustache/sf2e-schema/ts/sf2e/v1/common_pb.js";
import type { Owner, State, Training } from "./state.ts";
import type { Pick } from "./types.ts";

const pred = (json: JsonObject): Predicate => fromJson(PredicateSchema, json);
const term = (kind: string, extra: JsonObject = {}): Predicate =>
  pred({ term: { kind: `TERM_KIND_${kind}`, ...extra } });
const ent = (id: string, extra: JsonObject = {}) =>
  fromJson(EntitySchema, entity(id, extra));

const OWNER: Owner = {
  entityId: "feat.owner",
  via: "character/general-feat-1@1",
};
const OWNER_CHOICE = "character/general-feat-1@1>feat.owner/style@1";

function makeState(
  opts: {
    granted?: readonly [string, number][];
    grantedIds?: readonly [string, number][];
    trainings?: readonly Training[];
    choicePicks?: readonly [string, readonly Pick[]][];
    selfTraits?: readonly string[];
    strength?: number;
    entities?: readonly Entity[];
    gear?: GearState;
  } = {},
): State {
  return {
    level: 1,
    entities: new Map((opts.entities ?? []).map((e) => [e.id, e])),
    attributes: {
      strength: opts.strength ?? 0,
      dexterity: 0,
      constitution: 0,
      intelligence: 0,
      wisdom: 0,
      charisma: 0,
    },
    granted: new Map(
      (opts.granted ?? []).map(
        ([id, order]) => [id, { entity: ent(id), order }] as const,
      ),
    ),
    trainings: opts.trainings ?? [],
    choicePicks: new Map(opts.choicePicks ?? []),
    grantedIds: new Map(opts.grantedIds ?? []),
    selfTraits: new Set(opts.selfTraits ?? []),
    featPoolTraits: new Set(),
    ...opts.gear,
  };
}

const at = (p: Predicate, state: State, before = Infinity): Truth =>
  evaluate(p, state, before, OWNER);

describe("predicate terms [BUILD-020]", () => {
  it("[BUILD-020] HAS_ENTITY reads granted entities and granted sense, language and movement ids", () => {
    const state = makeState({
      granted: [["feat.a", 3]],
      grantedIds: [["sense.darkvision", 2]],
    });
    expect(at(term("HAS_ENTITY", { value: "feat.a" }), state)).toBe(true);
    expect(at(term("HAS_ENTITY", { value: "sense.darkvision" }), state)).toBe(
      true,
    );
    expect(at(term("HAS_ENTITY", { value: "feat.b" }), state)).toBe(false);
  });

  it("[BUILD-020] HAS_ENTITY does not see a grant whose order is not before `before`", () => {
    const state = makeState({
      granted: [["feat.a", 3]],
      grantedIds: [["sense.darkvision", 2]],
    });
    expect(
      at(term("HAS_ENTITY", { value: "sense.darkvision" }), state, 2),
    ).toBe(false);
    expect(
      at(term("HAS_ENTITY", { value: "sense.darkvision" }), state, 3),
    ).toBe(true);
    expect(at(term("HAS_ENTITY", { value: "feat.a" }), state, 3)).toBe(false);
    expect(at(term("HAS_ENTITY", { value: "feat.a" }), state, 4)).toBe(true);
  });

  it("[BUILD-020] SIZE reads the size before `before`, and is situational without a size on either side", () => {
    breaksRule("term.size_matches");
    const small = term("SIZE", { size: "SIZE_SMALL" });
    const state: State = {
      ...makeState(),
      sizes: [
        { size: Size.SMALL, source: "feat.a", order: 1 },
        { size: Size.LARGE, source: "feat.b", order: 2 },
      ],
    };
    expect(at(small, state)).toBe(false);
    expect(at(small, state, 2)).toBe(true);
    expect(at(small, state, 1)).toBe("situational");
    expect(at(small, makeState())).toBe("situational");
    expect(at(term("SIZE"), state)).toBe("situational");
    expect(isMonotone(small)).toBe(false);
  });

  it("[BUILD-020] a Compare over hands reads the hands before `before`", () => {
    const three = pred({
      compare: {
        lhs: { ref: { kind: "REF_KIND_HANDS" } },
        op: "COMPARE_OP_GE",
        rhs: { constant: 3 },
      },
    });
    const state: State = {
      ...makeState(),
      hands: [{ value: 2, source: "feat.a", order: 1, holdOnly: false }],
    };
    expect(at(three, state)).toBe(true);
    expect(at(three, state, 1)).toBe(false);
    expect(isMonotone(three)).toBe(false);
  });

  it("[BUILD-020] HAS_KIND is true when any granted entity is of the kind; a philosophy is not a deity", () => {
    const deity = term("HAS_KIND", { entityKind: "ENTITY_KIND_DEITY" });
    expect(at(deity, makeState({ granted: [["deity.fixture", 0]] }))).toBe(
      true,
    );
    expect(at(deity, makeState({ granted: [["philosophy.fixture", 0]] }))).toBe(
      false,
    );
    expect(at(deity, makeState())).toBe(false);
    const feature = term("HAS_KIND", {
      entityKind: "ENTITY_KIND_CLASS_FEATURE",
    });
    expect(
      at(feature, makeState({ granted: [["class-feature.fixture", 0]] })),
    ).toBe(true);
  });

  it("[BUILD-020] HAS_KIND with an unspecified or unknown entity kind is situational", () => {
    breaksRule("enum.not_in", "enum.defined_only");
    const state = makeState({ granted: [["deity.fixture", 0]] });
    expect(
      at(term("HAS_KIND", { entityKind: "ENTITY_KIND_UNSPECIFIED" }), state),
    ).toBe("situational");
    expect(at(term("HAS_KIND", { entityKind: 999 }), state)).toBe(
      "situational",
    );
  });

  it("[BUILD-020] SELF_TRAIT reads the self traits", () => {
    const state = makeState({ selfTraits: ["holy"] });
    expect(at(term("SELF_TRAIT", { value: "holy" }), state)).toBe(true);
    expect(at(term("SELF_TRAIT", { value: "unholy" }), state)).toBe(false);
  });

  it("[BUILD-020] PROFICIENCY_AT_LEAST compares the highest granted rank of the selector", () => {
    const state = makeState({
      trainings: [
        { selector: "perception", rank: 1, source: "class.fixture", order: 1 },
        { selector: "skill.brawn", rank: 2, source: "class.fixture", order: 1 },
      ],
    });
    const perception = { target: "SELECTOR_TARGET_PERCEPTION" };
    const brawn = { target: "SELECTOR_TARGET_SKILL", key: "skill.brawn" };
    const finesse = { target: "SELECTOR_TARGET_SKILL", key: "skill.finesse" };
    const atLeast = (selector: JsonObject, rank: string) =>
      term("PROFICIENCY_AT_LEAST", {
        selector,
        rank: `PROFICIENCY_RANK_${rank}`,
      });
    expect(at(atLeast(perception, "TRAINED"), state)).toBe(true);
    expect(at(atLeast(perception, "EXPERT"), state)).toBe(false);
    expect(at(atLeast(brawn, "EXPERT"), state)).toBe(true);
    expect(at(atLeast(finesse, "TRAINED"), state)).toBe(false);
    expect(at(atLeast(finesse, "UNTRAINED"), state)).toBe(true);
  });

  it("[BUILD-020] PROFICIENCY_AT_LEAST does not see a training whose order is not before `before`", () => {
    const state = makeState({
      trainings: [
        { selector: "perception", rank: 1, source: "feat.a", order: 5 },
      ],
    });
    const p = term("PROFICIENCY_AT_LEAST", {
      selector: { target: "SELECTOR_TARGET_PERCEPTION" },
      rank: "PROFICIENCY_RANK_TRAINED",
    });
    expect(at(p, state, 5)).toBe(false);
    expect(at(p, state, 6)).toBe(true);
  });

  describe("a Lore term [BUILD-020]", () => {
    const lore = ent("skill.lore", {
      skill: { attribute: "ATTRIBUTE_INTELLIGENCE", isLoreTemplate: true },
    });
    const brawn = ent("skill.brawn", {
      skill: { attribute: "ATTRIBUTE_STRENGTH" },
    });
    const knowing = (...topics: readonly [string, number][]) =>
      makeState({
        entities: [lore, brawn],
        trainings: [
          { selector: "skill.brawn", rank: 4, source: "class.a", order: 1 },
          ...topics.map(([topic, rank], i) => ({
            selector: `lore.${topic}`,
            rank,
            source: "background.a",
            order: i + 2,
          })),
        ],
      });
    const loreTerm = (topic: string, rank?: string) =>
      topic === ""
        ? term("PROFICIENCY_AT_LEAST", {
            selector: { target: "SELECTOR_TARGET_SKILL", key: "skill.lore" },
            rank: `PROFICIENCY_RANK_${rank ?? "TRAINED"}`,
          })
        : pred(loreAtLeast(topic, rank));

    it("[BUILD-020] without a topic holds with any Lore at the rank", () => {
      const p = loreTerm("");
      expect(at(p, knowing())).toBe(false);
      expect(at(p, knowing(["kelp", 0]))).toBe(false);
      expect(at(p, knowing(["kelp", 1]))).toBe(true);
      const expert = loreTerm("", "EXPERT");
      expect(at(expert, knowing(["kelp", 1]))).toBe(false);
      expect(at(expert, knowing(["kelp", 1], ["tides", 2]))).toBe(true);
    });

    it("[BUILD-020] with a topic holds with that Lore only, by its topic key", () => {
      const state = knowing(["kelp", 1], ["caf\u00e9s", 2]);
      expect(at(loreTerm("Kelp"), state)).toBe(true);
      expect(at(loreTerm("tides"), state)).toBe(false);
      expect(at(loreTerm("Kelp", "EXPERT"), state)).toBe(false);
      expect(at(loreTerm("Cafe\u0301s", "EXPERT"), state)).toBe(true);
    });

    it("[BUILD-020] sees only what comes before `before`", () => {
      const state = knowing(["kelp", 1], ["tides", 1]);
      expect(at(loreTerm(""), state, 2)).toBe(false);
      expect(at(loreTerm(""), state, 3)).toBe(true);
      expect(at(loreTerm("tides"), state, 3)).toBe(false);
    });

    it("[BUILD-020] tells `State.asked` of each Lore it reads", () => {
      const heard: string[] = [];
      const state = {
        ...knowing(["kelp", 1], ["tides", 1], ["kelp", 1]),
        asked: (skill: string) => {
          heard.push(skill);
        },
      };
      at(loreTerm("", "EXPERT"), state);
      expect(heard).toEqual(["lore.kelp", "lore.tides"]);
    });
  });

  it("[BUILD-020] trainingRank maps the schema rank 1 to 5 onto the training rank 0 to 4", () => {
    expect(trainingRank(ProficiencyRank.UNTRAINED)).toBe(0);
    expect(trainingRank(ProficiencyRank.TRAINED)).toBe(1);
    expect(trainingRank(ProficiencyRank.LEGENDARY)).toBe(4);
    expect(trainingRank(ProficiencyRank.UNSPECIFIED)).toBeUndefined();
    expect(trainingRank(6 as ProficiencyRank)).toBeUndefined();
  });

  it("[BUILD-020] PROFICIENCY_AT_LEAST at the rank boundaries; an unspecified rank is a situational data fault", () => {
    const perception = { target: "SELECTOR_TARGET_PERCEPTION" };
    const untrained = makeState({
      trainings: [
        { selector: "perception", rank: 0, source: "class.fixture", order: 0 },
      ],
    });
    const trained = makeState({
      trainings: [
        { selector: "perception", rank: 1, source: "class.fixture", order: 0 },
      ],
    });
    const atLeast = (rank: string) =>
      term("PROFICIENCY_AT_LEAST", {
        selector: perception,
        rank: `PROFICIENCY_RANK_${rank}`,
      });
    expect(at(atLeast("TRAINED"), untrained)).toBe(false);
    expect(at(atLeast("TRAINED"), trained)).toBe(true);
    expect(at(atLeast("UNTRAINED"), untrained)).toBe(true);
    expect(at(atLeast("EXPERT"), trained)).toBe(false);
    expect(
      at(term("PROFICIENCY_AT_LEAST", { selector: perception }), trained),
    ).toBe("situational");
  });

  describe("on weapon and armor proficiency", () => {
    const MARTIAL = { categories: ["WEAPON_CATEGORY_MARTIAL"] };
    const ADVANCED = { categories: ["WEAPON_CATEGORY_ADVANCED"] };
    const atLeast = (selector: JsonObject, rank = "TRAINED") =>
      term("PROFICIENCY_AT_LEAST", {
        selector,
        rank: `PROFICIENCY_RANK_${rank}`,
      });
    const weapon = (match: JsonObject, rank?: string) =>
      atLeast(
        { target: "SELECTOR_TARGET_WEAPON_PROFICIENCY", weapon: match },
        rank,
      );
    const armor = (match: JsonObject, rank?: string) =>
      atLeast(
        { target: "SELECTOR_TARGET_ARMOR_PROFICIENCY", armor: match },
        rank,
      );
    const keyed = (target: string, key: string) =>
      atLeast({ target: `SELECTOR_TARGET_${target}_PROFICIENCY`, key });
    const laser = ent("item.laser", {
      traits: [{ name: "tech" }],
      item: {
        hands: 2,
        weapon: {
          category: "WEAPON_CATEGORY_ADVANCED",
          groupId: "weapon-group.laser",
          range: 60,
        },
      },
    });

    it("[BUILD-020] categories are met by one training on categories alone", () => {
      const having = (...matches: JsonObject[]) =>
        makeState({
          gear: { gearTrainings: matches.map((m) => weaponTraining(m, 2)) },
        });
      const both = {
        categories: ["WEAPON_CATEGORY_MARTIAL", "WEAPON_CATEGORY_ADVANCED"],
      };
      expect(at(weapon(MARTIAL), having(MARTIAL))).toBe(true);
      expect(at(weapon(MARTIAL, "EXPERT"), having(MARTIAL))).toBe(true);
      expect(at(weapon(MARTIAL, "MASTER"), having(MARTIAL))).toBe(false);
      expect(
        at(
          weapon(MARTIAL),
          having({ ...MARTIAL, traits: [{ name: "analog" }] }),
        ),
      ).toBe(false);
      expect(at(weapon(both), having(both))).toBe(true);
      expect(at(weapon(both), having(MARTIAL, ADVANCED))).toBe(false);
    });

    it("[BUILD-020] a key is the same term as its one category", () => {
      const state = makeState({
        gear: {
          gearTrainings: [
            weaponTraining(MARTIAL, 1),
            armorTraining({ categories: ["ARMOR_CATEGORY_LIGHT"] }, 1),
          ],
        },
      });
      expect(at(keyed("WEAPON", "WEAPON_CATEGORY_MARTIAL"), state)).toBe(true);
      expect(at(keyed("WEAPON", "WEAPON_CATEGORY_SIMPLE"), state)).toBe(false);
      expect(at(keyed("ARMOR", "ARMOR_CATEGORY_LIGHT"), state)).toBe(true);
    });

    it("[BUILD-020] a term that names neither only categories nor only item ids is false", () => {
      breaksRule("weapon_match.include_unarmed_needs_no_categories");
      const state = makeState({
        entities: [laser],
        gear: {
          gearTrainings: [
            weaponTraining({ includeUnarmed: true }, 4),
            armorTraining({}, 4),
          ],
        },
      });
      const traits = [{ name: "tech" }];
      for (const bad of [
        weapon({}),
        weapon({ traits }),
        weapon({ ...MARTIAL, traits }),
        weapon({ ...MARTIAL, itemIds: ["item.laser"] }),
        weapon({ ...MARTIAL, includeUnarmed: true }),
        armor({ categories: ["ARMOR_CATEGORY_LIGHT"], removable: true }),
        keyed("WEAPON", "WEAPON_CATEGORY_ODD"),
        keyed("WEAPON", "WEAPON_CATEGORY_UNSPECIFIED"),
        atLeast({ target: "SELECTOR_TARGET_ARMOR_PROFICIENCY" }),
      ])
        expect(at(bad, state)).toBe(false);
    });

    it("[BUILD-020] a field that restricts nothing leaves a term as it is", () => {
      const state = makeState({
        entities: [laser],
        gear: {
          gearTrainings: [weaponTraining({}, 1), armorTraining({}, 1)],
        },
      });
      const light = { categories: ["ARMOR_CATEGORY_LIGHT"] };
      for (const term of [
        weapon({ ...MARTIAL, hands: 0 }),
        weapon({ ...MARTIAL, traitsMatch: "TRAIT_MODE_ANY" }),
        weapon({ itemIds: ["item.laser"], hands: 0, host: false }),
        armor({ ...light, removable: false }),
      ])
        expect(at(term, state)).toBe(true);
    });

    it("[BUILD-020] item ids read the rank at each mode's own range", () => {
      const having = (range: string, modeRange: number) =>
        at(
          weapon({ itemIds: ["item.staff"] }),
          makeState({
            entities: [
              ent("item.staff", {
                item: {
                  weapon: {
                    category: "WEAPON_CATEGORY_MARTIAL",
                    modes: [{ id: "shot", label: "Shot", range: modeRange }],
                  },
                },
              }),
            ],
            gear: {
              gearTrainings: [
                weaponTraining(
                  { ...MARTIAL, range: `WEAPON_RANGE_${range}` },
                  1,
                ),
              ],
            },
          }),
        );
      expect(having("RANGED", 60)).toBe(true);
      expect(having("RANGED", 0)).toBe(false);
      expect(having("MELEE", 60)).toBe(true);
    });

    it("[BUILD-020] item ids read the rank with every item listed", () => {
      const suit = ent("item.suit", {
        item: { armor: { category: "ARMOR_CATEGORY_HEAVY" } },
      });
      const state = makeState({
        entities: [laser, suit, ent("feat.a")],
        gear: {
          gearTrainings: [
            weaponTraining({ ...ADVANCED, range: "WEAPON_RANGE_RANGED" }, 1),
            armorTraining({}, 1),
          ],
        },
      });
      expect(at(weapon({ itemIds: ["item.laser"] }), state)).toBe(true);
      expect(at(weapon(ADVANCED), state)).toBe(false);
      expect(at(armor({ itemIds: ["item.suit"] }), state)).toBe(true);
      for (const id of ["item.gone", "item.suit", "feat.a"])
        expect(at(weapon({ itemIds: ["item.laser", id] }), state)).toBe(false);
      expect(at(armor({ itemIds: ["item.laser"] }), state)).toBe(false);
    });

    it("[BUILD-020] trainings, familiarity and mirrors at or after `before` aren't seen", () => {
      const state = makeState({
        entities: [laser],
        gear: {
          gearTrainings: [weaponTraining(MARTIAL, 1, { order: 2 })],
          weaponFamiliarity: [weaponFamiliarity({}, { order: 4 })],
          mirrors: [
            mirror(
              { target: "WEAPON_PROFICIENCY", weapon: MARTIAL },
              { target: "ARMOR_PROFICIENCY", key: "ARMOR_CATEGORY_HEAVY" },
              { order: 6 },
            ),
          ],
        },
      });
      const seenFrom = (p: Predicate) =>
        [0, 1, 2, 3, 4, 5, 6, 7].find((before) => at(p, state, before));
      expect(seenFrom(weapon(MARTIAL))).toBe(3);
      expect(seenFrom(weapon({ itemIds: ["item.laser"] }))).toBe(5);
      expect(seenFrom(keyed("ARMOR", "ARMOR_CATEGORY_HEAVY"))).toBe(7);
    });

    it("[BUILD-020] a mirror counts for a statistic a string key selects", () => {
      const state = makeState({
        gear: {
          gearTrainings: [weaponTraining(MARTIAL, 2)],
          mirrors: [
            mirror(
              { target: "WEAPON_PROFICIENCY", weapon: MARTIAL },
              { target: "CLASS_DC" },
            ),
          ],
        },
      });
      const dc = atLeast({ target: "SELECTOR_TARGET_CLASS_DC" }, "EXPERT");
      expect(at(dc, state)).toBe(true);
      expect(at(dc, state, 5)).toBe(false);
    });
  });

  it("[BUILD-020] CHOICE_EQUALS and CHOICE_OPTION read the owner's choice by its choice key", () => {
    const state = makeState({
      choicePicks: [
        [OWNER_CHOICE, ["skill.brawn", { option: "twin" }]],
        ["feat.owner/style@1", ["skill.finesse"]],
      ],
    });
    expect(
      at(
        term("CHOICE_EQUALS", { choiceId: "style", value: "skill.brawn" }),
        state,
      ),
    ).toBe(true);
    expect(
      at(
        term("CHOICE_EQUALS", { choiceId: "style", value: "skill.finesse" }),
        state,
      ),
    ).toBe(false);
    expect(
      at(
        term("CHOICE_EQUALS", { choiceId: "other", value: "skill.brawn" }),
        state,
      ),
    ).toBe(false);
    expect(
      at(term("CHOICE_OPTION", { choiceId: "style", value: "twin" }), state),
    ).toBe(true);
    expect(
      at(term("CHOICE_OPTION", { choiceId: "style", value: "agile" }), state),
    ).toBe(false);
  });

  it("[BUILD-020] CHOICE_EQUALS is true for a spell picked with a rank", () => {
    const state = makeState({
      choicePicks: [[OWNER_CHOICE, [{ spell: "spell.hum", rank: 1 }]]],
    });
    const equals = (value: string) =>
      at(term("CHOICE_EQUALS", { choiceId: "style", value }), state);
    expect(equals("spell.hum")).toBe(true);
    expect(equals("spell.roar")).toBe(false);
  });

  it("[BUILD-020] Compare evaluates both expressions; a situational ref makes it situational", () => {
    const state = makeState({ strength: 2 });
    const cmp = (lhs: JsonObject, op: string, rhs: JsonObject) =>
      pred({ compare: { lhs, op: `COMPARE_OP_${op}`, rhs } });
    const level = { ref: { kind: "REF_KIND_LEVEL" } };
    const str = {
      ref: {
        kind: "REF_KIND_ATTRIBUTE_MODIFIER",
        attribute: "ATTRIBUTE_STRENGTH",
      },
    };
    expect(at(cmp(level, "GE", { constant: 1 }), state)).toBe(true);
    expect(at(cmp(level, "GT", { constant: 1 }), state)).toBe(false);
    expect(at(cmp(str, "EQ", { constant: 2 }), state)).toBe(true);
    expect(at(cmp(str, "NE", { constant: 2 }), state)).toBe(false);
    expect(at(cmp(str, "LT", { constant: 3 }), state)).toBe(true);
    expect(at(cmp(str, "LE", { constant: 1 }), state)).toBe(false);
    const condition = {
      ref: { kind: "REF_KIND_CONDITION_VALUE", entityId: "condition.fixture" },
    };
    expect(at(cmp(condition, "GE", { constant: 1 }), state)).toBe(
      "situational",
    );
  });

  it("[BUILD-020] an expression error makes a Compare situational, never false", () => {
    const divByZero = {
      op: {
        operator: "OPERATOR_DIV_FLOOR",
        args: [{ constant: 1 }, { constant: 0 }],
      },
    };
    const p = pred({
      compare: { lhs: divByZero, op: "COMPARE_OP_GE", rhs: { constant: 1 } },
    });
    expect(at(p, makeState())).toBe("situational");
  });

  it.each([
    ["SELF_CONDITION", { value: "condition.fixture" }],
    ["TOGGLE_ACTIVE", { value: "stance" }],
    ["EFFECT_TRAIT", { value: "fixture" }],
    ["ACTION_TRAIT", { value: "fixture" }],
    ["ITEM_TRAIT", { value: "fixture" }],
    ["TARGET_TRAIT", { value: "fixture" }],
    ["WEAPON_GROUP", { value: "weapon-group.fixture" }],
    ["WEAPON_CATEGORY", { value: "WEAPON_CATEGORY_SIMPLE" }],
    ["ARMOR_CATEGORY", { value: "ARMOR_CATEGORY_LIGHT" }],
  ])("[BUILD-020] %s is situational", (kind, extra) => {
    expect(at(term(kind, extra), makeState())).toBe("situational");
  });
});

describe("Kleene logic [BUILD-020]", () => {
  const leaf: Record<string, JsonObject> = {
    T: { term: { kind: "TERM_KIND_HAS_ENTITY", value: "feat.yes" } },
    F: { term: { kind: "TERM_KIND_HAS_ENTITY", value: "feat.no" } },
    S: {
      term: { kind: "TERM_KIND_SELF_CONDITION", value: "condition.fixture" },
    },
  };
  const state = makeState({ granted: [["feat.yes", 0]] });
  const truth: Record<string, Truth> = { T: true, F: false, S: "situational" };
  const list = (op: "all" | "any", a: string, b: string) =>
    pred({ [op]: { items: [leaf[a] ?? {}, leaf[b] ?? {}] } });

  it.each([
    ["T", "T", "T", "T"],
    ["T", "F", "F", "T"],
    ["T", "S", "S", "T"],
    ["F", "T", "F", "T"],
    ["F", "F", "F", "F"],
    ["F", "S", "F", "S"],
    ["S", "T", "S", "T"],
    ["S", "F", "F", "S"],
    ["S", "S", "S", "S"],
  ])("[BUILD-020] %s with %s: all %s, any %s", (a, b, allOf, anyOf) => {
    expect(at(list("all", a, b), state)).toBe(truth[allOf]);
    expect(at(list("any", a, b), state)).toBe(truth[anyOf]);
  });

  it.each([
    ["T", "F"],
    ["F", "T"],
    ["S", "S"],
  ])("[BUILD-020] not %s is %s", (a, result) => {
    const p = pred({ not: leaf[a] ?? {} });
    expect(at(p, state)).toBe(truth[result]);
  });
});

describe("monotone predicates [BUILD-019]", () => {
  it.each([
    ["HAS_ENTITY", { value: "feat.a" }],
    ["HAS_KIND", { entityKind: "ENTITY_KIND_DEITY" }],
    ["SELF_TRAIT", { value: "holy" }],
    [
      "PROFICIENCY_AT_LEAST",
      {
        selector: { target: "SELECTOR_TARGET_PERCEPTION" },
        rank: "PROFICIENCY_RANK_TRAINED",
      },
    ],
    ["CHOICE_EQUALS", { choiceId: "style", value: "skill.brawn" }],
    ["CHOICE_OPTION", { choiceId: "style", value: "twin" }],
  ])("[BUILD-019] a %s term is monotone", (kind, extra) => {
    expect(isMonotone(term(kind, extra))).toBe(true);
  });

  it("[BUILD-019] all and any of monotone parts, and a level or attribute Compare, are monotone", () => {
    const level = { ref: { kind: "REF_KIND_LEVEL" } };
    const str = {
      ref: {
        kind: "REF_KIND_ATTRIBUTE_MODIFIER",
        attribute: "ATTRIBUTE_STRENGTH",
      },
    };
    const table = {
      levelTable: { entries: [{ minLevel: 1, value: { constant: 2 } }] },
    };
    const sum = { op: { operator: "OPERATOR_ADD", args: [str, table] } };
    const compare = { compare: { lhs: sum, op: "COMPARE_OP_GE", rhs: level } };
    const has = { term: { kind: "TERM_KIND_HAS_ENTITY", value: "feat.a" } };
    expect(isMonotone(pred(compare))).toBe(true);
    expect(
      isMonotone(
        pred({ all: { items: [has, { any: { items: [has, compare] } }] } }),
      ),
    ).toBe(true);
  });

  it("[BUILD-019] a Compare of the key attribute modifier against a constant is monotone", () => {
    const keyAttr = { ref: { kind: "REF_KIND_KEY_ATTRIBUTE_MODIFIER" } };
    expect(
      isMonotone(
        pred({
          compare: { lhs: keyAttr, op: "COMPARE_OP_GE", rhs: { constant: 1 } },
        }),
      ),
    ).toBe(true);
  });

  it("[BUILD-019] not, a choice-ref Compare and a situational term are not monotone", () => {
    const has = { term: { kind: "TERM_KIND_HAS_ENTITY", value: "feat.a" } };
    const choice = { ref: { kind: "REF_KIND_CHOICE", choiceId: "style" } };
    expect(isMonotone(pred({ not: has }))).toBe(false);
    expect(isMonotone(pred({ all: { items: [has, { not: has }] } }))).toBe(
      false,
    );
    expect(
      isMonotone(
        pred({
          compare: { lhs: choice, op: "COMPARE_OP_GE", rhs: { constant: 1 } },
        }),
      ),
    ).toBe(false);
    expect(
      isMonotone(term("SELF_CONDITION", { value: "condition.fixture" })),
    ).toBe(false);
  });
});
