// Test data for spellcasting: made-up caster classes, a deity and spells (made-up names and text).
import type { JsonObject } from "@bufbuild/protobuf";
import type { Entity } from "@goodmustache/sf2e-schema/ts/sf2e/v1/entity_pb.js";
import { entity } from "../test/fixtures/index.ts";
import { ent } from "./pipeline.testing.ts";

const EMBER = "tradition.ember";
const TIDE = "tradition.tide";

const spell = (
  name: string,
  rank: number,
  cantrip: boolean,
  ...traditions: string[]
): [string, JsonObject] => [
  `spell.${name}`,
  { spell: { rank, cantrip, traditions } },
];

const passive = (id: string, kind: JsonObject): JsonObject => ({
  id,
  activation: "ACTIVATION_PASSIVE",
  ...kind,
});

const trained = (id: string, target: string): JsonObject =>
  passive(id, {
    grantProficiency: {
      selector: { target: `SELECTOR_TARGET_${target}` },
      rank: "PROFICIENCY_RANK_TRAINED",
      onRedundant: "ON_REDUNDANT_NONE",
    },
  });

/** A choice of `count` spells for the entry `entry`: cantrips, or spells of rank 1. */
export const spellChoice = (
  id: string,
  count: number,
  cantrip: boolean,
  entry: string,
): JsonObject =>
  passive(id, {
    choiceSet: {
      id,
      prompt: "Pick made-up spells.",
      count: { constant: count },
      filter: {
        kind: "ENTITY_KIND_SPELL",
        ...(cantrip ? {} : { maxLevel: { constant: 1 } }),
        spell: { cantrip, traditionOf: { entryId: entry } },
      },
    },
  });

/**
 * The boost a class gives to its key attribute.
 *
 * Rules: Starfinder Player Core › Classes › Reading Class Entries › Key Attribute
 */
const keyBoost = (attribute: string): JsonObject =>
  passive("boost", { attributeBoosts: { fixed: [attribute] } });

const connection = (
  name: string,
  tradition: string,
  cantrip: string,
  ranked: string,
  focus: string,
): [string, JsonObject] => [
  `subclass.${name}`,
  {
    subclass: { classId: "class.singer", subclassKind: "connection" },
    effects: [
      passive("tradition", {
        modifySpellcasting: {
          match: { entryIds: ["singing", "singer-focus"] },
          traditionId: tradition,
        },
      }),
      passive("spells", {
        grantSpells: {
          entry: { entryId: "singing" },
          spells: [
            { spellId: `spell.${cantrip}` },
            { spellId: `spell.${ranked}` },
          ],
        },
      }),
      passive("focus-spell", {
        grantSpells: {
          entry: { entryId: "singer-focus" },
          spells: [{ spellId: `spell.${focus}` }],
        },
      }),
    ],
  },
];

const ENTITIES: readonly (readonly [string, JsonObject])[] = [
  [EMBER, { tradition: {} }],
  [TIDE, { tradition: {} }],
  ["trait.singer", { trait: {} }],
  ["trait.engraver", { trait: {} }],
  [
    "class.singer",
    {
      class: {
        classTrait: "singer",
        keyAttributes: ["ATTRIBUTE_WISDOM"],
        hpPerLevel: 6,
        advancement: [{ level: 1, featureIds: ["class-feature.singing"] }],
        subclassSlots: [
          {
            id: "connection",
            label: "Connection",
            level: 1,
            subclassKind: "connection",
          },
        ],
      },
      effects: [
        keyBoost("ATTRIBUTE_WISDOM"),
        trained("spell-attack", "SPELL_ATTACK"),
        trained("spell-dc", "SPELL_DC"),
      ],
    },
  ],
  [
    "class-feature.singing",
    {
      classFeature: { classId: "class.singer", level: 1 },
      effects: [
        passive("singing", {
          grantSpellcasting: {
            id: "singing",
            kind: "SPELLCASTING_KIND_SPONTANEOUS",
            slots: [{ rank: 1, count: { constant: 2 } }],
            choiceIds: ["cantrips", "rank-1"],
          },
        }),
        spellChoice("cantrips", 2, true, "singing"),
        spellChoice("rank-1", 2, false, "singing"),
        passive("focus", {
          grantSpellcasting: {
            id: "singer-focus",
            kind: "SPELLCASTING_KIND_FOCUS",
          },
        }),
      ],
    },
  ],
  connection("ember-choir", EMBER, "spark", "flare", "kindle"),
  connection("tide-choir", TIDE, "drip", "wave", "undertow"),
  [
    "class.engraver",
    {
      class: {
        classTrait: "engraver",
        keyAttributes: ["ATTRIBUTE_INTELLIGENCE"],
        hpPerLevel: 6,
        advancement: [{ level: 1, featureIds: ["class-feature.engraving"] }],
      },
      effects: [
        keyBoost("ATTRIBUTE_INTELLIGENCE"),
        trained("spell-attack", "SPELL_ATTACK"),
        trained("spell-dc", "SPELL_DC"),
      ],
    },
  ],
  [
    "class-feature.engraving",
    {
      classFeature: { classId: "class.engraver", level: 1 },
      effects: [
        passive("engraving", {
          grantSpellcasting: {
            id: "engraving",
            kind: "SPELLCASTING_KIND_PREPARED",
            traditionId: EMBER,
            slots: [
              { rank: 0, count: { constant: 5 } },
              { rank: 1, count: { constant: 2 } },
            ],
            choiceIds: ["cantrips", "rank-1"],
          },
        }),
        spellChoice("cantrips", 2, true, "engraving"),
        spellChoice("rank-1", 2, false, "engraving"),
      ],
    },
  ],
  [
    "deity.lantern",
    {
      deity: {
        divineAttributes: ["ATTRIBUTE_WISDOM", "ATTRIBUTE_CHARISMA"],
        divineSkillIds: ["skill.insight"],
        spells: [
          { spellId: "spell.flare", rank: 1 },
          { spellId: "spell.beacon", rank: 2 },
          {
            rank: 5,
            note: {
              origin: "TEXT_ORIGIN_ORIGINAL",
              markdown: "A made-up spell without an entry.",
            },
          },
        ],
      },
    },
  ],
  spell("spark", 1, true, EMBER),
  spell("cinder", 1, true, EMBER),
  spell("warmth", 1, true, EMBER),
  spell("drip", 1, true, TIDE),
  spell("mist", 1, true, TIDE),
  spell("steam", 1, true, EMBER, TIDE),
  spell("flare", 1, false, EMBER),
  spell("smolder", 1, false, EMBER),
  spell("wave", 1, false, TIDE),
  spell("eddy", 1, false, TIDE),
  spell("scald", 1, false, EMBER, TIDE),
  spell("beacon", 2, false, EMBER),
  spell("kindle", 1, false),
  spell("undertow", 1, false),
];

/**
 * A spontaneous class (`class.singer`) whose two connections each set a tradition and add a cantrip, a spell of rank 1
 * and a focus spell; a prepared class (`class.engraver`); a deity; six cantrips and eight ranked spells over two
 * traditions, one cantrip and one ranked spell on both. As JSON, for a ruleset.
 */
export const casterJson = (): JsonObject[] =>
  ENTITIES.map(([id, extra]) => entity(id, extra));

/** `casterJson` as entities, for a state. */
export const casterEntities = (): Entity[] =>
  ENTITIES.map(([id, extra]) => ent(id, extra));
