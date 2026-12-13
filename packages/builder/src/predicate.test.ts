import { fromJson, type JsonObject } from "@bufbuild/protobuf";
import { EntitySchema } from "@goodmustache/sf2e-schema/ts/sf2e/v1/entity_pb.js";
import type { Expr } from "@goodmustache/sf2e-schema/ts/sf2e/v1/expr_pb.js";
import { RefKind } from "@goodmustache/sf2e-schema/ts/sf2e/v1/expr_pb.js";
import {
  type Predicate,
  PredicateSchema,
} from "@goodmustache/sf2e-schema/ts/sf2e/v1/predicate_pb.js";
import { describe, expect, it, vi } from "vitest";
import { entity } from "../test/fixtures/index.ts";
import { evaluate, isMonotone, trainingRank, type Truth } from "./predicate.ts";
import { ProficiencyRank } from "@goodmustache/sf2e-schema/ts/sf2e/v1/common_pb.js";
import type { Owner, State, Training } from "./state.ts";
import type { Pick } from "./types.ts";

// `evalExpr` is the pipeline's (BUILD-027). These tests pin how `evaluate` combines its results, so they stand in a
// small evaluator for constants, level and attribute refs, and a condition-value ref that is situational.
vi.mock("./expr.ts", () => ({
  evalExpr: (e: Expr, state: State) => {
    if (e.value.case === "constant") return { value: e.value.value };
    if (e.value.case === "ref" && e.value.value.kind === RefKind.LEVEL)
      return { value: state.level };
    if (e.value.case === "ref" && e.value.value.kind === RefKind.ATTRIBUTE_MODIFIER) {
      return { value: state.attributes.strength };
    }
    if (e.value.case === "ref" && e.value.value.kind === RefKind.CONDITION_VALUE) {
      return { situational: true };
    }
    return { error: "unsupported in this test" };
  },
}));

const pred = (json: JsonObject): Predicate => fromJson(PredicateSchema, json);
const term = (kind: string, extra: JsonObject = {}): Predicate =>
  pred({ term: { kind: `TERM_KIND_${kind}`, ...extra } });
const ent = (id: string, extra: JsonObject = {}) => fromJson(EntitySchema, entity(id, extra));

const OWNER: Owner = { entityId: "feat.owner", via: "character/general-feat-1@1" };
const OWNER_CHOICE = "character/general-feat-1@1>feat.owner/style@1";

function makeState(
  opts: {
    granted?: readonly [string, number][];
    grantedIds?: readonly [string, number][];
    trainings?: readonly Training[];
    choicePicks?: readonly [string, readonly Pick[]][];
    selfTraits?: readonly string[];
    strength?: number;
  } = {},
): State {
  return {
    level: 1,
    entities: new Map(),
    attributes: {
      strength: opts.strength ?? 0,
      dexterity: 0,
      constitution: 0,
      intelligence: 0,
      wisdom: 0,
      charisma: 0,
    },
    granted: new Map(
      (opts.granted ?? []).map(([id, order]) => [id, { entity: ent(id), order }] as const),
    ),
    trainings: opts.trainings ?? [],
    choicePicks: new Map(opts.choicePicks ?? []),
    grantedIds: new Map(opts.grantedIds ?? []),
    selfTraits: new Set(opts.selfTraits ?? []),
    featPoolTraits: new Set(),
  };
}

const at = (p: Predicate, state: State, before = Infinity): Truth =>
  evaluate(p, state, before, OWNER);

describe("predicate terms [BUILD-020]", () => {
  it("[BUILD-020] HAS_ENTITY reads granted entities and granted sense, language and movement ids", () => {
    const state = makeState({ granted: [["feat.a", 3]], grantedIds: [["sense.darkvision", 2]] });
    expect(at(term("HAS_ENTITY", { value: "feat.a" }), state)).toBe(true);
    expect(at(term("HAS_ENTITY", { value: "sense.darkvision" }), state)).toBe(true);
    expect(at(term("HAS_ENTITY", { value: "feat.b" }), state)).toBe(false);
  });

  it("[BUILD-020] HAS_ENTITY does not see a grant whose order is not before `before`", () => {
    const state = makeState({ granted: [["feat.a", 3]], grantedIds: [["sense.darkvision", 2]] });
    expect(at(term("HAS_ENTITY", { value: "sense.darkvision" }), state, 2)).toBe(false);
    expect(at(term("HAS_ENTITY", { value: "sense.darkvision" }), state, 3)).toBe(true);
    expect(at(term("HAS_ENTITY", { value: "feat.a" }), state, 3)).toBe(false);
    expect(at(term("HAS_ENTITY", { value: "feat.a" }), state, 4)).toBe(true);
  });

  it("[BUILD-020] HAS_KIND is true when any granted entity is of the kind; a philosophy is not a deity", () => {
    const deity = term("HAS_KIND", { entityKind: "ENTITY_KIND_DEITY" });
    expect(at(deity, makeState({ granted: [["deity.fixture", 0]] }))).toBe(true);
    expect(at(deity, makeState({ granted: [["philosophy.fixture", 0]] }))).toBe(false);
    expect(at(deity, makeState())).toBe(false);
    const feature = term("HAS_KIND", { entityKind: "ENTITY_KIND_CLASS_FEATURE" });
    expect(at(feature, makeState({ granted: [["class-feature.fixture", 0]] }))).toBe(true);
  });

  it("[BUILD-020] HAS_KIND with an unspecified or unknown entity kind is situational", () => {
    const state = makeState({ granted: [["deity.fixture", 0]] });
    expect(at(term("HAS_KIND", { entityKind: "ENTITY_KIND_UNSPECIFIED" }), state)).toBe(
      "situational",
    );
    expect(at(term("HAS_KIND", { entityKind: 999 }), state)).toBe("situational");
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
      term("PROFICIENCY_AT_LEAST", { selector, rank: `PROFICIENCY_RANK_${rank}` });
    expect(at(atLeast(perception, "TRAINED"), state)).toBe(true);
    expect(at(atLeast(perception, "EXPERT"), state)).toBe(false);
    expect(at(atLeast(brawn, "EXPERT"), state)).toBe(true);
    expect(at(atLeast(finesse, "TRAINED"), state)).toBe(false);
    expect(at(atLeast(finesse, "UNTRAINED"), state)).toBe(true);
  });

  it("[BUILD-020] PROFICIENCY_AT_LEAST does not see a training whose order is not before `before`", () => {
    const state = makeState({
      trainings: [{ selector: "perception", rank: 1, source: "feat.a", order: 5 }],
    });
    const p = term("PROFICIENCY_AT_LEAST", {
      selector: { target: "SELECTOR_TARGET_PERCEPTION" },
      rank: "PROFICIENCY_RANK_TRAINED",
    });
    expect(at(p, state, 5)).toBe(false);
    expect(at(p, state, 6)).toBe(true);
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
      trainings: [{ selector: "perception", rank: 0, source: "class.fixture", order: 0 }],
    });
    const trained = makeState({
      trainings: [{ selector: "perception", rank: 1, source: "class.fixture", order: 0 }],
    });
    const atLeast = (rank: string) =>
      term("PROFICIENCY_AT_LEAST", { selector: perception, rank: `PROFICIENCY_RANK_${rank}` });
    expect(at(atLeast("TRAINED"), untrained)).toBe(false);
    expect(at(atLeast("TRAINED"), trained)).toBe(true);
    expect(at(atLeast("UNTRAINED"), untrained)).toBe(true);
    expect(at(atLeast("EXPERT"), trained)).toBe(false);
    expect(at(term("PROFICIENCY_AT_LEAST", { selector: perception }), trained)).toBe("situational");
  });

  it("[BUILD-020] CHOICE_EQUALS and CHOICE_OPTION read the owner's choice by its choice key", () => {
    const state = makeState({
      choicePicks: [
        [OWNER_CHOICE, ["skill.brawn", { option: "twin" }]],
        ["feat.owner/style@1", ["skill.finesse"]],
      ],
    });
    expect(at(term("CHOICE_EQUALS", { choiceId: "style", value: "skill.brawn" }), state)).toBe(
      true,
    );
    expect(at(term("CHOICE_EQUALS", { choiceId: "style", value: "skill.finesse" }), state)).toBe(
      false,
    );
    expect(at(term("CHOICE_EQUALS", { choiceId: "other", value: "skill.brawn" }), state)).toBe(
      false,
    );
    expect(at(term("CHOICE_OPTION", { choiceId: "style", value: "twin" }), state)).toBe(true);
    expect(at(term("CHOICE_OPTION", { choiceId: "style", value: "agile" }), state)).toBe(false);
  });

  it("[BUILD-020] Compare evaluates both expressions; a situational ref makes it situational", () => {
    const state = makeState({ strength: 2 });
    const cmp = (lhs: JsonObject, op: string, rhs: JsonObject) =>
      pred({ compare: { lhs, op: `COMPARE_OP_${op}`, rhs } });
    const level = { ref: { kind: "REF_KIND_LEVEL" } };
    const str = { ref: { kind: "REF_KIND_ATTRIBUTE_MODIFIER", attribute: "ATTRIBUTE_STRENGTH" } };
    expect(at(cmp(level, "GE", { constant: 1 }), state)).toBe(true);
    expect(at(cmp(level, "GT", { constant: 1 }), state)).toBe(false);
    expect(at(cmp(str, "EQ", { constant: 2 }), state)).toBe(true);
    expect(at(cmp(str, "NE", { constant: 2 }), state)).toBe(false);
    expect(at(cmp(str, "LT", { constant: 3 }), state)).toBe(true);
    expect(at(cmp(str, "LE", { constant: 1 }), state)).toBe(false);
    const condition = { ref: { kind: "REF_KIND_CONDITION_VALUE", entityId: "condition.fixture" } };
    expect(at(cmp(condition, "GE", { constant: 1 }), state)).toBe("situational");
  });

  it("[BUILD-020] an expression error makes a Compare situational, never false", () => {
    const keyAttr = { ref: { kind: "REF_KIND_KEY_ATTRIBUTE_MODIFIER" } };
    const p = pred({ compare: { lhs: keyAttr, op: "COMPARE_OP_GE", rhs: { constant: 1 } } });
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
    S: { term: { kind: "TERM_KIND_SELF_CONDITION", value: "condition.fixture" } },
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
      { selector: { target: "SELECTOR_TARGET_PERCEPTION" }, rank: "PROFICIENCY_RANK_TRAINED" },
    ],
    ["CHOICE_EQUALS", { choiceId: "style", value: "skill.brawn" }],
    ["CHOICE_OPTION", { choiceId: "style", value: "twin" }],
  ])("[BUILD-019] a %s term is monotone", (kind, extra) => {
    expect(isMonotone(term(kind, extra))).toBe(true);
  });

  it("[BUILD-019] all and any of monotone parts, and a level or attribute Compare, are monotone", () => {
    const level = { ref: { kind: "REF_KIND_LEVEL" } };
    const str = { ref: { kind: "REF_KIND_ATTRIBUTE_MODIFIER", attribute: "ATTRIBUTE_STRENGTH" } };
    const table = { levelTable: { entries: [{ minLevel: 1, value: { constant: 2 } }] } };
    const sum = { op: { operator: "OPERATOR_ADD", args: [str, table] } };
    const compare = { compare: { lhs: sum, op: "COMPARE_OP_GE", rhs: level } };
    const has = { term: { kind: "TERM_KIND_HAS_ENTITY", value: "feat.a" } };
    expect(isMonotone(pred(compare))).toBe(true);
    expect(isMonotone(pred({ all: { items: [has, { any: { items: [has, compare] } }] } }))).toBe(
      true,
    );
  });

  it("[BUILD-019] not, a choice-ref Compare and a situational term are not monotone", () => {
    const has = { term: { kind: "TERM_KIND_HAS_ENTITY", value: "feat.a" } };
    const choice = { ref: { kind: "REF_KIND_CHOICE", choiceId: "style" } };
    const keyAttr = { ref: { kind: "REF_KIND_KEY_ATTRIBUTE_MODIFIER" } };
    expect(isMonotone(pred({ not: has }))).toBe(false);
    expect(isMonotone(pred({ all: { items: [has, { not: has }] } }))).toBe(false);
    expect(
      isMonotone(pred({ compare: { lhs: choice, op: "COMPARE_OP_GE", rhs: { constant: 1 } } })),
    ).toBe(false);
    expect(
      isMonotone(pred({ compare: { lhs: keyAttr, op: "COMPARE_OP_GE", rhs: { constant: 1 } } })),
    ).toBe(false);
    expect(isMonotone(term("SELF_CONDITION", { value: "condition.fixture" }))).toBe(false);
  });
});
