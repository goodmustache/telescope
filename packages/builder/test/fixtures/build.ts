// Invented entities for the end-to-end build tests: a complete level-1 character (ancestry, heritage, background,
// class with a subclass and a class feature, deity, feats) and the mechanics around it.
import type { JsonObject } from "@bufbuild/protobuf";
import type { Choice } from "@telescope/character";
import { baseEntities, entity, progression } from "./index.ts";

export const PASSIVE = "ACTIVATION_PASSIVE";

/** A made-up feat of `category` with optional extra body fields and effects. */
export const feat = (
  id: string,
  category: string,
  extra: JsonObject = {},
  effects: JsonObject[] = [],
  top: JsonObject = {},
): JsonObject =>
  entity(id, {
    feat: { level: 1, category: `FEAT_CATEGORY_${category}`, ...extra },
    effects,
    ...top,
  });

/** A passive skill training of `skillId`. */
export const trainSkill = (
  id: string,
  skillId: string,
  onRedundant = "ON_REDUNDANT_NONE",
): JsonObject => ({
  id,
  activation: PASSIVE,
  grantProficiency: {
    selector: { target: "SELECTOR_TARGET_SKILL", key: skillId },
    rank: "PROFICIENCY_RANK_TRAINED",
    onRedundant,
  },
});

/** A passive untyped modifier of `value` to `target` (a `SelectorTarget` suffix). */
export const modifier = (
  id: string,
  target: string,
  value: number,
  extra: JsonObject = {},
  key = "",
): JsonObject => ({
  id,
  activation: PASSIVE,
  modifier: {
    selector: {
      target: `SELECTOR_TARGET_${target}`,
      ...(key === "" ? {} : { key }),
    },
    bonusType: "BONUS_TYPE_UNTYPED",
    value: { constant: value },
  },
  ...extra,
});

/** A one-pick choice of entities of `kind` (an `EntityKind` suffix), optionally narrowed by traits. */
export const choose = (
  id: string,
  kind: string,
  extra: JsonObject = {},
): JsonObject => ({
  id,
  activation: PASSIVE,
  choiceSet: {
    id,
    count: { constant: 1 },
    filter: { kind: `ENTITY_KIND_${kind}`, ...extra },
  },
});

/** Grants the picks of local choice `choiceId`. */
export const grantPicks = (
  id: string,
  choiceId: string,
  extra: JsonObject = {},
): JsonObject => ({
  id,
  activation: PASSIVE,
  grantEntity: { choiceId, ...extra },
});

/** Grants `entityId`. */
export const grantFixed = (
  id: string,
  entityId: string,
  extra: JsonObject = {},
): JsonObject => ({
  id,
  activation: PASSIVE,
  grantEntity: { entityId, ...extra },
});

/** The standard character's entities: the base set plus a heritage, background, class, deity, feats and a sense. */
export function starterEntities(): JsonObject[] {
  return [
    ...baseEntities().map((e) =>
      e["id"] === "ancestry.fixture"
        ? entity("ancestry.fixture", {
            ancestry: { hp: 8, size: "SIZE_MEDIUM", featTraits: ["fixture"] },
            traits: [{ name: "fixture" }],
            effects: [
              {
                id: "boosts",
                activation: PASSIVE,
                attributeBoosts: {
                  fixed: ["ATTRIBUTE_DEXTERITY"],
                  freeCount: 1,
                  flaws: ["ATTRIBUTE_CHARISMA"],
                },
              },
              {
                id: "vision",
                activation: PASSIVE,
                grantSense: { senseId: "sense.dimsight" },
              },
            ],
          })
        : e,
    ),
    entity("sense.dimsight", { sense: {} }),
    entity("heritage.fixture", {
      heritage: { ancestryId: "ancestry.fixture" },
      effects: [modifier("tough", "HP_MAX", 2)],
    }),
    entity("background.fixture", {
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
        grantFixed("feat", "feat.observant"),
      ],
    }),
    entity("class.fixture", {
      class: {
        classTrait: "fixture",
        keyAttributes: ["ATTRIBUTE_STRENGTH"],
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
          activation: PASSIVE,
          attributeBoosts: { fixed: ["ATTRIBUTE_STRENGTH"] },
        },
        trainSkill("skill", "skill.brawn"),
      ],
    }),
    entity("subclass.fixture-path", {
      subclass: { classId: "class.fixture", subclassKind: "path" },
      effects: [modifier("guard", "AC", 1)],
    }),
    entity("class-feature.fixture-drill", {
      classFeature: {},
      effects: [modifier("drill", "PERCEPTION", 1)],
    }),
    feat("feat.observant", "SKILL", {}, [modifier("eyes", "PERCEPTION", 1)]),
    feat(
      "feat.ancestral",
      "ANCESTRY",
      {},
      [modifier("hardy", "SAVE", 1, {}, "fortitude")],
      {
        traits: [{ name: "fixture" }],
      },
    ),
  ];
}

/** The standard character's picks. */
export function starterChoices(): Choice[] {
  return [
    { slot: "character/ancestry", level: 1, picks: ["ancestry.fixture"] },
    { slot: "character/heritage", level: 1, picks: ["heritage.fixture"] },
    { slot: "character/background", level: 1, picks: ["background.fixture"] },
    { slot: "character/class", level: 1, picks: ["class.fixture"] },
    {
      slot: "ancestry.fixture/boosts",
      level: 1,
      picks: [{ attribute: "constitution" }],
    },
    {
      slot: "background.fixture/boosts",
      level: 1,
      picks: [{ attribute: "strength" }, { attribute: "constitution" }],
    },
    {
      slot: "character/free-boosts",
      level: 1,
      picks: [
        { attribute: "strength" },
        { attribute: "dexterity" },
        { attribute: "wisdom" },
        { attribute: "intelligence" },
      ],
    },
    { slot: "class.fixture/path", level: 1, picks: ["subclass.fixture-path"] },
    {
      slot: "character/additional-skills",
      level: 1,
      picks: ["skill.finesse", { lore: "Docking" }],
    },
    { slot: "character/ancestry-feat-1", level: 1, picks: ["feat.ancestral"] },
  ];
}

/** `entities` with a progression that also opens `character/general-feat-1` at level 1. */
export function withGeneralSlot(entities: JsonObject[]): JsonObject[] {
  return entities.map((e) =>
    e["id"] === "progression.fixture"
      ? progression({
          featSlots: [
            { level: 1, category: "FEAT_CATEGORY_ANCESTRY" },
            { level: 1, category: "FEAT_CATEGORY_GENERAL" },
          ],
        })
      : e,
  );
}

/** `effect` with a temporary gain under `limit` (a `TemporaryLimit` suffix). */
export const temporarily = (
  effect: JsonObject,
  limit: "PERMANENT_OPTIONS" | "ANY_OPTION" = "PERMANENT_OPTIONS",
): JsonObject => ({ ...effect, temporary: `TEMPORARY_LIMIT_${limit}` });

/** `effect`, which also applies while its item is stowed or carried. */
export const whileStowed = (effect: JsonObject): JsonObject => ({
  ...effect,
  whileStowed: true,
});

/** `effect`, whose choice the player makes again every day. */
export const remadeDaily = (effect: JsonObject): JsonObject => ({
  ...effect,
  remadeDaily: true,
});

/** Access to the uncommon items that one of `items` (`ItemMatch` JSON) matches. */
export const grantAccess = (
  id: string,
  ...items: readonly JsonObject[]
): JsonObject => ({
  id,
  activation: PASSIVE,
  grantAccess: { items: [...items] },
});

/** A one-pick choice of the feats whose prerequisites name `skillId`. */
export const chooseFeatFor = (
  id: string,
  skillId: string,
  extra: JsonObject = {},
): JsonObject => choose(id, "FEAT", { prerequisiteSkillId: skillId, ...extra });

/** Keeps the ancestry's free boosts from raising `attributes` (`Attribute` suffixes); `extra` holds boosts of its own. */
export const barBoosts = (
  id: string,
  attributes: readonly string[],
  extra: JsonObject = {},
): JsonObject => ({
  id,
  activation: PASSIVE,
  attributeBoosts: {
    barredAncestryBoosts: attributes.map((a) => `ATTRIBUTE_${a}`),
    ...extra,
  },
});

/** The predicate for `rank` (a `ProficiencyRank` suffix) in the Lore of `topic`. */
export const loreAtLeast = (topic: string, rank = "TRAINED"): JsonObject => ({
  term: {
    kind: "TERM_KIND_PROFICIENCY_AT_LEAST",
    selector: { target: "SELECTOR_TARGET_SKILL", key: "skill.lore" },
    rank: `PROFICIENCY_RANK_${rank}`,
    loreTopic: topic,
  },
});
