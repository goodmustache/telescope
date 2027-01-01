// A stored format 1 document of the starter character, with a feat that reaches the rest of the sheet, and the sheet
// its owner saw: an update must keep every number.
import type { JsonObject } from "@bufbuild/protobuf";
import { feat, modifier, PASSIVE, starterEntities } from "./build.ts";
import { entity } from "./index.ts";

const effect = (id: string, body: JsonObject): JsonObject => ({
  id,
  activation: PASSIVE,
  ...body,
});

const whileRaging: JsonObject = {
  activation: "ACTIVATION_TOGGLED",
  toggleId: "rage",
  label: "Rage",
};
const againstFixture: JsonObject = {
  when: { term: { kind: "TERM_KIND_TARGET_TRAIT", value: "fixture" } },
};

const speed = (id: string, movementId: string, value: number): JsonObject =>
  effect(id, { setSpeed: { movementId, value: { constant: value } } });

const toDamage = (
  kind: "resistance" | "weakness",
  id: string,
  damageTypeId: string,
  value: number,
): JsonObject =>
  effect(id, { [kind]: { damageTypeId, value: { constant: value } } });

const note = (
  id: string,
  markdown: string,
  extra: JsonObject = {},
): JsonObject =>
  effect(id, {
    note: {
      // No statistic of the sheet, so no statistic's notes gain it.
      selector: { target: "SELECTOR_TARGET_STRIKE_ATTACK" },
      text: { origin: "TEXT_ORIGIN_ORIGINAL", markdown },
      ...extra,
    },
  });

/** The entities `oldDocument` uses. */
export function oldEntities(): JsonObject[] {
  const wide = feat(
    "feat.ancestral",
    "ANCESTRY",
    {},
    [
      modifier("hardy", "SAVE", 1, {}, "fortitude"),
      speed("walk", "movement.land", 25),
      speed("run", "movement.land", 30),
      { ...speed("sprint", "movement.land", 40), ...againstFixture },
      { ...speed("wings", "movement.fly", 20), ...whileRaging },
      modifier("quick", "SPEED", 5),
      modifier("burst", "SPEED", 10, againstFixture, "movement.land"),
      modifier("wary", "PERCEPTION", 2, againstFixture),
      modifier("wild", "AC", -1, whileRaging),
      modifier("status-a", "SAVE", 1, {
        modifier: {
          selector: { target: "SELECTOR_TARGET_SAVE" },
          bonusType: "BONUS_TYPE_STATUS",
          value: { constant: 1 },
        },
      }),
      modifier("status-b", "SAVE", 2, {
        modifier: {
          selector: { target: "SELECTOR_TARGET_SAVE", key: "will" },
          bonusType: "BONUS_TYPE_STATUS",
          value: { constant: 2 },
        },
      }),
      note("always", "Remember this."),
      note("seen", "Look twice.", {
        selector: { target: "SELECTOR_TARGET_PERCEPTION" },
      }),
      { ...note("foe", "Against a fixture."), ...againstFixture },
      effect("speech", {
        grantLanguage: {
          fixed: ["language.common"],
          choiceCount: { constant: 2 },
        },
      }),
      toDamage("resistance", "warm", "damage-type.fire", 2),
      toDamage("resistance", "warmer", "damage-type.fire", 3),
      {
        ...toDamage("resistance", "cool", "damage-type.cold", 1),
        ...whileRaging,
      },
      toDamage("weakness", "brittle", "damage-type.sonic", 2),
      effect("calm", { immunity: { conditionId: "condition.fixture" } }),
      effect("luck", {
        resource: {
          id: "luck",
          max: { constant: 2 },
          recharge: "RECHARGE_DAILY",
        },
      }),
    ],
    { traits: [{ name: "fixture" }] },
  );
  return [
    ...starterEntities().map((e) => (e["id"] === "feat.ancestral" ? wide : e)),
    entity("language.common", { language: {} }),
    entity("language.odd", { language: {}, rarity: "RARITY_UNCOMMON" }),
    entity("language.trade", { language: {} }),
    entity("movement.land", { movement: {} }),
    entity("movement.fly", { movement: {} }),
    entity("damage-type.fire", { damageType: {} }),
    entity("damage-type.cold", { damageType: {} }),
    entity("damage-type.sonic", { damageType: {} }),
    entity("condition.fixture", { condition: {} }),
  ];
}

export const oldDocument: Readonly<Record<string, unknown>> = {
  telescope: "character",
  format: 1,
  id: "00000000-0000-4000-8000-000000000000",
  name: "Fixture",
  level: 1,
  ruleset: {
    request: { pins: ["fixture@2030-01-01"] },
    pins: ["fixture@2030-01-01"],
    added: [],
    variants: [],
  },
  choices: [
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
      slot: "character/additional-skills",
      level: 1,
      picks: ["skill.finesse", { lore: "Docking" }],
    },
    { slot: "character/ancestry-feat-1", level: 1, picks: ["feat.ancestral"] },
    { slot: "character/ancestry", level: 1, picks: ["ancestry.fixture"] },
    { slot: "character/background", level: 1, picks: ["background.fixture"] },
    { slot: "character/class", level: 1, picks: ["class.fixture"] },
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
    { slot: "character/heritage", level: 1, picks: ["heritage.fixture"] },
    { slot: "class.fixture/path", level: 1, picks: ["subclass.fixture-path"] },
    {
      slot: "feat.ancestral/speech",
      level: 1,
      via: "character/ancestry-feat-1@1",
      picks: ["language.odd", "language.trade"],
    },
  ],
};

/** The sheet, with its maps as objects. */
export const oldSheet: Readonly<Record<string, unknown>> = {
  reliable: true,
  attributes: {
    strength: {
      modifier: 3,
      partial: false,
      parts: [
        {
          label: "Background boost",
          value: 1,
          source: "background.fixture",
        },
        {
          label: "Class boost",
          value: 1,
          source: "class.fixture",
        },
        {
          label: "Free boost",
          value: 1,
          source: "character/free-boosts",
        },
      ],
    },
    dexterity: {
      modifier: 2,
      partial: false,
      parts: [
        {
          label: "Ancestry boost",
          value: 1,
          source: "ancestry.fixture",
        },
        {
          label: "Free boost",
          value: 1,
          source: "character/free-boosts",
        },
      ],
    },
    constitution: {
      modifier: 2,
      partial: false,
      parts: [
        {
          label: "Ancestry boost",
          value: 1,
          source: "ancestry.fixture",
        },
        {
          label: "Background boost",
          value: 1,
          source: "background.fixture",
        },
      ],
    },
    intelligence: {
      modifier: 1,
      partial: false,
      parts: [
        {
          label: "Free boost",
          value: 1,
          source: "character/free-boosts",
        },
      ],
    },
    wisdom: {
      modifier: 1,
      partial: false,
      parts: [
        {
          label: "Free boost",
          value: 1,
          source: "character/free-boosts",
        },
      ],
    },
    charisma: {
      modifier: -1,
      partial: false,
      parts: [
        {
          label: "Ancestry flaw",
          value: -1,
          source: "ancestry.fixture",
        },
      ],
    },
  },
  stats: {
    "hp.max": {
      id: "hp.max",
      total: 22,
      base: [
        {
          label: "ancestry",
          value: 8,
          source: "ancestry.fixture",
        },
        {
          label: "class",
          value: 10,
          source: "class.fixture",
        },
        {
          label: "constitution",
          value: 2,
        },
      ],
      modifiers: [
        {
          value: 2,
          bonusType: "untyped",
          source: "heritage.fixture",
          effectId: "tough",
          status: "applied",
        },
      ],
      notes: [],
      unverified: false,
    },
    perception: {
      id: "perception",
      total: 3,
      base: [
        {
          label: "wisdom",
          value: 1,
        },
        {
          label: "untrained",
          value: 0,
        },
      ],
      modifiers: [
        {
          value: 1,
          bonusType: "untyped",
          source: "feat.observant",
          effectId: "eyes",
          status: "applied",
        },
        {
          value: 1,
          bonusType: "untyped",
          source: "class-feature.fixture-drill",
          effectId: "drill",
          status: "applied",
        },
        {
          value: 2,
          bonusType: "untyped",
          source: "feat.ancestral",
          effectId: "wary",
          status: "situational",
        },
      ],
      notes: ["Look twice."],
      unverified: false,
    },
    "save.fortitude": {
      id: "save.fortitude",
      total: 3,
      base: [
        {
          label: "constitution",
          value: 2,
        },
        {
          label: "untrained",
          value: 0,
        },
      ],
      modifiers: [
        {
          value: 1,
          bonusType: "untyped",
          source: "feat.ancestral",
          effectId: "hardy",
          status: "applied",
        },
      ],
      notes: [],
      unverified: false,
    },
    "save.reflex": {
      id: "save.reflex",
      total: 2,
      base: [
        {
          label: "dexterity",
          value: 2,
        },
        {
          label: "untrained",
          value: 0,
        },
      ],
      modifiers: [],
      notes: [],
      unverified: false,
    },
    "save.will": {
      id: "save.will",
      total: 3,
      base: [
        {
          label: "wisdom",
          value: 1,
        },
        {
          label: "untrained",
          value: 0,
        },
      ],
      modifiers: [
        {
          value: 2,
          bonusType: "status",
          source: "feat.ancestral",
          effectId: "status-b",
          status: "applied",
        },
      ],
      notes: [],
      unverified: false,
    },
    "skill.brawn": {
      id: "skill.brawn",
      total: 6,
      base: [
        {
          label: "strength",
          value: 3,
        },
        {
          label: "trained",
          value: 3,
          source: "class.fixture",
        },
      ],
      modifiers: [],
      notes: [],
      unverified: false,
    },
    "skill.finesse": {
      id: "skill.finesse",
      total: 5,
      base: [
        {
          label: "dexterity",
          value: 2,
        },
        {
          label: "trained",
          value: 3,
          source: "character",
        },
      ],
      modifiers: [],
      notes: [],
      unverified: false,
    },
    "skill.insight": {
      id: "skill.insight",
      total: 4,
      base: [
        {
          label: "wisdom",
          value: 1,
        },
        {
          label: "trained",
          value: 3,
          source: "background.fixture",
        },
      ],
      modifiers: [],
      notes: [],
      unverified: false,
    },
    "lore.docking": {
      id: "lore.docking",
      total: 4,
      base: [
        {
          label: "intelligence",
          value: 1,
        },
        {
          label: "trained",
          value: 3,
          source: "character",
        },
      ],
      modifiers: [],
      notes: [],
      unverified: false,
    },
    "class-dc": {
      id: "class-dc",
      total: 13,
      base: [
        {
          label: "base",
          value: 10,
        },
        {
          label: "strength",
          value: 3,
        },
        {
          label: "untrained",
          value: 0,
        },
      ],
      modifiers: [],
      notes: [],
      unverified: false,
    },
    ac: {
      id: "ac",
      total: 13,
      base: [
        {
          label: "base",
          value: 10,
        },
        {
          label: "dexterity",
          value: 2,
        },
        {
          label: "untrained",
          value: 0,
        },
      ],
      modifiers: [
        {
          value: 1,
          bonusType: "untyped",
          source: "subclass.fixture-path",
          effectId: "guard",
          status: "applied",
        },
        {
          value: -1,
          bonusType: "untyped",
          source: "feat.ancestral",
          effectId: "wild",
          status: "situational",
        },
      ],
      notes: [],
      unverified: false,
    },
    "attribute-check.strength": {
      id: "attribute-check.strength",
      total: 3,
      base: [
        {
          label: "strength",
          value: 3,
        },
      ],
      modifiers: [],
      notes: [],
      unverified: false,
    },
    "attribute-check.dexterity": {
      id: "attribute-check.dexterity",
      total: 2,
      base: [
        {
          label: "dexterity",
          value: 2,
        },
      ],
      modifiers: [],
      notes: [],
      unverified: false,
    },
    "attribute-check.constitution": {
      id: "attribute-check.constitution",
      total: 2,
      base: [
        {
          label: "constitution",
          value: 2,
        },
      ],
      modifiers: [],
      notes: [],
      unverified: false,
    },
    "attribute-check.intelligence": {
      id: "attribute-check.intelligence",
      total: 1,
      base: [
        {
          label: "intelligence",
          value: 1,
        },
      ],
      modifiers: [],
      notes: [],
      unverified: false,
    },
    "attribute-check.wisdom": {
      id: "attribute-check.wisdom",
      total: 1,
      base: [
        {
          label: "wisdom",
          value: 1,
        },
      ],
      modifiers: [],
      notes: [],
      unverified: false,
    },
    "attribute-check.charisma": {
      id: "attribute-check.charisma",
      total: -1,
      base: [
        {
          label: "charisma",
          value: -1,
        },
      ],
      modifiers: [],
      notes: [],
      unverified: false,
    },
    "dc.perception": {
      id: "dc.perception",
      total: 13,
      base: [
        {
          label: "base",
          value: 10,
        },
        {
          label: "wisdom",
          value: 1,
        },
        {
          label: "untrained",
          value: 0,
        },
      ],
      modifiers: [
        {
          value: 1,
          bonusType: "untyped",
          source: "feat.observant",
          effectId: "eyes",
          status: "applied",
        },
        {
          value: 1,
          bonusType: "untyped",
          source: "class-feature.fixture-drill",
          effectId: "drill",
          status: "applied",
        },
        {
          value: 2,
          bonusType: "untyped",
          source: "feat.ancestral",
          effectId: "wary",
          status: "situational",
        },
      ],
      notes: [],
      unverified: false,
    },
    "dc.save.fortitude": {
      id: "dc.save.fortitude",
      total: 13,
      base: [
        {
          label: "base",
          value: 10,
        },
        {
          label: "constitution",
          value: 2,
        },
        {
          label: "untrained",
          value: 0,
        },
      ],
      modifiers: [
        {
          value: 1,
          bonusType: "untyped",
          source: "feat.ancestral",
          effectId: "hardy",
          status: "applied",
        },
      ],
      notes: [],
      unverified: false,
    },
    "dc.save.reflex": {
      id: "dc.save.reflex",
      total: 12,
      base: [
        {
          label: "base",
          value: 10,
        },
        {
          label: "dexterity",
          value: 2,
        },
        {
          label: "untrained",
          value: 0,
        },
      ],
      modifiers: [],
      notes: [],
      unverified: false,
    },
    "dc.save.will": {
      id: "dc.save.will",
      total: 13,
      base: [
        {
          label: "base",
          value: 10,
        },
        {
          label: "wisdom",
          value: 1,
        },
        {
          label: "untrained",
          value: 0,
        },
      ],
      modifiers: [
        {
          value: 2,
          bonusType: "status",
          source: "feat.ancestral",
          effectId: "status-b",
          status: "applied",
        },
      ],
      notes: [],
      unverified: false,
    },
    "dc.skill.brawn": {
      id: "dc.skill.brawn",
      total: 16,
      base: [
        {
          label: "base",
          value: 10,
        },
        {
          label: "strength",
          value: 3,
        },
        {
          label: "trained",
          value: 3,
          source: "class.fixture",
        },
      ],
      modifiers: [],
      notes: [],
      unverified: false,
    },
    "dc.skill.finesse": {
      id: "dc.skill.finesse",
      total: 15,
      base: [
        {
          label: "base",
          value: 10,
        },
        {
          label: "dexterity",
          value: 2,
        },
        {
          label: "trained",
          value: 3,
          source: "character",
        },
      ],
      modifiers: [],
      notes: [],
      unverified: false,
    },
    "dc.skill.insight": {
      id: "dc.skill.insight",
      total: 14,
      base: [
        {
          label: "base",
          value: 10,
        },
        {
          label: "wisdom",
          value: 1,
        },
        {
          label: "trained",
          value: 3,
          source: "background.fixture",
        },
      ],
      modifiers: [],
      notes: [],
      unverified: false,
    },
    "dc.lore.docking": {
      id: "dc.lore.docking",
      total: 14,
      base: [
        {
          label: "base",
          value: 10,
        },
        {
          label: "intelligence",
          value: 1,
        },
        {
          label: "trained",
          value: 3,
          source: "character",
        },
      ],
      modifiers: [],
      notes: [],
      unverified: false,
    },
  },
  initiative: [],
  speeds: {
    "movement.fly": {
      id: "movement.fly",
      total: 5,
      base: [
        {
          label: "speed",
          value: 0,
        },
      ],
      modifiers: [
        {
          value: 5,
          bonusType: "untyped",
          source: "feat.ancestral",
          effectId: "quick",
          status: "applied",
        },
        {
          value: 20,
          bonusType: "untyped",
          source: "feat.ancestral",
          effectId: "wings",
          status: "situational",
        },
      ],
      notes: [],
      unverified: false,
      situationalOnly: true,
    },
    "movement.land": {
      id: "movement.land",
      total: 35,
      base: [
        {
          label: "speed",
          value: 30,
          source: "feat.ancestral",
        },
      ],
      modifiers: [
        {
          value: 5,
          bonusType: "untyped",
          source: "feat.ancestral",
          effectId: "quick",
          status: "applied",
        },
        {
          value: 10,
          bonusType: "untyped",
          source: "feat.ancestral",
          effectId: "burst",
          status: "situational",
        },
        {
          value: 40,
          bonusType: "untyped",
          source: "feat.ancestral",
          effectId: "sprint",
          status: "situational",
        },
      ],
      notes: [],
      unverified: false,
      situationalOnly: false,
    },
  },
  senses: [
    {
      id: "sense.dimsight",
      source: "ancestry.fixture",
      unverified: false,
    },
  ],
  languages: [
    {
      id: "language.common",
      source: "feat.ancestral",
      unverified: false,
    },
    {
      id: "language.odd",
      source: "feat.ancestral",
      unverified: true,
    },
    {
      id: "language.trade",
      source: "feat.ancestral",
      unverified: false,
    },
  ],
  resistances: [
    {
      id: "damage-type.fire",
      value: 3,
      source: "feat.ancestral",
      unverified: false,
    },
  ],
  weaknesses: [
    {
      id: "damage-type.sonic",
      value: 2,
      source: "feat.ancestral",
      unverified: false,
    },
  ],
  immunities: [
    {
      id: "condition.fixture",
      source: "feat.ancestral",
      unverified: false,
    },
  ],
  resources: [
    {
      id: "luck",
      value: 2,
      source: "feat.ancestral",
      unverified: false,
    },
  ],
  traits: ["fixture"],
  size: "medium",
  notes: [
    {
      id: "Remember this.",
      source: "feat.ancestral",
      unverified: false,
    },
    {
      id: "Look twice.",
      source: "feat.ancestral",
      unverified: false,
    },
    {
      id: "Against a fixture.",
      source: "feat.ancestral",
      unverified: false,
    },
  ],
  spellcasting: [],
  worship: [],
};
